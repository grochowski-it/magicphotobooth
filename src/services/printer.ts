import { err, ok, type Result } from '@/domain/result'
import type { PrintLayout } from '@/domain/types'
import { getHardwarePorts } from '@/services/factories'
import type { BackendError } from '@/services/ipc'
import type {
  ArchivePaths,
  CustomFrameSlot,
  DirectPrinterStatus,
  HfpFolderStatus,
  PrintJobResult,
  SubmitPrintSheetRequest,
} from '@/services/ports'

export type {
  ArchivePaths,
  CustomFrameSlot,
  DirectPrinterStatus,
  HfpFolderStatus,
  PrintJobResult,
  PrintLayout,
  SubmitPrintSheetRequest,
}

export function getDirectPrinterStatus(): Promise<Result<DirectPrinterStatus, BackendError>> {
  return getHardwarePorts().printer.getDirectStatus()
}

export function setPrinterQueueName(
  name: string,
): Promise<Result<DirectPrinterStatus, BackendError>> {
  return getHardwarePorts().printer.setQueueName(name)
}

export function getArchivePaths(): Promise<Result<ArchivePaths, BackendError>> {
  return getHardwarePorts().printer.getArchivePaths()
}

export function setArchiveEventName(
  eventName: string,
): Promise<Result<ArchivePaths, BackendError>> {
  return getHardwarePorts().printer.setArchiveEventName(eventName)
}

export function listRawArchivePhotos(): Promise<Result<readonly string[], BackendError>> {
  return getHardwarePorts().printer.listRawArchivePhotos()
}

export function readRawArchivePhoto(
  filename: string,
): Promise<Result<ArrayBuffer, BackendError>> {
  return getHardwarePorts().printer.readRawArchivePhoto(filename)
}

export async function saveFrameTemplate(
  filename: string,
  pngBytes: Uint8Array,
): Promise<Result<string, string>> {
  const res = await getHardwarePorts().printer.saveFrameTemplate(filename, pngBytes)
  if (!res.ok) {
    return err(res.error.message)
  }
  return ok(res.value)
}

export function saveCustomFrame(
  slot: CustomFrameSlot,
  pngBase64: string,
): Promise<Result<string, BackendError>> {
  return getHardwarePorts().printer.saveCustomFrame(slot, pngBase64)
}

export function loadCustomFrame(
  slot: CustomFrameSlot,
): Promise<Result<string | null, BackendError>> {
  return getHardwarePorts().printer.loadCustomFrame(slot)
}

export function deleteCustomFrame(slot: CustomFrameSlot): Promise<Result<void, BackendError>> {
  return getHardwarePorts().printer.deleteCustomFrame(slot)
}

export function getHfpFolders(): Promise<Result<HfpFolderStatus, BackendError>> {
  return getHardwarePorts().printer.getHfpFolders()
}

export function setHfpFolders(
  folder4x6: string,
  folder2x6: string,
): Promise<Result<HfpFolderStatus, BackendError>> {
  return getHardwarePorts().printer.setHfpFolders(folder4x6, folder2x6)
}

export function submitPrintSheet(
  request: SubmitPrintSheetRequest,
): Promise<Result<PrintJobResult, BackendError>> {
  return getHardwarePorts().printer.submitSheet(request)
}

export function submitHfpSheet(
  request: SubmitPrintSheetRequest,
): Promise<Result<PrintJobResult, BackendError>> {
  return getHardwarePorts().printer.submitHfpSheet(request)
}
