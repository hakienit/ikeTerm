# UI sandbox: full-app redesign (2026-10-19)

Preview gate for the full ikeTerm UI redesign (LES route `frontend-preview`). Nothing is implemented before one option is `Selected`.

Specimen: `2026-10-19-redesign-directions.html` (standalone greybox, open in a browser). It explores direction only. It is not keyboard, accessibility, responsive, or browser proof.

Source: current UI (`src/components/Sidebar.tsx`, `TopBar.tsx`, `App.tsx`), `PLAN.md` section 11 (Deck and Orca references), and the user's request for a full redesign.

Fixed across all options: Tauri 2, React 19, Tailwind v4, shadcn radix-nova primitives in `src/components/ui/`, lucide icons, Geist font, xterm.js terminal. No new dependency.

| ID | Option | Status | Reuse | Known gaps |
| --- | --- | --- | --- | --- |
| A | Deck refined: keep tree sidebar, breadcrumb, pane grid; rework spacing, type, status | Draft | `Sidebar`, `TopBar`, `PaneDividers`, `ui/button`, `ui/kbd` | Least change; may feel like a patch, not a redesign |
| B | Agent command center: board of agents by state, terminal as focus mode | Draft | `useAgents` status and `since`, `FanOutDialog`, `ui/badge`, `ui/button` | New home view; needs a terminal preview (last lines) per card |
| C | Rail + worktree column + tab strip + Changes inspector | Draft | `ChangesPanel`, `Sidebar` data, `ui/tooltip` | Tab strip returns (removed 2026-10-14); weak for 4x4 grid |
| D | Keyboard-first, minimal chrome, floating tab pill, `Cmd+K` palette | Draft | `JumpDialog`, `ui/command` (cmdk), `QuickLaunch` | Poor discoverability; sidebar becomes a slide-over |
| E | Terminal-native (TUI): monospace, square corners, amber accent, status line | Draft | `ui/kbd`, tokens in `index.css` | Needs a monospace UI font decision; shadcn radii overridden |
| F | macOS vibrancy: floating translucent sidebar, glow status dots | Draft | tokens in `index.css`, `ui/dialog` | Tauri window vibrancy setting; no Windows equivalent; GPU cost |

Selection: mix A+B, chosen by the agent on the user's delegation ("trộn vào, cho bạn chọn", 2026-10-19). Frame of A, attention queue and Agents board view of B. Options C to F: not selected. Status: `Selected` (user approved, 2026-10-19), with the note that text was too tight. `2026-10-19-mix-ab-draft.html` is the version the user approved. `2026-10-19-mix-ab-draft-v2.html` applies their spacing note and awaits their view. Design spec: `docs/ui-redesign-spec.md`.

Open decisions after selection: density versus the 16px body baseline in `visual-system.md` (a terminal tool is dense; record the exception), light theme (PLAN.md says dark only), Windows scope.

## Implemented (2026-10-19)

Option A+B is `Implemented` in the working tree (not committed). Slices S1 to S6 of `docs/ui-redesign-plan.md` are done.

Evidence, by kind (kept separate):
- Static: `tsc --noEmit` clean.
- E2E: `npx playwright test`, 50 pass (45 existing, 5 new: reduced motion and state colors, pinned "Cần bạn" section, pane header, Agents board, board empty and return to terminal). Test edits to old tests: sidebar default width 256 to 268 (two assertions). No other old test changed.
- Visual: Playwright screenshots of the real React app (Tauri faked) for the workspace, grid, exited, empty, Agents board, and the fan-out, usage, jump, changes and search surfaces at 1100, 1300 and 1600 px wide. These live in the scratchpad, not in the repo.
- Keyboard and accessibility: tab order through the sidebar is logical and every stop shows a focus indicator; accessibility snapshot lists the pinned section as a region, the status dots as images with labels, the view switch as a group with `aria-pressed`. The Agents board was clicked, not walked with the Tab key.
- Contrast (WCAG, computed from the token hex values): body and muted text on every surface 5.1 to 17.0; state colors as text on surfaces 4.7 to 10.0 (measured with the first `--state-shell` value, which was the 4.7 case); status pills on their 15% tint 6.0 to 7.8 (waiting, busy, error) on the sidebar and 5.2 to 6.7 on cards. `--state-shell` measured 4.2 on a card tint, so it was lightened from `#7c7cf5` to `#8b8bf7`, which measures 4.9 on a card tint and 5.6 on the sidebar tint. The primary button text pair (`oklch(0.58 0.2 277)`) was estimated at about 4.5 and not measured exactly.

Changes made after seeing the screenshots: xterm padding made its black scroll area show as a frame, so `.xterm-viewport` now uses `--terminal`; the top bar overflowed with a side panel open, so below a 768 px bar the branch and tab drop out of the breadcrumb and "Hỏi Claude" becomes icon-only (name kept for screen readers).

Not verified: the look inside a real Tauri window (traffic-light inset still an estimate), WebGL rendering next to the new padding (tests run with WebGL off), Windows, speed of the first usage scan.

## Polish round 2 (2026-10-20)

`2026-10-20-polish-drafts.html`: six full-UI drafts of the same screen (4-pane grid, "Cần bạn" queue, update banner, status bar), each with its own palette. Static HTML with sample data, open it in a browser.

| Draft | Direction | Notes |
| --- | --- | --- |
| A | Midnight Indigo | Polish of the current look. Lowest risk. |
| B | Graphite Amber | Terminal-native: monospace UI, square corners, status line. |
| C | Frost Glass | macOS vibrancy sidebar, floating panes. Needs Tauri vibrancy, no Windows equivalent. |
| D | Paper Light | The only light theme. PLAN.md says dark only, so this needs a decision. |
| E | Dusk Rosé | Icon-rail sidebar, Rosé Pine palette. |
| F | Ink Mono | Black and white, color only on status dots. |

Status: `Selected` (user, 2026-10-20): base A, plus the status line and thin accent stripe from B, plus the icon rail from E. All six palettes are kept as user-selectable themes (`src/lib/themes.ts`, Appearance dialog). Not carried over: B's flat panes and C's glass or floating panes, which are layout changes, not palette (themes change colors, corner radius and, for Graphite Amber, the UI font).

## Office view (2026-11-13)

`2026-11-13-office-3d.html`: a third top-bar view that draws agents as people in a 3D office. Standalone Three.js page (three@0.170.0 from a CDN) with sample data, open it in a browser. In the app, three would be an npm dependency, lazy-loaded only when the Office view opens.

Mapping: one room per worktree, one desk per agent tab, subagents on small stools next to their parent, background bash, Monitor and Workflow tasks as side props, listening ports as LEDs on a server rack, detached `claude --bg` sessions in a lobby.

| ID | Option | Status | Notes |
| --- | --- | --- | --- |
| A | 3D live: current state only | Draft | Draws a frame only when something changes, capped at 30 fps while an agent is busy, stops when the tab is hidden or reduced motion is on. |
| B | 4D: A plus time | Draft | A timeline slider and replay for the last 30 minutes, and a stack of slabs behind each desk showing that agent's status per minute. Needs a status history the app does not keep yet. |

Evidence: headless Chromium (SwiftShader) shows no console errors, 30 rendered frames per second while agents animate, 0 when reduced motion is on. Not verified: the GPU and CPU cost inside a real Tauri webview.

Round 2 (user: "simple graphics, want gothic chibi", then "add several chibi themes", "the office is ugly and cramped"):
- `2026-11-13-office-gothic-chibi.html`: gothic chibi characters (toon shading, outlines), bats as subagents, stained glass, candles. Superseded by the next file.
- `2026-11-13-office-chibi-themes.html`: the current draft. Rooms are 12.5 x 9 and laid out in one row so no wall hides another room; the background-session yard runs along the front. Five themes (Gothic, Sweet Lolita, Vampire Night, Cyber-goth, Miko Shrine) change the characters, the familiar that stands for a subagent (bat, bunny, drone, fox), the props, the light and the UI colors. "Toàn cảnh" fits the whole world; room chips fly the camera to one room. Evidence: headless Chromium, no console errors in any theme, no horizontal scroll at 390 px.

Round 3 (2026-11-13, same file `2026-11-13-office-chibi-themes.html`):
- Office theme defaults to the current ikeTerm theme (the six palettes of `src/lib/themes.ts`, in a plain modern studio). The gothic and other sets are opt-in.
- Second dropdown picks the chibi type: SD, Nendoroid, Kemonomimi, Mochi, plush animal, Voxel, Robot.
- Every subagent and every background task is its own small chibi in front of its parent's desk, holding a prop for its kind.
- One big room per project, one corner per worktree, one desk per agent session; detached sessions in the yard.
- Dropdowns follow the app's design system (ghost trigger, popover with group labels and a check, Geist font), listbox keyboard support: arrows, Home/End, Enter, Escape. In the React build they would be `DropdownMenu` + `RadioGroup`.
Evidence: headless Chromium, no console errors; keyboard selection and Escape/outside-click close checked by script; no horizontal page scroll at 390 px.

## Chibi gallery (2026-11-13)

`2026-11-13-chibi-gallery.html`: twelve kawaii chibi styles built in code (no model files) so the user can pick the ones Office should offer: pastel clay, vinyl blind-box, Nendoroid, anime fantasy, jelly bean, plush animal, 3D avatar, handmade clay, spooky cute, mochi blob, kemono plush, mini robot. Faces are painted on a canvas (gradient iris, layered highlights, lashes, blush) and wrapped on the head, with a blink texture. A rim light separates each silhouette. "Thấp" is toon shading without shadows (the planned default in the app); "Cao" is PBR clay, glossy vinyl and plush sheen with environment reflections and soft shadows. All cards share one WebGL context with scissored viewports and draw only when visible.

Sources for the style traits: Dribbble and Pinterest search pages (both block automated reading, so traits come from general style descriptions), Pixabay chibi 3D models, vmake.ai's chibi article. No specific character or brand is reproduced.

Evidence: headless Chromium, no console errors in either quality, 30 fps while animating, about 160 draw calls and 200k triangles for the eight visible cards; no horizontal scroll at 390 px. Not measured: GPU or CPU cost inside the Tauri webview.

Round 4 (2026-11-13, same Office file, plus the gallery):
- Mode B (4D) is the default; theme, chibi and mode each start on the first option and then remember the last choice.
- The gallery gained the vmake.ai role outfits (school, magical, princess, warrior, ninja, mage, strawberry, baby dragon) and manga marks: sweat drop while busy, anger mark and tears when stuck.
- Office talks to agents without the terminal view: a floating question pin above each waiting agent answers it in one click (permission or multiple choice); clicking the pin, the name tag or the character opens the agent card.
- The agent card is a chat with the session: transcript turns, a composer that sends now when idle and queues when busy, session facts (model, effort, context used / limit with a meter, CPU and RAM, branch, uptime, last activity) and actions Compact, Handoff, Stop, Clear, Exit, Open tab. Clear and Exit ask first. A Details tab lists subagents and background tasks.
- "+ Giao việc" starts a new agent in a chosen worktree with a prompt; Handoff prefills it from the current agent.
- Bilingual with the app's scheme (Vietnamese key, English map); the language comes from the app setting (`iketerm.lang`), with no toggle in Office. The toolbar keeps only theme, chibi and view; the legend sits behind "? Chú thích"; reduced motion follows the system setting.
Data sources checked on this machine: the transcript's last assistant message has `model` and `usage` (context used = input + cache creation + cache read tokens). The context limit is not in the transcript; effort is only in `~/.claude/settings.json` (`effortLevel`), which is global, not per session.

Round 5 (2026-11-13): the gallery is approved. Its twelve styles moved to `chibi.js` (a classic script, since pages opened from file:// cannot import local modules), which both previews load. The Office chibi dropdown now lists those twelve styles; each agent's outfit is picked from its name, random-looking but stable, with no outfit setting. Face textures are cached per style, so many agents of one style share two textures.
Links: an event draws an arc with a flying packet that fades after about four seconds: main to subagent (dispatch), subagent to main (result), session to session (message), worktree to worktree (merge). At most twelve at once; with none, the scene stops animating. Sources in the app: Agent tool calls and task notifications in transcripts, SendMessage between sessions, git merges between worktrees.

Round 6 (2026-11-13): every agent gets its own colours (hair, clothes and outfit hue-shifted from a hash of its name; skin tones stay). Agents in different rooms walk over through the corridor in front of the rooms, turn to each other, talk in speech bubbles and walk back; agents in one room turn and talk in place, with a short arc. "Đi lại" switches walking off, then everything happens in place. Rooms gained a coffee bar, a cat, beanbags and a wall clock; the yard gained benches, flower beds, a vending machine and a ping-pong table. Idle agents now and then get coffee, pet the cat, chat on the sofa, stretch, or walk to the yard for a game of ping-pong; yard agents stroll. The scene animates only while someone walks, talks or plays.

Round 7 (2026-11-13): only main agents travel to other rooms (a subagent's errand to another room is run by its main). Trips to another room or the yard go by kick scooter, three times walking speed; inside a room agents walk. Each subagent and background task has its own small desk, stool and screen; yard agents have no desks. Rooms gained bookshelves, a printer, a water cooler and a tall plant; the yard gained a picnic table with an umbrella, a swing, a basketball hoop and a scooter rack. Status ring and history column follow an agent that walks.

Round 8 (2026-11-13): each theme has its own kit of props and vehicle (modern studio, gothic, vampire, sweet, cyber, miko: bar, pet, seats, corner piece, tall piece, yard trees and three yard props); the 4D history columns behind desks are gone, the time slider stays. Same worktree: agents talk in place; same room: the main walks over; other room: a courier ("Culi") rides to the sender, takes the message, delivers it, brings the answer back. Notification chimes (an agent asks, an agent finishes, a message lands) are synthesised with Web Audio; no room tone. Music: a YouTube embed (youtube-nocookie) in a visible mini player, as YouTube's policy requires; the app's CSP must allow it. All text over the scene is HTML (CSS2DRenderer) at full Retina resolution, with fewer labels when zoomed out; the view opens on the first room. App themes take muted room colours from the app palette; themed sets are a little darker. Text on accent buttons switches to dark on a light accent.

Round 9 (2026-11-13): the assign dialog's Worktree and Agent fields use the same dropdown as Theme and Chibi (no native selects left); the time slider is restyled. Music: saved songs show their YouTube titles (oEmbed, no API key) in a dropdown with remove buttons, previous and next buttons, and a minimise button that turns the panel into a small draggable player (still 200 px tall, as YouTube requires) instead of stopping the music. YouTube refuses to play from file:// (error 153); serve the sandbox over http, for example `python3 -m http.server` in this folder. Office actions, rooms and settings moved to a left rail; the music player sits bottom right and steps aside when an agent card is open.

Round 10 (2026-11-13): saved music moved from a dropdown to a side panel next to the player (title, kind, remove on hover, current song highlighted; ☰ shows or hides it, remembered); long titles no longer stretch the player. The 4D/3D switch left the toolbar: 4D is the default and 3D is a setting in ikeTerm's Settings.

Round 11 (2026-11-13): the music player has no Play button: ＋ in its bar opens a link box in place of the title, Enter plays, Esc closes. A link already saved (any URL form of the same video or playlist) plays that entry instead of adding a duplicate. A grip at the top-left corner resizes the player (280 to 900 px wide, 16:9 video), remembered. When a video ends the next saved song plays; 🔀 shuffles through songs not yet played this session; a lone saved video plays as a YouTube Mix so YouTube's suggestions follow. Opening the player resumes the last song, else the first saved one; with nothing saved it opens the link box. End-of-video detection uses the embed's postMessage events (`enablejsapi=1`); it was checked with a simulated event, not with a real video ending.

## Implemented (2026-11-13)

The approved Office preview is in the app as a third view (Terminal / Agents / Office):
- `src/office/scene.js` (+ `chibi.js`, `office.css`, `scene.d.ts`): the preview's scene ported as a module, mounted into a root element, all DOM ids prefixed `of-`, CSS nested under `.office-root`. Sample data and the random event generator are gone; `update(data)` repaints statuses and rebuilds the world only when rooms, desks, helpers or ports change. Subagents that start or finish become dispatch and result moments.
- `src/components/OfficeView.tsx`: lazy-loaded (three.js is its own 677 kB chunk), mounted on first open and kept behind the terminal afterwards. It maps tabs to rooms (repo), corners (worktree) and desks, and wires the scene to the app: pins answer a permission prompt with 1 / 2 / Esc, the chat sends or queues prompts, the actions write Esc, /compact, /clear, /exit, Giao việc opens an agent tab with the prompt. Without WebGL it shows a notice.
- Rust: `session_digest` reads the last 512 KB of a transcript for the card (model, context used, last 40 turns); effort comes from `~/.claude/settings.json`.
- Settings: "Office: thanh thời gian xem lại 30 phút (4D)", on by default.
Evidence: `tsc` clean, `npm run check` ok, `cargo test` 50 passed, clippy clean, Playwright 105 passed (new: Office with WebGL, Office without WebGL). Not verified: a real Tauri window, YouTube playback inside the Tauri webview, the context window size (assumed 200k, 1M past 200k).

## Monitor (2026-11-16)

Preview gate for the Monitor feature: watch Jira, GitLab, GitHub, schedules, local logs, custom commands and other agents per project, and send each event to one Claude tab. Nothing is implemented before the user selects.

- `2026-11-16-monitor-panel.html`: right panel in the Terminal and Agents views (Monitor button in the top bar, with a badge). Tabs: Monitor (grouped by project, on/off switch, menu), Sự kiện (what was sent where, queued or held), Hộp thư (events waiting for approval). "+ Monitor" opens a six-step dialog: Project, Loại, Tool (only signed-in tools; guessed from the git remote), Params (per tool: JQL with presets, MR/PR scope and target branch, cron, log command, custom JSON command, agent chain), Đích & cách gửi (target tab, what to do when it is closed, auto-send or inbox, prompt template, batching, author filter), Chạy thử (first run only records a baseline and sends nothing). Tabs that receive monitor events carry a "◉" chip in the sidebar, pane header and board cards.
- `2026-11-16-office-monitor.html`: copy of the approved Office preview with a Monitor station: its own area right of the project rooms, joined by the corridor. One watcher per monitor at a three-screen desk with a tool-coloured stripe and a status lamp (green running, amber event, red error, grey paused), a video wall of recent events, and its own courier ("Culi tin", blue cap) who carries each event to the target session and brings the answer back. Clicking a watcher opens a monitor card (params, interval, target, recent events, Chạy ngay, Tạm dừng, Sửa…).

Design rules carried into both: every monitor is a command run on an interval that prints `{id, state, title, url}` items, diffed against the last run; tools are templates over that. External text reaches the agent inside a `<monitor-event>` block marked as data, not instructions (Agentjacking, 2026-06); a target tab running `--dangerously-skip-permissions` defaults to the inbox. No webhooks.

Evidence: headless Chromium (SwiftShader), no console errors on either page; wizard walked from Project to Save by script; no horizontal page scroll at 390 px for the panel; Office station, video wall, lamps, monitor card and the courier leaving the station checked on screenshots. Not verified: a real Tauri window, keyboard walk of the Office station, Office at 390 px.

| ID | Option | Status |
| --- | --- | --- |
| P | Monitor right panel + six-step dialog | Draft |
| O | Office Monitor station with its own courier | Draft |

Round 2 (2026-11-16, user: "P ổn, cần polish, dropdown theo design system; O: đường tới monitor xa, không liền với yard, culi bỏ tên, layout giống công ty IT hơn"):
- P: every native select is now the Office preview's dropdown (after `ui/dropdown-menu`: trigger with label, popover, group labels, check on the chosen item, arrows/Home/End/Enter/Escape); row and inbox actions open a `role=menu` with the same look (Chạy ngay, Sửa, Nhân bản, Lịch sử, Xoá; "Tab khác" lists the project's tabs). Switches use the accent like `ui/switch`. Rows got a kind icon with a status dot, tool tag, target line; the panel header shows running / error / paused counts; the dialog got icon cards, a step summary pinned at the bottom, grouped checkboxes and focus rings.
- O: one office floor. Left to right: lobby (logo wall, reception desk, waiting sofa, glass meeting room), the project rooms, then the Monitor room (renamed from "Trạm Monitor", now with a server rack), all on one slab with a carpeted corridor in front and the yard running the full width. The orange-cap courier waits in the lobby, the blue-cap one in the Monitor room; both are just "Culi". Project rooms got a whiteboard with sticky notes.
Evidence: headless Chromium, no console errors; dropdown keyboard selection, action menu and the whole dialog walked by script; panel has no horizontal scroll at 390 px; Office overview, lobby and Monitor room checked on screenshots. Not verified: a real Tauri window, Office at 390 px.

## Sidebar with many worktrees, and the terminal grid (2026-11-16)

`2026-11-16-sidebar-grid.html`: preview gate for how the sidebar shows a repo with a primary worktree, several feature worktrees and agents with many subagents, and how grid panes are chosen. Switches at the top compare the options.

| ID | Option | Status |
| --- | --- | --- |
| A | Sidebar tree: primary pinned first (★), worktrees with tabs ordered needs-you → running → idle, worktrees without tabs folded into one row; each worktree has a colour swatch reused on pane chips | Draft |
| B | Sidebar by state: primary on top, then groups Needs you / Running / Idle / No tabs | Draft |
| S1 | Subagents as nested rows under their tab, at most 2, "+n" opens the rest | Draft |
| S2 | Subagents as a count chip on the tab row | Draft |
| G1 | Free grid: panes from any worktree of the repo; drag a tab from the sidebar into an empty slot or onto a pane to swap; "New pane" (⌘D) opens a dialog to pick repo, worktree (or a new one), what to open and a first prompt | Draft |
| G2 | Worktree grid: picking a worktree fills the grid with that worktree's tabs | Draft |

Every pane header carries its worktree chip, model and effort; Claude panes have the context footer. Evidence: headless Chromium, no page errors; drag, dialog and both modes exercised by script; no horizontal scroll at 390 px.

Selection (user, 2026-11-17): A + S2 (count chip) + G1, plus a view menu at the top of the sidebar and collapsible projects. Implemented: sidebar view menu (fold worktrees without tabs, git numbers, subagent chip, sort by attention or name, collapse/expand every project), per-project collapse kept in localStorage, primary worktree pinned with ★ and a colour swatch per worktree, folding starts at three worktrees without tabs, more padding on rows and a 288 px default width. Grid: its own pane list saved with the session, tabs dragged from the sidebar (pointer events, since Tauri takes HTML5 drag and drop) replace a pane or add one, ⌘⇧D opens New pane (repo, worktree or a new one, preset, first prompt), ⌘D still splits with a shell, pane headers carry the worktree chip.

## 2026-11-17: Sources + Diffs

File: `2026-11-17-sources-diffs.html`. Request: turn the Changes panel into Sources + Diffs, so files can be read in an IDE-like view.

| ID | Option | Status |
| --- | --- | --- |
| A | Left rail switches Sources (file tree with a filter; changed files carry M / A / D, folders a dot) and Changes (commit, push, changed files as today). Right side opens files in tabs; each file shows Source (whole file, change marks in the gutter) or Diff (unified or two columns). Read-only. Panel on the right or full screen | Draft |

Sample data only. Evidence: headless Chromium, no page errors, tree, tabs, Source, Diff and two-column views exercised by script; no horizontal scroll at 390 px.
