# V3: Home and Operations, split into steps, and the full spec of step V3-1

Status: questions answered on 2026-12-23 (sections 7, 4B.8, 4C.8). V3-1 is built (4.5), the host side of V3-2 is built (4B.9), V3-4 (IKE-379, 4D) and V3-5 (4E) are built and pushed. The host side of V3-6 is built and pushed (`6a610cba`, 4F). V3-7 (4G) and the follow-ups of 4H are built and pushed. V3-8, the QA round, is not finished (IKE-390). Line numbers are those of the tree on 2026-12-23, in 4F and 4G on 2026-12-24.

Sources: `docs/product-goal-v3-plan.md` 2.2 ("Home screen, one operations view, a host-wide run queue"), `docs/product-goal-v3.0.md` 3.2, 7.6, 12.2, `docs/v3-architecture-proposal.md` (approved by the PM), `PLAN.md` section 6.

Decided already and not asked again:

- Transcripts are O1 (c): one file per headless lần chạy on the host, secret filter before the file is written, size cap, retention, never through a `Need::Read` connection, never given to a model unframed; bot and phone read only a repo the owner turned on.
- The queue's cap cannot be named `queue` (`src-tauri/src/host_proto/msg.rs:493` has it). A queued start holds no slot and makes no lần chạy until it is dispatched; the host checks everything again at dispatch, the kill switch included.
- "A host start never starts anything that no recorded decision covers."
- Phone and Discord work is on hold (PM, 2026-12-15).

## 1. Goal

The owner opens one screen and sees what waits for them, what is running, what is stuck and what just finished, on this machine and on the connected hosts. Later steps of the phase add one list of everything that runs, a limit on how many headless runs go at once, and the conversation of a headless run kept for reading.

Why now: V1 (Việc and one board) and V2 (agents, Đội, Bảng agent) are built, but the answers are spread over the terminal tabs and several layouts of the Agents screen.

User stories of the phase:

- As the owner, I open "Trang chủ" and see what needs me, so that I do not walk through every screen.
- As the owner, I see every phiên terminal with an agent and every headless lần chạy in one list, and I stop or open any of them there.
- As the owner, I see on Bảng agent what each agent runs now and how its last run ended.
- As the owner, I set how many headless runs go at once on a host; the others wait, I see why, and I can cancel them.
- As the owner, I read on a Việc what the agent said and did in a headless lần chạy.

## 2. Today

### 2.1 Reused

| What | Where |
| ---- | ----- |
| Two views, Terminal and Agents | `src/components/TopBar.tsx:33`, `:171-194` |
| Counts of waiting and busy Claude tabs; "waiting" means needs you | `src/App.tsx:245-246`, `src/types.ts:181`, counter `TopBar.tsx:158-170` |
| Agents screen layouts: Danh sách, Board, Bảng agent, Việc, Quy trình, Task, Dòng thời gian, Đánh giá and others | `src/components/AgentsBoard.tsx:899-940`, mounted at `src/App.tsx:1465-1519` |
| Proposals that wait, over this machine and connected hosts, every 10 s, never connecting a host | `src/lib/useApiRequests.ts:49`, `:82-130` |
| Tasks, gates and Plans of one host picked by the user | `src/components/HostTasksView.tsx:92`, `src/lib/useHostTasks.ts:22`, `:62-76` |
| Host commands with a `hostId`: `task_list`, `gate_list`, `plan_list`, `wfrun_list`, `sandbox_get`, `automatic_get` | `src-tauri/src/pty_host.rs:2124`, `:1691`, `:1725`, `:2063`, `:1950`, `:1965` |
| The Board's "Cần bạn" column: a waiting agent, a gate of the tab's workflow, or an ikeTerm job at a gate, failed or at a manual stage. Wider than the top bar counter, which counts waiting agents only | `src/components/AgentsBoard.tsx:612-619` |
| The Monitor count: inbox lines plus failing monitors | `src/components/TopBar.tsx:73-74` |
| A read-only snapshot of runs, Tasks and gates, already composed for the bot | `src/lib/useBot.ts:11-32` |
| The host's "cần bạn" mark of a Việc with its reasons (gate, Plan, failed, waiting) | `src-tauri/src/host_proto/item.rs:302`, `:363-374`; `host_item_board`, this machine only (`pty_host.rs:2372`) |
| Kill switch banner; fence state of a host | `src/components/AutomaticStopBanner.tsx:131`; `SandboxState`, `src/components/SandboxGuard.tsx:23` |
| Count of headless runs of a host; figures over 7, 30 or 90 days | `src-tauri/src/host/tasks/evals.rs:14-18`, `:20-57` |
| Host monitors | `src/lib/hostMonitors.ts:151`, shown by `HostMonitorList` in the Monitor panel |

### 2.2 How a start waits or is refused today

There is **no host-wide limit and no per-runtime limit**. `Registry::start` checks only mode and resume (`src-tauri/src/host/runtime/mod.rs:364-381`); the count of headless runs going (`host/store.rs:1752`) is only used to pick a host.

| Limit | What happens | Where |
| ----- | ------------ | ----- |
| Plan `max_parallel` (default 2, at most 4) | the step waits | `host/tasks/orchestrator.rs:54-55`, `:288` |
| Workflow run `max_parallel` (default 2, at most 4) | the step waits | `host/tasks/engine.rs:47-48`, `:941` |
| One lần chạy per Task; one run per terminal session | refused, `exists` | `host/tasks.rs:466-468`, `:731-735` |
| Monitor rule: runs per hour, folder busy | becomes a proposal the owner approves (event `monitor.queued`) | `host/tasks/monitors.rs:385-401`, `:440-448` |
| Column rule: runs per hour, folder busy | refused, reason on the card, nothing queued (V1-8 Q31) | `host/tasks/column_rules.rs:363-364`, `host/store/column_rules.rs:128-134` |
| Extension: 10 runs per hour | refused | `host/tasks/reactions.rs:34`, `:550` |
| Kill switch, then fence | refused before anything is made | `host/tasks.rs:567-577`, called at `:723` |
| The runtime's usage limit | the run ends `limit_reached` and keeps the reset time the runtime said; nothing waits for it or runs it again | `host/runtime/mod.rs:166-167`, `:181-182` |

A scan test pins every caller of a start (`host/tasks/switch.rs:1051-1086`); a new caller fails until it is added with the stop check on its path.

### 2.3 Missing

- No Home screen.
- No single list of what runs: phiên terminal are on the Board, Tasks are in "Task" for one host at a time, lần chạy quy trình are in "Quy trình".
- No host-wide queue.
- No transcript. `RunEvent` carries no conversation (`runtime/mod.rs:171-185`), `AdapterCaps` has no transcript flag (`:217-225`); only the final text is kept, at most 16 KiB (`:23`). No general secret filter was found (`git/hardened.rs:82` redacts URLs only).
- No answer with what each agent runs now (IKE-351). `HostStatus` has no flags for teams, workflow_uses, item_assignee, and there is no command from a folder to a repo id (IKE-349; `pty_host.rs:1625-1649`).
- No way to open a given layout, host or item of the Agents screen from outside: the layout and the picked host are state inside `AgentsBoard.tsx:318-348` and `useHostTasks.ts:22`.

Not checked by the analyst: `MonitorPanel.tsx` and `HostMonitorList.tsx` (searched only); `src/components/agents/`. The other open points (how a Việc is opened, the timer of the Việc board, the root Task of a running Plan, the mocked hosts of `e2e/`) are answered in 4.5.1.

## 3. The split

Size letters as the plan uses them (S one ticket, M 3 to 6). Every step ends green on its own checks and can be released alone. Ordered by value to the owner, then risk. The architect confirms the split with `task-split`.

| Step | Goal | Side | May change | May not change | Depends on | Size | Risk |
| ---- | ---- | ---- | ---------- | -------------- | ---------- | ---- | ---- |
| **V3-1** | Home: what needs me, what runs, what is stuck, what finished | Desktop | `src/`, `e2e/`, the scans that pin what the Agents screen imports (`src/lib/agentBoard.check.ts`), one line of `package.json` (the new check), the flow page and its generated FRD, `docs/design/` | `src-tauri/`; any way to start, approve or decide | nothing | M (opening an exact item is new wiring, the largest part) | low |
| **V3-2** | Host read "what runs now": each agent's current run and newest outcome (IKE-351); cap flags and folder to repo id (IKE-349) | host | a read command under a new cap, `HostStatus`, the Tauri forward, a Tauri command from a folder to a repo id (4B) | existing answers; anything that starts work; `Need::Read` answers | nothing | S to M | low |
| **V3-2b** | Desktop use of V3-2: repo picker (Q6), assignee flag (4B.3) | Desktop | `src/`, `e2e/` | host code | V3-1 merged, V3-2 | S | low |
| **V3-3** | Operations (4C; where it lives is Q8): repo, Việc, agent and stop on what runs; the activity line of Bảng agent | Desktop | `src/`, `e2e/` | host code; the stop and cancel commands' meaning | V3-1, V3-2 | M | low to medium |
| **V3-4** | Run queue on the host (4D; what waits is Q13) | host | two store steps (the floor rises), a new cap (not `queue`), the start path, one field of `execution.start` and its waiting answer, restart, the kill switch's sweep | who may start by hand; the existing start check; `max_parallel` of Plans and runs | V3-2 (order only) | M | **high** |
| **V3-5** | The queue on the Desktop: set the limit, see what waits and why, cancel; Giao and "Task" say they can wait, in the same release (4D.5). Not released before AC135 has passed. In full in 4E | Desktop | `src/`, `e2e/` | host code | V3-3, V3-4 | S to M | low |
| **V3-6** | Transcript store on the host: filter, cap, retention, and the read V3-7 uses (4F) | host | runtime adapter, a store step for the index, files in the data folder, `HOST_FILES` (`host/runtime/claude/sandbox.rs:32`) | the event log; `task.*` answers and pushes | V3-4 (order only) | M | **high** |
| **V3-7** | Read the record of a lần chạy, and the switch (in full in 4G) | Desktop | `src/`, `e2e/` | host code | V3-6 | M | medium: untrusted text, and a switch that deletes |
| **V3-8** | The one QA round of the phase (skill `real-app-check`) | QA | tests | product code, except fixes under their own tickets | all | S | |

What can run at the same time: host steps run one at a time (V1 spec 3.3): V3-2, then V3-4, then V3-6. Desktop steps may run beside a host step: V3-1 beside V3-2; V3-3 beside V3-4; V3-5 beside V3-6. `security-reviewer` runs on V3-4, V3-6 and V3-7.

This is seven build steps, more than the plan's "M" for V3. If the phase has to shrink, V3-6 and V3-7 are the part that can move to their own phase, since nothing else depends on them.

Where the 12 widgets of goal 3.2 go:

| Widget | Step |
| ------ | ---- |
| Active tasks, running workflows, running agents, pending approvals, failed executions, recent activities | V3-1 (agent names from V3-3) |
| Active projects | V3-1, only as the repo name on each row |
| Host health | V3-1 says which host is not connected or not readable; CPU, memory and disk wait for V8 |
| Execution queue | V3-5 |
| Token usage and cost | not in V3: Usage and Đánh giá show them today |
| Resource consumption, daily or weekly summary, customisable dashboard | not in V3 |

## 4. Step V3-1 in full: Trang chủ

Written for the recommended answers of section 7. Q2 changes AC1; Q3 changes AC3 and AC4; Q4 changes AC17 to AC20.

### 4.1 Stories

- As the owner, I see everything that waits for my decision or answer, with the fence state of its host, and I go to it with one click.
- As the owner, I see what is running, which Việc are stuck and what finished in the last 24 hours.
- As the owner with an older host, Home shows what that host can say and the rest of the app is unchanged.

### 4.2 Defaults the analyst took (not asked)

- The name is "Trang chủ". "Tổng quan" is already a back button (`AgentsBoard.tsx:1410`).
- Home reads this machine and the remote hosts connected now. It never connects a host.
- Home has its own reads only while it is shown, every 10 s, the period of the approval queue. The Việc board is not a read of its own: Home shares the board's store and its period (AC29).
- "Finished" covers 24 hours.

### 4.3 Acceptance criteria

Unless a line says otherwise, the check is one Playwright test on the mocked host. The design changed AC9, AC10, AC12, AC14, AC15, AC18, AC20, AC22, AC23, AC24, AC26 and AC29 and added AC36 to AC40; the reasons are in 4.5.2.

The screen:

- **AC1.** The view switch of the top bar offers "Trang chủ", "Terminal", "Agents" in this order. The app starts on Terminal.
- **AC2.** With the keyboard only (Tab, Enter) the user reaches "Trang chủ" and opens it.
- **AC3.** Home shows the headings "Cần bạn", "Đang chạy", "Việc bị kẹt", "Vừa xong" in this order.
- **AC4.** With nothing to show, the four sections read "Không có gì chờ bạn", "Không có gì đang chạy", "Không có Việc nào bị kẹt", "Chưa có gì xong trong 24 giờ qua".
- **AC5.** While a host has not yet answered, its sections show "Đang đọc…" and not the empty text.
- **AC6.** With the app in English, the four headings and the four empty texts are English.

"Cần bạn":

- **AC7.** The tab rows are exactly the tabs in the Board's "Cần bạn" column, each with its title, repo name and why it waits.
- **AC8.** When the Monitor count is above zero, one row reads "Monitor: <n> việc cần xem" with the same number as the top bar; its "Mở" opens the Monitor panel.
- **AC9.** Every pending gate of this machine and of each connected host is a row with the Task's title and the host's name, except the gates of the stages of a lần chạy quy trình, push gates included: those count while the lần chạy goes on, as in "Quy trình", and the lần chạy is **one** row with its name, its host and everything it waits for, however many gates and stages wait. When the Task of another gate is not among those read, the row shows the Task's id.
- **AC10.** Every Plan in state proposed is a row with its Task's title (its id when the Task is not among those read) and host.
- **AC11.** Every pending proposal of the approval queue is a row with its origin and host.
- **AC12.** Each gate, waiting lần chạy quy trình, Plan and proposal row of "Cần bạn" shows its host's fence state: "Có hàng rào" when the host fences; "Không có hàng rào" when the fence is off, is missing on that OS, or the host is older than the fence; "Chưa đọc được hàng rào" when the read fails.

"Đang chạy", "Việc bị kẹt", "Vừa xong":

- **AC13.** Every Claude tab whose status is busy and that is not already under "Cần bạn" is a row of "Đang chạy".
- **AC14.** Every running lần chạy quy trình that waits for nothing from the owner is one row with its name and host (one that waits is under "Cần bạn" only), and every running Plan one row with its root Task's title and host. Their step Tasks and the root Task of a lần chạy quy trình are never rows of their own; the root Task of a Plan is one only while it runs itself.
- **AC15.** Every other running Task is one row with title and host, also when it is older than the newest 200. (Every Task the app starts is headless today, so none repeats a terminal tab.) The part about older Tasks is checked in `home.check.ts`, and by the arguments of the second `task_list` call.
- **AC16.** "Mở" on a tab row shows Terminal with that tab selected.
- **AC17.** "Mở" on a row for a gate without a workflow run, a Plan, a proposal or a headless Task shows Agents, "Task", with that host picked and that item visible.
- **AC18.** "Mở" on the row of a lần chạy quy trình, whether it waits, runs or has ended, shows Agents, "Quy trình", with that run open.
- **AC19.** "Mở" on a Việc row shows Agents, "Việc", with that Việc's detail open.
- **AC20.** Home approves, rejects, stops and starts nothing. Check: a `.check.ts` scan of Home's own files finds no command call outside `remote_hosts`, `hosts_connected`, `host_status`, `task_list`, `wfrun_list`, `wfrun_get`, `gate_list`, `plan_list`, `sandbox_get`, `automatic_get`, `session_digest`, and no import outside the list of 4.5.4 (from `useViec` only the board, the caps and the probe).
- **AC21.** "Việc bị kẹt" lists the Việc of this machine outside Xong and Đã hủy that are blocked (with the blocked reason) or whose newest Lượt giao failed.
- **AC22.** When the board says a status has more than was read, the section reads "Chỉ xét 600 Việc đổi gần nhất của mỗi trạng thái". Check: `home.check.ts`.
- **AC23.** "Vừa xong" lists what succeeded or failed in the last 24 hours, newest first, at most 20, each marked "Xong" or "Lỗi": the workflow runs, the Plans (with the root Task's title), and the Tasks that are neither a step nor the root of a workflow run or of a Plan. A Task whose gate still waits is not listed, and cancelled ones are not listed.
- **AC24.** When a host returns as many Tasks as were asked (200), "Vừa xong" reads "Chỉ xét 200 Task mới nhất"; when it returns 100 pending gates, "Cần bạn" reads "Chỉ xét 100 mục chờ duyệt mới nhất" (the gates in `home.check.ts`).

Hosts, cost and old versions:

- **AC25.** A remote host that is not connected shows "<tên>: chưa nối"; Home sends no `host_connect` and no read with its id.
- **AC26.** A host whose read fails shows "<tên>: không đọc được" with the error; the rows it gave before stay, and the other hosts' rows are unaffected. A section with no row then reads "Chưa đọc được đủ", not its empty text.
- **AC27.** A host that never answers does not stop the other hosts' rows from showing.
- **AC28.** When the local host is down, Home shows the tab rows and "Máy này: không đọc được" with the host's reason; while the host is still starting, the host sections read "Đang đọc…".
- **AC29.** While Home is shown, `task_list`, `wfrun_list`, `gate_list` and `plan_list` are asked again every 10 s, with one `wfrun_get` for each running lần chạy quy trình and none for an ended one, and `host_item_board` follows the Việc board's own period (5 s after the last read ended); after switching to Terminal none of the six and no `sandbox_get` is sent.
- **AC30.** When the local host has no Tasks, Home shows the tab rows and "Host này cũ: chỉ thấy phiên terminal", with no error.
- **AC31.** When the local host has no Việc, "Việc bị kẹt" reads "Host này chưa có Việc".
- **AC32.** While a host's automatic starts are stopped, "Cần bạn" has a text row with the host's name and the stop banner's title, with "Mở" to Agents, "Task" for that host. The banner itself is not used on Home: it has stop and re-arm buttons.
- **AC33.** A Task or Việc title that holds markup shows as literal text.
- **AC34.** The step changes no file under `src-tauri/` (check: `git diff --name-only` of the step's commits).
- **AC35 (manual, QA round).** On the real app with a real host, a new gate appears on Home within 10 s, on macOS, Windows and Linux.

Added by the design:

- **AC36.** "Mở" to Agents changes neither the saved layout of the Agents screen nor that of "Việc"; after leaving Agents and coming back by the top bar, the item is not opened again.
- **AC37.** After "Mở" on a waiting lần chạy quy trình, a gate, a Plan or a proposal, no button that approves, rejects or marks a stage done has the keyboard focus.
- **AC38.** When a connected host answers its Tasks but another of its reads fails, Home shows "<tên>: đọc thiếu <phần>" with the error, and the rows of its other reads show. A section with no row then reads "Chưa đọc được đủ", not its empty text. A failed fence read is AC12, not this line.
- **AC39.** A running lần chạy quy trình whose manual stage waits for the owner is a row of "Cần bạn" that says "Bước tay" and the stage's name; "Mở" opens that run as in AC18. It is not also a row of "Đang chạy", and with a gate waiting as well it is still one row.
- **AC40.** A running lần chạy quy trình with a push gate that is blocked, or approved with a push that failed or is not finished, is a row of "Cần bạn" with the same words "Quy trình" shows for that gate; once the push is done and nothing else waits, it is under "Đang chạy" again.

### 4.4 Out of scope (V3-1)

Approving or rejecting on Home; stopping a run from Home (V3-3); agent, Đội and department on a row (V3-3); the queue (V3-5); cost and token figures; new notifications; a host's CPU, memory and disk; Việc of remote hosts (the board read is this machine only).

Known gaps, accepted for V3-1:

- A lần chạy of a Task that itself asks a person (`run_phase` `waiting`, the fourth reason of V1-3) shows under "Đang chạy": `task_list` does not carry the phase. Only the interactive mode reports it (`src-tauri/src/host/runtime/claude/interactive.rs:128`) and no screen starts one: `execution_run` is called from `ViecGive.tsx:279` and `useHostTasks.ts:178`, `:187`, always with `mode: "headless"` (`hostTasks.ts:70`). The host does accept the mode (`host/tasks.rs:701`), so another client of the host could start one, and its wait would be missing here. A step that adds interactive runs has to add this wait to Home.
- A failed or unfinished push whose gate is older than the newest 15 approved gates of its host (of any kind) is not read, so it is missing. "Quy trình" asks for the same 15 (`useWorkflowRuns.ts:71`) and has the same gap; it is closed for both at once, not on Home alone.
- A background Claude session (`claude --bg`) that waits is on the Board, not on Home: it is not a tab, and the Monitor count does not include it either (that count is unread inbox lines plus failing monitors, `src/app/useMonitorBridge.ts:143`). "Cần bạn" can therefore be empty while such a session waits.
- A Plan still running that is older than the newest 500 Plans of its host is not read, so it is missing from "Đang chạy", with no note (accepted by the code review, 2026-12-23). A proposed Plan of any age is read by itself.

**As built (IKE-372, 2026-12-23), where it differs from 4.5:** `plan_list` is read twice each time, once with `state: "proposed"`, so its calls in AC29 count double. `useApiRequests` polls each host on its own and says per host whether the proposals were read; when they were not, the host's line says "đọc thiếu đề xuất", and after 30 s with no answer the reason is "host chưa trả lời". A host without a proposal queue is known by the words of its refusal (`pty_host.rs`, `queued`), which `home.check.ts` holds in place. The terminals under Home and Agents are `inert`, so a sidebar tab dropped there opens in the grid and not on a chosen pane. The opened card takes scroll and focus once (`src/lib/useReveal.ts`).

### 4.5 Design of V3-1

#### 4.5.1 What the code does today

| Question | Answer | Where |
| -------- | ------ | ----- |
| Does the root Task of a running Plan read as running? | No. A Task follows only its own lần chạy, and the proposal is one: the root reads `succeeded` from the end of the proposal, and does not change when the Plan ends. The steps are Tasks of their own with `plan: {plan, step}`. | `src-tauri/src/host/tasks.rs:217-230`, `:859`; `orchestrator.rs:360-385` |
| Root of a workflow run | Made as a plain Task with no lần chạy, so it stays `new`; only `WorkflowRun.taskId` names it. Steps carry `run`. | `host/tasks/engine.rs:328`, `:1351-1354` |
| Telling them from a Task of its own | `shownTasks(tasks, rootsOf(runs))` does it already for steps and run roots; roots of Plans come from `Plan.taskId`. | `src/lib/hostTasks.ts:14`, `:21` |
| End and order of Plans | `Plan` has no end time. `plan_list` answers newest first, 500 at most. | `src-tauri/src/host_proto/task.rs:343-357`; `host/store.rs:1494-1501` |
| What a run waits for | `waitingFor(run, gates)` says it: a gate, an open push gate (`pushOpen`), or a manual stage. The manual stage needs `run.stages`, and a row of `wfrun_list` has none (`stages: vec![]`); `wfrun_get` has them. | `src/lib/workflows.ts:289`, `src/lib/pushGate.ts:25`; `host/store.rs:664-688`, `:751-772` |
| Gates and the cap | The state filter is applied before the limit, so with `state: "pending"` the cap counts pending gates only. Without the filter, newer decided gates would push an old pending one out, with nothing to say so. With it, only more than 100 pending gates lose the oldest, and Home says that (AC24). An approved push gate needs a read of its own. | `host/store.rs:1398-1405`; `useWorkflowRuns.ts:70-71` |
| Runs a host keeps | Every running one, and a number of ended ones. An old running run can be behind 200 newer ones in `wfrun_list`. | `host/store.rs:1617-1624`, `:1685` |
| Which layout and item the Agents screen shows | Layout: state read from `iketerm.agentsLayout` at mount; the screen is mounted only while it is the view. "Task": `hostId` and `select(id)` in the hook, both reset by effects at mount and on connection. "Quy trình": `select(hostId, id)`. "Việc": a dialog state that takes the `ItemCard`. | `AgentsBoard.tsx:318`; `useHostTasks.ts:22`, `:88`, `:96-104`, `:143`; `useWorkflowRuns.ts:208`; `ViecView.tsx:257`, `:292` |
| Mocked hosts | Several remote hosts work. No host can be slow or failing alone, and `plan_list` without `task` answers nothing. | `e2e/mock.ts:2073`, `:2763`, `:2827`, `:2917`, `:2997-3003` |
| Existing polls | The Việc board has a shared store: one read at a time, 5 s after the last, only while a screen uses it and the window is visible. Proposals are held by `App` and read every 10 s always. Tasks, runs, gates and Plans have no poll: "Task" and "Quy trình" read once and follow pushes. | `useViec.ts:243-376`, `viecPoll.ts:8`; `useApiRequests.ts:49`; `App.tsx:200` |

A call to a host gives up after 20 s (`src-tauri/src/host/client.rs:239`), so a host that never answers turns into "không đọc được" by itself. While the local host starts, `host_status` waits.

#### 4.5.2 Criteria the code changed

- **AC23** was wrong: the root of a Plan would show as "Xong" from the end of the proposal, even while the Plan runs or after it failed. Ended Plans are rows now; the time is the newest `updatedAt` of its step Tasks, else `decidedAt`, else `createdAt`.
- **AC14, AC15**: the root of a running Plan is not running, so nothing has to hide it. The words "a lần chạy that is a terminal tab" had no case: no screen calls `execution_start`, and every `execution_run` is headless (4.4).
- **AC9, AC10**: a Task older than the newest 200 has no title in the lists. The row falls back as "Task" does today (`HostTasksView.tsx:129`) instead of one more read per row; `task_get` leaves AC20's list.
- **AC22, AC29**: sharing the board's store gives up to 600 Việc for each open status, at its own period, instead of a second poll. The cost is that of the "Việc" screen being open: four reads one after another in the usual case, 12 at most.
- **AC24, AC26, AC36, AC37, AC38** say what the design has to hold and no criterion did.
- **AC39, AC40**, with the words added to **AC9, AC12, AC14, AC18, AC20 and AC29**: "Không có gì chờ bạn" must not show while a run waits. The first draft left out manual stages and approved pushes. The needs-you mark of V1-3 also counts a lần chạy in phase `waiting`; that one has no case today (4.4). Home uses the rule of "Quy trình" and adds none. A run that waits is shown once, under "Cần bạn", as a waiting tab is (AC13).

#### 4.5.3 Shape

```
App ── tabs, agents, activity, jobs, gate rules, Monitor count, proposals (already held) ──┐
useHome(epoch) ── per host: status, Tasks, runs, gates, Plans, fence, stop switch ─────────┼─> homeLists() ─> HomeView
useViecBoard (shared store) ── the Việc not closed ─────────────────────────────────────────┘        │ "Mở"
                                     selectTab | open Monitor | openAgents(AgentsTarget) <────────────┘
```

New files: `src/components/HomeView.tsx` (the screen), `src/lib/useHome.ts` (the reads), `src/lib/home.ts` (pure) with `src/lib/home.check.ts`.

Reused: `Segmented` (`ui/segmented.tsx`, plain buttons, so Tab and Enter work), `Badge`, `Button`, `Alert`; the section and dashed empty line of the Board (`AgentsBoard.tsx:840-852`); `AgentDot`, `elapsed`, `useNow` (`AgentStatus.tsx`); `usePoll` (`tracking.ts:13`); `shownTasks`, `rootsOf`; `waitingFor` (`workflows.ts:289`), `heldGates` and `pushStatus` (`pushGate.ts:91`, `:16`); `bannerShown` and `words(tr).title` (`automaticStop.ts:31`, `:77`); `jobView`, `jobLabel` (`JobPanel.tsx`); `activeGate` (`gates.ts:61`).

**The view.** `App` mounts `HomeView` only while `view === "home"`, over the terminals as `AgentsBoard` is (`absolute inset-0 bg-background`). `onView` takes the focus away from the terminal for "home" too, as it does for "agents" (`App.tsx:1361`): else what is typed on Home reaches a terminal under it.

**Tab rows (AC7).** The Board's rule moves out of the closure in `AgentsBoard.tsx:406-413`, `:612-615` so both screens use one: `jobOfTab` and `tabWait` in `JobPanel.tsx`, `lastPromptAt` in `gates.ts`. Home asks `session_digest` only for tabs that have a finished workflow run while gate rules exist, every 10 s.

**Reads.** `useHome` is mounted with Home, so it stops with it. `usePoll` ticks every 10 s, one load at a time, and only slows down in a hidden window; so the load answers `null` with no call while `document.hidden`. After every await of a tick, and before every call that follows one, the hook looks whether Home is still mounted and the window visible, and asks nothing more if not (AC29). A tick awaits `remote_hosts` and `hosts_connected` only, then starts the read of each host **without awaiting it**; each host's answer is put in the state as it comes, and none after Home is gone. A host whose last read has not ended is skipped by that tick (one flag per host). The flags and the "still mounted" mark are both refs of the hook, and the mark is set again by each mount effect: StrictMode mounts twice, and a mark kept per effect would drop the first answer while the flag makes the second tick skip the host, so rows would come 10 s late. Awaiting the hosts, or the single flag of `useApiRequests`, would let one slow host hold all of them. The local host is asked `host_status` first. `mode === "down"` is looked at **before** the flags and is a failure with its reason: a host that is down also answers `tasks: false` (`pty_host.rs:1663`), and must not read as an old one. Then `tasks === false` is an old host and nothing more is asked; with `workflows === false` the run reads are skipped, and with `delegation === false` those of gates and Plans, each given to `applyRead` as fulfilled with `[]`, so that this machine's host is not "đọc thiếu" for ever. `host_status` speaks of this machine only: a remote host too old for runs or gates stays "đọc thiếu", with the host's own reason, until it is updated. The flags are compared with `false`, not tested for truth. A remote host is read only when `hosts_connected` names it, because a call with another id would connect it.

| Command | Arguments | Gives |
| ------- | --------- | ----- |
| `task_list` | `limit: 200` | finished Tasks, titles |
| `task_list` | `observed: "running", limit: 200` | running Tasks of any age |
| `wfrun_list` | `limit: 200` | ended runs, roots |
| `wfrun_list` | `state: "running", limit: 200` | running runs of any age |
| `wfrun_get` | `id`, for each run of the read before (`state: "running"`) whose `state` is `running`, each id once; never for the runs of the first `wfrun_list` | its stages: a manual stage that waits |
| `gate_list` | `state: "pending"` (100 at most, as today: a push gate can be large) | gates |
| `gate_list` | `state: "approved", limit: 15` (as "Quy trình") | approved pushes that failed or are not finished |
| `plan_list` | `limit: 500` (no steps in a list) | proposed, running and ended Plans |
| `plan_list` | `state: "proposed"` | proposed Plans of any age |
| `sandbox_get`, `automatic_get` | none | fence, stop switch |

All with `hostId` for a remote host and no such key for this machine. All but `wfrun_get` are awaited with `Promise.allSettled`: the first `task_list` decides whether the host was read; another failure keeps what that part had and adds the line of AC38.

`wfrun_get` follows, one after another, and only when the host was read. The same look comes before each call of the chain. A read stopped this way puts nothing in the state. The first failure ends it and is a failed part. When the read of the running runs failed, there is no chain and `stages` is given to `applyRead` as rejected too, so the runs known before keep their stages. The host's answer is put in the state once, after them, so "Cần bạn" is never called empty before the stages are known. With many running runs (rules and extensions start them too) the read of that host grows by one small call per run, one at a time. A read longer than 10 s skips ticks of that host only: its rows come later, and no two reads overlap. No cap is set, since a run left out would be a wait that Home does not say.

**States.**

| Case | Hosts strip | Sections |
| ---- | ----------- | -------- |
| not answered yet, or this machine's host is starting | none | rows so far, then "Đang đọc…" |
| every asked host answered, no row | none | the empty text |
| failed or down | "<tên>: không đọc được", the error | rows kept; "Chưa đọc được đủ" if none |
| this machine's host lost while the app runs | as failed: the reads reject, `HostLostBanner` stays above, and a recovery raises `epoch`, which reads again at once | rows kept; "Chưa đọc được đủ" if none |
| partly failed | "<tên>: đọc thiếu <phần>", the error | rows of the other parts; "Chưa đọc được đủ" if none |
| remote, not connected | "<tên>: chưa nối" | none of its rows; the empty text may show |
| local host without Tasks | "Host này cũ: chỉ thấy phiên terminal" | tab rows |

"Việc bị kẹt" follows the Việc caps. `HomeView` calls `useViecConsumer()`: without it nothing asks a host whether it has Việc, and a Desktop that has not seen any stays at `unknown` ("Đang đọc…") for ever. `none` gives AC31; `unknown` gives "Đang đọc…", or "Chưa đọc được đủ" once this machine's host has failed; otherwise a child component mounts `useViecBoard({ mode: "backlog", backlogOn: false, cancelledOn: false, listStatus: "open" })`, which reads Chờ xếp and the three open statuses and neither Xong nor Đã hủy (`viecPoll.ts:88-102`). The view must be this one: the default board view leaves Chờ xếp out. "Việc" sets its own view again when it opens. Everything a host sends is drawn as React text, cut by CSS, and never used in a selector or a link.

**Open an item (AC16 to AC19, AC36, AC37).** `App` holds one `AgentsTarget` and `openAgents(target)`, which sets it and the view. `AgentsBoard` takes only the layout, as its first state, without saving it. `App` hands the rest to the three elements it already builds, so the import lists pinned in `agentBoard.check.ts:583-693` do not change. `App` drops the target when the view is not Agents (one effect on `view`) and when the user picks a layout.

- *Task.* `HostTasksView` keeps the target as state. It picks the host once `w.hosts` holds it; it selects the Task and forgets the target once that host is connected **and** `w.tasks` is not null. Waiting for the list matters: the reset at `useHostTasks.ts:96-104` runs again under StrictMode and on connection, and would clear an earlier selection. A host picked by hand forgets the target. A host that never connects leaves the view as it is today, "Chưa nối được host".
- *Quy trình.* `WorkflowRunsView` calls `w.select(hostId, run)` in a mount effect. It moves no focus, so none lands on "Duyệt", "Từ chối" or the buttons of a manual stage.
- *Việc.* `TasksView` starts on its board layout without saving it and hands the card to `ViecView`, whose dialog state starts with it. A later pick of a layout in `TasksView` forgets the card.
- *A gate, Plan or proposal card* gets a module-level ref callback when it is the target: scroll into view and focus the card itself (`tabIndex={-1}`), so Enter does nothing and Tab goes on from there.

Two options were weighed for the target: props from `App` (chosen), or a module store that each view subscribes to. The store saves passing props but adds a second owner of "what is open", and an item asked for while no view reads it would open later. V3-3 reuses the props as they are.

#### 4.5.4 Contracts

`src/lib/home.ts`, pure: `tr` is a parameter, as in `automaticStop.ts`, and there is no Tauri import.

```ts
export type AgentsTarget =
  | { layout: "hosttasks"; hostId: string; task?: string; gate?: string; plan?: string; request?: string }
  | { layout: "runs"; hostId: string; run: string }
  | { layout: "tasks"; card: ItemCard };
export type HomeOpen = { tab: string } | { monitor: true } | { agents: AgentsTarget };
export type Fence = "fenced" | "open" | "unknown";
// one per read; "goingRuns": wfrun_list running; "stages": the wfrun_get answers, WorkflowRun[]; "held": the approved gates
export type HomePart = "tasks" | "running" | "runs" | "goingRuns" | "stages" | "gates" | "held" | "plans" | "fence" | "stop";
export type HomeHost = {
  id: string; name: string;
  state: "reading" | "ok" | "failed" | "off" | "old"; // off: a remote host that is not connected
  error?: string;
  missing: { part: HomePart; error: string }[];
  tasks: Task[]; running: Task[];
  runs: WorkflowRun[]; // each run once; a running one with its stages
  gates: Gate[]; // heldGates(pending, approved)
  plans: Plan[];
  fence: Fence; stopped: boolean;
};
export type HomeTab = { id: string; title: string; repo: string | null; wait: string | null; busy: boolean; since?: number };
export type HomeRow = {
  key: string; // the test id without "home-row-"
  title: string; note?: string; host?: string; fence?: Fence; at?: string;
  outcome?: "ok" | "failed"; open: HomeOpen;
};
export type HomeSection = { rows: HomeRow[]; state: "reading" | "partial" | "ready"; notes: string[] };

export const newHost: (id: string, name: string) => HomeHost; // state "reading"
export const fenceOf: (s: { off: boolean; missing?: string | null } | null) => Fence; // null: a host before the fence, "open"
/** One read of a host. Rejected "tasks": "failed", every row kept. Rejected "fence": "unknown", not in `missing`. Another rejected part keeps its old value and is in `missing`. */
export function applyRead(prev: HomeHost, parts: Record<HomePart, PromiseSettledResult<unknown>>): HomeHost;
export function homeLists(tr: Tr, i: { hosts: HomeHost[]; tabs: HomeTab[]; monitor: number; requests: QueuedRequest[] }, now: number):
  { need: HomeSection; running: HomeSection; done: HomeSection };
export function stuckRows(tr: Tr, b: { cards: ItemCard[]; loaded: boolean; error: unknown; more: Partial<Record<ItemStatus, boolean>> }): HomeSection;
export function hostLines(tr: Tr, hosts: HomeHost[]): { id: string; text: string; error?: string }[];
```

Rules of `applyRead`:

- Runs are merged by id from `runs`, `goingRuns` and `stages`: an answer that says the run ended wins, else the one with stages. When `goingRuns` was rejected, the running runs known before stay unless `runs` says they ended; when `stages` was rejected, a running run keeps the stages it had.
- The rejected one of `gates` and `held` keeps the old gates of its own state (`pending`, `approved`); `heldGates` joins the two.

Rules of `homeLists`:

- What a run waits for is `waitingFor(run, host.gates)` for each run, and nothing else. A run with one or more answers is **one** row of `need` and not of `running`; with none, and running, it is one row of `running`. The row has the same key, title (the run's name) and target ("runs") in both.
- Its `note` in `need` is one text for each answer, in the order of `waitingFor`, joined by " · ": "push" is `PUSH_FOOT[pushStatus(gate)]`; "stage_done" is "Bước tay: <tên giai đoạn>"; "gate" is "Cần bạn duyệt giai đoạn", with ": <nhãn>" when the gate has a label. A push the host is still sending counts, as in "Quy trình". Its `at` is the oldest `createdAt` of the gates among the answers, else the run's: the host keeps no time for a stage.
- Of the other gates only those with `kind !== "stage"` and `state === "pending"` are rows, one for each; they open "hosttasks" with `gate`, and their note is the words "Task" uses (`HostTasksView.tsx:84-88`; the keys are in `en.ts`). When such a gate holds a step of a running Plan, the Plan stays under "Đang chạy": the gate is the row that is decided.
- A section is "partial" when a host is `failed` or has any `missing`.
- A Plan opens "hosttasks" with `task` (its root) and `plan`. A proposal carries `request` and its `hostId`.
- A row has no fence word while its host has not answered yet (a proposal is known before the host is read).
- `tasks` and `running` are merged by id, the newest `updatedAt` winning, and a Task is running only when its `observed` is `running`: the two reads are not one moment, and the mock answers both alike.
- A Plan in `approved` counts as running.
- "Cần bạn" is ordered: stopped hosts, tabs (longest wait first), then waiting runs, gates, Plans and proposals together (oldest first), Monitor last.
- 200 entries in one host's `tasks` (`running` does not count) or 100 pending ones in its `gates` add the notes of AC24.

`src/lib/useHome.ts`: `useHome(epoch: number): HomeHost[]`, this machine first, then the hosts in the order of Settings.

`HomeView` props: `epoch`, `tabs` (the `agentTabs` of `App`), `agents`, `activity`, `jobs`, `jobRuns`, `gateRules`, `monitorBadge`, `requests`, `onTab(tab)`, `onMonitor()` (opens the panel, never closes it), `onOpen(target)`.

Props and functions the existing files gain. The props are optional, so F2 compiles before F1 exists:

| File | Gains |
| ---- | ----- |
| `AgentsBoard` | `initialLayout?: "hosttasks" \| "runs" \| "tasks"`, `onLayoutPicked?: () => void` |
| `HostTasksView` | `target?: { hostId: string; task?: string; gate?: string; plan?: string }` |
| `ApiQueue` | `reveal?: { hostId: string; id: string }` |
| `WorkflowRunsView` | `target?: { hostId: string; run: string }` |
| `TasksView`, `ViecView` | `openCard?: ItemCard` |
| `JobPanel.tsx` | `jobOfTab(tab, jobs, runs): JobView \| null`; `tabWait(tab, agent, gate, job): "agent" \| "gate" \| "job" \| null` |
| `gates.ts` | `lastPromptAt(digest)`, moved from `AgentsBoard.tsx:124` |
| `pushGate.ts` | `PUSH_FOOT: Record<PushStatus, string>`, moved from `WorkflowRunsView.tsx:85`, so both screens say the same |

The scan of AC20 covers `HomeView.tsx`, `useHome.ts` and `home.ts`. Allowed imports: `react`, `lucide-react`, `@/components/ui/*`, `@/components/AgentStatus`, `@/types`, `@/lib/` `home`, `useHome`, `hostTasks`, `workflows`, `pushGate`, `automaticStop`, `gates`, `i18n`, `utils`, `tracking`, `worktrees`, `attach`; `@tauri-apps/api/core` in `HomeView.tsx` and `useHome.ts` only; from `@/components/JobPanel` only `jobOfTab`, `tabWait`, `jobLabel`; from `@/lib/useViec` only `useViecBoard`, `useViecCaps`, `useViecConsumer`; type-only imports are free. Every `invoke` has a literal command name.

On screen (for QA; the English text of each is in `en.ts`):

| What | Locator |
| ---- | ------- |
| View switch | group "Chế độ xem", button "Trang chủ" (it keeps this name when only the icon shows) |
| Screen, hosts strip line | `home`, `home-host-<hostId>` (`local` for this machine) |
| Sections, each with its heading | `home-need`, `home-running`, `home-stuck`, `home-done` |
| Rows | `home-row-tab-<tabId>`, `home-row-monitor`, `home-row-viec-<id>`, and `home-row-<kind>-<hostId>-<id>` for `gate` (never one of a workflow stage), `plan`, `request`, `run` (in `home-need` when it waits, else in `home-running` or `home-done`), `task`; `home-row-stop-<hostId>` |
| Open button in a row | text "Mở", accessible name "Mở <tiêu đề>" |
| Words of a missing part (AC38) | `running` "Task đang chạy"; `runs` and `goingRuns` "quy trình"; `stages` "giai đoạn của quy trình"; `gates` and `held` "mục chờ duyệt"; `plans` "Plan"; `stop` "công tắc dừng". A word is said once per host |
| Where "Mở" lands | existing ids: `host-gate-<id>`, `plan-<id>`, `api-request-<id>`, `task-detail`, `run-stage-<id>`, `viec-detail` |

`e2e/mock.ts` gains, with no change for the specs that do not use it:

- `hostFault?: Record<hostId, Record<command | "*", { error?: string; delayMs?: number; never?: boolean }>>`, applied in the one `invoke` before the handler, with `args.hostId ?? "local"`. `*` counts only for calls that carry a `hostId`; for this machine the commands are named, else every command of the app would fail. It covers AC12, AC26, AC27, AC38.
- `hostOld?: boolean`: `host_status` answers `tasks: false, delegation: false, workflows: false` (AC30). With `hostDown` it answers `tasks: false, delegation: false`, as the real one does, so AC28 fails when the flags are looked at first; `workflows` keeps what `hostWorkflows` says, for the specs that set both.
- `plan_list` with no `task` answers every Plan of the host.

No new field is needed for AC39 and AC40, but the mock's `host_status` answers `workflows: false` unless `hostWorkflows: true` is set, and Home then asks for no run: every test with a run of this machine sets it. The fixtures, both on a run with `state: "running"`: for AC39 a stage with `manual: true`, `state: "running"` and a step that is not `succeeded`; for AC40 a gate with `kind: "stage"`, `run`, `stage`, `state: "approved"` and `push` with `pushing: false` and an `error`, and for a blocked one `state: "pending"` and `push.blocked`. `gate_list` honours `state` and `limit` (`mock.ts:2831-2835`), `wfrun_list` empties `stages` as the host does (`:2741-2746`) and `wfrun_get` gives them whole (`:2769`). `wfrun_list` ignores `state`, which the merge of `applyRead` allows for; "one `wfrun_get` for each running run" (AC29) is tested with an ended run beside a running one, so `useHome` asks only for rows whose `state` is `running`, whatever the list holds.

AC29 is tested with the side panels closed: an open Bot panel reads `task_list` itself. `holdHost` plays the starting host, `hostDown` the one that is down. `holdHost` holds `host_status` only, so the "Đang đọc…" of AC28 is asserted on "Cần bạn", "Đang chạy" and "Vừa xong", not on "Việc bị kẹt".

#### 4.5.5 Tasks

One round. The heavy part is the wiring to an exact item, and Home without it is Q4 (c), which was not chosen. If the round has to be cut, cut there: `HostTasksView`, `ApiQueue`, `WorkflowRunsView`, `TasksView` and `ViecView` with AC17 to AC19 and AC37 go second, and until then "Mở" goes to the layout only. The rest of F2 stays first, since F1 needs it. A cut by section saves nothing, since all four come from the same reads.

| Task | Owner | Files | Covers | Tier |
| ---- | ----- | ----- | ------ | ---- |
| **D1** UI draft, first | EM | `docs/ui-sandbox/2026-12-23-home.html`, `docs/ui-sandbox/README.md` | look of AC3 to AC5, AC12, AC25, AC26, and a run that waits (AC39, AC40) | standard |
| **F1** Home | `frontend-engineer` | new: `src/components/HomeView.tsx`, `src/lib/useHome.ts`, `src/lib/home.ts`, `src/lib/home.check.ts`; edited: `src/App.tsx`, `src/components/TopBar.tsx`, `src/lib/en.ts`, `package.json` (the new check in the `check` script) | AC1 to AC16, AC20 to AC34, AC38 to AC40 | standard |
| **F2** open an exact item, one rule for "cần bạn"; before F1 | `frontend-engineer`, the same one | `src/components/AgentsBoard.tsx`, `HostTasksView.tsx`, `ApiQueue.tsx`, `WorkflowRunsView.tsx`, `TasksView.tsx`, `viec/ViecView.tsx`, `JobPanel.tsx`, `src/lib/gates.ts`, `src/lib/pushGate.ts` | AC17 to AC19, AC36, AC37 | standard |
| **Q1** tests | `qa-engineer` | `e2e/home.spec.ts` (new), `e2e/mock.ts` | one test per criterion, except AC20, AC22 (`home.check.ts`), AC34 (`git diff`), AC35 (QA round) | standard |
| **R1** review | `code-reviewer` | none | all | standard |
| **Q2** design frames, after R1 | `qa-engineer` | `e2e/capture-design-home.spec.ts` (new); it saves `docs/design/frames/agents.home*.html` and their sheet in `docs/design/frames/css/` | H1 to H5 below | mechanical |
| **D2** flow page and catalog, after Q2 | EM | `docs/agents-view.html`, `docs/frd/02-agents.md` (generated part by `node scripts/frd.mjs`), `docs/design/flows.js` (by `scripts/design.mjs --flows`), `docs/design/manifest.js` | H1 to H7 below | mechanical |
| **D3** last | EM | `HANDOFF.md`, `PLAN.md` section 6 | | mechanical |

Instructions, by task: **D1** drafts the four sections and the States table of 4.5.3 on the app's tokens. **F2** builds "Open an item" of 4.5.3 and the table of gained props in 4.5.4, and moves `jobOfTab`, `tabWait`, `lastPromptAt` and `PUSH_FOOT` without changing what they answer. **F1** builds "The view", "Tab rows", "Reads" and "States" of 4.5.3 and the signatures and rules of 4.5.4, with one assertion in `home.check.ts` for each rule and the scan of AC20. **Q1** writes from the criteria, the locators and the mock fields of 4.5.4, not from the code. **Q2** and **D2** follow the flow table below.

Security flag: no, for every task (4.5.6).

**Where Home is documented.** In the Agents flow page, as a new group `["H","Trang chủ"]`: the letter is free there, and no script changes. A page of its own would need rows in `FRDS` (`scripts/frd.mjs:13`), `MODULES` (`scripts/design.mjs:24`) and `DONE`, plus a new FRD, for one screen. `agents-view` is in `DONE` (`docs/design/manifest.js:7`), so each new flow needs a frame or a `NO_UI` row, else `npm run check` fails:

| Flow | Shown by |
| ---- | -------- |
| H1 Mở Trang chủ | frame `agents.home` |
| H2 Cần bạn (a tab, a gate, a run at a manual stage, a run with a failed push, a Plan, a proposal) | frame `agents.home` |
| H3 Đang chạy, Việc bị kẹt, Vừa xong | frame `agents.home` |
| H4 Host chưa nối, không đọc được, đọc thiếu | frame `agents.home.hosts` |
| H5 Không có gì để hiện | frame `agents.home.empty` |
| H6 Mở đúng mục | `NO_UI`: it lands on screens that have their own frames |
| H7 Trang chủ chỉ đọc | `NO_UI`: a scan and the recorded calls, no screen |

Q2 runs `CAPTURE=1 npx playwright test capture-design-home --workers=1`; each `saveFrame` names the flows above. D2 adds the flows to the page, runs `node scripts/frd.mjs`, then `scripts/design.mjs` with `--sync` (the frame rows of the manifest) and `--flows`, and writes the two `NO_UI` rows by hand. `design.mjs --check` is red between the two, so they go in one commit. D2 comes after Q1 as well, because `frd.mjs` finds the tests a flow names by their titles. The frames saved before do not show the new top bar button; the check does not compare them, and they are not saved again in this step.

Order: D1; then F2 followed by F1, one engineer, with Q1 beside both. F1 imports `jobOfTab`, `tabWait`, `lastPromptAt` and `PUSH_FOOT` and passes the props F2 adds, so it does not compile before F2. The criteria of F2 can be seen only once F1 passes the target from `App`; until then F2 is checked by `tsc`, the pinned scans and the existing tests of those screens. F1 makes no change under `src-tauri/` (AC34). `package.json` is outside `src/` and `e2e/`; the frontend rules give that one line to whoever adds a check.

Checks: `npx tsc --noEmit`; `node --experimental-strip-types` on `src/lib/home.check.ts`, `agentBoard.check.ts`, `viecText.check.ts`, `jobs.check.ts`, `gates.check.ts`, `pushGate.check.ts` and `workflows.check.ts`; for D2 and Q2 `node scripts/frd.mjs --check` and `node --experimental-strip-types scripts/design.mjs --check`; `npx playwright test e2e/home.spec.ts --workers=1`; from the existing specs only the tests that open a Task, a run, a Việc detail or the Board's "Cần bạn" column, and "with the Changes panel open in a narrow window, the top bar does not overlap" (`e2e/app.spec.ts:3178`), since the bar gets a third button; `npm run lint`; Prettier on the touched files.

#### 4.5.6 Risks

| Risk | Control |
| ---- | ------- |
| An item is selected and cleared again by the effects of `useHostTasks` | the target is used only after the list answered; AC17 is tested with a remote host as well |
| A target fires later, when a host connects or a layout is opened again | dropped on leaving Agents, on a layout pick and on a host pick (AC36) |
| Moving the Board's rule changes the Board | `tabWait` is the same expression, moved; the Board's own tests run |
| Load on the laptop: nine reads per host every 10 s (the two of gates can carry push texts of up to 16 KiB each), one more for each running run, plus the Việc board | only while Home is shown and the window visible, never two reads of one host at once |
| The clock of a remote host differs from this one | "24 giờ" may be off by the difference; accepted |

Security review: not needed. There is no new command, nothing is decided or started, no host is connected by Home, and host text is drawn as text. It becomes needed if Home ever gets a deciding button.

## 4A. Outline of the later steps

Their full criteria are written when the step starts.

- **V3-2, host read of activity.** Written in full in 4B.
- **V3-2b, Desktop use of V3-2.** Written in 4B.3 and 4B.4 (AC68 to AC70).
- **V3-3, operations view.** Written in full in 4C. Recommended there: no new screen, Home's "Đang chạy" is the list (Q8).
- **V3-4, run queue on the host.** Written in full in 4D.
- **V3-5, queue on the Desktop.** Written in full in 4E.
- **V3-6, transcript store.** Written in full in 4F, the read for V3-7 included.
- **V3-7, transcript reading.** Written in full in 4G.
- **V3-8, QA round.** Manual checks of every step on the real app; old Desktop with new host and the reverse; the host of the release before on the new store (it refuses it, AC129); kill switch with queued starts and the app closed; the result of AC135, which is measured before V3-5 is released.

## 4B. Step V3-2 in full: what each agent runs now (IKE-351), and the facts the Desktop lacks (IKE-349)

Status: questions decided 2026-12-23 (4B.8); design written 2026-12-23 (4B.9), host side built the same day. The EM compared this section with the texts of IKE-351 and IKE-349 on 2026-12-23: the scope is the same.

### 4B.1 Goal and stories

The host says, for each agent definition, what it runs now and how its last lần chạy ended. The Desktop learns from `host_status` which newer features this machine's host has, and can get the repo id of a folder. No screen changes in this step: the screens that show it are V3-3 (activity) and V3-2b (repo picker, 4B.3).

- As the owner, I will see on Bảng agent and in the operations view what each agent is doing, in the host's words, not a guess of the Desktop.
- As the owner, I will be able to give an Đội, a department or a use a repository that no Việc and no use names yet.

### 4B.2 What changes and what may not

| Part | Change | Where today |
| ---- | ------ | ----------- |
| A1 agent activity | One read-only host command under one new cap, and its Tauri forward, for this machine's host only | `executions.agent_id` is stored (`host/store.rs:470`, `:1266`) and no list answers it; the Board shows a fixed line (`src/lib/agentBoard.ts:297`) |
| A2 flags | `HostStatus` says `teams`, `workflow_uses`, `item_assignee` and the new cap. Built in the Desktop's Rust from `hello.caps`: no wire change | `src-tauri/src/pty_host.rs:1625-1668` |
| A3 folder to repo id | A Tauri command that answers the repo id of a folder of this machine | `host/repoid.rs:22-34`, guards of `approved_folder` at `:92-103` |

May not change: any answer of an existing command or push (`task.list` and `wfrun.list` are `Need::Read`, `host/roles.rs:33`, so no agent field goes into them); anything that starts, stops or approves work; the store (no new step, so the floor does not move: `v3-architecture-proposal.md:482`); `src/` and `e2e/` (V3-1 is being built there). Lists that scan tests pin (callers, the files that name agent definitions) may be extended on purpose.

The ticket asks for the folder to repo id "on this machine's host". The Desktop runs on that machine and already holds the same code (`repoid.rs`), so the default is to answer it in the Desktop's Rust: no new wire command, and it works with a host of any version. Confirmed (4B.9, D5).

Defaults taken, not asked:

- The answer has two separate things: what runs now (`idle`, `starting`, `running`, `waiting`, `unreadable`) and how the newest ended lần chạy ended. The C2 table of `v0-4-state-machines-spec.md` 6 mixes them: an agent whose last run succeeded is both `completed` and `idle`.
- `assigned` and `delegating` of C2 are never answered: nothing records them (`v0-4-state-machines-spec.md:295`, `:299`).
- With several lần chạy going: `unreadable` wins over everything (AC51), `waiting` over `running`, `running` over `starting`.
- A gate, a manual stage or a failed push does not make an agent `waiting`; only the lần chạy's own phase does.
- The last result is looked for in a bounded number of rows (AC48, Q7).

### 4B.3 What V3-1 taught

| Lesson | In V3-2? | Why |
| ------ | -------- | --- |
| A headless lần chạy carries no agent name in the lists | **In** | A1 gives agent, lần chạy and Task together; V3-3 joins them. No existing list changes |
| `wfrun_list` rows carry no stages, so Home calls `wfrun_get` per running run | Out | It is about what waits for a person, not about agents. Q5 |
| A failed push older than the newest 15 approved gates is missed | Out, own ticket | A real gap, shared by Home and "Quy trình" (4.4). Designed in 4H.1 (IKE-373): one read for each running run, with no host change |
| Home makes many small reads per host every 10 s | Out | Old hosts keep needing the old reads, so one snapshot adds a path and removes none; its users are in `src/`, which this step does not touch. Q5 |

**V3-2b, Desktop use, a later task apart** (after V3-1 is merged, `src/` and `e2e/` only, size S):

- The repo picker of an Đội, a department and a repo use (`src/components/settings/RepoPick.tsx`) also offers the repos of the sidebar and "Chọn thư mục…" (Q6).
- The assignee picker reads the `item_assignee` flag. Today that cap is learned from the first typed write, so on a host that lacks it the picker is shown once and then turns back into the text field (`HANDOFF.md:27`). This is what the flags are for; the other learning from error codes works and stays.

### 4B.4 Acceptance criteria

Each is one Rust test unless it says otherwise. "The read" is the command of A1. "Ended" is `exited` or `lost`.

Agent activity:

- **AC41.** The read answers exactly one entry for each agent definition record of the host, in any state (draft, configured, available, paused, terminated), keyed by the Role id the Board uses. A Role with no record has none.
- **AC42.** A record with no lần chạy reads `idle`, with no going list entry and no last result.
- **AC43.** With several lần chạy going, the word follows 4B.2: one table test over `starting`, `running` (with phase `running`, `idle` and none) and `waiting`. `running` with phase `idle`, none or a phase word the host does not know reads `running`; `starting` reads `starting` whatever the phase. The `waiting` row is set directly in the store: the two paths that start a lần chạy as an agent (a workflow step and a sub-task) are headless only, and of the real runtimes only an interactive claude run reports that phase (the `fake` runtime of the tests can too), so no agent reads `waiting` in use today.
- **AC44.** Each going lần chạy of an agent is listed with its lần chạy id, Task id, workflow run id when the Task is a step, start time and its own state word, oldest first. A lần chạy with no agent is in no entry.
- **AC45.** The last result is that of the agent's ended lần chạy that ended latest: its end time and `succeeded`, `failed`, `cancelled`, `limit_reached` or `lost`. `lost` comes from the state, whatever outcome is stored. An ended one with no recorded outcome, or an outcome word the host does not know, gives the time alone. An ended one with no end time is passed over (every end the host writes today has one).
- **AC46.** An agent with an older lần chạy still going and a newer one ended reads `running` and carries both.
- **AC47.** After a host restart, a lần chạy that was going reads `idle` with last result `lost`.
- **AC48.** The last result is looked for in the newest 500 lần chạy of the host, counting every lần chạy, with or without an agent: an agent whose only ended one is older has no last result. A going one is listed at any age.
- **AC49.** After the workflow run that held an agent's only ended lần chạy is pruned or deleted, the agent has no last result and no error. A lần chạy made before store step 34, or of a Role with no record, is in no entry.
- **AC50.** A record whose stored definition does not parse still has its entry and its activity.
- **AC51.** A lần chạy row of an agent whose state word the host does not know makes that agent `unreadable`, never `idle`, whatever its other lần chạy do; the row is in its going list with the word `unreadable`, and the agent's last result is still answered. The other entries are as without it.
- **AC52.** When the store cannot be read, the read answers an error, never an empty list.
- **AC53.** The answer holds no title, prompt, result, failure text, note, folder or cost: a test puts a marker in each and finds none in the serialised answer.
- **AC54.** The read writes nothing: no event line, no audit row, no changed row, and so no push.
- **AC55.** Only a proven Desktop may send it: a connection with the token alone and the hook of a run are refused (the role table test, `host/roles.rs`).

Flags:

- **AC56.** Each of the four flags of `host_status` is true exactly when the host's `hello` lists that cap, and `null` while there is no host.

Folder to repo id:

- **AC57.** For a folder of a repo it answers the same id a Việc of that repo shows, also from a subfolder and from a linked worktree.
- **AC58.** An empty, relative, too long or network path (`\\server\share`, `//server/share`, `\\?\UNC\...`), a path with `..` or a control character, a missing path, a file, and a folder outside any repo all answer "no id", with no error text. Nothing is read for a path that fails the text checks. The network check is on the spelling: a Windows drive letter mapped to a share is refused after the share was touched once, and a share mounted as a folder on macOS or Linux is read like a local folder.
- **AC59.** The answer holds the id alone: no path and no URL. With a token in the `origin` URL, the token is in no answer and no log line.
- **AC60.** It runs no program: with a repo config that names a program for git to start, the program does not run.
- **AC61.** It takes no host id and answers for this machine, with a host of any version.

Versions and limits:

- **AC62.** With a host that lists no new cap, the forward of the read answers `host_too_old`, sends no frame and leaves the link up. With a remote host id it answers `not_local` and sends no frame.
- **AC63.** An older Desktop against the new host: no existing command, answer or push changes; `hello` lists one more cap. Check: the existing protocol and forward tests pass with no expected answer edited; only the lists named in 4B.9 grow, each by the new name.
- **AC64.** The step adds no store step and changes no file under `src/` or `e2e/`. Check: `git diff` of the step's commits. `npm run check` stays green without one; it does need the FRD and design catalog edits of 4B.9 in the same commit as the new command.
- **AC65.** AC57 to AC60 pass on macOS, Windows (a drive path with the `\\?\` prefix, a `\\server\share` path) and Linux. Check: the three CI jobs.
- **AC66.** The cost of the read does not follow the number of agents, nor the size of the results in the whole history. Two Rust tests: (a) the read runs the same number of SQL statements with 1 record and with 96; (b) on a generated store of 5,000 ended lần chạy of agents, each with a 16 KiB result, the read takes less than half the time of a statement that looks at `agent_id` in every row, each taken as the best of three. No fixed time bound. (Was: manual, 200 ms on the owner's Mac, a figure nobody had measured.)

Manual, in the QA round:

- **AC67 (manual).** On the real app on macOS, for a repo under Documents with an `origin`, the repo id the Desktop answers is the one a Việc of that repo shows. The Desktop and the host are separate processes and may hold different folder permissions. A different id is a failure, not a variant: a process that finds `.git` but may not open its `config` answers the id of the path instead of none (4B.9, D5).

V3-2b (AC68 and AC69 if Q6 = a):

- **AC68.** The repo picker also lists the sidebar's repos that have a repo id, by name and path; no Việc is read before the picker is opened. The sidebar's repos are read once, and before that only when a record on screen holds a repo id with no name, so that a saved sidebar repo shows its name (changed after the code review, 2026-12-23: Q6 (a) was chosen because sidebar repos keep their names). A repo known only from a chosen folder or a Việc shows its id until the picker is opened. One Playwright test for each half.
- **AC69.** "Chọn thư mục…" adds the chosen folder's repo, picked. A folder outside a repo shows "Thư mục này không nằm trong một repo git." and adds nothing; cancelling changes nothing. One Playwright test. As built (EM, on the PM's delegation, 2026-12-23), one test each:
  - A subfolder or a worktree gives the line of its main repo, and adds nothing twice.
  - Of two clones of one origin, the chosen folder gives the name and the path.
  - The answer is applied to what is picked when it comes, not to what was picked at the click. After "Dùng bản trên host" it is added to the host's repos; it is visible and not saved yet.
- **AC70.** With `item_assignee` false in `host_status`, the assignee field is the text field from the first time it is opened. One Playwright test.

### 4B.5 Cost and versions

The Board does not poll: it reads on open, on "Làm mới" and after its own writes (`v2-agent-definitions-spec.md:4434`). The reader every 10 s is V3-3's view, while shown. One read is: the agent records, one pass for the going lần chạy, and at most 500 newest rows for last results (AC48), with no write.

There is no index on `executions.agent_id` or `observed` (`host/store.rs:66-78`, `:470`), so the pass for going lần chạy scans the whole table each time. Only the pruning and deletion of workflow runs were seen to remove rows; those of plain Tasks stay. `agent_id` is stored after the result text (at most 16 KiB), which makes a search for it through all history costly, hence the bound of 500. An added index would raise the store floor, so there is none (4B.9, D1 and D2).

Versions, both ways: an old host with a new Desktop shows today's screens (AC56, AC62); the repo id still works (AC61). A new host with an old Desktop behaves as today (AC63). The store is untouched, so going back one release loses nothing.

### 4B.6 Out of scope

Any screen or wording (V3-3, V3-2b); activity for remote hosts (agent definitions are used on this machine's host only); activity of phiên terminal opened by hand (they have no agent); history beyond the last result; cost or figures (`eval.stats` has them); an activity per Đội or department; a combined "what runs, what waits" read (Q5); the failed push filter; an event or push for a change of activity.

### 4B.7 Risks

| Risk | Control |
| ---- | ------- |
| The Board says "rảnh" while an agent works | going lần chạy at any age (AC48); an unknown row is `unreadable` (AC51); a read error is an error (AC52) |
| A last result disappears after many runs | stated limit (AC48, AC49); V3-3 words an absent result as not known, not as "never ran" |
| The read costs a laptop | the pass over all history reads the short part of each row only; the costly part is bounded at 500 rows (AC66); no write; read only while a view is shown |
| The read holds up starts | one short hold of the store, off the connection's thread (4B.9, D3) |
| The repo id read is used to reach another machine or run a hostile config | the existing guarded read (AC58, AC60); what stays open is listed in 4B.9, D5 |
| The Desktop and the host give one repo two ids | AC67; the fix, if it fails, is in 4B.9, D5 |
| A repo id is taken for a right | it is a label only (`host/repoid.rs:19-21`); uses and starts keep their own folder checks |
| Changing `src-tauri/` while V3-1 is built | no file shared with V3-1 (AC64) |

### 4B.8 Open questions

Decided 2026-12-23 by the advisor on the PM's delegation: Q5 (a), Q6 (a), Q7 (a). The PM can change any of them. The options stay below for the record.

**Q5. Does V3-2 also answer "what waits for a person", as one read for Home and the operations view?**
- (a) No. V3-2 is the two tickets; one combined read is written as its own step together with V3-3, when the fields it needs are known. **Recommended:** the step stays S to M and V3-4 (the queue) is not held back. The Desktop's rule for "waits" (`waitingFor`, `src/lib/workflows.ts:289`) and the host's mark differ (manual stages and pushes on one side, Plans and failures on the other), so moving it to the host changes a product rule and needs its own design.
- (b) Yes, widen V3-2 into one overview read. Fewer reads later, but the step grows to M or more, and the old reads stay for older hosts.
- (c) No combined read at all: Home keeps its reads; decide again only if it costs too much in use.

**Q6. What does the repo picker offer once a folder can be turned into a repo id (V3-2b)?** A record stores only the id, so a repo that neither the sidebar, a Việc nor a use names shows as its id after the form is opened again.
- (a) The sidebar's repos and "Chọn thư mục…". **Recommended:** most picks are sidebar repos, which keep their names with nothing new stored.
- (b) "Chọn thư mục…" only. Less work; a picked repo often shows as its id later.
- (c) No change to the repo picker in V3; V3-2b is then the assignee flag alone (AC70).

**Q7. How far back is an agent's last result looked for?**
- (a) In the newest 500 lần chạy of the host (AC48). **Recommended:** no store change, so going back one release loses nothing. On a busy host a rarely used agent shows no last result.
- (b) In all lần chạy, without an index. Nothing goes missing but what was pruned; the read gets slower as history grows.
- (c) With an index on `executions`, in a new store step. All history and a cheap read, but if it raises the floor, the release before can then only run terminals, against the approved proposal for V3.

### 4B.9 Design of V3-2

Written 2026-12-23 from the code at `f0317dab`. Nothing was run or measured: the byte counts below follow from the SQLite file format at its default page of 4 KiB (the code sets no other) and the column order of the table.

**Decisions**

**D1. Going lần chạy: one pass over `executions` that tests `observed` first.**

- The statement selects the rows with `observed NOT IN ('exited', 'lost') AND agent_id IS NOT NULL`, in this order, left-joined to `tasks` by primary key for the workflow run id. "Not ended" instead of "starting or running" is what makes an unknown word visible (AC51); the left join keeps a row whose Task cannot be found.
- Where the columns sit: `observed`, `started_at`, `ended_at` and `mode` come before `result`; `outcome`, `run_phase` and `agent_id` come after it. A row that does not fit a page keeps its first 0.5 to 4 KiB on the leaf page and the rest in a chain of overflow pages, about four for a 16 KiB result. The columns before `result` are always in the first part. To reach a column after it, SQLite walks the chain, except when the value is NULL, which the row header tells.
- So an ended row costs its share of a leaf page and no more; the chain is walked only for the few rows still going. SQL does not promise that the first condition is tested first; AC66 (b) holds it. If that test fails, split the statement: one takes the `rowid` of the rows not ended, a second reads those rows. At 10,000 rows with 16 KiB results the pass reads 5 to 40 MB of leaf pages, normally from the system's file cache. It grows with all history, since Executions of plain Tasks are never pruned.
- `host.load` runs a pass of the same kind today (`headless_going`, `host/store.rs:1752`).

| Option | Why not |
| ------ | ------- |
| The host's map of live runs (`host/tasks.rs:86`) | It is keyed by lần chạy id, holds no agent, gets a run only after its adapter started (so no `starting`) and never sees an unknown word: AC43, AC48 and AC51 would fail |
| Through `tasks_observed`, the index on `tasks` | A cancelled Task reads `cancelled` while its lần chạy is still stopping: a going one would be missed |
| A plain index on `executions` | By the text of `host/store.rs:45` an index change on an old table raises the floor; only an index on a new table is listed as free. An older host would in fact keep such an index up to date, so the rule could be argued, but V3 does not do so here |

If the pass is ever too slow, the next step is an index together with the next store step that raises the floor anyway.

**D2. Last results: the newest 500 rows by `rowid`, then the filter.** The inner statement takes 500 rows in descending `rowid`, the outer keeps `exited` and `lost` with an agent. At worst it walks 500 chains, about 8 MB; a row with no agent costs its header. The latest `ended_at` for each agent is chosen in Rust; the times have one fixed form, so they compare as text; on a tie the newer row wins.

**D3. One hold of the store, off the connection's thread.** Records, going rows and last rows are read in one hold of the store's mutex, so a run that ends between two statements cannot vanish from both lists. The command goes through `item_off`, as `agent_def.list` does, so terminal input on the same connection does not wait. A start waits for this one hold. The answer is built after the hold. If the hold is ever felt, the next step is a second read-only connection (the store is in WAL mode).

**D4. Keyed by the Role id, nothing parsed.** A record's key is `agent_defs.role_id`, and `executions.agent_id` holds the same id. The read takes `role_id` alone, so a record whose JSON or state does not parse is answered like any other (AC50). Every row of `agent_defs` gives one entry, a terminated record whose Role is gone included; there are at most 96 (64 Roles and 32 kept records). An `agent_id` with no record gives none.

**D5. The repo id is answered in the Desktop's Rust.** Confirmed: `host/repoid.rs` uses the file system only, runs no program and returns no error text. The Desktop already does the same for the page: `repo_main_worktree` (`pty_host.rs:2459`) takes a path and answers through `repoid::repo_key`. The new command is `approved_folder`, then `repo_id` of the canonical folder it gives.

A Desktop command that reads a path given by the page must refuse, with one same answer (`null`) and no reason: a path that is empty, relative, over 4096 bytes, with a control character or `..`, or in any network spelling, all before anything is read; then a missing path, a file, a canonical path on another machine, a Windows volume GUID path, and a folder outside any repo. `approved_folder` does all of it. The command writes no log line, takes no host id, and returns neither the path nor the URL.

What stays open, accepted and for the security review to confirm:

- The page can learn whether a local path is inside a repo and compare a guessed `origin`. `repo_main_worktree` already tells the first and also gives the path.
- A mapped drive is touched once before it is refused; a share mounted as a folder on macOS or Linux is read (AC58).
- When `.git` is found but `config` cannot be opened, `repo_id` falls back to the id of the path: a valid-looking id that differs from the host's. AC67 looks for it. If it happens, the command answers none when opening `config` is denied; the shared `repo_id` does not change, since every Việc is shown with it.

**D6. A new cap and a new command, not a new field of `agent_def.list`.** An older host would leave out the field and the Desktop could not tell "idle" from "not known"; the list also carries every definition's text, too much for a read every 10 s.

**As built (2026-12-23).** Measured on the owner's Mac in a debug build with a warm cache, 96 records and 10,000 runs, for the whole call: 7 to 10 ms with 16 KiB results (a full walk of the results takes 40 to 51 ms), 13 to 15 ms with results of 3,800 characters, which fit the leaf page. The time grows with all history, to about 50 ms near 35,000 such runs (extrapolated): that is the point at which to take the index of D1. D1 is wrong in one detail: AC66 (b) stays green when the two conditions are swapped, so it holds the cost of the read and not their order. A state, phase or outcome that is not text at all makes the whole read fail with `internal`.

The security review of commit 1 found that `path_ok` let some Windows spellings of a network path through to `canonicalize`, so the share was touched before the refusal. It now also asks `git::hardened::is_local_path`. A local link or a mapped drive that leads to a share is still touched once.

**Contract: wire**

- Cap `agent_activity` (`CAP_AGENT_ACTIVITY`), listed always, after `item_assignee` and before `language`, which stays last. `PROTO` stays 1.
- Command `agent.activity`, arguments `{}`, variant `AgentActivity(Empty)`. Role table: `Need::Desktop`; the task method begins with `item_check(by, false)`, as `agent_def_list`.
- Answer `AgentActivityOk`, types in `host_proto/agent_def.rs`, camelCase, no `deny_unknown_fields`, optional keys absent when unset. The TypeScript mirror, written in V3-3, not now:

```ts
type AgentNowWord = "idle" | "starting" | "running" | "waiting" | "unreadable";
type AgentActivityOk = { agents: AgentActivity[] };
type AgentActivity = {
  role: string; // the Role id, as in agent_def.list
  now: AgentNowWord;
  going: AgentGoing[]; // oldest first; [] when idle
  last?: AgentLast; // absent: not known, never "it never ran"
};
type AgentGoing = {
  execution: string;
  task: string;
  run?: string; // the workflow run, when the Task is a step
  startedAt: string;
  state: Exclude<AgentNowWord, "idle">;
};
type AgentLast = {
  endedAt: string;
  outcome?: "succeeded" | "failed" | "cancelled" | "limit_reached" | "lost";
};
```

- Entries are in the order of `agent_def.list` (oldest record first). In Rust the going state is the same enum as `now`; a test holds that it is never `idle`.
- Errors of the host: `forbidden` (not an accepted Desktop), `internal` (the store cannot be read, or the answer does not fit one frame).
- Names: a type `AgentNow` exists in `host/tasks/agent_defs.rs`, so the enum is `AgentNowWord`. A test refuses the letters `env`, `dirs`, `gates`, `token`, `secret` and `password` anywhere in `host_proto/agent_def.rs`, comments included. Two tests count `CAP_WORKFLOW_USES` and `CAP_ITEM_ASSIGNEE` in `msg.rs` as exactly one each, so no comment there may name them.

**Contract: Desktop**

- `host_agent_activity(hostId?: string): AgentActivityOk`, an async Tauri command. Refusals are `{ code, message }` as for `host_agent_def_list`: `not_local` for any remote host id, checked first; `no_host`; `host_too_old` with no frame sent, in its own words: "host này chưa cho biết agent đang chạy gì; dừng các terminal rồi mở lại ikeTerm để chạy host mới" / "this host does not say what agents run yet; stop the terminals and open ikeTerm again to run a new host"; then the host's own codes.
- `repo_id_of_folder(path: string): string | null`, an async Tauri command beside `repo_main_worktree`: 32 hex characters or `null`. It never throws.
- `host_status` gains `teams`, `workflowUses`, `itemAssignee` and `agentActivity`, each `boolean | null`, filled as `columnRules` is: `null` while there is no host, else whether `hello` lists the cap.

What the two later steps take from it: V3-3 gets the word, each lần chạy with its own state and the ids to open it, and joins names, titles and folders from the lists it reads already; it does not send a second read while one is out. V3-2b gets `repo_id_of_folder` for a sidebar repo and for a chosen folder, and `itemAssignee` for AC70.

**Lists that grow on purpose** (AC63; each test below fails until its list is extended)

| Where | What is added |
| ----- | ------------- |
| `src-tauri/src/host/tests.rs:1966` | `CAP_AGENT_ACTIVITY` between `CAP_ITEM_ASSIGNEE` and `CAP_LANGUAGE` (the order is pinned) |
| `src-tauri/src/host/tests.rs:3166-3183`, `an_old_desktop_against_a_new_host_keeps_working` | the cap, and its name in the message |
| `src-tauri/src/host/roles.rs:210`, `every_command_has_a_role_and_the_read_only_ones_are_the_ones_the_spec_lists` | `agent.activity` in the list of commands; the `need` match itself does not compile without it |
| `src-tauri/src/pty_host.rs:4216`, `:4259` | `host_agent_activity`; 31 becomes 32 twice |
| `src-tauri/src/pty_host.rs:3398-3436`, the old host test | one `host_too_old` line, and `agent.` among the prefixes that must not be heard |

Not touched: the scan of who reads the agent records (`agent_defs_tests.rs:1247`) and the scan of start callers (`switch.rs:1064`), as long as the store read is at the end of the `impl Store` of `store/agent_defs.rs`, the method is in `tasks/agent_defs.rs`, and the tests that make Executions are in `tasks/agent_runs_tests.rs`. No list on the TypeScript side pins caps or commands. `node scripts/frd.mjs --check` does read the command names from `msg.rs` and fails while no FRD names `agent.activity`.

**Versions and platforms**

| Case | What happens |
| ---- | ------------ |
| Old host, new Desktop | `agentActivity` is `false`; the forward answers `host_too_old`, sends nothing and the link stays up; `repo_id_of_folder` works |
| New host, old Desktop | one more cap it ignores; no answer or push changes |
| Remote host | `not_local`, no frame |
| Back one release | the store is untouched |
| Windows | `C:\repo` and `\\?\C:\repo` give one id; `\\server\share`, `//server/share` and `\\?\UNC\...` give none on every platform; a mapped drive gives none. The store read has no platform part |

**Tasks**

One rust-engineer, one task, since all three parts touch `pty_host.rs` and `lib.rs`. Three commits, in this order, each green alone.

**R1. Rust side of V3-2.** Owner `rust-engineer`. Tier: critical (new role-table row, a path from the page). Security flag: **yes**, see S1. Covers AC41 to AC63 and AC66.

- *Commit 1, repo id* (AC57 to AC61). Files: `src-tauri/src/pty_host.rs`, `src-tauri/src/lib.rs`. The command of D5 and its tests, on the command itself: a repo, its subfolder and a linked worktree give the id `repoid::repo_id` gives; each refused path gives none; a token in `origin` is not in the answer; a config that names a program runs none; on Windows only, `C:\...` and `\\?\C:\...` of one repo give one id (AC65, which no test covers without it); and an assert that `lib.rs` registers it, since nothing calls it before V3-2b.
- *Commit 2, flags* (AC56 for the three existing caps). File: `src-tauri/src/pty_host.rs`. Three fields, one table test over cap listed, not listed and no host.
- *Commit 3, activity* (AC41 to AC55, AC56 for the fourth flag, AC62, AC63, AC66). Files: `src-tauri/src/host_proto/msg.rs`, `host_proto/agent_def.rs`, `host_proto/tests.rs`, `host/roles.rs`, `host/server.rs`, `host/store/agent_defs.rs`, `host/tasks/agent_defs.rs`, `host/tasks/agent_runs_tests.rs`, `host/tests.rs` (all under `src-tauri/src/`), `pty_host.rs`, `lib.rs`. After the EM's text of E1 is ready, since both go in one commit.
- AC52 is tested by breaking a table through the test connection; AC54 by comparing the event log, the audit rows and SQLite's own count of changes before and after.
- AC66 (b): one Task, attempts 1 to 5,000, one `INSERT` from a recursive query in one transaction, `hex(zeroblob(8192))` as the result, an agent on every row. The compared statement counts the rows whose `agent_id` is another word. The read itself walks up to 500 chains, so it needs many more rows than that to show the difference: roughly an eighth of the work at 5,000 rows, half of it at 1,000. If making the store takes over 5 s on a CI machine, go down to 2,500 rows and no lower, and do not loosen the ratio. The engineer reports both times.
- Checks: `cargo test --manifest-path src-tauri/Cargo.toml --lib <name>` for the tests named here and in the table above; both clippy commands (the host binary builds without Tauri).

**E1. FRD and design catalog.** Owner: the EM. In commit 3. Tier: mechanical. Security flag: no, text only.

- `docs/frd/08-host.md`: a section `### FR-H19.` that names `agent.activity`, the cap, the four flags and `repo_id_of_folder`, with a line in the scope list. The check takes any name of four or more words in backticks as a Rust function, so test names must be exact.
- `docs/design/manifest.js`: a `NO_UI` row `["frd/08-host", "FR-H19", "<reason>"]`; the reason: read by the operations view of V3-3 and the repo picker of V3-2b, no screen of its own.
- `docs/design/flows.js`: made again with `node --experimental-strip-types scripts/design.mjs --flows`.
- Then `node scripts/frd.mjs --check` and `node --experimental-strip-types scripts/design.mjs --check`. `HANDOFF.md` last.

**S1. Security review.** Owner `security-reviewer`, after commit 3, before the push. Flag by commit: 1 **yes** (reads a path the page gives; the open points of D5); 2 no (booleans from caps the Desktop already holds); 3 **yes** (a new cap, a new role-table row, and what the answer may not hold: AC53, AC55).

**C1. Code review.** Owner `code-reviewer`, all three commits.

**Q1. What QA checks beyond the Rust tests.** Owner `qa-engineer`. No file: `e2e/` does not change in this step.

- AC64: the `git diff` of the commits has nothing under `src/` or `e2e/` and no new store step.
- AC65: the three CI jobs, with the names of the repo id tests seen in each log.
- AC67: in the QA round of the phase, through the picker of V3-2b, because no screen calls the command before that.

Every criterion from AC41 to AC67 has one owner above. AC68 to AC70 belong to V3-2b.

## 4C. Step V3-3 in full: the operations view

Status: written 2026-12-23; questions decided (4C.8); designed 2026-12-23 (4C.9), which corrected AC71, AC74, AC76 to AC78, AC80, AC81, AC83, AC85, AC87, AC88, AC90, AC91, AC94, AC96 and AC98; being built (IKE-376).

### 4C.1 Goal and stories

The PM's phase names "one operations view". The owner sees each thing that runs with its host, repo, Việc, agent and how long, stops or opens it there, and sees on Bảng agent what each agent runs now.

- As the owner, I see which repo, Việc and agent a running thing belongs to, so that I know what it is without opening it.
- As the owner, I stop a running thing where I see it, and I am told first what stopping it does.
- As the owner, I see on Bảng agent what each agent runs now and how its last lần chạy ended.

### 4C.2 Today

Home's "Đang chạy" is already the list 4A describes: busy tabs, running lần chạy quy trình, Plans and headless Tasks, of this machine and the connected hosts, each with "Mở", how long, and the host (tab rows: the repo) (`src/lib/home.ts:197-270`, `src/components/HomeView.tsx:28-53`). "Danh sách" and "Board" of Agents list terminals and background sessions only; "Task" and "Quy trình" show the host work, one host at a time. What is missing: repo on host rows, Việc, agent, stop, and the Board's activity line. So the smallest step that does the job adds these to Home and builds no new list (Q8).

What stopping does today:

| Thing | Command | What it does | Asked first today |
| ----- | ------- | ------------ | ----------------- |
| Terminal tab | Esc to the terminal (`src/App.tsx:423`) | Stops the current turn; tab, session and background commands stay | No; the Board's button shows "Đã dừng …" with "Tiếp tục" (`AgentsBoard.tsx:462-466`) |
| Headless Task | `task_cancel` (`host/tasks.rs:382`) | The Task is cancelled for good; its lần chạy is asked to stop. A Task that has just failed is marked cancelled too; since IKE-377 one that has succeeded is refused, an older host marks it as well | No ("Hủy" in "Task", shown while running) |
| One lần chạy | `execution_cancel` (`host/tasks.rs:409`) | Stops that run; the Task reads failed and can be run again | No screen calls it |
| Lần chạy quy trình | `wfrun_cancel` (`host/tasks/engine.rs:687`) | Ends the run, cancels its open steps, settles its gates; refuses a run that has ended. "Quy trình" may let it go on later | No ("Hủy lần chạy") |
| Plan | `plan_cancel` (`host/tasks/orchestrator.rs:178`) | Steps not started never start, running ones are cancelled; refuses a Plan that has ended | No ("Hủy Plan") |

The four host commands take a host id and need a proven Desktop (`host/roles.rs:50-76`, `pty_host.rs:1424`), so work on a remote host can be stopped today from "Task" and "Quy trình". Not tried by the analyst. `JobPanel.tsx` has no stop.

The data for the new fields:

| Field | Source | Where it is missing |
| ----- | ------ | ------------------- |
| Repo | the Task's `repo`, else its folder (`cwd`), in the `task_list` answers Home has. The host sets no `repo` on the root Task of a lần chạy quy trình (`host/tasks/engine.rs:328`), nor on a Task made in "Task" or by a proposal | a Task not among those read |
| Việc | the newest Lượt giao of a card in the board read Home already shares (`ItemCard.newest`, always a root Task) | remote hosts, tabs, older Lượt giao, Xong and Đã hủy |
| Agent | `host_agent_activity` (V3-2), names from `role_list` | remote hosts, tabs, a Task run not started as an agent, a host without the cap |
| How long | shown today | nowhere |

### 4C.3 Defaults the analyst took (not asked)

- Stop is on the rows of running things only. "Cần bạn" keeps "Mở" alone, except that a lần chạy quy trình there shows its repo, Việc and agents too. Nothing is approved or rejected.
- Each kind keeps its own words: "Dừng agent", "Hủy Task", "Hủy lần chạy", "Hủy Plan". One word "Dừng" would hide four meanings. "Hủy" alone, as "Task" has it, is not used here: in every other question of the app it is the way out, and in this one it would be the act.
- Work on a connected remote host can be stopped, as in "Task" and "Quy trình". The question names the host.
- A step is stopped through its lần chạy quy trình or Plan, as Home already shows no row for a step. That is also how goal 7.6 shows here: no graph.
- An error stays where it is: "Vừa xong" with "Lỗi".

### 4C.4 Acceptance criteria

The check is one Playwright test on the mocked host unless a line names another. "Running row" is a row of "Đang chạy"; "work row" is a running row or the row of a lần chạy quy trình in "Cần bạn"; "the cap" is `agent_activity`.

Fields:

- **AC71.** A work row of a headless Task, lần chạy quy trình or Plan shows one folder name, from its Task (for a run or a Plan, the root Task): that of the Task's repo; with none, on this machine, that of the sidebar's repo the Task's folder belongs to (a worktree counts for its repo); else that of the Task's folder itself. The tooltip is the whole path it is the name of. A Task not among those read shows none. `C:\r\app`, `\\?\C:\r\app` and `/r/app` all read "app". Check: `home.check.ts`.
- **AC72.** A work row of this machine shows the name of each agent with a lần chạy going in it, each name once: the Task's own; for a lần chạy quy trình, every one with that run; for a Plan, those of its step Tasks. Check: `home.check.ts`.
- **AC73.** A tab row, a row of a remote host, a work row with no agent's lần chạy going, and every row on a host without the cap show no agent text and no placeholder. With no cap, Home sends no `host_agent_activity`.
- **AC74.** A work row of this machine whose Task (for a run or a Plan, the root Task) is the newest Lượt giao of a Việc in the board read shows the Việc's key. Other rows show none. Check: `home.check.ts`.
- **AC75.** When the activity read fails on a host with the cap, the rows show without agent names and Home says "Máy này: đọc thiếu agent" with the error. No row is lost, so no section turns to "Chưa đọc được đủ" for this.

Stop:

- **AC76.** Each running row has one stop button by its kind: tab "Dừng agent", headless Task "Hủy Task", lần chạy quy trình "Hủy lần chạy", Plan "Hủy Plan". No row of "Cần bạn" or "Vừa xong" has one.
- **AC77.** "Dừng agent" sends Esc once to that tab, asks nothing, keeps the tab and shows "Đã dừng <title>"; when the terminal did not take it, the error shows instead. The button is off for the next 5 seconds. Home offers no "Tiếp tục": that would send a prompt.
- **AC78.** The other three buttons first ask, naming the title and the host, with the answers "Không" and the button's own words. The title is shown on one line of at most 120 characters, whatever it holds. The text says for a Task "Task sẽ bị hủy và không chạy lại được.", for a lần chạy quy trình "Lần chạy sẽ kết thúc và các bước đang chạy được yêu cầu dừng.", for a Plan "Các bước chưa chạy sẽ không chạy; các bước đang chạy bị hủy."
- **AC79.** With the question open, Enter, Esc and "Không" each close it and send no command.
- **AC80.** A confirmed stop sends exactly one `task_cancel`, `wfrun_cancel` or `plan_cancel` with that id, and with the host id for a remote host. The button cannot be pressed again until the read of AC83 has ended. When the remote host is no longer connected, nothing is sent to it, Home does not connect it, and the app says "<host>: chưa nối".
- **AC81.** After "Hủy Task" is confirmed, the running Tasks of that host are read again first (`task_list`, running). When the Task is not among them, no `task_cancel` is sent and the app says "Task đã kết thúc, không hủy". When that read fails, nothing is sent and the error shows.
- **AC82.** A refused or failed stop shows the host's words; the row then follows the next read.
- **AC83.** Once a cancel has answered, that host is read again at once, not at the next round. After a cancel that worked, this read, the first that starts after the answer, shows the row no longer in "Đang chạy"; a read already out when it answered may still show it. A tab's row leaves once its agent is no longer busy, which includes an agent whose background command goes on.
- **AC84.** The rows of a host whose last read failed have no stop button.
- **AC85.** With the keyboard alone, each stop button is reached and pressed; its accessible name holds the row's title. After "Không" the focus is on the button that asked; after the stopped row has gone it is on the heading "Đang chạy", never on another row's button.

Bảng agent. On a host with the cap these replace, in `v2-agent-definitions-spec.md`: AC273; the "no last result" half of the line of AC270; the "no call for an activity or a last result" of AC272 and of Gate A of V2-8 (the board still derives neither from Việc, tabs, sessions, Tasks or Executions); and, for this one read, "no event, no timer" of its Reading rule (D106, `:4434`, Q11).

- **AC86.** In place of "host này chưa báo hoạt động", each agent's activity line starts with "Không chạy gì", "Đang khởi động", "Đang chạy", "Đang chờ" or "Không đọc được", as the host answers, whatever the agent's state (a paused agent is not called free); a word the Desktop does not know reads "Không đọc được". Check: `agentBoard.check.ts`.
- **AC87.** With a lần chạy going, the line adds the time since the oldest one started (nothing under one minute, as everywhere in the app), and with more than one also "<n> lần chạy". Check: `agentBoard.check.ts`.
- **AC88.** With a last result, the line adds "Lần gần nhất: " then "Xong", "Lỗi", "Đã hủy", "Chạm giới hạn" or "Mất liên lạc", and how long ago ("vừa rồi" under one minute); with no outcome, or one the Desktop does not know, the time alone. With none answered it says nothing about the past, never "chưa chạy". Check: `agentBoard.check.ts`.
- **AC89.** A Role that has no entry in the answer reads "Chưa biết hoạt động", never "Không chạy gì". Check: `agentBoard.check.ts`.
- **AC90.** When the activity read fails on a host with the cap, the line reads "Chưa đọc được hoạt động", never "Không chạy gì" and never the answer before it, and the rest of the Board is unchanged. Before the first answer it reads "Đang đọc…".
- **AC91.** Unless the host is known to lack the cap, the line beside the figures' window reads "Số liệu cộng dồn của lần chạy headless."
- **AC92.** On a host without the cap the forward answers `host_too_old` (AC62): the Board is as today (AC270, AC273), shows no error and does not ask again while it is shown.
- **AC93.** While Bảng agent is shown and the window is visible, the activity is read again every 10 s and nothing else on the Board gets a timer; after leaving it, no more is sent (Q11).

Cost, words, scope:

- **AC94.** While Home is shown, each 10 s round adds at most one `host_agent_activity`, for this machine only, with no host id, and no second one while one is unanswered. `role_list`, whose answer carries each Role's instruction text, is asked only when a going agent has no known name, once for each such Role id while Home is shown. Until it answers the row shows no agent; when it is refused the row shows the id, as Bảng agent does.
- **AC95.** With the app in English, every new label, question and line is English.
- **AC96.** AC20 changes on purpose: Home's files may also call `task_cancel`, `wfrun_cancel` and `plan_cancel`, each in one place, and still nothing that starts, approves or rejects. `host_agent_activity` and `role_list` are sent for Home by the Board's reader, whose own list of commands is pinned. Check: the scans of `home.check.ts` and `agentBoard.check.ts`.
- **AC97.** The step changes no file under `src-tauri/`. Check: `git diff --name-only` of the step's commits.
- **AC98 (manual, QA round).** On the real app, on macOS, Windows and Linux: (a) a headless Task of this machine and one of a connected host are stopped from Home, and their processes are gone; (b) a lần chạy quy trình of this machine whose step runs as an agent is stopped from Home, and once its process is gone that agent's line on Bảng agent reads "Lần gần nhất: Đã hủy". When Claude gives a final answer of its own while it is being stopped, the host keeps that answer and the line reads "Lỗi" or "Xong" instead: note which one was seen on each OS.

### 4C.5 Cost and versions

Home sends 10 calls per host every 10 s (`plan_list` twice) and one `wfrun_get` per running run (`src/lib/useHome.ts`). V3-3 adds one read per round for this machine (and `role_list` now and then) and none for remote hosts. Home and Bảng agent share that one reader. A cancel adds one read of its host, one `task_list` before it for a Task, and one `hosts_connected` for a remote host. The activity read measured 7 to 15 ms (debug build, 96 records, 10,000 runs; 4B.9); `role_list` and the cost of Home's own reads were never measured. A combined read would be a host step, and old hosts would keep the old reads (Q12).

Versions: a host without the cap gives Home with repo, Việc and stop, without agent names, and today's Bảng agent (AC73, AC92). The reverse case, an old Desktop with a new host, is unchanged by a Desktop-only step.

### 4C.6 Out of scope

Stopping one step or one lần chạy without cancelling its Task; continuing or retrying from Home; stop on "Cần bạn" or "Vừa xong"; background Claude sessions (they stay on the Board); agent names for remote hosts and terminal tabs; Đội and department on a row (4.4 placed them here; the activity read has neither); opening a run from Bảng agent; failure text on rows; a dependency graph; "assigned" and "delegating" (no source); the queue (V3-5); the two other known gaps of 4.4, and the interactive wait (no screen starts such a run).

May change: `src/`, `e2e/`, the flow page with its generated FRD, `docs/design/`. Checks that pin today's behaviour and change on purpose are listed in 4C.9.

### 4C.7 Risks

| Risk | Control |
| ---- | ------- |
| The wrong row is cancelled in a list over several hosts | the question names title and host; the focus is on "Không" (AC78, AC79) |
| A Task that just finished is marked cancelled | read again before cancel (AC81). One that succeeds between that read and the cancel is refused by a host with IKE-377 and marked by an older one; one that fails in that moment is marked by every host |
| A cancel connects a remote host the user has disconnected (`pty_host.rs:1478` connects on any call) | `hosts_connected` is read just before; only a host disconnected in that same moment can still be connected |
| A title written by an agent or a proposal imitates the question's own text | one line, 120 characters, no control or invisible characters (AC78) |
| The Board says "Không chạy gì" about an agent it knows nothing of | AC89, AC90; the 10 s read (AC93) |
| A stopped agent still shows as running for a moment | correct: the lần chạy stays going until its process is gone |
| Home grows into a second control panel | stop only, on running rows; the command list is pinned (AC96) |

### 4C.8 Open questions

Decided 2026-12-23 by the advisor on the PM's delegation: (a) for Q8 to Q12. The PM can change any of them. The options stay below for the record.

**Q8. Where is the operations view?**
- (a) It is Home: "Đang chạy" gets repo, Việc, agent and stop; no new screen. **Recommended:** that list already holds the same kinds from the same hosts, and a second one would cost the same reads. This changes Q4 (a) and AC20 for stopping only (4.4 already places "stopping a run from Home" in V3-3); approving stays off Home.
- (b) A new layout "Vận hành" in Agents, one table; Home stays look-only. More room per row; a fourth list of the same things, and its AC96 command list moves there. M grows.
- (c) Only the new fields on Home and the Bảng agent line, no stop: stop stays in "Task", "Quy trình" and the Board. Smallest; AC76 to AC85 drop.

**Q9. What does stopping a headless Task do?**
- (a) "Hủy", as in "Task": cancelled for good. **Recommended:** one meaning on both screens.
- (b) Stop only the lần chạy going now: the Task reads failed and can be run again. A meaning no screen has today, with new words.
- (c) No stop on Task rows: "Mở", then "Hủy" there.

**Q10. What is asked before stopping?**
- (a) A question for Task, lần chạy quy trình and Plan; a tab stops at once, as on the Board. **Recommended:** after Esc the tab and its session stay, so you go on there; a cancel mostly cannot be taken back.
- (b) Nothing, as "Task" and "Quy trình" do today. Faster; one wrong click in a mixed list ends work on any host.
- (c) A question for all four, tabs too.

**Q11. How fresh is the activity on Bảng agent?**
- (a) Read again every 10 s while shown (that read only). **Recommended:** an old "Không chạy gì" is worse than no line, and the read is small. The Board's rule "no event, no timer" (D106 of the V2 spec) changes for this one read.
- (b) Keep that rule: read only when the Board reads today (open, "Làm mới", after its own change), with "đọc lúc <giờ>" on the line. AC93 changes.

**Q12. One combined read for Home, now (put off by Q5)?**
- (a) No, not in V3. **Recommended:** the step adds two small reads for this machine; the QA round measures Home with several hosts, and a combined read is a later ticket if it costs too much.
- (b) A host step before V3-4. Fewer calls on new hosts; delays the queue, and old hosts keep the old reads.

### 4C.9 Design of V3-3

Written 2026-12-23 by reading the code at `18d036da`, with IKE-377 and V3-2b still uncommitted in the tree. Nothing was run. Build it after V3-2b is committed: both change `src/App.tsx`, `src/types.ts` and `src/lib/en.ts`.

**What the code says about the criteria**

| Criterion | Found |
| --------- | ----- |
| AC71 | As first written it would have been empty for every lần chạy quy trình and for every Task made in "Task": the host stores no repo for them (4C.2). The tests would not have shown it, since the fixtures of `e2e/home.spec.ts` carry a repo. Hence the folder. `basename` (`src/lib/worktrees.ts:4`) splits on `\` and `/`, so every Windows form works |
| AC74 | Holds. `newest.task` is the newest root Task linked to the Việc (`host/store/item_view.rs:235`), and a run's root Task is the one linked, so one comparison serves all three kinds |
| AC77 | A tab at a permission prompt is under "Cần bạn" and has no button here. The status is read every 3 s, so a prompt may have just opened: the Esc is then the one the sidebar and the Board already send at a prompt, a refusal and never an approval. After Esc an agent with a background command reads "shell"; that is not busy, so the row leaves. This and "Esc ends the turn" come from a real run of 2026-10-19 in the project's notes, not from the code. A second Esc on an idle prompt means something else to Claude, hence the 5 s |
| AC80 | All three commands take a host id and reach a connected remote host (`pty_host.rs:1771`, `:2088`, `:2149`). They connect a host that is not connected, hence the check first. A host without Tasks, Plans or workflows is refused by the Desktop in plain words with nothing sent, but it has no such row. A Desktop the host has not accepted gets "this Desktop is not accepted by this host yet: …": shown as AC82 |
| AC81, IKE-377 | The host now refuses to cancel a Task that has **succeeded** ("Task này đã kết thúc thành công nên không hủy được", in the host's language, code `exists`). A failed one is still cancelled, on purpose. So the read before the cancel stays for every host. Home shows the refusal as any other (AC82): the host's words, then the read of AC83, after which the row has left |
| AC83 | `useHome` shares one read per host between mounts and skips a round while one is out. So the read after a cancel must wait for the one going and then start its own; it cannot be a plain extra round |
| AC84 | Confirmed: `state: "failed"` keeps the old rows. A host that is only partly read keeps its buttons: a run or Plan that has ended is refused by the host, and a Task is read again first |
| AC98 (b) | Only partly. A cancelled process ends `cancelled` unless Claude had said how it ended (`host/runtime/claude.rs:835`). Whether a real `claude -p` says something when interrupted is not known: the criterion now asks to note it |

**Decisions**

**D1. One reader, in the files the Board already has.** The types and the tolerant fill go to `agentDefs.ts`, which mirrors `host_proto/agent_def.rs` already; the hook goes to `useAgentBoard.ts` beside `useAgentList`; the words go to `agentBoard.ts`. Home shows names only, never an activity word, so each word has one place.

| Option | Why not |
| ------ | ------- |
| New files `agentActivity.ts` and `useAgentActivity.ts` | A second file with an `invoke` to pin, for one command |
| The read inside `useHome` | Two readers, and a slow activity answer would hold back Home's rows |
| `home.ts` or `useHome.ts` import the Board's libs | `agentBoard.check.ts` then holds them to the Board's rules (no `hostId`), which they cannot meet. `HomeView.tsx`, a component, may import the hook; `home.ts` takes types from `agentDefs.ts` |

**D2. The cards for AC74 come from the board read Home already mounts.** `useViecBoard` stays inside `Stuck`, which exists only for a host with Việc; `Stuck` hands its cards up through a callback, and an empty list when it leaves or while its cards belong to another view.

**D3. The commands stand in `useHome.ts`, once each, as literals.** `HomeView` asks, `useHome` sends and reads again. `home.ts` decides which row may be stopped and what the question says, so both are tested without a screen.

**D4. "Dừng agent" is `App`'s own `stopAgent`,** passed as a prop. Home's files still do not name `pty_write`.

**D5. The question is `confirmDialog`** (`ConfirmHost.tsx`), with `kind: "warning"`. Its first button takes the focus and Enter presses it; Esc and a click outside also answer no. It does not give the focus back by itself, so Home does, as `AutomaticStopBanner.tsx` does.

**Contract: `src/lib/agentDefs.ts`**

The types `AgentNowWord`, `AgentActivity`, `AgentGoing` and `AgentLast` as written in 4B.9, exported, and:

```ts
/** The answer of host_agent_activity, every key put back. An unknown `now` or `state` reads "unreadable"; an unknown outcome is left out; an entry with no role is dropped. */
export const fillActivity: (answer: unknown) => AgentActivity[];
```

**Contract: `src/lib/useAgentBoard.ts`**

`BoardCmd` gains `"host_agent_activity"`, sent as `ask("host_agent_activity", {})`.

```ts
export type ActivityRead = {
  state: "reading" | "old" | "failed" | "ready";
  /** [] unless "ready". */
  agents: AgentActivity[];
  /** The host's words when "failed". */
  error: string | null;
};
/** Every 10 s while `on` and the window is visible. */
export function useAgentActivity(on: boolean): ActivityRead;
/** The host's Roles for the ids given. `asked`: the ask made for this id has ended, well or not. `hostRoles` is null when it was refused. Each id is asked for once per mount. */
export function useHostRoles(roles: string[]): { hostRoles: unknown[] | null; asked: (role: string) => boolean };
```

- `HomeView` makes the name: `asked(role) ? agentName(role, hostRoles) : undefined`. The hook cannot: `agentName` is in `teams.ts`, and `workflowUses.check.ts` holds every file of `src/lib/` that imports `teams` to a list without `invoke`. For the same reason `home.ts` does not import `teams`.
- It runs on `usePoll(..., 10_000)`, whose load answers null when the window is hidden (`usePoll` alone only slows down) and after `host_too_old`, which ends the asking until the next mount or change of `on`.
- One call at a time in the whole app: `createFlights` of `viecPoll.ts`, one key, at module level. A Home that closes and a Board that opens share the call that is out.
- A failed read empties `agents` (AC90, AC75). With `on` false: "reading", `[]`, `null`, and nothing sent.
- The Board passes `on` = its agent list is ready; it does not read `host_status`. Home passes `on` = this machine's host is `ok` and its flag is true.

**Contract: `src/lib/agentBoard.ts`**

```ts
/** `since`: how long ago, "" under one minute. */
export function activityLine(read: Pick<ActivityLike, "state" | "agents">, role: string, since: (iso: string) => string, say: Say): string;
type ActivityLike = { state: "reading" | "old" | "failed" | "ready"; agents: AgentActivity[] };
```

Parts are joined with " · ": the word, the time since the oldest one going, "{count} lần chạy" from two on, "Lần gần nhất: {what}". Examples: "Đang chạy · 12 phút · 2 lần chạy · Lần gần nhất: Lỗi, 3 giờ trước"; "Không chạy gì · Lần gần nhất: vừa rồi".

| Read | Line |
| ---- | ---- |
| "reading" | "Đang đọc…" |
| "old" | "host này chưa báo hoạt động" (`words.activity`, unchanged) |
| "failed" | "Chưa đọc được hoạt động" |
| "ready", no entry | "Chưa biết hoạt động" |

`boardWords` keeps `figuresNote` for "old" and gains `figuresTotals` ("Số liệu cộng dồn của lần chạy headless.") for the other three. In `AgentBoard.tsx` the line has `data-testid="board-activity"`; `since` is `elapsed` with `useNow`, both from `AgentStatus.tsx`. A pure lib takes them as an argument because it may not import a component.

**Contract: `src/lib/home.ts`**

```ts
export type HostStop = { kind: "task" | "run" | "plan"; hostId: string; id: string };
export type HomeStop = { kind: "tab"; tab: string } | HostStop;
// HomeHost gains:  agentActivity: boolean   (host_status.agentActivity === true; false in newHost and for remote hosts)
// HomeRow gains:   folder?: { name: string; path: string }; viec?: string; agents?: string[]; stop?: HomeStop
// homeLists' second argument gains:
//   cards: ItemCard[];                              // the board's, for AC74
//   agents: AgentActivity[];                        // [] when not "ready"
//   roleName: (role: string) => string | undefined;
//   repoOf: (cwd: string) => string | null;         // this machine only
// hostLines gains a last argument: agentsError?: string   // joins this machine's "đọc thiếu …" as "agent"
export const STOP_WORD: Record<HomeStop["kind"], string>; // "Dừng agent" | "Hủy Task" | "Hủy lần chạy" | "Hủy Plan"
/** The question before a cancel. */
export function stopAsk(tr: Tr, row: Pick<HomeRow, "title" | "host">, kind: HostStop["kind"]): { title: string; message: string; ok: string };
```

- `stop` is set on rows of "Đang chạy" only, and not for a host whose state is not `ok`. `folder`, `viec` and `agents` belong to every work row, a run under "Cần bạn" too.
- `viec` and `agents` are set for this machine's host only (`LOCAL_HOST`), and `repoOf` is asked for it only: an id belongs to one host. `home.check.ts` has the same Task id on `local` and on `h1`, and the row of `h1` shows neither.
- Agents of a row: for a Task the entries going with that `task`; for a run those with that `run`; for a Plan those whose `task` is, among the Tasks read, a step of that Plan. Names are listed once, in the host's order.
- The agent error is not put in `missing`: that would turn every section to "Chưa đọc được đủ" (AC75).
- `stopAsk`: `title` and `ok` are the button's words; `message` is "“{title}” trên {host}." and, on the next line, the sentence of AC78. The row's title goes through one helper: runs of white space and of Unicode category C (`/[\s\p{C}]+/gu`) become one space, then 120 characters and "…".

**Contract: `src/lib/useHome.ts`**

```ts
export function useHome(epoch: number): {
  hosts: HomeHost[];
  /** Sends one cancel. "ended": a Task no longer running; "off": a remote host not connected now. Nothing was sent for either. Rejects with the host's words. */
  cancel: (s: HostStop) => Promise<"sent" | "ended" | "off">;
  /** Waits for the read of the host that is out, then reads it once more. Never rejects. */
  reread: (hostId: string) => Promise<void>;
};
```

- `cancel`, in order: for a remote host `hosts_connected` (a failure rejects); for a Task `task_list { hostId?, observed: "running", limit: 200 }` (a failure rejects); then the one command, `{ hostId?, id }`. The id and the host id are those of the row at the press, not of the list at the answer.
- `reread` is the inner half of today's `read` (wait while the shared map holds a read, then start one) without the "this screen is busy" skip. It starts nothing once Home is gone or the window is hidden.

**Contract: `HomeView.tsx` and `App.tsx`**

New props: `onStop: (tab: string) => Promise<boolean>` and `repoOf: (cwd: string) => string | null`. In `App.tsx` `stopAgent` answers whether the terminal took the Esc (its other callers ignore it), and `repoOf` is `repoOfCwd(cwd, recent, worktrees)`.

After a yes: mark the row, `cancel`, show what it came to, `reread` in every case, unmark. A press on a marked row is not possible (`disabled`). The marks are kept by row key, so a round in between does not clear them.

| What happened | What shows |
| ------------- | ---------- |
| "sent" | nothing more; the row leaves with the read |
| "ended" | info toast "Task đã kết thúc, không hủy" |
| "off" | info toast "{name}: chưa nối" (existing words) |
| rejected | error toast "Không dừng được {title}: {why}", `why` as the host said it, as text |
| tab, Esc taken | info toast "Đã dừng {title}" (existing words); the button is off for 5 s |
| tab, Esc not taken | the error toast `stopAgent` already shows |

Row:

- Second line, in this order: outcome, fence, host, folder, Việc key, agents, note, time. Folder and agents are cut with "…" and hold the whole text in their tooltip. Test ids inside a row: `home-folder`, `home-viec`, `home-agents`. A tab's repo stays in its note as today.
- Buttons, in this order: "Mở", then the stop button, both `size="xs" variant="outline"`, in one group. The stop button's accessible name is "{action}: {title}", for example "Hủy lần chạy: Sửa đăng nhập". The tab's tooltip is the sidebar's sentence "Dừng việc đang làm (gửi Esc), giữ tab và phiên. Lệnh nền vẫn chạy."
- Narrow window: the row wraps. The text has a base width of `basis-48` and grows; the button group does not shrink and goes under the text, at the right, when both do not fit. Nothing is hidden at any width.
- Focus: after "Không", the button that asked. When a mark ends and the focus is on nothing: the row's button if the row is still there, else the heading "Đang chạy" (`tabIndex={-1}`). A tab stopped with the mouse, or from a Home left since, gets no focus back: Enter there would send another Esc (security review). Not the next row: its stop button could be a tab's, which asks nothing. If the user has moved the focus meanwhile, it is left alone.

**English** (`en.ts`), new keys only: "Hủy Task" Cancel Task; "{action}: {title}"; "“{title}” trên {host}." “{title}” on {host}.; "Task sẽ bị hủy và không chạy lại được." The task is cancelled and cannot be run again.; "Lần chạy sẽ kết thúc và các bước đang chạy được yêu cầu dừng." The run ends and the steps going are asked to stop.; "Các bước chưa chạy sẽ không chạy; các bước đang chạy bị hủy." Steps not started will not run; steps going are cancelled.; "Task đã kết thúc, không hủy" The task has ended, not cancelled; "Không dừng được {title}: {why}" Could not stop {title}: {why}; "agent" agents; "Không chạy gì" Runs nothing; "Đang chờ" Waiting; "Chưa biết hoạt động" Activity not known; "Chưa đọc được hoạt động" Activity could not be read; "Lần gần nhất: {what}" Last run: {what}; "vừa rồi" just now; "Số liệu cộng dồn của lần chạy headless." Totals of the headless runs. The engineer checks each against the file first: a key that exists by then is reused.

**Lists that change on purpose**

| Where | Change |
| ----- | ------ |
| `home.check.ts`, `COMMANDS` | `task_cancel`, `wfrun_cancel`, `plan_cancel`; and a new test: each stands exactly once, in `useHome.ts` |
| `home.check.ts`, `LIBS` and `NAMED` | libs `toast` and `teams`; names `useAgentActivity`, `useHostRoles` of `@/lib/useAgentBoard` and `confirmDialog` of `@/components/ConfirmHost`. The self-test with `gate_decide` stays, and one is added for `wfrun_resume` |
| `agentBoard.check.ts:542`, `BOARD_CMDS` | `host_agent_activity` |
| `agentBoard.check.ts:545`, `WRAPPER_IMPORTS` | `@/lib/tracking`, and of it `usePoll` only, as `useViec` is held to `itemBoard` |
| `agentBoard.check.ts:569`, `NAMED` | `useAgentActivity`; `elapsed` and `useNow` of `@/components/AgentStatus` |
| `agentBoard.check.ts:483-488` | the old line and note only for "old"; then the lines of AC86 to AC91 |
| Header comments of `AgentBoard.tsx`, `useAgentBoard.ts`, `agentBoard.ts`, `HomeView.tsx`, `home.ts`, `useHome.ts` | they say "no timer", "never says what an agent runs" or "only reads" |
| `e2e/board.ts` | `BOARD_READS` gains `host_agent_activity`, and `FAMILY` must match it (it does not today, so a stray call would pass unseen) |
| `e2e/agent-board.spec.ts:171`, `:460`, `:474` | the first two stay for a host without the cap. In the third the filter `/activ/` allows exactly one command, `host_agent_activity` with no `hostId`. The titles stay as they are until E1: `frd.mjs` finds the tests of T30 and T32 by them |

`package.json` does not change: there is no new check file. `workflowUses.check.ts` does not change either; its walk covers `src/lib/`, `components/settings/` and `components/viec/`, so it is run to see that it stays green.

**Contract: the mock (`e2e/mock.ts`)**

- `agentActivity?: boolean | { agents: any[] }`: `true` is the cap with no entries. `host_agent_activity` answers it, or throws a coded error: `not_local` with a `hostId`, `no_host` while `hostDown`, `host_too_old` without the cap or with `hostOld`, and `agentActivityError?: { code: string; message: string }` when set. Slow and unanswered calls use `hostFault`, as today.
- `task_cancel` also finds a Task of `remote[hostId]`, and raises `updatedAt`.
- `wfrun_cancel` makes a running run `cancelled` with an `endedAt`, and refuses one that has ended with the host's sentence ("run {id} has ended already ({state})"). Today it changes nothing, so AC83 would fail for a reason that is not the app's.
- `plan_cancel` refuses an ended or unknown Plan instead of breaking.
- In `home.spec.ts` the root Tasks of runs get `repo: null`, as the real host has them.

**Tasks**

**F1. The Board's line, Home's fields, Home's stop.** Owner `frontend-engineer`. After V3-2b is committed. Tier: critical (it ends work on any connected host). Security flag: **yes**, for commit 4: Home gains three commands that end work on any connected host. Commits 2 and 3 no; reasons in S1. Covers AC71 to AC96.

- Files, all under `src/`: `lib/agentDefs.ts`, `lib/agentDefs.check.ts`, `lib/agentBoard.ts`, `lib/agentBoard.check.ts`, `lib/useAgentBoard.ts`, `components/agents/AgentBoard.tsx`, `lib/home.ts`, `lib/home.check.ts`, `lib/useHome.ts`, `components/HomeView.tsx`, `App.tsx`, `types.ts` (`agentActivity?: boolean | null` in `HostStatus`), `lib/en.ts`.
- *Commit 2, Bảng agent* (AC86 to AC93). *Commit 3, Home's fields* (AC71 to AC75, AC94). *Commit 4, stop* (AC76 to AC85, AC96). AC95 in each.
- Checks: `npx tsc --noEmit`; `agentDefs.check.ts`, `agentBoard.check.ts`, `home.check.ts`, `workflowUses.check.ts`; prettier through `rtk proxy`; `npm run lint`.

**Q1. Mock, tests, frames.** Owner `qa-engineer`, from the contracts above, at the same time as F1. Tier: standard. Security flag: no, mock data only.

- Files, all under `e2e/`: `mock.ts`, `board.ts`, `agent-board.spec.ts`, `home.spec.ts`, `capture-design-home.spec.ts`, `capture-design-agents-viec.spec.ts`.
- *Commit 1, the mock and `board.ts` alone*: green on today's app. It comes first: without the handler every Board test would read "Chưa đọc được hoạt động". Its tests of the Board go in commit 2, those of Home in 3 and 4, each with the code they test.
- One test for each of AC73, AC75 to AC85, AC90 to AC95; the others are checked in F1's `.check.ts` files. Beyond the obvious: AC80 with a cancel that is slow, one to `h1` with its host id, and one to a host that left `hosts_connected` while the question was open; AC83 with a read already out (`hostFault` delay) when the cancel answers; AC78 with a title of three lines; AC93 with a hidden window; AC76 at 700 px width, both buttons visible.
- AC97: `git diff --name-only`. AC98 belongs to the QA round of the phase.
- Checks: `npx playwright test e2e/home.spec.ts --workers=1`, the same for `e2e/agent-board.spec.ts`, and `e2e/viec-give.spec.ts` once, since it uses `task_cancel` of the mock.

**E1. Flows and frames.** Owner: the EM. *Commit 5*, before the push. Tier: mechanical. Security flag: no, text only.

- `docs/agents-view.html`: H3 gains folder, Việc and agent on a row; H7 becomes "Trang chủ chỉ xem, mở và dừng" and names the three cancels; a new H8 "Dừng một thứ đang chạy" (AC76 to AC85). T30 gets the activity line and loses "không gọi gì để có nó"; T32 says that one read repeats every 10 s; T41 names `host_agent_activity` among the reads.
- `docs/design/manifest.js`: `agents.home` stays H1 to H3 and is captured again with a run that shows folder, Việc, agent and its button; a new frame `agents.home.stop`, the question open, for H8; the `NO_UI` reason of H7 follows its new name; `agents.board` is captured again with the cap. Then the two generators and `--check` of both scripts (skill `docs-sync`).
- `HANDOFF.md` last.

**P1. Pointers in the V2 spec.** Owner `product-analyst`, in commit 5. Tier: mechanical. Security flag: no, text only. File: `docs/v2-agent-definitions-spec.md`: one line at AC264, AC270, AC272, AC273, D106 and Gate A that points to AC86 to AC93.

**S1. Security review.** Owner `security-reviewer`, after commit 4, before the push. Flag by commit:

| Commit | Flag | Reason |
| ------ | ---- | ------ |
| 1, 5 | no | mock data; text |
| 2 | no | one read of this machine, whose command, role and answer were reviewed in V3-2; the pinned lists grow by that name only |
| 3 | no | the same read and `role_list`, no text from a remote host that Home did not show already but a folder path in a tooltip |
| 4 | **yes** | Home gains three commands that end work on any connected host. To look at: the id and host id sent are those of the row that was pressed; no connection is made by a cancel; a title cannot pass for the question; Enter never confirms; nothing but a stop is reachable from Home's files |

**C1. Code review.** Owner `code-reviewer`, commits 1 to 4. Security flag: no, read-only.

**UI draft:** none needed. The step adds text to an existing line, one button of an existing kind to an existing row, and an existing question; the design system decides the rest, and the two frames show it.

**Known limits**

- A folder name is not always a repo: for a worktree the sidebar does not know, and on a remote host, it is the worktree's own name. The path in the tooltip tells. `repoOfCwd` compares with `/`, so on Windows a subfolder of a repo shows its own name; the repo folder itself and its worktrees are right.
- A Task past the newest 200 that is not itself running, such as the root of a very old run, is not read: such a row shows no folder and no Việc.
- More than 200 Tasks running on one host: the oldest are neither shown nor cancelled from Home.

Every criterion from AC71 to AC97 has one task and one check above; AC98 is the QA round's.

## 4D. Step V3-4 in full: the run queue on the host (IKE-379)

Status: written 2026-12-23; questions decided 2026-12-23 (4D.8); designed 2026-12-23 (4D.9), which corrected AC105, AC106, AC109 to AC113, AC115 to AC118, AC120, AC121, AC123, AC124, AC127 to AC130 and added AC132 to AC135. Changed the same day after its security review (the list is at the end of 4D.8): both commits may be built (the second look at commit 2 is worked in). Commit 1 is pushed (`20fb3c10`), commit 2 is being built. Risk high. The criteria are written for the recommended answers; 4D.8 says what another answer changes.

### 4D.1 Goal and stories

The phase plan names "a host-wide run queue" and "waiting runs that hold no slot and survive a host restart without sending a prompt twice" (`product-goal-v3-plan.md:53`). The owner can set how many headless lần chạy go at once on a host; what does not fit waits for a place. This step is the host side; the screen is V3-5, so nothing changes for the owner until then.

- As the owner, I set a limit, so that a plan, a workflow and my own gives do not all run at once.
- As the owner, I know that what waits starts by itself only if what I approved still holds.
- As the owner, I cancel what waits, and the kill switch removes it.

### 4D.2 Today

The approved design of the queue is `v3-architecture-proposal.md:210` (no lần chạy before a place; every check again; written before the adapter starts) and its row V3 (`:482`). This section follows `:210`, except that a step waits where it is and needs no stored request.

No host-wide limit. A Plan and a stage of a workflow each hold back their own steps (`host/tasks/orchestrator.rs:291`, `host/tasks/engine.rs:945`). Every lần chạy without a terminal session is made in one function, `start_run` (`host/tasks.rs:686-864`), under the start lock (`:723`).

| Who starts a lần chạy | Where | Above it |
| --------------------- | ----- | -------- |
| The owner: "Task", Giao on a Việc (`execution.start`) | `host/server.rs:470` | nothing |
| The owner asks for a Plan (`plan.propose`) | `host/tasks.rs:870-893` | nothing |
| The owner approves a sub-task | `host/tasks/api.rs:510`, `subtask.rs:128` | nothing |
| A Plan step | `orchestrator.rs:420` | a Plan |
| A workflow step or fixer | `engine.rs:1373` | a lần chạy quy trình |

A monitor rule, a column rule, an extension, the local API, the phone and Discord start a lần chạy quy trình, never a lần chạy by itself (`host/tasks/switch.rs:1065-1069`, `api.rs:515`, `phone_ops.rs:786`, `reactions.rs:556`).

What the queue has to live with:

- The Desktop sends Task, runtime, mode, permissions, limits and model for a headless run, and no prompt, environment or account (`src/lib/hostTasks.ts:73-82`, `src/lib/viecGive.ts:257`). The wire accepts all of them (`host_proto/msg.rs:972-1018`).
- `execution.start` answers a lần chạy. When it answers an error, Giao cancels the Task (`src/components/viec/ViecGive.tsx:254-281`).
- A Plan step fails on any start error but a gate's (`orchestrator.rs:420-428`); a workflow step waits only on the kill switch's words (`engine.rs:1374-1393`).
- A run and a Plan keep their start settings in memory, since they may hold secrets (`msg.rs:1090-1091`): at a host restart they fail (`engine.rs:1219-1233`, `orchestrator.rs:493`).
- The kill switch lets the owner's own starts through: `desktop` and `plan:` count as by hand (`host/runtime/claude/sandbox.rs:386`).
- A column rule finds a Việc busy from going lần chạy, running workflows and approved Plans (`host/store/item_view.rs:286-300`), so it would not see a give that only waits.
- A monitor rule holds back while a lần chạy quy trình of the folder has not ended (`monitors.rs:445`): one whose steps all wait still holds the folder.
- The runtime's usage limit ends the run `limit_reached`; nothing waits or runs it again (2.2).

Not checked by the analyst: nothing was run; `reactions.rs` and `phone_ops.rs` were seen by search only. Read for the design (4D.9): today the end of a lần chạy wakes only its own Plan or run (`host/tasks.rs:1119`), and the steps of a resumed run do pass `engine.rs:1373`.

### 4D.3 Defaults the analyst took (not asked)

Accepted with the answers of 4D.8 (advisor, on the PM's delegation, 2026-12-23): the design does not reopen them.

- **No limit until the owner sets one.** An existing user sees no change.
- One limit per host. It counts headless lần chạy that are going. Terminals and interactive lần chạy do not count and never wait. The two `claude -p` calls that make no lần chạy (`phone.rs:320`, `botread.rs`) do not count.
- **V1-8 Q31 = a stands.** A rule's start is taken or refused as today. Only the steps of the run it made wait for a place.
- Order: first asked, first served. No priorities.
- On the wire and on screen this is "a place to run" ("chờ chỗ chạy"), never "queue": that word already means the proposals that wait for approval (cap `queue`).
- "Start" below is a start of a headless lần chạy; "a place" is one of the limit; a "request" is a start of the owner kept until it has a place.
- Numbers nobody asked for: a limit of 1 to 64, at most 100 requests, removed requests listed for 24 hours.
- A Plan proposal does not wait: the owner asks again.

### 4D.4 Acceptance criteria

Each is one Rust test unless it says otherwise.

The limit:

- **AC99.** With no limit set (the default, and every store from before this step), no start waits or is refused for want of a place: 20 headless lần chạy go and a 21st starts, and the existing start tests pass with no expected answer edited.
- **AC100.** The limit is a whole number from 1 to 64, set, read and cleared by a proven Desktop, and kept over a host restart. Another value answers `invalid_args`. Each change is logged with the limit and the id of the Desktop that made it.
- **AC101.** Every going headless lần chạy counts: the owner's, a Plan proposal, a sub-task, a Plan step, a workflow step, a fixer. A terminal or interactive lần chạy is not counted and starts with no place free.
- **AC102.** With limit N, starts after it was set never make more than N go at once, also with 2N starts from several threads at the same moment.
- **AC103.** A limit below what is going stops nothing; no new lần chạy starts until fewer than the limit go.
- **AC104.** When a lần chạy ends, or the limit is raised or cleared, what waits gets the free places with no action by the owner.
- **AC105.** Places are given in the order the starts asked, steps and requests together; a new start takes no place while an older one waits for it. A Plan or run waits with one step at a time: its next step asks when the one before has its place. A step that stops asking (its run was paused by the kill switch, failed or was cancelled) loses its turn and holds back nothing. A step whose own run or Plan cannot be read, or holds a step whose end is not taken in yet, is passed over: it keeps its turn, and a later start may take the place meanwhile (code review of commit 1, 2026-12-23).

Steps of a Plan and of a lần chạy quy trình:

- **AC106.** A step with no place stays `pending`, its Plan or run stays going, there is no lần chạy, nothing reads failed or skipped and no refusal is logged. Its Task may exist already and reads `new`. It starts when it gets a place. The same holds for a fixer, and for a step of a resumed run, which keeps its one new try.
- **AC107.** A Plan and a stage still have at most their own `max_parallel` steps going.
- **AC108.** Cancelling the Plan or run while a step waits ends the step as cancelled; it never starts.

The owner's own starts:

- **AC109.** An `execution.start` that says it can wait (`canWait`), with no place, succeeds with a waiting request and no lần chạy. The Task keeps its state (`new`, `failed` or `succeeded`); one event with ids only is logged.
- **AC110.** One that does not say so (an older Desktop, any other client) is refused with `exists` and "host đang chạy đủ {n} lần chạy" (in the host's language), also in the moment when a place is free and an older start is about to take it. No request, no lần chạy, the Task unchanged (Q14).
- **AC111.** A start that is refused today before its lần chạy is made is refused with the same code and words and makes no request: cancelled or running Task, Việc parked, closed or with no repo, outside the Grant, `before_run` gate not approved, host stopping, bad arguments. What today makes a lần chạy that fails at once (the host starts fenced runs only and cannot fence, the program is missing) is not seen when the start asks: a missing fence is seen at its turn (AC117, AC118), a missing program still makes a failed lần chạy.
- **AC112.** A start that carries an environment value, a name to remove, an account, its own prompt or settings over 64 KiB, or whose folder is not there, and a `plan.propose`, do not wait: with no place they are refused as in AC110.
- **AC113.** A Task has at most one request; while it has one, any other start of it (headless, interactive, in a terminal, `plan.propose`) answers `exists`. A host holds at most 100 requests; the next is refused.
- **AC114.** A sub-task never waits. Approved with no place, the approval is refused with the words of AC110, also from an older Desktop; no request and no lần chạy is made, the Task made for it is cancelled, and the proposal waits for a decision again. Approved later with a place free, it runs with its definition checked and no MCP server, as today.
- **AC115.** A request keeps ids, the settings asked (runtime, model, effort, permissions, limits, resume, agent name, folder as written and as the file system resolves it), when, the Task's Việc and assignee then, and whether the host fenced then. No prompt, no environment, no account. A removed one keeps only its ids, times and reason word. With a marker in the Task's title and prompt, the marker is in no request row, no list answer, no `place.*` event (the events of a Task carried its title before this step).

Giving a place to a request:

- **AC116.** The host runs every check of a start again, at that moment, for the decider of the Task as at any start (always the Desktop for a request). The lần chạy has the settings of the request, not other defaults.
- **AC117.** A request that no longer passes is removed with a reason word, makes no lần chạy and leaves the Task as it was. One table test: Task cancelled or gone; Việc parked, closed or with no repo; the Task's Việc or its assignee changed (Q16); older than 24 hours (Q15); gate or Grant now refuses; the folder is gone or resolves to another folder than when asked; it needs a fence, and the sandbox is off or the system has none (Q18). It needs a fence when the host fenced when it asked, or "fenced runs only" is on now.
- **AC118.** A request stays waiting when the reason may pass by itself: the store or the kill switch's state cannot be read, the host is stopping, or it needs a fence, the sandbox is on and a Linux machine reads as unable to fence now. For a request that needs a fence, "now" is a probe made at its turn, never an answer kept from before: a host that read a working sandbox at its start, and whose sandbox no longer starts, does not start the request. It is passed over, so it holds back nothing behind it, keeps its turn, and is tried again within about a minute, or removed at 24 hours. It never starts unfenced in that state.
- **AC119.** At most once: when the write that makes the lần chạy fails, the request still waits and no lần chạy exists; when the host dies after it, the lần chạy reads `lost` at the next start and the request is gone. No request ever makes two.

What V3-5 will read and do:

- **AC120.** A list answers the limit, the number going, what waits (requests, and for each waiting Plan or run its next step, oldest first, with Task, run or Plan ids and the time asked) and the requests removed in the last 24 hours with their reason word (the newest 200). It holds no title, prompt or folder.
- **AC121.** A request can be cancelled: it goes, no lần chạy is made, the Task is unchanged; one already gone answers `not_found`. Cancelling its Task removes it too. `task.cancel` of a **succeeded** Task with a waiting re-run removes the request, leaves the Task succeeded and answers success; without a request it is refused as today (IKE-377).

Restart, kill switch, rules:

- **AC122.** Requests outlive a host restart. None gets a place before the host has settled the last host's lần chạy and read policy and sandbox settings again; then AC116 and AC117 apply. Waiting steps follow today's restart rule of their run or Plan.
- **AC123.** The kill switch removes every request, also those the owner asked at the Desktop, with the reason `stopped`, right after the write that sets the stop; the command line's stop with no host running does the same. A removal that fails never makes the stop fail, and no request starts while stopped. The re-arm removes, in its own write, whatever still waits; if it cannot, the host stays stopped. So a re-arm starts no request.
- **AC124.** A host that starts while stopped removes the requests it finds (`stopped`). While stopped no request gets a place and none is made: the owner's start with a place free starts as today, with none it is refused as in AC110. Waiting steps follow what their run does under the stop today.
- **AC125.** A column rule does not start on a Việc that has a request: it is refused as `item_busy`.
- **AC126.** A start by a rule, an extension, or an approval of the local API, phone or Discord is taken or refused as today; its run's steps wait as in AC106.

Roles, versions, scope:

- **AC127.** Setting the limit, the list and cancel need a proven Desktop (role table test); none is read-only. `task.list`, `wfrun.list` and the pushes gain no field, and a Task's state gains no new word. An answer without a lần chạy goes only to a start that carried `canWait`.
- **AC128.** A new cap. New Desktop with an older host: the three forwards answer `host_too_old`, send no frame and keep the link, and `canWait` is not sent; `host_status` says whether the cap is there. Each forward takes a host id and reaches a connected remote host, as `execution_run` does.
- **AC129.** The two store steps add only new tables, keep every row of a store from before, and raise the floor to their own numbers (38 and 39): the older host refuses this store and leaves it as it was.
- **AC130.** The scan of who may start names the new callers, and a scan holds that the write that takes a request reads the stop first and that a request is inserted from one place. Other pinned lists grow or change only as 4D.9 lists, with the FRD in the same commit. The step changes no file under `src/` or `e2e/`.
- **AC131 (manual, QA round, after V3-5).** On the real app on macOS, Windows and Linux with limit 1: a give and a workflow wait their turn; after the app is quit and the host restarted, the waiting give starts once.
- **AC132.** With limit 1 everything still ends: a run with a parallel stage and a fix loop that needs a round, a Plan with parallel steps, and a request of the owner, all started together, finish with never more than one going; a sub-task approved after them runs.
- **AC133.** A stop and the start of a request at the same moment have two outcomes only: the lần chạy exists and goes on as any start by hand, or the request is removed with `stopped` and there is no lần chạy. After the stop has answered, no request starts, also after a re-arm in the same second.
- **AC134.** For the lần chạy of a request that needs a fence, the runtime refuses to start it when it reads no fence, and the settings it gives Claude ask it to refuse Bash where the sandbox does not start. Nothing else of "fenced runs only" applies: with an account whose own settings widen the fence it starts, as a start by hand does. Every other lần chạy is built as today.
- **AC135 (manual, Linux, before release).** On a machine where the sandbox does not start, a real `claude` given the settings of AC134 runs no Bash command. **It must pass before any release in which the limit can be set** (V3-5). Not verified until then: no test in the repository shows it (M13 of `docs/h2c-read-fence-spec.md`, "not measured").

### 4D.5 Cost and versions

Places are given when a lần chạy ends, a start begins to wait, the limit changes or the host starts. Nothing polls, but a request passed over for a reason that may pass is tried again every 60 s while there is one. Two new store steps, one cap, three commands and their forwards, and the waiting answer of `execution.start`. An older Desktop behaves as today until a limit is set, and only a newer Desktop can set one. Going back one release is not possible on the same store: the older host refuses it and leaves it as it was (AC129), as with every host step since 28.

**Release gate.** No screen can set a limit before V3-5, so V3-4 alone may be released. V3-5 may not, until AC135 has been measured by hand on Linux and has passed. If it fails, Q18 comes back to the PM: the host's own probe is then all that holds the fence of a request.

**What happened (written 2026-12-30).** 0.0.21 and 0.0.22 were released with the limit while this gate still stood open; no exception was recorded. Measured 2026-12-28 on Ubuntu 24.04 arm64 without bubblewrap, with Claude Code 2.1.358 and a stand-in model: claude ended with an error before it asked the model anything, and no command ran. Not measured: a real model, x86_64, other versions. Whether this is taken as AC135 is the PM's to say (IKE-390).

A waiting Task reads what it read before, on every Desktop. A new one shows nowhere on Home. A waiting re-run of a failed one still shows "Lỗi" in "Vừa xong" and its Việc under "Việc bị kẹt" (`src/lib/home.ts:313-314`, `:382`). So V3-5 must, in the same release as the limit setting: make Giao and "Task" say they can wait (without it, Giao over the limit cancels its Task), show the waiting answer, and show a waiting Task as waiting.

### 4D.6 Out of scope

Any screen (V3-5); running a `limit_reached` run again; a limit per runtime, account or repo; priorities and reordering; waiting for terminals; a Plan or lần chạy quy trình that survives a restart (V5); refusing a second give of a Việc (4.4 of V1-5: the dialog's guard alone); placement across hosts (V8).

### 4D.7 Risks

| Risk | Control |
| ---- | ------- |
| A queue starts what the owner no longer wants | every check again (AC116), reasons (AC117), age (Q15), cancel and kill switch (AC121, AC123) |
| A queue widens an approval | only a start that passes now is kept (AC111); the run has the request's settings (AC116) |
| A prompt is sent twice | one write takes the request and makes the lần chạy (AC119) |
| A secret reaches the store | a start with environment or own prompt never waits (AC112, AC115) |
| Places leak and everything waits | places are counted from going lần chạy in the store, checked by AC102 and AC104. One leak stays: an end the store could not write (4D.9, known limits) |
| The same Việc is given twice while the first waits | V3-5 shows the waiting give; the rule path is closed (AC125) |
| A waiting run is closed under its Việc | accepted in V1-5 (PM): the step is then refused and the run fails; the wait makes that window longer |

### 4D.8 Questions, decided

**Decided 2026-12-23 by the advisor on the PM's delegation (the PM can overrule until V3-5 is built: no limit can be set before it): Q13 (a), Q14 (a), Q15 (a), Q16 (a), Q17 (a), Q18 (a).**

- Q13 (a) is built as two commits, each with its own security review: first the limit, the count and the steps that wait, with the owner's start refused when all places are taken; then the stored requests, with restart and at-most-once.
- Q14 (a) changes the row V3 of the approved proposal (`v3-architecture-proposal.md:482`, "may wait in the queue silently"), which contradicts that proposal's own `:210`.
- Q16 (a) compares with the assignee recorded when the request was made, so that a give never removes its own request.
- Q18 (a) is put to the security review of the design by name.

**Decided 2026-12-23 after the security review of 4D.9 (advisor, on the PM's delegation):** the floor rises with both store steps, by the PM's own rule O2 b, with no exception; a sub-task never waits; a request that needs a fence says so to the runtime; a re-arm clears what still waits in its own write, so no clock and no stored number is compared; AC135 must pass before the limit can be set in a release. 4D.4, 4D.5 and 4D.9 are written for these.

The design settles these first, and adds a criterion where the code shows the case (settled in 4D.9):

1. **Deadlock with a limit of 1.** Does any going lần chạy wait for one that needs a place: the parent of an approved sub-task, a step and its fixer, a Plan proposal?
2. **Wake-up and order.** How the engine and the orchestrator learn that a place is free, and one order across steps in memory and stored requests (AC104 to AC106).
3. **The give itself.** `ViecGive` and `BoardGive` write the assignee before or after `execution.start` (Q16).
4. **A succeeded Task with a waiting re-run.** `task.cancel` refuses it since IKE-377: its request can still be removed (AC121), and the kill switch removes requests without `cancel_task` (AC123).

**Q13. What may wait?**
- (a) Steps of Plans and workflows wait where they are; the owner's own starts are kept as requests that outlive a restart. **Recommended:** it is what the phase plan and the approved architecture say. Cost: a store step, three commands; size M.
- (b) Only steps wait; the owner's start above the limit is refused with "host đang chạy đủ {n}". No store step and nothing to survive a restart; size S. AC109, AC113 to AC123 and AC125 mostly drop. Departs from the plan.
- (c) Steps wait; the owner's starts always start at once, above the limit. Smallest for the owner's paths; the limit then binds automatic work only.

**Q14. A start that cannot say it can wait, above the limit (an older Desktop, another client)?**
- (a) Refused, nothing kept (AC110). **Recommended:** the limit holds, and nothing runs after the owner saw a failure. Cost: from an old Desktop, Giao cancels its Task.
- (b) Starts at once, as today. Nothing breaks for old clients; the limit is not a ceiling.
- (c) Waits silently, as the approved proposal says (`v3-architecture-proposal.md:482`). `execution.start` must answer a lần chạy, so one has to exist before it has a place, against `:210` and the decision at the top of this file, and with a state old Desktops do not know. The most work and risk.

(a) and (b) both change that approved row.

**Q15. How old may a request get?**
- (a) 24 hours, then removed with its reason. **Recommended:** an order from yesterday is not an order for today. Cost: a long queue over a weekend loses its tail; give again.
- (b) No limit. Nothing is lost; a start can come days later.
- (c) The owner sets it with the limit. One more setting in the host and in V3-5.

**Q16. The Việc is given to someone else while its start waits?**
- (a) The request is removed. **Recommended:** you changed your mind, and dropping is the safe side. Cost: a label change alone also drops it.
- (b) It still starts: the assignee is a label, and a plain give does not run as that agent (V2-8 Q36).

**Q17. The account hits its usage limit while things wait?**
- (a) Nothing waits for the reset: each gets its place and ends "Chạm giới hạn". **Recommended:** today they would all have started at once and ended the same way. Cost: runs fail and you resume them.
- (b) The host gives no place for that runtime until the reset time the runtime said; no prompt is sent twice. Saves the waiting ones; a wrong reset time holds everything, and the limit is per account. Adds about one ticket.
- (c) Also run the one that hit the limit again. Sends a prompt twice, and the approved plan for retries says never after `limit_reached`.

**Q18. A request gets its place later, maybe with the app closed. What if the host does not fence?** The owner's own starts pass the fence rule and the kill switch as "by hand" (`sandbox.rs:386`).
- (a) It starts when it was fenced at the time asked and still is, or was not fenced then either; a fence lost since removes it. **Recommended:** what was asked with a fence does not run without one. (Corrected after the review: this is not "no less protection than you saw". A proven Desktop may have changed the domains or folders of the fence since, and the lần chạy gets the fence as it is at its turn.) Cost: one stored flag. On Windows, which never fences, a request can still start while you are away.
- (b) As a start by hand today: it starts whatever the fence is now. Simplest; a fence turned off later applies to older requests too.
- (c) Treat a request as unattended: a place only where the host fences or you allowed unfenced work. Strictest; on Windows the owner's starts cannot wait until you turn that on.

### 4D.9 Design of V3-4

Written 2026-12-23 by reading the code at `dd35e925`. Nothing was run. Paths are under `src-tauri/src/` unless they start with `docs/`. `security-reviewer` reads this section before any code (S0).

**The four points of 4D.8**

| Point | Settled |
| ----- | ------- |
| 1. Deadlock with limit 1 | None in the host. A sub-task is filed when its parent ends (`host/tasks.rs:1004`), so no parent is going when it is approved. The fixer is started only after every step of the stage has succeeded (`host/tasks/engine.rs:996`, `:1054`). A Plan exists only after its proposal ended. Root Tasks have no lần chạy. No step waits while it holds a place. AC132 holds it. An agent that itself polls the local API for work it asked for is outside the host: it holds its place until its own time limit |
| 2. Wake-up and order | Today an end wakes its own Plan or run only. One in-memory line and one pass give the order and the wake-up (D2, D3) |
| 3. The give | `ViecGive` writes no assignee: it makes the Task, links it, then starts it (`src/components/viec/ViecGive.tsx:249-279`). `BoardGive` writes the assignee and starts nothing; the give is a later, separate click. So a give never removes its own request. The move to Đang làm that follows a give is what triggers a column rule (`host/tasks/items.rs:537`): the path of AC125 |
| 4. Succeeded Task, waiting re-run | `cancel_task` returns early for it (`host/tasks.rs:405`). The request is removed before that return (AC121). The kill switch does not go through `cancel_task` at all (D6) |

**What the code says about the criteria**

| Criterion | Found |
| --------- | ----- |
| AC102 | Every headless lần chạy is inserted by `start_run` under `starting` (`host/tasks.rs:723`, `:765`), so a count from the store at that point cannot be raced by another start |
| AC105 | `now_iso` has whole seconds, so times cannot order two starts: the line's own order does, and the table's `rowid` after a restart. This is the criterion that costs most: it needs the line of D2 instead of "wake everybody". Kept, because without it a long Plan starves the owner's give; narrowed to one waiting step for each Plan or run |
| AC111 | The "fenced runs only" refusal comes from the adapter, after the lần chạy exists (`host/runtime/claude/sandbox.rs:376`). A missing folder without a Grant is found only there too |
| AC115, AC116 | No decider is stored: `run_decider` (`host/tasks.rs:351`) says `desktop` for every Task that is not a step, and steps make no request |
| AC117, AC118 | "No longer fences" had two cases in one. A sandbox turned off, or a system that has none, does not pass by itself: removed. On Linux it can be one bad probe, asked again after 60 s (`sandbox.rs:420`): kept waiting, never started |
| AC117, no agent definition | Only a step or a sub-task runs under a definition or asks the audit key, and neither makes a request: a start by hand of a Task that ran as an agent is refused (`host/tasks.rs:731`) |
| AC134 | A good probe is kept for the host's life (`sandbox.rs:420`) and `failIfUnavailable` follows `only_fenced` alone (`:1514`): "still fenced" was a belief, not a rule. Hence `must_fence` (D7) |
| AC123 | "Every check again" does not stop a request of the owner: `refuse_stopped` returns at once for `desktop` (`host/tasks/switch.rs:303`). The stop needs a check of its own (D6) |
| AC129 | As first written it was against the rule above `MIGRATIONS` (D9) |

**Decisions**

**D1. A place is counted, never held.** With a limit set, `start_run` counts `headless_going()` (`host/store.rs:1770`: headless rows `starting` or `running`) under `starting`, as the last thing before the lần chạy is made (`host/tasks.rs:765`), so every refusal of today comes first (AC111). With no limit nothing is counted (AC99).

| State of a lần chạy | Counts |
| ------------------- | ------ |
| `starting`, `running`, also one asked to stop that has not ended | yes |
| `exited`, `lost` | no |
| open when the host died | no: `reconcile` marks every open row `lost`, row by row and then by SQL, before anything can start (`host/lifecycle.rs:193`, `host/tasks.rs:1063`) |

Refused: the host's own counter `runs_going` (counts interactive ones, and leaks or drifts on an early return); a counter given out and taken back (the leak the coordinator names).

**D2. One line, in memory.** `Places` (new `host/tasks/places.rs`) keeps the waiting starts in the order they asked: a Task id, whose it is (a run, a Plan or a request), the time, and `passed`. A start takes a place when fewer than the limit go **and** no entry ahead of it is waiting that is not `passed`; a start with no entry has all of them ahead. Otherwise it enters the line at the end. An entry leaves when its lần chạy is made.

- Steps stay in memory, as their runs do. A request also has its row (D5); its entry is made from the table in `rowid` order when the host starts.
- A run or Plan has one entry at most: a pass stops at the first step that has no place, as it does at the kill switch today (`engine.rs:977`).
- A stale entry cannot block. A guard taken at the start of each `engine_pass` and `schedule`, after `sched`, and dropped at every return, removes the entries of that run or Plan that were not asked for again in that pass. `cancel_task` removes the Task's entry. An entry whose row no longer waits (a stop, `place.cancel`) is dropped by the pass with nothing logged a second time.

| Option | Why not |
| ------ | ------- |
| Wake every Plan and run at each end, first come takes it | No order: AC105 fails and a request can starve |
| A stored row for steps too | A step cannot outlive its run at a restart (`engine.rs:1220`); more rows to keep right, nothing gained |
| Two lines, requests after steps | A long workflow then always goes before the owner's give |

**D3. One pass gives the places.** `places_later()` asks for a pass on a thread of its own, as `kick` does, because `run_ended` is called inside `starting` when an adapter fails (`host/tasks.rs:857`). It returns at once when the line is empty. The pass, one at a time under `placing`: go through the line in order while a place is free; for a run call `engine_pass`, for a Plan `schedule`, for a request `request_start` (D5). These are the starts of today, with all their checks.

It is asked for: in `update_execution_with`, right after the store took an `exited` or `lost` (`host/tasks.rs:1108`) and before the reads that can fail; after every **new** entry in the line (not when an entry asks again, or the pass would wake itself), which closes the window between a count that said "full" and an end in the same moment; after `place.limit`; once when the host starts. A pass always gets to an end: with a place free it takes, passes over or removes each entry it visits.

A request that must stay (AC118) becomes `passed` and one retry is asked for in 60 s, one timer at a time (`ponytail`: a fixed wait, no backoff).

**D4. "No place" is a typed field, and no caller waits inside a lock.** `StartError` (`host/tasks/agent_defs.rs:260`) gains `hold: Option<Hold>`, never a compare of texts: `exists` already means "already running". `Hold::NoPlace`: no place. The other two come with commit 2 and are only for a request: `Hold::Off(word)`, it no longer stands and is removed with that reason; `Hold::Later`, it stays and is passed over (AC118).

| Caller, and what it holds | With no place |
| ------------------------- | ------------- |
| `launch` of a Plan step, `sched` (`orchestrator.rs:420`) | It calls `start`, which drops the typed error: it calls `start_run` instead (the runtime is never `terminal`, `:143`). New `Launch::NoPlace`: the loop breaks, the step stays `pending` |
| `launch_task`, `sched` (`engine.rs:1373`) | `Launch::Wait`. It must count as a cause at `:1377`, or a resumed step loses its one retry |
| `propose_plan`, nothing | Refused (AC112) |
| `subtask_approve`, nothing (`subtask.rs:128`) | The Task is cancelled and the proposal goes back to `pending`, as for a changed definition: the tests at `subtask.rs:131` and `api.rs:526` gain `hold.is_some()`. The same in both commits (AC114). A stored request would have to keep and check again the definition and the "no MCP server" of the approval; the proposal already does |
| `execution.start`, nothing | A request with `canWait`, else refused |

**D5. A request is one row, taken by the write that makes the lần chạy.** `execution_create_as` (`host/store.rs:1235`) gains `take: Option<&str>`. In its one transaction: read the stop; delete the waiting row, which must be exactly one; insert the lần chạy; commit. Any failure rolls all of it back.

| The host dies | Task | Request | Prompt |
| ------------- | ---- | ------- | ------ |
| before the commit | unchanged | still waits, starts after the restart if AC116 and AC117 allow | not sent |
| after the commit, before the adapter starts | `failed`, its lần chạy `lost` | gone | not sent, and never sent by itself |
| after the adapter started | the same | gone | sent once; never again by itself |

`request_start` calls `start_run_for` with the request. Its own checks run under `starting`, before `startable`, in this order: `stopped`, `gone`, `cancelled`, `old`, `item`, `assignee`, `folder`, `fence`; then every check of today. The first one only gives the right word, also to what a stopped host finds when it starts (AC124); the transaction above is what decides. `folder`: the folder is resolved again (`std::fs::canonicalize`) and must equal the one kept when asked. What `start_run_for` then answers, while the row still waits:

| Answer | The request |
| ------ | ----------- |
| `hold` is set | as D4 says |
| `gate_required` | `gate` |
| `internal`, `host_stopping` | stays |
| any other code (the Grant's refusal is `invalid_args`) | `refused`, so nothing is tried again for ever |

Once the row is taken, an error is the lần chạy's own, as at any start: nothing is removed or put back.

`assignee` compares the Việc id, `assignee`, `assignee_kind` and `assignee_id` as one text. That the Task ran since cannot happen: while it has a request every other start of it is refused (AC113), and an older host does not open the store (D9).

**D6. The store decides between a stop and a dispatch.** Both are one transaction under the store's one mutex.

- The transaction of `Store::automatic_stop` (`host/store/switch.rs:217`) stays as it is today. After its commit, still under the store's mutex and only when the host is stopped, one separate statement marks every waiting request removed with `stopped`. Its error is dropped. The host's stop, a second stop, the sweep of a re-arm and the command line's stop with no host (`host/stop_cli.rs:151`) all go through it.
- `Store::automatic_rearm` (`:248`) runs the same statement inside its transaction, after the `Left` check. An error there fails the re-arm, like its audit row does, and the host stays stopped. A request is never made while stopped, so whatever waits at a re-arm is from before the stop.
- The transaction of D5 reads the stop itself: stopped is `Off("stopped")`, a state that cannot be read is `Later`. So a request the stop could not remove does not start.
- The insert of a request reads the stop in its transaction too. So after the stop has committed, no request is made and none is taken.
- A dispatch that committed first is a start by hand: the sweep leaves it going, as every `desktop` run today.

Refused: taking `sched` or `starting` for the stop, or a flag in memory. The first makes the stop wait for a spawn; the command line's stop has neither.

**D7. Q18, for the security review by name.** One rule, in `sandbox.rs` beside `fences`. "The system has none" is a reading of `windows` or `os` (`sandbox.rs:470-493`), known for the host's life.

*When asked,* the request keeps "not fenced" only when the host does not fence now **and** the sandbox is off, or the system has none, or `host_guard.fence` says `unfenced` (two probes agreed, `host/tasks/switch.rs:246`). In every other case it keeps "fenced", so one bad probe on Linux does not let it run unfenced later.

*At its turn* it needs a fence when it kept "fenced" or "fenced runs only" is on.

| Needs a fence | Now | The request |
| ------------- | --- | ----------- |
| no | any | starts, also with the app closed; on Windows without "fenced runs only" always so |
| yes | the host fences | starts, with `must_fence` |
| yes | the sandbox is off, or the system has none | removed, `fence` |
| yes | sandbox on, Linux reads unable to fence | stays, tried again |

*The probe.* For a request that needs a fence, `request_start` first probes the machine again, past the answer `missing_probed` keeps, with no lock held but `placing`; the check under `starting` then reads that fresh answer. It runs on every system (on macOS and Windows it costs nothing), so there is no platform branch. It replaces the kept answer, but gives it a new number and a new time only when the kept one is 60 s old: `fence_look` takes two numbers as two separate probes before it records `unfenced` (`host/tasks/switch.rs:249`), and two probes in one second must not count as that. In a test the reading of `reading_for_tests` stands in for it.

*In the runtime,* `RunRequest` (`host/runtime/mod.rs:81`) gains `must_fence: bool`, false in `RunRequest::new`, set only by `start_run_for` from the request. It is not `only_fenced`, and does two things in the Claude adapter:

1. where the adapter checks the refusal (`host/runtime/claude.rs:873`), it also refuses when `must_fence` is set and `fences` of its state is false. The row is taken by then, so this ends as a failed lần chạy with its reason. It closes the window after the host's check;
2. in the settings it has built (`claude.rs:904`), it sets `sandbox.failIfUnavailable` to true, so Claude is asked to refuse Bash where the sandbox does not start. **It does on the one machine measured** (IKE-452, see the release gate in 4D.5); M13 of `docs/h2c-read-fence-spec.md` asks for a real model and is open, and `the_host_says_fenced_only_when_the_sandbox_holds` (`sandbox.rs:2910`) runs the sandbox engine with no Claude. It is AC135.

Refused: treating the run as `only_fenced`. That also refuses an account whose own settings widen the fence (`sandbox.rs:1498`), so for such an owner every start that waited would fail while the same start with a place free runs.

Not compared: a fence that is still on but was changed since (domains, extra folders), or that the account's own settings widen, as at a start by hand today.

**D8. Limit and requests are not in `task.*`.** Three commands under one cap, for a proven Desktop, on remote hosts too: `execution_run` can start and wait there, so the owner must be able to see and set it. `host.load` keeps its meaning.

**D9. The floor rises, to 38 and then 39** (decided 2026-12-23). The rule above `MIGRATIONS` (`host/store.rs:48-50`) and PM decision O2 b (`docs/v3-architecture-proposal.md:468`) say that a ceiling, and a table that a start refusal reads, raise it; AC110 and AC125 read the new tables. Refused: an exception, because an older host would ignore the limit and the requests, and each case of that needs a check of its own here. The proposal's `:210` and `:482` say the opposite and are out of date. The price: after the new host has opened a store, the release before does not open it.

**Contract: store**

```sql
-- 38 (commit 1)
CREATE TABLE run_limit (id INTEGER PRIMARY KEY CHECK (id = 1), max INTEGER);
INSERT INTO run_limit (id) VALUES (1);
INSERT INTO store_floor VALUES (38, 38);
-- 39 (commit 2)
CREATE TABLE run_requests (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, task_id TEXT NOT NULL,
  settings TEXT, asked_at TEXT NOT NULL, removed_at TEXT, reason TEXT,
  CHECK ((removed_at IS NULL) = (settings IS NOT NULL)));
CREATE UNIQUE INDEX run_requests_waiting ON run_requests (task_id) WHERE removed_at IS NULL;
INSERT INTO store_floor VALUES (39, 39);
```

No foreign key. `max` NULL: no limit; a stored value outside 1 to 64 is an error of the store, so nothing starts on it. `settings` is JSON: runtime, model, effort, permissions, limits, resume, agent and cwd as asked, `folder` (the resolved path of the folder the lần chạy would use), `given` (the text of `assignee` in D5) and `fenced` (D7); one that does not parse is removed with `refused`. Every removal, by whatever path, sets `settings` to NULL in the same statement; the `CHECK` holds it. Removed rows older than 24 hours are deleted at each insert and at the host's start.

**Contract: wire** (`host_proto/places.rs`, new; camelCase; `PROTO` stays 1)

- Cap `places` (`CAP_PLACES`), after `agent_activity`; `language` stays last. It comes with commit 1. No release is made between the two commits; a host of commit 1 passes over `canWait` and refuses as in AC110.
- `ExecutionStart` gains `canWait: boolean`, absent when false.
- `execution.start` answers `{ execution }` as today, or `{ waiting: PlaceWaiting }` only when `canWait` was sent. In Rust: `ExecutionOk` is unchanged; a second type `ExecutionWaitsOk`.
- `place.list {}` answers `PlacesOk`; `place.limit { limit: number | null }` and `place.cancel { id }` answer `{}`. Role: `Need::Desktop`. `place.list` and `place.cancel` begin with `desktop_only`; `place.limit` takes the decider of `Server::item_decider` (`host/server.rs:215`), which refuses a connection that proved no key and gives the id to log.

```ts
type PlacesOk = { limit?: number; going: number; waiting: PlaceWaiting[]; removed: PlaceRemoved[] };
type PlaceWaiting = { task: string; request?: string; run?: string; plan?: string; askedAt: string }; // exactly one of the three
type PlaceRemoved = { request: string; task: string; askedAt: string; removedAt: string; reason: string }; // newest first
// reason: cancelled | gone | old | item | assignee | folder | fence | gate | refused | stopped; an unknown word is shown as "refused"
```

| Error | When |
| ----- | ---- |
| `exists` | no place and cannot wait (AC110); the Task has a request: "Task này đang chờ chỗ chạy" / "this Task is waiting for a place to run"; 100 waiting: "đã có 100 lần chạy chờ chỗ" / "100 starts are waiting already" |
| `invalid_args` | a limit outside 1 to 64 |
| `not_found` | `place.cancel` of a request that is gone |
| `forbidden`, `internal` | not a proven Desktop; the store failed |

The words of AC110 in English: "the host already runs {n} runs, its limit".

Events, log only, no push: `place.asked { request, task }`, `place.removed { request, task, reason }`, both with the Việc as `corr`; a stop, a re-arm or a host that starts while stopped logs one `place.removed` with `stopped` for each request it removes, after its commit, and a line that fails never fails it; `place.limit { limit, by }`, `by` being the fingerprint of the Desktop's key as `ItemDecider::id` gives it (a digest of a public key, not a secret). They can appear in the event list of a Việc: V3-5 gives them words.

**Contract: host, inside**

```rust
enum Started { Run(Execution), Waits(PlaceWaiting) }
fn start_run(&self, a: &ExecutionStart, runtime: &str, purpose: Purpose, agent: Option<&AgentPin>) -> Result<Execution, StartError>; // as today
fn start_run_for(&self, a: .., runtime: .., purpose: .., agent: .., req: Option<&PlaceRequest>) -> Result<Started, StartError>; // the body; commit 2
pub fn start(&self, a: &ExecutionStart) -> Result<Execution, ErrorBody>;            // as today, never waits
pub fn start_or_wait(&self, a: &ExecutionStart) -> Result<Started, ErrorBody>;      // the server's arm
fn startable(&self, id: &str, req: Option<&str>) -> Result<Task, ErrorBody>;        // refuses a Task with another request
```

`start_run` and `start` keep their signatures, since many tests call them. The wrapper passes `canWait: false`, so it never meets `Waits`; if it did, it answers the refusal of AC110. So steps, proposals and sub-tasks cannot make a request: `start_or_wait` is the only way to one. `PlaceRequest` is the stored row, not the adapter's `RunRequest`.

**Contract: Desktop** (`pty_host.rs`)

- `host_place_list(hostId?): PlacesOk`, `host_place_limit(hostId?, limit: number | null): void`, `host_place_cancel(hostId?, id: string): void`. Refusals are `{ code, message }`: `no_host`; `host_too_old`, no frame sent: "host này chưa có giới hạn lần chạy; dừng các terminal rồi mở lại ikeTerm để chạy host mới" / "this host has no limit on runs yet; stop the terminals and open ikeTerm again to run a new host"; then the host's codes. Not through `viec()`, which refuses a remote host.
- `execution_run` gains `canWait?: boolean`. It is sent only to a host with the cap; without the cap the start goes out as today. The answer is the Execution as today, or `{ waiting: PlaceWaiting }` (an untagged enum). Today's callers send nothing new and get the same answer.
- `host_status` gains `places: boolean | null`, filled as `agentActivity`.

**Lock order:** `placing`, the audit key, `sched`, `starting`, the line, the store. `placing` is taken only by the pass, on its own thread, with no other lock held; whoever holds a lock asks for a pass and never runs one. The line's lock is held for no call. The one start that asks the audit key under `starting` (a sub-task, `host/tasks.rs:762`) stays as it is.

**Places in code**

| Where | Change |
| ----- | ------ |
| `host/tasks.rs:765` | place check, then `take`; `:470` `startable`; `:391` `cancel_task` removes request and entry first; `:1108` wake-up; `:447` `start_or_wait` |
| `host/tasks/engine.rs:843`, `:977`, `:1373-1394`; `orchestrator.rs:233`, `:309`, `:420` | guard, break, typed hold |
| `host/store/item_view.rs:298` | `item_busy_in` also asks for a waiting request of the Việc. Not `phone_going_in`: the phone's "going" stays as it is |
| `host/store/switch.rs:217` | D6 |
| `host/lifecycle.rs:196` | after `fence_look`, before `monitors_start`: load the line, ask for a pass. On a stopped host that pass removes what it finds; nothing is going yet, so a place is free and it reaches every request |
| `host/runtime/claude/sandbox.rs:371`, `host/runtime/mod.rs:81`, `host/runtime/claude.rs:872` | D7 |
| `host/server.rs:470` | `start_or_wait`; three new arms |

**Lists that change on purpose**

| Where | What |
| ----- | ---- |
| `host/tasks/switch.rs:1064-1101` | `start_run`: `orchestrator.rs` 1 in commit 1. `.start`: `orchestrator.rs` leaves in commit 1, `server.rs` in commit 2. New in commit 2: `start_run_for` and `start_or_wait` with their callers; the insert of a request, called from `host/tasks.rs` once and nowhere else; the body of `execution_create_as` reads the stop before it takes the row |
| `host/tests.rs:1966`, `:3166-3187` | the cap, before `language` |
| `host/roles.rs:210` | the three commands |
| `pty_host.rs:3444`, `:4023` | the old host test, the flags table |
| `host/tasks/column_rules/trigger_tests.rs:965`, `host/tasks/agent_runs_tests.rs:1304`, `:1313` | one new field, one new argument; no expected answer |

The tests that count steps or floors take the numbers from `MIGRATIONS` (`host/store.rs:3743`, `host/tasks/teams_tests.rs:287`) and hold as they are, since both steps raise the floor to their own number.

**`e2e-real/`, searched for what it holds of today** (commands, caps, floors, start refusals, proposals). Nothing there changes in this step, because no limit is set and `src/` is not touched:

| Where | Why it holds |
| ----- | ------------ |
| `runtime.spec.ts:108` | "already running" comes from `startable`, before any place is counted |
| `execution_run` in `runtime`, `delegation`, `remote.spec.ts`, `qa/p8.qa.ts`, `qa/p9.qa.ts` | without `canWait` the answer is the bare Execution |
| `host_status` in `tasks`, `workflows`, `delegation.spec.ts`; the caps in `remote.spec.ts:81` | each looks for its own field or cap; new ones are only added |
| `qa/p9.qa.ts:67-92` | an approved sub-task runs at once with no limit |
| `qa/v2-old-host.qa.ts:144-192` | already expects that an older host refuses a newer store and leaves it as it was: AC129 on real builds |
| `org.spec.ts:372-487` | V3-4 adds no call of the page. The list of commands there is of "Bảng agent" itself, which calls nothing new in V3-5 either (4E.9) |

**Versions and platforms**

| Case | What happens |
| ---- | ------------ |
| Old Desktop, new host | no limit: as today. With one: refused as in AC110; Giao then cancels its Task; an approval of a sub-task is refused and its proposal waits for a decision again |
| New Desktop, old host | `canWait` not sent, `places` is `false` |
| Back one release | the older host refuses the store (AC129, D9) |
| Windows, Linux, macOS | no platform branch: D7 goes by the word of the reading. Windows never fences, so there every request is kept as "not fenced" |

**Tasks**

One rust-engineer: both commits touch `host/tasks.rs`, `store.rs` and `pty_host.rs`. In order: S0 (done for commit 1), R1, S1 for commit 1, R2, S1 for commit 2.

**S0. Security review of this design.** Owner `security-reviewer`. Tier: critical. Done twice on 2026-12-23, the second time for commit 2; its changes are worked in. By name, for S1 to check in the code: Q18 and D7 with `must_fence` and the fresh probe; the stop against a dispatch and the re-arm that clears (D6, AC123, AC133); what a row keeps (AC115: permission patterns are kept as asked, as `RunSettings` already keeps them); the limit reachable on a remote host (D8).

**R1. Commit 1: the limit, the count, waiting steps.** Owner `rust-engineer`. Tier: critical. Security flag: **yes** (start path, new commands). Covers AC99 to AC108, AC110, AC114, AC126 to AC130 for what is there, AC120 without requests, AC132 without the request.

- Files: `host/store.rs` (step 38), `host/store/places.rs` (new), `host/tasks/places.rs` and `host/tasks/places_tests.rs` (new), `host/tasks.rs`, `host/tasks/engine.rs`, `orchestrator.rs`, `subtask.rs`, `api.rs`, `agent_defs.rs`, `switch.rs` (the scan), `column_rules/trigger_tests.rs`, `host/roles.rs`, `host/server.rs`, `host/lifecycle.rs`, `host/tests.rs`, `host_proto/places.rs` (new), its `mod` line, `host_proto/msg.rs`, `host_proto/tests.rs`, `pty_host.rs`, `lib.rs`.
- `canWait`, `place.cancel`, the waiting answer, `must_fence`, `Hold::Off` and `Hold::Later` are not in this commit. A sub-task with no place goes back to `pending`, and that is final (AC114). `place.limit` logs who set it (AC100).
- AC102 and AC132 use fake runs that wait for the test, and count the store at every start, not the clock. AC105: limit 1, one going, then a step of run A, a step of Plan B and a new start, ended one by one.
- The step test opens a store of 37 steps with rows (skill `host-store-step`): they stay, and a host of 37 steps refuses the store after it. R2 does the same with 38 and 39.

**As built in commit 1 (2026-12-23), binding for R2 where it differs from the text above:**

- D3: the line is woken after the Task has followed its ended lần chạy, not right after the store write; otherwise a pass reads a step that failed as one that goes.
- D2: an entry leaves the line when its start takes the place, not when the lần chạy is made. A failed insert wakes the line.
- D2: `passed` is there already, in memory only and not in `place.list`. It is set when the run or Plan cannot be read, or holds a `running` step whose lần chạy has ended and is not taken in yet (`step_unread`). A start takes a place when every entry ahead of it is `passed`. No timer yet: the 60 s retry comes with R2.
- An owner's start that is refused although a place is free wakes the line.
- There is no `place_drop`: `cancel_task` kicks the run or Plan, whose pass drops the entry. R2 removes a request's row and entry itself, before the early return of `cancel_task` for a succeeded Task (AC121).
- `host_place_limit` with no `limit` is refused with Tauri's plain string; only an explicit `null` clears the limit.
- For V3-5: `HostStatus.places: boolean | null`; `host_place_list({ hostId? })` answers `{ limit?, going, waiting: { task, request?, run?, plan?, askedAt }[], removed: [] }`; `host_place_limit({ hostId?, limit: number | null })`.
- Step 38 is fixed from here on; a change of a table goes into step 39. The write of a step's run looks at the steps beside it once more (IKE-380), with or without a limit.

**R2. Commit 2: requests.** Owner `rust-engineer`, after S1 has passed commit 1. Tier: critical. Security flag: **yes**. Covers AC109, AC111 to AC113, AC115 to AC119, AC121 to AC125, AC133, AC134, and the rest of AC120, AC127 to AC130 and AC132.

- Files: those of R1 except `engine.rs`, `orchestrator.rs`, `subtask.rs`, `api.rs` and `trigger_tests.rs`; and `host/store/item_view.rs`, `host/store/switch.rs`, `host/stop_cli/tests.rs`, `host/tasks/agent_runs_tests.rs`, `host/runtime/mod.rs`, `host/runtime/claude.rs`, `host/runtime/claude/sandbox.rs`, `host/runtime/claude/tests.rs`.
- AC117 and AC118 set the machine's reading with `reading_for_tests`, so all rows of D7 run on the three systems. The folder row swaps a link to another folder on Unix, and on Windows removes the folder and makes a junction or skips that one row by name in the test's output.
- AC118's probe: the kept answer says "fences", a new probe says it does not: the request stays and no lần chạy is made. A unit test of the kept answer holds that two probes within 60 s have one number.
- AC134 tests the settings the adapter builds, with `must_fence` on and off, the refusal at a reading of no fence, and an account that widens the fence, which starts. It does not test Claude.
- AC123 makes the removal fail at the stop: the host is stopped and the request does not start; the re-arm then removes the request. Then it makes it fail in the re-arm too: the re-arm is refused and the host stays stopped.
- AC119 breaks the insert of the lần chạy through the test connection, then dies between the commit and the adapter by dropping `Tasks` and opening the store again. AC133 runs both orders with a hook between the checks and the transaction, not a race of threads.
- AC115 writes the marker in title and prompt and searches the whole store dump outside `tasks`, the event log and the answers.

Checks for both: `cargo test --manifest-path src-tauri/Cargo.toml --lib places`, then the tests of "Lists that change on purpose" by name, `--lib switch`, `--lib subtask`, `--lib store`, and for commit 2 `--lib sandbox` and `--lib stop_cli`; both clippy commands (the host binary has no Tauri).

**As built in commit 2 (2026-12-23):**

- A request leaves the line once the write that makes its run has taken its row, not when it takes the place. If that write fails, the request is passed over and tried again after 60 s.
- `Started` is one untagged answer, `{ execution }` or `{ waiting }`; there is no `ExecutionWaitsOk`. The shape on the wire is the one of the contract.
- The Task's Việc and assignee at the turn come from `request_given` in `store/items.rs`, a new reader of the typed assignee, added to `ASSIGNEE_PINS`.
- A start with its own prompt, an environment or an account never waits, even with `canWait`: it is refused as before. At most 100 requests wait on a host.
- After the reviews: a request keeps the fingerprint of the Desktop key that asked, and is removed with `refused` when that key is no longer accepted at its turn. A pass probes the machine once at most, with a time limit.
- A stop between the row and its entry refuses the start (it does not answer `waiting`); the log then has `place.removed` with no `place.asked`.
- For V3-5: `execution_run({ …, canWait? })` answers the bare Execution or `{ waiting: { task, request, askedAt } }`. `host_place_cancel({ hostId?, id })`; a request that waits no more is `not_found`. `host_place_list` also answers `removed: { request, task, askedAt, removedAt, reason }[]`, newest first, 24 hours, at most 200. The reasons are `cancelled`, `gone`, `old`, `item`, `assignee`, `folder`, `fence`, `gate`, `refused`, `stopped`. With 100 waiting, or a request of the same Task waiting, a start is refused with `exists`.
- A request that starts logs no `place.*` line: `execution.started` ends the wait in an event list.

**S1. Security review of the code.** Owner `security-reviewer`, once for each commit, before its push. **C1. Code review.** Owner `code-reviewer`, each commit.

**E1. Docs.** Owner: the EM, in the same commits. Tier: mechanical. Security flag: no. `docs/frd/08-host.md`: `### FR-H20.` that names `place.list`, `place.limit`, the cap and the flag in commit 1, `place.cancel` and `canWait` in commit 2; a `NO_UI` row in `docs/design/manifest.js` (reason: read by V3-5); `docs/design/flows.js` made again; then the two `--check` runs. `docs/v3-architecture-proposal.md:210` and `:482` are corrected for D9. `HANDOFF.md` last. No release between the commits.

**Q1.** Owner `qa-engineer`: AC130's `git diff` has nothing under `src/` or `e2e/`; the names of the new tests seen in the three CI logs; AC135 by hand on Linux before V3-5 is released (`--model claude-haiku-5-5`); AC131 in the QA round (V3-8).

**What V3-5 takes from it:** no release before AC135 has passed (4D.5); `canWait` in the same release as the limit setting; both answers of `execution_run`; the words for the reasons and the events; on `{ waiting }` Giao counts as done and does not cancel its Task.

**Known limits**

- A waiting start runs in its folder as written, after the resolved folder was compared: a link swapped between the two is followed, as at a start by hand.
- A Desktop key that is removed and accepted again before the turn lets its waiting start run: the owner has trusted that Desktop again.
- A probe of the fence that times out (5 s for each command) counts as a reading, like a `bwrap` that fails: two of them 60 s apart record `unfenced`, which voids monitor and column rules. A start asked then is stored as needing no fence and runs as a start by hand would.
- `place.cancel` does not log which Desktop cancelled. A removed request's settings are NULL, but SQLite's freed pages can keep the old bytes for a time (folder, assignee, permission patterns; never a prompt or an environment).
- A lần chạy whose end the store could not write stays `running` and holds its place until the host restarts, as its Task does today. With limit 1 everything waits; raising the limit frees it.
- After a crash of the host an agent process it left behind is not counted: its lần chạy reads `lost`.
- With all places taken for a day, a request reads as waiting after 24 hours; it is removed at its turn and never starts.
- The host ends by itself when it is idle, also while a request is only passed over. The request waits for the next start of the host.
- A linked run paused by the kill switch asks again after the re-arm, at the end of the line.
- Each approval of a sub-task that is refused for want of a place leaves one cancelled Task, as a changed definition does today.
- If the owner's own Claude settings widen the fence, a request that needs a fence runs with it widened, as a start by hand does today. "Fenced runs only" refuses both.
- On a Linux machine that cannot fence, a request made before two probes agreed (about the first minute of a new store) is kept as "fenced": it waits and is removed at 24 hours.
- Whether Claude refuses Bash when its sandbox does not start is not verified (AC135, a gate of V3-5's release). Until then the fresh probe at the request's turn is what holds.

Every criterion from AC99 to AC135 has one task above; AC131 and AC135 are manual.

## 4E. Step V3-5 in full: the run queue on the Desktop

Status: written 2026-12-23; questions decided 2026-12-23 (4E.8); designed 2026-12-23 (4E.9) against V3-4 as committed (`cae0cbee`); built and pushed 2026-12-24 (IKE-381, IKE-385). The criteria are written for the decided answers.

### 4E.1 Goal and stories

The owner sets how many headless lần chạy go at once on a host, sees what waits for a place and why, and cancels it.

- As the owner, I can set how many lần chạy go at once on a host, so that the machine is not overloaded.
- As the owner, I can see how much of that limit is in use, so that I know why a start would wait.
- As the owner, I can see that what I start has to wait and is kept, so that I do not start it twice.
- As the owner, I can see what waits and what was dropped and why, so that no work disappears unnoticed.
- As the owner, I can cancel a waiting start, so that it does not run later when I no longer want it.

### 4E.2 Today

- Giao does task, link, `execution_run`; on an error it cancels the Task, on success it moves the Việc to Đang làm and closes (`src/components/viec/ViecGive.tsx:245-320`). "Giao để chạy…" of the Agent Board opens this same dialog (`src/components/agents/BoardGive.tsx:83-94`).
- "Task" makes or re-runs through `execution_run` (`src/lib/useHostTasks.ts:168-193`). It follows pushes, and shows "Chạy" or "Chạy lại" for a Task that does not run (`src/components/HostTasksView.tsx:237-246`).
- "Giao…" is off only for a going lần chạy or a running lần chạy quy trình (`src/lib/viecGive.ts:21-35`). A waiting start is neither, so the Việc could be given twice and both would run.
- Home reads each connected host every 10 s and stops what runs after a question (`src/components/HomeView.tsx:320-346`). A failed Task is a row of "Vừa xong" (`src/lib/home.ts`, the Task loop of `homeLists`) and makes its Việc "bị kẹt" (`home.ts:376-395`).
- The Việc card's "Cần bạn" with "Lần chạy lỗi" is the host's own mark (`src/components/viec/ViecView.tsx:188-197`, `words.ts:12`).
- Settings has one card with a host picker for a host's guards (`src/components/SandboxGuard.tsx:215`, `:326-335`). Picking a host that is not connected connects it (`src-tauri/src/pty_host.rs:1446-1451`, `:1500-1512`).
- From V3-4 the host has `host_place_list`, `host_place_limit`, `host_place_cancel` and `canWait` on `execution_run`. The list gives ids only, no title; `place.*` events are written to the log and pushed to nobody (4D.9). Nothing in `src/` calls any of them yet.
- A Việc's detail lists its events with the same line writer as "Dòng thời gian" (`src/components/viec/ViecDetail.tsx:621-627`, `src/components/HostTimelineView.tsx:62-81`), which would show a `place.*` line as ids and a wire word. That list is read with `host_item_events`, which gives every line whose `corr` is the Việc.

**Checked against the code on 2026-12-23** (`solution-architect`; both commits of V3-4 as committed, `host_proto/places.rs`, `host/tasks/places.rs`, `host/store/places.rs`, `pty_host.rs`; nothing was run):

| Point | Found |
| ----- | ----- |
| Events (AC156) | `place.asked { request, task }` and `place.removed { request, task, reason }` carry the Việc as `corr`, so they reach its list. They have the Task's id and no title, on purpose (AC115). A stop or a re-arm logs one `place.removed` with `stopped` for each request it removes (4D.9, changed 2026-12-23 for this), so the list of a Việc says that the wait ended. A stop by the command line with no host running still logs nothing; the list of removed requests has it |
| Fence (AC143) | `sandbox_get` tells the rows apart: `off`, `onlyFenced`, and `missing`, which is `windows` or `os` (none on this system) or `bubblewrap`, `socat` or `userns` (Linux lacks a piece) (`host_proto/msg.rs:467`). No host change |
| Answer of `execution_run` (AC141, AC142, AC144) | With the cap: the bare Execution, or `{ waiting: { task, request, askedAt } }`; the page tells them apart by the key `waiting`. Without it: `canWait` is not sent and the answer is the bare Execution. An error is a plain string in both cases, the host's words, not `{ code, message }`; the three `host_place_*` commands do answer `{ code, message }` |
| Limit (AC150) | `limit` is absent when none is set, and a request can still wait then (AC118) |
| A wait that is over (AC145 to AC154) | Asking for a place and removing a request leave the Task as it was. A start, an end and a cancel set its `updatedAt`, from the same clock and in the same format as `askedAt` and `removedAt`; linking to a Việc does not (`host/store.rs:1197-1229`, `host/store/places.rs`). While a request waits the host refuses every other start of its Task, "Đề xuất Plan" included (`startable`, `host/tasks.rs:505`, `:763`, `:935`). So "changed later than `askedAt`" says that the wait is over |
| Steps (AC149) | The `task` of a waiting step is the step's own Task, not the root of its run or Plan: a row is found by `run` or `plan` |
| Refused although it can wait (AC144) | Same Task already waiting, or 100 waiting: `exists`, in the host's words. "Giao", "Task mới" and "Chạy lại" send no prompt, account or `command`, and the Desktop adds an environment only for a `command` (`pty_host.rs:2257-2267`), so their starts can wait, on this machine too. The host still refuses instead of keeping when the automatic stop is on, or the folder cannot be resolved (`host/tasks/places.rs:367-394`) |

### 4E.3 Defaults the analyst took (not asked)

Accepted with the answers of 4E.8 (advisor, on the PM's delegation, 2026-12-23), with one more: Giao stays off when the list cannot be read on a host with the cap (AC145).

- The words are "chờ chỗ chạy" and "lệnh chờ", never "hàng chờ" (4D.3). A "request" below is a stored start of the owner; a waiting step has no request.
- The limit is a row of the card "Sandbox và Desktop", which already picks a host. No new card.
- A step shows as a note on its lần chạy quy trình or Plan row, and is ended with "Hủy lần chạy" or "Hủy Plan". The list holds one step for each run or Plan, so no count of steps is shown.
- "Quy trình" and "Bảng agent" are unchanged (Q21).
- A cancelled or dropped wait does not move the Việc back, as a failed run does not (V1-5 Q8).
- Running wins: a Task that runs, or that has changed since its start was asked (`updatedAt` later than `askedAt`), does not wait, whatever the list of waits still says. The second half covers a run that has already ended.

### 4E.4 Acceptance criteria

The check is one Playwright test on the mocked host unless a line names another. "The list" is `host_place_list`.

Earlier criteria this step changes on purpose: AC76 (a waiting row is not a running row and has its own button, AC151) and AC96 (AC162). AC13 to AC15 still hold; AC148 adds rows to "Đang chạy". AC131 is measured by the same run as AC164.

The limit, Settings:

- **AC136.** The card shows, for the host picked, "Số lần chạy không giao diện cùng lúc" with "Không giới hạn · đang chạy {going}" when none is set, else "Đang chạy {going}/{limit}". It is read when the card opens, when the host changes and after a save.
- **AC137.** Saving a whole number from 1 to 64 sends one `host_place_limit` with it and the picked host. Saving an empty field sends `limit: null`. Anything else shows "Từ 1 đến 64" and sends nothing.
- **AC138.** The row says "Lần chạy vượt giới hạn sẽ chờ chỗ. Terminal và tab Claude không tính. Hạ giới hạn không dừng lần chạy đang đi."
- **AC139.** On a host without the cap the field is off and reads "Host này chưa có giới hạn lần chạy. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới." A read or save that fails shows the host's words.

A start that waits:

- **AC140.** Giao, "Task mới" and "Chạy lại" send `canWait`.
- **AC141.** When Giao is answered "waiting", no `task_cancel` is sent, the Việc is moved to Đang làm as today, the dialog closes and a message reads "Lượt giao {key} đang chờ chỗ chạy trên {host}. Xem ở Trang chủ." When the move fails, the dialog stays and says the Lượt giao waits, with the host's words; it does not say it runs.
- **AC142.** When "Task mới" or "Chạy lại" is answered "waiting", the dialog closes, no error shows and a message reads "Đang chờ chỗ chạy trên {host}. Tự chạy khi có chỗ."
- **AC143.** That message gets one more sentence from what `sandbox_get` says of the host. Check: a `.check.ts` of the choice.

| Host | Added sentence |
| ---- | -------------- |
| fenced | none |
| unfenced, "Chỉ chạy khi có hàng rào" off | Host này không có hàng rào: lần chạy có thể bắt đầu khi bạn không ngồi máy. |
| that option on; sandbox off, or `missing` is `windows` or `os` | Host chỉ chạy khi có hàng rào: tới lượt mà vẫn chưa có thì lệnh chờ bị bỏ. |
| that option on, sandbox on; any other word in `missing` (Linux lacks a piece of the sandbox) | Host chỉ chạy khi có hàng rào: lệnh chờ ở lại tới khi máy rào được, tối đa 24 giờ. |
| not read | Chưa đọc được hàng rào của host. |
- **AC144.** A start the host refuses behaves as today, with the host's words.
- **AC145.** The Giao dialog is off with "Việc này đang có Lượt giao chờ chỗ chạy. Muốn giao lại thì hủy lệnh chờ ở Trang chủ." when any Lượt giao the Việc's detail lists has a request. It reads the Việc and the list when it opens and again before it sends. When the list cannot be read on a host with the cap, Giao stays off with the error.

"Task":

- **AC146.** A Task with a request reads "Chờ chỗ chạy" in the list and its detail, with since when; its detail has "Hủy lệnh chờ" and no "Chạy" or "Chạy lại". "Hủy lệnh chờ" here asks nothing first, as "Hủy" of a running Task there does not (4E.9, D6), sends one `host_place_cancel`, and says what AC152 says when it is refused. A Task that runs reads "Đang chạy".
- **AC147.** "Task" reads the list of the picked host when it opens, after its own actions and every 10 s while shown, so a dropped wait stops showing within 10 s. It sends no list read to a host that is not connected now, and an answer for a host no longer picked is dropped.

Home:

- **AC148.** Each request of a connected host is a row of "Đang chạy", after the running rows, oldest first, marked "Chờ chỗ chạy", with the Task's title (its id when the Task is not among those read), the host, how long it has waited, "Mở" as for a Task, and the Việc key, folder and fence badge when known. It is not a row anywhere else.
- **AC149.** The row of a lần chạy quy trình or Plan whose next step waits says "bước tiếp chờ chỗ chạy". No row is made for the step.
- **AC150.** On a host with something waiting, one line reads "{host}: đang chạy {going}/{limit} lần chạy không giao diện"; `going` is the host's number, never a count of rows. With no limit set, "/{limit}" is left out: a request can still wait there for a fence (AC118).
- **AC151.** A request row has "Hủy lệnh chờ" and no other stop. It first asks, naming the title and host, with "Lệnh chạy đang chờ sẽ bị bỏ. Task giữ nguyên.", answers "Không" and "Hủy lệnh chờ". Enter, Esc and "Không" send nothing. Confirmed, it sends one `host_place_cancel` with the id and the host, and the button is off until it answers.
- **AC152.** A cancel answered `not_found` shows "Lệnh chờ không còn: đã bắt đầu hoặc đã bị bỏ"; another error shows the host's words. In both the next read decides what shows. A host that is not connected any more gets nothing sent and "<tên>: chưa nối" (AC80). A host whose read failed keeps its rows without the button (AC84); one that is only partly read keeps the buttons.
- **AC153.** A Task with a request is no row of "Vừa xong", also when its last lần chạy failed. A Việc whose newest Lượt giao is that Task is not in "Việc bị kẹt" for a failed Lượt giao; a blocked one stays, without "Lượt giao mới nhất hỏng". Check: `home.check.ts`.

What was dropped:

- **AC154.** A removed request is a row of "Vừa xong" for 24 hours, marked "Không chạy", with the Task's title, the host and the reason of the table below; a word not in the table reads as `refused`. Only the newest removal of each Task counts, so a wait the owner asked again and then cancelled leaves no older row behind. Not listed: `cancelled`, and one whose Task runs or waits again or has changed since (its `updatedAt` is later than `removedAt`; a removal itself leaves the Task as it was). Check: `home.check.ts`.

| Word | Text |
| ---- | ---- |
| `gone` | Task không còn |
| `old` | Đã chờ quá 24 giờ |
| `item` | Việc ở Chờ xếp, đã đóng hoặc không còn repo |
| `assignee` | Việc hoặc người nhận đã đổi |
| `folder` | Thư mục đã đổi hoặc không còn |
| `fence` | Host không có hàng rào |
| `gate` | Cổng duyệt không cho chạy |
| `refused` | Host không cho chạy nữa |
| `stopped` | Đã dừng mọi việc tự động |

- **AC155.** All of a host's `stopped` removals are one row, "{n} lệnh chờ bị bỏ vì đã dừng mọi việc tự động", so a stop does not push the finished work out of the 20 rows. Check: `home.check.ts`.
- **AC156.** In "Dòng thời gian" and in a Việc's list of events, the text of a `place.asked` line reads "Chờ chỗ chạy" and of a `place.removed` line "Không chạy: {reason}" in the words above, or "Đã hủy lệnh chờ" for `cancelled`, each with the Task's id (the event has no title) and no request id. A `place.limit` line reads "Giới hạn lần chạy: {limit}" or "Giới hạn lần chạy: không giới hạn", without the id of the Desktop. The type badge of "Dòng thời gian" stays as for every line there, and its filter "Task và lần chạy" keeps `place.*` lines too.

Versions, hosts, cost, words:

- **AC157.** On a host without the cap, "Task", Home and Giao are as today: no new row, badge or error, and the list is not asked again while the screen is shown.
- **AC158.** Home sends no list read to a host that is not connected. A list read that fails on a host with the cap keeps the rows read before and says "<tên>: đọc thiếu lệnh chờ" with the error.
- **AC159.** While shown, Home adds at most one list read per connected host per 10 s, and none while one is unanswered.
- **AC160.** Every new control is reached and pressed with the keyboard alone.
- **AC161.** With the app in English every new text is English.
- **AC162.** Home's files may also call `host_place_list` and `host_place_cancel`, nothing else new. Check: the scan of `home.check.ts`.
- **AC163.** The step changes no file under `src-tauri/`. Check: `git diff --name-only` of the step's commits.
- **AC164 (manual, QA round).** On the real app on macOS, Windows and Linux with limit 1: a give waits, shows on Home, starts by itself when the first ends; a second waiting one is cancelled from Home. On Windows the message of AC143 shows.
- **AC165.** On a host that has not accepted this Desktop, nothing that worked before stops working: such a Desktop is refused `execution.start` and the Việc's detail today, with and without `canWait` (`host/roles.rs`, `refusal`). Giao stays off and shows the host's words once, not one line for each of the two reads; Home says what AC158 says; "Task" shows its lists and no waits.

### 4E.5 Cost and versions

One more read per host each 10 s on Home and in "Task", only while shown; two reads when Giao opens. An older host: AC139, AC157. A host with only commit 1 of V3-4 is never released, so no criterion covers it. An older Desktop on a host with a limit: 4D.9.

**Release gate (4D.5):** this step is not released until AC135 has passed on Linux. (It was released in 0.0.21; see there.)

May change: `src/`, `package.json` (one check file), `e2e/`, `e2e-real/tasks.spec.ts` (one new test), the flow page and its FRD, `docs/frd/08-host.md`, `docs/design/` (the `NO_UI` row of FR-H20 goes), `docs/ui-sandbox/`. `e2e-real/org.spec.ts` stays as it is. The pins that change on purpose, by file and line: 4E.9.

### 4E.6 Out of scope

Waiting steps in "Quy trình" and "Bảng agent"; a count of waiting steps; reordering or priorities; a limit per repo or account; a new notification when a wait starts or is dropped; a host-side guard against a second give (the dialog's guard only, so another client or a later "Task" re-run can still double it); waits of a host that is not connected.

### 4E.7 Risks

| Risk | Control |
| ---- | ------- |
| The same Việc runs twice | AC145; the host does not check it (4E.6) |
| A wait is dropped and nobody sees it | "Vừa xong" 24 hours (AC154); after that only the event lists, and a Việc can stay in Đang làm with "Chưa chạy" |
| A start goes while the owner is away, unfenced | said when it waits (AC143), badge on the row (AC148) |
| "Lỗi" shows for work that waits | AC153 on Home; the Việc card keeps the host's mark (Q22): for a waiting re-run Home says the Việc is not stuck while its card still reads "Lần chạy lỗi", a known limit |
| A screen shows a wait that is over | 10 s read (AC147, AC159); running wins |
| "Chờ chỗ chạy" shows although a place is free: the request waits for the Linux fence or for a state the host cannot read | known limit: the list does not say why a request is passed over; AC143 warned when it was made, and it is dropped after 24 hours |
| The guard of AC145 misses a waiting re-run of an old Lượt giao | known limit: the Việc's detail lists its newest 50 |
| A limit on a remote host refuses an older Desktop's starts | stated in 4D.9; not warned in the card |

### 4E.8 Questions, decided

**Decided 2026-12-23 by the advisor on the PM's delegation (the PM can overrule until V3-5 is built): Q19 (a), Q20 (a), Q21 (a), Q22 (a), Q23 (a).** The architect changed AC146, AC147, AC152 and AC154 after that and AC165 was added; the advisor accepted these, and 4E.9 D6 (a): "Hủy lệnh chờ" asks first on Home and not in "Task", as today's cancels do. The cost of Q20 (a) with Q23 (a): a dropped wait leaves its Việc in Đang làm with nothing running, and after 24 hours Home no longer says so.

**Q19. Where does Home show what waits?**
- (a) Rows at the end of "Đang chạy", marked "Chờ chỗ chạy". **Recommended:** same row, same stop, no layout change. Cost: the number beside the heading counts them too.
- (b) A fifth section "Chờ chỗ chạy", only while something waits. Clearer; changes AC3 and the layout.

**Q20. Where does a dropped wait show?**
- (a) "Vừa xong", 24 hours. **Recommended:** it is over and needs no decision there and then. Cost: a Việc in Đang làm may sit unnoticed.
- (b) Also in "Việc bị kẹt", while its newest Lượt giao is the dropped one (the host forgets after 24 hours either way). One more rule.
- (c) In "Cần bạn" for 24 hours. Hard to miss; nothing there can be decided, and it cannot be dismissed.

**Q21. Bảng agent, an agent whose step waits?**
- (a) No change: it reads "Không chạy gì" (or what else it runs). **Recommended:** true, and the list names no agent.
- (b) Add "bước chờ chỗ chạy". The Board must read the runs to find the Role, and it derives nothing from Tasks today. Adds about half a ticket.

**Q22. The Việc card while its Lượt giao waits?**
- (a) Unchanged; only Giao is guarded (AC145). **Recommended:** Home shows the wait with the Việc key. Cost: the card says "Chưa chạy", and for a re-run keeps "Hỏng" and "Lần chạy lỗi".
- (b) The card and detail say "Chờ chỗ chạy" and drop the failed mark. The board reads the list with its own period, and hides a mark the host sent; "Cần bạn" counts would still include it.

**Q23. The Việc while its Lượt giao waits?**
- (a) Moves to Đang làm at once, as today. **Recommended:** you gave it; the host starts it with the app closed, and nothing could move it then.
- (b) Stays until it starts. Needs a host step; not possible from the Desktop alone.

### 4E.9 Design of V3-5

Written 2026-12-23 by reading the code at `cae0cbee`. Nothing was run.

**What the code says about the criteria**

| Criterion | Found |
| --------- | ----- |
| AC137 | The field must be a text field. A number field gives "" for text it does not take, and "" would clear the limit. The Settings page is one `<form>`, so the row has no form of its own, its button is `type="button"`, and Enter in the field saves the row and does not submit the page |
| AC139 | When the card's `sandbox_get` failed, its error is on the card already. The row is then not mounted, so the same words do not show twice |
| AC140 | One place: `newTaskArgs(...).run` (`hostTasks.ts:77`). `rerunArgs` and `routeAArgs().run` go through it, and these are the only three callers of `execution_run` in `src/` (`ViecGive.tsx:279`, `useHostTasks.ts:180`, `:189`) |
| AC144 | A failed start in Giao cancels its Task as today, and that cancel also removes a request whose answer was lost |
| AC147 | "Task" repeats no read today. `host_place_list` connects a host that is not connected (`core_for`), so the new timer must not run for one |
| AC151 | `request-…` is already the key of a proposal's row (`home.ts:323`), so a waiting row is `wait-…` |
| AC151, AC158 | The `host_place_*` commands reject with `{ code, message }`. Home turns a rejection into text with `String(e)`, which would read "[object Object]" |
| AC157 | A host without the cap answers `host_too_old` with no frame sent. The three screens ask and take that answer for "none"; `host_status.places` covers this machine only and is not used |
| AC162 | The scan of `home.check.ts` covers three files. `RunLimitRow.tsx` and `ViecGive.tsx` import none of the four org libs, so `workflowUses.check.ts` does not scan them (`:540-548`); run it to see that this stays so |

**Decisions**

**D1. One pure lib, `src/lib/places.ts`, no shared hook.** It holds the types, the tolerant fill, the rule of when a wait is over, and the words. Each screen makes its own call, because each has its own period and its own list of allowed commands.

| Option | Why not |
| ------ | ------- |
| One hook for the three screens | Home reads all hosts inside its shared read, "Task" one host on a timer, Giao twice and never on a timer: three modes in one hook, and a fourth file for Home's scan |
| The types in `tasks.ts`, the words in each screen | The reason words are needed in Home and in the timeline, the fence sentence in "Task" and Giao |

**D2. The list is read before the Tasks, never beside them.** Then a start between the two reads shows as waiting (at most 10 s, or not at all by the rule of `requestOf`). In the other order it would show nowhere, and Giao would be open for a second give.

| Option | Why not |
| ------ | ------- |
| Both at once, as Home's other reads | The Task from before the start and the list from after it: the work is in no section for a round |
| The list twice, before and after | Another read for each round (AC159) |

Cost: one more round trip before Home's other reads of a host. A list that does not answer holds that host's round, as any of the ten reads does today.

**D3. Giao reads the list, then the Việc, and has no "is it over" rule.** For Giao, off is the safe side: a waiting entry whose Task has just started keeps it off, and so does `giveGoing`. The second reading, before anything is sent, happens only on a host that has the list, so a host without the cap sees the calls of today.

**D4. A cancel of a wait goes the way of V3-3's cancels** (`useHome.cancel`, `stopAsk`, `press`): one more kind, `request`. It has no read before it, unlike a Task's cancel: the request id is used once, and the host answers `not_found` for one that has started, so this button cannot end a run that goes.

**D5. The limit row is a new small file** in the card. `SandboxGuard.tsx` already holds the state of eight rows, and `key={hostId}` drops an answer or a half-typed number of the host picked before.

**D6. "Hủy lệnh chờ" asks on Home and does not ask in "Task".**

| Option | |
| ------ | - |
| (a) As each screen does today **(chosen)** | Home asks before each cancel, since its rows of all hosts move under the pointer. In "Task" one Task is open, and "Hủy" of a running Task there asks nothing though it ends work; a cancelled wait ends none and "Chạy" starts it again |
| (b) Ask in both | "Task" would ask for the smaller act and not for the larger one |

**Contract: `src/lib/places.ts`** (pure; imports `asHostError` of `./viec.ts`, types, and nothing else)

```ts
export type PlaceWaiting = { task: string; request?: string; run?: string; plan?: string; askedAt: string };
export type PlaceRemoved = { request: string; task: string; askedAt: string; removedAt: string; reason: string };
export type Places = { limit?: number; going: number; waiting: PlaceWaiting[]; removed: PlaceRemoved[] };
type Fenced = { off: boolean; onlyFenced?: boolean | null; missing?: string | null } | null;

/** The answer of host_place_list. A missing list is []; an entry without `task` is dropped; a `limit` that is no number is none. */
export function fillPlaces(answer: unknown): Places;
/** For .catch: null for host_too_old. Any other refusal is thrown on as the host's words: the text itself, not an Error. */
export function noPlaces(e: unknown): null;
/** The host's words of a refusal. */
export function placeError(e: unknown): string;
/** The answer of execution_run: what waits, or null when a run was made. */
export function waitingOf(answer: unknown): PlaceWaiting | null;
/** "running", or `updatedAt` later than `askedAt`: the wait is over. A Task that was not read still waits. */
export function stillWaits(w: PlaceWaiting, task?: Pick<Task, "observed" | "updatedAt">): boolean;
/** The request of this Task that still waits. A waiting step is never one. */
export function requestOf(places: Places | null, id: string, task?: Pick<Task, "observed" | "updatedAt">): PlaceWaiting | undefined;
/** The table of AC154; an unknown word reads as `refused`. */
export function reasonWord(tr: Tr, word: string): string;
/** The added sentence of AC143, "" when fenced; null is "not read". */
export function fenceNote(tr: Tr, sandbox: Fenced): string;
/** The message of AC141 (with `key`) or AC142 (without), then the sentence of AC143. */
export function waitsMessage(tr: Tr, on: { host: string; key?: string; sandbox: Fenced }): string;
/** The field: "" is null (no limit), 1 to 64 in one or two digits is the number, anything else undefined. */
export function limitFrom(text: string): number | null | undefined;
/** AC156: the text of a `place.*` line of the event log; null for any other type, and for a `place.` type it does not know. */
export function placeLine(tr: Tr, type: string, data: Record<string, unknown>): string | null;
```

- Every caller reads with `invoke("host_place_list", at).then(fillPlaces, noPlaces)`: `Places`, or null for a host without the cap, or a rejection with text.
- Times are compared as text, as `allTasks` does.
- `placeLine` puts the Task's id first, as every line there names its subject: "tk-1 · Chờ chỗ chạy", "tk-1 · Không chạy: Đã chờ quá 24 giờ", "tk-1 · Đã hủy lệnh chờ". A `place.limit` line has no subject.
- `fenceNote`, in this order: null; not `off` and nothing `missing`: ""; `onlyFenced` not true; `off`, or `missing` is `windows` or `os`; the rest.

**Contract: `src/lib/home.ts`**

```ts
// HomePart gains "places"; PART_WORD.places = "lệnh chờ"
// HomeHost gains  places: Places | null      (null in newHost, and on a host without the cap)
// HostStop["kind"] gains "request"           (id: the request's)
// HomeRow.outcome gains "dropped" and "waiting"
/** The Tasks of this host with a request that still waits (AC153). */
export function waitingTasks(h: HomeHost): Set<string>;
// stuckRows' second argument gains  waiting: ReadonlySet<string>
```

| What | Rule |
| ---- | ---- |
| Waiting row | key `wait-{host}-{request}`; title, folder and Việc through the existing `work(task, …)`, the title falls back to the Task's id; `fence: h.fence`; outcome "waiting", no note; `at: askedAt`; `open` as for the Task; `stops("request", request)` |
| Order in "Đang chạy" | tabs, the running rows of all hosts, then the waiting rows of all hosts, oldest first |
| Next step waits | an entry with this row's `run` or `plan` that `stillWaits`: the row's note gains " · bước tiếp chờ chỗ chạy". Running rows only |
| The line of AC150 | in the notes of "Đang chạy", one for each host with an entry that `stillWaits`, a step included |
| Dropped row | key `removed-{host}-{request}`, outcome "dropped", note = `reasonWord`, `at: removedAt`, `open` = the Task, or "Task" of that host with none picked for `gone`. Which ones: the newest removal of each Task, then the exceptions of AC154 |
| Stopped together | one row for each host, key `removed-{host}-stopped`, title "{n} lệnh chờ bị bỏ vì đã dừng mọi việc tự động", `at` = the newest, opens "Task" of that host with none picked |
| `applyRead` | a rejected "places" keeps the old value and joins `missing`; a null answer sets null |
| `STOP_WORD`, `STOP_COST` | `request`: "Hủy lệnh chờ"; "Lệnh chạy đang chờ sẽ bị bỏ. Task giữ nguyên." |

**Contract: `src/lib/useHome.ts`**

- `readHost`: after `host_status` (this machine) the list is read, then the ten reads as today, with `going()` asked between the two. A host that answered null is not asked again until it has been off or `epoch` changes.
- `cancel` answers `"sent" | "ended" | "off" | "gone"`. For a request: `hosts_connected` first for a remote host, then one `host_place_cancel { hostId?, id }`; `not_found` is "gone"; another refusal rejects with `placeError(e)`.

**Contract: `HomeView.tsx`**

- Badge for "dropped": "Không chạy", and for "waiting": "Chờ chỗ chạy", both variant `outline` (the draft showed that a grey note is missed beside the folder and the Việc key; "Task" has the same badge). `Stuck` gets `waiting={waitingTasks(hosts[0])}`.
- `press`: "gone" shows the info toast "Lệnh chờ không còn: đã bắt đầu hoặc đã bị bỏ". The rest of the press, the focus and the button that is off are those of V3-3 with no change.

**Contract: "Task"** (`useHostTasks.ts`, `HostTasksView.tsx`)

- `usePoll(load, setPlaces, [hostId, connected, epoch, turn], 10_000)`. `load` answers null, so sends nothing, when the window is hidden, when `connected` is false, or after this host answered "none". `turn` goes up after `create`, `rerun`, `cancel` and the new cancel: the effect starts again, reads at once and drops the answer that was out. A change of host does the same, and sets the list to null.
- A failed read keeps the list from before and shows nothing: "Chạy" then gets the host's refusal of AC144.
- `create` and `rerun` look at the answer with `waitingOf`. When it waits: null comes back as for a run, `sandbox_get` of that host is read (a failure is null), then `toast.info(waitsMessage(...), { life: 10_000 })`. The host named is the one the start went to, also when it was picked by "Host rảnh nhất".
- New from the hook: `waiting(task: Task): PlaceWaiting | undefined` (`requestOf`) and `cancelWait(id: string)`: `not_found` shows the info toast of Home, another refusal the page's error line in the host's words.
- List row of a waiting Task: badge "Chờ chỗ chạy" (`outline`) in place of its state, second line "từ {time}". Detail: a line `data-testid="task-waiting"` "Chờ chỗ chạy từ {time}"; "Hủy lệnh chờ" stands where "Hủy" or "Chạy" stands. "Đề xuất Plan" is off for a waiting Task: the host refuses it ("Task này đang chờ chỗ chạy"). The header of the detail wraps, so that its buttons stay inside at 700 px.

**Contract: Giao** (`ViecGive.tsx`)

- `readFresh` reads the list, then the Việc's detail. It gives up on both when one fails; a list that failed adds the host's words to the alert `viec-give-unread`, whose "Đọc lại" reads both again. An older reading is dropped as today.
- Waits: one of the Tasks of the detail has an entry with a `request`. Then an alert `data-testid="viec-give-waiting"` with the text of AC145, and Giao is off for both routes. When `viec-give-going` shows, this one does not.
- `give()`, on a host with the list only: `readFresh` once more, before the worktree. It goes on only when both reads answered and the Việc neither waits nor goes; otherwise nothing is sent, and the alert says why.
- On `{ waiting }`: `sandbox_get` is asked, the move and the rest go on as after a run, the dialog closes and the message shows as in "Task", with the Việc's key. When the move fails, no toast: the dialog's error holds "Lượt giao đang chờ chỗ chạy, nhưng chưa chuyển được Việc sang Đang làm: {message}" and, on its own line, the sentence of AC143.
- `host_place_list` and `sandbox_get` stand once each in the file, as literals with no `hostId`.

**Contract: Settings** (`src/components/settings/RunLimitRow.tsx`)

`export function RunLimitRow({ hostId }: { hostId: string })`, in `SandboxCard` as `<RunLimitRow key={hostId} hostId={hostId} />` after "Chỉ chạy khi có hàng rào", once `sandbox_get` has answered and did not fail.

| Test id | What |
| ------- | ---- |
| `run-limit` | the line of AC136, "Đang đọc…" before it, the text of AC139 on a host without the cap |
| `run-limit-input` | text field, `inputMode="numeric"`, labelled by the row's title; off until the list was read, on a host without the cap, and while a save is out |
| `run-limit-save` | "Lưu", `type="button"`; off when the text is not a limit or is the one set |
| `run-limit-error` | `role="alert"`: "Từ 1 đến 64", or the host's words |

The state and the error stand under the description, not beside the field: the control column does not shrink. A save sends `host_place_limit { hostId?, limit }`, with `limit: null` written out for an empty field, then reads the list again. A refused save keeps what was typed.

**Contract: the timeline** (`HostTimelineView.tsx`): `KINDS.tasks` gains `"place."`; `summary(e)` answers `placeLine(tr, e.type, e.data ?? {})` first when it is not null.

**English** (`en.ts`), new keys. The engineer checks each against the file first; "Lưu", "Không", "Đang đọc…", "{name}: chưa nối", "Không dừng được {title}: {why}" and "Máy này" are there.

| Vietnamese | English |
| ---------- | ------- |
| Số lần chạy không giao diện cùng lúc | Headless runs at once |
| Không giới hạn · đang chạy {going} | No limit · {going} running |
| Đang chạy {going}/{limit} | {going}/{limit} running |
| Lần chạy vượt giới hạn sẽ chờ chỗ. Terminal và tab Claude không tính. Hạ giới hạn không dừng lần chạy đang đi. | A run over the limit waits for a place. Terminals and Claude tabs do not count. Lowering the limit stops no run that is going. |
| Từ 1 đến 64 | From 1 to 64 |
| Host này chưa có giới hạn lần chạy. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới. | This host has no limit of runs yet. Stop its terminals and open ikeTerm again to use the new host. |
| Lượt giao {key} đang chờ chỗ chạy trên {host}. Xem ở Trang chủ. | The run of {key} waits for a place on {host}. See Home. |
| Đang chờ chỗ chạy trên {host}. Tự chạy khi có chỗ. | Waiting for a place on {host}. It starts by itself when there is one. |
| Lượt giao đang chờ chỗ chạy, nhưng chưa chuyển được Việc sang Đang làm: {message} | The run waits for a place, but the Task could not be moved to In progress: {message} |
| Host này không có hàng rào: lần chạy có thể bắt đầu khi bạn không ngồi máy. | This host has no fence: the run may start while you are away. |
| Host chỉ chạy khi có hàng rào: tới lượt mà vẫn chưa có thì lệnh chờ bị bỏ. | This host runs only with a fence: without one at its turn, the waiting start is dropped. |
| Host chỉ chạy khi có hàng rào: lệnh chờ ở lại tới khi máy rào được, tối đa 24 giờ. | This host runs only with a fence: the start waits until the machine can fence, 24 hours at most. |
| Chưa đọc được hàng rào của host. | The host's fence could not be read. |
| Việc này đang có Lượt giao chờ chỗ chạy. Muốn giao lại thì hủy lệnh chờ ở Trang chủ. | This Task already has a run waiting for a place. To give it again, cancel the waiting start on Home. |
| Chờ chỗ chạy | Waiting for a place |
| Chờ chỗ chạy từ {time} | Waiting for a place since {time} |
| từ {time} | since {time} |
| Hủy lệnh chờ | Cancel waiting start |
| Lệnh chạy đang chờ sẽ bị bỏ. Task giữ nguyên. | The waiting start is dropped. The task stays as it is. |
| Lệnh chờ không còn: đã bắt đầu hoặc đã bị bỏ | It no longer waits: it has started or was dropped |
| bước tiếp chờ chỗ chạy | next step waits for a place |
| {host}: đang chạy {going}/{limit} lần chạy không giao diện | {host}: {going}/{limit} headless runs going |
| {host}: đang chạy {going} lần chạy không giao diện | {host}: {going} headless runs going |
| lệnh chờ | waiting starts |
| Không chạy | Did not run |
| {n} lệnh chờ bị bỏ vì đã dừng mọi việc tự động | {n} waiting starts dropped by the stop of automatic work |
| Task không còn | The task is gone |
| Đã chờ quá 24 giờ | Waited more than 24 hours |
| Việc ở Chờ xếp, đã đóng hoặc không còn repo | The Task is in the backlog, closed or has no repo |
| Việc hoặc người nhận đã đổi | The Task or its assignee has changed |
| Thư mục đã đổi hoặc không còn | The folder has changed or is gone |
| Host không có hàng rào | The host has no fence |
| Cổng duyệt không cho chạy | A gate does not allow the run |
| Host không cho chạy nữa | The host no longer allows the run |
| Đã dừng mọi việc tự động | All automatic work was stopped |
| Không chạy: {reason} | Did not run: {reason} |
| Đã hủy lệnh chờ | Waiting start cancelled |
| Giới hạn lần chạy: {limit} | Limit of runs: {limit} |
| Giới hạn lần chạy: không giới hạn | Limit of runs: none |

Where `en.ts` already has a word for the name of a column or a status ("Đang làm", "Chờ xếp"), the sentences use that word.

**Contract: the mock (`e2e/mock.ts`)**

```ts
/** V3-4: what each host says of its places, "local" or a host id. No entry: a host without the cap, as every test before V3-5. */
places?: Record<string, { limit?: number; going?: number; waiting?: PlaceWaiting[]; removed?: PlaceRemoved[]; error?: { code: string; message: string } }>;
```

| Command | Answer |
| ------- | ------ |
| `host_place_list` | a copy of `{ limit?, going, waiting, removed }`; `limit` left out when there is none. `error` when set |
| `host_place_limit` | sets or clears; no `limit` key at all throws a plain string; not a whole number from 1 to 64 throws `invalid_args` "giới hạn lần chạy là từ 1 đến 64" |
| `host_place_cancel` | takes the entry out of `waiting` and puts it in front of `removed` as `cancelled`; unknown id: `not_found` "không có lần chạy đang chờ này" |
| All three | `no_host` while `hostDown` (this machine), `host_too_old` with no entry or with `hostOld`. Slow and unanswered calls use `hostFault` |
| `execution_run` | with an entry whose `limit` is set and `going >= limit`: with `canWait` an entry `rq-{n}` asked now, and `{ waiting }`, the Việc's card unchanged; the same Task waiting: plain string "Task này đang chờ chỗ chạy"; without `canWait` plain string "host đang chạy đủ {n} lần chạy". Otherwise as today |
| `task_cancel` | also takes out the Task's request, as `cancelled` |
| `host_status` | `places`: whether `local` has an entry |

`going` is a number the test sets: the mock starts and ends nothing by itself. `sandbox_get` stays one answer for all hosts.

**Races, and what holds each**

| Race | What holds it |
| ---- | ------------- |
| The list is from before the start, the Tasks from after it | `stillWaits` (Home, "Task"). A push in "Task" ends the wait on the page before the next list read |
| The start and the end both fall between two readings | `updatedAt` later than `askedAt`; the Task is then its own row of "Vừa xong" |
| The list is from after the start, the Tasks from before it | cannot happen: D2 |
| Giao open while a wait starts or is dropped | `readFresh` before the send. A give by another client in the moment between that read and `execution_run` is not held (4E.6) |
| Two hosts with the same Task or request id | keys, `requestOf` and the cancel all carry the host; "Task" drops the answer of the host picked before |
| A host that disconnects while its waits show | its rows leave with the next round, as all its rows do; a press before that says "{name}: chưa nối" and sends nothing. The waits stay on the host and run there |
| A cancel that crosses the start | the host decides: `not_found`, the toast, and the next read shows it running |
| Two cancels: `task_cancel` and `host_place_cancel` | the second gets `not_found` or the host's words |

**Tests that pin today's behaviour**

| Where | Change |
| ----- | ------ |
| `src/lib/home.check.ts:57` | `PARTS` gains `places` (null by default) |
| `:348` | `asked` takes `request` |
| `:390-398` | `stuckRows` gets `waiting` |
| `:431`, `:447` | `COMMANDS` gains the two commands, `LIBS` gains `places` |
| `:504` | the loop "each cancel stands once" gains `host_place_cancel`. The five self-tests stay; one is added for `host_place_limit` |
| `src/lib/agentBoard.check.ts:588-620` | `ViecGive`: `host_place_list: 1`, `sandbox_get: 1`; imports `@/lib/places`, `@/lib/toast` |
| `src/lib/hostTasks.check.ts:87-109` | `canWait: true` |
| `src/lib/viecGive.check.ts:293` | `run` carries `canWait: true` |
| `package.json:14` | `places.check.ts` in `check` |
| `e2e/app.spec.ts:1071` | `kinds` of "Task và lần chạy" gains `place.` |
| `e2e/home.spec.ts:916`, `:1157` | the reads that must stop gain `host_place_list` |
| `e2e/home.spec.ts:1750`, `:1753` | the stop buttons gain "Hủy lệnh chờ", the cancels `host_place_cancel` |
| `e2e/board.ts:147`, `:166` | `BOARD_READS` gains `host_place_list` and `FAMILY` must match `host_place_`: today a stray call would pass unseen. `host_place_list` also joins the commands held to no `hostId` |

These hold as they are, because the mock has no `places` unless a test sets it: `execution_run` in `app.spec.ts:1463-1473`, `viec-give.spec.ts:444-451` and `agent-board.spec.ts:985-1003` is matched in part, and their lists of forbidden keys do not name `canWait`; the call orders of `viec-give.spec.ts` count no list read.

`e2e-real/`: nothing changes. The direct calls of `execution_run` (`runtime`, `delegation`, `remote`, `tasks.spec.ts`, `qa/p8.qa.ts`, `qa/p9.qa.ts`) send no `canWait`. No spec presses "Giao" of the dialog, "Task mới", "Chạy" or "Chạy lại"; and with no limit set nothing would wait. `org.spec.ts:372-487` lists the calls of "Bảng agent", which gains none; `:489-510` opens the dialog of Giao, which now reads the list, outside that list.

**The real test** (`e2e-real/tasks.spec.ts`, one test: "with a limit of one run a second start waits, starts by itself when the first ends, and a third one is cancelled from Trang chủ")

1. `host_status.places` is true. `sandbox_set` with `off: true`, `onlyFenced: false` and the domains of `sandbox_get`. Without it a Linux runner that cannot fence keeps the request as "needs a fence", and it would wait for 24 hours (4D.9, known limits). Only the fake runtime runs here.
2. `host_place_limit { limit: 1 }`. Three Tasks whose own prompt is the fake script `[started, hang]`. A start with its own prompt never waits, and the fake runtime reads the Task's prompt when none is sent (`delegation.spec.ts:64-73`).
3. `execution_run { task, runtime: "fake", canWait: true }` for each: the first answers an Execution (with no `mode` it is headless, `host/tasks.rs:724`), the other two `{ waiting }`. After each `{ waiting }`, `task_list` gives that Task an `updatedAt` that is not later than `askedAt`: "running wins" depends on it and was only read, not run.
4. Trang chủ shows two rows "Chờ chỗ chạy". "Hủy lệnh chờ" of the third, then yes: the row leaves, `host_place_list` has it under `removed` as `cancelled`, its Task has no lần chạy.
5. `execution_cancel` of the first: the second runs with no further call, and Trang chủ shows it as a running row.

`reset()` deletes the data folder before each test and `afterEach` ends the host with its runs, so neither the limit nor a hung run reaches another test. The starts go through the page's IPC, because the screens start `claude`: the path through the Giao button on a real host stays with AC164.

**Tasks**

**D0. Draft.** Owner: the EM, as in V3-1, before the build; nobody waits for an approval. Tier: standard. Security flag: no. Files: `docs/ui-sandbox/2026-12-23-run-queue.html` and its line in `docs/ui-sandbox/README.md`. In the design system's tokens it shows: the Settings row with no limit, with 3/4, with "Từ 1 đến 64" and on an old host; "Đang chạy" of Home with a running run whose next step waits, two waiting rows of two hosts and the line of AC150; the question; "Vừa xong" with one dropped row and one "stopped together"; the "Task" list and detail of a waiting Task; the off alert of Giao and the message with each of the longer sentences of AC143; Home at 700 px width.

**F1. The Desktop.** Owner `frontend-engineer`. Tier: critical (starts can now go while the owner is away; one more command that writes to any connected host). Security flag: **yes**. Covers AC136 to AC162.

- Files: `src/lib/places.ts` and `places.check.ts` (new), `src/lib/hostTasks.ts`, `hostTasks.check.ts`, `viecGive.check.ts`, `tasks.ts` (`canWait?: boolean` in `RunOptions`), `home.ts`, `home.check.ts`, `useHome.ts`, `useHostTasks.ts`, `agentBoard.check.ts`, `en.ts`; `src/components/HomeView.tsx`, `HostTasksView.tsx`, `HostTimelineView.tsx`, `SandboxGuard.tsx`, `viec/ViecGive.tsx`, `settings/RunLimitRow.tsx` (new); `package.json`.
- Order: `places.ts` with its check and the timeline first (commit 1), then Home, "Task", Giao, Settings (commit 2).
- `places.check.ts`: AC143, each row of the table; AC154, each word and an unknown one; AC156, each line, and no request id or Desktop id in it; `limitFrom` with "", " 8 ", "0", "65", "1.5", "-1", "abc", "100"; `stillWaits` with a Task not read, running, changed later and changed at the same moment; `noPlaces` throws text; a sentence with no line in `en.ts` fails.
- `home.check.ts`: AC148 to AC150, AC153 to AC155, AC162; the same Task id on two hosts; a host that failed (no button).
- Checks: `npx tsc --noEmit`; the checks of `places`, `home`, `tasks`, `hostTasks`, `viecGive`, `agentBoard`, `workflowUses`; prettier through `rtk proxy`; `npm run lint`.

**Q1. Mock, tests, frames, the real test.** Owner `qa-engineer`, at the same time as F1, from the contracts above. Tier: standard. Security flag: no, mock data only.

- Files: `e2e/mock.ts`, `board.ts`, `places.spec.ts` (new: Settings, "Task", Giao, timeline), `home.spec.ts`, `app.spec.ts` (one line), `capture-design-home.spec.ts`, `capture-design-host.spec.ts`, `capture-design-agents-host.spec.ts`, `capture-design-automatic-stop.spec.ts`; `e2e-real/tasks.spec.ts`.
- The mock and `board.ts` come first: green on today's app (commit 1).
- `places.spec.ts`: AC136 to AC142, AC144 to AC147, AC156, AC157 ("Task", Giao), AC160, AC161. `home.spec.ts`: AC148 to AC152, AC157 to AC161, and one test that a dropped row shows with its badge and reason (the rules of AC154 are `home.check.ts`'s).
- Beyond the obvious: AC137, "abc" typed over a limit sends nothing; AC139, a host changed while a save is out; AC141, no `task_cancel` and one `host_item_move`; AC145, the wait made after the dialog opened, a wait on a Lượt giao that is not the newest, both routes, and the list refused; AC147, the picked host disconnected: 30 s with no list read and no `host_connect`; AC146, a push that says the Task runs takes the badge away with no new list; AC151 with the same request id on two hosts and with `h1` gone while the question is open; AC158, "[object Object]" nowhere; AC159 with a list that never answers.
- Frames: `agentSettings` of `capture-design-host.spec.ts` and the frame `host.sandbox.residual` get `places: { local: { going: 0 } }`; otherwise every frame of that card would show the line of an old host.
- AC163: `git diff --name-only` of the commits. The real test needs a debug build and a `HOME` of its own; back up `~/.iketerm-dev` first (skill `real-app-check`).
- Checks: `npx playwright test e2e/places.spec.ts --workers=1`, the same for `e2e/home.spec.ts`, `e2e/viec-give.spec.ts` and `e2e/agent-board.spec.ts`; in `e2e/app.spec.ts` the two tests at `:1036` and `:1349` by name.

**S1. Security review.** Owner `security-reviewer`, commit 2, before the push. Tier: critical. Commit 1 has no flag: mock data, and a pure lib that sends nothing. To look at:

| Part | What must hold |
| ---- | -------------- |
| The limit on a remote host | it goes to the host the row was drawn for, never to one picked since; `null` goes only for an empty field, never for text that is not a number; Settings connects a host only when the owner picks it, as today; the host takes it from an accepted Desktop only, and its refusal shows |
| "Hủy lệnh chờ" | sends the request id and the host id of the row pressed, never a Task id; cannot end a run that goes; connects no host (`hosts_connected` first); Enter and Esc never confirm; the title in the question is one line (`oneLine`) |
| Home's files | reach `host_place_list` and `host_place_cancel` and nothing else new |
| The timer of "Task" | never reads, so never connects, a host that is not connected |
| `canWait` | goes only with a start the owner pressed; the message names the host and says when it has no fence |
| Text of the host | reasons and events are looked up in the table; a word not in it is never shown as it came |
| Giao | no second give when a read fails |

**C1. Code review.** Owner `code-reviewer`, both commits. Tier: critical. Security flag: no, read-only.

**E1. Flows, FRD, frames.** Owner: the EM, in commit 2 or right after it, before the push. Tier: mechanical. Security flag: no.

- `docs/agents-view.html`: H3 (rows that wait, the next step, the dropped rows), H7 (three cancels become four; the list among the reads), H8 (the fifth button and its sentence), T19 (`canWait`, the message, the off text), L1 (the `place.*` lines and the filter). New: H9 "Lệnh chờ chỗ chạy trên Trang chủ", and the next free L flow "Task chờ chỗ chạy".
- `docs/frd/08-host.md`, FR-H20: the sentence "Chưa có màn hình…" goes; the Settings row, Home, "Task" and Giao are named with their tests.
- `docs/design/manifest.js`: the `NO_UI` row of FR-H20 (`:411`) goes, and a frame `host.limit` (the row with a limit) stands for it; new frames `agents.home.waiting` (H9) and `agents.host.waiting` (the new L flow). The reason of H7 (`:386`) still holds. Captured again: every frame taken through `agentSettings` (the sandbox and the Desktop ones, not `host.sandbox.run-warning`), `host.sandbox.residual`, and `agents.viec.give` only if its picture changes. `agents.home` and `agents.home.stop` have no waiting row and stay. Then the generators and both `--check` runs (skill `docs-sync`).
- `HANDOFF.md` last.

**Order.** D0, then F1 and Q1 together. While F1 edits `src/`, Q1 runs no Playwright (Vite reloads the page under the test): it writes, and runs when F1 says its part is still. S1 and C1 when both are done. E1 last.

**Commits.** Two, one release:

1. The mock, `board.ts`, `places.ts` with its check, and the timeline words with their test. No new command is sent; green on today's app.
2. The screens, `canWait`, their tests, the real test, the docs.

`canWait` and the limit row are in one commit on purpose: a limit without `canWait` refuses the owner's own starts, and `canWait` without the row has nothing to wait for. **No release before AC135 has passed on Linux** (4D.5).

**Each criterion, its task and its check**

| Criteria | Task | Check |
| -------- | ---- | ----- |
| AC136 to AC142, AC144 to AC147, AC160 | F1 | `places.spec.ts` (AC140 also `hostTasks.check.ts`) |
| AC143, AC156 | F1 | `places.check.ts`; one line of each on the page in `places.spec.ts` |
| AC148 to AC152 | F1 | `home.spec.ts`, and `home.check.ts` for what a row holds |
| AC153 to AC155, AC162 | F1 | `home.check.ts` |
| AC157 | F1 | `places.spec.ts`, `home.spec.ts` |
| AC158, AC159 | F1 | `home.spec.ts` |
| AC161 | F1 | `places.check.ts` (every sentence has its line), `places.spec.ts`, `home.spec.ts` |
| AC163 | Q1 | `git diff --name-only` |
| AC165 | F1 | `places.spec.ts`: both reads refused with the same words |
| AC164 | QA round (V3-8) | by hand; part of it is the real test above |

**Known limits**, beside those of 4E.7

- A host that has not accepted this Desktop refuses the list. Home then says "đọc thiếu lệnh chờ" beside "mục chờ duyệt", which it refuses today too, and Giao stays off with the host's words. Such a Desktop cannot start or give anything there today either (`host/roles.rs:48-53`, `:145`). The Dev app is in this state until it is accepted.
- What a screen says of a wait is up to 10 s old, and older while its window is hidden.
- A list that cannot be read in "Task" says nothing there; Home names it.
- `going` in Settings is the number at the last read; it does not count along.
- Work of a remote host that waits and then runs while that host is disconnected shows nowhere until it is connected again.

**As built (IKE-381, 2026-12-24), where it differs from 4E.9:**
- "Task" reads its Tasks only after the first list read has settled, answered or failed, says "Đang đọc…" until then, and reads them once more when a push came before they were there. Its error is cleared on a change of host, connection or `epoch`, no longer by each read.
- "Task" shows one column, the list above the detail, when its pane is under 576 px: beside the list the detail had about 34 px.
- "Nối vào Việc…" in "Task" is off while the Task waits: linking makes the host drop the start as `assignee`. The link dialog of a Việc still offers such a Task: IKE-385.
- "Hủy lệnh chờ" in "Task" is off until its cancel has answered.
- With the host of this machine down, Giao is off with the host's words, as its list cannot be read (AC145). Before, it could be pressed and was refused.
- `placeGone` (the refusal `not_found`) and the type `Fenced` are in `places.ts`.
- Pinned tests the table missed: every test that presses "Lưu" on the page of Settings with the host's card, as the limit row has a "Lưu" of its own (`app.spec.ts`, `agent-definitions.spec.ts`, two capture specs); `home.spec.ts` "silent host" (the list is asked before the Tasks); `viec-give.spec.ts` with the host down.

## 4F. Step V3-6 in full: the transcript store on the host

Status: written 2026-12-24 (IKE-386, a child of IKE-370); questions answered (4F.8), designed (4F.9). R1 to R5a are built and pushed (R4: `340bb9c5`, R5a: `1ef41c32`, 2026-12-24), and so is R5b (`6a610cba`, 2026-12-24, Windows and Linux green): a host of that build or a later one keeps records. The criteria are written for the answers given; AC169, AC172, AC173, AC175, AC187 and AC194 were made exact by the design and its security review.

### 4F.1 Goal and stories

What a headless lần chạy said and did is kept on its host, one file each, with secrets filtered out before the file is written. The PM decided it (O1 c, 2026-12-11): "one file per lần chạy in the host's data folder, secret-filtered before storage, size cap, retention period" (`docs/v3-architecture-proposal.md:100`). This step stores and answers it; the screen is V3-7.

- As the owner, I can have what a headless lần chạy said and did kept on its host, so that I can see afterwards why it did what it did.
- As the owner, I can rely on known secrets being removed before anything is written, so that the record does not spread them.
- As the owner, I can tell why a lần chạy has no record or only a part of one, so that I do not take a gap for the whole story.
- As the owner, I can keep no records on a host, so that nothing of my repos is stored there by ikeTerm.

### 4F.2 Today

What a run says:

- A headless lần chạy is one `claude -p --output-format stream-json --verbose` (`src-tauri/src/host/runtime/claude.rs:278`). The adapter reads whole lines and asks for no partial messages; a line over 8 MiB is dropped whole (`:23`, `:709-735`).
- It uses only `system` (start, a denied tool), `rate_limit_event` and `result` (`:443-468`). The conversation passes `run_process` and is thrown away (`:774-783`). `tool_use` and `tool_result` blocks are read only by a test probe (`runtime/claude/sandbox.rs:2637`, `:2659`).
- Other lines carry the owner's hook output and the folder (`runtime/claude/fixtures/haiku-pong-2.1.332.ndjson`, lines 2 and 3). Of stderr the last 4 KiB are held in memory and never shown (`claude.rs:737-759`).
- `RunEvent` carries no conversation and `AdapterCaps` has no transcript flag (`runtime/mod.rs:174-229`). Only the final text is kept, at most 16 KiB, unfiltered (`:23`, `:305`).
- The fake runtime says no conversation (`runtime/fake.rs:6-16`). The stand-in `claude` of the adapter tests runs on Unix only (`runtime/claude/tests.rs:756-797`).
- Headless lần chạy come from a Task run or Giao (`host/tasks.rs:460`), a stored start (`host/tasks/places.rs:443`), Plan steps (`tasks/orchestrator.rs:432`), workflow steps and fixes (`tasks/engine.rs:1382`), approved sub-tasks (`tasks/subtask.rs:128`) and Plan proposals (`tasks.rs:935-958`). The bot's own `claude -p` calls are not lần chạy (`tasks/phone.rs:338`).
- Claude Code keeps its own record of every session in the account's `projects` folder, which ikeTerm reads for other views (`src-tauri/src/accounts.rs:76`). The adapter passes `--session-id` and never `--no-session-persistence` (the Desktop's bot does, `src-tauri/src/claude.rs:190`). That record is unfiltered.

Secrets and filters:

- The host can read a saved token only by its name; there is no list (`src-tauri/src/keychain.rs:218-261`): `linear:api`, `jira:<site>`, `sentry:<site>` (`src-tauri/src/fetch.rs:38-41`), the bot token (`tasks/phone.rs:21`), webhook secrets (`tasks/webhook.rs:42`), the audit key; and the host token. Hook credentials of interactive runs are in memory (`runtime/claude/interactive.rs:21`, `:91`, `:323`). Only the file route keeps a map (`keychain/store.rs:362`); the key store itself is asked by name. On Windows a key store that cannot be read answers like a token that is not saved (`keychain.rs:222-226`), and so does a `secrets.json` that cannot be read on Linux (`keychain/store.rs`, `file_entry`). A saved tracker token is a whole header value, not the bare token: `Bearer <token>`, or `Basic <base64 of email:token>` for a Jira cloud site (`src/components/settings/Integrations.tsx:207`, `:477`).
- **API tokens and phone device tokens are kept only as hashes** (`tasks/api.rs:422-423`, `tasks/phone_web.rs:808`). The host never reads Claude's login (`claude.rs:5-6`).
- What filters exist: userinfo and four query tokens in URLs (`src-tauri/src/git/hardened.rs:82-117`), a refusal to save a text that looks secret (`tasks/agent_defs.rs:378`), a monitor's error with its token replaced before the cut (`tasks/monitors.rs:194-199`). `host/botread.rs:9` is a list of file names. There is no general filter.

Files:

- The host sets no mode on the data folder, the event log's folder or its files (`host/lifecycle.rs:165`, `host/eventlog.rs:140`, `:169`); `host.db` is owner-only (`host/store.rs:1019`).
- The event log drops whole days after 30 days or over 200 MiB; a line that cannot be written is counted and the host goes on (`eventlog.rs:25-28`, `:364-412`).
- A fenced run is denied the files of `HOST_FILES` and what lies at the root of the data folder; too many entries there refuse the run (`sandbox.rs:32-35`, `:1455-1459`).
- Only the removal of a lần chạy quy trình removes lần chạy (`host/store.rs:706-741`; 200 are kept, `engine.rs:824-832`). Every other Task and lần chạy stays for ever.
- After a host restart a lần chạy that was going is lost (`tasks.rs:1128-1131`).

Measured on 2026-12-24 with one real run (`--model claude-haiku-5-5`, a scratch folder, 5 tool calls and one sub-agent; the output was not kept in the repo): the stream was 83 KB, of which the conversation is about 20 KB (tool inputs at most 494 bytes, tool results at most 7.6 KB, text 0.7 KB). At that rate a run of 200 tool calls stays under 1 MiB after the cuts of Q26. Thinking blocks come with an **empty text** and a signature only. A sub-agent's messages do come, marked by `parent_tool_use_id`: the prompt it got, its tool calls and results. Other models and long runs are not measured (AC202).

### 4F.3 Defaults the analyst took (not asked)

- Every headless lần chạy, proposals included. No record for an interactive or terminal run, or for the bot's own calls.
- Kept, in order, with a time: the agent's text, each tool call with its input, its result (Q26), a denied tool, how the run ended. A sub-agent's messages are kept the same way, marked as a sub-agent's.
- Not kept: the prompt (it is on the Task), hook lines, the start line, stderr, pictures (a mark instead), a line that does not read or is of a type the host does not know.
- A removed secret reads `***`. The filter works on the decoded text of each message, before anything is cut.
- The read and the switch are part of this step, as V3-7 changes no host code. Only a proven Desktop has them; V3-7 shows the records and the switch's control.
- A record stays on the host that ran it, is not encrypted (as `host.db` is not), and a resumed run has its own.
- **One deviation from the filter list the PM decided** (`docs/v3-architecture-proposal.md:194`), forced by what the host keeps and accepted by `security-reviewer` on 2026-12-24: API and phone device tokens are matched by their shapes `ikt_` and `iktp_`, not by value. A Jira or Sentry token of a site that no monitor names is matched by value (4F.9, D4).

### 4F.4 Acceptance criteria

The check is a Rust test unless a line says another. "Record" is what the host keeps for one lần chạy.

What is kept:

- **AC166.** After a Task run, a Plan step, a workflow step, a sub-task and a Plan proposal, the read answers the agent's text, tool calls and results in the order said, each marked as which of the three it is (bot and phone get text only, V7). Check: the fake runtime, which learns to say them.
- **AC167.** An interactive or terminal run leaves no file.
- **AC168.** A stand-in `claude` writes text, a tool call, its result, a hook line, the start line, a line that is not JSON, a line of an unknown type and stderr. The record holds the first three and no word of the others. Unix.
- **AC169.** A tool input or result over 4 KiB keeps its first 2 KiB and last 2 KiB with a mark between. The agent's own text is kept whole up to 64 KiB, and over that its first and last 32 KiB.
- **AC170.** No word of a thinking block is in the record.
- **AC171.** A line over 8 MiB, and a message with over 1 MiB of decoded text, leave a mark in the record and nothing of their text, and the run goes on as today. (1 MiB: the answer to K7, 2026-12-24. A tool result that large loses the 4 KiB AC169 would keep; its call stays.)

The filter:

- **AC172.** A canary of each row below, said by a run as text, as a tool input and as a result, in each of these forms, is absent byte for byte from the record, and the words around it stay: plain; base64, also with a line break inside; hex in either case, which is how the macOS key store keeps a token (`keychain/security.rs:96`); JSON-escaped; with a colour sequence, a zero-width character or a NUL after each letter. Checks: the fake runtime on the three systems, the stand-in on Unix.

| Canary | Matched by |
| ------ | ---------- |
| The host token, a tracker token a monitor names, the bot token, a webhook secret, the audit key, the hook credential of a running interactive run | exact value |
| `ghp_`, `github_pat_`, `sk-ant-`, `AKIA`, `xox`, `ikt_`, `iktp_` tokens; added by the design (4F.9, D3): `gho_`, `ghu_`, `ghs_`, `ghr_`, `ASIA`, `glpat-`, `lin_api_`, `ATATT`, `sntrys_`, `sntryu_` | shape |
| A JWT, a PEM private key, `user:pass@` in a URL, a `Bearer` header | shape |
| `NAME=value`, `name: value` and `"name": "value"` where the name says secret, token, password, passwd, pwd, credential or auth, or ends in key (`API_KEY`, `apiKey`, `private_key`); only the value goes | name |

- **AC173.** A private key block with no end line removes everything after its first line in that message. An end line with no first line removes everything before it in that message.
- **AC174.** A canary that lies across a cut of AC169 or AC183 leaves neither part in the record.
- **AC175.** When the key store cannot be read, the lần chạy keeps no record and the read says `secrets_unread`. On the three systems a store that cannot be read is told apart from a token that is not saved (4F.9, D4), which it is not today (4F.2).
- **AC176.** With a key store that never answers, the lần chạy starts and ends as with one that does, and has no record (`secrets_unread`). macOS and Linux. The key store is not read at the start of every lần chạy: the design says when the values are read and how a changed token is seen.
- **AC177.** After a run that said a canary, no file the step writes holds it, a temporary one included.

The run is not harmed:

- **AC178.** With the records' folder made unwritable, a lần chạy ends with the same outcome, result, cost and turns as with it writable; its read says `write_failed`.
- **AC179.** When a write fails partway, the read answers what was written, marked `incomplete`, every entry whole.
- **AC180.** With a write held back by a test, the lần chạy still reaches its outcome and the next one starts; if the record lacks entries, it says so with a mark.
- **AC181.** While a lần chạy goes, the read answers what was said so far, marked `going`.
- **AC182.** After the host was killed during a lần chạy and started again, the read answers what was written, marked `incomplete`, every entry whole.

Size and age:

- **AC183.** A record is at most 1 MiB on disk. Over that it keeps its start and its end, with a mark that says how many entries were left out; how the run ended is always there.
- **AC184.** A record of an ended lần chạy is removed after 30 days; the read says `removed`.
- **AC185.** Over 200 MiB together, the records of the oldest ended lần chạy are removed until under; a going one stays.
- **AC186.** Removing a lần chạy quy trình, by hand or past 200, removes the files of its records.
- **AC187.** A record file that belongs to no lần chạy is removed when the host starts. An entry of the folder that does not have the name of a record file is left alone, and a removal never follows a link.

Reading, versions, the switch:

- **AC188.** The read is answered to a proven Desktop only; a read-only, hook or stop connection gets `forbidden`. Nothing else (the local API, the phone page, the bot, extensions, a model) opens a record. Checks: the role table test and a scan.
- **AC189.** `task.list`, `task.watch`, their pushes and the event log hold no word of a record.
- **AC190.** The read answers in pages with a mark for the next, each within the protocol's frame limit, so that a record at the cap is read whole.
- **AC191.** A lần chạy with no record answers why: `not_headless`, `older` (made before this step), `off`, `runtime` (it gives none), `secrets_unread`, `write_failed`, `removed`. An unknown id answers `not_found`.
- **AC192.** The read and the switch take a host id and reach a connected remote host, as `execution_run` does.
- **AC193.** A new cap. A new Desktop with an older host gets `host_too_old`, sends no frame and keeps the link; an older Desktop with a new host works as before.
- **AC194.** The store step adds only new tables, keeps every row and does not raise the floor: a host of the step before (39 steps) opens the store and writes no record (`docs/v3-architecture-proposal.md:482`). A host older than that still refuses it, for the floors of steps 38 and 39.
- **AC195.** One setting per host keeps records or not. It is on by default, changed by a proven Desktop only, and each change is recorded with who made it, as a change of the sandbox is.
- **AC196.** Turning it off removes every record kept.
- **AC197.** A lần chạy that starts while it is off has no record (`off`); one going when it is turned off stops being recorded and its record is removed.

The files:

- **AC198.** The records' folder is in `HOST_FILES`: a run's settings deny it to Bash when fenced, and to Read and Edit on every system.
- **AC199.** With 1000 records kept, a fenced run still starts: they add one entry to the data folder's root.
- **AC200.** On macOS and Linux the folder is `0700` and each file `0600`. On Windows the files keep the access list of the user's profile.
- **AC201 (manual, QA round).** On the real app, a run asked to print a record file of another lần chạy cannot on macOS and on Linux with the sandbox, and can on Windows. Both are written in the ticket.
- **AC202 (manual, QA round).** The record sizes of three real lần chạy that read and edit files (`--model claude-haiku-5-5`), and whether thinking or a sub-agent's messages arrived, are written in the ticket.

### 4F.5 What the owner must know

- **A run that is not fenced can read, change and delete the records of every repo on its host**: always on Windows, on any system with the sandbox off, and on Linux that lacks a piece of it. Such a run can already read the host token, `host.db` (prompts and results) and Claude Code's own session records.
- Hooks and MCP servers run outside the fence, also where it holds (`sandbox.rs:14`).
- Claude Code keeps its own unfiltered record of each session. Turning ikeTerm's records off, or their removal by age, does not touch it.
- The filter removes secrets it knows or recognises. It does not remove source code, or a secret written another way or in pieces.
- The final text of a lần chạy stays as today, unfiltered, in `host.db`.
- Turning the records off, or their removal by age, unlinks the files. It does not wipe the disk, and a backup or a snapshot keeps its copy. The same secret may stay in the final text and in Claude Code's own record. **A leaked secret is made harmless only by replacing it where it was issued.**
- An older host (39 steps) that opens the store after an update was taken back removes no record by age or size.
- A record is no proof of what a run did: a run that is not fenced can change or forge one.
- A tool's result is kept as it came, so words that a hook or Claude Code itself puts inside a result are kept too, after the filter (security review of R2, 2026-12-24).

### 4F.6 Cost, versions, out of scope

Size M, risk high; `security-reviewer` on the design and on the code. Changes `src-tauri/` only: the adapters, the host (a store step, the files, `HOST_FILES`, the role table, the cap, the pinned lists), and the Desktop's forwards.

Out of scope: the screen (V3-7); bot and phone reading (V7); search, export or download; records of terminals, interactive runs or runs made before this step; removing one record alone; changing Claude Code's own record or the final text; encryption; giving a record to a model.

### 4F.7 Risks

| Risk | Control |
| ---- | ------- |
| A secret the filter does not know is stored | cut results (AC169), size and age (AC183 to AC185), the switch removes all (AC196), 4F.5 |
| The record slows or fails a run | AC176, AC178, AC180 |
| Another repo's record is read by a run | AC198 where fenced; 4F.5 where not |
| The records make fenced runs refuse to start | one folder (AC199) |
| The disk fills | 200 MiB (AC185) |
| The caps are guesses | AC202, then Q24 and Q25 again if wrong |

### 4F.8 Questions, answered

**Answers (advisor, on the PM's delegation, 2026-12-24; the PM can overrule any until V3-6 is built): (a) for Q24 to Q30 and Q32.** The name row of AC172 is wider than the decided list, which says secret, token or password only: with Q26 (a) the start of a `.env` is stored, and `API_KEY=` is its common case.

**Q24. How large may the record of one lần chạy be, and what goes when it is full?**
- (a) 1 MiB; the start and the end stay, the middle goes. **Recommended:** the task's first steps and why it ended are what you look for. Cost: a long run has a hole in the middle.
- (b) 8 MiB, the same way. Few holes; far fewer runs fit under the total.
- (c) 1 MiB, the beginning only. A long run does not show how it ended.

No size is measured (4F.2); these are limits, not estimates.

**Q25. How long are records kept?**
- (a) 30 days and 200 MiB per host, as the event log. **Recommended.**
- (b) 7 days and 100 MiB. Less left to leak; last week's problem may be gone.
- (c) 180 days and 2 GiB.

**Q26. What is kept of what the tools got and gave (file contents, command output)?**
- (a) The first and last 2 KiB of each. **Recommended:** you see the command and its error. Cost: up to 4 KiB of any file read is stored.
- (b) Only the tool and its path or command. Least project content; you cannot see why a command failed.
- (c) All, up to the size of Q24. The record fills fast and holds much of the repo.

**Q27. Is the agent's thinking kept, if the stream carries it?**
- (a) No. **Recommended:** you see what it said and did. Cost: not why it chose so.
- (b) Yes, filtered and cut as in Q26. Longer records that may repeat file contents.

**Q28. A host that cannot fence (Windows always, among others)?**
- (a) Records are kept there too, and V3-7 says the host does not fence. **Recommended:** a run there already reads the unfiltered copies (4F.5).
- (b) No records on such a host: on Windows you never have one.
- (c) Only the agent's text and tool names there.

**Q29. A switch to keep none?**
- (a) One per host, on by default; turning it off also removes every record, after a question. **Recommended:** it removes every record of a host at once. It does not get rid of a leaked secret by itself: the final text, Claude Code's own record and backups may still hold it (4F.5). Cost: one yes loses them all.
- (b) On by default; turning it off keeps the old ones until age or size removes them.
- (c) Off until you turn it on. Nothing is stored unasked; the run you want to look into has no record.

**Q30. The host cannot read its key store, so it cannot match its own tokens?**
- (a) No record for that lần chạy, and it says why. **Recommended:** nothing unchecked is stored. Cost: a locked keychain means no records until it opens.
- (b) Keep it, filtered by shape only, marked so.

**Q32. May V3-6 be released before the screen of V3-7?** (No Q31: this file cites V1-8's Q31.)
- (a) Only together with V3-7. **Recommended:** nothing is stored that you cannot see or switch off in the app.
- (b) Alone. Records gather for a release, with no screen for them.

### 4F.9 Design

Written 2026-12-24 by reading the code at `464b1158`; no code was run for it, except K2 below (by the EM). Paths are under `src-tauri/src/` unless they start with `docs/` or `src/`. `security-reviewer` passed it on 2026-12-24 on conditions, which are worked in (S0).

**What the code says about the criteria**

| Criterion | What is there |
| --------- | ------------- |
| AC166, AC168 | `Parser::line` parses each line once into a `Value` and drops `assistant` and `user` (`host/runtime/claude.rs:443-468`). The shapes of `tool_use` and `tool_result` are used by a probe (`sandbox.rs:2632-2679`); those of a thinking block, a picture and `parent_tool_use_id` are in no fixture |
| AC171 | the reader thread drops a line over 8 MiB with no word to anyone (`claude.rs:711-735`) |
| AC176 | `keychain::get` waits at most 5 s for a call and keeps a "cannot be read" mark until "Thử lại" (`docs/h4-key-store-spec.md:228`, `:266`) |
| AC175 | `wincred::read` answers `None` for every failure of `CredReadW`. `GetLastError` tells `ERROR_NOT_FOUND` (1168) from the rest, and the crate feature for it is on |
| AC186 | `wfrun_delete_by` and `prune_runs` (`host/tasks/engine.rs:805`, `:827`) are the only two that delete lần chạy; a scan holds that (`host/store.rs:2789`) |
| AC190 | `MAX_FRAME` is 1 MiB; a larger answer becomes an `internal` error (`host_proto/frame.rs`) |
| AC194 | `floor_allows` (`store.rs:965`) opens a store with unknown steps when each has a row and the highest floor among them is at most what the host knows. Step 40 with the row `(40, 39)` passes for a host of 39 steps. The claim holds |
| AC198 | the settings deny Read and Edit for each `HOST_FILES` name and `<name>/**` (`sandbox.rs:1440-1468`), and for each entry that is there |

**D1. The adapter says the conversation as one more event, which carries text that never prints.** `RunEvent::Said(Said)`. `Parser::line` makes it from the `Value` it already has: `text`, `tool_use` and `tool_result` blocks; user text is a prompt and is skipped; a picture is a mark; **any other block type is dropped without a mark**, thinking among them. A line over the limit is said as a mark by the reader. `Said` writes its own `Debug`, which prints kinds and lengths only, because events are printed by tests and could be logged one day.

- `Bridge::event` (`tasks.rs:141`) gives `Said` straight to the recorder and returns: no database read, no event, no log. `run_event` would read the database for every message. `ToolDenied` goes both ways.
- The end is not taken from the adapter's `Finished`: a proposal's outcome is settled after it (`settle_proposal`). After `run_event` returned, `transcript_end(id)` reads the outcome from the Execution and says it to the recorder. Two more paths end a run and do the same: the adapter did not start (`tasks.rs:924`), and the host could not announce the run it had made (`:851`), which never comes to `run_ended`. Where the outcome cannot be read the recorder closes with no end, and the record is `incomplete`.
- Dropped: a second method on `RunSink` with an empty default. `Guard` and any later wrapper would swallow the conversation and no test would say so; with the enum the compiler asks. Dropped: writing in the adapter (`docs/v3-architecture-proposal.md:387` forbids it, and each adapter would need its own filter).

**D2. One writer thread for each headless run, an unbounded channel and two byte budgets.** (Made exact on 2026-12-24 after R1 to R3.) A recorder is made and registered for a headless run of a runtime with a transcript right after `execution_create_as`, before the run is announced (a runtime with none gets no recorder); `Bridge` holds it, so a message costs no look-up. `said` never locks a file, reads a key or the store, or waits. On the adapter's thread, in this order:

1. The recorder is stopped (switch, `unread`, `failed`): the message is dropped and not counted.
2. `Said::size()` is over **1 MiB** (AC171, `size()` as it is): the message becomes a mark, `why: "long"`, with none of its strings, its ids too. The rest of these steps is for the mark.
3. Its cost is `size()`, plus 256 for the message and 32 for each value of its input. `size()` says 0 for a mark, and one byte for a value that takes 32. (By arithmetic the memory is at most about three times this count, for an input of very short keys.) A cost over a whole run's budget, a million empty values, is `long` too: `busy` would be false for what could never be let in.
4. Over **16 MiB** for the run or **64 MiB** in the host it is dropped and counted. The next message let in carries the number, and the writer writes a mark (`why: "busy"`, `count`) before it. The end is always let in. So one loud run cannot take the room of the others until four are loud at once. (A refused message counts in both budgets for a moment, until it is taken off again, so at the edge of the 64 MiB another run's message may read `busy`.)
5. It is sent with its time, `at`: the time it was said, not the time it was written.

The cost is given back when the writer is done with the message, not when it takes it, so the budgets also bound what is being filtered.

**What the writer does with a message**, in this order:

1. At its first message it reads its row. Not `kept`: it is stopped, and the key store is never asked. With the switch off no key is read. **A row that cannot be read counts as not `kept`**, here and in step 5; the writer then tries to turn it from `kept` to `failed`.
2. A message with any string from the runtime (`text`, `input`, `tool`, `call`, `sub`; a denied tool; a picture with an id) asks `known::Run::filter(&registry.secrets())` **once**, and that filter cleans every string of it. A mark with no string and the end ask for none: the host writes their words. So a run that said nothing has a record with its end alone, also where the key store cannot be read.
3. `None`: the row turns `kept` to `unread`, the recorder is stopped, and the files go.
4. Filter, then cut, then append. `Filter::text(text, 64 KiB)` for the agent's words, `text(…, 4 KiB)` for a result, `input(…, 4 KiB)` for a call; all give `text`, `left`, `tail` of the entry. An id or a tool's name is cleaned **whole** (`text(id, usize::MAX)`) and `Writer` cuts it to 128 bytes. With a `max` of 128 its middle would go, and `text` alone would be its first half.
5. Only now it takes the recorder's lock, looks at the stop mark, before the first file reads its row again, and appends. **After each `append`, the end's too and a failed one, it looks at the mark again, still under the lock: if set, it drops the `Writer` and removes the files** (`transcript::remove`). So a write that hung over an "off" leaves nothing when it wakes. The wait for the key store is never under this lock.
6. `append` fails: the row turns `kept` to `failed` and the recorder is stopped. The files stay.

**The stop mark has two forms** (2026-12-24): *files to go* (the switch, `unread`, a row that was found not `kept`) and *files stay* (`failed`). Both drop what comes. Only the first makes the writer of step 5 and a pass of the sweep remove, and the second can turn into the first, never back: "off" after a failed write takes that record too. With one mark for both, a pass would remove what AC179 keeps. **The mark only rises, in one atomic step** (`fetch_max`: none, files stay, files to go). "Off" sets it on every registered recorder, also one that has already failed. A writer that sets *files stay* does so under its lock and reads the mark again under the same lock: is it *files to go*, it removes the files.

A row leaves `kept` for `runtime`, `unread` or `failed`, and `kept` or `failed` for `removed`, each by an `UPDATE` that names the state it leaves; nothing goes back. So a late writer never writes over what the switch or the sweep has said.

- The thread starts with the first message, the end at the latest. A stopped recorder keeps its thread, which drops what comes, and what waits; it drops its `known::Run` at once, so the values only it needed go. A thread that sleeps on its channel does not see the mark, and `said` sends it nothing more, so whoever sets the mark from outside also sends a message that wakes it. That is a variant of its own: cost 0, not counted for `busy`, sent straight to the channel (unbounded: no wait), never the start of a thread and never written. There is one way out for a thread: at the end it writes the end (unless stopped), takes the recorder off the register and sweeps (D7). A recorder that was stopped before its first message has no thread and gets none: `end` takes it off the register and asks for the sweep. It is made with `thread::Builder`: `thread::spawn` panics when the system gives none. Where the system gives no thread the recorder stops at once, but the row turns `failed` only at the run's end, since `said` writes to no store; `end` then takes the recorder off itself. Until then a read says `going`.
- **Nothing of a record may panic.** A release build has `panic = "abort"`, so a panic in a writer or in the read ends every run and terminal of the host. `redact.rs`, `known.rs`, `transcript.rs`, `tasks/transcripts.rs` and `store/transcripts.rs` begin with `#![cfg_attr(not(test), deny(clippy::string_slice, clippy::indexing_slicing, clippy::unwrap_used, clippy::expect_used, clippy::arithmetic_side_effects))]`; the five names are in the installed clippy (1.99.0). What the lints do not see is kept out by a scan in the tests: `split_at`, `split_off`, `drain`, `truncate`, `replace_range`, `copy_from_slice`, `thread::spawn`.
- Nobody waits for it but the host's own stop. `cancel_all_runs` waits for the runs as today, up to 11 s; once none goes it waits until no recorder is registered, **at most 3 s more and never past the 11 s**. `lifecycle.rs` `end` calls it only for a stop that kills; a graceful stop ends the process within 200 ms of the last run's end, before its end is written. So `end` calls it for every stop; where no run goes there is nothing to cancel, only this wait. 3 s, since an updated app waits 5 s for the old host to be gone (`client.rs:271`) and refuses to start beside it. A place is given back as today.
- **A writer that waits for the values is not woken** (decided 2026-12-24). `Run::filter` takes at most about 45 s, however the marker moves, and neither the stop nor the switch can end it. Neither needs it to:
  - *The stop* keeps its 3 s and the process ends with the message still unfiltered, in memory only. The row stays `kept` and the next host answers `incomplete`: whole entries up to the message that waited, no end, or no entry at all. How the run ended is on the Execution.
  - *The switch* keeps its 2 s and is not even late: the wait is outside the lock, so the pass takes the files and `left` is absent. When the filter comes back the writer sees the mark and drops the message. The record says `removed`, also where the filter answered `None`, since `unread` is only written over `kept`.
  - Dropped: a way to wake the wait in `known.rs`. It would save the last entries of a run that ends in the seconds before a stop, with a key store that hangs; the text would still not be written, having no filter. Dropped: the stop writes the end over the waiting messages: a record that says `kept` with its last words missing.
- Dropped: one writer for the whole host. The switch and the removals would need no lock, but one key-store call of 5 s or one held disk write would stop every run's record. Dropped: a bounded channel (`send` waits, so the run waits; `try_send` counts messages, not bytes).

**D3. The filter is one pure module, `host/redact.rs`, with no package that is not in `Cargo.lock` today.** `clean(text, exact) -> String`, then `cut(text, max)`. The order is fixed in one function that the writer calls: decoded text (the text blocks of one result are joined with a newline), `clean` over the whole, control characters except tab and line breaks and the bidi characters become U+FFFD, `cut`. A cut therefore never sees a secret (AC174). Every string of an entry goes this way, the tool's name and the ids too.

- **A tool's input is cleaned string by string and then written as compact JSON.** Each string is cleaned on its decoded text, with its key as the name: under `password` the whole value goes, a number too. In a list, an item such as `--token` names the next item. The keys are cleaned as well. So a line break inside a string is a line break to the filter, not `\n` in the middle of a base64 run.
- **Text views, at most nine** (six in the design; R1 added, for each of the three texts, one that drops only zero-width and control characters, ESC included, since `ESC[` before a value can swallow its first letter)**:** the text; its JSON escapes undone, once and twice; and each of the three without colour and other ANSI sequences, control characters and zero-width characters. Tab and line breaks stay in all. A view equal to an earlier one is skipped, so plain text has one. The unstripped view stays beside the stripped one, since a sequence with no end could hide the text after it.
- **Encoded runs, searched in every text view:** 16 or more base64 characters (both alphabets) or hex characters (either case, mixed too), over line breaks. Base64 is decoded at four offsets and hex at two, control characters are taken out (UTF-16), and the result is searched like a text view. A hit removes the whole run. This is what finds a token as the key store keeps it, in hex, so hex needs no patterns of its own.
- Found ranges are mapped back to the text, merged and written as `***`. Positions are byte positions on characters' borders, read with `get(..)` only.
- **Exact values** give at most two patterns for each secret. The scheme of a saved header is left out, since the token alone is found in the whole: for `Bearer <t>` the pattern is `<t>`; for `Basic <b>` they are `<b>` and the decoded part of it after the first `:` (4F.2: without this a Jira token would never be found by value). Under 4 bytes a value is not matched.
- **Shapes** are those of AC172. The added ones are the same kind of prefix scan and stand in where the host does not know a value (D4, Known limits).
- **Names.** The value goes, its extent by how it is written: a shell word with its quotes after `=`; a JSON value after a quoted name; to the end of the line after `name:`; the next word after `--token`. `author` is not `auth`. A plural name (`credentials`, `tokens`) matches like the singular, except when its value is only digits (`tokens: 1200`).
  - *As built in R1 (2026-12-24, after two reviews), where it says more or other than the line above.* A value without quotes ends at white space only (`ab&cd`, `Pa(ss)word;1` go whole); a quote inside it with a partner on its line keeps its part whole, one with none is an ordinary character. A quote as the first byte runs to its partner, over lines only when the count of that quote before it on its line is even. After `|` or `>` the deeper indented lines go too. A line continued with a backslash is read on. Closing `*` and backticks may stand between the name and the separator, but a flag inside Markdown marks has no value. A flag in quotes takes the next item of a list, and a flag that is itself such a value names the next one. Pairs: when a secret name is the value of `name` or `key`, the value of the `value` right after it goes (JSON, YAML, HCL; in a tool's input the sibling keys, in either order), as the `env` lists of containers print it; `valueFrom` is not `value`. A flag alone on its line takes the first word of the next line (after an optional `- `), so a help text loses one word there. A file name with one of a closed list of source endings before `:digits` is no name; the rest of its line is still read. The exception for digits holds only when the word itself is plural. `{"flag": "--token", "value": "x"}` loses the key `"value"` and keeps `x`: the known limit of pairs.
- **Time.** Shapes, names and runs go forward from their candidate and never read a passed byte again; the look back for a name is at most 128 bytes. Decoding reads at most four times a view's length more, so one pass over everything is at most 30 times the length, and about 5 for plain text.
- **The limit of 1000 counts secrets, not patterns** (so at most 2000 patterns). The most a host can come to by its own rules is about 310: 50 monitors (`MONITORS_MAX`) with 5 fetches each (`REQUESTS_MAX`) and a webhook secret each, two fixed names, two sites in Settings, the host token, the audit key, and one credential for each interactive run. An owner with 50 monitors is far under it. Over 1000 the record is not kept (`secrets_unread`).
- **How exact values are searched is settled by a measurement, the first thing R1 does**, in a release build on the owner's Mac: 8 MiB of plain text and of the worst hostile input, against 620 patterns of 40 to 1800 bytes with common beginnings. **Good enough: 2 s for 8 MiB of the worst, 20 ms for 64 KiB of plain text.** Two lines of 8 MiB may wait for a run, and the host waits 11 s for the writers when it stops (3 s since R5's design, and 1 MiB for a message: D2).
  - *First form:* one `str::find` for each pattern. The cost is length times patterns. By arithmetic it reads 8 MiB × 620 × 5, about 25 GB, for plain text, so it is expected to miss the limit.
  - *Fallback, recommended:* one pass for all patterns with `aho-corasick`. It is in `Cargo.lock` already (1.1.5, through `regex`, which `tauri-utils` and `urlpattern` bring) with `memchr` as its one dependency, so the lock file gains no package; `iketerm-host`, which has no Tauri, gains the crate. Its cost does not grow with the patterns, whatever the input. R1 measures its memory too.
  - *Fallback, refused:* searching only the kept head and tail with a margin longer than the longest pattern. It holds for exact values alone. A key block can begin any distance before the tail, a quoted value after a name can be of any length, and an encoded run can begin before the margin and be decoded at the wrong offset. Each would leave a part of a secret.
  - The numbers and the choice go to `security-reviewer` before R1 goes on.
  - **Settled by K7 (2026-12-24; release profile, 620 patterns; accepted by `security-reviewer`):** one `str::find` for each value takes 48 s on the worst 8 MiB and fails. `aho-corasick = "1.1"` (default features, never `logging`; the lock gains no package) in the contiguous form takes 1.26 s, 64 KiB of plain text 0.8 ms, and 178 MiB of memory at the peak, 163 of it for the views. So:
    - A message with over 1 MiB of decoded text is dropped **before the queue**, with the mark `long` (AC171); it is never cut before the filter. By proportion that leaves about 22 MiB and 0.2 s for the largest.
    - `MatchKind::Standard` and `try_find_overlapping_iter`: **every** match is looked at, never only the longest. A longest hit that fails its case check would hide a shorter value that ends at the same byte, and a value that ends in `token` would hide the anchor of `=abc`. A value is checked byte for byte; anchors are handled apart from values. If that is too slow, a walk by hand over all of `0..match_len`. Nothing relies on the order of the patterns.
    - One automaton for values and anchors, or two: two when both limits hold, since the anchors are then built once, hold no secret, and values need no case check.
    - Only the `try_` calls. An automaton that cannot be built gives `secrets_unread`, and the one before it is not used.
    - Ranges are merged as they are found, so that `aaaa` on a text of `a` makes no list as long as the text.
    - R1 measures at 1 MiB, time and peak memory: a text full of anchors (`password=`, `token:`, `--token`, nested); one value repeated; `aaaa` on `a`; six views with encoded runs; the same with 2000 patterns and with values that are endings of one another; and the time of a rebuild. A test holds random texts and values (shared endings, overlaps, values that differ only in case) against one search for each value, which stays as a reference for tests only.
- Dropped: `regex` (the escapes, encodings and extents would still be by hand). Dropped: one filter for all. `git/hardened.rs:82` makes a URL safe to show, `agent_defs.rs:378` refuses a text and must not begin to refuse more, `monitors.rs:195` replaces one known token; each has its own contract and pinned words. They stay.

**D4. The exact values are read by the writer when it has a message to filter, never on the start path.** `host/known.rs` holds one reading for the host.

| Value | From | Asked |
| ----- | ---- | ----- |
| Host token | handed over by `lifecycle.rs` | once |
| `linear:api`, `discord:bot` | key store, always: the names are fixed | at a reading |
| `jira:<site>`, `sentry:<site>` | key store, for the names in the stored monitors, the two sites of `config.json` (`jira.host`, `sentry.host`), and every name `monitor.secret_set` was ever given from this step on (table `token_names`) | at a reading |
| Every value of `secrets.json`, whatever its name | the file, where there is one: Linux always, macOS with the switch or with a rest not moved | at a reading, one read |
| `webhook:<id>` | key store, for monitors with a webhook | at a reading |
| Audit key, as hex | `Keeper`, a new read: from memory, else one read, **only on macOS and only when a keyed row exists**. It obeys the "cannot be read" mark and never sets it. With the switch to a file on, a keychain that is locked or marked, no login keychain at all, or a call that fails gives no key and the reading still counts (R5b (c)) | at a reading |
| Hook credentials | the registry, new `RuntimeAdapter::secrets()` with an empty default | at every message, from memory |

- **When.** A reading serves every run for 5 minutes, and a save voids it at once, also one by the app process: `keychain::set_typed`, `delete`, `set_in_file` and `chain_key_set` make a marker file, `secrets.stamp`, anew **after** their write, and so does the save of a monitor that changes its requests, since they name tokens. The marker holds 0 to 255 bytes that say nothing, one more at each save (0 after 255). For each message the writer asks for the marker's state (time, length and file number, with `symlink_metadata`; the file is never opened, so a FIFO in its place cannot hang it), and with it for the same of `config.json`, whose sites a reading takes its names from (with `metadata`, so of the file that a link leads to; it opens nothing either). Windows tells no file number without opening the file, so there the time and the length are all; the length tells two saves within one tick of its clock apart in the usual case. **Any save of Settings voids the reading, also one that changes no site**: where the key store is locked at that moment, the records of going runs stop (`secrets_unread`). A reading takes the marker's state first and reads the values after. Where the marker cannot be touched the save still succeeds, and the 5 minutes and the shapes are what is left.
- **The rereads have a bound: at most one reading each 30 s for the host**, whatever the marker does. An unfenced run that touches it without end costs two readings a minute, not one for each message. When the marker has changed and the 30 s are not over, the writers **wait** for the next reading; they do not go on with the old one, which would let the new token through. The run is not held, its record is only late: it may read `going` for up to about 45 s after the run ended (30 s, then the reading itself).
- A going run filters with every reading it has used, so a replaced token stays matched to its end.
- **Bound of one reading.** It is made on a thread of its own and a writer waits at most 15 s for it. After that, or on any failure, the record of that run is not kept (`unread`). `known.rs` keeps a failure for 60 s, for the records only, so that a store that hangs costs one try a minute; the marker or "Thử lại" ends it early. **At most three reading threads may be past their 15 s and not back**; then no other is started and records are `unread`. "Thử lại" does not free them: one that comes back does, else only a restart of the host. A run that already has a reading goes on with it when a later one fails, unless the marker has changed: then its record stops (`unread`, and what was written is removed).
- **In memory.** The values are in one place, with no `Debug`, and are dropped when a later reading has replaced them and the runs that used them have ended. That the memory is overwritten is not promised: copies are made on the way. The key store's own cache already holds them for the life of the process. The automaton holds the values too: both are one object, shared by `Arc`, with no `Debug`, `Clone` or `Serialize` on any holder (the crate's own `Debug` prints the values byte by byte). There is **one** automaton over the union of the values that going runs still need, not one for each reading; an unchanged set keeps the one there is.
- **Its own read, which marks nothing.** `keychain::read(dir, name) -> Result<Option<String>, KErr>`, used by this step only. It uses neither the 30 s cache nor the migration, and moves nothing: an item from before IKE-276 is looked up under the old service name and stays where it is. It obeys a "cannot be read" mark that is there and **never sets one**: `Store::item` sets the mark for every caller today (`keychain/store.rs:226-230`, `chain_get` too, `:555`), so it gets an argument for this. The audit key goes through `chain_key_peek`, on the same terms, called by a new method of `Keeper` that sets no mark there either (`verify_key` and `signer` do, `audit.rs:741`, `:748`, `:851-864`). After a mark, decisions are refused and monitors stop until "Thử lại"; a run's record must never cause that. The process lock is held for one call at a time, so a decision waits at most one call (5 s) more than today.
- **Not saved, or not readable.** Unix: an unreadable `secrets.json` is an error; so is a `config.json` that is there and does not parse (on Windows too). Either file is unread as well when it is no plain file or over 512 KiB: both are read through `transcript::contents`, so that a pipe cannot hang the reading. A `secrets.json` that is a link is unread too. A `config.json` that is a link is read through, as the app reads it, under the same rules for what it leads to; a link that leads nowhere is unread (R5b (b)). Windows: `ERROR_NOT_FOUND` is `None`, any other code or a value that is not UTF-8 is an error. So AC175 covers Windows. `get` stays as it is for its other callers.
- **No question to the owner (K1 decides).** With a locked login keychain, `security` puts up the system's dialog; `docs/h4-key-store-spec.md:239` allows one for each process. A background run must not be what raises it.
  - (a) **Chosen by the security review; K1 passed on 2026-12-24:** `keychain::quiet(dir)` asks the login keychain for its state (`SecKeychainOpen`, `SecKeychainGetStatus`) and reads no item. It is asked **before each call**, not once for a reading, since the keychain can lock between two. Locked, or no clear answer: no call, and the reading is `unread`; for the audit key with the switch to a file on it is no key instead. The question comes before the wait for the process lock, so that one that hangs holds nobody else. A keychain that locks between the question and the call can therefore still raise the dialog, and that gap is up to one key-store call of another thread (5 s). `docs/h4-key-store-spec.md:282` forbids the framework "for an item", which this is not. The two functions are deprecated, and `quiet_real` (`keychain/security.rs:56`) is the only code here that calls the framework. For a token on a file route, and on Linux and Windows, there is nothing to ask. The audit key is in the login keychain whatever the switch says, so for it the question is asked with the switch on too.
  - (b) Ask as today's polls do. No new code; a run may then raise the one dialog. **Never without the PM's word.**
  - (c) Use only what polls have read. No question ever; but a host with no poll would have no record at all.
- **Dropped:** a reading at each start (AC176); a call from the app to the host after a save (new wire for five minutes; the app's `secret_set` works with no host).

**D5. A record is up to three small files that are only appended to and deleted whole.** `transcripts/<execution id>.<k>.jsonl`, one JSON entry on a line.

- File 0 is the start: it takes entries until the next would pass 512 KiB. From then on file `k` takes entries until the next would pass 256 KiB; then file `k-1` is deleted (never file 0) and `k+1` is made. So 0, the last and the one before it exist: at most 1 MiB, never less than the last 256 KiB less one entry, and the numbers are never used twice.
- An entry is at most 192 KiB of text on disk (64 KiB kept, at most three bytes for one after D3) plus `tool`, `call` and `sub`, each cut to 128 bytes, and its small fields: under 200 KiB, so it always fits.
- **The size mark is not written.** Each entry has a number `n`, and a reader that finds a jump knows how many are missing (`why: "size"`, only where a file number says that one was deleted). Any other jump is a gap with a `count` and **no `why`**: lines that did not read, or a damaged record. It stays without one on the wire: the host does not know why, and a fifth word would only say that. V3-7 has a sentence for it (below). A kill at any moment leaves whole files and at most one cut last line, which the reader drops.
- A write that fails stops the record (`failed`); half a line it left is dropped by the reader, as after a kill. With entries the read says `incomplete`, with none `write_failed`.
- **Safety.** The folder is made `0700`, and at each opening the bits of group and others are taken off; bits of the owner are never added, so a folder the owner closed stays closed (`write_failed`, AC178; R3, both reviews, 2026-12-24). If it is a link or no folder, nothing is written (`failed`) and nothing is removed. Files are made with `create_new`, `0600`, and not through a link. A read looks at the type before it opens (a FIFO would hang it), opens on Unix with `O_NOFOLLOW | O_NONBLOCK` as `lifecycle.rs:81` does, looks at the type again, and stops at 512 KiB. It takes file 0 and the two highest numbers, no more. **A read that fails says so:** a folder that is a link or cannot be listed, and a file that fails for any reason but not found, give an error (`write_failed` when the row is `failed`, else `internal`); a name that is no plain file, or a missing file 0 where later ones exist, makes the record `incomplete`. Neither is ever called a `size` gap. A listed record over 1 MiB was not written by the host: the sweep removes it first and does not count it. A removal takes names of the exact form `ex-<hex>.<digits>.jsonl` only and unlinks that name.
- **A file is not trusted, since an unfenced run can write one.** A line is answered only when it parses into the typed entry and its fields are within the lengths above; the answer is written from the entry, never from the line. An entry whose `n` is not above the one before, or is over 2^53 - 1, is dropped. The count of a gap, the file numbers and the sums of sizes use checked or saturating arithmetic.
- **Windows.** One handle is open, that of the last file, held by its writer and closed before a removal. A reader holds one for one page; Rust opens files so that they can be deleted meanwhile, and a number is never used again. The test does both.
- No `fsync`: a kill of the host loses nothing, a power cut may lose the last entries.
- Dropped: one file compacted in place (a kill between cutting it and writing its end back leaves a start with no end). Dropped: a temporary file and a rename (over 1 MiB for a moment, one more unfinished file to remove, and a rename over an open file on Windows). Dropped: the end in memory (AC182).

**D6. One table for the state, one for the setting** (and one of names, for D4)**.** The files and the run row cannot say `off`, `runtime`, `secrets_unread` or `removed` apart from `older`. The row is written in the transaction that makes the Execution, so a run starts either before the switch or after it (AC197).

- `kept` means "a record is meant to be there"; the read finds the rest. **The order of a read:** the Execution with its row, in one look at the store; then whether it is going, which is that the Execution has not ended **or** its recorder is registered (between the row and the recorder there is neither file nor recorder, and after the end the writer may still write); then `transcript::read`. In the table the first line that fits is the answer.

| Row | Read of the files | Going | Answer |
| --- | ----------------- | ----- | ------ |
| none | not made | | `none`, `older` |
| `off`, `runtime`, `unread`, `removed` | not made, whatever lies there | | `none` with that reason (`unread` is `secrets_unread`) |
| `kept` | an error | | *row again*, then the error `internal` |
| `kept` | `ended`, not `damaged` | either | `kept` |
| `kept` | any other | yes | `going`, with the entries |
| `kept` | any other: no end, `damaged`, or no entry at all | no | *row again*, then `incomplete` with the entries |
| `failed` | an error, or not `any` | either | *row again*, then `none`, `write_failed` |
| `failed` | `any` | either | *row again*, then `incomplete` with the entries: also while the run goes, since the record has stopped |

- *Row again*: a removal between the first look and the files leaves a page like that of a damaged record. When the row now says something else, the answer is made from the new row and the same page. Once is enough: from `kept` a row goes to `failed` or to a state with no files, and from `failed` only to `removed`. A row that is gone with its Execution is `not_found`.
- `any`, `ended` and `damaged` are of the whole record, so every page of a read says the same state.
- Dropped: a column on `executions` (AC194 says new tables only). Dropped: paths or sizes in the table (the folder says them, and two truths can differ). No foreign key: an older host deletes lần chạy with keys on.

**D7. One sweep removes, and it decides from the rows.** Its steps:

1. `transcript::list`, and the rows **after** it, so a run made meanwhile is not in its list. An error of `list` (a link or a file in place of the folder, or one the owner closed) ends the sweep: no row changes, since `removed` would not be true. **Any error while the rows or the Executions are read ends the pass too**, before anything is removed, and `left` is 1: an error is never "no row", which would delete good records by step 2.
2. The files of a record go when its Execution is gone, or its row is neither `kept` nor `failed` or is not there. (A failed write may have left whole entries, which are still read: AC179.)
3. From here on only ended runs whose recorder is not live; for each the row turns to `removed` first and the files go after, so a file that stayed goes at the next sweep by step 2. Where the row cannot be changed the files stay. First every record that is `over_bound()`, whatever its age: this host did not write it so.
4. Then those over 30 days after `ended_at` (`started_at` where there is none).
5. Then the oldest ended first, until what is left is at most 200 MiB. In the sum are the live records too, but none that is `over_bound()` (a live one stays and goes after its end), and none that an earlier step took, gone or not. So neither a forged file nor one that Windows holds for a moment pushes out good records.
6. The rows of Executions that are gone are deleted.

- **One thread sweeps, and nobody unlinks for it.** (Security review of R5, 2026-12-24.) Whoever wants a sweep **asks**: `prune_runs` once `sched` is let go, also when it pruned nothing (`reconcile` calls it at the host's start and the `prune-runs` thread once a day, so this one place is the sweep of both), `wfrun_delete_by` in the same way, a writer after its end, and the switch. To ask adds one to a count and, where no sweep goes, starts its thread (`thread::Builder`); it touches no disk. A sweep that goes makes another pass while the count is above the one its pass began with, since it may have read its rows before the asker's change. So one disk that hangs holds one thread and never a second.
- **Nobody but the switch waits for a pass**, and the switch for at most 2 s (D8). A removal of a lần chạy quy trình answers as today, its files go a moment later; the host's start waits for nothing.
- **A pass never waits for a recorder's lock.** Step 2 can meet a live recorder, one whose row says `removed` or `unread`: it tries the lock, and where it is held it skips the record and counts it in `left`. That writer removes its files itself (D2). Where it gets the lock it drops the `Writer` and then removes with `transcript::remove`, which lists again. **From R5b on a pass does this for every recorder that is stopped with its files to go (D2), whether its files were in the list or not**: a writer in its first `append`, or changing to a new file, would else be neither removed nor counted. One that stopped at a failed write is not among them: its files stay (AC179). A pass holds neither `sched` nor the store's connection while it touches the disk, and the lock around the count is held for no more than the count.
- "Live" in D7 and D8 means that the recorder is registered: from right after the Execution is made until its end is written. It does not mean that the writer thread exists, which starts with the first message. A going run that has said nothing yet reads `going` with no entry.
- A lần chạy quy trình can be deleted in the seconds between its last run's end and that writer's. Step 2 takes the files, the writer may make one more, and its own sweep takes that one.
- `delete_run` is not touched: one way to remove is enough, and it also covers what an older host deleted.

**D8. The switch.** In one transaction: the setting, and every `kept` or `failed` row to `removed`. Then every live recorder is marked stopped, which takes no lock, and a pass of the sweep is asked for: the switch removes nothing itself. A writer takes its lock for each write, looks at the mark before **and after** it, and before it makes its first file reads its row again. So no order of the two leaves a file: a recorder that is registered after the marks finds its row `removed` or `off`.

- **From the marks on the switch has 2 s for everything**, whatever hangs: a write, an unlink, an earlier sweep. It waits for a pass that **began after** its asking. A pass that ends with something left while there is time is asked for again 100 ms later (a write of that moment, a file Windows still holds). When the 2 s are over it answers, and the asked pass is made whenever the disk comes back.
- **`left`** is what the last such pass left: the number of records of which something stayed, `Record::remove` above 0 or a lock that was held, each once; absent when it is 0. It is **1**, "not all is gone", where the folder cannot be looked into (a link, a file, closed), as `transcript::remove` says it, and where no such pass ended in time. So it is never absent for a removal nobody has seen end. Off again when it is off already changes no setting and writes no event, but does all of this again and answers `left` anew: that is the way to try again.
- The event is `transcripts.set` with `{ keep, by }`, `by` being the fingerprint of the Desktop key as in `place.limit`. It is written only when the setting changed. Turning it on again brings nothing back.
- **No audit row.** Both models of this switch write the event log only: `sandbox.set` (`tasks.rs:600`; its audit row was put off by the PM, `docs/v1-2-audit-spec.md:34`) and `place.limit` (`tasks/places.rs:343`). `docs/v3-architecture-proposal.md:306` lists the transcript switch of a **repo**, which decides what the bot and the phone may read (V7), not this one. An audit row would also make the switch wait on the audit key and be refused while that cannot be read; turning records off must not depend on it.

**Contract: store** (step 40, `host/store/transcripts.rs`)

```sql
CREATE TABLE transcripts (execution_id TEXT PRIMARY KEY, state TEXT NOT NULL CHECK (state IN ('kept', 'off', 'runtime', 'unread', 'failed', 'removed')));
CREATE TABLE transcript_keep (id INTEGER PRIMARY KEY CHECK (id = 1), keep INTEGER NOT NULL CHECK (keep IN (0, 1)));
INSERT INTO transcript_keep VALUES (1, 1);
CREATE TABLE token_names (name TEXT PRIMARY KEY);
INSERT INTO store_floor VALUES (40, 39);
```

`monitor_secret_set` (`tasks/monitors.rs:653`) and `monitor_webhook_secret` (`tasks/webhook.rs:238`, name `webhook:<id>`) put the name into `token_names` **before** `set_typed`. They look for it first and insert it only when it is missing, so replacing a leaked token never depends on a write to the table; only a new name that cannot be written refuses the save. `linear:api` needs no row: its name is fixed. So no saved name is missing, also that of a monitor with a webhook secret and no webhook yet, which `gather` cannot tell from the monitor. A name, never a value. A `webhook:` name goes after its secret was deleted (`monitors.rs:607`, `:628`), and only where a key store is in use (`keychain::has_store`) and `keychain::read` then says `Ok(None)`: on Windows `delete` does not say that it failed, and with the switch to a file on the item of the keychain stays. In any other case the name stays, so on a host with no key store (Linux) a `webhook:` name always stays; there a name costs no call. (With a key store each name costs a reading one call, and monitors come and go.) **This look runs on a thread of its own** (`thread::Builder`; with no thread the name stays): the question to the keychain has no time limit, and a save or a removal of a monitor answers on the connection's thread. `webhook_saves` counts the saves of webhook secrets, and a drop that a save overtook is not made, so it never takes the name of a secret saved meanwhile. These threads have no cap: one starts only after a delete that succeeded.

The whole step comes with R5a and is not touched again: the Dev app opens stores with it from then on. `execution_create_as` inserts `kept` or `off` for a headless run, in its own transaction, and nothing for the others: **with R5b**, so that until then every run reads `older`, which is true, and no row says `kept` for a record nobody made. The store does not know the runtimes, so a run of one with no transcript gets `kept` too, and `tasks.rs` turns that into `runtime` right after. With the switch off it stays `off`: only a `kept` row is turned. No start refusal, decider or guard reads a table of this step, so the rule at `store.rs:42-51` asks for no raise.

**After a downgrade the records stay fenced, so the floor stays 39.** A 39-step host does not have `transcripts` in `HOST_FILES`. But at each start of a run it lists the data folder and denies Read and Edit for every entry it finds, by name **and** `<name>/**` (`sandbox.rs:1440-1445`, `:1456-1468`; the comment at `:31`: "what exists at a run's start is covered anyway"), on every system and before the sandbox is looked at. Bash of a fenced run is denied the whole data folder (`denyRead`, `:1521`). That host never makes the folder, so what it may read was there when the run started. The test for a name that is in no list is missing today; R4 adds it. No release has 38 or 39 steps either: v0.0.20 has 32 (`PLAN.md:433`), and v0.0.17 is older than step 28 (`docs/v1-2-audit-spec.md:5`), so at most 27. Both refuse the store.

**Contract: wire** (`host_proto/transcripts.rs`, cap `transcripts` before `language`, both `Need::Desktop`, answered off the connection's thread as `item_off` does)

| Command | Arguments | Answer |
| ------- | --------- | ------ |
| `transcript.get` | `{ execution, after?: number }` | `{ state, reason?, entries, next? }` |
| `transcript.keep` | `{ keep?: boolean }`, absent reads it | `{ keep, left?: number }` |

```ts
type TranscriptState = "going" | "kept" | "incomplete" | "none";
type TranscriptReason = "not_headless" | "older" | "off" | "runtime" | "secrets_unread" | "write_failed" | "removed"; // only with "none"
interface TranscriptEntry {
  n: number; // 1, 2, …; of a gap the reader made (why "size" or none): the last number it stands for
  at: string;
  kind: "text" | "call" | "result" | "denied" | "gap" | "end";
  sub?: string; // the call that started the sub-agent that said it
  text?: string;
  left?: number; // bytes left out between text and tail
  tail?: string;
  tool?: string;
  call?: string; // joins a result to its call
  error?: true;
  why?: "busy" | "size" | "long" | "picture"; // a gap with none: entries are missing and the host cannot tell why
  count?: number; // what the gap stands for: messages, entries or pictures; none for "long", which is one
  outcome?: string; // of the end, as on the Execution
  exitCode?: number;
}
```

- A page has whole entries, at least one, and stops before 512 KiB, so with the largest entry the answer stays under a frame. `next` is there when there is more now; it is the `after` of the next call. A going record is read on with the `n` of its last entry.
- Order of the reasons: no Execution `not_found`; not headless; then the table of D6. The host sends no words for them: V3-7 has the words. The end carries no failure text, which may quote the agent; it is on the Execution.
- Errors: `not_found`, `forbidden`, `internal`, `invalid_args`. A `keep` that is there and is not a boolean, `null` too, or an `after` that is no whole number from 0, is `invalid_args`: it is read leniently, as `place.limit` reads its number, since a frame that does not parse closes the link. This is the rule of the wire; a `null` from the page never gets there (Contract: Desktop). A `keep` that cannot be stored changes nothing.

**Contract: inside the host**

- `AdapterCaps.transcript: bool`. `Said { kind: Text | Call | Result | Picture | LongLine, text, input, tool, call, sub, error, count }`; `input` is the JSON value of a call, not yet text (D3). The pictures of one result, or of one line of the assistant, are one `Picture` with their `count`, and an id over 256 bytes counts as none: without both, one line of 8 MiB could ask for more memory than the host has (security review of R2).
- The fake script: `{"event":"said","kind":"text|call|result|picture|long","text":…,"input":…,"tool":…,"call":…,"sub":…,"error":…}`. It is in the Task's prompt, so it works on the three systems. Size and time tests feed the recorder directly.
- Locks: a recorder's lock, then the store's connection. Only its writer waits for a recorder's lock; the sweep tries it, the switch does not take it. The sweep's count is a lock of its own under which nothing else is taken. Nothing takes a recorder's lock while it holds `sched`, the places or the connection. The key store is asked with none of them held, and so is `known::Run::filter`, which may wait about 45 s.
- `Known` is made when `lifecycle.rs` hands over the host token, before `reconcile`, since a run can start from there on. Its reading is `known::gather` with the stored monitors, `token_names` and `Keeper::peek`; the closure holds the `Tasks` weakly. **An error of `store.monitors()` or of `token_names`, and a `Tasks` that is gone, is `Unread`, never an empty list**: an empty one would build a filter that does not know the tokens, and nothing would say so. One stored monitor that does not parse therefore stops the records of the host, as it stops its monitors. **Where no token was handed over, a record is `unread`**: that fails closed, and a test that has not asked for a record never reaches a key store.

**Contract: Desktop** (`pty_host.rs`; no TypeScript in this step)

- `host_transcript_get({ hostId?, execution, after? })`, `host_transcript_keep({ hostId?, keep? })`, both through `core_for(host_id)` with `HostError { code, message }`: `no_host`, `host_too_old` before any frame, else the host's code. A remote host is reached as with the place commands (AC192). So neither is in `VIEC_COMMANDS`, which lists the commands of this machine only and is unchanged.
- **Tauri reads `keep: null` and `after: null` as not given.** `keep: null` from the page therefore only reads the setting and changes nothing, and `after: null` reads from the beginning. The wire refuses both. V3-7 sends a boolean to change the setting.
- `HostStatus.transcripts: boolean | null`.

**Lists that change on purpose**

| Where | Change |
| ----- | ------ |
| `host/tasks/teams_tests.rs:285-287` | asserts that the highest floor equals the number of steps, and calls it a guard. Step 40 makes that false on purpose: it becomes "at least 39 and at most the step count". The refusal of a 34-step host below it stays |
| `store.rs`, new test beside `:3787` | rows of 39 steps stay; a host of 39 steps **opens** the store of 40 and leaves the new tables as they were (after `:3848`); one of 38 refuses |
| `store.rs:3276`, `:3830`, `:3882` and the tests over `steps_one_ahead` or `steps_one_behind` | hold as written: they count from `MIGRATIONS.len()` |
| `host/tests.rs:1966`, `:3264`, `host_proto/tests.rs:1961`, `:1988`, `pty_host.rs:1708-1738`, `:4094`, `:4545`, `lib.rs:395` | the cap, the frames, the flag and the two commands |
| `host/roles.rs` | `need` for two commands, and their test as `:309` |
| `sandbox.rs:32`, `:1719` | `secrets.stamp` (R4) and `transcripts` (R5a) in `HOST_FILES` and in its test |
| `tasks.rs`, `what_a_run_says_is_dropped_with_no_read_of_the_database` (R2) | R5b: `Bridge` gives a `Said` to the recorder. The test keeps its count of 0 reads **on the thread that says it**, and loses "dropped" from its name; the writer's look at its row is on its own thread |
| Tests of `keychain/tests.rs`, `keychain.rs:459` and others that look at what a save leaves in the data folder | `secrets.stamp` is one more file after a save. A folder that is not there is not made for it |
| `AdapterCaps` literals: `runtime/claude.rs:858`, `fake.rs:121`, `runtime/tests.rs:197`, `tasks.rs:1762`, and in `tasks/`: `agent_runs_tests`, `assignee_tests`, `column_rules/trigger_tests`, `engine_tests` (four), `monitors`, `notes`, `phone` (two), `places_tests` | one more field |
| `runtime/claude/tests.rs:632`, `:705`, `:722` | parse real or written `assistant` lines and compare events: `Said` appears where the whole list is compared |
| `host/tests.rs:1050` | an empty host makes no key-store call at start: stays, no run starts there |
| Tests that count calls of the audit key (`audit_tests.rs`, `item_view.rs:440`, `monitors.rs:2018`, others) | should hold: the audit key is read only with a keyed row, and then it is in memory. **Run them; a count that moves is a finding, not a number to edit** |
| `tasks/switch.rs:1061-1115` | holds: no new start and no second `execution_create_as(` |
| `audit.rs:1489` | `chain_key_peek(` joins the two names that only `host/audit.rs` may call |

New scans: only `host/server.rs` calls the read; only the modules of this step and `HOST_FILES` name the folder (AC188).

**`e2e-real/`, searched.** Nothing there lists the entries of the data folder or a full list of caps. `qa/v2-old-host.qa.ts:144-192` expects an older host to refuse a newer store: true for a build of 38 steps or fewer, **false for one of 39**. Its `OLD_HOST_BIN` is v0.0.20, of 32 steps, so it holds. `qa/p8.qa.ts:198` and `session.ts` reset the Dev folder whole.

**Measured on real systems**

| | What | Where | If it fails |
| - | ---- | ----- | ----------- |
| **K1** **Done, passed, 2026-12-24** (the PM allowed it; macOS 27.3) | the state question on a locked, an unlocked and a missing keychain, on one made for it in a scratch folder: three answers told apart, at once, no dialog. A small probe outside the repo does all of it through the API: it turns user interaction off for its own process first, makes the keychain with a random password held in memory (on no command line), locks it by its own reference, and ends with `SecKeychainDelete`. The login keychain is never asked for its state, opened or changed; `security lock-keychain` is never run without the scratch path. The search list is read before and after and must be the same (making a keychain may add it). **Result:** all three told apart in under 7 ms, from the process that locked it and from another one, with no item read: unlocked gives 0 with the unlock bit, locked gives 0 without it, a missing file gives -25294 from the status call (opening it gives 0). The search list and the default keychain were the same before and after, and the scratch keychain is deleted. Not measured: the login keychain itself, seen first in the app at the phase QA | macOS, **after the PM's word**; blocks R4 only | D4 (b) or (c), and the PM is asked |
| K2 | **Done, 2026-12-24** (Claude Code on macOS, `claude-haiku-5-5`): one block for each line, the lines of one message share `message.id` and none repeats a block; `thinking` with an empty text and a `signature`; a result's `content` is a string or a list of `text` and `image` blocks (`source.data` in base64), `is_error` only when true; a sub-agent's lines carry `parent_tool_use_id`, its prompt comes as a `user` text, its answer as the result of the `Agent` call. The top level of a `user` line repeats the result as `tool_use_result` (never read). The fixture is written by hand with made-up words | before commit 2 | the block type is dropped, as unknown ones are |
| K3 | the code of `CredReadW` for a name that is not saved | Windows CI | `unread` would show on every run: the test fails |
| K4 | the code in a session with no credential set (a service, SSH) | Windows by hand, QA round | read as an error by the rule; written in the ticket |
| K5 | a junction in place of the folder, and a delete while a reader has the file open | Windows CI | the release waits |
| K6 | on the three runs of AC202: time of the filter, bytes that waited, time of one reading of the owner's key store and its number of calls | QA round | Q24, the budgets of D2 and the 15 s again |
| K7 | **Done, 2026-12-24**, D3: `aho-corasick`, and 1 MiB for one message. What is left to measure is listed there | release build, in R1 | back to `security-reviewer` |

**Tasks**

One `rust-engineer`, six commits in order (R5 is two, 2026-12-24); each is green alone. **The app stores nothing of a conversation before the last, R5b**, and by then the filter, the limits, the removals, the fence and the switch are all there and tested. Later commits touch some files of earlier ones (`tasks.rs`, `runtime/claude.rs`, `runtime/mod.rs`), so they are not made at the same time. The new modules are `pub mod` under `host`, as their neighbours are, so a module without a caller passes both clippy runs with no `allow`. No release between the commits, nor before V3-7 (Q32).

A criterion that speaks of the record, the read or the host's start has its one check in R5a or R5b, through the read; the commits before it hold the unit tests it stands on ("prepares").

**S0. Security review of this design.** Owner `security-reviewer`. Tier: critical. **Passed on conditions, 2026-12-24**; the conditions are in D2 to D5, D8, 4F.3 and 4F.5. What is left of it: the result of K7 and, if it comes to that, the fallback of D3; K1.

**R1. The filter.** Owner `rust-engineer`. Tier: critical. Security flag: **yes**. Covers AC173, AC174 (`clean`, then `cut`); prepares AC169, AC172. Files: `host/redact.rs` (new, with its tests), `host/mod.rs`, and `Cargo.toml` with `Cargo.lock` if the fallback is taken. Size L.

- First K7, and its answer from `security-reviewer`; then the rest.
- A table test with every row of AC172 in each of its forms, and base64url broken over lines, escaped twice, UTF-16 with NULs plain and in base64, `ESC[31m` around and inside, an ANSI sequence with no end before it; the words around it stay. Canaries are put together at run time, so that no fixture looks like a key.
- The saved form of a token as the key store holds it: `hex` of the whole header value, for `Bearer` and `Basic`, in lower and upper case and at an odd offset.
- A tool's input: a canary under a key that names it, under one that does not, as a key, as the item after `--token`, a number under `password`, and base64 with a line break inside a string.
- **No panic:** texts of 1- to 4-byte characters, combining marks and lone surrogate escapes (`\ud800`), with a canary moved over every byte offset, through every view and every cut. The scan of D2 over the modules that exist.
- `-----END` of a private key with no first line; of a certificate, which stays.
- Hostile inputs of 8 MiB, by bytes visited: all `=`; `eyJ` repeated; one base64 run; backslashes only; `password` repeated with no value; `-----BEGIN` repeated; a value of 8 KiB against a text that repeats all of it but its last byte.
- What must stay: a commit sha, a UUID, `author: …`, `tokens: 1200`, a long path, Vietnamese text, an emoji joined with a zero-width character.

**R2. The adapters say the conversation; nobody keeps it.** Owner `rust-engineer`, after K2. Tier: standard. Security flag: **yes**. Prepares AC166, AC168, AC170, AC171. Files: `runtime/mod.rs`, `runtime/claude.rs`, `runtime/fake.rs`, `runtime/tests.rs`, `runtime/claude/tests.rs`, `runtime/claude/fixtures/`, `tasks.rs` (`Bridge` drops it), and the files with `AdapterCaps` literals. Size S.

- A test that `format!("{event:?}")` holds no word of the text. A run with 1000 messages makes no more database reads than one with none.

**R3. The files.** Owner `rust-engineer`. Tier: critical. Security flag: **yes**. Covers AC183, AC200; prepares AC179, AC182, AC187. Files: `host/transcript.rs` (new, with its tests), `host_proto/transcripts.rs` (new: the entry and the answers), their `mod` lines. Size M.

- After every append of a long record the folder is measured (at most 1 MiB) and read back (start, one gap, end), so a kill at each of those moments is covered; then with the last line cut at each byte.
- A link to a folder with a file named like a record: nothing in the target is touched. Unix link, Windows junction. A link with a record's name goes and its target stays.
- Forged files: `n` near `u64::MAX`, `n` going down, a gap between the two, a file number near `u64::MAX`, a thousand file numbers, a line of 512 KiB with no end, a text over its length, an unknown kind, deep nesting. The read answers or drops them, and the sweep goes on. A FIFO with a record's name (Unix): the read answers at once.

**R4. The known values.** Owner `rust-engineer`, after K1. Tier: critical. Security flag: **yes**. Prepares AC175, AC176. Files: `host/known.rs` (new, with its tests), `host/mod.rs`, `keychain.rs`, `keychain/store.rs`, `keychain/security.rs`, `keychain/fake.rs`, `keychain/tests.rs`, `host/audit.rs`, `runtime/mod.rs`, `runtime/claude.rs`, `runtime/claude/interactive.rs`, `runtime/claude/sandbox.rs` (`secrets.stamp`), `tasks/monitors.rs` (the marker), `tasks/webhook.rs` (the name), `transcript.rs` (`contents` is shared), `docs/h4-key-store-spec.md`. Size L.

- With the stand-in, on a test clock: ten runs make one reading; a save by this process or by the other one is in the next message's filter, though the 30 s cache still holds the old answer; the marker touched before each of 100 messages makes at most one reading in 30 s, and no message goes on with the older one.
- **One call hangs, and then a keyed decision and a monitor's `get` still ask the key store**, each for its own item. The same after a locked answer.
- A store that locks after the third call of a reading: no fourth call, `unread`.
- Names: the two sites of `config.json` with no monitor; a `config.json` that does not parse, is a link (until R5b (b)) or is over 512 KiB is `unread`, a missing one is not; every value of a `secrets.json`. The names of `token_names` come in as an argument here and from the table in R5b.
- 300 secrets are read and matched; 1001 are `unread`.
- The map of Windows codes is a pure function tested on the three systems. A Jira value saved as `Basic …` gives the bare token. A FIFO as `secrets.stamp` hangs nothing (Unix).
- A run's settings deny an entry of the data folder that is in no list, with its contents, to Read and Edit: the downgrade above.

**R5 is two commits** (decided 2026-12-24, when R1 to R3 were built). One commit would put the store step, the wire, the deletions and the threads before the two reviewers at once. The split runs where the danger changes: R5a removes files, R5b keeps words. *Dropped:* the recorder first. It would store what nothing yet removes or switches off.

**R5a. Read, removed, switched, on records the tests make.** Owner `rust-engineer`. Tier: critical. Security flag: **yes**. Covers AC184 to AC188, AC190 to AC196, AC198, AC199. Files: `host/store.rs` (step 40), `host/store/transcripts.rs`, `host/tasks/transcripts.rs` (with its test hooks) and `transcripts_tests.rs` (new), `tasks.rs` (the module and the `sweep` field), `tasks/engine.rs` (a sweep is asked for in `prune_runs`, which is also the one of the start and of the day, and in `wfrun_delete_by`), `tasks/monitors.rs` and `tasks/webhook.rs` (`token_names` is written), `tasks/teams_tests.rs`, `server.rs`, `roles.rs`, `host/tests.rs`, `runtime/claude/sandbox.rs`, `host_proto/msg.rs`, `host_proto/tests.rs`, `pty_host.rs`, `lib.rs`. Size M.

- A record is made by `transcript::Writer` and a row by a function of the tests. The app calls neither: a scan holds that nothing outside tests names `transcript::Writer` and that `execution_create_as` names no table of this step. R5b turns both into "only `tasks/transcripts.rs`" and "only this statement".
- The register of recorders comes with R5b; until then "live" is "the Execution has not ended", which is AC185's going run.
- Every line of the table of D6, with files made for it: no end, a link as file 0, a folder that is a link, no files at all. A removal held between the listing and the reading, and one before the row is read again: `removed`, never `incomplete`.
- AC191 sets the rows itself. That the host makes `off`, `runtime`, `unread` and `failed` is R5b's.
- The sweep over a record of 1 MiB and one byte among good ones over 200 MiB together: it goes first, and as many good ones stay as without it. With the folder a link: no row changes, nothing in the target is touched, and the switch answers `left: 1`; when the link is gone a second "off" answers none, and writes no second event.
- A row that cannot be changed keeps its files. A file that cannot be removed (a folder with something in it under the record's name) counts once in `left` and is taken by the next sweep once it can be.
- AC185 uses files of a set length, not 200 MiB of text. Each is at most 1 MiB, or it is `over_bound()`: so 201 of them. AC199 makes 1000 records through the file layer and builds the settings.
- **A sweep held in an unlink** (a hook of the tests): "off" answers after its 2 s with `left` of at least 1, a second "off" too, `wfrun.delete` answers at once, a start of a run is not held, and there is one sweep thread all the while. Let go: the pass that was asked for meanwhile runs, no file is left, and "off" again answers no `left`. The same held after it has read its rows. The tests wait for a pass by its count, not by the clock.
- A pass begun before the switch's change and ended after it does not count as its answer.
- `monitor.secret_set` and `monitor.webhook_secret` put the name in `token_names` before they save: with a table that refuses writes a new name saves nothing, and a name that is there has its token replaced. The name of a tracker token is there after its monitor is deleted and the host started again. A `webhook:` name goes when the key store says that its secret is gone; it stays where the read fails or still finds it, with the switch to a file on, and on a host with no key store. The removal of a monitor does not wait for that look: with a key store that does not answer it returns at once, and the test waits for the name to go, not for a time.
- A row or an Execution that cannot be read, with good records in the folder: the pass removes no file and changes no row, and "off" answers `left: 1`.
- The sweep's `DELETE` names its table in the text, not through `format!`, or the scan of `store.rs:2741` takes it for an unaudited writer.

**R5b. The recorder: from here the app keeps records.** Owner `rust-engineer`, after R4, R5a and the gate. Tier: critical. Security flag: **yes**. Covers AC166 to AC172, AC175 to AC182, AC189, AC197. Size M. No file under `src/`, no wire change, no store step. A file that is not in this list is a finding for the EM first.

| File (under `src-tauri/src/`) | What changes |
| ---- | ------------ |
| `host/tasks/transcripts.rs` | the recorder: register, `said`, budgets, writer, its end; "live" in `sweep_pass` and `transcript_get` is "not ended **or** registered" (today `ended` alone); a pass tries the lock of each recorder whose files are to go, and there removes with `transcript::remove`; `transcript_keep` marks the live ones between `transcript_keep_set` and `sweep_seen`; the header, which says that nothing here makes a record |
| `host/store.rs` | the insert in `execution_create_as`; its test at `:3841` |
| `host/store/transcripts.rs` | `kept` to `runtime`, `unread` or `failed`, each naming the state it leaves; **`token_names()` as product code: `Result<Vec<String>, String>`, no unwrap.** Today it is for tests only and unwraps. An error becomes `Unread` in the closure that calls `gather` |
| `host/tasks.rs` | `Bridge` holds the recorder and gives it each `Said`; the three ends (D1); `kept` to `runtime` for a runtime with no transcript; `cancel_all_runs`. (`Known` and its closure are in `host/tasks/transcripts.rs`, `records_token`) |
| `host/tasks/monitors.rs` | its tests only: `token_names()` answers a `Result` now (added when it was built) |
| `host/lifecycle.rs` | the token is handed over before `reconcile`; `end` calls `cancel_runs` for every stop |
| `host/known.rs`, `keychain/store.rs`, `keychain/fake.rs` (an answer with no bytes), `host/audit.rs` | what closes first, with tests there and in `keychain/tests.rs` |
| `host/redact.rs` | the grid test only; a cell that fails and is no known limit goes back to the reviewer before the filter changes |
| `host/tasks/transcripts_tests.rs`, `host/tests.rs` | the tests below. `host/tests.rs` has those that need a whole host: AC168 with a script as `claude` (as at `:3934`), AC182, the stop |

**Six things the reviews ask for by name, each with a test that fails without it:**

| | What holds | Test |
| - | ---------- | ---- |
| 1 | A pass tries the lock of **every** recorder whose files are to go, listed or not | a writer held inside its first `append`, before its file is made, and one held in a change of file: "off" answers `left: 1`; let go, no file is left. One stopped by a failed write keeps its files over a pass (AC179), and loses them at "off" |
| 2 | The writer looks at the stop mark after **each** `append` | "off" while the write is held: in the first, a middle one, a change of file, the end, and one that then fails. Each time no file is left and the row says `removed`, not `failed`. And the gap itself, with a hook: an `append` fails, the writer sees no mark, "off" sets *files to go*, the writer then sets *files stay*: the files still go |
| 3 | A stopped writer drops its `known::Run` | the run goes on and **says nothing more**: `Known` has no need left soon after "off", and the same after `unread` and `failed` |
| 4 | The row is made with the Execution | headless: `kept`, or `off` with the switch off. Interactive and terminal: none. With an insert that fails (a trigger) no Execution is made. A runtime with no transcript: `runtime`, and `off` with the switch off |
| 5 | The host's stop waits for the writers: at most 3 s, never past the 11 s, for a kill, a graceful stop and an idle end | the end that a writer still holds is read as `kept` by the next host; with a writer that hangs, the host ends after 3 s and the next one reads `incomplete`; with no recorder the stop takes no longer than today |
| 6 | The scan "the app writes no record" is turned round | `transcripts_tests.rs:710`: `transcript::Writer` is named by `host/tasks/transcripts.rs` alone, and `insert into transcripts` is in `host/store.rs` alone, once, inside `execution_create_as`. The rest of the test stays; its name changes |

**Tests that change on purpose, and no other:** those of (d) and (e) below; `known.rs`, `what_is_no_plain_file_is_unread_and_hangs_nothing` (its leg of a link is turned round for `config.json`, by (b); for `secrets.json` it holds as it was); the calls of `token_names()` in the tests of `tasks/monitors.rs`; that scan; `host/tests.rs:2038` (`older`, "the app keeps no record yet", becomes `going` with no entry: its script says nothing, so no key store is asked); `host/store.rs:3841` ("a run makes no row", and the calls of `token_names()`); `tasks.rs`, `what_a_run_says_is_dropped_with_no_read_of_the_database` (its name, and a recorder in its `Bridge`; the count of 0 on the saying thread stays); the helpers of `transcripts_tests.rs` that make a run with a chosen row or none, since the Execution now brings one, and its calls of `token_names()`. Tests that count key-store calls hold as they are (see "Lists that change on purpose").

**What each criterion is held by:** AC166, AC167, AC169, AC170, AC171, AC175, AC177, AC180, AC181, AC189 on the fake runtime in `transcripts_tests.rs`, AC170 also by R2's parser test; AC168 on the script; AC172, AC176, AC178, AC179, AC182, AC197 in the lines below. Of the kinds of run in AC166, a Task run and a Plan proposal have a record test. A Plan step, a workflow step and a sub-task have none of their own: they start through the same `start_run_for`, which makes the row, the recorder and the `Bridge` for all of them.


- **Closes first, in `known.rs` and the key store, each with a test** (review of R4, 2026-12-24):
  - (a) An answer of `security` with no bytes at all is unread in `Store::read` and `Keeper::peek`, never an empty value: its output came more than a second late (`keychain/security.rs:213`), and the token would go unmatched with no word. The look is at the raw output, before its line end is cut, since an item that is saved empty should still print one (not measured; if it does not, it is unread, which fails closed). One guard in `Store::ask` for the callers that set no mark covers both; `get` stays as it is. *As built:* such an answer to a find counts as locked.
  - (b) A `config.json` that is a link is resolved, and `transcript::contents` reads what it leads to, with the same type and size rules; the marker looks at the same file (`metadata`, which opens nothing). The app itself reads through the link. A link that leads nowhere is unread, not "no sites". `secrets.json` stays strict. *As built:* so, in `site_names` and `marker` of `known.rs`.
  - (c) With the switch to a file on, a keychain that says it is unlocked but whose call for the audit key fails, (a) included, gives no key and not an unread reading. **The key is in use there all the same:** with a keyed row `Keeper::signer` reads the login keychain whatever the switch says, and signs with it (`audit.rs:695-756`). (An earlier text said that such a host does not sign; that was wrong.) The reason is another: a locked or marked keychain gives no key already, and an owner sets the switch because the keychain does not work, so a failing call would end every record of that host. The price is that the key goes unmatched for as long as its call fails; its hex has no shape that the filter knows. That stands in Known limits. An error of the store (`audit_has_keyed`) stays unread, and with the switch off nothing changes. *As built:* `Keeper::peek` decides it, for a mark and for any error of the key store; `Store::chain_peek` still answers a failed call with an error.
  - (d) `OFF_WITHIN` becomes a field that tests set, 2 s by default, so that an assertion which only expects no `left` does not depend on a pass that ends within 2 s on a loaded machine. The tests of the 2 s themselves run with the 2 s. *As built:* the field is `Sweep::within`; the rig of the tests gives it 30 s, and those tests set `OFF_WITHIN` again.
  - (e) `one_host_per_folder_and_what_a_dead_host_left_behind_is_cleared` (`host/tests.rs:1233`) starts the host that takes over as the repaired test at `:1308` does: tried again on `AlreadyRunning` only, any other error fails at once. Both use one helper. Its check that a second host does not start beside a living one stays without a retry. *As built:* the helper is `taking_over`; the stop tests in `transcripts_tests.rs` have one of their own with the same narrow retry (`host_over`).
  - With (b) and (c) their two lines of Known limits, the lines of D4 and the comments at `Store::chain_peek` and `Keeper::peek` are changed.
- **Gate (the EM's advisor, 2026-12-24): before R5b stores anything, a grid test of the filter** over name form, wrapper of the name (bare, quotes, backticks, `**`, JSON key, flag, quoted flag in a list), separator (`=`, `:`, `=>`, blank, comma, line break, `|` block), value (plain, `&();`, inner quotes, a leading `-`, digits only) and place (text, input string, item of an input list). Each cell loses the value or is a pinned row of Known limits.
- Of D2, on a recorder fed directly: a text of 1 MiB is kept and one of a byte more leaves `long` and no word; an input of 600,000 empty values, under 1 MiB by `size()`, leaves `long` and not `busy`; marks without end stop at the budget; both counters are 0 after the end, whatever way the record ended, and 0 after a wake message (256 given back for it would take the host's counter below zero, and every message could read `busy`).
- How often the filter is asked: once for a call with an input, a name and two ids; never for a mark with no id, the end, or anything while the switch is off (no call to the stand-in key store).
- An id with a canary in its middle and over 128 bytes: absent, and the result still joins its call.
- A waiting reading holds neither: turned off while the filter waits, the switch answers with no `left`, the record says `removed` and stays so when the filter comes back, with a filter or with none; asked to stop, the host ends within its 3 s, the next one reads `incomplete`, and the word that waited is in no file.
- A write held by a hook, turned off meanwhile (tests 1 and 2 above): `left` is 1 after 2 s, and the pass was not held by the write.
- A row that cannot be read at the first message: the key store is not asked and no file is made.
- A write that fails partway: `incomplete`, every entry whole (AC179).
- `store.monitors()` with one damaged row, and `token_names` that cannot be read: `secrets_unread`, and no key-store call is made with the shorter list. The secret of a monitor that has no webhook yet is matched.
- A graceful stop asked while the writer still has the last run's end: the next host reads `kept`. A run whose announcement fails (`tasks.rs:851`) reads `kept` with its end, not `incomplete`.
- A runtime with no transcript: `runtime`, also after a restart.
- AC172 end to end: the canary of each row goes in as text, input and result, and every byte of the data folder is searched, `host.db` left out only for the Task's prompt, which carries the script. The rows of the key store use the stand-in on Unix and names of this test only in the Credential Manager on Windows.
- AC178 and AC180 use hooks before a write, not the clock; AC178 also makes the folder unwritable on Unix. AC182 drops the host between two entries and opens the store again.
- One run with 16 MiB waiting drops its own next message and not that of another run; the host's 64 MiB holds over five.
- A token given to `monitor.secret_set` for a site, its monitor deleted and the host started again: still matched.
- AC197 runs the switch at each of four moments of a start: before the row, after it, after the recorder is registered, after the first file.

**What changed when R5b was pushed** (2026-12-24, `6a610cba`; for the PM. Before it the app stored nothing of this):

1. *From which runs:* every headless lần chạy that starts from then on: a Task run or Giao, a Plan proposal and its steps, workflow steps and fixes, approved sub-tasks. Not terminals, interactive runs or the bot's own calls. Older runs stay without a record.
2. *What:* what the agent wrote, each tool call with its input, each result (over 4 KiB only its first and last 2 KiB), refused tools and how the run ended. Secrets that the host knows or recognises are removed before anything is written; the known limits are below. Not the prompt, the agent's thinking or pictures; but a file or an output that a tool read is a result, so its start and end are stored.
3. *Where:* the folder `transcripts` in the data folder of the host that ran it (`~/.iketerm-dev` for the Dev app), on that machine only: at most 1 MiB for a run, 30 days, 200 MiB together.
4. *Who has it:* only builds from this commit on, so the Dev app; no release carries it before V3-7 (Q32). It is on by default, and the app has no screen and no button for it until V3-7: only the host's two commands read it or turn it off.
5. *What else is different:* a run starts, ends and costs as before. The host may take up to 3 s longer to stop, and reads its saved tokens from the key store while a run speaks; if it cannot, that run has no record and goes on.

Checks: `cargo test --manifest-path src-tauri/Cargo.toml --lib <name>` with `redact`; `runtime`; `transcript`; `known` and `keychain`; for R5a `transcript`, `store`, `roles`, `sandbox`, `teams`, `monitors`, `pty_host`; for R5b `transcript`, `redact`, `known`, `keychain`, `store`, `runtime`, `switch`, `audit`, `lifecycle`. Both clippy commands at each commit (the host binary has no Tauri).

**S1. Security review of the code.** Owner `security-reviewer`, each commit before its push. **C1. Code review.** Owner `code-reviewer`, each commit.

**E1. Docs.** Owner: the EM, with R5a, which brings the commands; `HANDOFF.md` with R5b. Tier: mechanical. Security flag: no. `docs/frd/08-host.md`: `### FR-H21.` that names the two commands, the cap, the flag and step 40; a `NO_UI` row in `docs/design/manifest.js` (reason: read by V3-7); `docs/design/flows.js` made again; the two `--check` runs; `docs/h4-key-store-spec.md` 282 if D4 (a) is built.

**Q1.** Owner `qa-engineer`: the names of the new tests in the three CI logs; `git diff` has nothing under `src/` or `e2e/`; in the QA round AC201, AC202, K4, K6 and `v2-old-host.qa.ts` with v0.0.20.

**What V3-7 takes from it:** the types above; the words for reasons, gaps and `left`. A gap with no `why` reads "Thiếu {count} mục, không rõ vì sao" (en: "{count} entries are missing, cause unknown"), never the sentence of `size`. `left` reads that not all is gone yet, without the number, since 1 can also mean that the folder could not be looked into or that the removal has not ended; "off" again is the way to try again. `secrets_unread` needs the way to "Thử lại", and says that the host must be restarted where that does not help; a record can be `going` for up to about 45 s after its run ended; the question before the switch goes off, which does not promise that a leaked secret is gone (4F.5); the note of Q28.

**Known limits**

- Not matched: a secret in pieces over two messages (the rest of a key file read by a later call), percent encoding, an encoding of an encoding, base64 or hex whose lines carry line numbers or whose hex is in groups, a value under 4 bytes.
- As built in R1 (2026-12-24), these stay readable when no exact value and no shape matches them: a plain value on the line after `password:`; the body lines of a key split over the items of a list; base64 under 12 bytes and hex under 8; in a `.env` a value with spaces and no quotes (its first word goes); XML; Markdown tables; a name and its value with neither `=` nor `:` between them where the name is no flag (`password x`, `.netrc`, `("password", "x")`, `**Password** x`); a password inside a short flag (`curl -u admin:x`, `mysql -px`); digits alone after a plural name; in a text, a pair whose `value` stands before its `name` or with another key between them; `--name=DB_PASSWORD --value=x`; the new value of a flag in a diff that changes it (`- --token`, then the old and the new line); `API_KEY_PROD=` (the name does not end in key); base64 behind the `+` of a diff; a value after `ESC[` with a colour after each letter. Also: the second line of a quoted value when the count of that quote before it on its line is odd (`# don't share: TOKEN='one⏎two'`); in an address, a password of digits only before `/`, `#` or `?` (`svc:12/PW@db`) and one with `'` followed by `/`.
- The filter takes too much in some places, on purpose: the rest of a word after a secret (`token=abc&n=1`), the first host of two addresses written together when the second has a password, all text before a `-----END` with no `BEGIN`.
- 1000 values each of which ends the next, against 1 MiB that repeats them, take 6.5 s: a late record, not a held run. By the host's own rules it holds at most about 310 values.
- Not matched by value: a token that was deleted or replaced before the run began; one of a Jira or Sentry site since replaced in Settings, or given to `monitor.secret_set` only before this step, that no monitor names; a webhook secret saved before step 40 for a monitor that has no webhook yet; and, where the marker could not be touched, a token saved less than 5 minutes ago. Its shape may still match.
- A run that was going when another host's data folder got its first record (the Dev app beside the installed one, one of them of 39 steps) can read that folder with its Read tool until it ends: the older host did not know the name when the run started.
- An unfenced run that touches the marker without end makes the records late, by up to 30 s for each reading; what waits over the budgets is dropped with a mark.
- The audit key is not matched on a store brought from a Mac to Linux, which does not hold it, and not with the switch to a file on while the login keychain is locked, marked as not readable or not there. With the switch on and the keychain open it is matched, except while its call fails: that gives no key, the record is kept, and the key goes unmatched in it, though the host may still sign with it.
- After the removal of a lần chạy quy trình, or the 30 days, a file that could not be unlinked is told to nobody; it lies there until a later pass takes it. Only the switch answers `left`.
- The 30 days follow the machine's clock. A clock set more than 30 days ahead removes the record of every ended run in one pass. A run that ended under such a clock seems young until that date comes, and goes only by the 200 MiB.
- One Execution or row of a listed record that cannot be read stops every removal, also by age and size, and "off" keeps answering `left` 1 though its rows say `removed`, until that row reads again. The host does not guess that a record has no run.
- After three readings that never came back a host keeps no record (`secrets_unread`) until it is restarted, whatever "Thử lại" says.
- A host whose `config.json` or `secrets.json` is no plain file or over 512 KiB keeps no records (`secrets_unread`). The same for a `secrets.json` that is a link, and for a `config.json` that is a link to nothing, to no plain file or to one over the size; any other link of `config.json` is read through.
- A host that stops while a writer waits for the values loses the entries that waited, the end too (`incomplete`).
- A base64 or hex run that holds a secret goes whole, with what else was in it.
- An unfenced run is the same user: it can change, remove or swap the files between a check and its use (4F.5). So it can forge, remove or block its own record, and V3-7 must not present a record as proof of what a run did.
- On a full disk the record and the row that says so can both fail to be written: the record then reads `incomplete`, not `write_failed`.
- A `config.json` that is a link to a dead network mount can hang the writers until the mount returns. The runs go on, and a stop of the host still takes at most its 3 s for them.
- A crash of the host between the commit of an Execution and the turn of its row to `runtime` leaves `kept`: that run reads `incomplete`.
- The text waiting for the writers is unfiltered in memory, at most 64 MiB as D2 counts it, the messages being filtered included; the views of the filter come on top, about 22 MiB for a message of 1 MiB. A crash report of the system could hold it, as it can today.
- A lần chạy made by a 39-step host in a store of 40 steps reads `older`, though it was made later.
- After a full disk or a failed write the record does not go on, even when there is room again.
- `iketerm-host stop` of a 39-step build refuses a 40-step store when no host runs: that command asks for its own version, floor or not (`store.rs:3975`).

Every criterion from AC166 to AC202 has one task above; AC201 and AC202 are manual.

## 4G. Step V3-7 in full: reading the record, and the switch

Status: written 2026-12-24 (IKE-388); questions answered the same day (4G.8), designed (4G.9), built the same day; AC234: the part with the stand-in agent is in `e2e-real/tasks.spec.ts`, and on macOS a real run was read while it went by the host's answers; Windows, Linux and a look at the page are open (V3-8). Desktop only: no host change is needed (4G.9 weighs each point). The criteria are written for the answers given. The design changed two of them: AC223 begins with "Khi bật,", and AC225 says that the switch cannot be pressed while the answer is out (it read "is off", against AC227). UI words are proposals.

### 4G.1 Goal and stories

The owner reads what a headless lần chạy said and did, and turns the records of a host on or off. V3-6 is not released without this step (Q32).

- As the owner, I can open the record of a lần chạy where I see the lần chạy, so that I can find out why it did what it did.
- As the owner, I can watch a going lần chạy, so that I can stop it when it goes wrong.
- As the owner, I can tell what is missing and why, so that I do not take a part for the whole.
- As the owner, I can read a record without anything in it acting, so that an agent's words cannot do harm through my screen.
- As the owner, I can turn records off on a host and know what that does and does not remove, so that I decide what is kept.

### 4G.2 Today

- The app has no screen or button for records. The forwards `host_transcript_get` and `host_transcript_keep` take a host id and refuse an older host with `host_too_old` before any frame (`src-tauri/src/pty_host.rs:802-808`, `:2523-2529`); `host_status.transcripts` says whether the host has them (`:1738`).
- The entry and answer types are in `src-tauri/src/host_proto/transcripts.rs`; a page ends before 512 KiB, `next` says there is more now, and a going record is read on after its last `n` (4F.9).
- The Việc page lists the lần chạy of its linked Lượt giao **and of their workflow and Plan steps** (`host/store/item_view.rs:11-15`, at most 100), with no task name and no fence mark (`src/lib/viec.ts:79-97`, `src/components/viec/ViecDetail.tsx:471-492`). It reads this machine only.
- "Task" lists a Task's lần chạy with a fence mark (`src/components/HostTasksView.tsx:280-310`), for a picked host. It hides the Tasks of workflow and Plan steps (`src/lib/hostTasks.ts:14-15`).
- A step in "Quy trình" and in a Plan has a Task id and no lần chạy id (`src/lib/workflows.ts:13`, `src/lib/tasks.ts:116`); "Quy trình" shows role and state (`src/components/WorkflowRunsView.tsx:187-193`).
- A host's guards are set in the card "Sandbox và Desktop", which picks a host and holds the run limit (`src/components/SandboxGuard.tsx:216`, `:387`). "Nơi lưu token" offers "Thử lại" only while the key store is locked or tokens wait to move (`src/lib/secretStore.ts:72-74`).
- The docs list `FR-H21` as having no screen (`docs/design/manifest.js:414`).

Not checked: nothing was run; no `.check.ts` pin was opened.

### 4G.3 Defaults the analyst took (not asked)

- A record opens in a dialog over the screen it was opened from. Home is unchanged: its "Mở" leads to where the button is.
- When it opens, the dialog reads the Task once (`task_get`, which takes a host, `src/lib/useHostTasks.ts:65`): its title, its lần chạy and whether each was fenced. So no host change is needed for a step, or for the Việc page, whose list has no fence mark (`src/lib/viec.ts:79-97`).
- A going record is read every 3 s; Home reads every 10 s, too slow to watch an agent.
- It is read from the start, page after page until there is no more (a record is at most 1 MiB, so three pages).
- Tool inputs and results are folded; the agent's words are open.
- The switch is a row of "Sandbox và Desktop", with that card's host picker.
- The record has no prompt (4F.3); the dialog says so.

### 4G.4 Acceptance criteria

The check is one Playwright test on the mocked host unless a line names another.

Opening:

- **AC203.** A headless lần chạy has a button "Bản ghi" in the Việc page's "Lần chạy" and in the lần chạy of "Task". A terminal or interactive one has none.
- **AC204.** A step of a Plan and of a lần chạy quy trình that has a Task has the button too; nothing is read before it is pressed. It opens the newest headless lần chạy; with several, the dialog offers "Lần {n}" for each; with none it reads "Bước này chưa có lần chạy có bản ghi".
- **AC205.** The dialog names the Task's title, the lần chạy's number and the host. When the Task cannot be read it names the id and still shows the record.

Entries:

- **AC206.** Entries show in the order read: the agent's words; a call as the tool's name and one line of its input; its result under it (joined by `call`); "Bị từ chối: {tool}"; a gap; the end. A kind the app does not know reads "Mục app này chưa đọc được".
- **AC207.** A call's input and result are folded and open to show the whole text that was kept. A result marked as an error reads "Lỗi". A call with no result reads "Chưa có kết quả" while the record goes, else "Bản ghi không có kết quả". A result with no call shows alone.
- **AC208.** An entry with `left` shows its start, "Đã bỏ {size} ở giữa", then its end.
- **AC209.** A sub-agent's entry is indented and marked "Tác tử phụ".
- **AC210.** A gap reads by the table below. Check: a `.check.ts`.

| Gap | Text |
| --- | ---- |
| `busy` | Thiếu {count} tin: agent nói nhanh hơn host kịp ghi |
| `size` | Đã bỏ {count} mục ở giữa vì bản ghi đầy |
| `long` | Một tin quá lớn không được lưu |
| `picture` | {count} hình ảnh không được lưu |
| none, or a word not known | Thiếu {count} mục, không rõ vì sao |

- **AC211.** The end reads "Kết thúc: {outcome}" in the words the app uses for a lần chạy, with the exit code when it is not 0.
- **AC212.** Every dialog says "`***` là chỗ bộ lọc đã xóa. Lời nhắc và suy nghĩ của agent không nằm trong bản ghi."

A going and a long record:

- **AC213.** A record of three pages shows every entry, with no button for more; one read is out at a time.
- **AC214.** While the answer says `going`, and only then, one read every 3 s asks after the last `n`. It stops when the state changes, the dialog closes or the window is hidden, and goes on after the lần chạy has ended for as long as the state is `going`.
- **AC215.** New entries scroll into view only when the reader was at the bottom; else a button "Có mục mới" goes there.

States and reasons:

- **AC216.** `going` reads "Đang ghi", `incomplete` "Bản ghi không đầy đủ: một phần không được ghi hoặc đã hỏng". `kept` adds nothing. A record with no entry reads "Chưa có gì được ghi". A state the app does not know reads "Trạng thái app này chưa biết" and is not read again.
- **AC217.** `none` reads by the table below, an unknown word as "Không có bản ghi". Check: a `.check.ts`.

| Reason | Text |
| ------ | ---- |
| `not_headless` | Chỉ lần chạy không có terminal mới có bản ghi |
| `older` | Host chưa lưu bản ghi khi lần chạy này bắt đầu |
| `off` | Lưu bản ghi đang tắt khi lần chạy này bắt đầu |
| `runtime` | Loại agent này không đưa ra bản ghi |
| `secrets_unread` | Host không đọc được kho khóa nên không lưu, để không ghi lộ khóa. Lần chạy này không lấy lại được. Cho các lần sau: xem "Nơi lưu token" trong Cài đặt › Agent, rồi khởi động lại host nếu vẫn vậy |
| `write_failed` | Host không ghi được bản ghi (đĩa đầy, hoặc thư mục không ghi được) |
| `removed` | Bản ghi đã bị xóa: quá 30 ngày, hết chỗ, đã tắt lưu, hoặc lần chạy quy trình đã bị xóa |

- **AC218.** When a later read answers `none` or `not_found`, what was shown is cleared and the reason shows ("Lần chạy này không còn" for `not_found`).
- **AC219.** A read that fails keeps what is shown, shows the host's words and a "Thử lại"; nothing is read again until it is pressed. A host that has not accepted this Desktop shows its words once.

Text is data, and no proof:

- **AC220.** An entry whose text, tool name, outcome or sub-agent mark holds an HTML tag, a Markdown link, an address, a colour sequence, a direction-override character and `$(…)` shows those characters as written, control and direction characters as visible codes. The dialog holds no link and no image.
- **AC221.** Nothing from a record goes into a command's arguments, the app's storage, its log or a message outside the dialog. Check: a `.check.ts` scan of the new files.
- **AC222.** Every record shows "Bản ghi là những gì host nhận từ agent, không phải bằng chứng." When the lần chạy ran unfenced it adds "Lần chạy này không có hàng rào: nó có thể đã sửa hoặc xóa bản ghi." When the app cannot read whether it was fenced, it adds nothing.

The switch:

- **AC223.** The card shows, for the host picked, "Lưu bản ghi lần chạy", on or off as the host answered, read when the card opens and the host changes. Under it: "Khi bật, lời của agent, lệnh công cụ và kết quả được lưu trên host này, tối đa 30 ngày và 200 MiB. Bí mật ikeTerm biết hoặc nhận ra được lọc; mã nguồn thì không."
- **AC224.** On a host that does not fence now, the row adds "Host này không có hàng rào: một lần chạy có thể đọc, sửa, xóa mọi bản ghi trên host."
- **AC225.** Turning it off first asks: "Tắt và xóa mọi bản ghi đang lưu trên {host}? Lần chạy đang đi cũng mất bản ghi. Bật lại không lấy lại được. Bản ghi riêng của Claude Code, kết quả cuối của lần chạy và bản sao lưu vẫn còn: nếu lộ khóa, hãy thay khóa ở nơi cấp.", answers "Không" and "Tắt và xóa". Enter, Esc and "Không" send nothing; confirmed, one `keep: false` goes and the switch cannot be pressed until the answer comes.
- **AC226.** An answer with `left` shows "Đã tắt, nhưng chưa chắc mọi bản ghi đã bị xóa.", with no number; one without it reads "Đã tắt và xóa các bản ghi." While the switch is off, "Xóa lại" sends `keep: false` again, without a question.
- **AC227.** Turning it on sends `keep: true` without a question. The switch always shows the `keep` last answered; a failed read or save shows the host's words and never an assumed value.

Versions, hosts, words:

- **AC228.** On a host without the cap no "Bản ghi" button shows, no read is sent, and the row is off with "Host này chưa lưu bản ghi. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới."
- **AC229.** From "Task", "Quy trình" and the card, a remote host's id is sent. A host that is not connected shows the error; the Việc page reads this machine.
- **AC230.** The first time this machine's host answers that it has records and keeps them, one notice shows: "ikeTerm giờ lưu bản ghi các lần chạy không có terminal trên máy này." with "Mở Cài đặt" and "Đã hiểu"; after either it does not come back.
- **AC231.** The button, the folds, the switch and the question are reached and pressed with the keyboard alone; closing the dialog returns the focus to the button.
- **AC232.** With the app in English every new text is English; the record's own text is not translated.
- **AC233.** The step changes no file under `src-tauri/`. Check: `git diff --name-only` of the step's commits.
- **AC234 (manual, QA round).** On the real app on macOS, Windows and Linux (`--model claude-haiku-5-5`): a record is read while its lần chạy goes; turning records off removes the files from the folder; on Windows the sentences of AC222 and AC224 show.

### 4G.5 Cost and versions

While a going record is open, one read every 3 s; nothing otherwise. Size M: more than the S of section 3, for the steps of AC204. No store or wire change.

May change: `src/`, `e2e/`, `e2e-real/` (`session.ts`, `tasks.spec.ts`; `org.spec.ts` needs no change, 4G.9), the flow page and its FRD, `docs/design/` (the `NO_UI` row of `FR-H21` goes), `src/lib/en.ts`, and `.check.ts` pins on the commands of the screens touched (`agentBoard.check.ts`; `viecText.check.ts`, which already refuses links and raw HTML in the Việc page's files).

### 4G.6 Out of scope

Search, copy buttons, export or download; a record on Home; records from the Việc page of a remote host; showing which lần chạy have a record before opening; naming the step on a row of the Việc page's "Lần chạy" (the dialog names it); the size of what is kept; removing one record; bot and phone reading (V7); changing Claude Code's own record.

### 4G.7 Risks

| Risk | Control |
| ---- | ------- |
| An agent's words act in the app | plain text only (AC220), nothing leaves the dialog (AC221) |
| A record is trusted as proof | said on every record (AC222) |
| The owner thinks "off" erased a leaked secret | the question says it did not (AC225) |
| The switch is on and nothing is recorded | `secrets_unread` says where to look (AC217) |
| Reading a going record costs a busy laptop | 3 s, only while open and visible, only the new entries (AC214) |

### 4G.8 Questions (answered)

**Q33. Where can a record be opened?**
- (a) Wherever you see the lần chạy: the Việc page, "Task", and each step of a Plan and of "Quy trình". **Recommended:** "Task" hides step runs, so a workflow with no Việc would be recorded and never readable.
- (b) The Việc page and "Task" only. Smaller (AC204 drops). Steps are readable only when the work is attached to a Việc.
- (c) The Việc page only. Smallest; this machine only, and only work attached to a Việc.

**Q34. A lần chạy is still going: how do new entries arrive?**
- (a) By themselves every 3 seconds while the record is open. **Recommended:** you can watch and stop it.
- (b) Only when you press "Cập nhật". Nothing is read unasked (AC214 and AC215 change).

**Q35. Records are on by default. How do you learn of it?**
- (a) One notice after the update, with a way to Settings. **Recommended:** the app starts keeping your agents' output; you should not find out later.
- (b) Only the row in Settings and the release notes (AC230 drops).

**Answers (PM, 2026-12-24): (a) for Q33, Q34 and Q35.** They change no criterion.

### 4G.9 Design of V3-7

Written 2026-12-24 by reading the code at `6a610cba`. Nothing was run.

**What the code says about the criteria**

| Criterion | Found |
| --------- | ----- |
| AC203 | The Việc page has `mode` on each lần chạy (`viec.ts:87`). "Task" drops it: `ExecutionLine` (`hostTasks.ts:46`) gains it. A lần chạy with no `mode` is a terminal one (`tasks.ts:146`) |
| AC204 | `ChainStep.task`, `Step.task` and `RunStep.task` are there. **`RunStep.task` is the Task of the stage's current round only, and the fixer of a fix loop is no step of the screen** (`workflows.ts:13`, `engine.rs:36`): see Known limits |
| AC206, AC210, AC216, AC217 | A word this app does not know never reaches the page: the Tauri forward reads the answer into closed enums (`host_proto/transcripts.rs:7-91`), and a new word fails the whole answer as `no_host` with the parser's sentence (`host/client.rs:248`, `pty_host.rs:120`). Nothing false shows, the record is only unreadable. The page keeps its fallbacks, tested on the mock |
| AC210, AC214 | A gap counts only what lies after the number asked for (`host/transcript.rs:374`), so a reader who watched a full record is never told that entries they still see are missing |
| AC214 | `usePoll` does not fit: it goes on while the window is hidden, five times slower, and ticks on each focus (`tracking.ts:31-37`). `createPoller` (`viecPoll.ts:262`) does: one run at a time, the next after the end of the last, nothing while hidden |
| AC219 | The two record commands reject with `{ code, message }`, `task_get` with a string. `asHostError` reads both; `String(e)` would show "[object Object]" |
| AC219 | A host that does not answer is given up after 20 s with "no answer from the host" (`client.rs:221-235`); the link is not marked lost |
| AC220 | `oneLine` (`home.ts:218`) and `cleanText` (`viecGive.ts:75`) take such characters away. Showing them needs a new function |
| AC223 | The switch says what is set, not that records are made: on a host that cannot read its key store it is on and nothing is kept (`secrets_unread`). The sentence "được lưu trên host này" would then be false, so AC223 now begins with "Khi bật," |
| AC225 | `confirmDialog` fits as it is: "Không" takes the focus, Esc and a click outside answer no |
| AC228 | `host_status.transcripts` speaks of this machine only. `host_transcript_keep` with no `keep` answers for any host, and is refused as `host_too_old` before a frame |
| AC229 | `core_for` connects a remote host that is not connected. A timed read must not do that |
| AC230 | A toast has one button, leaves by itself, and is pushed out by the fifth one after it (`toast.ts:8-10`, `:34`) |
| 4G.5 | `org.spec.ts:372-487` needs no change: the Bảng agent gains no call |

**Where 4F does not fit the screen, and what it would cost**

No host change is proposed. The screen says nothing false without one, and AC233 holds.

| Point | Without a host change | Price of one, if wanted later |
| ----- | --------------------- | ----------------------------- |
| A step has no lần chạy id, the Việc page no fence mark | one `task_get` when the dialog opens | none needed |
| The switch does not say that nothing is being kept | "Khi bật," in AC223; the row "Nơi lưu token" of the same card shows a locked key store; each record says `secrets_unread` | S: one optional field of the answer of `transcript.keep`, its test, both Rust reviews again |
| A record with a word from a newer host fails whole | the dialog shows the error | S: `#[serde(other)]` on four enums. The step that adds a word has to bring it |
| Fixers and earlier rounds of a fix loop are not on "Quy trình" | Known limits | S to M: `wfrun.get` lists the Tasks of every round, and the screen shows them |
| `removed` does not say which cause | the sentence names all four, which is true | S and a store step. Not worth it |

**Decisions**

**D1. One dialog, `RunRecord`, held by the screen it opens from.** The Việc page, "Task" and "Quy trình" each keep `record: RecordAt | null` beside their other dialogs (`TaskReviewDialog`, `LinkDialog`) and render `<RunRecord …/>` last.

| Option | Why not |
| ------ | ------- |
| A button component that owns its dialog | The row can go while the owner reads: a fix loop gives the step a new Task, a lost connection replaces the whole list of "Task". The dialog would switch to another record or vanish |
| One dialog at the root of the app with a store | A third way to open a dialog, and one more place that could show it over the wrong screen |

**D2. One pure lib, `src/lib/transcript.ts`, one hook file, `src/lib/useTranscript.ts`.** The lib has the types, the tolerant fill, the round of pages, the joining and the words, as `places.ts` has them for the queue. It takes `fetch` as an argument, so node runs the paging.

**D3. Text is made safe once, in the fill.** `fillPage` puts every string an agent can choose (`text`, `tail`, `tool`, `outcome`) through `visible`. No component gets the raw text, so none can forget. The words of a refusal go through `visible` too, in the dialog and in the row of the switch, and stay a text child: a remote host chooses them, and a parser's sentence can quote a value.

| Option | Why not |
| ------ | ------- |
| `visible` where a text is drawn | Eight places, and the ninth forgets it |
| Codes as spans in another colour | One element for each character: 1 MiB of colour sequences would be a hundred thousand elements. An agent can type `⟨U+202E⟩` itself, but that text does nothing |

**D4. A long record is plain rows, with what is folded not in the page.**

| Option | |
| ------ | - |
| (a) Memoised rows, only added to; the body of a fold is made when it is opened **(chosen)** | A record is at most 1 MiB and three pages. A measured run of 5 tool calls was about 20 KB (4F.2), so a full record is some hundreds of rows |
| (b) A list that draws only the visible rows | A new dependency or much code; the rows are of unequal height, and finding and selecting text break |
| (c) The newest rows and a button for more | Against AC213 |

A record made of the smallest entries has about 14,000 rows. It must open and stay usable, and is tested by structure, not by the clock. If it is slow in the Dev app, the row gets `[content-visibility:auto]` and `[contain-intrinsic-size:auto_2rem]`: that is the whole change. It is not used from the start, because `src/` uses it nowhere and it makes the height of the list a guess, which AC215 needs.

**D5. The dialog learns the lần chạy and the fence from `task_get`, at the same time as it reads the record.** Opened from a lần chạy, both go out together. Opened from a step, the record waits for `task_get`. A failed `task_get` is shown only where nothing can be read without it (a step); else the title is the Task's id, and only the record's own error shows (AC219: once).

**D6. Whether a host has records is asked with `host_transcript_keep`, for this machine as for a remote one.** Once for each screen, host and connection. One way for all hosts, and a host that refuses this Desktop is told apart from one without the cap: its button stays and the dialog shows the host's words. *Dropped:* `host_status` for this machine and the question for the others: two ways to one answer. The question reads the setting, never a record, so AC204 and AC228 hold. Only the notice looks at `host_status.transcripts` first: the app reads that status anyway, and an old host then gets no call at each start.

**D7. A timed read never connects a host.** For a remote host each timed round asks `hosts_connected` first, as `useHome.ts:79` does. A host that is not there ends the reading with "{name}: chưa nối". Opening the dialog and "Thử lại" are presses and may connect.

**D8. The notice is a card of its own beside the update card**, `RecordsNotice`, given to `Toaster` as its child.

| Option | Why not |
| ------ | ------- |
| A toast | It has one button, leaves by itself and can be pushed out: a second button, a life without end and a rule for the limit would go into the shared file for one use |
| `confirmDialog` | It takes the focus at the start of the app, while the owner types into a terminal; Enter would answer it unread |

It is remembered in `localStorage` as `iketerm.recordsTold`, like `iketerm.viecSeen`, for this Desktop and not for each host: the notice speaks of this machine.

| Case | What happens |
| ---- | ------------ |
| This machine's host is down or too old, or refuses this Desktop | no notice, nothing remembered; asked again when the host has changed (`hostEpoch`) or the app starts |
| The switch is off | the same. When the owner turns it on or off in the card, that counts as told: they know |
| No headless lần chạy yet, a new install included | **it shows.** AC230 asks only whether the host keeps records. Waiting for the first one would tell the owner after something was kept, and needs one more read |
| The owner closes the app without pressing | it shows again next time |

**D9. The row of the switch stands by itself.** It shows also when `sandbox_get` failed, unlike the row of the limit: the owner must be able to turn records off on a host whose fence cannot be read. The price is that a host that is down shows its words twice in the card.

**Contract: `src/lib/transcript.ts`** (pure; imports `Tr`, `oneLine` of `./home.ts`, `OUTCOME` of `./hostTasks.ts`, `asHostError` of `./viec.ts`, types)

```ts
export type TranscriptEntry = {
  n: number; at: string;
  /** text, call, result, denied, gap, end; any other word is a kind this app does not know. */
  kind: string;
  /** Said by a sub-agent. The id itself is not shown. */
  sub?: string;
  text?: string; left?: number; tail?: string; tool?: string; call?: string;
  error?: true; why?: string; count?: number; outcome?: string; exitCode?: number;
};
export type TranscriptPage = { state: string; reason?: string; entries: TranscriptEntry[]; next?: number };
export type Row = { entry: TranscriptEntry; result?: TranscriptEntry };

/** Control, format and line-separator characters as `⟨U+001B⟩`; a line break (`\r\n` too), a tab and the two joiners U+200C and U+200D stay. */
export function visible(text: string): string;
/** The answer of host_transcript_get, every agent's string through `visible`. An entry whose `n` is no number above `after` and the one before is dropped. No `state`: throws a HostError. */
export function fillPage(answer: unknown, after: number): TranscriptPage;
/** One round: pages from `after` until there is no `next`. `take` gets each page. `live` is asked before each call and before each `take`: false ends the round.
 *  A `next` that does not go up, or a ninth page, throws a HostError with the words of a record that cannot be read. */
export function readRound(o: { fetch: (after: number) => Promise<unknown>; after: number; take: (p: TranscriptPage) => void; live: () => boolean }): Promise<void>;
/** A result goes under the first call with its `call` id that has none; else it is a row of its own. The order of the calls is the order read. */
export function rowsOf(entries: TranscriptEntry[]): Row[];
/** One line of a text, made from its first 500 characters. */
export function firstLine(text: string | undefined): string;
/** The headless ones, newest first. */
export function recorded(executions: Pick<Execution, "id" | "attempt" | "mode" | "fenced">[]): typeof executions;
export function stateWord(tr: Tr, state: string): string;   // AC216; "" for kept and none
export function reasonWord(tr: Tr, reason?: string): string; // AC217
export function gapWord(tr: Tr, e: TranscriptEntry): string; // AC210
export function endWord(tr: Tr, e: TranscriptEntry): string; // AC211
```

- `visible` covers `\p{Cc}`, `\p{Cf}`, `\p{Default_Ignorable_Code_Point}`, U+2800, U+2028 and U+2029; the two joiners and U+FE0F stay. `cleanText`'s list misses U+061C and the tag characters.
- The words are looked up in a `Map`, as in `places.ts:70`: a word of the host is never a property name.
- `endWord` uses the words of "Task" (`OUTCOME` of `hostTasks.ts:57`, now exported): "Kết thúc: hỏng · mã thoát 1". `STATE_WORD` of the Việc page imports through `@/` and does not run under node. An outcome not in the table shows as text.
- Sizes: `sizeText` of `preview.ts:129`, used by the component.

**Contract: `src/lib/useTranscript.ts`** (the only new file that calls the host for a record; no storage, no log)

```ts
/** The setting of a host; sends no `keep` key. */
export function readKeep(hostId: string): Promise<{ keep: boolean }>;
/** Sets it. The only place in `src/` that sends `keep`. */
export function writeKeep(hostId: string, keep: boolean): Promise<{ keep: boolean; left: boolean }>;

/** Whether this host has records (the cap, on or off). One `host_transcript_keep { hostId? }` for each host and `stamp`, only while `on`. False before the answer, for host_too_old and for no_host;
 *  any other refusal is true. While `on` is false the last answer of this host stays. */
export function useHasRecords(hostId: string, on: boolean, stamp: number): boolean;

/** The Task of the dialog, read once (`task_get`). */
export function useRecordTask(hostId: string, task: string): { task: Task | null; executions: Execution[]; error: string | null; done: boolean; retry: () => void };

export type Reading = {
  /** Null before the first answer. */
  state: string | null; reason?: string; entries: TranscriptEntry[];
  /** The host's words; nothing is read until `retry`. */
  error: string | null;
};
/** Reads the record of one lần chạy; `execution` null reads nothing. Key the component by the execution. */
export function useTranscript(at: { hostId: string; hostName: string; execution: string | null }): Reading & { retry: () => void };
```

- An answer of either whose `keep` is no boolean is an error, never a value. Two calls of `readKeep` are two reads: they share no call that is out.
- `useTranscript` is one `createPoller({ every: 3000, run })`; `run` is one `readRound` after the `n` of the last entry held. Its `live` is: not stopped, and the window is visible. It does not look at `flags.stale`: entries are only added, and an answer that a `show` overtook is still right.
- A reading holds at most 50,000 entries; one more ends it as a record that cannot be read (a hostile host could else answer `going` with new entries for ever and freeze the page). What is shown stays.
- A failed first round does not count as the first round: after "Thử lại" the pages move no reader.
- A round that ends with another state than `going` stops the poller. So does an error: `retry` starts a new one, which goes on after the last `n`.
- Each call goes through `createFlights`, keyed by host, execution and `after`: StrictMode's second effect, or a dialog closed and opened at once, share the call that is out.
- `none` and `not_found` clear the entries. `not_found` reads "Lần chạy này không còn" and is no error.
- Hidden: the timer is cleared, and a round of several pages ends after the page that is out. Shown again: it reads at once.

**Contract: `src/components/RunRecord.tsx`**

```ts
export type RecordAt = { hostId: string; hostName: string; task: string; /** None: the newest headless one of the Task (a step). */ execution?: string; back: HTMLElement | null };
export function RunRecord(p: RecordAt & { onClose: () => void }): JSX.Element;
/** The button "Bản ghi" of a row; `what` names the row for a screen reader ("Lần 2", the step's title, the Role). */
export function RecordButton(p: { what: string; id: string; onOpen: (el: HTMLElement) => void }): JSX.Element;
```

The shared `Dialog`, `max-h-[90vh] sm:max-w-3xl`, with `focusBack(back)`. Only the dialog scrolls; the folds have no scroll of their own.

| Test id | What |
| ------- | ---- |
| `run-record` | the dialog. Title "Bản ghi · {title}" (`oneLine(visible(title))`, else the Task's id). Under it "Lần {n} · {host}", or only the host where the picker names the run |
| `run-record-pick` | `PickSelect` with "Lần {n}", only with two or more headless lần chạy; another choice is a new reading (`key`) |
| `run-record-state` | "Đang đọc…" before the first answer, then the word of AC216 |
| `run-record-note` | the sentences of AC212 and AC222, on every record and every state |
| `run-record-unfenced` | a warning `Alert`, when `fenced === false` of this lần chạy |
| `run-record-row` | one `li`, with `data-kind`; indented with "Tác tử phụ" when `sub` is there |
| `run-record-none` | the reason, "Lần chạy này không còn", "Bước này chưa có lần chạy có bản ghi", or "Chưa có gì được ghi" |
| `run-record-error` | `role="alert"`: the host's words and "Thử lại" |
| `run-record-new` | "Có mục mới", in the footer beside "Đóng" |
| `run-record-{id}` | the button of a row, `id` being the lần chạy's or the step's Task |

- A call row: a fold with the tool and `firstLine` of the input; under it a fold with `firstLine` of the result, "Lỗi" in the state colour when it is one, and the text of AC207 when there is none. A closed fold is one plain `Button` with `aria-expanded`; its body, a `CodeBlock`, is made when it is opened. Not `Collapsible`: a full record would mount thousands of them for nothing.
- The agent's words: a paragraph, `whitespace-pre-wrap` and `break-words`. `left` stands between the two parts as its own line. No Markdown, no link, no `title` or `aria-label` made of a record's text.
- The tool name and a first line stand in `<bdi>`, so letters written right to left cannot move the words beside them.
- A row is `memo` over its two entries: a new page draws only the new rows, and the call whose result came.
- At the bottom: within 48 px of the end of the dialog's scroll box. The first round never moves the reader and never shows "Có mục mới". Pressing it goes to the end and takes it away; so does scrolling there.

**Contract: the three screens**

| Screen | Change |
| ------ | ------ |
| `ViecDetail.tsx` | `useHasRecords(LOCAL_HOST, caps === "ready", useGen())`. The button on a lần chạy with `mode === "headless"` (`:477`), and on a step of a Plan with a `task` (`:503`). The lần chạy quy trình there show stages without steps: no button |
| `HostTasksView.tsx` | `useHasRecords(w.hostId, w.connected, epoch)`. The button on a headless lần chạy (`:284`) and on a step of `PlanCard`, which gains `onRecord?: (task: string, el: HTMLElement) => void`, absent on a host without records |
| `WorkflowRunsView.tsx` | `useHasRecords(run?.hostId ?? LOCAL_HOST, that host is connected, epoch)`, above the early returns. The button on a step with a `task` (`:188`) |
| `hostTasks.ts` | `ExecutionLine` gains `mode?`; `OUTCOME` is exported |

**Contract: Settings** (`src/components/settings/RecordKeepRow.tsx`)

`export function RecordKeepRow({ hostId, hostName, unfenced }: { hostId: string; hostName: string; unfenced: boolean })`, in `SandboxCard` after the row of the limit, keyed by the host, always there. `unfenced` is `answered === hostId && !!why`, so a fence that was not read adds nothing.

| Test id | What |
| ------- | ---- |
| `record-keep` | the `Switch`: the `keep` last answered; disabled on a host without the cap and while a call is out. Before the first answer there is none ("Đang đọc…" stands there): an off switch would be an assumed value (AC227) |
| `record-keep-open` | the sentence of AC224 |
| `record-keep-said` | `role="status"`: a sentence of AC226, only after an "off" of this visit |
| `record-keep-again` | "Xóa lại", while `keep` is false |
| `record-keep-error` | `role="alert"`: the host's words; after a failed first read "Thử lại" beside them, which only reads |

- It reads with `readKeep` and writes with `writeKeep(hostId, true)` or `writeKeep(hostId, false)`, always a literal. They are two functions, so neither can turn into the other by a missing value.
- After a refused or unanswered write the setting is read once more, and the error stays: the host may have done it.
- Every button is `type="button"`: the Settings page is one `<form>`. After the answer the focus goes back to the switch if the press took it from there.
- An answered **write** for this machine, on or off, calls `markRecordsTold()`: who pressed the switch knows, and after an "off" the notice would be false. The row's first reading never does: opening the card before the notice showed must not use it up.

**Contract: the notice** (`src/components/RecordsNotice.tsx`)

`export function RecordsNotice({ ask, epoch, onOpen }: { ask: boolean; epoch: number; onOpen: () => void })` and `export function markRecordsTold(): void`.

- `App.tsx`: the read of `host_status` that is there (`:1146`) also keeps `s.transcripts === true`; `<Toaster><RecordsNotice ask={…} epoch={hostEpoch} onOpen={() => openSettings("agent")} /></Toaster>`. `HostStatus` in `types.ts` gains `transcripts?: boolean | null`; `Toaster` draws its children under `UpdateCard`.
- Not told and `ask`: one `readKeep` for each `epoch`, not for each focus. `keep: true` shows the card, `data-testid="records-notice"`, `role="status"`, a `Floating` like the update card. A failed read shows nothing. When the answer arrives the flag is read again: told in the meantime, the card does not show.
- Under the sentence of AC230 one quiet line, "Cài đặt › Agent › Lưu bản ghi lần chạy": the section is long, and "Mở Cài đặt" opens it at its start.
- It takes no focus. "Mở Cài đặt" and "Đã hiểu" both remember it.

**English** (`en.ts`), new keys. The engineer checks each against the file first; "Đang đọc…", "Thử lại", "Lỗi", "Không", "Đóng", "Máy này", "Lần {n}", "{name}: chưa nối", "xong", "hỏng", "đã hủy" and "chạm giới hạn" are there.

| Vietnamese | English |
| ---------- | ------- |
| Bản ghi | Record |
| Bản ghi · {title} | Record · {title} |
| Bước này chưa có lần chạy có bản ghi | This step has no run with a record yet |
| Bị từ chối: {tool} | Refused: {tool} |
| Mục app này chưa đọc được | An entry this app cannot read yet |
| Chưa có kết quả | No result yet |
| Bản ghi không có kết quả | The record has no result |
| Đã bỏ {size} ở giữa | {size} left out in the middle |
| Tác tử phụ | Sub-agent |
| Thiếu {count} tin: agent nói nhanh hơn host kịp ghi | {count} messages are missing: the agent spoke faster than the host could write |
| Đã bỏ {count} mục ở giữa vì bản ghi đầy | {count} entries in the middle were left out because the record is full |
| Một tin quá lớn không được lưu | One message was too large to keep |
| {count} hình ảnh không được lưu | {count} pictures were not kept |
| Thiếu {count} mục, không rõ vì sao | {count} entries are missing, cause unknown |
| Kết thúc: {outcome} | Ended: {outcome} |
| mã thoát {code} | exit code {code} |
| `***` là chỗ bộ lọc đã xóa. Lời nhắc và suy nghĩ của agent không nằm trong bản ghi. | `***` is where the filter removed something. The prompt and the agent's thinking are not in the record. |
| Bản ghi là những gì host nhận từ agent, không phải bằng chứng. | The record is what the host received from the agent. It is not proof. |
| Lần chạy này không có hàng rào: nó có thể đã sửa hoặc xóa bản ghi. | This run had no fence: it may have changed or removed the record. |
| Có mục mới | New entries |
| Đang ghi | Recording |
| Bản ghi không đầy đủ: một phần không được ghi hoặc đã hỏng | Incomplete record: a part was not written or is damaged |
| Chưa có gì được ghi | Nothing recorded yet |
| Trạng thái app này chưa biết | A state this app does not know |
| Không có bản ghi | No record |
| Chỉ lần chạy không có terminal mới có bản ghi | Only a run without a terminal has a record |
| Host chưa lưu bản ghi khi lần chạy này bắt đầu | The host did not keep records when this run started |
| Lưu bản ghi đang tắt khi lần chạy này bắt đầu | Keeping records was off when this run started |
| Loại agent này không đưa ra bản ghi | This kind of agent gives no record |
| Host không đọc được kho khóa nên không lưu, … (AC217) | The host could not read the key store, so it kept nothing, to avoid writing a key. This run's record cannot be recovered. For later runs: see "Token storage" in Settings › Agent, then restart the host if it stays so |
| Host không ghi được bản ghi (đĩa đầy, hoặc thư mục không ghi được) | The host could not write the record (the disk is full, or the folder cannot be written) |
| Bản ghi đã bị xóa: quá 30 ngày, hết chỗ, đã tắt lưu, hoặc lần chạy quy trình đã bị xóa | The record was removed: over 30 days old, no room left, records turned off, or its workflow run deleted |
| Lần chạy này không còn | This run is gone |
| Host gửi một bản ghi app này không đọc được | The host sent a record this app cannot read |
| Lưu bản ghi lần chạy | Keep records of runs |
| Khi bật, lời của agent, … (AC223) | When on, the agent's words, tool commands and results are kept on this host, at most 30 days and 200 MiB. Secrets that ikeTerm knows or recognises are filtered out; source code is not. |
| Host này không có hàng rào: một lần chạy có thể đọc, sửa, xóa mọi bản ghi trên host. | This host has no fence: a run can read, change and remove every record on it. |
| Tắt và xóa mọi bản ghi đang lưu trên {host}? … (AC225) | Turn off and remove every record kept on {host}? Runs that are going lose theirs too. Turning it on again brings nothing back. Claude Code's own record, the final result of a run and backups stay: if a key leaked, replace it where it was issued. |
| Tắt và xóa | Turn off and remove |
| Đã tắt, nhưng chưa chắc mọi bản ghi đã bị xóa. | Turned off, but not every record is sure to be removed. |
| Đã tắt và xóa các bản ghi. | Turned off, and the records were removed. |
| Xóa lại | Remove again |
| Host này chưa lưu bản ghi. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới. | This host keeps no records yet. Stop its terminals and open ikeTerm again to use the new host. |
| ikeTerm giờ lưu bản ghi các lần chạy không có terminal trên máy này. | ikeTerm now keeps a record of the runs without a terminal on this machine. |
| Cài đặt › Agent › Lưu bản ghi lần chạy | Settings › Agent › Keep records of runs |
| Mở Cài đặt | Open Settings |
| Đã hiểu | Got it |

"Token storage" is the name `en.ts` already has for "Nơi lưu token" (`:2993`).

**Contract: the mock (`e2e/mock.ts`)**

```ts
/** V3-7: the records of each host, "local" or a host id. No entry: a host without the cap, as every test before V3-7. */
records?: Record<string, {
  keep?: boolean; // absent: true
  left?: number;  // what "off" answers beside `keep`
  error?: { code: string; message: string }; // how both commands refuse
  runs?: Record<string, { state: string; reason?: string; entries?: any[]; page?: number }>; // by lần chạy; `page`: entries on a page
}>;
```

| Command | Answer |
| ------- | ------ |
| `host_transcript_get` | a copy of the entries with `n` above `after`, at most `page`, `next` when there are more; `none` has no entries. Unknown lần chạy: `not_found` "không có lần chạy này" |
| `host_transcript_keep` | no `keep`: the setting. `true`: sets it. `false`: sets it, turns every run to `none`, `removed`, and answers `left` when the entry has one. Any other value throws `invalid_args` |
| Both | `no_host` while `hostDown` (this machine), `host_too_old` with no entry or with `hostOld`. Slow and unanswered calls use `hostFault` |
| `host_status` | `transcripts`: whether `local` has an entry; as the other caps, null under `hostDown` and false under `hostOld` |

**Races, and what holds each**

| Race | What holds it |
| ---- | ------------- |
| The dialog is closed, or another lần chạy picked, while a page is out | the poller is stopped and `live` is false: the answer is dropped |
| Records are turned off while one is read | the next answer is `none`, `removed`: the entries are cleared (AC218) |
| The run ends between two reads | the state stays `going` until the host has written the end, up to about 45 s; the reading goes on until then |
| A step gets a new Task, or the list is replaced, under an open dialog | D1: the dialog keeps what it was opened with |
| A remote host drops while a record is open | D7: the next round finds it gone and says so; what was read stays |
| The card changes host while "off" is out | the row is keyed by the host: the answer is dropped, and the next visit reads the setting. "Xóa lại" is there while it is off |
| Another Desktop changes the setting | the row shows it at the next opening of the card |
| Two hosts with the same lần chạy or Task id | the reading, the flights and the title carry the host |

**Tests that pin today's behaviour**

| Where | Change |
| ----- | ------ |
| `src/lib/viecText.check.ts:94` | `RunRecord.tsx`, `useTranscript.ts` and `RecordsNotice.tsx` join the scan with the markup rules |
| `src/lib/workflowUses.check.ts:531` | `ViecDetail.tsx` is a "mount" file: it may import the dialog and the hook but not call the host itself. Run the check |
| `package.json:14` | `transcript.check.ts` in `check` |
| `e2e/board.ts:147`, `:167` | `FAMILY` gains `transcript`, and nothing joins `BOARD_READS`: the board and its dialogs read no record |
| `e2e/capture-design-host.spec.ts:20`, `capture-design-automatic-stop.spec.ts`, `capture-design-settings.spec.ts` (its `settings.agent*` and `settings.terminal-images` frames show the card) | `records: { local: {} }` and `iketerm.recordsTold` set: otherwise each frame of the card shows the row of an old host, or the notice in its corner |
| `e2e-real/session.ts:113` | `openApp` sets `iketerm.recordsTold` and presses "Đã hiểu" where the card already shows. The real host has the cap, so the card would lie over the corner of the window in every spec |

These hold: `hostTasks.check.ts:76-95` picks fields by name; `home.check.ts` and `agentBoard.check.ts` scan files this step does not touch; the mock has no `records` unless a test sets it.

**Tasks**

**D0. Draft.** Owner: the EM, before the build; nobody waits for an approval. Tier: standard. Security flag: no. Files: `docs/ui-sandbox/2026-12-24-run-record.html` and its line in `docs/ui-sandbox/README.md`. It shows, in the tokens of the design system: a finished record with each kind of entry, an open and a closed fold, a sub-agent and each gap; a going one with "Có mục mới"; `none` with the longest reason; an unfenced one; the error with "Thử lại"; the picker; the rows of the three screens with the button; the row of the switch on, off with "Xóa lại", unfenced, and on an old host; the question; the notice beside the update card; the dialog at 700 px.

**F1. The Desktop.** Owner `frontend-engineer`. Tier: critical (untrusted text, and a switch that deletes on a remote host). Security flag: **yes**. Covers AC203 to AC233.

- Files: `src/lib/transcript.ts` and `transcript.check.ts` (new), `src/lib/useTranscript.ts` (new), `hostTasks.ts`, `hostTasks.check.ts`, `viecText.check.ts`, `en.ts`; `src/types.ts`; `src/App.tsx`; `src/components/RunRecord.tsx`, `RecordsNotice.tsx`, `settings/RecordKeepRow.tsx` (new), `Toaster.tsx`, `SandboxGuard.tsx`, `HostTasksView.tsx`, `WorkflowRunsView.tsx`, `viec/ViecDetail.tsx`; `package.json`.
- Order: `transcript.ts` with its check (commit 1); then the hook, the dialog, the three screens, the switch and the notice (commit 2).
- `transcript.check.ts`: the two tables of AC210 and AC217, each row and an unknown word; AC211 with 0, 1 and no exit code; AC216; `visible` with a colour sequence, U+202E, U+2066, U+061C, U+200B, a tag character, NUL, `\r\n`, a lone `\r`, a tab, an emoji with a joiner; `fillPage` puts all four strings through it, drops an `n` that does not go up and keeps an unknown kind; `readRound` with three pages, one call at a time, a `next` that stands still, nine pages, `live` false between two pages and before `take`; `rowsOf` with parallel calls, two results for one call, a result with no call; a sentence with no line in `en.ts` fails.
- The scan of AC221, in the same file, over `RunRecord.tsx`, `useTranscript.ts` and `transcript.ts`: no `console`, `localStorage`, `sessionStorage`, `clipboard`, `toast`, `confirmDialog`, `document.title`, event dispatch or `emit`. `invoke` stands only in `useTranscript.ts`, with the literals `task_get`, `host_transcript_get`, `host_transcript_keep` and `hosts_connected`. A `keep` key goes out only in `writeKeep`; `writeKeep` is named only there and in `RecordKeepRow.tsx`, over all of `src/`. A self-test for each rule.
- Checks: `npx tsc --noEmit`; the checks of `transcript`, `hostTasks`, `viecText`, `workflowUses`, `agentBoard`, `home`, `i18n`; prettier through `rtk proxy`; `npm run lint`.

**Q1. Mock, tests, frames, the real test.** Owner `qa-engineer`, at the same time as F1, from the contracts above. Tier: standard. Security flag: no, mock data only; no real secret in a fixture.

- Files: `e2e/mock.ts`, `board.ts`, `run-record.spec.ts` (new), `capture-design-host.spec.ts`, `capture-design-agents-host.spec.ts`, `capture-design-automatic-stop.spec.ts`, `capture-design-settings.spec.ts`; `e2e-real/session.ts`, `e2e-real/tasks.spec.ts`.
- The mock and `board.ts` come first: green on today's app (commit 1).
- Beyond the obvious: AC204, no `task_get` and no `host_transcript_get` before the press, and a step whose Task changes under the open dialog; AC213, the second call only after the first answer; AC214 with the clock of the test, hidden and shown again, ended by `kept`, and 30 s after closing with no call; AC215, the first round of a long record moves nothing; AC218 with `none` and with `not_found`; AC219, an error on the second page keeps the first and "Thử lại" asks after its last `n`; AC220, the dialog holds no `a`, `img` or `iframe` and `window` got no new property; AC225, Enter right after the question opens; AC226, "Xóa lại" asks nothing; AC227, a write that never answers; AC229, a remote host that drops while a record is open: no `host_transcript_get` after `hosts_connected` leaves it out; AC230, each case of the table in D8, and pressing "Mở Cài đặt"; AC231 from the button to a fold and back; AC232, "[object Object]" nowhere and a Vietnamese text of the record unchanged.
- The long record: 14,000 entries on three pages. All rows are there, no body of a closed fold is in the page, and a tick that brings one entry adds one `li` and removes none (a `MutationObserver`).
- The real test, one, in `e2e-real/tasks.spec.ts`: "a run without a terminal can be read in Task, and turning records off empties the folder". The fake runtime says a text, a call, its result and the end (the `said` lines of 4F.9); the Task is opened in "Task", "Bản ghi" shows the text and the tool; "Tắt và xóa" in the card; `transcripts` in the data folder holds no `ex-…` file and the record reads as removed. On a Mac whose key store cannot be read the first read is `secrets_unread`: there the test asks for that sentence, and says so in its output. It needs a debug build and a `HOME` of its own; back up `~/.iketerm-dev` first.
- Checks: `npx playwright test e2e/run-record.spec.ts --workers=1`, the same for `e2e/places.spec.ts`, `e2e/secret-store.spec.ts` and `e2e/viec-board.spec.ts` (they share the card, "Task" and the Việc page), and the tests of `e2e/home.spec.ts` that list every call to a remote host (`:2105`, `:2251`, `:2285`), since three screens now ask the setting once when they open; `git diff --name-only` for AC233.

**S1. Security review.** Owner `security-reviewer`, commit 2, before the push. Tier: critical. Commit 1 has no flag: mock data, and a pure lib that sends nothing. To look at:

| Part | What must hold |
| ---- | -------------- |
| Text of a run | every string of an entry an agent can choose passes `visible` and is a JSX text child; no attribute, key, link, Markdown or window is made from it; right-to-left letters stay in their own part of the line |
| Where it can go | not into arguments, storage, the log, the clipboard, a toast, a question or the window title; an error of the host shows inside the dialog and the row only, through `visible` (a parser's sentence can quote a value) |
| A remote host that answers badly | pages without end, numbers that stand still, words not known: the reading ends with an error and does not hang the page |
| The switch | goes to the host the row was drawn for; `keep` goes only as a literal of the pressed control; Enter and Esc never turn off; the host's name in the question is one line; never shown as off before the host said so |
| Connections | a timed read connects no host |
| What the owner is told | "không phải bằng chứng" on every record; the sentence of the fence only when it was read, and its absence never drawn as "fenced"; nothing promises that a leaked secret is gone |

**C1. Code review.** Owner `code-reviewer`, both commits. Tier: critical. Security flag: no, read-only.

**E1. Flows, FRD, frames.** Owner: the EM, in commit 2 or right after it, before the push. Tier: mechanical. Security flag: no.

- `docs/agents-view.html`: the next free number for "Đọc bản ghi của một lần chạy"; the flows of the Việc page, "Task" and "Quy trình" name the button.
- `docs/frd/08-host.md`: line 34 and FR-H21 lose "chưa có màn hình"; the dialog, the row and the notice are named with their tests.
- `docs/design/manifest.js:414`: the `NO_UI` row of FR-H21 goes; frames `agents.record.done`, `agents.record.going`, `host.records` and `host.records.off-confirm` stand for it. Captured again: every frame of the card "Sandbox và Desktop". Then the generators and both `--check` runs (skill `docs-sync`).
- `HANDOFF.md` last.

**Order.** D0, then F1 and Q1 together. While F1 edits `src/`, Q1 runs no Playwright (Vite reloads the page under the test). S1 and C1 when both are done. E1 last.

**Commits.** One, released together with V3-6 (Q32). Two were planned, but the check of the pure lib scans the hook, the dialog and the row, and `en.ts` may hold no unused line. **No release before AC234 has passed.**

**Each criterion, its task and its check**

| Criteria | Task | Check |
| -------- | ---- | ----- |
| AC203 to AC209, AC212 to AC215, AC218 to AC220 | F1 | `run-record.spec.ts`, one test each |
| AC210, AC211, AC216, AC217 | F1 | `transcript.check.ts`; one line of each on the page in `run-record.spec.ts` |
| AC221 | F1 | the scan in `transcript.check.ts`, and `viecText.check.ts` |
| AC222 to AC231 | F1 | `run-record.spec.ts`, one test each |
| AC232 | F1 | `transcript.check.ts` and `i18n.check.ts` (every sentence has its line), one English test in `run-record.spec.ts` |
| AC233 | Q1 | `git diff --name-only` of the two commits |
| AC234 | QA round (V3-8) | by hand; part of it is the real test above. Also there: a full record in the web view of each system |

**Known limits**

- **A fix loop on a host before IKE-389 is only partly readable from "Quy trình".** Such a host names the Task of the current round only. The records of earlier rounds and of the fixer open from the Việc page when the lần chạy quy trình belongs to a Việc; without a Việc nothing in the app opens them. A newer host lists them (4H.2).
- The dialog of a step shows the lần chạy there were when it opened. A retry shows after opening it again.
- What a host keeps nothing for is said on the record, not beside the switch (above).
- A record is watched up to 3 s late, and up to 20 s where the host does not answer; then it says so and waits for "Thử lại".
- The button shows after the host has answered once. A host that did not answer in time has none until the screen is opened again.
- A `transcripts.set` line in the timeline keeps the general form of a line it does not know.
- The speed of a full record in WebKit was not measured (AC234).
- A run watched for very long can reach the cap of 50,000 entries: the dialog then says that the record cannot be read, and "Thử lại" says so again until it is opened anew.
- A remote host that drops between the question `hosts_connected` and the timed read is connected again by that read. Closing it needs a change of the Rust forward.

## 4H. Two follow-ups: an old failed push (IKE-373), the records of a fix loop (IKE-389)

Status: designed 2026-12-24 by reading the tree at `40e944f5`; built and pushed since (IKE-373, IKE-389). They share no file and can be built in either order. UI words are proposals.

### 4H.1 IKE-373: a push that waits is found however old it is

**Today.** Home (`useHome.ts:158`) and "Quy trình" (`useWorkflowRuns.ts:71`) read the newest 15 approved gates of a host, of any kind, and keep the unfinished pushes (`heldGates`, `pushGate.ts:101`). The host sorts by row and cuts (`store.rs:1451-1458`), so 15 later approvals hide a failed push. "Quy trình" shows it for a moment when its event comes (`:190`), then the read that follows drops it (`mergeGates`, `pushGate.ts:109`).

**What the screens need** is less than that list: only a run that still runs waits for anything (`waitingFor`, `workflows.ts:290`). Such a run stands at the stage of its unfinished push (`engine.rs:1127-1128`), so that gate, once approved, is the newest approved gate of the run's root Task (a host test holds this). A blocked push is never approved: it is a pending gate and comes by the read of the pending ones. `gate.list` can already be asked for one Task (`msg.rs:1046`, `pty_host.rs:1784`).

| Option | |
| ------ | - |
| (a) For each running run, ask `gate_list` for its root Task, approved, `limit: 1` **(chosen)** | No host change, so it also works on an old remote host. Finds every such push, however many. One small read for each running run; Home already does one `wfrun_get` for each |
| (b) A filter on `gate.list` for unfinished pushes, as 4B.3 expected | One read for any number of runs. But a wire field, a Rust step, a host restart before it works, and old hosts keep the gap. A bare filter would also fill its 15 places with failed pushes of ended runs, which stay "approved, failed" for good |
| (c) A higher `limit` | A gate can hold 16 KiB of text and 100 listed items; the answer must fit one frame of 1 MiB. It moves the gap |

**Contract** (`src/lib/pushGate.ts`, pure)

```ts
/** The newest approved gate of each run's root Task, asked one after another: where a running run waits at a push, it is that push. Rejects with the first refusal.
 *  `live` is asked before each read; false ends it with what was read, which the caller drops. */
export function runPushes(runs: { taskId: string }[], read: (task: string) => Promise<Gate[]>, live?: () => boolean): Promise<Gate[]>;
```

- `read` is `gate_list { hostId?, task, state: "approved", limit: 1 }`. `heldGates` stays as it is and drops what is no push or is done.
- Home: this **replaces** the read of 15 and gives the part `held`. It runs over the running runs of the same read. If `wfrun_list` failed, `held` fails with it, as `stages` does (`useHome.ts:166`).
- "Quy trình": this is **added** to the read of 15, which still shows the push of a run that has ended. `loadGates` asks `wfrun_list { state: "running", limit: 200 }` itself, so it does not depend on `loadRuns` having answered. Either one failing counts as a failed read of the approved gates (`gatesStale`): the old ones stay, and what did answer shows beside them, so a failed push that one read returned is not hidden by the other.
- Versions: no command, field or cap is new. All combinations of Desktop and host behave the same.

**Criteria** (Playwright on the mocked host unless a line names another)

- **AC235.** A running run whose push failed, with 16 newer approved gates on the host: Home lists it under "Cần bạn" with "Push chưa xong", on this machine and on a remote host.
- **AC236.** The same run in "Quy trình" is marked "Chờ bạn", its stage has the footer with "Xem push", and it still has them after another `gate.*` event. A retry from the dialog sends `gate_push_retry` with that gate's id.
- **AC237.** Each round, Home sends `gate_list` once for the pending gates and once for each running run (`task` its root, `limit: 1`), none for an ended run, and nothing more once Home is left or hidden.
- **AC238.** One of these reads fails: a push shown before stays; Home's host line names the part and the error, "Quy trình" shows its sentence of an old read.
- **AC239.** `runPushes` asks one at a time, stops when `live` is false, and rejects on a refusal. A finished push and a plain gate found by it are not waiting. Check: `pushGate.check.ts`.
- **AC240.** The change has no file under `src-tauri/`. Check: `git diff --name-only`.

**Tasks.** Size S. No security review: no new command, and what approves or retries a push is untouched.

| Task | Owner, tier | Files | Covers |
| ---- | ----------- | ----- | ------ |
| F373 | `frontend-engineer`, standard | `src/lib/pushGate.ts`, `pushGate.check.ts`, `useHome.ts`, `useWorkflowRuns.ts` | AC235 to AC240 |
| Q373 | `qa-engineer`, standard, at the same time | `e2e/mock.ts` (`gate_list_ok`, `:2934`, honours `task`), `home.spec.ts`, `push-gate.spec.ts` | the tests of AC235 to AC238 |
| C373 | `code-reviewer`, standard, after both | none | |

Pins: `home.spec.ts:905` counts two `gate_list` for each round and becomes one plus one for each running run. Fixtures whose gate names another `taskId` than its run must agree with it, as on the host. Checks: `tsc`, `pushGate.check.ts`, `home.check.ts`, the two specs with one worker each.

**Known limits.** With many running runs, "Quy trình" sends one small read for each at every gate or run event. If that is ever felt, option (b) is the next step.

### 4H.2 IKE-389: every record of a fix loop opens from "Quy trình"

**Today.** `wfrun_load` gives a step the Task of the stage's current round only (`store.rs:781-782`), and the fixer (`.fix`, `engine.rs:36`) is no step at all. While the fixer works, every step reads "Xong" and nothing on the stage can be opened to watch it. The Tasks are kept, with run, stage, step and round (`task.rs:330`), under an index (`store.rs:201`).

| Option | |
| ------ | - |
| (a) `wfrun.get` also lists the stage's other Tasks **(chosen)** | One indexed query, ids only, no store step |
| (b) No host change: page back through `task_list` with `before` until the run's own start, and pick by `run` | Complete, but it reads every Task made on the host since then, each with its whole prompt. For an old run on a busy host that is thousands of Tasks to find four ids. (4G.9 said that `task_list` stops at the newest 200; it can go on) |
| (c) A new command | A cap and a second read for what belongs to the same answer |

**Contract: wire** (`host_proto/workflow.rs`, in `RunStage`)

```rust
/// The Tasks of the stage's fix loop that are not in `steps`: the steps of the rounds before this one, and the fixer (`.fix`) of every round. In the order they were made.
#[serde(default, skip_serializing_if = "Vec::is_empty")]
pub loop_tasks: Vec<LoopTask>,

/// `round` counts from 0. The fixer of round n works after the steps of round n; its work is what the steps of round n + 1 check.
pub struct LoopTask { pub step: String, pub round: u32, pub task: String }
```

- Filled in `wfrun_load`: the Tasks of the run and stage with `run_step = '.fix'` or `run_round` below the stage's round, by `run_round`, then by row. No store step.
- `RunStage` refuses no unknown key. **Old Desktop, new host:** the key is ignored, the screen is as today. **New Desktop, old host:** the key is absent, which reads as none, and no row shows. So no cap. An answer without a fix loop is byte for byte what it was.
- **Size.** At most 5 fix rounds (`workflow.rs:25`), 20 steps and 30 stages: 105 entries a stage, 3,150 a run, roughly 400 KB with the longest ids. AC243 measures the whole answer against the frame of 1 MiB. Lists and events carry no stages.
- `wfrun.get` stays the Desktop's (`roles.rs:75`); the local API and the phone build their own summary (`api.rs:221`).

**Contract: page** (`src/lib/workflows.ts`)

```ts
export type LoopTask = { step: string; round: number; task: string };
// RunStage gains: loopTasks?: LoopTask[];
/** A row of a fix loop. `role`: the step's Role, none for the fixer. `fix`: the n of "Vòng sửa {n}"; 0 is the first run of the steps. */
export type LoopRow = { task: string; role?: string; fix: number };
/** `now`: the fixer of the round the stage is in. `before`: everything else, in the host's order. */
export function loopRows(s: RunStage): { now: LoopRow[]; before: LoopRow[] };
```

- `fix` is `round` for a step, as the badge of the stage counts, and `round + 1` for the fixer, as its Task's title does ("fix 1").
- In `WorkflowRunsView`, under the steps and only when `records` is true: `now` as a row like a step's, "Người sửa" and "Vòng sửa {count}"; `before` in a `Collapsible`, closed at first, "Các vòng trước ({count})", with the same rows ("Lần đầu" when `fix` is 0). The dot is the neutral one: the host sends no state for them, and none is claimed.
- Each row has a `RecordButton` with the row's words as `what`. It opens the same `RunRecord` with `task` and no `execution`, as a step does. `RunRecord.tsx` does not change; its picker "Lần {n}" lists the runs of that one Task.
- New in `en.ts`: "Các vòng trước ({count})" (Earlier rounds ({count})), "Lần đầu" (First run). "Người sửa" and "Vòng sửa {count}" are there.

**Criteria**

- **AC241.** After two fix rounds, `wfrun.get` lists for that stage the steps of rounds 0 and 1 and both fixers, in the order made, and none of the current steps; while the fixer of a round works it is listed already. A fixer that ran again after "Chạy tiếp" is listed once. Check: Rust, `engine_tests.rs`.
- **AC242.** A stage with no such Task has no `loopTasks` key, and a stage read without the key has an empty list. An unknown key in a stage is ignored. Check: Rust, `host_proto/tests.rs`; the pinned answers in `engine_tests.rs:2546-2550` stand unchanged.
- **AC243.** The answer for a run of 30 stages, 20 steps and 5 fix rounds, with the longest ids and the longest notes the host writes itself, is under `MAX_FRAME`; the test prints its size with and without `loopTasks`. Check: Rust, `store.rs`.
- **AC244.** While a stage's fixer works, "Quy trình" shows its row with "Bản ghi", outside the fold; pressed, the record of the fixer opens. Check for this and AC245 to AC248: `run-record.spec.ts`.
- **AC245.** The rounds before are in a fold, closed at first; open, each row names the Role or "Người sửa" and its round, and opens the record of its own Task. Nothing is read before a press.
- **AC246.** The dialog is the one of 4G: a Task with two headless lần chạy offers "Lần {n}", one with none says so (AC204), and a run of a remote host sends its id.
- **AC247.** A round that begins while such a dialog is open changes neither the dialog nor the fold. Closing it returns the focus to the button; the fold and the rows work with the keyboard alone, and in English every new text is English.
- **AC248.** With no `loopTasks` (an old host), or on a host without records, the stage looks as today: no row, no fold.
- **AC249.** `loopRows` puts the fixer of the stage's round in `now` and the rest in `before`, and numbers both as above. Check: `workflows.check.ts`.

AC203 to AC232 hold for the new places too, through the same dialog. AC233 was about the commits of V3-7.

**Tasks.** Size S to M. No security review: the ids go only to the connection that may read those Tasks already, and a record's text takes the way reviewed in V3-7. The EM asks for one if `RunRecord.tsx`, `transcript.ts` or `useTranscript.ts` has to change after all.

| Task | Owner, tier | Files | Covers |
| ---- | ----------- | ----- | ------ |
| R389 | `rust-engineer`, standard | `src-tauri/src/host_proto/workflow.rs`, `host_proto/tests.rs`, `host/store.rs`, `host/tasks/engine_tests.rs`, `host/tasks/push_tests.rs` | AC241 to AC243 |
| F389 | `frontend-engineer`, standard, at the same time | `src/lib/workflows.ts`, `workflows.check.ts`, `en.ts`, `src/components/WorkflowRunsView.tsx` | AC244 to AC249 |
| Q389 | `qa-engineer`, standard, at the same time | `e2e/run-record.spec.ts` (`loopTasks` in its runs; the mock passes it on) | the tests of AC244 to AC248 |
| C389 | `code-reviewer`, standard, after all | none | |
| E389 | the EM, mechanical, last | `docs/agents-view.html`, a design frame of a stage with the fold open, `docs/frd/`, `HANDOFF.md` | |

- R389 adds one test for IKE-373 in `push_tests.rs`: while a push of a later stage is unfinished, the newest approved gate of the run's root Task is that push. It guards what 4H.1 relies on, and holds before the change.
- Checks: `cargo test --lib` with `engine`, `push`, `store`, `host_proto`; both clippy commands; `tsc`, `workflows.check.ts`, `i18n.check.ts`; `run-record.spec.ts` with one worker.
- Order of the two tickets: IKE-373 needs no Rust engineer and can go first. F373 and F389 share no file, nor do Q373 and Q389.

**Known limits.** A row does not say how its step ended; the record does. The fixer's Role is not named on the row; it is in the title of the dialog. On an old host nothing says that earlier rounds exist beyond the badge "Vòng sửa {n}". A long note written by hand on many manual stages can make the answer too large to read, with or without this change: IKE-393.

### 4H.3 Questions

None. Both follow what the PM chose already: Q33 (a) for the records, and that a failed push waits for the owner (V3-1).

## 5. Out of scope of V3

- Later, on hold with the phone and Discord work: bot and phone reading of a transcript and the per-repo switch for it (V7), and any queue or Home view on the phone page.
- Customisable dashboards, new operational notifications, daily or weekly summaries.
- A dependency graph or canvas of runs (V5); run-by-system checks (V4); placement across hosts, host resource figures and a merged timeline (V8); policies and budgets (V9).
- Automatic retry or automatic continue of a lost run.
- A queue or a transcript for terminals the owner opens by hand.

## 6. Risks and controls

| Risk | Control |
| ---- | ------- |
| Home says "nothing waits" while it has not read everything | pages are stated (AC22, AC24), a host not read or partly read is named (AC25, AC26, AC28, AC38), loading is not empty (AC5) |
| Home costs a laptop that already runs agents | reads only while shown, 10 s, no new connection (AC25, AC29) |
| Home becomes a second place to approve | read only, command list pinned (AC20); from V3-3 it can also stop a running thing, after a question (AC76 to AC82, AC96) |
| A queued start runs after the situation changed | every check again at dispatch (AC116, AC117); restart re-reads settings (AC122); kill switch empties the queue (AC123) |
| A crash between writing the lần chạy and starting it | the row is written first; it ends as lost and is never sent again by itself (AC119) |
| Older Desktop or host next to a queue | new cap; the floor rises, so an older host refuses the store (AC128, AC129); a start waits only when it says it can (AC109, AC110, Q14) |
| A transcript keeps a secret | filter before storage, cap, retention, `HOST_FILES`, never `Need::Read`, framed before any model; `security-reviewer`; the PM accepted the residual risk (O1 c) |
| Windows never fences, and Linux without bubblewrap does not: a run there can read other repos' transcripts | stated to the owner when V3-6 starts, with its questions (4F.5, Q28) |
| Two engineers on the Rust crate at once | host steps run one at a time |

## 7. Open questions for the PM

**Decided 2026-12-23 by the advisor on the PM's delegation: (a) for Q1 to Q4.** The PM can overrule any of them (`PLAN.md` section 6). The questions stay as written for the record.

**Q1. Which step comes first?**
- (a) Home, then one operations view, then the queue, then transcripts. **Recommended:** Home is used every day, needs no host change and no product decision that is still open.
- (b) The queue first: today nothing limits how many headless runs start at once. Choose this if runs already pile up on your machine.
- (c) Transcripts first: today only the final text of a headless run can be read. It is the riskiest step.

**Q2. Where is Home, and what opens with the app?**
- (a) A third button "Trang chủ" in the top bar; the app still opens on Terminal. **Recommended:** nothing you do today moves.
- (b) The same button, and the app opens on Trang chủ.
- (c) A layout inside the Agents screen, with no new top bar button.

**Q3. What is on the first Home?**
- (a) Cần bạn, Đang chạy, Việc bị kẹt, Vừa xong. **Recommended:** all of it exists on the host today.
- (b) The same plus cost and token figures. More work, and they repeat Usage and Đánh giá.
- (c) Only "Cần bạn". Smallest.

**Q4. What can be done from Home?**
- (a) Look, and "Mở" goes to the exact item where it is decided. **Recommended:** no second approval path to secure.
- (b) Also "Duyệt" and "Từ chối" on Home. Fewer clicks; more work and a security review, and a push gate would still open its own dialog.
- (c) Look, and "Mở" goes only to the screen; you find the item there. Less work (AC17 to AC19 shrink).

Asked when their step starts:

- V3-3: does the operations view replace the "Task" layout or sit beside it? Decided 2026-12-23 (Q8 a, 4C.8): neither; it is Home, and "Task" stays.
- V3-4: which starts wait in the queue, what is the default limit, and may a rule's start wait instead of today's behaviour (this would change V1-8 Q31 = a, "nothing is queued"), and does a run that hit the usage limit wait for the reset? Asked in 4D.8 (Q13 to Q18); the default is no limit and Q31 = a stands (4D.3).
- V3-5: where waits and dropped waits show, the Board line, the Việc card, and when the Việc moves. Asked in 4E.8 (Q19 to Q23).
- V3-6: size cap and retention of a transcript, and what happens on a host that cannot fence. Asked in 4F.8 (Q24 to Q30, Q32).
- V3-7: where a record opens, how a going one updates, how the owner learns of it. Asked in 4G.8 (Q33 to Q35), answered 2026-12-24: (a) for all.

For `PLAN.md` section 6, after the answers: Q1 to Q4 and the defaults of 4.2.
