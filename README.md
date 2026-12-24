<div align="center">

**English** · [Tiếng Việt](README.vi.md)

# ikeTerm

**One git worktree per task. One Claude Code agent per worktree. One window that shows who is working and who is waiting for you.**

A desktop terminal for vibecoding with [Claude Code](https://claude.com/claude-code). macOS (Apple silicon) and Windows 10/11 (x64).

[**Download**](https://github.com/hakienit/ikeTerm-releases/releases/latest) · [Install](#install) · [Features](#features) · [Status](#status) · [All screens](docs/index.html)

![Workspace: the sidebar pins a "Needs you" queue on top, and a Claude Code terminal asks for permission on the right](docs/assets/readme/01-workspace.png)

</div>

> The screenshots are the real React UI, but the Rust side is replaced by sample data and the terminal output is sample text. No live Claude agent appears in them.

## Why ikeTerm

|  |  |
| --- | --- |
| **See every agent at once** | Each tab shows its state (needs you, running, background command, idle) and how long it has been in that state. Agents that wait on you are pinned on top. |
| **Isolate every task** | A task is a git worktree, so parallel agents never touch the same files. Send one prompt to N new worktrees and compare the results side by side. |
| **Stay on your own login** | ikeTerm runs the `claude` CLI you already use. No API key, no account, no telemetry. The app's own network calls are the update check and, only for monitors you create, the Jira, GitLab or GitHub you point them at. |

Built with Tauri 2, React 19 and xterm.js.

## Features

### Know who needs you

The **Needs you** queue sits at the top of the sidebar, ordered by waiting time. `⌘⇧N` jumps to the next waiting agent. A notification fires when an agent finishes or asks for permission.

### Monitor

The **Monitor** panel (pulse button in the top bar) watches Jira, GitLab, GitHub, Sentry, a log file or health URL, another agent tab, a schedule or a command of your own, per repo, and sends what changed to one Claude tab. For example: a bug assigned to you or reopened goes to your triage tab; when your MR is merged and the target branch pipeline passes, the same tab hears that it is deployed and can test and hand back. A six-step dialog picks the repo, kind, tool, params, target tab and delivery, then runs the fetch once. The first run only records what is there. Text from outside is fenced as data, not instructions; a tab running `--dangerously-skip-permissions` gets events through the inbox. Jira and Sentry tokens live in the macOS keychain or the Windows Credential Manager (Settings › Integrations); GitLab and GitHub use your `glab` and `gh` logins.

### Agents board

Switch **Terminal | Agents** in the top bar. The overview lists every Claude session of every repo, one row each, grouped by repo, with the sessions that need you first. Under a row, chips show its links: monitors that send to it, agent → agent monitors, and SendMessage calls between sessions.

Click a row to open that session's flow. When the repo runs a Workflow script, the columns are the phases the script declares and lines show which agent took whose result, a retry after a failure, and a Fix → Verify loop. Without a script, each column is one prompt, labelled with who sent it. The Links strip above shows what feeds the session and what it feeds. The side drawer opens on a card, a link or the Conversation button, and shuts on a click outside or Esc.

![Agents view](docs/assets/readme/03-agents.png)

### Quick actions

The ⚡ button in the top bar opens a side panel for the active Claude tab. Its actions are saved prompts: one sends right away (queued while the agent works), another types into the input so you can edit it before Enter. Every-repo actions come first, then the ones you keep for the current repo, then Claude Code's own `/compact`, `/clear`, `/cost` and a stop button. Prompts can use `{{branch}}`, `{{repo}}` and `{{tab}}`. Add, edit, delete and drag to reorder right in the panel; they are the `snippets` in `config.json`. `⌘⇧1`–`⌘⇧9` run the first nine (`Ctrl+Shift+Alt` elsewhere); macOS keeps `⌘⇧3`–`⌘⇧5` for screenshots unless you turn those off.

### One prompt, many agents

- **Send to many tabs.** Idle agents get the prompt now. Busy agents queue it and receive it when they turn idle. An optional steer mode sends it right away.
- **One prompt, many worktrees.** Create N worktrees, open a Claude tab in each, and paste the prompt. A compare table shows each worktree's diff size and the result of your check command.

![Send one prompt to several agents](docs/assets/readme/08-fan-out.png)

### Review without leaving the app

The **Changes** panel lists changed files with a colored diff. Line comments go straight into the Claude tab of that worktree.

![Changes panel with a colored diff and line comments](docs/assets/readme/04-changes.png)

### And more

- **Split panes.** `⌘D` opens a new Shell pane beside the active one, up to a 4×4 grid (16 panes). Right-click a pane to split with any preset (for example Claude), switch between grid and single pane, close it, or drag a pane header onto another pane to swap their places.
- **Tab names that say something.** A Claude tab is named after its task (the topic Claude Code sets on the terminal). A Shell tab is named after its folder and the command it runs, for example `web · npm run dev`. Two tabs with one name get a number only then, like `web (2)`. Double-click a tab (in the sidebar or on its pane header), or right-click and choose Rename, to set your own name. Clear it to return to the automatic name.
- **Themes.** Six color themes in the Appearance dialog (palette button in the top bar, or `⌘,`): Midnight Indigo (default), Graphite Amber (monospace UI, square corners), Frost Glass, Paper Light (the only light theme), Dusk Rosé and Ink Mono. A choice applies at once to the app, to every terminal and to the Dock icon (the logo takes the theme's accent color), and is kept across restarts. See the drafts in [`docs/ui-sandbox/2026-10-20-polish-drafts.html`](docs/ui-sandbox/2026-10-20-polish-drafts.html).
- **Icon rail.** `⌘B` folds the sidebar into a narrow rail: one button per repo with its most urgent agent on a corner, search, and the new-tab button.
- **Repo, worktree and tab tree.** Each worktree shows its branch, changed files, ahead and behind counts.
- **Ask Claude.** Select terminal output, ask a question, and insert the answer into a tab. A stack trace in a Shell tab gets a ready-made Ask button.
- **Quick jump `⌘J`.** Tabs, worktrees, and the content of Claude sessions.
- **Session restore.** Reopen the app and the Claude tabs run `claude --resume` on their old sessions. The pane layout (grid, pane order, divider positions) comes back too.
- **Stop button.** Sends Esc to interrupt a busy agent and keeps the tab.
- **Saved prompts, usage, search, zoom.** Usage counts tokens, estimated from Claude Code transcripts. It is not money and not a remaining quota.
- **Drag and drop files, paste clipboard images** as file paths.
- **Two languages.** English and Vietnamese. The app follows the system language until you pick one in Appearance (`⌘,`).
- **Terminals outlive the app.** Terminals run in a small background process, the ikeTerm host. Quitting asks whether to keep them running; opening the app again attaches to the same sessions with their output. If the host dies, a banner offers Recover, which starts a new one and resumes Claude tabs. Settings can start the host at login. Details: [`docs/p0-host-spec.md`](docs/p0-host-spec.md).
- **Runtimes (in progress).** The host can run a Task's Execution through a runtime adapter: Claude Code headless (`claude -p`, no terminal) or interactive (in a host terminal, followed by hooks). Permissions default to `default`, and `bypassPermissions` is refused. There is no UI yet. Details: [`docs/p2-runtime-adapter-spec.md`](docs/p2-runtime-adapter-spec.md).
- **Delegation (in progress).** A Task can carry a grant (the most any run of it may do: runtimes, tools, limits, folders), gates that stop for the user before a run or after its result, and a plan: an agent proposes steps, you approve the plan, and the host runs them as Tasks, a few at a time, stopping at the first failure. A grant or a decision is made only from the Desktop. There is no UI yet. Details: [`docs/p3-orchestrator-spec.md`](docs/p3-orchestrator-spec.md).
- **Workflows on the host (in progress).** The host can run a workflow of roles: stages in order, the steps of a stage one by one or in parallel, each step a headless Claude run that must answer in a fixed shape. A stage can send its findings to a fixer and run again, end in a gate you approve, or wait for you to do it by hand. Runs go on if you close the app. Agents view, Workflows: the runs, their stages and steps, and the buttons to approve a gate, mark a manual stage done, or cancel. Roles take the repo agent you bind to them. Only Claude runs the steps, with the host's defaults for permissions and limits. Details: [`docs/p4-workflow-spec.md`](docs/p4-workflow-spec.md).
- **Remote hosts (in progress).** Run workflows on another machine (a server, a build machine) from this app. Settings, Remote hosts: add `user@machine`, test the connection. The Run workflow dialog then has a Run on picker; the folder is a path on that machine. The app connects with your own `ssh` (keys or ssh-agent, never a password prompt, never a relaxed host-key check) to `iketerm-host proxy` there; nothing opens a network port, and nothing of this machine's environment or Claude account is sent. Remote hosts run headless agents and workflows only, no terminals. You install `iketerm-host` on that machine yourself (see [Remote machine](#remote-machine)). Details: [`docs/p5-remote-host-spec.md`](docs/p5-remote-host-spec.md).
- **Keeps your computer awake** while an agent is busy (macOS and Windows).
- **In-app updates.** A banner offers a newer release. One click downloads it with a progress bar, installs it, and restarts the app.

## Install

**macOS (Apple silicon)**

1. Download `ikeTerm_<version>_aarch64.dmg` from [Releases](https://github.com/hakienit/ikeTerm-releases/releases/latest).
2. Drag ikeTerm to Applications.
3. The app is not signed with an Apple certificate. On first launch, right-click ikeTerm and choose **Open**, or run:

   ```sh
   xattr -dr com.apple.quarantine /Applications/ikeTerm.app
   ```

**Windows (x64)**

1. Download `ikeTerm_<version>_x64-setup.exe` from [Releases](https://github.com/hakienit/ikeTerm-releases/releases/latest) and run it.
2. The installer is not code-signed, so SmartScreen warns. Choose **More info**, then **Run anyway**.
3. WebView2 is already part of Windows 11 and recent Windows 10. The installer fetches it when it is missing.

You also need the [`claude` CLI](https://claude.com/claude-code) in your `PATH`.

### Remote machine

`iketerm-host` is the host alone, with no window and no GUI libraries (it runs on a server with no screen). Each release in [ikeTerm-releases](https://github.com/hakienit/ikeTerm-releases/releases/latest) has it for macOS (Apple silicon, `iketerm-host-macos-aarch64`), Linux (x86_64, `iketerm-host-linux-x86_64`) and Windows (x64, `iketerm-host-windows-x86_64.exe`). Put it in the `PATH` of that machine as `iketerm-host` (or give its path in Settings), make it executable, and check it:

```sh
chmod +x iketerm-host && ./iketerm-host version   # macOS: xattr -d com.apple.quarantine iketerm-host first
```

Use the same version as the ikeTerm that connects to it. To build it yourself on that machine:

```sh
cd src-tauri
cargo build --release --no-default-features --bin iketerm-host   # target/release/iketerm-host
```

Log in once with `claude` on that machine (it runs the agents). The first time you connect, `ssh` must already know the machine's key: run `ssh user@machine true` once in a terminal (the Test connection button shows the exact line). Then add the host in Settings.

### Build from source

Needs Node.js and npm, the Rust toolchain (`cargo`), and `claude` in `PATH`. On macOS add the Xcode Command Line Tools. On Windows add the Visual Studio C++ Build Tools.

```sh
git clone https://github.com/hakienit/ikeTerm.git
cd ikeTerm
npm install
npm run tauri dev
```

`npm run tauri build` needs the updater signing key in `TAURI_SIGNING_PRIVATE_KEY` and its password in `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, because the bundle config creates update artifacts. The password is never empty and never printed: `scripts/release.sh` reads it from the macOS login keychain, and the Windows build from the protected GitHub environment `release`.

## Configuration

Config lives in `~/.iketerm/config.json`. Edit it in **Settings** (gear in the top bar, saved and applied at once; keys the form does not show are kept), or copy [`config.example.json`](config.example.json) and edit it. Main keys: `presets`, `snippets`, `worktreeRoot` (default `~/iketerm/workspaces`), `worktreePostCreate`, `compareCommand`, `maxBusyAgents`, `claudeFullscreen`, `terminalImages` (default `true`: show inline pictures and pasted pictures in the terminal).

`claudeFullscreen` (default `true`) starts every `claude` tab with `CLAUDE_CODE_NO_FLICKER=1`, so Claude Code uses its fullscreen renderer ([docs](https://code.claude.com/docs/en/fullscreen), research preview). The input box then stays at the bottom of the pane instead of sitting right under a short conversation. The cost: the conversation is not in the terminal scrollback, so `⌘F` and the Agents board see only what is on screen. Scroll with the wheel or `PgUp`/`PgDn` (Claude Code handles them), press `Ctrl+O` then `[` to dump the whole conversation into the scrollback, and hold `Shift` while dragging to select with the terminal instead of Claude Code. Set it to `false` to get the classic renderer back.

## Shortcuts

On Windows, use `Ctrl+Shift` where the table says `⌘` (for example `Ctrl+Shift+T` for quick launch, and `Ctrl+Shift+N` for the next agent that waits on you). Plain `Ctrl+C` and `Ctrl+V` still reach the shell, and copy and paste use `Ctrl+Shift+C` and `Ctrl+Shift+V`. Zoom is plain `Ctrl` with `+`, `−` or `0`.

| Keys | Action |
| --- | --- |
| `⌘T` | Quick launch a tab |
| `⌘W` | Close tab |
| `⌘1` to `⌘9` | Switch tab |
| `⌘D` | Split: open a new Shell pane beside the active one |
| `⌘B` | Fold or unfold the sidebar |
| `⌘,` | Appearance (themes) |
| `⌘J` | Jump to a tab, worktree or session content |
| `⌘⇧N` | Next agent that waits on you |
| `⌘⇧B` | Back to the tab that last received a multi-agent prompt |
| `⌘⇧A` | Ask Claude about the selection |
| `⌘⇧G` | Toggle the Changes panel |
| `⌘⇧U` | Usage |
| `⌘⇧P` | Saved prompts |
| `⌘F` | Search the scrollback |
| `⌘+` `⌘−` `⌘0` | Zoom terminal text |

## Status

Version 0.0.3 is a personal tool in early release.

- **Platform:** macOS on Apple silicon, and Windows x64 (new in this version). The Windows build is compiled and tested in CI, but the author has not run it on a real Windows machine yet. Shortcuts use `Ctrl+Shift` there instead of `⌘`. A Shell tab keeps its default name on Windows, because folder and command detection uses `ps` and `lsof`. A Windows install of `claude` can be the native `claude.exe` or the npm `claude.cmd`.
- **Signing:** the app is not Apple-signed or notarized (see [Install](#install)). Updates are signed with a separate updater key.
- **Tested:** type check, 78 end-to-end tests (the React UI in Chromium with a fake Rust side), unit checks, and Rust unit tests. Ignored Rust tests drive a real `claude` (haiku only) and check the session files the status tracking reads: `cargo test real_claude -- --ignored --test-threads=1`.
- **Not yet tried in a real Tauri window with a real Claude Code:** the prompt queue, the Agents board, the Needs you queue, the Changes panel, session restore, notifications, and the in-app update flow. [`docs/smoke.md`](docs/smoke.md) is the checklist.
- **Fragile by design:** state tracking reads Claude Code's internal files (`~/.claude/sessions`, `~/.claude/projects`). A new `claude` version can change them. At startup the app compares the installed version with the releases it was checked against (2.1.x) and shows a warning for any other. A queued prompt goes out only when the status is `idle`, so an unknown status never sends it.
- **Queued prompts live in memory.** Closing the window asks first when one is queued. `⌘Q` on macOS skips that question.
- **Unsigned installers:** macOS Gatekeeper and Windows SmartScreen both warn on first launch (see [Install](#install)).
- **No LICENSE file yet.**

## Documentation

- [`PLAN.md`](PLAN.md): scope, decisions, risks.
- [`HANDOFF.md`](HANDOFF.md): latest working state, unverified items, pitfalls.
- [`docs/product-goal-v2-discovery.md`](docs/product-goal-v2-discovery.md), [`docs/p0-host-spec.md`](docs/p0-host-spec.md), [`docs/p1-agent-ops-spec.md`](docs/p1-agent-ops-spec.md): the host, its event log, and the Tasks and Executions it owns (no interface for Tasks yet).
- [`docs/p3-orchestrator-spec.md`](docs/p3-orchestrator-spec.md), [`docs/p4-workflow-spec.md`](docs/p4-workflow-spec.md), [`docs/p5-remote-host-spec.md`](docs/p5-remote-host-spec.md): delegation, workflows and remote hosts.
- [`docs/ui-redesign-spec.md`](docs/ui-redesign-spec.md) and [`docs/ui-redesign-plan.md`](docs/ui-redesign-plan.md): the 2026-10-19 UI redesign.
- [`docs/competitors/`](docs/competitors/): competitor research.
- [`docs/index.html`](docs/index.html): one page with all 16 screens.

## Development

```sh
npx tsc --noEmit             # types
npm run test:e2e             # 72 tests: React UI in Chromium, fake Rust
cd src-tauri && cargo test   # Rust tests
```

Regenerate the screenshots in `docs/assets/` with `CAPTURE=1 npx playwright test capture`.

### Release

Bump `version` (0.0.N until the official release) in `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` and `package.json`, commit, then run `scripts/release.sh` on a Mac. It builds and signs the app and publishes the dmg, the update bundle and `latest.json` for the in-app updater to the public repo hakienit/ikeTerm-releases. It needs the signing key at `~/.tauri/iketerm.key`, its password in the login keychain (item `ikeTerm-updater-key`), the owner's approval of the Windows build on GitHub, and the self-signed certificate "ikeTerm Local Signing" in the login keychain (made once by `scripts/mac-signing-cert.sh`; its public SHA-1 is in `scripts/mac-signing.sha1`). The certificate keeps the macOS permissions a user granted across updates; it is not an Apple certificate, so Gatekeeper still warns. The script stops before publishing when the app in the update bundle is not signed with it.
