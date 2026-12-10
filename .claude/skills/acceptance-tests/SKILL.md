---
name: acceptance-tests
description: Cover a spec's acceptance criteria with tests and run only the checks that cover the change, in a way that is light on the shared machine. Use after the build, and for the phase QA round.
---

# Acceptance tests

1. Read the spec. Make a table: AC number, check, kind (`check.ts`, `cargo test`, Playwright, `e2e-real`, `manual`).
2. Write the missing e2e tests (`e2e/`, `e2e-real/`) from the AC text and the contract, not from the code. Unit tests and `.check.ts` belong to the engineer who wrote the code: a criterion that only a unit test can show, and has none, is a finding for that engineer. Prefer Playwright before `e2e-real`.
3. A new test must fail without the change. Show that when you can (stash the change in a throwaway worktree, never check out old commits in the primary worktree).
4. Run only the tests that cover the change: one spec, `--workers=1`, `-g "<name>"`. Long runs go to the background. No loops "to see if it is flaky": a failure under load is re-run once alone on a quiet machine, then reported.
5. Stop servers and browsers you started.

## Real-app checks

`e2e-real/` and Dev-app manual checks run once per phase (the QA ticket), not per step. Back up `~/.iketerm-dev` first. `real-app-e2e` runs in CI by hand dispatch.

## Report

Coverage table (AC, test, pass or fail), exact failing line, bugs (steps, expected, actual), and an explicit list of what was not run and why. The closing comment of the ticket repeats that list.
