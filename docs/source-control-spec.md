# Source Control Panel: Complete Specification

**Date:** 2026-11-27  
**Status:** Specification — ready for phased implementation  
**Scope:** ikeTerm's Changes panel redesign

---

## Current State Inventory

### Exists (Fully Implemented)

| Feature | Implementation | Notes |
|---------|-----------------|-------|
| **Stage/Unstage Files** | Per-file staging via git stage/unstage | Buttons show on hover; whole-file operations |
| **Stage Hunk** | Per-hunk staging in diff view | Only from one-column diff; hunk index by `@@` line count |
| **Discard File** | Delete untracked or restore tracked to HEAD | Confirmation required; cannot be undone |
| **Commit** | Message box + staged file count + commit button | Commit hooks run; short hash returned |
| **Push** | Current branch push to origin | Auto-tracks upstream on first push |
| **Fetch** | Update remote branches | No local changes |
| **Pull** | Fast-forward only (no merge/rebase) | Fails if needs merge |
| **Merge** | Merge one local branch into current | Conflicts stay open for manual fix |
| **Merge Abort** | Cancel an in-progress merge | Confirmation required |
| **Switch Branch** | Dropdown list of local branches | Cannot switch if uncommitted work would be lost |
| **Files View (Sources)** | Tree of all repo files | Filtered by name search (first 300 matches) |
| **Changes View** | Grouped: Staged + Unstaged (each with count) | Shows status code (M/A/D/R/U/?) |
| **File Tabs** | Open multiple files; click to switch | File status badge on each tab |
| **Source View** | Full file text with syntax highlighting | Line numbers, change marks (add/mod/del gutter) |
| **Diff View** | Unified diff (one-column default) | Side-by-side toggle; ignore-whitespace toggle |
| **Comments on Diff** | Click lines to add review notes | Sends to Claude tab as batch prompt |
| **Apply to Worktree** | Copy one file's changes to another worktree | No commit; untracked files included |
| **Rename Branch** | Local branch rename (unpushed only) | Conflict avoidance (names get -2, -3 suffix) |
| **Worktree Integration** | Specific to current worktree path | Multiple worktrees supported |

### Partial (Missing Critical Parts)

| Feature | Current | Gap | Priority |
|---------|---------|-----|----------|
| **History/Log** | None | No commit graph, search, filter | High |
| **Rebase** | None | No interactive rebase, rebase-continue, abort | Medium |
| **Stash** | Hidden in discard workflow | No stash list, apply, pop, drop UIs | High |
| **File History** | None | No per-file commits, blame, annotations | Medium |
| **Conflict UI** | Merge stays open but no conflict helper | No inline conflict markers, theirs/mine/both buttons | High |
| **Worktree Prune** | Exists in git backend (`worktree_remove`) | Not wired to UI | Medium |
| **Remote Branch Delete** | None | No remote branch management UI | Low |
| **Branch Create** | Exists via worktree creation | Standalone branch create button missing | Medium |
| **Tag** | None | No tag list, create, delete | Low |
| **Ahead/Behind** | Fetched in git backend (`git_branches`) | Not displayed in UI; sync state unknown to user | High |
| **Worktree Health** | Backend tracks dirty/unpushed state | Not shown in Changes panel | Medium |
| **Commit Amend** | None | No amend-last-commit UI | Medium |
| **Sign-off** | None | No "Add my sign-off" checkbox | Low |
| **Large File Handling** | Source capped at 1MB, diff at 200KB | No LFS integration, no indicator to user | Low |

### Not in Scope (Design Choice)

| Feature | Reason |
|---------|--------|
| Cherry-pick | Advanced workflow; consider if LES Branching patterns need it |
| Squash/Reorder Commits | Rewrites history; risky without full workflow context |
| Bisect | Debugging workflow; separate from daily changes |
| Submodules | Not part of ikeTerm's supported repo types |
| Partial Staging (by line) | Line-by-line is UI-heavy; hunk staging covers most cases |
| Searchable Commit Log | Phase 2+; indexed search can come later |
| Coauthored Commits | Nice-to-have; sign-off is higher priority |

---

## Proposed Phased Implementation

### Phase 1: MVP—Core Source Control UX (High Priority)

**Goal:** Complete the broken user flows. Users see exact sync state and can manage common tasks.

#### 1.1 Display Sync State
- Show current branch name, track HEAD detached state
- Display ahead/behind counts (if upstream tracked)
- Fetch/Pull buttons with sync status indicator
- Color indicator: in-sync (gray), ahead (blue), behind (orange), diverged (red)
- **Backend:** Already fetches in `git_branches`; expose `Branches.ahead`/`behind` in UI
- **Acceptance:** Branch bar shows "main • ↑3 ↓1" when ahead 3, behind 1

#### 1.2 Stash in UI
- **Stash List:** Show git stash entries with index, message snippet, date
- **Stash Actions:** Apply (put back unstaged), Pop (apply + drop), Drop, Show Diff
- **UI Placement:** New tab "Stash" in Changes view, or bottom section in Changes
- **Backend Calls Needed:**
  - `git_stash_list` → returns `{index, message, date}`
  - `git_stash_apply`, `git_stash_pop`, `git_stash_drop`
  - `git_stash_show` → diff of a stash entry
- **Acceptance:** User can stash current work, switch branches, apply stash on another; no data loss

#### 1.3 Conflict Resolution Helper
- When merge has conflicts: show conflicted files in a "Conflicts" section at top of Changes list
- Display conflict markers inline (<<<, ===, >>>) or as a visual 3-way merge UI (simple version: left/right/merged buttons per conflict block)
- **Simple path (MVP):** Just highlight conflicted files; user edits them in source view, stages, commits
- **Full path (Phase 2):** 3-way merge UI with "Use ours / Use theirs / Both" buttons per conflict block
- **Backend:** Conflicts already detected (`status === 'U'`); no new git calls
- **Acceptance:** User can resolve a conflicted file and complete merge without leaving the panel

#### 1.4 Ahead/Behind Sync Status
- Backend already computes this in `git_branches`
- Display in branch bar: "main • ↑2 ↓0" (or just "✓ in sync" if 0,0)
- **Acceptance:** User knows whether a pull/push is needed before clicking

### Phase 2: History & File Context (Medium Priority)

**Goal:** Let users explore why a file changed and understand project history.

#### 2.1 Commit History (Log Graph)
- **View:** New "History" or "Log" tab in the Changes panel
- **Display:**
  - Commit graph (ASCII tree if simple; full canvas graph if full)
  - Each commit: hash (short), message, author, date, branch tags
  - Filterable: by author, date range, path
  - Searchable: by commit message, hash
- **Click Actions:** View commit diff, cherry-pick message
- **Backend Calls:**
  - `git_log` → returns `[{hash, message, author, date, parents, refs}]`
  - `git_show <commit>` → full commit text
  - `git_log --follow <file>` → history of one file
- **Acceptance:** User can find the commit that broke the build and read why

#### 2.2 File History / Blame
- **Per-file history:** Show all commits that touched this file, with line blame annotations
- **UI:** Source view has optional "Blame" column showing commit hash + author + date per line
- **Hover:** Show full commit message
- **Backend Calls:**
  - `git_blame <file>` → per-line commit info
  - `git_log --follow -p <file>` → historical diffs
- **Acceptance:** User can see who last edited a line and why

#### 2.3 Compare Branches
- **UI:** Dropdown to pick two branches/tags/commits; show diff summary (files changed, +/- lines)
- **Drill down:** Click a file to see its diff
- **Backend:** `git_diff <ref1> <ref2> --stat` and per-file diffs
- **Acceptance:** User can review feature branch changes before merge

### Phase 3: Advanced Workflows (Lower Priority)

#### 3.1 Rebase UI
- **Interactive Rebase:** Reorder, squash, fixup commits in a GUI
- **Rebase Continue/Abort:** Handle mid-rebase state, show conflicts, resume
- **Backend:** `git_rebase`, handle REBASE_HEAD state, `git_rebase --continue`, `git_rebase --abort`
- **Acceptance:** User can clean up local history before pushing

#### 3.2 Branch Management
- **Create Branch:** Standalone "New Branch" button (from current HEAD or pick base)
- **Remote Tracking:** Create local branch from remote; track upstream
- **Delete:** Local and remote branch deletion with confirmation
- **Rename:** Already have; expose more visibly
- **Backend:** `git_branch <name>`, `git_branch -D <name>`, `git_push origin :<branch>` (delete remote)
- **Acceptance:** User can organize and clean up branches without shell

#### 3.3 Tags
- **List:** Show all tags with their commits
- **Create:** Lightweight or annotated tag with message
- **Delete:** Local and remote
- **Checkout:** View tag's state (read-only or in a detached HEAD)
- **Acceptance:** User can mark releases and reference them in UI

### Phase 4: Quality of Life (Nice-to-Have)

#### 4.1 Commit Enhancements
- **Amend Last Commit:** "Amend" toggle + option to restamp author
- **Sign-off:** Checkbox to append sign-off trailer to message
- **Co-authored:** Add co-author email(s) to commit trailers

#### 4.2 Worktree Health Display
- Show dirty/unpushed status of **other** worktrees in a sidebar summary
- Linked quick-open to switch to a specific worktree
- **Acceptance:** User can see at a glance which branches have pending work

#### 4.3 Keyboard Shortcuts & Commands
- Cmd+K / Ctrl+K to open source control command palette
- Quick shortcuts: `c` commit, `p` push, `s` stage, etc.
- **Acceptance:** Power users can work faster

---

## Design Principles

1. **Worktree-Centric:** Every operation assumes the current worktree; all state is worktree-local
2. **Explicit Over Hidden:** No auto-pushes; every destructive action needs confirmation
3. **Progressive Disclosure:** Show basics by default; expand for advanced use
4. **Status Always Visible:** Branch, sync state, merge/rebase state shown at top in a 1-line bar
5. **File-Level Actions:** All file operations (stage, discard, diff, comments) work per-file or per-hunk
6. **Keyboard-Friendly:** All buttons should have keyboard shortcuts; panels should be tab-navigable

---

## File Icon System

### Current Implementation
- 8 icon types via lucide-react: code, json, text, image, config, shell, style, web
- File extension → icon type + display color (from language color palette)
- Example: `.ts` → blue code icon, `.py` → cyan code icon

### Recommendation for Improvement

**Option A: Expand lucide-react with per-language icons (Recommended)**
- Lucide has 2500+ icons; map more languages to custom icons
- Example: `ts` → "file-code" (generic), or add lucide's "typescript" if it exists
- Benefit: Consistent with app's current design system; no new dependency
- Cost: Manual mapping table; not language-specific

**Option B: Use Feather Icons (Alternative)**
- Feather is simpler (450 icons); also minimal footprint
- Good for a minimal file browser
- Benefit: Cleaner; lighter than lucide
- Cost: Slight theme/style adjustment

**Option C: Use an Open-Source File Icon Theme (Third-party)**
- Example: vscode-icons (open source) or Atom's file-icons
- Benefit: Industry-standard language-specific icons (python icon, go icon, rust gearwheel, etc)
- Cost: Adds a dependency; must check license (usually MIT)

**Recommendation for ikeTerm:**
- **Go with Option A (Lucide Expansion):** Extend the BY_EXT mapping in `/lib/sources.ts`
- Add more granular icon types: "typescript", "python", "rust", "markdown", "docker", "git"
- Keep the color palette—it already works well
- Example new types in ICON: `typescript: FileCode` (or look for a lucide icon for TS)
- **License:** Lucide is MIT; safe to expand
- **Implementation:** 30 min to map 20+ common languages to better icons

---

## Git Commands Needed (Backend Checklist)

| Command | File | Status | Note |
|---------|------|--------|------|
| `git_stash_list` | worktrees.rs | Missing | Returns stash entries with message/date |
| `git_stash_apply`, `pop`, `drop` | worktrees.rs | Missing | Stash management |
| `git_stash_show` | diff.rs | Missing | Diff of a stash entry |
| `git_log` | — | Missing | Commit history with graph |
| `git_blame` | diff.rs | Missing | Per-line commit info |
| `git_rebase`, `git_rebase_continue`, `git_rebase_abort` | worktrees.rs | Missing | Rebase workflow |
| `git_branch <name>` | worktrees.rs | Partial | Create branch; rename exists |
| `git_branch -D <name>` | worktrees.rs | Missing | Delete local branch |
| `git_push origin :<branch>` | commit.rs | Missing | Delete remote branch |
| `git_tag`, `git_tag -d`, `git_push origin <tag>` | — | Missing | Tag management |
| `git_diff <ref1> <ref2>` | diff.rs | Partial | Compare branches |

---

## Acceptance Criteria by Phase

### Phase 1 (MVP)
- [ ] Branch bar shows ahead/behind count with color indicator
- [ ] Stash list visible; user can apply/pop/drop entries
- [ ] Conflicted files highlighted in Changes view; merge can be completed without shell
- [ ] All existing features (stage, commit, push) still work
- [ ] File icons render correctly on all platforms

### Phase 2
- [ ] Commit history tab shows last 50 commits with message, author, date
- [ ] File history shows blame per line in source view
- [ ] User can compare two branches and see diff summary

### Phase 3
- [ ] Interactive rebase UI; reorder/squash commits
- [ ] Branch create/delete UI
- [ ] Tag list and create UI

### Phase 4
- [ ] Amend last commit + sign-off options
- [ ] Other worktrees' dirty/unpushed state visible
- [ ] Keyboard shortcuts for commit, push, stage

---

## Scope Reality Check

- **Time Est:** MVP Phase 1 = 2–3 days. Phase 2 = 2 days. Phase 3–4 = backlog
- **Risk:** Conflict resolution UI needs careful UX design; test on merge-heavy projects
- **Tech Debt:** Current icon system works; don't overhaul unless icons fail on new languages
- **User Impact:** MVP completes core workflows; Phases 2+ are "nice-to-have" improvements

---

## Open Questions for User Decision

1. **Conflict Resolution:** Simple (highlight + edit in source) or full 3-way merge UI?
2. **Stash Location:** New "Stash" tab or expand "Changes" view?
3. **History View:** ASCII graph (simple, fast) or canvas graph (fancy, slower)?
4. **File Icons:** Expand lucide (Option A) or switch to vscode-icons (Option C)?
5. **Rebase Priority:** Critical or future? (Most ikeTerm users might not rebase often)
6. **Remote Management:** When, if ever? (Some users never interact with remotes in UI)

## Decisions (2026-11-27, approved by the user)

These answer the open questions above and override them where they differ.

1. **Conflicts: all three levels.** (a) List conflicted files with Take mine / Take theirs / Open to edit, plus Finish merge and Abort merge. (b) A three-column merge view (mine / result / theirs) that accepts or rejects each hunk. (c) An "Ask Claude to resolve" button that sends the conflicted file list to the worktree's Claude tab.
2. **Stash: a collapsible "Stash (n)" group inside the Changes tab**, each entry with Apply / Pop / Drop. No separate tab.
3. **History: a compact SVG graph.** A narrow lane column left of each commit, colored by branch, virtual scrolling for big repos.
4. **File icons: ikeTerm's own set built on lucide.** One stroke width, one size, a color per file kind (ts, rs, json, md, images, config…). No new dependency.
5. **Rebase: a later phase** (phase 3), interactive rebase included there.
6. **Branches: local create / rename / delete now; remote branches later.**
