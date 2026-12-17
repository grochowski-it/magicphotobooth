import { listen, type UnlistenFn } from '@tauri-apps/api/event'
import type { Result } from '@/domain/result'
import { invokeResult, type BackendError } from '@/services/ipc'
import type { PrintLayout } from '@/services/printer'

export const REMOTE_TRIGGER_EVENT = 'remote-trigger'

export interface RemoteServerInfo {
  readonly active: boolean
  readonly port: number
  readonly url: string
  readonly error: string | null
}

export interface RemoteTriggerPayload {
  readonly layout: PrintLayout
  readonly triggeredAtMs: number
}

export function getRemoteServerInfo(): Promise<Result<RemoteServerInfo, BackendError>> {
  return invokeResult<RemoteServerInfo>(
    'remote_server_info',
    undefined,
    'Nie udało się odczytać statusu pilota LAN (:3000)',
  )
}

export function setRemoteKioskReady(
  ready: boolean,
  selectedLayout: PrintLayout,
): Promise<Result<RemoteServerInfo, BackendError>> {
  return invokeResult<RemoteServerInfo>(
    'remote_set_kiosk_ready',
    { ready, selectedLayout },
    'Nie udało się zaktualizować gotowości pilota LAN',
  )
}

export function listenRemoteTrigger(
  handler: (payload: RemoteTriggerPayload) => void,
): Promise<UnlistenFn> {
  return listen<RemoteTriggerPayload>(REMOTE_TRIGGER_EVENT, (event) => {
    handler(event.payload)
  })
}
