---
name: severity-rubric
description: Rank review and QA findings the same way across ikeTerm agents. Use whenever you report a finding.
---

# Severity

- **Blocking** — fix before commit. Data loss or a lost worktree; a secret leaks; the app pushes, merges or deletes without the user; a crash or hang on a normal path; a platform that does not build or start; an acceptance criterion not met; a security hole.
- **Major** — fix in this ticket unless the PM defers it. Wrong behaviour on a real but less common path; a missing error state; a behaviour with no test; a fix that leaves a sibling caller broken.
- **Minor** — fix if cheap, else list in the ticket. Naming, small duplication, a missing comment, a polish gap against the design system.
- **Note** — information; no action.

Each finding: severity, file and line, what is wrong, the failure it causes (concrete input and result), the fix. A finding without a concrete failure is a Note.

Do not rank by effort. Do not report style the formatter already enforces.
