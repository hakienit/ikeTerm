# V3: Home and Operations, split into steps, and the full spec of step V3-1

Status: questions answered on 2026-12-23 (section 7); V3-1 is designed (4.5), not built. Line numbers are those of the tree on 2026-12-23.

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
| **V3-3** | Operations: one list of phiên terminal with an agent and headless lần chạy, with stop and open; the activity line of Bảng agent | Desktop | `src/`, `e2e/` | host code; the stop and cancel commands' meaning | V3-1, V3-2 | M | low to medium |
| **V3-4** | Run queue on the host | host | a store step (floor does not rise), a new cap (not `queue`), the start path, restart, the kill switch's sweep | who may start by hand; the existing start check; `max_parallel` of Plans and runs | V3-2 (order only) | M | **high** |
| **V3-5** | The queue on the Desktop: set the limit, see what waits and why, cancel | Desktop | `src/`, `e2e/` | host code | V3-3, V3-4 | S to M | low |
| **V3-6** | Transcript store on the host: filter, cap, retention | host | runtime adapter, a store step for the index, files in the data folder, `HOST_FILES` (`host/runtime/claude/sandbox.rs:32`) | the event log; `task.*` answers and pushes | V3-4 (order only) | M | **high** |
| **V3-7** | Read the transcript on the Việc detail page | Desktop | `src/`, `e2e/` | host code | V3-6 | S | low |
| **V3-8** | The one QA round of the phase (skill `real-app-check`) | QA | tests | product code, except fixes under their own tickets | all | S | |

What can run at the same time: host steps run one at a time (V1 spec 3.3): V3-2, then V3-4, then V3-6. Desktop steps may run beside a host step: V3-1 beside V3-2; V3-3 beside V3-4; V3-5 beside V3-6. `security-reviewer` runs on V3-4 and V3-6.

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
- **V3-3, operations view.** One list over this machine and connected hosts: phiên terminal with an agent, headless lần chạy, workflow runs; per row host, repo, Việc, agent, how long, waiting or error; stop with the existing cancel commands, open. Relations of goal 7.6 show as the parent run or Plan name on a row, no graph. Bảng agent replaces "host này chưa báo hoạt động". With an old host the list is built from today's reads, without agent names.
- **V3-4, run queue on the host.** A limit of headless runs per host; a decided start above it is kept in the store as a queued request and is dispatched when a place is free. At dispatch the host checks again: kill switch off, host not stopping, Việc not closed, grant, fence, policy. It survives a restart, which re-reads policy and sandbox settings first. A prompt is never sent twice. The kill switch empties the queue. Dispatch is a new caller in the scan test. To settle in design: `execution.start` answers an Execution today and a queued start has none, so what an older Desktop receives must be stated. An older host on the same store ignores the queue; queued starts stay unsent.
- **V3-5, queue on the Desktop.** Set the limit; see waiting starts with their reason in Operations and on Home; cancel one; see why a dispatch was refused.
- **V3-6, transcript store.** Headless lần chạy only; one file each in the data folder; the host filters secrets before writing (the list is in the architecture proposal, Session section); size cap; retention; a runtime that cannot give a transcript says so; a canary secret printed by a run is absent from the file.
- **V3-7, transcript reading.** Proven Desktop only, on the Việc detail page; rendered as text; says when it was cut or removed by retention.
- **V3-8, QA round.** Manual checks of every step on the real app; old Desktop with new host and the reverse; the host of the release before on the new store; kill switch with queued starts and the app closed.

## 4B. Step V3-2 in full: what each agent runs now (IKE-351), and the facts the Desktop lacks (IKE-349)

Status: questions decided 2026-12-23 (4B.8); design written 2026-12-23 (4B.9), nothing built. The EM compared this section with the texts of IKE-351 and IKE-349 on 2026-12-23: the scope is the same.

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
| A failed push older than the newest 15 approved gates is missed | Out, own ticket | A real gap, shared by Home and "Quy trình" (4.4). The fix is a filter on `gate.list`; `GateList` ignores unknown fields (`host_proto/msg.rs:1018-1027`), so an old host would answer unfiltered and the filter needs a cap |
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

- **AC68.** The repo picker also lists the sidebar's repos that have a repo id, by name and path; nothing is asked before the picker is opened. One Playwright test.
- **AC69.** "Chọn thư mục…" adds the chosen folder's repo, picked. A folder outside a repo shows "Thư mục này không nằm trong một repo git." and adds nothing; cancelling changes nothing. One Playwright test.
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
| Home becomes a second place to approve | read only, command list pinned (AC20) |
| A queued start runs after the situation changed | every check again at dispatch; restart re-reads settings; kill switch empties the queue |
| A crash between writing the lần chạy and starting it | the row is written first; it ends as lost and is never sent again by itself |
| Older Desktop or host next to a queue | new cap; floor does not rise; the `execution.start` answer is designed before V3-4 is built |
| A transcript keeps a secret | filter before storage, cap, retention, `HOST_FILES`, never `Need::Read`, framed before any model; `security-reviewer`; the PM accepted the residual risk (O1 c) |
| Windows never fences, and Linux without bubblewrap does not: a run there can read other repos' transcripts | stated to the owner when V3-6 starts, with its questions |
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

- V3-3: does the operations view replace the "Task" layout or sit beside it?
- V3-4: which starts wait in the queue, what is the default limit, and may a rule's start wait instead of today's behaviour (this would change V1-8 Q31 = a, "nothing is queued"), and does a run that hit the usage limit wait for the reset?
- V3-6: size cap and retention of a transcript, and what happens on a host that cannot fence.

For `PLAN.md` section 6, after the answers: Q1 to Q4 and the defaults of 4.2.
