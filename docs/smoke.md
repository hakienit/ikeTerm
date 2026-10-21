# Smoke test in a real window

The end-to-end tests run the React UI in Chromium with a fake Rust side. They cannot show that the real
Tauri window, the real PTY and a real Claude Code work together. Run this checklist before a release and
after every `claude` upgrade. Use the `claude-haiku-5-5` model for every Claude tab (`--model claude-haiku-5-5`
in a preset), so a run costs almost nothing.

Record the date, the OS, the `claude --version` and the ikeTerm version at the end of `HANDOFF.md`.

## 1. Automated part (macOS and Windows, a few minutes)

```sh
npx tsc --noEmit && npm run check
cd src-tauri
cargo clippy --all-targets -- -D warnings
cargo test
cargo test real_claude -- --ignored --test-threads=1   # real claude, haiku only, two short turns
cargo test real_projects_scan -- --ignored --nocapture   # first scan of ~/.claude/projects
```

Pass: every command exits 0. `real_claude_release_is_tested` fails when the installed `claude` is outside
`TESTED` in `src-tauri/src/claude.rs`. Run the other `real_claude` tests, then add the release to `TESTED`.
The usage scan prints the time of the first scan (about 4.5 s for 525 MB on an Apple M-series Mac) and of the
next one (milliseconds).

## 2. Manual part (`npm run tauri dev`, or the built app)

Open a git repo with at least one commit. Make a preset `Claude haiku` that runs
`claude --model claude-haiku-5-5`.

| # | Do | Pass when |
| --- | --- | --- |
| 1 | Open a `Claude haiku` tab. Wait for the prompt. | Within 5 s the sidebar row shows `rảnh` / `idle`. |
| 2 | Send the prompt `Reply with exactly the word ONE` from the multi-agent dialog (`Send prompt to many agents`). | The row turns `busy`, then `idle`. The tab shows ONE. |
| 3 | Ask for a long answer, and while the tab is `busy` send a second prompt from the dialog without steer. | The chip says `1 prompt queued`. The prompt goes out once, when the row turns `idle`. It never goes out earlier. |
| 4 | Ask Claude to run a command that waits for permission. | The row moves to the `Needs you` group on top. `⌘⇧N` (`Ctrl+Shift+N`) selects it. A notification shows when the window has no focus. |
| 5 | Ask Claude to start `sleep 60` in the background, press Stop, then queue a prompt. | The status is `shell`. The chip tooltip and the row say the prompt waits for the background command. The prompt does not go out. |
| 6 | Queue a prompt, then close the window. | A dialog says one queued prompt will be lost. **No** keeps the window. **Yes** closes it. |
| 7 | Open the Agents board (top bar switch). | One card per tab, in the right column, with the last lines of its terminal. Open and Stop work. |
| 8 | Make an edit in the worktree. Open the Changes panel. Add a line comment. | The file and the colored diff show. The comment lands in the Claude tab of that worktree. |
| 9 | Quit the app and start it again. | The Claude tab runs `claude --resume` on the old session. The pane layout is back. |
| 10 | Make a new task with a worktree (`New task`). | The worktree folder exists, a Claude tab opens in it, and the tree shows the branch. |
| 11 | Tag a newer release and open the older app. | The banner offers the update. One click downloads with progress, installs and restarts. This needs two consecutive releases. |
| 12 | Open the built `.app` or `.exe` from Finder or the Start menu, not from a terminal. | A Claude tab finds `claude` (PATH from the login shell on macOS, normal PATH on Windows). |
| 13 | Install an older or newer `claude` than `TESTED`. | A warning shows at the top: `Claude Code <version> has not been checked with ikeTerm`. |

## 3. Windows only

| # | Do | Pass when |
| --- | --- | --- |
| W1 | Open a `Claude` tab with the native `claude.exe`. | Row shows a status within 5 s. |
| W2 | Install `claude` with npm (`claude.cmd`) and open a `Claude` tab. | The tab starts (it goes through `cmd.exe`) and the row still shows a status, because the session file is found under the child process. |
| W3 | Run a Shell tab (`powershell.exe`). Press `Ctrl+C` with and without a selection. | With a selection nothing is copied (copy is `Ctrl+Shift+C`), and `Ctrl+C` always reaches the shell. |
| W4 | Leave an agent busy and look at power settings, or run `powercfg /requests`. | While busy, ikeTerm holds a system request. After the agent is idle, it is gone. |
| W5 | Create a task worktree and open it from the sidebar twice. | One group, one set of tabs. Paths use `/` as git prints them. |
| W6 | Drop a file with spaces in its path on a tab. | The path is pasted in double quotes. |
| W7 | Run the installer on a clean user. | SmartScreen warns once. After **Run anyway** the app starts and WebView2 is present. |
| W8 | Switch tabs and open the Changes panel for a minute. | No black console window flashes (git and `claude -p` start with `CREATE_NO_WINDOW`). |
