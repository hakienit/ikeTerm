# UI sandbox: full-app redesign (2026-10-19)

> The Office view moved out of ikeTerm on 2026-11-27 into `../ikeTermOffice`. Office drafts, paths and `src/office/*` named below now live there; this log keeps them as history.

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
- `2026-11-13-office-gothic-chibi.html` (deleted 2026-11-19: no chibis): gothic chibi characters (toon shading, outlines), bats as subagents, stained glass, candles. Superseded by the next file.
- `2026-11-13-office-chibi-themes.html` (deleted 2026-11-19: no chibis): the current draft. Rooms are 12.5 x 9 and laid out in one row so no wall hides another room; the background-session yard runs along the front. Five themes (Gothic, Sweet Lolita, Vampire Night, Cyber-goth, Miko Shrine) change the characters, the familiar that stands for a subagent (bat, bunny, drone, fox), the props, the light and the UI colors. "Toàn cảnh" fits the whole world; room chips fly the camera to one room. Evidence: headless Chromium, no console errors in any theme, no horizontal scroll at 390 px.

Round 3 (2026-11-13, same file `2026-11-13-office-chibi-themes.html`):
- Office theme defaults to the current ikeTerm theme (the six palettes of `src/lib/themes.ts`, in a plain modern studio). The gothic and other sets are opt-in.
- Second dropdown picks the chibi type: SD, Nendoroid, Kemonomimi, Mochi, plush animal, Voxel, Robot.
- Every subagent and every background task is its own small chibi in front of its parent's desk, holding a prop for its kind.
- One big room per project, one corner per worktree, one desk per agent session; detached sessions in the yard.
- Dropdowns follow the app's design system (ghost trigger, popover with group labels and a check, Geist font), listbox keyboard support: arrows, Home/End, Enter, Escape. In the React build they would be `DropdownMenu` + `RadioGroup`.
Evidence: headless Chromium, no console errors; keyboard selection and Escape/outside-click close checked by script; no horizontal page scroll at 390 px.

## Chibi gallery (2026-11-13)

`2026-11-13-chibi-gallery.html` (deleted 2026-11-19: no chibis): twelve kawaii chibi styles built in code (no model files) so the user can pick the ones Office should offer: pastel clay, vinyl blind-box, Nendoroid, anime fantasy, jelly bean, plush animal, 3D avatar, handmade clay, spooky cute, mochi blob, kemono plush, mini robot. Faces are painted on a canvas (gradient iris, layered highlights, lashes, blush) and wrapped on the head, with a blink texture. A rim light separates each silhouette. "Thấp" is toon shading without shadows (the planned default in the app); "Cao" is PBR clay, glossy vinyl and plush sheen with environment reflections and soft shadows. All cards share one WebGL context with scissored viewports and draw only when visible.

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
- `2026-11-16-office-monitor.html` (deleted 2026-11-19: no chibis): copy of the approved Office preview with a Monitor station: its own area right of the project rooms, joined by the corridor. One watcher per monitor at a three-screen desk with a tool-coloured stripe and a status lamp (green running, amber event, red error, grey paused), a video wall of recent events, and its own courier ("Culi tin", blue cap) who carries each event to the target session and brings the answer back. Clicking a watcher opens a monitor card (params, interval, target, recent events, Chạy ngay, Tạm dừng, Sửa…).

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

## Office layouts (2026-11-17)

User: the current Office "is not pretty and does not look like an office (room layout, scenery)"; asked for five previews that differ from each other by more than half.

- `2026-11-17-office-layouts.html`: forty layouts (five, then five, ten, ten and ten more on the user's requests) of the same sample data (3 repos, 5 worktrees, 9 agents, 3 subagents, 3 monitors, 2 background sessions), switched with the tabs, the left and right arrow keys, or keys 1 to 9 and 0 for the first ten. Click the card title to fold the card. Standalone Three.js page (three@0.170.0 from CDN) that reuses `chibi.js`. Each layout has a card that says what a repo, worktree, agent, subagent, lobby, Monitor and background session become, with gains and costs.

| ID | Layout | Repo is | Camera, light | Status |
| --- | --- | --- | --- | --- |
| A | Tower cut open at the front (doll's house), city at dusk | one floor | orthographic, near front | Draft |
| B | Outdoor campus on a floating island, glass pavilions round a plaza | one pavilion | orthographic, isometric, day | Draft |
| C | Open brick loft, no walls, mezzanine, kitchen, glass meeting room | a desk cluster on its own rug | perspective, late sun | Draft |
| D | Architect's floor plan: corridor spine, glass rooms, names painted on the floor | one room along the corridor | orthographic, from above, light theme | Draft |
| E | Round glasshouse at night, terraces round one tall tree | one sector, worktrees on tiers | orthographic, front, lanterns | Draft |
| F | Space station over a planet: command hub, habitat modules on spokes, solar wings | one module | orthographic, isometric, space | Draft |
| G | Japanese courtyard house: tatami rooms and a veranda round a garden with cherry trees | one wing of the house | orthographic, isometric, morning | Draft |
| H | Train stopped at a snowy station: the engine is the Monitor room | one carriage | orthographic, three-quarter, snow | Draft |
| I | Vietnamese tube-house street cut open at the front, pavement tea stall, lanterns | one house, worktrees on storeys | orthographic, near front, morning | Draft |
| J | Neon graph: floating hex tiles joined by light bridges, no building | a cluster of tiles | orthographic, isometric, dark | Draft |
| K | Wooden sailing ship moored at a pier, decks step up from bow to stern | one deck (or the tender) | orthographic, isometric, sea by day | Draft |
| L | Treehouse village: decks at different heights on giant trees, rope bridges | one tree, worktrees on decks | orthographic, low angle, forest | Draft |
| M | Burrow cut open like an ant farm: chambers, tunnels, ladders, block soil | a level of chambers | orthographic, front on | Draft |
| N | Mekong floating market at sunrise: boats moored at one pier, stilt house | one boat | orthographic, isometric, water | Draft |
| O | Castle with a moat: great hall, library, smithy round a courtyard | one hall | orthographic, isometric, golden hour | Draft |
| P | Airport apron: aircraft with the roof cut away, control tower | one aircraft | orthographic, isometric, day | Draft |
| Q | Farm: fenced fields, a different crop per worktree, barn and windmill | one field | orthographic, isometric, afternoon | Draft |
| R | Step pyramid with hanging gardens at sunset, a stair down the middle | one tier, worktrees left and right of the stair | orthographic, front, sunset | Draft |
| S | Tiny office on a giant desk: open book, spiral notebook, coaster, huge laptop | one object on the desk | orthographic, isometric, lamp light | Draft |
| T | Transit map: a coloured line per repo, a station per worktree, trains running | one line | orthographic, from above, flat and light | Draft |

User after A to T: "none of them looks like an IT office". The IT set (first tab row, opened by default) uses a shared kit: workstations with two or three monitors showing code (`rig`), server racks with blinking lights, wall screens (CI, kanban, burn-down, network map), glass rooms, phone booths, and `pod()`, a team bench whose near side sits with its back to the camera so the screens show.

| ID | Layout | Repo is | Look | Status |
| --- | --- | --- | --- | --- |
| IT1 | Open floor: team benches, glass meeting rooms, NOC by the racks, pantry | one pod | daylight, grey carpet | Draft |
| IT2 | NOC: curved rows of consoles facing a video wall, seen over the operators' shoulders | one curved row or half of it | dark blue | Draft |
| IT3 | Data centre: rack rows on a raised floor, cages, cooling units, security gate | one row of racks | cold white and blue | Draft |
| IT4 | Start-up in a garage: mismatched tables, home-made server shelf, roll-up door | a table cluster with a pennant | warm bulbs | Draft |
| IT5 | 1990s cubicle farm: grey partitions, beige CRTs, vending machine, lifts | a block of cubicles | beige, fluorescent | Draft |
| IT6 | Scrum room: a sprint board on the back wall with one card per agent in the column of its state | a taped team zone | bright, light wood | Draft |
| IT7 | One floor of an office tower: lift core in the middle, desks by the glass, city outside | one side of the floor | daylight, sky | Draft |
| IT8 | Remote team: a video-call grid, each agent in a room at home, subagents as picture-in-picture | a group of tiles with one frame colour | front on, dark app background | Draft |
| IT9 | RGB studio: triple monitors, gaming chairs, arcade machines, glowing server closet | a pod inside a glowing hexagon | dark, LED colours | Draft |
| IT10 | Playful two-level tech HQ: slide, ping-pong, micro-kitchen, glass war room on the mezzanine | a pod on the ground floor or the mezzanine | white with primary colours | Draft |

User after the IT set: "keep every design; I need ten more that are more creative and impressive at a grand scale". The macro set (first tab row, opened by default) keeps the IT workstations and racks but puts them in very large scenes, 100 units or more across. A column of light in the status colour stands over every agent (`beam`), so a state reads at the whole-scene zoom; `holo()` screens float in the air; fog gives depth.

| ID | Layout | Repo is | Look | Status |
| --- | --- | --- | --- | --- |
| M1 | Motherboard city: chips are buildings, gold traces carry lights to the CPU | one chip, people on its roof | dark green and gold | Draft |
| M2 | Megatower rising out of a sea of clouds, ring decks round the core, lifts of light | one ring deck | dawn above the clouds | Draft |
| M3 | Launch complex: a rocket in every repo's bay, the release on the pad, mission control | one assembly bay | dawn, sea behind | Draft |
| M4 | Arch dam in the mountains: data halls on cliff terraces, spillways, pylons | one terrace | alpine day | Draft |
| M5 | Git world-tree of light above night clouds: trunk is main, boughs are repos, commits are dots | one bough, worktrees on branches | night, aurora | Draft |
| M6 | Megacity canyon in the rain: sky-bridges between towers, hologram billboards, flying traffic | one sky-bridge | dark neon | Draft |
| M7 | Cloud citadels: floating marble islands whose temple columns are server racks, bridges of light | one island | golden hour | Draft |
| M8 | Pipeline megafactory: a line per repo, packages ride BUILD, TEST, PACK, DEPLOY | one production line | industrial hall | Draft |
| M9 | Undersea data city: glass domes, fibre cables to the horizon, a whale overhead | one dome | deep blue | Draft |
| M10 | Little planet: towns on a small globe, links arc over the atmosphere, moon and satellites | a group of towns | space | Draft |

Known gaps: sample data only, no walking, links, pins or chat; all forty use a shadow map, which the app's Office does not use today (GPU cost not measured in WebKit); labels overlap when subagents sit close; in the macro set an agent is about 30 px tall at the default zoom, so faces need a zoom in; K to T draw many small meshes (crops in Q, soil blocks in M, keys in S) and would need instancing in the app. Evidence: headless Chromium (Metal), no page errors in any of the forty; screenshots checked by eye. No selection yet.

## Office walk mode (2026-11-18)

Direction after review (user, 2026-11-18): the controls, camera and collision are the approved feel, but walk view will
use the chibi characters and enter whichever map the Office is showing, so the realistic avatars here are a reference
only. The spec is `docs/office-view-spec.md`.

`2026-11-18-office-walk.html` is a playable spike of a third-person Office: the user is one fixed character (the PM)
who walks through layout C (the brick loft) and talks to agents at their desks. It answers one question: can the
Office look like a real place with realistic people and still run smoothly.

- **Controls:** `W` `A` `S` `D` or the arrow keys walk, `Shift` runs, the mouse turns the camera (click the page to
  lock the pointer, or drag), the wheel zooms, `E` opens the card of the nearest agent or monitor, `M` toggles the map.
- **People:** seven avatars and eight animation clips from Microsoft Rocketbox (MIT, Copyright (c) 2020 Microsoft).
  `2026-11-18-office-walk-assets.js` (12.8 MB) holds the FBX files as they are, the colour textures at 1024 px and the
  clips resampled to 15 keys per second. The page needs this file next to it, and the network for three.js.
  The file is ignored by git; `2026-11-18-office-walk-pack.mjs` rebuilds it from the Rocketbox downloads.
- **Scene:** a 36 × 22 m loft, 6.4 m high. Each repo is a rug with benches under a hanging sign, a worktree is one row
  of desks, subagents sit at laptops at the end of the bench. The PM room is the glass room in the front right corner.
- **Collision:** the player is a circle against floor-plan rectangles; tall rectangles also pull the camera in.

Evidence: with real key and mouse events in Playwright, Chromium and WebKit both pass the same checks (prompt and card
with `E`, walking, running, the wall stop, the camera staying inside, 80,000 random run-sized steps never ending inside
a solid) and hold 60 frames per second at 1440 × 900 with about 1,250 draw calls.

Known gaps: sample data only; agents never leave their chairs; no normal or specular maps on the avatars; typing is a
hand wiggle on a sitting clip, not a typing clip; pointer lock is not exercised by the checks (headless Chromium does
not grant it); frame rate is not measured in the Tauri app.

## Office sandbox (2026-11-18, without chibis since 2026-11-19)

`2026-11-18-office-sandbox.html` is the app's Office with sample data: walk view, maps, people. Open it with `#walk` at
the end of the address to start in walk view.

It is generated, not written by hand: `2026-11-18-office-sandbox.build.mjs` reads `src/office/scene.js`, the maps,
`ambience.js` and `office.css` as they are, adds sample data and writes one page. Rebuild after any change to the
Office:

```sh
node docs/ui-sandbox/2026-11-18-office-sandbox.build.mjs
```

- **Toggle:** `Shift` + `Tab` from the scene, or the "Đi bộ" chip. The world is not rebuilt; the overview keeps its
  camera and comes back as it was.
- **Player:** one chibi with a "Bạn · PM" tag. Walking is a bob, a waddle, a lean and an arm swing in code.
- **PM room:** the glass room in the lobby, relabelled, with a door cut into its front pane. Walk view starts there.
- **Floor plan:** read from the world itself: every mesh that stands on the floor becomes a rectangle, high ones also
  stop the camera, characters are circles read each frame. No list is kept by hand.
- **Talk:** `E` opens the card the overview opens on click (agents and monitor keepers); walking away closes it.
- **Drawing:** every frame only while a movement key is held or the camera turns, and for a moment after; otherwise the
  30 frames per second of the overview.

Evidence, with real key events in Playwright, Chromium and WebKit, 1440 × 900: entering at the PM room, walking out of
its door, running (7.5 units per second), `E` opening and closing a card, 80,000 random run-sized steps from the PM
room that never end inside a solid and reach the far end of the map, no continuous drawing when standing still, and
the return to the overview all pass. Running holds 60 frames per second in both engines; the worst single frame in WebKit was 19 ms in one run and 32 ms in
another, against a limit of 33.

Step 3 adds, in the same patch:

- **Free fly:** `F` lifts the camera off the body. It moves where it looks (`Space` and `C` up and down, `Shift` faster),
  passes through everything and stops 8 units outside the map. `F` again lands on the free floor under the camera, or at
  the nearest checkpoint when there is none. `E` and the minimap keep working from the air.
- **Checkpoints:** the PM room and every room the overview lists (seven on the sample data). `T` opens the list, `1`–`9`
  go straight there, and a click on the minimap goes to the nearest agent or checkpoint. A teleport looks for the free
  spot nearest to its target, so it never lands inside furniture; it is a 130 ms fade, or a cut with reduced motion.
- **Next agent that needs you:** `N` goes round the agents in state waiting or stuck and faces each one.
- **Solid people:** the player cannot run through a character, and a walking agent that would end a step inside the
  player is put back on the player's edge, so it slides round. After one second of being held in place the player gets
  more room.

Evidence for step 3, same set-up, Chromium and WebKit: climbing in free fly while the body stays, flying through the
back wall to the fly bounds, landing at a checkpoint from outside the map and on the floor from above a room, all
seven checkpoints by number without landing in a solid, the list, `N` reaching all three agents that need the user,
a minimap click on an agent, the player stopping at a seated agent, and an agent placed on the player being moved off
all pass. Free fly holds 60 frames per second (worst frame 18 ms in WebKit). The step 2 checks still pass.

Step 4 (the performance budget of the spec's section 7) adds, in the same patch:

- **Merged meshes (`officeBatch`):** after each build, every mesh that never changes is merged with the others whose
  material differs only in colour; the colour moves into the vertices. Characters are merged per moving part. The
  originals stay in the graph on a layer the cameras skip, so the floor plan, picking and disposal are unchanged. The
  work runs in slices of a few milliseconds. Add `nobatch` to the address hash to see the page without it.
- **Focus:** while the window is not focused nothing animates; a change still draws one frame.
- **Quality levels:** the walk view watches its own frame time. Level 1 draws at device pixel ratio 1, level 2 also
  caps walk view at 30 frames per second. It goes down after a second of long frames and comes back after a wait that
  doubles when a step up does not hold.

Evidence for step 4 (numbers in the spec, section 7.4): draw calls fall from 1,340–2,300 to 244–336 in four fixed
scenarios in both engines, with the same picture; five rebuilds in a row merge again and do not pile up geometry;
entering walk view costs 19–26 ms; an unfocused window draws 1 frame per second instead of 30; with the processor
slowed 20 times the level goes 0, 1, 2 and returns to 0 at normal speed. All step 2 and step 3 checks still pass.

Step 5 (the map contract of the spec's section 5.2) adds, in the same patch:

- **`MAPS`:** a map is a name and a `layout()`. The layout gets the sizes of the lobby, the project rooms, the Monitor
  room and the yard, draws its own shell and returns where each goes. The scene's own code then draws the contents.
  The patch changes `build()` and the shared builders at about twenty named lines so that every position comes from the layout.
- **Two maps:** "Dãy phòng" is today's Office expressed as a layout. "Loft gạch" follows draft C, and not the room
  layout of the strip (user, 2026-11-18): one brick hall in a warm afternoon mood, with tall arched steel windows that
  throw light on the floor, two steel trusses and a neon sign. A project is a cluster of desks on a round-cornered rug
  in two tones of its own colour; a worktree is a row in the cluster, the second one a column along the left edge; each
  desk has a pendant lamp. The Monitor room is a mezzanine in the back left corner (the shared Monitor room, lifted 3.8
  units, with stairs, a railing and a library below); background sessions sit in the sofa corner in front of it; the
  lobby is by the door on the left wall with the logo and the reception; the bar kitchen is at the back right; the
  glass room in black steel at the front right is the PM room. The right wall, the front wall and the ceiling are
  planes that face inwards, so the overview and free fly see through them from outside. Nobody can walk up to the
  mezzanine yet; its keepers can be talked to from below.
- **Map dropdown** at the top of the "Giao diện" group switches map without reloading; `#map=loft` in the address
  starts on the loft. A switch rebuilds the world from the same data and restarts walk view in the new PM room.
- **"Nhân vật" dropdown:** Chibi or Người thật. In people mode every character is a Rocketbox avatar that rides on its
  hidden chibi rig (so walks, status marks, cards and picking are unchanged), seated characters get a desk of a
  person's height and a chair, the chibi style menu is hidden, and a "PM" dropdown chooses the user's own character,
  which nobody else then wears. It needs `2026-11-18-office-walk-assets.js` next to the page; without it the page says
  so and stays on chibis. `#people` in the address starts in people mode.
- **The left rail** has a panel of its own (background, border, blur) and sits above the labels, so its menus can be
  read over a bright scene (user, 2026-11-18). A menu of the rail flies out beside it, level with its button and
  kept inside the window (user, 2026-11-18): under its button it was wider than the rail, which clipped it and scrolled
  the whole rail sideways, and opened in place it made the rail long. The rail no longer shrinks its own items, which
  had squeezed the "Giao việc" button flat. A check opens every menu at two window sizes and asserts that every option
  is beside the rail, inside the window, on top and whole, that the rail keeps its height and the button its size.
- **Room chips choose several rooms** (user, 2026-11-18): each chip is a toggle, and the overview frames every chosen
  room together, from their zones. "Toàn cảnh" clears the choice and is pressed when none is chosen. On opening, the
  lobby is the one room chosen, as before. In walk view a room chip takes the player to that room.
- **After the sync with origin on 2026-11-18:** the app's own rail gained a solid panel with a backdrop filter in the
  same days. The page is rebuilt from that source, and the patch turns the filter off on the rail, because a filtered
  rail becomes the frame of its fixed menus and clips the fly-out again.
- **People mode is drawn like the walk demo** (user, 2026-11-18: switching to people must reach the realism of
  `2026-11-18-office-walk.html`, scene and objects too): physical materials instead of toon shading, no ink outlines,
  one sun that casts soft shadows, a room environment for reflections, the demo's brick (with relief) and plank
  textures on the loft, muted rugs, the demo's plants, and the demo's desks (steel legs, two screens whose bar follows
  the agent's state, keyboard, mug, office chair) in place of the chibi desks. Subagents are full-size people. Quality
  level 1 also turns the shadows off. Chibi mode is unchanged. People mode walks at 216–293 draw calls and 60 frames
  per second in Chromium and WebKit; the props of the shared kit (lamps, bookshelves, the cat, sofas) are still the
  chibi shapes with physical materials, and the strip map keeps its painted windows.
- **People mode, second pass** (user, 2026-11-18: real versions of the shared props, and no two characters alike):
  the floor lamp, bookshelf, coffee bar, cat, armchair, printer, water cooler, vending machine, yard trees and the
  strip's windows are rebuilt in people mode from boxes, cylinders and spheres with physical materials (`realProp`,
  `realFloorLamp`, `realShelf`, `realTree`, `realWindow`); the theme decor becomes a plant. The asset file now holds 26
  Rocketbox avatars (about 45 MB, still out of git). Each character gets an avatar of its own, never the PM's, and its
  own height (0.94–1.06) and width (0.93–1.09); skin, hair, clothes and build therefore all differ. Only when the
  characters outnumber the avatars does one return, with another build and a tint. Avatars are read one per timer turn.
  A check asserts 20 people, 20 avatars, 20 builds. Still chibi shapes: sofas and tables drawn inside the room, lobby
  and yard code, the scooters, the worktree lamp posts. JS heap in people mode is about 180 MB.
- **People mode, third pass** (user, 2026-11-18: people floated above their chairs, hands missed the keys, desks and
  areas were untidy, and the map must stay draft C in both modes):
  - *Sitting.* The hip height of a clip was scaled by that clip's own rest pose, which for the sitting clips is already
    seated, so seated people stood 0.35 too high with bent legs. Every clip is now scaled by the standing skeleton. The
    first walk demo had the same slip and is fixed too.
  - *Desk, keys, chair.* They are placed from the pose measured on the sitting clip: wrists 0.21 in front of the seat
    line and 0.78 up, hips 0.59 up. The desk's near edge is at 0.12, the keyboard under the fingers, the seat under the
    thighs. A shorter or taller sitter is raised or lowered so the wrists stay on the desk. A check measures every
    seated person on both maps (hips, wrists, reach, feet).
  - *Layout.* In people mode the loft keeps draft C's plan at a person's scale: desks 2.0 apart instead of 3.7, each
    subagent in the same line right beside its parent instead of a huddle in front of its desk, tighter rugs and bands,
    pendants at 2.9. Chibi mode keeps the draft's own measures.
  - *Also.* Monitor keepers sit at real desks on a plank mezzanine; characters walk at 1.8 units a second (a chibi's 5
    is a sprint for a person) and stand on scooters; the status ring on the floor is hidden, the screens carry the
    state; the loft's windows show a skyline against the low sun.
  - The build script now takes only the first paragraph of a replacement block: a comment written before the next
    block had been pasted into the replaced line and commented out the rest of it.
- **Clicking a character** works again in both views: the merge pass of step 4 had moved a character's meshes to a
  layer the pick ray did not look at.
- **Zones** now come from the rooms and the layout, not from numbers tied to one map.

Evidence for step 5: one suite of eleven checks (listed in the spec, section 5.2) passes on both maps in Chromium and
WebKit, with chibis and with people; eleven more checks cover the character menus (everyone becomes a person, the chibi
style menu hides, the PM menu changes the player and takes that character from everyone else, a person walks at 1.9
and runs at 4.3 units per second, a click opens a card, and back to chibis); a flood of the floor from the PM room reaches every checkpoint and every one of the 15 characters on both;
walking costs 267 draw calls on the strip and 214 on the loft at 60 frames per second; 90 seconds of walking on the
loft draw 60 frames per second with no page error. The earlier step 2, 3 and 4 checks still pass.

Known gaps: the loft reuses the kit of the strip, so it proves the layout part of the contract, not maps with their own
kind of rooms or several levels; on the loft agents walk along the aisle and may cross furniture, as they do not
collide with anything; one 47 ms frame was seen in WebKit free fly; labels have no depth, so far labels pile up and
cover the left menu; entering and leaving cut instead of flying; the sky is the flat background colour; pointer
capture is not exercised by the checks; nothing is measured in the Tauri app, on Windows or Linux, or on an 8 GB
device.
- **People mode, fourth pass** (user, 2026-11-18: a window flickered, hands were wrong, people bobbed on their chairs,
  the stairs could not be climbed): the arched window is a half disc with its own sky material; a busy person types
  with both hands placed on the keys by two-bone IK, and other states play their own seated clip; the chibi hop and
  sway are reset every frame; the loft's stairs and mezzanine are walkable (`walkHeight`, a second list of solids for
  the upper level). Sofa, armchair, plant, shelves, pendant lamp, coffee table, bar stool and coffee cart are Poly Haven
  models, and brick and floor are Poly Haven textures (`2026-11-18-office-env-pack.mjs`).
- **Moved into the app** (user, 2026-11-18: "tích hợp luôn office views people mode vào app và test trên app luôn"):
  the patch file is gone. Its code is in `src/office/scene.js`, the asset files are `public/office/people/` (one file per avatar
  and per clip, split 2026-11-18) and `public/office/env/` (one file per texture or model, in a
  folder per kind of object; in git since the user dropped chibi mode for good; rebuilt by the two pack scripts), and Settings has an "Asset Office" section
  with a picture of every person, material and model. `2026-11-18-office-sandbox.html` is rebuilt from the app's
  scene by the build script and is the page the check scripts drive; `?chibi` shows the fallback look.
- **Nothing through anything at the desk** (user, 2026-11-18: "tay đang xuyên qua bàn phím", "kiểm tra các tương tác
  khác xem có bị xuyên vật thể không"): the typing hand is turned palm down and its fingers taken out of the clip's
  loose fist towards the bind pose (`personType`, now at module scope and shared with the clip preview in Settings).
  Bone positions of all eight seated clips were measured against the boxes of desk, keys, screens, laptop and chair:
  the chest was 6 to 12 cm inside the chair's back and wrists, elbows and fingertips 2 to 4 cm inside the desk. The
  desk top went from 0.75 to 0.715, the chair's back moved behind the seat and leans away, the seat is lower, the
  chair's feet are turned away from the shoes, the laptop stands further off. What is left is 1 cm or less (contact).
  Not measured: people on the move, on sofas, at the bar, in the yard.

## Office map draft: department floor (2026-11-20)

`2026-11-20-office-departments.html`: a map draft taken from a reference image the user liked, used only as a
reference, not copied. A bright office floor seen from above at an angle: every repo is a department room with low
partitions that opens onto one straight central corridor (the reference sets its rooms in a diagonal grid), every
worktree is a cluster of facing desks with a status ring on the floor, a numbered badge with the agent count sits on
each room's back wall, and a worktree with no agent shows its free desk with "+ Giao việc". The far wing holds the
lobby with reception and stairs, the glass Monitor room and a library for background sessions; a pavement with
planters and a street run along the glass front. People are plain mannequins (no chibi); couriers walk the corridor.
Sample data only.

Known gaps: flat colours instead of the app's PBR textures and Poly Haven models; no ceiling, roof garden or view
through the windows; the mannequins are not the app's people; not measured on a small window beyond the layout of
the card.

## ikePreview: a file preview pane (2026-11-20)

`2026-11-20-ike-preview.html`: a draft of a pane that shows the files named in a terminal, beside it, instead of an
editor or the browser. Clicking a path in the terminal opens the link menu with a new first item, "Xem trong
ikePreview" (Enter). The pane keeps several files as tabs, follows each file on disk (it reads it again when it
changes), opens a file at its `:line`, and has "Mở bằng…" and Finder in its bar. The top switches between the kinds of
file drafted: Markdown (rendered, with a table of contents, or its source), code (highlighted, the line from the path
marked), JSON (a tree that folds, or its source), CSV (a table with a sticky header and first column, filter, sort),
images (on a checkerboard, zoom), PDF (page thumbnails and pages), diff and patch, logs (levels coloured, follows the
tail), HTML (in an isolated frame with no script or network, or its source), and anything else (name, size, date,
and the ways to open it). Sample data only; nothing reads files.

Known gaps: no real parsing or highlighting (the samples are written out); the split, tab close and mode toggles are
drawn but only the tabs and the menu work; not checked on a narrow window beyond the stacked layout.

`2026-11-25-agents-board.html`: draft for item 2 of the Multica proposals (`docs/competitors/2026-11-25.md`). The Agents view
gets a Danh sách | Board switch, remembered. The board has four columns derived from real state, never dragged: Cần bạn
(waiting on permission or an answer), Đang chạy (busy or a background command), Chờ review (idle, and the worktree has
uncommitted files or unpushed commits), Xong (idle and clean, or the tab exited). Cards are Claude tabs and `--bg`
sessions without a tab; a card shows repo, branch, what it does or waits for, time in that state, permission buttons,
a git chip that opens the Changes panel, and link chips. Hover shows stop or continue and open terminal. Sample data
only; buttons show a toast.

`2026-11-25-agent-library.html`: draft for part 3a of item 3 (an agent library in ikeTerm). A Settings page,
"Thư viện agent", lists workflows, skills, agents, rules and MCP servers (name and transport only, never a command, URL or token) by scope: Repo (read from the repo, never written), Global
(`~/.claude`) and ikeTerm (empty until part 3c). Read-only; only workflows run. A repo that orchestrates itself (demo-fe:
`.hba-agents/` and a Workflow hook; LES: `LES-AGENT.md`) is detected, and its Run button only sends the task as plain text
to the repo's lead. The run dialog picks repo, workflow, the task, where (new worktree or an open tab), how (prefill or
send now), shows the exact prompt, and for a LES repo's new worktree offers `les team on`. A third screen shows the three
entry points: Agents view toolbar, the New task dialog's Workflow field, and the quick actions panel. Sample data only.

`2026-11-26-workflow-gates.html`: draft for part 3b of item 3. A workflow script cannot wait for a person: a gate is a
value the run returns (for example `status = GATE1`), and the lead reruns it with new args after the person approves.
The user declares gate rules in ikeTerm, per repo and workflow (never written into the repo): which field of the run's
`.result` means which gate, a label, a line of the result to show, and up to three buttons with a prompt template
(`{{workflow}}`, `{{runId}}`, `{{result.path}}`). A session whose newest run matches a rule goes to the "Cần bạn" column
with the label, the quoted line, the buttons and "Xem kết quả"; a button opens the session's tab and types the
prompt into its input (never sends it: an approval must be the user's own words). The session's flow gets a gate chip,
a gate card after the phase that returned it, and a drawer with the trimmed result. Four screens: board, the prefilled
input, the flow, the rule editor in the Library. Sample data only.

`2026-11-26-framework-builder.html`: draft for part 3c1 of item 3. The Library's "ikeTerm" scope stops being empty: Roles
(BA, SA, Dev, QA/QC, Tester, Code Review, and the PM/Orchestrator that is the user's own Claude tab) with an
instruction, model and effort, MCP servers to use or avoid (a hint in the prompt; ikeTerm never edits MCP config),
inputs, outputs and a done criterion; and ikeTerm-owned Workflows made of stages. A stage has steps (a role and its
task), runs sequentially or in parallel, automatic (one Workflow script) or on the user's click, may have a fix loop,
and may end in a gate (an ikeTerm script returns a known gate result, so no rule is needed). A per-repo table binds
each role to an agent the repo already has (`.claude/agents`), suggested by name: a bound role runs as that agent
(its model, tools, skills) with the role's instruction appended; an unbound one runs on the role's own instruction
and model. A repo that orchestrates itself gets a brief for its lead, not a script. Sample data only.

`2026-11-26-workflow-jobs.html`: draft for part 3c2 of item 3, running an ikeTerm workflow. Each automatic stage is one
Workflow script that ikeTerm generates and writes under `~/.iketerm/runs/<job>/` (never into a repo); the prompt only
names the `scriptPath`, so the user can open and read it before Enter. Every run is a job (workflow, repo, tab, task,
ticket); each stage's progress is read from Claude Code's own run records; a finished stage gives the job card a button
that types the next stage's prompt, never sends it. A repo that seems to orchestrate itself gets a text brief for its
lead instead of a script. Four screens: the run dialog (source, stages, ticket and task, where, the exact prompt), the
board's job card, the flow's job strip with the next prompt, and the brief for a self-orchestrating repo. Sample data only.

`2026-11-27-job-trace-quality.html`: draft for part 3c3 of item 3, tracing and measuring. Every job gets a six-link
trace (ticket, branch and commit, merge request, merge, live test, close); each link shows its source: the stage's
result, ikeTerm's own read-only check with a command the user declared per repo, or the user by hand. Closing a ticket
has two ways: a prompt typed into the Claude tab (works with any tracker, including MCP), or a close command the user
declared, which ikeTerm runs only after a confirmation each time. The Quality tab shows failed jobs over closed jobs in
a 30-day window, by cause and by repo, against the 1% line, and says when there are too few closed jobs to prove it.
Four screens: the job trace, closing a ticket, the per-repo monitor and tool setup, the Quality tab. Sample data only.

Built as drafted, with two changes the user chose: the monitor setup screen became "use the Monitors and Integrations that exist" (no new command fields), and closing a ticket is chosen per repo (default: ask the Claude tab).

`2026-11-28-skill-from-work.html`: draft for item 4, turning finished work into a skill. One dialog serves three entry points (a quick action of an open Claude tab, a finished or closed job's trace, the Library's Skills list). It only types a prompt into the tab: Claude first proposes the skill (name, when to use it, steps, what is left out) and writes the file only after the user approves; no commit, no push, and ikeTerm writes nothing into a repo or `~/.claude`. Where the skill goes (ikeTerm's own library, or the global `~/.claude/skills`; never a repo, by the user's word on 2026-11-28) is chosen each time. A job remembers the skill by the user picking the real file in the Library, which then labels the skill with its source job. Four screens, sample data only.

`2026-11-28-skills-for-roles.html`: draft for item 4b, skills assigned to roles as Multica assigns skills to agents. Skills of ikeTerm and of the global `~/.claude/skills` are assigned to a role and apply in every repo; a repo's own skills are assigned only in that repo's role-to-agent table. When ikeTerm writes a stage's script it embeds each assigned skill's `SKILL.md` in the step's prompt (capped), so the agent has it without Claude Code loading anything and without writing into a repo or `~/.claude`. Repo and global skills are read where they are, not copied. Four screens: the role editor, the repo's table, the run dialog's list, a skill's "used by" in the Library. Sample data only.

`2026-11-28-attach-background.html`: draft for item 5, opening a Claude Code background session (`claude --bg`) as a tab. The button "Mở trong tab" sits on the background card (board and list), in the background-tasks panel and in Jump-to; it opens a shell tab and types `claude attach <id>`. Probed for real with one haiku `--bg` session (stopped and removed): attach draws the normal Claude Code UI in a 100x30 pty with alt-screen and mouse, and the attach process writes no file in `sessions/`, so the tab is tied to the background session's own id, pid and status instead. After the user leaves attach, the tab is a shell and the session keeps running; such a tab is never a target of monitors, queued prompts or automatic sends. Three screens, sample data only.

`2026-11-29-assign-issues.html`: draft for item 6, assigning issues to agents, with a Tasks pane as in Orca. A "Việc" pane lists tickets from Jira, GitHub and GitLab (the Integrations and Monitors that exist), each with "Giao cho agent…"; the same dialog opens from a Monitor event card and from the ticket field of the run dialog. It makes a worktree and a tab and either types the prompt (default), sends it, or leaves the tab empty; the workflow is asked each time and remembered per repo. Each Monitor has an off-by-default "auto assign" switch with a cap on jobs running at once. Issue text is written by other people, so the prompt is read before it is sent unless the user chose otherwise. Needs two rules of PLAN §11.5 opened. Four screens, sample data only.

## Source Control Panel Redesign (2026-11-27)

Research, spec and mockup for the Changes panel: branch/sync state, stash management, conflict resolution, history/blame, and improved file icons.

**Files:**
- `../source-control-spec.md`: Complete specification with current state inventory (what's implemented vs missing), four phased implementation plans (MVP Phase 1 to Phase 4), acceptance criteria, and design principles. Worktree integration is flagged as ikeTerm's critical differentiator; all other production source control tools lack this.
- `2026-11-27-source-control.html`: Side-by-side mockup before/after redesign. Left: current state with gaps highlighted (no sync state, no stash list, no history). Right: Phase 1 redesign showing branch + sync bar with ahead/behind counts, stash tab, conflict helpers, history tab skeleton. Per-item status and before/after notes. All features shown as static wireframes with the app's dark theme colors.

**Research basis:**
Analyzed VS Code Source Control, JetBrains commit/git tool windows, GitHub Desktop, Zed, Fork and Tower. Key findings:
1. **Consensus patterns:** Hierarchical tree for changes (not flat list), per-file AND per-hunk staging, inline commit box with amend/sign-off, history DAG graph with search, 3-way conflict resolver (Ours/Merged/Theirs), stash list with apply/pop/drop.
2. **ikeTerm's gap:** Worktree UI. No production tool handles multi-worktree workflows well. Opportunity: show worktree health in sidebar, branch ownership across worktrees, switching cost warnings.
3. **File icons:** Expand lucide-react (Option A) recommended over new dependency; add language-specific icons (TypeScript, Rust, Python, etc) with existing color palette.

**Phase 1 scope (MVP, 2–3 days):**
- Display ahead/behind counts in branch bar with sync state color
- Stash management: list with apply/pop/drop in a new Stash tab
- Conflict resolution: highlight conflicted files; merge can complete in UI
- File icons: expand lucide mapping

**Open questions for user decision:**
1. Conflict resolution: simple highlight-and-edit or full 3-way merge UI?
2. Stash location: new tab or expand Changes view?
3. History graph: ASCII or canvas (fancy)?
4. File icons: expand lucide or switch to vscode-icons?
5. Rebase priority: critical or future?
6. Remote branch management: when, if ever?

Status: `Specification` — ready for implementation. No code changes yet.

`2026-11-30-board-columns.html`: draft for item 7, columns of the Tasks board with a handler, as Multica's project workflows but kept ikeTerm's own. Each repo declares its columns (a four-column starter set); a column may carry a workflow of ikeTerm (dropping a card opens the Give-to-agent dialog on it), or an instruction (dropping types it into the card's tab, unsent), and may set a status on the tracker through a confirmation that names the exact action each time. A column can also act by itself when the tracker status changes (off by default, under the cap of jobs at once from item 6). Configuration lives in ikeTerm's data folder, never in the repo. Needs PLAN 11.5 widened from "close a ticket" to "set a status". Four screens, sample data only.

## Split tree panes (2026-11-27)

`2026-11-27-split-tree.html`: the pane grid as a split tree, as in Orca, in place of the fixed rows and columns. Each pane splits right or down on its own, each divider resizes only its branch (double-click shares it equally), a pane header dropped on another pane's side band goes beside it and on its middle swaps, and a closed pane's branch closes up. Status: `Selected` (2026-11-27). Decisions: the tree stays in a small window and nothing scrolls: a pane under 320×200 takes room from its siblings for as long as they have it, then all shrink alike, and the saved shares come back when the window grows (changed 2026-11-27 after use: the first build scrolled); the tree is saved with the session in place of the per-layout splits; ⌘D splits right, ⌘E splits down (⌘⇧D stays New pane), and a split takes the other side when two minimum panes do not fit; panes without a tree start as 2 side by side, 3 as Deck, more in near-square rows. Built in `src/lib/paneTree.ts`, `src/app/usePaneGrid.ts`, `src/components/PaneDividers.tsx`.

## Update card and Settings update row (2026-12-10)

`2026-12-10-update-card.html`: UPD-1 (IKE-296). The update offer leaves the top banner and becomes a card in the bottom-right corner with four states (a new version, downloading with percent and downloaded/total size, installing, error with retry), plus the Settings › About row with an Update button after "Kiểm tra cập nhật" that shows the same progress. "Để sau" hides the card until the next check (6 hours). Status: Draft, waiting for the PM's look.

## Push gate dialog (2026-12-10)

`2026-12-10-push-gate.html`: H2b T2 (IKE-273). The stage footer of a push gate (status plus the button "Xem và duyệt push") and the dialog: address, branch, base, head, commits, changed paths with the CI mark, editable title and body, and the states pending, CI, blocked (Kiểm tra lại), pushing, failed (Thử lại) and done (the link). Status: Draft; built in the app without waiting (owner rule).

`2026-12-10-read-fence.html`: H2c T2 (IKE-274). The Settings › Agent row "Thư mục run được đọc thêm": folder box, "Lưu thư mục", the built-in list (read only), the host's refusal, the ignored-entries note, the account-widens-fence warning, the no-fence text (sandbox off, Windows with "chưa kiểm"), and an older host (box disabled). Status: Draft; built in the app without waiting (owner rule).

## Việc board (2026-12-13)

`2026-12-13-viec-board.html`: V1-4 T-A (IKE-310). The Việc screen: board with the shared columns of Q7 b (Chưa giao, Đang làm, Chờ duyệt, Xong; Chờ xếp column on; Đã hủy filter), loose sessions first, cards with every mark (cần bạn reasons, blocked, cost "ước tính", Mở PR, actions menu), the detail dialog (Lượt giao with Bỏ nối, Lần chạy cost states, Plan, Gate, Quy trình, Pull request, Quyết định with the tamper-evident flag, collapsed Dòng thời gian, Xem thay đổi), create/edit form, block dialog, import from tickets, and the host-not-ready state. Status: Draft, waiting for the PM's look.

`2026-12-13-viec-give.html`: V1-5 F1 (IKE-311). The give dialog of a Việc (route A, one Lượt giao): key, title and repo, the fixed "Cách chạy" line, the folder choice (new worktree by default, the repo folder) with the post-create line, the level and limits (capped at open), the owner's own line, the whole text to be sent with its data frame, the unfenced warning; states: reading the Việc, host not ready, a refused link or start (the host's words, the worktree path left), a refused move after a give (the Lượt giao made, Giao off); and where "Giao…" sits: the card menu, the detail's button row, the detail's line for a closed Việc whose workflow run still runs. Status: Draft; the app was built straight from section 12 of `docs/v1-5-board-actions-spec.md` (the PM's rule: no layout wait).

## Automatic stop (2026-12-14)

`2026-12-14-automatic-stop.html`: V1-7 F1 (IKE-318). The kill switch at the Desktop: the stop button while the host runs (and disabled with the existing "not accepted" sentence), the banner while it is stopped (what is blocked, what still runs, the Việc runs that pause and continue after re-arm (the re-arm confirm names how many), since when and through which channel, the counts or "Đang dừng các lần chạy…", the re-arm button with its one confirm), several hosts in the runs view, the muted line "bị công tắc dừng" under a stopped run, the rule void for the fence and the residual-risk text (on a rule row and beside the unfenced option in Settings; not drawn while the host fences), and the read error and old-host states. Status: Draft; the app was built straight from section 12.12 of `docs/v1-7-kill-switch-spec.md` (the PM's rule: no layout wait).

`2026-12-14-column-rules.html`: V1-8 F1 (IKE-332). The per-repo columns of the Việc board: the board on repo A with renamed and reordered columns, on repo B with Xong hidden, and on "Mọi repo" (the sample set, the edit button disabled with its reason); the line "n Việc ở trạng thái không có cột" with its link to the list and the strip "Quy tắc của cột đã ẩn"; the column editor (name, shown flag, up and down, "Khôi phục bộ mẫu", the one confirm that names the rules a hidden column keeps, the error line); the offer to convert an old column set; and, for F2, the "Quy tắc của cột" box (waiting, void for the fence), the conversion dialog table, the card line "Quy tắc không chạy" and the loading, host-not-ready and error states. Status: Draft; the app was built straight from section 12.10 of `docs/v1-8-column-rules-spec.md` (the PM's rule: no layout wait).
`2026-12-19-terminal-images.html`: IKE-343 P0 (`docs/terminal-images-spec.md` 11.17, D8). Five states: (1) the pasted-picture strip over the top-right of a pane (thumbnails capped 20x6 cells, "Ẩn ảnh đã dán", overflow "+n" tile by half the pane width, evicted tile with `ImageOff` and its `aria-label`, keyboard path ⌘⇧O / Ctrl+Shift+O); (2) the large-view dialog (Chép ảnh, Lưu ảnh…, close, Left/Right, Esc, focus return, ok and error status lines); (3) the notice lines in terminal mocks (AC2b, AC22, AC35, replay line, evicted program picture, and the full-screen notice tiles with AC48); (4) the Settings row for `terminalImages` plus the shortcut row; (5) an inline program picture with the click cursor and the mouse-tracking-on case. Standalone, tokens copied from `src/index.css` and `src/lib/themes.ts`, no network. Status: Draft; the app is built from section 11 (the PM's rule: no layout wait).

## Agent definitions (2026-12-19)
`2026-12-19-agent-definitions.html`: V2-6 F2.0 (IKE-346, `docs/v2-agent-definitions-spec.md` 21 and 22). The definition of the Role open in the Roles editor, under the Role's button row. Fifteen states in tabs: reading, error (and the old host that shows nothing), `forbidden` with its pointer, Role not on the host (push, with its visible reason), Role with no record ("Tạo định nghĩa"), the form of a new definition (runtime filled in, first-save notice), a Sẵn sàng record (state, moves, summary "Agent được phép", form, collapsed "Chưa dùng"), a change of a limit (notice beside the field, a wrong number under its box), Tạm dừng on a Role that differs from the host's (Cho Sẵn sàng disabled with its reason as text), the definition changed elsewhere ("Dùng bản trên host" and "Giữ bản của tôi"), the host's refusal, the confirmation dialogs (Cho Sẵn sàng, Chấm dứt, push), an ended record, an unreadable record, and the rows of Roles no longer in the Desktop. Built from the app's tokens as a layout draft only; not keyboard or browser proof. Status: Draft; the screen is built in the app in the same step (no wait for layout approval, the design system is the gate).

## Teams, uses and typed assignee (2026-12-21)
`2026-12-21-teams-uses-assignee.html`: V2-7 F2.0 (IKE-347, `docs/v2-agent-definitions-spec.md` 23 and 24). Two new parts of Cài đặt › Framework ("Đội và phòng ban", "Cách dùng quy trình") and the picker in the Việc dialog. Thirteen states in tabs: the Đội and department lists (state of the lead and each member, the "chưa Sẵn sàng" line), the Đội form (available agents for new members, held members kept with their state, lead among the members), a record changed elsewhere, the host's refusal, the use list (labels built from the lists, a lost workflow kept), the ikeTerm use form (folders, the sentence that says a run from the use is refused outside them) and the repo label form (no folder control), "Việc đang giao" (not complete, "Đọc tiếp", no edit control), the delete confirmation, loading, error, forbidden and empty states, the four-kind picker with disabled agents and uses, the Người box with the same-name line and the old-host fallback, and how a typed assignee shows in the Việc detail. Built from the app's tokens as a layout draft only; not keyboard or browser proof. Status: Draft; the screens are built in the app in the same step (no wait for layout approval, the design system is the gate).
## Agent Board, give from the board, question on leaving Chờ xếp (2026-12-21)
`2026-12-21-agent-board.html`: V2-8 E0 (IKE-350, `docs/v2-agent-definitions-spec.md` 25 and 26). Six tabs: the board (layout "Bảng agent" next to "Board": department regions, one list per Đội, agent in two Đội shown in both, state in text, host figures, fixed activity line, held Việc, "Không rõ người nhận", unreadable rows, "Giao Việc…" off with the state word for an agent not available); the give dialog from the board (list read on a click, search, already-given mark, replace question, "Đã giao cho … Chưa chạy gì.", "Giao để chạy…" as a second click, Chờ xếp offers none); the question on leaving Chờ xếp (three buttons, "Hủy" first, rule lines, "Chuyển và giao…" off with its reason); the mark on a card; the give dialog's Role lines and the mandatory no-Role sentence; and the loading, not-ready, forbidden, error, no-figures, partial and empty states. Built from the app's tokens; layout draft only, not keyboard or browser proof. Status: Draft; screens built in the app in the same step (no wait for layout approval, the design system is the gate).

## Home (2026-12-23)

`2026-12-23-home.html`: V3-1 (IKE-372, `docs/v3-home-operations-spec.md` 4 and 4.5). The Trang chủ screen in eight states: with work, empty, reading, one host failing (and one partly read, one not connected), automatic starts stopped, an old host, long lists with their note, a narrow window. The spec holds the words and the criteria; the draft holds the look.

## Run queue (2026-12-23)

`2026-12-23-run-queue.html`: V3-5 D0 (IKE-381, `docs/v3-home-operations-spec.md` 4E and 4E.9). The waiting starts on the Desktop: the limit row in Settings (no limit, 3/4, a wrong number, an old host, a refused save), "Đang chạy" and "Vừa xong" of Trang chủ with waiting, dropped and "stopped together" rows, Home at 700 px, the question before "Hủy lệnh chờ", the "Task" list and detail of a waiting Task, and Giao (off alert, failed move, the message with each longer fence sentence). `#all` shows every state on one page. Built on the app's tokens; layout draft only, not keyboard proof. Status: Draft; no wait for layout approval, the design system is the gate.

## The record of a run (2026-12-24)

`2026-12-24-run-record.html`: V3-7 D0 (IKE-388, `docs/v3-home-operations-spec.md` 4G and 4G.9). The dialog "Bản ghi" with every kind of entry, folds, a sub-agent and each gap; a going record with "Có mục mới" of a run without a fence; no record with its reason; an incomplete one with a failed read; the button on the three screens; the row of the switch (on, off with "Xóa lại", no fence, an old host); the question before turning off; the one notice; a narrow frame.

## A folder git is not read in (2026-12-24)

`2026-12-24-git-refused.html`: F1 of IKE-399. The sidebar at 320 px (a worktree whose changes are not read, a repo with no automatic fetch, a repo whose worktrees are not listed), the Changes panel with the sentence in place of the list and the diff, and the Agents card waiting for review. Built on the app's tokens; layout draft only, not keyboard or browser proof. Status: Draft; no wait for layout approval, the design system is the gate.

## Checks the host runs (2026-12-25)

`2026-12-25-v4-quality-gates.html`: draft of V4 (IKE-408, `docs/v4-quality-gates-spec.md`). The check list of a repo in Settings and its approval, the "Kiểm tra" part on a Việc and a Task in every state, "Xong" while a required check has not passed, a workflow stage with checks, and the Home row; each frame wide and at 240 px.

`2026-12-26-checks-on-the-viec.html`: V4-3 (IKE-408, `docs/v4-quality-gates-spec.md`, section V4-3). The part "Kiểm tra" on the Việc page and the Task view, with every state a row can have (including "Cũ", "Không chạy", "Không rào", "Chưa chạy"), a result opened to its command and kept output as plain text, no check command, a removed folder, an old host, and keyboard use; one placement, A. Layout draft only. Status: Draft; no wait for layout approval, the design system is the gate.

## Closing over unmet checks, checks of a stage (2026-12-28)

`2026-12-28-v4-close-unmet.html`: V4 (`docs/v4-quality-gates-spec.md` 14.1-14.3 and AC43). The question of "Xong" while a required check has not passed (names and states, "Hủy" first and focused, asked again when the list changed, "Chạy kiểm tra", the states while it sends or cannot send), and the check rows of a stage in a run with every state, the opened command and output, and the note of a gate whose content the check fixer changed; the dialog and the first rows also at 240 px. Status: Draft, drawn after the build.

## Run canvas (2026-12-29)

`2026-12-29-run-canvas.html`: V5-5 (IKE-429, `docs/v5-run-canvas-spec.md`). "Sơ đồ" of a workflow run: a run going on (sequence, parallel, check, approval, fix loop in round 2), the panel of a node, a failed run, a run whose events are gone, about 60 nodes, 320 px, every state word, loading, empty, error and an old host; keyboard works in the draft. Status: Draft; no wait for layout approval, the design system is the gate.

## Comparing two runs (2026-12-30)

`2026-12-30-run-compare.html`: V5-8 (IKE-494, `docs/v5-run-canvas-spec.md`, section 15). One table of two runs of one workflow, a row per node, the numbers of each run and no text of an agent: differences, a changed workflow, a running run, unknown figures, the choice of the other run, more than 200 runs, nothing to compare with, loading, errors, old hosts, about 60 nodes and 320 px. A state is picked on the page or by `#state` / `#state:narrow`. Status: Draft.

## Stage condition (2026-12-30)

`2026-12-30-stage-condition.html`: V5-6 (IKE-504, `docs/v5-run-canvas-spec.md`, section 16). The stage editor's "Điều kiện chạy" with each fact, a stage that takes none, the first stage, a condition left over, a host without the cap, more than 200 nodes, the question at "Lưu lên host", the sentences of a Claude tab and of the hand-over; and the run's pages: the passed-over stage in the diagram and the list, the panel with what was read, the line at an approval; 320 px. A state is picked on the page or by `#state` / `#state:narrow`. Status: Draft; no wait for layout approval, the design system is the gate.

## Step retry (2026-12-30)

`2026-12-30-step-retry.html`: V5-7 (`docs/v5-run-canvas-spec.md`, section 17). The stage editor's "Khi bước hỏng" on each step, a value outside its bounds, a manual stage, a host that cannot retry, more than 200 nodes, the question at "Lưu lên host", the sentences elsewhere, "Chờ thử lại" on the diagram and in "Danh sách", the node's panel with its attempts, and the notes that say why there is no retry. A sentence with * is proposed by the draft: section 17 does not write it.
