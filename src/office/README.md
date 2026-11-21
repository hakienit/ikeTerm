# src/office — the Office view

A 3D office where every agent is a person at a desk, with a walk view and a game layer (missions, money, a shop).
`src/components/OfficeView.tsx` mounts it with `mountOffice` from `scene.js` and feeds it the app's data. The plan
and its history are in `docs/office-master-plan.md`.

## Layout

| Path | Owns |
| --- | --- |
| `scene.js` | `mountOffice`: the renderer, the overview camera, shared state, the context, every part's setup in order, the start, the API |
| `scene.d.ts` | the types of `scene.js`'s exports |
| `markup.js` | the HUD and panels' markup |
| `office.css`, `styles/` | their style: `office.css` imports one file per part of the view, in cascade order |
| `i18n.js` | the English strings, keyed by the Vietnamese text |
| `catalog.js` | people, clips, scenery, maps, what lies outside each map, the asset loaders (also used by Settings) |
| `hands.js` | the typing hands (also used by Settings) |
| `ambience.js` | season, weather, time of day and festival as data (`ambience.check.ts` tests it) |
| `util.js` | stateless helpers: HTML escaping, the markdown of replies, numbers, safe localStorage |
| `world/` | building a map: themes, helpers, materials, furniture, props, people and avatars, lobby, Monitor room, outside, ambience, festival |
| `render/` | post-processing, lighting, particles, merged draw calls, the render loop, the overview camera |
| `walk/` | walk view: state and player, collisions, each step, talking and checkpoints, HUD, entering and leaving, input, sound |
| `life/` | agents walking and idling, the couriers, links between people, company events |
| `game/` | incidents, deliveries, the org chart, missions and level, the economy and shop |
| `ui/` | the agent card, picking, pins, the room rail, menus, controls, music, the assign dialog |
| `data/` | turning the app's polled data into the scene's projects and characters |
| `maps/` | one file per map (`company.js`); `drafts/` keeps the maps not shipped |

## How a part is written

A part is `export function setupX(o)`, called once by `mountOffice` in a fixed order. `o` is the Office's context:
each name that parts share is an accessor on it, defined by whoever owns the name (`scene.js`'s
`<office-context>` block, or the part's own `Object.defineProperties(o, …)` at its top). A part reads a name that is
fixed by the time it runs once, at its top (`const { M, G, toon } = o;`), and a name that changes (a `let` such as
`o.world`) through `o` each time, so it always sees the current value.

Rules that keep this working:

- Nothing runs from a setup that needs a part set up after it: the first build and the mode are started at the end of
  `mountOffice`. Work at setup time is limited to making things and registering handlers.
- A name a part gives must be in its `defineProperties`; a name it takes must be given by someone. Stateless helpers go
  in `util.js` and are imported, not passed.
- A local variable is never called `o`.
- Check after moving code: the Office e2e (`e2e/office.spec.ts`, `e2e/office-people.spec.ts`).
