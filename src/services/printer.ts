import type { Result } from '@/domain/result'
import type { PrintLayout } from '@/domain/types'
import { invokeResult, type BackendError } from '@/services/ipc'

export type { PrintLayout }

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

export function getHfpFolders(): Promise<Result<HfpFolderStatus, BackendError>> {
  return invokeResult<HfpFolderStatus>(
    'printer_get_folders',
    undefined,
    'Nie udało się sprawdzić folderów DNP Hot Folder Print',
  )
}

export function setHfpFolders(
  folder4x6: string,
  folder2x6: string,
): Promise<Result<HfpFolderStatus, BackendError>> {
  return invokeResult<HfpFolderStatus>(
    'printer_set_folders',
    { folder4x6, folder2x6 },
    'Nie udało się zaktualizować ścieżek DNP Hot Folder Print',
  )
}

export function submitPrintSheet(params: {
  readonly layout: PrintLayout
  readonly copies: number
  readonly sheetJpegBase64: string
}): Promise<Result<PrintJobResult, BackendError>> {
  return invokeResult<PrintJobResult>(
    'printer_submit_sheet',
    {
      layout: params.layout,
      copies: params.copies,
      sheetJpegBase64: params.sheetJpegBase64,
    },
    'Nie udało się zapisać arkusza do DNP Hot Folder Print',
  )
}
