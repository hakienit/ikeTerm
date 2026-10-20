<div align="center">

**English** · [Tiếng Việt](README.vi.md)

# ikeTerm

**One git worktree per task. One Claude Code agent per worktree. One window that shows who is working and who is waiting for you.**

A desktop terminal for vibecoding with [Claude Code](https://claude.com/claude-code). macOS, Apple silicon.

[**Download**](https://github.com/hakienit/ikeTerm/releases/latest) · [Install](#install) · [Features](#features) · [Status](#status) · [All screens](docs/index.html)

![Workspace: the sidebar pins a "Needs you" queue on top, and a Claude Code terminal asks for permission on the right](docs/assets/01-workspace.png)

</div>

> The screenshots are the real React UI, but the Rust side is replaced by sample data and the terminal output is sample text. No live Claude agent appears in them.

## Why ikeTerm

|  |  |
| --- | --- |
| **See every agent at once** | Each tab shows its state (needs you, running, background command, idle) and how long it has been in that state. Agents that wait on you are pinned on top. |
| **Isolate every task** | A task is a git worktree, so parallel agents never touch the same files. Send one prompt to N new worktrees and compare the results side by side. |
| **Stay on your own login** | ikeTerm runs the `claude` CLI you already use. No API key, no account, no telemetry. The only network call the app makes is the update check. |

Built with Tauri 2, React 19 and xterm.js.

## Features

### Know who needs you

The **Needs you** queue sits at the top of the sidebar, ordered by waiting time. `⌘⇧N` jumps to the next waiting agent. A notification fires when an agent finishes or asks for permission.

### Agents board

Switch **Terminal | Agents** in the top bar. The board has three columns by state. Each card shows the last lines of the terminal, with Open and Stop buttons.

![Agents board with three columns](docs/assets/03-agents.png)

### One prompt, many agents

- **Send to many tabs.** Idle agents get the prompt now. Busy agents queue it and receive it when they turn idle. An optional steer mode sends it right away.
- **One prompt, many worktrees.** Create N worktrees, open a Claude tab in each, and paste the prompt. A compare table shows each worktree's diff size and the result of your check command.

![Send one prompt to several agents](docs/assets/09-fan-out.png)

### Review without leaving the app

The **Changes** panel lists changed files with a colored diff. Line comments go straight into the Claude tab of that worktree.

![Changes panel with a colored diff and line comments](docs/assets/06-changes.png)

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
- **Keeps your Mac awake** while an agent is busy (macOS).
- **In-app updates.** A banner offers a newer release. One click downloads it with a progress bar, installs it, and restarts the app.

## Install

1. Download `ikeTerm_<version>_aarch64.dmg` from [Releases](https://github.com/hakienit/ikeTerm/releases/latest).
2. Drag ikeTerm to Applications.
3. The app is not signed with an Apple certificate. On first launch, right-click ikeTerm and choose **Open**, or run:

   ```sh
   xattr -dr com.apple.quarantine /Applications/ikeTerm.app
   ```

You also need the [`claude` CLI](https://claude.com/claude-code) in your `PATH`.

### Build from source

Needs Node.js and npm, the Rust toolchain (`cargo`), Xcode Command Line Tools, and `claude` in `PATH`.

```sh
git clone https://github.com/hakienit/ikeTerm.git
cd ikeTerm
npm install
npm run tauri dev
```

`npm run tauri build` needs the updater signing key in `TAURI_SIGNING_PRIVATE_KEY`, because the bundle config creates update artifacts.

## Configuration

Config lives in `~/.iketerm/config.json`. Copy [`config.example.json`](config.example.json) and edit it. Main keys: `presets`, `snippets`, `worktreeRoot` (default `~/.iketerm/worktrees`), `worktreePostCreate`, `compareCommand`, `maxBusyAgents`.

## Shortcuts (macOS)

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

Version 0.1.4 is a personal tool in early release.

- **Platform:** macOS on Apple silicon only. Windows is not done.
- **Signing:** the app is not Apple-signed or notarized (see [Install](#install)). Updates are signed with a separate updater key.
- **Tested:** type check, 72 end-to-end tests (the React UI in Chromium with a fake Rust side), and Rust unit tests.
- **Not yet tried in a real Tauri window with a real Claude Code:** the prompt queue, the Agents board, the Needs you queue, the Changes panel, session restore, notifications, and the in-app update flow.
- **Fragile by design:** state tracking reads Claude Code's internal files (`~/.claude/sessions`, `~/.claude/projects`). A new `claude` version can change them.
- **Known gap:** while an agent runs a background command (status `shell`), a queued prompt waits and the app does not say why.
- **No LICENSE file yet.**

## Documentation

- [`PLAN.md`](PLAN.md): scope, decisions, risks.
- [`HANDOFF.md`](HANDOFF.md): latest working state, unverified items, pitfalls.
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

Bump `version` in `src-tauri/tauri.conf.json` and `src-tauri/Cargo.toml`, commit, then push a tag `vX.Y.Z`. GitHub Actions (`.github/workflows/release.yml`) builds, signs and publishes the release with `latest.json` for the in-app updater. It needs the repo secret `TAURI_SIGNING_PRIVATE_KEY`. `scripts/release.sh` does the same locally.
