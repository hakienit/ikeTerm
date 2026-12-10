---
name: learn
description: Turn a repeated finding, failed check or repeated procedure into a rule, skill line or check, so the ikeTerm team improves. Use after a ticket when something happened twice, or for /learn.
---

# Learn

Trigger: the same review finding, failed check or manual procedure showed up twice (look across the last few tickets and `git log`).

1. State the pattern in one line and cite the two cases (ticket ids, commits).
2. Pick the cheapest durable fix, in this order: a **check** that fails when it happens (`.check.ts`, a Rust test, a clippy rule); a **line in an existing skill**; a **rule** in `CLAUDE.md`; a **new skill** (only when a whole procedure repeats; under 6000 characters); a **new agent** (only when a kind of work has no owner).
3. Make the change through a ticket and a commit, like code. If the source is outside the repo (a published skill, a blog), `security-reviewer` reads it first.
4. Say what the change should prevent and how the next ticket will show whether it did.

Do not add a skill for something done once. Do not copy a competitor's text or names.
