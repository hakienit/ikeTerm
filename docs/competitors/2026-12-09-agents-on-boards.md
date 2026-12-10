# Agents on work boards: Jira, Multica, Linear, GitHub and others (2026-12-09)

Purpose: find out from primary sources how other products put AI agents on a work board, so ikeTerm can redesign its Agents view. This extends and corrects [2026-11-29-agent-boards.md](./2026-11-29-agent-boards.md); it does not repeat it.

Copyright rule of this project: ideas and behaviour only. Nothing here is copied UI text, an icon, a layout or a screenshot. State names in `code` are API or data identifiers quoted as facts; ikeTerm names its own concepts.

## How to read the confidence marks

- **READ**: the page was fetched on 2026-12-09 and it states the behaviour. The URL is given.
- **READ (raw)**: the source text itself was read (the Multica docs `.mdx` files in the repo, the Multica licence, the GitHub releases API, the AMP page HTML).
- **UNVERIFIED**: only a blog, a news item, a search snippet, or the doc is silent. "Not documented" means the page that should say it does not; it does not mean "no".
- Most web pages were read through a fetch tool that returns a summary written by a small model. A summary can drop a section. Where a claim matters (state names, hosting rules, review steps) the exact sentence was asked for; before building on such a claim, open the URL.

## 1. The phrase "multi-protocol agent factory"

**No Atlassian product or protocol with that name was found.** Two searches limited to atlassian.com, support.atlassian.com, developer.atlassian.com and community.atlassian.com were run: one for "agent factory" / "software factory" / "agentic factory", one for "multi-protocol" / "multiprotocol" agent. Neither returned a product of that name. The second returned the AMP page and Atlassian's separate agent protocols (section 2.5), which is a fair reading of "multi-protocol": Atlassian lets agents in and out through MCP, A2A in both directions, a CLI and Forge. The phrase most likely blends two real things that Atlassian published within three weeks of each other.

| Candidate | What it really is | Evidence | Fit |
|---|---|---|---|
| **AMP, the Agentic Multiplayer Protocol** | Announced 2026-10-06 at Team '26 Europe. "Multiplayer protocol" is easily remembered as "multi-protocol". | READ (raw) [AMP page](https://www.atlassian.com/platform/agentic-multiplayer-protocol); READ [announcement](https://www.atlassian.com/blog/company-news/team26-europe-ai-platform) | Explains "multi-protocol". Most likely the main referent. |
| **Factory's Droid agent in Jira** | A third-party coding agent (company: Factory) that a user starts from a Jira work item. Atlassian's post says it runs as a Forge Remote Agent over A2A and pulls context through Atlassian MCP: one agent, several protocols, named Factory. | READ [Atlassian blog, 2026-10-27](https://www.atlassian.com/blog/jira/factory-in-jira); READ [Factory docs](https://docs.factory.com/delegations/jira.md) | Explains "agent factory" literally. Second most likely. |
| **"Agentic software factory"** | A phrase in a Team '26 Europe workshop description (2026-10-07): the Jira board becomes a place where people set intent and agents execute, by chaining the Jira planner, the Jira Coding Agent and automations. A framing, not a product. | READ [session page](https://events.atlassian.com/teameurope/session/4380190/the-sdlc-upgraded-leveraging-autodev-for-ai-driven-delivery) | Possible source of the word "factory". |
| **"AI work factory"** | An Atlassian blog pattern (2026-08-21): a local folder of skills, knowledge and MCP connections for one recurring job. A pattern for any MCP client, not a Jira feature. | READ [blog](https://www.atlassian.com/blog/ai-at-work/building-your-ai-work-factory) | Unlikely; no agents-on-board content. |
| Rovo Studio, Atlassian MCP server, Atlassian A2A Gateway, Forge remote agents | Real building blocks (see 2.5). Together they are "several protocols for agents", but none carries "factory" or "multi-protocol" in its name. | READ (see 2.5) | Parts of the answer, not the name. |

**Conclusion (an inference, not a sourced fact):** the user most likely means AMP plus the open agent ecosystem around it (Rovo agents, third-party agents joined through Forge + A2A, MCP, the Teamwork Graph CLI), with "factory" coming from the Factory-in-Jira announcement or the "agentic software factory" framing. Ask the user which one if it matters.

**What AMP is, now that the page has been read.** AMP is not a wire protocol and has no public specification, schema or SDK. Atlassian's own page describes it as a collection of experiences, technologies and patterns for people and agents working together, in three layers: collaboration (live and asynchronous), identity and shared presence, and context and governance. The design-system page presents it as a set of design patterns. The concrete technologies under it are Forge (including Forge Remote), Atlassian MCP, the Teamwork Graph CLI, and A2A. A third party does not "implement AMP"; it registers an agent through Forge or connects a client through MCP or the CLI. READ (raw) [AMP page](https://www.atlassian.com/platform/agentic-multiplayer-protocol); READ [atlassian.design/amp](https://atlassian.design/amp); READ [announcement](https://www.atlassian.com/blog/company-news/team26-europe-ai-platform) ("live across the Atlassian platform today", no beta or GA label).

## 2. Jira / Atlassian

### 2.1 How an agent gets work

| Way | Behaviour | Confidence |
|---|---|---|
| Pick an agent on the work item | A dedicated agent picker on the work item; the agent uses summary, description, and may use comments and attachments. Coding agents not yet installed are listed too, and a non-admin can request them. For Claude Agent for Jira the agent is set in the normal assignee field and a session starts. | READ [collaborate](https://support.atlassian.com/jira-software-cloud/docs/collaborate-on-work-items-with-ai-agents/), [Claude agent](https://support.atlassian.com/jira-software-cloud/docs/set-up-claude-agent-for-jira/) |
| Mention in a comment | Starts the agent with the comment as context. It does not assign the item. Each mention is a separate conversation context. | READ [collaborate](https://support.atlassian.com/jira-software-cloud/docs/collaborate-on-work-items-with-ai-agents/), [Forge guide](https://developer.atlassian.com/platform/forge/remote-agents-in-jira/) |
| Workflow transition | A rule on a transition starts a chosen agent, with an optional prompt, whenever anyone moves an item through it. Needs space-admin rights. | READ [collaborate](https://support.atlassian.com/jira-software-cloud/docs/collaborate-on-work-items-with-ai-agents/) |
| Board column | In team-managed software spaces an agent can be attached to a column; it runs when anyone moves work into the column. | READ same page |
| Automation rule | A coding agent is an action in an automation rule. In the beta only "item created" and field-change triggers work; scheduled triggers do not. | READ [automation](https://support.atlassian.com/jira-software-cloud/docs/use-third-party-coding-agents-in-jira-automation/) (labelled beta) |
| Open in a local coding tool | A deep link opens the item in a local tool (desktop apps or a terminal command to paste) with summary and description filled in. The page documents no record written back to the item; it says the optional Atlassian MCP connection lets the local agent update work items as it goes. | READ [open in coding tool](https://support.atlassian.com/jira-software-cloud/docs/open-a-jira-work-item-in-an-ai-coding-tool/) |
| Chat, Slack, video brief | Also listed as entry points. | READ [AI SDLC post, 2026-07-15](https://www.atlassian.com/blog/company-news/ai-sdlc) |

Which agents: Atlassian's own (Jira Coding Agent, triage agent, admin agent in beta), custom agents built in Rovo Studio, and third-party agents (GitHub Copilot, Cursor, Claude, Factory; Codex "coming soon" as of 2026-07-15). READ [index](https://support.atlassian.com/jira-software-cloud/docs/work-with-ai-agents-in-jira/), [AI SDLC post](https://www.atlassian.com/blog/company-news/ai-sdlc).

### 2.2 What is shown, and where

- **On the work item:** an agent section with the output and a sessions section with the activity. READ [collaborate](https://support.atlassian.com/jira-software-cloud/docs/collaborate-on-work-items-with-ai-agents/).
- **A personal list of sessions** across all the user's work items, in the user's home page. Each row: agent name, state, work item key and summary, last update. Three states: needs input (agent paused, waiting for the person), working, finished (ready for review). Rows are grouped by state, the list can be filtered to one state, and the needs-input group carries a count. Opening a row opens the work item in a side preview. READ [sessions](https://support.atlassian.com/jira-software-cloud/docs/view-and-manage-agent-sessions-in-jira/).
- **On the board card:** the support docs read today do **not** describe any agent indicator on board cards. The design-pattern page says session status must be clearly visible, that an assigned agent is shown as the assignee together with the person who delegated, and that agents active on a board are visible as presence. READ [atlassian.design/amp](https://atlassian.design/amp) (pattern level); board-card detail in product docs: UNVERIFIED.
- **A space-level agents dashboard:** adoption and delivery charts (agent usage, active users, cycle time, resolved work) for the whole space, not per board. Only sessions linked to a work item are counted. READ [dashboard](https://support.atlassian.com/jira-software-cloud/docs/use-the-agents-dashboard/).
- **A space-level agents page:** per agent, its description, access level, what triggers it (workflows, automations), space-level instructions, and linked context. One agent type has field-level autonomy controls (which fields it may change by itself). READ [agents in a space](https://support.atlassian.com/jira-software-cloud/docs/view-and-manage-agents-in-your-jira-space/).
- **Local sessions on the board:** Atlassian says sessions from a CLI, terminal or IDE can be streamed into the Teamwork Graph and Jira boards, and the announcement says local and cloud runs link back to work items automatically. The dashboard page says the Teamwork Graph CLI must be installed for local coding agents. READ (raw) [AMP page](https://www.atlassian.com/platform/agentic-multiplayer-protocol), READ [dashboard](https://support.atlassian.com/jira-software-cloud/docs/use-the-agents-dashboard/). **How** a local session is linked (command, hook, or agent skill) is not in the CLI docs read today: UNVERIFIED ([CLI FAQ](https://support.atlassian.com/organization-administration/docs/teamwork-graph-cli-faq/) and [agent skills](https://support.atlassian.com/organization-administration/docs/agent-skills/) never mention sessions).

### 2.3 Human review and approval

- The agent's output is private to the person who triggered it. Others can see only that an agent was triggered. The person adjusts the output, completes any step that needs input, publishes it, and then shares it as a comment or attachment. READ [collaborate](https://support.atlassian.com/jira-software-cloud/docs/collaborate-on-work-items-with-ai-agents/).
- Only the person who assigned the agent or made the triggering move can talk to that session. READ same page.
- Coding agents end in a draft pull request; they never merge. The session shows the code while the agent is still working, and the person can create the pull request from the session. Sessions expire after 7 days idle. READ [generate code](https://support.atlassian.com/jira-software-cloud/docs/generate-code-from-a-work-item-in-jira/).
- For a remote (third-party) agent the person replies to an "input required" state from the item's chat panel. READ [Forge guide](https://developer.atlassian.com/platform/forge/remote-agents-in-jira/).
- No approve/reject button on the card is documented. UNVERIFIED.

### 2.4 Audit trail and cost

- Automation runs are recorded in the automation audit log: trigger time, status, each step. READ [automation](https://support.atlassian.com/jira-software-cloud/docs/use-third-party-coding-agents-in-jira-automation/).
- Agents have their own identity; they act either with the triggering person's permissions or with their own agent account, and actions are attributed in audit logs. A central inventory of non-human identities is marked "soon". READ (raw) [AMP page](https://www.atlassian.com/platform/agentic-multiplayer-protocol), READ [agents in a space](https://support.atlassian.com/jira-software-cloud/docs/view-and-manage-agents-in-your-jira-space/), [announcement](https://www.atlassian.com/blog/company-news/team26-europe-ai-platform).
- Pull requests and commits of the Jira Coding Agent name the person who used the agent as author. READ [generate code](https://support.atlassian.com/jira-software-cloud/docs/generate-code-from-a-work-item-in-jira/).
- Cost: every agent run uses credits from an organisation-wide balance (allowances applied from 2026-12-03); usage is seen by admins at organisation level, not on the card. READ [collaborate](https://support.atlassian.com/jira-software-cloud/docs/collaborate-on-work-items-with-ai-agents/).

### 2.5 Protocols: who can join, and can a local tool take part

Sorted by direction, because that decides whether a server is needed.

| Mechanism | Direction | What it is | Public spec? | Local tool with no server? | Confidence |
|---|---|---|---|---|---|
| **AMP** | n/a | Umbrella name for patterns and technologies | No spec, no SDK | Not something to implement | READ (raw) [AMP page](https://www.atlassian.com/platform/agentic-multiplayer-protocol) |
| **Forge remote agent (`rovo:agentConnector`) over A2A 1.0** | Inbound: Jira calls the agent | A Forge app registers an externally hosted agent so it can be assigned, mentioned and chatted with. Jira calls a subset of A2A over JSON-RPC (send message, get task, cancel, optional streaming or push). Task states: submitted, working, input required, auth required, completed, failed, canceled, rejected. One active task per context. | A2A is an open spec; the Jira subset is documented. Only version 1.0 is valid and only Jira is a supported product context. (That deploys with 0.3 are now rejected comes from a search snippet of the migration guide: UNVERIFIED.) | **No.** The guide assumes a multi-tenant hosted web service that Jira can reach, and says it does not suit services behind a customer firewall. | READ [Forge guide](https://developer.atlassian.com/platform/forge/remote-agents-in-jira/) (first 100,000 of 115,985 characters), [manifest reference](https://developer.atlassian.com/platform/forge/manifest-reference/modules/rovo-agent-connector/) (both last updated 2026-12-07; no release-status label) |
| **Atlassian A2A Gateway** | Outbound: an external agent calls Rovo | A cloud-hosted A2A server. An outside agent hands a whole request to Rovo (search, summarise, create work items and pages, multi-step requests) as a task-based conversation, where MCP is single tool calls. Acts with the signed-in user's permissions; an organisation admin must enable it. | A2A 0.3.0 (the other direction uses 1.0); JSON-RPC over HTTP with streaming | Not addressed by the page. The stated needs are an A2A client and OAuth 2.0 with PKCE through dynamic client registration, which a desktop app can do in principle: UNVERIFIED. It reaches Rovo, not the board: it does not make the caller an assignable agent. | READ [A2A gateway](https://developer.atlassian.com/cloud/rovo-a2a/) (last updated 2026-08-07; no release-status label) |
| **External MCP server added by an admin** | Inbound: Atlassian calls the server | Gives Rovo and Studio agents extra tools. | MCP is open | **No.** Must be a public HTTPS URL with streamable HTTP transport, OAuth 2.1 with PKCE and dynamic client registration; local, private-network, stdio and SSE-only servers are refused. | READ [external MCP](https://support.atlassian.com/organization-administration/docs/add-an-external-mcp-server-from-atlassian-administration/) |
| **Atlassian MCP server** | Outbound: the local tool calls Atlassian | Remote MCP endpoint; create and update work items, search, comment, move status. Acts with the signed-in user's permissions (OAuth 2.1; API token optional). Any MCP client, including local IDE and CLI agents. | MCP is open | **Yes.** | READ [MCP getting started](https://support.atlassian.com/atlassian-rovo-mcp-server/docs/getting-started-with-the-atlassian-remote-mcp-server/) |
| **Teamwork Graph CLI** | Outbound | A local binary for people, scripts and coding agents; reads and writes Jira, Confluence, Bitbucket and more; installs agent skills. Beta, free for now; cross-tool context calls will cost credits. Either this or MCP for a desktop agent. | Not a protocol; a vendor CLI | **Yes.** | READ [what is](https://support.atlassian.com/organization-administration/docs/what-is-twg-cli/), [CLI or MCP](https://support.atlassian.com/organization-administration/docs/choosing-between-twg-cli-and-atlassian-mcp/), [FAQ](https://support.atlassian.com/organization-administration/docs/teamwork-graph-cli-faq/) |
| **Deep link from a work item** | Outbound (Jira opens the local tool) | Opens a supported local tool with the item's text. Supported tools are chosen by Atlassian. | No public registration path found | Only if Atlassian lists the tool. UNVERIFIED how a tool gets listed. | READ [open in coding tool](https://support.atlassian.com/jira-software-cloud/docs/open-a-jira-work-item-in-an-ai-coding-tool/) |

Factory in Jira as a worked example: assign or mention the agent on the item; the work runs on a remote computer chosen by a Factory agent profile; Factory writes one comment that it keeps editing, plus replies in the item's agent conversation; it reports preparing, working, or waiting for a reply; it does not change fields, status or assignee; only the starter can send follow-ups. READ [Factory docs](https://docs.factory.com/delegations/jira.md). Note: Atlassian's post says the trigger is the chat panel and names A2A; Factory's doc says assign or mention and never mentions A2A. Both READ; they differ.

## 3. Multica (main competitor; deepest section)

Sources: repo `multica-ai/multica` (README, `LICENSE`, docs under `apps/docs/content/docs/*.mdx`, landing copy under `apps/web/features/landing/i18n/`), the docs site `multica.ai/docs/*` (same content), and the GitHub releases API. Repo paths below are relative to the repo root. A bare file name such as `chat.mdx` means `apps/docs/content/docs/chat.mdx`.

### 3.1 Product facts

| Fact | Value | Confidence |
|---|---|---|
| What it is | A shared team board where coding-agent CLIs that the team already uses become assignable team members. It ships no model. | READ [README](https://github.com/multica-ai/multica) |
| Who it says it is for | Several people sharing agents, mixed agent CLIs, agents on machines the team controls, scheduled or webhook work. It says it is a poor fit for a solo developer who wants a local worktree manager. | READ [README](https://github.com/multica-ai/multica) |
| Latest version | v0.14.3, published 2026-12-09 | READ (raw) GitHub releases API |
| Release cadence | 40 releases between 2026-08-21 and 2026-12-09 (about one every 3 days); 7 between 2026-11-23 and 2026-12-09. README says most weekdays. | READ (raw) GitHub releases API, README |
| Size | About 59,800 stars, 7,900 forks; repo created 2026-01-13 | READ (raw) GitHub API |
| Licence | "Multica License": Apache-2.0 text plus conditions. Free inside one organisation, including self-hosting. A commercial licence is needed to offer it to third parties as a hosted service or to embed it in a product, even a free one. `server/ee/` and `packages/ee/` have separate terms. Producer: Index Labs (Hong Kong) Limited. | READ (raw) `LICENSE`, `apps/web/features/landing/i18n/en.ts` |
| Cloud plans | Free, Pro, Business (plus Enterprise on the landing page). Billed per human seat; agents never use a seat. Pro lists 1,000 autopilot runs, 500 app calls and 10 GB storage per member per month; Business raises them and adds private projects and member-level access. | READ (raw) `packages/views/locales/en/billing.json` |
| Prices | The price numbers are not in the repo (shown at checkout); the pricing page source holds placeholders and the live page is rendered in the browser. | UNVERIFIED |
| Clients | Web, desktop (macOS, Windows, Linux; signs in to an account and starts a bundled daemon), iOS. Server: Go + PostgreSQL. | READ [README](https://github.com/multica-ai/multica); READ (raw) `desktop-app.mdx` |
| Supported agent CLIs | 31, including Claude Code, Codex, Cursor Agent, Copilot CLI, OpenCode, Amp, Factory Droid, Devin CLI, Antigravity. Gemini CLI was removed. | READ [providers](https://multica.ai/docs/providers) |

### 3.2 The object model

| Object | Meaning | Confidence |
|---|---|---|
| Workspace | Top-level boundary; members, issues, projects, agents, skills and run history are isolated per workspace. One account can join several. Has a shared context text given to every agent, and an issue-number prefix. | READ (raw) `workspaces.mdx` |
| Issue | The unit of work: description, discussion, status, history. Assignee is a member, an agent or a squad. Belongs to at most one project. Has sub-issues (with ordered stages), blocker and duplicate relations, linked pull requests, a spend figure. | READ [issues](https://multica.ai/docs/issues) |
| Run (the docs page is named "tasks") | One execution of one agent. One issue has many runs; records are never overwritten. A finished run does not finish the issue. | READ [tasks](https://multica.ai/docs/tasks) |
| Agent | A reusable configuration, not a running process: name, instructions, skills, runtime, tool, model, thinking level, access rule, concurrency limit, environment variables, CLI arguments, MCP servers. | READ [agents](https://multica.ai/docs/agents) |
| Runtime | One computer plus one agent CLI (or one custom profile). The daemon registers one runtime per tool per workspace. | READ [daemon](https://multica.ai/docs/daemon-runtimes) |
| Skill | A folder with a `SKILL.md` and optional scripts, templates and references, stored in the workspace, attached to many agents, switchable per agent. | READ [skills](https://multica.ai/docs/skills) |
| Squad | One leader agent plus members (agents or people). A routing device only. | READ [squads](https://multica.ai/docs/squads) |
| Project | Groups issues under a goal; has a status, a lead (person or agent), a progress view, and resources (repositories or local directories on named computers). Can use a workflow. | READ (raw) `projects.mdx` |
| Autopilot | A stored runbook + assignee + triggers (schedule or webhook). | READ [autopilots](https://multica.ai/docs/autopilots) |
| Chat | A private one-to-one conversation with an agent, not tied to an issue; each message is a run. | READ (raw) `chat.mdx` |
| Inbox | A person's notification centre. Agents have none; for an agent a mention is a trigger, not a notification. | READ [inbox](https://multica.ai/docs/inbox) |

### 3.3 Board, columns and states

- **Seven built-in issue statuses in four fixed categories:** not started (`backlog`, `todo`), started (`in_progress`, `in_review`, `blocked`), done (`done`), closed (`cancelled`). Owners and admins can add custom statuses; each belongs to one category for good. READ [issues](https://multica.ai/docs/issues).
- **Five layouts over the same issues:** list, board, table, Gantt, swimlane. A board can group by status, assignee, project or a custom select property. Saved views start private and can be shared. Built-in views include one for the user's own work and one for work in progress. READ [issues](https://multica.ai/docs/issues).
- **What a card shows:** the user chooses which properties appear. Open blockers show a flag with a count; duplicates point to the original. A per-card "agent is running" mark is **not documented**: UNVERIFIED. The live working indicator is documented on the issue header (it lists the active runs). READ [issues](https://multica.ai/docs/issues), [tasks](https://multica.ai/docs/tasks).
- **Who moves a card:** people and agents both change status directly. By default the agent sets "in progress" when it starts and "in review" when it delivers. READ [assigning](https://multica.ai/docs/assigning-issues).
- **Two moves the system makes itself:** a failed run with no other run and no retry pending rolls "in progress" back to "todo"; when every linked pull request is merged the issue moves to a status chosen per workspace (done by default; can be switched off, also per issue). READ [issues](https://multica.ai/docs/issues), [GitHub integration](https://multica.ai/docs/github-integration).
- **Backlog is a parking place:** assigning an agent to a backlog issue starts nothing. Moving the issue out of backlog is what starts the run, and the product asks for confirmation at that moment. A "do not start yet" option also exists. READ [assigning](https://multica.ai/docs/assigning-issues).
- **Blockers hold a run back:** a run does not start while a blocking issue or an earlier sub-issue stage is unfinished; it starts by itself when they end. READ [assigning](https://multica.ai/docs/assigning-issues).

**Run states** (separate from issue status): `deferred`, `queued`, `dispatched`, `waiting_local_directory`, `running`, `completed`, `failed`, `cancelled`. There is no "needs input" run state. READ [tasks](https://multica.ai/docs/tasks).

**Agent states** shown side by side: availability from the runtime (online, offline, unstable) and workload from runs (working, queued, idle). Offline is not deleted; queued runs wait. READ [agents](https://multica.ai/docs/agents).

**Runtime states:** online; "recently lost" for the first 5 minutes; offline after. A queued run is bound to its runtime and never moves to another computer. READ [daemon](https://multica.ai/docs/daemon-runtimes).

### 3.4 Workflows: columns that hand work over

- A workflow is a set of board columns plus, for each column, who takes over when an issue enters it: keep the current assignee, hand to a member, or hand to an agent with written instructions. READ [workflows](https://multica.ai/docs/workflows).
- Entering a column triggers its handoff. A finished run never moves the issue; the person or agent handling the step changes the status. When an agent moves the issue into the next column, that column's handoff fires too, so steps chain. READ same page.
- Per column: where to go when done (default: next column) and where to send work back when it is not acceptable. Sending back is also a move, so it triggers the target column: this is the rework loop. A step that cannot continue for an outside reason uses the blocked status instead. READ same page.
- **Human gate:** there is no approval feature. A gate is simply a column handed to a member (or with no handoff): no agent starts and the issue waits for that person. READ same page.
- When a person moves a card, a confirmation shows who receives it and the instructions, and offers to stop the previous agent's run. READ same page.
- The column header shows its handler; the issue timeline shows each handoff with its instructions. Workflows are shared across projects; templates exist for delivery, content and community work. READ same page.
- Squads were the earlier answer; workflows were added because users wanted the next step to be predictable. UNVERIFIED today (maintainer comment in issue #1943, read on 2026-11-25, not re-read).

### 3.5 How an agent is triggered

| Trigger | Effect | Confidence |
|---|---|---|
| Assign the issue | A run for that agent (unless backlog). Reassigning to another agent starts a new run and does not stop the running one. | READ [assigning](https://multica.ai/docs/assigning-issues) |
| Mention in a comment | A run focused on that comment; assignee and status stay. Several mentions give one run each. A preview under the editor shows which agents will start and why, and lets the author untick one. | READ [mentions](https://multica.ai/docs/mentioning-agents) |
| Reply without a mention | A reply to an agent's comment goes to that agent; a top-level comment goes to the agent assignee. A comment prefixed as a note wakes nobody. | READ same page |
| Saved request button | A stored "who to ask and what to say", used from the issue with one click; does not change assignee or status. | READ (raw) `quick-actions.mdx` |
| Column handoff | See 3.4. | READ [workflows](https://multica.ai/docs/workflows) |
| Chat | Private run with no issue. | READ (raw) `chat.mdx` |
| Autopilot | Schedule (cron with time zone) or webhook (unique URL, event filters, payload conditions, replay, idempotency). Two modes: create an issue and assign it, or run with no issue (result only in the autopilot history; skipped if the runtime is offline). Pauses itself after a high failure rate. | READ [autopilots](https://multica.ai/docs/autopilots) |
| Wakeup rule on an issue | "When X happens, wake this agent with this instruction": at a time, on a regular check, when a field takes a value, when a linked pull request's CI finishes, merges or conflicts, or on other events. | READ (raw) `issue-wakeups.mdx` |
| Chat channels | A mention in Slack, Lark, DingTalk, WeCom, Telegram or WeChat can file an issue and start work. | READ (raw) `apps/web/features/landing/i18n/site-en.ts`, README |

Rule stated by Multica: agents never start by themselves; every run has an explicit trigger. READ [how it works](https://multica.ai/docs/how-multica-works).

### 3.6 Progress, blockers and steering

- **Progress:** the agent posts comments on the issue; an execution log on the issue lists active runs first, then the latest finished ones; a transcript streams the agent's messages, tool calls and errors live. Updates arrive in real time. READ [tasks](https://multica.ai/docs/tasks).
- **Blockers:** three separate things. (1) The `blocked` issue status, which hands the issue to a person. (2) Blocker relations between issues. (3) A failed run, with a reason code (for example runtime offline, timeout, authentication, quota, context overflow, agent blocked). READ [issues](https://multica.ai/docs/issues), [tasks](https://multica.ai/docs/tasks), [inbox](https://multica.ai/docs/inbox).
- **How a person learns of it:** the inbox. A failed run on a subscribed issue notifies by default. Status changes to "in review", "blocked" or "done" notify only if the user turns that on (off by default). A failure notice archives itself when the issue returns to a person, except when it goes to blocked. READ [inbox](https://multica.ai/docs/inbox).
- **How an agent asks a person a question:** not documented as a feature. What the docs do say: agents post comments, a squad member that mentions a person waits for that person, and a skill file should state when to stop and ask a member. No question-with-options and no "waiting for answer" run state appear in the pages read. UNVERIFIED whether anything more exists.
- **Steering a running agent:** a correction sent during a run joins the current run once the current step ends; the sender chooses between adding to the current run, queueing after it, stopping and restarting, or not starting. The comment shows a waiting mark, then that the agent has read it. Supported for 9 tools from stated minimum versions (Claude Code from 2.1.110); for the others the reply waits for the next run. READ [mentions](https://multica.ai/docs/mentioning-agents), [providers](https://multica.ai/docs/providers). (The runs page says it describes no mid-run steering; the other two pages do. Treat the two detailed pages as current.)
- **Stop and retry:** a run is stopped from the execution log; changing assignee or status does not stop it. A queued run can be moved to another agent. Transient failures retry automatically (two attempts by default, three for network drops); authentication, quota and configuration errors never do. Manual retry reuses the session and working directory when safe. READ [tasks](https://multica.ai/docs/tasks).
- **Session resume:** Multica stores the session id the tool returns and resumes on the same issue. READ [providers](https://multica.ai/docs/providers).
- **Permission prompts:** runs are unattended, so approval prompts are answered automatically and the tool's sandbox is off by default (Claude Code is started in bypass-permissions mode, Codex with full access). A run has the full rights of the operating-system user that runs the daemon; isolation is the operator's job. READ (raw) `security-model.mdx`.

### 3.7 Review and approval

- Work is delivered into "in review", never into the main branch. A person (or an integration) moves it to done; a squad leader may move the parent to "in review" but leaves "done" to a person. READ [squads](https://multica.ai/docs/squads), [README](https://github.com/multica-ai/multica).
- There is **no approve or reject control**; approval is a status change, or a workflow column owned by a person, with "send back" for rejection. READ [workflows](https://multica.ai/docs/workflows).
- **No diff view in the app.** Review happens on the pull request. Multica's own comparison page says so. READ (raw) `compare/worktree-managers.mdx`.
- **Pull requests on the issue:** linked by issue number in the branch name or title, or a closing keyword in the body; each entry shows state, changed lines, CI result, mergeability and what will happen on merge. The GitHub App is read-only. READ [GitHub integration](https://multica.ai/docs/github-integration).
- **Running previews:** dev servers started inside a run's directory are detected and listed on the issue, with open and stop actions; a repository file can declare them so they can be restarted and their logs read. READ (raw) `environments.mdx`.

### 3.8 Skills, squads, analytics

- **Skills:** created by hand, imported from a folder or archive, imported from a URL (GitHub and two skill registries), or copied from a connected computer. Imported skills remember their source and can be refreshed. Before a run the bound skills are written into the tool's own skill folder; existing repository skills are never overwritten. A per-run receipt lists what context was delivered. Skills are not reviewed or sandboxed. READ [skills](https://multica.ai/docs/skills), [providers](https://multica.ai/docs/providers). Correction to 2026-11-25: "turn a solved issue into a skill" is README wording; the skills doc lists no such path.
- **Squads:** the leader is woken first, reads the context, and delegates with one comment that mentions members; it does not implement. Two modes: every reply returns to the leader, or members hand off directly. Fixed loop limits return the issue to the leader (3 back-and-forth rounds between the same two members, 20 handoffs in 24 hours, a failed run, an unresolvable mention). Each handoff appears on the issue timeline with its round. READ [squads](https://multica.ai/docs/squads).
- **Cost and time:** per issue: spend, tokens, agent time, a per-run chart, a split by agent and by model, counts of failed and cancelled runs. Per workspace: an analytics page with cost, tokens, run time, runs, failures, a ranking by agent or squad, daily or weekly trend. Costs are estimates from token counts and a price table (custom prices can be set). READ [tasks](https://multica.ai/docs/tasks); READ (raw) `analytics.mdx`.
- **Access:** each agent has an owner and one of three access levels (owner only, chosen people, whole workspace). Admins can manage any agent but cannot run one they were not granted. Tool inputs and outputs in logs can be hidden from everyone but the agent owner and admins. Runtimes are private by default. READ [agents](https://multica.ai/docs/agents), [daemon](https://multica.ai/docs/daemon-runtimes).

### 3.9 Runtime: local daemon, server, cloud

- The server records and coordinates; connected computers execute. The server holds issues, comments, agent configuration, skills, run records and results. The computer holds the agent tools, their logins, the code and the file changes. Agent environment variables and MCP configuration are stored on the server. READ [how it works](https://multica.ai/docs/how-multica-works), [daemon](https://multica.ai/docs/daemon-runtimes).
- The daemon keeps a persistent connection that it opens itself, is notified of new runs, also polls, and sends a heartbeat every 15 seconds. Each run gets its own directory with a git worktree made from a cached bare repository (default limits: 20 runs per daemon, 6 per agent). Later runs on the same issue reuse the directory. Inside a run the agent writes back with a task-scoped token valid for at most 24 hours. READ [daemon](https://multica.ai/docs/daemon-runtimes).
- **A server is always required.** Three set-ups: Multica's cloud, the desktop app (cloud by default, or a self-hosted server), or fully self-hosted (Docker Compose or Helm). No serverless single-machine mode is documented. The desktop app requires sign-in. READ [README](https://github.com/multica-ai/multica); READ (raw) `desktop-app.mdx`.
- **Hosted execution:** the README says agents run only on computers the team connects. The landing copy says agents can also run in managed cloud sandboxes, and one third-party cloud agent service is supported through a server-side bridge. The changelog text points both ways: one entry says a single cloud address turns on cloud runtimes, billing and seats together; a later one says cloud node setup and its token sign-in were retired. The managed sandbox is not described in the docs read today: UNVERIFIED whether it exists now, how it works or what it costs. READ (raw) `apps/web/features/landing/i18n/site-en.ts`, `apps/web/features/landing/i18n/en.ts`; READ [daemon](https://multica.ai/docs/daemon-runtimes).
- **No sync with other trackers:** Multica does not import from or sync with Linear or Jira; its agents can reach Linear only through an MCP server. READ [compare](https://multica.ai/docs/compare/linear-jira) (vendor's own comparison).

### 3.10 Multica versus a local-first desktop tool

"Needs its server" means the behaviour depends on Multica's shared server (cloud or self-hosted). "Does not" means the same behaviour could exist in one desktop app on one computer with local files, as far as the behaviour itself is concerned. The first column restates behaviours sourced in 3.2 to 3.9 (marks and URLs are there). The other three columns are an assessment made for this note, not sourced facts.

| Multica behaviour | Needs its server? | Why | For a local-first tool |
|---|---|---|---|
| Issue board with statuses, layouts, saved views | Yes in Multica (shared data, several people) | Team data lives in PostgreSQL | Works locally for one person; a board over local records |
| Agent as assignee; assignment starts a run | No | It is "create a run for this agent" | Local |
| Backlog as parking place; confirm on leaving it | No | A rule on status change | Local |
| Column handoff workflows, send-back loop | No | Rules evaluated on a status change | Local |
| Blocker relations that hold a run and release it | No | Local rule | Local |
| Run states, queue, retry rules, reason codes | Partly | Queueing across computers needs the server; on one computer it is a local queue | Local |
| Live transcript and execution log on the issue | No | The daemon already has the stream locally | Local (the app owns the terminal or stream) |
| Steering a running agent with delivery choices and a "read" mark | No | Done on the runtime through the tool's own mechanism | Local |
| Per-issue and per-agent cost, tokens and time | No | Computed from token usage reported by the tool | Local |
| Skills stored once, attached to many agents, written into each tool's skill folder before a run | No | File copy on the runtime | Local |
| Squad leader that routes by mentions, with loop limits | No | Orchestration logic | Local |
| Wakeup rules on time or on a field value | No | Local timer and local state | Local, while the app runs |
| Linked pull requests with CI and mergeability, auto-move on merge | Yes in Multica (GitHub App + webhooks to a public URL) | Webhooks need a reachable endpoint | Local by polling the forge with the user's own token or `gh` |
| Autopilot on a schedule | Partly | The server fires even when laptops are closed | Local only while the computer is on |
| Autopilot on a webhook | Yes | Needs a public URL | Not without a relay; polling can cover some cases |
| Mention an agent from Slack, Lark, Telegram and others | Yes | Bot endpoints | Not local |
| Several people on one board, roles, guests, per-agent access | Yes | Shared state and identity | Out of scope for a single-user tool |
| Shared runtimes: a teammate runs an agent on another person's or a shared machine | Yes | Server routes runs to daemons | Not local |
| Inbox across devices, mobile app | Yes | Server-side notifications | Local notifications only |
| Agents keep working while the user's app is closed | Yes (daemon + server) | Daemon is a background service tied to the server | Possible with a local background process, no server needed |
| Diff review in the app | Multica does not do it | Review is on the pull request | A local tool can do more here |
| Asking the person before a risky tool call | Multica does not do it | Prompts are auto-answered, sandbox off | A local tool with the person present can keep approvals |

## 4. Others, only what differs

### Linear

- The agent is an app user installed by an admin. Assigning an issue to it sets it as **delegate**; the person stays assignee and the issue stays in the person's own list. Views and reports can filter by delegate. Agents are not billable seats. READ [developers/agents](https://linear.app/developers/agents), [docs](https://linear.app/docs/agents-in-linear).
- **Agent session**: one per task, created on mention or delegation, or created by the agent itself through the API on an issue or a comment. Six states: `pending`, `active`, `error`, `awaitingInput`, `complete`, `stale`. The state is derived by Linear from the last activity; the agent never sets it. READ [agent interaction](https://linear.app/developers/agent-interaction).
- **Five activity types** the agent emits: thought, action (tool, parameter, result), elicitation (a question), response, error. Thoughts and actions can be marked temporary so the next one replaces them. READ same page.
- **Asking the person:** an elicitation, optionally with a list of options to pick from, or with an account-linking request. The person may ignore the options and answer in free text. READ [signals](https://linear.app/developers/agent-signals).
- **Stopping:** the person sends a stop; the agent must do nothing more and emit one final activity. READ same page.
- **Plan on the session:** a checklist of steps, each pending, in progress, completed or cancelled (technology preview). **Links on the session:** the agent attaches URLs (its own dashboard, a pull request). READ [agent interaction](https://linear.app/developers/agent-interaction).
- **Guidance:** workspace and team instructions are passed to every agent; team wins. READ [docs](https://linear.app/docs/agents-in-linear).
- **Server need:** events arrive by webhook; the receiver must answer in 5 seconds and the agent must show a first activity within 10 seconds or the session is marked unresponsive. READ [agent interaction](https://linear.app/developers/agent-interaction). Whether a client without a webhook can create a session and poll for the person's replies is not documented: UNVERIFIED.
- What a board or list card shows for a delegated issue: not documented. UNVERIFIED.

### GitHub

- A coding agent assigned to an issue shows its session under the assignee in the issue sidebar, with a live state: queued, working, waiting for review, completed. A click opens the session log. Generally available since 2026-03-26. READ [changelog](https://blog.github.com/changelog/2026-03-26-agent-activity-in-github-issues-and-projects/).
- In Projects, table and board views can show agent sessions per item; it is a view option the user switches on. READ same page (GA status of the Projects part not stated).
- **Several agents on one issue:** an issue can be assigned to the first-party agent and two third-party agents at once, to compare results. Public preview, announced 2026-02-04, for the two highest paid plans. READ [blog](https://blog.github.com/news-insights/company-news/pick-your-agent-use-claude-and-codex-on-agent-hq/).
- **Sessions without an issue:** a session can start from a prompt in a repository's agents page, from chat, from a schedule or a repository event. One control page lists sessions. READ [agent management](https://docs.github.com/en/copilot/concepts/agent-capabilities/choosing-and-delegating-agent-work/agent-management), [about](https://docs.github.com/en/copilot/concepts/agents/coding-agent/about-coding-agent).
- **Per session:** live log with reasoning and tools, token usage, session length. Each commit message links to the session log; the person who started the task is co-author. READ [manage and track](https://docs.github.com/en/copilot/how-tos/copilot-on-github/use-copilot-agents/manage-and-track-agents).
- **Human steps:** steer a running session with a message (applied after the current tool call; costs credits; not available for third-party agents), stop it (pushed commits are kept), archive it, hand it over to a local editor or CLI. Review is the pull request: one branch and one pull request per task. READ same pages.
- **Joining from outside:** partners offer agents as GitHub Apps. READ [agent management](https://docs.github.com/en/copilot/concepts/agent-capabilities/choosing-and-delegating-agent-work/agent-management). "Agent HQ" and "mission control" are blog names; the docs call it agent management. Enterprise audit-log events for agents: search result only, UNVERIFIED.

### Vibe Kanban (status corrected)

- The company behind it closed on 2026-04-10; the hosted cloud was removed after about 30 days. The project continues as open source, community maintained. READ [shutdown post](https://www.vibekanban.com/blog/shutdown). The repo is not archived and still releases: v0.1.48 on 2026-12-05 (READ (raw) GitHub API), though its README still carries the sunset notice. The index entry "discontinued at v0.1.44" in `README.md` is out of date.
- Today: a local app, no account. The unit of work is a **workspace** where an agent runs (several repositories and several agent sessions per workspace). READ [docs home](https://www.vibekanban.com/docs).
- The kanban of issues now needs a **self-hosted server**. Columns: to do, in progress, in review, done; backlog and cancelled hidden by default. Moves are manual drag and drop; no automatic move is documented. One issue can link several workspaces, to run agents in parallel; the issue text is the prompt. READ [issue management](https://vibekanban.com/docs/issue-management.md).
- **Review is its strong point:** an in-app diff (unified or side by side) with a file tree; the person writes comments on lines; comments are collected and sent to the agent together with the next message; repeat until satisfied. READ [reviewing code](https://vibekanban.com/docs/reviewing-code.md).

### Factory (Droid)

- No board of its own was found in its docs index. It joins other boards: assign or mention on a Jira or Linear issue, no automation needed. READ [Jira](https://docs.factory.com/delegations/jira.md), [Linear](https://docs.factory.com/delegations/linear.md).
- Work runs on a remote computer defined by an "agent profile" (on-demand environment or the organisation's own persistent machines), with the profile's credentials, not the requester's. A command in the thread returns SSH access to that computer. READ same pages.
- In Linear it posts reasoning and commands into the agent session, moves a not-started issue to a started state, attaches pull request links, and can be stopped by anyone who can use the session. In Jira it writes only its own comment and conversation replies and changes no field. READ same pages.
- Cursor cloud agents and OpenAI Codex cloud tasks: their doc URLs redirected to other hosts and were not read. UNVERIFIED. Conductor and Devin: not read today.

## 5. Comparison table

Each cell: what the product does, then the mark. "n.d." = not documented in the pages read.

| Behaviour | Jira | Multica | Linear | GitHub | Others |
|---|---|---|---|---|---|
| Agent is assignee | Yes; own picker, or the assignee field for some agents; the delegating person is shown with it. READ | Yes: member, agent or squad. READ | No: agent is delegate, person stays assignee. READ | Yes; session shown under the assignee. READ | Vibe Kanban: issue links to workspaces, no agent assignee documented. READ. Factory: through the host tracker. READ |
| State on the card | Three states in a personal session list. READ. On the board card: pattern page only; product docs n.d. UNVERIFIED | Issue status is the column; live working mark on the issue header. READ. Run mark on the board card n.d. UNVERIFIED | Six session states visible on the issue. READ. In board and list views n.d. UNVERIFIED | Four states in the issue sidebar (GA). READ. On project boards as a view option. READ | Vibe Kanban: column only; card content n.d. UNVERIFIED |
| Needs-human signal | "Needs input" state with a count; remote agents report input-required and auth-required. READ | `blocked` and `in_review` statuses; inbox notice on failed run by default, on status change only if enabled. No needs-input run state. READ | `awaitingInput` state; question with options; account-link request. READ | "Waiting for review" state. READ. Mid-run question n.d. UNVERIFIED | Factory reports "waiting for your reply" in the tracker thread. READ |
| Trigger by column move | Yes: transition rule, and column agent in team-managed spaces. READ | Yes: column handoff; leaving backlog starts the run. READ | Triage rules and automations delegate; page only linked. UNVERIFIED | Schedules and repository events start agents. READ. Project column move n.d. UNVERIFIED | Vibe Kanban: manual only. READ |
| Sessions with no work item | A session can be connected to an item later; unlinked sessions are left out of the dashboard. READ. A list of unlinked sessions n.d. UNVERIFIED | Chat runs and issue-less autopilot runs. READ | Sessions are created on an issue or on a comment. READ. A session with neither n.d. UNVERIFIED | Yes: sessions from a prompt, listed on one page. READ | Vibe Kanban: workspaces exist without issues. READ |
| Review or approve on the card | Output private to the starter until published and shared. READ. Approve button n.d. UNVERIFIED | No approve control; status change, person-owned column, send-back. READ | n.d. UNVERIFIED | Through the pull request. READ | Vibe Kanban: line comments batched back to the agent. READ |
| Diff or PR from the card | Session shows code; create a draft PR from it. READ | Linked PRs with CI and mergeability; no in-app diff. READ | Agent attaches PR links to the session. READ | Native. READ | Vibe Kanban: in-app diff. READ |
| Cost or time on the card | Credits at organisation level only. READ. Per item n.d. UNVERIFIED | Spend, tokens, agent time per issue and per run. READ | n.d. UNVERIFIED | Token usage and length per session. READ | n.d. UNVERIFIED |
| Several agents on one item | One session per repository for the coding agent; each mention is its own context. READ. Several assigned agents n.d. UNVERIFIED | One assignee; more agents by mention or squad; several active runs per issue. READ | n.d. UNVERIFIED | Up to three agents assigned at once (preview). READ | Vibe Kanban: several workspaces per issue. READ |
| Audit log | Automation audit log; actions attributed to agent identity. READ | Issue timeline, execution log, transcripts; records never overwritten. READ | Session activities. READ | Session logs; commits link to the log. READ. Enterprise audit events UNVERIFIED | Vibe Kanban: chat history. READ |
| Protocol to join from outside | Inbound: Forge connector + A2A 1.0 (needs a hosted service). Outbound: MCP, vendor CLI, A2A gateway to Rovo. READ | No open agent protocol; a tool joins by being a CLI the daemon detects, or a custom runtime profile. READ | OAuth app + webhooks + GraphQL. READ | GitHub App for partners. READ | Vibe Kanban has its own MCP server (page listed, not read). UNVERIFIED |

## 6. What a local-first desktop tool can adopt

### Possible with no server of its own

1. **A needs-input state that is separate from "working" and "finished", with a count and a filter.** Jira and Linear both make it a first-class state; Multica does not, and relies on status and inbox. A local tool that owns the agent's terminal can detect it directly.
2. **Backlog as a parking place:** assigning an agent does nothing until the item leaves backlog, with a confirmation at that moment (Multica).
3. **Columns with a handler and a prompt:** entering a column hands the item to an agent or a person; a person-owned column is the human gate; "send back" is the rejection path (Multica workflows; Jira column agents and transition rules).
4. **Delegate, not assignee:** the person stays the owner of the item while an agent works on it (Linear; Jira's pattern shows both).
5. **One item, many runs, records never overwritten;** the item's status, not the run's end, says whether the work is done (Multica).
6. **A typed activity stream per session** (thought, action, question, answer, error) and a step checklist, instead of only a raw transcript (Linear).
7. **Questions with options** that the person can answer with one click or in free text (Linear).
8. **Steering choices when the agent is busy:** add to the current run, queue after it, stop and restart; plus a mark that the agent has read the message (Multica).
9. **Per-item cost, tokens and agent time,** with a split per run and per agent (Multica; GitHub per session).
10. **Linked pull requests on the card** with CI and mergeability and "what happens on merge", obtained by polling with the user's own credentials (Multica shows the idea; it uses webhooks).
11. **Review in the app with line comments batched to the agent** (Vibe Kanban). Multica has no in-app diff; this is a place to be better.
12. **Sessions with no item, and "attach to an item later"** (Jira; GitHub; already item 2 of the 2026-11-29 list).
13. **Wakeup rules on an item** (time, field value, PR state) while the app runs (Multica).
14. **Several agents on one item to compare results** (GitHub; Vibe Kanban's several workspaces per issue).
15. **Outbound tracker updates through MCP or a vendor CLI** with the user's own login: comment, status move, PR link (Atlassian MCP, Teamwork Graph CLI).

### Needs a server or a vendor protocol

| Behaviour | What it needs |
|---|---|
| Appearing as an assignable agent inside Jira | A Forge app plus a hosted multi-tenant A2A service that Jira can reach; the guide excludes services behind a firewall |
| Appearing as an agent inside Linear, with live sessions and replies | An OAuth app installed by an admin plus a webhook receiver that answers in 5 seconds |
| Appearing as an agent on GitHub issues | A partner GitHub App |
| Giving Atlassian's own agents extra tools from the user's machine | Not possible: only public HTTPS MCP servers are accepted |
| Webhook-triggered work, chat-app mentions, work that starts while the computer is off | A public endpoint or a relay |
| Shared board, shared agents and runtimes, roles, cross-device inbox | A shared server (Multica's whole model) |
| A local session showing up on a Jira board | Atlassian says it exists through its CLI; the mechanism and whether a third-party tool can produce such sessions are UNVERIFIED |

## 7. Corrections to earlier notes

| Earlier note | Correction |
|---|---|
| 2026-11-29: Jira shows agent state on the work item card, READ from the "collaborate" page | That page does not describe card or board indicators. The three states are documented for a personal session list ([sessions page](https://support.atlassian.com/jira-software-cloud/docs/view-and-manage-agent-sessions-in-jira/)). Board-card display is stated only as a design pattern. Downgrade "on the board card" to UNVERIFIED for Jira. |
| 2026-11-29: Jira filter "which work needs me" by agent state, READ from the "collaborate" page | The behaviour is real but the cited page is wrong. It is a state filter on the personal session list ([sessions page](https://support.atlassian.com/jira-software-cloud/docs/view-and-manage-agent-sessions-in-jira/)). A board-level filter by agent state is not documented. |
| 2026-11-29: AMP not verified; "sessions not linked to work have their own place" | AMP page now READ: no spec, not a wire protocol. Linking a session to an item later is READ (dashboard page); a dedicated list of unlinked sessions is still UNVERIFIED. |
| 2026-11-29: A2A is not relevant to boards | A2A 1.0 is the wire protocol by which third-party agents become assignable in Jira (Forge remote agents). It needs a hosted service, so the conclusion "not for ikeTerm" stands, for a different reason. Atlassian also runs an A2A gateway in the other direction (outside agent calls Rovo); it does not put the caller on the board. |
| README index: Vibe Kanban discontinued at v0.1.44 | Company closed 2026-04-10; project is community maintained and still releasing (v0.1.48, 2026-12-05); local use works; issue board needs a self-hosted server. |
| 2026-11-25: Multica turns a solved issue into a skill | README wording only; the skills doc lists manual, local import, URL import and copy from a runtime. |
| 2026-11-25: Multica cloud pricing page 404 | The page now exists but renders in the browser; plan names and limits were read from the repo; price numbers remain UNVERIFIED. |

## 8. Not verified

- Which product the user means by "multi-protocol agent factory" (section 1 is an inference).
- How a local agent session is linked to a Jira work item, and whether a third-party local tool can produce one.
- What a Jira board card shows for an agent session, in product docs (pattern page only).
- The Atlassian community FAQ on agents in Jira (page needs a browser; only a search snippet was seen).
- The last 16,000 characters of the Forge remote-agents guide; the Atlassian MCP product page body; the A2A 0.3-to-1.0 migration guide; whether a desktop client with no server can use the Atlassian A2A gateway; release status (preview or GA) of Forge remote agents and of the A2A gateway.
- Multica: price numbers; the managed cloud sandbox; whether board cards show a running-agent mark; how an agent asks a person a structured question; issue #1943 (not re-read).
- Linear: what board and list views show for delegated issues; whether a session can be driven without a webhook; triage-rule delegation details; release dates.
- GitHub: GA status of agent sessions in Projects views; enterprise audit-log events; a mid-run "needs input" state.
- Vibe Kanban: card contents; pull-request creation steps; its MCP server.
- Cursor cloud agents, OpenAI Codex cloud tasks, Conductor, Devin: not read today.
