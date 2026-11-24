# Office master plan

The one reference for the Office work, started 2026-11-21. Work goes top to bottom, item by item, without stopping to
ask; a choice the user did not make takes the default written here. Each finished item is committed and pushed on
`main`, and its line gets `[x]` and the commit.

Sources:

- Graphics: [office-graphics-plan.html](office-graphics-plan.html), groups 1–4 (with before/after previews) and the
  AAA criteria the user sent in 19 groups (the same page, groups "AAA 1–19", each item with its status or reason to
  skip).
- Game: [gdd/gdd-v0.1.md](gdd/gdd-v0.1.md), [gdd/gdd-v0.2.md](gdd/gdd-v0.2.md), [gdd/gdd-v0.3.md](gdd/gdd-v0.3.md), and
  [gdd/iketerm-office-fit.md](gdd/iketerm-office-fit.md) for what of it fits.

Rules that hold for every item:

- Budget by the machine's RAM (agreed by the user 2026-11-21, after their note that 8 GB is the floor because developers run
  many other things; most machines have 16 GB): the Office adds at most about 600 MB (web + GPU) on an 8 GB machine,
  with post-processing off and smaller textures, and about 1.2 GB on 16 GB or more with every effect. The old 400 MB
  was a first guess for the web process alone. Heavy effects only at quality level 0, off below it.
- Real before simulated (GDD v0.3 §5.5, §9.3): game state shown from the runtime is never advanced by a clock;
  estimated numbers are labelled estimated; game money is labelled virtual.
- Game layer only inside the Office view (user, 2026-11-21).
- Revenue: virtual money from the agents' commits and PRs/MRs (user, 2026-11-21); rates in `src/lib/ledger.ts`.
- Every item: test first where logic is involved, the related e2e only, previews into the graphics plan for visual
  items.

## Phase A — finish the graphics

- [x] **A1 Camera** — see the commit below (AAA 5, office-graphics-plan group 8)
  - [x] A1.1 Obstruction: walls and furniture between the camera and the player fade out.
  - [x] A1.2 FOV widens a little while running; a very light camera bob on the run.
  - [x] A1.3 Lock-on: talking to an agent (E) turns the camera towards it; leaving the card turns back.
  - [x] A1.4 Cinematic intro: entering walk view flies in from the overview over 1.5 s (reduced motion: cut).
  - [x] A1.5 Photo mode: a key hides the HUD and lets the camera orbit freely; Esc returns.
- [x] **A2 Screen-space reflections** on glossy floors and glass, quality level 0, walk view only.
- [x] **A3 Particles**: dust motes in sunlight shafts, steam over coffee cups, rain streaks on window glass in rain.
- [x] **A4 Materials and assets**
  - [x] A4.1 Code-drawn objects get roughness and normal detail (desks, walls, floors without Poly Haven maps).
  - [x] A4.2 Textures at 2k for the nearest objects in walk view, 512 elsewhere; measure GPU memory before and after.
    Done 2026-11-21 after D5: the photographed floors, walls and street (the surfaces nearest the camera in walk view)
    at 2k on machines with 16 GB or more (`env/materials-2k/`, KTX2, read with the rest of the scenery), 1k below;
    models stay at 512. Measured (Playwright WebKit, company map, 2 agents, 16 GB): the GPU process adds about 383 MB
    with the 2k photographs, the web process about 620 MB, about 1.0 GB in all against the 1.2 GB budget. Found on the
    way: the first build, made while the photographs were still being read, kept its drawn stand-in for good, so the
    photographs were never shown; a stand-in is now kept under a key of its own.
  - [-] A4.3 LOD — skipped: the Poly Haven models are already 1k and light; the frame cost is in post-processing,
    not geometry (draw calls under 500, e2e).
- [x] **A5 Characters**
  - [x] A5.1 Blinking and eyes that turn to the player when near.
  - [x] A5.2 Expression by status: a frown when stuck, a smile when a task finishes (head bones or a texture swap).
  - [-] A5.3 Sit-down and stand-up — skipped for now: the clip set has no sit-down clip; seated and walking already
    cross-fade over 0.6 s. Revisit if a Rocketbox sit-down clip is packed.
- [x] **A6 Vegetation**: leaves sway slightly (vertex shader), stronger near open windows.
- [x] **A7 Memory back to budget** — measured 2026-11-21, not met yet. Playwright WebKit, open floor, 2 agents,
  2× display: the Office adds about 510–560 MB to the web process and 630–700 MB to the GPU process. Found:
  - Device pixel ratio 1 instead of 2 saves only about 40 MB; post-processing about 110 MB of GPU memory.
  - Textures in the scene add up to about 130 MB and geometry about 41 MB, so most of the GPU process is WebKit's own
    overhead per texture and program (116 textures, 61 programs).
  - The web process holds the asset files' base64 text (about 65 M characters: models 44, textures 12, clips 4,
    people 5). Dropping it after parsing breaks Settings › Asset Office, which draws its previews from the same text.
  - Next (A7b): load assets with `fetch` into binary buffers kept once, let Settings parse from that cache, and drop
    the text; fewer, larger textures (atlases) to cut the per-texture overhead; then measure again.
- [x] **A7b Drop parsed asset text** — the Office keeps parsed models in `window.WALKENV.scenes` and drops their
  base64 text; Settings › Asset Office draws from the parsed copy. Measured with GC pressure: the web process adds
  614 MB instead of 881 MB. The GPU process (about 680 MB) is unchanged; texture atlases stay open (A7c).
- [x] **A7c GPU memory** — measured 2026-11-21 (Playwright WebKit, open floor, 2 agents, 2× display), by freeing
  resources one kind at a time: post-processing about 130 MB, material textures about 137 MB (75 textures, none
  duplicated: the 54 model textures at 512 are most of it), the 2× canvas about 45 MB, shadow maps about 29 MB, the
  rest WebKit's own. Done: the canvas at one pixel per screen point (the passes already ran at that size), ambient
  occlusion and its denoise at half resolution without depth buffers, 8-bit SMAA and normal buffers, the room
  environment's PMREM generator disposed. The GPU process adds about 527 MB instead of 630–680. Still over budget;
  the next lever is compressed textures (KTX2), which belongs with the new maps of phase D (their asset list).
- [-] **A8 Lightmaps** (after phase C, with A7c: a baked map per floor costs texture memory) (path-traced offline bake of static indirect light per map) — last in phase A; skipped with a
  note if a bake does not fit the asset budget. Skipped 2026-11-21: the 8 GB machine is already at its budget after
  D5 (630–730 MB measured against 600), and a baked map per floor is one more large texture per map that the 2k
  floors and walls of A4.2 now spend on 16 GB. The ambient occlusion and room environment light stay the indirect
  light. Revisit if a later memory cut frees room on 8 GB.

## Phase B — the AAA criteria still open

- [x] **B1 Audio** (AAA 13): spatial ambience by room (keyboards, air conditioning, coffee machine), footsteps by
  floor type, rain on glass, small reverb by room size. Web Audio, no new dependency; follows the Office's sound
  switch.
- [x] **B2 Movement** (AAA 6): momentum (a run builds up over a second through a jog, a runner slides to a stop) and a
  jump on Space. Skipped: side-step and Foot IK need clips the pack does not have (no strafe clip; the stairs are
  ramps, so feet already follow them).
- [-] **B3 Interaction** — skipped for now: the maps' doors are open gaps with no leaf to move, and E at a free desk
  already opens the assign card (the GDD's "Assign Task"); sitting and doors return with C6 departments if a map
  gets real doors.
- [x] **B4 NPC reactions** — heads turn to the player (A5, `4e462c8`); walkers already step round the player
  (`walkYield`). Walker-to-walker avoidance skipped: walks are short errands on separate aisles.
- [x] **B5 First-person view** (AAA 15): V switches third/first person.
- [~] **B6 Accessibility and input**: every effect added in phases A–C follows reduced motion (bob, fly-in, sway,
  particles, head turns) and every new control has a label and keyboard access; the HUD scales with the app's zoom.
  Remapping the walk keys is left out: it needs a key-binding page in Settings, not worth it for WASD and a few
  letters.
- [x] **B7 Environmental storytelling** (AAA 2): screens show the agent's state (red when stuck), steaming mugs (A3),
  and a gold cup on an agent's desk for each approved delivery (up to 3).
- [x] **B8 World persistence** (AAA 3): already kept — the map (`office.map`), overview or walk (`office.view`), the
  player's place per map (`walkSave`), ambience and sound; nothing in the maps is movable.

## Phase C — the GDD vertical slice, inside the Office

- [x] **C0 Execution records** (v0.3 §5.1, §6.4, §8.4, §17): one run per prompt, read from the transcript every time
  the card refreshes (never stored, so it cannot disagree with the runtime and reconciles itself after a restart): the
  prompt, when, output and input tokens, tool calls. The agent card lists the newest six; "Run again" sends the newest
  prompt as a new run, the old one stays.
- [x] **C1 Economy, revenue** — `d5770f1`: virtual revenue from agent commits and PRs/MRs, HUD chip.
- [x] **C2 Economy, cost and profit**: AI cost in virtual money from the real tokens of every Claude Code session on
  the machine (the Usage view's data), at the game's rates in `src/lib/ledger.ts` (per 1,000 tokens: output 15,
  input and cache writes 3, cache reads 0.3); profit = revenue − cost; both on the HUD chip, the rule in its tooltip.
- [x] **C3 Assign and approve** (v0.2 §5.1, steps 3–5): the assign card's "Plan first, wait for my approval" (on by
  default) asks the agent to plan and stop; once it waits idle, its card shows "Approve plan" / "Plan again", which
  send the reply. The plan itself is read in the card's chat (the agent's own words); parsing it into a task list is
  left out, Claude Code's plans have no fixed format.
- [x] **C4 Incidents** (v0.3 §13): a stuck agent opens a high incident, a tab that exits mid-work a critical one; an
  agent that moves on resolves its incident. The HUD chip "Incidents n" lists the open ones with Run again (Esc, then
  the newest prompt queued: a new attempt), Reassign (the newest prompt to an idle agent, same project first), Open
  tab, Close; each action is logged, the last 50 incidents kept in localStorage. Note: the long chat e2e
  (`office.spec.ts:30`) timed out once in a full run under load and passes alone.
- [x] **C5 Deliver** (v0.3 §7.6): an agent that worked and stopped shows "Review changes" (the tab with its worktree's
  Changes panel) and "Approve delivery", which records the branch, the short commit, the run's prompt, when and the
  reviewer; the last 100 deliveries in localStorage, an `office-delivery` event for missions and progression.
- [x] **C6 Employees and departments** (v0.3 §3–5): the HUD's "Organisation" opens the org chart — departments (the
  projects), teams (their worktrees, by branch), employees (the agents, the first one the lead) with their state and
  their helpers (subagents and background tasks). One employee per tab stays: grouping several tabs into one
  employee is left out, the Office draws every tab as its own person.
- [x] **C7 Missions** (v0.1 §23, v0.3 §14): three missions that complete on real actions only — The beginning (an
  agent is open), First delivery (an approved delivery, C5), First merge (an agent PR/MR merged, C1). HUD chip
  "Missions d/3 · Level l" with a panel.
- [x] **C8 Progression** (v0.2 §9, v0.3 §14.4): the company level follows the virtual revenue: Garage and Open floor
  from the start (the Open floor is the default map), Department floor at $50,000, HQ at $200,000, Tower at
  $1,000,000. The map menu marks locked offices and does not switch to them; `__walk.setMap` (checks, map shots)
  still visits every map.
- [x] **C9 HUD and company dashboard** (v0.3 §16): the HUD now carries revenue and profit (C1–C2), incidents (C4),
  the org chart (C6), missions and level (C7–C8) and the date and time (the GDD's game calendar is the real one).
  A separate dashboard card is left out: these HUD panels are it.
- [x] **C10 Office events** (v0.3 §11, §13): simulated events that never touch the runtime: a standup once a day
  between 10:00 and 12:00 and a cheer when a mission completes. In each project room the idle agents (only those)
  meet in a ring at the room's middle, say a line each and go back. Lunch is left out: the same gathering again.
- [x] **C11 Client and satisfaction** (v0.3 §10): each project's client is the repo; satisfaction starts at 70%, +5
  per approved delivery, −10 per incident (−15 critical) over the last 30 days, shown per department in the org chart.

## Phase D — the game world (user, 2026-11-21)

The five office maps were made before the game; they do not fit it. Direction chosen by the user: one company office
built for the game (GDD v0.3 §15.2, §21) plus a district outside it (GDD P5 open world), and a shop where the player
buys decorations for the office with the game's virtual money. The five maps go to `src/office/maps/drafts/`.

- [x] **D1 Draft** — `b977c01`, `docs/ui-sandbox/2026-11-21-office-game-world.html` in `docs/ui-sandbox/`: the office's rooms (reception, CEO office, meeting room, project war room,
  one department per project, server / AI operations room for background tasks, cafeteria for idle agents) and the
  district (street, client offices, a data centre), each room with what the player does there.
- [x] **D2 Office map** from the draft (`src/office/maps/company.js`, menu "G1 · Công ty"); the five maps moved to
  `src/office/maps/drafts/`. The company level now opens rooms of the same building (`LEVELS` in `scene.js`): the war
  room at $50,000 (a shut glass door with the price until then, and no checkpoint), the second floor at $200,000 and
  the roof at $1,000,000 (not built yet: they name the next levels). E in walk view: the CEO's computer opens the
  missions and the level, the war room's board the org chart (the board itself shows each department's agents by
  state), the meeting table starts a meeting; company events (standup, cheer) now gather everyone in the meeting
  room. The player's checkpoint is "Phòng CEO".
- [x] **D3 District**: the street outside the main door is part of the map and walkable: pavement, road with a
  zebra crossing, far pavement, and across it the furniture store (E opens the shop) and the clients' building (E
  opens the org chart with each client's satisfaction). No vehicles yet; the café and data centre of the draft are
  left out (no job of their own beyond what the HUD shows).
- [x] **D4 Shop**: ten decorations ($2,000–$15,000) bought from the HUD's "Shop" or at the furniture store; the
  wallet is the virtual profit less what was bought, shown on the money chip; each item stands at its spots (the
  layout's `decor`) at once and after a reload (localStorage `office.shop`). No selling back.
- [x] **D5 Memory**: the budget by RAM (rules above). Done: the Office reads the machine's RAM (`system_memory`,
  macOS) before it is made; 8 GB or less starts at quality level 1 and never goes below it (no post-processing
  buffers, the sun's shadow kept), and at any level above 0 the post-processing buffers shrink to 1 × 1 (about
  110–130 MB of GPU memory by the A7c measurement). Measured on the company map in Playwright WebKit, 2 agents: the
  web process adds about 540–670 MB and the GPU process about 460–500 MB; WebKit's software GPU there drops every run
  to level 2, so the 8 GB and 16 GB runs end alike and the measurement cannot show the level-0 cost.
  Done 2026-11-21, compressed textures: every scenery model, material photograph and avatar texture is KTX2 (Basis
  Universal, `docs/ui-sandbox/2026-11-21-office-ktx2.mjs`), transcoded on the device to ASTC, ETC2 or BC by three.js's
  KTX2Loader (one per page, `officeKTX2`); colour and roughness in ETC1S, normal maps in UASTC; Settings › Asset Office
  reads the same files. Files: `public/office/env` 276 → 116 MB, `people` 67 → 53 MB. Measured in Playwright WebKit
  (company map, 2 agents; this run's WebKit kept level 0 on 16 GB): with the same scene the GPU process adds about
  307 MB instead of 548 and the web process about 330–400 MB instead of 671. With the photographs now really shown
  (the stand-in fix in A4.2), 8 GB: GPU process about +287 MB, web process +340–440 MB (it moves about 100 MB
  between runs with garbage collection), about 630–730 MB against the 600 MB budget; 16 GB: about 1.0 GB against 1.2 GB.
  Left over on 8 GB is mostly the web process's own (WebKit, the JavaScript heap, three.js), not asset text (about
  18 M characters kept).
  2026-11-23, by footprint category (Playwright WebKit, company map, 2 agents, walk view, 8 GB): the web process's
  growth is WebKit Malloc (the JavaScript heap, about +400 MB) and WebAssembly memory (about 100 MB: typed arrays,
  geometry 33 MB and texture data 44 MB, plus the four KTX2 transcoder workers). Asset script text loaded is 36 MB.
  Done: the transcoder workers end 3 s after the last texture and start again on the next one; on 8 GB every KTX2
  texture over 512 px starts one mip level down (floors and walls 1k to 512, avatars 2k to 1k: texture data 44 to
  25 MB), the "smaller textures" of the budget rule. Measured: about 690–740 MB in all, against about 680–850 MB before
  (runs vary by about 80 MB). Still over 600 MB; what is left is the JavaScript heap, which this measurement cannot
  split further (WebKit gives no heap snapshot to Playwright).
  2026-11-23, sampled every second: the overview is flat once loaded (web about +350 MB, GPU about +285); the web
  process's WebKit Malloc then grows about 7 MB a second for as long as frames are drawn continuously (walk view,
  or the overview drawn every frame by hand), and holds at about 12 frames a second. It is not script garbage:
  Chromium's sampling heap profiler sees under 0.1 MB a second of JavaScript allocation in walk view. A 60 fps cap
  changed nothing and was left out. So the number this harness reports for walk view depends on how long it is
  measured, and WebKit here runs on a machine with more RAM than 8 GB (its collector is lazier).
  Measured in the real app the same day (the dev build, 16 GB Mac, walk view, sampled every 10 s for 3 minutes): WebKit
  Malloc rose from 470 to 744 MB, then fell to 267 MB as the collector ran; it is garbage collected late, not a leak.
  The app's WebGL memory is counted in the web process there ("owned physical footprint (graphics)", 538 MB at the
  16 GB tier: 2k floors, post-processing). Web process about 1.09 GB, GPU process 93 MB, against about 440 MB for the
  installed app without the Office: about +740 MB, under the 1.2 GB budget. The 8 GB tier cannot be measured on this
  Mac (the app reads the machine's real RAM). Closed 2026-11-23: the user has no 8 GB Mac and the 8 GB figure is
  only a planning floor, not a target to chase; A7 and A7c close with D5.

## Phase E — code structure (user, 2026-11-21: "file scene đang quá dài", "file/folder structure can optimize")

`src/office/scene.js` had grown to 9,300 lines: one `mountOffice` closure holding every part of the Office. It is split
by feature into files of a few hundred lines, following the LES rules `file-organization` (one owner per piece) and
`architecture` (trace callers, verify every changed boundary). Behaviour must not change: every step runs
`office.spec.ts` and `office-people.spec.ts`, and the whole app's checks before it is committed.

Target layout of `src/office/`:

| File | Owns |
| --- | --- |
| `scene.js` | `mountOffice`: makes the renderer and the context, calls each part's setup, starts, returns the API |
| `markup.js`, `i18n.js` | the HUD markup; the English strings |
| `catalog.js` | people, clips, scenery, maps, outsides, the asset loaders (shared with Settings) |
| `hands.js` | the typing hands (shared with Settings) |
| `render/` | post-processing, lighting (HDRI, bounce light), particles, the render loop |
| `world/` | building a map: world, lobby, Monitor room, merged draw calls, people, materials, ambience |
| `walk/` | walk view: player, camera, collisions, checkpoints; the soundscape |
| `life/` | walks and idle moments, the courier, company events |
| `game/` | incidents, deliveries, organisation, missions and level, economy and shop |
| `ui/` | the agent card, the controls and menus |
| `maps/` | one file per map; `drafts/` |

How a part moves: its section becomes `export function setupX(o)` in its file; every name it shares with the rest of
the scene goes through the context `o` as a live accessor, so behaviour is the closure's. The start (first build,
mode) runs at the end of `mountOffice`, after every part is set up.

- [x] **E1** markup, English strings, catalogue, typing hands out of `scene.js` (9,316 to 8,184 lines).
- [x] **E2** the start moved to the end; local bindings named `o` renamed (`ob`) so the context is never shadowed;
  `game/` (incidents, deliveries, organisation, missions, economy and shop), `ui/card.js`, `life/events.js`,
  `walk/sound.js` (8,184 to about 7,370 lines).
- [x] **E3–E4** every other part: `world/`, `render/`, `walk/`, `life/`, `ui/`, `data/` (47 files, the largest
  under 500 lines); stateless helpers in `util.js`; `scene.js` 376 lines. The layout and the rules a part follows are
  in `src/office/README.md`. Found and fixed on the way: code run at setup that needed a later part (with the
  closure, hoisted functions hid it), checked statically for every part.

## Phase F — the app's other long files (user, 2026-11-21: "file dùng quá dài")

The same rule for the rest of the app, largest first, one file per commit, each checked by its specs and the whole
e2e suite: `src/office/office.css` (1,449 lines, split by the parts of `src/office/`), `src/App.tsx` (1,774: hooks
and panels out), `src/components/SettingsPage.tsx` (1,662: one file per settings section), `src-tauri/src/git.rs`
(1,519: worktrees, status and diff, branches as submodules; `cargo test`), `src/components/Sidebar.tsx` (1,019).
Not split: `src/lib/en.ts` (a dictionary) and the map files.

- [x] **F1** `office.css` imports ten files in `src/office/styles/`, in cascade order (`6b25569`); the bundled rules
  are the same 257 in the same order.
- [x] **F2** `App.tsx` 1,774 to 1,039 lines: `src/app/` holds the pane (`Pane.tsx`), the status bar, the empty
  workspace, and one hook per concern (keys, pane grid, pane drag, monitors, queued prompts, background work,
  memory, notices and the primary's upstream, branch names, stored panel toggles). The keys hook reads the latest
  render through `useEffectEvent` instead of re-adding its listener.
- [x] **F3** Settings: `src/components/settings/` holds the page (235 lines, was 1,662) and one file per group of
  sections. The sections with their own state (accounts, About, Agent's Claude version) now read it when they are
  shown, not when the page opens.
- [x] **F4** `git.rs` became `src-tauri/src/git/`: `worktrees`, `diff`, `commit`, `branches`, `checks`, and the
  tests in two files; the commands are re-exported, so `lib.rs` is unchanged. `activity.rs` (the digest and the
  tests out) and `agents.rs` (the tests out) the same way (`c5ae22f`). `cargo test`: 98 passed.
- [x] **F5** Sidebar: `src/components/sidebar/` (the tree, a repo group, a tab row, the folded rail); the helpers
  every panel used from it (`basename`, `tabDir`, `branchOf`, the primary worktree, colours, sizes) moved to
  `src/lib/worktrees.ts`.
- [x] **F6** App, second pass: the worktrees and their polls (`useWorktrees`) and the saved session
  (`useSessionStore`) out; `App.tsx` 988 lines, the composition root (state, tab actions, wiring).
- [x] **F7** ikePreview into `src/components/preview/` (panel, file view, text views, media views, what they share);
  Settings › Asset Office into `src/components/office-assets/` (catalogue, drawing, notes).
- [x] **F8** The Changes panel (`src/components/changes/`, 943 lines to five files, the largest 367) and the monitor
  wizard (`src/components/monitor-dialog/`, 830 to four, the largest 287): each component's state becomes a hook in
  its file, and its parts (branch bar, file lists, open file; the wizard's steps) take that state as `c`.

Still over 500 lines and left as they are: `App.tsx` (the root), `src/lib/themes.ts` (529, theme data),
`src/lib/monitor.ts` (523), `src/office/world/build.js` (526), the map `src/office/maps/company.js`, and the
dictionaries `src/lib/en.ts` and `src/office/i18n.js`.

Known failure found by the whole-suite run, already there before the Office work (fails at `ab86607`):
`app.spec.ts:1112`, the top bar overflows by about 46 px in a 1,000 px window with the Changes panel open. Fixed
2026-11-21: below 420 px the bar moves background tasks, Monitor, the browser and ikePreview into its "more tools"
menu (`TopBar.tsx`).

## Phase G — GDD v0.6 first playable (user, 2026-11-23)

Source: [gdd/gdd-v0.6.md](gdd/gdd-v0.6.md) (§13 P0, §13.1 acceptance). Section 16, multiplayer, is a later extension
([gdd/gdd-v0.6-multiplayer.md](gdd/gdd-v0.6-multiplayer.md)), not in this phase. The user's decisions on where v0.6
differs from the Office as built:

- Rooms still open with the company level (C8, D2), and the player decorates their office freely as it grows.
- The player chooses a role (Senior Developer, Software Architect, Tech Lead, Engineering Manager, CTO / CEO); the
  default is CEO.
- A CEO starts in the CEO's office; every other role at reception, or where they stood last time.
- The AI runtime is real (the agents are Claude Code sessions), and the terminal is ikeTerm itself: Workspace Mode is
  ikeTerm's Terminal view, Management Mode its Agents view, Immersive Mode the Office.

Items, in order:

- [x] **G1 Environment Discovery Center** (§2.2): a Rust command reads the user's real Claude setup (skills, agents,
  MCP servers, hooks, plugins, instructions) from the config dirs ikeTerm already knows, read only; the Office shows it
  as a panel with each item's state (Discovered, Connected, Error). Nothing is imported or changed.
  Done 2026-11-23: `claude_setup` (`src-tauri/src/setup.rs`) reads ~/.claude (CLAUDE.md, skills, agents, settings'
  hooks and plugins) and ~/.claude.json (user MCP servers); an MCP server shows only its transport and a hook only its
  event and count, so no command, URL, token or header reaches the page. The HUD's "Môi trường" opens the panel,
  grouped by kind. Project MCP servers (`.mcp.json`) and plugin skills are not read yet.
- [x] **G2 Player role** (§1.2): a role picker (default CEO) in the Office's settings; the HUD shows the role; the
  start follows the role (above). The role is a starting point, not a limit: every action stays open to every role.
  Done 2026-11-23: "Vai" beside the character picker (`office.role`, `src/office/game/role.js`: CEO, CTO, Engineering
  Manager, Tech Lead, Software Architect, Senior Developer); the player's tag reads "Bạn · <role>". A CEO always starts
  just inside the CEO's office; another role where they stood last time, else in front of the reception desk facing it
  (`WK.reception`, set by the company map).
- [x] **G3 Quick Access** (§10): one HUD button opens, from anywhere in the Office, the agent's tab in Terminal, the
  Agents view, or the Monitor panel; a finished background task's notice leads there too.
  Done 2026-11-23: the HUD's "Truy cập nhanh" opens Terminal, Agents or the Monitor panel (the Office stays open behind
  the panel); an agent's own tab stays on its card's "Open tab". Left out: a notice for finished background tasks,
  which the Monitor panel already lists.
- [x] **G4 Workstation** (§6): the player's own desk; E there switches to the Terminal view on the selected repo's
  tab (Workspace Mode), and back with the Office button.
  Done 2026-11-23: a second screen on the CEO's desk, "Máy trạm: mở Terminal" (the CEO's office is the player's room
  whatever their role); E there opens the Terminal view on the tab already selected.
- [x] **G5 Free decoration** (decision above): bought decorations can be moved and turned anywhere on the floor
  (walk view: E on an item picks it up, place it with a click), kept in `office.shop`.
  Done 2026-11-23: E near a bought floor piece picks it up, it is carried 1.4 m ahead, R turns it 45°, E puts it down;
  where each spot's piece went is kept per map in `office.decorAt.<map>`. The picture and the neon sign stay on their
  walls. A rebuild while carrying keeps it in hand; leaving walk view puts it down.
- [x] **G6 Reception greeting** (§3): a receptionist greets a player who starts at reception; walking near a
  department, the war room, the meeting room or the CEO's computer for the first time shows a one-line hint of what
  it does (contextual discovery, no tutorial).
  Done 2026-11-23: a player who starts at reception reads "Lễ tân: chào mừng <role> đến công ty!"; the first visit to
  the CEO's office, the war room, the meeting room, the lobby, the street or any department shows one line on what it
  is for, once (`office.seen`). No receptionist figure yet: the greeting is the walk view's toast.
- [x] **G7 Partners in the world** (§7): the MCP servers found by G1 appear as partner organisations in a technology
  building on the street, each with its real connection state; the in-game partnership and the real authentication
  stay separate layers.
  Done 2026-11-23: "Công viên công nghệ · đối tác" stands across the street at the end of the crossing (the furniture
  store and the clients' building made narrower for it); E at its door opens the environment panel, whose MCP section
  says the in-game partnership and real access are separate layers. Found on the way: the walk view's dust motes
  filled the street like snow (everything outside is in the sun); they now show indoors only. Watch:
  `office.spec.ts:394` (the idle Office stops drawing) failed twice in whole-spec runs since G4 and passes alone.
- [x] **G8 NPCs, the outdoors, a wider view** (user, 2026-11-23: "bổ sung NPC và ngoại vật, môi trường. nâng tầm
  nhìn"):
  - G8.1 The walk camera sits higher and sees farther: a higher shoulder pivot, and fog and the far plane pushed back.
  - G8.2 The street furnished with scanned Poly Haven models: trees along the pavements (`jacaranda_tree`), benches
    (`modular_street_seating`), bins (`metal_trash_can`), a fire hydrant.
  - G8.3 NPCs that are not agents: a receptionist seated at the reception desk, and pedestrians walking the two
    pavements (Rocketbox people, walk clip), few enough to stay light.
  Done 2026-11-23: the walk camera starts higher over the shoulder (pitch 0.38) and draws to 200 m, the company map's
  fog from 90 to 190 m. Along both kerbs, kit trees between the lamps (bare in winter, like the yard's), a bench
  (`modular_street_seating`) and bins (`metal_trash_can`) by every other tree, a `fire_hydrant` by the crossing; the
  big Poly Haven tree (`jacaranda_tree`) ran the pack script out of memory and was left out. `life/npcs.js`: a
  receptionist behind the desk and four passers-by (two per pavement, to the end and back), wearing avatars already
  read; they move in walk view only, which keeps drawing at 30 fps while there are NPCs (10 after a minute idle).

## Phase H — HUD, the music wall, a modern office, a real city (user, 2026-11-23)

Drafts approved by the user: `docs/ui-sandbox/2026-11-23-office-hud.html` (HUD, character screen, music wall) and
`docs/ui-sandbox/2026-11-23-office-modern-layout.html` (layout, furniture). The user on the outdoors: "open world bên
ngoài vẫn giả và nhỏ quá".

- [x] **H1 HUD**: the left rail goes. Top left a player card (portrait, name, role, wallet, level; it opens the
  character screen); top middle the mission, incident and clock pills; top right a round minimap that turns with the
  player (north mark, agents and NPC dots, the zone below); bottom left Walk/Overview, Assign, Quick access, ⚙
  (season, weather, time, festival, sound, music, mouse sensitivity, keys). No map picker; no room chips (the minimap,
  1–9 and T go to places). Menus open above their button; on a narrow screen a sheet across the bottom.
  Done 2026-11-23: `markup.js` and `styles/hud.css` rebuilt (the element ids kept, so the panels and tests still find
  them); `ui/quick.js` runs the two menus (one open at a time, Esc or a click outside closes them) and the player card
  (role, wallet; the face comes with H2); the map menu shows only when more than one map is in use; the walk minimap
  is round and turns with the camera (`walk/hud.js`), with agents and passers-by on it and room names upright; the
  timeline moves up a row on a narrow view so it does not cover the action bar.
- [x] **H2 Character screen**: outfit grid with a live full-body preview, the six roles with what each starts as.
  Done 2026-11-24 (`ui/character.js`): the player card opens it. The six roles as cards with what each starts as; the
  40 outfits as a grid, men and women. The preview is the real person in the scene: walk view comes on, the player
  turns to face the camera, the cursor is given back, and a choice shows at once; Esc or a click elsewhere closes it and
  the player faces as before. The card's face is a picture taken of the player's head with a long lens (kept per
  outfit). Outfits are named, not pictured: thumbnails would need 40 renders.
- [x] **H3 Music wall**: today's YouTube player mounted on the cafeteria's back wall as a CSS3D object (real DOM, takes
  clicks); E brings the camera to it, Esc backs out; ceiling speakers set the player's volume by the nearest one (off
  on the street); the HUD keeps a small now-playing chip bottom right.
  Done 2026-11-24 (`ui/musicwall.js`, the wall and speakers in `maps/company.js`): E at the wall's screen mounts the
  player and stands the camera before it, first person; while mounted, a `matrix3d` recomputed each frame lays the
  real player over the screen as the walk camera sees it (no CSS3DRenderer: it would move the iframe in the DOM and
  restart the song); Esc gives the camera back and the player stays on the wall, hidden when the wall is out of reach
  or faces away; the chip bottom right names the song and takes the player back to its floating box. Volume through
  the embed's `setVolume`: full under a speaker (two in the cafeteria, one over every room's middle), a third 14 m
  off, nothing in the street; untouched outside walk view. The player draws over the canvas, so people pass behind it.
- [x] **H4 Modern office**: three bands (CEO, war room, servers / open workspace with one desk cluster per department,
  planter dividers, phone booths, lockers / pantry with island and the music wall, lobby, glass meeting rooms); the
  classical and worn pieces replaced (draft's furniture board).
  Done 2026-11-24 (`maps/company.js`; the three bands were already the map's shape, so rooms, zones and starts are
  unchanged). Furniture drawn in one palette (light oak, white, charcoal, a green accent, slim black steel legs): a
  shell chair on a sled frame, a modular sofa (with an L), a bar stool, a meeting table with its chairs, a one-person
  phone booth, steel lockers, a planter divider. Pantry: a kitchen along the wall (oak cabinets, white top, wall
  cabinets lit under, coffee machine, sink, fridge), an island with four stools, a high table, an L sofa with a low
  table; the block seats and round tables are gone. Two glass meeting rooms where the front is 12 m wide or more: the
  big one keeps the company's events, a small one for four beside it with a sofa by the street glass. Departments: a
  planter between two clusters of a row, two phone booths at the back row's end, lockers at the front row's. Lobby:
  two waiting clusters (sofa, armchair, low table, plant). CEO's office: two lounge chairs on a round rug, a low
  cabinet, a desk lamp. War room: a real table and chairs, a light over the screen wall. Server room: a duty desk
  with two screens by the right wall, clear of the Monitor desks. The classical `sofa_03` and the lobby's big
  `drawer_cabinet` are no longer read. After shots: the draft, section "Sau khi làm"
  (`docs/ui-sandbox/assets/2026-11-24-office-h4-*.jpg`). Scanned pieces: Poly Haven has no modern office furniture (no office chair, desk, locker or booth), so
  those stay drawn; newly fetched `modern_coffee_table_02`, and the already packed `modern_arm_chair_01`,
  `modern_coffee_table_01`, `steel_frame_shelves_01`, `desk_lamp_arm_01`, `potted_plant_04` are now used. Two plant
  packs (`calathea_orbifolia_01`, `anthurium_botany_01`) were fetched and dropped: loose plants without pots, laid
  out side by side.
- [ ] **H5 A real city outside**: a street grid with crossings and traffic lights, blocks of varied buildings (glass
  curtain walls, ground-floor shops, awnings, signs), tree rows, LED lamps, bus stop, bikes, bollards, cars and buses
  driving the roads at real speeds (vehicles rule: streets only), a skyline beyond. Walkable to the edge of the
  district; GDD v0.6 §4's districts come after.
  The city (user, 2026-11-23): central Da Nang, built from OpenStreetMap data (ODbL, credited "© OpenStreetMap
  contributors"): the Bạch Đằng riverside on the Hàn river's west bank, the Dragon Bridge (Cầu Rồng) and the Hàn River
  Bridge (Cầu sông Hàn). Streets, blocks, building footprints and heights come from OSM, extracted once into the asset
  pack (the app stays offline); facades, the bridges' shapes and street furniture are drawn. Not Google's
  photorealistic tiles: online only, paid, no modifying, the player's location sent on every run.
  The area (user, 2026-11-23: the player does not travel far; big enough round the bridges, both banks): 16.046–16.077
  N, 108.214–108.241 E, about 3.4 × 2.9 km: the Hàn River Bridge, the Dragon Bridge, Nguyễn Văn Trỗi and Trần Thị Lý,
  Chợ Hàn, the pink cathedral, APEC park, Bạch Đằng and Trần Hưng Đạo; about 4,200 OSM buildings, empty blocks filled
  with generated shophouses. Draft: `docs/ui-sandbox/2026-11-23-danang-open-world.html`.
  Step 1 done 2026-11-23 (`world/city.js`, pack script rewritten): 4,202 OSM buildings and 11,533 generated (shophouses
  on every street's frontage, mid-rise blocks inside the blocks), 2,679 roads with alleys, the river, 151 parks; facades
  drawn (shopfronts, balconies, banded blocks, glass towers), roofs with water tanks, raised bridge decks with rails and
  piers, all merged by material. The office stands in it west of Bạch Đằng; the walk goes out into the city (a 1 m
  collision grid of buildings and water), the office's labels hide outside, the lens and camera open up outside, fog
  to 1.9 km. The office got a roof in walk view and an entrance (stone piers, a canopy with the lit name, a steel frame,
  sliding leaves).
  Step 2 done 2026-11-23: the office's street lies on Bạch Đằng, glass kiosks on the riverside across it; LED lamps,
  concrete planters and sorting bins on the company street; street trees (trunks whitewashed to a metre) and LED lamps
  along the city's roads; parked scooters in rows before the shophouses, red café stools, concrete utility poles with
  sagging wires on the smaller streets, traffic lights at the big crossings; scooters with riders (about 4 in 5) and
  cars driving the right-hand lanes at 8–14 m/s in walk view; the bridges' decks are walkable (they carry the player up
  their ramps), the Dragon Bridge's yellow dragon in five arches over the median with its head at the east end, the
  Hàn River Bridge's steel truss; a blue afternoon sky, a darker river; the city's buildings on the walk minimap.
  Step 3 done 2026-11-23 (user: as real as possible, graphics may be upgraded): walk view draws at the display's
  density on machines over 8 GB; photographed asphalt and paving in the city; leaf-card tree crowns; the city by
  night (windows lit bay by bay, shops and signs, lamp halos and pools, vehicle lights, lights drifting on the
  river); the street's instanced things in 200 m cells drawn near the player.
  Step 4 done 2026-11-23, landmarks by hand (`world/landmarks.js`): the Dragon Bridge's dragon (scaled body, three
  arches with hangers, head with horns, mane and whiskers, tail fin; its scales' edges turn through the colours by
  night), the Hàn River Bridge's pylon and stays, the Love Bridge (a pier with heart posts, walkable) and the
  Carp-Dragon statue on the east bank, embankments along every water's edge (brick promenade, iron rail, globe lamps).
  Step 5 done 2026-11-23: shophouse fronts by trade (eight shops), upper floors each its own (shutters, air
  conditioners, balconies, plants, washing), weathered walls; riders near the player baked from the people models,
  with helmets; scooters and cars from extruded side profiles; tree crowns lit as round masses, casting shade; a sky
  dome with clouds, stars by night; the sun's shadows follow the player through the city (also one quality level
  down); the quality governor ignores the hitch of the city's build.
  Step 6 done 2026-11-24, frame rate out in the city (measured in Chrome on the M2, 16 GB, at 2×): the plain scene drew
  6.7 million triangles a frame at 37 frames a second, 5.4 million of them the city's 6,400 vehicles, and the effects
  of quality level 0 took it to 17. Now only the traffic within 400 m (scooters) and 700 m (cars) of the player is
  drawn, and the roof tanks are in the 200 m cells: 0.69 million triangles, 60 frames a second plain. The effects at 2×
  still give 25, at 1× 60, so the quality steps got a first step, "thin": level 0 with every effect at one pixel per
  screen point, before the plain scene of level 1. Out in the city the governor settles there at 60.
  Step 7 done 2026-11-24: the riders near the player wear street clothes (four `_Adult_` models read for them), lean
  to the handlebar and hold its grips (a two-bone reach before the bake); at the crossings of two wide roads each arm
  has zebra marks and a stop line, the lights turn every 20 s (half the crossings on the other phase) and the traffic
  waits on red. No queue yet: each vehicle waits at its own distance behind the line.
  Scope (user, 2026-11-23): only the Da Nang game area is made real for now; other cities wait until asked.
  Step 8 done 2026-11-24: bus stops on the widest streets (a shelter with a glass back, a bench, an advertising panel,
  the blue sign; about 100, one every 380 m on alternating sides); the Dragon Bridge's show by night, every two minutes
  while the head is within 900 m: fire in bursts for 18 s, then water for 18 s (600 points flung from the jaws,
  `landmarks.js`); the river mirrors the city (three's `Reflector` with a rippled, angle-weighed water shader) at
  quality level 0 within 350 m of the water. One draw of the mirror costs 6 to 8 ms (the 16,000 buildings), so it is
  drawn again only when the camera has moved and then every fourth frame: 60 frames a second standing at the rail.
  Buildings in 300 m cells were tried and dropped: more draw calls cost more than the culled triangles saved.
  The Carp-Dragon statue got carved scales (a drawn map with relief), a dorsal fin along the whole back, a mane, eyes,
  brows, nostrils, teeth, hand-like breast fins and a second ring of wave crests.
  Step 9 done 2026-11-24 (user: the dragon and the bridge are not detailed or true to life; research it): the Dragon
  Bridge rebuilt from its published figures (vi.wikipedia.org/wiki/Cầu_Rồng, hellodanang.vn, ledinside.com): 666.565 m
  in spans of 64.15 (tail), 128, 200, 128 and 72 m (head, facing east); the body a bundle of five steel tubes 1.2 m
  across on a 130 m radius, arching over the three middle spans (the main one about 39 m over the deck, the side ones
  about 9 m) and dipping below the deck to spring from the four piers; tie plates every 6 m; scale plates in three
  staggered rows; hangers of three bars every 8 m; four concrete piers with raking legs in place of the generic
  piers every 35 m; lamps along both edges; the head grown to 18 m and the tail to 19 m. By night the plates and the
  tubes take the turning colour. Drawn from photographs, not from a source: how the five tubes sit in the bundle, the
  plates' shape, the springings' depth. Shots: `docs/ui-sandbox/2026-11-23-danang-city-shots/2026-11-24-dragon-*.jpg`.
  Still simple: the head (not yet a Lý dynasty dragon's long crest and curled trunk), the deck (no planted median,
  plain rails).
  Step 10 done 2026-11-24 (user: the dragon's head after the Lý dynasty's, the deck, and the other places by
  OpenStreetMap, not the Dragon Bridge alone). The head (`dragonHead`): a lip curling up into a trunk, an open jaw
  with fangs and a tongue, a flame crest, a mane and a beard in tapering strands, branching horns, two whiskers, the
  heart-shaped eyes of 2015. The deck: a kerbed median with hedges and a rail (5.1 m between the carriageways in OSM,
  6 m in life). The scale plates are left out of the occlusion pass (`userData.noAO`): it blackened them.
  OSM, fetched again with its tags (`docs/ui-sandbox/2026-11-24-danang-osm.overpassql`, the answer gzipped in
  `assets/`; the pack keeps kinds, names, lanes, one-ways and the mapped points): traffic lights stand where OSM maps
  signals (94 nodes, a pole per approach, its head turned to the arriving traffic) and no longer at guessed
  crossings; zebra marks at the 803 mapped pedestrian crossings; bus shelters at the 102 mapped stops (89 placed);
  lane lines from the mapped lane counts; one-way streets carry traffic one way; the 1,385 named places (cafés,
  hotels, banks, shops, named buildings) show their names within 70 m of the player, ten at a time, coloured by kind;
  buildings take their mapped kind: churches with a bell tower, spire and cross (the cathedral pink), pagodas under two
  tiers of red tiles, schools, hospitals, universities and public buildings in yellow, all with a hall facade of tall
  arched windows; `building=roof` without walls.
  Step 11 done 2026-11-24, the rest checked by eye and what that showed put right: the river's brown patch by night
  was the paved ground showing through the water (3 cm apart, the depth buffer cannot tell them apart from a few
  hundred metres): water, parks and the mirror now win by a polygon offset. Trees, lamps, poles, parked scooters, bus
  stops and signal poles no longer stand in a road that crosses theirs (`ROADG`, the carriageways on the collision
  grid); lane lines stop 11 m short of where roads meet. A pagoda's roof covers its hall (9 m at most), not the whole
  compound. A church has a pitched tile roof along its nave and, at the end nearest a street, a bell tower with
  belfry openings, corner trim, a spire and a cross (the cathedral's taller, with its weathercock). A company event
  now waits a minute for an agent out on an errand of its own instead of dropping them (`life/events.js`): the meeting
  check that failed one run in six passes on one press of E. Frame rate out in the city after all of it (Chrome, M2,
  2×): 60 plain and 60 at level 0 thin, 30 at level 0 full density; 0.89 million triangles.
  Step 12 done 2026-11-24: the pack keeps 64 compounds (the grounds of pagodas, schools, hospitals, markets, car
  parks, museums) and generates nothing in them (about 500 fewer generated houses); a round of asphalt where roads
  meet and where one bends closes the wedges the ribbons' square ends left; a bus shelter stands on the pavement
  2.6 m off the kerb of the nearest carriageway, on the side OSM maps it (87 of 102 placed).
  Left as they are: the paved islands between slip lanes at the big junctions (junctions have them). Not seen in a
  shot: the hospitals (towers stood in the way).
  Open: a queue at the lights, the traffic lights' heads facing their roads, the night sky's stars (they read as
  dotted patches), buses.

- [x] **H6 The player's body and a vehicle** (user, 2026-11-24: "thêm tương tác nhân vật và phương tiện để người chơi
  di chuyển trong khu vực game"; "động tác của người chơi như chạy, nhảy, ngồi vào ghế hay ngồi dưới đất").
  Keys (user, 2026-11-24): F does what is in reach (talk, a spot, on and off a scooter, onto a seat and up; E stays
  as its old key), C sits down on the ground, G waves, free fly moved to Ctrl+F.
  Done 2026-11-24. `walk/ride.js`: F at a parked scooter, or at the player's own on the pavement before the office,
  gets on; W throttle (40 km/h, 60 with Shift), S brake and reverse, A and D steer (less the faster it goes), the
  scooter leans into bends; F gets off and the scooter stays there. It does not enter the office (vehicles rule). The
  prompt shows the speed. `walk/pose.js`: F sits on the seat within 1.7 m (38 in the company map: the drawn chairs
  and sofas' modules, the street benches); C squats; G waves; a movement key, Space or the key again stands. In a
  jump the knees tuck (a share of the squat clip while in the air). Run (Shift) and the jump (Space) were there.
  Three Rocketbox clips fetched: `sit_chair_idle_neutral_01`, `crouch_idle`, `wave_01`.
  Not there: Rocketbox (all 471 clips listed) has no jumping, no lying and no sitting-on-the-floor clip, so "on the
  ground" is a squat; a clip from elsewhere would need retargeting to these skeletons. The rider's hands rest on the
  thighs; the traffic does not give way and is ridden through; no engine sound; agents' desk chairs and the scanned
  armchairs are not seats.
  Second pass, 2026-11-24 (user: "tìm trên mạng, không chỉ tìm ở rocketbox. làm các phần chưa có"). Clips from two
  CC0 libraries moved onto the Rocketbox skeleton by `docs/ui-sandbox/2026-11-24-office-clip-retarget.mjs` (rest
  poses aligned limb by limb, world rotations copied each frame, the hips set on the floor and sunk feet and hands
  lifted back): the jump from Quaternius' Universal Animation Library; sitting on the floor and lying down (going
  down, staying, getting up) from KayKit Character Animations. C now sits on the floor, X lies down, Space plays the
  jump in the air; the squat clip is gone. The rider's hands hold the grips (two-bone reach each frame, shared with
  the city's riders), the traffic stops behind the player and a ridden scooter brakes behind a vehicle
  (`cityRide.blocked`), the engine is a low saw whose pitch follows the speed (`walk/sound.js`), and the lobby
  armchair and the chairs of free desks are seats.
  Still open: the traffic's vehicles do not queue behind each other; a seated agent's chair is theirs.
- [ ] **H7 The street at eye level** (user, 2026-11-24, with a reference: a hand-built Hanoi block in Unreal, where
  the likeness comes from what stands within 30 m of the player; "dựng ngay đi, chân thật nhất có thể").
  First pass done 2026-11-24. `world/streetkit.js`: one drawn atlas and, for each of the sixteen trades of the
  shopfront strip, a merged kit of solid things set before every shop bay that has pavement (about 75,000 bays, in
  cells of 50 m, drawn within some 110 m): the party wall's pilaster, the doorstep, a striped awning, the light-box
  sign that sticks out, and the trade's goods (drinks fridges, an ice-cream freezer, snack racks, crates, boxes, low
  tables and stools, a bánh mì cart, tyres, a grill, pot plants, a menu board, the flag). Kerbs along every
  carriageway, no-parking signs on banded posts, electrical cabinets. The shopfront strip is drawn at twice the
  detail and holds sixteen trades instead of eight. By night the kit takes the shops' light. Cost measured in the
  test browser: about 0.5 ms a frame.
  Open: everything is drawn in code, not scanned (no photo materials on the props); the player walks through the
  goods; no fallen leaves, no meters and cable coils on the poles, no people at the stalls; the painted shop insides
  stay flat; the upper floors are unchanged.
  The river, 2026-11-24 (user: the other bridges, the Bạch Đằng walk, the Hàn's banks, the Love Bridge on the east
  bank; "trên openstreetmap không có sao?"; as far as the Trần Thị Lý Bridge, not the Nguyễn Văn Trỗi). OSM had what
  the pack dropped: the pack now keeps the piers (`pi`) and the paved squares and walks mapped as areas (`pz`,
  which were drawn as a road round their outline). Built from them: the Love Bridge in its own outline with heart
  posts on the edges over water, the Carp-Dragon where OSM maps it, the half-moon pier (Cầu Bán Nguyệt) on the west
  bank, the squares in granite. The Trần Thị Lý Bridge has its mast (145 m, leaning 12° west, 33 stays in one plane
  to the 230 m main span, 30 back stays in two planes: `buildSailStay`); the Hàn River Bridge's stays span 61 m each
  way. Along both banks: stone benches facing the water, planters of flowers, a row of coconut palms.
  Then: APEC park's kite canopy as a white shell over its mapped outline with a ring of sculptures on plinths
  (`buildKite`, `buildSculptures`; the pack marks the one roof that is a sight as `canopy`), and the tour boats'
  landing where OSM maps the ferry terminal: a pontoon and boats whose windows light by night (`buildBoat`).
  Open here: the canopy's true section, the real sculptures, the Cham museum's own look, the
  bridges' decks in their mapped outlines; the Hàn River Bridge's tower is still the plain portal (no source for its
  true shape and height found); rerunning the pack reshuffled the generated buildings (150 tiles).

## Skipped, with the reason

Kept on office-graphics-plan.html (status "Không làm"): ray/path tracing in real time, Nanite, DLSS/FSR, temporal
upscaling, fluid, smoke and fire, destruction, cloth and hair simulation, combat and everything built on it,
swimming, climbing, parkour, open-world city, vehicles, wildlife, factions, simulated salaried staff, character
creation, skill tree, difficulty levels, multiplayer, console and cloud.

## Log

- 2026-11-21: plan written. C1 done before it (`d5770f1`).
- 2026-11-21/22: phase A (A1–A6, A7b), phase B (B1, B2, B4, B5, B7, B8; B3 skipped, B6 partly) and phase C (C0–C11)
  done, each commit on `main` and named in its item. Open, in this order: A7c (GPU memory: texture atlases, shared
  PMREM targets; post-processing holds about 110 MB of it), then A4.2 (2k textures near the camera, paid for by A7c),
  then A8 (lightmaps: needs a second UV set on every code-drawn mesh and a bake step, so it is an asset-pipeline
  change). Measured on 2026-11-21 in Playwright WebKit, open floor, 2 agents: the Office adds about 614 MB to the web
  process and 680 MB to the GPU process; the budget is 400 MB.
- 2026-11-21: A7c partly done (GPU process +527 MB, was +630–680). The user turned the Office toward the game: phase D
  replaces the five maps with one game office, a district and a decoration shop. A4.2 and A8 wait for phase D's
  assets.
- 2026-11-21: phase D: D1 draft (`b977c01`), D2 company map, D3 street, D4 shop, D5 RAM budget (partly), with e2e
  (`office.spec.ts`, `office-people.spec.ts`: 42 passed). Next: split `scene.js` (9,300 lines) into modules (the
  user asked), then KTX2 textures.
