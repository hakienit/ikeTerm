---
name: ui-screen
description: Build or change an ikeTerm panel, dialog or view from the design system, with pure logic in src/lib, i18n, all states and keyboard use. Use for any UI task.
---

# UI work

1. **Preview first when asked.** A mock-up or comparison is one dated HTML page in `docs/ui-sandbox/`, added to its README. Do not wait for layout approval; the design system is the gate. When asked to build, build in the app.
2. **Compose from the system.** `src/components/ui/` (Button, Dialog, Select, Field, Table, Badge, Segmented ...) and tokens in `src/index.css`. Icons: `lucide-react`. Dark only. If a needed component is missing, add it to `src/components/ui/` in the same style, not inline.
3. **Logic out of the component.** Decisions, parsing and formatting go in a pure `src/lib/<name>.ts` (no Tauri import) with `src/lib/<name>.check.ts` run by node. The component wires state and calls.
4. **Wording.** Vietnamese in code through `tr(...)`; English in `src/lib/en.ts`. Iketerm's own words; no competitor names, labels or icons.
5. **States.** Loading, empty, error, "host not ready" or offline, and long content. A destructive action asks to confirm and names what is lost.
6. **Keyboard.** Every action reachable by keyboard; focus returns where it came from after a dialog. Shortcuts follow the platform (Cmd on macOS, Ctrl elsewhere).
7. **Cost.** No polling loop faster than needed; a list with many rows is virtualised or capped.

## Run

`npx tsc --noEmit`, the one related `.check.ts`, prettier on the files you touched (read the exit code through `rtk proxy`). For a screenshot, the one capture spec that covers the screen.
