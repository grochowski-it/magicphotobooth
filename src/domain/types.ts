export type PrintLayout = 'portrait_4x6' | 'strips_2x6'

export type StripVerticalAlign = 'top' | 'center' | 'bottom'
export const DEFAULT_STRIP_VERTICAL_ALIGN: StripVerticalAlign = 'top'

export type PhotoAspectRatio = 'auto' | '16:9' | '3:2' | '4:3' | '5:4' | '1:1'

export interface PhotoAspectRatioOption {
  readonly id: PhotoAspectRatio
  readonly label: string
  readonly numericRatio: number | null
}

export const PHOTO_ASPECT_RATIO_OPTIONS: readonly PhotoAspectRatioOption[] = [
  { id: 'auto', label: 'Auto', numericRatio: null },
  { id: '16:9', label: '16:9', numericRatio: 16 / 9 },
  { id: '3:2', label: '3:2', numericRatio: 3 / 2 },
  { id: '4:3', label: '4:3', numericRatio: 4 / 3 },
  { id: '5:4', label: '5:4', numericRatio: 5 / 4 },
  { id: '1:1', label: '1:1', numericRatio: 1 },
] as const

export type LandscapePhotoAlign = 'center' | 'top' | 'bottom' | 'left' | 'right'
export const DEFAULT_LANDSCAPE_PHOTO_ALIGN: LandscapePhotoAlign = 'center'

export interface StripGeometryConfig {
  readonly aspectRatio: PhotoAspectRatio
  readonly marginX: number
  readonly marginY: number
  readonly gap: number
  readonly verticalAlign: StripVerticalAlign
}

export interface LandscapeGeometryConfig {
  readonly aspectRatio: PhotoAspectRatio
  readonly marginX: number
  readonly marginY: number
  readonly extraBottomMargin: number
  readonly photoAlign: LandscapePhotoAlign
}

export interface SheetGeometryConfig {
  readonly strip: StripGeometryConfig
  readonly landscape: LandscapeGeometryConfig
}

export const STRIP_MARGIN_X_MIN_PX = 0
export const STRIP_MARGIN_X_MAX_PX = 100
export const STRIP_MARGIN_Y_MIN_PX = 0
export const STRIP_MARGIN_Y_MAX_PX = 120
export const STRIP_GAP_MIN_PX = 0
export const STRIP_GAP_MAX_PX = 80

export const LANDSCAPE_MARGIN_X_MIN_PX = 0
export const LANDSCAPE_MARGIN_X_MAX_PX = 220
export const LANDSCAPE_MARGIN_Y_MIN_PX = 0
export const LANDSCAPE_MARGIN_Y_MAX_PX = 220
export const LANDSCAPE_EXTRA_BOTTOM_MIN_PX = 0
export const LANDSCAPE_EXTRA_BOTTOM_MAX_PX = 360

export const DEFAULT_STRIP_GEOMETRY: StripGeometryConfig = {
  aspectRatio: 'auto',
  marginX: 32,
  marginY: 32,
  gap: 20,
  verticalAlign: DEFAULT_STRIP_VERTICAL_ALIGN,
}

export const DEFAULT_LANDSCAPE_GEOMETRY: LandscapeGeometryConfig = {
  aspectRatio: 'auto',
  marginX: 0,
  marginY: 0,
  extraBottomMargin: 0,
  photoAlign: DEFAULT_LANDSCAPE_PHOTO_ALIGN,
}

export const DEFAULT_SHEET_GEOMETRY: SheetGeometryConfig = {
  strip: DEFAULT_STRIP_GEOMETRY,
  landscape: DEFAULT_LANDSCAPE_GEOMETRY,
}

export function isPhotoAspectRatio(value: unknown): value is PhotoAspectRatio {
  return (
    value === 'auto' ||
    value === '16:9' ||
    value === '3:2' ||
    value === '4:3' ||
    value === '5:4' ||
    value === '1:1'
  )
}

export function isStripVerticalAlign(value: unknown): value is StripVerticalAlign {
  return value === 'top' || value === 'center' || value === 'bottom'
}

export function isLandscapePhotoAlign(value: unknown): value is LandscapePhotoAlign {
  return (
    value === 'center' ||
    value === 'top' ||
    value === 'bottom' ||
    value === 'left' ||
    value === 'right'
  )
}

export function getNumericAspectRatio(ratio: PhotoAspectRatio): number | null {
  switch (ratio) {
    case 'auto':
      return null
    case '16:9':
      return 16 / 9
    case '3:2':
      return 3 / 2
    case '4:3':
      return 4 / 3
    case '5:4':
      return 5 / 4
    case '1:1':
      return 1
  }
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return fallback
  }
  const rounded = Math.round(value)
  return Math.min(max, Math.max(min, rounded))
}

export function normalizeStripGeometry(
  partial?: Partial<StripGeometryConfig>,
): StripGeometryConfig {
  if (!partial) {
    return { ...DEFAULT_STRIP_GEOMETRY }
  }
  return {
    aspectRatio: isPhotoAspectRatio(partial.aspectRatio)
      ? partial.aspectRatio
      : DEFAULT_STRIP_GEOMETRY.aspectRatio,
    marginX: clampInt(
      partial.marginX,
      STRIP_MARGIN_X_MIN_PX,
      STRIP_MARGIN_X_MAX_PX,
      DEFAULT_STRIP_GEOMETRY.marginX,
    ),
    marginY: clampInt(
      partial.marginY,
      STRIP_MARGIN_Y_MIN_PX,
      STRIP_MARGIN_Y_MAX_PX,
      DEFAULT_STRIP_GEOMETRY.marginY,
    ),
    gap: clampInt(partial.gap, STRIP_GAP_MIN_PX, STRIP_GAP_MAX_PX, DEFAULT_STRIP_GEOMETRY.gap),
    verticalAlign: isStripVerticalAlign(partial.verticalAlign)
      ? partial.verticalAlign
      : DEFAULT_STRIP_GEOMETRY.verticalAlign,
  }
}

export function normalizeLandscapeGeometry(
  partial?: Partial<LandscapeGeometryConfig>,
): LandscapeGeometryConfig {
  if (!partial) {
    return { ...DEFAULT_LANDSCAPE_GEOMETRY }
  }
  return {
    aspectRatio: isPhotoAspectRatio(partial.aspectRatio)
      ? partial.aspectRatio
      : DEFAULT_LANDSCAPE_GEOMETRY.aspectRatio,
    marginX: clampInt(
      partial.marginX,
      LANDSCAPE_MARGIN_X_MIN_PX,
      LANDSCAPE_MARGIN_X_MAX_PX,
      DEFAULT_LANDSCAPE_GEOMETRY.marginX,
    ),
    marginY: clampInt(
      partial.marginY,
      LANDSCAPE_MARGIN_Y_MIN_PX,
      LANDSCAPE_MARGIN_Y_MAX_PX,
      DEFAULT_LANDSCAPE_GEOMETRY.marginY,
    ),
    extraBottomMargin: clampInt(
      partial.extraBottomMargin,
      LANDSCAPE_EXTRA_BOTTOM_MIN_PX,
      LANDSCAPE_EXTRA_BOTTOM_MAX_PX,
      DEFAULT_LANDSCAPE_GEOMETRY.extraBottomMargin,
    ),
    photoAlign: isLandscapePhotoAlign(partial.photoAlign)
      ? partial.photoAlign
      : DEFAULT_LANDSCAPE_GEOMETRY.photoAlign,
  }
}

export type SlideshowIdleSeconds = 0 | 30 | 60 | 120
export const DEFAULT_SLIDESHOW_IDLE_SECONDS: SlideshowIdleSeconds = 60

export type CameraAfMode = 'quick' | 'live_face' | 'manual'
export const DEFAULT_AF_MODE: CameraAfMode = 'quick'

export type CameraTvOption =
  | '1/40'
  | '1/50'
  | '1/60'
  | '1/80'
  | '1/100'
  | '1/125'
  | '1/160'
  | '1/200'

export type CameraIsoOption = 'auto' | '100' | '200' | '400' | '800' | '1600' | '3200' | '6400'

export type CameraEvOption =
  | '-2.0'
  | '-1.7'
  | '-1.3'
  | '-1.0'
  | '-0.7'
  | '-0.3'
  | '0'
  | '+0.3'
  | '+0.7'
  | '+1.0'
  | '+1.3'
  | '+1.7'
  | '+2.0'

export const CAMERA_EV_OPTIONS: readonly CameraEvOption[] = [
  '-2.0',
  '-1.7',
  '-1.3',
  '-1.0',
  '-0.7',
  '-0.3',
  '0',
  '+0.3',
  '+0.7',
  '+1.0',
  '+1.3',
  '+1.7',
  '+2.0',
] as const

export const CAMERA_TV_OPTIONS: readonly CameraTvOption[] = [
  '1/40',
  '1/50',
  '1/60',
  '1/80',
  '1/100',
  '1/125',
  '1/160',
  '1/200',
] as const

export const CAMERA_ISO_OPTIONS: readonly CameraIsoOption[] = [
  'auto',
  '100',
  '200',
  '400',
  '800',
  '1600',
  '3200',
] as const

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
export const MIN_COUNTDOWN_SECONDS = 2
export const MAX_COUNTDOWN_SECONDS = 10
export const COUNTDOWN_SECONDS_OPTIONS = [2, 3, 4, 5, 6, 8] as const

export const DEFAULT_LOOK_AT_LENS_SECONDS = 2
export const MIN_LOOK_AT_LENS_SECONDS = 0
export const MAX_LOOK_AT_LENS_SECONDS = 6
export const LOOK_AT_LENS_SECONDS_OPTIONS = [0, 1, 2, 3, 4, 5] as const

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

/** Clamps countdown duration into [2, 10] seconds. */
export function clampCountdownSeconds(seconds: number): number {
  if (!Number.isFinite(seconds)) {
    return DEFAULT_COUNTDOWN_SECONDS
  }
  return Math.min(MAX_COUNTDOWN_SECONDS, Math.max(MIN_COUNTDOWN_SECONDS, Math.round(seconds)))
}

/** Clamps "Tu patrzymy!" pre-countdown overlay duration into [0, 6] seconds (0 = disabled). */
export function clampLookAtLensSeconds(seconds: number): number {
  if (!Number.isFinite(seconds)) {
    return DEFAULT_LOOK_AT_LENS_SECONDS
  }
  return Math.min(MAX_LOOK_AT_LENS_SECONDS, Math.max(MIN_LOOK_AT_LENS_SECONDS, Math.round(seconds)))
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
