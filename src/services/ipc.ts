import { invoke } from '@tauri-apps/api/core'
import { err, ok, type Result } from '@/domain/result'

export type BackendErrorKind =
  | 'camera_unreachable'
  | 'camera_request_failed'
  | 'printer_invalid_folder'
  | 'printer_invalid_input'
  | 'printer_io'
  | 'archive_invalid_input'
  | 'archive_io'
  | 'hotspot_invalid_config'
  | 'hotspot_failed'
  | 'internal'

export interface BackendError {
  readonly kind: BackendErrorKind
  readonly message: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function isBackendErrorKind(value: unknown): value is BackendErrorKind {
  return (
    value === 'camera_unreachable' ||
    value === 'camera_request_failed' ||
    value === 'printer_invalid_folder' ||
    value === 'printer_invalid_input' ||
    value === 'printer_io' ||
    value === 'archive_invalid_input' ||
    value === 'archive_io' ||
    value === 'hotspot_invalid_config' ||
    value === 'hotspot_failed' ||
    value === 'internal'
  )
}

export function normalizeBackendError(cause: unknown, fallbackMessage: string): BackendError {
  if (isRecord(cause) && isBackendErrorKind(cause.kind) && typeof cause.message === 'string') {
    return { kind: cause.kind, message: cause.message }
  }
  if (typeof cause === 'string') {
    return { kind: 'internal', message: cause }
  }
  if (cause instanceof Error) {
    return { kind: 'internal', message: cause.message }
  }
  return { kind: 'internal', message: fallbackMessage }
}

export async function invokeResult<T>(
  command: string,
  args?: Record<string, unknown>,
  fallbackMessage = 'Nie udało się wykonać komendy backendu Tauri',
): Promise<Result<T, BackendError>> {
  try {
    const value = await invoke<T>(command, args)
    return ok(value)
  } catch (cause: unknown) {
    return err(normalizeBackendError(cause, fallbackMessage))
  }
}
