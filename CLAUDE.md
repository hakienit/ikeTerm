# Working on ikeTerm with Claude Code

ikeTerm is a Tauri 2 + React 19 desktop terminal for vibe coding with Claude Code (`PLAN.md` holds the plan and
decisions, `HANDOFF.md` the state of each piece, `docs/` the specs). The owner works as PM: they say what they want,
answer spec questions and accept results. The main Claude Code session is the **Engineering Manager (EM)**: it turns a
request into a Linear ticket, hands work to the subagents in `.claude/agents/`, integrates and checks their results, and
reports back. Subagents cannot start subagents, so all coordination goes through the EM.

This team replaced LES in this repository (IKE-294). It is ikeTerm's own, tracked in git, and grows with the app.

## Team

| Agent | Owns (may edit) | Use for |
| ----- | --------------- | ------- |
| `product-analyst` | `docs/*-spec.md`, `docs/frd/` | A step's goal, user stories, acceptance criteria, out of scope, the questions for the PM |
| `solution-architect` | `PLAN.md`, `docs/*-spec.md` (design parts) | Impact analysis, design, task split by owner, risks |
| `rust-engineer` | `src-tauri/` (with its own unit tests and `tests.rs`) | Tauri commands, host (`src-tauri/src/host*`), PTY, git, runtime adapters, library, storage |
| `frontend-engineer` | `src/`, `index.html` (with the `.check.ts` of its own libs) | Panels, dialogs, hooks, pure libs in `src/lib/` and `src/components/ui/` |
| `qa-engineer` | `e2e/`, `e2e-real/` (and a failing repro test in any test file during `bug-repro`, when no engineer is editing it) | Acceptance and e2e tests from the criteria, running the related checks, bug reproduction |
| `security-reviewer` | nothing (read-only) | Review of secrets, Keychain, host grants and auth, remote hosts, sandbox, anything that runs commands |
| `code-reviewer` | nothing (read-only) | Review of correctness, simplicity, missing tests, platform assumptions |

Two agents never edit the same file at the same time. If a task crosses owners, the EM splits it. Docs outside the
folders above, `README*.md`, `HANDOFF.md`, `.github/` and `scripts/` are the EM's.

**Skills** are procedures in `.claude/skills/` (each under 6000 characters: ikeTerm's own Library embeds at most that much
into a step). Agents preload theirs through the `skills:` list of their file. The EM uses these itself: `ticket`,
`push-main`, `pm-status`, `release`, `docs-sync`, `real-app-check`, `learn`.

**Rules** in `.claude/rules/` load only when a file in their `paths` is touched (`rust`, `frontend`, `tests`, `docs`). The
repo-wide rules are the section below.

**Workflows** in `.claude/workflows/` (`feature`, `bugfix`, `review`) run the plan, build, verify and fix steps as one script.
The EM starts one only when the PM asks for a workflow; the spec gate always comes before it.

Models follow the stakes: engineers, analyst and QA on `sonnet`; architect and both reviewers on `opus`.
`node scripts/agents.check.mjs` lints all of this (in `npm run check`).

## Rules that hold in this repository

These come from `PLAN.md` section 6 and from decisions the PM made. A change that breaks one needs the PM's word first.

- The app never pushes, merges or deletes a branch by itself. Worktrees live outside the repo
  (`~/iketerm/workspaces/<repo>/<name>`).
- No API key. Claude runs through the CLI login. When the app starts `claude`, it removes `CLAUDECODE` and
  `CLAUDE_CODE_*` from the environment.
- Tracking uses polling, not file watchers. Keep it cheap: it runs on a laptop beside the user's own sessions.
- Code must work on macOS, Windows and Linux: CI runs all three. No `cfg(target_os)` shortcut without the other
  two paths.
- UI: dark only, shadcn components from `src/components/ui/`, tokens from the design system, icons from `lucide-react`.
  Never invent a one-off style.
- Originality: take the idea from other products, never the expression. No competitor name, label, wording, icon or
  screenshot in the app, drafts or docs. The UI wording is ikeTerm's own, in Vietnamese.
- ikeTerm never writes into another repository's `.claude/`, `.hba-agents/` or LES files, and never types `/team ON`,
  an approval or a push order on the user's behalf.
- Secrets live in the Keychain only. Never print a key or a token, never put one in a log, an event or a fixture.
- Never `git checkout <old sha>` in the primary worktree. Use `git worktree add` for an old commit.
- Versions are `v0.0.N` (1 to 99) until the official release. Never `0.1.0` or `1.0.0` without the PM asking.

## Ticket flow

Every step of work has a Linear ticket (team `IKE`, project "ikeTerm DEV"), created before the work and kept current.
The EM uses `node scripts/linear.mjs` (see the `ticket` skill). The PM's own words are quoted in the ticket.

1. `/ticket <request>`: create the ticket (In Progress), then `product-analyst` writes or updates the spec in `docs/`.
2. **Spec gate.** Before any code, the EM asks the PM the open spec questions in Vietnamese with `AskUserQuestion`,
   one step at a time. Build only after the answers. This holds for every W-package, even when the phase has a spec.
3. `solution-architect` plans and splits (skill `task-split`). Independent work starts together in one message.
4. Engineers build; `qa-engineer` writes tests from the acceptance criteria at the same time. UI previews are drafted in
   `docs/ui-sandbox/` (listed in its README), never in the app first. The design system is the only layout gate.
5. Verify with the checks that cover the change, not the whole suite (skill `acceptance-tests`). Run long checks in the
   background. `security-reviewer` runs when the architect flags it; `code-reviewer` runs on every change.
6. `/push-main`: commit on `main` and push once the related checks are green. The ticket id is in the commit message. The
   closing comment lists what was verified and what was not. Closing the ticket waits for the PM's word ("ci xanh thì
   đóng"); a release or closing an epic needs an explicit request.
7. One QA round per phase, at its end (skill `real-app-check`): independent acceptance check, manual checks in the Dev
   app, the `real-app-e2e` run. It has its own ticket. A bug ticket starts with `bug-repro`; a release is `release`, only on request.

The EM consults the advisor before a design, before a commit and before closing a ticket.

## Checks (run only what covers the change)

| Change | Check |
| ------ | ----- |
| TypeScript | `npx tsc --noEmit`, then the one `.check.ts` of the lib you touched: `node --experimental-strip-types src/lib/<name>.check.ts` |
| One UI flow | `E2E_PORT=<free port> npx playwright test e2e/<file> -g "<name>" --workers=1` (without `E2E_PORT` it takes any server on 1420, maybe that of another checkout) |
| Rust | `scripts/rust-test.sh --lib <name>`; `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` |
| Host binary | `cargo clippy --manifest-path src-tauri/Cargo.toml --no-default-features --lib --bin iketerm-host -- -D warnings` |
| Format | `npx prettier --check <files>` read through `rtk proxy` (plain `rtk` hides the warning); `npm run lint` |
| Agent set | `node scripts/agents.check.mjs` (agents, skills, rules, workflows, team table) |
| Docs | `node scripts/frd.mjs --check`; `node --experimental-strip-types scripts/design.mjs --check` (skill `docs-sync`) |
| Real app | `APP_BINARY_PATH=<debug binary> npx mocha --no-config --node-option experimental-strip-types --timeout 180000 --exit e2e-real/<file>.spec.ts` (without `--no-config` it runs every spec); Dev app for manual checks (`npm run dev:relaunch`); back up `~/.iketerm-dev` first (skill `real-app-check`) |

Say which suites were not run. `npm run check` and the full e2e run belong to CI.

Waiting for a long check: one background call and its completion notice, or an end marker in the log (`test=0`) with a deadline.
Never `while pgrep -f '<script>'`: the waiting shells carry that text themselves, match each other and never end. End your own processes by
their pid, never with `pkill` or `killall`: a text or a name also matches the user's. Before
reporting, an agent ends its waiters and servers and removes its own scratch worktrees and cross-target build output.

## How this team grows

- A procedure the EM or an agent does the same way twice becomes a skill (`/learn`). A finding or a failed check that
  shows up twice goes through a retro first: the fix is a rule, a skill line or a check, not only a patch.
- A new agent is added when a kind of work has no owner, not before. Same for workflows (`.claude/workflows/*.js`
  with an `export const meta`, which ikeTerm's Library lists).
- A skill taken from outside passes `security-reviewer` before any agent uses it.
- Every change to `CLAUDE.md`, an agent or a skill has a ticket and a commit, like code.
