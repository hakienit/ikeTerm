# Product Goal v3.0: discovery report and gap analysis

Date: 2026-12-09. Ticket: IKE-264. Status: **plan only**. No source file, configuration or existing document was changed for this report, and nothing was built, run or committed.

Input: `docs/product-goal-v3.0.md` (the owner's text, sections 1 to 20, read whole). Baseline: `docs/product-goal-v2.1.md`, `docs/product-goal-v2-discovery.md`, `docs/goal-v2.1-check.md`, `docs/p9-spec.md`, and the code on `main` at 764dea0 (Release 0.0.17).

## How to read this report

- **Evidence.** A claim about the code carries `file:line`. Paths are relative to the repository root; inside one table row a bare file name repeats the path given earlier in that row or section. A reference followed by **†** comes from a read-only audit by a helper agent and was not opened again by the author. Every line behind a top gap, a conflict or an "already built" roadmap row was opened again and carries no †. `UNCONFIRMED` marks an inference.
- **Status words.** `done`: the requirement is met in code today. `partial`: something real exists but the requirement as written is not met. `missing`: nothing in code.
- **Sizes**, in units this repository has already delivered:
  - **S**: one ticket (one or two commits), like IKE-232 (model field in the rule form).
  - **M**: one work package series of 3 to 6 tickets, like P9 group C (C2 resume, C3 sub-tasks).
  - **L**: a whole phase with its own spec, 6 to 8 packages and a QA round, like P4 (workflow engine) or P5 (remote host).
  - **XL**: more than one phase, or work that cannot be sized before a decision of section 5 is taken.
- **Competitor notes.** Four files in `docs/competitors/` dated 2026-12-09 were being written by other agents during this work. Used here: `agents-on-boards.md` (337 lines), `platform-and-goal.md` (621 lines when last read: sections 2.1 to 2.3, the matrix in 3, 4 and 8), `runtimes-and-protocols.md` (382 lines: sections 8 to 10, for conflict C1). `discovery-sweep.md` (231 lines): headings only. No web page was opened for this report.
- **Path key.** After its first full mention a file is cited by a short name. `task.rs`, `workflow.rs` (types) and `msg.rs` are in `src-tauri/src/host_proto/`. `store.rs`, `eventlog.rs`, `plan.rs`, `steprun.rs`, `remote.rs`, `lifecycle.rs`, `session.rs`, `server.rs` and `tasks.rs` are in `src-tauri/src/host/`. `engine.rs`, `orchestrator.rs`, `subtask.rs`, `monitors.rs`, `webhook.rs`, `phone.rs`, `phone_ops.rs`, `phone_web.rs`, `api.rs`, `review.rs`, `reactions.rs` are in `src-tauri/src/host/tasks/`. `runtime/mod.rs` and `sandbox.rs` are under `src-tauri/src/host/runtime/`. `git/...` is `src-tauri/src/git/`. TypeScript files are in `src/`.
- **Rows.** In the exhaustive tables a row is one bullet of the goal, except where bullets with the same status and the same evidence are joined in one row (for example 5.2 issue types, 6.4 states, 12.4 placement factors, 14.4 audit fields). Table 3.14 has a "control required" column in place of Size.
- **Labels.** C1 to C14 are the conflicts of section 5; G1 to G8 the top gaps listed at the start of section 3. Older decision labels used in the tables: D1 = C1 (runtime); D2 = is a project more than a repository (section 7, open question 3); D3 = is an agent instance its own record (C3; section 7, open question 1); D5 = C5 (workflow model); D7 = C7 (policy); D8 = C8 (extension integrity).
- v3.0 says it upgrades "v2.0" (`product-goal-v3.0.md:3`). The v2.0 text is not in the repository (`product-goal-v2.1.md:14`); the comparison below is against v2.1, which kept the v2.0 goal unchanged (`product-goal-v2.1.md:18`).

## 1. Summary

**What v3.0 changes.** v2.1 asked for a tool with which one developer runs agents on tasks and workflows. v3.0 asks for an operating system for an "AI engineering organization": the user states an outcome; the system plans, picks agents from an organization of teams, runs them on any host, checks the result itself and reports, under policies instead of per-run approvals. It adds two layers that have no counterpart today (Intelligence, Organization), a Jira-like task system, a visual workflow studio, a Home screen, and provider independence.

**How much exists.** Of 487 requirement rows in section 3: **121 done (25%), 218 partial (45%), 148 missing (30%)**. The lower half of the stack is largely built: daemon, sessions, IPC, event log, orchestrator, workflow engine, gates, remote host over SSH, extensions, bots, fence (v3.0 phases P0, P1, P6 are met or nearly; P3, P4, P5, P7 are half built). The upper half is thin: work items, agents as entities, Home, system-run verification.

**Three biggest gaps**

1. **No work item of ikeTerm's own.** The host `Task` is v3.0's Execution (section 4.1). Two boards show tabs and tracker tickets; a ticket given from the board runs in a Desktop tab and never reaches the host engine (`src/App.tsx:732-734`).
2. **No agent entity.** A Role is a prompt template; there is no definition version, permission ceiling, team, instance or assignment (section 3.6: 12 done of 70).
3. **Completion is the agent's word.** Tests and builds are run by agents that report `pass` or `fail` themselves (`src-tauri/src/host/steprun.rs:14`); the host runs no check (section 3.15).

**Three biggest risks**

1. **Breadth.** Read literally, v3.0 is several products (a Jira, a graph workflow builder, a multi-provider platform). Section 20 itself forbids over-engineering; without the scoping decisions of section 8 the work has no end.
2. **Autonomy ahead of the fence.** Policy-controlled runs, mid-run delegation and more runtimes all widen what runs without a person, while Windows has no fence and only Claude Code has one at all (`src-tauri/src/host/runtime/claude/sandbox.rs:1-8`).
3. **The platform vendor builds the same layer.** Claude Code ships agent view, agent teams, workflows and cloud projects (`docs/competitors/2026-12-09-platform-and-goal.md:171-196`); ikeTerm drives that CLI and cannot test with a re-login. What stays ikeTerm's own is local governance: host, gates, `decided_by`, fence, one board.


## 2. Delta v2.1 to v3.0

### 2.1 What is new

| v3.0 item | Where in v3.0 | What it adds over v2.1 |
| --- | --- | --- |
| Five shifts | lines 15 to 19 | Outcome instead of task; organization instead of agent list; autonomous execution instead of a workflow runner; any channel instead of Desktop; ecosystem instead of framework. v2.1 had none of these as goals: its mission stops at "operate a team of agents" (`product-goal-v2.1.md:20`). |
| Six layers | section 2 | A layer model. Two layers have no counterpart in v2.1: **Intelligence** (planning engine, context engine, agent selector, decision engine, evaluation engine) and **Organization** (registry, teams, capability registry, lifecycle manager). |
| 11-item navigation | 3.1 | Home, Desk, Tasks, Agents, Orchestrator, Workflows, Framework, Internal Agent, Hosts, Analytics, Settings. v2.1 names no navigation. |
| Home / Command Center | 3.2 | A global dashboard with 12 widgets and customisable dashboards. New. |
| Agent-aware terminal, named workspaces | 4.2, 4.3 | Each terminal shows agent id, execution id, runtime provider, current task, token usage; several named workspaces. New. |
| Jira-like task management | 5 | Own task hierarchy (initiative to subtask, custom types), 20 fields, 11 views, five kinds of assignee, ten AI functions. v2.1 only asks "create a task, assign and follow an agent" (M2, `product-goal-v2.1.md:36`). |
| Agent Organization | 6 | Departments, teams, leads; Agent Definition (18 fields) apart from Agent Instance (15 fields); a 13-state lifecycle; an Agent Board; capability matching. v2.1 has roles in a workflow and nothing above them. |
| Orchestration modes | 7.1 | Ten named modes, among them collaborative, event-driven, scheduled and policy-controlled autonomous execution. v2.1 has plan, workflow and monitor rules but never lists modes. |
| Delegation contract | 7.3 | Agent-to-agent delegation with 11 named fields and a global view of all delegations. v2.1 M3 says only "main agent spawns and manages subagents". |
| Workflow Studio | 8 | Node-based visual designer, code-defined workflows, 30 node kinds in four categories, sub-workflows, versioning, a 2D runtime canvas driven by real events, replay and comparison of executions. v2.1 M5 asks only to "observe the real runtime". |
| Internal Agent | 9 | The main natural-language interface to the whole app: ask, analyze, create, operate, report, with structured, permission-aware context retrieval. v2.1 has "internal agent, bot" as one line of a table. |
| Bots | 10 | Telegram listed first, Discord second; a fixed path Bot Gateway, Authentication, Application API, Task Engine, Orchestrator; eight security items. Telegram was already in the v2.0 source (M8) and is still not built. |
| Framework and Extension SDK | 11 | Thirteen component kinds (adds hooks, tools, hosts, runtimes, providers, libraries, templates, evaluations); signed packages, trusted publishers, compatibility validation; resolved configuration versioned per execution. |
| Placement and reliability | 12.4, 12.5 | Nine placement inputs; desired/observed reconciliation, idempotent dispatch, retry policy, checkpoint, resource quotas. |
| Event contract | 13.2 | Named events with correlation context, causation context and schema versions. |
| Governance modes | 14.3 | Manual, Assisted, Supervised Autonomous, Policy-controlled Autonomous, settable per project, agent, tool and operation. |
| Permission and approval by risk | 14.1, 14.2 | Capability permissions over 13 resource kinds; approval policy tiers by risk. |
| Autonomous quality gates | 15.1 | Completion is verified by the system (acceptance criteria, typecheck, lint, tests, build, security, diff review), not by the agent's word. |
| Continuous improvement | 15.2 | Evaluation data feeds agent selection, prompts, decomposition. |
| Non-functional targets, metrics | 16, 18 | Explicit reliability, performance, scalability targets ("design targets, not initial release commitments", line 1359) and 25 success metrics in four groups. |

### 2.2 What is unchanged

| Topic | v2.1 | v3.0 |
| --- | --- | --- |
| Mission | One developer runs a team of AI engineering agents (`product-goal-v2.1.md:20`) | Same, restated as "AI Engineering Organization" (1.2) |
| Central governance, distributed execution | Principle 1 | Principle 3, section 7 |
| Execution independent of the UI | Principle 2 | Principles 6, 7, 11; 12.2 "Desktop and Daemon must have independent lifecycles" |
| The user is in control | Principle 4 | Principles 2, 9, 12; section 14 |
| Local and remote hosts | "Local and Remote are equal execution targets" | 12.1 "Confirmed decision: Hybrid" |
| Single user, local-first to start | Implied by v2.0 decisions | Stated three times: principle 5, section 19 last paragraph, closing table ("Single-user, local-first; architecture ready to extend", line 1558) |
| Phase list | v2.0 phases 0 to 8 (`product-goal-v2-discovery.md:117-126`) | P0 to P8 with nearly the same names (section 17) |
| Method | Plan only, stop for approval | Section 20: plan only, human approval at gates, no over-engineering, no new dependencies without need |

### 2.3 What v3.0 drops or no longer mentions

| v2.1 item | In v3.0 | Consequence |
| --- | --- | --- |
| Milestones M1 to M9 | Replaced by one milestone per phase P1 to P8 | The M-table of `goal-v2.1-check.md` section 3 has no direct successor; section 6 below maps both. |
| "Tested on macOS, Windows and Linux on CI" (principle 3) | "Preserve cross-platform Desktop support where feasible" (line 1373) | Weaker. Needs the owner's word whether principle 3 still binds (question 9). |
| "Every start of work traces to a user approval; `decided_by` records it" (principle 4) | Not stated. 14.3 adds "Policy-controlled Autonomous Mode"; 14.4 lists audit fields. | A real tension, see conflict C7. |
| "Core-principle gaps are fixed before any new feature" (`product-goal-v2.1.md:29`) | Not stated | The open items of `goal-v2.1-check.md` section 5 (never run for real) would lose their priority. |
| External trackers (Jira, Linear, GitHub, GitLab tickets), Monitor | Not mentioned. Section 19 says the product is not "a replacement for existing engineering platforms". | The tracker board and Monitor exist in code and v3.0 neither keeps nor removes them. See conflict C2. |
| Phone web page, voice messages, webhooks in | Only "future mobile interface" and a Webhook workflow node | Built and shipped; v3.0 is silent. Treated here as kept ("preserve existing functionality", section 20). |
| Browser module, Source Control module | "Git operations", "change inspection" only | Kept, same reason. |
| Versions stay 0.0.N; original design only | Not goal-level | Unaffected. |

**Reading used in this report:** where v3.0 is silent about something that exists, it stays (section 20: "Preserve existing functionality unless a change is approved").

## 3. Capability map

**Top eight gaps**

| # | Gap | Evidence | Closed by |
| --- | --- | --- | --- |
| G1 | No work item owned by ikeTerm; the host `Task` is v3.0's Execution. | section 4.1; `src-tauri/src/host_proto/task.rs:111-140` | V1 |
| G2 | No agent entity: no definition version, permission ceiling, team, instance, assignee. | 3.6; `src-tauri/src/host_proto/workflow.rs:23-56` | V2 |
| G3 | Completion is the agent's own word; the host runs no typecheck, test or build. | 3.15; `src-tauri/src/host/steprun.rs:14` | V4 |
| G4 | Board actions and column auto-run execute in the Desktop: `deliver` pastes the prompt into a tab or makes a worktree and a tab (`src/App.tsx:910-965`), the host gets only a mirror Task (`src/App.tsx:733`). Only the Run dialog (`src/lib/useWorkflowRuns.ts:281`), the host Task view (`src/lib/useHostTasks.ts:171-178`) and the bot (`src/components/BotChat.tsx:94`, `:205`) call the host. | 3.5 | V1 |
| G5 | Worktrees are made only by the Desktop; a run started by a rule or a bot works in the folder it was given, and parallel steps share one folder. | 3.7 (7.5); `src-tauri/src/git/worktrees.rs:250` | V8 |
| G6 | One runtime; the request type and the fence are Claude-shaped. | 3.16; `src-tauri/src/host/runtime/mod.rs:317-322` | V10 |
| G7 | No Home, no single operations view, no host-wide run queue. | 3.3, 3.7 (7.6), 3.12 | V3 |
| G8 | No policy entity (governance modes, risk tiers) and no automatic retry: every unattended start is a monitor rule, every recovery is by hand. | 3.14, 3.12; `src-tauri/src/host/tasks/engine.rs:13` | V9, V5 |

One table per v3.0 section. Column 2 is always one of `done`, `partial`, `missing`. Sections 5, 6, 7, 8, 9, 12, 13 and 14 have one row per bullet of the goal; the others group bullets.

### 3.3 Product experience (v3.0 section 3)

| Requirement | Status | Evidence | Missing | Size |
| --- | --- | --- | --- | --- |
| 11-item primary navigation | partial | Two top-level views only: `export type View = "terminal" \| "agents"` (`src/components/TopBar.tsx:32`). The Agents view holds ten sub-tabs (`src/components/AgentsBoard.tsx:313`): list, board, quality, tasks, runs, hosttasks, timeline, evals, notes, extensions. Settings is a separate page with 18 sections (`src/components/settings/sections.ts:23-41`†). | Tasks, Agents, Orchestrator, Workflows, Framework, Internal Agent, Hosts and Analytics exist as sub-tabs, panels or Settings sections, not as destinations. Home does not exist. | M (regroup, no new data) |
| Modular, extensible navigation | missing | The view type is a closed union (`TopBar.tsx:32`). An extension adds a panel only inside the Extensions sub-tab or a run's detail (`src-tauri/src/host_proto/workflow.rs:221`). | A registry of views. | M |
| Customize workspace, pin views | missing | Only the last Agents sub-tab is remembered (`AgentsBoard.tsx:331-338`†). | Pinning, saved view sets. | M |
| Open multiple panels | partial | Several side panels open at once; in a narrow window the first one closes (`src/App.tsx:1030-1038`†). | Free docking of views. | M |
| Switch project without losing execution context | done | Terminals live in the host and are re-attached (`src/app/useSessionStore.ts:45-77`†); the grid mixes repos (`src/App.tsx:159`†). | | |
| Home / Command Center screen | missing | No dashboard component; grep `dashboard\|HomeView` finds only an icon name (`TopBar.tsx:174`†). | The screen. | M |
| Data for the 12 widgets | partial | Exists, scattered: running agents (`TopBar.tsx:153-165`†), workflow runs (`src/components/WorkflowRunsView.tsx:107`†), pending approvals (`src/components/ApiQueue.tsx:38-41`†, gates `src/components/HostTasksView.tsx:113-129`†), failed runs (`src/components/QualityPanel.tsx:24-29`), host health (`src/components/HostLostBanner.tsx:9-19`†), recent activity and cost per day (`src/components/HostTimelineView.tsx:89-93`†, `:260`†), tokens (`src/components/UsageView.tsx:33-34`†). | Active projects, execution queue, resource consumption per host, daily/weekly summary have no source today. | S each |
| Customizable dashboards | missing | none | | M |
| Operational notifications | partial | OS notifications for agent done or waiting, monitor events, new approval requests (`src/lib/notify.ts:4`†, `src/app/useAgentNotices.ts:18-22`†, `src/lib/useApiRequests.ts:99`†). | A notification centre; notices for failed runs and unhealthy hosts. | S |

### 3.4 Desk (v3.0 section 4)

| Requirement | Status | Evidence | Missing | Size |
| --- | --- | --- | --- | --- |
| Multiple terminal panels, flexible grid | done | Split tree (`src/lib/paneTree.ts:6`†), up to 16 panes (`src/app/usePaneGrid.ts:6`†). | | |
| Multiple projects, repositories, sessions | done | Sidebar repo, worktree, tab tree (`src/components/sidebar/Sidebar.tsx:91`†). | | |
| Persistent workspace layout, restore sessions and arrangement | done | `SavedSession` = tabs + grid + tree (`src/lib/session.ts:16-17`); Claude tabs resume (`session.ts:70`). | | |
| Session naming and grouping | partial | A typed name wins (`src/types.ts:24`). Grouping is fixed: repo then worktree. | Custom groups. | S |
| Git operations | done | Commit, branch, merge, rebase, stash, blame, conflicts (`src/components/changes/ChangesPanel.tsx:19`†, `changes/BranchBar.tsx`†). | | |
| Worktree management | done | Add (`src/App.tsx:576`), remove with dirty check (`src-tauri/src/git/worktrees.rs:291`). | Desktop only: see 3.7 row "Automatic provisioning". | |
| File explorer | partial | Read-only tree inside the Changes panel (`ChangesPanel.tsx:26`†). | A general explorer. | S |
| Editor integration | done | "Open with" installed editors (`src/components/OpenWithMenu.tsx:29-33`†). | | |
| Agent-to-terminal binding | partial | A tab knows its Claude session (`src/types.ts:34`) and status (`src/types.ts:157`). | No agent identity to bind to. | with 3.6 |
| Agent execution inspection | partial | Flow board of a session's subagents and workflow agents (`src/lib/agentFlow.ts:4`), job trace (`src/components/TraceChain.tsx`). | For headless host runs only the final text is kept (`src-tauri/src/host_proto/task.rs:311`); no live transcript. | M |
| Session recovery, reconnect to background executions | done | Re-attach with replay from a 4 MB ring (`src-tauri/src/host/mod.rs:54`, `msg.rs:410-412`). | | |
| 4.2 Terminal exposes project, repository, worktree, branch, session status, process status | done | `Tab.repo`, `cwd`, `pid`, `exited` (`src/types.ts:8-14`); branch from the worktree list; status from `AgentInfo`. | | |
| 4.2 Terminal exposes Agent ID, Execution ID, Runtime Provider, Current Task | missing | Not on `Tab` (`src/types.ts:3-41`). | Fields, and something to fill them. | S after 3.6 |
| 4.2 Token usage, execution logs per terminal | partial | Context tokens in the pane header (`src/app/Pane.tsx:128-131`†); usage by session (`src/types.ts:174-186`). | Cost per terminal. | S |
| 4.2 Jump terminal to Task / Agent / Workflow | missing | Link exists only from a board card to the terminal (`AgentsBoard.tsx:717`†). | Reverse links. | S |
| 4.3 Project-specific desk configurations, multiple named workspaces | missing | One `session.json` (`src-tauri/src/state.rs:106-114`†). | Named layouts. | M |

### 3.5 Task management (v3.0 section 5), exhaustive

There are two boards and one list today. **Board A**: cards are Claude terminal tabs, four fixed columns (`src/components/AgentsBoard.tsx:127-133`). **Board B**: cards are tracker tickets from `"jira" \| "linear" \| "github" \| "gitlab"` (`src/lib/tickets.ts:9`), columns configurable per repo with a handler, a tracker status and an auto switch (`src/lib/boardColumns.ts:12-26`). **List**: host Tasks, Plans and gates (`src/components/HostTasksView.tsx:145-246`†). ikeTerm owns no work item (section 4.1).

| Requirement | Status | Evidence | Missing | Size |
| --- | --- | --- | --- | --- |
| 5.1 Kanban Board | partial | Boards A and B above. | A board over ikeTerm's own work items; host Tasks, Plans and runs are not on any board. | M |
| 5.1 List View | partial | Ticket list (`src/components/TasksView.tsx:114`†), host Task list. | Same: no own items. | S |
| 5.1 Backlog | missing | grep `backlog` in `src`: none†. | | S after entity |
| 5.1 Timeline / Gantt | missing | `HostTimelineView` is an event log, not a schedule. | | M |
| 5.1 Calendar | missing | none†. | | M |
| 5.1 Task Detail | partial | Host Task detail (`HostTasksView.tsx:169`†); ticket detail (`TasksView.tsx:375-444`†). | One detail page joining item, runs, cost, PR. | M |
| 5.1 Dependency Graph | missing | Plan step dependencies shown as text (`HostTasksView.tsx:471`†). | | M |
| 5.1 My Work | partial | Ticket scope `assigned \| created \| open` (`src/lib/tickets.ts:10`); "needs you" column (`AgentsBoard.tsx:129`). | | S |
| 5.1 Agent Work | missing | No agent to group by. | | S after 3.6 |
| 5.1 Team Work | missing | No team. | | S after 3.6 |
| 5.1 Global Project Overview | partial | "All repos" scope (`AgentsBoard.tsx:941`†). | Progress per project. | S |
| 5.2 Initiative, Epic, Story, Task, Subtask | missing | No type or parent on any entity (`src-tauri/src/host_proto/task.rs:111-140`). | Work item entity. | L (whole 5.2 + 5.3) |
| 5.2 Bug, Technical Debt, Research, Incident | missing | same | | in L |
| 5.2 Custom Issue Types | missing | same | | M |
| 5.2 Configurable hierarchy, project-specific workflows | partial | Board columns are per repo (`src/lib/framework.ts:68`). | Hierarchy. | M |
| 5.3 Task ID | partial | Host Task id (`task.rs:112`); ticket key from the tracker. | A human key (PREFIX-12). | in L |
| 5.3 Title | done | `task.rs:113` | | |
| 5.3 Description | partial | The prompt (`task.rs:115`). | A description apart from the prompt. | in L |
| 5.3 Acceptance Criteria | missing | Only as words in role prompts (`src/lib/frameworkSeed.ts:40-41`†). | | in L |
| 5.3 Type | missing | | | in L |
| 5.3 Priority | missing | | | in L |
| 5.3 Status | partial | `TaskObserved` new, running, succeeded, failed, cancelled (`task.rs:30`): derived from runs, not set by a person. | A workflow status. See 5.5. | in L |
| 5.3 Labels | partial | Tracker labels on a ticket (`tickets.ts:20`). | Own labels. | in L |
| 5.3 Components | missing | | | in L |
| 5.3 Project | missing | | | D2 |
| 5.3 Repository | done | `Task.repo`, `cwd` (`task.rs:116-117`). | | |
| 5.3 Assignee | missing | The host Task has none; a ticket shows the tracker's (`tickets.ts:22`). An assignment records ticket, way, job, folder (`src/lib/assign.ts:10-19`). | | in L |
| 5.3 Reporter | partial | `decided_by` and `origin` say who started it (`task.rs:133-139`). | | in L |
| 5.3 Due Date | missing | | | in L |
| 5.3 Dependencies | partial | Between Plan steps only (`task.rs:209`). | Between items. | M |
| 5.3 Parent Task | partial | `PlanLink`, `RunLink` (`task.rs:244-260`); a sub-task's parent only in `origin` (`src-tauri/src/host/tasks/subtask.rs:89`). | A parent column. | S |
| 5.3 Sprint / Milestone | missing | | | M |
| 5.3 Estimate | missing | | | S |
| 5.3 Attachments | missing | | | M |
| 5.3 Comments | missing | | | M |
| 5.3 Activity History | partial | The event log by task id (`src-tauri/src/host/tasks.rs:233-237`), 30 days. | A per-item history that outlives the log. | S |
| 5.4 Assign to Human | missing | | | in L |
| 5.4 Assign to Individual Agent | missing | A card is given to a workflow and a tab or worktree: `where: { kind: "new" } \| { kind: "tab" }` (`src/components/RunWorkflowDialog.tsx:32`). | | M |
| 5.4 Assign to Agent Team | missing | | | after 3.6 |
| 5.4 Assign to Orchestrator | partial | "Propose a Plan" for a host Task (`msg.rs:87`); not from a board card. | | S |
| 5.4 Assign to Workflow | partial | From Board B, but it runs in a Desktop tab; the host only gets a mirror Task with no run (`src/App.tsx:732-734`). From the Run dialog it reaches the host engine (`wfrun.start`, `src-tauri/src/host/tasks/engine.rs:147`). | Board to host engine. | M |
| 5.4 AI task generation | partial | The bot proposes a task or a run (`src/lib/bot.ts:6-7`); an agent proposes up to five sub-tasks (`subtask.rs`, `docs/p9-spec.md:289-313`). | Generating work items. | S |
| 5.4 Task decomposition | partial | Plan: an agent proposes steps with dependencies, the host checks them (`src-tauri/src/host/plan.rs:24-25`, `plan.rs:61`). | Steps are runs, not child items. | M |
| 5.4 Acceptance Criteria generation | missing | | | S |
| 5.4 Task estimation | missing | | | S |
| 5.4 Agent recommendation | missing | Only role-to-repo-agent matching by name (`src/lib/framework.ts:87`), which 6.6 forbids as the only basis. | | M |
| 5.4 Automatic assignment | partial | By column (`src/App.tsx:889`, `App.tsx:1095-1100`) and by in-app monitor: both run in the Desktop and stop with it. Host monitor rules do it on the host (`src-tauri/src/host/tasks/monitors.rs:343`). | One path, on the host. | M |
| 5.4 Dependency detection | missing | | | M |
| 5.4 Execution progress synchronization | partial | Board cards follow the tab; `RunProgress` on a run (`workflow.rs:440-443`). | Item status from runs by rule. | S |
| 5.4 Automated completion reporting | partial | `RunTrace.report`, `Execution.result` (`workflow.rs:346`, `task.rs:311`); the bot reports back (IKE-259, 88ef9b8). | On the item. | S |
| 5.4 Result verification | partial | Fix loop on findings (`src-tauri/src/host/steprun.rs:46-48`), `after_result` gate (`task.rs:50`). See 3.15. | | see 3.15 |
| 5.5 Task state independent of execution state | partial | Two enums exist: `TaskObserved` (`task.rs:30`) and `ExecutionObserved` (`task.rs:38`), plus `RunPhase` waiting (`task.rs:79`). But the Task's state is **derived** from its runs (`tasks.rs:859-863`), which is the "blind mapping" 5.5 forbids. | A work item status that only rules or people change. | in L |

### 3.6 Agent Organization (v3.0 section 6), exhaustive

There is no agent entity. A **Role** is a prompt template with a model and skills (`src-tauri/src/host_proto/workflow.rs:23-56`); a repo may bind a role to one of its `.claude/agents` files (`src/lib/framework.ts:55`).

| Requirement | Status | Evidence | Missing | Size |
| --- | --- | --- | --- | --- |
| 6.1 Organization | missing | | The data folder stands for it (single user). | none needed |
| 6.1 Department | missing | | | S |
| 6.1 Team | missing | Roles used by one workflow (`engine.rs:174-175`). | Entity. | S |
| 6.1 Team Lead | missing | The workflow canvas still labels the lead "your Claude tab" (`src/components/settings/WorkflowCanvas.tsx:134`), a leftover from before the own orchestrator. | | S |
| 6.1 Main Agent | partial | The Plan proposer (`plan.rs:28-35`). | Identity. | with definition |
| 6.1 Specialist Agent | partial | Role. | | with definition |
| 6.1 Subagent | partial | Seen in transcripts (`src/types.ts:189-198`); sub-task proposals. | Host-owned record. | M |
| 6.1 Background Worker | partial | A headless Execution (`task.rs:44`). | | none |
| 6.1 Configurable, not hardcoded | done | Roles are data, seeded and editable (`role.save`, `msg.rs:100`). | | |
| 6.2 Identity, Name, Description | done | `id`, `name`, `summary` (`workflow.rs:24-27`). | | |
| 6.2 Role | partial | The Role is the definition; no separate role field. | | S |
| 6.2 Responsibilities | partial | `inputs`, `outputs`, `done` (`workflow.rs:42-47`). | | none |
| 6.2 Instructions | done | `instruction` (`workflow.rs:30`). | | |
| 6.2 System Prompt | partial | The host appends words (`src-tauri/src/host/runtime/mod.rs:111`); not per role. | Per-agent field. | S |
| 6.2 Model Configuration | done | `model`, `effort` (`workflow.rs:33-35`). | | |
| 6.2 Runtime Configuration | missing | Runtime is chosen per run (`workflow.rs:461`). | Per agent. | S |
| 6.2 Skills | done | `skills` by scope and name (`workflow.rs:12-19`, `:52`). | | |
| 6.2 Rules | missing | Rules are library items read from disk (`src/types.ts:310`), not attached to a role. | | S |
| 6.2 Tools | missing | Allow and deny lists are per run or Grant (`task.rs:162-165`). | Per agent. | S |
| 6.2 MCP Integrations | partial | `mcp`, `avoid_mcp` are hints in the prompt (`workflow.rs:36-40`); real servers only from an extension (`workflow.rs:210-212`). | | S |
| 6.2 Memory Configuration | partial | Repo notes read by every headless run (`store.rs:250-259`). | Per agent. | S |
| 6.2 Permissions | missing | Per run or Grant only. | Per agent ceiling. | M |
| 6.2 Resource Budget | missing | `Limits` per run (`runtime/mod.rs:73-78`). | Per agent. | S |
| 6.2 Delegation Policy | missing | Fixed in code: 5 sub-tasks, parent's ceiling (`docs/p9-spec.md:297-298`). | As data. | S |
| 6.2 Output Contract | partial | One fixed schema for every step (`steprun.rs:14`). | Per agent. | M |
| 6.2 Evaluation Criteria | missing | | | S |
| 6.3 Agent Instance ID | missing | The Execution id is the nearest (`task.rs:284`). | D3. | S |
| 6.3 Definition Version | missing | A run keeps a snapshot of its roles (`engine.rs:191`); no version number. | | S |
| 6.3 Parent Agent | missing | | | S |
| 6.3 Team | missing | | | S |
| 6.3 Assigned Task | done | `Execution.task_id` (`task.rs:285`). | | |
| 6.3 Execution | done | It is the Execution. | | |
| 6.3 Runtime Session | done | `runtime_session` (`task.rs:305`). | | |
| 6.3 Host | partial | Implicit: the host that holds the row. | A host id on the record. | S |
| 6.3 Worktree | partial | `Task.cwd` (`task.rs:116`). | | none |
| 6.3 Status | done | `observed`, `outcome` (`task.rs:291`, `:319`). | | |
| 6.3 Current Activity | partial | `run_phase` running, waiting, idle (`task.rs:330`). | What it is doing (tool, file). | M |
| 6.3 Resource Usage | partial | `cost_usd`, `turns` (`task.rs:308-310`). | CPU, memory, tokens. | S |
| 6.3 Last Heartbeat | missing | The adapter's process is watched; no heartbeat field. | | S |
| 6.3 Output | partial | Final text, 16 KiB (`task.rs:311`). | Stream. | M |
| 6.3 Error State | done | `failure`, `limit_kind` (`task.rs:322-325`). | | |
| 6.4 Draft, Configured, Available | missing | A role has no state. | | S |
| 6.4 Assigned | missing | | | S |
| 6.4 Starting, Running, Waiting | done | `ExecutionObserved`, `RunPhase` (`task.rs:38`, `:79`). | | |
| 6.4 Delegating | missing | | | S |
| 6.4 Paused | missing | No pause; a run is cancelled and later resumed from its failed step (`msg.rs:147`). | | M |
| 6.4 Completed, Failed, Cancelled | done | `RunOutcome` (`task.rs:75`). | | |
| 6.4 Terminated | partial | `Lost` (`task.rs:38`). | | none |
| 6.4 Availability apart from execution status | missing | | | S |
| 6.5 See all Agents | partial | Board A shows Claude tabs; roles are in Settings (`src/components/settings/FrameworkPanel.tsx`). | One board of definitions and what each is running. | M |
| 6.5 Group by team, role or project | partial | Evaluations group by role (`workflow.rs:523-528`); boards group by repo. | | S |
| 6.5 See active assignments | partial | Step to role in a run (`workflow.rs:352-354`). | | S |
| 6.5 Inspect current work | partial | Terminal tail on a card (`AgentsBoard.tsx:625-765`†). | For headless runs. | M |
| 6.5 Monitor Agent health | partial | `agent.status` (`src-tauri/src/host/agentwatch.rs:51`). | | S |
| 6.5 Parent/Child relationships | partial | Flow board from transcripts (`src/lib/agentFlow.ts`). | Host data. | M |
| 6.5 Inspect delegation trees | missing | | | M |
| 6.5 Pause, resume, terminate | partial | Cancel (`msg.rs:74`), resume a failed run (`msg.rs:147`). | Pause. | M |
| 6.5 Reassign tasks | missing | | | S |
| 6.5 Open associated terminal sessions | partial | From a tab card, yes. For a host run no: the Desktop only starts `mode: "headless"` (`src/lib/hostTasks.ts:59`) although the host has an interactive mode (`task.rs:44`). | | M |
| 6.5 Inspect Agent output and logs | partial | Result text; transcript digest for tabs. | | M |
| 6.6 Match on required skills | missing | Roles are named by the workflow author (`workflow.rs:63`). | A selector. | L (all of 6.6) |
| 6.6 Supported runtimes | missing | One runtime (`runtime/mod.rs:319`). | | in L |
| 6.6 Project context | partial | Repo agent binding per repo (`framework.ts:55`). | | in L |
| 6.6 Tool availability | missing | | | in L |
| 6.6 Permission scope | partial | A run that exceeds its Grant is refused (`engine.rs:186`). | | in L |
| 6.6 Previous evaluation results | partial | Figures exist per role and model (`workflow.rs:534-565`); nothing reads them to choose. | | in L |
| 6.6 Resource availability | partial | Least-busy host (`workflow.rs:637-641`). | | in L |
| 6.6 Cost constraints | partial | Budget limit per run (`runtime/mod.rs:75`). | | in L |
| 6.6 User preferences | partial | Binding, model per role. | | in L |
| 6.6 Not by name or description only | missing | The only automatic match today is by name words (`framework.ts:83-96`). | | in L |

### 3.7 Orchestration (v3.0 section 7), exhaustive

| Requirement | Status | Evidence | Missing | Size |
| --- | --- | --- | --- | --- |
| 7.1 Single Agent Execution | done | `execution.start` (`msg.rs:72`). | | |
| 7.1 Sequential | done | `Arrangement::Sequence` (`workflow.rs:70-73`); Plan `depends_on`. | | |
| 7.1 Parallel | done | Up to `max_parallel`, default 2, max 4 (`engine.rs:40-41`). | A ceiling above 4. | S |
| 7.1 Hierarchical Delegation | partial | Plan steps; sub-task proposals after a run, each approved by the user. | Mid-run delegation. Conflict C6. | L |
| 7.1 Collaborative | missing | Agents do not talk through the host; `{{prev}}` passes text forward (`steprun.rs:130-133`). | | L |
| 7.1 Workflow-driven | done | Engine (`engine.rs:1-18`). | | |
| 7.1 Event-driven | partial | Host monitors and webhooks wake a rule (`src-tauri/src/host/tasks/webhook.rs:189`); extension reactions on run events (`src-tauri/src/host/tasks/reactions.rs:488`). | Triggers on ikeTerm's own events for the user (not only extensions). | M |
| 7.1 Scheduled | done | Monitor `every_sec` (`msg.rs:446`), approved rule with an hourly cap (`monitors.rs:436`). | | |
| 7.1 Human-in-the-loop | done | Gates `before_run`, `after_result`, `stage` (`task.rs:50`); manual stages (`workflow.rs:80-81`). | | |
| 7.1 Autonomous within approved policies | partial | Monitor rules: approved once, sandbox on, hourly cap (`docs/goal-v2.1-check.md:24`). | A general policy. D7. | L |
| 7.2 Objective interpretation | partial | Bot and Plan proposer. | | phase V6 |
| 7.2 Task planning | done | `plan.propose` (`msg.rs:87`), schema-checked (`plan.rs:61`). | | |
| 7.2 Task decomposition | done | Plan steps, at most 20 (`plan.rs:12`). | | |
| 7.2 Agent selection | missing | See 6.6. | | L |
| 7.2 Agent assignment | missing | | | M |
| 7.2 Delegation governance | partial | Grant as ceiling, never widened (`task.rs:142-143`, `task.rs:200-201`). | Delegation record. | M |
| 7.2 Dependency management | done | `depends_on`, cycle check (`plan.rs:3-5`). | | |
| 7.2 Execution placement | partial | `Placement.host` accepts only `local` (`src-tauri/src/host/tasks/orchestrator.rs:111-112`). The Desktop picks a host before it sends (`docs/p9-spec.md:383-384`). | The orchestrator does not place. | L |
| 7.2 Resource scheduling | partial | `max_parallel` per run only; no host-wide queue. | | M |
| 7.2 Approval management | done | Gates and queue. | Scattered: see 3.14. | |
| 7.2 Progress monitoring | done | `wfrun.step`, `plan.step` pushes (`engine.rs:971`, `orchestrator.rs:443`). | | |
| 7.2 Result aggregation | partial | `merge_trace` (`steprun.rs:99`); `prev_text`. | A final report object. | S |
| 7.2 Verification | partial | Fix loop, gates. See 3.15. | | |
| 7.2 Recovery | partial | `lost` on restart (`tasks.rs:893-897`); `wfrun.resume` by the user (`msg.rs:147`). "Nothing is retried" (`engine.rs:13`, `orchestrator.rs:13`). | Automatic retry by policy. | M |
| 7.2 Final reporting | partial | `RunTrace.report`. | | S |
| 7.3 Parent Agent, Child Agent | missing | No agent identity. | | with 3.6 |
| 7.3 Delegation ID | missing | | | S |
| 7.3 Task Scope | partial | Step prompt (`task.rs:208`). | | none |
| 7.3 Input Context | partial | Results of the steps it depends on (`plan.rs:22`). | | none |
| 7.3 Allowed Capabilities | done | Grant `allow`, `deny`, `modes`, `runtimes` (`task.rs:149-165`). | | |
| 7.3 Permissions | done | Grant `permission_modes`, `dirs` (`task.rs:159`, `:171`). | | |
| 7.3 Resource Budget | done | Grant `limits` (`task.rs:168`). | | |
| 7.3 Deadline | partial | `max_seconds` (`runtime/mod.rs:77`). | A date. | S |
| 7.3 Completion Criteria | partial | Role `done` text (`workflow.rs:47`). | Checked criteria. | M |
| 7.3 Output Contract | partial | Fixed JSON schema (`steprun.rs:14`). | | M |
| 7.3 Global visibility of delegations | missing | | | M |
| 7.4 Multiple Projects, Repositories, Agents | done | Runs are independent Tasks with their own folder. | | |
| 7.4 Multiple Worktrees | partial | A run takes any folder; the host creates none. | | see 7.5 |
| 7.4 Multiple Hosts | partial | Each host runs its own; nothing spans two. | | L |
| 7.4 Multiple Runtime Providers | missing | `Registry::standard` registers Claude, and a fake in debug builds (`runtime/mod.rs:317-322`). | D1. | L |
| 7.4 Multiple Workflows | done | | | |
| 7.4 Independent lifecycle per execution | done | `task.rs:283-334`. | | |
| 7.5 Automatic provisioning | partial | Desktop only (`src/App.tsx:576`, `git/worktrees.rs:250`). No worktree code in the host. | Host-side provisioning: a rule-started run works in the folder it was given. | M |
| 7.5 Branch creation | partial | Desktop (`git/worktrees.rs:144`). | same | in M |
| 7.5 Agent-to-worktree binding | partial | Tab `cwd`; Task `cwd`. | | |
| 7.5 Parallel work isolation | partial | The parallel steps of one stage share one folder (`workflow.rs:457-458`: "the folder every step runs in"). | A worktree per parallel step. | M |
| 7.5 Conflict detection | partial | Conflict UI in Source Control (`src/lib/conflicts.ts`). | Between agents' worktrees. | M |
| 7.5 Change inspection | done | Diff of a task's folder on the host (`msg.rs:235-238`). | | |
| 7.5 Commit management | done | Source Control. | | |
| 7.5 Merge preparation | done | PR from a task (`msg.rs:239`, `src-tauri/src/host/tasks/review.rs:34`). | | |
| 7.5 Cleanup policies | partial | Manual remove with dirty and unpushed check (`git/worktrees.rs:286-291`). | A policy. | S |
| 7.5 Destructive git needs authorization | partial | For the user: `force` flags behind confirm dialogs (`git/branches.rs:155`, `git/worktrees.rs:220-221`). For an agent: tool rules of the run only. | A git-specific rule for agents. | M |
| 7.6 All active executions | partial | Per host, in three sub-tabs. | One view. | M |
| 7.6 Agent hierarchy | missing | | | M |
| 7.6 Execution dependencies | partial | Text. | | M |
| 7.6 Execution queues | missing | No queue exists. | | M |
| 7.6 Host assignments | partial | Host picker per view (`WorkflowRunsView.tsx:415`†). | | S |
| 7.6 Workflow relationships | done | Task carries `run` link (`task.rs:132`). | | |
| 7.6 Running processes | partial | Sessions list (`msg.rs:53`), CPU and memory per tab (`src/types.ts:47`). | For headless runs. | S |
| 7.6 Blocked tasks | partial | Gates pending. | | S |
| 7.6 Errors | partial | Timeline, Quality. | | S |
| 7.6 Approval checkpoints | done | `ApiQueue`, gate alerts. | | |
| 7.6 Navigate to Agent, Session, Workflow, Task | partial | Run to Task yes; Task to terminal no. | | S |

### 3.8 Workflow Studio (v3.0 section 8), exhaustive

Today's model is a **list of stages**: each stage has steps by role, runs them in sequence or in parallel, may have a fix loop and may end in a gate (`workflow.rs:92-105`). The diagram draws that list as a vertical chain with React Flow; nodes cannot be connected (`nodesConnectable={false}`, `src/components/settings/WorkflowCanvas.tsx:199`) and dragging only reorders stages (`WorkflowCanvas.tsx:204-208`). `@xyflow/react` is already a dependency (`package.json:31`).

| Requirement | Status | Evidence | Missing | Size |
| --- | --- | --- | --- | --- |
| 8.1 Visual Node-based Designer | partial | Above. | Free graph, edges. D5. | L |
| 8.1 Code-defined Workflows | missing | The older Desktop path generates Claude Workflow scripts per stage (`src/lib/stageScript.ts`); the host takes data only ("Plain data, no code", `workflow.rs:1-2`). | | L |
| 8.1 YAML/JSON configuration | done | `WorkflowBundle` JSON export and import (`workflow.rs:134-142`, `msg.rs:116-120`). | | |
| 8.1 Workflow Templates | done | Built-in workflows (`workflow.rs:115-116`). | | |
| 8.1 Workflow Libraries | partial | Extensions ship bundles (`workflow.rs:207-209`). | | S |
| 8.1 Workflow Versioning | partial | Schema version 2 (`workflow.rs:10`); snapshot per run (`store.rs:118`). | Version per workflow. | S |
| 8.1 Reusable Subworkflows | missing | | | M |
| 8.1 Shared canonical contract | done | One schema for Desktop, host and bundles (`workflow.rs:1-3`). | | |
| 8.2 Start, End | partial | Implicit; drawn as caps (`WorkflowCanvas.tsx:123-154`). | | none |
| 8.2 Condition | missing | | | in L |
| 8.2 Switch | missing | | | in L |
| 8.2 Loop | partial | Fix loop only (`workflow.rs:84-90`). | | in L |
| 8.2 Parallel, Join | partial | Inside one stage; the stage end is the join. | Across stages. | in L |
| 8.2 Wait | partial | Manual stage (`workflow.rs:80-81`). | Timer. | S |
| 8.2 Retry | missing | | | M |
| 8.2 Checkpoint | partial | Each finished stage is kept; resume starts at the failed one (`docs/p9-spec.md:277`). | | none |
| 8.2 Invoke Agent | done | Step with a role (`workflow.rs:60-66`). | | |
| 8.2 Spawn Subagent | missing | | | with C6 |
| 8.2 Delegate Task | missing | | | with C6 |
| 8.2 Agent Group | partial | Parallel stage. | | none |
| 8.2 Agent Handoff | partial | `{{prev}}` (`workflow.rs:64`). | | none |
| 8.2 Agent Review | partial | A reviewer role plus fix loop. | | none |
| 8.2 Git Operation | missing | Every step is an agent run. | Non-agent steps. | L (all engineering nodes) |
| 8.2 Code Execution | missing | | | in L |
| 8.2 File Operation | missing | | | in L |
| 8.2 Test Execution | missing | Desktop has a check command per worktree (`git/checks.rs:135`); not a step. | | in L |
| 8.2 Build | missing | | | in L |
| 8.2 Deployment | missing | | | in L |
| 8.2 API Request | missing | An extension's reaction may call HTTPS (`docs/product-goal-v2.1.md:123`). | | in L |
| 8.2 MCP Tool | partial | Through the agent of a step (`workflow.rs:210-212`). | As a node. | in L |
| 8.2 External API | missing | | | in L |
| 8.2 Webhook | partial | Inbound webhook wakes a monitor (`webhook.rs:189`). | As a node. | S |
| 8.2 Notification | missing | | | S |
| 8.2 Approval | done | Stage gate (`workflow.rs:102-104`). | | |
| 8.2 Schedule | partial | Monitor rule starts a workflow. | As a trigger of the workflow itself. | S |
| 8.2 Event Trigger | partial | same | | S |
| 8.3 Sequential, Parallel | done | | | |
| 8.3 Conditional, Branching | missing | | | in L |
| 8.3 Looping | partial | Fix loop, at most `max` rounds. | | |
| 8.3 Retry | missing | `engine.rs:13`. | | M |
| 8.3 Timeout | done | `max_seconds` per step; default two hours (`runtime/mod.rs:76-77`). | | |
| 8.3 Cancellation | done | `wfrun.cancel` (`msg.rs:143`). | | |
| 8.3 Compensation | missing | | | L |
| 8.3 Checkpoint, Resume | done | `wfrun.resume` (`engine.rs:369`). | | |
| 8.3 Explicit, deterministic semantics | done | `engine_pass` is idempotent, state in the database (`engine.rs:7-10`). | | |
| 8.4 Runtime canvas: nodes, connections, order | partial | Runs are shown as a list of stages and steps with states (`WorkflowRunsView.tsx`). | A canvas for a run. Reuse `WorkflowCanvas` read-only. | M |
| 8.4 Active, Completed, Failed, Waiting, Skipped nodes | partial | `StepState` has all five (`task.rs:65`); shown in the list. | On a canvas. | in M |
| 8.4 Agent Assignments | partial | Role per step. | | in M |
| 8.4 Subagent Delegation | missing | | | with C6 |
| 8.4 Node Inputs, Outputs | partial | In the step's Task (`workflow.rs:349`). | Shown per node. | S |
| 8.4 Execution Duration | partial | Execution start and end (`task.rs:294-295`). | Per node. | S |
| 8.4 Retry Count | partial | `round`, `attempt` (`workflow.rs:371`, `task.rs:287`). | | S |
| 8.4 Errors, Logs | partial | `note`, `failure`. | Logs. | M |
| 8.4 Resource Usage | partial | Cost and turns per Execution. | | S |
| 8.4 Zoom, Pan, Select, Inspect | partial | In the designer (`WorkflowCanvas.tsx:197-203`). | For a run. | in M |
| 8.4 Follow paths, live events | partial | Pushes `wfrun.step` reach the Desktop (`engine.rs:987-990`). | | in M |
| 8.4 Execution history | done | Runs kept, 200 newest (`docs/p9-spec.md:344`). | | |
| 8.4 Compare executions | missing | | | M |
| 8.4 Inspect failures, retry or resume | done | Two buttons on a failed run (`docs/p9-spec.md:281`). | | |
| 8.4 Based on real events | done | The list is drawn from host state, not animation. | | |
| 8.5 Execution Trace | partial | Timeline filtered by run; `TraceChain` for Desktop jobs. | Per-run trace view. | S |
| 8.5 Node-level Input/Output | partial | as 8.4 | | S |
| 8.5 Failure Inspection | done | | | |
| 8.5 Retry Inspection | partial | Rounds visible. | | S |
| 8.5 Checkpoint Inspection | partial | | | S |
| 8.5 Execution Replay | missing | Events hold ids and states only (`engine.rs:975-976`), enough to replay the picture of a run, not its content. | | M |
| 8.5 Historical Comparison | missing | | | M |
| 8.5 Replay without side effects | missing | Not applicable until replay exists. | | |

### 3.9 Internal Agent (v3.0 section 9), exhaustive

The in-app bot sends Claude a snapshot plus the conversation and gets words and at most three proposals back (`src/lib/bot.ts:25`, `bot.ts:44-54`). The snapshot is `repos`, `workflows`, `runs` (20), `tasks` (30), pending `gates` (`bot.ts:12-18`, `src/lib/useBot.ts:11-31`). A proposal is one of two kinds: a task or a workflow run (`bot.ts:6-7`); the user presses a card to make it. Since IKE-258 it reads files of the open repos with Read, Grep and Glob (commit 7290ebc; code not re-opened).

| Requirement | Status | Evidence | Missing | Size |
| --- | --- | --- | --- | --- |
| 9.1 Understands application architecture | missing | Not in the snapshot. | A short built-in description. | S |
| 9.1 Projects, Repositories | partial | `repos` paths; read-only file tools. | | |
| 9.1 Tasks | partial | id, title, state of 30 (`useBot.ts:15`, `:29`). | Detail on request. | M (tools) |
| 9.1 Agents, Agent Teams | missing | | | after 3.6 |
| 9.1 Workflows | partial | id, name, description (`useBot.ts:20`). | Stages. | in M |
| 9.1 Executions | partial | Runs with progress (`useBot.ts:21-28`). | Results, failures. | in M |
| 9.1 Hosts | missing | Local host only (`useBot.ts:10`). | | in M |
| 9.1 Sessions | missing | | | in M |
| 9.1 Framework Assets | missing | | | in M |
| 9.1 System Configuration | missing | | | in M |
| 9.1 Historical Activity | missing | The event log is not given. | | in M |
| 9.1 Operational Metrics | missing | `eval.stats` is not given. | | in M |
| 9.1 Structured, permission-aware retrieval, not one static prompt | missing | One snapshot per message. | Read tools over the host's own commands. | M |
| 9.2 Ask: explain functionality, architecture | missing | | | S |
| 9.2 Ask: search tasks and projects | partial | Within the snapshot. | | in M |
| 9.2 Ask: inspect Agent status | partial | Run and task states. | | in M |
| 9.2 Ask: explain execution failures | missing | `failure` and `result` are kept out of the snapshot on purpose (`bot.ts:11`). | A decision: may the bot read results? | in M |
| 9.2 Ask: find workflow definitions | partial | | | in M |
| 9.2 Ask: summarize recent activities | partial | From states. | | in M |
| 9.2 Analyze: task requirements, missing acceptance criteria | partial | Can reason over text the user types; reads repo files. | | S |
| 9.2 Analyze: dependencies | missing | | | M |
| 9.2 Analyze: Agent performance | missing | | | S with tools |
| 9.2 Analyze: execution errors, bottlenecks | missing | | | S with tools |
| 9.2 Create tasks | done | Proposal `task` (`bot.ts:7`). | | |
| 9.2 Create Agents | missing | | | S after 3.6 |
| 9.2 Create Workflows | missing | | | M |
| 9.2 Create execution plans | partial | Through a task plus "Propose a Plan" by hand. | A `plan` proposal kind. | S |
| 9.2 Generate Agent configurations, Skills, Rules | missing | | | M |
| 9.2 Operate: assign tasks | missing | | | after 3.5 |
| 9.2 Operate: start Agents | done | Task proposal runs an agent on approval. | | |
| 9.2 Operate: trigger Workflows | done | Proposal `run` (`bot.ts:7`). | | |
| 9.2 Operate: delegate work | missing | | | |
| 9.2 Operate: monitor execution | partial | Watches what it made until it ends (`useBot.ts:41-42`). | | |
| 9.2 Operate: request approvals | done | Every proposal is a card the user approves. | | |
| 9.2 Operate: stop or cancel | missing | No such proposal kind. | | S |
| 9.2 Report: task progress | partial | | | |
| 9.2 Report: engineering reports | missing | | | M |
| 9.2 Report: explain completed work | partial | Outcome reported back (IKE-259). | | |
| 9.2 Report: failures | partial | State only. | | |
| 9.2 Report: Agent activities | missing | | | |
| 9.2 Report: resource consumption | missing | Cost not in the snapshot. | | S |
| 9.3 Ten-step flow "implement authentication" | partial | Steps 1, 2, 5, 7, 8, 10 exist (repos, file tools, task proposal, approval, run, report). | Steps 3, 4 (requirements, plan as its own object), 6 (select agents), 9 (monitor as a loop). | L |
| 9.3 User inspects the plan before high-impact execution | done | Plan is proposed, shown and decided by the Desktop (`orchestrator.rs:83-86`). | | |

### 3.10 Bots (v3.0 section 10)

| Requirement | Status | Evidence | Missing | Size |
| --- | --- | --- | --- | --- |
| Telegram | missing | grep `telegram` in `src` and `src-tauri/src`: no file. | Adapter. | M |
| Discord | done | One DM polled by REST, no open port (`src-tauri/src/host/tasks/phone.rs:1-6`). | Never run with a real bot by hand before P9 QA (`docs/goal-v2.1-check.md:155`); P9 QA rows since then not re-checked here. | |
| External API | done | Local HTTP API with tokens and scopes read, task, run (`src-tauri/src/host/tasks/api.rs:335`, `:420`). | | |
| Mobile | partial | Phone web page over Tailscale (`src-tauri/src/host/tasks/phone_web.rs:1-6`). | Native app is "future" in v3.0 too. | |
| Submit tasks, start workflows | done | Proposal kinds `task` and `run` (`src-tauri/src/host/tasks/phone_ops.rs:35-38`). | | |
| Assign tasks | missing | | | after 3.5 |
| Ask questions | done | `phone_answer` core shared by Discord and the page (`phone_web.rs:2`). | | |
| Inspect status, monitor executions | done | `GET /v1/overview` (`phone_web.rs:590`). | | |
| Receive notifications | partial | The bot reports what it started when it ends (`phone.rs:710`). | Notices for anything else (a gate, a failed run started elsewhere). | S |
| Review results | partial | Result state; no diff. | | M |
| Approve | done | Code typed back (`phone_ops.rs:378`); PIN on the page (`phone_web.rs:671`). | | |
| Stop executions | missing | No cancel in `phone_ops.rs` (grep `cancel`: only a report word, `phone.rs:704`). | | S |
| 10.2 Bots are adapters, no own orchestration | done | Both channels file proposals into the one queue and start through `wfrun_start_by` or task creation (`phone_ops.rs:419-430`, `engine.rs:157`). | The Discord transport and the core sit in one 2,116-line file (`phone.rs`); a second channel needs the seam cut first. | S |
| 10.3 User authentication | done | Pairing; device token kept as a hash (`store.rs:214-219`). | | |
| 10.3 Channel authorization | done | One account, one DM (`store.rs:200-205`). | | |
| 10.3 Project access control | partial | The phone profile lists allowed folders (`phone_ops.rs:298`). | | |
| 10.3 Command permissions | partial | Profile fixes how a run starts. | Per-command rights. | S |
| 10.3 Approval policies | done | Code or PIN, lock after wrong PINs (`phone_web.rs:393-395`). | | |
| 10.3 Audit logs | done | `phone.*` events (section 4.3). | | |
| 10.3 Sensitive information filtering | partial | Prompts and results never enter the log; the snapshot holds ids and states. | No redaction of what the model writes back. | M |
| 10.3 Rate limiting | partial | Pending-request cap per token, 429 (`api.rs:387`). | Per-minute limits. | S |
| High-risk not executed on a message alone | done | "nothing the model says starts anything" (`phone.rs:2-3`). | | |

### 3.11 Framework (v3.0 section 11)

| Requirement | Status | Evidence | Missing | Size |
| --- | --- | --- | --- | --- |
| Agents (definitions, templates) | partial | Roles; repo agents listed read-only (`src/types.ts:310`). | See 3.6. | |
| Skills | done | Library with copy-in and origin (`src/types.ts:317-318`); attached to roles. | | |
| Rules | partial | Listed from disk. | Attach to agents. | S |
| Workflows | done | | | |
| Hooks | missing | ikeTerm uses Claude Code hooks itself (`msg.rs:76-78`) but offers no hook asset. | | M |
| Tools | missing | | | M |
| MCP | partial | Listed; Integrations hub manages them through the `claude` CLI (`PLAN.md:629`). | | |
| Hosts as adapters | missing | One transport, SSH (`src-tauri/src/host/remote.rs:1`). | Not an extension point. | L |
| Runtimes | partial | `RuntimeAdapter` trait (`runtime/mod.rs:257-267`), compiled in. | Not an extension point. | L |
| Providers | missing | | D1 | XL |
| Libraries | partial | Extension = bundle of workflows, roles, MCP, reactions, panels (`workflow.rs:206-219`). | Skills and rules in a bundle. | M |
| Templates | partial | Built-ins. | | S |
| Evaluations | partial | Figures from real runs (`workflow.rs:523-565`). | Evaluation suites. | L |
| 11.2 Browse, search, create, edit | done | Settings Framework and Library panels (`src/components/settings/FrameworkPanel.tsx`, `Library.tsx`). | | |
| 11.2 Validate | done | `workflowProblems` (`src/lib/framework.ts:105`); host checks on save. | | |
| 11.2 Package, install, uninstall, update | done | `workflow.export`, `extension.install` (replace by id = update), `extension.remove` (`msg.rs:116-128`, `workflow.rs:284-285`). | | |
| 11.2 Configure, enable, disable | partial | Permissions approved at install. | Enable and disable without removal. | S |
| 11.2 Version | partial | Extension `version` string (`workflow.rs:276`). | Version history. | S |
| 11.3 Manifest: identity, version, permissions, entry points | done | `ExtManifest` (`workflow.rs:269-282`). | | |
| 11.3 Compatibility, dependencies, lifecycle, configuration | missing | Not in the manifest; `schema: u32` only. | | S |
| 11.3 Integrity metadata, signed packages, trusted publishers | missing | No hash or signature field in `ExtManifest`; `source` is a string (`workflow.rs:292`). | D8. | M |
| 11.3 Permission isolation | done | WASM module run by the host; HTTPS only to declared domains (`docs/product-goal-v2.1.md:122-123`, `docs/goal-v2.1-check.md:24`). | | |
| 11.4 Agent composed from resources | partial | Role + skills + MCP hints + repo binding. | Rules, tools, runtime, memory, permission policy as parts. | M |
| 11.4 Resolved configuration versioned and traceable per execution | partial | Run snapshot of workflow and roles (`engine.rs:191`), `RunSettings` (`workflow.rs:384`), model per Execution (`store.rs:249`). | Skill contents are read at run time and not snapshotted (`workflow.rs:12`); plain Tasks keep no snapshot. | S |

### 3.12 Execution infrastructure (v3.0 section 12), exhaustive

| Requirement | Status | Evidence | Missing | Size |
| --- | --- | --- | --- | --- |
| 12.1 Local Execution Host | done | `iketerm --host` (`src-tauri/src/host/lifecycle.rs:189`). | | |
| 12.1 Remote Execution Host | partial | SSH child running `iketerm-host proxy` (`remote.rs:1-6`). | Whether a real second machine has been used: see section 9. | |
| 12.1 Multiple Hosts | partial | Several hosts listed and used side by side (`src/lib/remoteHosts.ts:8`). | One control plane over them. | L |
| 12.1 Multiple Sessions | done | | | |
| 12.1 Multiple Runtime Providers | missing | `runtime/mod.rs:317-322`. | D1. | L |
| 12.2 Process Management | done | Sessions with kill escalation (`src-tauri/src/host/session.rs:250-269`). | | |
| 12.2 Session Management | done | Desired and observed state, attach, replay. | | |
| 12.2 Execution Queue | missing | Runs start at once; the only limit is `max_parallel` inside one run. | A host-wide queue with a concurrency cap. | M |
| 12.2 Runtime Lifecycle | done | "exactly one `Finished`, and it is the last event" (`runtime/mod.rs:7-9`). | | |
| 12.2 Event Persistence | done | `eventlog.rs:144-163`, synced every second (`eventlog.rs:90`). | Lines are written at once and synced each second: a host crash loses nothing written; power loss or an OS crash can lose up to one second. | |
| 12.2 Host Communication | partial | Desktop to each host. No host-to-host. | | with L |
| 12.2 Recovery | partial | On start: open Executions become `lost` (`tasks.rs:893-897`), sessions reconciled (`eventlog.rs` `reconcile`). The user resumes. | Automatic continue. | M |
| 12.2 Notifications | partial | Pushes to attached clients; bot report. | Host-side notices when no client is attached. | S |
| 12.2 Resource Monitoring | partial | Count of headless runs (`workflow.rs:637-641`); CPU and memory per tab on the Desktop (`src/types.ts:47`). | Host CPU, memory, disk. | S |
| 12.2 IPC | done | Framed JSON, `PROTO = 1`, caps in `hello` (`msg.rs:10`, `msg.rs:320-359`). | | |
| 12.2 Independent lifecycles | done | Idle exit after 10 minutes, `--resident` never (`lifecycle.rs:33`, `:170`, `:199-200`); login autostart on three OS (`src-tauri/src/host/autostart.rs:2`). | | |
| 12.3 Secure Registration | partial | Added by the user in Settings; SSH host key never relaxed (`remote.rs:48`). Desktop keys: first proven Desktop is accepted (`docs/goal-v2.1-check.md:113`). | | |
| 12.3 Authentication | done | SSH, `BatchMode=yes` (`remote.rs:65`); Ed25519 proof of the Desktop (`msg.rs:246-248`). | | |
| 12.3 Heartbeat | partial | SSH `ServerAliveInterval=15`, count 3 (`remote.rs:65`). | An application heartbeat with a health state. | S |
| 12.3 Capability Discovery | done | `Probe.caps`, `runtimes` (`remoteHosts.ts:51-59`). | | |
| 12.3 Resource Monitoring | partial | `host.load` (`msg.rs:162`). | | S |
| 12.3 Execution Dispatch | done | The same protocol over the SSH pipe. | | |
| 12.3 Process Supervision | done | The remote host is the same binary. | | |
| 12.3 Artifact Transfer | missing | A diff can be read from the host (`msg.rs:237`); no file transfer. | | M |
| 12.3 Event Relay | partial | Pushes while connected; the remote host's log stays on that machine. | Merged timeline. | M |
| 12.3 Recovery | partial | Runs continue on the remote host when the link drops (it is a host). | Reconnect behaviour not re-read. | |
| 12.4 Project Availability, Repository Access | partial | `host.load` says whether the folder exists (`workflow.rs:639-640`). | | in M |
| 12.4 Runtime Compatibility, Required Capabilities | partial | Desktop filters hosts by caps (`docs/p9-spec.md:378`). | | in M |
| 12.4 Resource Availability | partial | Least busy by headless count. No reservation (`docs/p9-spec.md:389`). | | in M |
| 12.4 Security Policy | missing | Fence state is shown, not used to place. | | in M |
| 12.4 Network Requirements | missing | | | |
| 12.4 Cost Constraints | missing | | | |
| 12.4 User Preferences | done | The user picks the host. | | |
| 12.4 The Orchestrator selects | missing | The Desktop selects (`docs/p9-spec.md:384`); the host refuses any placement but `local` (`orchestrator.rs:111-112`). | | L |
| 12.5 Durable Execution State | partial | Tasks, Executions, runs, gates in SQLite. How a Plan or run was started lives in memory only (`orchestrator.rs:19-20`, `engine.rs:5-6`); `RunSettings` restores a workflow run (`workflow.rs:380-381`), nothing restores a Plan. | Plan resume. | S |
| 12.5 Desired/Observed Reconciliation | done | Four desired/observed pairs (`task.rs:24-39`); `sync_task` (`tasks.rs:859`). | | |
| 12.5 Idempotent Dispatch | partial | Passes are idempotent (`engine.rs:9`); unique indexes: one Task per step and round (`store.rs:159`), one per card (`store.rs:46`), one gate per kind (`store.rs:76-77`). | An idempotency key on `task.create` and `wfrun.start` from outside (API, bots). | S |
| 12.5 Duplicate Execution Prevention | partial | Same indexes; `(task_id, attempt)` unique (`store.rs:38`). | Across hosts. | with L |
| 12.5 Retry Policy | missing | `engine.rs:13`. | | M |
| 12.5 Checkpoint | partial | Stage granularity. | | |
| 12.5 Recovery | partial | as 12.2 | | |
| 12.5 Graceful Shutdown | done | `cancel_all_runs` waits up to 11 s (`tasks.rs:845-856`); `host.stopping` (`lifecycle.rs:178`); new work refused while stopping (`engine.rs:158-160`). | | |
| 12.5 Process Isolation | partial | Claude Code sandbox for every run on macOS; Linux needs bubblewrap and socat; Windows has none (`src-tauri/src/host/runtime/claude/sandbox.rs:1-8`). | Windows. | XL |
| 12.5 Resource Quotas | partial | Turns, USD, seconds per run (`runtime/mod.rs:73-78`). | Per agent, per project, per day. | M |
| Distinguish process recovery, session reconstruction, task re-execution | done | Three paths exist and are separate: terminal re-attach, `--resume` of a Claude session (`task.rs:292`), and `wfrun.resume` which starts a new session with the same prompt (`docs/p9-spec.md:265`). | | |

### 3.13 Data, events, observability (v3.0 section 13), exhaustive

13.1 and 13.2 are mapped row by row in section 4, whose tables carry no status column; here each is one row, and the per-section counts do not include the 41 rows of section 4.

| Requirement | Status | Evidence | Missing | Size |
| --- | --- | --- | --- | --- |
| 13.1 Core domains (24) | partial | Section 4.2: 9 present, 9 partial, 6 absent. | | see 4.2 |
| 13.2 Named events (17) | partial | Section 4.3: 2 match, 11 partial, 4 absent. | | S (aliases) |
| 13.2 Identifiers, timestamps | done | `seq`, `ts` (`eventlog.rs:155`). | | |
| 13.2 Correlation context | missing | Ids inside `data` only. | | S |
| 13.2 Causation context | missing | | | S |
| 13.2 Schema versions | partial | One `v: 1` for the envelope. | Per event kind. | S |
| 13.3 Live Logs | partial | Terminal output live; headless runs give state events only. | Transcript stream of a headless run. | M |
| 13.3 Structured Events | done | Timeline (`msg.rs:346-347`). | | |
| 13.3 Distributed Traces | missing | | Not needed for one host; a trace id is the first step. | S |
| 13.3 Execution Timeline | done | `HostTimelineView`. | | |
| 13.3 Agent Activity | partial | `agent.status`, flow board. | | |
| 13.3 Workflow Runtime | partial | List, not canvas. | | 3.8 |
| 13.3 Host Metrics | missing | | | S |
| 13.3 Daemon Health | partial | `HostStatus.mode`, `lost` (`src/types.ts:114-118`); `EventLog::lost` counter (`eventlog.rs:125`). | A health view. | S |
| 13.3 Resource Usage | partial | Per tab. | | S |
| 13.3 Token Usage | done | `UsageRow` (`src/types.ts:174-186`). | | |
| 13.3 Cost Analytics | partial | Per run, per day (`eventlog.rs` `page`), per role, workflow, model (`workflow.rs:547`). | Per work item, per project. | S |
| 13.3 Error Analytics | partial | Quality panel causes (`QualityPanel.tsx:16-21`); refused tools (`workflow.rs:560-561`). | | S |
| 13.3 Audit Logs | partial | The event log; a "safety" filter group (`docs/p9-spec.md:56`). | Retention beyond 30 days. | S |
| Navigation Task, Agent, Execution, Session, Host, Workflow | partial | Run to Task to Execution yes. To Session and to Agent no. | | S |

### 3.14 Security and governance (v3.0 section 14), exhaustive

Threats are out of scope here: see `docs/product-goal-v3-security.md` (IKE-267, written separately; not read for this report). The last column names the control a later phase must have before it ships.

| Requirement | Status | Evidence | Missing | Control required before shipping more |
| --- | --- | --- | --- | --- |
| 14.1 Capability-based permissions | partial | Four mechanisms: `Grant` (`task.rs:146-175`), `ExtPermissions` (`workflow.rs:189-202`), API scopes (`api.rs:335`), host caps (`msg.rs:320-359`). | One model. | Any new actor (agent definition, bot channel, extension kind) gets a Grant-like ceiling, never an open default. |
| 14.1 Projects, Repositories | partial | Grant `dirs` (`task.rs:171`); phone profile folders. | Per-project policy. | Work items carry a folder allow-list. |
| 14.1 Files | done | Sandbox write and read rules; host files denied to Read and Edit (`sandbox.rs:1-5`, `:24-27`). | Windows Bash. | Keep `only_fenced` (`msg.rs:303-305`) as the default for unattended runs. |
| 14.1 Shell | partial | Tool allow and deny per run; `bypassPermissions` never allowed (`task.rs:157`). | | Same. |
| 14.1 Git | partial | Through tool patterns only. | Named git rule. | Destructive git in an unattended run requires a gate. |
| 14.1 Network | done | Domain allow-list for Bash (`sandbox.rs:29`). | | New runtimes must honour it or be marked unfenced. |
| 14.1 Tools | done | `allow`, `deny`, `tools_only` (`runtime/mod.rs:103-105`). | | |
| 14.1 MCP | partial | `mcp_config` strict per run (`runtime/mod.rs:108-109`); hooks and MCP servers run outside the sandbox (`sandbox.rs:7`). | | MCP per agent definition needs install-time approval like extensions. |
| 14.1 Secrets | partial | Tokens in the OS store or a locked file (`src-tauri/src/keychain.rs`, mechanism only; not opened); env and account never persisted (`workflow.rs:403-406`). | A secrets permission. | No secret in a work item, an event or a bot message. |
| 14.1 Hosts | partial | Desktop keys per host. | Which agent may use which host. | Remote placement by the orchestrator needs a per-host allow rule. |
| 14.1 Extensions | done | Permissions approved at install; runs stay within them (`engine.rs:229`). | Signing. | D8 before any public catalog. |
| 14.1 Deployment | missing | | | Mandatory gate, no rule may pre-approve. |
| 14.1 External Integrations | partial | Tracker status writes are opt-in (`src/lib/assign.ts:33`†). | | |
| 14.2 Read-only inspection: autonomous | partial | Read-only run level exists; still started by a person or a rule. | Policy. | |
| 14.2 Local code changes: authorized execution | done | Permission mode per run; Grant. | | |
| 14.2 Dependency installation: policy-based | partial | Package caches writable, registries on the domain list (`sandbox.rs:29-33`). | An approval rule. | |
| 14.2 Destructive git: explicit authorization | partial | User actions confirm; agents by tool rules. | | as above |
| 14.2 Production deployment: mandatory approval | missing | | | as above |
| 14.2 Secrets, external data: restricted | partial | Sandbox. | | |
| 14.2 Configurable approval policy by risk | missing | Gates are placed by the workflow author or the Plan proposer (`plan.rs:33`), not by a risk rule. | Policy entity. D7. | |
| 14.3 Manual Mode | done | Default: every start is a decision. | | |
| 14.3 Assisted Mode | done | Proposals from bot, API, monitor, agent wait in one queue (`msg.rs:336-337`). | | |
| 14.3 Supervised Autonomous | partial | Plans and workflows run to the next gate. | | |
| 14.3 Policy-controlled Autonomous | partial | Monitor rule: approved, hash-bound to workflow content (IKE-225), sandbox on, hourly cap. | General policy. | Policy changes are events; a policy is bound to the content it approves (as IKE-225 does). |
| 14.3 Levels per project, Agent, tool, operation | missing | No setting. | D7. | |
| 14.4 Actor | done | `decided_by` on Task, Execution, run, gate, Plan (`store.rs:244-247`, `:73`, `:99`, `:128`). | | |
| 14.4 Agent | missing | No agent identity. | | Add with the Agent Definition. |
| 14.4 Task, Execution | done | In event `data`. | | |
| 14.4 Host | partial | A pid (`eventlog.rs:40`). | Stable host id. | Before multi-host control. |
| 14.4 Operation | done | Event `type`. | | |
| 14.4 Permission Context | partial | `RunSettings` on a run; the Grant on the Task. Not in the event. | | |
| 14.4 Approval | done | `gate.decided`, `api.approved`, `phone.decided`. | | |
| 14.4 Timestamp, Outcome | done | | | |

### 3.15 Autonomous engineering (v3.0 section 15)

| Requirement | Status | Evidence | Missing | Size |
| --- | --- | --- | --- | --- |
| 17-step objective flow | partial | Steps 5 to 7 by hand or by Plan; 9 (parallel) yes; 11, 12 as workflow stages run by agents; 14 gates; 15 PR; 17 report. | 1 to 4 as one flow, 8 worktrees by the host, 10 mid-run delegation, 13 automatic failure handling. | XL |
| 15.1 Acceptance Criteria checked | missing | No criteria field. | | M |
| 15.1 Typecheck, Lint, Unit, Integration, Build run by the system | missing | Today an agent runs them and reports `liveTest: pass \| fail` itself (`steprun.rs:14`). This is "the agent says it has finished". The Desktop can run one check command in a worktree (`git/checks.rs:135`), by hand. | Command steps run by the host with the exit code as the verdict. | M |
| 15.1 Security Checks | missing | | | M |
| 15.1 Git Diff Review | partial | Reviewer role + fix loop on blocker and high findings (`steprun.rs:46-48`); human diff view. | | |
| 15.1 Artifact Validation | missing | | | |
| 15.1 Human Review | done | Gates, diff, PR. | | |
| 15.2 Collect evaluation data | partial | `eval.stats` (`workflow.rs:523`). | Used for nothing yet. | |
| 15.2 Controlled versioning and approval of shared resources | partial | A rule is void when its workflow changes (`monitors.rs:246`). | Versions of roles. | S |

### 3.16 Non-functional (v3.0 section 16)

| Requirement | Status | Evidence | Missing | Size |
| --- | --- | --- | --- | --- |
| Desktop crash does not end background execution | done | `docs/goal-v2.1-check.md:42`. | | |
| Daemon restart reconciles | done | `tasks.rs:893`. | | |
| No silent state loss | partial | Database first, then log (`store.rs:4`); lost-event counter. | One-second sync window. | |
| Failed hosts detectable | partial | Lost banner for the local host; SSH keepalive. | Health state per host. | S |
| Duplicate execution controlled | partial | 3.12. | | |
| UI responsive, streaming | partial | Pushes and paged timeline. | Not measured. | |
| Boards paginate and filter | partial | `task.list` pages (`tasks.rs:901`); the bot and views cap at 20 to 30 items. | | S |
| Large workflow graphs | missing | Linear chain today. | | with D5 |
| Heavy work off the UI thread | done | Host process; `#[tauri::command(async)]` (`git/checks.rs:127`). | | |
| Modular, versioned contracts | done | `host_proto` shared module, caps. | | |
| Provider-independent interfaces | partial | The adapter contract "is not shaped by Claude" (`runtime/mod.rs:4-5`), yet `RunRequest` comments name Claude flags field by field (`runtime/mod.rs:88-113`), the fence is Claude Code's sandbox (`sandbox.rs:3`), and `"claude"` is the default in four places (`tasks.rs:711`, `engine.rs:247`, `orchestrator.rs:125`, `subtask.rs:97`). | See D1. | L |
| Backward-compatible migrations | done | 24 additive migrations (`store.rs:11-260`). | | |
| Cross-platform, host service adapters | partial | Three OS built and tested on CI for Rust; Windows unfenced. | | |

## 4. Domain model gap

### 4.1 The naming trap: the host's `Task` is not v3.0's Task

The host's `Task` is a prompt, a folder, a ceiling of permissions and a list of numbered runs (`src-tauri/src/host_proto/task.rs:111-140`; the folder is `cwd TEXT NOT NULL`, `src-tauri/src/host/store.rs:17`). It has no type, parent, priority, labels, assignee, due date or comments. Each of its runs is an `Execution` with `attempt` 1, 2, 3 (`task.rs:283-287`, unique per Task at `store.rs:38`).

Measured against v3.0 section 13.1, which lists Task, Execution, Execution Attempt and Runtime Session as four things:

| v3.0 domain | What ikeTerm calls it today |
| --- | --- |
| Task (a work item with hierarchy, fields, assignee) | Nothing owned by ikeTerm. The nearest are a tracker ticket fetched from Jira, Linear, GitHub or GitLab, and a board card. |
| Execution (one piece of agent work, with a lifecycle) | host `Task` |
| Execution Attempt | host `Execution` (`attempt` field) |
| Runtime Session | host `Session` (a terminal) and `Execution.runtime_session` (the runtime's own id) |

**Consequence.** Section 5 of the goal cannot be met by adding fields to the host `Task`: an epic has no folder and no prompt, and Plans, workflow runs and gates all hang off `tasks.id` (`store.rs:81`, `store.rs:124`, `store.rs:67`). The cheap path is a new **work item** entity above the host `Task` (one work item, many host Tasks), with the wire names left as they are so `PROTO` stays 1 (`src-tauri/src/host_proto/msg.rs:10`). This report uses "work item" for v3.0's Task from here on.

### 4.2 Core domains of v3.0 section 13.1

| v3.0 domain | Existing type or table | What would have to change |
| --- | --- | --- |
| Workspace | none. `workspaceName` is only a worktree folder name (`src/lib/workspaceName.ts:6`). One saved session per data folder: `SavedSession` (`src/lib/session.ts:17`). | Add only if named workspaces (4.3) or multi-user are wanted. For a single user the data folder is the workspace. |
| Project | none. A repo path string groups everything (`Tab.repo`, `src/types.ts:8`; `Task.repo`, `task.rs:117`). | New entity if a project may hold several repositories (v3.0 principle 4). Otherwise project = repository. Decision D2. |
| Repository | a path string, no record. Notes are keyed by the main worktree path (`store.rs:252-256`). | A record with an id is needed once work items, notes and agents refer to a repo from more than one host (the same repo has different paths per host; `p9-spec.md:369` already notes "same repo in two folders is two note sets"). |
| Task (work item) | none owned. See 4.1. | New entity and table: id, key, type, parent, title, description, acceptance criteria, status, priority, labels, assignee, relations, comments, history. Link `tasks.work_item_id`. |
| Agent Definition | `Role` (`src-tauri/src/host_proto/workflow.rs:23-56`; Desktop twin `src/lib/framework.ts:11-34`): name, summary, instruction, model, effort, MCP hints, inputs, outputs, done rule, skills. Plus a per-repo binding of a role to a `.claude/agents` file (`framework.ts:55`). Kept as JSON in `wf_roles` (`store.rs:106-110`). | Missing of the 18 fields of 6.2: identity beyond an id, responsibilities, runtime configuration, rules, tools, memory configuration, permissions, resource budget, delegation policy, evaluation criteria, and a version. Permissions and budget exist today only per run (`Grant`, `task.rs:146-175`; `RunSettings`, `workflow.rs:384-407`), not per role. |
| Agent Instance | none. The nearest: a headless `Execution` (has `run_phase`, cost, turns, `task.rs:330`), a Claude terminal tab with its status (`AgentInfo`, `src/types.ts:157-164`), and subagents read from a transcript (`Subagent`, `src/types.ts:189-198`). | Decide first whether an instance is anything more than "an Execution that names its Agent Definition" (D3). If so: add `agent_id` and `agent_version` to `executions`; no new table. |
| Team | none. A workflow's set of roles is the only grouping (`wf::roles_used`, called at `src-tauri/src/host/tasks/engine.rs:174`). | New small entity (name, lead, members) if Agent Organization is accepted. |
| Delegation | No record of its own. Three partial forms: a Plan step under the root Task's grant (`task.rs:200-220`, `PlanLink` `task.rs:244`); a workflow step (`RunLink`, `task.rs:252`); a sub-task an agent proposed, linked only by `origin = "agent:<parent task id>"` (`src-tauri/src/host/tasks/subtask.rs:89`, test at `subtask.rs:241`). The ceiling is the `Grant`. | A `parent_task` column and a delegation view. Of the 11 fields of 7.3 today's Grant covers allowed capabilities, permissions, resource budget (turns, USD, seconds: `src-tauri/src/host/runtime/mod.rs:73-78`); missing are deadline, completion criteria and output contract as data. |
| Execution | host `Task` (4.1) | Keep. Add the link to the work item and to the agent. |
| Execution Attempt | host `Execution` (`task.rs:283-334`) | Keep. |
| Runtime Session | `Session` (`src-tauri/src/host/session.rs:38`), `SessionInfo` (`msg.rs:1007`), `Execution.session` and `runtime_session` (`task.rs:289`, `task.rs:305`) | Keep. |
| Host | `HostInfo` in `host.json` (`src-tauri/src/host_proto/auth.rs:25`); remote hosts in the Desktop's file (`RemoteHost`, `src-tauri/src/remote_hosts.rs:14`; `src/lib/remoteHosts.ts:8`); `HostStatus` (`src/types.ts:114`). No host table; the event envelope's `host` is the process id (`src-tauri/src/host/eventlog.rs:40`, `eventlog.rs:91`). | A stable host id (not a pid) in `hello` and in every event, so that events of several hosts can be joined. |
| Daemon | the host process itself (`src-tauri/src/host/lifecycle.rs:51` `HostRuntime`); one per data folder (`store.rs:2`). | None: Host and Daemon are one thing here. Say so in the architecture document. |
| Worktree | `Worktree` on the Desktop only (`src/types.ts:60`); created by a Tauri command of the Desktop (`src-tauri/src/git/worktrees.rs:250`). The host has no worktree code (the only `worktree add` under `src-tauri/src/host` is in a test, `host/tasks/notes.rs:258`). | Move provisioning to the host, or runs started while the app is closed never get an isolated worktree. See gap G5. |
| Workflow Definition | `Workflow` (`workflow.rs:107-117`), table `wf_workflows` (`store.rs:111-116`), schema version 2 (`workflow.rs:10`) | No version per workflow. A graph model (edges, conditions) if the visual designer of 8.1 is accepted as written (D5). |
| Workflow Execution | `WorkflowRun` (`workflow.rs:410-437`), `wf_runs` with a `snapshot` of the workflow and roles at start (`store.rs:119-131`, written at `engine.rs:191`) | Keep. |
| Node Execution | `RunStep` and `RunStage` (`workflow.rs:350-378`), tables `wf_run_stages`, `wf_run_steps` (`store.rs:133-151`); each step and round is a host Task (`store.rs:159`) | Keep. Per-node duration, input and output are derivable from the step's Task and Executions; nothing stores them per node. |
| Framework Asset | `LibItem` kinds workflow, skill, command, agent, rule, mcp, read from disk, never written (`src/types.ts:308-319`; `src-tauri/src/library.rs:22`) | A common id, version and source for assets if "version, package, update" of 11.2 is wanted. |
| Extension | `ExtManifest` (`workflow.rs:269-282`), `Extension` (`workflow.rs:298-319`), table `extensions` (`store.rs:170-176`) | Manifest lacks compatibility, dependencies, entry-point list beyond `contributes`, lifecycle and integrity metadata (11.3). |
| Permission | Four separate things: `Grant` (`task.rs:146`), `ExtPermissions` (`workflow.rs:189-202`), API token scopes (`store.rs:182`), the sandbox setting (`msg.rs:296-306`). Host capabilities named in `hello` (`msg.rs:320-359`). | No single permission model. A policy entity is needed only if governance modes (14.3) are accepted (D7). |
| Approval | Four separate things: `Gate` (`task.rs:178-198`), the proposal queue `api_requests` (`store.rs:186-197`), a Plan's decision (`task.rs:272-276`), a monitor rule's approval (`msg.rs:527`). Each records `decided_by`. | One read model "everything that waits for me" over the four; the records can stay. |
| Artifact | none. What a run made is text fields: `RunTrace` branch, commit, merge request, live test, report (`workflow.rs:333-347`) and `Execution.result` cut to 16 KiB (`task.rs:311`). | New entity only if artifact transfer between hosts (12.3) or artifact validation (15.1) is taken on. |
| Event | one JSON line: `v`, `seq`, `ts`, `host`, `session`, `type`, `data` (`eventlog.rs:155`); files per day, 30 days, 200 MB (`eventlog.rs:24`). | See 4.3. |
| Audit Record | none apart from the event log: "The event log stays the audit trail" (`store.rs:4`). `decided_by` and `origin` on tasks, executions, runs, gates, plans (`store.rs:244-247`). | A filter over the event log is enough for a single user. The 30-day retention deletes the audit trail with it: a decision (question 11). |

### 4.3 Events of v3.0 section 13.2 against what the host writes

The host writes about 110 event kinds. They were collected from every `log.append` call and its five wrappers (`announce` `src-tauri/src/host/tasks.rs:237`, `announce_gate` `tasks.rs:520`, `announce_plan` `host/tasks/orchestrator.rs:455`, `logged` `host/tasks/workflows.rs:21`, `announce_run` `host/tasks/engine.rs:987`) and the session observer (`eventlog.rs:303-305`).

| v3.0 event | Host event today | Evidence | Gap |
| --- | --- | --- | --- |
| task.created | `task.created` | `tasks.rs:233`; raised e.g. at `orchestrator.rs:369` | none. It is the host Task, so in v3.0 terms an execution was created. |
| task.assigned | none | grep `assigned` in `src-tauri/src/host`: no event | No assignee exists. |
| task.started | `task.updated` when the Task's state follows its runs | `tasks.rs:863` | partial: one kind for every change of state. |
| agent.spawned | none. `agent.status` is the status of a Claude session in a terminal. | `src-tauri/src/host/agentwatch.rs:51` | No agent identity exists. |
| agent.delegated | `subtask.proposed`, `plan.step` | `subtask.rs:89`, `orchestrator.rs:443` | partial: a proposal and a step, not a delegation with parent and child agent. |
| execution.dispatched | none | | The host starts the run itself; there is no separate dispatch step. Needed only when a control plane sends work to another host. |
| execution.started | `execution.started`, then `execution.running` | `tasks.rs:234`, `tasks.rs:770` | none |
| execution.output | none, on purpose: the log "never" holds terminal contents (`eventlog.rs:4-6`). Output is in a 4 MB ring per session (`session.rs:192`) and the final text in the database (`task.rs:311`). | | A decision, not a bug (conflict C9). |
| execution.waiting | `execution.state` with phase `waiting` | `tasks.rs:777-782` | partial: the name differs; only an interactive or hooked run reports it. |
| execution.failed | `execution.exited` with outcome `failed`, and `execution.lost` | `tasks.rs:838`, `tasks.rs:897` | partial: one end event with an outcome field. |
| execution.completed | `execution.exited` with outcome `succeeded` | `tasks.rs:838` | same |
| workflow.node.started | `wfrun.step` with a state | `engine.rs:971` | partial: one kind, state inside. |
| workflow.node.completed | `wfrun.step` with a state | `engine.rs:971` | same |
| host.connected | `host.started`; `client.attached` for a client of a host | `lifecycle.rs:116`; `src-tauri/src/host/mod.rs:119` | partial. A remote host connecting is written by the Desktop to a text file, not to an event log (`src-tauri/src/host/remote.rs:192-204`). |
| host.disconnected | `host.stopping`, `host.stopped`; `client.detached` | `lifecycle.rs:178`, `lifecycle.rs:124`; `host/mod.rs:125` | same |
| approval.requested | `gate.created`, `api.requested`, `monitor.proposed`, `phone.proposed`, `plan.proposed`, `subtask.proposed`, `note.proposed` | `orchestrator.rs:373`, `host/tasks/api.rs:389`, `host/tasks/monitors.rs:355`, `host/tasks/phone_ops.rs:333`, `tasks.rs:840`, `subtask.rs:89`, `host/tasks/notes.rs:122` | partial: seven kinds, no common one. |
| approval.granted | `gate.decided`, `api.approved`, `plan.approved`, `phone.decided`, `phone.web_decided`, `monitor.rule_approved` | `tasks.rs:506`, `api.rs:507`, `orchestrator.rs:150`, `phone_ops.rs:429`, `host/tasks/phone_web.rs:424`, `monitors.rs:436` | same |

Events the host writes that v3.0 does not list, and that matter for sections 12 and 14: `sandbox.set` (`tasks.rs:486`), `desktop.key_added` / `key_accepted` / `key_removed` (`src-tauri/src/host/server.rs:234`, `server.rs:384-385`), `execution.tool_denied`, `execution.usage`, `execution.limit` (`tasks.rs:792-795`), `wfrun.resumed` (`engine.rs:369`), `wfrun.round` (`engine.rs:700`), `state.reconciled` (`eventlog.rs` restart pass), `review.pr_created` (`host/tasks/review.rs:34`), `monitor.*`, `webhook.*`, `phone.*`, `ext.*`, `note.*`.

**Envelope gap.** v3.0 asks for "identifiers, timestamps, correlation context, causation context and schema versions". Today: `seq` (per host, continuous across files and restarts), `ts`, one global schema version `v: 1`, `host` = a process id, `session` (`eventlog.rs:155`). There is no event id that is unique across hosts, no correlation id and no causation id; the link between events is the ids inside `data` (`task`, `run`, `execution`, `request`). The timeline already reads the log a page at a time and filters on the host (`eventlog.rs` `page`, cap `events.page`, `msg.rs:347`), with a noted ceiling: "reads every file ... add an index if ever slow".

## 5. Conflicts and decisions needed

v3.0 qualifies itself three times: single-user and local-first to start (principle 5, section 19, line 1558), scalability numbers are "design targets, not initial release commitments" (line 1359), and "do not over-engineer future distributed capabilities" (line 1526). Read with those, several items below are **tensions** (v3.0 asks for more than exists, in the same direction) and only some are **contradictions** (v3.0 asks for the opposite of a recorded decision). Each is marked.

| # | Conflict | Kind | Options and cost | Recommendation |
| --- | --- | --- | --- | --- |
| C1 | **Provider independence** (principle 10; 7.4; 11.1 Runtimes, Providers) against "Claude Code CLI only". The adapter trait exists (`runtime/mod.rs:257-267`) but one adapter is registered (`:317-322`), the fence is Claude Code's own sandbox (`sandbox.rs:3`), and Plan and step answers rely on `--json-schema` (`runtime/mod.rs:101`). The owner's Claude accounts must not be put at risk by a re-login (project memory); whether the owner has an account for another runtime is UNCONFIRMED. | contradiction | (a) Keep Claude only; state that the contract is the independence. Cost: none. (b) Clean the contract (rename Claude-shaped fields, a "fenced: yes/no" capability, a conformance test any adapter must pass) and add no second runtime. Cost: M. (c) Add a second CLI runtime now. Cost: L, plus a fence for it (none exists), plus an account to test with. (d) API-based providers: ikeTerm would then hold keys and run its own agent loop. Cost: XL and it changes what the product is. | **(b)**. Take (c) only when the owner names the runtime and has an account for it. Reject (d). Competitors list 30+ CLIs but ship no sandbox for them (`docs/competitors/2026-12-09-platform-and-goal.md:82`, `:137`); ikeTerm's fence is its edge, do not trade it for a count. The separate runtime note reaches the same base (its option (d), `docs/competitors/2026-12-09-runtimes-and-protocols.md:285`) and adds one step: prove the contract with one native Codex adapter (`:287-298`), which has its own sandbox on three OS including Windows (`:356`); it lists twelve contract changes (its section 9). It also warns that subscription login in Claude's headless mode may end (`:353`), which makes a second runtime insurance. That step is option (c) here and needs the owner's yes and an account. |
| C2 | **Own task hierarchy "comparable to Jira"** (section 5) against today's boards of tracker tickets and terminal tabs, and against section 19 ("not a replacement for existing engineering platforms"; "not merely a Kanban application"). | tension inside v3.0 itself | (a) Full Jira-like system: hierarchy, custom types, sprints, Gantt, calendar, attachments. Cost: XL, and it competes with the trackers the owner already uses. (b) A thin own work item (key, type, parent, status, priority, assignee, criteria, links to host Tasks, cost, PR) that can also stand for a tracker ticket; views: board, list, detail, "needs me". Cost: L. (c) Keep tracker tickets as the only work items. Cost: none; section 5 stays unmet. | **(b)**, with Backlog as the first extra view and Gantt, calendar, sprints, attachments, custom types deferred until asked. Multica itself has no sprints, cycles or roadmaps (`platform-and-goal.md:62`), so (a) is beyond the named competitor. |
| C3 | **Agent Organization** (section 6) against "a Role is a prompt template" and the 2026-11 decision "the Agents view follows each repo's own workflow, not a fixed pipeline". | tension | (a) Departments, teams, leads, 13-state lifecycle as entities. Cost: L to XL, mostly screens with nothing behind them. (b) Promote Role to **Agent Definition** (add version, runtime, tools, permission ceiling, budget, output contract), add **Team** as a named group with a lead, treat **Agent Instance** as an Execution that names its definition and version. Cost: M. (c) Leave roles. | **(b)**. Departments are a label on a team. The repo-workflow decision is kept: a repo's own agents stay bindable to a definition (`framework.ts:55`). |
| C4 | **Assign a card to an agent** against "a card is given to a workflow and a tab". Giving from the board runs in a Desktop tab; the host gets a Task with no run (`App.tsx:732-734`). | tension | (a) Board actions call the host engine (`wfrun.start` / `execution.start`); the terminal tab becomes one way to watch. Cost: M. (b) Keep both paths. | **(a)**: it also closes the v2.1 principle 2 gap for auto-assign by column (`App.tsx:1095-1100` runs in the Desktop). |
| C5 | **Visual node designer with 30 node kinds, conditions, loops, sub-workflows** (section 8) against the stage and step model (`workflow.rs:92-105`), which is deliberately a list. | tension | (a) New graph engine and schema version 3. Cost: XL; the engine, resume, fix loop, snapshot and every test (1,555 lines in `engine_tests.rs`) are built on stages. (b) Keep stages as the canonical contract; add, in this order, a run canvas (reuse `WorkflowCanvas`), command steps (test, build, git run by the host), a condition on a stage ("skip unless"), a retry policy. Cost: M each. (c) Nothing. | **(b)**. It delivers the runtime canvas and quality gates, which v3.0 values most, without a rewrite. Revisit a graph when a real workflow cannot be expressed. Multica's workflow is linear with no branching (`platform-and-goal.md:92`). |
| C6 | **Agent-to-agent delegation during a run** (7.3, node "Spawn Subagent") against the deliberate fence: a run cannot reach the host (`sandbox.rs:1-5`), and an agent only *proposes* sub-tasks at the end, each approved by the user (`docs/p9-spec.md:295-304`). | contradiction | (a) Keep: proposals only. (b) A narrow host tool for a run (an MCP server the host gives the run) with one call, "delegate", checked against a delegation policy and the parent's Grant, recorded as a Delegation. Cost: L, and it is the most sensitive change in this report. (c) Let the runtime's own subagents do it, observe only. Cost: none; no governance. | **(b) later**, after Agent Definitions carry a delegation policy; until then (a). Never (c) as the answer to 7.3. |
| C7 | **Policy-controlled Autonomous Mode** (14.3) against v2.1 principle 4, "every start traces to a user approval". | tension; resolvable | A policy is an approval given in advance, exactly as a monitor rule is today (`decided_by = rule:<id>`, bound to the workflow's content, capped per hour). | Keep principle 4 as written and define policy as its second form. Policies are data, their changes are events, `decided_by = policy:<id>`. Ask the owner to confirm principle 4 still binds (question 4). |
| C8 | **Runtimes, hosts and providers as extension points; signed packages** (11.1, 11.3) against the P6 scope: extensions add workflows, roles, MCP, reactions, panels (`workflow.rs:206-219`), run as WASM, unsigned. | tension | (a) Native-code runtime plugins: cost XL and it breaks the isolation that P6 chose. (b) Keep runtimes and hosts compiled in; add a content hash at install and "update shows a permission diff"; defer publisher signatures until there is a second publisher. Cost: S to M. | **(b)**. |
| C9 | **Event contract** (13.2: `execution.output`, correlation, causation) against the JSONL log that never holds output and keeps 30 days. | tension | (a) Add `id`, `corr`, `cause` to the envelope (additive, `v` stays 1 or becomes 2) and alias names. Cost: S. (b) Move events into SQLite for queries. Cost: M. (c) Put agent output in the log. Cost: privacy; the log was designed never to hold it (`eventlog.rs:4-6`). | **(a)** now; (b) when the Home screen and analytics need queries the paged reader cannot serve (it notes its own ceiling); **not (c)**: keep output in a separate, size-capped per-execution transcript. |
| C10 | **Bots approve and stop** (10.1) against "gates are decided only by the Desktop" (`task.rs:177`). | already resolved in part | The phone page decides gates with a PIN (`phone_web.rs:671`); Discord approves only its own proposals. Stop from a bot does not exist. | Add stop (cancel) to both channels behind the same code or PIN. Cost: S. Telegram follows the same rules. |
| C11 | **Telegram first** (10) against Discord built, Telegram never started. | tension | (a) Cut the transport seam out of `phone.rs`, then add Telegram by long polling (no open port, same as Discord). Cost: M. (b) Skip. | **(a)** if the owner uses Telegram daily; else leave. One bot token more to guard. In the field, ten of twelve products have phone or chat approval (`docs/competitors/2026-12-09-platform-and-goal.md:616`); Multica has six chat apps and no Discord (`:503`). |
| C12 | **Multi-user readiness** ("architecture designed to support future teams") against no server, one user, one data folder. | tension | (a) Do nothing now except keep an actor on every record (`decided_by` already does) and stable ids for host and repo. Cost: S. (b) Design accounts, roles, a server. Cost: XL, and section 20 forbids it now. | **(a)**. |
| C13 | **"Do not over-engineer"** (section 20) against the breadth: 487 requirement rows in section 3. | inside v3.0 | Scope by outcome, not by section. | Adopt the order of section 6.2 and review v3.0's own P0 to P8 as "already built" where the table says so. |
| C14 | **Cross-platform "where feasible"** (16) against v2.1 principle 3 (three OS, tested on CI). | weakening | Keep principle 3, or relax it. | Keep; note Windows runs unfenced and every new autonomy feature must respect `only_fenced`. |

### 5.1 Where comments or docs disagree with the code

| Place | Says | Code does |
| --- | --- | --- |
| `src-tauri/src/host_proto/task.rs:177` | A gate is decided only by the Desktop. | The phone page decides gates with a PIN (`src-tauri/src/host/tasks/phone_web.rs:671`). |
| `src/lib/framework.ts:7`, `src/components/settings/WorkflowCanvas.tsx:134` | The orchestrator is the user's own Claude tab. | The host has its own orchestrator and workflow engine (`src-tauri/src/host/tasks/orchestrator.rs`, `engine.rs`). |
| `src-tauri/src/host/runtime/mod.rs:4-5` | The adapter contract is not shaped by Claude. | `RunRequest` fields map to Claude flags one by one (`runtime/mod.rs:88-113`). |
| `src/components/TasksView.tsx:89`† | The app never writes to trackers. | Status and comment write-back exist (`src/lib/tracker.ts:151`†, `:262`†). |
| `docs/product-goal-v3.0.md:3` | v3.0 upgrades v2.0. | The repository's current goal is v2.1; no v2.0 text is in the repository. |

## 6. Roadmap check

### 6.1 v3.0 phases P0 to P8 against what is built

| v3.0 phase | Already built (evidence) | Remains |
| --- | --- | --- |
| **P0 Platform Foundation**: domain contracts, persistence, event protocol, IPC, security, runtime abstraction | `host_proto` shared types; SQLite with 24 migrations (`store.rs:11-260`); event log (`eventlog.rs`); framed IPC with `PROTO` and caps (`msg.rs:10`, `:320-359`); token, Ed25519 Desktop proof, sandbox; `RuntimeAdapter` (`runtime/mod.rs:257`). Spec: `docs/p0-host-spec.md`. | Event envelope ids (C9). Stable host and repo ids. The work item, Agent Definition and Team contracts. Roughly 80% done. |
| **P1 Persistent Agent Runtime**. Milestone: agent continues after Desktop closes | Met: `docs/goal-v2.1-check.md:42`, `:121`. Daemon, process supervisor, session manager, adapter, restart reconcile, login autostart. | Host-wide execution queue; retry policy; Plan resume. |
| **P2 Agent Operations Center**: Agent Board, Task Management, Agent Registry, Terminal Integration, Worktree Management | Boards A and B, host Task list, diff and PR from a task, worktrees on the Desktop, terminal grid. | The largest remainder: own work item, one board, agent registry, terminal to task links, worktrees on the host. |
| **P3 Multi-Agent Organization**: orchestrator, teams, hierarchical delegation, parallel, dependency graph | Orchestrator and Plans (`orchestrator.rs`), parallel steps, dependencies, sub-task proposals. | Teams, delegation record, mid-run delegation (C6), dependency graph view, agent selection. |
| **P4 Workflow Studio**: schema, code-defined, visual designer, engine, runtime canvas, debugging | Schema v2, engine with fix loop, gates, manual stages, resume, snapshot; a stage-chain designer. | Runtime canvas, command steps, conditions, retry, compare, sub-workflows (C5). |
| **P5 Remote Execution**. Milestone: multiple hosts through one control plane | Remote host over SSH with the same protocol, capability probe, least-busy pick, Desktop keys. | A control plane: today each host is driven separately by the Desktop. Health state, merged timeline, artifact transfer, placement by the orchestrator. |
| **P6 Extensible Framework**. Milestone: custom capabilities installed and reused | Met for workflows, roles, MCP, reactions, panels (`docs/p6-extensions-spec.md`). | Integrity hash, enable/disable, compatibility field; skills and rules in bundles (C8). |
| **P7 Internal Agent and Anywhere Operations** | In-app bot, Discord bot, phone page with PIN approval, local API, inbound webhooks. | Read tools for the bot over host state, more proposal kinds (plan, cancel), stop from bots, Telegram. |
| **P8 Autonomous Engineering Organization** | Monitor rules on the host, figures from real runs, repo notes, resume, least-busy host (P9 group C). | System-run quality gates, policies, automatic recovery, use of evaluation data. |

Rows above without a file reference rest on the tables of section 3: P2 on 3.4, 3.5, 3.6; P3 on 3.7; P4 on 3.8; P5 on 3.12; P7 on 3.9, 3.10; P8 on 3.14, 3.15.

Still open from v2.1 and not part of v3.0's list: real-use checks. In `docs/qa-p9-manual.html` rows 1 to 3 and 17 to 20 are marked passed (0.0.15, 2026-12-09); rows 4 to 16 (real Discord bot, phone page on a real phone, SSH to another machine, Linux fence over SSH) are marked not run.

### 6.2 Proposed order for what remains

Rules kept: no restart; every phase leaves the app working; each phase is verifiable alone; the owner approves between phases; one QA round at phase end; a ticket per step. Phase names use a "V" prefix so they are not confused with the P0 to P9 already delivered.

| Phase | Goal in one line | Serves | Depends on | Size | Security controls it must have before it ships |
| --- | --- | --- | --- | --- | --- |
| **V0** Contracts | Write the domain contracts and the event envelope v3.0 asks for, with no behaviour change. | 13, 20, P0 | decisions D1 to D5 | M | Host id and actor on every event; no output or prompt in events (unchanged rule). |
| **V1** Work item and one board | ikeTerm owns a thin work item; one board shows items, their runs, cost, PR and what waits for the user; board actions run on the host. | 5, 3.2, shift 1 | V0 | L | A work item never holds a secret; every start from the board still records `decided_by`; auto-assign moves to host rules with the existing hourly cap and fence check. |
| **V2** Agent Definitions and Teams | Role becomes a versioned Agent Definition with a permission ceiling and a budget; teams; a work item or step is assigned to an agent or team; an Agent Board. | 6, 5.4, shift 2 | V1 | L | The definition's ceiling composes with the Grant and can only narrow it; definition changes are events and void rules that used them (as IKE-225). |
| **V3** Home and Operations | Home screen and one operations view over existing data; a host-wide run queue. | 3.2, 7.6, 12.2 | V1 | M | Pending approvals show the fence state of the host they would run on. |
| **V4** System-run quality gates | Command steps (typecheck, lint, test, build) run by the host; acceptance criteria on the item; completion needs the checks to pass. | 15.1, 8.2 | V1 | M | Commands come from configuration the user approved, never from an agent's answer; they run inside the same fence. |
| **V5** Workflow run canvas and debugging | The run drawn on a canvas from real events; node input, output, duration; compare two runs; retry policy; stage condition. | 8.4, 8.5, 8.3 | none (V4 helps) | M | Retry policy has a hard cap; replay shows, never re-executes. |
| **V6** Internal Agent with tools | The bot reads host state through read tools (tasks, runs, events, figures) and proposes plan, cancel, assign. | 9 | V1, V2 | M | Read tools are scoped per folder; results of runs are shown to the bot only with the owner's opt-in; every action stays a proposal. |
| **V7** Anywhere operations | Stop from bots; channel seam; Telegram if wanted. | 10 | C11 | M | Pairing, one account per channel, code or PIN for approve and stop, per-minute limits, every call an event. |
| **V8** Multi-host control | Health per host, merged timeline, placement by rule, worktrees made on the host, artifact transfer. | 12.3, 12.4, 7.5 | V0, V3 | L | Stable host identity; per-host allow rule for agents; remote Desktop keys accepted explicitly. |
| **V9** Policies and delegation | Governance modes as policies per project, agent, tool; mid-run delegation through a host tool. | 14.3, 7.3, 15 | V2, V4 | L | Policy bound to content, capped, void on change; delegation only within the parent's ceiling and the definition's policy; all recorded. |
| **V10** Extension integrity and runtime contract | Content hash and permission diff on update; adapter conformance test; a second runtime only if decided. | 11.3, principle 10 | D1, D8 | M to L | A runtime without a fence is marked unfenced and refused under `only_fenced`. |

Threat analysis for these controls belongs to `docs/product-goal-v3-security.md` (IKE-267).

### 6.3 The first three phases in steps

**V0. Contracts (documents and additive fields only)**

1. Glossary: fix the words work item, execution (host Task), attempt (host Execution), session, agent definition, team, delegation, host; record that wire names do not change.
2. Event envelope: add an event id, a stable host id, optional `corr` and `cause`; table of v3.0 names to existing kinds (section 4.3). Additive, old readers ignore them.
3. Stable ids: host id in `host.json` and `hello`; repository id derived from the main worktree and remote URL.
4. State machines on paper for work item status, execution, agent availability, with the rule that an execution change never sets a work item status directly (5.5).
5. Write the Architecture Proposal and the "P0 Technical Architecture v2" from the existing specs (section 7).
6. Verify: host tests for the envelope; `PROTO` unchanged; old Desktop against new host and the reverse.

**V1. Work item and one board**

1. (Provisional: assumes the local host owns work items; section 7, open question 2.) Table and type `work_items` (key, type from a fixed list, parent, title, description, acceptance criteria, status, priority, labels, assignee as text for now, source link to a tracker ticket) and `tasks.work_item_id`; commands under a new cap.
2. Import: a tracker ticket or a board card becomes or links to a work item; existing assignments (`assignments.json`) are linked, not migrated destructively.
3. One board over work items with configurable columns (reuse `BoardColumn`); a card shows state of its newest execution, a separate "needs you" mark, cost summed over executions, PR link.
4. Board actions call the host (`wfrun.start`, `execution.start`); the terminal tab path stays as "open in a terminal".
5. Column auto-run becomes a host rule (reuse monitor rule approval, cap and fence check); remove the Desktop timer path once parity is shown.
6. Detail page: description, criteria, executions, plan, gates, events, diff, PR.
7. Backlog and list views; "my work" filter.
8. QA once: close the app, a rule-started item still runs; reopen, board is right.

**V2. Agent Definitions and Teams**

1. Extend `Role` additively: version, runtime, tools allow and deny, permission ceiling, budget, output schema, delegation policy (data only for now). Old roles read as version 1.
2. `executions.agent_id`, `agent_version`; `wfrun` snapshot already holds the definition.
3. Teams: name, lead, members; a department is a label.
4. Assignee on a work item or step: person, agent, team, workflow. Assigning an agent starts nothing while the item is in backlog; leaving backlog asks once (idea seen at Multica, `docs/competitors/2026-12-09-agents-on-boards.md:127`; own wording and design).
5. Agent Board: definitions grouped by team, what each runs now, last result, figures from `eval.stats`.
6. Compose check: definition ceiling ∩ Grant ∩ run settings; refuse on widening.
7. QA once.

## 7. Section 20 deliverables

This document is the **Discovery Report** and the **Gap Analysis**. For the other three:

| Deliverable | What exists today | What is missing |
| --- | --- | --- |
| Architecture Proposal | `docs/guide/02-kien-truc.md` (two processes, Desktop, Host, one terminal, one workflow run; 103 lines). Phase specs: `p0-host-spec.md` (498 lines: protocol section 5, session state machine 6, ring buffer 7, event log 8, host lifecycle 9, security 11, failure modes 12), `p1-agent-ops-spec.md` (Task and Execution model, section 4), `p2-runtime-adapter-spec.md` (adapter contract, section 4), `p3-orchestrator-spec.md` (delegation contract, Plan, placement), `p4-workflow-spec.md`, `p5-remote-host-spec.md`, `p6-extensions-spec.md`, `desktop-identity-spec.md`, `monitor-host-spec.md`. FRDs `docs/frd/08-host.md` to `12-api.md`. | One document in v3.0's six layers; the target model for work item, agent, team, delegation, policy; a migration strategy. The specs are decision logs per package, in Vietnamese, not a single architecture. |
| P0 Technical Specification | `p0-host-spec.md` is exactly this for the built system, with results per package. | A "v2" that states the contracts as they are now after P1 to P9 (the spec stops at P0 scope) plus V0's additions. |
| Implementation Plan | Section 6 of this report as a draft. | Tickets, acceptance criteria and test strategy per phase, after the decisions. |
| "P0 Technical Architecture v2" (Desktop, Daemon, Agent Runtime, Session, Execution, Event Protocol) | Daemon and session: `p0-host-spec.md` 4 to 9. Runtime: `p2` section 4 and `runtime/mod.rs`. Execution: `p1` section 4, `task.rs`. Event protocol: `p0` section 8, `eventlog.rs`, `msg.rs`. | Mostly a consolidation, not new design. New parts: envelope ids, host id, queue, retry and recovery semantics, work item to execution relation. |

**Open questions before an Architecture Proposal can be written**

1. Is an Agent Instance a record of its own or an Execution with an agent id (D3)?
2. Does the work item live on the host (so rules work when the app is closed) or on the Desktop (so it spans hosts)? With several hosts, which host owns an item? Recommendation to test: the local host owns items; remote hosts only run executions.
3. Is "project" more than a repository (D2)?
4. Who is the control plane for several hosts: the Desktop (today), or the local host talking to remote hosts (needed for placement while the app is closed)?
5. Event storage: JSONL stays, or SQLite (C9)? Retention for audit?
6. Where does a headless run's transcript live, and may the bot and the phone read it?
7. Which runtime besides Claude, if any, and how is it fenced (C1)?
8. What a policy may pre-approve, and what it never may (deploy, destructive git, secrets).
9. Does mid-run delegation exist at all (C6)?
10. Is the stage model the canonical workflow contract for v3.0 (C5)?
11. Windows: is an unfenced host allowed to run unattended work at all?

## 8. Questions for the owner

Ordered by how much the answer changes the plan.

| # | Question | Options | Recommendation |
| --- | --- | --- | --- |
| 1 | **How much of "comparable to Jira"?** (C2) | (a) full; (b) thin own work item + board, list, backlog, detail; (c) tracker tickets only | (b) |
| 2 | **Provider independence now or as a contract?** (C1) | (a) Claude only; (b) clean contract + conformance test, no second runtime; (c) second CLI now (which one, with which account?); (d) API providers | (b) |
| 3 | **Workflow model.** (C5) | (a) new graph engine; (b) keep stages, add canvas for runs, command steps, condition, retry | (b) |
| 4 | **Does v2.1 principle 4 still bind** (every start traces to an approval, a policy being an approval in advance)? (C7) | yes / no | yes |
| 5 | **Agent Organization depth.** (C3) | (a) departments, leads, full lifecycle; (b) Agent Definition + Team + instance as execution | (b) |
| 6 | **May an agent delegate during a run?** (C6) | (a) never, proposals only; (b) yes, through a host tool under a policy, later | (b), after V2 |
| 7 | **Order: is V1 (work item and board) the first build phase**, ahead of Home, canvas and Telegram? | yes / another order | yes: it is the largest gap and the one the named competitor is strongest at |
| 8 | **Telegram.** (C11) | build in V7 / skip | build only if used daily |
| 9 | **Three OS on CI still a principle?** (C14) | keep / relax to "where feasible" | keep |
| 10 | **Extension signing.** (C8) | (a) hash + permission diff now, signatures later; (b) signatures now | (a) |
| 11 | **Audit retention.** Events are deleted after 30 days or 200 MB (`eventlog.rs:24`). | keep / keep decisions (approvals, policy and safety changes) for longer in the database | keep decisions longer |
| 12 | **The open v2.1 items** (not run for real per `docs/qa-p9-manual.html` rows 4 to 16: Discord bot, phone page on a phone, SSH to another machine, Linux fence; plus Windows by hand): before V1, or in parallel? | before / parallel / drop | parallel, as v2.1 did |

## 9. What was not verified

- **Nothing was run.** No build, no test, no app start. Every "done" means the code is there and, where a doc says so, was tested earlier; it does not mean it works today.
- **Helper audits.** Three read-only helper audits were started. Only the one for the Desktop UI (sections 3 to 5 of the goal) reported; its lines carry †. The audits for framework, bots and internal agent, and for security, infrastructure and reliability were stopped by a usage limit before reporting. Those areas were mapped by the author with fewer files read than planned: 3.9 to 3.12 and 3.14 rest on the module headers, type definitions and the lines cited, not on a full read of `phone.rs` (2,116 lines), `phone_web.rs`, `api.rs`, `reactions.rs`, `monitors.rs`, `remote.rs`, `grant.rs`, `claude.rs` or `interactive.rs`.
- **Not opened at all:** `src-tauri/src/keychain.rs` and anything holding secrets (by rule); `src-tauri/src/extensions.rs`; `src/components/BotChat.tsx`; `src-tauri/src/claude.rs` (how the in-app bot calls Claude and which tools it passes; the Read, Grep, Glob claim rests on commit 7290ebc's message); `src-tauri/src/library.rs` beyond its type list; the Settings Framework and Library panels (11.2 "browse, search, create, edit" rests on file names and on `docs/frd/03-framework.md` existing).
- **Remote host:** reconnect behaviour, and the reconnect code were not read; real SSH to a second machine is marked not run in `docs/qa-p9-manual.html` (rows 12 to 15).
- **P9 results:** only the status cells of `docs/qa-p9-manual.html` were read (rows 4 to 16 not run).
- **Linux and Windows fence state** is taken from `sandbox.rs:1-8` and `goal-v2.1-check.md`; not re-read in `sandbox.rs` beyond line 40.
- **Board path.** `deliver` (`src/App.tsx:910-965`) was re-opened: it writes into a tab or creates a worktree and a tab, and calls no host run command. What `task_create` from the bot starts (`src/components/BotChat.tsx:94`) was not traced into Rust: the 3.9 row "start Agents" is UNCONFIRMED as `done` (a Task is created; whether a run starts with it was not read).
- **Counts.** 487 requirement rows are counted from the tables of section 3. "About 110 event kinds" comes from a grep of `append` call sites and five wrappers; it is a lower bound (the grep is known to have missed at least `plan.done`, `wfrun.done`, `wfrun.failed`).
- **Competitor files.** Written by other agents while this report was written; read only in the parts named in "How to read". Sections 2.4 to 2.18 and 5 to 7 of `platform-and-goal.md`, sections 1 to 7 of `runtimes-and-protocols.md` and all of `discovery-sweep.md` were not read. Their facts carry their own READ / UNVERIFIED marks there.
- **`docs/product-goal-v3-security.md`** appeared after sections 3 to 6 were written and was not read: the control columns of 3.14 and 6.2 were not checked against its threat model.
- **Sizes** are judgments against past phases, not estimates from a design.
