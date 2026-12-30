export type PrintLayout = 'portrait_4x6' | 'strips_2x6'

export type StripVerticalAlign = 'top' | 'center' | 'bottom'
export const DEFAULT_STRIP_VERTICAL_ALIGN: StripVerticalAlign = 'top'

export type SlideshowIdleSeconds = 0 | 30 | 60 | 120
export const DEFAULT_SLIDESHOW_IDLE_SECONDS: SlideshowIdleSeconds = 60

export type CameraAfMode = 'quick' | 'live_face' | 'manual'
export const DEFAULT_AF_MODE: CameraAfMode = 'quick'

export type CameraTvOption = '1/40' | '1/50' | '1/60' | '1/80' | '1/100' | '1/125'
export type CameraIsoOption = 'auto' | '400' | '800' | '1600' | '3200' | '6400'

export interface LayoutSpec {
  readonly id: PrintLayout
  readonly label: string
  readonly shortLabel: string
  readonly shotCount: 1 | 3
  readonly physicalPiecesPerSheet: 1 | 2
  readonly hfpFolderName: 's4x6' | 's6x2_2'
  readonly autoCut: boolean
  readonly description: string
}

export const LAYOUT_SPECS: Readonly<Record<PrintLayout, LayoutSpec>> = {
  portrait_4x6: {
    id: 'portrait_4x6',
    label: 'Portret 10×15',
    shortLabel: '10×15',
    shotCount: 1,
    physicalPiecesPerSheet: 1,
    hfpFolderName: 's4x6',
    autoCut: false,
    description: '1 pełne ujęcie · bez cięcia · folder s4x6',
  },
  strips_2x6: {
    id: 'strips_2x6',
    label: 'Dwa paski 5×15',
    shortLabel: '5×15 ×2',
    shotCount: 3,
    physicalPiecesPerSheet: 2,
    hfpFolderName: 's6x2_2',
    autoCut: true,
    description: '3 ujęcia w serii · automatyczne cięcie ×2 · folder s6x2_2',
  },
} as const

export const DEFAULT_COUNTDOWN_SECONDS = 4
export const DEFAULT_COUNTDOWN_DELAY_MS = 450
export const MIN_COUNTDOWN_DELAY_MS = 0
export const MAX_COUNTDOWN_DELAY_MS = 3000
export const COUNTDOWN_DELAY_STEP_MS = 50

export const DEFAULT_COPIES = 1
export const MIN_COPIES = 1
export const MAX_COPIES = 6

export const DEFAULT_HFP_4X6_DIR = 'C:\\DNP\\HotFolderPrint\\Prints\\s4x6'
export const DEFAULT_HFP_2X6_DIR = 'C:\\DNP\\HotFolderPrint\\Prints\\s6x2_2'

export interface CalibrationSettings {
  readonly countdownDelayMs: number
  readonly countdownSeconds: number
  readonly copies: number
  readonly selectedLayout: PrintLayout
  readonly folder4x6: string
  readonly folder2x6: string
}

export const DEFAULT_CALIBRATION_SETTINGS: CalibrationSettings = {
  countdownDelayMs: DEFAULT_COUNTDOWN_DELAY_MS,
  countdownSeconds: DEFAULT_COUNTDOWN_SECONDS,
  copies: DEFAULT_COPIES,
  selectedLayout: 'strips_2x6',
  folder4x6: DEFAULT_HFP_4X6_DIR,
  folder2x6: DEFAULT_HFP_2X6_DIR,
}

/** Clamps and rounds stopwatch delay compensation into [0, 3000] ms. */
export function clampCountdownDelayMs(ms: number): number {
  if (!Number.isFinite(ms)) {
    return DEFAULT_COUNTDOWN_DELAY_MS
  }
  const rounded = Math.round(ms)
  return Math.min(MAX_COUNTDOWN_DELAY_MS, Math.max(MIN_COUNTDOWN_DELAY_MS, rounded))
}

/** Clamps copy count into DNP HFP safe range [1, 20]. */
export function clampCopies(copies: number): number {
  if (!Number.isFinite(copies)) {
    return DEFAULT_COPIES
  }
  const rounded = Math.round(copies)
  return Math.min(MAX_COPIES, Math.max(MIN_COPIES, rounded))
}

/** Returns layout specification for a frozen Snapshot v8 print format. */
export function getLayoutSpec(layout: PrintLayout): LayoutSpec {
  return LAYOUT_SPECS[layout]
}
