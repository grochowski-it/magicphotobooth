import type { PrintLayout } from '@/domain/types'
import type { RemoteOperatorAction, RemoteTriggerPayload } from '@/services/ports'

export type CameraFault =
  | 'none'
  | 'sidecar_unreachable'
  | 'canon_disconnected'
  | 'liveview_unavailable'
  | 'af_failed'
  | 'capture_timeout'
  | 'non_jpeg_payload'
  | 'basic_zone_slow_shutter'
  | 'af_mode_rejected'

export type PrinterFault =
  | 'none'
  | 'queue_not_found'
  | 'offline'
  | 'out_of_paper'
  | 'paper_jam'
  | 'door_open'
  | 'print_io_error'

export type ArchiveFault = 'none' | 'write_failed'

export type RemoteFault = 'none' | 'port_busy' | 'no_lan'

export interface MockFaultState {
  readonly cameraFault: CameraFault
  readonly printerFault: PrinterFault
  readonly archiveFault: ArchiveFault
  readonly remoteFault: RemoteFault
  readonly lastMockPrintPreviewUrl: string | null
  readonly mockPrintHistoryCount: number
}

export type MockFaultPatch = Partial<
  Pick<MockFaultState, 'cameraFault' | 'printerFault' | 'archiveFault' | 'remoteFault'>
>

export interface MagicMockBridge {
  readonly getState: () => MockFaultState
  readonly setFaults: (patch: MockFaultPatch) => MockFaultState
  readonly reset: () => MockFaultState
  readonly subscribe: (listener: (state: MockFaultState) => void) => () => void
  readonly emitRemoteTrigger: (layout: PrintLayout) => void
  readonly emitRemoteAction: (action: Omit<RemoteOperatorAction, 'issuedAtMs'>) => void
}

declare global {
  interface Window {
    __MAGIC_MOCK__?: MagicMockBridge
  }
}

export const DEFAULT_MOCK_FAULT_STATE: MockFaultState = {
  cameraFault: 'none',
  printerFault: 'none',
  archiveFault: 'none',
  remoteFault: 'none',
  lastMockPrintPreviewUrl: null,
  mockPrintHistoryCount: 0,
}

type MockFaultListener = (snapshot: MockFaultState) => void

let currentState: MockFaultState = { ...DEFAULT_MOCK_FAULT_STATE }
const listeners = new Set<MockFaultListener>()

let triggerEmitter: ((payload: RemoteTriggerPayload) => void) | null = null
let actionEmitter: ((payload: RemoteOperatorAction) => void) | null = null

function notifyListeners(): void {
  const snapshot: MockFaultState = { ...currentState }
  for (const listener of listeners) {
    listener(snapshot)
  }
}

export function getMockFaultState(): MockFaultState {
  return currentState
}

export function setMockFaultState(patch: MockFaultPatch): MockFaultState {
  currentState = {
    ...currentState,
    ...patch,
  }
  notifyListeners()
  return currentState
}

export function recordMockPrintPreview(dataUrl: string): MockFaultState {
  currentState = {
    ...currentState,
    lastMockPrintPreviewUrl: dataUrl,
    mockPrintHistoryCount: currentState.mockPrintHistoryCount + 1,
  }
  notifyListeners()
  return currentState
}

export function resetMockFaultState(): MockFaultState {
  currentState = { ...DEFAULT_MOCK_FAULT_STATE }
  notifyListeners()
  return currentState
}

export function subscribeMockFaultState(listener: MockFaultListener): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function registerMockRemoteEmitters(emitters: {
  readonly emitTrigger: (payload: RemoteTriggerPayload) => void
  readonly emitAction: (payload: RemoteOperatorAction) => void
}): void {
  triggerEmitter = emitters.emitTrigger
  actionEmitter = emitters.emitAction
}

/**
 * Exposes a strictly typed fault-injection bridge on `window.__MAGIC_MOCK__`
 * ONLY when `VITE_MOCK_HARDWARE=true` is active.
 */
export function installMockWindowBridge(): void {
  if (typeof window === 'undefined') {
    return
  }

  window.__MAGIC_MOCK__ = {
    getState: getMockFaultState,
    setFaults: setMockFaultState,
    reset: resetMockFaultState,
    subscribe: subscribeMockFaultState,
    emitRemoteTrigger(layout: PrintLayout): void {
      triggerEmitter?.({ layout, triggeredAtMs: Date.now() })
    },
    emitRemoteAction(action: Omit<RemoteOperatorAction, 'issuedAtMs'>): void {
      actionEmitter?.({ ...action, issuedAtMs: Date.now() })
    },
  }
}
