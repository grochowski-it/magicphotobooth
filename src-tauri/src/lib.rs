use serde::Serialize;

/// Structured command error returned across the Tauri IPC bridge.
#[derive(Debug, Serialize)]
#[serde(tag = "kind", content = "message", rename_all = "snake_case")]
pub enum CommandError {
    /// Unexpected runtime failure while handling a command.
    Internal(String),
}

/// Minimal backend readiness payload for Tauri IPC verification.
#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BackendHealth {
    status: &'static str,
    app_version: &'static str,
}

fn current_health() -> BackendHealth {
    BackendHealth {
        status: "ready",
        app_version: env!("CARGO_PKG_VERSION"),
    }
}

#[tauri::command]
async fn health_check() -> Result<BackendHealth, CommandError> {
    Ok(current_health())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .setup(|app| {
            if cfg!(debug_assertions) {
                app.handle().plugin(
                    tauri_plugin_log::Builder::default()
                        .level(log::LevelFilter::Info)
                        .build(),
                )?;
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![health_check]);

    if let Err(err) = builder.run(tauri::generate_context!()) {
        eprintln!("fatal tauri runtime error: {err}");
        std::process::exit(1);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn current_health_reports_ready_status_and_crate_version() {
        let health = current_health();
        assert_eq!(health.status, "ready");
        assert_eq!(health.app_version, env!("CARGO_PKG_VERSION"));
    }
}
