import type { Result } from '@/domain/result'
import { invokeResult, type BackendError } from '@/services/ipc'

export interface OrchestrationReport {
  readonly dccSettingsPatched: boolean
  readonly dccSpawned: boolean
  readonly dccReachable: boolean
  readonly jpegQualityConfigured: boolean
  readonly detail: string
}

export interface DiagnosticEntry {
  readonly id: string
  readonly timestampMs: number
  readonly level: 'info' | 'warn' | 'error'
  readonly source: string
  readonly message: string
  readonly instruction: string | null
  readonly resolved: boolean
  readonly resolvedAtMs: number | null
}

export function ensureCameraBackend(): Promise<Result<OrchestrationReport, BackendError>> {
  return invokeResult<OrchestrationReport>(
    'orchestrator_ensure_camera',
    undefined,
    'Nie udało się uruchomić połączenia z aparatem w tle',
  )
}

export function softRestartCameraBackend(): Promise<Result<OrchestrationReport, BackendError>> {
  return invokeResult<OrchestrationReport>(
    'orchestrator_soft_restart_camera',
    undefined,
    'Nie udało się zrestartować procesu aparatu',
  )
}

export function getAutostartEnabled(): Promise<Result<boolean, BackendError>> {
  return invokeResult<boolean>(
    'orchestrator_get_autostart',
    undefined,
    'Nie udało się sprawdzić autostartu Windows',
  )
}

export function setAutostartEnabled(enabled: boolean): Promise<Result<boolean, BackendError>> {
  return invokeResult<boolean>(
    'orchestrator_set_autostart',
    { enabled },
    'Nie udało się zaktualizować autostartu Windows',
  )
}

export function exitToDesktop(): Promise<Result<void, BackendError>> {
  return invokeResult<void>(
    'orchestrator_exit_to_desktop',
    undefined,
    'Nie udało się zamknąć aplikacji',
  )
}

export function getDiagnosticLogs(): Promise<Result<DiagnosticEntry[], BackendError>> {
  return invokeResult<DiagnosticEntry[]>(
    'diagnostics_get_logs',
    undefined,
    'Nie udało się odczytać logów diagnostycznych',
  )
}

export function pushDiagnosticLog(
  level: 'info' | 'warn' | 'error',
  source: string,
  message: string,
): Promise<Result<void, BackendError>> {
  return invokeResult<void>(
    'diagnostics_push',
    { level, source, message },
    'Nie udało się zapisać wpisu diagnostycznego',
  )
}

export function clearDiagnosticAlert(): Promise<Result<void, BackendError>> {
  return invokeResult<void>(
    'diagnostics_clear_alert',
    undefined,
    'Nie udało się wyczyścić alertu diagnostycznego',
  )
}

export function resolveDiagnosticEntry(id: string): Promise<Result<boolean, BackendError>> {
  return invokeResult<boolean>(
    'diagnostics_resolve_entry',
    { id },
    'Nie udało się oznaczyć powiadomienia jako wykonanego',
  )
}
