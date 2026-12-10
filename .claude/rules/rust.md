---
paths:
  - "src-tauri/**"
---

# Rust (src-tauri)

- No `unwrap` or `expect` on input from disk, a child process, the network or the user: release builds use `panic = "abort"`, so a panic kills the app.
- User-facing error strings follow the app language (`src-tauri/src/lang.rs`).
- Secrets only through `keychain.rs`; never in a log, event, fixture or panic message.
- Process, shell and PTY work goes through `platform.rs`, `shell.rs`, `pty.rs`. A `cfg(target_os)` branch covers macOS, Windows and Linux.
- `src-tauri/src/host*` and `host_proto/` must build with `--no-default-features --lib --bin iketerm-host`: no Tauri types there.
- A shipped host store step is never edited: add a new numbered step (skill `host-store-step`).
- Check: `cargo test --manifest-path src-tauri/Cargo.toml --lib <name>` and `cargo clippy ... --all-targets -- -D warnings`. Do not run the whole suite.
