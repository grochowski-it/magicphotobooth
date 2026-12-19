use std::collections::VecDeque;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use uuid::Uuid;

const MAX_DIAGNOSTIC_ENTRIES: usize = 80;

/// Severity level for operator-facing diagnostic entries (never shown to guests).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DiagnosticLevel {
    Info,
    Warn,
    Error,
}

/// Single timestamped operator notification / incident with optional guided checklist instruction
/// and operator checkmark archive (`resolved: true` moves to bottom archive without deletion).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticEntry {
    pub id: String,
    pub timestamp_ms: u64,
    pub level: DiagnosticLevel,
    pub source: String,
    pub message: String,
    pub instruction: Option<String>,
    pub resolved: bool,
    pub resolved_at_ms: Option<u64>,
}

/// Fixed-capacity operator notification & incident log exposed to `OperatorDrawer` and mobile pilot.
#[derive(Debug, Default)]
pub struct DiagnosticBuffer {
    entries: VecDeque<DiagnosticEntry>,
}

impl DiagnosticBuffer {
    pub fn new() -> Self {
        Self {
            entries: VecDeque::with_capacity(MAX_DIAGNOSTIC_ENTRIES),
        }
    }

    /// Appends a notification/log entry with an automatic contextual operator instruction when omitted.
    pub fn push(
        &mut self,
        level: DiagnosticLevel,
        source: impl Into<String>,
        message: impl Into<String>,
    ) -> DiagnosticEntry {
        let src = source.into();
        let msg = message.into();
        let instruction = default_operator_instruction(level, &src, &msg);
        self.push_with_instruction(level, src, msg, instruction)
    }

    /// Appends a notification/log entry with an explicit guided instruction for the operator.
    pub fn push_with_instruction(
        &mut self,
        level: DiagnosticLevel,
        source: impl Into<String>,
        message: impl Into<String>,
        instruction: Option<String>,
    ) -> DiagnosticEntry {
        let entry = DiagnosticEntry {
            id: Uuid::new_v4().simple().to_string(),
            timestamp_ms: current_unix_ms(),
            level,
            source: source.into(),
            message: message.into(),
            instruction,
            resolved: matches!(level, DiagnosticLevel::Info),
            resolved_at_ms: None,
        };

        if self.entries.len() >= MAX_DIAGNOSTIC_ENTRIES {
            self.entries.pop_front();
        }
        self.entries.push_back(entry.clone());
        entry
    }

    /// Marks a notification as checked/resolved by the operator; it stays in history and sorts to bottom.
    pub fn resolve_entry(&mut self, id: &str) -> bool {
        if let Some(entry) = self.entries.iter_mut().find(|item| item.id == id) {
            entry.resolved = true;
            entry.resolved_at_ms = Some(current_unix_ms());
            return true;
        }
        false
    }

    /// Marks all active warnings/errors as resolved (moves them to bottom archive).
    pub fn clear_alert(&mut self) {
        let now = current_unix_ms();
        for entry in &mut self.entries {
            if !entry.resolved {
                entry.resolved = true;
                entry.resolved_at_ms = Some(now);
            }
        }
    }

    /// Returns the newest unresolved warning/error alert for the top banner.
    pub fn last_alert(&self) -> Option<DiagnosticEntry> {
        self.entries
            .iter()
            .rev()
            .find(|e| {
                !e.resolved && matches!(e.level, DiagnosticLevel::Warn | DiagnosticLevel::Error)
            })
            .cloned()
    }

    /// Returns notifications ordered with active unresolved alerts first (newest first),
    /// followed by resolved/archived history at the bottom (newest first).
    pub fn snapshot(&self) -> Vec<DiagnosticEntry> {
        let mut active: Vec<DiagnosticEntry> = self
            .entries
            .iter()
            .rev()
            .filter(|e| !e.resolved)
            .cloned()
            .collect();
        let mut archived: Vec<DiagnosticEntry> = self
            .entries
            .iter()
            .rev()
            .filter(|e| e.resolved)
            .cloned()
            .collect();
        active.append(&mut archived);
        active
    }

    /// Formats the recent diagnostic entries into a compact plain-text payload for WhatsApp/SMS.
    pub fn format_text(&self) -> String {
        if self.entries.is_empty() {
            return "MagicPhotobooth: brak wpisów diagnostycznych.".to_owned();
        }

        let mut out = String::from("MagicPhotobooth — historia powiadomień i logów:\n");
        for entry in self.entries.iter().rev() {
            let tag = match entry.level {
                DiagnosticLevel::Info => "INF",
                DiagnosticLevel::Warn => "WRN",
                DiagnosticLevel::Error => "ERR",
            };
            let state = if entry.resolved {
                "WYKONANE"
            } else {
                "AKTYWNE"
            };
            out.push_str(&format!(
                "[{}][{}][{}][{}] {}\n",
                entry.timestamp_ms, tag, state, entry.source, entry.message
            ));
        }
        out
    }
}

fn default_operator_instruction(
    level: DiagnosticLevel,
    source: &str,
    message: &str,
) -> Option<String> {
    if !matches!(level, DiagnosticLevel::Warn | DiagnosticLevel::Error) {
        return None;
    }
    let lower = message.to_lowercase();
    if source.contains("camera") || source.contains("test-shot") || lower.contains("5513") {
        return Some(
            "Sprawdź czy aparat Canon nie wszedł w uśpienie, czy klapka dummy battery jest domknięta oraz kabel Mini-USB. Po poprawie zaznacz ptaszkiem jako wykonane."
                .to_owned(),
        );
    }
    if source.contains("printer") || source.contains("test-print") || lower.contains("ds-rx1") {
        return Some(
            "Sprawdź zasilanie drukarki DNP DS-RX1HS, kabel USB, rolkę papieru i domknięcie pokrywy. Po sprawdzeniu zaznacz ptaszkiem jako wykonane."
                .to_owned(),
        );
    }
    Some("Zweryfikuj przyczynę i zaznacz ptaszkiem po rozwiązaniu problemu.".to_owned())
}

fn current_unix_ms() -> u64 {
    let millis = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    u64::try_from(millis).unwrap_or(u64::MAX)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn active_alerts_sort_first_and_resolved_drop_to_bottom_archive() {
        let mut buf = DiagnosticBuffer::new();
        buf.push(DiagnosticLevel::Info, "boot", "start");
        let err1 = buf.push(DiagnosticLevel::Error, "camera", "USB timeout");
        assert!(err1.instruction.is_some());
        assert!(!err1.resolved);
        assert_eq!(buf.last_alert().expect("active alert").id, err1.id);

        assert!(buf.resolve_entry(&err1.id));
        assert!(buf.last_alert().is_none());

        let err2 = buf.push(DiagnosticLevel::Warn, "printer", "DS-RX1 offline");
        let snap = buf.snapshot();
        // Active unresolved alert sits at index 0; resolved err1 drops into bottom archive.
        assert_eq!(snap[0].id, err2.id);
        assert!(!snap[0].resolved);
        assert!(snap.iter().any(|e| e.id == err1.id && e.resolved));
        assert!(buf.format_text().contains("WYKONANE"));
    }
}
