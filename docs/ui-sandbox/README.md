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
