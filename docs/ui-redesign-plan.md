# ikeTerm UI redesign: implementation plan (2026-10-19)

Status: approved by the user ("theo next của bạn", 2026-10-19) with the F1 to F6 defaults and no per-slice commits. S1 to S6 implemented in the working tree, not committed. See `docs/ui-sandbox/README.md` for evidence.
Spec (approved 2026-10-19): `docs/ui-redesign-spec.md`. Preview record: `docs/ui-sandbox/README.md`.
LES route: `planning`. Profile `frontend`. Risk floor R1 (reversible local edits). No R3 action is planned.

## Objective

Ship the approved A+B redesign in six slices. After every slice the app runs, `tsc --noEmit` is clean, and `npx playwright test` is green.

## Non-goals

Rust changes, new dependencies, light theme, Windows, persistence of the Terminal/Agents view, exit codes, a usage line in the sidebar (see Decisions), any change to queue, fan-out, session or shortcut behavior.

## Findings that change the spec

Read from the code on 2026-10-19. Each is a spec statement that does not hold; the plan resolves it and the user confirms or overrides.

| # | Spec says | Code says | Plan resolves |
| --- | --- | --- | --- |
| F1 | Sidebar footer shows usage "from the existing usage hook" | No such hook. `usage_query` runs only inside `UsageView` while it is open, and the first scan of `~/.claude/projects` (369 MB) is untested for speed | Drop the footer usage line. Keep the Usage button. Revisit when usage at the status bar is wanted (it is already on the HANDOFF backlog) |
| F2 | Exited pane shows "Đã thoát, mã N" | `pty-exit:<id>` is emitted with `()` (`pty.rs:123`); no code reaches the UI | Show "Đã thoát" without a code. Exit code needs a Rust change, out of scope |
| F3 | Card actions "Mở, Dừng, Nhắn tiếp" | "Nhắn tiếp" is undefined and equals opening the tab and focusing its terminal | Two actions: **Mở** (select tab, switch to Terminal view, focus terminal) and **Dừng** (existing `stopAgent`, shown for `busy`, `waiting`, `shell`) |
| F4 | Open item: do hidden tabs have a terminal for the card tail? | Every tab's `TerminalView` stays mounted and hidden by CSS (`App.tsx:475`), so `terminals` holds all live tabs | Resolved: read the xterm buffer for any live tab. The tail is empty for an exited tab; show its `topic` |
| F5 | Default sidebar width 268 | `DEFAULT_WIDTH` is 256 and the e2e test asserts 256 twice (`app.spec.ts:696`) | Change the constant to 268 and the two assertions. A width the user already dragged to stays in `localStorage` |
| F6 | Not mentioned | The bottom status bar (`App.tsx:626`) shows repo path, tab count and the busy warning | Include it in slice 4 for spacing. Keep the text `N agent đang chạy (ngưỡng M)` (a test matches it) |

## Test contract (what the suite locks)

The 45 e2e tests find elements by role, label, text, test id and a few class names. These must survive, or the test is updated in the same slice with the reason in the diff:

- `data-testid="agent-line"`: one per tab row in the tree, with text `topic · trạng thái · thời gian`. **The pinned "Cần bạn" cards must not use this test id**, or the order test (`app.spec.ts:593`) counts them twice.
- `data-testid="agent-counter"`: one element whose text is `N cần bạn/ M đang chạy`. Pills are styled with classes and gaps only; no text between the numbers changes.
- `AgentDot`: `role="img"`, `aria-label` equal to the label (`Cần bạn`, `Đang chạy`, `rảnh`, raw value for unknown), shown in the sidebar row and the pane header. Tests use `.first()`.
- Pane: `section` with class `border-amber-500` exactly while a non-active tab waits, and its first child div is the pane header (`app.spec.ts:583,587`).
- `Xem các tab cạnh nhau` button, `Đổi độ rộng thanh bên` separator, repo row button named exactly the repo name, badge text `1 cần bạn` inside `aside`, text `worktree` and the branch name unique in the DOM.
- Strict locators count hidden elements. The Agents board is therefore **mounted only in Agents view**, not hidden by CSS, so tab titles never appear twice by default.
- Deliberate test edits: `activeRow` helper (`app.spec.ts:26`, finds the active row by the class fragment `inset_2px`); sidebar width 256 to 268.

## Slices

Each slice lists owner files, acceptance, and the evidence that proves it. Evidence kinds are kept separate: static (S), e2e (E), visual (V), keyboard/accessibility (K).

### S1. Tokens, type scale, state matrix

- Files: `src/index.css` (add `--state-waiting|busy|shell|error` in `.dark`, map them in `@theme inline`; type and spacing utilities only if Tailwind defaults do not cover them), new `src/components/AgentStatus.tsx` (owns `STATUS_LABEL`, `AgentDot`, `elapsed`, and a pill component), `src/components/Sidebar.tsx` (import from the new module instead of defining them), `src/App.tsx` (import path for `AgentDot`).
- Why a new file: the state matrix is read by four surfaces (tree rows, pinned cards, pane header, board). One owner prevents four copies of the same table. `AgentDot` already is exported from `Sidebar.tsx` and imported by `App.tsx`; moving it is the smallest way to avoid a cycle once `AgentsBoard` imports it.
- Behavior change: busy spinner and unknown-status dot move from amber to the matrix colors (busy green, shell blue). Waiting stays amber and keeps `border-amber-500`.
- Acceptance: all spec matrix rows render the same label, dot shape and motion on every surface. `prefers-reduced-motion` stops spin and pulse (`motion-reduce:animate-none`).
- Evidence: S `tsc`; E full suite unchanged and green; K reduced-motion check in a Chromium emulation run.

### S2. Sidebar

- Files: `src/components/Sidebar.tsx`.
- Work: spacing pass (row `py-2 px-3`, dot to text gap 11px, second line 4px below the title, section label 10.5px with 18px above and 8px below); pinned "Cần bạn" section above the tree: one card per `needsYou` tab across all repos, oldest `since` first, shows title, `repo · branch`, `waitingFor`, elapsed, hidden when none, header count plus the `Cmd+Shift+N` hint; click calls `onSelectTab`. Cards are buttons with an accessible name and **no** `agent-line` test id. Move `＋ Tab` and the Repo button into a footer; keep the jump button entry (opens `JumpDialog` through a new `onJump` prop). `DEFAULT_WIDTH` 268 (F5). Keep the 80px traffic-light inset (still an estimate, see Verification).
- Props added: `onJump`. Nothing removed.
- Acceptance: tree order unchanged (waiting, idle, busy, other); pinned list matches `needsYou` tabs exactly; stop, cancel-queue and close buttons keep their labels.
- Evidence: E suite green with the `activeRow` helper and the width assertions updated, plus new tests: the section appears for a waiting tab and orders by wait time, hides when none, click selects the tab, the order test still passes; V screenshot; K tab order and focus ring on cards.

### S3. Top bar

- Files: `src/components/TopBar.tsx`.
- Work: 48px height, 10px gaps, count pills (keep `agent-counter` text, see Test contract). The Terminal | Agents control is **not** rendered in this slice; it arrives with the board in S5, so no control that does nothing reaches the user.
- Acceptance: all existing top bar buttons keep their `aria-label`.
- Evidence: E suite green; V screenshot.

### S4. Pane header, empty, exit, loading, status bar

- Files: `src/App.tsx` (pane header markup, `Empty` block, footer), `src/components/ui/empty.tsx` only if spacing cannot be set from the call site.
- Work: pane header 42px with dot, title, agent name, status pill, Stop (existing `stopAgent`, same condition as the sidebar), queued chip when `queued[id]`; exited pane shows "Đã thoát" (F2) plus the existing reopen button; empty state with "＋ Tab mới" and "Mở thư mục…" (uses the existing `addTab` and `openRepo`); loading skeleton bars where the app waits on `load_session`; status bar spacing (F6). Pane gap 14px, content padding per spec.
- Acceptance: pane `section` class contract holds; `Mở lại` and `Đóng <title>` labels unchanged.
- Evidence: E suite green plus new tests for stop-in-header, queued chip, exited label; V screenshots of the empty, exited and grid views at 1100px and 1600px wide.

### S5. Agents board

- Files: new `src/components/AgentsBoard.tsx`; `src/lib/terminals.ts` (add `tail(id, n)`: last `n` non-empty lines of the xterm active buffer, same API `stackTrace.ts` already uses); `src/App.tsx` (render the board over `<main>` only when `view === "agents"`, keeping `<main>` mounted so PTYs and terminals stay alive); `src/components/TopBar.tsx` (the Terminal | Agents control with `role="group"` and `aria-pressed` on each button; new `view` state `"terminal" | "agents"` in `App.tsx`, props `view` and `onView`).
- Work: three columns (Cần bạn, Đang chạy including `shell`, Rảnh; any other status goes to Đang chạy with its raw label); tabs of the selected repo, all worktrees, agent tabs only; card = title, `worktree · agent`, elapsed, terminal tail (refreshed every 2 s while the board is open, paused when the window is hidden using the existing `usePoll`), queued chip, **Mở** and **Dừng** (F3); worktree filter in the sidebar is dropped (YAGNI, the card already names the worktree).
- Acceptance: Mở switches to Terminal view with that tab active and focused; Dừng sends Esc through the same function as the sidebar button; board empty state when the repo has no agent tab; view returns to Terminal when the user presses `Cmd+Shift+N` or `Cmd+J` selects a tab (so a selection is never invisible).
- Evidence: E new tests (toggle, columns by status, Mở, Dừng, empty, tail text shown after `emit` of pty output); V screenshots; K keyboard operation of the cards and the segmented control; S `tsc`.

### S6. Dialog and panel spacing pass

- Files: `FanOutDialog`, `JumpDialog`, `NewTaskDialog`, `ParallelDialog`, `CompareDialog`, `SnippetDialog`, `AskPanel`, `ChangesPanel`, `UsageView`, `QuickLaunch`, `SearchBar`. Spacing and type only; no prop, label or behavior change.
- Acceptance: no text-only label changes; the suite stays green without test edits.
- Evidence: E suite green unchanged; V screenshot of each dialog open.

### S7. Close-out

- Files: `docs/ui-sandbox/README.md` (mark option `Implemented`, link the evidence), `HANDOFF.md` (what shipped, what is unverified), `PLAN.md` (one line in the UI section). No other docs.
- Contrast: compute WCAG ratios for the token pairs (foreground, muted, each state color on background, card, sidebar) with a throwaway script in the scratchpad; record the numbers in the README. A pair under 4.5:1 for text under 18px raises the color or the size before acceptance.

## Dependencies and order

S1 first (S2 to S5 import it). S2, S3, S4 are independent of each other after S1. S5 needs S1 only. S6 is independent and goes last so earlier slices set the spacing it copies. S7 last.

## Verification summary

| Kind | Command or method | Slices |
| --- | --- | --- |
| Static | `npx tsc --noEmit` | all |
| E2E | `npx playwright test` (45 tests today, Tauri faked) | all |
| Visual | Playwright script in the scratchpad that loads `e2e/mock.ts` and screenshots each view at 1100px and 1600px wide | S2 to S6 |
| Keyboard and accessibility | Playwright keyboard run plus accessibility snapshot of sidebar, top bar, board | S1, S2, S5 |
| Contrast | scratchpad script | S7 |

Cannot be proven here, so reported as **unverified** until the user runs `npm run tauri dev`: the look and the traffic-light inset inside the real Tauri window, WebGL terminal rendering next to the new borders, Windows, first-scan speed. Do not run `tauri build` (project rule: only when the user says so).

## Risks

- Test selectors depend on markup and class names (see Test contract). Mitigation: edit only the two named places; run the suite after every slice; stop and report if any other test fails instead of rewriting it.
- A pinned card duplicates a row. Mitigation: no `agent-line` id on cards, asserted by the existing order test.
- Terminal tail reads the xterm buffer on a timer for up to 16 tabs. Mitigation: 2 s interval, only while the board is open, 6 lines per card.
- Dense type under the LES 16px baseline: recorded exception; contrast check in S7 is the compensating evidence.
- `HANDOFF.md` records "UI after polish" as never checked in real Tauri; the redesign inherits that gap.

## Rollback

Each slice is a reversible edit to tracked files plus at most one new file. Rollback of a slice is `git revert` of its commit, or `git restore` plus deleting the new file if uncommitted. Commits happen only when the user says "commit" (project rule), so to keep slice-level rollback the plan asks for one decision below.

## Decisions needed from the user

1. Confirm or override F1 to F6 (default: as resolved above).
2. Commit policy: allow one local commit per green slice on a new branch `ui-redesign` (still no push until the user says push). Without it, slices accumulate uncommitted and rollback is manual. Default if no answer: no commits, no branch.

## Approvals

None needed for R1 edits. Push, build, and any change outside this repo need explicit user approval at the time.
