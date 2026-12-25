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
                            case "SetAfMode":
                            {
                                queryParams.TryGetValue("param1", out string? modeParam);
                                var (ok, normalizedMode, err) = await manager.SetAfModeAsync(modeParam ?? string.Empty, shutdownCts.Token);
                                if (!ok || normalizedMode is null)
                                {
                                    await WriteTextAsync(stream, 400, "Bad Request", err ?? "Invalid AF mode", shutdownCts.Token);
                                    return;
                                }

                                await WriteTextAsync(stream, 200, "OK", normalizedMode, shutdownCts.Token);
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
            $"\"afMode\":\"{EscapeJson(snap.AfMode)}\"," +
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
    string AfMode,
    string? LastCaptured,
    string? LastError);

internal sealed class CameraSessionManager : IAsyncDisposable
{
    private const int MaxCachedImages = 4;
    private const int EventPollIntervalMs = 50;
    private const int ConditionPollIntervalMs = 15;
    private const int LiveViewStartTimeoutMs = 2500;
    private const int LiveViewFramePollBudgetMs = 250;
    private const int LiveViewFramePollStepMs = 25;
    private const int StaleFrameCacheMaxAgeMs = 2000;
    private const int LiveFaceAfWindowMs = 2900;
    private const int QuickAfWindowMs = 1500;
    private const int QuickAfMinSettleMs = 450;
    private const int StandaloneLiveFaceAfWindowMs = 3200;
    private const int StandaloneQuickAfWindowMs = 1800;
    private const ushort PtpCanonRemoteReleaseOn = 0x9128;
    private const ushort PtpCanonRemoteReleaseOff = 0x9129;
    private const ushort PtpPropEvfState = 0xD1B7;
    private const ushort PtpPropSaveTo = 0xD11C;
    private const ushort PtpPropAvailableShots = 0xD11B;
    private const uint EvfStateReady = 1u;
    private const uint EvfStateOff = 2u;
    private const uint SaveToHostReady = 4u;
    private const uint ShutterButtonCompletely = 3u;
    private const uint ShutterModeNoAf = 1u;

    private readonly SemaphoreSlim _gate = new(1, 1);
    private readonly object _stateLock = new();
    private readonly ConcurrentDictionary<string, byte[]> _imageCache = new(StringComparer.OrdinalIgnoreCase);
    private readonly Queue<string> _imageOrder = new();

    private CanonCamera? _camera;
    private string _afMode = "quick";
    private string _activeAfRunMode = "quick";
    private bool _liveViewActive;
    private bool _afInProgress;
    private bool _afSawBusy;
    private long _afGeneration;
    private CancellationTokenSource? _afSafetyCts;
    private DateTime _afStartedUtc = DateTime.MinValue;
    private DateTime _lastKeepAliveUtc = DateTime.MinValue;

    // Deterministic PTP state mirrored from persistent session event subscriptions.
    private uint _evfState = EvfStateOff;
    private uint _cameraStatus;
    private uint _saveTo;
    private uint _availableShots;
    private long? _lastValidLvMadeAt;
    private long? _lastCaptureMadeAt;
    private byte[]? _lastValidLvBytes;
    private DateTime _lastValidLvUtc = DateTime.MinValue;
    private TaskCompletionSource<uint>? _activeCaptureTcs;
    private TaskCompletionSource<bool>? _captureAcceptedTcs;

    private int _captureSequence;
    private string? _lastCapturedName;
    private byte[]? _lastCapturedBytes;
    private string? _lastError;

    private uint ReadEvfState()
    {
        lock (_stateLock) return _evfState;
    }

    private void WriteEvfState(uint value)
    {
        lock (_stateLock) _evfState = value;
    }

    private uint ReadCameraStatus()
    {
        lock (_stateLock) return _cameraStatus;
    }

    private uint ReadSaveTo()
    {
        lock (_stateLock) return _saveTo;
    }

    private uint ReadAvailableShots()
    {
        lock (_stateLock) return _availableShots;
    }

    private bool ReadAfSawBusy()
    {
        lock (_stateLock) return _afSawBusy;
    }

    private void WriteAfSawBusy(bool value)
    {
        lock (_stateLock) _afSawBusy = value;
    }

    private static long? MadeAtToMs(CanonEvfFrameInfo info) =>
        info.MadeAt.HasValue ? (long)info.MadeAt.Value.TotalMilliseconds : null;

    private bool IsGhostLiveViewFrame(long? madeAtMs) =>
        _lastCaptureMadeAt.HasValue && madeAtMs.HasValue && madeAtMs.Value <= _lastCaptureMadeAt.Value;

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

    private static int GetAfWindowMsForMode(string mode) =>
        mode == "live_face" ? LiveFaceAfWindowMs : QuickAfWindowMs;

    private async Task ApplyEvfAfSystemLockedAsync(CanonCamera cam, string mode, CancellationToken ct)
    {
        if (mode == "quick")
        {
            var err = await cam.SetEvfAfSystemAsync(CanonEvfAfSystem.Quick, ct);
            if (err is not EdsError.OK)
            {
                Console.Error.WriteLine($"SetEvfAfSystem(Quick) returned {err}");
            }
        }
        else if (mode == "live_face")
        {
            var err = await cam.SetEvfAfSystemAsync(CanonEvfAfSystem.LiveFace, ct);
            if (err is not EdsError.OK)
            {
                Console.Error.WriteLine($"SetEvfAfSystem(LiveFace) returned {err}");
            }
        }
    }

    public async Task<(bool Ok, string? Mode, string? Error)> SetAfModeAsync(string mode, CancellationToken ct)
    {
        string normalized = (mode ?? string.Empty).Trim().ToLowerInvariant();
        if (normalized is not ("quick" or "live_face" or "manual"))
        {
            return (false, null, $"Unsupported AF mode '{mode}' (expected quick, live_face, or manual)");
        }

        await _gate.WaitAsync(ct);
        try
        {
            _afMode = normalized;

            if (_camera is not null)
            {
                if (_afInProgress)
                {
                    DisarmAfSafetyTimerLocked();
                    var cancelErr = await CancelAfWithRetryLockedAsync(_camera, ct);
                    if (cancelErr is not EdsError.OK)
                    {
                        Console.Error.WriteLine($"SetAfMode AF cancel returned {cancelErr}");
                    }
                    _afInProgress = false;
                    WriteAfSawBusy(false);
                }

                if (normalized is "quick" or "live_face")
                {
                    await ApplyEvfAfSystemLockedAsync(_camera, normalized, ct);
                }
            }

            Console.WriteLine($"AF mode set to '{normalized}'");
            return (true, normalized, null);
        }
        catch (Exception ex) when (IsTransportFailure(ex))
        {
            await ResetCameraLockedAsync($"SetAfMode transport error: {ex.Message}");
            return (true, normalized, null);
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
                return new CameraSnapshot(false, null, null, null, false, _afMode, _lastCapturedName, _lastError);
            }

            return new CameraSnapshot(
                true,
                _camera.Model,
                _camera.TransportName,
                _camera.BatteryLevelPercent,
                _liveViewActive,
                _afMode,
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

            if (ReadCameraStatus() != 0u)
            {
                await WaitForConditionPolledAsync(
                    _camera,
                    () => ReadCameraStatus() == 0u,
                    TimeSpan.FromMilliseconds(2000),
                    ct);
            }

            if (!_liveViewActive)
            {
                var err = await _camera.StartLiveViewAsync(ct);
                if (err is not EdsError.OK)
                {
                    return (false, $"StartLiveView returned {err}");
                }

                _liveViewActive = true;
            }

            var (gotFrame, frameErr) = await WaitForFirstFreshLiveViewFrameLockedAsync(ct);
            if (!gotFrame)
            {
                return (false, frameErr ?? "Live View started but no fresh frame arrived");
            }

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
                if (ReadCameraStatus() != 0u)
                {
                    await WaitForConditionPolledAsync(
                        _camera,
                        () => ReadCameraStatus() == 0u,
                        TimeSpan.FromMilliseconds(2000),
                        ct);
                }

                var startErr = await _camera.StartLiveViewAsync(ct);
                if (startErr is not EdsError.OK)
                {
                    return (false, null, $"Auto-StartLiveView returned {startErr}");
                }
                _liveViewActive = true;
            }

            var pollSw = Stopwatch.StartNew();
            while (true)
            {
                var (err, mem, info) = await _camera.GetLiveViewFrameAndInfoAsync(ct);
                if (err is EdsError.OK && mem.Length > 2 && mem.Span[0] == 0xFF && mem.Span[1] == 0xD8)
                {
                    long? madeAtMs = MadeAtToMs(info);
                    if (IsGhostLiveViewFrame(madeAtMs))
                    {
                        await _camera.DrainEventsAsync(ct);
                        if (pollSw.ElapsedMilliseconds >= LiveViewFramePollBudgetMs)
                        {
                            break;
                        }
                        await Task.Delay(LiveViewFramePollStepMs, ct);
                        continue;
                    }

                    if (_afInProgress)
                    {
                        if (info.AfBusy == true)
                        {
                            WriteAfSawBusy(true);
                        }
                        await _camera.DrainEventsAsync(ct);

                        long elapsedMs = (long)(DateTime.UtcNow - _afStartedUtc).TotalMilliseconds;
                        int afWindowMs = GetAfWindowMsForMode(_activeAfRunMode);
                        bool inFocus = info.AfFrame?.InFocus == true;
                        bool finished = _activeAfRunMode == "quick"
                            ? inFocus || (ReadAfSawBusy() && ReadEvfState() == EvfStateReady && elapsedMs >= QuickAfMinSettleMs) || elapsedMs >= afWindowMs
                            : inFocus || elapsedMs >= afWindowMs;
                        if (finished)
                        {
                            var cancelErr = await CancelAfWithRetryLockedAsync(_camera, ct);
                            if (cancelErr is not EdsError.OK)
                            {
                                Console.Error.WriteLine($"LiveView AF cancel returned {cancelErr}");
                            }
                            _afInProgress = false;
                            WriteAfSawBusy(false);
                            DisarmAfSafetyTimerLocked();
                        }
                    }
                    else if (info.AfBusy == false && ReadEvfState() != EvfStateReady)
                    {
                        // Synchronize EVF ready state when live EVF metadata proves AF is idle
                        // (eliminates any 600 ms stall if the body skips emitting a redundant 0xD1B7=1 event).
                        WriteEvfState(EvfStateReady);
                    }

                    byte[] bytes = mem.ToArray();
                    _lastValidLvMadeAt = madeAtMs;
                    _lastValidLvBytes = bytes;
                    _lastValidLvUtc = DateTime.UtcNow;
                    return (true, bytes, null);
                }

                bool transientEmpty = (err is EdsError.OK && mem.Length == 0)
                    || err is EdsError.ObjectNotReady or EdsError.DeviceBusy;
                if (!transientEmpty)
                {
                    return (false, null, $"GetLiveViewFrame returned {err}");
                }

                if (_afInProgress)
                {
                    WriteAfSawBusy(true);
                }

                await _camera.DrainEventsAsync(ct);
                if (pollSw.ElapsedMilliseconds >= LiveViewFramePollBudgetMs)
                {
                    break;
                }

                await Task.Delay(LiveViewFramePollStepMs, ct);
            }

            if (_lastValidLvBytes is not null
                && (DateTime.UtcNow - _lastValidLvUtc) < TimeSpan.FromMilliseconds(StaleFrameCacheMaxAgeMs))
            {
                return (true, _lastValidLvBytes, null);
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
                WriteEvfState(EvfStateOff);
                _lastValidLvBytes = null;
                _lastValidLvUtc = DateTime.MinValue;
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

            // During active Live View (e.g. countdown 4->2 or explicit OperatorDrawer AF button),
            // start non-blocking AF (0x9154) using Quick (also when in manual mode) or LiveFace (2900 ms).
            if (_liveViewActive)
            {
                string effectiveMode = _afMode == "live_face" ? "live_face" : "quick";
                if (_afInProgress)
                {
                    DisarmAfSafetyTimerLocked();
                    await CancelAfWithRetryLockedAsync(_camera, ct);
                    _afInProgress = false;
                }

                if (_afMode == "manual")
                {
                    await ApplyEvfAfSystemLockedAsync(_camera, effectiveMode, ct);
                }

                _activeAfRunMode = effectiveMode;
                WriteAfSawBusy(false);

                var afErr = await _camera.AutoFocusLiveViewAsync(ct);
                if (afErr is EdsError.OK)
                {
                    int windowMs = GetAfWindowMsForMode(effectiveMode);
                    _afInProgress = true;
                    _afStartedUtc = DateTime.UtcNow;
                    long generation = ++_afGeneration;
                    ArmAfSafetyTimerLocked(_camera, generation, windowMs);
                    return (true, $"Live View AF ({effectiveMode}, {windowMs} ms window) started (non-blocking)");
                }
                return (false, $"AutoFocusLiveView returned {afErr}");
            }

            // Standalone AF (OperatorDrawer button, test shot AF, or CLI `af`):
            // open LV, wait for fresh frame, run 0x9154 using Quick (also when in manual mode so
            // the operator can focus once before locking MF) or LiveFace (3200 ms window),
            // cancel AF, wait for 0xD1B7 == 1, then stop LV cleanly.
            if (ReadCameraStatus() != 0u)
            {
                await WaitForConditionPolledAsync(
                    _camera,
                    () => ReadCameraStatus() == 0u,
                    TimeSpan.FromMilliseconds(2000),
                    ct);
            }

            string standaloneMode = _afMode == "live_face" ? "live_face" : "quick";
            int standaloneWindowMs = standaloneMode == "live_face"
                ? StandaloneLiveFaceAfWindowMs
                : StandaloneQuickAfWindowMs;
            await ApplyEvfAfSystemLockedAsync(_camera, standaloneMode, ct);

            var startErr = await _camera.StartLiveViewAsync(ct);
            if (startErr is not EdsError.OK)
            {
                return (false, $"StartLiveView for AF returned {startErr}");
            }
            _liveViewActive = true;

            var (gotFrame, frameErr) = await WaitForFirstFreshLiveViewFrameLockedAsync(ct);
            if (!gotFrame)
            {
                await CancelAfAndStopLiveViewLockedAsync(ct);
                return (false, frameErr ?? "Live View frame not ready for AF");
            }

            WriteAfSawBusy(false);
            var standaloneAfErr = await _camera.AutoFocusLiveViewAsync(ct);
            if (standaloneAfErr is EdsError.OK)
            {
                bool sawBusy = false;
                var deadline = Stopwatch.StartNew();
                while (deadline.ElapsedMilliseconds < standaloneWindowMs)
                {
                    var (fe, mem, info) = await _camera.GetLiveViewFrameAndInfoAsync(ct);
                    if (fe is EdsError.OK && mem.Length > 2)
                    {
                        if (info.AfBusy == true)
                        {
                            sawBusy = true;
                        }
                        if (info.AfFrame?.InFocus == true)
                        {
                            break;
                        }
                    }
                    else if ((fe is EdsError.OK && mem.Length == 0)
                        || fe is EdsError.ObjectNotReady or EdsError.DeviceBusy)
                    {
                        sawBusy = true;
                    }

                    await _camera.DrainEventsAsync(ct);
                    if (ReadEvfState() != EvfStateReady || ReadAfSawBusy())
                    {
                        sawBusy = true;
                    }

                    if (standaloneMode == "quick"
                        && sawBusy
                        && ReadEvfState() == EvfStateReady
                        && deadline.ElapsedMilliseconds >= QuickAfMinSettleMs)
                    {
                        break;
                    }
                    await Task.Delay(35, ct);
                }

                await CancelAfWithRetryLockedAsync(_camera, ct);
                WriteAfSawBusy(false);
                await WaitForConditionPolledAsync(
                    _camera,
                    () => ReadEvfState() == EvfStateReady,
                    TimeSpan.FromMilliseconds(600),
                    ct);
            }

            await _camera.StopLiveViewAsync(ct);
            _liveViewActive = false;
            WriteEvfState(EvfStateOff);
            _lastValidLvBytes = null;
            _lastValidLvUtc = DateTime.MinValue;
            return standaloneAfErr is EdsError.OK
                ? (true, $"Live View AF ({standaloneMode}) locked and released")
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

            _ = useAutofocus;
            var totalSw = Stopwatch.StartNew();

            // 1. Release any in-flight Live View contrast AF before shutter without stopping Live View.
            if (_afInProgress)
            {
                DisarmAfSafetyTimerLocked();
                await CancelAfWithRetryLockedAsync(_camera, ct);
                _afInProgress = false;
                WriteAfSawBusy(false);
            }

            // 2-3. Deterministic event-driven settle: wait for 0xD1B7 == 1 (LV/AF idle) and 0xC18B == 0.
            long evfWaitStart = totalSw.ElapsedMilliseconds;
            if (_liveViewActive && ReadEvfState() != EvfStateReady)
            {
                await WaitForConditionPolledAsync(
                    _camera,
                    () => ReadEvfState() == EvfStateReady,
                    TimeSpan.FromMilliseconds(600),
                    ct);
            }

            if (ReadCameraStatus() != 0u)
            {
                await WaitForConditionPolledAsync(
                    _camera,
                    () => ReadCameraStatus() == 0u,
                    TimeSpan.FromMilliseconds(1500),
                    ct);
            }
            long evfWaitMs = totalSw.ElapsedMilliseconds - evfWaitStart;

            // 4. Only re-assert SaveTo=Host if host destination / AvailableShots dropped.
            if (ReadSaveTo() != SaveToHostReady || ReadAvailableShots() == 0u)
            {
                await _camera.SetSaveToAsync(EdsSaveTo.Host, ct);
                await WaitForConditionPolledAsync(
                    _camera,
                    () => ReadSaveTo() == SaveToHostReady && ReadAvailableShots() > 0u,
                    TimeSpan.FromMilliseconds(1200),
                    ct);
            }

            // 5. Snapshot last valid LV clock reference and invalidate pre-shot LV frame cache
            // so ghost frames arriving after capture are never served to the kiosk UI.
            long? lvRefMadeAt = _lastValidLvMadeAt;
            DateTime lvRefUtc = _lastValidLvUtc;
            _lastValidLvBytes = null;
            _lastValidLvUtc = DateTime.MinValue;

            // 6. Arm persistent ObjectAdded + capture-accepted completions before firing shutter.
            var objectTcs = new TaskCompletionSource<uint>(TaskCreationOptions.RunContinuationsAsynchronously);
            var acceptTcs = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            bool transferFinished = false;
            lock (_stateLock)
            {
                _activeCaptureTcs = objectTcs;
                _captureAcceptedTcs = acceptTcs;
            }

            try
            {
                // 7. Verified Trial 2C sequence on Canon EOS 1300D:
                // 0x9128(3, 1) held until 0xC18B == 1 (or ObjectAdded), then always 0x9129(3) in finally.
                long shotStartMs = totalSw.ElapsedMilliseconds;
                var (capErr, cmdMs, acceptMs) = await FireDeterministicShotLockedAsync(_camera, acceptTcs, ct);
                if (capErr is not EdsError.OK)
                {
                    await WaitForConditionPolledAsync(
                        _camera,
                        () => (!_liveViewActive || ReadEvfState() == EvfStateReady) && ReadCameraStatus() == 0u,
                        TimeSpan.FromMilliseconds(600),
                        ct);

                    acceptTcs = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
                    lock (_stateLock)
                    {
                        _captureAcceptedTcs = acceptTcs;
                    }

                    shotStartMs = totalSw.ElapsedMilliseconds;
                    (capErr, cmdMs, acceptMs) = await FireDeterministicShotLockedAsync(_camera, acceptTcs, ct);
                }

                if (capErr is not EdsError.OK)
                {
                    return (false, null, null, $"Shutter release returned {capErr}");
                }

                using var timeoutCts = CancellationTokenSource.CreateLinkedTokenSource(ct);
                timeoutCts.CancelAfter(TimeSpan.FromSeconds(8));
                uint handle = await objectTcs.Task.WaitAsync(timeoutCts.Token);
                long objMs = totalSw.ElapsedMilliseconds - shotStartMs;

                long dlStartMs = totalSw.ElapsedMilliseconds;
                using var ms = new MemoryStream(8 * 1024 * 1024);
                var dlErr = await _camera.DownloadAsync(handle, ms, timeoutCts.Token);
                var tcErr = await _camera.TransferCompleteAsync(handle, CancellationToken.None);
                if (tcErr is EdsError.OK)
                {
                    transferFinished = true;
                }
                long dlMs = totalSw.ElapsedMilliseconds - dlStartMs;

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

                Console.WriteLine(
                    $"Capture OK: {fileName} evfWait={evfWaitMs}ms cmd={cmdMs}ms accept={acceptMs}ms obj={objMs}ms dl={dlMs}ms total={totalSw.ElapsedMilliseconds}ms ({bytes.Length:N0} B)");

                return (true, fileName, bytes, null);
            }
            finally
            {
                if (!transferFinished && objectTcs.Task.IsCompletedSuccessfully && _camera is { } activeCam)
                {
                    try
                    {
                        await activeCam.CancelTransferAsync(objectTcs.Task.Result, CancellationToken.None);
                    }
                    catch
                    {
                        // Best-effort cleanup of 2-slot camera RAM buffer on failed/timed-out download.
                    }
                }

                if (lvRefMadeAt.HasValue && lvRefUtc != DateTime.MinValue)
                {
                    long elapsedSinceLastLvMs = (long)(DateTime.UtcNow - lvRefUtc).TotalMilliseconds;
                    _lastCaptureMadeAt = lvRefMadeAt.Value + Math.Max(0, elapsedSinceLastLvMs - 100);
                }

                lock (_stateLock)
                {
                    if (ReferenceEquals(_activeCaptureTcs, objectTcs))
                    {
                        _activeCaptureTcs = null;
                    }
                    _captureAcceptedTcs = null;
                }
            }
        }
        catch (OperationCanceledException) when (!ct.IsCancellationRequested)
        {
            return (false, null, null, "Timeout waiting for camera image transfer (8 s)");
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

    private static async Task<(EdsError Error, long CmdMs, long AcceptMs)> FireDeterministicShotLockedAsync(
        CanonCamera cam,
        TaskCompletionSource<bool> acceptTcs,
        CancellationToken ct)
    {
        var sw = Stopwatch.StartNew();
        var onErr = await cam.SendRawCommandAsync(
            PtpCanonRemoteReleaseOn,
            ShutterButtonCompletely,
            ShutterModeNoAf);
        long cmdMs = sw.ElapsedMilliseconds;

        if (onErr is EdsError.NotSupported)
        {
            var tpErr = await cam.TakePictureAsync(ct);
            long tpMs = sw.ElapsedMilliseconds;
            return (tpErr, tpMs, tpMs);
        }

        try
        {
            if (onErr is EdsError.OK)
            {
                await WaitForConditionPolledAsync(
                    cam,
                    () => acceptTcs.Task.IsCompleted,
                    TimeSpan.FromMilliseconds(400),
                    ct);
                return (EdsError.OK, cmdMs, sw.ElapsedMilliseconds);
            }

            return (onErr, cmdMs, cmdMs);
        }
        finally
        {
            if (onErr is EdsError.OK)
            {
                try
                {
                    await cam.SendRawCommandAsync(
                        PtpCanonRemoteReleaseOff,
                        ShutterButtonCompletely);
                }
                catch
                {
                    // Best-effort shutter release cleanup so body never stays held in DeviceBusy.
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
                    await _camera.KeepDeviceOnAsync(ct);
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

            lock (_stateLock)
            {
                _evfState = EvfStateOff;
                _afSawBusy = false;
                _cameraStatus = 0u;
                _saveTo = 0u;
                _availableShots = 0u;
                _activeCaptureTcs = null;
                _captureAcceptedTcs = null;
            }

            AttachPersistentEventHandlers(cam);

            var openErr = await cam.OpenSessionAsync(ct);
            if (openErr is not EdsError.OK)
            {
                _lastError = $"OpenSession returned {openErr}";
                await cam.DisposeAsync();
                return false;
            }

            cam.StartEventPolling(TimeSpan.FromMilliseconds(EventPollIntervalMs));

            var (evfRawErr, evfRawVal) = await cam.GetRawPropertyAsync(PtpPropEvfState, ct);
            if (evfRawErr is EdsError.OK)
            {
                WriteEvfState(evfRawVal);
            }

            await cam.CancelAutoFocusAsync(ct);
            await cam.SetAutoPowerOffAsync(0, ct);
            await cam.SetSaveToAsync(EdsSaveTo.Host, ct);
            await WaitForConditionPolledAsync(
                cam,
                () => ReadSaveTo() == SaveToHostReady && ReadAvailableShots() > 0u,
                TimeSpan.FromMilliseconds(1200),
                ct);

            var (driveErr, driveMode) = await cam.GetDriveModeAsync(ct);
            if (driveErr is EdsError.OK && driveMode != EdsDriveMode.SingleShooting)
            {
                var setDriveErr = await cam.SetDriveModeAsync(EdsDriveMode.SingleShooting, ct);
                Console.WriteLine($"DriveMode was {driveMode}, switched to SingleShooting -> {setDriveErr}");
            }

            if (_afMode is "quick" or "live_face")
            {
                await ApplyEvfAfSystemLockedAsync(cam, _afMode, ct);
            }

            _camera = cam;
            _liveViewActive = false;
            _lastValidLvMadeAt = null;
            _lastCaptureMadeAt = null;
            _lastValidLvBytes = null;
            _lastValidLvUtc = DateTime.MinValue;
            _lastError = null;
            _lastKeepAliveUtc = DateTime.UtcNow;
            Console.WriteLine(
                $"Connected: {cam.Model} via {cam.TransportName} (Battery {cam.BatteryLevelPercent}%, SaveTo={ReadSaveTo()}, AvailShots={ReadAvailableShots()}, EvfState={ReadEvfState()})");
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

    private void AttachPersistentEventHandlers(CanonCamera cam)
    {
        cam.PropertyChanged += (_, e) =>
        {
            lock (_stateLock)
            {
                if (e.PtpCode == PtpPropEvfState)
                {
                    _evfState = e.Value;
                    if (e.Value != EvfStateReady)
                    {
                        _afSawBusy = true;
                    }
                }
                else if (e.PtpCode == PtpPropSaveTo)
                {
                    _saveTo = e.Value;
                }
                else if (e.PtpCode == PtpPropAvailableShots)
                {
                    _availableShots = e.Value;
                }
            }
        };

        cam.StateChanged += (_, e) =>
        {
            if (e.EventType != CanonEventType.CameraStatusChanged)
            {
                return;
            }

            TaskCompletionSource<bool>? acceptTcs = null;
            lock (_stateLock)
            {
                _cameraStatus = e.Param;
                if (e.Param == 1u)
                {
                    acceptTcs = _captureAcceptedTcs;
                }
            }
            acceptTcs?.TrySetResult(true);
        };

        cam.ObjectAdded += (_, e) =>
        {
            TaskCompletionSource<uint>? captureTcs;
            TaskCompletionSource<bool>? acceptTcs;
            lock (_stateLock)
            {
                captureTcs = _activeCaptureTcs;
                acceptTcs = _captureAcceptedTcs;
            }

            acceptTcs?.TrySetResult(true);
            if (captureTcs is not null && captureTcs.TrySetResult(e.ObjectHandle))
            {
                return;
            }

            // Orphaned/late ObjectAdded after timeout or error: cancel transfer in background under _gate
            // so the camera's 2-slot RAM buffer never fills up and stays stuck in DeviceBusy.
            uint orphanHandle = e.ObjectHandle;
            _ = Task.Run(async () =>
            {
                bool acquired;
                try
                {
                    acquired = await _gate.WaitAsync(TimeSpan.FromSeconds(5));
                }
                catch (ObjectDisposedException)
                {
                    return;
                }

                if (!acquired)
                {
                    return;
                }

                try
                {
                    if (_camera is { } activeCam && ReferenceEquals(activeCam, cam))
                    {
                        var cancelErr = await activeCam.CancelTransferAsync(orphanHandle, CancellationToken.None);
                        Console.WriteLine($"Cancelled orphaned transfer 0x{orphanHandle:X8} -> {cancelErr}");
                    }
                }
                catch
                {
                    // Best-effort cleanup of orphaned camera RAM slot.
                }
                finally
                {
                    _gate.Release();
                }
            });
        };

        cam.ConnectionLost += (_, args) =>
        {
            _ = Task.Run(async () =>
            {
                try
                {
                    await _gate.WaitAsync();
                }
                catch (ObjectDisposedException)
                {
                    return;
                }

                try
                {
                    if (ReferenceEquals(_camera, cam))
                    {
                        await ResetCameraLockedAsync($"USB connection lost: {args.Error.Message}");
                    }
                }
                finally
                {
                    _gate.Release();
                }
            });
        };
    }

    private static async Task<bool> WaitForConditionPolledAsync(
        CanonCamera cam,
        Func<bool> predicate,
        TimeSpan timeout,
        CancellationToken ct)
    {
        if (predicate())
        {
            return true;
        }

        var sw = Stopwatch.StartNew();
        while (sw.Elapsed < timeout)
        {
            await cam.DrainEventsAsync(ct);
            if (predicate())
            {
                return true;
            }

            TimeSpan remaining = timeout - sw.Elapsed;
            if (remaining <= TimeSpan.Zero)
            {
                break;
            }

            TimeSpan step = remaining < TimeSpan.FromMilliseconds(ConditionPollIntervalMs)
                ? remaining
                : TimeSpan.FromMilliseconds(ConditionPollIntervalMs);
            await Task.Delay(step, ct);
        }

        await cam.DrainEventsAsync(ct);
        return predicate();
    }

    private static async Task<EdsError> CancelAfWithRetryLockedAsync(CanonCamera cam, CancellationToken ct)
    {
        var err = await cam.CancelAutoFocusAsync(ct);
        if (err is EdsError.DeviceBusy)
        {
            await cam.DrainEventsAsync(ct);
            await Task.Delay(ConditionPollIntervalMs, ct);
            err = await cam.CancelAutoFocusAsync(ct);
        }
        return err;
    }

    private void DisarmAfSafetyTimerLocked()
    {
        if (_afSafetyCts is not null)
        {
            try { _afSafetyCts.Cancel(); } catch { }
            _afSafetyCts = null;
        }
    }

    private void ArmAfSafetyTimerLocked(CanonCamera cam, long generation, int windowMs)
    {
        DisarmAfSafetyTimerLocked();
        var cts = new CancellationTokenSource();
        CancellationToken token = cts.Token;
        _afSafetyCts = cts;

        _ = Task.Run(async () =>
        {
            try
            {
                try
                {
                    await Task.Delay(windowMs, token);
                }
                catch (OperationCanceledException)
                {
                    return;
                }

                bool acquired;
                try
                {
                    acquired = await _gate.WaitAsync(TimeSpan.FromSeconds(2));
                }
                catch (ObjectDisposedException)
                {
                    return;
                }

                if (!acquired)
                {
                    return;
                }

                try
                {
                    if (!ReferenceEquals(_camera, cam) || !_afInProgress || _afGeneration != generation)
                    {
                        return;
                    }

                    var err = await CancelAfWithRetryLockedAsync(cam, CancellationToken.None);
                    if (err is not EdsError.OK)
                    {
                        Console.Error.WriteLine($"AF safety cancel returned {err}");
                    }
                    _afInProgress = false;
                    WriteAfSawBusy(false);
                    DisarmAfSafetyTimerLocked();
                }
                catch (Exception ex)
                {
                    Console.Error.WriteLine($"AF safety cancel error: {ex.Message}");
                    _afInProgress = false;
                    WriteAfSawBusy(false);
                    DisarmAfSafetyTimerLocked();
                }
                finally
                {
                    _gate.Release();
                }
            }
            finally
            {
                cts.Dispose();
            }
        });
    }

    private async Task<(bool Ok, string? Error)> WaitForFirstFreshLiveViewFrameLockedAsync(CancellationToken ct)
    {
        if (_camera is null) return (false, "Camera disconnected");
        var deadline = Stopwatch.StartNew();
        while (deadline.ElapsedMilliseconds < LiveViewStartTimeoutMs)
        {
            var (err, mem, info) = await _camera.GetLiveViewFrameAndInfoAsync(ct);
            if (err is EdsError.OK && mem.Length > 2 && mem.Span[0] == 0xFF && mem.Span[1] == 0xD8)
            {
                long? madeAtMs = MadeAtToMs(info);
                if (!IsGhostLiveViewFrame(madeAtMs))
                {
                    _lastValidLvMadeAt = madeAtMs;
                    _lastValidLvBytes = mem.ToArray();
                    _lastValidLvUtc = DateTime.UtcNow;
                    return (true, null);
                }
            }
            else if (err is not EdsError.OK and not EdsError.ObjectNotReady and not EdsError.DeviceBusy)
            {
                return (false, $"GetLiveViewFrame returned {err}");
            }

            await _camera.DrainEventsAsync(ct);
            await Task.Delay(LiveViewFramePollStepMs, ct);
        }

        return (false, $"Live View frame not ready within {LiveViewStartTimeoutMs} ms");
    }

    private async Task CancelAfAndStopLiveViewLockedAsync(CancellationToken ct)
    {
        if (_camera is null) return;
        DisarmAfSafetyTimerLocked();
        _afInProgress = false;
        WriteAfSawBusy(false);
        await CancelAfWithRetryLockedAsync(_camera, ct);
        await _camera.StopLiveViewAsync(ct);
        _liveViewActive = false;
        WriteEvfState(EvfStateOff);
        _lastValidLvBytes = null;
        _lastValidLvUtc = DateTime.MinValue;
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
        DisarmAfSafetyTimerLocked();
        _lastValidLvMadeAt = null;
        _lastCaptureMadeAt = null;
        _lastValidLvBytes = null;
        _lastValidLvUtc = DateTime.MinValue;
        lock (_stateLock)
        {
            _evfState = EvfStateOff;
            _afSawBusy = false;
            _cameraStatus = 0u;
            _saveTo = 0u;
            _availableShots = 0u;
            _activeCaptureTcs?.TrySetCanceled();
            _activeCaptureTcs = null;
            _captureAcceptedTcs?.TrySetCanceled();
            _captureAcceptedTcs = null;
        }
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
