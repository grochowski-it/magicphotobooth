import type { Result } from '@/domain/result'
import type { PrintLayout } from '@/domain/types'
import { invokeResult, type BackendError } from '@/services/ipc'

export type { PrintLayout }

export interface DirectPrinterStatus {
  readonly queueName: string
  readonly found: boolean
  readonly ready: boolean
  readonly isOffline: boolean
  readonly isInError: boolean
  readonly isOutOfPaper: boolean
  readonly isPaperJammed: boolean
  readonly isDoorOpened: boolean
  readonly jobs: number
  readonly detail: string
}

export interface ArchivePaths {
  readonly rootDir: string
  readonly eventDir: string
  readonly rawDir: string
  readonly printsDir: string
  readonly eventName: string
}

export interface HfpFolderStatus {
  readonly folder4x6: string
  readonly folder4x6Ready: boolean
  readonly folder2x6: string
  readonly folder2x6Ready: boolean
}

export interface PrintJobResult {
  readonly layout: PrintLayout
  readonly targetFolder: string
  readonly copiesWritten: number
  readonly writtenFiles: readonly string[]
}

export interface SubmitPrintSheetRequest {
  readonly layout: PrintLayout
  readonly copies: number
  readonly sheetJpegBase64: string
}

export function getDirectPrinterStatus(): Promise<Result<DirectPrinterStatus, BackendError>> {
  return invokeResult<DirectPrinterStatus>(
    'printer_get_status',
    undefined,
    'Nie udało się sprawdzić statusu kolejki drukarki DNP',
  )
}

export function setPrinterQueueName(
  name: string,
): Promise<Result<DirectPrinterStatus, BackendError>> {
  return invokeResult<DirectPrinterStatus>(
    'printer_set_queue_name',
    { name },
    'Nie udało się ustawić nazwy kolejki drukarki',
  )
}

export function getArchivePaths(): Promise<Result<ArchivePaths, BackendError>> {
  return invokeResult<ArchivePaths>(
    'archive_get_paths',
    undefined,
    'Nie udało się przygotować folderu Zapisy z fotobudki',
  )
}

export function setArchiveEventName(
  eventName: string,
): Promise<Result<ArchivePaths, BackendError>> {
  return invokeResult<ArchivePaths>(
    'archive_set_event_name',
    { eventName },
    'Nie udało się zapisać nazwy imprezy w folderze archiwum',
  )
}

export function getHfpFolders(): Promise<Result<HfpFolderStatus, BackendError>> {
  return invokeResult<HfpFolderStatus>(
    'printer_get_folders',
    undefined,
    'Nie udało się sprawdzić folderów wydruku',
  )
}

export function setHfpFolders(
  folder4x6: string,
  folder2x6: string,
): Promise<Result<HfpFolderStatus, BackendError>> {
  return invokeResult<HfpFolderStatus>(
    'printer_set_folders',
    { folder4x6, folder2x6 },
    'Nie udało się zaktualizować ścieżek folderów',
  )
}

export function submitPrintSheet(
  request: SubmitPrintSheetRequest,
): Promise<Result<PrintJobResult, BackendError>> {
  return invokeResult<PrintJobResult>(
    'printer_submit_sheet',
    {
      layout: request.layout,
      copies: request.copies,
      sheetJpegBase64: request.sheetJpegBase64,
    },
    'Nie udało się wysłać arkusza do drukarki DNP',
  )
}
