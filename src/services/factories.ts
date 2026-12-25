import { isTauri } from '@tauri-apps/api/core'
import { err, type Result } from '@/domain/result'
import type { BackendError } from '@/services/ipc'
import type { HardwarePorts } from '@/services/ports'
import {
  createTauriHardwarePorts,
  createTauriOrchestratorPort,
} from '@/services/adapters/tauriAdapters'
import { createMockHardwarePorts } from '@/services/adapters/mockAdapters'
import {
  getMockFaultState,
  installMockWindowBridge,
  type MockFaultState,
} from '@/services/adapters/mockFaults'

export function isMockHardwareEnabled(): boolean {
  return import.meta.env.VITE_MOCK_HARDWARE === 'true'
}

export function isTauriRuntime(): boolean {
  return isTauri()
}

/**
 * Curried fault-injection higher-order factory (DIP / OCP).
 * Wraps any async port operation so mock faults can be evaluated deterministically at call time.
 */
export const withMockFault =
  (getFault: () => MockFaultState) =>
  <TArgs extends readonly unknown[], TVal>(
    checkFault: (fault: MockFaultState) => BackendError | null,
  ) =>
  (
    fn: (...args: TArgs) => Promise<Result<TVal, BackendError>>,
  ): ((...args: TArgs) => Promise<Result<TVal, BackendError>>) =>
  async (...args: TArgs): Promise<Result<TVal, BackendError>> => {
    const faultError = checkFault(getFault())
    if (faultError !== null) {
      return err(faultError)
    }
    return fn(...args)
  }

/**
 * Curried Dependency-Inversion factory selecting either mock or real Tauri adapters,
 * while allowing surgical per-port overrides for tests or incremental hardware swaps.
 */
export const createHardwarePorts =
  (isMockEnabled: boolean) =>
  (overrides?: Partial<HardwarePorts>): HardwarePorts => {
    const base: HardwarePorts = isMockEnabled
      ? createMockHardwarePorts({
          getFault: getMockFaultState,
          withFault: withMockFault,
          onExitDesktop: isTauriRuntime()
            ? () => createTauriOrchestratorPort().exitToDesktop()
            : undefined,
        })
      : createTauriHardwarePorts()

    return {
      health: overrides?.health ?? base.health,
      camera: overrides?.camera ?? base.camera,
      printer: overrides?.printer ?? base.printer,
      orchestrator: overrides?.orchestrator ?? base.orchestrator,
      remote: overrides?.remote ?? base.remote,
      hotspot: overrides?.hotspot ?? base.hotspot,
    }
  }

let activePorts: HardwarePorts | null = null

export function getHardwarePorts(): HardwarePorts {
  if (activePorts === null) {
    const mockEnabled = isMockHardwareEnabled()
    activePorts = createHardwarePorts(mockEnabled)()
    if (mockEnabled) {
      installMockWindowBridge()
    }
  }
  return activePorts
}

export function setHardwarePortsForTests(ports: HardwarePorts | null): void {
  activePorts = ports
}
