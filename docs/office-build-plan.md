# Office view: build plan for what is left (2026-11-18)

Status: **approved (user, 2026-11-18: "duyệt").** A1, A2, A3, B1 and the first map of C (IT1) done the same day; A4 skipped for now (user). Step 7 of `docs/office-view-spec.md` section 10. The spec (revision 5) says
what the Office must be; this plan says how the rest gets built in `src/office/` and in what order. Every piece ends
with something to try in the dev app and a go or no-go, as before.

## Where it stands

Built and in the app (`src/office/`, `public/office/`), steps 1 to 6 of the spec:

- Walk view, free fly, checkpoints, teleport, solid world, the minimap, talking with `E`, English text.
- Two maps: the row of rooms (`strip`) and the brick loft (`loft`), on one map contract (spec 5.2).
- People as the only look: 26 Rocketbox avatars, a random, stable draw with no duplicates, the PM menu, clips by state.
- Ambience: season, weather, time of day, festival, "Auto" (spec 8).
- Assets split per avatar, per clip and per piece of scenery; Settings › Asset Office lists them.

Facts that shape the plan:

| Fact | Number |
| --- | --- |
| `src/office/scene.js` | 7,689 lines, one closure (`mountOffice`) |
| The loft's layout alone | about 630 lines inside `scene.js` |
| Maps still to build in groups 1 to 3 | 26 |
| Avatars loaded on every open | all 26 (about 43 MB of files), whatever the map seats |
| Draw calls per frame, both maps, any ambience | 67 to 81 (budget 500) |
| Measured in the built app (WKWebView) | not yet: only Playwright Chromium and WebKit |

## Phase A: groundwork before more maps

**A1. One file per map.** Move each layout out of `scene.js` into `src/office/maps/<id>.js`. A map file exports
`(kit) => ({ name, layout })`; `kit` is the set of helpers the layouts already use (boxes and meshes, labels, signs,
real materials, `envModel`, `WK.zones`, the shared room and desk code). `scene.js` keeps the kit, the shared pieces and
a list of maps.

- Why: at the loft's size, 18 more group 1 maps would add about 10,000 lines to one closure. Map work would also keep
  touching the file every other piece touches.
- Done when: both maps look and behave as before. `office.spec.ts` and `office-people.spec.ts` pass. The sandbox
  harness build inlines the map files. No new draw calls.
- Risk: R2, wide but mechanical. The rollback is one revert.
- **Done 2026-11-18.** `src/office/maps/strip.js` and `loft.js`; `kit` and `MAPS` sit together in `scene.js` (now
  about 7,090 lines). The move was made by a script on the Babel parser, so every outside name was found, not guessed. Both maps
  were compared before and after in Playwright (zones, solids, checkpoints, meshes, triangles, fly bounds, layout keys,
  decorations): identical. Office specs pass; switching maps at run time works; the harness inlines the map files.

**A2. Delete what nothing shows any more.** The five costume themes (`THEMES` gothic, sweet, vampire, cyber, miko),
their kit branches (trees, props, decor, lamps, windows) and the hidden theme menu. Also the chibi words in the legend
and in the canvas label.

- Keep: the ikeTerm themes (`APP`). (The chibi rigs and `?chibi` were kept here too; they were removed on 2026-11-19,
  see below.)
- Why: several hundred lines that every reader of `scene.js` has to step over. Halloween already has its own pumpkins,
  so it does not need the gothic props the spec once planned to reuse.
- Done when: both Office specs pass and the scene looks the same.
- **Done 2026-11-18.** `THEMES`, the costume branches of the kit, trees, vehicles, windows, lamps and decor, the hidden
  menu and its two English entries are gone; `scene.js` is about 6,400 lines. Both maps measured identical to before.
  On the way: the question pin rode on the bobbing "!" mark, so the button moved all the time; the e2e test that clicks
  it failed about one run in three, before and after this change. The pin now stays at the mark's resting height
  (12 of 12 runs pass).

**A3. Load only the avatars in use.** Today every open reads all 26 avatar files. Load the clips, the PM, and then
only the avatars the draw gives out, and more as characters arrive.

- Why: the minimum device has 8 GB, the Office's memory budget is 400 MB (spec 7.3), and phase B adds avatars.
- Done when: the JS heap and the bytes read are measured before and after, with 1 and with 13 agents, and a new agent
  still gets its person.
- **Done 2026-11-18.** `officePeople(base, ids)` reads the clips and only the avatars asked for; the scene reads the
  clips first, then `peopleApply` draws who wears what and reads those avatars at once, and walk view reads the PM's.
  Settings › Asset Office still reads all of them, only when its preview is asked for. Measured in Playwright Chromium
  after a forced garbage collection:

  | Agents (characters) | Files read before → after | MB read before → after | JS heap before → after |
  | --- | --- | --- | --- |
  | 1 (3) | 39 → 16 | 47.5 → 9.3 | 254 → 177 MB |
  | 13 (15) | 39 → 28 | 47.5 → 31.7 | 304 → 286 MB |

  The people e2e test checks that the avatar files read are exactly the ones worn, plus the PM's in walk view; it fails
  on the code before this change (22 avatars read for nothing).

**A4. Measure in the built app.** The budget of spec 7 has only stand-in numbers from Playwright. Measure frame times,
draw calls, idle processor share and memory in the WKWebView of a built `.app`.

- Needs the user's word: it means `tauri build`, then installing the build in `/Applications`.
- **First pass 2026-11-19, on the installed `1bad0b9`.** The release build has no debug hook and no Web Inspector, so
  frame times and draw calls could not be read; only processor share (`top`, 2 s samples over 20 s) and memory
  (`footprint`) of the app's three processes. The user did each step on cue; the map and agent count were the app's
  own at the time, not noted.

  | Step | WebContent CPU | GPU process CPU | WebContent memory | Budget |
  | --- | --- | --- | --- | --- |
  | Terminal view, before the Office | 1.7% | 0.5% | 148 MB | |
  | Office overview, nothing touched | 24% | 8% | 890 MB | under 2% of a core; Office adds at most 400 MB |
  | Office on screen, window not focused | 2% | 1.6% | 898 MB | on demand only |
  | Walk view, walking | 21% | 16% | 984 MB | |
  | Walk view, standing still | 22% | 7% | 920 MB | no continuous rendering |
  | Back to the terminal view | 1.3% | 0.6% | 891 MB | no rendering when hidden |

  Fails: the overview and walk view keep drawing when nothing is touched (about a quarter of a core), and the Office
  adds about 740 to 840 MB to the web process, twice the budget, and keeps it after the view is left. Passes: no
  rendering when hidden, on demand when not focused.

  Fixes the same day, measured in Playwright WebKit (`footprint` of its GPU and WebContent processes):
  - Drawing while idle: the idle moments (coffee, chatter, stretching, every 3.5 s) kept the loop at 30 fps. They now
    stop a minute after the last input in the window; busy agents still animate. With idle agents and no input, no
    frame is drawn (e2e `office.spec.ts` "nobody at the Office").
  - Memory: WebKit's GPU process holds about 25 MB per 1024 px texture. Scenery textures are drawn down to 512 px when
    read (`shrink`): with 1 agent on the row of rooms the GPU process went from 597 to 386 MB, and the Office adds
    about 580 MB instead of about 810. Still over the 400 MB budget. Tried and left: avatars' textures at 512 (35 MB
    less with 8 agents, blurry faces), one shared upload per floor photograph (no change measured), no MSAA (74 MB
    less, jagged edges at 1×), shadow map 1024 (24 MB less).
  - Second pass in the built app (`8123309`, 2026-11-19): the Office overview added about 680 MB to the web process
    (796 MB, from 890 before) and still drew at 19–21% while two agents were busy, also after a minute without input:
    busy agents type, so the scene animates. Fixed: a minute after the last input the scene draws at 10 frames per
    second instead of 30, busy agents still typing (e2e "10 frames per second").
  - A flash now and then: a subagent, a background task or a new tab changes the data's shape and rebuilds the scene,
    and the people go back on their carriers over a few timer turns; 3 frames were drawn without them. The canvas
    now keeps its last frame until they are all on (at most 2 s); the labels still follow (e2e "never draws a frame
    without its people").
  - Rebuilds cut at the root: a subagent or background task that starts, finishes or goes no longer rebuilds the
    world. `syncHelpers` adds or removes only that helper, its desk and its person, in the next free seat
    (`helperAt` from the map, rows of four by default); a finished one only changes its state. The loft and the open
    floor seat helpers in the agent's row, so their rows keep room for the most helpers each agent ever had (`seats`)
    and rebuild only when an agent needs one seat more. A rebuild puts back the people it already drew at once, with
    no copy of the avatar and no shader compiled again. On the open floor, the helpers of every agent after the first
    on a bench sat one bench-slot too far right; fixed. e2e "comes, finishes or goes".
  - Helpers seat without a rebuild on every map: the loft and the open floor keep two seats beside each agent, more
    helpers sit in lines behind them, so no row or room is sized by its helpers.
  - The scene is given back two minutes after the view is left, unless a song is loaded in the player, and mounted
    again when the view opens (e2e "gives its memory back"). A second mount used to throw (the scenery files were in
    from the first, the texture loader was not), so a language change broke the Office too; fixed.
  - No multisampling on a dense display (2×): about 220 MB in WebKit. The user's display is 1×, so it does not help
    there. Other cuts measured within the noise (±50 MB a run): shadows about 40–50 MB, avatars at 512 px none.
  - Newcomers (a new agent after a rebuild, a new subagent or task) come in at the lobby door and walk to their seat.
  - No vehicles any more (user: only maps with streets or lanes get them, fitting the setting, at a real speed, never
    indoors). The courier jogs on errands (twice the walking pace, the run clip); everyone else walks.
  - The couriers wear only the plainest avatars (hoodies, T-shirts), faded and grimy; nobody else wears those. The
    lobby's is named "Culi" (Porter), the Monitor room's "Nô lệ" (Slave).
  - Not yet: what makes up the remaining GPU memory; the cost of a rebuild in milliseconds before and after.

**Chibi code removed, 2026-11-19** (user: "loại bỏ hoàn toàn những gì liên quan đến chibi"). `src/office/chibi.js`, the
chibi style menu, `?chibi`, the people/chibi switch (`WK.people`, `setPeople`) and every chibi-only branch (toon props,
toon desks, status rings, candles, the chibi walk animation, the chibi scale in the loft) are gone. Each character rides
on a carrier: an empty group with an unseen box that takes clicks. `office.spec.ts` now runs on the real GPU with
people, and checks that a click on a person opens its card (it fails without the box). The sandbox harness is now
`docs/ui-sandbox/2026-11-18-office-sandbox.build.mjs`. The chibi gallery, the themes and gothic drafts and the
Monitor-room draft were deleted. Only the 40 map layouts (`2026-11-17-office-layouts.html`) still draw chibis, with
`docs/ui-sandbox/chibi.js`: the user keeps them as the references the maps follow.

## Phase B: more skins (spec step 8)

The random draw without duplicates is already built (`peopleApply`). What is left is the pool.

**B1. More avatars.** Add Rocketbox adult and professional avatars until the pool is larger than the most characters
one map seats. Each avatar costs about 1.7 MB in git. It is one small file through the pack script, plus a name in
`OFFICE_PEOPLE` (Vietnamese and English).

- Needs A3 first, so that a larger pool does not grow what every open loads.
- Done when: a map with 30 characters shows no avatar twice. Settings › Asset Office lists every avatar.
- Open choice for the user: how many. The proposal is 40 in all (14 more, about 24 MB more in git).
- **Done 2026-11-18** (user: "làm B1", the proposal of 40). 14 Rocketbox avatars in everyday office and casual wear,
  balanced to 22 men and 18 women: Business_Female_04, Business_Male_01, 03, 05, Female_Adult_12, 13, 14, 15, 17,
  Male_Adult_07, 13, 14, 17, 20 (1.3 to 2.1 MB each, 23 MB in all), named in Vietnamese and English from their
  previews. The pack script now writes only avatars when the download has no clips. A map with 30 characters showed
  no avatar twice (JS heap 386 MB at that size). Because the pool grew, the hash draw now gives most characters a
  different avatar than before; it stays stable from here on.

## Phase C: maps (spec step 9)

One map per piece, in the order of spec 5.1. Next is group 1's number 3 (IT1, open floor with team benches), then IT7,
IT4, IT6, D, and so on.

Each map piece delivers:

1. `src/office/maps/<id>.js`, following its draft in `docs/ui-sandbox/` (the user asked that a map follow its own
   draft's layout).
2. A PM room with a spawn point, checkpoints, named zones, and a lobby zone named "Sảnh", so festivals have somewhere
   to stand.
3. Outdoor areas for rain and snow, when the map has open sky. Today `buildYard` adds them; a map that draws its own
   outdoors adds its own to `world.userData.outdoor`.
4. Scenery from Poly Haven where it fits, added under `public/office/env/<kind>/` and to `OFFICE_ENV`.
5. The checks of spec 5.2 and the budget of spec 7, measured in WebKit with the map's heaviest ambience. A map that
   misses the budget is cut down, ships overview-only, or does not ship.

**IT1, done 2026-11-18:** `src/office/maps/pods.js`, "Sàn mở" / "Open floor". Pods of bench desks (two worktrees face
each other across a bench with a low divider, a second bench behind when a repo has more), glass meeting room and PM
room on the left, the lobby by the door, the NOC (the shared Monitor room in glass) at the back right, the pantry for
background sessions at the front right, grey carpet, light panels, ribbon windows tagged for ambience. Measured with
rain, Christmas and night on the harness's 20 characters: walking holds 60 frames per second in WebKit and Chromium
(worst frame 18 ms, at most 129 draw calls); the overview draws 43 to 50. The contract of spec 5.2 is now an e2e test
over every map (`office-people.spec.ts`, "every map keeps the spec's contract"): a free start in a named zone, every
checkpoint reachable on foot from the PM room, every agent in its own room's zone. It fails when the PM room's door
is sealed.

**IT7, IT4, D and IT5, built 2026-11-19, waiting for the user's go:** `maps/tower.js` ("Tầng cao ốc": glass curtain walls
over a city, the lift core in the middle of the back half, the lobby in front of it, pods left and right),
`maps/garage.js` ("Gara khởi nghiệp": concrete, plank walls, a half-open roll-up door, pennants, the server shelf, the
sofa and beer fridge), `maps/corridor.js` ("Hành lang phòng kính": a glass room per project off the shared corridor,
the dark Monitor room and an open-air terrace at the far end) and `maps/cubicles.js` ("Mê cung cubicle": grey fabric
partitions round every agent, drywall rooms, the break room with water cooler and vending machine). All four use the
open floor's plan, so any number of projects fit. A new e2e test seats a big team (5 projects, up to 3 worktrees, up
to 4 agents a worktree, subagents and tasks) on every map and checks spec 5.2 on each ("every map seats a big team");
it found that the first agent-built drafts of three of these maps did not hold more than three projects or failed the
contract, and they were rewritten. Local Playwright runs use `playwright.local.config.ts` (port 1431): another
worktree's dev server on 1420 had been answering the tests.

**Review of 2026-11-19: follow the draft, and look real.** The user accepted only the row of rooms (strip) and the
brick loft (C). IT1 was "not as in its draft", and IT7, IT4, D and IT5 "do not seem right": they had been built on
the open floor's frame and looked alike. This holds for every map from here on (user: "note chung cho các map khác
nhé"):

1. **Follow the map's own draft.** Before a map is called done, screenshot its draft (the draft page takes `#<id>`,
   for example `#it-open`) and the app's overview (the big-team e2e test with `MAP_SHOTS=1` writes
   `public/office/maps/<map>.webp`), put them side by side and list what differs.
2. **Look real** ("bối cảnh chưa được thực"; the user asked for all four):
   - surroundings: no empty coloured void round the floor. The floor stands in a building, with sky, ground or a
     street and a real view through the windows;
   - materials: real textures (Poly Haven, CC0) for carpet, walls, ceiling and glass instead of flat colours, with
     softer light and shadow;
   - furniture: desks, office chairs, monitors and racks drawn in detail like the real objects (in code where Poly
     Haven has no model: it has no office chair, monitor or rack), with small things on the desks such as
     notebooks, mugs, cables and keyboards;
   - scale and density: the proportions of a real office (aisles, desk spacing, ceiling height), with no wide empty
     floor.

IT1 was brought nearer its draft on 2026-11-19 (rounded pod rugs, the team sign on a post, a lit strip on the bench
divider, racks in the NOC, two phone booths, the CI board, the printer, the kanban stand, the pantry's counter and
beanbags, the green focus room as the PM room). The realism pass comes next, starting with IT1.

**Realism, shared by every map (2026-11-19).** The user: these changes are "rule của tất cả map", not one map's fix,
and the outsides "phải khác biệt mỗi map". So they live in `scene.js`, not in a map file:

- `realMat` draws office carpet tiles and acoustic ceiling tiles (Poly Haven has none that fit) and reads painted
  plaster, asphalt and pavement from Poly Haven (`env/materials/`, read for every map).
- `realDesk` gives every desk a notebook and pen, a sticky note on the screen, cables down the back, a phone or
  headphones on some, and every office chair castors, a gas-lift shroud, a mesh back and armrest posts.
- `surroundings()` puts every map without an outside of its own on a street: the pavement round the building, a
  street in front and on the right, lamps and things on the pavement, buildings behind and on the left. Its style is
  per map in `OUTSIDE` (exported, so Settings counts its scenery under the map): shops for the row of rooms, brick
  warehouses with sawtooth roofs for the loft, glass-banded office blocks for IT1, pitched-roof houses and gardens for
  the garage, lawns and glass pavilions for the corridor, a car park and 1990s concrete blocks for the cubicles. The
  tower keeps its own city. Nothing stands across the front street: the overview looks from there.
- The ceiling is 3 m on IT1 (glass rooms 2.8, racks 2.2, booths 2.3); the other maps get real proportions as each is
  redone against its draft.

**Scenery for all 20 maps, collected 2026-11-18** (user: "dựa vào các bản draft (min 20 bản) sẽ làm, hãy thu thập đủ
các model assets cần thiết và phù hợp"; "có thể dùng chung nhưng không nên giống hoàn toàn"). 65 Poly Haven models
(CC0) were added to `OFFICE_ENV` and `public/office/env/<kind>/`, picked against the settings of the group 1 drafts:
office kit (fluorescent and desk lamps, steel shelves, chalkboard, projector screen, TV, security camera, fire
safety), outdoor (street lamps, floodlights, table set, planters, shrubs, fern, mossy rocks), East Asian house (tea
table, stool, folding screen, ceramic pot, wooden lantern), farm (crates, baskets, barrels, spade, watering can,
ladder, bucket), castle (castle door, iron gate, cannon, iron lantern), market (wooden pier, bananas), factory and
apron (pipes, air duct, overhead crane, hand truck, tool cart, power and utility boxes, propane tank, barriers, tyre,
suitcase) and a spacecraft panel. `env/` is now 231 MB; the largest file is 10.4 MB. Poly Haven's trees were left out
(215 to 958 MB each at 1k); trees stay drawn in code. Nothing realistic exists there for trains, aircraft, boats of
the right kind or rockets: those are drawn from shapes. Every model has a Vietnamese and English name in Settings.

Each map now lists the scenery it draws (`env` in its file; `ENV_SHARED` in `scene.js` for what the shared code
draws), and the scene reads only those files before building a map (`envLoad`), as A3 does for avatars: with 1 agent
the JS heap went from 177 to 157 MB. Git LFS was considered and left out: no file is near GitHub's 50 MB warning, the
user accepts a heavy repo, and LFS's free quota (1 GB of transfer a month) would run out after a few clones.

Group 2 maps (several levels) start after group 1. They need the level contract that spec 5.2 leaves open: walkable
floors above the ground, stairs or lifts as links between levels, and checkpoints per level. The loft's mezzanine is
the first case to settle it on.

## Not in this plan

- Windows and Linux builds. The user deferred them on 2026-11-09. The Office keeps away from features only one web
  view has (spec 7.1).
- Seasonal props beyond trees and grass, rain behind the loft's windows, Halloween's night mood. Small ambience
  follow-ups, to be done when a map gives them a place.
- Accessories by season or festival (spec 9).

## Proposed order and what each needs from the user

| # | Piece | Needs from the user |
| --- | --- | --- |
| 1 | A1 one file per map | go |
| 2 | A2 delete the costume themes | go |
| 3 | A3 load only avatars in use | go |
| 4 | A4 measure in the built app | "build" and permission to replace the app in `/Applications` |
| 5 | B1 more avatars | go, and how many (proposal: 40 in all) |
| 6 | C, map IT1, then the rest of group 1 | go per map, after trying each in the dev app |
