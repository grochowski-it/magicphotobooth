import type { Result } from '@/domain/result'
import { getHardwarePorts } from '@/services/factories'
import type { BackendError } from '@/services/ipc'
import type {
  DiagnosticEntry,
  DiagnosticLevel,
  OrchestrationReport,
} from '@/services/ports'

export type { DiagnosticEntry, DiagnosticLevel, OrchestrationReport }

export function ensureCameraBackend(): Promise<Result<OrchestrationReport, BackendError>> {
  return getHardwarePorts().orchestrator.ensureCameraBackend()
}

export function softRestartCameraBackend(): Promise<Result<OrchestrationReport, BackendError>> {
  return getHardwarePorts().orchestrator.softRestartCamera()
}

export function getAutostartEnabled(): Promise<Result<boolean, BackendError>> {
  return getHardwarePorts().orchestrator.getAutostartEnabled()
}

export function setAutostartEnabled(enabled: boolean): Promise<Result<boolean, BackendError>> {
  return getHardwarePorts().orchestrator.setAutostartEnabled(enabled)
}

export function exitToDesktop(): Promise<Result<void, BackendError>> {
  return getHardwarePorts().orchestrator.exitToDesktop()
}

export function getDiagnosticLogs(): Promise<Result<DiagnosticEntry[], BackendError>> {
  return getHardwarePorts().orchestrator.getDiagnosticLogs()
}

export function pushDiagnosticLog(
  level: DiagnosticLevel,
  source: string,
  message: string,
): Promise<Result<void, BackendError>> {
  return getHardwarePorts().orchestrator.pushDiagnosticLog(level, source, message)
}

export function clearDiagnosticAlert(): Promise<Result<void, BackendError>> {
  return getHardwarePorts().orchestrator.clearDiagnosticAlert()
}

export function resolveDiagnosticEntry(id: string): Promise<Result<boolean, BackendError>> {
  return getHardwarePorts().orchestrator.resolveDiagnosticEntry(id)
}
