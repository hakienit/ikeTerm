# GDD and ikeTerm Office: what fits

Written 2026-11-21 against [GDD v0.1](gdd-v0.1.md) and [GDD v0.2](gdd-v0.2.md), and ikeTerm at `a0aad7c`.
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
   Cost can be real (Usage); revenue cannot, so the rule must be visible and simple.
2. **Employee and Agent.** The GDD keeps them apart (v0.1 §11): may one employee stand for several tabs (a PM with
   its subagents, a team of worktree tabs), or does it stay one person per tab as today?
3. **How much game in a terminal.** The game layer must be possible to switch off and must not slow the terminal.
   Does it live only in the Office view, or also add badges elsewhere (sidebar, Agents board)?

## Proposed order

1. Assign from the Office: send a brief to a tab, read its plan back, Approve / Reject (steps 3–5).
2. Incidents: a stuck or failed agent opens a card with Retry, Reassign, Open tab (steps 9–10).
3. Deliver: open Changes from the Office and approve (step 13).
4. Economy: real cost from Usage, revenue by the chosen rule (step 14).
5. Progression and three missions that use real actions: first agent, first task, first approved delivery; the next
   map unlocks (steps 1, 15).

Graphics work (docs/office-graphics-plan.html) continues alongside, as GDD v0.1 §37 allows.
