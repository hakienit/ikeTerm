fn main() {
    // the host binary (no `gui`) has no Tauri to prepare
    #[cfg(feature = "gui")]
    tauri_build::build()
}
