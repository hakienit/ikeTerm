---
paths:
  - "src/**"
  - "index.html"
---

# Frontend (src)

- Dark only. Build from `src/components/ui/` and the tokens in `src/index.css`; icons from `lucide-react`. No one-off colour, radius or font.
- Logic lives in a pure `src/lib/<name>.ts` (no Tauri import) with a `src/lib/<name>.check.ts` that node runs; a new check is added to the `check` script in `package.json`.
- User-facing text is Vietnamese in the code through `tr(...)`, English in `src/lib/en.ts`. ikeTerm's own words: no competitor name, label or icon.
- Handle loading, empty, error and "host not ready" states; every action works by keyboard; shortcuts follow the platform.
- Previews and mock-ups are drafted in `docs/ui-sandbox/` first (listed in its README), unless the PM asks to build in the app.
- Check: `npx tsc --noEmit`, the one related `.check.ts`, prettier through `rtk proxy` (plain `rtk` hides the warning).
