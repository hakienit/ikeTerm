# V0-1: glossary of the v3.0 words against the code's names (IKE-278)

Spec of 2026-12-11, written before any document is changed. First step of phase V0 (Contracts) of `docs/product-goal-v3-plan.md` (section 2.2; discovery report `docs/product-goal-v3-discovery.md` section 4.1 and 6.3, V0 step 1). **No shell was available while this was written:** the ticket text is the one in the request that started this spec, not read through `scripts/linear.mjs`; nothing was run. Everything cited as `file:line` was read in this session; a line the discovery report gave that I did not re-read is marked "(discovery)". Several of the discovery report's line numbers are out of date (it puts `Execution` at `task.rs:283`; it is at `task.rs:360`), so the numbers below are from my own reads.

**Not checked:** the contents of `docs/frd/` (only counted: 217 matches of Task, lần chạy, phiên, vai trò or tác tử in 10 files, 90 of them in `09-runtime.md`); the English strings of `src/lib/en.ts` other than the rows cited; `host/tasks/subtask.rs`, `host/eventlog.rs`, `framework.ts:55` (discovery only); the title string of `NewTaskDialog.tsx` (the component is named for a Task; PLAN.md:249 says it makes a worktree and a Claude tab; the string "Task mới" is not in that file); `docs/product-goal-v2-discovery.md` and `PLAN.md` hold no definitions of these words (a grep for Execution and attempt in `PLAN.md` finds none).

**Ticket IKE-278 to this spec.** The EM checks each row against `node scripts/linear.mjs show IKE-278`.

| Ticket text | Spec | Reading to confirm |
| ----------- | ---- | ------------------ |
| "Fix the words work item, execution, attempt, session, agent definition, team, delegation, host" | section 3, table G | eight rows, one per word, plus three supporting rows (workflow run, run, task) that the conflicts need |
| "and record" | AC6 | **Decided default (EM, 2026-12-11):** a verb: "record that wire names do not change" (discovery 6.3 V0 step 1 says exactly that). It is not a ninth term. |
| "wire names do not change" | AC6, AC7, AC8 | |
| "a glossary section in the Architecture document" | AC9 | **Decided default (EM, 2026-12-11):** no v3.0 Architecture document exists yet (V0 step 5 writes it), so the glossary is a new section "Từ vựng" in `docs/guide/02-kien-truc.md`, the only architecture document today (discovery section 7). It moves with the text into the Architecture Proposal when that exists. |
| "a short note in docs/guide" | AC10 | Default: a note of at most 10 lines in `docs/guide/01-huong-dan-dung.md` under "Agents". |
| "every term maps to an existing Rust type or table or says none yet" | AC2, AC3 | |
| "the owner approves the words" | AC11, section 8 | done: the PM decided all six word forks on 2026-12-11 |
| "Phase V0 changes no behaviour: documents and additive fields only; PROTO unchanged" | AC7, AC8 | This step adds no field either. |

## 1. Goal

The words work item, execution, attempt, session, agent definition, team, delegation and host each have one meaning, written once, with the code name they stand for today, so that V1 (work item) and V2 (agent definitions, teams) are specified and built without two things sharing a name. The words are the owner's to approve before any other V0 step cites them. Nothing in the code or the UI changes.

The trap, in the plan's words (discovery 4.1): the host's `Task` is not v3.0's Task. v3.0 section 13.1 lists Task, Execution, Execution Attempt and Runtime Session as four things; ikeTerm has a `Task` that is the second, an `Execution` that is the third, and nothing that is the first.

## 2. Today

**Host.** `Task` (`src-tauri/src/host_proto/task.rs:111`): title, prompt, folder (`cwd`), a ceiling (`Grant`, `task.rs:146`, doc comment "The delegation contract"), state; table `tasks` (`src-tauri/src/host/store.rs:13`). `Execution` (`task.rs:360`): `task_id`, `attempt` ("1 for the first run of the Task, then 2, 3...", `task.rs:363`), `session`, `runtime_session`, cost, result; table `executions` (`store.rs:27`, `UNIQUE (task_id, attempt)`). `WorkflowRun` (`host_proto/workflow.rs:416`, table `wf_runs`, `store.rs:119`) holds a `task_id` (`workflow.rs:422`: "The Task made for the run"). `Role` (`workflow.rs:23`, table `wf_roles`, `store.rs:106`, TS twin `src/lib/framework.ts:11`). `Plan`, `Step`, `PlanLink`, `RunLink` (`task.rs:342`, `:281`, `:321`, `:329`). `Session` (`src-tauri/src/host/session.rs:38`, one PTY and its child) and `SessionInfo` (`host_proto/msg.rs:1112`); no table: a session is live state plus events. `HostInfo` (`host_proto/auth.rs:26`, `host.json`); `RemoteHost` (`src-tauri/src/remote_hosts.rs:14`); no host table. The wire: `PROTO = 1` (`msg.rs:10`); commands `task.create`, `task.get`, `task.list`, `task.cancel`, `execution.start`, `execution.cancel`, `plan.*`, `gate.*`, `wfrun.*` (`msg.rs:62-173`); caps `tasks`, `runtime`, `delegation`, `workflows` (`msg.rs:382-388`); events `task.created`, `execution.started`, `execution.exited`... (discovery 4.3).

**Desktop.** `Ticket` (`src/lib/tickets.ts:11`, a tracker ticket fetched from Jira, Linear and others) and `Card` (`src/lib/taskBoard.ts:12`, a board card) are the nearest things to a work item. `Task` (`src/lib/tasks.ts:10`) is the TypeScript twin of the host `Task`; `HostTask` (`src/lib/hostTasks.ts:8`). `AgentInfo` (`src/types.ts:157`) is a Claude session in a tab; `PastSession` (`:167`); `Subagent` (`:189`); `BackgroundTask` (`:201`); `SavedSession` (`src/lib/session.ts:17`, the saved tab layout); `HostStatus` (`:114`).

**What the user reads now (Vietnamese UI).** Three buttons on the Agents page: "Việc" (tickets and board cards, `AgentsBoard.tsx:517`), "Quy trình" (workflow runs, `:522`), "Task" (host Tasks, `:527`). In a Task: "Các lần chạy" (`HostTasksView.tsx:203`), which are the executions. "Task mới" and "Chạy Task" (`HostTasksView.tsx:355`), "Task con" (`ApiQueue.tsx:36`), "Plan". "Phiên" for sessions of two kinds (below). "Host", "Host từ xa" (`en.ts:2342`). "Role" and "vai trò" for a workflow role (`en.ts:1247`, `:1602`). "Tác vụ nền" for Claude's background commands (`TasksPanel.tsx:60`). The English UI translates the Vietnamese "Việc" as "Task" (`en.ts:1137`, `:1666`), so in English two different things are both "Task". The `docs/guide/` pages already say "task là việc giao cho host" (`01-huong-dan-dung.md:48`) and "lần chạy" for both executions and workflow runs (`02-kien-truc.md:57`, `:73`).

**Team, work item.** A grep of `src-tauri/src` finds "team" only in a comment (`workflow.rs:1`, "the roles of a team") and in library test text; `src` finds it in a comment (`framework.ts:5`, "the roles of a development team") and in the Linear tracker's own "team" of an issue (`linear.ts:109`). Neither `work_item` nor `workItem` exists anywhere. So team and work item are "none yet".

## 3. The draft glossary

Notation: Rust types are `Name` with a file; tables are `table:name`; wire names are `wire:name`. "v3.0" is the name in `docs/product-goal-v3.0.md` (13.1, 6.1, 6.2, 7.3). The last column is the Vietnamese word the PM decided on 2026-12-11 (section 8). It is final for documents now; a UI string changes only in the phase that builds the thing (section 6). The word "phiên" is never written bare in a new document or a new UI string: it is always "phiên terminal", "phiên Claude" or "phiên nền".

**Table G: the words**

| Word (English) | v3.0 name | Definition, one line | Maps to today | UI word today (Vietnamese) | Vietnamese word, final |
| -------------- | --------- | -------------------- | ------------- | -------------------------- | ---------------- |
| **work item** | Task | A unit of work the owner tracks, with a title, a status, an optional parent, an assignee (an agent, an Đội or a department workflow use, typed since V2-5; a person is a typed name) and acceptance criteria; one or more executions do it. | **none yet.** Nearest, not the same: `Ticket` (`src/lib/tickets.ts:11`) and `Card` (`src/lib/taskBoard.ts:12`), both on the Desktop. No table, no wire name. | "Việc" (the board of tickets and cards) | **Việc** |
| **execution** | Execution | One piece of agent work: a goal, a folder, a ceiling of permissions, and the attempts made at it. | `Task` (`host_proto/task.rs:111`); `table:tasks`; `wire:task.create`, `task.get`, `task.list`, `task.cancel`, `task.watch`; events `task.created`, `task.updated`; cap `tasks`; id field `task_id` on `Execution` (`task.rs:362`), `WorkflowRun` (`workflow.rs:422`) and `Plan` (`task.rs:344`). | "Task" | **Lượt giao** (the UI still says "Task" until V1 builds the work item) |
| **attempt** | Execution Attempt | One run of an execution, numbered 1, 2, 3; the whole `Execution` row of today, not only its `attempt` field. | `Execution` (`task.rs:360`); `table:executions`; `wire:execution.start`, `execution.cancel`; events `execution.started`, `execution.running`, `execution.exited`, `execution.lost`; field `attempt` is only the number. | "lần chạy" (`HostTasksView.tsx:203`) | **lần chạy**, shown with its number (lần 1, 2, 3) |
| **session** | Runtime Session | One terminal (a PTY and its child) held by the host, which outlives the window; an attempt runs on one, and the runtime (Claude) keeps its own id for `--resume`. | `Session` (`host/session.rs:38`); `SessionInfo` (`msg.rs:1112`); `Execution.session` (`task.rs:366`); `Execution.runtime_session` (`task.rs:382`); `claude_session` (`task.rs:369`, older). No table. Events `session.spawned`, `session.exited`. | "phiên" | **phiên terminal** (the Claude conversation is "phiên Claude", a `--bg` session "phiên nền") |
| **agent definition** | Agent Definition | A named, reusable description of an agent: its instruction, model, effort, skills, inputs, outputs and when it may say it is done. | `Role` (`host_proto/workflow.rs:23`); `table:wf_roles`; TS `Role` (`src/lib/framework.ts:11`); its wire commands were not read for this spec (to be listed from `msg.rs` before approval). It holds only part of the fields of v3.0 6.2 (discovery 4.2 lists what is missing). | "Role" / "role" | **Role** (kept; documents write "agent definition" for the same thing until V2 adds fields, then the PM may look again) |
| **team** | Team | A named group of agent definitions with one lead. | **none yet.** A workflow's set of roles is the only grouping (`wf::roles_used`, discovery); the word "team" in `workflow.rs:1` and `framework.ts:5` is a comment, not a type. | none | **Đội** |
| **delegation** | Delegation | An agent hands part of its work to another agent, inside limits the parent set: a scope, capabilities, a budget, a deadline, a completion rule. | **none yet** as a record. Three partial forms: a Plan step (`Step`, `task.rs:281`; `PlanLink`, `task.rs:321`); a workflow step (`RunLink`, `task.rs:329`); a proposed sub-task (`origin = "agent:<id>"`, `subtask.rs:89`, discovery). The wire cap named `delegation` (`msg.rs:386`) covers gates and plans: see the conflicts. | "Task con" (a proposed sub-task); "Plan" | **Giao lại** |
| **host** | Host (and Daemon: the same thing here) | The `iketerm-host` process of one data folder, on this machine or another, that runs terminals and attempts with the window closed. | `HostInfo` (`host_proto/auth.rs:26`, `host.json`); `RemoteHost` (`remote_hosts.rs:14`); `HostStatus` (`src/types.ts:114`); `HostRuntime` (`host/lifecycle.rs:51`, discovery); `wire:hello`, `Hello` (`msg.rs:437`). No table. | "Host", "Host từ xa" | **Host** (kept) |
| workflow run (supporting) | Workflow Execution | One run of a workflow: its stages, steps and gates; it owns one execution as its root. | `WorkflowRun` (`workflow.rs:416`); `table:wf_runs`, `wf_run_stages`, `wf_run_steps`; `wire:wfrun.*`; `RunLink` (`task.rs:329`). | "Quy trình {id}", "lần chạy quy trình" | **lần chạy quy trình** (kept) |
| run (supporting) | none | Not a defined word. In the glossary "run" is only a verb or part of "workflow run"; the noun for the unit of agent work is **attempt**. | `RunMode`, `RunState`, `RunOutcome`, `RunPhase` (`task.rs`), `RunStage`, `RunStep`, `RunTrace` (`workflow.rs`): these name parts of an attempt or of a workflow run and keep their names. | "lần chạy" | **lần chạy** only for an attempt; a workflow run is "lần chạy quy trình" |
| task (supporting) | n/a | In the glossary "Task" is written with a capital only for the host's `Task`; v3.0's Task is always "work item". | see conflicts | "Task", "Việc" | the work item is **Việc**, the host `Task` is **Lượt giao** |

**Table C: conflicts, a word that means more than one thing today**

| Word | Meaning today | Evidence | Rule the glossary sets |
| ---- | ------------- | -------- | ---------------------- |
| Task | (1) host `Task`, which v3.0 calls an Execution | `task.rs:111`; UI "Task" `AgentsBoard.tsx:527` | written "execution" in English documents and "lượt giao" in Vietnamese ones; the Rust name stays `Task` |
| | (2) v3.0's Task, the work item | `product-goal-v3.0.md` 13.1; none in code | written "work item" in English and "việc" in Vietnamese |
| | (3) the English UI's "Task" for the Vietnamese "Việc" (a ticket or card) | `en.ts:1137`, `:1666` | "Việc" is the work item's word (decided); the English UI's "Task" for "Việc" is corrected when V1 builds the work item |
| | (4) the text the user types, `{{task}}` in a workflow step | `stageScript.ts:104`; `en.ts:1282` | "the step's text"; unchanged |
| | (5) Claude's background command, `BackgroundTask` | `src/types.ts:201`; UI "Tác vụ nền" `TasksPanel.tsx:60` | never "task": "background command" |
| | (6) Claude Code's own `Task` tool, a call that starts a subagent | `chatMessages.check.ts:27` | not ikeTerm's word; written "Task tool" |
| Run, "lần chạy" | an attempt (host `Execution`); a workflow run (`WorkflowRun`); in `docs/guide/02-kien-truc.md:57` and `:73` both are "lần chạy" | `HostTasksView.tsx:203`; `en.ts:2884` | "attempt" ("lần chạy", with its number) for the first, "workflow run" ("lần chạy quy trình") for the second |
| Session, "phiên" | (1) host `Session`, a PTY; (2) Claude's own conversation, with its id (`AgentInfo.sessionId`, `src/types.ts:160`; `PastSession`, `:167`; `claude_session`, `task.rs:369`); (3) `SavedSession`, the saved tab layout (`session.ts:17`); (4) a Claude `--bg` session, `BackgroundSession` (`AgentsBoard.tsx:786`, UI "Phiên nền") | as cited | "session" means (1) only ("phiên terminal"); (2) is "runtime session" ("phiên Claude"), (3) "saved layout", (4) "background session" ("phiên nền"); never a bare "phiên" in a new document or UI string |
| Agent | (1) a running Claude in a tab (`AgentInfo`, UI "Agent cần bạn" `en.ts:440`); (2) a `.claude/agents` file of a repo (UI "Agent của repo" `en.ts:1361`); (3) a `Role`; (4) a subagent (`Subagent`, `src/types.ts:189`) | as cited | "agent" alone is allowed in prose; a definition is "agent definition", a running one "agent session" or, when it exists, "agent instance" (open, D3) |
| Role | (1) workflow `Role` (`workflow.rs:23`), which is v3.0's whole Agent Definition; (2) in v3.0 6.2, "Role" is one field of an Agent Definition; (3) a board column's role (`en.ts:1690` "Vai trò"); (4) the host's own kind, resident or not (`en.ts:2738`, "chưa có vai trò") | as cited | "role" ("Role") is today's agent definition until V2; (3) is "column role"; (4) is "host mode" in prose |
| Team | (1) v3.0's group of agents; (2) a comment calling a workflow's roles "a team" (`workflow.rs:1`, `framework.ts:5`); (3) the tracker's team of an issue (`linear.ts:109`); (4) the development team of `.claude/agents` and `CLAUDE.md` | as cited | "team" ("đội") means (1) only; (3) is "tracker team"; (4) is "the dev team" |
| Delegation | (1) the cap `delegation` (`msg.rs:386`) and the doc comment on `Grant` ("The delegation contract", `task.rs:142`): the ceiling the owner gives a run, plus plans and gates; (2) v3.0 7.3: an agent giving work to another agent | as cited | "delegation" ("giao lại") means (2) only. (1) is "grant" in prose; the cap keeps its wire name `delegation` |
| Host | (1) the process; (2) the machine it runs on; (3) the process id written as `host` in the event envelope (`eventlog.rs:40`, discovery); (4) `Placement.host` (`task.rs:310`: `local` or a name) | as cited | "host" means (1); (2) is "machine"; (3) is "host pid", and V0-3 adds a stable host id |

**Rule for the wire.** Command, event, field, cap and table names stay as they are, even where the word is now "wrong" (`task.*` is the execution's wire name; `execution.*` is the attempt's). `PROTO` stays 1. A reader of the wire reads this glossary's "Maps to today" column.

## 4. Stories

- As the owner, I approve each word once, so that no later spec has to ask what "task" means.
- As the product analyst or the architect writing V1 to V2, I look up a word and find its code name, so that a new type does not take a name the host already uses.
- As an engineer, I find the wire name of a word in one place, so that I do not rename `task.*` thinking it is a mistake.
- As a user who reads the guide, I find "Việc", "Task" and "lần chạy" explained in a few lines, so that the board and the host's list agree.

## 5. Acceptance criteria

Checks are a review of the document (the EM, with the advisor) unless a script is named. "Document" is the glossary section of AC9.

- AC1: the glossary has one row for each of the eight words work item, execution, attempt, session, agent definition, team, delegation and host, and each row names the v3.0 term it stands for. Check: review against section 3, table G.
- AC2: every row has a "maps to today" cell holding at least one of: a Rust type with its file, a `table:` name, a `wire:` name, or the exact text "none yet". Check: review.
- AC3: every Rust type, table, wire name, cap and event kind the glossary cites exists in the code on the day the owner approves; every cited UI word is a `tr(...)` string in `src/`. Check: the script of AC12 exits 0; a UI word is checked by review with `Grep`. A name that is "discovery" in this spec is re-read and re-numbered before approval.
- AC4: the conflicts table covers at least Task, run, session, agent, role, team, delegation and host; each meaning has a file path or a v3.0 section; each word ends with the one meaning the glossary keeps. Check: review.
- AC5: each definition is one sentence, with no competitor wording. Check: review.
- AC6: the document says, in one visible sentence, that wire names do not change and that `task.*` is the execution's wire name and `execution.*` the attempt's. Check: grep of the document for that sentence.
- AC7: the commit that carries V0-1 changes no file under `src-tauri/`, `src/`, `e2e/`, `e2e-real/` or `scripts/` except the script of AC12 and its line in the `check` script of `package.json`. Check: `git diff --stat` of the commit lists no other file under those folders.
- AC8: `PROTO` in `src-tauri/src/host_proto/msg.rs` is still `1`, and `store.rs` `MIGRATIONS` has no new step. Check: `grep -n "pub const PROTO" src-tauri/src/host_proto/msg.rs` prints `1`; `git diff` of `store.rs` is empty.
- AC9: the glossary is a section "Từ vựng" in the Architecture document (default `docs/guide/02-kien-truc.md`, see the ticket table), holding tables G and C as approved. Check: the section exists; `node scripts/frd.mjs --check` exits 0 (no FRD changed).
- AC10: `docs/guide/01-huong-dan-dung.md` has a note of at most 10 lines, in Vietnamese, under "Agents", that says in the decided words what a Việc, a lượt giao, a lần chạy, a phiên terminal, an Đội and a Giao lại are. Check: the section exists, `wc` of its lines is at most 10, and each Vietnamese word in it is one of section 8.
- AC11: the PM's answers are written, dated 2026-12-11, in section 8, and the last column of table G holds exactly those words. Check: section 8 lists the six decisions, and each Vietnamese word in the last column of table G is in section 8 (review).
- AC12 (a build task, about 40 lines; the EM owns `scripts/` and `package.json`): `scripts/glossary.check.mjs` reads the glossary section, and for each Rust type with its file, `table:` name and `wire:` name checks that it still exists in `src-tauri/src` (`pub struct Name`, `pub enum Name`, `CREATE TABLE name`, the quoted wire name in `msg.rs`), and exits 1 naming the missing one. It is the check of AC3 and catches a later rename. Check: exit code 0 on the glossary as approved; exit 1 on a copy with one name changed. The script's line is added to the `check` script of `package.json`. The notation of section 3 (a Rust type with its file, `table:`, `wire:`) is the format the script reads.
- AC13: no bare "phiên" in the glossary or the note: every "phiên" is followed by "terminal", "Claude" or "nền" (except in a quoted string of today's UI, which the document marks as today's). Check: `grep -inP "phiên(?! (terminal|Claude|nền))"` on the section and on the note returns only lines marked "today".
- AC14: no competitor name, label or wording in the document or the note. Check: `grep -inE "multica|orca|kiro|bridgemind|kandev|agent teams ai"` on both returns nothing. (Tracker names such as Jira and Linear are ikeTerm's own integrations and may appear.)

## 6. Out of scope

- Renaming any UI string, type, field, table, command, event or cap. Even a UI word the PM decided in section 8 is changed in the UI later (V1 for the work item, V2 for the others), with its own ticket.
- The Architecture Proposal itself (V0-5), the event envelope (V0-2), stable ids (V0-3), the state machines (V0-4).
- Agent instance, workspace, project, repository and the other words of 13.1 that the ticket does not list; D2 and D3 of the plan decide them. Where a word here needs one, it says "open".
- The "Việc"/"Task"/"Plan"/"Gate" wording of the FRDs: `docs/frd/` is generated from the flow pages and is not edited by hand (`.claude/rules/docs.md`).
- A glossary in English UI strings, the Library or ikeTerm's own skills.

## 7. Questions asked (all answered, section 8)

Each was a word fork. The answer changes documents now and a UI string only in the phase that builds the thing. Kept here as asked, with the options, for the record.

1. **Q1. Người dùng thấy gì cho "work item" (đơn vị việc có tiêu đề, trạng thái, cha, người nhận, tiêu chí nghiệm thu)?** (a) "Việc": UI đã dùng "Việc" cho phiếu và thẻ board (`AgentsBoard.tsx:517`), đề xuất. (b) "Task": khớp tiếng Anh nhưng trùng với Task của host hiện nay. (c) "Công việc": dài hơn, không trùng chữ nào trong UI.
2. **Q2. Khi đã có "Việc", Task của host (tức "execution": một lần giao việc cho agent, trong một thư mục, có trần quyền) hiện là gì?** (a) Giữ "Task" (không đổi UI; "Việc" và "Task" cùng nghĩa tiếng Anh nên dễ lẫn). (b) "Lượt giao": một lượt giao Việc cho agent, gồm nhiều lần chạy; đề xuất, tránh lẫn với "Việc". (c) Bỏ chữ riêng, chỉ hiện "Việc" và các "lần chạy" của nó (gộp execution vào Việc trên màn hình).
3. **Q3. "Attempt" có hiện cho người dùng không?** Hôm nay UI gọi nó là "lần chạy", đánh số 1, 2, 3 (`HostTasksView.tsx:203`), và cũng gọi lần chạy của quy trình là "lần chạy". (a) Giữ "lần chạy" cho attempt, gọi "lần chạy quy trình" cho workflow run, hiện số lần; đề xuất (không đổi gì). (b) Chỉ hiện lần mới nhất, ẩn số. (c) Đổi thành "lượt thử", tách hẳn khỏi "lần chạy quy trình".
4. **Q4. "Agent definition" và "Role".** Hôm nay UI gọi là "Role" (Framework, `en.ts:1233`), v3.0 coi "Role" chỉ là một trường của định nghĩa. (a) Giữ "Role" trên UI; tài liệu viết "agent definition" cho cùng thứ, đến V2 thêm trường rồi xem lại; đề xuất. (b) UI đổi sang "Định nghĩa agent" ngay từ V2. (c) Dùng "Vai trò" thay "Role" (đã có chữ này cho cột board và cho kiểu host, dễ lẫn).
5. **Q5. "Phiên" chỉ cái gì?** Hôm nay "phiên" là cả terminal của host, cả cuộc trò chuyện Claude, cả phiên `--bg`. (a) "Phiên terminal" cho PTY của host, "phiên Claude" cho cuộc trò chuyện, "phiên nền" cho `--bg`; đề xuất. (b) "Phiên" chỉ cuộc trò chuyện Claude, PTY của host gọi "terminal". (c) Giữ "phiên" trơn, tài liệu tự phân biệt.
6. **Q6. "Team" và "delegation".** Chưa có trong code, UI dùng từ này từ V2 (team) và V9 (delegation). (a) "Đội" cho team, "Giao lại" cho agent giao việc cho agent khác; đề xuất, vì "ủy quyền" đã gần nghĩa "Grant" (trần quyền) của host. (b) "Nhóm" và "Ủy quyền". (c) Giữ nguyên tiếng Anh "Team" và "Delegation".

## 8. Decisions of the PM (2026-12-11)

The PM took the recommendation of every question. The glossary of section 3 is final with these words.

- **D-V01-1 (Q1 = a):** the work item is **"Việc"**.
- **D-V01-2 (Q2 = b):** the host `Task` (the execution) is **"Lượt giao"**.
- **D-V01-3 (Q3 = a):** the attempt is shown as **"lần chạy"** with its number; the workflow run stays "lần chạy quy trình".
- **D-V01-4 (Q4 = a):** the agent definition keeps the UI word **"Role"**; documents say "agent definition" for it.
- **D-V01-5 (Q5 = a):** **"phiên terminal"** (host PTY), **"phiên Claude"** (the conversation), **"phiên nền"** (`--bg`). A bare "phiên" is never written in a new document or UI string (AC13).
- **D-V01-6 (Q6 = a):** the team is **"Đội"**, the delegation is **"Giao lại"**.

Defaults the EM decided at the same time, recorded in the ticket table: "and record" is a verb; the glossary goes in `docs/guide/02-kien-truc.md` because no v3.0 Architecture document exists yet; the name-check script (AC12) is built in this step.

Wire names and `PROTO` do not change (AC6 to AC8). No UI string changes in V0: "Lượt giao" reaches the UI with V1, "Đội" with V2, "Giao lại" with the delegation phase (V9), and "phiên" is split where those screens are next touched.
