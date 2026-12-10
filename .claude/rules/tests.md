---
paths:
  - "e2e/**"
  - "e2e-real/**"
  - "**/tests.rs"
  - "src/lib/*.check.ts"
---

# Tests

- Engineers write the unit tests and `.check.ts` of their own code; QA writes `e2e/` and `e2e-real/`. Write from the acceptance criteria and the contract, not from the code. A new test must fail without the change.
- Run one spec with one worker (`npx playwright test e2e/<file> -g "<name>" --workers=1`); long runs in the background; stop servers and browsers when done. No loops to "see if it is flaky": a failure under load is re-run once alone, then reported.
- Never change product code to make a test pass; report the failing test.
- `e2e-real/` touches real data: back up `~/.iketerm-dev` first. Any `claude` call in a test uses `--model claude-haiku-5-5`. Never fake a login or a key.
- A test name says what holds, as a sentence.
