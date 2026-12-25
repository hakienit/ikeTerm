# H6: updater key password, pinned CI actions, dependency audit (IKE-290)

**Status, 2026-12-23: the code is committed on the PM's word ("ship H6 luôn đi em") before the owner's step 1 of section 8.2.** GitHub makes a missing environment only when a job that names it runs, so **nobody starts `windows-build` before the owner has made the environment `release`**. The owner's steps 1, 3 to 6 and 8 are all still to do, and until then `release.sh` stops at the missing password: no release.

Also changed on 2026-12-23: `SECURITY_BIN` is gone. `release.sh` takes no override for `security` (`docs/macos-signing-spec.md`), so `scripts/release.check.sh` runs a copy of it with the path replaced, as `scripts/release-signing.check.sh` does.

After the security review of 2026-12-23: `--finish` first proves that the key that stays opens with the keychain password and signs for the app's public key, and only then deletes the backup; in the real run and in `--finish` a password shorter than 20 characters is refused; the gate of `windows-build` names `refs/remotes/origin/main` in full, since a tag named `origin/main` would win. The repository `hakienit/ikeTerm` is public (seen on 2026-12-23): its run logs and artifacts are public too. For a public repository, AC19's fork setting is the approval rule for outside contributors (Settings, Actions, General); the owner reads on the page which one is shown.

Spec of 2026-12-11, written before any code. Part of the hardening track H of `docs/product-goal-v3-plan.md` (decision D13, decided 2026-12-10: "updater key password and tag-to-hash pinned actions now; OS code signing before wider distribution") and of `docs/product-goal-v3-security.md` (finding 10 = A10.1, A10.3, A10.4). **No shell was available while this was written.** Nothing was run: no `gh`, no `git`, no `tauri signer`, no `cargo audit`, no `npm audit`, no CI run. The ticket text is the one in the request that started this spec, not read through `scripts/linear.mjs`. The contents of `~/.tauri/iketerm.key` were not read; only its existence was checked (a directory listing shows `iketerm.key` and `iketerm.key.pub`; its size and whether it is encrypted were not checked).

**Ticket IKE-290 acceptance to this spec's ACs.** The EM checks each row against `node scripts/linear.mjs show IKE-290`.

| Ticket | Spec |
| ------ | ---- |
| (1) Updater signing key has a password; the release script reads it without printing it; installed apps can still update | AC1 to AC11 |
| (2) CI actions pinned by commit hash | AC12 to AC14 |
| (3) Dependency audit step in CI, report only | AC15 to AC17 |
| (4) OS code signing is not in this ticket | section 5, Out of scope |
| PM decision 2026-12-11 (section 7, item 6): both signing secrets in a protected environment `release` | AC18, AC19 |

## 1. Goal

Nobody who copies the updater signing key from this step on can sign an update with it, a moved tag of a third-party action cannot run inside the job that holds the signing secret, and a known-vulnerable dependency is reported in CI. Why now: the security report rates the empty key password High (finding 10), and a signed update runs as code on every installed copy of ikeTerm.

The PM's words (D13): "updater key password and tag-to-hash pinned actions now; OS code signing before wider distribution".

## 2. Today

**The key.** `scripts/release.sh` takes the key from `TAURI_SIGNING_PRIVATE_KEY_PATH` or `~/.tauri/iketerm.key` (line 14), and builds and signs macOS with `TAURI_SIGNING_PRIVATE_KEY=$(cat "$key") TAURI_SIGNING_PRIVATE_KEY_PASSWORD="" npm run tauri build` (line 54): an empty password, written in the script. The step runs only when the script is not called with `--add-windows` (line 52). The script is bash for a Mac: the Windows installer is built by the `windows-build` workflow, which the script starts before the macOS build (line 48), waits for (line 57) and downloads (line 58).

**The Windows leg.** `.github/workflows/windows-build.yml` lines 38-41: `TAURI_SIGNING_PRIVATE_KEY: ${{ secrets.TAURI_SIGNING_PRIVATE_KEY }}` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD: ""`. So the key sits in GitHub as a secret, also with an empty password. The workflow is `workflow_dispatch` only and publishes nothing (header comment). Which secrets, environments and reviewers the repo has was not checked (no `gh`); a grep found no `permissions:` and no `environment:` key in any workflow, and `secrets.` only at `windows-build.yml:39`.

**The public key.** `src-tauri/tauri.conf.json:49` (`plugins.updater.pubkey`); one key, one endpoint (`:51`, the `latest.json` of the public `hakienit/ikeTerm-releases`). `~/.tauri/iketerm.key.pub` holds the same string (compared by reading the two; it is a public key). Its comment line names the key id, which is public by design. `bundle.createUpdaterArtifacts` is true (`:45`), so every `tauri build` signs.

**Who can read the key file.** `.tauri` is in the fence's home deny list (`src-tauri/src/host/runtime/claude/sandbox.rs:72`, and a test at `:2042` checks it), so a fenced run does not read it. A process outside the fence (a Terminal tab, an unfenced run, a backup of the home folder) and the GitHub secret still hold a key that signs with no password.

**What the release needs from CI.** `release.sh` lines 34-35 refuse to run unless a `ci.yml` run of the same commit has `conclusion == success`. So **a CI job that fails blocks the release**: the audit of AC15 must not fail the run.

**The actions.** 21 `uses:` lines in 4 files (`ci.yml` 8, `host-spike.yml` 3, `real-app-e2e.yml` 5, `windows-build.yml` 5), all by tag or branch: `actions/checkout@v7`, `actions/setup-node@v7`, `dtolnay/rust-toolchain@stable` (a branch, not a tag), `swatinem/rust-cache@v2` (written `Swatinem/` in `real-app-e2e.yml`), `actions/upload-artifact@v4` (`ci.yml:108`) and `@v7` (`windows-build.yml:42`, `real-app-e2e.yml:178`). Six distinct refs. Not checked: which commit each ref points to today.

**The audit.** None. No `cargo audit`, `cargo deny`, `npm audit`, `deny.toml` or `.github/dependabot.yml` in the repo (Glob). Both lock files exist: `package-lock.json`, `src-tauri/Cargo.lock`. Two CI installs by version without a hash, out of scope (section 5): `npm install -g @anthropic-ai/sandbox-runtime@0.0.83` (`ci.yml:64`) and `cargo install tauri-driver --locked` (`real-app-e2e.yml:46`).

**Docs that name the key.** `README.md:134` and `:199`, `.claude/skills/release/SKILL.md:15`, `HANDOFF.md:103`. `PLAN.md` has no text on the updater key (grep; not read in full).

**Not checked:** whether the key file is encrypted with an empty password or unencrypted (the report says empty password); whether `tauri signer` or any other tool can set a password on an existing key without changing its public half; whether the Tauri updater accepts more than one public key at once; how `dtolnay/rust-toolchain` chooses its channel when the ref is a hash and not `stable`; whether a downgrade to an older signed build is refused (A10.5); the last CI result.

**Added by the architect (2026-12-11, still no shell: Glob, Grep and Read only).** No `minisign`, `rsign` or `rsign2` was found in `/opt/homebrew/bin`, `/usr/local/bin` or `~/.cargo/bin`; the security review confirmed `minisign` is not installed, so the owner installs it (section 8.2). The Tauri CLI in `node_modules` is 2.12.2. The updater the app builds with is `tauri-plugin-updater` 2.14.0; its `verify_signature` (`updater.rs:1893-1907` in the cargo registry) base64-decodes the `pubkey` string into minisign public key text, base64-decodes the `.sig` into minisign signature text, and calls `minisign_verify::PublicKey::verify(data, &signature, true)` (crate `minisign-verify` 0.3.0, also in the registry). The `pubkey` in `tauri.conf.json` starts with the base64 of `untrusted comment:`, so it is in that wrapped form. The key file's size and contents were not read. The macOS login keychain rule of H4 is in `PLAN.md` section 6 (2026-12-10, IKE-276); the fence denies `~/Library/Keychains` and `~/.tauri` to fenced runs (`sandbox.rs:72-78`).

## 3. Behaviour

**Key password.** The same key that signs updates today gets a password (decision 1); its public half, and so the app, does not change. The release script reads the password from the macOS login keychain through `security` and hands it to the build; it never prints it, puts it on a command line, or writes it to a file (decision 2). The Windows build reads the key and its password from two secrets of a GitHub environment `release`, open to the branch `main` only and gated by the owner's approval, which the owner creates and fills on the GitHub web page (decisions 3 and 6); no agent, script or workflow of the repo sends them. What the password protects: copies of the key at rest (backups, Time Machine, old values of the secret, another machine). It does not protect against an agent: the keychain item trusts `/usr/bin/security` with no prompt, so an unfenced run's Bash reads it (risk R3). Copies of the key without a password that can be found on the owner's Mac are deleted at the end (decision 1). Installed apps keep updating.

**Pinned actions.** Every `uses:` names a full 40-character commit hash, with the tag or branch it was taken from in a comment. The hash is the commit of the ref used until now, so what runs does not change; only a later, deliberate bump changes it, by hand at release time (decision 4).

**Audit.** One CI job reports known advisories in the Rust and the npm dependencies with `cargo audit` and `npm audit --omit=dev`, in the job summary. It reports, it never fails the run (the PM's ticket: "report only, does not block yet").

## 4. Stories

- As the owner, I release with a key that needs a password only I know, so that a copy of the key file or of the CI secret signs nothing.
- As the owner, I run `scripts/release.sh` as before, so that a release costs no new step except the password being in its place.
- As a user with ikeTerm installed, I still receive the next update through the app, so that nothing is lost by this hardening.
- As the owner, I know every action that runs in CI is the exact code I looked at, so that a moved tag cannot run in the job that can sign.
- As the owner, I see the known-vulnerable dependencies in each CI run, so that I decide when to fix them.

## 5. Acceptance criteria

**How the tests run.** No test touches the real key, the real keychain item or GitHub. The script is tested as a copy in which `/usr/bin/security` is replaced by a stand-in, with stand-ins on `PATH` for `gh`, `git` and `npm` that record their arguments and environment and answer as the real ones; the password is a canary string. Steps that need the real key, the owner's password, the GitHub secrets or an installed app are `manual` and listed for the phase QA round. The agents never see the password and never read the key.

Key password
- AC1: on a full release (no `--add-windows`) the script reads the password with `/usr/bin/security find-generic-password -s ikeTerm-updater-key -a iketerm.key -w <login keychain>`, and only `npm run tauri build` receives it, in `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. The canary appears in no line the script prints, in no argument of any child process, in the environment of no child except that `npm`, and in no file the script writes. Check: `scripts/release.check.sh` with a `security` stand-in and stand-ins on `PATH` for `git`, `gh` and `npm` (the `npm` stand-in sees the canary in its environment; every recorded argument and environment of the other stand-ins, the output and the temporary folder are searched for it).
- AC2: with the keychain item missing or empty, the script exits non-zero with a message that names the service and account to store it under (not a value), **before** any `gh` call and before any build. Check: script test: exit code is not 0, no `gh` and no `npm` stand-in was called.
- AC3: `--add-windows` does not read the password (it builds nothing on macOS). Check: script test: the `security` stand-in records no call.
- AC4 (manual, owner): before any change, the key file's KDF (read from its header bytes only) equals the throwaway key's, and a probe signed with the old key verifies against the `pubkey` of `tauri.conf.json`; else the script stops. On the re-encrypted key, signing a scratch file with an empty password fails and writes no `.sig`, a wrong password does the same, and the keychain password writes a `.sig` that verifies against the `pubkey` of `tauri.conf.json` the way the updater verifies, with the same key id as the old key's probe signature (section 8.1). The same sequence passes first on a throwaway key (the rehearsal). Check: `scripts/updater-key-password.sh --rehearse`, then without `--rehearse`, run by the owner in their own Terminal; each prints only pass or fail per step.
- AC5 (manual): an installed copy of the previous release, started, finds the next release through the in-app updater, installs it and starts, on macOS and on Windows. Check: manual, phase QA round (this is the proof that the key change did not strand installed apps).
- AC6: the `pubkey` line of `src-tauri/tauri.conf.json` is byte for byte what it was before this step, and `~/.tauri/iketerm.key.pub` is unchanged. Check: `git diff` of that line is empty; the verification of AC4 is against that line.
- AC7 (manual, owner): the backup of the old key stays until AC9 is green and is deleted only by `--finish`, which first asks the owner to type the password from the password manager (hidden) and prints only `match` or `differs`; on `differs` it stops and keeps the backup. Then no copy of the old key without a password is left on the owner's Mac where the search of section 8.1 (`--finish`) looks, whole files or embedded in larger ones: `~/.tauri/` holds one secret key file (protected) and the `.pub`, and every path the search lists is deleted, cleaned or named in the ticket as the owner's to handle (a Time Machine backup, another machine). The old key is in no GitHub secret: the repo-level `TAURI_SIGNING_PRIVATE_KEY` is deleted and the environment `release` holds the protected key. Check: the script's final listing; `gh secret list --repo hakienit/ikeTerm` lists neither name, and `gh secret list --repo hakienit/ikeTerm --env release` lists both with dates after the key script ran (names and dates only). This check **blocks** AC9 and the end of the freeze: if the old key has no KDF, a stale secret signs with any password, so a green AC9 alone proves nothing. Deleting is not revoking: a copy made before this step and not found (another machine, an old backup, anything that read the GitHub secret) still signs updates the app accepts, until a key rotation (out of scope).
- AC8: `windows-build.yml` has no literal empty `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`; it reads `secrets.TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, and the build step fails with a message naming the secret when it or `TAURI_SIGNING_PRIVATE_KEY` is empty, before it builds. Check: `git grep -n 'PRIVATE_KEY_PASSWORD' .github scripts/release.sh` shows only that reference, its emptiness check and the script's variable, no `""` (the key script of section 8.1 signs with an empty password on purpose, and the release test names the variable, so neither is in the grep); the first `windows-build` run before the owner sets the secret, if one happens, fails at that check.
- AC9 (manual, owner): after the owner has set the two secrets in the environment `release` and AC7's secret check has passed, `windows-build` run by hand on the release commit waits for the owner's approval on the run page before its job starts, and after the approval ends green and its artifact `windows` holds the setup `.exe` and its `.exe.sig`. Check: manual, phase QA round; `gh run download` of that run lists both files.
- AC10: no file of the repo (`scripts/`, `.github/`) runs `gh secret set` or any other call that sends a secret value to GitHub. Check: `git grep -n 'secret set' scripts .github` returns nothing.
- AC18: in `windows-build.yml` the job has `environment: release` and `permissions: contents: read`; its checkout has `persist-credentials: false`; it has no `cache: npm` and no `rust-cache` step (a cache written by another workflow must not feed the job that signs); its build step fails, before building, when either secret is empty. Check: read in review; `git grep -nE 'cache' .github/workflows/windows-build.yml` returns only `package-manager-cache: false`.
- AC19 (manual, owner, EM checks): the environment `release` of `hakienit/ikeTerm` exists, its deployment branches are `main` only, it has the owner as required reviewer (self-review allowed, the owner is the only reviewer), and it holds both secrets; "send secrets to workflows from fork pull requests" is off in the repo's Actions settings. Check: `gh api repos/hakienit/ikeTerm/environments/release` (protection rules and branch policy, no values) and `gh api repos/hakienit/ikeTerm/environments/release/deployment-branch-policies`; `gh secret list --env release`; the fork setting read by the owner on the page and stated in the ticket.
- AC11: `README.md` (release section and the line on `TAURI_SIGNING_PRIVATE_KEY`) and the `release` skill say the key has a password, where it is kept and that it is never printed; none says an empty password. Check: `git grep -n 'PASSWORD=""' README.md .claude` returns nothing; the text is read in review. The EM owns these files; listed in section 6.

Pinned actions
- AC12: every `uses:` line in `.github/workflows/*.yml` is `owner/repo@<40 hex characters>` with a trailing comment naming the tag or branch it came from; one `owner/repo # ref` has one hash across all workflow files; no local `./` action; no workflow triggers on `pull_request_target` or `workflow_run`. Check: `node scripts/actions-pinned.mjs` exits 0 on the repo; its built-in self-test, run on every call, fails on `uses: actions/checkout@v7`, a 39-hex hash, a hash with no comment, a `./` action, two hashes for one `repo # ref`, and an `on:` with `pull_request_target` or `workflow_run`; part of `npm run check`.
- AC13: each of the six refs (section 2) is replaced by the commit that ref pointed to when the step was built (an annotated tag is followed to its commit), resolved in the canonical repo as in section 8.3. `dtolnay/rust-toolchain@stable` is a branch: it is pinned to a commit of `master` and every one of its steps gets `toolchain: stable`. Nothing else in the `uses:` lines or their `with:` blocks changes, except those `toolchain` lines and in `windows-build.yml` the caches removed (AC18), `fetch-depth: 0` with the step that checks the commit is part of `main`, and the step that checks the secrets. Check: for each ref, the two lookups of section 8.3 agree on the hash, `compare` says `identical`, and `gh api repos/<o>/<r>/commits/<sha>` answers from that repo; the table (ref, hash, date) is in the ticket; a diff of the workflows shows only the part after `@`, the comments, the `toolchain` lines and AC18's lines.
- AC14: after the change, the `ci` run of the commit is green on macOS, Windows and Linux for the jobs that were green before, and the Rust toolchain installed is still the stable channel (the `rustc --version` line of a job). Check: the `ci` run's conclusion and that log line. `real-app-e2e` and `host-spike` are not run (no change of behaviour expected); AC9 covers `windows-build`.

Dependency audit
- AC15: the `ci` workflow has a job that audits the Rust dependencies from `src-tauri/Cargo.lock` and the npm dependencies from `package-lock.json`, on the same triggers as the rest of `ci` (push to `main`, pull request). The run's conclusion is `success` when the audit finds advisories and also when the job itself fails (`continue-on-error: true` on the job), and no other job `needs` it. Check: a `ci` run of the commit: the audit job's report lists at least one advisory and the run's conclusion is success; if the lock files hold none, one run on a lock file fixture with one known advisory shows the same (result in the ticket).
- AC16: the job summary on the run page names the tool and version of each audit and its exit code, and shows each tool's own report: for each advisory its id, package, version and severity as far as the tool prints them, and its count. Check: read on the first run.
- AC17: every action and tool the audit job adds is pinned (AC12 holds) or carries a fixed version, never "latest", and the job reads no secret. Check: AC12's check; `git grep -n 'secrets\.' .github/workflows/ci.yml` returns nothing.

## 6. Out of scope

- OS code signing and notarization, Developer ID, Authenticode (ticket item 4; A10.2; planned before wider distribution, plan section 3 D13).
- Revoking copies of the key made before this step. Finding and deleting the ones on the owner's Mac is in scope (AC7); a copy elsewhere stays valid for updates until the key is rotated.
- Key rotation (decision 1 keeps the same key).
- `permissions: contents: read` on the jobs of `ci`, `host-spike` and `real-app-e2e` (A10.3). `windows-build` (AC18) and the new audit job get it.
- Signing in a step of its own after the build, so that no build script sees the key and the password (section 8.5, risk R2): a later ticket.
- Pinning by hash the two installs that are not actions (`npm install -g @anthropic-ai/sandbox-runtime@0.0.83`, `cargo install tauri-driver --locked`), and making the audit block a release.
- Licence and source checks (`cargo deny`), Dependabot of any kind (decision 4).
- The updater's refusal of a downgrade, 2FA on the releases account (A10.5), the debug control port, the Windows leg of `release.sh` (it stays in CI).
- Docs to update after the build, the EM's by `docs-sync`: `README.md:134` and `:199`, `.claude/skills/release/SKILL.md` (lines 8 and 15), `HANDOFF.md`, the D13 row of `docs/product-goal-v3-plan.md` ("needs a ticket (not yet created)"), finding 10 of `docs/product-goal-v3-security.md`, and `PLAN.md` section 6 with the date and the reason.

## 7. Decisions (PM, 2026-12-11)

The questions below were answered by the PM on 2026-12-11. They stay as written for the record; the answers are:

1. **Q1 = (a), plus deletion.** The existing key is re-encrypted with a password: same key, the public key in the app unchanged, installed apps keep updating. Old copies of the key without a password are found and deleted at the end (AC7).
2. **Q2 = (a).** The release script reads the password from the macOS login keychain through `security`, under the H4 rule: the value goes through stdin or a captured stdout, never into argv, never into the environment of a long-lived process where that can be avoided, never printed, never in a log.
3. **Q3 = (a).** The owner enters `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` (and the protected `TAURI_SIGNING_PRIVATE_KEY`) on the GitHub web page. The EM never sees or sends either value; it only says what to enter and where.
4. **Q4 = (a).** Pinned actions are updated by hand at release time. No Dependabot.
5. **Q5 = (a), the EM's default, not a PM answer.** `cargo audit` and `npm audit --omit=dev`, the report in the job summary, never failing the job.
6. **Q3 widened to (c), PM, 2026-12-11, after the security design review.** Both secrets, `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, move into a GitHub environment `release`, restricted to the branch `main`, with a required reviewer. The owner creates it on the GitHub web page; `windows-build.yml` uses `environment: release`, `permissions: contents: read` and `persist-credentials: false`; the owner confirms that sending secrets to workflows from fork pull requests is off (AC18, AC19).

The original questions:

1. **How does the existing key get a password with the app's public key unchanged?**
   - (a) Re-encrypt the same secret key with a password. Public key unchanged, installed apps keep updating, no extra release. Cost: the old passwordless file and every copy made before (backups, the GitHub secret, anything that read it) still sign updates the apps accept, until the key is rotated; the password protects only the new copy. Whether a tool can do this to a Tauri key was not checked. Recommended.
   - (b) A new key, staged. A release signed by the old key carries the new public key; the next release is signed by the new key. Fixes copies already made. Cost: two releases in a row; an app that skips the first cannot take the second; the old key stays dangerous until every install has moved. Whether the updater accepts the switch was not checked.
   - (c) (a) now, (b) with OS code signing, before wider distribution.
2. **Where does the release script find the password?**
   - (a) A login-keychain item that the owner creates; the script reads it with `/usr/bin/security`, like H4's tokens. Works when the script runs in the background (the `release` skill says so). Recommended.
   - (b) An environment variable set by the owner (it ends in a shell profile file as plain text).
   - (c) A prompt at each release (does not work in the background).
3. **The GitHub secrets of the Windows build.** Setting `TAURI_SIGNING_PRIVATE_KEY` (the protected key) and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` sends their values to GitHub, so an agent never does it.
   - (a) The owner sets both on the GitHub settings page. Recommended.
   - (b) The owner runs `gh secret set` in their own terminal, the value typed at its prompt.
   - (c) As (a), plus a protected environment with a required reviewer on the Windows job (adds scope: out of this ticket today).
4. **How does a pinned action get updates?**
   - (a) By hand, at the time of a release, with the tag in the comment. No new branch or PR (the owner commits on `main`). Recommended.
   - (b) Dependabot for security updates only; it opens PRs.
   - (c) Not planned in this ticket.
5. **Which audit tools, and where is the report?**
   - (a) `cargo audit` on `Cargo.lock` and `npm audit --omit=dev`, the report in the job's summary, readable on the run page. Recommended: no config file and the lowest cost; `cargo deny` waits for its own ticket (it needs a licence decision).
   - (b) `cargo deny check advisories` and `npm audit --omit=dev`, with the summary.
   - (c) As (a) or (b), also saved as an artifact (14 days) for download.

## 8. Design (architect, 2026-12-11)

Nothing below was run. Every step that touches the key is gated by a rehearsal on a throwaway key that runs the same code.

### 8.1 Re-encrypting the same key: `scripts/updater-key-password.sh`

**Tool, two options weighed.**
- (A) `minisign -C` (the reference minisign, Homebrew `minisign`, a version whose help lists `-C`): changes the password of a secret key file and leaves the key itself, and so the public key, unchanged. A Tauri key file is the base64 of a minisign secret key text, so the script decodes it first and encodes it back after. Cost: new third-party code that handles the secret key (Homebrew core, version recorded in the ticket). **Chosen.**
- (B) A scratch Rust program on the `minisign` crate that the Tauri CLI uses: decode with the old password, encode with the new one. Not chosen: more code of our own that holds the secret in memory, and whether the crate's public API can re-encrypt an existing key was not checked.
- `rsign2` and `tauri signer` were not taken: neither is known to change a password (unchecked), and `tauri signer` has only `generate` and `sign`.

If the rehearsal fails with (A), the owner stops, nothing has been touched, and the architect is asked again (then (B), with its own security review).

**The script.** Run by the owner in their own Terminal (it needs a TTY for the password prompts; an agent never runs it). `set -euo pipefail`, never `set -x`, `umask 077`. Work folder `w=$(mktemp -d)` (mode 700, under `$TMPDIR`, outside the repo), removed by a `trap` on exit. Tools by absolute path only: `S=/usr/bin/security`; `M="$(brew --prefix)/bin/minisign"`, where the prefix must be `/opt/homebrew` or `/usr/local` and `$M` a file not writable by group or others, else stop. Usage: `bash scripts/updater-key-password.sh --rehearse`, then `bash scripts/updater-key-password.sh`, then, after AC7's secret check and AC9 are green, `bash scripts/updater-key-password.sh --finish`. Each step prints only its name and pass or fail.

| Mode | Key | Public key checked against | Keychain service | Backup, swap, copy search |
| ---- | --- | --- | --- | --- |
| `--rehearse` | `$w/rehearsal.key` from `npx tauri signer generate -w $w/rehearsal.key` with an empty password (`-w` always: without it the private key is printed; flags read from `--help` first) | its own `.pub` | `ikeTerm-updater-key-rehearsal`, deleted at the end | swap inside `$w` only; no backup, no search |
| real | `~/.tauri/iketerm.key` (or `TAURI_SIGNING_PRIVATE_KEY_PATH`) | the `pubkey` value of `src-tauri/tauri.conf.json` | `ikeTerm-updater-key` | backup and swap; the backup is kept |
| `--finish` | the backup `~/.tauri/iketerm.key.h6-backup` | none | `ikeTerm-updater-key`, read only | password re-check, delete the backup, copy search |

Steps of the rehearsal and the real run (`security` and `minisign` below mean `$S` and `$M`):
0. **Refuse to start** unless: macOS; stdin is a TTY; `$M -h` lists `-C` (the version that added it is not checked, so the script tests the option, not a number); no `~/.tauri/iketerm.key.h6-backup` is left from an earlier run (if one is, the script stops and tells the owner to compare it with the key and remove one, never choosing itself); `security default-keychain` is the login keychain (step 4 cannot name the keychain, see there); the key file and its `.pub` exist; no item `ikeTerm-updater-key` / `iketerm.key` exists yet (a second run never overwrites a working password). Before step 4 the owner has made the password in their password manager (20 or more random characters, no newline) and saved it there. That entry is the only second copy: the GitHub secret cannot be read back.
1. **Same kind of key, right key** (real run; the rehearsal records its own KDF for this step):
   - Decode the key and read only the header of its secret key line (the first 6 bytes of the base64 line 2 of the minisign text: signature, KDF and checksum algorithm). Print the KDF name only (`Sc` for scrypt, or none). Stop if it differs from the KDF the rehearsal recorded in `~/.tauri/.h6-rehearsal-kdf` (written by `--rehearse`, two letters, not secret).
   - Sign `$w/probe` with the old key and an empty password into `$w/old.sig`; it must verify against the `pubkey` of `tauri.conf.json` with the verifier of step 6. Else stop: this is not the key the app trusts.
2. **Backup first** (real run): `cp -p` the key to `~/.tauri/iketerm.key.h6-backup`, `chmod 600`. Outside the repo, in a folder the fence denies. It is kept until `--finish`.
3. Decode: `base64 -D -i <key> -o $w/sk`.
4. **Password into the keychain:** `security add-generic-password -s <service> -a iketerm.key -l "ikeTerm updater key password" -w`, with `-w` last, so `security` asks for the value twice on the TTY. The value is never on argv; the owner pastes it from the password manager. The item lands in the default keychain, which step 0 checked is the login keychain (a keychain path after `-w` would be taken as the password).
5. **Re-encrypt:** `minisign -C -s $w/sk`. The owner presses Enter at the current password prompt (the key has an empty password or none) and pastes the same password twice. Then `base64 -i $w/sk | tr -d '\n' > $w/key.new`: one line with no trailing newline, so `$(cat)` in `release.sh` and a paste into the GitHub secret see the same bytes.
6. **Verify** (function `check <key file>`, used again in step 7):
   - `pw=$(security find-generic-password -s <service> -a iketerm.key -w <login keychain>)`, a probe file `$w/probe` with fixed text.
   - Empty password, then `"$pw"x`: `TAURI_SIGNING_PRIVATE_KEY="$(cat <key file>)" TAURI_SIGNING_PRIVATE_KEY_PASSWORD=<that> npx tauri signer sign $w/probe </dev/null` must exit non-zero and leave no `$w/probe.sig` (stdin closed so a prompt fails instead of waiting). This is AC4's negative half.
   - Keychain password: the same call with `"$pw"` must write `$w/probe.sig`. `unset pw` right after.
   - **Verify the updater's way:** decode the `pubkey` value and the `.sig` with `base64 -D` into `$w`, then run a verifier that the script writes into `$w/verify` (a 15-line crate on `minisign-verify = "=0.3.0"`, built with `cargo run --offline`; the crate is in the local registry). It repeats `updater.rs:1902-1907` of `tauri-plugin-updater` 2.14.0: `PublicKey::decode`, `Signature::decode`, `verify(data, &sig, true)`. Exit 0 is pass. The public key comes from `tauri.conf.json`, never from the `.pub`, so a pass also proves AC6. The verifier also checks that the key id of the new signature equals that of `$w/old.sig` (bytes 3 to 10 of the decoded signature line), and that `$w/old.sig` still verifies.
7. **Swap** (real run): write `$w/key.new` to `~/.tauri/iketerm.key.tmp`, `chmod 600`, `mv -f` over `~/.tauri/iketerm.key`. Run `check` again on the swapped file, read with `$(cat "$key")` exactly as `release.sh` reads it. Pass: keep the backup (AC7). Fail: **rollback**: `mv` the backup back, `security delete-generic-password` the item, exit non-zero. A failure before the swap needs no rollback: the real key was never written; the script deletes the item, the backup and `$w`.
8. Print the owner's next steps (section 8.2 order), nothing else.

Steps of `--finish` (only after AC7's secret check and AC9 are green):
0. **The key that stays works:** the key file exists and is not the old one; after step 1 matches, a probe is signed with the backup (empty password) and with the key file (`check` of the real run). A failure keeps the backup.
1. **Password re-check (B1):** `read -rs` the password from the owner (pasted from the password manager), read the keychain value into another variable, compare in the script, `unset` both, print only `match` or `differs`. On `differs` stop: the backup stays, and the owner corrects the password manager entry, never the item (the key was made with the item's password), before anything is deleted.
2. **Patterns** (never on argv): from the backup, write into `$w/patterns` two 32-character slices from the middle of each of the two encodings of the old key (the one-line Tauri file, and the secret key line of the decoded minisign text), each slice chosen without `/` so a JSON-escaped copy still matches. The protected key shares none of them (its encrypted bytes differ).
3. Delete the backup and any leftover `~/.tauri/iketerm.key.tmp`.
4. **Find copies, whole or embedded:** `scripts/find-copies.py` reads every file under `$HOME` and `$TMPDIR` in blocks (`$TMPDIR` holds `/var/folders/...` and a `$w/sk` of a run killed before its trap). It replaced `grep` on 2026-12-25: grep reads whole lines and did not get through a disk image. A search that does not finish keeps the backup. It finds whole files (with or without a trailing newline) and copies inside larger ones: `~/.zsh_history`, `.env` files, `~/.claude/projects/*.jsonl` transcripts, notes. It prints paths only, never content. For a path whose whole content is the old key it asks "delete? [y/N]"; for a larger file it prints the path for the owner to clean by hand. Folders that macOS privacy refuses (Desktop, Documents, when the owner answers no) and files that are in the cloud only are reported as not searched. The backup is deleted only after a last "y" from the owner.
5. Print whether Time Machine has local snapshots or a backup disk (`tmutil listlocalsnapshots /`, `tmutil destinationinfo`): those hold the old file until they expire, and deleting them is the owner's call. Delete `~/.tauri/.h6-rehearsal-kdf`.

`rm` on APFS does not scrub the blocks; the removed files are gone from the file system, not from the disk. This is a known limit (risk R4), not handled.

### 8.2 `release.sh`, `windows-build.yml`, and the order of steps

**`release.sh`.** Right after `add_windows=${1:-}` (line 21), before any `git` or `gh` call, and only when the argument is not `--add-windows`:

```bash
login="$HOME/Library/Keychains/login.keychain-db"
if [ "$add_windows" != "--add-windows" ]; then
  [ -f "$key" ] || { echo "no updater key at $key"; exit 1; }
  pw=$(/usr/bin/security find-generic-password -s ikeTerm-updater-key -a iketerm.key -w "$login" 2>/dev/null) || pw=
  [ -n "$pw" ] || { echo "no updater key password in the login keychain (service ikeTerm-updater-key, account iketerm.key): run scripts/updater-key-password.sh"; exit 1; }
fi
```

Line 54 becomes `TAURI_SIGNING_PRIVATE_KEY=$(cat "$key") TAURI_SIGNING_PRIVATE_KEY_PASSWORD="$pw" npm run tauri build`, followed by `unset pw`. The prefix assignment puts the value in the environment of that one command only; `pw` is never exported. The Tauri CLI reads the password from the environment only, so the build process tree holding it cannot be avoided (risk R2). `security` is called by its absolute path, with no override.

**`scripts/release.check.sh`** (AC1 to AC3). A `security` stand-in in a copy of the script, and stand-ins on `PATH` for `git`, `gh` and `npm`; each records its argv and environment into the test folder; `TMPDIR` points into the test folder so `mktemp -d` lands there. Cases: (1) full release, `security` answers a canary, `npm` records its environment and exits 1 to stop the script: the canary is in the `npm` record and in no other record, output or file; (2) `security` exits 44: exit code non-zero, no `gh` and no `npm` record; (3) `--add-windows`: no `security` record. Run by a `ci` step on macOS only (`if: runner.os == 'macOS'`), and by the EM.

**`windows-build.yml`** (AC8, AC18). Since 2026-12-24 a step right after `npm ci` signs a probe file with the two secrets, so a password that does not open the key fails in about a minute, and the job may take 80 minutes (a slow machine passed 40). The job gets `environment: release` and `permissions: contents: read`; the checkout gets `persist-credentials: false`; `cache: npm` and the `rust-cache` step are removed (the job that signs builds from a clean runner). The build step becomes `shell: bash`, reads both secrets (now environment secrets, same names), and starts with `[ -n "$TAURI_SIGNING_PRIVATE_KEY" ] && [ -n "$TAURI_SIGNING_PRIVATE_KEY_PASSWORD" ] || { echo "::error::the release environment lacks TAURI_SIGNING_PRIVATE_KEY or TAURI_SIGNING_PRIVATE_KEY_PASSWORD"; exit 1; }`. The guard makes the result independent of whether a protected key would sign with an empty password. The environment's branch rule checks the branch the workflow runs from (`--ref main` in `release.sh`), not the `ref` input that is built; a run from another branch gets no secrets. `release.sh` now waits in `gh run watch` until the owner approves the run on its page (a line of the `release` skill).

**Order.** Release freeze from step 1 until step 8 is done.
1. Owner, on the GitHub web page of `hakienit/ikeTerm`, **before the commit of step 2** (a workflow that names a missing environment makes GitHub create it with no rules): Settings, Environments, New environment `release`; Deployment branches and tags: selected, `main` only; Required reviewers: the owner, with "Prevent self-review" off. Settings, Actions, General: "Send secrets and variables to workflows from fork pull requests" is off. The EM then checks AC19's two `gh api` calls.
2. EM: commit T1, T2, T3 (section 9) after `security-reviewer`, `code-reviewer` and a green `ci`. Both changes fail closed: `release.sh` stops at the keychain check, `windows-build` at its guard (the environment has no secrets yet).
3. Owner: `brew install minisign`; make and save the password in the password manager.
4. Owner: `bash scripts/updater-key-password.sh --rehearse`. A failure stops here, nothing touched.
5. Owner: `bash scripts/updater-key-password.sh`.
6. Owner, Settings, Environments, `release`, Environment secrets: add `TAURI_SIGNING_PRIVATE_KEY` with the content of the new `~/.tauri/iketerm.key` (`pbcopy < ~/.tauri/iketerm.key`, paste, then `pbcopy < /dev/null`), and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`, filled from the password manager. Then, Settings, Secrets and variables, Actions: delete the repository secret `TAURI_SIGNING_PRIVATE_KEY` (it holds the old key without a password). The EM only names these secrets and pages, and runs AC7's `gh secret list` check, which must pass before step 7.
7. EM: `gh workflow run windows-build.yml --ref main -f ref=<main sha>` (publishes nothing); the owner approves the run on its page; `gh run download` lists the `.exe` and `.exe.sig` (AC9).
8. Owner: `bash scripts/updater-key-password.sh --finish` (AC7).

A release started between 2 and 5 stops at the keychain check before any `gh` call. One started between 5 and 6 builds and signs macOS, then `windows-build` fails at its guard, so `gh run watch` stops the script before anything is published.

### 8.3 Pinning

For each of the six refs, the EM runs, with `gh` logged in:
1. `gh api repos/<o>/<r> --jq '[.full_name, .fork]'`: the canonical name (`Swatinem/rust-cache`), `fork` false.
2. A tag: `gh api repos/<o>/<r>/git/ref/tags/<t> --jq '.object.type, .object.sha'`; while the type is `tag`, follow `gh api repos/<o>/<r>/git/tags/<sha>`. `dtolnay/rust-toolchain@stable` is a branch, not a tag: it is pinned to the head of `master` (`gh api repos/dtolnay/rust-toolchain/git/ref/heads/master --jq .object.sha`), with the comment `# master`.
3. A second source: `git ls-remote https://github.com/<o>/<r> refs/tags/<t> 'refs/tags/<t>^{}'` (the peeled line wins) or `refs/heads/master`. It must give the same hash.
4. `gh api repos/<o>/<r>/compare/<ref>...<sha> --jq .status` is `identical`, and `gh api repos/<o>/<r>/commits/<sha> --jq .sha` answers the same hash. GitHub serves a fork's commit under the parent's URL, so a hash is only taken from the parent's own ref, never from a link, a search or a README.
5. The hash, the ref and the commit date go into the ticket table (AC13). The line becomes `uses: <o>/<r>@<sha> # <ref>`; the owner/repo text before `@` stays as written.
6. `dtolnay/rust-toolchain` at a `master` commit has no channel of its own: every one of its steps gets `toolchain: stable` in its `with:` block (adding the block where there is none). AC14's `rustc --version` line checks the result.

A bump at release time repeats 1 to 6 for the ref that moves (decision 4); the `release` skill says so in one line.

**`scripts/actions-pinned.mjs`** (AC12). Node, no dependency, works on all three runners (it runs inside `npm run check`, which `windows-build` also runs). It reads every `.github/workflows/*.yml`:
- It matches `^\s*(?:-\s+)?uses:\s*(\S+)(.*)$` (the `- name:` then `uses:` form of `real-app-e2e.yml` included). It accepts only a value matching `^[\w.-]+\/[\w.-]+(\/[^@\s]+)?@[0-9a-f]{40}$` with a rest matching `^\s+#\s*(\S+)`. A `./` action is refused.
- It keeps one hash per `owner/repo` (case-insensitive) and comment ref across all files; a second hash for the same pair is refused.
- It refuses a workflow whose text has `pull_request_target` or `workflow_run` as a trigger key.
- It prints `file:line` and the reason of each refusal and exits 1.

Before scanning, it asserts its rules on inline strings (one good line, `@v7`, a 39-hex hash, a hash with no comment, a `./` action, two hashes for one pair, a `pull_request_target` trigger); a failing assertion exits 1. Added to the end of `npm run check`.

### 8.4 The audit job

A job `audit` in `ci.yml`, no `needs`, needed by no job, on `ubuntu-latest`, `timeout-minutes: 15`, `permissions: contents: read`, no `secrets.`:
- `actions/checkout` and `actions/setup-node` (pinned, `node-version: 22`).
- One `shell: bash` step: `cargo install cargo-audit --locked --version <x.y.z>` (the version current on crates.io when built, recorded in the ticket; the runner's own `cargo` is enough). Then append to `$GITHUB_STEP_SUMMARY` a heading, `cargo audit --version`, the output of `cargo audit --file src-tauri/Cargo.lock` and its exit code, `npm --version`, the output of `npm audit --omit=dev` and its exit code, each in a code block. Both tool calls end in `|| true` after the exit code is kept. `npm audit` reads `package-lock.json` alone; no `npm ci`.
- The job has `continue-on-error: true`, so nothing in it (the `cargo install`, a timeout, a runner failure) can turn the `ci` run red; a red run would make `release.sh` (lines 34-35) refuse to release.

A tool that cannot run (the advisory database cannot be fetched) also leaves the run green: the summary shows its exit code. Reading the summary is a line of the `release` skill.

### 8.5 Risks

- **R1. A lost password strands installed apps.** The GitHub secret cannot be read back; the keychain item and the password manager entry are the only copies. Lose both and only a new key with a manual reinstall remains. The owner saves the password before step 4.
- **R2. The whole build tree sees the key and the password.** `npm`, the Tauri CLI, `cargo` and every build script and proc macro of every crate get both in their environment, on the Mac and in the Windows build step. This is already true of the key today. The fix is a build with `createUpdaterArtifacts` off and a signing step of its own (easy on Windows; macOS needs its own `.app.tar.gz`): out of scope, a later ticket.
- **R3. An unfenced process of the same user reads both, an agent included.** The keychain item trusts `/usr/bin/security` with no prompt, so the Bash of an unfenced run (any run on Windows, a run with no fence asked for, a Terminal tab) reads the password, and `~/.tauri/iketerm.key` is a file. The password protects copies of the key at rest (backups, Time Machine, old secret values, another machine), not against agents. This is the H4 boundary that decision 2 chose; fenced runs reach neither (both folders are denied). An item that asks on every read (`-T ""`) was not taken: decision 2 keeps the H4 rule, and it would add one dialog per release.
- **R4. Deleting is not revoking.** Copies on other machines, in Time Machine, in anything that read the old GitHub secret, and blocks `rm` did not scrub still sign updates the app accepts until a rotation. If the old key has no KDF at all, any stale copy, the old repository secret included, signs with any password: hence AC7's secret check blocks step 7.
- **R5. The tool is unproven on a Tauri key.** Whether `minisign -C` reads a key with an empty password, and whether the re-encoded file is accepted by `tauri signer` and `tauri build`, is not known. The KDF comparison with the throwaway key, the rehearsal and the verification before the swap gate it.
- **R6. The clipboard** holds the protected key during step 6; a clipboard history keeps it. It is the protected key, and the owner clears the clipboard right after pasting. The password is filled from the password manager, not through the script.
- **R7. Pinned actions get no fixes by themselves** (decision 4). The bump is a line of the `release` skill.
- **R8. Release freeze** from step 1 to step 8 of section 8.2.
- **R9. Every release now waits for the owner's approval** of the `windows-build` run; a release left in the background stalls in `gh run watch` until then.

**Security review.** `security-reviewer` reads T3 (the key script, before the owner runs it), T2 (`release.sh` and its test) and the `windows-build.yml` part of T1. The pinning and the audit get `code-reviewer` only.

## 9. Task split

All files are the EM's (`scripts/`, `.github/`, `package.json` script line, docs, the skill). No Tauri command or event changes; no contract between engineers.

| Task | Files | Covers | Tier | Security flag |
| ---- | ----- | ------ | ---- | ------------- |
| T1 Pin, check, audit, Windows job | `.github/workflows/ci.yml`, `host-spike.yml`, `real-app-e2e.yml`, `windows-build.yml`; `scripts/actions-pinned.mjs`; `package.json` (the `check` line) | AC8, AC12 to AC18; the macOS step that runs `scripts/release.check.sh` | standard | yes (`windows-build.yml`) |
| T2 Release script | `scripts/release.sh`, `scripts/release.check.sh` | AC1 to AC3, AC10 | critical | yes |
| T3 Key script | `scripts/updater-key-password.sh` (`--rehearse`, real, `--finish`) | AC4, AC6, AC7 (the procedure) | critical | yes, before the owner runs it |
| M Manual | none (owner: section 8.2 steps 1, 3 to 6 and 8, the approval in 7; EM: AC19's `gh api` after step 1, AC7's `gh secret list` after step 6, step 7) | AC5 (next release, phase QA), AC7 (GitHub half), AC9, AC19 | n/a | the owner alone handles the values |
| T4 Docs, after the owner's steps | `README.md`, `.claude/skills/release/SKILL.md` (password, keychain item, pin bump, read the audit summary), `HANDOFF.md`, the D13 row of `docs/product-goal-v3-plan.md`, finding 10 of `docs/product-goal-v3-security.md` | AC11 | standard | no |

T1, T2 and T3 run together, after the owner's step 1; T4 is after step 8 and adds to the `release` skill the approval of the `windows-build` run. Owner only: section 8.2 steps 1, 3 to 6 and 8 (the environment and the fork setting, installing minisign, the password, the three script runs, the two environment secrets and the deletion of the repository secret, the copies to delete or clean), the approval in step 7, and AC5 at the next release. Checks: `node scripts/actions-pinned.mjs`; `bash scripts/release.check.sh`; `bash -n` on both scripts; the `ci` run of the commit (AC14 to AC16); `windows-build` by hand (AC9).
