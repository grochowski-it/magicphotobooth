using System.Buffers.Binary;
using System.Collections.Concurrent;
using System.Diagnostics;
using System.Globalization;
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
            "probe-af" => await RunProbeAfAsync(),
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
              probe-af                             Diagnostic AF probe: AEMode, FocusState, 0xD1BA read-back, 0x9154 vs 0x9128(1,0)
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

    private static async Task<int> RunProbeAfAsync()
    {
        string? deviceId = null;
        foreach (var (id, _) in CanonCamera.EnumerateWpdCameras())
        {
            deviceId = id;
            break;
        }

        if (deviceId is null)
        {
            Console.Error.WriteLine("PROBE-AF FAILED: No Canon WPD camera connected");
            return 1;
        }

        var sw = Stopwatch.StartNew();
        CanonCamera? cam = null;
        bool liveViewStarted = false;

        try
        {
            cam = await CanonCamera.ConnectWpdAutoAsync(deviceId, CancellationToken.None);
            Console.WriteLine($"[+{sw.ElapsedMilliseconds}ms] Connected WPD transport={cam.TransportName}");

            cam.PropertyChanged += (_, e) =>
            {
                if (e.PtpCode is 0xD1B7 or 0xD1BA or 0xD105 or 0xD108 or 0xD1A8)
                {
                    Console.WriteLine($"[+{sw.ElapsedMilliseconds}ms] EVT PropertyChanged ptp=0x{e.PtpCode:X4} ({e.PropertyId}) val=0x{e.Value:X} ({e.Value})");
                }
            };
            cam.StateChanged += (_, e) =>
            {
                Console.WriteLine($"[+{sw.ElapsedMilliseconds}ms] EVT StateChanged type={e.EventType} param=0x{e.Param:X} ({e.Param})");
            };

            var openErr = await cam.OpenSessionAsync(CancellationToken.None);
            Console.WriteLine($"[+{sw.ElapsedMilliseconds}ms] OpenSession -> {openErr} (Model={cam.Model}, Battery={cam.BatteryLevelPercent}%)");
            if (openErr is not EdsError.OK)
            {
                return 1;
            }

            cam.StartEventPolling(TimeSpan.FromMilliseconds(50));
            await cam.DrainEventsAsync(CancellationToken.None);

            Console.WriteLine("=== [1] Camera & Mode Diagnostics ===");
            var (aeErr, aeMode) = await cam.GetAEModeAsync(CancellationToken.None);
            uint aeRaw = (uint)aeMode;
            var (aeLabel, isBasic) = CameraSessionManager.DescribeAeMode(aeRaw);
            Console.WriteLine($"[+{sw.ElapsedMilliseconds}ms] AEMode: err={aeErr}, raw=0x{aeRaw:X} ({aeRaw}), label={aeLabel ?? "null"}, isBasicZone={(isBasic.HasValue ? isBasic.Value.ToString() : "null")}");

            var (focusErr, focusState) = await cam.GetFocusStateAsync(CancellationToken.None);
            Console.WriteLine($"[+{sw.ElapsedMilliseconds}ms] FocusState: err={focusErr}, AutoFocusAvailable={focusState.AutoFocusAvailable}, FocusMode={focusState.FocusMode}, LensAttached={focusState.LensAttached}, LensPresent={focusState.LensPresent}, LensName='{focusState.LensName ?? ""}'");

            uint[]? allowedBefore = await cam.GetRawAllowedValuesAsync(0xD1BA, CancellationToken.None);
            Console.WriteLine($"[+{sw.ElapsedMilliseconds}ms] AllowedValues(0xD1BA) BEFORE LV: {FormatAllowedValues(allowedBefore)}");

            var (evfAfInitErr, evfAfInit) = await cam.GetEvfAfSystemAsync(CancellationToken.None);
            Console.WriteLine($"[+{sw.ElapsedMilliseconds}ms] Initial GetEvfAfSystem(0xD1BA): err={evfAfInitErr}, val={evfAfInit} (0x{(uint)evfAfInit:X})");

            Console.WriteLine("=== [2] Write + Read-Back 0xD1BA = Quick (0) BEFORE StartLiveView ===");
            var setBeforeErr = await cam.SetEvfAfSystemAsync(CanonEvfAfSystem.Quick, CancellationToken.None);
            try { await cam.RequestPropertyPushAsync(0xD1BA, CancellationToken.None); } catch { }
            await cam.DrainEventsAsync(CancellationToken.None);
            var (rbBeforeErr, rbBeforeVal) = await cam.GetEvfAfSystemAsync(CancellationToken.None);
            Console.WriteLine($"[+{sw.ElapsedMilliseconds}ms] SetEvfAfSystem(Quick) BEFORE LV -> {setBeforeErr}; Read-back -> err={rbBeforeErr}, val={rbBeforeVal} (0x{(uint)rbBeforeVal:X})");

            Console.WriteLine("=== [3] StartLiveView + Write + Read-Back 0xD1BA = Quick (0) AFTER StartLiveView ===");
            var startLvErr = await cam.StartLiveViewAsync(CancellationToken.None);
            Console.WriteLine($"[+{sw.ElapsedMilliseconds}ms] StartLiveView -> {startLvErr}");
            if (startLvErr is not EdsError.OK)
            {
                return 1;
            }
            liveViewStarted = true;

            var waitSw = Stopwatch.StartNew();
            while (waitSw.ElapsedMilliseconds < 2500)
            {
                var (fe, mem, _) = await cam.GetLiveViewFrameAndInfoAsync(CancellationToken.None);
                await cam.DrainEventsAsync(CancellationToken.None);
                if (fe is EdsError.OK && mem.Length > 2 && mem.Span[0] == 0xFF && mem.Span[1] == 0xD8)
                {
                    Console.WriteLine($"[+{sw.ElapsedMilliseconds}ms] First fresh LV frame arrived ({mem.Length:N0} B in {waitSw.ElapsedMilliseconds}ms)");
                    break;
                }
                await Task.Delay(30);
            }

            uint[]? allowedAfter = await cam.GetRawAllowedValuesAsync(0xD1BA, CancellationToken.None);
            Console.WriteLine($"[+{sw.ElapsedMilliseconds}ms] AllowedValues(0xD1BA) AFTER LV: {FormatAllowedValues(allowedAfter)}");

            var setAfterErr = await cam.SetEvfAfSystemAsync(CanonEvfAfSystem.Quick, CancellationToken.None);
            try { await cam.RequestPropertyPushAsync(0xD1BA, CancellationToken.None); } catch { }
            await cam.DrainEventsAsync(CancellationToken.None);
            var (rbAfterErr, rbAfterVal) = await cam.GetEvfAfSystemAsync(CancellationToken.None);
            Console.WriteLine($"[+{sw.ElapsedMilliseconds}ms] SetEvfAfSystem(Quick) AFTER LV -> {setAfterErr}; Read-back -> err={rbAfterErr}, val={rbAfterVal} (0x{(uint)rbAfterVal:X})");

            Console.WriteLine("=== [4] Probe A: 0x9154 (AutoFocusLiveViewAsync) ===");
            var af9154Err = await cam.AutoFocusLiveViewAsync(CancellationToken.None);
            Console.WriteLine($"[+{sw.ElapsedMilliseconds}ms] AutoFocusLiveView(0x9154) -> {af9154Err}");
            try
            {
                await ProbeLiveViewAfWindowAsync(cam, sw, "0x9154", 2000);
            }
            finally
            {
                var cancelA = await cam.CancelAutoFocusAsync(CancellationToken.None);
                await cam.DrainEventsAsync(CancellationToken.None);
                Console.WriteLine($"[+{sw.ElapsedMilliseconds}ms] CancelAutoFocus after 0x9154 -> {cancelA}");
            }

            await Task.Delay(250);
            await cam.DrainEventsAsync(CancellationToken.None);

            Console.WriteLine("=== [5] Probe B: 0x9128(1, 0) (RemoteReleaseOn Half-Press) ===");
            var halfOnErr = await cam.SendRawCommandAsync(0x9128, 1u, 0u);
            Console.WriteLine($"[+{sw.ElapsedMilliseconds}ms] SendRawCommand(0x9128, 1, 0) -> {halfOnErr}");
            try
            {
                await ProbeLiveViewAfWindowAsync(cam, sw, "0x9128(1,0)", 2000);
            }
            finally
            {
                var halfOffErr = await cam.SendRawCommandAsync(0x9129, 1u);
                var cancelB = await cam.CancelAutoFocusAsync(CancellationToken.None);
                await cam.DrainEventsAsync(CancellationToken.None);
                Console.WriteLine($"[+{sw.ElapsedMilliseconds}ms] Release 0x9129(1) -> {halfOffErr}, CancelAutoFocus -> {cancelB}");
            }

            Console.WriteLine($"[+{sw.ElapsedMilliseconds}ms] PROBE-AF COMPLETE");
            return 0;
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine($"PROBE-AF ERROR: {ex}");
            return 1;
        }
        finally
        {
            if (cam is not null)
            {
                try { await cam.CancelAutoFocusAsync(CancellationToken.None); } catch { }
                if (liveViewStarted)
                {
                    try { await cam.StopLiveViewAsync(CancellationToken.None); } catch { }
                }
                try { await cam.StopEventPollingAsync(); } catch { }
                try { await cam.CloseSessionAsync(CancellationToken.None); } catch { }
                try { await cam.DisposeAsync(); } catch { }
            }
        }
    }

    private static async Task ProbeLiveViewAfWindowAsync(CanonCamera cam, Stopwatch sw, string label, int windowMs)
    {
        var probeSw = Stopwatch.StartNew();
        int sample = 0;
        while (probeSw.ElapsedMilliseconds < windowMs)
        {
            sample++;
            var (fe, mem, info) = await cam.GetLiveViewFrameAndInfoAsync(CancellationToken.None);
            await cam.DrainEventsAsync(CancellationToken.None);
            var (evfErr, evfState) = await cam.GetRawPropertyAsync(0xD1B7, CancellationToken.None);
            string frameDesc = info.AfFrame is { } f
                ? $"AfFrame(InFocus={f.InFocus},State=0x{f.State:X},Rect={f.X},{f.Y},{f.Width}x{f.Height})"
                : $"AfFrame=null(rawBytes={info.AfFrames.Length})";
            Console.WriteLine(
                $"[+{sw.ElapsedMilliseconds}ms] [{label} +{probeSw.ElapsedMilliseconds}ms #{sample}] LV={fe}({mem.Length}B) 0xD1B7={(evfErr is EdsError.OK ? evfState.ToString(CultureInfo.InvariantCulture) : evfErr.ToString())} AfBusy={(info.AfBusy.HasValue ? info.AfBusy.Value.ToString() : "null")} {frameDesc}");
            await Task.Delay(80);
        }
    }

    private static string FormatAllowedValues(uint[]? values)
    {
        if (values is null) return "null";
        if (values.Length == 0) return "[]";
        return "[" + string.Join(", ", values.Select(v => $"0x{v:X}({v})")) + "]";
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

        await using var manager = new CameraSessionManager();
        var activeClients = new ConcurrentDictionary<long, Task>();
        long clientSeq = 0;

        // Bind :5513 BEFORE opening WPD USB so callers immediately see /health instead of dual-spawning.
        Task watchdogTask = Task.Run(() => manager.RunWatchdogLoopAsync(cts.Token));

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

                long id = Interlocked.Increment(ref clientSeq);
                var doneTcs = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
                activeClients[id] = doneTcs.Task;
                _ = Task.Run(async () =>
                {
                    try
                    {
                        await HandleHttpClientAsync(client, manager, cts);
                    }
                    finally
                    {
                        activeClients.TryRemove(id, out _);
                        doneTcs.TrySetResult();
                    }
                });
            }
        }
        finally
        {
            listener.Stop();
            cts.Cancel();

            // Wait briefly for watchdog & in-flight HTTP handlers before disposing CameraSessionManager._gate.
            var pending = new List<Task> { watchdogTask };
            pending.AddRange(activeClients.Values);
            try
            {
                await Task.WhenAll(pending).WaitAsync(TimeSpan.FromMilliseconds(1500));
            }
            catch
            {
                // Bounded shutdown wait elapsed or tasks cancelled.
            }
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
            NetworkStream stream;
            try
            {
                stream = client.GetStream();
            }
            catch
            {
                return;
            }

            await using (stream)
            {
                try
                {
                    using var readCts = CancellationTokenSource.CreateLinkedTokenSource(shutdownCts.Token);
                    readCts.CancelAfter(TimeSpan.FromSeconds(10));
                    string? requestLine = await ReadRequestLineAsync(stream, readCts.Token);
                if (string.IsNullOrWhiteSpace(requestLine))
                {
                    return;
                }

                using var reqCts = CancellationTokenSource.CreateLinkedTokenSource(shutdownCts.Token);
                reqCts.CancelAfter(TimeSpan.FromSeconds(20));
                CancellationToken reqCt = reqCts.Token;

                string[] parts = requestLine.Split(' ');
                if (parts.Length < 2)
                {
                    await WriteTextAsync(stream, 400, "Bad Request", "Bad Request", reqCt);
                    return;
                }

                string rawTarget = parts[1];
                int qIndex = rawTarget.IndexOf('?');
                string path = qIndex >= 0 ? rawTarget[..qIndex] : rawTarget;
                string query = qIndex >= 0 ? rawTarget[(qIndex + 1)..] : string.Empty;
                Dictionary<string, string> queryParams;
                try
                {
                    queryParams = ParseQuery(query);
                }
                catch (UriFormatException)
                {
                    await WriteTextAsync(stream, 400, "Bad Request", "Malformed URL query encoding", reqCt);
                    return;
                }

                if (path.Equals("/health", StringComparison.OrdinalIgnoreCase))
                {
                    var snap = await manager.GetStatusSnapshotAsync(reqCt);
                    await WriteResponseAsync(
                        stream,
                        200,
                        "OK",
                        "application/json; charset=utf-8",
                        Encoding.UTF8.GetBytes(FormatHealthJson(snap)),
                        reqCt);
                    return;
                }

                if (path.Equals("/shutdown", StringComparison.OrdinalIgnoreCase))
                {
                    await WriteTextAsync(stream, 200, "OK", "SHUTTING_DOWN", reqCt);
                    shutdownCts.Cancel();
                    return;
                }

                if (path.Equals("/liveview.jpg", StringComparison.OrdinalIgnoreCase))
                {
                    var (ok, jpeg, err) = await manager.GetLiveViewFrameAsync(reqCt);
                    if (!ok || jpeg is null)
                    {
                        await WriteTextAsync(stream, 503, "Service Unavailable", err ?? "Live View frame unavailable", reqCt);
                        return;
                    }

                    await WriteResponseAsync(stream, 200, "OK", "image/jpeg", jpeg, reqCt);
                    return;
                }

                if (path.Equals("/preview.jpg", StringComparison.OrdinalIgnoreCase))
                {
                    byte[]? preview = manager.GetLastCapturedBytes();
                    if (preview is null)
                    {
                        await WriteTextAsync(stream, 404, "Not Found", "No captured image yet", reqCt);
                        return;
                    }

                    await WriteResponseAsync(stream, 200, "OK", "image/jpeg", preview, reqCt);
                    return;
                }

                if (path.StartsWith("/image/", StringComparison.OrdinalIgnoreCase))
                {
                    string requested;
                    try
                    {
                        requested = Uri.UnescapeDataString(path["/image/".Length..]);
                    }
                    catch (UriFormatException)
                    {
                        await WriteTextAsync(stream, 400, "Bad Request", "Malformed image filename", reqCt);
                        return;
                    }

                    byte[]? bytes = manager.GetCapturedBytesByName(requested);
                    if (bytes is null)
                    {
                        await WriteTextAsync(stream, 404, "Not Found", "Image not found", reqCt);
                        return;
                    }

                    await WriteResponseAsync(stream, 200, "OK", "image/jpeg", bytes, reqCt);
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
                            var snap = await manager.GetStatusSnapshotAsync(reqCt);
                            if (!snap.Connected)
                            {
                                await WriteTextAsync(
                                    stream,
                                    503,
                                    "Service Unavailable",
                                    snap.LastError ?? "Canon camera disconnected",
                                    reqCt);
                                return;
                            }

                            await WriteTextAsync(stream, 200, "OK", snap.LastCaptured ?? "-", reqCt);
                            return;
                        }

                        if (slc.Equals("set", StringComparison.OrdinalIgnoreCase))
                        {
                            await WriteTextAsync(stream, 200, "OK", "OK", reqCt);
                            return;
                        }

                        await WriteTextAsync(stream, 400, "Bad Request", $"Unsupported slc '{slc}'", reqCt);
                        return;
                    }

                    if (queryParams.TryGetValue("CMD", out string? cmd))
                    {
                        switch (cmd)
                        {
                            case "LiveViewWnd_Show":
                            {
                                var (ok, err) = await manager.StartLiveViewAsync(reqCt);
                                await WriteTextAsync(stream, ok ? 200 : 503, ok ? "OK" : "Service Unavailable", ok ? "OK" : (err ?? "LiveView start failed"), reqCt);
                                return;
                            }
                            case "LiveViewWnd_Hide":
                            {
                                var (ok, err) = await manager.StopLiveViewAsync(reqCt);
                                await WriteTextAsync(stream, ok ? 200 : 503, ok ? "OK" : "Service Unavailable", ok ? "OK" : (err ?? "LiveView stop failed"), reqCt);
                                return;
                            }
                            case "LiveView_Focus":
                            {
                                var (ok, detail) = await manager.RunAutofocusAsync(reqCt);
                                await WriteTextAsync(stream, ok ? 200 : 503, ok ? "OK" : "Service Unavailable", ok ? "OK" : detail, reqCt);
                                return;
                            }
                            case "SetAfMode":
                            {
                                queryParams.TryGetValue("param1", out string? modeParam);
                                var (ok, statusCode, normalizedMode, err) = await manager.SetAfModeAsync(modeParam ?? string.Empty, reqCt);
                                if (!ok || normalizedMode is null)
                                {
                                    string reason = statusCode == 400 ? "Bad Request" : "Service Unavailable";
                                    await WriteTextAsync(stream, statusCode, reason, err ?? "Failed to set AF mode", reqCt);
                                    return;
                                }

                                await WriteTextAsync(stream, 200, "OK", normalizedMode, reqCt);
                                return;
                            }
                            case "SetTv":
                            {
                                queryParams.TryGetValue("param1", out string? tvParam);
                                var (ok, statusCode, normalizedTv, err) = await manager.SetTvAsync(tvParam ?? string.Empty, reqCt);
                                if (!ok || normalizedTv is null)
                                {
                                    string reason = statusCode == 400 ? "Bad Request" : "Service Unavailable";
                                    await WriteTextAsync(stream, statusCode, reason, err ?? "Failed to set shutter speed", reqCt);
                                    return;
                                }

                                await WriteTextAsync(stream, 200, "OK", normalizedTv, reqCt);
                                return;
                            }
                            case "SetIso":
                            {
                                queryParams.TryGetValue("param1", out string? isoParam);
                                var (ok, statusCode, normalizedIso, err) = await manager.SetIsoAsync(isoParam ?? string.Empty, reqCt);
                                if (!ok || normalizedIso is null)
                                {
                                    string reason = statusCode == 400 ? "Bad Request" : "Service Unavailable";
                                    await WriteTextAsync(stream, statusCode, reason, err ?? "Failed to set ISO", reqCt);
                                    return;
                                }

                                await WriteTextAsync(stream, 200, "OK", normalizedIso, reqCt);
                                return;
                            }
                            case "SetEv":
                            {
                                queryParams.TryGetValue("param1", out string? evParam);
                                var (ok, statusCode, normalizedEv, err) = await manager.SetEvAsync(evParam ?? string.Empty, reqCt);
                                if (!ok || normalizedEv is null)
                                {
                                    string reason = statusCode == 400 ? "Bad Request" : "Service Unavailable";
                                    await WriteTextAsync(stream, statusCode, reason, err ?? "Failed to set exposure compensation", reqCt);
                                    return;
                                }

                                await WriteTextAsync(stream, 200, "OK", normalizedEv, reqCt);
                                return;
                            }
                            case "Capture":
                            {
                                var (ok, name, _, err) = await manager.CaptureAsync(useAutofocus: true, reqCt);
                                await WriteTextAsync(stream, ok ? 200 : 503, ok ? "OK" : "Service Unavailable", ok ? (name ?? "OK") : (err ?? "Capture failed"), reqCt);
                                return;
                            }
                            case "CaptureNoAf":
                            {
                                var (ok, name, _, err) = await manager.CaptureAsync(useAutofocus: false, reqCt);
                                await WriteTextAsync(stream, ok ? 200 : 503, ok ? "OK" : "Service Unavailable", ok ? (name ?? "OK") : (err ?? "CaptureNoAf failed"), reqCt);
                                return;
                            }
                            case "All_Minimize":
                            {
                                // Headless daemon has zero windows — always succeeds immediately.
                                await WriteTextAsync(stream, 200, "OK", "OK", reqCt);
                                return;
                            }
                            default:
                            {
                                await WriteTextAsync(stream, 400, "Bad Request", $"Unsupported CMD '{cmd}'", reqCt);
                                return;
                            }
                        }
                    }

                    await WriteTextAsync(stream, 200, "OK", "magicphotobooth-camera ready", reqCt);
                    return;
                }

                await WriteTextAsync(stream, 404, "Not Found", "Not Found", reqCt);
            }
            catch (OperationCanceledException)
            {
                // Daemon shutting down or request timed out.
            }
            catch (Exception ex)
            {
                try
                {
                    using var errCts = new CancellationTokenSource(TimeSpan.FromSeconds(2));
                    await WriteTextAsync(stream, 500, "Internal Server Error", ex.Message, errCts.Token);
                }
                catch
                {
                    // Client disconnected.
                }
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
            $"\"battery\":{FormatJsonByteOrNull(snap.Battery)}," +
            $"\"liveViewActive\":{(snap.LiveViewActive ? "true" : "false")}," +
            $"\"afMode\":\"{EscapeJson(snap.AfMode)}\"," +
            $"\"effectiveAfSystem\":{FormatJsonStringOrNull(snap.EffectiveAfSystem)}," +
            $"\"afApplyError\":{FormatJsonStringOrNull(snap.AfApplyError)}," +
            $"\"aeModeCode\":{FormatJsonUIntOrNull(snap.AeModeCode)}," +
            $"\"aeModeLabel\":{FormatJsonStringOrNull(snap.AeModeLabel)}," +
            $"\"isBasicZone\":{FormatJsonBoolOrNull(snap.IsBasicZone)}," +
            $"\"shutterSpeed\":{FormatJsonStringOrNull(snap.ShutterSpeed)}," +
            $"\"shutterSpeedUs\":{FormatJsonLongOrNull(snap.ShutterSpeedUs)}," +
            $"\"shutterSource\":{FormatJsonStringOrNull(snap.ShutterSource)}," +
            $"\"aperture\":{FormatJsonStringOrNull(snap.Aperture)}," +
            $"\"iso\":{FormatJsonIntOrNull(snap.Iso)}," +
            $"\"exposureCompensation\":{FormatJsonStringOrNull(snap.ExposureCompensation)}," +
            $"\"lensManualFocus\":{FormatJsonBoolOrNull(snap.LensManualFocus)}," +
            $"\"lastAfInFocus\":{FormatJsonBoolOrNull(snap.LastAfInFocus)}," +
            $"\"lastAfElapsedMs\":{FormatJsonIntOrNull(snap.LastAfElapsedMs)}," +
            $"\"lastCaptured\":{FormatJsonStringOrNull(snap.LastCaptured)}," +
            $"\"lastError\":{FormatJsonStringOrNull(snap.LastError)}" +
            "}";
    }

    private static string FormatJsonStringOrNull(string? value) =>
        value is not null ? $"\"{EscapeJson(value)}\"" : "null";

    private static string FormatJsonBoolOrNull(bool? value) =>
        value.HasValue ? (value.Value ? "true" : "false") : "null";

    private static string FormatJsonByteOrNull(byte? value) =>
        value.HasValue ? value.Value.ToString(CultureInfo.InvariantCulture) : "null";

    private static string FormatJsonIntOrNull(int? value) =>
        value.HasValue ? value.Value.ToString(CultureInfo.InvariantCulture) : "null";

    private static string FormatJsonUIntOrNull(uint? value) =>
        value.HasValue ? value.Value.ToString(CultureInfo.InvariantCulture) : "null";

    private static string FormatJsonLongOrNull(long? value) =>
        value.HasValue ? value.Value.ToString(CultureInfo.InvariantCulture) : "null";

    private static string EscapeJson(string input)
    {
        var sb = new StringBuilder(input.Length + 8);
        foreach (char c in input)
        {
            switch (c)
            {
                case '\\': sb.Append("\\\\"); break;
                case '"': sb.Append("\\\""); break;
                case '\r': sb.Append("\\r"); break;
                case '\n': sb.Append("\\n"); break;
                case '\t': sb.Append("\\t"); break;
                case '\b': sb.Append("\\b"); break;
                case '\f': sb.Append("\\f"); break;
                default:
                    if (c < 0x20)
                    {
                        sb.Append("\\u").Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
                    }
                    else
                    {
                        sb.Append(c);
                    }
                    break;
            }
        }
        return sb.ToString();
    }
}

internal readonly record struct CameraSnapshot(
    bool Connected,
    string? Model,
    string? Transport,
    byte? Battery,
    bool LiveViewActive,
    string AfMode,
    string? EffectiveAfSystem,
    string? AfApplyError,
    uint? AeModeCode,
    string? AeModeLabel,
    bool? IsBasicZone,
    string? ShutterSpeed,
    long? ShutterSpeedUs,
    string? ShutterSource,
    string? Aperture,
    int? Iso,
    string? ExposureCompensation,
    bool? LensManualFocus,
    bool? LastAfInFocus,
    int? LastAfElapsedMs,
    string? LastCaptured,
    string? LastError);

internal readonly record struct ExifExposureInfo(
    string? ShutterSpeed,
    long? ShutterSpeedUs,
    string? Aperture,
    int? Iso);

internal sealed class CameraSessionManager : IAsyncDisposable
{
    private const int MaxCachedImages = 4;
    private const int EventPollIntervalMs = 50;
    private const int ConditionPollIntervalMs = 15;
    private const int LiveViewStartTimeoutMs = 4000;
    private const int LiveViewStartMaxAttempts = 3;
    private const int LiveViewStartRetryBackoffMs = 200;
    private const int LiveViewFramePollBudgetMs = 250;
    private const int LiveViewFramePollStepMs = 25;
    private const int StaleFrameCacheMaxAgeMs = 2000;
    private const int LiveViewIdleOffSeconds = 18;
    private const int LiveFaceAfWindowMs = 2400;
    private const int QuickAfWindowMs = 2200;
    private const int QuickAfMinSettleMs = 450;
    private const ushort PtpCanonRemoteReleaseOn = 0x9128;
    private const ushort PtpCanonRemoteReleaseOff = 0x9129;
    private const ushort PtpPropAv = 0xD101;
    private const ushort PtpPropTv = 0xD102;
    private const ushort PtpPropIso = 0xD103;
    private const ushort PtpPropEvComp = 0xD104;
    private const ushort PtpPropAeMode = 0xD105;
    private const ushort PtpPropAfMode = 0xD108;
    private const ushort PtpPropPictureStyle = 0xD110;
    private const ushort PtpPropLensStatus = 0xD1A8;
    private const ushort PtpPropEvfState = 0xD1B7;
    private const ushort PtpPropEvfAfSystem = 0xD1BA;
    private const ushort PtpPropSaveTo = 0xD11C;
    private const ushort PtpPropAvailableShots = 0xD11B;
    private const uint PictureStylePortrait = 0x82u;
    private const uint PictureStyleAuto = 0x87u;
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
    private DateTime _lastLvActivityUtc = DateTime.MinValue;

    // Deterministic PTP state mirrored from persistent session event subscriptions.
    private uint _evfState = EvfStateOff;
    private uint _cameraStatus;
    private uint _saveTo;
    private uint _availableShots;
    private string? _effectiveAfSystem;
    private string? _afApplyError;
    private uint? _aeModeCode;
    private string? _aeModeLabel;
    private bool? _isBasicZone;
    private string? _shutterSpeed;
    private long? _shutterSpeedUs;
    private string? _shutterSource;
    private string? _aperture;
    private int? _iso;
    private string? _exposureCompensation;
    private bool? _lensManualFocus;
    private uint? _afModePtp;
    private uint? _lensStatus;
    private bool? _lastAfInFocus;
    private int? _lastAfElapsedMs;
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

    private string? ReadEffectiveAfSystem()
    {
        lock (_stateLock) return _effectiveAfSystem;
    }

    private void WriteEffectiveAfSystem(string? value)
    {
        lock (_stateLock) _effectiveAfSystem = value;
    }

    private void WriteAfApplyError(string? value)
    {
        lock (_stateLock) _afApplyError = value;
    }

    private void WriteLastAfOutcome(bool? inFocus, int? elapsedMs)
    {
        lock (_stateLock)
        {
            _lastAfInFocus = inFocus;
            _lastAfElapsedMs = elapsedMs;
        }
    }

    private static long? MadeAtToMs(CanonEvfFrameInfo info) =>
        info.MadeAt.HasValue ? (long)info.MadeAt.Value.TotalMilliseconds : null;

    private bool IsGhostLiveViewFrame(long? madeAtMs) =>
        _lastCaptureMadeAt.HasValue && madeAtMs.HasValue && madeAtMs.Value <= _lastCaptureMadeAt.Value;

    public byte[]? GetLastCapturedBytes() => Volatile.Read(ref _lastCapturedBytes);

    public byte[]? GetCapturedBytesByName(string filename)
    {
        if (string.IsNullOrWhiteSpace(filename))
        {
            return null;
        }
        return _imageCache.TryGetValue(filename, out byte[]? hit) ? hit : null;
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

    private async Task<(bool Ok, string? EffectiveSystem, string? Error)> ApplyEvfAfSystemLockedAsync(
        CanonCamera cam,
        string mode,
        CancellationToken ct)
    {
        CanonEvfAfSystem target;
        if (mode == "quick")
        {
            target = CanonEvfAfSystem.Quick;
        }
        else if (mode == "live_face")
        {
            target = CanonEvfAfSystem.LiveFace;
        }
        else
        {
            WriteAfApplyError(null);
            return (true, ReadEffectiveAfSystem(), null);
        }

        var setErr = await cam.SetEvfAfSystemAsync(target, ct);
        if (setErr is not EdsError.OK)
        {
            string errMsg = $"SetEvfAfSystem({target}) returned {setErr}";
            Console.Error.WriteLine(errMsg);
            WriteAfApplyError(errMsg);
            return (false, ReadEffectiveAfSystem(), errMsg);
        }

        try
        {
            await cam.RequestPropertyPushAsync(PtpPropEvfAfSystem, ct);
        }
        catch
        {
            // Some bodies reject explicit push; GetEvfAfSystemAsync reads the property cache directly.
        }
        await cam.DrainEventsAsync(ct);

        var (readErr, actualSystem) = await cam.GetEvfAfSystemAsync(ct);
        if (readErr is not EdsError.OK)
        {
            string errMsg = $"SetEvfAfSystem({target}) returned OK, but GetEvfAfSystem read-back returned {readErr}";
            Console.Error.WriteLine(errMsg);
            WriteAfApplyError(errMsg);
            return (false, ReadEffectiveAfSystem(), errMsg);
        }

        string actualLabel = FormatEvfAfSystem(actualSystem);
        WriteEffectiveAfSystem(actualLabel);

        if (actualSystem != target)
        {
            string errMsg = $"Camera ignored EvfAfSystem={mode}: read-back returned {actualLabel} (0x{(uint)actualSystem:X})";
            Console.Error.WriteLine(errMsg);
            WriteAfApplyError(errMsg);
            return (false, actualLabel, errMsg);
        }

        WriteAfApplyError(null);
        return (true, actualLabel, null);
    }

    public async Task<(bool Ok, int StatusCode, string? Mode, string? Error)> SetAfModeAsync(string mode, CancellationToken ct)
    {
        string normalized = (mode ?? string.Empty).Trim().ToLowerInvariant();
        if (normalized is not ("quick" or "live_face" or "manual"))
        {
            return (false, 400, null, $"Unsupported AF mode '{mode}' (expected quick, live_face, or manual)");
        }

        await _gate.WaitAsync(ct);
        try
        {
            string previousAfMode = _afMode;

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
                    var (applyOk, _, applyErr) = await ApplyEvfAfSystemLockedAsync(_camera, normalized, ct);
                    if (!applyOk)
                    {
                        _afMode = previousAfMode;
                        return (false, 503, null, applyErr ?? $"Camera failed to apply AF mode '{normalized}'");
                    }
                }
                else
                {
                    WriteAfApplyError(null);
                }
            }
            else if (normalized == "manual")
            {
                WriteAfApplyError(null);
            }

            _afMode = normalized;
            Console.WriteLine($"AF mode set to '{normalized}' (effective={ReadEffectiveAfSystem() ?? "n/a"})");
            return (true, 200, normalized, null);
        }
        catch (Exception ex) when (IsTransportFailure(ex))
        {
            string errMsg = $"SetAfMode transport error: {ex.Message}";
            await ResetCameraLockedAsync(errMsg);
            WriteAfApplyError(errMsg);
            return (false, 503, null, errMsg);
        }
        finally
        {
            _gate.Release();
        }
    }

    private static bool TryEncodeCanonTv(string raw, out string normalized, out uint ptpValue, out long microseconds)
    {
        string key = (raw ?? string.Empty).Trim().ToLowerInvariant().Replace(" s", string.Empty).Trim();
        switch (key)
        {
            case "1/30": normalized = "1/30"; ptpValue = 0x60u; microseconds = 33_333; return true;
            case "1/40": normalized = "1/40"; ptpValue = 0x63u; microseconds = 25_000; return true;
            case "1/50": normalized = "1/50"; ptpValue = 0x65u; microseconds = 20_000; return true;
            case "1/60": normalized = "1/60"; ptpValue = 0x68u; microseconds = 16_667; return true;
            case "1/80": normalized = "1/80"; ptpValue = 0x6Bu; microseconds = 12_500; return true;
            case "1/100": normalized = "1/100"; ptpValue = 0x6Du; microseconds = 10_000; return true;
            case "1/125": normalized = "1/125"; ptpValue = 0x70u; microseconds = 8_000; return true;
            case "1/160": normalized = "1/160"; ptpValue = 0x73u; microseconds = 6_250; return true;
            case "1/200": normalized = "1/200"; ptpValue = 0x75u; microseconds = 5_000; return true;
            default:
                normalized = string.Empty;
                ptpValue = 0u;
                microseconds = 0L;
                return false;
        }
    }

    private static bool TryEncodeCanonIso(string raw, out string normalized, out uint ptpValue, out int? decodedIso)
    {
        string key = (raw ?? string.Empty).Trim().ToLowerInvariant();
        switch (key)
        {
            case "auto": normalized = "auto"; ptpValue = 0x00u; decodedIso = null; return true;
            case "100": normalized = "100"; ptpValue = 0x48u; decodedIso = 100; return true;
            case "200": normalized = "200"; ptpValue = 0x50u; decodedIso = 200; return true;
            case "400": normalized = "400"; ptpValue = 0x58u; decodedIso = 400; return true;
            case "800": normalized = "800"; ptpValue = 0x60u; decodedIso = 800; return true;
            case "1600": normalized = "1600"; ptpValue = 0x68u; decodedIso = 1600; return true;
            case "3200": normalized = "3200"; ptpValue = 0x70u; decodedIso = 3200; return true;
            case "6400": normalized = "6400"; ptpValue = 0x78u; decodedIso = 6400; return true;
            default:
                normalized = string.Empty;
                ptpValue = 0u;
                decodedIso = null;
                return false;
        }
    }

    public async Task<(bool Ok, int StatusCode, string? Value, string? Error)> SetTvAsync(string tv, CancellationToken ct)
    {
        if (!TryEncodeCanonTv(tv, out string normalized, out uint ptpCode, out long us))
        {
            return (false, 400, null, $"Unsupported shutter speed '{tv}' (expected 1/30..1/200)");
        }

        await _gate.WaitAsync(ct);
        try
        {
            if (!await EnsureConnectedLockedAsync(ct) || _camera is null)
            {
                return (false, 503, null, _lastError ?? "Camera disconnected");
            }

            await _camera.DrainEventsAsync(ct);
            bool isBasic;
            lock (_stateLock) isBasic = _isBasicZone == true;
            if (isBasic)
            {
                return (false, 503, null, "Pokrętło Canona stoi w trybie Auto/Flash Off — przekręć je na Tv lub M, aby zmieniać migawkę z aplikacji.");
            }

            var err = await _camera.SetRawPropertyAsync(PtpPropTv, ptpCode, ct);
            if (err is not EdsError.OK)
            {
                return (false, 503, null, $"SetRawProperty(Tv={normalized}) returned {err} — upewnij się, że pokrętło Canona stoi na Tv lub M.");
            }

            await _camera.DrainEventsAsync(ct);
            var (readErr, actualRaw) = await _camera.GetRawPropertyAsync(PtpPropTv, ct);
            string finalLabel = normalized;
            long finalUs = us;
            if (readErr is EdsError.OK)
            {
                if (actualRaw != ptpCode)
                {
                    return (false, 503, null, $"Korpus zignorował zmianę Tv={normalized} (odczyt 0x{actualRaw:X2}) — upewnij się, że pokrętło stoi na Tv lub M.");
                }
                var (decodedLabel, decodedUs) = TryDecodeCanonTv(actualRaw);
                if (decodedLabel is not null && decodedUs.HasValue)
                {
                    finalLabel = decodedLabel;
                    finalUs = decodedUs.Value;
                }
            }

            lock (_stateLock)
            {
                _shutterSpeed = finalLabel;
                _shutterSpeedUs = finalUs;
                _shutterSource = "ptp";
            }

            Console.WriteLine($"Shutter speed (Tv) set to {finalLabel} (raw=0x{ptpCode:X2})");
            return (true, 200, finalLabel, null);
        }
        catch (Exception ex) when (IsTransportFailure(ex))
        {
            await ResetCameraLockedAsync($"SetTv transport error: {ex.Message}");
            return (false, 503, null, _lastError);
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task<(bool Ok, int StatusCode, string? Value, string? Error)> SetIsoAsync(string iso, CancellationToken ct)
    {
        if (!TryEncodeCanonIso(iso, out string normalized, out uint ptpCode, out int? decodedIso))
        {
            return (false, 400, null, $"Unsupported ISO '{iso}' (expected auto, 100..6400)");
        }

        await _gate.WaitAsync(ct);
        try
        {
            if (!await EnsureConnectedLockedAsync(ct) || _camera is null)
            {
                return (false, 503, null, _lastError ?? "Camera disconnected");
            }

            await _camera.DrainEventsAsync(ct);
            bool isBasic;
            lock (_stateLock) isBasic = _isBasicZone == true;
            if (isBasic)
            {
                return (false, 503, null, "Pokrętło Canona stoi w trybie Auto/Flash Off — przekręć je na Tv lub M, aby zmieniać ISO z aplikacji.");
            }

            var err = await _camera.SetRawPropertyAsync(PtpPropIso, ptpCode, ct);
            if (err is not EdsError.OK)
            {
                return (false, 503, null, $"SetRawProperty(ISO={normalized}) returned {err} — upewnij się, że pokrętło Canona stoi na Tv, Av, P lub M.");
            }

            await _camera.DrainEventsAsync(ct);
            var (readErr, actualRaw) = await _camera.GetRawPropertyAsync(PtpPropIso, ct);
            int? finalIso = decodedIso;
            string finalLabel = normalized;
            if (readErr is EdsError.OK)
            {
                if (actualRaw != ptpCode)
                {
                    return (false, 503, null, $"Korpus zignorował zmianę ISO={normalized} (odczyt 0x{actualRaw:X2}) — sprawdź pokrętło trybów.");
                }
                if (actualRaw == 0u)
                {
                    finalIso = null;
                    finalLabel = "auto";
                }
                else if (TryDecodeCanonIso(actualRaw) is int readIso)
                {
                    finalIso = readIso;
                    finalLabel = readIso.ToString(CultureInfo.InvariantCulture);
                }
            }

            lock (_stateLock)
            {
                _iso = finalIso;
            }

            Console.WriteLine($"ISO set to {finalLabel} (raw=0x{ptpCode:X2})");
            return (true, 200, finalLabel, null);
        }
        catch (Exception ex) when (IsTransportFailure(ex))
        {
            await ResetCameraLockedAsync($"SetIso transport error: {ex.Message}");
            return (false, 503, null, _lastError);
        }
        finally
        {
            _gate.Release();
        }
    }

    public async Task<(bool Ok, int StatusCode, string? Value, string? Error)> SetEvAsync(string ev, CancellationToken ct)
    {
        if (!TryEncodeCanonEv(ev, out string normalized, out byte ptpByte))
        {
            return (false, 400, null, $"Unsupported exposure compensation '{ev}' (expected -2.0..+2.0)");
        }

        await _gate.WaitAsync(ct);
        try
        {
            if (!await EnsureConnectedLockedAsync(ct) || _camera is null)
            {
                return (false, 503, null, _lastError ?? "Camera disconnected");
            }

            await _camera.DrainEventsAsync(ct);
            bool isBasic;
            uint? aeCode;
            lock (_stateLock)
            {
                isBasic = _isBasicZone == true;
                aeCode = _aeModeCode;
            }
            if (isBasic)
            {
                return (false, 503, null, "Pokrętło Canona stoi w trybie Auto/Flash Off — przekręć je na P, Tv lub Av, aby regulować jasność (EV).");
            }
            if (aeCode == 3u) // Manual (M)
            {
                return (false, 503, null, "W trybie ręcznym M korekcja EV nie działa — użyj Migawki (Tv) lub ISO w sekcji Zaawansowane.");
            }

            // Match exact unsigned/sign-extended representation returned by camera AllowedValues(0xD104).
            uint wireValue = ptpByte;
            try
            {
                uint[]? allowedEvs = await _camera.GetRawAllowedValuesAsync(PtpPropEvComp, ct);
                if (allowedEvs is not null && allowedEvs.Length > 0)
                {
                    foreach (uint candidate in allowedEvs)
                    {
                        if ((candidate & 0xFFu) == ptpByte)
                        {
                            wireValue = candidate;
                            break;
                        }
                    }
                }
            }
            catch { }

            var err = await _camera.SetRawPropertyAsync(PtpPropEvComp, wireValue, ct);
            if (err is not EdsError.OK)
            {
                return (false, 503, null, $"SetRawProperty(EV={normalized}) returned {err} — upewnij się, że pokrętło Canona stoi na P, Tv lub Av.");
            }

            await _camera.DrainEventsAsync(ct);
            var (readErr, actualRaw) = await _camera.GetRawPropertyAsync(PtpPropEvComp, ct);
            string finalLabel = normalized;
            if (readErr is EdsError.OK)
            {
                if ((actualRaw & 0xFFu) != ptpByte)
                {
                    return (false, 503, null, $"Korpus zignorował zmianę jasności EV={normalized} (odczyt 0x{actualRaw:X2}) — sprawdź pokrętło trybów (P/Tv/Av).");
                }
                if (TryDecodeCanonEv(actualRaw) is string decodedEv)
                {
                    finalLabel = decodedEv;
                }
            }

            lock (_stateLock)
            {
                _exposureCompensation = finalLabel;
            }

            Console.WriteLine($"Exposure compensation (EV) set to {finalLabel} (wire=0x{wireValue:X})");
            return (true, 200, finalLabel, null);
        }
        catch (Exception ex) when (IsTransportFailure(ex))
        {
            await ResetCameraLockedAsync($"SetEv transport error: {ex.Message}");
            return (false, 503, null, _lastError);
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
                string? afApplyError;
                lock (_stateLock) afApplyError = _afApplyError;
                return new CameraSnapshot(
                    Connected: false,
                    Model: null,
                    Transport: null,
                    Battery: null,
                    LiveViewActive: false,
                    AfMode: _afMode,
                    EffectiveAfSystem: null,
                    AfApplyError: afApplyError,
                    AeModeCode: null,
                    AeModeLabel: null,
                    IsBasicZone: null,
                    ShutterSpeed: null,
                    ShutterSpeedUs: null,
                    ShutterSource: null,
                    Aperture: null,
                    Iso: null,
                    ExposureCompensation: null,
                    LensManualFocus: null,
                    LastAfInFocus: null,
                    LastAfElapsedMs: null,
                    LastCaptured: _lastCapturedName,
                    LastError: _lastError);
            }

            lock (_stateLock)
            {
                return new CameraSnapshot(
                    Connected: true,
                    Model: _camera.Model,
                    Transport: _camera.TransportName,
                    Battery: _camera.BatteryLevelPercent,
                    LiveViewActive: _liveViewActive,
                    AfMode: _afMode,
                    EffectiveAfSystem: _effectiveAfSystem,
                    AfApplyError: _afApplyError,
                    AeModeCode: _aeModeCode,
                    AeModeLabel: _aeModeLabel,
                    IsBasicZone: _isBasicZone,
                    ShutterSpeed: _shutterSpeed,
                    ShutterSpeedUs: _shutterSpeedUs,
                    ShutterSource: _shutterSource,
                    Aperture: _aperture,
                    Iso: _iso,
                    ExposureCompensation: _exposureCompensation,
                    LensManualFocus: _lensManualFocus,
                    LastAfInFocus: _lastAfInFocus,
                    LastAfElapsedMs: _lastAfElapsedMs,
                    LastCaptured: _lastCapturedName,
                    LastError: null);
            }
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

            await _camera.DrainEventsAsync(ct);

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
                EdsError err = EdsError.DeviceBusy;
                for (int attempt = 1; attempt <= LiveViewStartMaxAttempts; attempt++)
                {
                    err = await _camera.StartLiveViewAsync(ct);
                    if (err is EdsError.OK)
                    {
                        break;
                    }

                    if (err is not EdsError.DeviceBusy || attempt == LiveViewStartMaxAttempts)
                    {
                        return (false, $"StartLiveView returned {err} (attempt {attempt}/{LiveViewStartMaxAttempts})");
                    }

                    Console.WriteLine(
                        $"StartLiveView returned DeviceBusy (attempt {attempt}/{LiveViewStartMaxAttempts}), draining events and retrying in {LiveViewStartRetryBackoffMs} ms...");
                    await _camera.DrainEventsAsync(ct);
                    await Task.Delay(LiveViewStartRetryBackoffMs, ct);
                }

                _liveViewActive = true;
                _lastLvActivityUtc = DateTime.UtcNow;
            }

            var (gotFrame, frameErr) = await WaitForFirstFreshLiveViewFrameLockedAsync(ct);
            if (!gotFrame)
            {
                await CancelAfAndStopLiveViewLockedAsync(ct);
                return (false, frameErr ?? "Live View started but no fresh frame arrived");
            }

            if (_afMode is "quick" or "live_face")
            {
                await ApplyEvfAfSystemLockedAsync(_camera, _afMode, ct);
            }

            _lastKeepAliveUtc = DateTime.UtcNow;
            _lastLvActivityUtc = DateTime.UtcNow;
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
                return (false, null, "Live View is not active");
            }

            _lastLvActivityUtc = DateTime.UtcNow;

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
                        bool sawBusy = ReadAfSawBusy();
                        bool singleFrameLocked = info.AfFrame?.InFocus == true;
                        bool multiFrameSettled = info.AfFrame is null
                            && sawBusy
                            && info.AfBusy == false
                            && elapsedMs >= QuickAfMinSettleMs;
                        bool quickSettled = _activeAfRunMode == "quick"
                            && sawBusy
                            && info.AfBusy != true
                            && ReadEvfState() == EvfStateReady
                            && elapsedMs >= QuickAfMinSettleMs;

                        bool matched = _activeAfRunMode == "quick"
                            ? singleFrameLocked || quickSettled
                            : singleFrameLocked || multiFrameSettled;

                        bool finished = matched || elapsedMs >= afWindowMs;

                        if (finished)
                        {
                            bool inFocus = matched;
                            WriteLastAfOutcome(inFocus, (int)Math.Clamp(elapsedMs, 0, int.MaxValue));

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
                    else if (info.AfBusy == false && ReadEvfState() == 3u)
                    {
                        // Synchronize EVF ready state only from contrast-AF busy state (3),
                        // never overwriting Quick-AF mirror-down state (0) or EVF off (2).
                        WriteEvfState(EvfStateReady);
                    }

                    byte[] bytes = mem.ToArray();
                    _lastValidLvMadeAt = madeAtMs;
                    _lastValidLvBytes = bytes;
                    _lastValidLvUtc = DateTime.UtcNow;
                    _lastLvActivityUtc = _lastValidLvUtc;
                    return (true, bytes, null);
                }

                bool transientEmpty = (err is EdsError.OK && mem.Length == 0)
                    || err is EdsError.ObjectNotReady or EdsError.DeviceBusy;
                if (!transientEmpty)
                {
                    return (false, null, $"GetLiveViewFrame returned {err}");
                }

                await _camera.DrainEventsAsync(ct);

                // In Quick AF (0xD1BA=0), 0xD1B7 returns 0 -> 1 ~400 ms before the next full LV JPEG
                // arrives; close Quick AF immediately on 0xD1B7==1 instead of wasting 400 ms waiting for a frame.
                if (_afInProgress && _activeAfRunMode == "quick")
                {
                    long elapsedMs = (long)(DateTime.UtcNow - _afStartedUtc).TotalMilliseconds;
                    int afWindowMs = GetAfWindowMsForMode(_activeAfRunMode);
                    bool quickSettled = ReadAfSawBusy()
                        && ReadEvfState() == EvfStateReady
                        && elapsedMs >= QuickAfMinSettleMs;
                    if (quickSettled || elapsedMs >= afWindowMs)
                    {
                        WriteLastAfOutcome(quickSettled, (int)Math.Clamp(elapsedMs, 0, int.MaxValue));
                        var cancelErr = await CancelAfWithRetryLockedAsync(_camera, ct);
                        if (cancelErr is not EdsError.OK)
                        {
                            Console.Error.WriteLine($"LiveView Quick AF cancel returned {cancelErr}");
                        }
                        _afInProgress = false;
                        WriteAfSawBusy(false);
                        DisarmAfSafetyTimerLocked();
                    }
                }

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
            if (_camera is null || (!_liveViewActive && !_afInProgress))
            {
                _liveViewActive = false;
                WriteEvfState(EvfStateOff);
                _lastCaptureMadeAt = null;
                _lastValidLvBytes = null;
                _lastValidLvUtc = DateTime.MinValue;
                _lastLvActivityUtc = DateTime.MinValue;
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
            // start non-blocking AF (0x9154) using Quick (also when in manual mode) or LiveFace (2400 ms).
            if (_liveViewActive)
            {
                string effectiveMode = _afMode == "live_face" ? "live_face" : "quick";
                if (_afInProgress)
                {
                    DisarmAfSafetyTimerLocked();
                    await CancelAfWithRetryLockedAsync(_camera, ct);
                    _afInProgress = false;
                }

                if (!string.Equals(ReadEffectiveAfSystem(), effectiveMode, StringComparison.OrdinalIgnoreCase))
                {
                    await ApplyEvfAfSystemLockedAsync(_camera, effectiveMode, ct);
                }

                _activeAfRunMode = effectiveMode;
                WriteAfSawBusy(false);
                WriteLastAfOutcome(null, null);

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
                WriteLastAfOutcome(false, 0);
                return (false, $"AutoFocusLiveView returned {afErr}");
            }

            // Standalone OVF AF (OperatorDrawer button, test shot AF, or CLI `af` when Live View is NOT visible):
            // Mirror is already down so the 9-point optical phase-detect sensor is exposed.
            // Use native OVF half-press 0x9128(1, 0) -> 0x9129(1) with ZERO Live View opening and ZERO mirror flaps.
            if (ReadCameraStatus() != 0u)
            {
                await WaitForConditionPolledAsync(
                    _camera,
                    () => ReadCameraStatus() == 0u,
                    TimeSpan.FromMilliseconds(2000),
                    ct);
            }

            WriteAfSawBusy(false);
            WriteLastAfOutcome(null, null);

            var ovfSw = Stopwatch.StartNew();
            const uint ShutterButtonHalfway = 1u;
            const uint ShutterModeAf = 0u;
            var halfErr = await _camera.SendRawCommandAsync(
                PtpCanonRemoteReleaseOn,
                ShutterButtonHalfway,
                ShutterModeAf);

            try
            {
                if (halfErr is EdsError.OK)
                {
                    if (ovfSw.ElapsedMilliseconds < 150)
                    {
                        var settleSw = Stopwatch.StartNew();
                        while (settleSw.ElapsedMilliseconds < 380)
                        {
                            await _camera.DrainEventsAsync(ct);
                            await Task.Delay(40, ct);
                        }
                    }
                    else
                    {
                        await _camera.DrainEventsAsync(ct);
                    }
                }
            }
            finally
            {
                if (halfErr is EdsError.OK)
                {
                    try
                    {
                        await _camera.SendRawCommandAsync(
                            PtpCanonRemoteReleaseOff,
                            ShutterButtonHalfway);
                    }
                    catch
                    {
                        // Best-effort half-press release so body never remains held in DeviceBusy.
                    }
                }
            }

            int ovfElapsedMs = (int)Math.Clamp(ovfSw.ElapsedMilliseconds, 0, int.MaxValue);
            WriteLastAfOutcome(null, ovfElapsedMs);

            if (halfErr is not EdsError.OK)
            {
                return (false, $"OVF half-press AF (0x9128) returned {halfErr}");
            }

            return (true, $"OVF phase AF (0x9128) completed without opening Live View ({ovfElapsedMs} ms)");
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

            // 1-2. Wariant Y: close Live View BEFORE firing 0x9128(3, 1) so the EOS 1300D takes
            // a clean single-cycle OVF exposure and leaves the shutter/mirror 100% CLOSED from
            // millisecond 1 after capture (zero lingering open shutter & zero delayed 2nd clack on Review).
            long evfWaitStart = totalSw.ElapsedMilliseconds;
            if (_afInProgress)
            {
                long interruptedMs = (long)(DateTime.UtcNow - _afStartedUtc).TotalMilliseconds;
                WriteLastAfOutcome(false, (int)Math.Clamp(interruptedMs, 0, int.MaxValue));
            }

            if (_liveViewActive || _afInProgress)
            {
                await CancelAfAndStopLiveViewLockedAsync(ct);
                await _camera.DrainEventsAsync(ct);
            }

            // 3. Deterministic settle: wait for CameraStatus (0xC18B) == 0 before shutter release.
            // Note: EOS 1300D emits 0xD1B0=0 (not 0xD1B7) on StopLiveView, so never wait on 0xD1B7 here.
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

            // 5. Invalidate any cached pre-shot LV frame (Wariant Y closes LV before capture).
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

                if (TryParseJpegExifExposure(bytes, out var exif))
                {
                    lock (_stateLock)
                    {
                        if (exif.ShutterSpeed is not null)
                        {
                            _shutterSpeed = exif.ShutterSpeed;
                            _shutterSpeedUs = exif.ShutterSpeedUs;
                            _shutterSource = "exif";
                        }
                        if (exif.Aperture is not null)
                        {
                            _aperture = exif.Aperture;
                        }
                        if (exif.Iso is not null)
                        {
                            _iso = exif.Iso;
                        }
                    }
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
        bool firstTick = true;
        while (!ct.IsCancellationRequested)
        {
            if (!firstTick)
            {
                try
                {
                    await Task.Delay(TimeSpan.FromSeconds(3), ct);
                }
                catch (OperationCanceledException)
                {
                    break;
                }
            }
            firstTick = false;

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
                else if (_liveViewActive
                    && !_afInProgress
                    && _lastLvActivityUtc != DateTime.MinValue
                    && (DateTime.UtcNow - _lastLvActivityUtc) >= TimeSpan.FromSeconds(LiveViewIdleOffSeconds))
                {
                    await CancelAfAndStopLiveViewLockedAsync(ct);
                    Console.WriteLine($"Watchdog: stopped idle Live View after {LiveViewIdleOffSeconds}s inactivity");
                }
                else if (!_liveViewActive && (DateTime.UtcNow - _lastKeepAliveUtc) >= TimeSpan.FromSeconds(25))
                {
                    var keepErr = await _camera.KeepDeviceOnAsync(ct);
                    if (keepErr is not EdsError.OK and not EdsError.DeviceBusy)
                    {
                        await ResetCameraLockedAsync($"Watchdog KeepDeviceOn returned {keepErr}");
                    }
                    else
                    {
                        _lastKeepAliveUtc = DateTime.UtcNow;
                    }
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
                _effectiveAfSystem = null;
                _afApplyError = null;
                _aeModeCode = null;
                _aeModeLabel = null;
                _isBasicZone = null;
                _shutterSpeed = null;
                _shutterSpeedUs = null;
                _shutterSource = null;
                _aperture = null;
                _iso = null;
                _exposureCompensation = null;
                _lensManualFocus = null;
                _afModePtp = null;
                _lensStatus = null;
                _lastAfInFocus = null;
                _lastAfElapsedMs = null;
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

            await ReadInitialTelemetryLockedAsync(cam, ct);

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

            // Best-effort PictureStyle: switch Auto (0x87) -> Portrait (0x82) ONLY in Creative Zone
            // when 0x82 is explicitly allowed by the body. Never override operator's Standard/User Def
            // and never touch Basic Zone or Neutral (0x84).
            try
            {
                bool? isBasicZone;
                lock (_stateLock) isBasicZone = _isBasicZone;

                if (isBasicZone != false)
                {
                    Console.WriteLine(
                        $"PictureStyle check skipped: camera is in Basic/unknown AE zone (isBasicZone={(isBasicZone.HasValue ? isBasicZone.Value.ToString() : "null")})");
                }
                else
                {
                    uint[]? allowedStyles = await cam.GetRawAllowedValuesAsync(PtpPropPictureStyle, ct);
                    bool portraitAllowed = allowedStyles is not null
                        && Array.IndexOf(allowedStyles, PictureStylePortrait) >= 0;
                    if (!portraitAllowed)
                    {
                        Console.WriteLine("PictureStyle check skipped: Portrait (0x82) not in AllowedValues(0xD110)");
                    }
                    else
                    {
                        var (psErr, currentStyle) = await cam.GetRawPropertyAsync(PtpPropPictureStyle, ct);
                        if (psErr is not EdsError.OK)
                        {
                            Console.WriteLine($"PictureStyle check skipped: GetRawProperty(0xD110) returned {psErr}");
                        }
                        else if (currentStyle != PictureStyleAuto)
                        {
                            Console.WriteLine(
                                $"PictureStyle preserved: current=0x{currentStyle:X2} (only Auto 0x87 is auto-switched to Portrait 0x82)");
                        }
                        else
                        {
                            var setPsErr = await cam.SetRawPropertyAsync(PtpPropPictureStyle, PictureStylePortrait, ct);
                            Console.WriteLine($"PictureStyle was Auto (0x87), switched to Portrait (0x82) -> {setPsErr}");
                        }
                    }
                }
            }
            catch (Exception ex)
            {
                Console.WriteLine($"PictureStyle check skipped (non-fatal): {ex.Message}");
            }

            // Best-effort auto-ISO in Creative Zone: switch leftover fixed ISO to Auto (0x00)
            // when Auto ISO is explicitly supported by the current mode so dark venues never trap low ISO.
            try
            {
                bool? isBasicZoneIso;
                int? currentIso;
                lock (_stateLock)
                {
                    isBasicZoneIso = _isBasicZone;
                    currentIso = _iso;
                }

                if (isBasicZoneIso == false && currentIso.HasValue)
                {
                    uint[]? allowedIsos = await cam.GetRawAllowedValuesAsync(PtpPropIso, ct);
                    bool autoIsoAllowed = allowedIsos is not null && Array.IndexOf(allowedIsos, 0x00u) >= 0;
                    if (autoIsoAllowed)
                    {
                        var setIsoErr = await cam.SetRawPropertyAsync(PtpPropIso, 0x00u, ct);
                        if (setIsoErr is EdsError.OK)
                        {
                            lock (_stateLock) _iso = null;
                        }
                        Console.WriteLine($"Auto-ISO setup: fixed ISO {currentIso} -> Auto (0x00) -> {setIsoErr}");
                    }
                }
            }
            catch (Exception ex)
            {
                Console.WriteLine($"Auto-ISO setup skipped (non-fatal): {ex.Message}");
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
            _lastLvActivityUtc = DateTime.MinValue;
            _lastError = null;
            _lastKeepAliveUtc = DateTime.UtcNow;
            string? aeLabelSnap;
            lock (_stateLock) aeLabelSnap = _aeModeLabel;
            Console.WriteLine(
                $"Connected: {cam.Model} via {cam.TransportName} (Battery {cam.BatteryLevelPercent}%, SaveTo={ReadSaveTo()}, AvailShots={ReadAvailableShots()}, EvfState={ReadEvfState()}, AE={aeLabelSnap ?? "n/a"}, EvfAf={ReadEffectiveAfSystem() ?? "n/a"})");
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
                else if (e.PtpCode == PtpPropEvfAfSystem)
                {
                    _effectiveAfSystem = FormatEvfAfSystem((CanonEvfAfSystem)e.Value);
                }
                else if (e.PtpCode == PtpPropAeMode)
                {
                    ApplyAeModeUnderLock(e.Value);
                }
                else if (e.PtpCode == PtpPropTv)
                {
                    if (e.Value is 0u or 0xFFu)
                    {
                        _shutterSpeed = null;
                        _shutterSpeedUs = null;
                        _shutterSource = null;
                    }
                    else
                    {
                        var (tvLabel, tvUs) = TryDecodeCanonTv(e.Value);
                        if (tvLabel is not null)
                        {
                            _shutterSpeed = tvLabel;
                            _shutterSpeedUs = tvUs;
                            _shutterSource = "ptp";
                        }
                    }
                }
                else if (e.PtpCode == PtpPropAv)
                {
                    string? avLabel = TryDecodeCanonAv(e.Value);
                    if (avLabel is not null)
                    {
                        _aperture = avLabel;
                    }
                }
                else if (e.PtpCode == PtpPropIso)
                {
                    if (e.Value == 0u)
                    {
                        _iso = null;
                    }
                    else
                    {
                        int? isoVal = TryDecodeCanonIso(e.Value);
                        if (isoVal.HasValue)
                        {
                            _iso = isoVal.Value;
                        }
                    }
                }
                else if (e.PtpCode == PtpPropEvComp)
                {
                    if (TryDecodeCanonEv(e.Value) is string evLabel)
                    {
                        _exposureCompensation = evLabel;
                    }
                }
                else if (e.PtpCode == PtpPropAfMode)
                {
                    _afModePtp = e.Value;
                    if (e.Value == (uint)EdsAFMode.ManualFocus)
                    {
                        _lensManualFocus = true;
                    }
                    else if (e.Value is 0u or 1u or 2u)
                    {
                        _lensManualFocus = _lensStatus == 0u;
                    }
                }
                else if (e.PtpCode == PtpPropLensStatus)
                {
                    _lensStatus = e.Value;
                    if (e.Value == 0u)
                    {
                        _lensManualFocus = true;
                    }
                    else if (e.Value == 1u && _afModePtp is 0u or 1u or 2u)
                    {
                        _lensManualFocus = false;
                    }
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
        var cts = Interlocked.Exchange(ref _afSafetyCts, null);
        if (cts is not null)
        {
            try { cts.Cancel(); } catch { }
        }
    }

    private void ArmAfSafetyTimerLocked(CanonCamera cam, long generation, int windowMs)
    {
        DisarmAfSafetyTimerLocked();
        var cts = new CancellationTokenSource();
        CancellationToken token = cts.Token;
        Volatile.Write(ref _afSafetyCts, cts);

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

                    long elapsedMs = (long)(DateTime.UtcNow - _afStartedUtc).TotalMilliseconds;
                    WriteLastAfOutcome(false, (int)Math.Clamp(elapsedMs, 0, int.MaxValue));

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
                Interlocked.CompareExchange(ref _afSafetyCts, null, cts);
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
        var stopErr = await _camera.StopLiveViewAsync(ct);
        if (stopErr is EdsError.DeviceBusy)
        {
            await _camera.DrainEventsAsync(ct);
            await Task.Delay(100, ct);
            stopErr = await _camera.StopLiveViewAsync(ct);
        }
        if (stopErr is not EdsError.OK)
        {
            Console.Error.WriteLine($"StopLiveViewAsync returned {stopErr}");
        }
        _liveViewActive = false;
        WriteEvfState(EvfStateOff);
        _lastCaptureMadeAt = null;
        _lastValidLvBytes = null;
        _lastValidLvUtc = DateTime.MinValue;
        _lastLvActivityUtc = DateTime.MinValue;
    }

    private void CacheImageLocked(string fileName, byte[] bytes)
    {
        _lastCapturedName = fileName;
        Volatile.Write(ref _lastCapturedBytes, bytes);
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
        _lastLvActivityUtc = DateTime.MinValue;
        lock (_stateLock)
        {
            _evfState = EvfStateOff;
            _afSawBusy = false;
            _cameraStatus = 0u;
            _saveTo = 0u;
            _availableShots = 0u;
            _effectiveAfSystem = null;
            _afApplyError = null;
            _aeModeCode = null;
            _aeModeLabel = null;
            _isBasicZone = null;
            _shutterSpeed = null;
            _shutterSpeedUs = null;
            _shutterSource = null;
            _aperture = null;
            _iso = null;
            _exposureCompensation = null;
            _lensManualFocus = null;
            _afModePtp = null;
            _lensStatus = null;
            _lastAfInFocus = null;
            _lastAfElapsedMs = null;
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

    private async Task ReadInitialTelemetryLockedAsync(CanonCamera cam, CancellationToken ct)
    {
        try
        {
            var (aeErr, aeMode) = await cam.GetAEModeAsync(ct);
            if (aeErr is EdsError.OK)
            {
                lock (_stateLock)
                {
                    ApplyAeModeUnderLock((uint)aeMode);
                }
            }
        }
        catch { }

        try
        {
            var (tvErr, tv) = await cam.GetShutterSpeedAsync(ct);
            if (tvErr is EdsError.OK)
            {
                var (tvLabel, tvUs) = TryDecodeCanonTv((uint)tv);
                if (tvLabel is not null)
                {
                    lock (_stateLock)
                    {
                        _shutterSpeed = tvLabel;
                        _shutterSpeedUs = tvUs;
                        _shutterSource = "ptp";
                    }
                }
            }
        }
        catch { }

        try
        {
            var (avErr, av) = await cam.GetApertureAsync(ct);
            if (avErr is EdsError.OK)
            {
                string? avLabel = TryDecodeCanonAv((uint)av);
                if (avLabel is not null)
                {
                    lock (_stateLock)
                    {
                        _aperture = avLabel;
                    }
                }
            }
        }
        catch { }

        try
        {
            var (isoErr, iso) = await cam.GetISOAsync(ct);
            if (isoErr is EdsError.OK)
            {
                if ((uint)iso == 0u)
                {
                    lock (_stateLock) _iso = null;
                }
                else
                {
                    int? isoVal = TryDecodeCanonIso((uint)iso);
                    if (isoVal.HasValue)
                    {
                        lock (_stateLock)
                        {
                            _iso = isoVal.Value;
                        }
                    }
                }
            }
        }
        catch { }

        try
        {
            var (evErr, evRaw) = await cam.GetRawPropertyAsync(PtpPropEvComp, ct);
            if (evErr is EdsError.OK && TryDecodeCanonEv(evRaw) is string evLabel)
            {
                lock (_stateLock)
                {
                    _exposureCompensation = evLabel;
                }
            }
        }
        catch { }

        try
        {
            var (focusErr, focusState) = await cam.GetFocusStateAsync(ct);
            if (focusErr is EdsError.OK)
            {
                lock (_stateLock)
                {
                    _afModePtp = (uint)focusState.FocusMode;
                    _lensStatus = focusState.LensPresent.HasValue
                        ? (focusState.LensPresent.Value ? 1u : 0u)
                        : null;
                    _lensManualFocus = !focusState.AutoFocusAvailable
                        || focusState.FocusMode == EdsAFMode.ManualFocus;
                }
            }
        }
        catch { }

        try
        {
            var (evfAfErr, evfAfSys) = await cam.GetEvfAfSystemAsync(ct);
            if (evfAfErr is EdsError.OK)
            {
                WriteEffectiveAfSystem(FormatEvfAfSystem(evfAfSys));
            }
        }
        catch { }
    }

    private void ApplyAeModeUnderLock(uint rawCode)
    {
        if (rawCode == 0xFFFFFFFFu)
        {
            _aeModeCode = null;
            _aeModeLabel = null;
            _isBasicZone = null;
            return;
        }

        var (label, isBasic) = DescribeAeMode(rawCode);
        _aeModeCode = rawCode;
        _aeModeLabel = label;
        _isBasicZone = isBasic;
    }

    internal static (string? Label, bool? IsBasicZone) DescribeAeMode(uint code)
    {
        if (code == 0xFFFFFFFFu)
        {
            return (null, null);
        }

        // Creative Zone on Canon EOS: 0=P, 1=Tv, 2=Av, 3=M, 4=Bulb, 5=A-DEP.
        // Everything outside {0..5} is treated as Basic Zone (FullAuto, SceneIntelligentAuto, FlashOff, CA, Portrait, Landscape, CloseUp, Sports, NightPortrait, Food, etc.).
        bool isBasicZone = code is not (0u or 1u or 2u or 3u or 4u or 5u);
        string label = code switch
        {
            0u => "Program (P)",
            1u => "Tv",
            2u => "Av",
            3u => "Manual (M)",
            4u => "Bulb",
            5u => "A-DEP",
            6u => "DEP",
            7u => "Custom",
            8u => "Lock",
            9u => "Full Auto",
            10u => "Night Portrait",
            11u => "Sports",
            12u => "Portrait",
            13u => "Landscape",
            14u => "Close-Up",
            15u => "Flash Off",
            19u => "Creative Auto",
            20u => "Movie",
            22u => "Scene Intelligent Auto (A+)",
            25u => "SCN",
            29u => "Food",
            _ => $"Mode 0x{code:X}",
        };
        return (label, isBasicZone);
    }

    private static string FormatEvfAfSystem(CanonEvfAfSystem sys) => sys switch
    {
        CanonEvfAfSystem.Quick => "quick",
        CanonEvfAfSystem.Live => "live",
        CanonEvfAfSystem.LiveFace => "live_face",
        _ => $"0x{(uint)sys:X}",
    };

    private static (string? Label, long? Microseconds) TryDecodeCanonTv(uint raw)
    {
        if (raw is 0u or 0xFFu or 0xFFFFFFFFu)
        {
            return (null, null);
        }

        return raw switch
        {
            0x0Cu => ("Bulb", null),
            0x10u => ("30\"", 30_000_000),
            0x13u => ("25\"", 25_000_000),
            0x14u => ("20\"", 20_000_000),
            0x15u => ("20\"", 20_000_000),
            0x18u => ("15\"", 15_000_000),
            0x1Bu => ("13\"", 13_000_000),
            0x1Cu => ("10\"", 10_000_000),
            0x1Du => ("10\"", 10_000_000),
            0x20u => ("8\"", 8_000_000),
            0x23u => ("6\"", 6_000_000),
            0x24u => ("6\"", 6_000_000),
            0x25u => ("5\"", 5_000_000),
            0x28u => ("4\"", 4_000_000),
            0x2Bu => ("3.2\"", 3_200_000),
            0x2Cu => ("3\"", 3_000_000),
            0x2Du => ("2.5\"", 2_500_000),
            0x30u => ("2\"", 2_000_000),
            0x33u => ("1.6\"", 1_600_000),
            0x34u => ("1.5\"", 1_500_000),
            0x35u => ("1.3\"", 1_300_000),
            0x38u => ("1\"", 1_000_000),
            0x3Bu => ("0.8\"", 800_000),
            0x3Cu => ("0.7\"", 700_000),
            0x3Du => ("0.6\"", 600_000),
            0x40u => ("0.5\"", 500_000),
            0x43u => ("0.4\"", 400_000),
            0x44u => ("0.3\"", 300_000),
            0x45u => ("0.3\"", 300_000),
            0x48u => ("1/4", 250_000),
            0x4Bu => ("1/5", 200_000),
            0x4Cu => ("1/6", 166_667),
            0x4Du => ("1/6", 166_667),
            0x50u => ("1/8", 125_000),
            0x53u => ("1/10", 100_000),
            0x54u => ("1/10", 100_000),
            0x55u => ("1/13", 76_923),
            0x58u => ("1/15", 66_667),
            0x5Bu => ("1/20", 50_000),
            0x5Cu => ("1/20", 50_000),
            0x5Du => ("1/25", 40_000),
            0x60u => ("1/30", 33_333),
            0x63u => ("1/40", 25_000),
            0x64u => ("1/45", 22_222),
            0x65u => ("1/50", 20_000),
            0x68u => ("1/60", 16_667),
            0x6Bu => ("1/80", 12_500),
            0x6Cu => ("1/90", 11_111),
            0x6Du => ("1/100", 10_000),
            0x70u => ("1/125", 8_000),
            0x73u => ("1/160", 6_250),
            0x74u => ("1/180", 5_556),
            0x75u => ("1/200", 5_000),
            0x78u => ("1/250", 4_000),
            0x7Bu => ("1/320", 3_125),
            0x7Cu => ("1/350", 2_857),
            0x7Du => ("1/400", 2_500),
            0x80u => ("1/500", 2_000),
            0x83u => ("1/640", 1_563),
            0x84u => ("1/750", 1_333),
            0x85u => ("1/800", 1_250),
            0x88u => ("1/1000", 1_000),
            0x8Bu => ("1/1250", 800),
            0x8Cu => ("1/1500", 667),
            0x8Du => ("1/1600", 625),
            0x90u => ("1/2000", 500),
            0x93u => ("1/2500", 400),
            0x94u => ("1/3000", 333),
            0x95u => ("1/3200", 313),
            0x98u => ("1/4000", 250),
            0x9Bu => ("1/5000", 200),
            0x9Cu => ("1/6000", 167),
            0x9Du => ("1/6400", 156),
            0xA0u => ("1/8000", 125),
            >= 0x10u and <= 0xA0u => DecodeCanonTvApexFallback(raw),
            _ => (null, null),
        };
    }

    private static (string Label, long Microseconds) DecodeCanonTvApexFallback(uint raw)
    {
        double tvApex = ((int)raw - 0x38) / 8.0;
        double seconds = Math.Pow(2.0, -tvApex);
        long us = Math.Max(1L, (long)Math.Round(seconds * 1_000_000.0));
        string label = seconds >= 1.0
            ? $"{seconds.ToString("0.#", CultureInfo.InvariantCulture)}\""
            : $"1/{Math.Max(1L, (long)Math.Round(1.0 / seconds))}";
        return (label, us);
    }

    private static string? TryDecodeCanonAv(uint raw)
    {
        if (raw is 0u or 0xFFu or 0xFFFFFFFFu)
        {
            return null;
        }

        return raw switch
        {
            0x08u => "f/1.0",
            0x0Bu => "f/1.1",
            0x0Cu => "f/1.2",
            0x0Du => "f/1.2",
            0x10u => "f/1.4",
            0x13u => "f/1.6",
            0x14u => "f/1.8",
            0x15u => "f/1.8",
            0x18u => "f/2.0",
            0x1Bu => "f/2.2",
            0x1Cu => "f/2.5",
            0x1Du => "f/2.5",
            0x20u => "f/2.8",
            0x23u => "f/3.2",
            0x24u => "f/3.5",
            0x25u => "f/3.5",
            0x28u => "f/4.0",
            0x2Bu => "f/4.5",
            0x2Cu => "f/4.5",
            0x2Du => "f/5.0",
            0x30u => "f/5.6",
            0x33u => "f/6.3",
            0x34u => "f/6.7",
            0x35u => "f/7.1",
            0x38u => "f/8.0",
            0x3Bu => "f/9.0",
            0x3Cu => "f/9.5",
            0x3Du => "f/10",
            0x40u => "f/11",
            0x43u => "f/13",
            0x44u => "f/13",
            0x45u => "f/14",
            0x48u => "f/16",
            0x4Bu => "f/18",
            0x4Cu => "f/19",
            0x4Du => "f/20",
            0x50u => "f/22",
            0x53u => "f/25",
            0x54u => "f/27",
            0x55u => "f/29",
            0x58u => "f/32",
            0x5Bu => "f/36",
            0x5Du => "f/40",
            0x60u => "f/45",
            0x63u => "f/51",
            0x65u => "f/57",
            0x68u => "f/64",
            >= 0x08u and <= 0x68u => FormatFNumber(Math.Pow(2.0, ((int)raw - 0x08) / 16.0)),
            _ => null,
        };
    }

    private static string FormatFNumber(double f)
    {
        if (f >= 10.0 && Math.Abs(f - Math.Round(f)) < 0.05)
        {
            return $"f/{(int)Math.Round(f)}";
        }
        return $"f/{f.ToString("0.0", CultureInfo.InvariantCulture)}";
    }

    private static int? TryDecodeCanonIso(uint raw) => raw switch
    {
        0x40u => 50,
        0x48u => 100,
        0x4Bu => 125,
        0x4Du => 160,
        0x50u => 200,
        0x53u => 250,
        0x55u => 320,
        0x58u => 400,
        0x5Bu => 500,
        0x5Du => 640,
        0x60u => 800,
        0x63u => 1000,
        0x65u => 1250,
        0x68u => 1600,
        0x6Bu => 2000,
        0x6Du => 2500,
        0x70u => 3200,
        0x73u => 4000,
        0x75u => 5000,
        0x78u => 6400,
        0x7Bu => 8000,
        0x7Du => 10000,
        0x80u => 12800,
        0x83u => 16000,
        0x85u => 20000,
        0x88u => 25600,
        0x90u => 51200,
        0x98u => 102400,
        _ => null,
    };

    private static bool TryEncodeCanonEv(string input, out string normalized, out byte ptpByte)
    {
        string trimmed = input.Trim().Replace(',', '.');
        switch (trimmed)
        {
            case "-2":
            case "-2.0":
                normalized = "-2.0"; ptpByte = 0xF0; return true;
            case "-1.7":
                normalized = "-1.7"; ptpByte = 0xF3; return true;
            case "-1.3":
                normalized = "-1.3"; ptpByte = 0xF5; return true;
            case "-1":
            case "-1.0":
                normalized = "-1.0"; ptpByte = 0xF8; return true;
            case "-0.7":
                normalized = "-0.7"; ptpByte = 0xFB; return true;
            case "-0.3":
                normalized = "-0.3"; ptpByte = 0xFD; return true;
            case "0":
            case "0.0":
            case "+0":
            case "+0.0":
                normalized = "0"; ptpByte = 0x00; return true;
            case "0.3":
            case "+0.3":
                normalized = "+0.3"; ptpByte = 0x03; return true;
            case "0.7":
            case "+0.7":
                normalized = "+0.7"; ptpByte = 0x05; return true;
            case "1":
            case "1.0":
            case "+1":
            case "+1.0":
                normalized = "+1.0"; ptpByte = 0x08; return true;
            case "1.3":
            case "+1.3":
                normalized = "+1.3"; ptpByte = 0x0B; return true;
            case "1.7":
            case "+1.7":
                normalized = "+1.7"; ptpByte = 0x0D; return true;
            case "2":
            case "2.0":
            case "+2":
            case "+2.0":
                normalized = "+2.0"; ptpByte = 0x10; return true;
            default:
                normalized = string.Empty;
                ptpByte = 0;
                return false;
        }
    }

    private static string? TryDecodeCanonEv(uint raw) => (raw & 0xFFu) switch
    {
        0xF0u => "-2.0",
        0xF3u => "-1.7",
        0xF4u => "-1.5",
        0xF5u => "-1.3",
        0xF8u => "-1.0",
        0xFBu => "-0.7",
        0xFCu => "-0.5",
        0xFDu => "-0.3",
        0x00u => "0",
        0x03u => "+0.3",
        0x04u => "+0.5",
        0x05u => "+0.7",
        0x08u => "+1.0",
        0x0Bu => "+1.3",
        0x0Cu => "+1.5",
        0x0Du => "+1.7",
        0x10u => "+2.0",
        _ => null,
    };

    private static bool TryParseJpegExifExposure(byte[] jpegBytes, out ExifExposureInfo info)
    {
        info = default;
        if (jpegBytes is null || jpegBytes.Length < 16 || jpegBytes[0] != 0xFF || jpegBytes[1] != 0xD8)
        {
            return false;
        }

        ReadOnlySpan<byte> data = jpegBytes;
        int pos = 2;

        while (pos + 4 <= data.Length)
        {
            while (pos < data.Length && data[pos] == 0xFF)
            {
                pos++;
            }
            if (pos >= data.Length)
            {
                return false;
            }

            byte marker = data[pos++];
            // SOS (0xDA) or EOI (0xD9): image scan starts or file ends, no more metadata segments.
            if (marker is 0xDA or 0xD9)
            {
                return false;
            }
            // Standalone markers without length (RST0..RST7, SOI, TEM).
            if (marker is >= 0xD0 and <= 0xD8 or 0x01)
            {
                continue;
            }

            if (pos + 2 > data.Length)
            {
                return false;
            }

            int segLen = BinaryPrimitives.ReadUInt16BigEndian(data.Slice(pos, 2));
            if (segLen < 2 || pos + segLen > data.Length)
            {
                return false;
            }

            int payloadStart = pos + 2;
            int payloadLen = segLen - 2;
            pos += segLen;

            // APP1 (0xE1) with "Exif\0\0" header.
            if (marker != 0xE1 || payloadLen < 14)
            {
                continue;
            }

            ReadOnlySpan<byte> payload = data.Slice(payloadStart, payloadLen);
            if (payload[0] != (byte)'E' || payload[1] != (byte)'x' || payload[2] != (byte)'i'
                || payload[3] != (byte)'f' || payload[4] != 0 || payload[5] != 0)
            {
                continue;
            }

            ReadOnlySpan<byte> tiff = payload.Slice(6);
            if (tiff.Length < 8)
            {
                return false;
            }

            bool littleEndian;
            if (tiff[0] == (byte)'I' && tiff[1] == (byte)'I')
            {
                littleEndian = true;
            }
            else if (tiff[0] == (byte)'M' && tiff[1] == (byte)'M')
            {
                littleEndian = false;
            }
            else
            {
                return false;
            }

            if (ReadUInt16(tiff, 2, littleEndian) != 0x002A)
            {
                return false;
            }

            uint ifd0Offset = ReadUInt32(tiff, 4, littleEndian);
            if (!TryFindExifSubIfdOffset(tiff, ifd0Offset, littleEndian, out uint exifIfdOffset))
            {
                return false;
            }

            return TryReadExifSubIfdExposure(tiff, exifIfdOffset, littleEndian, out info);
        }

        return false;
    }

    private static bool TryFindExifSubIfdOffset(
        ReadOnlySpan<byte> tiff,
        uint ifdOffset,
        bool littleEndian,
        out uint exifIfdOffset)
    {
        exifIfdOffset = 0;
        if (ifdOffset > (uint)tiff.Length || (int)ifdOffset + 2 > tiff.Length)
        {
            return false;
        }

        int offset = (int)ifdOffset;
        ushort entryCount = ReadUInt16(tiff, offset, littleEndian);
        offset += 2;

        for (int i = 0; i < entryCount; i++)
        {
            int entryPos = offset + i * 12;
            if (entryPos + 12 > tiff.Length)
            {
                break;
            }

            ushort tag = ReadUInt16(tiff, entryPos, littleEndian);
            if (tag == 0x8769)
            {
                ushort fieldType = ReadUInt16(tiff, entryPos + 2, littleEndian);
                if (fieldType == 4) // LONG
                {
                    exifIfdOffset = ReadUInt32(tiff, entryPos + 8, littleEndian);
                    return true;
                }
                if (fieldType == 3) // SHORT
                {
                    exifIfdOffset = ReadUInt16(tiff, entryPos + 8, littleEndian);
                    return true;
                }
            }
        }

        return false;
    }

    private static bool TryReadExifSubIfdExposure(
        ReadOnlySpan<byte> tiff,
        uint exifIfdOffset,
        bool littleEndian,
        out ExifExposureInfo info)
    {
        info = default;
        if (exifIfdOffset > (uint)tiff.Length || (int)exifIfdOffset + 2 > tiff.Length)
        {
            return false;
        }

        int offset = (int)exifIfdOffset;
        ushort entryCount = ReadUInt16(tiff, offset, littleEndian);
        offset += 2;

        string? shutterSpeed = null;
        long? shutterSpeedUs = null;
        string? aperture = null;
        int? iso = null;

        for (int i = 0; i < entryCount; i++)
        {
            int entryPos = offset + i * 12;
            if (entryPos + 12 > tiff.Length)
            {
                break;
            }

            ushort tag = ReadUInt16(tiff, entryPos, littleEndian);
            ushort fieldType = ReadUInt16(tiff, entryPos + 2, littleEndian);
            uint count = ReadUInt32(tiff, entryPos + 4, littleEndian);

            if (tag == 0x829A && fieldType == 5 && count >= 1) // ExposureTime (RATIONAL)
            {
                uint valOffset = ReadUInt32(tiff, entryPos + 8, littleEndian);
                if (TryReadRational(tiff, valOffset, littleEndian, out uint num, out uint den)
                    && num > 0 && den > 0)
                {
                    double seconds = (double)num / den;
                    shutterSpeedUs = Math.Max(1L, (long)Math.Round(seconds * 1_000_000.0));
                    shutterSpeed = FormatExifShutterSpeed(num, den, seconds);
                }
            }
            else if (tag == 0x829D && fieldType == 5 && count >= 1) // FNumber (RATIONAL)
            {
                uint valOffset = ReadUInt32(tiff, entryPos + 8, littleEndian);
                if (TryReadRational(tiff, valOffset, littleEndian, out uint num, out uint den)
                    && num > 0 && den > 0)
                {
                    double fVal = (double)num / den;
                    if (fVal is > 0.1 and <= 256.0)
                    {
                        aperture = FormatFNumber(fVal);
                    }
                }
            }
            else if (tag == 0x8827 && count >= 1) // ISOSpeedRatings (SHORT or LONG)
            {
                uint rawIso = 0;
                if (fieldType == 3) // SHORT
                {
                    if (count <= 2)
                    {
                        rawIso = ReadUInt16(tiff, entryPos + 8, littleEndian);
                    }
                    else
                    {
                        uint valOffset = ReadUInt32(tiff, entryPos + 8, littleEndian);
                        if (valOffset <= (uint)tiff.Length && (int)valOffset + 2 <= tiff.Length)
                        {
                            rawIso = ReadUInt16(tiff, (int)valOffset, littleEndian);
                        }
                    }
                }
                else if (fieldType == 4) // LONG
                {
                    if (count == 1)
                    {
                        rawIso = ReadUInt32(tiff, entryPos + 8, littleEndian);
                    }
                    else
                    {
                        uint valOffset = ReadUInt32(tiff, entryPos + 8, littleEndian);
                        if (valOffset <= (uint)tiff.Length && (int)valOffset + 4 <= tiff.Length)
                        {
                            rawIso = ReadUInt32(tiff, (int)valOffset, littleEndian);
                        }
                    }
                }

                if (rawIso is > 0 and <= 1_000_000)
                {
                    iso = (int)rawIso;
                }
            }
        }

        if (shutterSpeed is null && aperture is null && !iso.HasValue)
        {
            return false;
        }

        info = new ExifExposureInfo(shutterSpeed, shutterSpeedUs, aperture, iso);
        return true;
    }

    private static string FormatExifShutterSpeed(uint num, uint den, double seconds)
    {
        if (seconds >= 1.0)
        {
            if (Math.Abs(seconds - Math.Round(seconds)) < 0.05)
            {
                return $"{(long)Math.Round(seconds)}\"";
            }
            return $"{seconds.ToString("0.#", CultureInfo.InvariantCulture)}\"";
        }

        if (num == 1 && den >= 2)
        {
            return $"1/{den}";
        }

        if (num > 0 && den % num == 0)
        {
            return $"1/{den / num}";
        }

        if (seconds < 0.25)
        {
            return $"1/{Math.Max(1L, (long)Math.Round(1.0 / seconds))}";
        }

        return $"{seconds.ToString("0.#", CultureInfo.InvariantCulture)}\"";
    }

    private static bool TryReadRational(
        ReadOnlySpan<byte> tiff,
        uint offset,
        bool littleEndian,
        out uint numerator,
        out uint denominator)
    {
        numerator = 0;
        denominator = 0;
        if (offset > (uint)tiff.Length || (int)offset + 8 > tiff.Length)
        {
            return false;
        }

        int pos = (int)offset;
        numerator = ReadUInt32(tiff, pos, littleEndian);
        denominator = ReadUInt32(tiff, pos + 4, littleEndian);
        return true;
    }

    private static ushort ReadUInt16(ReadOnlySpan<byte> span, int offset, bool littleEndian) =>
        littleEndian
            ? BinaryPrimitives.ReadUInt16LittleEndian(span.Slice(offset, 2))
            : BinaryPrimitives.ReadUInt16BigEndian(span.Slice(offset, 2));

    private static uint ReadUInt32(ReadOnlySpan<byte> span, int offset, bool littleEndian) =>
        littleEndian
            ? BinaryPrimitives.ReadUInt32LittleEndian(span.Slice(offset, 4))
            : BinaryPrimitives.ReadUInt32BigEndian(span.Slice(offset, 4));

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
