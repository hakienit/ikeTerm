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
- Check: `scripts/rust-test.sh --lib <name>` and `cargo clippy ... --all-targets -- -D warnings`. Do not run the whole suite.
- A test holds on CI's three systems, not only here. What only a `#[cfg(...)]` test uses is imported inside that test (Windows compiles with `-D warnings`; its clippy does not run from this Mac).
- A test waits for the last write it reads, not for the first sign of it: a cancelled step's attempt ends a moment later, and an engine pass may still write when a test opens a second host on the same store.
- CI's git is newer than this Mac's: from 2.56 a push is also kept in the remote-tracking ref. A second push scenario gets a repo of its own.
