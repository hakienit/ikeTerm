# V2: Agent Definitions and Teams, split into steps, and the full spec of step V2-1 (IKE-288)

Spec of 2026-12-15, written after the PM said (2026-12-15) "postpone phone and Discord, focus on the main features of goal 3.0": V2 is the next build phase after V1; phone, Discord and V7 are out. Phase V2 of `docs/product-goal-v3-plan.md` (section 2.1, the last two gap rows; section 2.2, the V2 row "Waits for V1, D6"). It is cut the way `docs/v1-work-item-spec.md` cut V1 (read for its structure only). It builds on V1 as built (`docs/v1-work-item-spec.md` and the step specs V1-2 to V1-8; the Việc, its assignee text, the audit record, the kill switch and the column rules), on `docs/v3-architecture-proposal.md` (T2, T3, T5, the section "Repo workflows and departments", approved by the owner on 2026-12-11), `docs/v0-1-glossary-spec.md` (Role, Đội, Giao lại) and `docs/v0-4-state-machines-spec.md` section 6 (availability C1, activity C2).

**Decided by the PM, 2026-12-15, after this spec was first written (section 5.1):** Q1 = (a), the nine steps as written, one phase; Q2 = (b), all items of the goal's agent definition as data now, against the analyst's recommendation; Q3 = (a), every change of ceiling, budget or runtime puts an available agent back to Tạm dừng; Q4 = (a), Chấm dứt is permanent; Q5 = (a), the reading of D6 in section 6.1. The sections they shape are 3.1 (sizes), 4.2, 4.5 (AC4, AC7, AC8, AC11, AC12, AC12a, AC22, AC30 to AC34), 4.6 to 4.8 and 6.1.

**Decided and not asked again.**
- **Plan D6 (a), decided 2026-12-10, against the recommendation:** departments, leads, full lifecycle. The rule of 2026-11-25 "the Agents view follows each repo's own workflow" no longer holds as written. The architecture proposal already says how a department and a repo workflow relate (D-V05-3, "Repo workflows and departments"); section 6 below restates it and says what V2 builds of it.
- **From the approved proposal:** the definition's new fields live in a record of their own keyed by the Role id, and the Role JSON keeps its shape (T2); a Role with no record runs exactly as today and cannot be given a Việc; the agent instance is derived, with no table (D-V05-1); a department is an entity one level above Đội (T3); a lead only proposes; a repo workflow is started by a person only (T3, R7, EM default O8 a); a department is not itself an assignee.
- **From the glossary (D-V01-4, D-V01-6):** the UI word for the definition is **Role**, the team is **Đội**, documents say "agent definition".
- **From the plan:** D1 (a host that cannot fence a run starts nothing by itself unless the owner allows it), D2 (a run reaches the project and toolchains only), D5 (a thin Việc), D8 (the runtime contract is cleaned, Claude only), D9 (no Giao lại during a run until after V2, and then only through the host), D11 (decisions are kept one year in the audit record).
- **From the PM's request:** every start records `decided_by`; the ceiling of a definition can only narrow a grant (definition ceiling, then the Grant, then the run's own settings; widening is refused); a change to a definition writes events and voids the rules that used it; a definition never holds a secret; the kill switch of V1-7 stops everything; UI Vietnamese; macOS, Windows and Linux; the host owns the data and the Desktop is a client (a cap in `hello`, `PROTO` stays 1, like V1).

**Not checked** (said once here, repeated where it matters):
- **The ticket.** No shell was available, so IKE-288 was not read through `node scripts/linear.mjs show IKE-288`. The ticket table below is built from the request that started this spec, plan section 2.1 and discovery lines 849 to 857. The EM checks each row against the ticket.
- `src/components/AgentsBoard.tsx` (the Agents view today), `src/components/settings/FrameworkPanel.tsx`, `FrameworkSection.tsx`, `RoleBindings.tsx`, `RoleSkills.tsx`, `WorkflowCanvas.tsx` (not opened: the facts about the Desktop's Role editor and the Agents view are from `src/lib/framework.ts`, the discovery report and the architecture proposal).
- Added 2026-12-15: `docs/product-goal-v3.0.md:431-453` (the list of 19 items) was read; the caps of `validate_role` (`host/workflow.rs:51`) and of the column rule's body were not; how the step prompt uses a Role's inputs, outputs and done rule was not re-checked.
- `src-tauri/src/host/plan.rs` beyond its header and `proposal_prompt` (what the Plan proposer is told and which agent proposes: section 6 assumes the architect finds that a Role can be named as the proposer).
- `src-tauri/src/host/store.rs` migrations 1 to 32 (only the floor comment at `:24-43` and the grep lines for steps 28 to 32). **Step 32 is the newest one found**; the next free step number is therefore 33 if nothing landed since. The engineer reads it first.
- `scripts/release-steps.check.mjs` (exists; its content was not read; AC28 extends it).
- `docs/v1-work-item-spec.md` lines 309 to 622 (its design section), and the bodies of the specs V1-2 to V1-7 (only their names are used). `docs/v1-8-column-rules-spec.md` sections 3.1 and 3.2 were read.
- `docs/product-goal-v3-security.md` outside the control rows for 6.2, 7.3, 14.3 and the phase rows P0 to P3 (lines 213 to 227 and 292 to 295).
- Nothing was run.

**Ticket IKE-288 to this spec.** The EM checks each row.

| Ticket text (from the request, plan 2.1, discovery V2 steps 1 to 7) | Spec | Reading to confirm |
| ------------------------------------------------------------------- | ---- | ------------------ |
| "Role becomes a versioned Agent Definition with a permission ceiling and a budget" | V2-1, V2-2, V2-6 | the new fields are in a record next to the Role, not inside it (T2); all items of goal 3.0 6.2 as data, six stored-only (Q2 = b, 4.2) |
| "Teams" (name, lead, members; "a department is a label" in discovery) | V2-3, V2-7; section 6 | discovery said label; the approved proposal made the department an entity; Q5 confirms |
| "assignee = person, agent, team or workflow" | V2-5, V2-7, V2-8 | the assignee only names a target; it starts nothing (section 6, default D3) |
| "Assigning an agent starts nothing while the item is in backlog; leaving backlog asks once" | already true in the host for every start (V1 D-V1-2); V2-8 adds the one question in the Desktop | the host refusal exists since V1-1 |
| "an Agent Board: who is doing what, grouped by team, what each runs now and its last result" | V2-8 | figures from `eval.stats` are read, not computed again |
| "Compose check: definition ceiling and Grant and run settings; refuse on widening" | V2-2 | |
| "executions.agent_id, agent_version" | V2-2 | a lần chạy names its definition and version; no instance table |
| "definition changes are events and void rules that used them" | V2-1 (events, the hash), V2-3, V2-4 (what joins the hash) | |
| "QA once" | V2-9 | |

## 1. Goal, today, and what V2 changes

**Goal.** The owner describes each agent once, as a Role that carries its limits: the most it may be allowed, the most it may spend, the runtime it uses. The host checks those limits on every run of that Role, and a limit can only narrow what the run's grant already gives, never widen it. The owner groups agents into Đội under departments, each with a lead, gives a Việc to an agent or an Đội, and sees on one board who is doing what. The plan's words: "Role becomes a versioned Agent Definition with a permission ceiling and a budget; Teams; assignee = person, agent, team or workflow; an Agent Board". Why now: V1 made the Việc and the board; its assignee is a free text of at most 80 characters, so a card cannot say which agent works on it, and no limit belongs to an agent, only to a run or a Task. V1's column rules start unattended runs; a limit owned by the agent, void-on-change, is the next control those starts need before V9 policies.

**Users.** The owner at the Desktop (defines, approves, assigns, reads the board); the engineers of V4, V6 and V9, who build on the definition, the Đội and the compose check; the security reviewer; an owner with an older Desktop on a newer host.

### 1.1 Today (every `file:line` below was read in this session unless it says otherwise)

- **A Role is the agent, and it has no limit of its own.** `Role` (`src-tauri/src/host_proto/workflow.rs:21-56`, `deny_unknown_fields`): id, name, summary, instruction, model, effort, MCP hints, inputs, outputs, done, keys, skills, builtin. A workflow step names a Role by id (`WorkflowStep.role`, `:58-66`). Roles are saved, listed and deleted by `role.save`, `role.list`, `role.delete` (`host/tasks/workflows.rs:24-53`; the arm of `host/server.rs:498-500`; Desktop only, `host/roles.rs:61-63`). `role.save` logs `role.saved` with the id only (`workflows.rs:33`); a Role cannot be deleted while a workflow uses it (`:47`); at most 64 Roles (`host/workflow.rs:7`). The Desktop's twin is `src/lib/framework.ts:12-35`; its forwarding is `src-tauri/src/pty_host.rs:779-787`. There is no version, runtime, ceiling, budget or availability on a Role (discovery 3.6 and 4.2).
- **A repo's own agent is bound to a Role on the Desktop only.** `Binding { repo, role, agent }` (`src/lib/framework.ts:58`, kept in the Desktop's framework file, `:62-74`); a run takes the binding as `RunSettings.agents` (`host_proto/workflow.rs:402-403`, a map from role to a repo agent name). Files a role names (a repo's `.claude/agents/*.md`, skills) are read as a step runs and are not in any approval hash (V1-8 spec 3.4, accepted limit).
- **A limit exists per run and per Task, not per agent.** `Grant` (`host_proto/task.rs:143-176`: runtimes, modes, model, permission modes, allowed tools, denied tools, limits, extra folders, gates) is set when a Task is made. `grant::validate` (`host/grant.rs:27`) and `grant::compose` (`:91`) bring a run under it. **`compose` reads an empty list as "no ceiling"**: with an empty `allow` it passes the run's own allowed tools through (`:148-158`), and it cuts the run's allowed tools to the Grant's instead of refusing the request (a mode or a model outside the Grant is refused, `:93-98`, `:145-147`, `:159-160`). `engine.rs:266-274` checks the steps of a run against the Grant at start. `RunSettings` (`workflow.rs:388`) and `WfRunStart` (`:457`) carry the run's own permissions, limits, model and runtime.
- **What a standing approval binds.** `rule_hash` (`host/tasks/monitors.rs:219`) and `content_of` (`:234`: the workflow and the roles it takes, as JSON, roles in id order), `rule_content` (`:243`), `rule_void` (`:252`). A column rule binds the same content (`host/tasks/column_rules.rs:109-118`, `approval_hash`). A run's snapshot of workflow and roles is written at start (`engine.rs:275`) and a column rule's start compares the roles to the approved content (`:229-235`). Nothing in the hash knows a definition record, because none exists.
- **The Việc's assignee is text.** At most 80 characters, no meaning to the host (`host/tasks/items.rs:276`; V1 spec 4.2 "an assignee (a person's name as text in V1; agents, Đội and workflow uses are V2)"). The host refuses every start for a Việc in Chờ xếp (V1 D-V1-2).
- **No Đội, no department, no Agent Board.** The only grouping is the set of roles one workflow uses (`host/workflow.rs:159`, `roles_used`). The Agents view follows each repo's own workflows (memory note of 2026-11-25, superseded in part on 2026-12-10; `AgentsBoard.tsx` not read). The workflow canvas labels its lead "your Claude tab" (`src/components/settings/WorkflowCanvas.tsx:134`, per discovery 3.6; not re-read).
- **Kill switch, fence, audit, floor (V1).** `refuse_stopped` (`host/tasks/switch.rs:297`) and `refuse_unattended` (`host/tasks.rs:554`) guard the starts nobody watches; the audit record is a table with a keyed chain (V1-2); the store floor is the `store_floor` table (`host/store.rs:24-33`), raised to 32 by the newest step found.
- **State machines on paper.** V0-4 section 6: availability C1 (draft, configured, available, paused, terminated; who: the Desktop) and activity C2 (derived from the newest lần chạy). Nothing of C1 is built.

### 1.2 What V2 changes

1. A definition record beside every Role that opts in, with a version the host raises, an availability (C1) a person decides, a ceiling and a budget (V2-1). Roles without a record behave exactly as today.
2. The host enforces the ceiling on every run of a Role whose definition is in force, composed as definition ceiling, then Grant, then the run's own settings, refusing widening; a run records the definition and version it ran under (V2-2).
3. Đội and departments exist on the host, with a lead and members (V2-3); a department's use of a workflow labels and routes runs and leaves a repo's own workflow exactly as it is (V2-4).
4. The assignee of a Việc can name a person, an agent, an Đội or a use of a workflow, and still starts nothing (V2-5).
5. The Desktop edits definitions, Đội and departments and shows an Agent Board (V2-6, V2-7, V2-8).
6. **No new way to start work.** V2 adds no rule, no trigger and no unattended start. Every start is still the owner's hand, a V1 column rule or a monitor rule, with the same refusals; a definition only makes those starts narrower.

## 2. Stories (phase)

- As the owner, I describe an agent once with what it may be allowed and how much it may spend, so that every run of it stays inside that, whoever starts it.
- As the owner, I can pause or retire an agent, so that nothing new starts for it, while a run already going is never cut.
- As the owner, I know that a definition can only narrow a run's grant, so that no start gets more power from an agent than the grant I gave.
- As the owner, I change a definition and every rule that used it asks me again, so that no rule runs on limits I did not approve.
- As the owner, I group agents into Đội under a department with a lead, so that I give a Việc to a group and see who works on what.
- As the owner, I keep using a repo's own workflow as it is, and I see which department it belongs to, so that departments do not replace what a repo already defines.
- As the owner, I give a Việc to an agent or an Đội and nothing starts while the Việc is in Chờ xếp, so that parked work stays parked.
- As the owner, I open one board and see, for each agent, what it runs now and its last result, so that I do not open each run.
- As a reviewer, I find who made an agent available, paused it or changed its limits in the audit record, so that I check one place.
- As the owner of an older Desktop, I notice nothing wrong when the host is newer, and an older Desktop's edit of a Role never removes a limit it cannot see.

## 3. The cut into steps

### 3.1 The steps

Size letters as in V1 (S one ticket, M 3 to 6, L one phase). Nine steps; each ends green on its own checks and can be released alone, except that **no release may hold V2-1 without V2-2** (a limit that is stored and not enforced would mislead; section 3.3). The list is the analyst's proposal; the architect confirms it with `task-split`; Q1 asks the PM to approve it.

| Step | Goal | Side | Depends on | Size |
| ---- | ---- | ---- | ---------- | ---- |
| **V2-1 (first)** | The definition record on the host: a record beside the Role, its version, availability C1, ceiling and budget as data, events and audit rows, the hash join and the void of rules, the store floor, one new cap. No Desktop caller, no enforcement. **Full spec in section 4.** | host only | V1 | M to L (top of the range: 19 fields, bounds, the secret shapes, the table tests of AC30 to AC34; if it does not fit one round the architect may cut it in two, the record, version, availability, hash and audit first, the six stored-only fields second, and release them together) |
| **V2-2** | Enforcement: a lần chạy names its definition and version; the compose check (definition ceiling, Grant, run settings; widening refused); only an available definition starts; pause and terminate refuse new starts and never touch a lần chạy that is going; the kill switch and fence refusals apply as for any start; the run's snapshot holds the definition. **Full spec in section 13.** | host only | V2-1 | M |
| **V2-3** | Đội and department records: name, lead, members, department, repos; events, audit rows, the lead is a proposer only. **Full spec in section 15.** | host only | V2-2 | S to M |
| **V2-4** | The workflow use: a department's use of an ikeTerm workflow or a repo's own workflow (label and routing; a repo workflow is never started by the host); the run records the use, department and Đội. **Full spec in section 17.** | host only | V2-3 | S to M (may merge with V2-3) |
| **V2-5** | The typed assignee of a Việc: person, agent, Đội or use; stored beside the old text so an older Desktop still reads it; starts nothing. **Full spec in section 19.** | host only | V2-3, V2-4 | S |
| **V2-6** | The Desktop edits definitions: the Role editor gains the definition (ceiling, budget, runtime, version, availability), shows what a change voids; shipped Roles are offered as drafts. **Full spec in section 21.** | Desktop only | V2-2 | M to L (the editor shows 19 fields in groups: limits that are enforced, Role text, and the "Chưa dùng" group) |
| **V2-7** | The Desktop edits Đội, departments and uses, and picks a typed assignee. **Full spec in section 23.** | Desktop only | V2-3, V2-4, V2-5, V2-6 | M |
| **V2-8** | The Agent Board and giving a Việc to an agent or an Đội from the board; the one question when a Việc with an agent leaves Chờ xếp; the reworded rule of 2026-11-25 in the Agents view | Desktop only | V2-7 | L (frontend) |
| **V2-9** | One QA round: skill `real-app-check`; the manual checks of every step | both | V2-1 to V2-8 | S |

The Tauri forwarding (the `pty_host.rs` and `lib.rs` layer, as V1-3 did for the Việc) is carried by the host step that is the first allowed to have a Desktop caller: **V2-2 carries the forwarding of the definition commands of V2-1** (Gate A bars a Desktop caller before then, so V2-1 forwards nothing), and V2-3, V2-4 and V2-5 each carry their own. V2-6 to V2-8 touch `src/` only. That is a proposal for the architect.

### 3.2 What each step may and may not change, its controls and its tests

**V2-1.** Section 4.

**V2-2.** May change: the start paths that already compose a run with a Grant (`host/grant.rs`, `host/tasks/engine.rs`, `host/tasks/orchestrator.rs`), the Tauri forwarding of V2-1's definition commands (`pty_host.rs`, `lib.rs`), the run's snapshot and the lần chạy's two new fields (a definition id and version), a store step (nullable columns; it raises the floor only if the architect finds a stored input of a start). May not change: who may start work by hand; the Grant's meaning for a Role with no record or a record not in force; any `Task`, `Execution` or answer an older Desktop reads except by new optional fields it ignores. Controls: it reads the **enforced fields** of 4.2 and no stored-only field (AC34); **absent = nothing** for every field of an in-force ceiling (security rule 4; today's `compose` is not reused as it is, because it reads an empty list as "no ceiling"); a request above the ceiling is refused with the field named; the Grant stays the ceiling of a Role with no record; `bypassPermissions` is never allowed; an `interactive` or `terminal` run is refused while the definition limits permissions or tools (the host cannot limit them); a refused start writes no Task and no lần chạy; every start still records `decided_by`; pausing or terminating never changes a lần chạy that is going (G0 read the other way); the kill switch refuses the start first. Tests it owns: a property test that for random ceilings, Grants and requests no composed result exceeds any of the three; one refusal test per ceiling field; a Role with no record gives answers equal to today's; a run records the definition id and version; a paused and a terminated definition refuse a start and leave a going lần chạy alone.

**V2-3.** May change: a store step for two records (Đội, department), new commands under the new cap, events, audit rows, the Tauri forwarding. May not change: any workflow, Role or definition by a membership change except through the hash join below. Controls: only the proven Desktop creates, changes or deletes; a lead and a member are agent definition ids that exist; a **lead holds no power in V2: no command accepts a lead as the decider of anything**; a Đội or department change writes events and an audit row; the membership of an Đội joins the content hash of any standing approval that names that Đội (none names one in V2, so this is a contract for V9 policies, said here so the join is built once). Tests it owns: a scan that no decider path accepts a lead; a member that is not a definition is refused; deleting an Đội that a Việc's assignee names is refused or clears the assignee as Q (V2-5) decides.

**V2-4.** May change: a store step for the use, commands, events, the run record's three new fields (use, department, Đội), the Tauri forwarding. May not change: any repo's `.claude/` (ikeTerm never writes there); the rule that a repo's own workflow is started only by a person at the Desktop, in their own phiên Claude. Controls: a use of a repo workflow is a **label**: neither the host nor a rule nor a lead starts it; a use of an ikeTerm workflow names approved folder paths, never a repo id as a scope; who may start a use is a person, until V9. Tests it owns: a repo workflow's use can never be the target of a start command; a run made from a use records the use, department and Đội.

**V2-5.** May change: the Việc's assignee (an additive typed value stored beside the old text; the old text keeps being written for an older Desktop), the Việc commands that edit it, the validation that the target exists. May not change: any status, any start, `item.*` answers an older Desktop reads (the old text field stays). Controls: assigning is a field write by the Desktop and starts nothing in any status (V1 G6 and D-V1-2 stand); an assignee naming a definition that is not available is refused or marked as Q (V2-5) decides. Tests it owns: assign in Chờ xếp and in Chưa giao starts nothing; an older Desktop reads the text; a removed Đội leaves no dangling target.

**V2-6.** May change: `src/` (the Role editor, the "what changes void" notice, the shipped drafts) and `e2e/`; no file under `src-tauri/`. Controls: a Role's text renders as text; no secret field, and a notice under every free-text field not to paste a key or a password; the Desktop shows the effective limit the host will enforce, not its own copy, and groups the fields by the list the host sends (AC33): enforced limits in one group, the six stored-only fields in a separate collapsed group "Chưa dùng" that says they limit nothing, and never in the summary of what the agent may do; a change of the ceiling, budget or runtime shows beforehand that it puts an available agent back to Tạm dừng and voids the rules that use the Role; **no screen offers "Sẵn sàng" before V2-2 is merged** (section 3.3). Tests it owns: `npx tsc --noEmit`, the `.check.ts` of the new lib, one Playwright spec at a time.

**V2-7.** May change: `src/` (Đội, department and use screens, the assignee picker). Same controls as V2-6. A host without the cap shows the old Roles screen and the old assignee text field.

**V2-8.** May change: `src/` (the Agent Board, the give-to action, the question on leaving Chờ xếp, the Agents view wording). Controls: the board reads the host's derived activity (C2) and `eval.stats` and computes neither; giving a Việc is the Desktop's decision and uses the V1-5 path; the board shows an agent that is not available as not available.

**V2-9.** One real-app round (skill `real-app-check`): a rule voided by a definition change; the kill switch with the app closed over a run under a definition; an older host against the new store (the floor); an older Desktop against the new host (a Role edit does not wipe a ceiling); Windows and Linux for the checks marked manual. It has its own ticket.

### 3.3 Order and the safety gates

1. V2-1 then V2-2, one engineer on the Rust crate at a time (two engineers break each other's builds, V0-2 section 10.6). V2-3, V2-4, V2-5 follow in that order on the same crate.
2. V2-6 may start when V2-2 is merged and runs beside V2-4 and V2-5 (different files). V2-7 waits for V2-5. V2-8 waits for V2-7. V2-9 is last.
3. **Gate A (limit before screen).** No Desktop code calls a definition command before V2-2 is merged, and no release holds V2-1 without V2-2: otherwise the owner could see a ceiling that nothing enforces. This is the one line the EM copies into V2-6's ticket. The release check is extended the way V1-3's was (AC28).
4. **Gate B (void before edit).** The hash join and the void of V2-1 are merged before any Desktop can save a definition (V2-6). A saved definition that voids no rule is the failure this gate prevents.
5. **Gate C (no new start path).** V2-3 to V2-8 add no command that starts a run. A scan test in V2-3 and V2-8 keeps it so: the new modules contain no call of a start function.
6. If V2 grows past one phase: V2-1, V2-2 and V2-6 (definitions, enforced, editable) ship first; Đội, departments, uses, the typed assignee and the board (V2-3, V2-4, V2-5, V2-7, V2-8) follow. Q1 offers this cut.

## 4. Step V2-1 in full: the definition record on the host

### 4.1 Goal

An agent definition exists in the host's store, beside its Role: a version the host raises, an availability that only the proven Desktop changes, the ceiling and the budget the owner approved, every other field of the goal's agent definition kept as data (six of them read by nobody yet), a record of who decided each change, and the events and audit rows that say so. A change to a definition that is in force voids every approved rule whose workflow uses that Role. Nothing in the Desktop calls it, and no run reads it yet. Why first: it is a new record and new commands only, it needs no UI, and every later step (the compose check, Đội, the board) stands on its version, its availability and its hash. The PM's rule is "a change to a definition writes events and voids the rules (V1-8 column rules, monitor rules) that used it": the hash join belongs here, before any Desktop can edit.

### 4.2 Behaviour

**The record.** One record per Role, keyed by the Role's id, created for a Role that exists. It holds: the version; the availability (below); a runtime name; the **ceiling** (what a run of this Role may be allowed at most: the tools it may be allowed and the tools it is never allowed, the permission modes, the model and the run modes, in the shape of today's Grant but without a list of runtimes (the record's one runtime is the ceiling of runtimes; revised 2026-12-15 after the design, 12.12 point 2), without folders and without gates); the **budget** (turns, cost and time of a run, in the shape of `LimitsArg`); the six **stored-only fields** below; the decider of the last availability change (`desktop` with the fingerprint of the key that proved the connection, and the time); the times of creation and change. The Role's own fields (name, summary, instruction, model, effort, MCP hints, inputs, outputs, done, skills) stay in the Role. The record has no field for a credential, an environment value, a folder or a gate.

**The fields: all items of goal 3.0 section 6.2, as data now (PM Q2 = b, 2026-12-15, against the analyst's recommendation).** `docs/product-goal-v3.0.md:431-453` lists **19 items**; the discovery report and the plan call them "the 18 fields" (they count Identity and Name as one). All 19 are below. "Read in V2" has four values (revised 2026-12-15 after the design reviews (12.12/12.16, S9): the word is **bound**, not "enforced", because V2-1 enforces nothing and makes no claim about what a run can reach; a bound field is in the content hash from V2-1 and is enforced on a run from V2-2): **bound** (in the hash now; the host checks it on a run from V2-2); **today** (a Role field the host already uses as it does now; not re-checked here); **shown** (shown in the Desktop only); **none** (stored, versioned, and read by nobody in V2).

| # | Item of 6.2 | Where it lives | Read in V2 |
| - | ----------- | -------------- | ---------- |
| 1 | Identity | the Role's id, which is also the record's key | today (the key); shown |
| 2 | Name | the Role's name | shown |
| 3 | Description | the Role's summary | shown |
| 4 | Role | the definition **is** the Role; no field | none needed |
| 5 | Responsibilities | the Role's inputs, outputs and done rule | today (use in the step prompt not re-checked) |
| 6 | Instructions | the Role's instruction | today |
| 7 | System Prompt | the record: bounded text | **none** |
| 8 | Model Configuration | the Role's model and effort; and an optional model in the ceiling | today (Role); **bound** (ceiling model) |
| 9 | Runtime Configuration | the record: a runtime name | **bound** |
| 10 | Skills | the Role's skills | today |
| 11 | Rules | the record: a list of rule names (scope and name, as skills are; never a copy of a rule's text) | **none** |
| 12 | Tools | the record's ceiling: tools allowed, tools never allowed | **bound** |
| 13 | MCP Integrations | the Role's MCP hints (prefer, avoid) | today, as a **hint in the prompt, not a limit** |
| 14 | Memory Configuration | the record: bounded text | **none** |
| 15 | Permissions | the record's ceiling: permission modes, run modes (the runtime is row 9) | **bound** |
| 16 | Resource Budget | the record's budget: turns, cost, time | **bound** |
| 17 | Delegation Policy | the record: bounded text | **none** (Giao lại is V9; D9) |
| 18 | Output Contract | the record: bounded text | **none** |
| 19 | Evaluation Criteria | the record: bounded text | **none** |

The **stored-only fields** are rows 7, 11, 14, 17, 18, 19 (six). The **bound fields** (called "enforced fields" in the first version of this spec; revised 2026-12-15 after the design reviews (12.12/12.16, S9)) are the runtime, the ceiling (tools allowed, tools never allowed, permission modes, run modes, the optional model) and the budget (rows 8 in part, 9, 12, 15, 16): nine paths in all (12.12 point 2: no list of runtimes). Where this section and later sections say "enforced fields", read "bound fields". **V2-1 makes no promise about what a run can reach:** no text of V2-1 (an error, the guide, a field label) says that a tool list or a read-only permission mode keeps a run inside a project folder; the runs of the read-only level read outside their folder today (IKE-335, `HANDOFF.md:75`; the ticket itself was not read), and V2-2 and V2-6 promise nothing of that kind before IKE-335 is fixed. Of the 19, nine are Role fields that exist today, and ten are new in the record.

**Controls so that an unread field never misleads** (PM's rule: a field that is not enforced must never look like a limit):
- **One list, owned by the host.** The record's answer names each field with a flag `bound` (true for the nine bound paths: in the hash now, enforced on a run from V2-2; false for the six stored-only fields) (AC33; revised 2026-12-15 after the design reviews (12.12/12.16, S9): the word is "bound", never "enforced", while V2-1 alone is built). The Desktop groups and labels by that answer and keeps no list of its own.
- **Nobody reads a stored-only field in V2**: not the prompt builders, not the run engines, not the compose check, not the adapters; a scan test keeps it so (AC34). The host never sends one to a model.
- **The Desktop (V2-6) proposal:** stored-only fields sit in one separate group, collapsed, titled "Chưa dùng", with the line "Lưu sẵn cho bước sau. Host chưa đọc, chưa giới hạn gì." They never appear in the summary of what the agent may do, never on the board, never with the words "giới hạn", "chặn" or "cấm". The other proposal, hiding them, is dropped: the PM wants to enter the data now. V2-6 confirms the wording and the place (heading in section 5).
- **Bounds on every field** (revised 2026-12-15 after the design, 12.12 point 1: the architect's numbers, taken from the caps of a Role, replace the analyst's unverified ones): the system prompt at most 8192 bytes; memory configuration, delegation policy, output contract and evaluation criteria at most 2048 bytes each; no control character but newline and tab in any text; the rules list at most 16 entries, each a scope (`iketerm` or `global`) and a plain name of at most 100 bytes; each ceiling list (tools allowed, tools never allowed, permission modes) at most 32 plain words of at most 128 bytes, checked by `grant::validate`; the whole record at most 12 KiB (the caps add to more than that on purpose, as for a Role). The analyst's 64 KiB was dropped: 64 records would be 4 MiB against a 1 MiB frame.
- **One form for one meaning** (revised 2026-12-15, 12.12 and 12.5): the save sorts and removes duplicates from the modes, permission modes, tools allowed and tools never allowed (and the rules by scope, then name), so `[B, A]` and `[A, B]` are one value, one hash, and a reorder neither pauses nor voids.
- **One form for line ends** (revised 2026-12-15 after the design reviews (12.16, C9)): in every text field `\r\n` becomes `\n` before the text is checked, sized and hashed, so one text typed on Windows and on macOS is one value, one size and one hash. Every cap of this section is in **bytes** (not characters), and the error texts say bytes.
- **No secret** (revised 2026-12-15 after the design reviews (12.12 point 11, S5)). No field has a credential type. The host refuses a save when **any string of the record** (the five texts, the runtime, the ceiling's model, every tool and permission-mode word, every rule name; the word rule of a Grant lets `:`, `/` and `@` into the words, and V2-2 reads them) holds a URL with any user part, a token as a query value, or a private-key block (`-----BEGIN ... PRIVATE KEY-----`, a PGP private key block included); it cannot find every secret, and the Desktop says under each free-text field not to paste a key or a password (AC31). Known limit, stated to the owner.
- **The structure arrives with the phase that reads the field.** The six are plain text or a list of names, and the host interprets none of them. When a later phase first reads one, its spec (a) moves the field into the bound set, (b) adds it to the hash, which adds nothing while the field is empty (so no rule is voided at that upgrade for a definition that left it empty), and (c) puts every available definition whose value in that field is not empty back to paused, because the owner never approved the value in the meaning it now has. The same phase may need the owner to re-enter a value if its structure differs from plain text.

**What "in force" means** (revised 2026-12-15 after the design reviews (12.16, S4)). A record is **in force** when its stored state is not draft, that is available, paused or terminated; a draft (shown as draft or configured) is not. A record whose stored content cannot be read (a parse error) fails the whole read: the content of every rule that uses any Role of that workflow then reads as unknown, so each such rule shows void and starts nothing until the read works (fail closed). A Role with no record runs as today. **From V2-2 a Role whose record is a draft or configured does not start a run at all: only `available` starts** (PM Q8 = a, 2026-12-16; 13.3, AC41); a record not in force still binds nothing in the hash. V2-1 alone refuses no start (4.6). This is the only line between "as today" and "under a definition".

**Version.** An integer the host raises on every change of the record **and on every change of the Role itself** while a record exists (an older Desktop's `role.save` raises it too); the client never sets it. A client that changes the record names the version it saw; if it is not the stored one nothing is written and the answer says "the definition changed; look again" (the same rule as G5 of the Việc).

**Empty means nothing, and widening is defined.** In a ceiling, an empty or absent list (tools allowed, permission modes, run modes) allows **nothing** (security rule 4; this is not today's reading of a Grant, where an empty list is "no ceiling", `host_proto/task.rs:161`). The model is optional: when the ceiling names none, the Role's own model and effort stand. A change to the ceiling, the budget or the runtime is a **narrowing** only when (revised 2026-12-15 after the design, 12.12 point 3) tools allowed, permission modes and run modes of the new value are each contained in the old one, **tools never allowed of the new value contains the old one** (a longer never-allowed list is narrower), every limit is the same or smaller (a limit that was set and is now removed is not), the ceiling's model is the same or was none and is now one (a model removed or changed to another is not), and the runtime is the same; **every other change counts as a widening**, including swapping one tool for another and removing a limit. Under Q3 = a every one of these changes pauses an available definition; the line only decides the audit kind (a widening is an opening change, refused while the audit key is unusable on a host that has a key store).

**Availability (V0-4 C1).** Five states: draft, configured, available, paused, terminated.
- A new record is a draft. A draft whose required fields are filled (an instruction in the Role, a runtime, a ceiling with at least one permission mode, a budget with a time or a cost) is shown as configured; one with a field missing is shown as draft. **"Configured" is read from those fields, never stored** (revised 2026-12-15 after the design reviews (12.12 point 4)): there is no command that moves a draft to configured, and the answered state becomes configured inside the save that fills the last field.
- Only a person moves it on: configured or paused to available; available to paused; any state but terminated to terminated. The move command names only available, paused or terminated as targets, and carries the version the client saw. Becoming available is refused for a draft, when the host has no adapter for the runtime, and, on **every** move to available (from paused too, because a save on a paused record may have removed a field), when the ceiling has no permission mode or the budget has neither a time nor a cost.
- Terminated is final (PM Q4 = a, 2026-12-15). Terminating is refused while a step of a lần chạy quy trình whose Role is this one is **running** (AC10); pausing is never refused for that reason. A terminated record is a **tombstone** (revised 2026-12-15 after the design reviews (12.12 point 12, S3)): deleting its Role leaves the record, still in force, and a new Role that is given that id is refused, so the id cannot come back without the limits.
- Pausing or terminating changes no lần chạy that is going. Nothing in this step starts or stops anything.
- **Every change of the ceiling, the budget or the runtime puts an available definition back to paused (PM Q3 = a, 2026-12-15: stricter than the analyst's recommendation).** The host does it in the same write as the change, narrowing included. Paused is still in force (row C1d: the ceiling stays in the hash and in the checks, new starts are refused in V2-2) and only the owner's "available" ends it. A change of **any other field** (the Role's own text and model, and the six stored-only fields) changes neither the availability nor the hash; it raises the version, writes an event and an audit row. The only fields that change availability are therefore the runtime, the ceiling and the budget. An edit never moves a definition that has been available back to configured or draft: that would drop the ceiling until the owner clicked again, and a rule voided by the first availability would heal and run with no limit. This adds one row to C1, "the host moves an available definition to paused when its ceiling, budget or runtime is changed", with the Desktop key that made the change as decider; the EM copies it into V0-4 table C1 when next editing it.

**Who may decide.** Every command is for the proven Desktop only (Need::Desktop, in the table of `host/roles.rs`); reading a definition is Desktop only too, because it carries the owner's text. The decider of each change is the fingerprint of the accepted Desktop key that proved the connection (the one V1-1 built), never a name. A rule, an extension, a bot, an API token, a paired phone, a Plan and an empty decider are all refused.

**The hash join.** `content_of` (the content a standing approval binds: the workflow and the roles it takes) also takes, for each Role used whose record is **in force** (a tombstone included), the **bound fields** of the record: the runtime, the ceiling and the budget. It does **not** take the version number (so a change that is put back heals the void, as today), nor the availability (a pause is a brake, not a change of what the rule does; the start is refused by availability in V2-2), nor the six stored-only fields. **Why the smallest rule:** a field that no run reads cannot change what a rule does, so it must not void a standing approval; voiding on it would make the owner re-approve for nothing and would suggest the field matters. The alternative, binding every field, is dropped for that reason. The Role's own fields keep the effect they have today (the whole Role is already in the hash). A Role with no record or a record not in force adds nothing, so **the hash of a rule approved before this step is unchanged and the rule stays approved after the upgrade**. When a Role's record first comes into force, or its content changes while in force, every monitor rule and every column rule whose workflow uses that Role is void, with the reason that the workflow changed, and each needs the owner's approval again. One event is written when the void is first found (as `rule_void` does today). **The content is also compared when a rule starts a run** (revised 2026-12-15 after the design reviews (12.12 point 16, S1), AC36): a monitor rule's start compares the content it was approved on with the workflow and Roles the run is built from, as a column rule's start already does, so a change to a Role or a definition that lands while the start waits (up to 5 seconds, for the audit key) never reaches the run. This closes a window that exists today for a Role change; V2-1 fixes it because it edits the same line.

**Events and audit.** After a change, an event of the `agent_def.*` family (`agent_def.saved`, `agent_def.moved`, `agent_def.deleted`; revised 2026-12-15 after the design, 12.12 point 5) carries ids, the version, the new state and the **decider** (the key fingerprint, an id; revised 2026-12-15 after the design reviews (12.12 point 14, C1)) only: never the instruction, the ceiling's tool names or any text. Each availability change and each change of any field of the record writes an **audit row in the same transaction** that names the decider, the Role id, the version and a hash of the content. A change that opens power (becoming available, a widening of the ceiling or the budget, a new runtime) is refused while the audit key is unusable on a host that has a key store (the same rule as V1-2 for decisions that open); a change that closes (pause, terminate, a narrowing) and a change of a stored-only field (it opens nothing: nobody reads it) is never refused and writes an unchained row if the key is unusable. A host with no key store records unchained rows and refuses nothing (V1-2's rule).

**Deleting a Role** (revised 2026-12-15 after the design reviews (12.12 point 12, S3)). `role.delete` is refused while the Role's record is available or paused ("terminate it first"). For a draft or configured record, the delete removes the record with the Role. For a **terminated** record the delete removes the Role and **keeps the record** (a tombstone, still in force): any Role that later appears under that id, by `role.save`, an import or an extension, is governed by it, `agent_def.save` and `agent_def.move` refuse it, and `role.save` of a **new** Role with that id is refused with a message that names the reason (the id belonged to a terminated agent; pick another id). Every delete writes an audit row. This is consistent with PM Q4 = a: to use an agent again the owner makes a new Role, under another id.

**Roles from outside.** A Role or workflow that arrives by import (`workflow.import`) or by an extension never carries a definition record, and never becomes available by arriving: the owner configures it at the Desktop.

### 4.3 Old Desktop and new host, and the reverse

- A new cap in `hello` (`agent_defs`; revised 2026-12-15 after the design, 12.12 point 5) says the host has the commands. An older Desktop ignores it and never sends them. A newer Desktop on a host without the cap offers no definition action and shows no error (V2-6).
- **The Role keeps its shape.** No field is added to `Role`, `Workflow`, `WfRunStart`, `Grant` or any type an older Desktop reads; `role.list`, `role.save`, `role.delete` and every `workflow.*` answer are unchanged (`Role` is `deny_unknown_fields` and the Desktop's Rust reads `role.list` into it, `pty_host.rs:779-787`). The record is reached by the new commands only. An older Desktop's `role.save` can change a Role's text, which raises the version; it cannot remove or change a ceiling it does not know.
- No variant is added to an enum or an error code an older Desktop reads in an answer. `PROTO` stays 1.
- **The one change an older Desktop can see:** after V2-2, a start for a Role whose definition is paused or terminated is refused with an existing error code and a message in the app language. It cannot happen before an owner makes a definition available or pauses it.
- Store: one new numbered step; tables and nullable columns only; no shipped step is edited. **The step raises the store floor to its own number** (a record that holds a ceiling and feeds a hash is one an older host would ignore, and V1's rule says a step that holds a ceiling always raises the floor, V1 spec 4.2). A host of the release before refuses the store and runs terminals only. Back up `~/.iketerm-dev` before the first Dev app opens it.

### 4.4 Stories (V2-1)

- As the engineer of V2-2 and later, I have one place that stores a definition, its version and its availability and says who decided, so that the compose check, the Đội and the board build on it.
- As the owner, I am sure that only my Desktop can make an agent available, and that a stale request cannot overwrite a limit I set.
- As the owner, I am sure that changing what an agent may do makes every rule that used it ask me again, and that I never have to re-approve a rule only because ikeTerm was updated.
- As a reviewer, I find each availability change and each change of a limit in the audit record, with the key that decided it.
- As the owner of an older Desktop, I notice nothing, and my edit of a Role's text never removes a limit.
- As the owner, I enter every field of the goal's agent definition now, and I can tell which ones limit a run and which ones nothing reads yet, so that I never think a stored note is a limit.
- As the owner, I change a limit of an available agent and it stops taking new work until I make it available again, so that no widened limit is live before I look at it.

### 4.5 Acceptance criteria

Checks are Rust tests named by the engineer (`cargo test --manifest-path src-tauri/Cargo.toml --lib <name>`), one per criterion unless another check is named. A test uses a temporary data folder; none touches a keychain, a Claude item or the user's folders. Tests run on the three CI legs.

**The store floor**

- AC1 (revised 2026-12-15 after the design reviews (12.12 point 15)): one new numbered step, **the next free one at build time** (33 today; 34 if IKE-335 adds a step first; the criteria below say "the new step"), tables and nullable columns only; no shipped step changes. Check: `git diff` of `src-tauri/src/host/store.rs` removes no line inside `MIGRATIONS` before the new step; a test opens a store built by the code before this step, `PRAGMA user_version` rises by one and every earlier row is unchanged (the style of V1-1's AC1 test).
- AC2 (revised 2026-12-15 after the design reviews (12.12 point 15)): the new step records a floor equal to its own number, and a host that knows one step fewer refuses the store and is left alone. Check: a Rust test reading the `store_floor` row; the existing refusal test `a_database_of_a_newer_host_is_refused_and_left_alone` unedited; a real older host is **manual**, phase QA round (V2-9).

**The record, its version and its fields**

- AC3 (revised 2026-12-15 after the design reviews (12.12 point 6, 12.16 S6)): creating a definition is `agent_def.save` with version 0; there is no separate create or delete command (a record leaves only with its Role, AC13). For an existing Role it returns a record in draft, version 1, whose id is the Role's. A Role id that does not exist is refused with `NotFound`; a version 0 save for a Role that has a record is refused with `Exists`; a Role owned by an extension is refused; a Role deleted between the check and the insert leaves no row (the insert itself requires the Role); none writes. Check: Rust tests.
- AC4 (revised 2026-12-15 after the design reviews (12.12 points 1 and 13, 12.16 S7, C9)): validation of the bound fields. The ceiling and budget are checked with the size and word rules of a Grant (`grant::validate`), named so, not its reading of an empty list: lists of at most 32 plain words of at most 128 bytes, `bypassPermissions` never allowed, no zero or non-finite limit; the runtime is one the host has an adapter for; a field over its cap (in bytes; a text that fits only after `\r\n` becomes `\n` is accepted) and an empty runtime are refused with `InvalidArgs` and write nothing. **An unknown key** (including `token`, `secret`, `env`, `dirs`, `gates` and one inside the budget) **never reaches `InvalidArgs`**: the request fails to decode (the types refuse unknown keys), the connection is dropped, and nothing is written. Check: one Rust test per refusal; the unknown keys are tested at serde level in `host_proto/tests.rs`, one per key.
- AC30 (revised 2026-12-15 after the design reviews (12.12 point 1, 12.16 C9): the real numbers, in bytes, one form for line ends): the stored-only fields and the bounds. Every cap is in bytes and is measured after `\r\n` has become `\n`; a text that fits only after that change is accepted, and the stored text and its hash hold `\n`. The record holds the six stored-only fields (system prompt, rules, memory configuration, delegation policy, output contract, evaluation criteria) as bounded text or a list of names, and returns them as saved. A system prompt over 8192 bytes, any of memory configuration, delegation policy, output contract or evaluation criteria over 2048 bytes, a control character other than newline and tab in any text, a rules list over 16 entries, a rule whose scope is not `iketerm` or `global` or whose name is not a plain word of at most 100 bytes, and a record over 12 KiB (the numbers of D10) are refused with `InvalidArgs` and write nothing; an unknown key fails at decode as AC4 says. Check: one Rust test per bound and per field, including one for the `\r\n` case.
- AC31 (revised 2026-12-15 after the design reviews (12.12 point 11, 12.16 S5, C5): stricter and wider): no secret in a field. The type has no field of credential type (AC23). A save in which **any string of the record** (the five texts, the runtime, the ceiling's model, every tool word and permission-mode word, every rule name) holds a URL with **any** user part (`https://user@h/x`, `https://user:CANARY@h/x`), a token as a query value (`?access_token=CANARY`), or a private-key block (`-----BEGIN` ... `PRIVATE KEY-----`; a PEM block and a PGP private key block both count), is refused and writes nothing; the refusal names the field, never its text. The canary is in no table row, event, error message, log line or test output. Check: Rust test with a canary in each of the five texts and in the runtime, the model, one tool word, one never-allowed word and one rule name, each refused; then **no byte scan of `host.db`** (the file holds write-ahead pages; the pattern was removed in commit 66bd6f12): every table is dumped by SQL (`SELECT *` of `agent_defs`, `audit_log` and `wf_roles`) and scanned, with the event files, the log lines and every error text, for the canary.
- AC5: version. Each change of the record raises the version by one; an older client's `role.save` of a Role that has a record raises it by one and leaves the ceiling, the budget and the availability as they were; a Role with no record has no version and `role.save` writes none; a client cannot set the version. Check: Rust tests.
- AC6: compare-and-set. (a) A change that names an older version is refused with "the definition changed; look again" and writes nothing. (b) The same request sent twice writes once. (c) A change made between a client's read and its write by an older Desktop's `role.save` is refused to the newer client by the same rule. Check: three Rust tests.
- AC7: the record answers its version, the hash of the content the join binds (the bound fields only), and holds no text of the Role beyond what the Role itself holds. Check: Rust test.
- AC32: a stored-only field is stored, versioned and left out of the hash. For each of the six fields, a change (a) raises the version by one, (b) writes an `agent_def.*` event and an audit row, (c) leaves the content hash of a rule that uses the Role byte-equal, so no rule is void, and (d) leaves an available definition available. The same holds for a change of the Role's text. For each bound field (the runtime, a tool, a permission mode, a run mode, the ceiling's model, each of the three limits), a change does change the hash. A reorder of a list (`[A, B]` to `[B, A]`) is no change (AC18). (Revised 2026-12-15 after the design reviews (12.16, S9): "bound", not "enforced".) Check: a table-driven Rust test over the six fields and the enforced fields.
- AC33 (revised 2026-12-15 after the design reviews (12.12 point 2, 12.16 S9): no list of runtimes, the flag is `bound`): the record's answer lists every field with a flag `bound`, true for exactly these nine paths: the runtime, tools allowed, tools never allowed, permission modes, run modes, the ceiling's model, turns, cost, time (in the content hash now, enforced on a run from V2-2); and false for each of the six stored-only fields. The word "enforced" is not used in V2-1's answers, errors or guide text while V2-1 alone is built, and no text of V2-1 claims that a tool list or a read-only mode confines a run to a folder (4.2). A later phase that binds another field changes this list in the same step. Check: Rust test over the answer; a second test that the true flags and the JSON paths the hash binds are the same set.
- AC34: nobody reads a stored-only field in V2. No module that builds a prompt, a run request or a composed grant (`steprun.rs`, the engine, the orchestrator, `grant.rs`, the runtime adapters) reads the accessors of the six fields; no refusal of a start or a save depends on them. Check: a scan test over those files for the accessors (the style of V1's AC27).

**Availability (V0-4 C1)**

- AC8 (revised 2026-12-15 after the design reviews (12.12 point 4): configured is read; the move command names available, paused and terminated only, and a move to the state it is already in answers the record and writes nothing): the moves are exactly the rows of C1: new to draft (C1a, the `agent_def.save` of AC3); draft to configured (C1b), which is **not a command of its own**: the answered state is `configured` for a stored draft whose required fields are filled, and it becomes so inside the save that fills the last one (one version step, as any save); configured or paused to available (C1c, `agent_def.move`; every move to available, from paused too, checks again the fields `configured` needs); available to paused (C1d); any state but terminated to terminated (C1e); and the one row of AC12 (available to paused when the ceiling, the budget or the runtime is changed). No move leads from available or paused to configured or draft. Check: a table-driven test over every pair of the five states through the commands: each pair is allowed or refused as the table says, a refused pair writes nothing, and each allowed move raises the version by exactly one.
- AC9 (revised 2026-12-15 after the design reviews (12.12 point 4)): a draft cannot become available; a definition without a runtime the host can run cannot become available. A save of a ceiling with no permission mode, or of a budget with neither a time nor a cost, is accepted and **stays shown as draft** (configured is read, not stored, so nothing is "refused"), and `available` is refused for it; the same two checks run on **every** move to available, from paused too (a save on a paused record may have removed a permission mode, so a paused agent cannot be made available with an empty ceiling). A ceiling with an empty tool list is accepted and allows no tool (empty means nothing). Check: Rust tests, including a paused record whose last permission mode was saved away and is refused `available`.
- AC10 (revised 2026-12-15 after the design reviews (12.12 point 8)): terminating is refused with "stop the run first" while a **step** of a lần chạy quy trình whose Role is this one is **running** (a step row of the Role in the state `running`), and writes nothing; a later step of the Role that is still pending, and a fix-loop round run by the Role as fixer, do not block it (what the run does when it reaches them is V2-2's question; stated as a known gap in 12.13); pausing is allowed in the same case and changes nothing that is going. Check: Rust tests with a running step.
- AC11 (revised 2026-12-15 after the design reviews (12.12 points 9 and 12, 12.16 S3)): terminated is final (PM Q4 = a): no command moves a terminated record to another state, and `agent_def.save` refuses **every** save of it, the stored-only fields included, with `InvalidArgs`. `role.save` of its Role still works and raises the version. `role.delete` of its Role removes the Role and **keeps the record** (a tombstone, still in force: AC13). Check: Rust tests, one per kind of save, and one that the tombstone survives `role.delete`.
- AC12 (PM Q3 = a; revised 2026-12-15 after the design reviews (12.12 point 14, 12.16 C1): the events name the decider): every change of the ceiling, the budget or the runtime of an **available** definition moves it to **paused** in the same write, narrowing included (a narrowing, a widening, a swap of one tool for another, a removed limit, a changed runtime); the audit row **and the events `agent_def.saved` and `agent_def.moved`** name the Desktop key that made the change as decider (the key fingerprint, an id: it is a digest of a public key, not a secret). A change of any other field (the Role's text, model or effort; any of the six stored-only fields) leaves it available. The version rises by exactly one in each case (a change that also pauses raises it once). No edit moves a definition that has been available to configured or draft. A paused definition stays paused after a change; only the owner's "available" ends it. A save of a **reordered** list or of a value equal to the stored one answers the record and writes nothing (no version, no pause). Check: Rust tests, one per kind of change above and one per field that must not pause; one test per event (`agent_def.saved`, `agent_def.moved`) that its `decider` equals the fingerprint of the key that proved the connection, with two accepted keys.
- AC12a: an edit never takes a definition out of the hash. After any edit of a record that has been available (and after a pause), the content hash of a rule that uses the Role still includes the bound fields: a rule voided by the first availability does not heal until the bound content is put back exactly, and a widened ceiling never leaves the hash. A change of a stored-only field does not change the hash (AC32). Check: Rust test over a rule, a first availability, a widening, a narrowing, and the hash after each.
- AC13 (revised 2026-12-15 after the design reviews (12.12 point 12, 12.16 S3): the tombstone): `role.delete` is refused while the record is available or paused. For a draft or configured record it removes the record with the Role. For a **terminated** record it removes the Role and **keeps the record**, still in force: its limits stay in the content hash, `agent_def.save` and `agent_def.move` refuse it, `agent_def.list` answers it as terminated. A **new** Role whose id has a tombstone is refused by `role.save` (the message says the id belonged to a terminated agent and to pick another id); a Role brought back under that id by `workflow.import` or by an extension write is governed by the tombstone in the same way. Each delete writes one audit row. Check: Rust tests for each case, including the import and the extension write (a store-level test), and the audit row of each delete.

**Who decides**

- AC14 (revised 2026-12-15 after the design reviews (12.12 point 5): names): every new command (`agent_def.list`, `agent_def.save`, `agent_def.move`, under the cap `agent_defs`) has a line in the `need` match of `src-tauri/src/host/roles.rs`, all `Need::Desktop`; none is `Need::Read`; none is allowed to a hook. Check: the test that enumerates every `Command` (`roles.rs`) extended; `grep -nE "Command::AgentDef" src-tauri/src/host/roles.rs` lists each in the Desktop arm.
- AC15: only the proven Desktop changes a definition. A change whose decider is a rule, an extension, the chat bot, an API token, a Plan, a host-internal caller (the engine, a monitor, `reconcile`), a paired phone, or empty is refused and writes nothing. Check: one Rust test per decider.
- AC16: each availability change stores the decider (`desktop` and the fingerprint of the key that proved the connection) and the time in the same write as the state. With two accepted Desktop keys, a change proved with key B records B's fingerprint. With the event log made to fail, the record still holds them. Check: Rust tests over `desktops` and the connection (the one-function fingerprint of V1-1).

**The hash and the void**

- AC17 (revised 2026-12-15 after the design reviews (12.12 point 16, S1): the start compare is AC36): a monitor rule and a column rule, each approved and each using a workflow with a Role whose record becomes in force (a draft to available), are void after it, with the reason that the workflow changed; each starts nothing until approved again; one event names the first finding. Check: Rust tests for both kinds of rule.
- AC36 (new 2026-12-15 after the design reviews (12.12 point 16, 12.16 S1)): **a monitor rule's start compares the approved content.** The start of a run by a monitor rule is refused, with the reason that the rule's content changed and no run and no root Lượt giao made, when the workflow and Roles the run is built from do not hash (with the bound fields of any in-force definition) to the content the rule was approved on. The compare is made on the very values the run is built from, as a column rule's start does, so a change to a Role (`role.save`) or to a definition (a move to available, a change of a bound field) that lands **after** the rule's last void check and **before** the run is built (the wait for the audit key is up to 5 seconds) never reaches the run. With no change in that window the run starts as before. Starts that carry no approved content (by hand, a Plan, a reaction, the API) are unchanged. Check: Rust test in `monitors.rs` with a test hook placed in the wait: a `role.save` that changes the Role's instruction, and in a second test an `agent_def.move` to available, each run inside the window, make the start refused with nothing created; a third test, with nothing changed in the window, starts the run.
- AC18 (revised 2026-12-15 after the design (12.12, 12.5): one form): a change of the ceiling, the budget or the runtime of an in-force record voids the same rules; putting the content back heals the void (the hash does not take the version), for any order of the lists (the save sorts and de-duplicates them, so a reorder is no change: it writes nothing, pauses nothing and voids nothing). A pause, an unpause and a change of a draft or configured record void nothing. Check: Rust tests.
- AC19: **no void at upgrade.** The content hash of a rule approved before this step is byte-equal after it when its Roles have no record or a record not in force; the rule stays approved and starts as before. Check: a Rust test over a fixture of a stored hash computed by the code before this step, and one that creates a draft record for a used Role and finds the hash unchanged.
- AC20: a Role used by no rule changes nothing in any rule when its record changes. Check: Rust test.

**Events, audit, no secret**

- AC21 (revised 2026-12-15 after the design reviews (12.12 points 5 and 14, 12.16 C1, C4): names, the decider, log lines scanned): every change writes an `agent_def.*` event (`agent_def.saved`, `agent_def.moved`, `agent_def.deleted`) whose data holds ids, the version, the state and the `decider` (the key fingerprint, an id; absent only on the test-only path with no decider) and nothing else. With a canary in the Role's instruction and in a tool name of the ceiling, the canary is in no event, **no host log line**, no audit row and no error message. Check: Rust test with a canary that scans the events, the audit rows (dumped by SQL), the error texts and the log file the test rig writes.
- AC22 (revised 2026-12-15 after the design reviews (12.12 point 10): where the hash is kept): every availability change and every change of any field of the record writes an audit row in the same transaction, naming the decider, the Role id, the version and the content hash (the hash of the bound fields, kept in the row's outcome, no new column; audit kinds `agent_def.saved`, `.widened`, `.available`, `.paused`, `.terminated`, `.deleted`). Becoming available, a widening and a new runtime are refused while the audit key is unusable on a host that has a key store; pause, terminate, a narrowing and a change of a stored-only field are not, and write an unchained row; a host with no key store refuses nothing. Check: Rust tests with a fake key store (as the V1-2 tests do); with the audit write made to fail, the state does not change.
- AC23 (revised 2026-12-15 after the design reviews (12.12 point 5): file name): a definition holds no secret: the type has no field for a credential, an environment value or a folder, and a request that carries one is refused (AC4). Check: Rust test; `grep -nE "token|secret|password|env" src-tauri/src/host_proto/agent_def.rs` finds no field.

**Roles, compatibility, scope and platforms**

- AC24 (revised 2026-12-15 after the design reviews (12.12 point 7, 12.16 C4), (b) and (c)): old and new together. (a) `PROTO` is 1: `grep -n "pub const PROTO" src-tauri/src/host_proto/msg.rs` prints 1; `msg.rs` gains one cap and the new `Command` variants and their types, no variant on an enum an older Desktop reads in an answer and no new error code. (b) For a Role with no record, the answers of `role.list`, `role.save`, `role.delete`, `workflow.list`, `workflow.get`, **`task.list`, `task.watch`** and `hello` equal stored answers (JSON captured before the change) except the new cap in `hello`; a `role.save` of a Role with no record writes no record, no audit row and no event of the new family. (c) `an_old_desktop_against_a_new_host_keeps_working` is extended for the cap and still passes; `a_new_desktop_against_an_old_host_keeps_working` is not touched, because V2-1 changes nothing on the Desktop (Gate A). Check: those tests; the grep; the diff of `host_proto` reviewed for those lines.
- AC25: V2-1 starts nothing. The new module and its commands contain no call of a start function (`wfrun_start*`, `execution_start`, `launch`, the Plan and run engines) and read no `refuse_*` function because they have no start to refuse. Check: a scan test over the new files for those names.
- AC26: no UI. The change touches no file under `src/`; `npx tsc --noEmit` is unchanged. Check: `git diff --stat`.
- AC27 (EM): `docs/guide/02-kien-truc.md` gets the `agent_def.*` event kinds (revised 2026-12-15, name) and the word "agent definition" in its event table and glossary, each citing a name the code has; the new text uses the glossary's words, no bare "phiên" and no competitor name or wording. Check: `node scripts/glossary.check.mjs` exits 0; the competitor grep of `docs/v0-1-glossary-spec.md` AC14 (its name list) on the changed files returns nothing.
- AC28 (revised 2026-12-15 after the design reviews (12.9, 12.16 C7)): the release rule. `node scripts/release-steps.check.mjs` prints a failure when a release would hold V2-1 and not V2-2. The check anchors on **SQL text at the start of a line**, never on a step number and never on a comment: V2-1 is detected by the line `CREATE TABLE agent_defs (` and V2-2 by the line `ALTER TABLE executions ADD COLUMN agent_version ...` (V2-2 edits the pattern in its own ticket if it names the column otherwise). The EM edits the script and the `release` skill's line that names the pairs; `release.sh` is H6's. Check: `node scripts/release-steps.check.mjs --self` exits 0, with fixtures where the V2-1 line stands alone (fails), where the V2-2 line is also there (passes) and where `agent_version` appears only in a comment (fails); and the script run on a tree that holds V2-1 only fails.
- AC29: the checks pass on macOS, Windows and Linux: `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` and `cargo clippy --manifest-path src-tauri/Cargo.toml --no-default-features --lib --bin iketerm-host -- -D warnings`. Check: the two commands exit 0 and the CI legs are green.

**Manual, for the phase QA round (V2-9):** AC2 (a real host of the release before against a store of the new step); an older Desktop against a newer host (its `role.save` leaves a ceiling intact) on a real install; the audit rows with the real Keychain on macOS (V1-2 left that unverified); Windows and Linux key-store behaviour.

### 4.6 Out of scope

- Any screen, editor or import (V2-6 and later); the Tauri forwarding of the definition commands (V2-2, Gate A); the Agent Board (V2-8).
- The compose check, the run's two new fields, "only an available definition starts", the pause and terminate refusals of a start, the kill switch over a start under a definition, and the snapshot of the definition in a run (V2-2). Until V2-2 merges, a definition in force changes the hash and the void only, and refuses no start.
- Đội, departments, leads, workflow uses, the typed assignee (V2-3, V2-4, V2-5).
- Anything that **reads** the six stored-only fields: a prompt, a check, a limit, a refusal, a board figure (nobody reads them in V2; AC34); an interpreted structure for them (a schema for the output contract, a policy shape for delegation); folders and gates in a ceiling (a folder belongs to a Việc's repo and a run, not to an agent).
- A stored agent instance, Giao lại (V9), a policy (V9), capability matching, a second runtime (plan D8: Claude only), reading an older version's content (the audit row keeps its hash; the run's snapshot keeps the content in V2-2).
- Moving the Desktop's role-to-repo-agent bindings to the host; hashing the text of a repo's agent file (a V9 control, proposal T5).
- Phone and Discord paths for definitions (postponed by the PM).

### 4.7 Security notes (for `security-reviewer`: flag yes before merge; the rules are `docs/product-goal-v3-security.md` D1 and the P2 and P3 rows)

- **The ceiling is data the host checks, never text in a prompt** (6.2 control 5). V2-1 stores it and feeds a hash; V2-2 enforces it. Until then nothing enforces it, which is why Gate A exists. **V2-1 calls the nine fields "bound", never "enforced"** (revised 2026-12-15 after the design reviews, S9), and no V2-1 text says that a ceiling confines what a run can read: runs of the read-only level read outside their folder today (IKE-335, `HANDOFF.md:75`; the ticket itself not read), so V2-2 and V2-6 must not say or test that a tool list or a read-only mode keeps a run inside the project folder, nor cite plan D2 for reads, before IKE-335 is fixed.
- **Absent = nothing** (rule 4) applies to an in-force ceiling in V2-2. V2-1's part (revised 2026-12-15 after the design reviews, 12.5): a ceiling without a permission mode, or a budget with neither a time nor a cost, keeps the definition shown as draft, and **every** move to available (from paused too) refuses it, so a definition cannot be made available with an empty ceiling, even after a save removed the last permission mode of a paused one.
- **The version and the availability belong to the host and the Desktop's key**; a client, a rule, an extension or an import cannot set either (AC5, AC15, section 4.2 "Roles from outside"). An imported Role arrives with no record, so it cannot carry a ceiling the owner never saw.
- **Narrowing only.** V2-1 refuses a ceiling that allows `bypassPermissions`, and an unknown key fails at decode (AC4). The "child never exceeds the parent" property is V2-2's and V9's. **Terminated is final everywhere** (revised 2026-12-15 after the design reviews, S3): a terminated record is a tombstone that survives the deletion of its Role and governs any Role that appears under its id, so an id cannot be reused to shed a ceiling (AC13).
- **A monitor rule's start compares the approved content** (AC36; revised 2026-12-15 after the design reviews, S1): a Role or definition change inside the wait for the audit key no longer reaches the run. This is a fix of an existing window, made because V2-1 edits the same code.
- **Stored-only fields (Q2 = b).** Six free-text or list fields that no run reads. Risks and their controls: a stored note read as a limit (the host's list, the "Chưa dùng" group, AC33); a secret pasted into free text or into any string of the record (a URL with a user part or a token value, a private-key block of any kind, refused in every string; a notice; a stated limit: AC31); unbounded text (bounds, AC30); a field that later phases read with a value nobody approved in that meaning (the reading phase pauses every available definition with a non-empty value, 4.2); a prompt-injection route through a field (none: nobody reads it, AC34). A **delegation policy** stored now enables nothing: Giao lại does not exist before V9 and D9 requires it to go through the host.
- **Void on change** closes the standing-approval gap the security report names in its control row for governance modes (goal 3.0 14.3, `docs/product-goal-v3-security.md:214`: a standing approval must be bound to content and versioned). Residual risk, accepted and stated to the owner: the hash binds the Role, the record and the workflow, **not the text of a repo's own agent file or skill**, which a run reads as a step runs (V1-8 spec 3.4).
- **Audit.** The decider of an opening change is the key that proved the connection, written in the same transaction; a closing change is never blocked by an unusable key (V1-2's rule).
- **Unfenced host.** A definition gives no right to start without a fence: a start under it meets the same `refuse_unattended` as any start (V2-2). On an unfenced host a run can write the store, so every standing approval is already voided by V1-7 when the host becomes fenced; V2 adds no standing approval.
- **No new secret surface.** The record holds no credential, environment value or folder (AC4, AC23).

### 4.8 Defaults the analyst took, not asked

- **D1. Names** (revised 2026-12-15 after the design, 12.12 point 5): `agent_def.*` for commands, events and audit kinds, `agent_defs` for the cap (the event `agent.status` already means a Claude session); no `ag-` id because the id is the Role's.
- **D2. A budget needs a time or a cost to be configured** (a limit of turns alone is not enough). This is V1-8's answer for column rules (the security review of that step, Q35 there), applied here.
- **D3. Assigning starts nothing.** The typed assignee is a routing label that the Giao action preselects; a start is the owner's hand, a V1 column rule or a monitor rule. Reason: the plan's "assigning starts nothing while the item is in backlog" already holds in the host for every start, and a start by assignment would be a new unattended path (Gate C).
- **D4. V2-1 and V2-2 ship in one release.** The PM need not decide the release; the gate says it (section 3.3).
- **D5. Imported Roles arrive without a record** (section 4.2).
- **D6. The hash binds content, not version or availability.** Alternative: bind the version (a revert would then never heal the void) or the availability (a pause would void rules). Dropped for the reasons in section 4.2.
- **D7. Hash at upgrade.** A rule approved before V2-1 stays approved (AC19). Alternative: void every rule once at upgrade, dropped because it re-approves rules for nothing: no definition exists yet.
- **D8. A draft or configured record is not in force**, so saving a draft for a used Role voids nothing; the void happens when it becomes available. Alternative: any record voids (simpler, noisier). The EM may ask if the PM prefers it. **Changed by V2-2 (PM Q8 = a, 2026-12-16):** D8 still holds for the hash (a draft or configured record voids nothing); it no longer means the Role "runs as today": a draft or configured record refuses the start until the owner makes it available (13.3, AC41, 13.6).
- **D10. Bounds** (4.2; revised 2026-12-15 after the design, 12.12 point 1): the architect's numbers, from the caps of a Role and `grant::validate`: 8192 bytes for the system prompt, 2048 for each of four other texts, 16 rules, 32 words of 128 bytes per ceiling list, 12 KiB for the record. They replace the analyst's 8000 B, 50 x 200 B and 64 KiB.
- **D11. Six fields are stored as plain text or a list of names**, interpreted by nobody. Reason: a structure chosen now for a field nobody reads is a guess the reading phase would have to undo; the cost is that the reading phase may ask the owner to re-enter a value.
- **D12. The hash binds the bound fields only** (4.2, AC32; "bound", not "enforced", revised 2026-12-15 after the design reviews, S9). The version is the record's own count, so it rises on a stored-only change while the hash does not.
- **D9. No stored version history.** The version, its hash and the decider are in the audit row; the content a run used is in the run's snapshot (V2-2). Alternative: keep every version in the store (more bytes, a reader command).

## 5. Decisions of the PM and open questions

### 5.1 Decided by the PM, 2026-12-15 (the spec gate)

- **Q1 = (a):** the nine steps V2-1 to V2-9 and their order, as written in section 3, one phase.
- **Q2 = (b), against the analyst's recommendation (a):** all items of goal 3.0 section 6.2 are fields of the definition as data now. Section 4.2 lists them and says who reads each. Six of them are stored-only: nobody reads them in V2, and the controls of 4.2 keep them from looking like limits. Shapes AC4, AC7, AC30 to AC34.
- **Q3 = (a), stricter than the analyst's recommendation (b):** every change of the ceiling, the budget or the runtime puts an available definition back to Tạm dừng, narrowing included. The analyst's reading of the rest, taken as the PM asked: only the runtime, the ceiling and the budget change availability; a change of the Role's text or of a stored-only field does not. Shapes AC12, AC12a, AC8.
- **Q4 = (a):** Chấm dứt is permanent; to use an agent again the owner makes a new Role. Shapes AC8 and AC11 (unchanged in substance).
- **Q5 = (a):** the reading of D6 in section 6.1 is confirmed: a department is a record above Đội; a lead only proposes a plan through the existing Plan approval; the lifecycle is five declared states plus derived activity; nothing more.
- **Nothing new is open for V2-1.** The six stored-only fields raise no question that needs the PM: the choices left are defaults (4.8, D10 to D12) and the Desktop wording, which V2-6 asks.

### 5.2 The questions as asked (answered above; kept for the record, as the V1 spec keeps its own)

The EM asked them in Vietnamese with `AskUserQuestion`, one at a time. **Q1 and Q5 are about the phase** (the split; the reading of D6); **Q2 to Q4 are about step V2-1** (three of the eight allowed for the first step). Their options and the recommendation of each follow. The recommendation of Q2 and of Q3 was not taken.

1. **Q1. Chia phase V2 thành chín bước như bên dưới, đúng thứ tự, có được không?** Tám bước đầu là host trước rồi màn hình: V2-1 bản ghi định nghĩa agent, V2-2 host ép trần quyền khi chạy, V2-3 Đội và phòng ban, V2-4 cách phòng ban dùng quy trình, V2-5 người nhận việc có kiểu (người, agent, Đội, cách dùng quy trình), V2-6 màn sửa định nghĩa, V2-7 màn Đội và phòng ban, V2-8 bảng Agent và giao Việc cho agent hoặc Đội; V2-9 là vòng QA. (a) Duyệt như viết, một phase. **Khuyến nghị (a)**: mỗi bước nhỏ, phát hành riêng được (trừ V2-1 đi cùng V2-2), và thứ tự vẫn cho phép dừng sau V2-6. (b) Cắt thành hai phần: phần một chỉ gồm định nghĩa agent, host ép trần quyền, màn sửa định nghĩa và QA (V2-1, V2-2, V2-6, V2-9); Đội, phòng ban và bảng Agent thành phase sau: nhanh đến tay bạn hơn, nhưng chưa có bảng "ai đang làm gì". (c) Gộp V2-3 và V2-4 thành một bước.
2. **Q2. Một định nghĩa agent trong V2 chứa những gì?** (a) Chỉ những gì host thực sự đọc khi chạy: trần quyền (công cụ được phép và không bao giờ được phép, chế độ quyền, mô hình, loại chạy), ngân sách (lượt, chi phí, thời gian) và runtime; phần còn lại (quy tắc, bộ nhớ, tiêu chí đánh giá, chính sách giao lại) thêm khi phase dùng đến chúng. **Khuyến nghị (a)**: mỗi trường có người đọc, không có dữ liệu nằm chết, màn sửa gọn. (b) Đủ 18 trường của mục tiêu 3.0 làm dữ liệu ngay, dù chưa phần nào đọc: ít phải sửa kho sau này nhưng nhiều màn hình và dữ liệu không ai dùng. (c) Như (a) cộng "quy tắc" và "bộ nhớ" vì bạn muốn từng agent có chúng sớm.
3. **Q3. Khi bạn sửa một agent đang "Sẵn sàng", agent có bị đưa về "Tạm dừng" để bạn bấm "Sẵn sàng" lại không?** (Agent Tạm dừng vẫn giữ trần quyền cũ, chỉ không nhận việc mới. Luật đã duyệt dùng agent đó luôn phải duyệt lại khi trần, ngân sách hay runtime đổi, bất kể câu trả lời này.) (a) Mọi thay đổi trần, ngân sách hay runtime đều đưa agent về "Tạm dừng". (b) Chỉ thay đổi nới trần hoặc ngân sách (kể cả đổi công cụ này lấy công cụ khác, hay bỏ một giới hạn) mới đưa về Tạm dừng; thu hẹp và sửa chữ hướng dẫn thì agent vẫn Sẵn sàng. **Khuyến nghị (b)**: quyền chỉ bị bắt xác nhận lại khi mở rộng; sửa lỗi chính tả không làm gián đoạn việc đang giao. (c) Không đưa về: agent vẫn Sẵn sàng sau mọi sửa đổi, kể cả nới trần (nhanh, nhưng một lần nới trần không cần bạn bấm gì; không khuyến nghị).
4. **Q4. "Chấm dứt" một agent có đảo ngược được không?** (a) Vĩnh viễn: muốn dùng lại thì tạo Role mới; lịch sử của agent cũ giữ nguyên. **Khuyến nghị (a)**: đơn giản, và một agent đã chấm dứt không "sống lại" mà luật hay lịch sử nhắc tới. (b) Có thể đưa về Nháp rồi cấu hình lại: tiện hơn, nhưng cùng một mã agent có hai đời trong lịch sử.
5. **Q5. Quyết định "phòng ban, trưởng nhóm, vòng đời đầy đủ" được làm ở mức nhỏ nhất như sau, bạn có đồng ý không?** Phòng ban là một bản ghi riêng nằm trên Đội (tên, người đứng đầu, các Đội, các repo, cách dùng quy trình). Trưởng nhóm là một agent: trong V2 chỉ đề xuất kế hoạch qua cơ chế duyệt kế hoạch có sẵn khi bạn giao Việc cho Đội của nó, không tự giao, tự chạy hay tự duyệt gì. Vòng đời là năm trạng thái bạn khai báo cho từng agent (Nháp, Đã cấu hình, Sẵn sàng, Tạm dừng, Chấm dứt) cộng trạng thái hoạt động do host tính ra (rảnh, đang chạy, chờ bạn, xong, lỗi). Chưa làm: bản ghi riêng cho agent đang chạy, giao lại giữa các agent, trạng thái riêng cho Đội hay phòng ban, ghép agent theo năng lực. (a) Đồng ý như trên. **Khuyến nghị (a)**: đúng đề xuất kiến trúc bạn đã duyệt, đủ để có phòng ban, trưởng nhóm và vòng đời mà không thêm đường chạy tự động nào. (b) Phòng ban chỉ là nhãn gắn trên Đội, không có trưởng nhóm và không sở hữu cách dùng quy trình: nhỏ hơn, nhưng trái đề xuất kiến trúc đã duyệt và trái ý "có trưởng nhóm" của quyết định D6. (c) Trưởng nhóm làm nhiều hơn: tự đề xuất người nhận việc trong Đội cho bạn duyệt: cần agent nội bộ của V6, lớn hơn nhiều, để phase sau.

**Questions of the later steps (headings only; the EM asks each before its step, the analyst writes the options then):**

- V2-2: (a) a run that asks for more than the ceiling is refused with the field named, or cut down and run; (b) a workflow whose Role is paused: the whole start is refused, or the run stops at that step.
- V2-3: (a) the Vietnamese words for department and lead (open since V0-1); (b) may one Role belong to several Đội; (c) may a department have no lead.
- V2-4: (a) does V2 let a department pick which agent fills each step of a workflow, or only label the run and name its Đội (recommendation: label only); (b) what a repo's own workflow shows beside it in the Agents view.
- V2-5: (a) what happens to a Việc's assignee when its Đội or agent is deleted or terminated; (b) may a Việc be assigned to an agent that is not available.
- V2-6: (a) are the shipped Roles offered as ready drafts with a suggested ceiling, or empty; (b) the six fields nobody reads yet: shown collapsed under "Chưa dùng" (the analyst's proposal) or hidden until a phase reads them (the PM wants to enter the data now, so hiding is the dropped option); (c) the wording of the line that says they limit nothing.
- V2-7: (a) the words for the use of a workflow; (b) how a department's repos are picked.
- V2-8: (a) what "give to an Đội" does (the lead proposes a plan through the existing Plan approval, or the owner picks the agent); (b) how the board groups an agent that belongs to several Đội; (c) the wording of the one question on leaving Chờ xếp.
- V2-9: which manual rows need the PM (a real older host, the Keychain, Windows, Linux).

## 6. How D6 (a) maps onto V2, and how a repo's own workflow stays usable

### 6.1 The smallest reading that honours D6 (a)

D6 (a) says departments, leads, full lifecycle. The reading below is the architecture proposal's (T2, T3, D-V05-1, V0-4 section 6), cut to what V2 builds. Q5 asks the PM to confirm this reading (and Q1 the split); the reading itself is what the approved proposal already says, with the smaller alternative (a department as a label) named and dropped there.

| Word | In V2 it is | V2 builds it in | What it leaves out |
| ---- | ----------- | --------------- | ------------------ |
| **Agent definition** | A Role plus a record of its own: version, availability, ceiling, budget, runtime | V2-1, V2-2 | a stored instance; any reader of the six stored-only fields (system prompt, rules, memory configuration, delegation policy, output contract, evaluation criteria: stored as data, read by nobody in V2) |
| **Đội** (team) | A named group of agent definitions with one lead | V2-3 | a state machine of its own (it is active while it exists); a budget shared by the Đội (V9) |
| **Department** | A named record one level above Đội: name, lead, its Đội, its repos (approved folder paths, the repo id as a label) and its workflow uses. It owns no workflow and no Role | V2-3, V2-4 | being an assignee itself (its lead proposes the Đội or the use); a policy; its own state machine |
| **Lead** | An agent definition that a department or an Đội names. **In V2 the lead holds no power of its own**: it is shown as the lead and it is the agent that proposes the Plan when the owner gives a Việc to its Đội, through the **existing Plan approval** (a Plan is approved by the Desktop only, so the person decides). No lead assigns, approves, starts or delegates | V2-3 (the record), V2-8 (the proposal through the existing Plan flow, Q at V2-8) | a lead that acts alone; the internal agent that proposes assignments (V6); Giao lại (V9) |
| **Full lifecycle** | Declared availability C1 for each definition (draft, configured, available, paused, terminated), decided by the Desktop; and activity C2 derived by the host from the newest lần chạy (idle, assigned, starting, running, waiting, completed, failed, cancelled) | C1 in V2-1, C2 on the Agent Board in V2-8 (computed, never stored) | a stored agent instance and its states (the threshold is V9, proposal T2); the state `delegating` (V9); a kill-switch pause per definition (the V1-7 switch is global and writes no C1 state); capability matching |

How the assignee fits: a Việc's assignee can be a person, an agent definition, an Đội or a use of a workflow, never a department (proposal, "What the Việc's assignee can be"). It names a target and starts nothing.

### 6.2 How a repo's own workflow stays usable

The rule of 2026-11-25 ("the Agents view follows each repo's own workflow and forces no fixed pipeline") no longer holds as written. The reworded rule is already in the proposal and V2-8 puts it in the Agents view: **the Agents view shows each repo's own workflows as they are and never forces a fixed pipeline; a department decides who runs a workflow and with which agents, by using it as a template for a lần chạy quy trình; the view groups those runs by department and Đội, and a run started outside any department still appears.** The EM copies it into `PLAN.md` section 6 with the date when V2-8 is merged (the proposal's line R15 holds the wording).

What stays as it is, and what V2 adds:

- **Two kinds of workflow, both kept.** ikeTerm's own workflows (stages, steps by Role, fix loop, gate) stay in the host and run by the host's engine. A repo's own `.claude/workflows/*.js` stays in the repo, read only, run in the owner's phiên Claude, and the Agents view keeps reading its run files. ikeTerm never writes into a repo's `.claude/`.
- **A repo workflow is bindable to a department as a label, not as a start.** The use (V2-4) records the repo workflow (an approved repo path and a file name), the department, the Đội and the repos it applies to. The Agents view shows these beside the run it reads from the repo's files. **Neither the host nor a rule nor a lead starts a repo workflow**: only the owner, at the Desktop, in their own phiên Claude (an interactive run loads the repo's own hooks outside the fence, so a host start would run repo code with nobody watching). A run the owner starts by hand outside any department still appears, with no department.
- **A repo's own agent stays bindable to a Role.** Today's `Binding` (a role to a `.claude/agents` name, in the Desktop's file) is untouched in V2 and keeps working as `RunSettings.agents`; a Role with a definition keeps using it. The definition does not read the repo agent's file. Moving the binding to the host and hashing the file's text wait for V9 (proposal T5).
- **An ikeTerm workflow gains a department's use.** The use names the workflow, the Đội and the repos; who may start it is a person (V9 adds policy and the lead's proposal for it). Whether the use also picks which agent fills each step is a question at V2-4 (recommendation: no, label and routing only).
- **Standing approvals keep naming a workflow.** A monitor rule and a column rule still name one workflow and run it with its own Roles in V2; a definition only narrows those runs and joins their hash (V2-1). No rule names a department, an Đội or a use in V2.

## 7. Risks handed over

- **A definition stored and not enforced** (V2-1 alone in a release): the owner would trust a limit nothing checks. Closed by Gate A and AC28.
- **The first record for a used Role voids rules.** Safe, and noisy for an owner with many rules. V2-6 shows what a save will void before it saves (D8 keeps drafts from voiding).
- **`compose` reads an empty list as "no ceiling".** Reusing it would let a definition with no tool list allow everything. V2-2 builds the "absent = nothing" composition for the definition layer and leaves the Grant's behaviour for a Role with no record untouched (proposal T4 and security 7.3 control 1).
- **Store floor, one way.** The new step raises the floor: going back one release after V2-1 means terminals only (the same accepted cost as V1-2). Back up `~/.iketerm-dev` first.
- **Audit on Windows and Linux.** V1-2 left the keyed chain macOS-only (`key_id=none` elsewhere) and unverified against a real Keychain (`HANDOFF.md`, IKE-307). The audit rows of V2-1 inherit that.
- **Stored-only fields look like settings and are not.** Closed by AC33, AC34 and the "Chưa dùng" group; a phase that starts to read one must follow the rule of 4.2 (enforced set, hash, pause).
- **A repo agent's file text is outside the hash.** Said to the owner in the confirm of an approval, as V1-8 does.
- **Scope pressure.** A lead that "does something" and a department that "owns workflows" are the two places V2 can grow into V9. The table in 6.1 says what stays out.

## 12. Design of V2-1 (architect, 2026-12-15, IKE-336)

**Read for this section:** this spec whole; `docs/v1-8-column-rules-spec.md` 12.1 to 12.17 (the method); skills `task-split`, `host-store-step`, `tauri-command`; `scripts/release-steps.check.mjs` whole. Host: `store.rs:1-60`, `:290-439` (steps 25 to 32), `:2280-2312` (`wf_apply`), greps of `wf_roles`, `wf_run_steps`, `store_floor`; `tasks/monitors.rs:200-283` (`rule_hash`, `content_of`, `rule_content`, `rule_void`); `tasks/column_rules.rs:255-279` and the grep lines `:190`, `:239`, `:371` (every caller of `rule_content`); `tasks/engine.rs:190-310` (the S2 compare at `:232`, the snapshot at `:275`); `tasks/workflows.rs:1-265` (`role_save`, `role_delete`, imports, `ext_apply` callers, `not_owned`); `host/workflow.rs:1-170` (`validate_role` and its caps); `host/grant.rs:1-175`; `host_proto/task.rs:100-176` (`Grant`); `host_proto/workflow.rs:1-66` (`Role`, `SkillRef`); `host_proto/msg.rs` (`PROTO`, the caps, `LimitsArg`, `ErrorCode`); `host_proto/frame.rs` (`MAX_FRAME`); `host/roles.rs:20-63` and the grep of its Desktop arm; `host/server.rs:215-228`, `:498-500`, `:696`; `tasks/items.rs:24-38`, `:85`, `:220-234`; `tasks/audit.rs:51-60`; `audit.rs:28-32`, `:68-92`, `:255-269`, `:770`, `:1019-1030`; `tasks/audit_tests.rs:1948-1959`; `host/tests.rs:2751-2780`; `HANDOFF.md:75` (IKE-335, V1-8, the release order). Greps that show V2-1 touches no file of `src/`, `plan.rs`, `steprun.rs`, `orchestrator.rs`, `grant.rs` or `runtime/`. **Not read** (section 12.13): the IKE-335 ticket itself, `claude.rs`, `steprun.rs`, `plan.rs`, `src/components/AgentsBoard.tsx`, `src/components/Framework*.tsx`, `src/lib/framework.ts`. Nothing was compiled or run.

**In one paragraph (revised after the design reviews, 12.16).** One store step, **33** today (step 32 is the newest: `MIGRATIONS` ends at `store.rs:439`; if IKE-335 lands a store step first, V2-1's is 34: the number is the next free position at build time, and every "33" below means that number), adds the table `agent_defs` with two JSON columns, `enforced` (runtime, ceiling, budget) and `stored` (the six stored-only fields), and raises the floor to 33. Three Desktop-only commands, `agent_def.list|save|move`, under one new cap `agent_defs`; `PROTO` stays 1; no new `ErrorCode`; no Tauri forwarding (Gate A). The hash join is one path: `content_of` moves into `tasks/agent_defs.rs` as a private function, gains a third argument, the enforced part of each in-force record of the roles used, and emits the new key only when that map is not empty, so every hash of today is byte-equal (AC19); every caller goes through `content_now`, which returns the hash and the map it hashed. The monitor rule's start gains the content compare the column rule's already has (an existing gap, security S1). `role.save` and `role.delete` learn about the record (version, audit row, refusal while available or paused, a terminated record kept as a tombstone) through new `role_save_by` and `role_delete_by`, and the old functions stay as wrappers. One `rust-engineer` builds it in two local commits; QA has no task; the EM edits the release check and the guide.

### 12.1 Decisions (options weighed)

1. **Storage shape (analyst's open point 1).** (a) One column per field: ten new fields, five of them lists, so JSON columns anyway, and every later field is a store step. (b) One JSON body for the whole record: the hash would have to take a sub-set of it, by a list of keys to keep or to drop, and a stored-only field added later would join the hash by mistake if the list is a deny list (`rule_hash` of `monitors.rs:217-218` binds "a field added later" on purpose; here that is the wrong default). (c, chosen) **Two JSON columns, `enforced` and `stored`**, each the serde form of its own type (`AgentLimits`, `AgentNotes`, 12.4). The join hashes the parsed `AgentLimits` only, so a stored-only field cannot reach the hash: moving a field into the enforced set means moving it between the two types, a change a reviewer sees. No schema version inside the JSON: the floor covers an older host, and a later field is `#[serde(default)]`. Every optional or list field of `AgentLimits` is `skip_serializing_if` empty, so a field added later adds nothing to the hash while it is empty (4.2, "the structure arrives with the phase that reads the field", point b).
2. **One hash path (analyst's open points 1 and 2).** `content_of(w, roles)` (`monitors.rs:234`) has these callers: `rule_content` (`:247`, used by the monitor's void, `rule_void` `:263`, and by every column-rule path, `column_rules.rs:190`, `:239`, `:270-275`, `:371`), the S2 compare of a column rule's start (`engine.rs:232`), and one test (`column_rules/trigger_tests.rs:924`, `:925`). (a) Teach only `rule_content`: every column rule whose Role is in force would then fail S2 at start with `RULE_REVOKED`, forever. (b, chosen) **`content_of(w, roles, limits: &BTreeMap<String, AgentLimits>)`, private to `tasks/agent_defs.rs`**, and one `Tasks::content_now(&Workflow, &[Role]) -> (String, BTreeMap<String, AgentLimits>)` that loads the in-force limits of the roles given, hashes them and returns the hash with the very map it hashed; `rule_content`, `engine.rs:232` and the test lines call `content_now`. Because `content_of` is private, no later caller can hash without loading the limits. V2-2 builds its snapshot and its compose check from the returned map, never from a second read (security S2). The Role's own fields (skills, MCP hints, model, effort, instruction, inputs, outputs, done) stay in the hash exactly as today, because the whole `Role` already is (`content_of` serialises it), so a change to any of them still voids every monitor and column rule that uses the Role, through the same one path. A store error while loading the limits, or an `enforced` JSON of any in-force row that does not parse, fails the whole read and gives `""` (never a map with that row skipped), which never equals an approved content: the rule shows void and a start is refused (fail closed; the approvals refuse an empty content, 12.13).
3. **"Configured" is read, not stored.** The `state` column holds `draft`, `available`, `paused` or `terminated`; the answer shows `configured` for a stored `draft` whose required fields are filled (an instruction in the Role, a runtime, at least one permission mode, a time or a cost). (a) Stored: every `role.save` and `agent_def.save` would have to recompute and write it, and a Role's instruction emptied by an older Desktop would leave a stale `configured`. (b, chosen) Read: one pure function `shown_state(stored, &Role, &AgentLimits)`. Consequence for AC8: C1b is not a move of its own; it happens inside the save that fills the last field (one version step, as any save).
4. **No create and no delete command.** `agent_def.save` with `version: 0` creates (AC3's `Exists` when a record is there, `NotFound` when the Role is not; the insert is `INSERT … SELECT … WHERE EXISTS (SELECT 1 FROM wf_roles WHERE id = ?1)` in the write's own transaction, so a Role deleted in between leaves no orphan row, security S6). A record leaves only with its Role (`role.delete`, AC13), and a terminated one never leaves (decision 9). A separate delete would let a client drop an in-force ceiling in one call; a draft made by mistake stays a draft, which binds nothing (D8). V2-6 may ask for a delete of a draft; it is one command then.
5. **Names.** The event kind `agent.status` already exists (`host/agentwatch.rs:51`, the Claude session status), so the draft family `agent.*` would mix two meanings in one prefix. **Commands, events and audit kinds are `agent_def.*`, the cap is `agent_defs`.**
6. **Audit rows without a new column.** `audit_log` has no column for a content hash (`audit.rs:68-84`). (a) Add one: step 33 would alter the audit table, which the audit scans forbid (`audit_tests.rs:1936`, no `ALTER TABLE audit_log`), and the chained message would change. (b, chosen) The row's `outcome` holds the `limitsHash` (64 hex), `rev_before`/`rev_after` the versions, `from_state`/`to_state` the shown states, `target_kind` `agent_def`, `target_id` the Role id. The class is decided by the kind alone (12.8), never by this outcome.
7. **The decider of `role.save` and `role.delete`.** Both arms answer inline with `desktop_only(name)` (`server.rs:498`, `:500`); they are `Need::Desktop` (`roles.rs:61-63`), and that level is given only to a connection that proved a key `desktops.json` accepts (`roles.rs:4`), so the key is always there for them. (a) Move them to `item_off`: a pipelined `role.save` then `workflow.save` could reorder. (b, chosen) The arms stay inline and call **`role_save_by(&a, Some(&Self::item_decider(key)?))`** and **`role_delete_by(&a.id, Some(&…))`** (`item_decider` cannot fail on a `Need::Desktop` connection, so no new refusal). `role_save(&Role)` and `role_delete(&str)` stay, as one-line wrappers passing `None`, so their 60-odd test callers do not change (grep: `tasks.rs:2497-2633`, `api.rs:754`, `:812`, `:849`, `tasks/audit.rs:1569`, `audit_tests.rs:256`, `column_rules.rs:467`, `:650`, `:724`, `trigger_tests.rs:111`, `:914`, `engine_tests.rs` (13 lines), `items_tests.rs:182`, `:951`, `monitors.rs:701`, `:894`, `:944`, `:1266`, `phone.rs:1736` and 8 more, `push_tests.rs:20`, `switch.rs:664`, `host/tests.rs:3415`, `:3480`; `pty_host.rs:1513`, `:1523`, `:2416-2419` are the Desktop's own `core.role_save`, another function). With `None` and a record, the row has no `decider_id` (tests only). A Role **with a record** writes its row with actor `desktop` and the key's fingerprint. The signer is taken only when a record exists, with `Class::Stop`, **before** `self.lib()` (`workflows.rs:25-26`: the key wait never holds the library lock); under the lock the record's presence is read again, and if it changed since (a create raced in) the save is refused with the stale text and nothing written. A Role with no record runs today's code path byte for byte and a Role with one is never refused for the key (AC24 b). Cost: that `role.save` may wait up to 5 seconds on the key store on the connection thread the first time (12.13).
8. **Extension roles never carry a record.** `ext_apply` deletes and replaces an extension's roles directly (`workflows.rs:194`, `:210`), outside `role_delete`. `agent_def.save` calls the same `not_owned(None, Some(role))` as `role.save` (`workflows.rs:27`, `:130`), so an extension-owned Role is refused a record, and `ext_apply` needs no change. An import never overwrites a Role of the same id (`prepare_import` renames, `workflows.rs:107-108`), so it cannot take over a Role that has a record; a test pins it (12.10).
9. **A terminated record is a tombstone (security S3; Q4 = a).** Today `role.delete` would drop a terminated record with its Role, and `role.save` takes a client-chosen id: a Role made again under the same id would have no record, a rule approved before would heal, and after V2-2 it would run with no ceiling, which defeats "terminated is final". (a) Refuse `role.save` of the id only: imports and extensions write roles without `role.save` (`wf_apply`, `ext_apply`), so the id could still come back. (b, chosen, smallest that holds everywhere) **`role.delete` of a Role whose record is terminated deletes the Role and keeps the record**, still in force. Any Role that later appears under that id, by any path, is governed by it: its limits stay in the hash, `agent_def.save` and `agent_def.move` refuse it, and V2-2 refuses its starts. `role_save_by` also refuses a **new** Role whose id has a tombstone ("mã này thuộc một agent đã chấm dứt; hãy chọn mã khác" / "this id belonged to a terminated agent; pick another id", `InvalidArgs`), so the owner is told. AC13 changes (12.12).
10. **The monitor rule's start compares the approved content (security S1, an existing gap closed here because V2-1 edits the same line).** `rule_start` checks `rule_void` (`monitors.rs:413`) before the audit key wait (`:441`, up to 5 s), then `wfrun_start_with` (`:448`) re-reads the workflow and roles (`engine.rs:214`, `:228`) with no content check: a `role.save` or a definition change inside the wait reaches the run. (a) Read `rule_void` again after the wait: a second read, still a window before `engine.rs:228`. (b, chosen) **`wfrun_start_in` gains `bound: Option<&str>`**, the approved content; the compare at `engine.rs:232` becomes "if `bound`, or the column rule link's `expect().content`, is set, `content_now(&workflow, &roles).0` must equal it, else `Exists` with `RULE_REVOKED`", on the very values the run is built from. `rule_start` passes `m.rule_content.as_deref()` by calling `wfrun_start_in(&start, &Decider::by(by), Some(signer), None, m.rule_content.as_deref())`. Other callers pass `None`: `wfrun_start_with` (`engine.rs:182`; `reactions.rs:556` and `items_tests.rs:1155-1156` unchanged), `wfrun_start_item` (`:190`), `column_rules.rs:426` (its link carries the content), `trigger_tests.rs:905`, `:931`, `:936`, `:948`.

### 12.2 Impact

| Area | Files | Change |
| --- | --- | --- |
| Store | `host/store.rs` (step 33, `mod agent_defs;`, the role write and delete with a record), new `host/store/agent_defs.rs` | 12.3 |
| Commands, hash | new `host/tasks/agent_defs.rs` (commands, validation, narrowing, `shown_state`, `content_of` moved here private, `content_now`), new `host/tasks/agent_defs_tests.rs` (its `#[cfg(test)] #[path]` child module, so it reaches the private `content_of` for AC19), `host/tasks.rs` (`mod agent_defs;`), `host/tasks/monitors.rs` (`content_of` leaves; `rule_content` calls `content_now`; `rule_start` passes its approved content, decision 10), `host/tasks/engine.rs` (`wfrun_start_in`'s `bound` argument, the compare at `:232`, the two callers at `:182`, `:190`), `host/tasks/column_rules.rs` (`:426` passes `None`; the approval refuses an empty content if it does not already), `host/tasks/workflows.rs` (`role_save_by`, `role_delete_by`, the two wrappers), `host/tasks/column_rules/trigger_tests.rs` (`:905`, `:924-925`, `:931`, `:936`, `:948`) | 12.5, 12.6 |
| Audit | `host/audit.rs` (six kinds, `stop_class`), `host/tasks/audit_tests.rs` (`:1956` gains the two commands) | 12.8 |
| Wire | new `host_proto/agent_def.rs`, `host_proto/mod.rs`, `host_proto/msg.rs` (three `Command` variants, the cap), `host_proto/tests.rs` | 12.4 |
| Roles, server | `host/roles.rs` (three lines in the Desktop arm, the enumerating test), `host/server.rs` (three arms through `item_off`, the cap at the end of `hello`'s list, `role_save_by` and `role_delete_by` with `item_decider(key)?` on the two role arms), `host/tests.rs` (the caps list `:1794`, `an_old_desktop_against_a_new_host_keeps_working` `:2778`) | 12.4 |
| Release check (EM) | `scripts/release-steps.check.mjs`, `.claude/skills/release/SKILL.md:15` | 12.9 |
| Guide (EM) | `docs/guide/02-kien-truc.md` (AC27) | |
| Not changed | every file under `src/` and `e2e*/`; `pty_host.rs`, `lib.rs` (Gate A: V2-2 forwards); `Role`, `Workflow`, `Grant`, `WfRunStart`, `RunSettings`, `ErrorCode`, `PROTO`; `grant.rs`, `steprun.rs`, `orchestrator.rs`, `plan.rs`, `runtime/`; the run snapshot (`engine.rs:275`, V2-2's); `ext_apply`, `wf_apply` | |

### 12.3 Store step 33

```sql
-- 33: agent definitions (IKE-336, docs/v2-agent-definitions-spec.md 12.3). `agent_defs`: one row per Role that has a definition, keyed by the Role
-- id (no foreign key). `version` is raised by the host on every change of the row and of its Role. `state` is draft, available, paused or
-- terminated (configured is read from the fields, never stored). `enforced` is the JSON of the runtime, the ceiling and the budget: the only part
-- a standing approval's content hash binds. `stored` is the JSON of the six stored-only fields, read by nobody but the list. `decided_*` is the
-- last availability change. It RAISES the floor to 33: it holds a ceiling and feeds the void of standing approvals, and an older host would ignore
-- both (rule above MIGRATIONS). A store of the release before gets no row.
CREATE TABLE agent_defs (
    role_id TEXT PRIMARY KEY,
    version INTEGER NOT NULL,
    state TEXT NOT NULL,
    enforced TEXT NOT NULL,
    stored TEXT NOT NULL,
    decided_by TEXT,
    decider_id TEXT,
    decided_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
INSERT INTO store_floor VALUES (33, 33);
```

- **Store functions (`store/agent_defs.rs`), each one transaction with its audit row (`append` of `store/audit.rs`):** `agent_def_get(role)`, `agent_def_list()`, `agent_def_insert(row, &Signer, NewRow)` (the `WHERE EXISTS` insert of decision 4; zero rows inserted gives `NotFound`), `agent_def_update(role, version_seen, row, &Signer, NewRow)` (`UPDATE … WHERE role_id = ?1 AND version = ?2`; no row changed gives the stale text, nothing written), `agent_def_move(role, version_seen, state, decider, &Signer, NewRow)`, `agent_limits_in_force(roles: &[String]) -> Result<BTreeMap<String, AgentLimits>, String>` (`state <> 'draft'`, so a state added later is in force by default; reads `enforced` only, never `stored`; one row whose JSON does not parse fails the whole call, security S4), `agent_def_busy(role) -> bool` (`EXISTS (SELECT 1 FROM wf_run_steps WHERE role = ?1 AND state = 'running')`). In `store.rs`: `wf_role_save_def(role, &Signer, NewRow)` (the `wf_roles` upsert of `wf_apply`, `UPDATE agent_defs SET version = version + 1, updated_at`, the row) and `wf_role_delete_def(id, keep_record: bool, &Signer, NewRow)` (the Role's delete, the record's delete unless it is terminated, and the row), used only when a record exists.
- **Tests (in `store.rs` tests, the pattern of 12.3 of the V1-8 spec):** a store made with `MIGRATIONS[..32]` holding one Role, one workflow, one monitor with an approved rule and one column rule, opened: `user_version` 33, `agent_defs` empty, the old rows byte-equal, the floor row `(33, 33)`; a host of 32 steps (`open_steps(&d, &MIGRATIONS[..32])`) refuses a 33-step store with "newer" and leaves it as `left_by_a_newer_host` checks; `a_database_of_a_newer_host_is_refused_and_left_alone` and the `steps_one_ahead` tests unedited (AC1, AC2).

### 12.4 Wire, roles, server: the contracts

```rust
// host_proto/agent_def.rs (exported from host_proto/mod.rs as item.rs and column_rule.rs are)
/// Availability (V0-4 C1). `configured` is only ever answered, never stored; a move names available, paused or terminated.
#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)] #[serde(rename_all = "lowercase")]
pub enum AgentState { Draft, Configured, Available, Paused, Terminated }

/// The ceiling: the shape of a Grant without runtimes (the record's one `runtime` is that), folders and gates. Empty or absent means NOTHING (4.2).
#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)] #[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AgentCeiling {
    #[serde(default, skip_serializing_if = "Vec::is_empty")] pub modes: Vec<RunMode>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub model: Option<String>,   // none: the Role's model and effort stand
    #[serde(default, skip_serializing_if = "Vec::is_empty")] pub permission_modes: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")] pub allow: Vec<String>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")] pub deny: Vec<String>,
}
/// The budget of one run (the fields of LimitsArg, which has no deny_unknown_fields, so its own type).
#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)] #[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AgentBudget {
    #[serde(default, skip_serializing_if = "Option::is_none")] pub max_turns: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub max_budget_usd: Option<f64>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub max_seconds: Option<u64>,
}
/// The bound fields: the ONLY part of a record the content hash binds, and the only part V2-2 will enforce. V2-1 enforces nothing.
#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)] #[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AgentLimits { pub runtime: String, #[serde(default)] pub ceiling: AgentCeiling, #[serde(default)] pub budget: AgentBudget }
/// The six stored-only fields (Q2 = b). Read by nobody in V2 (AC34); never in a hash, a prompt or a check.
#[derive(Serialize, Deserialize, Debug, Clone, Default, PartialEq)] #[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AgentNotes {
    #[serde(default)] pub system_prompt: String,
    #[serde(default)] pub rules: Vec<SkillRef>,          // scope and name, as a Role's skills; never a rule's text
    #[serde(default)] pub memory: String,
    #[serde(default)] pub delegation: String,
    #[serde(default)] pub output_contract: String,
    #[serde(default)] pub evaluation: String,
}
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)] #[serde(rename_all = "camelCase")]
pub struct AgentDef {
    pub role: String, pub version: u32, pub state: AgentState,
    pub limits: AgentLimits, pub notes: AgentNotes,
    pub limits_hash: String,                              // SHA-256 of the JSON of `limits`: what the join binds (AC7)
    #[serde(default, skip_serializing_if = "Option::is_none")] pub decided_by: Option<String>,  // desktop
    #[serde(default, skip_serializing_if = "Option::is_none")] pub decider_id: Option<String>,  // the key fingerprint
    #[serde(default, skip_serializing_if = "Option::is_none")] pub decided_at: Option<String>,
    pub created_at: String, pub updated_at: String,
}
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)] #[serde(rename_all = "camelCase")]
/// `bound`: in the content hash now, enforced on a run from V2-2. Never named "enforced" while V2-1 alone is built (security S9).
pub struct AgentField { pub name: String, pub bound: bool }
/// AC33: the host's one list. The bound names are exactly the JSON paths of AgentLimits (a test holds them equal).
pub const AGENT_BOUND: &[&str] = &["runtime", "ceiling.modes", "ceiling.model", "ceiling.permissionModes", "ceiling.allow", "ceiling.deny", "budget.maxTurns", "budget.maxBudgetUsd", "budget.maxSeconds"];
pub const AGENT_STORED_ONLY: &[&str] = &["notes.systemPrompt", "notes.rules", "notes.memory", "notes.delegation", "notes.outputContract", "notes.evaluation"];
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)] #[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AgentDefSave { pub role: String, pub version: u32 /* 0: create */, pub limits: AgentLimits, #[serde(default)] pub notes: AgentNotes }
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)] #[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AgentDefMove { pub role: String, pub version: u32, pub to: AgentState }
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)] #[serde(rename_all = "camelCase")]
pub struct AgentDefsOk { pub agents: Vec<AgentDef>, pub fields: Vec<AgentField> }
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)] #[serde(rename_all = "camelCase")]
pub struct AgentDefOk { pub agent: AgentDef, pub fields: Vec<AgentField> }

// host_proto/msg.rs, Command
#[serde(rename = "agent_def.list")] AgentDefList(Empty),          // -> AgentDefsOk
#[serde(rename = "agent_def.save")] AgentDefSave(AgentDefSave),   // -> AgentDefOk
#[serde(rename = "agent_def.move")] AgentDefMove(AgentDefMove),   // -> AgentDefOk
/// `agent_def.*` (V2-1): agent definitions beside the Roles.
pub const CAP_AGENT_DEFS: &str = "agent_defs";
```

```ts
// For V2-6 (not written in V2-1; Gate A): src/lib/agentDefs.ts mirrors the types above one to one, camelCase.
export type AgentState = "draft" | "configured" | "available" | "paused" | "terminated";
export type AgentLimits = { runtime: string; ceiling: { modes?: RunMode[]; model?: string; permissionModes?: string[]; allow?: string[]; deny?: string[] }; budget: { maxTurns?: number; maxBudgetUsd?: number; maxSeconds?: number } };
export type AgentNotes = { systemPrompt: string; rules: { scope: string; name: string }[]; memory: string; delegation: string; outputContract: string; evaluation: string };
export type AgentDef = { role: string; version: number; state: AgentState; limits: AgentLimits; notes: AgentNotes; limitsHash: string; decidedBy?: string; deciderId?: string; decidedAt?: string; createdAt: string; updatedAt: string };
export type AgentField = { name: string; bound: boolean };
```

- **Errors (no new `ErrorCode`):** `Forbidden` for a connection that is not a proven, accepted Desktop (`item_check(by, false)`, every command; AC15) and for an unusable audit key on a change that opens (the signer's own text); `NotFound` for a Role that does not exist or a record that does not (`version > 0`); `Exists` for a create on a Role that has a record ("Role này đã có định nghĩa" / "this Role has a definition already") and for a stale version ("định nghĩa đã đổi; hãy xem lại" / "the definition changed; look again", the wording of `items.rs:85`); `InvalidArgs` for every bound and shape of 12.5, a move to `draft` or `configured`, a move the table refuses, a save on a terminated record, a Role owned by an extension, a new Role whose id has a tombstone (decision 9), and "stop the run first" for AC10; `Internal` for the store. Every user text through `tr(vi, en)`, sizes said in bytes ("byte"); no text of a field in a message (AC21). **An unknown key never reaches a command** (security S7): `deny_unknown_fields` makes the frame fail to decode, and the server drops the connection (`server.rs:389`) with nothing written; AC4's unknown-key cases are tested at serde level (`host_proto/tests.rs`: `serde_json::from_value::<AgentDefSave>` fails for `token`, `secret`, `env`, `dirs`, `gates` at every level).
- **Roles (`roles.rs`):** `AgentDefList`, `AgentDefSave`, `AgentDefMove` in the Desktop arm (`Need::Desktop`, the list too: it carries the owner's text). The enumerating test (`roles.rs:194`) names them.
- **Server (`server.rs`):** each arm through `item_off(out, id, key, name, move |t, d| t.agent_def_<x>(&a, d).map(…))`, as `column_rule.*` (`server.rs:696`). `CAP_AGENT_DEFS` at the end of `hello`'s caps, of the caps test (`host/tests.rs:1794`) and of `before` in `an_old_desktop_against_a_new_host_keeps_working` (`:2778`). The two role arms call `role_save_by` and `role_delete_by` with `Some(&Self::item_decider(key)?)` (decision 7); their answers are unchanged.
- **Audited command list (`audit_tests.rs:1956`):** `Command::AgentDefSave` and `Command::AgentDefMove` join it. `RoleSave` does not: with no record it writes no row, which is what every process test does.
- **Frame:** 64 Roles (`ROLES_MAX`, `workflow.rs:7`) times a record of at most 12 KiB is 768 KiB, under `MAX_FRAME` (1 MiB, `frame.rs:5`), so `agent_def.list` answers every record whole and no `get` is needed.

### 12.5 The commands (`host/tasks/agent_defs.rs`)

```rust
pub fn agent_def_list(&self, by: &ItemDecider) -> Result<AgentDefsOk, ErrorBody>
pub fn agent_def_save(&self, a: &AgentDefSave, by: &ItemDecider) -> Result<AgentDef, ErrorBody>
pub fn agent_def_move(&self, a: &AgentDefMove, by: &ItemDecider) -> Result<AgentDef, ErrorBody>
pub(super) fn content_now(&self, w: &Workflow, roles: &[Role]) -> (String, BTreeMap<String, AgentLimits>) // 12.6
pub fn role_save_by(&self, r: &Role, by: Option<&ItemDecider>) -> Result<Role, ErrorBody>   // in workflows.rs; role_save(r) = role_save_by(r, None)
pub fn role_delete_by(&self, id: &str, by: Option<&ItemDecider>) -> Result<(), ErrorBody> // in workflows.rs; role_delete(id) = role_delete_by(id, None)
/// Pure: the bounds and shapes of 12.5 (AC4, AC30, AC31); `runtime_known` is `|n| self.registry.caps(n).is_some()` (`tasks.rs:669`).
fn validate_def(a: &AgentDefSave, runtime_known: &dyn Fn(&str) -> bool) -> Result<(), String>
/// Pure: true when `new` only narrows `old` (4.2, with the deny rule of 12.12 point 3).
fn narrows(old: &AgentLimits, new: &AgentLimits) -> bool
/// Pure: the answered state (decision 3).
fn shown_state(stored: AgentState, role: &Role, l: &AgentLimits) -> AgentState
```

- **Line ends first (C9):** every text field has `\r\n` replaced by `\n` before validation, sizing and hashing, so one text typed on Windows and on macOS is one value.
- **Bounds (the real numbers; they replace the analyst's 8000 B, 50 x 200 B and 64 KiB, which do not fit a frame):**
  - Runtime: not blank, `plain_word`, one the host has an adapter for (`registry.caps`).
  - Ceiling and budget: checked by `grant::validate` (`grant.rs:27`) on a `Grant` built as `{ runtimes: vec![runtime], modes, model, permission_modes, allow, deny, limits, dirs: [], gates: [] }`: lists of at most 32 plain words of at most 128 bytes, at most 3 modes, `bypassPermissions` refused, the model a plain word, no zero or non-finite limit, at most 4096 bytes. Its reading of an empty list is not used: V2-1 stores, and V2-2 composes with "empty means nothing".
  - `systemPrompt`: at most 8192 bytes (`INSTRUCTION_MAX`, `workflow.rs:12`). `memory`, `delegation`, `outputContract`, `evaluation`: at most 2048 bytes each (`ROLE_FIELD_MAX`, `:13`). In all five, no control character but newline and tab.
  - `rules`: at most 16 entries (`SKILLS_MAX`, `:18`), each `scope` `iketerm` or `global` and `name` a `plain_word` (at most 100 bytes), the check of a Role's skills (`:80-93`).
  - The record (`limits` and `notes` as JSON): at most 12 KiB (`ROLE_BYTES_MAX`, `:15`). The five caps above add to more than that on purpose, as for a Role.
- **One form for one meaning (so the hash does not depend on order):** before anything else, the save sorts and dedupes `ceiling.modes` (by `RunMode::as_str()`: `RunMode`, `task.rs:11`, has no `Ord`), `ceiling.permissionModes`, `ceiling.allow` and `ceiling.deny` (strings), and `notes.rules` (by `(scope, name)`: `SkillRef` has no `Ord`). The record stores and answers that form; `[B, A]` and `[A, B]` give one `limitsHash`, so a reorder neither pauses nor voids, and "put back heals" (AC18) holds for any order.
- **No secret (AC31, security S5):** a save is refused when **any string of the record** (the five texts, the runtime, the ceiling's model, every `allow`, `deny` and `permissionModes` word, every rule name; the Grant's word rule lets `:`, `/` and `@` into those, and V2-2 reads them) holds a URL with userinfo or a token query value (`crate::git::hardened::redact(t) != t`, the redaction the host already uses for git output; it is stricter than the spec's "user name or password" and takes `https://user@h` too) or a private-key block (`-----BEGIN` followed later in the text by `PRIVATE KEY`, so `-----BEGIN PGP PRIVATE KEY BLOCK-----` is caught too). The refusal names the field, never its text.
- **Save.** `item_check(by, false)?`; `validate_def`; `not_owned(None, Some(role))?`; the Role must exist (`NotFound`). Read the row. `version == 0`: a row gives `Exists`; else a draft at version 1 (audit kind `agent_def.saved`). `version > 0`: no row gives `NotFound`; `terminated` gives `InvalidArgs`; **a request equal to the stored `limits` and `notes` answers the record and writes nothing** (AC6 b); then the kind is `agent_def.widened` when `!narrows(old, new)`, else `agent_def.saved`; the new state is `paused` when the stored one is `available` and `limits` changed in any way (AC12), and that write also sets `decided_by`, `decider_id` and `decided_at` (it is an availability change, AC16); then `audit_signer(class of the kind)?` (before any lock: it may wait); then, under `self.lib()`, `agent_def_update` with the version seen (a stale one gives `Exists`, nothing written; AC6 a, c). A create writes through the `WHERE EXISTS` insert, under `self.lib()` (a Role gone since the first check gives `NotFound`, no row). `audit_flush`; event `agent_def.saved` `{role, version, state, decider}` (`decider` the key fingerprint, an id as AC21 allows; AC12's "the event names the key").
- **Move.** `item_check(by, false)?`; read the row (`NotFound`); `to` is `available`, `paused` or `terminated`, else `InvalidArgs`; the same state as now answers the record and writes nothing; the table of AC8 on the shown state: `available` from `configured` or `paused` only, and **every** move to `available` (from paused too) checks the fields `configured` needs (an instruction in the Role, a runtime the registry has, a permission mode, a time or a cost), because a save on a paused record may have removed one (4.7: never available with an empty ceiling), `paused` from `available` only, `terminated` from any state but `terminated`, refused with "stop the run first" while `agent_def_busy(role)` (AC10); the signer (`agent_def.available` opens, `agent_def.paused` and `agent_def.terminated` are stop class); under `self.lib()`, `agent_def_move` with the version seen, writing `state`, `decided_by = 'desktop'`, `decider_id`, `decided_at` and the row in one transaction (AC16). Event `agent_def.moved` `{role, version, from, to, decider}`.
- **`role_save_by` (`workflows.rs:24`).** Unchanged when the Role has no record and no tombstone. A new Role (no `wf_roles` row) whose id has a tombstone is refused (decision 9). With a record: `audit_signer(Class::Stop)` (never refused) **before** `self.lib()`, then under the lock the record is read again (one that appeared since refuses with the stale text), then `wf_role_save_def` in one transaction (the Role, `version + 1`, the row `agent_def.saved` with the decider when given). The ceiling, budget and availability are never touched (AC5). Event `agent_def.saved` `{role, version, state, decider}` beside today's `role.saved`.
- **`role_delete_by` (`:41`).** Unchanged when the Role has no record. With one: refused while the stored state is `available` or `paused` ("hãy chấm dứt agent trước" / "terminate the agent first", `InvalidArgs`); else the signer before the lock, then `wf_role_delete_def` with `keep_record` when the record is terminated (decision 9): the Role goes, a draft or configured record goes with it, a terminated one stays; one row `agent_def.deleted` (stop class) either way. Event `agent_def.deleted` `{role, decider}`.
- **Locks.** Every write to `agent_defs` holds `self.lib()` (`workflows.rs:16`) around its store call, so `role.delete`'s check and its delete never interleave with a move to `available`.

### 12.6 The hash join (one path)

```rust
// host/tasks/agent_defs.rs (moved out of monitors.rs; private: every caller goes through content_now)
/// The workflow, the roles it takes (in id order) and, for each of them whose definition is in force, its bound fields (V2-1). With no such
/// definition the JSON has no "agents" key at all, so every hash made before V2-1 is byte-equal (AC19).
fn content_of(w: &Workflow, roles: &[Role], limits: &BTreeMap<String, AgentLimits>) -> String {
    let mut roles = roles.to_vec();
    roles.sort_by(|a, b| a.id.cmp(&b.id));
    let mut v = json!({ "workflow": w, "roles": roles });
    if !limits.is_empty() { v["agents"] = json!(limits); }
    super::api::sha256_hex(&v.to_string())
}
/// The content a standing approval binds, and the very limits it hashed: V2-2 builds the run's snapshot and its compose check from this map,
/// never from a second read (security S2). Fail closed: any store or parse error gives "" and an empty map.
pub(super) fn content_now(&self, w: &Workflow, roles: &[Role]) -> (String, BTreeMap<String, AgentLimits>) {
    let ids: Vec<String> = roles.iter().map(|r| r.id.clone()).collect();
    match self.store.agent_limits_in_force(&ids) { Ok(l) => (content_of(w, roles, &l), l), Err(_) => (String::new(), BTreeMap::new()) }
}
// monitors.rs rule_content: `self.content_now(&w, &roles).0`.
// engine.rs:232 (decision 10): `if let Some(want) = bound.or(rule link's expect().content) && self.content_now(&workflow, &roles).0 != want { Exists, RULE_REVOKED }`.
// trigger_tests.rs:924-925: `r.t.content_now(&wf, &forward).0` and `&backward`.
```

- **What it does, by case.** No record or a draft: nothing added (AC19, AC20, D8). The record becomes available: the key appears, every monitor rule (`rule_void`, `monitors.rs:252`) and every column rule (`column_rule_state`, `column_rules.rs:261`) using the Role reads `workflow` void, logged once (`monitor.rule_void`, `column_rule.void`), and a column or monitor start meets the content compare (AC17, decision 10). A change of the runtime, ceiling or budget changes the key's value (AC18); putting it back heals (no version in the hash). A pause, an unpause, a stored-only change and the version change nothing in it (AC32). Paused and terminated stay in force, so an edit never takes the limits out of the hash (AC12a). A Role text change voids as it does today.
- **AC19 fixture.** Before editing `content_of`, the engineer computes the hash of a fixed workflow and role with the code as it is and keeps the 64 hex as a literal in the test (`agent_defs_tests.rs`, a child module, reaches the private function); the test then calls the new `content_of` with an empty map, and `content_now` with a draft record present.

### 12.7 Store floor and old data

Step 33 raises the floor to 33 (`store.rs:24-42`: "a ceiling, a void"). An upgraded store has no row, so every Role runs as today and no rule is voided (AC19). A host of the release before refuses the store and runs terminals only; going back one release after V2-1 needs the backup of `~/.iketerm-dev`. The skill's old-data test is 12.3's.

### 12.8 Audit kinds and events

| Kind (new, in `DECISION_KINDS`) | Class | Written by | Outcome |
| --- | --- | --- | --- |
| `agent_def.saved` | stop | create, a narrowing save, a stored-only change, `role.save` of a Role with a record | the `limitsHash` |
| `agent_def.widened` | refused (opens) | a save whose limits do not only narrow (a new runtime, a swapped tool, a removed limit) | the `limitsHash` |
| `agent_def.available` | refused (opens) | a move to available | the `limitsHash` |
| `agent_def.paused` | stop | a move to paused | the `limitsHash` |
| `agent_def.terminated` | stop | a move to terminated | the `limitsHash` |
| `agent_def.deleted` | stop | `role.delete` of a Role with a record (the record kept when terminated, decision 9) | none |

Every row: actor `desktop`, `decider_id` the key's fingerprint, `target_kind` `agent_def`, `target_id` the Role id, `rev_before`/`rev_after` the versions, `from_state`/`to_state` the shown states (a save that pauses shows `available` to `paused` in its one row). `stop_class` (`audit.rs:262`) gains the four stop kinds, by kind only; `verify` then accepts their unchained rows (`audit.rs:1026`). Events: `agent_def.saved` `{role, version, state, decider}`, `agent_def.moved` `{role, version, from, to, decider}`, `agent_def.deleted` `{role, decider}`; `decider` is the key fingerprint (an id, as AC21 allows), absent only for the test-only `None` path (code review C1). No event, row, error or log line holds a field's text, a tool name, a model name or a path (AC21).

### 12.9 The release rule (AC28, the EM's)

`scripts/release-steps.check.mjs` pairs 29 with 30 only, and it is wired into neither `release.sh` nor `package.json`: only the `release` skill runs it (`.claude/skills/release/SKILL.md:15`). It must stay out of `npm run check`, because main legitimately holds V2-1 without V2-2 between the two merges. Change: `missing` checks a list of pairs, each a pattern that proves one side and a pattern that proves its partner, both anchored on SQL text at the start of a line (after spaces or a quote) so a comment never matches, and never on a step number (V2-1 may be step 34 if IKE-335 lands a step first): `[/INSERT INTO store_floor VALUES \(29,/, /INSERT INTO store_floor VALUES \(30,/, "…V1-3…"]` (as today) and `[/^\s*"?CREATE TABLE agent_defs \(/m, /^\s*"?ALTER TABLE executions ADD COLUMN agent_version /m, "the agent definitions (V2-1) are in the store but V2-2's run fields are not: do not release (docs/v2-agent-definitions-spec.md 3.3, Gate A)"]`. `--self` gains a fixture with `CREATE TABLE agent_defs (` alone (fails), the same with the `ALTER TABLE executions ADD COLUMN agent_version INTEGER;` line (passes), and one where `agent_version` appears only in a `//` comment (fails). The EM also rewrites `.claude/skills/release/SKILL.md:15`, which says only "29 without 30", to name both pairs. **Assumption, stated for V2-2's design:** V2-2's store step adds a column named `agent_version` (the ticket's "executions.agent_id, agent_version"); if V2-2 names it otherwise, V2-2 edits this pattern in the same ticket.

### 12.10 Tests by AC (all `rust-engineer`, all Rust, temp data folder each, a fake key store as V1-2's tests, no sleep)

| AC | Test (where) |
| --- | --- |
| AC1, AC2 | 12.3 (`store.rs` tests) |
| AC3, AC4, AC30, AC31, AC23 | `agent_defs_tests.rs`: create, `NotFound`, `Exists`, a Role deleted between the check and the insert leaves no row (S6); one refusal per bound of 12.5 (each list, each word, each text field over its cap in bytes, a control character, a text that fits only after `\r\n` becomes `\n`, the 12 KiB record, `bypassPermissions`, a zero limit, an unknown runtime, an empty runtime); the unknown keys `token`, `secret`, `env`, `dirs`, `gates` and one inside `budget` at serde level in `host_proto/tests.rs` (S7); the canary `https://user:CANARY@h/x`, a PEM key block and a PGP private key block in each of the five texts **and** in the runtime, the model, one `allow`, one `deny` and one rule name (S5), each refused; then **no `host.db` byte scan** (WAL, `store.rs:908`; commit 66bd6f12 removed that pattern): every table is dumped by SQL (`SELECT * FROM agent_defs`, `audit_log`, `wf_roles`) and scanned with the event files and every error text for `CANARY`; a grep test that `host_proto/agent_def.rs` declares no field named `token`, `secret`, `password` or `env` |
| AC5, AC6 | version per change; `role.save` with and without a record; a client's `version` in an answer only; a stale save, a twice-sent save, a `role.save` between read and write |
| AC7, AC32, AC33 | the answer's `limitsHash` and `fields`; a table over the six stored-only fields and the Role's text (version +1, event, row, rule hash byte-equal, still available) and over the nine bound paths (hash changes); `AGENT_BOUND` equals the set of JSON paths of a fully filled `AgentLimits`; `allow: [A, B]` and `[B, A]` give one `limitsHash`, and a reorder of an available record neither pauses nor voids |
| AC8 to AC12a | a table over every pair of the five states through `agent_def_move` and `agent_def_save`; a draft, a missing runtime adapter, no permission mode, turns only; `terminated` with a step whose `wf_run_steps.state` is set to `running` by SQL (refused), `paused` in the same case (allowed, the step untouched); terminated final; one test per kind of limits change on an available record (paused, one version step, `decided_*` set, and the `agent_def.saved` event's `decider` is the key's fingerprint: C1, C4), one per field that must not pause; a paused record whose last permission mode was saved away is refused `available`; the hash after a first availability, a widening, a narrowing, a pause |
| AC13 | `role.delete` refused while available or paused; for draft and configured both rows gone; for terminated the Role gone, the record kept and still in `content_now`'s map; one `agent_def.deleted` row each; then (S3) `role.save` of a new Role with that id is refused, and a Role brought back under that id by `workflow.import` and by `wf_apply` (store test) is still governed by the terminated record: `agent_def.save` and `agent_def.move` refuse it, `agent_def.list` answers it `terminated`, and `content_now` still carries its limits (the data V2-2's availability refusal reads; V2-1 refuses no start, 4.6) |
| AC14, AC15, AC16 | `roles.rs` enumerating test; one test per decider of AC15, refused with nothing written: through `agent_def_*` directly, an `ItemDecider` of a phone, `rule:x`, `extension:x`, `discord`, `plan:x`, `host`, a key not in `desktops.json`, and empty; through the server, a token-only connection (the API token's level) and a hook; two accepted keys, the move proved with B records B; with the event-log seam failing `agent_def.moved`, the row still holds the decider |
| AC17 to AC20 | `agent_defs.rs` tests over a monitor rule and a column rule approved before the record (with `allow_unfenced_for_tests`): void with `workflow` after available, one event each, a column start refused by S2, healed when put back, untouched by pause, unpause, a draft change, a Role used by no rule; the AC19 literal of 12.6; an `enforced` JSON made unparseable by SQL voids every rule that uses any Role of that workflow (S4) |
| decision 10 (S1) | `monitors.rs` test: a monitor rule approved, a `cfg(test)` hook placed beside `late_void_at` (`monitors.rs:444`) runs a `role.save` that changes the Role's instruction, and in a second test an `agent_def.move` to available: the start is refused, no run and no root Task are made; with no change in the window the run starts as before |
| AC21, AC22 | canary in the Role's instruction and a tool name, scanned in events, audit rows dumped by SQL, error texts and **the host's log lines** (the log file the test rig writes) (C4); `KeyMode::Locked`: available, widened refused and nothing changed, paused, terminated, narrowed, stored-only change and `role.save` written unchained; no key store: nothing refused; the audit write made to fail leaves the state |
| AC24 | the caps test and `an_old_desktop_against_a_new_host_keeps_working` with the cap; the stored answers of `role.list`, `role.save`, `role.delete`, `workflow.list`, `workflow.get`, `task.list`, `task.watch` and `hello` (but the cap) for a Role with no record equal today's, as JSON literals captured before the change (C4); `host_proto/tests.rs` round trips of every new type with `deny_unknown_fields`, and `(PROTO, CAP_AGENT_DEFS) == (1, "agent_defs")` |
| AC25, AC34 | a scan test in `agent_defs_tests.rs` (the tests live in that sibling file, so the scan's own words are not in the files it scans): `host/tasks/agent_defs.rs` and `host/store/agent_defs.rs` hold none of `wfrun_start`, `execution_start`, `launch(`, `refuse_`; the words `AgentNotes`, `AgentDef` (as a whole word), `agent_def_get` and `agent_def_list` appear in no file of `host/` but `store.rs`, `store/agent_defs.rs`, `tasks/agent_defs.rs`, `tasks/agent_defs_tests.rs`, `server.rs` and `tests.rs`, and in particular in none of `steprun.rs`, `tasks.rs`, `tasks/engine.rs`, `tasks/orchestrator.rs`, `grant.rs`, `plan.rs` or `runtime/`. Field names are not scanned: `system_prompt` and `.notes` already exist there for other things (`runtime/mod.rs:111` `append_system_prompt`, `tasks.rs:756` the repo notes), and `engine.rs` reaches a definition only through `content_now`, whose map holds `AgentLimits` (bound fields) only; a second check: the word `content_of(` appears only in `tasks/agent_defs.rs` and `tasks/agent_defs_tests.rs` (S2) |
| decision 8 | an extension-owned Role is refused a record; an import of a bundle holding a Role whose id has a record leaves the record and the Role as they were |
| AC26, AC27, AC28, AC29 | `git diff --stat` (EM); the guide check (EM); `node scripts/release-steps.check.mjs --self` (EM); both clippy lines |

### 12.11 Security (flag: `security-reviewer` looks at the design before the build and at the commits before the push)

Decisions the analyst took, not the PM, for the reviewer to confirm:
1. **The hash binds only the enforced fields.** A stored-only change raises the version, writes an event and a stop-class row, and never voids a rule or pauses an agent (AC32). Ask: is any stored-only field read by anything in V2 (AC34's scan is the control)?
2. **A later phase that reads a stored-only field must pause** every available definition whose value there is not empty, and move the field into `AgentLimits` (4.2). The type split of decision 1 makes that move visible in review.
3. **Stored-only texts hold no secret:** bounds of 12.5, the userinfo and key-block refusal (AC31), the Desktop's notice (V2-6). Not every secret can be found; stated to the owner.
4. **A definition never widens a grant.** V2-1 enforces nothing (Gate A, AC28); a ceiling is checked with the Grant's word rules and `bypassPermissions` is refused at save. The narrowing test classes a removed `deny` entry as a widening (12.12 point 3).
5. **Events and audit rows carry no field text:** ids, versions, states and the `limitsHash` only (AC21).
6. **Who decides:** only the proven, accepted Desktop through `item_check`; `role.save` and `role.delete` of a Role with a record write a stop-class row with the fingerprint of the key their `Need::Desktop` connection proved (decision 7).
7. **IKE-335 and what V2-2 must not promise** (`HANDOFF.md:75`; the ticket itself not read): runs at the read-only level read outside their folder (`--setting-sources user` loads `additionalDirectories`, `claude.rs:185`; `--allowedTools` gets bare `Read Grep Glob`, `claude.rs:216`; the fence's deny list holds only that host's data). Until IKE-335 is fixed, V2-2 must not say or test that a ceiling's `allow` list (or a read-only permission mode) keeps a run inside the project folder, must not cite D2 ("a run reaches the project and toolchains only") for reads, and V2-6 must not word a ceiling as "chỉ đọc trong repo". V2-1's own texts (errors, the guide of AC27, the field list) say nothing about "chỉ đọc" keeping reads in a folder, and call the bound fields "bound", never "enforced" (S9). The order decided in 12.15 (IKE-335 first) closes it; V2-1 enforces nothing, so it is not blocked.
8. **The tombstone (S3, decision 9)** keeps "terminated is final" true when a Role id comes back by any path.
9. **The monitor rule's content compare (S1, decision 10)** closes an existing window of up to 5 seconds where a Role change reached a monitor rule's run.

**V2-2 must (security S10; copied into V2-2's design as its first list):**
- Before **any** stored-only field is read by anything: move the field from `AgentNotes` into `AgentLimits` (and so into the hash and `AGENT_BOUND`), and in the same step pause every available definition whose value in that field is not empty (4.2).
- For `memory` (and any other note that reaches a prompt): apply controls (1) and (2) of the B1 definitions row of `docs/product-goal-v3-security.md` (untrusted text, inside a data frame, capped).
- Pass any prompt text to the runtime as an argument or on stdin, never through a shell.
- Refuse bidirectional and zero-width characters in any note that reaches a prompt (`steprun::is_format`, used by `workflow.rs:28`); V2-1's control-character check does not catch them.
- Build the snapshot and the compose check from the map `content_now` returns, never from a second read (S2).
- Land IKE-335 first, and promise nothing of 12.11 point 7 before it.

### 12.12 Where this section changes the spec

1. **AC30 numbers (D10):** the system prompt 8192 bytes, the four other texts 2048 bytes, the rules list 16 entries of a scope and a plain name of at most 100 bytes, the ceiling lists 32 words of 128 bytes, the record 12 KiB (12.5). The analyst's 64 KiB record cannot be listed: 64 of them are 4 MiB against a 1 MiB frame.
2. **`runtimes` is dropped from the ceiling and from AC33's list.** The record's one `runtime` is the ceiling of runtimes; a list beside it is either the same or contradicts it. AC33's list is the nine paths of `AGENT_BOUND`, and the answer's flag is `bound` (in the hash now, enforced from V2-2), not "enforced" (S9).
3. **Narrowing of the never-allowed list is the reverse of the others:** the new `deny` must contain the old one; 4.2's "every list of the new value is contained in the old one" holds for `modes`, `permissionModes` and `allow`. The ceiling's model: none to a model narrows, a model to none or to another widens.
4. **`configured` is read from the fields** (decision 3); C1b happens inside a save.
5. **Names:** `agent_def.*` and the cap `agent_defs` (decision 5); AC14's grep is `grep -nE "Command::AgentDef" src-tauri/src/host/roles.rs`; AC23's file is `src-tauri/src/host_proto/agent_def.rs`.
6. **No create or delete command** (decision 4): AC3's create is `agent_def.save` with `version: 0`.
7. **AC24 (c):** only the host test gains the cap. `a_new_desktop_against_an_old_host_keeps_working` (`pty_host.rs:2745`) is not touched: V2-1 changes nothing on the Desktop (Gate A).
8. **AC10's "going"** is a `wf_run_steps` row of the Role in state `running`. A later step of the Role that is still `pending` in a run that goes does not block a terminate; what that run does when it reaches the step is V2-2's question (b).
9. **AC11:** a terminated record refuses every `agent_def.save`, stored-only fields included. `role.save` of its Role still works and raises the version.
10. **AC22's content hash** is the `limitsHash`, in the row's `outcome` (decision 6).
11. **AC31 is stricter and wider:** any URL userinfo and any token query value is refused, not only a password; the check covers every string of the record, not only the six texts; a PGP private key block counts (S5).
12. **AC13 (S3):** `role.delete` of a Role whose record is terminated keeps the record (a tombstone); a new Role with that id is refused.
13. **AC4 (S7):** an unknown key never reaches `InvalidArgs`: the frame fails to decode and the connection is dropped, nothing written; tested at serde level.
14. **AC12 and AC21 (C1):** the events carry `decider` (the key fingerprint, an id).
15. **The store step number** is the next free one at build time (33 today, 34 if IKE-335 adds a step first); AC1 and AC2 say "the new step".
16. **Monitor rule start (S1):** a content compare is added to a monitor rule's start (decision 10); a new criterion beside AC17.

**Before R1 starts, the analyst edits section 4 (this section does not), so the engineer and the reviewers test against one text.** Every AC or passage whose text must change, with the reason:
- **4.2 prose:** "runtimes" leaves the ceiling (point 2); the narrowing sentence gets the `deny` reverse and the model rule (point 3); "configured" is read, not stored (point 4); bounds of point 1; the tombstone (point 12); the field list says "bound" not "enforced" (S9); `agent.*` becomes `agent_def.*` (point 5).
- **4.7:** "a definition cannot be made available with an empty ceiling" now holds on every move to available (12.5); the bound/enforced wording (S9); the tombstone line under "Narrowing only" or Q4.
- **AC1, AC2:** the step number (point 15).
- **AC3:** create is `agent_def.save` with version 0; no create command (point 6).
- **AC4:** unknown keys at serde level (point 13); the Grant word rules by name.
- **AC8:** C1b is not a command move but happens inside the save that fills the last field (point 4); move commands name available, paused, terminated only.
- **AC9:** "`configured` is refused" becomes "a save stays draft (shown) and `available` is refused" for a ceiling with no permission mode or a budget with neither time nor cost (point 4); and `available` from paused re-checks them.
- **AC10:** "going" is a running `wf_run_steps` row of the Role (point 8); a fixer round is not covered (12.13).
- **AC11:** `role.save` of a terminated record's Role still works; `role.delete` keeps the record (points 9, 12).
- **AC12:** the event names the decider (point 14).
- **AC13:** the tombstone (point 12).
- **AC14, AC23:** `Command::AgentDef` and `host_proto/agent_def.rs` (point 5).
- **AC17:** add the monitor start compare (point 16).
- **AC21:** `decider` is an allowed id in events (point 14).
- **AC22:** the content hash is the `limitsHash` in `outcome` (point 10).
- **AC24 (c):** only the host test gains the cap (point 7).
- **AC28:** the release check anchors on SQL text, not on a step number (12.9).
- **AC30:** the real numbers (point 1).
- **AC31:** wider scope, PGP, and no `host.db` byte scan (point 11; the check dumps tables by SQL).
- **AC33:** "exactly" the nine `AGENT_BOUND` paths, without `runtimes`, flag `bound` (point 2).

### 12.13 Risks and what was not verified

- **Release freeze.** From V2-1's push until V2-2's, the release check refuses every release. Kept short by the order of 12.15 (IKE-335 first, then V2-1 and V2-2 back to back); a hotfix in that window waits.
- **Tombstones are never cleaned:** an id once terminated is gone for good (Q4 = a), and a tombstone counts against nothing (`ROLES_MAX` counts `wf_roles` only).
- **`role.save` may wait up to 5 seconds** on the key store on the connection thread, once, for a Role with a record (decision 7). Upgrade path if it shows: move both role arms off the thread.
- **Noise at first availability:** every rule that uses the Role asks again; V2-6 shows it before the click (risk of section 7).
- **Fail closed on a store error:** a rule reads void and a column start is refused until the read works again. Edge left as today: `rule_content` already gives `""` for a workflow it cannot read, so an approval taken while the read fails binds `""`; R2 makes the two approvals (`monitor_rule_approve`, `column_rule_approve`) refuse an empty content, one line each, if the engineer finds they do not already.
- **AC10 covers steps only:** `wf_run_steps` holds a stage's steps; a fix-loop round run by the Role (its `fixer`) is not a row there, so a terminate during a running fix round is not refused. Upgrade path: V2-2's start check refuses the next round of a terminated definition (its question b).
- **`redact` is broad:** a note holding `ssh://git@host/x` is refused (userinfo), as `hardened.rs:751`'s own test shows; the refusal names the field and the owner removes the user part.
- **Audit on Windows and Linux** stays unchained (V1-2, IKE-307).
- **Not verified:** the IKE-335 ticket (no shell; the facts are from `HANDOFF.md:75`, `claude.rs` not opened); `steprun.rs` (how a Role's inputs, outputs and done rule reach the prompt; V2-1 does not change it); `plan.rs`, `AgentsBoard.tsx`, `Framework*.tsx`, `framework.ts` (V2-1 touches none of them by design); that `prepare_import` reuses an identical Role without adding it to an extension's `roles` (the decision 8 test pins it); that the fake runtime is in `registry` under the name the tests use; the exact state words of `wf_run_steps` besides `running` and `pending`.

### 12.14 Split, order and checks

**Order.** After the v0.0.20 release and after IKE-335 (12.15). One `rust-engineer` on the crate, two local commits, pushed together after both reviews: **R1 then R2**. R1's store functions have no caller until R2, so both clippy lines are required green from R2. `code-reviewer` on every change; `security-reviewer` on this design before R1 and on R1+R2 before the push. QA has no task: V2-1 touches no `e2e/` or `e2e-real/` file and no screen; the manual rows go to V2-9. The EM's task E runs beside R1.

| Task | Owner | Tier | Files (nobody else edits them in V2-1) | Covers | Security |
| --- | --- | --- | --- | --- | --- |
| R1 store: the data types of 12.4 (not the commands), step 33, the store functions of 12.3, the six audit kinds and `stop_class`, the store tests | `rust-engineer` | critical | new `src-tauri/src/host_proto/agent_def.rs` (the types and the two lists; the store needs them to compile), `src-tauri/src/host_proto/mod.rs`, `src-tauri/src/host/store.rs` (step 33, `mod agent_defs;`, `wf_role_save_def`, `wf_role_delete_def` with `keep_record`, the store tests), new `src-tauri/src/host/store/agent_defs.rs` (the `WHERE EXISTS` insert, `state <> 'draft'`, the fail-whole parse), `src-tauri/src/host/audit.rs` | AC1, AC2, the store half of AC13 and AC22 | yes |
| R2 (after R1): commands on the wire, roles, server, validation, narrowing, the hash join, the role commands, every test of 12.10 but the store ones | `rust-engineer` | critical | `src-tauri/src/host_proto/msg.rs`, `src-tauri/src/host_proto/tests.rs`, new `src-tauri/src/host/tasks/agent_defs.rs`, new `src-tauri/src/host/tasks/agent_defs_tests.rs`, `src-tauri/src/host/tasks.rs`, `src-tauri/src/host/tasks/monitors.rs`, `src-tauri/src/host/tasks/engine.rs` (`wfrun_start_in`'s `bound`, `:182`, `:190`, `:232`), `src-tauri/src/host/tasks/workflows.rs` (`role_save_by`, `role_delete_by`, the wrappers), `src-tauri/src/host/tasks/column_rules/trigger_tests.rs` (`:905`, `:924-925`, `:931`, `:936`, `:948`), `src-tauri/src/host/tasks/column_rules.rs` (`:426` passes `None`; the empty-content guard of 12.13 in the approval, if missing), `src-tauri/src/host/tasks/audit_tests.rs` (`:1956` only), `src-tauri/src/host/roles.rs`, `src-tauri/src/host/server.rs`, `src-tauri/src/host/tests.rs` | AC3 to AC25, AC29, AC30 to AC34 | yes |
| E docs and release check | EM | mechanical | `scripts/release-steps.check.mjs` (12.9), `.claude/skills/release/SKILL.md` (`:15`, both pairs), `docs/guide/02-kien-truc.md` (AC27: the `agent_def.*` events, the word "agent definition"), `HANDOFF.md`, `PLAN.md` (no new decision beyond this section), V0-4 table C1 (the row of 4.2 "available to paused on a change of ceiling, budget or runtime", when next edited) | AC26, AC27, AC28 | no |

**Instructions in short.**
- **R1.** 12.3, 12.7, 12.8 (kinds and classes). Nothing whose first caller is in R2 is tested through the commands yet; the store tests call the functions. Checks: `cargo test --manifest-path src-tauri/Cargo.toml --lib store::tests`, `--lib a_database_of_a_newer_host_is_refused_and_left_alone`, `--lib audit::` (the kind tests, the `stop_class` one extended as V1-8's at `audit.rs:1316`).
- **R2.** 12.4, 12.5, 12.6, 12.8 (events), 12.10, decisions 7, 9 and 10. Compute the AC19 literal before touching `content_of`. Do not edit any caller of `role_save` or `role_delete` but the two arms of `server.rs`; a grep after the change shows the same caller list as decision 7. Keep `Role`, `Workflow`, `Grant`, `ErrorCode`, `PROTO`, `ext_apply`, `wf_apply` and the monitor's and column rule's own behaviour. New words through `tr(vi, en)`; no `unwrap` on store or client input. Checks: `--lib agent_defs`, `--lib monitors`, `--lib column_rules` (unedited tests pass, `trigger_tests` with its edited lines), `--lib reactions`, `--lib items_tests`, `--lib engine_tests`, `--lib roles`, `--lib workflows`, `--lib an_old_desktop_against_a_new_host_keeps_working`, `--lib host_proto`, `--lib audit_tests`, `--lib store::tests`; `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`; `cargo clippy --manifest-path src-tauri/Cargo.toml --no-default-features --lib --bin iketerm-host -- -D warnings`.
- **E.** `node scripts/release-steps.check.mjs --self` exits 0; `node scripts/release-steps.check.mjs` fails on main once R1 lands and passes once V2-2's step lands; the release skill names both pairs; `node scripts/glossary.check.mjs`; the competitor grep of AC27.
- **Not run by anyone in this step:** any e2e, `npm run check` (CI), a real older host (AC2 manual), the real Keychain (V2-9).

### 12.15 Order (decided, no question for the PM)

**QA1 is closed without asking the PM.** The PM already ordered v0.0.20 first and IKE-335 before V2-2. The EM took option (a) on 2026-12-15: **v0.0.20, then IKE-335, then V2-1 and V2-2 back to back.** This keeps the release freeze of 12.13 as short as it can be. If IKE-335 adds a store step, V2-1's step is 34 (12.9 and 12.12 point 15 already allow for that). Options not taken:
- (b) V2-1 straight after v0.0.20: the freeze would include IKE-335.
- (c) Keep V2-1 local until V2-2: this goes against "push when verified".

### 12.16 Revision after the design reviews (2026-12-15)

Code review (1 Blocker, 3 Major, 5 Minor) and security review (0 Blocker, 3 Major, 6 Minor), all applied:
- **C1 (Blocker):** the events `agent_def.saved`, `.moved` and `.deleted` carry `decider`; tested with AC12 (12.5, 12.8, 12.10).
- **C2:** `role_save_by` and `role_delete_by` are new; `role_save` and `role_delete` stay as wrappers, so no test caller changes (grep in decision 7).
- **C3:** the analyst's list in 12.12 now names AC1, AC2, AC3, AC4, AC8, AC9, AC10, AC11, AC12, AC13, AC14, AC17, AC21, AC22, AC23, AC24 (c), AC28, AC30, AC31 and AC33, plus 4.2 and 4.7.
- **C4:** new tests for the AC12 event decider, the AC24 (b) stored answers of `task.list`, `task.watch` and `hello`, and the AC21 log lines.
- **C5:** the AC31 test dumps tables by SQL and scans no `host.db` bytes.
- **C6:** `trigger_tests.rs:925` is listed. `RunMode` is sorted by `as_str()` and `SkillRef` by `(scope, name)`.
- **C7:** the release check anchors on the SQL lines `CREATE TABLE agent_defs` and `ALTER TABLE executions ADD COLUMN agent_version`, never on a comment or a step number. The step number is decided at build time. `release/SKILL.md:15` is added to task E.
- **C8:** the signer is taken before `lib()`, and `item_decider(key)?` is used in both decision 7 and 12.4.
- **C9:** `\r\n` becomes `\n` before validation and hashing, and error texts say bytes.
- **S1:** a monitor rule's start compares the approved content in `wfrun_start_in` (decision 10, with a test).
- **S2:** `content_now` returns the hash and the map, and `content_of` is private.
- **S3:** a terminated record stays as a tombstone (decision 9; AC13 changes).
- **S4:** in force means `state <> 'draft'`, and a parse error fails the whole read.
- **S5:** the secret check covers every string of the record, and PGP key blocks count.
- **S6:** the create is a `WHERE EXISTS` insert.
- **S7:** an unknown key is tested at serde level (AC4 reworded).
- **S9:** the flag is named `bound`, and V2-1 texts say nothing about "chỉ đọc".
- **S10:** the "V2-2 must" list is in 12.11.

Not applied: none.

## 13. Step V2-2 in full: enforcement of the definition on runs

**Status: decided Q6 to Q13, design revised (2026-12-16).** The design is section 14, revised after both design reviews (14.16), and it is applied to this text (14.13 a to z). The PM answered Q6 to Q13 on 2026-12-16, all as recommended (13.11); the criteria are final (AC37 to AC77, 41 in all). **Everything is decided; nothing is open for V2-2.**

Written 2026-12-16 by the analyst for IKE-338, after V2-1 was built (`src-tauri/src/host/tasks/agent_defs.rs`, `host/store/agent_defs.rs`, store step 33). It follows the form of section 4. Sections 1 to 12 are not edited, except one pointer in the V2-2 row of 3.1; 13.6 lists every criterion and sentence of them that this step changes.

### 13.1 Goal

The host enforces, on every run of a Role whose definition exists, the nine bound paths that V2-1 stores (the runtime, the ceiling's tools allowed, tools never allowed, permission modes, run modes and model, and the budget's turns, cost and time). The owner's words are in the plan (`docs/product-goal-v3-plan.md:42`): "Role becomes a versioned Agent Definition with a permission ceiling and a budget", and in the ticket row of this spec: "Compose check: definition ceiling and Grant and run settings; refuse on widening" and "executions.agent_id, agent_version". After this step: a lần chạy of a Role records the definition and version it ran under; the run's effective permissions are the narrowest of the definition's ceiling, the Grant and the run's own settings; a request that is wider than the ceiling is refused and never trimmed; only an available definition starts a run; a pause or a terminate refuses new starts and never cuts a run that is going; and the Tauri layer carries the definition commands of V2-1 for the first Desktop caller. There is **no Desktop screen** (Gate A, V2-6) and no file under `src/` changes. Why now: V2-1 stores a ceiling that nothing enforces, and section 3.3 says no release may hold V2-1 without this step.

### 13.2 Today (read in this session, `file:line` of the tree at commit c7b50924 plus the working tree; nothing was run)

- **One funnel starts a quy trình.** `wfrun_start_in` (`host/tasks/engine.rs:198`) is the one place every start of a workflow passes. Its callers: the Desktop's `wfrun.start` (`wfrun_start`, `wfrun_start_item`, `:165`, `:187`), the monitor rule (`monitors.rs:452`, with the approved content as `bound`), the column rule (`column_rules.rs:430`, with its link), a queued proposal approved from the local API (`api.rs:510`), an approval from the phone (`phone_ops.rs:786`), and an extension's reaction (`reactions.rs:556`). The last three reach it through `wfrun_start_by` or `wfrun_start_with`. The callers are pinned by a test at `switch.rs:981-985` (the names `wfrun_start_by`, `wfrun_start_with`, `wfrun_start_in`, `wfrun_start_item` and the files that call them).
- **The start reads the Roles once and checks the approved content once** (`engine.rs:229-242`): `content_now` hashes workflow, Roles and the bound fields of every in-force definition and returns the map it hashed. **Only a rule start has an approved content to compare** (`bound`, or the column rule's link). A start by hand has none, so with today's code a read error is invisible to it: `content_now` answers `("", empty map)` on a store or parse error (`agent_defs.rs:281-287`), and an empty map is also the answer for "no definition". That is the one fail-open place this step closes (AC45).
- **The map holds limits only.** `agent_limits_in_force` (`store/agent_defs.rs:125`) returns `AgentLimits` for every record whose state is not `draft`. It carries no state and no version, and V2-1 does not read a draft at all. The record's state and version come only from `agent_def_get`, which a scan test bans from `engine.rs` (AC34). **The start read of this step (14.3) replaces it: it carries id, version, state and the bound fields, and it parses every record, a draft included. A draft whose stored JSON is broken fails the start read of every workflow that uses its Role (fail closed); V2-1 ignored such a draft.**
- **A run's steps start later, one Task each.** Every step and the fix-loop fixer go through `launch_task` (`engine.rs:1134`) and `start_run` (`tasks.rs:659`, Purpose `Step`, `engine.rs:1193`). `RunCtx` (`engine.rs:50`) is kept in memory; a host restart ends a going run as failed (`lose_run`, `:1037`). The snapshot written at start holds the workflow and the Roles (`:282`); `wfrun_resume` (`:390`) rebuilds the run from that snapshot through `run_ctx` and does **not** pass `wfrun_start_in`, so a resume meets no definition check today.
- **Starts that name no Role.** `execution.start` (`tasks.rs:430`, Purpose `Plain`), the proposal run (`tasks.rs:834`), the steps of a Plan (`orchestrator.rs:360`; `host_proto/task.rs:282` `Step` has no role field; `plan.rs` has no mention of a role), a sub-task (`subtask.rs:116`: **the sub-task of a step whose parent Execution names a definition is not Role-less after step 34**, AC77), the phone's chat answer (`claude_reply`, `phone.rs:320`) and a terminal session (`start_terminal`, `tasks.rs:461`). The `agent` of an `ExecutionStart` is a repo agent's name, not a Role.
- **The Grant's compose** (`host/grant.rs:95`): an empty `allow` of the Grant lets the run's own list through; a run's allowed tools are cut to the Grant's, refused only when nothing is left; limits are the smaller of the two; a mode or a model outside is refused; an empty permission-mode list reads as `default` only. V2-2 does not change any of it for a Role with no definition.
- **How a run's settings reach the process.** `start_run` builds a `RunRequest` from the effective permissions, limits and model (`tasks.rs:729-747`); `claude::build` (`host/runtime/claude.rs:174`) turns them into `--permission-mode` (`dontAsk` for none or `default`; `auto` and `bypassPermissions` refused, `:210-222`), `--allowedTools`, `--disallowedTools` (`:249-255`), `--max-turns` and `--max-budget-usd` (`:284-292`). **The time limit has no flag**: it is the adapter's own timer (`:841`). The headless step prompt comes from `steprun::step_prompt` (not read).
- **What a refusal looks like today.** A hand start returns the error to the Desktop. A step that is refused before its Task is made becomes `Launch::Failed(text)` and the step fails with that text as its note (`engine.rs:1136-1138`, `:1213`). A column rule's refusal is stored as `{item, reason word, at}`: the word comes from `rule_word` (fixed texts, `store/column_rules.rs:67-80`) and `stop_of` (`column_rules.rs:73`), and any text that is not one of them becomes the word `failed`. **The Desktop's list of reason words is closed** (`src/lib/columnRules.ts:84-113`): an unknown word is shown as "host không bắt đầu được lần chạy". A monitor rule's refusal is its `lastError` text.
- **Approving a rule.** A column rule's approval carries `approvalHash` and is refused when it is not the hash the host computes now (`column_rules.rs:180-203`, `:117`). A monitor rule's approval is `monitor.rule_approve` with `IdRef { id }` only (`msg.rs:239`, `:849`; `monitors.rs:481-507`), and today's Desktop sends only the id (`pty_host.rs:465`, `:1614`, `src/lib/hostMonitors.ts:308`). `rule_hash` (`monitors.rs:222-233`) hashes **every field of `HostMonitor` that is not on its removal list**, so a new field on `HostMonitor` would change every stored rule hash and void every approved monitor rule at the upgrade unless it is put on that list.
- **The Tauri layer.** `viec` and `viec_ready` (`pty_host.rs:572-615`) check the cap, refuse a remote host and map a missing cap to `host_too_old` with a text in the app language; commands are listed in `lib.rs:380-384` and in the name list test at `pty_host.rs:3232`. Nothing forwards `agent_def.*` yet (V2-1, Gate A).
- **What V2-1 left, found in the code and not in section 12:** `TOMBSTONES_MAX` is 32, and `role.delete` of a terminated agent's Role is refused beyond it with "đã có quá nhiều agent chấm dứt mà Role đã xóa; hãy giữ Role này" (`store/agent_defs.rs:59`, `tasks/agent_defs.rs:495`); this step leaves it as it is. A move to terminated replaces the stored-only texts with empty ones (`agent_def_move`, `:416`). `agent_def_list` fails whole with `Internal` when any one record cannot be read (`:292`), and `agent_def_move` and `agent_def_save` parse the stored record first (`:330`, `:388`), so **a record whose stored JSON cannot be read cannot be repaired, terminated or deleted** from the Desktop today (AC61). `filled()` (`:200`) does not require a run mode, so a definition with `modes: []` can be made available and then refuses every headless step (AC50).
- **IKE-335 has landed** (commit 76b2917d: read rules in `--settings`, `dontAsk`, strict MCP). The ticket itself was not read.

**What a cancelled or failed run leaves in `wf_run_steps` (read 2026-12-16).** `wfrun_cancel_marked` (`store/switch.rs:276`) changes only `wf_runs`; then `wfrun_end` (`engine.rs:550-578`) sets every step that has not ended to `cancelled`, or to the state its Task reached, and the stage to `cancelled`, **except** when the run row cannot be read (then the steps keep their state). `fail_run` (`:1022`) and `lose_run` (`:1037`) mark later stages' steps `skipped`, and `lose_run` marks every unended step failed or skipped; whether a pending step of the failing stage itself is always set was not established. So a `pending` or `running` row can remain under a run that is not going. **AC60 therefore counts only steps of runs whose state is `running`**, which is exact whatever an ended run leaves.

**Read since (the design, 14.10):** the stock `FakeAdapter` does **not** record the `RunRequest` it gets; the recording adapters of `engine_tests.rs` (`Canned`, `Looped`) do, and AC57 uses one.

**Not checked.** `host/tasks/api.rs`, `phone_ops.rs`, `reactions.rs` (only the lines that call the funnel); `steprun.rs` (how a Role's text reaches the prompt); `src/components/*`; the remote-host path of `monitor.rule_approve`. No test was run.

### 13.3 What changes (behaviour, in the form "what", never "how")

**The start read.** Before a start, the host reads, **once**, for every Role the workflow uses (steps and fix-loop fixers), the definition as it is: Role id, version, state and the bound fields. This one read is hashed for a rule's compare, checked for availability, composed with the request, written into the run's snapshot, recorded on each Execution and turned into the flags of each process. **No later step of the same run reads a definition again** (AC55). A draft or configured record is read and parsed for its state too (it is not in the hash). A record that cannot be read (**a draft included**: a draft whose stored JSON is broken fails the read of every workflow that uses its Role), a state word the host does not know, or a store error, is an **error of the read, not an empty result**, and refuses the start whoever asks, by hand included (AC45).

**Which starts are checked.**

| Start | Reaches | Checked |
| ----- | ------- | ------- |
| Desktop `wfrun.start`, with or without a Việc | `wfrun_start_in` | at the start, all Roles of the workflow |
| Monitor rule start | `wfrun_start_in` | same, after the content compare |
| Column rule start | `wfrun_start_in` | same, after the content compare |
| A proposal approved from the API queue; an approval from the phone or the chat; an extension's reaction | `wfrun_start_in` through `wfrun_start_by` or `_with` | same, **when the start happens, not when the proposal was queued** (a queued item waits unchanged; a paused agent refuses it when it is approved, and the item goes back to `pending` to wait again, AC42) |
| `wfrun.resume` | does not reach the funnel | its own check (AC44) |
| Each later step and each fix-loop fixer | `launch_task` then `start_run` | the compose is repeated from the start read, never a new read (AC53, AC55); a Role missing from the run's map fails its step and a Task with a run link and no pin is refused (AC76) |
| A sub-task of a run step, approved | `subtask_approve` then `start_run` | through the check when its parent Execution names a definition (AC77): the record is read at the approval, must be `available`, and the request must be inside the ceiling; a refusal goes back to `pending` |
| A bound repo agent | `claude::build` | a step of a Role with a definition whose repo agent does not inline is refused in `build` too (AC74) |
| `execution.start`, proposal run, Plan steps, a sub-task of a parent that names no definition, terminal session, the phone's chat answer (`claude_reply`) | `start_run`, `start_terminal` or the chat path with no Role | none: they name no Role, so no definition applies (AC46); a scan test keeps the list closed |

**Availability (C1).** Only `available` starts. For a Role with a definition, `draft`, `configured`, `paused`, `terminated` and a tombstone each refuse the start, before anything is written (no Task, no lần chạy, no run row, no gate, no audit start row, AC43; the one exception is a `changed` found in the run's own transaction, whose root Lượt giao is made and then cancelled, AC56). A Role with **no record** is unchanged (decided, section 1.2 and 4.2; AC40). The kill switch and the fence refusals come first, as for any start (`refuse_unattended`, `engine.rs:206`). The refusal is whole: a workflow with five Roles of which one is paused does not start (the question b of 5.2 for V2-2, taken as a default in D24: a run that could not finish is not made, as `engine.rs:273-280` already refuses a run whose steps the Grant would not allow).

**Texts of a refusal** (app language through `tr(vi, en)`; existing error codes only, no new `ErrorCode`; the Role id is the Role's plain id; no tool word, model name or path, as AC21; the one place a word is named is the owner's own Desktop answer, last row and AC73):

| Cause | Code | Vietnamese | English |
| ----- | ---- | ---------- | ------- |
| draft or configured | `Forbidden` | agent «{role}» chưa Sẵn sàng nên chưa bắt đầu được lần chạy | agent {role} is not available yet, so no run starts |
| paused | `Forbidden` | agent «{role}» đang Tạm dừng nên chưa bắt đầu được lần chạy | agent {role} is paused, so no run starts |
| terminated or tombstone | `Forbidden` | agent «{role}» đã Chấm dứt nên không bắt đầu được lần chạy | agent {role} is terminated, so no run starts |
| a request above the ceiling (a start, a step, a sub-task) | `InvalidArgs` | lần chạy xin vượt trần của agent «{role}»: {mục}{vị trí} | the run asks for more than the ceiling of agent {role}: {field}{position} |
| a bound repo agent that cannot be inlined, or a ceiling model beside a bound repo agent | `Forbidden` | agent «{role}» gắn với một agent của repo mà host không đọc được tệp, hoặc trần của nó đặt mô hình bên cạnh agent đó; lần chạy không bắt đầu | agent {role} is bound to a repo agent whose file the host cannot read, or its ceiling sets a model beside that agent; no run starts |
| record unreadable | `Internal` | định nghĩa của agent «{role}» không đọc được nên chưa bắt đầu được lần chạy | the definition of agent {role} cannot be read, so no run starts |
| store error (no Role can be named) | `Internal` | định nghĩa agent không đọc được nên chưa bắt đầu được lần chạy | the agent definitions cannot be read, so no run starts |
| record changed during the start | `Exists` | định nghĩa đã đổi; hãy xem lại (the text of V2-1) | the definition changed; look again |
| a rule over the ceiling, at its approval (a Desktop-only answer: the word is added) | `InvalidArgs` | quy tắc xin vượt trần của agent «{role}»: {mục}{vị trí} «{từ}» | the rule asks for more than the ceiling of agent {role}: {field}{position} «{word}» |

`{vị trí}` / `{position}` exists only for the two tool lists (allowed tools and never-allowed tools): " (mục {n})" / " (item {n})", where `n` counts from 1 in the request's own list. **The word `{từ}` is named only in the answers of the three Desktop-only commands `monitor.rule_approve`, `column_rule.approve` and `agent_def.save`** (the owner's own data returned to the owner; PM Q13 = a, 13.11). **Every other channel carries the fixed text above, which names the Role, the list and the position and never the word**: a start (a hand `wfrun.start` included), a step note, a sub-task refusal, an event, an audit row, a host log line, a monitor rule's `lastError`, the card's line, the phone page, an extension's reaction and every refusal at run time with no one waiting (AC73). The seventh reason, `agent_file`, has the card word `agent_ceiling`.

`{mục}` is one of these labels, one for each bound path (the event carries the path itself): `runtime` runtime; `ceiling.modes` loại chạy; `ceiling.model` mô hình; `ceiling.permissionModes` chế độ quyền; `ceiling.allow` công cụ được phép; `ceiling.deny` công cụ không bao giờ được phép; `budget.maxTurns` số lượt; `budget.maxBudgetUsd` chi phí; `budget.maxSeconds` thời gian.

**Where the owner sees a refusal.**
- A start by hand: the error returns to the Desktop that asked, with the fixed text above (list and position, never the word).
- A monitor rule: its `lastError` holds "the run did not start: {fixed text}". It looks at its agents once before it asks the key store, so a paused agent does not make the key store wait on every pass; that look writes its event **once for each change** of `(Role, reason, version)`, not on every pass (AC65).
- A column rule: the card's refusal line holds a fixed reason word. The host gives two new fixed words for these causes: `agent_off` for "the agent is not available" (draft, configured, paused, terminated, unreadable) and `agent_ceiling` for "over the ceiling" **and for the seventh reason `agent_file`** (PM Q9 = a, AC71; the card says "vượt trần" for both, no `src/` change); a `changed` stays the word `failed`. The word comes out of the start as a typed error, never out of the localised text. An older Desktop, and every Desktop before the screens of V2-6, shows its generic line "Quy tắc không chạy: host không bắt đầu được lần chạy" for a word it does not know (`columnRules.ts`, `asReason`), which is safe and not specific. This step changes no file under `src/`.
- A step that reaches `launch_task` fails as a step with the same text as its note (but by PM Q7 = a a started run is never refused at a later step, so this only happens for a step whose start read was not the run's, which cannot occur: AC53).
- An approval that is refused because a rule is over the ceiling (AC52), and a save of a definition whose ceiling `claude` could not run (AC75): the error returns to the Desktop that asked, with the text above **and the word and its position** (the only places the word is shown, Q13); no event, nothing stored.
- A request waiting in the API queue, **a phone approval** and a sub-task proposal: each goes back to `pending` for any refusal because of a definition (with the fixed text as its note), to be approved again once the agent is available (AC42, AC77); it is not marked `failed`. Only a person approves again, so nothing loops by itself.
- An event `agent_def.refused` in the log for every start refusal, from any path (AC65); the event of a store error has no Role id.

**The compose check.** The result is the narrowest of the three layers, built from the start read. The definition's layer is new and is **not** today's reading of an empty list. The ceiling is a cap and never a gift: **a definition never adds a tool, a mode or a limit that the run would not have had**; it refuses or it lowers. **The order is fixed:** the run's own request is what was asked (the run's or rule's settings, with the MCP tool names an extension adds to a step and the Role's own model and effort), and it is checked against the ceiling **before** the Grant; a request outside is refused (13.3 table). Then the Grant applies as today (its cut of a tool list, its folder rule, its gate, its refusal of a mode, a model or a runtime). **After the Grant, a step with a definition never keeps the Grant's own allowed list when the request named none** (decided, PM Q12 = a, 2026-12-16): the Grant only cuts for such a step, it never adds. The owner names the tools in the run or in the rule. This is a visible change for people who give a Role with a definition a Task Grant (13.6, 13.9). A Role with no definition keeps today's `compose` byte for byte, including the Grant's fill. Comparison of words is by exact text, letter for letter: the host does not judge whether one rule pattern is narrower than another, so a pattern that is narrower than a ceiling word is still outside the ceiling.

| Path | Request absent | Request inside | Request outside (refused, naming the path) |
| ---- | -------------- | -------------- | ------------------------------------------ |
| `runtime` | the run's runtime is `claude` when none is named (as today) | equal to the definition's runtime | any other runtime (one runtime for the whole run: a workflow whose Roles name two runtimes is refused at its start) |
| `ceiling.modes` | the step's mode is headless (every step of a workflow is) | the mode is in the list | the mode is not in the list; **an empty list is outside for every mode** |
| `ceiling.model` | the ceiling's model stands when it names one; else the Role's own model and effort stand, as today | the same word as the ceiling's, or the ceiling names none | a different word, whether the run names it or the Role does |
| `ceiling.permissionModes` | the mode is `default` (sent as `dontAsk`, as today) and `default` must be in the list | the mode is in the list | not in the list; **an empty list is outside**; `bypassPermissions` and `auto` are outside every ceiling (the adapter refuses both: `claude.rs:210-222`) |
| `ceiling.allow` | no tool: the effective list is empty, nothing is added, **the Grant's own list included** (PM Q12 = a) | every requested word is letter for letter a word of the list | any requested word not in the list, or in `ceiling.deny`; **an empty list is outside for every word** |
| `ceiling.deny` | the ceiling's words are in the effective never-allowed list | (a request to deny more is always fine) | not applicable: a request cannot widen a deny list; a request to allow a word the ceiling denies is outside `ceiling.deny` |
| `budget.maxTurns` | the ceiling's value is the effective one; none if the ceiling has none | at most the ceiling's value | above the ceiling's value |
| `budget.maxBudgetUsd` | as turns | as turns | as turns |
| `budget.maxSeconds` | as turns | as turns | as turns |

The effective limit is the smallest of the layers that name one. **The budget is per lần chạy**, that is per step's Execution (a fix round and the fixer are Executions too), not per quy trình: a workflow of four steps may spend four times the cost cap.

**What reaches the process.** The effective permissions, model and limits become the `RunRequest` of the step: turns and cost reach the process as `--max-turns` and `--max-budget-usd`; the time reaches the adapter as the request's `max_seconds` (its timer), so it is checked on the request and not on the argument list. A definition adds **no text to a prompt**: the Role's text, the system prompt and every stored-only field are untouched; the prompt and `append_system_prompt` of a step are byte-equal to a Role with no definition (AC58).

**Pause, terminate, and the lần chạy that is going** (decided, 4.2: "never cut"; the part left open was Q7, answered). A pause or a terminate refuses new starts only. A running step is not stopped. **Decided (PM Q7 = a, 2026-12-16):** a run is judged once, at its start, from the start read; its later steps and its fix-loop fixer launch under the limits of that read, even when the definition has been paused or narrowed since. A **terminate** is refused while a run that is going (`running`) has a stage that is not finished and whose steps or fixer name the Role, read from the run's own snapshot: while a fixer runs, the stage's step rows read `succeeded` and run again after it, so the step rows alone would miss a Role that is about to run. A snapshot that cannot be read counts as busy (fail closed: the owner cancels the run). **A terminate is also refused while any step row of the Role is `running`, under any run (the V2-1 check, kept): so a stale `running` row under a run that has ended still blocks it. That is fail closed (EM ruling, 2026-12-16): the owner cancels or deletes the run, or the host's own clean-up ends the row; V2-1 behaved so too.** A failed or cancelled run whose rows are `pending` or ended does not block it (a resume is a start and is checked again, AC44). This **supersedes AC10**, which counts running steps only and left the pending step and the fixer as known gaps (12.13). The owner who wants everything to stop uses the kill switch (V1-7) or cancels the run.

**One record that cannot be read.** `agent_def.list` answers every record it can read and, in a separate list, the Role id and the version of each one it cannot (the version is an integer column that reads even when the JSON does not, and the terminate needs it for its version compare); one bad record no longer hides the others (AC61). A record that cannot be read has one way out: `agent_def.move` to `terminated` works on it, replaces its limits by a value that allows nothing, writes the audit row of a termination, and from then on the record reads normally (a tombstone): its rules read void, its starts are refused as terminated, and the start read no longer fails. **The exception is a broken record whose stored state is a draft** (only its JSON is broken): the same move seals it back to an empty **draft**, not to a tombstone, with the audit row of a save, so that its Role can be saved and deleted again (a tombstone would keep the Role id for a record that never ran). A state word the host does not know is sealed to a tombstone. Every other change of an unreadable record (save, available, paused) is refused with the unreadable text.

**One check of the ceiling's words, and a bound repo agent.** The words of a ceiling (the model's characters, the permission modes, each tool word, each allowed word being one rule) are checked by **one** function that the save of a definition (with no folder), the start and the approval (with the run's or the rule's folder) and the building of the process command all share, so a ceiling that the save accepted cannot be refused later by the process for a word, a mode or a model (AC75). A record saved before this step is checked at its next save and at every start. A Role with a definition whose bound repo agent cannot be read by the host (no file, a link, a file over 64 KiB, an empty body, bad front matter) is refused at the approval, at the start and again at the building of the step's command (the file may be deleted after the start), and so is a ceiling that names a model **beside** a bound repo agent (how the command line resolves the two is not measured): reason `agent_file` (AC74). A Role with no definition is unchanged.

**Approving a monitor rule on its content** (wire change). A monitor rule shown by the host carries `approvalHash`, computed as a column rule's is (the rule's own hash and the content hash of its workflow, Roles and bound fields). `monitor.rule_approve` may carry `approvalHash`; when it does, the approval is refused unless it equals the hash computed now ("quy tắc đã đổi từ lúc bạn xem, hãy xem lại rồi duyệt", the text of the column rule). When it is absent, the approval is exactly today's (**decided by the form of this step: it changes no file under `src/`, and today's Desktop sends the id only**; PM Q10 = a, 2026-12-16: the field stays optional). A new cap in `hello` (`monitor_rule_hash`) says the host checks it; a Desktop sends the field only to a host that lists the cap, because an older host ignores an unknown field of `IdRef` and would approve with no check. Adding the field to `HostMonitor` **must change no stored rule hash** (AC63).

**The Tauri layer.** V2-2 carries the forwarding of `agent_def.list`, `agent_def.save` and `agent_def.move` (section 3.1): three commands registered like `host_column_rule_*`, each checking the cap `agent_defs`, local host only, `host_too_old` text when the cap is missing, no caller in `src/` (Gate A). Without a caller they are dead code that a Rust test exercises against the fake host link; the first caller is V2-6. `host_monitor_rule_approve` gains an optional `approvalHash` argument that today's caller leaves out.

**Events and audit.** Refusals: one event `agent_def.refused` with the Role id, the version read (when read), a fixed reason word (`not_available`, `paused`, `terminated`, `ceiling`, `unreadable`, `changed`, `agent_file`), the bound path and the position in the list for a ceiling refusal, the workflow id and the decider's string (`desktop`, `rule:<id>`, `extension:<id>`, and so on). No field text, no tool word, no model name, no path, **no word of a request** (Q13). A monitor rule's look writes its event once for each change of `(Role, reason, version)`. A refusal writes no audit row (it opens nothing, like `unattended.refused`). Starts: the audit transaction of a run's start (and of a resume) also holds **one row per definition the run uses**, kind `agent_def.run`, decider = the start's decider, target = the Role id, `rev_after` = the version read, outcome = the `limitsHash` (the audit table gets no new column). So the pair (Role id, version) of a run is observable in three places: its snapshot (all Roles), each Execution (`agent_id`, `agent_version`) and those audit rows.

### 13.4 Stories (V2-2, owner's view)

- As the owner, I make an agent available and every run of it stays inside the tools, modes, model and budget I gave it, whoever starts the run, so that a rule at night cannot do more than I approved.
- As the owner, I see a refusal that names the agent and the one thing that was too much, so that I know whether to change the rule or the agent.
- As the owner, I pause an agent and nothing new starts for it, while a run already going finishes, so that I never lose half a job.
- As the owner, I terminate an agent only when no run still needs it, so that no run reaches a retired agent.
- As the owner, I approve a monitor rule on what I saw, so that a change of its agent between my look and my click is caught.
- As the owner of a Role with no definition, I notice no change at all.
- As a reviewer, I find on every lần chạy and in the audit record which definition and version it ran under.
- As the owner of an older Desktop, I notice nothing wrong on a newer host.

### 13.5 Acceptance criteria

Checks are Rust tests named by the engineer (`cargo test --manifest-path src-tauri/Cargo.toml --lib <name>`), one per criterion unless another check is named, each on a temporary data folder with a fake key store, no keychain, no sleep, the fake runtime. They run on the three CI legs. `agent_defs`, `engine`, `monitors` and `column_rules` suites are the neighbours to run.

**Store and record**

- AC37: store step. One new numbered step, **the next free one at build time (34 today: `MIGRATIONS` ends at step 33, `store.rs:444-462`)**, nullable columns only, no shipped step edited. It adds `executions.agent_id` and `executions.agent_version` (`ALTER TABLE executions ADD COLUMN agent_id TEXT;` and `ALTER TABLE executions ADD COLUMN agent_version INTEGER;`), **each statement at the start of a line of its own** (the release check of AC28 anchors on `^\s*"?ALTER TABLE executions ADD COLUMN agent_version `), and it **raises the store floor to its own number** (a run's snapshot now holds a ceiling that a resume enforces; an older host would resume without it). Check: a store test opens a store made by the code before (the style of V2-1's AC1 and AC2): `user_version` rises by one, every earlier row is unchanged, both new columns are NULL for old rows, the floor row equals the step, and a host of one step fewer refuses the store; the existing `a_database_of_a_newer_host_is_refused_and_left_alone` is unedited. EM check: `node scripts/release-steps.check.mjs --self` exits 0 and the script on the tree holding V2-1 and this step passes. A real older host is **manual** (V2-9).
- AC38: each Execution names its definition. An Execution made for a step (or the fixer) of a Role whose definition is available holds `agent_id` = the Role id and `agent_version` = the version of the start read; the Execution of a Role with no record holds NULL in both; a run with two Roles records each Role's own pair; **a step that starts later, and the fixer, record the version of the start read, not the version now**. The wire `Execution` carries `agentId` and `agentVersion` only when set. Check: a Rust test with a workflow of two Roles and a fix loop, a `role.save` and a pause between the steps (the later steps still record the first pair), and a Role with no record.
- AC39: the run's snapshot holds the definitions. The snapshot written at start holds, for each Role used that has a definition, its id, version and bound fields, and for the Roles with none, nothing; a run of Roles with no definition has a snapshot **byte-equal** to today's (a literal captured before the change). The audit transaction of the start holds one `agent_def.run` row per definition used (decider, Role id, version, `limitsHash`), and none for a Role with no record. Check: Rust test reading the snapshot, `wf_run_steps`/`executions` and `audit_log` by SQL.
- AC40: a Role with no record is unchanged. For a workflow whose Roles have no record, the answers of `wfrun.start`, `wfrun.get`, `wfrun.list`, `task.get`, `task.list`, `task.watch`, the stored snapshot, the effective request of each step and the argument list that `claude::build` makes from it are equal to literals captured before the change. **The literals of AC40, AC54, AC63 and AC68 are captured in a first commit, on the current code, before any other change of this step** (step A0 of 14.15: snapshots, answers, `claude::build` argv and a stored monitor `ruleHash`; ids, times and folders masked, and on Windows the `\\?\` prefix and backslashes normalised), so a literal never comes from the code it tests. Check: Rust test with stored literals (the style of V2-1's AC24 b and AC19).

**Availability and the start paths**

- AC41: only available starts. For a Role with a definition in each of the stored states draft, configured (a draft with its fields filled), available, paused, terminated, and for a terminated record whose Role was deleted and whose id is used by a Role brought back by `workflow.import` or an extension, `wfrun_start_in` starts only for `available`; each other state is refused with the text and code of 13.3 and writes no Task, no Execution, no run row, no gate and no audit start row. Check: one table-driven Rust test over the six cases.
- AC42: every start path is checked. For each row of the table in 13.3 that reaches the funnel (a hand start with and without a Việc, a monitor rule, a column rule, an approved queued proposal, a phone approval, an extension's reaction) one test shows a paused definition refuses the start with nothing written and an available definition starts. The proposal case **and the phone case** also show the request back to `pending` after the refusal (not `failed`), with the fixed text as its note, and a start once the agent is available; this needs one change in the queue's own code (`api.rs:520`: a request goes back to `pending` for `InvalidArgs` today, and now for every refusal because of a definition as well) and one in the phone's (`phone_ops.rs:805-811`, an arm before the one that marks it `failed`), without which a paused agent ends the request `failed`. Check: one Rust test per path.
- AC43: order and nothing written. With the kill switch on, the refusal is the switch's; with an unfenced host and no permission to run unfenced, it is the fence's; only then the definition's. A start refused for any cause found **before the root Lượt giao is made** (not available in any state, unreadable, over the ceiling) leaves the count of rows of `tasks`, `executions`, `wf_runs`, `gates` and `audit_log` unchanged. A `changed` found later, in the run's own transaction, is AC56. Check: Rust test over the three orders and a row count.
- AC44: resume is a start. `wfrun.resume` of a failed or cancelled run reads the definitions again once, and is refused when a Role of the stages it would run again has a definition that is not available (the texts of 13.3), when a definition has been created for a Role the run began without, or when the **bound limits** of any definition differ from the limits the snapshot kept ("định nghĩa đã đổi từ lúc lần chạy bắt đầu; hãy bắt đầu lại" / "a definition changed since the run began: start it again", `Exists`, the precedent of `engine.rs:444`). **The comparison is on the limits, not on the version**: a `role.save` raises the version and changes nothing the run ran under (the resumed steps run the Role text the snapshot kept), so it does not refuse a resume. The Roles checked are those of the stages that run again, so a paused Role of a stage that succeeded does not refuse it. A resume that passes records on the Executions it makes **the version the run began under** (from the snapshot, the version the run's own earlier Executions hold), and writes one `agent_def.run` row per definition whose `rev_after` is **the version now** (the audit row says what was checked now, the Execution says what the run ran under). A run made before step 34 has no definitions in its snapshot and resumes only when none of its Roles has a record now. A read error on resume is the unreadable refusal, never "no definition". Check: six Rust tests: paused, terminated, limits changed, version raised by a `role.save` only (passes), new definition, and a pass; the pass case reads `agent_version` = the snapshot's version on the new Executions and the version now in the audit row.
- AC45: **no start fails open.** When the start read fails (a store error, or **any** record of a Role of the workflow whose stored JSON cannot be parsed, **a draft included**, or a state word the host does not know), **every** start is refused with the `Internal` text of 13.3, a start by hand included, and nothing is written; the same read error is never taken for "no definition". The text of a record that cannot be read names the Role; the text of a store error names none, and its event has no `role`. Check: Rust test that corrupts one row by SQL (once an in-force one, once a draft) and starts by hand, by a monitor rule and by a column rule (all refused), then seals it through AC61 (an in-force one) and starts; a test with a store error (no Role named in the text or the event).
- AC46: the closed list of starts. A scan test lists the callers of `start_run` and `start_terminal` and of `wfrun_start_in` and its wrappers, as `switch.rs:981-985` does, and fails for a caller not listed: the Role-aware ones are `wfrun_start_in`, `wfrun_resume`, `launch_task`, the two approvals and the sub-task of a step whose parent names a definition; the Role-less ones are `execution.start`, the proposal run, the Plan steps, a sub-task of a parent with no definition, the terminal session and the phone's chat answer (`claude_reply`, `phone.rs:320`). **The scan also counts, in production code, the calls of `run_ctx(`, `wf_runs.lock().unwrap().insert(`, `Purpose::Step` and `RunRequest::new(`**, so a new way to build a run, to register one or to make a step's request cannot skip the check unseen (the counts are read from the tree and pinned by the engineer). A test also shows a Plan with a step, an `execution.start`, a proposal run and the phone's chat answer unchanged while a definition of **any** Role is paused (a paused agent does not stop a queued Plan: those paths name no Role). Check: Rust scan test and four behaviour tests.

**The compose check**

- AC47: the table of 13.3. For each of the nine bound paths, three tests (request absent, inside, outside), with the expected effective value or the refusal naming that path. Check: one table-driven Rust test per path, 27 cases.
- AC48: the narrowest. For a seeded sweep of random ceilings, Grants and requests (no new crate), every composed result that is not refused is inside each of the three layers: each allowed tool is in the ceiling and in the Grant's list when it has one; the mode is in both lists; the model equals both when both name one; each limit is at most each layer's; the never-allowed list holds every layer's; and no result holds a tool, mode or limit that the request did not hold, except the ceiling's never-allowed words and the ceiling's limits. Check: one Rust property-style test, fixed seed, at least 1000 cases.
- AC49: widening is refused, never trimmed (decided, spec line 12; PM Q6 = a, 2026-12-16, for the three limits: the whole run is refused and the message names the limit that exceeds, never a cut-down run). For each path, a request outside the ceiling, **the turns, cost and time limits included**, is refused with the cause `ceiling`, the path named and, for the two tool lists, **the position of the word in the request's list (never the word)** in every channel but the three Desktop-only answers (AC73); the Grant's own cut of an allowed-tool list for a Role with no definition is untouched. No Task, Execution, run row or gate is made (as AC43). Check: one Rust test per path, with one case where the Grant would have cut the same request, to show the refusal comes first.
- AC50: an empty ceiling list allows nothing (the rule for an empty run-mode list at the move to available is AC72). For an available definition with each of `ceiling.modes`, `ceiling.permissionModes` and `ceiling.allow` empty (and a request that names a tool), the start is refused naming that path; with `ceiling.allow` empty and a request that names no tool, the run starts with an empty allowed list; `auto` and `bypassPermissions` are refused at the compose, before the adapter. Check: Rust test per case. A definition that is **already** available with `modes: []` (made so before AC72) stays available and refuses every step naming `ceiling.modes`; AC72 stops a new one.
- AC51: the Grant layer is untouched, except its fill (PM Q12 = a, 2026-12-16). A Role with a definition under a Task Grant: the Grant's cut, its folder rule, its `before_run` gate and its refusal of a mode, a model or a runtime give the same answers as today for the same request; **the refusal by the ceiling comes before the Grant, and the removal of the Grant's own fill comes after it**. When the Grant lists allowed tools and the run names none, the step of a Role with a definition gets **no** allowed tool; when the run names tools inside the ceiling, the Grant cuts them as today. A Role with no definition under the same Grant keeps the Grant's fill (AC40). Check: the unedited tests of `grant.rs` pass; Rust tests with both layers: a refusal that the Grant would also have cut (the refusal text is the ceiling's), a request with no tool under a Grant that lists tools (no tool for the Role with a definition, the Grant's list for the Role with none), and a request the Grant cuts.
- AC52: a rule over an agent's ceiling is refused **at approval** (PM Q11 = a, 2026-12-16). `monitor.rule_approve` and `column_rule.approve` are refused with `InvalidArgs`, and the text "quy tắc xin vượt trần của agent «{role}»: {mục}{vị trí} «{từ}»" (English: "the rule asks for more than the ceiling of agent {role}: {field}{position} «{word}»"; the item is the label of 13.3, for example "quy tắc xin vượt trần của agent «dev»: chi phí", and for a tool "… công cụ được phép (mục 2) «Bash(rm:*)»"; **the approval's answer is one of the three places that name the word**, Q13), when the rule's own permissions, limits or model would be refused at its start by the definition of any Role of its workflow; nothing is approved, no `rule_hash` or content is stored, no audit row of an approval is written, and **no event** (an approval refused is not a start). The check uses the same compose as a start, with the request built by the same code as the rule's start, on the one read whose hash the approval stores, and runs before the audit key is asked. **Only an `available` record is composed at approval**: a definition that is not available (draft, configured, paused, terminated) does not refuse the approval (the rule may be approved while its agent is a draft; the start refuses it, AC41). **When the workflow's run settings cannot be built at approval** (for example an extension's limits), the check is skipped and the start refuses as before. The approval also runs the shared word check (AC75) with the rule's repo as the folder, and the bound-repo-agent check (AC74), so a rule approved here is not refused later by the process command for a word, a mode or a model. It applies to the approval only: a rule approved earlier, or one whose agent is changed after the approval, is refused at its start by AC49, as before. A rule whose request fits every ceiling is approved as today. Check: Rust tests, per kind of rule (monitor and column): one that fits (approved), one over the ceiling for each path the rule can name (permission mode, allowed tools, model, turns, cost, time; refused, text names agent and item, nothing stored), one with a draft agent (approved), and one where the rule is approved and the ceiling then narrowed (starts refused by AC49).
- AC53: the whole run is checked at its start and each step from the same read. The start refuses a workflow when **any** Role it uses (a fix-loop fixer included) fails availability or the compose, **built on the request of the step as the step will make it** (the run's settings, the repo agent, the extension's MCP names and the Role's own model and effort), and the Grant's own check at the start composes that same request, so a ceiling model that the Grant refuses refuses the start and not a step later; each later step's compose is repeated from the start read, with the same request, and gives the same answer as at the start. Check: Rust test with a workflow whose last stage's fixer is paused (refused at the start) and one whose steps all pass (every step records its pair).

- AC54: the decider is unchanged. The run's `decided_by` and `origin`, and the `decided_by` of each of its Executions, are what they were before this step for each decider (`desktop`, `rule:<id>`, `extension:<id>`, the phone's and the chat's), with and without a definition; no start path writes an empty decider. Check: one Rust test per decider kind, comparing with the stored rows of AC40.

**One read, budget, prompt**

- AC55: **one read, no second one** (V2-1 S2). The run's snapshot, `executions.agent_id` and `agent_version`, the availability decision, the compose and the budget of the process all come from one read of the definitions, the one hashed for a rule's compare. With a test hook placed between the read and the creation of the run, a `agent_def.save` that widens the ceiling and a `agent_def.move` to available each run inside the window: the run is refused (AC56), or, when nothing changed, every record and flag shows the first read; never a mix of two. Check: Rust test with a hook in `wfrun_start_in` (the style of `after_root`, `column_rules.rs:32`).
- AC56: a change during the start refuses it. The run row is made only when every definition it was built from still has the version and state it was read with (and a Role that had no record still has none); otherwise the start is refused with the `changed` text. **This check is made in the run's own transaction, after the root Lượt giao was made, so the refusal leaves that root made and cancelled, as every refusal at that point does today; it leaves no run row, no Execution and no audit start row.** (AC43's "nothing written" holds for every cause found before the root.) A `agent_def.move` to terminated and a start that race never leave a going run of a terminated Role: either the terminate is refused as busy, or the start is refused. Check: Rust tests with the hook: a move to terminated, a save, a `role.save` (which raises the version) inside the window; each checks the refusal text, no run row, no Execution, no `agent_def.run` row, and that the root Task is cancelled.
- AC57: the budget reaches the process, per lần chạy. For an available definition with turns, cost and time, a step's `RunRequest` holds the smallest of the ceiling's, the Grant's and the run's limits, and the ceiling's alone when the run names none; `claude::build` of that request holds `--max-turns` and `--max-budget-usd` with those values; the time is on the request's `max_seconds` (not on argv); two steps of one run each get the full cap. Check: Rust test over a table of limit triples, reading the `RunRequest` that a recording adapter gets (`Canned` or `Looped` of `engine_tests.rs`: the stock fake adapter does not record it, 13.2) and the argument list from `claude::build`.
- AC58: a definition adds no text and promises no confinement. For a Role with a definition, the step prompt and `append_system_prompt` are byte-equal to the same Role with no definition; none of the notes of V2-1 (the six stored-only fields) is read by any file of the run path (AC34's scan, kept); and no refusal text, event or Vietnamese line of this step says that a tool list or a permission mode keeps a run inside a folder (12.11 point 7 stands, IKE-335 having landed). Check: Rust test on the two prompts; a grep test over the new texts for the words "thư mục", "chỉ đọc", "folder" and "read-only".

**Pause, terminate, going runs, corrupt records**

- AC59: pause never cuts a run (PM Q7 = a, 2026-12-16: a run is checked once at its start; later steps and the fix step go on with the start limits; a pause blocks new runs only; a terminate waits for running runs). With a run going, three steps in a row, the Role of the second step paused (and, in a second case, its ceiling narrowed, which pauses it) while the first step runs: the first step is not cancelled, the second and the third launch and record the start read's pair and run under its limits, the run ends `done`; and a new start of the same workflow is refused. A terminate of that Role is refused while the run goes (AC60). Check: Rust test with the fake runtime.
- AC60: terminate counts what a run still needs (supersedes V2-1's AC10). `agent_def.move` to terminated is refused with "hãy dừng lần chạy trước" (the text of V2-1) while a run in state `running` has **a stage that is not finished and whose steps or fixer name the Role**, read from that run's snapshot (every Role of an unfinished stage counts, whatever the state of its step rows: the steps of a fix round read `succeeded` while the fixer runs and run again after it); a snapshot that cannot be read counts as busy. **Busy is the V2-1 check or the snapshot check** (EM ruling, 2026-12-16): the V2-1 check, kept, is "a step row of the Role in state `running`, under any run", so **a stale `running` step row under a run that has ended still blocks the terminate** (fail closed; the owner cancels or deletes that run). Everything else is allowed when the Role is only in runs that are failed, cancelled or done, however many (up to the 200 runs kept), whatever their `pending` or ended step rows say; a pause is allowed in every case. The V2-1 test that asserts a pending step does not block a terminate (`agent_defs_tests.rs:847`) is rewritten in the same commit. Check: Rust tests: a running step, a pending step, a step of a later unfinished stage, **a terminate during the fixer of a step's Role (refused)**, a terminate during the fixer of another Role of the same stage (refused for the Role of the stage's steps, which run again), a snapshot that does not parse (refused), **a stale `running` step row under an ended run (refused)**, a failed run with a pending step row (allowed), a cancelled run with a pending step row (allowed), and 200 ended runs.
- AC61: a corrupt record. `agent_def.list` returns every readable record and, in a list of their own, `{role, version}` of each one it could not read, instead of failing (the version is the stored integer column, which reads when the JSON does not; the terminate needs it for its version compare); `agent_def.move` to `terminated` of an unreadable record succeeds (one audit row, one version step, the limits replaced by a value that allows nothing, the stored-only texts dropped), and **afterwards** the start read works again (it returns a hash and the tombstone, no error), a start using the Role is refused as terminated (not as unreadable), and a rule that used the Role reads void; `agent_def.save`, a move to available or to paused of an unreadable record are refused with the unreadable text and write nothing; a record with an unknown state word is treated the same. **A broken record whose `state` column is the word `draft` (only its JSON is broken) is sealed back to an empty draft, not to a tombstone** (audit row `agent_def.saved`, event `agent_def.saved`, answer the record as a draft), and its Role can then be saved and deleted; a record in any other state, known or not, is sealed to a tombstone with the audit row `agent_def.terminated`. Check: Rust tests that corrupt `enforced` of an in-force record, `state` (an unknown word), and `enforced` of a draft (sealed back to a draft, then the Role saved and deleted).

**Approving a rule, the wire**

- AC62: the monitor rule's approval hash. A monitor rule's answer carries `approvalHash`; `monitor.rule_approve` with the hash it showed approves; with another value (a change of the monitor, its workflow, a Role or a bound field of a definition since the look) it is refused with the text above and the rule stays unapproved; without the field it approves as today. Check: three Rust tests (match, mismatch after a definition change, absent).
- AC63: no void at upgrade, and the new field is not in the rule's hash. A monitor rule approved before this step, with a stored `ruleHash` computed by the code before it (a literal), is still approved after it (`rule_hash` unchanged), and a `HostMonitor` carrying `approvalHash` gives the same `rule_hash` as one without. Check: Rust test with the literal.
- AC64: the cap. `hello` lists the new cap; a Desktop of the code before this step against the new host approves a monitor rule by id only and it works (AC62's absent case); the new Desktop's forwarding sends `approvalHash` only to a host that lists the cap (a host without it gets the id only). Check: the caps test, `an_old_desktop_against_a_new_host_keeps_working` extended, and a `pty_host.rs` test with a fake host link with and without the cap.

**Events and audit**

- AC65: the refusal event. Every start refusal of AC41 to AC45, AC49, AC74, AC76 and AC77 writes one `agent_def.refused` event with the Role id when one is named (a store error names none), the version when read, the reason word (the seven of 13.3), the bound path and the position for `ceiling`, the workflow id and the decider's string; **a monitor rule's look writes its event once for each change of `(Role, reason, version)`, not on every pass.** With a canary in a tool word of the ceiling, in `ceiling.model`, in the request and in the Role's instruction, the canary is in no event, no host log line, no audit row (dumped by SQL), no `ErrorBody` of a start and no step note; the word cannot be printed by the code of the start path (the type that holds it prints no content, which a scan test asserts: AC73). Check: Rust test with a canary (the style of V2-1's AC21), over every cause, in the channels of AC73.
- AC66: the start rows. A start (and a resume) whose audit rows cannot be written makes no run and no Execution; the `agent_def.run` rows are in the same transaction as the run's `wfrun.started` row; their decider is the start's decider (`desktop`, `rule:<id>`, `extension:<id>`), never empty. Check: Rust test with the audit write made to fail, and a test per decider kind.

**Forwarding, upgrade, checks**

- AC67: the forwarding. `host_agent_def_list`, `host_agent_def_save` and `host_agent_def_move` are registered in `lib.rs` and in the command-name test of `pty_host.rs`; each carries its command to a host that lists `agent_defs` and answers `host_too_old` (text in the app language) to one that does not, `not_local` for a remote host; `host_monitor_rule_approve` gains an optional `approvalHash` that its current caller leaves out; no file under `src/` changes. **`host_agent_def_move` carries the move to available, which is an approval-class decision** (the audit class that opens, `Need::Desktop`, the audit key asked, `item_check`): it is the only approval-class command the forwarding adds, it has no caller before V2-6, and no other new command offers an approval. Check: `pty_host.rs` tests with the fake host link (the `sent(...)` style), the name-list test, and `git diff --stat` shows no path under `src/`, `e2e/`, `e2e-real/` (EM).
- AC68: old Desktop, new host. `PROTO` is 1; no variant is added to an enum, and no `ErrorCode` is added, that an older Desktop reads; the new `Execution` fields are absent when none, and the new `monitor` field and `agent_def.list` field are additive; the answers of AC40 decode into the types of the release before. A start refused for a definition returns an `ErrorBody` an older Desktop already decodes. Check: `an_old_desktop_against_a_new_host_keeps_working` extended; a decode test of the stored literals into a copy of the previous types.
- AC69: new Desktop, old host. `a_new_desktop_against_an_old_host_keeps_working` (`pty_host.rs:2745`) extended: a host without `agent_defs` makes the three forwarding commands answer `host_too_old` and leaves the link up; a host without the monitor-hash cap gets `monitor.rule_approve` with the id only. Check: that test.
- AC70: checks. `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` and `cargo clippy --manifest-path src-tauri/Cargo.toml --no-default-features --lib --bin iketerm-host -- -D warnings` exit 0 on the three CI legs; the neighbour suites pass: `--lib agent_defs`, `--lib engine`, `--lib monitors`, `--lib column_rules`, `--lib items`, `--lib switch`, `--lib audit`, `--lib store::tests`, `--lib grant`, `--lib ceiling`, `--lib host_proto`, `--lib roles`, and `pty_host` for the forwarding. **No e2e and no `npm run check` here** (CI). Not run in this step: a real older host (AC37), the real Keychain (V2-9), a real `claude` run under a ceiling (manual, V2-9).

**The two decisions that needed a criterion of their own**

- AC71: the two fixed reason words (PM Q9 = a, 2026-12-16). A column rule's start that is refused because an agent is not available (any state but available, the unreadable record included) stores one fixed reason word, and one refused because the request is over a ceiling stores a second one; neither is stored as `failed`. The words are **`agent_off`** (not available: draft, configured, paused, terminated, unreadable) and **`agent_ceiling`**; they are constants beside `rule_word`, and the column rule reads them from a **typed error that `wfrun_start_in` returns** (an `ErrorBody` plus the reason of the definition), never from the localised text, which carries the Role id and so can never match a fixed text. A `changed` stays the word `failed`. One test pins both names with the other words (`store/column_rules.rs:690`), the stored line holds no agent name, tool word or path, and a monitor rule's `lastError` holds the text of 13.3. No file under `src/` changes: the card of today's Desktop shows its generic line for a word it does not know. Check: Rust tests: each cause stores its word and no other (not available, over the ceiling, changed = `failed`); the pin test is extended by the two constants; the tests that call the funnel and read its error (`monitors.rs:1814-1819`, `column_rules/trigger_tests.rs`) are updated for the typed error in the same commit; `git diff --stat` shows no path under `src/` (EM); the old Desktop's list is **read from `src/lib/columnRules.ts` itself** (a Rust test opens `src/lib/columnRules.ts` and finds that neither new word is in its `REASONS` list, so today's card shows its generic line), not from a Rust copy of the list. The reason `agent_file` is stored and shown with the word `agent_ceiling`.
- AC72: `filled()` requires a run mode (a V2-1 change made inside V2-2). The fields that make a record `configured`, and that every move to `available` re-checks (V2-1 AC8 and AC9), now include **at least one run mode in the ceiling** beside an instruction in the Role, a runtime, a permission mode and a time or a cost. A save of a ceiling with `modes: []` stays accepted and is shown as `draft`; a move to `available` of a record with no run mode, **from `paused` too**, is refused with the text of V2-1 for that move (the text names the run mode among the needed fields, in Vietnamese and English). A record already available with `modes: []` is not touched (AC50). Check: Rust tests: a ceiling with `modes: []` saved and shown as draft, a move to available refused, a paused record whose last run mode was saved away refused `available`, and the V2-1 tests that made a configured record by filling the four fields are updated in the same commit to fill the fifth.

**Five criteria added by the design reviews (2026-12-16)**

- AC73 (PM Q13 = a, 2026-12-16; the canary scan): **the word of a refusal reaches only the owner's own Desktop answer.** A canary placed in a ceiling's tool word (allowed and never-allowed), in `ceiling.model` and in the request is found in the answers of `monitor.rule_approve`, `column_rule.approve` and `agent_def.save` **and nowhere else**: in no event, no audit row (every table dumped by SQL), no host log file, no monitor rule's `lastError`, no card line (the stored reason line), no phone page answer, no extension reaction, no step note and no `ErrorBody` of a start (a hand `wfrun.start`, a rule's start, a step, a sub-task). Every such text names the Role, the list and the position only. A refusal made by the process command at run time (the owner's own process) formats its own text, byte-equal to today's. The save checks for secrets first, so a word that holds a secret is refused naming the field, never echoed. Check: one Rust test with a canary in each of the three places over every channel above; a source scan that the type holding the word derives nothing and prints no content, and that its owner-text function has exactly three callers (the approvals and the save, by function body).
- AC74 (a bound repo agent): for a Role with a definition, a bound repo agent with no file, a link, a file over 64 KiB, an empty body or bad front matter is refused with the reason `agent_file` at approval (when the rule could carry one), at start and in the building of the command (the file deleted after the start); a ceiling model beside a bound repo agent is refused the same way; a Role with no definition builds a command line byte-equal to today's (the A0 literal). Check: Rust tests, one per case and per point, plus the byte-equal case.
- AC75 (one check of the ceiling's words): the check of a request's model, permission mode, allowed and never-allowed words is one function shared by the save, the start and approval, and the building of the command. Every refusal that the building makes for a word, a mode or a model is made earlier by the save (with no folder) or by the start and the approval (with a folder), **with the same path and position**, each in the text of its channel (AC73). `Read`, `Grep` and `Glob` allow words are dropped by the command, never refused, and a ceiling may list them (they give nothing: reads follow the folder rules of IKE-335). Still refused only by the building, and stated: a folder that is not there, a real path that changed between the check and the run, the schema, the MCP configuration and a budget that is not a number above zero. Check: a Rust table of the refusals of `claude.rs` (the model, the modes, `auto`, `bypassPermissions`, the word rules, the one-rule check, an `Edit` rule outside the folder), each made by the save or the start.
- AC76 (the run's map fails closed): `run_ctx` takes the start read as a required argument and runs the check as its last step; a Role missing from the run's map fails its step (the unreadable text), a Task with a run link and no pin is refused by `start_run` (a hand `execution.start` or `plan.propose` on a step's Task is refused before, as today), and a read error on resume is the unreadable refusal. Check: Rust tests for each, and the scan counts of AC46.
- AC77 (a sub-task of a run step): a sub-task whose parent Execution has an `agent_id` is refused, before any Task is made, when the agent is not available or its request is outside the ceiling (the fixed text, AC73), and the proposal goes back to `pending`; one that passes records the pair on its Execution and is composed with `after_grant`. The budget is per lần chạy: the sub-task gets a full cap. **Gap, stated:** a parent that started before its Role had a definition has no `agent_id`, so its sub-tasks are not checked; and a sub-task has no version re-check in a transaction, so a terminate can land while a sub-task of that Role still runs (it stays inside the limits read at its approval). Check: Rust tests: paused, outside the ceiling, passes, and a parent with no `agent_id`.

AC37 to AC77, 41 criteria in all.

**Manual, for the phase QA round (V2-9):** AC37 (a real older host against the new store); a real `claude` run (model `claude-haiku-5-5` only) under a ceiling with turns and cost, to see the flags take effect; the refusal shown in the Dev app once V2-6 maps the words; Windows and Linux for the audit rows.

### 13.6 What this step changes in sections 1 to 12

- **4.2, "What 'in force' means"** ("A Role with no record, or a record not in force, runs as today"): from V2-2, **only a Role with no record runs as today**; a draft or configured record refuses a start (AC41, PM Q8 = a, 2026-12-16). **The sentence is edited in 4.2 itself, and D8 in 4.8 carries a note.** The hash join (what is in the hash) is unchanged: a draft is still not hashed.
- **4.2 "Availability", AC8, AC9, 12.5 "Move" (`filled`)**: a configured record, and every move to available, now also needs a run mode in the ceiling (AC72, the analyst's recommendation, taken by the EM's instruction of 2026-12-16).
- **4.3** ("a start for a Role whose definition is paused or terminated is refused"): extended to draft and configured, and to the unreadable record.
- **AC10** (terminate refused while a step is running): superseded by AC60 (every Role of an unfinished stage of a going run, read from its snapshot). The V2-1 test at `agent_defs_tests.rs:847` is rewritten.
- **AC34 and 12.10's scan of AC25 and AC34** (the words `AgentDef` and `agent_def_get` appear in no file of the run path, `engine.rs` included): the scan stays for `AgentNotes`, `AgentDef`, `agent_def_get`, every accessor of a stored-only field and `agent_def_list`, which stay banned in the run path. **The names newly allowed in the run path are `AgentRead`, `StartRead`, `AgentNow`, `AgentPin` and `PinnedDef`** (types that carry id, version, state and the bound fields, never a note; the design's earlier name `Held` is `AgentNow`). `agent_limits_in_force` is deleted, and the scan that cuts the store source at it (`agent_defs_tests.rs:1253`) cuts at its replacement, `fn reads_in`. The new pure file `ceiling.rs` joins the files that must not name `AgentNotes` or `AgentDef`. The V2-1 tests that read or corrupt a record by SQL are allowed only in the files the scan lists, so the V2-2 tests of that kind live in a new sibling test file added to those lists on purpose. AC25 (the new module calls no start function) keeps its start words; it loses the word `refuse_` **on purpose**, because the module now builds refusals (the engine calls the check, the check calls no start).
- **AC61 and `agent_def.list`** (V2-1 AC3's neighbours, and the tests at `agent_defs_tests.rs:711` and `:1288`): the list no longer fails on one unreadable record; it answers it in a list of its own, `{role, version}`. The V2-1 tests that expected the failure now expect the answer.
- **4.2 "Version" and the hash join**: unchanged. **13.2 "a draft is not read at all"** is no longer true after this step: a draft is parsed, and a broken one fails the start read (AC45).
- **Q12 (PM, 2026-12-16): the Grant's meaning for a Role with a definition** (spec 1.1 "the Grant stays the ceiling", and 3.2 "May not change: the Grant's meaning for a Role with no record or a record not in force"): the 3.2 limit holds (a Role with no definition keeps the Grant's fill, AC40); for a Role **with** a definition, the Grant only cuts and never adds an allowed tool when the run names none (AC51). A visible change for people who run a Role with a definition under a Task Grant; they name the tools in the run or in the rule.
- **12.9 and AC28** (the release check): the `agent_version` statement is the one the check anchors on (AC37); nothing else changes.
- **12.13** ("AC10 covers steps only", "what a run does when it reaches a pending step"): answered by AC60 and PM Q7 = a.
- **AC24 (b) and (c)** and **AC12** keep their form; their stored literals are the starting point of AC40 and AC68.
- Not changed: the hash join, `narrows`, the audit kinds of V2-1, the tombstone and its cap (13.2).

### 13.7 The "V2-2 must" list (12.11, security S10) and the other handovers, each mapped

| Item | Where it lands |
| ---- | -------------- |
| Before **any** stored-only field is read, move it into `AgentLimits` and pause available definitions with a value | **Not triggered**: V2-2 reads no stored-only field; AC34's scan stays (13.6) and AC58 holds it |
| For `memory` and any note that reaches a prompt: untrusted-text frame | Not triggered: no note reaches a prompt (AC58) |
| Prompt text to the runtime as an argument or on stdin, never through a shell | Not triggered: a definition adds no text (AC58); the adapter's own rule stands |
| Refuse bidirectional and zero-width characters in any note that reaches a prompt | Not triggered: same |
| Build the snapshot and the compose check from the map `content_now` returns, never from a second read | AC55 (the map becomes the one read, with id, version and state), AC39 |
| Land IKE-335 first and promise nothing of 12.11 point 7 | IKE-335 landed (76b2917d); AC58 (no text claims folder confinement) |
| 12.16 S1 (monitor start compares content) | Built in V2-1 (AC36); this step adds the approval hash (AC62) |
| 12.16 C7 / 12.9 (the `agent_version` column name, line start) | AC37 |
| The ticket's "executions.agent_id, agent_version" | AC37, AC38 |
| 12.13 gaps (pending step, fix round, "what the run does at a paused step") | AC60, AC59 (PM Q7 = a) |
| Spec 3.2's controls for V2-2 (absent = nothing; narrowest of three; refused with the field named; interactive and terminal refused under a limit; no Task for a refused start; `decided_by` stays; pause never changes a going run; kill switch first) | AC50, AC48, AC49, AC47 (modes), AC43 (nothing written), AC54 (`decided_by`), AC59 (going run), AC43 (kill switch first). Interactive and terminal are covered by `ceiling.modes`: no Role-bearing start is anything but headless today |

### 13.8 Out of scope

- Any Desktop screen, the Role editor, the Agent Board, the card's own wording for the new reason words (V2-6 and V2-8; the host gives the words, AC71).
- Đội, departments, leads, uses (V2-3, V2-4), the typed assignee (V2-5).
- Reading any stored-only field (AC34); folders and gates in a ceiling; a stored agent instance; Giao lại.
- A start path that carries a Role id on a Plan step, a proposal or `execution.start` (none exists; if one is added, its spec adds it to AC46's list).
- Comparing rule patterns by meaning (a ceiling word and a narrower pattern): exact words only.
- Changing V2-1's `narrows`, the audit kinds, the hash, the tombstone cap or `filled` (but AC72 adds one run mode to `filled`, the one V2-1 change this step makes).
- Making the monitor rule's `approvalHash` mandatory (a later Desktop step with the cap; PM Q10 = a leaves it optional).
- A budget over a whole quy trình (the budget is per lần chạy).
- A real `claude` run (manual, V2-9) and any e2e.

### 13.9 Security notes (for `security-reviewer`: flag yes)

- **Fail closed everywhere the read can fail** (AC45): the one place today where a read error is the same as "no definition" is closed for starts by hand too.
- **A definition cannot widen** a Grant or a request (AC48, AC49): the ceiling never adds anything; absent means nothing for tools, modes and permission modes.
- **No start without a definition decision** for a Role that has one: availability and compose from one read (AC55), the version re-checked when the run row is made (AC56).
- **Terminate cannot strand a run** (AC60, fail closed: a stale `running` step row under an ended run still blocks it, as in V2-1) and a corrupt record cannot trap the owner (AC61; a broken draft seals back to a draft).
- **The word of a refusal reaches only the owner's own Desktop answer** (Q13, AC73): the three `Need::Desktop` answers name the word; every other channel carries the list and the position; the type that holds the word prints no content.
- **A move to available is approval-class.** The forwarding adds `host_agent_def_move`, which carries the move to available (the audit class that opens, `Need::Desktop`, `item_check`, the audit key asked); it is the only approval-class command the forwarding adds, and it has no caller before V2-6 (AC67).
- **A bound repo agent** that the host cannot read is refused for a Role with a definition (AC74); a ceiling model beside a bound repo agent is refused (AC74).
- **One check of words** for the save, the start and the process command (AC75).
- **Words, not meaning:** the exact-word comparison can only refuse more than a smarter one, never allow more.
- **The monitor's approval** binds what the owner looked at (AC62) once a Desktop sends the hash; until then the compare at start (V2-1 AC36) is the guard, a stated residual risk.
- **Not covered, stated:** a repo's own agent file (its `tools` can only narrow a step's tools; its text is outside the hash, V1-8 3.4); the Role's text is in the hash.
- **No claim about folders** (12.11 point 7, AC58).

**Risks of this step (stated to the owner).**
- **A visible change for Grant users (PM Q12 = a):** a Role with a definition, under a Task Grant that lists allowed tools, gets no tool from the Grant when the run or the rule names none. The step may then do less than before, and an owner who used the Grant's list as the run's list names the tools in the run or in the rule. The Grant of a Role with no definition is unchanged. The refusal is never silent: a request outside the ceiling is refused with the path named; only the absent request is left empty.
- **A run that failed or was cancelled before the upgrade**, of a Role that has a definition now, can never resume ("start it again"); the same for a run whose Role got a definition later (AC44).
- **A host restart in the middle of a run fails it** (`lose_run`); after a pause its resume is refused. This is by design.
- **Monitor lists cost one content read for each monitor that has a rule** (the approval hash is computed when shown).
- **`ceiling.model` beside a bound repo agent** is **refused** (AC74), so the unmeasured way the command line resolves `--model` beside `--agent` is not relied on. The refusal may be lifted later by a probe (`claude-haiku-5-5` only), as a ticket of its own.
- **Exact-word comparison** refuses a narrower pattern (`Bash(git status)` under `Bash(git:*)`); the owner copies the ceiling's words (Q13 = a).
- **Equal words, different meanings (stated, not fixed).** The comparison is by exact text, and three kinds of word can be equal as text and still act differently: a relative path inside a word resolves against each run's folder; `mcp__<name>` is whichever server the extension has under that name; a model alias (`opus`) moves with the command line tool's version. The owner who wants a fixed model writes a full model id.
- **A sub-task's budget is per lần chạy** (a full cap for each sub-task, as for a fix round), so a step that approves several sub-tasks can spend more than one cap; and a sub-task of a parent that started before its Role had a definition is not checked (AC77).
- **A stale `running` step row** under an ended run blocks a terminate (fail closed, AC60).

### 13.10 Defaults the analyst took, not asked

- **D13. A Role with no record runs exactly as today** (decided, line 9; AC40).
- **D14. Widening is refused, never trimmed** (decided by the PM's request, line 12). The limits too, by PM Q6 = a (refused whole, the exceeding limit named).
- **D15. The start read is one read and carries state and version** (a need of AC38 and AC41; the map of V2-1 held limits only).
- **D16. A paused agent does not stop a queued Plan or proposal run**: those paths name no Role, so no definition applies (AC46). A queued proposal for a workflow is checked when it is approved.
- **D17. A resume is a start** (AC44): definitions are read again, and a changed or new definition means "start it again", as an extension mismatch does today.
- **D18. A refusal writes an event and no audit row; a start writes one `agent_def.run` row per definition** (AC65, AC66), because the audit record is for decisions and a refusal decides nothing.
- **D19. A corrupt record is ended by a terminate that seals its limits to "allows nothing"** (AC61); there is no repair of a corrupt record.
- **D20. A runtime is one per run**, so a workflow whose Roles name two runtimes is refused at its start (AC47).
- **D21. The forwarding is local-host only, as the Việc and the column rules are** (`viec_local`); a remote host answers `not_local`.
- **D22. The new reason words and the cap names are the architect's**; their Vietnamese lines on the card wait for V2-6 (PM Q9 = a, AC71).
- **D24. A workflow whose any Role is not available is refused whole at its start** (13.3), the second of the two V2-2 questions that 5.2 left as headings; the first (refuse or cut) is decided by the PM's request and by Q6 = a.
- **D25. The ceiling is checked on the request as asked, before the Grant** (14.1 decision 4): a refusal then names the ceiling's path whatever the Grant would have cut; the Grant's fill is removed after it (Q12 = a).
- **D23. `ceiling.modes: []` on an available definition refuses every step** (AC50); `filled` requires a run mode from now on (AC72), so a new such record cannot become available.

### 13.11 Decided by the PM, 2026-12-16 (the spec gate of V2-2), and the questions as asked

**Everything is decided (Q6 to Q13, all eight as recommended; no question is open for V2-2).** Each decision has the criteria that test it.

| Q | Decision (2026-12-16) | Where it lands | Tests |
| - | --------------------- | -------------- | ----- |
| Q6 = a | A run that asks for more turns, cost or time than the agent's budget is refused whole, naming the limit that exceeds; it is never cut down and run | 13.3 table, 13.3 "Texts of a refusal", D14 | AC47 (budget rows), AC49 |
| Q7 = a | A run is checked once, at its start; later steps and the fix step go on with the start limits; a pause blocks new runs only; a terminate waits for running runs | 13.3 "Pause, terminate", 13.6 (AC10 superseded) | AC53, AC55, AC59, AC60 |
| Q8 = a | Only an `available` definition starts; draft and configured refuse; the sentence of 4.2 and D8 in 4.8 are edited | 13.3 "Availability", 4.2, D8, 13.6 | AC41, AC42, AC43 |
| Q9 = a | The host sends two fixed reason words (not available; over the ceiling); the V2-6 screen translates them; until then the card shows its generic line; no `src/` change in V2-2 | 13.3 "Where the owner sees a refusal" | AC71, AC67 (no path under `src/`) |
| Q10 = a | `approvalHash` is optional on `monitor.rule_approve`, with a new capability flag; the host checks it when the Desktop sends it; an older Desktop still approves | 13.3 "Approving a monitor rule" | AC62, AC63, AC64, AC69 |
| Q11 = a | A rule (monitor or column) over the agent's ceiling is refused at approval, naming the agent and the item | 13.3, AC52 | AC52 |
| Q12 = a (PM, 2026-12-16, asked by the architect, 14.13 l) | A Role with a definition under a Task Grant gets **no** tool from the Grant when the run names none: the Grant only cuts, never adds; the owner names the tools in the run or in the rule. A visible change for Grant users, in 13.6 and the risks of 13.9 | 13.3 "The compose check", 13.6, 13.9, D25 | AC50, AC51 |
| Q13 = a (PM, 2026-12-16, asked by the EM between the design and its reviews) | **Exact-word comparison** is kept. A refusal names the word and its position in the request's list **only in the answers of the Desktop-only commands `monitor.rule_approve`, `column_rule.approve` and `agent_def.save`** (the owner's own data returned to the owner). Every other channel (events, audit rows, logs, a monitor rule's `lastError`, the card line, the phone page, extensions, step notes, and every refusal at run time with no human waiting, a hand `wfrun.start` included) carries a fixed text with the list name and the position only, never the word. `ceiling.model` is included | 13.3 "Texts of a refusal", AC49, AC52, AC65 | AC73 (the canary scan, with `ceiling.model`), AC65 |

Two loose ends the EM asked the analyst to settle, taken as the analyst's recommendation (2026-12-16): **`filled()` requires at least one run mode** (AC72, a V2-1 change made in V2-2, listed in 13.6); **AC60 counts only steps of runs in state `running`**, because the code leaves a `pending` or `running` step row under a run that is not going in at least one case (13.2).

#### The questions as asked (answered above; kept for the record, as 5.2 keeps its own)

**Q12 (asked by the architect, answered (a))**: Một Lượt giao có Grant cho sẵn danh sách công cụ; lần chạy không xin công cụ nào; agent có trần: bước chạy được công cụ nào? (a) Không công cụ nào ("không xin thì không thêm"): Grant chỉ còn cắt bớt, không tự cho thêm với agent có định nghĩa; muốn có công cụ thì ghi rõ trong lần chạy hoặc trong quy tắc. **Khuyến nghị (a)**: đúng chữ "hẹp nhất của ba lớp", không cắt ngầm điều gì người dùng đã xin. (b) Coi danh sách của Grant như lời xin: vượt trần thì từ chối cả lần chạy (rõ ràng, nhưng một Grant rộng làm mọi lần chạy của agent hẹp bị từ chối). (c) Lấy phần chung của Grant và trần rồi chạy (tiện, nhưng là cắt ngầm, trái với "từ chối, không cắt"). Q6 to Q11 follow.

**Q13 (asked by the EM, answered (a))**: Một lần chạy hoặc quy tắc xin công cụ ngoài trần của agent: so sánh nguyên chữ, và thông báo nên nói gì? (a) So sánh đúng từng chữ (không đoán nghĩa); thông báo nêu **chữ và vị trí trong danh sách** chỉ trong câu trả lời của ba lệnh chỉ Desktop mới gọi được (duyệt quy tắc theo dõi, duyệt quy tắc cột, lưu định nghĩa agent), vì đó là dữ liệu của chính bạn trả lại cho bạn; mọi nơi khác (sự kiện, nhật ký kiểm toán, log, `lastError`, dòng trên thẻ, trang điện thoại, tiện ích mở rộng, lần chạy không có người chờ) chỉ ghi tên danh sách và vị trí, không bao giờ ghi chữ. **Khuyến nghị (a)**: bạn biết chính xác chữ nào vượt khi bạn đang nhìn, và không có chữ nào của bạn lọt ra ngoài. (b) So sánh theo nghĩa mẫu (`Bash(git status)` nằm trong `Bash(git:*)`): tiện hơn, nhưng host phải hiểu cú pháp mẫu của Claude và một lần hiểu sai là cho thêm quyền. (c) Mọi nơi chỉ ghi tên danh sách và vị trí, kể cả câu trả lời cho Desktop: an toàn nhất, nhưng bạn phải tự dò xem chữ nào vượt.

**Q6. Một lần chạy xin giới hạn (số lượt, chi phí, thời gian) lớn hơn trần ngân sách của agent thì sao?** (Với danh sách công cụ, chế độ, mô hình, runtime: nới ra luôn bị từ chối, bạn đã quyết.) (a) Từ chối cả lần chạy, nói rõ giới hạn nào vượt: một quy tắc đã duyệt với 30 phút mà agent chỉ cho 10 phút sẽ không chạy cho đến khi bạn sửa một trong hai. **Khuyến nghị (a)**: không có chuyện chạy với giới hạn khác điều bạn đã đọc và duyệt. (b) Cắt xuống đúng trần rồi vẫn chạy, như Grant đang làm với giới hạn: quy tắc không bị kẹt, nhưng lần chạy ngắn hơn điều bạn đã duyệt mà không báo.

**Q7. Một lần chạy đang đi dở, mà agent của bước sau bị Tạm dừng (hoặc bị thu hẹp trần, vốn tự đưa về Tạm dừng): các bước chưa chạy làm gì?** Bước đang chạy không bao giờ bị cắt (bạn đã quyết). (a) Lần chạy được xét một lần lúc bắt đầu: các bước sau và bước sửa lỗi vẫn chạy tiếp với giới hạn lúc bắt đầu; Tạm dừng chỉ chặn lần chạy mới; muốn Chấm dứt thì phải đợi lần chạy đang đi xong (host chặn). **Khuyến nghị (a)**: dễ đoán, không để dở dang công việc; muốn dừng ngay thì dùng nút dừng tự động hoặc hủy lần chạy. (b) Bước đang chạy xong, các bước sau không bắt đầu: lần chạy thất bại ở đó, bạn bấm "chạy tiếp" sau khi agent Sẵn sàng lại; Tạm dừng có hiệu lực ngay với việc chưa bắt đầu, nhưng một lần chạy có thể đứt giữa chừng. (c) Các bước sau chờ như khi bị nút dừng tự động, đến khi agent Sẵn sàng lại: không thất bại, nhưng lần chạy có thể treo không ai thấy.

**Q8. Role đã có định nghĩa nhưng mới ở Nháp hoặc Đã cấu hình (chưa bấm "Sẵn sàng") thì có được chạy không?** (a) Không: chỉ Sẵn sàng mới chạy; nhược điểm: tạo định nghĩa nháp cho một Role mà quy tắc đang dùng sẽ làm quy tắc đó bị từ chối (có dòng lý do) cho đến khi bạn bấm Sẵn sàng. **Khuyến nghị (a)**: khớp chữ "chỉ định nghĩa Sẵn sàng mới chạy", và nguy hiểm duy nhất là quy tắc dừng chạy chứ không chạy quá quyền; màn sửa (V2-6) sẽ báo trước. Đổi một câu của mục 4.2. (b) Vẫn chạy như hôm nay cho đến khi Sẵn sàng (đúng chữ mục 4.2 và D8): nháp không làm hỏng gì, nhưng agent "chưa sẵn sàng" mà vẫn chạy, và giới hạn bạn đang nhập không có hiệu lực.

**Q9. Dòng lý do trên thẻ Việc khi quy tắc cột bị từ chối vì agent?** Hôm nay thẻ chỉ hiện một dòng cố định "Quy tắc không chạy: <lý do>" trong danh sách đóng; V2-2 không sửa giao diện. (a) Host gửi hai từ mới (chưa Sẵn sàng; vượt trần), màn hình của V2-6 dịch thành "Quy tắc không chạy: agent chưa Sẵn sàng" và "Quy tắc không chạy: vượt trần của agent"; trước đó thẻ hiện dòng chung "host không bắt đầu được lần chạy"; chi tiết (tên agent, mục vượt) nằm trong sự kiện và lỗi. **Khuyến nghị (a)**: giữ danh sách lý do cố định, an toàn, không có chữ của bạn trên thẻ. (b) Cho phép sửa một file nhỏ `src/lib/columnRules.ts` ngay trong V2-2 để thẻ có đúng hai dòng trên ngay lúc phát hành (V2-2 không còn là "chỉ host", nhưng chưa có màn nào để tạo ra lý do đó). (c) Dòng ghi cả tên agent: cần thêm trường vào thẻ, tốn hơn nhiều.

**Q10. Duyệt quy tắc theo dõi (monitor) từ Desktop hiện tại chỉ gửi mã quy tắc, không gửi mã băm nội dung: có chấp nhận không?** (Quy tắc cột đã gửi và đã kiểm tra mã băm.) (a) Có, như hôm nay: host kiểm tra khi Desktop gửi mã băm; Desktop cũ vẫn duyệt được; bước Desktop sau (V2-6) bắt đầu gửi. Giữa lúc xem và lúc bấm, một thay đổi của agent chưa bị chặn cho đến lúc đó, nhưng mọi lần chạy vẫn bị so nội dung lúc bắt đầu. **Khuyến nghị (a)**: không đụng `src/`, không làm Desktop cũ hỏng. (b) Bắt buộc ngay khi host có khả năng mới: an toàn hơn, nhưng Desktop hiện tại không duyệt được quy tắc theo dõi cho đến khi sửa màn hình, nên phải sửa `src/` cùng lúc.

**Q11. Quy tắc (theo dõi hoặc cột) có yêu cầu quá trần của agent: từ chối lúc duyệt hay đến lúc chạy mới từ chối?** (a) Từ chối ngay lúc bạn bấm duyệt, nói rõ agent và mục vượt: quy tắc không bao giờ ở trạng thái "đã duyệt nhưng không bao giờ chạy được". **Khuyến nghị (a)**: bạn biết ngay lúc duyệt. (b) Chỉ từ chối khi lần chạy bắt đầu (một dòng lý do trên thẻ hoặc `lastError`): đơn giản hơn nhưng bạn chỉ biết khi quy tắc đã nằm đó chờ chạy, có thể là giữa đêm.

(Cắt khỏi danh sách vì đã quyết: nới trần bị từ chối nói chung, Role không có định nghĩa chạy như cũ, lần chạy đang đi không bị cắt; "Tạm dừng có chặn kế hoạch đang xếp hàng không": không, vì Plan không có Role (D16, AC46).)

## 14. Design of V2-2 (architect, 2026-12-16, IKE-338)

Read for this section (tree at c7b50924 plus the working tree; nothing was run): `host/tasks/engine.rs:48-485, :1134-1215`, `host/tasks.rs:62-68, :499-520, :640-835`, `host/grant.rs:88-179`, `host/tasks/agent_defs.rs:255-432`, `host/store/agent_defs.rs:93-136`, `host/store.rs:436-462, :1460-1502`, `host/tasks/monitors.rs:215-278, :478-507`, `host/tasks/column_rules.rs:60-203, :405-431`, `host/store/column_rules.rs:67-80`, `host/tasks/api.rs:490-530`, `host/tasks/switch.rs:960-1009`, `host/tasks/agent_defs_tests.rs:700-712, :1184-1299`, `pty_host.rs:568-679, :2111-2132, :3231`, `host_proto/msg.rs:848-851, :1169`, `host_proto/agent_def.rs`, `scripts/release-steps.check.mjs`. Names below are proposals the engineer may change; the shapes and the places are the design.

### 14.1 Decisions

1. **One read, one store call.** `Store::agent_start_read(used) -> (Vec<Role>, Vec<AgentRead>)` reads the Roles of the workflow and their records **under one `conn.lock()`**, every state included (drafts too).
   - Today the Roles (`engine.rs:230`) and the limits (`content_now`) are two reads. A `role.save` between them gives a snapshot of one Role text beside the version of the next, a mix that AC55 forbids.
   - `wf_roles()` (`store.rs:1870`) takes the lock itself, so it gets a sibling `wf_roles_in(&Connection)`, and `wf_roles()` calls it.
   - **Lock order:** the start takes only `conn`, once. The writers (`agent_def.*`, `role.*`) take `self.lib()` first, then `conn`. Nobody takes `lib` while holding `conn`, so the order cannot deadlock.
2. **The check is a pure module plus one method.** `host/ceiling.rs` (new, beside `grant.rs`, no store and no `Tasks`) holds the table of 13.3. `Tasks::agents_check` in `host/tasks/agent_defs.rs` is the one caller of `ceiling::within` before a run exists. Every Role-aware path calls it. The engine calls `within` itself in two places, both on the same input: the Grant pre-check and `launch_task`.
3. **One builder of a step's request.** `RunCtx::step_start(task, role)` is lines `engine.rs:1177-1192` moved out of `launch_task`: the run's settings, the repo agent, the extension's MCP names and the Role's own model and effort. The start, `launch_task`, the resume and both rule approvals use it. `ctx.start_for(&root.id)` (`:275`) lacks the Role's model and the MCP names, so a check built on it could pass a run whose step is refused later (AC53).
4. **Refuse before the Grant, then cut the Grant's fill.** The ceiling is checked on the request as asked, before `grant::compose` (AC49: the refusal comes first; AC43: before the root exists, and `compose` takes the `Task`). `compose` hands the Grant's own `allow` to a request that names none (`grant.rs:154-155`), which would add tools that the ceiling does not hold. So for a step with a definition, `start_run` cuts the effective allowed list to the request's after the Grant (`ceiling::after_grant`). A request with no tool then gets none, as in the table of 13.3. The Grant's other answers are unchanged (AC51).
5. **The Execution's pair never comes from a client.** It is not a field of `ExecutionStart`, the wire type of `execution.start`, whose `agent` is already the repo agent. It travels as `start_run(.., agent: Option<&AgentPin>)` and is written by the `INSERT` of the Execution itself.
   - **The pin has three states** (R5). `AgentPin { role, def: Option<PinnedDef> }`, with `PinnedDef { version, ran, hash, limits }`:
     - a Role **missing** from the run's map is refused;
     - `def: None` means the Role has no record (explicit, never a default);
     - `def: Some` means a definition.
   - **Two version numbers.** `version` is what the run's transaction compares (the version now) and the `rev_after` of the `agent_def.run` row. `ran` is what each Execution records (`agent_version`).
     - At a start, the two are equal.
     - At a resume, `ran` is the version the run began under, from the snapshot, because the resumed steps run the snapshot's Role text and limits. `version` is the version now.
   - Merged with the `DefPin` of the first draft: the store takes the same type.
6. **A typed refusal out of the funnel.** `wfrun_start_in`, `wfrun_start_with` and `wfrun_start_by` all return `Result<WorkflowRun, StartError>`; `wfrun_start_by` goes through `_with` (R6).
   - `StartError { body: ErrorBody, def: Option<Refusal> }` has `From<ErrorBody>` (so `?` works unchanged), `From<StartError> for ErrorBody`, and `impl Deref<Target = ErrorBody>`, so the test readers of `.code` and `.message` compile unchanged.
   - `Deref` does not cover a move out of a field. Those spots change: `phone_ops.rs:803` (`e.message`, which becomes `e.body.message`), `api.rs:526` (`Err(e)`, which becomes `Err(e.into())`), and the arms of `made` at `api.rs:503-512`, which must share one error type (`StartError`, with `.map_err(StartError::from)` on the `ErrorBody` arms).
   - The column rule reads its word from `def`, never from the text: the 13.3 texts are localised and carry the Role id, so `rule_word`'s equality can never match them. The API queue and the phone read `def` to put the request back to pending (14.6).
   - The full list of callers that change is in 14.14 risk 7.
7. **The terminate check reads the Roles of each unfinished stage from the run's snapshot.** It does not read `wf_run_steps` alone, for two reasons:
   - `wf_run_steps` has no fixer row (`store.rs:1491` seeds steps only).
   - While the fixer runs, the stage's step rows are `succeeded`, and they become `pending` again only after it (`wfstage_next_round`, `engine.rs:903-908`). A step row alone would miss a Role that runs again in the next round.
   No new column: the snapshot is parsed inside the terminate's transaction.
8. **The monitor's `approvalHash` is computed when shown and never stored.** Cap: `monitor_rule_hash`.
9. **The seal of an unreadable record** writes `AgentLimits::default()` (runtime `""`, every list empty, no budget): under 13.3 it allows nothing.
   - When the `state` column reads `draft` (only the JSON is broken), the seal writes a **draft** with those limits, not a tombstone. A broken draft blocks `role.save` and `role.delete` (`agent_defs.rs:449-453`, `:476-480`), and a tombstone would keep the Role id forever for a record that never ran (R9).
   - When the column holds any other word, known or not, the seal writes `terminated` (a tombstone).
10. **The word of a refusal reaches only the owner's own Desktop answer** (R1; the EM's ruling of 2026-12-16 between Q13 and AC65).
    - Q13 (exact-word comparison, a refusal that names the word) is not in this spec. It is built from the EM's wording.
    - `Refusal` carries the word that is outside (`word: Option<Word>`) and its position in the request's list (`pos: Option<usize>`, from 1).
    - `Word(String)` derives nothing. It has no `Serialize` and no `Display`, and a **hand-written `Debug` that prints `Word(..)`**, so `StartError: Debug` holds and the tests' `.unwrap()` compiles (precedent for no printing: `phone_web.rs:155`).
    - **`claude::check_request` returns a typed error** (`CheckError { path, word: Option<Word>, pos }`), never a text with the word. `not_one_rule_text(t)` (`claude.rs:246`) and `{mode:?}` (`:221`) print the word today. With the typed error:
      - `build` formats the word into its own error, byte-equal to today's text (the process is the owner's, the text goes to the run's failure);
      - `agent_def.save` and the two approvals format it through `Refusal::owner_text`;
      - a start formats the fixed text.
    - **The save checks secrets first.** `validate_def`'s secret check (V2-1, `agent_defs_tests.rs:341`) runs before `check_request`, so a word that holds a secret is refused naming the field, never echoed.
    - The `message` of every `StartError` is always the fixed text: the list name and the position, never the word ("…: công cụ được phép (mục 2)").
    - Only two kinds of handler format the word: the approval handlers (`monitor.rule_approve`, `column_rule.approve`) and the save handler (`agent_def.save`). Each is `Need::Desktop` and answers the owner's own data to the owner.
    - Everything else gets the fixed text: a hand `wfrun.start` (not on the EM's list), events, audit rows, logs, `lastError`, the card line, the phone page, extensions, step notes and every refusal at run time.
11. **A repo agent bound to a Role with a definition must inline, or the run is refused** (R2, security Blocker).
    - Today `agentfile::inline` returns `None` in five cases: no file, a link, over 64 KiB, an empty body, bad front matter. `build` then sends a bare `--agent <name>` (`claude.rs:262-269`), and the CLI loads a user-level or built-in agent with its own model, permission mode, MCP servers and hooks, which no layer saw.
    - For a Role with a definition, that is refused at three points. At approval and at start, `agents_check` calls `agentfile::inline(cwd, name)`. In `build`, `RunRequest.pinned: bool` is set by `start_run` for a pin with `def: Some`, because a step can delete the file after the start check.
    - In `build`, `inline` is still called once: `pinned` with `None` is `Invalid`. An unpinned request builds byte-equal argv (AC40).
    - **The model: the pair is refused.** A ceiling with a model, beside a bound repo agent, is refused with reason `agent_file`. Why:
      - how the CLI resolves `--model` beside `--agent` is unmeasured;
      - which model words the `--agents` JSON takes is unmeasured too;
      - a refusal is safe without a probe, and a ceiling with no model has nothing to enforce.
      A step-0 probe (`claude-haiku-5-5`, `--model` beside an inlined agent) may lift this later, as a ticket of its own.
    - Rule starts pass no `agents` (`monitors.rs:432`, `column_rules.rs:418-429`), so today the approval check refuses nothing for a rule. It stays, because it is the same code as the start.
    - The reason is a **new word, `agent_file`**, not a tenth bound path. The nine paths are pinned by AC47 and by the V2-1 field test. The card word is `agent_ceiling`.
12. **One check of permission words, shared by the save, the start and `build`** (R3, security Major 2).
    - `claude.rs:195-247` becomes `claude::check_request(model, mode, allow, deny, folder: Option<(&Path, &Path)>) -> Result<(), String>`. It covers the model's characters, the permission-mode list with `auto` and `bypassPermissions` refused, `plain()` on each word, and `one_rule` on each allow word. The `Edit` allow rule with a path outside the folder is checked only when a folder is given.
    - `build` calls it, with the texts byte-equal (the A0 literals). The folder is passed in as both paths (`:228`), because `canonicalize` reads the disk.
    - `validate_def` calls it on the ceiling with `folder: None` when `limits.runtime == "claude"`.
    - `agents_check` calls it on each `within` output with the rule's or the run's folder.
    - `ceiling.rs` stays pure: it does not call it.
    - Not retroactive: a record stored before is checked at its next save, and at every start by `agents_check`.
    - **The premise of the reviews, corrected:** `build` drops `Read`, `Grep` and `Glob` allow words silently (`claude.rs:226`); it does not refuse them. A ceiling may list them and they give nothing: reads are the folder rules of IKE-335.
    - Still refused only by `build`, and stated: a folder that is not there (`:178`), a real path that changed between the check and the run, the schema, the MCP configuration, and a budget that is not a number above zero.
13. **The run's map fails closed** (R5, security Major 4).
    - `run_ctx` becomes `pub(super)`, because the approvals call it. It takes the start read as a **required** argument: `now: &BTreeMap<String, Option<AgentNow>>` (one entry for each Role it will launch, `None` = no record), the Roles to check, the folder and `At`.
    - **It runs `agents_check` as its last step** and stores the pins in `ctx.defs`. So there is no circle: the check needs the built `RunCtx` (`step_start`), and the pins come out of it. `agents_check` therefore has one caller, `run_ctx`.
    - `launch_task` refuses a Role missing from the map (`Launch::Failed`, the unreadable text).
    - `start_run` refuses a Task with a run link (`task.run.is_some()`) and no pin. A hand `execution.start` or `plan.propose` on a step's Task is refused before that, by `refuse_step` (`server.rs:463`, `:488`), as today.
    - On resume, the map holds the Roles of `stages[si..]` only. A missing Role is refused, never read as "no definition". An `agent_reads` error is `Unreadable`.
14. **A sub-task of a run step goes through the check** (R10).
    - The proposal body keeps the parent's `execution` (`subtask.rs:83`). After step 34 that row carries `agent_id`.
    - `subtask_approve` reads it. When it is set, the Role's record is read now: it must be `available`, and `within` runs on the sub-task's start, with the folder check of decision 12. The Execution gets the pin.
    - This runs before `create_by` (`subtask.rs:114`), so a refusal leaves nothing. `subtask_approve` returns `StartError`, so the queue puts it back to pending (14.6). Today `:119` would turn the refusal into `Internal` and `failed`.
    - The budget is per lần chạy: the sub-task gets a full cap, as a fix round does.
    - Gap, stated: a Role whose first definition came after the parent started has a parent Execution with no `agent_id`, so its sub-tasks are not checked. The parent ran without a definition too.
    - The `Read`, `Grep` and `Glob` that `subtasks.rs:122` adds for an empty parent list are dropped by `build` (decision 12). For a sub-task with a pin, `after_grant` removes them (Q12 = a).

### 14.2 Data: store step 34 (AC37, AC38)

`MIGRATIONS` ends at step 33 (`store.rs:444-462`): the step is **34**. The engineer re-checks the number at build time and the skill `host-store-step` applies.

```
// 34: the definition a lần chạy ran under (IKE-338, docs/v2-agent-definitions-spec.md 14.2). NULL for a run of a Role with no record and for
// every row made before. It RAISES the floor to 34: a run's snapshot now holds the ceiling that a resume enforces, and an older host would resume
// without it.
"ALTER TABLE executions ADD COLUMN agent_id TEXT;
 ALTER TABLE executions ADD COLUMN agent_version INTEGER;
 INSERT INTO store_floor VALUES (34, 34);"
```

Each `ALTER` starts a line of its own (the release check, `release-steps.check.mjs:15`, matches the `agent_version` statement). Store code:

- **`execution_create_as`.**
  - `Store::execution_create_as(task, session, runtime, mode, by, agent: Option<(&str, u32)>)` writes both columns in its `INSERT`, from `(pin.role, def.ran)`.
  - `execution_create_with` (`store.rs:1136`, about 20 callers, most in tests) becomes a wrapper that passes `None`.
  - `execution_row` (`:2450`) reads both columns.
  - The wire `Execution` (`host_proto/task.rs:361`) gains `agent_id: Option<String>` and `agent_version: Option<u32>`, both `#[serde(default, skip_serializing_if = "Option::is_none")]`. The literals at `store.rs:1152`, `tasks.rs:1107` and `host_proto/tests.rs:424` gain `None` for both.
- **`NewRun` keeps its fields.** It has about 30 literals in tests across 15 files.
  - `wfrun_create_linked` (`:1468`) gains a parameter `defs: &[AgentPin]`. Its two callers are `engine.rs:305` and the test helper `store/column_rules.rs:542`, which passes `&[]`.
  - `wfrun_create` (`:1461`) passes `&[]`.
- **The check and the rows** are one function of `store/agent_defs.rs`, `pins_in(tx, defs, by, s)`. That file is the one allowed to read `agent_defs`, by the V2-1 scan at `agent_defs_tests.rs:1243-1245`.
  - It runs after `switch::refuse_in` (`:1473`), in the run's transaction.
  - A pin with `def: Some` needs `SELECT version, state FROM agent_defs WHERE role_id = ?` to equal `(def.version, 'available')`. A pin with `def: None` needs no row.
  - Otherwise it fails with the fixed text `DEF_CHANGED`, read back by equality as `RULE_REVOKED` is.
  - It then appends one audit row for each pin with a definition: `NewRow::new("agent_def.run", decided_by, None, "agent_def", role)`, with `rev_after` = `def.version` (the version the transaction checked) and `outcome` = the hash. These rows come before the `wfrun.started` row (`:1499`).
- **`wfrun_resume`** (store, `:1776`) gains `defs: &[AgentPin]` and calls `pins_in` in its transaction. There is no wrapper: its one test caller (`store/switch.rs:699`) passes `&[]`.
- The old-data test: a store made by the code of step 33 (with a run, an Execution and an `agent_defs` row) is opened. `user_version` becomes 34, every earlier row is unchanged, both columns are NULL, the floor row is `(34, 34)`, a host of step 33 refuses the store, and `a_database_of_a_newer_host_is_refused_and_left_alone` is unedited.

### 14.3 The start read

- **Store** (`store/agent_defs.rs`): `AgentRead { role, version: u32, state: String, enforced: String }`, a type with no `stored` field.
  - A private `reads_in(c, ids)` backs two functions: `agent_reads(ids)`, with its own lock, and `agent_start_read(used)`, which reads `wf_roles_in(c)` filtered by `used`, then `reads_in`, under one lock.
  - `agent_limits_in_force` (`:125`) is deleted. Its store tests (`:340-402`) move to `agent_reads`, and the scan that cuts the source at `fn agent_limits_in_force` (`agent_defs_tests.rs:1253`) cuts at `fn reads_in`.
- **Tasks** (`tasks/agent_defs.rs`): `start_read(&self, w: &Workflow) -> Result<StartRead, Refusal>`, where `StartRead { roles: Vec<Role>, hash: String, now: BTreeMap<String, AgentNow> }` and `AgentNow { version: u32, state: AgentState, limits: AgentLimits }`. `AgentNow` replaces the name `Held`, which collides with `Ready::Held` and the test adapter `Held`.
  - Every row is parsed, drafts included.
  - A state word the host does not know, or `enforced` that does not parse, gives `Refusal::unreadable(Some(role))`. A store error gives `Refusal::unreadable(None)`.
  - **No error is ever an empty map** (AC45). `hash = content_of(w, roles, non-draft subset)`, so every hash stays byte-equal to V2-1's (AC19).
  - `content_now(w, roles)` stays for the hash-only callers (`monitors.rs:242`, the V2-1 tests). It is re-based on `agent_reads` and the same parse, and still answers `("", empty)` on error: an approval refuses `""` already (`monitors.rs:498`, `column_rules.rs:192`).
  - Change from V2-1: a draft whose JSON is broken now fails the read (V2-1 never read drafts). This fails closed (14.13 j).
- **Snapshot** (AC39): `json!({workflow, roles})` gains `"agents": {role: {version, limits}}` only when at least one Role used has a record. With none, the bytes are those of today (`engine.rs:282`).
- **`RunCtx`** gains `defs: BTreeMap<String, AgentPin>`, the required argument of `run_ctx` (decision 13). The field `agents` is taken by the repo agents (`engine.rs:61`).

### 14.4 The enforcement funnel

**In one sentence:** every Role-aware start reads the definitions once (`start_read`). It then runs `agents_check` on that read, with the request `RunCtx::step_start` builds for each Role the workflow uses, its repo agent and its folder. It writes the pins that come back into the run's transaction, which checks the versions again. Each step then re-applies `ceiling::within` to the same pin with the same builder, and `build` refuses a pinned step whose repo agent does not inline.

`ceiling.rs` (pure):
- `within(l: &AgentLimits, req: &ExecutionStart, runtime: &str, mode: RunMode) -> Result<ExecutionStart, Outside>` follows 13.3 row by row. `Outside { path: &'static str, word: Option<Word>, pos: Option<usize> }`.
  - **Runtime:** the runtime must equal `l.runtime`.
  - **Modes:** `mode` must be in `l.ceiling.modes`.
  - **Model:** a model asked must equal the ceiling's when it names one. When none is asked, the ceiling's model is set.
  - **Permission mode:** the mode (or `default`) must be in `permission_modes`, and `auto` and `bypassPermissions` are refused always.
  - **Allowed tools:** each word must be in `allow` and not in `deny`, by exact text. An empty `allow` refuses any word.
  - **Never allowed:** `deny` is the request's list joined with the ceiling's.
  - **Budget:** each limit above the ceiling's is refused. A limit absent takes the ceiling's.
  - The error is the bound path (`"runtime"`, `"ceiling.modes"`, ..., `"budget.maxSeconds"`), plus, for the two tool lists, the word that is outside and its position in the request's list (decision 10). It never refuses a request that is inside, and it never adds a tool, a mode or a permission mode.
- `after_grant(asked: &ExecutionStart, eff: &mut Effective)` runs `eff.permissions.allow.retain(|t| asked allow contains t)`.

`Tasks::agents_check(&self, ctx: &RunCtx, now: &BTreeMap<String, Option<AgentNow>>, roles: &[String], cwd: &str, at: At) -> Result<BTreeMap<String, AgentPin>, Refusal>` (`At::{Start, Approval}`) is called by `run_ctx` only, as its last step (decision 13). It goes over `roles`. That is `roles_used(&ctx.workflow)` (steps and fixers) for a start and an approval, and only the Roles of `run.stages[si..]` for a resume (AC44), so a paused Role of a stage that succeeded does not refuse it. For each Role:
- A Role with no record gets `AgentPin { def: None }`.
- At `Start`, `now.state` must be `Available`: `draft` (shown configured or not) is `not_available`, then `paused`, then `terminated` (a tombstone is terminated).
- At `Approval`, only `Available` records are composed (14.6).
- Then `within(&now.limits, &ctx.step_start("", role), &ctx.runtime, Headless)` runs. Its error is `Refusal::ceiling(role, version, path, word, pos)`.
- Then, on the `within` output: `claude::check_request(.., Some(folder of cwd))` (decision 12). Its error is the ceiling refusal of the path it names. Then the repo agent: `ctx.agents[role]` set and `agentfile::inline(cwd, name)` gives `None`, or set beside `limits.ceiling.model`, gives `Refusal::agent_file(role, version)` (decision 11).
- The whole workflow is refused at the first refusal (D24).
- The map of pins (one entry for each Role in `roles`) is what the run's transaction and `ctx.defs` get.

**Who calls it** (each pinned by the scan, 14.11):

| Path | Where | What changes |
| ---- | ----- | ------------ |
| `wfrun_start_in` (Desktop with or without a Việc, monitor rule `monitors.rs:452`, column rule `column_rules.rs:430`, API queue `api.rs:510`, phone `phone_ops.rs:786`, reaction `reactions.rs:556`) | `engine.rs:229-243` | `start_read` replaces `:229-230` and runs for **every** start (today `content_now` runs only when `approved` is set, `:238`: the fail-open of AC45). The compare uses `read.hash`. `run_ctx` (`:243`), with the read, runs `agents_check(At::Start)` **before** the lock and the root (`:249`, `:268`), so a refusal writes nothing (AC43). The Grant's pre-check (`:274-281`) composes, for each Role with a definition, that Role's `within` output instead of `ctx.start_for`. The ceiling may have set a model that the Grant refuses (`grant.rs:164`), and that must refuse the start, not the step (AC53). Roles with no record keep today's sample (AC40). The pins go to `wfrun_create_linked(.., defs)`, the `agents` key into the snapshot, and the map into `run_ctx`. `DEF_CHANGED` becomes `Refusal::changed`. Its root was made before, and it is cancelled as today (`:307-310`, AC56) |
| `launch_task` (each step and the fixer, `engine.rs:890`, `:1129`) | `engine.rs:1134` | First, before the Task of the step is made: the pin of the Role in `ctx.defs`; a missing one is `Launch::Failed` (decision 13). Then `step_start` and, for `def: Some`, `ceiling::within` (the same input as at start, so the same answer: AC53). Its error is `Launch::Failed(fixed text)`. Then `start_run(&start, &ctx.runtime, Purpose::Step, Some(pin))`. **No read of a definition.** |
| `start_run` | `tasks.rs:659` | New parameter `agent: Option<&AgentPin>`. A Task with a run link and no pin is refused. With `def: Some`: `after_grant` runs on the result of `admit` (`:699`), `RunRequest.pinned = true`, and `execution_create_as` (`:718`) gets `(role, def.ran)`. Callers: `launch_task` passes the pin; `subtask_approve` passes its pin or `None`; `tasks.rs:430` and `:834` pass `None` |
| `wfrun_resume` | `engine.rs:390` | Its own read and compare (14.5), then `agents_check(.., stages[si..] Roles, root.cwd, At::Start)` |
| `monitor_rule_approve`, `column_rule_approve` | `monitors.rs:481`, `column_rules.rs:180` | `agents_check(.., rule's repo, At::Approval)` (14.6) |
| `subtask_approve` | `subtask.rs:94` | Through the check when the parent Execution has `agent_id` (decision 14) |
| `claude::build` | `runtime/claude.rs:174` | `pinned` with a repo agent that does not inline is `Invalid` (decision 11); `check_request` is shared (decision 12) |
| `execution.start`, proposal run, Plan steps (`orchestrator.rs:360`), a sub-task of a parent with no `agent_id`, `start_terminal` (`tasks.rs:461`), the phone's chat answer `claude_reply` (`phone.rs:320`) | | none: they name no Role (AC46) |

### 14.5 Availability, the race, resume, terminate (AC41 to AC45, AC55, AC56, AC59, AC60)

- **Only `available` starts**, decided once from the start read (Q7 = a). Later steps use `ctx.defs` and never look at the state again.
- **The race with `agent_def.save|move` and `role.save`** (AC55, AC56):
  - Those writes raise `version` in their own transaction (`store/agent_defs.rs`, under `self.lib()`).
  - The run's transaction re-checks `(version, 'available')` and absence for every Role used (14.2).
  - Both transactions take the one `conn` mutex, so one of them is first. The terminate is then refused as busy (the run's pending steps are in), or the start is refused with `changed`.
  - The test hook is the existing `after_root` (`engine.rs:269-272`), so the window is between the read and the run's transaction.
- **Terminate busy** (AC60): `busy_in` (`store/agent_defs.rs:93`) runs in the terminate's transaction, as it already does after the update there. It is the V2-1 check **or** the new one (R9).
  - The V2-1 check, kept: a step row of the Role in state `running`, under any run.
  - The new check, the query: `SELECT r.snapshot, st.stage FROM wf_runs r JOIN wf_run_stages st ON st.run_id = r.id WHERE r.state = 'running' AND st.state IN ('pending','running')`.
  - For each row: parse `{workflow: Workflow}`. The Role is busy when it is a step's Role or the `fix_loop.fixer` of that stage.
  - This covers a running or pending step, the fixer, and the steps that run again after the fixer (decision 7).
  - **A snapshot that does not parse counts as busy** (fail closed: the owner cancels the run).
  - A pause stays unchecked.
  - The V2-1 test `terminating_is_refused_while_a_step_of_the_role_runs_and_pausing_is_not_and_a_pending_step_does_not_block` (`agent_defs_tests.rs:847`) asserts the opposite of AC60 for a pending step and is rewritten.
- **Resume** (AC44), in `wfrun_resume` after the extension check (`engine.rs:444`) and before `store.wfrun_resume` (`:463`):
  1. The snapshot struct `Kept` (`:423`) gains `#[serde(default)] agents: BTreeMap<String, {version, limits}>`.
  2. `agent_reads` runs for the Roles of `run.stages[si..]` (steps and fixers). Its error is `Refusal::unreadable` (decision 13).
  3. For each of those Roles: no record then and none now passes. A record now and none kept is `changed`. A record kept and none now is `changed`. Otherwise a state other than available is refused by its state, and `limits != kept.limits` is `changed`, with the AC44 text and code `Exists`.
  4. The comparison is on the limits, not the version: a `role.save` raises the version, and the resumed steps run the Role text the snapshot kept.
  5. `agents_check(.., roles of stages[si..], root.cwd, At::Start)` runs on the kept limits. Each pin gets `version` = the version now and `ran` = the snapshot's version (decision 5): **the Executions of a resume record the version the run began under**. The pins go into `store.wfrun_resume(.., defs, s)`, which re-checks `(version now, available)` and writes the `agent_def.run` rows with `rev_after` = the version now.
  6. A run made before step 34 has no `agents` key, so it resumes only when none of its Roles has a record now (risk 1).

### 14.6 Refusals, approval-time refusal, the reason words (AC45, AC49, AC52, AC65, AC71)

- `Refusal { role: Option<String>, version: Option<u32>, reason: Reason, path: Option<&'static str>, word: Option<Word>, pos: Option<usize> }`. `Reason::{NotAvailable, Paused, Terminated, Ceiling, Unreadable, Changed, AgentFile}`: the six words of 13.3, plus `agent_file` (decision 11). `Refusal` has no `Debug`, because `Word` has none (decision 10).
- `agent_file` text: "agent «{role}» gắn với một agent của repo mà host không đọc được tệp, hoặc trần của nó đặt mô hình bên cạnh agent đó; lần chạy không bắt đầu" / "agent {role} is bound to a repo agent whose file the host cannot read, or its ceiling sets a model beside that agent; no run starts". Code `Forbidden`. Column word `agent_ceiling`.
- One method `def_refusal(&self, r: &Refusal, workflow: &str, by: &str) -> StartError` writes the event `agent_def.refused` `{role?, version?, reason, path?, pos?, workflow, decider: by}`. It builds the `ErrorBody` with the code of 13.3 and the **fixed** text: the list label and " (mục {pos})" / " (item {pos})", never the word. Every start refusal goes through it.
- `Refusal::owner_text(&self)` formats the word. Only `monitor_rule_approve`, `column_rule_approve` and `agent_def_save` call it (AC73). `agent_def_save` turns the `CheckError` of `check_request` into a `Refusal` first. A scan test pins `owner_text(` to those three functions (by `body_of`), and `build` formats its own `CheckError` in `runtime/claude.rs`.
- The V2-1 test `the_new_files_name_no_start_function_and_no_refusal_function_because_v2_1_starts_nothing` (`agent_defs_tests.rs:1210-1218`) loses its `refuse_` word **on purpose**: the module now builds refusals. The start words stay (AC25: the module starts nothing).
- A store error has no Role: its text is "định nghĩa agent không đọc được nên chưa bắt đầu được lần chạy" / "the agent definitions cannot be read, so no run starts" (`Internal`; 14.13 f).
- **Column rule words** (AC71): `RULE_AGENT_OFF = "agent_off"` (not available, paused, terminated, unreadable) and `RULE_AGENT_CEILING = "agent_ceiling"` (ceiling). Both are constants beside `rule_word` (`store/column_rules.rs:67-80`), pinned with the other words in the test at `:690`.
  - `stop_of` (`column_rules.rs:73`) takes `&StartError` and maps `def` first; `changed` stays `failed`.
  - The stored line holds the word only.
  - Today's Desktop shows its generic line (`columnRules.ts` `asReason`): no `src/` change.
- **Monitor rule:** `lastError` keeps "the run did not start: {text}" (`monitors.rs:452`, `.body.message`), with the fixed text.
  - **Before `audit_signer`** (`monitors.rs:436`): `rule_start` makes one availability look (`start_read` plus the state of each Role), so a paused agent does not ask the key store, which can wait 5 s, on every pass (R9).
  - That look is a guard only. The funnel's own read stays the authority for the run (AC55).
  - Its refusal writes the event once per change: a map `monitors.refused_seen` (monitor id to `(role, reason, version)`), as `void_seen` does (`monitors.rs:261-266`). This differs from AC65's "every refusal" (14.13 m).
- **API queue and phone** (AC42, R4): both put a definition refusal back to `pending`.
  - `api.rs:520` does this for `InvalidArgs` only, so a paused agent (`Forbidden`) would leave the request `failed`. The match becomes `e.code == InvalidArgs || e.def.is_some()`.
  - `phone_ops.rs:805-811` gains an arm before the `failed` one: `Err(e) if e.def.is_some()` moves the request back to `pending`, with the fixed text as its note, and answers that text.
  - Either way the request waits until it is approved again with the agent available.
- **Approval-time refusal** (AC52, Q11 = a), in both approvals:
  - Where: in `monitor_rule_approve` after the rule check (`monitors.rs:492`), in `column_rule_approve` after the hash compare and **before** `audit_signer` (`column_rules.rs:198`).
  - The read: `workflow_get` then `start_read` gives one read. Its `hash` is the content stored by the approval (it replaces `rule_content` at `monitors.rs:496` and `column_rules.rs:190`), and its `held` is what is checked.
  - The request: the rule's start arguments, built by one function per file, shared with its start (`monitors.rs:432`, `column_rules.rs:418`). Then `run_ctx` (`pub(super)`, decision 13) and `agents_check(.., rule's repo, At::Approval)`. That includes `check_request` with the repo as the folder (decision 12), so a rule approved here is not refused by `build` for a word, a mode or a model.
  - Only `available` records are composed. "A definition that is not available does not refuse the approval" is taken literally: a paused, draft or terminated record is left to the start.
  - An error of `run_ctx` at approval is not an approval refusal. The check is skipped, and the start refuses as before (an extension's limits are not judged earlier than today).
  - The refusal is `InvalidArgs`: "quy tắc xin vượt trần của agent «{role}»: {mục}" / "the rule asks for more than the ceiling of agent {role}: {field}", followed by the word through `owner_text` ("… công cụ được phép «Bash(rm:*)»"). There is no event, nothing is stored, and no audit row is written.
- **Events and audit:** `agent_def.run` is added to the decision kinds (`host/audit.rs`), written by the start's signer (`Class::Refused`). An event or row holds ids, versions, the reason word, the path, the position, the workflow id and the decider string. It holds no tool word, model, path or text (canary test of AC65 and AC73).

### 14.7 Monitor `approvalHash` (AC62 to AC64)

- **`HostMonitor`** (`msg.rs:629`) gains `approval_hash: Option<String>`, with `#[serde(default, skip_serializing_if = "Option::is_none")]`.
  - It is set only in `shown` (`monitors.rs:274`): `approval_hash(&rule_hash(&m), &content)` when a rule is present, approved or not, and the content is not empty. `approval_hash` is the column rule's own function (`column_rules.rs:117`), made `pub(super)`.
  - **One content read for each shown monitor that has a rule** (R8; the Desktop polls every 15 s). `shown` reads `rule_content(&m.workflow)` once and passes it to `rule_void_with(&m, &content)` and to `approval_hash`. `rule_void(m)` stays for its two other callers (`rule_on`, `:271`; `rule_start`, `:408`), and it reads the content and calls `rule_void_with`.
  - `"approvalHash"` is added to the removal list of `rule_hash` (`monitors.rs:226`), so no stored hash changes (AC63).
  - `Store::monitor_body` writes it as `None`, so a client's value in `monitor.save` is never stored.
- **The command:** `MonitorRuleApprove(IdRef)` (`msg.rs:239`) becomes `MonitorRuleApprove(MonitorApprove)`. `MonitorApprove { id, #[serde(default, skip_serializing_if = "Option::is_none")] approval_hash: Option<String> }` has no `deny_unknown_fields`, as `IdRef` has none (`msg.rs:848`).
  - Today's Desktop sends `{id}` and it decodes.
  - The host refuses a hash that is not the one computed now from the same `start_read` as the approval, with the column rule's text (`column_rules.rs:196`).
- **The cap:** `CAP_MONITOR_RULE_HASH = "monitor_rule_hash"` beside `CAP_AGENT_DEFS` (`msg.rs:502`), listed in `hello`. PROTO stays 1, and no enum variant or `ErrorCode` is added.
- **Cost:** one read for each monitor that has a rule, for each list, as today for approved ones (risk 3).

### 14.8 Tauri forwarding (AC67, AC69)

- **`pty_host.rs`:**
  - `agent_def_list`, `agent_def_save` and `agent_def_move` go through `self.viec(CAP_AGENT_DEFS, Command::AgentDef…)`, which checks the local host and the cap.
  - `viec_ready` (`:596-615`) gets a branch for `CAP_AGENT_DEFS`: "host này chưa có định nghĩa agent; dừng các terminal rồi mở lại ikeTerm để chạy host mới" / "this host has no agent definitions yet; stop the terminals and open ikeTerm again to run a new host". Without it, the cap would get the "chưa có Việc" text.
  - The three `#[tauri::command(async)] host_agent_def_list|save|move` follow `host_column_rule_*` (`:2111-2132`).
  - `monitor_rule_approve(&self, id, approval_hash: Option<String>)` sends the hash only when the `hello` of **that** host lists `monitor_rule_hash`. The path is `monitored()`, so a remote host is reached too, and its own `hello` decides.
  - `host_monitor_rule_approve` (`:1614`) gains `approval_hash: Option<String>`. Today's caller (`hostMonitors.ts:308`) leaves it out, so it is `None`.
- **`lib.rs`:** the three commands are registered (beside `:380-384`).
- **Tests:** `VIEC_COMMANDS` (`pty_host.rs:3231`) goes from 19 to 22. `sent(...)`-style tests use a fake link with and without each cap, and with a remote host (`not_local`). `a_new_desktop_against_an_old_host_keeps_working` (`:2745`) is extended. No file under `src/` changes (Gate A).

### 14.9 Corrupt record, seal, `filled` (AC61, AC72)

- **`agent_def.list`** (`tasks/agent_defs.rs:289-294`) splits the rows. A row that reads goes to `agents`. One that does not goes to `unreadable: Vec<AgentUnreadable { role, version }>`, a new field of `AgentDefsOk` (`host_proto/agent_def.rs:134`) with `#[serde(default, skip_serializing_if = "Vec::is_empty")]`. The version column is an integer that reads even when the JSON does not, and the move needs it for its compare (14.13 c).
- **`agent_def.move`** (`:370`): `stored_state` (`:377`) and `parse` (`:388`) are read as one `Result`. On an error with `to == Terminated`, the seal is written:
  - the version compare as today;
  - `enforced = to_json(&AgentLimits::default())`, `stored` = empty notes;
  - `Class::Stop`.
  - **When the `state` column is the word `draft`** (decision 9), the state stays `draft`. The audit row is `agent_def.saved` (from `None` to `draft`), the event is `agent_def.saved`, and the answer is the record in `draft`. A draft goes with its Role, so `role.save` and `role.delete` work again.
  - **Otherwise** the state becomes `terminated`, with `check_busy: true`. The audit row is `agent_def.terminated`, with `from_state` `None` and `outcome` the sealed hash, and the event is `moved` with `from: "unreadable"`.
  - On an error with any other target, the unreadable `Internal` text is returned, as today. `agent_def.save` is unchanged (`Internal`).
- **V2-1 tests that change:**
  - `agent_defs_tests.rs:711` and `:1288` now expect `Ok` with `unreadable == [{dev, v}]`.
  - `:1290` stays (available refused).
  - `:709-710` stay (paused, broken JSON: `("", empty)`).
  - New cases: an in-force record sealed and then read; a broken draft sealed back to a draft, then its Role saved and deleted.
- **`filled()`** (`:200`) adds `!l.ceiling.modes.is_empty()`. The text at `:402-403` names the run mode: "chỉ chuyển sang Sẵn sàng khi Role có chỉ dẫn, có runtime của host, ít nhất một loại chạy, một chế độ quyền và một giới hạn thời gian hoặc chi phí" / "an agent becomes available only with an instruction in the Role, a runtime the host has, a run mode, a permission mode and a time or a cost limit". `limits()` in the V2-1 tests (`agent_defs_tests.rs:81`) already sets a run mode. Only the tests that build their own ceiling need checking.
- **`validate_def`** calls `claude::check_request` on the ceiling with no folder (decision 12). Its error names the word, because `agent_def.save` is a Desktop-only answer (decision 10).

### 14.10 The fake adapter (AC57)

`FakeAdapter` (`runtime/fake.rs:115`) **does not record** the `RunRequest` it gets. No new seam is needed. `engine_tests.rs` already registers adapters that record it (`Canned`, `:324`; `Looped` and `looped()`, `:579`, `:605`; also `Spy`, `tasks.rs:1561`). AC57 uses one of them, and `claude::build` (`runtime/claude.rs:174`, `pub`) is called on the recorded request for the argument list.

### 14.11 Tests by criterion (Rust, one named test per row unless said)

- AC37 old-data store test (14.2).
- AC38 and AC39: two Roles, a fix loop, a `role.save` and a pause between steps; read the snapshot, the Executions and `audit_log` by SQL.
- AC40, AC54, AC63, AC68: stored literals captured **in step A0, on the current commit, before any code change** (14.15). They cover snapshots, answers, `claude::build` argv and a stored monitor `ruleHash`. Ids, times and folders are masked, and on Windows the `\\?\` prefix and the backslashes are normalised.
- AC41: six-case table.
- AC42: one test per path. The API case and the phone case both show `pending` after the refusal, then a start after `available`.
- AC43: kill switch, fence, then definition; counts of `tasks`, `executions`, `wf_runs`, `gates` and `audit_log`.
- AC44: six cases (paused, terminated, limits changed, version raised by `role.save` only, new definition, pass). The pass case reads `agent_version` = the snapshot's version.
- AC45: corrupt `enforced` by SQL, then hand, monitor and column starts, then a seal, then a start.
- AC46: extend `switch.rs:980-990`:
  - `("start_terminal", …)`;
  - `("agents_check", [tasks/engine.rs 1])` (inside `run_ctx`);
  - `("ceiling::within", [tasks/agent_defs.rs 1, tasks/engine.rs 2, tasks/subtask.rs 1])`;
  - `("run_ctx", [tasks/engine.rs 2, tasks/monitors.rs 1, tasks/column_rules.rs 1])` (the start and the resume, plus the two approvals; the scan counts calls, not the definition);
  - `("wf_runs.lock().unwrap().insert", [tasks/engine.rs 2])` (`:323`, `:479`);
  - `("Purpose::Step", [tasks.rs 1, tasks/engine.rs 1, tasks/subtask.rs 1])`;
  - `("RunRequest::new", [tasks.rs 1])`;
  - `claude_reply` stays as it is (`:989`) and joins the no-Role list.
  The counts above are of production code (`prod_sources`), checked against the tree by the engineer before pinning. `start_run` keeps its counts. Four behaviour tests.
- AC73 (R1): a canary in a ceiling tool word, in `ceiling.model` and in the request. The canary is in the answer of `monitor.rule_approve`, `column_rule.approve` and `agent_def.save` only. It is in no event, no audit row (SQL dump), no host log file, no `lastError`, no card line, no phone page answer, no step note and no `ErrorBody` of a start. Plus a source scan: `struct Word` derives nothing, and `owner_text(` has exactly the three callers.
- AC74 (R2): for a Role with a definition, a bound repo agent with no file, a link, a file over 64 KiB, an empty body or bad front matter is refused at approval (when a rule could carry it), at start and in `build` (the file deleted after the start). A ceiling model beside a bound agent is refused. A Role with no definition builds byte-equal argv (the A0 literal).
- AC75 (R3): `check_request` is the one check. Every refusal that `build` makes for a word, a mode or a model is made by `agent_def.save` (with no folder) or by `agents_check` (with a folder): **the same refusals** (path and position), each in the text of its channel (AC73). The test uses a table of the refusals of `claude.rs:195-247`. `Read`, `Grep` and `Glob` are dropped, not refused.
- AC76 (R5): a Role missing from `ctx.defs` fails its step; a Task with a run link and no pin is refused by `start_run`; an `agent_reads` error on resume is `Internal` (unreadable). Plus the scan counts of AC46.
- AC77 (R10): a sub-task whose parent Execution has `agent_id` is refused when the agent is paused or the request is outside the ceiling, before any Task is made, and the request goes back to `pending`. One that passes records the pair.
- AC47: 27 cases in `ceiling.rs`.
- AC48: seeded sweep (`within`, then `grant::compose`, then `after_grant`), at least 1000 cases, in `ceiling.rs`.
- AC49 to AC51: per path, plus the Grant cut case and the Grant fill case.
- AC52: per rule kind (14.6).
- AC53, AC55, AC56: with the `after_root` hook.
- AC57 (14.10). AC58: two prompts byte-equal, plus a grep of the new texts.
- AC59, AC60 (14.5). AC61 (14.9, both seals). AC62 to AC64 (14.7). AC65: canary over every cause, in the channels of AC73. AC66: failing audit write, and one test per decider.
- AC67, AC69 (14.8). AC71: each cause stores its word. The old Desktop's list is read from `src/lib/columnRules.ts` itself (a Rust test opens `CARGO_MANIFEST_DIR/../src/lib/columnRules.ts` and finds that neither word is in `asReason`). AC72 (14.9).
- **V2-1 and older tests that change:**
  - `monitors.rs:1850`: AC52 now refuses that re-approval, because the rule asks `acceptEdits` and the `live_save` ceiling (`:1752`) allows only `plan`. The test makes the rule ask `plan`, or expects the refusal.
  - `store/switch.rs:699` and `store/column_rules.rs:542`: they pass `&[]`.
  - `agent_defs_tests.rs:711`, `:1288`, `:847`, `:1210-1218` (14.5, 14.6, 14.9).
- **Tests that change with `StartError`** (only where `Deref` is not enough):
  - `monitors.rs:1814-1819`;
  - `column_rules/trigger_tests.rs:906-908`, `:934`, `:993`, `:1005`, where `stop_of(&e)` gets the error itself;
  - `column_rules.rs:888-892`, `items_tests.rs:1155-1158`, `audit.rs:1852`, `audit_tests.rs:823`, `switch.rs:671`, `engine_tests.rs:1578`, `:1603`.
- **Where the V2-2 tests live.** The V2-1 scan allows `FROM agent_defs` (`agent_defs_tests.rs:1245`) and `UPDATE agent_defs` (`:1248`) in a few files only. So:
  - the tests that corrupt or read a record by SQL (AC45, AC55, AC56, AC61) go in a new sibling `tasks/agent_runs_tests.rs`, added on purpose to both allowed lists;
  - `ceiling.rs` is added to the files that must not name `AgentNotes` or `AgentDef` (`:1255`).

### 14.12 Security (flag: yes, `security-reviewer` before the build is merged)

Look at:
- (1) no read error is "no definition", for any start (AC45, 14.3);
- (2) `within` never adds, and `after_grant` removes the Grant's fill (14.1 decision 4);
- (3) the version check in the run's and the resume's transactions (14.2);
- (4) the seal path is the only bypass of `parse`, and it can only write allow-nothing limits to `terminated`;
- (5) a fixer whose snapshot does not parse counts as busy;
- (6) `approvalHash` is never stored, is outside `rule_hash`, and is sent by the cap of the host it goes to (remote included);
- (7) the pair is never client-set (not on `ExecutionStart`);
- (8) events and errors carry no field text (canary): the word reaches only the three Desktop-only answers, and `Word` cannot be printed (AC73);
- (9) the forwarding is local-only. **`host_agent_def_move` carries an approval-class decision**: a move to available is `Class::Refused`, `audit_signer` and `item_check` (`agent_defs.rs:408`, `:414`), `Need::Desktop`. It adds no other approval;
- (10) the API queue and the phone now wait again on a definition refusal; only a person approves again, so nothing loops by itself;
- (11) a bound repo agent that does not inline is refused for a Role with a definition, at start and in `build` (AC74);
- (12) `check_request` is one function shared by save, start and `build` (AC75);
- (13) the run's map fails closed (AC76), and a sub-task of a run step is checked (AC77);
- (14) **equal words, different meanings** (R10, stated, not fixed). The comparison is by exact text, and three kinds of word can be equal as text yet act differently:
  - a relative path inside a word resolves against each run's folder;
  - `mcp__<name>` is whichever server the extension has under that name;
  - a model alias (`opus`) moves with the CLI version.
  The owner who wants a fixed model writes a full model id.

### 14.13 Where this section changes the spec (for the analyst; sections 1 to 13 not edited by the architect)

- a. **13.3 "The compose check"**:
  - "A run's own request is what the run would hold after the Grant has been applied" becomes: the request as asked (with the step's MCP names and the Role's model and effort), checked **before** the Grant.
  - After the Grant, a step with a definition never receives the Grant's own allowed list when it asked for none.
  - **AC51** "the definition's layer is applied after it" becomes "the refusal before the Grant, the cut of the Grant's fill after it".
- b. **AC56 "nothing is written"**: a refusal found in the run's transaction (`changed`) leaves the root Lượt giao made before it, cancelled, as every refusal there does today (`engine.rs:307-310`). There is no run row, Execution or audit start row. AC43's "no Task" holds for every cause found before the root (availability, unreadable, ceiling).
- c. **AC61 and 13.3 "One record that cannot be read"**: the separate list holds `{role, version}`, not ids alone.
- d. **AC71**:
  - The words are `agent_off` and `agent_ceiling`, constants beside `rule_word`, mapped through a typed error and not through `rule_word`'s text.
  - `changed` stays `failed`.
  - "the word list of `rule_word` and its test are extended" becomes "the two constants and the pin test at `store/column_rules.rs:690`".
- e. **AC52**:
  - Only `available` records are composed at approval.
  - The text is "quy tắc xin vượt trần của agent «{role}»: {mục}".
  - No event.
  - An error of `run_ctx` at approval skips the check.
- f. **13.3 texts and AC45**: a store error has the Role-less text of 14.6, and its event has no `role`.
- g. **AC42 (proposal case)** needs the change of `api.rs:520` (14.6). Without it, the paused case ends `failed`, not queued.
- h. **13.6 (AC34 scan)**:
  - The new names allowed in the run path are `AgentRead`, `StartRead`, `Held`, `AgentPin`.
  - `agent_limits_in_force` is deleted, and the cut at `agent_defs_tests.rs:1253` moves to `fn reads_in`.
  - `AgentNotes`, `AgentDef`, `agent_def_get` stay banned there.
- i. **AC60**: "a step of the Role that is running or pending, or a stage whose fix loop names the Role" becomes "a stage of a going run that is not finished and whose steps or fixer name the Role", read from the run's snapshot. The reason: the steps of a fix round are `succeeded` while the fixer runs and run again after it (decision 7). A snapshot that does not parse counts as busy. The V2-1 test at `agent_defs_tests.rs:847` is rewritten, and AC60 gains a case "terminate during the fixer of a step's Role".
- j. **13.2 ("a draft is not read at all")**: the start read parses drafts, and a draft whose JSON is broken fails the read for every start of a workflow that uses its Role (fail closed). V2-1 ignored such a draft.
- k. **AC44**: the comparison is on the bound limits, not the version, and the Executions record the version now.
- l. **Q12: decided (a) by the PM on 2026-12-16** (13.11). 14.1 decision 4 builds it. a to l are applied by the analyst (line 751).

**After the design reviews (2026-12-16): new lines for the analyst** (the next free number is AC73; re-check before writing):
- m. **AC65** "every refusal writes one event": a monitor rule's refusal writes one event per change of `(role, reason, version)` (14.6). The canary channels are those of AC73, and "no test output" becomes "no `ErrorBody` of a start, and `Word` cannot be printed" (assertable).
- n. **13.3 "Texts of a refusal", AC49, AC52**:
  - a ceiling refusal of a start names the list and the position ("(mục {pos})"), never the word;
  - the word is added only in the answers of `monitor.rule_approve`, `column_rule.approve` and `agent_def.save`;
  - a hand `wfrun.start` gets the fixed text (decision 10).
  Q13 (PM, 2026-12-16) is not in 13.11: add it there as the EM worded it.
- o. **New AC73** (word channels, R1), **AC74** (repo agent, R2), **AC75** (one permission-word check, R3), **AC76** (fail-closed map, R5), **AC77** (sub-task, R10): the texts are in 14.11.
- p. **13.3 the refusal table, and the reasons of AC65**: a seventh reason `agent_file` (code `Forbidden`, card word `agent_ceiling`, text in 14.6).
- q. **AC42 and 13.3 "Where the owner sees a refusal"**: the phone approval goes back to `pending` too (`phone_ops.rs:805-811`), and AC42's phone case asserts `pending`.
- r. **AC44**: "records the pair of its read now" becomes "records the version the run began under (from the snapshot); the `agent_def.run` row holds the version now". Six cases.
- s. **AC46 and the 13.3 table "Which starts are checked"**:
  - the sub-task leaves the no-Role list when its parent Execution has `agent_id` (AC77);
  - the no-Role list gains `claude_reply` (`phone.rs:320`);
  - the scan gains `run_ctx(`, `wf_runs.lock().unwrap().insert(`, `Purpose::Step`, `RunRequest::new(` (14.11).
- t. **AC60**: busy is the V2-1 running-step check **or** the snapshot check. So "whatever their step rows say" no longer holds for one case: a stale `running` step row under an ended run still blocks the terminate. That is fail closed, by R9. AC60's case "a failed run with a pending step row" stays allowed; a `running` row does not.
- u. **AC61**: a broken record whose `state` column is `draft` is sealed back to a draft (audit `agent_def.saved`), not to a tombstone, and its Role can then be saved and deleted. A new case.
- v. **AC67 and 13.9** ("no new command offers an approval"): `host_agent_def_move` carries the move to available, which is approval-class (`Class::Refused`, `Need::Desktop`). It is the only approval-class command it adds.
- w. **13.6 (AC34 scan)**: the names allowed in the run path are `AgentRead`, `StartRead`, `AgentNow`, `AgentPin`, `PinnedDef` (`Held` is renamed).
- x. **13.9 and the risks of 13.9**:
  - the `--model` beside `--agent` risk is closed by refusing the pair (decision 11);
  - add the equal-words note (14.12 point 14);
  - add the sub-task's per-run budget and its gap (decision 14).
- y. **AC71**: the old Desktop's word list is read from `src/lib/columnRules.ts`, not from a Rust copy.
- z. **AC40, AC54, AC63, AC68**: the literals are captured in a first commit on the current code (step A0 of 14.15).

### 14.14 Risks

1. A run that failed or was cancelled before the upgrade, of a Role that has a definition now, can never resume ("start it again"). The same holds for any run whose Role got a definition later.
2. A host restart in the middle of a run fails it (`lose_run`); after a pause, its resume is refused. This is by design, and stated.
3. Monitor lists cost one content read for each monitor that has a rule (14.7).
4. A Role with a definition under a Task Grant no longer gets the Grant's allowed tools when the run names none: the owner names the tools in the run or the rule. This is a visible change for Grant users (PM Q12 = a, decided).
5. A ceiling with a model cannot be used beside a bound repo agent (decision 11) until a probe measures how the CLI resolves the two.
6. Exact-word comparison refuses a narrower pattern (`Bash(git status)` under `Bash(git:*)`). The owner copies the ceiling's words. Equal words can still mean different things (14.12 point 14).
7. **The `StartError` change** touches more than the six funnel callers.
   - Production: `api.rs:503-512`, `:520-526`, `phone_ops.rs:801-811`, `reactions.rs:556`, `column_rules.rs:73`, `:430`, `monitors.rs:452`, `subtask.rs`, `server.rs` (the `wfrun.start` and Việc start arms), and the wrappers `wfrun_start` and `wfrun_start_item` (`engine.rs:165`, `:187`), which answer `ErrorBody` through `From`.
   - Tests: the list in 14.11.
   - `Deref` keeps the field reads compiling. A move out of a field is a compile error, never a silent one.
8. The monitor's pre-check is a second read of the definitions, before the key. A change between it and the funnel's read is caught by the funnel (AC55), and the pre-check only saves a key wait.
9. A sub-task's parent that started before its Role had a definition leaves its sub-tasks unchecked (decision 14). A sub-task has no version re-check in a transaction, and the terminate's busy check cannot see it, so a terminate can land while a sub-task of that Role still runs. The sub-task stays inside the limits read at its approval.

**Not verified:** `reactions.rs:556` beyond the call; the V2-1 command variant names for the forwarding; `steprun.rs` (AC58 relies on no change there); the exact scan counts of AC46 (to be read from the tree before pinning); the real CLI under a ceiling and with `--agents` (V2-9).

### 14.15 Task split (rust-engineer only; no `src/`, no `e2e/`)

**Serial, one engineer on the crate, one cargo at a time** (R7). Each step is one commit that builds and passes its tests.

| Step | Owner | Files | Depends on |
| ---- | ----- | ----- | ---------- |
| A0 literals | rust-engineer | Tests only, on the current commit, **before any code change**: the literals of AC40, AC54, AC63 and AC68 (snapshots, answers, `claude::build` argv, a stored monitor `ruleHash`). Ids, times and folders are masked, and Windows `\\?\` and backslashes are normalised. They live in the test files of `engine_tests.rs`, `host/tests.rs`, `monitors.rs` and `runtime/claude/tests.rs`. Committed first | none |
| A1 wire and pure check | rust-engineer | `host_proto/msg.rs` (`MonitorApprove`, `HostMonitor.approval_hash`, the cap **constant** only), `host_proto/task.rs`, `host_proto/agent_def.rs`, `host_proto/tests.rs`, `host/ceiling.rs` (new), `host/mod.rs`, and `runtime/claude.rs` (`check_request` taken out of `build`, texts byte-equal: the A0 argv literals hold). Plus **the compile fixes those force** and nothing else: the `Execution` literals (`store.rs:1152`, `:2451` with `None`, `tasks.rs:1107`, `host_proto/tests.rs:424`), the `AgentDefsOk` literals (`tasks/agent_defs.rs:293`, `host_proto/tests.rs:1224`), `server.rs:584`, `pty_host.rs:465`. **No store step 34, no cap in `hello`** | A0 |
| A2 store and funnel | rust-engineer | Store step 34 and every other change of 14.2 to 14.9: `host/store.rs`, `host/store/agent_defs.rs`, `host/store/column_rules.rs`, `host/store/switch.rs`, `host/audit.rs`, `host/tasks/agent_defs.rs`, `agent_defs_tests.rs`, `agent_runs_tests.rs` (new), `engine.rs`, `engine_tests.rs`, `tasks.rs`, `subtask.rs`, `monitors.rs`, `column_rules.rs`, `column_rules/trigger_tests.rs`, `api.rs`, `phone_ops.rs`, `reactions.rs`, `switch.rs`, `audit.rs` (tasks), `audit_tests.rs`, `items_tests.rs`, `host/server.rs` (both caps in `hello`), `host/tests.rs`, `runtime/claude.rs` (`pinned`), `runtime/mod.rs` (`RunRequest.pinned`). The step and the enforcement land together, so `release-steps.check.mjs` can never pass on a half-built enforcement | A1 |
| B forwarding | rust-engineer, after A2 | `pty_host.rs`, `lib.rs` | A2 |
| E | EM | `node scripts/release-steps.check.mjs --self` and on the tree; `git diff --stat` shows no path under `src/`, `e2e/`, `e2e-real/`; HANDOFF | B |

Checks: the suites of AC70 (`--lib agent_defs`, `engine`, `monitors`, `column_rules`, `items`, `switch`, `audit`, `store::tests`, `grant`, `ceiling`, `host_proto`, `roles`, and `pty_host` for B), both clippy commands. Then `code-reviewer` and `security-reviewer` (14.12). Not run here: e2e, `npm run check`, a real older host, a real `claude` run (V2-9).

### 14.16 Revision after the design reviews (2026-12-16)

Security review: 1 Blocker, 3 Major, 4 Minor. Code review: 6 Major, 6 Minor. EM rulings R1 to R10:

- **R1 (Q13 against AC65):** decision 10. The word and its position travel in the typed refusal. The text with the word goes only to the three Desktop-only answers; every other channel gets the fixed text. `Word` cannot be printed. New AC73; 14.13 m and n.
- **R2 (Blocker, the bound agent):** decision 11.
  - A Role with a definition is refused when its repo agent does not inline: at approval, at start (`agents_check` with the folder) and in `build` (`RunRequest.pinned`).
  - The model: **the pair is refused** (ceiling model beside a bound agent), safe without the probe.
  - New reason `agent_file`. New AC74.
- **R3 (Major 2):** decision 12.
  - `claude::check_request` is taken out of `build`. Save runs it with no folder, `agents_check` with the folder, and `build` itself.
  - The premise is corrected: `Read`, `Grep` and `Glob` are dropped, not refused.
  - What `build` alone still refuses is listed. New AC75.
- **R4:** the phone goes back to `pending` (14.6). AC42's phone case asserts it.
- **R5 (Major 4):** decision 13.
  - `run_ctx` takes the read as a required argument.
  - A missing Role fails its step, and `start_run` refuses a run-linked Task with no pin.
  - A resume read error is unreadable. The scan is extended (14.11). New AC76.
- **R6:** `_with` returns `StartError` too, with `Deref`. The moves that `Deref` does not cover are listed (decision 6). Risk 7 is corrected.
- **R7:** serial split: A0 literals, A1 wire and pure check (no step 34), A2 step 34 with all enforcement, then B, then E (14.15).
- **R8:**
  - `monitors.rs:1850` and the other changed tests are listed (14.11).
  - Two callers of `wfrun_create_linked`; the `wfrun_resume` wrapper dropped.
  - `wf_roles_in` and the lock order (decision 1).
  - One content read in `shown` (14.7).
  - `Held` becomes `AgentNow`, and `DefPin` is merged into `AgentPin`.
  - `within` has two call sites in `engine.rs`, and `claude_reply` is in the no-Role list.
  - AC71 reads `columnRules.ts`. AC44 has six cases. AC65 is assertable. Q12 is decided.
  - The `limits()` line is fixed.
  - A resume's Executions record the start's version (`ran`), and its audit row holds the version now (decision 5).
- **R9:**
  - A broken draft seals to a draft (decision 9, 14.9).
  - The monitor pre-check runs before the key, with one event per change (14.6).
  - Busy is the old check or the snapshot check (14.5).
  - The move to available is approval-class (14.12 point 9).
- **R10:**
  - The equal-words note (14.12 point 14).
  - A sub-task of a run step goes through the check, through the parent Execution's `agent_id`. The per-run budget and the gap are stated (decision 14). New AC77.

Also fixed after a second look, before sending:
- `run_ctx` runs `agents_check` as its last step, so the map is not circular.
- `Word` has a placeholder `Debug`.
- `check_request` returns a typed error, so no start text can carry a word.
- The save checks secrets before echoing a word.

Not applied: none. Built from the EM's wording without the spec text: Q13 (14.13 n). The scan counts of AC46 are not verified against the tree.

## 15. Step V2-3 in full: the Đội and department records on the host

**Status: decided Q14 to Q18 (PM, 2026-12-16, section 15.11), ready for design.** Written 2026-12-16 by the analyst for IKE-339 and revised the same day for the answers. Sections 1 to 14 are not edited, except one pointer in the V2-3 row of 3.1; 15.6 lists every sentence of them that this step changes. Criteria are final, numbered AC78 to AC114 (37). **Nothing is open for V2-3.** Revised 2026-12-16 for the PM's follow-up on Q16 (a save checks only the agents new in it; AC86, AC91, AC92, AC114) and for the PM's acceptance of the named exception of AC113.

### 15.1 Goal

The host stores the owner's grouping of agents: a **Đội** (name, a lead, members, the repos it works in, an optional department) and a **department** (name, a lead, the repos it works in), each with a version the host raises, an event and an audit row for every change, and a delete. Both hold agent definition ids only; neither starts anything, holds a limit or changes a definition. The plan's words (`docs/product-goal-v3-plan.md:42`) are "Teams; assignee = person, agent, team or workflow", and goal 3.0 section 6.1 asks for a department, a team and a team lead. After this step the Desktop (V2-7) has one place to read and write them, and V2-4, V2-5 and V2-8 have records to point at. There is **no Desktop screen** and no file under `src/` changes. Why now: V2-4 (the workflow use) hangs on a department, V2-5 (the typed assignee) on an Đội, and both are host-only steps that cannot start without the records.

### 15.2 Today (read in this session; nothing was compiled or run)

- **No Đội, no department, no table.** `MIGRATIONS` ends at step **34** (`src-tauri/src/host/store.rs:463-468`: `executions.agent_id` and `agent_version`, floor 34). **The next free step is 35.** The glossary row for "team" says "none yet" (`docs/v0-1-glossary-spec.md:49`). The only grouping is the set of Roles one workflow uses (`host/workflow.rs`, `roles_used`).
- **The pattern to follow is the definition record.** Types and cap: `host_proto/agent_def.rs`, `CAP_AGENT_DEFS` (`host_proto/msg.rs:502`), the three `Command` variants (`msg.rs:278-285`). Rules and tests: `host/roles.rs:141-145` (the Desktop arm of `need`). Server arms: `host/server.rs:715-723` (`item_off`, off the connection's thread). Commands: `host/tasks/agent_defs.rs` (`agent_def_list|save|move`; `item_check` first, normalise, validate, `holds_secret`, compare-and-set on `version`, a save equal to the stored one answers and writes nothing, the audit row and the event after the write, `stop_signer` for a closing change and `audit_signer(Class::Refused)` for an opening one, `tr(vi, en)` texts, existing error codes only). Store: `host/store/agent_defs.rs` (`DefWrite`, writes that take the record, the audit row and the signer together).
- **Who may decide.** `item_check` (`host/tasks/items.rs:220`): only a Desktop whose key fingerprint is accepted now passes (`phone` is false for definitions); a rule, an extension, a plan, the chat, an API token, the engine, a monitor, a paired phone and an empty decider are refused. A lead has no way to reach it: an agent is a Role id, never a fingerprint.
- **Ids and names.** `new_id(prefix)` (`store.rs:547`) makes `<prefix>-<12 hex>` from the system's random source. `workflow_save` refuses a second workflow with the same name after trim and lowercase (`tasks/workflows.rs:83`). Role caps: name 120 bytes, summary 300, 64 Roles (`host/workflow.rs:7-18`).
- **A repo id is a label.** `repoid::repo_id` (`host/repoid.rs:22`): 32 lowercase hex characters, the same for every worktree of one repo, "an identifier of owner-written, copy-able text, not a proof of anything: no consumer may grant a right or a scope on it".
- **Deleting a Role.** `role_delete_by` (`tasks/workflows.rs:59`) refuses while a workflow uses the Role; `wf_role_delete_def` (`store/agent_defs.rs:289`) removes the record of a draft or configured Role with it, keeps a terminated one as a tombstone and refuses the rest. Nothing there knows a Đội.
- **The Tauri layer.** `viec(cap, command)` and `viec_ready` (`pty_host.rs:600`, with a branch for `CAP_AGENT_DEFS`); the three definition forwards (`pty_host.rs:687-697`, `host_agent_def_*` at `:2156-2165`, no caller in `src/`); `VIEC_COMMANDS` holds 22 names (`pty_host.rs:3369`). The forwarding is local host only.
- **The caps in `hello`** end with `CAP_AGENT_DEFS, CAP_MONITOR_RULE_HASH` (`host/tests.rs:1794`).

**Not checked.** `host/tasks/audit.rs` and `NewRow` beyond the calls above; `host/tasks/plan.rs` (how the Plan proposer is chosen; V2-8's question); `src/` (the Desktop's Role editor and Agents view); `docs/guide/02-kien-truc.md` (the EM's AC110); the V2-2 build beyond the commit list (the V2-2 tests were not run). The ticket IKE-339 itself was not read; this section follows the request that started it.

### 15.3 What changes (behaviour, in the form "what", never "how")

**Two records, not one field (decided, Q5 = a, 5.1; proposal T3).** The question "field or record" has one answer already: the PM confirmed "a department is a record of its own above Đội: name, lead, Đội, repos" (5.2, Q5 (a); 6.1). A field on the Đội cannot carry a lead of its own, cannot be one name shared by several Đội, and gives V2-4's workflow uses nothing to hang on. The cost is one more table and three more commands. The link is **one way**: an Đội names its department (an id, or none); the Đội of a department are read from the Đội, never stored twice. A department is never an assignee (6.1) and has no state of its own; an Đội has none either: it is active while it exists.

**The fields.**

| | Đội | Department |
| - | --- | ---------- |
| id | `tm-` and 12 hex, made by the host | `dp-` and 12 hex, made by the host |
| version | raised by the host | raised by the host |
| name | 1 to 120 bytes after trim; unique among Đội | the same; unique among departments |
| description | up to 300 bytes, may be empty | the same |
| lead | one agent definition id, required (Q18 = a) | one agent definition id, required (Q18 = a) |
| members | up to 32 agent definition ids; the lead is one of them (Q15 = a) | none: its Đội are those that name it |
| repos | up to 16 repo ids | up to 16 repo ids |
| department | one department id, or none | none |
| times | created, changed | created, changed |

A **repo id** here is exactly the 32 lowercase hex characters that `repoid::repo_id` gives (Q17 = a): a label. The host checks the shape and **no more**: it does not check the repo exists, and no right, grant, scope or folder comes from it. Where the Desktop gets one is V2-7's (the Việc's `repoId` answer). The approved folder paths that a scope needs belong to the workflow use of V2-4 and are not here.

**Commands, under a new cap `teams`, all for the proven Desktop only.** `team.list`, `team.save`, `team.delete`, `department.list`, `department.save`, `department.delete`. The names and the cap are the analyst's proposal; the architect may rename them (as 12.12 point 5 did for V2-1) but keeps one cap and `Need::Desktop` for every one. Reading is Desktop only too: the records hold the owner's text. `save` with version 0 and no id creates; any other save names the id and the version the client saw. `delete` names the id and the version. A client never chooses an id, a version, a time or a decider.

**What a save checks, in this order:** the decider (`item_check`); the shape and sizes, **the raw shape of every id included** (below); the secret check; that the lead is one of the members (an Đội only; it needs no read, so it comes before the agents); that every agent that is **new in this save** is available (below); the name; the counts; the department (a department id with no row is found at the version); the version; "equal to the stored record"; then one write that holds the record, its audit row and a second run of the same read checks in its own transaction (below). An unchanged save has no new agent, so it passes the availability check whatever the state of the agents it keeps (the checks come before "equal to the stored record writes nothing"), and **the version is compared before "equal"** (AC95, AC81). The item number `{n}` of a refusal is the position in the list **as the client sent it**, before the sort; the lead is item 1 of its own field, checked first, then the members in order.

**Shape, before any read and before the de-duplication (16.4 step 3).** More than 32 members as sent (a list of 33 with repeats is refused, though it would shrink to fewer); a lead or a member of more than 64 bytes or that is not a plain id (the id rule of a Role); more than 16 repos or a repo that is not exactly 32 lowercase hex characters; a lead that is empty; version 0 with an id, or a version above 0 with no id. A **name** refuses every control character, newline and tab included, and every character of the host's `steprun::is_format` set (the same set the workflow name already refuses; it covers the zero-width and direction characters, not a list picked for this step); a description refuses every control character but newline and tab.

**A lead and a member that are new in a save must be available agents (Q16 = b with the follow-up (a), PM, 2026-12-16, against the analyst's first recommendation).** An id is **new in a save** when the stored record does not hold it in that place: a member id that is not in the stored members, a lead id that differs from the stored lead (an Đội's or a department's). A **create** has no stored record, so every id is new and every id is checked. Each new id must name a record of the definition store (`agent_defs`) **whose stored state is `available` now**. Draft, configured, paused and terminated are each refused; so are a Role with no record, an unknown id, and a record whose state word the host does not know or whose bound content (`enforced`) cannot be parsed, exactly the reading of V2-2's start read. A broken `stored` (the six notes) alone is not "cannot be read" here. **An id the stored record already holds, and keeps, is not checked**: a member that was paused or terminated after it was saved does not block a save, so a rename, a change of repo labels, a change of department and the removal of members each succeed; replacing the lead with a different agent checks the new lead; a record whose own stored members cannot be read (a broken row rewritten by a change with its version, AC92) counts as holding none, so every id of that save is new. The check and the write are **one transaction**: a new agent that is paused or terminated, or whose Role is deleted, between the check and the write leaves no row. A lead of a Đội is one of its members (Q15 = a), so removing the lead from the list without naming a new lead is refused (this holds whatever the lead's state); a department's lead needs no membership. One agent may be a member of several Đội and the lead of several, and the lead of a department as well (Q14 = a).

**What happens when a member or a lead is paused or terminated afterwards (no cascade).** The Đội record keeps the id; the host changes nothing in it, raises no version and writes no `team.*` event or audit row. The state is **not stored in the Đội**: `team.list` and `department.list` answer, beside each lead and member id, the state the definition has now, read from the definition store at the time of the list as the stored word (the words of `agent_def.list`, plus `unreadable` for a record whose state word is unknown or whose `enforced` does not parse, and for a missing row, which only SQL can cause), so the owner sees it. A draft is answered `draft`, with no split between draft and configured (a named record is a draft only after SQL corruption). **No later save is refused because of it** (the follow-up (a) of Q16): the agent stays listed and shown as it is, and the owner may keep it, rename the Đội, edit its repo labels, change its department, or remove it, in any save. Only an agent that is **new** in a save is checked (above). **A delete is always allowed.** A lead that is paused or terminated is not replaced automatically; the Đội simply has a lead that cannot propose, shown as such, until the owner saves a different lead (which is checked). A note the owner will meet: a change of a member's runtime, ceiling or budget puts an available agent back to paused (Q3 = a); the Đội keeps it and shows it paused, and the agent cannot be added to another Đội until it is made available again (D41).

**A definition change never reaches an Đội, and an Đội never reaches a definition.** Making available, pausing, terminating and saving a definition are decided as in V2-1 and V2-2 and are **never refused or delayed because an Đội or a department names the agent**: only the busy checks of V2-1 and V2-2 apply to a terminate. Membership writes **no** definition, Role or workflow, raises no definition's version, and changes no standing approval's content hash or void state (AC94).

**No guard on `role.delete`, and no change to V2-1 behaviour.** Only an available agent can be named, and no move leads from available or paused back to draft or configured, so a named record is never one that leaves with its Role: `role.delete` of an available or paused Role is refused by V2-1's rule, and `role.delete` of a terminated agent's Role removes the Role and **keeps the record as a tombstone, still in force** (AC13). The Đội keeps listing the id, now shown as terminated. The result: **no lead or member of any record can ever name an id that has no definition record** (AC113), with no new refusal and nothing for an older Desktop to notice, **with one named exception**: a record whose `state` column was overwritten by SQL with `draft` and whose JSON is broken is sealed back to a draft by V2-2 (AC61), leaves with its Role, and the Đội then names an id with no row (16.8). The design keeps that hole with no guard.

**A delete.** An Đội is removed at once, **whatever the state of its lead and members** (nothing names an Đội before V2-4 and V2-5); the record goes, the audit row and the event say who. Its id is never made again (ids come from a random source and a client cannot send one). A department is refused while any Đội names it ("the department still has Đội; move them first"). Whoever adds a reference to an Đội or a department (V2-4's use, V2-5's assignee) states in its own spec what deleting the target does; V2-3 does not guess it.

**Texts of a refusal** (app language through `tr(vi, en)`, existing error codes only, no new `ErrorCode`; no text echoes a name, a description or a repo id):

| Cause | Code | Vietnamese | English |
| ----- | ---- | ---------- | ------- |
| a lead or member that is no definition | `NotFound` | {trường} (mục {n}) không phải định nghĩa agent | {field} (item {n}) is not an agent definition |
| a lead or member that is **new in the save** and not available (draft, configured, paused, terminated, unreadable) | `InvalidArgs` | {trường} (mục {n}) chưa Sẵn sàng; hãy thay hoặc gỡ agent này rồi lưu lại | {field} (item {n}) is not available; replace or remove this agent and save again |
| the lead is not a member | `InvalidArgs` | trưởng nhóm phải nằm trong danh sách thành viên | the lead must be one of the members |
| a name of 0 or over 120 bytes | `InvalidArgs` | tên dài 1 đến 120 byte | a name is 1 to 120 bytes |
| a description over 300 bytes | `InvalidArgs` | mô tả dài tối đa 300 byte | a description is at most 300 bytes |
| a control character, or in a name a zero-width or direction character | `InvalidArgs` | có ký tự điều khiển trong {trường} | {field} holds a control character |
| no lead | `InvalidArgs` | cần một trưởng nhóm | a lead is required |
| more than 32 members, as sent | `InvalidArgs` | có tối đa 32 thành viên | at most 32 members |
| more than 16 repos | `InvalidArgs` | có tối đa 16 repo | at most 16 repos |
| a repo that is not a repo id | `InvalidArgs` | repo (mục {n}) không đúng dạng mã repo | repo (item {n}) is not a repo id |
| a lead or member that is over 64 bytes or not a plain id | `InvalidArgs` | {trường} (mục {n}) không đúng dạng mã agent | {field} (item {n}) is not an agent id |
| an id with a version 0, or a version with no id | `InvalidArgs` | lệnh này cần id cùng phiên bản đã xem, hoặc không id với phiên bản 0 | a change names the id and the version seen; a create names neither |
| a name already used | `Exists` | đã có một Đội (hoặc phòng ban) mang tên này | an Đội (or a department) has this name already |
| a department that does not exist | `NotFound` | không có phòng ban này | there is no such department |
| a department that still has Đội | `Exists` | phòng ban còn Đội; hãy chuyển các Đội đi trước | the department still has Đội; move them first |
| the version is stale | `Exists` | Đội (hoặc phòng ban) đã đổi; hãy xem lại | the Đội (or department) changed; look again |
| a count over its cap | `InvalidArgs` | có tối đa {n} Đội (hoặc phòng ban) | there are at most {n} |

`{trường}` is `trưởng nhóm`, `người đứng đầu` (a department's lead) or `thành viên`. **The Vietnamese words are the ones the PM saw in Q5 (5.2); the screens of V2-7 confirm them.** `role.delete` has no new text.

**Events and audit.** `team.saved`, `team.deleted`, `department.saved`, `department.deleted`: the data holds the record's id, the version, the `decider` (the key fingerprint, an id) and, for an Đội, its department id when set, **on `team.saved` and on `team.deleted` alike** (the delete event carries the department the deleted row had). **Never a name, a description, a repo id or a member id.** Each change writes an **audit row in the same transaction** (kinds `team.saved`, `team.deleted`, `department.saved`, `department.deleted`; target kind `team` or `department`; the decider, the id, the version before and after and the hash of the whole stored content, as V2-1's rows). **No change here opens power**: the lead holds none, no hash binds an Đội, and no start reads one. Every change is therefore of the closing class: it is **never refused** because the audit key is unusable; on a host with a key store and an unusable key it writes an unchained row, and a host with no key store writes unchained rows, as V1-2 and V2-1 do. A save equal to the stored record, a failed save and a refused delete write nothing. The four kinds stay closing for ever: a later step that lets an Đội or a department open power gets a **new** audit kind that is refused for an unusable key (as `agent_def.widened` is in V2-1), and never moves these four.

**The lead is a proposer only (D6, Q5 = a).** In V2-3 the lead field is data. **No command, rule, trigger, extension, API token, Plan or host-internal caller accepts a lead as the decider of anything**: a decider is the proven Desktop's key fingerprint or it is refused, and no code of the decider path, the run path or the compose reads the field (AC99, AC101). What a lead proposes, and through which existing flow (the Plan approval), is V2-8's.

**The contract for V9 (stated, not built).** V2-1 says the membership of an Đội joins the content hash of any standing approval that names that Đội (3.2). V2-3 builds **no join and no hash** that binds an Đội, because no approval names one. It fixes only what V9 needs to build the join once: membership is a sorted list without duplicates, so equal membership is one value (AC81); the audit row of every change holds the hash of the content; the lead and the sorted member ids are what such a join will bind, and name, description, repos and department will not (a field nobody reads cannot change what an approval does, the reasoning of 4.2). V9's spec states the exact content.

**Caps (the architect confirms the numbers).** At most 64 Đội and 16 departments; members at most 32 for each Đội (the list cap used for a ceiling); repos at most 16 for each record. The worst-case list of Đội and departments fits one frame (`MAX_FRAME`, 1 MiB; AC85). One form for one meaning, as V2-1: members and repos are sorted and de-duplicated by the save, and `\r\n` becomes `\n` in every text before it is checked, sized and hashed; every cap is in bytes; no control character but newline and tab. The secret check of V2-1 (`holds_secret`: a URL with a user part, a token as a query value, a private-key block) applies to the name and the description and names the field, never its text.

**Old Desktop and new host, and the reverse.** A new cap `teams` in `hello`; `PROTO` stays 1; no variant is added to an enum or an error code an older Desktop reads in an answer; the six commands are new variants of `Command`, sent only by a client that saw the cap. The answers of every existing command are unchanged, without exception. A newer Desktop on a host without the cap offers nothing and shows no error. **Store:** one new numbered step, tables only, no foreign key (a record is named by text, as V2-1's), and **it raises the store floor to its own number** (D35). The rule above `MIGRATIONS` (`store.rs:36-46`) would not force this for two new tables that nothing reads as a guard; it is raised because the brief of this step asks for a one-way step, so that an older host does not open records it cannot show or protect, and V2-4 and V2-5 will put guards on them. A host of the release before refuses the store and runs terminals only; back up `~/.iketerm-dev` before the Dev app first opens it.

**The Tauri forwarding is carried by this step (3.1).** Six forwards for the six commands, each checking the cap `teams`, local host only (`not_local` for a remote one), a `host_too_old` text in the app language when the cap is missing ("host này chưa có Đội và phòng ban; dừng các terminal rồi mở lại ikeTerm để chạy host mới" / "this host has no Đội and departments yet; stop the terminals and open ikeTerm again to run a new host"), registered like `host_agent_def_*`. They have no caller before V2-7: a Rust test exercises each against the fake host link. No file under `src/` changes.

### 15.4 Stories (V2-3, owner's view)

- As the owner, I group agents into an Đội with a lead and I put Đội under a department, so that V2-4 to V2-8 have something to route work to.
- As the owner, I name the repos an Đội or a department works in, so that the board can group by them, and I know the name gives it no right over the repo.
- As the owner, I am sure a lead can only propose: nothing a lead is called ever approves, starts or assigns.
- As the owner, I put only agents that are Sẵn sàng into an Đội or a department, so that a group never starts from an agent that cannot run.
- As the owner, I pause or retire an agent whenever I want, and no Đội ever stands in the way; the Đội shows the agent's state, and I can still rename the Đội, edit its repo labels or remove that agent, with no refusal.
- As the owner, I delete an Đội or a department whenever I want, whatever the state of its agents.
- As the owner, I find who created, changed or deleted an Đội or a department in the audit record, with the key that decided it.
- As the owner of an older Desktop, I notice nothing wrong when the host is newer.

### 15.5 Acceptance criteria

Checks are Rust tests named by the engineer (`cargo test --manifest-path src-tauri/Cargo.toml --lib <name>`), one per criterion unless another check is named, each on a temporary data folder with a fake key store, no keychain, no sleep. "Each record" means the Đội and the department: one table-driven test over both. They run on the three CI legs.

**Store**

- AC78: store step. One new numbered step, **the next free one at build time (35 today)**, tables only, no shipped step edited, **raising the floor to its own number** (decided by the EM, D35: `INSERT INTO store_floor VALUES (35, 35)`). Check: a store test opens a store made by the code before (the style of AC37): `user_version` rises by one, every earlier row is unchanged, both tables are empty, the floor row equals the step, `team.list` and `department.list` answer empty lists, and a host that knows one step fewer refuses the store; `a_database_of_a_newer_host_is_refused_and_left_alone` is unedited. A real older host is **manual** (V2-9).

**The records**

- AC79: creating. For each record, `save` with version 0 and no id returns a record with a host-made id (`tm-` or `dp-` and 12 lowercase hex), version 1, both times set, and the fields as saved; `team.list` and `department.list` answer it. A request with version 0 **and** an id, or a version above 0 with no id, is refused with `InvalidArgs`; a version above 0 with an id that does not exist is refused with `NotFound`; none writes. Check: Rust tests.
- AC80: bounds and shape. A name that is empty after trim or over 120 bytes, a description over 300 bytes, a control character other than newline and tab in a description, **any** control character in a name (newline and tab included) and any character of the host's `steprun::is_format` set in a name (the one set the workflow name refuses too; the test takes its characters from that function, not from a list of its own), more than 32 members **as sent, before the de-duplication**, a lead or a member of more than 64 bytes or that is not a plain id (these two before any read of the definition store), more than 16 repos, a repo that is not exactly 32 lowercase hex characters, a version 0 with an id, a version above 0 with no id, and a lead that is empty (Q18 = a: required on both records) are each refused with `InvalidArgs` and write nothing; a text that fits only after `\r\n` becomes `\n` is accepted and stored with `\n`. **An unknown key never reaches `InvalidArgs`**: the request fails to decode and the connection is dropped, nothing is written; the keys `state`, `status`, `token`, `secret`, `env`, `dirs`, `gates`, `ceiling`, `budget`, `limits`, `decider`, `decidedBy` and `createdAt` are each tested at serde level in `host_proto/tests.rs`. Check: one Rust test per bound, per record where it applies, and one decode test per key. **Stated limit (also in 15.9):** a name is not normalised to NFC, so two names that differ only in normal form are both accepted.
- AC81: one form. A save sorts and de-duplicates members and repos; a request whose lists differ only in order or repeats from the stored record answers the record and writes nothing (no version step, no audit row, no event); a save equal to the stored record, **with the version the client saw**, does the same (the version is compared before "equal", AC95); the same request sent twice writes once: **the second send of an applied change answers `Exists` ("changed; look again") and writes nothing**, because the first raised the version, and the same create sent twice answers `Exists` the second time (the name is taken). Check: Rust tests.
- AC82: no secret in a text. A name or a description that holds a URL with any user part, a token as a query value or a private-key block (a PEM and a PGP block both) is refused with `InvalidArgs` naming the field and never its text, and writes nothing; a repo id that is not the 32-hex shape is refused by shape (a canary there is refused and not echoed). Check: Rust test with a canary in each text and in one repo; the canary is in no error text.
- AC83: names are unique. For each record, a second name equal to the first after trim and lowercase is refused with `Exists` and writes nothing; the same record saved again under its own name passes; an Đội and a department may share a name. The error text echoes no name. Check: Rust test.
- AC84: counts. The 65th Đội and the 17th department are refused with `InvalidArgs` and write nothing; saving an existing one at the cap passes. Check: Rust test.
- AC85: the worst-case list fits one frame. With 64 Đội and 16 departments, each with every text at its cap, 32 members of 64 bytes **each answered with its state**, and 16 repos, `team.list` and `department.list` each encode below `MAX_FRAME`. Check: Rust test (the style of `the_list_of_the_worst_case_fits_one_frame`).

**Lead, members, department**

- AC86 (Q16 = b with follow-up (a)): only an available agent is a lead or a member **when it is new in a save**. An id is new when the stored record does not hold it in that place (a member id not in the stored members; a lead id different from the stored lead); a create has no stored record, so all its ids are new. Each new id of an Đội's lead and members, and each new lead of a department, must name a record of `agent_defs` whose stored state is `available`. A Role with no record and an unknown id are refused with `NotFound`; a record in each of draft, configured (a draft with its fields filled), paused and terminated, a state word the host does not know, and a record whose `enforced` content cannot be parsed (exactly V2-2's start read; a broken `stored` alone is not this case) are each refused with `InvalidArgs` (the "not available" text of 15.3); every refusal names the field and the item number only and writes nothing. An id the stored record holds and the save keeps is **not** checked (AC114). A replaced lead is checked as a new lead, and a member that becomes the lead is a new lead id and is checked. Check: table-driven Rust test over the six states, the missing id and the unreadable record (the test corrupts `enforced`), for lead, member and department lead, on create (every id checked) and on change (only the new id checked).
- AC87 (Q15 = a): the lead is a member. An Đội whose lead is not in its members is refused with `InvalidArgs`; a save that removes the lead from the members without naming another lead is refused; naming a new lead that is also a member (and available, AC86) passes. Check: Rust tests.
- AC88 (Q18 = a): a lead is required. An Đội with no lead and a department with no lead are refused with `InvalidArgs`. Check: Rust test.
- AC89: the department link. An Đội whose department id names no department is refused with `NotFound`; an Đội with no department is accepted; `department.delete` of a department that an Đội names is refused with `Exists` and writes nothing, and passes once no Đội names it. The text names no Đội. Check: Rust tests.
- AC90 (Q14 = a): one agent in several Đội. The same available definition id is accepted as a member of two Đội, as the lead of two Đội, and as the lead of a department and of an Đội; a delete of one Đội leaves the other's membership as it was. Check: Rust test.
- AC91: the check and the write are one transaction. The check of the **new ids** runs twice: a pre-check, and again inside the write's own transaction, which is the authority; the new ids are those against the stored record read in that same transaction. With a test hook placed **between the pre-check and the store's transaction** (a hook inside the transaction could not run a definition write), an `agent_def.move` to paused and an `agent_def.move` to terminated of a **new** member each run inside the window: the save is refused with the "not available" text and leaves no row (nor a changed one); the same two moves of a member the record **already holds** and keeps do not refuse the save; with nothing changed in the window the save passes. Check: Rust test with a hook (the style of V2-1's AC3 race).
- AC92: no cascade, the state is shown, no later save is refused for it. With an Đội whose lead and one member are available, after `agent_def.move` of the member to paused, then to terminated (and, in a second case, of the lead to paused): the Đội row, its version and its times are byte-equal and no `team.*` event or audit row was written; `team.list` answers each lead and member with its stored state word now (`paused`, `terminated`, `available`; `draft` for a draft, with no draft against configured split; `unreadable` for a state word the host does not know, an `enforced` that does not parse, or a missing row, all three caused by SQL only) and the Đội table holds no state; **a row whose `members` or `repos` JSON is broken is answered in `unreadable` by its id and version, the other rows are answered as usual, the broken row is deleted by its version (a delete reads no JSON), and a change made with its version rewrites it, every id of that rewrite counting as new (AC86)**; a save of that Đội that keeps the paused or terminated agents is **not** refused for them (AC114); a save that removes them passes, and one that replaces the lead names another member as lead, which is checked as a new lead; `team.delete` passes in every case; a department whose lead is paused behaves the same through `department.list|save|delete`; nothing replaces a lead by itself. Check: Rust tests, one per case.
- AC114 (added with the follow-up of Q16): an unchanged unavailable member does not block a save. With an Đội whose lead and members were available when saved and one member is then paused (and in a second case terminated, and in a third the lead paused), each of these saves, made with the version seen, **succeeds**, writes one audit row and one event, and raises the version by one: a rename; an edit of the description; an edit of the repo labels; a change of the department; the removal of another member; the removal of the paused member itself. A save that adds a **new** paused member, or replaces the lead with a paused agent, is refused (AC86). The same holds for a department whose lead is paused (a rename passes; naming a different paused lead is refused). Check: table-driven Rust test over the three states and the six changes, for the Đội and the department.
- AC113 (added at the gate): no named id loses its record. After each of `role.delete` in each of the five states, `workflow.import`, an extension write, the seal of a corrupt record (AC61) and the tombstone cap, every id that any Đội names as lead or member and any department as lead still has a row in `agent_defs`, and `role.delete` of a terminated agent's Role answers exactly as before this step (the Role goes, the record stays as a tombstone, the Đội still lists the id and `team.list` answers it as `terminated`). **One named exception, accepted by the PM on 2026-12-16 (SQL corruption only, 16.8):** a named record whose `state` column was overwritten with `draft` and whose JSON is broken is sealed back to a draft (AC61), leaves with its Role, and the Đội then names an id with no row; `team.list` answers that id `unreadable`; a save that keeps it is not refused for it (AC114), and a save that adds that id as new answers `NotFound`. No guard is added (D42); nothing wider is excepted. Check: Rust store-level test over those paths, with an agent named by an Đội, the seal for a record whose `state` stays non-draft, the exception by its own test, and the unedited V2-1 delete tests.
- AC93: a definition change is never stopped by an Đội. With an agent that is the lead and a member of an Đội, `agent_def.move` to paused, to terminated and to available (from paused), and `agent_def.save` of any field, give the same answers as for an agent in no Đội, whatever the Đội or department that names it (a pause or a terminate is refused only by the busy checks of V2-1 and V2-2, never because of an Đội, and neither is a save or a move to available). Check: table-driven Rust test over the four commands, the agent in an Đội and in none, with the same stored literals for both.
- AC94: the contract. Creating, changing and deleting an Đội or a department change **nothing outside** the two new tables, the audit table and the event log: every other table dumped by SQL before and after is byte-equal; each definition's version, state and `limitsHash` are equal; each Role and workflow is equal; the content hash of a monitor rule and of a column rule that use a Role of a member is byte-equal and no rule is void; no `agent_def.*` or `rule.*` event is written. Check: Rust test over a rule, a member's Role and four changes of membership.

**Version, delete**

- AC95: version and compare-and-set. Each change raises the version by exactly one; a client cannot set it; a save naming a version other than the stored one is refused with `Exists` ("changed; look again") and writes nothing, also for a change made in between by another save; the version of a delete is compared the same way. Check: Rust tests, one for save and one for delete, per record.
- AC96: delete. `team.delete` and `department.delete` with the version seen remove the record, write the audit row and the event, and a later `save` of that id with a version above 0 answers `NotFound`; a second delete of the same id answers `NotFound`; two creates never give the same id, a deleted id included (ids are 48 random bits from `new_id`, as every host id, with no retry; the test asserts distinct ids over many creates and a delete, and a deleted id is not remembered, so "never again" is probabilistic). An Đội is deleted whatever its members, its lead or its department. Check: Rust tests.

**Who decides**

- AC97: every new command (`team.list|save|delete`, `department.list|save|delete`, cap `teams`) has a line in the `need` match of `host/roles.rs` and every one is `Need::Desktop`; none is `Need::Read`; none is allowed to a hook. Check: the test that enumerates every `Command` extended; `grep -nE "Command::(Team|Department)" src-tauri/src/host/roles.rs` lists each in the Desktop arm.
- AC98: only the proven Desktop reads or changes them. For each of the six commands, a decider that is a rule, an extension, the chat bot, an API token, a Plan, a host-internal caller (the engine, a monitor, `reconcile`), a paired phone, empty, **an agent definition id, and `lead:<id>` or `agent:<id>` for the id of any lead or member that exists** is refused with `Forbidden` and writes nothing, and a Desktop key that is not accepted now is refused. Check: one table-driven Rust test over the six commands and the deciders.
- AC99: a lead is a proposer only. Two kinds of scan. **(A) The decider pins**, in the test module of `switch.rs`: the production counts of `Decider::by(` and `Decider {` are pinned by file, so a new path that makes a decider fails until it is reviewed. **(B) The record scans**, in `agent_defs_tests.rs`: (1) the new type names (the request, answer and row types, `MemberState`) and the new store functions appear only in `tasks/teams.rs`, `tasks/teams_tests.rs`, `store/teams.rs`, `server.rs`, `roles.rs` and `tests.rs`, **not in `store.rs`** (it holds the step and its test, which counts rows by SQL); (2) the field `.members` appears only in those files (no scan of `.lead`: it is also a field of the runtime launcher); (3) a SQL statement on the two tables appears only in `store/teams.rs`, `store.rs` (the step and its test) and `tasks/teams_tests.rs`; (4) the new modules hold no `_decide(`, `_approve(` or `_reject(` call and no `Decider` as a whole word. In particular none of `items.rs` (`item_check`), `desktops.rs`, `audit.rs`, `engine.rs`, `orchestrator.rs`, `plan.rs`, `monitors.rs`, `column_rules.rs`, `api.rs`, `phone_ops.rs`, `reactions.rs`, `grant.rs`, `ceiling.rs` and `steprun.rs` names them. Check: those scan tests (the style of AC34), which fail for a file not listed.
- AC100: no start (Gate C). The new modules contain no call of a start function (`wfrun_start*`, `execution_start`, `launch`, `start_run`, `start_terminal`, the Plan and run engines) and no `refuse_*` function. Check: a scan test over the new files (the style of AC25).
- AC101: nobody on the run path reads an Đội. The names of the new record types and their accessors appear in no file of the run path or the compose (`engine.rs`, `orchestrator.rs`, `steprun.rs`, `grant.rs`, `ceiling.rs`, the runtime adapters), and no refusal of a start or a save of a definition depends on them. Check: a scan test over those files, added to the lists of AC34 and AC46.

**Events, audit, no text**

- AC102: events. Each change writes one event of `team.saved`, `team.deleted`, `department.saved` or `department.deleted` whose data holds the id, the version, the `decider` (the fingerprint of the key that proved the connection) and for an Đội its department id when set, **on `team.saved` and on `team.deleted` alike** (the department the deleted row had), and nothing else; a save that writes nothing (AC81) and a refused request write none. With two accepted Desktop keys, a change proved with key B holds B's fingerprint. Check: Rust tests, one per event kind.
- AC103: audit. Each create, change and delete writes one audit row **in the same transaction** with the kinds of 15.3, the target kind, the decider, the id, the versions and the hash of the whole stored content; with the audit write made to fail, the record does not change; with the audit key unusable on a host that has a key store, the change **still succeeds** and writes an unchained row (nothing here opens power); a host with no key store writes unchained rows. Check: Rust tests with a fake key store (the V1-2 and AC22 style).
- AC104: no text outside the answers. With a canary in a name, a description and a repo id, the canary is in no event, no host log line, no audit row (every table dumped by SQL, not by a byte scan of `host.db`) and no error text; it is only in the answers of `team.list|save` and `department.list|save`. Check: Rust test with the log file the test rig writes.

**Compatibility, wire, scope, platforms**

- AC105: the cap and the wire. `PROTO` is 1; `hello` lists the new cap after `CAP_MONITOR_RULE_HASH`; `msg.rs` gains one cap and the six `Command` variants with their types, no variant on an enum an older Desktop reads in an answer and no new `ErrorCode`. Check: `grep -n "pub const PROTO" src-tauri/src/host_proto/msg.rs` prints 1; the caps test at `host/tests.rs:1794` extended; the diff of `host_proto` reviewed for those lines.
- AC106: old Desktop, new host. The answers of `role.list`, `role.save`, `role.delete`, `workflow.list`, `workflow.get`, `task.list`, `task.watch`, `agent_def.list` and `hello` equal stored literals, except the new cap in `hello`; no answer changes and no refusal is new. Check: the existing tests of before, **unedited**, which already hold those literals (no new capture is made for this step), and `an_old_desktop_against_a_new_host_keeps_working` extended for the cap.
- AC107: the forwarding. The six forwards are registered in `lib.rs` and in the command-name test of `pty_host.rs` (`VIEC_COMMANDS` goes from 22 to 28 names); each sends its command to a host that lists `teams`, answers `host_too_old` (text in the app language) to one that does not with **no frame sent**, and `not_local` for a remote host; none has a caller. Check: `pty_host.rs` tests with the fake host link (the `sent(...)` style of the V2-2 forwards).
- AC108: new Desktop, old host. `a_new_desktop_against_an_old_host_keeps_working` is extended: a host without `teams` makes the six forwards answer `host_too_old`, no `team.*` or `department.*` frame is heard, and the link stays up. Check: that test.
- AC109: no UI. The change touches no file under `src/`, `e2e/` or `e2e-real/`; `npx tsc --noEmit` is unchanged. Check (EM): `git diff --stat`.
- AC110 (EM, in two parts): **(a) with the host step (A2):** FR-H15 in `docs/frd/08-host.md` naming each of the six commands, its line in the list of the FRD, the no-screen row in `docs/design/manifest.js` and the regenerated `docs/design/flows.js` land in the same commit as the commands. Check: `node scripts/frd.mjs --check` and `node --experimental-strip-types scripts/design.mjs --check` exit 0. **(b) at the end (E):** `docs/guide/02-kien-truc.md` gets the `team.*` and `department.*` event kinds and the words Đội and phòng ban, each citing a name the code has; the glossary row "team" (`docs/v0-1-glossary-spec.md:49`) says it is built on the host in V2-3; the new text uses the glossary's words and no competitor name. Check: `node scripts/glossary.check.mjs` exits 0; the competitor grep of `docs/v0-1-glossary-spec.md` AC14 on the changed files returns nothing.
- AC111 (EM): `node scripts/release-steps.check.mjs --self` exits 0 and the script run on the tree holding step 35 passes (no new pair rule: a release may hold step 35 only with step 34, which every release already holds). Check: those two commands.
- AC112: the checks pass on macOS, Windows and Linux: `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` and `cargo clippy --manifest-path src-tauri/Cargo.toml --no-default-features --lib --bin iketerm-host -- -D warnings` exit 0, and the neighbour suites pass: `--lib agent_defs`, `--lib roles`, `--lib store::tests`, `--lib host_proto`, `--lib audit`, `--lib items`, `--lib workflows`, and `pty_host` for the forwarding. **No e2e and no `npm run check` here** (CI).

AC78 to AC114, 37 criteria in all (AC113 stands beside AC92, where it was added; AC114 stands beside AC92 too).

**Manual, for the phase QA round (V2-9):** AC78 (a real older host against the new store); the audit rows of AC103 with the real Keychain on macOS and the key-store behaviour on Windows and Linux.

### 15.6 What this step changes in sections 1 to 14

- **3.1, V2-3 row:** one pointer to this section.
- **3.2, V2-3, "Tests it owns":** "deleting an Đội that a Việc's assignee names is refused or clears the assignee as Q (V2-5) decides" **moves to V2-5**: no Việc can name an Đội before the typed assignee exists. V2-3's test is AC96 (a delete is always allowed here), and the rule is "whoever adds a reference decides what deleting its target does".
- **3.2, V2-3, "Controls":** "the membership of an Đội joins the content hash of any standing approval that names that Đội" is **only stated** here (15.3, "The contract for V9"): V2-3 builds no join, because none exists to join.
- **3.2, V2-3, "Controls", "a lead and a member are agent definition ids that exist":** read as "that exist **and are available when they are new in the Đội or department that is saved**" (Q16 = b with its follow-up). 3.2's test "a member that is not a definition is refused" is AC86.
- **4.2 "Deleting a Role" and AC13:** **unchanged.** No guard is added (15.3): only an available agent can be named, and the V2-1 rules already refuse its Role's delete or keep its tombstone (AC113).
- **5.2, the V2-3 heading list (line 339):** (a) the Vietnamese words for department and lead are taken as the PM saw them in Q5 and confirmed by V2-7 (D27); (b) one Role in several Đội is Q14 = a; (c) a department with no lead is Q18 = a (a lead is required).
- **6.1, the Department row:** it lists "its repos (approved folder paths, the repo id as a label)". V2-3 stores repo ids as labels on **both** records and no folder path (Q17 = a, and the PM's confirmation of 2026-12-16); the approved folder paths a scope needs come with the workflow use of V2-4. 6.1's "Lead" row is unchanged: V2-3 builds the record, V2-8 the proposal.
- **AC34 and AC46 scans:** gain the names of the new records (AC101); the V2-1 and V2-2 tests are otherwise untouched.
- **The glossary row "team"** (EM, AC110).
- Not changed: the hash join, `narrows`, the audit kinds of V2-1, V2-2's enforcement, the tombstone and its cap.

### 15.7 The controls of 3.2 for V2-3, each mapped

| Control (3.2) | Where it lands |
| ------------- | -------------- |
| only the proven Desktop creates, changes or deletes | AC97, AC98 |
| a lead and a member are definition ids that exist (and, Q16 = b with its follow-up, are available when new in a save) | AC86, AC91, AC92, AC113, AC114 |
| a lead holds no power: no command accepts a lead as the decider of anything | AC98, AC99, AC101 |
| a change writes events and an audit row | AC102, AC103 |
| membership changes no workflow, Role or definition; the hash join is a contract | AC94, 15.3 "The contract for V9", 15.6 |
| a Đội that a Việc's assignee names | moved to V2-5 (15.6) |
| Gate C: no start path | AC100 |
| the Tauri forwarding | AC107, AC108 |
| the store floor, one way | AC78 |

### 15.8 Out of scope

- Any screen, picker or board (V2-7, V2-8); a caller of the six forwards in `src/`.
- The workflow use, the department's approved folder paths, who runs a workflow (V2-4); the typed assignee and what a delete of an Đội does to it (V2-5); the lead's proposal through the Plan approval (V2-8).
- Any power of a lead, a member or a department: starting, approving, assigning, delegating, a shared budget, a shared ceiling, a policy (V9).
- A state machine of an Đội or a department; an archive state; moving a member automatically when an agent is paused or terminated; capability matching.
- A repo check (that the id names a real repo, that an Đội's repos lie inside its department's), and a folder or a scope from a repo id.
- Anything the host does by itself when an agent is paused or terminated: removing a member, replacing a lead, refusing the pause, writing an event for the Đội.
- A join of an Đội into a content hash (V9); a stored history of versions (the audit row keeps the hash).
- Phone and Discord paths (postponed by the PM).

### 15.9 Security notes (for `security-reviewer`: flag yes)

- **The lead is data, not a decider** (AC98, AC99, AC101): a decider is a Desktop key fingerprint; an agent id is not one, and nothing in the decider path or the run path reads the new records. Rule 2 of `docs/product-goal-v3-security.md` (a person decides) holds.
- **No new start path** (Gate C, AC100) and no new power: the host may only store and list; no compose, grant, ceiling or approval reads an Đội.
- **A repo id is a label** (`repoid.rs:20-21`): no scope, grant or folder comes from it; the shape check keeps free text out of that field.
- **No secret and no text leak** (AC82, AC104): the secret shapes are refused in the two texts, and no event, audit row, log line or error carries a name, a description or a repo id.
- **Only an available agent is added** (AC86): the owner approved its limits by making it available, so an Đội never takes in an agent that was not looked at; an agent already in is not re-checked on a later save (AC114), and its state is shown. A later pause or terminate leaves the id in place and visible (AC92).
- **No id loses its record** (AC113): a named id never becomes a different agent under a reused id (the tombstone of V2-1 stops a terminated id from coming back), **except after the SQL corruption of 16.8, where a Role re-created under the same id and made available becomes that member with no word to the owner; V2-5 and V2-9 take the case.**
- **Stated limit (a name):** a name is not normalised to NFC (16.1 decision 9), so two names that differ only in normal form are both accepted; a name is a label with no power, so the cost is a confusing list. A name refuses zero-width and direction characters (AC80).
- **The floor** (AC78, D35): one way, as the brief asks; see 15.3 for why the rule alone would not force it.
- **Audit class** (15.3): all four kinds are closing and stay closing for ever; a later step that lets an Đội or a department open power gets a **new** kind that asks the audit key (as `agent_def.widened` did in V2-1), and never moves `team.saved` or `department.saved` out of the closing class.
- **Stated limit:** an Đội shows a terminated or paused lead as it is; the host removes nobody, so a Đội can hold a lead that cannot propose. V2-7 and V2-8 show it; no V2-3 code depends on it.

### 15.10 Defaults the analyst took, not asked

- **D26. Two records, a department above the Đội** (Q5 = a, 5.1; proposal T3). The Đội names its department; the department's Đội are derived.
- **D27. The words** are the ones the PM saw in Q5: Đội, phòng ban, trưởng nhóm (an Đội's lead), người đứng đầu (a department's lead). The open question of V0-1 is answered by that; V2-7 confirms them on the screens.
- **D28. Ids** are `tm-<12 hex>` and `dp-<12 hex>` (proposal T3), from the host's random source; a client never sends one.
- **D29. Names are unique** among Đội and among departments, compared after trim and lowercase, as a workflow's name is (`workflows.rs:83`); an Đội and a department may share one.
- **D30. A delete is final and hard**: the record goes with an audit row; no tombstone, because an Đội holds no limit that a reused id could shed (the reason V2-1 keeps tombstones).
- **D31. No cascade.** Pausing or terminating an agent changes no Đội; an Đội never removes a member by itself.
- **D32. A paused or terminated member stays in the Đội** (no cascade); the state is read live, never stored in the Đội; no later save is refused because of it (only agents new in a save are checked, AC86, AC114), a delete is always allowed, and nothing replaces a lead (AC92).
- **D33. The caps** (64 Đội, 16 departments, 32 members, 16 repos, 120-byte name, 300-byte description) come from the caps of a Role and of a ceiling list; the architect confirms.
- **D34. The audit class is closing** for every change (15.3).
- **D35. The floor is raised to 35** (AC78), decided by the EM (16.1 decision 7, 16.10 h): one way, as V2-1 and V2-2 did. With no `role.delete` guard (D42), the rule above `MIGRATIONS` alone would not force it for two plain new tables; the cost is that an older host runs terminals only.
- **D36. Repos are on both records**, as the request and the proposal both say; each is a list of repo ids and is not checked against the other (a label has no meaning to check).
- **D37. One lead may lead several Đội**, and a department may have no Đội or an Đội no department; a department's lead needs no membership.
- **D38. The cap, the commands and the event names** are the analyst's proposal; the architect may rename them, as 12.12 point 5 did.
- **D39. Deleting an Đội is always allowed in V2-3**; V2-4 and V2-5 each state their own refusal when they add a reference (15.6).
- **D40. The "is available" check runs at save time only, on the agents new in the save** (a create: every id; a change: the new member ids and a changed lead), in the same transaction as the write; there is no check at read time, no background check and no cascade (Q16 = b with the PM's follow-up: AC86, AC91, AC92, AC114).
- **D41 (a note, restated after the follow-up).** A ceiling, budget or runtime change of a member pauses it (Q3 = a). The Đội keeps it and shows it paused; **no save of the Đội is blocked** by it. The paused agent cannot be added to another Đội until it is made available again. V2-7 shows the state beside each member.
- **D42. No guard on `role.delete`.** Only an available agent can be named; no move leads from available or paused back to draft or configured; V2-1 refuses the delete of an available or paused Role and keeps a terminated record as a tombstone (AC113). A named terminated agent therefore keeps its record, its id and its place in the list.

### 15.11 Decided by the PM, 2026-12-16 (the spec gate of V2-3), and the questions as asked

**Everything is decided (Q14 to Q18; no question is open for V2-3).** Each decision has the criteria that test it.

| Q | Decision (2026-12-16) | Where it lands | Tests |
| - | --------------------- | -------------- | ----- |
| Q14 = a (as recommended) | One agent may be a member of several Đội, and lead of several | 15.3 | AC90 |
| Q15 = a (as recommended) | The lead of an Đội is one of its members; a department's lead needs no membership | 15.3 | AC87 |
| Q16 = **b**, against the analyst's recommendation (a), **with the follow-up (a)** (PM, 2026-12-16) | **Only an `available` agent may be a member or a lead, checked for the agents that are new in a save** (a create checks every id; a change checks a new member id or a different lead): draft, configured, paused and terminated are refused. A member already stored and kept never blocks a save (rename, repo labels, department and removals succeed); later pause or terminate: no cascade, the state is shown in the list, a delete is always allowed (D40 to D42) | 15.3 "A lead and a member that are new in a save must be available agents", "What happens … afterwards" | AC86, AC91, AC92, AC93, AC113, AC114 |
| Q17 = a (as recommended) | Repos are labels: a 32-hex repo id, no check that the repo exists, no scope and no right; the label list is on **both** the Đội and the department; approved folder paths wait for V2-4 | 15.3 fields, 15.6 | AC80, AC82 |
| Q18 = a (as recommended) | A lead is required on the Đội and on the department | 15.3 fields | AC80, AC88 |

#### The questions as asked (answered above; kept for the record, as 13.11 keeps its own)

**Q14. Một agent có được thuộc nhiều Đội cùng lúc không?** (a) Có: một Role như "người duyệt" phục vụ nhiều Đội, cũng có thể làm trưởng nhóm của nhiều Đội. **Khuyến nghị (a)**: đúng đề xuất kiến trúc bạn đã duyệt ("thành viên của không hoặc nhiều Đội"), host không cần luật thêm; bảng Agent ở V2-8 sẽ quyết cách hiện một agent ở nhiều Đội. (b) Tối đa một Đội: mỗi agent có đúng một chỗ, bảng gọn hơn; nhưng muốn dùng chung một agent phải tạo thêm Role thứ hai, và host phải từ chối thêm vào Đội thứ hai.

**Q15. Trưởng nhóm của một Đội có bắt buộc nằm trong danh sách thành viên của Đội không?** (a) Có: trưởng nhóm là một trong các thành viên; không thể bỏ trưởng nhóm khỏi danh sách mà không chọn người khác. **Khuyến nghị (a)**: một Đội luôn có ít nhất một người và "trưởng nhóm" không bao giờ là người ngoài nhóm; người đứng đầu phòng ban thì không cần thuộc Đội nào. (b) Không bắt buộc: trưởng nhóm có thể là agent ngoài Đội, linh hoạt hơn, nhưng màn hình phải giải thích một agent đứng đầu Đội mà không nằm trong Đội.

**Q16. Agent đang Nháp, Đã cấu hình hoặc Tạm dừng có được làm thành viên hay trưởng nhóm không?** (a) Được, trừ agent Chấm dứt: bạn dựng Đội trước khi các agent Sẵn sàng; việc có chạy được hay không vẫn do trạng thái từng agent quyết (V2-2). Agent đã là thành viên rồi mới bị Chấm dứt vẫn nằm trong danh sách và hiện là Chấm dứt; host không tự gỡ ai. **Khuyến nghị (a)**: Tạm dừng là việc bạn làm thường xuyên và không được làm Đội "sai" hay bị host sửa ngầm. (b) Chỉ agent Sẵn sàng: Đội luôn gồm agent chạy được lúc thêm, nhưng sau đó một lần Tạm dừng khiến Đội chứa agent không chạy, nên vẫn phải có cách hiện; thêm luật mà không đạt mục đích. **Bạn chọn (b), chặt hơn khuyến nghị. Decided (a) with the follow-up** (2026-12-16): the question that followed was whether a save checks every member or only the new ones; the PM answered (a), only the agents that are new in that save (a new member, a different lead, or every id of a create); a member already saved and still listed that is paused or terminated does not block a save, and the list shows its state.

**Q17. Repo ghi trên Đội và phòng ban dùng để làm gì?** (a) Chỉ là nhãn: lưu mã repo (chuỗi 32 ký tự hex mà host đã tính cho Việc), không kiểm tra repo có thật, không cấp quyền hay phạm vi nào; phạm vi vẫn là đường dẫn thư mục bạn đã duyệt, thuộc V2-4. **Khuyến nghị (a)**: đúng quy tắc "mã repo chỉ là nhãn" của V1 và không mở thêm quyền nào. (b) Đường dẫn thư mục đã duyệt làm phạm vi ngay trong V2-3: host phải kiểm tra thư mục và phát sinh một quyền mới; trái với phần để dành cho V2-4. (c) Chưa lưu repo ở V2-3, thêm cùng cách dùng quy trình ở V2-4: gọn hơn nhưng bản ghi Đội thiếu trường "repos" bạn đã yêu cầu.

**Q18. Đội và phòng ban có bắt buộc có trưởng nhóm không?** (a) Có, cả hai: lưu mà không có người đứng đầu bị từ chối. **Khuyến nghị (a)**: quyết định D6 là "phòng ban, trưởng nhóm"; mỗi bản ghi luôn trả lời được "ai đề xuất kế hoạch". (b) Phòng ban được phép chưa có người đứng đầu (dựng cơ cấu trước, chọn sau), Đội vẫn bắt buộc. (c) Không bắt buộc cả hai: tự do nhất, nhưng V2-8 phải xử lý Đội không có ai đề xuất kế hoạch.

**Settled by earlier decisions and not asked** (D26 to D42): two records (Q5), the words, ids, unique names, closing audit class, a hard delete, no cascade on pause or terminate, the floor raise (the EM may choose otherwise, D35), no `role.delete` guard, the forwarding by this step. **Moved, not asked:** what deleting an Đội does to an assignee that names it (V2-5).

## 16. Design of V2-3 (architect, 2026-12-16, IKE-339)

**Read for this section** (working tree after V2-2; nothing was run):
- `host/store.rs:455-468` (step 34 is the newest, floor 34: confirmed), `:547` (`new_id`), `:575` (`Decider::by`), `:2477` (`wf_roles_in`);
- `host/store/agent_defs.rs:154-222` (`reads_in`, `agent_reads`, `agent_start_read`);
- `host/tasks/agent_defs.rs` (`holds_secret` `:358`, `validate_def` `:374`, the start read `:328-329`, `agent_def_list` `:650-661`);
- `host/tasks/items.rs:25-54`, `:220-224` (`ItemDecider`, `item_check`);
- `host/server.rs:223-227` (`item_off`), `:351-352` (caps in `hello`), `:715-723`;
- `host/roles.rs:141-143`;
- `host/audit.rs:28-32`, `:263-265` (`DECISION_KINDS`, `stop_class`);
- `host_proto/msg.rs:279-285`, `:517`;
- `host/workflow.rs:7-11` (`ID_MAX` 64, `NAME_MAX` 120, `SUMMARY_MAX` 300), `tasks/workflows.rs:83`;
- `pty_host.rs:568-679` (V2-2 state), `docs/frd/08-host.md:27-28, :513-533`, `docs/design/manifest.js:348-349`, `docs/design/flows.js:408-409`.
- For the revision (16.14): `tasks/agent_defs.rs:327-331` (`now_of`, the start read's parse), `:706-719` (V2-1 save: equal, then version, then signer); `tasks/agent_defs_tests.rs:1186-1267` (`host_files`, `has_word`, `has_field`, the SQL lists, the `fn reads_in` cut, the run-path list); `tasks/switch.rs:935-990`; `tasks/items.rs:1580-1583`; `host/tests.rs:2864`, `:3603`; `server.rs:715-723`; `library.rs:592`; `scripts/frd.mjs:137-143`; `scripts/design.mjs:178-185`; `src-tauri/Cargo.toml` and `Cargo.lock` (no Unicode crate is a direct dependency; `icu_normalizer` 2.3.0 is in the lock through `idna_adapter`); `store.rs:19` (the `agent_defs` re-export).

Names below are proposals; the shapes and places are the design.

### 16.1 Decisions

1. **Names kept as the analyst proposed**: cap `teams`, commands `team.list|save|delete` and `department.list|save|delete`, event and audit kinds `team.saved|deleted` and `department.saved|deleted`. Rust: `CAP_TEAMS`, `Command::{TeamList(Empty), TeamSave(TeamSave), TeamDelete(RecordDelete), DepartmentList(Empty), DepartmentSave(DepartmentSave), DepartmentDelete(RecordDelete)}`.
2. **The available check is the store's, in the write's own transaction.** It is one function of `store/agent_defs.rs`, `available_in(c: &Connection, named: &[Named]) -> Result<Option<(Named, Off)>, String>`, with `Off::{Missing, NotAvailable}`. It is the one file the V2-1 scan lets read `agent_defs` (`agent_defs_tests.rs:1245-1247`). It reads each id through `reads_in` (`state`, `version`, `enforced`), in the order given, and stops at the first that is off.
   - **One parse, the start read's (S1).** `AgentRead::state_now(&self) -> Option<AgentState>` (new, `store/agent_defs.rs`) is `AgentState::parse(&state)` and `serde_json::from_str::<AgentLimits>(&enforced)`; `None` when either fails. These are the two lines of V2-2's `now_of` (`tasks/agent_defs.rs:328-329`). `available` is `Some(Available)`. A missing row is `Missing`; `None` (a state word the host does not know, or broken `enforced`) and every other state are `NotAvailable`, which answers the "not available" text (AC86).
   - The `stored` column (notes) is not read, as in the start read: a record whose `enforced` and state are good and whose `stored` is broken is `available` here and in a run, and `agent_def.list` lists it as unreadable. The two reads that can start or name an agent agree.
   - `state_now` and `available_in` go **after** the line `/// A new record in draft`, or hold no word `stored`: the V2-1 scan cuts `fn reads_in` to that line and fails on the word (`agent_defs_tests.rs:1255-1256`).
3. **Lock order: the new writes take only `conn`, once.**
   - The team and department writes take no `self.lib()`. `available_in` takes the open transaction (`&Connection`), never `self.conn`, so no connection is locked twice.
   - `agent_def.save|move` and `role.save|delete` take `lib`, then `conn`, and each makes its write in one transaction on that one `conn`.
   - Since `conn` is one `Mutex<Connection>`, a definition write and a team write are ordered whole. A pause or terminate either lands before the team's transaction, which then sees it and refuses, or after it, which is the "afterwards, no cascade" case.
   - Nobody takes `lib` while holding `conn`, so there is no cycle.
4. **One check function, run twice: a pre-check, then the authority (S4).** `store/teams.rs` has `check_in(c: &Connection, req, record) -> Result<Due, TeamWrite>`. It runs the part of 15.3's order that reads the store:
   1. **the stored record first:** for a change, `SELECT version, lead, members, … FROM teams WHERE id = ?1` on the same `c`. No row, or a create, is "no stored record". A `members` JSON that does not parse counts as holding no member (15.3);
   2. **the new ids (PM, 2026-12-16, Q16 follow-up):** the submitted lead when it differs from the stored lead, then each submitted member, in the order sent, that is not in the stored members. With no stored record every id is new. Kept ids are **not** read;
   3. the agents: `available_in(c, new ids)`, lead first;
   4. the name, the count, the department, the version (`NotFound` for a change with no stored record, `Stale` for another version), then "equal to the stored content" (`Unchanged`).
   - The command calls it first through `team_check(req)` / `department_check(req)`: **one lock of `conn`**, which reads the stored record and the new agents on one connection, with no write. A refusal or `Unchanged` answers there, **with no signer**: a no-op save never asks the key store (AC81).
   - Only when the answer is `Due` does the command take `stop_signer()`. Then `team_save` runs `check_in` again inside its transaction, and writes. The transaction is the authority: it reads the stored record again, so the new ids are computed against the row it writes over, and anything that changed between the two calls is found there.
   - The test hook of AC91 sits between the two calls. A hook inside the transaction could not run an `agent_def.move`, which needs the same `conn`.
5. **Member states are read once per list, from the stored words (C12).** `Store::teams_read()` and `departments_read()` take the lock once and read:
   - the rows, each parsed on its own (S5): a row whose `members` or `repos` JSON is broken is returned as `{id, version}` in an unreadable list, and the others are returned as usual;
   - the ids the good rows name, **de-duplicated** first, through `reads_in` (made `pub(super)`) and `state_now`: one query per distinct id, so at most the number of records, not 64 × 33.
   No Roles are read (`wf_roles_in` is dropped). `tasks/teams.rs` maps each id to `MemberState`: the state word as stored, and `unreadable` for `None` or a missing row. A named record is a draft only after SQL corruption (16.8), so a draft is shown as `draft`, with no draft against configured split. `tasks/agent_defs.rs` gains nothing for this.
6. **Item numbers.** `{n}` is the 1-based position in the list **as the client sent it**, before the sort; the lead is item 1 of its own field. A new lead is checked first, then the new members in order. So a new paused lead is reported as `trưởng nhóm (mục 1)`, not as a member; a kept lead that is paused is not reported at all (AC114).
7. **The floor is raised to 35** (the EM's ruling on D35): `INSERT INTO store_floor VALUES (35, 35)`, one way, as V2-1 and V2-2 did.
8. **The version is compared before "equal" (C11a).** This keeps AC95 as written: a version other than the stored one is `Exists` and writes nothing, even when the content is equal. It is also the order 15.3 states ("the version; … the check comes before 'equal writes nothing'"). AC81 still holds: the second send of the same change finds the version raised by the first, answers `Exists` and writes nothing, so the request "writes once". The same create sent twice answers `Exists` the second time (the name is taken). V2-1's `agent_def_save` compares equal first (`tasks/agent_defs.rs:706-709`); the Đội does not copy it, because AC95 asks the other order and an Đội save has no retry that needs the record back. The stale answer is the same code as V2-1's: `ErrorCode::Exists`, with the 15.3 text "Đội (hoặc phòng ban) đã đổi; hãy xem lại" in the shape of V2-1's `changed()` (`tasks/agent_defs.rs:44`, "định nghĩa đã đổi; hãy xem lại"). No new code. **V2-6 note:** a Desktop that retries a save after a lost answer gets `Exists` for a change that did land; it re-reads the list before telling the owner the save failed.
9. **Names are not normalised to NFC (S6).** No Unicode crate is a direct dependency (`Cargo.toml`). `icu_normalizer` 2.3.0 is in `Cargo.lock` through `idna` and `idna_adapter`, so making it direct would add no new crate to the tree; whether the host-only build already compiles it is not verified. **The EM decided (2026-12-16): no NFC dependency.** `name_key` stays `trim` + `to_lowercase`, and two names that differ only in normal form are both accepted. A name is a label with no power, so the limit is a confusing list, not a hole. A name refuses control characters (newline and tab included) and zero-width and direction characters (16.4 step 3). **V2-6 debt:** the Desktop normalises a name with `normalize("NFC")` before it sends it.

### 16.2 Data: store step 35 (AC78)

```
// 35: the Đội and the departments (IKE-339, docs/v2-agent-definitions-spec.md 16.2). An Đội names its lead, its members (a sorted JSON
// array of agent definition ids) and its department by text: no foreign key, as agent_defs. It RAISES the floor to 35 (the EM's ruling,
// 15.10 D35): an older host must not open records it cannot show or protect, and V2-4 and V2-5 put guards on them.
"CREATE TABLE teams (
    id TEXT PRIMARY KEY,
    version INTEGER NOT NULL,
    name TEXT NOT NULL,
    name_key TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL,
    lead TEXT NOT NULL,
    members TEXT NOT NULL,
    repos TEXT NOT NULL,
    department TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
 );
 CREATE INDEX teams_department ON teams (department);
 CREATE TABLE departments (
    id TEXT PRIMARY KEY,
    version INTEGER NOT NULL,
    name TEXT NOT NULL,
    name_key TEXT NOT NULL UNIQUE,
    description TEXT NOT NULL,
    lead TEXT NOT NULL,
    repos TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
 );
 INSERT INTO store_floor VALUES (35, 35);"
```

- **`name_key`** is `name.trim().to_lowercase()`, the compare of `workflows.rs:83`. The UNIQUE index makes a duplicate name a conflict inside the transaction, not a check that a parallel save can slip past.
- **Ids:** `new_id("tm")` and `new_id("dp")` (`store.rs:547`), 48 random bits. No retry (C12): a primary-key conflict fails the save with the store error, as for every other host id.
- **Caps confirmed:** 64 Đội, 16 departments, 32 members, 16 repos, name 120 bytes, description 300 bytes. Member ids are Role ids: `plain_id`, at most 64 bytes (`workflow.rs:9`). A lead or member id over 64 bytes or not plain is refused by shape, before any read (16.4 step 3, S3).
- **Frame (AC85):** one worst-case Đội answer is about 6.5 KB:
  - name 240 and description 600 bytes, with every character escaped;
  - 32 members of 64 bytes, and the `states` map 32 × about 80 bytes;
  - 16 repos × 34 bytes;
  - ids and times.
  So 64 Đội come to about 420 KB, and 16 departments to about 30 KB. Both are below `MAX_FRAME` (1 MiB). The test of AC85 holds the numbers.
- **Store module** `host/store/teams.rs` (new). Its results are `TeamWrite::{Written(row), Unchanged(row), Deleted { department }, NotFound, Stale, NameTaken, Full, Agent(Named, Off), NoDepartment, DepartmentBusy}`:
  - `team_check(req)` and `department_check(..)`: one read through `check_in`, no write (16.1 decision 4);
  - `team_save(req, s, n)` and `department_save(..)`: one transaction, `check_in` again, then the write;
  - `team_delete(id, version, s, n)` and `department_delete(..)`: one transaction; the answer is `Deleted { department: Option<String> }`, read from the `department` text column, so the event can name it (C4) and a row with broken JSON is still deleted (S5).
  - `store.rs` declares `pub(in crate::host) mod teams;` with **no** `use` re-export (unlike `store.rs:19` for `agent_defs`): `tasks/teams.rs` reaches the types as `store::teams::…`, so `store.rs` names none of them (16.6 B 1).
  `check_in`, in this order (15.3's, from the agents on):
  1. the stored record, then `available_in` on the **new ids only** (16.1 decision 4). An unchanged save has no new id, so it passes whatever the state of the agents it keeps (AC114, D40);
  2. the name: a row of the same table with the same `name_key` and another id is `NameTaken`;
  3. for a create: the count is under the cap (`Full`);
  4. for an Đội: the department exists (`NoDepartment`);
  5. for a change: the row exists (`NotFound`) and its version is the one sent (`Stale`);
  6. "equal to the stored content" is `Unchanged` (16.1 decision 8). A stored row whose JSON is broken is never equal, so a change with its version rewrites it (S5).
  Then `team_save` writes the row and the audit row (the V2-1 `audit()` helper). The UNIQUE index on `name_key` stays as the schema's guarantee; step 2 finds the conflict first.
  `department_delete` refuses with `DepartmentBusy` when `EXISTS (SELECT 1 FROM teams WHERE department = ?1)`, in its transaction.

### 16.3 Wire (`host_proto/team.rs`, new; AC80, AC97, AC105)

- **Requests** have `#[serde(rename_all = "camelCase", deny_unknown_fields)]`:
  - `TeamSave { #[serde(default)] id: String, version: u32, name: String, #[serde(default)] description: String, #[serde(default)] lead: String, members: Vec<String>, #[serde(default)] repos: Vec<String>, #[serde(default)] department: Option<String> }`. `lead` has `#[serde(default)]` (C11b), so a request without it answers `InvalidArgs` "a lead is required" (AC88), not a dropped connection;
  - `DepartmentSave { id, version, name, description, lead, repos }`, with the same attributes;
  - `RecordDelete { id: String, version: u32 }`.
- **Answers:**
  - `Team { id, version, name, description, lead, members, repos, department?, createdAt, updatedAt, states: BTreeMap<String, MemberState> }`, where `states` is host-made and answer-only;
  - `Department { id, version, name, description, lead, repos, createdAt, updatedAt, states }`;
  - `TeamsOk { teams, unreadable }`, `TeamOk { team }`, `DepartmentsOk { departments, unreadable }`, `DepartmentOk { department }`; a delete answers `Empty`. `unreadable: Vec<RecordRef { id, version }>` has `#[serde(default, skip_serializing_if = "Vec::is_empty")]` (S5).
- **`MemberState`** is a new `text_enum`: `draft`, `configured`, `available`, `paused`, `terminated`, `unreadable`. It is a new type, so no enum that an older Desktop reads gains a variant (AC68 and AC105 hold). The list answers the stored word (16.1 decision 5), so `configured` appears only if a record stores that word.
- **Rules:**
  - `CAP_TEAMS = "teams"` is listed in `hello` after `CAP_MONITOR_RULE_HASH` (`server.rs:352`).
  - `roles.rs` puts the six commands in the `Need::Desktop` arm beside `:141-143`.
  - `server.rs` gets six `item_off` arms like `:715-723`.
  - `PROTO` stays 1, and no `ErrorCode` is added.
- **Not verified:** that a frame with an unknown key drops the connection rather than answering an error (AC80 says so; the engineer checks `server.rs` decode).

### 16.4 Commands (`host/tasks/teams.rs`, new; AC79 to AC96)

**`team_save(&self, a: &TeamSave, by: &ItemDecider) -> Result<Team, ErrorBody>`**, `department_save` in the same shape. In order:
1. `item_check(by, false)`.
2. Normalise: `\r\n` becomes `\n`, the name is trimmed. The member and repo lists are kept as sent, for item numbers; their sorted, de-duplicated copies are what is stored and compared.
3. Shape, each refused with `InvalidArgs` and no echo:
   - **id and version:** version 0 with an id, or a version above 0 with no id;
   - **name:** empty or over 120 bytes;
   - **description:** over 300 bytes;
   - **control characters:** any but `\n` and `\t` in a description; in a name, any control character, `\n` and `\t` included, and the zero-width and direction characters U+200B to U+200D, U+202A to U+202E, U+2066 to U+2069 and U+FEFF (S6), widened in A2 to every character of `steprun::is_format` (16.9 A2 (b), 16.10 q), with the control-character text;
   - **lead:** empty;
   - **ids, raw (S3), before any read and before the de-duplication:** more than 32 members as sent; a lead or a member over 64 bytes or not `plain_id` (`workflow.rs:32`);
   - **repos:** more than 16, or one that is not exactly `[0-9a-f]{32}`.
   The texts:
   - "tên dài 1 đến 120 byte" / "a name is 1 to 120 bytes";
   - "mô tả dài tối đa 300 byte" / "a description is at most 300 bytes";
   - "có ký tự điều khiển trong {trường}" / "{field} holds a control character";
   - "cần một trưởng nhóm" / "a lead is required";
   - "có tối đa 32 thành viên" / "at most 32 members";
   - "có tối đa 16 repo" / "at most 16 repos";
   - "repo (mục {n}) không đúng dạng mã repo" / "repo (item {n}) is not a repo id";
   - "{trường} (mục {n}) không đúng dạng mã agent" / "{field} (item {n}) is not an agent id" (S3, new);
   - "lệnh này cần id cùng phiên bản đã xem, hoặc không id với phiên bản 0" / "a change names the id and the version seen; a create names neither".
4. `holds_secret` (V2-1, made `pub(super)`) on the name and the description, naming the field, never the text.
5. **For an Đội: the lead must be one of the members** (Q15 = a). This is checked before the agents, since it needs no read.
6. **Pre-check (16.1 decision 4):** `store.team_check(&req)`, which runs `check_in` once under one lock of `conn`: it reads the stored record, computes the new ids and checks only those, with the item order of 16.1 decision 6. A refusal answers here; `Unchanged` answers the record with its `states` and writes nothing, with no signer and no event. Only `Due` goes on.
7. `#[cfg(test)]` hook `teams.after_check` (AC91).
8. `stop_signer()`, only now, and the `NewRow`:
   - kind `team.saved`, target `team`; the target id is set by the store, because a create's row gets the id the store made;
   - `rev_before` = `None` for a create, `rev_after`;
   - `outcome` = `content_hash`, which is `sha256_hex` of `{name, description, lead, members(sorted), repos(sorted), department}` in key order.
9. `store.team_save(..)`, whose transaction runs `check_in` again. Each result maps to the same answer in both calls:
   - `Unchanged` answers the record, with no event (only when the content became equal between the calls);
   - `Stale` is `Exists` "đã đổi; hãy xem lại";
   - `NameTaken` is `Exists`;
   - `Full` is `InvalidArgs`;
   - `NotFound` and `NoDepartment` are `NotFound`;
   - `Agent(_, Missing)` is `NotFound`; `Agent(_, NotAvailable)` is `InvalidArgs` with the "not available" text of 15.3, naming the field and the item. Only a new id can give either.
10. `audit_flush(&s)`, then the event `team.saved` `{team, version, decider: by.id(), department?}`. The answer carries the `states` of one read.

**`team_delete` and `department_delete`:** `item_check`, `stop_signer`, then the store call. `NotFound` gives `NotFound`, `Stale` gives `Exists`, and `DepartmentBusy` gives `Exists` "phòng ban còn Đội; hãy chuyển các Đội đi trước". The store returns the deleted row's department (C4). Then the event `team.deleted` `{team, version, decider, department?}`, with `department` when the row had one, or `department.deleted` `{department, version, decider}`. **No availability check** (a delete is always allowed). A delete reads no JSON column, so a row listed as unreadable (S5) is deleted by its version.

**`team_list` and `department_list`:** `item_check`, then one store read (16.1 decision 5). No event.

**What does not change:** `agent_def.save|move`, `role.save|delete`, `workflow.import` and the extension writes read no team row, and their code is untouched (AC93). AC99's scan pins it: `store/agent_defs.rs` and `tasks/agent_defs.rs` name no team type. `available_in` and `state_now` take ids and `AgentRead`, never a team type.

### 16.5 Events, audit, no text (AC102 to AC104)

- **Audit:** the four kinds join `DECISION_KINDS` (`audit.rs:28-32`) and `stop_class` (`:265`). They are closing: `stop_signer`, never refused for the key; with an unusable key the row is unchained.
  - The row holds `by` `desktop`, `decider_id` = the fingerprint, the target kind and id, `rev_before` and `rev_after`, and `outcome` = the content hash.
  - The V2-1 test `audit.rs:1335-1342` is extended by the four kinds.
  - **The four kinds stay closing for ever (S7).** A later step that lets an Đội or a department open power (V2-5 and on) gets a new kind that is refused for the key, as `agent_def.widened` is in V2-1; it never moves `team.saved` or `department.saved` out of `stop_class`.
- **Events:** the data is exactly `{team|department, version, decider}`, plus `department` for an Đội that has one, on `team.saved` **and** `team.deleted` (C4, AC102). There is no name, description, repo or member id.
- **Canary (AC104):** a canary goes in the name, the description and a repo id. It is checked in the event files, the host log, every table dumped by SQL and every `ErrorBody`, and it must be found only in the `team.list|save` and `department.list|save` answers.
  - A repo canary is refused by shape. Its text names the item number only.
  - No `Word`-style type is needed: no error here echoes field text.

### 16.6 Who decides, and the lead scan (AC97 to AC101)

The six commands get their decider only from `item_off`, an `ItemDecider` made by `from_proven_key` (`items.rs:31`). `ItemDecider`'s fields are private to `items.rs`, so no other file can build one from an agent id.

The scan is in two places, by what each helper can see.

**A. The decider pins, in the test module of `switch.rs`** (C10). `prod_sources` (`:935`) reads all of `src/` and cuts test code; `calls` (`:947`) counts. The pinned list at `:980-990` gains `Decider::by(` and `Decider {`, each by file and production count, read from the tree when the test is written. `ItemDecider::from_proven_key(` and `ItemDecider::phone(` are pinned already (`items.rs:1580-1583`) and are not repeated. A new path that makes a decider fails until it is reviewed and added. No argument-text scan: the pins carry it.

**B. The record scans, in `agent_defs_tests.rs`** (C3), beside the V2-1 scans at `:1231-1268`. `host_files` (`:1186`) reads `host/` only, tests included; `has_word` and `has_field` are private there. A scan over all of `src/` would hit `TeamSave` in `pty_host.rs` (after B) and "Team mode ON" in `library.rs:592`. The scans:
1. **The new names only where allowed** (AC99), by `has_word`: the types `Team`, `TeamSave`, `TeamRow`, `TeamsOk`, `TeamShape`, `TeamField`, `Department`, `DepartmentSave`, `DepartmentRow`, `DepartmentsOk`, `MemberState`, and the store functions `teams_read`, `departments_read`, `team_check`, `department_check`, `team_save`, `department_save`, `team_delete`, `department_delete`. Allowed: `tasks/teams.rs`, `tasks/teams_tests.rs`, `store/teams.rs`, `server.rs`, `roles.rs`, `tests.rs`. **Not `store.rs`** (S2): it holds `mod teams;` with no re-export (16.2) and the step, and names none of them; its step test counts rows by SQL. It fails for every file of the AC99 list.
2. **`.members`** (`has_field`, 0 hits in `host/` today) only in the same files. **No `.lead` field scan:** `launcher.lead` is a field of the runtime (`runtime/claude.rs:277`, `claude/interactive.rs:303`).
3. **SQL on the two tables** (S2), as `:1245-1251` does for `agent_defs`: `SELECT`, `INSERT INTO`, `DELETE FROM`, `FROM`, `JOIN` or `UPDATE` followed by `teams` or `departments` only in `store/teams.rs`, `store.rs` (the step and the AC78 step test, which counts the rows by SQL) and `tasks/teams_tests.rs`.
4. **No decision call in the new code** (S2). Decision paths take the decider as a plain string: `gate_decide` (`tasks.rs:568`), `api_request_approve` (`tasks/api.rs:481`), `monitor_rule_approve` (`tasks/monitors.rs:525`), `wfrun_start` (`tasks/engine.rs:193`), the store's `plan_decide` (`store.rs:1440`). So `tasks/teams.rs`, `store/teams.rs`, and the first line of each of the six `Command::Team…` and `Command::Department…` arms of `server.rs` (one line each, as `:715-723`) hold no `_decide(`, `_approve(` or `_reject(`, and no `Decider` as a whole word (`ItemDecider` passes `has_word`). `tasks/agent_defs.rs` and `store/agent_defs.rs` hold none of these today (grep, 0 hits).
5. **The run path** (AC101): the list at `:1257` (`steprun.rs`, `tasks.rs`, `tasks/engine.rs`, `tasks/orchestrator.rs`, `grant.rs`, `plan.rs`, `ceiling.rs`) and the `runtime/` files gain the names of part 1 as banned words. `tasks.rs` holds `mod teams;` and the hook field, named with none of them.
6. **AC100:** the test at `:1212-1220` gains `tasks/teams.rs` and `store/teams.rs`, and for them the words `start_run`, `start_terminal` and `refuse_`.

The check that each handler starts with `item_check` is not a scan: AC98's table test sends every decider through all six commands.

### 16.7 Tauri forwarding (AC107, AC108)

- **`pty_host.rs`:**
  - six methods `team_list|save|delete` and `department_list|save|delete`, each `self.viec(CAP_TEAMS, Command::…)`. `viec_ready` checks the local host, then the cap, and sends no frame without it;
  - a `viec_ready` branch for `CAP_TEAMS` with the 15.3 text;
  - six `#[tauri::command(async)] host_team_*` and `host_department_*` beside `host_agent_def_*`.
  The two list forwards answer `host_too_old` too (AC107), not `None` as `column_rule_list` does.
- **`lib.rs`:** the six commands are registered.
- **Tests:**
  - `VIEC_COMMANDS` goes from 22 to 28;
  - `sent(...)`-style tests use a fake link with the cap (one frame of the right `cmd`), without it (`host_too_old`, no frame), and remote (`not_local`);
  - `a_new_desktop_against_an_old_host_keeps_working` is extended.
  No caller in `src/`.

### 16.8 The interplay with definitions (AC92, AC93, AC113)

- **AC92:** no code runs on a pause or terminate. The Đội row is untouched, by construction. `team.list` shows the state now (decision 5). A later save that keeps the agent is **not** refused for it: a kept id is not new, so `check_in` never reads it (AC114). Only a save that adds it as a new member, or names it as a new lead, is refused.
- **AC93:** the definition commands are not edited. The test compares their stored answers for an agent in an Đội and in none.
- **AC113**, the paths:
  - `role.delete` of an available or paused Role is refused (V2-1);
  - a terminated Role's delete keeps the tombstone, and `DefDelete::Full` refuses beyond 32;
  - a draft or configured record is deleted with its Role, but such a record can never be named: an id is checked available when it is new, and no move leads from available or paused back to draft (16.1 decision 4).
  - **One named exception, from SQL corruption only (C5; accepted by the PM, 2026-12-16):** a named record whose `state` column is overwritten with `draft` and whose JSON is broken is sealed back to a **draft** by V2-2 (14.1 decision 9). Its Role's delete then removes the record, and the Đội names an id with no row. Every other path of AC113 holds as AC113 states it; the exception is this one case and no wider.
  - The design keeps that hole, with no guard, as D42 and the spec want. `team.list` answers that id `unreadable`. A save that keeps the id is not refused for it (it is not new); a save that adds that id as new answers `NotFound`.
  - **What follows from it (S8):** a Role re-created under the same id gets a new record. If the Desktop makes it available, the Đội that still names the id has it as its member or lead, with no word to the user. So 15.9's "a named id never becomes a different agent under a reused id" holds except after this corruption (16.10 l). The case goes to V2-5 (the typed assignee, the first step that points work at an Đội) and to the V2-9 QA round.
  - AC113's test covers the seal for a record whose `state` column stays non-draft, and the exception by its own test (16.13).

### 16.9 Task split (serial: one rust-engineer on the crate, one cargo at a time; no `src/`, no `e2e/`)

| Step | Files | Note |
| ---- | ----- | ---- |
| A1 wire types and pure (**built**, 49 `host_proto` tests pass) | `host_proto/team.rs` (new: the request and answer types, `MemberState`, `RecordRef`, the caps as `pub const`, `normalized()`, `shape() -> Result<(), TeamShape>` with `TeamField`, `name_key`, `sorted_unique`, with their unit tests), `host_proto/mod.rs`, `host_proto/msg.rs` (the cap **constant** only), `host_proto/tests.rs` (the AC80 unknown-key decodes, the AC88 decode without `lead`, the AC85 frame size on the types) | No `Command` variant yet: the `need` match (`roles.rs`) and the server's dispatch are exhaustive, so the variants come with their arms in A2. No `hello` change, no store step. **No A0** (C9): every answer AC106 names has a literal of before already (16.13, AC106), so no literal is added |
| A2 store, commands, tests, FR-H15 | Code (rust-engineer): `host_proto/msg.rs` (the six variants), `host/roles.rs` (six lines in the Desktop arm), `host/store.rs` (step 35, `mod teams`), `host/store/teams.rs` (new), `host/store/agent_defs.rs` (`state_now`, `available_in`, `reads_in` made `pub(super)`), `host/audit.rs` (four kinds), `host/tasks/teams.rs` and `teams_tests.rs` (new), `host/tasks/agent_defs.rs` (`holds_secret` made `pub(super)`, nothing else), `host/tasks.rs` (`mod teams`, the cfg(test) hook field), `host/server.rs` (six arms, the cap in `hello`), `host/tests.rs` (caps test `:1794`, the AC98 wire cases), `tasks/agent_defs_tests.rs` (the scans of 16.6 B; `tasks/teams_tests.rs` added to both SQL lists at `:1247` and `:1250`, C7, and to the names list at `:1234`, since the AC93 and AC113 tests name `agent_def_get` or `AgentDef`), `tasks/switch.rs` test module (the pins of 16.6 A). **What A2 owes the A1 code** (`host_proto/team.rs`):
(a) `agent_id` (`:171`) copies `host/workflow.rs:32` `plain_id` and `TEAM_ID_MAX` copies `ID_MAX` (`:9`), because `host_proto` cannot call `host`: a test in `teams_tests.rs` asserts the two agree on a table of ids (empty, 64 and 65 bytes, `-`, `_`, a dot, a space, a non-ASCII letter);
(b) `hidden` (`:167`) is narrower than the host's `steprun::is_format` (`steprun.rs:52`), which also holds U+00AD, U+200E and U+200F (direction marks), U+2060 to U+2064 and U+206A to U+206F, and which workflow names already refuse (`workflow.rs:28`): A2 widens `hidden` to that set and a test asserts every `is_format` character is refused in a name;
(c) `tasks/teams.rs` maps every `TeamShape` and `TeamField` to the 16.4 step 3 texts in one exhaustive `match` (no `_` arm), so a new variant fails to build until it has a text; `TeamShape` and `TeamField` join the names list of 16.6 B 1;
(d) the server test of AC80: a `team.save` frame with an unknown key, sent over the socket (`host/tests.rs`), drops the connection or answers a decode error and writes nothing; the behaviour seen is written into 16.3, which marks it not verified.
Docs, in the **same commit** (C8; `docs/frd/` is the analyst's, the design files the EM's): FR-H15 in `docs/frd/08-host.md` (a section after FR-H14 at `:523`, naming each of the six commands in backticks, with a "Giới hạn" line for 16.8's exception and 16.1 decision 9; and the list line at `:27-28`), the no-screen row in `docs/design/manifest.js` after `:349` ("the Đội and department records (commands team.* and department.*, store step 35) live on the host with no screen of their own: V2-3 has no Desktop caller; the screens come with V2-7"), and `docs/design/flows.js` regenerated by `node --experimental-strip-types scripts/design.mjs --flows` (never edited by hand) | The step, the commands and FR-H15 land together. `frd.mjs` (`:137-143`) fails a command name in no FRD, and `design.mjs` (`:178-181`) fails an FRD flow with no frame and no `NO_UI` row, so the manifest row cannot wait for E |
| B forwarding | `pty_host.rs`, `lib.rs` | after A2 |
| E (EM) | the guide and glossary of AC110 (`docs/guide/02-kien-truc.md`, `docs/v0-1-glossary-spec.md:49`), `node scripts/frd.mjs --check`, `node --experimental-strip-types scripts/design.mjs --check`, AC109 `git diff --stat`, AC111 release check, HANDOFF | after B |

**Checks:**
- the suites of AC112, plus `--lib teams` and `--lib switch` (the pins), and `pty_host` for B;
- both clippy commands;
- for A2's docs: `node scripts/frd.mjs --check` and `node --experimental-strip-types scripts/design.mjs --check`.
**Not run here:** e2e, `npm run check`, a real older host, the real Keychain (V2-9).

### 16.10 Where this section changes the spec (for the analyst)

- a. **15.3 "Texts of a refusal"**: the shape texts of 16.4 step 3 are added (AC80 has no texts), with the new "{field} (item {n}) is not an agent id" (S3). The table is otherwise unchanged.
- b. **AC113**: kept as stated, with **one named exception** (C5): a record whose `state` column was overwritten by SQL with `draft` and whose JSON is broken is sealed to a draft (V2-2) and leaves with its Role (16.8). No guard (D42). Nothing wider is narrowed. **For the PM** (through the EM).
- c. **AC96** "two creates never give the same id, a deleted id included": ids are 48 random bits (`new_id`), as every host id, with no retry. The test asserts distinct ids over N creates and a delete. A deleted id is not remembered, so "never again" is probabilistic.
- d. **AC91**: the hook sits between `team_check` and the store's transaction, which runs the same check again (16.1 decision 4). A hook inside the transaction cannot run a definition write.
- e. **15.3 "What a save checks, in this order"**: kept, with three precisions:
  - "the lead is a member" is checked before the agents (16.4 step 5), and the raw id shape with the other shape checks (S3);
  - the department is checked after the counts, and an id with no row is found at the version (16.2 `check_in`);
  - the item number is the position as sent, and the lead is item 1 (16.1 decision 6).
- f. **AC92** and the list: a missing row (SQL only, 16.8) is answered `unreadable`; a draft is answered `draft`, with no draft against configured split (C12).
- g. **AC99**: the scan is 16.6 A and B. "Accessors of `lead` and `members`" becomes type names, store functions and the field `.members`; `store.rs` is not an allowed file; `tasks/teams_tests.rs` and `tests.rs` are, with `server.rs` and `roles.rs`.
- h. **15.10 D35** and **AC78**: decided by the EM, the floor is raised to 35.
- i. **AC86 and AC92, "a record whose content cannot be read"** (S1): means a state word the host does not know or an `enforced` that does not parse, exactly V2-2's start read. A broken `stored` (notes) alone is not "cannot be read" here. AC86's test corrupts `enforced`.
- j. **AC81 and AC95** (C11a): AC95 is unchanged. The version is compared before "equal" (16.1 decision 8). AC81 gains one line: the second send of an applied change answers `Exists` and writes nothing.
- k. **The lists** (S5): a new sentence for AC85 or AC92: a row whose `members` or `repos` JSON is broken is answered in `unreadable` by its id and version; the other rows are answered; the row is deleted by its version, and a change with its version rewrites it.
- l. **15.9 "No id loses its record"** (S8): "a named id never becomes a different agent under a reused id" gains "except after the SQL corruption of 16.8, where a Role re-created under the same id and made available becomes that member with no word; V2-5 and V2-9 take the case".
- m. **AC80** (S3, S6): more than 32 members as sent (before de-duplication), and a lead or member over 64 bytes or not plain, are refused before any read; a name refuses `\n`, `\t`, the zero-width and direction characters of 16.4 step 3. A name is not normalised to NFC (16.1 decision 9): stated as a limit in 15.9 or 15.8.
- n. **AC102**: `team.deleted` carries `department` when set (C4); 16.4 had it missing.
- o. **AC106**: met by the tests of before, unedited (16.13); "stored literals captured before the change" are those. The A0 of 16.9 is dropped (C9).
- p. **AC110**: FR-H15, its list line, the manifest row and `flows.js` land with A2 (16.9); the guide and glossary stay in E.

**After the PM's follow-up of Q16 (2026-12-16), section 15 was rewritten by the analyst; items b, d, e, i to m are now in it.** b is accepted by the PM; m's NFC limit is in 15.9. What remains for the analyst:
- q. **15.3 "Shape" and AC80**: the name's refused characters are widened in A2 to the host's `steprun::is_format` set (16.9 A2 (b)), which adds U+00AD, U+200E, U+200F, U+2060 to U+2064 and U+206A to U+206F to 15.3's list. The workflow name refuses that set already.
- r. **15.9 "Audit class"** says a later step "moves the opening change into the opening class". 16.5 (S7) says the four kinds stay closing for ever and a later opening change gets a new kind, as `agent_def.widened`. 15.9 should say the same.

### 16.11 Security (flag: yes; `security-reviewer` before the merge)

Look at:
1. The available check runs in the write's transaction, with no second lock and no `lib`, and parses as the start read does (16.1 decisions 2 to 4). It checks only ids new against the stored row read in that same transaction (PM, Q16 follow-up), so a kept member is never re-read.
2. No decider can come from an agent id: the `Decider` pins, and no decision call and no `Decider` in the new code (16.6 A and B 4).
3. No field text reaches an event, an audit row, a log or an error (canary, 16.5); `holds_secret` runs on both texts.
4. The repo is a label: shape only, no scope (15.3).
5. All four kinds are closing, for ever: none opens power, so none asks the key; a later opening change gets a new kind (16.5, S7).
6. `deny_unknown_fields` on the three request types (AC80); ids are shape-checked raw, before any read (S3).
7. The floor is raised, one way.
8. The corruption exception of 16.8 and what follows from it (S8).
9. The definition code is unchanged (AC93): no Đội can block a pause.
10. Names are not NFC-normalised; zero-width and direction characters are refused (16.1 decision 9).

### 16.12 Risks and not verified

**Risks:**
1. The scan of 16.6 pins decider constructors across the crate. Any later feature that adds a decider path edits that list on purpose, which is the point but costs a line each time.
2. The list reads each distinct named id once under one lock: at most the number of records, cheap.
3. The 16.8 exception (SQL only).
4. Two names that differ only in Unicode normal form are both accepted (16.1 decision 9; V2-6 debt).
5. `check_in` runs twice per written save: one more read under `conn`, the price of a no-op save that never asks the key.
6. An Đội can hold agents that are paused or terminated for ever, since a kept id is never re-checked (PM's choice). V2-7 shows the state; V2-5 and V2-8 must check availability themselves before anything acts through an Đội.

**Not verified:** the server's behaviour on an unknown key (16.3, A2 (d)); `ext_apply` and `workflow.import` never deleting an `agent_defs` row (the AC113 test covers it); `docs/guide/02-kien-truc.md` (EM); the exact production counts of the 16.6 A pins.

### 16.13 Tests by criterion (C1)

Files are under `src-tauri/src/`. "teams_tests" is `host/tasks/teams_tests.rs`. Each test must fail without the change; each scan asserts it found the files it scans, as `host_files` does (`agent_defs_tests.rs:1201`). Names are proposals.

| AC | Test | File |
| -- | ---- | ---- |
| AC78 | `step_35_adds_two_empty_tables_raises_the_floor_and_keeps_every_row_of_a_store_of_34_steps`; `a_host_of_34_steps_refuses_a_store_with_the_teams_and_this_host_opens_it`; `a_database_of_a_newer_host_is_refused_and_left_alone` unedited | `host/store.rs` (beside `:3332`, `:3365`) |
| AC79 | `a_create_gets_a_host_made_id_and_version_1_and_a_wrong_pair_of_id_and_version_writes_nothing` (both records; `NotFound` for a version above 0 with an unknown id) | teams_tests |
| AC80 | `each_bound_of_a_save_is_refused_with_invalid_args_and_writes_nothing` (table: every bound per record, the raw count and id shape of S3, the name characters of S6); `a_text_that_fits_once_crlf_is_lf_is_stored_with_lf`; `an_unknown_key_of_a_team_or_department_request_fails_to_decode` (each of the 13 keys) | teams_tests; `host_proto/tests.rs` |
| AC81 | `a_save_equal_after_sorting_or_unchanged_writes_nothing_and_asks_the_key_store_nothing` (a counting fake key store, S4); `the_same_change_sent_twice_writes_once_and_the_second_answers_exists` | teams_tests |
| AC82 | `a_secret_in_a_name_or_description_is_refused_by_field_and_a_repo_canary_by_shape_and_no_text_echoes_it` | teams_tests |
| AC83 | `a_name_equal_after_trim_and_lowercase_is_taken_and_a_team_and_a_department_may_share_one` | teams_tests |
| AC84 | `the_65th_team_and_the_17th_department_are_refused_and_a_save_at_the_cap_passes` | teams_tests |
| AC85 | `the_worst_case_team_and_department_lists_fit_one_frame` (every state answered, plus one unreadable row) | teams_tests |
| AC86 | `only_a_new_agent_is_checked_and_it_must_be_available_over_each_state_a_missing_id_and_a_corrupt_enforced` (table: lead, member, department lead; on create every id is checked; on change only the added member, the replaced lead and a member made lead are checked; a stored row with broken `members` counts every id as new) | teams_tests |
| AC87 | `the_lead_must_be_one_of_the_members_whatever_its_state_and_a_new_lead_is_checked` | teams_tests |
| AC88 | `a_lead_is_required_on_both_records_and_a_request_without_the_key_answers_invalid_args` | teams_tests; `host_proto/tests.rs` (the decode) |
| AC89 | `a_team_names_an_existing_department_or_none_and_a_named_department_is_not_deleted` | teams_tests |
| AC90 | `one_agent_is_lead_and_member_of_two_teams_and_lead_of_a_department` | teams_tests |
| AC91 | `a_pause_or_terminate_of_a_new_member_in_the_window_refuses_the_save_and_of_a_kept_member_does_not` (the hook; an empty window passes) | teams_tests |
| AC92 | one test per case: a member paused, then terminated; the lead paused; a department lead paused (each: the row byte-equal, no event, the list shows the state, a save that keeps it passes, a delete passes); a record corrupted by SQL answered `unreadable`; a team row with broken JSON answered in `unreadable`, deleted by its version, and rewritten by a change with every id checked (S5) | teams_tests |
| AC114 | `a_kept_paused_or_terminated_member_or_lead_never_blocks_a_save` (table: member paused, member terminated, lead paused; each of rename, description, repo labels, department, removal of another member, removal of the paused member: passes, one audit row, one event, version + 1; adding a new paused member or a paused new lead is refused; the department: a rename passes with a paused lead, a different paused lead is refused) | teams_tests |
| AC93 | `a_definition_change_answers_the_same_for_an_agent_in_a_team_and_in_none` | teams_tests |
| AC94 | `team_and_department_writes_change_nothing_outside_their_tables_the_audit_and_the_log` | teams_tests |
| AC95 | `a_save_or_a_delete_with_another_version_is_refused_with_exists_even_with_equal_content` (per record) | teams_tests |
| AC96 | `a_delete_removes_the_record_and_n_creates_and_a_delete_give_distinct_ids` | teams_tests |
| AC97 | `every_command_has_a_role_and_the_read_only_ones_are_the_ones_the_spec_lists` extended | `host/roles.rs:198` |
| AC98 | `every_decider_but_the_proven_desktop_is_refused_by_the_six_commands_and_nothing_is_written` | teams_tests |
| AC99 | `the_team_records_are_named_read_and_written_only_by_their_own_files_and_hold_no_decision_call` (16.6 B 1 to 4); the pinned list at `switch.rs:980-990` extended by `Decider::by(` and `Decider {` (16.6 A) | `host/tasks/agent_defs_tests.rs`; `host/tasks/switch.rs` |
| AC100 | `the_new_files_name_no_start_function_…` extended by the two new files | `host/tasks/agent_defs_tests.rs:1212` |
| AC101 | the run-path list of `nobody_reads_a_stored_only_field_in_v2_…` extended (16.6 B 5) | `host/tasks/agent_defs_tests.rs:1257` |
| AC102 | `each_change_writes_one_event_with_its_id_version_decider_and_department_and_a_no_op_writes_none` (one per kind); `a_change_proved_with_key_b_holds_the_fingerprint_of_b` | teams_tests |
| AC103 | `each_write_has_its_audit_row_in_its_transaction_a_failed_audit_changes_nothing_and_an_unusable_key_still_writes`; the kinds test extended | teams_tests; `host/audit.rs:1335` |
| AC104 | `a_canary_in_a_name_a_description_and_a_repo_is_only_in_the_list_and_save_answers` (the rig's log file, every table by SQL) | `host/tests.rs` |
| AC105 | the caps test extended; `every_command_has_the_wire_shape_of_the_spec_and_comes_back_equal` extended by the six | `host/tests.rs:1794`; `host_proto/tests.rs:23` |
| AC106 | unedited: `the_role_and_workflow_commands_answer_as_they_did_before_agent_definitions_and_the_new_commands_work_over_the_wire` (`role.list`, `role.save`, `role.delete`, `workflow.list`, `workflow.get`, `task.list`, `task.watch`, the `hello` fields); `the_answers_of_before_agent_definitions_enforced_decode_and_encode_to_the_same_json` (`agent_def.list`, `ErrorBody`); extended: `an_old_desktop_against_a_new_host_keeps_working` | `host/tests.rs:3603`, `:2864`, `:2751` |
| AC107 | `VIEC_COMMANDS` 22 to 28; `the_team_and_department_forwards_send_one_frame_to_a_host_with_teams_and_none_to_one_without_or_remote` | `pty_host.rs:3369` |
| AC108 | `a_new_desktop_against_an_old_host_keeps_working` extended | `pty_host.rs:2779` |
| AC109 | EM: `git diff --stat` | — |
| AC110 | EM: `node scripts/glossary.check.mjs`, the competitor grep | — |
| AC111 | EM: `node scripts/release-steps.check.mjs --self` and on the tree | — |
| AC112 | the suites and clippy of 16.9 | — |
| AC113 | `no_path_but_sql_corruption_takes_the_record_of_a_named_id` (role.delete in the five states, `workflow.import`, an extension write, the seal of a non-draft corrupt record, the tombstone cap); `a_record_corrupted_to_draft_is_sealed_leaves_with_its_role_is_listed_unreadable_a_save_keeping_it_passes_and_adding_it_is_not_found` (the exception of 16.8, accepted by the PM); the V2-1 delete tests unedited | teams_tests |

### 16.14 Revision after the design reviews (2026-12-16)

Security S1 to S8 and code C1, C3 to C12 applied (C2 is S2). Each claim was checked in the code; all hold. Two are applied with a change:
- **C8:** the manifest row cannot wait for E. `design.mjs:178-181` fails an FRD flow with no frame and no `NO_UI` row, so FR-H15, its manifest row and the regenerated `flows.js` land together with A2.
- **C11a:** the version is compared first (16.1 decision 8), which keeps AC95 and 15.3's order; AC95 is unchanged, AC81 gains one line (16.10 j).
- **C9:** confirmed: `host/tests.rs:1794` is the exact caps list in `hello`, `:2780-2782` the old-Desktop caps, `:3603` and `:2864` the literals of before.

What changed:
- S1/C6: one parse, `state_now`, as the start read (16.1 decision 2; 16.10 i).
- S2: no decision call and no `Decider` in the new code, a SQL pin on the two tables (`store.rs` only for the step and its test), `store.rs` out of the names list with no re-export, the new names banned on the run path (16.6 B).
- S3: raw count and id shape before any read (16.4 step 3).
- S4: `check_in` twice; the signer only when a write is due (16.1 decision 4).
- S5: per-row parse, `unreadable` in the list answers (16.1 decision 5, 16.3).
- S6: name characters refused; no NFC without the EM's word on a dependency (16.1 decision 9).
- S7: closing for ever (16.5). S8: 15.9's wording (16.8, 16.10 l).
- C1: 16.13. C3: the record scans in `agent_defs_tests.rs`. C4: the delete event's department. C5: AC113 kept with one named exception. C7: both SQL lists. C9: A0 dropped. C10: only the `Decider` pins. C11b: `lead` defaults. C12: de-duplicated ids, no Roles in the list, no id retry.

**Second pass, same day, after the PM's follow-up of Q16 and the EM's rulings:**
- Only agents **new in a save** are checked: `check_in` reads the stored row first, on the same connection, then checks the submitted lead if it differs and the members not stored (16.1 decision 4, 16.2). A kept paused or terminated agent never blocks a save; "every save waits" (D41) and "the next save says `NotFound`" are gone (16.8, 16.12). Tests: AC86, AC87, AC91, AC92, AC113 rewritten, AC114 added (16.13).
- AC113's exception is accepted by the PM (16.8).
- No NFC dependency (EM): V2-6 debt, the Desktop sends `normalize("NFC")` (16.1 decision 9).
- Version before "equal": the stale answer is `ErrorCode::Exists`, the code of V2-1's `changed()`; a V2-6 note on retried saves (16.1 decision 8).
- A1 is built: A2 owes it the `plain_id` agreement test, a wider `hidden` set, the exhaustive `TeamShape` mapping and the server's unknown-key test (16.9 A2 (a) to (d)).
- 16.10 q and r: what still differs from section 15.

## 17. Step V2-4 in full: the workflow use of a department

**Status: decided Q19 to Q21 (PM, 2026-12-17, section 17.11), ready for design.** Written 2026-12-17 by the analyst for IKE-340, made final the same day for the answers, and revised the same day to agree with the design (section 18, items a to u of 18.10, and the PM's ruling that an approved folder is the exact folder typed). Sections 1 to 16 are not edited, except one pointer in the V2-4 row of 3.1; 17.6 lists every sentence of them that this step changes. Criteria are final, numbered AC115 to AC152 (38). **Nothing is open for V2-4.**

### 17.1 Goal

A department can be recorded as **using** a workflow: a **use** is a record on the host that links a department (and, if the owner wants, one of its Đội) to either an ikeTerm workflow, with the folders the owner approved for it, or a repo's own workflow, as a label. A run that the owner starts **from** an ikeTerm use records the use, the department and the Đội on the run, so a later board can group runs by them. The plan's words (`docs/product-goal-v3-plan.md`, V2) are "assignee = person, agent, team or workflow"; the proposal's (`docs/v3-architecture-proposal.md`, "How a department uses a workflow") are "a workflow is a template that a department uses to make a lần chạy quy trình". After this step the Desktop (V2-7) has one place to read and write uses, V2-5 has a record a Việc's assignee can name, and V2-8 can group runs. There is **no Desktop screen** and no file under `src/` changes. Why now: V2-5 (the typed assignee) and V2-8 (the board) both hang on the use, and the folders a scope needs were left here by V2-3 (Q17 = a).

**What a use is not:** a policy, a rule, a trigger, a new way to start work or a grant. A repo's own workflow is **never started by the host** (3.2, T3, EM default O8 a): a use of one is a label.

### 17.2 Today (read in this session; nothing was compiled or run)

- **No use, no table.** `MIGRATIONS` ends at step **35** (`src-tauri/src/host/store.rs:470-`: `teams` and `departments`, floor 35). **The next free step is 36.** A run is a row of `wf_runs` (`store.rs:155`, with `settings` and `origin` and `end_reason` added later; `RUN_SELECT` at `:631`, `wfrun_create_linked` at `:1523` inserts it, and checks the kill switch, a rule's compare and the definition pins in the same transaction before it does). The per-step record `executions` has `agent_id` and `agent_version` since step 34 (V2-2). `WorkflowRun` (`host_proto/workflow.rs:416`) has no use, department or Đội, and every optional field it has is skipped when empty, so an older Desktop ignores a new one.
- **How a run is started.** `Tasks::wfrun_start` (`host/tasks/engine.rs:193`) checks only that the client says `desktop`; `wfrun_start_item` (`:215`) is the start that names a Việc and requires a Desktop whose key is accepted now (`item_check`), and the `wfrun.start` arm of `host/server.rs:526` routes by `a.item`. Both end in `wfrun_start_in` (`:226`), the one place that refuses an `item` for every caller but the Desktop or a column rule (`:227-233`), then the fence and kill switch (`refuse_unattended`, the audit signer), the definition read (V2-2), the Grant compose, and the insert. `WfRunStart` (`host_proto/workflow.rs:457`) is `deny_unknown_fields`, so **a host that does not know a new key drops the connection**; the Tauri forward (`pty_host.rs:883`) already guards `item` this way (local host only, and a host that did not say it knows the field is refused in the app's language with no frame sent).
- **The folder of a run.** `cwd` is an absolute path of at most 4096 bytes without `..`, and **nothing else limits where a run may work** (`engine.rs:253-256`); the Task keeps it. A column rule starts a run in its approved folder: `cwd` is the rule's repo string (`column_rules.rs:104-117`), and V1 spec D9 keeps a worktree per run for V8.
- **What "an approved folder" is today.** The Việc's repo: `items::repo` (`tasks/items.rs:162`) refuses a path that is not `repoid::path_ok` (absolute, at most `PATH_MAX` = 4096 bytes, no control character, **not a network path in any Windows spelling**) and stores `repoid::main_worktree` of it: the canonical path of the main worktree, with the Windows `\\?\` prefix removed, or a refusal when the folder is not inside a git repo (`host/repoid.rs:40-75`). The repo id (`repoid::repo_id`) is **computed on each read and never stored**, and "no consumer may grant a right or a scope on it" (`repoid.rs:20-21`). The proposal (`v3-architecture-proposal.md:318`) says anything that grants, a workflow use included, is scoped by **a folder path the person approved at the Desktop**, with the repo id beside it for display, and that a candidate folder's own `.git` pointer is never trusted.
- **Where a path is compared today.** `grant::within` (`host/grant.rs:64`) compares canonical forms when the folder exists and falls back to a text compare when it does not.
- **A repo's own workflow is invisible to the host.** `.claude/workflows` appears in no non-test file under `src-tauri/src/host*` (only in a sandbox test, `runtime/claude/sandbox.rs:3136`); the Desktop reads Claude Code's run files of a session (`src-tauri/src/activity/workflows.rs`, "Claude Code's internal formats, so every field is optional") and starts a repo workflow in the owner's own phiên Claude.
- **Workflows.** `workflow_save` keeps names unique and at most 200 (`tasks/workflows.rs:76`, `host/workflow.rs:8`); `workflow_delete` (`:105`) and the removal or update of an extension (`ext_apply`, `store.rs:2341`, called at `workflows.rs:215` and `:231`) delete workflows **with no guard**. A Role cannot be deleted while a workflow uses it (`role_delete_by`, `:59`).
- **The pattern to follow is V2-3.** `host/tasks/teams.rs`, `host/store/teams.rs`, `host_proto/team.rs`; cap `CAP_TEAMS` (`msg.rs:521`, listed in `hello` at `server.rs:353`); six forwards (`pty_host.rs:707-722`); `VIEC_COMMANDS` holds **28** names (`pty_host.rs:3506`). Section 15 is the format model.

**Not checked.** The ticket IKE-340 itself; `src/` (the Desktop's types for `WfRunStart` and `WorkflowRun`, and where it starts a repo workflow); how the extension install replaces workflows beyond the two call sites; `git worktree list` handling and `~/iketerm/workspaces` (no code in the host reads them; V8's); the body of section 16 beyond its headings, 16.10 and 16.14; `host/tasks/plan.rs`; the 2026-11-25 rule text in `HANDOFF.md`. Windows and Linux behaviour of the folder compare was not run.

### 17.3 What changes (behaviour, in the form "what", never "how")

**The use record.** One record with a version the host raises, an id `wu-` and 12 hex made by the host (a client never sends an id, a version or a time), and these fields:

| Field | An ikeTerm use | A repo use |
| ----- | -------------- | ---------- |
| department | one department id, required | the same |
| Đội | one Đội id or none; when set, it is an Đội **of that department** at the time of the save | the same |
| workflow | an ikeTerm workflow id that exists at the save | none |
| folders | 1 to 4 approved folders (below) | none: a repo use with a folder is refused |
| repo id | none | exactly 32 lowercase hex characters (a label, as in V2-3) |
| workflow file name | none | 1 to 120 bytes: the name of the repo's own workflow file; a label |
| times | created, changed | the same |

There is **no name and no description** on a use: the screens show the workflow's name or the file name, the department and the Đội. That keeps free text on the record to one field (the file name) and one secret check. **A use of one kind holds nothing of the other**: a mixed record is refused (AC118).

**Uniqueness and caps.** At most one use for the same department, the same workflow (the id, or the repo id and the file name compared exactly after trim) and the same Đội (or none): two uses of one workflow by one department differ by their Đội. At most **64 uses**; at most **4 folders** for each use; a folder is at most **1024 bytes**, before and after its normal form. The worst-case list fits one frame (AC123): 64 uses of 4 folders of 1024 bytes, every character escaped to two bytes in JSON, is about 0.5 MiB plus the other fields, under `MAX_FRAME` (1 MiB); the architect confirmed the numbers (18.2: about 556 KiB with the repo id of each folder and the other fields). A row that breaks a cap once parsed is unreadable, never canonicalised past 4 entries.

**What an approved folder is (Q19 = b, PM, 2026-12-17).** The approval is **the save**: the proven Desktop's key, recorded as the decider with an audit row, is the person's approval, as the approval of a column rule is. A folder is checked with the same guards as a Việc's repo (an absolute path, no `..`, no control character, not a network path on any platform, existing, inside a git repo) and **stored as the exact folder the owner typed**, in its canonical real path with the Windows `\\?\` prefix gone, **never widened to the repo's main worktree** (PM 2026-12-17). Two spellings of one folder are one folder; a folder and its own subfolder are both kept (the subfolder adds nothing while the parent is there, and stays when the parent is removed); the list is sorted and has no repeats. The repo id of each folder is **computed when the list is answered and never stored**, and it is never read to decide anything.

**What an approved folder does (Q19 = b, narrow only).** A start that names an ikeTerm use is **refused unless its `cwd` lies in one of the use's folders, and so does every folder its Grant adds (every entry of `grant.dirs`, when a Grant is given)**: the canonical path of the `cwd` (and of each entry) is the folder or lies inside it, compared by whole path components after both are made canonical now. A folder that is missing now, **or that is no longer the folder that was saved** (renamed, removed, or replaced by a link since the save: its canonical path no longer equals the stored text), matches nothing; so do a `cwd` that is missing or not a directory, a sibling that shares a prefix of the name, and a `cwd` that a link carries out of the folder. No lower-casing is done: a case-different spelling passes only when the file system's own canonical form gives the stored case, else it is refused (fail closed; the filter only narrows). A linked worktree that lies outside the folder is **outside** in V2-4 (the proposal's "listed by git and under ikeTerm's worktree folder" rule waits for V8, with the worktree per run). A Grant that holds a folder outside the use's folders is refused with the "not part of this use" text and makes nothing; a start with no use is unchanged. **The run works in the canonical spelling of the `cwd` the request gave, and its Grant holds the canonical spelling of the `dirs` it gave** (the text the filter checked, so no spelling it did not see reaches the Task, the snapshot or a step); **the use gives the run no folder and no right**: it adds no entry to a Grant, a fence list, an environment or an argument of a process, and no later scope without a new approval of its own. The compare **only narrows**: a person can start the same workflow anywhere today by `wfrun.start` with no use, and that stays so (3.2: the rule that a person starts work by hand is not touched). **The filter decides the start only**: each later step spawn and each `wfrun.resume` open the stored canonical text again, and are contained by the fence and the Grant, as every run is today; V9 runs the filter again at each of them (17.9).

**How a run is made from a use (the one start).** `wfrun.start` gains **one optional argument**, `workflowUse`, naming a use (a start with no use encodes no key, so an older host never sees one). There is **no new command that starts a run** (Gate C, 3.3 point 5; AC139). The start is the proven Desktop's only (the key's fingerprint accepted now, as the start of a Việc, V1-5); a rule, a monitor, a column rule, an extension, a Plan, the chat, an API token, a paired phone and a channel approval each refuse the argument in the one place where `wfrun_start_in` already refuses a Việc for them. The request still names the workflow and the folder, and the host **checks them against the use** and takes nothing from it: the workflow must be the use's; the folder must be inside the use's folders. In order, every check before any Task is made: the proven Desktop (the one refusal for every other caller, `Forbidden`); the raw shape of the use id (not `wu-` and 12 lowercase hex: `NotFound`) and of the `cwd` (absolute, no `..`: else outside, `Forbidden`), both before any read; the use exists (`NotFound`; a row that does not parse, or that breaks a cap once parsed, has no folder and so refuses as outside); it is an ikeTerm use; the workflow is the use's; the workflow still exists (`NotFound`); the `cwd` is inside a folder of the use; every `grant.dirs` entry is inside a folder of the use. **All of these come before the fence and the audit key are asked**, so a refused use start asks no key store and writes nothing. Then **every refusal that the same start with no use meets**, unchanged and in its place (the kill switch and the fence, the definition read and availability of V2-2, the Grant compose, the audit key), and the key of the Desktop is **checked again just before the Task is made** (so a key removed while the start waited makes nothing; this holds for every start by a Desktop, a Việc or not). After the Task is made, the use is **read again in the run's own transaction**, as the definition pins are, comparing the use's id, version and kind only (no folder or path is read under a lock); a use that was saved or deleted in between refuses the start with the stale text, cancels the Task and leaves no run (AC135). A start that links and names neither a Việc nor a use is `InvalidArgs`, as before. The run row then holds the use id, the department id and the Đội id (the last absent when the use names none) **copied from the use in that transaction**.

**What the run keeps.** Three new optional fields on `WorkflowRun` (`workflowUse`, `department`, `team`), absent when the run was not made from a use: the use id, the department id and the Đội id. They are labels: no code reads them to decide a start, a refusal, a resume, a limit or a right. A run is **never changed** when its use, Đội or department is later changed or deleted: the ids stay as they were (no cascade; AC137). `wfrun.resume` goes on with the same row and so the same ids. `executions` gets no new column (a run's steps are reached through the run). A run with no use answers exactly as today (AC131).

**What a use of a repo workflow is.** A label: department, Đội, repo id and file name. **No command, rule, trigger or lead can start it, the host never reads the repo's workflow file, and no folder is stored for it.** A start that names one is refused with a fixed text and writes no Task and no run (AC138). A scan keeps the host from reading `.claude/workflows` at all (AC139). Matching a repo's run files, which Claude Code writes in its own format, to a use is the Desktop's (V2-7, V2-8), not the host's; the host stores the label and nothing about how it is matched.

**What the use shows next to the other records.** The list of uses answers, for each ikeTerm use, whether its workflow exists now (a flag the host makes and never stores) and the repo id of each folder. It does **not** say whether the department or the Đội exists: after Q21 = a they can go only by SQL, and then the use is shown as it is stored. A row that does not parse, or that breaks a cap once parsed (more than 4 folders, a folder over 1024 bytes, both kinds or neither, an ikeTerm use with no folder, a repo use with one), is answered as **unreadable** by its id and version and never fails the list. It stores none of this.

**Delete rules (Q21 = a, PM, 2026-12-17).** A use is deleted at once, whatever runs it made; a run going is not touched. **A department, and an Đội, that a use names cannot be deleted**, and an Đội cannot be moved to another department while a use names it (the use's Đội must belong to the use's department); the owner deletes the use first. **A workflow that a use names is not guarded**: `workflow.delete` and the removal or update of an extension answer exactly as before, and the use then shows its workflow as missing and a start from it answers `NotFound`. Reason: a new refusal in `workflow.delete` is a change of an answer an older Desktop reads; V2-3 left to this step the question of what deleting a target does (D39).

**Texts of a refusal** (app language through `tr(vi, en)`, existing error codes only, no new `ErrorCode`; **no text echoes a folder, a file name, a repo id or a workflow's name**):

| Cause | Code | Vietnamese | English |
| ----- | ---- | ---------- | ------- |
| a use of the wrong shape (a mixed record, no folder, a folder on a repo use, a file name of 0 or over 120 bytes) | `InvalidArgs` | cách dùng quy trình không đúng dạng | the use is not well formed |
| more than 4 folders, or a folder over 1024 bytes | `InvalidArgs` | có tối đa 4 thư mục, mỗi thư mục dài tối đa 1024 byte | at most 4 folders of at most 1024 bytes |
| a folder that is not approvable (not absolute, a control character, `..`, a network path, missing, not a directory, not in a git repo, or over 1024 bytes in its canonical form) | `InvalidArgs` | thư mục (mục {n}) không dùng được: cần đường dẫn tuyệt đối của một thư mục trong repo git trên máy này | folder (item {n}) cannot be used: it needs an absolute path of a folder in a git repo on this machine |
| a file name or repo id with a secret or a control character | `InvalidArgs` | {trường} có ký tự điều khiển hoặc thông tin bí mật | {field} holds a control character or a secret |
| a department, Đội or workflow that does not exist | `NotFound` | không có phòng ban (hoặc Đội, hoặc quy trình) này | there is no such department (or Đội, or workflow) |
| an Đội that is not of the use's department | `InvalidArgs` | Đội này không thuộc phòng ban đã chọn | this Đội is not in the chosen department |
| a second use with the same department, workflow and Đội | `Exists` | đã có cách dùng quy trình này | this use exists already |
| the version is stale | `Exists` | cách dùng quy trình đã đổi; hãy xem lại | the use changed; look again |
| 65th use | `InvalidArgs` | có tối đa 64 cách dùng quy trình | at most 64 uses |
| a department or an Đội that a use names, deleted (or an Đội moved out of the use's department) | `Exists` | còn cách dùng quy trình trỏ tới mục này; hãy xóa chúng trước | a use still names this; delete the use first |
| a start that names a repo use | `Forbidden` | quy trình của repo chỉ là nhãn; ikeTerm không chạy nó | a repo's own workflow is a label; ikeTerm does not run it |
| a start whose workflow is not the use's, or whose folder (the `cwd` or an entry of the Grant's `dirs`) is outside the use's folders | `Forbidden` | quy trình hoặc thư mục không thuộc cách dùng này | the workflow or the folder is not part of this use |
| a use id that names no use (or is not the shape of one) | `NotFound` | không có cách dùng quy trình này | there is no such use |
| a start whose use was saved or deleted between the check and the run (AC135) | `Exists` | cách dùng quy trình đã đổi; hãy xem lại | the use changed; look again |
| a start that names a use, from anyone but an accepted Desktop (the API approve of a run that carries a use included) | `Forbidden` | chỉ Desktop đã được chấp nhận mới chạy được từ một cách dùng quy trình | only an accepted Desktop may start from a use |

`{trường}` is `tên tệp` or `mã repo`. The words are the PM's from Q1 and Q5 (5.2); the screens of V2-7 confirm them (D27).

**Commands, under a new cap `workflow_uses`, for the proven Desktop only.** `workflow_use.list`, `workflow_use.save`, `workflow_use.delete`; names and cap are the analyst's proposal, kept by the architect (18.1 decision 1; one cap, `Need::Desktop` for each). **A new cap, not `teams`:** the start's new argument makes an older host that has `teams` drop the connection (`deny_unknown_fields`), so the Desktop must be able to tell a host that knows uses from one that knows only Đội; the same reason as V2-3's cap beside `agent_defs`. `save` with version 0 and no id creates; any other save names the id and the version seen; `delete` names the id and the version.

**Events and audit.** `workflow_use.saved` and `workflow_use.deleted`: the data holds the use id, the version, the department id and the `decider` (the key fingerprint), **never a folder, a file name, a repo id or a workflow id**. Each change writes an audit row in the same transaction (kinds `workflow_use.saved`, `workflow_use.deleted`; target kind `workflow_use`; the decider, the id, the versions before and after, and a hash of the id, the version, the kind, the workflow reference (the workflow id, or for a repo use the repo id and the file name), the department and the Đội), as V2-3's rows. **No folder is in that hash** (a guessable home path would be confirmable from the audit table). **Both kinds are of the closing class** (never refused for an unusable audit key): the folders only narrow a start that a person can make without the use (Q19 = b), and no standing approval binds a use in V2. A later step that lets a use open power (V9) gets a **new** kind that is refused for an unusable key, and never moves these two. A start from a use writes the same audit row and the same event as any start; the use's ids are on the run.

**The contract for V9 (stated, not built).** The content a standing approval would bind for a use is: the workflow id **and the content hash of the start read** (the same value a column rule and a monitor rule bind, so a library change after the approval is not missed; a bare workflow id is not enough), the **sorted canonical folders**, the Đội id and the department id (equal content is one value, AC124). The audit row's hash above is a different value and is not this one. The file name and the repo id of a repo use are labels and bind nothing. No join, hash or void is built in V2-4, because no approval names a use (6.2).

**Old Desktop and new host, and the reverse.** A new cap `workflow_uses` in `hello`, after `teams`; `PROTO` stays 1. `WfRunStart` gains one optional key, `WorkflowRun` three optional keys that are absent when empty; three new `Command` variants; no variant on an enum an older Desktop reads, no new `ErrorCode`. An older Desktop never sends the key and never reads the three fields. **Store:** step 36 raises the floor to 36 (AC115). A newer Desktop on a host without the cap offers nothing and shows no error; **a start that names a use on a host without the cap is refused in the app's language and sends no frame**.

**The Tauri forwarding is carried by this step (3.1).** Three forwards, checking `workflow_uses`, local host only (`not_local` for a remote one; a folder is a path of this machine), registered like `host_team_*`: `VIEC_COMMANDS` goes from 28 to **31**. The existing `wfrun_start` forward gains the argument and the same two guards (`not_local`, `host_too_old`). The forward of the API approve refuses, locally and with no frame, a request whose run carries a use (as it does for one with a Việc), because an older host that has `teams` would drop the link on the new key. No caller exists before V2-7: a Rust test exercises each forward against the fake host link.

### 17.4 Stories (V2-4, owner's view)

- As the owner, I record that a department uses an ikeTerm workflow, with the folders I approve for it and, if I want, the Đội that runs it, so that work of that workflow is routed and grouped by department.
- As the owner, I record that a department uses a repo's own workflow, so that it is labelled to its department, and I know ikeTerm never starts it.
- As the owner, I start a run from a use and it, and every extra folder its Grant adds, can only be in the folders I approved for that use (each exactly the folder I typed), so that a department's use does not wander into another project.
- As the owner, I find on a run which use, department and Đội it was made from, so that I can group runs and answer "who ran this".
- As the owner, I cannot delete a department or an Đội that a use still names, so that no approved folder is lost by an accident; I delete the use first.
- As the owner, I know that nothing starts by itself from a use: only my own start, at the Desktop, with my key.
- As a reviewer, I find who created, changed or deleted a use in the audit record, with the key that decided it, and I find no path or file name in any event or log.
- As the owner of an older Desktop, I notice nothing wrong when the host is newer.

### 17.5 Acceptance criteria

Checks are Rust tests named by the engineer (`cargo test --manifest-path src-tauri/Cargo.toml --lib <name>`), one per criterion unless another check is named, each on a temporary data folder with a fake key store, no keychain, no sleep. They run on the three CI legs unless the criterion says `manual`.

**Store**

- AC115: store step. One new numbered step, **the next free one at build time (36 today)**, no shipped step edited, that makes the table of uses and adds **three nullable text columns** (use id, department id, Đội id) to `wf_runs`, with no foreign key, and **raises the floor to its own number** (`INSERT INTO store_floor VALUES (36, 36)`): a start refusal reads the table, which the rule above `MIGRATIONS` (`store.rs:45`) says must raise it. Check: a store test opens a store made by the code before (the style of AC78): `user_version` rises by one, every earlier row is unchanged, the new table is empty, the three columns are NULL on every old run, the floor row equals the step, `workflow_use.list` answers an empty list, and a host that knows one step fewer refuses the store; `a_database_of_a_newer_host_is_refused_and_left_alone` is unedited. A real older host is **manual** (V2-9).

**The records**

- AC116: creating. `save` with version 0 and no id returns a use with a host-made id (`wu-` and 12 lowercase hex), version 1, both times set, and the fields as saved; `workflow_use.list` answers it. Version 0 **and** an id, or a version above 0 with no id, is refused with `InvalidArgs`; a version above 0 with an id that does not exist is refused with `NotFound`; none writes. Check: Rust tests.
- AC117: bounds, shape and unknown keys. Each of these is refused with `InvalidArgs` and writes nothing: a department id, Đội id, workflow id or repo id of the wrong shape (an id over 64 bytes or not a plain id; a repo id that is not exactly 32 lowercase hex), these before any read; more than 4 folders **as sent, before the de-duplication**; a folder over 1024 bytes; a file name of 0 or over 120 bytes after trim, with any control character (newline and tab included) or any character of `steprun::is_format` (the test takes them from that function, as AC80 does). An unknown key never reaches `InvalidArgs`: the request fails to decode and the connection is dropped, nothing is written; the keys `name`, `description`, `grant`, `dirs`, `cwd`, `env`, `command`, `script`, `path`, `ceiling`, `state`, `decider`, `decidedBy` and `createdAt` are each tested at serde level in `host_proto/tests.rs`, and so is the new key of `WfRunStart` (`workflowUse`) with a value of the wrong type; **a well-typed `workflowUse` decodes and round-trips**, so the test fails without the field, and a start with no use encodes no such key. Check: one Rust test per bound and one decode test per key.
- AC118: two kinds, never mixed. An ikeTerm use with no workflow id, with no folder, with a repo id or with a file name; a repo use with no repo id, with no file name, with a workflow id or with **any** folder, is refused with `InvalidArgs` and writes nothing. Saving a repo use needs **no read of any folder** and no repo on disk: it succeeds for a repo id of no repo on this machine. Check: table-driven Rust test over both kinds.
- AC119 (Q19 = b; **PM 2026-12-17: the exact folder, not the main worktree**): approved folders. Each folder of an ikeTerm use is checked with the guards of a Việc's repo (`repoid::path_ok` and the git-repo test of `repoid::main_worktree`, so the two never differ) and **stored as the exact folder typed, in its canonical real path** with the Windows `\\?\` prefix gone, never widened to the repo's main worktree; a path that is relative, holds `..`, is over the cap, holds a control character, is a network path in any spelling (`\\srv\share`, `//srv/share`, `\\?\UNC\...`, on every platform), is missing, is not a folder, or lies outside any git repo is refused with `InvalidArgs` naming the item number only; two spellings of one folder are stored as one folder; a folder and its own subfolder are **both** stored; the list is sorted. The error text holds no path. Check: Rust tests on a temporary repo with a linked folder and a subfolder (a subfolder `R/sub` is stored as `R/sub`, not `R`); **manual** on Windows for the `\\?\` prefix and a mapped drive (V2-9).
- AC120: no secret and no echo. A file name that holds a URL with a user part, a token as a query value or a private-key block is refused with `InvalidArgs` naming the field and never its text, and writes nothing; a canary in a folder, a file name or a repo id is in no error text. Check: Rust test with a canary in each.
- AC121: the links. A department id that names no department is refused with `NotFound`; an Đội id that names no Đội is refused with `NotFound`; an Đội that exists and whose department is not the use's is refused with `InvalidArgs`; an Đội of the department, and none, are accepted; an ikeTerm workflow id that names no workflow is refused with `NotFound`. A lead, a member and the state of any agent are **not read**: a use of a department whose lead is paused saves. The three checks and the write are one transaction (the same shape as V2-3's AC91). Check: Rust tests, and one test with a hook between the pre-check and the write that deletes the Đội: the save is refused and leaves no row.
- AC122: unique. A second use with the same department, the same workflow (or the same repo id and file name, compared exactly after trim) and the same Đội (or none) is refused with `Exists` and writes nothing; the same use saved again passes; two uses of one workflow by one department with different Đội pass; the same workflow in two departments passes. The text echoes nothing. Check: Rust test.
- AC123: caps and one frame. The 65th use is refused with `InvalidArgs` and writes nothing; saving an existing one at the cap passes. With 64 uses of 4 folders of 1024 bytes each, made of characters that JSON escapes to two bytes, `workflow_use.list` encodes below `MAX_FRAME` (about 556 KiB, 18.2); a stored row that breaks a cap once parsed (more than 4 folders, a folder over 1024 bytes) is answered as unreadable and none of its folders is made canonical. Check: Rust tests (the style of AC85).
- AC124: one form, version and replay. A save sorts and de-duplicates the folders; a save equal to the stored use **with the version the client saw** answers the use and writes nothing (no version step, no audit row, no event); the version is compared before "equal"; a save naming another version is refused with `Exists` ("changed; look again") and writes nothing; the second send of an applied change answers `Exists`; each change raises the version by exactly one and a client cannot set it; the same create sent twice answers `Exists` the second time. Equal content (the workflow, the sorted folders, the Đội, the department) is one stored value, the one the V9 contract names. Check: Rust tests.
- AC125: the list shows, and stores nothing. For each ikeTerm use `workflow_use.list` answers whether its workflow exists now (a flag the host makes and never stores, absent when the workflow exists), and for each folder its repo id, computed at that moment. It does **not** answer whether the department or the Đội exists (after Q21 = a they go only by SQL; the use is shown as stored). After the workflow is deleted by `workflow.delete`, the use is answered with its workflow missing and its row, version and times are byte-equal. A row whose folder JSON is broken, **or that breaks a cap once parsed** (more than 4 folders, a folder over 1024 bytes, both kinds or neither, an ikeTerm use with no folder, a repo use with one), is answered in `unreadable` by its id and version, the other rows are answered as usual, the broken row is deleted by its version (a delete reads no JSON), and a change made with its version rewrites it. No column holds a folder's repo id (a repo use's own label is its `repo` column). Check: Rust tests (the style of AC92).
- AC126: delete. `workflow_use.delete` with the version seen removes the use whatever runs it made and whatever the state of its workflow, department or Đội, writes the audit row and the event, and a later save of that id with a version above 0 answers `NotFound`; a second delete answers `NotFound`; a stale version is refused with `Exists`; a run that is going is not touched and its record is unchanged. Check: Rust tests.

**What deleting and moving do (Q21 = a, Q19 independent)**

- AC127: a use blocks the delete of its department and of its Đội. `department.delete` of a department that a use names, and `team.delete` of an Đội that a use names, are refused with `Exists` and the text of 17.3, and write nothing; each passes once no use names it; **a `team.save` that changes an Đội's department while a use names the Đội is refused with `Exists`** and a save that changes nothing about the department passes; the texts name nothing. V2-3's `department.delete` refusal for an Đội comes **first** (its answer is unchanged, and the use guard follows it), and every other V2-3 answer is unchanged. Each guard runs in the pre-check and again in the transaction of the V2-3 command, so a refusal asks no key store. Check: Rust tests over the four commands (this edits AC96's "an Đội is deleted whatever its department", 17.6).
- AC128: a workflow is not guarded. With a use naming ikeTerm workflow W: `workflow.delete` of W, and the removal and the update of an extension that holds W, answer **exactly** as they do for a workflow no use names (the existing tests, unedited, hold the literals); afterwards the use is listed with its workflow missing, and a start naming that use answers `NotFound` with no Task and no run. Check: Rust tests.
- AC129: the contract. Creating, changing and deleting a use change **nothing outside** the use table, the audit table and the event log: every other table dumped by SQL before and after is byte-equal; every definition's version, state and `limitsHash`, every Role, workflow, Đội and department are equal; the content hash of a monitor rule and of a column rule is byte-equal and no rule is void; no `agent_def.*`, `team.*`, `department.*` or `rule.*` event is written. Check: Rust test over a rule, a workflow and four changes of a use.

**A run made from a use**

- AC130: a start from a use records it. `wfrun.start` that names an ikeTerm use, with the use's workflow and a `cwd` inside one of its folders, from an accepted Desktop key, makes a run whose `wf_runs` row holds the use id, the department id and the Đội id (NULL when the use names none), copied from the use in the run's own transaction; `wfrun.get`, `wfrun.list` and the push of the run answer the three fields (absent when none). The run's Task works in the **canonical spelling** of the `cwd` the request gave, and its Grant (when one is given) holds the canonical spelling of the `dirs` it gave. Check: Rust test with the fake runtime (it waits for the run).
- AC131: a start with no use is as before. A run started with no use has the three columns NULL, answers with no new key (byte-equal to the stored literals of the tests of before: `A0_WFRUN_START`, `A0_WFRUN_GET`, `A0_WFRUN_LIST` and `A0_WATCH_STARTED` of `engine_tests.rs`), and every existing start test passes unedited, **except the one full `WorkflowRun` literal of `host_proto/tests.rs` (line 666), which gains three `None` fields** (the one literal of an old answer that is edited; no new capture is made and no A0 step). **Guards and scans of before are edited only because they moved with the code, and none is weakened:** `teams_tests.rs` (the last `store_floor` row is now 36, and the test checks that a `35|35|` row exists), the pins of `switch.rs` (from `wfrun_create_linked` to `wfrun_create_in`, with the match-arm text `(Some(_), None, None)`), the `AUDITED` entry of `store.rs` (`wfrun_create_in`) and the scan lists of `agent_defs_tests.rs` (which gain the three new files). Check: those tests and one new assertion on the columns.
- AC132: refusals come first and write nothing. Each of these is refused with the code and text of 17.3 and leaves **no Task, no run, no audit row and no event**: a use id that names no use (`NotFound`); a repo use; a workflow that is not the use's; a workflow that no longer exists (`NotFound`); a use id that is not the shape of one (`NotFound`, no read); a `cwd` outside every folder of the use, or not absolute, or holding `..` (`Forbidden`); an entry of the Grant's `dirs` outside every folder of the use (`Forbidden`); a use with a folder that is missing now (that folder is not a match); a use row that does not parse or that breaks a cap (refused as outside). **A refused use start also asks the key store nothing** (a counting fake key store: the check comes before the fence and the audit key). Check: table-driven Rust test over a const list of the refusals (the style of the item refusals of V1-5).
- AC133 (Q19 = b; **PM 2026-12-17: the exact folder, and the Grant narrowed too**): what is inside. With a use whose folder is F, a `cwd` that is F, a subfolder of F, and a link inside F that leads to a subfolder of F pass; a sibling that shares F's name as a prefix (`F2`), a link inside F that leads out of F, the parent of F, a `cwd` that does not exist or is not a directory, `..` in the `cwd`, and a linked worktree of F that lies outside F are refused; two use folders and a `cwd` inside only the second pass; **with a use approved on a subfolder `R/sub` of a repo `R`, a `cwd` of `R` and of `R/sub2` is refused and `R/sub` and `R/sub/x` pass**; a stored folder that was renamed, removed or replaced by a link after the save matches nothing (its canonical path is no longer the stored text). **A Grant whose `dirs` hold a folder outside the use's folders is refused with the "not part of this use" text and makes no Task and no run; one whose `dirs` all lie inside passes; a start with no use and the same Grant is unchanged.** The folder is never matched by its repo id: a second repo that copies the `origin` URL of F is refused. Check: Rust tests on a temporary repo (links on Unix; a folder is passed in the form `approved_folder` stored, never a path as typed); **manual** on Windows for junctions, `subst` drives, the case of a drive letter and the `\\?\` form, and on macOS for a case-different spelling of the same folder (refused unless the system gives the stored case) (V2-9). Stated limits (17.9): what the canonical form does not show.
- AC134: a use changes no other refusal and no other setting. For each of: the kill switch, a host not fenced and not allowed, an audit key that cannot be used, a Role that is paused or terminated, a request above a definition's ceiling, a request above the Grant, and a runtime the host lacks, a start that names a use gives **the same code and text** as the same start with no use, and a start that names a use and passes composes the same Grant, ceiling, `RunSettings`, snapshot and process request as the same start with no use (equal but for the three fields and the spelling of `cwd` and of `grant.dirs`: the tests pass canonical ones, so they are equal), and the folder of the use is in no Grant, no fence list, no environment and no argument of a process (the Grant holds only the entries the request gave). Check: table-driven Rust test over both starts, and a scan test that no file of `grant.rs`, `ceiling.rs`, `steprun.rs` or the runtime adapters names the use record.
- AC135: the race. With a hook placed between the start's pre-check and the store's run transaction (a hook inside the transaction cannot run a use write), `workflow_use.delete` and a `workflow_use.save` that changes the folders each run in the window: the start is refused with the stale text (`Exists`), the Task made for it is cancelled and **no run exists**; with nothing changed in the window the start passes. The hook is placed after the root Task is made and before the run's transaction. The transaction compares the use's id and version, never a path. Check: Rust test with a hook (the style of V2-1's AC3).
- AC136: a use with a Việc, and a resume. A start that names a use **and** a Việc is made as V1-5 makes it (the same checks, the same link, the same refusals) and records the three ids; a use that is refused leaves the Việc unlinked; `wfrun.resume` of a run made from a use keeps the same three ids. Check: Rust tests.
- AC137: the ids stay. After the use, the Đội and the department a run names are each deleted (the last two by SQL: V2-4 refuses it by command), the run answers the same three ids and, **for a run that has ended (or on its three columns only), its row is byte-equal** (never asserted on a run still going); a run that is going is not touched by any change of a use. Check: Rust test.

**A repo's own workflow is a label**

- AC138: a repo use starts nothing. A start that names a repo use, from every decider in AC140, is refused and leaves no Task and no run; no `Command`, rule, monitor, column rule, Plan, lead or reaction has a path from a repo use to a start. Check: Rust test over the starts, and the scan of AC139.
- AC139: no host code reads a repo workflow, and no new start path (Gate C). Scan tests: (a) the string `.claude/workflows` appears in no non-test file under `src-tauri/src/host*`; (b) the new modules (the use commands, the use store and the use wire types) contain no call of a start function (`wfrun_start*`, `execution_start`, `launch`, `start_run`, `start_terminal`, the Plan and run engines) and no `refuse_*` function; (c) `Command` gains **only** the three variants of 17.3, none of them a start; (d) the new argument of `wfrun.start` is **decided in one place** (the one `match` of `wfrun_start_in` in `engine.rs`), **routed in `server.rs`** and **refused early in the API approve (`api.rs`)**: the field is read, as a field, in exactly those three non-test places, pinned by count, and the scan's self-test feeds a fourth read (and `wfrun_start_item` reads no use). Check: those scan tests (the style of AC25 and AC100).

**Who decides**

- AC140: only the proven Desktop. The three commands have a line each in the `need` match of `host/roles.rs`, every one `Need::Desktop`, none `Need::Read`, none allowed to a hook (the enumerating test is extended). For each of the three commands **and for `wfrun.start` naming a use**, a decider that is a rule, an extension, the chat bot, an API token, a Plan, a host-internal caller (the engine, a monitor, `reconcile`), a column rule, a paired phone, a channel approval, empty, an agent definition id or `lead:<id>` is refused with `Forbidden` and writes nothing, and a Desktop that says `desktop` but has not proven a key, or whose key is not accepted now, is refused (and a key removed while a start waited makes no Task, AC132's counting key store). `/v1/runs` of the API has no field for a use and a body that sends one fails to decode; **the API approve of a run that carries a use is refused with `Forbidden` and the "only an accepted Desktop may start from a use" text, before the request is read, so the request stays as it was** (the Việc's guard there answers `InvalidArgs` and is unchanged). Check: one table-driven Rust test over the four commands and the deciders (the closed sets are const lists with a loop), and the API cases.
- AC141: the scans of the records. (1) The names of the new record, request and answer types and the new store functions appear only in the files of this feature (`tasks/workflow_uses.rs`, its tests, `store/workflow_uses.rs`, `host_proto/workflow_use.rs`), `server.rs`, `roles.rs`, `tests.rs` and, **for the one use check at a start, `engine.rs`**; `store.rs` names no use type (no re-export); **three bridge functions have one caller file each, pinned by count**: the use check of a start (`engine.rs`), the re-read in the run's transaction (`store.rs`) and the guard of the Q21 deletes (`store/teams.rs`); (2) a SQL statement on the use table appears only in the store file, `store.rs` (the step and its test, and the run insert's three columns) and the tests, **and the use store reads the Đội and the department only through functions of `store/teams.rs`** (V2-3's SQL pin holds); (3) the new modules hold no `_decide(`, `_approve(` or `_reject(` call and no `Decider` as a whole word; the pins on the production counts of `Decider::by(` and `Decider {` stay as they are (the use's start uses an existing one); (4) **no file of the run path names the Đội or the department record types** (`orchestrator.rs`, `steprun.rs`, `grant.rs`, `ceiling.rs`, the adapters; V2-3's AC101 holds): the use's row carries the two ids as text and the engine never reads an Đội or a department. Check: the scan tests, added to the lists of AC34, AC46, AC99 and AC101.

**Events, audit, no text**

- AC142: events. Each change writes one event of `workflow_use.saved` or `workflow_use.deleted` whose data holds the use id, the version, the department id and the `decider` (the fingerprint of the key that proved the connection), and nothing else; a save that writes nothing (AC124) and a refused request write none. With two accepted Desktop keys a change proved with key B holds B's fingerprint. Check: Rust tests, one per kind.
- AC143: audit. Each create, change and delete writes one audit row **in the same transaction** with the kinds of 17.3, the target kind, the decider, the id, the versions and a hash of the id, the version, the kind, the workflow reference (the workflow id, or the repo id and the file name), the department and the Đội, **with no folder in it** (the test dumps the audit table by SQL and finds no folder text); with the audit write made to fail, the use does not change; with the audit key unusable on a host that has a key store, the change **still succeeds** and writes an unchained row (the closing class); a host with no key store writes unchained rows. Check: Rust tests with a fake key store (the style of AC103).
- AC144: no text outside the answers. With a canary in a folder and in a file name, the canary is in no event (the `wfrun.started` event of a run from that use included), no host log line, no audit row (every table dumped by SQL, not a byte scan of `host.db`: the run's Task keeps its `cwd` by design, and that table is the one named exception), and no error text, **with one named exemption**: the existing Grant refusals of a start echo a folder (the `cwd` or a `grant.dirs` entry) in their text, and are left as they are (they are answers an older Desktop reads); such a text goes **only in the answer to the connection that sent that start**, echoes nothing but the `cwd` or `dirs` entry that the same Desktop sent in the same request (in its canonical spelling), and reaches no event, log line, audit row or other connection. The canary is only in the answers of `workflow_use.list|save` and, for the folder, in the Task's `cwd`. Check: Rust test with the log file the test rig writes, **with a passing start and a refused start from a use** (a Grant that refuses the step): the refused one shows the exemption and nothing else.

**Compatibility, wire, scope, platforms**

- AC145: the cap and the wire. `PROTO` is 1; `hello` lists `workflow_uses` after `teams`; `msg.rs` gains one cap and the three `Command` variants with their types; `WfRunStart` gains one optional key (`workflowUse`) and `WorkflowRun` three optional keys (`workflowUse`, `department`, `team`) that are skipped when empty; no variant is added to an enum an older Desktop reads in an answer and no `ErrorCode` is added. Check: `grep -n "pub const PROTO" src-tauri/src/host_proto/msg.rs` prints 1; the caps test at `host/tests.rs` extended; the diff of `host_proto` reviewed for those lines.
- AC146: old Desktop, new host. The answers of `wfrun.start` (without the key), `wfrun.get`, `wfrun.list`, `wfrun.resume`, `task.list`, `task.watch`, `workflow.list`, `workflow.get`, `workflow.delete`, `team.list`, `department.list`, `department.delete`, `team.delete` for an Đội no use names, and `hello` equal stored literals, except the new cap in `hello`; no answer changes and no refusal is new for a start with no use. Check: the existing tests of before, **unedited except the one full `WorkflowRun` literal of `host_proto/tests.rs` (line 666: three `None` fields, AC131), the one literal of an old answer that is edited; the guards and scans that moved with the code (AC131) are not answers**, which already hold those literals (no new capture, no A0 step), and `an_old_desktop_against_a_new_host_keeps_working` extended for the cap.
- AC147: the forwarding. The three forwards are registered in `lib.rs` and in the command-name test of `pty_host.rs` (`VIEC_COMMANDS` from 28 to **31** names); each sends its command to a host that lists `workflow_uses`, answers `host_too_old` (app language) to one that does not with **no frame sent**, and `not_local` for a remote host; `wfrun_start` with a use does the same two refusals; the forward of the API approve refuses, locally and with no frame, a request whose run carries a use; none has a caller in `src/`. Check: `pty_host.rs` tests with the fake host link.
- AC148: new Desktop, old host. `a_new_desktop_against_an_old_host_keeps_working` is extended: a host without `workflow_uses` (one with `teams` and no uses included, which would drop the connection on the new key) makes the three forwards and a start naming a use answer `host_too_old`, no `workflow_use.*` frame and no start frame is heard, and the link stays up. Check: that test.
- AC149: no UI. The change touches no file under `src/`, `e2e/` or `e2e-real/`; `npx tsc --noEmit` is unchanged. Check (EM): `git diff --stat`.
- AC150 (EM, in two parts): **(a) with the host step:** the next FR-H number in `docs/frd/08-host.md` naming each command and the start's new argument, its line in the FRD's list, the no-screen row in `docs/design/manifest.js` and the regenerated `docs/design/flows.js` land in the same commit as the commands. Check: `node scripts/frd.mjs --check` and `node --experimental-strip-types scripts/design.mjs --check` exit 0. **(b) at the end:** `docs/guide/02-kien-truc.md` gets the `workflow_use.*` event kinds and the words "cách dùng quy trình"; the glossary (`docs/v0-1-glossary-spec.md`) gets a row for the use, which has none today, citing the record's name; no competitor name. Check: `node scripts/glossary.check.mjs` exits 0; the competitor grep of `docs/v0-1-glossary-spec.md` AC14 on the changed files returns nothing.
- AC151 (EM): `node scripts/release-steps.check.mjs --self` exits 0 and the script run on the tree holding step 36 passes (no new pair rule: a release holds step 36 only with step 35, which every release already holds). Check: those two commands.
- AC152: the checks pass on macOS, Windows and Linux: `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` and `cargo clippy --manifest-path src-tauri/Cargo.toml --no-default-features --lib --bin iketerm-host -- -D warnings` exit 0, and the neighbour suites pass: `--lib teams`, `--lib agent_defs`, `--lib roles`, `--lib store::tests`, `--lib host_proto`, `--lib audit`, `--lib items`, `--lib workflows`, `--lib engine`, `--lib workflow_uses`, `--lib repoid`, `--lib switch`, `--lib api`, and `pty_host` for the forwarding; and `node scripts/frd.mjs --check` and `node --experimental-strip-types scripts/design.mjs --check` (AC150). **No e2e and no `npm run check` here** (CI).

AC115 to AC152, 38 criteria in all.

**Manual, for the phase QA round (V2-9):** AC115 (a real older host against the new store); AC119 and AC133 on Windows (the `\\?\` form, a mapped drive, junctions, drive-letter case) and AC133 on macOS (case); the audit rows of AC143 with the real Keychain on macOS and the key-store behaviour on Windows and Linux.

### 17.6 What this step changes in sections 1 to 16

- **3.1, V2-4 row:** one pointer to this section (done).
- **3.2, V2-4, "Controls":** "a use of an ikeTerm workflow names approved folder paths, never a repo id as a scope" is read as "the use's folders narrow a start from that use (Q19 = b); a repo id is computed on each list and decides nothing". "The run record's three new fields" are three columns of `wf_runs` (not of `executions`).
- **3.2, V2-4, "Tests it owns":** "a repo workflow's use can never be the target of a start command" is AC138 and AC139; "a run made from a use records the use, department and Đội" is AC130.
- **5.2, the V2-4 heading list (line 340):** (a) is Q20 = a (17.11); **(b), what a repo's own workflow shows beside it in the Agents view, moves to V2-7 and V2-8** (it is a Desktop matter: the host stores a label and nothing else).
- **6.1, the Department row** ("its repos (approved folder paths, the repo id as a label)"): the approved folders are on **the use**, not on the department; the department and the Đội keep only repo-id labels (V2-3). The row is otherwise unchanged.
- **6.2, third bullet** ("The use ... records the repo workflow (an approved repo path and a file name)"): a repo use is **a repo id (a label) and a file name**, with no path: the host never reads the file or the repo, so there is nothing a path would be for. The proposal's line 416 says the same words and is the architect's to align.
- **6.2, fourth bullet** ("The use names the workflow, the Đội and the repos"): the use names the workflow, the department, an optional Đội and the approved folders; **no repo label list**, because the repo id of each folder is computed.
- **15.3 "A delete" and AC96 ("An Đội is deleted whatever its members, its lead or its department"), D39:** an Đội that a use names cannot be deleted or moved to another department (AC127). A department with Đội was already refused; a department with a use is refused too.
- **3.2, V2-4, "Controls", "a use of an ikeTerm workflow names approved folder paths":** each folder is the exact folder the owner typed, in its canonical real path (PM, 2026-12-17), and the narrowing covers the run's `cwd` **and every folder its Grant adds** (AC133).
- **6.2, fourth bullet and the proposal's line 318** ("a worktree is in scope only when the approved main worktree lists it ... and it sits under `~/iketerm/workspaces/<repo>/`"): in V2-4 a linked worktree is in scope only as its own approved folder; the proposal's rule waits for V8.
- **15.8 "Out of scope", the second bullet** ("The workflow use, the department's approved folder paths, who runs a workflow (V2-4)"): built here, with the folders on the use.
- **AC34, AC46, AC99 and AC101 scans** gain the names of the use record (AC141); AC101 stays true for the Đội and the department types.
- **13 / 14 (V2-2):** nothing. The definition read, availability and ceiling apply to a start from a use as to any start (AC134).
- Not changed: the hash join, `narrows`, the audit kinds of V2-1, V2-2 and V2-3, the tombstone, a repo's `.claude/`.

### 17.7 The controls of 3.2 for V2-4, each mapped

| Control (3.2) | Where it lands |
| ------------- | -------------- |
| a use of a repo workflow is a label: neither the host nor a rule nor a lead starts it | AC118, AC138, AC139 |
| a use of an ikeTerm workflow names approved folder paths, never a repo id as a scope | AC119, AC133 |
| who may start a use is a person until V9 | AC140 |
| no repo's `.claude/` is written | AC139 (a), 17.8 |
| the run records the use, department and Đội | AC130, AC131, AC137 |
| events, audit, no text | AC142 to AC144 |
| Gate C: no new start path | AC139 |
| V2-2 enforcement unchanged | AC134 |
| the Tauri forwarding, the cap, the floor | AC115, AC145 to AC148 |

### 17.8 Out of scope

- Any screen, picker or board (V2-7, V2-8); a caller of the new forwards in `src/`; how the Desktop matches Claude Code's run files to a repo use.
- A use that **picks which agent fills a step** (the proposal's slot bindings; Q20 = a), and any change to what a step runs as. The Role of a step, the repo agent binding and `RunSettings.agents` are untouched.
- A rule, trigger, schedule, policy or lead that starts from a use; a use as a standing approval; the hash join and void for a use (V9; the contract is in 17.3).
- The typed assignee that names a use, and what deleting a use does to a Việc that names it (V2-5).
- A worktree per run, a linked worktree counted as part of an approved folder (it is approved only as its own folder), the proposal's worktree rule, and the folders of a remote host (V8).
- Checking the filter again at each step spawn and each `wfrun.resume` (V9; 17.9).
- A state of a use (paused, retired), a name or a description on a use, a stored history of versions (the audit row keeps the hash).
- Reading, listing or checking a repo's `.claude/workflows`, and any write to a repo's `.claude/` (never).
- A guard on `workflow.delete` or on an extension's removal (17.3).
- Phone and Discord paths (postponed by the PM).

### 17.9 Security notes (for `security-reviewer`: flag yes; the architect to confirm)

- **The main decision is Q19 = b (PM, 2026-12-17): what an approved folder does.** It is a **filter** that can only refuse; it adds no right and no folder to any run, fence or Grant, and the same start with no use is as open as it is today. The PM chose it over a label (a) and a folder the use supplies (c). **The security reviewer still confirms that the filter holds** (AC133), and a linked worktree outside the folder is not accepted until V8 (the proposal's rule at line 318 asks for the main worktree's own git data and ikeTerm's worktree folder).
- **The Grant is narrowed too (PM-visible, AC133):** a start from a use is refused when an entry of its Grant's `dirs` lies outside the use's folders, because `grant.dirs` adds allowed roots to a run; the canonical `cwd` and `dirs` the filter checked are the ones the Task keeps, so no spelling it did not see reaches a step. A start with no use is unchanged.
- **V9 debt:** the filter decides the start only. Each step spawn and each `wfrun.resume` open the stored canonical text again, and a folder inside the approved one replaced by a link afterwards is for the fence and the Grant to contain, as for every run today. When a use can open power (V9), the filter runs again at each of them. V2-4 gives the run no folder and no right.
- **The key is checked again** just before the Task is made, for every start by a Desktop (AC140), and the use check comes before the fence and the audit key (AC132), so a refused use start asks no key store.
- **The API approve** of a run that carries a use is refused with `Forbidden` before the request is read (AC140), and the Tauri forward refuses it locally (AC147).
- **The compare must not be fooled by the candidate:** it is made on canonical paths by whole components, never on text, never by a repo id, and never by the candidate folder's own `.git` pointer (AC133 includes the copied `origin` and a link out).
- **A path is the owner's own text** (it holds the home folder's name): it is in no event, audit row (its hash holds no folder), log line or error (AC143, AC144). The one place it is kept besides the use is the Task's `cwd`, which exists already. **One named exemption** (AC144): the existing Grant refusals of a start echo the `cwd` or a `grant.dirs` entry that the same Desktop sent, in the answer to that connection only; they are left as they are so that an older Desktop reads the same answers.
- **No new start path** (Gate C, AC139) and no new decider (AC141): the start's argument is decided in one place (`wfrun_start_in`), behind the proven Desktop's check, routed in `server.rs` and refused early in the API approve, and no rule, lead or policy can send it (AC139 (d)).
- **A repo workflow is never run by the host** (AC138, AC139): an interactive run loads the repo's own hooks outside the fence (proposal, "Repo workflows and departments"), so a host start would run repo code with nobody watching. The host does not even read the file.
- **The audit class is closing for both kinds** (17.3) because nothing opens power in V2-4; the day a standing approval binds a use, a new kind that asks the audit key is made, and these two are never moved.
- **No new secret:** a use holds no key, no token, no environment. The secret check covers the one free-text field.
- **Stated limits:** a file name is compared exactly (two spellings that differ in case or normal form are two uses; a label has no power); the folder compare is as strong as the file system's own canonical form on each platform (a case-insensitive volume is compared in the form the system returns); a use whose workflow is deleted stays listed as missing until the owner deletes it, and a workflow brought back under the same id is the use's workflow again with no word. **What the canonical form does not show** (manual, V2-9): a Linux bind mount and a FUSE mount (`bindfs`, `sshfs`) made inside the folder with no root; on macOS a disk image or an SMB or AFP share mounted under `/Volumes` or inside the folder; Windows `subst` drives; a network share mounted at a local path on macOS or Linux (the network test knows only the Windows spellings); a case-different spelling is refused unless the system gives the stored case (fail closed); a link swapped in after the start.

### 17.10 Defaults the analyst took, not asked

- **D43. A use has no name and no description.** One free-text field only (the file name of a repo use).
- **D44. A use names one department (required) and at most one Đội, which must belong to that department at the save.** Reason: the proposal says the run records "the use, the department and the Đội"; a use for several Đội is several uses. The Đội is a label: the run reads nothing about its members or lead (AC141 (4)); no availability of an agent is checked on a use (AC121).
- **D45. The run is made by the existing `wfrun.start` with one optional argument; no new start command** (Gate C; the check of 3.3 point 5). A second command would repeat the kill switch, the fence, the definition read and the Grant compose, with a way to forget one.
- **D46. The use's argument goes only through the key-proven path** (the way a Việc does), never through the plain `desktop` label, because "who may start a use is a person" asks for the proven key.
- **D47. A new cap `workflow_uses`**, not `teams`: an older host that has `teams` drops the connection on the new key (17.3).
- **D48. The floor is raised to 36.** The rule above `MIGRATIONS` forces it: a start refusal reads the use table (AC115).
- **D49. The three ids are columns of `wf_runs`, not of `executions`**: the use is a fact of the run, and `executions` is the per-step record with V2-2's agent pair.
- **D50. The use is read again in the run's transaction** (AC135), as the definition pins and a column rule's compare are.
- **D51. A use and a Việc may be given in one start** (AC136): the two checks are independent, and V2-5 and V2-8 will need both.
- **D52. A repo use is a repo id (32 hex, a label, as V2-3's) and a file name, with no path and no check that either exists.**
- **D53. Caps:** 64 uses, 4 folders, 1024 bytes a folder, 120 bytes a file name (the cap of a name elsewhere); confirmed by the architect after the frame arithmetic (18.2, AC123), and re-applied when a row is read (a row over a cap is unreadable).
- **D54. The audit class is closing** for both kinds (17.3).
- **D55. The ids stay on a run for ever** (no cascade, no foreign key; AC137), and a use that is deleted leaves the runs it made as they are.
- **D56. Uniqueness is on the department, the workflow and the Đội** (AC122), so two Đội of one department may each use one workflow.

### 17.11 Decided by the PM, 2026-12-17 (the spec gate of V2-4), and the questions as asked

**Everything is decided (Q19 to Q21; no question is open for V2-4).** All three answers are the analyst's recommendations. The code allowed all three options of each question; the criteria above are final for the option chosen, and each question ends with a short note of the options not taken.

| Q | Decision (2026-12-17) | Where it lands | Tests |
| - | --------------------- | -------------- | ----- |
| Q19 = b (as recommended) | The approved folders only **narrow**: a start from the use is refused unless its `cwd` is inside an approved folder; real-path compare, never by repo id, no link out; a worktree outside the approved folder waits for V8. **Follow-up of 2026-12-17:** a folder is the exact folder typed, in its canonical path, never the main worktree; the narrowing covers every folder the run's Grant adds | 17.3 "What an approved folder is" and "does" | AC119, AC132, AC133, AC134, AC143 |
| Q20 = a (as recommended) | No per-step agent bindings: a use is a label and routing and picks the Đội | 17.3 fields, 17.8 | AC121, AC134, AC141 |
| Q21 = a (as recommended) | A department or an Đội that a use names cannot be deleted, and such an Đội cannot be moved to another department | 17.3 "Delete rules" | AC127 |

#### The questions as asked (answered above; kept for the record, as 15.11 keeps its own)

**Q19. Thư mục đã duyệt của một cách dùng quy trình dùng để làm gì?** (Một cách dùng quy trình của ikeTerm có danh sách thư mục bạn duyệt, mỗi thư mục là đường dẫn thật trong một repo git trên máy này. Mã repo không bao giờ dùng để cho quyền.) (a) Chỉ là nhãn: lưu để hiện và để V9 dùng sau; chạy từ cách dùng này vẫn chạy được ở thư mục nào bạn chọn lúc bấm chạy, như hôm nay. (b) Chỉ để thu hẹp: chạy từ cách dùng này bị từ chối nếu thư mục chạy không nằm trong một thư mục đã duyệt (so đường dẫn thật, không theo mã repo, không theo liên kết đi ra ngoài; worktree nằm ngoài thư mục đã duyệt chưa được, chờ V8). Không cấp thêm quyền hay thư mục nào cho lần chạy. **Khuyến nghị (b)**: đúng ý "phạm vi là thư mục bạn đã duyệt", lại không mở thêm quyền nào; (a) để lại một ô "đã duyệt" mà không có gì kiểm tra, điều mà spec đã tránh ở mọi bước trước (một giới hạn lưu mà không ai ép dễ gây hiểu lầm). (c) Cách dùng cấp thư mục: lần chạy tự lấy thư mục của cách dùng làm thư mục làm việc và không nhận thư mục khác; lệnh lưu trở thành một lần mở quyền, cần một loại dòng nhật ký riêng (bị từ chối khi khóa nhật ký không dùng được), và lớn hơn đáng kể. **Bạn chọn (b), đúng khuyến nghị (2026-12-17).** *Không chọn:* (a) sẽ bỏ AC132 (dòng về thư mục) và AC133, giữ AC119, và cần một AC nói trên màn hình rằng thư mục chưa giới hạn gì; (c) sẽ làm lệnh lưu thành một lần mở quyền (đổi nhóm nhật ký ở AC143) và buộc kiến trúc sư cùng người rà soát bảo mật duyệt lại từ đầu.

**Q20. Một cách dùng có chọn agent nào đứng ở bước nào của quy trình không?** (Đề xuất kiến trúc có "gắn agent vào từng bước"; hôm nay việc gắn Role vào agent của repo nằm ở Desktop.) (a) Không: cách dùng chỉ gắn nhãn và chọn Đội cho lần chạy; mỗi bước vẫn chạy bằng Role của chính nó, như quy trình ghi. **Khuyến nghị (a)**: đúng "gắn nhãn và điều hướng" của mục 6.2; đổi người chạy một bước làm đổi nội dung quy trình đã duyệt và phải qua trần quyền của V2-2 một lần nữa, là phần việc cho V9. (b) Có, chỉ lưu: cách dùng giữ bảng "bước -> agent của Đội" nhưng không bước nào dùng nó; bạn nhập dữ liệu sớm (như bạn đã chọn ở Q2 cho sáu trường chưa dùng), nhưng phải có nhóm "Chưa dùng" trên màn hình, và dữ liệu đó có nguy cơ trông như một cài đặt. (c) Có, và ép: mỗi bước chạy bằng agent đã gắn; lớn (đổi Role của bước, đổi ảnh chụp và mã băm, kiểm trần cho từng agent gắn thêm), không hợp một bước nhỏ. **Bạn chọn (a), đúng khuyến nghị (2026-12-17).** *Không chọn:* (b) sẽ thêm một trường dữ liệu và một AC kiểu AC34 rằng không mã nào đọc nó; (c) sẽ thành một bước riêng sau V2-4.

**Q21. Xóa phòng ban hoặc Đội đang có cách dùng quy trình trỏ tới thì sao?** (Hôm nay xóa Đội luôn được; xóa phòng ban bị từ chối khi còn Đội. V2-3 để lại câu này cho bước này.) (a) Từ chối cả hai (và từ chối chuyển Đội sang phòng ban khác) cho đến khi bạn xóa cách dùng trước. **Khuyến nghị (a)**: một thư mục đã duyệt không bị mất vì một cú xóa ở chỗ khác, và đúng cách phòng ban đã từ chối khi còn Đội. (b) Cho xóa; cách dùng vẫn nằm đó, hiện "phòng ban (hoặc Đội) đã mất", chạy từ nó vẫn được vì lần chạy chỉ ghi nhãn: nhanh, nhưng một cách dùng treo lơ lửng giữ thư mục đã duyệt dưới một phòng ban không còn. (c) Xóa theo: xóa phòng ban hay Đội thì xóa luôn các cách dùng của nó; gọn, nhưng một lần xóa âm thầm bỏ đi các thư mục bạn đã duyệt. **Bạn chọn (a), đúng khuyến nghị (2026-12-17).** *Không chọn:* (b) sẽ đổi AC127 thành "việc xóa luôn được" (AC96 của V2-3 giữ nguyên) và danh sách cách dùng sẽ hiện "đã mất" như AC125 làm cho quy trình; (c) sẽ cần một AC xóa theo trong cùng một giao dịch, kèm một dòng nhật ký cho mỗi cách dùng bị xóa.

**Left to the architect: settled in section 18.** The wire name of the new argument is `workflowUse` (18.1 decision 2); a start that names a use and no Việc goes through the existing key-proven path, with no new function (decision 3); the folder-compare functions are `approved_folder` and `folder_holds` in `host/repoid.rs` (decisions 6 and 11); an extension install is not guarded against dropping a used workflow (decision 13); the frame is about 556 KiB (18.2).

## 18. Design of V2-4 (architect, 2026-12-17, IKE-340)

**Read for this section** (working tree after V2-3; nothing was run):
- `host/store.rs:147-151` (`wf_workflows`), `:470-498` (step 35, floor 35), `:616-648` (`NewRun`, `RUN_SELECT`, `run_row`), `:1516-1560` (`wfrun_create`, `wfrun_create_linked`), `:1938-1941` (`wf_workflow_get`);
- `host/store/teams.rs:54-75` (`TeamWrite`), `:233-299` (`team_check_in`, `department_check_in`), `:302-455` (delete checks and deletes);
- `host/tasks/engine.rs:191-389` (`wfrun_start`, `wfrun_start_by|with`, `wfrun_start_item`, `wfrun_start_in`), `:1381-1406` (`announce_run`);
- `host/server.rs:526-533` (the two `wfrun.start` arms), `:353` (caps), `:729-752` (the six V2-3 arms); `host/roles.rs:145-150`;
- `host/repoid.rs:22-94` (`repo_id`, `main_worktree`, `is_network`, `canonical_local`, `path_ok`, `repo_key`, `path_key`, `strip_verbatim`); `host/grant.rs:57-73` (`within`); `host/tasks/items.rs:161-168` (`repo`);
- `host_proto/workflow.rs:413-498` (`WorkflowRun`, `WfRunStart`); `host_proto/team.rs` (V2-3 A1);
- `host/tasks/api.rs:187-203` (`RunAsk`, `deny_unknown_fields`), `:481-486` (the approve refuses a Việc); `host/audit.rs:33`, `:264-266`, `:1351`;
- `host/tasks/agent_defs_tests.rs:1186-1268`, `:1474-1614` (`host_files`, `has_word`, `has_field`, `record_words`, `TEAM_FILES`, `sql_on_records`, `team_scan_findings` and its self-test); `host/tasks/switch.rs:1017` (the pin of `wfrun_start_item`: `host/server.rs` 1); `host/tasks/items_tests.rs:219` (`NOT_DESKTOP`, 19 deciders), `:1132`;
- `pty_host.rs:551` (the api approve refuses a run with a Việc), `:600-630` (`viec_ready`), `:883-902` (the `wfrun_start` forward).

Names below are proposals; the shapes, places and orders are the design.

### 18.1 Decisions

1. **Names.** Cap `CAP_WORKFLOW_USES = "workflow_uses"`. Commands `workflow_use.list`, `workflow_use.save`, `workflow_use.delete`; Rust `Command::{WorkflowUseList(Empty), WorkflowUseSave(WorkflowUseSave), WorkflowUseDelete(RecordDelete)}` (`RecordDelete` of `host_proto/team.rs`, reused). Event and audit kinds `workflow_use.saved`, `workflow_use.deleted`; target kind `workflow_use`. `VIEC_COMMANDS` 28 to 31.
2. **The argument of `wfrun.start` is `workflowUse`** (Rust `workflow_use: Option<String>`, `#[serde(default, skip_serializing_if = "Option::is_none")]` as `item` has: a start with no use encodes no key, so an older host never sees one). The three run fields are `workflowUse`, `department`, `team` on `WorkflowRun`, each `Option<String>` skipped when `None`.
3. **The use start reuses the key-proven path; no new function.** `server.rs:526` routes `Command::WfRunStart(a) if a.item.is_some() || a.workflow_use.is_some()` to `item_off` and `wfrun_start_item`. `wfrun_start_item` checks the Việc id only when it is there (`if let Some(i) = &a.item { id_ok(i) }`) and **reads no use** (S3): a start with neither reaches `wfrun_start_in`, whose one `match` answers `InvalidArgs` "a start that links names a Việc or a use" (so `items_tests.rs:1132` holds unedited). Reason: a new function would add a `Decider::by(` (pinned, AC141 (3)) and a second entry that could miss a check. The pin `switch.rs:1017` (`wfrun_start_item`: `server.rs` 1) is unchanged.
4. **The use is refused for every caller but the proven Desktop, in `wfrun_start_in` only, by ONE read of `a.workflow_use`** (S3). The Việc `match` (`engine.rs:227-233`) becomes one `match (a.item.as_deref(), a.workflow_use.as_deref(), link.as_ref())`: the Việc arms as today; `(None, None, Some(_))` is `InvalidArgs` "a start that links names a Việc or a use"; `(_, Some(u), Some(StartLink::Desktop(d)))` runs the use check (decision 5); `(_, Some(_), _)` with any other link or none is `Forbidden` "only an accepted Desktop may start from a use". `engine.rs` reads the field nowhere else. So a rule, a monitor, a column rule, an extension (`wfrun_start_with`), a Plan, a reaction (`reactions.rs:551`), a sub-task (`subtask.rs:265`, deserialised), the phone, the chat and a channel approval all meet the one refusal. The API approve also refuses a run that carries a use **before the request is read** (`api.rs:484`, beside the Việc's guard, which answers `InvalidArgs`), with **`Forbidden`** and the 17.3 text "chỉ Desktop đã được chấp nhận mới chạy được từ một cách dùng quy trình" / "only an accepted Desktop may start from a use" (C4), so a refused approve leaves the request as it was; `/v1/runs` cannot carry one at all (`RunAsk` is `deny_unknown_fields`, `api.rs:197`).
5. **The use check, its order, and the signer.** The use check runs **before** `refuse_unattended` and before `audit_signer` (`engine.rs:234-240`), so a refused use start asks no key store and writes nothing. In order (17.3):
   1. raw shape, no read: the use id is `wu-` and 12 lowercase hex, else `NotFound`; `cwd` passes `repoid::path_ok` and has no `..` component, else `Forbidden` (outside);
   2. `store.use_start_read(id)`: one lock of `conn`, released at once. No row is `NotFound`; a row that does not parse **or breaks a cap when parsed** (more than 4 folders, a folder over 1024 bytes, both kinds or neither; S7) has no folder (so step 6 refuses), and `canonicalize` is never looped over more than 4 entries;
   3. a repo use is `Forbidden` (the repo text);
   4. `a.workflow` is not the use's workflow: `Forbidden` (the "not part of this use" text);
   5. the workflow is gone (`wf_workflow_get`): `NotFound`;
   6. the folder filter (decision 6), outside every lock: no folder holds `cwd`: `Forbidden`;
   7. **every entry of `a.grant.dirs`** (when a Grant is given) must also be held by a folder of the use, through the same `folder_holds` (S1): one that is not is `Forbidden` with the same "not part of this use" text. Q19 is "narrow": a Grant may not widen a run made from a use beyond its approved folders. A start with no use is unchanged.
   The answer is `UsePin { id, version, cwd, dirs }`: the canonical `cwd` and the canonical `grant.dirs` the filter returned. Then every check of a start with no use runs, unchanged and in its place (the fence and kill switch, the signer, the definition read, the Grant compose), on a request whose `cwd` and `grant.dirs` are replaced by `UsePin`'s (decision 7).
   8. **The key again** (S4): `engine.rs:288-293` re-checks `item_check(d, false)` only for a Việc. For every `StartLink::Desktop`, a use without a Việc included, `item_check(d, false)` runs again just before `create_by`, so a key removed while the start waited makes nothing.
6. **The folder filter: `repoid::folder_holds(folder: &str, cwd: &str) -> Option<String>`** (new, `host/repoid.rs`, beside `canonical_local`, which already refuses every network form). It returns the canonical `cwd` (verbatim prefix stripped) only when all hold:
   - `path_ok(folder)` and `path_ok(cwd)`, and `cwd` has no `..` component (no read otherwise);
   - `canonical_local(folder)` exists **and**, stripped of `\\?\`, equals the stored text exactly: a folder renamed, removed, or replaced by a link since the save matches nothing;
   - `canonical_local(cwd)` exists and is a directory;
   - the canonical `cwd` `Path::starts_with` the canonical folder: whole components (`/a/b` is not in `/a/bc`), on the two canonical `PathBuf`s, so the Windows `\\?\` and drive forms are the same on both sides.
   **No lowercasing** (unlike `path_key`): on a case-sensitive volume a lowercase compare could match another folder. A case-different spelling passes only when the file system's canonical form gives the stored case, else it is refused (fail closed; the filter only narrows). Not reused: `grant::within` falls back to a text compare when a path is missing (`grant.rs:70-71`), which AC133 forbids.
   **What it stops:** a link inside the folder that leads out (resolved), a junction (resolved by the Windows canonical form; manual), a `cwd` in another spelling (both sides canonical), a sibling prefix (components), a missing `cwd` or folder (no canonical form), a network path in any spelling (`canonical_local`), a linked worktree outside the folder (its canonical path is its own), the repo root or another subfolder when only a subfolder is approved (components), a repo id (never read), a repo use (step 3).
   **What it cannot stop (stated limits, S10):** anything the canonical form does not show: a Linux bind mount, and a FUSE mount (`bindfs`, `sshfs`) made inside the folder **with no root**; on macOS a disk image or an SMB or AFP share mounted under `/Volumes` or inside the folder, with no root; Windows `subst` drives (manual). `is_network` sees only the Windows spellings (`\\srv\share`, `\\?\UNC\`, `//srv/share`); a network share mounted at a local path on macOS or Linux is a local path to it. And a component of the canonical `cwd` replaced by a link **after** the start (decision 7). What it covers: links and junctions, other spellings, sibling prefixes, missing paths, the Windows network spellings, linked worktrees, repo ids.
7. **The run works in the checked canonical path (TOCTOU).** For a start from a use, the root Task's `cwd` is `UsePin.cwd` and its Grant's `dirs` are `UsePin.dirs`, the canonical texts the filter checked, not the request's spellings. So no spelling the filter did not see reaches the Task, the snapshot or a step. This changes 17.3 and AC130 ("the cwd the request gave") to "the canonical spelling of that cwd" (18.10 a). The filter decides the start only: the steps of a run spawn later (the `execution.start` request has its own `cwd`, `tasks.rs:774`), and `wfrun.resume` goes on from the stored texts; a folder inside the approved one that is replaced by a link afterwards is the fence's and the Grant's to contain, as for every run today. **V9 debt (S9):** when a use can open power, `folder_holds` runs again at each step spawn and at each resume. The use gives no folder and no right.
8. **The re-read in the run's transaction compares the pin, never a path.** `wfrun_create_linked` becomes a wrapper of a new `wfrun_create_in(n, link, defs, used: Option<(&str, u32)>, s)` (every existing caller and every `NewRun` literal stays unedited, AC131). Inside the transaction, after `switch::refuse_in` and the pins (`pins_in`), in the same transaction (a failure rolls it back either way): `workflow_uses::use_held_in(&tx, id, version)` reads the row; a missing row, another version or a repo use is `Err(USE_CHANGED)`; else it returns `(department, team)`, which the INSERT writes with the use id into the three new columns. No file system read happens under `conn` or the start lock. The engine maps `USE_CHANGED` as it maps `DEF_CHANGED` (`engine.rs:369`): the root is cancelled and the start answers `Exists` "cách dùng quy trình đã đổi; hãy xem lại" (the stale text of 17.3). The AC135 hook is the existing `column_rules.after_root` (`engine.rs:309`): after the root, before the transaction.
9. **Lock order.** The use writes take `conn` only, once, never `lib`. The Q21 guards run inside the V2-3 delete and save transactions, on the same `conn`. `workflow.delete` and `ext_apply` take `lib` then `conn`, as today, and read no use. Nobody takes `lib` while holding `conn`: no cycle.
10. **The floor is raised to 36** (D48).
11. **An approved folder is the exact folder typed (PM 2026-12-17).** `repoid::approved_folder(path: &str) -> Option<String>` (new, `host/repoid.rs`): `path_ok(path)` and no `..` component (no read otherwise); `canonical_local(path)` exists (no network form) and is a directory; `main_worktree(path).is_some()` (inside a git repo, by the same hardened read as a Việc's repo; its result is **not** stored); the answer is the canonical path with `\\?\` stripped. Approving `/r/sub` stores `/r/sub`: a run in `/r` is refused, one in `/r/sub` or below passes. A linked worktree of the repo is approved only as its own folder (until V8).
    **Two spellings** canonicalise to one text and are de-duplicated. **A folder and its own subfolder are both kept** (only exact equals are de-duplicated): the subfolder adds nothing to the filter while the parent is there, but removing the parent later keeps the narrower approval the owner also gave, and the stored list is what the owner approved, never rewritten by the host.
12. **Uniqueness without NULLs.** SQLite holds NULLs distinct in a UNIQUE index, so the use table keeps `''` for "none" in `team`, `workflow`, `repo` and `file_name`, all `NOT NULL`, and the UNIQUE index covers the five key columns. The store maps `''` to `None` on the wire.
13. **An extension update that drops or replaces a used workflow is not guarded** (17.3, Q21 leaves workflows alone). The use shows the workflow missing; a workflow brought back under the same id is the use's workflow again, with no word. The use only narrows a start the person makes anyway, so this opens nothing (18.12).
14. **A path in a start refusal (S2): the smaller fix, the exemption.** The existing start refusals of `grant.rs` echo the folder (`grant.rs:109` "the folder {cwd} is not there", `:124` "the folder {cwd} is outside the grant…"), passed on by `engine.rs:326-329`. They are **not** changed (old answers stay; changing them would edit the answers an older Desktop reads, and tests of before match on them). AC144 exempts them under one condition, which the design keeps: such a text goes **only in the answer to the connection that sent that start**, and echoes nothing but the `cwd` (or a `grant.dirs` entry) that the same Desktop sent in the same request, in its canonical spelling; it reaches no event, log line, audit row or other connection. The canary test of AC144 gains a **refused** start from a use (a Grant that refuses the step) and asserts exactly that.
15. **The V9 contract binds the content, not only the id (S5).** The content a standing approval would bind for a use is the workflow id **and the start read's content hash** (`read.hash`, `engine.rs:260-272`, the same value a column rule and a monitor rule bind), the sorted canonical folders, the Đội and the department. Nothing is built in V2-4 (no approval names a use); the contract is stated so V9 does not bind a bare workflow id.

### 18.2 Data: store step 36 (AC115)

```
// 36: the workflow use of a department (IKE-340, docs/v2-agent-definitions-spec.md 18.2). A use names its department, an Đội or '' , and either an
// ikeTerm workflow with its approved folders (a sorted JSON array of the canonical folders typed) or a repo id and a file name (labels). '' is "none" in
// the four optional columns so the UNIQUE index holds. A run made from a use keeps the use, the department and the Đội as text: no foreign key.
// It RAISES the floor to 36 (D48): a start refusal reads the table (rule above MIGRATIONS).
"CREATE TABLE workflow_uses (
    id TEXT PRIMARY KEY,
    version INTEGER NOT NULL,
    department TEXT NOT NULL,
    team TEXT NOT NULL,
    workflow TEXT NOT NULL,
    folders TEXT NOT NULL,
    repo TEXT NOT NULL,
    file_name TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
 );
 CREATE UNIQUE INDEX workflow_uses_one ON workflow_uses (department, workflow, repo, file_name, team);
 ALTER TABLE wf_runs ADD COLUMN use_id TEXT;
 ALTER TABLE wf_runs ADD COLUMN department_id TEXT;
 ALTER TABLE wf_runs ADD COLUMN team_id TEXT;
 INSERT INTO store_floor VALUES (36, 36);"
```

- **Kind:** `workflow != ''` is an ikeTerm use; `repo != ''` a repo use. A row with both, or neither, or a `folders` that does not parse, **or that breaks a cap once parsed** (more than 4 folders, a folder over 1024 bytes, an ikeTerm use with no folder, a repo use with one; S7), is unreadable (listed by id and version, never fails the list; `uses_read` and `use_start_read` apply the same caps, so no list longer than 4 is ever canonicalised).
- **No index on `team`** (C10): at most 64 rows; the Q21 guard scans the table.
- **Ids:** `new_id("wu")`, 48 random bits, no retry (as V2-3).
- **Caps confirmed:** 64 uses, 4 folders, 1024 bytes a folder (raw and canonical), file name 1 to 120 bytes after trim. **Frame (AC123):** 64 × 4 × 1024 bytes escaped to two bytes is 512 KiB; each folder's `repoId` (32 hex) and keys about 45 bytes, 11.5 KiB; ids, department, Đội, workflow, file name, times and the flag about 500 bytes a use, 32 KiB. About 556 KiB, below `MAX_FRAME` (1 MiB).
- **`wf_runs`:** `RUN_SELECT` gains the three columns at the end; `run_row` reads them into the three `WorkflowRun` fields. A run with no use has NULL in all three and encodes no key (AC131).
- **Store module** `host/store/workflow_uses.rs` (new), declared `pub(in crate::host) mod workflow_uses;` with **no** re-export in `store.rs` (as V2-3). Results `UseWrite::{Written(row), Unchanged(row), Deleted { department }, NotFound, Stale, Taken, Full, NoDepartment, NoTeam, TeamElsewhere, NoWorkflow}`.
  - `use_check(req, folders)`, one lock, no write; `use_save(req, folders, s, n)`, one transaction that runs `check_in` again, writes the row and the audit row; `use_delete_check(id, version)` and `use_delete(id, version, s, n)` (reads the `department` text column only, so an unreadable row is deleted);
  - `uses_read()`: one lock; each row parsed on its own, with the caps; the distinct workflow ids read once each (for `workflowGone`);
  - `use_start_read(id)` (decision 5) and `use_held_in(tx, id, version)` (decision 8);
  - `uses_naming(c, UsedBy::Department(id) | UsedBy::Team(id)) -> Result<bool, String>` for the Q21 guards (18.5); the enum is `UsedBy`, not `Named`, which `store/teams.rs:49` already declares (C7).
  `check_in(c, req, folders)`, in this order: the links (the department exists: `NoDepartment`; the Đội exists: `NoTeam`; the Đội is of that department: `TeamElsewhere`; the ikeTerm workflow exists in `wf_workflows`: `NoWorkflow`); unique (another id with the same five key values: `Taken`); for a create, the count (`Full`); for a change, the row and its version (`NotFound`, `Stale`); then "equal to the stored content" (`Unchanged`). The version is compared before "equal" (AC124). The department and Đội reads are **functions of `store/teams.rs`** (`department_exists_in(c, id)`, `team_department_in(c, id) -> Option<Option<String>>`), because V2-3 pins SQL on its two tables to that file.

### 18.3 Wire (`host_proto/workflow_use.rs`, new; AC117, AC118, AC145)

- **Request** `WorkflowUseSave`, `#[serde(rename_all = "camelCase", deny_unknown_fields)]`: `#[serde(default)] id: String`, `version: u32`, `department: String`, and with `#[serde(default)]`: `team: Option<String>`, `workflow: Option<String>`, `folders: Vec<String>`, `repo_id: Option<String>`, `file_name: Option<String>`.
- **Answers:**
  - `WorkflowUse { id, version, department, team?, workflow?, folders: Vec<UseFolder>, repoId?, fileName?, createdAt, updatedAt, workflowGone }`; the flag is a `bool`, skipped when `false`, made by the host and never stored. **No `departmentGone` or `teamGone`** (C10): after Q21 = a a named department or Đội can go only by SQL, and then the use is shown as it is stored;
  - `UseFolder { path, repoId? }`, the repo id computed at the list (`repoid::repo_id`, outside the store lock, as `items.rs:176-179` does);
  - `WorkflowUsesOk { uses, unreadable: Vec<RecordRef> }` (skipped when empty), `WorkflowUseOk { workflowUse }`; a delete answers `Empty`.
- **Pure rules in the module** (no host call, as `team.rs`): the caps as `pub const`; `normalized()` (the file name trimmed; the folders kept as sent, for item numbers); `shape() -> Result<(), UseShape>` with `UseField`: the id and version pair; the department, the Đội and the workflow id each `plain`-shaped, at most 64 bytes; the repo id 32 lowercase hex; more than 4 folders **as sent**; a folder over 1024 bytes; the file name empty or over 120 bytes or with a control character; the two kinds never mixed (AC118: an ikeTerm use has a workflow, at least one folder, no repo id, no file name; a repo use has a repo id and a file name, no workflow and no folder).
- `WfRunStart` gains `workflow_use` and `WorkflowRun` its three fields in **A2**, with their readers. Reason (C3, corrected): `WorkflowRun` has no `Default`, so its two full literals must gain the fields in the same step: `run_row` (`store.rs:637`) and the test literal `host_proto/tests.rs:666` (the one literal of an old answer that is edited, by three `None` lines). `WfRunStart` has `Default` and every literal of it uses `..Default::default()` (`column_rules.rs:105`, `engine.rs:83`, `:549`), so those need no edit.
- **Rules:** `CAP_WORKFLOW_USES` is listed in `hello` after `CAP_TEAMS` (`server.rs:353`); `roles.rs` puts the three commands in the `Need::Desktop` arm beside `:145-150`; `server.rs` gets three `item_off` arms like `:729-752`; `PROTO` stays 1; no `ErrorCode`.

### 18.4 Commands (`host/tasks/workflow_uses.rs`, new; AC116 to AC126)

**`workflow_use_save(&self, a: &WorkflowUseSave, by: &ItemDecider) -> Result<WorkflowUse, ErrorBody>`.** In order:
1. `item_check(by, false)`.
2. `normalized()`, then `shape()`: every refusal before any read. The file name also refuses every character of `steprun::is_format` (the host function, so the test takes the set from it, AC117).
3. `holds_secret` on the file name, naming the field, never the text.
4. The folders, **outside every lock**, item by item as sent: `repoid::approved_folder(f)` (18.1 decision 11: the guards of a Việc's repo, the exact folder stored); a refusal is the item-number text of 17.3; a canonical form over 1024 bytes is refused the same way. Then sorted, and exact duplicates removed (a subfolder of another folder is kept).
5. Pre-check `store.use_check(&req, &folders)`: a refusal or `Unchanged` answers here, **with no signer and no event**.
6. `#[cfg(test)]` hook `workflow_uses.after_check` (AC121: it deletes the Đội).
7. `stop_signer()`, only now; `NewRow` kind `workflow_use.saved`, target `workflow_use`, `outcome` = `sha256_hex` of `{id, version, kind, workflow, department, team}` in key order (`kind` is `iketerm` or `repo`; `workflow` is the workflow id, or for a repo use the repo id and the file name). **No folder in the hash** (S6): a guessable home path would be confirmable from the audit table. The V9 contract (18.1 decision 15) is a different value, computed when V9 binds it.
8. `store.use_save(..)`; the same mapping as step 5: `NotFound`, `NoDepartment`, `NoTeam`, `NoWorkflow` are `NotFound`; `TeamElsewhere` and `Full` are `InvalidArgs`; `Taken` and `Stale` are `Exists`; each with its 17.3 text.
9. `audit_flush(&s)`, then the event `workflow_use.saved` `{use, version, department, decider}`.

**`workflow_use_delete`:** `item_check`; the id shape (`wu-` and 12 hex, else `NotFound`, no read); `use_delete_check` (no signer on `NotFound` or `Stale`); `stop_signer`; `use_delete`; the event `workflow_use.deleted` `{use, version, department, decider}`. No other check: a use is always deletable (AC126).

**`workflow_use_list`:** `item_check`; `uses_read()`; then, outside the lock, the repo id of each folder. No event.

**`use_start_check(&self, id, a) -> Result<UsePin, ErrorBody>`** (decision 5): the one function `engine.rs` calls.

### 18.5 What changes in V2-3 (AC127)

- `TeamWrite` gains `UseNamed`; `tasks/teams.rs` maps it to `Exists` "còn cách dùng quy trình trỏ tới mục này; hãy xóa chúng trước".
- **`department_delete_check` and `department_delete`:** after the V2-3 `DepartmentBusy` (kept first, so V2-3's answer is unchanged), `uses_naming(c, Department(id))` is `UseNamed`.
- **`team_delete_check` and `team_delete`:** after `delete_due`, `uses_naming(c, Team(id))` is `UseNamed`.
- **`team_check_in`:** after the version compare and before "equal", a change whose `department` differs from the stored one is `UseNamed` when `uses_naming(c, Team(req.id))`.
- Each guard is in the pre-check **and** in the transaction, so a refusal asks no key store and the transaction is the authority; same `conn`, no new lock.

### 18.6 Events, audit, no text (AC142 to AC144)

- **Audit:** the two kinds join `DECISION_KINDS` (`audit.rs:33`) and `stop_class` (`:266`); the kinds test (`:1351`) is extended. Closing for ever: a later step that lets a use open power gets a new kind (17.3).
- **Events:** exactly `{use, version, department, decider}`. No workflow id, folder, repo id, file name or Đội.
- **A start from a use** writes the same `wfrun.started` event as any start (`announce_run` holds ids and states only, `engine.rs:1383`); the use's ids are on the run, not in the event. The push to watchers carries the Task, whose `cwd` is the named exception of AC144.
- **Canary (AC144):** in a folder (the repo path itself), a file name and a repo id; found only in the `workflow_use.list|save` answers and the Task's `cwd`.

### 18.7 Scans (AC139, AC141)

All in `agent_defs_tests.rs` beside the V2-3 scans (they use `host_files`, `has_word`, `has_field`), except AC139 (a), which needs all of `src-tauri/src/host*` without tests and goes in the test module of `switch.rs` (`prod_sources`).
1. **Names** (AC141 (1)), `use_words()` built like `record_words()` (a dot in each word, so the test file does not name them): `WorkflowUse`, `WorkflowUseSave`, `WorkflowUsesOk`, `WorkflowUseOk`, `UseFolder`, `UseShape`, `UseField`, `UseWrite`, `UseRow`, `UsePin`, `use_check`, `use_save`, `use_delete`, `use_delete_check`, `uses_read`, `use_start_read`, `workflow_use_list`, `workflow_use_save`, `workflow_use_delete`. Allowed: `USE_FILES` = `tasks/workflow_uses.rs`, `tasks/workflow_uses_tests.rs`, `store/workflow_uses.rs`, `server.rs`, `roles.rs`, `tests.rs`, `tasks/engine.rs`.
2. **Three bridge functions, each pinned to one caller file by count** (the `calls` style): `use_start_check(` in `tasks/engine.rs`; `use_held_in(` in `store.rs`; `uses_naming(` in `store/teams.rs`. They are not in `use_words()`, so `store.rs` and `store/teams.rs` name no use type.
3. **SQL** (AC141 (2)): `sql_on_records` is made `sql_on(text, tables)`; `workflow_uses` only in `store/workflow_uses.rs`, `store.rs` (the step and its test) and `tasks/workflow_uses_tests.rs`. Case-insensitive and white-space-tolerant as V2-3's; its self-test gains a line break, a quoted name, `INSERT OR REPLACE` and `CREATE INDEX … ON` for the new table, and a `workflow_uses_one` that must not match.
   **The V2-3 scan, two edits (C1):** the new files reuse `RecordDelete` and `RecordRef`, which are in `record_words()` (`agent_defs_tests.rs:1478-1487`), so `TEAM_FILES` (`:1490`, `[&str; 6]` becomes 9) gains `tasks/workflow_uses.rs`, `tasks/workflow_uses_tests.rs` and `store/workflow_uses.rs`; and the inline SQL allow-list of `team_scan_findings` (`:1521`) gains `tasks/workflow_uses_tests.rs`, whose AC137 test deletes `teams` and `departments` rows by SQL. The engine names neither word.
4. **No decision in the new code** (AC141 (3)): `tasks/workflow_uses.rs` and `store/workflow_uses.rs` hold no `_decide(`, `_approve(`, `_reject(`, `ItemDecider::raw(`, `from_proven_key(`, and no `Decider` as a whole word; the three server arms the same (as V2-3's arm test). The production counts of `Decider::by(` and `Decider {` stay as they are (decision 3).
5. **The run path** (AC134, AC141 (4)): `orchestrator.rs`, `steprun.rs`, `grant.rs`, `ceiling.rs`, `plan.rs` and `runtime/` name no `use_words()` and no V2-3 `record_words()`; `tasks/engine.rs` names no V2-3 word (V2-3's AC101 is unchanged).
6. **AC139:**
   - (a) in the test module of `switch.rs` (`prod_sources`, all of `src-tauri/src/host*`, tests cut): `.claude/workflows` in no production text; `.join("workflows")` in none; and the string `"workflows"` **pinned by file and count** (S8; today `runtime/claude/sandbox.rs` 1, `SCOPE_NAMES` `:95`; `tasks/api.rs`, `tasks/phone.rs` and `tasks/workflows.rs` hold it as JSON keys and are counted as they are at A2), so a new read of a repo's workflow folder by another spelling fails until reviewed;
   - (b) the two new files hold none of `wfrun_start`, `execution_start`, `launch(`, `start_run`, `start_terminal`, `refuse_` (the AC100 test gains them). The scan is a `contains`, so a doc comment naming `wfrun_start_in` or `refuse_` trips it too (C9; an A2 rule);
   - (c) the command table of `host_proto/tests.rs:23` grows by exactly three, none of whose names holds `start` or `run`;
   - (d) in `agent_defs_tests.rs` beside `has_field` (C2), over `host_files()` with every `*tests.rs` file skipped and each file cut at its `#[cfg(test)]` module: `.workflow_use` read as a field in `server.rs` 1 (the route), `tasks/api.rs` 1 (the approve guard), `tasks/engine.rs` 1 (the one `match`, S3), and nowhere else. Its self-test feeds a fourth read.
7. **The lists of V2-1 and V2-3:** `tasks/workflow_uses_tests.rs` makes departments with an available lead and Đội, so it joins `TEAM_FILES` and the V2-1 name and SQL lists (`agent_defs_tests.rs:1241`, `:1254`, `:1257`) where it names `agent_def_*` or reads `agent_defs` by SQL.
8. **Each scan asserts it found the files it scans**, and each has a self-test that feeds a fake offending line of every kind (the V2-3 style, `:1566-1599`).

### 18.8 Tauri forwarding (B; AC147, AC148)

- `pty_host.rs`: three methods `workflow_use_list|save|delete`, each `self.viec(CAP_WORKFLOW_USES, Command::…)`; a `viec_ready` branch for the cap: "host này chưa có cách dùng quy trình; dừng các terminal rồi mở lại ikeTerm để chạy host mới" / "this host has no workflow uses yet; stop the terminals and open ikeTerm again to run a new host"; three `#[tauri::command(async)] host_workflow_use_*`.
- **The `wfrun_start` forward** (`:883`): when `a.workflow_use` is set, `self.viec_ready(CAP_WORKFLOW_USES)` first (`not_local`, then `host_too_old`, no frame).
- **The api approve forward** (`:551`): a run that carries a use is refused locally, as one with a Việc: `ApiRequestApprove.run` is a `WfRunStart`, and an older host with `teams` would drop the link on the new key. Its text, beside `request_no_viec()` (C4): "một yêu cầu không mang cách dùng quy trình; hãy chạy từ cách dùng ở Desktop" / "a request does not carry a workflow use; start from the use at the Desktop".
- `lib.rs`: the three registered. Tests: `VIEC_COMMANDS` 28 to 31; the `sent(...)` style with the cap, without (no frame), remote; `a_new_desktop_against_an_old_host_keeps_working` extended with a host that has `teams` and not `workflow_uses`. No caller in `src/`.

### 18.9 Task split (serial: one rust-engineer on the crate, one cargo at a time; no `src/`, no `e2e/`)

| Step | Files | Note |
| ---- | ----- | ---- |
| A1 wire and pure | `host_proto/workflow_use.rs` (new: types, caps, `normalized`, `shape`, unit tests), `host_proto/mod.rs`, `host_proto/msg.rs` (the cap **constant** only), `host_proto/tests.rs` (the AC117 decodes of the 14 keys; the frame of AC123 on the types); `host/repoid.rs` (`approved_folder` and `folder_holds` with their tests on temporary repos with links and a subfolder, AC119's and AC133's core) | No `Command` variant, no `WfRunStart` or `WorkflowRun` field (exhaustive matches and full literals, 18.3), no store step |
| A2 store, commands, start, scans, FR-H16 | Code (rust-engineer): `host_proto/msg.rs` (three variants); `host_proto/workflow.rs` (`workflow_use` on `WfRunStart`, three fields on `WorkflowRun`); `host_proto/tests.rs` (the full literal `:666` gains three `None` lines, the one literal of an old answer edited; the guards and scans that moved with the code are listed in AC131; the command table of `:23` grows by three; the `workflowUse` decode, round-trip and "no key when absent" tests); `host/roles.rs`; `host/store.rs` (step 36, `mod workflow_uses`, `RUN_SELECT`, `run_row`, `wfrun_create_in`); `host/store/workflow_uses.rs` (new); `host/store/teams.rs` (18.5, `UseNamed`, and the two read functions of 18.2); `host/audit.rs`; `host/tasks/workflow_uses.rs` and `workflow_uses_tests.rs` (new); `host/tasks/teams.rs` (`UseNamed`); `host/tasks/engine.rs` (decisions 4, 5, 7, 8, 14: the one `match`, the use check with the `grant.dirs` rule, the key re-check, `USE_CHANGED`); `host/tasks/api.rs` (the approve guard, `Forbidden`); `host/tasks.rs` (`mod workflow_uses`, the hook field); `host/server.rs` (route, three arms, cap); `host/tests.rs` (caps `:1794`, old-Desktop caps `:2780`, the AC140 wire cases, the AC117 unknown key over the socket with a read deadline, the AC144 canary with a refused start); `tasks/agent_defs_tests.rs` (18.7: the use scans, `TEAM_FILES` 6 to 9 and the SQL allow-list at `:1521`, AC139 (d)); `tasks/switch.rs` test module (AC139 (a) with the `"workflows"` pin). Docs (the EM, same commit, C12): in `docs/frd/08-host.md`, a list line after FR-H15's, "- Cách dùng quy trình của phòng ban: ba lệnh `workflow_use.*`, đối số `workflowUse` của `wfrun.start`, bước kho 36 (FR-H16)."; and a section **before `## Giới hạn` (`:546`)**, "### FR-H16. Cách dùng quy trình của phòng ban (V2-4, IKE-340)", naming in backticks `workflow_use.list`, `workflow_use.save`, `workflow_use.delete`, `wfrun.start` and `workflowUse`, with a "Giới hạn" line for 18.1 decisions 6, 7 and 11. It names **no Tauri command**: `frd.mjs:158` reads a backticked name with three or more underscores as a Rust test, and `host_workflow_use_list` and its siblings exist only after B; they are left out of the FRD (the forwarding is told in words, "ba lệnh chuyển tiếp của Desktop"). The `NO_UI` row of `docs/design/manifest.js` after FR-H15's: `["frd/08-host", "FR-H16", "the workflow use of a department (commands workflow_use.*, the workflowUse argument of wfrun.start, store step 36) lives on the host with no screen of its own: V2-4 has no Desktop caller; the screens come with V2-7"]`; `docs/design/flows.js` by `node --experimental-strip-types scripts/design.mjs --flows`. **Rules for the engineer:** no doc comment in the two new files names `wfrun_start`, `refuse_` or another banned word of AC139 (b) (the scan is a `contains`, C9); the test rules below | The step, the commands, the start and FR-H16 land together (`frd.mjs:137-143`, `design.mjs:178-185`) |
| B forwarding | `pty_host.rs`, `lib.rs` | after A2 |
| E (EM) | AC150 (b): `docs/guide/02-kien-truc.md` (the two kinds, "cách dùng quy trình"), a glossary row in `docs/v0-1-glossary-spec.md`; `node scripts/frd.mjs --check`; `node --experimental-strip-types scripts/design.mjs --check`; AC149 `git diff --stat`; AC151; HANDOFF | after B |

**Checks:** A1: `--lib host_proto`, `--lib repoid`. A2: the suites of AC152 plus `--lib workflow_uses`, `--lib switch`, `--lib api`; both clippy commands; `frd.mjs --check` and `design.mjs --check`. B: `pty_host`. **Not run here:** e2e, `npm run check`, a real older host, Windows and macOS file-system cases (V2-9).

**Test rules for the engineer** (from V2-2 and V2-3): a test that counts what a run made waits for it (`waiting`, `agent_runs_tests.rs:211`), never counts at once; a literal of a run or an Execution masks `fenced` (platform-dependent); every socket read in a test has a deadline; each closed set is a const list with a loop (the AC140 deciders are `NOT_DESKTOP` plus the phone, an unproven `desktop`, a removed key, an agent id and `lead:<id>`; AC118 both kinds; AC132 each refusal); each scan has a self-test. **Paths (C6):** each expected path is `canonicalize` then `strip_verbatim` (the pattern of `repoid.rs:567-568`); `folder_holds` is fed the output of `approved_folder`, never a temp path as typed (macOS `/var` is `/private/var`); only the link cases of AC119 and AC133 are `#[cfg(unix)]`, every other case runs on Windows too.

### 18.10 Where this section changes the spec (for the analyst)

- a. **17.3 "What an approved folder does" and AC130**: "the run works in the `cwd` the request gave" becomes "in the canonical spelling of that `cwd`, as the filter checked it" (decision 7). **AC134**: "equal but for the three fields" adds "and the spelling of `cwd`" (the tests pass a canonical `cwd`, so they are equal).
- b. **AC139 (d)**: "read in one non-test place" becomes "decided in one place (`wfrun_start_in`), routed in `server.rs` and refused early in the API approve (`api.rs`)", pinned by count (18.7 6).
- c. **AC141 (1)**: the allowed files are 18.7 1; the three bridge functions of 18.7 2 have one caller file each; `store.rs` names no use type (no re-export). **AC141 (2)**: the use store reads the Đội and the department through `store/teams.rs` functions (V2-3's SQL pin holds).
- d. **AC125** "the table holds no repo id column": the repo use's label is the column `repo`; no column holds a folder's repo id.
- e. **17.3 "Texts of a refusal"**: add "a use id that names no use" `NotFound` "không có cách dùng quy trình này" / "there is no such use"; a start whose use changed between the check and the run (AC135) answers `Exists` with the stale text.
- f. **AC127**: V2-3's `DepartmentBusy` comes before the use guard.
- g. **AC119 and 17.3 "What an approved folder is" (PM 2026-12-17, edited in place):** the folder is stored as the exact folder typed, in its canonical real path, never the main worktree; a folder and its own subfolder are both kept (decision 11).
- h. **AC133 / 17.9 "Stated limits"** (S10): add what the canonical form does not show: a Linux bind mount, a FUSE mount (`bindfs`, `sshfs`) made with no root, a macOS disk image or share mounted under `/Volumes` or inside the folder, Windows `subst`; `is_network` knows only the Windows spellings; a case-different spelling refused when the system does not give the stored case (fail closed); a link swapped in after the start (decision 7).
- i. **AC140**: `/v1/runs` already refuses an unknown key (`RunAsk`, `api.rs:197`); the API approve refuses a run with a use before the request is read, with `Forbidden` and the 17.3 text (C4; the Việc's guard there is `InvalidArgs` and stays).
- j. **AC123**: the caps and the frame confirmed (18.2).
- k. **17.11 "Left to the architect"**: all settled by 18.1 decisions 2, 3, 6, 13 and 18.2.
- l. **17.3 "How a run is made from a use", the order**: the raw shape of the use id (`NotFound`) and of `cwd` (`Forbidden`, outside) come first, before the use is read (18.1 decision 5); the rest of the order is kept.
- m. **17.3 "What an approved folder does", the third story of 17.4 and AC133** (S1, **for the PM**): a start from a use is refused unless its `cwd` **and every folder its Grant adds** (`grant.dirs`) lie in one of the use's folders. AC133 gains: "a Grant whose `dirs` hold a folder outside the use's folders is refused with the 'not part of this use' text and makes nothing; one whose `dirs` lie inside passes". A start with no use is unchanged.
- n. **AC144** (S2): "no error text" gains the exemption of 18.1 decision 14: the existing Grant refusals of a start answer to the connection that sent it the canonical `cwd` or `grant.dirs` entry it sent, and nothing else; the check adds a refused start from a use.
- o. **17.3 "The contract for V9"** (S5): the use binds the workflow **by the start read's content hash**, as column and monitor rules do, not by the id alone (18.1 decision 15).
- p. **17.3 "Events and audit" and AC143** (S6): "the hash of the whole stored content" becomes "the hash of the id, the version, the kind, the workflow reference, the department and the Đội": no folder in the audit row's hash.
- q. **AC125** (C10): "whether its department and its Đội exist now" is dropped from the list answer (after Q21 = a they go only by SQL); "whether its workflow exists now" stays. **AC125 and AC123**: a row that breaks a cap once parsed is unreadable (S7).
- r. **AC117 and its check** (C5): the decode tests also assert that a well-typed `workflowUse` decodes and round-trips, so the test fails without the field.
- s. **AC131** (C3): "the tests of before, unedited" holds except the full `WorkflowRun` literal of `host_proto/tests.rs:666`, which gains three `None` lines; the stored literal AC131 names is `A0_WFRUN_START` and its siblings (`engine_tests.rs:2509-2514`). No A0 step.
- t. **AC137** (C8): "its row is byte-equal" is checked on a run that has ended (or on the three columns only), never on a run still going.
- u. **17.9, a V9 note** (S9): the filter decides the start only; each step spawn and each `wfrun.resume` reopen the stored canonical text later; V9 runs `folder_holds` again at each of them.

### 18.11 Security (flag: yes; `security-reviewer` before the merge)

1. The folder filter (18.1 decision 6) and its limits; the canonical `cwd` and `grant.dirs` in the Task (decisions 5 step 7, 7); the key re-checked before the root (decision 5 step 8); the Grant texts that echo the sender's own path (decision 14).
2. One refusal of a use for every caller but the proven Desktop, in `wfrun_start_in`, plus the API approve guard and the Tauri guards (decisions 3, 4; 18.8).
3. The use check before the fence and the signer; the pin re-read in the run's transaction, no path read under a lock (decisions 5, 8).
4. A repo use starts nothing; `.claude/workflows` read nowhere (AC138, AC139).
5. No text in events, audit rows, logs or errors (18.6); `holds_secret` on the file name.
6. The Q21 guards in the V2-3 transactions (18.5).
7. Both kinds closing for ever; the floor raised, one way.

### 18.12 Risks and not verified

**Risks:**
1. A use whose only folder is a subfolder refuses runs at the repo root; an owner who wants the whole repo approves the root (decision 11, the PM's choice).
2. The filter decides the start only; the steps run later in a path whose parts may change (decision 7). The fence and the Grant contain a run, as today; V9 checks again at each spawn and resume (S9).
3. Bind and FUSE mounts, disk images, `subst`, junctions and case are platform behaviour this design cannot prove in a unit test (manual, V2-9).
7. An owner who sends a Grant with `dirs` outside the use's folders now gets a refusal where a start with no use would pass (S1, the narrowing the PM chose in Q19).
4. A workflow deleted and brought back under the same id is the use's workflow again (decision 13).
5. A list computes up to 256 repo ids (64 uses × 4 folders), each a few file reads, outside the lock.
6. Two reads of `.workflow_use` besides the decision (route and API guard), pinned by count.

**Not verified:** whether `std::fs::canonicalize` returns the stored case on macOS (APFS, case-insensitive) and the drive-letter case on Windows; whether any host log line holds a Task's `cwd` (AC144 finds out); the server's answer to an unknown key (as V2-3); that a Plan placement is the only path that puts a step in a `grant.dirs` folder (S1 is applied whatever the path).

### 18.13 Tests by criterion

Files under `src-tauri/src/`; "uses_tests" is `host/tasks/workflow_uses_tests.rs`. Names are proposals; each fails without the change.

| AC | Test | File |
| -- | ---- | ---- |
| AC115 | `step_36_adds_the_use_table_and_three_null_run_columns_raises_the_floor_and_keeps_every_row_of_a_store_of_35_steps`; `a_host_of_35_steps_refuses_a_store_with_the_uses_and_this_host_opens_it` | `host/store.rs` |
| AC116 | `a_create_gets_a_host_made_id_and_version_1_and_a_wrong_pair_of_id_and_version_writes_nothing` | uses_tests |
| AC117 | `each_bound_of_a_use_is_refused_before_any_read_and_writes_nothing` (raw counts, id shapes, folder length, file name with each `is_format` character); `an_unknown_key_of_a_use_request_or_a_wrong_typed_workflow_use_fails_to_decode_and_a_well_typed_one_round_trips` (14 keys; C5); `a_start_with_no_use_encodes_no_workflow_use_key` | uses_tests; `host_proto/tests.rs` |
| AC118 | `the_two_kinds_are_never_mixed_and_a_repo_use_reads_no_folder` (one const list of both kinds) | uses_tests |
| AC119 | `a_folder_is_stored_as_the_exact_canonical_folder_typed_and_every_unapprovable_folder_is_refused_by_item` (a subfolder stays a subfolder; two spellings are one; a folder and its subfolder are both kept; outside any repo, missing, a file, `..`, relative, network refused); `approved_folder_keeps_the_folder_typed_and_refuses_what_a_viecs_repo_refuses` | uses_tests; `host/repoid.rs` |
| AC120 | `a_secret_in_the_file_name_is_refused_by_field_and_a_canary_in_any_field_is_in_no_error` | uses_tests |
| AC121 | `the_department_the_team_and_the_workflow_must_exist_and_belong_and_a_team_deleted_in_the_window_refuses_the_save` (the hook) | uses_tests |
| AC122 | `a_second_use_of_one_department_workflow_and_team_is_taken_and_a_different_team_or_department_passes` | uses_tests |
| AC123 | `the_65th_use_is_refused_and_the_worst_case_list_fits_one_frame` | uses_tests |
| AC124 | `an_equal_save_with_the_version_seen_writes_nothing_and_asks_no_key_store_and_another_version_is_exists` (a counting fake key store) | uses_tests |
| AC125 | `the_list_shows_a_gone_workflow_and_each_folders_repo_id_and_a_broken_or_over_cap_row_is_unreadable_deleted_and_rewritten` | uses_tests |
| AC126 | `a_use_is_deleted_whatever_its_runs_and_links_and_a_second_or_stale_delete_writes_nothing` | uses_tests |
| AC127 | `a_department_or_team_a_use_names_is_not_deleted_or_moved_and_v2_3_answers_otherwise_are_unchanged` | uses_tests |
| AC128 | `a_used_workflow_is_deleted_or_dropped_by_an_extension_as_before_and_the_use_then_answers_not_found` | uses_tests |
| AC129 | `use_writes_change_nothing_outside_their_table_the_audit_and_the_log` | uses_tests |
| AC130 | `a_start_from_a_use_keeps_the_use_department_and_team_on_the_run_and_the_task_works_in_the_canonical_cwd` (waits for the run) | uses_tests |
| AC131 | the start tests of before, unedited, with the stored literals `A0_WFRUN_START`, `A0_WFRUN_GET`, `A0_WFRUN_LIST`, `A0_WATCH_STARTED` (`engine_tests.rs:2509-2514`); `a_start_with_no_use_leaves_the_three_columns_null` | `host/tasks/engine_tests.rs`; uses_tests |
| AC132 | `every_refusal_of_a_use_start_comes_first_and_leaves_no_task_run_row_or_event` (const list) | uses_tests |
| AC133 | `the_folder_filter_takes_the_folder_a_subfolder_and_an_inner_link_and_refuses_every_way_out` (F2, link out, parent, missing, linked worktree, renamed folder, copied `origin`, `..`, a network spelling); `an_approved_subfolder_refuses_the_repo_root_and_a_sibling_and_takes_itself_and_below` (approved `R/sub`: `R` and `R/sub2` refused, `R/sub` and `R/sub/x` pass); `a_use_start_whose_grant_dirs_leave_the_use_folders_is_refused_and_makes_nothing` (S1; inside passes) | `host/repoid.rs`; uses_tests |
| AC134 | `a_use_start_meets_every_refusal_of_a_start_without_one_and_composes_the_same_request` | uses_tests |
| AC135 | `a_use_deleted_or_changed_after_the_check_cancels_the_root_and_leaves_no_run` (the `after_root` hook) | uses_tests |
| AC136 | `a_start_with_a_use_and_a_viec_links_as_v1_5_and_a_refused_use_leaves_the_viec_unlinked_and_a_resume_keeps_the_ids` | uses_tests |
| AC137 | `the_ids_stay_on_a_run_after_the_use_team_and_department_are_gone` (the run ended first, C8) | uses_tests |
| AC138 | `a_repo_use_is_refused_from_every_decider_and_makes_nothing` | uses_tests |
| AC139 | `no_host_code_reads_a_repo_workflow_by_any_spelling` (a, with the `"workflows"` pin); the AC100 test extended (b); the command table of `host_proto/tests.rs:23` (c); `the_use_field_is_read_in_three_pinned_production_places` and its self-test (d) | `host/tasks/switch.rs`; `host/tasks/agent_defs_tests.rs`; `host_proto/tests.rs` |
| AC140 | `only_the_proven_desktop_saves_lists_deletes_or_starts_from_a_use` (four commands × deciders); the API cases | uses_tests; `host/tasks/api.rs` |
| AC141 | `the_use_records_are_named_read_and_written_only_by_their_own_files_and_hold_no_decision_call`; `the_use_scan_catches_a_fake_offending_line_of_each_kind` | `host/tasks/agent_defs_tests.rs` |
| AC142 | `each_use_change_writes_one_event_of_ids_only_and_a_change_with_key_b_holds_b` | uses_tests |
| AC143 | `each_use_write_has_its_audit_row_in_its_transaction_and_an_unusable_key_still_writes_unchained`; the kinds test extended | uses_tests; `host/audit.rs:1351` |
| AC144 | `a_canary_in_a_folder_and_a_file_name_is_only_in_the_use_answers_the_tasks_cwd_and_the_senders_own_refusal` (a passing start and a refused one, S2) | `host/tests.rs` |
| AC145 | the caps test (`:1794`) and `every_command_has_the_wire_shape_of_the_spec_and_comes_back_equal` extended | `host/tests.rs`; `host_proto/tests.rs` |
| AC146 | the tests of before, unedited; the old-Desktop caps (`:2780`) extended | `host/tests.rs` |
| AC147 | `VIEC_COMMANDS` 31; `the_use_forwards_and_a_use_start_send_one_frame_to_a_host_with_uses_and_none_to_one_without_or_remote`; the api approve forward refuses a run with a use | `pty_host.rs` |
| AC148 | `a_new_desktop_against_an_old_host_keeps_working` extended (a host with `teams` and no `workflow_uses`) | `pty_host.rs` |
| AC149 | EM: `git diff --stat` | — |
| AC150 | EM: (a) with A2, `frd.mjs --check` and `design.mjs --check`; (b) `glossary.check.mjs` and the competitor grep | — |
| AC151 | EM: `release-steps.check.mjs --self` and on the tree | — |
| AC152 | the suites and clippy of 18.9 | — |

### 18.14 Revision after the design reviews (2026-12-17)

Security S1 to S10 and code C1 to C12 checked in the code. All hold: `grant.rs:103-124` adds `grant.dirs` to the allowed roots and echoes `{cwd}` at `:109` and `:124`; `WorkflowRun` has no `Default` and its full literals are `store.rs:637` and `host_proto/tests.rs:666`; `WfRunStart` literals use `..Default::default()` (my 18.3 reason was wrong, C3); `store/teams.rs:49` is `struct Named`; `record_words()` holds `RecordDelete` and `RecordRef`; `api.rs:484` answers `InvalidArgs`; `frd.mjs:158` reads a backticked name of three or more underscores as a Rust test; `sandbox.rs:95` holds `"workflows"`. C11 is the EM's (PLAN.md).

What changed:
- S1: every `grant.dirs` entry passes `folder_holds` for a start from a use; the canonical dirs go into the Task (18.1 decision 5 step 7, decision 7; 18.10 m).
- S2: the Grant texts stay; AC144 exempts the sender's own path in its own answer; the canary test adds a refused start (decision 14; 18.10 n).
- S3: `wfrun_start_item` reads no use; one `match` in `wfrun_start_in` (decisions 3, 4).
- S4: the key re-checked before the root for every Desktop start (decision 5 step 8).
- S5: the V9 contract binds the start read's hash (decision 15). S6: no folder in the audit hash (18.4 step 7). S7: caps re-applied on parse (18.2, decision 5). S8: the `"workflows"` pin (18.7 6 a). S9: V9 debt (decision 7). S10: the limits restated (decision 6).
- C1: `TEAM_FILES` and the SQL allow-list (18.7 3). C2: AC139 (d) in `agent_defs_tests.rs`, tests cut (18.7 6 d). C3: the one edited literal, `host_proto/tests.rs` in A2, the A0 literals named (18.3, 18.9, AC131 row). C4: `Forbidden` and both texts (decision 4, 18.8). C5, C6, C8: tests (18.13, 18.9 rules). C7: `UsedBy`. C9: an A2 rule. C10: no `team` index, no `departmentGone`/`teamGone` (18.2, 18.3; 18.10 q). C12: FR-H16 before `## Giới hạn`, no Tauri names in the FRD, the exact strings (18.9).

## 19. Step V2-5 in full: the typed assignee of a Việc

**Status: decided Q22 to Q25 (PM, 2026-12-18, section 19.11), ready for design.** Written 2026-12-18 by the analyst for IKE-344 and made final the same day for the answers (all four as recommended). **Nothing is open for V2-5.** Sections 1 to 18 are not edited, except one pointer in the V2-5 row of 3.1; 19.6 lists every sentence of them that this step changes. Criteria are numbered AC153 to AC186 (34).

### 19.1 Goal

A Việc can name, as its assignee, an **agent**, an **Đội** or a **use of a workflow** (V2-4), beside the person's name it can hold today. The host checks that the target exists, stores it in new columns of the Việc, keeps the old text in step so that an older Desktop still reads something true, and answers it back with the state the target has now. **Assigning starts nothing, in any status, and gives the target no right.** The plan's words (`docs/product-goal-v3-plan.md:42`) are "assignee = person, agent, team or workflow"; goal 3.0 section 5.4 lists "Human, Individual Agent, Agent Team, Orchestrator, Workflow" and the proposal (`docs/v3-architecture-proposal.md:425`) says a department is not itself an assignee. After this step V2-7 has one place to write a typed assignee and V2-8 one place to read it. There is **no Desktop screen** and no file under `src/` changes. Why now: V2-7 and V2-8 hang on it, and the two records it points at (Đội, use) exist since V2-3 and V2-4.

### 19.2 Today (read in this session; nothing was compiled or run)

- **The assignee is one text.** `work_items.assignee TEXT` (`host/store.rs:320`, step 28). `ItemCreate.assignee` and `ItemEdit.assignee` are `Option<String>` (`host_proto/item.rs:99`, `:126`); both structs are `deny_unknown_fields` (`:80`, `:108`). The host trims it, refuses a control character and a length over `ASSIGNEE_MAX` = **80 characters** (`host/tasks/items.rs:74`, `:276`, `:357`); `clear: ["assignee"]` empties it and is refused when the same request sets it (`:321`, `:324`). It has no meaning to the host.
- **Who can write it today: the proven Desktop only.** `item.create` and `item.edit` are `Need::Desktop` (`host/roles.rs:122-125`) and call `item_check(by, false)`: `phone` is false, so a paired phone, a rule, an extension, a plan, the chat, an API token and the engine are refused (`tasks/items.rs:220-235`). `item.edit` takes the start lock and checks the decider again once it is held (`:384`, `:397-401`). No other path creates or edits a Việc: a crate-wide search for `.item_create(` and `.item_edit(` finds, outside test files, only the `server.rs:630-636` arms, the Desktop forwards (`pty_host.rs:651`, `:660`, `:2143`, `:2155`) and the store's own functions. The phone page reads seven fields of a Việc and no assignee (`phone_web.rs:1893-1937`); the API approve and `/v1` have no Việc edit.
- **An edit is a plain write.** `Store::item_edit` (`store/items.rs:299-335`) applies the fields given in one transaction; **there is no compare on `rev` or on a version**: a later edit wins. It writes an audit row for a change of the repo only (`:321-329`); V1-2 says an edit of the assignee "is not a decision and writes no row" (`docs/v1-2-audit-spec.md:36`, `:44`, `:113`). The event is `item.edited` with `fields`, the **names** of the fields changed (`tasks/items.rs:389-391`), never a value.
- **What reads the assignee on the host: nothing that decides.** In non-test code the word appears in `tasks/items.rs`, `store/items.rs`, `host_proto/item.rs`, the step 28 SQL and `monitor_parse.rs:128` (a tracker's own assignee, read as a ticket's author, unrelated). `column_rules.rs`, `monitors.rs`, `engine.rs`, `orchestrator.rs`, `plan.rs`, `reactions.rs`, the phone and the API do not name it. `column_trigger` receives a whole `WorkItem` (`tasks/column_rules.rs:323`), so the field is within reach of the start path even though nothing reads it. `ItemGate` (the start check's view of a Việc) holds a status and a repo flag only (`store/items.rs:79-82`).
- **The old answer is pinned.** `host/tests.rs:3155` (3072 when written) asserts the exact keys of `item.get` and `item.list` rows as an older Desktop reads them, `assignee` among them; `WorkItem` rides inside the board card and the detail (`host_proto/item.rs:192-272`).
- **The Desktop's readers and writers (not changed here).** `src/lib/viec.ts:34` (the `assignee: string | null` type), `:177`, `:190`, `:290`, `:306` (`createArgs`), `:328-338` (`editArgs`: the text is sent **only when it differs from the stored one**, and an emptied one goes in `clear`), `src/components/viec/ViecDialogs.tsx:73-113`, `:237` (a text box), `src/components/viec/ViecDetail.tsx:376` (shown as text, "—" when none). `TasksView.tsx:487`, `:550`, `linear.ts`, `tickets.ts` and `monitor.ts` read a **tracker's** assignee, not a Việc's. The ticket import sends none (`viecImport.ts`, V1-4 AC23).
- **The targets.** An agent is a Role id with a record in `agent_defs` (`store/agent_defs.rs:199`, `agent_def_get`); its name is the Role's (one line, at most `NAME_MAX` characters, `host/workflow.rs:55`). An Đội is `tm-<12 hex>` with a name of 1 to 120 bytes and no control character (`store/teams.rs`, V2-3). A use is `wu-<12 hex>` with **no name** (D43): an ikeTerm use points at a workflow (name: one line, `workflow.rs:105`), a repo use holds a repo id and a file name (V2-4). A department is never an assignee (6.1).
- **What V2-3 and V2-4 left to this step.** 15.6 moved "deleting an Đội that a Việc's assignee names" here; 17.8 moved "what deleting a use does to a Việc that names it"; 16.8 (S8) and 16.12 risk 6 hand over the re-created Role under a reused id and "check availability themselves before anything acts through an Đội". The guards to extend: `uses_naming` and `UsedBy` (`store/workflow_uses.rs:60-64`, `:225`) run inside V2-3's `team.delete` and `department.delete`; `workflow_use.delete` has no guard (AC126).
- **The cap list and the forwards.** `hello` lists `CAP_TEAMS, CAP_WORKFLOW_USES` last (`host/server.rs:353-354`); `viec_ready(cap)` answers `host_too_old` with a text per cap (`pty_host.rs:613-649`); `VIEC_COMMANDS` holds 31 names. `MIGRATIONS` ends at step **36** (`store.rs:520`); **the next free step is 37.**

**Not checked.** The ticket IKE-344 itself; `store/item_view.rs` and `tasks/item_view.rs` beyond a search for the word (the board's card assembly, where the read of the target will sit); `host/tasks/phone_ops.rs` and the chat bot beyond a search for `ItemCreate` and `ItemEdit` (none found); the body of `column_rules.rs` start (whether the prompt template reads any field of the Việc); the Desktop's e2e mocks; how many Việc a real store holds. Windows and Linux were not run (nothing here is platform-specific).

### 19.3 What changes (behaviour, in the form "what", never "how")

**A person is not a kind.** No record of a person exists in ikeTerm: a paired phone is a device, a Desktop key is a fingerprint (V0-4 section 7). A "person" assignee is **today's text, unchanged**. So the typed value has three kinds only: `agent`, `team` (an Đội) and `use`. A Việc has **no assignee**, **a name** (the old text, no typed value) or **one typed target** (with the text the host derived). One assignee at most: the Việc has one old text field, V2-8's Giao preselects one, and "several" is a list nobody reads yet.

**What is stored.** Two nullable text columns on `work_items` (a kind word and an id), no foreign key (a record is named by text, as V2-1, V2-3 and V2-4 do). The old `assignee` column keeps being written, for an older Desktop (3.2).

**How a client sets it.** `item.create` and `item.edit` gain **one optional key** (proposal: `assigneeTarget`, an object with `kind` and `id`; the architect may rename it, as in 12.12 point 5). The checks, in order: the decider (`item_check`, unchanged); the **raw shape** of the kind and the id (the id is a plain id of at most 64 bytes, checked before any read); then the target (below). **A request that sets the typed key and the old text `assignee` together is refused** (the host writes the text, so two writers would disagree), and so is one that sets the typed key and clears `assignee` in the same request (the rule `:324` already has for the text). `clear: ["assignee"]` alone empties **both** the text and the typed value. A client never sends a name for a typed target, a version, a time or a decider.

**What the host checks of the target, when the assignee is new in the write (Q23 = a).** An assignee is **new in a write** when the Việc does not hold that exact kind and id now. A write that keeps the same target does not check it again (the rule of V2-3's AC114: a later pause of a kept target never blocks an edit).
- **Agent:** the id names a record of `agent_defs` whose stored state is **`available` now**. A Role with no record and an unknown id are `NotFound` ("a Role with no record cannot be given a Việc", line 9 of this file). Draft, configured, paused, terminated, a state word the host does not know and a record whose bound content does not parse are `InvalidArgs` with the "not available" text, exactly the reading of V2-2's start read and of V2-3's AC86.
- **Đội:** the Đội exists. Nothing about its lead or its members is read: they were available when saved (V2-3) and the list of V2-3 shows their state now; a pause afterwards is never a reason to refuse an assignment (16.12 risk 6: V2-5 acts through no Đội, so it needs no more; V2-8 checks before it acts).
- **Use:** the use exists and is readable. An **ikeTerm use needs its workflow to exist now**; a use whose workflow is gone is refused. A **repo use** is accepted: it is a label, and the host never reads the repo (V2-4).
- **A department** has no kind: a request that names one does not decode (the kind is a closed word list), and nothing is written.
The check and the write are **one transaction**: a target that is paused, terminated, deleted or whose workflow is removed between the pre-check and the write leaves no change (the style of AC91).

**What the text is.** On every write of a typed target the host writes the old text as **the target's name at that moment, cut to the first 80 characters**: an agent's Role name; an Đội's name; for a use, the workflow's name (an ikeTerm use) or the file name (a repo use). The text is **trimmed, cut, then trimmed again**, so it equals its own trim: the Desktop compares the trimmed form value to the stored text (`viec.ts:328-333`), and a text with an outer space would make an older Desktop send the text again on every edit, which Q25 reads as a text write. These names are one line already: no control character and no character of `steprun::is_format` (`host/workflow.rs:27`, used for the Role name at `:55` and the workflow name at `:105`; an Đội name by V2-3 and a file name by V2-4, which refuse the same set), so the text passes the Việc's own line rule and the write never fails for its length. **The text is not kept in step with a rename** (Q22 = a): `team.save`, a Role rename or a workflow rename change nothing in `work_items` (V2-3's AC94 and V2-4's AC129 say those commands change nothing outside their own tables, and stay true). The typed id answers the target as it is now; the owner may **send the same target again** to refresh the text, which is not checked again (above). **When the name cannot be read** (an ikeTerm use whose workflow is gone; a terminated agent whose Role was deleted and whose record stays as a tombstone), sending the same target again **succeeds and keeps the stored text as it is**; a different target is checked as new and needs its name. A name that is empty once trimmed or holds a control character, a Role row that does not parse and an Đội row that does not parse are names that cannot be read too; a new target with one is refused with its kind's text (an agent "not available", an Đội "no such Đội", a use "cannot be used"; 20.1 decision 7).

**The older Desktop that writes the text only (Q25 = a).** The host cannot tell an older Desktop from a newer one; it reads the **shape of the request**. A request that sets the old text with no typed key **clears the typed value** and stores the new text: the text is then what the owner typed, and no typed target is claimed beside it. **Exceptions that change nothing:** a request whose text equals the stored text (after trim) leaves the typed value as it is (it re-states what the Việc already says); a request that does not touch `assignee` at all leaves **both** as they are (the Desktop sends the text only when it differs, `viec.ts:328-338`). `item.create` with a text and no typed key makes a Việc with a name and no typed value.

**What the answers say.** `WorkItem` gains **one optional key** (proposal: `assigneeTarget`), **absent when the Việc has no typed value**, so the answer of every Việc made before, and of every Việc with a name, is as it is today (AC179). When present it holds the kind, the id and what the host finds **now**: for an agent, the state word of V2-3's list (`draft`, `available`, `paused`, `terminated`, or `unreadable`); `missing: true` when the record named has no row; for a use, `workflowMissing: true` when it is an ikeTerm use whose workflow is gone. These are **computed on each read and stored nowhere**: a Việc's row is byte-equal after the agent is paused (AC164). The key rides in `item.get`, `item.list`, the board card and the detail, so V2-8 needs no second command. A list or a board page reads each distinct target once, not once per Việc. A stored value that does not read (a kind word the host does not know, one of the two columns set, an id of a wrong shape, a value that is not text; SQL only) answers `unreadable: true` with no kind and no id, beside the old text as stored: never a failed read (20.3).

**A target that changes afterwards (no cascade).** Pausing or terminating an agent changes no Việc: the Việc keeps the id, and the read shows the state. A Role of a terminated agent may be deleted, and its record stays as a tombstone (AC13), so an assigned agent still has a row. A use whose workflow is removed stays assigned and the read says `workflowMissing` (V2-4: workflows are not guarded). **A Đội or a use cannot disappear while a Việc names it** (Q24 = a): `team.delete` and `workflow_use.delete` are refused while any Việc's typed assignee names the record, whatever the Việc's status; the owner clears or changes the assignee first. The texts of V2-3 and V2-4 come first, this guard follows, and it runs in the same transaction as the delete (the style of AC127). Because of the three rules above, **a typed assignee is never dangling by a command**.

> **Dangling, for the tests.** A typed assignee is *dangling* when the record it names has **no row now**: no `agent_defs` row for an agent, no `teams` row for an Đội, no `workflow_uses` row for a use. A paused or terminated agent is not dangling (its row says so); an ikeTerm use whose workflow is gone is not dangling (the use exists; it is flagged `workflowMissing`). AC166 is the test that no command makes one; SQL does (the one named exception below).

**Assigning starts nothing (V1 G6 and D-V1-2 stand; D3).** An assignee write changes no status, makes no Task, no Plan, no lần chạy, no link to a Lượt giao, no proposal, and calls no `column_trigger` (only a move does). It is allowed **in every status**, Xong and Đã hủy included (the Việc is data; a closed Việc keeps who had it). No start path reads the new columns or the answer key: a start of a Việc with a typed assignee gives the same Task, prompt, Grant and refusals as the same Việc with none, and **a paused agent assigned to a Việc neither narrows nor blocks a start** (the agent's own availability bites only when a run names that Role, V2-2). The lead of an Đội stays a proposer only (V2-3, AC99): assigning an Đội reads no lead and no member, and nothing proposes a Plan; what a lead proposes when the owner gives a Việc to its Đội is V2-8's, through the existing Plan approval.

**Events and audit.** `item.created` and `item.edited` are written as today; `item.edited`'s `fields` lists `assignee` for a change of the typed value too (**no new word**), and **no event, audit row, log line or error carries a kind, an id or a name of the target**. An assignee change writes **no audit row** (V1-2: an edit of the assignee is not a decision; the typed value opens no power) and asks no audit key, so an unusable key never refuses it. If a later step lets an assignee open power (V9), it gets its own audit kind that is refused for an unusable key, and this write never moves.

**Texts of a refusal** (app language through `tr(vi, en)`, existing error codes only, no new `ErrorCode`; no text echoes a name or an id):

| Cause | Code | Vietnamese | English |
| ----- | ---- | ---------- | ------- |
| a typed key of the wrong shape (an id over 64 bytes or not a plain id, an empty id) | `InvalidArgs` | người nhận có kiểu không đúng dạng | the typed assignee is not well formed |
| the typed key with the text `assignee`, or with `clear: ["assignee"]` | `InvalidArgs` | đặt người nhận bằng tên hoặc bằng mục có kiểu, không cùng lúc | set the assignee as a name or as a typed target, not both |
| an agent that is no definition (a Role with no record, an unknown id) | `NotFound` | không có agent này | there is no such agent |
| an agent that is new in the write and not available (draft, configured, paused, terminated, unreadable) | `InvalidArgs` | agent chưa Sẵn sàng; hãy chọn agent khác | this agent is not available; choose another |
| an Đội that does not exist | `NotFound` | không có Đội này | there is no such Đội |
| a use that does not exist | `NotFound` | không có cách dùng quy trình này | there is no such use |
| an ikeTerm use that is new in the write and whose workflow is gone, or a use row that does not read | `InvalidArgs` | quy trình của cách dùng này không còn dùng được | the workflow of this use cannot be used |
| `team.delete` or `workflow_use.delete` of a record that a Việc names | `Exists` | còn Việc giao cho mục này; hãy gỡ người nhận của các Việc đó trước | a Việc is still assigned to this; clear its assignee first |

**Old Desktop and new host, and the reverse.** A new cap **`item_assignee`** in `hello`, after `workflow_uses`; `PROTO` stays 1. **Why a new cap and not `teams` or `workflow_uses`:** `ItemCreate` and `ItemEdit` are `deny_unknown_fields`, so a host that has `workflow_uses` and not this step drops the connection on the new key; the Desktop must tell the two hosts apart (the reasoning of D47). A release may hold V2-4 without V2-5. `WorkItem` gains one optional key, absent when empty; the two requests gain one optional key, absent when unset (a request with no typed value encodes none, so an older host never sees one); no variant on an enum an older Desktop reads; no new `ErrorCode`; **no new `Command`** (`VIEC_COMMANDS` stays 31). An older Desktop never sends the key and reads the old text and every key it knew. A newer Desktop on a host without the cap offers nothing, shows the old text field, and **a request that carries the typed key is refused in the app's language with no frame sent** (the guard of V2-4's start forward). **Store:** one new numbered step (37 today), two nullable columns of an old table, and it **raises the floor to its own number**. **The rule above `MIGRATIONS` forces it** (`store.rs:46-47`, revised by 20.1 decision 9): the two delete guards read the new columns, which makes them inputs of a link guard. The reason beside it: an older host that opened the store would keep writing the old text alone and leave a typed value that disagrees with it, which the older host cannot see (Q25's rule belongs to the newer host; the older one has none), and it would delete an Đội or a use that a Việc names (Q24), which the newer host refuses. The cost is that an older host runs terminals only, as after steps 35 and 36 (D35, D48). A host of the release before refuses the store and runs terminals only; back up `~/.iketerm-dev` before the Dev app first opens it.

**The Tauri forwarding is carried by this step (3.1).** The existing `host_item_create` and `host_item_edit` forwards gain the argument. No new forward. A request that carries the typed key to a host that does not list `item_assignee` answers `host_too_old` (text in the app language; the same wording pattern as the other caps: "host này chưa có người nhận có kiểu; dừng các terminal rồi mở lại ikeTerm để chạy host mới" / "this host has no typed assignee yet; stop the terminals and open ikeTerm again to run a new host"), `not_local` for a remote host, and sends no frame; a request without the key goes exactly as before. No caller exists before V2-7: a Rust test exercises the forwards against the fake host link.

### 19.4 Stories (V2-5, owner's view)

- As the owner, I give a Việc to an agent, an Đội or a use of a workflow, and I still see a plain name on an older Desktop, so that nothing breaks while the screens catch up.
- As the owner, I give a Việc only to an agent that is Sẵn sàng, so that no work is parked on an agent that cannot take it; if the agent is paused later, the Việc keeps it and shows its state.
- As the owner, I give a Việc to an Đội and its lead is not asked to do anything, so that assigning is only a label until I decide to start.
- As the owner, I give a Việc in Chờ xếp or Chưa giao, or even a closed one, and nothing starts, so that parked work stays parked.
- As the owner, I cannot delete an Đội or a use that a Việc is still given to, so that no Việc points at nothing; I clear the assignee first.
- As the owner of an older Desktop, I notice nothing wrong when the host is newer, and when I retype the name by hand the Việc no longer claims a target I did not pick.
- As a reviewer, I find that an assignment is no decision and appears in no audit row, and that no event or log holds an agent, an Đội or a use.

### 19.5 Acceptance criteria

Checks are Rust tests named by the engineer (`cargo test --manifest-path src-tauri/Cargo.toml --lib <name>`), one per criterion unless another check is named, each on a temporary data folder with a fake key store, no keychain, no sleep. "Each kind" means agent, Đội and use (an ikeTerm use and a repo use): table-driven. They run on the three CI legs unless the criterion says `manual`.

**Store**

- AC153: store step. One new numbered step, **the next free one at build time (37 today)**, no shipped step edited, that adds **two nullable text columns** (a kind and an id) to `work_items`, no foreign key, and **raises the floor to its own number** (`INSERT INTO store_floor VALUES (37, 37)`; a chosen default, D71). Check: a store test opens a store made by the code before (the style of AC115): `user_version` rises by one, every earlier row is unchanged, both columns are NULL on every old Việc and the old `assignee` text is unchanged, the floor row equals the step, and a host that knows one step fewer refuses the store; `a_database_of_a_newer_host_is_refused_and_left_alone` is unedited. A real older host is **manual** (V2-9).

**Setting it**

- AC154: setting. `item.create` and `item.edit` with the typed key, for each kind, return a Việc whose typed value is the kind and id given and whose old `assignee` text is the target's name at that moment (AC162); `item.get`, `item.list`, the board card and the detail answer the same value for it. A create sets it; an edit sets, replaces and (with `clear: ["assignee"]`) removes it. Check: Rust tests over the four reads.
- AC155: shape and unknown keys. Each is refused with `InvalidArgs` and writes nothing: an id of more than 64 bytes or not a plain id, an empty id (these before any read), the typed key together with a text `assignee`, the typed key together with `clear: ["assignee"]`. A kind that is not `agent`, `team` or `use` (`department` and `person` included) and any unknown key never reach `InvalidArgs`: the request fails to decode and the connection is dropped, nothing is written; each of `department`, `person`, `name`, `state`, `lead`, `members`, `decider` and `decidedBy` is tested at serde level, and a well-typed key decodes and round-trips (the test fails without the field). Check: one table-driven Rust test (20.11).
- AC156: one assignee. A Việc moves between no assignee, a name, an agent, an Đội and a use in every order; after each write it holds exactly one of them (the typed columns are both NULL or both set; a typed value never sits beside a name that the host did not derive). Check: table-driven Rust test over all 25 ordered pairs.

**Validation (Q23)**

- AC157: an agent must be available when it is new in the write. A Role with no record and an unknown id are refused with `NotFound`; a record in each of draft, configured, paused and terminated, a state word the host does not know, and a record whose bound content cannot be parsed (the test corrupts it, as AC86 does) are each refused with `InvalidArgs` and the "not available" text; an `available` agent passes. Each refusal writes nothing, and the text echoes no id or name. Check: table-driven Rust test over the six states, the missing record and the unreadable record, on create and on edit.
- AC158: an Đội needs only to exist. An unknown Đội id is refused with `NotFound`; an Đội that exists passes **whatever the state of its lead and its members** (an Đội whose lead and every member are paused or terminated passes), and whether it has a department or none; nothing about its lead or members is read. Check: Rust tests.
- AC159: a use must exist and, for an ikeTerm use, its workflow too. An unknown use id is `NotFound`; an ikeTerm use whose workflow is gone, and a use row that does not read, are `InvalidArgs` ("cannot be used") and write nothing; an ikeTerm use with its workflow, and a repo use (for a repo id of no repo on this machine), pass. Check: Rust tests.
- AC160: a kept target is not checked again, and sending it again refreshes the text. For a Việc whose assignee is an agent that is then paused (and, in two more cases, terminated, and an Đội whose lead is paused, and an ikeTerm use whose workflow is then deleted): an edit of the title, a status move, an edit of the description and an edit of the labels each leave both columns and the text **byte-equal**; an edit that sends the same typed target again **succeeds** and rewrites the text to the target's name now (after a rename), with no availability check, **except** that when the name cannot be read (the ikeTerm use whose workflow was deleted, a terminated agent whose Role was deleted and whose record stays as a tombstone) it succeeds and leaves the stored text as it was. An edit that names a **different** target is checked as new (AC157 to AC159). Check: table-driven Rust test.
- AC161: the check and the write are one transaction. With a hook placed **between the pre-check and the store's transaction**, an `agent_def.move` to paused of the agent, an `agent_def.move` to terminated, a `team.delete` of the Đội (it passes there: no Việc names it yet), a `workflow_use.delete` of the use and a `workflow.delete` of an ikeTerm use's workflow each run in the window: the write is refused with the text of the cause (`InvalidArgs` for the agent and the workflow, `NotFound` for the Đội and the use) and **leaves the Việc as it was**; with nothing changed in the window the write passes. Check: Rust test with a hook (the style of AC91).
- AC162: the text is the name, cut at 80 characters. For each kind the old `assignee` is: an agent's Role name, an Đội's name, an ikeTerm use's workflow name, a repo use's file name, each **cut to its first 80 characters** when longer (the test uses names of 120 characters) and never refused for length; it passes the Việc's own line rule (no control character, 1 to 80 characters) and **equals its own trim** (a Role name stored with outer spaces, and a 120-character name that is cut at a space, each give a text with no outer space). After `team.save` renames the Đội, a Role is renamed or a workflow is renamed, the Việc's row is **byte-equal** (nothing here is rewritten) and the answer holds the same typed id. Check: Rust tests; this is the contract V2-3 AC94 and V2-4 AC129 keep.

**The older Desktop's text write (Q25)**

- AC163: the text path. On a Việc with a typed value: an `item.edit` that sets `assignee` text different from the stored text stores it and **sets both typed columns to NULL**; one that sets the **same** text (after trim) changes nothing in either column; one that does not touch `assignee` leaves both columns and the text byte-equal; `clear: ["assignee"]` empties the text and both columns. `item.create` with a text and no typed key stores no typed value. A request built as `viec.ts` builds it (the text only when it differs) is one of the cases. Check: Rust tests.

**What the answers say**

- AC164: the read shows now, and stores nothing. For a Việc given to an agent, the answer's typed value holds the agent's state word now (`available`, then `paused`, then `terminated` after each `agent_def.move`, `draft` for a draft, `unreadable` for a state word the host does not know or content that does not parse); after a SQL delete of the record, `missing` is true; for an Đội and a use, `missing` is true after a SQL delete of the record, and for an ikeTerm use `workflowMissing` is true after `workflow.delete` of its workflow (and absent when the workflow exists). **The Việc's row (every column) is byte-equal before and after each of those**, and a Việc with no typed value answers with no such key. Check: Rust tests, one per kind.
- AC165: the page fits. A page of 200 Việc, each with a typed value, the longest id and the longest state, encodes below `MAX_FRAME`; the page is cut by `cut_page` as today and `next` continues it; a page of Việc given to the same agent reads that agent once (a counting store). Check: Rust tests (the style of the worst-case list tests).
- AC166: no dangling target by a command. After each of `role.delete` in each of the five states, `workflow.import`, an extension write or removal, the tombstone cap, `agent_def.move` to each state, `department.delete`, `team.delete` and `workflow_use.delete` (the last two refused while a Việc names the record), `workflow.delete` (which only flags `workflowMissing`), and the seal of a corrupt record (V2-2 AC61), **every typed assignee of every Việc still names a record that has a row**. **One named exception (SQL corruption only; 16.8, S8):** a named record whose `state` column was overwritten with `draft` and whose JSON is broken is sealed back to a draft and leaves with its Role: the Việc then reads `missing`, and a write that keeps it is not refused (AC160). Check: Rust store-level test over those paths, with an agent, an Đội and a use each named by a Việc, and the exception by its own test.

**What deleting does (Q24)**

- AC167: an Đội that a Việc names cannot be deleted. `team.delete` of an Đội that any Việc's typed assignee names, **whatever the Việc's status** (all six), is refused with `Exists` and the text of 19.3, and writes nothing (no audit row, no event); it passes once no Việc names the Đội (the assignee cleared, or given to another target, or the Việc's text written by hand). **Order when more than one refusal applies (19.6):** an Đội that both a use and a Việc name answers V2-4's use text first (`Exists`, "a use still names this"), and the Việc text only once no use names it; V2-4's and V2-3's answers are unchanged. The guard runs in the pre-check and again in the V2-3 transaction, so a refusal asks no key store; the text names nothing. Check: Rust tests over the six statuses and the order (a use only, a Việc only, both), which edits V2-3 AC96 and V2-4 AC127 (19.6).
- AC168: a use that a Việc names cannot be deleted. `workflow_use.delete` of a use that any Việc's typed assignee names, whatever the status, is refused with `Exists` and the same text, writes nothing, and passes once no Việc names it; **a `workflow_use.save` of such a use is never refused for it** (the id stays; only the text may become stale, AC162). Check: Rust tests (this edits V2-4 AC126, 19.6).
- AC169: nothing else is guarded. With an agent, an Đội and a use each named by a Việc: `role.delete` (all five states), `agent_def.move` to paused, to terminated and to available, `agent_def.save`, `team.save` of any field except a change of department while a use names it (V2-4's refusal, unchanged), `department.save`, `department.delete` of a department no Đội or use names, `workflow.delete`, and the removal and update of an extension give **the same answers** as for records no Việc names, with the same stored literals for both. Check: table-driven Rust test.

**Assigning starts nothing**

- AC170: no start in any status. For each kind and for each status of a Việc (Chờ xếp, Chưa giao, Đang làm, Chờ duyệt, Xong, Đã hủy), `item.create` or `item.edit` that sets a typed assignee makes **no Task, no Plan, no execution, no lần chạy, no link to a Lượt giao, no run and no `item.linked`**: the tables `tasks`, `executions`, `wf_runs`, `plans`, the Việc's links and the column-rule state dumped by SQL before and after are byte-equal, the fake runtime spawns nothing, `column_trigger` is not called, the status and `rev` are equal, and the only new log lines are the `item.created` or `item.edited` of AC175. The same for an Đội whose lead is available: no proposal and no Plan is made. Check: table-driven Rust test over 3 kinds x 6 statuses, with the fake runtime and `join_triggers` after each write (a move under the same rule is shown to fire first).
- AC171: a start is as before. A Việc given to an agent, to an Đội and to a use, moved out of Chờ xếp under an approved column rule, and the same Việc started by hand, give **the same code and text of every refusal** (G6's three, D-V1-2 for Chờ xếp, Xong and Đã hủy included) and, when it passes, **the same Task, prompt, Grant, ceiling and snapshot** as the same Việc with no typed assignee (equal but for the Việc's id); an assigned agent that is paused or terminated changes none of this. Check: table-driven Rust test over both starts and the three kinds.
- AC172: no start path reads it (Gate C). Scan tests: (1) the names of the two columns, of the answer key and of its type, and the new store functions appear only in `tasks/items.rs`, `tasks/item_view.rs`, `store/items.rs`, `store/item_view.rs`, `store.rs` (the step and its test), `host_proto/item.rs`, `server.rs`, `tests.rs`, the two guard bridges (one caller file each, pinned by count: `store/teams.rs` for the Đội, `store/workflow_uses.rs` for the use) and the tests; (2) the **field** of the typed value is read, as a field, in no file of the start path: `tasks.rs` (`startable`, `item_start_refusal`), `engine.rs`, `orchestrator.rs`, `steprun.rs`, `grant.rs`, `ceiling.rs`, `column_rules.rs` (which holds a whole `WorkItem`), `monitors.rs`, `plan.rs`, `reactions.rs`, `subtask.rs`, `api.rs`, `phone_ops.rs`, `phone_web.rs`, the runtime adapters; `ItemGate` has no such field; (3) the new code holds no call of a start function (`wfrun_start*`, `execution_start`, `launch`, `start_run`, `start_terminal`, the Plan and run engines), no `refuse_*` function, no `_decide(`, `_approve(` or `_reject(` call, and reads an Đội only through one store function that answers whether it exists (no `.lead`, no `.members`); the production counts of `Decider::by(` and `Decider {` are unchanged; each scan's self-test feeds a fault. Check: those scan tests, added to the lists of AC34, AC46, AC99, AC101 and AC141.

**Who decides**

- AC173: only the proven Desktop. For `item.create` and `item.edit` carrying a typed value, a decider that is a rule, an extension, the chat bot, an API token, a Plan, a host-internal caller (the engine, a monitor, `reconcile`, a column rule), a paired phone, empty, an agent definition id, or `lead:<id>` or `agent:<id>` for any lead or member that exists is refused with `Forbidden` and writes nothing; a Desktop that is not accepted now is refused; a Desktop key **removed while the write waited for the start lock** writes nothing. Check: the existing closed list of deciders of `items_tests.rs` (`NOT_DESKTOP`) looped over typed requests, and the removed-key case.
- AC174: no other surface carries it. The phone page's overview and close answers keep exactly the seven fields of `the_phone_reads_only_the_seven_fields_of_a_viec_and_no_canary`, with a Việc that holds a typed assignee whose target name is a canary; the API (`/v1/runs`, the approve) has no field for it, and a body that sends one fails to decode. Check: that test extended, and a decode test.

**Events, audit, no text**

- AC175: events. `item.created` and `item.edited` hold **exactly the data they hold today** for a request that sets, replaces or clears a typed value: `item.edited`'s `fields` lists `assignee` and nothing new, and no event holds a kind, an id, a state or a name of the target; **an edit that names the assignee writes `item.edited` even when the value does not change** (the same-text write of AC163 and the same-target resend of AC160 each write one, as an edit that names a field does today, `tasks/items.rs:356-358`, `:389-391`), and a refused request writes no event. Check: Rust tests comparing the data to stored literals.
- AC176: audit. An `item.edit` whose only change is the assignee, typed or not, writes **no audit row** (the audit table dumped by SQL is byte-equal), asks the key store nothing (a counting fake key store) and **still succeeds with an audit key that cannot be used**; an `item.create` with a typed value writes the same one `item.created` row as the same create without one (the row holds no target; every create asks the key, as today: 20.10); a refused delete of AC167 or AC168 writes no row either. Check: Rust tests.
- AC177: no text outside the answers. With a canary in a Role name, an Đội name, a workflow name, a file name and in each target's id (set through SQL where a command would refuse it), the canary is in no event, no host log line, no audit row (every table dumped by SQL, not a byte scan of `host.db`) and no error text; it is only in the answers of the item commands and the record commands, and in `work_items.assignee` (the Việc's own text, by design) and the new columns. Check: Rust test with the log file the test rig writes.

**Compatibility, wire, scope, platforms**

- AC178: the cap and the wire. `PROTO` is 1; `hello` lists `item_assignee` after `workflow_uses`; `msg.rs` gains one cap and no `Command` variant (`VIEC_COMMANDS` stays 31); `ItemCreate` and `ItemEdit` gain one optional key each, and `WorkItem` one optional key, all skipped when absent; no variant on an enum an older Desktop reads and no `ErrorCode`. Check: `grep -n "pub const PROTO" src-tauri/src/host_proto/msg.rs` prints 1; the caps test at `host/tests.rs` extended; the diff of `host_proto` reviewed for those lines.
- AC179: old Desktop, new host. For a Việc with no typed value, `item.get` and `item.list` answer the exact keys of `host/tests.rs:3155`, **unedited**, and the answers of `item.create`, `item.edit`, `item.move`, `item.close`, `item.board`, `item.detail` equal stored literals; for a Việc **with** a typed value, the answer holds every key an older Desktop knew, with the same types, **the old text among them**, plus the one new key (a test decodes it with a copy of the previous key list). Check: the existing tests of before, unedited, and `an_old_desktop_against_a_new_host_keeps_working` extended for the cap.
- AC180: the forwarding. `host_item_create` and `host_item_edit` with the typed key send their command to a host that lists `item_assignee`, answer `host_too_old` (text in the app language) to one that does not **with no frame sent**, and `not_local` for a remote host; without the key they behave as before (the existing `old(...)` tests of `pty_host.rs` are unedited except the `ItemCreate` literal of AC182); none has a caller in `src/`. Check: `pty_host.rs` tests with the fake host link.
- AC181: new Desktop, old host. `a_new_desktop_against_an_old_host_keeps_working` is extended: a host without `item_assignee` (one with `teams` and `workflow_uses` and no assignee included, which would drop the connection on the new key) makes a typed create and edit answer `host_too_old`, no frame is heard, a request without the key goes as before, and the link stays up. Check: that test.
- AC182: the literals. Every struct literal of `ItemCreate`, `ItemEdit`, `NewItem` and `WorkItem` in a test (about thirty, listed in 20.9 A1 by file) gains the new field with no value, and **no assertion of any test changes**. Check: the diff of the test files holds no changed `assert`; every existing test of AC179 passes (code-reviewer).
- AC183: no UI. The change touches no file under `src/`, `e2e/` or `e2e-real/`; `npx tsc --noEmit` is unchanged. Check (EM): `git diff --stat`.
- AC184 (EM, in two parts): **(a) with the host step:** the next FR-H number in `docs/frd/08-host.md` naming the typed assignee, the cap and the two new delete refusals, its line in the FRD's list, the no-screen row in `docs/design/manifest.js` and the regenerated `docs/design/flows.js` land in the same commit. Check: `node scripts/frd.mjs --check` and `node --experimental-strip-types scripts/design.mjs --check` exit 0. **(b) at the end:** `docs/guide/02-kien-truc.md` says what the typed assignee is (agent, Đội, use; a person is the name), and the glossary row "work item" (`docs/v0-1-glossary-spec.md:44`) no longer says "assignee" is text alone; no competitor name. Check: `node scripts/glossary.check.mjs` exits 0; the competitor grep of the glossary spec AC14 on the changed files returns nothing.
- AC185 (EM): `node scripts/release-steps.check.mjs --self` exits 0 and the script run on the tree holding step 37 passes (no new pair rule: a release holds step 37 only with step 36, which every release already holds). Check: those two commands.
- AC186: the checks pass on macOS, Windows and Linux: `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` and `cargo clippy --manifest-path src-tauri/Cargo.toml --no-default-features --lib --bin iketerm-host -- -D warnings` exit 0, and the neighbour suites pass: `--lib items`, `--lib item_view`, `--lib teams`, `--lib workflow_uses`, `--lib agent_defs`, `--lib roles`, `--lib store::tests`, `--lib host_proto`, `--lib audit`, `--lib workflows`, `--lib phone_web`, `--lib switch`, and `pty_host` for the forwarding; and `node scripts/frd.mjs --check` and `node --experimental-strip-types scripts/design.mjs --check` (AC184). **No e2e and no `npm run check` here** (CI).

AC153 to AC186, 34 criteria in all.

**Manual, for the phase QA round (V2-9):** AC153 (a real older host against the new store, and an older host's text-only edit of a Việc that holds a typed value: the mismatch the floor prevents); the one 16.8 case of AC166 (a Role re-created under the id of a lost record) with a real store.

### 19.6 What this step changes in sections 1 to 18

- **3.1, V2-5 row:** one pointer to this section (done).
- **3.2, V2-5, "May change":** "an additive typed value stored beside the old text" is **two nullable columns of `work_items`** and an optional key on `item.create` and `item.edit`; "the Việc commands that edit it" adds no command (AC178). **"Controls", "an assignee naming a definition that is not available is refused or marked as Q (V2-5) decides"** reads: **refused** when it is new in the write (Q23, AC157). **"Tests it owns", "a removed Đội leaves no dangling target"** is AC166 and AC167 (and AC168 for a use).
- **5.2, the V2-5 heading line (341):** (a) is Q24 (delete) and Q25 (an older Desktop's text) here; (b) is Q23.
- **1.1 (the Việc's assignee is text) and the V1 spec 4.2** ("a person's name as text in V1; agents, Đội and workflow uses are V2"): a person stays the text; the three typed kinds are added beside it.
- **15.3 "A delete", AC96, D39, D32 and the story "I delete an Đội or a department whenever I want" (15.4):** "An Đội is removed at once, whatever the state of its lead and members", "an Đội is deleted whatever its members, its lead or its department" and "a delete is always allowed" (already narrowed by 17.6 for a use) now also hold **only while no Việc's typed assignee names the Đội** (AC167); the delete is still allowed whatever the state of its lead and members. 15.6's moved sentence ("deleting an Đội that a Việc's assignee names is refused or clears the assignee") **lands here: it is refused, and nothing is cleared** (Q24 = a).
- **17.3 "Delete rules", AC126 and AC127, and the story "I cannot delete a department or an Đội that a use still names" (17.4):** AC126 ("`workflow_use.delete` removes the use whatever runs it made and whatever the state of its workflow, department or Đội") gains **"and no Việc's typed assignee names it"** (AC168); 17.8's moved sentence ("what deleting a use does to a Việc that names it") lands here. AC127's guards on `department.delete`, on `team.delete` and on an Đội's move are **unchanged**; the Việc guard is added to `team.delete` only (a department is never an assignee; a move of an Đội changes no assignee).
- **The order of the refusals when more than one applies (new here; AC167, AC168).** `department.delete`: V2-3's "still has Đội" first, then V2-4's "a use still names this" (unchanged; no Việc guard). `team.delete`: V2-3 has none; **V2-4's use guard first, then this step's Việc guard** (both are `Exists` with their own text). `workflow_use.delete`: **this step's Việc guard only** (V2-4 had none). `team.save` that changes the department: V2-4's guard only (an assignee does not care). Every guard runs in the pre-check and again in the command's own transaction.
- **16.8 (S8), 15.9 "No id loses its record" and 16.12 risk 6:** V2-5 **checks availability itself, at write time, for an agent** (AC157) and acts through no Đội (AC170); the re-created Role under a reused id after SQL corruption is **stated, not closed** (19.9; AC166's named exception; V2-9).
- **AC34, AC46, AC99, AC101 and AC141 scans** gain the names of the new columns, key and functions (AC172); none is weakened.
- **V2-2, V2-3, V2-4 answers:** unchanged except the two new refusals of AC167 and AC168 (answers an older Desktop reads: none, no Việc can name an Đội or a use before this step).
- Not changed: the statuses and their moves, G4 to G6, D-V1-2, the key list of an old Việc (AC179), V1-2's rule that an assignee edit is no decision, the definition and the compose, the hash join, a repo's `.claude/`.

### 19.7 The controls of 3.2 for V2-5, each mapped

| Control (3.2) | Where it lands |
| ------------- | -------------- |
| assigning is a field write by the Desktop and starts nothing in any status (V1 G6 and D-V1-2 stand) | AC170, AC171, AC172, AC173 |
| an assignee naming a definition that is not available is refused (Q23) | AC157 |
| an older Desktop reads the text | AC162, AC163, AC179 |
| a removed Đội leaves no dangling target | AC166, AC167, AC168 |
| the Việc commands that edit it; no status, no start, no old answer changed | AC154, AC170, AC178, AC179 |
| a lead is a proposer only | AC158, AC170, AC172 |
| the cap, the floor, the forwarding | AC153, AC178, AC180, AC181 |
| events, audit, no text | AC175 to AC177 |

### 19.8 Out of scope

- Any screen, picker or board (V2-7, V2-8); a caller of the forwards in `src/`; the Giao action that preselects the assignee and the one question when a Việc with an agent leaves Chờ xếp (V2-8).
- What a lead proposes when a Việc is given to its Đội, and any Plan made by assigning (V2-8, through the existing Plan approval).
- A person record, a user list, an assignee that names a paired phone or a Desktop key.
- A department as an assignee; several assignees; an assignee of a **step** of a workflow or Plan (the plan's "work item or step": V2-5 is the Việc only).
- Automatic assignment, agent recommendation, capability matching, an assignee set by a rule, a monitor or an agent (V6, V9); the Orchestrator of goal 3.0 section 5.4 as a kind of assignee (V6).
- A host-side filter of `item.list` by assignee, and any command that names which Việc hold a target (Q24's cost, 19.9): the Desktop finds them by paging `item.list`, whose rows carry the typed value (AC154); V2-7 owns the screen.
- A history of assignees, a notification when it changes, a filter or search by assignee, a board grouped by it (V2-8).
- Moving a Việc's assignee by itself when an agent is paused or terminated, an Đội is changed, or a use's workflow is removed; refusing a move of a Việc because its target changed.
- A check of the target when a Việc moves out of Chờ xếp or starts (V2-2 checks the Role at a run; V2-8 asks the owner).
- Any budget, ceiling, folder or right that comes from an assignee.
- Phone and Discord paths (postponed by the PM).

### 19.9 Security notes (for `security-reviewer`: flag yes; the architect to confirm)

- **An assignee is a label with no power** (AC170 to AC172): no start, grant, ceiling, scope, folder or budget reads it; the lead of an Đội stays a proposer only (V2-3, AC99); assigning an agent does not make a run of that agent more allowed. Rule 2 of `docs/product-goal-v3-security.md` (a person decides) holds: the write is the proven Desktop's, with the key checked again under the start lock (AC173).
- **Who can set it (answer to "can the phone, the bot or the API set it"):** none, today, even for the old text. `item.create` and `item.edit` are `Need::Desktop`, `item_check(by, false)` refuses a paired phone, and no phone, bot or API path creates or edits a Việc (the phone page reads seven fields and closes; `/v1` has no Việc edit). The typed key adds none (AC173, AC174). Not read in full: the chat bot's module (`phone_ops.rs`), searched for `ItemCreate` and `ItemEdit` only.
- **No audit row, no key** (AC176): V1-2 says an assignee edit is not a decision, and the typed value opens no power. If V9 lets an assignee open power, a **new** audit kind that asks the key is made and this write is not moved.
- **No text leak** (AC175, AC177): the target's name goes only into the Việc's own text column (data, by V1's rule that a Việc's text reaches no event, log line or error), never into an event, audit row or error; ids and kinds do not either. A name is the owner's text; Role, Đội and workflow names are one line, and a Role or Đội name does not hold a secret shape (V2-3 refuses one in an Đội name; a Role's name was not checked for it, 19.2).
- **The older Desktop and the mismatch** (Q25, AC163): a text-only write clears the typed value, so a Việc never claims a target the owner did not pick on an older Desktop. The older **host** with a newer store is refused by the floor (AC153); otherwise its text-only edit would leave a stale typed value (19.3).
- **A new cap, not a reused one** (AC178, AC180, AC181): `deny_unknown_fields` makes an older host drop the link on a new key, so the Desktop must be able to tell the hosts apart; the forward refuses locally and sends no frame.
- **Stated limit, from 16.8:** a typed agent id names a Role id. After SQL corruption of a record's state to `draft` with broken JSON, V2-2 seals the record back to a draft, and its Role's delete removes it. If the owner later creates a Role with the same id and makes it available, a Việc that still names that id has it as its assignee with no word to the owner. The Việc starts nothing and the new agent has its own ceiling, so the cost is a wrong label; the case needs SQL access to the store and is in V2-9's manual list (AC166).
- **A stale text is a stated limit** (Q22): after a rename the text of the Việc shows the old name until the owner sends the target again; the typed id answers the current one. A label has no power; the cost is a confusing list on an older Desktop.
- **A closed Việc blocks a delete, and the refusal does not say which** (Q24): an Đội or a use stays undeletable while a Việc in Xong or Đã hủy names it. There is no `item.delete` and no host-side list by assignee, and the refusal names nothing (no id, no title: AC167, AC177), so the owner finds the blocking Việc only by paging `item.list`, closed ones included. A stated limit and a handover to V2-7 (a screen that lists the Việc of a target), not a risk.

### 19.10 Defaults the analyst took, not asked

- **D57. A person is the old text, not a kind.** No person record exists; the typed value has three kinds (`agent`, `team`, `use`), and "no typed value" with a text is a person's name.
- **D58. One assignee at most** (the Việc has one old text; the Giao action of V2-8 preselects one).
- **D59. Two nullable text columns (a kind and an id) on `work_items`**, no foreign key, no list, no history. A client never sends a name for a target.
- **D60. The host writes both, and a client never sends both.** A request that sets the typed key and the text, or the typed key and `clear: ["assignee"]`, is refused (AC155); `clear: ["assignee"]` alone empties both.
- **D61. The text of a typed target** is the target's name at the write (agent: Role name; Đội: name; use: the workflow's name, or the file name of a repo use), **trimmed, cut to 80 characters, trimmed again** (AC162). The names are one line already, so no control-character fallback is needed; a resend of a target whose name cannot be read keeps the stored text (AC160).
- **D62. A write that keeps the target is not checked, and sending the same target again refreshes the text** (V2-3's rule that only a new id is checked; AC160). A target that is new in a write is checked inside the write's own transaction.
- **D63. A department is never an assignee** (the kind list is closed; AC155).
- **D64. A repo use may be an assignee**: it is a label and the host never reads the repo; an ikeTerm use needs its workflow to exist when it is new in a write (AC159).
- **D65. An Đội is checked for existence only**: its members were available when saved and the list shows their state; V2-5 acts through no Đội (16.12 risk 6).
- **D66. No cascade.** A pause, a terminate, a rename, a use's lost workflow and a delete of a department change no Việc. Terminate leaves a tombstone (AC13), so an assigned agent keeps its row.
- **D67. The answer shape**: kind, id, and the state computed now (an agent's state word, `missing`, `workflowMissing`), absent when no typed value; stored nowhere (AC164).
- **D68. Assigning is allowed in every status**, closed ones included, and moves nothing (AC170).
- **D69. No audit row and no new audit kind**: V1-2 holds (AC176). The event is `item.edited` with the same field name (AC175).
- **D70. A new cap `item_assignee`**, after `workflow_uses` (19.3); the names of the cap, the key and the answer are the analyst's proposal, and the architect may rename them.
- **D71. The floor is raised to 37** (AC153). The rule above `MIGRATIONS` forces it (20.1 decision 9, S7): the two delete guards read the new columns, which makes them inputs of a link guard. The reason beside it: an older host's text-only edit would leave a typed value that disagrees with the text, and it would delete an Đội or a use that a Việc names. The cost is an older host that runs terminals only. It is the EM's call, as D35 was.
- **D72. No new command, no new forward**: the two Việc commands and their two forwards gain a key (`VIEC_COMMANDS` stays 31).

### 19.11 Decided by the PM, 2026-12-18 (the spec gate of V2-5), and the questions as asked

**Everything is decided (Q22 to Q25; no question is open for V2-5).** All four answers are the analyst's recommendations. The criteria above are final for the option chosen; each question ends with a short note of the options not taken.

| Q | Decision (2026-12-18) | Where it lands | Tests |
| - | --------------------- | -------------- | ----- |
| Q22 = a (as recommended) | The old text is the **name at assignment time**; a rename leaves it until the owner assigns again | 19.3 "What the text is" | AC160, AC162 |
| Q23 = a (as recommended) | An agent must be available (when new in the write); an Đội need only exist; a use must exist, and an ikeTerm use needs its workflow present; a repo use is accepted | 19.3 "What the host checks" | AC157, AC158, AC159, AC161 |
| Q24 = a (as recommended) | Deleting an Đội or a use that a Việc's assignee names is **refused in every Việc status**; the owner clears or changes the assignee first | 19.3 "A target that changes afterwards" | AC166, AC167, AC168 |
| Q25 = a (as recommended) | An older Desktop's text on a Việc with a typed assignee: the **new text wins and the typed value is cleared**; a text equal to the stored one keeps it | 19.3 "The older Desktop" | AC163 |

#### The questions as asked (answered above; kept for the record, as 17.11 keeps its own)

**Q22. Chữ người nhận mà Desktop cũ đọc được ghi gì khi giao cho agent, Đội hoặc cách dùng quy trình?** (Cột chữ cũ luôn được ghi để Desktop cũ vẫn hiển thị. Chữ cắt ở 80 ký tự.) (a) Tên lúc giao, giữ nguyên: sau khi bạn đổi tên Đội, Desktop cũ vẫn hiện tên cũ cho đến khi bạn giao lại đúng mục đó (một lần gửi lại, không bị kiểm tra lại); phần có kiểu luôn trả mục hiện tại. **Khuyến nghị (a)**: đơn giản, đúng luật "đổi tên Đội không đụng vào Việc nào" mà V2-3 và V2-4 đã giữ (AC94, AC129), và chữ chỉ là nhãn. (b) Host tính chữ lúc đọc từ tên hiện tại: luôn đúng, nhưng câu trả lời của Việc đổi giá trị dù không ai ghi, mỗi trang Việc phải đọc thêm tên của mọi mục, và quy tắc "chữ gõ tay trùng chữ cũ" của Q25 không còn rõ. **Bạn chọn (a), đúng khuyến nghị (2026-12-18).** *Không chọn:* (b) sẽ đổi AC162 và AC164 và bỏ phần "gửi lại để làm mới" của AC160. *Đã loại, không hỏi:* host sửa chữ trong mọi Việc khi đổi tên, vì buộc lệnh đổi tên Đội ghi vào bảng Việc, trái AC94 và AC129 (những lệnh đó không được đổi gì ngoài bảng của mình).

**Q23. Giao Việc cho đối tượng nào thì được, lúc ghi?** (Chỉ kiểm khi mục là mới trong lần ghi; mục đã giao rồi và còn nguyên thì không bị kiểm lại.) (a) Agent phải Sẵn sàng; Đội chỉ cần tồn tại; cách dùng phải tồn tại và, nếu là quy trình của ikeTerm, quy trình của nó còn; cách dùng cho quy trình của repo (chỉ là nhãn) luôn được. **Khuyến nghị (a)**: giống Q16 của V2-3 (bạn đã chọn "chỉ agent Sẵn sàng"); không ai bị giao việc mà không chạy được; Đội đã gồm toàn agent từng Sẵn sàng. (b) Lỏng hơn: agent nào có bản ghi cũng được trừ Chấm dứt (giao trước cho agent đang Nháp hoặc Đã cấu hình), cách dùng có quy trình đã mất vẫn được và chỉ bị đánh dấu: tiện khi dựng trước, nhưng một Role bị xóa rồi tạo lại cùng mã có thể thành người nhận ngầm (S8), và Việc bị giao cho thứ chưa chạy được. (c) Chặt hơn: như (a) nhưng Đội phải có trưởng nhóm đang Sẵn sàng: bảo đảm người đề xuất kế hoạch có mặt, nhưng một lần Tạm dừng sau đó vẫn làm Đội "không có trưởng nhóm" nên luật không đạt mục đích, và host phải đọc trưởng nhóm lúc giao. **Bạn chọn (a), đúng khuyến nghị (2026-12-18).** *Không chọn:* (b) sẽ đổi AC157, AC159 và AC166; (c) sẽ thêm một dòng vào AC158 và AC161.

**Q24. Xóa một Đội hoặc một cách dùng quy trình đang có Việc được giao cho thì sao?** (Hôm nay xóa Đội luôn được nếu không có cách dùng nào trỏ tới; V2-4 đã chọn từ chối cho cách dùng ở Q21.) (a) Từ chối cho đến khi bạn gỡ hoặc đổi người nhận của các Việc đó, bất kể Việc đang ở trạng thái nào, kể cả Xong và Đã hủy. **Khuyến nghị (a)**: đúng cách Q21 của bạn ở V2-4; một quy tắc dễ kiểm ("không có người nhận nào trỏ vào chỗ không còn", AC166), không cần Việc nào bị sửa ngầm. Cái giá: Đội từng nhận nhiều Việc đã đóng sẽ phải gỡ từng Việc mới xóa được; host không có lệnh xóa Việc hay danh sách Việc theo người nhận, và câu từ chối không nêu Việc nào, nên bạn chỉ tìm ra chúng bằng cách duyệt danh sách Việc (kể cả Việc đã đóng); màn hình "Việc của một mục" thuộc V2-7. (b) Chỉ từ chối khi còn Việc chưa đóng (không tính Xong, Đã hủy): xóa dễ hơn, nhưng Việc đã đóng trỏ vào chỗ không còn, mở lại một Việc như vậy hiện "đã mất", và phép thử "không có mục treo" không còn đúng. (c) Cho xóa và để Việc hiện "đã mất": nhanh nhất, nhưng cùng một mục treo ở mọi Việc đã giao và trái với yêu cầu "không để mục treo" của bước này. **Bạn chọn (a), đúng khuyến nghị (2026-12-18).** *Không chọn:* (b) sẽ đổi AC166, AC167 và AC168; (c) sẽ bỏ AC167 và AC168 (sàn vẫn giữ ở 37, D71). *Đã loại, không hỏi:* cho xóa và xóa người nhận có kiểu của các Việc trong cùng giao dịch, vì lệnh xóa Đội phải ghi vào bảng Việc, trái AC94 và AC129.

**Q25. Desktop cũ sửa chữ người nhận trên một Việc đã có mục có kiểu thì sao?** (Host không biết Desktop nào là cũ; nó nhìn dạng yêu cầu. Desktop cũ chỉ gửi chữ khi chữ khác bản đang lưu, `viec.ts:328-338`.) (a) Chữ mới được ghi và phần có kiểu bị xóa: Việc không còn nhận mình giao cho mục bạn không chọn; chữ giống hệt chữ đang lưu thì không đổi gì, và yêu cầu không đụng tới người nhận thì giữ cả hai. **Khuyến nghị (a)**: chữ gõ tay là ý bạn vừa nhập; không bao giờ có chữ nói một đằng và mục có kiểu nói một nẻo; Desktop mới thấy ngay là không còn mục có kiểu. (b) Giữ phần có kiểu và ghi chữ mới: không mất dữ liệu có kiểu, nhưng chữ và mục có kiểu lệch nhau và Desktop cũ không bao giờ thấy được. (c) Từ chối sửa chữ khi Việc có mục có kiểu: không bao giờ lệch, nhưng Desktop cũ bị lỗi khó hiểu ở một ô bạn vẫn sửa được hôm nay, trái "Desktop cũ không thấy gì sai" (mục 2). **Bạn chọn (a), đúng khuyến nghị (2026-12-18).** *Không chọn:* (b) sẽ bỏ phần "xóa" ở AC163 và thêm một AC về độ lệch; (c) sẽ đổi AC163 thành một từ chối `InvalidArgs`.

**Settled by the code and earlier decisions, and not asked** (D57 to D72): a person is the text; one assignee; a new cap (not `teams` or `workflow_uses`) because the two requests deny unknown keys; the floor at 37; a department is never an assignee; no audit row and no event field (V1-2); the new answer key is absent when empty (the old test stays unedited); no new command; assigning starts nothing in any status (V1 G6, D-V1-2, D3); a kept target is never rechecked (V2-3's rule).

**Could not be decided from the code:** how many Việc a real store holds (Q24's cost); whether a Role's name can hold a secret shape (the text goes to a Việc's own field only); what V2-8's board needs beyond the state word (the architect and V2-8 may ask for more keys on the answer).

## 20. Design of V2-5 (architect, 2026-12-18, IKE-344)

**Status: design, revised after the security and code design reviews (20.14).** This section says how section 19 is built. It does not change what section 19 asks, except the lines listed in 20.10, which the code read for this design shows cannot be built as written or are not said. Read in this session: `host_proto/item.rs`, `host_proto/team.rs`, `host/tasks/items.rs` (non-test part), `host/store/items.rs` (lines 1 to 345), `host/store/agent_defs.rs` (lines 70 to 370), `host/store/workflow_uses.rs`, `host/store/teams.rs` (lines 290 to 490), `host/tasks/teams.rs` (head and the refusal texts), `host/tasks/workflow_uses.rs` (lines 20 to 250), `host/tasks/column_rules.rs` (what it reads of a `WorkItem`), the V2-3 and V2-4 scans in `host/tasks/agent_defs_tests.rs` (lines 1184 to 1760), `pty_host.rs` (`viec_ready`, the item forwards, the `wfrun_start` guard), `docs/frd/08-host.md`, `docs/design/manifest.js:350-351` and `scripts/frd.mjs:136-160`. Nothing was compiled or run.

### 20.1 Decisions

1. **No new command, one new cap.** `item.create` and `item.edit` each gain one optional key `assigneeTarget`, and `WorkItem` gains one optional key with the same JSON name. The cap is `CAP_ITEM_ASSIGNEE = "item_assignee"`, listed in `hello` after `workflow_uses`. `PROTO` stays 1, `VIEC_COMMANDS` stays 31, and there is no new `ErrorCode`. The analyst's names (D70) are kept.
2. **Three wire types in `host_proto/item.rs`.** The request key and the answer key have different types:
   - `AssigneeKind`: a closed `text_enum!` with `Agent = "agent"`, `Team = "team"` and `Use = "use"`. Any other word does not decode (AC155).
   - `AssigneeRef { kind, id }`: the request value, `deny_unknown_fields`.
   - `AssigneeNow`: the answer value (20.3).
   Each new field is `#[serde(default, skip_serializing_if = "Option::is_none")]`. The neighbouring fields of `ItemCreate` and `ItemEdit` have `default` with no skip, so they encode `null`. If the new key copied them, every create and edit of a newer Desktop would carry `"assigneeTarget":null`, and a host without the cap would drop the link on it (`deny_unknown_fields`). The skip is what makes the request with no typed value byte-equal to today's (AC181).
3. **Raw shape, before any read.** `AssigneeRef::shape()` uses `team::agent_id`: 1 to 64 bytes of ASCII letters, digits, `-` and `_`. It is the same rule for the three kinds. A well-formed id of the wrong prefix (`dev` as a team) reaches the store and is `NotFound`, as AC158 asks for an unknown Đội. Only the empty id, an id longer than 64 bytes and an id with another character are `InvalidArgs` ("the typed assignee is not well formed").
4. **The check and the write are one transaction in the store (`store/items.rs`).** It runs once with no write (`Store::item_target_check`, which answers before any key is asked) and once more inside `Store::item_create` and `Store::item_edit`, which is the authority (AC161). The store holds its connection lock only, never the library lock. Every read is SQL, and no file is read.
5. **The target travels in the store's own structs.**
   - `NewItem` gains `target: Option<AssigneeRef>`.
   - `ItemChange` gains `target: Option<AssigneeRef>`.
   - The two store signatures do not change, so their callers in the tests do not either.
   A refusal of the target leaves the store as `Err(String)` equal to one of five fixed texts of `TargetOff`: `NoAgent`, `AgentOff`, `NoTeam`, `NoUse` and `UseOff`. `tasks/items.rs` reads the text back by equality (`TargetOff::from_text`), before `from_store`. This is the precedent of `DEF_CHANGED` and `USE_CHANGED`.
6. **Each owner reads its own record, through one `&Connection` function in its own file** (a bridge). This keeps every SQL allow-list of V2-1, V2-3 and V2-4 as it is. Every bridge reads the name column **leniently**: `get_ref`, text only, as `workflow_uses::text` does. A value of the wrong type is "a name that cannot be read", never an `Err`. Each bridge says what its "unreadable" is:
   - **Agent:** the existing `agent_defs::available_in` for the check and `agent_defs::reads_in` with `AgentRead::state_now` for the read. `reads_in` reads its columns strictly, so a wrong-typed `agent_defs` column written by SQL is an `Err`. In a write that `Err` fails the write, which is correct: the target cannot be checked. In a read it becomes `unreadable` (20.6).
   - **Role name:** new `role_name_in(c, id) -> Result<Option<String>, String>` in `store.rs`, next to `wf_roles_in`. It reads one row's `json`, leniently, and parses the `Role`. `None` means no row, a `json` that is not text, or one that does not parse.
   - **Đội:** new `team_name_in(c, id) -> Result<Option<Option<String>>, String>` in `store/teams.rs`. It is one statement, `SELECT name FROM teams WHERE id = ?1`, and reads **the name only**: no lead, no member, no `RawTeam::parse`.
     - `None`: no row.
     - `Some(None)`: a name that is not text.
     - `Some(Some(name))`: the stored name.
   - **Use:** new `use_label_in(c, id) -> Result<UseLabel, String>` in `store/workflow_uses.rs`. `UseLabel` is one of:
     - `NoRow`.
     - `Unreadable`: the existing lenient `raw` plus `Raw::parse` fails.
     - `Iketerm { workflow_name: Option<String> }`: the name is read leniently from `wf_workflows.name`. `None` means no workflow row, or a name that is not text.
     - `Repo { file_name }`.
   - **Guard:** new `items_naming(c, kind: &str, id) -> Result<bool, String>` in `store/items.rs`: `SELECT EXISTS (SELECT 1 FROM work_items WHERE assignee_kind = ?1 AND assignee_id = ?2)`. It is called by the V2-3 and V2-4 delete paths (20.5) with the kind word `"team"` or `"use"`.
   - **No file outside the V2-3 files names the variant `AssigneeKind::Team`.** `Team` is a V2-3 record word, and `has_word` would find it. `store/items.rs` and `tasks/items.rs` match on `kind.as_str()` (`"agent"`, `"team"`, `"use"`). `host_proto` is not scanned, so the enum itself is free (C2).
7. **The text (D61).** `host_proto/item.rs` gains `pub const ASSIGNEE_MAX: usize = 80` and `pub fn assignee_text(name: &str) -> Option<String>`. It trims, keeps the first 80 **characters** (`chars()`, never bytes), and trims the end again. It answers `None` when:
   - the result is empty;
   - it holds a control character;
   - it holds a hidden format character (`team::hidden`, `host_proto/team.rs:173`, the copy of `steprun::is_format`; S4).
   Stored names are not re-checked by the bridges. A name written by SQL or by an older build may hold U+202E, and this check keeps it out of the Việc text. `tasks/items.rs` drops its private `ASSIGNEE_MAX` and uses this one, so the line rule and the derived text share one number.
   A name that answers `None` is "a name that cannot be read". So is:
   - a bridge's `None` name of 6;
   - a Role with no row (a tombstone);
   - an ikeTerm use whose workflow is gone.
   What follows:
   - **A kept target:** the stored text stays (AC160).
   - **A new target is refused:**
     - an agent with `AgentOff` ("not available");
     - an Đội with `NoTeam`;
     - a use with `UseOff` ("cannot be used").
   Only SQL, an older build, or a whitespace-only name makes these cases.
8. **No index.** The guard counts the Việc of one target at a delete, once in the check and once in the transaction. A store holds thousands of Việc, not millions. Add `(assignee_kind, assignee_id)` as an index when a store is measured to be slow there.
9. **Floor 37, one way** (the EM's ruling, D71). Step 37 is two `ALTER TABLE … ADD COLUMN` statements and the floor row. **The rule above `MIGRATIONS` forces this raise** (S7). `store.rs:46-47` names "any table or column that a start refusal, a decider check or a link guard reads … including the inputs of such a guard". The two delete guards of 20.5 read the new columns to keep a Việc's link to its target from dangling, so the columns are inputs of a link guard. 19.3 and D71 said "chosen, not forced"; 20.10 corrects both.
10. **No audit row and no new event word** (D69). An edit whose only change is the assignee takes no signer: today's rule at `tasks/items.rs:383` is that only a change of the repo asks for one, and it is kept. `item.create` keeps its one `item.created` row, which holds no assignee (20.10, AC176).
11. **Nothing that starts work reads the target.** `column_trigger` gets the whole `WorkItem`, and `column_rules.rs` reads only `id`, `key`, `rev`, `status`, `repo` and `decided_by` (lines 323 to 445). The field `assignee_target` is added to that struct and is read there by nothing; scan (2) of 20.7 holds this. Monitor rules make no Việc and read none. `ItemGate` gains no field.

### 20.2 Data: step 37

```sql
-- 37: the typed assignee of a Việc (IKE-344, docs/v2-agent-definitions-spec.md 20.2). Two nullable columns, no foreign key: a kind word
-- (agent, team, use) and an id, both NULL or both set. `assignee` keeps the text an older Desktop reads. It RAISES the floor to 37 (D71).
ALTER TABLE work_items ADD COLUMN assignee_kind TEXT;
ALTER TABLE work_items ADD COLUMN assignee_id TEXT;
INSERT INTO store_floor VALUES (37, 37);
```

- **Reads.** `SELECT` of `store/items.rs` gains the two columns, at indexes 23 and 24.
  - The two new columns are read **leniently**, with `get_ref` and text only, like `workflow_uses::text`. A blob or a number there gives an unreadable pair, never a failed row or a failed list.
  - The columns of before keep their strict read: a status word the host does not know still fails the read, as today. That is not V2-5's to change.
- **`get` and `list_in` stay raw.** `cook` sets `assignee_target` from the two columns alone: `{kind, id}`, `unreadable()` or `None`. It reads **no other table**. So the status write, the block, the link, the column rule's read (`tasks/column_rules.rs:366`) and every other caller of `get` (`store/items.rs:282`, `:302`, `:319`, `:355`, `:370`, `:392`) cannot fail because of a target (S1). The state now is added only where an answer is built (20.6).
- **When a stored pair reads.** Both columns are text, the kind word is one of the three, and the id passes `AssigneeRef::shape()`. Both NULL: no typed value. Anything else is unreadable.
- **Writes.**
  - The `INSERT` of `item_create` gains `assignee_kind` and `assignee_id`.
  - The `UPDATE` of `item_edit` writes them **only when the transaction decides a change of the pair**: `assignee_kind = CASE WHEN ?15 THEN ?16 ELSE assignee_kind END`, and the same for `assignee_id` with `?17`. `?15` is the "pair changes" flag; NULL is a value it may write. So an edit of the title leaves a pair that does not read (written by SQL) byte-equal, and never turns it into NULL, NULL (C5). It is the precedent of `labels = COALESCE(?8, labels)`.
  - No other statement writes the two columns. `item_status_write`, `item_block`, `item_link` and `item_unlink` leave them as they are.

### 20.3 Wire

```rust
text_enum!(AssigneeKind { Agent = "agent", Team = "team", Use = "use" });

#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AssigneeRef { pub kind: AssigneeKind, pub id: String }

/// The answer. A pair that reads: `kind` and `id`, plus what the host finds now. A pair that does not read: `unreadable` only.
#[serde(rename_all = "camelCase")]
pub struct AssigneeNow {
    #[serde(default, skip_serializing_if = "Option::is_none")] pub kind: Option<AssigneeKind>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub id: Option<String>,
    /// An agent only: the state word of V2-3's list (`MemberState`). Absent when `missing`.
    #[serde(default, skip_serializing_if = "Option::is_none")] pub state: Option<MemberState>,
    #[serde(default, skip_serializing_if = "is_false")] pub missing: bool,
    #[serde(default, skip_serializing_if = "is_false")] pub workflow_missing: bool,
    #[serde(default, skip_serializing_if = "is_false")] pub unreadable: bool,
}
```

- `ItemCreate.assignee_target: Option<AssigneeRef>`, `ItemEdit.assignee_target: Option<AssigneeRef>` and `WorkItem.assignee_target: Option<AssigneeNow>`. Each is skipped when `None`.
- `WorkItem` is not `deny_unknown_fields`, so an older Tauri side decodes the new answer and drops the key.
- `is_false` is private at `host_proto/workflow_use.rs:65`. A1 makes it `pub(super)`, and `item.rs` imports it, so the code is not copied (C9). `text_enum!` derives no `Ord`, so no map is keyed on `AssigneeKind`: every map key is `(kind.as_str(), id)`, a pair of `String`s.
- **The constructors are in `host_proto/item.rs`, so no host file names `MemberState`.** That word is in the V2-3 `record_words`, and naming it in `store/items.rs` would need a `TEAM_FILES` edit.
  - `AssigneeNow::agent(id, word: Option<&str>)`: `None` is `missing`. A word is parsed with `MemberState::parse`, else `Unreadable`. The store passes the word of `AgentRead::state_now()` (or `"unreadable"` when that is `None`), **never the raw `state` column**: a record with broken bound JSON must answer `unreadable`, not `available`.
  - `AssigneeNow::team(id, exists: bool)`.
  - `AssigneeNow::of_use(id, exists: bool, workflow_missing: bool)`.
  - `AssigneeNow::unreadable()`.
- **What each kind answers:**

| Kind | Read | Answer |
| ---- | ---- | ------ |
| agent | `reads_in(c, [id])`, then `state_now` | `state` = the stored word (`draft`, `available`, `paused`, `terminated`); `unreadable` for a word or bound JSON that does not parse; no row: `missing: true` |
| team | `team_name_in` | a row (whatever its name): no extra key; no row: `missing: true` |
| use | `use_label_in` | `Iketerm` with no workflow: `workflowMissing: true`; `NoRow`: `missing: true`; `Unreadable` and `Repo`: no extra key |
| any kind whose bridge answers `Err` (a wrong-typed column written by SQL) | the bridge | `{ "unreadable": true }` for that pair only (20.6) |
| a pair that does not read | none | `{ "unreadable": true }`; the old text is answered as stored |

- **Encode tests (A1, `host_proto/tests.rs`).**
  - An `ItemCreate` and an `ItemEdit` with no typed value encode with no `assigneeTarget` key. This is the test that fails if the skip is dropped.
  - A `WorkItem` with none encodes the exact key set of before.
  - `AssigneeNow` for an Đội that exists encodes `{kind, id}` only.
  - The decode of `department` and `person` as a kind, and of each key AC155 names inside the object, fails.

### 20.4 Commands and the order of checks

**`item.create`** (`tasks/items.rs`). The order:
1. `item_check(by, false)`.
2. The status, as today.
3. **Both-set:** `assignee_target` with `assignee` gives `InvalidArgs` ("set the assignee as a name or as a typed target, not both").
4. **`AssigneeRef::shape()`.**
5. The existing field checks, which build `NewItem` (`target: Some(t)`).
6. **The pre-check** `self.store.item_target_check(None, &t)`: a `TargetOff` is answered here, before any key is asked.
7. `#[cfg(test)] self.items.run_after_check()`.
8. `audit_signer(Class::Refused)`, unchanged: a create always writes `item.created`.
9. `item_check` again.
10. `store.item_create`. In its transaction it runs, in order: the parent, then `target_in(&tx, t, true)`, then the `INSERT` with the derived text and the pair, then the audit row and the commit.

**`item.edit`.** The order:
1. `item_check(by, false)`.
2. `id_ok`.
3. In `edit_change` (pure), first:
   - Both-set: `assignee_target` with `assignee`, or with `"assignee"` in `clear`, gives the same `InvalidArgs`.
   - `shape()`.
   - Then the existing fields. `assignee_target` sets `ch.target` and marks `assignee` as touched, so `fields` lists `assignee` (AC175: no new word).
4. **The pre-check** `item_target_check(Some(&a.id), &t)`. It answers `None` when the stored pair equals `t` (kept, no check) and otherwise checks `t` as new. An unknown Việc with a bad target answers the target's refusal. An unknown Việc with a good target answers `NotFound` from the transaction.
5. `#[cfg(test)] run_after_check()`.
6. A signer only when the repo changes, as today.
7. `under_start_lock` (the decider is checked again), then `store.item_edit`.

**Inside `Store::item_edit`, after `get(&tx, id)`.** The stored pair is `it.assignee_target`. The pair and text to write are decided **in the transaction**:

| Request | Pair written | Text written |
| ------- | ------------ | ------------ |
| `ch.target = t`, stored pair equals `t` (kept) | unchanged | `target_in(&tx, t, false)`: the name now when it reads, else the stored text |
| `ch.target = t`, otherwise (new) | `t` | `target_in(&tx, t, true)`: a `TargetOff` rolls back and answers |
| `ch.assignee = Some(Some(x))` and `x` equals the stored text (Q25) | unchanged | unchanged |
| `ch.assignee = Some(Some(x))`, another text | NULL, NULL | `x` |
| `ch.assignee = Some(None)` (clear) | NULL, NULL | NULL |
| none of these | unchanged (the `CASE` flag of 20.2 is false; a pair that does not read stays byte-equal) | unchanged |

The kept compare reads the raw columns. A stored pair that does not read equals no request, so a resend of any target over it is checked as new.

**`target_in(c, t, check)`.** One function, one call of each bridge, in `store/items.rs`, matching on `t.kind.as_str()`. It answers `Result<Result<Option<String>, TargetOff>, String>`.
- With `check`:
  - agent: `available_in(c, &[id])`. `Off::Missing` gives `NoAgent`, `NotAvailable` gives `AgentOff`.
  - Đội: `team_name_in`. `None` or `Some(None)` gives `NoTeam`.
  - use: `use_label_in`. `NoRow` gives `NoUse`. `Unreadable` and `Iketerm` with no workflow give `UseOff`. `Repo` passes.
  - Then the name through `assignee_text`. A name that does not read refuses per kind (20.1 decision 7).
- Without `check`, nothing refuses: it answers the name or `None`.

**The texts** (`tasks/items.rs`, `tr`) are the full Vietnamese and English rows of the 19.3 table, word for word; the table below names each row by a short English key:

| `TargetOff` | Code | Text |
| ----------- | ---- | ---- |
| `NoAgent` | `NotFound` | "there is no such agent" |
| `AgentOff` | `InvalidArgs` | "not available" |
| `NoTeam` | `NotFound` | "there is no such Đội" |
| `NoUse` | `NotFound` | "there is no such use" |
| `UseOff` | `InvalidArgs` | "cannot be used" |

The text of the delete refusal is one function, `pub(super) fn still_assigned() -> ErrorBody` in `tasks/items.rs`. `tasks/teams.rs` and `tasks/workflow_uses.rs` call it, so the words live in one place. No text holds a kind, an id or a name.

**The hook.** `Tasks` gains `#[cfg(test)] items: items::ItemsState`, a copy of `TeamsState` (`tasks.rs:113-117`, and the initialiser at `:236`).

### 20.5 Delete guards (Q24) and their order (19.6)

| Command | Pre-check (`*_delete_check`) and transaction (`*_delete`), same order in both | New variant |
| ------- | ----------------------------------------------------------------------------- | ----------- |
| `team.delete` (`store/teams.rs:426`, `:447`) | `delete_due`, then `uses_naming(Team)` (`UseNamed`), then **`items_naming(Team, id)` (`ItemNamed`)** | `TeamWrite::ItemNamed` |
| `workflow_use.delete` (`store/workflow_uses.rs:293`, `:300`) | `delete_due`, then **`items_naming(Use, id)` (`ItemNamed`)** | `UseWrite::ItemNamed` |
| `department.delete`, `team.save` (a move), `workflow_use.save` | unchanged | none |

- Both refusals map to `still_assigned()` (`Exists`), in the closed matches of `tasks/teams.rs:109` and `tasks/workflow_uses.rs:130` (no `_` arm, so they do not build without the arm).
- The guard is in the pre-check, so a refused delete asks no key store (AC176).
- The doc comments that say no other check exists change with the code: "No other check" (`tasks/workflow_uses.rs:194`) and "nothing else is checked" (`store/workflow_uses.rs:298-299`).
- The `uses_naming` pin of the V2-4 scan stays `("store/teams.rs", 5)`.

### 20.6 The read of target states

**Where an answer is built, and only there, the distinct (kind, id) pairs of the Việc being answered are resolved once each, under one connection lock, by one store call that cannot fail. A bridge that fails for one pair makes that pair `unreadable`. The store's row reads (`get`, `list_in`) stay raw, so no write, move, stop, link or rule start ever reads a target (S1).**

- **The place.** `tasks/items.rs::label_each` already runs once for every page of every answer, outside the store's mutex and outside the start lock. `labelled` becomes `label_each` over one Việc. It gains a second pass:
  - It collects the pairs that read (a `BTreeSet<(String, String)>` keyed on `as_str()`).
  - It calls `self.store.assignee_now(&pairs)` once.
  - It replaces each row's raw `{kind, id}` with the answer for its pair.
  `label_each` becomes a `Tasks` method (it needs the store), and its callers in `tasks/items.rs` and `tasks/item_view.rs` (`:94`, `:106`) are edited to call it as one.
- **Which answers.** Every `item.*` answer goes through `labelled` or `label_each`: create, get, list, edit, move, close, block and link, plus the board and the detail. A move or a close still answers when every bridge fails, because `assignee_now` cannot fail.
- **`Store::assignee_now(&self, pairs) -> BTreeMap<(String, String), AssigneeNow>`** (`store/items.rs`). It takes the connection lock once, recovering it if poisoned (`unwrap_or_else(into_inner)`). It calls `reads_in`, `team_name_in` or `use_label_in` once per pair, and maps an `Err` to `AssigneeNow::unreadable()`. It returns no `Result`. It reads nothing for an empty set.
- **What does not go through it.** `phone_items` (its own seven-field SQL), `item_gate`, `item_gate_of_task`, the column rule's `store.item_get` (`tasks/column_rules.rs:366`) and the store's own writes call no bridge. The column rule sees the raw pair and reads none of it (20.7 scan 2).
- **Statement count.** The board's trace test (`store/item_view.rs:661`, `a_board_read_runs_the_same_statements_for_10_and_200_viec`) is unedited and still true: the store read is unchanged. AC165 counts the statements of `assignee_now` with `conn_for_tests().trace_v2` (`store/switch.rs:417`): one read per distinct pair.
- **The worst case** is a page of 200 distinct targets: at most 200 agent reads, 200 Đội reads, or 200 use reads (each with one workflow-name read), under one lock. It is bounded by the store's own caps (`TEAMS_MAX` 64, `USES_MAX`, and the Role count).
- **What an older Desktop reads:** every key of before with the same types, the old text among them, and one key it ignores. A Việc with no typed value answers exactly the keys of `host/tests.rs:3155`.

### 20.7 Scans (AC172), in `tasks/agent_defs_tests.rs`, section "V2-5"

The scans read **production text only**: files not ending in `tests.rs`, cut by `without_test_module`. This is because about 30 test literals gain `assignee_target: None` (20.9 A1). Each name below is written with the dot trick of `record_words`.

**The cut is fixed first (S2, C1).** `without_test_module` (`agent_defs_tests.rs:1659`) cuts a file at its **first** `#[cfg(test)]` line that is followed by `mod` or `#[path`. In `tasks.rs` that is the one-line `mod items_tests;` at `:23-24`. The rest of the file (about 2730 lines, `startable` included) never reaches the V2-4 scan, and would not reach V2-5's either.
- A2 changes `without_test_module` to cut only an **inline** test module: an attribute run that holds `#[cfg(test)]`, followed by a line `mod name {`, cut to its closing brace by brace count.
- A one-line `mod name;` declaration, with or without `#[path`, is dropped as one line and the cut goes on after it.
- This is the per-item rule of `without_tests` (`tasks/items.rs:1507`), written again here. That function is private to another test module, and the V2-4 callers already use this one.
- It widens what the V2-4 scan reads, which is the point. The V2-4 tests must still pass on the real tree, and A2 runs them.
- **Every absence scan first asserts its anchor is found** in the cut text:
  - `fn startable` in `tasks.rs`;
  - `fn column_trigger` in `tasks/column_rules.rs`;
  - `fn wfrun_start_in` in `tasks/engine.rs`;
  - `fn item_create` in `tasks/items.rs`;
  - `fn target_in` in `store/items.rs`.
  So a cut that drops the code fails the test instead of passing it empty. Every caller pin asserts the same of its definition.
- **The self-test gains two cases.** A fake file whose `#[cfg(test)] mod x;` sits at the top, followed by an offending line, gives one finding. A fake `store/items.rs` whose `target_in` is missing gives one finding too.
- The new `#[cfg(test)] #[path = "assignee_tests.rs"] mod assignee_tests;` line goes **after the production code** of `tasks/items.rs`, beside its `mod tests` at `:531`, even though the fixed cut no longer needs it. The `ItemsState` struct is a `#[cfg(test)]` item followed by `#[derive`, so it cuts nothing.

1. **Names.**
   - The column words `assignee_kind` and `assignee_id` are matched with `has_word` on the **lower-cased** text. They appear only in `store.rs` (the step) and `store/items.rs`.
   - `assignee_target`, `AssigneeRef`, `AssigneeNow`, `AssigneeKind`, `TargetOff`, `items_naming`, `item_target_check` and `assignee_now` appear only in these files:
     - `tasks/items.rs` and `store/items.rs`;
     - `store.rs`: the re-export of `TargetOff` at `:19`, because `mod items` is private (`store.rs:14`; C6);
     - `store/teams.rs` and `store/workflow_uses.rs`, for `items_naming` only.
2. **No start path reads the target.** In the files below, the production text holds **no `assignee` in any case** (S3). That catches a field read, a destructuring and a renamed helper alike. Verified on 2026-12-18: none of these files holds the word in production code today (`tasks/phone_web.rs` holds it in its test module only, `:1763` and `:1905`).
   - `tasks.rs`, `tasks/engine.rs`, `tasks/orchestrator.rs`, `steprun.rs`, `grant.rs`, `ceiling.rs`;
   - `tasks/column_rules.rs` and every file under `tasks/column_rules/`;
   - `tasks/monitors.rs`, `plan.rs`, `tasks/reactions.rs`, `tasks/subtask.rs`, `tasks/api.rs`, `tasks/phone_ops.rs`, `tasks/phone_web.rs`;
   - every file under `runtime/`.
   - `monitor_parse.rs` is the one exception. Its production text holds exactly two `"assignee"` JSON keys of a tracker's ticket (`:128`), pinned by count, and no other `assignee`.
   The text of `struct ItemGate` (from its line to the next `}`) holds no `assignee`.
3. **No start, no decision.**
   - The bodies of `target_in`, `assignee_now`, `items_naming`, `team_name_in`, `use_label_in` and `role_name_in` hold none of `wfrun_start`, `execution_start`, `launch(`, `start_run`, `start_terminal`, `column_trigger(`, `refuse_`, `_decide(`, `_approve(`, `_reject(`, `ItemDecider::raw(` or `from_proven_key(`. Neither do `item_create`, `item_edit` and `item_target_check` of both files. A body runs from `fn name(` to the first line that closes at the indent of the `fn`.
   - `.lead` and `.members` are not read in `store/items.rs`.
   - The production `Decider` is pinned by the existing test of `tasks/switch.rs` (`PIN_BY` and `PIN_LITERAL` at `:1046-1047`, through `decider_uses`), which stays **unedited**: V2-5 adds no `Decider::by(` and no `Decider {`. The earlier count of four in `tasks/items.rs` was wrong (C10): a raw text count also matches the `impl` line and the return types. No new count is pinned.
4. **Caller pins (prod).**
   - `callers("items_naming")`: `[("store/teams.rs", 2), ("store/workflow_uses.rs", 2)]`.
   - `callers("team_name_in")`: `[("store/items.rs", 2)]` (`target_in` and `assignee_now`).
   - `callers("use_label_in")`: `[("store/items.rs", 2)]`.
   - `callers("assignee_now")`: `[("tasks/items.rs", 1)]` (in `label_each`).
   - `callers("role_name_in")`: `[("store/items.rs", 1)]`.
   - `callers("item_target_check")`: `[("tasks/items.rs", 2)]`.
   - `uses_naming` stays `("store/teams.rs", 5)`.
   - The `callers` closure of the V2-4 test is lifted to a module function so both tests use it.
5. **Self-test.** One fake offending line per finding kind feeds the scan:
   - a column word in `tasks/engine.rs`, written in upper case and with a line break;
   - `.assignee_target` in `tasks/column_rules.rs`, and `let WorkItem { assignee_target: x, .. } = i;` in `tasks/engine.rs`;
   - `AssigneeKind::Team` in `store/items.rs` (the V2-3 scan's finding);
   - `items_naming(` in `tasks/api.rs`;
   - `wfrun_start` inside a fake `target_in` body;
   - a third `"assignee"` in `monitor_parse.rs`;
   - the two cases of the cut above.
   Each gives exactly one finding. The real tree plus one fake file gives one.

**Edits to the scan lists of V2-1, V2-3 and V2-4.** The AC172 tests that create an Đội and a use and corrupt records by SQL live in a **new test file `tasks/assignee_tests.rs`**, declared from `tasks/items.rs` as `#[cfg(test)] #[path = "assignee_tests.rs"] mod assignee_tests;`. That file is added to:
- `TEAM_FILES` (`:1498`, from 9 to 10, with the comment "V2-5 (20.7): its tests make Đội and assign them");
- the teams SQL allow-list at `:1546`;
- `USE_FILES` (`:1656`, from 7 to 8);
- the use-table SQL allow-list at `:1686`;
- the `agent_defs` SQL lists at `:1262` and `:1265` (AC157 and AC164 corrupt a record).

No other list changes. **`store/items.rs` is in none of them** (C2):
- It reaches the three tables only through the bridges.
- It matches on `kind.as_str()`, never on the variant `AssigneeKind::Team`.
- Its own test module holds no test of V2-5: AC165 is in `tasks/assignee_tests.rs` (C4; `cut_page` is `pub(super)` in `tasks/items.rs:202`).

`tasks/audit_tests.rs`, `tasks/phone_web.rs` and `tasks/items_tests.rs` make an available agent through the **commands** (`role_save`, `agent_def_save`, `agent_def_move`), never by SQL on `agent_defs`. They name no Đội or use word, so they join no list (C8).
- The V1 scan of `tasks/items.rs:1598-1605` (writes of a Việc only in `store/items.rs`; the table made by step 28 only) holds as it is: step 37 is `ALTER TABLE`, which that scan does not match, and `tasks/assignee_tests.rs` is a test file, which `prod_sources` drops.
- The step tests of `store.rs` read the step count with `>=` (`:3550`, `:3572`), so no earlier step test changes.

### 20.8 Tauri forwarding (block B, `pty_host.rs`)

- `LinkCore::item_create` and `LinkCore::item_edit` first run `if a.assignee_target.is_some() { self.viec_ready(CAP_ITEM_ASSIGNEE)?; }` and then `self.viec(CAP_WORK_ITEMS, …)` as today.
- `viec_ready` runs `viec_local` first, so a remote host answers `not_local` before the cap is looked at.
- `viec_ready` gains one branch with the 19.3 text: "host này chưa có người nhận có kiểu; dừng các terminal rồi mở lại ikeTerm để chạy host mới" / "this host has no typed assignee yet; stop the terminals and open ikeTerm again to run a new host".
- `host_item_create` and `host_item_edit` (`:2143`, `:2155`) are unchanged.
- No frame leaves for a host that has `teams` and `workflow_uses` and not `item_assignee`, which is the one that would drop the link.
- A request without the key goes exactly as before. The `old(...)` tests at `:3112` stay unedited **except the one `ItemCreate` literal at `:3120`**, which A1 gives `assignee_target: None` (C13; AC180 is edited to say so).

### 20.9 Split (serial; one owner per file at a time)

**A1, rust-engineer: wire and pure.** It must build on its own.
- **Files:**
  - `host_proto/item.rs`: the three types, the constructors, `ASSIGNEE_MAX`, `assignee_text` and the three fields.
  - the `host_proto` re-exports;
  - `host_proto/msg.rs`: `CAP_ITEM_ASSIGNEE`, **not** listed in `hello` yet.
  - `host_proto/tests.rs`: the encode, decode and text tests of 20.3, and `assignee_text` over a 120-character name, a cut at a space, outer spaces, an all-space name and a control character.
- **Literals.** Every full literal gains `assignee_target: None`, the C3 lesson. All the `ItemCreate { … }` sites, counted on 2026-12-18:

| File | `ItemCreate` sites |
| ---- | ------------------ |
| `tasks/agent_runs_tests.rs` | 1 |
| `tasks/audit.rs` (test module) | 1 |
| `tasks/audit_tests.rs` | 8 |
| `tasks/column_rules/trigger_tests.rs` | 1 |
| `tasks/engine_tests.rs` | 1 |
| `tasks/item_view.rs` (test module) | 1 |
| `tasks/item_view_tests.rs` | 4 |
| `tasks/items.rs` (test `new_item`) | 1 |
| `tasks/items_tests.rs` | 1 |
| `tasks/phone_web.rs` (test) | 1 |
| `tasks/workflow_uses_tests.rs` | 1 |
| `host/tests.rs` | 4 |
| `pty_host.rs` | 2 |
| `src-tauri/tests/host_process.rs:969` (an integration test outside `src/`; C3) | 1 |

  - The literal sits inside a `#[cfg(target_os = "macos")]` test (`:936`), so it builds on the macOS leg only. A miss breaks only that leg's `clippy --all-targets`, and a Linux-only local run would not show it.
  - `ItemEdit` has no full literal: every site uses `..Default::default()`.
  - The `WorkItem { … }` literals, four: `cook` (`store/items.rs:180`, set to `None` here), `host_proto/tests.rs:895` and `:969`, and `pty_host.rs:3006`. The other grep hits are return types.
  - The `NewItem { … }` literals are A2's, because the field comes with A2. There are eight:
    - one production literal, `tasks/items.rs:267`;
    - seven in tests: `store/audit.rs:514`, `store/column_rules.rs:514`, `store/item_view.rs:639` and `:713`, `store/items.rs:654`, and `tasks/item_view.rs:405` (C3).
- **`is_false`:** `host_proto/workflow_use.rs:65` becomes `pub(super)`.
- **Check:** `cargo clippy --all-targets -D warnings`, `--lib host_proto`.
- **A1 and A2 land in one commit** (S5). The EM commits them together, so no build of A1 alone exists. A host of A1 alone would decode `assigneeTarget`, drop it, and not list the cap. Refusing the key in A1 was not chosen: that refusal is code A2 deletes at once.

**A2, rust-engineer: store, commands, guards, scans** (after A1).
- **Files:**
  - `store.rs`: step 37, `role_name_in`, the re-export of `TargetOff` at `:19`, and the step test.
  - `store/items.rs`:
    - the lenient read of the pair, the `SELECT`, the `INSERT`, and the `UPDATE` with its `CASE` flag (20.2);
    - `target_in`, `assignee_now`, `item_target_check`, `items_naming` and `TargetOff`;
    - `NewItem.target` and `ItemChange.target`.
    It holds no test of V2-5.
  - `store/teams.rs`: `team_name_in`, `TeamWrite::ItemNamed` and the two guard calls.
  - `store/workflow_uses.rs`: `use_label_in` with `UseLabel`, `UseWrite::ItemNamed`, the two guard calls and the doc comment.
  - `tasks/items.rs`: the order of 20.4, `still_assigned`, the `TargetOff` texts, `label_each` as a method with the resolution pass of 20.6, and the module line of `assignee_tests`.
  - `tasks/item_view.rs`: its two calls of `label_each` (`:94`, `:106`).
  - `tasks/teams.rs` and `tasks/workflow_uses.rs`: one arm each, plus the doc comment.
  - `tasks.rs`: `ItemsState`.
  - `server.rs`: the cap in `hello` after `CAP_WORKFLOW_USES`.
  - `host/tests.rs`: the caps lists at `:1877` and `:2879-2880` (and the message at `:2882`), and the AC179 extension (C14).
  - **new** `tasks/assignee_tests.rs`.
  - `tasks/items_tests.rs` (AC173, which loops its private `NOT_DESKTOP`).
  - `tasks/audit_tests.rs` (AC176, the `item.edit` part and the create row only; the refused-delete clause is tested in AC167 and AC168; C8).
  - `tasks/phone_web.rs` (AC174, the phone part).
  - `tasks/api.rs`, test module only (AC174, the decode of a `RunAsk` body with `assigneeTarget`; `RunAsk` is private at `:197`; C7).
  - `tasks/agent_defs_tests.rs` (20.7: the cut fix and the exact list edits named there).
  - The eight `NewItem` literals of A1's list: `target: None`.
- **The EM, in the same commit as A2** (`design.mjs` needs the frame or row with the FRD entry):
  - `docs/frd/08-host.md`, list line after line 30: `- Người nhận có kiểu của Việc: khóa \`assigneeTarget\` của \`item.create\` và \`item.edit\` (agent, Đội hoặc cách dùng quy trình), năng lực \`item_assignee\`, bước kho 37 (FR-H17).`
  - Section `### FR-H17. Người nhận có kiểu của Việc (V2-5, IKE-344)` before `## Giới hạn`:
    > Spec: `docs/v2-agent-definitions-spec.md` mục 19 (AC153 đến AC186) và 20. `PROTO` vẫn là 1; không thêm lệnh, không thêm mã lỗi. V2-5 chỉ có phía host: không có màn hình, không có người gọi ở Desktop (V2-7, V2-8).
    >
    > - `item.create` và `item.edit` nhận thêm khóa tùy chọn `assigneeTarget` (loại `agent`, `team` hoặc `use`, kèm mã) dưới năng lực `item_assignee`, chỉ Desktop đã chứng minh. Bước kho 37 thêm hai cột trống trên Việc và nâng sàn lên 37 (một chiều).
    > - Khi mục là mới trong lần ghi: agent phải Sẵn sàng; Đội chỉ cần tồn tại; cách dùng phải tồn tại và, với quy trình của ikeTerm, quy trình đó còn. Kiểm và ghi trong cùng một giao dịch; mục giữ nguyên thì không bị kiểm lại.
    > - Host ghi chữ người nhận cũ bằng tên mục lúc giao, cắt ở 80 ký tự, để Desktop cũ vẫn đọc được; đổi tên về sau không sửa chữ này. Chữ gõ tay khác chữ đang lưu thì xóa phần có kiểu; chữ trùng thì giữ.
    > - Câu trả lời của Việc mang tình trạng hiện tại của mục (trạng thái agent, không còn bản ghi, quy trình không còn), tính lúc đọc, không lưu.
    > - Giao Việc không bắt đầu gì ở bất kỳ trạng thái nào và không cho mục quyền nào; không đường bắt đầu nào đọc người nhận.
    > - Không xóa được một Đội hoặc một cách dùng khi còn Việc giao cho nó, bất kể trạng thái của Việc.
    > - Không thêm loại sự kiện; `item.edited` chỉ nêu tên trường; đổi người nhận không ghi dòng kiểm toán.
    > - Lớp chuyển tiếp Tauri (`host_item_create`, `host_item_edit`): trả `host_too_old` mà không gửi khung khi yêu cầu có `assigneeTarget` mà host không có năng lực `item_assignee`.
  - The `docs/design/manifest.js` row after `:351`: `["frd/08-host", "FR-H17", "the typed assignee of a Việc (the assigneeTarget key of item.create and item.edit, the item_assignee cap, the two delete refusals, store step 37) lives on the host with no screen of its own: V2-5 has no Desktop caller; the screens come with the Agents steps of the V2 phase (docs/v2-agent-definitions-spec.md)"],`
  - Then `node --experimental-strip-types scripts/design.mjs --flows`.
  - No backticked name in these lines has three underscores (`frd.mjs:158`), and no command is new (`frd.mjs:143`).
- **Check:** `--lib items`, `--lib assignee`, `--lib teams`, `--lib workflow_uses`, `--lib agent_defs` (the V2-4 scans run with the widened cut), `--lib store::tests`, `--lib audit`, `--lib phone_web`, `--lib api`, `--lib item_view`, `--lib switch` and clippy (both lines); the two docs checks.

**B, rust-engineer: the forwarding guard, `pty_host.rs` only** (after A1; it shares no file with A2 and may run beside it). It covers 20.8 and the AC180 and AC181 tests. Check: `--lib pty_host`, clippy.

**E, the EM, at the end:**
- AC183: `git diff --stat`.
- AC184 (b): `docs/guide/02-kien-truc.md`, the glossary row at `docs/v0-1-glossary-spec.md:44`, `node scripts/glossary.check.mjs`.
- AC185: `node scripts/release-steps.check.mjs --self` and the run on the tree.
- `HANDOFF.md`, Linear.
- code-reviewer on every block. security-reviewer once on A2+B (19.9).

### 20.10 Where this section changes the spec

- **AC176 cannot be built for `item.create` as written.**
  - Every create takes `audit_signer(Class::Refused)` and writes `item.created` (`tasks/items.rs:280-285`, `store/items.rs:283`). So a create is refused on an unusable key and writes one row, with or without an assignee.
  - AC176 now says: an `item.edit` whose only change is the assignee writes no row, asks no key and passes on an unusable key; a create with a typed value writes the same one `item.created` row as one without, which holds no target.
  - Edited in place.
- **AC182: "about fifteen" literals is about thirty.** They are listed in 20.9 A1 and edited by A1, not with the step. Edited in place.
- **AC155: the decode cases are tested at serde level inside the one named test of 20.11.** That gives one named test per criterion. A1's encode and decode tests in `host_proto/tests.rs` (20.3) are additional wire tests and are not AC155's check. The phrase "in `host_proto/tests.rs`" and the check "one Rust test per refusal and one decode test per key" become "one table-driven Rust test". Edited in place.
- **19.3 "What the answers say" gains one sentence:** a stored pair that does not read (an unknown kind word, one column set, an id of a bad shape, a non-text value) answers `{unreadable: true}` with no kind or id, and the old text as stored. It is never a failed read. Edited in place.
- **19.3 "What the text is" gains one sentence** (revised after the reviews): a name is one that cannot be read when it is empty once trimmed, holds a control or hidden format character, or is stored in a value that is not text, or when its Role row does not parse. A new target with such a name is refused with its kind's text: an agent "not available", an Đội "no such Đội", a use "cannot be used". Edited in place.
- **Revised after the reviews:**
  - **19.3, store paragraph, and D71 (S7).** "This is a chosen default, not one the rule above `MIGRATIONS` forces" becomes "forced by the rule above `MIGRATIONS`: the two delete guards read the new columns, and those columns are inputs of a link guard (`store.rs:46-47`)". The reason given for the older host stays. Edited in place.
  - **AC170 (C12).** "a counter on the start functions" becomes "`join_triggers` after each write (`tasks/column_rules.rs:349`, which waits without a poll), with a move under the same rule shown to fire first". Edited in place.
  - **AC180 (C13).** "the existing `old(...)` tests of `pty_host.rs` are unedited" becomes "unedited except the `ItemCreate` literal of AC182". Edited in place.
  - **AC179 (C14).** `host/tests.rs:3072` becomes `:3155` in AC179, 19.2 and 20.6. Edited in place.
- Nothing in sections 1 to 18 changes beyond 19.6. The decisions in `PLAN.md` section 6 are unchanged.

### 20.11 Tests by criterion (one named test each; file under `src-tauri/src/host/` unless said)

| AC | Test | File |
| -- | ---- | ---- |
| AC153 | `step_37_adds_two_empty_assignee_columns_to_every_old_viec_and_raises_the_floor` | `store.rs` |
| AC154 | `a_typed_assignee_of_each_kind_is_set_replaced_and_cleared_and_every_read_answers_it` | `tasks/assignee_tests.rs` |
| AC155 | `a_typed_assignee_of_a_bad_shape_or_beside_the_text_is_refused_before_any_read_and_a_bad_key_does_not_decode` | same |
| AC156 | `a_viec_holds_exactly_one_assignee_after_each_of_the_25_ordered_writes` | same |
| AC157 | `an_agent_new_in_the_write_must_be_available_and_every_other_state_is_refused` | same |
| AC158 | `a_team_needs_only_to_exist_whatever_its_lead_and_members` | same |
| AC159 | `a_use_must_exist_and_an_iketerm_use_needs_its_workflow_while_a_repo_use_passes` | same |
| AC160 | `a_kept_target_is_not_checked_again_and_a_resend_refreshes_the_text_only_when_the_name_reads` | same |
| AC161 | `a_change_of_the_target_in_the_window_refuses_the_write_and_leaves_the_viec_as_it_was` | same |
| AC162 | `the_text_is_the_name_trimmed_cut_at_80_characters_and_trimmed_again_and_a_rename_rewrites_no_viec` | same |
| AC163 | `an_older_desktops_text_clears_the_typed_value_unless_it_equals_the_stored_text` | same |
| AC164 | `the_answer_shows_the_target_as_it_is_now_and_the_viec_row_stays_byte_equal` | same |
| AC165 | `a_page_of_200_typed_viec_fits_one_frame_and_reads_each_distinct_target_once` (statements of `assignee_now` counted with `conn_for_tests().trace_v2`; C4) | `tasks/assignee_tests.rs` |
| AC166 | `no_command_leaves_a_typed_assignee_naming_a_record_with_no_row_except_the_sealed_draft` | `tasks/assignee_tests.rs` |
| AC167 | `a_team_a_viec_names_is_not_deleted_in_any_status_and_the_use_text_comes_first` | same |
| AC168 | `a_use_a_viec_names_is_not_deleted_in_any_status_and_its_save_is_never_refused_for_it` | same |
| AC169 | `no_command_but_the_two_deletes_answers_differently_for_an_assigned_record` | same |
| AC170 | `assigning_in_any_status_starts_nothing_and_changes_no_table_but_the_viec` | same |
| AC171 | `a_start_of_a_typed_viec_by_hand_or_by_a_column_rule_equals_the_start_of_an_untyped_one` | same |
| AC172 | `the_typed_assignee_is_named_only_by_its_files_read_by_no_start_path_and_calls_no_start`, with its self-test `the_assignee_scan_catches_a_fake_offending_line_of_each_kind` | `tasks/agent_defs_tests.rs` |
| AC173 | `only_the_proven_desktop_sets_a_typed_assignee_and_a_key_removed_during_the_wait_writes_nothing` (assigns an agent only, so the file names no Đội or use word) | `tasks/items_tests.rs` |
| AC174 | `the_phone_reads_only_the_seven_fields_of_a_viec_and_no_canary` (extended: a typed target, an agent, with a canary name), and the decode case `an_api_run_body_with_a_typed_assignee_does_not_decode` (C7) | `tasks/phone_web.rs`; the decode case in the test module of `tasks/api.rs` |
| AC175 | `the_item_events_hold_the_data_of_before_and_name_no_target` | `tasks/assignee_tests.rs` |
| AC176 | `an_assignee_edit_writes_no_audit_row_asks_no_key_and_passes_with_an_unusable_key` (agents only; the refused-delete clause is asserted in AC167 and AC168; C8) | `tasks/audit_tests.rs` |
| AC177 | `a_canary_in_a_target_name_or_id_reaches_no_event_log_line_audit_row_or_error` | `tasks/assignee_tests.rs` |
| AC178 | `the_typed_assignee_adds_one_cap_one_optional_key_each_and_no_command` | `host_proto/tests.rs` (A1; `hello` in A2 through the caps lists of `host/tests.rs`) |
| AC179 | `an_old_desktop_against_a_new_host_keeps_working` (extended) | `host/tests.rs` |
| AC180 | `a_typed_assignee_is_sent_only_to_a_local_host_that_lists_item_assignee` | `pty_host.rs` |
| AC181 | `a_new_desktop_against_an_old_host_keeps_working` (extended with a `teams` and `workflow_uses` host) | `pty_host.rs` |
| AC182 to AC186 | review, EM and CI checks, as written | none |

**Two store-level guard tests that call the guards directly (lesson), in `tasks/assignee_tests.rs`, which is in the V2-3 and V2-4 scan lists.** In `store/items.rs` they would name `team_delete` and `use_delete`, which are record words.
- `items_naming_answers_whether_a_viec_names_the_record_and_reads_a_broken_pair_as_naming_nothing`;
- `the_team_and_use_deletes_refuse_inside_their_transaction_while_a_viec_names_the_record`. It calls `r.t.store.team_delete` and `r.t.store.use_delete` directly, past the pre-check, with the pair set through `r.t.store.item_edit`.

**Three more named tests from the reviews, in `tasks/assignee_tests.rs`:**
- `a_target_record_that_does_not_read_never_fails_a_move_a_cancel_a_close_a_link_or_a_rule_start` (S1). With a Việc given to an agent, `agent_defs.version` is set to a text by SQL, so `reads_in` fails. Then:
  - `item.move`, `item.move` to Đã hủy, `item.close` and `item.link` each pass;
  - a column-rule start passes, after `join_triggers`;
  - each answer shows `assigneeTarget: {unreadable: true}`;
  - `item.get` and `item.list` pass too.
- `an_edit_of_another_field_leaves_a_pair_that_does_not_read_byte_equal` (C5). A pair is broken by SQL; then a title edit, a labels edit and a same-text assignee write are made, and each leaves both columns byte-equal.
- `a_name_with_a_hidden_format_character_is_a_name_that_cannot_be_read` (S4). A Role name and a workflow name holding U+202E, set through SQL:
  - as a new target, each is refused with its kind's text;
  - as a kept target, a resend keeps the stored text.

**Test rules for every new test:**
- **Closed sets are looped state by state,** with an exhaustive `match` that fails to build when a variant is added:
  - `AgentState` with an unknown word and broken JSON (AC157, AC164);
  - `ItemStatus`, all six (AC167, AC168, AC170);
  - `AssigneeKind` (AC154, AC170);
  - the five `TargetOff` (AC157 to AC161).
- **Background effects are waited on, with no poll** (C12):
  - AC170 calls `join_triggers` (`tasks/column_rules.rs:349`) after each write, then dumps the tables.
  - In the same test a move under the same rule is shown to make a run after `join_triggers`. Only then is the "nothing" of an assignment trusted.
  - No counter on a start function is added: A2 has no seam for one.
- **Runs are ended or hung first.** Before any table dump or row compare of AC170, AC171 and AC164, every run is ended, or hung with `HANG` and compared after the hang is reached.
- **No platform literal.** AC171's Task and snapshot compares mask `fenced` with the `masked` helper of `engine_tests.rs:2381` (C14) and read paths through the helpers, never a written separator.
- **A deadline on every socket read.** In AC179, AC180 and AC181, "no frame heard" is a read with a deadline, never a blocking read.
- **AC161 places its change through the `ItemsState` hook,** and checks the "nothing in the window" case too.

### 20.12 Security (for `security-reviewer`; flag: yes, as 19.9 says)

- **The typed value opens nothing.** No start, Grant, ceiling, folder, budget or decider reads it (20.1 decision 11, 20.7 scans 2 and 3). The lead of an Đội is never read: `team_name_in` selects the name only.
- **A label never blocks a stop (S1).** The store's row reads stay raw. The state is resolved only where an answer is built, by `assignee_now`, which cannot fail. So a record broken by SQL never fails a move, a cancel, a close, a link or a rule start.
- **No hidden text (S4).** A derived name with a control or hidden format character is refused, so no bidirectional override reaches the Việc's text from a name stored by SQL or by an older build.
- **The floor raise is forced (S7)**, not chosen: 20.1 decision 9.
- **Who can set it:**
  - `item.create` and `item.edit` stay `Need::Desktop`.
  - `item_check(by, false)` runs first, and again before the write: after the signer on a create, under the start lock on an edit.
  - The `ItemsState` hook is `#[cfg(test)]` only.
- **Nothing leaks:**
  - No event, audit row, log line or error carries a kind, an id or a name.
  - The `TargetOff` texts are fixed and carry no value, and the `Err(String)` sentinels are the same fixed texts.
  - The derived name goes only into `work_items.assignee`, which V1 already keeps out of every event and log.
- **Bounds:**
  - The id is checked for shape before any read.
  - Every SQL value is a bound parameter.
  - A page answer grows by at most about 150 bytes per Việc, inside `cut_page`.
- **Stated, not closed:**
  - the S8 re-created Role (19.9);
  - a stale text after a rename (Q22);
  - a closed Việc that blocks a delete without saying which (Q24);
  - no secret-shape check of a Role name (19.9; review S8: kept as is).
- **Handed over to V2-8 (S6):** nothing ties a target to the Việc's repo. A Việc of repo A may name a use of repo B, or a repo use whose file name then becomes the Việc's text. It is a label with no power. V2-8, which acts through the assignee, must check that the target fits the Việc before it acts.

### 20.13 Risks

1. **A1's literal churn.** About 30 `ItemCreate` sites in 14 files, plus the wire literals. One that is missed breaks the build of every later block, which is the C3 mistake again.
   - A1's check is `clippy --all-targets`, and the table in 20.9 is the list to tick.
   - The literal in `tests/host_process.rs` builds on the macOS leg only, so a Linux-only local check misses it.
2. **The sentinel strings.** A typo between `TargetOff::text` and `from_text` turns a refusal into `Internal`. The loop over the five `TargetOff` (20.11) catches it.
3. **The read cost under the store lock.** It is at most one statement per distinct target on a page (two for a use), in one `assignee_now` call. A board of 200 Việc given to 200 different uses is the worst case. It is bounded by the record caps, and AC165 counts the one-target case.
4. **The widened cut (S2).** Fixing `without_test_module` makes the V2-4 scan read about 2730 more lines of `tasks.rs` and every file with a top-of-file test module. A V2-4 finding that the narrow cut hid may surface in A2. If one does, it is a real finding, and A2 reports it rather than narrowing the cut again.
5. **Floor 37.** An older host runs terminals only, and the Dev store must be backed up before the Dev app opens it (D71). A release of V2-4 without V2-5 stays possible: the cap is separate.
6. **Q24's cost.** An Đội with many closed Việc must be cleared Việc by Việc, and nothing lists them until V2-7.
7. **A new test file (`tasks/assignee_tests.rs`) in five scan lists.** It is a test file, so it is read by no production scan. The lists name it explicitly, so a production file never rides on the exemption.

### 20.14 Revision log (2026-12-18, after the security and code design reviews)

Each claim was checked against the code (read only). Every one holds, except the parts marked below.

| Id | Claim | Result | Where |
| -- | ----- | ------ | ----- |
| S1 | Target reads inside `get` would make a label fail a move, a stop, a close, a link or a rule start | Holds (`store/items.rs:282-392`, `reads_in` strict at `agent_defs.rs:157`, `column_rules.rs:366`). `get`/`list_in` stay raw; resolution moves to `label_each` through `assignee_now`, which cannot fail; new S1 test | 20.2, 20.6, 20.11, 20.12 |
| S2 = C1 | `without_test_module` cuts `tasks.rs` at `mod items_tests;` | Holds (`tasks.rs:23-24`). The cut skips one-line `mod x;`; anchors asserted; self-test case | 20.7 |
| S3 | Ban the substring `assignee` in start-path files; add `monitor_parse.rs` | Holds for the start-path files: none holds the word in production code. **Partly wrong for `monitor_parse.rs`**, which holds it today as a tracker's JSON key (`:128`, two occurrences). It is pinned by count instead of banned | 20.7 |
| S4 | Refuse hidden format characters in the derived text | Holds (`team::hidden`, `host_proto/team.rs:173`) | 20.1 decision 7, 19.3, 20.11 |
| S5 | A1 alone drops the key | Holds. A1 and A2 land in one commit | 20.9 |
| S6 | No tie of a target to the Việc's repo | Holds. Stated as a handover to V2-8 | 20.12 |
| S7 | The floor raise is forced | Accepted (`store.rs:46-47`, "inputs of such a guard"). 19.3 and D71 edited | 20.1 decision 9, 20.10 |
| S8 | No secret-shape check of a Role name | Kept, no change | 20.12 |
| C2 | `AssigneeKind::Team` trips the V2-3 scan in `store/items.rs` | Holds (`record_words` holds `Team`). The code matches on `kind.as_str()`; the file stays off `TEAM_FILES`; self-test case | 20.1 decision 6, 20.7 |
| C3 | Literals missed | Holds: `tests/host_process.rs:969` (inside a `cfg(target_os = "macos")` test at `:936`) and `tasks/item_view.rs:405`. The `NewItem` count is eight with the production one | 20.9 |
| C4 | AC165 cannot sit in `store/items.rs` | Holds (`cut_page` is `pub(super)`, `tasks/items.rs:202`). Moved; counted with `conn_for_tests().trace_v2` | 20.6, 20.11 |
| C5 | An edit rewrites a pair that does not read as NULL, NULL | Holds (`store/items.rs:313-316`). Written only on a decided change, with a `CASE` flag; test added | 20.2, 20.4, 20.11 |
| C6 | `TargetOff` needs a re-export through private `mod items` | Holds (`store.rs:14`, `:19`). `store.rs` allowed in scan 1 and in A2 | 20.7, 20.9 |
| C7 | `RunAsk` is private to `api.rs` | Holds (`api.rs:197`). The decode case moves to `api.rs`'s test module, which A2 owns | 20.9, 20.11 |
| C8 | AC176's delete clause and SQL on `agent_defs` would trip scans | Holds. The clause stays in AC167 and AC168; agents are made through commands | 20.7, 20.9, 20.11 |
| C9 | No `Ord` on `text_enum!`; `is_false` is private | Holds (`workflow_use.rs:65`). Keys are on `as_str()`; `is_false` becomes `pub(super)` | 20.3, 20.9 |
| C10 | The count of four for `Decider {` is wrong | Holds. The pin is dropped; the existing `PIN_BY` and `PIN_LITERAL` of `tasks/switch.rs:1046-1047` hold it, unedited | 20.7 |
| C11 | `team_name_in` contradicts itself; a blob name is a DB error | Holds. It reads the name only, leniently; each bridge's "unreadable" is defined | 20.1 decision 6 |
| C12 | AC170's counter has no seam | Holds. `join_triggers` (`column_rules.rs:349`), with no poll; AC170 edited | 20.11, 20.10 |
| C13 | AC180 says unedited, but AC182 edits `:3120` | Holds. AC180 says "except the literal" | 20.8, 20.10 |
| C14 | Stale line references | Holds. `host/tests.rs` lines are now 1877, 2879-2880 and 3155; the `fenced` mask is `masked` at `engine_tests.rs:2381` | 20.9, 20.10, 20.11 |

**The sentence on the read of target states, restated for the new place:** where an answer is built (`label_each`), the distinct pairs of the page are resolved once each, under one connection lock, by `assignee_now`, which cannot fail. C4's count (`trace_v2` on that call) and C9's map key (`as_str()`) both fit it.

### 20.15 As built (EM, 2026-12-19, after the build reviews)

- **AC166:** the tombstone cap only refuses (`Full`) and deletes nothing, so it is not run as a delete; the production `DELETE FROM agent_defs|teams|workflow_uses` sites are pinned by count in the AC172 scan instead. 20.10 reads so.
- **AC179 and AC181:** the typed half of AC179 (`host/tests.rs`) and the `teams` + `workflow_uses` host of AC181 (`pty_host.rs`) are new tests beside the named ones; AC181 is also added to `a_new_desktop_against_an_old_host_keeps_working`. 20.11 reads so.
- **AC182:** `step_30` in `store/items.rs` reads the title by SQL, because `item_get` now reads the step-37 columns; the old test is otherwise unedited.
- **AC171:** compares the Grant, snapshot, settings and runtime request; it does not use `masked` (private to `engine_tests`).
- **AC172:** the scan cut closes an inline test module at a `}` line not followed by an indented line (not by counting braces); about 27 self-test cases; a function that holds the typed value and is not pinned is a finding.
- **An unreadable use row** answers `kind`, `id` and `unreadable` (as 20.3 says).
- **Not run:** `cargo fmt --check` (the `rustfmt` component is not installed here), `tests/host_process.rs`, e2e, Windows and Linux (CI).
- **After the delta review (2026-12-19):** the AC172 scan now also needs each pinned name defined exactly once in its file, pins the callers of the four `AssigneeNow` constructors to `store/items.rs`, matches the column words case-insensitively and bans `{SELECT}`, `Pair` and `.pair` outside the pinned functions, accepts `} // mod x` at the end of a test module and panics when the cut span holds a column-0 `fn`, `impl` or `pub` line, and fails (does not skip) when a listed file, function or `struct ItemGate` is missing. An unreadable record of any of the three kinds answers its kind and id with `unreadable`. The scan is a tripwire, not a proof: three review rounds each found a new way round it, and the EM (advisor, on the PM's delegation) stopped the loop here. A future reader of `assignee_target` on a start path must be caught in review, not only by the scan.

## 21. Step V2-6 in full: the Desktop edits agent definitions

**Status: decided, designed in section 22.** Written 2026-12-19 by the analyst for IKE-346. The five questions (Q26 to Q30, 21.11) were decided "a" each (`PLAN.md` section 6, "V2-6 Q26 a … Q30 a"); the criteria below are written for the recommended option of each and say where an answer changes them. Sections 1 to 20 are not edited, except one pointer in the V2-6 row of 3.1; 21.6 lists every sentence of them that this step changes. Criteria are numbered AC187 to AC221 (35; AC220 and AC221 were added with the design reviews, 22.12). **Finding that shapes the step (21.2, Q26): the Role editor of the Desktop edits the Desktop's own copy of a Role, not the Role the host holds, and a definition belongs to the host's Role.**

### 21.1 Goal

The owner sets the limits of an agent from the Roles screen: what it may be allowed at most, what a lần chạy may spend, the runtime, and when it is Sẵn sàng. The screen shows the limit **the host enforces**, never a copy of its own, keeps the six stored-only fields apart in "Chưa dùng", and says **before** a change that it puts an available agent back to Tạm dừng and voids the rules that use the Role. The same step pays three debts the host steps left to the Desktop: the Desktop sends `approvalHash` when it approves a monitor rule, the Việc card says what `agent_off` and `agent_ceiling` mean, and a name is NFC-normalised before it is sent. The plan's words are "Role becomes a versioned Agent Definition with a permission ceiling and a budget" (3.1, ticket table). Why now: V2-1 to V2-5 are built and every one of them has no caller; a ceiling nobody can set limits nothing, and V2-7 and V2-8 stand on the same agent list.

### 21.2 Today (read in this session; nothing was compiled or run)

- **The Role editor edits the Desktop's own file.** `RoleEditor` (`src/components/settings/FrameworkPanel.tsx:329`) saves through `saveRole` (`:141-147`) into `useFramework.save` (`src/lib/useFramework.ts:70-81`), which writes `framework.json` in the Desktop's data folder (`framework_save`, `src-tauri/src/library.rs:450-452`). Its fields are name, summary, instruction, inputs, outputs, done, model, effort, MCP, skills and keys (`:369-442`); it has no limit, version or availability. It is one card with a dirty-draft guard (`useDraft`, `:359`; `confirmLeave`, `:134-135`).
- **The host holds its own Roles, handed over once.** The first time this machine's host holds no workflow, the Desktop sends it the Framework (`framework_import`, `src/lib/useWorkflowRuns.ts:155-171`; `hostImport` keeps every Role id, `src/lib/workflows.ts:80-99`); the host refuses it once it has workflows (`host/tasks/workflows.rs:237-245`). `docs/frd/03-framework.md:391-392` says so: "the shipped workflows are imported once". A run is started by workflow id (`useWorkflowRuns.ts:334-337`); `runArgs` (`src/lib/workflows.ts:146-156`) sends the id, the task, the folder and the repo-agent bindings, **never Role text**, so it uses the **host's** Roles. The three Tauri commands that write a host Role, `role_save`, `role_list` and `role_delete`, are registered (`src-tauri/src/lib.rs:350-352`; `pty_host.rs:866-876`, `:1605-1616`) and **no `.ts` or `.tsx` file calls them** (a search of `src/` for the three names finds none). So after the import a Role edited, added or deleted in the editor does not reach the host. Not checked: whether another path I did not find moves a Role to the host (21.2 "Not checked"); the architect confirms (answered in 22.1 decision 2).
- **A definition needs a host Role.** `agent_def.save` answers `NotFound` for a Role the host does not have (AC3); the content hash binds the host's Role and its definition (4.2), not the Desktop's copy. `role.save` on the host raises the version of a record that exists (AC5) and, because the whole Role is in the hash, voids the rules that use it today (4.2, "The Role's own fields keep the effect they have today").
- **The forwards exist and have no caller.** `host_agent_def_list`, `host_agent_def_save` and `host_agent_def_move` (`pty_host.rs:2226-2238`, wrappers `:723-734`) answer `host_too_old` on a host without the cap `agent_defs` and `not_local` for a remote host, as `{ code, message }` (`HostError`, `:93-96`). `host_status` has **no flag for `agent_defs`** (`HostStatus`, `:1479-1499`), and this step may not edit `src-tauri/`, so the Desktop learns the cap only from the `code` of its own call. The answers are the types of 12.4 and 14: `AgentDefsOk { agents, fields, unreadable }`, `AgentDefOk { agent, fields }`, `fields` being `{ name, bound }` for each of the 15 paths (`agent_def.rs:132-148`). No `src/lib/agentDefs.ts` exists (12.4 proposed it).
- **The approval of a monitor rule sends the id only.** `approveRule` (`src/lib/hostMonitors.ts:307-310`) calls `host_monitor_rule_approve` with `id`; its only caller is the button at `src/components/HostMonitorList.tsx:157-159`. The type `HostMonitor` (`hostMonitors.ts:21-50`) has no `approvalHash`, though the host sends it (`host_proto/msg.rs:719`). The forward takes `approval_hash: Option<String>` and drops it for a host without the cap `monitor_rule_hash` (`pty_host.rs:473`, `:1707`). A column rule already sends its hash (`useColumnRules.ts:129`).
- **The card has no word for the two reasons.** `REASONS` (`src/lib/columnRules.ts:69-82`) lists twelve words; `reasonWord` (`:86-113`) says "host không bắt đầu được lần chạy" for any other. The Rust test `ac71_the_desktops_list_of_reasons_names_no_word_the_host_cannot_send_and_shows_a_line_for_each_word_it_knows` (`host/tasks/agent_runs_tests.rs:1671-1686`) reads that file as text: a listed word must be a word the host sends and must have its own `case "<word>"` line.
- **Names are not normalised.** The only `normalize(...)` calls in `src/` fold accents for search (`NFD`); none produces NFC. The host does not normalise either (16.1 decision 9; AC80 stated limit).
- **Tests.** Playwright mock: `e2e/mock.ts:1269` (`host_monitor_rule_approve`); the Role editor is exercised in `e2e/app.spec.ts` (ten matches of its labels). The pure check of the framework is `src/lib/framework.check.ts`; there is no `hostMonitors` check file.

**Not checked.** The ticket IKE-346 itself; whether any path other than `framework_import` moves a Role to the host (a search of `src/` and `lib.rs`, not a trace of every start); how many Roles ship (`SEED_ROLES`, `src/lib/frameworkSeed.ts:22`, not counted) and what their text says; `useDraft` and `confirmLeave` internals; the Settings container that mounts `FrameworkPanel`; the rendering of the card (`ColumnRuleBox.tsx`) beyond the `REASONS` list; `docs/framework.html` and the design frames of the Role flows (`docs/design/manifest.js:111-116` lists six); `src/lib/en.ts`; the remote-host path of Roles; whether the Desktop can list the rules that use a Role (it cannot ask the host: no command exists, and none may be added here). Windows and Linux were not run.

### 21.3 What changes (behaviour, in the form "what", never "how")

**Where the definition is edited.** In the Role editor, as part of the Role the owner has open. It appears only on **this machine's host with the cap `agent_defs`**. The Desktop learns that from the answer of the list it asks when the screen opens: an answer is a list; the codes `host_too_old` and `not_local` give the **old Roles screen, unchanged and with no message** (4.3: "shows no error"); the decision is made on the `code`, never on the message. **Every other code** (`no_host`, which the Desktop uses for "no host, or the link is lost", `proto_mismatch`, `internal`, any other) shows one line in the definition section ("không đọc được định nghĩa") with a retry, and leaves the Role form usable: a host that is only down must not look like a host without the feature (D73).

**Which Role (Q26).** A definition belongs to the host's Role with the same id (21.2). For each Role the editor shows where the two copies stand: **on the host and equal**, **on the host and different** (the Desktop's text is not the one that runs) or **not on the host**. "Equal" is judged on **the form that would be sent**: the Role as `hostImport` shapes it (an empty model or effort is none) with the name trimmed and in NFC; a Role the owner never changed since it was sent never reads "different" because of that shaping. The definition section works only for a Role the host holds; for the others it says so and offers nothing that would send a definition. Under the recommended answer, **a Role reaches the host only when the owner presses a button for it**, never by saving the Role form: the button says first that the host's Role changes at once, raises the version of any definition and voids every rule that uses the Role. Under the other answers see Q26.

**What is shown, and by whom.** The values of a definition on the screen are **the values of the host's last answer**, re-rendered: sorted and de-duplicated as the host stores them, the state the host answered (five words, `configured` being the host's reading), the version and the time of the last availability change. The Desktop keeps no list of limits, of tool words or of valid values; the fields are grouped by the host's `fields[].bound`:
- **Trần quyền và ngân sách** (bound): the runtime, the ceiling (run modes, permission modes, model, allowed tools, never-allowed tools) and the budget (turns, cost, seconds). **An empty list means nothing**: no tool is allowed; it is never shown as "no limit". The budget is **per lần chạy**, not per quy trình; an unset budget value says that no cap is set for it. Tool words are compared by the host letter for letter; the screen does not judge them. The screen makes **no claim** that a tool list or a read-only mode keeps a run inside a folder (4.2, 4.7; IKE-335).
- **A summary "Agent được phép"** under the state: the bound fields only, as the host holds them. A run is still cut by its Grant and its own settings, and the summary says so in one line.
- **Chưa dùng** (not bound): the six stored-only fields (system prompt, rules, memory, delegation, output contract, evaluation), in one group that is **collapsed** whenever the section opens, with the sentence of 4.2: "Lưu sẵn cho bước sau. Host chưa đọc, chưa giới hạn gì." They are **never** in the summary. The words "giới hạn", "chặn" and "cấm" appear in the group **only inside that one sentence**; no label, hint or count of a field uses them (the narrowing of the rule of 4.2 line 166 is D75).
- A path the host lists and the Desktop has no label for is shown read-only in the group its flag names, by its path (D82); the Desktop never moves a field between groups.

**Before a change (the notice).** The notice depends on the state the host last answered and on what the owner changed:

| What the owner changes | State now | Notice before the save |
| ---------------------- | --------- | ---------------------- |
| a bound field (any change, a narrowing included; Q3) | Sẵn sàng | the agent goes back to Tạm dừng, and every rule that uses the Role loses its approval |
| a bound field | Tạm dừng | every rule that uses the Role loses its approval; the agent stays Tạm dừng |
| a bound field | Nháp, Đã cấu hình | none (a record not in force binds nothing) |
| the six stored-only fields, a list reordered, a value put back equal | any | none |
| the **first save** of a new definition (version 0) | no record | from that save on, **no workflow that uses the Role starts a lần chạy, and no rule that uses it runs**, until the agent is Sẵn sàng (Q8 = a, 13.3: a Nháp or Đã cấu hình record refuses the whole start; the Role has run as today until now); no command removes a record, so the Desktop cannot undo the save |
| the first move to Sẵn sàng (from Đã cấu hình) | Đã cấu hình | every rule that uses the Role loses its approval (AC17) |
| a move to Sẵn sàng from Tạm dừng | Tạm dừng | none (the limits were in force already) |
| pushing the Role to the host (Q26 a) | any | the Role on the host changes now; the version rises; rules that use the Role lose their approval; a Sẵn sàng agent **stays** Sẵn sàng and its next start uses the new text (a Role's own fields never pause, 4.2) |

**A void heals by itself** (`monitors.rs:270-275`, AC18): a rule voided by a change runs again **with no click** when a later push or save puts the content back exactly to the one it was approved on. Every notice that says rules lose their approval says this too: "Các quy tắc dùng Role này sẽ mất duyệt; nếu nội dung trở về đúng bản đã duyệt, quy tắc đó chạy lại mà không hỏi." This holds for monitor rules and column rules alike (`host/tasks/column_rules.rs:300-309`). (An agent a change paused stays Tạm dừng: a start for a paused agent is refused with the word `agent_off`, `agent_defs.rs:112`, until it is Sẵn sàng again.)

The notice names **no rule and no count**: the host has no command that says which rules use a Role and none may be added here (D80). It is visible beside the field as soon as the owner touches it. Whether the Save button also asks for a confirmation is Q28.

**Moves of availability.** The owner moves an agent with buttons that name the target: Sẵn sàng (only from Đã cấu hình or Tạm dừng, where the Q29 answer puts it), Tạm dừng (from Sẵn sàng; a brake, no confirmation) and Chấm dứt (from any state but Chấm dứt; a confirmation that says it is permanent, that the Role's id cannot be reused and that **no workflow or rule that uses the Role starts a lần chạy any more**). **The Desktop offers no move to Nháp or Đã cấu hình** (the host has none). A move to Sẵn sàng is the **owner's decision** (an approval-class command: AC67); it is sent only by a click or a key press on its own button, never by a timer, a default or a retry (D79). The host's refusal is shown as the host says it (an unusable audit key, "stop the run first", the fields `configured` needs).

**Saving a definition.** A save sends the Role id, the version the screen last read (0 for a new definition), the whole `limits` and the whole `notes`. **A save that changes notes only sends `limits` exactly as the host last answered**, so an available agent is not paused by a screen that re-typed a value (AC12). `exists` has two meanings on the host (a stale version, a definition already there): the screen never matches its text; it re-reads the list, shows the host's message once, keeps what the owner typed, and **never sends again by itself**; when the re-read record equals what was sent, it shows no error (the retried save of 16.1 decision 8). A refusal that names a word of the ceiling (Q13) is shown as the host says it, **as text**.

**Drafts of shipped Roles (Q27).** A Role marked `builtin` and a Role of the owner's own are offered the same action, "Tạo định nghĩa". Under the recommended answer it opens a form with the **runtime filled in** and every other field empty; **nothing is saved, created or moved by opening the screen or the form**, only by the owner's Save; the saved definition is Nháp or Đã cấu hình as the host reads it, **never Sẵn sàng**. **A draft is not free:** from the first save, the Role starts no lần chạy in any workflow or rule until the owner makes it Sẵn sàng (21.3 table, Q8 = a), and no command removes a record; the save shows that notice first (Q28).

**Text.** Every value the host or the Role holds renders as text (no HTML, no markup). **No field takes a secret**: no password control, no field for a token, an environment value, a folder or a gate (AC23). Under **every text control** of the editor (the Role's own and the definition's) the screen says: "Đừng dán khóa API, mật khẩu hay token vào đây." For a definition the host refuses the shapes it can find (AC31) and says which field, never its text. **For a Role the host checks no secret shape** (`validate_role`, `host/workflow.rs:51-97`, checks size and plainness only), so the Desktop checks the Role it is about to push for the same shapes and refuses the push naming the field only (AC220).

**The three debts.**
1. `approveRule` sends the `approvalHash` of the row **as it was shown when the owner pressed Duyệt** (the row's own field, not a re-read). A row without one (an older host) is approved by id, as today. On the host's stale refusal the screen shows the host's text, reads the monitors again and does not approve again by itself.
2. `agent_off` and `agent_ceiling` join the Desktop's reasons with a line of their own: "agent chưa Sẵn sàng" and "vượt trần của agent" (the card reads "Quy tắc không chạy: …"). The host stores `agent_ceiling` also for `agent_file`; the card says the same. A word the Desktop does not know stays the generic line.
3. One function normalises a name to NFC and trims it. Every name this step sends goes through it (a Role's name when the Desktop sends a Role, Q26); it is exported so V2-7 uses it for the names of Đội and departments.

**Old host, new Desktop, and the reverse.** This step changes nothing under `src-tauri/`: the wire, the caps and `host_status` stay as they are. A new Desktop on a host without `agent_defs` shows the old screen; on a host without `monitor_rule_hash` it sends the hash and the forward drops it (the forward already does so); on a host without the Việc-card words the card's generic line stands. An older Desktop on the same host sees no change.

### 21.4 Stories (V2-6, owner's view)

- As the owner, I set what an agent may be allowed and how much a lần chạy may spend, and I see the limit the host holds, so that I never read a copy that may be wrong.
- As the owner, I see **before** I change a limit that the agent goes back to Tạm dừng and the rules that use it ask me again, so that no change surprises me.
- As the owner, I make an agent Sẵn sàng, pause it or end it with one button each, so that I decide when it takes work.
- As the owner, I enter the six fields nothing reads yet and I can tell at a glance that they limit nothing, so that I never take a note for a rule.
- As the owner, I start from a shipped Role and get a draft that is not available, so that I never run an agent I did not configure.
- As the owner, I am told before the first save of a definition that the Role then runs nowhere until I make it Sẵn sàng, so that saving a draft never stops my workflows by surprise.
- As the owner, I never paste a key by accident: every text box says not to, and the host refuses the shapes it can find.
- As the owner of an older host, I see the Roles screen as it was, with no error.
- As the owner of a rule, I approve exactly the content I was shown, and the card tells me when an agent is the reason my rule did not run.

### 21.5 Acceptance criteria

Checks: a pure check run by node (`node --experimental-strip-types src/lib/agentDefs.check.ts`, the new lib's own, added to `npm run check`), or **one named Playwright test** on the mock (`npx playwright test e2e/agent-definitions.spec.ts -g "<name>" --workers=1`; the names below are proposals, the engineer names them). `tsc` is part of every check. Nothing here needs a real host unless the criterion says `manual`. The recommended answer of each question is assumed (21.11).

**The cap and the old screen**

- AC187: the old screen. When the first read of the definitions is answered with the code `host_too_old` or `not_local`, the Roles screen shows **no definition section, no notice, no button and no message**, and every Role control works as before; the decision uses the `code` and the same result holds when the message is changed. `e2e/mock.ts` has no answer for the three `host_agent_def_*` commands today, and an unanswered command throws the string `unmocked command: …` (`e2e/mock.ts:1969`), which the Desktop reads as `internal` (an error line, not the old screen); so the mock gains explicit handlers whose default is `{ code: "host_too_old" }`, and the existing Role tests and the design captures see the old screen (22.5, corrected by the architect). Check: Playwright test "a host without agent definitions shows the Roles screen as before", table-driven over the two codes and a changed message (the unedited Role tests of `e2e/app.spec.ts` are in AC219).
- AC188: loading, error, empty. While the first read is going the section shows a loading line; the code `forbidden` (this Desktop is not yet accepted by the host, usual for the Dev app) shows the host's text and points to Cài đặt › Agent › "Desktop được nhận", with a retry; **every other code** (`no_host`, `proto_mismatch`, `internal`) shows one line with a retry button and leaves the Role form usable; a host with no record at all shows the empty state with the "Tạo định nghĩa" action. Check: Playwright test "the definition section says when it is loading, failed or empty", table-driven over the four codes.

**Which Role (Q26)**

- AC189: the Role must be on the host. For each Role the editor shows one of three states: equal to the host's, different from the host's, not on the host (equal is judged on the form that would be sent: `hostImport`'s shape, the name trimmed and in NFC). The definition section works only for a Role the host holds; for another it says so and sends **no** `host_agent_def_save`. A Role reaches the host only by the button of that Role: the button is absent when the Role reads "Khớp host" and disabled, with its reason as visible text, while the Role form is dirty or new or a push is in flight; the click reads the host's Roles again, then shows the notice of 21.3 with the **names** of the fields that differ (never their text) and that a Sẵn sàng agent stays Sẵn sàng and its next start uses the new text, then sends the saved Role (`role_save`) and re-reads the list; **saving the Role form sends nothing to the host**. A host refusal (a tombstone's id, a limit of 64 Roles) is shown as text in the section's alert and nowhere else. Check: Playwright test "a Role reaches the host only by its own button".

**The groups and what is shown**

- AC190: groups follow the host. The paths of the bound group and of "Chưa dùng" are exactly those the host's `fields` list marks `bound: true` and `bound: false`; a mock that flips one flag moves that field to the other group; a path with no Desktop label appears read-only, by its path, in the group of its flag. Check: `agentDefs.check.ts`, "groups follow the host's flags".
- AC191: "Chưa dùng" is collapsed. Every time the section opens, and every time a read or a save replaces the form (a Role chosen, a read that is adopted, a save that is accepted), the group is collapsed, even when a field holds a value; a read that keeps what the owner typed, a refused save, Hủy and "Dùng bản trên host" leave it as it is (EM, 2026-12-19, after the code review of the build: collapsing it under a typing owner hides the field they are editing); opening it is the owner's action and is possible by keyboard. Check: Playwright test "the unused group opens collapsed".
- AC192: words. The sentence of 21.3 is the group's header line, and the strings "giới hạn", "chặn" and "cấm" (any case) occur in **no other string** of the group (labels, hints, placeholders, counts, notices) and in **no string** of the summary. Check: Playwright test "the unused group names no limit but in its one sentence", reading the rendered text of the group (opened) and of the summary.
- AC193: the summary holds enforced fields only. With a record whose six stored-only fields each hold a canary, the summary "Agent được phép" contains no canary and no label of those six fields; with an `available` record it lists the runtime, run modes, permission modes, model, allowed and never-allowed tools and the three budget values. Check: `agentDefs.check.ts`, "the summary never holds a stored-only field".
- AC194: the effective limit comes from the host. After a save whose answer differs from what was sent (lists reordered and de-duplicated, state `paused` instead of `available`), the screen shows the answer's values and state, not the form's; a value typed and not saved changes nothing in the summary; after a re-read the values are the host's. Check: Playwright test "the summary shows what the host answered, not what was typed" with a mock that reorders and pauses.
- AC195: how an empty and an unset value read. An empty list of allowed tools, permission modes or run modes reads "không cho phép gì" and **never** "không giới hạn"; an unset budget value reads "không đặt trần"; the budget heading says "mỗi lần chạy"; the summary has one line that a lần chạy is still cut by its Grant and its own settings; no string of the bound group or the summary says or implies that a run is kept in a folder or a repo (none of the screen's own words contains "thư mục", "repo" or "ngoài"; a tool word the owner typed is shown as typed and is not judged). Check: Playwright test "empty means nothing in the words of the screen", reading the rendered group and summary of a record with empty lists and an unset budget.
- AC196: state, version, time. The five states of the host's answer are shown as Nháp, Đã cấu hình, Sẵn sàng, Tạm dừng, Chấm dứt; **the Desktop never computes `configured`** (a record the host answers as `draft` is shown Nháp whatever the form holds); an unknown state word is shown as "không đọc được" with no move offered; the version is shown and cannot be edited; the time of the last availability change is shown when the host sends one. Check: `agentDefs.check.ts`, "the five states and the unknown word".

**Editing and saving**

- AC197: the save sends what the host expects. `saveArgs` returns exactly the keys `role`, `version`, `limits`, `notes` (and inside them only the paths of 12.4), `version` is the one last answered (0 for a new definition), and **a change of notes only gives `limits` deeply equal to the last answer**; a value carried by the record and unknown to the Desktop is not added to the request; **the words of the wire's closed lists are the only ones the Desktop builds itself**: a run mode is `terminal`, `headless` or `interactive` (a word the host does not know drops the connection instead of answering `invalid_args`, AC4), a move target is one of three, a state one of five; every other list (tool words, permission modes, model, runtime) is the owner's text and is checked by the host alone. Check: `agentDefs.check.ts`, "a notes-only save keeps the limits as the host answered".
- AC198: a refusal is shown as the host says it. An `invalid_args` answer (a bound, a secret shape, a word of the ceiling) is shown once, near the Save button, in the host's own text, **as text**; the owner's input is kept; nothing is sent again. Check: Playwright test "a refused save shows the host's words and keeps the form".
- AC199: `exists`. An `exists` answer makes the screen read the list again and show the host's message once; the screen **never sends the save again by itself**; when the re-read record equals the values the owner sent, no error is shown. The decision uses the `code`, never the message. Check: Playwright test "a stale save re-reads and never retries".
- AC200: the unsaved definition guards the owner. A definition form with unsaved changes counts as a dirty draft, as the Role form does: leaving it (another Role, another tab) asks first; Hủy puts back the values of the last answer. Check: Playwright test "an unsaved definition asks before the owner leaves".
- AC201: keyboard. Reaching a field, saving, opening "Chưa dùng", each move button and its confirmation work by keyboard alone, in a logical order, and each control has a name for a screen reader. Check: Playwright test "the definition is edited and made available by keyboard only".

**The notice before a change**

- AC202: the table of 21.3. A pure function of the last answered record and the owner's edit returns the notice named in the table of 21.3 for each row: **every one of the nine bound paths changed alone, in the direction of a narrowing and in the direction of a widening, gives the Sẵn sàng notice**; the six stored-only fields, a reorder and a value put back give none; Nháp and Đã cấu hình give none for a bound change; **the first save of a new definition gives the notice that the Role's workflows and rules stop starting until Sẵn sàng**; the first move to Sẵn sàng gives the void notice and a move from Tạm dừng gives none; **every notice that says rules lose their approval also says that a rule runs again with no click when the content returns to the approved one** (21.3, "A void heals by itself"). Check: `agentDefs.check.ts`, "the notice before a change" over every row.
- AC203: the notice is seen before the save. As soon as the owner changes a bound field of a Sẵn sàng agent the notice is visible beside the field, and the Save button sends nothing until the owner has confirmed (Q28 a); Hủy on the confirmation sends nothing; a change that gives no notice saves with no confirmation. The text says the agent goes to Tạm dừng and that the rules that use the Role must be approved again, and names no rule and no count. Check: Playwright test "a change of a limit says what it puts back before it is saved".

**The moves of availability**

- AC204: Sẵn sàng. The button is offered only when the host's state is Đã cấu hình or Tạm dừng **and the Role reads "Khớp host"**; while the Role reads "Khác host" or "Chưa có trên host", or the host's Roles could not be read, it is disabled and the section says, as visible text, that the host runs another text of the Role than the screen shows (the host runs **its** Role, `agent_defs.rs:478`); it is also disabled while the definition form or the Role form is dirty or a write is in flight; at the click the host's Roles are read again and the move stops if the Role no longer reads "Khớp host"; it opens a confirmation that shows the summary of the host's answer and, for a first move, that the rules that use the Role ask again (Q29 a); the move is sent with the version last answered and `to: "available"`; the host's refusal (unusable audit key, the fields `configured` needs, a stale version) is shown as it says; nothing is sent twice. Check: Playwright test "Sẵn sàng is the owner's click and shows the limits first".
- AC205: Tạm dừng and Chấm dứt. Tạm dừng is offered from Sẵn sàng and is sent with no confirmation; Chấm dứt is offered from every state but Chấm dứt and asks first, saying it is permanent, that the Role's id cannot be used again and that no workflow or rule that uses the Role starts a lần chạy any more; the refusal "hãy dừng lần chạy trước" is shown as it says. Check: Playwright test "pause is direct and end asks first".
- AC206: three targets only. `moveArgs` accepts only `available`, `paused` and `terminated`; the screen has no control that moves to Nháp or Đã cấu hình; a move is never built from a state the host did not answer. Check: `agentDefs.check.ts`, "a move names one of three targets".
- AC207: a Chấm dứt agent and an unreadable record (Q30 a). A definition in Chấm dứt shows every field disabled, no Save and no move, and says that it is permanent; a record in the `unreadable` list shows its Role and version, says it cannot be read and offers **only** Chấm dứt (the host's one way out, AC61; the move is built from that Role and version alone); a record whose Role the Desktop does not list (a tombstone, an extension's Role, a Role deleted from the Desktop's file only, D85) is listed by its id and state with no field, and offers **only** Tạm dừng (from Sẵn sàng) and Chấm dứt (from every state but Chấm dứt), **never** Sẵn sàng. Check: Playwright test "an ended or unreadable definition offers nothing but what the host allows".

**Drafts**

- AC208: shipped Roles are offered as drafts (Q27 a). For a Role with no definition, shipped (`builtin`) or the owner's, "Tạo định nghĩa" opens the form with the runtime filled in and every other field empty; **opening the Roles screen, choosing a Role and opening the form send no save, no move and no `role_save`**; the saved definition is never available; **the first save of a new definition is the one that makes the Role stop starting runs (21.3), so it shows that notice and asks first (Q28 a)**, and the owner can still press Hủy with nothing sent; the offer is not repeated once a record exists. Check: Playwright test "a shipped Role is offered as a draft and nothing is created without a click" counting the calls of the mock.

**Text and secrets**

- AC209: the notice under every text control. With the cap, **every** text control of the Role editor (the Role's own and the definition's, the five stored-only texts, the rule-name input, the model, the three word lists, the runtime) is described by the notice "Đừng dán khóa API, mật khẩu hay token vào đây."; the count of controls equals the count of notices; the definition form has no `type="password"` control and no control for a token, an environment value, a folder or a gate; without the cap the old screen has none (AC187). Check: Playwright test "every text box says not to paste a secret" counting controls and descriptions.
- AC210: text, not markup. A Role and a definition whose fields hold `<img src=x onerror=...>`, `<script>`, a Markdown link and `{{x}}` show those characters literally; no element is created from them. Check: Playwright test "role text renders as text".
- AC211: no secret key in a request. `saveArgs` and `moveArgs` return no key named `token`, `secret`, `env`, `dirs`, `gates` or `password` at any level, even for a record that carries one. Check: `agentDefs.check.ts`, "the request has no key for a secret".

**The three debts**

- AC212: `approvalHash` is sent. Pressing Duyệt on a monitor rule whose row holds `approvalHash` calls `host_monitor_rule_approve` with that value, taken from the row **as rendered at the click** (the button is direct today, `HostMonitorList.tsx:157`; a row that is re-read after the click is not consulted); a row without one sends the id only. The `HostMonitor` type gains `approvalHash`; `rule_hash` and the monitor's save are unchanged (AC63). Check: Playwright test "a monitor rule is approved with the hash it showed" over `e2e/mock.ts:1269`.
- AC213: a stale approval. When the host refuses with its stale text, the screen shows that text, reads the monitors again and does not approve again; the rule stays unapproved. Check: Playwright test "a changed rule is not approved and is shown again".
- AC214: the two reasons. `REASONS` of `src/lib/columnRules.ts` lists `agent_off` and `agent_ceiling`; `RuleReason` gains them; each has its own `case` line; `reasonWord` gives "agent chưa Sẵn sàng" and "vượt trần của agent" and `refusalLine` gives "Quy tắc không chạy: agent chưa Sẵn sàng" and "Quy tắc không chạy: vượt trần của agent"; each reason keeps its own word (the existing uniqueness test); an unknown word is still `failed`. The words name no agent. Check: `columnRules.check.ts` extended (the Rust test `ac71_…` passes unedited: AC219).
- AC215: NFC. The one name function returns trimmed NFC: a decomposed and a composed spelling of "Đội" and of "Việt" give one string; it is idempotent; it leaves control characters and zero-width characters alone (the host refuses them); every name this step sends passes through it (the Role's name on `role_save`), and V2-7 may import it. Check: `agentDefs.check.ts`, "names go out in NFC".

**Scope, docs, platforms**

- AC216 (EM): no host change. `git diff --stat` shows no path under `src-tauri/`, `e2e-real/` or `host_proto/`; `host_status` has no new flag; the cap is learned from the answer's `code` (AC187). Check: that diff.
- AC217 (EM): flows and FRD. The flows of the Role editor in `docs/framework.html` (the rows `framework.role`, the four `framework.role.*` and `framework.roles` of `docs/design/manifest.js:111-116`) and the new ones (the definition, the notice, the moves, the unused group, the three debts) are written in the flow pages, the generated FRD is regenerated and **never hand-edited between its markers**, and the design frames exist. Check: `node scripts/frd.mjs --check` and `node --experimental-strip-types scripts/design.mjs --check` exit 0; the competitor grep of `docs/v0-1-glossary-spec.md` AC14 on the changed files returns nothing.
- AC218 (EM): preview and check script. The screen is drafted in `docs/ui-sandbox/` first and listed in its README (rule of the frontend), built only from `src/components/ui/` and the tokens, icons from `lucide-react`, text through `tr(...)` with `src/lib/en.ts` lines; `agentDefs.check.ts` is in the `check` script of `package.json`. Check: `rg "agentDefs.check" package.json` prints the line; the README of `docs/ui-sandbox/` names the preview file and that file exists (a search and `ls`).
- AC219: checks. `npx tsc --noEmit`; `node --experimental-strip-types src/lib/agentDefs.check.ts`, `columnRules.check.ts`, `framework.check.ts` and `i18n.check.ts` exit 0; `npx prettier --check <files>` through `rtk proxy` and `npm run lint` exit 0; each Playwright test above passes alone with `--workers=1` on the Chromium run; the neighbour e2e tests of the Role editor in `e2e/app.spec.ts` pass **unedited** against the mock's default answer of AC187; `cargo test --manifest-path src-tauri/Cargo.toml --lib ac71_` passes unedited (it reads `columnRules.ts`, 21.2). **No full e2e and no `npm run check` here** (CI). **manual, for the phase QA round (V2-9):** the screen in the Dev app on a real host (a save that pauses an available agent, the void of a real rule, the approval with a real `approvalHash`, the host's own refusal texts, the Role button against a real host), the keyboard path in WKWebView, Windows and Linux.

**Added with the design reviews (22.12)**

- AC220: no secret shape in a pushed Role. Before `role_save`, the Desktop checks every text field of the Role it would send (name, summary, instruction, inputs, outputs, done, model, effort, each MCP, avoided MCP, key and skill name) for the shapes of AC31: a `scheme://user@host` address, a `token`, `access_token`, `private_token` or `oauth_token` query value, a private key block. A hit sends nothing and shows, in the section's alert only, the **name** of the field, never its text; no log, toast or event holds it. Check: `agentDefs.check.ts`, "a Role with a secret shape is not pushed", with a canary of each shape in each field; and Playwright test "a Role holding a key is not pushed" asserting no `role_save` call.
- AC221: a definition changed elsewhere. When a read (the re-read after `exists` included) brings a record whose limits or notes differ from the previous answer and from what the owner sent (another window, another Desktop) while the form has unsaved changes, the typed values stay, the section says "Định nghĩa đã đổi ở nơi khác:" with the labels of the changed fields (never their values), and Save sends nothing until the owner picks "Dùng bản trên host" (the form becomes the host's record) or "Giữ bản của tôi"; a read that changes only the version or the state keeps the typed values with no message. Check: Playwright test "a definition changed elsewhere is shown before a save", covering a narrowing made elsewhere and the `exists` path.

AC187 to AC221, 35 criteria in all.

**Manual, for the phase QA round (V2-9):** the list in AC219; also the old-Desktop-on-new-host case (nothing changes) and a real older host with the new Desktop (the old screen).

### 21.6 What this step changes in sections 1 to 20

- **3.1, V2-6 row:** one pointer to this section (done).
- **3.2, V2-6, "May change" and "Controls":** "`src/` (the Role editor, the notice, the shipped drafts) and `e2e/`" also covers two lib files, `src/lib/hostMonitors.ts` and `src/lib/columnRules.ts` (the debts), and a new `src/lib/agentDefs.ts`. "The Role editor gains the definition" reads: **for a Role the host holds** (Q26, AC189). "A change of the ceiling, budget or runtime shows beforehand that it puts an available agent back to Tạm dừng and voids the rules that use the Role" is the table of 21.3 (AC202, AC203): a change of a Tạm dừng agent voids and does not pause; a change of a draft says nothing. "No screen offers Sẵn sàng before V2-2 is merged" is met (V2-2 is merged).
- **4.2, "The Desktop (V2-6) proposal" (line 166):** the sentence and the collapsed group are confirmed; the ban on "giới hạn", "chặn", "cấm" applies to everything in the group **except that one sentence** (AC192, D75).
- **4.3 and 3.2 V2-7 ("a host without the cap shows the old Roles screen"):** AC187 is the check, decided on the `code` of the list (no flag in `host_status`, D73).
- **5.2, the V2-6 heading line (342):** (a) is Q27; (b) is decided by 4.2 and the PM's "enter the data now" (collapsed, AC191); (c) is the sentence of 21.3 (D75).
- **13.3 "Where the owner sees a refusal" (the column rule's words) and AC71:** the two words are translated on the card from this step (AC214); "this step changes no file under `src/`" stays true of V2-2. AC62 "end to end" holds from AC212.
- **16.1 decision 9 and AC80's stated limit (NFC):** the Desktop's function lands here (AC215); the names of Đội and departments are sent by V2-7, which reuses it.
- **16.1 decision 8 (a retried save after a lost answer):** AC199.
- **20 (V2-5) and 19.8:** nothing changes; the typed assignee picker is V2-7.
- Not changed: every host command, answer, cap, store step and audit kind; the Role's shape; the hash join; the Việc commands.

### 21.7 The controls of 3.2 for V2-6, each mapped

| Control (3.2) | Where it lands |
| ------------- | -------------- |
| a Role's text renders as text | AC210 |
| no secret field; a notice under every free-text field | AC209, AC211, AC220 |
| the Desktop shows the effective limit the host will enforce, not its own copy | AC194 |
| groups by the host's list: enforced limits in one group, the six stored-only fields collapsed in "Chưa dùng", never in the summary | AC190 to AC193 |
| a change of ceiling, budget or runtime shows beforehand that it pauses and voids | AC202, AC203 |
| no screen offers Sẵn sàng before V2-2 | met; the move is the owner's click (AC204) |
| a host without the cap shows the old screen | AC187 |
| tests it owns: `tsc`, the `.check.ts` of the new lib, one Playwright spec at a time | AC219 |
| the carried debts (`approvalHash`, the two words, NFC) | AC212 to AC215 |

### 21.8 Out of scope

- Any host change: a flag in `host_status`, a command that says which rules use a Role, a Role push command of a new shape, a change to the hash, the caps or the wire. Anything that needs `src-tauri/` goes back to the EM.
- Đội, departments, uses and the typed assignee on the Desktop (V2-7); the Agent Board and the question on leaving Chờ xếp (V2-8).
- A list of the rules a change will void, a count, a link to them (D80); the host has no command for it. A handover to V2-7 or V2-8 with a host step.
- Deleting a Role on the host: the Desktop's "Xoá" stays a change of the Desktop's file only (it does not delete the host's Role or its definition); a definition in Sẵn sàng or Tạm dừng blocks the host's `role.delete` and the host says so (AC13). Handover with Q26.
- Moving the Desktop's Roles to the host as a whole, or the host's Roles into the Desktop's file (Q26 c); a diff view of two copies of a Role beyond the three states.
- Remote hosts: the forwards are for this machine's host only (`not_local`); a Role of a remote host keeps the old screen.
- A second runtime, a list of runtimes, a check of tool words by the Desktop (the host compares letter for letter).
- A history of versions, a rollback, an export of a definition.
- Phone and Discord paths (postponed by the PM).

### 21.9 Security notes (for `security-reviewer`: flag yes; the architect to confirm)

- **A move to Sẵn sàng is an approval.** It opens power (V1-2 class). The Desktop sends it only from the owner's own click or key press on its own button after a confirmation that shows what the host holds (AC204); no timer, retry, default, shortcut or e2e helper sends it; ikeTerm never types an approval for the user (CLAUDE.md). The host's audit key rules apply and the Desktop shows their refusal.
- **What the screen shows is what the host holds** (AC194): a Desktop that showed its own copy could tell the owner an agent is narrower than it is. The screen makes no claim that a tool list confines a run to a folder (AC195; IKE-335).
- **No secret surface** (AC209, AC211): no field of credential type, a notice under every text control, and the host refuses the shapes it can find (AC31); the refusal names the field and never the text. The word of a ceiling is named only in the answers of `agent_def.save` and the two rule approvals (Q13); the Desktop shows it in the alert of that answer and **puts it in no log, no event, no toast history and no copy of its own** (a search of the new files for the word's path, EM).
- **Role text renders as text** (AC210): a Role arrives by import and by extension too, and its text is the owner's or someone's. No HTML, no Markdown link follows.
- **The Role push (Q26 a) is a write to the host's Role and voids rules.** It is the owner's click only and says so first; it never happens as a side effect of saving the form. Remote hosts are excluded. The host checks no secret shape in a Role, so the Desktop does before the push (AC220). A void heals with no click when the content returns to the approved one (21.3).
- **`approvalHash` is not a secret** (a digest the host shows); sending the one shown binds the approval to the content the owner saw (AC212, AC213).
- **A stale screen** can offer a move the host then refuses; the host's version compare and state table decide, and the Desktop never retries (AC199).
- **Stated limits:** the host finds some secret shapes, not all (AC31); the notice is a words-only control. The notice about voided rules names no rule (D80), so an owner with many rules learns which asked again only from the monitors and the cards.

### 21.10 Defaults the analyst took, not asked

- **D73. The cap is learned from the code of the list the screen asks when it opens** (`host_too_old` and `not_local` give the old screen; `no_host`, `proto_mismatch` and the rest give a line with a retry, so a host that is down never looks like one without the feature). `host_status` has no flag and this step may not add one. A later step may add one and drop the probe.
- **D74. The values on the screen are the host's last answer, re-rendered; the groups are `fields[].bound`.** The Desktop keeps no list of limits, of tool words or of which field is enforced. It holds only the wire's closed words (three run modes, three move targets, five states: AC197).
- **D75. The sentence of 4.2 is kept** ("Lưu sẵn cho bước sau. Host chưa đọc, chưa giới hạn gì."); the three banned words are allowed in that one sentence and nowhere else in the group or the summary. The alternative, a sentence with none of the three words, is possible if the PM prefers ("Lưu sẵn cho bước sau. Host chưa đọc ô nào ở đây."); 5.2 (c) left the wording to this step.
- **D76. Tạm dừng is a brake and is sent directly; Chấm dứt asks first (it is permanent, Q4); Sẵn sàng asks first (Q29).**
- **D77. This machine's host only** (the forwards say `not_local` for another).
- **D78. Five states are shown, as the host answers them;** the Desktop never computes `configured`.
- **D79. Nothing is saved, moved, pushed or retried without the owner's click.** No auto-save, no re-send after a refusal, no re-send after `exists`.
- **D80. The notice before a change names no rule and no count:** the host has no command that lists the rules that use a Role and none is added here.
- **D81. A new definition opens with the runtime filled in** (Claude only, plan D8) as a form default; it is not shown as a limit until the host answers. The host refuses a runtime it has no adapter for.
- **D82. A path the host lists and the Desktop has no label for** is shown read-only in its flag's group, by its path; it is never moved or hidden.
- **D83. Numbering:** the questions continue this spec's own (Q26 to Q30); PLAN.md's Q26 to Q35 already belong to V1-8 (`PLAN.md` section 6), so the EM labels these "V2-6 Q26" to "V2-6 Q30" there. The defaults continue from D72.
- **D84. The NFC function lives in the new lib and V2-7 reuses it.**
- **D85. The Role form's "Xoá" is unchanged** (it deletes the Desktop's copy only); see 21.8.
- **D86. The Role's text shown in the editor is the Desktop's copy** until Q26's button moves it; the editor says which of the three states it is in (AC189).

### 21.11 Open questions for the PM (Q26 to Q30)

Status: **decided 2026-12-19: a, a, a, a, a** by the advisor on the PM's delegation (`PLAN.md` section 6, "V2-6 Q26 a, Q27 a, Q28 a, Q29 a, Q30 a"; the PM may change them), so the criteria above stand as written. Each had a recommendation; the note under each says what another answer would have changed.

**Q26. Định nghĩa agent gắn với Role nào, khi Role bạn sửa trong Desktop và Role host dùng để chạy là hai bản?** (Hôm nay sửa Role trong Framework chỉ ghi vào `framework.json` của Desktop; host nhận Role một lần lúc nhập mẫu, rồi chạy bằng Role của nó. Định nghĩa chỉ tồn tại cho Role mà host có. Gửi một Role lên host làm host đổi Role ngay, tăng phiên bản và làm mọi quy tắc dùng Role đó mất hiệu lực.) (a) Định nghĩa gắn với Role cùng mã trên host; mỗi Role hiện một trong ba trạng thái (khớp host, khác host, chưa có trên host); chỉ nút "Đưa lên host" của từng Role mới gửi Role, sau khi báo rõ các hệ quả; bấm "Lưu role" không gửi gì. **Khuyến nghị (a)**: không có thay đổi ngầm nào lên host, bạn biết bản nào chạy, và không có lần lưu nào bất ngờ làm mất hiệu lực luật. Cái giá: sửa Role xong phải bấm thêm một nút để host chạy bản mới, và đến lúc bấm, chữ bạn thấy trong form có thể không phải chữ đang chạy (màn hình nói rõ). (b) Mỗi lần "Lưu role" cũng gửi Role lên host (Role mới thì host tạo mới): một thao tác, chữ trên màn hình luôn là chữ chạy; nhưng một lần lưu có thể làm mất hiệu lực nhiều luật mà bạn không để ý, và nếu host từ chối thì hai bản lệch nhau ngay lúc đó. (c) Chỉ làm định nghĩa cho Role host đã có, không bao giờ gửi: gọn nhất, nhưng Role mới hay Role đã sửa từ lúc nhập mẫu không thể có trần quyền cho đến khi một bước sau chuyển Role sang host. *Nếu chọn khác (a):* (b) đổi AC189 (bỏ nút, thêm một thông báo trước "Lưu role") và AC202 (thêm hàng cho lần lưu); (c) bỏ nút và các câu về việc gửi ở AC189.

**Q27. Role mẫu được đưa ra làm bản nháp thế nào?** (Bản nháp không bao giờ Sẵn sàng; chỉ lưu khi bạn bấm Lưu. Nhưng lần lưu đầu làm Role đó không chạy được trong mọi workflow và luật dùng nó cho đến khi bạn cho Sẵn sàng, và không có lệnh xóa bản ghi; màn hình báo điều này trước khi lưu, xem Q28.) (a) Nháp trống: chỉ điền sẵn runtime; trần quyền và ngân sách bạn tự nhập. **Khuyến nghị (a)**: trần quyền là quyền hạn, không nên có giá trị "gợi ý" trông như đã được duyệt; một từ công cụ gõ sai bị host từ chối lúc chạy (so từng chữ), và IKE-335 cho thấy đoán luật quyền là nơi dễ sai. (b) Nháp có một trần gợi ý chung, chỉ đọc và tìm trong dự án (một vài công cụ, một chế độ quyền, một giới hạn thời gian), cho mọi Role mẫu, hiện đầy đủ để bạn sửa trước khi lưu: nhanh hơn cho người mới, nhưng phải chọn và duy trì bộ từ đó. (c) Mỗi Role mẫu một trần gợi ý riêng (QA chỉ đọc, dev được sửa tệp…): sát việc nhất, nhưng nhiều nội dung phải chọn và bảo trì, dễ bị đọc là "đã được khuyên dùng". *Nếu chọn khác (a):* (b) và (c) đổi AC208 (nội dung form mở ra) và thêm bảng gợi ý vào đặc tả.

**Q28. Cảnh báo "đổi mục này đưa agent về Tạm dừng và làm luật mất hiệu lực" chỉ báo hay chặn?** (Thông báo luôn hiện cạnh mục ngay khi bạn sửa; màn hình không biết luật nào bị ảnh hưởng.) (a) Thông báo, và nút Lưu hỏi xác nhận một lần khi lần lưu đó có hệ quả (làm Tạm dừng, làm mất hiệu lực luật, hoặc là lần lưu đầu của một định nghĩa khiến Role không chạy được cho đến khi Sẵn sàng); không xác nhận khi không có hệ quả. **Khuyến nghị (a)**: hệ quả không đảo ngược nhẹ (phải duyệt lại luật, cho Sẵn sàng lại) và mọi lần thu hẹp cũng bị tính (Q3), nên một lần hỏi đúng lúc tránh bất ngờ mà không làm phiền khi sửa chữ. (b) Chỉ thông báo, Lưu gửi ngay: ít bấm, nhưng dễ bỏ sót vì thông báo nằm cạnh mục. (c) Luôn xác nhận cả khi không có hệ quả: an toàn tuyệt đối, nhưng phiền khi sửa bản nháp hay sáu ô "Chưa dùng". *Nếu chọn khác (a):* (b) bỏ câu về xác nhận ở AC203; (c) đổi AC203 và bỏ hàng "không có thông báo" khỏi bảng.

**Q29. "Sẵn sàng" được đặt ở đâu?** (Đây là quyết định mở quyền: host hỏi khóa ghi kiểm toán.) (a) Nút "Cho Sẵn sàng" ngay trong form Role, cạnh trạng thái, và mở một hộp xác nhận hiện tóm tắt "Agent được phép" đúng như host đang giữ, kèm câu luật dùng Role sẽ phải duyệt lại nếu là lần đầu. **Khuyến nghị (a)**: bạn thấy trần thật ngay trước khi bấm, không cần màn hình khác. (b) Cũng ở form Role nhưng không có hộp xác nhận: một bấm; dễ bấm nhầm một quyết định mở quyền. (c) Không đặt ở bước này, chỉ ở Bảng Agent của V2-8: tách hẳn "cấu hình" và "mở cho chạy", nhưng V2-6 xong mà agent vẫn chưa thể Sẵn sàng, và mọi thử nghiệm phải chờ V2-8. *Nếu chọn khác (a):* (b) bỏ hộp ở AC204; (c) bỏ AC204 và AC205 phần Sẵn sàng, thêm bàn giao cho V2-8.

**Q30. Agent đã Chấm dứt hiện thế nào?** (Chấm dứt là vĩnh viễn, bản ghi còn lại làm bia giữ mã; tối đa 32 bia; Role vẫn nằm trong danh sách Role của Desktop.) (a) Vẫn trong danh sách Role, có nhãn "Chấm dứt", mọi ô bị khóa, một câu nói vĩnh viễn và mã không dùng lại được; bia của Role đã xóa hiện thành một dòng chỉ đọc theo mã. **Khuyến nghị (a)**: không có gì biến mất âm thầm, và bạn hiểu vì sao Role đó không còn chạy. (b) Ẩn khỏi danh sách, có công tắc "Hiện cả agent đã chấm dứt" (mặc định tắt): danh sách gọn, nhưng Role biến mất khỏi mắt bạn mà vẫn nằm trong workflow và còn làm lần chạy bị từ chối. (c) Chỉ hiện một dòng đếm "3 agent đã chấm dứt" dưới danh sách, bấm mới mở. *Nếu chọn khác (a):* (b) và (c) đổi AC207 (nơi hiện bản ghi chấm dứt và bia).

**Settled by the code and earlier decisions, and not asked** (D73 to D86): the cap is learned from the answer's code; the values come from the host; the six fields stay in a collapsed "Chưa dùng" (4.2, PM Q2 = b); the notice rule follows Q3 = a (any bound change pauses) and Q4 = a (Chấm dứt permanent); Tạm dừng is direct; a refusal is never retried; the host's refusal texts are shown as they are (Q9, Q13); `approvalHash` stays optional on the wire (Q10); remote hosts keep the old screen; Role delete stays local; the sentence of "Chưa dùng" is the one of 4.2.

**Could not be decided from the code:** whether another path than the one-time import moves a Role to the host (21.2); how many Roles ship and how many rules a typical Role is used by (the weight of Q26 and Q28); what V2-8's board needs from the same list (the architect and V2-8 may ask for more).

## 22. Design of V2-6 (architect, 2026-12-19, IKE-346)

**Status: designed; revised after the security and code design reviews (22.12).** Built on section 21 with the decisions of `PLAN.md` section 6 ("V2-6 Q26 a, Q27 a, Q28 a, Q29 a, Q30 a"). **No change under `src-tauri/`, `host_proto/` or `e2e-real/`** (AC216): every host command the step needs exists and answers enough (22.1 decision 1). No question for the PM. Code read for this section, nothing compiled or run.

### 22.1 Decisions

1. **No Rust task.** What the Desktop calls, all registered and uncalled today:

   | Need | Command and arguments (Tauri, camelCase) | Answer | Read at |
   | ---- | ---------------------------------------- | ------ | ------- |
   | the definitions | `host_agent_def_list` `{}` | `AgentDefsOk` or `HostError { code, message }` | `pty_host.rs:2228` (`local(...)`: this machine's host only, cap first) |
   | save one | `host_agent_def_save` `{ args: AgentDefSave }` | `AgentDefOk` or `HostError` | `pty_host.rs:2232` |
   | move one | `host_agent_def_move` `{ args: AgentDefMove }` | `AgentDefOk` or `HostError` | `pty_host.rs:2236` |
   | the host's Roles | `role_list` `{}` | `Role[]` or a plain string | `pty_host.rs:1610` |
   | push one Role | `role_save` `{ role }` | `Role` or a plain string | `pty_host.rs:1605` |

   The host's `Role` is the struct the Desktop already sends (`host_proto/workflow.rs:21-56`, `deny_unknown_fields`), and the host stores it as given after `validate_role` (`host/workflow.rs:51`): no field is reshaped, so the Desktop can compare exactly (decision 5). `role.save` on the host is `desktop_only` plus `item_decider` (`server.rs:503`); the local link carries the Desktop's proof (`local.key`, `pty_host.rs:147`, `:1446`), and `item.create` already passes the same `item_decider` on it (`server.rs:631`, through `item_off`); the proof handshake itself was not traced. Then `not_owned` (an extension's Role is refused), `ROLES_MAX`, `role_save_def` (a definition's version rises and an audit row `agent_def.saved` is written when a record exists; a tombstone's id is refused) and the event `role.saved`. Three things the step accepts as they are:
   - **`role_*` errors are plain strings** (`failed`), with no code. The Desktop shows them as text and never branches on them.
   - **`role_*` route by `core_for(hostId)`**: a remote id would reach a remote host, and the forward does not refuse it. Local-only is the Desktop's guarantee (decision 3).
   - **`role_*` need the cap `workflows`** (`workflowed()`, `pty_host.rs:854-864`); without it they answer the string "host này chưa hỗ trợ workflow…". A host with `agent_defs` has workflows, so the case is not reached; if it is, the text is shown.
2. **Other paths that put a Role on a host** (the analyst's "not checked", 21.2): `framework_import` once on this machine's host with no workflow (`useWorkflowRuns.ts:164`, no click, names not in NFC); `framework_import` to a remote host on the owner's click (`:349`); `extension_install` (`Extensions.tsx:108`), whose Roles the host marks as the extension's. `workflow_import` has no caller in `src/`; `role_delete` stays uncalled (D85). All three paths are unchanged.
3. **This machine's host only.** No call of the five commands carries `hostId`; the hook takes no host argument. `role_list` and `role_save` are called only after `host_agent_def_list` answered a list, and that command refuses a remote host on the Rust side (`not_local`), so an old or remote host sees one call and nothing else.
4. **The cap is learned from the code.** `capOf(e)` reads the error through `asHostError` (`src/lib/viec.ts:357`): `host_too_old` and `not_local` give the old screen; `forbidden` (the list goes through `item_off` and `item_decider`, `server.rs:718`, `:215-217`: a Desktop the host has not accepted, usual for the Dev app) gives its own line with the host's text, the pointer to Cài đặt › Agent › "Desktop được nhận" (`SandboxGuard.tsx:581`) and a retry; every other code (`internal` included, which is what a non-coded error becomes) gives the error line with a retry. The decision reads the code only; the `forbidden` line shows the message as text.
5. **One shaping function for the three states.** `sendableRole(r)` is `hostImport({ roles: [r], workflows: [] }).roles[0]` with the name through `nameNfc`. `canonRole(x)` fills what the host's serde fills (missing strings `""`, missing lists `[]`, missing `skills` `[]`, missing `builtin` `false`, an empty `model` or `effort` absent) and puts the name through `nameNfc` (NFC **and** trimmed) on **both** sides: the automatic `framework_import` sent names untrimmed and not in NFC (`workflows.ts:80-99`). `roleSync(desktopRole, hostRoles)` compares `canonRole(sendableRole(d))` with `canonRole(host)` **field by field** (`differingFields(a, b)` returns the names of the fields that differ; never `JSON.stringify`, whose key order would differ), lists in order (`role.save` stores the lists in the order sent; that `framework_import` does the same is inferred from its `validate_role` path, `host/tasks/workflows.rs:237-249`, not traced to the store). A Role imported with an untrimmed or decomposed name reads "khớp" when nothing else differs: the host's runs do not depend on those bytes, and a push would only rewrite them. **A fresh host** gets the Framework only where `WorkflowRunsView` mounts (`App.tsx:1493`): until it has, every Role reads "Chưa có trên host", and the screen shows the truth at the next opening or Thử lại (decision 12).
6. **The push sends the saved copy.** "Đưa lên host" acts on the Role as saved in `framework.json`, never on the form: it is hidden when the state is "khớp" and disabled while the Role form is dirty or new or any write of the hook is in flight, with the reason as **visible text** beside it ("Lưu role trước", "Đang gửi…"), not only a title. At the click, in order:
   1. `secretField(sendableRole(r))` (AC220): a hit shows the field's name in the section's alert and stops; nothing is sent, logged or toasted.
   2. `role_list` is read again, and the confirmation text is chosen from that read: not on the host, "host nhận Role này"; different, the row of the 21.3 table with the **names** of the fields that differ (`differingFields`, never their text), the heal sentence of 21.3, and, for a Sẵn sàng agent, that it stays Sẵn sàng and its next start uses the new text (a Role's own fields never pause, 4.2). If the new read says "khớp", nothing is asked and nothing is sent.
   3. One confirmation (`confirmDialog`), then `role_save`.
   4. Refused or not, both lists are read again; a refusal is shown once in the section's alert as text, never in a toast or a log; nothing is sent again.
   The host answers `role.save` on the connection's own thread and may wait up to 5 seconds for the audit key there (22.8); the in-flight state keeps a second click out.
7. **`saveArgs` builds from known paths only.** `pickLimits` and `pickNotes` copy the 15 paths of `agent_def.rs:108-110` by name (never a spread: an unknown key would fail `deny_unknown_fields`). When the form's limits equal the last answer's as the host compares them (lists sorted and de-duplicated, an empty model as none), the request carries `pickLimits(lastAnswer)` itself (AC12, AC197). Every answer has gone through `fillDef` first (decision 14), so `[]` never meets a missing key. Numbers are typed in **text** inputs (`inputMode="numeric"` for turns and seconds, `"decimal"` for cost; a `type="number"` input turns "0,5" into "" and would clear a cap in silence) and parsed by `numberError` before sending, because a wrong shape fails Tauri's argument decode with a plain string, not `invalid_args`. Bounds are the Grant's (`grant.rs:48`, applied to a definition by `agent_defs.rs:386-397`): turns an integer 1 to 4294967295, seconds an integer from 1 up to `Number.MAX_SAFE_INTEGER`, cost a finite number above 0 (a comma read as the decimal point); an empty box is unset; any text that does not parse is an error, never unset. A bad value shows a line under its field and disables Save.
   **Word lists are one word per line** (a textarea each for permission modes, allowed and never-allowed tools): a tool word may hold a comma inside its parentheses (`one_rule`, `host/runtime/claude/sandbox.rs:974-987`), so no list is joined or split on commas. `listOf(text)` splits on line ends, trims and drops empty lines; `textOf(list)` joins with `\n`; `Bash(git log --format=%h,%s)` survives the round trip.
8. **Cho Sẵn sàng only for the Role the screen shows** (AC204). It is offered from Đã cấu hình and Tạm dừng, and only enabled when the Role reads "Khớp host": the host computes `configured` and runs **its own** Role (`shown_state`, `agent_defs.rs:478`; `role_save_def`, `:861-872`), so with "Khác host", "Chưa có trên host" or a refused `role_list` the section says, as visible text, that the host runs another text of the Role than the screen shows, and the button is disabled. It is also disabled while the definition form or the Role form is dirty ("Lưu định nghĩa trước", "Lưu role trước": its confirmation shows the host's values, which a dirty form would contradict). At the click it reads `role_list` again, as the push does, and stops with the sync line's sentence if the Role no longer reads "Khớp host". **Tạm dừng and Chấm dứt are never disabled by a dirty form or by the sync state**: Tạm dừng is the brake (D76, AC205) and Chấm dứt asks first. Every move button is disabled while any write of the hook is in flight. **A move takes `def` once, at the click**: the confirmation's summary and `moveArgs` are built from that one copy, so a read landing while the box is open changes neither.
   **What a read does to the form:** after a save the host accepted, and on Hủy, the form becomes the answer (AC194); after a refusal the typed values stay (AC198). After **every other read while the form is dirty, the `exists` re-read included** (AC199): when the new answer's limits and notes equal the previous answer's in the host's form (`sameContent`: only the version or the state moved, e.g. after the owner's own move or push), the typed values stay and the next save carries the new version; when the new record equals what the owner sent (the retried save of AC199), the form becomes the answer with no message; **otherwise** (changed elsewhere: another window or Desktop, possibly a narrowing) the typed values stay, the section says "Định nghĩa đã đổi ở nơi khác:" followed by the **labels** of the fields that changed (`differingFields` over limits and notes, so a changed note is named too), and Save is disabled until the owner picks one of two buttons: "Dùng bản trên host" (the form becomes the new answer; the owner sees every value, notes included) or "Giữ bản của tôi" (Save is enabled again; the notice is computed against the new answer, so a widening over a narrowing made elsewhere still says it pauses) (AC221). A stale form is never saved over a change unseen. After a move to Chấm dứt the form becomes the answer and is no longer a draft, so the draft guard does not ask about it.
9. **`approvalHash` (AC212, AC213).** `HostMonitor` gains `approvalHash?: string | null`. `approveRule(hostId, id, approvalHash?)` adds `approvalHash` to the arguments only when given and reads the list again in `finally`, so a refusal also re-reads (today it does not). The button passes `m.approvalHash` of the row it is rendered in. The host's stale refusal is a plain string (`pty_host.rs:478`, `failed`), so the screen does not try to tell it apart: any refusal shows the host's text through the existing toast (`act`, `HostMonitorList.tsx:34`) and re-reads, which is what AC213 asks.
10. **The two reasons (AC214).** `RuleReason` gains `"agent_off" | "agent_ceiling"`; the list becomes `export const REASONS` (the Rust test splits on `const REASONS`, which the export keeps) and `columnRules.check.ts` imports it instead of its own copy at `:74`; `REASONS` lists them after `"host_stopping"`, before `"failed"`; `reasonWord` has the literal lines `case "agent_off":` and `case "agent_ceiling":`. The Rust test `ac71_…` reads the file as text from the **first** `const REASONS` and the first `asReason`: no comment or code above them may contain those strings. The only other use of `RuleReason` is a type in `viec.ts:67`, which needs no change.
11. **NFC (AC215).** `export const nameNfc = (s: string) => s.normalize("NFC").trim();` in `agentDefs.ts`; it leaves control and zero-width characters alone (the host refuses them). V2-7 imports it.
12. **One read per opening.** `useAgentDefs(on)` is mounted once in `FrameworkPanel` with `on = kind === "agent"`; it reads when the Roles part opens, on Thử lại and after each of its own writes. No polling and no event subscription: a change made elsewhere (another Desktop, an extension) shows at the next opening or retry. A host that is starting answers `no_host`, which gives the error line and its retry (D73). The app runs under `StrictMode` (`main.tsx:26`), so effects run twice in a dev build: every read takes a number, and an answer whose number is older than the last one applied is dropped, so an older read never overwrites a newer one.
13. **Confirmations reuse `confirmDialog`** (`src/components/ConfirmHost.tsx`): plain text with line breaks, Hủy first so Enter never confirms. The Cho Sẵn sàng confirmation is the summary lines of the `def` taken at the click (decision 8), then, for a move from Đã cấu hình, the sentence that the rules that use the Role must be approved again, with the heal sentence of 21.3.
14. **`fillDef` at the hook boundary** (code review B1). The host omits empty lists and unset values (`skip_serializing_if`, `host_proto/agent_def.rs:20-42`, `:88-93`) and the whole `unreadable` key when there is none (`:146`). `fillDef(answer)` puts back every missing key (`[]` for a list, `null` for an unset value, `[]` for `unreadable`) and is applied to **every** answer of the list, the save and the move in the hook, before any compare or render. Nothing else in `src/` reads a raw answer.
15. **Xoá of a Role** (D85, unchanged: the Desktop's file only). When the Role is on the host, the confirmation adds one sentence: "Role và định nghĩa trên host vẫn giữ nguyên và vẫn chạy." When the definition form holds unsaved changes, it adds that they are dropped. The definition's draft entry goes with the editor.

### 22.2 The pure lib `src/lib/agentDefs.ts` and its check

No Tauri import. It imports `asHostError` from `viec.ts` and `hostImport` from `workflows.ts` (both run under node: their checks do). Text goes through a `say` parameter, as in `columnRules.ts:44-45`.

| Name | What it is |
| ---- | ---------- |
| types | `AgentState`, `RunMode`, `AgentCeiling`, `AgentBudget`, `AgentLimits`, `AgentNotes`, `AgentDef`, `AgentField`, `AgentUnreadable`, `AgentDefsOk`, `AgentDefOk` (the shapes of `agent_def.rs`), `DefForm = { limits, notes }`, `RoleSync = "same" \| "differs" \| "absent"` |
| `RUN_MODES`, `MOVE_TARGETS`, `STATES` | the wire's closed words (3, 3, 5), the only words the Desktop builds (AC197) |
| `LABELS` | a label for each of the 15 paths; a path with none is shown by its path (D82) |
| `nameNfc(s)` | decision 11 |
| `capOf(e)` | `"old"`, `"forbidden"` or `"error"` (decision 4) |
| `fillDef(answer)` | decision 14: every missing key put back, for `AgentDefsOk` and `AgentDefOk` |
| `sendableRole(r)`, `canonRole(x)`, `differingFields(a, b)`, `roleSync(r, hostRoles)` | decision 5 |
| `secretField(role)` | the name of the first text field of a sendable Role holding a shape of AC31, or `null` (AC220): `/[a-z][a-z0-9+.-]*:\/\/[^\s\/?#'"<>\`)\]]*@/i` (an address with a user part), `/[?&](access_token\|private_token\|oauth_token\|token)=/i` (a token query value), `-----BEGIN` followed later by `PRIVATE KEY`; the host's own shapes are `git/hardened.rs:78-96` and `agent_defs.rs:358-359` |
| `listOf(text)`, `textOf(list)` | one word per line (decision 7) |
| `sameContent(a, b)` | limits and notes equal in the host's form (decision 8, AC221) |
| `groups(fields)` | `{ bound, unused }`, each `{ path, label \| null }[]`, in the host's order, by `bound` only (AC190) |
| `stateWord(s, say)` | the five words; any other word is "không đọc được" (AC196) |
| `movesFrom(s, where)` | the targets offered. `where` is `"editor"` (a Role the Desktop lists and that reads "Khớp host"), `"editor-other"` (a Role the Desktop lists that reads otherwise), `"row"` (a record whose Role the Desktop does not list) or `"unreadable"`. Editor: Đã cấu hình or Tạm dừng give `available`; Sẵn sàng gives `paused`; every state but Chấm dứt gives `terminated`. Editor-other and row: the same without `available`. Unreadable: `terminated` only. An unknown state word gives none (AC204 to AC207) |
| `summaryLines(def, say)` | the bound paths only, as answered: an empty list is "không cho phép gì", an unset budget value "không đặt trần", then the one line on the Grant (AC193, AC195) |
| `notice(last, form)` | `null`, `"first"`, `"pause"` or `"void"` by the table of 21.3 (AC202) |
| `moveNotice(s, to)` | `null`, `"void"` (from Đã cấu hình to Sẵn sàng) or `"end"` (to Chấm dứt) |
| `formOf(def)` | the form of the last answer; `formOf(null)` is the draft of Q27 a: runtime `claude`, everything else empty (D81) |
| `sameLimits(a, b)` | the host's comparison of limits (decision 7) |
| `hostForm(def)` | limits and notes in the host's form (`agent_defs.rs:338-354`): `notes.rules` sorted by scope then name and de-duplicated, CRLF to LF in the five texts, the ceiling's lists sorted and de-duplicated; used by `sameLimits`, `sameContent` and the `exists` compare (AC199) |
| `numberError(path, text)` | decision 7 |
| `saveArgs(role, last, form)` | `{ role, version, limits, notes }` (decision 7) |
| `moveArgs(rec, to)` | `rec` is `{ role, version }` (an `AgentDef` or an `AgentUnreadable`, which holds only these two, `agent_def.rs:135-138`); returns `{ role, version, to }`; throws for a target outside the three (AC206); the screen calls it only with a target `movesFrom` offered |

`src/lib/agentDefs.check.ts` holds the named cases of AC190, AC193, AC196, AC197, AC202, AC206, AC211, AC215 and AC220, plus:
- `capOf` over `host_too_old`, `not_local`, `forbidden`, `no_host`, a plain string and a changed message;
- `fillDef` on **host-shaped JSON** (no empty list, no unset value, no `unreadable`, no `decidedBy`): every key back, and `sameLimits` of that and of the same record with the keys present is true;
- `roleSync` (same after shaping, a missing `skills` or `builtin`, a decomposed and an untrimmed name read "same", one field different with `differingFields` naming it, absent);
- `movesFrom` for each `where` and each state: a row and editor-other never give `available`; unreadable gives `terminated` only; `moveArgs` of an `AgentUnreadable`;
- `numberError` at each bound, "0,5" as 0.5, "abc" as an error, 0 turns and 0 seconds as errors;
- `listOf`/`textOf` round trip of `Bash(git log --format=%h,%s)`;
- `secretField` gives `null` for every entry of `SEED_ROLES` (a shipped Role can always be pushed);
- `hostForm` of rules out of order and CRLF texts;
- `saveArgs` never carries a key it was not given a path for;
- the i18n pattern of `columnRules.check.ts:395-411`: every sentence the lib says through `say` has a line in `en.ts`.
It joins the `check` script of `package.json` (22.7 says how).

The words, proposed (the engineer may improve them within the rules). Labels must not contain a label of the Role editor, because tests find fields by a substring of their label (`e2e/app.spec.ts:6566`, `getByLabel("Chỉ dẫn")`): Runtime; Cách chạy; Trần model; Chế độ quyền; Công cụ được dùng; Công cụ không bao giờ dùng; Số lượt tối đa; Chi phí tối đa (USD); Thời gian tối đa (giây); and, in "Chưa dùng": Lời nhắc hệ thống, Quy tắc kèm theo, Bộ nhớ, Giao lại việc, Mẫu đầu ra, Cách đánh giá. **Constraints the check enforces:** no string of the unused group but its header sentence holds "giới hạn", "chặn" or "cấm" (AC192); none of the summary's own strings holds those, nor "thư mục", "repo" or "ngoài" (AC195; a tool word the owner typed is shown as typed). The words are Vietnamese through `tr(...)`, English in `src/lib/en.ts`.

### 22.3 The hook `src/lib/useAgentDefs.ts`

State: `phase` (`off`, `loading`, `old`, `forbidden`, `error`, `ready`), the coded error of the list, `defs`, `fields`, `unreadable` (all through `fillDef`), `hostRoles` (or the text of the `role_list` refusal), `busy` (a write in flight), and `seq`, which rises on each read applied. Reads are numbered and an older answer is dropped (decision 12). Actions: `retry()`; `save(args)`; `move(args)`; `push(role)` (decision 6: secret check, `role_list` again, confirmation chosen from it, `role_save`); `rolesAgain()`. Each write sets `busy`, returns the host's error or nothing, then reads again. On `exists` (AC199) `save` re-reads, compares the new record with what was sent in the host's form (`hostForm`) and returns no error when they are equal; otherwise it returns the host's message once, and the form applies the rule of decision 8 to that read (AC221). No action sends anything on its own: no timer, no retry, no write on mount.

### 22.4 The screen

| File | What it holds |
| ---- | ------------- |
| `FrameworkPanel.tsx` | mounts the hook; passes it to `RoleEditor`; under the list, rows for records whose Role the Desktop does not list (a tombstone, an extension's Role, a Role deleted from the Desktop's file only, D85), by id and state, with no field: such a row offers `movesFrom(s, "row")` (Tạm dừng from Sẵn sàng, Chấm dứt from every state but Chấm dứt, **never** Sẵn sàng), so an available agent always has its brake on screen, and says as visible text "Role này không còn trong Desktop: ở đây chỉ dừng hoặc chấm dứt được." (a pause from a row cannot be undone here; risk 11); an unreadable record not in the list offers Chấm dứt only (AC207); the Xoá confirmation of decision 15 |
| `RoleEditor` (same file) | with `phase === "ready"`, the hint "Đừng dán khóa API, mật khẩu hay token vào đây." under each of its text controls, **outside** the `<label>` (so the label text stays as tests find it), each control `aria-describedby` its own hint (AC209); `AgentDefSection` **after** the Role's button row (Lưu role, Hủy, Xoá), so the Role's buttons keep their place. `off` and `old` render nothing new (AC187); every other phase renders the section, whose own states follow |
| new `AgentDefSection.tsx` | region "Định nghĩa agent": the sync line (Khớp host, Khác host, Chưa có trên host) and "Đưa lên host"; the loading line (`role="status"`); the error or `forbidden` line (`role="alert"`) and Thử lại; "Tạo định nghĩa" when the Role is on the host and has no record; the sentence that the definition needs the Role on the host otherwise; the state (`stateWord`), the version and the time of the last availability change; the move buttons with their disabled reasons as visible text; the summary "Agent được phép"; the form. **One** `role="alert"` in the section for the host's refusals and the secret check of the push, **one** in the form near Save |
| new `AgentDefForm.tsx` | the bound group (runtime and "Trần model" text inputs, three run-mode checkboxes, three one-word-per-line textareas, three numeric text inputs, each with the hint outside its label); the notice `role="status"` beside the group as soon as `notice(...)` is not null, with the heal sentence when it speaks of rules; the "đổi ở nơi khác" line with "Dùng bản trên host" and "Giữ bản của tôi" (AC221); "Chưa dùng" in `ui/collapsible`, keyed on `seq` so it is collapsed after every opening, read and save (AC191), its header the sentence of 4.2, five textareas with the hint, and the rules as a list of entries, each a scope pick (ikeTerm or global) and a name input with the hint (the host takes `iketerm` or `global` and a plain name, at most `RULES_MAX`, `agent_defs.rs:402-406`; the Desktop reads no list of rules, so it offers no choices and judges no name); Lưu định nghĩa, "Hủy sửa định nghĩa" (back to the last answer; its own name, not the Role's Hủy), the host's refusal `role="alert"` near Save; `useDraft(dirty, …)` (AC200). Every control disabled for Chấm dứt or an unknown state |

States, in order of precedence: `off` and `old` render nothing; `loading` a line; `forbidden` its line and Thử lại; `error` a line and Thử lại, the Role form still usable; then, with `ready`: a record in Chấm dứt or in `unreadable` as AC207 (**before** the sync state, so an ended agent is never shown as a Role to push first); the Role not on the host: the sync line and the push only; on the host with no record: "Tạo định nghĩa"; with a record: the section. `role_list` refused: the sync line says the host's text, the push is not offered, Cho Sẵn sàng is disabled (decision 8); the definition still shows.

Keyboard: native buttons, inputs and checkboxes in reading order (sync line, push, state, moves, form, "Chưa dùng", Save, Hủy); the collapsible opens on Enter and Space; every confirmation focuses Hủy; no shortcut sends a save, a move or a push. Every control has a label or an `aria-label`.

### 22.5 The contract both owners build to

- **Calls** as in 22.1 decision 1, with no `hostId`; `host_monitor_rule_approve` gains `approvalHash` only when the row holds one.
- **When a button is offered** (decisions 6 and 8): "Đưa lên host" is absent when the sync line reads "Khớp host" and disabled while the Role form is dirty or new or a write is in flight; Cho Sẵn sàng is offered from Đã cấu hình and Tạm dừng in the editor only, enabled only with "Khớp host", and disabled while the definition form is dirty; a row of 22.4 never offers it; Tạm dừng and Chấm dứt are never disabled by a dirty form or the sync state; every move is disabled while a write is in flight; every disabled reason is visible text; every field and button of the definition is disabled for Chấm dứt and an unknown state.
- **Names** the tests find: region "Định nghĩa agent"; region "Agent được phép"; buttons "Đưa lên host", "Tạo định nghĩa", "Lưu định nghĩa", "Hủy sửa định nghĩa", "Cho Sẵn sàng", "Tạm dừng", "Chấm dứt", "Thử lại", "Dùng bản trên host", "Giữ bản của tôi"; the collapsible trigger "Chưa dùng"; the field labels of 22.2, found with `exact: true` (the Role editor's "Model (khi chưa ghép với agent của repo)" and "Chỉ dẫn" share words with them); the sync words of 22.4; the notice and the loading line `role="status"`; the error line and the refusals `role="alert"` (one in the section, one in the form). A `data-testid` is added only where a name is not unique.
- **Mock** (`e2e/mock.ts`, QA's):
  - `state.agentDefs?: AgentDefsOk`; while absent the three `host_agent_def_*` throw `{ code: "host_too_old", message }`. `state.agentDefsError?` (a `{ code, message }`, e.g. `forbidden` with the host's text) makes the list throw it every time. `state.agentDefsDelayMs?` makes the list answer late, as `wfListDelayMs` does (`mock.ts:46-47`), so the loading line can be seen.
  - **Answers are host-shaped**: an empty list, an unset value, `decidedBy`/`deciderId`/`decidedAt` when unset and `unreadable` when empty are **left out**, as the host does (`host_proto/agent_def.rs:20-42`, `:88-93`, `:146`); a fixture may still hold them, the answer drops them.
  - `state.hostRoles?: Role[]` answers `role_list`; while absent `role_list` throws the string of an old host. `role_save` stores into `state.hostRoles` and answers the Role; `framework_import` fills `state.hostRoles` too (the fresh host of decision 5).
  - Save and move answer like the host (lists sorted and de-duplicated, the version raised, `configured` computed by the mock). The save accepts a request with the empty and unset keys present (`[]`, `null`) or left out, as the host's serde does. A refusal per command is set by the test (once, or every time), `forbidden` included.
- **The request's shape:** `saveArgs` sends the **filled** form: every key of the 15 paths present, `[]` for an empty list and `null` for an unset value (the host reads `null` as none and `[]` as empty). A test that compares the recorded `limits` with a fixture fills the fixture the same way first (missing list `[]`, missing value `null`).
  - `host_monitor_rule_approve` records its arguments in `calls` and throws `state.monitorApproveRefusal` when set.
  - The engineer and QA change this contract only through the EM.
- **What the tests assert besides the screen** (code review M8, so a screen that bypasses the lib fails): the AC194 and AC198 tests read the recorded `host_agent_def_save` arguments (keys exactly `role`, `version`, `limits`, `notes`; on a notes-only save `limits` deep-equals the fixture's); one AC190 test flips one flag in the mock's `fields` and finds the field in the other group on screen; every test of 22.8 "to which host" reads that no recorded call carries `hostId`. Under `StrictMode` a read may run twice: a test asserts "no other `host_agent_def_*` or `role_*` call" by name, never a count of reads; "never sends again" waits for the re-read call to appear, then counts the writes. Times use a fixed format and `timezoneId`; decomposed strings are written as `\u` escapes.

### 22.6 Impact by file

| File | Change | Owner |
| ---- | ------ | ----- |
| `src/lib/agentDefs.ts`, `src/lib/agentDefs.check.ts` | new (22.2) | frontend |
| `src/lib/useAgentDefs.ts` | new (22.3) | frontend |
| `src/components/settings/AgentDefSection.tsx`, `AgentDefForm.tsx` | new (22.4) | frontend |
| `src/components/settings/FrameworkPanel.tsx` | hook, rows, hints, section | frontend |
| `src/lib/hostMonitors.ts`, `src/components/HostMonitorList.tsx` | decision 9 | frontend |
| `src/lib/columnRules.ts`, `src/lib/columnRules.check.ts` | decision 10 | frontend |
| `src/lib/en.ts` | the new words | frontend |
| `package.json` | one entry in `check` only | frontend in the work tree; the EM commits it by hand (22.7) |
| `docs/ui-sandbox/<preview>.html` and its README | the preview, first | frontend |
| `e2e/mock.ts` | 22.5 | qa |
| `e2e/agent-definitions.spec.ts` | new: every Playwright test of 21.5, AC212 and AC213 included | qa |
| `e2e/capture-design-framework.spec.ts` | captures of the new frames | qa |
| `docs/framework.html`, `docs/frd/*` (generated), `docs/design/manifest.js` | flows and frames (AC217) | EM |
| `src/lib/workflows.ts`, `src/lib/framework.ts`, `e2e/app.spec.ts`, anything in `src-tauri/` | unchanged | — |

### 22.7 Task split

- **F1 (frontend-engineer), first, its own commit: the three debts.** `columnRules.ts` and `columnRules.check.ts` (decision 10), `hostMonitors.ts` and `HostMonitorList.tsx` (decision 9), their `en.ts` lines. Checks: `npx tsc --noEmit`, `columnRules.check.ts`, `i18n.check.ts`, prettier through `rtk proxy`, `npm run lint`; the EM runs `cargo test --manifest-path src-tauri/Cargo.toml --lib ac71_` before that commit.
- **Q1 (qa-engineer), at the same time as F1: the mock** (22.5), from 21.5 and 22.5, not from the code. It lands **before** F2 is merged and before any new e2e: it is what makes the unedited `app.spec.ts` Role tests and the design captures see the old screen.
- **F2 (frontend-engineer), after F1: the rest.** F2.0 the preview in `docs/ui-sandbox/` and its README (no wait for approval, only the design system); F2.1 `agentDefs.ts` and its check; F2.2 the hook and the components; the `en.ts` lines. One engineer for F1 and F2, because `en.ts` is touched by both. Checks: `tsc`, the four `.check.ts` of AC219, prettier, lint.
- **Q2 (qa-engineer), after Q1, at the same time as F2:** `agent-definitions.spec.ts` (with the AC212 and AC213 tests), then the capture frames. Each test run alone with `--workers=1` once F2 is in.
- **E (EM), after F2 and Q2:** the flows of `docs/framework.html`, the FRD regenerated, the manifest rows, `node scripts/frd.mjs --check` and the design check, `git diff --stat` for AC216, `ac71_` again (AC219).
- **`package.json` (code review M7).** Its `check` script is one JSON line, and the work tree holds another ticket's uncommitted edit of the same line (H6). F writes the `agentDefs.check.ts` entry in the work tree as usual; **the EM commits a hand-built `package.json`**: the file at `HEAD` plus only that entry, written to the index with `git hash-object -w` and `git update-index --cacheinfo` (as for IKE-343), never by staging the work-tree file. F gives the EM the exact entry text.

Mapping: the pure checks are F's (AC190, AC193, AC196, AC197, AC202, AC206, AC211, AC214, AC215, AC220); the Playwright tests are Q's (AC187 to AC189, AC190's flipped flag, AC191, AC192, AC194, AC195, AC198 to AC201, AC203 to AC205, AC207 to AC210, AC212, AC213, AC220's no-call test, AC221); AC216 to AC218 and the `ac71_` run are E's; AC219 is everyone's list.

### 22.8 What `security-reviewer` checks

- **What is sent.** A full Role (its instruction is prompt text) by `role_save`, after the Desktop's own secret check (`secretField`, AC220), because the host checks no secret shape in a Role (`host/workflow.rs:51-97`); a refused push shows the field's name in the section's alert only, never in a log, a toast or an event; a definition by `host_agent_def_save` (`saveArgs` carries the 15 paths only, no key named `token`, `secret`, `env`, `dirs`, `gates` or `password`, AC211); a move by `host_agent_def_move` (three targets).
- **To which host.** This machine's host only. The guarantee for `role_list` and `role_save` is the Desktop's, not the forward's (decision 3): check that no call of the five carries `hostId`, that the hook has no host argument, and that they run only after a list answer from `host_agent_def_list`. A test in Q asserts the calls carry no `hostId`.
- **Who decides.** The owner's click on its own button after one confirmation: the push, the first save, a save with a notice, Cho Sẵn sàng and Chấm dứt. No timer, retry, mount effect, default or shortcut sends any of them (D79); Tạm dừng is direct (a brake). The host decides the rest: `desktop_only`, the proven key (`item_decider`), the audit key and the version compare.
- **What the owner approves is what runs.** Cho Sẵn sàng is enabled only when the Role reads "Khớp host" and the host's Roles were read (decision 8), and only in the editor: a row for a Role the Desktop does not list offers Tạm dừng and Chấm dứt only. The confirmation and `moveArgs` come from one `def` taken at the click; moves are disabled while a write is in flight. A notice that speaks of voided rules also says that a rule runs again with no click when the content returns to the approved one (21.3, `monitors.rs:270-275`). A read that brings a definition changed elsewhere never lets a stale form be saved over it unseen (AC221).
- **What the record shows.** A push for a Role with a definition writes the audit row `agent_def.saved` (`role_save_def`); a push for a Role without one leaves only the event `role.saved` (role id only). That is the host as built.
- **Unchanged and stated:** a fresh host still takes every Role once through `framework_import`, with no click, no NFC and no secret check (decision 2). `role.save` is answered **inline on the connection thread** (`server.rs:503`, not `item_off`), and for a Role with a record `def_signer` may wait up to 5 seconds for the key store (`agent_defs.rs:852-856`), so a push can hold this Desktop's link to the host for that long; `framework_import` has no such wait (it takes no signer). The push is disabled while in flight (decision 6).
- **Handovers (host steps, not this one; the EM opens the tickets):**
  1. move `RoleSave` and `RoleDelete` to `item_off`, as `AgentDefList` and the `item.*` writes are, so a key-store wait never holds the link;
  2. make `role_save`, `role_list` and `role_delete` refuse a remote host on the Rust side (`local(...)`), so local-only is no longer the Desktop's rule alone. Adding it now would edit `src-tauri/` (AC216) and change the remote `framework_import` flow's neighbours, so it waits for a host step.
- **Text and secrets** as 21.9: text only, no credential field, the hint under every text control, the ceiling's word shown in the alert of its answer and nowhere else (no log, toast history or copy).
- **`approvalHash`** is a digest, not a secret; it is taken from the row rendered at the click.

### 22.9 What `code-reviewer` checks

- Every answer goes through `fillDef` in the hook and nowhere else reads a raw one; `saveArgs` picks paths by name; `sameLimits`, `sameContent` and the `exists` compare use `hostForm`, which matches the host's `normalize` (`agent_defs.rs:338-354`); numbers are text inputs parsed with the Grant's bounds; lists are one word per line.
- `capOf` reads the code only (`forbidden` its own line); the list comes before `role_list`; the old screen renders nothing new and makes one call; reads are numbered and an older answer is dropped.
- `roleSync` uses one shaping function for both sides, field by field, name through `nameNfc` on both (decision 5); the push acts on the saved Role, runs the secret check, reads `role_list` again at the click, and is disabled while the form is dirty or new or a write is in flight.
- `movesFrom` takes where the record is shown: rows and editor-other never offer `available`; `moveArgs` takes `{ role, version }` so an unreadable record can be ended; Cho Sẵn sàng needs "Khớp host" and a clean form; Tạm dừng is never disabled by a dirty form; the move uses one `def` taken at the click; a read keeps or replaces typed values as decision 8 says (AC221); "Chưa dùng" is keyed on `seq`; `useDraft` covers the definition form and stops after Chấm dứt.
- Labels do not contain a Role editor label; hints sit outside the `<label>`; one alert per area; the section sits after the Role's button row.
- `approveRule` re-reads in `finally`; `export const REASONS` keeps `ac71_` passing (no earlier `const REASONS` or `asReason`), and the check imports it.
- No Tauri import in `agentDefs.ts`; nothing under `src-tauri/`; the new files follow the design system (`ui/`, tokens, `lucide-react`) and `tr(...)`.

### 22.10 Risks

1. **The push voids rules by design** (Q26 a). The confirmation says so and names the fields that differ; it cannot say which rules (D80). A later push that puts the approved text back heals them with no click; the notice says so.
2. **The first save stops the Role from starting runs** until Sẵn sàng (Q8 a). The confirmation says so; a definition cannot be removed.
3. **A stale screen**: no polling, so a change made elsewhere shows only at the next opening or retry; the host's version compare refuses a stale save or move, the screen re-reads, and AC221 keeps a stale form from being saved unseen.
4. **`role_*` errors have no code**: an old host's or a refused push's text is shown as the host wrote it, in the host's language.
5. **The mock default** changes every spec that opens the Roles part; Q1 must land before F2, or `app.spec.ts` and the design captures fail.
6. **`ac71_` reads `columnRules.ts` as text**: a comment holding `const REASONS` above the list breaks it.
7. **`package.json`** has another ticket's uncommitted edit of the same line: the EM commits a hand-built file (22.7).
8. **The Desktop's secret check is a copy of the host's shapes** (AC220): it finds what the host's definition check finds, not every secret, and must follow the host if the host's shapes change.
9. **The push can hold the link up to 5 seconds** while the host waits for the key store (22.8); the host ticket of handover 1 removes it.
10. **The Dev app usually shows the `forbidden` line** until the Dev Desktop is accepted (`SandboxGuard.tsx:581`): that is the host's rule, shown with its pointer.
11. **A pause from a row is one-way on this screen.** A record whose Role the Desktop no longer lists offers no Sẵn sàng (S-M2). A shipped Role comes back with its id through "Khôi phục mẫu" and is then edited as usual; **a Role of the owner's own deleted from the Desktop's file cannot come back with the same id** (new Roles get new ids), so its paused agent can only be ended here. The brake stays direct (D76). A later step (the Agent Board of V2-8, which can show the host's Role text) may offer Sẵn sàng there.

### 22.11 Spec corrections made with this section

- 21 status line and 21.11: open to decided, with the pointer to `PLAN.md` section 6.
- AC187: the mock throws `unmocked command` (read as `internal`), not `host_too_old`; the mock gains explicit handlers (22.5).
- 21.2: the "not checked" other paths are answered in 22.1 decision 2.
- AC207 (edited after the reviews): a record whose Role the Desktop does not list offers only Tạm dừng and Chấm dứt, never Sẵn sàng; an unreadable record's Chấm dứt is built from its Role and version alone. Q's test of AC207 covers one such row in Sẵn sàng.
- 21.3: the push row of the table (a Sẵn sàng agent stays Sẵn sàng; the next start uses the new text), the paragraph "A void heals by itself", and the "Text" paragraph (the host checks no secret shape in a Role; the Desktop does, AC220).
- AC188 (`forbidden`), AC189 (push gating, re-read at the click, field names), AC195 (the screen's own words), AC202 (the heal sentence), AC204 (Khớp host), AC217 (the manifest rows: `framework.role`, four `framework.role.*`, `framework.roles`), AC219 (`i18n.check.ts`); new AC220 and AC221; the count is 35; 21.7 and 21.9 point to AC220.

### 22.12 Revision log (design reviews, 2026-12-19)

Each claim was checked in the code before the text changed.

| Finding | Verified at | Change |
| ------- | ----------- | ------ |
| S-M1 Sẵn sàng while "Khác host" | `agent_defs.rs:473-489` (`configured` from the host's Role), `:861-872` | decision 8, AC204, 22.5, 22.8 |
| S-M2 / C-M4 rows offer `available` | 22.4 as written, `movesFrom` | `movesFrom(s, where)`, AC207, 22.4, check cases |
| S-M3 a void heals with no click | `monitors.rs:270-275` (`approved == now` gives no void) | 21.3 paragraph and push row, AC202, decisions 6 and 13 |
| S-M4 no secret check on a Role | `host/workflow.rs:51-97` (sizes, words, plainness only) | `secretField`, AC220, 21.3 "Text", 21.9, 22.8 |
| S-M5 a stale form undoes a change made elsewhere | decision 8 as written | `sameContent`, decision 8, AC221 |
| S-m1 one `def` per move; moves off while a write is in flight | decision 8 | decisions 8 and 13, hook `busy` |
| S-m2 22.8 wrong on `framework_import`'s wait | `workflows.rs:237-249` (no signer); `server.rs:503` (inline); `agent_defs.rs:852-856` | 22.8 corrected, push disabled in flight, handover 1 |
| S-m3 re-read at the click; field names; Sẵn sàng stays | 4.2 (Role fields never pause) | decision 6, AC189, 21.3 push row |
| Handover: local-only is the Desktop's rule | `pty_host.rs:1605-1617` | handover 2 in 22.8 |
| C-B1 the host omits empty and unset keys | `host_proto/agent_def.rs:20-42`, `:88-93`, `:146` | decision 14 `fillDef`, 22.5 host-shaped mock, check case |
| C-M1 `forbidden` | `server.rs:215-217`, `:718`; `SandboxGuard.tsx:580-596`; `ErrorCode::Forbidden` is `"forbidden"` (`host_proto/tests.rs:496`) | decision 4, `capOf`, AC188, 22.4, 22.5, risk 10 |
| C-M2 22.4 contradiction; no loading hold in the mock | 22.4 as written; `mock.ts:46-47` | `RoleEditor` row, `agentDefsDelayMs` |
| C-M3 an unreadable record holds role and version only | `agent_def.rs:132-138` | `moveArgs(rec, to)`, AC207, check case |
| C-M5 a tool word may hold a comma | `host/runtime/claude/sandbox.rs:974-987` (the path in the review was short) | one word per line, `listOf`/`textOf`, round-trip case |
| C-M6 `type="number"` and lower bounds | `grant.rs:48`, applied by `agent_defs.rs:386-397` | decision 7 |
| C-M7 `package.json` staging | work tree (H6 edit) | 22.7 |
| C-M8 lib-only checks | 21.5 | 22.5 "What the tests assert", 22.7 mapping |
| C-m1 trim and NFC on both sides, field by field | `workflows.ts:80-99` | decision 5 (a decomposed or untrimmed name now reads "khớp") |
| C-m2 `exists` compare in the host's form | `agent_defs.rs:338-354` | `hostForm`, 22.3 |
| C-m3 ended and unreadable before "not on host" | 22.4 | precedence paragraph |
| C-m4 label clashes, cancel name, alerts, hint placement, section place | `e2e/app.spec.ts:6566` | 22.2 words, 22.4, 22.5 names |
| C-m5 `StrictMode` | `main.tsx:26` | decision 12, 22.5 |
| C-m6 test hygiene | — | 22.5 |
| C-m7 i18n pattern; `i18n.check.ts` | `columnRules.check.ts:395-411` | 22.2, AC219 |
| C-m8 roles of the lines; visible disabled reasons | — | 22.4, 22.5 |
| C-m9 Xoá sentences; draft guard after Chấm dứt | `FrameworkPanel.tsx:148-163`, `draftGuard.tsx:36-43` | decision 15, decision 8 |
| C-m10 `export const REASONS` | `agent_runs_tests.rs:1673` (splits on `const REASONS`) | decision 10 |
| Notes: F1/F2 split; mock before e2e; the fresh host; AC195 scope; manifest rows | `App.tsx:1493`; `manifest.js:111-116` | 22.7, decision 5, AC195, AC217 |

Also settled while revising: the `exists` re-read goes through the AC221 rule too (a stale save never becomes an unseen overwrite); the request carries the filled form and the mock accepts both shapes (22.5); the heal holds for column rules as well (`column_rules.rs:300-309`); a pause from a row is one-way on this screen (risk 11); Cho Sẵn sàng reads `role_list` again at the click; `secretField` passes every shipped Role.

Not taken: none. One finding narrowed: C-m1's trim and NFC on both sides makes a Role whose host copy differs only by an untrimmed or decomposed name read "khớp". The host then holds other bytes for the name, but no run depends on them, and a push would rewrite only those bytes.

## 23. Step V2-7 in full: the Desktop edits Đội, departments and uses, and picks a typed assignee

**Status: decided, designed in section 24.** The four questions (Q31 to Q34, 23.11) were decided "a" each (`PLAN.md` section 6). Written 2026-12-21 by the analyst for IKE-347. Sections 1 to 22 are not edited, except one pointer in the V2-7 row of 3.1; 23.6 lists every sentence of them that this step changes. Criteria are numbered AC222 to AC262 (41); they are written for the **recommended** answer of each question and say where an answer changes them. **Findings that shape the step (23.2): (1) the Desktop has no flag for any of the three caps this step needs, and one of them (`item_assignee`) has no read to probe it with; (2) a refused typed write would, as `viec.ts` is written today, switch the whole Việc board off; (3) the Desktop has no way to turn a folder into a repo id, so a "repo" label can be picked only from the ids the Desktop has already been given; (4) with no screen allowed to start a run (Gate C), nothing in the Desktop starts a run from a use after this step.**

### 23.1 Goal

The owner creates, edits and deletes an **Đội**, a **department** and a **use of a workflow** (the label of a department's use of an ikeTerm workflow, or of a repo's own workflow) from the Desktop, and picks a **typed assignee** for a Việc (an agent, an Đội or a use; a person stays the text it is today) from a picker in place of today's text box. Every value on these screens is the host's last answer; every refusal is the host's words, as text; nothing is saved, deleted or sent twice without the owner's click. The plan's words are "Teams; assignee = person, agent, team or workflow" (3.1, ticket table). Why now: V2-3, V2-4 and V2-5 are built and every command of them has a forward and no caller (`pty_host.rs:2239-2276` says "No screen calls them yet"); the V2-6 agent list is the pick list of a lead, a member and an assignee; V2-8's board stands on the same records.

### 23.2 Today (read in this session; nothing was compiled or run)

- **The forwards exist and have no caller.** `host_team_list|save|delete`, `host_department_list|save|delete` and `host_workflow_use_list|save|delete` are registered (`src-tauri/src/lib.rs:395-403`; `pty_host.rs:2239-2276`): this machine's host only, the cap first, `{ code, message }` errors (`host_too_old`, `not_local`, ...). A list takes no argument; a save and a delete take `{ args }`. The answers are the types of 16.3 and 18.3 (`TeamsOk { teams, unreadable }`, `TeamOk`, `DepartmentsOk`, `DepartmentOk`, `WorkflowUsesOk`, `WorkflowUseOk`; a delete answers nothing). **No `.ts` or `.tsx` file calls any of the nine** (a search of `src/` for `host_team_`, `host_department_` and `host_workflow_use_` finds none), and `e2e/mock.ts` has no handler for them, so an unanswered command throws `unmocked command: ...`, which the Desktop reads as `internal` (the trap of AC187).
- **There is no flag for the three caps.** `HostStatus` (`pty_host.rs:1479-1499`) carries `tasks`, `delegation`, `workflows`, `item_start`, `column_rules` and `api`, and nothing for `agent_defs`, `teams`, `workflow_uses` or `item_assignee`; this step may not edit `src-tauri/`. `teams` and `workflow_uses` each have a list call whose code tells the cap (the way V2-6 learns `agent_defs`, D73). **`item_assignee` has no list**: it is learned only from the answer to a write that carries the typed key (`viec_ready(CAP_ITEM_ASSIGNEE)`, 20.8), which answers `host_too_old` with no frame sent.
- **A `host_too_old` from any `host_item_*` call switches the Việc screens off.** `capsAfter` (`src/lib/viec.ts:374-380`) returns `none` for `host_too_old` from a `host_item_*` command, and `write` (`src/lib/useViec.ts:146`) refuses every write while the caps are not `ready`. A typed write refused for the missing cap `item_assignee` has exactly that code and that prefix, so **as written today it would turn off the Việc board for a host that only lacks this one cap** (release holding V2-4 without V2-5 is allowed, 19.3).
- **The assignee is a text box.** `ViecDialogs.tsx:235-238` ("Người làm", `Input`), prefilled from `item.assignee ?? ""` (`:94`) and sent through `createArgs` (`viec.ts:297-310`) and `editArgs` (`:319-346`): the text goes in only when it differs from the stored one, and an emptied one goes in `clear`. `ViecDetail.tsx:376` shows it as text ("—" when none). `e2e/viec-board.spec.ts:625` finds the box by its label "Người làm". `WorkItem` (`viec.ts:22-45`) has `assignee: string | null` and `repoId: string | null`, no typed value; `ItemCreate` and `ItemEdit` (`:168-194`) have no `assigneeTarget`. The board's card was not read (a search of `src/` for `assignee` finds none in a card component).
- **Where a repo id comes from.** In `src/` the only places that hold a repo id are `WorkItem.repoId` (`viec.ts:39`) and, once a use exists, `UseFolder.repoId` (18.3). The Tauri command `repo_main_worktree` (`pty_host.rs:2278-2283`) turns a folder into the **path** of its main worktree, not into an id, and a search of `lib.rs` and `pty_host.rs` finds no command that returns a repo id for a path. Only 15.3 says where the Desktop gets one: "where the Desktop gets one is V2-7's (the Việc's `repoId` answer)".
- **Pickers and names the Desktop already has.** A native folder dialog (`@tauri-apps/plugin-dialog`, `ConfigSections.tsx:159`, `App.tsx:564`); the host's workflows as `{ id, name }` through `workflow_list` (`ViecGive.tsx:147`, `useColumnRules.ts:75`); the host's Roles through `role_list` (`useAgentDefs.ts:83`, plain-string errors); the Desktop's repos as paths (`ViecDialogs.tsx:56`); a repo's own workflows by name through the library (`FrameworkSection.tsx:142`, `names(lib, "workflow")`).
- **What V2-6 built and V2-7 reuses.** `nameNfc`, `capOf`, `fillDefs`, `stateWord` and the types of `src/lib/agentDefs.ts` (`:51`, `:54`, `:114`, `:261`); the numbered-read hook `useAgentDefs` (`src/lib/useAgentDefs.ts:71-76`, StrictMode runs an effect twice: an older answer never overwrites a newer one); the draft guard and `confirmDialog` (Hủy first, Enter never confirms); `type="button"` on every button of the section and the form (`AgentDefSection.tsx:67`, `AgentDefForm.tsx:287-371`), so that Enter in a text box submits nothing; the "Đừng dán khóa API, mật khẩu hay token vào đây." hint under each text control; the `forbidden` line pointing to Cài đặt › Agent › "Desktop được nhận"; the mock pattern `e2e/mock.ts:1153` (`host_agent_def_list`, an error switch, a delay switch, a once-only refusal switch).
- **The Framework section** has four parts in one `Segmented` (`FrameworkSection.tsx:20`: `FrameworkPart = "workflow" | "role" | "repo" | "gate"`, `:149-173`). The Agents view (`AgentsBoard.tsx`, mounted at `App.tsx:1461`) is V2-8's.
- **Việc of a target.** `item.list` takes an optional `status` and a `limit` (default 50, clamped 1 to 200, `host/tasks/items.rs:379`) and a cursor; its rows carry the typed value (AC154). `team.delete` and `workflow_use.delete` are refused while any Việc names the record, in every status, and the refusal names no Việc; 19.8 and 19.9 hand "a screen that lists the Việc of a target" to V2-7.
- **Starts.** `wfrun_start` is invoked by `ViecGive.tsx:237` and `BotChat.tsx:205`; its argument `workflowUse` (17.3) has no caller. The Desktop has other start paths that were not listed here.

**Not checked.** The ticket IKE-347 itself; `AgentsBoard.tsx`, the Việc card and `ViecView.tsx`, `ViecGive.tsx` beyond the two lines cited, `SettingsPage.tsx`; `src/lib/en.ts`; whether `useViec`'s list read passes an unknown key (`assigneeTarget`) through unfiltered; the Segmented's keyboard behaviour; `docs/framework.html` and the design frames; how many Việc, Đội or uses a real store holds. `docs/frd` and generated files were not opened (not edited). Windows and Linux were not run (the folder dialog and the host's folder compare differ by platform: AC262, manual).

### 23.3 What changes (behaviour, in the form "what", never "how")

**Three caps, three decisions (D87).** Nothing is probed in a way that writes. On the first opening of the screens the Desktop reads the lists once: `host_team_list` and `host_department_list` (cap `teams`), `host_workflow_use_list` (cap `workflow_uses`) and, for the pick lists, `host_agent_def_list` (cap `agent_defs`, V2-6), `role_list` and `workflow_list`. The decision is made on the **code** of each answer, never on its message (the rule of AC187): `host_too_old` and `not_local` give the **old screen for that part, with no button and no message**; `forbidden` gives the host's text with the pointer of AC188 and a retry; every other code (`no_host`, `proto_mismatch`, `internal`, a plain string) gives one line and a retry and leaves the rest of the screen usable. The Đội and department screens need `teams`; the use screens need `workflow_uses` and `teams` (a use names a department); the typed picker needs the three lists to have answered a list, **and** the cap `item_assignee`, which the Desktop learns only from the answer to its first typed write (see "The picker").

**Where the screens live (Q33).** Under the recommended answer, two new parts of Cài đặt › Framework beside "Workflow" and "Role": "Đội và phòng ban" and "Cách dùng quy trình" (the words of the second are Q31). A part is absent when its caps say so. The picker is not a screen: it replaces the text box in the Việc dialog.

**Agents on these screens.** An agent is a Role id with a definition (V2-1). Wherever an agent is shown or picked it is shown by **the name of the host's Role** (the name the host copies into a Việc's old text, 19.3), by its id when the host's Roles were not read or the Role is missing, and always with the **state word the host answered** (the five words of V2-6, plus `unreadable`). The Desktop never uses its own copy's name, and never computes a state.

**An Đội.** Fields: name, description, lead, members, repos, department (optional). The lead is one of the members (Q15). **New** members and a **different** lead must be available agents; the host checks it (Q16 with its follow-up), and the screen only helps: it offers as new members the agents whose state word is `available` and lists the others disabled with their state word as visible text. **A member the Đội already holds, and keeps, is shown with its state and stays in the list whatever that state is** (a paused or terminated member is not an error and never blocks a save: D41, AC114). A rename or a change of repo labels sends the members list exactly as the host last answered it. The list answers beside each lead and member **the state now** (`states`); the screen shows it, and shows a lead that is not available with a plain line ("Trưởng nhóm này chưa Sẵn sàng."). **The screen never says or implies that a lead approves, starts, assigns or decides anything** (D6, Q5: a lead only proposes, and V2-7 builds no proposal).

**A department.** Fields: name, description, lead ("người đứng đầu", required, needs no membership), repos. Its Đội are the Đội that name it, shown read-only on the department; an Đội moves to a department from the Đội's own form. A department that Đội or uses name cannot be deleted, and an Đội that a use names cannot be moved to another department or deleted (Q21); a Đội that a Việc names cannot be deleted (Q24). The host decides all of these; the screen shows its refusal text and, where the lists it already holds say why (uses naming an Đội), one visible line beside the control before the owner tries.

**Repos (Q32).** A repo on an Đội, a department or a repo use is a **label**: 32 lowercase hex characters, no check that the repo exists, no right or scope from it (Q17). Under the recommended answer the owner picks a repo only from the repos the Desktop has an id for: those of the Việc (`WorkItem.repo` shown by its folder name, `WorkItem.repoId` the label) and of the folders of the uses it has already read (`UseFolder.repoId`, no extra read). The Việc come from **one read, made on the owner's action** (the first time the repo control of a form is opened in a session of that form): `host_item_list` through `itemList`, no `status`, `limit` 200, continuing while the answer has `next` or holds 200 rows (the host gives `next` only for a page cut by size, 24.1 decision 3), keeping only each row's `repo` and `repoId`; a store of N Việc costs ceil(N/200) calls, stops at 25 pages or 20 seconds with a visible "chưa đủ" and an "Đọc tiếp" click, and nothing is read at mount. No hex is typed and none is computed by the Desktop. A repo label already on a record that the Desktop cannot name (no Việc or use gives it a folder) is shown as its id, is kept on every save and can be removed.

**A use.** Two kinds, never mixed (AC118):
- **An ikeTerm use:** a department (required), an Đội (optional, and only an Đội **of that department**), an ikeTerm workflow (from `workflow_list`), and **1 to 4 folders** the owner picks with the native folder dialog or types. The host checks each folder (an absolute path in a git repo on this machine) and stores the exact folder, in its canonical form; the screen shows the folder **as the host answered it**. The screen says what a folder does and no more: a run **made from this use** is refused outside these folders (a narrowing; 17.3, Q19 = b); it gives no run a folder or a right; it says nothing about a sandbox, a fence or "keeping a run in" a folder (the claim IKE-335 showed is not true of the host's fences). It also says that nothing starts from this screen.
- **A repo's own workflow:** a department (required), an Đội (optional), a repo (Q32) and the file name of the repo's own workflow (picked from the names the Desktop lists for that repo, or typed; 1 to 120 bytes). The screen says it is a **label**: the host never starts a repo's own workflow and never reads its file (17.3, T3); the owner runs it in their own Claude session, as today. There is no folder control for this kind.

A use has **no name** (D43): its row is built from the workflow's name (or the file name), the department and the Đội ("cả phòng ban" when none). A use whose ikeTerm workflow is gone is shown as such (`workflowGone`) and stays listed until the owner deletes it. A use is always deletable (AC126), except while a Việc names it.

**Starting from a use is not here.** V2-4 gave `wfrun.start` the argument `workflowUse` for a person's start at the Desktop. This step builds **no start, no "Chạy" button and no call that carries that argument** (Gate C); a use on these screens is a label and a narrowing that nothing in the Desktop yet makes use of (D95; the gap goes back to the EM, 23.6).

**The picker.** In the Việc dialog the "Người làm" text box becomes a picker of four kinds: **Người** (the box as it is today, same label, same rules), **Agent**, **Đội**, and **the use** (Q31). A department is never offered. The picker is offered **only** when `host_agent_def_list`, `host_team_list` and `host_workflow_use_list` have each answered a list; otherwise the dialog is **exactly today's**, with the one text box and no message. Each kind lists what the host holds and says what it can and cannot take (Q23):
- **Agent:** each definition with its state; only `available` ones can be chosen; the others are listed **disabled and marked "chưa Sẵn sàng"** with their state word; a host Role that has no definition is listed disabled as "chưa có định nghĩa" (the host answers `NotFound`).
- **Đội:** any Đội can be chosen; the line under it shows the lead and its state (a lead that is not available is shown, never a reason to refuse).
- **Use:** a repo use and an ikeTerm use whose workflow exists can be chosen; one whose workflow is gone is disabled ("quy trình đã mất"); an unreadable one is absent.
What the dialog sends (Q25, D60, D102): exactly **one** writer. A typed choice sends `assigneeTarget: { kind, id }` and **never** the text `assignee` and never `clear: ["assignee"]` in the same request (the host refuses both). Person sends the text as today. None sends `clear: ["assignee"]` alone, which empties both the text and the typed value. **A request that leaves the assignee as it is sends no assignee key at all** (an edit of the title keeps both; AC163). Sending the same target again to refresh a stale name is not offered (D92). The host's refusal is shown as the host says it, near Save, with the owner's input kept; after a refusal the lists are read again (the agent may have been paused meanwhile) and nothing is sent again by itself.

**When the host lacks `item_assignee`.** The first typed write to a host that has `teams` and `workflow_uses` and not this cap is refused with `host_too_old` and no frame is sent (20.8). The dialog then shows one line ("host này chưa có người nhận có kiểu; dừng các terminal rồi mở lại ikeTerm để chạy host mới", the host forward's own words), **returns to the single text box with everything else the owner typed kept**, and the Việc board and the rest of the Việc screens **keep working**: this answer does not turn the Việc caps to `none` (23.6). The picker stays off until the Desktop reads the host again (the next app start or host reconnect). Nothing is sent again by itself.

**How a typed assignee shows (Q34).** The Việc's detail shows the host's old text as the name (the name at assignment time, Q22), the kind word, and what the host says **now** from the typed value: for an agent its state word; `missing` as "không còn trên host"; `workflowMissing` as "quy trình đã mất"; `unreadable` as "không đọc được" (with the stored text as stored). When the typed value is absent the detail shows the text as today. An agent that is not available is shown as not available, never as ordinary. The board's card is not changed in this step. The dialog of a Việc opens its picker on the stored target, marked as above, and keeps it unless the owner changes it.

**The Việc of a target.** For an Đội and for a use the screen offers, on the owner's click only, "Việc đang giao": the Desktop pages `item.list` with no status filter (every status, Xong and Đã hủy included), 200 to a page, by the rule of 24.1 decision 3 (on while `next` is given or the page is full; 25 pages or 20 seconds, then "chưa đủ" and "Đọc tiếp"), keeps the rows whose typed value names that kind and id, and shows each by key, title and status as text. It exists because Q24 makes the refusal of a delete name no Việc (19.9). A failed page shows the error and the part read. The screen never edits a Việc's assignee from here: the owner changes it in the Việc dialog.

**What a read does to a form, a save, a refusal, a delete.** The same rules as V2-6, applied to each record (22.1 decisions 8, 12, 14 and AC198, AC199, AC221): every answer is filled at the hook boundary (a key the host leaves out is put back before anything reads it); reads are numbered and an older answer is dropped; **no polling and no event**: a change made elsewhere shows at the next opening or retry; a refused save keeps what was typed and shows the host's words once, as text; **`exists` has five meanings here** (a name taken, a stale version, a department that still has Đội, a record a use names, a record a Việc names): the screen never matches its text, re-reads the lists, shows the host's message once and **never sends again by itself**, and shows no error when the re-read record equals what was sent (the retried save of 16.1 decision 8); a re-read that brings a record changed elsewhere while the form is dirty keeps the typed values, names the labels of the fields that changed and disables Save until the owner picks "Dùng bản trên host" or "Giữ bản của tôi"; a delete asks once (Hủy first, Enter never confirms), is sent with the version last answered and is never retried. A refusal that says "mục {n}" names the n-th item **in the order the screen sent** (the screen does not re-sort a list before the host answers).

**Text and secrets.** Every value renders as text (no HTML, no Markdown). A name, a description and a file name have a text control with the hint "Đừng dán khóa API, mật khẩu hay token vào đây." outside its label; there is **no field for a token, a key, an environment value or a gate**. The host already refuses a URL with a user part, a token query value and a private-key block in these texts and names the field (AC82, AC117): the Desktop does **not** copy that check, it shows the refusal. A folder is a path of the owner's own machine: it is in no log, toast or event of the Desktop.

**Names.** The name of an Đội and of a department goes through the exported `nameNfc` of `agentDefs.ts` (D84) before it is sent. **The file name of a repo use is trimmed and not normalised**: it names a file, the host compares it exactly (17.9), and a decomposed spelling of a real file name must stay what the file system holds (D91).

**Old host, new Desktop, and the reverse.** This step changes nothing under `src-tauri/`: no wire, cap, `host_status` flag or forward. A new Desktop on a host without a cap shows that cap's old screen; an older Desktop on the same host sees no change. An older Desktop that edits the text of a Việc with a typed assignee clears the typed value (Q25); the new Desktop then shows a name and no typed value.

### 23.4 Stories (V2-7, owner's view)

- As the owner, I create an Đội with a lead and members I pick from the agents that are Sẵn sàng, and I see the state of each member now, so that I know who can work.
- As the owner, I rename an Đội, change its repos or its department, or remove a member, and a member that is paused or ended never blocks me, so that pausing an agent never locks a group.
- As the owner, I create a department with a lead and see its Đội, so that I group the Đội.
- As the owner, I record that a department uses an ikeTerm workflow in the folders I approve, or that it uses a repo's own workflow as a label, so that work is routed and grouped by department later.
- As the owner, I am told on the screen that nothing starts from a use, that the folders only narrow a start made from the use, and that the host never starts a repo's own workflow, so that I do not take a label for a launcher.
- As the owner, I pick the agent, the Đội or the use that holds a Việc, and I see which agents are not available and why, so that no Việc is parked on an agent that cannot take it.
- As the owner, I delete an Đội, a department or a use, and when a use or a Việc still names it I read the host's reason and can list the Việc that name it, so that I know what to clear first.
- As the owner, I see on a Việc that its agent was paused or ended, or its workflow is gone, so that I do not read a stale name as a live one.
- As the owner, I never paste a key by accident: every text box says not to, and the host refuses the shapes it can find.
- As the owner of an older host, I see the screens as they were, with no error, and my Việc board keeps working.

### 23.5 Acceptance criteria

Checks: a pure check run by node (`node --experimental-strip-types src/lib/<name>.check.ts`; proposed new libs `teams.ts`, `workflowUses.ts` and `assignee.ts`, each with its own `.check.ts` added to `npm run check`, and `viec.check.ts` extended), or **one named Playwright test** on the mock (`npx playwright test e2e/teams-uses.spec.ts -g "<name>" --workers=1` and `e2e/viec-assignee.spec.ts`; the names below are proposals, the engineer names them). `tsc` is part of every check. Nothing needs a real host unless the criterion says `manual`. The recommended answer of each question is assumed (23.11).

**The caps and the old screens**

- AC222: the old screens. The reads start when the Framework section opens, and no new tab is shown while the first read is going (24.1 decision 4). When the first read of Đội and departments is answered with the code `host_too_old` or `not_local`, the Đội and department part is absent (no button, no notice, no message); when the first read of uses is answered so, the use part is absent; the decision uses the `code` and holds when the message changes; every other control of the Framework section and of the Việc dialog works as before. `e2e/mock.ts` gains explicit handlers for the nine commands whose default is `{ code: "host_too_old" }` (23.2; AC257). Check: Playwright test "a host without Đội or uses shows the Framework section as before", table-driven over the two codes, a changed message, and each of the two caps alone.
- AC223: loading, error, forbidden, empty. While a read started by Thử lại is going its part shows a loading line (`role="status"`; the first read shows no tab, AC222); `forbidden` shows the host's text, the pointer to Cài đặt › Agent › "Desktop được nhận" and a retry; every other code (`no_host`, `proto_mismatch`, `internal`, a plain string) shows one line (`role="alert"`) with a retry and leaves the other parts usable; a host with no record shows an empty state with its create action. When no agent is Sẵn sàng, the create action of an Đội or a department is disabled and a visible line says a lead must be an agent that is Sẵn sàng. Check: Playwright test "Đội, department and use parts say when they are loading, failed, forbidden or empty", table-driven over the four codes and the no-agent case.
- AC224: one cap at a time. With `teams` answered and `workflow_uses` answered `host_too_old`, the Đội and department part works and the use part is absent; with `teams` answered `host_too_old` the use part is absent whatever `workflow_uses` says (a use names a department). Check: Playwright test "each part follows its own cap".

**Agents on these screens**

- AC225: name and state come from the host. Wherever an agent is shown or picked (lead, member, picker) its name is the name of the host's Role, its id when the host's Roles were not read or hold no such Role, and its state word is the host's answer, one of Nháp, Đã cấu hình, Sẵn sàng, Tạm dừng, Chấm dứt or "không đọc được" (a word the Desktop does not know, `unreadable`, or a missing key). The Desktop's own copy of a Role is never read for a name, and the Desktop never computes a state. Check: Playwright test "an agent shows the host's Role name and state" with a Desktop Role of the same id and another name (also asserted in `teams.check.ts`, "an agent is shown by the host's name and the host's state").

**Đội and departments**

- AC226: the lists show what the host answered. Each Đội shows its name, description, lead, members, repos, department, version, and **the state word of the lead and of every member from `states`**; each department shows its name, description, lead, repos, version and its Đội (the Đội that name it, read-only). A lead or member that is not available is shown with its state and, for the lead, the line "Trưởng nhóm này chưa Sẵn sàng." (a department's lead: "Người đứng đầu này chưa Sẵn sàng."). A paused or ended member is listed in its place and is not an error. Check: Playwright test "an Đội shows the state of each member now" over the six state words.
- AC227: unreadable rows. Each id in `unreadable` is listed with its id and version and "không đọc được", and offers **only** the delete action (the host's own way out: AC92). Check: Playwright test "an unreadable Đội or department offers only delete".
- AC228: the Đội form. Fields: name, description, lead, members, repos, department. New members are offered from the agents whose state word is `available`; every other agent is listed **disabled with its state word as visible text**; a member the Đội already holds is shown with its state and stays removable and keepable whatever the state; the lead is chosen among the members, and **every member that is not `available` is disabled in the lead control except the lead the record already has** (a kept lead is not checked again; a member made the lead is a new lead and the host checks it, AC86); the department select lists the departments the host holds and "Không có". The members and repos are sent **in the order shown**, so that "mục {n}" of a refusal names the n-th item the owner sees; the screen does not re-sort a list until the host answers. Check: Playwright test "the Đội form offers available agents and keeps the members it holds" (also asserted there: a refusal at item 3 names the third member shown, and a paused member is disabled in the lead control unless it is the current lead).
- AC229: the Đội request. A save sends exactly the keys `id`, `version`, `name`, `description`, `lead`, `members`, `repos`, `department` (a create sends no `id` and `version` 0; a change sends the id and the version last answered; no `department` key for none, as the host's `Option`); a change of the name, the description, the repos or the department sends `members` and `lead` **exactly as the host last answered them, a paused or terminated member included** (a rename is not refused for an agent already held, AC114); no key named `state`, `states`, `status`, `token`, `secret`, `env`, `dirs`, `gates`, `ceiling`, `budget`, `limits`, `decider`, `decidedBy` or `createdAt` is ever built (the host drops the connection on an unknown key, AC80). Check: `teams.check.ts`, "an Đội save carries the held members as the host answered them" (also asserted by a Playwright test reading the recorded `host_team_save` arguments).
- AC230: the department form and request. Fields: name, description, lead (every agent that is not `available` is disabled in the lead control except the lead the record already has), repos. A save sends exactly `id`, `version`, `name`, `description`, `lead`, `repos` (same rules as AC229). The department's Đội are not editable here. Check: `teams.check.ts`, "a department save carries exactly its keys" (also asserted by a Playwright test reading `host_department_save`).
- AC231: a refusal is the host's words. An answer with the code `invalid_args`, `not_found`, `forbidden` or `exists` (the wire's snake_case words, `ErrorCode` of `host_proto/msg.rs:1196`; the Desktop decides on the `code`, never on the message) is shown once near Save, in the host's own text, **as text**; the owner's input is kept; nothing is sent again. An `exists` answer makes the screen read the lists again and show the host's message once; the screen never matches the text of an `exists` (it has five meanings) and **never sends the save again by itself**; when the re-read record equals what was sent (in the host's form: members and repos sorted and de-duplicated, the name trimmed) no error is shown. Check: Playwright test "a refused Đội save shows the host's words and never retries", table-driven over the four codes and a stale `exists`.
- AC232: a record changed elsewhere. When a read (the re-read after `Exists` included) brings a record whose content differs from the previous answer and from what the owner sent, while the form has unsaved changes, the typed values stay, the part says "Đã đổi ở nơi khác:" with the **labels** of the changed fields (never their values), and Save sends nothing until the owner picks "Dùng bản trên host" or "Giữ bản của tôi"; a read that changes only the version or the `states` keeps the typed values with no message. An unsaved form counts as a dirty draft: leaving it asks first and Hủy puts back the last answer. Check: Playwright test "an Đội changed elsewhere is shown before a save" (also asserted there: an unsaved Đội asks before the owner leaves).
- AC233: delete of an Đội or a department. The delete button asks once (Hủy first, Enter never confirms), says it is permanent, and is sent with the version last answered and no other argument; the host's refusal (a use or a Việc names it, a department still has Đội, a stale version) is shown as the host says it, once, and is never retried; after a refusal the lists are read again. Where the use list already read says that a use names the Đội or the department, a visible line beside the delete and the department select says so before the owner tries ("Có cách dùng quy trình gắn mục này; xoá chúng trước."), and the host's answer still decides. Check: Playwright test "deleting an Đội asks first and shows the host's refusal" over a use that names it, a Việc that names it and a stale version.
- AC234: a lead has no power on the screen. No string of the Đội and department parts says or implies that a lead or a department's head approves, starts, runs, assigns, proposes or decides anything; a lead appears as "Trưởng nhóm" (an Đội) or "Người đứng đầu" (a department) and its state. Check: `teams.check.ts`, "no string of the part names a power of a lead" over every sentence the lib says through `say`, with the i18n pattern of `columnRules.check.ts:395-411` (every sentence has a line in `en.ts`).

**Repos (Q32)**

- AC235: a repo is picked, never typed or computed. The repo control of an Đội, a department and a repo use offers only the repos for which the Desktop holds an id: the `repoId` of the Việc (each shown by the folder name of `WorkItem.repo`) and the `repoId` of the folders of the uses already read; the Việc are read **only when the owner opens the repo control** (one paged `host_item_list`, no status, 200 a page, by the rule of 24.1 decision 3: on while `next` is given or the page is full, a repeated id dropped, 25 pages or 20 seconds then "chưa đủ" and "Đọc tiếp"; only `repo` and `repoId` kept; a refused page shows its error and the repos read so far), never at mount; the control has no text box for a hex id and the Desktop computes no id; a label already on the record that no source names is shown as its id, is sent back as it was on every save and can be removed; with no repo to offer the control says so in one visible line. Check: `teams.check.ts`, "repo choices come from Việc and uses only", and Playwright test "a repo label is picked from the repos the Desktop knows and an unknown label is kept".

**Uses**

- AC236: the use list. Each use is one row built from host data: for an ikeTerm use the workflow's name (from `workflow_list`), the department's name and the Đội's name or "cả phòng ban"; for a repo use the file name, the repo's folder name (or its id) and the department; an id the lists do not name is shown as its id; a use with `workflowGone` shows "quy trình đã mất" and stays; an ikeTerm use shows its folders as the host answered them, as text; each id in `unreadable` is listed with its id and version and offers only delete. A `workflow_list` refusal (a plain string) shows its text once and the rows by id. Check: Playwright test "a use is labelled from the lists and a lost workflow is shown".
- AC237: the ikeTerm use form. Fields: department (required), Đội (optional; only the Đội whose department is the chosen one, and choosing another department clears the Đội), workflow, 1 to 4 folders (native folder dialog or typed; the order shown is the order sent). The screen says, in visible text, that a run **made from this use** is refused outside these folders, that the use gives no run a folder or a right, and that nothing starts from this screen; **no string of the form says or implies that a folder fences, confines, sandboxes or keeps a run in** (the words "hàng rào", "nhốt", "giữ trong", "cô lập" and "sandbox" are banned; the sentence says "refused outside", never "kept inside"). A folder refusal names "thư mục (mục {n})" with the n-th folder shown. Check: `workflowUses.check.ts`, "no string of the use form says a folder keeps a run in" (also asserted by Playwright test "an ikeTerm use is saved with its folders and says what a folder does").
- AC238: the repo use form. Fields: department (required), Đội (optional, same rule), repo (AC235), file name (a list of the names the Desktop lists for that repo, or typed; the hint of AC252). The screen says it is a label, that the host never starts a repo's own workflow (the owner runs it in their own Claude session, as today: 17.2, T3) and that ikeTerm's host does not read it; the file-name list is the Desktop's own reading of the repo's workflow names, as the Framework section already does. The form has no folder control, and choosing a kind clears the other kind's fields, so a mixed record is never built. Check: Playwright test "a repo use is a label with no folder and no run".
- AC239: the use request. A save sends exactly `id`, `version`, `department` and, **for the kind chosen only**, `team`, `workflow`, `folders` (an ikeTerm use) or `team`, `repoId`, `fileName` (a repo use); never both kinds' keys; a key with no value is left out; a create sends no `id` and `version` 0; no key outside that list is ever built. Check: `workflowUses.check.ts`, "a use save carries only the keys of its kind" (also asserted by a Playwright test reading `host_workflow_use_save`).
- AC240: delete of a use. One confirmation (Hủy first); the text says the use goes and that runs it already made are not touched; sent with the id and the version last answered; a refusal (a Việc names it, a stale version) is shown as the host says it, once, never retried. Check: Playwright test "deleting a use asks first and shows the host's refusal".
- AC241: no start (Gate C). The new files contain no call of `wfrun_start` or of any other start command of the Desktop (the architect lists them from `lib.rs`; `ViecGive.tsx:237` and `BotChat.tsx:205` call `wfrun_start`), no `workflowUse` key and no button that starts a run; during every Playwright test of this step no recorded call is a start. Check: a node scan test over the new files (the style of the V2-3 scans, with a self-test that feeds an offending line) and the recorded calls of the Playwright tests.

**The Việc of a target**

- AC242: "Việc đang giao". For an Đội and for a use the button, pressed by the owner, pages `host_item_list` with no `status`, `limit` 200, by the rule of 24.1 decision 3 (on while `next` is given or the page is full; 25 pages or 20 seconds, then "chưa đủ" and "Đọc tiếp"), keeps the rows whose `assigneeTarget` holds that kind and id, and lists each by key, title and status word as text (Xong and Đã hủy included); nothing is read before the click or after a refusal by itself; a failed page shows its error and the part read; the screen has no control that edits a Việc. Check: Playwright test "the Việc of an Đội are found by paging, closed ones included" with two full pages with no `next` and a short third page (401 cards in the mock), the matching Việc on the second and third; the stop rule also in `viecPoll.check.ts` (24.1 decision 3). The list says "theo lần đọc lúc bạn bấm" and never claims to be complete.

**The typed assignee picker**

- AC243: the old field stays unless all three lists answered. The Việc dialog shows the picker only when `host_agent_def_list`, `host_team_list` and `host_workflow_use_list` have each answered a list; for any other state (a code, a read still going, a list refused) it shows today's text box with the label "Người làm", the same rules and no message. Check: Playwright test "the assignee is a text box until the host has agents, Đội and uses" (the unedited `e2e/viec-board.spec.ts:625` is in AC257).
- AC244: the picker says what can be taken. Four kinds (Người, Agent, Đội, the use; no department); Agent lists every definition with its state word, **only `available` ones enabled**, the others disabled and marked "chưa Sẵn sàng", and a host Role without a definition disabled as "chưa có định nghĩa"; Đội: any Đội enabled, the lead's name and state in a line under it; use: a repo use and an ikeTerm use with its workflow enabled, an ikeTerm use with `workflowGone` disabled as "quy trình đã mất", an unreadable one absent. Check: Playwright test "the picker marks what cannot be taken" over the six agent states, a Role with no definition and a use whose workflow is gone.
- AC245: one writer. `createArgs` and `editArgs` send, for a typed choice, `assigneeTarget: { kind, id }` with `kind` one of `agent`, `team`, `use` and **no** `assignee` and **no** `clear` of `assignee`; for Người the text as today; for "Không giao", on an edit, `clear: ["assignee"]` alone whenever the text **or** the typed value is stored (a create with none sends no assignee key; 24.1 decision 7); for an unchanged assignee **no `assignee`, `assigneeTarget` or `clear` key at all**; `ItemCreate` and `ItemEdit` gain the one optional key and no other. **Switching a typed Việc to Người:** the text box starts **empty**, never filled with the stored name; because the host keeps the typed value when the text equals the stored text after trim (Q25), a person's text equal to the stored name of a typed Việc is not sent: Save is disabled and a visible line says "Tên này trùng tên của mục đang giao; nhập tên khác để đổi sang người." (D102). Check: `viec.check.ts`, "the typed assignee is sent as one writer" over: create with each kind and with none, edit from none to each kind, from a kind to another, from a kind to a person's text, from a kind to the same text as its stored name (nothing sent), from a kind to none, from a person to a kind, and a title-only edit of a Việc that holds a typed value.
- AC246: a refusal is the host's words. An answer with the code `invalid_args` or `not_found` to a typed write (an agent paused meanwhile, an Đội deleted, a workflow lost) is shown once near Save as text; the dialog keeps what the owner typed; the three lists are read again and the picker shows the new state; nothing is sent again by itself. Check: Playwright test "a refused assignee shows the host's words and reads the lists again".
- AC247: no `item_assignee`. When a typed write is answered `host_too_old`, the dialog shows the one line of 23.3, returns to the single text box with every other value kept, and sends nothing again; **the Việc board, the detail and every other Việc call keep working: the answer does not move the Việc caps to `none` and `write` still sends**; the picker stays off until the host is read again. Check: Playwright test "a host without typed assignees falls back to the text box and the board stays" (also asserted in `viec.check.ts`, "a refused typed write leaves the Việc caps as they were": an edit of `capsAfter`'s rule, 23.6).
- AC248: how a typed assignee shows. The detail of a Việc with a typed value shows the stored text as the name, the kind word, and: the agent's state word; "không còn trên host" for `missing`; "quy trình đã mất" for `workflowMissing`; "không đọc được" for `unreadable`, **in both shapes the host answers** (`{ unreadable }` alone, and `kind` and `id` with `unreadable`; 20.3, 20.15), with the stored text as stored; a Việc with no typed value shows the text or "—" exactly as today; an agent that is not available is shown as not available; the dialog opens its picker on the stored target marked the same way and keeps it unless the owner changes it. Check: `assignee.check.ts`, "what the host says now is shown for each answer" (also asserted by Playwright test "a Việc whose agent was paused shows it").
- AC249: the old answer still reads. `WorkItem` gains one optional `assigneeTarget` and a Việc answered without it (every Việc of before, every Việc with a name) is read and shown as before; the existing checks of `viec.check.ts` pass **unedited** except for the one fixture literal that the new optional key needs, if any. Check: `viec.check.ts` and `viecGive.check.ts` run unedited.
- AC250: assigning starts nothing. Choosing, saving or clearing an assignee makes no call but `host_item_create` or `host_item_edit` and the dialog's reads (`host_item_get`, `host_agent_def_list`, `host_team_list`, `host_department_list`, `host_workflow_use_list`, `role_list`, `workflow_list`, and the board's own reads): no move, no start, no link, no Plan, in any status of the Việc. Check: Playwright test "assigning calls only item.create or item.edit", reading every recorded call over a Việc in Chờ xếp, Đang làm and Xong.

**Reads, text, names, keyboard**

- AC251: reads. The three org lists are read once when the Framework section opens, the agent, Role and workflow lists when the Đội or use part opens (for the picker, all when the Việc dialog opens, the agent list first), each again on a retry and after each of its own writes; no timer, no event, no write on mount; every read takes a number and an older answer is dropped (a test makes a late answer arrive after a newer one); every answer is filled at the hook boundary (a key the host leaves out is put back: `states`, `department`, `repos`, `unreadable`, `workflowGone`, `team`, `folders`, the three optional keys of a use), and nothing else reads a raw answer; no call of the nine carries `hostId`. Check: `teams.check.ts`, `workflowUses.check.ts`, "an answer shaped as the host sends it is filled", on host-shaped JSON (the keys the host skips left out: unset `department`, `team`, `workflow`, `repoId`, `fileName`, a false `workflowGone`, an empty `unreadable`; the keys it always sends present: `members`, `repos`, `folders`, `states`) (also asserted by a Playwright test reading that no recorded call carries `hostId`).
- AC252: the hint under every text control. With the cap, **every** text control of the Đội, department and use forms (name, description, file name) is described by "Đừng dán khóa API, mật khẩu hay token vào đây."; the count of controls equals the count of hints; the hint is outside the `<label>` (tests find controls by label); no `type="password"` control and no control for a token, a key, an environment value, a folder's secret or a gate. Check: Playwright test "every text box of Đội, department and use says not to paste a secret" counting controls and descriptions.
- AC253: text, not markup. A name, a description, a file name, a folder, a Role name, a workflow name and a Việc's stored text holding `<img src=x onerror=...>`, `<script>`, a Markdown link and `{{x}}` show those characters literally; no element is created from them. Check: Playwright test "Đội, use and assignee text renders as text".
- AC254: names. The name of an Đội and of a department goes through the exported `nameNfc` of `src/lib/agentDefs.ts` (imported, not copied): a decomposed and a composed spelling of "Đội" give one request value; the **file name of a repo use is trimmed and not normalised** (a decomposed file name is sent as typed). Check: `teams.check.ts`, "names go out in NFC" (also asserted in `workflowUses.check.ts`, "a file name is trimmed and left in its own form", and by a search of the new files for a second `normalize("NFC")`).
- AC255: Enter saves nothing. Every `<Button>` of the new parts and of the picker has `type="button"`; pressing Enter in any text control of the Đội, department and use forms and of the Việc dialog's picker sends no `host_team_save`, `host_department_save`, `host_workflow_use_save`, `host_item_create` or `host_item_edit`, and clicks nothing of the Framework toolbar (no `plugin:dialog|save` from "Xuất…", no `save_config` from the Settings form). Check: Playwright test "Enter in a text box of these forms sends nothing".
- AC256: keyboard. Reaching a field, picking a lead, a member, a repo or a folder (by keyboard, typed path included), saving, deleting with its confirmation, opening "Việc đang giao" and choosing in the picker work by keyboard alone, in a logical order, and each control has a name for a screen reader. Check: Playwright test "Đội, use and assignee are edited by keyboard only".
- AC257: the mock and the neighbours. `e2e/mock.ts` answers the nine commands (host-shaped: a key the host leaves out is left out; a refusal per command set by the test once or every time; `forbidden` included; a delay switch for the loading line; `host_item_create` and `host_item_edit` accept `assigneeTarget` and answer `host_too_old` when a switch says the cap is missing); the default of every command is `{ code: "host_too_old" }`, so the Việc dialog, the Framework section and the design captures see the old screens; **the neighbour tests pass unedited against that default**: the Việc board specs including `e2e/viec-board.spec.ts:625`, and the Role editor tests of `e2e/app.spec.ts` and `e2e/agent-definitions.spec.ts`. Check: those specs, each run alone with `--workers=1`.

**Scope, docs, platforms**

- AC258 (EM): no host change. `git diff --stat` shows no path under `src-tauri/`, `e2e-real/` or `host_proto/`; `host_status` has no new flag; the caps are learned from the codes of the answers (AC222, AC224, AC247). Check: that diff.
- AC259 (EM): flows and FRD. The flows of the Framework section and of the Việc dialog in the flow pages (`docs/framework.html`; the Việc flows of `docs/agents-view.html`, manifest rows `agents.viec.*` at `docs/design/manifest.js:74-79`) are written for the Đội, department and use parts, the picker, the fallback, the "Việc đang giao" list and the display, the generated FRD is regenerated and **never hand-edited between its markers**, and the design frames exist. Check: `node scripts/frd.mjs --check` and `node --experimental-strip-types scripts/design.mjs --check` exit 0; the competitor grep of `docs/v0-1-glossary-spec.md` AC14 on the changed files returns nothing; the use's word (Q31, "Cách dùng quy trình") is in the "## Từ vựng" section of `docs/guide/02-kien-truc.md` (a search prints the line; `node scripts/glossary.check.mjs` checks only backticked code names there and still exits 0).
- AC260 (EM): preview and check scripts. The screens and the picker are drafted in `docs/ui-sandbox/` first and listed in its README, built only from `src/components/ui/` and the tokens, icons from `lucide-react`, text through `tr(...)` with `src/lib/en.ts` lines; every new `.check.ts` is in the `check` script of `package.json` (the EM commits a hand-built `package.json` while another ticket's edit of the same line is uncommitted, as in 22.7). Check: `rg "teams.check" package.json`, `rg "workflowUses.check" package.json` and `rg "assignee.check" package.json` each print a line; the README names the preview file and that file exists.
- AC261: checks. `npx tsc --noEmit`; the new and extended `.check.ts` (`teams`, `workflowUses`, `assignee`, `viec`, `viecGive`, `agentDefs`, `i18n`) exit 0; `npx prettier --check <files>` through `rtk proxy` and `npm run lint` exit 0; each Playwright test above passes alone with `--workers=1` on the Chromium run. **No full e2e and no `npm run check` here** (CI).
- AC262 (manual, for the phase QA round V2-9): the three parts in the Dev app on a real host (a create, a rename with a paused member, the host's own refusal texts for a delete refused by a use and by a Việc), the folder dialog and the host's folder refusal on macOS, Windows and Linux, a real host with `teams` and `workflow_uses` and without `item_assignee` (the fallback of AC247 and the board), an older host (the old screens), the keyboard path in WKWebView, Windows and Linux.

AC222 to AC262, 41 criteria in all.

**Manual, for the phase QA round (V2-9):** the list in AC262; also the older-Desktop-on-new-host case (a Việc with a typed assignee edited by the old text box: the typed value clears, Q25).

### 23.6 What this step changes in sections 1 to 22, and the gaps it found

- **3.1, V2-7 row:** one pointer to this section (done).
- **3.2, V2-7, "May change" and the last sentence ("A host without the cap shows the old Roles screen and the old assignee text field"):** `src/` also covers `src/lib/viec.ts` (the typed key on `ItemCreate`, `ItemEdit` and `WorkItem`, `createArgs`, `editArgs`, and the rule of `capsAfter`), three new libs, two hooks and `e2e/`. "The cap" is **three caps** (`teams`, `workflow_uses`, `item_assignee`); the old screen is the Framework section as it is today and the single "Người làm" text box, **not** the Roles screen (that is V2-6's, AC187). The cap is learned from the codes of the three lists and, for `item_assignee`, from the first typed write (AC222, AC224, AC243, AC247; D87).
- **`viec.ts` `capsAfter` and V1-4 13.2 ("`host_too_old` from a `host_item_*` call gives `none`"):** read "except the answer to a write that carries the typed key" (AC247). Without it a host that lacks only `item_assignee` switches off the whole Việc board at the first typed write.
- **5.2, the V2-7 heading line (343):** (a) is Q31, (b) is Q32; the analyst adds Q33 (where the screens live) and Q34 (how a Việc whose target is gone shows).
- **15.3 ("where the Desktop gets one is V2-7's (the Việc's `repoId` answer)"; 17.3 gives no other source):** answered by Q32 and AC235: the Desktop holds a repo id only for repos that have a Việc or a use; it has no command that turns a folder into an id and this step may not add one (handover, 23.8).
- **17.1, 17.3 ("A run that the owner starts from an ikeTerm use records the use ... After this step the Desktop (V2-7) has one place to read and write uses") and 17.6/17.8 ("how the Desktop matches Claude Code's run files to a repo use": V2-7, V2-8):** V2-7 builds **no start** (Gate C, AC241), so after this step **nothing in the Desktop starts a run from a use** and the three run fields of V2-4 are never filled by the Desktop; matching run files to a repo use is V2-8's (D97). Gap for the EM: either a later step gives the person a "start from this use" action (a Desktop caller of `wfrun_start` with `workflowUse`, behind V2-4's guards) or the use stays a label; this spec does neither.
- **19.8 and 19.9 ("a screen that lists the Việc of a target ... V2-7 owns the screen"):** built here (AC242). The 3.1 and 3.2 rows of V2-7 did not list it; they do now.
- **21.6 and D84 (NFC):** `nameNfc` is imported, for Đội and department names only; a use's file name is not normalised (D91, AC254).
- **22.1 decisions 8, 12 and 14, AC198, AC199, AC221:** reused for each record (23.3), not edited.
- **3.3 point 5 (Gate C) says "A scan test in V2-3 and V2-8 keeps it so":** the Desktop has its own scan in this step (AC241); V2-8 keeps it.
- Not changed: every host command, answer, cap, store step and audit kind; the Role editor and the definition section; the hash join; `item.*` answers.

### 23.7 The controls of 3.2 for V2-7, each mapped

| Control (3.2, "same controls as V2-6") | Where it lands |
| -------------------------------------- | -------------- |
| a Role's text (here: every host text) renders as text | AC253 |
| no secret field; a hint under every free-text field | AC252 (the host's own check is shown, not copied) |
| the Desktop shows what the host holds, not its own copy | AC225, AC226, AC231, AC232, AC236, AC251 |
| a host without the cap shows the old screen and the old assignee text field | AC222, AC224, AC243, AC247 |
| Gate C: no screen or hook starts a run; assigning starts nothing | AC241, AC250 |
| nothing is saved, deleted, pushed or sent again without the owner's click | AC231, AC233, AC240, AC246, AC251, AC255 |
| a not available agent, Role or definition is shown as not available | AC225, AC226, AC244, AC248 |
| tests it owns: `tsc`, the `.check.ts` of the new libs, one Playwright spec at a time | AC261 |
| no change under `src-tauri/` | AC258 |
| the handover "Việc of a target" (19.9) | AC242 |

### 23.8 Out of scope

- Any host change: a `host_status` flag for a cap (the Desktop learns caps from answers, AC258), a command that turns a folder into a repo id, a host-side filter or list of Việc by assignee (19.8), a change to a refusal text of V2-3, V2-4 or V2-5 (Q31 (b) and (c) would need one). Anything that needs `src-tauri/` goes back to the EM.
- **A start from a use**, a "Chạy" action, any call that carries `workflowUse`, and any grouping of runs by use, department or Đội (V2-8's board reads the run's fields). Matching a repo's run files to a repo use (V2-8, D97).
- The Agent Board, the Giao action that preselects an assignee, the one question when a Việc with an agent leaves Chờ xếp, the reworded rule of 2026-11-25 in the Agents view, a mark on the Việc card (V2-8; Q34 (b)).
- A lead's proposal, any power of a lead or a department, a Plan made by assigning.
- A department as an assignee, several assignees, an assignee of a step.
- Refreshing a stale name in a Việc's old text (sending the same target again, D92); editing or opening a Việc from "Việc đang giao"; a filter or search by assignee; a history of assignees.
- Typing or computing a repo id (Q32), checking that a repo exists, any scope or right from a repo id.
- A name or a description on a use (D43), a state of an Đội or a use, a history of versions.
- Per-step agent bindings on a use (Q20 = a).
- Remote hosts: the nine forwards are for this machine's host only (`not_local`); a remote host keeps the old screens.
- The definition editor and the Role editor (V2-6, unchanged).
- Phone and Discord paths (postponed by the PM).

### 23.9 Security notes (for `security-reviewer`: flag yes, light; the architect to confirm)

- **No new start path (Gate C).** The screens and the hooks call the nine forwards, `host_item_create`, `host_item_edit`, `host_item_list`, `host_agent_def_list`, `role_list` and `workflow_list`, and nothing that starts (AC241, AC250). A use is a label and a narrowing; the folder text never claims a fence (AC237; IKE-335).
- **A lead and a department have no power on the screen** (AC234) as they have none on the host (AC99, AC101).
- **An assignee is a label** (V2-5): the picker offers only what the host would take and the host decides (AC244, AC246); an agent shown "chưa Sẵn sàng" is not blocked by the Desktop's judgment but by the host's answer.
- **Secrets.** A hint under every text control; no credential control; the host's refusal names the field, never the text (AC252). A folder path holds the owner's home folder name: it is shown on the screen and is in no log, toast or event of the Desktop (a search of the new files for a `console` call or a toast that carries a path, EM).
- **The probe by write.** The first typed write to a host without `item_assignee` sends no frame (the forward refuses locally, 20.8); the Desktop shows the host's own words and falls back (AC247). No second write is made by itself.
- **Stated limits.** The repo pick list holds only repos that have a Việc or a use (AC235); a label the Desktop cannot name is kept by id. The old text of a Việc keeps the name at assignment time after a rename (Q22, D92), so an older Desktop may show a stale name; the typed value shown by this Desktop is the current one. A Việc named by an Đội or a use blocks its delete and the refusal names none; "Việc đang giao" reads every Việc page by page and can be slow on a large store (AC242).

### 23.10 Defaults the analyst took, not asked

- **D87. The caps are learned from answers.** `teams` from the codes of `host_team_list` and `host_department_list`, `workflow_uses` from `host_workflow_use_list`, `item_assignee` from the first typed write's answer; no `host_status` flag (this step may not add one) and no probe that writes. The picker is offered when the three lists answered a list; a host that has `workflow_uses` and not `item_assignee` therefore shows the picker once, and its first typed write falls back (AC247).
- **D88. The values on every screen are the host's last answer, re-rendered.** The Desktop keeps no list of states, no copy of a record's validity and judges no name, no folder and no tool word.
- **D89. An agent is shown by the host's Role name and the host's state** (`role_list`, `states`, `host_agent_def_list`); the Desktop's own copy of a Role is never the name.
- **D90. The order shown is the order sent**, so "mục {n}" of a refusal names the item the owner sees.
- **D91. A name of an Đội or a department is trimmed and in NFC through `nameNfc`; a use's file name is trimmed and left in its own form.** The host compares a file name exactly and it names a file.
- **D92. No "send the same target again".** The old text stays the name at assignment (Q22); a form equal to the stored value sends nothing (AC245). A stale name on an older Desktop is a stated limit.
- **D93. A use's label is built by the Desktop** from `workflow_list`, the department list and the Đội list (a use has no name, D43); an id the lists do not name is shown as its id.
- **D94. The Việc of a target are found by paging `item.list`** with no status filter and 200 to a page (19.8); no host change.
- **D95. A use is inert in the Desktop**: no start, no call with `workflowUse` (Gate C; 23.6 gap).
- **D96. One read per opening, numbered, filled at the hook boundary, no polling and no event** (22.1 decisions 12 and 14).
- **D97. Matching Claude Code's run files to a repo use is V2-8's** (the Agents view), not V2-7's.
- **D98. Numbering.** The questions continue this spec's own (Q31 to Q34); `PLAN.md` section 6 already uses Q26 to Q35 for V1-8, so the EM labels these "V2-7 Q31" to "V2-7 Q34" there (as D83 did). The defaults continue from D86.
- **D99. A folder is picked by the native dialog or typed**, in either case sent as text; the host checks it and the screen shows what the host stored (17.3).
- **D100. An Đội or a department cannot be created while no agent is Sẵn sàng**: the create action is disabled with a visible line (the host would refuse the lead).
- **D102. A person's text that equals the stored name of a typed Việc is not sent.** The host would keep the typed value (Q25) and the save would look like a success that changed nothing; the box starts empty and a visible line tells the owner to type another name.
- **D101. The words** "Đội", "phòng ban", "trưởng nhóm" (an Đội's lead) and "người đứng đầu" (a department's lead) are D27's, seen by the PM in Q5 and confirmed here. Other strings in this section are proposals; the engineer may improve them within the rules (none says a lead has a power, none says a folder fences, every sentence has a line in `en.ts`).

### 23.11 Open questions for the PM (Q31 to Q34)

Status: **decided 2026-12-21: a, a, a, a** by the advisor on the PM's delegation (`PLAN.md` section 6, "V2-7 Q31 a, Q32 a, Q33 a, Q34 a"; the PM may change them until the build starts), so the criteria below stand as written. Q32 (a) is checked: `WorkItem.repoId` is in the Desktop type (`src/lib/viec.ts`) and `item.list` with no status filter returns closed Việc too. Each had a recommendation; the note under it says what another answer would have changed.

**Settled by the PM and quoted, not asked again** (`PLAN.md` section 6, lines 410 to 412). V2-3: (Q14 a) one agent in several Đội; (Q15 a) an Đội's lead is one of its members; (Q16) only an `available` agent may be a **new** member or a **different** lead, and a member already held that is paused or ended never blocks a save, a rename, a change of repo labels or department, or a delete; (Q17 a) a repo is a label (32 hex), no scope or right; (Q18 a) a lead is required on both records. V2-4: (Q19 b) a use's folders only **narrow** a start made from it and are the exact folder typed; (Q20 a) a use picks no agent per step; (Q21 a) a department or an Đội that a use names cannot be deleted, and such an Đội cannot change department. V2-5: (Q22 a) the old text is the name at assignment; (Q23 a) an agent must be available, an Đội need only exist, a use must exist and an ikeTerm use needs its workflow; (Q24 a) an Đội or a use that a Việc names cannot be deleted, in any status; (Q25 a) an older Desktop's text wins and clears the typed value. **Also inherited, with a caveat:** the V2-6 pattern this step reuses (the draft guard, the confirmations, the never-retry rule, the three-state sync) rests on V2-6 Q26 to Q30, which `PLAN.md` line 413 records as decided **by the advisor under the PM's delegation, which the PM may change**; a change there does not alter V2-7, which reuses the screen patterns and not the Role push. **Defaults D87 to D102** are not asked.

**Q31. What is the Vietnamese word for a department's use of a workflow?** (The host already says "cách dùng quy trình" in the refusals this screen shows as the host wrote them: "đã có cách dùng quy trình này", "còn cách dùng quy trình trỏ tới mục này; hãy xóa chúng trước", "cách dùng quy trình đã đổi; hãy xem lại". The Framework section calls a workflow "Workflow" and a repo's own one "Workflow của repo"; the glossary has "lần chạy quy trình" for a run.) (a) **"Cách dùng quy trình"** for the record, with the two kinds named "Quy trình của ikeTerm" and "Quy trình riêng của repo". **Recommendation (a):** the screen and the host's refusal texts then use one word for one thing, and it matches the glossary's "quy trình"; the cost is that next to the "Workflow" tab the app mixes "Workflow" and "quy trình", as it already does for a run. (b) "Workflow của phòng ban" (kinds "Workflow ikeTerm" and "Workflow riêng của repo"): matches the tab's word, but the host's refusal texts, shown as they are, still say "cách dùng quy trình", so one screen holds two words for one thing, unless a host ticket changes the texts of 17.3 (Rust, outside this step, with their tests). (c) "Gán quy trình": short, but "gán" collides with "Ghép repo" and with giving a Việc, and the same host-text mismatch holds. *If another answer:* (b) and (c) change the strings of AC236 to AC238, AC244 and the glossary row of AC259, and open a host ticket for the texts.

**Q32. How does the owner pick the repos of an Đội, a department or a repo use?** (A repo here is a label of 32 hex characters that the host computes for a folder. The Desktop has no command that turns a folder into one; it holds an id only for repos that have a Việc (`WorkItem.repoId`) or a use (`UseFolder.repoId`). The host checks the shape and nothing else.) (a) **Pick from the repos the Desktop already has an id for** (those of the Việc it reads and of existing uses, shown by their folder names); no hex is typed; a repo with no Việc and no use cannot be picked until one exists; a label already on a record that no source names is shown by id and kept. **Recommendation (a):** it keeps the label honest (a real repo's id, never a typo that names nothing) and needs no host change; the cost is that a brand-new repo must have a Việc first, and that opening the repo control reads every Việc page by page (ceil(N/200) calls, once per opening, on the owner's action). (b) As (a) plus a text box to paste a 32-hex id: reaches any repo, but the Desktop shows an id nowhere else for the owner to copy, and a mistyped id passes the host's shape check and names no repo. (c) No repo editing in V2-7: existing labels are shown read-only and sent back unchanged, and **repo uses cannot be created** (a repo use needs an id); a later host step adds a command that returns the id of a folder, and the picker comes with it. Cleanest, but the owner's story "I name the repos an Đội works in" (15.4) waits. *If another answer:* (b) adds a control to AC235 and AC238 and a line that says an id is not checked; (c) removes AC235 and AC238, drops the repo from AC228 and AC230 to "shown, kept", and opens a host ticket.

**Q33. Where do the Đội, department and use screens live?** (The Framework section has four parts in one switch: Workflow, Role, Ghép repo, Luật gate. The Agents view belongs to V2-8, which builds the board in the same file.) (a) **Two new parts in Cài đặt › Framework**, "Đội và phòng ban" and "Cách dùng quy trình", beside Workflow and Role. **Recommendation (a):** the records are the owner's library next to the Roles and workflows they name, it reuses the section's switch, filter and draft guard, and it does not touch the Agents view while V2-8 builds there; the cost is that the section grows to six parts. (b) A new Cài đặt section "Tổ chức" holding the three screens: a clean home, but a second place to look for what the Framework already holds, and a new section to build. (c) Inside the Agents view: the board and its records together, but it edits `AgentsBoard.tsx` that V2-8 changes (CLAUDE.md: two agents never edit the same file at the same time) and it would put V2-7 after V2-8. *If another answer:* (b) changes AC222 to AC224 (where the part is absent); (c) moves the whole step behind V2-8's board and needs the EM to re-split the two steps.

**Q34. How does a Việc show when the target it was given to is no longer available or is gone?** (The host answers, beside the stored name, the state **now**: an agent that is Nháp, Đã cấu hình, Tạm dừng or Chấm dứt; a use whose ikeTerm workflow was deleted ("quy trình đã mất"); a record with no row (SQL only); an unreadable value. No command makes a target vanish: an Đội or a use cannot be deleted while a Việc names it.) (a) **The detail and the dialog show the stored name with the host's word beside it** ("Tạm dừng", "Chấm dứt", "quy trình đã mất", "không còn trên host", "không đọc được"); the dialog opens its picker on that target, marked not available, and keeps it unless the owner changes it; the board's card is unchanged. **Recommendation (a):** the owner sees what is wrong where they look at the Việc, no stale name passes as live, and the card (which shows no assignee today) is not touched while V2-8 builds the board. (b) As (a), plus a small mark on the card when the target is not available or gone: the owner sees it from the board, but it needs a new card element and card data, in the file that V2-8 changes, so it moves to V2-8. (c) Show the stored name as plain text, as an older Desktop does, and put the host's word only in the dialog's picker: the detail looks as today, but a paused agent looks like a live one. *If another answer:* (b) adds an AC for the card and a handover to V2-8; (c) removes the words from AC248's detail and keeps the dialog.

**Could not be decided from the code:** whether the list read of `useViec` passes the new answer key through (the architect reads it); whether the board's card shows an assignee; how many Việc, Đội and uses a real store holds (the weight of Q32 (a) and of "Việc đang giao"); whether a start from a use needs a Desktop caller soon (23.6, for the EM).

## 24. Design of V2-7 (architect, 2026-12-21, IKE-347)

**Status: designed; revised after the security (light) and code design reviews (24.12).** Built on section 23 with the decisions of `PLAN.md` section 6 ("V2-7 Q31 a, Q32 a, Q33 a, Q34 a"). **No change under `src-tauri/`, `host_proto/` or `e2e-real/`** (AC258): every command the step needs is registered and answers enough. It reuses the V2-6 patterns of section 22: numbered reads with `applies()`, the fill at the hook boundary, `capOf` and the old screen, the `forbidden` line, the `type="button"` scan, `nameNfc`, the draft guard and `confirmDialog`. Code read for this section, nothing compiled or run. Section 23 corrections are listed in 24.11.

### 24.1 Decisions

1. **No Rust task.** The calls, all registered (`lib.rs:375-403`) and, for the nine, uncalled today:

   | Need | Command and arguments (Tauri, camelCase) | Answer | Read at |
   | ---- | ---------------------------------------- | ------ | ------- |
   | Đội | `host_team_list` `{}`; `host_team_save` `{ args: TeamSave }`; `host_team_delete` `{ args: { id, version } }` | `TeamsOk`, `TeamOk`, nothing; or `HostError` | `pty_host.rs:2253-2264`; `host_proto/team.rs:30-44`, `:65-68`, `:81-123` |
   | departments | `host_department_list|save|delete`, same shapes (`DepartmentSave` has no `members` and no `department`) | `DepartmentsOk`, `DepartmentOk`, nothing | `pty_host.rs:2265-2276`; `team.rs:49-60`, `:98-137` |
   | uses | `host_workflow_use_list|save|delete`; the save takes `folders: string[]` | `WorkflowUsesOk { uses, unreadable? }`, `WorkflowUseOk { workflowUse }`, nothing; a use is answered with `folders: { path, repoId? }[]` | `pty_host.rs:2239-2252`; `host_proto/workflow_use.rs:17-82` |
   | names and states of agents | `host_agent_def_list` `{}`, `role_list` `{}` | as V2-6 | 22.1 decision 1 |
   | workflows by name | `workflow_list` | `{ id, name, … }[]` or a plain string | `useColumnRules.ts:75` |
   | a repo's own workflow names | `library_list` `{ scope: "repo", repo: <path> }` (read-only) | `Library` | `FrameworkSection.tsx:76`, `:142` |
   | Việc, repos, "Việc đang giao" | `host_item_list` `{ args: { limit: 200, before? } }` | `ItemListOk { items, next? }` | `pty_host.rs:667-669`; `host/tasks/items.rs:377-385` |
   | the typed write | `host_item_create` / `host_item_edit` with `assigneeTarget: { kind, id }` | `ItemOk` or `HostError` | `pty_host.rs:656-675` |

   Every save type is `deny_unknown_fields`: the Desktop builds keys by name, never by spread. `TeamSave.members` has no default and is always sent (`team.rs:39`). The host leaves out `department`, `team`, `workflow`, `repoId`, `fileName` when unset, `workflowGone` when false and `unreadable` when empty (`skip_serializing_if`, `team.rs:89-90`, `:115-116`, `:129-130`; `workflow_use.rs:39-62`, `:74-75`). `MemberState` has six words (`team.rs:23`): the five of V2-6 plus `unreadable`, which `stateWord` of `agentDefs.ts:261-276` already reads as "không đọc được".
2. **The typed write and `capsAfter` (AC247; advisor point 1).** The forward checks `item_assignee` before any frame and answers `{ code: "host_too_old", message: "host này chưa có người nhận có kiểu; dừng các terminal rồi mở lại ikeTerm để chạy host mới" }` (`pty_host.rs:613-654`, called at `:659-661` and `:671-673`, `viec_local` first, so a lost link is `no_host` and a remote host `not_local`). `capsAfter` (`viec.ts:374-383`) sees only `cmd` and `code` (`useViec.ts:126-138`), so:
   - `CapsOutcome` gains `typed?: true`; `call` sets it when `cmd` is `host_item_create` or `host_item_edit` and `args.assigneeTarget != null` (a key present with `null` or `undefined` is not typed);
   - `capsAfter`: `host_too_old` from a `host_item_*` call gives `none` **unless `typed`**, which gives `prev`;
   - the picker's "off" mark is a pure rule in `viec.ts`, `typedOffAfter(off, event)`: `{ kind: "typedTooOld" }` sets it; `{ kind: "caps", prev, next }` with `next === "ready"` and `prev !== "ready"` clears it (a host that went away and came back, which may be a new host binary); `{ kind: "gen" }` clears it. `useViec.ts` holds the value and feeds it from `call` and from `changeCaps`/`resetViecCaps`. (`resetViecCaps` is called only by the lost-host banner's recover, `App.tsx:1392`; a host restart is seen as `notReady` then `ready` through `capsAfter`, which is why the caps event clears the mark too.)
   It is safe: a write is sent only while the caps are `ready` (`useViec.ts:146-147`), so no typed answer can move `unknown` or `none`; a host without `work_items` never gets a typed write; an older generation's answer is already ignored. `viec.check.ts` gains "a refused typed write leaves the Việc caps as they were", "an untyped `host_too_old` still gives `none`", "a key `assigneeTarget: null` is not typed" and "the picker comes back when the caps return to ready or the generation changes" (`typedOffAfter`).
3. **Paging `item.list` (correction to 23.3, AC235, AC242; advisor point 1).** The host gives `next` **only when a page was cut by size** (`items.rs:382-383`, `cut_page` `:241-252`), never because more rows remain: a store of 500 Việc answers 200 rows and no `next`. The mock does the same (`mock.ts:565-573`). The board already has this rule: `boardNext(page, limit)` and `PAGE_LIMIT` (`viecPoll.ts:7`, `:18-21`, checked at `viecPoll.check.ts:75-80`). It is generalised, not copied: `pageNext(rows, next, limit)` takes any rows with an `id` and `boardNext` calls it; `readItems(fetch, { cap, deadlineMs, now })` in `viecPoll.ts` pages `host_item_list` with it:
   - continue while the answer has `next` **or** holds `limit` rows; the cursor is `next`, else the last row's id;
   - drop a repeated id (an edit between two pages can repeat a row);
   - stop at **25 pages** (5,000 Việc) or **20 seconds**, whichever is first, answering `{ items, stopped: "cap" | "deadline" }`; a refused page answers `{ items, error }`; a read that reached the end answers `{ items }`;
   - one call at a time; nothing is retried.
   **No claim of completeness.** The cursor is the current `updated_at` of the `before` row (`store/items.rs:298-306`): a row not yet read that is edited during the read moves ahead of the cursor and is **skipped**, so the store's comment "never skip one" is wrong. Every list read this way says "theo lần đọc lúc bạn bấm" and never "đủ"; when the read stopped early it also says "Danh sách chưa đủ: mới đọc {n} Việc." with "Đọc tiếp" (the owner's click continues from the cursor). Handover: the EM opens a host ticket for the cursor and the comment. The repo control (AC235) and "Việc đang giao" (AC242) both use it; each opening takes a number and an older run's answer is dropped. `viecPoll.check.ts` drives it with a fake `fetch` at `limit` 2: full pages with no `next`, a cut page with `next`, a repeated row, the cap, the deadline, a refusal at page 3; the existing `boardNext` cases pass unedited.
4. **Where the parts read (correction to AC222, AC223, AC251; advisor point 4).** A tab cannot be absent and show a loading line at once. Rule: the Đội and use reads start when **the Framework section opens** (one read pass, numbered); **no tab is shown while the first pass is going or when its answer is "old"**; a tab appears for `ready`, `forbidden` or `error`; the loading line shows in the part during Thử lại. So an old host never sees a tab flash, and AC223's loading line is checked on a retry with the mock's delay.
5. **One hook for the records, two mounts.** `src/lib/useOrg.ts`, `useOrg(on, need)`:
   - pass order in the Framework section: at the section's opening only the three org lists `host_team_list`, `host_department_list`, `host_workflow_use_list` (they decide the tabs; an old host sees these three calls and nothing else); `host_agent_def_list`, `role_list` and `workflow_list` only when the owner opens the Đội or the use part; `library_list` only when a repo use's repo is chosen (decision 10). So the Workflow and Role parts, and `e2e/agent-definitions.spec.ts` (which asserts no `role_list` on the old screen, `:219`, `:247`, and counts `role_list` reads, `:294-319`), see no new call;
   - each answer through `fillTeams`, `fillDepartments`, `fillUses` (pure, in `teams.ts` and `workflowUses.ts`) and V2-6's `fillDefs`; nothing else reads a raw answer;
   - phases per cap: `teams` from the two lists (the worse of the two codes), `uses` from its list and `teams` (AC224), `agents` from `host_agent_def_list`;
   - writes: `saveTeam`, `deleteTeam`, `saveDepartment`, `deleteDepartment`, `saveUse`, `deleteUse`; one write at a time (`busy`); refused or not, the lists are read again; `exists` follows 22.1 decision 8 (re-read, equal to what was sent in the host's form: no error; else the "Đã đổi ở nơi khác" rule of AC232);
   - no timer, no event, no write on mount; no `hostId`.
   Mounted in `FrameworkSection` (`need = "all"`) and in the Việc form (`need = "picker"`): there the agent list is read first, and the team and use lists only after it answered a list, then `role_list` and `workflow_list` (AC243). The form's mount reads on each opening of the dialog.
6. **Names.** `nameNfc` (imported from `agentDefs.ts`) for an Đội's and a department's name; a use's `fileName` is trimmed only (D91). The host checks the secret shapes of these texts itself (`holds_secret` in `host/tasks/teams.rs:167`, `:205`; `workflow_uses.rs:162`), so `secretField` is **not** reused here (it was for the Role, whose host check has none, AC220).
7. **The one writer (AC245) in `viec.ts`.** `ItemForm` gains `assigneeTarget?: { kind: "agent" | "team" | "use"; id: string } | null` (`undefined`: the picker is off or untouched). `createArgs`: a target sends `assigneeTarget` and no `assignee`; else the text as today. `editArgs`: the stored target is `before.assigneeTarget` (`kind`, `id`); a different target sends `assigneeTarget` only; the same target sends nothing (D92); Người with a text sends `assignee` (the host ends the typed value, `store/items.rs:503-504`); "Không giao" sends `clear: ["assignee"]` alone when **either** the text or the typed value is stored (`before.assignee !== null || before.assigneeTarget != null`; today's `editArgs` looks at the text only, `viec.ts:331-332`, and a typed Việc whose name could not be read holds no text), which clears both (`store/items.rs:505`). `ItemCreate` and `ItemEdit` gain the one optional key; `WorkItem` gains `assigneeTarget?: AssigneeNow` (`kind?`, `id?`, `state?`, `missing?`, `workflowMissing?`, `unreadable?`, all optional: the host skips each, `host_proto/item.rs:56-72`).
8. **D102 holds** (advisor point 3). The host keeps the typed pair when an edit's text equals the stored text (`store/items.rs:503-504`, "equal to the stored one it changes nothing"), and `editArgs` already sends no key for an equal text (`viec.ts:333`). So the switch from a typed Việc to Người with the same name would save nothing and look like success. The picker's Người box starts empty, and an equal text (compared after trim, exactly, no NFC; that the host's `line` trims is inferred from `viec.ts:263-268` and `items.rs:444-445`, not read in its body, 24.10; the compare at `store/items.rs:504` is exact) disables Save with the line of AC245.
9. **The fallback (AC247).** On a typed write answered `host_too_old`, the form shows the forward's message, sets the picker off (`typedOff()`), shows the "Người làm" text box with the owner's other fields kept, and sends nothing. The box holds `before.assignee ?? ""` on an edit (an empty box there would make `editArgs` send `clear: ["assignee"]`, `viec.ts:331-332`, and remove the stored name) and is empty on a create. The board keeps working (decision 2). A later dialog opening shows the text box until `gen` changes.
   **Choosing "none" and the untouched picker.** The picker has an explicit "Không giao" choice; "none" is never inferred from an empty Người box. An empty Người box is a form error ("Nhập tên người, hoặc chọn Không giao."), Save disabled. A picker the owner did not touch leaves `assigneeTarget` and the text `undefined`, and `editArgs` sends no assignee key (AC163).
   **The picker arriving late.** While the lists are read the dialog shows today's box (AC243). If the owner has typed in it before the picker can show, the picker arrives on Người with that text kept; if not, it arrives on the stored target (or Không giao). It never replaces a typed value.
10. **Repos (AC235).** `RepoPick.tsx` offers `repoChoices(items, uses)` (pure, `teams.ts`): each distinct `repoId` with its **source path** (a Việc's `repo` or a use folder's `path`) and that path's basename as its name, sorted by name; a label on the record that no source names is shown by its id and kept. The Việc are read by `readItems` on the **first opening of the control in that form**, never at mount; the uses are those already read. No text box takes an id. For a repo use, the file-name list is read with `library_list` `{ scope: "repo", repo: <source path> }` (read-only, the call `FrameworkSection.tsx:76` already makes; `names(lib, "workflow")`, `:142`); a repo label with no known path offers the typed file name only.
11. **Uses.** The kind is a choice that clears the other kind's fields (AC238). Folders: the native dialog (`plugin:dialog|open`, `{ directory: true }`) or a typed path; the order shown is the order sent; the form shows the folders as the host answered them (`path`). "Đã đổi ở nơi khác" compares the new answer with the previous answer, both in the host's form, so `folders` compare by `path` there with no misfire. **The `exists` test "the re-read record equals what was sent" compares folders as a **set of paths**: the trimmed sent folders (de-duplicated) must equal the re-read `path`s. The host stores each folder canonical, sorted and de-duplicated (`host/tasks/workflow_uses.rs:172-173`) and the Desktop cannot compute the canonical form, so a path the host stored in another form does not match and the host's `exists` message is shown once (never "Đã đổi ở nơi khác", never a silent success). A count-only compare was built first and dropped after the build reviews: a stale edit that changed `/a` to `/b`, or a create that met a use with the same key and other folders, closed as a success with the change lost. A stated limit: a retried use save after a lost answer may show the host's `exists` text though nothing is wrong. A use's row label is built by `useLabel(use, lists)` (D93).
12. **Gate C scan (AC241; security S-M1, code M3).** A node scan in `workflowUses.check.ts` over every **new** file of this step (the three libs, `useOrg.ts`, the four new settings components, `AssigneePick.tsx`):
    - **commands:** every `invoke(` takes a string literal first argument that is in the allowlist (the nine, `host_agent_def_list`, `role_list`, `workflow_list`, `library_list`, `plugin:dialog|open`); the one exception is a single typed wrapper in `useOrg.ts` whose `cmd` parameter is a union type of those literals, and the scan checks that union. `host_item_list`, `host_item_create`, `host_item_edit` and `host_item_get` are reached only through `itemList`, `itemCreate`, `itemEdit`, `itemGet` imported from `useViec`. Any other non-literal first argument fails;
    - **imports:** each scanned file imports only from an allowlist: the pure libs of `src/lib` (`teams`, `workflowUses`, `assignee`, `agentDefs`, `viec`, `viecPoll`, `framework`, `i18n`), `useOrg`, the four named exports of `useViec` above and `typedOff`, `@/components/ui/*`, `lucide-react`, `react`, `@tauri-apps/api/core`, `@tauri-apps/plugin-dialog`, and the new components among themselves; imports of `useWorkflowRuns`, `useHostTasks`, `ViecGive`, `BotChat` or any other hook fail;
    - **text:** no `console.` and no `dangerouslySetInnerHTML` in a scanned file (a folder path is never logged, AC253);
    - a self-test feeds one offending line for each rule (a banned command literal, a non-literal `invoke`, a banned import, a `console.log`, a `dangerouslySetInnerHTML`).
    **The edited files only mount.** `ViecDialogs.tsx` renders `AssigneePick` and passes its value into `form()`; `ViecDetail.tsx` calls `targetWords`; `FrameworkSection.tsx` mounts `useOrg`, `TeamsPart`, `UsesPart`; `useViec.ts` gets decision 2 only. Any other new logic goes into a scanned file. **Playwright:** each test of this step asserts its recorded calls are within an **allowlist for that test** (the reads and writes it expects), not a banned list.
13. **`type="button"`.** The scan of `agentDefs.check.ts:572-592` is copied into `workflowUses.check.ts` (the V2-6 one stays as it is) over the new components, `AssigneePick.tsx` **and `FrameworkSection.tsx`** (AC255), with a per-file minimum count of buttons instead of V2-6's fixed `seen >= 3` (`RepoPick.tsx` and `TargetItems.tsx` hold one or two). F2 adds `type="button"` to the five buttons of `FrameworkSection.tsx` that lack it (`:204` "Xuất…", `:207`, `:231`, `:234`, `:237`): the Settings content is a `<form>` and the UI `Button` has no default type, so Enter in a new text box would otherwise click "Xuất…".
14. **A part that goes away or is not there yet.** When a retry answers "old" while its part is shown, the section falls back to the "workflow" part (a dirty form of that part asks first, through the draft guard). When `fwPart` is `"team"` or `"use"` (set by a Library link or a search hit) and its tab is not shown (first read going, old host), the section shows the "workflow" part until the tab shows, without changing `fwPart`.
15. **The filter box.** The section's "Lọc" box (`FrameworkSection.tsx:196-199`) filters the Đội, department and use lists by name (an Đội, a department) or by label (a use, `useLabel`); it is wired, not hidden.

### 24.2 Pure libs and their checks

| File | Holds | Its check covers |
| ---- | ----- | ---------------- |
| `src/lib/teams.ts` | types `Team`, `Department`, `RecordRef`, `TeamsOk`, `DepartmentsOk`; `fillTeams`, `fillDepartments`; `teamForm`, `teamSaveArgs(last, form)` (the held `members` and `lead` exactly as answered when only name, description, repos or department changed; no `department` key for none; keys built by name), `departmentSaveArgs`; `hostFormTeam` (members and repos sorted and de-duplicated, name trimmed: the `exists` compare); `memberChoices(defs, team)` (new: `available` only; held: kept with their state), `leadChoices`; `repoChoices`; `agentName(id, hostRoles)` (the host's Role name, else the id); `teamWords(say)` | AC225, AC226 (words), AC229, AC230, AC234 (no power word, i18n pattern), AC235, AC251 (host-shaped fill), AC254 (`nameNfc`, no second `normalize("NFC")` in the new files) |
| `src/lib/workflowUses.ts` | types `WorkflowUse`, `UseFolder`, `WorkflowUsesOk`; `fillUses`; `useForm`, `useSaveArgs` (the chosen kind's keys only), `useLabel`, `teamsOfDepartment`; the use form's sentences | AC236 (label), AC237 (banned words "hàng rào", "nhốt", "giữ trong", "cô lập", "sandbox" over every sentence), AC239, AC254 (file name not normalised), and the Gate C and `type="button"` scans (decisions 12, 13) |
| `src/lib/assignee.ts` | `pickerState(stored, touchedText)` (decision 9: where the picker opens; "Không giao" explicit; an empty Người box is an error); `pickerOptions(defs, hostRoles, teams, uses, workflows)` (Agent: `available` enabled, others disabled "chưa Sẵn sàng" with their word, a Role without a definition disabled "chưa có định nghĩa"; Đội all enabled with the lead line; use: `workflowGone` disabled, unreadable absent); `targetWords(now, say)` (state word, "không còn trên host", "quy trình đã mất", "không đọc được" in both shapes); `sameNameBlock(text, before)` (D102) | AC244, AC248, AC245's D102 line, the late picker and "Không giao" (decision 9) |
| `src/lib/viec.ts` (edited) | decision 2 (`typed`, `typedOffAfter`), decision 7 (`assigneeTarget` in `createArgs`, `editArgs`, the types) | AC245 (every case listed there, "Không giao" with only a typed value stored included), AC247, AC249 (existing cases unedited), `typedOffAfter` |
| `src/lib/viecPoll.ts` (edited) | decision 3 (`pageNext`, `boardNext` through it, `readItems`) | the pager cases; the existing `boardNext` cases unedited |

Each new `.check.ts` joins the `check` script of `package.json` (the EM commits it by hand, 22.7). Every sentence a lib says goes through `say` and the i18n pattern of `columnRules.check.ts:395-411`.

### 24.3 The screen

| File | What it holds |
| ---- | ------------- |
| `FrameworkSection.tsx` | `FrameworkPart` gains `"team"` and `"use"`; the `Segmented` lists them only by decision 4; decision 14's fallback; mounts `useOrg(true, "all")` when the section opens; passes the "Lọc" text to the new parts (decision 15); `type="button"` on its five buttons (decision 13) |
| `Library.tsx` | `PART_LABEL` (a `Record` over `FrameworkPart`, `:412`) gains the two labels; `tsc` requires it |
| new `settings/TeamsPart.tsx` | the Đội list and the department list (each row: name, lead with state, members with states, repos by name or id, department, version); unreadable rows with delete only; the Đội form and the department form; delete with one confirmation; the "Có cách dùng quy trình gắn mục này" line from the use list; "Việc đang giao" for an Đội; the no-agent line (AC223) |
| new `settings/UsesPart.tsx` | the use list (labels, folders, `workflowGone`, unreadable); the use form with the kind choice, the folder list (dialog or typed), the sentences of AC237 and AC238; delete; "Việc đang giao" for a use |
| new `settings/RepoPick.tsx` | decision 10; "Danh sách chưa đủ" and "Đọc tiếp" |
| new `settings/TargetItems.tsx` | "Việc đang giao" (AC242): the button, the paging of decision 3 ("theo lần đọc lúc bạn bấm"; "chưa đủ" and "Đọc tiếp" when stopped), rows by key, title, status word, as text; no control that edits a Việc |
| new `viec/AssigneePick.tsx` | the four kinds, `pickerOptions`, the Người box with its label "Người làm" (so `e2e/viec-board.spec.ts:625` finds it when Người is chosen and when the picker is off), the D102 line, the fallback line |
| `viec/ViecDialogs.tsx` | `ViecForm` mounts `useOrg(true, "picker")`; renders `AssigneePick` when the three lists answered and `typedOff()` is false, else today's box unchanged; passes `assigneeTarget` into `form()`; on a typed `host_too_old`, decision 9; after any other refusal, the lists are read again (AC246) |
| `viec/ViecDetail.tsx` | `:376`: the stored text, the kind word and `targetWords(it.assigneeTarget)`; a Việc with no typed value as today |
| `src/lib/useViec.ts` | decision 2 (`typed` in `call`, the value fed through `typedOffAfter`, `typedOff()`) |
| `src/lib/en.ts` | the new words |

States, by precedence, for each part: no tab (loading first pass, old); `forbidden` line and Thử lại; error line (`role="alert"`) and Thử lại; loading line (`role="status"`) on a retry; empty state with its create action (disabled with a visible line when no agent is Sẵn sàng); the list. Every disabled reason is visible text. Every form: the hint "Đừng dán khóa API, mật khẩu hay token vào đây." outside its label under each text control, `aria-describedby` to its own hint (AC252); `useDraft` while dirty; "Hủy sửa" puts back the last answer; one `role="alert"` near Save. Keyboard: native controls in reading order; members and repos as checkbox lists; confirmations focus Hủy; no shortcut saves or deletes.

### 24.4 The contract both owners build to

- **Calls** of 24.1 decision 1, with no `hostId`, args by name.
- **Names** the tests find: tabs "Đội và phòng ban", "Cách dùng quy trình"; regions "Đội", "Phòng ban", "Cách dùng quy trình"; buttons "Đội mới", "Phòng ban mới", "Cách dùng mới", "Lưu", "Hủy sửa", "Xoá", "Thử lại", "Việc đang giao", "Đọc tiếp", "Dùng bản trên host", "Giữ bản của tôi", "Chọn thư mục"; field labels found with `exact: true`; the picker's kind group "Người nhận" with "Không giao", "Người", "Agent", "Đội", "Cách dùng quy trình"; the Người box label "Người làm".
- **Cases the tests add to AC245 and AC247:** a fallback on an edit keeps the stored name in the box and a Save then sends no `clear`; an untouched picker sends no assignee key; "Không giao" sends `clear: ["assignee"]` alone; an empty Người box disables Save; with `state.orgDelayMs`, text typed in the box before the picker shows is kept on Người.
- **Mock** (`e2e/mock.ts`, QA's, lands **before** any `src/` change):
  - `state.teams?`, `state.departments?`, `state.uses?` answered **host-shaped**: `members`, `repos`, `folders` and `states` are always present (the host serialises them, `team.rs:81-108`, `workflow_use.rs:46-63`); `department`, `team`, `workflow`, `repoId`, `fileName` when unset, `workflowGone` when false and `unreadable` when empty are left out. Every `repoId` in a fixture is 32 lowercase hex characters. While absent the commands throw `{ code: "host_too_old" }`; `state.orgError?` (per command, once or every time, `forbidden` included); `state.orgDelayMs?`;
  - saves answer like the host (members and repos sorted and de-duplicated, folders sorted and de-duplicated, version raised, `states` from `state.agentDefs`), deletes refuse with `exists` when a use or a Việc names the record or the version is stale;
  - `host_item_create` and `host_item_edit`, in the forward's order: `viecGate`'s link and `down` checks first (the forward's `viec_local`), then, when `args.assigneeTarget != null` and `state.viec.typedOff` is set, throw `{ code: "host_too_old", message }`, then the rest of `viecGate`. Otherwise follow the host's text rule (`store/items.rs:488-506`): a target stores the pair and answers `assignee` as the target's name and `assigneeTarget` in the `AssigneeNow` shape (not a copy of the request, `mock.ts:649`); a text that differs from the stored one ends the typed value, an equal text keeps it; `clear: ["assignee"]` clears both; a typed request with `assignee` or `clear: ["assignee"]` is refused `invalid_args`;
  - `host_item_list` pages as today (`viecPage`, which gives `next` only for a cut page): the AC242 test seeds two full pages and a short one (401 cards, no `cut`), so the full-page path is crossed twice;
  - `library_list`, `framework_import` and `workflow_list` as today.
- **What the tests assert besides the screen:** the recorded save arguments (keys exactly those of AC229, AC230, AC239; on a rename, `members` deep-equal to the fixture); no recorded call carries `hostId`; every recorded call is within that test's allowlist (decision 12); "never sends again" waits for the re-read call, then counts writes; decomposed strings as `\u` escapes; role queries (`getByRole`) use `exact: true`.
- **Named tests the reviews asked for (code M4):** "the picker comes back after the host returns" (typed fallback, then caps `notReady` and `ready` again in the mock, then the picker shows; also `typedOffAfter` in `viec.check.ts`); "a part whose cap goes away on a retry falls back to Workflow" (decision 14); "a long Việc list says it is not complete and reads on by click" (the cap case: the mock's page size and a 26-page store, or a test hook lowering the cap; "Danh sách chưa đủ" and one more page after "Đọc tiếp"); "Enter in a new text box clicks nothing in the toolbar" (AC255: no `plugin:dialog|save`, no `save_config`).

### 24.5 Impact by file and owner

| File | Owner |
| ---- | ----- |
| `src/lib/teams.ts`, `workflowUses.ts` (with the Gate C and `type="button"` scans), `assignee.ts` and their `.check.ts`; `src/lib/viec.ts`, `viec.check.ts`; `src/lib/viecPoll.ts`, `viecPoll.check.ts`; `src/lib/useViec.ts`; `src/lib/useOrg.ts` | frontend |
| `src/components/settings/FrameworkSection.tsx`, `Library.tsx`, `TeamsPart.tsx`, `UsesPart.tsx`, `RepoPick.tsx`, `TargetItems.tsx`; `src/components/viec/AssigneePick.tsx`, `ViecDialogs.tsx`, `ViecDetail.tsx`; `src/lib/en.ts`; `docs/ui-sandbox/<preview>.html` and its README | frontend |
| `package.json` (the three check entries) | frontend in the work tree; the EM commits it by hand |
| `e2e/mock.ts`; new `e2e/teams-uses.spec.ts`, `e2e/viec-assignee.spec.ts`; `e2e/capture-design-framework.spec.ts` and `e2e/capture-design-agents-viec.spec.ts` (frames) | qa |
| `docs/framework.html`, the Việc flows in `docs/agents-view.html` (manifest rows `agents.viec.*`, `docs/design/manifest.js:74-79`), `docs/design/manifest.js`, the "## Từ vựng" section of `docs/guide/02-kien-truc.md` (the word of Q31), generated `docs/frd/*` and design files | EM |
| `AgentsBoard.tsx` (V2-8's), every file under `src-tauri/`, `e2e-real/`, `src/components/settings/AgentDef*.tsx`, `FrameworkPanel.tsx` | unchanged |

### 24.6 Task split

- **Q1 (qa-engineer), first:** the mock of 24.4. It keeps the Framework and Việc specs on the old screens.
- **F1 (frontend-engineer), after Q1, its own commit:** `viec.ts` (decisions 2, 7), `viecPoll.ts` (decision 3), `useViec.ts`, `viec.check.ts`, `viecPoll.check.ts`; no screen change. The EM runs `viec.check.ts`, `viecPoll.check.ts` and `viecGive.check.ts` with their existing cases unedited (AC249).
- **F2 (frontend-engineer), after F1:** the preview in `docs/ui-sandbox/` (design system only, no wait), then `teams.ts`, `workflowUses.ts`, `assignee.ts` and checks, `useOrg.ts`, the components, `en.ts`. One engineer for F1 and F2 (`en.ts`, `viec.ts`).
- **Q2 (qa-engineer), with F2, from section 23 and 24.4:** `teams-uses.spec.ts`, `viec-assignee.spec.ts`, then the capture frames; each test alone with `--workers=1` once F2 is in; the neighbours of AC257 alone.
- **E (EM):** flows, manifest, glossary row, FRD and design regeneration and their checks, `git diff --stat` (AC258), the hand-built `package.json`.

### 24.7 Security review (light: yes)

- **No start (Gate C):** the scan of decision 12 (command literals and one typed wrapper, an import allowlist, no `console.`, no `dangerouslySetInnerHTML`, each with a self-test), the rule that edited files only mount, and a per-test allowlist of recorded calls; a use is a label; the folder sentences claim no fence (AC237).
- **No claim of completeness** for a list read by paging (decision 3): a row edited during the read can be skipped by the host's cursor; the screen says "theo lần đọc lúc bạn bấm". Handover: host ticket for the cursor and the wrong comment at `store/items.rs:298`.
- **A repo use's file name** can hold `/` and `..` (the host checks 1 to 120 bytes, 17.3); it is a label and nothing joins it to a path in V2-7. Handover to V2-8: validate it before any path join (matching run files to a repo use, D97).
- **The probe by write:** the forward refuses before any frame; the Desktop does not retry, does not drop the board, and does not keep a "typed off" mark past a host change (decision 2).
- **Local only:** the nine forwards and `host_item_*` refuse a remote host on the Rust side (`local(...)`, `viec_local`); `role_list` and `workflow_list` route by `hostId`, which no call carries (the V2-6 handover 2 of 22.8 stands).
- **Secrets:** the host checks Đội, department and file-name texts (decision 6); the Desktop shows the refusal, which names the field. A folder path is shown on screen and in no log, toast or event (search of the new files).
- **No power for a lead** (AC234), no department as assignee, the assignee is a label (V2-5).

### 24.8 What `code-reviewer` checks

- `capsAfter` and `typedOffAfter` (decision 2): only a typed `host_too_old` (`assigneeTarget != null`) is exempt; the picker comes back when the caps return to `ready` or `gen` changes.
- `pageNext`/`readItems` in `viecPoll.ts`: the stop rule, the cursor, de-duplication, cap, deadline; one call at a time; numbered runs; no "complete" wording; `boardNext` unchanged in behaviour.
- The scans of decision 12 (literal commands, the typed wrapper, imports, `console.`, `dangerouslySetInnerHTML`) and of decision 13 (`FrameworkSection.tsx` included).
- The use `exists` compare does not judge folders beyond their count (decision 11).
- Fill at the hook boundary for all three records; keys built by name; `members` always sent; held members sent as answered.
- `editArgs`: one writer in every case of AC245; D102; a title-only edit sends no assignee key.
- The tab rule of decision 4; the dialog's read order; no read at mount but the lists.
- The scans of decisions 12 and 13 cover the new files and fail on their self-tests.

### 24.9 Risks

1. **The repo list and "Việc đang giao" cost ceil(N/200) calls** and stop at 25 pages or 20 seconds with a visible "chưa đủ"; a store past 5,000 Việc needs the owner's "Đọc tiếp". A row edited during the read can be missed (the host's cursor); the screen claims no completeness.
2. **A host with `teams` and `workflow_uses` but not `item_assignee`** shows the picker once per host generation; the first typed write falls back (D87).
3. **Every Việc dialog opening reads up to six lists** on a host with the caps; on an old host, one call (`host_agent_def_list`) and nothing else.
4. **The mock default** touches every Framework and Việc spec; Q1 lands first.
5. **`package.json`** may still hold another ticket's uncommitted edit: hand-built commit.
6. **`useOrg` and `useAgentDefs` both read `host_agent_def_list`** in the Framework section, each only when its own part opens (Role; Đội or use); no shared state; acceptable (no polling).
7. **V2-8** builds `AgentsBoard.tsx` and may want `useOrg`; it imports it, it does not edit these files at the same time.

### 24.10 Not verified

- `edit_change`'s `line` trimming was inferred from `viec.ts:263` ("the host's `line`") and `items.rs:444-445`, not read in its body.
- That the board's read lane (`host_item_board`) and `host_item_detail` pass `assigneeTarget` through: `call` returns the raw answer (`useViec.ts:129-132`); the lane's own mapping was not read.
- The Segmented's keyboard behaviour; `SettingsPage.tsx`'s `FrameworkHits` (it may switch on `FrameworkPart`; `tsc` will say).
- How many Việc, Đội and uses a real store holds; Windows and Linux folder dialogs (AC262, manual).

### 24.11 Section 23 corrections made with this section

- 23 status line: "four questions open" became decided, with the pointer to `PLAN.md` section 6 (23.11 already said so).
- 23.3 "Repos", AC235, AC242: the stop rule of `item.list` paging (decision 3).
- AC222, AC223, AC251: the tab is absent while the first read goes and for an old host; the loading line is checked on a retry; the three org lists are read when the Framework section opens, the agent, Role and workflow lists when a new part opens (decisions 4 and 5).
- Not edited but extended by 24.4: AC245 and AC247 gain the cases of decision 9 ("Không giao" explicit, the stored name kept on a fallback, the late picker).
- After the design reviews (24.12): AC242 (two full pages and a short one; no claim of completeness), AC245 ("Không giao" clears when the text or the typed value is stored), AC250 (every read the dialog makes), AC251 (host-shaped fixtures), AC255 (no "Xuất…" and no Settings save on Enter), AC259 (the Việc flow page is `docs/agents-view.html`; the Q31 word goes in `docs/guide/02-kien-truc.md`, checked by a search), AC260 (one search per check name), 23.11 ("D87 to D102").

### 24.12 Revision log (design reviews, 2026-12-21)

Each claim was checked in the code before the text changed.

| Finding | Verified at | Change |
| ------- | ----------- | ------ |
| S-M1 / code M3 Gate C scan can be bypassed | decision 12 as written | literal commands plus one typed wrapper, import allowlist, `console.`/`dangerouslySetInnerHTML` ban, self-tests; edited files only mount; per-test call allowlist |
| S-m2 / C-M1 `library_list` missing; repo source path | `FrameworkSection.tsx:76`, `:142` | allowlist, decision 1 table, decision 10 |
| S-m3 paging can skip a row | `store/items.rs:298-306` (cursor = the `before` row's current `updated_at`; an unread row edited moves ahead of it) | decision 3: no completeness claim, wording; handover for the host cursor and comment |
| S-m4 / C-m10 folder compare after `exists` | `host/tasks/workflow_uses.rs:172-173` (sorted, de-duplicated, canonical) | decision 11: count only, host's message when unsure, stated limit |
| Note: "typed" means `assigneeTarget != null` | — | decision 2 |
| Note: file name may hold `/` and `..` | 17.3 | handover to V2-8 (24.7) |
| C-M2 Enter clicks "Xuất…" | `FrameworkSection.tsx:204`, `:207`, `:231`, `:234`, `:237` (no `type`) | decision 13, AC255 |
| C-M4 untested decisions | — | four named tests (24.4); `typedOffAfter` as a pure rule |
| Minor 1 AC242 wording | `mock.ts:565-573` | AC242, 24.4 |
| Minor 2 mock text rule | `store/items.rs:488-506` | 24.4 |
| Minor 3 32-hex fixtures | — | 24.4 |
| Minor 4 "Không giao" with only a typed value | `viec.ts:331-332` | decision 7, AC245 |
| Minor 5 reuse `boardNext`/`PAGE_LIMIT` | `viecPoll.ts:7`, `:18-21` | decision 3 (`pageNext`, `readItems` in `viecPoll.ts`) |
| Minor 6 AC250's reads | — | AC250 |
| Minor 7 one search per name | — | AC260 |
| Minor 8 a remembered part with no tab | `SettingsPage.tsx:102` (`fwPart` state; Library and search set it) | decision 14 |
| Minor 9 `resetViecCaps`'s only caller | `App.tsx:1392` | decision 2 (caps event clears the mark too) |
| Minor 11 "Lọc" box | `FrameworkSection.tsx:196-199` | decision 15 (wired) |
| Minor 12 doc pointers, glossary | `docs/design/manifest.js:74-79`; `scripts/glossary.check.mjs:2-10`; `e2e/capture-design-agents-viec.spec.ts` exists | 24.5, AC259 |
| Minor 13 role queries | — | 24.4 (`exact: true`) |
| Minor 14 mock order | `pty_host.rs:613-614` (`viec_local` first) | 24.4 |
| Minor 15 host-shaped fixtures | `team.rs:81-108`, `workflow_use.rs:46-63` | AC251, 24.4 |
| 23.11 "D87 to D101" | — | "D87 to D102" |

Not taken: none. (Code Minor 10 is the folder compare, taken with S-m4.)

- Two paragraphs of 22.12 ("Also settled while revising", "Not taken") had landed after 23.11 when section 23 was added; they are back at the end of 22.12. No text changed.
