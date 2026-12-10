---
name: bug-repro
description: Reproduce an ikeTerm bug with the smallest failing test before any fix, find the root cause, and hand the owner a precise brief. Use for every bug ticket.
---

# Bug reproduction

1. **Read the report.** Steps, expected, actual, platform, app version (Dev or release). If something is missing and cannot be found in the repo, the EM asks the PM; do not guess.
2. **Pick the cheapest level that can fail.** A `src/lib/*.check.ts` or a Rust unit test first; one Playwright test in `e2e/` second; `e2e-real/` only for a bug that needs the real host, login or a restart.
3. **Write the smallest test that fails because of the bug,** and run it alone to show the failure (one spec, one worker). Keep the exact failing line. If it passes, the bug is not reproduced: say so, do not weaken the test until it fails.
4. **Root cause.** Trace from the symptom to the first wrong decision, with `file:line`. Grep every caller of the function at fault; a fix in one path that leaves a sibling path broken is a second bug. Fix in the shared place all callers route through.
5. **Name the owner** (`rust-engineer` or `frontend-engineer`) by the files at fault.

## Hand off

Brief to the owner: the failing test (file and name), the analysis with `file:line`, the callers that share the cause, and "keep the test unchanged; do not weaken it". Platform-only bugs name the platform and the code branch that differs.

## Not reproduced

Return `reproduced: false` with what you tried, what differs from the report, and the one question that would unblock it.
