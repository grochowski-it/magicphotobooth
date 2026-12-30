import { isTauri } from '@tauri-apps/api/core'
import { err, type Result } from '@/domain/result'
import type { MockFaultState } from '@/services/adapters/mockFaults'
import {
  createTauriHardwarePorts,
  createTauriOrchestratorPort,
} from '@/services/adapters/tauriAdapters'
import type { BackendError } from '@/services/ipc'
import type { HardwarePorts } from '@/services/ports'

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
 * Curried Dependency-Inversion helper applying surgical per-port overrides
 * over a base `HardwarePorts` implementation.
 */
export const createHardwarePorts =
  (base: HardwarePorts) =>
  (overrides?: Partial<HardwarePorts>): HardwarePorts => ({
    health: overrides?.health ?? base.health,
    camera: overrides?.camera ?? base.camera,
    printer: overrides?.printer ?? base.printer,
    orchestrator: overrides?.orchestrator ?? base.orchestrator,
    remote: overrides?.remote ?? base.remote,
    hotspot: overrides?.hotspot ?? base.hotspot,
  })

let activePorts: HardwarePorts | null = null

/**
 * Initializes active hardware ports before mounting the Vue app.
 * Uses a compile-time `import.meta.env.VITE_MOCK_HARDWARE === 'true'` guard so Vite/Rollup
 * tree-shakes `mockAdapters.ts` and `mockFaults.ts` completely out of production `.msi` builds.
 */
export async function initHardwarePorts(): Promise<HardwarePorts> {
  if (activePorts !== null) {
    return activePorts
  }

  if (import.meta.env.VITE_MOCK_HARDWARE === 'true') {
    const [{ createMockHardwarePorts }, { getMockFaultState, installMockWindowBridge }] =
      await Promise.all([
        import('@/services/adapters/mockAdapters'),
        import('@/services/adapters/mockFaults'),
      ])

    activePorts = createMockHardwarePorts({
      getFault: getMockFaultState,
      withFault: withMockFault,
      onExitDesktop: isTauriRuntime()
        ? () => createTauriOrchestratorPort().exitToDesktop()
        : undefined,
    })
    installMockWindowBridge()
    return activePorts
  }

  activePorts = createTauriHardwarePorts()
  return activePorts
}

export function getHardwarePorts(): HardwarePorts {
  if (activePorts === null) {
    activePorts = createTauriHardwarePorts()
  }
  return activePorts
}

export function setHardwarePortsForTests(ports: HardwarePorts | null): void {
  activePorts = ports
}
