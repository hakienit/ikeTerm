# V3: Home and Operations, split into steps, and the full spec of step V3-1

Status: questions answered on 2026-12-23 (section 7); V3-1 is in design. Line numbers are those of the tree on 2026-12-23.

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

Not checked: `MonitorPanel.tsx` and `HostMonitorList.tsx` (searched only); `src/components/agents/`; how the Việc views pick an open Việc and whether the Việc board reads on a timer; whether the root Task of a running Plan reads as running; whether the mocked host of `e2e/` can play several hosts.

## 3. The split

Size letters as the plan uses them (S one ticket, M 3 to 6). Every step ends green on its own checks and can be released alone. Ordered by value to the owner, then risk. The architect confirms the split with `task-split`.

| Step | Goal | Side | May change | May not change | Depends on | Size | Risk |
| ---- | ---- | ---- | ---------- | -------------- | ---------- | ---- | ---- |
| **V3-1** | Home: what needs me, what runs, what is stuck, what finished | Desktop | `src/`, `e2e/`, the scans that pin what the Agents screen imports (`src/lib/agentBoard.check.ts`), the flow page and its generated FRD | `src-tauri/`; any way to start, approve or decide | nothing | M (opening an exact item is new wiring, the largest part) | low |
| **V3-2** | Host read "what runs now": each agent's current run and newest outcome (IKE-351); cap flags and folder to repo id (IKE-349) | host | a read command under a new cap, `HostStatus`, the Tauri forward | existing answers; anything that starts work; `Need::Read` answers | nothing | S to M | low |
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
- Home has its own reads only while it is shown, every 10 s, the period of the approval queue.
- "Finished" covers 24 hours.

### 4.3 Acceptance criteria

Unless a line says otherwise, the check is one Playwright test on the mocked host.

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
- **AC9.** Every pending gate of this machine and of each connected host is a row with the Task's title and the host's name, gates of a lần chạy quy trình and push gates included.
- **AC10.** Every Plan in state proposed is a row with its Task's title and host.
- **AC11.** Every pending proposal of the approval queue is a row with its origin and host.
- **AC12.** Each gate, Plan and proposal row shows its host's fence state: "Có hàng rào" when the host fences; "Không có hàng rào" when the fence is off, is missing on that OS, or the host is older than the fence; "Chưa đọc được hàng rào" when the read fails.

"Đang chạy", "Việc bị kẹt", "Vừa xong":

- **AC13.** Every Claude tab whose status is busy and that is not already under "Cần bạn" is a row of "Đang chạy".
- **AC14.** Every running lần chạy quy trình is one row with its name and host, and every running Plan one row with its root Task's title and host. Neither their root Task nor their step Tasks are rows of their own.
- **AC15.** Every other running headless lần chạy of a Task is one row with title and host; a lần chạy that is a terminal tab appears once, as the tab.
- **AC16.** "Mở" on a tab row shows Terminal with that tab selected.
- **AC17.** "Mở" on a row for a gate without a workflow run, a Plan, a proposal or a headless Task shows Agents, "Task", with that host picked and that item visible.
- **AC18.** "Mở" on a row for a gate of a workflow run, or for a workflow run, shows Agents, "Quy trình", with that run open.
- **AC19.** "Mở" on a Việc row shows Agents, "Việc", with that Việc's detail open.
- **AC20.** Home approves, rejects, stops and starts nothing. Check: a `.check.ts` scan of Home's own files finds no command call outside `remote_hosts`, `hosts_connected`, `host_status`, `task_list`, `task_get`, `wfrun_list`, `gate_list`, `plan_list`, `host_item_board`, `sandbox_get`, `automatic_get`, `session_digest`, and no import of a component or hook that decides or starts.
- **AC21.** "Việc bị kẹt" lists the Việc of this machine outside Xong and Đã hủy that are blocked (with the blocked reason) or whose newest Lượt giao failed.
- **AC22.** When the board read says there are more pages, the section reads "Chỉ xét 200 Việc đổi gần nhất".
- **AC23.** "Vừa xong" lists the workflow runs, and the Tasks that are neither a step nor the root of a workflow run, that succeeded or failed in the last 24 hours, newest first, at most 20, each marked "Xong" or "Lỗi"; cancelled ones are not listed.
- **AC24.** When a host returns as many Tasks as were asked (200), "Vừa xong" reads "Chỉ xét 200 Task mới nhất".

Hosts, cost and old versions:

- **AC25.** A remote host that is not connected shows "<tên>: chưa nối"; Home sends no `host_connect` and no read with its id.
- **AC26.** A host whose read fails shows "<tên>: không đọc được" with the error; the rows it gave before stay, and the other hosts' rows are unaffected.
- **AC27.** A host that never answers does not stop the other hosts' rows from showing.
- **AC28.** When the local host is down, Home shows the tab rows and "Máy này: không đọc được" with the host's reason; while the host is still starting, the host sections read "Đang đọc…".
- **AC29.** While Home is shown, `task_list`, `wfrun_list`, `gate_list`, `plan_list` and `host_item_board` are asked again every 10 s; after switching to Terminal none of the five and no `sandbox_get` is sent.
- **AC30.** When the local host has no Tasks, Home shows the tab rows and "Host này cũ: chỉ thấy phiên terminal", with no error.
- **AC31.** When the local host has no Việc, "Việc bị kẹt" reads "Host này chưa có Việc".
- **AC32.** While a host's automatic starts are stopped, "Cần bạn" has a text row with the host's name and the stop banner's title, with "Mở" to Agents, "Task" for that host. The banner itself is not used on Home: it has stop and re-arm buttons.
- **AC33.** A Task or Việc title that holds markup shows as literal text.
- **AC34.** The step changes no file under `src-tauri/` (check: `git diff --name-only` of the step's commits).
- **AC35 (manual, QA round).** On the real app with a real host, a new gate appears on Home within 10 s, on macOS, Windows and Linux.

### 4.4 Out of scope (V3-1)

Approving or rejecting on Home; stopping a run from Home (V3-3); agent, Đội and department on a row (V3-3); the queue (V3-5); cost and token figures; new notifications; a host's CPU, memory and disk; Việc of remote hosts (the board read is this machine only).

## 4A. Outline of the later steps

Their full criteria are written when the step starts.

- **V3-2, host read of activity.** One Desktop-only read: per agent, the lần chạy going now and the newest outcome. The `HostStatus` flags and the folder to repo id command of IKE-349. An old host has no cap and the Desktop behaves as today.
- **V3-3, operations view.** One list over this machine and connected hosts: phiên terminal with an agent, headless lần chạy, workflow runs; per row host, repo, Việc, agent, how long, waiting or error; stop with the existing cancel commands, open. Relations of goal 7.6 show as the parent run or Plan name on a row, no graph. Bảng agent replaces "host này chưa báo hoạt động". With an old host the list is built from today's reads, without agent names.
- **V3-4, run queue on the host.** A limit of headless runs per host; a decided start above it is kept in the store as a queued request and is dispatched when a place is free. At dispatch the host checks again: kill switch off, host not stopping, Việc not closed, grant, fence, policy. It survives a restart, which re-reads policy and sandbox settings first. A prompt is never sent twice. The kill switch empties the queue. Dispatch is a new caller in the scan test. To settle in design: `execution.start` answers an Execution today and a queued start has none, so what an older Desktop receives must be stated. An older host on the same store ignores the queue; queued starts stay unsent.
- **V3-5, queue on the Desktop.** Set the limit; see waiting starts with their reason in Operations and on Home; cancel one; see why a dispatch was refused.
- **V3-6, transcript store.** Headless lần chạy only; one file each in the data folder; the host filters secrets before writing (the list is in the architecture proposal, Session section); size cap; retention; a runtime that cannot give a transcript says so; a canary secret printed by a run is absent from the file.
- **V3-7, transcript reading.** Proven Desktop only, on the Việc detail page; rendered as text; says when it was cut or removed by retention.
- **V3-8, QA round.** Manual checks of every step on the real app; old Desktop with new host and the reverse; the host of the release before on the new store; kill switch with queued starts and the app closed.

## 5. Out of scope of V3

- Later, on hold with the phone and Discord work: bot and phone reading of a transcript and the per-repo switch for it (V7), and any queue or Home view on the phone page.
- Customisable dashboards, new operational notifications, daily or weekly summaries.
- A dependency graph or canvas of runs (V5); run-by-system checks (V4); placement across hosts, host resource figures and a merged timeline (V8); policies and budgets (V9).
- Automatic retry or automatic continue of a lost run.
- A queue or a transcript for terminals the owner opens by hand.

## 6. Risks and controls

| Risk | Control |
| ---- | ------- |
| Home says "nothing waits" while it has not read everything | pages are stated (AC22, AC24), a host not read is named (AC25, AC26, AC28), loading is not empty (AC5) |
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
