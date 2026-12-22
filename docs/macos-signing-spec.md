# macOS signing with a free self-signed certificate (IKE-356)

Status: design (architect, 2026-12-22). The security review is applied (2026-12-22), and the decisions are in section 7 and in PLAN.md section 6.
Related: `docs/h6-release-integrity-spec.md` (H6) is untracked, and `scripts/release.sh` holds uncommitted H6 edits in the worktree. H6 section 6 keeps
notarization and Developer ID out of scope. This step does not change that.

## 1. Goal

A rebuilt ikeTerm keeps the macOS privacy grants the user gave it. Today each build is linker-signed ad hoc. Its designated requirement (DR) is a cdhash, so a new build is a different app to TCC. The fix is
signing with a long-lived self-signed identity, "ikeTerm Local Signing". The DR then names the bundle id and the certificate, which do
not change between builds.

The PM's choice: a free self-signed certificate, no Apple Developer ID. The advisor chose, on the PM's delegation: ikeTerm Dev first, then
`release.sh` in the same ticket; no release without the PM's word.

Not a goal: Gatekeeper. A downloaded self-signed app is refused by Gatekeeper the same way the ad hoc one is today. Notarization stays out of scope (H6 D13).

## 2. Facts (read in the tree, 2026-12-22)

| Fact | Where |
| ---- | ----- |
| No macOS signing setting anywhere. No entitlements file in `src-tauri/`. | `src-tauri/tauri.conf.json`, `tauri.macos.conf.json`, `tauri.dev.conf.json` |
| Dev build: `VITE_IKETERM_DEV=1 tauri build --debug --bundles app --config src-tauri/tauri.dev.conf.json`, id `vn.ikeha.iketerm.dev`, no updater artifacts | `package.json:16`, `tauri.dev.conf.json` |
| `dev-relaunch.sh` builds, stops the old Dev app by pid, then runs `rm -rf` and `cp -R` into `/Applications/ikeTerm Dev.app`, then opens it | `scripts/dev-relaunch.sh` |
| Release: one `npm run tauri build` run makes the `.app`, the `.dmg`, `ikeTerm.app.tar.gz` and its minisign `.sig`. `latest.json` is made from that `.sig`. HEAD's `release.sh` has 93 lines and no `$security`; `gh release create` is at HEAD:90 (the EM read HEAD). The worktree copy (112 lines) adds H6's keychain read and the stand-in `release.check.sh`, both uncommitted. | `scripts/release.sh` |
| Tauri CLI 2.12.2: `bundle.macOS.signingIdentity`, `entitlements`, and `hardenedRuntime` **default true**. Env `APPLE_SIGNING_IDENTITY` is read; `APPLE_CERTIFICATE` makes Tauri import a certificate of its own. Sign args in the binary: `--force --options runtime --keychain --entitlements`. No `--deep`. | `node_modules/@tauri-apps/cli/config.schema.json:3814-3839`; `CHANGELOG.md:949`; strings of `cli-darwin-arm64/cli.darwin-arm64.node` |
| The bundler patches the main executable with the bundle type and then re-signs it. `--no-binary-patching` skips both. #13943 fixed codesign verification failures caused by that patching. | `@tauri-apps/cli/CHANGELOG.md:30,410` |
| No `externalBin`. The local host is the main binary run as `iketerm --host` (detached, or by the LaunchAgent). The bundled `iketerm-host` is the second Cargo `[[bin]]`. | `detach.rs:10-16`, `pty_host.rs:1469`, `autostart.rs`, `Cargo.toml:80-87` |
| Keychain: ikeTerm's own process makes and reads no keychain item itself. Every item goes through `/usr/bin/security` (absolute path, spawned). `security-framework` is in `Cargo.lock` (`:4037`), probably for TLS (not traced). | `src-tauri/src/keychain/security.rs:1-9,123` |
| Updater: minisign key and `pubkey`, separate from OS code signing. | `tauri.conf.json:45-53`, H6 section 2 |
| CI: macOS runs only `tauri build --debug --no-bundle` (no bundle, so no signing). Windows runs `--bundles nsis`. No `APPLE_*` variable is set. | `.github/workflows/real-app-e2e.yml:64,71`, `windows-build.yml:58` |
| Fenced runs deny reading `~/Library/Keychains`. | `src-tauri/src/host/runtime/claude/sandbox.rs:76-78,617-620` |

**Not verified (no Tauri bundler source on disk; the CLI is a binary).** The first signed Dev build answers each one (AC1 to AC3). Commit 2 waits for those answers.
1. whether Tauri signs on a `--debug` build;
2. whether Tauri signs the second binary `Contents/MacOS/iketerm-host`;
3. whether Tauri passes a SHA-1 identity through to codesign;
4. whether the seal holds after Tauri's binary patching (`--verify --deep --strict`);
5. the exact DR text (`certificate leaf` or `certificate root`).

The self-test of D1 answers whether codesign accepts an identity the system does not trust. Only a release answers whether Tauri signs before it makes the tar.gz, and the gate of D4 checks it there.

## 3. Design

**D1. The certificate.** `scripts/mac-signing-cert.sh` is new and belongs to the EM. The PM runs it once with `!`, never an agent. It does this:

1. **Hygiene** (the same patterns as the H6 password script, written out here because that file is untracked):
   - it refuses to run under `set -x` / xtrace;
   - `umask 077`, and one `mktemp -d` folder, removed by a `trap` on EXIT, INT, TERM and HUP;
   - `unset OPENSSL_CONF`, with the openssl config written inside the temp folder;
   - no `-passout` or other password on argv.
2. It refuses to run when a certificate named "ikeTerm Local Signing" is already in the login keychain. Two of them make codesign answer "ambiguous", and a new one changes the DR.
3. It runs `/usr/bin/openssl` by absolute path (LibreSSL; a Homebrew OpenSSL 3 file often fails `security import`). It makes an RSA 2048 key and a self-signed certificate:
   - CN `ikeTerm Local Signing`;
   - `basicConstraints=critical,CA:FALSE`, `keyUsage=critical,digitalSignature`, `extendedKeyUsage=critical,codeSigning`;
   - 7300 days (20 years).
4. `security import <key.pem> -k ~/Library/Keychains/login.keychain-db -x -T /usr/bin/codesign`: the key cannot be exported (`-x`), and only codesign may use it without asking. Then it imports the certificate. There is no p12, so no transport password.
   - Getting one identity from a bare PEM key and a PEM certificate is not verified; step 6 shows it.
   - If the certificate import fails after the key import, the script says so and names the orphan key's label. The PM deletes that key in Keychain Access before a new try; the step 2 guard cannot see a key alone.
5. It prints the certificate's SHA-1, which is public. The EM commits that SHA-1 as the one-line file `scripts/mac-signing.sha1` (M1), which both build scripts read.
6. **Self-test**, while the PM is at the keyboard. It copies `/usr/bin/true` into the temp folder, signs the copy with `codesign -s <SHA-1>` (the identity named by hash), and runs `codesign -d -r-` on it. This shows:
   - whether codesign accepts the untrusted identity;
   - whether `-T` avoids the keychain dialog on this macOS;
   - the DR form.

   If codesign refuses the identity, the trust setting of section 7, Q2 applies.

The private key lives only in the login keychain. It is never written outside the temp folder, never exported, never printed. The PM confirms in Keychain Access that Export is disabled for the key.

On first use, codesign may raise a keychain dialog; the PM answers it. So the first signed `dev:relaunch` is run by the PM.

**No script ever puts a keychain password on argv.** No `unlock-keychain -p`, no `set-key-partition-list -k <password>`, no other `-k` that carries a password (m2). `-k <path>` that names a keychain file is allowed.

**D2. Who signs: Tauri, inside `tauri build`.** Re-signing after the build was refused for the release. The `.app.tar.gz`, its minisign `.sig` and the `.dmg` are made in the same `tauri build` run. A later `codesign` would leave them holding the ad hoc app, or force a re-tar and re-minisign. That is new code on the H6 key path.

The strings of the CLI suggest that Tauri signs each binary separately with `--force` and no `--deep`. The changelog says it re-signs after its binary patching. Neither is verified (section 2 list).

The identity is the pinned SHA-1, passed as an env prefix on the build command only. It is never put in a tauri conf:
`env -u APPLE_CERTIFICATE -u APPLE_CERTIFICATE_PASSWORD -u APPLE_ID -u APPLE_PASSWORD -u APPLE_TEAM_ID -u APPLE_API_ISSUER -u APPLE_API_KEY -u APPLE_API_KEY_PATH APPLE_SIGNING_IDENTITY=<SHA-1> npm run …` (m3).
So:
- CI and a contributor without the certificate build exactly as today;
- Windows and Linux never see it;
- a stray `APPLE_*` variable cannot make Tauri import another certificate or start notarization.

Fallback, Dev only, if the first build shows Tauri does not sign a `--debug` build: `dev-relaunch.sh` signs the built bundle inside-out before the copy:
1. `codesign --force --sign <SHA-1> Contents/MacOS/iketerm-host`;
2. then the `.app` itself.

Neither command uses `--deep`. The release always uses D2. If Tauri does not sign before the tar, the release gate (D4) stops the release and the step comes back to design.

**D3. Hardened runtime off.** Add `"bundle": { "macOS": { "hardenedRuntime": false } }` to `src-tauri/tauri.macos.conf.json`. Without this key, Tauri passes `--options runtime`. Reasons:
- Hardened runtime gains nothing without notarization, and a self-signed app cannot be notarized.
- It would need an entitlements file and a test round. It strips `DYLD_*` for ikeTerm, and possibly for the shells it starts (not verified). It gates microphone, camera and Apple Events behind entitlements that terminal children inherit through the responsible process.

The result is the same runtime as today's ad hoc build (section 5, risk 1).

What hardened runtime would touch. These are expectations, not verified:
- **PTY spawn:** `forkpty` and `exec` of the shell need no entitlement.
- **JIT:** WKWebView's JavaScript runs in Apple's WebContent process, so `allow-jit` is likely not needed.
- **The host:** it is the same main binary (`iketerm --host`), so it gets the same flags.

**D4. Scripts.** Both scripts check the login keychain by `security find-certificate -a -c "ikeTerm Local Signing" -Z ~/Library/Keychains/login.keychain-db`. They pass the keychain path and compare the `SHA-1` line exactly with `scripts/mac-signing.sha1` (case-insensitive hex). They never use `find-identity -v`: it lists only trusted identities.

- **`dev-relaunch.sh`** (commit 1):
  - Match: build with the D2 prefix.
  - No match, or no pinned file: build unsigned and say so in one line ("unsigned build: grants reset on rebuild").
  - After a signed build, and **before** it deletes the installed app (m4): `codesign --verify --deep --strict` on the built bundle exits 0, and its `codesign -d -r-` holds `identifier "vn.ikeha.iketerm.dev"` and the pinned SHA-1, with no `cdhash`. On failure it stops, and the installed app stays.
- **`release.sh`** (commit 2), written against HEAD's file. The EM mirrors the same hunk into the worktree copy that holds the H6 edits.
  - **Probe.** Before any `gh` call, only on the path that builds macOS (never under `--add-windows`): no match stops the release (fail closed). An unsigned release would undo the step for every user.
  - **Build.** The D2 prefix goes on the `npm run tauri build` line.
  - **Gate (B1).** Right after the build, and before the next `gh` call and `gh release create` (HEAD:90):
    1. Extract `src-tauri/target/release/bundle/macos/ikeTerm.app.tar.gz` into a `mktemp -d` folder with mode 0700.
    2. `codesign --verify --deep --strict` on the extracted app exits 0.
    3. Its `codesign -d -r-` holds `identifier "vn.ikeha.iketerm"` and the pinned SHA-1, and no `cdhash`.
    4. Its `codesign -dv` shows no `runtime` flag.

    Any failure stops before anything is published.
  - **What is checked is what is published** (security review of commit 2). Right after the build, the tar.gz, its `.sig` and the DMG are copied into the private `$out` folder. The gate, `latest.json` and `gh release create` read only those copies, so another build in the same checkout, during the wait for Windows, changes nothing.
  - **No xtrace.** `bash -x` would print the updater key, so the script refuses it.
  - **New check file.** `scripts/release-signing.check.sh` (new, EM; not a case of the untracked `release.check.sh`). It runs a copy of `release.sh` in a temporary repo and HOME, with stand-ins for `npm`, `gh`, `git`, `security` and `codesign` (`tar` is the real one). `release.sh` takes no override for `/usr/bin/security` and `/usr/bin/codesign`: the check rewrites the two paths in its copy. CI runs it on macOS. It checks that a good build is published, with the files that were checked, and:
    - (a) no match: exit non-zero, and no `npm` and no `gh` call;
    - (b) the npm environment holds `APPLE_SIGNING_IDENTITY=<pinned SHA-1>` and none of the unset `APPLE_*` names;
    - (c) a `codesign` stand-in that fails verify, shows `cdhash`, shows another hash or shows `runtime` leads to no `gh release create`;
    - (d) `--add-windows` calls neither `security` nor `codesign`.
- **Order: two commits in one ticket.**
  - Commit 1: the cert script, `dev-relaunch.sh`, `scripts/mac-signing.sha1` and the `tauri.macos.conf.json` key.
  - Commit 2: `release.sh` and `release-signing.check.sh`, only after the first signed Dev build has answered the section 2 list.

**D5. Expected DR.** For `/Applications/ikeTerm Dev.app`:
`designated => identifier "vn.ikeha.iketerm.dev" and certificate <leaf|root> = H"<pinned SHA-1>"`.
The release reads the same with `vn.ikeha.iketerm`. Checks match the identifier and the pinned SHA-1 (case-insensitive), never `cdhash`, and do not hard-code `leaf` or `root`.

**D6. Keychain items.** ikeTerm makes and reads every item through `/usr/bin/security` (`security.rs`). An item's ACL trusts that Apple-signed tool, not ikeTerm. So a new ikeTerm signature is expected to change nothing: no prompt, no lost access.

The same holds for the updater password item and for Claude Code's own login item, which the `claude` CLI reads. Neither Claude account can log in again (AC6).

If AC6 shows otherwise, the user sees a keychain dialog naming `security`, and the host's store turns `unavailable` after the 5 s bound (`security.rs:10-11`).

**D7. Updater.** Unchanged. minisign signs the tar.gz of the signed app. An update installed in place keeps the same DR, so grants survive updates from then on.

**D8. TCC.**
- The first signed build has a new DR, so the grants made under the cdhash are lost one last time. The PM re-grants once. Users lose them once at the first signed release (one line in the release notes).
- If the certificate is ever made again, the grants are lost again. So D1 refuses a second certificate, and the certificate lasts 20 years.
- The PM grants Accessibility and Screen Recording per session only, never as a lasting grant (section 5, risk 2). Folder grants (Documents) are the lasting ones this step keeps.
- `/Applications/ikeTerm.app` is never re-signed in place: this session runs inside it. It becomes signed through the next release, on the PM's word.

## 4. Acceptance criteria (each with one check)

- **AC1.** A Dev build made by `npm run dev:relaunch` is signed by the pinned identity, and so is its inner binary, if Tauri bundles one. Check: `codesign -dvv` on the app and on `Contents/MacOS/iketerm-host` both show `Authority=ikeTerm Local Signing`. If the app does not show it, D2's fallback applies.
- **AC2.** The seal holds. Check: `codesign --verify --deep --strict "/Applications/ikeTerm Dev.app"` exits 0.
- **AC3.** The DR names the bundle id and the certificate, and reads the same across two rebuilds. Check: `codesign -d -r- "/Applications/ikeTerm Dev.app"`, run after each of two `dev:relaunch` runs:
  - the line holds `identifier "vn.ikeha.iketerm.dev"` and the pinned SHA-1;
  - it does not hold `cdhash`;
  - both outputs are byte-equal.
- **AC4.** The release gate stops an unsigned, broken or hardened app before publishing. Check: `bash scripts/release-signing.check.sh` passes cases (a) to (d). The real gate runs at the next release, on the PM's word only.
- **AC5** (manual, PM). A Documents folder grant survives a rebuild. Check:
  1. In a terminal tab of the signed Dev app, `ls` the repo under `~/Documents`, and Allow once.
  2. Run `dev:relaunch`.
  3. `ls` again in a new tab: there is no prompt.
  4. `log show --last 5m --predicate 'process == "tccd"'` holds no `Failed to match existing code requirement for subject vn.ikeha.iketerm.dev`.
- **AC6.** Keychain use is unchanged by the signature. Check:
  - `host_audit_verify` (or the audit row in Settings) answers the same before the first signed build and after it, with no keychain dialog;
  - a `claude` tab started with `--model claude-haiku-5-5` in the signed Dev app is logged in.

  If `claude` asks to log in, stop and report. Never log in.
- **AC7.** The signed Dev app works and has no hardened runtime. Check:
  - `codesign -dv` shows no `runtime` flag;
  - a terminal tab opens and runs a command;
  - the web view draws the main window.
- **AC8.** A fenced run cannot sign as ikeTerm. Check: inside a fenced run, `codesign -s <pinned SHA-1>` on a copy of `/usr/bin/true` fails. The result is recorded for Dev; it does not block the Dev step.
- **AC9.** CI and the other systems are untouched. Check:
  - the `ci` and `real-app-e2e` runs of each commit are green on macOS, Windows and Linux;
  - `git grep -n APPLE_SIGNING_IDENTITY src-tauri .github` returns nothing.
- **AC10.** The private key is never exported or printed, and no password goes on argv. Check:
  - review of `mac-signing-cert.sh` (D1 hygiene, `-x` on import, only the SHA-1 printed);
  - the PM sees Export disabled in Keychain Access;
  - `git grep -nE 'security export|unlock-keychain|set-key-partition-list|-passout' scripts` returns nothing.

## 5. Risks

1. **The signing key can mint "ikeTerm".** Any process of the user that can run `codesign` with this key can sign a binary that meets ikeTerm's DR and inherits its grants. `-T /usr/bin/codesign` lets that happen without a dialog. Fenced runs cannot read `~/Library/Keychains` (`sandbox.rs:76-78`); AC8 records whether they can still sign through `securityd`. With hardened runtime off, a user-level process can already borrow ikeTerm's grants with `DYLD_INSERT_LIBRARIES` on today's app. So this step does not widen what is open today, and it does not close it.
2. **A lasting grant reaches every command ikeTerm starts.** A TCC grant to ikeTerm also covers every command its terminals and its host start, agent runs included, because ikeTerm is their responsible process. Signing makes such a grant last across builds. So the PM grants Accessibility and Screen Recording per session only. A `screencapture` criterion moves to the host follow-up ticket IKE-359 (host disclaims TCC responsibility for runs nobody started by hand).
3. **Tauri behaviour not read in source** (section 2 list). The first Dev build answers it before commit 2. The Dev path has a fallback; the release path has the gate, but no fallback without new design.
4. **The first signed `dev:relaunch` waits on a keychain dialog.** An agent that runs it would hang. The PM runs the first one.
5. **The key cannot be exported.** Losing this Mac, or a keychain reset, means a new certificate, a new pinned SHA-1 and one more re-grant for every user.
6. **H6 collision on `release.sh`.** Commit 2 is written against HEAD, and the EM mirrors the hunk into the worktree (D4).
7. **The DMG is signed too** (`bundle_dmg.sh --codesign` in the CLI). This is not verified with a self-signed identity, and the gate checks only the tar.gz. The EM runs `codesign --verify --deep --strict` on the app in the mounted DMG at the first signed release.

## 6. Task split

| Owner | Work | Order |
| ----- | ---- | ----- |
| EM | Commit 1: `scripts/mac-signing-cert.sh` (new), `dev-relaunch.sh` (D4), `scripts/mac-signing.sha1` after the PM's run | 1 |
| rust-engineer | `src-tauri/tauri.macos.conf.json`: `bundle.macOS.hardenedRuntime: false` (D3), in commit 1. No Rust change. | 1 |
| PM (with `!`) | Run `mac-signing-cert.sh` and confirm Export is disabled; run the first signed `dev:relaunch` and answer the keychain dialog; AC5 | 2 |
| EM / qa-engineer | AC1 to AC3, AC6 to AC8 on the Dev app (they answer the section 2 list); AC9 from CI | 2 |
| EM | Commit 2: `release.sh` gate and prefix against HEAD, mirrored into the worktree; `scripts/release-signing.check.sh` (new); README and the `release` skill: one paragraph; open IKE-359 | 3, after 2 |
| PM | The first signed release, and the DMG check of risk 7, on the PM's word only | later |

Windows and Linux: no change. `tauri.macos.conf.json` is read on macOS only, and the env prefix is in macOS-only scripts.

## 7. Decisions (advisor, on the PM's delegation, 2026-12-22)

- **Q1. Where the key lives:** the login keychain, with `-T /usr/bin/codesign`. This holds only while hardened runtime is off; Q1 and Q3 are revisited together. Reason: a separate locked keychain would ask for a password at every build, and would close no hole that `DYLD_INSERT_LIBRARIES` leaves open.
- **Q2. Trust:** only if the D1 self-test shows codesign refuses the identity. The PM runs `security add-trusted-cert -r trustRoot -p codeSign -k ~/Library/Keychains/login.keychain-db <cert>`:
  - in the user domain (no `-d`, no `sudo`);
  - for code signing only;
  - checked with `security dump-trust-settings`.
- **Q3. Hardened runtime:** off now (D3). Turning it on is its own step, with an entitlements test.
- **Lasting grants (security M2):** proceed. Risk 2 is recorded; the PM grants Accessibility and Screen Recording per session only. The `screencapture` criterion is moved to IKE-359.

## 8. Results of commit 1 (Dev, 2026-12-22)

The PM ran `scripts/mac-signing-cert.sh` in Terminal (self-test: codesign accepts the identity; Q2 trust not needed) and the first signed `dev:relaunch`. The EM ran the second and third.

Section 2 list, answered by the Dev build:
1. Tauri signs a `--debug` build with `APPLE_SIGNING_IDENTITY=<SHA-1>`. D2's fallback is not needed.
2. It signs `Contents/MacOS/iketerm-host` too (`Authority=ikeTerm Local Signing`).
3. The SHA-1 identity passes through.
4. The seal holds: `codesign --verify --deep --strict` exits 0 after each build.
5. DR: `identifier "vn.ikeha.iketerm.dev" and certificate leaf = H"36d954f52306f5774edf0f7dbb03f0f96129a256"`.

Still open for the release gate: whether Tauri signs before it makes the tar.gz.

| AC | Result |
| -- | ------ |
| AC1 | Pass: app and inner `iketerm-host` show `Authority=ikeTerm Local Signing`. |
| AC2 | Pass after each of three builds. |
| AC3 | Pass: the DR is byte-identical across three builds while the CDHash changed each time (`fcd59746`, `ba3b3f8c`, `9f620cb9`). |
| AC5 | Pass. The second build still prompted: tccd showed the stored grant was the pre-signing ad hoc `cdhash H"4436a25d…"`, so the grant had never been made under the new DR. The PM allowed it (13:16, under build `ba3b3f8c`). Under the third build (`9f620cb9`), run from `/Applications`, `ls ~/Documents` in a Dev terminal session worked: `authValue=2`, no prompt, no "Failed to match". |
| AC6 | Pass, with a gap. `claude --model claude-haiku-5-5 -p` in a Dev terminal session answered, so it is logged in, with no keychain dialog. The CLI also printed: "this sign-in can end at any time from now until 2026-12-23" (the date of the login itself, not an effect of the signature). Audit verify `ok` (52 rows) after each signed build; none was taken before the first one. |
| AC7 | Pass: `flags=0x0(none)`, a terminal session runs commands, the web view answers, the host runs (`mode: host`, not lost). |
| AC8 | Pass. In a fenced headless run (haiku), `codesign --sign <SHA-1>` on a copy of `/usr/bin/true` answers `no identity found` and `security find-certificate` sees 0 certificates. Control: the same script in an unfenced Dev terminal signs without a dialog and sees 1. Risk 1 stands for every unfenced process of the user. |
| AC4 | Pass with stand-ins: `release-signing.check.sh`, cases (a) to (d). Each of 17 single rules removed from `release.sh` in turn makes it fail. The real gate has not run: that takes a release. |
| AC9 | `git grep APPLE_SIGNING_IDENTITY src-tauri .github` returns nothing. The `ci` run of `e60ba153` (the config key) is green on the three systems. `real-app-e2e` was not run for this step. |
| AC10 | Pass: script reviewed, the search returns nothing, Export is disabled (the PM's word). |

The first check of the third build ran on the copy in the build folder: `open -a` by name had opened that one (same CDHash). `dev-relaunch.sh` now opens `/Applications/ikeTerm Dev.app` by path and stops both copies; AC5 to AC8 above were run on the `/Applications` copy. The unsigned branch of the script was not run.

Screen Recording still names the old ad hoc requirement (expected: per-session grants only, D8). The PM confirmed the private key's Export is disabled.

## 9. Left open after commit 2

- Whether Tauri signs before it makes the tar.gz: the gate answers it at the next release, and stops it if not.
- The DMG (risk 7) and the certificate of the inner `iketerm-host` in the release: checked by hand after the first signed release (skill `release`). `--deep` proves that the inner binary's signature is valid, not that it is ours.
- **H6 (IKE-290).** Its uncommitted `scripts/release.check.sh` stops at its AC1 with this commit: its `security` stand-in does not answer `find-certificate`, so the certificate probe ends the run before `npm`. It needs that answer, and the same path rewrite, when H6 is committed.
