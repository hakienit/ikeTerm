# V5: Sơ đồ lần chạy quy trình, trên engine đồ thị (IKE-429)

Status: written 2026-12-27 (analyst). V5-1 part A (the graph record, its validation and the conversion of a stage chain) is built (2026-12-29, IKE-482); the engine does not use it yet. Q1 to Q7 are decided (section 10), Q4 (retry) with the conditions of security's design read of 2026-12-27. Q8 is decided (advisor, on the PM's delegation, 2026-12-27): (a) a "Lưu lên host" button, no automatic sync; the detail is settled in V4-5. Section 11 is the architect's review of 2026-12-27: the order of the steps, what the code says, and what security reads. Section 12 is the design of V5-1, section 13 the design of V5-2 and section 14 the design of V5-3 (Đổi 2026-12-29; AC17, 14.2 and 14.5 corrected 2026-12-30). Section 15 is the design of V5-8 (2026-12-30), with three open questions for the PM (15.6). Section 16 is the design of V5-6 with part B of V5-1 (2026-12-30), with three open questions for the PM (16.11); it changes parts of section 12 (the table in 16.5). Section 17 is the design of V5-7 (2026-12-30), its two questions answered by the PM the same day (17.12) and security's conditions written in, the last four after the measurement M0; the retry is offered system by system, macOS first.

## Decided already, not asked again

- **D7 (PM, 2026-12-10, against the recommendation):** a new graph engine for workflows (`docs/product-goal-v3-plan.md:122`). V4 and V5 grow; the architecture proposal re-estimated V5 as XL (`docs/v3-architecture-proposal.md:506`).
- **D-V05-4 (PM, 2026-12-11):** V4 is built first on the stage model; the graph engine takes a stage chain as a special graph, so V4 is not redone (`PLAN.md` section 6).
- **Architect's choice, approved with the proposal:** a graph-only workflow lives in its own record under a new cap; `Workflow` and `Stage` stay as they are, because both refuse unknown fields and a run's snapshot is read back on resume (`v3-architecture-proposal.md:327`, `:483`). (Đổi 2026-12-30: the record and the cap stay; `Stage` gets one optional field that a stage chain never holds, 16.1; security: GO.)
- **Retry rules** (`v3-architecture-proposal.md:212`, `:215`, `:306`): a hard cap; only after `failed` or `lost`; never after `cancelled` or `limit_reached`; never for an effect node without an idempotency key; each retry is a new lần chạy and a decision row in the audit record; a host start never resumes a lost lần chạy.
- **EM default O6 (a), 2026-12-11, not asked of the PM:** V5 is two parts, V5a (the engine, no behaviour change) and V5b (canvas, condition, retry, compare), each with its own QA round. Say so if the PM wants one release.
- **Conversion** of a stage chain to a graph: `v3-architecture-proposal.md:326` (steps in sequence or fork and join; a loop node for `fixLoop`; an approval node for a gate label; a push approval node for `push`; a wait node for a manual stage; stage k joins stage k+1).
- **V4 first:** V4-5 (a stage requires checks) comes before V5-2. The conversion has a check node only when V4-5 exists.

## 1. Goal

The owner opens a workflow run and sees it as a canvas: the nodes it ran, in order, with their state, what went in, what came out, how long each took and how many attempts it needed. The state and the order come from what the host recorded, not from an animation. The owner can compare two runs, give a node a retry policy and give a stage a condition. All of it runs on one graph engine; today's stage chain is a graph of a known shape and behaves as before.

Plan row V5: "The run drawn from real events; node input, output, duration; compare; retry policy; stage condition" (`product-goal-v3-plan.md:65`). Goal text 8.4 and 8.5: "Runtime visualization must be based on actual execution events, not simulated UI animation" and "Replay must not repeat real-world side effects unless explicitly authorized" (`product-goal-v3.0.md:756`, `:770`). Size XL (V5a L, V5b L).

## 2. Today and after

| What the owner sees | Today | After V5 |
| ------------------- | ----- | -------- |
| A run | A list of stages and steps with state words, in "Quy trình" (`src/components/WorkflowRunsView.tsx`) | The list, and a "Sơ đồ" of the same run: nodes, edges, state, attempts, duration |
| What a step got and gave | In the step's Task, one click away on another screen | In a panel on the node |
| A step that fails | The stage and the run fail; "Chạy tiếp" by hand (`wfrun.resume`) | Same, unless the node has a retry policy |
| Running a stage only in some cases | Not possible | A condition on the stage |
| Two runs of one workflow | Read one, then the other | Side by side, numbers and states |
| Engine | Stage by stage (`host/tasks/engine.rs`, "Nothing is retried", line 13) | One graph engine; a stage chain converted at start |

Read in code and docs:

- A stage has steps, `arrangement` (sequence or parallel), `mode` (auto or manual), `fixLoop`, `gate`, `push` and (V4-5) `checks`; `Stage` and `Workflow` refuse unknown fields (`src-tauri/src/host_proto/workflow.rs:60-121`). (Đổi 2026-12-29: `checks`, and `checks` and `checkFixes` of a stage of a run in the next line, were missing.)
- The engine runs one idempotent pass over a run, one Task for each step and each round, the fixer as step `.fix`; "Nothing is retried" (`host/tasks/engine.rs:1-20`).
- A run carries stages with `round`, `manual`, steps (`task`, `state`, `note`), (V4-5) `checks` and `checkFixes`, and `loopTasks` for earlier rounds (`host_proto/workflow.rs:356-395`); a Task carries `RunLink {run, stage, step, round}` (`host_proto/task.rs:334`).
- Step states: pending, running, succeeded, failed, skipped, cancelled, defects_left, with the Vietnamese words "Chưa tới", "Đang chạy", "Xong", "Hỏng", "Đã bỏ qua", "Đã hủy", "Còn lỗi chặn" (`WorkflowRunsView.tsx:66-74`); a gate or a manual stage reads "Chờ bạn" (`:225`).
- **The event line of a run holds ids and states only:** `task`, `run`, `state`, `stage`, `step`, `at`, plus the envelope's `ts`, `corr` and `cause` (`engine.rs:1428-1438`). Kinds seen: `wfrun.started`, `.step`, `.round`, `.gate`, `.resumed`, `.cancelled`, `.deleted`, `.pruned`, `.skills_missing`. A push carries the run without stages and trace (`:1441`).
- **Text is private and is not in events.** `Task.prompt` is "kept in the database only, never in the event log" (`host_proto/task.rs:115`); `Execution.result` is at most 16 KiB, "in `task.get` only; never in the log, a list or a push" (`:393`). An Execution has `started_at`, `ended_at`, `attempt`, `cost_usd`, `turns`, `outcome`, `failure`.
- **Events can be gone before the run is.** Events are kept 30 days or 200 MB (`host/eventlog.rs:27`); finished runs are kept as the 200 newest, with no age limit (IKE-154, `p4-workflow-spec.md`).
- `wfrun.resume` (cap `wfrun.resume`, Desktop only) sets a failed or cancelled run back to running from the first stage that did not succeed; buttons "Chạy tiếp từ bước hỏng" and "Chạy lại từ đầu" (`p9-spec.md:258-285`; V0-4 rows W5, RE4).
- At host start a `running` run fails: its running steps fail, its pending steps are skipped, note "the host restarted"; nothing is started (`v0-4-state-machines-spec.md:368`).
- The designer draws stages with React Flow and cannot connect nodes (`src/components/settings/WorkflowCanvas.tsx:184-201`); `@xyflow/react` is already a dependency.
- No retry, condition, compare or per-node timing exists (discovery 3.8: `product-goal-v3-discovery.md:397`, `:415`).

## 3. Stories

- As the owner, I open a run and see its shape and the state of every node, so that I know where it is without reading a list.
- As the owner, I click a node and read what it was given and what it answered, so that I do not hunt through Tasks.
- As the owner, I see how long each node took, how many attempts and what each cost, so that I find what is slow or expensive.
- As the owner, I compare two runs of one workflow, so that I see what changed between a good run and a bad one.
- As the owner, I give a node a retry policy with a hard cap, so that a transient failure does not need me, and never loops.
- As the owner, I give a stage a condition, so that it runs only when it is needed.
- As the owner of old workflows, nothing I have changes behaviour.

## 4. Words and states

A node of a graph has the states of a step today, with two additions (new words are ikeTerm's own):

| State | Word | When |
| ----- | ---- | ---- |
| pending | Chưa tới | not reached |
| running | Đang chạy | its lần chạy goes |
| succeeded | Xong | |
| failed | Hỏng | attempts used up, or no policy |
| skipped | Đã bỏ qua | earlier failure, rejected gate, host restart, or a false condition (the reason is shown) |
| cancelled | Đã hủy | |
| defects_left | Còn lỗi chặn | fix loop ended with findings |
| waiting for a person | Chờ bạn | gate, push approval, manual stage |
| **waiting to retry** (new) | Chờ thử lại | an attempt failed or was lost, another is allowed, the wait runs |

"Mất liên lạc" is not a state. A node whose lần chạy ended `lost` (the host restarted while it ran) is `failed`, or "Chờ thử lại" when a retry is allowed, and its panel and canvas show "Mất liên lạc" as the reason (as V4 section 4 names it). "Chờ thử lại" is the only new state, and a client without the new cap reads it as "Đang chạy" (AC62).

**What the canvas shows, and where each part comes from** (the PM asked for "real events"; events hold ids, states and a time, never text):

| Shown | Source |
| ----- | ------ |
| Shape: nodes, edges, kinds, roles, condition, policy | the graph the host answers with, made from the run's snapshot (for a run from before V5 too: the host converts it, never the page) |
| State of a node, its reason, attempts, note | the host's store (`wfrun.get` and its Executions) |
| Start, end, duration, cost, turns, outcome of each attempt | the host's store (the Execution rows) |
| The order and the time of each transition of a node | the event lines of the run (`ts`) |
| A change while the screen is open | the pushed events |
| Input and output of one node | the host's read of one node, filtered (AC66), on asking |
| A check node's command, state, exit code and kept output | V4's results (the command as the owner approved it) |

A **node** is a step, a fork or join, a fix loop, an approval, a push approval, a wait for a person, or (after V4-5) a check. Kinds beyond these are not in V5 (Q6 a). A "gate" is a person's approval; a "check" is what the host runs (V4 section 4).

## 5. Defaults the analyst took (not asked; the PM has not rejected them)

- A run made before V5 has no graph. The canvas draws it from its stage list converted the same way as at a start, and resume keeps working by stage.
- A workflow that uses a condition or a retry policy is a graph record, however the owner edits it, and it is no longer in the old list: an old Desktop does not see it (`v3-architecture-proposal.md:484`). A stage chain with neither stays `Workflow` and an old Desktop works with it as today. The editor says so before it saves a first condition or policy, and a workflow stays a graph record after the last one is removed. The runs of a graph record are listed to an old Desktop in the stage form it knows (AC62).
- Every graph of V5 has the shape of a stage chain (Q1 a, Q6 a), so every run keeps its `stages` in `wfrun.get` and "Danh sách" works for it.
- A graph workflow keeps the id it had as a stage chain, and starts by the paths a stage chain starts by (the Desktop, a rule's approval, an extension's reaction, a workflow use), with the same approvals. V5 adds no way to start. A rule's approval is bound to the workflow's content, so a changed condition or policy voids it (AC65). A workflow use binds no content: it names the workflow and its folders, and only a Desktop that proved its key starts from one.
- V5 stores no second copy of any input or output. The text of a node lives in its Task and Execution, so its retention is the run's: the 200 newest finished runs (AC61).
- A node holds no command text, URL or secret. It names a role, a check by name (V4), a condition, a policy.
- A false condition **passes over** the node: it ends `skipped` with the reason "điều kiện không đúng" and the next node starts. A node skipped by an earlier failure does not pass the run on, as today.
- A condition is evaluated once, when the node's incoming edges have ended; the result is stored and not evaluated again on resume.
- `{{prev}}` of a node is the nearest earlier node that ran; when none did, the first-stage text of today.
- A retry follows an Execution outcome `failed` or `lost` only. An answer that does not fit the schema (V0-4 S9) is a failed step with a succeeded Execution and is not retried: the same prompt gives the same kind of answer and costs again.
- A retry counts for the run limit and waits as any start. While it waits it holds no place.
- A retry is a start nobody pressed (Q4 a, with security's conditions). Three rules decide whether it may start:
  1. **Never less fenced than before.** When the failed attempt ran fenced, the retry runs fenced or not at all, whoever started the run. An attempt of which the host does not know it counts as fenced.
  2. **While the host has not restarted, the starter of the run decides,** as V4 split it (V4 AC34, AC36). A run started by hand, or a step of an approved Plan, is not refused by "Dừng mọi việc tự động", nor by a host that cannot fence. A run started by a rule, an extension, the phone or a bot is. "Chạy tiếp" does not change the starter.
  3. **After a host restart every retry counts as not started by hand.** The kill switch and the host's allow switch then hold for all of them: work that goes on by itself after a restart is new in V5.
- "Chạy tiếp" by hand starts the node's attempts again from 1: a person decided it.
- A saved graph has at most 200 nodes and 400 edges (Đổi 2026-12-29: not a stage chain or the run of one, 12.4). A node has at most 3 extra attempts, a run at most 10 automatic retries, and a wait is 0 to 600 s (Q4 a).
- The canvas reads on open, on a pushed event and on "Làm mới", never on a timer (V4 AC27).
- Node input and output are shown to the Desktop only. The phone page, the bot and the local API never get them.
- A run on a remote host is read through the same commands; compare is within one host.
- A waiting retry that meets a failing run (a parallel sibling with no policy failed) is not started: its node ends `failed` and the run fails, so a failing run spends nothing more.
- A node's attempts are counted within one fix round; a new round starts the node at attempt 1. The run-wide cap bounds the total.

## 6. Steps

| Step | Part | What | Size | Needs |
| ---- | ---- | ---- | ---- | ----- |
| V5-1 | a | The graph record, validation, and the conversion of a stage chain (host) | M | D7, D-V05-4, **V4-5** (the check node) |
| V5-2 | a | The engine runs every stage chain as a graph, no behaviour change | L, **high risk** (Đổi 2026-12-29: M in three parts, the risk stays high, 13.2) | V5-1, **V4-5 and the fixes of V4-7** |
| V5-3 | a | Node id in events; the host's read of a node's facts and text | M | V5-2 |
| V5-4 | a | QA round of V5a | S | V5-1 to V5-3, except AC3, AC6 and AC68 (part B, checked in V5-9; Đổi 2026-12-29) |
| V5-5 | b | The canvas of a run (Desktop) | M to L | V5-3 |
| V5-6 | b | Stage condition (host, editor, canvas) | M | V5-2, V5-5, **Q8** |
| V5-7 | b | Retry policy (host, editor, canvas) | L, **high risk** | **Q8**, V5-6 (same engine and editor files), V3-4 (queue, built) |
| V5-8 | b | Compare two runs | M | V5-5 |
| V5-9 | b | QA round of V5b | S | V5-5 to V5-8, and AC3, AC6 and AC68 of V5-1 (part B is built right before V5-6; Đổi 2026-12-29) |

The node editor comes after V5 (Q1 a).

`security-reviewer`: V5-1 (what an approval is bound to), V5-2 (resume and restart), V5-3 (the read of text), V5-6 (what a condition reads and where it may stand), V5-7 (its design, then its code); section 11.4 has the rules of the first read. `code-reviewer` on every step. Each criterion is checked by a Rust test on the three systems unless it names another check. Playwright tests use the mocked host.

### V5-1: the graph record and the conversion

- **AC1.** A stage chain converts to a graph as in the proposal: per stage, its steps (a sequence as a chain, parallel as fork and join), a loop node when `fixLoop` is set, an approval node when `gate` is not empty and `push` is off, a push approval node when `push` is on, a wait node when `mode` is manual; the last node of stage k has one edge to the first node of stage k+1. With `gate` and `push` both on there is one node, the push approval, named by the gate's text (not an approval and then a push approval). In a manual stage the wait node stands in the place of the steps, and a fix loop there gives no node. With V4-5, a stage that requires checks has a check node after its steps (and loop) and before its approval or push approval. (Đổi 2026-12-29: the three sentences after the list say what the code of V5-1 does, 12.3.) Check: a Rust test over a table of workflows (each arrangement with and without each of the four options) against the expected nodes and edges.
- **AC2.** The graph made at a start is the run's snapshot. Editing or deleting the workflow afterwards changes nothing in a running or finished run. Check: a Rust test.
- **AC3.** A graph workflow is a record of its own. `workflow.list`, `workflow.get` and `workflow.export` return exactly what they return today and never a graph workflow; graphs have their own list under a new cap. A client without that cap never sees one. Check: a protocol test with an old client's types, with one stage chain and one graph stored.
- **AC4.** Saving a graph is refused for: a cycle outside a loop node, a node with no path from the start, no end reachable, an edge to a node that does not exist, an unknown kind or field, more than 200 nodes or 400 edges (the sentence names the limit). The limit is for a saved graph only: a stage chain, and the run of one, has none (Đổi 2026-12-29, 12.4). Check: a Rust test, a table.
- **AC5.** No node has a field for a command, a URL or a secret (the task text is free text, as in a step today): its fields are a role, a task text (as a step has today), check names, the label of an approval, the rounds of a loop, the steps of a wait, and (from V5-6 and V5-7) a condition and a policy, besides `id`, `kind` and `stage` (Đổi 2026-12-29: the label, the rounds and the steps of a wait are in a stage today, 12.2). A field outside that set is refused. Check: a Rust test with an unknown field and with a `command` and a `url` field.
- **AC6.** An older host binary on a store that has graphs refuses to open it. Check: a Rust test, a host that knows one store step fewer.
- **AC67.** The upgrade voids no approval: a monitor rule and a column rule approved for a stage chain before V5 still hold after it, with the same stored hash. Check: a Rust test with a hash recorded before the change.
- **AC68.** A workflow is one thing under one id, a stage chain or a graph, never both. A name or an id that a graph has is refused to a stage chain and the reverse, both count in the one limit of workflows, and a host whose only own workflow is a graph does not take the Desktop's Framework again. Check: a Rust test for each.

### V5-2: the engine, no behaviour change

- **AC7.** Every engine test that exists before V5-2 passes unchanged (`cargo test --manifest-path src-tauri/Cargo.toml --lib engine`, `--lib workflow`, `--lib orchestrator`), and the scenarios of `e2e-real/workflows.spec.ts` (five on 2026-12-29) pass against the fake adapter (that file is the QA engineer's). A test is not changed to make it pass; a change to a test is listed in the ticket. Check: those commands.
- **AC8.** For a fixed fake-adapter run (sequence, parallel, fix loop with two rounds, a stage gate, a manual stage, a push stage), `wfrun.get`, `wfrun.list`, every push and every `wfrun.*` event have the same fields and values as before V5-2, apart from fields this spec adds. Check: a protocol test against a JSON recorded before the change.
- **AC9.** A run that was `failed` or `cancelled` before the upgrade (no graph snapshot) resumes with "Chạy tiếp" and ends as it would have. Check: a Rust test on a run stored as `main` wrote it before V5-2 (Đổi 2026-12-29: V5-2 has no store step, 13.4).
- **AC10.** At host start a run with no retry policy behaves as in V0-4 section 8: running steps and stages fail, pending ones are skipped, note "the host restarted", the run fails, its pending stage gates are rejected by `host`; nothing is started. Check: a Rust test.

### V5-3: node events and the host's read

- **AC11.** Every `wfrun.*` event and push that concerns one node carries the node id; one that concerns a whole stage or the run carries none (14.4). The `stage` and `step` keys stay with the same values. An older reader that ignores the new key reads the same events. Check: a Rust test.
- **AC12.** No prompt, task text, instruction, answer, finding, note, trace text or output is in any event line or any push. The title of the run's Task is the exception: the ticket, or the first line of the task (at most 200 characters), as every list shows it; no later line of the task is. Check: a Rust test with the fake adapter, a canary string in the role instructions, the task text and the fake answer; the canary is in no file of `events/` and in no pushed frame (as the W2 test for `wfrun.done`).
- **AC13.** The host can answer, for a run, for each node: kind, state, attempt count, and for each attempt its start, end, duration, outcome, cost and turns. Check: a Rust test.
- **AC14.** The input and the output of a node come from a read for one node at a time, in the level of `host/roles.rs` that `task.get` and `wfrun.get` have: `Need::Desktop`, a Desktop that proved its key. A connection with the host token only, or one that only says it is a Desktop, gets `forbidden`. The phone page, the bot and the local API have no command that returns them. Check: the role table test.
- **AC15.** A duration is the Execution's `ended_at` minus `started_at`. A node still running has a start and no duration. A node whose lần chạy was lost at a restart has a start, no end and no duration. Check: a Rust test.
- **AC16.** For a finished run whose event lines are gone (pruned), the host's answer of AC13 is the same as before the prune. Check: a Rust test that prunes the log.
- **AC66.** Every text of a node that the canvas shows (input, output, the reason of a failure, a note) has passed the secret filter of the run record (`docs/v3-home-operations-spec.md` 4F) in the host, before the answer leaves it: the values the host knows and what has the shape of a secret read `***`. When the host cannot read the values to filter with, it sends no text, and the panel says "Không hiện được chữ của nút này: chưa đọc được kho khóa để lọc." The canvas asks for these texts by the read of this step only, never by `task.get`. A text that was cut at its cap loses its last unbroken word before the cut mark, since that word can be half a key, which no filter knows. The filter can wait for the key store, up to about 45 s: the read holds no lock of the host and no other command waits behind it, and the panel says "Đang đọc…". **Known limit:** a key that was replaced after the run is no longer among the values the host knows, so it is found by its shape only. Check: a Rust test with a key that the cap cuts in two, which leaves no part of it; one that answers another command while a filter waits; a Rust test with a canary saved as a key and one with the shape of a token, in the prompt, the answer and the failure, on a run made before V5 too; one with the values unreadable; Playwright for the sentence and for the commands sent.

### V5-5: the canvas

Draft first in `docs/ui-sandbox/` (listed in its README); layout is not a gate, the design system is.

- **AC17.** The page of a run in "Quy trình" offers "Danh sách" and "Sơ đồ" (Q7 a); "Danh sách" is as today, but for a turning mark at "Đang chạy", which tells it from "Xong" by more than the word (EM, Đổi 2026-12-30). Check: Playwright.
- **AC18.** "Sơ đồ" draws the run's graph: nodes and edges as the snapshot has them, each node with its name, role, state word of section 4, "Lần n/m" when it had more than one attempt, and its duration when it ended. A mocked run with one node in every state shows each word. Check: Playwright.
- **AC19.** A pushed `wfrun.step`, `wfrun.round` or `gate.*` with the run's id changes the node on screen without a reload. The page reads on open, on a pushed event and on "Làm mới", not on a timer. Check: Playwright; the mocked host counts the reads.
- **AC20.** A node opens a panel with: state and its reason (for "Đã bỏ qua": earlier failure, gate rejected, host restarted or condition), start, end, duration, each attempt, cost, turns, the input and the output. "Đầu vào" of an agent and of a fixer is the task it was given; the button "Xem toàn bộ" shows the whole prompt in its place: instruction, skills, task and the form of the answer (PM, 2026-12-29). Input and output are plain text: no link, no markup, and a control character the filter of AC66 left in is visible as its code. Check: Playwright with a tag and an address in the output, and with the button.
- **AC21.** Input and output of a node are read when its panel opens, for that node only; the whole prompt only when "Xem toàn bộ" is pressed. Check: Playwright; the mocked host counts the reads.
- **AC22.** Zoom, pan, select a node and open and close its panel work with the keyboard alone. Check: Playwright.
- **AC23.** With a run of 200 nodes, Tab reaches the 200th node, and its panel shows its state word. The promise ends at 200: the run of a stage chain can have more nodes and is drawn (Đổi 2026-12-29, 12.4). Check: Playwright.
- **AC24.** The canvas adds no command of its own: "Chạy tiếp", "Hủy lần chạy", "Duyệt", "Từ chối", "Đã xong" and "Không xong" are the same commands with the same confirmations as in "Danh sách", and no other command is sent from "Sơ đồ". Check: Playwright; the mocked host records the commands.
- **AC25.** It shows loading, empty, error and "host not ready". With a host that does not know node events: "Host này chưa vẽ được sơ đồ của lần chạy. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới." and "Danh sách" still works. Check: Playwright.
- **AC26.** Every new text is English when the app is in English, reusing `src/lib/en.ts` entries where they exist. Check: Playwright.
- **AC27.** A run from before V5 draws, with the same shape a start would have made. The host makes the graph; the page has no conversion of its own. Check: a Rust test on a store of the step before; Playwright draws what the host answers.
- **AC28.** When the event lines of a run are gone (Q5 a), the canvas still draws shape, states, durations and the panel's facts; the panel's "Lịch sử" (AC59) says "Nhật ký sự kiện của lần chạy này đã bị xóa; sơ đồ đọc từ trạng thái đã lưu." Check: Playwright, with a mocked host that has the run and no event lines.
- **AC59.** The panel of an agent, a manual stage and a fix loop has "Lịch sử": the transitions of that node (state, and the time the host wrote on the event line) in the order of the lines, read from the event lines of the run, in the local time of the Desktop. An approval and a push have it from their gate: when it was asked and when it was decided. A check shows the times of each check instead (AC60); a fork and a join have none (14.6). A transition pushed while the panel is open is added. Check: Playwright, with mocked event lines out of the order of arrival and a known `ts`.
- **AC60.** The panel of a check node (V4-5) shows the check's name, its command exactly as the owner approved it, its state word, exit code, duration and kept output as V4 AC25 and AC26 show them, and nothing an agent wrote. Check: Playwright.

### V5-6: a stage condition

- **AC29.** A stage (a node, in a graph) can have a condition; none is as today. A stage where AC35 allows none shows no field for it and says why: "Giai đoạn có duyệt, đẩy, chờ người hoặc kiểm tra bắt buộc thì luôn chạy." (Đổi 2026-12-29: "giai đoạn" since IKE-451.) The condition is set in the stage editor of Cài đặt (Q1 a) and reaches the host as Q8 decides. Before the first condition or policy of a workflow is saved, the editor says "Quy trình này sẽ không hiện trên bản ikeTerm cũ, và quy tắc đã duyệt cho nó phải duyệt lại." and asks to confirm. Check: Playwright.
- **AC30.** A condition reads only facts the host knows: the state of a named earlier node, the number of findings of a severity from a named earlier node, the state of a named check. It never reads an agent's text (Q2 a). The number and the severity of findings are the agent's own report, as in the fix loop today; the screen calls them so. Check: a Rust test per fact.
- **AC31.** It is evaluated once, when the node's incoming edges have ended. The result and the numbers and state words it read are stored with the node and shown in its panel. Check: a Rust test.
- **AC32.** A false condition ends the node `skipped` with the reason "điều kiện không đúng", and the next node starts. A failure earlier still skips what follows, as today. Check: a Rust test, a table.
- **AC33.** Saving is refused for a condition that names a node that does not exist or is not before it. Check: a Rust test.
- **AC34.** Two runs that differ only in the text of findings give the same result. Check: a Rust test with a canary phrase in one run's findings.
- **AC35.** A stage that has an approval, a push, a manual wait or required checks takes no condition at all. The host refuses it when the workflow is saved, also when the approval or the check is added to a stage that has a condition, and again when a run starts. So no condition, whatever it reads, takes away a decision of the owner or a check. Check: a Rust test of the refusal, a table of the four kinds, at the save and at the start (the stored record changed under the host).
- **AC69.** An approval names each stage that a condition passed over since the approval before it: "Đã bỏ qua: {giai đoạn} (điều kiện không đúng)". It stands on the approval itself, wherever it can be decided, so the owner sees that a review was skipped before he approves. **The exception:** a Desktop from before V5-6, connected to a newer host, can decide the approval and does not show the line; its list of the run shows the stage as "Đã bỏ qua" (Đổi 2026-12-30, 16.10). Check: a Rust test of the gate's answer; Playwright.
- **AC36.** `{{prev}}` after a skipped node is the nearest earlier node that ran. Check: a Rust test.
- **AC37.** A resume does not evaluate a stored condition again. Check: a Rust test.
- **AC38.** A workflow that gains a condition leaves the old list: an old Desktop does not see it, and every stage-chain workflow without one works there as today. Check: a protocol test with an old client's types, before and after a condition is saved.

### V5-7: a retry policy

A retry starts a run nobody pressed. The criteria hold the conditions of security's read of 2026-12-27; section 5 has the three rules they come from.

**Where it stands (Đổi 2026-12-31, 17.13).** Built, on macOS only: AC39 to AC47, AC49 to AC52, AC64, AC70 while the host lives, AC71 (the row), AC72. **Later:** everything about a restart (AC48, AC63, and the restart half of AC44, AC45, AC70, AC71), and the retry on Windows and Linux (IKE-508).

- **AC39.** An agent node can have a retry policy: extra attempts (1 to 3) and a wait (0 to 600 s, 30 offered). No policy is today's behaviour. A value outside is refused when saved, with the limit in the sentence. Check: a Rust test; Playwright for the editor.
- **AC40.** The outcomes that retry and those that do not: `failed` and `lost` retry; `cancelled`, `limit_reached`, a rejected gate, `defects_left` and an answer that does not fit do not. Check: a Rust test, a table of outcomes.
- **AC41.** A retry is a new lần chạy with attempt n+1; the earlier one stays as it ended. Check: a Rust test.
- **AC42.** With extra attempts 2 and a fake adapter that always fails, the node runs 3 times, then reads "Hỏng", and the run fails. Check: a Rust test.
- **AC43.** While it waits the node reads "Chờ thử lại" with the time left; the run stays running; it holds no place of the run limit (with a limit of 1, another run starts). Check: a Rust test; Playwright for the words.
- **AC44.** With "Dừng mọi việc tự động" on, a run **not started by hand** has every waiting retry cancelled and gets none started, and the run ends as stopped, as the kill switch ends such runs today. A run the Desktop started by hand keeps its waiting retries and they start, **but only while the host has not restarted since: after a restart the switch stops the retries of every run** (AC48). Check: Rust tests, one for each starter, before and after a restart. (Đổi 2026-12-31: the half before a restart is built. The half after a restart is **later**: no retry starts after a restart yet, so there is nothing for the switch to stop; the run ended as "the host restarted".)
- **AC45.** A retry is never less fenced than the attempt before it. When that attempt ran fenced, or the host does not know whether it did, the retry must run fenced: with no fence it does not start, whoever started the run and whatever the allow switch says, and the node reads "Hỏng" with "Lần trước chạy có rào mà giờ không rào được: không tự thử lại." When that attempt ran unfenced, a retry of a run **not started by hand**, and after a restart of any run, starts only while the host's allow switch is on, else "Hỏng" with "Máy này không rào được: không tự thử lại."; a retry of a run started by hand starts, as the run's own steps did. Check: Rust tests with the fence faked, a table: fenced before or not or unknown, fence there now or not, each starter, the switch, before and after a restart.
- **AC46.** A retry waits like any start when a run limit is set, and counts as started by whoever started the run (`decided_by` of its Execution). "Chạy tiếp" does not change that: a retry in a run a rule started, which the owner let go on, is still the rule's. Check: a Rust test, with a "Chạy tiếp" too.
- **AC47.** Each retry writes one audit row: run, node, attempt, outcome of the one before, and the decider. No prompt, answer or note. Check: a Rust test; the canary of AC12 is not in the row.
- **AC48.** After a host restart a node that was `lost` and has attempts left gets one new lần chạy, in a new session; the lost one is not resumed. The run stays running meanwhile. It starts only when all of these hold, else nothing starts, the node reads "Hỏng" with the reason and the run fails:
  - **The old process is gone, and the host has confirmed it** (AC70).
  - **As a start not by hand**, whoever started the run: the kill switch is off, and AC45 holds.
  - **Every check of "Chạy tiếp" (`wfrun.resume`) passes again:** the state of the Việc, the agent definitions as the run began with them, the extension as it was approved, and a run started with variables or an account does not go on, since the host never kept them. The policy, from the run's snapshot, still has an attempt left.

  A crash between writing the lần chạy and starting it leaves it `lost` and counts as an attempt. Check: a Rust test for each.

  **Later (Đổi 2026-12-31, 17.13): not built.** Today a host that starts and finds a node that was `lost` or that waited ends the run as "the host restarted", and "Chạy tiếp" goes on from there; nothing starts by itself. Block B (17.7) builds this criterion.
- **AC70.** (Đổi 2026-12-30, 17.5) An attempt and its retry never run at the same time. Before every retry the host ends everything that descends from the attempt and then looks again; the retry starts only when all of that has ended. Work that the agent handed to a program that ran already (a build daemon, tmux, a service) is no part of the attempt, as with "Chạy tiếp". When something may still live, or its record cannot be read, there is no retry and the node reads "Hỏng" with "Không chắc lần trước đã dừng hẳn: không tự thử lại.", or with the sentence that names the number of a program that was left in the background. On a system where the host cannot confirm it, the retry is not offered. (Đổi 2026-12-31: built on macOS while the host lives. **Later:** Windows and Linux, each when its own proof is there (IKE-508), and the confirmation of an attempt that a host before a restart started (block B).) Check: Rust tests on each system that offers it, with a process that does not end, one in a process group of its own, one whose number another program has taken, and one with a record that cannot be read.
- **AC71.** For a wait that a restart can meet, the host stores the run, the node, the attempt, the last outcome and the earliest time, and nothing else: no prompt, no variable, no account. After a restart the time left is never more than the wait of the policy, so a clock that was moved cannot hold a node. Check: a Rust test of the row, and one with the clock an hour back and an hour ahead. (Đổi 2026-12-31: the row is built and holds those five facts. The time left after a restart is **later**: today a restart clears the wait and ends the run, so nothing reads the row then.)
- **AC72.** A retry works in the folder as the attempt before left it. The checks a start makes of the folder's git and of its settings are made again. The agent is told, by a fixed sentence of the host beside the prompt, that an earlier attempt may have changed files. The host never resets, cleans or stashes the folder. Check: a Rust test: a file the first attempt wrote is there for the second, the sentence is sent, and a folder whose settings changed for the worse is refused as at a start.
- **AC63.** A node that was "Chờ thử lại" when the host restarted is treated as AC48 treats a `lost` node, with every condition there: its retry counts as not started by hand and starts once, when the time left (AC71) is over. Check: a Rust test, with a run started by hand and the kill switch on: nothing starts. (Đổi 2026-12-31: **later**, with block B. Today a node that waited when the host restarted ends with the run as "the host restarted", and "Chạy tiếp" gives it its attempts again.)
- **AC64.** When a node with no policy fails while a parallel sibling is "Chờ thử lại", the sibling's retry is not started: it ends `failed` and the run fails. Check: a Rust test.
- **AC49.** A retry is not a fix round. A node's attempts are counted within one round: a new round starts the node at attempt 1. At most 10 automatic retries in one run; past that the node fails. "Chạy tiếp" does not give a run new ones. Both numbers are counted from the stored lần chạy, never from memory. Check: a Rust test with two rounds, and one that restarts the host between two attempts.
- **AC50.** "Chạy tiếp" by hand starts the node's attempts again from 1. Check: a Rust test. (Đổi 2026-12-31, as built: what starts again is the **count of retries** of the step, so it has its `extra` again. The **number shown goes on** and does not return to 1: a step with "2 lần nữa" that ran its three attempts and is pressed on reads "Lần 4/6" (n goes on; m is n, less the number of the retry it counts as, plus `extra`), as the list in the panel numbers its lần chạy. The run's 10 are not given back, as AC49 says.)
- **AC65.** (Built with V5-6, the first change that needs it.) An approval of a monitor rule or a column rule that names a workflow is bound to the workflow's content, a graph record included. The hash of a graph holds the kind of the record too, so a graph and a stage chain with the same stages never have the same hash; that of a stage chain stays as it is (AC67). Changing a condition or a retry policy voids it, as a change of the rule does today. Check: a Rust test, as the void tests of monitor rules.
- **AC51.** A check node (V4) and any other effect node refuse a policy: "Kiểm tra không tự thử lại: bấm \"Chạy lại\"." Check: a Rust test.
- **AC52.** The canvas shows "Lần n/m", the wait and the cost of each attempt and of the node. Check: Playwright. (Đổi 2026-12-31: and the approvals tell the cost of a retry, or that it is not known: AC73 below.)
- **AC73.** (Đổi 2026-12-31, built with V5-7; it was in 17.9 and had no criterion.) The three places where an owner approves a workflow to run without pressing it say what a retry can cost, above the button: the monitor rule, the column rule (its card and the conversion of old rules), the run dialog when its workflow is fixed in advance, and the card of a run that the bot proposes on the phone or in the app. A workflow with a step that has a policy reads "Có bước tự thử lại: một lần chạy có thể tốn gấp tới {n} lần." (n is the most `extra` of any step, plus 1). A workflow that the host cannot read reads "Chưa biết quy trình có bước tự thử lại hay không." and is never taken for one with no retry. A workflow with no policy shows no line. Check: a Rust test of the card; Playwright for the Desktop's approvals.

### Across steps

- **AC61.** After a run is deleted or pruned, no read of a node returns its input or output, and no row of the run or of its Tasks is left; V5 adds no copy anywhere. Check: a Rust test that deletes a run, then reads each of its nodes and Tasks. The clean-up of the store after a delete (IKE-496, 2026-12-31): the delete clears the space it frees and empties the store's log, and the file is rewritten later, when nothing runs or is about to start by itself: at the start of the host (a store up to 150 MB) and every hour while it is owed (up to 50 MB). A larger store is not rewritten; the host says so once per start in the event `store.not_rewritten {bytes}`. Task titles and reasons of failure stay in the event log for its 30 days, and the output of checks under its own age rule. Open for the PM: the text of decided proposals.
- **AC62.** A client without the new cap receives the runs of graph workflows in the stage form it knows (`stages`, `steps`, `round`, `loopTasks`), with "Chờ thử lại" read as running and a node skipped by a condition read as skipped. Check: a protocol test with an old client's types.

### V5-8: compare two runs

- **AC53.** A run's page offers "So sánh với…" and lists finished runs of the same workflow on the same host (Q3 a). The owner picks one and sees the two side by side: per node its state, attempts, duration, cost and turns; per run its end state, duration, cost, findings by severity and the trace's branch and commit. No text of an input or output is compared. Check: Playwright.
- **AC54.** Nodes are matched by node id. A node only one run has reads "Chỉ có ở lần chạy này". When the two snapshots differ, the page says "Quy trình đã sửa giữa hai lần chạy". Check: Playwright.
- **AC55.** Compare starts nothing and writes nothing: only read commands are sent. Check: Playwright; the mocked host records the commands.
- **AC56.** The list of runs to compare holds only runs of the run's own host. Check: Playwright.
- **AC57.** The numbers equal those of a fixture, and compare works for runs whose events are gone. Check: Playwright.

### V5-4 and V5-9: QA rounds

- **AC58.** Check: manual, on macOS, Windows and Linux with a scratch repo and `--model claude-haiku-5-5`. After V5-4: a real run of a stage chain with a fix loop and a gate behaves as before the upgrade, and a run left failed before the upgrade resumes. After V5-9: open the canvas of a real run and read a node's input and output; give a node a retry policy, force a failure, see "Chờ thử lại", "Lần 2/3" and the audit row; turn on "Dừng mọi việc tự động" while a retry waits; restart the host during a wait; set a condition false and see "Đã bỏ qua"; compare two runs. Repeat once on a remote host.

## 7. Out of scope

- The visual node editor (drag, connect, new kinds): after V5 (Q1 a). Import of a graph as JSON.
- Replay or stepping through a run's events (Q6 a). Compare shows numbers, never re-executes. No node of V5 has a side effect that a replay could repeat.
- New node kinds: switch, timer wait, sub-workflow, git, code, build, deploy, API request, webhook, notification (Q6 a). The check node is V4's.
- Retry of anything that is not an agent node; compensation; per-node budgets (V9).
- A text diff of two outputs; compare across hosts; compare of runs of two workflows.
- Re-running a node by itself inside a finished run; changing a running run's graph.
- A workflow that starts on a schedule or on an event (monitor rules start workflows today).
- Showing node input or output on the phone page, the bot or the local API.
- CPU, memory or log streaming per node: what a node used is its cost and turns.
- Policies and department rules for retry (V9).

## 8. Risks

| Risk | Control |
| ---- | ------- |
| A new engine changes what a stage run does | V5a changes no behaviour: AC7, AC8, AC9, AC10 and its own QA round; V5-2 is the one high-risk step of V5a |
| A retry is an unattended start | cap, outcomes, never less fenced than before, the kill switch by who started the run and for every run after a restart, run limit, audit row (AC39 to AC49, AC63, AC64) |
| Two attempts of one node run in one folder | the old process is confirmed gone, or no retry (AC70) |
| A condition takes a person's decision away | no condition on such a stage (AC35); a skipped stage is named on the approval (AC69) |
| A retry loops or multiplies cost (steps x rounds x attempts) | per-node cap, run-wide cap, a cap on the value itself, cost shown per attempt (AC49, AC52) |
| A retry after a restart sends a prompt twice | the lost lần chạy is never resumed; the row is written before the adapter starts (AC48) |
| Node text leaks through an event, a push or a second client | AC12, AC14; text is read per node, by a proven Desktop |
| A key stands in the text of a node | the filter of the run record, in the host, or no text (AC66) |
| A condition or a policy set in the editor never reaches the host that runs it | Q8, settled with V4-5 |
| Agent text steers a condition or injects markup | conditions read counts and states only (AC30, AC34); text is plain (AC20) |
| An old Desktop breaks on a new record, or a workflow vanishes from it | graph record apart, never in the old list, the editor says so before it moves a workflow (AC3, AC29, AC38, AC62) |
| An approval given to a rule no longer covers what runs | a changed condition or policy voids it (AC65) |
| An older host reads a store it cannot resume | the floor rises (AC6) |
| A canvas of a large graph is slow | limit of 200 nodes (AC4), tested at the limit (AC23); not measured |
| The canvas becomes a second place to decide | same commands only (AC24) |
| Events are gone while the run is kept | the canvas reads the store; the lost order is said (AC16, AC28) |

## 9. Not established

The analyst's open points were answered from the code (section 11). What is left:

- How a canvas of 200 nodes behaves in the web view of each system: not measured. V5-5 measures it before AC23 is called done.
- What reading the event lines of one run costs on a full log of 200 MB (AC59): not measured.
- That no path of the phone page, the bot or the local API answers with a node's text (AC14): the role table and the local API's start and list code were read, the phone's code was not.
- Nothing was run, by the analyst or by the architect.

## 10. Questions and decisions

**Decided (advisor, on the PM's delegation, 2026-12-27; the PM can overrule any of them):**

| Question | Answer |
| -------- | ------ |
| Q1 | (a) fields in the stage editor; the node editor comes after V5 |
| Q2 | (a) a condition reads only facts the host knows |
| Q3 | (a) two runs of one workflow on one host, numbers and states only |
| Q4 | (a) with the conditions of security's design read (2026-12-27): never less fenced than the attempt before, every retry after a host restart counts as not started by hand, the old process confirmed gone. The caps stay: 3 for a node, 10 for a run, 0 to 600 s |
| Q5 | (a) drawn from the stored state, and the page says that the order is lost |
| Q6 | (a) the kinds of the plan, with condition and retry |
| Q7 | (a) a "Sơ đồ" mode beside "Danh sách" |

**Open:** nothing. The two questions of V5-7 (17.12), the three of V5-8 (15.6) and the three of V5-6 (16.11) were answered by the PM on 2026-12-30, (a) each time. Q8 was ruled by the advisor on the PM's delegation, 2026-12-27 (a "Lưu lên host" button).

The questions stay as they were asked, with the options that were not taken. Each says which criteria it changes; the recommendations are the analyst's, and in Q8 the architect's.

**Q1. Chỉnh điều kiện và chính sách thử lại ở đâu? (đổi AC29, AC39; thêm V5-E nếu chọn c)**
- (a) Thêm ô vào trình sửa giai đoạn hiện có trong Cài đặt; trình dựng sơ đồ kéo thả để sau. **Khuyến nghị:** đủ để dùng cả hai thứ, ít việc nhất. Quy trình có điều kiện hoặc thử lại thành bản ghi đồ thị riêng: nó biến mất khỏi danh sách của bản ikeTerm cũ (các quy trình khác vẫn như cũ), và trình sửa báo trước khi lưu.
- (b) Chỉ nhập bằng JSON, chưa có ô nào trên màn hình. Rẻ hơn, nhưng khó dùng.
- (c) Làm luôn trình dựng sơ đồ kéo thả (thêm bước V5-E, cỡ L). Đầy đủ nhất, kéo dài V5b nhiều.

**Q2. Điều kiện của giai đoạn được đọc gì? (đổi AC30, AC34)**
- (a) Chỉ điều host tự biết: trạng thái của giai đoạn trước, số lỗi theo mức (chặn, cao...), kết quả của một kiểm tra (V4). **Khuyến nghị:** chữ do agent viết không bao giờ lái được điều kiện.
- (b) Như (a), thêm so khớp chữ trong tóm tắt của agent. Linh hoạt hơn, nhưng agent hoặc nội dung ticket có thể cố ý đổi kết quả.
- (c) Chỉ trạng thái của giai đoạn trước. Đơn giản nhất, ít dùng được.

**Q3. So sánh hai lần chạy thế nào? (đổi AC53, AC54, AC56)**
- (a) Hai lần chạy của cùng một quy trình trên cùng một host; so số liệu và trạng thái từng nút, không so chữ. **Khuyến nghị:** chữ ra khác nhau mỗi lần nên diff chữ ít giá trị, lại đưa văn bản riêng tư lên một màn hình nữa.
- (b) Hai lần chạy bất kỳ, kể cả hai quy trình khác nhau. Khớp nút theo id sẽ rỗng phần lớn.
- (c) Như (a), thêm hai ô chữ đầu vào và đầu ra của một nút đặt cạnh nhau. Hữu ích khi gỡ lỗi, thêm việc.

**Q4. Mặc định của thử lại. (đổi AC39, AC44, AC45, AC49)** *Câu (a) dưới đây là câu gốc; bảng trên và AC44, AC45, AC48, AC63 thêm các điều kiện của rà soát bảo mật và là bản có hiệu lực.*
- (a) Mặc định không thử lại; tối đa 3 lần thêm cho một nút, chờ 0 đến 600 giây (gợi ý 30); tối đa 10 lần thử lại tự động trong một lần chạy; chỉ sau `failed` hoặc `lost`. Luật tự chạy theo người bắt đầu lần chạy, giống V4 Q3 (a): lần chạy do bạn bấm tay thì thử lại cả khi "Dừng mọi việc tự động" bật và cả trên host không rào được; lần chạy do quy tắc, tiện ích, điện thoại hay bot bắt đầu thì bị dừng bởi công tắc, và trên host không rào được chỉ thử lại khi công tắc cho phép của host bật. **Khuyến nghị:** nhất quán với điều bạn đã chọn cho kiểm tra, và một bước đã chạy không rào thì lần thử lại không thêm rủi ro mới.
- (b) Chặt hơn: mọi lần thử lại (kể cả của lần chạy do bạn bấm) đều dừng khi "Dừng mọi việc tự động" bật, và trên host không rào được chỉ chạy khi công tắc cho phép bật. An toàn hơn, nhưng một lần chạy bạn đang xem có thể tự dừng giữa chừng.
- (c) Tối đa 1 lần thêm, không chờ, không trần cả lần chạy. Gọn nhất, ít bảo vệ chi phí.

**Q5. Lần chạy còn nhưng nhật ký sự kiện đã bị xóa (30 ngày hoặc 200 MB). (đổi AC16, AC28)**
- (a) Sơ đồ vẽ từ trạng thái đã lưu (hình dạng, trạng thái, thời gian từng lần chạy của nút) và ghi rõ thứ tự sự kiện đã mất. **Khuyến nghị:** không thêm bảng nào, mọi thứ cần đã có trong store.
- (b) Lưu thêm một dòng thời gian nút gọn cho mỗi lần chạy, giữ bao lâu lần chạy còn. Thứ tự đầy đủ mãi mãi; thêm store step và dữ liệu.
- (c) Giữ nhật ký sự kiện của lần chạy lâu hơn 30 ngày. Đổi chính sách giữ nhật ký (D11), tốn đĩa.

**Q6. V5 có những loại nút nào? (đổi section 7, có thể thêm bước)**
- (a) Chỉ: bước agent, chia nhánh và gộp, vòng sửa, chờ duyệt, chờ duyệt đẩy, chờ người, kiểm tra (V4), cộng điều kiện và thử lại. Không switch, không chờ hẹn giờ, không quy trình con, không phát lại. **Khuyến nghị:** đủ cho kế hoạch V5; mỗi loại thêm là một loại tác động mới cần duyệt bảo mật.
- (b) Thêm switch và chờ hẹn giờ (mỗi thứ cỡ S).
- (c) Thêm quy trình con (cỡ M) và phát lại chỉ-đọc của sự kiện.

**Q7. Sơ đồ nằm ở đâu? (đổi AC17)**
- (a) Một chế độ "Sơ đồ" cạnh "Danh sách" ngay trong trang của lần chạy ở "Quy trình". **Khuyến nghị:** mọi nút đã có sẵn, không thêm lối đi.
- (b) Thay hẳn danh sách bằng sơ đồ.
- (c) Một màn hình riêng trong Agents.

**Q8. Sửa quy trình trong Cài đặt rồi thì host nhận bằng cách nào? ĐÃ QUYẾT: (a) nút "Lưu lên host", không tự đồng bộ (advisor, theo ủy quyền của PM, 2026-12-27); thiết kế chi tiết chốt ở V4-5, chưa có mã V5 trước khi V4 xong. (đổi AC29, AC39; V4-5 cần câu này trước, cho AC38 của V4)** Hiện nay trình sửa chỉ lưu bản của app; host nhận bản đó một lần, khi host chưa có quy trình nào, nên sửa sau đó không tới host.
- (a) Trong trình sửa có nút "Lưu lên host": chọn host, xem khác gì với bản trên host đó, rồi xác nhận. Trình sửa ghi rõ bản trên host đang giống hay khác. **Khuyến nghị:** bạn bấm mới ghi, dùng được cho cả host từ xa, và giống cách định nghĩa agent đang được đẩy lên host.
- (b) Trình sửa đọc và sửa thẳng quy trình trên host, bản của app thôi không dùng. Chỉ còn một nơi giữ quy trình, nhưng phải làm lại phần Quy trình của Cài đặt và không sửa được khi host chưa sẵn sàng.
- (c) Tự đẩy lên host của máy này mỗi lần lưu. Ít bấm nhất, nhưng một lần lưu có thể làm mất hiệu lực các quy tắc đã duyệt mà bạn không thấy, và host từ xa vẫn không nhận được.

Not asked, and listed in section 5 so the PM can overrule: the split into V5a and V5b with two QA rounds; a false condition passes over the node; `{{prev}}` after a skipped node; an unfit answer is not retried; "Chạy tiếp" resets attempts; a graph limit of 200 nodes; a workflow that gains a condition or policy leaves the old list; attempts count within a fix round; a failing run does not start a waiting retry; node text gets no new copy.

## 11. Design review (architect, 2026-12-27)

Read from the code of that day; nothing was run. What V4-5 changed since is marked "Đổi 2026-12-29".

### 11.1 The order

1. **V4 to its end.** Đổi 2026-12-29: V4-1 to V4-6 are on `main` (V4-5 at `44a0bb39`). Left are checks on Linux and V4-7, the QA round with the PM. `Stage` has `checks` (names of a check list), and the engine runs them.
2. **Q8.** Đổi 2026-12-29: built in V4-5 as `workflow.put` (cap `workflow.put`) and the button "Lưu lên host". A workflow whose stages have checks is sent only to a host that lists `workflow.checks`.
3. **V5-1**, then **V5-2**. Đổi 2026-12-29: V4-5 fixed the check node (12.3). V5-2 changes the files V4-5 changed (`host/tasks/engine.rs`, `engine/stage_checks.rs`, the store steps), so a fix of V4-7 there and V5-2 never go side by side (Đổi 2026-12-29: by the design of section 13 V5-2 changes `engine.rs` and `host/graph.rs` only). The recording of AC8 is made after the fixes of V4-7 and committed before V5-2 changes a line.
4. **V5-3**, **V5-4** (QA of V5a), **V5-5**, **V5-6**, **V5-7**, **V5-8**, **V5-9**. V5-8 needs only V5-5, so it can go before V5-7.

The canvas depends on the conversion (V5-1) and on the read (V5-3), not on the new engine. If V5-2 is late, V5-3 and V5-5 can be built on today's engine; the EM decides that then.

### 11.2 What the code says

- **The designer's canvas is not the run's canvas.** `WorkflowCanvas.tsx` edits: it drags to reorder, opens the stage editor beside it and has fixed end nodes. One node there is a whole stage, and `workflowLayout.ts` puts stages in one column by guessed height. Reuse the library, its style, `Card`, `Badge` and the readable first zoom. Write a small pure `src/lib/runGraph.ts` that places nodes by their depth, with a check; no layout library. Turn off drag, connect and delete. Every node must stay in the page (no drawing of the visible ones only), or Tab cannot reach the 200th.
- **`useWorkflowRuns.ts` already does what AC19 asks:** it listens to `wfrun.*`, reads the picked run again and has no timer. "Sơ đồ" takes its `detail` and adds one read, of the nodes; it opens no second listener. Reads that come in a burst are joined, as `reader` in `src/lib/checks.ts` does.
- **"Lịch sử" (AC59) needs no new command:** `events.page` takes a start of the kind (`wfrun.`) and a word to search (the run's id). It is read when the panel opens it.
- **The level of AC14 is a proven Desktop.** The host decides the role from the key a connection proved, never from the name it says (`host/roles.rs`).
- **A remote host** answers `task.get` and `wfrun.get` to this Desktop through the same forwards, once the key is accepted there. The read of V5-3 goes the same way, and AC66 is done by the host that holds the text.
- **What an approval is bound to.** One function (`start_read`) hashes the workflow, its roles and the limits of their definitions, for a monitor rule and a column rule alike, at the approval, at the look and at the start; a hash that cannot be made equals no approval. It finds the workflow in the table of stage chains only. So V5 must make it find a graph too, and leave the hash of a stage chain byte for byte (AC65, AC67). Đổi 2026-12-29: the names of a stage's checks are in the workflow, so they are in the hash; the commands behind them are bound by the check list's own approval, not by this one.
- **Resume** reads `{ workflow, roles, agents }` from the run's snapshot, and the figures of `host/evals.rs` read the same keys. Both keep them. A stage chain's snapshot does not change: the graph is made from it, at the start and again at a resume, so AC9 needs no second path. A graph record's snapshot adds its condition and policy. An older host cannot resume it, and does not open the store (AC6). Đổi 2026-12-29: what a stage asked of its checks is not in the snapshot; it is `wf_run_stages.checks` (store step 43), by stage.
- **What a stage does after its steps** (Đổi 2026-12-29, `finish_stage`): the fix loop, then the checks, then **one** gate: the push approval when `push` is on, named by the text of `gate`; else the approval when `gate` is not blank. A stage never has both. A check that ends "Không đạt" or "Quá giờ" goes to a check fixer (step `.checkfix`), which spends the rounds of the fix loop and after which only the checks are asked again.
- **The words** "Còn lỗi chặn" (`WorkflowRunsView.tsx`, `HostTasksView.tsx`) and "Mất liên lạc" are the app's. The Việc page says "Còn lỗi" for the same state; the canvas uses "Còn lỗi chặn". "Danh sách", "Sơ đồ", "So sánh với…" and "Lần {n}" have English already.

### 11.3 Decisions of this review

- **The host converts, the page draws** (AC27). A second conversion in the page would show a shape the engine did not run. Not taken: converting in the page for old runs only.
- **The filter of AC66 works at the read of a node**, with the holder of values that the run record and the check lists already use (`records_run`). What a step hands to the next one does not change (AC7, AC8). Not taken: keeping a filtered copy, because of AC61.
- **A retry goes through the start every step goes through**, so the kill switch, the fence, the Grant, the agent definition and the run limit are asked again in one place. The test in `host/tasks/switch.rs` that lists every caller of a start must not gain one.
- **What a retry reuses.** The stored `fenced` of the attempt before it, and `must_fence` of the start, which a waiting start uses already (AC45). The rebuild that `wfrun.resume` makes of how the steps run, with all its checks (AC48). `append_system_prompt` for the host's sentence, so the prompt stays as it is (AC72).
- **After a restart the starter shown does not change.** `decided_by` stays the run's; only the checks are asked as for a start not by hand, and the audit row says that a restart came before.
- **The end of an old process is confirmed for each lần chạy** by its number and its start time, after the host asked it to end, on macOS and Linux. On Windows the job object ends it with the host. The answer has to reach the engine before the first pass over the runs (AC70). (Đổi 2026-12-30: it is asked before every retry, for everything that descends from the attempt, also while the host lives, and each system answers in its own way, 17.5. After a restart a pass leaves such a run alone until the answer is there, 17.7.)

### 11.4 The rules of security's design read (2026-12-27)

| Point | Rule | Where |
| ----- | ---- | ----- |
| Fence of a retry | never less than the attempt before | AC45 |
| After a restart | not started by hand, for every run; every check of "Chạy tiếp" again | AC44, AC48, AC63 |
| The old process | confirmed gone, or no retry | AC70 |
| Caps | kept, counted from stored rows | AC39, AC49 |
| The starter after "Chạy tiếp" | the original one | AC46 |
| A changed folder | checked again, told to the agent, never cleaned | AC72 |
| What a wait stores | five facts, no prompt, variable or account; the time left is capped | AC71 |
| Text of a node | filter at the read, no half key at a cut, no lock while it waits; one limit written down | AC14, AC66 |
| Conditions | none where a person or a check decides; a skipped stage is named on the approval | AC35, AC69 |
| Approval of a graph | the kind of the record is in the hash | AC65, AC67, AC68 |

`security-reviewer` read the design of V5-7 on 2026-12-30 (GO, with conditions that are written into section 17, the last four after the measurement M0) and still reads the code of each step named in section 6.

### 11.5 The three systems

Two things of V5-7 differ by system. Windows never can fence, so there AC45 is an everyday case: a retry of a run started by hand works until the host restarts, and after that, or for a run not started by hand, only with the allow switch on. The end of everything that descends from an attempt (AC70) is confirmed by the coalition on macOS, the job object of that run on Windows and a small process above the agent on Linux (17.5). The retry is offered system by system, macOS first; the others when their own proof is there. AC70 has a test on each. Rust tests run on the three in CI.

## 12. V5-1: the design (architect, 2026-12-29)

Read from `main` at `44a0bb39`; nothing was run. It covers AC1 to AC6, AC67 and AC68, and the contract of AC65, which V5-6 builds. No V5 code before V4 is done.

### 12.1 Two parts

| Part | What | Who needs it |
| ---- | ---- | ------------ |
| **A. The conversion** | the types, `graph_of`, `stages_of`, `validate_graph`; pure code, no store, no command | V5-2, V5-3, V5-5 |
| **B. The record** | store step 44, one name and id space with stage chains, `graph.list` under the cap `graphs` | V5-6 only: nothing writes a graph before it |

Part A comes first. Part B can be built any time between A and V5-6. **The EM decides when; the architect recommends right before V5-6.** V5a then raises no store floor, one step can hold the table and what V5-6 stores (AC31), and security reads the write together with its first caller. The price: AC3, AC6 and AC68 leave V5a and its QA round (V5-4) and are checked in V5b. The other option, B right after A, keeps every criterion of V5-1 in one ticket and costs one more one-way step. The criteria do not change either way.

EM, 2026-12-29: part B is built right before V5-6; AC3, AC6 and AC68 are checked in V5b's QA round.

### 12.2 The types (`host_proto/graph.rs`, new)

```rust
/// Most nodes and edges of a graph that is SAVED. The conversion of a stage chain has no limit of its own (12.4).
pub const GRAPH_NODES_MAX: usize = 200;
pub const GRAPH_EDGES_MAX: usize = 400;

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct Graph {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub description: String,
    pub stages: Vec<GraphStage>,
    /// The first one is the start.
    pub nodes: Vec<GraphNode>,
    pub edges: Vec<GraphEdge>,
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct GraphStage { pub id: String, pub name: String }

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct GraphEdge { pub from: String, pub to: String }

#[derive(Serialize, Deserialize, Debug, Clone, Copy, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum NodeKind { Agent, Fork, Join, Loop, Wait, Check, Approval, Push }

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(deny_unknown_fields)]
pub struct GraphNode {
    pub id: String,
    pub kind: NodeKind,
    /// The id of its stage.
    pub stage: String,
    /// `agent`: the Role of the step. `loop`: the Role of the fixer.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub role: Option<String>,
    /// `agent` only.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub task: Option<String>,
    /// `loop` only: the most rounds.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub max: Option<u32>,
    /// `approval`, and `push` when the stage has a text for it.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub label: Option<String>,
    /// `check` only: the names of a stage's checks, in their order.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub checks: Vec<String>,
    /// `wait` only: the steps a person does.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub steps: Vec<WorkflowStep>,
}
```

- **One flat struct, not an enum with a variant for each kind.** With serde an internally tagged enum lets a unit variant (`fork`, `join`) take any extra field, `command` too, in spite of `deny_unknown_fields`. In the flat struct an unknown field never parses, and a known field on the wrong kind is refused by the shape rule of 12.4.
- **AC5 read exactly.** The words a node may hold are a role, a task text, check names, the label of an approval and the number of rounds; the rest is `id`, `kind` and `stage`. The label, the rounds and the steps of a wait are in a stage today, so AC5's list has to name them (12.10).
- **No `condition` and no `retry`.** The record is JSON, so neither needs a column later. V5-6 and V5-7 each store something of their own in any case (the result of AC31, the row of AC71), so leaving the two fields out costs no step that is not needed anyway. Until then both are unknown fields and are refused. (Đổi 2026-12-30: the condition is a field of the stage, 16.1; `retry` becomes a field of an `agent` node with V5-7, 17.1.)
- `builtin` is not in a graph: a graph is always the owner's own.
- **The page's type has no task text.** The graph of a run that V5-3 answers with leaves out `task` and `steps[].task`, in the host: they would go past the filter of AC66, and the text of a node comes only from the read of one node. `type GraphNode = { id: string; kind: "agent" | "fork" | "join" | "loop" | "wait" | "check" | "approval" | "push"; stage: string; role?: string; max?: number; label?: string; checks?: string[]; steps?: { id: string; role: string }[] }`.

### 12.3 The conversion (`host/graph.rs`, new)

`pub fn graph_of(w: &Workflow) -> Graph`. It cannot fail and has no limit. `s` is a stage's id. The rows of one stage are applied from top to bottom; "last" is the last node made so far, and the first node made is the stage's entry.

| Option of the stage | Nodes | Edges |
| ------------------- | ----- | ----- |
| `auto`, `sequence`, steps a, b, c | `s:a`, `s:b`, `s:c` (`agent`) | a to b, b to c |
| `auto`, `parallel`, steps a, b (one step too) | `s:.fork`, `s:a`, `s:b`, `s:.join` | fork to each step, then each step to join |
| `auto` with `fixLoop` | `s:.fix` (`loop`, `role` = the fixer, `max`) | last to `s:.fix`; then `s:.fix` back to the entry |
| `manual` | `s:.wait` with the steps in it. `arrangement` and `fixLoop` give nothing: the engine reads neither in a manual stage | none |
| `checks` not empty | `s:.checks` with the names | last to `s:.checks` |
| `push` on | `s:.push`, `label` = the text of `gate` without the blanks around it, no key when it is blank | last to `s:.push` |
| `push` off, `gate` not blank | `s:.gate` (`approval`) with the label | last to `s:.gate` |
| not the last stage | none | last to the entry of the next stage |

- **A stage with no steps** gives no node, whatever its other options: the last node before it has its edge to the entry of the next stage that has one. `validate_workflow` refuses such a stage, but `graph_of` runs before it and on what a store holds, and a panic ends the host. So `graph_of` takes no entry by an index or an `unwrap`.
- **The order is the engine's today:** steps, fix loop, checks, then one gate. `gate` with `push` gives one node, the push approval. It is not an approval followed by a push approval, as AC1 and the proposal can be read (12.10).
- **The back edge** is the edge from a `loop` node to the entry of its own stage. The other edge out of it goes on. Not taken: a list of the nodes inside the loop, a second way to say what the stage already says.
- **Ids.** The node of a Lượt giao of a run is `<stage>:<step>` of its `RunLink`, the fixer `.fix` included. Two cases are not: `.checkfix` belongs to `s:.checks`, and a step of a manual stage to `s:.wait`. `plain_id` allows neither `:` nor `.`, so no two ids meet. They come from ids only, never from a position or a name, so two conversions agree, and a stage that is renamed or moved keeps its nodes. **They freeze when V5-3 puts them in events** (AC11, AC54). No path is made from them.
- **Order of the lists:** nodes and edges stand in the order the table makes them, stage by stage. The same workflow gives the same bytes.
- **Not drawn, and still the engine's:** the most parallel steps of a run, the check fixer and its share of the loop's rounds, and a gate a Grant asks after a step's result (`stage_ready`). V5-2 keeps the three (AC7). None is in the workflow's text as a node.
- **AC2:** the snapshot of a run stays `{workflow, roles[, agents]}`. The graph of a run is `graph_of` of that workflow, at its start, at a resume and for a run from before V5. No graph is stored for it.

### 12.4 What a graph must be (`host/graph.rs`)

`pub fn stages_of(g: &Graph) -> Result<Workflow, String>` is the way back: each `GraphStage` with its nodes gives a `Stage` (the agents or the steps of the wait, `Parallel` when it has a fork, the loop, the checks, the gate, the push). It refuses a stage that has no node and a stage id that is there twice, each with its sentence, and never panics on a graph that was not validated.

`pub fn validate_graph(g: &Graph, role_exists: &dyn Fn(&str) -> bool) -> Result<(), String>`, in this order, each with a sentence of its own in the style of `validate_workflow`:

1. at most `GRAPH_NODES_MAX` nodes and `GRAPH_EDGES_MAX` edges, at least one node; the sentence names the limit and the number there is;
2. a node id used once; an edge used once; both ends of an edge exist;
3. every node is reached from the first one. Rules 3 to 5 leave out the back edges: an edge from a `loop` node to an earlier node of its own stage. A last stage that ends in its fix loop has no other edge out, and is sound;
4. an end, a node with no edge out of it, is reached;
5. there is no cycle;
6. **the shape:** `graph_of(&stages_of(g)?) == *g`. It refuses a field on the wrong kind, a second gate, an id that is not the one of 12.3 and any graph that is not a stage chain;
7. `validate_workflow(&stages_of(g)?, role_exists)`: ids, names, tasks, rounds, check names, labels and the byte limit are the rules there are, not a second set.

- **Why refuse a sound graph of another shape:** nothing in V5 could run it, show it in "Danh sách" or answer it to an old client (section 5, AC62). The node editor after V5 takes rule 6 away, and needs no new record. The sentence: "this host takes a graph in the shape of stages only".
- **Not taken: storing the stages with a condition and a policy beside them, and no nodes.** It is smaller and says the same in V5. But AC4 and AC5 are rules about nodes and edges, and the node editor would need a second kind of record.
- **The limit is for a saved graph only.** A stage chain may have 30 stages of 20 steps, which gives up to 750 nodes and 1,349 edges. It converts and runs as before (AC7). So the canvas can be asked to draw more than 200 nodes; AC23 promises the keyboard up to 200.
- **One frame.** By rule 7 the stage form is at most 256 KiB, and 200 nodes and 400 edges add under 200 KiB of ids, so a graph fits the frame of 1 MiB.
- **What the way back loses:** `builtin`, the blanks around a gate's text, and the `arrangement` and `fixLoop` of a manual stage. The engine uses none of them. V5-6 says so when it moves a chain that has one.

### 12.5 The store: step 44 (part B)

**Part B is built as 16.3 to 16.5 say (Đổi 2026-12-30);** the table in 16.5 names what differs from here to 12.9.

```sql
CREATE TABLE wf_graphs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE,
  json TEXT NOT NULL,
  updated_at TEXT NOT NULL);
INSERT INTO store_floor VALUES (44, 44);
```

- **44 is the next free number today.** Another step that ships first takes it, and this one moves up.
- **An older host** (43 steps or fewer) refuses to open the store, with the sentence there is, and leaves it as it was (AC6). The floor rises on the step, not on the first graph: a store with no graph is refused too. The rule above `MIGRATIONS` asks for it, since the refusals of 12.6 read the table, and an older host would give a graph's name to a chain, delete a Role a graph uses and take the Framework again. It is one-way: back up `~/.iketerm-dev` first, and the release note says it, as for step 43.
- **Two tables.** Every reader of stage chains (`workflow.list`, `.get`, `.export`, the phone, the local API, uses, rules, a start) stays as it is, so none can hand a graph to a client that cannot read it. The cost is that every writer looks at both. The other option, one table with a column for the kind, lets the database hold id and name, and makes each of those readers filter: one that forgets sends a graph to an old Desktop, or fails the whole list, since `wf_workflows()` parses every row. A forgotten writer is stopped by the store (12.6), a forgotten reader by nothing.
- **`host/store/graphs.rs` (new):** `graphs(&self) -> Result<Vec<Graph>, String>` in the order they came, one row that cannot be read fails it, as for chains; `graph_add(&self, g: &Graph) -> Result<(), String>`, an insert and never a replace.

### 12.6 One thing under one id and name (AC68)

- **`Tasks::workflows_held(&self) -> Result<Vec<Workflow>, ErrorBody>`** in `tasks/workflows.rs`: the chains, then the graphs by `stages_of`. It takes the place of `store.wf_workflows()` in `role_delete_by`, `workflow_write`, `workflow_import`, `extension_install`, `extension_remove` and `framework_import`. The rules there then hold for both kinds with no second copy: a Role in use stays, a name is taken (compared by `name_key`), one limit of 200, and a graph is a workflow of the owner's own. `workflow_list` and `reaction_run` keep the chains only.
- **An id a graph has** is refused by `workflow_write` before anything else is compared: `exists`, "Trên host, quy trình này là một sơ đồ. ikeTerm này không ghi đè được." / "On the host this workflow is a graph. This ikeTerm cannot write over it." An old Desktop shows the host's words after "Lưu lên host".
- **`Tasks::graph_save(&self, g: &Graph) -> Result<Graph, ErrorBody>`**, under `library`: `not_owned(Some(&g.id), None)`, as every write of a workflow asks, `validate_graph` (`invalid_args`), an id a chain or a graph has (`exists`), a name that is taken (`exists`, the sentence there is), the limit (`invalid_args`). It adds and never replaces, so it takes no required check away and needs no audit row. No command calls it before V5-6; it is `pub`, as `workflow_save` is.
- **The store holds it too.** In the same transaction as each insert, `wf_apply_recorded`, `ext_apply` and `graph_add` ask the other table for the id and for the name by `name_key`, by one function: `fn apart(c: &Connection, other: &'static str, id: &str, name: &str) -> Result<(), String>`. A writer that forgets `workflows_held` fails whole and writes nothing. Not taken: SQL triggers, which compare names in ASCII case only and can never be edited once shipped.

### 12.7 The cap and the command

| Name | Value |
| ---- | ----- |
| Cap | `CAP_GRAPHS = "graphs"`, listed by every host that has part B, beside `CAP_WORKFLOW_PUT` |
| Command | `graph.list`, `Command::GraphList(Empty)` |
| Answer | `WorkflowListOk { workflows: Vec<WorkflowSummary> }`, each by `summary(&stages_of(g))`: no node, no task text |
| Level | `Need::Desktop`. `workflow.list` is `Need::Read`; there is no reader of this one that is not the Desktop, so it starts closed |
| Errors | `forbidden` by the gate; `internal` when the store or one row cannot be read |

- **A list and nothing else.** AC3 asks for a list. A `graph.save` on the wire now would have no caller, would be read by security for nothing, and would be thrown away: the write of V5-6 carries the Roles, the copy the owner was shown and the stage chain it replaces, as `workflow.put` does. V5-6 brings `graph.get`, `graph.put` and `graph.delete` under a second cap, `graph.put`, as `workflow.put` came beside `workflows`.
- No forward in `pty_host.rs`, no Tauri command, no page: nothing in the Desktop asks before V5-6.
- **An id of a graph anywhere else** is an id the host does not know: `workflow.get`, `workflow.export`, `workflow.delete`, `wfrun.start`, the approval of a rule and the save of a use answer as for a missing workflow. A rule that names one has no content, and no content equals no approval, so nothing starts.

### 12.8 What an approval covers (AC65, AC67)

| Record | The text that is hashed (SHA-256) |
| ------ | --------------------------------- |
| Stage chain, **unchanged** | `{"workflow": <Workflow>, "roles": [by id][, "agents": {…}]}` |
| Graph, built in V5-6 | `{"graph": <Graph>, "roles": [by id][, "agents": {…}]}` |

- One key names the kind of the record: one text has `workflow`, the other `graph`, so the texts differ and the two hashes are never the same, also for the same stages. `serde_json` writes the keys sorted, so the kind is not the first key and the table does not show their order. In `<Graph>` is every node and edge with every field, so a condition or a policy that comes, goes or changes voids the approval. The Roles are those of `stages_of(g)`.
- `content_of` is not touched in V5-1. In V5-6 the record becomes an argument of it and of `start_read`, which stays the one hasher.
- Moving a chain to a graph voids the rules approved for it: AC29's question says so before the save.
- **The proof of AC67 is recorded first.** The literal that is there (`BEFORE_V2_1`) covers one manual stage and no option. A second literal comes from `main` **before any V5 code**, over a workflow with every option: both arrangements, a manual stage, a fix loop, a gate, a push, checks, `builtin`, Vietnamese text and an emoji in a name. A third is recorded with it, over a workflow with a Role whose agent definition is in force, so the text with `agents` is held too.

### 12.9 Tasks

| Task | Owner | Size, tier | Files | Covers | After |
| ---- | ----- | ---------- | ----- | ------ | ----- |
| **G0** The two recorded hashes (12.8) | rust | S, mechanical | `host/tasks/agent_defs_tests.rs` | AC67, first half | now; test only, so it may land before V4 ends |
| **G1** Part A | rust | M, standard | `host_proto/graph.rs` (new), `host_proto/mod.rs`, `host/graph.rs` (new), `host/mod.rs`, `host/tasks/engine_tests.rs` (one test) | AC1, AC2, AC4, AC5 | G0, V4-7 |
| **G2** Part B | rust | M, **critical** | `host/store.rs` (step 44, `mod graphs`, two calls of `apart`), `host/store/graphs.rs` (new), `host/tasks/workflows.rs`, `host/tasks.rs` (`mod graphs_tests`), `host/tasks/graphs_tests.rs` (new), `host/tasks/workflow_uses_tests.rs` (one test), `host_proto/msg.rs`, `host/roles.rs`, `host/server.rs`, `host/tests.rs` | AC3, AC6, AC67, AC68 | G1; before V5-6 (12.1) |
| **SR** | security | | read only: the list of 12.11 | | G1, G2 |
| **CR** | code review | | read only | all | G1, G2 |
| **E** | EM | S | `HANDOFF.md`, `docs/frd/`, the wording of 12.10 with the analyst | | G2 |

Paths are under `src-tauri/src/`. No file is in two tasks. There is no frontend and no `e2e/` task.

- **G1 in two commits:** (1) the types and `graph_of` with the table of AC1; (2) `stages_of` and `validate_graph` with the tables of AC4 and AC5.
- **G2 in three commits:** (1) step 44, `store/graphs.rs` and `apart`; (2) `workflows_held`, `graph_save` and the refusals; (3) the cap and `graph.list`. A host is not released between (1) and (2).
- **Beside other work:** G0 with anything. G1 with any frontend, docs or QA task, and with the draft of the canvas (V5-5) in `docs/ui-sandbox/`, since the types above are final; among Rust work only in a worktree of its own. G2 with nothing that touches the store, `server.rs`, `msg.rs` or `workflows.rs`.
- A test on a store with fewer than 44 steps cannot write a workflow through `wf_apply`: `apart` finds no table. No test in `store.rs` or `stop_cli/tests.rs` does so today; the new one of AC67 writes the workflow and the Roles by SQL, as the test of step 33 does.
- The names of the workflow uses may stand only in the files that `USE_FILES` lists (`host/tasks/agent_defs_tests.rs`), so the test of a use that names a graph is in `workflow_uses_tests.rs`.

| Criterion | Test (one or more, named as a sentence) | File |
| --------- | --------------------------------------- | ---- |
| AC1 | a table: each arrangement and `manual`, with and without each of fix loop, checks, gate, push and gate with push, against the nodes and edges written out by hand; two stages joined; two conversions give the same bytes; a renamed and a moved stage keep their node ids; a stage with no steps, first, in the middle, last and alone, with every option on, gives no node and no panic | `host/graph.rs` |
| AC2 | a run is started, the workflow is changed, then deleted: `graph_of` of the run's snapshot is the one made at the start, while it runs and after it ended | `host/tasks/engine_tests.rs` |
| AC3 | a host on a store with one chain and one graph: `workflow.list` gives the bytes it gave without the graph and reads with the old types, `.get` and `.export` of the graph's id answer `not_found`, `graph.list` has the graph only; the exact list of caps has one more | `host/tests.rs` |
| AC3 (level) | `graph.list` is in the tables of the Desktop's commands: a hook, a token and an unproven Desktop are refused | `host/roles.rs`, `host/tests.rs` |
| AC4 | a table, a row for each refusal of 12.4 with its sentence; `stages_of` alone refuses a stage with no node and a stage id used twice; 200 nodes pass and 201 do not; 400 edges are not refused for their number and 401 are; a chain of 600 steps still converts; **for every row of AC1's table `validate_graph(&graph_of(w))` passes** (a last stage that ends in its fix loop too) **and `stages_of` gives `w` back**, but for what 12.4 lists | `host/graph.rs` |
| AC5 | `command`, `url`, `condition` and an unknown kind do not parse, on every kind of node; a known field on the wrong kind is refused | `host/graph.rs` |
| AC6 | step 44 on a store of 43 steps keeps what is there; a host of 43 steps then refuses it and leaves it as it was | `host/store/graphs.rs` |
| AC67 | the two literals of G0 | `host/tasks/agent_defs_tests.rs` |
| AC67 | on a store of 43 steps a monitor rule and a column rule are approved; opened with step 44, both read approved with the same stored hash and may start | `host/tasks/graphs_tests.rs` |
| AC68 | one for each: an id and a name (another case, an emoji's joiner) refused both ways by save, put, import and extension; the 200th; the Framework; a Role a graph uses; an id an extension owns is refused to `graph_save`; `apart` refuses a write that skipped `workflows_held`; a rule, a start and a use that name a graph are refused | `host/tasks/graphs_tests.rs`; the use in `host/tasks/workflow_uses_tests.rs` |

AC65 has its test in V5-6, in `host/tasks/agent_defs_tests.rs`.

Checks: `cargo test --manifest-path src-tauri/Cargo.toml --lib <graph|agent_defs|engine|store|workflow|roles|host::tests>` for the task's modules; clippy with `--all-targets`; clippy for `iketerm-host`. CI runs the three systems; nothing here differs by system.

### 12.10 Wording the analyst should settle

Settled 2026-12-29: AC1, AC4 (with section 5 and AC23), AC5, AC29 and section 2 are corrected, each marked "Đổi 2026-12-29".

### 12.11 What security reads, and the risks

**`security-reviewer` read this design on 2026-12-29: GO.** Its points are in 12.2 to 12.4, 12.6, 12.8, 12.9 and AC5. Its conditions for later steps:

- **V5-3:** the graph of a run leaves the host without `task` and `steps[].task` (12.2).
- **V5-6, extensions:** a stage chain that came with an extension is never moved to a graph, since `ext_apply` deletes stage chains only.
- **V5-6, `graph.delete`:** it removes a row this host cannot read too, with an audit row, as `workflow.delete` does. One such row fails `workflows_held`, and with it `extension_remove`.

It must still look at the code:

1. **G1:** the save refuses `command`, `url` and any unknown field on every kind, and a known field on the wrong kind (12.2, rule 6).
2. **G2:** no way for a graph to take the id or the name of a stage chain a rule was approved for, or the reverse, also by an import or an extension; the floor; the level of `graph.list`; a rule that names a graph starts nothing.
3. **12.8:** the hash of a chain is byte for byte the same, and the text of a graph, before V5-6 builds it.

| Risk | Control |
| ---- | ------- |
| The conversion says another order than the engine runs | the table is read from `finish_stage`; V5-2 runs the engine's own tests on it (AC7, AC8) |
| Node ids change after they are in events | they come from ids only; frozen by V5-3 |
| A writer added later forgets graphs | `apart` in the store fails it whole |
| Step 44 is one-way | part B right before V5-6, if the EM agrees (12.1); a backup and a release note |
| `graph_save` has no caller until V5-6 | the same; its tests hold it meanwhile |

**Out of scope of V5-1:** the engine (V5-2); node ids in events (V5-3); a condition, a policy, writing, reading, deleting and starting a graph, moving a chain to a graph, the audit row of a check that goes away with a graph, the hash of 12.8, and the places that must then find a graph by its id: `start_read` and its callers, the uses (`host/store/workflow_uses.rs`), the column rules, and the Desktop's one offer of its Framework to a host whose `workflow.list` is empty (all V5-6).

### 12.12 For the PM

Nothing blocks V5-1. The one question, which belongs to V5-6 and AC23, is answered.

**P1. (Answered by the PM, 2026-12-29: (a), no.) Quy trình rất lớn (hơn 200 nút, tức trên khoảng 8 giai đoạn mà giai đoạn nào cũng đầy 20 bước) có thêm được điều kiện và thử lại không?**

- (a) Không. Quy trình đó vẫn lưu và chạy như hôm nay; lúc thêm điều kiện hoặc thử lại, trình sửa nói giới hạn là 200 nút. **Khuyến nghị:** giữ giới hạn đã chọn, và sơ đồ chỉ phải mượt tới 200 nút.
- (b) Có. Nâng giới hạn lên 750 nút và 1.349 cạnh cho bằng quy trình lớn nhất hôm nay; sơ đồ phải đo và chạy được ở cỡ đó, thêm việc ở V5-5.

## 13. V5-2: the design (architect, 2026-12-29)

Read from `main` at `7685aa05`; nothing was run. Line numbers are of that commit. It covers AC7 to AC10. Paths are under `src-tauri/src/`; `engine.rs` is `host/tasks/engine.rs`.

**In short:** V5-2 is smaller than section 6 says. It is one recording and two small changes, each of which lands alone and is taken back alone. There is no second engine, no store step and no new row.

### 13.1 What decides today what runs next

| Decision | Where | After V5-2 |
| -------- | ----- | ---------- |
| Which stage is in hand: the first row that is not `succeeded` | `engine_pass`, `engine.rs:921-935` | stays: the rows of the run |
| Which steps may start: in a sequence all before are done, in parallel a place is free | `stage_pass`, `:986-998` and `:1026-1029` | **the graph** (part B); the most at once stays the engine's |
| A person does the stage (`manual`) | `:961`, `manual_pass` `:1077` | stays: the kind of the stage, which `graph_of` reads too |
| Findings go to the fixer, then the steps run again, or `defects_left` | `after_steps` `:1089`, `fix_pass` `:1109`, `wfstage_next_round` `host/store.rs:1909` | stays: rounds and answers |
| After the steps: the checks, then the push gate or the approval, never both | `finish_stage` `:1163-1208` | **the list the graph is drawn from** (part C) |
| What a check does that did not pass, and the share of rounds | `stage_checks_pass`, `engine/stage_checks.rs:113-165` | stays |
| The stage before lets this one in (`after_result` of a Grant) | `enter_stage` `:1050`, `stage_ready` `:1318` | stays: a Grant is not in the workflow |
| What is skipped when a stage fails | `stage_pass` `:1032-1041`, `fail_run` `:1271` | stays |
| Where "Chạy tiếp" begins, and what runs again | `wfrun_resume` `:564`, `:636-645`; `host/store.rs:2070` | stays |
| What a restart and a cancel end | `lose_run` `:1286`, `wfrun_end` `:697` | stays |

**Why the order of the stages stays with the rows.** The rows are made at the start from the list `workflow.stages` (`:365-369`), and `graph_of` walks the same list. The list on the page, an older host, a restart, a cancel and "Chạy tiếp" all read the rows. An engine that took the order from the edges would add a second truth beside the rows and could delete none. A test holds that the two are the same (13.6).

**The state of a node is not stored.** A step has a row. A loop, a check, an approval and a push have none: their state is what the handlers work out, and working it out writes (`gate_ensure_stage` makes the gate, `finish_stage` writes the trace). So there is no pure "state of every node" the engine could ask for, and the graph is asked only for what it can say without a side effect.

### 13.2 The way taken

| Option | What it means | |
| ------ | ------------- | - |
| A. A node engine, with a row for each node | a store step, two records of one run, every reader changed or fed twice, a one-way upgrade | not taken |
| **B. The engine asks the graph's code for the two orders inside a stage** | the arrangement and the order at the end of a stage each stand in one place, `host/graph.rs` | **taken** |
| C. No change; a test compares the drawing with the engine | nothing can break; two places say the order, for good | the way back, if B is taken back |

B keeps D7 and D-V05-4: a stage chain is run by what its graph says, and the shape on the canvas cannot say another order than the one that ran. It does not make the engine ready for a graph of any shape. Nothing in V5 asks for that: a graph that is not a stage chain is refused (12.4), a condition may not stand where a stage has an approval, a push, a wait or checks (AC35), and a retry belongs to a step. The node editor, after V5, is the first to need more.

**Part A. The recording.** Tests only (13.5). It lands before any line of the engine changes.

**Part B. Steps by the edges.** One pure function in `host/graph.rs`:

```rust
/// The nodes that may go on: not done themselves, and every edge into them comes from a node that is done. In the order of `g.nodes`.
/// A node counts as done only when `done` says so AND every node with an edge into it counts as done.
/// The back edge of a fix loop is left out, by the rule of `validate_graph`. No error, no panic, on any graph.
pub fn ready<'a>(g: &'a Graph, done: &dyn Fn(&GraphNode) -> bool) -> Vec<&'a GraphNode>
```

- One walk over `g.nodes` in its order. An edge that comes from a later node, and is not a loop's back edge, leaves its node not ready: a graph in a wrong order waits, it does not run.
- `stage_pass` makes `graph_of(&ctx.workflow)` when a step is still `pending`, and gives as `done`: every node of a stage whose row is `succeeded`; in the stage in hand, an `agent` whose step is `succeeded`, a `fork` and a `join`; nothing else.
- The loop over the steps keeps its order. A pending step starts when its node is ready **and** `going < ctx.max_parallel`. In a sequence only one node is ever ready and none is going, and `max_parallel` is at least 1, so the second test changes nothing there.
- **Deleted from `engine.rs`:** `let parallel`, the two-armed `may`, the `continue` or `break` after it and the `if !parallel { break }` at the end of the loop. The engine reads `Arrangement` no more.
- The graph is made in the pass and not kept in `RunCtx`, so there is no copy to go stale. It copies the task texts (a workflow is at most 256 KiB); the pass copies the whole `RunCtx` already. Not measured.

**Part C. The end of a stage by the list the graph is drawn from.** `graph_of` has the rule for what follows the steps; it moves into a function of its own that both use:

```rust
/// What follows the steps of a stage, in order: its fix loop (not in a manual stage), its checks, then a push approval or an approval.
/// Of the stage alone: a stage with no steps has these too, though `graph_of` draws no node for it.
pub fn tail(s: &Stage) -> Vec<GraphNode>
```

- `finish_stage` keeps its name, arguments and place, merges the trace as today, then walks `tail(def)` with a `match` on the kind: `Check` is `stage_checks_pass`, `Push` and `Approval` are the two blocks there are. `Loop` does nothing here: `after_steps` settled the rounds, and must do so **before** the trace is merged, because the trace of a round with blocking findings is not merged today. `Agent`, `Fork`, `Join` and `Wait` are never in the list and fail the stage. **There is no `_` arm**, so a new kind does not compile until someone decides what it does.
- `Succeeded` is written only after the walk is through, or by the `Push` arm, which is the last there can be.
- **Deleted from `engine.rs`:** the tests `!def.checks.is_empty()`, `def.push` and `!def.gate.trim().is_empty()`, which said the order and "one gate" a second time. The label comes from the node.
- **Left as it is:** `after_steps` reads `def.fix_loop` for the fixer and the rounds, and `stage_checks.rs` for its budget. That is data, not order.

**A stage with no steps** (no save lets one in; only a damaged store has one) runs its checks and its gate today, because "every step succeeded" is true of none. Part C keeps that: `tail` is made from the stage and not from the drawn nodes. Taking the drawn nodes would pass over its gate. `push_done_tests` in `engine.rs:1526` calls `finish_stage` with such a stage, so it holds this.

### 13.3 If less is wanted

A alone is worth having: V5-3 and V5-6 change the same file and need it. B and C do not need each other, and C is the one that touches the approval, the push and the required checks. If security or the EM wants C left out, the recording of 13.5 (run 1) still holds that the drawn order is the order that ran.

### 13.4 Runs in progress, and the store

- **What the store holds** of a run: its snapshot `{workflow, roles[, agents]}`, a row for each stage (state, note, round, checks) and step, its Tasks with their round, its gates. V5-2 changes none of it, neither a value nor a meaning. **No store step, no floor, nothing one-way.**
- **An update while a run goes.** How the steps run is in memory only (`RunCtx`), so the new host fails the run as today (AC10), and "Chạy tiếp" goes on from the snapshot (AC9).
- **A run that failed or was cancelled before** has everything the new code reads: the graph is made from the snapshot's workflow.
- **An older host on the same store** opens it and goes on with every run, also one V5-2 started. So the release can be taken back.

### 13.5 What holds each behaviour today, and what is recorded first

Tests without a file are in `host/tasks/engine_tests.rs`, by line. All stay unchanged (AC7).

| Behaviour | Tests on `main` | Recorded before the change |
| --------- | --------------- | -------------------------- |
| Order, parallel | 121, 176, 209, 265, 404; `places_tests.rs` 327, 402, 1482, 1513 | run 1 |
| Resume | 1429, 1465, 1514, 1532, 1943; with checks 3119, 3348, 3602, 3834, 3861; snapshot bytes 2557; `places_tests.rs` 665, 1593 | run 2, then resumed (AC9) |
| Restart | 325, 2009; with checks 3643, 3664 | run 3. **No test I found restarts a host while a stage gate waits, which AC10 asks for:** this one does |
| Cancel | 303, 228, 756, 2372, 3196, 3269, 3404 | run 4, at a waiting gate, then resumed |
| Fix loop | 687, 740, 772, 791, 2201, 2812, 2829 | run 1 (two rounds); run 5 ends `defects_left` |
| Approvals | 802, 890, 1492, 3834; `after_result` 440 | run 1 approved; run 2 rejected in a later stage |
| Push gates | `push_tests.rs` 96, 202, 220, 342, 590, 797, 884, 934, 978 | run 6 |
| Checks that wait | 3059, 3076, 3094, 3144, 3158, 3390, 3436, 3548, 3577 | run 7: a check fails, its fixer runs, the check passes, then the gate |
| Stop and re-arm | 1729, 1852, 1914, 3436, 3622; `places_tests.rs` 571 | none: the tests hold it, and V5-2 does not touch the path |

The runs:

1. In one workflow: a sequence; a parallel stage; a fix loop with two rounds that ends in a gate, approved; a manual stage, closed with words.
2. A step fails in the second stage: the rest is skipped. "Chạy tiếp", then the gate of a later stage is rejected.
3. A host stops with a run waiting at a stage gate, and the next one starts.
4. A cancel at a stage gate; "Chạy tiếp" asks the gate again.
5. Findings left after the last round.
6. A stage with `push` and nothing to push (three systems), and one whose push gate is rejected (unix, as the tests there). An approved push stays with `push_tests.rs:96`.
7. A stage with a fix loop, checks and a gate.
8. A stage with no steps and a gate, written to the store as it is: it waits at its gate.

**For each run, one JSON:** `wfrun.get` at each point where the run waits and at its end, `wfrun.list`, the pushes and the event lines `wfrun.*` and `gate.*` in their order, `gate.list`, and the kinds of the audit rows in their order.

- **Where:** `host/tasks/engine_tests/record_tests.rs`, a child of `engine_tests` (one line `mod record_tests;` there), since `masked`, `rig`, `checked` and the adapters are private to it. The name ends in `_tests.rs`, or the scans of `switch.rs` and `audit.rs` read it as production code. The JSON is a file beside it, read with `include_str!` and compared as values, so line ends on Windows do not matter.
- **What is masked:** what `masked` masks, and the ids of check rows, which it does not know. Of an event line only `type` and `data` are taken. Of a push gate `push` is left out: its content belongs to `git/review.rs`, where other work goes on.
- **One order every time:** in the parallel stage the adapter holds both steps; the test lets the second end only after it read the first as succeeded. A delay is not enough. `gate.decided` is announced before the pass it asks for (`host/tasks.rs:705-709`), so it stands in one list with the lines of the run; for run 6, where a push thread writes too, `gate.*` is a list of its own. `wfrun.updated` is left out: how often it comes depends on the clock. The recording is run 50 times on one machine and once by CI on the three systems **before** part B starts; a recording that differs between two runs of the same code proves nothing.
- It is never made again to make a change pass. V5-3 adds its key to it and nothing else.

### 13.6 Tasks

| Task | Owner | Size, tier | Files | Covers | After |
| ---- | ----- | ---------- | ----- | ------ | ----- |
| **R0** The recording | rust | M, standard | `host/tasks/engine_tests/record_tests.rs` and its JSON (new), `host/tasks/engine_tests.rs` (one line) | AC8, AC9, AC10 | now |
| **R1** Parts B and C, in two commits | rust | M, **critical** | `host/graph.rs`, `host/tasks/engine.rs` | AC7, AC8 | R0 on `main`, CI green on the three systems |
| **Q** The five scenarios of the real app | qa | S | `e2e-real/workflows.spec.ts`, run and not changed | AC7 | R1 |
| **SR** | security | | read only: 13.7 | | before each commit of R1 |
| **CR** | code review | | read only | all | R0, and each commit of R1 |
| **E** | EM | S | `HANDOFF.md`, `docs/frd/` | | R1 |

**R1 in two commits:** (1) part B; (2) part C, begun only when (1) is on `main` with CI green on the three systems. Each is taken back alone. There is no contract between two sides: no command, event, type of the wire or page changes. The module comment of `engine.rs` (lines 7 to 10) says after R1 what the graph decides.

- **Part B, tests in `host/graph.rs`:** `ready` over a table: a sequence with 0, 1 and all steps done; a parallel stage; a second stage before and after the first is done; in a sequence, a step that says done behind one that is not does not count; in a parallel stage, a step done beside one that is not does count; the back edge of a loop holds nothing; an edge from a later node waits. And: the ids of `graph_of(w).stages`, and the order in which its nodes reach the stages, are those of `w.stages`.
- **Part C, tests:** the table of AC1 passes unchanged (`graph_of` uses `tail`); `tail` of a stage with no steps has its checks and its gate.
- **V5-3 comes after R1:** it changes `announce_run` in the same file.
- **Beside other work:** nothing here touches `git/hardened.rs` or `git/review.rs`. R0 uses the test repo of `git/review.rs` (`Repo`) and does not change it.

| Criterion | Test |
| --------- | ---- |
| AC7 | the suites below, unchanged; Q |
| AC8 | runs 1, 5, 6, 7 and 8 against the JSON |
| AC9 | runs 2 and 4, resumed; the snapshot's bytes are held by the literal of `engine_tests.rs:2557`. There is no older store to build: V5-2 has no store step |
| AC10 | run 3 |

**Checks:** `scripts/rust-test.sh --lib <name>`. While working: `graph`, `engine`, `workflow`, `orchestrator`, and four that AC7 does not name and that drive or pin the engine: `push`, `places`, `column_rules`, `switch`. Before each commit of R1, once and in the background: `host::tasks`, `host::tests` and `pty_host`, because every test that starts a run goes through the changed lines (`agent_runs`, `items`, `audit`, `monitors`, `phone`, `transcripts` and others do). CI on the three systems is the last gate. Clippy with `--all-targets`, and for `iketerm-host`. `switch.rs:1077` counts the calls in `engine.rs` that start work and pins `lose_run` before `automatic_paused` in `engine_pass`: that test must pass with no number changed.

### 13.7 What security reads, and the risks

`security-reviewer` reads the two commits of R1, each before it lands:

1. **Part C, the one that matters most.** No way to `succeeded` past a required check, an approval or a push gate; the checks before the gate; a rejected approval fails the stage; a stage with no steps still waits at its gate; no `_` arm.
2. **Part B.** A step starts only when what is before it is done, and through `launch_step` as before, so the kill switch, the fence, the Grant, the definition and the run limit are asked for each start.
3. **Resume and restart.** The diff has no line in `wfrun_resume`, `lose_run`, `wfrun_end`, `launch_task`, `engine/stage_checks.rs` or `host/store.rs`. If it has one, the design was left.

| Risk | Control |
| ---- | ------- |
| The recording differs by itself, and is then trusted less or made again | one order by construction, 50 runs, the three systems first (13.5) |
| It passes and something it does not look at changed | the tests of 13.5 stay unchanged; parts B and C land apart, so a fault names its part |
| Run 6 uses the test repo of `git/review.rs`, where other work goes on | nothing of the gate's content is in the recording; if that work changes `Repo`, only the set-up of run 6 follows, never the JSON |
| The trace of a round with findings slips into the run | the loop is settled before the merge (13.2); run 1 has such a round with a trace value of its own |
| A run waits for ever, because the rows and the graph have another order | both come from one list; the test of part B |
| `tail` drops a gate for a kind of stage | the table of AC1, both modes with every option; run 8 |

**For V5-6 to settle, since a stage passed over by a condition is `skipped` and not `succeeded`:** the first stage in hand (`engine.rs:921`), where "Chạy tiếp" begins (`:564`), the stage before for `{{prev}}` and `after_result` (`:984`, `:1051`), and the count of `progress`. V5-2 leaves the four by the rows on purpose.

**Out of scope:** node ids in events and the read of a node (V5-3); a graph of another shape; any change to the store, a command or the page.

### 13.8 For the PM

No question. V5-2 comes out smaller than the plan's "L", and the owner sees nothing new in it.

AC7 and AC9 were brought in line with this section (2026-12-29); 13.6 lists more suites than AC7 names, and all of them count.

## 14. V5-3: the design (architect, 2026-12-29)

Read from `main` at `badc5932`; nothing was run. It covers AC11 to AC16, AC27, AC28, AC59, AC60 and AC66, and the contract the page of V5-5 is built from. Rust paths are under `src-tauri/src/`.

**In short:** two new reads and one new key. The reads touch neither `engine.rs` nor `host/graph.rs`, so they land before R1 (their tests need R0's file, 14.8), and the page needs nothing else. The key comes after R1, and the page does not wait for it. No store step, no table, nothing one-way.

### 14.1 Two parts

| Part | What | When |
| ---- | ---- | ---- |
| **N1. The reads** | `wfrun.nodes`, `wfrun.node_text`, the cap, the forwards | before R1: the pure part now, the rest after R0 |
| **N2. The key** | the node id in the event lines and pushes (AC11) | after both commits of R1 |

What the page reads, and from where:

| Shown | Read |
| ----- | ---- |
| Shape, states, attempts, times, cost, the two times of a gate | `wfrun.nodes`, new |
| Input, output, failure and note of one node | `wfrun.node_text`, new |
| "Lịch sử" | `events.page`, as it is |
| A check node | `stages[].checks` of `wfrun.get` for the names and words, `check.get` for the rest, as `StageChecks.tsx` does |
| "Duyệt", "Từ chối", "Đã xong" and the dialog of a push | `gate.list` and the commands there are (AC24) |

Options weighed for the shape:

- **A read of its own (taken).** It is asked for only while "Sơ đồ" is open.
- **More fields in `wfrun.get`.** One command less, but every answer that carries a run grows, also for a page that shows the list.
- **The page works the states out from `wfrun.get`.** No command, but the page would then need the shape too, which AC27 leaves to the host.

### 14.2 The wire

| | `wfrun.nodes` | `wfrun.node_text` |
| - | - | - |
| Cap | `CAP_WFRUN_NODES = "wfrun.nodes"`, one for both. It promises the two reads, **not** the key of 14.4 | the same |
| Command | `Command::WfRunNodes(IdRef)` | `Command::WfRunNodeText(RunNodeGet)` |
| Arguments | `{ "id": run }` | `{ "id": run, "node": node, "whole"?: true }` |
| Answer | `RunNodesOk` | `RunNodeTextOk` |
| Level | `Need::Desktop` | `Need::Desktop` |
| Served | `item_off`: off the connection's thread | the same |
| Errors of the host | `forbidden`; `not_found` "no run {id}"; `internal` (the store; or the run's snapshot does not parse: "Không đọc được quy trình mà lần chạy này đã giữ." / "The workflow this run kept cannot be read.") | the same, and `not_found` "no node {node} in run {id}" |
| Tauri command | `host_wfrun_nodes(host_id?, id)` | `host_wfrun_node_text(host_id?, id, node, whole?)` |
| Errors of the Desktop | `HostError { code, message }`: `no_host`, and `host_too_old` with no frame sent and the sentence of AC25 | the same |
| Waits at most | 20 s, as any call | 90 s, `call_within`, as `check_run` |

The English of AC25's sentence: "This host cannot draw a run yet. Stop its terminals, then open ikeTerm again to use the new host."

There is **no flag in `host_status`**: "Sơ đồ" asks, and `host_too_old` says the rest, for this machine and for a remote host alike.

The types (`host_proto/run_nodes.rs`, new, camelCase, `None` and empty lists left out):

```rust
pub struct RunNodesOk {
    pub run: String,
    /// The names of the Roles its nodes name, as the run's snapshot has them.
    pub roles: BTreeMap<String, String>,
    pub nodes: Vec<RunNode>,       // in the order of `graph_of`
    pub edges: Vec<GraphEdge>,
    /// Older attempts were left out to fit one frame.
    pub cut: bool,                 // left out when false
}
pub struct RunNode {
    pub id: String, pub kind: NodeKind, pub stage: String,
    pub role: Option<String>, pub label: Option<String>, pub max: Option<u32>,
    pub checks: Vec<String>, pub steps: Vec<RunNodeStep>,
    pub state: String, pub why: Option<String>,
    /// `loop` only: the round the stage is in, from 0, as in `wfrun.get`.
    pub round: Option<u32>,
    /// All its lần chạy, every round, also those `tries` leaves out.
    pub attempts: u32,
    pub tries: Vec<NodeTry>,       // by round, then by attempt
    pub gate: Option<NodeGate>,    // `approval` and `push`
}
pub struct RunNodeStep { pub id: String, pub role: String }          // `wait` only, no task text
pub struct NodeTry {
    pub execution: String, pub round: u32, pub attempt: u32,
    pub outcome: String, pub started_at: String, pub ended_at: Option<String>, pub ms: Option<u64>,
    pub cost_usd: Option<f64>, pub turns: Option<u32>,
}
pub struct NodeGate { pub id: String, pub asked_at: String, pub decided_at: Option<String>, pub by: Option<String> }

pub struct RunNodeGet {
    pub id: String, pub node: String,
    /// "Xem toàn bộ": `input` is the whole prompt, and no other text is answered. Left out when false.
    pub whole: bool,
}
pub struct RunNodeTextOk {
    pub state: String,             // `ok` or `secrets_unread`
    /// The lần chạy the texts are of: the newest of the node.
    pub execution: Option<String>, pub round: Option<u32>, pub attempt: Option<u32>,
    pub input: Option<NodeText>, pub output: Option<NodeText>, pub failure: Option<NodeText>, pub note: Option<NodeText>,
}
pub struct NodeText { pub text: String, pub left: Option<u64>, pub tail: Option<String> }
```

The page's mirror, in `src/lib/runGraph.ts`:

```ts
export type NodeKind = "agent" | "fork" | "join" | "loop" | "wait" | "check" | "approval" | "push";
export type NodeState = "pending" | "running" | "waiting" | "succeeded" | "failed" | "skipped" | "cancelled" | "defects_left" | "retry";
export type NodeWhy = "before" | "rejected" | "gate_before" | "restarted" | "result_gate" | "not_pushed" | "nothing_to_push" | "push_failed";
export type TryOutcome = "running" | "succeeded" | "failed" | "cancelled" | "limit_reached" | "lost";
export type NodeTry = { execution: string; round: number; attempt: number; outcome: TryOutcome; startedAt: string; endedAt?: string; ms?: number; costUsd?: number; turns?: number };
export type RunNode = {
  id: string; kind: NodeKind; stage: string; role?: string; label?: string; max?: number;
  checks?: string[]; steps?: { id: string; role: string }[];
  state: NodeState; why?: NodeWhy; round?: number; attempts: number; tries?: NodeTry[];
  gate?: { id: string; askedAt: string; decidedAt?: string; by?: string };
};
export type RunNodes = { run: string; roles: Record<string, string>; nodes: RunNode[]; edges: { from: string; to: string }[]; cut?: true };
export type NodeText = { text: string; left?: number; tail?: string };
export type RunNodeText = { state: "ok" | "secrets_unread"; execution?: string; round?: number; attempt?: number; input?: NodeText; output?: NodeText; failure?: NodeText; note?: NodeText };
```

**The words of `state`, all of them.** The page takes these names as they are:

| On the wire | Shown | Kinds that can have it | Sent from |
| ----------- | ----- | ---------------------- | --------- |
| `pending` | Chưa tới | all | V5-3 |
| `running` | Đang chạy | `agent`, `loop`, `check`, `approval`, `push` | V5-3 |
| `waiting` | Chờ bạn | `wait`, `approval`, `push` | V5-3 |
| `succeeded` | Xong | all | V5-3 |
| `failed` | Hỏng | all but `fork` and `join` | V5-3 |
| `skipped` | Đã bỏ qua | all | V5-3 |
| `cancelled` | Đã hủy | all | V5-3 |
| `defects_left` | Còn lỗi chặn | `loop` | V5-3 |
| `retry` | Chờ thử lại | `agent` (Đổi 2026-12-30: a fixer has no policy, 17.1) | V5-7; no host sends it before |

"Mất liên lạc" is no state: it is the `outcome` `lost` of an attempt.

- **`state`, `why` and `outcome` are text on the wire,** as the words of a check are: V5-6 and V5-7 add words, and a strict enum would make an older Desktop lose the whole canvas over one. The page shows a word it does not know as it came, in the plain badge.
- **The names an owner wrote** (Roles, labels, checks) are not filtered: `wfrun.get`, `workflow.get` and `gate.list` give them to the same Desktop already. **Task texts are not in the answer** (12.11).
- **The `why` of a skipped node:** a step has the reason of its own note, so `restarted` when a restart skipped it. A `fork` or a `join` has no note and takes the reason of its stage; after a restart that is `before` too.
- **The panel of an `approval` or a `push`** shows the checks of its stage, with their state words, above its buttons (security's condition). They are `stages[].checks` of `wfrun.get`, which the page has already. Check: Playwright.
- **No part of a node's text is in `wfrun.nodes`,** nor is it known there that there is one. A failed node with no `why` has its reason in the panel.

Examples. `wfrun.nodes`:

```json
{"run":"wr-1","roles":{"dev":"Giao diện","fix":"Sửa lỗi"},
 "nodes":[
  {"id":"build:.fork","kind":"fork","stage":"build","state":"succeeded","attempts":0},
  {"id":"build:ui","kind":"agent","stage":"build","role":"dev","state":"failed","why":"restarted","attempts":2,"tries":[
    {"execution":"ex-1","round":0,"attempt":1,"outcome":"failed","startedAt":"2026-12-29T07:09:02.120Z","endedAt":"2026-12-29T07:11:13.120Z","ms":131000,"costUsd":0.18,"turns":7},
    {"execution":"ex-2","round":0,"attempt":2,"outcome":"lost","startedAt":"2026-12-29T07:20:00.000Z"}]},
  {"id":"build:.join","kind":"join","stage":"build","state":"skipped","why":"before","attempts":0},
  {"id":"build:.fix","kind":"loop","stage":"build","role":"fix","max":3,"round":0,"state":"skipped","why":"before","attempts":0},
  {"id":"build:.push","kind":"push","stage":"build","label":"Duyệt push","state":"skipped","why":"before","attempts":0}],
 "edges":[{"from":"build:.fork","to":"build:ui"},{"from":"build:ui","to":"build:.join"},{"from":"build:.join","to":"build:.fix"},{"from":"build:.fix","to":"build:.fork"},{"from":"build:.fix","to":"build:.push"}]}
```

`wfrun.node_text`: the panel opened, "Xem toàn bộ" pressed (`"whole":true`), and not readable:

```json
{"state":"ok","execution":"ex-2","round":0,"attempt":2,"input":{"text":"Thêm nút xuất CSV cho trang báo cáo."},"note":{"text":"the host restarted"}}
{"state":"ok","execution":"ex-2","round":0,"attempt":2,"input":{"text":"You write the page.\n\n--- host: the task of this step ---\nThêm nút xuất CSV cho trang báo cáo.\n--- host: end of the task ---\n\nReturn a short summary…"}}
{"state":"secrets_unread"}
```

An error, as every command gives one: `{"code":"not_found","message":"no node build:x in run wr-1"}`.

**Caps.**

| What | Cap | Over it |
| ---- | --- | ------- |
| The answer of `wfrun.nodes` | 900 KiB as JSON (a frame holds 1 MiB) | the newest attempt of every node stays; older ones are added newest first while they fit; `cut` is true and `attempts` still says how many there are |
| `input`, the task part or the whole | 128 KiB, `Filter::text`: as much as a stored prompt may have (`store::PROMPT_MAX`), so neither is cut in practice and the task always survives | only if the filter made it longer, or for a `wait` with many long tasks: the first and the last half, `left` says how many bytes are missing between |
| `output` | 64 KiB, `Filter::text`; the store keeps 16 KiB | the same |
| `failure`, `note` | 4 KiB each, `Filter::text`; no writer keeps more than 4,096 bytes today | the same |

The largest run a stage chain can make has 600 steps and thousands of Tasks of a fix loop (the case at `store.rs:5027`), so the first cap is reached by a run, not only in theory.

### 14.3 The read of the text

Text of a node, by kind. Of several Tasks (one for each round) it is the newest, of its lần chạy the last; the answer names it.

| Kind | input | output, failure | note |
| ---- | ----- | --------------- | ---- |
| `agent` | the task part of the Task's prompt; with `whole` all of it | `result`, `failure` of the Execution | of the step |
| `loop` | the same, of the newest fixer | the same, of the fixer | of the stage, when the loop is what failed |
| `wait` | the task texts of its steps, from the snapshot | none | of the step: what the owner wrote; of the stage when the owner failed it, as the step then holds a fixed sentence only |
| `check` | none, not even of its fixer (AC60) | none | of the stage, when the check is what failed |
| `approval`, `push` | none | none | of the stage, when it ended there: the refusal, or the address that was pushed |
| `fork`, `join` | none | none | none |

**The task part and "Xem toàn bộ" (PM, 2026-12-29).** One field, two reads: the panel opens with the task part, and the button asks again with `whole`. Two fields in one answer were weighed: one read less, but every panel would carry a long prompt that few open, and the two together could pass a frame. A place in the whole text was weighed too: the filter changes lengths, so the place would be wrong.

- **The part** is what stands between the host's marks: `steprun::task_part(prompt) -> &str`, beside `step_prompt`, which writes them. It runs from the first `TASK_MARK` to the last `TASK_END`, so an end mark inside a task cuts nothing off. A prompt without an instruction begins with the mark and has lost its leading line breaks (`trim_start`), so the mark is looked for without them. No marks: the whole prompt.
- **Both go through the same steps below:** the part is taken first, then the broken words, then the filter. No text leaves by a second path.
- **With `whole`** only `input` is answered, with `execution`, `round` and `attempt`. If they are not those on screen, a newer lần chạy began meanwhile and the page reads the panel again. On a kind other than `agent` and `loop`, `whole` changes nothing, and the page has no button there.

The order of the work, on a thread of its own (`item_off`):

1. Look the run and the node up; `not_found` here. A node with nothing to show is answered now, and no key store is asked.
2. `records_run()`, then `Run::filter(&registry.secrets())`. No lock of the host is held. No holder, or no values: `secrets_unread`, and **no** text field, not even a cleaned one.
3. **Read the texts from the store only now,** so none waits in memory for 45 s and a run deleted meanwhile answers `not_found` (AC61).
4. Take the broken words away, then `Filter::text`. Drop the `Run`, and the values with it.

**The broken word (AC66).** The filter cleans a whole text and then cuts, so its own cut leaves no half key. What was cut **before** it does, and the mark is not only at the end:

- `cut_text` ends a text with `… [cut]`, but `cut_result` puts that mark before a proposal block it kept, and a prompt holds earlier answers and findings, each with a mark of its own;
- a skill that is too long is cut with another mark, `[cut: N more characters not shown]`, on a line of its own.

So the rule is for **every** mark in the text, of both kinds. One pure function beside `cut_text` in `host/runtime/mod.rs` has it, with the two marks as constants; `steprun.rs` takes its mark from there.

1. **What a mark is.** `… [cut]`; and a line break, `[cut: `, digits, ` more characters not shown]`. The line break belongs to the second mark, so the word that goes is the last one of the line before it. The number is matched as digits, whatever it is.
2. **At each mark** the unbroken characters before it go, back to the white space before them.
3. **Look again.** A text that already holds marks can be cut once more (`prev_text` does so with the answers it quotes, `steprun.rs:147`), and that cut can fall inside an earlier mark. So after each removal: while what is left before the mark ends in `…`, with or without white space after it, that `…` goes too, with the unbroken characters before it.

A text an agent wrote with such a mark, or with `…` before one, loses a word or two, no more.

**Every cut on the way into a task leaves a mark (N0, 14.8).** The rule needs one, so the texts a monitor of the host puts into a task are cut with `cut_text`: a line of a command's output (`monitor_parse.rs:198`, 500), an event (4,000), its address (1,000) and the whole task (`TASK_MAX`), all in `tasks/monitors.rs:128-162`. The limits are bytes and count the mark. In `fenced` the cut stays before the removal of tags. A task made before N0 stays as it is stored: a word cut there has no mark, and only what the filter itself knows goes.

**What the filter knows:** the values saved on this machine today. One that was deleted or replaced since an old run is found only by its shape or by the name beside it.

Two other cuts were looked at and need no rule. `(the start left out)` stands only in the prompt of a check fixer, which this read never returns; if that changes, the first word after it must go too. The end of what `claude` wrote on stderr (`claude.rs:852`) is cut without a mark, but it only chooses a fixed sentence and is never kept.

`host_proto/run_nodes.rs` has a hand-written `Debug` for `NodeText` that prints sizes and no word, as the record's has.

### 14.4 The key on events and pushes (AC11)

**In the event line:** `data.node`, beside `stage` and `step`, which stay. **In the push:** `run.node`, an optional field of `WorkflowRun` that is filled in a push only.

Two places were weighed for the push: a field of `Event::TaskEvent`, which every constructor in four files would have to name, or one of `WorkflowRun`, which has one full literal in production (`store.rs:768`) and one in a test (`host_proto/tests.rs:703`), while the engine builds its push by a spread. Taken: `WorkflowRun`. **N1 adds the field, always `None`, with `default` and `skip_serializing_if`,** so the bytes of `wfrun.get`, `wfrun.list` and R0's recording stay the same; N2 fills it in `engine.rs`.

One pure function says the node, `node_at(kind, stage, step, manual) -> Option<String>` in `host/run_nodes.rs`:

| Line or push | `node` |
| ------------ | ------ |
| `wfrun.step` with a step | `<stage>:<step>`; in a manual stage `<stage>:.wait` |
| `wfrun.round` | `<stage>:.fix` |
| `wfrun.skills_missing` | of its step; `.fix`; `.checkfix` gives `<stage>:.checks` |
| `wfrun.checks_failed` (a line only) | `<stage>:.checks` |
| `wfrun.step` of a stage alone, `wfrun.resumed`, `.started`, `.updated`, the ends, `.deleted`, `.pruned` | no key: they concern a stage or the run |

- **An older page** ignores it: neither its types nor the Desktop's refuse an unknown field.
- **An older host** sends none. A page never needs the key: `data.node ?? nodeOf(line)`, the same rule in `src/lib/runGraph.ts`, which it needs in any case for the lines written before V5. Two languages hold one rule, so `runGraph.check.ts` reads the lines of R0's recording once N2 is in: for each line with a `node`, `nodeOf` of the same line without it gives the same id.
- **The reaction to extensions does not get it.** `announce_run` builds one `data` for the log line and then gives the same value to `reaction` (`engine.rs:1499-1521`). N2 puts `node` only into the copy that is logged and into the pushed `WorkflowRun`, never into `data` itself. A test holds it: what `reaction` is given has no `node`.
- **A connection that is no proven Desktop** reads no event line (`events.tail` and `events.page` are `Need::Desktop`), but does get pushes. The key tells it nothing new: the push of a step's Task carries its stage and step already.
- The recording of R0 gains `node` on its `wfrun.*` lines and pushes, and nothing else changes in it.

**When the page reads again.** `wfrun.gate` is no event and no push on `main`, only a reaction; what is pushed is `gate.created`, `.updated`, `.decided` and `.pushed`, with `gate.run`. A push gate is made off the pass, so it can come after the last `wfrun.*`. Therefore `useWorkflowRuns.ts` reads its `detail` again on a `gate.*` of the picked run too (one line), and "Sơ đồ" reads the nodes whenever `detail` came anew. It adds no listener. Bursts join in `reader`.

### 14.5 The state of a node without a row

`views(graph, facts) -> Vec<RunNode>` in `host/run_nodes.rs`: pure, no store, no clock, no error, no panic on any store. It writes nothing. The facts are what one read of the store gave, under one lock, so a state and its gate are of the same moment: the run with its stages, the gates, and every Task of the run with its Executions, **without** `prompt` and `result`.

The stage's own state is `S`, its round `R`.

**Steps, and what stands around them.**

| Kind | State |
| ---- | ----- |
| `agent` | its row |
| `fork` | `succeeded` once a step of the stage began (it has a Task, or runs, or ended well or badly) or `R > 0`; else as its steps: `skipped`, `cancelled` or `pending` |
| `join` | `succeeded` when every step did; else `cancelled` or `skipped` when a step ended otherwise; else `pending` |
| `wait` | `succeeded` when its steps are; `S` running: `waiting`; else `S` |

**The end of a stage** (`loop`, `check`, `approval`, `push`, in the order of the graph) follows one rule. A node is **passed** when `S` is `succeeded`, or when there is proof of it: a later one of them has a row of its own (a check asked, a gate), or

- `loop`: every step succeeded, `S` is running, and no fixer was made in round `R`;
- `check`: every name of the node has the state `passed`;
- `approval`: its gate is approved; `push`: the push is done, by the engine's own test (`push_done_now`): the commit is on origin, nothing is going and nothing failed. With a pull request that failed the engine waits for a retry, so the node is not passed.

The first one not passed is **where the stage stands**; those behind it are not reached.

| `S` | Where it stands | Behind it |
| --- | --------------- | --------- |
| pending | `pending` | `pending` |
| running, a step still to end | `R > 0`: the loop is `running`; else `pending` | `pending` |
| running, every step succeeded | `loop`, `check`: `running`. `approval`: `waiting` once its gate is pending. `push`: the same, and `waiting` with `push_failed` when the push went wrong. Without such a gate `running` | `pending` |
| failed, every step succeeded | `failed` | `skipped`, `before` |
| failed, a step did not succeed | nothing here: the step is what failed | all `skipped`, `before` |
| defects_left | the loop, `defects_left` | `skipped`, `before` |
| skipped, cancelled | the same word | the same word |

**The reason (`why`)** is a fixed word, never the stored sentence: `before` (an earlier step or stage), `rejected`, `gate_before`, `restarted`, `result_gate` (a step that succeeded and whose result still waits for the owner, by a Grant), `not_pushed`, `nothing_to_push`, `push_failed`. It comes from the fixed notes the engine writes, compared as a whole. `NOT_PUSHED` and `NOTHING_TO_PUSH` are public in `push.rs` and are used from there. The others are in `engine.rs`, which is R1's: the two of a rejected gate are private constants, the one of a restart is local to `lose_run`, and the two of an earlier step and an earlier stage stand where they are written. The new file has these a second time, and a test that drives the engine to each of them holds the two together. Any other note gives no `why`.

The cases of 13.5:

| Case | What the canvas says |
| ---- | -------------------- |
| Order, parallel | the rows; the fork is done when the first branch began, the join when the last one succeeded |
| A new round | the steps are `pending` again, the join with them; the loop is `running`; attempts of all rounds stay listed |
| Resume | the stages from the broken one on are `pending`, steps that succeeded stay `succeeded`, and so does the fork before them. A stage broken at its checks or its gate stands `pending` there. An approval the owner gave to a stage without checks stays `succeeded` |
| Restart | what ran is `failed`, `restarted`. A run that waited at a gate: **the gate** is `failed`, `restarted`, since the host rejected it itself (`by` is `host`), so the canvas has a place to open at |
| Cancel | what had not ended is `cancelled`, the gate that waited too |
| Fix loop | `running` while a fixer goes or waits for a place; `defects_left` when the rounds are used up |
| Approval | `waiting`; the owner's no is `failed`, `rejected` |
| Push | pushing is `running`; the owner's no is `succeeded`, `not_pushed`; nothing to push is `succeeded`, `nothing_to_push`, with no gate |
| Checks that wait | `running` from the moment the steps are done, also while its fixer goes; its fixers are its `tries` |
| Stop and re-arm | nothing of its own: the run waits, and what was reached stays as it was |
| A stage with no steps | **no node** (12.3). If a damaged store has one that waits, "Danh sách" shows it and the canvas does not |

**Two limits, written down.**

- Between the end of the last step and the answer of the pass that follows, the loop can read `succeeded` for a moment before its fixer is made. A push follows and the page reads again.
- A stage that failed with every step done and no proof of how far it came (the fixer could not be started at all) is told at the first node not passed. In a stage with a loop **and** checks on a host that no longer runs checks, that names the loop where the check is at fault. The note in the panel says the real cause.

**Attempts** (AC13, AC15). `outcome`: `running` while it starts or runs; `lost` for a lost one; else the Execution's own; for a very old one without, its exit code. `ms` is the end minus the start and is there only with both. **A lost one has no `endedAt` and no `ms`, although the store has an `ended_at` for it:** `reconcile` writes the time of the restart there (`tasks.rs:1225`), which is no end anyone saw. `attempt` starts again at 1 in each round, since each round has its own Task.

### 14.6 History (AC59, AC28)

No new command. `events.page` with `{ kinds: ["wfrun."], search: <run id>, limit: 1000 }`, asked when the first panel of a run opens, and once more with `before` when 1,000 lines came. After a push, while a panel is open, once with `after: <head>`: that reads no older file. The page keeps the lines of the run and picks by node.

| Kind | Lines | Without lines |
| ---- | ----- | ------------- |
| `agent`, `wait` | `wfrun.step` with its node: the word of `at`. And the line of its stage with `at: skipped`, since the engine writes no line for each step of a stage it skips | a node not reached has no "Lịch sử" |
| `loop` | `wfrun.round` | the same |
| `approval`, `push` | none is used: a plain gate's line names neither run nor stage | **from the gate row:** `askedAt` "Chờ bạn", then `decidedAt` with the word of the state. It outlives the log |
| `check` | none | no "Lịch sử": each check has its times in `check.get` |
| `fork`, `join` | none | no "Lịch sử" |

The sentence of AC28 stands in the place of the lines when the page finds **no** line of the run at all, for an `agent`, a `wait` and a `loop` that were reached.

- Not taken: a run and a stage on the line of a gate. It would change the recording while it is being made, and the row says it better.
- Not taken: a command that reads the lines of one node in the host. It would read less (`page_of` in `eventlog.rs` shows how), and is the way to go if the measure of 14.9 is bad.

### 14.7 Levels, and who gets nothing

- Both commands are `Need::Desktop` in `host/roles.rs`, with a table test of their own as the record's commands have. The `match` there has no wild arm, so a command without a level does not compile.
- **The phone page, the bot and the local API** have no command that asks for either read (AC14). N1 and N2 add nothing to what they show.
- **A remote host** answers its Desktop through the same forwards, and the host that holds the text filters it with the values it knows.
- `wfrun.get` still gives a Desktop the notes of stages and steps as they are, for "Danh sách". The canvas shows none of them: a note reaches it by `wfrun.node_text` only.

### 14.8 Tasks

| Task | Owner | Size, tier | Files | Covers | After |
| ---- | ----- | ---------- | ----- | ------ | ----- |
| **N0** A mark at every cut of a monitor's text | rust | XS, standard | `host/monitor_parse.rs`, `host/tasks/monitors.rs` (with their tests) | AC66 | now; on `main` before N1's third commit |
| **N1** The reads | rust | M, **critical** | `host_proto/run_nodes.rs` (new), `host_proto/mod.rs`, `host_proto/msg.rs`, `host_proto/workflow.rs` (`node`), `host_proto/tests.rs`, `host/run_nodes.rs` (new), `host/mod.rs`, `host/store/run_nodes.rs` (new), `host/store.rs` (the `mod` line, `node: None`), `host/tasks/run_nodes.rs` (new), `host/tasks/engine_tests/node_tests.rs` (new), `host/tasks/engine_tests.rs` (one `mod` line), `host/tasks.rs` (one `mod` line), `host/runtime/mod.rs` (the marks, the rule), `host/runtime/tests.rs`, `host/steprun.rs` (its mark, `task_part`), `host/roles.rs`, `host/server.rs`, `host/tests.rs`, `pty_host.rs`, `lib.rs` | AC13 to AC16, AC25 (the forwards), AC27, AC61, AC66 | commit 1 now; commits 2 and 3 after R0 |
| **N2** The key | rust | S, standard | `host/tasks/engine.rs`, `host/tasks/engine/stage_checks.rs`, `host/tasks/engine_tests/record_tests.rs` and its JSON | AC11, AC12 | N1, R1 |
| **F1** The pure half of the page | frontend | M, standard | `src/lib/runGraph.ts`, `src/lib/runGraph.check.ts` (new), `package.json` | types, `nodeOf`, history, words, places | now |
| **F2** The canvas (V5-5) | frontend | L, standard | `src/components/RunCanvas.tsx`, `src/components/RunNodePanel.tsx`, `src/lib/useRunNodes.ts` (new), `src/components/WorkflowRunsView.tsx`, `src/components/StageChecks.tsx`, `src/lib/useWorkflowRuns.ts`, `src/lib/en.ts` | AC17 to AC26, AC28, AC59, AC60 | F1 |
| **Q** The page's tests | qa | M, standard | `e2e/run-canvas.spec.ts` (new), `e2e/mock.ts` | the Playwright checks of the same criteria | now, from 14.2 |
| **SR** | security | | read only: 14.9 | | N1, N2 |
| **CR** | code review | | read only | all | N1, N2, F2 |
| **E** | EM | S | `HANDOFF.md`, `docs/frd/` | | N2 |

- **N0 is a small commit of its own,** by the engineer who does N1. Its two files are in no other task here, nor in R0, R1 or other work in progress. The helper `cut` of `monitors.rs` goes, and its two other callers (an error, the output a test shows) take `cut_text` too. One assertion there changes with it: `fenced("ééé", 3)` is shorter than the mark.
- **N1 in three commits:** (1) the types, `views` and `node_at` with their tables, pure; (2) the store read and `wfrun.nodes`; (3) `wfrun.node_text`, the forwards, and the cap on the list. A host that lists the cap has both reads.
- **Why commits 2 and 3 wait for R0:** their tests drive the engine, and `rig`, `checked` and the fake adapters are private to `engine_tests` (13.5), so `node_tests.rs` is its child, as `record_tests.rs` is. That is one line in `engine_tests.rs`, the file R0 has. They do not wait for R1.
- **N1 beside other work:** it shares no file with R1, `git/hardened.rs` or `git/review.rs`, and with R0 only that line. It calls `graph_of` and changes nothing in `host/graph.rs`. It shares `msg.rs`, `roles.rs`, `server.rs`, `store.rs` and `host/tests.rs` with G2 of 12.9, which comes much later.
- **The store read** is one query over `tasks` and `executions` by `run_id` (the unique index on the run's steps serves it), with a left join, since a fixer that waits for a place has a Task and no Execution yet. It names no `prompt` and no `result`, so no later change of the answer can carry one out by accident. Not `executions_of` for each Task: that reads up to 16 KiB of text for each lần chạy.
- `host/tasks/run_nodes.rs` starts nothing and `node_tests.rs` ends in `_tests.rs`, so the count of starts in `switch.rs` stays.
- F2 begins when the spec gate of V5-5 is through; F1 and Q do not wait for it, as the contract is this section.

| Criterion | Test (named as a sentence) | File |
| --------- | --- | ---- |
| AC11 | a run with a parallel stage, a round, a manual stage and checks: every `wfrun.*` line and push of 14.4's table has its node, the others have no key, `stage` and `step` are as before; an event with the key reads with the types of before; R0's JSON gains `node` only | `engine_tests/record_tests.rs`, `host_proto/tests.rs` |
| AC11 (the reaction) | what `reaction` is given for a step, a round and an end has no `node`, while the line and the push of the same change have it | `engine_tests/record_tests.rs` |
| AC11 (one rule) | `nodeOf` of the page gives the `node` of every line of the recording; the case is added by the frontend engineer after N2 | `src/lib/runGraph.check.ts` |
| AC12 | the canary of the instruction, the task and the answer is in no file of `events/` and in no pushed frame of the same run | `engine_tests/record_tests.rs` |
| AC13 | the table of 14.5 row by row on facts written by hand; then each case of 13.5 on a real engine run; the largest run fits a frame, says `cut` and keeps the newest attempt of each node | `host/run_nodes.rs`, `node_tests.rs` |
| AC13 (reasons) | the engine driven to each fixed note gives its word | `node_tests.rs` |
| AC14 | both commands are the Desktop's: a hook, a token and an unproven Desktop are refused. No answer of `wfrun.nodes` holds the canary of a task text, a prompt, an answer or a note | `host/roles.rs`, `host/tests.rs`, `node_tests.rs` |
| AC15 | ended, running and lost, the lost one with an `ended_at` in the store | `host/run_nodes.rs` |
| AC16 | the answer before and after the log is pruned is the same bytes | `node_tests.rs` |
| AC27 | a run whose snapshot has only the keys of before checks, push and definitions draws, with the nodes `graph_of` gives | `node_tests.rs` |
| AC61 | the run is deleted while the filter waits: `not_found`, and no text | `node_tests.rs` |
| AC66 | a saved key cut in two by each mark: at the end, before a proposal block, in a prompt that quotes an answer, in a skill; no part of it is in the answer | `node_tests.rs` |
| AC66 (a, every cut has a mark) | a saved key across the limit of an output line, of an event, of an address and of the whole task: each text ends in the mark there; and a run whose task is such a text answers with no part of the key | `host/monitor_parse.rs`, `host/tasks/monitors.rs`; the run in `node_tests.rs` |
| AC66 (b, a cut through a mark) | a key cut by `cut_text`, then the text cut again at each byte place of that mark, with and without white space after the `…`: no part of the key is left | `host/runtime/tests.rs` |
| AC66 (c, the skill's mark) | a key cut at the end of a skill's text, before the line break, with a number of one digit and of five: no part of the key is left | `host/runtime/tests.rs` |
| AC66 | while a filter waits another command on the same connection is answered, and a run goes on | `host/tests.rs` |
| AC66 | a canary saved as a key, and one with a token's shape, in the prompt, the answer, the failure and the note, on a run of before V5 too; the values not readable: no text field; `Debug` prints no word | `node_tests.rs`, `host_proto/run_nodes.rs` |
| AC20 (the input) | the task part of a prompt with and without an instruction, with an end mark inside the task, and without marks; on an engine run the first read has no word of the instruction, `whole` has all and no other text, and a saved key in the instruction and one in the task are in neither; the longest prompt, all of characters JSON writes long, fits a frame uncut | `host/steprun.rs`, `node_tests.rs` |
| AC20, AC21 (the button) | the panel shows the task; "Xem toàn bộ" reads once more, with `whole`, and shows the prompt | `e2e/run-canvas.spec.ts` |
| AC25 | both forwards against a host without the cap: `host_too_old`, AC25's sentence, no frame, the link stays up; a remote host is asked | `pty_host.rs` |
| AC28, AC59, AC60 | Playwright, with the mocked host | `e2e/run-canvas.spec.ts` |

Checks: `scripts/rust-test.sh --lib monitor` for N0; `scripts/rust-test.sh --lib <run_nodes|node_tests|roles|host_proto|steprun|runtime|store|host::tests|pty_host>` for N1; `engine` for N2, with the counts of `switch.rs`; clippy with `--all-targets`, and for `iketerm-host`. F1: `npx tsc --noEmit` and its check. CI runs the three systems; nothing here differs by system.

### 14.9 What security reads, and the risks

`security-reviewer` reads the design of 14.2 to 14.4 and 14.7, then the code of N1 before the cap is listed, and the diff of N2:

1. **The read of the text:** the filter before every text, the rule of the broken word for both marks and for a cut through a mark, the cuts of N0, no text with `secrets_unread`, no lock while it waits, the store read after the wait.
2. **`wfrun.nodes`:** no task text, prompt, answer or note, also not in an error; the query names none.
3. **The levels** of both commands, and the push to a connection that is no proven Desktop.
4. **The key:** ids only, and none to a module of an extension.

| Risk | Control |
| ---- | ------- |
| A state on the canvas is not what the engine did | one rule for the end of a stage; the table by hand and the cases of 13.5 on the engine; `wfrun.get` stays beside it in "Danh sách" |
| The engine's notes change and the reasons go silent | the test that drives the engine to each |
| Another place cuts a text with a mark of its own | the marks are constants in one place; security looks for a third |
| `events.page` runs on the connection's thread and reads every file of the log (30 days, 200 MB) for a run with few lines, and holds a terminal's input meanwhile | not measured. One read for a run opened, not for each panel. N1 measures it on a log of 200 MB; over 300 ms the arm is answered through `off_thread` in the same file, with the same answer |
| `wfrun.nodes` is asked again on every push of the picked run, and holds the store's lock while it reads | one query without texts, off the connection's thread, and bursts join; the test of the largest run prints the time of the read. Not measured yet |
| Many texts asked at once each hold a thread up to 45 s | the page asks for one node at a time; only a proven Desktop can ask |
| The prompt of a step is long (up to 128 KiB) | read only on "Xem toàn bộ", and alone in its answer |
| An instruction that has the host's mark in it shifts where the part begins | what is shown is still filtered, and "Xem toàn bộ" shows all |

**Out of scope:** the look of the canvas (V5-5 and its draft); the text of an earlier attempt or round (the panel says which one it shows; the others are in their Task, as today); a condition's result and "Chờ thử lại", which V5-6 and V5-7 send as words of `why` and `state` (`retry` has its name in 14.2 already); comparing two runs (V5-8), which uses `wfrun.nodes` as it is, beside a small read of its own (section 15).

### 14.10 Wording settled with this section (2026-12-29)

- **AC11:** an event of a whole stage or of the run has no node id.
- **AC19:** the push of a gate is `gate.*` with the run's id; there is no pushed `wfrun.gate`.
- **AC20, AC21:** "Đầu vào" is the task, "Xem toàn bộ" the whole prompt, read on the button.
- **AC59:** "Lịch sử" by kind, as in 14.6.
- **Section 4:** the word of `skipped` is "Đã bỏ qua" in both views, as the app says today.

### 14.11 For the PM

No question is open. Asked and answered on 2026-12-29: "Đầu vào" of an agent shows the task it was given, and the button "Xem toàn bộ" shows the whole prompt (14.3, AC20).

## 15. V5-8: the design (architect, 2026-12-30)

Read from `main` and from the code of V5-3 and V5-5 as it is written; nothing was run. It covers AC53 to AC57. **Nobody builds before the questions of 15.6 are answered;** what follows is written for the recommended answers, and 15.6 says what another answer changes.

**In short:** one table on the page of a run, made from two reads of `wfrun.nodes` as it is. One small new read gives the two facts that `wfrun.nodes` does not have. No store step, no change to the engine or to the canvas.

### 15.1 What the page asks

| Shown | Read |
| ----- | ---- |
| The runs to choose from | `wfrun_list { workflow, limit: 200 }` on the run's own host, as it is; the page drops the run itself and those that are running. The list the page has already holds the newest 50 of all workflows, so it is not enough |
| End state, duration, branch and commit of both runs | `detail` of the run, and `wfrun_get` of the other; it has the names of its stages too |
| Every node's state, attempts, time, cost and turns | `host_wfrun_nodes`, once for each run, by the hook of V5-5 (`useRunNodes`) |
| Findings by severity, and whether the workflow was changed | **`wfrun.compare`, new** |

**Why `wfrun.nodes` is not enough.** Findings stand in the answers of the agents, and the query behind `wfrun.nodes` names no answer on purpose (14.8). And two runs with the same nodes can have had another task text or another instruction of a Role, which is not in it either (12.11).

Options weighed for the two facts:

- **A read of its own for the pair (taken).** It is asked for once, when the owner has picked a run. The host compares the two snapshots itself, so neither they nor a hash of them leave it.
- **Two more fields in `wfrun.nodes`.** No new command, but it is read on every push of a run, and each time it would read all answers.
- **The page works it out.** Not possible without the texts.

| | `wfrun.compare` |
| - | - |
| Cap | `CAP_WFRUN_COMPARE = "wfrun.compare"` |
| Command, arguments | `Command::WfRunCompare(RunPair)`, `{ "id": run, "with": run }` |
| Answer | `RunCompareOk`: `{ "changed": true, "findings": { "blocker": 0, "high": 1, "medium": 2, "low": 0 }, "withFindings": { "blocker": 2, "high": 1, "medium": 0, "low": 3 } }` |
| Level, served | `Need::Desktop`; `item_off` |
| Errors of the host | `not_found` "no run {id}", for either; `invalid_args` when the two are runs of two workflows; `internal` when a snapshot does not parse, with the sentence of 14.2; `forbidden` |
| Tauri command | `host_wfrun_compare(host_id?, id, with)`; `no_host`, and `host_too_old` with no frame sent |

```rust
pub struct RunPair { pub id: String, pub with: String }
pub struct RunCompareOk { pub changed: bool, pub findings: EvalFindings, pub with_findings: EvalFindings }
```

```ts
export type Findings = { blocker: number; high: number; medium: number; low: number };
export type RunCompare = { changed: boolean; findings: Findings; withFindings: Findings };
```

- **`changed`** is false when both snapshots have the same workflow, the same Roles (in any order) and the same agent definitions (version and limits). Only the Roles the workflow names count (`roles_used`, the fixers too): a snapshot may hold others, and an edit of those is no change of this run. They are compared as values and not as bytes, so an update of ikeTerm alone is no change. What a skill's file says is not in a snapshot and is not seen here.
- **Findings** are counted as the "Đánh giá" page counts them (`evals::add_findings` over the answers of the lần chạy that succeeded, 50 at a time), so the two pages never disagree.

### 15.2 Matching

By node id (AC54), in one pure function `pairNodes(a, b)`:

- The rows stand in the order of the run on the page; a node only the other run has comes after the node it follows there.
- A stage that was renamed or moved keeps its ids, so its nodes still match. A step that was replaced by one with another id gives two rows, each with "Chỉ có ở lần chạy này" on its side.
- The same id with another Role is one row, and each side shows the name of its own Role. A stage changed to a manual one has other nodes (`.wait` instead of its steps), so its rows do not match.
- `changed` puts "Quy trình đã sửa giữa hai lần chạy" above the table, also when every node matches.

### 15.3 What is compared

| | Shown | Rule |
| - | ----- | ---- |
| Node | state | the word of 14.2 |
| | attempts | `attempts`: all rounds. A lost one is named |
| | duration | the time of **all** its attempts added up, as cost and turns are: with the last one only, a node that failed twice before it went through would look as quick as one that did not. The panel of the canvas shows the same sum, and each attempt below it (since IKE-502) |
| | cost, turns | `nodeFacts`, as the panel |
| Run | end state, branch, commit | from the run |
| | duration | from its start to its end; the waits for the owner are in it, and the page says so |
| | cost | the sum of its nodes; "ít nhất" before it when an attempt gave no cost or was left out of the answer |
| | findings by severity | `wfrun.compare` |

A value nobody knows reads "Không rõ" and never 0. A node that has no lần chạy (a gate, a fork, a manual step, a check with no fixer) shows a dash for time, cost and turns.

**Not compared:** the texts of a node, the task and the settings the runs were started with (model, limits), the times of single checks, the history. No colour says which run is better.

**Texts.** The table has none. Each column has "Mở lần chạy này", which goes to that run; there a text is read as today, one node at a time, on demand and through the filter (14.3). V5-8 adds no path for a text.

**One host.** Both runs are of the host of the run on the page: the list is asked of that host, and `wfrun.compare` takes two ids of its own store. A remote host does the same for its own runs.

**When.** "So sánh với…" stands on a run that has ended: the numbers of one that is running move, and `wfrun.compare` is asked once. All of it comes from the store, so it works when the event log is gone (AC57).

### 15.4 States of the page

| Case | The page |
| ---- | -------- |
| No other run has ended | "Chưa có lần chạy nào khác của quy trình này đã kết thúc." |
| A read is under way | "Đang đọc…" |
| The host has no `wfrun.nodes` | the sentence of AC25; no table |
| It has `wfrun.nodes` but no `wfrun.compare` | the table and the runs' other numbers; in the place of the findings: "Host này chưa đếm được lỗi và chưa biết quy trình có bị sửa hay không. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới." |
| `wfrun.compare` fails | the table stays, the error stands beside the findings, with "Thử lại" |
| The other run was deleted meanwhile | its error, and the choice opens again |
| The host is not ready | "Host chưa sẵn sàng." |

### 15.5 Tasks

| Task | Owner | Size, tier | Files | Covers | After |
| ---- | ----- | ---------- | ----- | ------ | ----- |
| **C1** The read | rust | S, standard | `host_proto/run_nodes.rs`, `host_proto/msg.rs`, `host_proto/tests.rs`, `host/tasks/run_nodes.rs`, `host/tasks/engine_tests/node_tests.rs`, `host/roles.rs`, `host/server.rs`, `host/tests.rs`, `pty_host.rs`, `lib.rs` | AC53 (findings), AC54 (`changed`), AC55 | the questions, N1 |
| **C2** The page | frontend | M, standard | `docs/ui-sandbox/` (the draft first, with its line in the README), `src/lib/runCompare.ts` and `src/lib/runCompare.check.ts` (new), `package.json`, `src/components/RunCompare.tsx` (new), `src/components/WorkflowRunsView.tsx` (the button and the place), `src/lib/en.ts` | AC53 to AC57 | the questions, V5-5 on `main` |
| **C3** The page's tests | qa | S, standard | `e2e/run-compare.spec.ts` (new), `e2e/mock.ts` | AC53 to AC57 | with C2, from 15.1 |
| **SR** | security | | read only: the level, that the answer holds numbers and one yes or no and no error quotes a text, the forward to a remote host | | C1 |
| **CR** | code review | | read only | all | C1, C2 |
| **E** | EM | S | `HANDOFF.md`, `docs/frd/`, the design frames | | C2 |

C1 and C2 go side by side. C1 changes files that V5-6 and V5-7 change too, so it lands before they start or after they end. `RunCanvas.tsx`, `RunNodePanel.tsx`, `useRunNodes.ts`, `runGraph.ts` and `host/run_nodes.rs` do not change.

`src/lib/runCompare.ts` is pure and has two functions: `pairNodes(a: RunNodes, b: RunNodes): { id: string; a?: RunNode; b?: RunNode }[]`, and `runTotals(n: RunNodes): { costUsd?: number; atLeast: boolean }`. The time of a node's attempts is added up there too.

| Criterion | Test (named as a sentence) | File |
| --------- | --- | ---- |
| AC53 | the findings of a run with a fix round are counted by severity over all its rounds, and equal those of `eval.stats` | `node_tests.rs` |
| AC53 | the owner picks a run and sees both sides of every node and of the runs, and no text of a node | `e2e/run-compare.spec.ts` |
| AC54 | the same workflow gives `changed` false, also with the Roles in another order and with a Role in one snapshot that the workflow does not name; another task text, another instruction of a Role and another limit each give true | `node_tests.rs` |
| AC54 | the order of the rows, a node on one side only, a renamed stage, another Role under the same id | `src/lib/runCompare.check.ts`; the two sentences in `e2e/run-compare.spec.ts` |
| AC55 | from the button to the table only reads are sent: `wfrun_list`, `wfrun_get`, `host_wfrun_nodes`, `host_wfrun_compare`, beside what the page reads anyway | `e2e/run-compare.spec.ts` |
| AC55 | `wfrun.compare` is the Desktop's; a hook, a token and an unproven Desktop are refused; two runs of two workflows are refused; the canary of a task, a prompt and an answer is not in its answer | `host/roles.rs`, `host/tests.rs`, `node_tests.rs` |
| AC56 | with two hosts that both have runs of the workflow, the list holds those of the run's host only, and none that is running | `e2e/run-compare.spec.ts` |
| AC57 | the numbers equal the fixture, with a lost attempt, one without a cost and an answer that was cut: "Không rõ" and "ít nhất" stand where they should | `src/lib/runCompare.check.ts`, `e2e/run-compare.spec.ts` |
| AC57 | the answer is the same after the log is pruned | `node_tests.rs` |
| 15.4 | each case of the table | `e2e/run-compare.spec.ts`; the cap in `pty_host.rs` |

Checks: `scripts/rust-test.sh --lib <node_tests|roles|host_proto|host::tests|pty_host>`, clippy with `--all-targets` and for `iketerm-host`; `npx tsc --noEmit` and the one check of C2; `npx playwright test e2e/run-compare.spec.ts --workers=1`.

| Risk | Control |
| ---- | ------- |
| A long run has thousands of answers of up to 16 KiB | read off the connection's thread, 50 at a time, the store let go between them, once for a pair. Not measured; C1 prints the time for the largest run of 14.2 |

**Wording to correct with the answers:** AC53, that the run the page shows has ended too, and that a node's duration is that of all its attempts.

### 15.6 For the PM: three questions before anybody builds

**1. Hai lần chạy hiện cạnh nhau thế nào?**

- (a) Một bảng: mỗi nút một dòng, mỗi lần chạy một cột số liệu. **Khuyến nghị:** nhìn một dòng là thấy khác nhau ở đâu, vừa cả cửa sổ hẹp.
- (b) Hai sơ đồ đặt cạnh nhau. Dễ nhận ra hình dạng, nhưng mỗi sơ đồ chỉ còn nửa chỗ, phải tự dò từng cặp nút và vẫn cần thêm chỗ cho số liệu. Nhiều việc hơn ở màn hình; host không đổi.

**2. Số lỗi theo mức của một lần chạy đếm thế nào?**

- (a) Mọi lỗi các agent đã nêu, qua tất cả các vòng sửa. **Khuyến nghị:** giống cách trang "Đánh giá" đếm nên hai nơi không lệch nhau. Một lỗi chưa sửa xong mà vòng sau nêu lại thì tính thêm lần nữa.
- (b) Chỉ lỗi còn lại ở vòng cuối. Cho biết lần chạy kết thúc sạch đến đâu, nhưng không thấy đã phải sửa bao nhiêu, và khác số ở "Đánh giá".
- (c) Hiện cả hai số. Đủ nhất, bảng thêm một dòng và host thêm một ít việc.

**3. Khi so sánh có xem được chữ (đầu vào, đầu ra) của nút không?** *Trước đây đã chọn thay bạn là không so chữ (Q3); hỏi lại để bạn xác nhận.*

- (a) Không. Bấm "Mở lần chạy này" rồi xem chữ của nút trong sơ đồ như hiện nay. **Khuyến nghị:** ít việc nhất, không đưa văn bản riêng tư lên thêm một màn hình.
- (b) Bấm một nút trong bảng thì mở khung của nút đó, của một lần chạy, ngay dưới bảng. Dùng lại khung đang có, vẫn chỉ đọc khi bấm và qua cùng bộ lọc. Thêm một ít việc.
- (c) Chữ của cả hai lần chạy đặt cạnh nhau. Tiện khi tìm nguyên nhân, nhiều việc nhất; vẫn không tô chỗ khác nhau.

**What another answer than (a) changes in this section:**

| Answer | Changes |
| ------ | ------- |
| 1 b | C2 becomes L: two canvases with their numbers, and the matching shown between them. C1 stays |
| 2 b | C1 counts the newest round of each step only, and leaves the fixers out; the test against `eval.stats` goes, and one with two rounds takes its place |
| 2 c | both counts in the answer of `wfrun.compare`, and both tests |
| 3 b | Q3 of section 10, the last rule of AC53 and "Texts" in 15.3 are written anew; C2 mounts `RunNodePanel` under the table with no buttons to decide; security reads C2 too. No new host read |
| 3 c | as 3 b, with a panel for each side |

## 16. V5-6: the design (architect, 2026-12-30)

Read from `main` and from the code of the engine that asks the graph what may start; nothing was run. It covers AC29 to AC38 and AC69, and with them part B of V5-1 (AC3, AC6, AC67, AC68), AC65 and the skipped stage of AC62. **Nobody builds before the questions of 16.11 are answered;** security has read it (GO with three conditions, 16.10). The text is written for the recommended answers; 16.11 says what another answer changes.

**In short:** a stage may hold one condition. A workflow that gets one moves from the table of stage chains to `wf_graphs`, in the same write as today's "Lưu lên host". The engine evaluates the condition once, just before the stage would start, stores what it read, and passes over a stage whose condition is false. One store step, 44, for all of it.

### 16.1 Where the condition lives

| Option | For | Against |
| ------ | --- | ------- |
| **A. `condition` on `Stage` and on `GraphStage` (taken)** | one value goes through the write, the hash, the snapshot, the resume, the comparison and the editor by itself; a stage that is moved or copied keeps it | about 75 places in Rust that build a `Stage` get the line `condition: None`; a rule must keep it out of stage chains |
| B. a map from stage id to condition, beside the workflow | `Stage` stays as it is | the map is one more argument in each of those places, and one that forgets it loses the condition with no error; V5-7 would need a second map for the policy of a step |

**This reverses half of a line of "Decided already":** "`Workflow` and `Stage` stay as they are, because both refuse unknown fields and a run's snapshot is read back on resume". The other half stays: a workflow with a condition is a record of its own under a new cap. The two reasons hold no more, for these causes:

- **Who could read a `Stage` with a condition and not know it?** An older host: the floor keeps it out of the store, and so out of the snapshots (16.3). An older Desktop: `workflow.list`, `.get` and `.export` give stage chains only, and a stage chain never has a condition. A newer Desktop with an older host: it sends no condition to a host without the cap (16.4). An older host that is given an extension or a bundle: neither can hold a condition (16.2).
- The field is left out when there is none, so the bytes and the hash of every stage chain stay (AC67). `Stage.checks` came in the same way in V4-5.

```rust
#[serde(tag = "fact", rename_all = "snake_case", deny_unknown_fields)]
pub enum Condition {
    Stage { stage: String, is: StageIs },                                   // ran | passed_over
    Findings { stage: String, step: Option<String>, severity: FindingSeverity, is: CountIs, n: u32 }, // at_least | less_than, n 1 to 99
    Check { check: String, is: CheckIs },                                   // passed | not_passed
}
// Stage, GraphStage: #[serde(default, skip_serializing_if = "Option::is_none")] pub condition: Option<Condition>
```

```ts
export type Condition =
  | { fact: "stage"; stage: string; is: "ran" | "passed_over" }
  | { fact: "findings"; stage: string; step?: string; severity: "blocker" | "high" | "medium" | "low"; is: "at_least" | "less_than"; n: number }
  | { fact: "check"; check: string; is: "passed" | "not_passed" };
```

- The condition says when the stage **runs**. A set of three facts and no free text: there is no place for a command, a URL or a pattern (AC5, AC30).
- It names a stage, and in it a step, by their ids; those two make the node id. With no `step` the findings of all steps of the stage are added up, so two reviewers side by side count together.
- `severity` means "this one or graver": `low` is every finding. A condition on `medium` alone, blind to a `blocker`, would be a trap.
- **One condition for a stage.** "And" and "or" are out of scope of V5-6.
- **The state of a push** ("đã push hay không") is no fact here: a push that was declined ends "Xong" as well.

### 16.2 What may be saved, and started

`validate_workflow` is split: a shared part (`validate_stages`) with all rules there are, and on top of it one line for a stage chain: a stage with a condition is refused, "a stage chain takes no condition". So `workflow.save`, `workflow.import`, `framework.import` and an extension's manifest never bring one in. `validate_graph` (rule 7 of 12.4) uses the shared part, then for each condition:

| Rule | Criterion |
| ---- | --------- |
| The stage has no `gate`, no `push`, is not manual and has no `checks` | AC35 |
| The stage it names is there and stands before; the step is one of it | AC33 |
| `findings` names a stage that is not manual (nobody reports findings there); `n` is 1 to 99 | AC30 |
| `check` is a check name by the rule there is for `Stage.checks` | AC30 |

- **The four rules are one function,** `pub fn conditions_ok(stages: &[Stage]) -> Result<(), String>`. `validate_graph` calls it, and `run_ctx`, the one way every start and every "Chạy tiếp" goes, calls it again and refuses: a record that was changed under the host starts nothing, whichever of the four it breaks (AC33, AC35; security, 2026-12-30). A start gives it the stored record, "Chạy tiếp" the snapshot of the run.
- Each refusal has a sentence of its own that names the stage. The host's sentences follow `lang::tr`, since the owner sees them after "Lưu lên host".
- **More than 200 nodes (P1):** `validate_graph` counts the nodes and refuses with the number and the limit. A stage chain that large is saved and runs as before.

### 16.3 The store: step 44, one step for both

```sql
CREATE TABLE wf_graphs (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL COLLATE NOCASE UNIQUE,
  json TEXT NOT NULL,
  updated_at TEXT NOT NULL);
ALTER TABLE wf_run_stages ADD COLUMN condition TEXT;
INSERT INTO store_floor VALUES (44, 44);
```

- **`condition`** is the result, not the condition (that one is in the snapshot), as `ConditionResult` of 16.4: `{"holds": true, "count": 2}`, `{"holds": false, "word": "content"}`, `{"holds": true, "word": "ran"}`, or `{"holds": true, "missing": true, "word": "approval"}` when the fact was not there, with the cause. It is `NULL` until the stage is evaluated, and for every stage without a condition. It holds numbers and words of closed sets only (AC34).
- **"Passed over"** is one test everywhere: `state` is `skipped` and `condition` reads `holds: false`. There is no second column that could disagree. A text that cannot be read counts as one that held: such a stage runs, and one that is `skipped` then reads as skipped by a failure, which fails the run.
- The state stays `skipped`, a word every client knows (AC62). The note of the stage and of its steps is the fixed text "the condition is not true".
- **A run's snapshot** says `graph: true` when the workflow came from `wf_graphs`, so a start and a "Chạy tiếp" know which rules hold for it: a stage chain with a condition in its row or snapshot is refused. A snapshot that says it falsely still meets every rule of 16.2.
- **The floor is 44, one way.** An app or host from before that is opened on this store says `host.db is version 44, newer than this host knows (43): it needs a host that knows 44 steps; update ikeTerm`, and leaves the store as it was (AC6). It must not open it: it would refuse no name a graph has, and it would read a passed-over stage as a failed one. The floor rises with the step, also on a store that never gets a condition. Back up `~/.iketerm-dev` first; the release note says it, as for step 43.
- `store/graphs.rs`: `graph(id)`, `graphs()`, `graph_json(id)`, and `graph_put(&Graph, new_roles, row)`, which in **one transaction** deletes the stage chain of that id, asks `apart` for the name, writes the graph and the new Roles, and appends the audit row. The delete is of the row alone: no workflow use, rule or run is touched, and all of them find the workflow again under the same id.
- **For the engine** `store.rs` gets one write, which K2 calls: `pub(in crate::host) fn wfstage_condition(&self, run: &str, stage: &str, r: &ConditionResult) -> Result<bool, String>`. In one transaction it writes the result, only while the run is `running` and the stage is `pending` with a `NULL` result (`false`: nothing was written); when `holds` is false it also sets the stage and its steps to `skipped` with the note. `wfrun_load` fills `RunStage.condition` (the result, never sent) and `RunStage.passed_over`, and the count of `RUN_SELECT` takes a passed-over stage as done.

### 16.4 The wire

The stage form goes over the wire, never `Graph`: the page has no conversion (AC27) and the frames are those of today. `Graph` is what is stored and hashed.

| Name | Change |
| ---- | ------ |
| Cap `graphs` (`CAP_GRAPHS`) | says: `graph.list` and `graph.get` are there, and `workflow.put` takes conditions. **One cap, not the second one 12.7 planned** |
| `graph.list` (`Empty`) | new, as 12.7 has it: `WorkflowListOk`, `Need::Desktop` |
| `graph.get` (`Command::GraphGet`, the argument type of `workflow.get`: `{ "id" }`) | new: `WorkflowOk`, the stage form of a graph with its conditions; `Need::Desktop`. Errors: `not_found` "no workflow {id}", for a stage chain too; `internal` for a row that cannot be read; `forbidden` |
| `workflow.put` | same arguments and answer. It writes a graph when the workflow has a condition **or** the stored record is a graph; else a stage chain, as today |
| `workflow.delete` | deletes the record of that id, whichever it is, with the audit row for lost checks and for a row this host cannot read |
| `workflow.list`, `.get`, `.export`, `.save`, `.import` | stage chains only, unchanged (AC38) |
| `RunStage` | `passedOver?: true` |
| `RunNode.why` | one more word, `condition` |
| `RunNodesOk` | `conditions?: RunCondition[]`, one for each stage that has a condition, also before it was evaluated |
| `Gate` | `passedOver?: {name, reported?: true}[]`; `reported` when the condition was on findings (changed 2026-12-30, security's read of the engine). stage names (16.7) |
| `HostWorkflow` (the Desktop's look, no frame) | `graph: boolean`, the host's copy is a graph; `conditions: boolean`, the host has the cap |

```rust
// host_proto/workflow.rs. Either count or word is there; missing always comes with word, the cause, and with holds: true
pub struct ConditionResult { pub holds: bool, pub count: Option<u32>, pub word: Option<String>, pub missing: bool }
// host_proto/run_nodes.rs
pub struct RunCondition { pub stage: String, pub condition: Condition, pub result: Option<ConditionResult> }
```

```ts
export type RunCondition = {
  stage: string;
  condition: Condition;
  /** Not there: not evaluated yet. */
  result?: { holds: boolean; count?: number; word?: string; missing?: true };
};
```

`count` is of `findings`; `word` is `ran` or `passed_over` for `stage`; for `check`, and for the cause of a missing fact, it is a word of the tables in 16.6. A word the page does not know is shown as it came.

- **Why the put is reused:** it already compares with the copy the owner was shown, brings the Roles, keeps one name and one limit, writes the row of a check that goes away and refuses what an extension owns (12.11). `graph.put` and `graph.delete` would be a second copy of all of it. So a replaced graph that loses a check gets its audit row, which 12.6 had left out.
- **`seen`** is compared in the stage form. `seen: null` or a `workflow.save` for an id that is a graph gets the sentence of 12.6 ("Trên host, quy trình này là một sơ đồ. ikeTerm này không ghi đè được."): that is how an old Desktop meets it.
- None of `RunStage`, `RunNode`, `RunNodesOk` and `Gate` refuses unknown fields, and `why` is a word and not an enum (14.2). An older Desktop therefore reads the run: the stage is "Đã bỏ qua", with the note. One that has the canvas shows the bare word `condition` as the reason, by the rule of 14.2.
- **In the Desktop** (`pty_host.rs`): `workflow_list` adds `graph.list` when the host has the cap, and leaves the graphs out when that second read is `forbidden`; so the offer to hand over the Framework counts them. `workflow_get` asks `graph.get` when the first answer is `not_found`. The look behind "Lưu lên host" finds either, and `HostWorkflow` gains `graph` and `conditions` (the host takes them), filled as `stage_checks` is. A put with a condition to a host without the cap is refused with `host_too_old` and sends no frame. `framework_import` leaves out a workflow with a condition, as it does one with checks for an older host.
- A Tauri command for the page, `workflow_nodes(workflow: Workflow) -> u32`, asks no host: it is `graph_of(w).nodes.len()`. It has no error of its own; a draft that does not parse as a `Workflow` is refused by Tauri, and the editor then shows no number, since the draft has its problems listed already. It is the one source of the number in the editor. 200 nodes in the shape of stages never have more than 400 edges, so the editor needs no second number.

### 16.5 Everything that finds a workflow by its id

`Tasks::workflow_held(&self, id) -> Result<Held, ErrorBody>`, `Held { workflow: Workflow, graph: bool }`: the stage chain, or the graph in the stage form. `workflows_held()` of 12.6 stays the list of both.

| Place | From V5-6 |
| ----- | --------- |
| a start (`wfrun_start_in`), a monitor rule, a column rule, a run asked for by an API token | `workflow_held` |
| a workflow use (three reads in `store/workflow_uses.rs`, one in `tasks/workflow_uses.rs`) | both tables |
| the lists of the phone page, of the bot and of the API (`GET /v1/workflows`): id, name, description, extension | `workflows_held`: these ask for a run by such an id, and section 5 keeps every way to start. **Security reads this:** 12.5 said that these readers stay as they are |
| an extension's reaction | stage chains only: it starts the extension's own, and those are never graphs |
| a delete of a Role, a name, the limit of 200, the hand-over of the Framework | `workflows_held` (12.6) |
| `workflow.export`, an extension, an import | stage chains only |

**The hash stays as 12.8 has it:** `{"graph": <Graph>, "roles": [...][, "agents": {...}]}`. `start_read` takes a `Held` in the place of a `Workflow` and gives the kind to `content_of`; it stays the one hasher. The kind counts: a chain that was approved for a rule, gets a condition and loses it again has its old stages back, but is a graph, and its rule must be approved again (AC65).

**What changes in sections 4 to 12** (they are not rewritten; this table goes before them):

| There | Now |
| ----- | --- |
| "Decided already", the line on `Workflow` and `Stage` | 16.1 |
| 12.2, `GraphStage {id, name}` | and `condition`; a node of a graph still refuses it |
| 12.4, rule 7 | 16.2 |
| 12.5, `graph_add`; "every reader stays as it is" | `graph_put` (16.3); the table above |
| 12.6, `graph_save` | not built: `workflow.put` is the one writer. The refusals and `apart` stay |
| 12.7, a second cap with `graph.put`, `graph.delete`; the last bullet | 16.4; a start, a rule and a use that name a graph work, `.get` and `.export` still answer `not_found` |
| 12.9, G2; the test "a rule, a start and a use that name a graph are refused" | K1 below; the test says the reverse |

### 16.6 The engine

**When.** In `enter_stage`, in this order: the result gates of the last stage that ran (one that waits holds the run, a rejected one fails it, as today); then the condition, when the row of the stage has none yet; then the stage is `running`, or it is passed over. So nothing of the stage has started, and all that stands before it has ended (AC31).

**Passed over** is one transaction, `wfstage_condition` (16.3): the result, the stage `skipped`, its steps `skipped`, the note. The event and the push are those of a skipped stage today. Then the pass goes on to the next stage. Three places that ask today for "succeeded" ask for "succeeded or passed over": the loop of `engine_pass`, `done` in `may_start`, and the first stage that runs again in `wfrun_resume`. The count of the run does the same, so a run that is done reads 5/5. Any other skipped stage still fails the run (AC32).

**`{{prev}}` and the result gates** both look at one new helper, the nearest earlier stage that ran, and no longer at the row before. For `{{prev}}`, when none ran, it is the text a first stage gets (AC36). For the gates it matters as much: a step with no Task reads as refused there, so the row before would fail the run.

**The facts:**

| Fact | Read from | Not there |
| ---- | --------- | --------- |
| `stage` | the row of the named stage | never: what stands before has run or was passed over |
| `findings` | the answers of the named steps **in the last round** of the stage, counted by severity with `steprun::parse_result`; the text of a finding is not read further (AC34) | `passed_over`: the named stage was passed over. `no_answer`: a named step has no answer. `unfit`: `parse_result` refuses one. One such step makes the whole fact missing: it is never counted as zero, and the others are not added up without it |
| `check` | `checks_unmet` of the run's folder for that one name: the same answer that lets a stage or a Việc through. It says "passed" only for the files as they are now | every cause but the three of "not passed" below |

**What a check says** (security, 2026-12-30):

| The check | Words | The condition |
| --------- | ----- | ------------- |
| passed | `passed`: not among the unmet ones | is evaluated |
| not passed | `failed`; `timeout`; `content`: it ended, and the files are others since, or the command changed them itself | is evaluated |
| missing | `never` (not run, or no list has it); `approval` (the list is not approved, or the approval is void); `unreadable` (the list cannot be read); `command` (the list has another command now); `unmeasured` (the folder could not be measured); `refused`, `stopped`, `lost`, `waiting`, `running` | the stage runs |

- The first two rows are the closed list: a word that is not in them, also one a later host adds, is missing.
- **`checks_unmet` says `stale` for five of these causes,** so its state word alone does not decide. `Unmet` (inside the host, `check_runs.rs`) gets `causes: Vec<String>`, one for each entry of `unmet` in its order: the state, and in the place of `stale` the cause, which `stale_of` and the two branches for a void and an unreadable list know already (`self`, `run` and `content` of `stale_of` are all `content` here). `CheckUnmet`, which goes over the wire, and every other caller stay as they are.

- **A fact that is not there: the stage runs**, whichever way the condition is written, and the panel says so. A condition may save work; it does not take away a review for want of a number.
- **A store that cannot be read decides nothing,** and is not a missing fact: the stage waits and the pass comes again (`kick_later`).
- **The check fact measures the folder,** which takes time and may hold no lock. It goes as the checks of a stage do (`stage_checks_later`): a job off the pass, one at a time for a stage; it writes under `sched`, only while the run is running and the stage is `pending` and not evaluated. The stage reads "Chưa tới" meanwhile. It starts no check.
- **A fix loop** ends with no `blocker` and no `high` in its last round. So a condition on those two about such a stage always says the same; the editor says it (16.8).

**Resume (AC37).** `wfrun_resume` of the store sets the state and the note of the stages that run again and does not name `condition`; it stays so, and a test holds it. The case that matters is a stage whose condition held, which then failed, and whose facts are others now: it runs. A stage that was never reached has no result and is evaluated when it is reached. Passed-over stages stand before the broken one and are not touched. A host restart changes none of this (`lose_run`).

A run whose stages were all passed over is done.

### 16.7 What an approval says (AC69)

`Gate.passedOver` is worked out at each read, as `checkFix` is, in `GATE_SELECT`: the names of the stages of the run that were passed over, that stand before the gate's stage and after the nearest earlier stage that has a gate of its own.

- "A gate of its own" is an approval or a push approval that was made. The approval of a step's **result** does not end the search: it can stand in the same stage as the later approval, and would take the name away from it. So a name can be said twice, and is never lost. A push stage with nothing to push made no gate, and does not end it either.
- It is filled for all three: an approval, a push approval and the approval of a result (its run and stage come from the Task of the step).
- Nothing is stored, so an approval that waits when the app is updated says it too.

| Where a gate can be decided | Shown by |
| --------------------------- | -------- |
| "Danh sách" and the panel of "Sơ đồ" (one function, `stageActions`) | `PassedOverNote`, beside `CheckFixNote` |
| the dialog of a push approval | the same |
| the list of Lượt giao (the approval of a result) | the same |
| the phone page | a line of `gateLine`, as `checkFix` has |

The bot and the local API cannot decide a gate, so they get nothing. The line: "Đã bỏ qua: {giai đoạn} (điều kiện không đúng)", one for each stage. For a condition on findings the line says whose number it was: "Đã bỏ qua: {giai đoạn} (điều kiện không đúng, theo số lỗi agent tự báo)".

### 16.8 The editor and "Lưu lên host"

- **`StageEditor`** gets "Điều kiện chạy" with "Luôn chạy" and "Chỉ chạy khi…", used by the form and by the diagram editor alike. A stage of AC35's four kinds shows AC29's sentence in its place. When it has a condition from before, that stays visible with "Bỏ điều kiện", and `workflowProblems` keeps the workflow from being saved.
- **The three facts:** "Giai đoạn trước": {giai đoạn} "đã chạy" / "đã bị bỏ qua". "Số lỗi agent báo": {giai đoạn, or one step}, "chặn" / "cao trở lên" / "vừa trở lên" / "mọi mức", "có ít nhất" / "ít hơn" {n}. "Kiểm tra": {tên} "đang đạt" / "chưa đạt". Below the second: "Số lỗi và mức là do agent tự báo." For a stage with a fix loop and the first two severities: "Vòng sửa chỉ xong khi hết lỗi chặn và cao, nên con số này luôn là 0."
- **A stage that moved or was deleted** and that a condition names is a problem with a sentence, never repaired in silence.
- **"Nhân đôi"** gives every stage and step a new id (`copyOf` in `FrameworkPanel.tsx`), so the ids in the conditions are put over to the new ones in the same step, by a pure function in `condition.ts` with its check.
- **Offered** only when this machine's host has the cap, as the required checks are. Over 200 nodes (`workflow_nodes`): "Quy trình có {n} nút. Điều kiện chỉ dùng được khi có tối đa 200 nút."
- **No way back to a stage chain from the page.** A graph stays one after its last condition goes (section 5), so the limit of 200 holds for it too. When the host's copy is a graph and the workflow has no condition, the sentence is "Quy trình có {n} nút. Trên host quy trình này là sơ đồ, chỉ lưu được tối đa 200 nút.", and "Lưu lên host" is off. The way out is "Nhân đôi": the copy has an id of its own, and with no condition the host stores it as a stage chain.
- **AC29's question stands in the dialog of "Lưu lên host"** (`HostCopy`), which asks already and names the rules that must be approved again. It gets AC29's sentence when the host's copy is not a graph yet and the workflow has a condition. "Lưu quy trình" changes nothing on any host, so it does not ask. The same dialog says when a manual stage loses its arrangement or fix loop (12.4): "Giai đoạn chờ người không giữ cách sắp xếp và vòng sửa: host không dùng tới." `sameWorkflow` leaves out what the way back loses, or the page would call the two copies different for ever.
- **Not carried by the first hand-over** of the Framework: the workflow stays, and the page says so as it does for checks, with "Lưu lên host" as the way.
- **A run in a Claude tab** evaluates nothing. `RunWorkflowDialog` says it beside the sentence on checks: "Tab Claude không xét điều kiện của giai đoạn. Muốn giai đoạn tự bỏ qua, hãy chạy trên host."

### 16.9 The run on the screen

- **The panel** of every node of a stage with a condition has "Điều kiện": the sentence of the condition, then "Đúng" or "Không đúng" with what was read ("Đã đọc: 2 lỗi, agent tự báo"; "Đã đọc: mã đã đổi từ lần kiểm tra trước"), or "Chưa xét", or "Không có số liệu để xét ({lý do}), nên giai đoạn vẫn chạy." The reasons: `never` "kiểm tra chưa chạy lần nào, hoặc không có trong danh sách"; `approval` "danh sách kiểm tra chưa được duyệt hoặc duyệt không còn hiệu lực"; `unreadable` "không đọc được danh sách kiểm tra"; `command` "lệnh kiểm tra đã đổi từ lần chạy trước"; `unmeasured` "không đo được nội dung thư mục"; `refused` "host không chạy được kiểm tra"; `stopped` "kiểm tra đã bị dừng"; `lost` "kiểm tra bị mất liên lạc"; `waiting`, `running` "kiểm tra chưa xong"; `passed_over` "giai đoạn được hỏi đã bị bỏ qua"; `no_answer` "có bước không trả lời"; `unfit` "có câu trả lời không đúng dạng". The sentence comes from `conditionText` in the new `src/lib/condition.ts`, shared with the editor.
- **The reason** of a passed-over node: "Điều kiện không đúng." (`why: condition`).
- **"Danh sách"** says "Đã bỏ qua (điều kiện không đúng)" for the stage. `resumeFrom` of the page leaves a passed-over stage out, and `progress` counts it as done, as the host does.
- **The comparison does need a word:** the same node "Đã bỏ qua" in both runs can be a failure before it in one and a condition in the other. The cell reads "Đã bỏ qua (điều kiện không đúng)" when `why` is `condition`. What each condition read is in the run's own panel. A condition that was changed makes `changed` true with no work: it is in the snapshot's workflow.

### 16.10 Tasks

| Task | Owner | Size, tier | Files | Covers | After |
| ---- | ----- | ---------- | ----- | ------ | ----- |
| **K1** The record, its writes and its readers | rust | L, **critical**, security | `host_proto/workflow.rs`, `host_proto/graph.rs`, `host_proto/task.rs`, `host_proto/msg.rs`, `host_proto/tests.rs`, `host/graph.rs`, `host/workflow.rs`, `host/store.rs`, `host/store/graphs.rs` (new), `host/store/workflow_uses.rs`, `host/tasks.rs`, `host/tasks/workflows.rs`, `host/tasks/agent_defs.rs`, `host/tasks/monitors.rs`, `host/tasks/column_rules.rs`, `host/tasks/workflow_uses.rs`, `host/tasks/api.rs`, `host/tasks/phone.rs`, `host/tasks/phone_ops.rs`, `host/roles.rs`, `host/server.rs`, `host/tests.rs`, `host/tasks/graphs_tests.rs` (new), `host/tasks/agent_defs_tests.rs`, `host/tasks/agent_runs_tests.rs`, `host/tasks/workflow_uses_tests.rs`; and one line in the files the exception below names | AC3, AC5, AC6, AC30 (types), AC33, AC35 (save), AC38, AC65, AC67, AC68, AC69 (the read) | the answers |
| **K2** The engine | rust | L, **critical**, security | `host/tasks/engine.rs`, `host/tasks/engine/conditions.rs` (new), `host/tasks/engine/stage_checks.rs` (only what the job of a check fact shares with it), `host/tasks/check_runs.rs` (`Unmet.causes`), `host/tasks/check_runs_tests.rs`, `host/tasks/engine_tests.rs` (`mod`), `host/tasks/engine_tests/condition_tests.rs` (new), `host/run_nodes.rs`, `host/run_nodes_tests.rs`, `host_proto/run_nodes.rs`, `host/tasks/run_nodes.rs`, `host/tasks/phone_web.rs`, `phone-web/app.js` | AC30 to AC32, AC34 to AC37, AC62, AC69 | K1 |
| **K3** The Desktop's forward (Đổi 2026-12-30: it reads `graph.list` one workflow at a time, 17.8) | rust | S, standard | `pty_host.rs`, `lib.rs` | AC29, AC38 | K1 |
| **K4** The editor and the host's copy | frontend | L, standard | `docs/ui-sandbox/` (the draft first), `src/lib/condition.ts` and its `.check.ts` (new), `package.json`, `src/lib/framework.ts`, `src/lib/workflows.ts`, `src/lib/workflowPut.ts` and their `.check.ts`, `src/components/StageEditor.tsx`, `src/components/WorkflowCanvas.tsx`, `src/components/settings/FrameworkPanel.tsx`, `src/components/settings/HostCopy.tsx`, `src/components/RunWorkflowDialog.tsx`, `src/lib/en.ts` (every word of this section, for K5 too) | AC29, AC30 (the screen's word), P1 | the answers; from 16.1 and 16.4 with the mocked host, beside K1. In the app it works when K3 is on `main` |
| **K5** The run's pages | frontend | M, standard | `src/lib/runGraph.ts` and its check, `src/lib/tasks.ts`, `src/components/RunNodePanel.tsx`, `src/components/RunCompare.tsx`, `src/components/WorkflowRunsView.tsx`, `src/components/StageChecks.tsx` (`PassedOverNote`), `src/components/PushGateDialog.tsx`, `src/components/HostTasksView.tsx` | AC31, AC32, AC69 | K4's first commit: `condition.ts`, `workflows.ts`, `en.ts` |
| **K6** The page's tests | qa | M, standard | `e2e/stage-condition.spec.ts` (new), `e2e/mock.ts`, `e2e/phone-web.spec.ts` | AC29, AC31, AC32, AC69, P1 | beside K4 and K5 |
| **SR** | security | | read only: the code, by the list below | | K1, K2 |
| **CR** | code review | | read only | all | each |
| **E** | EM | S | the wording below with the analyst, `PLAN.md` section 6 (16.1), `HANDOFF.md`, `docs/frd/`, the design frames, the release note of step 44 | | K5 |

Rust paths are under `src-tauri/src/`, but for `phone-web/`, which is under `src-tauri/`.

- **No file is in two tasks, with one exception,** which K1 needs to compile: a new field is one more line wherever a `Stage` (about 28 files, mostly tests), a `RunStage` or a `Gate` is built, and `engine.rs` reads a start by `workflow_held`. Among those files `engine.rs`, `engine/stage_checks.rs`, `engine_tests.rs` and `run_nodes_tests.rs` are K2's afterwards, and `pty_host.rs` is K3's. That is safe only because K2 and K3 start when K1 is on `main`. The two may go side by side.
- **K1 in three commits:** (1) the field, `condition: None`, `validate_stages` and the rules, with nothing that can save one; (2) step 44, `graphs.rs`, `apart`, `workflows_held`, the refusals, `wfstage_condition` and the reads for `RunStage`, the count of a run and `Gate`; (3) `workflow_held` and its callers, the hash, the put, the delete, `graph.list`, `graph.get`, the cap. **No host is released between (2) and the end of K2:** K1 can save a condition that no engine evaluates.
- A name of the workflow uses may stand only in the files of `USE_FILES` (12.9).
- V5-7 changes the engine and the editor too, so it starts after K5.

| Criterion | Test (named as a sentence) | File |
| --------- | --- | ---- |
| AC3, AC38 | the old types read `workflow.list` and `.get` before and after a condition is saved: the workflow is gone from the list and every other one is byte for byte the same; the exact list of caps has one more | `host/tests.rs` |
| AC5 | each fact of a condition refuses an unknown field, a `command` and an unknown word; a node refuses `condition` | `host/graph.rs` |
| AC6 | as 12.9; and a run from before reads with no condition | `host/store/graphs.rs` |
| AC29 | the four kinds show the sentence and no field; the dialog says AC29's words once, before the first condition; a host without the cap is offered none; a copied workflow names its own stages and steps | `e2e/stage-condition.spec.ts`, `workflowPut.check.ts`, `condition.check.ts` |
| AC30 | one for each fact: both words of a stage, both counts at the limit with two steps added up and with one step, and a check | `condition_tests.rs` |
| AC30 (a check) | a table with a row for each word of 16.6, and each row with `is: passed` and `is: not_passed`: the three of "not passed" decide, every missing one runs the stage both ways and is stored with its cause; a word nobody knows is missing; a void list and changed content, both `stale` for `check.unmet`, give different results here, and `check.unmet` answers as before | `condition_tests.rs`; the causes in `check_runs_tests.rs` |
| AC30 (findings) | a step with no answer and one whose answer does not fit, alone and beside a step with findings: missing with its cause, the stage runs with `less_than` and `at_least` alike, and no count is stored; an empty list of findings is a count of 0; a read error of the store makes the stage wait | `condition_tests.rs` |
| AC31 | a condition is evaluated once: a pass that comes again reads the stored result; a waiting result gate comes first; the numbers are in `wfrun.nodes` | `condition_tests.rs`; the panel in the e2e file |
| AC32 | a table: false first, in the middle, last, twice in a row and everywhere; a step in parallel; a failure before it skips it with the old reason and fails the run | `condition_tests.rs` |
| AC33, AC35 | a table of the refusals at the put, also for an approval added to a stage that has a condition; the same table, every rule of 16.2 and not the four kinds alone, again at a start, with the stored record changed by SQL, and at "Chạy tiếp", with the run's snapshot changed by SQL | `host/graph.rs`, `graphs_tests.rs`, `condition_tests.rs` |
| AC34 | two runs with other words in their findings give the same stored result; the canary is not in the column, an event or `wfrun.nodes` | `condition_tests.rs` |
| AC36 | after one and after two passed-over stages, after a manual stage, and with none that ran | `condition_tests.rs` |
| AC37 | the condition held, the stage failed, the facts are others: "Chạy tiếp" runs it and the stored result is the same; a passed-over stage before it stays | `condition_tests.rs` |
| AC62 | the types from before read a run with a passed-over stage as skipped, with its note | `host_proto/tests.rs`, `condition_tests.rs` |
| AC65 | a condition that comes, changes and goes voids a monitor rule and a column rule each time; the last of the three also where the stages are the approved ones again; the approval covers it after that | `agent_defs_tests.rs`, `graphs_tests.rs` |
| AC67, AC68 | as 12.9, with a start, a rule and a use that name a graph now working; a graph that loses a check writes its audit row; an extension's workflow gets no condition; a row this host cannot read is deleted | `graphs_tests.rs`, `workflow_uses_tests.rs` |
| AC69 | the three gates name a passed-over stage; an approval in between ends it, the approval of a result and a push with nothing to push do not; the phone's answer has it | `condition_tests.rs`; the four places in `e2e/stage-condition.spec.ts` and `e2e/phone-web.spec.ts` |
| P1 | 201 nodes are refused and 200 are not; the editor names the number | `host/graph.rs`, the e2e file |
| 16.4 | the merged list, `forbidden` for the graphs, the put to a host without the cap sends no frame, the hand-over leaves the workflow out | `pty_host.rs` |

Checks: `scripts/rust-test.sh --lib <graph|graphs_tests|agent_defs|workflow|store|roles|host_proto|host::tests>` for K1, `--lib <condition_tests|check_runs|engine|run_nodes|phone_web>` for K2, `--lib pty_host` for K3; clippy with `--all-targets` and for `iketerm-host`; `npx tsc --noEmit` and the checks of the touched libs; `npx playwright test e2e/stage-condition.spec.ts --workers=1`. CI runs the three systems; nothing here differs by system.

**`security-reviewer` read this design on 2026-12-30: GO, with three conditions,** which are written in: every rule of a condition is asked again by `run_ctx` (16.2); a check with no usable result is missing, each cause by its name (16.6); a step with no answer that fits is missing, never zero (16.6). It reads these again in the code of K1 and K2:

1. 16.1, the reversal, and that no stage chain, extension, import or bundle can bring a condition in.
2. `conditions_ok` at the save, at a start and at "Chạy tiếp".
3. 16.5: the hash with the kind of the record, and the three lists (phone page, bot, API) that now name graphs.
4. The put that changes the kind: the transaction, the audit row, the extension's workflow, the sentence for an old Desktop.
5. What a condition reads: a check counts by `checks_unmet` and its causes, and starts nothing; a missing fact runs the stage.
6. AC69: the rule for where the search ends. Known limit: an older Desktop connected to a newer host can decide a gate and does not show the line; its list of the run shows the stage as "Đã bỏ qua", with the note.

| Risk | Control |
| ---- | ------- |
| An agent reports no findings and so skips a review | it is the agent's own report, and the screen says so (AC30); the approval after it names the skipped stage (AC69); approvals, pushes and checks take no condition (AC35) |
| A reader of "succeeded" that forgets "passed over" | the three places of 16.6; the table of AC32 has the first, the last and two in a row |
| Step 44 is one way | one step for both parts, a backup, the release note |
| The check fact measures a large folder | off the pass, once for a stage; not measured, K2 prints the time |
| `Stage` with a condition in a stage chain | one rule in `validate_workflow`; every writer goes through it |

**Wording to correct with the answers:** AC5 (the condition is a field of the stage, not of a node), AC29 (the question stands at "Lưu lên host", 16.8), AC30 (a severity means "or graver"; which round is counted; a fact that is not there), AC30 and AC33 ("a named earlier node" is a stage, or a step of it), AC69 (the approval of a result does not end the search).

**Out of scope:** several conditions for one stage; a condition on a step; whether a push went out; a condition on time, cost or a branch; evaluating conditions in a Claude tab; changing the condition of a run that goes.

### 16.11 For the PM: three questions before anybody builds

**1. Điều kiện theo một kiểm tra lấy kết quả ở đâu?**

- (a) Kết quả đang có. Host xem kiểm tra đó có đang "Đạt" với đúng mã hiện tại không, và không tự chạy gì. **Khuyến nghị:** ít việc, không thêm chỗ nào tự chạy lệnh. Mã đã đổi từ lần kiểm tra trước thì tính là chưa đạt.
- (b) Chưa có kết quả mới thì host chạy kiểm tra trước rồi mới xét. Luôn có câu trả lời đúng lúc, nhưng lần chạy phải chờ, và thêm một chỗ host tự chạy lệnh.

**2. Khi không có số liệu để xét thì sao?** Ví dụ: giai đoạn được hỏi đã bị bỏ qua hoặc không có câu trả lời đọc được; kiểm tra chưa chạy, đang chạy dở, bị dừng, hoặc danh sách kiểm tra chưa được duyệt. (Kiểm tra hỏng, quá giờ, hoặc mã đã đổi từ lần kiểm tra trước thì có số liệu: là "chưa đạt".)

- (a) Giai đoạn vẫn chạy, và sơ đồ ghi rõ là không có số liệu và vì sao. **Khuyến nghị:** không bao giờ mất một bước xem lại chỉ vì thiếu số.
- (b) Giai đoạn bị bỏ qua. Đỡ tốn hơn, nhưng một bước cần thiết có thể mất đi mà không phải do bạn định thế.

**3. "Số lỗi" của một giai đoạn có vòng sửa là số nào?**

- (a) Lỗi còn lại ở vòng cuối. **Khuyến nghị:** nói đúng tình trạng của mã lúc đó. Với giai đoạn có vòng sửa, lỗi chặn và cao khi ấy luôn là 0, và trình sửa nói rõ điều này.
- (b) Mọi lỗi đã nêu qua các vòng. Đặt được "lần xem đầu có lỗi nặng thì xem lại lần nữa", nhưng một lỗi nêu ở hai vòng tính hai lần, và lỗi đã sửa vẫn tính.

**What another answer than (a) changes in this section:**

| Answer | Changes |
| ------ | ------- |
| 1 b | K2 asks for the check as a stage with required checks does and waits for it, with its fence, its limit and the kill switch by who started the run; security reads that design first; a waiting state for the screen in K5 |
| 2 b | one line of 16.6, one sentence of 16.9 and the tests of AC30. AC69 then matters more: the approval must say that there was no figure |
| 3 b | the count of 16.6 goes over all rounds, the hint about the fix loop in 16.8 goes, and one test more |

## 17. V5-7: the design (architect, 2026-12-30)

Read from the branch at `c5493c6f`, before the engine evaluated the condition of a stage (K2 of 16.10, there since); `launch_task` has the same signature at `7d91f6d1`. Nothing was run. It covers AC39 to AC52, AC63, AC64 and AC70 to AC72. `security-reviewer` read this section on 2026-12-30: GO with four conditions, which are written in (17.5: what an attempt started has ended before every retry, and `fenced` is the adapter's own reading; 17.7: who a run counts as started by, everywhere; the job on Windows). It read 17.5 and 17.7 again the same day: GO with two more conditions, written in too (17.5: what holds a `Yes`, and the start of a run on Windows). The measurement M0 is done for macOS and for the cgroup of Linux, and security's GO on it has four conditions, written into 17.5: what a `Yes` claims, the three helpers that are left out, the check at the host's start, and the reaper on Linux. **The PM answered the two questions of 17.12 on 2026-12-30, so the building may start: R0a first (17.10). The retry is offered system by system: macOS with R0a, Windows and Linux each when its own part has its proof.** R1 and what follows it wait for K2 to K5 of V5-6; at `7d91f6d1` their commits are on the branch, and the EM says when they are done.

**Built (Đổi 2026-12-31, IKE-506; on `main` at `fa93c01a` and `9b8f8242`, tried with a real `claude`).** Block A is built, on **macOS only**; 17.13 lists what stands and what is later. In short: **Windows and Linux** have no retry yet (R0b and R0c, IKE-508): there the cap `retries` is not listed and the editor says why. **Block B** (17.7, R4, R5) is **later**: after a restart a run that waited ends as "the host restarted" and is pressed on by hand with "Chạy tiếp". Two more things were built that this section did not name: `ImportedOk.left` (17.8) and the cost line on the approvals (17.9).

**In short:** an agent step may hold a policy: how many more times, and how long to wait. When its lần chạy ends "Hỏng", the engine stores one short row and the step waits. When the time is over, and the host has confirmed that everything that descends from the attempt before has ended, the step starts again through the one way every step starts, in the same Task, the same folder and with the same prompt. What is not confirmed is not tried again. One store step, 45, with a floor. The work is two blocks: **A**, a retry while the host lives, with that confirmation in it, and **B**, what goes on by itself after a restart. A can be released without B.

### 17.1 Where the policy lives

| Option | For | Against |
| ------ | --- | ------- |
| **A. `retry` on `WorkflowStep` and on the `agent` `GraphNode` (taken)** | the shape of 16.1: the write, the hash (AC65), the snapshot, "Chạy tiếp", the comparison and the editor carry it by themselves; the criteria speak of a node | about 60 places in 24 files, nearly all tests, get the line `retry: None` |
| B. one policy for a stage, for all its steps | fewer fields in the editor | AC64 has two steps side by side of which one has none; a costly step and a cheap one would share a number |
| C. a policy on the Role | one place for every workflow | a Role has no hash of its own in a run, and one change would touch workflows that were approved |

```rust
#[serde(deny_unknown_fields)]
pub struct Retry { pub extra: u32, pub wait: u32 }   // extra 1 to 3, wait 0 to 600, in seconds
// WorkflowStep, GraphNode: #[serde(default, skip_serializing_if = "Option::is_none")] pub retry: Option<Retry>
```

```ts
export type Retry = { extra: number; wait: number }; // on a step: retry?: Retry
```

`pub fn retries_ok(stages: &[Stage]) -> Result<(), String>` in `host/workflow.rs`, beside `conditions_ok`, is asked at the same two places: `validate_graph` and `run_ctx`. So a record or a snapshot that was changed under the host starts nothing.

| Rule | Criterion |
| ---- | --------- |
| `extra` is 1 to 3 and `wait` is 0 to 600; the sentence has the limit | AC39 |
| no step of a manual stage has one | AC51 |
| on a node that is not `agent`: "Kiểm tra không tự thử lại: bấm \"Chạy lại\"." for `check`, "chỉ bước agent tự thử lại" for the others (`validate_graph`, before the shape rule) | AC51 |
| a stage chain has none: `takes_no_condition` asks for both, and its sentence names both | AC38 |

- A step of a stage with an approval, a push or required checks **may** have one: all three come after the steps (17.4).
- **The fixer and the check fixer have none.** AC39 says an agent node, and a fixer that fails ends the run as today. The row `retry` of 14.2 is corrected to `agent` alone.
- More than 200 nodes: no policy (P1). The policy makes a workflow a graph, so `validate_graph` counts it already.

### 17.2 What is tried again

The engine asks this **of the newest lần chạy of the Task**, not of the Task, whose one word "Hỏng" covers several ends.

| End of the lần chạy | Tried again |
| ------------------- | ----------- |
| `failed`: the agent ended with an error, or ended without an answer | yes |
| `failed` at a limit of its own (turns, money, time), or because the sign-in has ended | no (question 2) |
| `lost` | only after a restart (block B); in block A the run fails as today |
| `cancelled`, `limit_reached` | no |
| `succeeded` with an answer that does not fit | no: the lần chạy did not fail, and its answer is read as today |
| a start that the host or the adapter refused (the ceiling, the definition, the Việc, a missing program, no fence) | no: nothing ran, and the cause stays |

- **The last row is one rule:** `Launch::Failed` ends the step, always. A refusal of the adapter leaves a lần chạy `failed` behind; without the rule it would read as an attempt and be tried again.
- The failures of the second row have fixed texts in `runtime/claude.rs`. `pub fn again_helps(failure: &str) -> bool` stands beside those texts and knows them; a test takes every text the file can write. A text it does not know is tried again.
- **Two caps, counted from the store** (AC49): `extra` for the step in this round, and 10 for the run over its whole life, with the retries that wait counted in. "Chạy tiếp" does not give the 10 back. Past the 10 the note reads "Đã hết 10 lần tự thử lại của lần chạy này."
- **Where the engine asks.** `stage_pass` has two places that turn a failed Task into a failed step: the loop at its start, and the look right after `Launch::Started`. Both go through one function in the new `engine/retries.rs`. AC42's adapter, which fails at once, comes by the second.

### 17.3 The store: step 45

```sql
ALTER TABLE executions ADD COLUMN retry INTEGER;
ALTER TABLE executions ADD COLUMN gone INTEGER;
ALTER TABLE wf_run_steps ADD COLUMN retry_wait TEXT;
ALTER TABLE wf_runs ADD COLUMN restarted INTEGER NOT NULL DEFAULT 0;
INSERT INTO store_floor VALUES (45, 45);
```

- **`executions.gone`:** 1 when the host has confirmed that everything that descends from this lần chạy has ended (17.5); `NULL` means not confirmed. It is final and is written by `execution_gone_set(id)` alone. It stands on the lần chạy, as `fenced` does, so the wait keeps the five facts of AC71 and a new host does not have to ask again. *Not taken:* the answer in memory only (a wait that a restart meets could then never go on); a wait that is written only after the answer (a crash in between would lose the retry).
- **`wf_runs.restarted`:** 1 for a run that went on by itself after a restart (17.7). Only block B reads and writes it. It is in this step because a step that was released is never changed, and a second one would be a second floor.
- **`executions.retry`:** `NULL` for a start that a person or the run itself made; 1, 2 or 3 for the automatic retry of that number. The attempts used are the number on the newest lần chạy, so a "Chạy tiếp" starts again from 1 (AC50) and a new round, which has a Task of its own, does too (AC49), with nothing to reset. The run's 10 are the rows of its Tasks that are not `NULL`.
- **`wf_run_steps.retry_wait`** is the wait: `{"attempt":2,"after":"failed","at":"2026-12-30T08:00:30.000Z"}`, where `attempt` is the lần chạy that comes. Run, stage and step are the key of the row. Nothing else is in it (AC71).
- **The state of the step stays `running`** (AC62: an older client reads "Đang chạy"). Only `running` can hold a wait: `wfstep_set` sets it to `NULL` with every other state, so an end, a cancel, a kill switch and a skip all clear it in the write they make today.
- **A wait is void** when the newest lần chạy of the Task is not `attempt - 1`: it is cleared, and the Task says where the step stands.
- **The floor is needed.** A host that knows 44 steps refuses the unknown field `retry` in a stored graph, ends a run that waits as one it lost, and does not count what the start of a retry counts (the rule above `MIGRATIONS`). One way, as step 44: `host.db is version 45, newer than this host knows (44): it needs a host that knows 45 steps; update ikeTerm`. When V5-6 and V5-7 come in one release, there is one backup and one line in the release note.
- **`running_rows` of `store/places.rs` leaves out a row whose wait fits** (its `attempt` is one more than the newest lần chạy), so a wait that was left behind by mistake hides nothing. Today a step that reads `running` with no lần chạy going means "ended, and no pass has read it", and it holds back its siblings and its run. A step that waits was read. Without this line two siblings that wait hold each other for ever, and with a run limit a retry holds itself.

The writes, all in `store.rs`:

```rust
/// Writes the wait, only while the run and the step are `running`, the newest lần chạy is `attempt - 1` and the run has less than 10
/// automatic retries, those that wait counted. False: nothing was written.
pub(in crate::host) fn wfstep_wait(&self, run: &str, stage: &str, step: &str, w: &RetryWait) -> Result<bool, String>;

/// One more argument of `execution_create_as`. In its one transaction: the wait is there and fits, else `RETRY_VOID`; the newest lần chạy
/// has `gone = 1`, else `RETRY_UNSURE`; the caps are counted again; the stop is read for `by` (`refuse_in`); then the lần chạy with its
/// number, the wait set to NULL, the audit row. `by` is who the start counts as (17.7), not what the row shows.
pub(in crate::host) struct RetryStart<'a> { pub run: &'a str, pub stage: &'a str, pub step: &'a str, pub number: u32, pub by: &'a str, pub signer: &'a Signer }

/// The host has confirmed that everything that descends from this lần chạy has ended.
pub(in crate::host) fn execution_gone_set(&self, id: &str) -> Result<(), String>;
```

`RETRY_VOID` is a hold, as `STEP_UNREAD` is: the pass ends, another one is asked for, and it reads what stands there now (a cancel, or a lần chạy that somebody else started). A cap that is full in the insert ends the step, and so does `RETRY_UNSURE`, with the sentence of AC70. So "confirmed before every retry" is held by the one write that makes a retry, whatever the engine believes.

So a crash leaves either the wait or the lần chạy, never both and never neither, and a lần chạy that was written counts even when its process never came (AC48).

**The audit row** (AC47): kind `wfrun.retried` (new in the list of `audit.rs`), target kind `run_node` with `<run>:<stage>:<step>`, the Task, the new lần chạy, `rev_before` and `rev_after` as the two attempts, from the last outcome to `running`, the actor of `decided_by`, and the outcome word `restarted` when a restart came before. No text.

### 17.4 What an attempt does not do twice

| Thing | Why not |
| ----- | ------- |
| The Task, its prompt, `{{prev}}`, the skills | made once for a step and a round; a retry is a new lần chạy of that Task |
| The folder, a worktree, a branch | belong to the run; the start of a step makes none. Nothing is reset, cleaned or stashed (AC72) |
| Approval, push, checks, the fixer | come after every step of the stage has succeeded; the stage has not got there |
| An approval that was given | stands before the stage, and `enter_stage` is behind it; an `after_result` approval is asked only of a lần chạy that succeeded |
| The condition of the stage | stored once (AC31, AC37) |
| Sub-tasks and notes an agent proposes | taken from a lần chạy that succeeded only |
| Checks after the work | asked once, when the run is done |

**What the host cannot take back** is what the agent did itself: files, a commit, a push or a message its tools allowed. The attempt is told, by `append_system_prompt` (never in the prompt, which the panel shows), after the words for sub-tasks when there are any: `An earlier attempt at this step ended before it was done. It may have changed files in this folder, made commits or sent something out. Look at what is there before you go on, and do not do again what is done.` The failure of the attempt before is not quoted: it can hold an agent's words.

The checks of the folder's git and of its settings are part of every start of the adapter, so a retry gets them with no code of its own.

### 17.5 The start of a retry: what must have ended, and the fence

A retry goes through `launch_task` and `start_run` (11.3), so the state of the Việc, the ceiling, the definition, the Grant, the run limit and the switch are asked again. `start_run` gets one argument more:

```rust
/// `track`: the step has a policy, so what its agent starts is followed. Set for its first attempt too.
pub(super) struct StepStart<'a> { pub track: bool, pub retry: Option<Again<'a>> }
pub(super) struct Again<'a> { pub at: RetryStart<'a>, pub must_fence: bool }
```

**What the attempt before started has ended (AC70), before every retry** (Đổi 2026-12-30, security's first condition). The rule: a retry starts only after a `Yes`.

**A `Yes` claims one thing and no more: everything that descends from the attempt has ended** (Đổi 2026-12-30, security's read of M0). That is the agent, what it started, what those started, and so on, in whatever process group or session it is. Work that was handed to a program that ran already (a build daemon, tmux, a service of the system) is outside, as it is for "Chạy tiếp" today. The editor says so (17.9).

Two things make it. The adapter follows a run with a policy, to end what descends from it when that run ends "Hỏng". And what holds the answer is something the system keeps, one on each: the coalition on macOS, a job object on Windows, a small process above the agent on Linux. The retry is offered system by system, on each when its own proof is there. The adapter says one of three things:

```rust
/// What an adapter knows of the processes of a run that has ended. Asking looks again and ends what is known to be the run's.
/// `NotYet` has the number of one process that blocks the answer and is not known to be the run's, when there is one.
pub enum Gone { Yes, NotYet { other: Option<u32> }, NotSure }

// RuntimeAdapter; `Registry` has both by the kind, and an unknown kind is NotSure and false
fn gone(&self, _execution: &str) -> Gone { Gone::NotSure }
/// Whether this system can give a `Yes` at all. Settled once for the process, before the host listens.
fn confirms_ends(&self) -> bool { false }
// RunRequest, set only by the host's own start path
pub track: bool,
// RunEvent, said once by each start, headless and interactive, beside `EnvDropped`
Fence { held: bool },
```

| System | Followed while the agent runs | Ended when the run ends "Hỏng" | `Yes` |
| ------ | ----------------------------- | ------------------------------ | ----- |
| macOS | every 2 s, and when the agent's last line comes: all that is below the agent or below something already known, and all in a group one of these leads, each with its number and start time (the walk of `strays_of`, never this host or what it runs under). A list only grows, so what is known stays known when its parent ends | the agent's group, then each known process that still has its number and start time; then a new list, until nothing is left or 5 s are over, as a check waits for its own (`settle`) | the last list could be read, and so could the mark of the host and of each process that would be an orphan and started after the run; no known process and no member of a known group is in it, and there is no **orphan with the host's mark that started after the run** |
| Windows | a job object for each run, followed or not | with `track` only: `TerminateJobObject` | the run is in a job of its own, and the job has no process (`Job::empty`) |
| Linux | by a small process of the host's, the **reaper**, that stands above the agent and takes in all that descends from it (`PR_SET_CHILD_SUBREAPER`); no list and no looks | the host tells the reaper, which ends all that is below it and waits for it | the reaper ended with the exit code that is kept for "no child left" |

- **An orphan** (macOS; Đổi 2026-12-30, security's second read) is a process whose parent is the first process of the system, or stands outside the host's coalition (a parent whose mark cannot be read counts as outside). One that was not there when the run began blocks the `Yes`, whoever leads its group. "Not there" is asked of a list taken just before the start; a new host, which has no such list, compares start times, and the same second counts as after. **The host that asks, what it runs under and what is below it are never orphans** (as in `strays_of`), also for a host that started later than the run. It is never ended, since it may be the owner's or another run's. This rule, and not the list above it, is what a `Yes` rests on; the list is what may be ended.
- **macOS: the coalition.** `proc_pidinfo` with flavor 20 (`PROC_PIDCOALITIONINFO`) gives the coalition of a process. Measured on macOS 27.3 (M0): all that descends from an agent keeps it, and reading it needs no new right. This is the system mark; the mark of 17.7, that a run went on after a restart, is another thing. A mark that has to be read (the last column of the table) and cannot be is `NotSure`, while that process is still there.
- **It is not a documented call, so the host checks it each time it starts** (Đổi 2026-12-30, security's third condition of M0). `confirms_ends` is true only when all four hold, and false otherwise, also when the check is not done in 2 s:
  1. the answer has exactly the size of its record;
  2. the id of the host is not zero;
  3. a detached child has the host's id. It is a program of the system that does nothing but wait, started in a session of its own through a shell that ends at once, so that the first process is its parent; the host ends it after the check, by its number and start time;
  4. the first process of the system has another id.

  The result is kept for the life of the process. False means that no retry starts and none is offered, until a start of the host finds it true. One test asks for true on the macOS of CI, so a system that changed the call shows as a red build.
- **Linux: the reaper** (Đổi 2026-12-31; first 2026-12-30, security's fourth condition of M0). It is the program of the host itself, started with the word `--reap-run`, as the hook and the voice decoder are with theirs; both binaries know the word. It works only for a process that its host started with the socket below, and is refused otherwise. *Not taken:* the cgroup, which says where a process is and not what it descends from.
  - **Who has which number.** The reaper and the agent each lead a session of their own. All that the host signals today (the steps of a stop, the end of the group) goes to the agent's group and never to the reaper, and the note holds the agent's number.
  - **One socket pair, which the agent does not get** (Đổi 2026-12-31; before, two pipes). The reaper writes `ready`. The host answers `go` with the agent's program, arguments, folder and environment, so none of these are in the reaper's own command line or environment; of the host's variables the reaper has the library path at most. Then the reaper writes `agent <number>`, or `failed <error number>` when the program cannot start, and later `ended <code>` when the agent has ended: its exit code, or `none` when it has no code of its own (a signal ended it). The host's last word is `end` when the run ended "Hỏng", `leave` in every other case. The reaper says `ended` before it collects the agent, and collects it only after the host's last word, so the agent's number is still its own while the host ends its group.
  - **The agent starts once** (Đổi 2026-12-31). The reaper starts it only when it has read all of `go`; a socket that closes before that starts nothing. When the reaper does not start, or `ready` is not there in 5 s, the host ends the reaper and collects it, and only then the run starts as today: once, `NotSure`, and never tried again. After `go` nothing is started a second time: a failure is an error of the start.
  - **The answer is how the reaper ends** (Đổi 2026-12-31; before, the line `none`). After `end` it ends what is below it until the system says that it has no child left, of any kind, and only then exits with one number that is kept for this: `Yes`. The host takes that number only from a reaper that ended by itself and to which it had said `end`. It reads it as the parent of the reaper, so only while it lives; a new host has the note of 17.7. Until then `NotYet`. When children are left 5 minutes after `end`, the reaper exits with another number. After `leave` it goes at once, so a server that a successful step started lives on as today.
  - **A stop does not need the reaper** (Đổi 2026-12-31). The host holds a handle of the agent (`pidfd`), which names that one process for as long as it is held, and can end the agent and see its end through it. The agent's group is signalled only while the reaper lives, since the number is surely the agent's only then. A system without such handles (a kernel before 5.3) is not offered the retry, and a run there starts and stops as today.
  - **When the host is gone,** the socket closes: the reaper ends all that is below it, for at most 5 minutes, and goes. So the reaper does not end with the host: the signal it asks for at the end of its parent (`PR_SET_PDEATHSIG`) is `SIGCONT`, which only wakes a reaper that was stopped, and it then does the same (Đổi 2026-12-31). The agent is tied to the reaper by the same call with `SIGKILL`, and ends with it. The system binds that signal to the thread that started the agent, so the reaper starts the agent from its main thread, which lives as long as the reaper; the agent looks once more, after it has set the signal, that the reaper is still its parent.
  - **Every other end of the reaper: `NotSure`.** Each wait of the host for the reaper has a limit. A reaper that does not answer within it is ended by the host, and the host collects the reaper in every case.
  - One function makes the command of the reaper. It names the program that the host runs from (`/proc/self/exe`), so the two are the same version also after an update. In a test build that is the test binary and a helper test in it, as `command_run_tests.rs` starts its own; the word in the two command lines has a test in `lib.rs`.
  - **Measured** 2026-12-31 on Ubuntu 24.04 (arm64, an ordinary user): what has a session of its own, what lost its parent and what is in a process namespace of its own stays below the reaper, and nothing is called ended while it lives. A program of another user, which the reaper may not end, keeps the answer at `NotYet`, so the step is not tried again. Not measured: WSL.
  - Only a run with `track` has one, and only where the retry is offered. `confirms_ends` is **false on Linux until the tests of R0c have passed in CI, the app was tried on a Linux machine and security has read both.** From then on the host also checks it once each time it starts, in at most 10 s: the system has the handles, the reaper takes in a program that lost its parent, gives no answer while that program lives, and gives the answer when it has ended. A check that fails is false, and the retry is not offered there.
- **Windows** (Đổi 2026-12-31): R0b is on `main`. Each run has a job of its own, which says when all that is in it has ended. The retry is **not offered there yet**: `confirms_ends` answers false until a later change turns it on.
- **What else has the host's mark, on macOS.** The coalition is that of whoever started the host: the app, when the app did, and the host's own when it starts at the login. In it are the app and its helpers, the terminals with all the owner runs in them, other runs, and the checks.
  - A shell in a terminal, a check and another run stand below the host, so they are no orphans and block nothing. What was there before the run began blocks nothing either, so a program the owner left in the background holds at most the retry of a run that began before it, and never the next one.
  - The rest does block: a program that the owner, a check or another run left in the background while the run went on. It holds this one retry until it ends or the 60 s are over.
  - **Three helpers of the app are left out, and nothing else** (Đổi 2026-12-30, security's second condition of M0): the GPU, WebContent and Networking processes of WebKit, which the system starts for a window of the app. One is left out only when its parent is the first process **and** the path that the kernel reports for it (`proc_pidpath`) is, letter for letter, one of three constants on the system volume, which nobody can write to. Never by a name, an argument or the process that is responsible for it, and never all of `/System`. R0a reads the three paths from the kernel, not from memory, and security sees them in its diff. A macOS that has them elsewhere, a path that cannot be read, and every other helper go on blocking.
- **What the app says then.** When such an orphan is what is left: "Còn chương trình chạy nền mở từ ikeTerm sau khi bước bắt đầu (số tiến trình {n}): không tự thử lại. Tắt chương trình đó rồi bấm \"Chạy tiếp\"." In every other case the sentence of AC70. Only the number is given: a name can be an agent's words.
- **`NotYet`:** something known, or such an orphan, is still there; something is in the job; the reaper has not ended. **`NotSure`:** the list or a mark cannot be read, or the adapter does not know the run (it was not followed, it is in no job of its own, its reaper ended without the answer, its thread ended without a word, another host started it).
- **A system that gives no honest `Yes` is not offered the retry.** The host lists the cap `retries` only where `confirms_ends` of Claude is true, as `checks.run` is listed only where checks run; `workflow.put` refuses a policy there with "Máy này không xác nhận được chương trình cũ đã dừng nên không tự thử lại được.", and the editor shows the same (17.9). The engine asks `confirms_ends` of the runtime of the run. A test sets the gate of the cap and the put by a setter of `Registry` that is there under `cfg(test)` only (R0a), so the tests of the engine and the wire run on the three systems from the first day; a debug build with the fake adapter asks Claude's as a release does. A step with a policy that is stored already starts as usual; when it fails no wait is written, and it ends "Hỏng" as a step with no policy does. An adapter that does not answer the question says `NotSure`, so its steps are never tried again.
- **The fake adapter** has no process, so it answers `Yes` for a run it was given with `track` and has ended, and `NotSure` for any other. It keeps those names in memory (`FakeAdapter` gets a map). A line of its script sets the answers of that run: `gone notyet <n>` is `NotYet` n times and then `Yes`, `gone never` is `NotYet` always, `gone other <n>` the same with that number, `gone notsure` is `NotSure`. Its `confirms_ends` is true.
- **What is used again:** `end_strays`, `processes` and `settle` of `command_run.rs`, as they are. `Process` gets its group. The looks come while the agent lives, since a retry follows an agent that ended by itself.
- **Cost.** One list serves every run that is followed: whoever asks within a second of the last one gets that one. Without a policy nothing is followed and no list is made. The marks are read only when the answer is asked, not at each look. Measured on macOS with about 540 processes (M0): one list 35 ms, one reading of all marks 1 ms.
- **Where the code is.** `host/runtime/claude/ends.rs` holds what is common, and `ends/macos.rs`, `ends/windows.rs` and `ends/linux.rs` one system each, with their tests beside them. `claude.rs` starts, stops and asks a headless run through this one surface, so the three systems are built apart:

```rust
/// Starts the program of `cmd` as this system does for a headless run: followed with `track`, else as today.
pub(super) fn start(cmd: Command, track: bool) -> std::io::Result<Agent>;
/// `RuntimeAdapter::confirms_ends` of Claude.
pub(super) fn confirms() -> bool;

impl Agent {
    /// For its three pipes only. On Linux with `track` it is the reaper's.
    pub(super) fn child(&mut self) -> &mut std::process::Child;
    /// The agent's own number: of its group, for a stop, and of the note.
    pub(super) fn number(&self) -> u32;
    /// `None`: it still runs. `Some(None)`: it ended by a signal, or its reaper is gone.
    pub(super) fn ended(&mut self) -> Option<Option<i32>>;
    /// While it runs: looks when a look is due. Does nothing where nothing is followed.
    pub(super) fn look(&mut self);
    /// The run is over; `failed`: the adapter's own outcome is `Failed`, the only end that 17.2 tries again while the host lives. Said once. Only then, and with `track`, is what descends from it ended.
    pub(super) fn over(&mut self, failed: bool);
    pub(super) fn gone(&mut self) -> Gone;
}
```

  The adapter keeps the `Agent` of a followed run that ended "Hỏng", by its lần chạy, until `Yes` or until nobody asks any more (the 60 s below).
- **What a run without "Hỏng" leaves stays as today:** a server that a step which succeeded started for the next one goes on. A step with a policy that fails has its programs ended also when no attempt is left; the editor says so (17.9).
- **Windows: every headless run gets a job of its own,** by `platform::spawn_in_job(cmd, true)`, as a check has. The program starts suspended and joins the job before it runs, so nothing is outside. The function answers only when the job was made, its kill limit was set and the program is in it. **A run for which this fails starts as today, under the one job of the whole host, which stays for that** (Đổi 2026-12-30, security's second read). It has no job of its own, so its answer is `NotSure` and it is never tried again. The program of the first try never ran: it is ended while it is suspended. A check stays strict: with no job it does not start. The job of a run that did not end "Hỏng" is kept while something is in it, and let go at a later start when it is empty, so a server lives on until the host ends, as today. `spawn_in_job` takes the caller's creation flags as one more argument, so a run keeps `CREATE_NEW_PROCESS_GROUP`; its two callers pass none.
- **Who asks, and when.** The timer thread of the run (below), under no lock: as soon as the wait is written, then every 5 s until `Yes`, and at most until 60 s after the retry was due. `Yes` is written on the lần chạy (17.3) and only then the retry can start. When the time is over without it: **no retry**, with one of the two sentences above, the step is "Hỏng" and the run fails. "Chạy tiếp" is there, as a press of a person, and asks nothing of this, as today.
- **What M0 left to R0:** Linux with the reaper was measured before R0c (above), Windows with the job by the tests of R0b. The marks of other users' processes can be read on macOS.

**The fence** (AC45) is decided in `launch_task`, before a lần chạy is made, from `executions.fenced` of the attempt before and one reading of `sandbox::run_state`:

| Attempt before | Fence now | Started by hand, no restart since | Not by hand, or a restart since |
| -------------- | --------- | --------------------------------- | ------------------------------- |
| fenced, or not known | yes | starts, `must_fence` | starts, `must_fence` |
| fenced, or not known | no | "Lần trước chạy có rào mà giờ không rào được: không tự thử lại." | the same |
| not fenced | yes | starts, fenced | starts, fenced |
| not fenced | no | starts | starts with the allow switch on, else "Máy này không rào được: không tự thử lại." |

- `must_fence` goes into the request too, so the adapter holds the same rule by its own reading at the start. A refusal there ends the step (17.2).
- **`executions.fenced` is what the adapter read for that start** (Đổi 2026-12-30, security's third condition). The adapter reads `run_state` once and builds the fence from it; it says that reading with `RunEvent::Fence`, and `run_event` writes it, as it writes `EnvDropped`. The host makes no second reading for the row, so the row and the run always agree.
- "Not known" is a lần chạy whose `fenced` is `NULL`: the host stopped between making it and hearing the adapter, or the adapter said nothing. The fake adapter says `held: false` unless its script says otherwise.
- **Windows** never fences, so only the last two columns of the last row happen there: a run started by hand tries again, any other run only with the allow switch. A step that ran fenced elsewhere cannot come to it: a store does not move between machines while a run goes.
- "By hand" in the table is asked of who the run counts as started by. In block A that is `decided_by`; block B adds the restart (17.7). `decided_by` of the lần chạy stays the run's (AC46).

**The key of the audit** is asked before `sched`, and a retry is the first row that is written inside a pass. So `engine_pass` first looks in memory whether a retry of this run is due, and only then asks `audit_signer(Class::Refused)`, under no lock of the engine; then it takes `sched`. A retry starts only in a pass that came with the key. The pass that writes a wait never starts it, not with a wait of 0 s either: it asks for another pass. Every way to a pass (the timer, the line of places, the end of a sibling) goes that way, so a step that has its turn does not lose it. While the record cannot be kept a retry is refused, as "Chạy tiếp" is, and the step ends with that sentence. A stop needs no usable key, as today.

**When it is due.** The due time lives in memory as an `Instant`, set when the wait is written and kept until the wait ends; the stored time is read only after a restart. So a clock that is moved changes nothing while the host lives. One thread for each run that has a wait asks the adapter for what the attempt before left (above), sleeps until the earliest retry, holds the host by a `Weak`, and asks for a pass; a pass that comes early, or before the answer, leaves the wait alone. The time a laptop sleeps may not count, and the wait is then longer.

**An idle host must not end in the middle of a wait.** `Host::any_running` counts a retry that has a timer, as it counts a waiting check (`checks_waiting`), and never while the host is stopping.

**Places and siblings:**

- A waiting step holds no place and is not counted in `going`, so another step of the stage, or another run, may start (AC43).
- Due with no place, or with `max_parallel` reached: it stays "Chờ thử lại", stands in the line, and starts at its turn (AC46).
- **AC64:** when a step ends for good, each sibling that waits becomes `failed` with "Không thử lại nữa: một bước khác của giai đoạn đã hỏng.", before the pass asks what still goes. A sibling that runs ends first, as today. When both have a policy, both wait.

### 17.6 What ends a wait

| Event | What happens |
| ----- | ------------ |
| The policy's `extra` or the run's 10 are used up | the step is "Hỏng" with the failure of the last attempt, the run fails, "Chạy tiếp" is there |
| "Dừng mọi việc tự động", run not by hand | the sweep ends the run as stopped, as today, and the wait goes with it. A run of a Việc is paused and not ended, as today; its retry starts after the owner lets things go on |
| the same, run by hand | nothing changes (block A); one that went on after a restart counts as not by hand, so it is the row above (17.7) |
| It is not confirmed that the attempt before has ended with all that descends from it | no retry: "Không chắc lần trước đã dừng hẳn: không tự thử lại.", the step is "Hỏng" and the run fails (17.5) |
| "Dừng" of the run | the run is cancelled; the wait is cleared; no retry can start, since the insert asks for the wait |
| The owner cancels the step's Task | `launch_task` refuses it, as today |
| The workflow or the policy is changed, or an approval is void | nothing: a run has its own snapshot |
| The host ends in order | the wait stays in the store; see 17.7. An agent that runs is cancelled by that end, and a cancelled one is not tried again |

**Cost.** Each attempt has the limits of the step again (turns, money, time), so a step with `extra` 3 can cost four times as much. The host has no ceiling on the money of a whole run; that is V9. V5-7 bounds the number of attempts, says the factor in the editor and shows the cost of each attempt and of the node. An attempt that was lost has no cost, and the node then reads "ít nhất".

**With a condition:** a condition reads what stands before its stage, and a stage ends once, so retries before it are not seen; the findings are those of the attempt that succeeded. A stage that a condition passed over starts no step. **With a fix loop:** a retry is inside a round and spends none. **With the checks of a stage:** they start after the steps.

### 17.7 After a restart (block B)

**Later (Đổi 2026-12-31): nothing of this subsection is built except what block A says here.** The column `wf_runs.restarted` is in step 45 and `acts_by` reads it, but no code writes it yet, so every run reads "not restarted". R4 (the note for the next host) and R5 (the runs that go on) are not started, and the design below stays as it was approved.

**In block A** a wait that is found when the host starts ends as today: `lose_run`, "the host restarted", and "Chạy tiếp". `lose_run` clears it.

**What a restart is.** An app that is updated or closed ends the host in order, and that cancels the agents that run. So `lost` with a policy comes only from a crash, a killed host or a machine that went off. A step that waits meets every kind of restart.

**Which run goes on.** In `reconcile_runs`, a running run with no memory of how its steps run is kept when, in the stage it stands in, at least one step waits or was `lost` with an attempt left, and every other step that was running can be read by an ordinary pass. Any other run is lost as today (AC10): one that stood at an approval, a check, a push or a fixer, one with a lost step that has no policy, one with `unkept` settings.

1. `reconcile` marks the open lần chạy `lost`, as today. For a run that is kept, a lost step gets a wait (`after: "lost"`, `at`: now and the policy's wait), and the run gets `restarted = 1` in the same write. When that cannot be written the run is lost as today. The run is put in a set; a pass that meets it there does nothing.
2. After `places_load` in `lifecycle.rs`, `retries_start()` builds how the steps run, with the checks of "Chạy tiếp": the state of the Việc, the runtime, the settings kept, the snapshot and all its rules, the definitions, the extension. The part of `wfrun_resume` that does this becomes one function used by both, so `run_ctx` keeps its three callers. The stop is asked here too: one that is on when the host starts is a refusal and not a wait (AC48), so that no kept run stands still behind it. One that fails: the step is "Hỏng" with that reason, and the run fails.
3. The time left is `min(at - now, wait of the policy)`, never below 0 (AC71).
4. Has the attempt before ended with all that descends from it (17.5)? When `executions.gone` is 1, the host before has confirmed it already. Else the new host asks, by the note (below), whether the attempt was `failed` or `lost`. Then the start of 17.5.

**Such a run counts as not started by hand, everywhere** (Đổi 2026-12-30, security's second condition). Its later steps start by themselves too, and nobody has pressed since the restart. This is not left to each start: `decided_by` stays what the page and the record show, and what is **asked** goes through one function.

```rust
/// Who the work of a run counts as started by: its `decided_by`, and `restart:<decided_by>` once it went on after a restart. That word is
/// not by hand (`by_hand`), and is the one a check that waited through a restart has. A mark that cannot be read counts as set.
fn acts_by(&self, run: &str, decided_by: &str) -> String;
```

| Who reads `decided_by` today | With the mark |
| ---------------------------- | ------------- |
| the start of a step, a retry, a fixer and a check fixer (`start_run_for`: `refuse_unattended`) | asks with `acts_by` of the Task's run, so a Task that was made before the restart is covered; the insert of a retry reads the stop for the same word |
| the checks of a stage (`stage_checks.rs`) and after the work (`end_run`) | the row's `by` is `acts_by`: unfenced only with a press, taken by the stop. The sentence of such a check says "App đã khởi động lại từ lúc có người bấm chạy." in place of "… khi kiểm tra đang chờ." |
| `automatic_paused` | asks with `acts_by`, so the run stands still while the stop is on |
| the sweep of the stop, its counts, the re-arm and the end it writes | one fragment, `NOT_BY_HAND` in `store/switch.rs`, becomes "the run is marked, or `decided_by` is not by hand". So the stop ends such a run, and pauses one of a Việc |

- **What does not change:** a push and an approval have a press of their own and do not read the run's starter. The event of a refused start says `restart:<decided_by>`.
- **The mark ends with "Chạy tiếp",** in the write that lets the run go on (`wfrun_resume`), which reads `decided_by` as today (AC46). A run that is going cannot be given one: the owner stops it first, or lets it go on as it is.
- *Decided, no question to the PM:* counting only the retry as not by hand was the other way. It would let later steps go on without a fence, or against "Dừng mọi việc tự động", after a restart nobody saw.

**The next host and the attempt before.** The question is `gone` of 17.5, asked for one lần chạy, and a new host answers it from a note:

- **macOS, Linux:** `runs/<execution>.json`, which holds the number, the start time and the start of the machine today. A new host ends what it knows for its own by all three, and looks again (`Left`, V4-2). `Left::look` stays what the checks wait for; a retry needs `gone`, which says `Yes` only by the table below (macOS) or by the reaper's word (Linux).
- **Windows:** the same note, new there, and the job object, which ends the processes with the host.

For a run that is followed, block B adds to the note, on macOS, the system mark of the host that started it and what was found besides the agent, each with its number and start time, whenever the list grows. It keeps the note of a run that ended "Hỏng" until `Yes`.

**Linux** (Đổi 2026-12-30): the note gets the number and start time of the reaper, and the reaper gets the note's path. When its host is gone it ends all that is below it, as in 17.5, and writes `none` into the note as its last act. `Yes`: that word, or another start of the machine. `NotYet`: the reaper is still there. `NotSure`: it is gone without the word, and every case of the last row below.

| Read of the note, macOS | Answer |
| --------------------------------- | ------ |
| another start of the machine | `Yes` |
| the agent's group has no member, or its number belongs to a process with another start time; **and** every process in the note is gone, with all that is below it or in a group it leads; **and** there is no orphan (17.5) with the system mark in the note that started after the agent | `Yes` |
| something of the above is still there; what is known for the run's was ended and is looked for again | `NotYet` |
| the wait of `Left` is over; the note cannot be read; it has no start time and the group lives; it is of an earlier version, or has no system mark; a system mark cannot be read now; there is no note | `NotSure` |

- (Đổi 2026-12-30) **Every `Yes` claims what 17.5 says:** everything that descends from the attempt has ended. A new host answers only where its own `confirms_ends` is true. A process of the note that is found with its start time also makes the agent's group known, when the agent itself is gone.
- `Left` looks at the notes of followed runs too, for the checks, but does not remove them: only `gone` does, after its `Yes`. The adapter keeps the names of those runs. Whatever is in neither that set nor among the notes is `NotSure`, so a new case is a refusal by itself. Checks go on asking `left_behind`, which does not change.
- **No note** is a process that was never started, or one the host died beside before it wrote the note, or one that ended in order just before. They look the same, so there is no retry. *Not taken:* a mark written before the start. It would tell the first case from the second, and would make every run of the host depend on one more write.
- The engine asks as in 17.5, from its timer: that question is the look, and it does not lean on the worker of the checks, which does not run on every machine.
- **Windows, two ways:** (1) a job with a name, which the next host opens; (2) **the same note, with the number, the creation time (`GetProcessTimes`) and `job: true`. (2) is taken.** A name can stay for a moment after the job has ended its processes and can be taken by a stranger, and the note is a shape there is. **`job: true` is written only when all three succeeded: the job was made, its kill limit was set, and the program was put in it** (Đổi 2026-12-30, security's fourth condition). That is what `spawn_in_job` answers for (17.5), and the note takes the word from its answer. `Yes` is: the note says `job`, and no process has that number and creation time. The kill limit then ended all that was in the job with the host. `NotYet`: the process is there. A note without `job`, and none at all, are `NotSure`.
- On macOS a `Yes` rests on the system mark in the note; the list in the note says only what may be ended. How often a run is `NotSure` after a host that was ended by force is measured in block B, on macOS and on Linux, before its code is reviewed.

### 17.8 The wire

| Name | Change |
| ---- | ------ |
| Cap `retries` (`CAP_RETRIES`) | `workflow.put` takes a policy. A second cap, because a host of V5-6 lists `graphs` and refuses the field. Listed only where `confirms_ends` is true (17.5) |
| `WorkflowStep.retry`, in `workflow.put`, `graph.get`, `graph.list` | 17.1. `workflow.list`, `.get`, `.export`, `.save`, `.import` never have one |
| `HostWorkflow` (the Desktop's look) | `retries: boolean`, the host has the cap |
| `RunStep` | `retry?: RetryWait` while it waits; `state` is `running` |
| `RunNode` | `state: "retry"` and `retry?: RetryWait` while it waits; `max` for an `agent` with a policy |
| `ImportedOk.left` (`framework.import`, Đổi 2026-12-31, built) | `left?: string[]`, the ids of the workflows that the import did not take because they have a retry policy, which `workflow.put` alone saves; left out of the JSON when empty, so an older client reads the same answer. `roles` and `workflows` count what was taken. The Desktop names them: "Chưa chuyển lên host vì có tự thử lại: {names}. Dùng \"Lưu lên host\" ở từng quy trình." |

```rust
/// Camel case on the wire. `wait` is the policy's: the page never shows more, whatever its clock says.
pub struct RetryWait { pub attempt: u32, pub after: String, pub at: String, pub wait: u32 }
```

```ts
// RunNode, and a step of a stage of wfrun.get
retry?: { attempt: number; after: "failed" | "lost"; at: string; wait: number };
```

- **Who could read a policy and not know it?** An older host: the floor. A Desktop from before V5-6: it asks for stage chains only. **A Desktop of V5-6 with a host of V5-7** is the case that is left: `graph.list` answers with whole workflows, `WorkflowStep` refuses a field it does not know, and one workflow with a policy would take the whole list away. So **K3 of V5-6 reads each workflow of `graph.list` by itself** and leaves out one it cannot read; `graph.get` of such a one, and the look behind "Lưu lên host", say "Quy trình này do một ikeTerm mới hơn lưu. Hãy cập nhật ikeTerm để xem và sửa.", and nothing is written over it. *Not taken:* the host asks each Desktop what it knows and leaves workflows out; it is more to build, and every later field would need it again. **If V5-6 is released without this, V5-7 cannot be released to a host such a Desktop connects to.**
- `RunStep` and `RunNode` do not refuse unknown fields, so an older client reads the run, with the step as "Đang chạy" (AC62).
- **"Lần n/m".** The page reads n from the newest lần chạy and m from `max` already. The host gives `max` = attempt of the newest − its number as a retry + `extra`: 1/3, 2/3, 3/3, and after "Chạy tiếp" 4/6. So the numbers are those of the list in the panel. With no lần chạy yet `max` is 1 + `extra`.
- The column has no `wait`; the store's read fills it from the run's snapshot, or 600 when that cannot be read.
- No new event: a wait and a retry are `wfrun.step` with the state `running`, and the lần chạy has its own events. The Task of a step that waits reads "Hỏng" meanwhile, and nothing acts on that: a Việc takes the state of the run, the home page (`home.ts`) leaves the Tasks of a run out, and an extension hears of `wfrun.*` only (it gets the `wfrun.step` of each wait and retry).
- `eval.stats` counts each lần chạy, so an attempt that failed counts as one that failed, as after "Chạy tiếp" today.

### 17.9 On the screen

- **`StageEditor`**, under each step of a stage that is not manual: "Khi bước hỏng": "Dừng lần chạy" / "Tự thử lại"; then "{1, 2, 3} lần nữa" and "chờ {n} giây" (30 offered). Below: "Mỗi lần thử lại chạy lại cả bước với giới hạn như cũ, nên bước có thể tốn gấp {extra + 1}. Thư mục giữ nguyên như lần trước để lại. Khi bước hỏng, ikeTerm tắt agent và mọi chương trình nó mở ra rồi mới thử lại; việc agent đã giao cho chương trình chạy sẵn (máy chủ build, tmux, dịch vụ) thì không tính. Không chắc đã tắt hết thì không thử lại." A value outside is a problem of `workflowProblems` with the host's sentence. A manual stage and a host without the cap show why in its place, as a condition does; for the host: "Host này không tự thử lại được: cần ikeTerm mới hơn, hoặc máy đó không xác nhận được chương trình cũ đã dừng."
- **"Lưu lên host"** asks AC29's question for a first policy too, and the count over 200 nodes has "Tự thử lại chỉ dùng được khi có tối đa 200 nút." The way back to a stage chain is that of 16.8. The first hand-over of the Framework leaves such a workflow out.
- **The approvals** (Đổi 2026-12-31, built; AC73): wherever an owner approves a workflow that will start without a press, a line above the button says what a retry can cost: "Có bước tự thử lại: một lần chạy có thể tốn gấp tới {n} lần.", or, when the workflow cannot be read, "Chưa biết quy trình có bước tự thử lại hay không." A workflow with no policy has no line. It stands in the monitor rule (`HostMonitorList`), the column rule and the conversion of old rules (`ColumnRuleBox`, `ColumnRulesConvert`), the run dialog of `WorkflowRunsView` when its workflow is fixed in advance, and on the card of a run that the bot proposes (the Discord card and the page of the phone), under the fence line. One component, `RetryCostLine`, and one host sentence (`retry_cost`) carry it, so the words are the same everywhere.
- **`RunWorkflowDialog`:** "Tab Claude không tự thử lại bước hỏng. Muốn tự thử lại, hãy chạy trên host."
- **The node and "Danh sách":** "Chờ thử lại", "còn {mm:ss}"; when the time is over and it has no turn yet, "chờ tới lượt". The card has "Lần n/m" also at the first attempt of a step with a policy. The panel says "Tự thử lại lần {attempt} sau khi {hỏng | mất liên lạc}", and lists the attempts with their costs and the sum, as it does since V5-5.
- **The comparison** needs nothing: both runs have ended, "Số lần" and the cost over all attempts are there, and a changed policy makes `changed` true.
- **The phone page** shows "Đang chạy" (AC62).

### 17.10 Tasks

| Task | Owner | Size, tier | Files | Covers | After |
| ---- | ----- | ---------- | ----- | ------ | ----- |
| **M0** The measurement | done 2026-12-30, outside the repository | S | none here | macOS and the cgroup of Linux; Windows and the reaper are measured in R0b and R0c | |
| **R0a** The common part, and macOS (17.5) | rust | L, **critical**, security | `host/runtime/mod.rs`, `host/runtime/tests.rs`, `host/runtime/fake.rs`, `host/runtime/claude.rs` (and `again_helps`), `host/runtime/claude/interactive.rs`, `host/runtime/claude/tests.rs`, `host/runtime/claude/ends.rs`, `ends/macos.rs`, `ends/macos_tests.rs`, `ends/windows.rs` and `ends/linux.rs` (new; these two as today, with false and `NotSure`), `host/command_run.rs`, `host/command_run_tests.rs`, `host/tasks.rs` (first commit only: the arm of `RunEvent::Fence`, and the second reading goes) | AC70 while the host lives on macOS, AC45 (`fenced`), AC40 (the texts of `claude.rs`) | now |
| **R0b** Windows, by the job of each run | rust | M, **critical**, security | `ends/windows.rs`, `ends/windows_tests.rs` (new), `platform.rs`, `fetch.rs` and `host/command_run.rs` (one argument each) | AC70 while the host lives on Windows | R0a |
| **R0c** Linux, by the reaper | rust | M, **critical**, security | `ends/linux.rs`, `ends/linux_tests.rs` (new), `lib.rs` (the word `--reap-run` in both command lines) | AC70 while the host lives on Linux | R0a; beside R0b |
| **R1** The record, the store, the wire | rust | M, **critical**, security | `host_proto/workflow.rs`, `host_proto/graph.rs`, `host_proto/msg.rs`, `host_proto/tests.rs`, `host/workflow.rs`, `host/graph.rs`, `host/store.rs`, `host/store/places.rs`, `host/store/graphs.rs`, `host/store/run_nodes.rs` (`TryFacts.retry`, which goes in with its line in `host/run_nodes.rs`), `host/audit.rs`, `host/tasks/audit_tests.rs`, `host/server.rs`, `host/tests.rs`, `host/tasks/workflows.rs`, `host/tasks/graphs_tests.rs`, `host/tasks/agent_defs_tests.rs`; and one line in the files the exception names | AC38, AC39, AC51, AC65, AC71 (the row), P1 | K2 to K5; the first commit of R0a (below) |
| **R2** The engine while the host lives | rust | L, **critical**, security | `host/tasks/engine.rs`, `host/tasks/engine/retries.rs` (new), `host/tasks.rs`, `host/tasks/orchestrator.rs`, `host/tasks/subtask.rs`, `host/tasks/switch.rs`, `host/mod.rs`, `host/run_nodes.rs`, `host/run_nodes_tests.rs`, `host_proto/run_nodes.rs`, `host/tasks/run_nodes.rs`, `host/tasks/engine_tests.rs` (`mod`), `host/tasks/engine_tests/retry_tests.rs` (new) | AC40 to AC47, AC49, AC50, AC52 (the read), AC62, AC64, AC70 (no retry without the answer), AC72 | R1 |
| **R3** The Desktop's forward | rust | S, standard | `pty_host.rs` | AC39, AC38 | R1 |
| **F1** The editor and the host's copy | frontend | M, standard | `docs/ui-sandbox/` (the draft first), `src/lib/workflows.ts`, `src/lib/framework.ts`, `src/lib/workflowPut.ts` and their `.check.ts`, `src/components/settings/StageEditor.tsx`, `src/components/settings/WorkflowCanvas.tsx`, `src/components/settings/FrameworkPanel.tsx`, `src/components/settings/HostCopy.tsx`, `src/components/RunWorkflowDialog.tsx`, `src/lib/en.ts` (every word of 17.9) | AC29, AC39, P1 | from 17.1 and 17.8 with the mocked host, beside R1; the hint of 17.9 letter for letter, with its sentence on work handed to a program that ran already, which Q's test reads |
| **F2** The run's pages | frontend | S, standard | `src/lib/runGraph.ts` and its check, `src/lib/tasks.ts`, `src/components/RunCanvas.tsx`, `src/components/RunNodePanel.tsx`, `src/components/WorkflowRunsView.tsx` | AC43, AC52 | F1's first commit (`workflows.ts`, `en.ts`) |
| **Q** The page's tests | qa | M, standard | `e2e/retry-policy.spec.ts` (new), `e2e/mock.ts` | AC29, AC39, AC43, AC52, P1 | beside F1 and F2 |
| **R4** The note for the next host (block B) | rust | M, **critical**, security | `host/runtime/claude.rs`, `host/runtime/claude/tests.rs`, `host/runtime/claude/ends.rs`, `ends/` (each system and its tests), `host/command_run.rs`, `host/command_run_tests.rs`, `platform.rs` (the creation time of a process) | AC70 after a restart | block A on `main`; for Windows and Linux also R0b and R0c |
| **R5** The runs that go on (block B) | rust | M, **critical**, security | `host/tasks/engine.rs`, `host/tasks/engine/retries.rs`, `host/tasks/engine/stage_checks.rs`, `host/tasks/check_runs.rs` (one sentence), `host/tasks.rs`, `host/tasks/switch.rs`, `host/store.rs`, `host/store/switch.rs`, `host/lifecycle.rs`, `host/tasks/engine_tests.rs` (`mod`), `host/tasks/engine_tests/retry_restart_tests.rs` (new) | AC44, AC45, AC48, AC63, AC70, AC71 | R4 |
| **SR** | security | | read only: the code by the list below; for Windows and Linux also the numbers, before the commit that makes `confirms_ends` true | | R0a, R0b, R0c, R1, R2, R4, R5 |
| **CR** | code review | | read only | all | each |
| **E** | EM | S | the wording below with the analyst, `HANDOFF.md`, `docs/frd/`, `docs/v1-2-audit-spec.md` (the new kind), the design frames, the release note of step 45 | | F2, R5 |

Rust paths are under `src-tauri/src/`.

**Status (Đổi 2026-12-31):** R0a (macOS), R0b (Windows, the retry not offered there yet), R1, R2, R3, F1, F2 and Q are on `main`. **Later:** R0c (Linux, IKE-508), R4 and R5 (block B).
- **What the conditions add** (Đổi 2026-12-30). Block A: R0 in three parts, L, M and M. Only R0a is in the row R0a, R1, R2, and only its first commit holds R1 up. R0b and R0c hold up nothing: without them the retry is offered on macOS alone. Block B: R4 is M, with the reaper's word, and R5 stays M with the mark in it.
- **What R1 can start on meanwhile.** Its first two commits, the field with its rules (17.1) and step 45 with its writes (17.3), need nothing of R0a. The one line in `host/tasks.rs` goes in when R0a's first commit is there. Its third, the cap and the put (17.8), needs `confirms_ends` and the setter, which are in that same commit. R2 needs R1 and that commit, and no more: its tests use the fake adapter.
- **Each part of R0 stands alone,** and a host may be released after any commit of it. It needs no store step and nothing of V5-6. With no policy there is nothing to follow, so what it changes for every run is two things: `fenced` is the adapter's reading (R0a), and on Windows a run has its own job where it can (R0b). **`confirms_ends` turns true for Windows and for Linux in a last commit of one line,** after CI has run the tests of that part and security has read the result; until then the retry is not offered there. `track`, `gone`, `confirms_ends` and `again_helps` have no caller until R2 and carry `allow(dead_code)` with that reason.
- **No file is in two tasks that can go side by side.** Block B changes files of block A and starts when A is on `main`. The exception is the one of 16.10: a new field is one line wherever a `WorkflowStep` (24 files, nearly all tests) or a `RunStep` (6) is built, the one call of `execution_create_as` in `host/tasks.rs` gets `None`, and `TryFacts` its field in `host/run_nodes.rs` and its tests. R1 writes those lines before R2, R3 start.
- **One condition on K3 of V5-6:** `graph.list` is read one workflow at a time (17.8). It belongs into V5-6 before that is released.
- **Commits.** R0a: (1) the surface: `Gone`, `gone`, `confirms_ends` (false everywhere), the setter, `track`, the fake adapter, and `RunEvent::Fence` with its arm; (2) `again_helps` with its test; (3) `ends.rs` with the three systems as they are today; (4) macOS, with its check at the start, which makes `confirms_ends` true there. R0b: (1) the job of each run and its tests; (2) the one line. R0c: (1) the reaper and its tests, which are its measurement; (2) the one line. R1: the field and the rules, with nothing that saves one; step 45 and its writes; the cap. R2: the wait and the start, with the caps; the fence; the read. **No host is released between R1's cap and the end of R2.** R4 is one commit for each system. R5 is one.
- **What waits for K2 of V5-6:** `engine.rs` (`enter_stage`, "succeeded or passed over" in `engine_pass`, `may_start` and `wfrun_resume`, the nearest stage that ran), `run_nodes.rs`, `host_proto/run_nodes.rs`, `tasks/run_nodes.rs`: all of R2, and through it R4 and R5. R1 waits for K2 because both add a line to the same tests of the engine. F1 and F2 wait for K4 and K5, which are writing the same pages. If K2 changes the signature of `stage_pass` or `launch_task`, only 17.2 and 17.5 are read again; the store, the wire and the caps do not depend on it.
- **The pinned tests of `switch.rs`:** no new caller of a start; `run_ctx` stays at three in `engine.rs`; `lose_run` stays before `automatic_paused`. One number changes on purpose, in R5: `retries_start` is the eighth caller of `refuse_stopped`. `automatic_paused` keeps its call of `by_hand(`, which is pinned too, now with `acts_by`. The test that holds the sweep and `by_hand` together gets the mark, with a row for each starter. Any other number that changes there is a finding for security, not a number to correct.

| Criterion | Test (named as a sentence) | File |
| --------- | --- | ---- |
| AC38, AC65 | the old types read `workflow.list` before and after a policy is saved; a policy that comes, changes and goes voids a rule each time; the exact list of caps has one more | `host/tests.rs`, `agent_defs_tests.rs`, `graphs_tests.rs` |
| AC39, AC51, P1 | a table of the refusals at the put, at a start with the record changed by SQL and at "Chạy tiếp" with the snapshot changed; a policy on each kind of node; 200 and 201 nodes | `host/graph.rs`, `graphs_tests.rs`, `retry_tests.rs`; the fields in the e2e file |
| Step 45 | a store of step 44 opens and its runs read the same; a host that knows 44 refuses with the sentence; a wait is cleared by every other state | `store.rs` |
| AC40, 17.2 | a table with a row for each end, and each text of `claude.rs`; a refused start ends the step, also when it left a lần chạy | `retry_tests.rs`, `claude.rs` |
| AC41, AC42 | an adapter that always fails, at once and later: three lần chạy, "Hỏng", the run fails, the first two as they ended | `retry_tests.rs` |
| AC43 | with a limit of 1 another run starts during the wait; an idle host does not end, a stopping one does; the clock moved during the wait changes nothing | `retry_tests.rs`, `host/mod.rs` |
| 17.8 | a list with one workflow that has an unknown field: the others are there, `graph.get` of that one says the sentence, a put over it sends no frame | `pty_host.rs` (K3) |
| 17.3, 17.5 | a wait of 0 s starts in another pass; **two siblings that wait both start again**, with no limit and with a limit of 1; a wait that does not fit the newest lần chạy is void | `retry_tests.rs`, `store/places.rs` |
| AC70, macOS (R0a) | with real processes: a shell in a group of its own is found, ended and confirmed; the same when its parent ends first; an orphan with the host's mark blocks the `Yes` until it ends, leading a group or not, gets no signal, and its number is in the answer; one from before the run, and a shell below the host, block nothing; a number that another process has now gets no signal; a list or a mark that cannot be read is `NotSure`; this host is never in a list. The helpers, with the answers of the system faked: each of the three paths with the first process as parent is left out; the same path with another parent, the same name at another path, a path that cannot be read and any other program of the system block. The check at the start: each of its four parts failing, and a check that takes too long, give false; on the macOS of CI it gives true | `ends/macos_tests.rs`, `command_run_tests.rs` |
| AC70, Windows (R0b) | in CI, with real processes: a grandchild whose parent has ended is in the job and ends, and only then `Yes`; the job of a run inside a job that CI itself has; a run whose job, kill limit or joining fails (each faked) starts once, under the job of the host, and is `NotSure`; a check with the same failure does not start; a run keeps its own process group | `ends/windows_tests.rs`, `platform.rs` |
| AC70, Linux (R0c) | in CI, and once by the EM from the packaged app in the VM, with real processes: what is in a session of its own, and what lost its parent, ends before `none`; `none` is not said while one is left; a reaper that is ended first is `NotSure`, and the agent ends with it; a host that goes takes the agent along; the exit code, the pipes and each step of a stop are as without a reaper; the agent has neither pipe; a reaper that does not start leaves a run as today and `NotSure`; both binaries know the word | `ends/linux_tests.rs`, `lib.rs` |
| AC70, on each system | a run that succeeds leaves its server alone; a run without `track` starts as today | `claude/tests.rs` |
| AC70, in the engine | `NotYet`, then `Yes`: one retry, after the `Yes`; `NotYet` past 60 s, and `NotSure`: no lần chạy, the right one of the two sentences, the run fails; where `confirms_ends` is false the cap is not listed, a policy is refused at the put, and a stored one starts its step and is not tried again; an insert with no `gone` on the lần chạy before is refused by the store alone; an adapter that does not answer is never tried again; the fake adapter says `Yes` only for a run it was given | `retry_tests.rs`, `store.rs`, `host/runtime/tests.rs`; the cap and the put in `host/tests.rs`, `graphs_tests.rs` (R1) |
| `fenced` | what the row says is what the adapter read for that start; the interactive start says it too; an adapter that says nothing leaves `NULL` | `host/tasks.rs`, `claude/tests.rs`, `claude/interactive.rs` |
| AC44, AC46 | one for each starter: by hand, a rule, a Việc's run, after "Chạy tiếp"; a stop that lands between the look and the insert | `retry_tests.rs` |
| AC45 | the table of 17.5, every cell, with the fence faked; none of the refusals leaves a lần chạy; a refusal of the adapter by its own reading ends the step | `retry_tests.rs` |
| AC47 | one row for each retry with its fields; none when the insert fails; an unusable key refuses the retry and not a cancel; the canary is not in it | `retry_tests.rs`, `audit_tests.rs` |
| AC49, AC50 | two rounds count each from 1; the eleventh in a run is refused, also after "Chạy tiếp", and with two that wait at nine; "Chạy tiếp" gives the step its own attempts again | `retry_tests.rs` |
| AC52, AC62 | `max` before the first, at each attempt and after "Chạy tiếp"; the types from before read `running` | `run_nodes_tests.rs`, `host_proto/tests.rs`, `runGraph.check.ts`, the e2e file |
| AC64 | the four cases: a sibling with no policy fails while one waits; the same with a third that runs; both have a policy; the one that waits is due in the pass that reads the failure | `retry_tests.rs` |
| AC72 | a file of the first attempt is there for the second; the sentence is sent, alone and after the words for sub-tasks, and is not in the prompt the panel shows; a folder whose settings changed is refused as at a start | `retry_tests.rs` |
| Block A, restart | a wait that a new host finds ends as "the host restarted", and "Chạy tiếp" works | `retry_tests.rs` |
| AC48, AC63, AC71 | one for each check that can fail; a crash after the insert counts; a run by hand with the switch on starts nothing; the clock an hour back and an hour ahead; a run at an approval, a check, a push or a fixer is lost as today | `retry_restart_tests.rs` |
| AC70, after a restart | each row of the table of 17.7, on macOS with real processes; Linux with a reaper that wrote its word, one that is still there and one that is gone without it; a new host with the same system mark does not block its own `Yes`, nor does what is below it; Windows with the note, with and without `job`; `gone` that the host before had written is not asked again | `command_run_tests.rs`, `claude/tests.rs`, `retry_restart_tests.rs` |
| 17.7, the mark | a run by hand that went on, one test for each row of its table: a later step, a fixer and a check fixer with no fence and with the stop on; a check of a stage and one after the work; the pause; the sweep, its counts and the re-arm; a Task made before the restart; "Chạy tiếp" takes the mark away; a mark that cannot be read counts as set | `retry_restart_tests.rs`, `store/switch.rs`, `switch.rs` |

Checks: `scripts/rust-test.sh --lib <retry_tests|retry_restart_tests|graph|graphs_tests|store|places|audit|run_nodes|command_run|claude|host_proto|host::tests|pty_host>`, those a task touches; clippy with `--all-targets` and for `iketerm-host`; `npx tsc --noEmit` and the checks of the touched libs; `npx playwright test e2e/retry-policy.spec.ts --workers=1`. CI on the three systems is a condition for each part of R0 and for R4, not a formality. `rust-test.sh` for them also takes `ends`, and for R0b and R4 `platform` and `fetch`. By hand in the Dev app, for block A: a step whose agent leaves a server in the background and then fails. For block B: a host that is killed while an agent runs, on macOS and on Linux.

**What `security-reviewer` reads in the code:**

1. 17.5: the fence of a retry in every cell, that the decision comes before the insert, and that `fenced` is the adapter's own reading.
2. 17.3: the caps, the wait, the confirmation and the stop are read in the transaction that makes the lần chạy.
3. 17.5 and 17.7: when all that descends from an attempt counts as ended, on each system, and what is ended and what never is; on macOS the three paths and the check at the start; on Linux who holds the reaper's socket, which end of the reaper counts, what its early end leads to and that the agent starts once; and each line that makes `confirms_ends` true.
4. 17.7: a run that goes on counts as not started by hand in every row of the table, and passes every check of "Chạy tiếp".
5. 17.5: the key is asked before `sched`, and what happens without it.
6. 17.4: the sentence, and that no failure text goes to the next attempt.

| Risk | Control |
| ---- | ------- |
| **An attempt and its retry work in one folder** (both blocks) | what descends from the attempt is followed, ended and confirmed in each system's own way; only a confirmed answer, stored on the lần chạy, lets the insert happen; what is not known is a refusal (R0a, before all else) |
| A process of the owner is ended | only what was seen below the agent, by its number and start time; an orphan is never ended |
| An orphan stands there often on macOS, and steps are seldom tried again | the sentence gives its number, and "Chạy tiếp" is there; counted in the Dev app before the release |
| Other helpers of the app hold retries on macOS, or a macOS has the three elsewhere | that only costs a retry; another path is added only with security's word |
| A later macOS changes the call for the coalition | the check at each start of the host; the test in CI; without it no retry starts and none is offered |
| The reaper changes how a run on Linux starts, stops or ends | only runs with a policy have one; the tests compare it with a run without; `confirms_ends` stays false until then |
| Windows or Linux never gets its proof | the retry is not offered there, and the others go on |
| A step that waits reads as "ended and not read", and a run stands still | `running_rows`; the test with two siblings and a limit of 1 |
| Attempts cost money that nobody watches | the two caps; a limit that was reached is not tried again; the factor stands in the editor |
| A fault that always comes back is hidden behind retries | each attempt stays in the list with its outcome, and the card says 2/3 |
| Step 45 is one way | a backup, the release note, one release with step 44 when they come together |

**Wording to correct with the answers:** AC40 (a limit of its own, an ended sign-in, a refused start); AC44 (the run of a Việc is paused and not ended, as today); AC48 (a process with no note is not confirmed gone, so the attempt counts and is the last); AC49 (the 10 count the retries that wait); AC52 (n and m go on after "Chạy tiếp"); AC70 (corrected 2026-12-30); AC39 (a policy is refused where the host cannot confirm); AC44 and AC48 (after a restart the whole run counts as not started by hand, not its retries alone); 11.3 (the answer about the old process reaches the engine when the retry is due, not before the first pass).

**Out of scope:** a policy for a fixer; a wait that grows; a policy by the kind of failure; a ceiling on the cost of a run (V9); a button that ends one wait early ("Dừng" and "Chạy tiếp" do it for the run); retries in a Claude tab; telling the next attempt why the last one failed.

### 17.11 Decisions of this design

- **The policy is on the step** (17.1), **the step stays `running` while it waits** (17.3), **a refused start is never tried again** (17.2), **the fixer has no policy** (17.1).
- **The count is a number on the lần chạy,** not a counter on the step: "Chạy tiếp" and a new round need no reset, and a crash cannot lose it. *Not taken:* counting the rows of the Task, which cannot tell a retry from a press.
- **What is not confirmed ended is not tried again,** in both blocks (17.5, 17.7). *Not taken:* starting after a fixed time; an answer from the process group or from the list of what was seen alone. A `Yes` claims that everything that descends from the attempt has ended, and no more. It rests on the coalition on macOS, a job on Windows and a reaper on Linux, and each system is offered the retry when its own proof is there.
- **Linux: a reaper of the host's own above each followed agent.** *Not taken:* the cgroup of the host, and a cgroup for each run, which needs a system that gives the user one.
- **After a restart a run counts as not started by hand until "Chạy tiếp",** by a mark on the run that every start, check, pause and sweep reads through one function and one fragment of SQL (17.7). *Not taken:* writing `restart:` into `decided_by`, which would change what the page and the record show (AC46).

### 17.12 For the PM: two questions, answered 2026-12-30

**Answered (PM, 2026-12-30, "theo khuyến nghị", IKE-506): 1 (a), 2 (a).** The retry while the host lives comes first and is released alone; a step that hit its own limit or whose sign-in ended is not tried again. M0 did not change what question 1 asks. It changed where the first release offers the retry: on macOS, then on Windows and Linux, each when its own proof is there (17.5). The EM tells the PM so.

**1. Khi host bị tắt đột ngột (sập, mất điện) giữa một bước có đặt tự thử lại thì sao?** Cập nhật hoặc đóng app thì khác: agent được dừng có trật tự và bước đó không tự thử lại.

- (a) Làm phần thử lại khi host đang sống trước và phát hành được ngay. Trong lúc đó, sau khi host khởi động lại, lần chạy báo hỏng như hiện nay và bạn bấm "Chạy tiếp", kể cả khi bước đang chờ thử lại. Phần tự đi tiếp sau khởi động lại làm sau, thành một bước riêng. **Khuyến nghị:** một bước hỏng khi host đang chạy là chuyện thường gặp, host sập thì hiếm; phần sau thêm hai đầu việc, đều cần rà soát bảo mật, cho trường hợp hiếm đó. Phần khó nhất (biết chắc agent của lần trước và mọi chương trình nó mở ra đều đã dừng, trên từng hệ máy) nằm trong phần làm trước, chọn cách nào cũng phải làm. Đổi lại: thêm một vòng rà soát bảo mật và một lần phát hành.
- (b) Làm đủ cả hai rồi mới phát hành. Host sập ban đêm thì sáng ra việc vẫn chạy tiếp, nhưng bạn phải đợi thêm hai đầu việc đó mới có gì để dùng.
- (c) Không làm phần sau khởi động lại. Ít việc nhất, và sau mỗi lần host sập bạn tự bấm "Chạy tiếp".

**2. Bước hỏng vì chạm giới hạn của chính nó (số lượt, tiền, thời gian) hoặc vì hết hạn đăng nhập: có tự thử lại không?**

- (a) Không. Chờ thêm không làm các lỗi này hết, và một bước chạm trần tiền mà thử lại 3 lần có thể tốn gấp bốn. **Khuyến nghị.** Đổi lại: một bước hỏng chỉ vì hôm đó chạy chậm thì bạn tự bấm "Chạy tiếp".
- (b) Có, mọi lần hỏng đều như nhau. Đơn giản để nhớ, nhưng tốn tiền và thời gian cho những lần gần như chắc chắn hỏng lại.

**Đã quyết theo điều kiện của rà soát bảo mật, không hỏi nữa** (Đổi 2026-12-30):

- Sau khi host khởi động lại, cả lần chạy tự đi tiếp tính là không do người bấm, cho tới khi bạn bấm "Chạy tiếp": "Dừng mọi việc tự động" kết thúc nó như mọi việc tự động khác, và máy không rào được cần công tắc cho phép. Trên Windows, một lần chạy như vậy chỉ đi tiếp khi công tắc cho phép bật.
- Chỉ thử lại khi biết chắc agent của lần trước và mọi chương trình nó mở ra đều đã dừng; không chắc thì bước báo hỏng và bạn bấm "Chạy tiếp". Việc agent đã giao cho một chương trình chạy sẵn (máy chủ build, tmux, dịch vụ của máy) không tính vào đó, giống như khi bạn bấm "Chạy tiếp" hiện nay; trình soạn ghi rõ điều này.
- Trên macOS, một chương trình chạy nền bạn mở từ ikeTerm trong lúc bước chạy rồi để lại cũng giữ lần thử đó; app ghi số tiến trình để bạn tắt.
- Tự thử lại có trên từng hệ máy một: macOS trước, Windows và Linux khi có bằng chứng của riêng hệ đó. Ở nơi chưa có, trình soạn nói rõ lý do.

**Thiết kế chọn, để bạn biết:** khi một bước có đặt tự thử lại bị hỏng, chương trình agent để chạy nền (ví dụ một máy chủ thử) bị tắt, kể cả khi đã hết lần thử. Bước không đặt tự thử lại thì giữ như hiện nay.

**What another answer than (a) changes in this section:**

| Answer | Changes |
| ------ | ------- |
| 1 b | nothing in the design; R4 and R5 come before the release, and the test "Block A, restart" goes |
| 1 c | 17.7, R4, R5, the column `restarted` and `lost` in the wait go; AC48, AC63 and the restart half of AC44, AC45, AC70 and AC71 are taken out by the analyst. R0 stays |
| 2 b | `again_helps` and its test go; AC40 keeps its words but for the refused start; the sentence of the editor on the cost gets heavier |

### 17.13 What was built, and what is later (Đổi 2026-12-31, IKE-506)

Read from `main` at `fa93c01a` and `9b8f8242`, after a real `claude` had tried it. The design above is as approved; this is where the code differs or has not come yet.

**Built, on macOS only:**

- The policy on a step (`retry`: `extra` 1 to 3, `wait` 0 to 600), its refusals (AC39, AC51), the wait stored on the step (`wf_run_steps.retry_wait`), the lần chạy that counts as retry n (`executions.retry`), and the confirmation that all that descends from the attempt before has ended (`executions.gone`); store step 45 with its floor.
- The flow: a step fails with an end that helps (17.2); the step stays `running` and reads "Chờ thử lại" with the time left; when the time is over and the host has confirmed the end, the step starts again in the same Task and folder, with the fixed sentence to the agent (AC72); after the last attempt it reads "Hỏng" and the run fails, with "Chạy tiếp" there. The caps (`extra`, and 10 for the run) are counted from the store. One audit row `wfrun.retried` for each retry.
- **What ends a wait:** "Dừng" of the run, or a cancel of the step's Task: the wait is cleared, **the waiting step reads "Hỏng"**, and no retry starts (the insert asks for the wait). "Dừng mọi việc tự động" ends a run that was not started by hand, as for any such run. A sibling that fails for good ends the wait of the others (AC64).
- **What is refused, with its sentence:** an end that is not confirmed ("Không chắc lần trước đã dừng hẳn: không tự thử lại.", or the sentence that names the number of a program left in the background); the fence of the attempt before (AC45); a run whose 10 retries are used ("Đã hết 10 lần tự thử lại của lần chạy này."); a limit of the step's own or an ended sign-in (not tried again, AC40).
- **The wire:** cap `retries`, listed only where the host can confirm an end; `RunStep.retry` and `RunNode` with `state: "retry"` and `max`; `ImportedOk.left` (17.8).
- **The screen:** the editor "Khi bước hỏng" (`StepRetry`), "Chờ thử lại" on the node and in "Danh sách", "Lần n/m", and the cost line on the approvals (17.9, AC73).

**Differs from the design or adds to it:**

- **After a restart nothing retries (block B is later).** A host that starts and finds a wait ends the run as "the host restarted", and "Chạy tiếp" goes on. The criteria AC48 and AC63, and the restart half of AC44, AC45, AC70 and AC71, are not met; they were written for block B and stay as the target. `wf_runs.restarted` and `acts_by` are in the code, but nothing sets the mark yet.
- **AC50** counts retries from 1 again after "Chạy tiếp", while the number shown goes on ("Lần 4/6").
- **The approvals tell the cost** (17.9, AC73): the design named it only for the editor.
- **A framework import leaves out** the workflows that have a policy and names them (`left`).

**Later, not built, marked here so no test or note claims it:**

| What | Where it waits |
| ---- | -------------- |
| The retry on Windows and on Linux | IKE-508: on Windows R0b is on `main` and a later change turns the retry on; Linux waits for R0c. Until then the cap `retries` is not listed there, a policy is refused at the put, and the editor says "Host này không tự thử lại được: cần ikeTerm mới hơn, hoặc máy đó không xác nhận được chương trình cũ đã dừng." |
| A run that goes on by itself after a restart; the time left after one; the note for the next host (R4, R5, 17.7) | block B |
| A ceiling on the money of a whole run | V9 |
| Retries in a Claude tab; a policy for a fixer; telling the next attempt why the last failed | out of scope, as 17.10 says |