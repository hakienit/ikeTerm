---
name: push-main
description: Commit and push a verified ikeTerm change to main, then report CI. Use when the related checks are green.
---

# Push to main

Preconditions: the related checks are green (tsc, prettier, clippy, the related unit and e2e tests), `code-reviewer` has no blocking finding, and the ticket exists.

1. `git status --short`. Another session may be editing other files: stage **explicit paths only** (`git add <path> ...`), never `git add -A` or `.`. Do not stage secrets, `.claude/settings.local.json`, or build output.
2. Commit on `main`, no new branch. Message: `IKE-N: <what changed and why, plain English>`. Add no AI attribution, no co-author line, no "generated with" line.
3. `git push origin main`. Never force push. If the push is rejected, fetch and rebase; if it conflicts, stop and tell the PM.
4. Check CI (`gh run list --limit 3`). Dispatch `real-app-e2e` when the app or host changed. Report the result in a ticket comment.
5. Anything red or unverified in a way that matters: do not push; say what and why.

Not covered: closing a ticket (PM's word), a release, closing an epic (explicit request), any other repo.
