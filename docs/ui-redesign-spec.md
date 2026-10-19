# ikeTerm UI redesign: design spec (2026-10-19)

Status: approved (user, 2026-10-19). Implemented with the changes listed in `docs/ui-redesign-plan.md` (F1 to F6).
Preview record: `docs/ui-sandbox/README.md`. Specimen: `docs/ui-sandbox/2026-10-19-mix-ab-draft-v2.html`. The user approved v1; v2 applies their spacing note and has not been viewed by them yet.
LES routes: `frontend-preview` (done, option A+B `Selected`), `frontend-design`, `specification` (this file), then `planning`. Profile `frontend`, risk R1 (reversible local edits, no external effect).

## Direction

Keep the Deck-style shell (tree sidebar, breadcrumb top bar, rounded pane grid) and make "which agent needs me" the first thing on every screen. Add an Agents view that shows all agents of the selected repo as a board by state. Add breathing room everywhere: the user's review note says text sits too close together.

Mix chosen: option A (frame) plus option B (attention queue and board). Options C to F are not pursued.

## Scope

In:
- Visual layer of the whole app: tokens, spacing, type scale, status system, sidebar, top bar, pane header, empty/exit/loading states, dialogs.
- One new view: Agents board, switched from the top bar.
- A pinned "Cần bạn" section at the top of the sidebar.

Out (unchanged): Rust commands, PTY, session, usage, fan-out and queue logic, keyboard shortcuts, `config.json`, light theme (dark only per `PLAN.md`), Windows, any new dependency, any new motion library.

## Layout and components

Stack: Tauri 2, React 19, Tailwind v4, shadcn radix-nova primitives in `src/components/ui/`, lucide icons, Geist, xterm.js. Reuse primitives; do not add replacements.

1. **Sidebar** (`Sidebar.tsx`, 268px).
   - Jump button (opens `JumpDialog`, `Cmd+J`).
   - "Cần bạn" section: one card per tab with `needsYou`, ordered oldest wait first. Shows title, `repo · branch`, `waitingFor`, time. Hidden when empty. Header shows count and the `Cmd+Shift+N` hint. Clicking selects the tab.
   - Repo tree as today (repo, worktree, tab). Tab rows are two lines: title, then `agent · state · time`. Existing sort order (cần bạn, rảnh, đang chạy, rest) stays.
   - Footer: usage line and bar (data from the existing usage hook), `＋ Tab`, settings.
2. **Top bar** (`TopBar.tsx`, 48px): breadcrumb; two count pills ("N cần bạn", "N đang chạy"); segmented control **Terminal | Agents**; existing icon buttons; "Hỏi Claude".
3. **Pane header** (`App.tsx` pane markup, 42px): status dot or spinner, title, agent name, status pill, Stop button when `busy`, `waiting`, or `shell` (existing behavior), queued-prompt chip when a prompt waits.
4. **Agents view** (new `AgentsBoard.tsx`): three columns, Cần bạn, Đang chạy (includes `shell` with "Đang chờ lệnh nền"), Rảnh. Card: title, `worktree · agent`, time in state, last lines of the terminal, actions (Mở, Dừng, Nhắn tiếp). Clicking a card switches to Terminal view with that tab active. Scope: tabs of the selected repo, all worktrees; a worktree filter in the sidebar.
5. **State matrix** (all surfaces use the same table):

| State | Dot | Label | Motion |
| --- | --- | --- | --- |
| waiting | amber | Cần bạn + `waitingFor` | soft pulse |
| busy | green spinner | Đang chạy | spin |
| shell | blue | Đang chờ lệnh nền | none |
| idle | gray | Rảnh | none |
| exited | red | Đã thoát, mã N | none |
| worktree dir missing | dashed ring | Thư mục mất | none |
| unknown status | hollow ring | the raw value | none |

   Color never carries state alone: dot shape or motion and a text label are always present. Pulse and spin stop under `prefers-reduced-motion`.
6. **Empty, exit, loading**: empty main area with "＋ Tab mới" and "Mở thư mục…"; exited pane shows the exit code and the existing reopen button; loading uses skeleton bars.

## Tokens and spacing

- Keep the existing dark tokens in `src/index.css`. Add `--state-waiting`, `--state-busy`, `--state-shell`, `--state-error` (amber, green, blue, red as in the specimen). Do not edit the unused light block.
- Type scale: 15 title, 13 body and tab title, 11.5 secondary line, 10.5 uppercase section label with 0.07em tracking, 12.5 terminal-adjacent mono. This is below the LES 16px body baseline on purpose: ikeTerm is an information-dense tool. Recorded exception, accepted by the user on 2026-10-19.
- Spacing (the user's "text sticks together" note): 4px grid; body line-height 1.5; sidebar row padding 9px by 12px with 11px gap between dot and text; second line sits 4px below the title; section headers have 18px above and 8px below; top bar 48px with 10px gaps; pane header 42px; pane gap 14px; card padding 15px; terminal content padding 16px by 18px; terminal snippet inside a card gets 12px above it.
- Radii: 7 buttons, 8 rows, 12 panes and cards. Borders white at 9%. Focus ring indigo.

## Data and behavior

- No Rust change. All state comes from `useAgents` (`status`, `waitingFor`, `since`), `Tab` (`topic`, `exited`), and existing worktree hooks.
- The attention list is derived: `tabs.filter(needsYou)` sorted by `since`.
- The Agents view needs the last lines of each terminal. Source: the `terminals` map in `src/lib/terminals.ts` (xterm buffer). Open item: verify that a terminal exists for tabs that are not currently visible (see `visible` in `App.tsx`). If it does not, the card shows `topic` instead of terminal lines and the plan records that.
- The view mode (Terminal or Agents) is UI state in `App.tsx`, not persisted across restarts at first.

## Verification plan

- Static: `tsc --noEmit` clean.
- Integrated: `npx playwright test` keeps all 45 tests green. Selectors tied to old markup are updated in the same change. New e2e tests: attention section appears, orders, and hides; Terminal/Agents toggle; card click opens the tab; each state in the matrix renders its label.
- Visual evidence (separate from the above): rendered screenshots of the real React app for views Terminal, Agents, empty, and exited, at the minimum and a wide window width.
- Keyboard and accessibility evidence (separate): tab order, focus ring, `aria-pressed` on the segmented control, accessible names for dot-only controls, reduced-motion behavior.
- Not provable here and reported as unverified until the user runs it: the look inside the real Tauri window (vibrancy is not used; traffic-light inset on the sidebar is still an estimate), Windows.
- Contrast ratios: not measured yet. Measure token pairs before acceptance.

## Risks

- Large markup change breaks e2e selectors. Mitigation: slice the work (below), run the suite after each slice.
- Terminal tail on cards depends on mounted terminals (open item above).
- The dense type scale may fail contrast or size checks. Mitigation: measure, and raise the secondary line to 12px if needed.
- A `Cần bạn` section and the existing sort duplicate information. Accepted: the pinned section is the queue, the tree is the map.

## Suggested slices (for the plan)

1. Tokens, type scale, spacing, state matrix component.
2. Sidebar: pinned attention section, two-line rows, footer.
3. Top bar: pills, segmented control.
4. Pane header and empty, exit, loading states.
5. Agents board.
6. Dialog spacing pass (`FanOutDialog`, `JumpDialog`, `NewTaskDialog`, `ParallelDialog`, `CompareDialog`, `SnippetDialog`, `AskPanel`, `ChangesPanel`, `UsageView`).

Each slice leaves the app working and the suite green.
