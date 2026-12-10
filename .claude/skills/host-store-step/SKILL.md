---
name: host-store-step
description: Change the host's SQLite schema safely by adding a numbered migration step in src-tauri/src/host/store.rs, with a test on old data. Use for any new table, column or index in the host store.
---

# Host store step

The store applies numbered steps in order, each in one transaction, and records progress in `PRAGMA user_version`. A step that shipped is never edited: add a new one.

1. **Read the list of steps** in `src-tauri/src/host/store.rs` (the doc comment above it explains the rule) and the last step's style. Add the new step at the end; the number is its position.
2. **One change per step,** idempotent against a database that already has the step's effect only if the neighbours are. SQL stays plain: no feature newer than the bundled `rusqlite`/SQLite supports.
3. **Data that exists.** A new column on a table with rows needs a default or a back-fill in the same step. Say what happens to rows written by the older version.
4. **Older binary, newer database.** An older host refuses a database whose `user_version` is newer than its step list (`host.db is version N, newer than this host knows; update ikeTerm`). So every new step makes older hosts, including a remote `iketerm-host`, refuse the database until updated. Say so in the ticket; never rely on an older host reading new data.
5. **Wire types.** If the change reaches the app, update `host_proto/` and its `tests.rs` round-trip, and the TypeScript type, in the same ticket.
6. **Test.** Follow the existing migration tests (a database opened at an old `user_version`, then migrated): assert the old rows survive and the new column or table works. A test that only opens a fresh database proves nothing.

## Run

```
cargo test --manifest-path src-tauri/Cargo.toml --lib <migration test name>
cargo clippy --manifest-path src-tauri/Cargo.toml --no-default-features --lib --bin iketerm-host -- -D warnings
```

Security flag: yes when the step stores a secret, a token or a grant (the secret belongs in the Keychain, not in the store).
