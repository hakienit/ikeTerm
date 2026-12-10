---
name: task-split
description: Split an approved ikeTerm spec into tasks by owner with disjoint files and full contracts, so engineers and QA start at once. Use after the spec gate.
---

# Task split

Output one list. Each task has:

- **Owner**: `rust-engineer`, `frontend-engineer`, `qa-engineer`, or the EM (docs, scripts, CI).
- **Files**: exact paths. No file appears in two tasks. If two owners need one file, the EM edits it or the task is split by section.
- **Covers**: the AC numbers it satisfies.
- **Instructions**: enough to start without asking.
- **Tier**: `mechanical` (haiku), `standard` (sonnet), `critical` (opus).
- **Security flag**: yes when the task touches secrets, grants, auth, remote hosts, the sandbox, extensions or spawns commands.

## Contracts in full

For a Tauri command or host event: name, argument types, return type, error cases, and the TypeScript type that mirrors it. Rust and frontend code against the same text. For a lib module: exported functions and their types.

## Order

- Independent tasks run together: both engineers and QA (tests from the contract).
- A task that needs another's output is marked `after <task>`.
- Docs, `HANDOFF.md` and `PLAN.md` updates go last and belong to the EM.

## Check before returning

Every AC is covered by one task and one test. Every file has one owner. The checks for the change are named: the one `.check.ts`, the one e2e spec or `cargo test` filter, clippy.
