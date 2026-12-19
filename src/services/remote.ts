import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import type { Result } from '@/domain/result'
import { invokeResult, type BackendError } from '@/services/ipc'
import type { PrintLayout } from '@/services/printer'

export const REMOTE_TRIGGER_EVENT = 'remote-trigger'
export const REMOTE_ACTION_EVENT = 'remote-operator-action'

export interface RemoteServerInfo {
  readonly active: boolean
  readonly lanAvailable: boolean
  readonly port: number
  readonly url: string
  readonly operatorUrl: string
  readonly token: string
  readonly error: string | null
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
}

export function getRemoteServerInfo(): Promise<Result<RemoteServerInfo, BackendError>> {
  return invokeResult<RemoteServerInfo>(
    'remote_server_info',
    undefined,
    'Nie udało się pobrać statusu pilota operatora',
  )
}

export function regenerateRemoteToken(): Promise<Result<RemoteServerInfo, BackendError>> {
  return invokeResult<RemoteServerInfo>(
    'remote_regenerate_token',
    undefined,
    'Nie udało się wygenerować nowego kodu QR pilota',
  )
}

export function setRemoteKioskReady(
  ready: boolean,
  selectedLayout: PrintLayout,
): Promise<Result<RemoteServerInfo, BackendError>> {
  return invokeResult<RemoteServerInfo>(
    'remote_set_kiosk_ready',
    { ready, selectedLayout },
    'Nie udało się zsynchronizować gotowości fotobudki z pilotem',
  )
}

export function syncRemoteKioskState(
  payload: KioskSyncPayload,
): Promise<Result<void, BackendError>> {
  return invokeResult<void>(
    'remote_sync_state',
    { payload },
    'Nie udało się zsynchronizować stanu budki z pilotem operatora',
  )
}

export function publishRemoteTestShot(
  jpegBase64: string,
  label: string,
): Promise<Result<void, BackendError>> {
  return invokeResult<void>(
    'remote_publish_test_shot',
    { jpegBase64, label },
    'Nie udało się udostępnić próbnego zdjęcia na pilocie',
  )
}

export function listenRemoteTrigger(
  handler: (payload: RemoteTriggerPayload) => void,
): Promise<UnlistenFn> {
  return listen<RemoteTriggerPayload>(REMOTE_TRIGGER_EVENT, (event) => {
    handler(event.payload)
  })
}

export function listenRemoteOperatorAction(
  handler: (payload: RemoteOperatorAction) => void,
): Promise<UnlistenFn> {
  return listen<RemoteOperatorAction>(REMOTE_ACTION_EVENT, (event) => {
    handler(event.payload)
  })
}
