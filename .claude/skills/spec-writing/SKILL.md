---
name: spec-writing
description: Write or update the spec of one ikeTerm step in docs/, with acceptance criteria a test can check and the open questions for the PM. Use before design, for every ticket and W-package.
---

# Spec for one step

Where: extend the nearest spec in `docs/` (`pN-<name>-spec.md`, `docs/frd/NN-<module>.md`). Start a new `docs/<name>-spec.md` only when no module fits. Write in the language of that file (most are Vietnamese).

## Sections, in this order

1. **Goal** — one or two sentences: what the user can do after, and why now. Quote the PM's words.
2. **Today** — what the app does now, with file paths you read. Say what you did not check.
3. **Stories** — "As a ..., I can ..., so that ...", one line each. Only what this step ships.
4. **Acceptance criteria** — numbered `AC1...`. Each is observable and has one check: a visible text, a returned value, a file on disk, an exit code. Ban "fast", "easy", "works well". Name the platform when it differs.
5. **Out of scope** — what a reader might expect but this step does not do.
6. **Open questions** — each with 2 or 3 concrete options and a recommendation. The EM asks them in Vietnamese.

## Rules

- Reuse before inventing: name the existing module, command or component the step builds on.
- Respect `CLAUDE.md` rules (no push by the app, no API key, three platforms, secrets in Keychain, original wording).
- No design in the spec's criteria: say what, not how. Design goes to the architect.
- An AC that cannot be verified without the real app (login, reboot, Windows) is marked `manual` and listed for the phase QA round.
