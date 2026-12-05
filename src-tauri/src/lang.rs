use std::sync::atomic::{AtomicBool, Ordering};

static ENGLISH: AtomicBool = AtomicBool::new(false);

/// The UI sends its language at startup and on every change, so error messages match it.
#[cfg(feature = "gui")]
#[tauri::command]
pub fn set_lang(lang: String) {
    ENGLISH.store(lang == "en", Ordering::Relaxed);
}

/// The Vietnamese text, or the English one when the UI language is English.
pub fn tr(vi: impl Into<String>, en: impl Into<String>) -> String {
    if ENGLISH.load(Ordering::Relaxed) { en.into() } else { vi.into() }
}
