import type { Result } from '@/domain/result'
import { invokeResult, type BackendError } from '@/services/ipc'

export interface CameraStatus {
  readonly connected: boolean
  readonly baseUrl: string
  readonly lastCaptured: string | null
}

export function checkCameraStatus(): Promise<Result<CameraStatus, BackendError>> {
  return invokeResult<CameraStatus>(
    'camera_check_status',
    undefined,
    'Nie udało się sprawdzić statusu aparatu (digiCamControl :5513)',
  )
}

export function startCameraLiveView(): Promise<Result<void, BackendError>> {
  return invokeResult<void>(
    'camera_start_live_view',
    undefined,
    'Nie udało się uruchomić podglądu Live View',
  )
}

export function fetchCameraLiveViewFrame(): Promise<Result<ArrayBuffer, BackendError>> {
  return invokeResult<ArrayBuffer>(
    'camera_live_view_frame',
    undefined,
    'Nie udało się pobrać klatki Live View',
  )
}

export function stopCameraLiveView(): Promise<Result<void, BackendError>> {
  return invokeResult<void>(
    'camera_stop_live_view',
    undefined,
    'Nie udało się zatrzymać podglądu Live View',
  )
}

export function triggerCameraCapture(
  useAutofocus = false,
): Promise<Result<void, BackendError>> {
  return invokeResult<void>(
    'camera_capture',
    { useAutofocus },
    'Nie udało się wyzwolić migawki aparatu',
  )
}

export function triggerCameraAutofocus(): Promise<Result<void, BackendError>> {
  return invokeResult<void>(
    'camera_autofocus',
    undefined,
    'Nie udało się uruchomić autofokusu (sprawdź, czy obiektyw jest przełączony na AF)',
  )
}

export function getLastCapturedFilename(): Promise<Result<string, BackendError>> {
  return invokeResult<string>(
    'camera_last_captured',
    undefined,
    'Nie udało się odczytać nazwy ostatniego zdjęcia',
  )
}

export function fetchCameraPreviewImage(): Promise<Result<ArrayBuffer, BackendError>> {
  return invokeResult<ArrayBuffer>(
    'camera_preview_image',
    undefined,
    'Nie udało się pobrać podglądu wykonanego zdjęcia',
  )
}

export function fetchCameraCapturedImage(
  filename: string,
): Promise<Result<ArrayBuffer, BackendError>> {
  return invokeResult<ArrayBuffer>(
    'camera_captured_image',
    { filename },
    'Nie udało się pobrać pełnego zdjęcia z aparatu',
  )
}

export function minimizeCameraWindows(): Promise<Result<void, BackendError>> {
  return invokeResult<void>(
    'camera_minimize_windows',
    undefined,
    'Nie udało się zminimalizować okien digiCamControl',
  )
}
