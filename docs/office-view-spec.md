# ikeTerm Office view: design spec (2026-11-18)

Status: **approved (user, 2026-11-18).** Revision 5 (step 7, 2026-11-18): updated to what is built. Steps 1 to 6 of
section 10 are done and live in `src/office/`; what is left is planned in `docs/office-build-plan.md`, which waits for
the user's approval. Section 11 lists what the user said will be adjusted later.

Preview record: `docs/ui-sandbox/README.md`, sections "Office layouts (2026-11-17)" and "Office walk mode (2026-11-18)".

## 1. Direction

The Office is the 3D view where each agent is a person at a desk (a chibi until round 6, section 2). The user finds the map in use today "không
đẹp và ra dáng office". Three things change:

1. **Many maps.** The Office becomes a set of maps (floor plans with their own scenery), chosen from a map menu. At
   least 20 of them are real-world settings.
2. **Walk view.** The user turns walk view on and their own character, the PM, moves into the map they were looking at,
   steered with the keyboard like a third-person game. Free fly lets them leave the ground.
3. **Ambience instead of themes.** The look of a map is set by season, weather, time of day and festival, not by the
   five costume themes of today.

Walk view is a mode of the Office, on whichever map is showing, with the same characters and the same live data. It
is not a separate scene.

## 2. Decisions so far

| Date       | Decision                                                                                   | Source (user's words)                                                                                    |
| ---------- | ------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| 2026-11-17 | Keep every layout draft.                                                                   | "giữ tất cả bản thiết kế"                                                                                |
| 2026-11-18 | The user is the main character and can move.                                               | "tôi là nhân vật chính có thể di chuyển"                                                                 |
| 2026-11-18 | Keyboard movement in the style of large third-person games.                                | "di chuyển bằng phím như các thể loại game AAA"                                                          |
| 2026-11-18 | The player is one fixed person with a private PM room.                                     | "nhân vật là 1 người cố định có room PM riêng"                                                           |
| 2026-11-18 | Walk view sits beside the top-down view, with a key to switch.                             | "đặt cạnh và có phím đổi"                                                                                |
| 2026-11-18 | Walk view uses the existing chibi characters, which stay in git.                           | "sử dụng lại bộ chibi characters chứ không cần người thật nữa"; "dùng bộ chibi và để trong git"          |
| 2026-11-18 | Walk view enters the map the chibi 3D view is showing.                                     | "nó đồng bộ với office chibi 3d view → turn on walk view thì sẽ di chuyển vào map đó"                    |
| 2026-11-18 | A heavier app is acceptable. Lag and getting stuck are not.                                | "chấp nhận app nặng, nhưng không được lag"; "đảm bảo performance, không được lag hay stuck"              |
| 2026-11-18 | All drafts stay in the UI sandbox for now. This stage is design and spec.                  | "tạm lưu các bản này trong UI sandbox chưa build vào app vội"                                            |
| 2026-11-18 | The work is large and is done one piece at a time.                                         | "khá lớn nhưng chúng ta làm từng cái 1"                                                                  |
| 2026-11-18 | At least 20 maps have a real-world setting, not too fantastical.                           | "min 20 bản đồ được dựng bối cảnh thực không quá viễn tưởng"                                             |
| 2026-11-18 | Maps that are not flat get free fly, turned on with a key, to look around or to travel.    | "Không phẳng thì tích hợp khả năng free fly (kích hoạt bằng phím) để xem overview hay di chuyển đến từng nơi" |
| 2026-11-18 | `Shift` + `Tab` switches between overview and walk view.                                   | "dùng Shift + Tab"                                                                                       |
| 2026-11-18 | The PM room goes wherever it fits the map.                                                 | "Phòng PM đặt ở đâu cũng được chỉ cần phù hợp"                                                           |
| 2026-11-18 | Maps have checkpoints, and the player can teleport to them.                                | "thêm checkpoints và teleport"                                                                           |
| 2026-11-18 | Nobody walks through objects or characters, except in free fly.                            | "không đi xuyên vật thể trừ trường hợp bật chế độ free fly"                                              |
| 2026-11-18 | A map menu; themes reduced to season, weather, time of day, or festival.                   | "menu bản đồ, tối giản theme thành các mùa trong năm, thời tiết, giờ giấc ban ngày ban đêm, hoặc lễ hội" |
| 2026-11-18 | Realistic avatars stay out of git for now; switching to them later remains possible.       | "file asset người thật tạm để ngoài sau này nếu cần có thể chuyển thành người thật"                      |

The walk demo of 2026-11-18 (`2026-11-18-office-walk.html`, brick loft, Microsoft Rocketbox people) was approved for
its feel: controls, camera, collision, talking with `E`, the minimap. Its realistic avatars are not carried forward
now.

Third round, 2026-11-18:

| Decision | Source (user's words) |
| --- | --- |
| The first 20 maps, their order, and whether L and R count as real: by this spec's own judgement. | "theo đề xuất và đánh giá của em" |
| The old themes go; parts of them survive as festivals. | "theo đề xuất" |
| Skins are random. There are more of them. No two characters on a map share a skin. | "random skin → thêm nhiều skin hơn và cùng map không trùng skin giữa các nhân vật" |
| "Auto" ambience is the default. | "có" |
| The proposed keys are approved. | "ok duyệt" |
| The Office must run well on this machine or on a VM with 8 GB of RAM. | "chính máy này hoặc VM 8GB RAM" |

Fourth round, 2026-11-18:

| Decision | Source (user's words) |
| --- | --- |
| Mixed chibi styles, stable random skins and the removal of the five themes stand as proposed, to be adjusted after later rounds. | "Q1,2,3 theo em đề xuất sẽ điều chỉnh sau các đợt enhancements" |
| Long term, ikeTerm runs on macOS, Windows and Linux. | "về longterm thì ikeTerm sẽ dùng cho cả macos, window, linux" |
| The minimum device has 8 GB of RAM. | "cấu hình tối thiểu của thiết bị là 8GB RAM" |
| The Office must stay smooth while the user's machine runs many other processes. | "tiến trình phải trơn tru trong lúc dùng chung với nhiều tiến trình trên máy của user" |

Fifth round, 2026-11-18, on the sandbox page:

| Decision | Source (user's words) |
| --- | --- |
| The map menu is a dropdown in the "Giao diện" group. | "phần bản đồ chuyển thành dropdown và đưa lên cụm giao diện" |
| A map built from a draft follows the draft's own layout, not the room layout of the map in use. | "đang dùng lại layout room của bản đang dùng, bản draft C khác với layout này. check lại bản nháp làm theo bản nháp" |
| A menu chooses between chibis and realistic people. With people, the chibi style menu is hidden. | "thêm option dropdown để chọn việc xem chibi hay xem người thật. nếu xem người thì ẩn ô chọn loại chibi" |
| In people mode the user chooses the PM's own character. | "cho user chọn nhân vật làm PM khi chuyển thành người thật mode" |

This round brings realistic people back as a mode beside the chibis; the earlier decision only said the walk view did
not need them.

Round 6, 2026-11-18. These replace the earlier rows about chibis as the main look and about staying in the sandbox:

| Decision | Source (user's words) |
| --- | --- |
| People are the only look. Chibi mode is dropped to keep the app light; the size of the people files is accepted. | "tôi thấy office people đẹp hơn, bỏ hẵn chibi mode đi cho nhẹ, nhưng dung lượng cho people" |
| A map with stairs lets the player walk up them. | "có cầu thang mà sao không di chuyển lên tầng được" |
| A seated person does not bob. What the person does follows the agent's state: at ease when idle, typing when running. | "bỏ cử chỉ nhún nhún trên ghế, nên hành động theo trạng thái như idle thì tay cử động thoải mái. running thì typing" |
| Scenery comes from Poly Haven's collections where they fit. | "https://polyhaven.com/collections có nhiều thứ có thể dùng cho iketerm office view mode ở đây" |
| The walk view, the maps and people mode are built into the app now and tested there, not in a preview page first. | "tích hợp luôn office views people mode vào app và test trên app luôn đi thay vì tốn time làm preview xong mới làm vào app" |
| The asset collections are listed in the Settings page. | "tích hợp cả phần assets collections vào settings page" |
| The people and scenery files are in git. | "đưa vào git đi, vì bây giờ chúng ta bỏ hẵn chibi mode, chỉ còn people mode real-life" |

State after round 6: the sandbox patch is folded into `src/office/scene.js`. The people (`public/office/people/`,
Microsoft Rocketbox, MIT, 47.5 MB) and the scenery (`public/office/env/`, Poly Haven, CC0, 28.7 MB) are in git as
plain files. The scenery has one file per texture or model (up to 4.7 MB) in a folder per kind of object
(`materials`, `seating`, `tables`, `plants`, `storage`, `lighting`, `kitchen`), listed by `OFFICE_ENV`. The people are split into one file per avatar (up to 2.3 MB) and one per clip under `people/clips/` (up to
1 MB), so a new skin adds a small file instead of growing one near GitHub's 50 MB warning. `OFFICE_PEOPLE` and
`OFFICE_CLIPS` in `scene.js` list the files to load. People still ride on the chibi rigs, which the scene moves and
poses; the rigs are hidden. Taking the rig drawing code out is a later piece. Settings has an "Asset Office" section
(`src/components/OfficeAssets.tsx`). The page `docs/ui-sandbox/2026-11-18-office-walk-chibi.html` is now only a
harness: the app's scene with sample data.

## 3. Scope

Since round 6 the work is built straight into the app (`src/office/`, `public/office/`) and tested there; the sandbox
page is only a harness built from the app's scene. Each piece still ends with something the user can try and a go or
no-go.

Out: new dependencies (three.js is enough so far), and anything outside the Office view.

Unchanged by this spec: the data contract in `src/office/scene.d.ts` (`OfficeData`, `OfficeCallbacks`), the agent card,
chat, monitors, the music player.

## 4. Terms

- **Map:** one floor plan with its scenery. It decides where repos, worktrees, agents, subagents, monitors and
  background sessions sit.
- **Ambience:** season, weather, time of day and festival. It changes light, sky, what is outside the windows and a
  small set of decorations. It replaces today's themes (section 8).
- **View:** how the user looks at a map. **Overview** is today's view from above. **Walk view** is the third-person
  view. **Free fly** is a state of walk view in which the camera leaves the player's body.
- **Player:** the user's own person, the PM, chosen in the "PM" menu. It exists only in walk view.
- **PM room:** the player's private room. Every walkable map has one. Walk view starts there.
- **Checkpoint:** a named point on a map the player can teleport to.

## 5. Maps

### 5.1 Audit of the 41 maps

There are 41 maps: the one in the app and 40 drafts. The brick loft walk demo is draft C made walkable. The audit
below is a judgement from the drafts and their catalogue, not a build estimate.

Result:

- **39 of 41 can be rebuilt** as a place the player can move in. The two that cannot (T, IT8) are diagrams, not places.
- **26 have a real-world setting.** 20 of those are one flat floor and need only walking. 6 have several levels and need
  checkpoints or free fly between levels.
- 2 are borderline (real in history or in parks, but dressed as fantasy in the draft). They are **not** counted as
  real settings; they come after groups 1 and 2.
- 11 are fantasy or science fiction. They can be built, but they do not count toward the 20.

No draft can be reused as it is. Each is a static picture with sample data, drawn for the overview camera; a rebuild
keeps the idea and redraws it at walking scale with live placement, a floor plan, a PM room and checkpoints.

**Group 1: real setting, one flat floor (20 maps, the first 20).** They are built in the order of the first column:
office interiors first, because they share one furniture kit, then the other real places.

| # | ID | Map | Note |
| --- | --- | --- | --- |
| 1 | current | Office in the app: rooms, lobby, Monitor room | already built; needs a PM room and a floor plan |
| 2 | C | Brick loft | walkable in the demo; mezzanine becomes group 2 work |
| 3 | IT1 | Open floor with team benches |  |
| 4 | IT7 | One floor of an office tower |  |
| 5 | IT4 | Start-up in a garage |  |
| 6 | IT6 | Scrum room |  |
| 7 | D | Corridor office with glass rooms | the "blueprint" look stays an overview style |
| 8 | IT5 | 1990s cubicle farm |  |
| 9 | IT2 | NOC with a video wall |  |
| 10 | IT3 | Data centre |  |
| 11 | IT9 | RGB studio |  |
| 12 | B | Outdoor campus with glass pavilions | the floating island is dropped; the campus sits on the ground |
| 13 | G | Japanese courtyard house |  |
| 14 | Q | Farm |  |
| 15 | O | Castle with a courtyard | ground level only |
| 16 | N | Mekong floating market | walk on the pier and gangways; water is not walkable |
| 17 | M8 | Pipeline factory | many moving parts; the performance budget decides how many |
| 18 | H | Train at a snowy station | carriages are narrow; the camera needs a tight-space rule |
| 19 | P | Airport apron | aircraft cabins are narrow, as with H |
| 20 | M3 | Launch complex | very large; relies on checkpoints |

**Group 2: real setting, several levels (6 maps).** They need level-to-level checkpoints (lift, stairs) or free fly.
They follow group 1, in this order: IT10, A, I, E, K, M4.

| ID   | Map                                    | Levels                              |
| ---- | -------------------------------------- | ----------------------------------- |
| A    | Office tower cut open                  | one floor per repo                  |
| IT10 | Two-level tech HQ                      | ground floor and mezzanine          |
| E    | Round glasshouse with terraces         | tiers round the tree                |
| I    | Vietnamese tube-house street           | storeys per house                   |
| K    | Sailing ship at a pier                 | decks from bow to stern             |
| M4   | Dam with data halls on cliff terraces  | terraces                            |

**Group 3: borderline (2 maps).** Buildable, not counted as real settings, built after group 2.

| ID | Map                               | Why borderline                              |
| -- | --------------------------------- | ------------------------------------------- |
| L  | Treehouse village                 | real idea, but on giant fantasy trees       |
| R  | Step pyramid with hanging gardens | historical, drawn as a legend               |

**Group 4: fantasy, science fiction or abstract (13 maps).** Not counted toward the 20.

| ID                           | Map                                                                                   | Can the player move in it?                 |
| ---------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------ |
| F, M2, M6, M9                | Space station, megatower above the clouds, megacity canyon, undersea city             | yes, mostly with free fly                  |
| M1, M5, M7, M10              | Motherboard city, Git world-tree, cloud citadels, little planet                       | yes, mostly with free fly                  |
| J, M, S                      | Neon hex graph, burrow, tiny office on a giant desk                                   | yes, after a redesign in three dimensions  |
| T, IT8                       | Transit map, video-call grid                                                          | no: diagrams; overview only                |

### 5.2 What every map must provide

The contract below is the one built and checked in the sandbox on two maps (step 5, 2026-11-18): the strip of rooms
the app uses today, and a brick loft. Both are drawn from the same data by the same code; only the layout differs.

**A map is a file** under `src/office/maps/`, `export default (kit) => ({ name, layout })`; `kit` (in `scene.js`, next
to `MAPS`) lends it the scene's helpers and, as getters, what the scene sets again on every build (the world, the
agents, the couriers). **A map is a name and a layout.** The layout is given the sizes of what has to be placed (one plan per project room
with its worktree corners, the lobby, the Monitor room, the yard) and the theme. It draws its own shell (floor, outer
walls, anything decorative) and returns:

| It returns             | Meaning                                                                         |
| ---------------------- | ------------------------------------------------------------------------------- |
| `lobbyX`, `stationX`   | where the lobby and the Monitor room stand                                      |
| `room(plan)`           | the centre of each project room                                                 |
| `yardZ`, `yardW`       | where the yard is and how wide                                                  |
| `open`                 | true when the shell has the walls and the floor, so the shared pieces draw none |
| `yard(...)`, `yardName` | optional: the map draws the yard itself (the loft's sofa corner) and names it  |
| `lobbyD`, `stationD`   | optional: depths of the lobby and the Monitor room, to line them up with a wall |
| `rooms()`, `lobby()`   | optional: the map draws the project rooms and the lobby itself (see below)      |
| `stationY`, `stationZ` | optional: height and centre line of the Monitor room (the loft's mezzanine)     |
| `done()`               | optional: runs once everything is built                                         |
| `ceiling`              | the height the walking camera stays under; nothing outdoors                     |
| extra zones            | named rectangles for places only this map has (the loft's kitchen and aisle)    |

**What every map shares (the kit).** The contents of a project room (worktree corners, desks, agents, subagents,
ports, lounge), the lobby with the PM room, the Monitor room and the yard are drawn by shared code at the places the
layout returns. So agents, cards, couriers, idle moments and monitors work on a new map without new code.

**A map with rooms of its own kind.** The loft follows draft C, whose layout is not rooms: a project is a cluster of
desks on its own rug, a worktree is a row in the cluster (the second one a column along the left edge), an agent is a
desk under a pendant lamp. Such a map gives `rooms()` and `lobby()`. It then does itself what the shared room code
does: seats each agent (the shared desk and character), names each room and its zone, sets the PM room and its spawn
point, places the lobby courier, and tells idle agents where the coffee, the cat and the sofas are.

**What is read from the built world, not written by hand.**

1. **Floor plan:** every mesh that stands on the floor is a rectangle that blocks the player; high ones block the
   camera. Characters are circles.
2. **PM room and spawn:** the glass room of the lobby, just inside its door; a map with a lobby of its own names both.
3. **Checkpoints:** the PM room and every room the overview lists.
4. **Zones:** one per room, plus the layout's extra zones.
5. **Fly bounds:** the box of the world plus a margin.
6. **Capacity:** the layout is computed from the plans, so a map grows with the number of projects and agents.

**The checks every map must pass** (the sandbox runs them on both maps, in Chromium and WebKit): the player starts on
free floor in a named zone; every checkpoint has a free spot that can be walked to from the PM room; every character
can be walked up to; every agent stands in the zone of its own room; every teleport lands on free floor; `N` reaches
every agent that needs the user; the camera stays under the ceiling; walking stays inside the performance budget;
switching map keeps the people and restarts in the new map's PM room; no page errors.

**What this does not cover yet.** Both maps use one aisle that agents walk along (the strip in front of the back row),
and on the loft agents cross furniture on the way, because they collide with nothing. The loft's mezzanine is drawn
and its monitor keepers can be talked to from below, but nobody can walk up: there are no levels yet. A map with
rooms that are not on one floor, or with a path rule of its own, needs more. Those parts of the contract are still to be written when the first such map is built. A map that cannot provide
a floor plan can still ship as overview-only (T and IT8 are such maps).

### 5.3 Map menu

The map menu is a dropdown at the top of the "Giao diện" group (user, 2026-11-18), followed by the PM menu and the four
ambience menus. It lists the maps by name. Choosing a map rebuilds the scene once. The choice is remembered. Still to
come: a small picture per map, and an "overview only" note for maps without a floor plan.

## 6. Walk view

### 6.1 Entering and leaving

- `Shift` + `Tab` and a button toggle between overview and walk view. The shortcut acts only while the Office scene has
  focus, so `Shift` + `Tab` still moves focus backwards inside cards, the chat box and menus.
- Entering: the overview camera flies down to the PM room and becomes the third-person camera behind the player. The
  map is not rebuilt: same meshes, same characters, same ambience.
- Leaving: the camera flies back up to the overview position it had before. The player character is removed.
- The view the user was in is remembered across app restarts.
- With "reduce motion" on, both transitions cut instead of flying.

### 6.2 Controls

| Input                       | Action                                                            |
| --------------------------- | ----------------------------------------------------------------- |
| `W` `A` `S` `D`, arrow keys | move, relative to the camera                                      |
| `Shift`                     | run (fly faster in free fly)                                      |
| mouse                       | turn the camera (click the scene to capture the pointer, or drag) |
| wheel                       | camera distance                                                   |
| `E`                         | open or close the card of the nearest agent or monitor            |
| `F`                         | free fly on or off                                                |
| `Space`, `C`                | in free fly: up, down                                             |
| `T`                         | checkpoint list; `1`–`9` teleport to checkpoint 1 to 9            |
| `N`                         | teleport to the next agent that needs the user                    |
| `M`                         | show or hide the minimap                                          |
| `Esc`                       | release the pointer; close an open card or list                   |

All keys in this table are approved (user, 2026-11-18). Movement keys act only while the scene
has focus. Typing in the chat box, a card or any other input never moves the player. Opening a card releases the
pointer so the user can type at once.

### 6.3 Camera

Third person, over the right shoulder. Walls and the ceiling pull the camera in instead of letting it leave the room.
When the camera is closer than about 0.75 of a character height, the player is hidden so the camera never shows the
inside of the model. In narrow places (a train carriage, an aircraft cabin) the camera moves to a closer, higher
position instead of fighting the walls.

### 6.4 Player

- The person chosen in the "PM" menu; nobody else on the map wears that avatar.
- Walking and running play the Rocketbox walk and run clips, timed to the speed. Like every person, the player rides on
  a hidden chibi rig that the scene moves.
- Walk speed and run speed are set per map scale so that crossing a map takes a similar time on every map.

### 6.5 Solid world

- The player cannot pass through walls, furniture, agents, subagents or anything else with a floor-plan rectangle.
- An agent that is walking cannot pass through the player either. It stops, then goes round.
- **Never stuck:** a step that would end inside a solid is undone, so the player stays at the last free spot (the demo
  proves this over 80,000 random steps). If the player has not been able to move for one second while a movement key is
  held, an agent blocking the way yields. `T` and `N` always work, so a teleport is always a way out.
- Free fly is the one exception: in free fly the camera passes through everything inside the fly bounds.

### 6.6 Free fly

- `F` lifts the camera off the player. The player's body stays where it was.
- The camera moves where it looks: `W` `S` forward and back, `A` `D` sideways, `Space` and `C` up and down, `Shift`
  faster. It cannot leave the map's fly bounds.
- `E`, the name tags and the minimap keep working, so the user can talk to an agent from the air.
- `F` again lands: the player appears on the walkable floor under the camera. Where there is no floor under it, the
  player appears at the nearest checkpoint. This is how the user reaches other levels of a map that is not flat.
- Free fly is available on every walkable map, not only on maps with several levels.

### 6.7 Checkpoints and teleport

- `T` lists the map's checkpoints by name; `1`–`9` go to the first nine without opening the list.
- Clicking a checkpoint or an agent on the minimap teleports next to it.
- `N` goes to the next agent in state waiting or stuck, in the order the sidebar's "Cần bạn" section uses.
- A teleport is a short fade, or a cut with "reduce motion" on. It never animates a long flight.

### 6.8 Talking to agents

- Within reach of an agent, subagent, background session or monitor, a prompt names it: "`E` Nói chuyện với
  office-lag".
- `E` opens the same card the overview opens on click. All actions go through the existing `OfficeCallbacks`.
- Walking away from the character closes its card.
- Clicking a character still works in walk view when the pointer is not captured.

### 6.9 Finding things

Inside a room the user cannot see the whole office, so walk view always offers:

- a minimap with zones, checkpoints, every agent as a dot in its status colour, monitors, and the player's position and
  facing;
- the name of the zone the player stands in;
- name tags above characters that fade with distance and keep a bounded size on screen;
- waiting and stuck agents marked on the minimap, so an agent that needs the user is never hidden by a wall.

## 7. Performance

The user's rule: the app may grow, but the Office must never lag and the player must never get stuck. This section
turns that into numbers that can fail.

Known facts:

- Overview renders on demand and caps animation at 30 frames per second. Since the merge pass of step 4 and people
  mode, the two maps draw 67 to 81 draw calls per frame with any ambience (Playwright, 2026-11-18, section 8).
- A render-loop bug caused the lag reported on 2026-11-17 and is fixed (`9c50304`). The user has not yet confirmed the
  fix in the built app.
- The walk demo held 60 frames per second in Playwright Chromium and WebKit at 1440 × 900 with about 1,250 draw calls
  and 15 skinned avatars. That is not the app's WKWebView and not chibi geometry, so it proves only that the approach is
  not hopeless.
- WKWebView caps `requestAnimationFrame` at 60 frames per second.

### 7.1 Where it must run

- **Platforms, long term:** macOS (WKWebView), Windows (WebView2, which is Chromium) and Linux (WebKitGTK). `PLAN.md`
  names macOS and Windows today; Linux is new with this decision. The Office may not depend on a feature only one of
  the three web views has. Pointer capture is the known risk, so dragging the mouse must always work as a way to turn
  the camera.
- **Minimum device:** 8 GB of RAM, no assumption of a fast graphics card.
- **A shared machine:** the user runs agents, builds, browsers and editors next to ikeTerm. The Office is a view of that
  work, so it must never take the machine from it.

The budget below must hold on the user's own machine (Apple M2, 16 GB RAM, macOS 27.2, 1920 × 1080 display) and on a
device at the minimum, in the built app.

### 7.2 Budget

| Measure                                        | Target                                                |
| ---------------------------------------------- | ----------------------------------------------------- |
| Walk view or free fly, moving, 13 agents       | 60 frames per second, no frame over 33 ms             |
| Walk view, standing still, nothing moving      | no continuous rendering (render on demand, as today)  |
| Overview                                       | no slower than today                                  |
| Entering or leaving walk view, teleport        | no rebuild of the map; under 100 ms before the fade or flight starts |
| Changing ambience                              | no rebuild of the map; under 100 ms                   |
| Changing map                                   | the app stays responsive; a progress state if over 300 ms |
| Draw calls per frame, any map, any ambience    | at most 500                                           |

### 7.3 Being a good neighbour

These limits exist because of the minimum device and the shared machine. The numbers are proposals until the first
sandbox page is measured.

| Measure | Target |
| --- | --- |
| Office not on screen (another view, window hidden or minimised) | no rendering, no animation timers |
| Office on screen, window not focused | on-demand rendering only; no continuous animation |
| Office on screen, nothing moving | under 2% of one CPU core |
| Script work per frame while moving, on the M2 | at most 8 ms, half of a 60 frames-per-second frame |
| Longest single block of the main thread, at any time | 50 ms, including a map change (built in slices) |
| Memory the Office adds to the app's web process | at most 400 MB, with one map in memory at a time |
| Textures | at most 1024 px on a side |

**Quality steps down by itself.** The Office watches its own frame time. When frames run long for more than a second,
whatever the cause (a slow device, software graphics, a build running beside it), it drops quality in this order:
shadows off, device pixel ratio 1, weather particles off, far characters static, animation at 30 frames per second.
It steps back up after frames have been short for a while. It must never drop below 30 frames per second while moving,
and it never asks the user to change a setting to stop lag.

Rules that follow:

- Walk view renders every frame only while the player, the camera or a character is moving.
- Repeated props (desks, chairs, monitors, plants) are instanced or merged per map.
- At most one light casts shadows. Other lights do not.
- Characters far from the player animate at a lower rate.
- Weather uses a fixed, capped number of particles in one draw call.
- Every map, in walk view and free fly, under its heaviest ambience, is measured in WebKit with the existing `PERF=1`
  Playwright spec before it is called done. A map that misses the budget is cut down until it passes, or ships
  overview-only, or does not ship.

### 7.4 Measured on the sandbox page (2026-11-18)

`docs/ui-sandbox/2026-11-18-office-walk-chibi.html`, the current map with 15 characters, sample data, 1440 × 900,
Playwright Chromium and WebKit on the Apple M2. The page is not the Tauri app, so these are stand-ins.

| Measure | Target | Before | After the step 4 work |
| --- | --- | --- | --- |
| Draw calls, walking in a room | 500 | 1,660–1,740 | 250–290 |
| Draw calls, running down the corridor | 500 | 2,230 | 336 |
| Draw calls, free fly over the whole map | 500 | 1,340 | 244–248 |
| Draw calls, overview of the whole map | 500 | 2,300 | 330 |
| Frames per second while moving | 60 | 60 | 60 |
| Worst single frame while moving | 33 ms | 17–32 ms | 17–20 ms; one 47 ms frame in WebKit free fly |
| Script work per frame | 8 ms | 1.8–2.5 ms | 0.9–1.5 ms |
| Standing still | no continuous drawing | | passes |
| Window not focused | on demand only | 30 frames per second | 1 frame per second |
| Entering walk view | under 100 ms, no rebuild | | 19–26 ms the first time, under 1 ms after |
| Longest block of the merge pass | 50 ms | | 7–15 ms (35–105 ms of work in 5–15 slices) |
| Largest texture | 1024 px | 1024 px | 1024 px |
| JS heap (Chromium) | part of 400 MB | | 50–60 MB |

What made the difference: after each build, meshes that never change are merged, with their colours moved into the
vertices (2,272 meshes become 290 draws). Quality levels were checked with the processor slowed 20 times in Chromium:
the Office went from level 0 to 2 by itself and back to 0 at normal speed. At that slowdown it drew 26 frames per
second, so "never below 30" does not hold on a machine that slow.

Not measured: the Tauri app's WKWebView, Windows and Linux, a real 8 GB device, graphics memory, processor share when
idle. Today's rebuild of the world takes 30–43 ms in one block on the M2; that is the app's own code and is not sliced.

## 8. Ambience

Ambience replaces the theme menu. The five costume themes (Gothic, Sweet Lolita, Vampire Night, Cyber-goth, Miko Shrine)
are removed as themes. The Halloween festival reuses the props and night mood of Gothic and Vampire Night. Outfits that
came with a theme move into the skin pool (section 9). Panels, cards and menus always follow the app's own theme.

Ambience has four settings, each independent of the map:

| Setting     | Values (proposal)                                     | What it changes                                                    |
| ----------- | ----------------------------------------------------- | ------------------------------------------------------------------ |
| Season      | spring, summer, autumn, winter                        | plants and trees, what is outside, a few seasonal props            |
| Weather     | clear, cloudy, rain, snow, fog                        | sky, light softness, particles outside, wet or snowy ground outdoors |
| Time of day | morning, noon, late afternoon, night                  | sun angle and colour, lamps and screens on or off, window glow     |
| Festival    | none, Tết, Trung thu, Halloween, Giáng sinh           | one overlay of decorations (lanterns, a tree, banners)             |

- **"Auto" is the default.** It follows the machine's clock and calendar for time of day, season and festival. Weather
  in "Auto" is clear, because the app has no weather source.
- Ambience changes lights, sky, materials and one overlay group. It never moves desks, people or the floor plan.
- Invalid pairs are not offered (snow in summer).

Built into the app on 2026-11-18 (`src/office/ambience.js` decides the values, `applyAmbience` in `scene.js` draws them;
`src/office/ambience.check.ts` checks "Auto"):

- Four dropdowns in the "Giao diện" group (Mùa, Thời tiết, Giờ, Lễ hội), each with "Tự động" first and the value it
  stands for as a hint; the choices are kept in `localStorage` `office.ambience`. The theme menu is hidden and the world
  follows the ikeTerm theme; the five costume themes stay in `THEMES` unused until the Halloween festival takes props
  from them.
- "Auto": morning 05:00–10:00, noon to 15:00, late afternoon to 18:30, night after; spring February–April, summer
  May–July, autumn August–October, winter November–January; Tết from two weeks before to a week after, Trung thu from
  ten days before to the day after (lunar dates from a table, 2025–2032), Halloween 20–31 October, Christmas 10–26
  December. The clock is read again every minute.
- Time of day sets the sun (colour, strength, direction), the sky light, the exposure, the room lamps, the sky behind
  the windows and the sun patches on the loft floor. Weather greys the sky and the windows, softens the sun, and on a
  map with an outdoor area (the yard of the row of rooms) drops rain or snow there, wets or covers the grass, and thickens
  the fog at eye level. A closed hall (the loft) keeps clear air inside. Season recolours the yard trees (blossom in
  spring, orange in autumn, bare in winter) and the grass.
- Each festival puts two pieces in free floor of the lobby, solid to the player: peach and apricot blossom with a red
  lantern (Tết), a star lantern and a string of round lanterns (Trung thu), glowing pumpkins (Halloween), a decorated
  fir and presents (Christmas).
- Measured in Playwright WebKit and Chromium on this machine: a change takes 2 to 24 ms, at most 81 draw calls with
  rain and a festival, and frames stay at 17 ms while rain falls.
- Not yet: seasonal props beyond trees and grass, what is outside the loft's windows by season, Halloween's night mood,
  rain seen through the loft's windows.

## 9. Characters and skins

People are the only look (round 6). Every character (agent, subagent, background session, courier, monitor keeper, the
player) is a Microsoft Rocketbox avatar riding on a hidden chibi rig, so walks, status marks and cards are unchanged.
Desks are raised to a person's height. A seated person acts by the agent's state (typing when running, at ease when
idle, scratching the head when stuck); the clips are listed in Settings › Asset Office.

- **Skin:** one avatar. 26 are in `public/office/people/` today (`OFFICE_PEOPLE`, named in Vietnamese and English).
- **Random and stable (built):** each character's avatar is drawn from a hash of its identity, so it keeps it across
  redraws and restarts.
- **No duplicates on a map (built):** a draw that hits a taken avatar takes the next free one. Only when the characters
  outnumber the avatars does an avatar appear twice.
- **The player** wears the avatar chosen in the PM menu, which the draw never gives to anyone else.
- **More skins (to do):** the pool must hold more avatars than the largest number of characters a map seats. The
  Rocketbox library has many more adult and professional avatars; each costs about 1.7 MB in git. See the build plan.
- Season and festival may later add an accessory (a scarf in winter). They never change a skin.

The chibi styles, outfits and the `?chibi` look stay only as the rigs people ride on and as a quick look for the
software-rendered e2e tests; they are not offered as a choice.

## 10. Order of work

One piece at a time. Each piece ends with something the user can look at and a go or no-go.

1. **This spec:** the user reviews and approves. Done 2026-11-18.
2. **Sandbox: walk view on the current map with chibis.** Done 2026-11-18. A copy of today's Office in `docs/ui-sandbox`, plus the
   player chibi, a PM room, and the demo's controls, camera and collision. Answers: does chibi walking look right, and
   does the current map work at eye level.
3. **Sandbox: free fly, checkpoints, teleport, solid agents** on the same page. Done 2026-11-18.
4. **Measure.** Frame times of steps 2 and 3 in WebKit against section 7. Fix or cut until it passes. Done 2026-11-18
   in the sandbox (section 7.4); the app and the other platforms are still to measure.
5. **Map contract.** Write the contract of section 5.2 against two maps (the current one and the brick loft, both with
   chibis) to prove it fits more than one. Done 2026-11-18 in the sandbox.
6. **Ambience:** the four settings and "Auto". Done 2026-11-18, built straight into the app on both maps (section 8).
7. **Spec update and build plan.** Done 2026-11-18: this revision, and `docs/office-build-plan.md` for the user to
   approve.
8. **Skins.** The random draw without duplicates is built; more avatars are planned (build plan, phase B).
9. **Maps, one by one,** in the order of section 5.1: group 1, then group 2, then group 3 (build plan, phase C).

## 11. To adjust after later rounds

The user accepted three readings and said they will be adjusted after the enhancement rounds (2026-11-18). Where they
stand after round 6:

1. **Mixed styles.** No longer applies: people replaced the chibi styles.
2. **Stable, not re-rolled.** Built: a character keeps its avatar across redraws and app starts (section 9).
3. **Themes.** The theme menu is hidden and ambience replaced it (section 8). The five costume themes are still in the
   code; the build plan proposes deleting them.

Not yet measurable from this machine: Windows (WebView2) and Linux (WebKitGTK) frame times, and a real 8 GB device. The
sandbox pages are measured in Playwright WebKit and Chromium as stand-ins until those builds exist.
