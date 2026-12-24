---
name: release
description: Publish an ikeTerm version (macOS, Windows, host binaries, latest.json) to the public releases repo with scripts/release.sh. Use only when the PM explicitly asks for a release.
---

# Release

A release is public and cannot be taken back cleanly. Run it only when the PM asks in so many words. Version rule: `v0.0.N`, N from 1 to 99, until the official release. Never `0.1.0` or `1.0.0` unless the PM asks. Installers and `latest.json` go to the public `hakienit/ikeTerm-releases`, never to the code repo `hakienit/ikeTerm`.

## Before

1. Phase QA round done (skill `acceptance-tests`, `real-app-check`); its ticket lists what is unverified. Ask the PM if any of that blocks.
2. Bump `version` in `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` and `package.json` to the same `0.0.N`, and in `src-tauri/Cargo.lock` and `package-lock.json`: the script stops when the checkout changes during the macOS build, so nobody edits or commits here until that build ends. Commit, push to `main` (skill `push-main`).
3. The `ci` run of that exact commit has passed on all three platforms. The script takes `iketerm-host` for macOS, Linux and Windows from that run and refuses without it.
4. Store steps ship together: `node scripts/release-steps.check.mjs` must print `ok`. Two pairs: no release holds store step 29 without step 30 (the PM's rule of 2026-12-12, floor 30), and none holds the `agent_defs` table (V2-1) without the `executions.agent_version` column (V2-2). The check keys on the SQL, not on a step number. Run it before `release.sh`. It is a standalone script (not yet wired into `release.sh`: H6 owns that file).
5. Working tree clean. The updater key is at `~/.tauri/iketerm.key` (or `TAURI_SIGNING_PRIVATE_KEY_PATH`) and has a password: `release.sh` reads it from the login keychain (item `ikeTerm-updater-key`) and stops without it. An agent never reads the key, the item or the password, never prints them and never runs `scripts/updater-key-password.sh`: a wrong or lost password is the owner's step (`docs/h6-release-integrity-spec.md` 8.1, 8.2).
6. macOS signing (IKE-356): the certificate "ikeTerm Local Signing" pinned in `scripts/mac-signing.sha1` is in the login keychain, else `release.sh` stops at once. It also stops with `not published: ...` when the app in the update archive is not signed with it. Never work around either stop, and never make a second certificate: every user would have to grant macOS permissions again. The gate does not read the DMG: after a release, mount it and run `codesign --verify --deep --strict` on its app.

## Run

`bash scripts/release.sh` builds and signs macOS here, builds Windows by the `windows-build` workflow on the pushed commit, writes `latest.json` for the in-app updater, and creates the release. If only macOS was published, `bash scripts/release.sh --add-windows` adds Windows to the same version and commit. It stops when `main` is no longer the commit named in the release notes: then Windows needs a new version. Run it in the background and read the result; it takes a long time.

The Windows build waits for the owner: `windows-build` runs in the GitHub environment `release`. Give the PM the link of the run at once (Review deployments, `release`, Approve and deploy) and say that nothing goes on without it. Its first step signs a probe file: a failure there means that the key and the password in the environment do not match. Before that, read the summary of the `audit` job of the `ci` run (it only reports) and tell the PM of any high or critical finding.

The CI actions are pinned by commit (`node scripts/actions-pinned.mjs`). A newer version is its own commit with its own `ci` run, never part of a release: look the hash up as in the H6 spec, 8.3.

## After

- Open `https://github.com/hakienit/ikeTerm-releases/releases/tag/vN` and check the files: dmg, `.app.tar.gz` and `.sig`, the Windows setup and `.sig`, `latest.json`, three `iketerm-host` files.
- The installed app updates only through `latest.json`; say that the installed copy was not tested unless you did test it.
- Comment on the release ticket with the version, the commit and what was not verified. Closing the ticket waits for the PM.
