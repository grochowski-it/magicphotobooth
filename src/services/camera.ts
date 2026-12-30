import type { Result } from '@/domain/result'
import type {
  CameraAfMode,
  CameraEvOption,
  CameraIsoOption,
  CameraTvOption,
} from '@/domain/types'
import { getHardwarePorts } from '@/services/factories'
import type { BackendError } from '@/services/ipc'
import type { CameraStatus } from '@/services/ports'

export type { CameraStatus }

export function checkCameraStatus(): Promise<Result<CameraStatus, BackendError>> {
  return getHardwarePorts().camera.checkStatus()
}

export function startCameraLiveView(): Promise<Result<void, BackendError>> {
  return getHardwarePorts().camera.startLiveView()
}

export function fetchCameraLiveViewFrame(): Promise<Result<ArrayBuffer, BackendError>> {
  return getHardwarePorts().camera.fetchLiveViewFrame()
}

export function stopCameraLiveView(): Promise<Result<void, BackendError>> {
  return getHardwarePorts().camera.stopLiveView()
}

export function triggerCameraCapture(
  useAutofocus = false,
): Promise<Result<string, BackendError>> {
  return getHardwarePorts().camera.capture(useAutofocus)
}

export function triggerCameraAutofocus(): Promise<Result<void, BackendError>> {
  return getHardwarePorts().camera.autofocus()
}

export function setCameraAfMode(mode: CameraAfMode): Promise<Result<string, BackendError>> {
  return getHardwarePorts().camera.setAfMode(mode)
}

export function setCameraTv(tv: CameraTvOption): Promise<Result<string, BackendError>> {
  return getHardwarePorts().camera.setTv(tv)
}

export function setCameraIso(iso: CameraIsoOption): Promise<Result<string, BackendError>> {
  return getHardwarePorts().camera.setIso(iso)
}

export function setCameraEv(ev: CameraEvOption): Promise<Result<string, BackendError>> {
  return getHardwarePorts().camera.setEv(ev)
}

export function getLastCapturedFilename(): Promise<Result<string, BackendError>> {
  return getHardwarePorts().camera.getLastCaptured()
}

export function fetchCameraPreviewImage(): Promise<Result<ArrayBuffer, BackendError>> {
  return getHardwarePorts().camera.fetchPreviewImage()
}

export function fetchCameraCapturedImage(
  filename: string,
): Promise<Result<ArrayBuffer, BackendError>> {
  return getHardwarePorts().camera.fetchCapturedImage(filename)
}

export function minimizeCameraWindows(): Promise<Result<void, BackendError>> {
  return getHardwarePorts().camera.minimizeWindows()
}
