# Product Goal v3.0: draft plan

Status: **draft for the owner, 2026-12-10. Plan-only. D1 to D5 decided on 2026-12-10: the recommendations below were accepted.** No source code has been changed. Nothing here is built until the decisions in section 3 are taken. Ticket: IKE-269.

This page is the short version. The evidence is in the reports; this page does not copy their tables.

| Report | File | Ticket |
| --- | --- | --- |
| The goal as written | `docs/product-goal-v3.0.md` | IKE-264 |
| Discovery and gap analysis (487 requirement rows against the code) | `docs/product-goal-v3-discovery.md` | IKE-264 |
| Security threat model | `docs/product-goal-v3-security.md` | IKE-267 |
| Agents on boards: Jira, Multica, Linear, GitHub | `docs/competitors/2026-12-09-agents-on-boards.md` | IKE-261 |
| Competitors by platform and goal (22 products) | `docs/competitors/2026-12-09-platform-and-goal.md` | IKE-263 |
| Runtimes and protocols | `docs/competitors/2026-12-09-runtimes-and-protocols.md` | IKE-265 |
| Discovery sweep (67 more products, shallow) | `docs/competitors/2026-12-09-discovery-sweep.md` | IKE-266 |
| Deep dive of eight products from the sweep | `docs/competitors/2026-12-10-sweep-deep-dive.md` | IKE-268 |

Rule for all competitor material: ideas and behaviour only. ikeTerm's screens, names and wording stay its own.

## 1. Where ikeTerm stands

- **Against v3.0:** 121 requirements done, 218 partial, 148 missing. The lower half of the stack is built (host that outlives the window, sessions, event log, orchestrator, workflow engine with gates, remote host over SSH, extensions, bots, fence). The upper half is thin: work items, agents as entities, Home, checks run by the system. v3.0's own phases P0, P1 and P6 are met or nearly met, so this is not a restart.
- **Against the field:** the closest five are Multica, Orca, Kiro Crew, Anthropic's own Claude Code surfaces and BridgeMind. Most of the field supports many agent CLIs (6 to 44) against ikeTerm's one. The platform report also counts "runs on a schedule or event with the app closed" and "approval from phone or chat" as gaps, but it took ikeTerm's status from the older table in `docs/product-goal-v2.1.md`. The later check (`docs/goal-v2.1-check.md`, rows M8 and M9) and the code say both are built: monitor rules run on the host, and Discord and the phone page with a PIN exist. What is true is that they have not been run for real (QA rows 4 to 16), and M9 still lacks evaluation, memory and recovery. So these two are "built, unproven", not "missing". ikeTerm's own ground is local governance: no server, approval before work with a recorded decider, a workflow engine with parallel stages and gates, a terminal and a diff per task, a fence around runs.
- **The original request, the Agents view:** it does not match the goal because there are two separate boards (cards are terminal tabs on one, tracker tickets on the other), no agent entity, no way to give a card to an agent or team, and board actions run in the Desktop, so they stop when the app closes. Section 2 puts this first.

## 2. Phases

Base: section 6.2 of the discovery report (phases V0 to V10, named with "V" so they are not confused with the delivered P0 to P9). Three corrections are made here.

1. **A separate hardening track (H).** The discovery report's V0 is "no behaviour change", but the security report's first controls do change behaviour. They are kept apart so V0 stays safe to merge.
2. **Some findings reverse earlier deliberate choices** (a GitHub token given to runs on macOS, unfenced runs allowed on Windows, tokens in a mode-600 file instead of the OS key store, `only_fenced` off by default). They are listed as decisions in section 3, not as bugs.
3. **Any step that starts work with nobody watching** (V1 step 5, V4, V9) waits for decision D1 on machines without a fence.

### 2.1 The Agents view against Multica: phases V1 and V2

| Gap found in the Agents view | Where it is closed |
| --- | --- |
| Two boards, no work item of ikeTerm's own | V1: one thin work item (key, type, parent, status, priority, assignee, acceptance criteria, link to a tracker ticket) and one board over it |
| Board actions and column auto-run execute in the Desktop | V1: board actions call the host engine; auto-run becomes a host rule with the existing approval, hourly cap and fence check |
| No cost or pull request on a card | V1: a card shows the state of its newest run, a separate "needs you" mark, cost summed over runs, the pull request |
| Host Tasks, Plans and workflow runs are on no board | V1: the work item's detail page lists its runs, plan, gates, events and diff |
| No agent entity; a card cannot be given to an agent or team | V2: Role becomes a versioned Agent Definition with a permission ceiling and a budget; Teams; assignee = person, agent, team or workflow; an Agent Board |
| No "who is doing what" | V2: Agent Board grouped by team, with what each runs now and its last result |

Behaviours seen at competitors that fit these two phases, to be designed in ikeTerm's own way:

- A column with a handler: entering it hands the item to an agent or a person; a person's column is the gate; moving back is the refusal (Multica, Jira).
- Backlog as a parking place: assigning starts nothing until the item leaves backlog, with one confirmation (Multica).
- Work status, review status and run status as three separate fields (Agent Teams AI, kandev). v3.0 section 5.5 asks for the same.
- Steering while an agent is busy: add to the current run, queue, or stop and restart (Multica).
- A typed activity stream and a step checklist per run (Linear).

Later phases take: checks whose output feeds the retry, with loop caps (V4); a closed pull-request loop with a round cap (V4/V5); waiting runs that hold no slot and survive a host restart without sending a prompt twice (V3); delegation limits carved from the parent (V9).

### 2.2 Order

| Phase | Goal in one line | Size | Waits for |
| --- | --- | --- | --- |
| **H** Hardening | Close the weaknesses in today's code that autonomy would make worse (section 4) | M, in steps | D1 to D4 |
| **V0** Contracts | Glossary, event ids, stable host and repository ids, state machines on paper, the Architecture Proposal ("P0 Technical Architecture v2"). No behaviour change | M | D5, D6, D8 |
| **V1** Work item and one board | See 2.1 | L | V0, D5 |
| **V2** Agent Definitions and Teams | See 2.1 | L | V1, D6 |
| **V3** Home and Operations | Home screen, one operations view, a host-wide run queue | M | V1 |
| **V4** Quality gates run by the system | The host runs typecheck, lint, test, build; completion needs them to pass | M | V1, D1 |
| **V5** Workflow run canvas | The run drawn from real events; node input, output, duration; compare; retry policy; stage condition | M | D7 |
| **V6** Internal Agent with tools | The bot reads host state through read tools and proposes plan, cancel, assign | M | V1, V2 |
| **V7** Anywhere operations | Stop from bots; channel seam; Telegram if wanted | M | D3, D10 |
| **V8** Multi-host control | Health per host, merged timeline, placement by rule, worktrees made on the host | L | V0, V3 |
| **V9** Policies and delegation | Governance modes as policies; delegation during a run through a host tool | L | V2, V4, D1, D9 |
| **V10** Extension integrity and runtime contract | Content hash and permission diff; adapter conformance test; a second runtime only if decided | M to L | D8 |
| **V11** Realtime operator (voice, optional screen) | The Internal Agent as a streaming, interruptible conversation by voice or text, with a visible Stop and a host-enforced pause before consequential steps (section 2.3). **Provisional, plan only** | L | V6, D16 to D19 |

V6, V7 and V8 are **provisional**: the discovery report mapped bots, framework, infrastructure and security with a lighter read than planned (two helper audits were cut off). Each is re-read at its start.

Every phase keeps the existing rules: the app keeps working, one QA round at phase end, a ticket per step created before the work, the owner approves between phases.

### 2.3 V11 Realtime operator: an ikeTerm answer to the live computer-use agents (added 2026-12-18, IKE-342)

PM request (2026-12-18): "ikeTerm has an internal bot agent; research the competitor's Skydive in ChatGPT/Codex; I want an ikeTerm bot that is similar and faster, with Rust; add it to the goal v3 plan." Research: `docs/competitors/2026-12-18-realtime-operator-skydive.md` (ideas in our words, sources listed, vendor numbers untested).

**What it is.** A live agent that watches the screen as a video stream and listens to the voice, so it reacts while the person speaks and while the target application changes, instead of the old loop of picture, model, action, picture. Reported by the vendor as 17 to 26 times faster to react; Mac only; metered.

**What ikeTerm builds.** V6 gives the Internal Agent read tools and proposals. V11 puts a **streaming conversation** on top of it: voice or text in, an answer that can be interrupted or changed while it works, one always-visible operator control with Stop, a shortcut, and "any physical input by the owner pauses it". The host (Rust) owns what is fast and local: speech recognition on the machine, the event stream to the agent, the pause rule, usage counting. The model's own round trip stays the biggest part of the wait; "faster" is promised only for what the host controls and is measured on the same task before it is claimed.

**Three scopes, in order. Only the first is in the plan; the others are for the owner to decide.**

1. **Operate ikeTerm by voice or text** (no pointer, no keyboard control): read host state through the V6 tools, propose plan, cancel, assign; every consequential step still goes through the existing approval (PIN or in the app).
2. **Screen-aware inside ikeTerm's own windows**: the agent sees ikeTerm's windows, never other apps, never ikeTerm's approval, PIN or push controls.
3. **Whole-computer control, as the competitor does.** Against D1 to D5 today: a pointer-and-keyboard agent can press an approve button or type a PIN. **Chosen by the owner on 2026-12-18 (D16 = c), against the recommendation.** It stays behind the hard rules below, and its design needs a dedicated security review before any build (section 2.3 decisions).

**Hard rules for V11** (from existing decisions, none new): the operator never approves, pushes, releases, types a PIN, or types `/team ON` on the owner's behalf; ikeTerm's own approval and push controls are outside its reach; no key or token in any prompt, event or log; the fence and Grant decide what a run may reach, not the operator; macOS, Windows and Linux are all in the long-term target, so a macOS-only first step needs the owner's word.

**Decisions for the owner (decided 2026-12-18, see below the table)**

| # | Decision | Options | Recommendation |
| --- | --- | --- | --- |
| D16 | Scope of the operator | (a) operate ikeTerm by voice or text only; (b) (a) plus screen view of ikeTerm's own windows; (c) whole-computer control | (a) first, (b) after a security review; (c) not planned |
| D17 | How the agent reaches a model | (a) keep: the owner's command-line login only, so no live video or audio stream, a fast screenshot-and-turn loop; (b) allow one optional API key in the key store for a realtime model; (c) wait until the login gains a realtime interface | (a), measured; (b) only if (a) is too slow, and it changes the standing rule "no API key" (the owner's word needed) |
| D18 | Voice input | (a) local speech recognition in Rust (a new dependency and model file, runs offline); (b) the operating system's recognition; (c) typed only for now | (a) after a size and licence check; (c) is acceptable for the first step |
| D19 | Interrupt and pause | (a) Stop button, shortcut, and any physical input by the owner pauses; the host also pauses before the never-pre-approved steps; (b) Stop button only | (a) |

**Decided 2026-12-18 (owner).** D16 = (c) whole-computer control, against the recommendation (a). D17 = (a) keep the command-line login only and measure first, no API key. D18 = (a) typed text first, voice later. D19 = (a) Stop button, shortcut, any physical input by the owner pauses, and the host pauses before the never-pre-approved steps.

**What D16 = (c) obliges the design to answer (the owner's choice does not lift the hard rules; they are listed above).** The architect must show, before any build, how the operator is kept away from ikeTerm's own approval, PIN and push controls and from the key store while it can drive every other window: for example an operating-system level exclusion of ikeTerm's windows from both its view and its input, approval only on a second channel (the phone page with a PIN), and a host-side check that blocks input events aimed at those windows. If the design cannot give that guarantee on a platform, V11 is not built there and the owner is asked again. Also to design: the macOS Screen Recording and Accessibility permissions and their wording; what happens on Windows and Linux; blackout zones for sensitive windows (the competitor has none; a gap to close); what the host records of a session (actions, not video; nothing kept by default); usage limits and a pause at a share of them. With D17 = (a) there is no live video: the first step is a fast screenshot-and-turn loop through the existing login, measured against the same tasks; "similar to the competitor" is therefore a later target, not the first deliverable.

**Order.** V11 waits for V6 (the Internal Agent with tools) and the security design above. Nothing here changes source code; no step is opened without a spec gate and the owner's word.

**Not verified.** The competitor's numbers (vendor only); how a local model compares for latency and accuracy on the owner's laptop; whether the command-line login can carry audio or images fast enough for a live loop (D17); whether the ikeTerm window can be captured without the Screen Recording permission.

## 3. Decisions for the owner

One list, merged from the discovery report (C1 to C14, questions 1 to 12) and the security report (questions 1 to 8). Ordered by what blocks H, V0 and V1. Recommendations are the reports'; where the two reports disagree it is said.

| # | Decision | Options | Recommendation | Blocks |
| --- | --- | --- | --- | --- |
| D1 (decided) | **Machines that cannot fence a run** (Windows; Linux without bubblewrap). Today such runs start anyway and the agent can reach the host's own token and files. | (a) keep; (b) refuse runs the host starts by itself on such machines, opt-in per host; (c) refuse all host runs there | (b) **Scope set by the owner on 2026-12-10 (IKE-271), as built: the rule keys on any run the host cannot fence (sandbox off counts, also on macOS). On such a host the host refuses work the Desktop did not start by hand: workflow runs started by the phone, Discord, an extension or a rule (rule starts were already refused, now the owner may allow them); a phone or Discord approval of a run, before it is consumed, so it waits for the Desktop; a gate approved from the phone (rejecting still works); and the bot's own ask. Plan steps still run, because only the Desktop approves a plan. Desktop terminal sessions and the auto column are not covered (the auto column only types into a terminal tab). One per-host allow switch, off by default, recorded as an event.** | H, V1 step 5, V4, V9 |
| D2 (decided) | **What a run may reach.** Today: the whole home folder for reading, the user's GitHub token on macOS, the host's environment. | (a) keep; (b) project and toolchains only, no credentials, push becomes a gated host operation, environment from an allowlist | (b); pushing from a run then changes: it becomes a host operation behind a gate | H |
| D3 (decided) | **Approval from chat.** The two reports disagree. Discovery: keep Discord approval of the bot's own proposals and add stop. Security: chat may only ask and stop; approval only by PIN on the phone page or in the app, because the code arrives and is typed on the same channel. | (a) discovery; (b) security | (b) for anything that starts work; decide before V7 | H, V7 |
| D4 (decided) | **Where tokens are kept.** macOS and Linux keep tracker and bot tokens in a mode-600 file that the fence hides; Windows uses the Credential Manager. | (a) keep; (b) OS key store everywhere | (b). This reverses IKE-204, which moved the tokens out of the macOS keychain into the file because a fenced run can read the login keychain through `security`. How a key store stays out of a run's reach is an open design question for H | H |
| D5 (decided) | **How much of "comparable to Jira".** | (a) full: hierarchy, sprints, Gantt, calendar, custom types; (b) thin own work item with board, list, backlog, detail; (c) tracker tickets only | (b); Multica itself has no sprints or roadmaps | V0, V1 |
| D6 (decided) | **Depth of the agent organization.** This also settles the rule of 2026-11-25 ("the Agents view follows each repo's own workflow, not a fixed pipeline"). | (a) departments, leads, full lifecycle; (b) Agent Definition + Team, an instance is a run, a repo's own agents stay bindable to a definition | (b); the 2026-11-25 rule is kept **Decided 2026-12-10: (a) departments, leads, full lifecycle. Against the recommendation. The rule of 2026-11-25 (Agents view follows the repo's own workflow) no longer holds as written; V2 needs a design that says how repo workflows relate to departments.** | V0, V2 |
| D7 (decided) | **Workflow model.** | (a) new graph engine; (b) keep stages, add the run canvas, command steps, a condition, a retry policy | (b) **Decided 2026-12-10: (a) new graph engine. Against the recommendation. V4 and V5 grow from M/L to a larger size; re-estimate in the Architecture Proposal.** | V4, V5 |
| D8 (decided) | **Provider independence.** | (a) Claude only; (b) clean the contract and add a conformance test; (c) as (b), then one native Codex CLI adapter as proof; (d) API providers | (b) now. (c) needs the owner's yes and a ChatGPT/Codex login. See the note below the table **Decided 2026-12-10: (b) clean the contract and add a conformance test. As recommended.** | V0, V10 |
| D9 (decided) | **Autonomy.** Does "every start traces to an approval" still bind, a policy being an approval given in advance? May an agent delegate during a run? What may never be pre-approved? | yes or no; never / later through a host tool | Yes, it binds. Delegation later, after V2. Never pre-approved: force-push, deploy, policy changes, extension install, secrets **Decided 2026-12-10: loosen: policies may start work without a per-run approval. Against the recommendation. Never pre-approved: force-push, deploy or release, policy changes, extension install; secrets stay gated too (not asked separately, kept from the recommendation). No delegation during a run until after V2, then every delegation goes through the host.** | V9 |
| D10 (decided) | **Telegram.** | build in V7 / skip | Build only if used daily **Decided 2026-12-10: skip Telegram.** | V7 |
| D11 (decided) | **Audit retention.** Events are deleted after 30 days or 200 MB. | (a) keep; (b) decisions (approvals, policy and safety changes) kept longer, apart from the event log | (b), one year **Decided 2026-12-10: (b) decisions kept one year, apart from the event log.** | V0 |
| D12 (decided) | **Extensions.** | (a) content hash and permission diff now, signatures later; (b) signatures now. Third-party code: WASM only | (a), WASM only **Decided 2026-12-10: (a) content hash and permission diff now, signatures later; third-party code WASM only.** | V10 |
| D13 (decided) | **Release integrity.** The updater signing key has an empty password and sits in the home folder; CI actions are pinned by tag; no dependency audit; no OS code signing. | fix now / before wider distribution / later | Key password and pinned actions now; OS code signing before wider distribution **Decided 2026-12-10: updater key password and tag-to-hash pinned actions now; OS code signing before wider distribution. Built as H6 (IKE-290) by 2026-12-24: the key has a password, the Windows secrets are in a protected environment, actions are pinned, an audit reports in CI. OS code signing stays open.** | H |
| D14 (decided) | **The open v2.1 real-use checks** (Discord bot, phone page on a phone, SSH to another machine, Linux fence). | before V1 / in parallel / drop | In parallel **Decided 2026-12-10: in parallel with H and V0.** | none |
| D15 (decided) | **Order.** Is V1 the first build phase after H and V0? | yes / another order | Yes: it is the largest gap and the one Multica is strongest at **Decided 2026-12-10: yes, V1 is the first build phase after H and V0.** | all |

Also open: which product the owner meant by Jira's "multi-protocol agent factory". No Atlassian product has that name; the nearest are AMP (Agentic Multiplayer Protocol, no public specification) and Factory's Droid agent inside Jira.

**Note on D8.** Claude Code's documentation says `--bare` "will become the default for `-p` in a future release", and that in bare mode Claude Code "never reads OAuth credentials or the system keychain" (read on 2026-12-10: https://code.claude.com/docs/en/headless). ikeTerm's host runs and both bots call `claude -p` with the user's subscription login. When that default changes, those calls stop working with a subscription unless there is a way to opt out, which the page does not describe. This is a dependency to watch on every Claude Code update. It is a reason to keep the contract clean; it is not yet a reason to rush a second runtime.

## 4. Hardening track (H): findings in today's code

From the security report, section D3. "Checked" means the main session opened the cited file and the finding matches; the others rest on the agent's read.

| # | Finding | Severity (agent) | Checked | Decision |
| --- | --- | --- | --- | --- |
| 1 | Runs are unfenced by default on Windows and on Linux without bubblewrap; such an agent can read the host token and approve its own gates | critical there | yes (`sandbox.rs` header, `load()`) | D1 |
| 2 | A fenced run with Bash can read the whole home folder | high | partly (only the data folder and the macOS keychain folder are denied) | D2 |
| 3 | macOS runs receive the user's own GitHub token | high | yes (`gh_env`) | D2 |
| 4 | A run inherits the host's environment except for removed keys | high, conditional | yes (`start_process` removes listed keys, does not clear) | D2 |
| 5 | A monitor rule starts a workflow from ticket text with nobody watching | high | partly (`rule_start` is called with the described text) | D1, D9 |
| 6 | Tracker and bot tokens are in a mode-600 file on macOS and Linux | high | yes (`keychain.rs` header) | D4 |
| 7 | The bot's read deny list is nine file-name patterns | high | yes (`botread.rs`) | D2 (a secret-content filter is a separate step) |
| 8 | A Discord approval code arrives and is typed on the same channel | high | yes (`phone_decide`: the code is shown under the proposal and typed back in the chat; the run starts with the phone profile's permissions) | D3 |
| 9 | A client holding only the host token can spawn an unfenced terminal and shut the host down; the hook uses the full host token | high | partly (`Command::Spawn` is served to a connected client; roles not traced) | none: role-scoped connections and a per-run hook credential |
| 10 | Updater key without a password; CI actions pinned by tag; no dependency audit (built as H6, IKE-290, 2026-12-24; the owner's last step done 2026-12-25) | high | yes for the key (`release.sh`) | D13 |

Checked and not a finding: host runs pass `--setting-sources user` and `--strict-mcp-config` (`host/runtime/claude.rs:185`, `:264`, IKE-335), so a repository's own hooks and MCP servers do not load, and with `--strict-mcp-config` the user's own MCP servers do not load either (measured: 23 servers without, 0 with; `docs/read-boundary-spec.md` section 11). The user's global hooks still load, outside the fence (security report, A2.7).

Items 1, 6 and 7 are documented limits (IKE-227, IKE-204), not unknown defects. Their weight rises with v3.0's autonomy.

The security report also gives 15 baseline rules that every phase must meet (its section D1) and the controls per phase (D2). The discovery report's control columns for V0 to V2 were written before the security report existed; they are reconciled when the V0 tickets are written.

## 5. Limits of the evidence

- **Nothing was built or run.** "Done" in the discovery report means the code is there.
- **The main session re-checked** only the lines named in section 4, the board path (`mirrorTask`, `deliver`, the auto-column reader in `src/App.tsx`), the step result schema, and the `--bare` text. Everything else rests on the agents' reads.
- **Light areas:** discovery sections 3.9 to 3.12 and 3.14 (bots, framework, infrastructure, security).
- **Competitor facts** were mostly read through page summaries. Open the URL before building on a claim. The sweep opened only 10 of its 67 products' own pages.
- **BridgeMind and Grok Build:** their pages were read through a real browser after plain requests were refused (before the session's rule against that). Treat those facts as weak, and do not let them drive a decision.
- **Not read at all:** Cursor's and Codex's hosted products in depth, Conductor, Devin, Replit, Vercel, Microsoft, Tencent; Product Hunt, Hacker News and Y Combinator launches; vendors' terms other than Anthropic's.
- **Sizes** are judgments against past phases, not estimates from a design.

## 6. What happens next

1. D1 to D5 are decided (recommendations accepted). All D1 to D15 are decided (D6, D7, D9, D10 differ from the recommendations). IKE-286 is unblocked. Still open: the Jira "multi-protocol agent factory" question.
2. Tickets exist for H (IKE-271 to IKE-277) and V0-1 to V0-4 (IKE-278 to IKE-281), under the umbrella IKE-270. V0-5 (IKE-286), V1 (IKE-287) and V2 (IKE-288) were created on 2026-12-10, after 214 old Done issues were archived to free Linear quota (backup: `docs/linear-archived-done.md`, digest IKE-289). IKE-286 is blocked by D6 and D8; V2 (IKE-288) waits on V1 and D6.
3. V0 produces the Architecture Proposal; the owner approves it before V1 starts.
