# Competitor deep dive: eight products from the discovery sweep (2026-12-10)

Ticket: IKE-268. Follows `2026-12-09-discovery-sweep.md` (section 3, "worth a full analysis") and uses the template, scoring rules and matrix rows of `2026-12-09-platform-and-goal.md`. The products of that file are not analysed again.

Products: kandev, Paseo, T3 Code, Maestro, Agent Teams AI, Intent, Cezar, Fusion.

Rule: ideas and facts only. No UI text, layout or screenshot of any product is copied. Text in this file is paraphrase.

## 0. Method and labels

- Every page was fetched on 2026-12-10 with a plain page fetch. A fetch returns a summary written by a small model, so a detail can be lost. A feature that a summary did not mention is recorded as **unknown** or "not stated", not as "no". "No" is used only when the vendor's own page says so.
- **READ** = the claim comes from a primary source (the product's own repo, docs, changelog, site or pricing page) fetched today. The URL is in the section's source list.
- **UNVERIFIED** = the claim comes from a third party, from the earlier notes, or the primary page could not be fetched.
- Nothing in this file comes from the model's memory. The model's knowledge stops in June 2026.
- A site that answered 403 or showed a bot check was not worked around. It is listed in section 6.
- Nothing was installed, downloaded, cloned or run. No account was created. No authenticated client was used. No query or request carried anything about this project or its owner.
- Web pages were treated as data. A page that asks the reader to run something is ordinary install documentation unless section 6 says otherwise.
- ikeTerm facts come from `docs/product-goal-v3.0.md` and the sibling file only. The ikeTerm source code was not read.

## 1. Products

### 1.1 kandev (`kdlbs/kandev`)

Sources, all READ on 2026-12-10:
[README](https://github.com/kdlbs/kandev),
[releases](https://github.com/kdlbs/kandev/releases),
[site](https://kandev.ai),
[features](https://raw.githubusercontent.com/kdlbs/kandev/main/docs/features.md),
[Office mode](https://raw.githubusercontent.com/kdlbs/kandev/main/docs/public/office.md),
[security](https://raw.githubusercontent.com/kdlbs/kandev/main/docs/public/security.md),
[tasks and workflows](https://kandev.ai/docs/tasks-and-workflows) (first 100,000 characters of about 124,000),
[sessions and review](https://kandev.ai/docs/sessions-and-review),
[automation and MCP](https://kandev.ai/docs/automation-and-mcp) (first 100,000 characters of about 150,000),
[usage history](https://kandev.ai/docs/usage-history),
[coordinator autonomy](https://kandev.ai/docs/coordinator).

**Goal and user.** A workbench that takes coding-agent work from plan to pull request: tasks on a board, a workflow of steps with a possibly different agent per step, review of every change, and human gates on what ships. It addresses power users who want to control workflows, agent profiles, runtimes, prompts and gates. The README stresses that people stay in control, that there is no telemetry and no tie to a cloud. READ (README, site).

**Form.** One native Go binary per platform with the web frontend embedded; it serves the UI and the API. The web UI is the main client. A Tauri desktop shell wraps it. A `kandev` command (npm shim, Homebrew, Scoop, Docker). macOS, Linux and Windows (native or WSL). No native phone app: the phone uses the web UI over a private network. READ (README).

**Licence, price, cadence, traction.** AGPL-3.0. No price and no paid tier on the pages read. v0.107.0 published 2026-12-07; v0.106.0 on 12-02, v0.105.0 on 11-29, v0.104.0 on 11-26, v0.103.1 on 11-23: a release every three to five days, plus a nightly npm tag. A plugin SDK is versioned separately (0.7.0 on 12-07). About 1.3k stars, 219 forks, about 103 contributors, 160 open issues. The release page labels the macOS and Windows desktop installers as unsigned development builds. READ (README, releases, site). Consequence for ikeTerm: AGPL, so ideas only, no code.

**Architecture.** READ (README, security, sessions and review) unless marked.

- "Server-first": the backend holds the orchestrator, session lifecycle, a WebSocket gateway and a helper named `agentctl` that sits next to each agent in its task environment.
- Data: SQLite by default (PostgreSQL is mentioned in a release note), with the database and worktrees under one home folder in the user's profile.
- It can be installed as a user service. Whether the desktop shell leaves the server running when its window closes: see the desktop-app note at the end of this section.
- The standalone command binds to loopback by default (since the release after v0.104.0; earlier versions needed a setting). The official container and the managed service default to all interfaces.
- Executors (where an agent runs): local process, git worktree (the seeded default), Docker container, Kubernetes Pod per task session, SSH remote host (Windows remote hosts since v0.105.0), and an ephemeral cloud sandbox from a third party. Executor profiles hold prepare scripts, environment variables and credentials.
- Recovery after a backend restart: the helper journals agent output on the executor's disk until the backend confirms it stored it. On restart the backend restores a session only when it can prove the saved workspace owner, the native conversation and the delivery journal; an interrupted prompt is never sent a second time; without proof the session stays blocked with recovery actions and no replacement conversation starts. Queued messages are kept and auto-run is switched off.

**Agent CLIs and how they are driven.** About 22 CLIs (Claude Code, Codex, Copilot, Gemini CLI, Amp, OpenCode, Cursor, Devin, Kiro, Qoder, Grok, Antigravity and others). The structured path is ACP: some agents speak it natively, others through ACP adapter packages (Claude Code and Codex among them). An opt-in ACP v2 preview arrived in v0.104.0. A second path runs the agent's own terminal UI in a PTY ("passthrough"), which also admits any CLI with no ACP support. An experimental native Codex app-server integration exists. Managed agent runtimes have reviewed default versions and an update action. The user brings the subscription. READ (README, releases).

**Object model.** READ (tasks and workflows, features, automation and MCP).

- Workspace: holds workflows, tasks, secrets and settings.
- Task: title, prompt, workflow and step, source (one or more repositories and branches, a remote, or none), executor, agent profile, dependencies, one shared Markdown plan with version history, documents, subtasks.
- Workflow: an ordered set of steps plus rules that run on events (a task entering a step, an agent turn finishing). A step holds a prompt, events, an optional fixed agent profile, a work-in-progress limit and the auto-start flag. Workflows export and import as YAML.
- Session: one agent conversation on a task; several sessions can share one task environment; one is primary.
- Agent profile (CLI, model, launch settings) and executor profile (where and with which credentials) are separate objects.
- Automation and automation run: each firing is a run record tied to an exact task, session and turn.
- Task state and session state are separate by design: the docs say the step is only the task's process position and proves nothing about what an agent did; a list view shows runtime status next to the step.

**Assignment and delegation.**

- The user creates a task and picks workflow, executor and agent profile. Starting a task places it on the first step flagged for auto-start. A step with a fixed profile opens its own session, so "plan with one agent, build with another, review with a third" is a property of the workflow.
- Dependencies: a blocked task is not started by any automatic path and starts when all predecessors succeed; cycles are rejected.
- Agents get a task MCP server injected into their session. Through it an agent can create a subtask (inheriting or overriding workspace, workflow, profile, executor and repositories), start it now or when unblocked, message another task (queued by default; a parent may interrupt its direct child), spawn or stop sessions, edit plans, and signal that a step is complete with a summary, hand-off notes and blockers.
- A child created in "autopilot" cannot ask the user; it can only ask its parent. A root in autopilot can ask nobody.
- An outside agent can drive kandev over an external MCP endpoint (create and manage tasks).
- Coordinator (administrator must enable it): a workspace-level agent that wakes on events such as a stalled task and proposes cards. See approval below.
- Office mode (experimental, off by default): persistent agent identities with role, instructions, skills, permissions, history and reporting lines; a run is one attempt to wake an agent for a reason (assignment, comment, routine); a task has a primary assignee, and reviewers and approvers join without replacing the assignee.

**Board and views.** Kanban and pipeline views of the workflow; a list view; a threads view with attention markers; an IDE-like task workspace (editor with language server, file tree, terminal, browser preview, git changes, chat); a stats view; an inbox that lists questions and pull requests needing action (experimental). READ (README, sessions and review).

**Approval and review: who decides.**

- A human gate is a workflow step that does not auto-start or auto-advance: a person reviews and moves the task. The security page states that the agent's completion signal is not human approval.
- Step history records who moved a task by actor kind: human, agent, system, integration or unknown.
- Office mode's default workflow adds explicit Review and Approval stages: all required participants must approve to advance, one rejection sends the task back to work. Whether those participants are people or agents is not stated.
- Agent permission prompts: the user answers them in the session; a pending permission blocks automatic continuation. An automation run cannot wait for a permission answer: the request is rejected and the run fails.
- Coordinator autonomy is the strictest design found today: everything the coordinator proposes needs approval; only the creation of a card can be raised to automatic, and only after containment is met (isolated executor, authentication on, no kandev credential and no extra MCP server in the agent's environment) and a track record exists (first decision at least 30 days old, 20 decisions in 30 days, 90% approved unedited, nothing undone, a manager review in the last 7 days). Automatic approvals are capped at 10 per day, a daily cost ceiling applies, and an automatic create never starts an agent.

**Observability.**

- Diff review: uncommitted, committed and linked pull-request files in one view; files marked reviewed per session with a hash, so a changed file becomes unreviewed again; line and file comments are batched and sent to the agent on request.
- Pull requests: created as drafts through the host's own CLI; a panel shows checks, reviews, conflicts and merge readiness; an option sends failing checks and review comments back to the agent about once a minute with a cap of 10 rounds per pull request; an option merges when checks and reviews are ready.
- Token and cost history: input, output, cache and reasoning tokens and cost per workspace, user, task, session, turn, model and provider, with "reported" against "estimated" cost kept apart and no summing across currencies; it survives deletion of the task. It is behind a feature toggle that is off in shipped profiles. A session-cost plugin exists.
- An activity history per workspace in Office mode. The security page says there is no complete security audit log yet.

**Triggers and schedules.** READ (automation and MCP).

- Schedule (presets, interval or five-field cron with a time zone; checked every 30 seconds; occurrences missed while down fire once).
- Webhook with a secret, a required delivery id for deduplication, payload filters and a 1 MiB limit.
- GitHub pull-request watch by polling (opened, new commits with a quiet period, review requested) and pull request merged. Push and CI check events through a GitHub App are documented, but the status page calls them a stub in progress.
- Issue sources: GitHub, GitLab, Jira, Linear and Sentry pull issues onto the board; a watch holds dispatch until the issue's blockers are done (v0.103.1).
- A run lands in a hidden history task by default, or in a visible task, or reuses one task per pull request. Concurrency defaults to 1 and a run over the cap is recorded as skipped. Retries are configurable. A finished run parks waiting for input, so the user can reply in the same session and worktree.
- No approval before an automation fires is described; the supported human gates are workflow steps.
- Conflict to note: the repo's `features.md` files schedules, cost and approvals under Office mode or "planned", while the docs site documents automations as a working feature. See the feature-status note below.

**Phone, chat, remote.** The server is reachable from a phone browser through a private VPN or a tunnel; the docs tell the user to protect the whole origin and never expose a bare port. Slack is an integration and a plugin; a host API for chat-bridge plugins arrived in v0.104.0. No vendor relay is in the path. No native phone app. READ (README, security, releases).

**Extension model.** A plugin marketplace (install, update, enable, configure) with a plugin SDK and registry; plugin kinds seen: connections (git hosts, trackers, Slack), visibility (cost, provider usage), workflow helpers (tags, notes, voice, prompt history) and plugin executors. MCP servers per agent profile. Agent-authored "canvases" (small web apps) are on by default and run with the viewing user's session authority, which the security page itself flags. The marketplace listing is stated not to be a security review. READ (site, security).

**Security posture.** READ (security).

- Authentication is opt-in. With it off, anyone who can reach the port is the administrator. The UI is not a tenant boundary.
- Conflict: the security page says the external MCP endpoint has no kandev authentication; the site says external MCP needs a personal access token. Both READ; not reconciled.
- Secrets are encrypted in the database with a key file next to it; using a shared secret equals being able to read it; each release of a secret to a run is recorded.
- A worktree isolates files only, not the account, credentials, processes or network. The docs advise leaving approval and sandbox bypasses off unless the executor is disposable.
- Stated limits: an agent that can reach the HTTP API can try the same profile edits as the UI; no complete audit log.
- Which permission mode kandev passes to each CLI by default is not stated in the pages read. UNVERIFIED.

**Beyond ikeTerm's goal.** About 22 CLIs through ACP; Kubernetes and Docker executors; a web client; automations with webhook filters and per-pull-request task reuse; a closed pull-request loop with a round cap; a plugin marketplace already live.

**ikeTerm's goal beyond kandev.** A host that needs no server process the user must protect (kandev with authentication off treats network reach as administrator); a recorded decider per approval (kandev records the actor kind on a step move, and has no full audit log); approval before a triggered run; a terminal grid as the first surface.

**What is shipped and what is behind a flag.** READ ([feature status](https://kandev.ai/docs/feature-status), which describes the main branch and says released builds can lag).

- Supported with no flag: board, workspaces, workflows with events and human gates, parallel named sessions, one level of subtasks, YAML import and export, changes and review, local and worktree executors, the plugin system (plugins run with backend privileges), the external MCP endpoint.
- Limited: automations (manual, schedule, webhook, pull request opened or merged). The page itself says a fixed cron expression with a time zone does not honour the zone and some expressions may never fire. Also limited: SSH executor (public-key only, no isolation against a hostile user), multi-repository tasks, tracker integrations.
- In progress, off in production builds: Office mode (teams, routines, budgets), the workspace coordinator, push and CI triggers.
- Experimental, off by default: authentication, team roles, organizations. Canvases are experimental and on by default.
- Usage history and cost: off by default (see observability).
- So kandev's shipped core is board + gated workflow + sessions + review. Its "agent organization" and its cost and budget features are not in a default production build today.

**What runs when the UI closes.** READ ([desktop app](https://kandev.ai/docs/desktop-app)). The desktop shell starts the bundled server on loopback and owns it. Closing the main window or quitting stops that backend; the page says there is no tray mode, no background mode and no autostart. Persistence needs the command-line server or the user service (or Docker), with a browser as the client. So the desktop app alone does not give execution independent of the UI.

### 1.2 Paseo (`getpaseo/paseo`)

Sources, all READ on 2026-12-10:
[README](https://github.com/getpaseo/paseo),
[LICENSE](https://raw.githubusercontent.com/getpaseo/paseo/main/LICENSE),
[releases](https://github.com/getpaseo/paseo/releases),
[site](https://paseo.sh),
[security](https://paseo.sh/docs/security),
[MCP reference](https://paseo.sh/docs/mcp),
[Hub](https://paseo.sh/docs/hub).

**Goal and user.** One environment to run many coding agents in parallel on machines the user owns, and to steer them from desk or phone. Aimed at the individual developer; a team layer (Hub) sits on top. The site says one person maintains it, with no company and no investors, funded by sponsors and by Hub. READ (README, site).

**Form.** A daemon plus clients: desktop (Electron), native iOS and Android apps that the vendor says match the desktop feature for feature, a web app, a CLI, a Docker image and a TypeScript client SDK. READ (README, site). The exact desktop operating-system list was not on the pages read (a Mac download is shown; Linux installers are named in the security page). UNVERIFIED for Windows.

**Licence, price, cadence, traction.** Apache-2.0, copyright held by one named person; the only addition is a note that third-party parts keep their own licences. This settles the sweep's "not a standard licence" note. Free; the hosted Hub has a free account with no card; paid tiers are not stated. v0.20.3 on 2026-12-09; eight releases between 12-03 and 12-09, so several per week. 27.6k stars, 3.4k forks. READ (LICENSE, releases, README, Hub).

**Architecture.** READ (README, security, MCP reference).

- The daemon is a local server that starts and supervises agent processes and offers a WebSocket API and an MCP server. The desktop app bundles and starts it; on a server it runs headless from the CLI. State lives in a home folder (config file, key pair; chat history is stored on the host since v0.19.0).
- Whether the bundled daemon keeps running after the desktop window closes is not stated in the pages read. UNVERIFIED. Queued messages survive app reloads, device changes and daemon restarts (v0.19.0).
- Default bind is loopback, port fixed; a Unix socket is an option. No password by default: whoever reaches the address can connect. The docs say never to bind all interfaces without a password. The Docker image binds all interfaces inside the container.
- Remote access, three ways: direct (LAN, own VPN or tunnel; unencrypted unless the VPN or a proxy encrypts), or the vendor's relay. The relay is off on new installs and is asked for at pairing. The daemon connects outbound; traffic is end-to-end encrypted with a Noise handshake against the daemon's long-lived key; the pairing link carries the daemon's public key in the URL fragment so the web host does not see it. The relay sees addresses, timing, sizes and session ids. The relay's code is public.
- Several hosts (daemons) can be attached to one client.

**Agent CLIs and how they are driven.** Own integrations for Claude Code, Codex, OpenCode, Pi and a few others; Cursor, Copilot, Gemini CLI and about 35 more through ACP. The site states that Paseo runs the providers as installed, does not change their behaviour, does not extract tokens and never calls inference APIs itself. Provider credentials stay where each CLI keeps them. A user can switch provider in the middle of a chat and keep the conversation (v0.19.0). READ (README, site, security, releases).

**Object model.** Host (a daemon machine); workspace (a local folder or a worktree-isolated checkout, created from a base, a branch or a pull request); agent (provider and model, working folder, prompt, mode, parent); terminal; schedule; heartbeat; profile (a saved set of mode, thinking level and features, with notes that a delegating agent is told to read); plugin. No task or issue object and no board. Hub adds trigger, run and team history. READ (MCP reference, Hub).

**Assignment and delegation.**

- The user starts agents by hand, from the CLI or from the phone.
- Any agent can call the daemon's tools to create another agent (any provider), prompt it, read its status and a curated activity summary, cancel, archive or kill it, and create workspaces. A child made without a workspace is a subagent in the caller's workspace; with a workspace it runs elsewhere and still belongs to its parent. The docs put it as: the workspace decides where work happens, parentage decides who owns it.
- A parent gets finish, error and permission notifications for its children by default. Agent-to-agent messages steer a running turn or queue behind it.
- The tool list includes listing pending permission requests and responding to one. Whose requests an agent may answer (its children's only, or any) is not stated on the page. UNVERIFIED scope. The release notes of v0.20.2 say agents in supervised modes may create other agents but may not raise their own permissions.
- Packaged skills: hand work to another agent, ask one agent for a second opinion, ask two contrasting agents for a root-cause analysis and a plan.
- No depth limit is documented. The docs say the tool policy is not a security boundary for an agent that has a shell.

**Board and views.** Workspaces grouped by state (working, ready for review, done), pinned items and history; a command centre; split panes with editor, terminals, diff, pull request and a built-in browser. No task board. READ (site, README).

**Approval and review: who decides.** Approval cards show the server and tool name of a tool call (v0.20.3). Clients on any device can answer; plugins can answer permissions; agents have a tool that responds to a pending permission (scope not stated). The default mode agents start in is not stated on the pages read. UNVERIFIED. No workflow gates, no plan approval object. Review is the diff and pull-request view.

**Observability.** Activity timeline per agent; usage balances per provider account can be pinned (v0.20.3); Hub shows recent runs and events that did not route. Cost per run in money, an audit log and CI status are not mentioned.

**Triggers and schedules.** In the daemon: schedules (cron; a new agent per run; pause, resume, logs, run once) and heartbeats (a recurring prompt into the current agent). Both can be created by agents through the tools. In Hub (a separate layer, hosted by the vendor or self-hosted with an embedded database): triggers from GitHub, Linear, Slack, Discord, schedules and webhooks. A trigger is one YAML file in the repo that names the event, the allowed senders, the target daemon, the working folder, the agent settings, the prompt and the reply limits; it is deployed from the CLI. The security page notes that push access to those files controls what Hub can run on the user's machines. No approval before a triggered run is described.

**Phone, chat, remote.** Native phone apps with the full client; voice dictation and a hands-free mode (local speech by default); Slack and Discord through Hub; running workspace services can be shared at a public URL through tunnels (v0.19.0).

**Extension model.** Plugins are installed once on the daemon and appear in every client: screens, sidebar items, panels, commands, themes, new agent providers, and hooks on the agent lifecycle (change configuration, environment and MCP servers, answer permissions, follow up at turn end). A registry lists about 860 community plugins, with scorecards and an approval prompt at install (v0.19.0). The README warns that a plugin has access to the daemon machine and to connected clients. No sandbox for plugins is described.

**Security posture.** No telemetry and no account (stated). No password by default on loopback. Relay end-to-end encrypted and off by default. No agent sandbox; agents run as the user. Plugins are fully trusted code. Agent tools are on by default behind one switch (v0.19.0). Hub self-hosting or hosting adds a server that can start agents on the user's daemons.

**Beyond ikeTerm's goal.** Native phone apps at parity; an encrypted relay with no open port; about 40 CLIs; plugins that add UI to every client; agents that schedule themselves; provider switch inside one conversation; voice.

**ikeTerm's goal beyond Paseo.** A task board and task object; workflows with stages and gates; approval with a recorded decider; a rule that only a person, or a stated policy, answers a permission prompt; sandboxed extensions.

**Open notes.** Whether the desktop-bundled daemon survives closing the window; default permission mode; Windows desktop build; Hub paid tiers.

### 1.3 T3 Code (`pingdotgg/t3code`)

Sources, all READ on 2026-12-10:
[README](https://github.com/pingdotgg/t3code),
[releases](https://github.com/pingdotgg/t3code/releases) (first 100,000 characters of about 152,000),
[site](https://t3.codes),
[architecture](https://raw.githubusercontent.com/pingdotgg/t3code/main/docs/internals/01_architecture.md),
[permission modes](https://raw.githubusercontent.com/pingdotgg/t3code/main/docs/user/permission-modes.md),
[remote access](https://raw.githubusercontent.com/pingdotgg/t3code/main/docs/user/remote-access.md),
[outside agents](https://raw.githubusercontent.com/pingdotgg/t3code/main/docs/user/outside-agents.md),
[workflows](https://raw.githubusercontent.com/pingdotgg/t3code/main/docs/user/workflows.md).

**Goal and user.** An open-source control layer for the coding agents a developer is already signed in to: one server on the user's machine, the same threads on every client, approvals from the phone. The makers say they sell nothing in it and do not resell tokens. Target: individual developers; the site claims over 500,000 of them. READ (README, site).

**Form.** Desktop app for macOS, Windows and Linux; a hosted web client; iOS and Android apps in the stores; a `t3` command that runs the server. READ (README).

**Licence, price, cadence, traction.** MIT for the source; the trademark and branding are excluded and forks must rebrand. Free. The vendor relay needs an account: free for up to 3 host machines, more (10 or 100) with a paid plan of the vendor's separate chat product. Stable v0.1.15 on 2026-12-08; nightlies several times a day, each with dozens of changes from 12 to 25 contributors. 94.4k stars, 16.1k forks, 1.7k open issues, 2.9k open pull requests. READ (README, releases, remote access).

**Architecture.** READ (architecture, remote access).

- The server owns provider processes, terminals, git, checkpoints, durable state and project files. The desktop app bundles a server and its own window is held to the same boundary as any other client.
- Event-sourced core: an orchestrator serialises commands and decides events without doing input or output; one transaction commits events, the read models, a command receipt and an outbox of side effects; a worker runs the side effects after commit and reports back as new commands. An acknowledged command means the intent is stored, not that the work is done. The event log keeps a bounded replay window; the stored read models are the source of truth. On recovery, effects tied to a lost provider process are retired, not replayed.
- Checkpoints are hidden git refs, so a snapshot per turn never adds commits to the user's branch; a revert is refused before touching files if the provider cannot roll its conversation back.
- Closing the last desktop window stops the desktop's local server. For unattended work the docs point to a background service started from the command line. So, as with kandev, persistence is a server install, not the desktop app.
- Remote: LAN, Tailscale HTTPS, SSH environments (the desktop installs a runtime on the remote host and forwards ports), a public URL, or the vendor relay. A host can have several routes and the client picks the fastest. The relay's encryption and what it can see are not described on the page read. UNVERIFIED.
- Pairing by one-time link or QR code; sessions expire after 30 days unused; pairing tokens can carry scopes (read orchestration, write files, operate terminals).
- The database engine and bind address are not stated on the pages read.

**Agent CLIs and how they are driven.** Claude Code, Codex, OpenCode, Grok Build, Antigravity, Kiro, Pi and others, plus any ACP agent from the registry. Provider protocols sit behind adapter packages; orchestration and clients read capabilities, never provider names. Models can be changed inside a thread. READ (README, architecture).

**Object model.** Environment (a server on a machine), project, thread (with optional worktree), turn or run, checkpoint, subagent, thread group (beta), workflow definition and workflow run (Labs), scheduled task, pairing session with scopes. No task or issue object and no board. READ.

**Assignment and delegation.**

- The user starts a thread. Agents running inside the product have tools to delegate a task and to create threads; a caption on the site shows subagents of several providers in one thread, and a recent nightly adds a side panel that shows running subagents, their relations and their conversations. How the delegate tool chooses a provider is not described. Partly UNVERIFIED.
- Outside agents (any MCP client with OAuth) can list, launch, message, wait on and read threads, and subscribe to events (turns, approvals, pull-request watch, workflows) by polling, streaming or webhook. Their sign-in is capped at a permission level, from read-only up to the server's maximum mode.

**Workflows (Labs, off until enabled).** A workflow is a durable TypeScript script in a watched folder. It chains agent steps (each a real thread, with its own workspace, permission mode and typed result), code steps, child workflows, waits and questions to a person. Each finished step is checkpointed, so a server restart resumes the run. Triggers: manual, interval or daily schedule, webhook with a secret path, new issue or pull request (polled about once a minute). Concurrency caps per workflow and named pools that also act as locks. A question to a person records who answered and when; questions collect in one attention list and can be answered from the CLI. Failed code steps retry on a backoff; failed agent steps pause for a person. Versions run side by side so unfinished runs keep their old definition. A start key deduplicates runs. READ (workflows).

**Board and views.** A thread list grouped by project and machine; pinned groups; pop-out thread windows; a workflows page with an attention list and a run list. No board. READ (releases, workflows).

**Approval and review: who decides.** Four permission modes per thread: ask for everything, auto-accept edits, provider-judged automatic, and full access. **Full access is the default for new threads**; the page says so itself. Projects can override it and a managed policy can cap the modes. The user answers prompts; a subagent's request appears in the parent conversation with the subagent's name. For registry ACP agents the product answers by the selected mode. Below full access, a push that would run local git hooks always asks, naming the hooks, and the answer cannot be remembered. READ (permission modes).

**Observability.** Thread timeline, subagent panel, per-turn checkpoints with rewind, inline diff review, one-step commit, push and pull request (draft, stacked, amended), workflow run history with steps and their threads, links from an issue or pull request to the runs that touched it. Cost or token views are not mentioned on the pages read.

**Triggers and schedules.** Scheduled tasks (one prompt on a timer or webhook) and workflow triggers (above). Runs advance only while the server that started them is online.

**Phone, chat, remote.** Native phone apps; alerts when a background task needs input; no chat-app bot of its own on the pages read (events can feed a bot through MCP events).

**Extension model.** No plugin system for users on the pages read; the stated path is to fork and restyle. Skills of the underlying agents are surfaced. Workflows are code. Outside agents over MCP are the integration surface.

**Security posture.** Default is full access. Scoped pairing tokens and OAuth with permission ceilings are the strongest part. Sandbox only where the provider has one. Telemetry is not stated on the pages read. A security policy file exists and was not opened.

**Beyond ikeTerm's goal.** Store-distributed phone apps; a relay with accounts; an event-sourced server with transactional outbox already at scale; durable code workflows with typed step results; scoped access for outside agents; many providers.

**ikeTerm's goal beyond T3 Code.** A task board and task object; an agent organization; approval as the default; a host that outlives the desktop window without a second install; visual workflow definition; a tracker monitor; bots in chat apps.

### 1.4 Maestro (`RunMaestro/Maestro`)

Sources, all READ on 2026-12-10:
[README](https://github.com/RunMaestro/Maestro),
[releases](https://github.com/RunMaestro/Maestro/releases),
[docs index](https://docs.runmaestro.ai/llms.txt),
[Auto Run and playbooks](https://docs.runmaestro.ai/autorun-playbooks),
[Cue](https://docs.runmaestro.ai/maestro-cue.md),
[remote control](https://docs.runmaestro.ai/remote-control.md),
[federation](https://docs.runmaestro.ai/federation.md),
[Pianola](https://docs.runmaestro.ai/pianola.md),
[provider notes](https://docs.runmaestro.ai/provider-notes.md),
[Encore features and plugins](https://docs.runmaestro.ai/encore-features.md).
The pricing page of the site was not opened; no price appears on any page read.

**Goal and user.** A keyboard-first desktop command centre for one power user who runs a fleet of agents over several projects, with long unattended runs driven by written specifications. READ (README).

**Form.** Desktop app (Electron) for macOS, Windows and Linux; a built-in web interface for phone and browser; a command-line tool that runs playbooks headless and can run a headless host; a Node library; a "Lite" start mode of the same app that only attaches to another machine's instance. READ (README, remote control, docs index).

**Licence, price, cadence, traction.** AGPL-3.0. No price stated. Stable v1.0.4 on 2026-11-21; release candidates of 1.1 on 11-21, 11-25 and 11-30; stable releases about every two to four weeks since 1.0.1 on 10-20. 3.7k stars, 396 forks. READ (README, releases).

**Architecture.** READ (remote control, federation, Auto Run, provider notes).

- A desktop app with no separate daemon on the local machine. The remote-control page says the host with its owning window must stay running; quitting the host ends everything. Minimised is fine.
- Agents are not kept as live interactive processes: by default the app starts a new agent process per message in the CLI's batch mode and resumes the provider's session by id. This is why the README calls it a pass-through: the user's provider configuration, MCP servers, skills and login apply unchanged. Codex now uses its app-server transport for live reasoning and mid-turn steering, with fallback to batch.
- Persistence comes from "Federation": the user turns an SSH remote agent into a hosted one. A headless host process on the remote machine (installed into the SSH user's home without sudo; a systemd user service or a LaunchAgent that also prevents sleep while work is in flight) runs turns, the queue, Auto Run and Cue. The laptop becomes a mirror. A move carries the tabs, transcripts and provider session ids, so the next turn continues the same conversation; secrets stay on the laptop unless the user opts in; it can be undone. Off by default since 1.1.3-RC. Stated limits: the queue lives in the host's memory and is lost on restart; worktrees are not supported for hosted agents; no phone control of hosted agents.
- A plain SSH agent stops when the laptop sleeps.
- The web interface listens on loopback until the user turns remote access on, then on all interfaces on a random port. Options: LAN or Tailscale with discovery, a six-digit code and approval on the host; an SSH tunnel; a quick tunnel through a third-party tunnelling service with no account. No vendor relay of Maestro's own.
- Data: local files and SQLite (a usage index; the remote host installs a SQLite module). Exact paths are on a configuration page that was not opened.

**Agent CLIs and how they are driven.** Claude Code, Codex, OpenCode and Factory Droid as supported; Copilot CLI, Grok CLI, Qwen, Pi and others in beta. One adapter per CLI using each CLI's own headless flags; ACP only for Grok's standard mode. No SDK. An agent can switch between Claude Code and Codex and keep its conversation (1.1.0-RC). Several accounts of one provider can run side by side to spread quota. READ (provider notes, releases, docs index).

**Object model.** Agent (a named workspace bound to a folder and provider, with AI tabs and terminal tabs), group, session (provider sessions are discovered and imported, including ones from before the install), Auto Run document (a Markdown checklist), playbook (a saved set of documents, order and options), Cue subscription and pipeline, worktree sub-agent, group chat with a moderator, history entry, plugin. No task or issue object and no board: the checklist item in a Markdown file is the unit of work. READ.

**Assignment and delegation.**

- Auto Run, specification mode: the runner takes unchecked items top to bottom, one fresh session per item (or one per document), ticks them, and logs each as a history entry with the session id and a summary. Options: loop over the documents; work on a copy so the original stays a template and the copies are the record; send the whole run to a new worktree and open a pull request at the end; a marker in the document that pauses the run until the person confirms; a halt marker the agent can write; a per-item model marker.
- Auto Run, goal mode: each iteration starts a fresh agent that makes one step, reports progress from 0 to 100 and exits. It stops when complete, when the agent declares a deadlock, at the iteration limit, or after three iterations with no progress.
- Stall rules: a document is dropped after three runs that tick nothing; errors resume automatically after 5 minutes up to 5 times; a quota limit is rechecked every 2 hours for up to 7 days; an overloaded provider gets the same prompt again with backoff.
- Agent to agent: a mention of another agent runs a one-turn background consult and streams back an attributed answer; wording decides between consult, hand-off or parallel (1.0.1). A group chat has a moderator agent that routes the question, follows up on thin answers and returns a synthesis; since 1.1.3-RC the moderator plans a multi-step request into numbered stages and nothing runs until the user starts it. An agent can dispatch work to another agent through the CLI.
- Pianola (optional, off by default): a manager agent that watches agents the user chose, detects ones waiting on a prompt, and answers only from rules the user wrote; anything high-risk, unmatched or read with low confidence goes to the user. It never invents an answer. It can also run a saved task plan and dispatch each task when its dependencies finish.

**Board and views.** Agent list with status, tabs, group view, a pipeline graph for Cue, a usage dashboard, a unified timeline over all agents with generated synopses, a document graph. No task board. READ (docs index, README).

**Approval and review: who decides.** READ (provider notes, Pianola).

- Three launch modes per agent: standard, full access, read-only (plan). In standard mode for Claude Code a permission relay turns tool approvals and the agent's questions into in-app prompts. Full access passes the CLI's skip-permissions flag. The TUI-wrapper path runs Claude Code with permissions bypassed unless read-only. Over SSH, standard mode does not work for Claude Code: only full access or read-only. OpenCode's batch command approves everything. So remote work over SSH, and the terminal-wrapper path, run Claude Code with permissions off or read-only. Which mode Auto Run and Cue runs use is not stated on the pages read; that long unattended runs depend on bypass is an inference. UNVERIFIED.
- Which mode is the default for a new agent is not stated on the pages read. UNVERIFIED.
- Pianola records every decision before it acts: what was asked, the classification, the rule matched, what was sent, the outcome. This is the only decider record in the product.
- Review: diff viewer with line comments sent to the agent as one batch (1.0.4); the same for any open file.

**Observability.** History per agent (Auto Run, Cue and user entries), a cross-agent timeline, a usage dashboard (time ranges, agent comparison, user against Auto Run share, CSV export, tokens per second), real-time tokens and cost per session and in total where the CLI reports cost (full for Claude Code, tokens only for Codex and others), a Cue activity log (payload, exit code, output; bounded window) and pipeline health. Pull-request creation from worktrees; CI status not mentioned.

**Triggers and schedules.** Cue (on by default): a YAML file per agent in the project, hot-reloaded. Events: app start, interval, time of day, one-shot, file changed, another agent finished, unchecked tasks found, GitHub pull request, issue or label (through the host's own authenticated CLI), CLI trigger, and the user leaving or returning to the machine. A subscription sends a templated prompt to an agent in a new session; pipelines chain agents on completion, fan out and fan in, filter on payload, include shell command steps, and cap concurrency with a queue. It runs inside the desktop app, or on a headless Linux host. No approval before a triggered run is described.

**Phone, chat, remote.** The web interface is the full app in a phone layout: read, prompt, Auto Run, settings. Approving a tool request from the phone is not described. No chat-app bot. Text-to-speech notices.

**Extension model.** Optional features ship as first-party plugins in one catalogue, each with a visible list of the capabilities it may use, hidden completely when off. Community plugins exist, are off until the user enables third-party loading, and have a development guide; no sandbox is described. A playbook exchange shares playbooks; Cue pipelines and agents export as bundles with skills, MCP servers and memory. Custom slash commands with template variables. READ (Encore features, docs index).

**Security posture.** Token in the URL is the only credential of the web interface by default; LAN traffic is plain HTTP; the docs say anyone with the URL has full control including terminals. An optional login adds accounts with no roles. Federation trusts SSH: anyone who can log in as that user drives every hosted agent. SSH and terminal-wrapper runs bypass permissions (above). An optional feature records what the user reads and types for agent recall, stored locally, off by default. Telemetry is not mentioned.

**Beyond ikeTerm's goal.** Specification documents as the execution queue with a fresh context per item; goal mode with stall detection; presence and file-change triggers; quota-aware resume; moving a live agent to a remote host and back with its conversation; a rule-based manager that answers prompts with a decision log; several accounts per provider; a playbook exchange.

**ikeTerm's goal beyond Maestro.** A host that outlives the window on the local machine; a task object and board; workflows with gates as an engine, where Maestro has Markdown markers; approvals that work over SSH without bypassing permissions; worktrees on remote hosts.

### 1.5 Agent Teams AI (`777genius/agent-teams-ai`)

Sources, all READ on 2026-12-10:
[README](https://github.com/777genius/agent-teams-ai),
[releases](https://github.com/777genius/agent-teams-ai/releases),
[site](https://agentteams.live),
[docs home](https://docs.agentteams.live/),
[concepts](https://docs.agentteams.live/reference/concepts),
[agent workflow](https://docs.agentteams.live/guide/agent-workflow),
[review and approve](https://docs.agentteams.live/guide/review-and-approve),
[organizations README](https://raw.githubusercontent.com/777genius/agent-teams-ai/main/src/features/organizations/README.md).
This replaces the directory-page line in the sibling file (2.18).

**Goal and user.** The user is the manager: sets a goal, forms teams with roles, and a lead agent per team turns the goal into tasks, delegates, and reports results, blockers and decisions back. Aimed at one person; templates also cover non-coding work. READ (README, site).

**Form.** Desktop app (Electron) for macOS (both chip families), Windows (x64 and ARM64) and Linux (four package formats). A web version is in development. No phone app (phone and voice are in the vision section only). A standalone HTTP dashboard exists for trusted networks, with no authentication of its own. READ (README).

**Licence, price, cadence, traction.** AGPL-3.0 with a contributor agreement that lets the owner sublicense contributions, including commercially. Free, no account, no paid tier; a sponsor is named; shared sign-in for two sister products is being prepared. v2.19.0 on 2026-11-25; before that 11-11, 11-05, 10-27, 10-09: about two releases a month. 2.6k stars, 420 forks. READ (README, releases, site).

**Architecture.** READ (README, concepts) unless marked.

- Local-first: teams, tasks, inboxes and project data are files managed by the app; no vendor backend stores code. The organization map is one JSON file in the app's data folder. Claude Code projects on the machine are discovered and imported.
- Each teammate is an app-managed process of a runtime (Claude Code, Codex or OpenCode; a bundled multi-model runtime reaches many other providers and local models). tmux panes are an optional debug backend.
- Messages are durable local inbox files per participant. A teammate reads its inbox between turns; the app relays the lead's inbox into the lead's runtime. Delivery depends on the runtime being alive for its next turn.
- What runs when the window closes: not stated on any page read. No daemon is described. Cloud-hosted teams that run all day are a roadmap item. UNVERIFIED; treat as desktop-bound.
- Whether it rides on Claude Code's own team feature is not stated; environment variables with "teammate mode" names hint at it. UNVERIFIED.
- No remote hosts or SSH on the pages read.

**Agent CLIs and how they are driven.** Claude Code, Codex and OpenCode are detected and launched as processes (OpenCode installs are managed in the app); Cursor, Copilot, Kiro and several model vendors connect from the interface; local model servers work through compatible endpoints. Runtime and model are chosen per teammate, so one team can mix them. A free model with no sign-up is included. The exact driving protocol is not described. READ (README, site).

**Object model.** READ (concepts, agent workflow, organizations README).

- Organization: a free tree of containers and team references. Departments, squads and leads are labels the user writes, not fixed types. The hierarchy does not limit who may message whom.
- Team: a named set of agents bound to one project path, with a lead, teammates, runtime settings, prompts, inboxes, tasks and launch state. Up to 30 agents. A team can be reused across projects with separate histories. Solo mode is a team of one.
- Task: the durable unit of work: id, owner, description, comments, logs, attachments, links and blockers, folders, reviewable changes.
- Two independent state axes on a task: work status (pending, in progress, completed) and review state (none, in review, needs fix, approved).
- Message: direct message, group chat, task comment, team-addressed message. Schedule. Budget. Template.

**Assignment and delegation.**

- The user briefs the lead in plain language; the lead creates tasks, assigns or redirects owners, tracks blockers and asks for review. The owner posts a plan comment, works, posts a result comment and marks the task complete. Agents change task state through board tools.
- How the team communicates and what must be reported upward is written in the team brief; escalation is a convention of the brief plus an attention marker, not an engine rule.
- Across teams: a message addressed to a team reaches its lead; tasks can link across teams; declared relations between teams (for example "depends on") are stored. No loop limit or rate limit on cross-team messages is described.
- Stalled agents get guarded, rate-limited nudges and there is automatic resume after a Claude rate limit (README); the workflow guide describes a manual resume action.

**Board and views.** A five-column Kanban that agents update themselves; a live tasks table; a graph of messages and assignments; an organization map with status; an attention page across all teams; task detail with logs and timeline; a messenger; per-agent CPU and memory history; a live list of processes and URLs the agents started. READ (README, releases).

**Approval and review: who decides.**

- Completion and approval are separate decisions. Review is task-scoped: the lead or a reviewer (which can be an agent role) marks approved; the user can accept, reject or comment per file and per hunk and undo a decision.
- Tool actions: agents either run autonomously or the user approves supported tool actions one by one, with notifications; preferences are per team. An "autonomy level" exists; the levels and the default are not listed on the pages read. UNVERIFIED default.
- A trust notice per project is shown before launch.
- No record of who approved is described beyond the task timeline (status changes, comments, commands).

**Observability.** Logs, tool calls and messages isolated per task; token analytics by team, agent, task, project, model, runtime, session and run, with trends and a forecast; costs are labelled estimates; context-window share by category; monthly token or cost budgets (global, per team, per project) with alerts at set thresholds and hard caps for scheduled runs; diffs per task; built-in git and optional worktree per teammate. Pull-request and CI views are not mentioned.

**Triggers and schedules.** Schedules for one agent or a whole team, recurring with time zones, a preview of upcoming runs, run history, optional link to a board task, a budget cap per run (since v2.18.7). Event triggers from trackers or webhooks are not described.

**Phone, chat, remote.** Outbound only: notifications routed per event to Telegram, Discord, Slack, Teams, Google Chat or a webhook (v2.19.0). No inbound command from chat and no phone client.

**Extension model.** A built-in MCP server lets an outside Claude Code or Codex session join the running app; existing skills, rules, MCP servers and agent folders are imported and stay usable; team templates and themes import and export; a plugin system is on the roadmap.

**Security posture.** Writes are confined to the selected project root; path traversal and credential files are blocked; handlers validate inputs; secrets are kept out of launch diagnostics. The HTTP dashboard has no authentication. No sandbox. Telemetry is not mentioned.

**Beyond ikeTerm's goal.** A working organization tree with cross-team messaging; work status and review status as two axes on one task; budgets with hard caps per scheduled run; token analytics on eight dimensions; mixed runtimes and local models in one team; hunk-level accept and reject.

**ikeTerm's goal beyond Agent Teams AI.** Execution that outlives the window; remote hosts; a workflow engine with stages and gates (here the process is prose in a brief); delegation records with scope, budget and output contract; inbound bots; an approval decider record.

### 1.6 Intent (`intent-hq/intent`; formerly "Intent by Augment")

Sources, all READ on 2026-12-10:
[README](https://github.com/intent-hq/intent),
[LICENSE](https://raw.githubusercontent.com/intent-hq/intent/main/LICENSE),
[NOTICE](https://raw.githubusercontent.com/intent-hq/intent/main/NOTICE),
[site](https://intentapp.dev),
[docs](https://intentapp.dev/docs),
[updates](https://intentapp.dev/updates),
[architecture](https://raw.githubusercontent.com/intent-hq/intent/main/docs/ARCHITECTURE.md) (first 100,000 characters of about 178,000),
[Augment's post](https://www.augmentcode.com/blog/intent-a-workspace-for-agent-orchestration).

**One product or two: settled as one lineage.** The repository's NOTICE file says the project originated as "Intent by Augment" and keeps that lineage and branding; its copyright line names "The Intent Authors". Augment's own post (2026-02-10, last updated 2026-06-18) gives `intentapp.dev` as the download. So `intent-hq/intent` is the same product, now published as an Apache-2.0 project under its own organisation. What is **not** stated on any page read: who employs the authors now, whether Augment still funds or governs it, and when the hand-over happened. The current site and docs name no company; Augment appears only as one provider among ten. The footer of Augment's post carries a copyright line of a different company; the page does not explain it. UNVERIFIED ownership.

**What changed between the two descriptions.** Augment's post describes a coordinator that proposes a spec, implementers that run in waves and a verifier that checks against the spec, with Augment's own agent recommended, its credits billed, and macOS only. The current docs describe named specialists (Developer, Product Manager, Maintainer, PR Reviewer, UI Designer, Vulnerability Scanner) with the Developer as the main role since 2026-11-11, any provider, no credits, and three desktop systems. The site's demo still shows implementer and verifier agents.

**Goal and user.** A workspace where specialist agents plan in a shared living spec and then build in parallel across the user's machines; the person sets direction and reviews. Individuals first; shared workspaces with two roles (participant, manager) since 2026-11-25. READ (README, site, updates).

**Form.** Desktop app (Electron) for macOS, Windows and Linux per the README; the site shows only a macOS download. A web app the user can host. An iPhone and iPad app in the store (its source is private). A daemon that can run alone on a server. READ.

**Licence, price, cadence, traction.** Apache-2.0. Free; the user brings subscriptions or keys; no credits; the product does not proxy or resell model access. Desktop v2.412.3 (latest, undated on the page), v2.385.2 on 2026-11-25, v2.357.2 on 11-19, v2.310.5 on 11-11, v2.264.2 on 11-03: about weekly. Mobile v1.1.10 on 11-29. 502 stars, 43 forks. The public repository is a read-only snapshot mirror of submodules; outside pull requests are deferred; the daemon's source repository is implied not to be public yet, with releases on a mirror. READ (README, updates).

**Architecture.** READ (README, architecture, docs).

- A Rust daemon is the single source of truth for the domain model and holds the agent runtime. Clients (desktop, phone, CLI, another agent as MCP client) are thin and speak JSON-RPC over a local socket or over TLS with a bearer token and an origin allow-list.
- State: SQLite plus a file tree; secrets in one owner-only file; an append-only event log delivered to subscribers with a sequence cursor and replay.
- The desktop app starts and supervises its own daemon. Whether that daemon outlives the app is not stated. UNVERIFIED. The daemon can be self-hosted with a supervisor that updates and restarts it; hooks and pull-request monitors survive daemon restarts.
- Each workspace is an isolated checkout on its own branch, copy-on-write where the file system allows. Per-agent sandboxes were removed in a protocol revision: agents in one workspace share the checkout, and the architecture page says an isolated path is not a security boundary.
- Other machines: the user enables remote access on a machine and adds it by host, port and token, confirming a certificate fingerprint. A workspace can be transferred between machines (notes, conversations, assets and the repository move; event history, terminals and running processes do not). Cloud sandboxes from a third party or the user's own VMs are in preview behind a labs switch. The architecture page says the planned head-and-node split is not implemented at the pinned versions.
- Phone pairing by QR code or manual token, with certificate check. A tunnel option is named for use away from home; who runs it is not stated. UNVERIFIED. The phone page states that all work runs on the user's computer.
- Idle agent processes are reaped after 10 minutes by default; a lost session is rebuilt by replaying truncated history.

**Agent CLIs and how they are driven.** ACP from the daemon: it starts provider CLIs over piped stdio and multiplexes sessions. Providers: Claude Code, Codex, Cursor, OpenCode, Grok Build, Antigravity, Pi, Factory Droid, Augment's Auggie and local models through OpenCode. Since 2026-11-25 several of them run without their CLI installed if Node.js is present. Each agent gets its own MCP bridge back to the daemon, with one tool that runs agent-written script against a workspace API in an embedded interpreter. Existing Claude Code or Codex sessions can be imported. READ (architecture, updates).

**Object model.** Workspace (repository, branch, machine, participants); living spec and notes; task (blocks inside a note, with depends-on, conflicts-with and effort fields); specialist (name, behaviour prompt, provider, model); agent and sub-agent; hook and pull-request monitor (owned by the agent that made them); provider profile; plugin. READ (docs, architecture).

**Assignment and delegation.**

- The user picks the specialist that starts a workspace. The Product Manager interviews the user and writes a spec without touching code; a second Product Manager reviews it; the user approves; a Developer builds. For small work the Developer just does it; for larger work it plans in the spec and delegates.
- Agents delegate through the bridge to any specialist, choosing model, provider and effort; a child reports to its parent, reports a blocker or asks for a discussion. Only top-level agents may ask the user a question. Agents spawning top-level agents is off by default; peer agents are off by default.
- Tasks in a note declare what they depend on and what they conflict with, which gives the planner what it needs to run them in parallel safely.
- Every bridge call is attributable to the calling agent because each agent has its own bridge address.

**Board and views.** A home with workspaces, pull requests and Linear issues; per workspace: agents, context, changes, files, browser, shell; labels, bulk actions and archive for workspaces; a strip at the top of the screen to follow workspaces and answer agents. No Kanban is described.

**Approval and review: who decides.** The spec is approved by the user before building. Tool approval is opt-in: a mode that asks before each tool use, per chat or as a default (added 2026-11-19). The docs do not state the default behaviour; that tools otherwise run unasked is an inference from the mode being opt-in. UNVERIFIED. The Maintainer specialist never merges without permission. The user answers questions and approvals inline, from the phone or from the top strip. Agents can request a secret through a hidden input, so the value does not enter the conversation. Git credential grants and denials are logged. No general audit log is described.

**Observability.** Changes view with linked pull requests; usage cards and token costs where the provider reports them; conversation goals; a PR Reviewer that leaves severity-marked inline comments and leaves fixing to another agent. Pull-request monitors wake the owning agent on comments and CI results, debounced.

**Triggers and schedules.** Agent-owned hooks and pull-request monitors; an agent can watch a command and resume when it ends, at a deadline or on matching output; the Maintainer opens a steady flow of small pull requests for bugs, dependency and security updates and failing tests; Linear issues can start workspaces. Cron-style schedules and webhooks are not mentioned on the pages read.

**Phone, chat, remote.** The phone app creates workspaces, chats, answers questions, switches model, stops replies, shows diffs, commits and pull requests, runs terminals and previews, and has lock-screen live status. No chat-app bot.

**Extension model.** Custom specialists; MCP servers globally or per workspace; plugins that give every agent their skills and MCP servers (2026-11-11); repo instruction files and skills folders are picked up; an apps SDK is in development.

**Security posture.** Local socket trust rests on the host, the user account and file permissions. Remote is TLS with a bearer token. No sandbox between agents in a workspace. Tools run unasked unless the user opts in. No product analytics or crash reports; anonymous update statistics are on by default with documented opt-outs.

**Beyond ikeTerm's goal.** A living spec as the shared plan object with a second agent reviewing it; conflict declarations between tasks; moving a workspace between machines; per-agent attribution of every tool call; agent-owned monitors that survive restarts; secret requests that bypass the transcript; a native phone app.

**ikeTerm's goal beyond Intent.** A task board; schedules and outside triggers; approval on by default with a recorded decider; a workflow engine the user defines; governance modes. Intent's process lives in specialist prompts.

### 1.7 Cezar (`open-mercato/cezar`)

Sources, all READ on 2026-12-10:
[README](https://github.com/open-mercato/cezar),
[releases](https://github.com/open-mercato/cezar/releases),
[site](https://cezar.run),
[reference](https://raw.githubusercontent.com/open-mercato/cezar/main/docs/reference.md) (first 100,000 characters of about 124,000),
[security policy](https://raw.githubusercontent.com/open-mercato/cezar/main/SECURITY.md).
The vendor cloud page (`openmercatocloud.com`) was not opened; its plans and prices are UNVERIFIED.

**Goal and user.** Queue a backlog of coding tasks, let agent CLIs work through them in parallel on a laptop or all day on the user's own server, and review draft pull requests from anywhere. For developers who already pay for agent subscriptions. READ (site, README).

**Form.** A Node server ("cockpit") with a responsive web UI, started from npm; a desktop shell in beta for macOS, Windows and Linux that installs and updates the server; an installable web app for the phone; a CLI and an HTTP API. READ.

**Licence, price, cadence, traction.** MIT. Free; no account. The vendor (a company with a separate commerce product) links a hosted sandbox with a free start; paid tiers not read. An enterprise page exists. v0.20.0 on 2026-11-15, v0.19.0 on 11-08, v0.18.0 on 10-31: weekly until mid-November; since then only desktop-shell builds (latest 11-25). About 1.2k stars, 215 forks. Only the latest minor line gets security fixes. READ (releases, README, security policy).

**Architecture.** READ (reference, README).

- No database. Per-repository state is plain files in a folder inside the repo (workflows, skills, automations, run list, event logs as line-delimited JSON, artifacts, the dispatch tree); global state is in a folder in the user's home (project registry, encrypted secrets, usage ledger, manager definitions and chats).
- The server binds to loopback with no built-in authentication: it trusts the machine. For remote use an install command puts an authenticated front in place (reverse proxy with HTTPS certificate and password login plus a system service on a Linux server, or a tunnel with basic authentication on a Mac). On a hosted cockpit the terminal is off unless enabled, the bypass mode is refused and the folder picker is confined.
- The server is the thing that runs; the browser is a client. The queue survives a restart: queued tasks are re-enqueued in order, a workflow parked at a human gate, a question, a CI wait or a subtask resumes at that node, and an interrupted agent step is continued. Scheduled starts need the server running at that time and the docs say this is not an exactly-once guarantee.
- One git worktree per task and per child task; limits on parallel runs (default 2 across all projects), active worktrees (6) and heavy commands (2); an optional memory ceiling pauses a run.
- A phone relay with QR pairing is named in the reference (it can be blocked by a setting); who runs it was not read. UNVERIFIED.

**Agent CLIs and how they are driven.** One adapter per CLI using its native machine interface: Claude Code in headless streaming JSON with an explicit tool list; Codex through its app-server; OpenCode through its local server and event stream; Cursor's agent in print mode; Pi in RPC mode; Junie and Gemini over ACP; others listed without detail. The runner is chosen by project default, per task or per workflow step. A task's runner, model or account can be switched mid-thread. The agent's environment is least-privilege by default (a short list of safe variables), with opt-in passthrough. READ (reference, site).

**Object model.** Project; task (typed text, files or an issue; own worktree; optional budget; variants that run the same task two or three times to compare); child task; workflow (YAML step list or a version-2 graph of nodes and edges, also editable in a visual builder that saves the same YAML); run with an event log; skill (a Markdown file); automation; manager (a global long-lived agent connected to projects); secret with scope and audience. READ.

**Assignment and delegation.**

- The user queues tasks; each takes a slot when one is free. A task from an issue returns a draft pull request.
- A running task can create child tasks, each in a worktree forked from the parent's branch, that report back into the parent's session. At most four children in flight; a child's budget is carved out of the parent's. A child of kind "review" judges another task's branch and returns a verdict. Headless runs never dispatch; an automation can forbid dispatch for its runs.
- "Dispatch" is also sold as a cost pattern: planning on a strong model, routine work on a cheaper one.
- Manager mode (v0.20.0): a long-lived agent the user chats with. It watches its projects on a cadence (a check that finds nothing new makes no model call), starts and steers tasks, and proposes merges and the enabling of automations, which happen only when the user approves in the chat. Its tools are fenced: read-only file tools, the manager's own CLI and read-only host CLI, writes only in its own folder. The fence is enforced on three backends; on others the prompt is the only fence, and the reference says so.

**Workflow engine.** READ (reference). This is the most complete declarative engine of the eight.

- Node kinds: start and end; loop with a maximum (every cycle must pass through one, and its counter never resets in a run); if (on diff size, files changed, paths, output, branch); fork into two to four branches and join on all or any; sub-workflow; dispatch; agent (may end its turn with a named verdict that selects the outgoing edge; no verdict gets one reminder, then fails); check (a shell command; exit code decides; the failing output, redacted and capped, is appended to the agent's prompt on retry); human gate with approve, reject and timeout edges; ask-user; git commit, push and sync with base (with a conflict edge); draft pull request, wait for CI (green, red, timeout, failed), comment, update; webhook notice.
- A reply to a human gate that is neither approve nor reject counts as an approval that carries instructions: an agent applies the instructions before the run moves on.
- Waiting nodes (gate, question, subtask, CI) hold no parallel slot.
- Templates: quick task, implement and verify, implement-review-pull-request, a review council, fix CI. A simulate mode walks a graph without running anything; a dry-run mode uses a mock agent.

**Board and views.** A task list with children nested, a workspace dashboard of what needs input or review, a live run view, variant comparison, the workflow builder, issues, usage and cost, automations as list and weekly calendar. No Kanban. READ (README).

**Approval and review: who decides.**

- For Claude Code the default is a mode that denies any tool not on the step's list without asking; the list includes the shell, unrestricted unless the step sets a shell allow-list. The reference states that Claude Code's permission prompts cannot be answered from the cockpit: there is no channel for them. So control is by allow-list ahead of time, not by a prompt at run time.
- Codex runs with full access and never asks by default; Cursor and Junie auto-approve; OpenCode prompts appear as allow or reject cards except in autonomous and headless runs, where they are refused.
- A switch that skips every permission prompt is off by default and is ignored for read-only tasks, manager turns, hosted cockpits, when the config file is tracked in git, and when running as root.
- The autonomous setting is on by default for skills and off for workflows. An autonomous run never stops to ask, skips the review gate, and in trunk-based projects lands on its own. The README's line that nothing merges on its own holds for the default, non-autonomous path.
- Human decisions are workflow nodes and manager-chat approvals. Who approved is not described as a stored field.

**Observability.** Live tokens and cost per run; usage and reported spend by project; live usage gauges for the Claude plan in the task header; opt-in fallback to another provider or account when a limit is hit; budgets on parent tasks; event logs per run; diff with notes back to the agent; draft pull requests; CI wait as a workflow node; agents can publish live HTML pages inside a task (used for an impact assessment of a pull request).

**Triggers and schedules.** Automations: a schedule, a GitHub poll, a pull-request review, or a Jira or Linear event; each match starts an ordinary task with a chosen workflow and agent; filters can be previewed; automations can be paused; a weekly calendar. Nothing runs until the user enables one; an automation created by an agent starts paused; a manager needs approval to enable one. Tracker runs get a capability limited to their own issue, and since v0.19.0 the tracker tokens are in the vault and not given to agents. Pull requests from forks are skipped unless allowed, and then their checks run without secrets. Outbound webhooks (signed) and Slack or Discord notices are opt-in. Inbound webhooks are not mentioned.

**Phone, chat, remote.** The web cockpit on a phone starts tasks, answers questions and reviews diffs; a phone layout for the manager; push can signal manager questions. Chat apps are notification targets only.

**Extension model.** Skills as Markdown files, workflows as YAML, runner per step, HTTP API and CLI, webhooks, MCP servers and hosted connectors for managers with off, read, or read and write settings. No plugin system.

**Security posture.** Loopback and no authentication locally; authenticated front for remote. No sandbox: the security policy puts actions an agent takes with granted permissions out of scope. Secrets: encrypted store with the key in the OS keychain when available; agent steps can never receive secrets (declaring one is a load error); only check commands can. Token shapes are redacted from run events by default. Telemetry is opt-in and blocked by the common do-not-track variable. The Windows installer's signing was still being set up per the README, while the site says it is signed. Not reconciled.

**Beyond ikeTerm's goal.** A graph workflow engine with verdict edges, CI-wait nodes, fork and join, loop caps and simulate mode; a manager agent with a tool fence and approval for merges; variants; restart-safe parked nodes; secrets that agents can never read; least-privilege environment; cost-aware dispatch.

**ikeTerm's goal beyond Cezar.** A runtime prompt channel for Claude Code permission requests (Cezar says it has none); a host with access control built in; an agent organization; a Kanban; inbound bots; SSH hosts driven from the desktop; a decider record.

### 1.8 Fusion (`Runfusion/Fusion`)

Sources, all READ on 2026-12-10:
[README](https://github.com/Runfusion/Fusion),
[releases](https://github.com/Runfusion/Fusion/releases),
[site](https://runfusion.ai),
[agents](https://raw.githubusercontent.com/Runfusion/Fusion/main/docs/agents.md) (first 100,000 characters of about 153,000),
[missions](https://raw.githubusercontent.com/Runfusion/Fusion/main/docs/missions.md),
[remote access](https://raw.githubusercontent.com/Runfusion/Fusion/main/docs/remote-access.md).
The sweep had only metadata for this product; this section is the first real read.

**Goal and user.** A factory for software, in the vendor's words: the user describes a task or a large mission and agents specify, plan, build, review and merge it, on the user's own hardware, across several machines. Aimed at people who want long unattended runs. The README labels it an early preview. READ (README, site).

**Form.** A daemon with a web dashboard, started from an npm package or an installer; a CLI; a desktop app (Electron) for macOS, Windows and Linux; phone apps for iOS and Android built as wrapped web apps, plus an installable web app; Docker. READ (README).

**Licence, price, cadence, traction.** MIT. No price. Built on another open project (a board for the Pi coding agent). Releases: the release marked latest is v0.77.0 on 2026-09-02; the newest pre-release is v0.78.0-beta.9 on 2026-10-23, a fix-only build. The README says it ships weekly and the site says daily, but the release page shows nothing after 10-23; the sweep read a last push on 2026-12-06 from the repository metadata. So the code moves and the published releases lag. 1.4k stars, 185 forks, about 14,500 commits. READ (releases, README).

**Architecture.** READ (README, agents, remote access).

- Packages: a core (domain model and stores), an engine (planning, execution, scheduling, workflow steps), a dashboard server, and the CLI.
- Storage: an embedded PostgreSQL that needs no setup, plus file-backed payloads; a shared external database for several projects or nodes. Older SQLite files are only migration input.
- Agents run as processes hosted inside the daemon and, per the agents page, cannot continue across its shutdown. A headless mode serves the API with no UI. What the desktop app does on close, and whether a service install exists, is not stated. UNVERIFIED.
- Several nodes: the site and README describe peers (laptop, a small always-on machine, a server, a cloud VM, a phone) that find each other on the LAN or through a cloud mesh and sync board state, settings, logs and diffs; work can be pinned to chosen nodes. The remote-access page read today describes only tunnels and tokens and no node-to-node protocol. How nodes authenticate to each other is UNVERIFIED.
- Dashboard access needs a bearer token by default (carried in the printed URL, stored in the browser); it can be switched off with a flag. Remote access is a tunnel through one of two third-party networks, started by hand; login links carry a token and can be short-lived. A "cloud link" with device pairing appears in a release note and not in the page read.

**Agent CLIs and how they are driven.** Different from the other seven: Fusion is built on the Pi agent runtime and talks to model providers itself (API keys, or a pasted sign-in code for two subscription providers). Other agents enter as runtime plugins (experimental) or through an ACP runtime named on the site. A release note mentions a setting that pins which client version of a vendor's CLI Fusion reports itself as, for subscription sign-in. Read literally, that lets the product report itself as another vendor's client. This rests on one release-note line; how it is used, and whether the provider's terms allow it, were not checked. Inference, UNVERIFIED; if true it is a continuity risk. READ (README, site, releases).

**Object model.** READ (README, agents, missions).

- Mission, milestone, slice, feature, task: five levels. A milestone carries verification text and acceptance criteria; a slice is a staged window of work that stays inactive until activated; a feature is one deliverable linked to exactly one task; completion rolls up.
- Task: an id, a generated specification file with steps, file scope and acceptance criteria, a branch and a worktree.
- Agent: a durable identity with one of six roles (triage, executor, reviewer, merger, engineer, custom), a manager it reports to (cycles rejected), instructions, a personality text, memory, model, heartbeat settings, a budget setting, capability flags, a permission policy and an assignment policy. Unassigned tasks get a short-lived worker.
- Workflow: a selectable graph of columns, gates, model "lanes" (executor, planner, validator, merger and two helper lanes) and a review policy. Workflow steps are quality gates before or after merge.
- Approval request: a durable record, deduplicated, with statuses and history. Routine, automation, node, project, imported "company" (a set of agents with reporting lines).

**Assignment and delegation.**

- A triage agent turns a plain request into the specification; a planning interview is optional. Per step the loop is plan, review, execute, review; the reviewer can ask for a revision, a rethink, or the next step. Dependent tasks run in order, independent ones in parallel.
- A task assigned to a durable agent is owned by it. An idle agent's heartbeat may claim unowned, unblocked tasks; an assignment policy can restrict an agent to explicit assignment or to none. Creating and delegating tasks is allowed only in sessions that are not executing a task; an executing session records its findings as recommendations.
- Agents have a mailbox (send, read, reports to the manager) and can answer immediately or at the next heartbeat. A heartbeat takes one concrete action and ends; it is cut off after 100 tool calls.
- Managers read their reports' evaluations and rate them from 1 to 5; each agent periodically reads its own ratings and edits its own instructions, personality or memory (on by default, every 4 hours).
- Missions: an interview produces a plan the user approves; a mission is always created stopped. With autopilot on, one slice is active at a time; features are triaged into tasks; when a task lands, a read-only judge checks the feature's assertion against a throwaway checkout of the landed commit; a behavioural assertion fails by default until a separate verification run confirms it. A failed check spawns a fix feature, up to three attempts, then the feature is blocked until a person resumes it. An inconclusive verdict blocks without a retry.

**Board and views.** Columns for triage, to do, in progress, in review and done; list; dependency graph; agents; missions; a command centre with eleven analytics tabs; mailbox with an approvals tab; workflow editor; chat; terminal; a git manager. READ (README).

**Approval and review: who decides.**

- A permission policy per agent classifies every tool call by behaviour (git write, file write or delete, command execution, network, task or agent change, review bypass, file scope) and allows, blocks or asks. Presets: unrestricted (the default), approval required, locked down. Bypassing a review asks even under the default. Creating or deleting agents asks according to a provisioning policy with trusted roles.
- A pending approval pauses the task and the agent and aborts the executing session; one approval allows exactly one execution; the request keeps its history, and provisioning decisions write audit entries. An operator decides in the dashboard or over the API.
- Planner oversight has four levels and the default is autonomous. Plan approval before work is optional. Merging: the README says tasks are squash-merged automatically when all gates pass (with a per-task manual override), and also says merge progression needs a recorded human confirmation. The two statements were not reconciled.
- Reviewers are judge-only by default and must return a machine-readable verdict (since a September beta).
- Adapters for outside CLIs keep their own permission handling outside this policy.

**Observability.** Live logs and diffs per task; tokens by model and agent, with cached, input and output split; cost in dollars and an "autonomy ratio" per the site; analytics with CSV and OpenTelemetry export; failed gates and their reasons on cards; pull-request and issue badges. CI status is not mentioned.

**Triggers and schedules.** Automations (shell commands or multi-step workflows on a schedule) and routines (agent tasks on cron, on a webhook with signature check, or by hand); issue import from GitHub by label.

**Phone, chat, remote.** Phone apps and the web app carry board, command centre, missions, agents and chat; steering a run mid-flight; question cards. No chat-app bot.

**Extension model.** Plugins with lifecycle hooks, routes, tools, runtimes and dashboard surfaces; extensions of the underlying agent runtime work as they are; skills install from a public catalogue; agent teams import from a manifest format shared with Paperclip (instructions, roles and reporting lines are imported; permissions and runtime settings are not).

**Security posture.** Token on the dashboard by default. Worktree sessions refuse paths outside the worktree. No OS sandbox. The default permission preset allows everything except review bypass. Self-editing agent instructions are on by default. Telemetry to the vendor is not stated.

**Beyond ikeTerm's goal.** The five-level mission model with assertions judged on the landed commit; a behaviour-classified action gate with single-use approvals; heartbeat agents that claim work; manager ratings feeding self-revision; model lanes; multi-node sync; OpenTelemetry export.

**ikeTerm's goal beyond Fusion.** Drives the user's own Claude Code CLI as it is (Fusion calls providers itself); agents that survive a daemon restart as a design goal; approval as default; SSH hosts; chat bots; a published, steady release line.

## 2. Capability matrix

Rows and pass rules are those of `2026-12-09-platform-and-goal.md` section 1, applied literally. "unk" = unknown from the pages read. "no" is used only where the vendor's page says so. No ikeTerm column is given: the sibling file's matrix has one, taken from the v2.1 goal document, and this run did not re-derive it.

| Row | kandev | Paseo | T3 Code | Maestro | Agent Teams AI | Intent | Cezar | Fusion |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| M1 Persistent execution | partial (server or user service yes; the desktop app stops its backend on close: no) | partial (headless daemon yes; desktop-bundled daemon after window close: unk) | partial (background service yes; desktop stops its server with the last window: no) | partial (opt-in remote host only; local needs the window: no) | unk (no daemon described) | partial (self-hosted daemon yes; desktop-owned daemon: unk) | partial (server process and system service yes, inferred from the server design; desktop shell on close: unk) | partial (daemon and headless mode; agents do not survive daemon shutdown) |
| M2 Agent operations | yes | partial (agents and workspaces by state; no task object seen) | partial (threads; no task object seen) | partial (checklist items in Markdown; no task object) | yes | partial (task blocks inside notes) | yes | yes |
| M3 Multi-agent | yes (agent creates and steers subtasks, one level; coordinator in progress) | yes (agents create and manage agents through daemon tools) | yes (delegate and thread tools; detail thin) | yes (moderated group chat, mentions, manager plugin) | yes (lead per team, cross-team) | yes (specialists delegate through the bridge) | yes (child dispatch, manager mode) | yes (roles, reporting lines, mailbox) |
| M4 Parallel worktrees | yes | yes | yes | yes | partial (optional per teammate) | yes per workspace (agents inside one workspace share the checkout) | yes | yes |
| M5 Observability | partial (session and review history; cost view off by default) | partial (activity summary, usage balances; cost unk) | partial (timeline, checkpoints, workflow run history; cost unk) | yes (history, timeline, cost and usage dashboard) | yes (per-task logs, tokens, estimated cost, budgets) | partial (changes, usage cards) | yes (run event logs, tokens, cost) | yes (logs, tokens, cost, export) |
| M6 Remote execution | yes (SSH, Docker, Kubernetes) | yes (daemon on any machine) | yes (SSH environments, server anywhere) | yes (SSH; hosted agents) | unk | yes (own machines; sandboxes in preview) | yes (server on own VPS) | yes (multi-node; protocol unk) |
| M7 Extensibility | yes (plugins, marketplace) | yes (plugins, registry) | partial (MCP for outside agents, code workflows; no plugin system seen) | yes (plugins, playbook exchange) | partial (MCP, imported skills; plugins on roadmap) | yes (plugins, specialists, MCP) | partial (skills, workflows, API; no plugin system) | yes (plugins, skills) |
| M8 Anywhere operations | yes (phone browser over VPN; Slack plugin) | yes (native phone apps; chat through Hub) | yes (native phone apps) | yes (phone web interface) | partial (outbound notices only) | yes (iOS app) | yes (phone web app) | yes (phone apps) |
| M9 Autonomous engineering | yes (schedule, webhook, pull-request events; labelled limited) | yes (schedules; Hub triggers) | yes (scheduled tasks; Labs workflow triggers) | yes (Cue) | partial (schedules only) | partial (pull-request monitors, hooks; no schedule seen) | yes (schedule, polls, tracker events) | yes (routines, automations) |
| P1 Central orchestrator | yes (workflows with steps and gates) | partial (schedules and skills; no plan or workflow object) | partial (durable workflows, Labs, off until enabled) | partial (playbooks, pipelines; no gate engine) | partial (lead agent decides turn by turn) | partial (spec plus agent delegation) | yes (graph workflow engine) | yes (workflow graph, missions) |
| P2 Execution independent of UI | partial (yes as a server; no in the desktop app) | partial (yes headless; desktop unk) | partial (yes as a service; no in the desktop app) | partial (remote host only) | unk | partial (daemon with event log; desktop lifecycle unk) | partial (yes as a server with restart-safe queue; desktop shell unk) | partial (daemon owns runs; desktop lifecycle unk) |
| P3 Three operating systems | yes | unk (Windows desktop not confirmed) | yes | yes | yes | yes per README (site shows macOS only) | yes (desktop shell in beta) | yes |
| P4 User control and approval | partial (gate steps, actor kind on moves; no full audit log; login off by default) | partial (approval cards; default mode unk; agents have a tool to answer pending requests, scope unk) | partial (default is full access; workflow questions record who answered) | partial (SSH and the terminal-wrapper path need bypass or read-only for Claude Code; optional manager plugin logs decisions) | partial (per-action approval optional; default unk) | partial (spec approval; a per-tool ask mode exists as an option, default unk) | partial (gate nodes and manager approvals; no runtime prompt channel for Claude Code) | yes (approval records with history; default preset allows everything) |

Reading the matrix: no product of the eight has a confirmed yes on M1 and P2 for its **desktop app**. kandev and T3 Code say outright that closing the desktop stops the backend; Maestro needs the window; the other five do not say (section 6). Where persistence is documented, it is a server, a service or a remote host with a browser or thin client. ikeTerm's host daemon that outlives the window is still unusual in this group.

## 3. Goal v3.0 sections: who already ships what

Section numbers are those of `docs/product-goal-v3.0.md`. "Ships" means in a default build today; a feature behind a flag or labelled experimental is named as such. Each line gives the behaviour, not the product's interface.

### Section 5: tasks (Jira-like board)

| Product | What is real | The idea |
| --- | --- | --- |
| kandev | Board, list and pipeline views; tasks with dependencies, one level of subtasks, a versioned plan document; tracker issues pulled in | The step is only the task's process position and is kept apart from the session's runtime state; a blocked task is never started by an automatic path and starts by itself when its predecessors succeed |
| Agent Teams AI | Five-column board that agents update; task with owner, blockers, comments, logs, attachments | Work status and review status are two independent fields on one task (goal 5.5 asks for this separation) |
| Fusion | Board, list, dependency graph; five-level hierarchy above the task | Each feature carries one assertion that is judged on the landed commit, so "done" is checked against the acceptance text and not against the agent's own claim |
| Cezar | Task queue with nested children, variants | The same task can run two or three times in separate worktrees and the user keeps the better diff |
| Intent | Task blocks inside notes | A task declares what it conflicts with, not only what it depends on, so the planner knows what must not run in parallel |

None of the eight has Jira's breadth (sprints, estimates, calendar, Gantt, custom issue types). Paseo, T3 Code and Maestro have no task object at all.

### Section 6: agent organization

| Product | What is real | The idea |
| --- | --- | --- |
| Agent Teams AI | Organization tree, teams with a lead, roles, cross-team messages | The tree is free structure with labels (no fixed "department" type) and does not restrict who may talk to whom; a message to a team goes to its lead; reporting rules live in the team brief |
| Fusion | Durable agents with role, manager, heartbeat, budget, permission policy, assignment policy | Agent definition includes how it gets work (auto-claim, explicit only, never) and a policy by action category; managers rate reports and agents revise themselves from the ratings |
| kandev (Office, off by default) | Agent identities with role, skills, permissions, reporting lines | Identity is separate from the execution profile: changing the CLI or model does not create a new team member |
| Intent | Named specialists with prompt, provider, model | Two specialists of the same kind check each other (one writes the spec, a second reviews it) before a person sees it |
| Cezar | Manager agents above projects | One long-lived agent per group of projects with a tool fence, separate from the workers |

Definition against instance (goal 6.2 and 6.3) is explicit only in Fusion (durable agent against short-lived worker) and kandev (identity against run).

### Section 7: orchestration

| Product | What is real | The idea |
| --- | --- | --- |
| Cezar | Child dispatch with limits; manager mode | A child's budget is carved out of the parent's; at most four in flight; a review child returns a verdict; headless runs cannot dispatch |
| kandev | Task tools for agents; autopilot children | A child in autopilot may ask only its parent, never the user; a parent may interrupt only its direct child; other messages queue |
| Paseo | Agent tools in the daemon | Where work happens (workspace) and who owns it (parent) are two separate links; the parent gets finish, error and permission notices by default |
| Intent | Delegate, report to parent, report blocker, ask for discussion | Only a top-level agent may question the user; every tool call is attributable to one agent |
| Maestro | Moderated group chat; mention to consult | A moderator plans a request into numbered stages and runs nothing until the user starts it |
| Fusion | Heartbeat agents, mailbox, missions | Only one slice of a mission is active at a time; a session that is executing a task may not create or delegate tasks |
| T3 Code | Delegate tools; Labs workflows | A workflow can call child workflows and limit concurrency with named pools that also work as locks |

### Section 8: workflow studio

| Product | What is real | The idea |
| --- | --- | --- |
| Cezar | Graph engine, visual builder that saves the same YAML, simulate mode | An agent node ends with a named verdict that picks the edge; a check node feeds its failing output into the retry; every cycle must pass a loop node with a cap; waiting nodes hold no slot; CI wait is a node with four exits |
| T3 Code (Labs) | Durable code workflows | Steps are checkpointed and typed; versions run side by side so unfinished runs keep their definition; a start key deduplicates; failed agent steps pause for a person while failed code steps retry |
| kandev | Step workflows with events, exported as YAML | A different agent profile per step; the agent's completion signal is explicitly not a human approval |
| Maestro | Cue pipelines with a graph view; playbooks | Fan-out, fan-in and chaining on "agent finished" events, with shell command nodes between agents |
| Fusion | Workflow graph with gates and model lanes | Gates before merge block; gates after merge only report |

No product of the eight shows a run-time canvas that replays a real execution with node inputs and outputs (goal 8.4, 8.5). Cezar's simulate mode and T3 Code's run page come nearest.

### Section 9: internal agent

| Product | What is real | The idea |
| --- | --- | --- |
| Cezar | Manager mode | A chat agent that watches projects on a cadence, makes no model call when nothing changed, starts and steers tasks, and can only propose merges; follow-ups from tasks land in its chat without a model turn |
| kandev (coordinator, off in production) | Workspace coordinator | It proposes cards; its right to act alone is earned from a track record and needs containment preconditions; a daily cost ceiling and a cap on automatic approvals |
| Maestro (Pianola, off by default) | Manager plugin | Answers waiting prompts only from user-written rules and records each decision first |
| kandev, Cezar, T3 Code, Paseo | Control surface for outside agents | An outside agent session can drive the product over MCP or CLI with a scoped sign-in |

None answers questions about the product's own state with structured retrieval the way goal 9.1 describes; Maestro's MCP server over its documentation is the nearest piece.

### Section 10: bots and anywhere operations

| Product | What is real | The idea |
| --- | --- | --- |
| Paseo (Hub) | Triggers from Slack, Discord, GitHub, Linear | One file per trigger names allowed senders, target machine, folder, agent settings and reply limits |
| T3 Code, Paseo, Intent, Fusion | Native or wrapped phone apps | The phone is a full client of the same server, not a notification mirror |
| T3 Code | Scoped pairing | A device token carries scopes (read orchestration, write files, operate terminals) and an outside agent's sign-in has a permission ceiling |
| Agent Teams AI, Cezar | Outbound notices to chat apps | Routing by event type to different channels |

Paseo Hub does start agents from Slack and Discord messages. None of the eight shows approving an operation from a chat app, and none names Telegram as an inbound channel. That part of goal 10 is open in this group (Kiro Crew and Orca in the sibling file have chat channels).

### Section 11: framework

| Product | What is real | The idea |
| --- | --- | --- |
| Maestro | Optional features as first-party plugins; playbook exchange; pipeline and agent bundles | Every optional feature is a plugin that is invisible when off and lists the capabilities it may use; a bundle carries an agent with its skills, MCP servers and memory |
| Paseo | Plugins on the daemon, registry with scorecards | A plugin is installed once on the host and appears in every client |
| kandev | Plugin SDK with its own version line, marketplace | The SDK is versioned apart from the app |
| Fusion | Team import from a shared manifest format | Roles and reporting lines import; permissions and runtime settings deliberately do not |
| Cezar, Intent | Skills as files; custom specialists | Existing agent definition files in the repo are discovered and reused |

Signed packages, trusted publishers and permission isolation (goal 11.3) are not shown by any of the eight; kandev, Paseo and Maestro each state that plugins are trusted code.

### Section 12: hybrid execution

| Product | What is real | The idea |
| --- | --- | --- |
| T3 Code | Event-sourced server | Events, read models, the command receipt and an outbox of side effects commit in one transaction; side effects run after commit; an acknowledged command means stored intent; effects of a lost provider process are retired, not replayed |
| kandev | Executors; recovery | A helper next to each agent journals output until the backend confirms storage; after a restart an interrupted prompt is never sent again, and without proof of identity the session stays blocked instead of starting a new conversation |
| Maestro | Move to host | A live agent moves to a remote host with its transcript and provider session id and can move back; secrets stay behind unless the user opts in |
| Intent | Workspace transfer; daemon | A workspace moves between machines with notes, conversations and repository; running processes do not move |
| Cezar | Queue | Queued work re-enqueues in order after a restart and parked nodes resume where they waited |
| Fusion | Nodes | Board state, logs and diffs sync between peers and work can be pinned to a node |

Placement by capability, cost and policy (goal 12.4) is not automated in any of the eight: the user picks the machine.

### Section 14: governance

| Product | What is real | The idea |
| --- | --- | --- |
| Fusion | Action gate | Each tool call is classified by behaviour and allowed, blocked or held; one approval permits exactly one execution; the held task and agent pause; the request keeps its history |
| kandev | Earned autonomy (coordinator: off in production builds); secret policy (shipped) | Autonomy is raised only for one action type, only after containment is proven and a track record exists, with a daily cap; each release of a secret to a run is recorded and rechecked at every start |
| Cezar | Guards on bypass; secrets | The bypass switch is ignored in defined unsafe situations (hosted, root, config in git); agents can never receive secrets; automations created by an agent start paused |
| T3 Code | Modes and policy | A managed policy caps the permission modes; a push that would run local git hooks always asks |
| Maestro | Decision log (manager plugin: off by default) | Every automatic answer is written down before it is sent |
| Intent | Secret request | An agent asks for a secret through a hidden input so the value never enters the transcript |

A recorded human decider on every approval (goal 14.4: actor, agent, task, execution, host, operation, approval, outcome) is complete in none. Fusion's approval history and T3 Code's "answered by" on workflow questions are the nearest.

## 4. Behaviours worth adapting

Ordered by value for one developer. Each is a behaviour to build in ikeTerm's own way; no interface, name or text is taken over. Three of the eight (kandev, Maestro, Agent Teams AI) are AGPL-3.0, so their code is not a source either; the other five are MIT or Apache-2.0.

| # | Behaviour | Seen in | What would have to be true in ikeTerm |
| --- | --- | --- | --- |
| 1 | A waiting run costs nothing and survives a restart: a run parked at a gate, a question, a CI wait or a child holds no parallel slot, and after a host restart it resumes at that point; an interrupted prompt is never sent twice | Cezar, T3 Code, kandev | The host stores workflow position per run in the event log; dispatch is idempotent with a key; recovery distinguishes "resume the wait" from "re-run the step" and never replays a prompt without proof |
| 2 | Task state, review state and execution state are three separate fields, and a finished agent turn never moves the task by itself | Agent Teams AI, kandev | The task model keeps the three apart (goal 5.5); board columns read task state; a separate marker shows the run state; only a gate decision or an explicit rule changes task state |
| 3 | Checks feed the loop: after each agent step a shell check runs; on failure its output goes into the next attempt; every loop has a hard cap; an agent ends a turn with a named verdict that selects the next step | Cezar, Fusion | Workflow stages can declare a check command, a retry target, a maximum and a verdict set; the engine parses the verdict from the turn's end and fails the stage when none comes |
| 4 | The pull-request loop is closed and bounded: failing checks and review comments go back to the agent that owns the branch, at most N rounds, then a person | kandev, Intent, Cezar | A monitor per pull request owned by the run that opened it; a round counter in the run record; the monitor lives in the host, not in the window |
| 5 | Autonomy is earned and scoped: the right to act without asking is granted per action type, only after a track record and only when containment conditions hold, with a daily count and cost ceiling; a manager answers only from rules the user wrote and logs before it acts | kandev, Maestro, Fusion | Approvals are stored with decider and outcome so a track record can be computed; policy keyed by action category; a rule store; this is the content of governance modes 3 and 4 in goal 14.3 |
| 6 | Delegation carries limits: a child's budget comes out of the parent's, a parent has a cap on children in flight, a child in unattended mode may ask only its parent, only a top-level agent may ask the user, and a session that is executing may not spawn more work | Cezar, kandev, Intent, Fusion | A delegation record with scope, budget, parent, depth and who may be asked (goal 7.3); the orchestrator enforces the caps, not the prompt |
| 7 | Work from a written specification, one fresh context per item, with stall rules: drop a document after three passes with no progress, stop a goal run after three iterations without movement, resume after a quota reset | Maestro | A run mode that takes a checklist file as its queue; a progress measure per iteration; a quota-aware timer in the host |
| 8 | Acceptance is judged on what landed: each feature has one assertion; a read-only judge checks it against a throwaway checkout of the merged commit; a behavioural assertion fails until a verification run confirms it; a bounded number of fix attempts, then blocked for a person | Fusion | Acceptance criteria as structured items on the task; a verifier role with read-only tools; a retry budget on the task |
| 9 | Secrets never reach an agent: check commands can use secrets, agent steps cannot; an agent that needs one asks through a hidden input; the agent's environment is a short allow-list; each release of a secret is recorded | Cezar, Intent, kandev | A secret store in the host with an audience per secret; environment built from an allow-list; a "request secret" interaction in the approval channel |
| 10 | Scoped access for every remote client: a paired device or outside agent gets scopes and a permission ceiling, expires when unused, and can be revoked one by one; the relay, if any, is end-to-end encrypted and sees only metadata | T3 Code, Paseo | The bot gateway and any phone client authenticate with a per-device token that carries scopes; high-risk commands need a second confirmation in the app (goal 10.3) |
| 11 | A manager agent with a hard tool fence: it reads, starts and steers work through the product's own commands, can only propose merges and schedule changes, and makes no model call when nothing changed | Cezar, kandev | The internal agent's tools are the application API and nothing else; proposals are approval objects; a cheap change check runs before any model turn |
| 12 | Move a running agent to another host and back with its conversation; secrets stay unless the user opts in | Maestro, Intent | Provider session ids and transcripts are host data that can be exported and imported; the worktree is recreated on the target; the event log records the move |

## 5. Where these products are weak or risky

| Product | Weak or risky point | Source status |
| --- | --- | --- |
| kandev | The desktop app stops the backend when its window closes; persistence means running a server. With login off (the default) anyone who reaches the port is administrator. Office, coordinator, cost history and authentication are off or experimental in production builds, so much of the documented surface is not what a user gets. Its own status page says cron with a time zone may never fire. Plugins and canvases run with full privileges. No complete audit log. Desktop installers were labelled unsigned. AGPL-3.0 | READ |
| Paseo | One maintainer, no company. No password by default. Agents have a tool that responds to pending permission requests (scope not stated), and the docs say the tool policy is not a boundary for an agent with a shell. Plugins are trusted code on the host with reach into every client. Hub adds a server that can start agents on the user's machines from a chat message, with no approval step described. No task or workflow layer | READ |
| T3 Code | Full access is the default permission mode. The desktop's local server stops with the last window. The relay needs a vendor account and its encryption is not described on the page read. Workflows and schedules are a Labs feature. 1.7k open issues and 2.9k open pull requests at several nightlies per day: fast and unsettled. No board, no organization | READ (relay detail UNVERIFIED) |
| Maestro | No local daemon: the window must stay open. SSH runs and the terminal-wrapper path need permission bypass or read-only for Claude Code; the mode of unattended runs is not stated. The web interface's only credential by default is a token in the URL, and LAN traffic is plain HTTP. The hosted queue is lost on host restart. Federation trusts anyone with the SSH login. An optional feature records what the user reads and types. AGPL-3.0 | READ |
| Agent Teams AI | No statement that work continues with the window closed; no remote hosts. The dashboard has no authentication. Process and escalation rules are prose in a brief, so nothing enforces them; no loop limit on cross-team messages is described. Default approval mode not stated. A contributor agreement allows commercial relicensing. AGPL-3.0 | READ (defaults UNVERIFIED) |
| Intent | Ownership after Augment is not stated anywhere; the public repository is a read-only mirror and the daemon's source is not public yet. Asking before tool use is an opt-in mode; the default is not stated (inference: unasked). Agents in one workspace share a checkout with no boundary. The remote node design is not implemented at the pinned versions. 502 stars: small community for a product this broad. Update statistics are on by default | READ (ownership UNVERIFIED) |
| Cezar | No built-in authentication; remote use depends on a proxy the installer sets up. Claude Code permission prompts cannot be answered at run time, so safety rests on allow-lists set beforehand; the shell is on the default list. Codex runs with full access. Autonomous runs skip the review gate and can land on trunk. No app release on the release page after 2026-11-15 (npm not checked); the vendor's main business is another product and a paid cloud is the visible direction | READ (cloud prices UNVERIFIED) |
| Fusion | It calls model providers itself; one release note suggests it can report itself as another vendor's client for subscription sign-in (inference, UNVERIFIED): if so, a terms and continuity risk. Default permission preset allows everything; agents rewrite their own instructions by default. Agents die with the daemon. Embedded PostgreSQL is a heavy dependency for one user. No published release since 2026-10-23 while the README says weekly. Two statements about automatic merge conflict. Labelled early preview | READ (terms question not checked) |

Across the group:

- **A server is required for persistence.** Where the pages say anything, work stays alive only as a server, a service or a remote host (kandev, T3 Code, Maestro, Cezar, Paseo headless, Intent self-hosted, Fusion headless); the desktop app is a client, and two vendors say it stops the backend on close. Agent Teams AI describes no persistence at all.
- **Permissions default to open.** Stated by the vendor: T3 Code (full access), Fusion (unrestricted preset), Cezar (Codex full access, shell on the allow-list). Inferred or partial: Intent (asking is opt-in), Maestro (bypass over SSH). Only kandev documents a design where autonomy must be earned, and that feature is off in production.
- **Access control is thin.** No password or login by default in kandev, Paseo, Cezar and Agent Teams AI's dashboard; a token in a URL in Maestro and Fusion.
- **Extensions are trusted code.** No sandbox for plugins in any of the eight.
- **No vendor cloud lock-in in this group**, which is its strength; the hosted pieces (Paseo Hub, T3 Code's relay, Cezar's cloud) are optional. The risks are licence (three AGPL-3.0: kandev, Maestro, Agent Teams AI) and continuity (Paseo has one maintainer; Intent's owner is not stated).

## 6. Not verified

- **No site refused the fetch in this run.** No 403 and no bot check was met, so nothing was skipped for that reason and nothing was worked around. Two guessed documentation URLs returned 404 (`kandev.ai/docs/workflows`, `docs.runmaestro.ai/remote-access`); the correct pages were then found from each site's own index.
- **Pages read only in part** (the fetch stops at 100,000 characters): kandev tasks-and-workflows and automation-and-MCP; T3 Code releases; Intent architecture; Cezar reference; Fusion agents. Facts in the unread tails are missing.
- **What runs when the desktop window closes**: not stated for Paseo, Agent Teams AI, Intent, Fusion and Cezar's desktop shell.
- **Default permission mode**: not stated for kandev (per CLI), Paseo, Maestro (new agent) and Agent Teams AI.
- **kandev**: whether external MCP needs a token (two primary pages disagree); the content of the Office sub-pages; which features of the status page are in the released v0.107.0 build (the page describes the main branch).
- **Paseo**: Windows desktop build; Hub paid tiers and Hub's own security page; storage paths.
- **T3 Code**: relay encryption and what the relay sees; database engine; telemetry; how the delegate tool picks a provider; the security policy file.
- **Maestro**: pricing page; data paths; headless Cue server page; the plugin development guide.
- **Agent Teams AI**: whether it builds on Claude Code's own team feature; autonomy levels; the privacy and notification-channel pages.
- **Intent**: who owns and funds the project now and when it left Augment; the release date of v2.412.3; the tunnel named for phone access; Windows and Linux downloads (README says yes, the site shows macOS only).
- **Cezar**: vendor cloud plans and prices; the phone relay; the enterprise page; the unread end of the reference (configuration).
- **Fusion**: node-to-node protocol and authentication; any release after 2026-10-23 (npm was not checked); whether presenting as another vendor's client is within that vendor's terms; desktop app lifecycle; cost in money (site says yes, README does not mention it).
- **Release years**: several release pages show day and month only; the year 2026 comes from tags, asset time stamps or the sweep file.
- **Star and fork counts** are as shown by each fetch and were not cross-checked against the API.
- **Suspicious pages**: none. Several READMEs show install commands as ordinary documentation; nothing was run, installed, downloaded or cloned. No page tried to instruct the reader.
- **Method note**: plain page fetches only. One local command was run: the repository's already-installed formatter in check mode on this file (nothing installed, nothing changed). No search query was needed; every URL came from the sweep file or from a page already read. No account, login, `gh` or other authenticated client was used. Nothing about this project or its owner was sent in any request. The check passed.

## 7. Summary

1. All eight are alive except for a release gap at Fusion (last published build 2026-10-23) and at Cezar's app line (last on the release page 2026-11-15). Fastest: T3 Code (nightlies), Paseo (eight releases in a week), kandev (every three to five days).
2. Intent is one product: the repository's notice file says it began as Augment's Intent. Its current owner is not stated.
3. By goal v3.0 area, the strongest single reference is: tasks kandev; organization Agent Teams AI and Fusion; orchestration Cezar; workflow engine Cezar and T3 Code; internal agent Cezar's manager and kandev's coordinator design; anywhere operations T3 Code and Paseo; framework Maestro and Paseo; hybrid execution T3 Code's server design and Maestro's move-to-host; governance Fusion's action gate and kandev's earned autonomy.
4. No product of the eight combines board, organization, workflow engine, bots and a host that outlives the desktop window. Each has two or three of the five.
5. The group's common weakness is control: open permission defaults, thin access control, trusted plugins, and no complete record of who approved what. That is where goal v3.0 section 14 can be ahead.
6. The group's common strength over ikeTerm's present state: many agent CLIs through ACP or per-CLI adapters, phone clients, triggers that already run unattended, and cost views.

