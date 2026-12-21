import type { Result } from '@/domain/result'
import { getHardwarePorts } from '@/services/factories'
import type { BackendError } from '@/services/ipc'
import type { BackendHealth } from '@/services/ports'

export type { BackendHealth }

/** Verifies Tauri 2.0 IPC bridge responsiveness via async Rust command (or active mock port). */
export function checkBackendHealth(): Promise<Result<BackendHealth, BackendError>> {
  return getHardwarePorts().health.checkBackendHealth()
}
