import { invoke } from '@tauri-apps/api/core'
import { err, ok, type Result } from '@/domain/result'

export interface BackendHealth {
  readonly status: 'ready'
  readonly appVersion: string
}

/** Verifies Tauri 2.0 IPC bridge responsiveness via async Rust command. */
export async function checkBackendHealth(): Promise<Result<BackendHealth, string>> {
  try {
    const payload = await invoke<BackendHealth>('health_check')
    return ok(payload)
  } catch (cause: unknown) {
    if (typeof cause === 'string') {
      return err(cause)
    }
    if (cause instanceof Error) {
      return err(cause.message)
    }
    return err('Nie udało się zweryfikować backendu Tauri')
  }
}
