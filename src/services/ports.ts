import type { Result } from '@/domain/result'
import type {
  CameraAfMode,
  CameraEvOption,
  CameraIsoOption,
  CameraTvOption,
  PrintLayout,
} from '@/domain/types'
import type { BackendError } from '@/services/ipc'

export type UnlistenFn = () => void

export interface BackendHealth {
  readonly status: 'ready'
  readonly appVersion: string
}

export type CameraPreflightSeverity = 'error' | 'warn'

export interface CameraPreflightWarning {
  readonly code: string
  readonly severity: CameraPreflightSeverity
  readonly message: string
  readonly action: string
}

export interface CameraStatus {
  readonly connected: boolean
  readonly baseUrl: string
  readonly lastCaptured: string | null
  readonly model?: string | null
  readonly battery?: string | null
  readonly aeMode?: string | null
  readonly isBasicZone?: boolean | null
  readonly shutterSpeed?: string | null
  readonly shutterSpeedUs?: number | null
  readonly shutterSource?: string | null
  readonly aperture?: string | null
  readonly iso?: number | null
  readonly exposureCompensation?: string | null
  readonly lensManualFocus?: boolean | null
  readonly afMode?: string | null
  readonly effectiveAfSystem?: string | null
  readonly afApplyError?: string | null
  readonly lastAfInFocus?: boolean | null
  readonly lastAfElapsedMs?: number | null
  readonly lastError?: string | null
  readonly warnings?: readonly CameraPreflightWarning[]
}

export type CustomFrameSlot = '4x6' | '2x6'

export interface DirectPrinterStatus {
  readonly queueName: string
  readonly found: boolean
  readonly ready: boolean
  readonly isOffline: boolean
  readonly isInError: boolean
  readonly isOutOfPaper: boolean
  readonly isOutOfRibbon?: boolean
  readonly isPaperJammed: boolean
  readonly isDoorOpened: boolean
  readonly jobs: number
  readonly mediaRemaining?: number | null
  readonly mediaCapacity?: number | null
  readonly mediaType?: string | null
  readonly firmwareVersion?: string | null
  readonly printerStatusCode?: string | null
  readonly printerStatusLabel?: string | null
  readonly detail: string
}

export interface ArchivePaths {
  readonly rootDir: string
  readonly eventDir: string
  readonly rawDir: string
  readonly printsDir: string
  readonly eventName: string
}

export interface HfpFolderStatus {
  readonly folder4x6: string
  readonly folder4x6Ready: boolean
  readonly folder2x6: string
  readonly folder2x6Ready: boolean
}

export interface PrintJobResult {
  readonly layout: PrintLayout
  readonly targetFolder: string
  readonly copiesWritten: number
  readonly writtenFiles: readonly string[]
}

export interface SubmitPrintSheetRequest {
  readonly layout: PrintLayout
  readonly copies: number
  readonly sheetJpegBase64: string
}

export interface OrchestrationReport {
  readonly dccSettingsPatched: boolean
  readonly dccSpawned: boolean
  readonly dccReachable: boolean
  readonly jpegQualityConfigured: boolean
  readonly detail: string
}

export type DiagnosticLevel = 'info' | 'warn' | 'error'

export interface DiagnosticEntry {
  readonly id: string
  readonly timestampMs: number
  readonly level: DiagnosticLevel
  readonly source: string
  readonly message: string
  readonly instruction: string | null
  readonly resolved: boolean
  readonly resolvedAtMs: number | null
}

export interface RemoteServerInfo {
  readonly active: boolean
  readonly lanAvailable: boolean
  readonly port: number
  readonly url: string
  readonly operatorUrl: string
  readonly token: string
  readonly error: string | null
  readonly httpsActive: boolean
  readonly httpsPort: number
  readonly httpsHostname: string
  readonly httpsUrl: string
  readonly httpsOperatorUrl: string
  readonly httpsIpOperatorUrl: string
  readonly caSetupUrl: string
  readonly caCertUrl: string
  readonly mdnsActive: boolean
  readonly httpsError: string | null
}

export type HotspotStateKind = 'stopped' | 'starting' | 'running' | 'error' | 'unsupported'

export interface HotspotStatus {
  readonly state: HotspotStateKind
  readonly active: boolean
  readonly ssid: string
  readonly passphrase: string
  readonly wifiQrPayload: string
  readonly adapterIp: string | null
  readonly expectedIp: string
  readonly connectedClients: number
  readonly autoStart: boolean
  readonly error: string | null
}

export interface UpdateHotspotConfigRequest {
  readonly ssid?: string | null
  readonly passphrase?: string | null
  readonly autoStart?: boolean | null
}

export interface RemoteTriggerPayload {
  readonly layout: PrintLayout
  readonly triggeredAtMs: number
}

export interface RemoteOperatorAction {
  readonly action: string
  readonly layout: PrintLayout | null
  readonly copies: number | null
  readonly deltaMs: number | null
  readonly issuedAtMs: number
}

export interface KioskSyncPayload {
  readonly ready: boolean
  readonly sessionKind: string
  readonly selectedLayout: PrintLayout
  readonly shotIndex: number
  readonly totalShots: number
  readonly copies: number
  readonly countdownDelayMs: number
  readonly cameraConnected: boolean
  readonly printerReady: boolean
  readonly printerDetail: string
  readonly cameraWarning?: string | null
}

export interface HealthPort {
  readonly checkBackendHealth: () => Promise<Result<BackendHealth, BackendError>>
}

export interface CameraPort {
  readonly checkStatus: () => Promise<Result<CameraStatus, BackendError>>
  readonly startLiveView: () => Promise<Result<void, BackendError>>
  readonly fetchLiveViewFrame: () => Promise<Result<ArrayBuffer, BackendError>>
  readonly stopLiveView: () => Promise<Result<void, BackendError>>
  readonly capture: (useAutofocus?: boolean) => Promise<Result<string, BackendError>>
  readonly autofocus: () => Promise<Result<void, BackendError>>
  readonly setAfMode: (mode: CameraAfMode) => Promise<Result<string, BackendError>>
  readonly setTv: (tv: CameraTvOption) => Promise<Result<string, BackendError>>
  readonly setIso: (iso: CameraIsoOption) => Promise<Result<string, BackendError>>
  readonly setEv: (ev: CameraEvOption) => Promise<Result<string, BackendError>>
  readonly getLastCaptured: () => Promise<Result<string, BackendError>>
  readonly fetchPreviewImage: () => Promise<Result<ArrayBuffer, BackendError>>
  readonly fetchCapturedImage: (filename: string) => Promise<Result<ArrayBuffer, BackendError>>
  readonly minimizeWindows: () => Promise<Result<void, BackendError>>
}

export interface PrinterPort {
  readonly getDirectStatus: () => Promise<Result<DirectPrinterStatus, BackendError>>
  readonly setQueueName: (name: string) => Promise<Result<DirectPrinterStatus, BackendError>>
  readonly submitSheet: (
    request: SubmitPrintSheetRequest,
  ) => Promise<Result<PrintJobResult, BackendError>>
  readonly submitHfpSheet: (
    request: SubmitPrintSheetRequest,
  ) => Promise<Result<PrintJobResult, BackendError>>
  readonly getHfpFolders: () => Promise<Result<HfpFolderStatus, BackendError>>
  readonly setHfpFolders: (
    folder4x6: string,
    folder2x6: string,
  ) => Promise<Result<HfpFolderStatus, BackendError>>
  readonly getArchivePaths: () => Promise<Result<ArchivePaths, BackendError>>
  readonly setArchiveEventName: (eventName: string) => Promise<Result<ArchivePaths, BackendError>>
  readonly listRawArchivePhotos: () => Promise<Result<readonly string[], BackendError>>
  readonly readRawArchivePhoto: (filename: string) => Promise<Result<ArrayBuffer, BackendError>>
  readonly saveFrameTemplate: (
    filename: string,
    pngBytes: Uint8Array,
  ) => Promise<Result<string, BackendError>>
  readonly saveCustomFrame: (
    slot: CustomFrameSlot,
    pngBase64: string,
  ) => Promise<Result<string, BackendError>>
  readonly loadCustomFrame: (
    slot: CustomFrameSlot,
  ) => Promise<Result<string | null, BackendError>>
  readonly deleteCustomFrame: (
    slot: CustomFrameSlot,
  ) => Promise<Result<void, BackendError>>
}

export interface OrchestratorPort {
  readonly ensureCameraBackend: () => Promise<Result<OrchestrationReport, BackendError>>
  readonly softRestartCamera: () => Promise<Result<OrchestrationReport, BackendError>>
  readonly getAutostartEnabled: () => Promise<Result<boolean, BackendError>>
  readonly setAutostartEnabled: (enabled: boolean) => Promise<Result<boolean, BackendError>>
  readonly exitToDesktop: () => Promise<Result<void, BackendError>>
  readonly getDiagnosticLogs: () => Promise<Result<DiagnosticEntry[], BackendError>>
  readonly pushDiagnosticLog: (
    level: DiagnosticLevel,
    source: string,
    message: string,
  ) => Promise<Result<void, BackendError>>
  readonly clearDiagnosticAlert: () => Promise<Result<void, BackendError>>
  readonly resolveDiagnosticEntry: (id: string) => Promise<Result<boolean, BackendError>>
}

export interface RemotePort {
  readonly getServerInfo: () => Promise<Result<RemoteServerInfo, BackendError>>
  readonly regenerateToken: () => Promise<Result<RemoteServerInfo, BackendError>>
  readonly setKioskReady: (
    ready: boolean,
    selectedLayout: PrintLayout,
  ) => Promise<Result<RemoteServerInfo, BackendError>>
  readonly syncKioskState: (payload: KioskSyncPayload) => Promise<Result<void, BackendError>>
  readonly publishTestShot: (
    jpegBase64: string,
    label: string,
  ) => Promise<Result<void, BackendError>>
  readonly listenTrigger: (
    handler: (payload: RemoteTriggerPayload) => void,
  ) => Promise<UnlistenFn>
  readonly listenOperatorAction: (
    handler: (payload: RemoteOperatorAction) => void,
  ) => Promise<UnlistenFn>
}

export interface HotspotPort {
  readonly getStatus: () => Promise<Result<HotspotStatus, BackendError>>
  readonly start: () => Promise<Result<HotspotStatus, BackendError>>
  readonly stop: () => Promise<Result<HotspotStatus, BackendError>>
  readonly updateConfig: (
    req: UpdateHotspotConfigRequest,
  ) => Promise<Result<HotspotStatus, BackendError>>
  readonly regeneratePassphrase: () => Promise<Result<HotspotStatus, BackendError>>
}

export interface HardwarePorts {
  readonly health: HealthPort
  readonly camera: CameraPort
  readonly printer: PrinterPort
  readonly orchestrator: OrchestratorPort
  readonly remote: RemotePort
  readonly hotspot: HotspotPort
}
