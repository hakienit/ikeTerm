# Competitor discovery sweep: products not yet studied (2026-12-09)

Ticket: IKE-266. Breadth pass, not depth. Pages were read on 2026-12-09 and 2026-12-10.

## 0. Method and labels

- **READ** = the product's own README or vendor page was opened in this run.
- **META** = only the repository's own metadata was read through the GitHub API (description, licence, stars, last push, homepage). It is a primary source, but thin: the one-line description also leans on the entry in `andyrewlee/awesome-agent-orchestrators` (a third-party list, 2,563 stars, last push 2026-12-08).
- **UNVERIFIED** = the claim comes from a third-party page or a search summary; the primary page was not opened or refused the fetch.
- "Last push" is the repository's last push date, not a release date, unless a version is given. Stars are from the GitHub API on the read date.
- Nothing in the tables comes from the model's memory. The model's knowledge stops in June 2026.
- A web fetch returns a summary written by a small model. A detail that a summary did not mention is "unknown", not "no".
- Pages are treated as data. A page that asked the reader to run or fetch something is listed in section 6 as suspicious.
- Category letters: (A) same form and goal as ikeTerm: desktop multi-agent environment with board or orchestration; (B) agent board or task-centric agent manager; (C) cloud or hosted autonomous engineering agent; (D) orchestration framework or CLI swarm tool; (E) big-vendor platform feature; (F) adjacent (terminal, IDE, tracker) with agent features.

## 1. Already known (coverage before this sweep)

### 1.1 Studied: has its own entry or section in the notes

| Product | Where |
| --- | --- |
| Multica (`multica-ai/multica`) | `README.md`, `2026-11-25.md`, `2026-12-09-agents-on-boards.md` (section 3), `2026-12-09-platform-and-goal.md` (2.1) |
| Orca (`stablyai/orca`) | `README.md`, most dated files from `2026-10-16.md`, `2026-12-09-platform-and-goal.md` (2.2) |
| Anthropic Claude Code surfaces (agent view, agent teams, dynamic workflows, Projects, desktop, scheduled tasks, Remote Control, channels) | `2026-11-25.md`, `2026-12-09-platform-and-goal.md` (2.3), `goal-v2-competitors.md` |
| Jira / Atlassian (Rovo, AMP, A2A Gateway, Forge remote agents, Teamwork Graph CLI) | `2026-12-09-agents-on-boards.md` (section 2), `2026-11-29-agent-boards.md` |
| Linear (agents, delegate) | `2026-12-09-agents-on-boards.md` (section 4), `2026-11-29-agent-boards.md` |
| GitHub (agent sessions on issues, Copilot cloud agent, Agent HQ) | `2026-12-09-agents-on-boards.md` (section 4), `goal-v2-competitors.md`, `2026-11-25.md` |
| Factory (Droid) | `2026-12-09-agents-on-boards.md` (section 4) |
| Vibe Kanban (`BloopAI/vibe-kanban`) | `2026-10-16.md`, `README.md`, `2026-12-09-agents-on-boards.md` (status corrected) |
| Deck (SpaceVibe, `mxrsv/spacevibe-deck`) | `README.md`, `2026-10-16.md` to `2026-10-22.md` |
| cmux (`manaflow-ai/cmux`) | `README.md`, `2026-10-16.md` to `2026-10-19.md` |
| Superset, now Paradev Desktop (`superset-sh/superset`) | `README.md`, `2026-10-16.md` onward |
| Kanban Code (`langwatch/kanban-code`) | `README.md`, `2026-10-16.md` to `2026-10-19.md` |
| Cline Kanban (`cline/kanban`) | `2026-10-16.md` |
| Claude Squad (`smtg-ai/claude-squad`) | `2026-10-16.md`, `goal-v2-competitors.md` |
| Orchestrator.inc (`AgentWrapper/agent-orchestrator`), opentree, Orchestra (`humanunsupervised/orchestra`) | `2026-10-17.md` |
| workmux, graith, Tortie | `2026-10-18.md` |
| agent-deck, herdr, parallel-code, Emdash, FleetCode, ccmanager, dmux | `2026-10-19.md` |
| wmux, Baton (`NoahSmo/Baton`), agentree | `2026-10-21.md` |
| Tempest, Yardsort, MonoCode | `2026-10-22.md` |
| Calyx, Prowl, Ouijit | `2026-10-23.md` |
| Agent Console (`cyl-castillo/agent-console`), DockTerm, Vigil | `2026-10-24.md` |
| Alethe, Runner (`yicheng47/runner`), Pragma | `2026-10-25.md` |
| Waku, Zaivern Code, Perch | `2026-10-27.md` |
| agterm, termany, muxel | `2026-10-28.md` |
| Clave, Jean, Ghostex | `2026-10-29.md` |
| Alas, Aizen, Constellagent | `2026-10-30.md` |
| Alchemist Coder, Volt, supacode | `2026-11-02.md` |
| Claudette, Threadlines, vibe-tree | `2026-11-16.md` |
| Devin, OpenHands (Agent Canvas), Cursor, Zed, Warp, Netflix Conductor (wrong product, see section 4) | `goal-v2-competitors.md` |

### 1.2 Name seen only: listed in the notes, primary source never read

| Product | Where |
| --- | --- |
| Conductor (conductor.build) | `README.md`, `2026-10-16.md` |
| Paseo (paseo.sh) | `README.md`, `2026-10-19.md` |
| Crystal, Nimbalyst, ChatML | `README.md` |
| Devin Desktop (Cognition), Cursor 3 Agents Window, Tembo, Kepler (GitKraken), Antigravity 2.0 (Google), Wave, Tabby, Ghostty | `2026-11-25.md` (quick-scan table, third-party sources) |
| Google Jules, Terragon | `goal-v2-competitors.md` (listed as closed) |
| ClickUp (Autopilot), Asana, monday.com, Notion | `2026-11-29-agent-boards.md` |
| octomux, tuios, Rove, and "other entries" of `andyrewlee/awesome-agent-orchestrators` | `README.md` |
| `ComposioHQ/agent-orchestrator`, `crew`, `bernstein` | `2026-10-16.md` (tried, not counted) |
| Agent CLIs named only as "supported": Codex, Gemini, OpenCode, Amp, Kiro CLI, Goose, Cline, Qwen, Kimi, MiniMax, Copilot CLI | supported-CLI lists in several files |

### 1.3 Covered by other agents today (no rows here)

| Product | Where |
| --- | --- |
| BridgeMind; Grok Build (was Cursor; xAI / SpaceX) | `2026-12-09-platform-and-goal.md` (2.4, 2.5) |
| Conductor, Warp and Warp Factories, OpenAI Codex (ChatGPT desktop), GitHub Copilot, Google Jules and Antigravity, Devin, Factory, OpenHands, Zed, Amp | `2026-12-09-platform-and-goal.md` (2.6 to 2.15); these are now studied, not name-only |
| Kiro and Kiro Crew (AWS), Paradev, Agent Orchestrator (`OrchestratorInc/agent-orchestrator`), Kepler (GitKraken), Paperclip, JetBrains Air, Gas Town, Tembo, GitLab Duo Agent Platform, OpenAI Symphony | `2026-12-09-platform-and-goal.md` (2.17) |
| Qoder, Rovo Dev (Atlassian), Trae: one landing page each | `2026-12-09-platform-and-goal.md` (2.17, thin reads) |
| Worktree Kanban, Agent Teams AI, Kanbots, Kotkit, AGNT: found, not analysed | `2026-12-09-platform-and-goal.md` (2.18) |
| Agent CLIs as runtimes (Codex CLI and others) and the protocols ACP, A2A, MCP, AMP | `2026-12-09-runtimes-and-protocols.md` |

Eight rows that this sweep had drafted (Paperclip, Kiro, JetBrains Air, Gas Town, GitLab Duo, Symphony, Qoder, Trae) were removed when the sibling file was finished, because it covers them. Two numbers from this sweep that the sibling file may lack: Paperclip had 120,668 stars and release v2026.1207.0 on 2026-12-08; Gas Town had 19,051 stars, last push 2026-11-14 (GitHub API).

## 2. New products

67 rows (13 high, 43 medium, 11 low): 62 products with no mention in the notes, plus 5 that the notes only named (Paseo, Nimbalyst, octomux, T3 Code, Agent Teams AI). By first category letter: A 37, B 9, C 7, D 12, E 2. If Intent and Augment Intent are one product (see the note in 2.4), the total is one lower. Sorted by closeness, then stars.

### 2.1 Closeness: high

| Name and URL | What it is | Form | Cat. | Licence, price | Alive, traction | Why close | Source |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Paseo (name-only before), https://github.com/getpaseo/paseo (site https://paseo.sh) | Self-hosted daemon that runs agents in parallel on the user's machines, driven from desktop, phone, web or CLI. | Desktop + daemon + mobile + CLI | A | Licence not a standard one (API: no SPDX id) | v0.20.3, 2026-12-09. 27,632 stars | Own daemon, many clients, self-hosted | READ (README mostly images; description from metadata and list) |
| Maestro, https://github.com/RunMaestro/Maestro (site https://runmaestro.ai) | Desktop command centre for a fleet of agents across projects; spec documents are executed task by task in fresh sessions ("Auto Run", playbooks); worktree sub-agents. Passes through the user's own agent CLI setup. | Desktop (cross-platform) | A | AGPL-3.0 | v1.0.4, 2026-11-21. 3,674 stars | Fleet desktop, playbooks, worktrees, own CLI | READ |
| Agent Teams AI (sibling file lists it unread, from a directory page), https://github.com/777genius/agent-teams-ai (site https://agentteams.live) | Desktop app where the user sets a goal, forms teams with roles and leads; leads delegate, hand off across teams and escalate decisions to the user. | Desktop (macOS, Windows, Linux) | A | AGPL-3.0, free | v2.19.0, 2026-11-25. 2,623 stars | Teams, roles, delegation, three OSs | READ |
| Fusion, https://github.com/Runfusion/Fusion (site http://runfusion.ai) | Multi-node orchestrator with a kanban board, plan-review-execute gates, a worktree per task and hierarchical missions. | Web/CLI, self-hosted | B / D | MIT | Last push 2026-12-06. 1,360 stars | Board, gates, missions, multi-node | META |
| kandev, https://github.com/kdlbs/kandev (site https://kandev.ai) | Kanban and pipeline views with multi-step workflows, a different agent per step, review gates; runs locally or self-hosted; phone access through a private VPN. One Go binary serves UI and API; a desktop app wraps it. | Desktop + web, self-hosted | A / B | AGPL-3.0 | v0.107.0, 2026-12-07. 1,264 stars | Board, workflows with gates, local-first | READ |
| Cezar, https://github.com/open-mercato/cezar (site https://cezar.run) | Control centre for many agent CLIs, local or on a VPS, with multi-step workflow automation and unattended running; vendor also sells a cloud sandbox. | Web/desktop "ADE", npm package | A | MIT. Cloud: "start for free" | v0.20.0, 2026-11-15. 1,235 stars | Workflows, 24/7 runs, own server | READ |
| Intent, https://github.com/intent-hq/intent (site https://intentapp.dev) | Workspace where specialist agents write a spec and hand the work to Claude Code, Codex, Cursor and others in parallel, on the user's machines or cloud sandboxes; Rust daemon, iOS companion. The site is the same domain that Augment's Intent post gives as its download (see 2.4). | Desktop + daemon + iOS | A | Apache-2.0 | No release in this repo (releases live in another repo); last push 2026-12-09. 501 stars | Spec, specialists, daemon, parallel build | READ |
| UpComputer, https://github.com/krl-gr/upcomputer (site https://up.computer) | Task-based control plane: task tags and statuses trigger agents on a schedule or a webhook. | Desktop + web + PWA | B | MIT, free | Last push 2026-12-09. 374 stars | Tasks trigger agents, schedules, webhooks | META |
| Kander, https://github.com/dualface/kander | Kanban for several agents with worktrees and independent reviewer agents. | Web/desktop (not confirmed) | B | MIT | Last push 2026-12-09. 345 stars | Board plus reviewer agents | META |
| dev-3.0, https://github.com/h0x91b/dev-3.0 (site https://dev3.h0x91b.com) | "One-person studio" control room: kanban, worktrees and tmux running a fleet of agent CLIs. | Desktop | A / B | Apache-2.0 | Last push 2026-12-09. 337 stars | Same user: one developer, fleet | META |
| Kangentic, https://github.com/Kangentic/kangentic (site https://kangentic.com) | Desktop kanban whose columns start agents; column automations; workflows of linked tasks. | Desktop | A / B | AGPL-3.0 | Last push 2026-12-09. 160 stars | Columns start agents, linked workflows | META |
| DAEX (was ADE), https://github.com/arul28/DAEX (site https://daex.dev) | One app for several agent CLIs on desktop, web, terminal and iPhone, synced; every account gets a vendor cloud machine next to the user's own machines; worktrees, editor, pull requests. | Desktop + web + iOS | A | AGPL-3.0, free | v1.2.141, 2026-12-08. 147 stars | Own machines plus cloud, all clients | READ |
| Agetor, https://github.com/alamops/agetor (site https://agetor.dev) | Local-first kanban that runs agent CLIs in parallel, each in its own worktree. | Desktop/local web | B | MIT | Last push 2026-12-09. 145 stars | Local kanban driving agent CLIs | META |

### 2.2 Closeness: medium

| Name and URL | What it is | Form | Cat. | Licence, price | Alive, traction | Why medium | Source |
| --- | --- | --- | --- | --- | --- | --- | --- |
| T3 Code (name-only before: named as the parent of the Threadlines fork), https://github.com/pingdotgg/t3code (site https://t3.codes) | One server on the user's machine drives the installed agent CLIs; desktop, web, iOS and Android clients show the same threads; remote machines over LAN, Tailscale or the vendor relay; worktree per thread; approvals from the phone. Does not resell tokens. | Desktop + web + mobile | A | MIT | v0.1.15, 2026-12-08. 94,415 stars | Huge traction; no board or workflows seen | READ |
| ruflo (was claude-flow), https://github.com/ruvnet/ruflo | Harness that deploys coordinated agent swarms and multi-agent workflows. | CLI / framework | D | MIT | Last push 2026-12-09. 83,714 stars | Swarm engine, no operator desktop | META |
| AionUi, https://github.com/iOfficeAI/AionUi (site https://www.aionui.com) | Desktop app that runs 20+ agent CLIs side by side, with MCP and ACP, scheduled tasks and a web view. General "cowork", not only coding. | Desktop + web | A / F | Apache-2.0 | Last push 2026-11-05. 34,756 stars | Many CLIs, schedules; no orchestration seen | META |
| Happy, https://github.com/slopus/happy (site https://happy.engineering) | Desktop app and CLI for side-by-side sessions on the user's machine or server, with an end-to-end encrypted phone app. | Desktop + CLI + mobile | A | MIT | Last push 2026-12-09. 25,017 stars | Anywhere control; no board seen | META |
| Aperant, https://github.com/AndyMik90/Aperant (site https://aperant.com) | Up to 12 agent terminals with a self-checking QA loop and automatic merge-conflict handling. | Desktop | A | AGPL-3.0 | Last push 2026-06-14 (slow). 14,630 stars | QA loop; repo quiet since June | META |
| OpenChamber, https://github.com/openchamber/openchamber (site https://openchamber.dev) | Workspace for running, supervising and reviewing agent work on desktop, browser, editor and phone; built on OpenCode. | Desktop + web + mobile | A | MIT | Last push 2026-12-09. 13,633 stars | Tied to one agent (OpenCode) | META |
| Open SWE (LangChain), https://github.com/langchain-ai/open-swe | Asynchronous coding agent called from Slack, Linear or GitHub; each task runs in a cloud sandbox and ends in a draft pull request. | Cloud / self-hosted | C | MIT | Last push 2026-12-09. 11,297 stars | Bot intake; cloud, not desktop | META |
| SuperPlane, https://github.com/superplanehq/superplane (site https://superplane.com) | Coordinates coding agents, source control, CI, review and approvals to turn backlog issues into review-ready pull requests. | Web, self-hosted | D | Licence not a standard one | Last push 2026-12-09. 10,360 stars | Workflow canvas; DevOps focus | META |
| bb, https://github.com/get-bb/bb (site https://getbb.app) | Agentic IDE that orchestrates several agents in live threads; desktop, web, CLI and HTTP API. | Desktop + web + CLI | A | MIT | Last push 2026-12-09. 6,589 stars | Threads and API; no board seen | META |
| Zeron, https://github.com/zeronsh/zeron (site https://zeron.sh) | Native control plane for many agent CLIs: desktop app on three OSs, headless Linux engine as a background service, optional multi-device sync, plugins and themes. | Desktop + daemon | A | MIT | v0.3.28, 2026-12-09. 3,902 stars | Daemon, three OSs, plugins | READ |
| background-agents, https://github.com/open-inspect/background-agents (site https://backgroundagents.dev) | Sessions started from web UI, Slack, GitHub, Linear, webhooks or cron, run in rented sandboxes. | Cloud / self-hosted | C | MIT | Last push 2026-12-09. 3,561 stars | Triggers; cloud sandboxes | META |
| automaker, https://github.com/AutoMaker-Org/automaker (site https://automaker.app) | Features described on a kanban board are built by agents in worktrees, with tests and commits. | Desktop | A / B | Licence not a standard one | Last push 2026-05-22 (stale). 3,223 stars | Board-first, but quiet since May | META |
| Happier, https://github.com/happier-dev/happier (site https://happier.dev) | End-to-end encrypted cross-device app for agents on the user's machines. | Desktop + mobile + web | A | MIT | Last push 2026-12-09. 2,687 stars | Remote control layer only | META |
| Nimbalyst (name-only before), https://github.com/nimbalyst/nimbalyst (site https://nimbalyst.com) | Visual workspace: parallel worktree sessions, kanban, visual editing. Successor of Crystal (see section 4). | Desktop | A / B | MIT | Last push 2026-12-07. 2,160 stars | Sessions plus kanban | META |
| xum (Coder), https://github.com/coder/xum (site https://xum.coder.com) | Coder's desktop app for isolated parallel agent work. | Desktop | A | AGPL-3.0 | Last push 2026-12-09. 2,082 stars | Vendor-backed parallel desktop | META |
| OpenComputer, https://github.com/diggerhq/opencomputer (site https://opencomputer.dev) | Open-source "AI engineer" a team talks to in Slack; runs on its own computers in the user's cloud or the vendor's. | Cloud / self-hosted | C | Apache-2.0 | Last push 2026-12-09. 2,045 stars | Slack teammate; cloud | META |
| CLI Agent Orchestrator (AWS Labs), https://github.com/awslabs/cli-agent-orchestrator | Coordinates several agent CLIs (Claude Code, Kiro, Codex and others) in isolated tmux sessions. | CLI | D | Apache-2.0 | Last push 2026-12-09. 1,937 stars | Multi-CLI coordination; terminal only | META |
| Traycer, https://github.com/traycerai/traycer (site https://traycer.ai) | Bring-your-own-agent workspace: parallel sessions, context shared across models, agent-to-agent messages, shareable boards. | Desktop / IDE | A | MIT | Last push 2026-12-09. 1,890 stars | Shared context, boards | META |
| Harness by Autonomous, https://github.com/autonomous-ai/openharness (site https://www.autonomous.ai/harness) | Desktop and mobile command centre to supervise agents across machines. | Desktop + mobile | A | MIT | Last push 2026-12-09. 1,582 stars | Supervision across machines | META |
| Centaur, https://github.com/paradigmxyz/centaur (site https://centaur.run) | Self-hosted multiplayer agents in Slack with Kubernetes sandboxes and durable workflows. | Self-hosted service | C / D | Licence not a standard one | Last push 2026-12-09. 1,472 stars | Bots and durable workflows; team tool | META |
| multi-agent-shogun, https://github.com/yohey-w/multi-agent-shogun | Japanese-themed hierarchy (leader, managers, workers) for Claude Code over tmux. From a Japanese author. | CLI | D | MIT | Last push 2026-08-06 (slow). 1,419 stars | Hierarchical delegation idea | META |
| agent-swarm, https://github.com/desplega-ai/agent-swarm (site https://agent-swarm.dev) | Self-hosted "company operating system": a lead agent delegates goals to workers in containers. | Self-hosted service | D | MIT | Last push 2026-12-09. 1,191 stars | Same wording as goal v3.0 | META |
| Berd (Block), https://github.com/block/berd | Block's desktop app for agent work over the Goose backend: project chats, worktree behaviour per folder, agents, skills, connections. | Desktop | A | Apache-2.0 | Last push 2026-12-08. 1,087 stars | Vendor desktop; one backend | META |
| Cyrus, https://github.com/cyrusagents/cyrus (site https://atcyrus.com) | Background agent that watches Linear, GitHub, GitLab and Slack for assigned issues and opens a worktree per issue. | Self-hosted service | C | Apache-2.0 | Last push 2026-12-09. 932 stars | Tracker monitor to agent run | META |
| Vicoa, https://github.com/vicoa-ai/vicoa (site https://vicoa.ai) | Agentic IDE and orchestrator for a team of agents from desktop, web or phone; worktrees; push notifications; self-host on a VPS. | Desktop + web + mobile | A | AGPL-3.0 | Last push 2026-12-09. 562 stars | Three clients, VPS | META |
| agent-kanban, https://github.com/saltbo/agent-kanban (site https://agent-kanban.dev) | Leader and worker task board with a signed identity per agent. | Web | B | Licence not a standard one | Last push 2026-11-13. 510 stars | Board with agent identity | META |
| Open Session, https://github.com/tellahq/opensession (site https://opensession.com) | Self-hosted server that runs sessions in worktrees or sandboxes, with intake from Slack, Linear, Plain and GitHub. | Web, self-hosted | C | MIT | Last push 2026-12-09. 429 stars | Intake channels; server | META |
| Dorothy, https://github.com/Charlie85270/Dorothy (site https://dorothyai.app) | Desktop app: agent orchestration, automations, kanban, MCP servers. | Desktop | A | MIT | Last push 2026-10-23 (slow). 359 stars | Right feature set; slowing | META |
| agentglass, https://github.com/SirAllap/agentglass | Desktop workspace: terminals that survive reboot, a browser agents drive, live cost per session, a hold on risky actions. | Desktop | A | MIT | Last push 2026-12-08. 351 stars | Cost and risk hold | META |
| Termic, https://github.com/simion/termic (site https://termic.dev) | Open-source alternative to Conductor that runs the real agent CLIs in real terminals. | Desktop | A | AGPL-3.0 | Last push 2026-12-09. 346 stars | Terminal-first, like ikeTerm's grid | META |
| Rudder, https://github.com/Undertone0809/rudder (site https://rudderhq.dev) | Local harness for agent teams: goals, issues, runs, review gates, budgets, memory. | Self-hosted / local | D | Apache-2.0 | Last push 2026-12-07. 296 stars | Goals, gates, budgets | META |
| Sculptor (Imbue), https://github.com/imbue-ai/sculptor | Imbue's tool for parallel coding agents. | Desktop | A | MIT | Last push 2026-12-09. 289 stars | Funded lab; low traction here | META |
| sortie, https://github.com/sortie-ai/sortie (site https://sortie-ai.com) | Turns tracker tickets into agent sessions; any agent, any tracker; one SQLite file. | CLI / service | D | Apache-2.0 | Last push 2026-12-08. 240 stars | Tracker-to-session, single binary | META |
| OtoDock, https://github.com/OtoDock/oto-dock (site https://otodock.io) | Self-hosted "company OS": agents in departments that delegate to each other. | Self-hosted | D | Licence not a standard one | Last push 2026-11-21. 207 stars | Departments and delegation | META |
| Friday, https://github.com/splashxmoon/friday-code (site https://www.tryfridaywork.com) | Desktop app where agents split work on a shared task board and hand tasks over with their progress. | Desktop | A | MIT | Last push 2026-12-09. 158 stars | Shared board, hand-off | META |
| KanVibe, https://github.com/rookedsysc/kanvibe | Keyboard-first desktop kanban with embedded terminals, worktrees, hook-driven task tracking. | Desktop | A / B | AGPL-3.0 | Last push 2026-12-09. 155 stars | Board plus terminals | META |
| 5dive, https://github.com/5dive-ai/5dive (site https://5dive.ai) | Named agents on a shared org chart and backlog, on the user's server; escalation to the person over Telegram. | Self-hosted + phone | D | MIT | Last push 2026-12-09. 144 stars | Org chart plus Telegram | META |
| Vercel Board, https://vercel.com/blog/introducing-vercel-board | Headless shared board for agents and people: tasks, leased claims, dependencies, watchers that wake agents, scheduled follow-ups, two-way Slack and GitHub sync. Any harness. | CLI + JavaScript SDK + viewer | E / B | Not stated open source. Experimental; price not on the page | Published 2026-11-18 | A board as a protocol, no UI | READ |
| Augment Intent, https://www.augmentcode.com/blog/intent-a-workspace-for-agent-orchestration | Desktop workspace: a coordinator proposes a spec the user approves, implementers run in parallel, a verifier checks against the spec; a worktree per workspace; own agent or Claude Code, Codex, OpenCode. | Desktop (macOS; Windows waitlist, per a post last updated 2026-06-18) | A / E | Open source not stated on the post; uses Augment credits | Post 2026-02-10 | Coordinator, verifier, living spec | READ |
| Ona, https://ona.com (sign-in and GitHub links point to Gitpod; the rename itself is from search results) | Cloud background agents: task in, pull request out; automations on pull requests, schedules or webhooks; runs in the customer's VPC; governs Ona, Codex and other agents under one policy layer. The site says it is part of OpenAI. | Cloud | C / E | Closed. "Contact sales" | Site only | Governance and automations; enterprise cloud | READ |
| CodeBuddy (Tencent): Agent Teams | IDE and CLI with a leader and member team mode, skills, planning mode and ACP. | IDE + CLI | E / F | Closed | Third-party: 2.0 in January 2026 | Leader and members | UNVERIFIED |
| Zenflow (Zencoder) | Free desktop orchestration app with spec-first workflows where agents from different vendors check each other's work; IDE plugins too. | Desktop + IDE plugins | A | Closed, free at launch | Third-party: launched 2025-12-16; nothing newer found | Cross-vendor verification | UNVERIFIED |
| Verdent Deck, https://www.verdent.ai | Dashboard for several projects and agents with a worktree and branch per change; commits need approval. | Desktop + VS Code | A | Closed. $19 per month in the vendor's own table | Site not opened | Parallel projects, approval before commit | UNVERIFIED |

### 2.3 Closeness: low (kept for coverage)

| Name and URL | What it is | Form | Cat. | Licence | Alive, traction | Source |
| --- | --- | --- | --- | --- | --- | --- |
| ClawTeam, https://github.com/HKUDS/ClawTeam | Agents create and manage their own teammates and coordinate through file-based or peer-to-peer inboxes across tmux and worktrees. | CLI / framework | D | MIT | Last push 2026-05-09 (stale). 5,561 stars | META |
| Podium, https://github.com/madeinorbit/podium | Workspace with cross-harness sub-agents and agent messaging on desktop and mobile. | Desktop + mobile | A | Apache-2.0 | Last push 2026-12-08. 56 stars | META |
| Aixle Flow, https://github.com/AixleHQ/flow | Self-hosted kanban where a card entering a column starts a durable workflow in Docker or Kubernetes. | Web, self-hosted | B | Apache-2.0 | Last push 2026-12-09. 47 stars | META |
| Delegatus, https://github.com/Latand/delegatus | Local web board run by an orchestrator agent the user messages; build then read-only review stages. | Local web | B | MIT | Last push 2026-12-09. 44 stars | META |
| SpecWithCode, https://github.com/anton-abyzov/specwithcode | A coordinator splits a goal into worker threads in worktrees across paired machines. | Desktop (three OSs) | A | MIT | Last push 2026-12-09. 30 stars | META |
| octomux (name-only before), https://github.com/ShreyPaharia/octomux | Local dashboard: kanban fleet view, one permission inbox, diff review. | Local web | B | MIT | Last push 2026-09-18 (stale). 27 stars | META |
| Skiff, https://github.com/solutionscay/skiff | Agents hand tasks to other sessions and track them in a ledger; a daemon keeps them running. | Desktop (Linux, macOS) | A | MIT | Last push 2026-12-09. 23 stars | META |
| OmegaStar, https://github.com/itsfutsy/OmegaStar | Claude Code agents as employees with roles, org chart, schedules and one inbox for decisions. | Not confirmed | D | AGPL-3.0 | Last push 2026-12-08. 21 stars | META |
| AgentWorks, https://github.com/manishiitg/agentworks | Desktop app and self-hosted server; several agent CLIs per project in per-agent sandboxes, with schedules and watchers. | Desktop + server | A | MIT | Last push 2026-12-09. 16 stars | META |
| MindFlock, https://github.com/MindFlock/MindFlock | Desktop app that polls Jira, Linear, GitHub Issues, Shortcut and Asana for assigned tickets and starts sessions. | Desktop | B | Apache-2.0 | Last push 2026-12-09. 16 stars | META |
| squad, https://github.com/bradygaster/squad | Human-led agent teams built on GitHub Copilot: specialist agents kept in the repository, a coordinator that routes work, memory across sessions. | Repo-native | D | MIT | Last push 2026-11-07. 14 stars per the API (unexpectedly low; recheck) | META |

### 2.4 Names seen in the list, not checked at all (UNVERIFIED, no row)

These are in `andyrewlee/awesome-agent-orchestrators` with a description that fits categories A, B or D. None was opened.

Desktop and web: Agentbox, Althar, Antumi, ateam, Caprock, Cloudroom, Codealong, CodeAny, Codeman, CodeNomad, clideck, diri, Dray, EvoFlux, Fletch, Garcon, Gerdr, Goodboy, GraphCode, herdr-app, Hub by Icons8, IM.codes, Infantry AI, InstaADE, intentic, ivy-tendril, Loopyard, lpm, Moonfold, MulmoTerminal, MultiCC, Muxflow, Novadeck, Nuphos, Olympus Coder, omg.dev, Open Walnut, OpenAgents, OpenTandem, PandaCode, pitwall, Poracode, Proliferate (the listed repository returned 404), Prometeu, PtahCode, qm, Reemoat, Sesori, Sikemux, Sillage, Solenta, SpaceApp, Threadbear, tlbx, Trek, Trina AX, Verde, vibecraft, WSP, Yardlet, zuse.

Swarms, loops and task runners: AccordAgents, Agora, Alook, Brigade, buzz (Block), Commonly, CompanyHelm, Crewly, hcom, loki-mode, Markus, OpenRig, openswarm, ORCH, Orkas, Raven, Rovai AI, scion (Google Cloud), Switch, tutti, bernstein, ralph-orchestrator, Contrabass, Frink, gh-aw (GitHub), Kombinat, Machinist, NEEDLE, no_human, Orbi, remote-swe-agents (AWS samples), Tale, Taskuary.

Note on Intent: `intent-hq/intent` (Apache-2.0) and Augment's Intent share the download domain `intentapp.dev`. The pages read do not say in one sentence that they are the same product. Treat "Augment open-sourced Intent" as likely, not confirmed.

## 3. Worth a full analysis

Paperclip and Kiro Crew would lead this list, but `2026-12-09-platform-and-goal.md` already covers them. From the rows of this file:

1. **kandev**: closest single match to board + workflows with a different agent per step and review gates, local or self-hosted, with a desktop wrapper; v0.107.0 on 2026-12-07.
2. **Paseo**: own daemon with desktop, phone, web and CLI clients; 27,632 stars; our notes still say its site does not resolve.
3. **T3 Code**: 94,415 stars; one local server, every client shows the same threads, drives the user's own subscriptions. It sets users' expectation for "anywhere operations".
4. **Maestro**: closest desktop form (fleet command centre, playbooks, worktree sub-agents, pass-through to the user's CLI); reached 1.0.
5. **Agent Teams AI**: teams, roles, leads that delegate and escalate, on three operating systems; the nearest thing to "agent organization" in a desktop app. The sibling file has it only from a directory page.
6. **Intent (intent-hq and Augment)**: coordinator, implementers, verifier and a living spec; Rust daemon; own machines or cloud. A funded vendor aiming at the same "after the IDE" position.
7. **Cezar**: multi-step workflow automation and unattended runs on the user's own server, MIT, plus a vendor cloud sandbox: the remote-host part of goal v3.0.
8. **Fusion**: board, plan-review-execute gates and hierarchical missions across several nodes: the nearest match to "hierarchical delegation" (only metadata read so far).

Next in line: Vercel Board (a board as a headless protocol that any harness can join), Zeron (daemon plus plugins), UpComputer and Kangentic (task state as the trigger).

## 4. Stale or wrong in our notes

| Note | What was found | Source |
| --- | --- | --- |
| `README.md`: Paseo "unverified, `paseo.sh` DNS error, no primary source" | Primary source exists: `getpaseo/paseo`, homepage paseo.sh, v0.20.3 on 2026-12-09, 27,632 stars. | GitHub API, READ |
| `README.md`: Crystal "discontinued (third-party source)"; Nimbalyst "no primary source, licence conflict" | The Crystal repo's own description says Crystal is now Nimbalyst (last push 2026-02-26). Nimbalyst has a public repo, licence MIT, last push 2026-12-07. | `stravu/crystal`, `nimbalyst/nimbalyst`, META |
| `README.md`: Superset / Paradev at `superset-sh/superset` | That path now resolves to `ParadevAI/Paradev` (17,329 stars, licence MIT in the API, last push 2026-12-09). Older notes may give a different licence: recheck. | GitHub API, META |
| `README.md`: Vibe Kanban "discontinued" | Still pushed (2026-12-05), 28,957 stars. Agrees with the correction in `2026-12-09-agents-on-boards.md`. | GitHub API, META |
| `goal-v2-competitors.md`: Claude Squad at `studiokeyz/claude-squad` | `smtg-ai/claude-squad` is live: 8,953 stars, AGPL-3.0, last push 2026-11-13. | GitHub API, META |
| `README.md`: Orchestrator.inc at `AgentWrapper/agent-orchestrator` | The list now links `OrchestratorInc/agent-orchestrator`. Not opened. | third-party list, UNVERIFIED |
| `README.md`: octomux listed as unread | Read now: 27 stars, last push 2026-09-18. Low priority. | GitHub API, META |
| `README.md`: Agent Console | The list holds two different products with that name (`cyl-castillo/agent-console`, ours; `buhuipao/agent-console`, a terminal tool). | third-party list |
| `README.md`: herdr as a terminal binary | The list now shows a desktop app (`herdrdev/herdr-app`) and third-party clients for it (Roamgate, Sheprd). Not opened. | third-party list, UNVERIFIED |
| `2026-11-29-agent-boards.md`: ClickUp | Search results say ClickUp bought Codegen (December 2025) and closed the standalone service in January 2026. | search summary, UNVERIFIED |
| Not in the notes: Gitpod | Gitpod became Ona and the Ona site says it is part of OpenAI (post dated 2026-06-11; a search result gives 2026-08-10 for the close). | https://ona.com READ; close date UNVERIFIED |
| Not in the notes: Amazon Q Developer, JetBrains Fleet | Search results say Kiro replaces Amazon Q Developer and that JetBrains Air reuses parts of the withdrawn Fleet. | search summaries, UNVERIFIED |

Cursor, Codex, Warp, Conductor, Copilot, Antigravity, Devin, Factory, OpenHands, Zed and Amp are covered today in `2026-12-09-platform-and-goal.md` (sections 2.5 to 2.15); nothing is repeated here.

## 5. Patterns

1. The field is crowded: the one list holds about 160 desktop and web entries. Of the 68 repositories queried here, 53 were pushed on or after 2026-12-05. The form is a commodity.
2. "Use the subscription you already pay for" is the default pitch (T3 Code, Maestro, DAEX, Paradev, Zeron). Token resale is the exception.
3. Server or daemon on the user's machine plus several clients (desktop, web, phone) is now the normal architecture (Paseo, T3 Code, Zeron, Happy, kandev, Intent). Desktop-only is the minority among the large projects.
4. Two vocabularies split the high-closeness group: boards (kandev, Kangentic, Agetor, Fusion, Vercel Board) and organizations (Agent Teams AI, agent-swarm, OtoDock, 5dive; Paperclip in the sibling file). Goal v3.0 asks for both.
5. Open source dominates. MIT and Apache-2.0 lead by traction (T3 Code, ruflo, Happy); AGPL-3.0 is common among desktop apps (Maestro, kandev, Agent Teams AI, DAEX, xum), which limits reuse of their code.
6. Free app plus paid vendor cloud machine is the visible revenue model (DAEX, Cezar). Big vendors bill credits (Augment).
7. ACP appears as the way to attach agents (T3 Code, AionUi, CodeBuddy; more in `2026-12-09-runtimes-and-protocols.md`); MCP is assumed everywhere.
8. Tracker tickets as the trigger for runs recur (Cyrus, sortie, Open SWE, MindFlock; Symphony and Kiro Crew in the sibling file).
9. Spec first, then parallel build, then a separate verifier is a shared workflow shape (Intent, Zenflow, Maestro; Kiro and Qoder per the sibling file).
10. Big vendors are moving from "IDE with an agent" to "persistent agents with triggers" (Ona under OpenAI, Vercel Board; Kiro Crew and GitLab flows in the sibling file).

## 6. Not verified / could not open

- JetBrains blog (https://blog.jetbrains.com/ai/2026/10/air-in-ides-eap/): HTTP 403, not retried or worked around. JetBrains Air is in the sibling file, so it has no row here.
- CodeBuddy, Zenflow, Verdent Deck: third-party pages only. No Vietnamese-market product surfaced; one Japanese-authored project (multi-agent-shogun) and several Chinese vendors or projects (CodeBuddy, AionUi, ClawTeam; Qoder and Trae in the sibling file) did.
- All META rows: the README was not opened, so features come from a one-line description. Form, platforms and release cadence need a real read before any decision.
- Rows with "licence not a standard one": the GitHub API returned no SPDX id (Paseo, automaker, SuperPlane, Centaur, agent-kanban, OtoDock). The licence file was not opened.
- `proliferate-ai/proliferate`: 404.
- The list's "Resting" section names Vibe Kanban as inactive, while the GitHub API shows a push on 2026-12-05. The API is the primary source.
- Product Hunt, Hacker News, Y Combinator pages and the VS Code and JetBrains marketplaces were not swept; the run spent its budget on the GitHub list and vendor pages. Replit, Microsoft (beyond what the sibling file has) and Atlassian news were not checked here.
- Suspicious pages: none asked the reader to act. The Kiro and Zeron pages show shell install commands as ordinary documentation; nothing was run, installed or downloaded.
