---
name: real-app-check
description: Check a change in the real ikeTerm app, not only in tests: Dev app relaunch, e2e-real specs, and the real-app-e2e CI run. Use once per phase at the QA round, and when a bug needs the real host, login or restart.
---

# Real-app check

Tests in `e2e/` run the web layer against mocks. `e2e-real/` and the Dev app run the real app and host. They are heavy and touch real data, so they run once per phase (the QA ticket), not per step.

## Dev app

1. Back up first: copy `~/.iketerm-dev` aside, to a folder whose name does not start with `.iketerm` (for example `~/iketerm-backups/dev-<date>`): the host fence denies every `~/.iketerm*` folder by name and refuses a run when there are too many of them (IKE-335). Real-app tests and the Dev app read and write it.
2. `npm run dev:relaunch` rebuilds "ikeTerm Dev", stops only the old Dev process by its pid (never by name, which could hit the release app or this very session), replaces `/Applications/ikeTerm Dev.app` and opens it. Run it in the background; it builds.
3. Drive the app with `scripts/devbridge.py 'return document.title'` (the control port) or by hand. Never use `pkill` on a name.
4. List what you checked on screen and what you did not.

## e2e-real

Mocha runs `e2e-real/*.spec.ts` (`.mocharc.json`). It needs `APP_BINARY_PATH` set to a debug build with the embedded WebDriver (cargo feature `webdriver`; never in a release). Run one spec: `HOME=$(mktemp -d) APP_BINARY_PATH=<binary> npx mocha --no-config --node-option experimental-strip-types --timeout 180000 --exit e2e-real/<file>.spec.ts`. Without `--no-config` the file is added to the whole set and every spec runs. Never fake an account or key to make a test pass. Any `claude` call in a test uses `--model claude-haiku-5-5`.

## CI

After a push, when the app or host changed, dispatch `real-app-e2e` (macOS, Windows, Linux) with `gh workflow run real-app-e2e.yml` and read the run. It is by hand only.

## Report

For each acceptance criterion marked `manual` or `real`: checked or not, on which platform and build. Unverified items go in the phase QA ticket and the closing comments. Stop servers and apps you started when done.
