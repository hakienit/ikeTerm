---
name: host-store-step
description: Change the host's SQLite schema safely by adding a numbered migration step in src-tauri/src/host/store.rs, with a test on old data. Use for any new table, column or index in the host store.
---

# Host store step

The store applies the numbered steps it is missing in order, all in one transaction (IKE-365), and records the number done in `PRAGMA user_version`. So a step cannot count on an earlier one being committed, and holds no `BEGIN`, `VACUUM` or `PRAGMA`. A step that shipped is never edited: add a new one.

1. **Read the list of steps** in `src-tauri/src/host/store.rs` (the doc comment above it explains the rule) and the last step's style. Add the new step at the end; the number is its position.
2. **One change per step,** idempotent against a database that already has the step's effect only if the neighbours are. SQL stays plain: no feature newer than the bundled `rusqlite`/SQLite supports.
3. **Data that exists.** A new column on a table with rows needs a default or a back-fill in the same step. Say what happens to rows written by the older version.
4. **Older binary, newer database (the floor rule, from step 28).** Every step from 28 writes a `store_floor(step, floor)` row: the lowest host version (its step count) that may still open the store after it. An older host opens a newer store only if every step it does not know has a floor row and the highest floor is at most its own step count; then it runs no step and leaves `user_version`. A step that holds a ceiling, a void, a revocation, a kill-switch, an audit chain or any guard input, or that does INSERT OR REPLACE on a table an older host also writes, **must raise its floor to its own number** (an older host then refuses it: `newer`). Adding a table, a nullable column or an index on a new table does not need to. Say which in the ticket and test both sides (see the rules above `MIGRATIONS` in `store.rs`). The rule is frozen once a release carries step 28.
5. **Wire types.** If the change reaches the app, update `host_proto/` and its `tests.rs` round-trip, and the TypeScript type, in the same ticket.
6. **Test.** Follow the existing migration tests (a database opened at an old `user_version`, then migrated): assert the old rows survive and the new column or table works. A test that only opens a fresh database proves nothing.

## Run

```
cargo test --manifest-path src-tauri/Cargo.toml --lib <migration test name>
cargo clippy --manifest-path src-tauri/Cargo.toml --no-default-features --lib --bin iketerm-host -- -D warnings
```

Security flag: yes when the step stores a secret, a token or a grant (the secret belongs in the Keychain, not in the store).
