---
name: tauri-command
description: Add or change a Tauri command or host operation in src-tauri/ with its TypeScript wrapper, errors, tests and platform care. Use for any Rust-side task.
---

# Rust command

1. **Find the pattern.** Read a neighbour in the same module (`library.rs`, `claude_admin.rs`, `host/tasks.rs`). Reuse its helpers and error style. Register the command in `lib.rs` as the others are.
2. **Contract.** Plain serde types in and out (match the neighbours' serde attributes; many use `#[serde(rename_all = "camelCase")]`). Return `Result<T, String>`; the string is for the user and follows the app language (`lang.rs`).
3. **No panic** on input from disk, a child, the network or the user. `panic = "abort"` in release means a panic kills the app. No `unwrap` on those paths.
4. **Platforms.** Paths via `Path`/`PathBuf`; shells, processes and PTY via `platform.rs`, `shell.rs`, `pty.rs`. A `cfg(target_os)` branch covers macOS, Windows and Linux.
5. **Secrets** through `keychain.rs` only. Never log or return one.
6. **Host code** (`src-tauri/src/host*`, `host_proto/`) must build without Tauri: `--no-default-features --lib --bin iketerm-host`. Wire types live in `host_proto/` and keep their `tests.rs` round-trips.
7. **Frontend side.** The wrapper and its type go in `src/lib/` or `src/types.ts`; agree the shape with `frontend-engineer` before coding.
8. **Tests.** A `#[cfg(test)]` case for the new behaviour, including one error case. Name tests as sentences, like the existing ones.

## Run

```
cargo test --manifest-path src-tauri/Cargo.toml --lib <test name>
cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings
```

Add the host-only clippy line when you touched `host*`. If cargo gives EPERM on stale build files, see the user's memory note; delete the stale `build_script` dirs and `src-tauri/gen/schemas`, and read cargo output through a file. Do not run the whole suite; CI does.
