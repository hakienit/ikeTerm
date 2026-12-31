# V0-4: state machines on paper, for the Việc, the execution and agent availability (IKE-281)

Spec of 2026-12-11, written before any document is changed. Fourth step of phase V0 (Contracts) of `docs/product-goal-v3-plan.md` (section 2.2, row V0; decisions D5, D6, D9, D11 are decided) and step 4 of `docs/product-goal-v3-discovery.md` section 6.3, V0. It builds on `docs/v0-1-glossary-spec.md`, whose words are final (section 8 there): **Việc** = work item, **Lượt giao** = execution (today's host `Task`), **lần chạy** = attempt (today's host `Execution`), **phiên terminal**, **phiên Claude**, **phiên nền**, **Role**, **Đội**, **Giao lại**. **No shell was available while this was written:** the ticket text is the one in the request that started this spec, not read through `scripts/linear.mjs`; nothing was run (no `cargo test`, no grep script); every `file:line` below was read in this session, and a place I did not read in full is marked "(not read in full)".

**Updated 2026-12-11 (after the PM's answers):** section 11 records the decisions; section 2.3 and 7.3 were re-read against the code at that date (`phone_web.rs:360-461`, `phone_ops.rs:609-760`, `reactions.rs:457-490`, `engine.rs:147-158`); the questions of section 13 are answered.

**Not checked:** `host/tasks/monitors.rs`, `api.rs` (the proposal queues and how a rule is approved; only their effects on `decided_by` were taken from `task.rs:133-139`), and the pairing and PIN set-up code of `phone_web.rs` outside `phone_web_decide` and `phone_web_cannot_decide`; the end of `engine_pass` (`engine.rs:499-770`, where a run reaches `done`; the name `wfrun.<state>` at `engine.rs:845` and the `Done` variant are the evidence); `eventlog.rs`; the English strings of `src/lib/en.ts`; `docs/frd/` beyond the board columns (`02-agents.md:77`, `:369`); whether `decided_by` names a key or only a client name; whether `Observed::Unknown` is ever set (a grep of `src-tauri/src` for `Observed::Unknown` finds no match, so no, as far as a grep says).

**Ticket IKE-281 to this spec.** The EM checks each row against `node scripts/linear.mjs show IKE-281`.

| Ticket text | Spec | Reading to confirm |
| ----------- | ---- | ------------------ |
| "state machines for work item status, execution and agent availability" | sections 4, 5, 6 (tables A, L, N, P, S, W, GT for the Việc and the execution; tables C1, C2 for availability) | "execution" is read with the glossary: the execution family is the Lượt giao and its lần chạy, plus the supporting machines that already hang off them (Plan, step, workflow run, Gate). The ticket's "each existing state of `task.rs` and `workflow.rs`" needs those, because they are in `task.rs` |
| "an execution change never sets a work item status directly (v3.0 section 5.5)" | section 3, guard G0, AC5 to AC7 | |
| "Align with the security baseline rules D1 (security report)" | section 7, AC9, AC10 | "D1" of the security report (`product-goal-v3-security.md:266-284`, fifteen rules). Plan decision D1 (machines that cannot fence, IKE-271) is another thing; it appears once, as a guard (G3) |
| "a table of states, events and guards" | sections 4 to 6, AC2, AC3 | |
| "reviewed by the advisor" | AC14 | the EM records the review in the ticket |
| "each existing state of `task.rs` and `workflow.rs` appears in it" | section 4.1 (inventory), AC1 | `workflow.rs` defines no state enum of its own: it imports `RunState` and `StepState` from `task.rs` (`workflow.rs:5`) |
| "Phase V0 changes no behaviour: documents only; PROTO unchanged" | AC11 | |

## 1. Goal

The three things that change over time in the v3.0 product each have one written state machine: what the owner sees on a Việc, what the host does with a Lượt giao and its lần chạy, and whether an agent can be given work. Each table says, for every transition, the event, the guard and who may cause it. One guard is written first and held everywhere: **an execution change never sets a Việc status.** V1 (the Việc and one board) and V2 (Agent Definitions) are then built from these tables and not from each builder's reading of the code.

The plan's words for the step (discovery 6.3, V0 step 4): "State machines on paper for work item status, execution, agent availability, with the rule that an execution change never sets a work item status directly (5.5)." Nothing in the code or the UI changes.

## 2. Today

### 2.1 What exists and what does not

- **Việc: none yet.** No type, table or wire name (glossary spec table G). The Desktop has two sets of words that stand near it and are not host states: the board of tabs, four columns "Cần bạn / Đang chạy / Chờ review / Xong" (`docs/frd/02-agents.md:77`; derivation in `src/lib/taskBoard.ts:32-47`, `Column` at `:9`), and the board of tickets, columns a repo may change, default "Chưa giao, Đang làm, Chờ duyệt, Xong" (`src/lib/boardColumns.ts:40-44`, each with a `role` of `Column`; `docs/frd/02-agents.md:369`). The Desktop job has its own `JobStatus` "ready, running, gate, failed, complete, closed" (`src/lib/jobs.ts:141`). "Backlog" is in no code (discovery 3.5, row Backlog). The two boards write "Chờ review" and "Chờ duyệt" for the same idea.
- **Lượt giao and lần chạy exist** as the host `Task` and `Execution` (glossary table G). Their states are in the inventory (4.1). The host derives a Lượt giao's state from its newest lần chạy: `observe()` (`src-tauri/src/host/tasks.rs:180-193`), written by `sync_task` (`tasks.rs:915-922`) after every change to a lần chạy (`update_execution_with`, `tasks.rs:991-1007`).
- **Agent availability: none yet.** There is no Agent Instance (glossary spec section 6: open). What exists: a `Role` has no state (`host_proto/workflow.rs:23-56`); Claude Code's own status of a phiên Claude, `busy`, `idle`, `waiting`, other values passing through (`src/types.ts:155-164`; the host writes `agent.status` once per change, `host/agentwatch.rs:25-43`); a lần chạy's `run_phase` `running`, `waiting`, `idle` (`task.rs:79`, set at `tasks.rs:824-835`); a phiên terminal's `Observed` (`msg.rs:1103`).

### 2.2 How the code moves the states (read, with the place)

- **Start.** A lần chạy starts only for a Lượt giao that exists, is not cancelled and has no lần chạy going (`startable`, `tasks.rs:404-413`). A Lượt giao that `succeeded` or `failed` can run again: the attempt goes up (`tasks.rs:378-380`, doc comment). The grant's `before_run` gate and the mode, model and runtime checks come first (`admit`, `tasks.rs:452`); a refusal while the host cannot fence a lần chạy that a non-Desktop decided is `refuse_unattended` (`tasks.rs:506-516`, plan D1).
- **End.** A lần chạy of a runtime ends once, when the adapter says `Finished` (`run_ended`, `tasks.rs:858-899`); an ended lần chạy hears nothing more (`run_event`, `tasks.rs:810-816`; `run_ended`, `:867-869`). A terminal one ends with its phiên terminal (`session_exited`, `:936-947`). A start that fails after the lần chạy exists ends it at once (`:443-447`, `:673`).
- **The Lượt giao follows.** `observe()`: cancelled stays cancelled; else the newest lần chạy decides: starting or running gives `running`; `exited` with outcome `succeeded` (or no outcome and exit code 0) gives `succeeded`; any other `exited`, and `lost`, give `failed`; no lần chạy gives `new` (`tasks.rs:177-193`). So a lần chạy that was cancelled makes the Lượt giao `failed`, not `cancelled`, unless the Lượt giao itself was cancelled. `task_follow` never changes a cancelled Lượt giao (`store.rs:712-722`).
- **Cancel.** `cancel_task` sets `desired` and `observed` to cancelled and asks each open lần chạy to stop (`tasks.rs:333-352`); `cancel_execution` sets the lần chạy's `desired` to `stopped`; its `observed` stays until the phiên terminal is confirmed gone (`tasks.rs:354-376`). The store's `execution_update` has **no guard of its own** on the current state (`store.rs:816-829`): that an ended lần chạy stays ended rests on its callers.
- **Host start** (`reconcile`, `tasks.rs:949-983`): see section 8.
- **Gates.** A decision is final (`gate_decide`: `WHERE state = 'pending'`, `store.rs:903-911`), except a push gate that was approved and not yet pushed, which goes back to `pending` when what it showed changed (`gate_push_reopen`, `store.rs:1309-1318`). When a workflow run ends, its stage gates still pending are rejected, `decided_by = 'host'` (`gates_settle_run`, `store.rs:1341-1344`). A gate is decided by the Desktop, or by a phone that gave the PIN (`gate_decide`, `gate_decide_by`, `tasks.rs:518-547`).
- **Plans and runs.** `plan_decide` moves `proposed` once (`store.rs:977-985`); `plan_move` and `wfrun_move` move from a named set of states once (`store.rs:988-992`, `:1041-1046`). A run that `failed` or was `cancelled` goes on from its failed step by `wfrun.resume`, Desktop only; it sets the run `running` again and a cancelled step's Lượt giao `active` again (`engine.rs:285-373`, `:352-363`). A run that ended on a rejected gate or with `defects_left` cannot (`engine.rs:307-310`). A fix-loop round sets steps back to `pending` (`store.rs` test around `:2696`; event `wfrun.round`, `engine.rs:700`).

### 2.3 Who may cause what, in the code

`host/roles.rs:26-113` decides it from the connection, not from the client's word: the proven **Desktop** may send every command except the hook's; a **hook** of one run may send only `runtime.event` for that run; a **read-only** connection may send `list`, `task.list`, `task.watch`, `plan.list`, `workflow.list`, `wfrun.list`, `detach`. So `task.cancel`, `execution.start`, `execution.cancel`, `gate.decide`, `plan.decide`, `plan.cancel`, `wfrun.start`, `wfrun.cancel`, `wfrun.resume` and `wfrun.stage_done` are Desktop (`roles.rs:42-44`, `:46`, `:51-52`, `:66-70`). A hook's event can move a lần chạy only through `Started` and the phase (`host/runtime/claude/interactive.rs:113-133`); the end of an interactive lần chạy comes from its phiên terminal's end (`interactive.rs:379-392`).

**Findings for the EM (comments that disagree with the code; no fix in V0):** the comments on `cancel_plan` (`orchestrator.rs:155`, "any client may"), `wfrun_cancel` (`engine.rs:383`) and the description of `gate_decide` (`tasks.rs:482-483`, which sits on `desktop_only`) predate `roles.rs`; by `roles.rs` those commands are Desktop only. This spec follows `roles.rs`.

**`decided_by`** holds a client or source name: `desktop`, `rule:<id>`, `phone:<device id>` (the name before 2026-12-31, IKE-317), `extension:<id>`, `plan:<id>` (`task.rs:133-139`; the doc comment still lists `discord`, which a rejection by code writes into the proposal's log line but no approval does), and `host` for a gate a run left pending (`task.rs:189`). Whether the Desktop's key is recorded with it was not checked; security rule 1 asks for it (section 7).

**Who can decide today (re-read against the code of 2026-12-11, after H3 and H5).**
- **Discord cannot approve anything.** The chat's only decision is a rejection by code (`phone_reject_code`, `phone_ops.rs:609-622`, `by = discord`); `phone_decide_request` says "the chat never approves (`approve` is false from Discord)" (`phone_ops.rs:713-714`), and a `subtask` or `note` proposal is decided on the computer only (`:720-722`). Discord may also list and stop runs (`phone_stop_list`). The earlier text of this spec, which listed `discord` as a possible decider of a run, was stale and is removed.
- **A command that decides a gate, a Plan or a run is `Need::Desktop`** (`roles.rs:45-52`, `:66-71`); `gate_decide` and `wfrun_start` check the client again (`tasks.rs:518-523`, `engine.rs:147-150`).
- **The paired phone page is a second path that decides.** `POST /v1/decide` of the phone page (`phone_web.rs:722`, `phone_web_decide`, `:394-461`) takes `{kind: "proposal"|"gate", id, approve, pin}` and the paired device's own token. It checks, in order: the device is paired (its token is kept as a hash); the home-network port is refused unless the user allowed that address; a PIN is set; the PIN is not locked (`PIN_WRONG_MAX` wrong tries); the PIN is right. It then calls `gate_decide_by` or `phone_decide_request` with `by = phone:<name>` and writes `phone.web_decided`. It decides gates (`before_run`, `after_result`, `stage`, and a push gate bound to what the page showed) and a proposal of its own queue or Discord's. It does **not** decide a Plan (`plan.decide` is the Desktop's) and not a `subtask` or `note` proposal. Where the host cannot fence a run, a phone approval of anything but a Task proposal is refused before it is consumed (`refuse_unattended`, `phone_ops.rs:741-749`; `engine_tests.rs:1562-1586`); rejecting still works.
- **An extension** can make a Task (never started) and start a run of its own workflows through `reaction_task` and `reaction_run` (`reactions.rs:457-490`), as `extension:<id>`, under the `actions` the user approved at install, at most `TASKS_PER_HOUR` and `RUNS_PER_HOUR` an hour (`within_hour`); `refuse_unattended` applies (`wfrun_start_by`, `engine.rs:158`). Whether that approval is bound to a hash of the manifest (security rule 10) was not checked.
- **A rule** (monitor) starts a run as `rule:<id>` through `wfrun_start_by` (`monitors.rs:413`) after a person approved the rule.

Sections 4 and 7 write down these deciders; 7.3 lists what is still short of the baseline. V0 closes none of it.

### 2.4 My reading of v3.0 section 5.5, to confirm

Discovery (3.5, row 5.5) calls the Task's derived state "the blind mapping 5.5 forbids". That sentence is older than the glossary. With the glossary, `observe()` and `sync_task` are inside the execution family (a Lượt giao follows its lần chạy), and they stay as they are. The forbidden mapping is one level up: a lần chạy or Lượt giao change must not set a **Việc** status. Today there is no Việc, so no code breaks the rule; the rule is what the Việc machine is built under. The EM confirms this reading with the advisor (AC14).

## 3. The rule, as a guard

**G0. An execution change never sets a Việc status.** An event of the execution family (a transition of tables L, N, P, S, W, GT, or of C2) is never the event cell of a transition of table A. A Việc status changes only by:

1. a person, at a proven Desktop, or at a paired phone with its PIN where table A says so (only the move to `done`, guard G4); or
2. a rule that a person approved, whose approval is still valid (security rule 10), recorded as `rule:<id>`.

The execution family may reach a Việc in **three** ways, and none writes its status: it is **read** (the Việc shows a mark "cần bạn" and the state of its newest Lượt giao, as the plan's V1 step 3 asks), and it is an **input to a rule** that decides separately, as its own transition with its own event and its own `decided_by`; and it is a **guard**: a lần chạy that is going makes the host refuse a move to Xong or Đã hủy (A6, A7, G6), and the same for C1e, and a Việc in `backlog`, `done` or `cancelled` makes L2 and L3 refuse to start. A guard refuses; it never writes a status.

The guard holds the other way too: a Việc status change never starts, stops or changes a lần chạy by itself. When a person's one gesture does both (give the Việc to an agent and move it to "Đang làm"), the host makes two transitions, each with its own event, guard and decider; the second never changes the status written by the first. A move to Xong or Đã hủy while a lần chạy of the Việc is going is refused (EM default, section 11, D-V04-6): the user stops the Lượt giao first. Where that is enforced, and the link between a Việc and its Lượt giao, are guard G6. A status change never starts work: an assignment that starts a Lượt giao is its own transition (L2) with its own guard.

**G1. Deciders.** Every transition names at least one actor class (section 7.1); a row with two says "or". A transition of kind **D** (a decision) is caused only by the Desktop, a phone with the PIN, a Rule (an approval a person gave earlier and the host carries out, an approved Plan or run included), or the kill switch. A proposer (agent, bot message, API token, webhook, extension, remote host, monitor) never causes a D transition; it files a proposal (security rule 2). **What the chat (Discord) can do, precisely:** it may cause a kind **R** transition, a stop that the user asks for (`dừng`: L6, W4 and, through them, N6 and the step cascades S5; `phone_ops.rs:605`, `:672-695`), and it may reject a proposal in its queue by code (a "no", outside these tables, `phone_ops.rs:609-622`). It may not approve anything (a gate, a Plan, a run, a proposal) and may not move or close a Việc. A stop is not a D transition because it starts nothing and widens nothing; it still names its actor in the Who cell. The execution tables list the deciders as the code has them (2.3); `extension:<id>` is there as a Rule given at install, marked "(today)", and 7.3 lists what is still short of the baseline. The Việc table (new) follows G1 without exception.

**G4. Who closes a Việc: one function, two callers.** Exactly **one host function**, here called `item_close_by(id, by, shown_status, shown_rev)` (the name is a placeholder; V1 names it), is the only code that writes `done` to a Việc. It accepts only `by = desktop` (with the fingerprint of the proven Desktop's key, G5) or `by = phone:<device id>` (the id the host made at pairing, `phone_device_add`, `phone_web.rs:617`; **not** the device's name, which is free text and not unique, `:594`). Every other value is refused by the function itself. It has two callers and no others:

1. **The proven Desktop**, through a new host command. `roles.rs` lists that command under `Need::Desktop` (its exhaustive `match`, `roles.rs:26-113`, forces a line for it), but the rule does **not** rest on `roles.rs`: the check is in the function.
2. **A paired phone**, through the phone page's `POST /v1/decide` (`phone_web.rs:722`) with a new `kind: "item"`, `approve: true`, the Việc's id, and the status and revision the page showed (G5), under the same proof as a gate: the paired device's own token, the PIN the user set in the app, the PIN not locked, and the home-network port refused unless the user allowed that address (`phone_web_cannot_decide`, `phone_web.rs:364-376`). The phone page never connects to the host's socket (`docs/h5-host-roles-spec.md:35`), so no role of `roles.rs` governs it.

A rule, the bot (Discord), a lần chạy or any execution, a Plan, the engine and the orchestrator, a hook, an adapter, an extension, an API token, a webhook, a monitor and a remote host never close a Việc, and the function refuses each of them by its `by`. Extensions, monitors, Plans and the engine call host functions directly, without a role (the tables L1 to L3, W1 show them as `extension:<id>`, `rule:<id>`, `plan:<id>`), which is why the refusal is in `item_close_by` and not in a role. **No proposal kind** (a queue entry that a person approves, for example a draft `item.move`) may have `done` as its target: a proposal can ask for any other move, never Xong. Decision D-V04-2 chose the phone against the analyst's recommendation; the risk is 7.4.

**G5. Every status write is one compare-and-set, with its audit in the same write.** A Việc's status lives in **one table** (V1 builds it) and is never rebuilt from `item.*` events. Each Việc has a revision that every status write raises (including A8, a reopen). A request to change a status carries the status and the revision the requester saw (the Desktop's screen, the phone page's list), and the host applies the change in **one write** that holds only if the status and the revision are still those (A6 and A7 and A8 and A2 to A5 alike). A request that no longer matches is refused with "the Việc changed; look again", and nothing is written. This is what stops a replayed or stale phone request from closing a Việc that was reopened (A8) and moved on. In the **same transaction** as the status, the host writes who decided: `decided_by` and, for `desktop`, the fingerprint of the Desktop key that proved the connection, for `phone:<device id>` the device id, for a rule `rule:<id>` and its approval hash; and the time. It does not rest on the event log, which can fail to write (`let _ = self.log.append` is the habit of the code, for example `phone_web.rs:459`); the event is written after, as a notice.

**G6. Linked Lượt giao, refusals enforced by the host.** A Lượt giao names at most one Việc (the plan's V1 step 1: `tasks.work_item_id`); a Việc has any number of Lượt giao. A Lượt giao made for a step of a Plan or run belongs to the Việc of its root Task (V1 decides how it is stored; the checks below cover a Lượt giao linked directly or through its root). "A lần chạy of the Việc is going" means any lần chạy of any such Lượt giao whose `observed` is `starting` or `running`. The host, never the UI, enforces:
   - A6 and A7 (a move to Xong or Đã hủy) are refused while such a lần chạy is going. The check and the write happen **under the start lock** that `cancel_task` takes (`self.starting`, `tasks.rs:337`), so no lần chạy starts between the check and the write, the same way L6 holds it.
   - **L2 and L3 refuse to start** a Lượt giao whose Việc is `backlog`, `done` or `cancelled` (the same place as "not cancelled" in `startable`, `tasks.rs:404-413`); by hand at the Desktop too (PM decision 2026-12-11, V1 spec D-V1-2). A person moves a `backlog` Việc out of it (A2) or reopens a `done` or `cancelled` one (A8) first.
   - **The link refuses in the same statuses.** The host refuses to link a Lượt giao to a Việc that is in `backlog`, `done` or `cancelled`, so a lần chạy never starts and then fails at a later step (V1 spec 8.5, EM decision 2026-12-11).

**G2. Final means final.** A terminal state has no exit except the named re-entries (4.4). A late event for an ended lần chạy, Plan, run or gate changes nothing.

**G3. Unattended work needs a fence.** A transition that starts work (L2, L3, W1, GT2) caused by anyone but the Desktop by hand is refused while the host cannot fence a run, unless the owner allowed it for that host (plan D1, `refuse_unattended`).

### Worked example: a lần chạy fails

The Việc V "Sửa lỗi đăng nhập" is in **Đang làm**. It was given to an agent; its Lượt giao L has lần chạy 1 going.

1. The adapter says `Finished(Failed("..."))`. The lần chạy ends: **N4**, `execution.exited`, `observed = exited`, `outcome = failed`, `failure` one sentence. Who: the adapter. Kind O.
2. The Lượt giao follows: **L5**, `task.updated`, `observed = failed`. Who: the host (`sync_task`). Kind O.
3. A Plan or workflow run that owns L, if any, moves its step: **S3** (4.3). Not our case here: L belongs to no Plan.
4. **The Việc does not move.** V is still **Đang làm**. No transition of table A fired, because no event of table A is "a lần chạy failed" (AC5).
5. What the owner sees on V: its newest Lượt giao is `failed` and the mark "cần bạn" is on (a read of L, not a status).
6. What may happen next, each a separate transition of table A or table L:
   - a person moves V to "Chờ duyệt" or back to "Chưa giao" (**A4** to Chờ duyệt, **A11** back to Chưa giao; Desktop, kind D); or
   - a person gives it again: a new lần chạy 2 on L (**L3**, Desktop, `before_run` gate if the grant has one); or
   - a rule R, approved earlier by a person, was written "when a lần chạy fails, move the Việc to Chờ duyệt": the host fires **A10** (`item.moved`, `decided_by = rule:R`, guard: R's approval valid and its hourly cap not spent). This is the only way the failure could change V's status, and it is the rule's decision, not the lần chạy's. The PM decided that a failed lần chạy only shows the "cần bạn" mark and that such a rule is optional and later (D-V04-3): V1 has no such rule, so in V1 this branch does not exist.

## 4. The execution family

Kind: **D** a decision (a person or an approved rule chose; an audit record apart from the event log, security rule 9 and plan D11); **O** an observation (the host or an adapter reports a fact; the event log only); **R** a request (a person asks; the fact follows later). Actor classes are in 7.1. "Wire" is the command; the event kinds are as the glossary maps them (`task.*` is the Lượt giao's, `execution.*` the lần chạy's).

### 4.1 Inventory: every state the code has today

The denominator of AC1. `task.rs` has twelve `text_enum!` enums; ten are states, two are kinds (`RunMode`, `GateKind`). `workflow.rs` has no state enum: `WorkflowRun.state` is `RunState` (`workflow.rs:423`), `RunStage.state` and `RunStep.state` are `StepState` (`workflow.rs:372`, `:362`); its `Arrangement` (`:70`) and `StageMode` (`:77`) are settings of a workflow, not states. All states are kept as TEXT with no CHECK constraint in `host/store.rs` (tables `tasks`, `executions`, `plans`, `plan_steps`, `gates`, `wf_runs`, `wf_run_stages`, `wf_run_steps`).

| Enum (file:line) | Variants | Table row that covers each |
| ---------------- | -------- | -------------------------- |
| `TaskDesired` (`task.rs:26`) | `active`, `cancelled` | L1, L6 |
| `TaskObserved` (`task.rs:30`) | `new`, `running`, `succeeded`, `failed`, `cancelled` | L1 to L6 |
| `ExecutionDesired` (`task.rs:34`) | `running`, `stopped` | N1, N6 |
| `ExecutionObserved` (`task.rs:38`) | `starting`, `running`, `exited`, `lost` | N1 to N5 |
| `RunMode` (`task.rs:44`), a kind | `terminal`, `headless`, `interactive` | not a state: how a lần chạy runs; guards L2 |
| `GateKind` (`task.rs:50`), a kind | `before_run`, `after_result`, `stage` | not a state: which stop a gate makes; guards L2, W2 |
| `GateState` (`task.rs:54`) | `pending`, `approved`, `rejected` | GT1 to GT5 |
| `PlanState` (`task.rs:59`) | `proposed`, `approved`, `running`, `done`, `failed`, `cancelled` | P1 to P8 |
| `StepState` (`task.rs:65`) | `pending`, `running`, `succeeded`, `failed`, `skipped`, `cancelled`, `defects_left` | S1 to S9 (a Plan's step, a stage and a step of a run) |
| `RunState` (`task.rs:70`), a workflow run | `running`, `done`, `failed`, `cancelled` | W1 to W6 |
| `RunOutcome` (`task.rs:75`) | `succeeded`, `failed`, `cancelled`, `limit_reached` | attribute of N4 |
| `RunPhase` (`task.rs:79`) | `running`, `waiting`, `idle` | attribute N3; maps to C2 |
| `Desired` (`msg.rs:1095`), a phiên terminal | `running`, `stopped` | N6 (the phiên terminal of a terminal lần chạy); not a machine of its own here |
| `HostState` (`msg.rs:1088`), the host | `stopping` | not a machine here (one value): while it holds the host starts no lần chạy and no workflow run (`is_stopping`, `tasks.rs:611`, `engine.rs:159`); the Plans and runs it leaves are settled by the next host (section 8) |
| `Observed` (`msg.rs:1103`), a phiên terminal | `starting`, `running`, `exited`, `unknown` | read by N2, N4; `unknown` is never set in `src-tauri/src` by a grep |
| `RunState` (`host/runtime/mod.rs:149`), the adapter's phase | `Running`, `Waiting`, `Idle` | not the same type as `task.rs` `RunState`; it is what an adapter says and becomes `RunPhase` (`tasks.rs:826-830`) |
| `Outcome` (`host/runtime/mod.rs:157`), the adapter's end | `Succeeded`, `Failed(reason)`, `Cancelled`, `LimitReached` | becomes `RunOutcome` (`tasks.rs:874-879`); N4 |

Two types are both named `RunState` (the workflow run's and the adapter's). The glossary's rule holds: in prose "run" is a verb or "lần chạy quy trình"; this spec writes "workflow run state" and "adapter phase".

Two fields that look like states and are not: the push gate's `pushing` (a boolean of `PushGate`, `task.rs:243`) is a flag on a gate that stays `approved` while a push goes, and it is cleared at a host start (section 8); `Step.gate` and `Stage.push` are settings. Word rule for this spec: "run" alone as a noun means a **workflow run** (table W, `wfrun.*`); a lần chạy and a Lượt giao are always named by those words, and "a lần chạy of a runtime" replaces the code's "run of a runtime" (the code's own comments keep their words when quoted).

**Constraint for V1 (recorded, not designed here).** The board's column `role` takes only four values, `todo`, `doing`, `review`, `done` (`taskBoard.ts:9`), and a repo's columns may leave some of them out (`boardColumns.ts:48-49`, `columnProblems`). So `backlog` and `cancelled` have no column today: V1 must decide how a Việc in those two statuses is shown. Column handlers **today** start a workflow when a card is dropped in a column (`boardColumns.ts:67`, `dropAction`; `autoColumn`): that is the code as it is, not the rule; "a status change never starts work" (G0) binds from V1, when the Việc exists. V1 must keep a move into a column from also being a start without its own decision, that is, G0 and G3 hold for a column handler as for any Rule.

Desktop twins, same words, no new state: `src/lib/hostTasks.ts` and `src/lib/tasks.ts:5-6`, `:103-104`, `:157`; `src/lib/workflows.ts:7`.

### 4.2 Lượt giao and lần chạy

**Lượt giao (host `Task`).** Machine fields: `desired` (`active`, `cancelled`) and `observed` (`new`, `running`, `succeeded`, `failed`, `cancelled`). Initial: `new`, `active`. Terminal: `cancelled` (re-entry RE3 only). `succeeded` and `failed` are **resting**, not terminal: a new lần chạy leaves them (RE1).

| Id | From | Event | Guard | Who | Kind | Effect |
| -- | ---- | ----- | ----- | --- | ---- | ------ |
| L1 | (none) | `task.created` (wire `task.create`) | the grant parses; title, prompt, folder present | Desktop; or Rule: a proposal a person approved (`api:`, `monitor:`, `phone-bot`, `phone-web:` queues), a Plan step (`plan:<id>`), a workflow step; `extension:<id>` (today: a Rule given at install, 2.3) | D | `new`, `active`; `decided_by` set by the host, never by a client |
| L2 | `new` | `execution.started` (wire `execution.start`, `plan.propose` which starts a lần chạy of an agent that proposes a Plan, or the orchestrator or engine for a step) | not cancelled; no lần chạy going; grant allows runtime, mode, model, permissions; `before_run` gate approved when the grant has one; host not stopping; G3; the Lượt giao's Việc, if it has one, is not `backlog`, `done` or `cancelled` (G6) | Desktop; or Rule (the approved Plan or run that owns the step, carried out by the orchestrator or the engine) | D | a lần chạy is made (N1); the Lượt giao follows it to `running` (L4) |
| L3 | `succeeded`, `failed` | same as L2 | same as L2 | as L2 | D | lần chạy with `attempt` + 1 (RE1) |
| L4 | `new`, `succeeded`, `failed` | `task.updated` after N1 | follows the newest lần chạy | host | O | `running` |
| L5 | `running` | `task.updated` after N4 or N5 | newest lần chạy: `exited` with outcome `succeeded` (or none and exit code 0) gives `succeeded`; any other `exited`, and `lost`, give `failed`; Lượt giao not cancelled | host | O | `succeeded` or `failed` |
| L6 | `new`, `running`, `failed` | `task.cancelled` (wire `task.cancel`) | not cancelled already (a second cancel does nothing); the newest lần chạy did not end with success (since IKE-377, 2026-12-23: the command is refused with `exists`, a cascade leaves the Lượt giao as it is); the start lock is held, so no start passes between the check and the cancel | Desktop (`roles.rs:42`); or the chat's stop (Discord `dừng` calls `cancel_task` for a Lượt giao that is running, `phone_ops.rs:695`); or the host: the cascade of W4 and P7 (`engine.rs:405`, `:416`, `orchestrator.rs:175`) and the cleanup of a Lượt giao whose run or sub-task could not be made (`engine.rs:188`, `:213`, `subtask.rs:117`). The chat may only stop, never approve or close | D (Desktop), R (chat), O (host) | `cancelled`, `desired = cancelled`; each open lần chạy gets N6; no further L4, L5 |

A step's Lượt giao (made for a Plan or a workflow run) refuses a client's start, proposal or run: its lần chạy belong to the orchestrator or the engine (`refuse_step`, `tasks.rs:391-401`); a client may cancel it.

**Lần chạy (host `Execution`).** Machine fields: `desired` (`running`, `stopped`), `observed` (`starting`, `running`, `exited`, `lost`), then, once ended, `outcome` (`succeeded`, `failed`, `cancelled`, `limit_reached`; a terminal lần chạy has none, its exit code says) and, while it goes, `run_phase` (`running`, `waiting`, `idle`; a headless or interactive lần chạy only). Initial: `starting`, `running`. Terminal: `exited`, `lost`.

| Id | From | Event | Guard | Who | Kind | Effect |
| -- | ---- | ----- | ----- | --- | ---- | ------ |
| N1 | (none) | `execution.started` | as L2 | host, on L2 or L3 | O | `starting`, `desired = running`, attempt = last + 1 (unique per Lượt giao, `store.rs`) |
| N2 | `starting` | `execution.running` | terminal: its phiên terminal runs (`session_running`); headless: adapter `Started`; interactive: the hook's `SessionStart` | host; adapter; hook (a hook may cause this and N3 only) | O | `running`; `run_phase = running` for a runtime run |
| N3 | `starting`, `running` | `execution.state` | adapter phase changes | adapter; hook | O | `run_phase` becomes `running`, `waiting` (a permission or a question waits for a person), or `idle`; **`observed` does not change**, so this is a state of the lần chạy's activity, not a transition of its machine; it feeds C2 |
| N4 | `starting`, `running` | `execution.exited` | adapter `Finished`; or the phiên terminal ended; or the start failed after the lần chạy was made | adapter; host | O | `exited`, `ended_at`; `outcome` is `succeeded`, `failed` (with a `failure` sentence that holds nothing private), `cancelled` or `limit_reached`; a terminal lần chạy: `exit_code` only; `run_phase` cleared; an `after_result` gate is made when it succeeded under a grant that has one |
| N5 | `starting`, `running` | `execution.lost` | the host started and found it open (`reconcile`) | host | O | `lost`, `ended_at` |
| N6 | `starting`, `running` | `execution.stop_requested` (wire `execution.cancel`; or L6, P7, W4) | `observed` is `starting` or `running` and `desired` is not `stopped` already | Desktop; or the chat's stop (through L6 or W4); or the host (the cascades of L6, P7, W4) | R | `desired = stopped`; the phiên terminal is killed or the adapter is told to cancel; **`observed` is unchanged** until N4 or N5 says it is gone |

A late event for a lần chạy that is `exited` or `lost` changes nothing (`run_event`, `run_ended`). Only N4 and N5 end it. A lần chạy `exited` with outcome `cancelled` is an N4 that followed an N6.

### 4.3 Supporting machines (the orchestrations that own Lượt giao)

They are in the ticket's "each existing state of `task.rs`" and are execution-family events for G0.

**Plan** (`task.rs:342`; table `plans`). Initial `proposed`. Terminal `done`, `failed`, `cancelled`.

| Id | From | To | Event | Guard | Who | Kind |
| -- | ---- | -- | ----- | ----- | --- | ---- |
| P1 | (none) | `proposed` | `plan.proposed` | the agent's answer fits the schema and the host checked it (`host/plan.rs`) | host, after a lần chạy of an agent that proposed | O |
| P2 | `proposed` | `approved` | `plan.approved` (`plan.decide`) | `plan_decide ... WHERE state = 'proposed'`; only the Desktop approves a Plan (`roles.rs:51`), so guard G3 has nothing to refuse | Desktop | D |
| P3 | `proposed` | `cancelled` | `plan.rejected` (a "no" in `plan.decide`, `orchestrator.rs:94-103`) | as P2; every step of the Plan is set to `cancelled` in the same call (S5) | Desktop | D |
| P4 | `approved` | `running` | `plan.step` (first pass of the orchestrator) | the Plan is still held in memory (else P8) | host | O |
| P5 | `running` | `done` | `plan.done` | every step `succeeded` | host | O |
| P6 | `running` | `failed` | `plan.failed` | a step failed, was cancelled or skipped, and none still runs | host | O |
| P7 | `proposed`, `approved`, `running` | `cancelled` | `plan.cancelled` (`plan.cancel`) | not ended | Desktop (`roles.rs:52`) | D |
| P8 | `approved`, `running` | `failed` | `plan.failed` | the host restarted and the Plan is no longer held in memory (section 8) | host | O |

**Step** (`task.rs:281`, `StepState`; the same words for a stage and a step of a workflow run). Initial `pending`. Terminal, with the exceptions of 4.4 (RE2, RE4, RE8): `succeeded`, `failed`, `skipped`, `cancelled`, `defects_left`.

| Id | From | To | Event | Guard | Who | Kind |
| -- | ---- | -- | ----- | ----- | --- | ---- |
| S1 | `pending` | `running` | `plan.step`, `wfrun.step` | every step in `depends_on` `succeeded`; fewer than the parallel limit are going; a Lượt giao made for it (L1, L2) | host | O |
| S2 | `running` | `succeeded` | `wfrun.step`, `plan.step` | its Lượt giao `succeeded` | host | O |
| S3 | `running` | `failed` | same | its Lượt giao `failed` | host | O |
| S4 | `pending` | `skipped` | same | an earlier step or stage did not go through, a gate was rejected, or the host restarted | host | O |
| S5 | `pending`, `running` | `cancelled` (a step whose Lượt giao ended already keeps how it ended: `succeeded` or `failed`) | same | any of three causes: the Plan or run was cancelled (P7, W4); the Plan was rejected (P3, `orchestrator.rs:98-100`); or the step's own Lượt giao was cancelled (L6) and the step follows it (`of_task`, `engine.rs:112-118`; `orchestrator.rs:237-243`) | host, following a cancel that the Desktop, the chat (Discord stop) or the host made | O |
| S6 | a stage `running` | `defects_left` | `wfrun.step` | the fix loop ended with blocker or high findings still there (a stage only) | host | O |
| S7 | `succeeded`, `failed` (a step) | `pending` | `wfrun.round` | the stage's fix loop starts a new round, at most `max` times | host | O |
| S8 | a manual stage's steps, `pending` (the engine runs nothing in a manual stage; the stage itself is `running`) | `succeeded` or `failed` | `wfrun.step` (`wfrun.stage_done`) | the stage is manual and its stage state is `running` (`engine.rs:791`) | Desktop (`roles.rs:70`) | D |
| S9 | `succeeded` (a step of a workflow run) | `failed` | `wfrun.step` | the next pass reads the step's answer and it does not fit the shape asked for (`engine.rs:531-545`) | host | O |

S7 and S9 are re-entries (RE2, RE8). A stage's own state moves with its steps by the same words (S1 to S6, S8). When the Desktop says a manual stage failed (`ok = false`), S8 sets its steps `failed` and the run ends by W3, caused by the Desktop (`engine.rs:801-804`).

**Workflow run** (`workflow.rs:416`, `RunState`; table `wf_runs`). Initial `running`. Terminal: `done`. `failed` and `cancelled` are re-entered only by W5 (RE4).

| Id | From | To | Event | Guard | Who | Kind |
| -- | ---- | -- | ----- | ----- | --- | ---- |
| W1 | (none) | `running` | `wfrun.start` | the workflow and roles exist and are sound; grant; G3 | Desktop; or Rule (a rule, a phone approval with the PIN, a person's approval of a proposal); `extension:<id>` (today: a Rule given at install, 2.3) | D |
| W2 | `running` | `done` | `wfrun.done` | every stage `succeeded`. A stage with a gate that is not a push gate is `succeeded` only once a person approved the gate. A **push** stage is `succeeded` also when its push gate was **rejected** ("not pushing is a normal end: the run goes on", `engine.rs:725-726`) or when there was nothing to push | host | O |
| W3 | `running` | `failed` | `wfrun.failed` | a stage ended `failed` or `defects_left`; or the gate of a stage that is **not** a push stage was rejected (`engine.rs:751`); or the host restarted; or the Desktop said a manual stage failed (`wfrun.stage_done` with `ok = false`, `engine.rs:801-804`) | host; or Desktop (the manual stage case) | O (host) or D (Desktop) |
| W4 | `running` | `cancelled` | `wfrun.cancelled` (`wfrun.cancel`) | `running`; the cancel of a step's Lượt giao cascades (S5, L6) | Desktop (`roles.rs:68`); or the chat's stop (Discord `dừng` calls `wfrun_cancel`, `phone_ops.rs:672`, `:689`). The chat may only stop, never approve | D (Desktop), R (chat: a stop the user asks) |
| W5 | `failed`, `cancelled` | `running` | `wfrun.resumed` (`wfrun.resume`) | the run kept how its steps ran; not started with variables or an account the host never keeps; not ended on a rejected gate or `defects_left`; the extension it came with is as it was; no lần chạy of it still going | Desktop (`engine.rs:285-293`) | D |
| W6 | `done`, `failed`, `cancelled` | (the run is deleted) | `wfrun.deleted` | the run has ended, no lần chạy of it is open | Desktop | D |

W6 is a removal, not a change of state (a row of a state machine that ends in no state); so is the host's daily prune of ended runs past the newest 200 (`prune_runs`, `engine.rs:449-460`, event `wfrun.pruned`, kind O).

**Gate** (`task.rs:178`, `GateState`; table `gates`). Initial `pending`. Terminal `approved`, `rejected`.

| Id | From | To | Event | Guard | Who | Kind |
| -- | ---- | -- | ----- | ----- | --- | ---- |
| GT1 | (none) | `pending` | `gate.created` | the grant lists the kind; or the stage has a label; made once | host | O |
| GT2 | `pending` | `approved` | `gate.decided` | `WHERE state = 'pending'`; guard G3 (the phone); a push gate: bound to what was shown and to the folder; a gate whose change touches a CI path: the Desktop only | Desktop; phone with the PIN | D |
| GT3 | `pending` | `rejected` | `gate.decided` | as GT2; rejecting never starts work, so guard G3 does not apply | Desktop; phone with the PIN | D |
| GT4 | `pending` (a stage gate) | `rejected` | `gate.decided` | its workflow run ended | host (`decided_by = host`) | O |
| GT5 | `approved` (a push gate not yet pushed) | `pending` | `gate.updated` | the folder or what was shown changed (`gate_push_reopen`) | host | O |

GT5 is a re-entry (RE5). GT4 rejects only; it never approves (guard G1 of section 3: a host is not a decider).

### 4.4 The re-entries from a terminal or resting state

The only exits, and the AC4 check list.

| Id | Machine | From to | Event | Guard | Who | Kind |
| -- | ------- | ------- | ----- | ----- | --- | ---- |
| RE1 | Lượt giao | `succeeded` or `failed` to `running` | L3 | as L2 | Desktop; or Rule (a step) | D |
| RE2 | Step | `succeeded` or `failed` to `pending` | `wfrun.round` | fix loop, within `max` rounds | host | O |
| RE8 | Step (a step of a workflow run) | `succeeded` to `failed` (S9) | `wfrun.step` | the step's answer does not fit the shape asked for, found by the next pass (`engine.rs:531-545`) | host | O |
| RE3 | Lượt giao | `cancelled` to `active` and its own `observed` | `task.updated` (inside W5) | only a step's Lượt giao that W5 runs again | Desktop (through W5) | D |
| RE4 | Workflow run, its stages and steps | the run `failed` or `cancelled` to `running`; every stage from the first one that did not succeed to `pending`; every step of those stages that did not succeed to `pending` (`store.rs:1263-1277`) | W5 | as W5 | Desktop | D |
| RE5 | Gate | `approved` to `pending` | GT5 | push gate, not yet pushed, content changed | host | O |
| RE7 | Gate | a stage gate `rejected` by `host` is **deleted** (and made again by the next pass), not re-opened; one a person rejected stays, and the run cannot resume (`engine.rs:308`) | W5 | the gate was rejected by `decided_by = host` (`store.rs:1274`) | Desktop (through W5) | D |
| RE6 (Việc, draft) | Việc | `done` or `cancelled` to `todo` | `item.reopened` (A8) | a person; "Mở lại" is this action, not a status (D-V04-1) | Desktop | D |

The rule "no exit from a terminal state" therefore has these exceptions, and only these: RE1 to RE8. For a **step** the claim is weaker than for the others: `succeeded` and `failed` are terminal in the sense that only RE2 and RE8 leave them, and `skipped`, `cancelled` and `defects_left` are left only by RE4 (a resumed run sets every step that did not succeed back to `pending`). A lần chạy (`exited`, `lost`), a Plan (`done`, `failed`, `cancelled`), and a gate (`rejected`, and `approved` except RE5; RE7 deletes, it does not re-open) have no re-entry. A Plan that failed is never run again: a new Plan is proposed.

## 5. The Việc

**Decided by the PM (section 11).** Nothing here exists in the code (section 2.1). The six status words are the PM's (D-V04-1); the ids and the `item.*` event names are drafts for the tables.

**States (D-V04-1, exactly six).** `backlog` "Chờ xếp"; `todo` "Chưa giao"; `doing` "Đang làm"; `review` "Chờ duyệt"; `done` "Xong"; `cancelled` "Đã hủy". "Mở lại" is a user action (A8), not a seventh status. The words reuse the default board columns (`boardColumns.ts:40-44`); `backlog` and `cancelled` are new (discovery 3.5; plan 2.1, backlog as a parking place). A repo's columns map onto these (each column has a `role`, `boardColumns.ts:16`); the guard reads the status, not the column's name. Initial: `backlog` or `todo`. Terminal: `done`, `cancelled` (re-entry RE6). Not states: **"cần bạn"** is a mark read from the Việc's newest Lượt giao, its gates and its Plans, never stored as a status; **blocked ("bị chặn")** is a flag with a reason, not a status (D-V04-4): A9.

| Id | From | Event (draft name) | Guard | Who | Kind | Effect |
| -- | ---- | ------------------ | ----- | --- | ---- | ------ |
| A1 | (none) | `item.created` | a title; a proposer's Việc is a proposal a person approves | Desktop (D-V04-7: the phone is open to the move to Xong only; a proposed Việc is approved at the Desktop) | D | `backlog` or `todo` |
| A2 | `backlog` | `item.moved` | a person; plan 2.1 says an assigned agent starts nothing while the Việc is in `backlog` and that leaving it asks once: **the PM decided 2026-12-11 (V1 spec D-V1-2): the host refuses every start of a Lượt giao for a `backlog` Việc**, so L2 and L3 also refuse it (G6 adds `backlog` to `done` and `cancelled`) | Desktop | D | `todo` |
| A3 | `todo` | `item.moved` | no guard from any Lượt giao or lần chạy; if the move hands the Việc to an agent, that is L2 by its own guard and its own decider | Desktop; rule | D | `doing` |
| A4 | `doing` | `item.moved` | none from any execution state (v3.0 5.5: a Việc may be in progress while its lần chạy waits for approval) | Desktop; rule | D | `review` |
| A5 | `review` | `item.moved` | same; compare-and-set (G5) | Desktop; rule | D | `doing`, or `todo` |
| A11 | `doing` | `item.moved` | compare-and-set (G5); none from any lần chạy (the Việc goes back unassigned; a lần chạy going is not stopped by this move, G0) | Desktop; rule | D | `todo` |
| A6 | `doing`, `review` | `item.moved` | only through `item_close_by` (G4); compare-and-set on the shown status and revision (G5); no lần chạy of the Việc is going, else refused with "dừng Lượt giao trước", checked under the start lock (G6, D-V04-6 EM default) | Desktop; or paired phone with its PIN (D-V04-2). Never a rule, the bot, an execution, a Plan, the engine, a hook, an adapter, an extension or an API token | D | `done` |
| A7 | `backlog`, `todo`, `doing`, `review` | `item.cancelled` | compare-and-set (G5); no lần chạy of the Việc is going, under the start lock (G6, D-V04-6 EM default) | Desktop (EM default: the PM chose the phone for Xong only, D-V04-7) | D | `cancelled` |
| A8 (RE6) | `done`, `cancelled` | `item.reopened` | a person; compare-and-set (G5): it raises the revision, so a request made before the reopen cannot apply after it | Desktop | D | `todo` |
| A9 | any | `item.blocked`, `item.unblocked` | a flag with a reason (D-V04-4); set by a person, or by the host when a dependency a person set is not `done` | Desktop; or the host (kind O, following a dependency a person set) | D (a person) or O (the dependency) | the flag only; the status is unchanged (v3.0 5.5: a Việc may be blocked while its agent runs on something else) |
| A10 | `todo`, `doing`, `review` | `item.moved`, `decided_by = rule:<id>` | the rule's approval is valid and bound to what was approved (security rule 10); its cap not spent (rule 14); compare-and-set (G5); a status move never starts work, so G3 does not apply here (a start is L2, with its own G3); never to `done` (A6, G4) and never A7 or A8; **optional and later, not in V1** (D-V04-3) | Rule | D | the status the rule names |

A10's actor is the Rule; the host carries it out and is not the decider. In table A every D row has the Desktop or a Rule as its actor, except A6, where it is the Desktop or a paired phone (G4); A9 may also be O, caused by an unmet dependency a person set.

The event cells of table A are the `item.*` kinds. None is `task.*`, `execution.*`, `plan.*`, `wfrun.*`, `gate.*` or `agent.*` (AC5). An event of those families can be the **trigger** a rule reads (A10); it is never the event of the transition.

## 6. Agent availability

**Two things, by EM default (D-V04-5, not asked of the PM): declared for work assigned (C1), derived for work in progress (C2).** v3.0 6.4 lists thirteen lifecycle words and says "the system must distinguish Agent availability from Agent execution status". Plan decision D6 (a, decided 2026-12-10) keeps the full lifecycle. Nothing is built: **none yet** for every state of C1; C2 is partly readable today.

**C1: availability, declared (draft).** What a person decided about an agent definition (today's `Role`, glossary) or, later, an agent instance. States: `draft`, `configured`, `available`, `paused`, `terminated`. Initial `draft`. Terminal: `terminated`.

| Id | From | To | Event (draft) | Guard | Who | Kind |
| -- | ---- | -- | ------------- | ----- | --- | ---- |
| C1a | (none) | `draft` | `agent.created` | a name | Desktop | D |
| C1b | `draft` | `configured` | `agent.configured` | the fields V2 asks for are filled: instruction, runtime, a permission ceiling and a budget (deny by default, security rule 4: an absent ceiling is "nothing", so `configured` is refused without one) | Desktop | D |
| C1c | `configured`, `paused` | `available` | `agent.available` | a person; the host is able to start it (a runtime is there) | Desktop | D |
| C1d | `available` | `paused` | `agent.paused` | a person; or the kill switch of security rule 14 (none yet) | Desktop; kill switch | D |
| C1e | any but `terminated` | `terminated` | `agent.terminated` | no lần chạy of it going (the same refusal as a Việc, D-V04-6) | Desktop | D |

Pausing or terminating an agent never changes a lần chạy that is going; it only refuses new starts (the same rule as G0, read the other way).

**C2: activity, derived (draft).** Never written by hand: the host computes it from the newest lần chạy and the Lượt giao that names the agent. It is the v3.0 words of 6.4 that are about running.

| State | Reading today | Source in code |
| ----- | ------------- | -------------- |
| `idle` ("rảnh") | no Lượt giao names it, or none has a lần chạy open | none yet as a record |
| `assigned` | a Lượt giao names it and has no lần chạy open | none yet: no agent is named on a Lượt giao |
| `starting` | `observed = starting` | N1 |
| `running` | `observed = running` and `run_phase = running` | N2, N3 |
| `waiting` | `observed = running` and `run_phase = waiting` (a permission or a question) | N3; Claude's `waiting` in `AgentInfo` (`src/types.ts:170`) |
| `delegating` | none yet (V9, Giao lại) | none yet |
| `completed` | newest lần chạy `exited`, `outcome = succeeded` | N4 |
| `failed` | newest lần chạy `exited` with outcome `failed` or `limit_reached`, or `lost` | N4, N5 |
| `cancelled` | newest lần chạy `exited`, `outcome = cancelled` | N4 |

C2 has no "who": every change in it is the host following N-transitions (kind O). The v3.0 word `Paused` is in C1, not C2; `Terminated` is in C1.

## 7. What the security baseline fixes

### 7.1 Actor classes (the "who" column)

**Desktop**: a connection that proved a key the host accepts (`Role::Desktop`, `roles.rs:119`). **Phone**: a paired phone: the paired device's own token and the PIN, through the phone page's `POST /v1/decide` (`phone_web.rs:722`; the full path is in 2.3 and guard G4). It is not Discord: the chat only rejects and stops. **Rule**: an approval a person gave earlier, standing or for one thing, that the host carries out, bound to a hash of what was approved: a monitor rule, a column handler, a policy, an approved Plan, an approved workflow run or proposal. **Kill switch**: the stop-all of security rule 14, reachable without the Desktop (none yet); it may only stop, never start. **Host**: the host process following a fact (orchestrator, engine, reconcile, `sync_task`): it is the actor of kind O rows only. **Adapter**: a runtime's adapter reporting. **Hook**: the hook of one run (`Role::Hook`). **Proposer**: an agent, a bot message, an API token, a webhook, an extension, a remote host, a monitor, and, by the target of plan D3, a chat such as Discord: it files a proposal or asks to stop, it never decides what starts work. Plan D3 is labelled decided and its row (`product-goal-v3-plan.md:84`) holds the recommendation (b) with no dated decision text. This spec follows (b) as the code is built after H3 (the chat only rejects and stops; approval by PIN on the phone page or in the app); the ticket records that D3's dated text is missing.

### 7.2 The rules of `product-goal-v3-security.md` D1 that constrain a state or a guard

| Rule | What it fixes here | Where |
| ---- | ------------------ | ----- |
| 1 Human factor | Nothing that starts work takes effect without a decision by the Desktop or the PIN; the decision records the key or device. Today `decided_by` holds a client or source name, not a key (7.3); V0 states the guard | L1, L2, L3, P2, GT2, W1, W5; guard G1 (section 3) |
| 2 Propose, never decide | No proposer causes a D transition. A bot or an agent may propose a status change, a plan or a gate decision; a person decides | guard G1; A1, A3 to A7; C1 |
| 3 No self-approval | A run cannot decide its own gate or move its own Việc; a hook's only commands are `runtime.event` (`roles.rs:31`); the run is fenced from the host's files | N2, N3 (hook), GT2, table A |
| 4 Deny by default | An absent field means nothing: a Lượt giao with no grant runs as Phase 2 does today (a gap against the rule, recorded, not changed here); an agent without a ceiling is not `configured` | L2, C1b |
| 5 Narrow down the tree | A step's Lượt giao runs under its parent's grant and cannot widen it (`task.rs:277-281`); a child Việc or a delegation (V9) may not widen it either | L2; the Giao lại machine is V9, none yet |
| 9 Every sensitive action audited | Every D transition is an audit record that outlives the event log (plan D11: decisions one year); O transitions are event-log only | the Kind column |
| 10 Standing approvals | A rule that moves a Việc or starts work is void when what was approved changes, and is listed and revocable | A10; section 3, G0 (2) |
| 12 Fixed never-autonomous list | A rule never decides force-push, push to a protected branch, deployment, publishing, deleting a remote branch, a policy change, an extension install, or reading the secret store: no Việc status, gate or Plan transition stands for them. A push gate on a CI path is approved at the Desktop only (`PushGate.ci`) | GT2, A10 |
| 14 Limits always exist | Every lần chạy has a cap on turns, cost and time, and ends with outcome `limit_reached` (N4); a kill switch that stops all work with the app closed is a transition from every non-terminal lần chạy and gate: none yet | N4, N6, C1d |

Rules 6, 7, 8, 11, 13 and 15 do not constrain a state or a guard; rule 7 constrains one field: text from a ticket, a pull request or a chat is never read as an event of these tables. Security D2, row P1: "after restart no run continues without its recorded grant, and a run whose gate was pending is still blocked": it fixes section 8.

### 7.3 Gaps between today's code and these rules (listed, not closed in V0)

- **Discord: no gap (the earlier entry was stale).** After H3 and H5 the chat only rejects by code, lists and stops; it cannot approve a gate, a Plan, a run, a proposal or a Việc (2.3, `phone_ops.rs:713-714`). Gate and Plan decisions by command need the proven Desktop (`roles.rs`); a **paired phone** with its PIN also decides gates and proposals through the phone page, which is how the code is built, not a gap, and the Việc's path under G4 reuses it. Plans are decided by the Desktop only.
- Rule 1, rule 10: `extension:<id>` starts a Task or a run under `actions` the user approved at install; whether that approval is bound to a hash of the manifest and void when it changes (rule 10) was not checked.
- Rule 1: `decided_by` holds a client or source name, not a key or a device (not checked whether the key is recorded elsewhere).
- Rule 4: a Lượt giao with no grant runs as Phase 2 does (`task.rs:142-143`, "A Task without one runs as in Phase 2").
- Rule 9: no audit record apart from the event log exists; the log is deleted after 30 days or 200 MB (discovery 4.2, row Audit Record). Plan D11 decides a year for decisions; it is built in V0-2 and the H track, not here.
- Rule 14: no kill switch reachable without the Desktop.
- `execution_update` has no guard on the current state of a lần chạy (2.2): guard G2 rests on its callers.

### 7.3b Constraints recorded (accepted earlier, not closed here)

- A phone decision over the home network travels over plain HTTP (accepted earlier; `phone_web_cannot_decide` refuses the home port unless the user allowed that address). A close from a phone on that path has the same exposure as a gate approval.
- A host that cannot fence a run lets that run write `host.db` directly. On such a host no check in `item_close_by`, G5 or G6 stops a run from writing a status: those checks add nothing there. The Việc's status is then only as safe as the fence (security rule 3, plan D1).

### 7.4 Risk flagged for the security review: a paired phone closes a Việc

The PM chose that a paired phone, besides the proven Desktop, may move a Việc to Xong (D-V04-2), against the analyst's recommendation (Desktop only). For `security-reviewer` before V1 builds it:

- A second authority. A paired phone becomes a second way, apart from the proven Desktop key, to change the status of a Việc. It carries a weaker proof than the Desktop's key: a device token (stored on the host as a hash) plus a PIN that is checked on the host with a counter that locks (`PIN_WRONG_MAX`), a home-network refusal unless allowed, and a Tailscale path. A stolen unlocked phone and a guessed or shoulder-surfed PIN close Việc.
- What it does not grant. A Việc is not a gate and not a push: closing one starts no run, widens no permission, approves no plan and pushes nothing. The harm is a wrong "done" that a person, or a later rule that reads done, trusts. Anything that treats `done` as an approval (V4, V9: a rule that starts work "when a Việc is done", a quality gate, an auto-merge) must **not** read a `phone:<name>` close as an approval without the Desktop; this spec states that, V4 and V9 decide how.
- Who may not. The Discord bot (it only rejects, lists and stops), any lần chạy or other execution, a hook, an adapter, an extension, an API token, a webhook, a remote host and any Rule never close a Việc (G4). A refusal test per caller asserts it in the function, not in a role (AC19), because the phone page, extensions, monitors and the engine do not pass through `roles.rs`.
- The record. A close is a decision (kind D): the status row stores the device id (not the name, which is not unique) or the Desktop key's fingerprint, in the same transaction as the status (G5), so rule 9's audit keeps who closed it even if the log fails to write. Rule 1 asks for "a human-held factor of equal strength"; whether PIN plus device token is of equal strength to the Desktop key is the reviewer's call.
- Reading a close later. Before any V4 or V9 rule, workflow or quality gate acts on Xong, it reads the stored status row and requires `decided_by = desktop` for it to count as approval of anything; a `phone:` close does not. It never reads the event log or ticket text for this (AC23).
- Replay. Xong can be reopened (A8), so without a compare-and-set a captured or stale phone request becomes valid again after a reopen. G5 closes that: the request carries the status and revision it saw.
- Two points settled by an EM default (D-V04-9, section 11): the PIN is required for a close (the same proof as a gate, the only proof the page has), and a close is allowed straight from `doing` as well as from `review` (A6).

## 8. What a host start does to each state

The host starts with no phiên terminal and no adapter run of the last host (`reconcile`, `tasks.rs:949-983`; `reconcile_plans`, `orchestrator.rs:461-466`; `reconcile_runs`, `engine.rs:462-467`). It never approves, never starts, and never moves a lần chạy back to `running`. A host that is going down leaves Plans and runs as they are; the next host settles them (`orchestrator.rs:208`; `engine.rs:472-474`).

| State | At host start | Place |
| ----- | ------------- | ----- |
| lần chạy `starting`, `running` | N5: `lost`, `ended_at` set; `outcome` stays empty; `desired` is as it was, also `stopped`. This is what a **crash** leaves (the host died, was killed, or lost power) or a lần chạy that did not stop in time. After a **normal stop** the host first asks every runtime run to cancel and waits up to 11 s (`cancel_runs`, `server.rs:137-142`; `cancel_all_runs`, `tasks.rs:902-912`), so those lần chạy are already `exited` with outcome `cancelled`; whether the lần chạy of a terminal ends as `exited` or stays open at a normal stop was not read | `tasks.rs:951-954` |
| lần chạy `exited`, `lost` | unchanged | `store.rs:796` (only open ones are read) |
| Lượt giao `running` | L5: `failed` (a `lost` newest lần chạy gives `failed`, and so does `exited` with outcome `cancelled`); a `running` Lượt giao with no open lần chạy (a crash between two writes) is brought in line the same way | `tasks.rs:955-965` |
| Lượt giao `new`, `succeeded`, `failed`, `cancelled` | unchanged | |
| Plan `proposed` | unchanged: it waits for the Desktop | `store.rs:1822-1827` reads `approved`, `running` only |
| Plan `approved`, `running` | `running` steps become `failed` and the others `skipped`, note "the host restarted"; the Plan becomes `failed` | `orchestrator.rs:218-225` |
| Plan `done`, `failed`, `cancelled` | unchanged | |
| Workflow run `running` | `running` steps and stages become `failed`, `pending` ones `skipped`, note "the host restarted"; the run becomes `failed`; its pending stage gates are rejected by `host` | `engine.rs:824-838`, `store.rs:1341` |
| Workflow run `failed`, `cancelled` | unchanged; resumable by W5, Desktop, where the run kept how it ran | |
| Workflow run `done` | unchanged | |
| Step and stage `pending`, `running` of a Plan or workflow run that was open | `running` become `failed`, `pending` become `skipped`, note "the host restarted" (rows of Plan and workflow run above); for a manual stage the same | `orchestrator.rs:220-224`, `engine.rs:827-836` |
| Step and stage `succeeded`, `failed`, `skipped`, `cancelled`, `defects_left` | unchanged | |
| Lần chạy `starting` or `running` whose row `run_ended` cannot read (the database failed at the moment it ended) | **not changed by `run_ended`:** it is left `running` (the write at `tasks.rs:894` is ignored, `:861-866`) until the next host start, which then makes it `lost` (N5) | `tasks.rs:861-866`, `:894`, `:951-954` |
| Gate `pending` (`before_run`, `after_result`) | unchanged: still blocks, nothing is approved | security D2 P1 |
| Gate `pending` (a stage gate) of a run that was `running` | rejected by `host` (the run is failed) | GT4 |
| Gate `rejected` | unchanged (a stage gate rejected by `host` is deleted only if the Desktop resumes the run, RE7) | `store.rs:1274` |
| Gate `approved` (not a push gate: `before_run`, `after_result`, a stage gate) | unchanged | |
| Gate `approved` (a push gate with `pushing`) | `pushing` is cleared and an error text says the host stopped; the state stays `approved`; the Desktop may retry | `store.rs:1321-1338` |
| phiên terminal | none survives; no table | `tasks.rs:949` comment |
| Việc (draft) | **no status changes.** A `lost` lần chạy is an execution change and G0 holds: the Việc keeps its status; its mark "cần bạn" reads the `failed` Lượt giao | G0 |
| Agent availability C1 | unchanged | |
| Agent activity C2 | recomputed from the new lần chạy states: `running`, `waiting`, `starting` become `failed` (the lần chạy is `lost`) | C2 |

## 9. Stories

- As the owner, I read one table of states, events and guards for my Việc, so that I decide the words before V1 builds them.
- As the architect and the engineers of V1 and V2, I build the Việc and the agent from tables that say who may cause each change, so that no builder reads the rule from the code.
- As a reviewer of security, I find, for each decision that starts work, the actor and the baseline rule, so that I check one document.
- As the owner, I know that a failed lần chạy never changes my Việc by itself.

## 10. Acceptance criteria

Checks are a review of the document (the EM, with the advisor) unless a script is named. Each AC has one check. "The document" is the section of the Architecture Proposal that V0-5 builds from this spec; until then, this file.

**What binds V0 and what binds V1.** V0 changes no code, so a host function, a refusal test or a transaction cannot exist yet. For AC16 and AC19 to AC23, IKE-281 is accepted when **the document says it** (the guard, the list of tests, the reading rule). The tests and the function themselves are **V1 obligations**, outside this ticket: V1's ticket (the Việc and one board) takes G4, G5, G6 and the test lists of AC19 to AC22 as its acceptance, and V4 and V9 take AC23. The EM copies these lines into V1's ticket when it is opened.

On 2026-12-11 the EM ran the checks of AC1 (12 `text_enum!` enums, 46 variants, every one found by a script inside its own enum's row of section 4.1), AC8 (the eleven commands are in `roles.rs`), AC11b (`PROTO` is 1) and AC12 (no bare "phiên"); `npm run check` passes. The rest is by review.

- AC1 (inventory): section 4.1 has one row for each of the twelve `text_enum!` enums of `task.rs`, each with every variant of the enum (46 variants in all), plus `Desired`, `Observed` and `HostState` of `msg.rs` and `RunState` and `Outcome` of `host/runtime/mod.rs`, each with its file and line, and each variant is named in a "covers" cell. It says that `workflow.rs` defines no state enum (`grep -c "text_enum!(" src-tauri/src/host_proto/task.rs` prints 12; the macro definition at `:8` is `macro_rules!` and is not counted). Check: review of the table against the variants in `task.rs`: every variant word is in a row. Optional script: AC15.
- AC2 (every state has a place): each state of the execution family is in the inventory of 4.1 with its file and line; each state of table A and of C1 is marked "none yet"; each state of C2 says which lần chạy state it reads or "none yet". Check: review of 4.1, section 5 and section 6 for those three marks.
- AC3 (every transition is complete): every transition row has an id, a from-state, a to-state, an event, a guard, at least one actor class from 7.1 (two are joined by "or"), and a kind (D, O or R). Tables L, N and A have an Effect column. Tables P, S, W, GT and C1 have no Effect column: the state a row enters is all it does, and any other consequence is written in its Event or Guard cell (the ticket asks for "states, events and guards", which these meet). Section 4.4 has a Kind column. The "To" cell of a deletion says "(the run is deleted)". A cell with no guard says "none" and why. Check: review of every row of tables L, N, P, S, W, GT, A, C1 and re-entries; an empty cell is a failure.
- AC4 (terminal states): each machine names its terminal and resting states, and every exit from one is a row of section 4.4 with an event and an actor; nothing else leaves a terminal state. The step exits are named: S7 (RE2) and S9 (RE8) leave a step's `succeeded` or `failed`; and Xong and Đã hủy of a Việc are **reopenable** by A8 (RE6), so they are terminal only until a person reopens them. Check: review of section 4.4 against the "From" column of every table: no row with a terminal "From" is outside 4.4, except W6 and the prune, which delete a workflow run and do not change its state.
- AC5 (G0, first half): the rule is written as guard G0 in section 3. No row of table A has an event cell in the `task.*`, `execution.*`, `plan.*`, `wfrun.*`, `gate.*` or `agent.*` families, and no row of table A names a lần chạy, a Lượt giao, a Plan, a run or a gate as its actor. Check: read the Event and Who columns of table A against the Event columns of tables L, N, P, S, W, GT.
- AC6 (G0, second half): no row of tables L, N, P, S, W, GT, C2 has a Việc status as its effect. Check: read the Effect column of those tables.
- AC7 (worked example): the example of section 3 names, for a lần chạy that fails, each transition it passes (N4, L5), says that table A does not move, and lists the transitions that may follow (A4, A11, L3, A10), each present in the tables. Check: every id the example names is a row of the tables.
- AC8 (who, by the code): every command that section 4 names as causing a transition is `Need::Desktop` in `roles.rs:26-113`, or is read-only when the row says so; every D transition lists Desktop, Phone, Rule or the kill switch, and the only exception is `extension:<id>`, marked "(today)"; no D transition lists Discord, an agent, a hook or an adapter; the chat (Discord) appears only in kind R rows (L6, N6, W4) as a stop, and the document says in G1 that it may not approve or close. Check: `grep -nE "Command::(TaskCancel|ExecutionStart|ExecutionCancel|GateDecide|PlanDecide|PlanCancel|WfRunStart|WfRunCancel|WfRunResume|WfRunStageDone|WfRunDelete)\(" src-tauri/src/host/roles.rs` prints each of the eleven names, all in the `Need::Desktop` arm (`WfRunList` is `Need::Read` and is not in the pattern).
- AC9 (security baseline): section 7.2 cites each D1 rule that constrains a state or a guard by its number in `product-goal-v3-security.md:266-284`, with the transition ids it constrains, and says which rules do not. Check: review against those fifteen lines; a rule cited is a rule of that list.
- AC10 (host start): section 8 has a row for every state of every machine, and no row says a host start approves a gate, starts a lần chạy or moves a lần chạy to `running`. The Việc row says no status changes. Check: review against `tasks.rs:949-983`, `orchestrator.rs:206-232`, `engine.rs:824-838`.
- AC11 (no code change): the commit changes no file under `src-tauri/`, `src/`, `e2e/`, `e2e-real/` or `scripts/`, except the script of AC15 and its line in the `check` script of `package.json` if the EM builds it. Check: `git diff --stat` of the commit lists no other file under those folders.
- AC11b (wire unchanged): `PROTO` stays 1 and `store.rs` has no new step. Check: `grep -n "pub const PROTO" src-tauri/src/host_proto/msg.rs` prints `1`, and `git diff` of `src-tauri/src/host/store.rs` is empty.
- AC12 (the PM's words): the document uses Việc, Lượt giao, lần chạy, phiên terminal, phiên Claude, phiên nền, Role, Đội and Giao lại as the glossary spec section 8 fixes them, with no bare "phiên". Check, portable (macOS, Linux, Windows with Git Bash; no `grep -P`): `grep -inoE "phiên( [^tCn]|[,.;:)]|$)" docs/v0-4-state-machines-spec.md` prints no line outside section 10 (this AC quotes the pattern).
- AC12b (originality): no competitor name, label or wording. Check: the grep of AC14 of `docs/v0-1-glossary-spec.md` (its name list) on the document returns nothing.
- AC13 (the PM's answers): section 11 records D-V04-1 to D-V04-4 as the PM's, dated 2026-12-11, and D-V04-5 to D-V04-9 as EM or security defaults, and every table agrees with them. Check: `grep -n "pending Q"` on the document outside this AC returns nothing; table A has exactly the six states of D-V04-1; the A6 and A9 rows cite D-V04-2 and D-V04-4.
- AC16 (who closes a Việc): guard G4 names one host function that alone writes `done`, its two callers (the proven Desktop through a host command; the paired phone through the phone page's `POST /v1/decide` with the device token and the PIN), says that the check is in the function and not in `roles.rs`, and says that no proposal kind may target `done`; A6's Who cell agrees. Check: read G4, A6 and section 7.4 against `phone_web.rs:364-376`, `:394-461` and `roles.rs:26-113`; no other row of table A has the phone in its Who cell.
- AC19 (refusal per caller): the document lists, for `item_close_by`, one refusal test for each caller class: a Rule, an extension, the Discord bot, an API token, a Plan, a host-internal caller (the engine, the orchestrator, a monitor, `reconcile`), plus a `by` of `phone:<name>` (a name instead of a device id) and an empty `by`. Each test calls the function (or the path that reaches it) with that `by`, asserts a refusal, and asserts that the stored status is unchanged. Check: the list is in the document and has the eight cases; V1's tests are checked against it.
- AC20 (compare-and-set, replay): a close request carries the status and revision shown; the host writes the status in one write that holds only if both still match. The document lists tests: (a) a request made before a reopen (A8) is refused after it; (b) the same request replayed twice writes once; (c) a request with a status that is not the stored one writes nothing. Check: the three tests are listed; the status write is one statement or one transaction (V1 review).
- AC21 (where the refusals are enforced): the refusal of a move to Xong or Đã hủy while a lần chạy is going is made by the host under the start lock (G6), not by the UI. L2 and L3 refuse to start a Lượt giao whose Việc is `backlog`, `done` or `cancelled`, and the link is refused in the same three statuses. The link from a Việc to its Lượt giao (G6) is defined. Check: read G6, L2 and L3; the tests listed: a close racing a start leaves either a closed Việc with no new lần chạy or a started lần chạy and a refused close; a start on a closed Việc is refused.
- AC22 (audit in the same write): the status row stores `decided_by` and the device id or the Desktop key fingerprint in the same transaction as the status, and the status is never rebuilt from `item.*` events. Check: read G5; test listed: with the log made to fail, a close still leaves a status row with its decider.
- AC23 (reading a close): before any later rule, workflow, quality gate or release (V4, V9) acts on Xong, it reads the stored status row and, for a `phone:` close, requires `decided_by = desktop` before it treats Xong as approval of anything (a `phone:` close is not that); it never reads the event log or ticket text for this. Check: the sentence is in section 7.4 and in V4's and V9's specs when they are written (the EM adds it to their checklists); until then, review of 7.4.
- AC17 (risk flagged): section 7.4 lists the paired-phone risk for the security review. Check: the EM hands section 7.4 to `security-reviewer` and the ticket records the answer.
- AC18 (current code): section 2.3 and 7.3 say that Discord cannot approve, that gate and Plan decisions by command need the proven Desktop, and that a paired phone decides gates and proposals but not Plans. The statement about Discord rests on `phone_ops.rs:713-714` ("the chat never approves"), read on 2026-12-11. Check: `grep -nE "Command::(GateDecide|PlanDecide)\(" src-tauri/src/host/roles.rs` prints both lines, in the `Need::Desktop` arm.
- AC14 (advisor): the advisor reviewed this spec and the tables, including my reading of 5.5 (section 2.4) and the findings of 2.3, before the tables are approved. Check: the review is recorded in the ticket (EM).
- AC15 (optional, the EM decides; cheap): `scripts/states.check.mjs`, about 30 lines in the manner of `scripts/glossary.check.mjs`, reads `host_proto/task.rs`, takes each `text_enum!` name and each quoted variant word, and checks that the inventory of section 4.1 holds the enum name and the word; it exits 1 and names the missing one. Cheap because `text_enum!` is regular (`task.rs:8-22`), unlike `pub enum` blocks. It catches a state added in the code and not in the document. Check: exit code 0 on the document as approved; exit 1 on a copy with one variant removed.

## 11. Decisions of the PM

**The PM, 2026-12-11:**

- **D-V04-1 (was Q1):** the Việc has six statuses: Chờ xếp, Chưa giao, Đang làm, Chờ duyệt, Xong, Đã hủy. "Mở lại" is a user action, not a status (A8).
- **D-V04-2 (was Q2):** a Việc is moved to Xong by the proven Desktop **and** by a paired phone. The PM chose the phone too, not the analyst's recommendation (Desktop only). Guard G4 says how; section 7.4 is the risk for the security review.
- **D-V04-3 (was Q3):** a failed lần chạy does not change the Việc status. It only shows the "cần bạn" mark. An automatic rule that moves a Việc on a failure is optional and later (A10).
- **D-V04-4 (was Q5):** "bị chặn" is a flag with a reason, not a status (A9).

**EM defaults for the two questions not asked of the PM (the PM did not decide these; they stand until the PM says otherwise):**

- **D-V04-5 (was Q4):** agent availability is two things: declared, for work assigned (C1), and derived, for work in progress (C2).
- **D-V04-6 (was Q6):** moving a Việc to Xong or Đã hủy while a lần chạy of it is going is refused: the user stops the Lượt giao first.
- **D-V04-7 (follows from D-V04-2, not asked):** only the move to Xong is open to the phone. Đã hủy and "Mở lại" are the Desktop's.
- **D-V04-8 (security default, not asked; it narrows D-V04-2 in effect):** a close from a paired phone is a Xong that the phone's owner decided, but it does not count as approval of anything else: a later rule, workflow or quality gate (V4, V9) treats Xong as approval only when `decided_by = desktop` (7.4, AC23). The PM may lift this when V4 is designed.
- **D-V04-9 (EM default, not asked):** a close from the phone needs the PIN (the same proof as a gate), and a Việc may be closed straight from `doing` as well as from `review`. The PM may tighten either.

## 12. Out of scope

- Any code, schema, wire name, event kind, UI string or column change. `PROTO` stays 1. The event names `item.*` and `agent.*` are drafts: V0-2 (the event envelope) and V1 fix the real ones.
- The Việc entity, its table, its board and the "cần bạn" mark (V1). The Agent Definition fields, Teams and the Agent Board (V2). The Giao lại machine (V9). Quality gates run by the system and "result verification" as a guard on `done` (V4): in V1 the guard on A6 is a person's.
- Fixing the comments that disagree with `roles.rs` (2.3), or `execution_update`'s missing state guard (2.2): findings for the EM.
- Monitor-rule states, the proposal queues (`api_requests`, `phone`, `notes`) and the Desktop's own `JobStatus` and board `Column` rules: they are named, not modelled. Host connection states are not part of these three machines.
- The words of the English UI; an Agent Instance record (glossary spec section 6, open).

## 13. Open questions

None open. The six questions below were asked in the first version of this spec; Q1, Q2, Q3 and Q5 are answered by the PM and Q4 and Q6 are EM defaults (section 11). They stay as asked, with the options, for the record.

1. **Q1. Người dùng thấy những trạng thái nào trên một Việc, và Xong/Đã hủy có "mở lại" được không?** (a) Sáu trạng thái cố định: Chờ xếp, Chưa giao, Đang làm, Chờ duyệt, Xong, Đã hủy; mỗi cột của repo ánh xạ vào một trong sáu; Xong và Đã hủy chỉ thoát bằng "Mở lại" của người dùng; đề xuất (dùng lại bốn chữ của board hiện có, thêm hai chữ mới). (b) Năm trạng thái, không có Chờ xếp (backlog chỉ là một cột). (c) Mỗi repo tự đặt danh sách, không có bộ cố định (guard cần biết trạng thái cuối, nên khó).
2. **Q2. Ai được chuyển một Việc sang Xong?** (a) Chỉ người dùng ở Desktop đã chứng minh khóa; quy tắc tự động không được; đề xuất cho V1. (b) Người dùng, hoặc quy tắc đã duyệt khi kiểm tra do hệ thống chạy đã đạt (cần V4, nên để sau). (c) Cả điện thoại có PIN. **PM chọn: Desktop đã chứng minh khóa và điện thoại đã ghép (có PIN), không theo đề xuất (a).**
3. **Q3. Một lần chạy hỏng có tự mở lại hoặc đổi trạng thái Việc không?** (a) Không: chỉ hiện dấu "cần bạn" và trạng thái của Lượt giao mới nhất; người dùng tự quyết; đề xuất. (b) Có một quy tắc người dùng tự bật cho từng cột hoặc từng Việc ("lần chạy hỏng thì chuyển sang Chờ duyệt"), có trần số lần mỗi giờ; mặc định tắt. (c) Luôn tự chuyển (trái với guard G0, không nên).
4. **Q4. "Agent sẵn sàng" lấy từ đâu?** (a) Chỉ suy ra từ phiên terminal và lần chạy (host nhìn thấy gì). (b) Chỉ do người dùng khai báo (Sẵn sàng, Tạm dừng...). (c) Hai thứ tách riêng: khai báo cho "có được giao việc không" (C1), suy ra cho "đang làm gì" (C2); đề xuất, vì v3.0 mục 6.4 đòi tách availability khỏi execution status.
5. **Q5. "Bị chặn" (blocked) là trạng thái hay cờ?** (a) Cờ kèm lý do, đặt tay hoặc tự bật khi một Việc mà nó phụ thuộc chưa Xong; Việc vẫn ở Đang làm; đề xuất, khớp ví dụ 5.5 "Việc BLOCKED trong khi agent đang chạy việc khác". (b) Một trạng thái riêng trong bộ trạng thái.
6. **Q6. Chuyển Việc sang Xong hoặc Đã hủy khi một lần chạy của nó đang chạy thì sao?** (a) Từ chối, nói rõ "dừng Lượt giao trước"; người dùng làm hai việc, mỗi việc một sự kiện; đề xuất. (b) Hỏi một lần rồi dừng lần chạy cùng lúc (một thao tác của người, hai chuyển trạng thái ghi riêng). (c) Chỉ đổi trạng thái, lần chạy cứ chạy tiếp (dễ mồ côi lần chạy, không nên).
