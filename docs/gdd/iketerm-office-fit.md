# GDD and ikeTerm Office: what fits

Written 2026-11-21 against [GDD v0.1](gdd-v0.1.md), [GDD v0.2](gdd-v0.2.md) and [GDD v0.3](gdd-v0.3.md), and
ikeTerm at `a0aad7c`.
Update it when either the GDD or the Office changes what is listed under "Already in ikeTerm".

## Verdict

ikeTerm Office can be the GDD's **vertical slice**: one office, real agents, one project at a time (GDD v0.1 §38, v0.2
§10). It cannot be the whole game. The open-world city, the simulated workforce and market, and the "AAA open world"
scope do not fit an app whose first job is a terminal, on an 8 GB minimum machine.

The hardest part of the GDD is the real AI runtime (v0.1 §11, §30; "Real AI Execution", "Observable Agents",
"Human-in-the-Loop"). ikeTerm already is that runtime, so the slice starts much further along than the GDD's P0–P2
assume.

## Already in ikeTerm

| GDD | In ikeTerm |
| --- | --- |
| Real AI Execution, Local CLI Runtime | Each Claude tab is a real `claude` process in a pty. |
| Observable Agents and Subagents, Background Tasks | Agent status (busy, idle, waiting, stuck, shell), subagents and background commands per session; the Agents board. |
| Human-in-the-Loop, Permission-Based Execution | Permission prompts surface in the Needs-you queue and can be answered in the Office. |
| "Do not mark Completed before the Execution Result" (v0.1 §30, v0.2 §4.3) | Office state is read from the runtime, never advanced by a clock. |
| Save/Load matches Runtime State (v0.1 §36) | Session restore reruns `claude --resume`; the Office rebuilds from live state. |
| Parallel execution, Delegated (v0.2 §5.3) | Fan-out: one prompt to many tabs or to N new worktrees, with a compare table. |
| Assign Task (v0.2 §3.2) | Prompts to busy agents queue and go out when they turn idle. |
| Review Deliverables, Inspect Artifacts | Changes panel: diff with line comments sent back to the tab. |
| AI Token Cost (v0.1 §18, v0.2 §8) | Usage view counts tokens and an estimated cost from Claude Code transcripts; the quota badge. |
| Third-person office, walk, interact, minimap | Office walk view, E to talk, checkpoints, per-project rooms, Monitor room. |
| Startup → Global Corporation (v0.1 §1, v0.2 §9) | The five maps: Garage → Open floor → Department floor → Two-storey HQ → Tower floor. |
| Dynamic Events, external | Monitor panel: Jira, GitLab, GitHub, Sentry events delivered to a tab. |
| AAA polish (P6) | docs/office-graphics-plan.html. |

## What GDD v0.3 settles for ikeTerm

- **Employee and Agent (v0.3 §3.3, §5.1):** four separate entities, Employee → Agent → Runtime Instance → Execution;
  one employee may stand for one agent, several, or a group of background tasks. In ikeTerm: a Claude tab is a Runtime
  Instance, each prompt it works on is an Execution, its subagents are Subagent Executions. Today the Office draws one
  person per tab; the game layer needs an Employee record that points at one or more tabs. This answers the earlier
  open question 2.
- **Runtime Abstraction Layer (v0.3 §6):** the GDD wants providers behind adapters that declare their capabilities.
  ikeTerm has one runtime, Claude Code. Its capabilities as an adapter:

  | Capability (v0.3 §6.2) | Claude Code in ikeTerm |
  | --- | --- |
  | Start / Stop Execution | Yes: send a prompt; Stop sends Esc. |
  | Stream Events, Get Status | Yes: status from the session files and the pty. |
  | Get Logs | Yes: the terminal and the transcript. |
  | Get Artifacts | Partly: the git diff of the worktree; no artifact list. |
  | Spawn Subagent | Yes, by the agent itself; tracked. |
  | Background Execution | Yes: background commands are tracked. |
  | Resume Execution | Partly: `claude --resume` restores the session, not a running tool call. |
  | Permission Control | Yes: permission prompts and the tab's permission mode. |

  A second adapter (Codex, Gemini) is not planned; the event contract below is where it would plug in.
- **Execution and event contract (v0.3 §6.3–6.4):** ikeTerm's statuses map to the execution lifecycle: busy → Running,
  waiting → Waiting (approval), idle after a prompt → Succeeded only when the turn ended, stuck → a candidate Incident,
  a closed tab or a lost pty → Interrupted. ikeTerm has no Execution ID or event log yet; both are needed for Retry
  as a new attempt (§8.4) and for reconcile after restart (§17).
- **AI cost (v0.3 §9.3):** ikeTerm's Usage figure is computed from transcripts, so the game must label it **Estimated
  Cost**, as §9.3 requires.
- **Revenue (v0.3 §9.4):** "recognised by the contract's payment terms". ikeTerm still needs a rule for what a payment
  milestone is (open question 1 stays open, now as "which real event is a milestone").
- **Engine undecided, multi-platform, console and cloud (v0.3 §1):** the GDD keeps the engine open for its own game.
  For ikeTerm Office the engine is fixed (Three.js in Tauri), platforms are macOS, Windows and Linux, and console or
  cloud do not apply.

## Vertical slice: First Enterprise Project (v0.2 §10), step by step

| # | Step | Status in ikeTerm |
| --- | --- | --- |
| 1 | CEO receives a Web Application contract | **New.** A "contract" is a repo plus a brief; revenue rule below. |
| 2 | CEO goes to the PM department | Partly: rooms per project exist; no PM department. |
| 3 | Hand the request to a PM Agent | **New:** send the brief to a chosen Claude tab from the Office (uses the queued prompt). |
| 4 | PM Agent proposes a task breakdown | Agent does this in its own words; **new:** read the plan back into the Office as a list. |
| 5 | CEO approves | Partly: permission prompts exist; **new:** an "Approve plan" action that sends the reply. |
| 6 | Orchestrator spawns and assigns subagents | Exists: Claude's own subagents are tracked and drawn as helpers. |
| 7 | Agents execute through the local CLI | Exists. |
| 8 | CEO watches at the AI Operations Center | Partly: Agents board and Monitor room; **new:** an operations room on the map. |
| 9 | An agent fails, an Incident appears | Partly: "stuck" status; **new:** incident card with choices. |
| 10 | CEO chooses Retry or Reassign | **New:** Retry = resend the task; Reassign = send it to another tab. |
| 11–12 | QA Agent tests, Reviewer Agent reviews | Agent-driven; ikeTerm only needs to show which tab does it. |
| 13 | CEO approves deliverables | Partly: Changes panel; **new:** open it from the Office. |
| 14 | Revenue and cost recorded | Cost exists (Usage); **new:** revenue, needs a rule. |
| 15 | Reputation, next opportunity unlocked | **New:** progression; next map unlocks. |

## Does not fit ikeTerm

- **Open-world city** (v0.1 Part II, §32; P4): districts, vehicles, client, investor and competitor NPCs, market
  simulation. The Office already adds about 600 MB against a 400 MB budget; a city would multiply that, and the
  GDD itself puts it in P4–P5.
- **Simulated workforce** (v0.1 §12): salaries, satisfaction, promotions for people who are not agents. Fake staff
  beside real agents blurs which work is real, and adds load to a terminal app.
- **Character creation, CEO skill tree, difficulty levels** (v0.1 §9, §35; v0.2 §3.3): later, if at all.
- **Engine choice** (v0.2 §11.1): the GDD weighs Unreal 5 or Unity. ikeTerm Office is Three.js inside Tauri's
  WebView, and stays so; a separate game would be a separate product.
- Multiplayer, several runtime providers at once, combat: the GDD itself excludes them (v0.1 §40).

## Decisions needed before building

1. **Revenue.** What earns money in the game: a merged PR, a finished task, an approved deliverable, agent hours?
   Cost can be real (Usage, labelled Estimated); revenue cannot, so the rule must be visible and simple. GDD v0.3 §9.4
   ties revenue to payment terms: the rule decides which real event counts as a payment milestone.
2. ~~Employee and Agent~~: settled by GDD v0.3 §3.3 and §5.1 (see above).
3. **How much game in a terminal.** The game layer must be possible to switch off and must not slow the terminal.
   Does it live only in the Office view, or also add badges elsewhere (sidebar, Agents board)?

## Proposed order

0. Execution records: an ID per prompt sent to a tab, its attempts, status changes and cost, kept on disk (v0.3 §6.4,
   §8.4, §17). Every later step reads them.
1. Assign from the Office: send a brief to a tab, read its plan back, Approve / Reject (steps 3–5).
2. Incidents: a stuck or failed agent opens a card with Retry, Reassign, Open tab (steps 9–10).
3. Deliver: open Changes from the Office and approve (step 13).
4. Economy: real cost from Usage, revenue by the chosen rule (step 14).
5. Progression and three missions that use real actions: first agent, first task, first approved delivery; the next
   map unlocks (steps 1, 15).

Graphics work (docs/office-graphics-plan.html) continues alongside, as GDD v0.1 §37 allows.
