# P0 Technical Architecture v2: the Architecture Proposal for ikeTerm v3.0 (IKE-286)

Draft of 2026-12-11, written by the architect for the owner's approval before V1 (IKE-287) starts. It follows `docs/v0-5-architecture-proposal-spec.md` (R1 to R15, AC1 to AC22, decisions D-V05-1 to D-V05-6). **It builds nothing.** No source file, schema, wire name, event kind, UI string or test changes with it; `PROTO` is untouched and the host store gets no step.

**How to read it.**

- Every path is from the repository root. `file:line` was opened on 2026-12-11; a fact taken from another document without reopening the code says "(from <doc>)". A name that does not exist yet is "none yet". Notation is the glossary's: a Rust type with its file, `table:`, `wire:`, `event:`, `cap:` (V0-1 section 3).
- **[security-reviewer]** marks a part that fixes a boundary V1 to V10 will build (R6, R8, Policy, Giao lại, Audit). The spec asks `security-reviewer` to read those parts.
- **Architect's choice** marks a design decision of mine, with the alternative I dropped. The owner may reverse any of them.
- Three lists of "D" exist and are never mixed: **plan D1 to D15** (`docs/product-goal-v3-plan.md` section 3), **security rule 1 to 15** (`docs/product-goal-v3-security.md` section D1), and the **discovery** labels (`docs/product-goal-v3-discovery.md`). V0 has its own D-V01, D-V02, D-V04 and D-V05 series.
- The words are the glossary's: **Việc** (work item), **Lượt giao** (execution, today's host `Task`), **lần chạy** (attempt, today's host `Execution`), **lần chạy quy trình** (workflow run), **phiên terminal**, **phiên Claude**, **phiên nền**, **Role** (agent definition), **Đội** (team), **Giao lại** (delegation). Three words are **open** and stay English until the owner fixes them at V2 or V9: **department**, **lead**, **policy**. "Agent instance" and "project" are English on purpose and get no Vietnamese word (D-V05-1, D-V05-6).
- The state machines are `docs/v0-4-state-machines-spec.md`, cited by table and row id (A, L, N, P, S, W, GT, C1, C2, RE) and never copied. The glossary and the event table stay in `docs/guide/02-kien-truc.md` ("Từ vựng" and "Sự kiện của host"), where `scripts/glossary.check.mjs` reads them; this document points at them.

## Frame and inherited decisions

**Purpose** (discovery section 7): "Mostly a consolidation, not new design. New parts: envelope ids, host id, queue, retry and recovery semantics, work item to execution relation." To that the PM's later decisions add departments and leads (plan D6 a), a graph engine (plan D7 a), policies that start work without a per-run approval (plan D9), and an audit record apart from the event log (plan D11). Envelope ids and host id are built (V0-2, V0-3); this document places them.

**What it is not.** Not a design of V1 to V10: no table definitions, no command signatures, no screens. The architect of V1 (IKE-287) and of V2 (IKE-288) design those from the target model below.

### Source table

All 29 files of `docs/*-spec.md` on 2026-12-11. "Depth" says how much I read in this session.

| Spec file | What this document takes from it | Depth |
| ---- | -------------------------------- | ----- |
| `docs/p0-host-spec.md` | Host process, transport and token (5.1), frame (5.2), commands and `proto` rule (5.3, 5.6), terminal state machine (6), output ring (7), event log (8), host lifecycle and upgrade (9, 9.5): Daemon, Session, Event Protocol | sections 4 to 9 |
| `docs/p1-agent-ops-spec.md` | The host-owned `Task` and `Execution` model (section 4), store (5), additive compatibility (7): Execution | headings only; the model is taken from the code |
| `docs/p2-runtime-adapter-spec.md` | The adapter contract (section 4), Claude headless and interactive (5): Agent Runtime, R6 | headings only; the contract is taken from `src-tauri/src/host/runtime/mod.rs` |
| `docs/p3-orchestrator-spec.md` | The `Grant` as delegation contract (4), Plan (5), orchestrator (6), placement (7): Execution, Giao lại | headings only; facts from the code |
| `docs/p4-workflow-spec.md` | Host-owned workflow schema v2, engine reusing Task, Grant, Gate; decision 3: a repo's own `.claude/workflows/*.js` stays read-only and runs in the user's phiên Claude: Execution, R7 | sections 1 to 3 |
| `docs/p5-remote-host-spec.md` | `iketerm-host proxy` over SSH, several hosts keyed by the Desktop's `hostId`, `Placement.host`, no credential sent to a remote host: Daemon (V8), R8 | section 4 |
| `docs/p6-extensions-spec.md` | Extensions as WASM, permissions approved at install, reactions: R8 row "extension" | headings only |
| `docs/p7-api-spec.md` | Local HTTP API with hashed tokens that only files proposals: Event Protocol outside boundary | title only (facts from security A and discovery) |
| `docs/p7-bot-spec.md` | The in-app bot, where the Internal Agent attaches (V6) | title only |
| `docs/p7-phone-bot-spec.md` | Discord bot by long polling: outside boundary; superseded in part by H3 | title only |
| `docs/p7-phone-web-spec.md` | Phone page, pairing, PIN: R8 row "phone page" | title only (facts from `src-tauri/src/host/tasks/phone_web.rs`) |
| `docs/p9-spec.md` | Sub-task proposals, repo notes, resume, least-busy host: Execution, Giao lại today | not read (facts from discovery 3.6, 3.7) |
| `docs/webhook-spec.md` | Inbound webhook port that wakes a monitor: outside boundary | title only |
| `docs/desktop-identity-spec.md` | The Desktop's Ed25519 key and proof: R8 row "Desktop to host" | title only (facts from H5 spec section 2) |
| `docs/monitor-host-spec.md` | Monitors and approved rules on the host: the pattern for a Policy | title only (facts from `src-tauri/src/host/tasks/monitors.rs`) |
| `docs/h2a-env-spec.md` | Allowlisted environment for every run: R8 row "run to host" | sections 1 and 2 head |
| `docs/h2b-gated-push-spec.md` | No forge credential in a run; push is a host operation behind a gate: R8, never-pre-approved list | section 1 and 2 head |
| `docs/h2c-read-fence-spec.md` | Read fence: project, worktree, toolchains, account folder: R8 row "run to host" | sections 1 and 2 |
| `docs/h3-bot-approval-spec.md` | Chat may ask, reject and stop; approval only by PIN or in the app: R8 row "chat" | section 1 |
| `docs/h4-key-store-spec.md` | Tokens in the OS key store: R8 row "Keychain" | sections 1 and 2 head |
| `docs/h5-host-roles-spec.md` | Role-scoped connections, per-run hook credential: Daemon, R8 | sections 1 and 2 |
| `docs/h6-release-integrity-spec.md` | Updater key password, pinned actions, dependency audit: R8 row "release" (built, not committed) | section 1 |
| `docs/v0-1-glossary-spec.md` | The words and the notation (sections 3, 8), the name list of its AC14 | sections 1 to 8 |
| `docs/v0-2-ids-spec.md` | Event id, `hostUid`, `corr`, `cause`, repo id (sections 9, 10) | sections 1 to 3 head, 8 to 10 |
| `docs/v0-4-state-machines-spec.md` | Tables A, L, N, P, S, W, GT, C1, C2, RE; guards G0 to G6; actor classes (7.1); host start (8) | whole |
| `docs/v0-5-architecture-proposal-spec.md` | The requirements of this document | whole |
| `docs/review-pr-spec.md` | `review.read`, `review.diff`, `review.pr_create` under cap `review`, Desktop only; the host commits, makes a branch, pushes and opens a PR after a confirmation; refused while any run works in the repo; never commits straight to the default branch | whole |
| `docs/source-control-spec.md` | Nothing: a Desktop panel with no host contract | title only |
| `docs/ui-redesign-spec.md` | Nothing: appearance, no architecture | title only |

### Decisions that bind this design

| Source (namespace) | Decision, one line | Binds | Recorded in |
| ------ | ------------------ | ----- | ----------- |
| plan D1 (IKE-271, built) | A host that cannot fence a run refuses work the Desktop did not start by hand; one allow switch per host, off by default | Agent Runtime, Execution (G3), V1 step 5, V4, V9 | plan only (no `PLAN.md` line) |
| plan D2 (H2a to H2c, built) | A run reaches the project and toolchains only, no credential, environment from an allowlist, push is a gated host operation | Agent Runtime, R8 | plan only; specs H2a to H2c |
| plan D3 (H3, built) | Chat only asks, rejects and stops; approval by PIN on the phone page or in the app | R8, actor class Phone | `PLAN.md` section 6 (IKE-275) |
| plan D4 (H4, built) | Tokens in the OS key store | R8 row "Keychain" | `PLAN.md` section 6 (IKE-276) |
| plan D5 | A thin Việc: board, list, backlog, detail; not a full tracker | target model T1 | plan only |
| plan D6 (a) | Departments, leads, full lifecycle; against the recommendation | T3, R7, V2 | plan only: line written in R15 |
| plan D7 (a) | A new graph engine; against the recommendation | T8, V4, V5 | plan only: line in R15 |
| plan D8 (b) | Clean the runtime contract and add a conformance test; no second runtime | Agent Runtime, R6, V10 | plan only: line in R15 |
| plan D9 | Policies may start work without a per-run approval; never pre-approved: force-push, deploy or release, policy changes, extension install; secrets gated; no Giao lại during a run until after V2, then only through the host | T4, T5, V9 | plan only: line in R15 |
| plan D10 | Skip Telegram | V7 | plan only |
| plan D11 (b) | Decisions kept one year, apart from the event log | T6, Event Protocol | plan only: line in R15 |
| plan D12 (a) | Extensions: content hash and permission diff now, signatures later; third-party code WASM only | V10, R8 | plan only |
| plan D13 (H6) | Updater key password, actions pinned by hash; OS code signing later | R8 row "release" | `PLAN.md` section 6 (IKE-290) |
| plan D14, D15 | Real-use checks in parallel; V1 is the first build phase | order (R13) | plan only |
| security rules 1 to 15 | The baseline every phase meets | R8, every row of R10 | `docs/product-goal-v3-security.md` section D1 |
| H5 (IKE-277, built) | A connection's role comes from what it proved: Desktop, hook of one run, read-only | Daemon, R8 | `PLAN.md` section 6 |
| D-V01-1 to D-V01-6 | The words Việc, Lượt giao, lần chạy, phiên terminal/Claude/nền, Role, Đội, Giao lại | the whole document | `docs/v0-1-glossary-spec.md` section 8; the guide |
| D-V02-1 to D-V02-4 | UUID v4 host id and event id; a copied folder keeps its id (V8 handles it); repo id from normalised `origin`, else the main worktree's path, never stored; `corr` and `cause` defined, unused | ids (T7), Event Protocol | `PLAN.md` section 6 (IKE-279, IKE-280) |
| D-V04-1 to D-V04-7 | Six Việc statuses; Desktop and paired phone close a Việc; a failed lần chạy only marks "cần bạn"; "bị chặn" is a flag; availability declared (C1) and derived (C2); no close while a lần chạy goes; the phone may only close (Đã hủy and reopen are the Desktop's) | T1, T2, R5 | `PLAN.md` section 6 (IKE-281) |
| D-V04-8 (security default) | A close from a paired phone never counts as approval of anything else; a later rule, workflow or check treats Xong as approval only when `decided_by = desktop` | T5 (what triggers a rule, V1), V4, V9 | `docs/v0-4-state-machines-spec.md` section 11; `PLAN.md` section 6 (IKE-281, unnumbered) |
| D-V04-9 (EM default) | A close from the phone needs the PIN; a Việc may be closed from `doing` as well as from `review` | R8 row "phone page", T1 | `docs/v0-4-state-machines-spec.md` section 11; `PLAN.md` section 6 (IKE-281, unnumbered) |
| D-V05-1 | Agent instance derived from the lần chạy; no table | T2 | the V0-5 spec; line in R15 |
| D-V05-2 | The local host owns the Việc; a remote host only runs Lượt giao; the Desktop coordinates hosts in V1 to V7, the local host from V8 | Desktop, Daemon, T1 | the V0-5 spec; line in R15 |
| D-V05-3 | A workflow is a template a department uses to make a lần chạy quy trình; it stays in the repo and the host | R7 | the V0-5 spec; line in R15 |
| D-V05-4 | V4 first on the stage model; the graph engine of V5 takes a stage chain as a special graph | R13 | the V0-5 spec; line in R15 |
| D-V05-5, D-V05-6 (EM defaults) | One document; a project is a repo in V1 and V2 | this file, T7 | the V0-5 spec |
| p4 decision 3 | A repo's `.claude/workflows/*.js` is read only and runs in the user's phiên Claude; ikeTerm never writes a repo's `.claude/` | R7 | `docs/p4-workflow-spec.md` section 1 |
| CLAUDE.md rules | Never push, merge or delete a branch by itself; no API key; polling; three OS; secrets only in the key store | every layer | `CLAUDE.md` |

Also open from the plan, not decided here: which product the owner meant by Jira's "multi-protocol agent factory" (plan section 3, last line).

### The eleven questions of discovery section 7

| Question | The answer | Cited source |
| -------- | ------ | ------ |
| 1 Agent Instance a record or an execution with an agent id | Derived from the lần chạy; a record only at the V9 threshold (T2) | D-V05-1 |
| 2 Where the Việc lives; which host owns it | The local host | D-V05-2 |
| 3 Is a project more than a repo | No, in V1 and V2 | D-V05-6 |
| 4 Control plane for several hosts | The Desktop until V7, the local host from V8 | D-V05-2 |
| 5 Event storage, audit retention | JSONL log stays (30 days, 200 MB); decisions one year in an audit record apart (T6) | plan D11 |
| 6 Where a headless run's transcript lives; who reads it | **Decided by the PM (O1 c, 2026-12-11):** one file per lần chạy in the host's data folder, secret-filtered before storage, size cap, retention period; the Desktop reads it; bot and phone read the filtered text only where the owner turned it on for that repo (default off) | Session (V3 builds it, V7 the channel side) |
| 7 A runtime besides Claude | None; a clean contract and a conformance test (R6) | plan D8 (b) |
| 8 What a policy may pre-approve | Anything outside security rule 12's list (T5) | plan D9, security rule 12 |
| 9 Mid-run delegation | Not before V2 is done; then only through the host (T4) | plan D9 |
| 10 Stage model as canonical contract | No: a graph engine, with a stage chain as one kind of graph | plan D7 (a), D-V05-4 |
| 11 May an unfenced host run unattended work | Monitor rules, V1 column rules and the other unattended starts only with the per-host allow switch; a V9 policy never (T5) | plan D1; security B1 row 1 item 5 |

## The two lists of six

The ticket's six layers (the sections below) carry v3.0's six layers of `docs/product-goal-v3.0.md` section 2 as follows.

| v3.0 layer | Carried by | Today |
| ---------- | ---------- | ----- |
| Human Command (Desktop UI, Internal Agent, bots, API, mobile) | **Desktop** layer, and the outside boundary of **Event Protocol** (phone page, Discord, local API, in-app bot) | built except Telegram (plan D10: skipped) and a command palette |
| Intelligence (planning, context, agent selector, decomposition, decision, evaluation) | None yet as engines. They attach in **Execution** (the Plan proposer, `src-tauri/src/host/plan.rs`, and the orchestrator) and read **Agent Runtime** results; the Internal Agent is the in-app bot (V6). This document designs none of them | Plan proposal and evaluation figures (`src-tauri/src/host/evals.rs`) only |
| Organization (registry, teams, assignment, delegation, capability, lifecycle) | The target model: agent definition (T2), Đội and department (T3), Giao lại (T4), availability C1; stored by **Daemon** | none yet beyond `Role` |
| Execution (orchestrator, workflow engine, sessions, adapters, dispatcher, worktrees, daemon) | **Execution**, **Session** and **Agent Runtime** layers | built; dispatcher (queue) V3, host worktrees V8 |
| Infrastructure (hosts, scheduler, supervisor, storage, events) | **Daemon** (host, store, remote hosts, queue, control plane) and **Event Protocol** (event log) | built for one host at a time |
| Governance and Intelligence Feedback (permissions, approvals, audit, evaluations, analytics, memory) | Cross-cutting: roles of a connection (Daemon), `Grant` and gates (Execution), Policy (T5), audit record (T6), quality checks (V4), repo notes (`src-tauri/src/host/tasks/notes.rs`) as memory | partial: no policy, no audit apart, no system-run checks |

## Desktop

**Responsibility.** The window: it shows, asks the person and proves who the person is (its key). It holds UI state and the person's own choices. It never runs a terminal or an agent (guide, "Hai tiến trình"), never decides for the person, and from V1 never carries out a board action or a column auto-run itself.

**Today.**
- Webview: `src/` (React 19). Pure libs in `src/lib/`: `src/lib/taskBoard.ts` (the board of tabs, `Column` at `:9`, `Card` at `:12`), `src/lib/boardColumns.ts` (configurable columns with a handler, `BoardColumn` at `:12`), `src/lib/framework.ts` (Desktop twin of `Role` at `:11`, `Binding` of a role to a repo agent at `:57`), `src/lib/session.ts` (`SavedSession`, the saved layout), `src/lib/useWorkflowRuns.ts`, `src/lib/useHostTasks.ts`, `src/lib/hostTasks.ts`, `src/lib/remoteHosts.ts`, `src/lib/assign.ts`, `src/lib/tickets.ts`. Components: `src/components/AgentsBoard.tsx`, `src/components/HostTasksView.tsx`, `src/components/WorkflowRunsView.tsx`, `src/components/HostTimelineView.tsx`, `src/components/settings/WorkflowCanvas.tsx`, design system `src/components/ui/`.
- Board actions run in the Desktop: `deliver` (`src/App.tsx:912`) pastes into a tab or makes a worktree and a tab; the host gets only a mirror Lượt giao (`mirrorTask`, `src/App.tsx:734`); the auto column is read in the Desktop (`autoColumn`, `src/App.tsx:1117`). So they stop when the app closes.
- Rust side of the app: `src-tauri/src/pty_host.rs` (Tauri commands that forward to a host, for example `role_save` at `:1276`, `workflow_save` at `:1291`; the `HostLink` keyed by the Desktop's `hostId`), `src-tauri/src/remote_hosts.rs` (`RemoteHost`, the Desktop's list of hosts), `src-tauri/src/git/worktrees.rs` (worktrees are made only here), `src-tauri/src/accounts.rs`, `src-tauri/src/keychain.rs` (shared with the host), `src-tauri/src/library.rs`, `src-tauri/src/activity/workflows.rs` (reads the run files of a repo's own workflows for the Agents flow).

**Added in V1 to V10.**
- V1: one board over Việc (columns reuse `BoardColumn`), a detail page, backlog and list views, "my work" filter; board actions become host commands (`wire:wfrun.start`, `wire:execution.start`, and Việc commands under a new cap, none yet); the auto column becomes a host rule and the Desktop timer is removed once the host path is shown equal; the "cần bạn" mark is read from the host.
- V2: Agent Board, Đội and department screens, an assignee picker (person, agent, Đội, workflow use); the Role editor also edits the definition record (T2) under a new cap.
- V3: Home screen, one operations view, the queue.
- V4: a per-repo editor of check commands (stored on the host, outside the worktree), check results on the Việc.
- V5: the run canvas from real events and a graph editor (reuse `@xyflow/react` and `src/components/settings/WorkflowCanvas.tsx`).
- V6: the in-app bot (`src/components/BotChat.tsx`) shows proposals built with read tools.
- V7: channel settings only.
- V8: the Desktop **stops** choosing a host for a Lượt giao, merging lists from several hosts and picking the least busy one; the local host does it. The Desktop keeps its own terminal links to remote hosts (attach, output) and the editor of the host list, whose data moves to the local host. **Architect's choice**; dropped: relaying every remote terminal's output through the local host (double traffic, a second process in the output path).
- V9: one list of standing approvals (rules, policies, paired phones, accepted Desktops, API tokens; security rule 10) and the effective mode of a run.
- V10: an extension update shows a permission diff; each runtime shows its capabilities and whether a fence holds for it on this host.

**Stays Desktop-only, with the reason.** UI state, view choices and the saved layout (`SavedSession`): they describe one window, and no rule reads them. The Desktop's own key (`desktop-keys/`): it proves the person and must not live where the host or a run could use it. The remote host list until V8: only the Desktop dials SSH before then. Everything a rule or a board action needs (Việc, column rules, assignments, definitions, Đội, departments, policies) lives on the host so that it works with the app closed (plan 2.1; discovery V1 steps 4 and 5).

**Boundary with the next layer (Daemon).** Desktop to host: wire commands over the socket or pipe (`wire:hello`, `wire:desktop.prove`, then every command `src-tauri/src/host/roles.rs` lists as `Need::Desktop`), sent by the Tauri layer in `src-tauri/src/pty_host.rs`. Host to Desktop: pushed frames (terminal output and state, the `wire:task.watch` stream), turned into Tauri events (`pty-data:<id>`, `task-event`, `host-lost`) for the webview. The webview never touches the socket (p0 section 4).

## Daemon

**Responsibility.** "Host and Daemon are one thing here" (discovery 4.2): one `iketerm-host` process per data folder, alive with the window closed. It owns the host store and the event log, decides the role of each connection, runs terminals, runs and supervises lần chạy, and from V1 owns every Việc and the rest of the target model (D-V05-2). It never decides for a person and never runs a command from an agent's answer.

**Today.**
- One per folder: `host.lock` taken first (`src-tauri/src/host/lifecycle.rs:158`); stable id in `host.uid` (`:50-128`); `host.json` rewritten at each start. Binary `src-tauri/src/bin/iketerm-host.rs`; login autostart `src-tauri/src/host/autostart.rs`; process detach `src-tauri/src/host/detach.rs`; transport `src-tauri/src/host/transport.rs`; SSH entry `src-tauri/src/host/proxy.rs`; Desktop keys `src-tauri/src/host/desktops.rs`.
- Roles of a connection (H5): `need` is one exhaustive match (`src-tauri/src/host/roles.rs:26-115`): Desktop (proven key), Hook (one run's credential, `wire:runtime.event` only), Read (token only).
- Host store: `host.db`, SQLite, `MIGRATIONS` with **27 steps** (`src-tauri/src/host/store.rs:12-267`), each in its own transaction, `user_version` counts them (`:577-586`). Rule: a shipped step is never edited; a new step is added (`:11`). **A database made by a newer host is refused, not touched** (`:578-580`); the host then runs terminals without Lượt giao, workflows, monitors or the phone page (`src-tauri/src/host/lifecycle.rs:178-179`). Ids of host records are `<prefix>-<12 hex>` (`new_id`, `src-tauri/src/host/store.rs:316-321`), unique in one host.
- Several hosts: each host runs alone; the Desktop drives each one (p5 4.3). `Placement.host` accepts only `local` in the orchestrator (`src-tauri/src/host/tasks/orchestrator.rs:111-112`).

**Added in V1 to V10.**
- V1: store steps from 28 on: the Việc, its link from a Lượt giao, the column rules, the audit record (T6). Host commands for the Việc under a new cap, each with its line in `need` (the match forces it).
- V2: steps for the definition record and its versions, Đội, department and workflow uses; the agent fields on a lần chạy.
- V3: a host-wide queue (Execution) stored in the store so it survives a restart.
- V8: the control plane: the local host dials remote hosts with the same `iketerm-host proxy` transport the Desktop uses today, keeps the list of remote hosts (with each one's `hostUid` and pinned key), places Lượt giao by rule, makes worktrees on the host, merges timelines by (`hostUid`, event id). Two hosts with one `hostUid` (a copied folder, D-V02-2) are detected here and the second is refused until the person renews its id.
- V9: steps for policies and Giao lại.
- Every phase: a new command has a role line in `need`; nothing is `Need::Read` unless it moves nothing and carries no user text (H5's rule).

**Boundary with the next layer (Agent Runtime).** Daemon to runtime: `Registry::start` with a `RunRequest` (`src-tauri/src/host/runtime/mod.rs:81`) after `admit` and the grant compose (`src-tauri/src/host/tasks.rs:454`, `src-tauri/src/host/grant.rs:91`); `RunHandle::cancel`. Runtime to Daemon: `RunEvent`s into a `RunSink`, and for an interactive run the hook's `wire:runtime.event`, which the hook credential limits to its own run (`RuntimeAdapter::hook_owner`, `src-tauri/src/host/runtime/mod.rs:274`).

## Agent Runtime

**Responsibility.** Start one lần chạy of one runtime from a `RunRequest`, report what happens as `RunEvent`s, stop it on `cancel`, and say what it can do (`AdapterCaps`). It knows nothing of Lượt giao, the store or the wire (`src-tauri/src/host/runtime/mod.rs:3-5`). It must never widen what the host asked for, never run without its fence when the host asked for one, and never put a secret, a prompt or an environment value into an event.

**Today.** `RuntimeAdapter` (`src-tauri/src/host/runtime/mod.rs:263`), `RunRequest` (`:81-117`), `RunEvent` (`:167-181`), `Outcome` (`:157`), adapter phase `RunState` (`:149`), `AdapterCaps` (`:213-221`: modes, resume, structured usage, permission rules; no "fenced"), `Guard` keeps "exactly one `Finished`, and it is the last event" (`:7-9`, `:280-312`), `Registry::standard` registers Claude Code and, in debug builds, the fake runtime (`:327-333`). Claude: `src-tauri/src/host/runtime/claude.rs`, `src-tauri/src/host/runtime/claude/interactive.rs`, `src-tauri/src/host/runtime/claude/sandbox.rs` (the fence; `HOST_FILES` at `:32`; `state` at `:224`, `fences` at `:321`), `src-tauri/src/host/runtime/claude/envallow.rs` (H2a), `src-tauri/src/host/runtime/claude/agentfile.rs`. Fake: `src-tauri/src/host/runtime/fake.rs`; tests `src-tauri/src/host/runtime/tests.rs`. Grant check and compose: `src-tauri/src/host/grant.rs` (`validate` `:27`, `compose` `:91`).

**Added in V1 to V10.**
- V2: a lần chạy names its agent definition and version (T2); the definition's ceiling joins the composition (definition ceiling, then `Grant`, then the run's own settings; widening refused), where an absent field of a configured definition means nothing (T4 explains why today's `compose` cannot be used as it is).
- V4: none in the adapter (check commands are host operations, Execution).
- V9: a host tool a run may call to ask for a Giao lại (T4), served by the host and never by the adapter.
- V10: the contract of R6: neutral fields, `can_fence` in `AdapterCaps` (the fence itself stays host state), the environment built by the host, the conformance test. A second runtime only if the owner decides plan D8 (c).

**Boundary with the next layer (Session).** An interactive or terminal lần chạy runs in a phiên terminal: the adapter calls `SessionHost::spawn`, `kill` and `state` (`src-tauri/src/host/runtime/mod.rs:232-238`), implemented by the host's terminals. The runtime's own conversation id comes back as `RunEvent::Started.runtime_session` (the phiên Claude). A headless lần chạy uses no phiên terminal.

## Session

**Responsibility.** Hold each phiên terminal (a PTY and its child) so it outlives the window, keep its output in a ring for replay, and report its state. It never writes terminal output into the event log (`docs/p0-host-spec.md` 7, 8) and never decides whether a terminal may start (that is the role check of the Daemon).

**Today.** The three kinds the glossary separates:
- **phiên terminal**: `Session` (`src-tauri/src/host/session.rs`), output ring (`src-tauri/src/host/ring.rs`, 4 MB by p0 section 7), replay hygiene (`src-tauri/src/host/replay.rs`), `SessionInfo` (`src-tauri/src/host_proto/msg.rs:1112`), wire `wire:spawn`, `wire:attach`; events `event:session.spawned`, `event:session.exited`. No table: a phiên terminal is live state plus events. It does not survive a host restart (V0-4 section 8).
- **phiên Claude**: the runtime's conversation id, `Execution.runtime_session` and `Execution.claude_session` (`src-tauri/src/host_proto/task.rs`); Claude's status per tab, `event:agent.status` (`src-tauri/src/host/agentwatch.rs`).
- **phiên nền**: a Claude `--bg` session, seen by the Desktop only (`BackgroundSession` in `src/types.ts`).
- The saved layout (`SavedSession`, `src/lib/session.ts`) is not a session of any kind: it is the Desktop's.

**Added in V1 to V10.**
- V1: none (the detail page of a Việc links to the phiên terminal of a lần chạy that has one).
- V2: the phiên terminal of a lần chạy shows its agent, Đội and Việc (fields read from the lần chạy, not stored on the session).
- V3: the operations view lists phiên terminal and headless lần chạy together.
- V8: a remote host's phiên terminal is still attached by the Desktop directly (Desktop section, V8).
- V3: **the transcript of a headless lần chạy** (PM decision O1 c, 2026-12-11). One file per lần chạy in the host's data folder, with a size cap and a retention period like the event log's. The folder is added to `HOST_FILES` (`src-tauri/src/host/runtime/claude/sandbox.rs:32`), so a fenced run cannot read the transcripts of other repos. The host filters secrets **before** it writes (the same filter for every reader; nothing raw is kept). [security-reviewer] The filter catches: the exact value of every secret the host holds (key store entries, hook credentials, API tokens, phone device tokens, the host token); known token shapes (`ghp_`, `github_pat_`, `sk-ant-`, `AKIA`, `xox`); JWTs; PEM blocks; `user:pass@` in URLs; `Bearer` headers; `KEY=value` where the name says secret, token or password; and the base64 and JSON-escaped forms of all of these. Read by the proven Desktop on the Việc detail page; never through a `Need::Read` connection; never fed to a model unframed (security rule 7). V7: bot and phone read the filtered text of a repo only after the owner turned that repo's switch on at the Desktop (off by default; scoped by the repo's approved folder path, never its repo id; the switch is a Desktop-only setting and an audit row); they see the **assistant's text only**, never tool results; a phone read needs the PIN; each bot or phone read is an audit row. **Residual risk the owner accepts with O1 c:** an injected run can encode a project secret past any filter, and Discord is reached by the host, outside the run's network fence. `security-reviewer` reviews the V3 storage design and the V7 channel design again.

**Boundary with the next layer (Execution).** A terminal or interactive lần chạy is bound to its phiên terminal by `Execution.session`; its end comes from the phiên terminal's end (`session_exited`, V0-4 N4), its start from `session_running` (N2). Execution asks Session through `SessionHost` (Agent Runtime) or the host's `spawn` and `kill`.

## Execution

**Responsibility.** Carry out what a person or an approved rule decided: create Lượt giao, start and end lần chạy, run Plans and lần chạy quy trình, make and settle gates, and from V1 relate all of that to a Việc without ever setting its status (G0). It never approves, never starts work a decision does not cover, and never retries outside a written retry policy.

**Today.**
- Types: `Task` (`src-tauri/src/host_proto/task.rs:111`), `Grant` (`:146`), `Gate` (`:180`), `Step` (`:281`), `Placement` (`:310`), `PlanLink` (`:321`), `RunLink` (`:329`), `Plan` (`:342`), `Execution` (`:360`); `Role` (`src-tauri/src/host_proto/workflow.rs:23`), `Stage` (`:94`), `Workflow` (`:113`), `WorkflowBundle` (`:141`). Tables `table:tasks`, `table:executions`, `table:gates`, `table:plans`, `table:plan_steps`, `table:wf_roles`, `table:wf_workflows`, `table:wf_runs`, `table:wf_run_stages`, `table:wf_run_steps`.
- Code: `src-tauri/src/host/tasks.rs` (`observe` `:180`, `cancel_task` `:334` under the start lock `:337`, `startable` `:404`, `admit` `:454`, `refuse_unattended` `:508`, `gate_decide` `:518`, `sync_task` `:915`, `reconcile` `:950`), `src-tauri/src/host/tasks/orchestrator.rs`, `src-tauri/src/host/tasks/engine.rs` (`wfrun_start_by` `:157`, the snapshot of workflow and roles at start `:192`, `wfrun_resume` `:285`, "Nothing is retried" `:13`), `src-tauri/src/host/workflow.rs` (`validate_role` `:51`, `validate_workflow` `:101`, `roles_used` `:159`), `src-tauri/src/host/plan.rs`, `src-tauri/src/host/steprun.rs`, `src-tauri/src/host/tasks/subtask.rs`, `src-tauri/src/host/tasks/monitors.rs`, `src-tauri/src/host/tasks/push.rs`, `src-tauri/src/host/tasks/reactions.rs`, `src-tauri/src/host/tasks/review.rs` (`review.read`, `review.diff`, `review.pr_create`, cap `review`: the host commits what is uncommitted, makes a branch when on the default one, pushes through the hardened push of IKE-273 and opens a PR with the machine's `gh` or `glab`, after a confirmation, from the proven Desktop only; `docs/review-pr-spec.md` section 3; refused while any run works in the repo). With the workflow push gate (`tasks/push.rs`), these are the two places today where the host itself pushes, both through the one hardened push and both on a person's decision.
- States and transitions: V0-4 sections 4 to 6 (tables L, N, P, S, W, GT; re-entries RE1 to RE8; host start section 8).

**Added in V1 to V10.**
- V1: the Việc relation (R5); board actions and column rules start Lượt giao on the host, each with its own decider (G0, G3).
- V2: a Lượt giao or a step names an agent definition, an Đội or a workflow use; the definition ceiling composes with the `Grant`.
- V3: **the run queue** (under a new cap; `cap:queue` already names the proposal queue). A start that is decided but has no slot waits as a queued request in the store, holds no slot and makes no lần chạy until it is dispatched (N1 happens at dispatch). At dispatch the host checks L2's guard again (Việc not closed, grant, fence, policy still valid, host not stopping, **kill switch off**: an older V1 or V2 host may have opened the V3 store, since the queue does not raise the floor, and a kill switch set there did not empty the queue; *changed 2026-12-23, IKE-379: the queue raises the floor to 38 and 39, so no older host opens the store*) and refuses with a reason if it no longer holds. A queued request survives a restart; the restarted host re-reads policy and sandbox settings before it dispatches anything (security D2, row P1). A prompt is never sent twice: the lần chạy row is written before the adapter starts, and a crash between the two leaves N5 (`lost`), which is never re-sent by itself.
- V4: **check steps** on the stage model (D-V05-4): typecheck, lint, test and build run by the host as a host operation, fenced, in the worktree, from a check definition the person approved, stored outside the worktree; the result is the exit code and a digest of the output, never the agent's word. A stage may require its checks to pass.
- V5: the **graph engine** (T8). Every stage chain runs as a graph; conditions, joins, waits and **retry**. Retry policy, per node: a hard cap on attempts, only after outcome `failed` or `lost`, never after `cancelled` or `limit_reached`, never for an effect node without an idempotency key; each retry is a new lần chạy (L3, RE1) decided by the Rule of the approved run and written to the audit record.
- V8: placement by rule onto a remote host; a remote host only runs Lượt giao (D-V05-2); worktrees made on the host.
- V9: policies start work (T5); Giao lại through the host (T4).
- **Recovery**, all phases: a host start never approves, never starts and never moves a lần chạy back to running (V0-4 section 8). From V5 a retry policy may start a new lần chạy for a `lost` node after a restart, within its cap and under the narrower of the recorded and the current policy.

**Boundary with the next layer (Event Protocol).** Every transition writes the store first, then one event line (`EventLog::append`, `src-tauri/src/host/eventlog.rs:176`; `append_linked` `:183` carries `corr` and `cause`). From V1 a kind D transition also writes its audit row in the same transaction as the state (G5). Clients see the result as `wire:task.watch` pushes and as event lines.

## Event Protocol

**Responsibility.** The contract on the wire and in the log: framed JSON commands with caps, pushed events, the event envelope, and the audit record of decisions. It must stay compatible both ways (R9) and never carry terminal output, an environment value, a token or a full command line.

**Today.**
- Wire: `PROTO = 1` (`src-tauri/src/host_proto/msg.rs:10`); `Command` enum (`:38`); caps `tasks`, `runtime`, `delegation`, `workflows`, `extensions`, `monitors`, `review`, `webhook`, `queue`, `api`, `phone`, `phone.approve`, `phone.web`, `events.page`, `sandbox`, `secrets`, `wfrun.resume`, `eval.stats`, `notes`, `host.load`, `desktop.proof`, `roles` (`:382-424`); `Hello` (`:437`), `HelloOk` (`:1134`, carries `host_uid` since V0-3). Frames: `src-tauri/src/host_proto/frame.rs`; token and `HostInfo`: `src-tauri/src/host_proto/auth.rs`; Desktop proof: `src-tauri/src/host_proto/proof.rs`.
- Log: `events/YYYY-MM-DD.jsonl`, envelope `{ v, id, seq, ts, host, hostUid, session, type, data }` plus optional `corr` and `cause` (V0-2), 30 days and 200 MB (`src-tauri/src/host/eventlog.rs:27`), `tail` `:231`, `page` `:254`, `prune` `:307`.
- The 17 v3.0 event names against host kinds: the table "Sự kiện của host" of `docs/guide/02-kien-truc.md` (pointer, not copied).
- No audit record apart from the log: "The event log stays the audit trail" (`src-tauri/src/host/store.rs:4`).

**Added in V1 to V10.**
- V1: `corr` gets its first meaning: the Việc id on every event of a Lượt giao linked to it (architect's choice; dropped: a new `item` key inside `data`, which readers would search one family at a time). `cause` gets one: the event id of the decision that caused a start. `item.*` event kinds (V0-4 drafts) are fixed by V1. The audit record (T6) starts.
- V2: `agent.*` kinds for C1 transitions.
- V4: `cause` links a check result to the lần chạy it checked.
- V5: node events carry the node id; the canvas reads them.
- V8: events of a remote host are stored with that host's `hostUid`, never merged into the local audit record as local rows (security B1, remote row).
- V9: policy changes and Giao lại are audit rows.
- Each new command arrives with its own cap; each new field is optional.

**Boundary with the next layer (the outside: clients, other hosts, bots).** A Desktop (local socket or pipe, or SSH through `iketerm-host proxy`): `wire:hello` with the token, `wire:desktop.prove`. A hook: `wire:runtime.event` with its run's credential. The phone page: HTTP served inside the host process (loopback behind the user's own tunnel, or the home network when the user allowed it), `POST /v1/decide` with device token and PIN (`src-tauri/src/host/tasks/phone_web.rs:722`). The local API: HTTP with hashed tokens, proposals only (`src-tauri/src/host/tasks/api.rs`). Discord: outbound long polling, ask, reject, stop (`src-tauri/src/host/tasks/phone_ops.rs`). Inbound webhooks: port 47824 on 127.0.0.1, wake a monitor (`src-tauri/src/host/tasks/webhook.rs`). Extensions: WASM inside the host (`src-tauri/src/host/tasks/reactions.rs`). Another host: from V8, the local host as a client of the remote host's `iketerm-host proxy`.

## Target model

By D-V05-2 the **local host owns every entity below**; a remote host only runs Lượt giao. Ids: a new host record uses `new_id(<prefix>)` (`src-tauri/src/host/store.rs:316`), `<prefix>-<12 hex>`, unique in one host; across hosts it is named by the pair (`hostUid`, id). **Architect's choice**; dropped: UUID v4 for new records (two id styles in one store, and the host-local ids already work with the Desktop's (`hostId`, id) keys, p5 4.3). The prefixes below are proposals; V1 and V2 may rename them.

### T1. Việc

- **Purpose:** a unit of work the owner tracks, done by Lượt giao (plan D5 b: thin, not a full tracker).
- **Fields:** key, type (a fixed list: V1 picks it from discovery 3.5), parent (a Việc id), title, description, acceptance criteria, status (the six of D-V04-1), revision (raised by every status write, G5), priority, labels, assignee (T3: person, agent, Đội or workflow use), source link (tracker, ticket key, URL; no ticket text beyond the title), "bị chặn" flag and its reason (D-V04-4), `decided_by` of the last status write with the Desktop key fingerprint or the phone device id (G5), created and updated times.
- **Owner of the data:** host store (V1 steps).
- **Id:** `wi-<12 hex>` (none yet); human key `<PREFIX>-<n>`, a counter per host and a prefix the owner sets (V1 chooses the default). A Việc imported from a tracker keeps its tracker key only in the source link.
- **State machine:** V0-4 table A, re-entry RE6, guards G0, G4, G5, G6.
- **Built in:** V1.
- **Link:** a root Lượt giao names its Việc (the plan's `tasks.work_item_id`); steps reach it through their root (section "Việc and its execution"). Only local Lượt giao link until V8.
- **Relations:** many Lượt giao (R5); a parent Việc; a repo by its folder path, with the repo id as a label (T7); an assignee; audit rows (T6).

### T2. Agent: definition, availability, instance

- **Purpose:** a named, versioned description of an agent (today's `Role`), whether it may be given work (C1), and what it is doing (C2).
- **Fields of the definition:** today's `Role` fields (id, name, summary, instruction, model, effort, MCP hints, inputs, outputs, done, keys, skills; `src-tauri/src/host_proto/workflow.rs:23-56`) plus, from v3.0 6.2 as discovery 4.2 lists missing: version, runtime, tools allow and deny, permission ceiling (a `Grant`-shaped ceiling), budget (turns, cost, seconds), rules, memory configuration, delegation policy (data only until V9), output contract, evaluation criteria, availability (C1 state), Đội.
- **Where the new fields live.** **Architect's choice: in a record of their own, keyed by the Role id, reached by new commands under a new cap; the `Role` JSON keeps its shape.** Reason: `Role` is `deny_unknown_fields` (`src-tauri/src/host_proto/workflow.rs:22`), and the Desktop's Rust reads `wire:role.list` into that type (`src-tauri/src/pty_host.rs:1281`), so an old Desktop would fail on the whole list the day one role carried a new field, and an old host would refuse a new Desktop's `wire:role.save`. A separate record also means an old Desktop's `wire:role.save` cannot wipe a ceiling it does not know. Dropped: new optional fields inside `Role` (breaks old Desktops on every list).
- **Version:** an integer the host raises on every change of the Role or its record, never the client. A Role with no record is version 1.
- **Absent ceiling:** a Role with no definition record runs exactly as today (the run's `Grant` is the ceiling; V0-4 7.3 records this gap against security rule 4) and is shown as not configured; it cannot be given a Việc as an agent, because only an `available` definition (C1c) can, and C1b refuses `configured` without a ceiling.
- **Instance (D-V05-1):** derived; no table. A lần chạy names its agent with: agent definition id, definition version, Đội id (when it ran for one), the Việc reached through its Lượt giao, and the host (`hostUid`). From V9: the parent lần chạy of a Giao lại. C2 is read from these.
- **Threshold for a stored instance:** V9, the first time a Giao lại child must exist before its first lần chạy (assigned and waiting), must outlive one lần chạy (several attempts under one child), or must be paused on its own (v3.0 6.4 "Delegating" and "Paused" per instance). Then an instance record is added by a new store step and a column on the lần chạy; nothing is renamed.
- **Owner of the data:** host store; versions kept so a lần chạy can be read later (the run snapshot already keeps roles at start, `src-tauri/src/host/tasks/engine.rs:192`).
- **Id:** the Role id (a slug, `validate_role`, `src-tauri/src/host/workflow.rs:51`) plus the version.
- **State machine:** C1 (declared), C2 (derived).
- **Built in:** V2.
- **Relations:** a member of zero or more Đội; used by workflow steps (`WorkflowStep.role`) and by department workflow uses (R7); named by lần chạy.

### T3. Đội and department

- **Purpose:** an Đội is a named group of agent definitions with one lead; a department groups Đội under a lead and decides who runs which workflow (D-V05-3).
- **What a department is.** **Architect's choice: an entity one level above Đội.** Dropped: (a) a label on an Đội (discovery C3's option, cheap, but a label has no lead and cannot own workflow uses, which D6 a and D-V05-3 need); (b) an Đội with a flag (two meanings in one record).
- **Fields of an Đội:** name, lead (an agent definition id), members (agent definition ids), department (id or none), description.
- **Fields of a department:** name, lead (an agent definition id), description, its workflow uses (R7), the repos it works in (main worktree paths the person approved, each labelled with its repo id). It owns no workflow and no Role.
- **Lead:** an agent definition that may only **propose** (a Plan, an assignment inside its Đội or department, a Giao lại from V9); a person or a policy decides (security rule 2). The open word "lead" stays English.
- **Full lifecycle (D6 a):** availability is C1 per agent definition; activity is C2. An Đội or a department has no state machine of its own (none yet); it is active while it exists.
- **Owner of the data:** host store. **Id:** `tm-<12 hex>` and `dp-<12 hex>` (none yet). **State machine:** none yet for both; their members follow C1 and C2. **Built in:** V2. **Relations:** department has Đội; Đội has agent definitions; a Việc may be assigned to an Đội; a lần chạy names the Đội it ran for.

### T4. Giao lại [security-reviewer]

- **Purpose:** an agent hands part of its work to another agent inside limits the parent sets (v3.0 7.3).
- **The 11 fields of v3.0 7.3 against today:** parent agent (none yet: the parent lần chạy's agent fields of T2); child agent (none yet); delegation id (none yet); task scope (the child Lượt giao's prompt, as a Plan `Step` has); input context (the results of the steps it depends on, `{{prev}}`); allowed capabilities (`Grant` allow, deny, modes, runtimes, `src-tauri/src/host_proto/task.rs:146-175`); permissions (`Grant` permission modes, dirs); resource budget (`Grant` limits; today copied, not shared); deadline (only `max_seconds`; no date); completion criteria (the Role's `done` text, never checked); output contract (the fixed step schema of `src-tauri/src/host/steprun.rs`).
- **Stored:** parent (lần chạy and agent), child (Lượt giao and agent), scope, capabilities as the composed grant, budget as a share of the parent's remainder (shared, not copied: security rule 5), deadline as a time no later than the parent's, completion rule, output contract, `decided_by` (a person or a policy) and the time.
- **Rule (plan D9):** no Giao lại during a run until V2 is done; after that, only through a host tool the run calls with a structured request. The host creates the record and composes the child's grant against the parent's **effective** set, where an absent or empty field means **nothing** (security rule 4). Today's `compose` (`src-tauri/src/host/grant.rs:91`) cannot be reused as it is: when the grant's `allow` is empty it passes the run's own `allow` through (`:148-149`, "Empty: no ceiling", `src-tauri/src/host_proto/task.rs:160`), so a parent with no allow list would let a child have `Bash(*)` pre-approved. V9 adds a composition with "absent = nothing" for tools, MCP servers, secrets, hosts, network domains, folders, budget and deadline, and keeps the property test of security B1, delegation row, item 6 (for random trees, no descendant's effective grant exceeds any ancestor's). The host applies depth and fan-out caps, and frames the child's output as data for the parent. An agent never writes a Giao lại into a store.
- **Owner of the data:** host store. **Id:** `dg-<12 hex>` (none yet). **State machine:** none yet (V9; C2 `delegating`). **Built in:** V9. **Relations:** parent and child lần chạy; both under the same Việc.

### T5. Policy and standing approval [security-reviewer]

- **Purpose:** an approval given in advance (plan D9), so that work starts without a per-run approval.
- **What exists that is one already:** the approved monitor rule. It is Desktop-only to approve (`src-tauri/src/host/tasks/monitors.rs:442-445`), requires permissions and a cap on turns, cost or time (`:448-451`), is bound to a hash of the monitor (`rule_hash`, `:216`) and of its workflow and roles (`rule_content`, `:232-237`), is void when either changes (`rule_void`, `:242`), is capped per hour (`:403-407`) and refused where no fence holds unless the host allows it (`:398-401`). A V1 column rule and a V9 policy reuse this shape.
- **Fields:** scope (folder paths the person approved, department, Đội, agent definition, workflow use; never a repo id), trigger (none: a person's start; a monitor; a column entry; a schedule), what it permits (start this workflow use or this agent on a Việc), the ceiling (a `Grant`), caps (per hour, per day, cost), the hash of what was approved (below), approved by (Desktop key fingerprint), approved at, review date, state (active, void, revoked).
- **Relations:** a monitor rule is a policy whose trigger is a monitor; a column handler is a policy whose trigger is a column entry (V1); an approved Plan or lần chạy quy trình is a one-time approval, not a policy (V0-4 7.1, Rule).
- **`decided_by`:** `policy:<id>` with the approval hash in the audit row; today's `rule:<id>` stays for monitor rules.
- **Never pre-approved:** the list of security rule 12 binds a policy: force-push, push to a protected branch, deployment, publishing, deleting remote branches, changing policy or permissions, installing or updating extensions, reading the secret store. Plan D9's four (force-push, deploy or release, policy changes, extension install) and "secrets stay gated" are its subset. (Default of the V0-5 spec, finding 2.)
- **Most restrictive wins:** the effective mode of a lần chạy is the narrowest of repo, department, agent, tool and operation (security B1, first row).
- **On an unfenced host (decided, security B1 row 1 item 5):** a policy starts nothing, whatever the host's allow switch says. The switch of IKE-271 keeps covering what it covers today (rule, phone, Discord and extension starts, `unattended_refusal`) and the V1 column rules, which are built in the monitor-rule shape; it never covers a V9 policy. A monitor rule read as a policy at V9 (data migration) keeps today's switch behaviour until a person re-approves it as a V9 policy; from then on it is a policy and stops on an unfenced host. Reason: on such a host a run can write `host.db`, and the approval hash is a plain SHA-256 kept in the same row (`rule_hash`, `src-tauri/src/host/tasks/monitors.rs:216`), so a run could write a policy and a matching hash; the fence is checked only when a rule fires (`:398-401`). **Every standing approval (monitor rules, column rules, policies) is voided when the host changes from unfenced to fenced**: anything approved while a run could write the store is approved again by a person at the Desktop. V1 builds this void, since V1's column rules are the first new standing approvals; it covers today's monitor rules too. Triggers: the `sandbox.set` command, and a change the host sees itself when it reads the sandbox state (the fence now holds where it did not). **Residual risk:** an unfenced run can write `host.db` and the sandbox settings file, plant a rule with its hash, then set `off: false` itself, so the host never sees a transition and voids nothing; only a host that was fenced from the start is protected. **Per platform:** `find_missing` says Windows never fences (`src-tauri/src/host/runtime/claude/sandbox.rs:369-370`), so on Windows V9 policies never run, this void never fires and the audit is never tamper-evident (risk table). On Linux a fence found once is not looked for again (`:359`).
- **Hash bound by an approval:** the policy body, the workflow and the roles it uses (as `rule_content` does today), the definition records of those roles, **the Đội membership** of every Đội it names, **the slot bindings** of the workflow use it starts, and **the text of every repo agent file** a bound role works as (today `rule_content` binds a role's name only, `:230-231`). That hash is taken of **the text the host inlines at spawn**, read from the run's own folder (`agentfile::inline`, `src-tauri/src/host/runtime/claude/agentfile.rs:12`, `<run cwd>/.claude/agents/<name>.md`), not of the main worktree's copy: a worktree run reads its own copy. The start is refused and the approval voided when the file is missing, because Claude would then fall back to a user-level agent of that name (`:11`). A change to any of them voids the approval.
- **Deciders and G3:** a start made by a policy, a rule or a column rule is under G3. So is a Plan step whose Plan was approved by anyone but the Desktop; today `plan:` passes as "by hand" (`src-tauri/src/host/runtime/claude/sandbox.rs:337-339`) because only the Desktop approves a Plan, and that exemption must follow the Plan's approver, not the `plan:` prefix, once any other approver exists.
- **What triggers a rule (V1).** Only a Việc move decided at the Desktop triggers a column rule; a move made by a paired phone (A6 close, D-V04-8) or by a rule itself (A10) never triggers a rule. This is the AC23 reading of a close, applied in V1, because V1 is the first phase with column rules.
- **Owner of the data:** host store. **Id:** `po-<12 hex>` (none yet). **State machine:** none yet (V9; active, void, revoked as above). **Built in:** V1 for column rules (the monitor-rule shape), V9 for policies in general.

### T6. Audit record [security-reviewer]

- **Purpose:** decisions kept one year, apart from the event log (plan D11; security rule 9).
- **What is a decision:** every row whose Kind is D in the V0-4 tables and re-entries (a row marked "D (Desktop)" beside another kind counts when the Desktop caused it); policy and rule approvals, voids and revocations; sandbox and allow-unfenced changes (`event:sandbox.set` today); Desktop key accept and remove; phone pairing and PIN changes; extension install and update; API token create and revoke; a retry a policy carried out (V5); a change of a repo's transcript switch, and each read of a transcript by the bot or the phone (V7, O1 c).
- **Where it lives.** **Architect's choice: a table in `host.db`, append only, each row linked to the row before it (keyed chain, below).** Reason: G5 requires the audit write in the same transaction as the status, which a file cannot join. Dropped: (b) its own JSONL file with a hash chain (no shared transaction); (c) a longer retention of the event log (it would keep every observation for a year, and the log write may fail, `let _ = self.log.append` habit).
- **Fields:** id (`au-<12 hex>`, none yet), time, actor (`desktop` with key fingerprint, `phone:<device id>`, `rule:<id>`, `policy:<id>` with its hash), what (kind and target id), before and after state, the Việc and lần chạy when there is one, host (`hostUid`), the keyed link to the previous row.
- **Retention:** one year, pruned daily by the host. Deleting an event-log file never deletes an audit row (security D2, row P0).
- **Tamper evidence.** The chain is keyed: each row's link is an HMAC of the row and the previous link, with a key kept in the OS key store (`src-tauri/src/keychain.rs`, H4), not in a host file. Whether a fenced run can reach the key store is not verified today; V1 adds a test that a fenced run cannot read that key, on each OS (on Linux the key store is still a mode-600 file, `PLAN.md` section 6; it is already in `HOST_FILES`, `src-tauri/src/host/runtime/claude/sandbox.rs:34`). Dropped: the head hash in the event log (same trust zone as `host.db`, and pruned after 30 days). When the daily prune removes rows older than a year, it first writes a checkpoint row that carries the link of the last removed row, so the chain still verifies from there. No wire command edits or deletes an audit row; the only reader command is Desktop-only. **On a host that cannot fence a run, the audit record is not tamper-evident**: an unfenced run can read the key store through the OS tools and write `host.db` (V0-4 7.3b); the Desktop says so beside the audit view.
- **State machine:** none (append only). **Built in:** V1, for every D transition from V1 on; rows before V1 are not back-filled (`decided_by` columns keep them). **Owner:** host store. **Relations:** points at a Việc, a Lượt giao, a lần chạy, a gate, a Plan, a run or a policy.

### T7. Repo and project

- **Purpose:** name a repo across worktrees and hosts.
- **As built (V0-3):** `repo_id` (`src-tauri/src/host/repoid.rs`): the first 32 hex of the SHA-256 of the normalised `origin` URL, else of the common git folder's path; computed each time, never stored (D-V02-3). Two clones of one `origin` on one machine share it; a repo without `origin` whose main worktree moves changes it.
- **A project is a repo** in V1 and V2 (D-V05-6): no Project entity.
- **The repo id is a label, never a scope.** Any folder can set its `origin` to an approved repo's URL and so get the same id; `src-tauri/src/host/repoid.rs:21` says no consumer may grant a right or a scope on it. So a Việc and a view may group by repo id, but anything that grants (a policy, a department's repos, a workflow use, a column rule, the transcript switch) is scoped by a folder path the person approved at the Desktop, with the repo id kept beside it for display. **A worktree is in scope** only when the approved main worktree lists it in `git worktree list` **and** it sits under `~/iketerm/workspaces/<repo>/`; the candidate folder's own `.git` pointer is never trusted, since it can be copied as easily as `origin`.
- **What would make a Project necessary:** a Việc or a policy that must span several repos as one scope (v3.0 principle 4). It would be a new entity with a list of approved paths, added by a new store step; nothing existing changes.
- **Owner of the data:** none stored (computed); the repo's files are the source. **Id:** repo id. **State machine:** none yet. **Built in:** V0-3. **Relations:** Việc, Lượt giao (`Task.repo` path today), department, policy.

### T8. Workflow definition and run under plan D7 (a)

- **Purpose:** a workflow is a graph of nodes; a stage chain is one shape of graph (D-V05-4).
- **Node:** an id, a kind, inputs and outputs, and the edges into it. Kinds from today's stage model first: agent step (a Role), parallel fork and join, fix loop (a loop node with `max` rounds and a fixer), approval (a gate), push approval, wait for a person (a manual stage); V4 adds check step; V5 adds condition, switch, retry policy, timer wait, sub-workflow. An effect node (check, git, API, deploy) has a risk class, needs an approval bound to the workflow's hash, runs fenced with an argv array, and arrives disabled in an import (security B1, workflow row).
- **A stage chain as a graph:** each `Stage` becomes a sub-graph: its steps in sequence or in a fork and join (`Arrangement`), wrapped in a loop node when it has `fix_loop`, followed by an approval node when it has a gate label and by a push approval node when `push` is on; a manual stage is a wait node; the last node of stage k has an edge to the first of stage k+1. The engine of V5 runs this graph; the stage-chain `Workflow` stays readable as it is.
- **Where a graph lives.** **Architect's choice: graph-only workflows in their own record, under a new cap; stage-chain workflows stay `Workflow` in `table:wf_workflows`.** Reason: `Workflow` and `Stage` are `deny_unknown_fields` (`src-tauri/src/host_proto/workflow.rs:93`, `:112`), and a run's snapshot is read back on resume (`src-tauri/src/host/tasks/engine.rs:316`), so graph fields inside `Workflow` would break old Desktops and an older host's resume. Dropped: schema version 3 of `Workflow` (one breaking change for every reader).
- **Tables of V0-4 that change:** S, W, GT and RE rows (section "Re-estimate and order").
- **Owner of the data:** host store; a repo's own `.claude/workflows/*.js` stays in the repo (R7). **Id:** today's workflow id. **State machine:** W and S (revised in V5). **Built in:** V4 (check step on stages), V5 (graph). **Relations:** a department's workflow use (R7); lần chạy quy trình; nodes create Lượt giao.

### Where each entity's data lives

| Entity | Host store | Desktop | Repo files | Key store |
| ------ | ---------- | ------- | ---------- | --------- |
| Việc (T1) | yes, owner | shows only | no | no |
| Agent definition (T2) | `table:wf_roles` plus its record | Role editor | a repo's `.claude/agents` file may be bound to it (read only) | no |
| Agent instance (T2) | derived from the lần chạy | shows only | no | no |
| Đội, department (T3) | yes | shows only | no | no |
| Giao lại (T4) | yes | shows only | no | no |
| Policy (T5) | yes | approves and lists | no | no |
| Audit record (T6) | yes, one year | reads only | no | the chain key only |
| Transcript of a headless lần chạy (O1 c, V3) | a file per lần chạy in the data folder, secret-filtered, size cap, retention; per-repo bot and phone switch | reads; sets the switch | no | no |
| Repo (T7) | computed, not stored | no | the source | no |
| Workflow (T8) | ikeTerm's workflows | editor | a repo's `.claude/workflows/*.js`, read only | no |
| Saved layout, view choices | no | yes: one window, no rule reads them | no | no |
| Desktop key | accepted public keys only | the private key | no | no |
| Tracker and bot tokens | no | no | no | yes (H4) |

## Việc and its execution

**The relation.** One Việc has many Lượt giao; one Lượt giao has many lần chạy. A Lượt giao names at most one Việc. **The contract:** the Việc of a Lượt giao is its own link if it has one, else the link of its root Lượt giao (the root of a Plan through `PlanLink`, the root of a lần chạy quy trình through `RunLink`). One host function answers "which Việc is this Lượt giao's" and every guard uses it. **Architect's choice:** the link is stored on the root only (the plan's `tasks.work_item_id`, discovery 6.3 V1 step 1); dropped: copying it onto every step's Lượt giao (two places to keep equal). V1 fixes the schema.

**Remote Lượt giao, V1 to V7. Architect's choice: only a Lượt giao of the local host links to a Việc until V8.** The Việc lives in the local store (D-V05-2) and G6's check runs under the local host's start lock, which cannot see a remote host's lần chạy. A Lượt giao the Desktop starts on a remote host stays unlinked, and the Việc's detail page may show it only as a note the person adds. Dropped: a link the local host stores to a remote (`hostUid`, task id) pair before V8 (G6 and the "cần bạn" mark would then depend on a remote host being reachable). V8 lifts this when the local host dispatches to remote hosts itself.

**Inherited V1 obligations, by id (V0-4):** G0 (an execution change never sets a Việc status), G1 (deciders; proposers never decide), G4 (one host function writes `done`; two callers, the Desktop and a paired phone), G5 (compare-and-set on status and revision, audit in the same write), G6 (refusals under the start lock; L2 and L3 refuse a closed Việc), and V0-4 AC19 (a refusal test per caller class), AC20 (replay and stale requests), AC21 (where the refusals are enforced), AC22 (audit in the same write), AC23 (reading a close: only `decided_by = desktop` counts as an approval later; V4 and V9).

**Rows of V0-4 that later decisions change** (listed, not rewritten):
- Plan D7 (a), the graph engine: tables S, W, GT and re-entries RE2, RE4, RE7, RE8; mapping in "Re-estimate and order". Revised by V5; V4 revises only the guard wording of the step rows for a check step.
- Plan D9, policies: A10 (a rule moves a Việc; a policy becomes a Rule there), the Rule actor of L1, L2, L3 and W1, guard G3 for a policy start and for a Plan approved by anyone but the Desktop (today `plan:` counts as by hand), C1d (the kill switch, built in V1). Revised by V9; A10 stays "optional and later" (D-V04-3).
- The V3 queue and the V5 retry policy: **V0-4 section 8** (what a host start does), whose rule is that a host start "never approves, never starts". Changed rows: "lần chạy `starting`, `running`" (V5: a `lost` node may be retried by its policy, as a new lần chạy, never a resumed one); "Workflow run `running`" (V5: a run whose graph has a retry policy for the failed node is not failed outright; it waits for the retry), and its steps' row; a new row for a queued start (V3: it stays queued and is dispatched only after the restarted host re-read policy and sandbox settings, with L2's guard checked again). The sentence "never starts" becomes "never starts anything that no recorded decision covers". Revised by V3 and V5.
- Plan D6 (a): C1 and C2 gain an Đội and the lead's proposals; revised by V2.

## Provider contract [security-reviewer]

Plan D8 (b): clean the contract and add a conformance test; no second runtime.

**What every adapter must do** (from `src-tauri/src/host/runtime/mod.rs`): report `kind` and honest `caps`; `start` returns at once and an `Err` means nothing started and nothing will be said; events come in order from the adapter's threads and never call back into the `Registry`; exactly one `Finished`, last; `cancel` is a request that ends in `Finished`; `Failed` carries a sentence with nothing private; `ToolDenied` carries a tool name only; `Usage` is an estimate, not a bill; `EnvDropped` carries names, never values; `hook` and `hook_owner` answer only for its own live runs; it never widens `permissions`, `limits` or the tool list it was given.

**The Claude-shaped fields of `RunRequest`** (`src-tauri/src/host/runtime/mod.rs:88-111`):

| Field today | Neutral form | If the adapter lacks it |
| ----------- | ------------ | ----------------------- |
| `effort` | a reasoning level the adapter maps (`low`, `medium`, `high`) | dropped and recorded on the lần chạy (it never widens anything) |
| `account` | a credential scope: the runtime's own profile folder for one account | the runtime's default login; a run may read only its own scope (security B1, runtimes row) |
| `json_schema` | an output contract the answer must fit | capability "structured output"; without it the host checks the text itself, and a Plan proposal is refused |
| `tools_only` | "exactly these tools, no MCP server, no tool the user's settings add" | capability "strict tools"; lacking it, any request that sets it is refused, never downgraded |
| `agent` | a named agent file of the repo to work as | capability "repo agent"; lacking it, the request is refused (it changes behaviour) |
| `mcp_config` | the exact MCP servers of the run, none else | capability "strict MCP"; lacking it, refused when set |
| `append_system_prompt` | host instructions, kept apart from untrusted text | capability "host instructions"; without it the adapter puts them at the head of the prompt, outside any data frame of ticket or repo text |

Also Claude-shaped and kept: `permissions.mode` (the runtime's own mode words; neutral: "default", "edits allowed", "plan"; `bypassPermissions` never, `src-tauri/src/host/grant.rs`), `notes` (on stdin, never on a command line), `git_common` (set only by the host for the fence).

**Fenced, yes or no.** Whether a run is fenced is **host state**, not a fixed property of an adapter: it depends on the machine and the sandbox setting (`sandbox::fences`, `src-tauri/src/host/runtime/claude/sandbox.rs:321`). So the fenced yes/no capability R6 asks for is `can_fence` in `AdapterCaps` (the adapter is able to fence a run, and what it covers: shell only, or every tool), not a fixed `fenced`; the host asks the adapter, for this host now, whether a fence holds, and **G3 (`unattended_refusal`, `:338`) stays the only place that decides** whether an unattended start may go. A runtime that cannot fence is refused under `only_fenced` and for any start that is not the Desktop's by hand. Where a runtime has no fence, the host may wrap the whole process later (security B1, runtimes row 3), not in V10.

**The environment is the host's.** Today the allowlist lives inside the Claude adapter (`src-tauri/src/host/runtime/claude/envallow.rs`, called at `src-tauri/src/host/runtime/claude.rs:817`). V10 moves the building of a run's environment to the host and hands the adapter the finished list, so no adapter can forget it. **Adapters are compiled into the host and never loaded from an extension** (plan D12: third-party code is WASM only).

**The transcript is the host's (PM decision O1 c).** An adapter hands the host the run's conversation as it goes; it never stores or filters it itself. The host runs the secret filter before it writes the file, so every runtime gets the same filter. A runtime that cannot give a transcript says so in `AdapterCaps` (`transcript`, yes or no). Conformance case 17: a known canary secret in a run's output is absent from the stored transcript.

**Conformance test.** One test that every adapter, the fake one included, passes; a case a runtime cannot run is skipped only where the case says so.
1. Exactly one `Finished`, and it is the last event (seed).
2. A failed `start` says nothing afterwards (seed).
3. `cancel` ends in `Finished` with outcome `cancelled` (seed); also before `Started`.
4. Limits end the run (seed, reworded to match the code). The run's own caps on turns, cost and time end it as `failed` with a sentence that names the cap (`src-tauri/src/host/runtime/claude.rs:399-400`, `:729`); the runtime's usage limit ends it as `limit_reached`, after a `Limit` event (`:388-394`). The spec's seed and V0-4 section 7.2 (rule 14) say `limit_reached` for the run's own caps; the code does not. **Architect's choice:** the contract keeps the code's meaning (dropped: renaming the caps' end to `limit_reached`, which would change how C2 and the "cần bạn" mark read a capped run); a finding for the EM to correct the two documents. The cost case is skipped when `structured_usage` is false.
5. An environment variable's value is in no event (seed); names of dropped variables appear only in `EnvDropped`.
6. `ToolDenied` carries a name only (seed). Skipped when `permission_rules` is false.
7. `Started` comes at most once and before `State` and `Usage`.
8. A request for a mode, a `resume` or a capability the adapter does not list is `Invalid` before anything starts.
9. A request that sets a narrowing field the adapter lacks (`tools_only`, `mcp_config`, `agent`) is refused, never run wider.
10. The adapter's process killed from outside ends in one `Finished` with outcome `failed`.
11. The prompt and the notes are never on a command line.
12. `hook_owner` answers for a live run's credential only, and nothing after `Finished`.
13. Fence cases, run only when the host reports a fence for the adapter: host files (`HOST_FILES`) unreadable, home folder outside the allowed list unreadable, a domain outside the list unreachable. A runtime without a sandbox does not skip them silently: it reports `can_fence = false`, and test 14 checks the host refuses it.
14. G3 refuses a rule or policy start when no fence holds for the adapter on this host.
15. A canary variable set in the host's own environment is absent from the child process (the host builds the environment).
16. The repo's own runtime configuration is ignored by a headless run (Claude: `--setting-sources user`, `src-tauri/src/host/runtime/claude.rs:185`); a repo file that sets a hook or an MCP server has no effect.

**Not decided:** a second runtime (plan D8 c: the owner's yes and an account). API providers (plan D8 d) are rejected by discovery C1 and not asked. Dependency to watch: the `--bare` default of `claude -p` (plan section 3, note on D8), risk table.

## Repo workflows and departments

**Decided (D-V05-3):** a workflow is a template that a department uses to make a lần chạy quy trình; the workflow stays in the repo and the host; the department decides who runs it and with which agents.

**Two kinds of workflow, both kept as they are.** ikeTerm's own workflows in `table:wf_workflows` (and, from V5, graphs), run by the host's engine. A repo's own `.claude/workflows/*.js`, read only, run in a phiên Claude (p4 decision 3), whose runs ikeTerm reads from the run files (`src-tauri/src/activity/workflows.rs`). ikeTerm never writes into a repo's `.claude/`.

**How a department uses a workflow: the workflow use** (data of the department, none yet):
- the workflow it points at: an ikeTerm workflow id, or a repo workflow (approved repo path and file name);
- the repos it applies to (approved main worktree paths; the repo id only as a label);
- slot bindings: for each `WorkflowStep.role` of an ikeTerm workflow, the agent definition of the department's Đội that fills it (default: the same Role). This generalises today's `Binding` of a role to a repo agent file (`src/lib/framework.ts:57`);
- who may start it: a person, the department's lead by proposal, or a policy (T5), for an ikeTerm workflow; a person only, for a repo workflow;
- its id: `wu-<12 hex>` (none yet).
A lần chạy quy trình made from a use of an ikeTerm workflow records the use, the department and the Đội (with T2's fields on each lần chạy). **A repo workflow keeps today's rule (p4 decision 3): only a person starts it, at the Desktop, in their own phiên Claude.** The use only labels it: the department, the Đội and the slot bindings are shown beside the run that ikeTerm reads from the repo's run files; neither the host nor a policy starts a repo workflow. Reason: an interactive run loads the repo's own hooks and MCP servers outside the fence (`docs/h2c-read-fence-spec.md` section 2), so a host or policy start would run repo code with nobody watching. This stays so (EM default O8 a, 2026-12-11); revisit after V10.

**What a department owns:** its name, lead, Đội, repos and workflow uses. It owns no workflow and no Role: editing a workflow is still done where it lives (ikeTerm's editor, or the repo's own file).

**What the Việc's assignee can be:** a person, an agent definition, an Đội, or a workflow use (discovery 6.3, V2 step 4; the workflow is reached through the department that uses it). **Architect's choice:** a department is not an assignee itself; its lead proposes the Đội or the use. Dropped: department as assignee (a second routing step with no decider).

**What the Agents view shows in V2** (names only, no layout): "Agent Board" (definitions grouped by department and Đội, what each runs now, last result); "Workflow uses" of a department; the existing list of lần chạy quy trình, where a run of a repo workflow still appears from its run files, labelled with the department whose use started it, or with no department when the person started it in a phiên Claude by hand.

**The rule of 2026-11-25, reworded.** Old (`HANDOFF.md:298`): the Agents view follows each repo's own workflow and forces no fixed pipeline. New: **"The Agents view shows each repo's own workflows as they are and never forces a fixed pipeline; a department decides who runs a workflow and with which agents, by using it as a template for a lần chạy quy trình; the view groups those runs by department and Đội, and a run started outside any department still appears."** Recorded: decisions table above and the R15 lines below (the EM copies them into `PLAN.md` section 6).

## Security boundaries [security-reviewer]

Actor classes are V0-4 section 7.1. Rule numbers are security D1. "Status" is today's code on 2026-12-11.

| Boundary | Today (status) | Baseline rules | V0-4 actor class | V1 to V10 add |
| -------- | -------------- | -------------- | ---------------- | ------------- |
| Desktop to host | Proven Ed25519 key, `wire:desktop.prove`; `need` per command (`src-tauri/src/host/roles.rs:26-115`); H5 built | 1, 2 | Desktop | every new command gets a role line; V1 Việc commands `Need::Desktop`; the key fingerprint goes into `decided_by` and the audit row (G5) |
| Hook of one run | Per-run credential, `wire:runtime.event` of its run only (H5 built) | 2, 3 | Hook | none; V9's Giao lại tool is a separate host tool, not the hook |
| Read-only connection | Token only: list and watch commands (`Need::Read`) | 2, 4 | Proposer (it decides nothing) | stays read-only; no new `Need::Read` command, and no new field on the answers of `wire:task.list` and `wire:task.watch`, carries user text (`src-tauri/src/host/roles.rs:23-30`) |
| Phone page | Device token (hashed) and PIN, locks after 5 wrong tries (`src-tauri/src/host/tasks/phone_web.rs:53`, `:366`, `:394`); decides gates and its proposals, not Plans | 1, 10, 14 | Phone (paired) | V1: `kind: "item"` close only, and only with the PIN (G4, D-V04-2, D-V04-9, V0-4 7.4); a phone close never counts as approval and never triggers a column rule (D-V04-8); the kill switch may be reached here (V1); V7: the filtered transcript under the same per-repo switch as the bot (O1 c) |
| Chat (Discord) | Asks, rejects by code, stops; never approves (`src-tauri/src/host/tasks/phone_ops.rs:714`; H3 built) | 2, 14 | Proposer; a stop is kind R | V7: a channel seam; the same limits for any channel; reads the secret-filtered transcript of a repo only when the owner turned that repo on at the Desktop (O1 c), each read an audit row, never the raw text |
| Extension | WASM with fuel and caps (`src-tauri/src/host/tasks/reactions.rs`), `actions` approved at install, 10 runs and 20 Lượt giao per hour | 10, 11, 13 | Rule given at install, "(today)" | V10: content hash and permission diff (plan D12); whether today's approval is bound to a hash is unchecked (V0-4 7.3) |
| Remote host | SSH through `iketerm-host proxy`; no credential sent; the Desktop keys each host (p5 4.3, 4.5) | 1, 2, 9 | Proposer (it decides nothing for this host) | V8: pairing with pinned keys, per-host scopes by approved folder path, events kept under the remote `hostUid`, revocation in one step |
| Run to host (fence) | Sandbox per run (H2c read fence, H2a environment, H2b no forge token, built); D1: unattended work refused where no fence, allow switch per host (`src-tauri/src/host/runtime/claude/sandbox.rs:339`, `src-tauri/src/host/tasks/monitors.rs:398-401`) | 3, 4, 6, 11 | Adapter; Hook | V1 step 5, V4, V9 meet G3; V4 check commands run fenced; V10 `can_fence` capability, environment built by the host; standing approvals void when the host becomes fenced |
| Host to forge (PR) | `review.pr_create` commits, pushes through the one hardened push and opens a PR with the machine's `gh` or `glab`, after a confirmation, from the proven Desktop only (`src-tauri/src/host/tasks/review.rs`, `docs/review-pr-spec.md` section 3); a phone or API token never calls `review.*` (the phone may approve a workflow push gate with the PIN, a separate path) | 1, 12 | Desktop | stays Desktop-only; no policy, rule or Giao lại reaches `review.*` (rule 12: push needs a human) |
| Audit record | none yet | 9 | none (written by the host) | V1: keyed chain with its key in the OS key store, checkpoint row on prune, no wire command edits or deletes a row, not tamper-evident on an unfenced host (T6) |
| Key store and `secrets` | Tokens in the OS key store (`src-tauri/src/keychain.rs`, H4 built; Linux keeps a mode-600 file until measured, `PLAN.md` section 6) | 8 | none (no actor decides through it) | V9: a policy never names a secret; a run that needs one needs a person's approval for that run (PM decision O9 a, 2026-12-11; rule 12 and plan D9 win over rule 6's opening; revisited when V9 is designed); a secret is never stored in a workflow or event |
| Release | Updater key with a password, actions pinned by hash, audit in CI (H6: built, not committed on 2026-12-11) | 15 | none (outside the host) | none until OS code signing (plan D13) |

**Plan D1 as built (IKE-271).** On a host that cannot fence a run, the host refuses work the Desktop did not start by hand: rule, phone, Discord, extension starts, phone approvals of a run, gate approvals from the phone; Desktop starts and Plan steps run; one allow switch per host, off by default, logged. Later phases meet it: V1 step 5 (column rules), V4 (check commands), V9 (Giao lại; policies are refused outright on such a host, T5). A Plan step passes because only the Desktop approves a Plan; once another approver exists, G3 follows the approver (T5).

**Rules the target model needs:** 1 (every D transition names a key or device), 2 (leads, bots, extensions, the API and remote hosts only propose), 3 (a run cannot reach `host.db`, so it cannot write its own Việc or audit), 4 (absent ceiling is nothing for a configured definition, T2), 5 (Giao lại narrows, budget shared), 9 (T6), 10 (policies hashed, listed, revocable), 12 (never pre-approved, T5), 14 (caps on every policy and a kill switch: none yet; V1 builds the kill switch, reachable without the Desktop, because V1's column rules are the first work that runs with the app closed).

**Which never-pre-approved list binds:** security rule 12's (T5).

## Compatibility rule

**`PROTO` stays 1 for V1 to V10.** Every change is additive: a new optional field, a new command under a new cap, a new table or column through a new numbered store step; a shipped step is never edited. A client finds a new thing by its presence or its cap. **An old Desktop against a new host** keeps working: it ignores what it does not know, and no command it sends changes meaning. **A new Desktop against an old host** keeps working: a missing field or cap means "not there", never an error. The pattern is the two existing tests, `an_old_desktop_against_a_new_host_keeps_working` (`src-tauri/src/host/tests.rs:2675`) and `a_new_desktop_against_an_old_host_keeps_working` (`src-tauri/src/pty_host.rs:2400`); every phase adds its new field or command to both.

**When the two sides differ.** The local host is the same binary as the Desktop (p0 section 4), so a mismatch happens in two ways: a remote host updated apart from the Desktop, and the hours after an update while the older host still runs (same `PROTO`: the new Desktop keeps using it, p0 9.5).

**Exceptions the rule must state, found in the code:**
1. **`deny_unknown_fields` types.** `Role`, `WorkflowStep`, `FixLoop`, `Stage`, `Workflow`, `WorkflowBundle`, `WfRunStart`, the extension types (`src-tauri/src/host_proto/workflow.rs`) and `Grant` (`src-tauri/src/host_proto/task.rs:145`) refuse unknown fields on both sides, and the Desktop's Rust reads host answers into the same types. Rule: never add a field to these types that an ordinary object carries; put it in a separate record behind a new command (T2, T8). A field used only by an opt-in feature may be added if absent by default, accepting that an old Desktop cannot open an object that uses it; the precedent is `Stage.push` (`src-tauri/src/host_proto/workflow.rs:105-108`). V4's check step follows that precedent: accepted as an EM default (O3 a, 2026-12-11; the PM may reverse it). The same holds for the command arguments `PhoneStart`, `PhoneProfile`, `PhoneVoice`, `PhoneWebSet` (`src-tauri/src/host_proto/phone.rs`) and `ApiTokenCreate`, `ApiRequestList`, `ApiRequestApprove` (`src-tauri/src/host_proto/api.rs`): a new field there is refused by an older host, so it goes behind a new command.
2. **Enums.** No enum of `src-tauri/src/host_proto` has a `#[serde(other)]` catch-all (a grep finds none), so a new variant of a state, mode or kind enum sent to an old Desktop fails the whole answer it is in. Rule: a new variant reaches only a client whose cap says it knows it; otherwise the host maps it to the nearest old variant in that answer, or leaves the object out. "Ignores what it does not know" does not hold for enums.
3. **Arguments that ignore unknown fields.** The other command arguments of `src-tauri/src/host_proto/msg.rs` take unknown fields silently. Rule: the Desktop sends a field that links (a Việc id) or narrows (a ceiling) only to a host that has the cap; otherwise it does not offer the action.
4. **Read-only fields.** H5's rule "a `Need::Read` command carries no user text beyond what the lists cut" (`src-tauri/src/host/roles.rs:23-25`) covers new **fields** on the answers and pushes of `wire:task.list` and `wire:task.watch` too, not only new commands: a Việc title, a description or a transcript is never added to those for a read-only connection.
5. **Cap names are never reused.** `cap:queue` already exists (`src-tauri/src/host_proto/msg.rs:398`, the API proposal queue), so V3's run queue takes another name.
6. **The store goes forward only, until V1.** Today an older host refuses a newer `host.db` and runs terminals only (`src-tauri/src/host/store.rs:578-580`, `src-tauri/src/host/lifecycle.rs:178-179`); neither wire test covers this. V1 adds the floor and a wire test of a rollback by one release. **PM decision O2 b (2026-12-11): a readable floor from V1.** Each store step records the lowest host version that may still open the store; a step that only adds tables or columns for display does not raise it, so an older host (from V1 on) keeps opening the store. **[security-reviewer]** A store step that holds a ceiling, a void, a revocation or kill-switch state raises the floor, so an older host refuses that store instead of opening it and ignoring the data it does not know. Otherwise a rule revoked in V9 would run again on a V8 host after a rollback.

No phase needs `PROTO` 2.

## Migration

### Phase by phase

Size letters as the plan uses them (discovery "How to read": S one ticket, M 3 to 6 tickets, L one phase, XL more than one phase).

| V-phase | May change | May not change | Host store steps (from 28) | Old Desktop on this host, and the reverse | Rollback one release | Security controls before it ships | Waits for | Size estimate |
| ------- | ----------- | -------------- | -------------------------- | ----------------------------------------- | -------------------- | --------------------------------- | --------- | ------------- |
| V1 | Việc commands under a new cap; one board, detail, backlog, list; column rules on the host; `corr` and `cause` filled; audit record; the kill switch | `task.*` and `execution.*` names; L to GT tables; the Desktop board of tabs; tracker write-back | Việc; link from a root Lượt giao; column rules; audit record; kill-switch state (raises the floor) | old Desktop: no Việc, its own board and timer as today; it can start twice with a host column rule (risk table: none yet, V1 decides). New Desktop on old host: no cap, so it keeps its own timer; it never runs the timer and the host rule together | older host refuses the store: terminals only; Việc and column rules wait untouched | security D2 rows P0, P1, P2: rule 7 framing of Việc text; G4, G5, G6 with V0-4 AC19 to AC22 tests; column rules with cap, hash and fence (D1); only a Desktop-decided move triggers a rule, a rule's own move never does (AC23 applied early); **a kill switch (security rule 14) that stops every column rule and queued start with the app closed, reachable without the Desktop** (a host CLI command and the phone page; V1 decides which), because V1 is the first phase whose rules run with the app closed | V0 approved; plan D5 | L |
| V2 | definition records, versions, Đội, departments, workflow uses, agent fields on a lần chạy, Agent Board | `Role` JSON shape; `wire:role.save` meaning; workflow schema | definition record and versions; Đội; department; workflow uses; agent columns on executions | old Desktop: edits Roles as today, sees no Đội; its `wire:role.save` raises the version but cannot touch the ceiling. Reverse: no cap, Role editor as today | older host refuses the store | ceiling composes and only narrows (compose test); a definition change voids rules that use it, hashed only when a record exists (EM default O4 b); the definition record raises the store floor | V1; plan D6 | XL (split V2a, V2b) |
| V3 | Home, operations view, host-wide run queue under a new cap (not `cap:queue`, which exists); transcripts of headless lần chạy (O1 c), read by the Desktop | N table (queue adds no lần chạy state) | run queue; transcript index (files in the data folder) | old Desktop: starts as today, may wait in the queue silently *(changed 2026-12-23, IKE-379 Q14: refused when all places are taken)*, sees no transcript; reverse: no queue, no transcript | the floor does not rise *(changed 2026-12-23, IKE-379: it rises to 38 and 39 for the queue)* (O2 b: no ceiling, void or revocation in these steps): an older host from V1 opens the store, ignores the queue (queued starts stay unsent) and writes no transcript | pending approvals show the fence of their host; queue re-reads policy and sandbox at restart; the kill switch empties the queue, and dispatch checks it is off (an older host may have opened this store); transcript: secret filter before storage, size cap, retention, never `Need::Read`, framed before any model sees it; `security-reviewer` reviews the design | V1 | M |
| V4 | check steps on stages, check definitions per approved repo path (never per repo id), results on the Việc | the graph (V5); agent step behaviour | check definitions; check results | old Desktop cannot open a workflow with a check step (EM default O3 a), sees it listed; reverse: no cap, no check step offered | older host refuses the store | commands from an approved definition stored outside the worktree, never from an answer; fenced; argv only; result measured by the host; G3; AC23 reading of a close | V1; plan D1 | L |
| V5 | graph engine, graph-only workflows in their own record, run canvas, retry policy, conditions | stage-chain `Workflow` JSON; W5 resume of a stage run; V4's check steps | graph workflows; node runs | old Desktop does not see graph-only workflows (they are listed by a new command under the new cap); stage-chain workflows as today. Reverse: no graph offered | older host refuses the store; an older host could not resume a graph run (`src-tauri/src/host/tasks/engine.rs:316`) | effect nodes hashed and approved, imports disabled; retry cap; replay read-only | V4 (D-V05-4); plan D7 | XL (split V5a, V5b) |
| V6 | bot read tools, more proposal kinds | the queue of proposals; who decides | none | old Desktop: proposals as today; reverse: bot as today | none needed | read tools scoped per folder; results shown to the bot only on opt-in; every action a proposal | V1, V2 | M |
| V7 | a channel seam behind Discord; bot and phone read the filtered transcript of a repo the owner turned on (O1 c) | H3's rules: chat never approves | per-repo transcript switch (raises the floor: it widens who reads) | old Desktop cannot turn the switch on; bot and phone read nothing more | older host refuses the store (the switch is access state) | rate limits and logging per channel; never-pre-approved list never from chat; switch off by default, Desktop-only, audited; filtered text only, never raw; each read an audit row; `security-reviewer` reviews the design | plan D3, D10; V3 | S to M |
| V8 | local host as control plane, host list on the host, placement by rule, worktrees on the host, merged timeline | a remote host's own store; terminal attach path | remote hosts; placements | old Desktop drives each host as today; reverse: Desktop stays the coordinator | older host refuses the store; the Desktop's own host list is kept until V8 is proven, so going back restores the old coordinator | pairing with pinned keys; per-host scopes; no credential sent; one `hostUid` per host enforced | V0, V3 | L |
| V9 | policies, governance modes, Giao lại host tool | gate and Plan deciders; never-pre-approved list | policies and versions; Giao lại; parent on executions | old Desktop cannot list policies; rules work as today. Reverse: no policy offered | older host refuses the store (policy and revocation steps raise the floor); policies stop with it (nothing runs unapproved) | security D2 rows P3, P8; composition with "absent = nothing" and its property test; caps; the V1 kill switch covers policies and Giao lại; no policy on an unfenced host (B1 row 1 item 5); every start not made by hand at the Desktop sets `failIfUnavailable: true` (today it follows `only_fenced`, `src-tauri/src/host/runtime/claude/sandbox.rs:896`), and the Linux fence, found once, is checked again before such a start (`:359`) | V2, V4; plan D1, D9 | L |
| V10 | `can_fence` and neutral fields in `AdapterCaps`, host-built environment, conformance test, extension hash and permission diff | the Claude adapter's behaviour | extension hash and approved permissions | none on the wire beyond the caps | older host refuses the store | runtime without fence refused under `only_fenced`; update with a wider permission needs approval | plan D8, D12 | M |

### Data migration in general

- **Migrated (by an explicit action, never silently):** the Desktop's board columns become host column rules when a V1 Desktop first opens a repo's board and the person confirms (that confirmation is the rule's approval, kind D); a Role gains a definition record only when a person first sets a definition field (V2).
- **Linked, not moved:** a tracker ticket or board card becomes a Việc with a source link; existing assignments (`src/lib/assign.ts` records) are linked to the Việc they match; existing Lượt giao stay without a Việc until a person links one; monitor rules are read as policies of trigger "monitor" without rewriting them (V9).
- **Never rewritten:** event lines already written (V0-2); `table:wf_runs` snapshots; `decided_by` and `origin` of past rows; a shipped store step; a repo's files and `.claude/`.
- **Order of store steps:** one numbered step per change, after 27, in phase order; a step only adds tables, nullable or defaulted columns and indexes; it never drops or rewrites a column another host version reads.

## Re-estimate and order

| V-phase | Plan size | This estimate | Reason for the change |
| ------- | --------- | ------------- | --- |
| V1 | L | L, at the top of L | unchanged in kind; the security review adds the kill switch reachable without the Desktop, the keyed audit chain with its checkpoint, the void of standing approvals when a host becomes fenced, and the rule that only a Desktop-decided move triggers a column rule. Each is S to M on code that exists (monitor rules, key store, `unattended_refusal`); if V1 grows past one phase, the kill switch and the void ship first and the board screens wait |
| V2 | L | XL: V2a (definitions, versions, ceiling, C1, agent fields) L; V2b (Đội, departments, leads, workflow uses, Agent Board) M to L | plan D6 (a) adds departments, leads and the full lifecycle; the separate definition record adds commands |
| V3 | M | M, at the top of M | O1 c adds the transcript store with its secret filter |
| V4 | M | L | security D2 row P4 controls for check commands (approval bound to a hash, argv only, fenced, definition outside the worktree) and the old-Desktop exception; kept on stages, so the graph does not grow it (D-V05-4) |
| V5 | M | XL: V5a (graph engine, every stage chain runs as a graph, every engine test green) L; V5b (canvas, conditions, retry, compare) L | plan D7 (a): a new engine under resume, fix loop, snapshot and the engine tests |
| V6 | M | M | unchanged; provisional (plan 2.2) |
| V7 | M | S to M | plan D10 skips Telegram; stop from chat is built (H3); O1 c adds the per-repo transcript switch and audited filtered reads |
| V8 | L | L | unchanged; provisional |
| V9 | L | L, at the top of L | plan D9 loosened: policies start work, so the controls of security D2 row P8 are all needed |
| V10 | M to L | M | plan D8 (b) only, no second runtime |

**Order and dependencies** (plan D15: V1 first): H and V0, then V1, then V2a, then V3 and V4 side by side, then V2b, then V5a, V5b, then V6, V8, V9; V7 at any time after V1; V10's conformance test may start at any time, as it depends on nothing and is the cheapest insurance against the `--bare` change. V4 before V5 (D-V05-4). V9 after V2 and V4. V8 after V3.

**V0-4 rows the graph engine changes, and how a stage-chain row maps** (D-V05-4; V5 revises the rows, this list does not rewrite them):

| V0-4 row | Today (stage model) | In the graph |
| -------- | ------------------- | ------------ |
| row S1, a step starts | its `depends_on` steps succeeded, below the parallel limit | a node starts when every incoming edge's source ended as the edge asks and its condition holds; stage k's nodes depend on stage k-1's last node |
| rows S2 and S3, a step follows its Lượt giao | unchanged | unchanged for agent nodes; V4 adds a check node that follows its command's exit code |
| row S4, a step is skipped | an earlier stage failed, a gate was rejected, the host restarted | also: a condition was false or a branch was not taken |
| row S5, a step is cancelled | unchanged | unchanged (cancel reaches every node not ended) |
| row S6, defects left | a stage's fix loop ended with findings | the loop node ends with findings |
| row S7 and RE2, a new fix round | the stage's steps go back to pending | the loop node's body goes back to pending |
| row S8, a manual stage | the Desktop says the stage is done | a wait node the Desktop ends |
| row S9 and RE8, an answer that does not fit | unchanged | unchanged, per node's output contract |
| row W1, a run starts | snapshot of workflow and roles | snapshot of the graph (a stage chain converted at start) |
| row W2, a run is done | every stage succeeded | every end node reached and no failure left unhandled by an edge |
| row W3, a run fails | a stage failed or a non-push gate was rejected | a failure no edge handles |
| rows W4 and W6 | unchanged | unchanged |
| row W5 and RE4, resume | from the first stage that did not succeed | the nodes that did not succeed and the nodes after them |
| rows GT1 and GT4, stage gates | made for a labelled stage; rejected by the host when the run ends | made by an approval node; rejected by the host when the run ends |
| RE7, a host-rejected gate | deleted on resume | deleted on resume of its node |
| retry (new) | none ("Nothing is retried") | a new re-entry from a failed node to running, by the retry policy; none yet in V0-4 |
| section 8, lần chạy `starting` or `running` at host start | becomes `lost`; nothing starts | still `lost`; V5: a retry policy may start a **new** lần chạy for that node, never resume the lost one |
| section 8, workflow run `running` at host start | `running` steps fail, `pending` ones are skipped, the run fails (`engine.rs:824-838`) | V5: a node with a retry policy waits for its retry instead of failing the run |
| section 8, queued start at host start (new row) | none (no queue) | V3: stays queued; dispatched only after the host re-read policy and sandbox settings, with L2's guard checked again |
| section 8, its rule "a host start never starts" | holds | becomes "a host start never starts anything that no recorded decision covers" (V3, V5) |

## Risks and open questions

| Risk | Layer or phase | Effect | What this proposal does |
| ---- | ----- | ------ | ----------------------- |
| Unfenced host (plan D1) | Agent Runtime; V1 step 5, V4, V9 | a run reads the host's files and can write `host.db`, so G4, G5 and the audit add nothing there (V0-4 7.3b) | G3 on every unattended start; policies never start there (decided); standing approvals void when the host becomes fenced; audit marked not tamper-evident there |
| A paired phone closes a Việc (V0-4 7.4) | V1 | a second, weaker authority writes `done` | G4 in one function, G5, the device id in the audit; a phone close never counts as approval (D-V04-8, AC23) |
| `--bare` default of `claude -p` | Agent Runtime | host runs and both bots stop working with a subscription | clean contract and conformance test early (V10 at any time); watch each Claude Code update |
| Cost of departments against the recommendation (plan D6) | V2 | V2 grows to XL; screens with little behind them | department as an entity with real duties (workflow uses); V2 split in two |
| Cost of the graph engine against the recommendation (plan D7) | V5 | a new engine under resume, fix loop and the engine tests; long V5 | V4 on stages first; stage chain as a special graph; V5 split, V5a changes no behaviour |
| A host store that cannot go back | Daemon, every phase from V1 | going back one release leaves terminals only | stated in R9 and R10; readable floor from V1 (PM decision O2 b); steps that hold a ceiling, void, revocation or kill-switch state always raise the floor |
| Two hosts with one id (D-V02-2) | V8 | merged timelines and placements confuse two hosts | V8 refuses the second until its id is renewed |
| Old Desktop breaks on `deny_unknown_fields` types | V2, V4, V5 | an old Desktop fails to list roles or open a workflow | separate records for definitions and graphs; check steps accepted (EM default O3 a); new enum variants only to clients with the cap |
| Rule hashes void on upgrade | V2, V5 | every approved monitor rule stops at once | the definition record joins `rule_content` only where a record exists (EM default O4 b) |
| Double start during the V1 move | V1 | an old Desktop's auto column types into a tab through `deliver` (`src/App.tsx:912`), which makes no host start, while the host's column rule also starts; the window is an older Desktop on a newer, still running host (a downgrade, or a remote host) | none yet: no host guard sees a tab paste; V1 decides (for example, a column rule starts only after the Desktop that converted the columns confirmed it stopped its own timer). A new Desktop runs its timer only when the host lacks the cap |
| Local host holds SSH reach (V8) | Daemon | a compromised local host reaches every remote host | per-host scopes, pinned keys, revocation; for `security-reviewer` |
| No kill switch while rules run with the app closed | V1, V3 | a runaway column rule or queue cannot be stopped without the Desktop (security rule 14) | V1 builds the kill switch, reachable without the Desktop |
| Bot or phone quotes a secret from a transcript (PM decision O1 c, against the architect's recommendation; security A4.1) | V3, V7 | a secret the filter misses reaches Discord or the phone page; the read deny list is by file name today (`src-tauri/src/host/botread.rs:7-9`); accepted residual: an injected run can encode a project secret past any filter, and Discord is reached outside the run's fence | per-repo switch by approved path, off by default, Desktop-only and audited; the secret filter of the Session section before storage; bot and phone see the assistant's filtered text only, never tool results or raw text; a phone read needs the PIN; each read an audit row; transcripts in `HOST_FILES`; never through `Need::Read`; never fed to a model unframed; `security-reviewer` reviews the V3 and V7 designs again |
| Windows never fences (`src-tauri/src/host/runtime/claude/sandbox.rs:369-370`) | V1, V9 | on Windows V9 policies never run, the void on becoming fenced never fires, and the audit is never tamper-evident; a Windows owner gets column rules and monitor rules only through the allow switch | stated to the owner as a cost of D9 and D11 on Windows; revisit when a Windows fence exists |
| An unfenced run fakes the move to fenced | V1, V9 | it writes `host.db` and the sandbox settings, plants a rule with its hash, then sets `off: false` itself; the host sees no transition and voids nothing | residual, stated to the owner: only a host fenced from the start is protected |
| A repo id used as a scope | V1, V2, V9 | a folder whose `origin` copies an approved repo's URL inherits its rights | the repo id is a label only; scopes are approved folder paths (T7) |

**The owner's questions, answered 2026-12-11** (Vietnamese; options kept so the choice can be read later).

The proposal's questions are numbered O1 to O9 so they do not clash with the V0-5 spec's Q1 to Q6 or the hardening steps H2a to H6. "Quyết định của PM" is the owner's answer; "Mặc định của EM" was not asked and follows the architect's recommendation until the PM says otherwise.

- **O1. Bản ghi hội thoại (transcript) của một lần chạy không có terminal nằm ở đâu, và ai được đọc?** (a) Không giữ. (b) Giữ trên host, chỉ Desktop đọc. (c) Như (b), và bot hay điện thoại đọc được khi chủ sản phẩm bật cho từng repo. **Quyết định của PM (2026-12-11): (c)**, không theo đề xuất (b) của architect. Transcript nằm trong thư mục dữ liệu của host, mỗi lần chạy một tệp có trần kích thước; lọc bí mật **trước khi ghi**; xóa sau một hạn định; không bao giờ đọc qua kết nối `Need::Read`; không bao giờ đưa cho model mà không bọc trong khung dữ liệu. Rủi ro đã ghi (báo cáo bảo mật A4.1): (c) mở lại đường bot trích bí mật ra Discord. Biện pháp bắt buộc: tắt mặc định cho từng repo; công tắc chỉ đổi được ở Desktop; bot và điện thoại chỉ thấy lời của assistant đã lọc, không bao giờ kết quả công cụ hay bản gốc; điện thoại đọc cần PIN; mỗi lần đọc qua bot hay điện thoại là một dòng audit; bộ lọc như mục Session. Rủi ro còn lại PM chấp nhận: một lần chạy bị chèn lệnh có thể mã hóa bí mật để lọt qua mọi bộ lọc, và Discord nằm ngoài hàng rào mạng của lần chạy; `security-reviewer` xem lại khi V3 và V7 thiết kế phần này.
- **O2. Quay về bản cũ sau khi host đã thêm bước lưu trữ.** (a) Chấp nhận như hôm nay: host cũ chỉ chạy terminal. (b) Mức sàn cho từng bước lưu trữ. **Quyết định của PM (2026-12-11): (b)**, theo đề xuất. Từ V1, mỗi bước lưu trữ ghi "host từ bước N trở lên vẫn mở được"; bước chỉ thêm bảng hay cột để hiển thị thì không nâng sàn; bước nào giữ một trần quyền, một lần hủy hiệu lực, một lần thu hồi hay trạng thái nút dừng khẩn cấp thì luôn nâng sàn, để host cũ từ chối kho đó.
- **O3. Desktop cũ không mở được workflow có bước kiểm tra (V4).** (a) Chấp nhận, như `push` của chặng hôm nay. (b) Bước kiểm tra ở bản ghi riêng. **Mặc định của EM: (a).** Desktop cũ vẫn thấy workflow trong danh sách nhưng không mở được.
- **O4. Khi V2 thêm trường cho agent definition, quy tắc monitor đã duyệt có bị hủy không?** (a) Mọi quy tắc. (b) Chỉ quy tắc dùng một Role đã có bản ghi định nghĩa. **Mặc định của EM: (b).**
- **O5. Lead của Đội và của department là ai?** (a) Một agent definition, chỉ được đề xuất. (b) Người dùng. (c) Không có lead ở V2. **Mặc định của EM: (a)**: lead chỉ đề xuất; người dùng hoặc policy quyết.
- **O6. Chia V2 và V5 mỗi phase thành hai?** (a) Có. (b) Không. **Mặc định của EM: (a)**: V2a, V2b, V5a, V5b, mỗi phần một vòng QA.
- **O7. Lý do của D6, D7 và D9.** (a) PM nói một câu lý do cho mỗi quyết định. (b) Ghi "lý do không được ghi". **Quyết định của PM (2026-12-11): (a)**, nhưng PM chưa đưa câu nào. Ba dòng D6, D7, D9 vẫn là bản nháp với "Lý do: chờ PM".
- **O8. Host hay policy có được bắt đầu workflow riêng của repo (`.claude/workflows/*.js`) không?** (a) Không bao giờ. (b) Host, khi người dùng bấm. (c) Cả policy. **Mặc định của EM: (a)**: chỉ người dùng chạy nó trong phiên Claude của mình; department chỉ gắn nhãn; xem lại sau V10.
- **O9. Một policy có được đặt tên một bí mật cho các lần chạy của nó không?** (a) Không. (b) Có, với token hẹp. **Quyết định của PM (2026-12-11): (a).** Policy không bao giờ đặt tên bí mật; mọi lần chạy cần bí mật cần một người duyệt lần đó; xem lại khi V9 được thiết kế.

**Decided before the questions:** a policy never starts work on a host that cannot fence a run, whatever the host's allow switch says (security B1, first row, item 5: "Policy-controlled autonomy is off on machines without a sandbox"). The allow switch of IKE-271 covers monitor rules, V1 column rules and today's other unattended starts, never a V9 policy (T5). **Cost for the owner:** Windows never fences today, so on Windows V9 policies never run, the void on becoming fenced never fires and the audit record is never tamper-evident; and on any host that was ever unfenced, a run may have planted an approval the void cannot see.

Open words, fixed by the PM when V2 or V9 is designed (no question now): department, lead, policy.

## Diagram in words

```
OUTSIDE
  [Desktop window]  [Phone page]  [Discord]  [Local API client]  [Webhook sender]  [Remote host]  [Extension (WASM, in host)]

  Desktop --wire:hello, wire:desktop.prove, Need::Desktop commands--> Event Protocol
  Event Protocol --pushed frames, wire:task.watch--> Desktop (Tauri events pty-data:<id>, task-event, host-lost)
  Phone page --POST /v1/decide (device token + PIN)--> Execution (gate_decide_by; V1: item close)
  Discord --long polling: ask, reject, stop--> Execution (cancel_task, wfrun_cancel)
  Local API client --HTTP token, proposals--> Execution (api queue)
  Webhook sender --POST 127.0.0.1:47824--> Execution (monitor wake)
  Extension --reaction_task, reaction_run--> Execution
  Remote host <--iketerm-host proxy over SSH-- Desktop (V1 to V7); <-- Daemon (V8)

LAYERS
  [Desktop]
     | wire commands / pushed frames
  [Event Protocol]  (msg.rs Command + caps, PROTO 1, frame.rs, event envelope)
     | dispatch (server.rs) after roles.rs need()
  [Daemon]  (lifecycle, server, roles, store, queue V3, control plane V8)
     | Tasks functions: create, start, wfrun_start_by, gate_decide
  [Execution]  (Lượt giao, lần chạy, Plan, lần chạy quy trình, Gate, Việc relation V1, queue V3, checks V4, graph V5, policy V9)
     | Registry::start(RunRequest), RunHandle::cancel      ^ RunEvent via RunSink; wire:runtime.event (hook)
  [Agent Runtime]  (RuntimeAdapter: claude, fake; AdapterCaps; Guard)
     | SessionHost::spawn, kill, state                     ^ RunEvent::Started.runtime_session (phiên Claude)
  [Session]  (phiên terminal: Session + ring; phiên Claude id; phiên nền seen by Desktop)
     | session_running, session_exited --> Execution (N2, N4)

  Execution --EventLog::append / append_linked--> [Event log]
  Execution --same transaction--> [Host store]  (V1: audit row with every D transition)
  Daemon --keychain functions--> [Key store]

STORAGE
  [Host store host.db]: Lượt giao, lần chạy, Plans, gates, Roles, workflows, lần chạy quy trình, monitors and rules,
      extensions, API tokens and requests, phone devices, repo notes; V1 Việc, column rules, audit record;
      V2 definition records, Đội, departments, workflow uses; V3 queue; V4 checks; V5 graphs; V8 remote hosts; V9 policies, Giao lại
  [Event log events/*.jsonl]: observations and notices, 30 days, 200 MB; never output or secrets
  [Key store]: tracker, bot and webhook tokens (H4); none of the target model
  [Repo files]: the repo's code, .claude/agents and .claude/workflows/*.js (read only), the source of the repo id
  [Desktop files]: saved layout, view choices, Desktop private key, remote host list (until V8)

NONE YET
  Internal Agent read tools (V6) -> Execution: none yet
  Giao lại host tool (V9) -> Execution: none yet
  Local host -> remote host dispatch (V8): none yet
```

## Decision lines for PLAN.md

The EM copies these into `PLAN.md` section 6 when the owner approves this document (R15). Written in the language of that section. Dated 2026-12-10 for the plan decisions (the day they were taken) and 2026-12-11 for the V0-5 decisions.

The D6, D7 and D9 lines are **drafts**: the PM chose to give one sentence of reason for each (O7 a, 2026-12-11) and has not given it yet. The EM fills it in before copying them.

- **D6 (2026-12-10, quyết định của PM, IKE-269; bản nháp):** tổ chức agent có department, lead và vòng đời đầy đủ. Lý do: chờ PM (O7). Phương án bỏ: Agent Definition và Đội, instance là một lần chạy, department chỉ là nhãn (đề xuất của báo cáo). Hệ quả: V2 lớn hơn (XL, chia hai), quy tắc 2026-11-25 được viết lại (dòng cuối).
- **D7 (2026-12-10, quyết định của PM, IKE-269; bản nháp):** engine đồ thị mới cho workflow. Lý do: chờ PM (O7). Phương án bỏ: giữ mô hình chặng và thêm canvas, bước lệnh, điều kiện, retry (đề xuất của báo cáo). Hệ quả: V5 thành XL, chia V5a và V5b.
- **D8 (2026-12-10, quyết định của PM, IKE-269):** làm sạch hợp đồng runtime và thêm test conformance; chưa thêm runtime thứ hai. Lý do (của đề xuất, PM theo đề xuất): độc lập nhà cung cấp mà không đổi hàng rào lấy số lượng runtime (discovery C1). Phương án bỏ: chỉ Claude; thêm một runtime CLI ngay (cần lời đồng ý và tài khoản); provider qua API (đổi bản chất sản phẩm).
- **D9 (2026-12-10, quyết định của PM, IKE-269; bản nháp):** policy được bắt đầu việc mà không cần duyệt từng lần chạy. Không bao giờ duyệt trước (lời PM): force-push, deploy hoặc release, đổi policy, cài extension; bí mật vẫn phải duyệt. Policy không bao giờ đặt tên một bí mật; lần chạy cần bí mật cần một người duyệt lần đó (quyết định của PM, O9 a, 2026-12-11; xem lại khi thiết kế V9). Không Giao lại trong lúc chạy cho tới sau V2; sau đó mọi Giao lại đi qua host. Mặc định bảo mật, không phải lời PM: policy không bao giờ chạy trên host không có hàng rào (báo cáo bảo mật B1, dòng đầu, mục 5). Lý do: chờ PM (O7). Phương án bỏ: giữ "mọi lần bắt đầu phải truy về một lần duyệt" như đề xuất. Mặc định của spec V0-5, không phải lời PM: danh sách dài hơn của quy tắc bảo mật 12 (thêm push lên nhánh được bảo vệ, publish, xóa nhánh từ xa, đổi quyền, đọc kho bí mật) là danh sách ràng buộc policy; bốn mục của PM là tập con của nó.
- **D11 (2026-12-10, quyết định của PM, IKE-269):** quyết định (duyệt, policy, thay đổi an toàn) giữ một năm, tách khỏi nhật ký sự kiện. Lý do (của đề xuất, PM theo đề xuất): nhật ký bị xóa sau 30 ngày hoặc 200 MB và đang là dấu vết kiểm toán duy nhất. Phương án bỏ: giữ nguyên. Thiết kế của architect, không phải lời PM: một bảng chỉ ghi thêm trong `host.db`, mỗi dòng nối với dòng trước bằng HMAC có khóa nằm trong kho khóa của hệ điều hành, ghi cùng giao dịch với trạng thái, có dòng mốc khi xóa dòng cũ, không lệnh nào sửa hay xóa dòng; trên host không có hàng rào thì không chống sửa được; phương án bỏ: tệp JSONL riêng (không ghi cùng giao dịch được), giữ nhật ký lâu hơn (giữ cả mọi quan sát một năm).
- **D-V05-1 (2026-12-11, quyết định của PM, IKE-286):** agent instance suy ra từ lần chạy (định nghĩa và version của agent), không có bảng. Chỉ thêm bản ghi khi V9 (Giao lại) cần. Lý do: trạng thái đang làm của agent (C2) đã đọc được từ lần chạy, và thêm bảng sau này chỉ là thêm cột và bảng, không đổi dây. Phương án bỏ: bản ghi lưu từ V2 (thêm bảng và trạng thái phải khớp với lần chạy); suy ra ở V2 rồi thành bản ghi ở V9 không nêu ngưỡng.
- **D-V05-2 (2026-12-11, quyết định của PM, IKE-286):** host cục bộ sở hữu Việc; host từ xa chỉ chạy Lượt giao. Desktop điều phối nhiều host ở V1 đến V7, host cục bộ làm việc đó từ V8. Lý do: luật và board phải chạy khi app đóng. Phương án bỏ: Desktop sở hữu Việc; Việc là tệp trong repo.
- **D-V05-3 (2026-12-11, quyết định của PM, IKE-286):** workflow là mẫu mà department dùng để tạo lần chạy quy trình; workflow vẫn nằm trong repo và host; department quyết ai chạy và với agent nào. Lý do: giữ ý của quy tắc cũ (đi theo workflow của repo) mà vẫn cho department có việc làm. Phương án bỏ: department sở hữu workflow (đổi Agents view nhiều nhất); hai mô hình tách rời (V2 có hai mô hình cho người dùng hiểu).
- **D-V05-4 (2026-12-11, quyết định của PM, IKE-286):** V4 làm trước trên mô hình chặng; engine đồ thị của V5 coi mỗi chuỗi chặng là một đồ thị đặc biệt, nên V4 không phải làm lại. Lý do: chuỗi chặng là một trường hợp con của đồ thị, và V4 không phải chờ V5. Phương án bỏ: V4 rồi V5 làm hai lần; engine đồ thị trước, V4 chờ.
- **Quy tắc 2026-11-25, viết lại (2026-12-11, IKE-286, theo D6 và D-V05-3):** Agents view hiện workflow riêng của từng repo đúng như nó là, không ép một pipeline cố định; department quyết ai chạy workflow và với agent nào, bằng cách dùng nó làm mẫu cho lần chạy quy trình; view gom các lần chạy đó theo department và Đội, và một lần chạy bắt đầu ngoài mọi department vẫn hiện.
- **Transcript của lần chạy không có terminal (2026-12-11, IKE-286, quyết định của PM, O1 c; không theo đề xuất (b) của architect):** host giữ mỗi lần chạy một tệp trong thư mục dữ liệu, có trần kích thước và hạn xóa; lọc bí mật trước khi ghi; không bao giờ đọc qua kết nối chỉ đọc; không bao giờ đưa cho model mà không bọc khung dữ liệu. Bot và điện thoại đọc được lời của assistant đã lọc của một repo khi chủ sản phẩm bật cho repo đó: tắt mặc định, chỉ bật ở Desktop, theo đường dẫn đã duyệt, điện thoại cần PIN, mỗi lần đọc là một dòng audit, không bao giờ thấy kết quả công cụ hay bản gốc. Rủi ro đã biết và được chấp nhận: bot có thể trích bí mật ra Discord nếu bộ lọc sót (báo cáo bảo mật A4.1), và một lần chạy bị chèn lệnh có thể mã hóa bí mật để lọt qua bộ lọc; `security-reviewer` xem lại khi thiết kế V3 và V7. Phương án bỏ: không giữ transcript; chỉ Desktop đọc.
- **Mức sàn của kho host (2026-12-11, IKE-286, quyết định của PM, O2 b):** từ V1 mỗi bước lưu trữ ghi bản host thấp nhất còn mở được kho; bước chỉ thêm bảng hay cột để hiển thị không nâng sàn; bước giữ trần quyền, lần hủy hiệu lực, lần thu hồi hay trạng thái nút dừng khẩn cấp luôn nâng sàn. Lý do: quay về một bản không mất việc đang chờ, và host cũ không bao giờ chạy lại một quy tắc đã thu hồi. Phương án bỏ: host cũ từ chối mọi kho mới (như hôm nay).
- **Mặc định của EM, chưa hỏi PM (2026-12-11, IKE-286):** Desktop cũ không mở được workflow có bước kiểm tra (O3 a); V2 chỉ hủy quy tắc monitor dùng Role đã có bản ghi định nghĩa (O4 b); lead là một agent definition chỉ được đề xuất (O5 a); V2 và V5 mỗi phase chia hai, mỗi phần một vòng QA (O6 a); host và policy không bắt đầu workflow riêng của repo, xem lại sau V10 (O8 a).
