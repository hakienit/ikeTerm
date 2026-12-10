# Agent runtimes and protocols: what a Runtime Adapter can rely on (2026-12-09)

Linear: IKE-265. Purpose: decide the shape of the Runtime Adapter in "P0 Technical Architecture v2", against Product Goal v3.0 (`docs/product-goal-v3.0.md`: principle 10 at line 83, "Runtime Configuration" at line 443, "Runtimes" and "Providers" at lines 971 to 977, section 12 at lines 1041 to 1118).

This note is plan-only. No code, configuration or other document was changed. No agent CLI was installed or run.

Related notes, not repeated here: `2026-12-09-agents-on-boards.md` (AMP, A2A in Jira, Atlassian MCP, Multica's daemon and its 31 CLIs), `2026-12-09-platform-and-goal.md` (Multica, Orca, Anthropic's surfaces), `docs/p2-runtime-adapter-research.md` (Claude Code flags, stream format, hooks, terms; 2026-12-03, Claude Code 2.1.332) and `docs/p2-runtime-adapter-spec.md` (the contract as decided).

Copyright rule of this project: ideas and facts only. Flag names, field names and method names are quoted as identifiers. No UI text, layout or screenshot is copied.

## 0. Method and confidence marks

- **READ**: a primary source (vendor docs, vendor repo, protocol spec) was fetched for this note and states the claim. The URL follows.
- **UNVERIFIED**: the source is a blog, a news item, a search snippet, an earlier note, or the primary page was silent or could not be fetched.
- Web pages were read through a fetch tool that returns a summary written by a small model. A summary can drop or blur a detail. Before building on a flag name or a field name, open the URL.
- The research was first split over six helper agents. All six were stopped by a usage limit before they reported, and nothing they found is used here. The web sections below were then read again by one agent, more briefly than planned. Section 10 lists what this cost.
- The web pages were fetched on 2026-12-10 (the note keeps the date of the ticket's day in its name).
- Claims about ikeTerm code carry `file_path:line`. Full paths are relative to the repo root. Short names mean: `mod.rs` = `src-tauri/src/host/runtime/mod.rs`; `claude.rs` = `src-tauri/src/host/runtime/claude.rs` (the adapter); `interactive.rs`, `sandbox.rs`, `agentfile.rs` = files in `src-tauri/src/host/runtime/claude/`; `fake.rs` = `src-tauri/src/host/runtime/fake.rs`; `tasks.rs` = `src-tauri/src/host/tasks.rs`; `engine.rs`, `orchestrator.rs`, `subtask.rs`, `phone.rs`, `monitors.rs`, `phone_ops.rs`, `phone_web.rs` = files in `src-tauri/src/host/tasks/`. The other file named `claude.rs`, the Desktop's, is always written in full as `src-tauri/src/claude.rs`.

## 1. What the current contract assumes about a runtime

In short: the trait is small and neutral in form. The request is a list of Claude Code flags under neutral names, the events are the part of Claude's stream the host needed, and the fence around the host is a Claude Code feature. The tables below give the detail; 1.3 lists where Claude is named outside the adapter.

### 1.1 The contract

`src-tauri/src/host/runtime/mod.rs` holds the contract. It says of itself that it is not shaped by Claude (`mod.rs:1-5`).

| Part | What it is | Where |
|---|---|---|
| `RuntimeAdapter` | `kind()`, `caps()`, `start(req, sink)`, and `hook(execution, event)` with a default that does nothing | `src-tauri/src/host/runtime/mod.rs:257-267` |
| `AdapterCaps` | four facts: `modes`, `resume`, `structured_usage`, `permission_rules` | `mod.rs:207-215` |
| `RunRequest` | execution id, cwd, prompt, mode, model, effort, permissions, resume, account, limits, env, interactive spawn, `json_schema`, `tools_only`, `agent`, `mcp_config`, `append_system_prompt`, `notes` | `mod.rs:81-114` |
| `RunEvent` | `Started`, `State`, `ToolDenied`, `Usage`, `Limit`, `Finished` | `mod.rs:163-175` |
| `RunSink` | one method, `event` | `mod.rs:178-180` |
| `RunHandle` | one method, `cancel` | `mod.rs:183-185` |
| `RuntimeError` | `Invalid`, `Unavailable`, `Spawn` | `mod.rs:188-195` |
| `SessionHost` | the host's terminals: `spawn`, `kill`, `state` | `mod.rs:226-232` |
| `Registry` | adapters by kind; `start` checks only the mode and `resume` against the caps, then wraps the sink in a guard that gives exactly one last `Finished` | `mod.rs:306-363`, checks at `mod.rs:348-353`, guard at `mod.rs:270-302` |
| `RunMode` | `terminal`, `headless`, `interactive` | `src-tauri/src/host_proto/task.rs:44` |

Adapters today: `ClaudeAdapter` (headless in `runtime/claude.rs`, interactive in `runtime/claude/interactive.rs`) and `FakeAdapter` for tests, which exists only in debug builds (`mod.rs:317-323`, `runtime/fake.rs:1-2`).

### 1.2 What the contract assumes, and which assumptions are Claude-specific

| Area | What the host assumes | Claude-specific? |
|---|---|---|
| Start | One child process per run. The prompt goes in on stdin, never in the argument list (`claude.rs:1-3`, `claude.rs:280-284`). The run has one cwd that must exist (`claude.rs:176-178`). | The idea is general. That stdin carries the prompt is a property a second CLI must be checked for. |
| Flags | `-p --output-format stream-json --verbose --setting-sources user` (`claude.rs:180-183`); `--session-id <uuid>` or `--resume <id>` (`claude.rs:184-192`); `--model`, `--effort` (`claude.rs:193-204`); `--permission-mode`, `--allowedTools`, `--disallowedTools` (`claude.rs:206-223`); `--json-schema` (`claude.rs:224-229`); `--agents` and `--agent` (`claude.rs:230-237`); `--append-system-prompt` (`claude.rs:238-240`); `--tools` with `--strict-mcp-config`, or `--mcp-config` (`claude.rs:241-250`); `--max-turns`, `--max-budget-usd` (`claude.rs:251-259`); `--settings` for the sandbox (`claude.rs:769-779`). | All Claude. They live in the adapter, which is right. But several `RunRequest` fields exist only because these flags exist (see below). |
| Stream | One JSON object per line. The parser reads three message types only: `system` (`init`, permission denied), `rate_limit_event`, `result` (`claude.rs:331-358`). Assistant messages and tool calls are dropped. Unknown lines are ignored. | The parser is Claude's. The core never sees message or tool events, so the contract has no shape for them. |
| End of run | The `result` line gives the outcome, final text, cost and turns (`claude.rs:369-405`). Without it, the exit code and the tail of stderr decide (`claude.rs:722-735`). | General idea; the mapping is Claude's. |
| Permissions | Set before the run and never asked during it. A mode word plus allow and deny lists of tool names (`mod.rs:65-70`). The adapter refuses `bypassPermissions` and accepts six Claude mode names (`claude.rs:148`, `claude.rs:206-213`). A call that needs approval is refused by Claude and reported as `ToolDenied` (`claude.rs:338-342`, `claude.rs:375-381`). | The mode is a free string documented as "the runtime's own permission mode" (`mod.rs:66-67`), so the core passes Claude vocabulary through. Tool names in allow and deny (`Read`, `Bash(git status)`) are Claude's rule syntax. |
| Sessions | The runtime reports a session id; a later run resumes it in a new process (`mod.rs:91-92`, `mod.rs:165`). The id is letters, digits, `-`, `_`, at most 128 (`mod.rs:59-61`). The host picks the last execution of the same task and the same runtime (`src-tauri/src/host/tasks.rs:605-617`). | General. `--session-id` needing a UUID is Claude's (`claude.rs:157-165`). |
| Limits | `max_turns`, `max_budget_usd`, `max_seconds` (`mod.rs:73-78`). Turns and budget are Claude flags; wall time is enforced by the adapter's own supervisor, two hours by default (`claude.rs:25`, `claude.rs:780`). | Budget in USD assumes the runtime estimates cost. Wall time is general. |
| Cost | `Usage { cost_usd, turns }` only; no token counts (`mod.rs:170`). | Assumes a runtime that reports dollars. |
| Usage limits | `Limit { kind, resets_at }` and outcome `LimitReached`, found from `rate_limit_event` and from the English text of a message (`claude.rs:310-329`, `claude.rs:345-353`). | Subscription limits are a Claude-plan concept; the text match is Claude's wording. |
| Sandbox | Every run gets Claude Code's own sandbox and permission deny rules through `--settings`, so the agent cannot read or write the host's files (`runtime/claude/sandbox.rs:1-8`, `sandbox.rs:152-208`). No sandbox on Windows (`sandbox.rs:100-102`). The user can refuse unfenced runs (`sandbox.rs:76-83`, `claude.rs:754-756`). | Entirely Claude. The fence that protects the host is implemented with one vendor's settings format. |
| Structured answer | A JSON Schema the final answer must fit (`mod.rs:101-102`). Workflow steps and plan proposals depend on it (`tasks.rs:655-664`). | The field is general; only Claude is known to honour it today. |
| Exact tool set | `tools_only`: exactly the allowed tools and no MCP server (`mod.rs:103-105`). Proposals depend on it (`tasks.rs:659-660`). | General need, Claude mechanism. |
| Agent or role input | `agent` is a Claude agent name; the host reads `.claude/agents/<name>.md` and inlines it (`mod.rs:106-107`, `runtime/claude/agentfile.rs:1-20`). `append_system_prompt` and `mcp_config` are passed as Claude takes them (`mod.rs:108-111`). | Claude file layout and Claude MCP JSON format. |
| Account | `account` is a folder set as `CLAUDE_CONFIG_DIR` (`mod.rs:93-94`, `claude.rs:270-273`). The adapter removes `ANTHROPIC_API_KEY` so the subscription login is used (`claude.rs:263`). | Claude. The idea "one config folder per account, chosen by an environment variable" must be checked per CLI. |
| Interactive mode | The CLI runs in a host terminal. Five Claude hooks, added through `--settings`, tell the host the phase (`interactive.rs:14-16`, `interactive.rs:32-65`, `interactive.rs:102-115`). The run ends when the terminal session ends; there is no result text (`interactive.rs:132-139`, `interactive.rs:195`). | `HookEvent` in the core has Claude's field names (`mod.rs:219-223`). |
| Process control | Own process group on Unix, job object on Windows, stop in three steps, orphans reaped from notes on disk (`claude.rs:441-457`, `claude.rs:459-484`, `claude.rs:505-530`, `claude.rs:539-552`). | General. This is reusable for any CLI but lives inside `claude.rs`. |

### 1.3 Where Claude leaks outside the adapter

- The host calls the Claude sandbox module directly for its settings API: `src-tauri/src/host/tasks.rs:479`, `tasks.rs:484`; also `src-tauri/src/host/tasks/monitors.rs:7`, `src-tauri/src/host/tasks/phone_ops.rs:7`, `src-tauri/src/host/tasks/phone_web.rs:636`.
- `"claude"` is the default runtime in four places: `src-tauri/src/host/tasks/engine.rs:247`, `src-tauri/src/host/tasks/orchestrator.rs:125`, `src-tauri/src/host/tasks.rs:711`, `src-tauri/src/host/tasks/subtask.rs:97`.
- The engine names runtimes by hand to decide who may run as a repo agent: `engine.rs:273`.
- Three callers start `claude` without the adapter: Ask and the app bot (`src-tauri/src/claude.rs:35-62`, `src-tauri/src/claude.rs:169-180`), the phone bot (`src-tauri/src/host/tasks/phone.rs:327-350`), with shared read-tool arguments (`src-tauri/src/host/botread.rs:13-33`). They use `--output-format json`, `--json-schema`, `--tools`, `--no-session-persistence`, `--system-prompt`.
- The hook binary path imports from the Claude adapter: `src-tauri/src/adapter_hook.rs:8`, `adapter_hook.rs:17`.
- The Desktop's version check knows Claude Code release numbers: `src-tauri/src/claude.rs:66`.

Summary: the trait is small and provider-neutral in form. The request (`RunRequest`) is a list of Claude Code flags with neutral names, the event set is the subset of Claude's stream the host needed, and the fence around the host is a Claude feature. A second runtime would start and finish through this trait today, but it would silently ignore `json_schema`, `tools_only`, `agent`, `mcp_config`, `append_system_prompt`, `effort` and the sandbox, because `Registry::start` checks none of them (`mod.rs:348-353`).

## 2. Agent CLIs as runtimes (question A)

### 2.1 OpenAI Codex CLI (read in most depth: it is the candidate second runtime)

Note on sources: `developers.openai.com/codex/*` now answers with a permanent redirect to `learn.chatgpt.com/docs/*`. The pages below were read at the redirect target. The redirect was given by OpenAI's server; the new host was not checked by other means.

| # | Finding | Mark |
|---|---|---|
| 1 Headless | `codex exec`. The prompt is an argument, or stdin when the argument is left out; `codex exec -` forces stdin. With both, the argument is the instruction and stdin is extra context. Progress goes to stderr and only the final message to stdout. | READ [non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode) |
| 2 Structured output | `--json` turns stdout into JSON Lines. Event types: `thread.started` (carries `thread_id`), `turn.started`, `turn.completed` (carries `usage`: `input_tokens`, `cached_input_tokens`, `output_tokens`, `reasoning_output_tokens`), `turn.failed`, `item.started`, `item.completed`, `error`. Item kinds: agent messages, reasoning, command executions, file changes, MCP tool calls, web searches, plan updates. No cost in dollars. `--output-schema <file>` asks for a final answer that fits a JSON Schema; `-o` / `--output-last-message <file>` writes the final message to a file. | READ same page |
| 3 Sessions | `codex exec resume <SESSION_ID>` or `codex exec resume --last`, with a new prompt. The session keeps its working directory, roots and sandbox; `-C` and `--sandbox` before `resume` override. `--ephemeral` keeps no rollout file. State is on disk under `CODEX_HOME` (default `~/.codex`). Whether a session killed in the middle of a turn resumes cleanly is not stated. | READ same page, [auth](https://learn.chatgpt.com/docs/auth.md); crash case UNVERIFIED |
| 4 Permissions, sandbox | Sandbox modes: `read-only`, `workspace-write`, `danger-full-access`. Approval policies: `on-request`, `never`, and a granular form; `untrusted` was retired. `codex exec` runs in a read-only sandbox by default. `--approve-for-me` sends approval requests to an automatic reviewer with the workspace-write sandbox. `--full-auto` is no longer supported. The page does not say what happens in `exec` to a command that needs a person's approval. Network is off by default; an allow-list of domains exists behind a `network_proxy` feature that is off by default. Command rules ("execution-policy") exist; `--ignore-rules` and `--ignore-user-config` exist. | READ [non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode), [approvals and security](https://learn.chatgpt.com/docs/agent-approvals-security.md) |
| 4 OS sandbox | macOS: Seatbelt through `sandbox-exec`. Linux: `bwrap` plus `seccomp`. Windows: a native sandbox ("MXC", with two legacy fallbacks named `elevated` and `unelevated`); no status label on the page. WSL2 uses the Linux sandbox; WSL1 is unsupported since 0.115. | READ [approvals and security](https://learn.chatgpt.com/docs/agent-approvals-security.md) |
| 4 Denying reads of a folder | Possible through "permission profiles", marked **Beta** ("under active development and may change"). A profile maps paths to `read`, `write` or `deny`; `deny` "denies both reads and writes under the path" and wins over the others. Network rules map host patterns to `allow` or `deny` and need the `network_proxy` feature. A profile is chosen with the config key `default_permissions`; no per-run flag is documented, and passing `--sandbox` switches back to the older settings, which have no deny-read. On Linux, WSL and native Windows a matching file created after the process starts is not added to the deny list. What the older sandbox modes can read by default (the whole disk or not) is not stated. The sandbox applies to commands the agent starts; MCP servers and hooks are not mentioned. | READ [permissions](https://learn.chatgpt.com/docs/permissions.md), [sandboxing](https://learn.chatgpt.com/docs/sandboxing.md) |
| 4 Answering approvals from a host | Not in `exec`. In `codex app-server` (JSON-RPC over stdio) the server sends `item/commandExecution/requestApproval` and `item/fileChange/requestApproval`; the client answers `accept`, `acceptForSession`, `decline` or `cancel`. | READ [app-server](https://learn.chatgpt.com/docs/app-server) |
| 5 Extension | MCP client (a server marked `required = true` makes `exec` fail if it is missing). `AGENTS.md`, skills, hooks, profiles, sub-agents: not read for this note. | first part READ [non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode); rest UNVERIFIED |
| 6 Limits, accounting | Token counts per turn, no dollars. No turn, time or budget flag was seen on the two pages read. Model and reasoning effort are set per turn in app-server (`model`, `effort`); the `exec` flags for them were not read. | READ (tokens, app-server fields); limits UNVERIFIED |
| 7 Auth, billing | Two ways: sign in with ChatGPT (subscription) or an API key (billed at API rates). `codex exec` "reuses saved CLI authentication by default"; `CODEX_API_KEY` sets a key for one invocation. The docs call API keys "the right default for automation" and say to use the ChatGPT login in automation "only if you specifically need to run as your Codex account". The app-server page says app-server authentication "has never been permitted for commercial or hosted services" and that local or open-source apps can go on using it. No sentence was found about a third-party local tool that starts `codex exec` with the user's saved login. | READ [non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode), [auth](https://learn.chatgpt.com/docs/auth.md), [app-server](https://learn.chatgpt.com/docs/app-server) |
| 7 Credentials | A plaintext file `~/.codex/auth.json` or the OS credential store; setting `cli_auth_credentials_store` = `file`, `keyring`, `auto` or `ephemeral`. The docs say to treat `auth.json` like a password. | READ [auth](https://learn.chatgpt.com/docs/auth.md) |
| 7 Auto-approve | `--dangerously-bypass-approvals-and-sandbox` (alias `--yolo`): no sandbox and no approvals, "not recommended". | READ [approvals and security](https://learn.chatgpt.com/docs/agent-approvals-security.md) |
| 8 OS, licence, cadence | Open source, written in Rust (the app-server source is at `openai/codex/codex-rs/app-server`). Licence text, latest version and release count were not read. | partly READ [app-server](https://learn.chatgpt.com/docs/app-server); rest UNVERIFIED |
| 9 Interactive | A terminal UI exists and can run in a PTY. How an outside program learns its state (a notify program, hooks) was not read. | UNVERIFIED |

**`codex app-server`.** It is the interface behind OpenAI's own rich clients (the VS Code extension is named). The docs say to use it for a deep integration inside a product, and to use the Codex SDK for automation and CI. It speaks JSON-RPC 2.0 over stdio as JSON Lines (a WebSocket transport is "experimental and unsupported"). Methods: `initialize`, `thread/start`, `thread/resume`, `thread/fork`, `turn/start`, `turn/steer`, `turn/interrupt`. `turn/start` takes `outputSchema`, `approvalPolicy`, `sandboxPolicy`, `cwd`, `model`, `effort`. Token usage arrives as `thread/tokenUsage/updated`; rate limits as `account/rateLimits/read` and `account/rateLimits/updated`. Some methods need an `experimentalApi` opt-in, and the generated schemas are specific to the Codex version. An integration for enterprise use should ask OpenAI to be added to a list of known clients. READ [app-server](https://learn.chatgpt.com/docs/app-server) (173,000 characters; the middle 27,000 were not read).

**ACP.** Codex does not speak ACP itself. The ACP agents page lists it through an adapter, `codex-acp`, in the ACP organisation's repository. READ [ACP agents](https://agentclientprotocol.com/get-started/agents.md).

### 2.2 Claude Code (baseline): only what changed or matters for the comparison

The flags, stream and hooks are in `docs/p2-runtime-adapter-research.md`. New or sharper points, all READ [headless](https://code.claude.com/docs/en/headless.md), [sandboxing](https://code.claude.com/docs/en/sandboxing.md):

- **`--bare` will become the default for `-p` "in a future release".** In bare mode Claude Code "never reads OAuth credentials or the system keychain" and needs an API key. The page does not say which flag will then bring the subscription login back. The Claude adapter depends on `-p` with the subscription login (`claude.rs:5-7`). This is the largest single risk to the current adapter.
- From v2.1.302 a `-p` run starts in Manual mode when nothing sets a mode; a call that needs approval is denied unless a `PermissionRequest` hook or a `--permission-prompt-tool` approves it. So a host can answer a permission request during a run without the SDK, through an MCP tool it provides. The exact input and output of that tool were not read.
- `--permission-prompts none` (v2.1.259 or later) denies at once instead of waiting for a permission host.
- Sub-agent messages carry `parent_tool_use_id`; `--forward-subagent-text` adds their text. The parser drops both today (`claude.rs:335-356`).
- SIGTERM ends the process with code 143 and leaves the turn unfinished; a resumed session does not continue that turn unless `CLAUDE_CODE_RESUME_INTERRUPTED_TURN=1` is set. So a killed run can be resumed by id, and the interrupted turn is lost by default.
- Without `--bare`, `-p` runs a repo's hooks and MCP servers with no trust dialog. The adapter already answers this with `--setting-sources user` (`claude.rs:181-183`).
- Sandbox: off by default; macOS Seatbelt, Linux and WSL2 bubblewrap plus socat; "On native Windows, Claude Code runs commands unsandboxed". It covers shell commands only; file tools, hooks and MCP servers run outside it. Credentials: a `.credentials.json` store in the config folder is named; the macOS keychain was stated in the earlier research.
- Auto-approve: `bypassPermissions` exists; the adapter refuses it (`claude.rs:207-209`).

### 2.3 The other CLIs, more briefly

Each row was read from one or two primary pages only. "n.r." means not read for this note, which is not "no".

| CLI | 1 Headless | 2 Structured output | 3 Sessions | 4 Permissions, sandbox, auto-approve | 7 Auth | 10 ACP | Source |
|---|---|---|---|---|---|---|---|
| **Gemini CLI** (Google) | `-p` / `--prompt`; the prompt is appended to stdin input; non-TTY also means headless | `--output-format text, json, stream-json`. Stream events: `init` (session id, model), `message`, `tool_use`, `tool_result`, `error`, `result` (statistics, tokens per model). JSON: `response`, `stats`, `error`. No schema-constrained answer on the page. Exit code 53 = turn limit exceeded. | `--resume` with `latest`, an index or an id; `--list-sessions` | `--approval-mode default, auto_edit, yolo, plan`; `--allowed-tools` is deprecated in favour of a policy engine; `--allowed-mcp-server-names`; `--sandbox` is off by default, technology not stated on the page. Auto-approve: `--approval-mode=yolo`. | n.r. | The repo's CLI reference lists `--experimental-acp` ("Experimental feature"); the ACP site lists `gemini --acp`. The two sources differ. | READ [headless](https://raw.githubusercontent.com/google-gemini/gemini-cli/main/docs/cli/headless.md), [CLI reference](https://raw.githubusercontent.com/google-gemini/gemini-cli/main/docs/cli/cli-reference.md) |
| **GitHub Copilot CLI** | `copilot -p PROMPT`, or piped stdin | `--output-format text, json`; `json` emits JSON Lines. The event types of a `-p` run are not documented on the page. No schema-constrained answer. | `--resume=SESSION-ID`, `--continue`, `--session-id` are named | The richest rule set after Claude: `--allow-tool`, `--deny-tool` (with filters such as `shell(git:*)`, `write(README.md)`, `url(github.com)`), `--available-tools` (only these tools exist), `--excluded-tools`. With no permission option, a request that needs approval is denied. `--assisted-approval` lets an automatic safety review decide. Auto-approve: `--allow-all` / `--yolo`, `COPILOT_ALLOW_ALL=true`. OS sandbox: n.r. | A GitHub token: `COPILOT_GITHUB_TOKEN`, then `GH_TOKEN`, then `GITHUB_TOKEN`. `COPILOT_HOME` moves the settings folder. | `copilot --acp --stdio`, public preview (ACP site) | READ [programmatic reference](https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-programmatic-reference) |
| **Grok Build CLI** (`grok`); the old Cursor CLI docs URL redirects here | `grok -p <PROMPT>`; `--cwd` | `--output-format plain, json, streaming-json`; the stream's events are not documented on the page | `-r/--resume <ID>`, `-c/--continue`, `-s/--session-id <UUID>` | Auto-approve: `--always-approve`. Rules and sandbox: not on the page. | `grok login` or `XAI_API_KEY` | `grok agent stdio` | READ [headless scripting](https://docs.grok.com/build/cli/headless-scripting). `cursor.com/docs/cli/headless` answers with a permanent redirect to this page; the page itself never mentions Cursor. `2026-12-09-platform-and-goal.md` section 2.5 has READ that Cursor is now Grok Build (cursor.com banner; acquisition post of 2026-08-14), that the docs still use the legacy `cursor-agent` name and `.cursor/` folders, and that the latest CLI is Grok Build 2.0.13 of 2026-12-05 on macOS, Linux (glibc) and Windows. Multica still lists "Cursor Agent" and "Grok" as two tools, so both binaries are in use. |
| **OpenCode** (`anomalyco/opencode`) | `opencode run "<prompt>"` | n.r. (the CLI page read lists no flags for `run`) | n.r. | Two built-in agents: one with full access, one read-only that asks before shell commands. Rule syntax n.r. | n.r. | `opencode acp` (ACP site) | READ [CLI page](https://opencode.ai/docs/cli/), [README](https://raw.githubusercontent.com/anomalyco/opencode/dev/README.md). The docs describe a background server per user that the CLI finds or starts, and a version 2 install path; the docs layout changed and most earlier URLs return 404. |
| **Amp** | `amp -x "<prompt>"`, stdin accepted; also on by itself when stdout is redirected | `--stream-json`; a failed run ends with a `result` message with `is_error: true`. Other fields are on a page not read. | Threads have URLs on the vendor's site; local storage n.r. | In execute mode a tool call that needs approval fails the run with exit status 1. `--mcp-config` per run. Rules and auto-approve flag n.r. | `AMP_API_KEY` with a long-lived access token; the login session token is refused for scripts. The quickstart also offers "Sign in with ChatGPT" for OpenAI models. | Not on the ACP agents page | READ [execute mode](https://ampcode.com/docs/cli/execute-mode), [manual](https://ampcode.com/manual). The manual states "No backward compatibility, no legacy features." |
| **Aider** | `--message` / `-m`, `--message-file` | None: no JSON or event output on the scripting page | n.r. | No permission model; `--yes` says yes to everything; `--dry-run`. No sandbox on the page. | Provider API keys (n.r. in detail) | Not on the ACP agents page | READ [scripting](https://aider.chat/docs/scripting.html). The Python API "is not officially supported". Release status n.r. |
| **Goose** (`block/goose`) | `goose run -t "<text>"`, `-i <file>`, `-i -` for stdin, `--recipe <file>` | `--output-format json, stream-json`; events n.r. | `-n <name>`, `-r` to resume, `--no-session` | Approval modes n.r. Extensions per run: `--with-extension`, `--with-builtin`. | `--provider`, `--model`; bring your own provider key | Listed on the ACP site with a setup guide | READ [running tasks](https://raw.githubusercontent.com/block/goose/main/documentation/docs/guides/running-tasks.md) |
| **Qwen Code** | `qwen -p "..."` | n.r. (it began as a fork of Gemini CLI 0.8.2 and has developed apart since 0.1) | n.r. | n.r. | A Qwen account with a subscription, or a provider API key; many providers and local models | `qwen serve` offers ACP over HTTP and SSE on localhost, marked experimental; listed on the ACP site | READ [README](https://raw.githubusercontent.com/QwenLM/qwen-code/main/README.md). SDKs in TypeScript, Python, Java. |

Rows 5, 6, 8 and 9 of the question (extension model, limits, OS and licence, interactive mode) were not read for these eight CLIs, except: Copilot has `--agent` and `--model`; Gemini has extensions and `--include-directories`; Goose has recipes; all of them have a terminal UI that can run in a PTY (a general fact of a terminal program, not a sourced one). What an outside program can observe of each terminal UI is UNVERIFIED for all of them; Multica's docs say it steers Antigravity and Cursor Agent through a hooks file (`.cursor/hooks.json`), which shows Cursor's agent has hooks. READ [Multica providers](https://multica.ai/docs/providers).

Two general observations from the table:

1. `-p` plus a JSON Lines stream with an init event, message and tool events and a final result is a de-facto pattern (Claude Code, Gemini CLI, Copilot CLI, Grok Build, Amp, Goose, Codex with other names). The event names and fields differ in every one.
2. On the pages read, only Claude Code and Codex document a schema-constrained final answer; only Claude Code and Copilot CLI document allow and deny lists with patterns plus an exact tool list; only Claude Code documents turn and budget flags. These three are what ikeTerm's workflow engine leans on. Other CLIs may have them on pages that were not read.

## 3. Protocols (question B)

### 3.1 ACP, the Agent Client Protocol

| Point | Finding | Mark |
|---|---|---|
| What it standardises | The link between a client (first an editor, now many kinds of app) and a coding agent that the client starts and talks to: sessions, prompts, streamed updates, tool calls, permission requests. | READ [index](https://agentclientprotocol.com/llms.txt), [schema v1](https://agentclientprotocol.com/protocol/v1/schema.md) |
| Transport | JSON-RPC, the agent as a child process on stdio. A streamable HTTP and WebSocket transport is an RFD with no "stabilised" mark; a transports working group exists. | READ [index](https://agentclientprotocol.com/llms.txt) (titles only for the RFD) |
| Version | Protocol v1 is current. v2 is "available in Preview"; the Claude adapter's README says v2 "is not frozen yet". v2 drops the pages on session modes, client file system and client terminals. | READ [index](https://agentclientprotocol.com/llms.txt), [claude-agent-acp README](https://raw.githubusercontent.com/zed-industries/claude-agent-acp/main/README.md) |
| Governance | Governed jointly by Zed and JetBrains, with one lead maintainer from each; called an interim model; no foundation yet ("working toward" one). Apache-2.0 for all repositories, no CLA. | READ [governance](https://agentclientprotocol.com/community/governance.md) |
| SDKs | Rust, TypeScript, Python, Kotlin, Java. An announcement says the Rust and TypeScript SDKs reached 1.0. Crate name and version not read. | READ [index](https://agentclientprotocol.com/llms.txt) (titles) |
| Client to agent methods | `initialize`, `authenticate`, `auth/status`, `logout`, `session/new`, `session/load`, `session/resume`, `session/list`, `session/close`, `session/delete`, `session/prompt`, `session/cancel`, `session/set_mode`, `session/set_config_option`, `session/set_title`. | READ [schema v1](https://agentclientprotocol.com/protocol/v1/schema.md) (first 100,000 of 215,000 characters) |
| Agent to client methods | `session/update` (notification), `session/request_permission`, `fs/read_text_file`, `fs/write_text_file`, `terminal/*`, `elicitation/create`. | READ same page |
| `session/new` | Takes `cwd`, `mcpServers` (both required), `additionalDirectories`, and `systemPrompt` (only when the agent advertises `sessionCapabilities.systemPrompt`). Returns `sessionId`, `configOptions`, `modes`. | READ same page |
| Optional for an agent | `loadSession`; session `list`, `resume`, `close`, `delete`, `title`, `systemPrompt`; MCP over `http` and `sse`; image, audio and embedded-context prompts; `usage_update`. | READ same page, [session usage RFD](https://agentclientprotocol.com/rfds/session-usage.md) |
| Events | `session/update` kinds: user, agent and thought message chunks; `tool_call`, `tool_call_update`; `plan`, `plan_update`, `plan_removed`; `subagent_update`, `session_message`, `session_message_chunk` (need the client's `subagents` capability); mode, config, command and session-info updates; `usage_update`; notices; compaction. Tool kinds: `read`, `edit`, `delete`, `move`, `search`, `execute`, `think`, `fetch`, `switch_mode`, `other`. | READ [prompt turn](https://agentclientprotocol.com/protocol/v1/prompt-turn.md), [tool calls](https://agentclientprotocol.com/protocol/v1/tool-calls.md) |
| End of a turn | The `session/prompt` response carries only `stopReason`: `end_turn`, `max_tokens`, `max_turn_requests`, `refusal`, `cancelled`. The final text is whatever message chunks came before it. | READ [prompt turn](https://agentclientprotocol.com/protocol/v1/prompt-turn.md) |
| Permissions | The agent MAY send `session/request_permission` with the tool call and a list of options, each of kind `allow_once`, `allow_always`, `reject_once` or `reject_always`. The client answers with the chosen `optionId`, or `cancelled`. The agent remembers "always" answers. The spec says clients "MAY automatically allow or reject permission requests according to the user settings", and that automatic approval should not rely only on a title or an option name. There is no way in the schema to hand the agent an allow list or a deny list before the run. | READ [tool calls](https://agentclientprotocol.com/protocol/v1/tool-calls.md) |
| Usage and cost | `usage_update` carries `used` and `size` (context tokens) and an optional `cost` with `amount` and `currency` (a currency code or a unit such as credits), cumulative for the session and including child sessions. Input and output tokens per turn are a separate RFD that is still a draft. | READ [prompt turn](https://agentclientprotocol.com/protocol/v1/prompt-turn.md), [session usage RFD](https://agentclientprotocol.com/rfds/session-usage.md) |
| Not in the schema | A JSON Schema for the final answer; a limit on turns, time or budget set by the client; an exact tool list. "Quotas and Limits" and "Session options" exist only as RFD titles without a stabilised mark. | READ [schema v1](https://agentclientprotocol.com/protocol/v1/schema.md) (the part read), [index](https://agentclientprotocol.com/llms.txt) |
| Auth | `authenticate`, `auth/status`, `logout`, and a stabilised "terminal authentication" method. Whether the client ever holds the agent's credential was not read. | titles READ; detail UNVERIFIED |
| Cancel | `session/cancel` notification; the agent must answer the open prompt with `cancelled`. | READ [prompt turn](https://agentclientprotocol.com/protocol/v1/prompt-turn.md) |

**Who speaks it on the agent side** (READ [agents page](https://agentclientprotocol.com/get-started/agents.md), 57 entries; the page does not use the words "native" or "adapter", so the split is read from its command column):

| CLI | How | 
|---|---|
| Claude Code | Only through an adapter, `claude-agent-acp`, built on the Claude Agent SDK, which runs the Claude Code CLI (needs Claude Code 2.1.328 or newer). The README says nothing on API key versus subscription login. READ [README](https://raw.githubusercontent.com/zed-industries/claude-agent-acp/main/README.md) |
| Codex CLI | Only through an adapter, `codex-acp` |
| Gemini CLI | Its own flag: `gemini --acp` |
| GitHub Copilot CLI | Its own flags: `copilot --acp --stdio`, marked public preview |
| OpenCode | Its own command: `opencode acp` |
| Cursor, Goose, Qwen Code, Factory Droid, Cline | Listed with a link to a setup guide; the page names no adapter, so support is in the product itself. The commands were not read. |
| Kiro CLI, Augment, Mistral Vibe, Junie, Grok Build, Kimi, Qoder, OpenHands | Their own commands (`kiro-cli acp`, `auggie --acp`, `vibe-acp`, `junie --acp true`, `grok agent stdio`, `kimi acp`, `qoder --acp`, `openhands acp`) |
| Amp, Aider, Devin CLI | Not on the page |

**Who speaks it on the client side** (READ [clients page](https://agentclientprotocol.com/get-started/clients.md)): editors (Zed, JetBrains IDEs, plugins for Neovim, Emacs, VS Code and others) and, by now, a long list of non-editor clients: terminal tools, desktop workspaces that run several agents in worktrees, phone apps, chat bridges, team and automation tools, remote-access daemons. Orca, Paradev, Devin Desktop, Happy and Perch, all named in earlier notes of this folder, are on the list. So "a local orchestrator as an ACP client" is an established use, not only an editor feature.

**What a local tool with no server can do with ACP:** everything. It starts the agent as a child process and talks over stdio. No network endpoint is involved.

### 3.2 A2A, MCP, AMP and others

These were not read again for this note; `2026-12-09-agents-on-boards.md` section 2.5 holds the primary-source findings. In short, from that note:

| Protocol | What it standardises | For a local tool with no public server |
|---|---|---|
| A2A | One agent service calling another over HTTP (JSON-RPC, task states, streaming). Jira uses A2A 1.0 to call hosted third-party agents. | The Jira direction needs a hosted service that Atlassian can reach: not possible. Whether any coding CLI offers an A2A endpoint on localhost: UNVERIFIED. It is not how a host drives a CLI. |
| MCP | An agent calling tools and data sources. | Fully usable: most CLIs in this note are MCP clients (stated on the pages read for Claude Code, Codex, Copilot, Amp, Grok Build; not read for Aider; Multica says it cannot manage MCP for seven of its tools, Amp and Copilot CLI among them), and the host already gives runs their MCP servers (`mod.rs:108-109`). MCP is the tool side, not the runtime side. A CLI run "as an MCP server" (Codex has such a mode by name) would give the host one tool call with no event stream: UNVERIFIED and not a fit. |
| AMP (Atlassian) | Not a wire protocol; an umbrella name for patterns. | Nothing to implement. |
| Codex app-server | One vendor's JSON-RPC between a client and Codex (section 2.1). | Usable locally over stdio. Product-specific, versioned with Codex; not a standard others implement, as far as the page read says. |
| AG-UI, others | Agent to user interface. | Not read. UNVERIFIED. An "ACP to AG-UI" connector is listed on the ACP clients page. |

### 3.3 Can one protocol replace per-CLI adapters?

**ACP is the only candidate.** One ACP client in the host would reach Gemini CLI, Copilot CLI, OpenCode, Cursor, Goose, Qwen Code, Kiro, Droid and some forty more without one line per CLI, and Claude Code and Codex through adapters that someone else maintains.

What the host would get through ACP: start with cwd and prompt; typed events for messages, thoughts, tool calls with kind and status, plans and sub-agent sessions (richer than `RunEvent` today); session id; resume where the agent offers it; per-session MCP servers; a client system prompt where the agent offers it; cancel; cost where the agent reports it; and, new for ikeTerm, a permission request the host can answer during the run.

What would be lost or weakened against the native Claude adapter:

| Host need | Native Claude adapter | Through ACP |
|---|---|---|
| Schema-constrained final answer (workflow steps and proposals need it, `tasks.rs:655-664`) | `--json-schema` | Not in the protocol. The host would have to ask in the prompt and check the text itself. |
| Exact tool list, no MCP (`tools_only`) | `--tools`, `--strict-mcp-config` | Not in the protocol. Only by denying each permission request, which is weaker: a tool the agent does not ask about still runs. |
| Permission mode before the run | `--permission-mode` | Kept in part: an agent may offer its own modes (`modes` in the `session/new` answer, `session/set_mode`). The names and meanings are each agent's own, and v2 drops the session-modes page. |
| Allow and deny lists before the run | flags | Not in the protocol. The host answers requests one by one; what the agent asks about is the agent's choice ("MAY"). |
| Turn and budget limits | flags | Not in the protocol; the host can only cancel. |
| Cost and tokens | `total_cost_usd`, turns | Optional per agent; context size plus optional cost; no per-turn tokens yet. |
| Resume | always | Optional capability per agent. |
| The fence around the host's files | Claude's sandbox via `--settings` | Not in the protocol; each agent's own sandbox must be configured its own way. |
| Subscription login for Claude | the user's own `claude` binary, as a terminal tab uses it | The Claude adapter goes through the Agent SDK, which Anthropic's page says developers should use with API keys (section 5). A terms question the native adapter does not raise. |
| Usage-limit events | parsed | Not in v1 (an RFD title only). |
| Stability | flags documented, stream partly | v1 stable, v2 in preview and changing. |

So ACP gives breadth and a mid-run permission channel, and gives up exactly the controls ikeTerm's workflow engine is built on. It suits "run this agent and show me what it does"; it does not yet suit "run this step under these limits and return this shape".

## 4. SDK and API runtimes (question C)

| SDK | What it is | Adds over the CLI | Host is Rust | Billing | Mark |
|---|---|---|---|---|---|
| Claude Agent SDK | Python and TypeScript only. "A library that runs the Claude Code binary." | Per the docs: structured outputs, tool approval callbacks, native message objects, hooks as code, sessions, sub-agents, plugins. | Not usable in-process. The docs say that from another language one should "run the CLI as a subprocess with the `-p` flag". A Node or Python sidecar would be a second runtime to ship on three systems. | The overview says third-party developers may not offer claude.ai login or rate limits "including agents built on the Claude Agent SDK" unless approved, and to use API keys. Governed by the Commercial Terms. | READ [overview](https://code.claude.com/docs/en/agent-sdk/overview.md), [headless](https://code.claude.com/docs/en/headless.md) |
| Codex SDK | Named by the docs as the choice for automation and CI; `CODEX_API_KEY` works with "the TypeScript SDK". Whether it starts the CLI, and other languages: not read. | n.r. | n.r. | API key recommended for automation. | READ [app-server](https://learn.chatgpt.com/docs/app-server), [non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode); rest UNVERIFIED |
| Codex app-server | Not an SDK: a JSON-RPC process any language can drive over stdio (section 2.1). | Approvals during the run, steering, several turns in one process, schema per turn, rate-limit reads. | Usable from Rust: JSON Lines on a child's stdio, and schema generators (`generate-json-schema`). | ChatGPT login or API key; "never permitted for commercial or hosted services"; local and open-source apps may go on. | READ [app-server](https://learn.chatgpt.com/docs/app-server) |
| OpenAI Agents SDK, Qwen SDKs, Amp SDK, OpenCode server API | Exist by name. | n.r. | n.r. | n.r. | UNVERIFIED |
| Raw model APIs ("API execution adapters" in goal v3.0 line 973) | The host would run its own agent loop and tools. | Full control. | Any HTTP client. | API key only; never a subscription. | Not researched. It is a different product decision: ikeTerm would then own an agent, which it does not today. |

Conclusion for ikeTerm: an SDK gives nothing a Rust host cannot get from the CLI's own process interface (`claude -p` with a permission tool; `codex app-server`), costs a second language runtime, and for Claude moves the product from "the user's own binary and login" to "a developer product that should use API keys".

## 5. Terms of use, as read today

**Anthropic.** READ [legal and compliance](https://code.claude.com/docs/en/legal-and-compliance.md) (no date on the page). The page now has a section on products that run Claude Code. In paraphrase:

- Preinstalling or running Claude Code in a product needs agreement to the Commercial Terms and two conditions: the binary is not modified and no built-in authentication method is removed or restricted; and the product does not pay for, resell or intermediate Claude usage: each end user authenticates with their own API key, subscription credentials or cloud-provider credential, billed to them.
- A product may say in plain text that it runs Claude Code. It may not use the Claude Code or Anthropic names or logos in its own product, feature or company name, or suggest endorsement.
- OAuth login is "intended exclusively" for subscribers and "ordinary use of Claude Code and other native Anthropic applications". Developers of products "should use API key authentication". Third-party developers may not offer Claude.ai login in their applications, route requests through subscription credentials on users' behalf, or "collect, store, or intermediate" credentials or session tokens.
- The page adds that this does not prevent "an end user from signing in to the unmodified Claude Code binary with their own Claude subscription", including where a platform hosts Claude Code as described above.
- Plan limits "assume ordinary, individual usage of Claude Code and the Agent SDK". Anthropic may enforce without notice. For a specific case: contact sales.

Reading for ikeTerm (an inference, not legal advice): what the Claude adapter does (start the user's installed, unmodified `claude`; never read or keep a token, `claude.rs:5-7`; billing to the user) is closer to the permitted pattern than the page read on 2026-12-03 suggested. It is not a verdict. Four points stay open. First, the condition forbids a product to "remove, disable, or restrict any authentication method built into it", and names the user's own API key; ikeTerm takes `ANTHROPIC_API_KEY` out of the environment of what it starts (`claude.rs:263`, `phone.rs:344`, and `drop_api_key` at `src-tauri/src/claude.rs:55-57` and `src-tauri/src/claude.rs:175-177`). A request can put the key back (`claude.rs:274-277`), and for Ask it is a user setting, but whether removing it by default counts as restricting a method is for Anthropic to say. The others: whether the Commercial Terms must be accepted by ikeTerm's owner before distribution; whether many parallel headless runs are "ordinary, individual usage"; and what happens to subscription login in `-p` when `--bare` becomes the default. The account folders ikeTerm keeps (`sandbox.rs:18-20`) hold Claude Code's own files, written by Claude Code; whether that counts as "storing credentials" is a question for Anthropic, not answered by the page.

**OpenAI.** READ [non-interactive mode](https://learn.chatgpt.com/docs/non-interactive-mode), [auth](https://learn.chatgpt.com/docs/auth.md), [app-server](https://learn.chatgpt.com/docs/app-server). `codex exec` uses the saved login by default. API keys are "the right default for automation"; the ChatGPT login in automation is for cases that need to run as the user's Codex account, on trusted machines, never on public repositories. App-server authentication is not permitted for commercial or hosted services; local or open-source apps may continue. No sentence addresses a third-party local desktop tool that starts `codex exec` with the user's saved login: UNVERIFIED. OpenAI's general terms pages were not read.

**Others.** No terms page of Google, GitHub, xAI, Amp, OpenCode, Block or Qwen was read. UNVERIFIED for all.

## 6. How comparable products solved it (question D)

| Product | Mechanism | Evidence | Mark |
|---|---|---|---|
| **Multica** (Go daemon, 31 CLIs) | A mix. The daemon's agent package has one file group per CLI (`claude.go`, `codex.go`, `copilot.go`, `cursor.go`, `amp.go`, `antigravity.go`, and more) next to a shared ACP group (`acp_session.go`, `acp_usage.go`, `acp_terminal.go`, `acp_effort.go`, `acp_deliverable.go`). Its docs name ACP for Devin CLI and MiniMax Code, a native NDJSON app-server protocol for ZCode, and hooks files for steering Antigravity and Cursor Agent. So: native drivers for the big CLIs, ACP as the shared path for CLIs that only offer ACP. Resume: it stores the session id each tool returns; an ACP agent without session loading starts fresh. MCP managed by Multica is not available for seven tools. Gemini CLI "was removed from the built-in tools"; no reason given. Permissions: prompts are auto-answered and the sandbox is off (from the earlier note). **Its Claude driver** (behaviour, from the source): `-p` with stream-json for both output and input, the prompt as one user message on stdin, `--permission-mode bypassPermissions`, permission control requests answered "allow" on stdin by the daemon, the question tool disallowed, `--resume`, `--model`, `--effort`, `--max-turns`, a daemon-owned `--settings` and strict MCP config, the brief written into a per-task `CLAUDE.md`. It reads tokens per model from the result and reports no dollar cost. It reads no credential and never names the API key variable. **Its Codex driver**: not `codex exec` but `codex app-server` over stdio; thread start and resume, steering with `turn/steer`, interrupt then kill to cancel; approval policy and sandbox left to the user's own Codex config; MCP servers written into the config file under `CODEX_HOME` (file mode 0600) to keep secrets out of the arguments; tokens from turn notifications. How it answers Codex approval requests is in the part of the file that was not read. | READ file names in `server/pkg/agent` through the GitHub API (cut after the `cursor_*` files); READ [claude.go](https://raw.githubusercontent.com/multica-ai/multica/main/server/pkg/agent/claude.go) and the first 100,000 of 167,000 characters of [codex.go](https://raw.githubusercontent.com/multica-ai/multica/main/server/pkg/agent/codex.go), both through the summarising fetch tool; READ [providers](https://multica.ai/docs/providers); earlier note `2026-12-09-agents-on-boards.md` section 3.6. Multica's licence allows ideas only; no code is reproduced here. | READ in part |
| **Zed** | ACP only for external agents. They "run as separate processes that communicate with Zed over ACP"; the agent "usually owns its own runtime, auth, model selection, tools, and native configuration". Zed's own profiles and skills do not apply to them; MCP servers "may be forwarded"; tool permissions "depend on the agent"; model and effort controls appear only when the agent offers them. Claude and Codex come through adapters (section 3.1). | READ [external agents](https://zed.dev/docs/ai/external-agents) | READ |
| **Orca, Paradev, Devin Desktop, Happy, Perch** | Listed as ACP clients on the ACP site. Whether ACP is their main path or one of several was not read. | READ [ACP clients](https://agentclientprotocol.com/get-started/clients.md) | READ (listing only) |
| **Conductor, Warp, Vibe Kanban** | Which CLIs they support is in `2026-12-09-platform-and-goal.md` (Conductor: Claude Code, Codex, Cursor, OpenCode, Muse Code, Antigravity; Warp: its own agent, Claude Code, Codex, Gemini CLI, OpenCode; Orca: more than 30). By what mechanism they drive each CLI is not stated in the pages that note read, and was not read here. | sibling note sections 2.2, 2.6, 2.7 | UNVERIFIED (mechanism) |

Pattern: nobody with many CLIs uses one mechanism. The product with the deepest control (Multica) keeps native drivers for the CLIs that matter and uses ACP for the long tail. The product that is ACP-only (Zed) says in its own docs that permissions, tools, models and configuration then belong to the agent.

## 7. Common contract: what the host needs, per CLI

Rows are what the host sends or reads today (`tasks.rs:640-665`, `mod.rs:81-175`). Cells: **N** native, **W** via workaround, **X** not possible as far as the page read says, **?** unknown (not read or not stated). Every cell rests on the sources of section 2; "?" is frequent because the eight other CLIs were read on one or two pages each.

| Host need | Claude Code | Codex | Gemini | Copilot | Grok Build | OpenCode | Amp | Aider | Goose | Qwen |
|---|---|---|---|---|---|---|---|---|---|---|
| Start with cwd and prompt on stdin | N | N (`exec -`) | N | N | ? (argument shown) | ? (argument shown) | N | W (`--message-file`) | N (`-i -`) | ? |
| Stream of typed events | N | N | N | W (JSON Lines, types undocumented) | W (stream exists, undocumented) | ? | N (fields n.r.) | X | N (events n.r.) | ? |
| Final result text | N | N (`-o` file or last message) | N | N | N | N | N | W (stdout text) | N | ? |
| Schema-constrained result | N | N (`--output-schema`) | ? (not on page) | ? (not on page) | ? | ? | ? | X | ? (recipes may; n.r.) | ? |
| Session id and resume by id | N | N | N | N | N | ? | ? | ? | W (by name) | ? |
| Permissions before the run: mode | N | N (sandbox + approval policy) | N (approval mode) | N | W (only all-or-ask seen) | ? | ? | X (`--yes` only) | ? | ? |
| Permissions before the run: allow and deny lists | N | W (command rules, different model; n.r. in detail) | W (policy engine; n.r.) | N | ? | ? | ? | X | ? | ? |
| Exact tool list, no MCP | N | ? | W (`--allowed-mcp-server-names`) | N (`--available-tools`) | ? | ? | ? | X | W (`--with-builtin`) | ? |
| Answer a permission request during the run | W (`--permission-prompt-tool`, or hook) | W (only in app-server, not in `exec`) | W (through ACP) | W (through ACP) | W (through ACP) | W (through ACP or its server) | X in execute mode (run fails) | X | W (through ACP) | W (through ACP) |
| Limits: turns | N | ? | ? (exit code 53 exists) | ? | ? | ? | ? | X | ? | ? |
| Limits: budget | N | ? | ? | ? | ? | ? | ? | X | ? | ? |
| Limits: wall time | W (host's own timer, `claude.rs:780`) | W (same timer) | W | W | W | W | W | W | W | W |
| OS sandbox | N on macOS, Linux; X on native Windows | N on macOS, Linux, Windows | ? (flag exists) | ? | ? | ? | ? | X | ? | ? |
| Cost in USD | N (estimate) | X (tokens only) | ? (statistics) | ? | ? | ? | ? | ? | ? | ? |
| Token counts | N | N | N | ? | ? | ? | ? | ? | ? | ? |
| Model choice | N | N | N | N | N | ? | W (a mode, not a model, per Multica) | N | N | ? |
| Sub-agent visibility | N (`parent_tool_use_id`) | ? | ? | ? | ? | ? | ? | X | ? | ? |
| Cancel by signal | N | ? (app-server has `turn/interrupt`) | ? | N (exit codes 130, 143 documented) | ? | ? | N (exit 1 on signals) | ? | ? | ? |
| Interactive PTY mode, state observable | N (hooks) | ? | ? | ? | ? | ? | ? | X (no hooks seen) | ? | ? |
| Agent or role input (extra system text, per-run MCP) | N | ? (profiles, `AGENTS.md`; n.r.) | ? | W (`--agent`) | ? | W (agents) | W (`--mcp-config`) | X | W (recipes, extensions) | ? |
| Per-account config folder by env var | N (`CLAUDE_CONFIG_DIR`) | N (`CODEX_HOME`) | ? | N (`COPILOT_HOME`) | ? | ? | ? | ? | ? | ? |
| Ignore repo-level settings for a run | N (`--setting-sources user`) | W (`--ignore-rules`, `--ignore-user-config`; project config n.r.) | ? | ? | ? | ? | ? | ? | ? | ? |

Codex is the only other CLI with N on the four rows the workflow engine cannot do without (stdin prompt, typed events, schema-constrained result, resume by id). It also has a native sandbox on Windows, where Claude Code has none. Two limits on that statement: the "exact tool list, no MCP" row is unknown for Codex, so plain runs and workflow steps are covered by what was read and proposal runs are not; and "has a sandbox" is not yet "can fence the host's data folder", which needs the beta permission profiles of section 2.1.

## 8. Options for the Runtime Adapter in Architecture v2

| Option | Cost | Risk | Keeps | Loses |
|---|---|---|---|---|
| **(a) One native adapter per CLI behind the existing trait; add one or two** | Per CLI: a command builder, a parser, a permission and sandbox mapping, real-account tests on three systems. The process supervisor can be shared once it is lifted out of `claude.rs`. Each CLI then costs upkeep for ever: these CLIs release weekly or faster. | Version churn times the number of CLIs. A solo project cannot carry many. | Every control each CLI has: schema, limits, lists, sandbox, cost. The user's own login for each. | Breadth. Two or three CLIs is the realistic ceiling. |
| **(b) An ACP adapter as the general path, plus the native Claude adapter** | One JSON-RPC client over stdio (a Rust SDK at 1.0 exists by title), a mapping from ACP updates to host events, a policy that answers permission requests, a way to answer from the Desktop. Roughly the size of the Claude adapter, once. | ACP v2 is in preview and changes the surface. Per-agent differences move from "the adapter knows" to "the capability says". Claude and Codex through ACP ride on third-party adapters and, for Claude, on the Agent SDK's terms. | Breadth (fifty-odd agents), typed events, a permission channel during the run. | Schema-constrained answers, exact tool lists, lists before the run, limits, a uniform fence, reliable cost (section 3.3). Workflow steps and proposals could not run on it as they are built today. |
| **(c) SDK-based adapters** | A Node or Python sidecar shipped and updated on three systems, plus an IPC layer. | Terms: the Agent SDK is for API keys unless approved. A second runtime to secure. | In-process callbacks. | The user's subscription for Claude; simplicity. Gains nothing a process interface does not give a Rust host. |
| **(d) Stay Claude-only; harden the contract so a second adapter is cheap** | Small: move Claude words out of the core, widen events and caps, extract the supervisor. No new upkeep. | The contract is "proved" only against a fake adapter that was written to fit it (`fake.rs:1-2`). Principle 10 stays a claim. The whole product depends on one vendor's flag surviving (`--bare`, section 2.2). | Everything. | Evidence. |

### Recommendation

**(d) now, proved by one native second adapter from (a): Codex, through `codex exec --json`. Keep ACP as a named third path for later, for observed and interactive runs only, not as the general path.**

Reasons:

1. The architecture document needs a contract, and a contract with one real implementation is a description of that implementation. One real second runtime is the cheapest honest test of principle 10. More than one is upkeep that a one-person project should not take on before there is demand.
2. ACP cannot carry the workflow engine today. Steps and proposals need a schema-constrained answer and a fixed tool set (`tasks.rs:655-664`); neither is in the protocol. Choosing ACP as the general path would mean either weakening the engine to prompt-and-hope, or running the engine only on Claude anyway.
3. ACP is still the right long-tail answer, and Multica's source shows the same split. The contract should therefore be shaped so that an ACP adapter fits later: typed content events, an answer channel, capabilities as facts. All three are also needed by the Codex adapter or by ikeTerm's own Agents view, so nothing is built on speculation.
4. An SDK adds a runtime and a terms problem and no capability.

### The cheapest second runtime: Codex CLI

Why Codex and not another:

- It is the only other CLI that fits the four hard rows natively: prompt on stdin (`codex exec -`), JSON Lines events, `--output-schema`, `codex exec resume <id>`. A workflow step can run on it unchanged in principle.
- It reports a thread id at the start and token usage at the end of each turn, which map onto `Started` and a widened `Usage`.
- It has a per-account folder (`CODEX_HOME`), so the account model carries over.
- It has an OS sandbox on all three systems, including native Windows, where Claude Code has none. Its default in `exec` is a read-only sandbox, which is the safe default the host wants.
- Every multi-CLI product in this folder's notes that was checked supports it (Multica, Orca, Conductor, Warp, Zed). It is open source and written in Rust, and its headless mode is documented as a product feature for scripts.

What is **not** proven for Codex by today's reading, in order of weight:

1. **The fence.** ikeTerm's fence exists so a run cannot read the host's own files (`sandbox.rs:1-5`). Codex can deny reads of a path only through permission profiles, which are beta, are selected by a config key and not by a documented per-run flag, and are switched off by `--sandbox`. Until this is tried, a Codex run must count as unfenced, and "only fenced runs" must refuse it.
2. **Proposal runs.** They need exactly a given tool set and no MCP server (`tasks.rs:659-660`). No Codex equivalent was found on the pages read. The adapter must refuse `tools_only` until one is found; plan proposals stay on Claude.
3. **What `exec` does when a command needs approval.** Not stated. The adapter should start with the approval policy `never` inside a sandbox, so the question does not arise.
4. Limits, cost, sub-agents, signals: section 11.
- The user's own ChatGPT login works in `exec` without the host touching a token, the same stance as the Claude adapter.

What it would force the contract to face, which is the point of the exercise: no cost in dollars; no turn or budget flag; permissions that are a sandbox mode plus an approval policy, not tool lists; a different instruction-file and agent-definition model; no hooks known for the terminal UI. Each of these is a place where the core today speaks Claude.

Runner-up: Copilot CLI (best permission-rule match, ACP built in) but no documented event schema and no schema-constrained answer. Gemini CLI has the closest stream to Claude's but no schema-constrained answer on the page, an unclear ACP flag, and Multica dropped it.

A staged path for Codex, cheapest first: `codex exec --json` for headless runs with permissions set before the run (no answer channel needed). Only if approvals during the run become a requirement: `codex app-server`, which also brings steering; it needs the answer channel of section 9 and its schemas are tied to the Codex version. Note that Multica, with far more adapter experience, drives Codex through app-server and not through `exec` (section 6): it wanted steering, warm processes and resume control. ikeTerm's contract today is one process per run with no steering, which is what `exec` gives; the choice should be revisited if steering enters the contract.

## 9. What would have to change in the contract

### 9.1 Changes the Codex adapter (or any second runtime) forces

| # | Today | Problem | Change |
|---|---|---|---|
| 1 | `AdapterCaps` has four facts (`mod.rs:207-215`); `Registry::start` checks only mode and resume (`mod.rs:348-353`) | A second adapter silently ignores `json_schema`, `tools_only`, `agent`, `mcp_config`, `append_system_prompt`, `effort`, turn and budget limits, and the fence. A proposal run without `tools_only` would have every tool. | Caps become the list of request features an adapter honours (schema result, exact tool set, tool rules, turn limit, budget limit, cost, tokens, effort, agent definition, per-run MCP, extra instructions, fence, answer channel). `Registry::start` refuses a request that needs a feature the adapter lacks. Security-relevant features (exact tool set, fence) must refuse, never degrade. |
| 2 | `Usage { cost_usd: f64, turns: u32 }` (`mod.rs:170`); stored as `cost_usd` and `turns` (`tasks.rs:794`) | Codex reports tokens and no dollars; a cost of 0.0 would read as "free". | Cost becomes optional; token counts (input, cached input, output, reasoning) are added. A budget in USD is then a feature only some adapters have (`mod.rs:75`). |
| 3 | `Permissions.mode: Option<String>` documented as the runtime's own word (`mod.rs:66-67`); the adapter checks Claude's six names (`claude.rs:148`, `claude.rs:210-212`) | The core, the grants and the Desktop pass Claude vocabulary. Codex has `read-only`, `workspace-write` and an approval policy. | A small host-level vocabulary (for example: read only, edit files, edit and run commands; ask or never ask) that each adapter maps to its own flags, with the runtime's own word allowed only as an adapter-specific extra. |
| 4 | `allow` and `deny` are Claude rule strings such as `Bash(git status)` (`mod.rs:68-69`, `claude.rs:214-223`) | Not portable; Codex has command rules of another shape, Copilot another syntax. | Keep them as "rules in the runtime's own syntax", tagged with the runtime they were written for, and gate on a cap. Do not invent a common rule language now. |
| 5 | `account` means a `CLAUDE_CONFIG_DIR` folder (`mod.rs:93-94`, `claude.rs:270-273`) | The idea ports (`CODEX_HOME`), the folder does not: an account belongs to one runtime. | An account record names its runtime; the adapter turns it into its own variable. |
| 6 | `agent` is a Claude agent name and the adapter reads `.claude/agents/<name>.md` (`mod.rs:106-107`, `agentfile.rs:12-20`); `engine.rs:273` lists the runtimes that may do this | Role definition is Claude's file format, and the core hard-codes who supports it. | The host resolves an Agent Definition (goal v3.0 section 6.2) to neutral parts: instructions text, tool set, MCP servers, model. The adapter receives those. `engine.rs:273` becomes a cap check. |
| 7 | `mcp_config` is Claude's `--mcp-config` JSON (`mod.rs:108-109`) | Codex configures MCP in its own config format. | A neutral list of servers (name, command or URL, arguments, environment), which is also what ACP's `mcpServers` takes. |
| 8 | `HookEvent` has Claude's hook fields (`mod.rs:219-223`); `RuntimeAdapter::hook` (`mod.rs:263-266`); `RegistryOptions` documents Claude (`mod.rs:249-250`) | Claude's hook model sits in the trait. | Keep the method as an opaque "side-channel message for a run" with a JSON payload; the Claude adapter owns its meaning. |
| 9 | Sandbox API of the host calls `runtime::claude::sandbox` directly (`tasks.rs:479`, `tasks.rs:484`, `monitors.rs:7`, `phone_ops.rs:7`, `phone_web.rs:636`) | The user's fence settings (on or off, allowed domains, only fenced runs) are a host policy stored in the host's folder, implemented by one adapter. | The policy (`SandboxSet`) moves to the host. Each adapter gets it and reports whether it can enforce it on this machine; "only fenced runs" is then checked per adapter. For Codex the mapping is a permission profile (deny on the host's data folder, network domain rules), written into a config file under the run's `CODEX_HOME`, as Multica does for MCP. Profiles are beta and untried here; that decides whether a Codex run can be called fenced. |
| 10 | The process supervisor lives in `claude.rs` (`claude.rs:411-737`): groups, job object, stop steps, line reader, orphan notes | A second CLI adapter needs all of it unchanged. | Lift it into a shared module that takes a command spec and a line parser. This is the largest piece of reuse and has no design risk. |
| 11 | `"claude"` is the default runtime in four places (`engine.rs:247`, `orchestrator.rs:125`, `tasks.rs:711`, `subtask.rs:97`) | A default is fine; four copies are not. | One host setting. |
| 12 | Limit detection by English text and `Outcome::LimitReached` (`claude.rs:310-329`, `mod.rs:158-159`, `mod.rs:172`) | The event is neutral enough; the detection is Claude's and stays in the adapter. Codex has rate-limit reads only in app-server. | No change to the event. Adapters without the signal never send it. |

### 9.2 Changes worth making in the same pass, so that ACP or an approval channel fits later

| # | Today | Change |
|---|---|---|
| 13 | `RunHandle` has only `cancel` (`mod.rs:183-185`); `RunState::Waiting` says a run waits but nothing can answer it (`mod.rs:147-148`) | Add an event "the runtime asks: tool, summary, options" and a handle method "answer request N with option X". Needed by Codex app-server, by ACP (`session/request_permission`), and by Claude's `--permission-prompt-tool`. It is also the basis of approval from the Desktop or the phone. |
| 14 | `RunEvent` has no content events (`mod.rs:163-175`); the Claude parser drops assistant and tool messages (`claude.rs:335-356`) | Add neutral events: message text, tool call started and finished (kind, title, status, never raw arguments by default, as `ToolDenied` already reasons at `mod.rs:167`), plan, and a parent id for sub-agent activity. ACP's update kinds and tool kinds (section 3.1) are a tested vocabulary to borrow the shape from. Goal v3.0 asks for "event-driven and fully observable" (line 80). |
| 15 | The three direct `claude` callers (`src-tauri/src/claude.rs:35-62`, `src-tauri/src/claude.rs:169-180`, `phone.rs:327-350`) | Not part of the adapter question, but they fix the bot and Ask to Claude outside the contract. Either route them through an adapter later ("one-shot, no tools, schema answer" is a request the contract can express) or state in Architecture v2 that they are Claude-only on purpose. |

### 9.3 What must stay out of the core

Everything that is a Claude Code word or mechanism stays inside `runtime/claude*`: `--setting-sources`, `--settings` JSON and its merge (`interactive.rs:32-65`), the hook names (`interactive.rs:16`), `--strict-mcp-config`, `--session-id` as a UUID (`claude.rs:157-165`), the permission mode names, `Bash(...)` rule syntax, `.claude/agents` files, `CLAUDE_CONFIG_DIR`, `ANTHROPIC_API_KEY` removal, `DISABLE_AUTOUPDATER`, the usage-limit sentence, `stream-json` message types, the sandbox settings format and the Windows settings spill (`sandbox.rs:244-256`). The same rule for Codex: `thread_id`, sandbox mode names, `CODEX_HOME`, `auth.json`, rollout files.

Equally, three things should not enter the core because a second runtime tempts them: a common permission-rule language, a common session-file format, and a price table to turn tokens into dollars (Multica does this; it is a maintenance item and an accuracy claim ikeTerm does not need yet).

## 10. Risks

| Risk | What the sources say | Consequence |
|---|---|---|
| **Terms** | Section 5. Anthropic permits products that run the unmodified binary with each user's own login, under the Commercial Terms and with no intermediation; plan limits assume ordinary individual use. OpenAI recommends API keys for automation and has no sentence on a local third-party tool using `exec` with the saved login. | Keep both adapters on "the user's own installed binary, the user's own login, no token ever read". Review the default removal of `ANTHROPIC_API_KEY` (`claude.rs:263`) against the "do not restrict any authentication method" condition. Ask both vendors before any wide distribution. Never route through an SDK with subscription credentials. |
| **Subscription login in headless mode can end** | `--bare` "will become the default for `-p` in a future release" and bare mode never reads the OAuth login. | The Claude adapter could stop working with a subscription after one Claude Code update. Watch the changelog; a second runtime is also insurance here. |
| **Credential storage** (how each CLI keeps the login) | Claude Code: a `.credentials.json` store in the config folder, and the keychain on macOS (earlier research). Codex: plaintext `~/.codex/auth.json` or the OS store, user's choice; "treat it like a password". Copilot: a GitHub token from the environment in programmatic mode. Amp: a long-lived access token in `AMP_API_KEY`. Grok Build: `grok login` cache or `XAI_API_KEY`. Others: not read. | The host must fence each runtime's credential files from its own runs (today done for Claude profiles and the keychain, `sandbox.rs:185-189`). With Codex's file store, an agent that can read `~/.codex/auth.json` can leak the login. Per-account folders multiply these files. API keys passed by environment are visible to every tool the agent starts. |
| **Auto-approved permissions** | Every CLI has a switch that removes all prompts: Claude `bypassPermissions` (refused by the adapter, `claude.rs:207-209`), Codex `--dangerously-bypass-approvals-and-sandbox` / `--yolo`, Gemini `--approval-mode=yolo`, Copilot `--allow-all` / `--yolo` / `COPILOT_ALLOW_ALL`, Grok Build `--always-approve`, Aider `--yes`. Multica and, by default, Orca run agents this way (earlier notes). Codex and Copilot also offer an automatic reviewer (`--approve-for-me`, `--assisted-approval`), which is a model deciding, not a person. ACP lets a client auto-allow by setting. | Each new adapter must refuse its bypass switch in code, as the Claude adapter does, and must strip it from user-supplied arguments. "Never auto-approve silently" is a product rule that the contract should state once, not per adapter. |
| **Default sandbox** | Claude Code: off by default, none on native Windows. Codex: read-only sandbox by default in `exec`, network off by default, native on all three systems. Gemini: `--sandbox` off by default. Others: not read. | ikeTerm's fence exists only for Claude and only off Windows. A Codex adapter would be the first fenced run on Windows, if Codex can hide the host's data folder (unknown). Until each adapter can enforce the fence, "only fenced runs" must refuse it. |
| **Prompt injection** | A repo's own files configure every one of these agents (`AGENTS.md`, `GEMINI.md`, hooks, MCP lists, project config). Claude Code runs a repo's hooks in `-p` with no trust dialog unless told otherwise. | Each adapter needs its equivalent of `--setting-sources user` (`claude.rs:181-183`): for Codex the flags that ignore rules and config must be checked against project-level config. Instruction files cannot be switched off in most CLIs; treat repo content as untrusted input in every design. |
| **Windows** | Claude Code has no sandbox on native Windows. npm-installed CLIs start through `cmd.exe` with its 8191-character limit and its own quoting (`sandbox.rs:242-243`, `claude.rs:812-814`). Codex has a native Windows sandbox with two legacy fallbacks; WSL1 is unsupported. Orca's docs say local chats end with the app on Windows (earlier note). | Every adapter needs its own Windows test of argument passing, process-tree kill and sandbox. Budget it per CLI. |
| **Version churn** | Multica pins minimum versions per CLI for one feature. Amp states no backward compatibility. Cursor's CLI docs now redirect to another vendor's site. OpenCode's docs and install path changed generation. Gemini CLI was dropped by Multica. ACP v2 is in preview. Codex's app-server schema is per version. | Tolerant parsers (as `claude.rs:297-298`), a "tested versions" list per adapter (as `src-tauri/src/claude.rs:64-66`), and few adapters. This is the main argument against option (a) at scale. |
| **Testing without real accounts** | Nothing in the sources helps: every real run needs a login. | Keep the pattern already in the repo: a scripted stand-in binary for the command builder and parser (`claude.rs:812-834`), the fake adapter for the engine (`fake.rs`), and named manual tests with a real account. Record real output lines of each CLI version as fixtures for the parser. A contract test suite that every adapter must pass against a stand-in is the cheapest guard for the new caps. |
| **Two vendors' data paths** | With Codex, code and prompts go to OpenAI under the user's own account. | A per-task or per-repo choice of runtime is also a data-handling choice; the Desktop should show which runtime a run uses. |

## 11. What could not be verified

About the research itself:

- Six helper agents were stopped by a usage limit before reporting. Their partial work was not read. Everything above was read afterwards by one agent, with fewer pages per subject than planned.
- All web pages came through a summarising fetch tool. Long pages were cut: the ACP schema (first 100,000 of 215,000 characters), the Codex app-server page (two parts of 173,000 characters; about 27,000 in the middle unread), the Claude sandbox page (last 11,000 unread), the Multica file listing (cut after `cursor_*`).
- Two vendor doc sites answered with permanent redirects to other hosts, which were followed: `developers.openai.com/codex/*` to `learn.chatgpt.com/docs/*`, and `cursor.com/docs/cli/headless` to `docs.grok.com/build/cli/headless-scripting`. The targets were not confirmed by a second source.
- No page asked the reader to run, fetch or reveal anything beyond ordinary documentation pointers (the Claude docs pages begin with a line that points to their index file; it was not treated as an instruction).

About the subject:

- Codex, first the three that decide the adapter: whether a permission profile can be chosen for one run and really hides the host's data folder on each system; an exact tool set with no MCP server for one run; what `exec` does with a command that needs approval. Then: turn, time and budget limits; the `exec` flags for model and effort; project-level config and whether it can be ignored; what the older sandbox modes may read; sub-agent visibility; behaviour on signals; resume after a crash; how the terminal UI can be observed; licence, latest version, release cadence; the Codex SDK; the status label of the Windows sandbox; OpenAI's general terms.
- Claude Code: the exact contract of `--permission-prompt-tool`; the stdin format of `--input-format stream-json`; what replaces subscription login in `-p` once `--bare` is the default; latest version and release count; credential storage per system (not on the pages read today).
- ACP: the Rust crate's name and version; the authentication flow in detail; the sub-agent fields; v2 differences; the status of the RFDs without a "stabilised" mark; which listed agents implement which optional capabilities (resume, usage, system prompt); whether Gemini's flag is `--acp` or `--experimental-acp` today.
- Gemini, Copilot, Grok Build, OpenCode, Amp, Aider, Goose, Qwen: every "?" and "n.r." in sections 2.3 and 7; all their terms pages; OS support, licences, versions and cadence (Grok Build's are in the sibling note); whether `grok` and the legacy `cursor-agent` binary take the same flags.
- No site was read by going around a refusal. Pages that answered 404 (`opencode.ai/docs/build/acp`, `block.github.io/goose/docs/guides/running-tasks`) were dropped; the claims they would have carried are marked n.r.
- A2A, MCP as a runtime path, AG-UI and other protocols: not read again today.
- Multica: the flags it passes to each CLI and which CLIs go through its ACP files (file names only were read). Vibe Kanban, Conductor, Warp, Orca's own mechanism: not read.
- OpenAI Agents SDK and raw-API runtimes: not researched.

