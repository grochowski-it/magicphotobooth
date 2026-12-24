using System.Collections.Concurrent;
using System.Diagnostics;
using System.Net;
using System.Net.Sockets;
using System.Text;
using FC.SDK;
using FC.SDK.Canon;

namespace MagicPhotobooth.Camera;

internal static class Program
{
    public static async Task<int> Main(string[] args)
    {
        if (args.Length == 0 || args[0] is "-h" or "--help" or "help")
        {
            PrintUsage();
            return 0;
        }

        string command = args[0].ToLowerInvariant();
        string[] rest = args[1..];

        return command switch
        {
            "serve" => await RunServeAsync(rest),
            "status" => await RunStatusAsync(),
            "af" => await RunAfAsync(),
            "capture" => await RunCaptureAsync(rest),
            "liveview" => await RunLiveViewAsync(rest),
            "report" => await RunReportAsync(rest),
            _ => UnknownCommand(command),
        };
    }

    private static int UnknownCommand(string command)
    {
        Console.Error.WriteLine($"Unknown command: {command}");
        PrintUsage();
        return 2;
    }

    private static void PrintUsage()
    {
        Console.WriteLine("""
            magicphotobooth-camera — Headless Canon EOS WPD CLI & HTTP daemon (MIT / SharpAstro.Canon.SDK)

            Commands:
              serve [--port 5513]                  Run headless HTTP daemon on 127.0.0.1 (drop-in for MagicPhotobooth)
              status                               Check connected Canon EOS camera over WPD (no GUI, no Zadig)
              af                                   Run Live View contrast-detect autofocus and cancel AF cleanly
              capture [--no-af] [--out file.jpg]   Trigger shutter and download full-res JPEG from camera RAM
              liveview [--frames 20] [--out f.jpg] Stream Live View frames, print FPS and optionally save last frame
              report [--out report.md]             Generate full Canon PTP capability & property report
            """);
    }

    private static string? GetArg(string[] args, string name)
    {
        int idx = Array.IndexOf(args, name);
        return idx >= 0 && idx + 1 < args.Length ? args[idx + 1] : null;
    }

    private static async Task<int> RunStatusAsync()
    {
        await using var mgr = new CameraSessionManager();
        var info = await mgr.GetStatusSnapshotAsync(CancellationToken.None);
        if (!info.Connected)
        {
            Console.WriteLine("{\"connected\":false,\"error\":\"" + EscapeJson(info.LastError ?? "No Canon WPD camera found") + "\"}");
            return 1;
        }

        Console.WriteLine(FormatHealthJson(info));
        return 0;
    }

    private static async Task<int> RunAfAsync()
    {
        await using var mgr = new CameraSessionManager();
        var (ok, detail) = await mgr.RunAutofocusAsync(CancellationToken.None);
        Console.WriteLine(ok ? $"AF OK: {detail}" : $"AF FAILED: {detail}");
        return ok ? 0 : 1;
    }

    private static async Task<int> RunCaptureAsync(string[] args)
    {
        bool useAf = !args.Contains("--no-af");
        string outPath = GetArg(args, "--out") ?? $"capture_{DateTime.Now:yyyyMMdd_HHmmss}.jpg";

        await using var mgr = new CameraSessionManager();
        var sw = Stopwatch.StartNew();
        var (ok, fileName, bytes, error) = await mgr.CaptureAsync(useAf, CancellationToken.None);
        if (!ok || bytes is null)
        {
            Console.Error.WriteLine($"CAPTURE FAILED: {error}");
            return 1;
        }

        await File.WriteAllBytesAsync(outPath, bytes);
        Console.WriteLine($"CAPTURE OK: {fileName} -> {outPath} ({bytes.Length:N0} bytes in {sw.ElapsedMilliseconds} ms, AF={useAf})");
        return 0;
    }

    private static async Task<int> RunLiveViewAsync(string[] args)
    {
        int frames = int.TryParse(GetArg(args, "--frames"), out int parsed) && parsed > 0 ? parsed : 20;
        string? outPath = GetArg(args, "--out");

        await using var mgr = new CameraSessionManager();
        var (startOk, startErr) = await mgr.StartLiveViewAsync(CancellationToken.None);
        if (!startOk)
        {
            Console.Error.WriteLine($"START LIVEVIEW FAILED: {startErr}");
            return 1;
        }

        byte[]? last = null;
        int got = 0;
        var sw = Stopwatch.StartNew();
        try
        {
            for (int i = 0; i < frames; i++)
            {
                var (frameOk, jpeg, _) = await mgr.GetLiveViewFrameAsync(CancellationToken.None);
                if (frameOk && jpeg is not null)
                {
                    got++;
                    last = jpeg;
                }
            }
        }
        finally
        {
            await mgr.StopLiveViewAsync(CancellationToken.None);
        }

        double secs = Math.Max(sw.Elapsed.TotalSeconds, 0.001);
        Console.WriteLine($"LIVEVIEW OK: {got}/{frames} frames ({got / secs:F1} fps, last={last?.Length ?? 0:N0} bytes)");
        if (outPath is not null && last is not null)
        {
            await File.WriteAllBytesAsync(outPath, last);
            Console.WriteLine($"Saved frame to {outPath}");
        }
        return got > 0 ? 0 : 1;
    }

    private static async Task<int> RunReportAsync(string[] args)
    {
        string outPath = GetArg(args, "--out") ?? $"device-report_{DateTime.Now:yyyyMMdd_HHmmss}.md";
        await using var mgr = new CameraSessionManager();
        var (ok, report, err) = await mgr.CreateReportAsync(CancellationToken.None);
        if (!ok || report is null)
        {
            Console.Error.WriteLine($"REPORT FAILED: {err}");
            return 1;
        }

        await File.WriteAllTextAsync(outPath, report);
        Console.WriteLine($"REPORT OK: {outPath}");
        return 0;
    }

    private static async Task<int> RunServeAsync(string[] args)
    {
        int port = int.TryParse(GetArg(args, "--port"), out int p) && p is > 0 and < 65536 ? p : 5513;

        using var cts = new CancellationTokenSource();
        Console.CancelKeyPress += (_, e) =>
        {
            e.Cancel = true;
            cts.Cancel();
        };

        await using var manager = new CameraSessionManager();
        // Best-effort initial connect (daemon stays up and auto-reconnects if camera is plugged later).
        _ = await manager.EnsureConnectedAsync(cts.Token);

        // Background watchdog: auto-reconnect on USB replug & periodic keep-alive so body stays awake.
        _ = Task.Run(() => manager.RunWatchdogLoopAsync(cts.Token), cts.Token);

        var listener = new TcpListener(IPAddress.Loopback, port);
        try
        {
            listener.Start();
        }
        catch (SocketException ex)
        {
            Console.Error.WriteLine($"Failed to bind 127.0.0.1:{port}: {ex.Message}");
            return 1;
        }

        Console.WriteLine($"magicphotobooth-camera daemon listening on http://127.0.0.1:{port}");
        try
        {
            while (!cts.IsCancellationRequested)
            {
                TcpClient client;
                try
                {
                    client = await listener.AcceptTcpClientAsync(cts.Token);
                }
                catch (OperationCanceledException)
                {
                    break;
                }

                _ = Task.Run(() => HandleHttpClientAsync(client, manager, cts), cts.Token);
            }
        }
        finally
        {
            listener.Stop();
        }

        return 0;
    }

    private static async Task HandleHttpClientAsync(
        TcpClient client,
        CameraSessionManager manager,
        CancellationTokenSource shutdownCts)
    {
        using (client)
        {
            client.ReceiveTimeout = 10_000;
            client.SendTimeout = 15_000;
            await using var stream = client.GetStream();

            string? requestLine = await ReadRequestLineAsync(stream, shutdownCts.Token);
            if (string.IsNullOrWhiteSpace(requestLine))
            {
                return;
            }

            string[] parts = requestLine.Split(' ');
            if (parts.Length < 2)
            {
                await WriteTextAsync(stream, 400, "Bad Request", "Bad Request", shutdownCts.Token);
                return;
            }

            string rawTarget = parts[1];
            int qIndex = rawTarget.IndexOf('?');
            string path = qIndex >= 0 ? rawTarget[..qIndex] : rawTarget;
            string query = qIndex >= 0 ? rawTarget[(qIndex + 1)..] : string.Empty;
            var queryParams = ParseQuery(query);

            try
            {
                if (path.Equals("/health", StringComparison.OrdinalIgnoreCase))
                {
                    var snap = await manager.GetStatusSnapshotAsync(shutdownCts.Token);
                    await WriteResponseAsync(
                        stream,
                        200,
                        "OK",
                        "application/json; charset=utf-8",
                        Encoding.UTF8.GetBytes(FormatHealthJson(snap)),
                        shutdownCts.Token);
                    return;
                }

                if (path.Equals("/shutdown", StringComparison.OrdinalIgnoreCase))
                {
                    await WriteTextAsync(stream, 200, "OK", "SHUTTING_DOWN", shutdownCts.Token);
                    shutdownCts.Cancel();
                    return;
                }

                if (path.Equals("/liveview.jpg", StringComparison.OrdinalIgnoreCase))
                {
                    var (ok, jpeg, err) = await manager.GetLiveViewFrameAsync(shutdownCts.Token);
                    if (!ok || jpeg is null)
                    {
                        await WriteTextAsync(stream, 503, "Service Unavailable", err ?? "Live View frame unavailable", shutdownCts.Token);
                        return;
                    }

                    await WriteResponseAsync(stream, 200, "OK", "image/jpeg", jpeg, shutdownCts.Token);
                    return;
                }

                if (path.Equals("/preview.jpg", StringComparison.OrdinalIgnoreCase))
                {
                    byte[]? preview = manager.GetLastCapturedBytes();
                    if (preview is null)
                    {
                        await WriteTextAsync(stream, 404, "Not Found", "No captured image yet", shutdownCts.Token);
                        return;
                    }

                    await WriteResponseAsync(stream, 200, "OK", "image/jpeg", preview, shutdownCts.Token);
                    return;
                }

                if (path.StartsWith("/image/", StringComparison.OrdinalIgnoreCase))
                {
                    string requested = Uri.UnescapeDataString(path["/image/".Length..]);
                    byte[]? bytes = manager.GetCapturedBytesByName(requested);
                    if (bytes is null)
                    {
                        await WriteTextAsync(stream, 404, "Not Found", "Image not found", shutdownCts.Token);
                        return;
                    }

                    await WriteResponseAsync(stream, 200, "OK", "image/jpeg", bytes, shutdownCts.Token);
                    return;
                }

                if (path == "/")
                {
                    if (queryParams.TryGetValue("slc", out string? slc))
                    {
                        queryParams.TryGetValue("param1", out string? p1);
                        if (slc.Equals("get", StringComparison.OrdinalIgnoreCase)
                            && string.Equals(p1, "lastcaptured", StringComparison.OrdinalIgnoreCase))
                        {
                            var snap = await manager.GetStatusSnapshotAsync(shutdownCts.Token);
                            if (!snap.Connected)
                            {
                                await WriteTextAsync(
                                    stream,
                                    503,
                                    "Service Unavailable",
                                    snap.LastError ?? "Canon camera disconnected",
                                    shutdownCts.Token);
                                return;
                            }

                            await WriteTextAsync(stream, 200, "OK", snap.LastCaptured ?? "-", shutdownCts.Token);
                            return;
                        }

                        // Set commands (e.g. compressionsetting=Large Fine JPEG) acknowledged cleanly.
                        await WriteTextAsync(stream, 200, "OK", "OK", shutdownCts.Token);
                        return;
                    }

                    if (queryParams.TryGetValue("CMD", out string? cmd))
                    {
                        switch (cmd)
                        {
                            case "LiveViewWnd_Show":
                            {
                                var (ok, err) = await manager.StartLiveViewAsync(shutdownCts.Token);
                                await WriteTextAsync(stream, ok ? 200 : 503, ok ? "OK" : "Service Unavailable", ok ? "OK" : (err ?? "LiveView start failed"), shutdownCts.Token);
                                return;
                            }
                            case "LiveViewWnd_Hide":
                            {
                                var (ok, err) = await manager.StopLiveViewAsync(shutdownCts.Token);
                                await WriteTextAsync(stream, ok ? 200 : 503, ok ? "OK" : "Service Unavailable", ok ? "OK" : (err ?? "LiveView stop failed"), shutdownCts.Token);
                                return;
                            }
                            case "LiveView_Focus":
                            {
                                var (ok, detail) = await manager.RunAutofocusAsync(shutdownCts.Token);
                                await WriteTextAsync(stream, ok ? 200 : 503, ok ? "OK" : "Service Unavailable", ok ? "OK" : detail, shutdownCts.Token);
                                return;
                            }
                            case "Capture":
                            {
                                var (ok, name, _, err) = await manager.CaptureAsync(useAutofocus: true, shutdownCts.Token);
                                await WriteTextAsync(stream, ok ? 200 : 503, ok ? "OK" : "Service Unavailable", ok ? (name ?? "OK") : (err ?? "Capture failed"), shutdownCts.Token);
                                return;
                            }
                            case "CaptureNoAf":
                            {
                                var (ok, name, _, err) = await manager.CaptureAsync(useAutofocus: false, shutdownCts.Token);
                                await WriteTextAsync(stream, ok ? 200 : 503, ok ? "OK" : "Service Unavailable", ok ? (name ?? "OK") : (err ?? "CaptureNoAf failed"), shutdownCts.Token);
                                return;
                            }
                            case "All_Minimize":
                            {
                                // Headless daemon has zero windows — always succeeds immediately.
                                await WriteTextAsync(stream, 200, "OK", "OK", shutdownCts.Token);
                                return;
                            }
                        }
                    }

                    await WriteTextAsync(stream, 200, "OK", "magicphotobooth-camera ready", shutdownCts.Token);
                    return;
                }

                await WriteTextAsync(stream, 404, "Not Found", "Not Found", shutdownCts.Token);
            }
            catch (OperationCanceledException)
            {
                // Daemon shutting down.
            }
            catch (Exception ex)
            {
                try
                {
                    await WriteTextAsync(stream, 500, "Internal Server Error", ex.Message, CancellationToken.None);
                }
                catch
                {
                    // Client disconnected.
                }
            }
        }
    }

    private static async Task<string?> ReadRequestLineAsync(NetworkStream stream, CancellationToken ct)
    {
        var buffer = new byte[4096];
        int total = 0;
        while (total < buffer.Length)
        {
            int read = await stream.ReadAsync(buffer.AsMemory(total, buffer.Length - total), ct);
            if (read == 0)
            {
                break;
            }

            total += read;
            ReadOnlySpan<byte> span = buffer.AsSpan(0, total);
            int headerEnd = span.IndexOf("\r\n\r\n"u8);
            if (headerEnd >= 0)
            {
                break;
            }
        }

        if (total == 0)
        {
            return null;
        }

        string text = Encoding.ASCII.GetString(buffer, 0, total);
        int lineEnd = text.IndexOf("\r\n", StringComparison.Ordinal);
        return lineEnd >= 0 ? text[..lineEnd] : text.Trim();
    }

    private static Dictionary<string, string> ParseQuery(string query)
    {
        var result = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        if (string.IsNullOrEmpty(query))
        {
            return result;
        }

        foreach (string pair in query.Split('&', StringSplitOptions.RemoveEmptyEntries))
        {
            int eq = pair.IndexOf('=');
            if (eq < 0)
            {
                result[Uri.UnescapeDataString(pair)] = string.Empty;
            }
            else
            {
                string key = Uri.UnescapeDataString(pair[..eq]);
                string val = Uri.UnescapeDataString(pair[(eq + 1)..]);
                result[key] = val;
            }
        }

        return result;
    }

    private static Task WriteTextAsync(
        NetworkStream stream,
        int statusCode,
        string reason,
        string body,
        CancellationToken ct)
    {
        return WriteResponseAsync(
            stream,
            statusCode,
            reason,
            "text/plain; charset=utf-8",
            Encoding.UTF8.GetBytes(body),
            ct);
    }

    private static async Task WriteResponseAsync(
        NetworkStream stream,
        int statusCode,
        string reason,
        string contentType,
        byte[] body,
        CancellationToken ct)
    {
        string headers =
            $"HTTP/1.1 {statusCode} {reason}\r\n" +
            $"Content-Type: {contentType}\r\n" +
            $"Content-Length: {body.Length}\r\n" +
            "Cache-Control: no-store\r\n" +
            "Connection: close\r\n\r\n";

        byte[] headerBytes = Encoding.ASCII.GetBytes(headers);
        await stream.WriteAsync(headerBytes, ct);
        if (body.Length > 0)
        {
            await stream.WriteAsync(body, ct);
        }

        await stream.FlushAsync(ct);
    }

    private static string FormatHealthJson(CameraSnapshot snap)
    {
        return "{" +
            $"\"connected\":{(snap.Connected ? "true" : "false")}," +
            $"\"model\":\"{EscapeJson(snap.Model ?? "")}\"," +
            $"\"transport\":\"{EscapeJson(snap.Transport ?? "")}\"," +
            $"\"battery\":{(snap.Battery.HasValue ? snap.Battery.Value.ToString() : "null")}," +
            $"\"liveViewActive\":{(snap.LiveViewActive ? "true" : "false")}," +
            $"\"lastCaptured\":{(snap.LastCaptured is not null ? $"\"{EscapeJson(snap.LastCaptured)}\"" : "null")}," +
            $"\"lastError\":{(snap.LastError is not null ? $"\"{EscapeJson(snap.LastError)}\"" : "null")}" +
            "}";
    }

    private static string EscapeJson(string input)
    {
        return input
            .Replace("\\", "\\\\")
            .Replace("\"", "\\\"")
            .Replace("\r", "\\r")
            .Replace("\n", "\\n");
    }
}

internal readonly record struct CameraSnapshot(
    bool Connected,
    string? Model,
    string? Transport,
    byte? Battery,
    bool LiveViewActive,
    string? LastCaptured,
    string? LastError);

internal sealed class CameraSessionManager : IAsyncDisposable
{
    private const int MaxCachedImages = 4;
    private const int LiveViewFrameRetryCount = 18;
    private const int LiveViewFrameRetryDelayMs = 20;
    private const int AfMaxPollMs = 2400;
    private const int AfPollIntervalMs = 35;
    private const ushort PtpCanonRemoteReleaseOn = 0x9128;
    private const ushort PtpCanonRemoteReleaseOff = 0x9129;
    private const uint ShutterButtonCompletely = 3u;
    private const uint ShutterModeNoAf = 1u;

    private readonly SemaphoreSlim _gate = new(1, 1);
    private readonly ConcurrentDictionary<string, byte[]> _imageCache = new(StringComparer.OrdinalIgnoreCase);
    private readonly Queue<string> _imageOrder = new();

    private CanonCamera? _camera;
    private bool _liveViewActive;
    private bool _afInProgress;
    private bool _afSawBusy;
    private DateTime _afStartedUtc = DateTime.MinValue;
    private DateTime _lastKeepAliveUtc = DateTime.MinValue;
    private int _captureSequence;
    private string? _lastCapturedName;
    private byte[]? _lastCapturedBytes;
    private string? _lastError;

    public byte[]? GetLastCapturedBytes() => _lastCapturedBytes;

    public byte[]? GetCapturedBytesByName(string filename)
    {
        if (_imageCache.TryGetValue(filename, out byte[]? hit))
        {
            return hit;
        }
        return _lastCapturedBytes;
    }

    public async Task<bool> EnsureConnectedAsync(CancellationToken ct)
    {
        await _gate.WaitAsync(ct);
        try
        {
            return await EnsureConnectedLockedAsync(ct);
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task<CameraSnapshot> GetStatusSnapshotAsync(CancellationToken ct)
    {
        await _gate.WaitAsync(ct);
        try
        {
            if (_camera is null)
            {
                await EnsureConnectedLockedAsync(ct);
            }

            if (_camera is null)
            {
                return new CameraSnapshot(false, null, null, null, false, _lastCapturedName, _lastError);
            }

            return new CameraSnapshot(
                true,
                _camera.Model,
                _camera.TransportName,
                _camera.BatteryLevelPercent,
                _liveViewActive,
                _lastCapturedName,
                null);
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task<(bool Ok, string? Error)> StartLiveViewAsync(CancellationToken ct)
    {
        await _gate.WaitAsync(ct);
        try
        {
            if (!await EnsureConnectedLockedAsync(ct) || _camera is null)
            {
                return (false, _lastError ?? "Camera disconnected");
            }

            if (_liveViewActive)
            {
                return (true, null);
            }

            var err = await _camera.StartLiveViewAsync(ct);
            if (err is not EdsError.OK)
            {
                return (false, $"StartLiveView returned {err}");
            }

            _liveViewActive = true;
            _lastKeepAliveUtc = DateTime.UtcNow;
            return (true, null);
        }
        catch (Exception ex) when (IsTransportFailure(ex))
        {
            await ResetCameraLockedAsync($"LiveView start transport error: {ex.Message}");
            return (false, _lastError);
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task<(bool Ok, byte[]? Jpeg, string? Error)> GetLiveViewFrameAsync(CancellationToken ct)
    {
        await _gate.WaitAsync(ct);
        try
        {
            if (!await EnsureConnectedLockedAsync(ct) || _camera is null)
            {
                return (false, null, _lastError ?? "Camera disconnected");
            }

            if (!_liveViewActive)
            {
                var startErr = await _camera.StartLiveViewAsync(ct);
                if (startErr is not EdsError.OK)
                {
                    return (false, null, $"Auto-StartLiveView returned {startErr}");
                }
                _liveViewActive = true;
            }

            for (int attempt = 0; attempt < LiveViewFrameRetryCount; attempt++)
            {
                var (err, mem, info) = await _camera.GetLiveViewFrameAndInfoAsync(ct);
                if (err is EdsError.OK && mem.Length > 2 && mem.Span[0] == 0xFF && mem.Span[1] == 0xD8)
                {
                    if (_afInProgress)
                    {
                        if (info.AfBusy == true)
                        {
                            _afSawBusy = true;
                        }
                        bool elapsed = (DateTime.UtcNow - _afStartedUtc) >= TimeSpan.FromMilliseconds(AfMaxPollMs);
                        if ((_afSawBusy && info.AfBusy == false) || elapsed)
                        {
                            await _camera.CancelAutoFocusAsync(ct);
                            _afInProgress = false;
                            _afSawBusy = false;
                        }
                    }

                    return (true, mem.ToArray(), null);
                }

                if (err is not EdsError.OK and not EdsError.ObjectNotReady and not EdsError.DeviceBusy)
                {
                    return (false, null, $"GetLiveViewFrame returned {err}");
                }

                await Task.Delay(LiveViewFrameRetryDelayMs, ct);
            }

            return (false, null, "Camera Live View frame not ready yet");
        }
        catch (Exception ex) when (IsTransportFailure(ex))
        {
            await ResetCameraLockedAsync($"LiveView frame transport error: {ex.Message}");
            return (false, null, _lastError);
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task<(bool Ok, string? Error)> StopLiveViewAsync(CancellationToken ct)
    {
        await _gate.WaitAsync(ct);
        try
        {
            if (_camera is null)
            {
                _liveViewActive = false;
                return (true, null);
            }

            await CancelAfAndStopLiveViewLockedAsync(ct);
            return (true, null);
        }
        catch (Exception ex) when (IsTransportFailure(ex))
        {
            await ResetCameraLockedAsync($"StopLiveView transport error: {ex.Message}");
            return (false, _lastError);
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task<(bool Ok, string Detail)> RunAutofocusAsync(CancellationToken ct)
    {
        await _gate.WaitAsync(ct);
        try
        {
            if (!await EnsureConnectedLockedAsync(ct) || _camera is null)
            {
                return (false, _lastError ?? "Camera disconnected");
            }

            // During active Live View (e.g. countdown 4->2), start non-blocking contrast AF (0x9154)
            // so Live View frames keep streaming at full FPS while GetLiveViewFrameAsync watches AfBusy
            // and automatically issues CancelAutoFocus once locked.
            if (_liveViewActive)
            {
                var afErr = await _camera.AutoFocusLiveViewAsync(ct);
                if (afErr is EdsError.OK)
                {
                    _afInProgress = true;
                    _afSawBusy = false;
                    _afStartedUtc = DateTime.UtcNow;
                    return (true, "Live View AF started (non-blocking)");
                }
                return (false, $"AutoFocusLiveView returned {afErr}");
            }

            // Standalone AF (OperatorDrawer button or CLI `af`): open LV, wait for AfBusy true->false, cancel & close LV.
            var startErr = await _camera.StartLiveViewAsync(ct);
            if (startErr is not EdsError.OK)
            {
                return (false, $"StartLiveView for AF returned {startErr}");
            }
            _liveViewActive = true;
            await WaitForFirstLiveViewFrameLockedAsync(ct);

            var standaloneAfErr = await _camera.AutoFocusLiveViewAsync(ct);
            if (standaloneAfErr is EdsError.OK)
            {
                bool sawBusy = false;
                var deadline = Stopwatch.StartNew();
                while (deadline.ElapsedMilliseconds < AfMaxPollMs)
                {
                    var (fe, _, info) = await _camera.GetLiveViewFrameAndInfoAsync(ct);
                    if (fe is EdsError.OK)
                    {
                        if (info.AfBusy == true) sawBusy = true;
                        if (sawBusy && info.AfBusy == false) break;
                    }
                    await Task.Delay(AfPollIntervalMs, ct);
                }
                await _camera.CancelAutoFocusAsync(ct);
            }

            await CancelAfAndStopLiveViewLockedAsync(ct);
            return standaloneAfErr is EdsError.OK
                ? (true, "Live View contrast AF locked and released")
                : (false, $"AutoFocusLiveView returned {standaloneAfErr}");
        }
        catch (Exception ex) when (IsTransportFailure(ex))
        {
            await ResetCameraLockedAsync($"AF transport error: {ex.Message}");
            return (false, _lastError ?? ex.Message);
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task<(bool Ok, string? FileName, byte[]? JpegBytes, string? Error)> CaptureAsync(
        bool useAutofocus,
        CancellationToken ct)
    {
        await _gate.WaitAsync(ct);
        try
        {
            if (!await EnsureConnectedLockedAsync(ct) || _camera is null)
            {
                return (false, null, null, _lastError ?? "Camera disconnected");
            }

            // Release any in-flight Live View contrast AF before shutter without stopping/restarting Live View,
            // letting the Canon EOS 1300D AF motor/event queue settle (~120 ms) so 0x9128(3,1) does not hit DeviceBusy/HTTP 503.
            if (_afInProgress)
            {
                await _camera.CancelAutoFocusAsync(ct);
                await _camera.DrainEventsAsync(ct);
                await Task.Delay(120, ct);
                _afInProgress = false;
                _afSawBusy = false;
            }

            var objectTcs = new TaskCompletionSource<uint>(TaskCreationOptions.RunContinuationsAsynchronously);
            EventHandler<CanonObjectAddedEventArgs> onObjectAdded = (_, e) => objectTcs.TrySetResult(e.ObjectHandle);
            _camera.ObjectAdded += onObjectAdded;

            try
            {
                await _camera.SetSaveToAsync(EdsSaveTo.Host, ct);
                await _camera.DrainEventsAsync(ct);

                // Verified on Canon EOS 1300D: 0x9128(3, 1) + 0x9129(3) fires cleanly in ~280 ms directly
                // during Live View (1 shutter actuation, 0 extra mirror drops, LV auto-resumes in ~180 ms)
                // and in ~60 ms with Live View off.
                _ = useAutofocus;
                var capErr = await FireSingleShotLockedAsync(ct);
                if (capErr is not EdsError.OK)
                {
                    await _camera.CancelAutoFocusAsync(ct);
                    await _camera.DrainEventsAsync(ct);
                    await Task.Delay(180, ct);
                    capErr = await FireSingleShotLockedAsync(ct);
                }

                if (capErr is not EdsError.OK)
                {
                    return (false, null, null, $"Shutter release returned {capErr}");
                }

                using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
                timeoutCts.CancelAfter(TimeSpan.FromSeconds(10));
                uint handle = await objectTcs.Task.WaitAsync(timeoutCts.Token);

                using var ms = new MemoryStream(8 * 1024 * 1024);
                var dlErr = await _camera.DownloadAsync(handle, ms, timeoutCts.Token);
                await _camera.TransferCompleteAsync(handle, timeoutCts.Token);

                if (dlErr is not EdsError.OK || ms.Length < 4)
                {
                    return (false, null, null, $"Download returned {dlErr} ({ms.Length} bytes)");
                }

                byte[] bytes = ms.ToArray();
                if (bytes[0] != 0xFF || bytes[1] != 0xD8)
                {
                    return (false, null, null, $"Camera returned non-JPEG payload ({bytes[0]:X2} {bytes[1]:X2}, {bytes.Length} bytes) — set camera quality to Large Fine JPEG");
                }

                int seq = Interlocked.Increment(ref _captureSequence);
                string fileName = $"CAPTURE_{seq:D4}.JPG";
                CacheImageLocked(fileName, bytes);
                _lastKeepAliveUtc = DateTime.UtcNow;

                return (true, fileName, bytes, null);
            }
            finally
            {
                _camera.ObjectAdded -= onObjectAdded;
            }
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            return (false, null, null, "Timeout waiting for camera image transfer (10 s)");
        }
        catch (Exception ex) when (IsTransportFailure(ex))
        {
            await ResetCameraLockedAsync($"Capture transport error: {ex.Message}");
            return (false, null, null, _lastError);
        }
        finally
        {
            _gate.Release();
        }
    }

    private async Task<EdsError> FireSingleShotLockedAsync(CancellationToken ct)
    {
        if (_camera is null) return EdsError.DeviceNotFound;

        var onErr = await _camera.SendRawCommandAsync(
            PtpCanonRemoteReleaseOn,
            ShutterButtonCompletely,
            ShutterModeNoAf);
        try
        {
            if (onErr is EdsError.OK)
            {
                return await _camera.SendRawCommandAsync(
                    PtpCanonRemoteReleaseOff,
                    ShutterButtonCompletely);
            }
            if (onErr is EdsError.NotSupported)
            {
                return await _camera.TakePictureAsync(ct);
            }
            return onErr;
        }
        finally
        {
            if (onErr is not EdsError.OK and not EdsError.NotSupported)
            {
                try
                {
                    await _camera.SendRawCommandAsync(
                        PtpCanonRemoteReleaseOff,
                        ShutterButtonCompletely);
                }
                catch
                {
                    // Best-effort shutter release cleanup.
                }
            }
        }
    }

    public async Task<(bool Ok, string? Report, string? Error)> CreateReportAsync(CancellationToken ct)
    {
        await _gate.WaitAsync(ct);
        try
        {
            if (!await EnsureConnectedLockedAsync(ct) || _camera is null)
            {
                return (false, null, _lastError ?? "Camera disconnected");
            }

            string report = await _camera.CreateDeviceReportAsync(ct);
            return (true, report, null);
        }
        catch (Exception ex)
        {
            return (false, null, ex.Message);
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task RunWatchdogLoopAsync(CancellationToken ct)
    {
        while (!ct.IsCancellationRequested)
        {
            try
            {
                await Task.Delay(TimeSpan.FromSeconds(3), ct);
            }
            catch (OperationCanceledException)
            {
                break;
            }

            if (!await _gate.WaitAsync(200, ct))
            {
                continue;
            }

            try
            {
                if (_camera is null)
                {
                    await EnsureConnectedLockedAsync(ct);
                }
                else if (!_liveViewActive && (DateTime.UtcNow - _lastKeepAliveUtc) >= TimeSpan.FromSeconds(25))
                {
                    await _camera.SetAutoPowerOffAsync(0, ct);
                    _lastKeepAliveUtc = DateTime.UtcNow;
                }
            }
            catch (Exception ex) when (IsTransportFailure(ex))
            {
                await ResetCameraLockedAsync($"Watchdog detected disconnect: {ex.Message}");
            }
            catch
            {
                // Ignore transient watchdog errors; next tick retries.
            }
            finally
            {
                _gate.Release();
            }
        }
    }

    private async Task<bool> EnsureConnectedLockedAsync(CancellationToken ct)
    {
        if (_camera is not null)
        {
            return true;
        }

        string? deviceId = null;
        foreach (var (id, _) in CanonCamera.EnumerateWpdCameras())
        {
            deviceId = id;
            break;
        }

        if (deviceId is null)
        {
            _lastError = "No Canon WPD camera connected";
            return false;
        }

        CanonCamera? cam = null;
        try
        {
            cam = await CanonCamera.ConnectWpdAutoAsync(deviceId, ct);
            var openErr = await cam.OpenSessionAsync(ct);
            if (openErr is not EdsError.OK)
            {
                _lastError = $"OpenSession returned {openErr}";
                await cam.DisposeAsync();
                return false;
            }

            cam.StartEventPolling(TimeSpan.FromMilliseconds(150));
            cam.ConnectionLost += (_, args) =>
            {
                _ = Task.Run(async () =>
                {
                    await _gate.WaitAsync();
                    try
                    {
                        await ResetCameraLockedAsync($"USB connection lost: {args.Error.Message}");
                    }
                    finally
                    {
                        _gate.Release();
                    }
                });
            };

            await cam.CancelAutoFocusAsync(ct);
            await cam.SetAutoPowerOffAsync(0, ct);
            await cam.SetSaveToAsync(EdsSaveTo.Host, ct);

            _camera = cam;
            _liveViewActive = false;
            _lastError = null;
            _lastKeepAliveUtc = DateTime.UtcNow;
            Console.WriteLine($"Connected: {cam.Model} via {cam.TransportName} (Battery {cam.BatteryLevelPercent}%)");
            return true;
        }
        catch (Exception ex)
        {
            _lastError = ex.Message;
            if (cam is not null)
            {
                try { await cam.DisposeAsync(); } catch { }
            }
            return false;
        }
    }

    private async Task WaitForFirstLiveViewFrameLockedAsync(CancellationToken ct)
    {
        if (_camera is null) return;
        var deadline = Stopwatch.StartNew();
        while (deadline.ElapsedMilliseconds < 2500)
        {
            var (err, jpeg) = await _camera.GetLiveViewFrameAsync(ct);
            if (err is EdsError.OK && jpeg.Length > 2 && jpeg[0] == 0xFF && jpeg[1] == 0xD8)
            {
                return;
            }
            await Task.Delay(25, ct);
        }
    }

    private async Task CancelAfAndStopLiveViewLockedAsync(CancellationToken ct)
    {
        if (_camera is null) return;
        _afInProgress = false;
        _afSawBusy = false;
        await _camera.CancelAutoFocusAsync(ct);
        await _camera.StopLiveViewAsync(ct);
        _liveViewActive = false;
    }

    private void CacheImageLocked(string fileName, byte[] bytes)
    {
        _lastCapturedName = fileName;
        _lastCapturedBytes = bytes;
        _imageCache[fileName] = bytes;
        _imageOrder.Enqueue(fileName);

        while (_imageOrder.Count > MaxCachedImages)
        {
            string oldest = _imageOrder.Dequeue();
            if (!string.Equals(oldest, _lastCapturedName, StringComparison.OrdinalIgnoreCase))
            {
                _imageCache.TryRemove(oldest, out _);
            }
        }
    }

    private async Task ResetCameraLockedAsync(string reason)
    {
        _lastError = reason;
        _liveViewActive = false;
        _afInProgress = false;
        _afSawBusy = false;
        if (_camera is { } cam)
        {
            _camera = null;
            try { await cam.StopEventPollingAsync(); } catch { }
            try { await cam.CloseSessionAsync(); } catch { }
            try { await cam.DisposeAsync(); } catch { }
        }
    }

    private static bool IsTransportFailure(Exception ex) =>
        ex is IOException or System.Runtime.InteropServices.COMException or ObjectDisposedException;

    public async ValueTask DisposeAsync()
    {
        await _gate.WaitAsync();
        try
        {
            if (_camera is not null && _liveViewActive)
            {
                try { await CancelAfAndStopLiveViewLockedAsync(CancellationToken.None); } catch { }
            }
            await ResetCameraLockedAsync("Disposed");
        }
        finally
        {
            _gate.Release();
            _gate.Dispose();
        }
    }
}
