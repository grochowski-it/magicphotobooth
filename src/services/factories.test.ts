import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ok } from '@/domain/result'
import {
  createHardwarePorts,
  getHardwarePorts,
  setHardwarePortsForTests,
  withMockFault,
} from '@/services/factories'
import { createMockHardwarePorts } from '@/services/adapters/mockAdapters'
import {
  getMockFaultState,
  resetMockFaultState,
  setMockFaultState,
  subscribeMockFaultState,
  type MockFaultState,
} from '@/services/adapters/mockFaults'
import {
  getHotspotStatus,
  regenerateHotspotPassphrase,
  startHotspot,
  stopHotspot,
  updateHotspotConfig,
} from '@/services/hotspot'
import type { HealthPort } from '@/services/ports'

function hasJpegSoiHeader(buffer: ArrayBuffer): boolean {
  const bytes = new Uint8Array(buffer)
  return bytes.length >= 4 && bytes[0] === 0xff && bytes[1] === 0xd8
}

describe('SOLID factories & curried fault injection (src/services/factories.ts)', () => {
  beforeEach(() => {
    resetMockFaultState()
    setHardwarePortsForTests(null)
  })

  afterEach(() => {
    resetMockFaultState()
    setHardwarePortsForTests(null)
  })

  it('curried withMockFault forwards args when healthy and short-circuits when fault active', async () => {
    let calls = 0
    const guard = withMockFault(getMockFaultState)((fault: MockFaultState) =>
      fault.cameraFault === 'sidecar_unreachable'
        ? { kind: 'camera_unreachable', message: 'Injected fault' }
        : null,
    )

    const wrapped = guard(async (value: number, label: string) => {
      calls += 1
      return ok(`${label}:${value}`)
    })

    const okRes = await wrapped(42, 'shot')
    expect(okRes).toEqual({ ok: true, value: 'shot:42' })
    expect(calls).toBe(1)

    setMockFaultState({ cameraFault: 'sidecar_unreachable' })
    const errRes = await wrapped(99, 'blocked')
    expect(errRes).toEqual({
      ok: false,
      error: { kind: 'camera_unreachable', message: 'Injected fault' },
    })
    expect(calls).toBe(1)
  })

  it('createHardwarePorts applies per-port overrides and integrates with service facades', async () => {
    const customHealth: HealthPort = {
      async checkBackendHealth() {
        return ok({ status: 'ready', appVersion: '9.9.9-override' })
      },
    }

    const base = createMockHardwarePorts({ printDelayMs: 0, enableWebcam: false })
    const ports = createHardwarePorts(base)({ health: customHealth })
    setHardwarePortsForTests(ports)

    const healthRes = await getHardwarePorts().health.checkBackendHealth()
    expect(healthRes).toEqual({
      ok: true,
      value: { status: 'ready', appVersion: '9.9.9-override' },
    })

    const camRes = await getHardwarePorts().camera.checkStatus()
    expect(camRes.ok).toBe(true)
    if (camRes.ok) {
      expect(camRes.value.connected).toBe(true)
      expect(camRes.value.baseUrl).toBe('http://127.0.0.1:5513')
    }
  })

  it('mockFaults notifies subscribers on state transitions', () => {
    const seen: MockFaultState[] = []
    const unsubscribe = subscribeMockFaultState((snapshot) => {
      seen.push(snapshot)
    })

    setMockFaultState({ printerFault: 'out_of_paper' })
    setMockFaultState({ remoteFault: 'no_lan' })
    unsubscribe()
    setMockFaultState({ cameraFault: 'af_failed' })

    expect(seen).toHaveLength(2)
    expect(seen[0]?.printerFault).toBe('out_of_paper')
    expect(seen[1]?.remoteFault).toBe('no_lan')
  })
})

describe('Mock Camera Adapter — happy path & all backend fault modes', () => {
  beforeEach(() => {
    resetMockFaultState()
  })

  it('produces valid distinct JPEG frames across live view, capture, stopLiveView, and fetch', async () => {
    const ports = createMockHardwarePorts({ printDelayMs: 0, enableWebcam: false })

    const startRes = await ports.camera.startLiveView()
    expect(startRes.ok).toBe(true)

    const lvRes = await ports.camera.fetchLiveViewFrame()
    expect(lvRes.ok).toBe(true)
    if (lvRes.ok) {
      expect(hasJpegSoiHeader(lvRes.value)).toBe(true)
    }

    const cap1 = await ports.camera.capture(true)
    expect(cap1.ok).toBe(true)
    const name1 = await ports.camera.getLastCaptured()
    expect(name1.ok).toBe(true)
    expect(cap1.ok && name1.ok && cap1.value === name1.value).toBe(true)

    // Stopping live view must preserve captured frames for subsequent fetchCapturedImage.
    const stopRes = await ports.camera.stopLiveView()
    expect(stopRes.ok).toBe(true)

    if (name1.ok) {
      const img1 = await ports.camera.fetchCapturedImage(name1.value)
      expect(img1.ok).toBe(true)
      if (img1.ok) {
        expect(hasJpegSoiHeader(img1.value)).toBe(true)
      }
    }

    const cap2 = await ports.camera.capture(false)
    expect(cap2.ok).toBe(true)
    const name2 = await ports.camera.getLastCaptured()
    expect(name1.ok && name2.ok && name1.value !== name2.value).toBe(true)
    expect(cap2.ok && name2.ok && cap2.value === name2.value).toBe(true)

    const afQuick = await ports.camera.setAfMode('quick')
    const afLiveFace = await ports.camera.setAfMode('live_face')
    const afManual = await ports.camera.setAfMode('manual')
    expect(afQuick).toEqual({ ok: true, value: 'quick' })
    expect(afLiveFace).toEqual({ ok: true, value: 'live_face' })
    expect(afManual).toEqual({ ok: true, value: 'manual' })
  })

  it('simulates sidecar_unreachable, canon_disconnected, liveview_unavailable, af_failed, capture_timeout, and non_jpeg_payload', async () => {
    const ports = createMockHardwarePorts({ printDelayMs: 0, enableWebcam: false })

    setMockFaultState({ cameraFault: 'sidecar_unreachable' })
    const stUnreachable = await ports.camera.checkStatus()
    expect(stUnreachable.ok && !stUnreachable.value.connected).toBe(true)
    const capUnreachable = await ports.camera.capture(false)
    expect(!capUnreachable.ok && capUnreachable.error.kind === 'camera_unreachable').toBe(true)

    setMockFaultState({ cameraFault: 'canon_disconnected' })
    const stDisc = await ports.camera.checkStatus()
    expect(stDisc.ok && !stDisc.value.connected).toBe(true)
    const lvDisc = await ports.camera.startLiveView()
    expect(!lvDisc.ok && lvDisc.error.kind === 'camera_request_failed').toBe(true)

    setMockFaultState({ cameraFault: 'liveview_unavailable' })
    const lvErr = await ports.camera.fetchLiveViewFrame()
    expect(!lvErr.ok && lvErr.error.kind === 'camera_request_failed').toBe(true)

    // af_failed blocks autofocus() and capture(true), while capture(false) fallback succeeds.
    setMockFaultState({ cameraFault: 'af_failed' })
    const afErr = await ports.camera.autofocus()
    const capWithAf = await ports.camera.capture(true)
    const capNoAf = await ports.camera.capture(false)
    expect(afErr.ok).toBe(false)
    expect(capWithAf.ok).toBe(false)
    expect(capNoAf.ok).toBe(true)

    setMockFaultState({ cameraFault: 'capture_timeout' })
    const timeoutRes = await ports.camera.capture(false)
    expect(!timeoutRes.ok && timeoutRes.error.kind === 'camera_request_failed').toBe(true)

    setMockFaultState({ cameraFault: 'non_jpeg_payload' })
    const nonJpegLv = await ports.camera.fetchLiveViewFrame()
    const nonJpegCap = await ports.camera.fetchCapturedImage('MOCK_0001.JPG')
    expect(!nonJpegLv.ok && nonJpegLv.error.kind === 'camera_request_failed').toBe(true)
    expect(!nonJpegCap.ok && nonJpegCap.error.kind === 'camera_request_failed').toBe(true)
  })

  it('simulates healthy Canon telemetry and Preflight Guard faults (basic_zone_slow_shutter, af_mode_rejected)', async () => {
    const ports = createMockHardwarePorts({ printDelayMs: 0, enableWebcam: false })

    const healthy = await ports.camera.checkStatus()
    expect(healthy.ok).toBe(true)
    if (healthy.ok) {
      expect(healthy.value.connected).toBe(true)
      expect(healthy.value.model).toBe('Canon EOS 1300D (Mock)')
      expect(healthy.value.battery).toBe('85%')
      expect(healthy.value.aeMode).toBe('Tv')
      expect(healthy.value.isBasicZone).toBe(false)
      expect(healthy.value.shutterSpeed).toBe('1/80')
      expect(healthy.value.shutterSpeedUs).toBe(12500)
      expect(healthy.value.shutterSource).toBe('ptp')
      expect(healthy.value.aperture).toBe('f/4.0')
      expect(healthy.value.iso).toBeNull()
      expect(healthy.value.lensManualFocus).toBe(false)
      expect(healthy.value.afApplyError).toBeNull()
      expect(healthy.value.lastAfInFocus).toBe(true)
      expect(healthy.value.warnings).toEqual([])
    }

    const setTvRes = await ports.camera.setTv('1/60')
    expect(setTvRes).toEqual({ ok: true, value: '1/60' })
    const setIsoRes = await ports.camera.setIso('800')
    expect(setIsoRes).toEqual({ ok: true, value: '800' })
    const setEvRes = await ports.camera.setEv('-1.0')
    expect(setEvRes).toEqual({ ok: true, value: '-1.0' })
    const afterExposure = await ports.camera.checkStatus()
    expect(afterExposure.ok).toBe(true)
    if (afterExposure.ok) {
      expect(afterExposure.value.shutterSpeed).toBe('1/60')
      expect(afterExposure.value.shutterSpeedUs).toBe(16667)
      expect(afterExposure.value.iso).toBe(800)
      expect(afterExposure.value.exposureCompensation).toBe('-1.0')
    }

    setMockFaultState({ cameraFault: 'basic_zone_slow_shutter' })
    expect((await ports.camera.setTv('1/80')).ok).toBe(false)
    expect((await ports.camera.setIso('auto')).ok).toBe(false)
    expect((await ports.camera.setEv('-1.0')).ok).toBe(false)
    const basicZone = await ports.camera.checkStatus()
    expect(basicZone.ok).toBe(true)
    if (basicZone.ok) {
      expect(basicZone.value.connected).toBe(true)
      expect(basicZone.value.aeMode).toBe('Flash Off')
      expect(basicZone.value.isBasicZone).toBe(true)
      expect(basicZone.value.shutterSpeed).toBe('1/15')
      expect(basicZone.value.shutterSpeedUs).toBe(66667)
      expect(basicZone.value.shutterSource).toBe('exif')
      expect(basicZone.value.aperture).toBe('f/5.0')
      expect(basicZone.value.iso).toBe(3200)
      const codes = basicZone.value.warnings?.map((w) => w.code) ?? []
      expect(codes).toContain('basic_zone_dial')
      expect(codes).toContain('slow_shutter')
    }

    setMockFaultState({ cameraFault: 'af_mode_rejected' })
    const rejectedAf = await ports.camera.setAfMode('live_face')
    expect(!rejectedAf.ok && rejectedAf.error.kind === 'camera_request_failed').toBe(true)

    const rejectedStatus = await ports.camera.checkStatus()
    expect(rejectedStatus.ok).toBe(true)
    if (rejectedStatus.ok) {
      expect(rejectedStatus.value.connected).toBe(true)
      expect(rejectedStatus.value.afApplyError).toBeTruthy()
      const rejectedWarn = rejectedStatus.value.warnings?.find((w) => w.code === 'af_mode_rejected')
      expect(rejectedWarn?.severity).toBe('error')
    }
  })
})

describe('Mock Printer, Archive & Remote Adapters', () => {
  beforeEach(() => {
    resetMockFaultState()
  })

  it('simulates DS-RX1 happy path, preview recording, and every printer/archive fault mode', async () => {
    const ports = createMockHardwarePorts({ printDelayMs: 0, enableWebcam: false })

    const readyStatus = await ports.printer.getDirectStatus()
    expect(readyStatus.ok).toBe(true)
    if (readyStatus.ok) {
      expect(readyStatus.value.found).toBe(true)
      expect(readyStatus.value.ready).toBe(true)
      expect(readyStatus.value.queueName).toBe('DS-RX1')
    }

    const submitOk = await ports.printer.submitSheet({
      layout: 'strips_2x6',
      copies: 2,
      sheetJpegBase64: '/9j/4AAQSkZJRg==',
    })
    expect(submitOk.ok).toBe(true)
    if (submitOk.ok) {
      expect(submitOk.value.copiesWritten).toBe(2)
      expect(submitOk.value.writtenFiles).toHaveLength(2)
    }
    expect(getMockFaultState().mockPrintHistoryCount).toBe(1)
    expect(getMockFaultState().lastMockPrintPreviewUrl).toBe('data:image/jpeg;base64,/9j/4AAQSkZJRg==')

    setMockFaultState({ printerFault: 'queue_not_found' })
    const stMissing = await ports.printer.getDirectStatus()
    expect(stMissing.ok && !stMissing.value.found && !stMissing.value.ready).toBe(true)

    setMockFaultState({ printerFault: 'offline' })
    const stOffline = await ports.printer.getDirectStatus()
    expect(stOffline.ok && stOffline.value.isOffline && !stOffline.value.ready).toBe(true)

    setMockFaultState({ printerFault: 'out_of_paper' })
    const stPaper = await ports.printer.getDirectStatus()
    expect(stPaper.ok && stPaper.value.isOutOfPaper && !stPaper.value.ready).toBe(true)

    setMockFaultState({ printerFault: 'paper_jam' })
    const stJam = await ports.printer.getDirectStatus()
    expect(stJam.ok && stJam.value.isPaperJammed && !stJam.value.ready).toBe(true)

    setMockFaultState({ printerFault: 'door_open' })
    const stDoor = await ports.printer.getDirectStatus()
    expect(stDoor.ok && stDoor.value.isDoorOpened && !stDoor.value.ready).toBe(true)

    const submitDoorErr = await ports.printer.submitSheet({
      layout: 'portrait_4x6',
      copies: 1,
      sheetJpegBase64: '/9j/4AAQSkZJRg==',
    })
    expect(!submitDoorErr.ok && submitDoorErr.error.kind === 'printer_io').toBe(true)

    setMockFaultState({ printerFault: 'print_io_error' })
    const stIoErr = await ports.printer.getDirectStatus()
    expect(!stIoErr.ok && stIoErr.error.kind === 'printer_io').toBe(true)

    setMockFaultState({ printerFault: 'none', archiveFault: 'write_failed' })
    const archErr = await ports.printer.getArchivePaths()
    expect(!archErr.ok && archErr.error.kind === 'printer_io').toBe(true)
  })

  it('simulates remote pilot LAN + HTTPS/mDNS info, token regeneration, port_busy, and no_lan', async () => {
    const ports = createMockHardwarePorts({ printDelayMs: 0, enableWebcam: false })

    const info1 = await ports.remote.getServerInfo()
    expect(info1.ok).toBe(true)
    if (info1.ok) {
      expect(info1.value.active).toBe(true)
      expect(info1.value.lanAvailable).toBe(true)
      expect(info1.value.url).toBe('http://192.168.1.50:3000')
      expect(info1.value.error).toBeNull()
      expect(info1.value.httpsActive).toBe(true)
      expect(info1.value.httpsPort).toBe(3443)
      expect(info1.value.httpsHostname).toBe('fotobudka.local')
      expect(info1.value.httpsUrl).toBe('https://fotobudka.local:3443')
      expect(info1.value.httpsOperatorUrl).toBe(
        `https://fotobudka.local:3443/?token=${info1.value.token}`,
      )
      expect(info1.value.httpsIpOperatorUrl).toBe(
        `https://192.168.1.50:3443/?token=${info1.value.token}`,
      )
      expect(info1.value.caSetupUrl).toBe('http://192.168.1.50:3000/setup')
      expect(info1.value.caCertUrl).toBe('http://192.168.1.50:3000/ca.crt')
      expect(info1.value.mdnsActive).toBe(true)
      expect(info1.value.httpsError).toBeNull()
    }

    const info2 = await ports.remote.regenerateToken()
    expect(info1.ok && info2.ok && info1.value.token !== info2.value.token).toBe(true)

    setMockFaultState({ remoteFault: 'port_busy' })
    const busyInfo = await ports.remote.getServerInfo()
    expect(
      busyInfo.ok &&
        !busyInfo.value.active &&
        busyInfo.value.error !== null &&
        !busyInfo.value.httpsActive &&
        busyInfo.value.httpsError !== null,
    ).toBe(true)

    setMockFaultState({ remoteFault: 'no_lan' })
    const noLanInfo = await ports.remote.getServerInfo()
    expect(
      noLanInfo.ok &&
        noLanInfo.value.active &&
        !noLanInfo.value.lanAvailable &&
        !noLanInfo.value.mdnsActive,
    ).toBe(true)
  })

  it('simulates offline Wi-Fi hotspot lifecycle (start, regeneratePassphrase, autoStart, stop) and updates pilot IP', async () => {
    const ports = createMockHardwarePorts({ printDelayMs: 0, enableWebcam: false })
    setHardwarePortsForTests(ports)

    const initial = await getHotspotStatus()
    expect(initial.ok).toBe(true)
    if (!initial.ok) return
    expect(initial.value.state).toBe('stopped')
    expect(initial.value.active).toBe(false)
    expect(initial.value.ssid).toBe('DIRECT-MM-Fotobudka')
    expect(initial.value.adapterIp).toBeNull()
    expect(initial.value.expectedIp).toBe('192.168.137.1')
    expect(initial.value.wifiQrPayload).toContain('WIFI:T:WPA;S:DIRECT-MM-Fotobudka;P:')

    const started = await startHotspot()
    expect(started.ok).toBe(true)
    if (started.ok) {
      expect(started.value.state).toBe('running')
      expect(started.value.active).toBe(true)
      expect(started.value.adapterIp).toBe('192.168.137.1')
      expect(started.value.connectedClients).toBeGreaterThanOrEqual(1)
    }

    // Active hotspot switches remote pilot LAN IP to 192.168.137.1
    const remoteWhileHotspot = await ports.remote.getServerInfo()
    expect(remoteWhileHotspot.ok).toBe(true)
    if (remoteWhileHotspot.ok) {
      expect(remoteWhileHotspot.value.url).toBe('http://192.168.137.1:3000')
      expect(remoteWhileHotspot.value.httpsIpOperatorUrl).toContain('https://192.168.137.1:3443/')
      expect(remoteWhileHotspot.value.caSetupUrl).toBe('http://192.168.137.1:3000/setup')
    }

    const oldPassphrase = initial.value.passphrase
    const regen = await regenerateHotspotPassphrase()
    expect(regen.ok).toBe(true)
    if (regen.ok) {
      expect(regen.value.passphrase).not.toBe(oldPassphrase)
      expect(regen.value.passphrase.length).toBeGreaterThanOrEqual(8)
      expect(regen.value.wifiQrPayload).toContain(`P:${regen.value.passphrase};;`)
    }

    const updated = await updateHotspotConfig({ autoStart: true })
    expect(updated.ok && updated.value.autoStart).toBe(true)

    const stopped = await stopHotspot()
    expect(stopped.ok).toBe(true)
    if (stopped.ok) {
      expect(stopped.value.state).toBe('stopped')
      expect(stopped.value.active).toBe(false)
      expect(stopped.value.adapterIp).toBeNull()
      expect(stopped.value.connectedClients).toBe(0)
    }

    // Negative validation via updateHotspotConfig facade: empty SSID, >32 UTF-8 bytes, passphrase <8 or >63 chars
    const emptySsid = await updateHotspotConfig({ ssid: '   ' })
    expect(emptySsid.ok).toBe(false)

    // 17 Polish multi-byte characters = 34 UTF-8 bytes (> 32 byte 802.11 SSID limit)
    const tooLongUtf8Ssid = await updateHotspotConfig({ ssid: 'Żółć'.repeat(5) })
    expect(tooLongUtf8Ssid.ok).toBe(false)

    const shortPass = await updateHotspotConfig({ passphrase: '1234567' })
    expect(shortPass.ok).toBe(false)

    const longPass = await updateHotspotConfig({ passphrase: 'a'.repeat(64) })
    expect(longPass.ok).toBe(false)

    // Wi-Fi QR escaping for special characters (;, :, \, ")
    const escapedRes = await updateHotspotConfig({
      ssid: 'MM:Foto;\\"1',
      passphrase: 'Pass;1:2\\3"4',
    })
    expect(escapedRes.ok).toBe(true)
    if (escapedRes.ok) {
      expect(escapedRes.value.wifiQrPayload).toBe(
        'WIFI:T:WPA;S:MM\\:Foto\\;\\\\\\"1;P:Pass\\;1\\:2\\\\3\\"4;;',
      )
    }

    // Offline recovery transition: remoteFault 'no_lan' -> startHotspot() (192.168.137.1) -> stopHotspot()
    setMockFaultState({ remoteFault: 'no_lan' })
    const beforeHotspot = await ports.remote.getServerInfo()
    expect(
      beforeHotspot.ok &&
        !beforeHotspot.value.lanAvailable &&
        beforeHotspot.value.url === 'http://127.0.0.1:3000',
    ).toBe(true)

    const startedOffline = await startHotspot()
    expect(startedOffline.ok && startedOffline.value.active).toBe(true)
    const duringHotspot = await ports.remote.getServerInfo()
    expect(
      duringHotspot.ok &&
        duringHotspot.value.lanAvailable &&
        duringHotspot.value.url === 'http://192.168.137.1:3000' &&
        duringHotspot.value.httpsIpOperatorUrl.includes('https://192.168.137.1:3443/'),
    ).toBe(true)

    const stoppedOffline = await stopHotspot()
    expect(stoppedOffline.ok && !stoppedOffline.value.active).toBe(true)
    const afterHotspot = await ports.remote.getServerInfo()
    expect(
      afterHotspot.ok &&
        !afterHotspot.value.lanAvailable &&
        afterHotspot.value.url === 'http://127.0.0.1:3000',
    ).toBe(true)

    setHardwarePortsForTests(null)
  })
})

describe('Mock Orchestrator & Diagnostic Buffer', () => {
  beforeEach(() => {
    resetMockFaultState()
  })

  it('mirrors Rust diagnostics.rs sorting, Polish operator instructions, resolve, clearAlert, and softRestartCamera', async () => {
    const ports = createMockHardwarePorts({ printDelayMs: 0, enableWebcam: false })

    await ports.orchestrator.pushDiagnosticLog('error', 'camera', 'Błąd komunikacji :5513')
    await ports.orchestrator.pushDiagnosticLog('warn', 'printer', 'DS-RX1 brak papieru')

    const logsBefore = await ports.orchestrator.getDiagnosticLogs()
    expect(logsBefore.ok).toBe(true)
    if (!logsBefore.ok) return

    // Active unresolved alerts sit at the top (newest first) with Polish instructions.
    const first = logsBefore.value[0]
    const second = logsBefore.value[1]
    expect(first?.source).toBe('printer')
    expect(first?.resolved).toBe(false)
    expect(first?.instruction).toContain('DNP DS-RX1HS')
    expect(second?.source).toBe('camera')
    expect(second?.resolved).toBe(false)
    expect(second?.instruction).toContain('Canon')

    // Resolving the newest alert moves it into the archived section below remaining active alerts.
    if (first) {
      const resolved = await ports.orchestrator.resolveDiagnosticEntry(first.id)
      expect(resolved).toEqual({ ok: true, value: true })
    }

    const logsAfterResolve = await ports.orchestrator.getDiagnosticLogs()
    expect(logsAfterResolve.ok).toBe(true)
    if (logsAfterResolve.ok) {
      expect(logsAfterResolve.value[0]?.source).toBe('camera')
      expect(logsAfterResolve.value[0]?.resolved).toBe(false)
      const archivedPrinter = logsAfterResolve.value.find((entry) => entry.id === first?.id)
      expect(archivedPrinter?.resolved).toBe(true)
      expect(archivedPrinter?.resolvedAtMs).not.toBeNull()
    }

    await ports.orchestrator.clearDiagnosticAlert()
    const logsAfterClear = await ports.orchestrator.getDiagnosticLogs()
    expect(logsAfterClear.ok && logsAfterClear.value.every((entry) => entry.resolved)).toBe(true)

    // softRestartCamera clears transient cameraFault and restores connected status.
    setMockFaultState({ cameraFault: 'canon_disconnected' })
    const restartRes = await ports.orchestrator.softRestartCamera()
    expect(restartRes.ok && restartRes.value.dccReachable).toBe(true)
    expect(getMockFaultState().cameraFault).toBe('none')

    const camStatus = await ports.camera.checkStatus()
    expect(camStatus.ok && camStatus.value.connected).toBe(true)
  })

  it('delegates exitToDesktop to injected onExitDesktop callback (real Tauri exit in mock mode)', async () => {
    let called = 0
    const ports = createMockHardwarePorts({
      printDelayMs: 0,
      enableWebcam: false,
      onExitDesktop: async () => {
        called += 1
        return ok(undefined)
      },
    })

    const res = await ports.orchestrator.exitToDesktop()
    expect(res).toEqual({ ok: true, value: undefined })
    expect(called).toBe(1)

    const fallbackPorts = createMockHardwarePorts({ printDelayMs: 0, enableWebcam: false })
    const fallbackRes = await fallbackPorts.orchestrator.exitToDesktop()
    expect(fallbackRes).toEqual({ ok: true, value: undefined })
  })
})
