import type { Result } from '@/domain/result'
import { getHardwarePorts } from '@/services/factories'
import type { BackendError } from '@/services/ipc'
import type {
  HotspotStateKind,
  HotspotStatus,
  UpdateHotspotConfigRequest,
} from '@/services/ports'

export type { HotspotStateKind, HotspotStatus, UpdateHotspotConfigRequest }

export function getHotspotStatus(): Promise<Result<HotspotStatus, BackendError>> {
  return getHardwarePorts().hotspot.getStatus()
}

export function startHotspot(): Promise<Result<HotspotStatus, BackendError>> {
  return getHardwarePorts().hotspot.start()
}

export function stopHotspot(): Promise<Result<HotspotStatus, BackendError>> {
  return getHardwarePorts().hotspot.stop()
}

export function updateHotspotConfig(
  req: UpdateHotspotConfigRequest,
): Promise<Result<HotspotStatus, BackendError>> {
  return getHardwarePorts().hotspot.updateConfig(req)
}

export function regenerateHotspotPassphrase(): Promise<Result<HotspotStatus, BackendError>> {
  return getHardwarePorts().hotspot.regeneratePassphrase()
}
