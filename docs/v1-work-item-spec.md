# V1: the Việc and one board, split into steps, and the full spec of step V1-1 (IKE-287)

Spec of 2026-12-11, written after the owner approved `docs/v3-architecture-proposal.md` (decisions D6, D7, D8, D9, D11, the V0-5 decisions, the store floor and the transcript are in `PLAN.md`). Phase V1 of `docs/product-goal-v3-plan.md` (section 2.1 and the V1 row of section 2.2; D5 decided: a thin Việc of ikeTerm's own). It builds on `docs/v0-1-glossary-spec.md` (the words are final: **Việc** = work item, **Lượt giao** = execution, today's host `Task`, **lần chạy** = attempt, today's host `Execution`, **phiên terminal**, **Đội**, **Giao lại**), `docs/v0-2-ids-spec.md` (event id, `hostUid`, `corr`, `cause`) and `docs/v0-4-state-machines-spec.md` (table A, guards G0, G4, G5, G6, the re-entry RE6, the lists of tests of its AC19 to AC23). **No shell was available while this was written:** the ticket text is the one in the request that started this spec, not read through `scripts/linear.mjs`; nothing was run; every `file:line` below was read in this session.

**Decided and not asked again.** Six Việc statuses (Chờ xếp, Chưa giao, Đang làm, Chờ duyệt, Xong, Đã hủy); Xong by the proven Desktop and by a paired phone with its PIN; a failed lần chạy never changes a Việc; "bị chặn" is a flag; the local host owns every Việc (D-V05-2); the agent instance is derived; a project is a repo (D-V05-6): the repo id is a label, the scope is an approved folder path; D5, a thin Việc.

**Decided by the PM, 2026-12-11, after this spec was first written (section 7):** the split V1-1 to V1-9 and its order are approved as written; Q1 (a Việc may exist without a repo, and the host refuses to assign it before it has one); Q2 (a Việc in Chờ xếp makes the host refuse every start of a Lượt giao for it). Q3 to Q6 are not asked yet: each is asked before the step it belongs to (section 6). The ticket of V1-1 is created; the EM adds its id here.

**Not checked:** `src-tauri/src/host/tasks/phone_web.rs` and `phone_ops.rs` (the facts about the phone path are the V0-4 spec's, re-read there on 2026-12-11); `host/roles.rs` beyond the `need` match lines found by grep (`:26`, `:66`, `:113`); `host/desktops.rs` beyond its function list; the struct bodies of `Task` and `Execution` (grep only); where a pull request address is kept after `review.pr_create` (`host/tasks/review.rs` not opened); the body of `host/store.rs` migrations 1 to 27 (only the loader at `:563-586` and the tests that name it); `src/components/AgentsBoard.tsx`; `docs/frd/02-agents.md`; `docs/ui-sandbox/`; the Desktop's Tauri forwarding layer in `pty_host.rs` for a new cap; `product-goal-v3-security.md` outside D2 (rows P0, P1, P2 read); `docs/v0-1-glossary-spec.md` section 8 (the word list is taken from the V0-4 spec and the proposal). `scripts/states.check.mjs` (V0-4 AC15, optional) does not exist: a Glob of `scripts/*.check.mjs` finds only `agents`, `capabilities` and `glossary`.

**Ticket IKE-287 to this spec.** The EM checks each row against `node scripts/linear.mjs show IKE-287`.

| Ticket text | Spec | Reading to confirm |
| ----------- | ---- | ------------------ |
| "work_items table and type with tasks.work_item_id" | V1-1, AC7 to AC22 | the table name and the column name are the architect's; the link is stored on a root Lượt giao only (proposal, "Việc and its execution") |
| "import and link of tracker tickets and board cards" | V1-4 | the Desktop reads the tracker; the host never holds a tracker token (proposal, "Where each entity's data lives") |
| "one board with configurable columns and a card showing the newest run, a separate needs-you mark, cost and PR" | V1-3 (the host side), V1-4 (the screens) | columns map to the six statuses (default, section 5) |
| "board actions call the host (wfrun.start, execution.start)" | V1-5 | |
| "column auto-run becomes a host rule with the existing approval, hourly cap and the H1 fence check" | V1-8; Q4 | "H1 fence check" is read as plan D1, `refuse_unattended` and the allow switch (IKE-271) |
| "detail page; backlog and list views" | V1-3, V1-4 | |
| "assigning an agent starts nothing while the item is in backlog" | V1-1 (guard), AC16, AC31; PM decisions D-V1-1, D-V1-2 | V1 has no agent assignee (V2); the sentence is read as: the host refuses every start of a Lượt giao for a Việc in Chờ xếp, and refuses to link a Lượt giao to a Việc that has no repo |
| "one QA round (close the app, a rule-started item still runs)" | V1-9 | |
| "a work item never holds a secret; every start records decided_by" | AC26, AC18, AC19; V1-8 | |
| the proposal's additions: kill switch without the Desktop; keyed audit chain with checkpoint; void of standing approvals when a host becomes fenced; only a Desktop-decided move triggers a column rule; store floor; `corr` and `cause` filled | V1-2, V1-7, V1-8, V1-1 (AC3 to AC6, AC23) | the order is section 3.3 |

## 1. Goal

**Phase.** The owner keeps one list of Việc, on one board, and every Việc shows what its Lượt giao are doing without any run changing the Việc's status. Board actions and column rules run on the host, so a rule-started Việc still runs with the app closed, under controls that exist before the first rule runs unattended. The plan's words: a card shows "the state of its newest run, a separate needs-you mark, cost summed over runs, the pull request", and "auto-run becomes a host rule with the existing approval, hourly cap and fence check". The owner's own words for the Việc (V0-4 section 11) are kept as decided.

**Users.** The owner at the Desktop; the owner away, at a paired phone (close a Việc, stop everything); the engineers of V2 and V4, who build on the Việc; the security reviewer; an owner who still has an older Desktop on a newer host.

**Stories of the phase.**
- As the owner, I keep my work as Việc with a status, a parent, an assignee and acceptance criteria, so that one list says what is open.
- As the owner, I import a tracker ticket or a board card as a Việc with a link back, so that I do not retype it.
- As the owner, I see on each card the state of its newest Lượt giao, a mark when something needs me, the cost and the pull request, so that I decide without opening each run.
- As the owner, I park a Việc in Chờ xếp and nothing starts for it until I move it, so that parked work stays parked.
- As the owner, I set a column to start a workflow when I drag a Việc into it, and it runs with the app closed, so that I need not sit at the window.
- As the owner away from the Desktop, I stop every automatic start from the phone page or a command on the host, so that a runaway rule ends without the Desktop.
- As the owner, I close a Việc from my paired phone with my PIN, so that finished work is closed when I am away.
- As a reviewer, I find who decided every status and every start of a Việc in the host's audit record, so that I check one place.
- As the owner of an older Desktop or an older host, I notice nothing wrong when the other side is newer, and I can go back one release (V1-1 alone: from V1-2 on, a host of V1-1 refuses a store of V1-2 and runs terminals only; see D6).

## 2. Today

- **Việc: none.** No type, table or wire name (V0-4 2.1). Two boards stand near it on the Desktop. The board of tabs and tickets: `boardOf` puts each ticket in one of four columns from where its giving stands (`src/lib/taskBoard.ts:9`, `:55`), with `needsYou` and a flag from the job (`:32-47`), and lists the sessions no ticket is linked to (`:102`). The board of ticket columns a repo may configure: `BoardColumn` with a `role`, tracker `statuses`, a `handler` (workflow, prompt, none), `setStatus`, `auto` and `max` (`src/lib/boardColumns.ts:12-26`); default "Chưa giao, Đang làm, Chờ duyệt, Xong" (`:40-45`). Records of what was given live in `src/lib/assign.ts` (`Assignment`, `:10-19`, kept 500).
- **Board actions run in the Desktop.** A drop calls `afterMove` (`src/App.tsx:782`), which opens the Give dialog or types into a tab; `deliver` (`:912`) pastes into a tab or makes a worktree and a tab; the host gets only a mirror Lượt giao through `mirrorTask` (`:734`, `task_create`), after the fact. They stop when the app closes.
- **The auto column runs in the Desktop.** A timer reads assigned tickets only while some column has `auto` (`App.tsx:1099-1123`); a ticket whose tracker status moved into a column's `statuses` makes `autoColumn` (`boardColumns.ts:74`) name the column, and `fireColumn` (`App.tsx:891`) holds it to `col.max` (`runningAuto`, `assign.ts:76`) and runs the handler. The comment at `:887-889` says "Nothing is ever sent: a prompt is typed for the user". So today's auto-run **fills** a prompt; it starts no run.
- **The host's shape of a rule** is the monitor rule: only the Desktop approves it (`monitors.rs:442-445`), it must say permissions and a cap on turns, cost or time (`:448-451`), it is bound to a hash of the monitor and of its workflow and roles (`rule_hash` `:216`, `rule_content` `:232`), void when either changes (`rule_void` `:242`), refused where no fence holds unless the host's allow switch is on (`:398-401`), capped per hour (`:403-407`), refused while another run works in the folder (`:408-411`), started as `rule:<id>` through `wfrun_start_by` (`:402`, `:413`).
- **The host store** has `MIGRATIONS` with 27 steps, one transaction each, `user_version` counts them; a store with a higher `user_version` is refused (`src-tauri/src/host/store.rs:563-586`, test `a_database_of_a_newer_host_is_refused_and_left_alone`); the host then runs terminals only (`lifecycle.rs:178-179`, per the proposal). Host ids are `<prefix>-<12 hex>` (`new_id`, `store.rs:316`, as the proposal cites it; not read here).
- **Roles.** Every `Command` has a line in the exhaustive `need` match (`src-tauri/src/host/roles.rs:26`); the Desktop-only list includes `WfRunStart` (`:66`) and ends at `:113`. A read-only connection gets no user text (`:23-30`, per the proposal).
- **Who proved a Desktop.** `desktops::prove` returns a bool (`src-tauri/src/host/desktops.rs:38`). A grep of `src-tauri/src/host` for "fingerprint" finds nothing. So the host does not yet know **which** accepted key proved a connection; V0-4 G5 and security rule 1 need it for `decided_by`.
- **Caps** are in `host_proto/msg.rs:382-424`; `queue` and `tasks` are taken. `PROTO` is 1.
- **Events.** The envelope has `id`, `hostUid` and optional `corr` and `cause` since V0-2; no host event fills `corr` or `cause` (D-V02-4).

## 3. The split

### 3.1 The steps

Size letters as the plan uses them (S one ticket, M 3 to 6, L one phase). Nine steps; each ends green on its own checks and can be released alone. The step list is the analyst's proposal; the architect confirms it with `task-split`.

| Step | Goal | Depends on | Size |
| ---- | ---- | ---------- | ---- |
| **V1-1** | The Việc exists on the host: the store step, the type, the commands under a new cap, G0, G4, G5, G6, ids, `corr`; and the store floor's open rule. No UI, no rule, no phone path. **Full spec in section 4.** | V0 | M, top of M |
| **V1-2** | The audit record: append-only, keyed chain, checkpoint on prune, reader command; V1-1's transitions write their audit row in the same transaction | V1-1 | M |
| **V1-3** | The host's read model of a Việc: newest Lượt giao state, the "cần bạn" mark, cost, pull request, linked Lượt giao, the detail's data; and the Tauri commands that forward every Việc command and read to the Desktop | V1-1 | S to M |
| **V1-4** | The Desktop: one board, list, backlog, detail page; create, edit, move, cancel, reopen; import and link of tracker tickets and board cards | V1-2, V1-3 | L (frontend) |
| **V1-5** | Board actions call the host: giving a Việc starts a Lượt giao or a lần chạy quy trình on the host with the link; the Việc's text reaches the prompt only inside the data frame | V1-4 | M |
| **V1-6** | A paired phone closes a Việc (`POST /v1/decide`, `kind: "item"`) | V1-1, V1-2 | S to M |
| **V1-7** | The kill switch reachable without the Desktop, and the void of every standing approval when a host becomes fenced; both cover today's monitor rules | V1-1 (floor), V1-2 | M |
| **V1-8** | Column rules on the host, with the existing approval, hash, void, hourly cap, fence check; only a Desktop-decided move triggers a rule; `cause` filled; the Desktop timer is retired for a host that has the rule | V1-2, V1-4, V1-5, V1-7 | M to L |
| **V1-9** | One QA round: close the app, a rule-started Việc still runs; the manual checks of every step | V1-1 to V1-8 | S |

### 3.2 What each step may and may not change, its controls and its tests

**V1-1.** May change: `host/store.rs` (step 28 and the open rule), a new Việc module and its commands in the host, `host_proto` (one new cap and the commands' types), `roles.rs` (one line per command), `tasks.rs` (the start check, G6), `desktops.rs` and the connection (the key that proved it), `eventlog` callers (the `corr` of linked events), the glossary and event table of `docs/guide/02-kien-truc.md`. May not change: any `Task`, `Execution`, `Plan`, `Gate` or `Grant` field or answer; `task.*` and `execution.*` names; tables L to GT of V0-4; any file under `src/`; the phone page; any rule. Controls: G0, G4 (the function and its refusals), G5, G6; the fingerprint; no secret in a Việc; rule 7 (the host builds no prompt from a Việc's text); floor. Tests it owns: V0-4 AC19 (function level), AC20, AC21, AC22 (decider on the status row), the floor's rollback test.

**V1-2.** May change: `host/store.rs` (step 29, the audit table), the key store use of `keychain.rs`, `src-tauri/src/monitor.rs` (the Tauri `secret_*` name check for the reserved `audit:` key name), the decision paths of gates, Plans and workflow runs in `src-tauri/src/host/tasks/`, the daily prune of the host, one Desktop-only reader command, the sandbox's list of fenced files (`HOST_FILES`, if the key store file needs it). May not change: the event log's retention (30 days, 200 MB); any decision's behaviour, except the one PM decision of 2026-12-11 (extended 2026-12-12: a host with NO key store records unchained rows marked `key_id=none` and refuses nothing; the refusal applies only to a key store that exists and is locked or unavailable): while the audit key is unusable, a decision that approves, opens, closes or links is refused and a stop-class decision (cancel, reject, block, unblock, unlink) still runs, with an unchained row. The step also writes the newest row's count and link to the event log (detects a cut-off tail for 30 days). Full list in `docs/v1-2-audit-spec.md`. Controls (security D2 row P0): the audit write joins the status transaction (G5) and every audit row names the decider; the chain is keyed with a key in the OS key store, not in a host file; a checkpoint row carries the link of the last removed row when the daily prune drops rows older than a year; no wire command edits or deletes an audit row; the reader is Desktop-only; on a host that cannot fence a run the audit is marked not tamper-evident beside the audit view. Tests it owns: V0-4 AC22 (second half: the log made to fail, the audit row and the status row both exist); an edited audit row is detected; deleting every event-log file deletes no audit row; a fenced run cannot read the chain key, on each OS (**manual** on Windows: it never fences, the test says "not tamper-evident" instead). Step 29 **raises the store floor to 29** (PM decision 2026-12-11): a host of V1-1 refuses the store and runs terminals only, so no decision is ever made without an audit row (D6). It wires V1-1's transitions, including link and unlink; rows before V1-2 are not back-filled, and **no Desktop code calls a Việc command until V1-2 is merged**, so no real Việc is made unaudited.

**V1-3.** May change: the host's read side for a Việc (Desktop-only commands; never `Need::Read`), and the Tauri forwarding layer (`pty_host.rs`, `lib.rs`) for every Việc command and read and the audit reader, so that V1-4 touches `src/` only; the new `Command` variants and cap in `host_proto` and `roles.rs`; `corr` callers in the event log; `host/store.rs` (**step 30, which raises the floor to 30: a host of V1-2 refuses the store**, per PM 2026-12-12); the end write of a lần chạy (`execution_update`); the link and unlink in `host/store/items.rs`; run deletion in `host/store.rs` (`delete_run` deletes the same rows and copies one pull request address to the Việc); `host/tasks/review.rs` and `push.rs` (the pull request address, cleaned); the existing tests that build a 29-step store. May not change: any answer of `task.list`, `task.watch`, `hello` (the one change of `review.pr_create`'s `url`, cleaned and possibly empty, is named in `docs/v1-3-read-model-spec.md` 3.5). Controls: the "cần bạn" mark is **read** from the newest Lượt giao, its gates and Plans and is never stored or written as a status (G0); the cost is the sum of the Việc's per-lần-chạy cost records (PM 2026-12-12: the Việc **keeps** its cost when a run is pruned, and unlinking a Lượt giao takes its counted cost off); the detail's runs, Plan, gates and events are those whose root is the Việc's Lượt giao (the events by their `corr`), and its diff is the one the existing `review.read` and `review.diff` give for the folder of the newest Lượt giao. Tests it owns: the mark is true for a pending gate, a failed Lượt giao and a waiting lần chạy and false otherwise, with no change to any status or revision; the cost equals the sum; an unlinked Lượt giao appears on no Việc. Also decides, with the architect, whether `corr` is extended to `gate.*`, `plan.*` and `wfrun.*` events of a linked chain (V1-1 fills `task.*` and `execution.*` only).

**V1-4.** May change: `src/` (board, list, backlog, detail, import) and `e2e/`; no file under `src-tauri/` (the forwarding is V1-3's), so it may run beside V1-6 and V1-7. May not change: the board of tabs and the board of tickets for a host **without** the cap (they stay as they are, with their own timer); host code. A new Desktop never runs its own timer and the host rule for one repo together. Controls: a Việc's text renders as text, never as markup (security D2 row P2); the Desktop sends the host a tracker ticket's key, title and link only, never its body or a token. Tests it owns: the import and the link; a card with the mark and a cost; backlog and list views; a host without the cap shows the old boards; `npx tsc --noEmit` and one Playwright spec at a time.

**V1-5.** May change: `deliver` and `afterMove` paths for a card of a Việc, the Desktop's call of `wfrun.start` and `execution.start` with the Việc's link. May not change: the start commands' meaning for an unlinked Lượt giao; the worktree is still made by the Desktop (V8 moves it). Controls: the text of a Việc goes into a prompt only inside the data frame (security D2 row P2: a Việc whose description holds an instruction reaches the prompt as data); a start is decided by the Desktop (L2 by hand); G6 at the first start. Tests it owns: V0-4 AC21's start refusal for a run started for a closed Việc; the data-frame test; a board action while the host is stopping.

**V1-6.** May change: `phone_web.rs` (a new `kind: "item"`, close only), the phone page's list of Việc. May not change: gates and proposals on the page; the PIN rules. Controls: V0-4 7.4 and D-V04-2, D-V04-8, D-V04-9: the device token, the PIN, the lock after wrong tries, the home-network refusal; the status and revision the page showed; a phone close never counts as approval of anything later. Tests it owns: V0-4 AC19 through the path (a wrong PIN, a locked PIN, an unpaired token, a device name instead of the id), AC20 replay through the path, and AC23's V1 half (a phone close triggers no column rule: shared with V1-8). Security review: yes, before merge.

**V1-7.** May change: a host CLI command and a phone-page action for the stop, the stop state in the store (raises the floor), the check in every start made by a rule, a monitor or a queued start, the void when `sandbox.set` or the host's own reading shows the fence now holds where it did not. May not change: who may start work by hand. Controls (security D2 row P1, rule 14): the kill switch only stops, never starts; it reaches the host with the app closed; the stop state survives a restart; every standing approval (monitor rules, later column rules) is void when the host goes from unfenced to fenced, and the owner approves again at the Desktop. Tests it owns: with the app closed the switch stops a monitor rule's start; the state survives a host restart; `sandbox.set` from unfenced to fenced voids a monitor rule; the stored void raises the floor (an older host refuses the store). The residual risk the proposal states (an unfenced run plants its own approval, then sets the fence itself) is shown to the owner; it is not closed here.

**V1-8.** May change: a store step for column rules (raises the floor), the rule's approval and its commands, the trigger on a Desktop-decided move, `cause` on a start a decision caused, the Desktop's conversion of a repo's columns to rules after the owner confirms (that confirmation is the rule's approval), the retirement of the Desktop timer for a host with the rule. May not change: the monitor rule's behaviour; A10 stays out (a rule never moves a Việc in V1). Controls: the approval is the Desktop's, bound to a hash of the rule, its workflow and roles; void when any changes; an hourly cap and a cap on turns, cost or time; the fence check and the allow switch (G3); one run at a time in the approved folder; the kill switch and the void of V1-7; `decided_by = rule:<id>` and an audit row for the approval, each start, each void; **only a move decided at the Desktop triggers a rule; a close from a phone and any move made by a rule never do, and a tracker change does not either (Q4)** (V0-4 AC23 applied early); no double start while an older Desktop still runs its timer (section 5, default D4). Tests it owns: V0-4 AC23's V1 half; a rule fires on a Desktop move and on no other event; with the app closed a rule-started Việc still runs (the QA row); a host that is not fenced and not allowed refuses the start; a changed workflow voids the rule.

**V1-9.** One real-app round (skill `real-app-check`): the app closed and a rule-started Việc still runs; the kill switch from a terminal with the app closed; the phone close with a real phone and PIN; the host of the release before going back one hop; an old Desktop against the new host. It has its own ticket.

### 3.3 Order

1. V1-1, V1-2, V1-3 in that order, one engineer at a time on the Rust crate (two engineers building it at once break each other's builds, V0-2 section 10.6).
2. V1-4 (frontend) may start when V1-2 and V1-3 are merged and runs beside the Rust steps V1-6 and V1-7.
3. V1-5 after V1-4. V1-6 after V1-2. V1-7 after V1-2; both touch different files except the phone page, so V1-7's phone action waits for V1-6.
4. **Safety gate.** V1-8 does not start before V1-1 (the floor), V1-2 (the audit chain), V1-7 (the kill switch and the void) are merged and in a release. No column rule runs, on any host, in a release that lacks the floor, the audit chain, the kill switch and the void. This is the one line the EM copies into V1-8's ticket.
5. **If V1 grows past one phase** (the proposal's own fallback): V1-1, V1-2 and V1-7 ship first, with V1-7's command-line switch only; its phone action ships with V1-6, which then joins this first group. The board screens (V1-4, V1-5) wait, and V1-8 follows the screens.
6. V1-9 last.

### 3.4 Where the tests of V0-4 AC19 to AC23 go

| V0-4 AC | Owner |
| ------- | ----- |
| AC19 (a refusal test per caller class of `item_close_by`) | V1-1 at function level (the eight cases, AC13 here); V1-6 through the phone path |
| AC20 (compare-and-set, replay) | V1-1 (AC12); V1-6 through the phone path |
| AC21 (refusals under the start lock, L2 and L3 refuse a closed Việc) | V1-1 (AC14, AC15); V1-5 for the run start path |
| AC22 (decider in the same write as the status) | V1-1 (decider on the status row, AC18); V1-2 (audit row in the same transaction, log failing) |
| AC23 (a later rule reads the stored status row; only `decided_by = desktop` counts as approval) | V1-8 for the column rule (a phone close triggers nothing); V4 and V9 for their rules |

## 4. Step V1-1 in full: the Việc on the host

### 4.1 Goal

A Việc exists in the host's store, with its six statuses, its parent, its link to Lượt giao and its record of who decided its last status, and the host enforces who may change it and when. Nothing in the Desktop calls it yet. Why first: it is new tables and new commands only, it needs no UI and no rule, and every later step stands on its guards. The step also ships the store floor's **open rule** now, because a host can open a newer store only if it already has the rule: the release that carries step 28 must be the first host that can still open step 29 and later.

### 4.2 Behaviour

**The store floor (open rule).** Each store step from 28 on records the lowest host version that may still open the store after it. Step 28 raises nothing for display-only data: its record names the version that ships it. A host opens a store with more steps than it knows when the store's newest recorded floor is at or below the host's own version; it leaves the tables it does not know as they are and serves everything it does know. It refuses the store, as today, when the floor is above its version or when a newer step has no record (a missing record counts as "raises"). A step that holds a ceiling, a void, a revocation or kill-switch state always raises the floor (later steps; V1-1 raises none). A host from before V1-1 still refuses a store above its steps: that is the one hop the proposal accepts for the first V1 release.

**The Việc.** A record with: an id; a key `<PREFIX>-<n>` from a counter per host; a type; a parent Việc; a title; a description; acceptance criteria; a status; a revision; a priority; labels; an assignee (a person's name as text in V1; agents, Đội and workflow uses are V2); a source link (a tracker, a ticket key, an address; no ticket text beyond the title); the blocked flag and its reason; a repo (an approved folder path, with the repo id as a label, `repo_id` of `host/repoid.rs`; never a scope); `decided_by`, the key fingerprint or phone device id, and the time of the last status write; the times of creation and change. The repo is optional when the Việc is created and may be set or changed later by the Desktop; a Việc may sit without one in any status (D-V1-1). It is required before the Việc is assigned: the host refuses to link a Lượt giao to a Việc that has no repo, and refuses every start of a Lượt giao for one (G6).

**Commands (Desktop only, one new cap; names are the architect's, `item.*` is the draft).** Create; get and list (Desktop-only because they carry user text); edit the fields other than status; move (A2, A3, A4, A5, A11); cancel (A7); close (A6, through the one function below); reopen (A8); block and unblock by a person (A9); link and unlink a root Lượt giao. Every status command carries the status and revision the client saw (G5).

**The one function that writes `done` (G4).** One host function writes `done` and accepts only `desktop` (with the fingerprint of the key that proved the connection) or `phone:<device id>` (the id the host made at pairing, of a device that is paired now). It refuses every other `by`. In V1-1 it has **one** non-test caller, the Desktop's close command; the phone path is V1-6. No queue entry or proposal may name `done` as a target; V1-1 builds no proposal kind for a Việc.

**The moves.** Exactly the rows of V0-4 table A that a person causes: A1 create (status Chờ xếp, or Chưa giao when the client asks), A2 Chờ xếp to Chưa giao, A3 Chưa giao to Đang làm, A4 Đang làm to Chờ duyệt, A5 Chờ duyệt to Đang làm or Chưa giao, A11 Đang làm to Chưa giao, A6 to Xong, A7 to Đã hủy, A8 reopen to Chưa giao, A9 the flag. A10 (a rule moves a Việc) is not built: a move whose `by` is a rule is refused. A9's dependency-driven setting by the host is not built.

**Compare-and-set (G5).** A status write holds only if the status and the revision the client saw are still the stored ones; otherwise it is refused with "the Việc changed; look again" and nothing is written. Every status write, including a reopen, raises the revision by one. The decider (`decided_by`, the fingerprint or device id, the time) is written in the same write. The status is never rebuilt from `item.*` events.

**Refusals enforced by the host (G6).** A Lượt giao names at most one Việc, stored on a root Lượt giao only; a step of a Plan or a lần chạy quy trình reaches its Việc through its root; one host function answers "which Việc is this Lượt giao's" and every guard uses it. (1) A move to Xong or Đã hủy is refused while a lần chạy of any Lượt giao of the Việc is going (`starting` or `running`), with "dừng Lượt giao trước"; the check and the write run under the start lock that `cancel_task` takes. (2) L2 and L3 refuse to start a Lượt giao whose Việc is Xong, Đã hủy **or Chờ xếp** (D-V1-2), by hand at the Desktop too, a Plan or run step included (a step started after the Việc closed or while it is in Chờ xếp, and a run resumed by `wfrun.resume`); the message for Chờ xếp says to move the Việc out of Chờ xếp first. This settles the A2 row of V0-4 table A, whose guard said "V1 decides": the answer is that the host refuses, and the refusal is in the start check of L2 and L3, not in the UI. A Việc never returns to Chờ xếp (no row of table A leads into it), so the refusal ends at the first move out. A new run made for a closed or parked Việc waits for V1-5: until then no start command carries a link, so a run has no Việc before its first start. (3) A Việc with no repo: the host refuses to link a Lượt giao to it, and L2 and L3 refuse every start of a Lượt giao linked to it (a link made before the repo was cleared); the refusal uses an existing `ErrorCode` and says to set the repo first (D-V1-1). The refusals of (2) and (3) stop a start only: a lần chạy that is going is never stopped by a Việc's status or repo (G0). Only a Lượt giao of the local host links to a Việc (proposal: V8 lifts this).

**G0, both ways.** A failed lần chạy, a `lost` lần chạy found at a host start, and a Lượt giao that follows them change no Việc status and no revision. A Việc move writes no row of `tasks` or `executions` and starts, stops or changes no lần chạy.

**Events.** After the write, as a notice, `item.*` events carry only ids and statuses. `corr` is the Việc id on every `item.*` event and on every `task.*` and `execution.*` event of a Lượt giao linked to a Việc; an unlinked Lượt giao's events have no `corr` key.

**No secret, text is data.** A Việc has no field for a credential; a source link is stored without `userinfo`, query and fragment (`hardened::redact` removes only the `userinfo`; the query and fragment are cut as well), and only `http` and `https` addresses are accepted. The host never puts a Việc's title or description into a prompt, an event, a log line or an error; the link resolver answers an id and a status only.

### 4.3 Old Desktop and new host, and the reverse

- A new cap says the host has the commands. `hello` lists it; an old Desktop ignores it and never sends a Việc command. A new Desktop on a host without the cap offers no Việc action and shows no error (V1-4).
- No field is added to `Task`, `Execution`, `Plan`, `Gate`, `Grant`, `Role`, `Workflow` or `WfRunStart`, none to the answers or pushes of `task.list` and `task.watch` (no Việc text for a read-only connection), no variant to any enum or `ErrorCode` an old Desktop reads. The link is set and read through the new commands only.
- **The one exception to "no command changes meaning":** `execution.start` and the other starts of an old Desktop are now refused for a Lượt giao that a new Desktop linked to a Xong or Đã hủy Việc. The refusal uses an existing error code and a message in the app language. It can only happen when a new Desktop linked the Lượt giao first.
- Store: one new numbered step (28), tables and a nullable link column only; no shipped step edited. A host from before V1-1 refuses the store (terminals only; the Việc wait untouched). A host of V1-1 or later opens it. - `PROTO` stays 1.

### 4.4 Stories (V1-1)

- As the engineer of V1-2 to V1-8, I have one place that writes a Việc's status and its decider, so that the audit, the phone and the rule build on it.
- As the owner, I am sure that a Việc is closed only by my Desktop or my paired phone, and that a stale request cannot close or cancel it.
- As the owner, I am sure that a failed run never moves a Việc.
- As the owner of an older Desktop, I notice nothing, except that a start is refused for a Lượt giao that was linked to a closed Việc.
- As the owner who goes back one release after V1-1 alone, I find my store still opens (after V1-2 ships a host of V1-1 refuses it: terminals only).

### 4.5 Acceptance criteria

Checks are Rust tests named by the engineer (`cargo test --manifest-path src-tauri/Cargo.toml --lib <name>`), one per criterion unless another check is named. A test of a status uses a temporary data folder; none touches a Claude item, a keychain or the user's folders. Tests run on the three CI legs.

**The store floor**

- AC1: one new numbered step, 28, tables and a nullable link column only; no earlier step changes. Check: `git diff` of `src-tauri/src/host/store.rs` removes no line inside `MIGRATIONS` before step 28; a test opens a store of 27 steps built by the old code and `PRAGMA user_version` is 28 after, with every earlier row unchanged (in the style of the tests at `store.rs:2123-2151`).
- AC2: each step from 28 records the lowest host version that may open the store after it; step 28 records the version that ships it. Check: Rust test reading the record.
- AC3: a store whose newest recorded floor is at or below the host's version opens even with steps the host does not know; the host runs Lượt giao, workflows and monitors, and the unknown tables are byte-identical after it ran. Check: Rust test over a fixture store with one extra step.
- AC4: a store whose newest floor is above the host's version, or whose newer step has no floor record, is refused and left alone, as today. Check: `a_database_of_a_newer_host_is_refused_and_left_alone` unedited, plus a test for a floor above the version and one for a missing record.
- AC5: rollback by one release. A host built with step 28 as its last opens a store made by a host with one more step that records a low floor, answers `hello`, `task.list`, `wfrun.list`, and a Lượt giao written by it is read back by the newer host. Check: Rust test at the wire level in the style of `an_old_desktop_against_a_new_host_keeps_working`.
- AC6: a host from before this step still refuses the store with terminals only (the accepted one-hop limit). Check: **manual**, phase QA round (V1-9): a host of the release before V1-1 against a store of step 28 on a real install; the existing refusal test, unedited, covers the code path.

**The Việc**

- AC7: create returns a Việc with a unique id `wi-` and 12 hex, a key `<PREFIX>-<n>`, the status Chờ xếp (or Chưa giao when asked), revision 1 and the type from the closed list in section 5. An empty title, a status outside the two, a type outside the list, or a field over its cap is refused with `InvalidArgs` and writes nothing. Check: Rust tests.
- AC8: ids and keys never repeat: 1000 creates, a host restart, 1000 more. The counter does not go back. Check: Rust test.
- AC9: a parent must exist, is not the Việc itself, and makes no cycle; a refused parent writes nothing. Check: Rust test over a chain of three.
- AC10: the allowed moves are exactly A2, A3, A4, A5, A11, A6, A7, A8 of V0-4 table A. Check: a table-driven test over all 36 pairs of statuses through the move, close, cancel and reopen commands: each pair is allowed or refused as the table says, a refused pair writes nothing, and each allowed move raises the revision by exactly one.
- AC11: only the Desktop moves a Việc. A move whose `by` is a rule, an extension, a plan, the chat, an API token or empty is refused and writes nothing; A10 does not exist. Check: Rust test per `by`.
- AC12: compare-and-set. (a) A request made before a reopen is refused after it. (b) The same request sent twice writes once. (c) A request with a status or revision that is not the stored one writes nothing and says "the Việc changed; look again". Check: three Rust tests; the status write is one statement or one transaction (review).
- AC13: the close function. (a) It refuses, and leaves the stored status unchanged, a Rule, an extension, the chat bot, an API token, a Plan, a host-internal caller (the engine, the orchestrator, a monitor, `reconcile`), `phone:<name>` (a name where the device id belongs) and an empty `by`: eight cases. (b) It refuses `phone:<id>` when `<id>` is not a device paired now. (c) It accepts `desktop` and a paired device id called at function level. (d) A scan test over `src-tauri/src` finds exactly one non-test call of the function. Check: Rust tests; the scan is a test.
- AC14: G6 refusal of a close or cancel. A move to Xong or Đã hủy is refused with "dừng Lượt giao trước" and writes nothing while a lần chạy is going for a Lượt giao linked directly, for a Plan step whose root is linked, and for a lần chạy quy trình step whose root is linked. A race of a close against a start leaves either a closed Việc with no new lần chạy, or a started lần chạy and a refused close. Check: three Rust tests and one race test under the start lock.
- AC15: L2 and L3 refuse to start a Lượt giao whose Việc is Xong or Đã hủy (Chờ xếp is AC16), through the root for a Plan step started after the close and for a run step of a run resumed by `wfrun.resume`; after a reopen the start works. (The start of a new run for a closed Việc is V1-5's.) Check: Rust tests; the refusal uses an existing `ErrorCode`.
- AC16 (D-V1-2): L2 and L3 refuse every start of a Lượt giao whose Việc is in Chờ xếp: a start by hand at the Desktop, a start of a Plan step, a step of a resumed lần chạy quy trình, and a start made through the old Desktop's `execution.start`. Each is refused with an existing `ErrorCode`, a message that says to move the Việc out of Chờ xếp first, no lần chạy made and no row of `tasks` or `executions` changed. After A2 (to Chưa giao) the same start works. The refusal is in the host: a test that calls the start function with no Desktop code present passes. Check: Rust tests, one per start path, and one that moves the Việc with A2 and starts again.
- AC17: G0. A failed lần chạy, a `lost` lần chạy at a host start and the Lượt giao that follows leave status and revision of the Việc as they were; a move of the Việc leaves the rows of `tasks` and `executions` as they were. Check: two Rust tests that compare the rows before and after.
- AC18: the decider is written with the status. After each status write the row holds `decided_by`, the fingerprint or device id, and the time. With the event log made to fail, the status row still holds them; with every event-log file deleted, the status is intact. Check: Rust tests.
- AC19: the fingerprint names the key that proved the connection. With two accepted Desktop keys, a close by a connection proved with key B records B's fingerprint, not A's; the value is the same after a host restart and is not a secret (a digest of a public key). Check: Rust test over `desktops` and the connection.
- AC20: the blocked flag is set and cleared by the Desktop with a reason; it changes neither the status nor the revision; the host sets it by no rule. Check: Rust test.
- AC21: reopen (A8) goes from Xong or Đã hủy to Chưa giao, raises the revision, and is the Desktop's only. Check: Rust test.
- AC22: the link. A root Lượt giao links to at most one Việc; linking to another needs an unlink first; a step's Lượt giao and a Lượt giao placed on a remote host are refused; the answer to "which Việc is this Lượt giao's" is its own link or its root's. Check: Rust tests.
- AC23: `corr`. Every `item.*` event and every `task.*` and `execution.*` event of a linked Lượt giao carries `corr` equal to the Việc id; an unlinked Lượt giao's events have no `corr` key; no event holds a title, description or link. The V0-2 test that no host event carries `corr` is edited only to exempt linked Lượt giao. Check: Rust test over a run of task, execution and item events.

- AC31 (D-V1-1): the repo field. (a) A Việc is created with no repo and is accepted in any status it may be created in; the Desktop may set or change the repo later, which raises no status revision. (b) A Việc created or edited with a folder inside a linked worktree stores the main worktree's path and the repo id of that repo as a label, so two worktrees of one repo give one repo id; a path that is not a git folder is refused with `InvalidArgs` and writes nothing. (c) No command takes a repo id as a scope or a grant: a Việc whose repo id equals another's but whose path differs gets no right from it. (d) The host refuses to link a root Lượt giao to a Việc that has no repo, with an existing `ErrorCode` that says to set the repo first, and writes nothing. (e) L2 and L3 refuse every start of a Lượt giao linked to a Việc whose repo was cleared after the link; a lần chạy already going continues (G0). (f) After the repo is set, the link and the start work. Check: Rust tests on temporary repos, one per letter.

**Roles and compatibility**

- AC24: every new command has a line in the `need` match, all `Need::Desktop`; none is `Need::Read`; none is allowed to a hook. Check: the test that enumerates every `Command` (`roles.rs`) extended; `grep -nE "Command::Item" src-tauri/src/host/roles.rs` lists each in the Desktop arm.
- AC25: old and new together. (a) `PROTO` is 1; `msg.rs` gains a cap and new `Command` variants and their types, and no new variant on any enum an old Desktop reads in an answer, and no new `ErrorCode`: `grep -n "pub const PROTO" src-tauri/src/host_proto/msg.rs` prints 1; `git diff` of `host_proto` is reviewed for those two lines. (b) The answers of `task.list`, `task.watch` and `hello` equal stored answers except the new cap in `hello`. (c) `an_old_desktop_against_a_new_host_keeps_working` and `a_new_desktop_against_an_old_host_keeps_working` are extended for the cap and still pass. (d) The one exception is tested: a start by a client that did not link, for a Lượt giao linked to a closed Việc, is refused with an existing code. Check: those tests; the grep and the diff.

**No secret, no text into a prompt**

- AC26: a Việc holds no secret. A source link `https://user:CANARY@h/o/r/issues/1` and `https://h/o/r/issues/1?access_token=CANARY#CANARY` are both stored as `https://h/o/r/issues/1`; `javascript:` and other schemes are refused; the canary is in no store byte (a scan of `host.db`), event, error message or test output. Check: Rust test with a canary.
- AC27: no prompt from a Việc. The link resolver answers an id and a status; no module that builds a prompt (`steprun.rs`, the engine, the runtime adapters) reads a Việc's title or description. Check: a scan test of those files for the Việc module's text accessors.

**Scope, words and platforms**

- AC28: no UI. The change touches no file under `src/`; `npx tsc --noEmit` is unchanged. Check: `git diff --stat`.
- AC29 (EM): `docs/guide/02-kien-truc.md` gets the Việc's words and the `item.*` event kinds in its glossary and event table, each citing a name the code has; the new text uses the glossary's words, no bare "phiên", and no competitor name or wording. Check: `node scripts/glossary.check.mjs` exits 0; the competitor grep of `docs/v0-1-glossary-spec.md` AC14 (its name list) on the changed files returns nothing.
- AC30: the checks pass on macOS, Windows and Linux: `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` and `cargo clippy --manifest-path src-tauri/Cargo.toml --no-default-features --lib --bin iketerm-host -- -D warnings`. Check: the two commands exit 0 and the CI legs are green.
### 4.6 Out of scope

- Any screen, import, board or Tauri forwarding (V1-4); board actions that start work (V1-5); the audit record (V1-2); the read model, the "cần bạn" mark, cost and pull request (V1-3).
- The phone path and its tests (V1-6); the kill switch and the void (V1-7); column rules, A10, and anything that triggers on a move (V1-8).
- The owner's setting of the key prefix (the default is used until V1-4); custom Việc types; comments, history, relations and sprints (D5: thin).
- The dependency-driven A9 (the host sets "bị chặn" by itself); any Việc proposal kind from a bot, an API token, a webhook or an agent (A1 as a proposal); rollup of a parent's status from its children.
- A Lượt giao on a remote host linking to a Việc (V8); a repo id as a scope or a grant; tracker write-back.
- Back-filling `decided_by` of old rows; any change to `Task`, `Execution`, or the tables L to GT of V0-4.

## 5. Defaults the analyst took, not asked

- **D1. Type list, closed in V1:** `epic`, `story`, `task`, `bug`, `research`. A new type later reaches only a client whose cap knows it (the enum rule of the proposal).
- **D2. Key prefix:** `VIEC` until the owner sets one (V1-4).
- **D3. Statuses on the board:** a repo's columns map to the six statuses by their `role` (extended from four to six values); Chờ xếp shows in the list and backlog view and as a column the owner may turn on; Đã hủy sits behind a filter. V1-4 confirms it with the owner on the sandbox draft.
- **D4. Double start during the move** (proposal risk table): a column rule arms for a repo only after the Desktop that converted the columns confirms it stopped its own timer, the confirmation is part of the rule's approval, and a new Desktop runs its timer only when the host lacks the cap. An older Desktop that connects later cannot be seen by the host; the owner is told this once in the confirmation. V1-8 fixes the wording and tests.
- **D5. Kill switch reach:** both a host command-line command (proof: the host token, as `host.json` readers already have) and the phone page (device token and PIN); the proposal left the choice to V1.
- **D6. The audit step raises the floor to 29** (V1-2; PM decision 2026-12-11, reversing the first reading): an older host that opened the store would decide without an audit row and break the chain; reasons (1) to (3) of section 3.9 of `docs/v1-2-audit-spec.md`. No release holds step 28 yet, so nobody is cut off. The open rule is proven in V1 by the fixture of AC3 and AC5; the first real raise is V1-2 (29), then V1-3 (30); no release may hold V1-2 without V1-3 (`docs/v1-3-read-model-spec.md` 3.13, enforced by `scripts/release.sh`).
- **D7. `corr` is extended** to `gate.*`, `plan.*` and `wfrun.*` events of a linked chain in V1-3, not in V1-1.
- **D8. A new Việc starts in Chờ xếp** unless the client says Chưa giao.
- **D9. A column rule's start uses the approved folder** and is refused while another run works in it (the monitor rule's behaviour, `monitors.rs:408-411`); a worktree per run waits for V8.

## 6. Open questions

Q1 and Q2 are answered by the PM (section 7) and kept below as asked, for the record. Q3 to Q6 are **not asked yet**; the EM asks each one in Vietnamese before the step it belongs to, and nothing in step V1-1 depends on them: **Q3 and Q6 asked before step V1-4, Q5 asked before step V1-7, Q4 asked before step V1-8.** The recommendations below stand until the PM answers.

1. **Q1 (answered: option b, section 7). Một Việc có được tồn tại mà chưa có repo không? (V1-1)** (a) Bắt buộc có repo khi tạo (project = repo, D-V05-6): đơn giản, nhưng ticket Jira chưa có repo thì không nhận được vì hôm nay ticket Jira không thuộc repo nào cho tới khi chọn (`src/lib/assign.ts:25`). (b) Repo tùy chọn khi tạo, bắt buộc trước khi giao: Việc chưa có repo nằm ở Chờ xếp hoặc Chưa giao, host từ chối gắn Lượt giao cho tới khi có repo. **Khuyến nghị (b)**: nhận được ticket Jira rồi chọn repo sau, và quyền vẫn tính theo thư mục repo đã duyệt. (c) Không bao giờ cần repo, repo chỉ chọn ở Lượt giao: Việc chung dễ dùng nhưng lệch D-V05-6 và quy tắc theo thư mục.
2. **Q2 (answered: option a, section 7). Việc ở Chờ xếp có được bắt đầu Lượt giao không? (V1-1, AC16)** (a) Host từ chối mọi lần bắt đầu cho Việc ở Chờ xếp, kể cả khi bạn bấm tay, và nói "chuyển sang Chưa giao trước"; khi rời Chờ xếp giao diện hỏi một lần. **Khuyến nghị (a)**: đúng "giao agent không chạy gì khi ở Chờ xếp", và do host chặn, không phải giao diện. (b) Host chỉ từ chối lần bắt đầu tự động (quy tắc), bạn bấm tay thì được. (c) Chỉ giao diện chặn, host không kiểm tra (trái G6, không khuyến nghị).
3. **Q3 (asked before step V1-4; recommendation: a). Nhập ticket tracker và thẻ board cũ thành Việc như thế nào?** (a) Bạn bấm nhận từng ticket hoặc chọn nhiều; Desktop đọc tracker và chỉ gửi cho host khóa, tiêu đề và link (không nội dung, không token); thẻ board cũ đã giao được nối với Việc khớp, Lượt giao cũ giữ nguyên cho tới khi bạn nối. **Khuyến nghị (a)**: không tự đổ ticket vào backlog, không đưa chữ lạ vào host. (b) Tự nhận mọi ticket được giao cho bạn, liên tục: nhanh, nhưng đầy backlog và cần Desktop chạy. (c) Chỉ nối với Việc có sẵn, không tạo Việc mới từ ticket.
4. **Q4 (asked before step V1-8; recommendation: a). Cột tự chạy: hôm nay chạy khi ticket đổi trạng thái trên tracker và chỉ gõ sẵn prompt vào tab; quy tắc của host chạy khi bạn tự kéo Việc vào cột và bắt đầu một lần chạy thật. Giữ thế nào?** (a) V1 chỉ có kích hoạt khi bạn kéo Việc trên Desktop; tự chạy theo trạng thái tracker bỏ trong V1 và ghi rõ ở bước chuyển đổi. **Khuyến nghị (a)**: chữ từ tracker không tự khởi chạy lúc không ai xem (security rule 7, D2 P2); host cũng không giữ token tracker. (b) Giữ cả hai: Desktop đọc tracker, đổi cột của Việc, host coi là "bạn đã quyết": trái luật chỉ di chuyển do người quyết. (c) Bản Desktop mới giữ hành vi gõ sẵn prompt như hôm nay khi Desktop đang mở, tách khỏi quy tắc host.
5. **Q5 (asked before step V1-7; recommendation: b). Công tắc dừng khẩn cấp dừng những gì? (đặt thứ tự trước quy tắc cột)** (a) Chặn mọi lần bắt đầu do quy tắc (cột và monitor) và hàng đợi, không đụng lần chạy đang chạy. (b) Như (a) và dừng mọi lần chạy đang chạy do chính các quy tắc đó bắt đầu; lần chạy bạn bấm tay giữ nguyên. **Khuyến nghị (b)**: đúng rule 14 "dừng việc chạy khi không có Desktop", mà không phá việc bạn đang làm tay. (c) Dừng tất cả lần chạy của host, kể cả bạn bấm tay.
6. **Q6 (asked before step V1-4; recommendation: a). Bản Desktop mới, khi host có tính năng Việc: hai board cũ (board phiếu có cột cấu hình, board thẻ tab "Cần bạn, Đang chạy, Chờ review, Xong") thành gì?** (a) Board Việc thay board phiếu; phần "phiên terminal và phiên nền chưa gắn Việc" và bộ lọc "Cần bạn" của board tab vào cùng màn hình. **Khuyến nghị (a)**: đúng "một board", không mất đường xem phiên terminal không có ticket. (b) Giữ cả ba cạnh nhau trong V1 rồi gỡ sau: dễ nhầm, hai nơi cùng giao việc. (c) Thay cả hai, bỏ phiên terminal chưa gắn Việc: gọn nhất nhưng mất chỗ xem các phiên terminal đó. Host không có tính năng thì vẫn dùng hai board cũ như hôm nay.

## 7. Decisions of the PM (2026-12-11)

- **D-V1-0 (the split):** the nine steps V1-1 to V1-9 and the order of section 3.3, including the safety gate before V1-8, are approved as written.
- **D-V1-1 (Q1 = b):** a Việc may exist without a repo. A repo is required before the Việc is assigned: the host refuses to link a Lượt giao to a Việc with no repo and refuses every start for one (G6 (3), AC31). Project = repo (D-V05-6) stays: the repo id is a label, the scope is an approved folder path.
- **D-V1-2 (Q2 = a):** a Việc in Chờ xếp makes the host refuse every start of a Lượt giao for it, by hand too. L2 and L3 refuse for Chờ xếp, Xong and Đã hủy (G6 (2), AC15, AC16). This settles the A2 row of V0-4 table A ("V1 decides"); the EM copies the sentence into V0-4 section 5 and the proposal when it next edits them (this file is the only one changed now).
- **Still open, asked before the step they belong to:** Q3 and Q6 before V1-4, Q5 before V1-7, Q4 before V1-8.

## 8. Design and split of V1-1 (architect, 2026-12-11, IKE-305)

Nothing below was compiled or run. Every `file:line` was read in this session, except where a line says **engineer checks first** (found by grep only). Each choice marked **(architect)** is the architect's, with the option dropped beside it; a choice with lasting effect on later steps is also listed in 8.11 for `PLAN.md` section 6.

### 8.1 Impact (every file)

All paths under `src-tauri/src/`.

| File | Change |
| ---- | ------ |
| `host/store.rs` | Step 28 at the end of `MIGRATIONS` (`:12-267`); the rules for a later step in the comment above it; `open` becomes `open_steps(dir, MIGRATIONS)` with the open rule (8.2); `mod items;`; the floor tests |
| `host/store/items.rs` (new) | Every SQL statement of the Việc: create, get, list, edit, the one status write, the flag, link, unlink, "which Việc is this Lượt giao's", "is a lần chạy of this Việc going" |
| `host_proto/item.rs` (new), `host_proto/mod.rs` | The wire types of 8.3; `pub mod item; pub use item::*;` |
| `host_proto/task.rs` | One line after the macro (`:8-22`): `pub(crate) use text_enum;`. No field of any type changes |
| `host_proto/msg.rs` | `CAP_WORK_ITEMS`; nine `Command` variants (8.3); nothing else |
| `host_proto/tests.rs` | Round trip of the nine commands and of `WorkItem` |
| `host/roles.rs` | Nine lines in the `Need::Desktop` arm (`:32-113`); the enumerating test (`:166`) extended |
| `host/server.rs` | The cap in the `hello` list (`:286-305`); the proven key reaches `dispatch` (`:390`, `:406`); nine dispatch arms; the only non-test call of `ItemDecider::from_proven_key` |
| `host/tasks.rs` | `mod items;` and `#[cfg(test)] mod items_tests;` (`:12-30`); the G6 start check in `startable` (`:404-413`); `corr` in `announce_with` (`:253`) and in the `execution.env_dropped` append (`:849`) |
| `host/tasks/items.rs` (new) | `ItemDecider` (private fields) and the one fingerprint function; the commands of the Việc on `Tasks`, `item_close_by` (G4), the decider check, the start check of G6 |
| `host/tasks/items_tests.rs` (new) | Created empty by R1 (a comment line), filled by Q1 (8.9) |
| `host/tasks/engine.rs` | The G6 check at the top of `launch_task` (`:921`), before a step's Task is made, and at the entry of `wfrun_resume` (`:285`) |
| `host/tasks/orchestrator.rs` | The same check at the top of `launch` (`:336`) and in `decide_plan` (`:83`) when it approves |
| `host/repoid.rs` | `pub fn main_worktree(folder: &Path) -> Option<String>`; the module comment (`:1-2`) no longer says "no caller" |
| `host/tests.rs` | `an_old_desktop_against_a_new_host_keeps_working` (`:2675`) extended; two new wire tests (AC5, AC25d) |

**Beyond the "may change" list of 3.2:** `host/tasks/engine.rs` and `host/tasks/orchestrator.rs` (a step's Task is made before `startable` runs, `engine.rs:947`, `orchestrator.rs:350`, so AC16's "no row of `tasks` changed" needs the check before that); `host/repoid.rs` (the main worktree of AC31 b without running git); `host/tests.rs` (the compatibility test AC25 c names). The EM accepts these with the plan.

Not changed: `pty_host.rs`: `a_new_desktop_against_an_old_host_keeps_working` (`:2400`) runs unedited, since its fake host's caps are written by hand (`:2425`) and an assert there could not fail; no Desktop code reads the cap before V1-3. AC25 c is read so. `host/lifecycle.rs` (the open rule lives in `Store::open`, which `lifecycle.rs:179` already calls; a refused store still gives terminals only and `host.db_failed`), `host/eventlog.rs` (`append_linked` exists, `:183`), `host_proto/task.rs` types, any file under `src/`, `e2e/`, the phone page.

### 8.2 The store step and the floor

**Step 28**, one transaction like every step (`store.rs:581-586`):

```sql
CREATE TABLE store_floor (step INTEGER PRIMARY KEY, floor INTEGER NOT NULL);
CREATE TABLE work_items (
    id TEXT PRIMARY KEY,                -- wi-<12 hex>, new_id("wi")
    key TEXT NOT NULL UNIQUE,           -- VIEC-<n>
    type TEXT NOT NULL,                 -- epic | story | task | bug | research
    parent_id TEXT,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    criteria TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL,               -- backlog | todo | doing | review | done | cancelled
    rev INTEGER NOT NULL,
    priority INTEGER NOT NULL DEFAULT 0,
    labels TEXT NOT NULL DEFAULT '[]',
    assignee TEXT,
    source_tracker TEXT, source_key TEXT, source_url TEXT,
    blocked INTEGER NOT NULL DEFAULT 0,
    blocked_reason TEXT,
    repo TEXT,                          -- the main worktree's path
    decided_by TEXT NOT NULL,           -- desktop | phone:<device id>
    decider_id TEXT NOT NULL,           -- key fingerprint | device id
    decided_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE INDEX work_items_parent ON work_items(parent_id) WHERE parent_id IS NOT NULL;
CREATE INDEX work_items_status ON work_items(status, updated_at);
CREATE TABLE work_item_counter (id INTEGER PRIMARY KEY CHECK (id = 1), next INTEGER NOT NULL);
INSERT INTO work_item_counter VALUES (1, 1);
ALTER TABLE tasks ADD COLUMN work_item_id TEXT;
CREATE INDEX tasks_work_item ON tasks(work_item_id) WHERE work_item_id IS NOT NULL;
INSERT INTO store_floor VALUES (28, 28);
```

- Rows of steps 1 to 27 are untouched; every old Lượt giao has `work_item_id` null, so nothing old belongs to a Việc.
- `decided_by`, `decider_id` and `decided_at` are columns of the status row, written by the same statement as the status (G5, AC18). They are set at A1 too: creating a Việc is its first status write.
- **No foreign key (architect).** Not on `tasks.work_item_id`, not on `parent_id`. V1 has no delete of a Việc, and `delete_run` (`store.rs:390-421`) and the prune delete Tasks with foreign keys on (`:576`). The host checks every reference in the transaction that writes it. Dropped: `REFERENCES work_items(id)`, which adds nothing while no Việc is deleted and is one more thing a later non-raising step must keep in mind.
- **A counter row for the key (architect).** Dropped: `MAX(n) + 1`, which goes back the day a delete exists.
- **No `repo_id` column (architect).** The repo id is computed on each read from `repo` by `repo_id` (`repoid.rs:22`) and answered as a label. D-V02-3 (the PM's) says the repo id is "computed each time and never stored", and the approved proposal keeps it so (`v3-architecture-proposal.md:316`, and "Repo (T7): computed, not stored" at `:343`; T1 at `:253` says "a repo by its folder path, with the repo id as a label"); a stored label also goes stale when `origin` changes. Dropped: a stored column, which is how AC31 (b) reads. **The EM reads AC31 (b) "stores ... the repo id ... as a label" as "answers the repo id as a label"**; the test checks the answer.

**The floor record.** The table `store_floor` has one row per step from 28: `(step, floor)`, where `floor` is the lowest number of store steps a host must know to open the store after that step. Each step writes its own row inside its own SQL, so the step and its record commit together. **The value (architect):** a step that raises the floor writes its own number; a step that does not raise it writes the previous row's value (step 28 has none before it and writes 28). Floors therefore never go down, and the newest record is also the highest, so the wording of 4.2 ("the store's newest recorded floor") and the rule below (the highest record of the unknown steps) give the same answer for every store a correct step list makes; the host still reads the highest, so a wrong low record cannot undo a raise. Dropped: a non-raising step writing 0 or its own number minus one (the floor would go down, and "newest" and "highest" would differ).

- **The unit is the number of steps a host knows, `MIGRATIONS.len()` (architect).** A binary always knows it exactly; a dev build and a release with the same steps compare equal; nothing is parsed. The proposal's own words (O2 b, `v3-architecture-proposal.md:566`) are "host từ bước N trở lên vẫn mở được". Dropped: the app version (`v0.0.N`), which does not map to steps for a dev build or a remote host built from `main`, and needs parsing. **AC2 to AC4 "host version" are read as "the number of steps the host knows".**
- **The record lives in the store, one row per step (architect).** Dropped: (a) an array of floors in the binary, which an older binary cannot hold for steps it does not know; (b) one "current floor" value, which cannot show a newer step whose record is missing (AC4) and which a later low value would overwrite.

**The open rule** (`Store::open`, `store.rs:577-580` today). Let `done` be `PRAGMA user_version` and `known` be the number of steps the binary has.

1. `done <= known`: as today, run the missing steps.
2. `done > known`: read `store_floor` rows with `step > known AND step <= done` (both bounds: a stray row beyond `done` must not make up for a missing one). Refuse, and touch nothing, when the table cannot be read, when the number of those rows is not `done - known` (a newer step has no record), or when the **highest** `floor` among those rows is above `known`. Otherwise open the store, run no step, leave `user_version` at `done`, and serve as usual. The highest record of the unknown steps counts, never the newest one, so a later low record cannot undo an earlier raise.
3. The refusal text names the floor and `known`, and keeps the word "newer" (`a_database_of_a_newer_host_is_refused_and_left_alone` asserts it, `store.rs:2364`); `lifecycle.rs` logs it as `host.db_failed` and runs terminals only, as today.

**How V1-1's own step relates to the floor.** The rule is in the binary and the records are in the file, so the rule helps only a host that has it. Step 28 and the rule ship in the same release, and the step writes its own record. A host from before V1-1 (27 steps, no rule) refuses a store of 28 steps: terminals only, the one hop the proposal accepts (AC6). From V1-1 on, every host that opens a store of 28 or more steps has the rule, so the first real use is a rollback from V1-2 to V1-1. **The rule is frozen once V1-1 ships**: every V1-1 host applies it as written, forever. A later release can only make a step stricter by raising its floor; it cannot change how a V1-1 host reads the records. That is why AC3, AC4 and AC5 test it before release.

**What a later step may do without raising the floor** (written in the comment above `MIGRATIONS`): add a table, add a nullable column or one with a default, add an index on a new table. It must raise the floor when it does any of: a foreign key into an old table (an older host deletes Tasks with foreign keys on), a trigger, a `CHECK`, `UNIQUE` or index change on an old table (like step 10's index swap, `store.rs:157-159`), a change of meaning of an old column; a new value written into an old text column (an older host cannot parse it: `word`, `store.rs:375`); **any table or column that a start refusal, a decider check or a link guard reads** (otherwise an older host ignores it and, after a rollback, starts work the newer host would refuse, for example a V1-5 column that marks a Việc closed for a new run); or it holds a ceiling, a void, a revocation or kill-switch state (proposal, O2 b).

### 8.3 The wire

**Cap `work_items` (architect).** Dropped: `queue` (taken, `msg.rs:398`, and never reused, proposal exception 5), `items` (a bare word another feature may want). Listed always in `hello`, like `tasks`.

**Commands**, all under the cap, all new variants of `Command`:

| Command | Args | Answer |
| ------- | ---- | ------ |
| `item.create` | `ItemCreate` | `ItemOk { item }` |
| `item.get` | `ItemGet { id }` (as built: its own `deny_unknown_fields` type, not `IdRef`) | `ItemOk { item }` |
| `item.list` | `ItemList` | `ItemListOk { items, next }` (description and criteria empty, like `without_prompt`, `tasks.rs:155`; as built, `Tasks::item_page` holds a page to 512 KiB with `cut_page` and, when it cut, `next` is the id to ask `before`; `next` is left out of the JSON when none) |
| `item.edit` | `ItemEdit` | `ItemOk { item }` |
| `item.move` | `ItemMove` | `ItemOk { item }` |
| `item.close` | `ItemClose` | `ItemOk { item }` |
| `item.block` | `ItemBlock` | `ItemOk { item }` |
| `item.link` | `ItemLink` | `ItemOk { item }` |
| `item.unlink` | `ItemUnlink` | `Empty {}` |

- **Two status commands, not four (architect):** `item.move` carries A2, A3, A4, A5, A11, A7 and A8; `item.close` carries A6 only. The target of `item.move` is the type `ItemTarget`, which has no `done`, so the move path cannot write Xong by construction (G4). Dropped: one `item.move` with any status (Xong would reach the move path), and separate `cancel` and `reopen` commands (three commands with one body).
- **Every new args type is `deny_unknown_fields` (architect):** a field a newer Desktop adds is refused by an older host, not ignored, so a guard field is never silently dropped (exception 1 of the proposal's rule, `v3-architecture-proposal.md:463`). A new field later goes behind a new command or cap. Dropped: lenient args (exception 3: a dropped narrowing field).
- No field is added to `Task`, `Execution`, `Grant`, `Role`, `WfRunStart` or any `deny_unknown_fields` type; no variant to `ErrorCode`, `Event` or any enum an old Desktop reads. The three new enums appear only in the answers of the new commands, which only a client with the cap sends.
- **No push (architect):** `item.*` goes to the event log only. Dropped: a new `Event` variant, which an old Desktop watching `task.watch` cannot parse (exception 2). V1-3 decides a push for clients with the cap (decided in V1-3: none, polling only; `docs/v1-3-read-model-spec.md` Q4 a).
- `PROTO` stays 1.
- **As built (IKE-305, IKE-306):** `item.get` and `item.list` are answered on the connection's thread; the seven writes go through `item_off` (`server.rs:209`, off that thread, since V1-2's key-store wait). `repoId` is filled by `labelled` in `tasks/items.rs`, **outside the store mutex** (the store answers `repo_id: None`, `store/items.rs` `cook`): `repo_id` reads files. V1-2 added the cap `audit` beside `work_items`.

**Error codes** (existing only): `Forbidden` for a refused decider; `Exists` for "the Việc changed; look again" (G5), "dừng Lượt giao trước" (G6 1) and "unlink first"; `InvalidArgs` for bad input, a start refused by G6 (2) or (3) (the same code as a cancelled Task, `tasks.rs:407`) and a link to a Việc with no repo; `NotFound` for an unknown id. Messages through `crate::lang::tr`.

### 8.4 Roles

Nine lines, all in the `Need::Desktop` arm of `need` (`roles.rs:32-113`): `ItemCreate`, `ItemGet`, `ItemList`, `ItemEdit`, `ItemMove`, `ItemClose`, `ItemBlock`, `ItemLink`, `ItemUnlink`. The reads are Desktop-only because they carry user text (`roles.rs:23-25`, exception 4). A hook gets none (`refusal`, `:137-140`). The role is not the guard: each function checks its decider itself (8.5).

### 8.5 The functions

**The decider.** `ItemDecider` is defined in `tasks/items.rs` with **private fields**, read through `by()` and `id()` (architect, after the security review). Its constructors:

- `pub(in crate::host) fn from_proven_key(public_key: &str) -> ItemDecider`: `by = "desktop"`, `id = fingerprint(public_key)`. Its one non-test caller is `server.rs`, with the key from the connection's `Standing.proven_key` (`:57`) at dispatch. No key: `Forbidden`. The `dispatch` tuple `who` (`:406`) gains the key; the engineer may instead route the nine arms from `serve` (`:390`).
- `#[cfg(test)] pub(in crate::host) fn raw(by: &str, id: &str)`: for the refusal tests only.
- V1-6 adds `phone(device_id)`, called by the phone page only.

`pub(in crate::host)` is the narrowest Rust allows for a caller in a sibling module; the scan of AC13 d makes it exact. Dropped: public fields (any host code could build `desktop` with any id, a G4 bypass inside the process).

**One fingerprint function:** `fn fingerprint(public_key: &str) -> String` in `tasks/items.rs` returns `super::api::sha256_hex(public_key)` (`tasks/api.rs:84`, 64 lowercase hex): a digest of a public key, not a secret, the same value at every host start. Dropped: a second SHA-256 helper in `desktops.rs`.

Every function in `tasks/items.rs` checks its decider with one helper:

- `desktop` passes only when `id` is the fingerprint of a key that `desktops::load` lists as accepted now;
- `phone:<x>` passes only where the function allows the phone (`item_close_by` alone), and only when `x` equals `id` and is the id of a row of `phone_devices` (`store.rs:1579`);
- everything else is refused with `Forbidden`: `rule:`, `extension:`, `discord`, `api:`, `plan:`, `monitor:`, `engine`, `host`, `phone:<name>`, empty.

**The one close function (G4): `Tasks::item_close_by(&self, id: &str, by: &ItemDecider, shown: ItemStatus, rev: u32) -> Result<WorkItem, ErrorBody>`** in `tasks/items.rs`. It alone passes `ItemStatus::Done` to the store's status write. In V1-1 it has one non-test caller: the `item.close` arm of `server.rs`. V1-6 adds the phone page as the second. No proposal kind names a Việc.

**The one status write (G5): `pub(in crate::host) fn item_status_write(&self, id: &str, from: ItemStatus, rev: u32, to: ItemStatus, by: &str, decider_id: &str) -> Result<StatusWrite, String>`** on `Store`, in `store/items.rs`, where `StatusWrite` is `Written(WorkItem)`, `Changed` or `Missing`. It takes the two strings, not the type of `tasks/items.rs`, so the store does not depend on the task layer; who may call it is held by the scan of AC13 d. Its body is one transaction holding one statement:

```sql
UPDATE work_items SET status = ?to, rev = rev + 1, decided_by = ?by, decider_id = ?id, decided_at = ?now, updated_at = ?now
 WHERE id = ?item AND status = ?from AND rev = ?rev AND rev < 4294967295
```

The last clause keeps `rev` inside `u32` (a write at the top is refused as changed). Zero rows changed: `Changed` if the id exists, else `Missing`. Its only callers are `item_close_by` and `item_move_by`, both in `tasks/items.rs`. `item_move_by` passes `ItemStatus::from(a.to)`, where `From<ItemTarget> for ItemStatus` has no `Done`; only `item_close_by` passes `ItemStatus::Done` to it. `ItemStatus::Done` may still be read elsewhere (the from-states of A8, the start check). V1-2 adds its audit row inside the same transaction, so this is the one place for it; link and unlink have their own store functions, each one transaction, for V1-2 to extend the same way.

**The moves** (a pure function `fn move_kind(from, to) -> Option<&'static str>` giving the event kind): A2 `backlog` to `todo`; A3 `todo` to `doing`; A4 `doing` to `review`; A5 `review` to `doing` or `todo`; A11 `doing` to `todo`; A7 any of `backlog`, `todo`, `doing`, `review` to `cancelled`; A8 `done` or `cancelled` to `todo`; A6 `doing` or `review` to `done` (close only). Every other pair of the 36 is refused and writes nothing. A10 does not exist: no decider but `desktop` passes a move.

**G6, the link and the start lock.**

- `Store::item_of_task(task_id) -> Result<Option<String>, String>`: the one answer to "which Việc is this Lượt giao's": the task's own `work_item_id`, else that of the root (`wf_runs.task_id` through `tasks.run_id`, or `plans.task_id` through `tasks.plan_id`). One hop is enough: `wfrun.start` makes its own root (`engine.rs:183`) and `plan.propose` refuses a step (`server.rs:441`, `refuse_step`). Every guard uses it.
- `Store::item_going(item_id) -> Result<bool, String>`: a lần chạy in `starting` or `running` of a Task linked directly, or of a step whose root is linked.
- **Close and cancel (G6 1).** `item_close_by` and `item_move_by` with `to = cancelled` take `self.starting` (`tasks.rs:63`), as `cancel_task` does (`:337`), then check `item_going`, then call the status write, then let the lock go, then log. No lần chạy starts in between, because every start passes `startable` under the same lock (`:423`, `:643`).
- **The start check (G6 2, 3): `Tasks::item_start_refusal(&self, task_id) -> Result<(), ErrorBody>`.** No Việc: `Ok`. A Việc in `backlog`, `done` or `cancelled`, or with no repo: `InvalidArgs` with the message of 4.2 (`backlog`: move the Việc out of Chờ xếp first; `done` or `cancelled`: reopen it first; no repo: set the repo first). Called in four places:
  1. `startable` (`tasks.rs:404`), after the cancelled check: the authority, under the start lock, for every start (`execution.start` of an old or new Desktop, a Plan step, a run step, a proposal run, a sub-task run).
  2. The top of `launch_task` (`engine.rs:921`) and of `launch` (`orchestrator.rs:336`), with the root's id, before a step's Task is made: a refused step makes no row of `tasks` or `executions` (AC16). The step ends `failed` with the message, as any step that cannot start does; the run or Plan then fails as it does today. A run can be resumed after a reopen (`wfrun.resume`); a Plan is proposed again.
  3. The entry of `wfrun_resume` (`engine.rs:285`), with the run's root, so a resume is refused whole instead of failing step by step.
  4. `decide_plan` (`orchestrator.rs:83`) when it approves, with the Plan's root.
  It never stops a lần chạy that is going (G0). **It never takes `self.starting`:** at place 1 the caller holds it already and the lock is not reentrant (a `std::sync::Mutex`, `tasks.rs:63`); places 2 to 4 are early answers without the lock, and place 1 stays the authority.
- **Link (`item.link`).** Under the start lock, one transaction: the Task exists in this host's store (a Lượt giao of a remote host is not there: `NotFound`); it is a root (`plan_id` and `run_id` null, else `InvalidArgs`); its `work_item_id` is null (else `Exists`, unlink first); the Việc exists, has a repo (else `InvalidArgs`, set the repo first) and is not `backlog`, `done` or `cancelled` (else `InvalidArgs`, with the message of the start check). The lock keeps a link from slipping a going lần chạy under a close that just checked. **The link is refused in exactly the statuses where a start is refused (EM decision, 2026-12-11):** a workflow run already at step 1 linked to a `backlog` Việc would otherwise fail at step 2. Dropped: allowing the link (a closed Việc gets a going lần chạy; a parked one fails mid-run). Test: `a_link_is_refused_for_a_viec_in_cho_xep_xong_or_da_huy` (8.8). **Unlink** (`item.unlink`): the Task is linked (else `NotFound`); it clears the column; nothing else changes.

**Create and edit.** `item.create`: title 1 to 200 characters with no control character; `type` from the list; `status` absent (`backlog`, D8) or `backlog` or `todo`; description and criteria at most 16 KiB each; priority 0 to 4; at most 20 labels of 1 to 40 plain characters; assignee at most 80 characters; parent exists; repo as below; source as below. Anything else: `InvalidArgs`, nothing written. The key takes `VIEC-` and the counter, which goes up in the same transaction. `item.edit` checks the same fields; `clear` names fields to empty (`parent`, `assignee`, `source`, `repo`); it never touches status or `rev` (AC31 a). **An edit that sets, changes or clears the repo takes `self.starting`** for its check and write, so it cannot slip between a start's G6 check and the lần chạy it makes. A parent is refused when it is the Việc itself or when walking up from it reaches the Việc (a cycle), in the transaction that writes it.

**Repo.** An absolute path; `repoid::main_worktree` gives the main worktree: `hardened::repo_dirs` (`git/hardened.rs:263`, no program run), then the parent of the common folder when it is named `.git`, else the top folder; canonical, the Windows `\\?\` prefix stripped. No result: `InvalidArgs`. The answer's `repoId` is `repo_id(repo)` computed on read (8.2). Dropped: `git::main_worktree` (`git/mod.rs:57`), which runs git in the owner's folder. **Known gap, IKE-303:** `repo_dirs` trusts the `gitdir:` of a `.git` file (`git/hardened.rs:270-285`), so a folder can name another repo's common folder. In V1-1 the repo is a label and grants nothing (AC31 c); IKE-303 is fixed before V1-5, the first step where a link leads to a start.

**Source link.** `tracker` one plain word of at most 32 characters; `key` at most 64 characters, no space or control; `url` optional, at most 512 bytes, scheme `http` or `https` only. Cleaning, in this order: take what follows `scheme://`; **if the text before the last `@` of that whole string holds a `/`, `?`, `#` or `\`, REFUSE the link** (InvalidArgs, a fixed message that never echoes the value; the security review of the build found `https://h?x=a@CANARY` and `https://h?e=me@corp.com/&token=SECRET` kept secret text as the host, and `https://user:CAN/ARY@h/o/r` kept part of a password); otherwise **drop everything up to the last `@`** (not the authority's: in `https://u:1234#5678@h/` the text before the `@` holds a `#`, so that link is refused too); then cut at the first `?` or `#`; the host is what comes before the first `/`, and a port after `:` must be digits. Refusing is the safe result: only a person's own link is lost, never a secret kept. A secret in the path itself is not detected (the spec asks to remove userinfo, query and fragment only). Written by hand in `tasks/items.rs`: `hardened::redact` keeps the query.

**Blocked flag (A9).** `item.block { id, blocked, reason }`: `reason` 1 to 200 characters when `blocked`; no CAS, no `rev` change, no status change; the decider is checked like a move.

**Text stays data.** No log line, event, error or prompt holds a title, description, criteria, labels, assignee, reason or source of a Việc. Nothing in `steprun.rs`, `engine.rs`, `orchestrator.rs`, `runtime/` or `tasks.rs`'s prompt paths reads them (AC27). **AC23 covers the Việc's own fields only.** A `task.*` event carries the Task's title (`tasks.rs:227`), and `task.list` and `task.watch` are `Need::Read`. **V1-5 obligation (the EM copies it into V1-5's ticket):** a Lượt giao made for a Việc takes the Việc's key (`VIEC-12`) as its title, never the Việc's title.

### 8.6 Events

Written after the store, as a notice, with `append_linked(None, kind, data, Some(item_id), None)`. Every kind is written as a string literal in the code, so `scripts/glossary.check.mjs` finds it.

| Kind | Data |
| ---- | ---- |
| `item.created` | `{ item, status, rev, decidedBy }` |
| `item.edited` | `{ item, fields }` (the names of the fields changed, never their values) |
| `item.moved` | `{ item, from, to, rev, decidedBy }` (A2 to A6, A11) |
| `item.cancelled` | `{ item, from, rev, decidedBy }` |
| `item.reopened` | `{ item, from, rev, decidedBy }` |
| `item.blocked`, `item.unblocked` | `{ item }` (never the reason) |
| `item.linked`, `item.unlinked` | `{ item, task }` |

**`corr`.** The Việc id on every `item.*` event, and on every `task.*` and `execution.*` event of a Lượt giao that `item_of_task` maps to a Việc. Two writers in `tasks.rs` carry those kinds: `announce_with` (`:253`; read: `task.created`, `task.cancelled`, `task.updated`, `execution.started`, `execution.stop_requested` go through it, and `update_execution` calls it at `:997`) and the `execution.env_dropped` append (`:849`). **Engineer checks first:** a grep of `src-tauri/src/host` for every `"task.` and `"execution.` literal passed to a log writer, so that no third writer is missed (`execution.exited`, `execution.lost`, `execution.state`, `execution.usage`, `execution.tool_denied`, `execution.limit` were not traced). Every such writer calls `append_linked` with `corr = item_of_task(task)`. An unlinked Lượt giao's lines have no `corr` key. `gate.*`, `plan.*` and `wfrun.*` get it in V1-3 (D7). ponytail: one indexed lookup per such event; cache per Task if a profile shows it.

**`cause`: none in V1-1.** A Việc move starts nothing (G0), so no event of V1-1 is caused by another. The first `cause` is V1-8's (a start caused by a move). Dropped: `cause` on `item.linked` (a Desktop command, caused by no event).

### 8.7 Contracts

```rust
// host_proto/item.rs
text_enum!(ItemStatus { Backlog = "backlog", Todo = "todo", Doing = "doing", Review = "review", Done = "done", Cancelled = "cancelled" });
text_enum!(ItemTarget { Todo = "todo", Doing = "doing", Review = "review", Cancelled = "cancelled" }); // no Done (G4)
text_enum!(ItemType { Epic = "epic", Story = "story", Task = "task", Bug = "bug", Research = "research" });
pub const CAP_WORK_ITEMS: &str = "work_items"; // in msg.rs beside the other caps

#[serde(rename_all = "camelCase", deny_unknown_fields)]   // as built: deny_unknown_fields here too
pub struct ItemSource { pub tracker: String, pub key: String, #[serde(default)] pub url: Option<String> }

#[serde(rename_all = "camelCase")]
pub struct WorkItem {
    pub id: String, pub key: String,
    #[serde(rename = "type")] pub item_type: ItemType,
    pub parent: Option<String>, pub title: String, pub description: String, pub criteria: String,
    pub status: ItemStatus, pub rev: u32, pub priority: u8, pub labels: Vec<String>,
    pub assignee: Option<String>, pub source: Option<ItemSource>,
    pub blocked: bool, pub blocked_reason: Option<String>,
    pub repo: Option<String>, pub repo_id: Option<String>,   // repo_id computed on read
    pub decided_by: String, pub decider_id: String, pub decided_at: String,
    pub created_at: String, pub updated_at: String,
}
// args: every one #[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct ItemCreate { pub title: String, #[serde(rename = "type")] pub item_type: ItemType, #[serde(default)] pub description: String,
    #[serde(default)] pub criteria: String, #[serde(default)] pub status: Option<ItemStatus>, #[serde(default)] pub parent: Option<String>,
    #[serde(default)] pub priority: Option<u8>, #[serde(default)] pub labels: Vec<String>, #[serde(default)] pub assignee: Option<String>,
    #[serde(default)] pub source: Option<ItemSource>, #[serde(default)] pub repo: Option<String> }
pub struct ItemEdit { pub id: String, /* each field of ItemCreate but status, as Option */ #[serde(default)] pub clear: Vec<String> }
pub struct ItemList { #[serde(default)] pub status: Option<ItemStatus>, #[serde(default)] pub parent: Option<String>,
    #[serde(default)] pub limit: Option<u32> /* default 50, at most 200 */, #[serde(default)] pub before: Option<String> }
pub struct ItemMove { pub id: String, pub to: ItemTarget, pub shown_status: ItemStatus, pub shown_rev: u32 }
pub struct ItemClose { pub id: String, pub shown_status: ItemStatus, pub shown_rev: u32 }
pub struct ItemBlock { pub id: String, pub blocked: bool, #[serde(default)] pub reason: Option<String> }
pub struct ItemLink { pub item: String, pub task: String }
pub struct ItemUnlink { pub task: String }
pub struct ItemGet { pub id: String }                       // as built: the args of item.get
pub struct ItemOk { pub item: WorkItem }
pub struct ItemListOk { pub items: Vec<WorkItem>, #[serde(default, skip_serializing_if = "Option::is_none")] pub next: Option<String> } // as built

// host/tasks/items.rs
pub struct ItemDecider { by: String, id: String }          // private: desktop + fingerprint | phone:<device id> + device id
impl ItemDecider {
    pub(in crate::host) fn from_proven_key(public_key: &str) -> ItemDecider; // one non-test caller: server.rs
    #[cfg(test)] pub(in crate::host) fn raw(by: &str, id: &str) -> ItemDecider;
    pub fn by(&self) -> &str; pub fn id(&self) -> &str;
}
fn fingerprint(public_key: &str) -> String;                 // super::api::sha256_hex(public_key)
// host/repoid.rs
pub fn main_worktree(folder: &Path) -> Option<String>;
// host/tasks/items.rs (on Tasks)
pub fn item_close_by(&self, id: &str, by: &ItemDecider, shown: ItemStatus, rev: u32) -> Result<WorkItem, ErrorBody>; // G4
pub fn item_move_by(&self, a: &ItemMove, by: &ItemDecider) -> Result<WorkItem, ErrorBody>;
pub(super) fn item_start_refusal(&self, task_id: &str) -> Result<(), ErrorBody>;                                // G6 2, 3; never locks
// as built (IKE-305, IKE-306): the list, the page cut and the repo label
pub fn item_page(&self, a: &ItemList, by: &ItemDecider) -> Result<(Vec<WorkItem>, Option<String>), ErrorBody>; // limit 50 default, clamp 1..=200; cut at 512 KiB; Some(last id) when cut
pub(super) fn cut_page<T: Serialize>(items: Vec<T>, max: usize) -> (Vec<T>, bool);                               // at least one row; true when cut (also used by audit.list)
fn labelled(i: WorkItem) -> WorkItem;                                                                            // repo_id = repoid::repo_id(repo), outside the store mutex
// host/store/items.rs (on Store), as built: the audit Signer of V1-2 joins every writer's transaction
pub(in crate::host) fn item_status_write(&self, id: &str, from: ItemStatus, rev: u32, to: ItemStatus, kind: &'static str, by: &str, decider_id: &str, s: &Signer) -> Result<StatusWrite, String>; // G5
pub(in crate::host) fn item_of_task(&self, task_id: &str) -> Result<Option<String>, String>;
pub(in crate::host) fn item_of_task_in(c: &Connection, task_id: &str) -> Result<Option<String>, String>; // free fn, for the audit row inside a transaction
pub(in crate::host) fn item_gate_of_task(&self, task_id: &str) -> Result<Option<ItemGate>, String>;      // status and has_repo, for item_start_refusal
pub(in crate::host) fn item_going(&self, item_id: &str) -> Result<bool, String>;
pub(in crate::host) fn item_device_paired(&self, device_id: &str) -> Result<bool, String>;
pub(in crate::host) fn item_list(&self, status: Option<ItemStatus>, parent: Option<&str>, limit: u32, before: Option<&str>) -> Result<Vec<WorkItem>, String>; // repo_id None
```

**Deciders in tests.** The refused deciders of V0-4 AC19 (`rule:<id>`, `extension:<id>`, `discord`, `api:<token>`, `plan:<id>`, a host-internal caller as `engine`, `orchestrator`, `monitor:<id>`, `host`, `phone:<name>`, and empty) and the phone cases are built with `ItemDecider::raw` (`#[cfg(test)]`). The Desktop is built with `test_desktop` (8.8). Q1 uses no other builder.

**No dead code.** R1 keeps both clippy lines (8.9) free of dead-code warnings: the phone branch of the decider check is a match arm of the one helper, used by `item_close_by`; `raw` and `test_desktop` are `#[cfg(test)]`; `fingerprint` is used by `from_proven_key` and the decider check.

**No TypeScript type in V1-1.** Step 5 of the skill `host-store-step` asks for the TypeScript type in the same ticket; AC28 forbids any file under `src/`, and no Desktop code reads a Việc until V1-3 adds the forwarding. The type ships with V1-4; V1-3 forwards the commands and has no TypeScript type (`docs/v1-3-read-model-spec.md` section 7 and 9.3).

### 8.8 Tests

Every check is a Rust test (`cargo test --manifest-path src-tauri/Cargo.toml --lib <name>`). The names below are the ones FRD 08 cites.

| AC | Test | Owner |
| -- | ---- | ----- |
| AC1 | `step_28_adds_the_work_items_and_keeps_every_row_of_a_store_of_27_steps` (in the style of the tests that build a store from `MIGRATIONS[..25]` and `[..26]`, `store.rs:2123`, `:2148`; engineer checks first) | R1 |
| AC2 | `every_step_from_28_records_its_floor_and_step_28_records_28` | R1 |
| AC3 | `a_store_with_an_unknown_step_whose_floor_the_host_meets_opens_and_the_unknown_table_is_left_as_it_was`: over the opened store a `Tasks` (fake runtime) makes and runs a Lượt giao, saves a workflow and starts a run of it, saves and lists a monitor; then the unknown table's rows and `sqlite_master` are as before | R1 |
| AC4 | `a_database_of_a_newer_host_is_refused_and_left_alone` (unedited: no record for the extra step); `an_unknown_step_that_raises_the_floor_or_has_no_record_is_refused_and_left_alone`; `a_later_low_floor_does_not_undo_an_earlier_raise` | R1 |
| AC5 | `a_host_one_release_back_serves_a_store_of_one_more_step_and_the_newer_host_reads_its_work` (`host/tests.rs`) | R1 |
| AC5 (round trip, added by the EM) | `a_store_written_by_a_host_that_knows_fewer_steps_opens_again_in_the_newer_host_unchanged` (`host/tests.rs`): the newer host is simulated with `Store::open_steps` over `MIGRATIONS` plus one test step that records floor 28; the older host is the real step list (28), started **once** on that folder (or on a copy made with `successor`, `host/tests.rs:919`). The older host makes a Việc, a Lượt giao and a run; then the folder is opened again with the longer list. Asserts: `user_version` is the newer count after the older host ran (the open rule leaves it at `done` and the older host never sets it to its own count); the test step ran once (its marker row is there once, no error from a second `CREATE`); every row the older host wrote is intact and read by the newer store; no error | R1 |
| AC6 | manual, V1-9 | EM |
| AC7 | `a_new_viec_gets_its_id_key_status_and_revision_and_bad_input_writes_nothing` | R1 |
| AC8 | `ids_and_keys_never_repeat_across_a_store_reopen` | R1 |
| AC9 | `a_parent_must_exist_and_make_no_cycle` | R1 |
| AC10 | `the_moves_of_a_viec_are_exactly_the_rows_of_table_a` (36 pairs) | Q1 |
| AC11 | `only_the_desktop_moves_a_viec` | Q1 |
| AC12 | `a_request_made_before_a_reopen_is_refused_after_it`; `the_same_request_sent_twice_writes_once`; `a_request_with_a_stale_status_or_revision_writes_nothing` | Q1 |
| AC13 a-c | `item_close_by_refuses_every_caller_but_the_desktop_and_a_paired_phone` (the eight cases of V0-4 AC19, an unpaired device id, and the two accepted callers) | Q1 |
| AC13 d | `the_status_of_a_viec_is_written_only_where_g4_and_g5_allow` (scan of `src-tauri/src`; `tests.rs` and `*_tests.rs` skipped; in every other file each item under `#[cfg(test)]` is removed, the `mod tests { ... }` block by brace count, never the rest of the file at the first `#[cfg(test)]`, which would drop real code at `tasks.rs:15`, `phone.rs:37`, `phone_web.rs:27`). It asserts exact counts outside tests: `item_close_by(` called once, in `server.rs`; `item_status_write(` called exactly twice, both in `tasks/items.rs`, and the call inside `item_close_by` is the only one whose arguments name `ItemStatus::Done`; `ItemDecider::from_proven_key(` called once, in `server.rs`; a write of a Việc (`INSERT INTO work_items`, `UPDATE work_items`, `DELETE FROM work_items`, `SET work_item_id`) only in `store/items.rs`, and `CREATE TABLE work_items` only in step 28 of `store.rs` | R1 |
| AC14 | `a_close_or_cancel_is_refused_while_a_run_of_the_viec_is_going` (direct, Plan step, run step); `a_close_racing_a_start_leaves_one_of_the_two` | Q1 |
| AC15 | `a_start_is_refused_for_a_luot_giao_of_a_closed_viec_and_works_after_a_reopen` | Q1 |
| AC16 | `every_start_path_is_refused_while_the_viec_waits_in_cho_xep`; `after_a2_the_same_start_works` | Q1 |
| AC17 | `a_failed_or_lost_run_leaves_the_viec_as_it_was_and_a_move_touches_no_run` | Q1 |
| AC18 | `the_decider_is_written_with_the_status_even_when_the_log_fails` | R1 |
| AC19 | `a_close_records_the_fingerprint_of_the_key_that_proved_the_connection` (`host/tests.rs`, two accepted keys) | R1 |
| AC20 | `the_blocked_flag_changes_neither_status_nor_revision` | Q1 |
| AC21 | `a_reopen_goes_to_chua_giao_raises_the_revision_and_is_the_desktops` | Q1 |
| AC22 | `a_root_luot_giao_links_to_one_viec_and_a_step_reaches_it_through_its_root`; `a_link_is_refused_for_a_viec_in_cho_xep_xong_or_da_huy` (EM decision, 8.5) | R1 |
| AC23 | `linked_task_execution_and_item_events_carry_the_viec_id_as_corr_and_unlinked_ones_none` | R1 |
| AC24 | `every_command_has_a_role_and_the_read_only_ones_are_the_ones_the_spec_lists` (`roles.rs:166`, extended) | R1 |
| AC25 b, c | `an_old_desktop_against_a_new_host_keeps_working`, extended: the exact `caps` list, the old keys of `hello`, and the key set of a Task in the `task.list` answer and in a `task.watch` push, equal to the old set (no new key); `a_new_desktop_against_an_old_host_keeps_working` runs unedited (8.1) | R1 |
| AC25 d | `an_old_desktops_start_is_refused_for_a_luot_giao_linked_to_a_closed_viec` (`host/tests.rs`) | R1 |
| AC26 | `a_source_link_is_stored_without_userinfo_query_or_fragment_and_the_canary_is_nowhere`: the two links of AC26 and `https://u:CANARY#CANARY@h/o/r/issues/1` all give `https://h/o/r/issues/1`; scan of `host.db`, `host.db-wal`, `host.db-shm`, the event files, every error text | R1 |
| AC27 | `no_module_that_builds_a_prompt_reads_a_viec`: scans `steprun.rs`, every file of `runtime/`, `tasks/engine.rs`, `tasks/orchestrator.rs`, `tasks/subtask.rs` and `tasks.rs` (each cut of its `#[cfg(test)]` items as in AC13 d) for the words `WorkItem`, `item_get(`, `item_list(`, `work_items` and `.criteria`; `item_start_refusal(` is allowed (it answers an error code and a fixed message, no Việc text) | R1 |
| AC31 a-f | `a_viec_may_have_no_repo_and_setting_one_raises_no_revision`; `a_worktree_path_stores_the_main_worktree_and_a_non_git_path_is_refused`; `a_repo_id_gives_no_right`; `a_link_to_a_viec_with_no_repo_is_refused`; `a_start_is_refused_after_the_repo_was_cleared_and_a_going_run_goes_on`; `after_the_repo_is_set_the_link_and_the_start_work` | R1 |

**What the existing tests need.** The V0-2 lines that assert no `corr` (`host/tests.rs:2711-2716`, `:2735`) need no edit: that test links nothing. AC23's "edited only to exempt linked Lượt giao" therefore means "not edited".

**Platform care (all three CI legs; the Windows leg cannot be run locally, the EM reads it in CI):**

- No test starts a second host in the same folder in one process. "A restart" in AC8, AC17 and AC19 is a `Store` dropped and opened again, a direct `tasks.reconcile()`, or the harness of `a_host_that_starts_again_marks_the_runs_the_last_one_left_open_as_lost` (`host/tests.rs:1869-1896`): stop the host, copy its folder with `successor` (defined at `host/tests.rs:919`, called at `:1880`), start the next host in the copy. The fingerprint of AC19 is a pure function of the key. AC5 prepares the folder with `Store::open_steps` (no host), starts **one** host on it, stops it, then reads the folder with `Store::open_steps` again.
- **One shared helper (R1 writes it and its own tests call it, Q1 uses it):** `#[cfg(test)] pub(super) fn test_desktop(dir: &Path) -> ItemDecider` in `host/tasks/items.rs`: it makes a key with `DesktopKey::ensure`, accepts it with `desktops::register_first` (`desktops.rs:56`) in the store's folder, and returns `ItemDecider::from_proven_key` of it. Every item test needs an accepted key there, since the decider check reads `desktops.json`. R1's tests of AC7, AC18 and AC22 call it, so it is never dead code.
- **Q1's rig.** The rig of `engine_tests.rs` is private to that file. Q1 builds its own small one at the top of `items_tests.rs`: a temporary folder, `Store::open`, `EventLog::open`, `Host::new`, `Tasks::with_registry` with the `fake` runtime, and `test_desktop`.
- AC3 compares the rows of the unknown table and `sqlite_master`, not the bytes of the file: WAL changes them.
- AC31 builds repos with `git init` through `std::process::Command`, as `repoid.rs:203-213` does, and compares canonical paths (`/private/var` on macOS, `\\?\` stripped on Windows).
- Runs use the `fake` runtime; a terminal run uses the `on(sh, powershell)` helper (`host/tests.rs:2699`). The race test uses threads and a barrier, asserts the invariant, and sleeps for nothing.
- Every folder is a temporary one named with the process id; nothing touches a Claude login, a key store or the user's folders.

### 8.9 Tasks

| # | Owner | Files (under `src-tauri/src/`) | Covers | Tier | Security | Order |
| - | ----- | ------------------------------ | ------ | ---- | -------- | ----- |
| R1 | rust-engineer | `host/store.rs`, new `host/store/items.rs`, new `host_proto/item.rs`, `host_proto/mod.rs`, `host_proto/task.rs` (one line), `host_proto/msg.rs`, `host_proto/tests.rs`, `host/roles.rs`, `host/server.rs`, `host/tasks.rs`, new `host/tasks/items.rs`, new `host/tasks/items_tests.rs` (empty, one comment line), `host/tasks/engine.rs`, `host/tasks/orchestrator.rs`, `host/repoid.rs`, `host/tests.rs` | AC1 to AC5, AC7 to AC9, AC13 d, AC18, AC19, AC22 to AC28, AC30, AC31; the code of every AC | critical | yes | first. Inside R1: step 28 and the open rule with AC1 to AC5 first (they gate the rest), then wire and roles, then the Việc functions, then G6 in the start paths, then `corr` |
| Q1 | rust-engineer, a **second instance** that has not seen R1's work | `host/tasks/items_tests.rs` only | AC10 to AC17, AC20, AC21 (V0-4 AC19 to AC21 at function level) | standard | no | after R1 is green locally: one builder on the crate at a time (V0-2 10.6). Briefed only with 4.5 and 8.5 to 8.7; it reads no file of R1 beyond the public signatures of 8.7. **R1 and Q1 are pushed together, once Q1 is green**, so G4, G5 and G6 never reach `main` untested |
| S1 | security-reviewer | none (read-only) | 8.10 | critical | yes | after R1, beside Q1 |
| C1 | code-reviewer | none (read-only) | all | critical | no | after R1, beside Q1 |
| P1 | product-analyst | `docs/frd/08-host.md`, `docs/v0-4-state-machines-spec.md` (the D-V1-2 sentence of section 7) | AC29 (FRD part) | standard | no | beside R1 (the names are fixed in 8.3 and 8.6); `node scripts/frd.mjs --check` after R1 |
| A1 | solution-architect | `PLAN.md` section 6 (8.11) | none | standard | no | after the EM accepts this plan |
| E1 | EM | `docs/guide/02-kien-truc.md`, `scripts/glossary.check.mjs` if a new prefix needs it, `HANDOFF.md`, `docs/v3-architecture-proposal.md` (the D-V1-2 sentence) | AC29 | standard | no | drafted beside R1; `glossary.check.mjs` run after R1 and Q1 are pushed |

frontend-engineer, qa-engineer: none (V1-1 has no UI and no e2e flow).

**Why Q1 exists and why it waits.** Every V1-1 check is a Rust test inside the crate, and two builders on one crate break each other's builds. Q1 is the independent check of G4, G5, G6 and G0, written from the contract by an engineer who did not build the guards, so a guard R1 misread fails a test R1 did not write. It has one file, which R1 registers, so no file has two owners. A failure Q1 finds goes back to R1 (never change product code to make a test pass). Dropped: `qa-engineer` in `src-tauri/` (outside its folders in the team table); QA in parallel with R1 (the shared crate); no second author (the guards tested only by their author).

**E1 and P1 content.** In `02-kien-truc.md` (E1): the glossary row "work item" now cites `WorkItem` (`host_proto/item.rs`), `table:work_items`, `wire:item.create` and the other eight, `cap:work_items`; the row "repo id" says it is answered on a Việc, computed on read, never stored; line 131 says the host fills `corr` (the Việc id) on `item.*` and on the `task.*` and `execution.*` of a linked Lượt giao, and no `cause` yet; the event table maps `task.created` (v3.0's work item) to `event:item.created`, `task.assigned` to `event:item.linked`, `task.started` to `event:item.moved`, and lists the other `item.*` kinds. In `docs/frd/08-host.md` (P1): a new **FR-H8. Việc trên host (V1-1, IKE-305)** with the behaviour of 4.2 and one AC line per test of 8.8; FR-H4b's lines "Host chưa điền chúng" (`:123`) and "Repo id là hàm của host, chưa lộ ra đâu" (`:125`) become false and are rewritten.

**Checks.** `cargo test --manifest-path src-tauri/Cargo.toml --lib` with the filters `store::`, `items`, `roles`, `repoid`, `host_proto`, `an_old_desktop`, `a_new_desktop_against_an_old_host`, `a_host_one_release_back`, `corr`; `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`; `cargo clippy --manifest-path src-tauri/Cargo.toml --no-default-features --lib --bin iketerm-host -- -D warnings`; `node scripts/glossary.check.mjs`; `node scripts/frd.mjs --check`; when E1 touches `scripts/glossary.check.mjs`, `rtk proxy npx prettier --check scripts/glossary.check.mjs` (exit code read through `rtk proxy`); `git diff --stat` lists nothing under `src/` (AC28). Not run here: the Windows leg (CI only), AC6 (V1-9).

### 8.10 Risks and the security review

| Risk | What the EM checks |
| ---- | ------------------ |
| The open rule is frozen once V1-1 ships: a bug in it stays in every V1-1 host | AC3, AC4 (all three tests) and AC5 green before release; the review reads `open_steps` line by line |
| A later step that does not raise the floor breaks an older host (a foreign key, a trigger, an index swap) | the rules above `MIGRATIONS`; `host-store-step` gets one line pointing at them (EM, after V1-1) |
| An older host (V1-1) opening a V1-2 store decides without an audit row | closed: step 29 raises the floor (D6, PM 2026-12-11) |
| AC31 (b) read as "answered", not "stored" (D-V02-3) | the EM confirms the reading, or asks the PM if it wants a stored label |
| AC2 to AC4 "host version" read as "steps the host knows" | the EM confirms the reading |
| `item_close_by` accepts `phone:<id>` with no caller yet | the scan test (AC13 d) and the review; V1-6 adds the caller |
| One lookup per `task.*` and `execution.*` event for `corr` | none expected on a laptop; the ponytail note says when to cache |
| A run or Plan whose Việc closes between steps fails at the next step | stated in 8.5; resume after a reopen |
| A refused start keeps code `InvalidArgs`: an old Desktop shows its message as for a cancelled Task | the one exception of 4.3; AC25 d |
| A sub-task an agent proposed (`tasks/subtask.rs`) is a root Task with no link to the Lượt giao whose run proposed it: `item_of_task` finds no Việc, so `item_going` misses its lần chạy and the start check lets it start for a closed Việc | accepted for V1-1 (no link column for it; Giao lại with a parent is V9); listed for the review |
| `delete_run` and the run prune (`store.rs:390-421`) delete a linked root Task and write no `item.unlinked` | the Việc keeps its status (G0); V1-2 decides whether the audit records it |
| Another host module builds a decider or writes a status around G4 | private fields of `ItemDecider`, `pub(in crate::host)` on the store functions, and the exact counts of the AC13 d scan |
| `repo_dirs` trusts a `.git` file's `gitdir:` (IKE-303) | label only in V1-1; fixed in IKE-303 (2026-12-13): a pointer must be a local plain path, a linked worktree must name itself back, a `.git` that is a link is refused; `--separate-git-dir` repos are refused (PM decision); the remaining cases are in IKE-312 |
| A Lượt giao's title shown to a read-only connection carries a Việc's title | V1-5 obligation (8.5): the Lượt giao takes the Việc's key as its title |
| The link refusal also refuses linking an ended Lượt giao to a Xong Việc; V1-4's import of past assignments may need that | recorded for V1-4: loosening the refusal for an ended Lượt giao is compatible (it refuses less) and is decided at V1-4 |
| **Any release cut after V1-1 lands carries step 28**: a host of 0.0.18 or before then refuses that store (one way), and the open rule is frozen in every host of that release | the real rollback check AC6 (V1-9) runs **before the first release that holds step 28**, not after; the EM puts this line in the release checklist |

**Security review: yes, before merge** (`security-reviewer`), on:

1. The decider check: `desktop` re-checked against the accepted keys at the moment of the write, the fingerprint (a digest of a public key, not a secret), `phone:<id>` against paired devices, every other `by` refused in the function, not in `roles.rs`; `ItemDecider` with private fields and one constructor reached from `server.rs` only.
2. G5 and G6 under the start lock: the CAS statement with its `rev` bound, the link and a repo edit under the lock, no start between the going check and the write, `item_start_refusal` never locking.
3. The open rule: an older host opening a newer store, the bounded count, the highest-record reading, and the list of what a non-raising step may not do (guard inputs included).
4. The source link cleaning and AC26 (userinfo up to the last `@` of the whole string, then query and fragment).
5. No Việc text in an event, log line, error or prompt (AC23, AC27); `item.*` reads are Desktop-only.
6. The gap of agent-proposed sub-tasks, which reach no Việc (8.10).

### 8.11 For `PLAN.md` section 6 (task A1 records them, with this date)

- The store floor is counted in store steps a host knows, recorded per step in `store_floor` by the step's own SQL; a host opens a newer store when every unknown step has a record and the highest of them is at most its own step count. The rule ships with step 28 and is frozen from then on.
- What a step may do without raising the floor, and what always raises it, guard inputs included (8.2).
- A link of a Lượt giao to a Việc is refused in Chờ xếp, Xong and Đã hủy, as a start is (EM decision).
- The repo of a Việc is stored as a path; its repo id is computed on read, never stored (D-V02-3 kept).
- `item.*` events are logged, not pushed, in V1-3 as well (poll only, at most every 5 s while the board shows: EM default, 2026-12-12); `cause` is first filled in V1-8. V1-3 records a Việc's cost per lần chạy (step 30); a run's deletion never takes it.

### 8.12 Out of scope of this design

Everything in 4.6; a push of `item.*`; a TypeScript type (V1-4: V1-3 forwards the commands and has no TypeScript type); an event for "the store was opened by an older host" (add it when V1-9 needs to see it); a check that a linked Lượt giao's folder is inside the Việc's repo (V1-5); a lifecycle change.
