import { err, ok, type Result } from '@/domain/result'
import {
  DEFAULT_AF_MODE,
  DEFAULT_HFP_2X6_DIR,
  DEFAULT_HFP_4X6_DIR,
  type CameraAfMode,
  type CameraEvOption,
  type CameraIsoOption,
  type CameraTvOption,
  type PrintLayout,
} from '@/domain/types'
import type { BackendError } from '@/services/ipc'
import {
  getMockFaultState,
  recordMockPrintPreview,
  registerMockRemoteEmitters,
  setMockFaultState,
  type MockFaultState,
  type PrinterFault,
} from '@/services/adapters/mockFaults'
import type {
  ArchivePaths,
  BackendHealth,
  CameraPort,
  CameraStatus,
  CustomFrameSlot,
  DiagnosticEntry,
  DiagnosticLevel,
  DirectPrinterStatus,
  HardwarePorts,
  HealthPort,
  HfpFolderStatus,
  HotspotPort,
  HotspotStateKind,
  HotspotStatus,
  KioskSyncPayload,
  OrchestrationReport,
  OrchestratorPort,
  PrinterPort,
  PrintJobResult,
  RemoteOperatorAction,
  RemotePort,
  RemoteServerInfo,
  RemoteTriggerPayload,
  SubmitPrintSheetRequest,
  UnlistenFn,
  UpdateHotspotConfigRequest,
} from '@/services/ports'

const MAX_DIAGNOSTIC_ENTRIES = 80
const MOCK_CAMERA_BASE_URL = 'http://127.0.0.1:5513'
const MOCK_ARCHIVE_ROOT = 'C:\\Zapisy z fotobudki'
const DEFAULT_MOCK_PRINT_DELAY_MS = 450

export type WithMockFaultFn = (
  getFault: () => MockFaultState,
) => <TArgs extends readonly unknown[], TVal>(
  checkFault: (fault: MockFaultState) => BackendError | null,
) => (
  fn: (...args: TArgs) => Promise<Result<TVal, BackendError>>,
) => (...args: TArgs) => Promise<Result<TVal, BackendError>>

export interface MockHardwareOptions {
  readonly getFault?: () => MockFaultState
  readonly withFault?: WithMockFaultFn
  readonly printDelayMs?: number
  readonly enableWebcam?: boolean
  readonly onExitDesktop?: () => Promise<Result<void, BackendError>>
}

const defaultWithMockFault: WithMockFaultFn =
  (getFault) =>
  (checkFault) =>
  (fn) =>
  async (...args) => {
    const faultError = checkFault(getFault())
    if (faultError !== null) {
      return err(faultError)
    }
    return fn(...args)
  }

function sleep(ms: number): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve()
  }
  return new Promise((resolve) => {
    globalThis.setTimeout(resolve, ms)
  })
}

function todayDatePrefix(): string {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function defaultOperatorInstruction(
  level: DiagnosticLevel,
  source: string,
  message: string,
): string | null {
  if (level === 'info') {
    return null
  }
  const lower = message.toLowerCase()
  if (source.includes('camera') || source.includes('test-shot') || lower.includes('5513')) {
    return 'Sprawdź czy aparat Canon nie wszedł w uśpienie, czy klapka dummy battery jest domknięta oraz kabel Mini-USB. Po poprawie zaznacz ptaszkiem jako wykonane.'
  }
  if (source.includes('printer') || source.includes('test-print') || lower.includes('ds-rx1')) {
    return 'Sprawdź zasilanie drukarki DNP DS-RX1HS, kabel USB, rolkę papieru i domknięcie pokrywy. Po sprawdzeniu zaznacz ptaszkiem jako wykonane.'
  }
  return 'Zweryfikuj przyczynę i zaznacz ptaszkiem po rozwiązaniu problemu.'
}

interface MutableDiagnosticEntry {
  readonly id: string
  readonly timestampMs: number
  readonly level: DiagnosticLevel
  readonly source: string
  readonly message: string
  readonly instruction: string | null
  resolved: boolean
  resolvedAtMs: number | null
}

class MockDiagnosticBuffer {
  private readonly entries: MutableDiagnosticEntry[] = []
  private seq = 0

  public push(level: DiagnosticLevel, source: string, message: string): DiagnosticEntry {
    this.seq += 1
    const entry: MutableDiagnosticEntry = {
      id: `mock-diag-${Date.now()}-${this.seq}`,
      timestampMs: Date.now(),
      level,
      source,
      message,
      instruction: defaultOperatorInstruction(level, source, message),
      resolved: level === 'info',
      resolvedAtMs: null,
    }
    if (this.entries.length >= MAX_DIAGNOSTIC_ENTRIES) {
      this.entries.shift()
    }
    this.entries.push(entry)
    return { ...entry }
  }

  public resolve(id: string): boolean {
    const found = this.entries.find((item) => item.id === id)
    if (!found) {
      return false
    }
    found.resolved = true
    found.resolvedAtMs = Date.now()
    return true
  }

  public clearAlert(): void {
    const now = Date.now()
    for (const entry of this.entries) {
      if (!entry.resolved) {
        entry.resolved = true
        entry.resolvedAtMs = now
      }
    }
  }

  public snapshot(): DiagnosticEntry[] {
    const reversed = [...this.entries].reverse()
    const active = reversed.filter((entry) => !entry.resolved).map((entry) => ({ ...entry }))
    const archived = reversed.filter((entry) => entry.resolved).map((entry) => ({ ...entry }))
    return [...active, ...archived]
  }
}

/**
 * Generates a valid minimal JFIF JPEG buffer (`FF D8 FF E0 ... FF D9`) for headless/Node
 * environments where HTMLCanvasElement 2D context is unavailable.
 */
function buildMinimalSyntheticJpeg(tag: string): ArrayBuffer {
  const encoder = new TextEncoder()
  const commentBytes = encoder.encode(tag)
  const commentLen = commentBytes.length + 2
  const header = new Uint8Array([
    0xff, 0xd8, // SOI
    0xff, 0xe0, 0x00, 0x10, // APP0 JFIF
    0x4a, 0x46, 0x49, 0x46, 0x00,
    0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
    0xff, 0xfe, (commentLen >> 8) & 0xff, commentLen & 0xff, // COM marker
  ])
  const footer = new Uint8Array([0xff, 0xd9]) // EOI
  const combined = new Uint8Array(header.length + commentBytes.length + footer.length)
  combined.set(header, 0)
  combined.set(commentBytes, header.length)
  combined.set(footer, header.length + commentBytes.length)
  return combined.buffer
}

function dataUrlToArrayBuffer(dataUrl: string): ArrayBuffer {
  const commaIdx = dataUrl.indexOf(',')
  const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl
  const binary = globalThis.atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes.buffer
}

async function canvasToJpegBuffer(
  canvas: HTMLCanvasElement,
  quality: number,
  fallbackTag: string,
): Promise<ArrayBuffer> {
  if (typeof canvas.toBlob === 'function') {
    const blob = await new Promise<Blob | null>((resolve) => {
      try {
        canvas.toBlob((result) => resolve(result), 'image/jpeg', quality)
      } catch {
        resolve(null)
      }
    })
    if (blob && blob.size > 2) {
      return blob.arrayBuffer()
    }
  }
  try {
    const dataUrl = canvas.toDataURL('image/jpeg', quality)
    if (dataUrl.startsWith('data:image/jpeg')) {
      return dataUrlToArrayBuffer(dataUrl)
    }
  } catch {
    // Fallback below in non-canvas environments.
  }
  return buildMinimalSyntheticJpeg(fallbackTag)
}

function drawSyntheticStudioFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  frameNumber: number,
  shotLabel: string,
): void {
  // Midnight Navy studio backdrop
  const bg = ctx.createLinearGradient(0, 0, width, height)
  bg.addColorStop(0, '#090F1E')
  bg.addColorStop(0.5, '#14223E')
  bg.addColorStop(1, '#0B1325')
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, width, height)

  // Soft warm key-light radial glow behind subject
  const glow = ctx.createRadialGradient(
    width * 0.5,
    height * 0.44,
    width * 0.04,
    width * 0.5,
    height * 0.48,
    width * 0.42,
  )
  glow.addColorStop(0, 'rgba(212, 175, 55, 0.24)')
  glow.addColorStop(0.6, 'rgba(212, 175, 55, 0.06)')
  glow.addColorStop(1, 'rgba(9, 15, 30, 0)')
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, width, height)

  // Subtle rule-of-thirds studio guide lines
  ctx.strokeStyle = 'rgba(212, 175, 55, 0.14)'
  ctx.lineWidth = Math.max(1, Math.round(width / 960))
  for (const ratio of [1 / 3, 2 / 3]) {
    ctx.beginPath()
    ctx.moveTo(width * ratio, 0)
    ctx.lineTo(width * ratio, height)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(0, height * ratio)
    ctx.lineTo(width, height * ratio)
    ctx.stroke()
  }

  // Stylized studio portrait silhouette (head + shoulders with gold rim accent)
  const cx = width * 0.5
  const headY = height * 0.38
  const headR = height * 0.115
  ctx.save()
  ctx.fillStyle = 'rgba(248, 250, 252, 0.14)'
  ctx.strokeStyle = 'rgba(212, 175, 55, 0.55)'
  ctx.lineWidth = Math.max(2, Math.round(width / 420))

  ctx.beginPath()
  ctx.arc(cx, headY, headR, 0, Math.PI * 2)
  ctx.fill()
  ctx.stroke()

  ctx.beginPath()
  ctx.ellipse(cx, height * 0.72, width * 0.19, height * 0.23, 0, Math.PI, 0, false)
  ctx.closePath()
  ctx.fill()
  ctx.stroke()
  ctx.restore()

  // Gold viewfinder corner brackets
  const pad = Math.round(width * 0.055)
  const arm = Math.round(width * 0.05)
  ctx.strokeStyle = '#D4AF37'
  ctx.lineWidth = Math.max(3, Math.round(width / 320))
  const corners: readonly (readonly [number, number, number, number])[] = [
    [pad, pad, 1, 1],
    [width - pad, pad, -1, 1],
    [pad, height - pad, 1, -1],
    [width - pad, height - pad, -1, -1],
  ]
  for (const [x, y, dx, dy] of corners) {
    ctx.beginPath()
    ctx.moveTo(x + dx * arm, y)
    ctx.lineTo(x, y)
    ctx.lineTo(x, y + dy * arm)
    ctx.stroke()
  }

  // Animated sweep dot for live frame visual confirmation
  const phase = (frameNumber % 60) / 60
  const dotX = pad + arm + phase * (width - 2 * (pad + arm))
  ctx.fillStyle = 'rgba(212, 175, 55, 0.85)'
  ctx.beginPath()
  ctx.arc(dotX, pad, Math.max(4, Math.round(width / 220)), 0, Math.PI * 2)
  ctx.fill()

  // Top & bottom crisp labels
  const now = new Date()
  const timeText = now.toTimeString().slice(0, 8)
  const msText = String(now.getMilliseconds()).padStart(3, '0')

  ctx.fillStyle = '#F8FAFC'
  ctx.textAlign = 'center'
  ctx.font = `600 ${Math.round(width * 0.025)}px system-ui, sans-serif`
  ctx.fillText('TRYB MOCK · SYMULACJA KAMERY', cx, pad + Math.round(height * 0.055))

  ctx.fillStyle = '#D4AF37'
  ctx.font = `500 ${Math.round(width * 0.019)}px monospace`
  ctx.fillText(
    `${shotLabel} · ${width}×${height} · ${timeText}.${msText} · #${frameNumber}`,
    cx,
    height - pad - Math.round(height * 0.02),
  )
}

function drawWebcamCover(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  width: number,
  height: number,
): void {
  const vw = video.videoWidth
  const vh = video.videoHeight
  const srcRatio = vw / vh
  const dstRatio = width / height
  let sx = 0
  let sy = 0
  let sw = vw
  let sh = vh

  if (srcRatio > dstRatio) {
    sw = vh * dstRatio
    sx = (vw - sw) / 2
  } else if (srcRatio < dstRatio) {
    sh = vw / dstRatio
    sy = (vh - sh) / 2
  }

  ctx.drawImage(video, sx, sy, sw, sh, 0, 0, width, height)
}

function createMockCameraStream(enableWebcam: boolean) {
  let mediaStream: MediaStream | null = null
  let videoEl: HTMLVideoElement | null = null
  let webcamAttempted = false
  let frameCounter = 0

  async function ensureWebcamIfAvailable(): Promise<void> {
    if (!enableWebcam || webcamAttempted) {
      return
    }
    webcamAttempted = true
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function' ||
      typeof document === 'undefined'
    ) {
      return
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1920 }, height: { ideal: 1080 } },
        audio: false,
      })
      const video = document.createElement('video')
      video.muted = true
      video.playsInline = true
      video.srcObject = stream

      await new Promise<void>((resolve) => {
        let settled = false
        const done = (): void => {
          if (!settled) {
            settled = true
            resolve()
          }
        }
        const timer = globalThis.setTimeout(done, 1500)
        video.onloadedmetadata = () => {
          globalThis.clearTimeout(timer)
          void video.play().finally(done)
        }
        video.onerror = () => {
          globalThis.clearTimeout(timer)
          done()
        }
      })

      if (video.videoWidth > 0 && video.videoHeight > 0) {
        mediaStream = stream
        videoEl = video
      } else {
        for (const track of stream.getTracks()) {
          track.stop()
        }
      }
    } catch {
      // Headless / denied / no webcam: stay cleanly on synthetic Canvas generator.
    }
  }

  function releaseWebcam(): void {
    if (mediaStream) {
      for (const track of mediaStream.getTracks()) {
        track.stop()
      }
      mediaStream = null
    }
    if (videoEl) {
      videoEl.srcObject = null
      videoEl = null
    }
    webcamAttempted = false
  }

  async function renderFrameJpeg(
    width: number,
    height: number,
    quality: number,
    shotLabel: string,
  ): Promise<ArrayBuffer> {
    frameCounter += 1
    const tag = `MOCK-FRAME-${shotLabel}-${width}x${height}-${frameCounter}-${Date.now()}`

    if (typeof document === 'undefined') {
      return buildMinimalSyntheticJpeg(tag)
    }

    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      return buildMinimalSyntheticJpeg(tag)
    }

    if (videoEl && videoEl.readyState >= 2 && videoEl.videoWidth > 0) {
      drawWebcamCover(ctx, videoEl, width, height)
    } else {
      drawSyntheticStudioFrame(ctx, width, height, frameCounter, shotLabel)
    }

    return canvasToJpegBuffer(canvas, quality, tag)
  }

  return {
    ensureWebcamIfAvailable,
    releaseWebcam,
    renderFrameJpeg,
  }
}

function cameraFaultToError(fault: MockFaultState['cameraFault']): BackendError | null {
  switch (fault) {
    case 'sidecar_unreachable':
      return {
        kind: 'camera_unreachable',
        message: 'Sidecar aparatu Canon WPD (:5513) jest nieosiągalny (symulacja)',
      }
    case 'canon_disconnected':
      return {
        kind: 'camera_request_failed',
        message: 'Aparat Canon EOS 1300D jest odłączony lub uśpiony (symulacja)',
      }
    default:
      return null
  }
}

function printerFaultToStatus(
  queueName: string,
  fault: PrinterFault,
  remainingPrints: number,
): DirectPrinterStatus {
  switch (fault) {
    case 'queue_not_found':
      return {
        queueName,
        found: false,
        ready: false,
        isOffline: false,
        isInError: false,
        isOutOfPaper: false,
        isOutOfRibbon: false,
        isPaperJammed: false,
        isDoorOpened: false,
        jobs: 0,
        mediaRemaining: null,
        mediaCapacity: null,
        mediaType: null,
        firmwareVersion: null,
        printerStatusCode: null,
        printerStatusLabel: null,
        detail: `Nie znaleziono kolejki drukarki "${queueName}" w systemie Windows (symulacja)`,
      }
    case 'offline':
      return {
        queueName,
        found: true,
        ready: false,
        isOffline: true,
        isInError: false,
        isOutOfPaper: false,
        isOutOfRibbon: false,
        isPaperJammed: false,
        isDoorOpened: false,
        jobs: 0,
        mediaRemaining: null,
        mediaCapacity: null,
        mediaType: null,
        firmwareVersion: null,
        printerStatusCode: null,
        printerStatusLabel: null,
        detail: `Drukarka ${queueName} jest offline — sprawdź zasilanie i kabel USB001 (symulacja)`,
      }
    case 'out_of_paper':
      return {
        queueName,
        found: true,
        ready: false,
        isOffline: false,
        isInError: true,
        isOutOfPaper: true,
        isOutOfRibbon: true,
        isPaperJammed: false,
        isDoorOpened: false,
        jobs: 0,
        mediaRemaining: 0,
        mediaCapacity: 700,
        mediaType: '10×15 cm (4×6)',
        firmwareVersion: 'DS-RX1 02.21',
        printerStatusCode: '01000',
        printerStatusLabel: 'Brak papieru',
        detail: 'Brak papieru lub folii w drukarce DNP DS-RX1HS (symulacja)',
      }
    case 'paper_jam':
      return {
        queueName,
        found: true,
        ready: false,
        isOffline: false,
        isInError: true,
        isOutOfPaper: false,
        isOutOfRibbon: false,
        isPaperJammed: true,
        isDoorOpened: false,
        jobs: 1,
        mediaRemaining: remainingPrints,
        mediaCapacity: 700,
        mediaType: '10×15 cm (4×6)',
        firmwareVersion: 'DS-RX1 02.21',
        printerStatusCode: '01040',
        printerStatusLabel: 'Zacięcie papieru',
        detail: 'Zacięcie papieru w drukarce DNP DS-RX1HS (symulacja)',
      }
    case 'door_open':
      return {
        queueName,
        found: true,
        ready: false,
        isOffline: false,
        isInError: true,
        isOutOfPaper: false,
        isOutOfRibbon: false,
        isPaperJammed: false,
        isDoorOpened: true,
        jobs: 0,
        mediaRemaining: remainingPrints,
        mediaCapacity: 700,
        mediaType: '10×15 cm (4×6)',
        firmwareVersion: 'DS-RX1 02.21',
        printerStatusCode: '01020',
        printerStatusLabel: 'Otwarta pokrywa',
        detail: 'Otwarta pokrywa drukarki DNP DS-RX1HS (symulacja)',
      }
    default:
      return {
        queueName,
        found: true,
        ready: true,
        isOffline: false,
        isInError: false,
        isOutOfPaper: false,
        isOutOfRibbon: false,
        isPaperJammed: false,
        isDoorOpened: false,
        jobs: 0,
        mediaRemaining: remainingPrints,
        mediaCapacity: 700,
        mediaType: '10×15 cm (4×6)',
        firmwareVersion: 'DS-RX1 02.21',
        printerStatusCode: '00000',
        printerStatusLabel: 'Gotowa',
        detail: `DNP DS-RX1HS (USB001) · Gotowa · ${remainingPrints} / 700 szt. (TRYB MOCK)`,
      }
  }
}

function printerFaultToSubmitError(queueName: string, fault: PrinterFault): BackendError | null {
  switch (fault) {
    case 'none':
      return null
    case 'queue_not_found':
      return {
        kind: 'printer_io',
        message: `Kolejka drukarki "${queueName}" nie istnieje w systemie Windows (symulacja)`,
      }
    case 'offline':
      return {
        kind: 'printer_io',
        message: `Drukarka ${queueName} jest offline — sprawdź zasilanie i kabel USB001 (symulacja)`,
      }
    case 'out_of_paper':
      return {
        kind: 'printer_io',
        message: 'Drukarka DNP DS-RX1HS zgłasza brak papieru / folii (symulacja)',
      }
    case 'paper_jam':
      return {
        kind: 'printer_io',
        message: 'Zacięcie papieru w drukarce DNP DS-RX1HS — druk przerwany (symulacja)',
      }
    case 'door_open':
      return {
        kind: 'printer_io',
        message: 'Otwarta pokrywa drukarki DNP DS-RX1HS — zamknij pokrywę i ponów druk (symulacja)',
      }
    case 'print_io_error':
      return {
        kind: 'printer_io',
        message: 'Błąd zapisu zadania druku do sterownika Win32 DS-RX1 (symulacja I/O)',
      }
  }
}

function normalizeJpegDataUrl(rawBase64: string): string {
  const trimmed = rawBase64.trim()
  if (trimmed.startsWith('data:image/')) {
    return trimmed
  }
  return `data:image/jpeg;base64,${trimmed}`
}

function generateMockToken(seq: number): string {
  const randomPart = Math.random().toString(16).slice(2, 10)
  return `mock${seq.toString(16).padStart(4, '0')}${randomPart}`
}

function escapeWifiQrField(value: string): string {
  return value.replace(/([\\;,:"])/g, '\\$1')
}

function buildWifiQrPayload(ssid: string, passphrase: string): string {
  return `WIFI:T:WPA;S:${escapeWifiQrField(ssid)};P:${escapeWifiQrField(passphrase)};;`
}

function generateMockHotspotPassphrase(seq: number): string {
  const randomPart = Math.random().toString(36).slice(2, 6).toUpperCase().padEnd(4, 'X')
  return `Magia${String(seq).padStart(2, '0')}${randomPart}`
}

export function createMockHotspotPort(hooks?: {
  readonly onStateChange?: (status: HotspotStatus) => void
  readonly logInfo?: (message: string) => void
}): HotspotPort {
  let state: HotspotStateKind = 'stopped'
  let ssid = 'DIRECT-MM-Fotobudka'
  let passphraseSeq = 1
  let passphrase = generateMockHotspotPassphrase(passphraseSeq)
  let autoStart = false
  let connectedClients = 0
  const expectedIp = '192.168.137.1'

  function snapshot(): HotspotStatus {
    const active = state === 'running'
    return {
      state,
      active,
      ssid,
      passphrase,
      wifiQrPayload: buildWifiQrPayload(ssid, passphrase),
      adapterIp: active ? expectedIp : null,
      expectedIp,
      connectedClients: active ? connectedClients : 0,
      autoStart,
      error: null,
    }
  }

  function emit(): HotspotStatus {
    const current = snapshot()
    hooks?.onStateChange?.(current)
    return current
  }

  return {
    async getStatus(): Promise<Result<HotspotStatus, BackendError>> {
      return ok(snapshot())
    },

    async start(): Promise<Result<HotspotStatus, BackendError>> {
      state = 'running'
      connectedClients = 1
      hooks?.logInfo?.(`Uruchomiono hotspot Wi-Fi "${ssid}" (${expectedIp}) (TRYB MOCK)`)
      return ok(emit())
    },

    async stop(): Promise<Result<HotspotStatus, BackendError>> {
      state = 'stopped'
      connectedClients = 0
      hooks?.logInfo?.(`Zatrzymano hotspot Wi-Fi "${ssid}" (TRYB MOCK)`)
      return ok(emit())
    },

    async updateConfig(req: UpdateHotspotConfigRequest): Promise<Result<HotspotStatus, BackendError>> {
      if (typeof req.ssid === 'string') {
        const trimmed = req.ssid.trim()
        const utf8ByteLength = new TextEncoder().encode(trimmed).length
        if (utf8ByteLength < 1 || utf8ByteLength > 32) {
          return err({
            kind: 'internal',
            message: 'Nazwa sieci SSID hotspota musi mieć od 1 do 32 bajtów UTF-8',
          })
        }
        ssid = trimmed
      }
      if (typeof req.passphrase === 'string') {
        const trimmedPass = req.passphrase.trim()
        if (trimmedPass.length < 8 || trimmedPass.length > 63) {
          return err({
            kind: 'internal',
            message: 'Hasło WPA2 hotspota musi mieć od 8 do 63 znaków',
          })
        }
        passphrase = trimmedPass
      }
      if (typeof req.autoStart === 'boolean') {
        autoStart = req.autoStart
      }
      return ok(emit())
    },

    async regeneratePassphrase(): Promise<Result<HotspotStatus, BackendError>> {
      passphraseSeq += 1
      passphrase = generateMockHotspotPassphrase(passphraseSeq)
      hooks?.logInfo?.(`Wygenerowano nowe hasło WPA2 dla hotspota "${ssid}" (TRYB MOCK)`)
      return ok(emit())
    },
  }
}

export function createMockHardwarePorts(options: MockHardwareOptions = {}): HardwarePorts {
  const getFault = options.getFault ?? getMockFaultState
  const withFault = options.withFault ?? defaultWithMockFault
  const printDelayMs = options.printDelayMs ?? DEFAULT_MOCK_PRINT_DELAY_MS
  const enableWebcam = options.enableWebcam ?? true

  const guardFault = withFault(getFault)
  const diagnostics = new MockDiagnosticBuffer()
  diagnostics.push(
    'info',
    'boot',
    'Uruchomiono w trybie symulacji sprzętu (VITE_MOCK_HARDWARE=true): Canon WPD :5513 + DNP DS-RX1 + Pilot :3000.',
  )

  const stream = createMockCameraStream(enableWebcam)
  let shotSeq = 0
  let lastCapturedFilename: string | null = null
  let _afMode: CameraAfMode = DEFAULT_AF_MODE
  let _mockTv: CameraTvOption = '1/80'
  let _mockTvUs = 12500
  let _mockIso: number | null = null
  let _mockEv: CameraEvOption = '0'
  const capturedFrames = new Map<string, ArrayBuffer>()
  const mockRawArchive: {
    readonly filename: string
    bytes: ArrayBuffer | null
    readonly label: string
  }[] = [
    { filename: 'RAW_0001_MOCK.JPG', bytes: null, label: 'PAMIĄTKA WESELNA #1' },
    { filename: 'RAW_0002_MOCK.JPG', bytes: null, label: 'PAMIĄTKA WESELNA #2' },
  ]

  let queueName = 'DS-RX1'
  let mockRemainingPrints = 646
  let folder4x6 = DEFAULT_HFP_4X6_DIR
  let folder2x6 = DEFAULT_HFP_2X6_DIR
  let archiveEventName = ''
  let autostartEnabled = false
  const mockCustomFrames = new Map<CustomFrameSlot, string>()

  let tokenSeq = 1
  let remoteToken = generateMockToken(tokenSeq)
  let hotspotAdapterIp: string | null = null
  const triggerListeners = new Set<(payload: RemoteTriggerPayload) => void>()
  const actionListeners = new Set<(payload: RemoteOperatorAction) => void>()

  const hotspot = createMockHotspotPort({
    onStateChange(status): void {
      hotspotAdapterIp = status.active ? status.adapterIp : null
    },
    logInfo(message): void {
      diagnostics.push('info', 'hotspot', message)
    },
  })

  registerMockRemoteEmitters({
    emitTrigger(payload: RemoteTriggerPayload): void {
      for (const listener of triggerListeners) {
        listener(payload)
      }
    },
    emitAction(payload: RemoteOperatorAction): void {
      for (const listener of actionListeners) {
        listener(payload)
      }
    },
  })

  function buildArchivePaths(): ArchivePaths {
    const trimmed = archiveEventName.trim()
    const folderLabel = trimmed.length > 0 ? `${todayDatePrefix()} ${trimmed}` : todayDatePrefix()
    const eventDir = `${MOCK_ARCHIVE_ROOT}\\${folderLabel}`
    return {
      rootDir: MOCK_ARCHIVE_ROOT,
      eventDir,
      rawDir: `${eventDir}\\RAW`,
      printsDir: `${eventDir}\\Wydruki`,
      eventName: trimmed,
    }
  }

  function buildRemoteInfo(): RemoteServerInfo {
    const { remoteFault } = getFault()
    const httpsHostname = 'fotobudka.local'
    const httpsPort = 3443

    if (remoteFault === 'port_busy') {
      return {
        active: false,
        lanAvailable: true,
        port: 3000,
        url: '',
        operatorUrl: '',
        token: remoteToken,
        error: 'Port TCP 3000 jest zajęty przez inną aplikację (symulacja)',
        httpsActive: false,
        httpsPort,
        httpsHostname,
        httpsUrl: '',
        httpsOperatorUrl: '',
        httpsIpOperatorUrl: '',
        caSetupUrl: '',
        caCertUrl: '',
        mdnsActive: false,
        httpsError: 'Port TCP 3443 jest zajęty lub niedostępny (symulacja)',
      }
    }

    if (remoteFault === 'no_lan' && hotspotAdapterIp === null) {
      return {
        active: true,
        lanAvailable: false,
        port: 3000,
        url: 'http://127.0.0.1:3000',
        operatorUrl: `http://127.0.0.1:3000/?token=${remoteToken}`,
        token: remoteToken,
        error: 'Brak aktywnej sieci Wi-Fi / LAN — pilot dostępny tylko lokalnie (symulacja)',
        httpsActive: true,
        httpsPort,
        httpsHostname,
        httpsUrl: `https://${httpsHostname}:${httpsPort}`,
        httpsOperatorUrl: `https://${httpsHostname}:${httpsPort}/?token=${remoteToken}`,
        httpsIpOperatorUrl: `https://127.0.0.1:${httpsPort}/?token=${remoteToken}`,
        caSetupUrl: 'http://127.0.0.1:3000/setup',
        caCertUrl: 'http://127.0.0.1:3000/ca.crt',
        mdnsActive: false,
        httpsError: null,
      }
    }

    const activeIp = hotspotAdapterIp ?? '192.168.1.50'
    return {
      active: true,
      lanAvailable: true,
      port: 3000,
      url: `http://${activeIp}:3000`,
      operatorUrl: `http://${activeIp}:3000/?token=${remoteToken}`,
      token: remoteToken,
      error: null,
      httpsActive: true,
      httpsPort,
      httpsHostname,
      httpsUrl: `https://${httpsHostname}:${httpsPort}`,
      httpsOperatorUrl: `https://${httpsHostname}:${httpsPort}/?token=${remoteToken}`,
      httpsIpOperatorUrl: `https://${activeIp}:${httpsPort}/?token=${remoteToken}`,
      caSetupUrl: `http://${activeIp}:3000/setup`,
      caCertUrl: `http://${activeIp}:3000/ca.crt`,
      mdnsActive: true,
      httpsError: null,
    }
  }

  const health: HealthPort = {
    async checkBackendHealth(): Promise<Result<BackendHealth, BackendError>> {
      return ok({ status: 'ready', appVersion: '0.1.0-mock' })
    },
  }

  const camera: CameraPort = {
    async checkStatus(): Promise<Result<CameraStatus, BackendError>> {
      const fault = getFault().cameraFault
      if (fault === 'sidecar_unreachable' || fault === 'canon_disconnected') {
        return ok({
          connected: false,
          baseUrl: MOCK_CAMERA_BASE_URL,
          lastCaptured: null,
          warnings: [],
        })
      }
      if (fault === 'basic_zone_slow_shutter') {
        return ok({
          connected: true,
          baseUrl: MOCK_CAMERA_BASE_URL,
          lastCaptured: lastCapturedFilename,
          model: 'Canon EOS 1300D (Mock)',
          battery: '85%',
          aeMode: 'Flash Off',
          isBasicZone: true,
          shutterSpeed: '1/15',
          shutterSpeedUs: 66667,
          shutterSource: 'exif',
          aperture: 'f/5.0',
          iso: 3200,
          lensManualFocus: false,
          afMode: _afMode,
          effectiveAfSystem: _afMode,
          afApplyError: null,
          lastAfInFocus: true,
          lastAfElapsedMs: 360,
          warnings: [
            {
              code: 'basic_zone_dial',
              severity: 'warn',
              message:
                'Pokrętło aparatu jest w trybie automatycznym (Flash Off) — aparat może sam wydłużyć czas migawki.',
              action:
                'Przekręć górne pokrętło trybów na Canon EOS 1300D na Tv (1/80 s, ISO Auto, High ISO NR: Standard) przy stałym świetle LED.',
            },
            {
              code: 'slow_shutter',
              severity: 'error',
              message: 'Zbyt długi czas migawki (1/15 s) — zdjęcia gości przy stałym świetle LED będą poruszone.',
              action:
                'Skróć czas migawki do 1/80 s (min. 1/60 s) w trybie Tv z ISO Auto przy stałym świetle LED.',
            },
          ],
        })
      }
      if (fault === 'af_mode_rejected') {
        const rejectMsg =
          'Aparat Canon EOS 1300D odrzucił zmianę trybu AF po USB 0xD1BA (symulacja)'
        return ok({
          connected: true,
          baseUrl: MOCK_CAMERA_BASE_URL,
          lastCaptured: lastCapturedFilename,
          model: 'Canon EOS 1300D (Mock)',
          battery: '85%',
          aeMode: 'M',
          isBasicZone: false,
          shutterSpeed: '1/160',
          shutterSpeedUs: 6250,
          shutterSource: 'ptp',
          aperture: 'f/5.6',
          iso: 400,
          lensManualFocus: false,
          afMode: _afMode,
          effectiveAfSystem: 'quick',
          afApplyError: rejectMsg,
          lastAfInFocus: false,
          lastAfElapsedMs: null,
          warnings: [
            {
              code: 'af_mode_rejected',
              severity: 'error',
              message: 'Aparat odrzucił ustawienie trybu autofokusu po USB (0xD1BA).',
              action:
                'Upewnij się, że pokrętło jest na M/Av oraz przełącznik na obiektywie jest ustawiony na AF.',
            },
          ],
        })
      }
      return ok({
        connected: true,
        baseUrl: MOCK_CAMERA_BASE_URL,
        lastCaptured: lastCapturedFilename,
        model: 'Canon EOS 1300D (Mock)',
        battery: '85%',
        aeMode: 'Tv',
        isBasicZone: false,
        shutterSpeed: _mockTv,
        shutterSpeedUs: _mockTvUs,
        shutterSource: 'ptp',
        aperture: 'f/4.0',
        iso: _mockIso,
        exposureCompensation: _mockEv,
        lensManualFocus: false,
        afMode: _afMode,
        effectiveAfSystem: _afMode,
        afApplyError: null,
        lastAfInFocus: fault !== 'af_failed',
        lastAfElapsedMs: fault === 'af_failed' ? 1500 : 340,
        warnings: [],
      })
    },

    startLiveView: guardFault((fault) => {
      const baseErr = cameraFaultToError(fault.cameraFault)
      if (baseErr) return baseErr
      if (fault.cameraFault === 'liveview_unavailable') {
        return {
          kind: 'camera_request_failed',
          message: 'Podgląd Live View aparatu Canon jest niedostępny (symulacja)',
        }
      }
      return null
    })(async () => {
      await stream.ensureWebcamIfAvailable()
      return ok(undefined)
    }),

    fetchLiveViewFrame: guardFault((fault) => {
      const baseErr = cameraFaultToError(fault.cameraFault)
      if (baseErr) return baseErr
      if (fault.cameraFault === 'liveview_unavailable') {
        return {
          kind: 'camera_request_failed',
          message: 'Podgląd Live View aparatu Canon nie zwraca klatek (symulacja)',
        }
      }
      if (fault.cameraFault === 'non_jpeg_payload') {
        return {
          kind: 'camera_request_failed',
          message: 'Sidecar aparatu zwrócił niepoprawny payload Live View (brak nagłówka JPEG FF D8)',
        }
      }
      return null
    })(async () => {
      const buf = await stream.renderFrameJpeg(960, 640, 0.82, 'LIVE VIEW')
      return ok(buf)
    }),

    stopLiveView: guardFault((fault) => cameraFaultToError(fault.cameraFault))(async () => {
      stream.releaseWebcam()
      return ok(undefined)
    }),

    capture: async (useAutofocus = false): Promise<Result<string, BackendError>> => {
      const fault = getFault().cameraFault
      const baseErr = cameraFaultToError(fault)
      if (baseErr) {
        diagnostics.push('error', 'camera', baseErr.message)
        return err(baseErr)
      }
      if (fault === 'capture_timeout') {
        const timeoutErr: BackendError = {
          kind: 'camera_request_failed',
          message: 'Przekroczono limit czasu wyzwolenia migawki aparatu Canon (symulacja timeout)',
        }
        diagnostics.push('error', 'camera', timeoutErr.message)
        return err(timeoutErr)
      }
      if (fault === 'af_failed' && useAutofocus) {
        const afErr: BackendError = {
          kind: 'camera_request_failed',
          message: 'Autofokus aparatu Canon nie ustawił ostrości przed strzałem (symulacja AF)',
        }
        diagnostics.push('warn', 'camera-af', afErr.message)
        return err(afErr)
      }

      await stream.ensureWebcamIfAvailable()
      shotSeq += 1
      const filename = `MOCK_${String(shotSeq).padStart(4, '0')}.JPG`
      const buffer = await stream.renderFrameJpeg(1920, 1280, 0.92, `UJĘCIE ${shotSeq}`)
      capturedFrames.set(filename, buffer)
      if (capturedFrames.size > 10) {
        const oldestKey = capturedFrames.keys().next().value
        if (oldestKey !== undefined) {
          capturedFrames.delete(oldestKey)
        }
      }
      mockRawArchive.push({
        filename,
        bytes: buffer.slice(0),
        label: `UJĘCIE ${shotSeq}`,
      })
      if (mockRawArchive.length > 40) {
        mockRawArchive.shift()
      }
      lastCapturedFilename = filename
      return ok(filename)
    },

    autofocus: guardFault((fault) => {
      const baseErr = cameraFaultToError(fault.cameraFault)
      if (baseErr) return baseErr
      if (fault.cameraFault === 'af_failed') {
        return {
          kind: 'camera_request_failed',
          message: 'Autofokus aparatu Canon nie ustawił ostrości (symulacja AF)',
        }
      }
      return null
    })(async () => ok(undefined)),

    setAfMode: guardFault((fault) => {
      const baseErr = cameraFaultToError(fault.cameraFault)
      if (baseErr) return baseErr
      if (fault.cameraFault === 'af_mode_rejected') {
        return {
          kind: 'camera_request_failed',
          message:
            'Aparat Canon EOS 1300D odrzucił zmianę trybu AF po USB 0xD1BA (symulacja)',
        }
      }
      return null
    })(async (mode: CameraAfMode) => {
      _afMode = mode
      return ok(_afMode)
    }),

    setTv: guardFault((fault) => {
      const baseErr = cameraFaultToError(fault.cameraFault)
      if (baseErr) return baseErr
      if (fault.cameraFault === 'basic_zone_slow_shutter') {
        return {
          kind: 'camera_request_failed',
          message: 'Pokrętło Canona stoi w trybie Auto/Flash Off — przekręć je na Tv lub M.',
        }
      }
      return null
    })(async (tv: CameraTvOption) => {
      _mockTv = tv
      const usMap: Record<CameraTvOption, number> = {
        '1/40': 25000,
        '1/50': 20000,
        '1/60': 16667,
        '1/80': 12500,
        '1/100': 10000,
        '1/125': 8000,
        '1/160': 6250,
        '1/200': 5000,
      }
      _mockTvUs = usMap[tv]
      return ok(_mockTv)
    }),

    setIso: guardFault((fault) => {
      const baseErr = cameraFaultToError(fault.cameraFault)
      if (baseErr) return baseErr
      if (fault.cameraFault === 'basic_zone_slow_shutter') {
        return {
          kind: 'camera_request_failed',
          message: 'Pokrętło Canona stoi w trybie Auto/Flash Off — przekręć je na Tv lub M.',
        }
      }
      return null
    })(async (iso: CameraIsoOption) => {
      _mockIso = iso === 'auto' ? null : Number(iso)
      return ok(iso)
    }),

    setEv: guardFault((fault) => {
      const baseErr = cameraFaultToError(fault.cameraFault)
      if (baseErr) return baseErr
      if (fault.cameraFault === 'basic_zone_slow_shutter') {
        return {
          kind: 'camera_request_failed',
          message: 'Pokrętło Canona stoi w trybie Auto/Flash Off — przekręć je na P, Tv lub Av.',
        }
      }
      return null
    })(async (ev: CameraEvOption) => {
      _mockEv = ev
      return ok(_mockEv)
    }),

    getLastCaptured: guardFault((fault) => cameraFaultToError(fault.cameraFault))(async () =>
      ok(lastCapturedFilename ?? '-'),
    ),

    fetchPreviewImage: guardFault((fault) => {
      const baseErr = cameraFaultToError(fault.cameraFault)
      if (baseErr) return baseErr
      if (fault.cameraFault === 'non_jpeg_payload') {
        return {
          kind: 'camera_request_failed',
          message: 'Sidecar aparatu zwrócił uszkodzony podgląd zdjęcia (brak nagłówka JPEG FF D8)',
        }
      }
      return null
    })(async () => {
      if (lastCapturedFilename) {
        const existing = capturedFrames.get(lastCapturedFilename)
        if (existing) {
          return ok(existing.slice(0))
        }
      }
      const buf = await stream.renderFrameJpeg(960, 640, 0.85, 'PODGLĄD')
      return ok(buf)
    }),

    fetchCapturedImage: guardFault((fault) => {
      const baseErr = cameraFaultToError(fault.cameraFault)
      if (baseErr) return baseErr
      if (fault.cameraFault === 'non_jpeg_payload') {
        return {
          kind: 'camera_request_failed',
          message: 'Sidecar aparatu zwrócił uszkodzony plik zdjęcia (brak nagłówka JPEG FF D8)',
        }
      }
      return null
    })(async (filename: string) => {
      if (getFault().archiveFault === 'write_failed') {
        diagnostics.push(
          'error',
          'archive',
          'Nie udało się zapisać zdjęcia RAW w archiwum Zapisy z fotobudki (symulacja błędu zapisu)',
        )
      }
      const existing = capturedFrames.get(filename)
      if (existing) {
        return ok(existing.slice(0))
      }
      const fallback = await stream.renderFrameJpeg(1920, 1280, 0.92, filename || 'MOCK')
      return ok(fallback)
    }),

    minimizeWindows: guardFault((fault) => cameraFaultToError(fault.cameraFault))(async () =>
      ok(undefined),
    ),
  }

  const printer: PrinterPort = {
    getDirectStatus: guardFault((fault) =>
      fault.printerFault === 'print_io_error'
        ? {
            kind: 'printer_io',
            message: `Błąd komunikacji ze spoolerem Windows podczas sprawdzania ${queueName} (symulacja)`,
          }
        : null,
    )(async () => ok(printerFaultToStatus(queueName, getFault().printerFault, mockRemainingPrints))),

    setQueueName: guardFault((fault) =>
      fault.printerFault === 'print_io_error'
        ? {
            kind: 'printer_io',
            message: 'Błąd komunikacji ze spoolerem Windows podczas zmiany kolejki (symulacja)',
          }
        : null,
    )(async (name: string) => {
      const trimmed = name.trim()
      if (trimmed.length === 0) {
        return err({
          kind: 'printer_invalid_input',
          message: 'Nazwa kolejki drukarki nie może być pusta',
        })
      }
      queueName = trimmed
      return ok(printerFaultToStatus(queueName, getFault().printerFault, mockRemainingPrints))
    }),

    submitSheet: async (
      request: SubmitPrintSheetRequest,
    ): Promise<Result<PrintJobResult, BackendError>> => {
      if (request.copies < 1 || request.copies > 20 || request.sheetJpegBase64.trim().length === 0) {
        return err({
          kind: 'printer_invalid_input',
          message: 'Nieprawidłowe parametry zadania druku (liczba kopii lub brak danych JPEG)',
        })
      }

      const submitErr = printerFaultToSubmitError(queueName, getFault().printerFault)
      if (submitErr) {
        diagnostics.push('error', 'printer', submitErr.message)
        return err(submitErr)
      }

      if (getFault().archiveFault === 'write_failed') {
        diagnostics.push(
          'error',
          'archive',
          'Nie udało się zapisać arkusza w archiwum Wydruki (symulacja błędu zapisu)',
        )
      }

      await sleep(printDelayMs)
      mockRemainingPrints = Math.max(0, mockRemainingPrints - request.copies)

      const previewDataUrl = normalizeJpegDataUrl(request.sheetJpegBase64)
      recordMockPrintPreview(previewDataUrl)

      const slug = request.layout === 'portrait_4x6' ? '10x15' : '2x_paski_5x15'
      const writtenFiles = Array.from(
        { length: request.copies },
        (_, idx) => `${queueName}::mock_${slug}_${Date.now()}_${idx + 1}.jpg`,
      )
      diagnostics.push(
        'info',
        'printer',
        `Wysłano ${request.copies} kopii (${slug}) bezpośrednio na ${queueName} (TRYB MOCK)`,
      )
      return ok({
        layout: request.layout,
        targetFolder: `Direct:${queueName}`,
        copiesWritten: request.copies,
        writtenFiles,
      })
    },

    submitHfpSheet: async (
      request: SubmitPrintSheetRequest,
    ): Promise<Result<PrintJobResult, BackendError>> => {
      if (getFault().printerFault === 'print_io_error') {
        return err({
          kind: 'printer_io',
          message: 'Nie udało się zapisać pliku do folderu Hot Folder Print (symulacja I/O)',
        })
      }
      await sleep(printDelayMs)
      recordMockPrintPreview(normalizeJpegDataUrl(request.sheetJpegBase64))
      const targetFolder = request.layout === 'portrait_4x6' ? folder4x6 : folder2x6
      const writtenFiles = Array.from(
        { length: request.copies },
        (_, idx) => `${targetFolder}\\mock_${Date.now()}_${idx + 1}.jpg`,
      )
      return ok({
        layout: request.layout,
        targetFolder,
        copiesWritten: request.copies,
        writtenFiles,
      })
    },

    async getHfpFolders(): Promise<Result<HfpFolderStatus, BackendError>> {
      return ok({
        folder4x6,
        folder4x6Ready: true,
        folder2x6,
        folder2x6Ready: true,
      })
    },

    async setHfpFolders(
      next4x6: string,
      next2x6: string,
    ): Promise<Result<HfpFolderStatus, BackendError>> {
      const trimmed4x6 = next4x6.trim()
      const trimmed2x6 = next2x6.trim()
      if (trimmed4x6.length === 0 || trimmed2x6.length === 0) {
        return err({
          kind: 'printer_invalid_folder',
          message: 'Ścieżki folderów DNP Hot Folder Print nie mogą być puste',
        })
      }
      folder4x6 = trimmed4x6
      folder2x6 = trimmed2x6
      return ok({
        folder4x6,
        folder4x6Ready: true,
        folder2x6,
        folder2x6Ready: true,
      })
    },

    getArchivePaths: guardFault((fault) =>
      fault.archiveFault === 'write_failed'
        ? {
            kind: 'printer_io',
            message: 'Nie udało się przygotować folderu Zapisy z fotobudki (symulacja błędu zapisu)',
          }
        : null,
    )(async () => ok(buildArchivePaths())),

    setArchiveEventName: guardFault((fault) =>
      fault.archiveFault === 'write_failed'
        ? {
            kind: 'printer_io',
            message: 'Nie udało się utworzyć folderu imprezy w archiwum (symulacja błędu zapisu)',
          }
        : null,
    )(async (eventName: string) => {
      archiveEventName = eventName
      return ok(buildArchivePaths())
    }),

    async listRawArchivePhotos(): Promise<Result<readonly string[], BackendError>> {
      return ok(mockRawArchive.map((entry) => entry.filename))
    },

    async readRawArchivePhoto(filename: string): Promise<Result<ArrayBuffer, BackendError>> {
      const entry = mockRawArchive.find((item) => item.filename === filename)
      if (!entry) {
        return err({
          kind: 'printer_io',
          message: `Nie znaleziono zdjęcia RAW "${filename}" w archiwum (TRYB MOCK)`,
        })
      }
      if (entry.bytes === null) {
        entry.bytes = await stream.renderFrameJpeg(1920, 1280, 0.9, entry.label)
      }
      return ok(entry.bytes.slice(0))
    },

    async saveFrameTemplate(
      filename: string,
      pngBytes: Uint8Array,
    ): Promise<Result<string, BackendError>> {
      if (getFault().archiveFault === 'write_failed') {
        return err({
          kind: 'printer_io',
          message: 'Nie udało się zapisać szablonu ramki PNG (symulacja błędu zapisu)',
        })
      }
      if (typeof document !== 'undefined' && typeof URL.createObjectURL === 'function') {
        const copy = new Uint8Array(pngBytes.byteLength)
        copy.set(pngBytes)
        const blob = new Blob([copy], { type: 'image/png' })
        const url = URL.createObjectURL(blob)
        try {
          const anchor = document.createElement('a')
          anchor.href = url
          anchor.download = filename
          anchor.style.display = 'none'
          document.body.appendChild(anchor)
          anchor.click()
          document.body.removeChild(anchor)
        } finally {
          globalThis.setTimeout(() => URL.revokeObjectURL(url), 1000)
        }
      }
      return ok(filename)
    },

    async saveCustomFrame(
      slot: CustomFrameSlot,
      pngBase64: string,
    ): Promise<Result<string, BackendError>> {
      if (getFault().archiveFault === 'write_failed') {
        return err({
          kind: 'archive_io',
          message: 'Nie udało się zapisać ramki PNG na dysku (symulacja błędu zapisu)',
        })
      }
      const trimmed = pngBase64.trim()
      if (trimmed.length === 0) {
        return err({
          kind: 'archive_invalid_input',
          message: 'Plik ramki PNG jest pusty',
        })
      }
      mockCustomFrames.set(slot, trimmed)
      return ok(`mock-frames/frame-${slot}.png`)
    },

    async loadCustomFrame(slot: CustomFrameSlot): Promise<Result<string | null, BackendError>> {
      return ok(mockCustomFrames.get(slot) ?? null)
    },

    async deleteCustomFrame(slot: CustomFrameSlot): Promise<Result<void, BackendError>> {
      if (getFault().archiveFault === 'write_failed') {
        return err({
          kind: 'archive_io',
          message: 'Nie udało się usunąć ramki PNG (symulacja błędu zapisu)',
        })
      }
      mockCustomFrames.delete(slot)
      return ok(undefined)
    },
  }

  const orchestrator: OrchestratorPort = {
    async ensureCameraBackend(): Promise<Result<OrchestrationReport, BackendError>> {
      const fault = getFault().cameraFault
      const reachable = fault !== 'sidecar_unreachable' && fault !== 'canon_disconnected'
      const detail = reachable
        ? 'Sidecar aparatu Canon WPD (:5513) jest gotowy (TRYB MOCK)'
        : 'Nie wykryto sprawnego połączenia z aparatem Canon WPD (:5513) (symulacja)'
      diagnostics.push(reachable ? 'info' : 'warn', 'orchestrator', detail)
      return ok({
        dccSettingsPatched: true,
        dccSpawned: true,
        dccReachable: reachable,
        jpegQualityConfigured: true,
        detail,
      })
    },

    async softRestartCamera(): Promise<Result<OrchestrationReport, BackendError>> {
      diagnostics.push(
        'warn',
        'orchestrator',
        'Operator uruchomił miękki restart aparatu (bezokienkowy demon WPD · TRYB MOCK)',
      )
      stream.releaseWebcam()
      if (getFault().cameraFault !== 'none') {
        setMockFaultState({ cameraFault: 'none' })
      }
      const detail = 'Miękki restart aparatu WPD (:5513) zakończony powodzeniem — błędy wyzerowane'
      diagnostics.push('info', 'orchestrator', detail)
      return ok({
        dccSettingsPatched: true,
        dccSpawned: true,
        dccReachable: true,
        jpegQualityConfigured: true,
        detail,
      })
    },

    async getAutostartEnabled(): Promise<Result<boolean, BackendError>> {
      return ok(autostartEnabled)
    },

    async setAutostartEnabled(enabled: boolean): Promise<Result<boolean, BackendError>> {
      autostartEnabled = enabled
      return ok(autostartEnabled)
    },

    async exitToDesktop(): Promise<Result<void, BackendError>> {
      stream.releaseWebcam()
      diagnostics.push('info', 'orchestrator', 'Wywołano wyjście do pulpitu Windows (TRYB MOCK)')
      if (options.onExitDesktop) {
        return options.onExitDesktop()
      }
      return ok(undefined)
    },

    async getDiagnosticLogs(): Promise<Result<DiagnosticEntry[], BackendError>> {
      return ok(diagnostics.snapshot())
    },

    async pushDiagnosticLog(
      level: DiagnosticLevel,
      source: string,
      message: string,
    ): Promise<Result<void, BackendError>> {
      diagnostics.push(level, source, message)
      return ok(undefined)
    },

    async clearDiagnosticAlert(): Promise<Result<void, BackendError>> {
      diagnostics.clearAlert()
      return ok(undefined)
    },

    async resolveDiagnosticEntry(id: string): Promise<Result<boolean, BackendError>> {
      return ok(diagnostics.resolve(id))
    },
  }

  const remote: RemotePort = {
    async getServerInfo(): Promise<Result<RemoteServerInfo, BackendError>> {
      return ok(buildRemoteInfo())
    },

    async regenerateToken(): Promise<Result<RemoteServerInfo, BackendError>> {
      tokenSeq += 1
      remoteToken = generateMockToken(tokenSeq)
      return ok(buildRemoteInfo())
    },

    async setKioskReady(
      _ready: boolean,
      _selectedLayout: PrintLayout,
    ): Promise<Result<RemoteServerInfo, BackendError>> {
      return ok(buildRemoteInfo())
    },

    async syncKioskState(_payload: KioskSyncPayload): Promise<Result<void, BackendError>> {
      return ok(undefined)
    },

    async publishTestShot(_jpegBase64: string, _label: string): Promise<Result<void, BackendError>> {
      return ok(undefined)
    },

    async listenTrigger(handler: (payload: RemoteTriggerPayload) => void): Promise<UnlistenFn> {
      triggerListeners.add(handler)
      return () => {
        triggerListeners.delete(handler)
      }
    },

    async listenOperatorAction(
      handler: (payload: RemoteOperatorAction) => void,
    ): Promise<UnlistenFn> {
      actionListeners.add(handler)
      return () => {
        actionListeners.delete(handler)
      }
    },
  }

  return {
    health,
    camera,
    printer,
    orchestrator,
    remote,
    hotspot,
  }
}
