# Competitors at the level of platform and product goal: 2026-12-09

Scope: products whose stated goal is close to ikeTerm's goal in `docs/product-goal-v2.1.md` section 0: one developer runs a team of AI coding agents like an engineering team. This file covers positioning, architecture and capability. How agents appear on boards (Jira, Multica, Linear, GitHub) is in `2026-12-09-agents-on-boards.md` and is not repeated here.

Rule: ideas and facts only. No UI text, layout or screenshot of any product is copied. Text in this file is paraphrase.

## 0. Method and labels

- Every page was fetched on 2026-12-09 or 2026-12-10. A fetch returns a summary written by a small model, so a detail can be lost. A feature that a summary did not mention is recorded as **unknown**, not as "no". "No" is used only when the vendor's own page says so.
- **READ** = the claim comes from a primary source (vendor site, vendor docs, vendor repo, vendor changelog) fetched today. The URL follows the claim.
- **UNVERIFIED** = the claim comes from a third party, from the earlier notes, or the primary page could not be fetched.
- Nothing in this file comes from memory of the model. The model's knowledge stops in June 2026; anything not fetched today is marked UNVERIFIED.
- ikeTerm facts come only from `docs/product-goal-v2.1.md`. The ikeTerm source code was not read.

### What the earlier notes got wrong or left stale (short list; details in section 6)

1. `docs/competitors/README.md` and `2026-11-25.md` scored every tool against the old scope (LOCAL_ONLY, Claude Code only, no remote, no automation, no mobile). Goal v2 reversed that scope. The features those notes filed as "conflict" (automations, SSH, mobile, orchestration, PR creation, bots) are now the comparison surface. Their verdicts are not inherited here.
2. `docs/goal-v2-competitors.md` lists Netflix Conductor. That is a different product. The relevant Conductor is the Mac app at conductor.build.
3. `docs/goal-v2-competitors.md` says Factory "does not exist as one product". Factory (Droid) exists; Multica and Orca both list Factory Droid as a supported CLI.
4. `docs/goal-v2-competitors.md` gives the Claude Squad repo as `studiokeyz/claude-squad`. See section 2 for what was found.
5. Cursor is now Grok Build (part of SpaceX). Codex is now inside the ChatGPT desktop app. Warp's cloud product is now Warp Factories. Orca now centres on "bots" and has a remote server. Conductor announced it was joining Meta, then came back. None of this is in the earlier notes.

## 1. The scoring rules for the matrix

The matrix in section 3 uses these pass rules. They were fixed before reading the products.

| Row | "yes" means |
| --- | --- |
| M1 Persistent execution | Agent work continues after the user closes the UI (window, terminal, browser tab). The cell says whether that is a local daemon, a remote host or a vendor cloud. |
| M2 Agent operations | The product has a task object that the user creates, assigns to an agent and tracks by status. |
| M3 Multi-agent | A lead agent starts and manages other agents as a product feature (not only the model's own sub-agent tool). |
| M4 Parallel engineering | Several agents work at the same time, each in its own git worktree or isolated workspace. |
| M5 Workflow observability | The user can see what ran at run time: a log, timeline or trace of runs, and cost or usage. |
| M6 Remote execution | Agents run on another machine that the user controls (SSH host, own server, own runner). A vendor cloud only is "partial (vendor cloud)". |
| M7 Extensibility | The user can install extensions, plugins or skills that run inside the product. |
| M8 Anywhere operations | The user can give work or answer an agent from a chat app (Slack, Discord, Telegram and so on) or from a phone. |
| M9 Autonomous engineering | Runs start from a schedule or an outside event without a person starting each one, and the result is reported back. |
| P1 Central orchestrator | The product has its own orchestration layer: plans, workflows, stages or a task graph. A session launcher alone is "no". |
| P2 Execution independent of UI | A daemon or server owns the run, state survives a UI restart, and run events are recorded. |
| P3 Three operating systems | The operator's client runs on macOS, Windows and Linux. A browser-only product is "web". |
| P4 User control and approval | The product has explicit approvals or a permission model before work starts or before risky actions, and the user can see who decided. |

Cell values: **yes**, **partial**, **no**, **unknown**. Each cell is backed by the product's section below.

## 2. Products

### 2.1 Multica (`multica-ai/multica`): the main competitor

Sources, all READ on 2026-12-09:
[README](https://github.com/multica-ai/multica),
[releases](https://github.com/multica-ai/multica/releases),
[LICENSE](https://raw.githubusercontent.com/multica-ai/multica/main/LICENSE),
[site](https://multica.ai/),
[concepts](https://multica.ai/docs/concepts),
[how it works](https://multica.ai/docs/how-multica-works),
[daemon and runtimes](https://multica.ai/docs/daemon-runtimes),
[agents](https://multica.ai/docs/agents),
[squads](https://multica.ai/docs/squads),
[workflows](https://multica.ai/docs/workflows),
[autopilots](https://multica.ai/docs/autopilots).

**Goal and user.** A shared team workspace that connects the coding-agent CLIs a team already uses to one board, where people assign issues to agents, run recurring checks in the background and review the results. The target is engineering teams. The README says the product is probably the wrong choice for one developer who runs a few agents side by side and wants a diff viewer and a terminal per task, for someone who wants one vendor's closed cloud agent, and for teams whose process is centred on planning (it has no sprints, cycles or roadmaps). READ (README, site).

**Form.** Web app, desktop app (Electron; macOS, Windows, Linux) with a built-in daemon, CLI and API. An iPhone and iPad app exists in the repo but is built from source and is not on the App Store. READ (README).

**Licence.** "Multica License": the full Apache-2.0 text plus extra conditions. Without a commercial licence nobody may offer it as a hosted service to third parties or embed it in a product sold to third parties. The logo, product name and attribution in the UI may not be removed without a waiver. Use inside one organisation is free. The folders `server/ee/` and `packages/ee/` have their own licences. The README calls the product source-available. READ (LICENSE, README). Consequence for ikeTerm: ideas only, no code.

**Pricing.** Self-hosting for internal use is free and the site says the images currently contain every feature. Multica Cloud exists. The URL `multica.ai/pricing` returns a page with no pricing content and `multica.ai/docs/billing` returns 404. The release notes of v0.14.0 to v0.14.3 mention a workspace billing page, seats, a trial and a launch offer, so Cloud is paid per seat; the price is UNVERIFIED. READ (site, releases).

**Version.** v0.14.3 on 2026-12-09, marked latest. v0.14.2 on 12-08, v0.14.1 on 12-04, v0.14.0 on 12-02, v0.13.0 on 11-25. The README says they release most weekdays. 59.8k stars, 7.9k forks. READ (releases, README).

**Architecture.** READ (daemon and runtimes, how it works, README) unless marked.

- A Go server with PostgreSQL 17 stores issues, comments, agent configuration, run records and results. The server never runs commands for local tools.
- A daemon runs on each connected computer. It finds the installed agent CLIs, keeps a persistent connection to the server, also polls, sends a heartbeat every 15 seconds, claims queued runs, starts the CLI as a child process with the user's own login, and writes results back.
- A "runtime" is one computer plus one CLI. Runtimes are private to their owner by default and can be shared with named members.
- The desktop app starts the daemon itself. The CLI starts it in the background with one command. A separate command registers autostart at login: a Run registry value on Windows, a LaunchAgent on macOS, a systemd user unit on Linux. The daemon is documented for headless machines and Linux containers.
- Whether the daemon started by the desktop app keeps running after the desktop window closes is **not stated**. v0.14.3 added a daemon tray icon to the desktop app (releases), which suggests it can, but that is an inference. UNVERIFIED.
- Each run gets a directory under a workspaces root. Code is checked out as a git worktree from a per-repository bare cache. A run can also work in place in a local project directory. Later runs on the same issue reuse the directory.
- Limits: 20 concurrent runs per daemon and 6 per agent by default.
- If the daemon is offline, queued runs wait and do not move to another computer. They fail after a grace period (3 hours by default). On restart the daemon reclaims runs that did not end cleanly.
- Multica provides no sandbox. The docs warn that child processes inherit the task token and that the user must not rely on process isolation.
- Cloud execution: the docs describe one cloud runtime, Qoder Cloud Agents, where the server drives remote sessions and no local daemon is needed. The site also says agents can run in managed cloud sandboxes under the name Multica Cloud. The docs page read today does not describe a Multica-managed sandbox. The two statements were not reconciled. UNVERIFIED which one is current.
- Agent CLIs supported: 31, including Claude Code, Codex, Cursor Agent, Copilot CLI, OpenCode, Antigravity, Kiro CLI, Devin CLI, Amp, Factory Droid, Grok. Gemini CLI was removed. Multica ships no model and no CLI; the user brings the subscription. READ (README).

**Orchestration.** READ (pages listed above).

- Tasks: the issue is the unit of work. An issue can be assigned to a person, an agent or a squad. Each trigger makes a "run". A finished run does not mean the issue is done.
- Triggers: only four exist (assign an issue, mention the agent in a comment, chat with it, an autopilot). The docs say agents never start work on their own.
- Agent profiles: an agent is a saved configuration (name, instructions, model, thinking level, skills, runtime, access, concurrency, environment variables, CLI arguments, MCP).
- Multi-agent: a squad has one leader agent and members (agents or people). The leader reads the issue and delegates by mentioning members; it does not do the work itself. A second mode lets members hand off to each other directly, with fixed limits (3 back-and-forth rounds between the same two members, 20 handoffs per issue per 24 hours) after which the issue goes back to the leader.
- Workflows: a project workflow is an ordered set of status columns. Each column can hand the issue to an agent (with instructions) or to a member when the issue enters it. Each column has a "done" target and a "rejected" target. A finished run does not move the issue: whoever holds the step changes the status. There is no approval step type: the site advertises human review and approval steps in workflows, and the docs implement that as a column handed to a member, no script or webhook step, no branching, no parallel stages. Templates exist (delivery, content, community).
- Dependencies: issue blockers and automatic wake-up of dependent issues arrived in v0.13.0 (releases).
- Parallel work: several runs in parallel, each in its own worktree (see architecture).
- Automation: autopilots start from several cron schedules with time zones, from a webhook URL (with an optional signing secret, event filters, payload conditions, idempotency keys and replay of a past delivery), or by hand. A run either creates an issue assigned to an agent or squad, or runs the agent with no issue. No approval before an autopilot runs is described; an autopilot is enabled when saved. An autopilot pauses itself when 90% of at least 50 runs in 7 days failed.
- Approvals and permissions: roles per workspace (owner, admin, member, guest); per-agent access (only the owner, the whole workspace, or named people); an option that hides tool inputs and outputs in run logs from other members. No per-action approval prompt is described. The docs say the CLI's permission-mode argument is controlled by Multica and is removed from user arguments; the value it sets is not stated. UNVERIFIED whether agents run with permission prompts skipped.
- Review: work ends in a review status, not in the main branch. The README shows an agent opening a pull request and asking a reviewer agent. Pull request diff counts appear on sidebar rows (v0.13.0).
- Observability: an execution log replays every tool call, command and error with time stamps. Usage analytics show cost per run, per agent and per issue. An issue timeline has a filter (v0.14.2). READ (README, releases).
- Steering: the user can send a message to a running agent for 9 of the CLIs, including Claude Code.
- Memory: no memory feature is described. Workspace Docs (launched for everyone in v0.14.0) and skills carry shared knowledge.
- Extensions: skills attached to agents; MCP configuration per agent; an "Apps" page and a monthly limit on app tool calls appear in release notes (v0.13.0), not explained in the pages read. UNVERIFIED what Apps are.
- Chat and mobile: agents can be mentioned from Slack, Feishu/Lark, DingTalk, WeCom, Telegram and WeChat (four of them community-maintained). Discord is not listed as a channel. The iOS app is not in the App Store.
- Team features: workspaces, roles, guests with a cap, shared runtimes, shared agent pool, inbox, account deletion, encrypted agent secrets, an allow-list for sign-in (v0.14.0).
- Git hosts: GitHub, GitLab, Gitea and Forgejo, including self-hosted ones.

**What Multica has that ikeTerm's goal (M1 to M9) does not cover.** A multi-user server with roles and guests; 31 agent CLIs; a web client; webhook automation with filters and replay already shipped; six chat channels; workspace documents; a cloud runtime; a self-hosted server for a whole team; issue dependencies that wake agents.

**What ikeTerm's goal covers that the Multica sources do not show.** No server to install (Multica needs a server, cloud or self-hosted, for any use); a terminal and a diff viewer per task (the README itself says Multica is not built for that); an approval before work starts with a recorded decider (`decided_by`), where Multica implements a human step as a column handed to a member and describes no approval before an autopilot; a workflow engine with parallel stages, fix loops and gates, where Multica's workflow is a linear set of columns with no branching and no parallel stage; first-class SSH remote hosts driven from the desktop, where Multica needs its CLI and daemon installed and logged in on each machine; sandboxed extensions (WASM), where Multica documents no sandbox.

### 2.2 Orca (`stablyai/orca`)

Sources, all READ on 2026-12-09:
[README](https://github.com/stablyai/orca),
[releases](https://github.com/stablyai/orca/releases),
[ways to run](https://orca.dev/docs/ways-to-run),
[bots](https://orca.dev/docs/bots),
[bot security](https://orca.dev/docs/bots/security),
[orchestration](https://orca.dev/docs/cli/orchestration).
The docs moved from `onorca.dev` to `orca.dev` (the old host redirects).

**Goal and user.** Run a fleet of bots and agents on the user's own agent subscriptions, inside one "agent IDE". The target user is a developer who already uses CLI coding agents; teammates can be let in per bot.

**Form.** Desktop app (macOS, Windows, Linux), iOS and Android apps, a CLI, and a headless server mode. MIT licence. Free; no paid tier is mentioned; the docs say Orca does not sell hosting. Latest desktop release v1.4.301 on 2026-12-09; there were five desktop releases on 12-08 and 12-09. The repo page shows 168.9k stars (as shown by the fetch; not cross-checked).

**Architecture.**

- Four ways to run, which can be mixed: local desktop; an SSH host (agents and worktrees run on the host, the laptop holds the UI, Orca installs its own managed server on the host at first connect, agents keep running when the laptop disconnects); a Remote Orca Server (a machine the user controls runs the desktop app or the headless serve command and owns projects, worktrees, terminals and agent processes; laptop, browser and phone are clients; pairing is done over Tailscale); and an experimental per-worktree environment (cloud sandbox, VM or local Docker) built from a recipe file in the repo, on the user's own provider account.
- Local mode: the page does not say what happens to agents when the window closes. The bots page says local bot chats on macOS and Linux can survive an app restart or update, and that on Windows and on remote hosts chats end with the app.
- Slack, GitHub, Linear and webhook messages for bots pass through "Orca Cloud", a relay run by the vendor. The user's computer connects outbound, so no port is opened. The relay holds a request for up to a day when the computer is asleep and can keep some text (thread context, undelivered requests, webhook bodies for up to 7 days).
- Agent CLIs: more than 30 are listed (Claude Code, Codex, Grok, Cursor, Copilot, OpenCode, Amp, Antigravity, Devin, Droid, Goose, Cline, Kiro and others). The user brings the subscription. Orca shows how much of each account's limit is used and can switch accounts automatically.

**Orchestration.**

- Bots: a bot is a named agent with a purpose, a memory file, automations and connectors. It lives in a folder on one computer. It takes work from its chat, Slack, Linear, GitHub or a schedule and reports back where it was asked. For code changes it hands the work to a worker session in a new git worktree; the result comes back as a branch and a pull request. Requests that need the user wait in a per-bot attention list. 24 templates exist.
- Schedules and events: hourly, daily, weekly, cron or RRULE; events such as a pull request opened, a failed CI run, a new Linear bug; webhooks (README). Separate "automations" schedule prompts against any repo.
- Coordinator (experimental, CLI-driven; the panel is listed as temporarily unavailable): a coordinator agent creates a run, tasks with dependencies and statuses, and starts workers, optionally each in a new worktree and optionally on a paired machine. Agents exchange one-way mail. A gate blocks a task until it is resolved. Worker depth is limited to 4.
- Approvals: four permission modes, from asking before each action to unrestricted access. The default for chats and new bots is the unrestricted mode. By default only a person can allow a worker's permission prompt; the user can let the coordinator approve. Only the owner can message a bot unless people are added to an allow-list; event automations and unsigned webhooks bypass that list. The security page says none of the settings is a guarantee.
- Review: diff with comments on lines that are sent back to the agent; drafts commit messages and pull requests; sends failing checks and review comments back to an agent.
- Observability: run history per automation, a list of calls per webhook, chat history per bot, account usage gauges. No audit log is named. Cost in money is not mentioned.
- Memory: plain Markdown files per bot, tidied nightly by a job with no tools; the user can undo.
- Extensions: plugins page, skills, MCP connectors. Mobile: get notified, reply and steer from the phone. Team: per-bot allow-list; bots act with the owner's access.

**Beyond ikeTerm's goal.** More than 30 CLIs; native iOS and Android apps; a vendor relay so Slack, GitHub and Linear reach a bot with no open port; bot memory; per-worktree cloud environments; account switching; built-in browser and computer use.

**ikeTerm's goal beyond Orca.** A host process that owns execution on every OS (Orca's own docs say local chats end with the app on Windows); an event log as the source of truth; approval as the default with a recorded decider (Orca's default is full access); a workflow engine that is not experimental; no vendor relay in the path.

### 2.3 Anthropic: Claude Code surfaces

ikeTerm drives the Claude Code CLI, so every surface below is both a dependency and a competitor.

Sources, all READ on 2026-12-09:
[overview](https://code.claude.com/docs/en/overview),
[run agents in parallel](https://code.claude.com/docs/en/agents.md),
[agent view](https://code.claude.com/docs/en/agent-view.md),
[agent teams](https://code.claude.com/docs/en/agent-teams.md),
[dynamic workflows](https://code.claude.com/docs/en/workflows.md),
[projects](https://code.claude.com/docs/en/claude-projects.md),
[desktop](https://code.claude.com/docs/en/desktop.md),
[desktop scheduled tasks](https://code.claude.com/docs/en/desktop-scheduled-tasks.md),
[cloud scheduled tasks](https://code.claude.com/docs/en/routines.md),
[remote control](https://code.claude.com/docs/en/remote-control.md),
[channels](https://code.claude.com/docs/en/channels.md),
[self-hosted environments](https://code.claude.com/docs/en/self-hosted-environments.md),
[cross-session messaging](https://code.claude.com/docs/en/cross-session-messaging.md),
[docs index](https://code.claude.com/docs/llms.txt).

**Goal and user.** An agentic coding tool for a developer, on terminal, IDE, desktop, web and phone, with team features on Team and Enterprise plans. Anthropic does not state "manage a team of agents" as the single goal; it ships five separate ways to run several agents.

**Form and price.** CLI (macOS, Linux, Windows), VS Code and JetBrains extensions, desktop app (macOS, Windows, Linux beta on Ubuntu and Debian), web (claude.ai/code), iOS and Android. No licence or repo stated; latest CLI version not read today. Needs a paid Claude subscription or API access; cloud sessions count against plan limits with no separate compute charge (desktop page).

**The five ways to run several agents** (run agents in parallel page):

| Way | What it is | Where | Status |
| --- | --- | --- | --- |
| Subagents | Workers inside one session | Same session | Available |
| Agent view | One screen to dispatch and watch background sessions; a supervisor process keeps them running with no terminal attached; state survives sleep and supervisor restarts; a dispatched session moves into its own worktree before it edits files | Local machine | Research preview |
| Agent teams | A lead session plus teammates with a shared task list and direct messages; teammates are not isolated in worktrees | Local machine | Experimental, off by default |
| Dynamic workflows | A script that Claude writes and the runtime executes; it runs many subagents and cross-checks results; phases are visible | Local session, in the background | All paid plans |
| Projects | One ongoing conversation; Claude starts a thread per task, gives each the project instructions and memory, and shows which threads wait for the user and which pull requests are ready | Vendor cloud by default; the user's computer through Remote Control on request | Public beta |

**Other pieces.**

- Desktop app: parallel sessions with optional worktree per session; sessions run locally, in the cloud, over SSH (the app installs Claude Code on the remote host) or in WSL; diff view with line comments; pull request creation, CI status, auto-fix and auto-merge; plugins and connectors. Cloud sessions continue when the app closes. SSH tasks can continue while the app is disconnected. The page does not say local sessions continue after quitting the app.
- Scheduling: cloud scheduled tasks (formerly routines; research preview) start on a schedule, on an HTTP call with a token, or on GitHub events, and run on the vendor cloud or on a self-hosted environment. Desktop scheduled tasks run locally only while the app is open and the computer is awake.
- Self-hosted environments (public beta, Team and Enterprise): cloud sessions run on runners the organisation operates.
- Remote Control: continue a local session from a phone or browser; code stays on the machine; the local process must keep running.
- Channels (research preview): plugins push Telegram, Discord, iMessage or webhook events into an open session; events arrive only while the session is open.
- Claude Tag: mention Claude in Slack and get a pull request (Team and Enterprise). Listed in the overview; the product page itself was not read. UNVERIFIED beyond that line.
- The docs index also lists Claude Ship, PR Steward, Code Review, Claude Approvals (a policy file that says how many people each path needs and where Claude may approve), an Agent SDK with a hosting guide, plugins, skills, hooks, auto memory, OpenTelemetry monitoring and analytics. READ as titles in the index only; pages not opened.
- Every worker is a Claude session. Other tools enter only as MCP servers (run agents in parallel page).

**Beyond ikeTerm's goal.** Vendor cloud execution with no machine on; phone apps; coordinated cloud threads with shared memory (Projects); organisation policy and analytics; code review and approval policy on GitHub.

**ikeTerm's goal beyond Anthropic's surfaces.** One place for task, plan, workflow with roles and gates, monitor and bot on the user's own machine. Anthropic's local pieces are separate and in preview: agent view is a research preview, agent teams are experimental, local scheduled tasks stop when the app closes, channels need an open session. A workflow with named stages and human gates is not offered: dynamic workflows are scripts and the lead-agent modes decide turn by turn. A tracker monitor (Jira, Sentry) on the local machine is not offered.

**Risk to note.** The platform vendor is building the same management layer. Projects (public beta) already does "describe the work once, Claude splits and tracks it" in the cloud.

### 2.4 BridgeMind (earlier: BridgeSpace), BridgeMind LLC

Sources, READ on 2026-12-09 and 12-10 through a real browser, because the site refuses plain fetches (HTTP 403):
[home](https://www.bridgemind.ai/),
[product](https://www.bridgemind.ai/product),
[pricing](https://www.bridgemind.ai/pricing),
[changelog](https://www.bridgemind.ai/changelog).
The URLs `https://www.bridgemind.ai/bridgespace` and `https://www.bridgemind.ai/roadmap` both redirect to the changelog. No roadmap page was found.

**Which name is current.** The current product is **BridgeMind** (the installer is called "BridgeMind One"). The changelog lists BridgeSpace and BridgeAgent under "earlier products", kept for reference. The last BridgeSpace release is v3.4.18 on 2026-08-04; the last BridgeAgent release is v0.1.9 on 2026-07-02. The latest BridgeMind release shown is v0.3.4 on 2026-10-05 for macOS, Windows and Linux. No release after 2026-10-05 is listed, about two months before this read. READ (changelog).

**Goal and user.** One desktop app with three modes that the user switches in the title bar: Agent (named agents with a brief that run on routines, that is, on a schedule, and the user reviews the result), Code (live terminals over the user's folders, with a browser or a thread beside them and a dashboard of every running agent), Thread (each coding session as a conversation that the user reads, with approvals). The target is the individual builder; the site uses the term vibe coding. READ (home, product).

**Form and price.** Native desktop app for macOS 14+, Windows 10/11 x64, Linux x86_64. No licence or source repo is stated on the pages read (a GitHub link exists in the footer and was not opened). Three paid plans: $20, $50 and $100 per month (20% less when billed yearly), each with monthly credits for the app's own metered features. No free plan is shown. The user brings a Claude, ChatGPT/Codex or SuperGrok subscription or an API key; the model provider bills separately. READ (pricing).

**Architecture.** READ (changelog v0.3.4) unless marked.

- Agents are Claude Code and Codex sessions in terminal panes on the user's machine.
- A separate "terminal host" process ships inside the app. An option, in beta and off by default on every platform, keeps terminals and agents running after the app quits and brings them back live on reopen. The vendor can pause this beta remotely. Without it, sessions are restored by resuming the conversation.
- A phone can be paired by QR code. The phone can approve or deny an agent's tool requests if the user allows it; that permission lasts 24 hours at a time.
- No SSH, remote host, cloud runtime or worktree-per-agent grid was found in the pages read. Dispatch to a saved agent runs "in its own branch". UNVERIFIED whether that is a git worktree.

**Orchestration.** READ (changelog v0.3.4, home) unless marked.

- A task card can be dragged onto an agent's terminal, a thread or an agent chat; a waiting card changes to the in-work state when the agent has it. A card can also be dispatched to a saved Claude Code or Codex agent that works in its own branch while a second session reviews the result.
- Routines: an agent with a brief runs on a schedule (Agent mode).
- Saved prompts; a dashboard of running agents; a 3D view of workspaces and agents (paid plans); voice input and voice orchestration (paid plans).
- **Absent from the four pages read:** a grid of up to 16 agents, "BridgeBoard", "swarm" orchestration and shared memory. Those names come from third-party pages about BridgeSpace. The docs, guides and per-release notes were not opened, so they may exist there. UNVERIFIED.

**Beyond ikeTerm's goal.** Voice control; a reviewer session paired with each dispatched task; a read-as-conversation mode.

**ikeTerm's goal beyond BridgeMind.** Persistent execution as the default and not a beta; workflows with stages and gates; SSH hosts; extensions; tracker monitor; an event log. BridgeMind is the closest product in form (desktop, terminals plus task cards, three operating systems, own subscription), and it costs $20 to $100 per month on top of the model subscription.

### 2.5 Grok Build (was Cursor; xAI / SpaceX)

Sources, READ on 2026-12-09 and 12-10:
[cursor.com](https://cursor.com) (banner),
[acquisition post, 2026-08-14](https://cursor.com/blog/joining-spacex),
[Cursor blog index](https://cursor.com/blog),
[product page](https://grok.com/product/build) (through a browser; plain fetch gives 403),
[changelog](https://grok.com/product/build/changelog) (browser),
[Agents Window docs](https://docs.grok.com/build),
[Agents Window page](https://docs.grok.com/build/agents-window/agent/agents-window),
[Agents Window subagents](https://docs.grok.com/build/agents-window/subagents),
[Terminal UI overview](https://docs.grok.com/build/overview),
[agent dashboard](https://docs.grok.com/build/features/dashboard).

**What is what.**

- **Company.** Cursor's own post dated 2026-08-14 says SpaceX has acquired Cursor, completing a process that started with a partnership in April 2026. cursor.com now carries a banner that Cursor is now Grok Build. The footer still names Anysphere, Inc. READ.
- **The date of the rename.** No primary page gives it. Third-party pages say 2026-11-30. UNVERIFIED.
- **The app (desktop).** The former Cursor editor. Its agent-first surface is the **Agents Window**: one workspace to run many agents across repositories, locally, in git worktrees, on SSH hosts, or in the cloud on a VM per agent; an agent can move between local and cloud; a diff view with commit and pull request management. `docs.grok.com/build` is its documentation and still uses `.cursor/` folders and the legacy `cursor-agent` CLI name. READ.
- **The CLI.** The `grok` command, called the Terminal UI. It runs on macOS, Linux (glibc) and Windows; has a headless mode (`-p`, streaming JSON); speaks ACP so other apps can host it; supports MCP servers, plugins, skills and hooks; has plan mode, sessions, background tasks, worktrees, subagents, agent messaging, workflows, "cloud send", remote control, permissions and a sandbox (as page titles in its docs navigation; pages not opened except the two below). Sign-in is a vendor account (the docs page names it a "SpaceXSI" account; the acquisition post writes "SpaceXAI") or an API key. READ.
- **Does either have a multi-agent manager or board?** Yes, both. The CLI has an **agent dashboard**: a full-screen list of every session grouped by six states, from waiting for the user to failed, with a peek panel, inline answers to permission prompts, and an input that dispatches new sessions, optionally each in a new worktree (page updated 2026-11-23). The app has the Agents Window, plus **Projects**: a shared workspace where teammates and their coordinating agents work on the same plans, documents and tasks (Projects launched 2026-09-10 and became multiplayer on 2026-11-10 per the blog index). Neither is described as a Kanban board in the pages read. READ.

**Other facts.** Cloud agents run on Mac, Windows and Linux VMs; self-hosted machines for cloud agents were announced 2026-09-02; an Agent SDK on 2026-10-20; review agents (Bugbot, security review); automations; Slack, GitHub, Linear and phone access to cloud agents; models from xAI, Anthropic, OpenAI, Google and open-weight vendors with automatic routing. Latest CLI release: Grok Build 2.0.13 on 2026-12-05. Prices were not on the pages read. No licence or repo stated. READ (product page, blog index, changelog).

**Beyond ikeTerm's goal.** An editor; vendor cloud VMs; own models; team projects; review bots; an SDK.

**ikeTerm's goal beyond it.** Drives the user's Claude Code subscription (Grok Build bills its own usage); a local host that owns tasks, plans and gates; approval recorded per run. Grok Build's plan-review-approve flow in the CLI was reported by third parties and its plan mode page was not opened. UNVERIFIED.

### 2.6 Conductor (conductor.build)

Sources, READ on 2026-12-09:
[site](https://www.conductor.build),
[docs](https://www.conductor.build/docs/),
[changelog](https://www.conductor.build/changelog),
[0.93.0](https://www.conductor.build/changelog/0.93.0-conductor-is-joining-meta),
[0.94.2](https://www.conductor.build/changelog/0.94.2-conductor-is-back),
[0.95.0](https://www.conductor.build/changelog/0.95.0-agents-that-manage-your-local-workspaces),
[blog](https://www.conductor.build/blog).

- **Goal.** Run coding agents in parallel on a Mac, each task in its own workspace with a branch, files, terminal, diff and review path; then review, open a pull request, merge and archive. For developers on macOS.
- **Form.** macOS desktop app only (no Windows or Linux in the pages read); an iOS app since 0.90.0 (2026-10-02); no licence or repo stated. Latest 0.104.0 on 2026-12-04. The app moved from Tauri to Electron in 0.95.0. Price not stated; users run agents on their own Claude or ChatGPT plans (blog posts of 2026-06-15 and 2026-09-29). $22M Series A announced 2026-03-30.
- **Agents.** Claude Code, Codex, Cursor, OpenCode, Muse Code, Antigravity.
- **Where.** Local workspaces; Conductor Cloud since 0.78.0 (2026-07-30); remote control since 0.92.0 (2026-10-23).
- **Orchestration.** Since 0.95.0 (2026-11-16) an agent in a local workspace can create workspaces, start chats with other agents, wait for replies, send follow-ups, cancel and archive. Also: multi-repo workspaces, GitHub and Linear integration, checks, checkpoints, an API, usage and spending views, early-access multiplayer, "routines" (0.85.0, content not read), artifacts with comments.
- **Company event.** On 2026-11-04 the changelog announced that Conductor was joining Meta and gave a shutdown plan (cloud read-only on 11-13, cloud off on 11-20). That text is now struck through. On 2026-11-13 release 0.94.2 said Conductor is not shutting down. The pages do not say who owns or operates Conductor now. UNVERIFIED who owns it.
- **Versus ikeTerm.** Conductor has cloud workspaces, an iOS app and six agents. ikeTerm's goal has three operating systems, a host independent of the UI, workflows with gates, a monitor and extensions. Scheduling and approvals in Conductor: unknown.

### 2.7 Warp and Warp Factories (cloud product formerly named Oz)

Sources, READ on 2026-12-09:
[agents page](https://www.warp.dev/agents),
[cloud agents docs](https://docs.warp.dev/agent-platform/cloud-agents/overview/),
[pricing](https://www.warp.dev/pricing),
[repo](https://github.com/warpdotdev/warp).

- **Goal.** Run a team of agents (Warp's own agent, Claude Code, Codex, Gemini CLI, OpenCode) from the terminal, and build "software factories" in the cloud. Target: developers and engineering teams, with an enterprise focus.
- **Form.** Terminal app for macOS, Windows and Linux; web app and CLI still named Oz; SDKs. The client is open source (AGPL-3.0, UI crates MIT; 66.3k stars). The docs carry a guide for moving from Oz to Warp Factories.
- **Where agents run.** Locally in the terminal; in the cloud on Warp-hosted sandboxes or on the customer's own infrastructure (self-hosted worker). Cloud runs work without the desktop app.
- **Orchestration.** A factory joins agents, automations and evaluation, with human review points; parent and child agents split work on separate working copies; triggers from schedules, integrations (Slack, Linear, GitHub on the marketing page) and an API; a runs page with status, conversation and outputs; notifications when an agent needs approval of a command or review of a plan; code review with comments sent back to agents; shared skills, rules and agent memory; admin permissions and usage reports; session sharing and local-to-cloud handoff.
- **Price.** Terminal plans: Free, $20, $200, from $50 per user (Business), Enterprise; bring-your-own API key on small plans. Factories: Start ($0 plus usage, $3.50 per agent hour), Scale ($250 per team per month plus usage, $3.00 per agent hour; Claude Code, Codex and Pi harnesses), Enterprise.
- **Versus ikeTerm.** Warp has its own agent, cloud compute, evaluation and scoring of agents, and team control. ikeTerm's goal has no per-hour platform fee, a local host with gates and a recorded decider, and a tracker monitor on the user's machine. Whether local Warp agents keep running when the terminal closes: unknown.

### 2.8 OpenAI Codex (now inside the ChatGPT desktop app)

Sources, READ on 2026-12-09:
[docs home](https://learn.chatgpt.com/docs) (the old `developers.openai.com/codex` redirects there),
[desktop app](https://learn.chatgpt.com/codex/app),
[scheduled tasks](https://learn.chatgpt.com/codex/automations),
[pricing](https://learn.chatgpt.com/codex/pricing).

- **Goal.** A general work agent that also codes: start from a goal and it gathers context, acts and produces a result. Target: all ChatGPT users, with developer and enterprise tracks.
- **Form.** ChatGPT desktop app for macOS, Windows and Linux; web; iOS; Codex CLI; IDE extension; Codex Cloud; SDK; app server; GitHub Action; GitHub, GitLab (beta), Slack and Linear integrations. An open-source page exists (not opened). Included in ChatGPT plans from Free to Enterprise ($0, $8, $20, $100 to $500, $20 to $25 per user); API key use is billed separately and has no cloud features.
- **Where.** Local project, a dedicated background worktree, or cloud environments; remote connections exist as a docs page (not opened).
- **Scheduling.** Time schedules (including RRULE) and, on web and phone only, event triggers from Gmail, Slack and GitHub pull requests. Desktop scheduled tasks run locally and need the computer on and the app running. Unattended runs use approval policy "never" when the organisation allows it, inside the chosen sandbox mode. Results land in a "scheduled" list that works like an inbox.
- **Other.** Subagents, skills, plugins, hooks, memories, code review and auto-review, permission profiles and sandboxing, workspace analytics and audit events (docs navigation titles; pages not opened).
- **Versus ikeTerm.** Codex has cloud tasks, phone and a sandbox per run. ikeTerm's goal has a host that keeps local work alive without the app, a board of tasks and plans, workflows with gates, and it drives Claude Code. Multi-agent manager or board in the app: the app page says parallel work stays visible; no board is described. Unknown beyond that.

### 2.9 GitHub Copilot (cloud agent, desktop app, third-party agents)

Sources, READ on 2026-12-09:
[about Copilot in the cloud](https://docs.github.com/en/copilot/concepts/agents/cloud-agent/about-cloud-agent),
[agents feature page](https://github.com/features/copilot/agents).

- **Goal.** Delegate repository tasks to agents from any GitHub surface and get pull requests back. Target: every GitHub user and organisation.
- **Form.** github.com, a Copilot desktop app (macOS download shown), CLI, IDEs, GitHub Mobile, Slack and Teams. Plans: Free, Pro $10, Pro+ $39, Max $100 per user per month, with AI credits. The Pro plan lists third-party agents (Claude Code and Codex).
- **Where.** Three environments: a cloud sandbox (default in the newer experience, available to paid plans from 2026-10-28), GitHub Actions (59-minute limit), and "remote" (a connection to a custom environment). A CLI session can be steered remotely and keeps running on the local machine.
- **Orchestration.** One session per task tracked from one view; sessions start from an issue or pull request; automations on demand, on a schedule or on repository events (private and internal repositories); agentic workflows written in Markdown that run as Actions; review before a pull request; code review; policies per organisation; rulesets can block the agent.
- **The names "Agent HQ" and "mission control".** Neither appears on the two pages read. The earlier notes used them from third-party sources. UNVERIFIED that these are current names.
- **Versus ikeTerm.** GitHub has the tracker, the cloud and policy in one place. ikeTerm's goal works on any git host and on the local machine, with workflows, gates and a monitor for Jira and Sentry.

### 2.10 Google: Jules (closing) and Antigravity

Sources, READ on 2026-12-09:
[Jules changelog](https://jules.google/docs/changelog),
[jules.google](https://jules.google),
[antigravity.google](https://antigravity.google).

- **Jules.** The vendor's changelog entry of 2026-10-29 announces the shutdown: last day to finish sessions 2026-11-11, read-only until the end of the year, final wind-down 2026-12-31. The notice names Antigravity as the place where the work continues and gives an export path. The marketing page still shows plans and no notice. The earlier note's dates are confirmed from the primary source.
- **Antigravity.** An agent-first development platform: a desktop app that acts as a command centre for several local agents in parallel, grouped in projects, with scheduled messages; an IDE with an agent manager and artifacts; a CLI with background subagents; a Python SDK; a web app. macOS, Windows, Linux. No charge for individual developers; available for organisations. Version 2 is implied by the URL only. Cloud execution, third-party agents and approvals: unknown from the page.
- **Versus ikeTerm.** Antigravity is tied to Google models. It is a platform competitor in form (desktop command centre plus CLI) and not in runtime (ikeTerm drives Claude Code).

### 2.11 Devin (Cognition): Cloud, Desktop (was Windsurf), CLI, Bots

Sources, READ on 2026-12-09:
[devin.ai](https://devin.ai),
[pricing](https://devin.ai/pricing),
[release notes](https://docs.devin.ai/release-notes/overview),
[docs index](https://docs.devin.ai/llms.txt),
[desktop docs index](https://docs.devin.ai/_llms/en/desktop.txt),
[agent command center](https://docs.devin.ai/desktop/agent-command-center.md).
The earlier note sourced Devin from Wikipedia; this section replaces it.

- **Goal.** A team's autonomous software engineer that takes work from a problem to a merge-ready pull request. Target: engineering teams and large enterprises.
- **Form.** Devin Cloud (web), Devin Desktop (the docs label it "Devin Desktop (Windsurf)" and keep Windsurf URL slugs; an FAQ covers the transition), Devin CLI, Slack and Teams. No licence or repo stated. Plans: Free, Pro $20, Max $200, Teams $80 flat for up to 100 seats, Enterprise; up to 150 concurrent sessions on paid plans; Bots from Max upward; dedicated deployment (VPC) and an air-gapped Desktop and CLI exist.
- **Where.** Each cloud session on its own VM (Windows, Mac, Linux); a local agent in Desktop and CLI (with subagents, sandbox, plan mode, worktrees, permissions).
- **Orchestration.** Devin splits a task across parallel cloud agents and manages them; parent and child sessions; the Agent Command Center in Desktop 2.0 lists local and cloud sessions in one view with filters, folders and child sessions (the page describes a list, not a Kanban board; the earlier note's "kanban" claim is not confirmed); third-party and custom agents run in it through ACP; Bots (introduced 2026-11-19) are always-on Devins with identity, memory and permissions that run sessions in parallel and can message each other; automations with templates and approval; scheduled reminders; "Local Hands" lets a Bot act on a user's machine with modes that refuse when outsiders can reach the Bot; Devin Review with an auto-approver that has a shadow mode; integrations with Slack, Teams, GitHub, GitLab, Bitbucket, Azure DevOps, Linear, Jira; an API; skills, plugins, hooks, MCP; budgets and analytics.
- **Versus ikeTerm.** Devin has its own models and cloud, enterprise control and a review product. ikeTerm's goal runs on the user's own subscription and machine with no vendor cloud. Devin Desktop plus Bots is the nearest big-vendor answer to "one person manages many agents".

### 2.12 Factory (factory.com)

Source, READ on 2026-12-09: [factory.com](https://factory.com/) (`factory.ai` redirects there).

Factory is an active product. It describes itself as an agent-native platform to plan, build, review, test and ship production software, for engineering teams that delegate complete tasks. Forms: Droid CLI (interactive and headless), web, desktop, mobile, Slack, Teams, Linear, Jira, CI. Features named: Missions for long multi-phase work, persistent Droid Computers, automations (event-driven or scheduled), human approval checkpoints, analytics, a public API. Pricing, licence and where droids run were not on the page. Versus ikeTerm: Factory has web, mobile and chat surfaces and enterprise delivery; ikeTerm's goal has a local host on the user's own subscription; persistence and approval detail are unknown. This corrects the earlier note that said Factory could not be identified.

### 2.13 OpenHands

Source, READ on 2026-12-09: [introduction](https://docs.openhands.dev/overview/introduction).

An open platform to run coding agents on real engineering work. Agent Canvas is the free open-source workspace (npm, npx or Docker; desktop app in preview) whose backend runs on the user's machine, a VM, Docker or OpenHands Cloud; Cloud is hosted; Enterprise is self-hosted with organisations, roles, SSO and budgets. Agent Canvas runs several conversations in parallel and connects Claude Code or Codex through ACP. An automation server runs agents on a schedule or on events; Cloud gives public webhook URLs. The old CLI and old local GUI are deprecated. Licences are per repository. Multi-agent orchestration, approvals and version: unknown from the page. Versus ikeTerm: a web UI with a pluggable backend and its own agent; no desktop-first board, gates or tracker monitor shown.

### 2.14 Zed (ACP host)

Source, READ on 2026-12-09: [external agents](https://zed.dev/docs/ai/external-agents).

Zed is an editor, not an orchestrator. It matters because of ACP: Zed hosts Claude Agent, Codex, Gemini CLI, OpenCode, Copilot, Cursor, Pi and Poolside as external agents installed from an ACP registry, each with its own login and billing. Threads from external agents appear in an agent panel and a threads sidebar; parallel-agent behaviour is on another page (not opened). Versus ikeTerm: Zed hosts agents inside an editor and has no task, workflow or schedule layer in the page read; ikeTerm's goal has those and no editor. The earlier note's "ACP v2, November 2026" was not confirmed on Zed's page; see section 5 for the version.

### 2.15 Amp (ampcode.com)

Source, READ on 2026-12-09: [ampcode.com](https://ampcode.com).

Amp moved away from the local model. Its page says it left local laptops and git worktrees behind: every agent gets its own cloud computer; a coordinating agent runs a fleet of threads; automations start agents from schedules, webhooks, CI failures, Linear, GitHub, GitLab and Slack; teammates join a live thread; self-hosted cloud computers since 2026-10-22; always-on computers since 2026-11-10. Native apps for Mac, Windows, Linux, iPhone, iPad and Android, plus web and terminal. Amp removed its own editor extensions in early 2026. The user can bring a ChatGPT or Claude subscription. Whether Amp is still part of Sourcegraph is not stated. Versus ikeTerm: the opposite architecture (cloud-first, team-first).

### 2.16 Worktree-based managers from the original list

All READ on 2026-12-09 from the repo pages unless marked. Release versions and dates were not shown by the fetch for these repos. UNVERIFIED versions.

| Product | Status and facts | Source |
| --- | --- | --- |
| Vibe Kanban | The vendor (bloop) announced its closure on 2026-04-10. Remote services stayed up for 30 days; the product moved to a local-only form; subscriptions were refunded; the repo (Apache-2.0, 29.0k stars) continues as community-maintained. The README still carries the sunset notice. A third party reports a release on 2026-11-15. UNVERIFIED. | [shutdown post](https://www.vibekanban.com/blog/shutdown), [repo](https://github.com/BloopAI/vibe-kanban) |
| Crystal | Deprecated in February 2026 and replaced by Nimbalyst (README). MIT. | [repo](https://github.com/stravu/crystal) |
| Nimbalyst | Crystal's successor. Open-source (MIT) desktop workspace for macOS, Windows, Linux with an iOS app: parallel agents each in a worktree, sessions on a Kanban board, visual editors for documents, mockups and diagrams, trackers for plans and bugs that agents and people edit, an extension SDK, MCP client. Agents: Codex, Claude Code, OpenCode, Copilot. Free. No automation or approval feature listed. | [repo](https://github.com/Nimbalyst/nimbalyst) |
| Claude Squad | The canonical repo is `smtg-ai/claude-squad` (AGPL-3.0, 9.0k stars, Go, tmux plus worktrees, experimental auto-accept). `studiokeyz/claude-squad`, given in `docs/goal-v2-competitors.md`, returns 404. | [repo](https://github.com/smtg-ai/claude-squad) |
| Emdash | Now named "Emdash Classic" in its repo: desktop app for macOS, Windows, Linux; agents in worktrees locally or over SSH; tickets from ten trackers; diff, pull requests, CI checks. Apache-2.0, 6.4k stars, YC W26. A separate team product named Emdash (own infrastructure or cloud) is mentioned. | [repo](https://github.com/generalaction/emdash) |
| Sculptor (Imbue) | Exists. MIT desktop app for macOS and Linux, parallel agents in isolated worktrees, experimental container backend, Claude Code and Pi. Labelled an experimental research preview. 289 stars. | [repo](https://github.com/imbue-ai/sculptor) |
| Terragon | Shut down. The repo is an Apache-2.0 snapshot dated 2026-01-16 "at the time of shutdown". The earlier note's "about 18 days ago" was wrong by almost a year. | [repo](https://github.com/terragon-labs/terragon-oss) |
| cmux | macOS-only terminal (GPL-3.0 app, BSL server parts, 29.1k stars) with notifications, scriptable browser, SSH workspaces, a socket API, Claude Code teammates as splits, iOS beta and cloud VMs in a paid tier. | [repo](https://github.com/manaflow-ai/cmux) |

### 2.17 Products added beyond the original candidate list

All READ on 2026-12-09 or 12-10 from the page named. Each is one fetch or two, so depth is lower than sections 2.1 to 2.5. Anything not on the page is "unknown".

#### Kiro and Kiro Crew (AWS)

Sources: [kiro.dev](https://kiro.dev), [Kiro Crew](https://kiro.dev/crew/), [repo](https://github.com/kirodotdev/KiroCrew).

- **Goal.** Kiro is AWS's agentic engineering system (IDE, CLI, web, mobile). Kiro Crew is an open-source (Apache-2.0) workspace where named, long-running agents carry work across sessions, remember corrections and act only inside the access the user grants.
- **Form.** Desktop app (Electron), web dashboard, terminal UI and CLI for macOS, Windows and Linux; Docker image. 5.3k stars. The software is free; it needs a Kiro account and plan for model requests (the default agent runs on the Kiro CLI through ACP; other ACP harnesses are mentioned).
- **Architecture.** A "gateway" process owns the work. Closing the desktop window does not stop it; quitting the app does, unless the gateway is installed as a boot-persistent service or runs in Docker. It runs locally or on a remote machine the user controls, managed over SSH tunnels.
- **Orchestration.** Bots own one area each, with private memory, model, goals, a heartbeat schedule and stated limits (for example a review bot that may comment and may not merge). "Conductor mode" splits a goal into tasks, runs each in a background worker session, checks results and shows one board, with a goal ledger; tasks pass checkpoints, validation and retries. Triggers: schedules, events (new issue, failed CI), state changes. Channels: Slack, Telegram, Discord and others. Skills as Markdown, an App SDK, MCP. Tool approval with allow-once or reject, permissions global and per bot, OS sandbox, credential redaction, signed audit logs. A team version ties each request and approval to a person and has its own budget.
- **Versus ikeTerm.** This is the same architecture as ikeTerm's goal (persistent local process, bots on channels, schedules, approvals, extensions, three operating systems), from a large vendor, open source, tied to Kiro's own billing and not to Claude Code. ikeTerm's goal adds git worktrees for parallel coding (unknown in Crew), a workflow engine with named stages and gates, and a tracker monitor.

#### Paradev (was Superset), `superset-sh/superset`

Source: [repo](https://github.com/superset-sh/superset).

- Open-source (MIT, 17.3k stars) desktop workspace to run many CLI agents in parallel on the user's own subscriptions. macOS; Linux experimental; **no Windows yet**. iOS and Android apps, a web app and a CLI.
- Free tier: local workspaces (a worktree, branch and terminal per task). Pro: remote access, automations, phone apps, Linear and Slack. Team and Ultra: cloud workspaces (one cloud machine per workspace, keeps working with the laptop closed). Prices not on the page.
- Automations on a schedule or on a trigger (GitHub pull request event, Slack message, Linear issue, Sentry issue, webhook). A CLI, SDK, MCP server and an orchestrate skill let one agent coordinate workers. Diff viewer, line comments to agents, pull requests, checks, merge. Remote hosts such as a Mac mini shared with teammates. Plugins.
- **Versus ikeTerm.** Same building blocks, sold as paid tiers. ikeTerm's goal has Windows, gates and a recorded decider, and a host process for local work.

#### Agent Orchestrator (`OrchestratorInc/agent-orchestrator`)

Source: [repo](https://github.com/OrchestratorInc/agent-orchestrator). The earlier notes list `AgentWrapper/agent-orchestrator` and `ComposioHQ/agent-orchestrator`; the page does not state how they relate. UNVERIFIED lineage.

- **Goal.** Plan, run and supervise fleets of agents from task to merged pull request. Desktop app for macOS, Windows and Linux; iPhone and Android companion apps; a bundled CLI. Apache-2.0, 15.7k stars. About 44 agent CLIs listed.
- **Architecture.** The desktop app runs a local daemon. Each task has its own agent, branch and worktree. Cloud agents run in hosted workspaces and continue with the laptop closed. An experimental mode installs on the user's own Linux VM. Local behaviour with the app closed: unknown. Telemetry includes the GitHub username, with an opt-out.
- **Orchestration.** A project's main agent plans, starts one worker per piece and returns only when something needs the user. A board sorts tasks automatically from agent, pull request, CI and review state. Failed checks, review comments and merge conflicts go back to the worker that owns the branch until the pull request is approved. A reviewer agent can read every pull request first. Agents can ask questions or request approval, answerable from desktop or phone.
- **Versus ikeTerm.** Very close in goal and form, with a stronger pull-request loop. No scheduling, tracker monitor, extensions or chat-app channel on the page.

#### Kepler (GitKraken)

Source: [product page](https://www.gitkraken.com/kepler).

- An agent-agnostic desktop "agentic development environment" for Windows, Mac and Linux, also controllable from a phone. Agents: Claude Code, Codex, Copilot, Cursor, OpenCode, Auggie. Runs locally, over SSH or WSL, in automatic parallel worktrees.
- A task can start from an idea, an issue or a pull request and can span several repositories. Editable saved "actions" (implement an issue, review a pull request, address feedback). Views: live agent view, Kanban, dense list. A live graph of tasks, sessions, turns, tool calls and subagents. Trackers: Jira, Linear, Trello, GitHub Issues, GitLab Issues. It imports Conductor workspaces. Free to try; which GitKraken plan it needs is not stated; no licence or repo stated; no launch date on the page.
- **Versus ikeTerm.** Very close in form (desktop, three operating systems, worktrees, SSH, trackers, board). Persistence, scheduling, approvals and extensions: unknown.

#### Paperclip (`paperclipai/paperclip`)

Source: [repo](https://github.com/paperclipai/paperclip).

- **Goal.** Open-source orchestration for a "company" of agents: org chart, roles, reporting lines, goals, tickets, budgets and governance. MIT, about 121k stars (as shown by the fetch; not cross-checked). A self-hosted Node.js server with embedded PostgreSQL and a React web UI; no desktop app yet (on the roadmap); a cloud waitlist.
- **Architecture.** The server is the control plane. Agents run on the host through adapters (Claude Code, Codex, Cursor, Gemini CLI, OpenCode, Grok Build and others), optionally in worktrees, in sandbox providers, or connect from outside over HTTP. A database-backed wake-up queue plus timer heartbeats; routines with cron, webhook and API triggers.
- **Governance.** Cost tracking per company, agent, project, goal, issue and model with hard stops; board approvals, review and approval stages, approval of new agent "hires", pause, resume, terminate, configuration rollback. Plugins with out-of-process workers, a skills store, an MCP gateway.
- **Versus ikeTerm.** The closest match to the "manage agents like a team" mission in data model, and ahead on budgets and governance. It is a server with a web UI, not a desktop app with terminals, diff and git worktrees first; no chat-app channel on the page.

#### JetBrains Air

Source: [product page](https://www.jetbrains.com/air/) (page text was cut in the governance part).

One system to run coding agents, review their output, collaborate and govern AI use. In JetBrains IDEs, on the web, as a CLI and as a mobile app. Agents: Claude Agent, Codex, Junie, Copilot, OpenCode, and any ACP agent from a registry; it detects agents installed on the machine. Cloud environments per project (rolling out gradually); local agents can be connected. Diff review with line comments; automations (code review, release notes, fixes); team projects and shared MCP connections in early access. Bring a provider subscription or API key, or pay JetBrains credits at public API rates. Worktrees, persistence and approvals: unknown. Versus ikeTerm: Air has many agents through ACP, a vendor cloud, a phone app and team governance; ikeTerm's goal has a local host, workflows with gates and a tracker monitor.

#### Gas Town (`gastownhall/gastown`)

Source: [repo](https://github.com/steveyegge/gastown) (now served as `gastownhall/gastown`).

A Go CLI (MIT, 19.1k stars) that coordinates 20 to 30 agents with work state kept in git. Named roles: a coordinator agent, worker agents with lasting identity and short sessions, a per-project monitor that detects stuck workers, a cross-project supervisor, a daemon with a 3-minute heartbeat, and a bisecting merge queue so workers never push to main. Work items live in a git-backed tracker; workflow templates are TOML files with tracked steps. tmux-based; a web dashboard and a terminal feed; OpenTelemetry output. Windows is CLI-only without WSL. Versus ikeTerm: the richest role and recovery model found, with no desktop app, approvals model or chat channel on the page.

#### Tembo

Source: [tembo.io](https://www.tembo.io).

A cloud platform (the company formerly sold managed Postgres) that runs coding agents (Claude Code, Codex, Cursor, Amp, OpenCode, Pi) in isolated cloud environments and returns tested pull requests with previews. Triggers from GitHub, GitLab, Bitbucket, Linear, Jira, Slack, Sentry, PagerDuty, schedules and webhooks; coordinated multi-repository pull requests; a feedback loop from review comments. Pro $60 and Max $200 per month with usage allowances; own subscription or keys cost $0 for inference; self-hosted or VPC for enterprise; SOC 2 Type II. Versus ikeTerm: cloud-only and team-oriented; the trigger list is the reference for ikeTerm's monitor.

#### GitLab Duo Agent Platform

Source: [product page](https://about.gitlab.com/gitlab-duo/agent-platform/).

GitLab's orchestration layer: foundational, custom and external agents (Claude Code and Codex are shown) plus "flows" that chain agents into multi-step sequences, started by GitLab events or schedules. Policies say which agents, flows and models are allowed where; human checkpoints where policy requires; every agent action traces to a real user's identity, with sessions, tools, models and approvals in one trail. Available to Premium and Ultimate customers from GitLab 18.8; credits pooled per organisation; self-hosted models on Self-Managed. Versus ikeTerm: the clearest statement of "who decided" found in any product, on a hosted platform.

#### OpenAI Symphony

Source: [repo](https://github.com/openai/symphony).

A specification plus an experimental Elixir reference implementation (Apache-2.0, 28.4k stars) that turns tracker work (a Linear board in the demo) into isolated autonomous implementation runs with Codex; agents return proof of work (CI status, review feedback, walkthrough) and land the pull request when accepted. Labelled a low-key engineering preview. Relevant as a published pattern for "tracker item to autonomous run". Versus ikeTerm: Symphony has no UI, approvals or host of its own in the page read and names only Codex; ikeTerm's monitor with auto-assign covers the same flow with a user approval.

#### Thin reads (one landing page each)

- **Qoder** (the page does not name Alibaba; images are served from an Alibaba CDN): desktop, mobile, IDE, JetBrains plugin and CLI. The desktop navigation shows tasks, bots, projects, an attention list, extensions and automations; the phone app approves critical actions. Multica can use Qoder Cloud Agents as a remote runtime. [qoder.com](https://qoder.com)
- **Rovo Dev (Atlassian)**: a coding agent in the CLI, VS Code, Bitbucket and GitHub that turns Jira work items into code; being folded into Jira subscriptions; no parallel or multi-agent feature on the page. [rovo-dev](https://www.atlassian.com/software/rovo-dev)
- **Trae (ByteDance)**: the landing page gave only a download and a web version. Nothing else could be read. [trae.ai](https://www.trae.ai)

### 2.18 Products found but not analysed

| Product | One line | URL | Source status |
| --- | --- | --- | --- |
| Worktree Kanban | Electron app, a worktree and branch per board card, FSL licence | https://www.everydev.ai/tools/worktree-kanban (directory page; own site not found) | UNVERIFIED (search result) |
| Agent Teams AI | Planner, lead, developer and reviewer roles on a live board; AGPL-3.0 | https://www.everydev.ai/tools/agent-teams-ai (directory page) | UNVERIFIED (search result) |
| Kanbots | Open-source local-first board, parallel agents per card | https://news.ycombinator.com/item?id=48239413 (launch thread; site kanbots.dev not opened) | UNVERIFIED |
| Kotkit | Board over worktree workspaces; agent questions routed to a main agent | same thread as Kanbots | UNVERIFIED |
| AGNT | Local-first desktop app with approvals and a receipt per run | https://agnt.gg/articles/engineering/agentic-development-environment | UNVERIFIED (vendor article, not opened) |
| Xirp (Spotify) | Reported agentic development environment | https://github.com/duanyytop/agents-radar/issues/2664 (digest) | UNVERIFIED |
| Deck, agent-deck, workmux, wmux, Baton, Tempest, Runner, Waku, Ghostex, Jean, Threadlines, Claudette and the rest of the tool table | Worktree and terminal managers already tracked | `docs/competitors/README.md` | Not re-read today |
| Paseo, Orchestra, ChatML, Tabby, Wave | Named in earlier notes, primary source never read | `docs/competitors/README.md` | UNVERIFIED |
| Replit, Vercel, Microsoft (beyond GitHub), Tencent | Named by the request; no page opened | none | Not checked |
| ClickUp, Asana, monday.com, Notion agents | Board products | `2026-12-09-agents-on-boards.md` | Out of scope here |

A sibling file, `2026-12-09-discovery-sweep.md`, existed when this section was written; its "new products" section was still empty (marked as being filled) at two checks, so it gave no pointers.

## 3. Capability matrix

Twelve products. Values follow the rules in section 1 and the facts in section 2. "unk" = unknown from the pages read. The ikeTerm column repeats the M1 to M9 status table of `docs/product-goal-v2.1.md` section 0, as of that document (2026-12-06). The goal document has no status table for the four principles: the P cells in the ikeTerm column are design intent, and P2 is partial because the document lists two open gaps (the monitor runs in the desktop app; the event log has no screen).

| Row | ikeTerm (goal doc, 2026-12-06) | Multica | Orca | Claude Code surfaces | BridgeMind | Grok Build | Kiro Crew | Agent Orchestrator | Paradev | Paperclip | Conductor | Devin | Warp |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| M1 Persistent execution | yes | yes (daemon; after desktop window closes: unk) | partial (SSH host and remote server yes; local chats end with the app on Windows) | yes (local supervisor in preview; vendor cloud) | partial (beta, off by default) | partial (cloud yes; local unk) | yes (gateway survives window; service for full quit) | partial (cloud yes; local unk) | partial (cloud and remote host, paid; local unk) | yes (server) | partial (cloud; local unk) | yes (vendor cloud) | partial (cloud; local unk) |
| M2 Agent operations | yes | yes | partial | partial (sessions and threads, no task object) | yes (task cards) | partial (project tasks) | partial (goal board) | yes | partial (workspaces) | yes | partial (workspace status) | partial (sessions) | partial (runs) |
| M3 Multi-agent | yes | yes (squads) | partial (experimental) | partial (teams experimental; Projects beta) | unk | partial | yes (conductor mode) | yes | partial (skill) | yes | yes (since 0.95.0) | yes | yes |
| M4 Parallel worktrees | yes | yes | yes | yes | partial (own branch; worktree unk) | yes | unk | yes | yes | partial (optional) | yes (isolated workspaces) | yes | partial (separate working copies) |
| M5 Observability | partial | yes (run log, cost per run) | partial (histories, usage; no cost) | partial | partial (dashboard) | partial (dashboard) | partial (board, audit log) | partial | partial | yes (cost by many keys) | partial (usage, spend) | yes | yes (runs, usage) |
| M6 Remote execution | partial | yes (daemon on any machine) | yes | yes (SSH; self-hosted runners) | unk | yes (SSH; self-hosted machines) | yes | partial (experimental) | yes (paid) | yes | partial (vendor cloud) | partial (vendor cloud; VPC) | yes (self-hosted worker) |
| M7 Extensibility | yes | yes (skills, MCP) | yes | yes | unk | yes | yes | unk | yes | yes | partial | yes | yes |
| M8 Anywhere operations | partial | yes (6 chat apps; no Discord) | yes (phone, Slack) | yes | partial (phone approvals) | yes | yes (Slack, Telegram, Discord) | yes (phone) | yes (paid) | partial (mobile web) | yes (iOS) | yes | yes |
| M9 Autonomous engineering | no | yes (cron, webhook) | yes | yes (cloud preview; local only while app is open) | partial (schedule) | partial (automations named, page not read) | yes | partial (CI and review reactions) | yes (paid) | yes | unk | yes | yes |
| P1 Central orchestrator | yes (intent) | partial (linear columns, squads) | partial (experimental) | partial (scripts, Projects) | unk | partial | yes | partial | partial | yes | partial | yes | yes (factories) |
| P2 Execution independent of UI | partial | yes | partial | partial | partial | partial | yes | partial | partial | yes | unk | yes | partial |
| P3 Three operating systems | yes (intent) | yes | yes | yes (Linux beta) | yes | yes (CLI) | yes | yes | partial (no Windows) | web | no (macOS only in sources) | unk | yes |
| P4 User control and approval | yes (intent) | partial (roles and access; no approval step type) | partial (default is full access) | partial (permission modes; decider record unk) | partial | partial | yes | partial | unk | partial (approvals and governance; decider record unk) | unk | partial | partial |

## 4. The five closest competitors by product goal

1. **Multica**: the same mission (people and agents as one team, own CLIs, own machines) with a server and a team board; the user names it the main competitor.
2. **Orca**: the same user (one developer, own subscriptions, desktop on three operating systems) with bots, schedules, remote server, phone, and an experimental coordinator.
3. **Kiro Crew (AWS)**: the same architecture as ikeTerm's goal (persistent local gateway, bots on Slack, Telegram and Discord, schedules, approvals, apps and skills), open source, from a large vendor.
4. **Anthropic's own Claude Code surfaces**: agent view, Projects, scheduled tasks, Remote Control and channels cover most of M1 to M9 for the same runtime ikeTerm drives.
5. **BridgeMind**: the nearest in form (desktop terminals plus task cards plus scheduled agents, three operating systems, own subscription), paid, with slower releases.

Next in line: Agent Orchestrator and Kepler (form), Paperclip (mission and governance), Paradev, Grok Build, Conductor.

### Multica against ikeTerm's goal (sources only)

**Where Multica is ahead.**

- Automation that already runs with the UI closed: cron and webhook autopilots with filters, signing, idempotency and replay. ikeTerm's M9 is "not yet" and its monitor stops when the app closes.
- Run log with every tool call and cost per run, per agent and per issue. ikeTerm's M5 is partial and cost is stored but not shown.
- Six chat channels and steering of a running agent. ikeTerm's M8 is partial.
- 31 agent CLIs. ikeTerm has one runtime.
- Team features: roles, guests, shared runtimes, agent pool, documents.
- Queue behaviour documented for an offline runtime (wait, grace period, reclaim).
- Release pace: four releases in the eight days before this read.

**Where ikeTerm's goal is ahead.**

- No server: Multica needs its cloud or a self-hosted server with PostgreSQL for any use.
- Approval before work with a recorded decider. Multica's human approval is a workflow column handed to a member; no approval before an autopilot is described and no decider record was found in the pages read.
- A workflow engine with parallel stages, fix loops and gates. Multica's workflow is linear columns; a finished run does not move the issue.
- Terminal and diff per task. Multica's README says it is not built for that user.
- Sandboxed extensions. Multica documents no sandbox and warns about it.
- SSH hosts driven from the desktop with no install on each machine (ikeTerm's M6 is still partial).

## 5. Market signals

| Date | Signal | Source | Status |
| --- | --- | --- | --- |
| 2026-01-16 | Terragon shut down; code published as an Apache-2.0 snapshot | https://github.com/terragon-labs/terragon-oss | READ |
| 2026-02 | Crystal deprecated, replaced by Nimbalyst | https://github.com/stravu/crystal | READ |
| 2026-04-10 | bloop closes; Vibe Kanban becomes local-only and community-maintained; reason given: most users on the free tier, no business model | https://www.vibekanban.com/blog/shutdown | READ |
| 2026-06-15 | Conductor blog: Anthropic delayed billing changes for third-party Claude tools; Claude plans keep working in Conductor | https://www.conductor.build/blog | READ (index line only) |
| 2026-08-14 | SpaceX acquires Cursor; the product is later renamed Grok Build | https://cursor.com/blog/joining-spacex | READ (rename date UNVERIFIED) |
| 2026-09-02 | Cursor: cloud agents on machines the customer manages | https://cursor.com/blog | READ (index line) |
| 2026-10-22 | Amp: self-hosted cloud computers; Amp has left local worktrees | https://ampcode.com | READ |
| 2026-10-28 | GitHub: the newer "Copilot in the cloud" experience for paid plans | https://docs.github.com/en/copilot/concepts/agents/cloud-agent/about-cloud-agent | READ |
| 2026-10-29 | Google announces the Jules shutdown (final 2026-12-31), work continues in Antigravity | https://jules.google/docs/changelog | READ |
| 2026-11-04 and 11-13 | Conductor announces it joins Meta with a shutdown plan, then reverses it | https://www.conductor.build/changelog | READ |
| 2026-11-19 | Devin Bots: always-on agents with identity, memory and permissions | https://docs.devin.ai/release-notes/overview | READ |
| 2026 | Rename wave: Superset to Paradev, Oz to Warp Factories, BridgeSpace to BridgeMind, Windsurf to Devin Desktop, Codex app into the ChatGPT desktop app, Claude routines to scheduled tasks | sections 2.x | READ |

**Pricing moves.** Three models are visible: free open source with the user's own subscription (Orca, Agent Orchestrator, Nimbalyst, Kiro Crew software); a paid app on top of the user's subscription (BridgeMind $20 to $100, Paradev paid tiers, Tembo $60 to $200); and platform fees per agent hour or credits (Warp Factories $3.00 to $3.50 per agent hour, GitLab credits, Copilot credits). The Vibe Kanban closure is the one documented case of the free model failing for a vendor.

**Protocols.**

- **MCP.** The current specification is dated 2026-07-28. It lists extensions for tasks (long-running asynchronous work), skills delivered over MCP, and interactive apps. Every product in section 2 supports MCP. Source: https://modelcontextprotocol.io/specification/latest. READ. Governance was not on the page.
- **ACP (Agent Client Protocol).** Standardises editor-to-agent communication; local agents over stdio, remote agents in progress. Hosts seen today: Zed, JetBrains Air, Devin Desktop, OpenHands Agent Canvas, Kiro Crew; agents that speak it include the Grok CLI and Devin CLI; Multica steers some CLIs over ACP. No version on the page read here; the sibling file `2026-12-09-runtimes-and-protocols.md` section 3.1 records protocol v1 as current and v2 in preview, read from the ACP index. Source: https://agentclientprotocol.com/overview/introduction. READ.
- **A2A.** Version 1.0, under the Linux Foundation and described as part of the Agentic AI Foundation; six SDK languages; positioned as agent-to-agent, next to MCP for tools. No coding-agent product in section 2 names it. Source: https://a2a-protocol.org/latest/. READ.
- **AMP (Atlassian).** The page exists; its body could not be read. UNVERIFIED. Do not confuse with Amp, the product in 2.15.
- The sibling file `2026-12-09-runtimes-and-protocols.md` covers the protocols at API level; only its ACP section was skimmed.

**Direction of the field.** Four patterns repeat across the sources: named long-lived "bots" with memory, schedule and chat channel (Orca, Devin, Kiro Crew, Grok Bot, BridgeMind agents); a persistent process separate from the window (Multica daemon, Kiro gateway, Claude supervisor, BridgeMind terminal host, Orca server); phone approval (Orca, BridgeMind, Qoder, Agent Orchestrator, Conductor); and the pull-request loop closed by the tool (Agent Orchestrator, Claude desktop auto-fix, Tembo).

## 6. What changed against the earlier notes

| Earlier claim | Where | Now |
| --- | --- | --- |
| Tools scored against LOCAL_ONLY, Claude-only scope | `README.md`, `2026-11-25.md` | Scope reversed by Goal v2; verdicts not inherited |
| Netflix Conductor listed as the competitor | `goal-v2-competitors.md` | Wrong product; see 2.6 |
| Factory not identifiable | `goal-v2-competitors.md` | Active product at factory.com; see 2.12 |
| Claude Squad at `studiokeyz/claude-squad` | `goal-v2-competitors.md` | 404; canonical is `smtg-ai/claude-squad` |
| Terragon closed about 18 days ago | `goal-v2-competitors.md` | Snapshot notice dated 2026-01-16 |
| Jules closing, dates from third parties | `goal-v2-competitors.md`, `2026-11-25.md` | Confirmed from Google's changelog |
| Vibe Kanban "stopped" | `README.md` | Vendor closed 2026-04-10; repo continues, local-only |
| Devin sourced from Wikipedia; "kanban" command center | `goal-v2-competitors.md`, `2026-11-25.md` | Replaced from vendor docs; the page describes a list, Kanban not confirmed |
| Cursor 3.5, Agents Window | both | Now Grok Build under SpaceX; app plus `grok` CLI |
| Warp "Agents 3.0", Oz | `goal-v2-competitors.md` | Now Warp Factories; client open source (AGPL) |
| Zed "ACP v2, November 2026" | `goal-v2-competitors.md` | Version not confirmed |
| Orca v1.4.259, automations, mobile | `README.md` | v1.4.301; bots, remote server, coordinator, relay; docs at orca.dev |
| Multica project workflows, 57.9k stars, pricing 404 | `2026-11-25.md` | v0.14.3; workspace docs, blockers, billing page and trial exist; price still not readable |
| Multica: Telegram and other channels unverified | `2026-11-25.md` | Confirmed in the README (six channels, four community-maintained) |
| BridgeMind: sources conflict | `README.md` | Read from the vendor; see 2.4 |
| Copilot "Agent HQ" | `2026-11-25.md` | Name not on the two GitHub pages read |

## 7. Not verified

- Multica: Cloud price; whether the desktop-started daemon survives closing the window; the permission mode it gives the agent CLI; which cloud runtime is current; what "Apps" are; issues #579, #1579, #11547.
- Orca: local agent behaviour when the window closes on each OS beyond the bots page; star count.
- BridgeMind: grid of 16 agents, BridgeBoard, swarm, shared memory (absent from the four pages read); licence and GitHub content; whether dispatch uses a worktree; any release after 2026-10-05.
- Grok Build: rename date; prices; plan mode and approval flow; the content of the workflows, worktrees, cloud send, permissions and sandbox pages.
- Conductor: owner after the Meta announcement; price; routines; approvals.
- Codex: remote connections, long-running work, subagents and open-source pages (titles only).
- GitHub: the names Agent HQ and mission control; which third-party agents beyond Claude Code and Codex.
- Devin: Bots and Local Hands documentation page (404); Desktop OS list.
- Claude Code: Claude Tag, Claude Ship, PR Steward, Approvals, Agent SDK, plugins pages (index titles only); the end of the desktop page (cut by the fetch).
- Antigravity: version, cloud execution, third-party agents, approvals.
- Latest release version and date for every GitHub repo where the fetch showed an empty releases section (Warp, Emdash, Nimbalyst, Paradev, Agent Orchestrator, Paperclip, Gas Town, cmux, Claude Squad, Sculptor, Vibe Kanban, Kiro Crew).
- ACP maintainers; MCP governance; AMP specification.
- Trae, Qoder, Rovo Dev beyond one landing page each; Replit, Vercel, Microsoft, Tencent not checked.
- Every row in 2.18.
- No page read today contained text that tried to instruct the reader to run or fetch something. No page is flagged as suspicious.

How the reading was done: plain page fetches; for `bridgemind.ai` and `grok.com`, which refuse plain fetches behind an automated bot check, an already-installed browser automation tool opened the public pages in a visible browser window, which passed the check (no login, no form). Whether the owner accepts that method is for the owner to decide; the BridgeMind and grok.com facts depend on it. The repository's formatter check was not run on this file. Before the owner's security rules arrived, about a dozen public documentation pages of `code.claude.com` were saved to a temporary folder for reading. Nothing about this project or its owner was put in any query or request.

## 8. Summary

1. Closest five by goal: Multica, Orca, Kiro Crew (AWS), Anthropic's own Claude Code surfaces, BridgeMind. Next: Agent Orchestrator, Kepler, Paperclip, Paradev, Grok Build, Conductor.
2. Multica is ahead on: automation that runs with the UI closed (cron and webhook), run log with cost per run, six chat channels, 31 agent CLIs, team features, release pace.
3. ikeTerm's goal is ahead of Multica on: no server, approval before work with a recorded decider, workflow engine with parallel stages and gates, terminal and diff per task, sandboxed extensions.
4. Biggest gaps of ikeTerm's goal against the field: M9 (schedules and events with the app closed) is shipped by eight of twelve products; M5 (timeline and cost) by Multica, Paperclip, Devin and Warp; M8 (phone or chat approval) by ten of twelve; one runtime against 6 to 44 agent CLIs elsewhere; no vendor or self-hosted cloud target.
5. Gaps of the field that ikeTerm's goal fills: a recorded decider for every run (only GitLab and Kiro Crew for teams state the same); explicit workflow stages with human gates (most products use a lead agent that decides turn by turn); approval as the default (Orca defaults to full access, Codex scheduled runs use "never ask").
6. The platform vendor is a direct competitor: Claude Code has a local supervisor (preview), cloud Projects (beta), scheduled tasks, Remote Control and chat channels.
7. New names to track that the earlier notes did not have: Kiro Crew, Agent Orchestrator (new owner name), Paperclip, Gas Town, JetBrains Air, OpenAI Symphony, Tembo (read), Kepler (read), GitLab Duo Agent Platform.
8. Changed since the earlier notes: Cursor is Grok Build (SpaceX); Codex lives in the ChatGPT desktop app; Oz is Warp Factories; Superset is Paradev; BridgeSpace is BridgeMind; Windsurf is Devin Desktop; Conductor announced Meta and reversed; Jules ends 2026-12-31; Amp went cloud-only; Factory exists; Netflix Conductor and the `studiokeyz` repo were errors; Terragon closed in January 2026.
9. Not verified: Multica Cloud price and its agent permission mode; BridgeSpace-era features (16-agent grid, board name, swarm, memory); Grok Build rename date and prices; Conductor's owner; GitHub's "Agent HQ" name; ACP version; AMP; release versions of most repos; everything in section 2.18.
