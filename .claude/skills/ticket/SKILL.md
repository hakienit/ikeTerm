---
name: ticket
description: Open, update or close the Linear ticket of an ikeTerm step with node scripts/linear.mjs. Use at the start of every step, at milestones, and when work is verified.
---

# Linear ticket (team IKE, project "ikeTerm DEV")

Every step has a ticket before work starts: cleanup, each phase, each W-package. Use the script; never print or store the key (it reads the key from the Keychain item the app keeps, else `LINEAR_API_KEY`, else `~/.zshrc`).

```
node scripts/linear.mjs create "<title>" "<PM's words + goal>" [Feature|Improvement|Bug] [parent IKE-N]   # starts In Progress
node scripts/linear.mjs comment IKE-N "<milestone: spec written, built, checks run>"
node scripts/linear.mjs state IKE-N review|done|todo|canceled
node scripts/linear.mjs show IKE-N
```

- Put the ticket id in the commit message: `IKE-N: <what changed>`.
- A W-package ticket is a child of its phase epic: pass the epic as the last argument of `create`.
- Move to `review` when pushed and CI is running. Set `done` only after the PM says so ("ci xanh thì đóng"), with a closing comment: the commit, what was verified, what was not.
- A phase has one QA ticket, a child of the epic.
- Titles are plain English, one line. Descriptions quote the PM's words verbatim.
