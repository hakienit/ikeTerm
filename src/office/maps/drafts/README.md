# Office map drafts

The Office view ships one map, the company office of the game (`company`, master plan phase D,
draft `docs/ui-sandbox/2026-11-21-office-game-world.html`). The company grows inside it: its level opens rooms.
Every other map lives here as a draft, including the five the app shipped before the game (`garage`, `pods`,
`dept`, `hq`, `tower`, moved on 2026-11-21). The app does not import them, so they are not in the build.

- `*.js`: the map files. `stairs.js` is the switchback stair that several drafts import.
- `thumbs/<id>.webp`: each map's overview, taken from `public/office/maps/`.
- `screenshot-corridor.mjs`: an ad-hoc screenshot script for the corridor map.

The Poly Haven scenery these maps use is still in `public/office/env/` and in `OFFICE_ENV` in `scene.js`.
Settings → Asset Office lists it under "Chưa dùng ở bản đồ nào". `OUTSIDE` in `scene.js` still has each
draft's outside, and a few map-specific branches in `scene.js` remain (for example `rgb` and `neon`).

## Bring a draft back

1. Move `<id>.js` back to `src/office/maps/` and `thumbs/<id>.webp` back to `public/office/maps/`.
   If it imports `./stairs.js`, move `stairs.js` back too.
2. In `src/office/scene.js`, import it and add it to `OFFICE_MAPS`, `OFFICE_MAP_ENV` and `MAPS`.
   Its row for `OFFICE_MAPS` is in git history (before the commit that moved the maps here).
3. Add its id to `MAP_IDS` in `e2e/office-people.spec.ts`, then run that spec with `MAPS=<id>`.
