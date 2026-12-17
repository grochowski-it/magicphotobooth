import type { Result } from '@/domain/result'
import { invokeResult, type BackendError } from '@/services/ipc'

export interface BackendHealth {
  readonly status: 'ready'
  readonly appVersion: string
}

/** Verifies Tauri 2.0 IPC bridge responsiveness via async Rust command. */
export function checkBackendHealth(): Promise<Result<BackendHealth, BackendError>> {
  return invokeResult<BackendHealth>(
    'health_check',
    undefined,
    'Nie udało się zweryfikować backendu Tauri',
  )
}
