---
name: pm-status
description: Report where ikeTerm work stands for the PM: tickets by state, what is blocked, risks, and the next decision the PM must make. Read-only. Use for /pm-status or when the PM asks where things are.
---

# Status

Read only. Start no work from this skill.

Sources: Linear (`node scripts/linear.mjs show IKE-N` for each ticket in play; the board for the rest), `git status --short`, `git log --oneline -8`, and the newest `docs/*-spec.md` the tickets point to.

Report in this order, briefly, in the PM's language:

1. **Needs the PM** — spec questions waiting, results waiting for acceptance, tickets waiting for "ci xanh thì đóng", releases waiting for a request.
2. **Blocked** — ticket, reason, what would unblock it.
3. **In progress** — ticket, state, last milestone (the commit or the last ticket comment).
4. **Done since the last report** — with the commit, and what was and was not verified.
5. **Risks** — red or unverified checks, work uncommitted by another session (list the files, do not touch them), CI failures, a phase whose QA round is still owed.

Quote ticket ids. Say "not checked" for anything you did not read. Do not paste long command output.
