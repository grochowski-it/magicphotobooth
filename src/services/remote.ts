import type { Result } from '@/domain/result'
import type { PrintLayout } from '@/domain/types'
import {
  REMOTE_ACTION_EVENT,
  REMOTE_TRIGGER_EVENT,
} from '@/services/adapters/tauriAdapters'
import { getHardwarePorts } from '@/services/factories'
import type { BackendError } from '@/services/ipc'
import type {
  KioskSyncPayload,
  RemoteOperatorAction,
  RemoteServerInfo,
  RemoteTriggerPayload,
  UnlistenFn,
} from '@/services/ports'

export { REMOTE_ACTION_EVENT, REMOTE_TRIGGER_EVENT }
export type {
  KioskSyncPayload,
  RemoteOperatorAction,
  RemoteServerInfo,
  RemoteTriggerPayload,
  UnlistenFn,
}

export function getRemoteServerInfo(): Promise<Result<RemoteServerInfo, BackendError>> {
  return getHardwarePorts().remote.getServerInfo()
}

export function regenerateRemoteToken(): Promise<Result<RemoteServerInfo, BackendError>> {
  return getHardwarePorts().remote.regenerateToken()
}

export function setRemoteKioskReady(
  ready: boolean,
  selectedLayout: PrintLayout,
): Promise<Result<RemoteServerInfo, BackendError>> {
  return getHardwarePorts().remote.setKioskReady(ready, selectedLayout)
}

export function syncRemoteKioskState(
  payload: KioskSyncPayload,
): Promise<Result<void, BackendError>> {
  return getHardwarePorts().remote.syncKioskState(payload)
}

export function publishRemoteTestShot(
  jpegBase64: string,
  label: string,
): Promise<Result<void, BackendError>> {
  return getHardwarePorts().remote.publishTestShot(jpegBase64, label)
}

export function listenRemoteTrigger(
  handler: (payload: RemoteTriggerPayload) => void,
): Promise<UnlistenFn> {
  return getHardwarePorts().remote.listenTrigger(handler)
}

export function listenRemoteOperatorAction(
  handler: (payload: RemoteOperatorAction) => void,
): Promise<UnlistenFn> {
  return getHardwarePorts().remote.listenOperatorAction(handler)
}
