import { listen } from '@tauri-apps/api/event'
import type { Result } from '@/domain/result'
import type {
  CameraAfMode,
  CameraEvOption,
  CameraIsoOption,
  CameraTvOption,
  PrintLayout,
} from '@/domain/types'
import { invokeResult, type BackendError } from '@/services/ipc'
import type {
  ArchivePaths,
  BackendHealth,
  CameraPort,
  CameraStatus,
  CustomFrameSlot,
  DiagnosticEntry,
  DiagnosticLevel,
  DirectPrinterStatus,
  HardwarePorts,
  HealthPort,
  HfpFolderStatus,
  HotspotPort,
  HotspotStatus,
  KioskSyncPayload,
  OrchestrationReport,
  OrchestratorPort,
  PrinterPort,
  PrintJobResult,
  RemoteOperatorAction,
  RemotePort,
  RemoteServerInfo,
  RemoteTriggerPayload,
  SubmitPrintSheetRequest,
  UnlistenFn,
  UpdateHotspotConfigRequest,
} from '@/services/ports'

export const REMOTE_TRIGGER_EVENT = 'remote-trigger'
export const REMOTE_ACTION_EVENT = 'remote-operator-action'

export function createTauriHealthPort(): HealthPort {
  return {
    checkBackendHealth(): Promise<Result<BackendHealth, BackendError>> {
      return invokeResult<BackendHealth>(
        'health_check',
        undefined,
        'Nie udało się zweryfikować backendu Tauri',
      )
    },
  }
}

export function createTauriCameraPort(): CameraPort {
  return {
    checkStatus(): Promise<Result<CameraStatus, BackendError>> {
      return invokeResult<CameraStatus>(
        'camera_check_status',
        undefined,
        'Nie udało się sprawdzić statusu aparatu (sidecar WPD :5513)',
      )
    },
    startLiveView(): Promise<Result<void, BackendError>> {
      return invokeResult<void>(
        'camera_start_live_view',
        undefined,
        'Nie udało się uruchomić podglądu Live View',
      )
    },
    fetchLiveViewFrame(): Promise<Result<ArrayBuffer, BackendError>> {
      return invokeResult<ArrayBuffer>(
        'camera_live_view_frame',
        undefined,
        'Nie udało się pobrać klatki Live View',
      )
    },
    stopLiveView(): Promise<Result<void, BackendError>> {
      return invokeResult<void>(
        'camera_stop_live_view',
        undefined,
        'Nie udało się zatrzymać podglądu Live View',
      )
    },
    capture(useAutofocus = false): Promise<Result<string, BackendError>> {
      return invokeResult<string>(
        'camera_capture',
        { useAutofocus },
        'Nie udało się wyzwolić migawki aparatu',
      )
    },
    autofocus(): Promise<Result<void, BackendError>> {
      return invokeResult<void>(
        'camera_autofocus',
        undefined,
        'Nie udało się uruchomić autofokusu (sprawdź, czy obiektyw jest przełączony na AF)',
      )
    },
    setAfMode(mode: CameraAfMode): Promise<Result<string, BackendError>> {
      return invokeResult<string>(
        'camera_set_af_mode',
        { mode },
        'Nie udało się przełączyć trybu autofokusu aparatu Canon',
      )
    },
    setTv(tv: CameraTvOption): Promise<Result<string, BackendError>> {
      return invokeResult<string>(
        'camera_set_tv',
        { tv },
        'Nie udało się zmienić czasu migawki (Tv) aparatu Canon',
      )
    },
    setIso(iso: CameraIsoOption): Promise<Result<string, BackendError>> {
      return invokeResult<string>(
        'camera_set_iso',
        { iso },
        'Nie udało się zmienić czułości ISO aparatu Canon',
      )
    },
    setEv(ev: CameraEvOption): Promise<Result<string, BackendError>> {
      return invokeResult<string>(
        'camera_set_ev',
        { ev },
        'Nie udało się zmienić jasności (EV) aparatu Canon',
      )
    },
    getLastCaptured(): Promise<Result<string, BackendError>> {
      return invokeResult<string>(
        'camera_last_captured',
        undefined,
        'Nie udało się odczytać nazwy ostatniego zdjęcia',
      )
    },
    fetchPreviewImage(): Promise<Result<ArrayBuffer, BackendError>> {
      return invokeResult<ArrayBuffer>(
        'camera_preview_image',
        undefined,
        'Nie udało się pobrać podglądu wykonanego zdjęcia',
      )
    },
    fetchCapturedImage(filename: string): Promise<Result<ArrayBuffer, BackendError>> {
      return invokeResult<ArrayBuffer>(
        'camera_captured_image',
        { filename },
        'Nie udało się pobrać pełnego zdjęcia z aparatu',
      )
    },
    minimizeWindows(): Promise<Result<void, BackendError>> {
      return invokeResult<void>(
        'camera_minimize_windows',
        undefined,
        'Nie udało się schować okien procesu aparatu (sidecar WPD :5513)',
      )
    },
  }
}

export function createTauriPrinterPort(): PrinterPort {
  return {
    getDirectStatus(): Promise<Result<DirectPrinterStatus, BackendError>> {
      return invokeResult<DirectPrinterStatus>(
        'printer_get_status',
        undefined,
        'Nie udało się sprawdzić statusu kolejki drukarki DNP',
      )
    },
    setQueueName(name: string): Promise<Result<DirectPrinterStatus, BackendError>> {
      return invokeResult<DirectPrinterStatus>(
        'printer_set_queue_name',
        { name },
        'Nie udało się ustawić nazwy kolejki drukarki',
      )
    },
    submitSheet(request: SubmitPrintSheetRequest): Promise<Result<PrintJobResult, BackendError>> {
      return invokeResult<PrintJobResult>(
        'printer_submit_sheet',
        {
          layout: request.layout,
          copies: request.copies,
          sheetJpegBase64: request.sheetJpegBase64,
        },
        'Nie udało się wysłać arkusza do drukarki DNP',
      )
    },
    submitHfpSheet(
      request: SubmitPrintSheetRequest,
    ): Promise<Result<PrintJobResult, BackendError>> {
      return invokeResult<PrintJobResult>(
        'printer_submit_hfp_sheet',
        {
          layout: request.layout,
          copies: request.copies,
          sheetJpegBase64: request.sheetJpegBase64,
        },
        'Nie udało się zapisać arkusza w folderze Hot Folder Print (Plan B)',
      )
    },
    getHfpFolders(): Promise<Result<HfpFolderStatus, BackendError>> {
      return invokeResult<HfpFolderStatus>(
        'printer_get_folders',
        undefined,
        'Nie udało się sprawdzić folderów wydruku',
      )
    },
    setHfpFolders(
      folder4x6: string,
      folder2x6: string,
    ): Promise<Result<HfpFolderStatus, BackendError>> {
      return invokeResult<HfpFolderStatus>(
        'printer_set_folders',
        { folder4x6, folder2x6 },
        'Nie udało się zaktualizować ścieżek folderów',
      )
    },
    getArchivePaths(): Promise<Result<ArchivePaths, BackendError>> {
      return invokeResult<ArchivePaths>(
        'archive_get_paths',
        undefined,
        'Nie udało się przygotować folderu Zapisy z fotobudki',
      )
    },
    setArchiveEventName(eventName: string): Promise<Result<ArchivePaths, BackendError>> {
      return invokeResult<ArchivePaths>(
        'archive_set_event_name',
        { eventName },
        'Nie udało się zapisać nazwy imprezy w folderze archiwum',
      )
    },
    listRawArchivePhotos(): Promise<Result<readonly string[], BackendError>> {
      return invokeResult<string[]>(
        'archive_list_raw_photos',
        undefined,
        'Nie udało się odczytać listy zdjęć z folderu RAW',
      )
    },
    readRawArchivePhoto(filename: string): Promise<Result<ArrayBuffer, BackendError>> {
      return invokeResult<ArrayBuffer>(
        'archive_read_raw_photo',
        { filename },
        'Nie udało się odczytać zdjęcia z folderu RAW',
      )
    },
    saveFrameTemplate(
      filename: string,
      pngBytes: Uint8Array,
    ): Promise<Result<string, BackendError>> {
      return invokeResult<string>(
        'archive_save_frame_template',
        { filename, pngBytes: Array.from(pngBytes) },
        'Nie udało się zapisać szablonu ramki PNG',
      )
    },
    saveCustomFrame(
      slot: CustomFrameSlot,
      pngBase64: string,
    ): Promise<Result<string, BackendError>> {
      return invokeResult<string>(
        'archive_save_custom_frame',
        { slot, pngBase64 },
        'Nie udało się zapisać ramki PNG na dysku',
      )
    },
    loadCustomFrame(slot: CustomFrameSlot): Promise<Result<string | null, BackendError>> {
      return invokeResult<string | null>(
        'archive_load_custom_frame',
        { slot },
        'Nie udało się odczytać zapisanej ramki PNG',
      )
    },
    deleteCustomFrame(slot: CustomFrameSlot): Promise<Result<void, BackendError>> {
      return invokeResult<void>(
        'archive_delete_custom_frame',
        { slot },
        'Nie udało się usunąć zapisanej ramki PNG',
      )
    },
  }
}

export function createTauriOrchestratorPort(): OrchestratorPort {
  return {
    ensureCameraBackend(): Promise<Result<OrchestrationReport, BackendError>> {
      return invokeResult<OrchestrationReport>(
        'orchestrator_ensure_camera',
        undefined,
        'Nie udało się uruchomić połączenia z aparatem w tle',
      )
    },
    softRestartCamera(): Promise<Result<OrchestrationReport, BackendError>> {
      return invokeResult<OrchestrationReport>(
        'orchestrator_soft_restart_camera',
        undefined,
        'Nie udało się zrestartować procesu aparatu',
      )
    },
    getAutostartEnabled(): Promise<Result<boolean, BackendError>> {
      return invokeResult<boolean>(
        'orchestrator_get_autostart',
        undefined,
        'Nie udało się sprawdzić autostartu Windows',
      )
    },
    setAutostartEnabled(enabled: boolean): Promise<Result<boolean, BackendError>> {
      return invokeResult<boolean>(
        'orchestrator_set_autostart',
        { enabled },
        'Nie udało się zaktualizować autostartu Windows',
      )
    },
    exitToDesktop(): Promise<Result<void, BackendError>> {
      return invokeResult<void>(
        'orchestrator_exit_to_desktop',
        undefined,
        'Nie udało się zamknąć aplikacji',
      )
    },
    getDiagnosticLogs(): Promise<Result<DiagnosticEntry[], BackendError>> {
      return invokeResult<DiagnosticEntry[]>(
        'diagnostics_get_logs',
        undefined,
        'Nie udało się odczytać logów diagnostycznych',
      )
    },
    pushDiagnosticLog(
      level: DiagnosticLevel,
      source: string,
      message: string,
    ): Promise<Result<void, BackendError>> {
      return invokeResult<void>(
        'diagnostics_push',
        { level, source, message },
        'Nie udało się zapisać wpisu diagnostycznego',
      )
    },
    clearDiagnosticAlert(): Promise<Result<void, BackendError>> {
      return invokeResult<void>(
        'diagnostics_clear_alert',
        undefined,
        'Nie udało się wyczyścić alertu diagnostycznego',
      )
    },
    resolveDiagnosticEntry(id: string): Promise<Result<boolean, BackendError>> {
      return invokeResult<boolean>(
        'diagnostics_resolve_entry',
        { id },
        'Nie udało się oznaczyć powiadomienia jako wykonanego',
      )
    },
  }
}

export function createTauriRemotePort(): RemotePort {
  return {
    getServerInfo(): Promise<Result<RemoteServerInfo, BackendError>> {
      return invokeResult<RemoteServerInfo>(
        'remote_server_info',
        undefined,
        'Nie udało się pobrać statusu pilota operatora',
      )
    },
    regenerateToken(): Promise<Result<RemoteServerInfo, BackendError>> {
      return invokeResult<RemoteServerInfo>(
        'remote_regenerate_token',
        undefined,
        'Nie udało się wygenerować nowego kodu QR pilota',
      )
    },
    setKioskReady(
      ready: boolean,
      selectedLayout: PrintLayout,
    ): Promise<Result<RemoteServerInfo, BackendError>> {
      return invokeResult<RemoteServerInfo>(
        'remote_set_kiosk_ready',
        { ready, selectedLayout },
        'Nie udało się zsynchronizować gotowości fotobudki z pilotem',
      )
    },
    syncKioskState(payload: KioskSyncPayload): Promise<Result<void, BackendError>> {
      return invokeResult<void>(
        'remote_sync_state',
        { payload },
        'Nie udało się zsynchronizować stanu budki z pilotem operatora',
      )
    },
    publishTestShot(jpegBase64: string, label: string): Promise<Result<void, BackendError>> {
      return invokeResult<void>(
        'remote_publish_test_shot',
        { jpegBase64, label },
        'Nie udało się udostępnić próbnego zdjęcia na pilocie',
      )
    },
    listenTrigger(handler: (payload: RemoteTriggerPayload) => void): Promise<UnlistenFn> {
      return listen<RemoteTriggerPayload>(REMOTE_TRIGGER_EVENT, (event) => {
        handler(event.payload)
      })
    },
    listenOperatorAction(handler: (payload: RemoteOperatorAction) => void): Promise<UnlistenFn> {
      return listen<RemoteOperatorAction>(REMOTE_ACTION_EVENT, (event) => {
        handler(event.payload)
      })
    },
  }
}

export function createTauriHotspotPort(): HotspotPort {
  return {
    getStatus(): Promise<Result<HotspotStatus, BackendError>> {
      return invokeResult<HotspotStatus>(
        'hotspot_get_status',
        undefined,
        'Nie udało się odczytać statusu hotspota Wi-Fi',
      )
    },
    start(): Promise<Result<HotspotStatus, BackendError>> {
      return invokeResult<HotspotStatus>(
        'hotspot_start',
        undefined,
        'Nie udało się uruchomić hotspota Wi-Fi z laptopa',
      )
    },
    stop(): Promise<Result<HotspotStatus, BackendError>> {
      return invokeResult<HotspotStatus>(
        'hotspot_stop',
        undefined,
        'Nie udało się zatrzymać hotspota Wi-Fi',
      )
    },
    updateConfig(req: UpdateHotspotConfigRequest): Promise<Result<HotspotStatus, BackendError>> {
      return invokeResult<HotspotStatus>(
        'hotspot_update_config',
        {
          ssid: req.ssid ?? null,
          passphrase: req.passphrase ?? null,
          autoStart: req.autoStart ?? null,
        },
        'Nie udało się zapisać konfiguracji hotspota Wi-Fi',
      )
    },
    regeneratePassphrase(): Promise<Result<HotspotStatus, BackendError>> {
      return invokeResult<HotspotStatus>(
        'hotspot_regenerate_passphrase',
        undefined,
        'Nie udało się wygenerować nowego hasła hotspota Wi-Fi',
      )
    },
  }
}

export function createTauriHardwarePorts(): HardwarePorts {
  return {
    health: createTauriHealthPort(),
    camera: createTauriCameraPort(),
    printer: createTauriPrinterPort(),
    orchestrator: createTauriOrchestratorPort(),
    remote: createTauriRemotePort(),
    hotspot: createTauriHotspotPort(),
  }
}
