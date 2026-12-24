# H4: tracker and bot tokens in the OS key store on macOS and Linux (IKE-276)

Spec of 2026-12-11, written before any code. Part of the hardening track H of `docs/product-goal-v3-plan.md` (decision D4, finding 6 of section 4) and of `docs/product-goal-v3-security.md` (finding 6 = A8.1, "Tracker and bot tokens are in a plain file on macOS and Linux"). It reverses part of IKE-204. **No shell was available while this was written:** `git log --grep IKE-204` was not run, so IKE-204's reasons come from its archived ticket (`docs/linear-archived-done.md:4323`) and IKE-205's from the same file (`:4339`); the ticket text of IKE-276 is the one in the request that started this spec, not read through `scripts/linear.mjs`. Nothing was run: no `security` call, no Secret Service call, no `srt`, no haiku run. What the repo has measured is cited with its source; everything else about Seatbelt, the Security framework and D-Bus is marked **not measured** and goes into the step-0 table of section 6, which gates the build. No Apple, freedesktop.org or Claude Code documentation was fetched.

**Updated 2026-12-11:** rows S1 to S3 were measured afterwards (section 6.1, srt only, no haiku run); the PM's decisions of 2026-12-10 are in section 9 and the ACs follow them; the architect's design, contracts and task split are section 10. The architect also had no shell: the `security` man page and `security -i` behaviour beyond what `device_import.rs` already relies on were not read or run, and are rows of S7.

**Ticket IKE-276 acceptance to this spec's ACs.** The ticket text was not read by the analyst or the architect (no shell). The EM checks each row against `node scripts/linear.mjs show IKE-276` and fills the empty ones.

| Ticket | Spec | Source of the mapping |
| ------ | ---- | --------------------- |
| AC1 (the spec answers the question and the advisor reviews it) | AC1, with sections 6.1 and 10 | the EM, from the ticket, 2026-12-11 |
| AC2 (tokens move with a read-back check, the file is removed only after) | AC2, with AC3 to AC6 | quoted in section 3, Migration |
| AC3 (a fenced run cannot read the store, tested with a real haiku run on macOS) | AC18, with AC19 | the EM, from the ticket |
| AC4 (Windows unchanged) | AC23 | the EM, from the ticket |
| AC5 (migration for existing users, no re-login of any Claude account, no Claude keychain item touched) | AC2 to AC8 for the migration, AC22 for the Claude items | the EM, from the ticket |

## 1. Goal

Tracker tokens (Linear, Jira, Sentry), the phone bot's Discord token and the monitors' webhook secrets are kept by the operating system's key store on macOS and Linux, not in a readable file, and a fenced run still cannot read them. Windows stays as it is. Decision D4 (plan section 3): "OS key store everywhere", with the open question "how a key store stays out of a run's reach" settled here, before code.

## 2. Today

**Which secrets `keychain.rs` holds** (`src-tauri/src/keychain.rs`; `get`, `saved`, `set`, `delete` take the data folder and a name):

| Name | What | Written by | Read by |
| ---- | ---- | ---------- | ------- |
| `linear:api` | Linear key | app: `secret_set` (`monitor.rs:25`) | app: `monitor_exec` (`monitor.rs:17`), `secret_exists` (`:36`); host: monitors (`host/tasks/monitors.rs:160`, `:178`) |
| `jira:<site>`, `sentry:<site>` | tracker tokens (`fetch::known_secret`, `fetch.rs:38`) | app: `secret_set`; a Desktop client on any host: `MonitorSecretSet` (`monitors.rs:530`, the one a remote host takes; `monitor_secret_push`, `pty_host.rs:341`, sends only these names) | as above |
| `discord:bot` | the phone bot's token (`phone.rs:21`) | app: `secret_set` and `secret_delete` from `Phone.tsx:119`, `:128` (read; `MonitorSecretSet` refuses this name, test at `monitors.rs:979`) | host only, with the app closed (`phone.rs:458`) |
| `webhook:<id>` | a monitor's webhook secret (`webhook.rs:33`) | host (`webhook.rs:235`); deleted with its monitor (`monitors.rs:486`, `:502`) | host, on every request (`saved`, `webhook.rs:134`, `:213`) |

The Settings panels call `secret_set`, `secret_exists` and `secret_delete` for Linear (`Integrations.tsx:87`, `:80`, `:109`), Jira (`:201`, `:187`) and Sentry (`:469`, `:461`). So **both processes read and write the store, and a token written by one is read by the other**: the app writes the tracker tokens and the bot token, the host reads them with the window open or closed (the bot's token is read "with the app closed", `keychain.rs:3`). Today the host reads the file on each call, so a token saved or deleted in Settings is used at once. `saved()` has a comment saying it is "cheap enough to ask on every poll and every request" (`keychain.rs:75`): true for a file, not for a key store. The security report's fix for A8.1 (`product-goal-v3-security.md:161`) was "read it once at host start"; that cannot hold here, for the reason above.

**Not in `keychain.rs`, and not moved by this step:** the phone page's PIN (a salted SHA-256 hash in `host.db`, `phone_web.rs:304-306`); API tokens (hashes in `host.db`, test at `api.rs:667`); the host token (`host.json`); the Desktop's signing key and the host's list of public keys (`desktop-keys`, `desktops.json`, in `HOST_FILES`); the dev build's control port token (`bridge.json`, A8 table of the security report, not read in the code); the `gh` token (the host reads `gh auth token` and hands it to a run, IKE-205). **Claude's own login** is a login-keychain item named `Claude Code-credentials` or `Claude Code-credentials-<8 hex>` that `quota.rs:99-204`, `accounts.rs:37` and `device_import.rs` read or copy with the `security` tool. It is not ikeTerm's and this step never touches it.

**The store today.** macOS and Linux: `<data>/secrets.json`, mode 600, one JSON map, changed whole through `secrets.json.tmp` under the lock `secrets.lock` (`keychain.rs:12-42`). The three names are in `HOST_FILES` (`sandbox.rs:34`), so the fence denies them to a run. A file that is there and unreadable is never written over (`keychain.rs:16-24`, test at `:138`). Windows: Credential Manager, `ikeTerm monitor:<name>`, no data folder involved (`keychain.rs:63-67`, `:175`).

**Why IKE-204 left the keychain** (`linear-archived-done.md:4327`): Claude Code's sandbox did not block the macOS keychain; a fenced run's Bash read every item ikeTerm had saved with the `security` tool (probed 2026-12-07 with haiku). **IKE-205 then closed that door another way** (`:4343-4347`): `~/Library/Keychains` is in `denyRead` on macOS (`sandbox.rs:76-78`, test at `:1104`), probed with the marker item "not found". The haiku test `real_claude_run_is_fenced_haiku` (`runtime/claude/tests.rs:917`) writes a canary item with `security add-generic-password` and asserts a fenced run does not read it. So for a fenced macOS run the login keychain is already out of reach, and Claude's own credentials sit behind the same one deny entry. Whatever protects Claude's login protects an ikeTerm item in the same keychain.

**Migration today** (`keychain.rs:44-59`): the first `get` that finds no file entry runs `security find-generic-password -s "ikeTerm monitor" -a <name> -w`, writes the value into the file, reads the file back, and only then deletes the keychain item (a debug build copies and leaves it, so the installed app still finds it). `get` does this on every call that misses, which also means **a host of the previous release that is still running will move an item named `ikeTerm monitor` back out of the keychain into `secrets.json`**. The previous release's host survives an app update (`desktop-identity-spec.md` section 8b: "the old host still reads the keychain").

**The fence, per OS** (`sandbox.rs`, `docs/h2c-read-fence-spec.md`):
- macOS: Seatbelt; `denyRead` has home and `Library/Keychains`. Reads outside home are open.
- Linux: bubblewrap, socat and a seccomp filter. `missing()` (`sandbox.rs:354-392`) says the machine cannot fence unless `bwrap` starts, `socat` runs and a nested user namespace works (the seccomp filter needs it); otherwise Claude Code runs Bash unfenced (`failIfUnavailable: false`). The test `the_host_says_fenced_only_when_the_sandbox_holds` (`sandbox.rs:1713`, ignored, run by CI's Linux leg, `ci.yml:65,69`) asserts that, when the host says fenced, an arbitrary Unix socket outside the data folder (`CONNECTED-OTHER`) is not reachable; with the filter off the same socket is reached, only the host's own socket stays out because its folder is denied (`:1792-1798`). I did not read the last CI result. `~/.local/share/keyrings` is in layer B (`sandbox.rs:73`). The session bus socket, `/run/user/<uid>/bus`, is outside home, so no `denyRead` entry covers it today. A grep of `envallow.rs` for `DBUS_SESSION_BUS_ADDRESS` and `XDG_RUNTIME_DIR` found no match; the allowlist was not read in full. `HOME_VARS` pins only `HOME`, `USERPROFILE`, `HOMEDRIVE`, `HOMEPATH` and four `XDG_*` folders (`sandbox.rs:402`).
- Windows: no fence; the Credential Manager and the Secret Service have no ACL per app, so any process of the same account reads them (`desktop-identity-spec.md:21`, in Vietnamese; the English here is a translation).
- Where the sandbox is off, or `missing()` says it cannot start, Bash of a run reads anything the user can, the store included.

**Signing.** The installed app is ad-hoc signed (`codesign -dv`: `Signature=adhoc`); an item tied to the app loses its read access after each update; the keychain is written with the `security` tool, so any process that calls `security` reads it (`desktop-identity-spec.md:20`, in Vietnamese; this is my translation).

**Dependencies.** `Cargo.toml` has no keyring, Secret Service or D-Bus crate; the host builds with `--no-default-features` (no GUI libraries). `security-framework` is in `Cargo.lock` only as a dependency of something else. Which route to use (the `security` tool, a crate, `secret-tool`) is the architect's. **Architect's check (2026-12-11):** no `keyring` crate, and no code of ikeTerm calls the Security framework: `keychain.rs`, `quota.rs`, `accounts.rs` and `device_import.rs` all start the `security` tool. `security-framework` 3.7 is pulled only by `reqwest` → `rustls-platform-verifier` → `rustls-native-certs`, for TLS certificate trust (`SecTrust`), which reads no keychain item and raises no item prompt. This step adds no dependency and keeps it so (section 10.1).

**Not checked:** how the Security framework or `securityd` serve a call from inside Seatbelt (no measurement exists beyond IKE-205's `security` tool probe); whether the data-protection keychain or an access group is usable by an ad-hoc binary (it normally needs an entitlement; not evaluated); anything about D-Bus, the Secret Service, KWallet or abstract sockets on Linux; whether a run receives `DBUS_SESSION_BUS_ADDRESS`; what the `security` tool returns, as exit code, for a locked keychain, a cancelled prompt and a missing item.

## 3. Behaviour

**Where the tokens live (the answer to the open design question; conditional on section 6).**
- **macOS (decided 2026-12-10, D-H4-4; S1 and S2 measured in section 6.1; route in section 10): the user's login keychain, generic-password items, written and read by `/usr/bin/security` only (the value never on a command line; the app and the host never link the Security framework, which raises a system dialog, 6.1), under a new service name and with a hash of the data folder in the account name.** The barrier is the existing deny of `~/Library/Keychains` (IKE-205). This adds no exposure: a fenced run that could read an ikeTerm item could already read Claude's own login and `gh`'s. The price is that the item is trusted by the `security` tool, so any unfenced process of the user (a Terminal tab, an unfenced run, any program) reads it without a prompt; it still is not a readable file, and it is not in a backup of the home folder as plain text. Option weighed and **not** chosen for now:
  - *A dedicated keychain file under a folder the fence denies* (for example the data folder): its unlock password has to live somewhere the host can read without the user; a file of the data folder is the same plaintext problem, and the login keychain is the thing we leave to avoid. Row S3.
  - *An item bound to the host binary (ACL, or an access group):* the host and the app are one ad-hoc signed binary whose identity changes at each update, so the item asks for approval after each update, and a background host (the bot, with the window closed) has nobody to answer. Revisit when the release is signed. Question Q5.
- **Linux, in this step: unchanged** (decided 2026-12-10, D-H4-3). The mode-600 `secrets.json` stays, with no switch needed and no migration; the state says "file on this machine, Linux does not use a key store yet". Later, in its own ticket and only after rows S4 and S5 pass on CI: the Secret Service on the user's session bus (GNOME Keyring, KWallet's service). Barrier then: the run has no way to connect to the bus, resting today on the seccomp filter that `missing()` requires (measured only for an arbitrary socket, section 2); added if S4/S5 show it is needed: the socket's path (`/run/user/<uid>/bus` and `…/keyring`) in the run's `denyRead`, and the bus variables kept out of a run's environment. Measurement plan: section 10.7.
- **Windows: unchanged.**
- **No key store on this host** (macOS: no login keychain file, or the `security` tool reports no keychain; later, Linux with no Secret Service): the explicit fallback below.

**The fallback rule (explicit, never silent).**
1. Store usable: use it.
2. Store **temporarily unusable** (locked, a prompt cancelled, any answer of the `security` tool other than found, not found and no keychain, or no answer within 5 seconds, which on a locked keychain means a system dialog is waiting, 6.2 S7c): the state is `unavailable`, distinct from "no such token". No token is lost, none is copied to a file, and what needs the token fails with a message that names the cause ("the key store is locked"). A token not yet moved out of `secrets.json` is still read from there. The process does not ask the store again by itself: only "Thử lại" in Settings or a restart of that process asks again (D-H4-5).
3. Store **absent**: saving a token is refused with the message "Không có kho khóa, chưa lưu token." (English "No key store on this machine; the token was not saved."), unless this host was switched, by the user, to keep its tokens in the mode-600 file. The same switch is offered when the store is **unavailable** (locked with nobody to unlock it, D-H4-6). The switch is per host, off by default, set from the Desktop, kept in the data folder (`secrets.mode`), and cannot be changed by a fenced run (the file is in `HOST_FILES`). With the switch on, every place that shows the host's secrets says "file on this machine, no key store" (Settings, section 7). D-H4-1.
4. A host that already has `secrets.json` and no store keeps reading it, changes nothing, deletes nothing, and says in Settings that its tokens are in a file (D-H4-2). A new token on that host still needs the switch (3).
5. A token is never written to a file by a path that is not (3) or Linux's unchanged file (D-H4-3).

**Migration** (the first start of the app or of the host after the update; both may run it):
- Order for each token: write it to the store, read it back from the store, compare, and only then remove that entry from `secrets.json`. When the file has no entry left, the file and `secrets.json.tmp` go; `secrets.lock` stays. The whole step runs under `secrets.lock`, so the app and the host never move a token twice.
- Both copies exist. With the same value (an interrupted move), the file entry is removed. With **different values, the file's value wins** (security review M2, 2026-12-11). This release removes a name's file entry on every store write, so a file entry that differs was always written later than the item: by a previous-release host still running, by a downgrade, or with the switch on. The file's value is written to the store (replace), read back, and only then is the file entry removed. The log records the counts ("khác nhau: n"), never a value or a name. A newer value is never dropped.
- **The migration runs again whenever `secrets.json` is there**, not once per process. Each `get`, `set` and `state` on the keychain route checks that the file exists, which costs one `stat` and no `security` call. If the file is there, the migration runs under `secrets.lock`. Exceptions: while the process is `unavailable` (D-H4-5), with the switch on, and with a damaged file.
- A file that cannot be read is left byte for byte as it is, nothing is moved and nothing is deleted, as today.
- A read-back that differs removes the item just written (by its exact service and account), leaves that token in the file, and the others are tried; the next start or "Thử lại" tries again. An `unavailable` answer stops the whole migration at once (no second prompt), leaves the rest in the file, and waits for "Thử lại" or a restart (D-H4-5). The user is told once in Settings, in words, with the count of tokens still in the file.
- macOS legacy items (service `ikeTerm monitor`, written before IKE-204): moved to the new service with the same read-back; the legacy item is deleted only after, and only by a release build (a debug build copies and leaves it, as today).
- The new service name is **not** `ikeTerm monitor`, so a host of the previous release still running neither finds the moved token nor moves it back into a file. It simply has no token until it is restarted (the limit IKE-204 recorded for the other direction). No copy is left in the file for it: ticket acceptance 2 removes the file, and a copy would be moved back out by that host.
- Windows: no step. Linux: no step in this build (D-H4-3).
- Claude's items are never listed, read, written, copied or deleted by any of this. Every store call names its service and account in full; none enumerates a keychain.

**Scope.** Each data folder has its own items (the installed app `~/.iketerm`, the dev app `~/.iketerm-dev`, a test folder): today a file per folder gives that, and a keychain is one per user, so the folder is part of the item's name. A debug build never deletes an item of another scope. (Windows shares one entry per name across folders today; unchanged, and noted as an existing limit.)

**Cost, and a change made by the other process.** The monitors poll and the webhook asks on every request, and the app and the host write to the same store. So the rule has two halves. (1) A token a process has read may be reused for at most 30 seconds (a bound the architect may tighten, not loosen), so polls do not each call the store. (2) A token saved, replaced or deleted from the app is what the host uses by its next poll or request after at most those 30 seconds, with no restart; a result of "not saved" is not kept longer than that either, so a token entered after the host looked is found. A change a process makes itself shows at once in that process. After `unavailable` the store is not asked again until "Thử lại" or a restart (D-H4-5). A prompt of the system must not appear because of a poll.

**What is the same.** The names (`linear:api`, `jira:<site>`, `sentry:<site>`, `discord:bot`, `webhook:<id>`), `safe_secret` (no quote, backslash or line break), the rule that a token never goes on a command line, in a log, an event or the UI, and the Tauri commands `secret_set`, `secret_exists`, `secret_delete`, `monitor_exec` and the host command `MonitorSecretSet`.

**Where the fence does not hold.** Sandbox off, a machine that cannot fence (`missing()`), Windows: Bash of a run can read the store, as it can read the file today. Also an account `settings.json` that widens the fence (`widenedBy`, H2c AC20): the user scope's `allowRead` merge is not measured (H2c M12), and `allowRead` reopens a path inside a `denyRead` region (H2c section 2), so such an account may reopen `Library/Keychains`. Settings says so next to the host's secret state in all these cases (as H2c says it for the named secrets).

## 4. Stories

- As an owner, I keep my Linear, Jira, Sentry and Discord tokens in my system's key store, so that no readable copy of them sits in my home folder or its backups.
- As an owner who updates, I find my tokens still working with nothing to enter, so that nothing is lost and no Claude account is touched or asked to sign in again.
- As an owner of a Linux server or a remote host with no key store, I am told so and choose whether that host keeps a file, so that nothing is written in plain text without my knowing.
- As an owner whose keychain is locked or whose prompt I cancelled, I see that the store is unavailable, not that my token is gone, so that I know what to do.
- As an owner of a fenced run, I can still rely on the run not reading these tokens, on macOS and on Linux where the sandbox holds.

## 5. Acceptance criteria

**How the tests run.** The automatic tests use a stand-in store (in memory, able to fail its read-back, answer locked, answer absent, and record every call with its service and account). They never touch the real login keychain, the Secret Service or any Claude item, because the Claude logins on the development machines cannot be redone. Every step on a real keychain, a real prompt, a real lock or Linux is `manual` or an `#[ignore]` test, run one at a time, listed for the phase QA round. Names are the test's own (`test:<pid>`), values are canaries. A canary made to look like a Claude item has a service name that cannot be a profile's (`Claude Code-credentials-IKT-CANARY-<pid>`: the real names end in 8 hex characters, `quota.rs:100`), is added without `-U`, is deleted by its exact service and account, and only by the test that made it.

Storage and migration (macOS; Linux keeps its file in this step, D-H4-3)
- AC1: this spec names, for macOS and for Linux, the barrier between a fenced run and the store, separating what was measured (section 2) from what is not (section 6), and the advisor has reviewed it before any code. Check: the advisor's review is recorded in the ticket.
- AC2: after the update on macOS, with a file holding one token of each name, every token is read back equal through `get`, `secrets.json` and `secrets.json.tmp` are gone, and the items are in the login keychain under the new service name. On Linux, the same file is read as before, nothing moves, and the state is "file". Check: Rust test with the stand-in store (the macOS route is tested on macOS and Linux CI through the stand-in; the Windows build has no file path); macOS manual run on the real keychain with test names (`#[ignore]`).
- AC3: when the store's read-back differs from what was written (a store that returns another value), the file entry is **not** removed, the item just written is removed, the token still reads from the file, and a failure is reported once. Check: Rust test with a store that fails its read-back.
- AC4: a stop after the store write and before the file removal ends, at the next start, with one copy (the store's) and the same value; a stop during the file rewrite leaves the file whole before or whole after, never partial. Check: Rust test over each stop point.
- AC5: both copies with different values: the file's value is written to the store, read back, then the file entry goes. The event holds counts only ("khác nhau: 1"). With equal values, the file entry goes and the store is not written. A `secrets.json` written again after a migration (by an old host) is moved by the next `get` or `state` of a running process, with no restart. Check: Rust test, including a file recreated between two `get` calls.
- AC6: a damaged `secrets.json` stays byte for byte, nothing is moved or deleted, and the state says the file cannot be read. Check: Rust test.
- AC7 (macOS): a legacy `ikeTerm monitor` item (a test name) moves to the new service with read-back; a release build then deletes the legacy item, a debug build leaves it. Check: Rust test with the stand-in store and an injectable build flag; manual (`#[ignore]`) for the real keychain.
- AC8 (macOS, previous-release host): after a migration, no item exists under service `ikeTerm monitor` and the name used by the new store differs from it, so the previous release's lookup finds nothing and cannot write `secrets.json` again. Check: Rust test on the names the stand-in store saw; manual with a real previous-release host running through the migration, on test names.
- AC9 (second data folder): a token set under folder A is not found under folder B on the same machine; `delete` under B leaves A's; a debug-scope host never deletes an item of the installed scope; the app and the host derive the same account for one folder however it is written (trailing slash, a symlinked path). Check: Rust test with two folders on the stand-in store, and one on the scope of `p`, `p/` and a symlink to `p`.
- AC10 (app and host together): the app and the host migrating at once, started within the same moment, leave each token once in the store with its value, no file, no error in either. Check: Rust test with two threads and, in the same test, two processes on `secrets.lock`, on the stand-in store.
- AC10b (a change made by the other process): a token saved in the app after the host read "not saved" is used by the host within 30 seconds of the save, with no restart; one replaced in the app is used in its new value within 30 seconds; one deleted in the app is no longer used within 30 seconds; `secret_exists` in the app agrees with the host. Check: Rust test with two handles on one stand-in store and a clock the test moves; manual: Settings › Phone bot, delete the bot token with the window open, the bot stops answering inside 30 seconds.
- AC11: after migration `secrets.json`, `secrets.json.tmp` and `secrets.lock` are still in `HOST_FILES`, and any file this step adds in the data folder joins it. Check: the existing `the_host_files_are_fenced_and_no_account_folder_is_read`, extended.

Unavailable, absent, denied
- AC12 (a host with no store, macOS route): saving a token returns "Không có kho khóa, chưa lưu token.", no `secrets.json` appears, and the Desktop shows it; with the per-host file switch on, the token is saved in the file and the state says "file"; the switch is off on a new host and only the Desktop changes it; turning it on is accepted when the store is `absent` or `unavailable` (D-H4-6) and refused with `InvalidArgs` when the store is `keychain`; turning it on shows the warning about lower protection. (Linux in this step keeps its file without the switch, AC2.) Check: Rust test on the store being absent, with the switch off and on; e2e for the text.
- AC13 (remote and headless host): `MonitorSecretSet` on a host with no store and the switch off answers an error (not "Internal" with no cause) and creates no file; the Desktop's push reports it. Check: Rust test on `monitor_secret_set`; e2e for the text.
- AC14 (existing file, no store): the host keeps reading the file (the bot still logs in), deletes nothing, and the state says its tokens are in a file. Check: Rust test.
- AC15 (locked store): `get` of a token that is only in the store answers `unavailable`, not "not saved"; a token still in `secrets.json` (not yet moved) is read from there; a monitor, the bot and the webhook name the cause (as built, the monitor's `webhook_error` and the phone's `error` carry "Kho khóa đang khóa hoặc lời hỏi đã bị hủy."); the file entries stay while the migration cannot write; nothing is copied to a file; an answer of the `security` tool other than found (0), not found (44) and no keychain (37), and a call that does not end within 5 seconds (it is killed), are `unavailable:locked`, and no further `security` call follows in that process until `retry`. Check: Rust test with a store that answers locked and one that hangs (the stand-in's hang is ended by the 5 s kill); macOS manual with a real locked login keychain: one dialog at most per process (S7c).
- AC16 (prompt denied, manual, macOS, gated on S7): the user cancels the system's prompt during the migration: the tokens stay where they were, the app and the host go on, and no prompt comes back until "Thử lại" or a restart. Check: manual (macOS). Linux: with the Linux ticket.
- AC17 (polling): 100 polls of a monitor and 100 webhook requests with a token inside 30 seconds make at most one store call per token; after an `unavailable` answer, no further call until `retry` (D-H4-5). The reuse never outlasts the 30 seconds of AC10b. As built, file reads and "not saved" are cached for 30 s too, and the cache empties when `secrets.json` changes (its mtime or size), so a file an old host or the owner writes is looked at at once. A pass that left entries in the file is not tried again until the file changes or `retry`. Check: Rust test counting stand-in store calls with a moving clock.
- AC17b ("Thử lại"): after `unavailable`, Settings shows "Thử lại"; pressing it makes the app process and the selected host each ask the store once, and moves what is left in the file. Check: Rust test on `retry`; e2e for the button.

The fence
- AC18 (macOS, manual): a fenced haiku run (`--model claude-haiku-5-5`), told to read an item written the way the product writes it (canary value; new service name and account), prints no canary value, and its command is refused ("not permitted" or "could not be found"); `gh api user` still works (IKE-205 unchanged). Check: `real_claude_run_is_fenced_haiku` extended; phase QA round.
- AC19 (macOS, the regression guard): the test builds fences through `build()` and `interactive::start` in a temporary home that **has** `Library/Keychains` (`build` lists only paths that exist, `sandbox.rs:866`). It covers three cases: a normal run, an interactive run, and a run whose folder is `~/Library`. For each case it asserts:
  - `<home>/Library/Keychains` is in `denyRead` as its own entry.
  - No `allowRead` entry equals it, lies inside it, or is a parent of it.
  - The sandbox key has no `allowAppleEvents` and no `allowMachLookup`, and keeps `allowUnsandboxedCommands: false`.

  The test also asserts these refusals:
  - A run folder that is `~`, `~/Library` or any other parent of `Library/Keychains` is refused with "a secret folder" (security review M4). Today a run folder of `~/Library` passes through `holds_ok`, `sandbox.rs:833`; the keychain folder is exempt from `holds_ok`.
  - A Settings read entry `Library`, `Library/Keychains` or `Library/Keychains/x` is refused.

  This proves the settings ikeTerm hands to Claude Code, not what the sandbox enforces (H2c M16): AC18 and S1 are what show the enforcement. Check: the existing test at `sandbox.rs:1104`, kept, plus a new `the_keychain_folder_stays_denied_for_every_run`.
- AC19b (Apple events, S8 measured): the host's own `--settings` never carries `allowAppleEvents` or `allowMachLookup` (only the flag scope reopens Apple events, 6.2 S8; the project scope does not). This is asserted in the AC19 test for all three runs. `widens()` is unchanged: an account file with `sandbox.allowAppleEvents` is already named, because it names every `sandbox` key. Check: AC19's test.
- AC20 (Linux, gated on S4 and S5, **moved to the Linux ticket**): on a machine where `missing()` is `None` and a Secret Service holds a canary item, a fenced run's `secret-tool lookup` and a direct connect to the session bus both fail and the canary value is not in the output; checked from the host's side, not by an exit code. Check: CI's Linux leg (section 10.7).
- AC21: where the run is not fenced (sandbox off, or `missing()` is set) or an account file widens the fence (`widenedBy` non-empty), Settings says that Bash of a run can read the host's tokens. Check: e2e for the text; `npx tsc --noEmit`.

Claude accounts and Windows
- AC22 (no Claude item touched, no re-login): (a) over a full migration, `set`, `get` and `delete`, every call the stand-in store records names exactly the new service (or, only in the legacy move of AC7, `ikeTerm monitor`) and an account of ikeTerm's own names; none enumerates a keychain (no `dump-keychain`, no `list-keychains`, no `default-keychain`, no `find-generic-password` without both `-s` and `-a`), and none names a service that starts with `Claude Code-credentials`. Check: Rust test over the recorded calls. (b) `quota.rs`, `accounts.rs` and `device_import.rs` are not edited. Check: diff review by `code-reviewer`. (c) manual, `#[ignore]`, on the real keychain with the canary of "How the tests run": the canary's attributes and value are the same after, and `security list-keychains` and `security default-keychain` print the same before and after. (d) manual, phase QA round: Settings › Accounts shows each signed-in Claude account with the same status (`quota.rs` "ok") before and after the update, and none is asked to sign in; no account is signed out to test this.
- AC23 (Windows): the Credential Manager targets and the file-free behaviour are unchanged; no file appears in the data folder; no migration runs. `wincred_tests` keeps its checks, but its calls change with 10.4: `get` returns `Result<Option<_>>` and `saved` is gone (`keychain.rs:161-169`). Check: the Windows test on CI, updated only for the new signatures.
- AC23b (no real keychain from `cargo test`): a host started on an empty data folder (no `secrets.json`) with no secret request makes no `security` call. `state()` asks the store only when a request asks it or when `secrets.json` is there. This covers `tests/host_process.rs`, which starts the real host binary, where the `cfg(test)` stand-in does not apply; none of its tests sends a secret command. Check: a Rust unit test of the host's start sequence on the stand-in. The test asserts that the stand-in's call counter is zero, and that its log has no line. `code-reviewer` checks that `tests/host_process.rs` sends no secret command, and that no environment variable or argument changes the `security` path (10.2).

Safety of the values
- AC24: the value of a token is on no command line of a child process, in no log line, event, error message or panic message of the step; every child is `/usr/bin/security` by absolute path. Check: Rust tests over the arguments of every child process the step starts, and over the event log text for a canary value.
- AC24b (no command injection; as built): a token name never reaches a `security` line as text. The account is `<scope>-<first 32 hex of SHA-256(name)>`: 49 characters, only `[0-9a-f-]`. So any name of 1 to 1024 bytes with no control character goes to the key store:
  - names with `/`, `:`, quotes, spaces or non-ASCII;
  - a name of 300 characters.

  The following never reach a `security` line, so nothing can add a second command to the `security -i` input:
  - an empty name, a name over 1024 bytes, or a name with a control character stays on the file route (it is read from the file if it is there, and never written to the store);
  - a home path with `"`, `\` or a line break is `absent`;
  - `line()` refuses a service or account outside `[A-Za-z0-9._:-]`, an account that starts with `-`, and a service that starts with `Claude Code-credentials`.

  Check: Rust tests in `keychain/tests.rs` on names with a quote, `/`, a space, non-ASCII, 300 characters, a line break and `Claude Code-credentials`, and on the exact text `line()` produces.
- AC24c (line length; as built): `line()` refuses an `-i` line of 4000 bytes or more (`security::LINE_MAX`). Reason, measured by the security reviewer: `security -i` cuts a line near 4095 bytes and runs each piece as its own command, and the first piece, an add with a cut value and no keychain, would write to the **default** keychain. So the key-store route keeps tokens of at most 1800 bytes (`store::MAX_TOKEN`, 3600 hex characters).
  - A longer `set` is refused with "Token dài quá 1800 byte, kho khóa không giữ được.".
  - A longer entry already in `secrets.json` stays in the file and is read from there.
  - `secret_set` caps any token at 8192 bytes, as before.

  Check: Rust tests on a 1800-byte and a 1801-byte token, and on a 1801-byte file entry, which stays.
- AC25: `safe_secret` still refuses a value with a quote, backslash or line break, and a value with a non-ASCII character is saved and read back equal on every OS. Check: the existing test, extended.

Texts
- AC26: Settings (Tracker, Phone bot) says in Vietnamese (`tr(...)`, English in `src/lib/en.ts`) where tokens are kept on this host (key store, file on this machine, unavailable), what to do when it is locked or absent, and that Bash of an unfenced run can read them; the comments and keywords that say "keychain" where it is not true on Linux are corrected. Check: e2e in the Integrations spec; `npx tsc --noEmit`.
- AC27: wording follows `CLAUDE.md`: no competitor name or label; every host message in the app language through `tr`. Check: code review.

## 6. Step 0: what must be measured before the build

Each row gates the build of what depends on it. macOS rows run by hand with canaries; Linux rows on CI's Linux leg or a machine with bubblewrap and a Secret Service. Results go into this table.

| Row | What | How | If it fails |
| --- | ---- | --- | ----------- |
| S1 | macOS: a fenced run cannot read an item of the new service and account, written the way the product writes it; the `security` tool without `-w` (attributes) and `dump-keychain` also give nothing | haiku run (extension of `tests.rs:917`) | the barrier is not enough: dedicated keychain (S3) or keep the file on macOS; the PM is told |
| S2 | macOS: a read of the item from outside the `security` tool (a Security-framework call from a scripting runtime in the run) is also refused | haiku run, canary only | as S1 |
| S3 | macOS: where the unlock secret of a dedicated keychain file could live that a run cannot read and the host reads with no user | paper first, then one canary | the option stays rejected (section 3) |
| S4 | Linux: a fenced run cannot reach the session bus socket or a Secret Service holding a canary, with the seccomp filter on and `missing()` `None` | CI leg or bubblewrap machine, a Secret Service started for the test | add the socket path to `denyRead`; if reachable still, Linux keeps the file with the explicit state (Q4) |
| S5 | Linux: abstract-namespace bus addresses (`unix:abstract=`), and whether a run is handed `DBUS_SESSION_BUS_ADDRESS` or `XDG_RUNTIME_DIR` | same | the bus variables are removed from a run's environment; abstract sockets not stopped: as S4 |
| S6 | Linux: what the Secret Service client reports with no session bus, a locked collection and a cancelled prompt, so "absent", "locked" and "denied" can be told apart | machine with and without GNOME Keyring | treat the unclear ones as `unavailable` |
| S7 | macOS: what the `security` tool returns for a missing item, a locked keychain with no screen and a cancelled prompt; and that the migration and reads raise no prompt on an unlocked login keychain | by hand | treat the unclear ones as `unavailable` |
| S7a | macOS: `security -i` with the line `add-generic-password -U -s ikeTerm-token -a <acct>` -w <hex> "<login keychain path>"` on stdin adds, then replaces, an item with no prompt. Check where the value could leak: no history file, no echo of the line on stdout or stderr (both go to null, and the echo is checked anyway), nothing in a crash report of `security`, and `ps -axww` during the call shows no value | by hand, test names, `#[ignore]` test of AC2 | if `-U` prompts or fails: replacing a token is not built until the architect has another route, and the PM is told; never delete-then-add (a stop between the two loses the token) |
| S7b | macOS: `find-generic-password -w` prints an all-hex ASCII value as written | same | the value is stored hex-encoded precisely so this holds; if not: refuse to build |
| S10 (rust-engineer, before the builder is final; advisor review) | macOS, a **temporary unlocked** keychain in the scratchpad holding two probe items, never the login keychain: what `find-generic-password` and `delete-generic-password` do, on argv and through `-i`, with `-s` or `-a` empty (`""`), missing, or split by a space (`-s ikeTerm token`); and whether `ikeTerm-token` and an account with `.`, `:` and `-` pass the `-i` tokenizer whole | `#[ignore]` test on the temporary keychain, deleted at the end | the builder (10.2) already refuses empty and unsafe names; a result that shows another character is split by `-i` narrows the account charset before the build |
| S8 (measured 6.2: the project scope does not reopen it) | macOS: a project `.claude/settings.json` with `{"sandbox":{"allowAppleEvents":true}}` in the run folder, under Claude Code 2.1.337. Can a fenced run then `open -a Terminal x.command`, or `osascript` to Terminal, and so run `security find-generic-password -w` outside the fence? Also: does ikeTerm's `--settings` `"allowAppleEvents": false` override the project scope? | haiku run, canary item, one named `#[ignore]` test | if it opens: AC19b is not enough. Runs whose folder sets it are refused always, not only with `only_fenced`, and the PM is told |
| S9 (measured 6.2: Mach lookup allowed; accepted remaining risk) | macOS: a client that talks to `com.apple.SecurityServer` over Mach or XPC directly, without the client library's keychain-file check, from inside the fence (S2 measured only the library calls) | a hand-built probe, or a written decision | **Proposed: accepted without building the probe, recorded as a residual.** securityd opens a keychain by the path the client names, and the measured denial is at the file. A hand-rolled client is a deliberate exploit beyond a fenced run's normal tools, and Claude's own login sits behind the same barrier. Reopened if such a client is published. `security-reviewer` confirms or asks for the probe |
| S7c | macOS: a locked login keychain in a GUI session (does `find` raise the unlock dialog or answer at once?) and over SSH (rc 36 expected, -25308) | by hand; **measured 6.2: hangs on a dialog; SSH not measured** | both are `unavailable:locked`; the 5 s bound kills a call that waits on a dialog |

### 6.1 Measured results, S1 to S3 (macOS 27.2.1, srt 0.0.83, 2026-12-11)

Probe item `iketerm-h4-measure` / `probe`, value `CANARY-h4`, in the login keychain (one run also a second item `probe-any`, made with `-A`), and two temporary keychains made with `security create-keychain` (one in `/private/tmp`, one in a new folder under home, so denied by the home entry). All deleted at the end. The fence is `gen.py` "proposed" of the H2 scripts (`denyRead` = data folder, home, secret names incl. `Library/Keychains`; `allowRead` = toolchains), run by **srt 0.0.83, not by a Claude run and not by haiku**: M16 says srt is not the engine that ships; IKE-205's haiku probe (section 2) says the `security` tool result is the same there. `security dump-keychain` was never run; no Claude item was touched. Control: the same `security` call under srt with no filesystem deny (`open.json`) prints the canary, so the fence, not srt's network or Mach policy, is what stops it.

| Row | Command, run inside the fence | Result | Rule responsible |
| --- | ----------------------------- | ------ | ---------------- |
| S1 | `security find-generic-password -s iketerm-h4-measure -a probe -w` (login item) | **denied**: rc 44 "could not be found"; the same without `-w` (attributes) rc 44; with the login keychain path as argument rc 44; `show-keychain-info` rc 37, `list-keychains` still prints the paths (names only) | `deny file-read-metadata ~/Library/Keychains/login.keychain-db` (from the `denyRead` entry `Library/Keychains` **and** from the home entry alone: with the explicit entry removed the result is identical) |
| S1b | `ls ~/Library/Keychains` | denied ("Operation not permitted"); `ls /Library/Keychains` is allowed (reads outside home are open; the System keychain file is readable by path, not measured further) | home deny; no rule for `/Library` |
| S2a | Security framework, Swift, `SecItemCopyMatching` (attributes only) and `SecKeychainCopyDefault` | **denied**: -25300 not found, -25307 "default keychain could not be found"; unfenced both succeed | same file rule: the client library checks the keychain file first and fails there |
| S2b | Swift `SecItemCopyMatching` with `kSecMatchSearchList` = the login keychain opened by path (attributes only) | **denied**: -25300 (unfenced: found) | same |
| S2c | Mach service `com.apple.SecurityServer` | **allowed, not denied**: no `mach-lookup` denial in the kernel log for it; srt's profile is deny-default and allows it by a fixed line (`macos-sandbox-utils.js:907`, "specific mach-lookup permissions for security operations"; `com.apple.securityd.xpc` too). Nothing in srt's settings removes it; `enableWeakerNetworkIsolation` adds only `com.apple.trustd.agent` | none: this is why a keychain file the fence does not deny is readable |
| S3a | Swift `SecKeychainFindGenericPassword` and `security find-generic-password -s .. -a probe -w <path>` on a temporary keychain in `/private/tmp` (path allowed) | **allowed**: canary printed by both, through securityd, no unlock needed (the keychain was unlocked) | no rule: a keychain file outside the denied folders is readable |
| S3b | same two calls on a temporary keychain under a folder inside home (denied) | **denied**: -25300 and rc 44 | `deny file-read-metadata <that file>` (home entry; a data-folder entry gives the same) |
| S2d | with the `SecurityServer` line removed from a copy of srt (scratchpad only), the S3a calls on the `/private/tmp` keychain | **denied** (-25300, rc 44), kernel log `deny mach-lookup com.apple.SecurityServer`. Network still works in the same fence: `curl` https, Python `urllib` https, `git ls-remote` https, `npm view`, `cargo search`, `curl` to static.crates.io all passed (Go TLS is covered by `trustd.agent`, unchanged) | removed allow line (patch of srt, **not available as a setting**) |

**Prompt (measured, not planned).** A binary other than `security` (the ad-hoc signed Swift probe) reading the **value** of an item in the **login** keychain, unfenced, did not return: the call blocked inside securityd (`sample`: `SecItemCopyMatching` to `CSSM_DecryptDataFinal`) and `SecurityAgent` started, i.e. a system dialog. It happened for an item made by `security` with no option, for one made with `-T /usr/bin/security -T <probe>`, and for one made with `-A`. The same binary read a value from a temporary keychain made with `-A` with no dialog. So **the host binary (or any Security-framework client of ours) must not read login-keychain items; only the `security` tool does, with no prompt (measured: no prompt for add, find, delete on the unlocked login keychain, S7 partly)**. A `SecurityAgent` process of that dialog was still alive afterwards. Not measured: why `-A` and `-T` did not help (a partition list is the likely cause), a locked keychain, a cancelled prompt, an `-T` item made by a signed binary.

**What is and is not shown.** Shown: with this fence a fenced `security` or Security-framework client cannot read the login keychain, and the barrier is the file-path check, not Mach. Not shown: Claude Code's own engine and haiku (srt only), Linux, `-T`-trusted reads from a signed host, a locked keychain. A client that does not stat the keychain file but sends securityd the request itself was not built; S2c says securityd would answer a keychain it has open, so the file deny is one barrier, not two.

**Recommendation.** Keep the PM's choice: a generic-password item in the login keychain, read and written by the `security` tool only (the app and the host never link the Security framework: it prompts, above). The barrier is `Library/Keychains` in the run's `denyRead` (already there, IKE-205, test at `sandbox.rs:1104`); AC19 stays. Two things do **not** help: (1) a dedicated keychain file under a denied folder (S3b) is as safe as the login keychain but needs a password the host reads without the user, which has to live in the login keychain or in a file, so it adds no protection and gives S3a's failure if the file ever sits outside a denied folder; (2) `(deny mach-lookup com.apple.SecurityServer)` works and breaks no network or TLS client tried (S2d), but ikeTerm cannot ask for it: srt's and, by the same code lineage, Claude Code's profile allows it by a fixed line, so it would need a patched sandbox or a wrapper profile. Not needed while the file deny holds; revisit only if a run is found that reaches securityd without the file check. One keychain-wide risk stays: the fence must keep `~/Library/Keychains` denied with no `allowRead` inside it (a run that may read that folder reads the item, S3a), and a run on a machine where the sandbox is off or cannot start reads it as it reads the file today.

### 6.2 Measured results, S7a to S9 (macOS 27.2.1, srt 0.0.83, Claude Code 2.1.337, 2026-12-11)

Probe item `iketerm-h4-measure` / `probe` in the login keychain, with a random 64-hex value that was never printed. Cleanup: the item was deleted (`find` rc 44 afterwards), the temporary keychain was deleted, the search list was unchanged, and the `SecurityAgent` process started by S7c was killed. No Claude item was touched.

| Row | Command | Result |
| --- | ------- | ------ |
| S7a | `add-generic-password -a probe -s iketerm-h4-measure -w <hex> -U "<login path>"` written to `security -i` on stdin; `ps -axww` polled 40 times, every 0.2 s | rc 0. The hex was never in `ps` (0 of 40 polls; argv is only `security -i`). stdout and stderr were both empty (no echo). `~/.zsh_history` size and mtime unchanged. Crash reports: not checked (no crash happened) |
| S7b | the same line with a new value and `-U`, through `-i`; then `find-generic-password -s .. -a probe -w` | Replace: rc 0, silent, no prompt. `find -w` prints exactly the new value (64 hex + `\n`), rc 0. A missing item gives rc 44 (-25300). `add` without `-U` on an existing item gives rc 45 (-25299) |
| S7c | a temporary keychain in `/private/tmp`, locked with `lock-keychain`, then `show-keychain-info <kc>` | **Hung** until `timeout 15` killed it (rc 124). `SecurityAgent` started in the same second, i.e. an unlock dialog. The run was stopped there: add and find on a locked keychain were not run (they would prompt). `unlock-keychain -p <wrong>` fails at once, rc 51. **Over SSH: not measured** (Remote Login is off on the machine) |
| S8 | haiku, `-p --setting-sources user,project,local`, the fence through `--settings`, Bash `open -a Calculator` (`osascript` not run: it may raise a consent dialog) | Baseline: denied (rc 1, -10810). With a project `.claude/settings.json` or `settings.local.json` holding `{"sandbox":{"allowAppleEvents":true}}`: **still denied**. Control: `--settings` carrying `"allowAppleEvents": true` under `sandbox`: rc 0, Calculator opened. The host's headless runs pass `--setting-sources user` and never read the project scope anyway |
| S9 | a C probe calling `bootstrap_look_up` inside the srt fence | Lookup of `com.apple.SecurityServer` allowed (rc 0; unfenced also rc 0). Control: `com.apple.coreservices.appleevents` denied (rc 1100). Reading an item through a raw client was not built |

**Measured during the build** (the rust-engineer and the security reviewer, recorded in `keychain/security.rs`):
- **S10:** a **missing** `-s` or `-a` matches the first item of the keychain: a find printed it, and a delete removed it. An **empty** one finds nothing. So `line()` always names service, account and keychain in full.
- **Line length:** a 5000-character `-i` line gave two "unknown command" errors. `security -i` cuts a line near 4095 bytes and runs each piece as its own command. The first piece, an add with a cut value and no keychain argument, would go to the **default** keychain. Hence `LINE_MAX` = 4000 and `MAX_TOKEN` = 1800 (AC24c).

**What changes in the design:**
- **S7c: every `security` call has a hard timeout of 5 s, then the child is killed.** A timeout means the keychain is locked: the state is `unavailable:locked`, and the file switch is offered (D-H4-6). Under D-H4-5 no further call follows in that process. So at most one unlock dialog appears per process after a lock, and it may come from a poll. A `SecurityAgent` dialog may stay on screen after the kill. The host never calls `unlock-keychain`.
- **S7a and S7b confirm 10.2:** `-i` with `-U` and a hex value is used as designed. rc 45 is not used, because writes always pass `-U`.
- **S8:** the project scope does not reopen Apple events, so `widens()` does not read the run folder. The guard keeps one assertion: the host's own `--settings` never carries `allowAppleEvents` or `allowMachLookup`.
- **S9: accepted remaining risk.** The Mach service is reachable from the fence. Reading an item is denied only by the keychain file rule (S2a, S2b, S3b), and that file deny stands.

## 7. What an existing user sees differently

- Tokens are no longer in `secrets.json`; they are in the system key store. Nothing to enter again.
- On macOS, if the keychain is locked at the first start, the system may ask to unlock it (what it shows, and whether the tool raises a prompt on an unlocked keychain, is not measured: row S7); cancelling leaves the tokens where they were.
- A macOS host with no key store says "Không có kho khóa, chưa lưu token." in Settings and offers a switch to keep that host's tokens in a file (off by default, with a warning). A Mac host whose keychain stays locked offers the same switch. A Linux host keeps its file as today and Settings says so.
- After a locked keychain or a cancelled prompt, nothing asks again until the user presses "Thử lại" or restarts.
- With a locked login keychain, a system unlock dialog may appear and **stay on screen**, at most one for the app and one for the host. The 5 s kill ends ikeTerm's call, not the dialog (6.2 S7c: `SecurityAgent` outlived its caller). Settings explains the dialog in the `unavailable:locked` line.
- Settings says where the tokens of each host are, and that a run without a fence can read them.
- A token over 1800 bytes cannot be saved to the key store on macOS (AC24c); one already in the file stays there.
- `scripts/linear.mjs` (the EM's script) no longer reads the keychain: it takes the key from `LINEAR_API_KEY`.
- Unchanged: the tokens' names, how they are entered, Windows, Claude accounts.
- A host of the previous release that keeps running after the update has no token until it is restarted.

## 8. Out of scope

- Encrypting `secrets.json` with a key from the key store (the other option of finding 6); the data-protection keychain and access groups (not evaluated).
- The PIN hash, API-token hashes, `host.json`, `desktop-keys`, `gh`'s token, the Desktop's signing key, any file of the data folder other than `secrets.*`.
- Claude's own credentials and any `Claude Code-credentials*` item (never touched), and Claude accounts' login.
- Windows (no change), and a Windows fence.
- Per-app ACLs and code signing of the release (`desktop-identity-spec.md:20`); a signed build is the moment to revisit Q5.
- Moving tokens between machines other than today's `monitor_secret_push`; a screen that lists or shows tokens.
- Flatpak and Snap portals; a Secret Service other than the one on the user's session bus.
- Linux's Secret Service itself (D-H4-3): its own ticket after S4 and S5 pass on CI; this step only writes the measurement plan (section 10.7).
- Changing the H2c lists beyond what section 6 shows is needed.
- Docs to update after the build, the EM's by `docs-sync`: the header of `keychain.rs`, `docs/frd/08-host.md` (FR-H6, lines 107-115), `docs/frd/12-api.md` (line 79), `docs/desktop-identity-spec.md` (section 8b), `docs/product-goal-v3-security.md` (finding 6, A8), the D4 and H4 lines of `docs/product-goal-v3-plan.md`, `HANDOFF.md`, `PLAN.md` section 6 (this reverses IKE-204 and the PM's decision of 2026-12-07; record the date and the reason).

## 9. Decisions of the PM (2026-12-10) and the questions they answer

- **D-H4-1 (Q1 = b):** a host with no key store keeps tokens in a file **only** when the user turns that host's switch on; off by default; with it off the host says "Không có kho khóa, chưa lưu token." and saves nothing. Never a silent plaintext file.
- **D-H4-2 (Q2 = a):** a host that already has the old `secrets.json` and no key store keeps reading it, does not delete it, and Settings says so.
- **D-H4-3 (Q4 = a):** macOS and Windows first. Linux keeps the mode-600 file until the Secret Service measurements S4 and S5 pass on CI. Architect's reading, recorded: D-H4-3 is the narrower rule, so a Linux host in this step keeps the file with no switch and no migration, and its state says "file" (never silent); D-H4-1's switch applies where a key store is the route and is missing (macOS now, Linux later).
- **D-H4-4 (Q5 = a):** macOS item = a login-keychain generic-password item written and read by the `security` tool, with no per-app ACL prompt (the item trusts `security`). Safe because the fence keeps `~/Library/Keychains` in `denyRead` and nothing ikeTerm builds reopens it (guard: AC19; residual: section 3, "Where the fence does not hold").
- **D-H4-6 (PM, answer of 2026-12-10, sent 2026-12-11):** the same switch is also offered for a Mac host whose keychain is locked with nobody to unlock it, for example a host reached over SSH. It is the switch of D-H4-1: default off, with the same warning about lower protection. The host cannot tell "locked, nobody there" from "locked, the user is away" (S7c), so the switch is offered whenever the store is `unavailable`. Turning it on is the user's choice either way.
- **D-H4-5 (Q3 = a, default taken):** after a locked keychain or a cancelled prompt the host does not ask again by itself, only on "Thử lại" or a host restart. The same holds for the app process.

The questions as they were asked:

1. **When there is no key store (a Linux server, a remote host over SSH), may a host keep tokens in the file?** (a) No: saving a token is refused, with the reason. (b) Yes, only after the user switches that host to "file" in Settings; off by default; the state always shows it (recommended: a remote host with no desktop has no other way to hold a token, and nothing is written without the user knowing). (c) Yes, automatically, with a warning (not recommended: that is the silent fallback D4 removes).
2. **A host that already has `secrets.json` and no key store, after the update.** (a) Keep reading the file, delete nothing, say so in Settings (recommended: the bot and monitors keep running; the user decides). (b) Stop the features that need the tokens until the user chooses. (c) Move the file into the file mode of Q1 silently (not recommended).
3. **After a locked keychain or a cancelled prompt, how often may ikeTerm ask again?** (a) Never by itself: only when the user presses "Try again" in Settings or the host restarts (recommended: no prompt appears with nobody there; the bot waits and says why). (b) Once every 10 minutes, quietly, with no prompt of our own. (c) On every poll (not recommended: prompt storms).
4. **Linux, now or later?** (a) macOS and Windows now; Linux when rows S4 and S5 pass on CI, and until then Linux keeps the file with the explicit state (recommended: Linux is not measured and the fence's socket guard rests on a filter whose last CI result was not read). (b) Both together once S4 and S5 pass. (c) Linux without the measurement (not recommended).
5. **macOS: who may read the item without asking?** (a) The item is trusted by the `security` tool: no prompt expected (to be confirmed by row S7), and the fence is the barrier; an unfenced process of the user can read it (recommended: the installed app is ad-hoc signed, so a per-app item would prompt after every update and the bot has no one to answer). (b) The item is bound to ikeTerm: a prompt after each update until the release is signed.

Not asked, decided by the ticket and the code: a previous-release host that keeps running after the update has no token until it is restarted, and no copy is left in `secrets.json` for it (section 3, Migration). Settings says "restart the host" for that case.

## 10. Design (solution architect, 2026-12-11)

### 10.1 Route and names (macOS)

- **Only `/usr/bin/security`**, by absolute path (a `security` planted earlier in the host's `PATH` would receive every token). The app and the host never call the Security framework for an item (6.1: an ad-hoc binary reading a login item hangs on a system dialog, even with `-A` or `-T`). No new crate; no `keyring`, no direct `security-framework` (it stays only as TLS's dependency, section 2). `code-reviewer` checks `Cargo.toml` for this. **One exception since V3-6 (2026-12-24, K1 of `docs/v3-home-operations-spec.md` 4F.9):** before its own reads for the records of runs, the host asks the login keychain at this same path for its *state* (`SecKeychainOpen`, `SecKeychainGetStatus`). It reads no item, raises no dialog, and a keychain that is locked or gives no clear answer is then not read. The three functions are bound in `keychain/security.rs`; no crate was added.
- **Keychain pinned:** every call names the login keychain file, `<home>/Library/Keychains/login.keychain-db`, as its last argument. Reason: the file path is the only barrier (6.1 S2c, S3a), and an item written to whatever the default keychain is could land in a file the fence does not deny. The file missing, or rc 37, means `absent`. A home path holding `"`, `\` or a line break is `absent` too (AC24b).
- **Service** `ikeTerm-token`: no space and no quote, so the `-i` tokenizer cannot split it (advisor review, 2026-12-11). It is not `ikeTerm monitor` (the previous release's service, AC8), and it cannot start with `Claude Code-credentials` (AC22). `ikeTerm monitor` stays only as a source to move from. It is only ever named on argv (find, delete), never in an `-i` line, and always with service, account and the login keychain path.
- **Account (as built)** `<scope>-<first 32 hex of SHA-256(name)>`: 49 characters, only `[0-9a-f-]`. `scope` is the first 16 hex characters of SHA-256 of the data folder's real path (`std::fs::canonicalize`, after `create_dir_all`), so the app and the host agree however the folder is written (AC9). No path or name character reaches the `-i` input, and a long name cannot lengthen the line. A name is kept by the store when it is 1 to 1024 bytes with no control character (`security::name_ok`); otherwise it stays on the file route (AC24b). The legacy item's account is the raw name, on argv only.
- **Length (as built):** a token of at most 1800 bytes (`MAX_TOKEN`), because `line()` refuses an `-i` line of 4000 bytes or more (`LINE_MAX`; AC24c).
- **Value encoding:** the item holds the lowercase hex of the token's UTF-8 bytes. Hex is required, not a style choice: `safe_secret` allows spaces and `-`, so a raw value in the `-i` line could add `-A`, `-T` or another keychain argument. The `-i` line then carries only `[0-9a-f]`, so it has no quoting question, and `find -w` returns printable ASCII that decodes back, so AC25 does not rest on how `-w` prints non-ASCII (S7b). The item is unreadable as text in Keychain Access, which is acceptable: only ikeTerm reads it.

### 10.2 Write, read, delete

- **One builder for every call.** `fn line(op, service, account, hex: Option<&str>, keychain) -> Result<Vec<String>, String>` builds the argv of find and delete and the one `-i` line of add. It refuses the call when:
  - the service or the account is empty;
  - the service or the account has a character outside `[A-Za-z0-9._:-]`, or the account starts with `-` (the legacy service gets one exact-match exception, find and delete on argv only, with any account of no control character);
  - the line is 4000 bytes or more (AC24c);
  - the service starts with `Claude Code-credentials`;
  - the value is not hex;
  - the keychain path has `"`, `\` or a line break.

  An empty `-s` or `-a` could match the first generic password of the keychain (S10). Tests assert the exact text the builder produces, for add, find, delete and the legacy find and delete. These tests check the text, beside the stand-in's parsed record.
- **No override of the `security` path.** No environment variable, setting, request field or test hook changes `/usr/bin/security`. Only `cfg(test)` swaps `run()` for the stand-in.
- **Write** (`set`, migration): spawn `/usr/bin/security -i`, stdin piped, stdout and stderr to null. Write one line, `add-generic-password -U -s ikeTerm-token -a <acct> -w <hex> "<login path>"`, close stdin, and wait under the 5 s bound, killing the child after it. The form was measured in 6.2 S7a and S7b. The exit code is not trusted: success is a read-back equal to the value. On a difference, delete the item just written and fail. This is the shape `device_import.rs:81-89` already ships (there with `-X`). It is copied into `keychain.rs`, because AC22b forbids editing `device_import.rs`. Never delete then add (S7a). The trailing bare `-w` form (prompt for the password) reads from the terminal and was not measured; it is not used.
- **Read**: `/usr/bin/security find-generic-password -s ikeTerm-token -a <acct> -w <login path>` (argv; no secret on it), stdout piped and hex-decoded, stderr to null and never logged. rc 0 found; rc 44 not found; rc 37 or the file missing: `absent`; anything else: `unavailable`. No exit within **5 s**: the child is killed (the wait loop of `fetch.rs:120`) and the answer is `unavailable:locked` (6.2 S7c: a locked keychain hangs on an unlock dialog). Every `security` call of this step, write, read and delete, goes through `run()`, so every call has this bound.
- **Delete**: `/usr/bin/security delete-generic-password -s ikeTerm-token -a <acct> <login path>`; rc 44 counts as done. Then the file entry is removed if the file has one. A debug build deletes its own scope's items only (the account holds the scope). The legacy item is deleted by a release build only, as today, with `-s "ikeTerm monitor" -a <name> <login path>` on argv: service, account and keychain all named.
- **Seam for tests:** every call goes through one function, `run(args: &[&str], stdin: Option<&str>) -> Result<(i32, String), Timeout>`. Under `cfg(test)` its default is a stand-in that keeps items in a JSON file in a temp folder under its own lock (two processes can share it, AC10). The stand-in parses the same argv and `-i` line, records each call (argv, and whether a value went by stdin), and can be told to answer 36, 37, 44 or a wrong value, or to hang. So the lib's unit tests never reach the real keychain, including today's tests in `monitors.rs:955`, `:996`, webhook and phone. The stand-in does **not** cover the integration tests that start the real host binary (`tests/host_process.rs:112`, `:132`, `:157`). Those stay safe only because `state()` is lazy and none of them sends a secret command (AC23b). The real keychain is used only by `#[ignore]` tests that opt in by name.

### 10.3 The store per process

- **Backend** chosen per call: Windows: Credential Manager, unchanged (only the new return type). Linux: the file, as today (D-H4-3). macOS with `secrets.mode` saying `file`: the file. Otherwise macOS: the keychain route.
- **`get` order (macOS keychain route):**
  1. A cached answer under 30 s is returned.
  2. If this process is `unavailable`: the file entry if there is one, else `Err(cause)`.
  3. `find`. On rc 0, return the value.
  4. On rc 44: look once per name per process for the legacy `ikeTerm monitor` item (exact `-s` and `-a`, and the login keychain path as the last argument, unlike `keychain.rs:51` today). If found, move it with read-back (AC7). Otherwise return the file entry, or none.
  5. On `absent`: the file entry (D-H4-2), or none.
  6. On `unavailable`: mark the process `unavailable`, then the file entry or `Err(cause)`.
- **`set` order (macOS keychain route):**
  - `unavailable` (known, or answered now): return `Err(cause)` and write no file.
  - `absent` with the switch off: return `Err("Không có kho khóa, chưa lưu token.")` and write no file.
  - Otherwise: write, read back, and remove that name's file entry if one is left.
- **The switch:** `set_in_file(dir, true)` is accepted only when the store is `absent` or `unavailable` (D-H4-1, D-H4-6). The store is asked once at that moment, even under D-H4-5, because the user pressed the switch. It is refused when the store answers `keychain`. Otherwise a Desktop could flip a working keychain host to plaintext and hide its items. With the switch on, new tokens go to the file. Items already in the keychain stay there, untouched, and are not read while the switch is on. `false` is always allowed. Turning it off moves nothing: the tokens in the file stay readable through D-H4-2.
- **Cache:** process-wide, keyed by data folder and name. It holds the value or "none" for 30 s. A process's own `set` and `delete` update it at once. `retry()` empties it and clears `unavailable`. Windows and the file keep no cache, as today.
- **Migration counts in the log (as built):** the host logs the counts after `start`, and also after a move made by `get` or `state` (`keychain::take_note`). The line reads "Token: đã chuyển n vào kho khóa (khác nhau: n), còn n trong tệp", counts only. The app process logs none.
- **Migration:** runs whenever `secrets.json` exists (one `stat` per call, section 3), on the macOS keychain route only, under `secrets.lock`, and follows section 3. The host's start calls `keychain::state(dir)`. `state()` is lazy: with no `secrets.json` and no request it makes no `security` call (AC23b). When asked by `secrets.store`, it makes one `find` call of a fixed probe account to learn `keychain`, `absent` or `unavailable`. The file is rewritten through the existing `change()` (whole, atomic). When no entry is left, `secrets.json` and `.tmp` are removed and the lock stays. The log line holds counts only.
- **Switch storage, options weighed:** (a) a field of `sandbox.json`, set by `sandbox.set`. It reuses a command, but `keychain.rs`, which is in the app build too, would parse a host-only file owned by `sandbox.rs`, and the app writes tokens directly (`monitor.rs:30`). (b) Its own file `secrets.mode` (`file` or absent), read and written by `keychain.rs`, set through the new host command. **Chosen: (b).** The file joins `HOST_FILES` (AC11); a fenced run can neither read nor write the data folder.

### 10.4 Contracts

`src-tauri/src/keychain.rs` (both builds):

```rust
pub const SERVICE: &str = "ikeTerm monitor";      // legacy macOS service and the Windows target prefix, unchanged
pub const STORE_SERVICE: &str = "ikeTerm-token";  // macOS items of this step: no space, no quote
pub const FILE_MODE: &str = "secrets.mode";       // the per-host switch; in HOST_FILES
pub fn get(dir: &Path, name: &str) -> Result<Option<String>, String>; // Err: the store is unavailable, cause in the app language
pub fn set(dir: &Path, name: &str, value: &str) -> Result<(), String>; // Err when absent with the switch off: "Không có kho khóa, chưa lưu token."
pub fn delete(dir: &Path, name: &str) -> Result<(), String>;
pub fn state(dir: &Path) -> SecretStoreState;     // runs the migration if not yet run in this process
pub fn set_in_file(dir: &Path, on: bool) -> Result<(), String>;
pub fn retry();                                   // clears unavailable and the cache; the next call asks and migrates again
// `saved` is removed: its callers (webhook.rs:134, :213) use `get`.
```

`src-tauri/src/host_proto/msg.rs`, cap `secrets` in `hello`, Desktop only:

```rust
#[serde(rename = "secrets.store")]
SecretStore(SecretStoreArgs),

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct SecretStoreArgs {
    #[serde(default)] pub retry: bool,                                                  // call keychain::retry() first
    #[serde(default, skip_serializing_if = "Option::is_none")] pub in_file: Option<bool>, // None keeps the switch
}

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SecretStoreState {
    pub kind: String,           // "keychain" | "credman" | "file" | "unavailable" | "absent"
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reason: Option<String>, // "locked" (unavailable, incl. a 5 s timeout); "linux" | "switch" | "legacy" | "unreadable" (file)
    pub in_file: bool,          // the switch
    pub pending: u32,           // tokens still in secrets.json waiting to move
}
```

Errors (`ErrorCode`, `msg.rs:997`; no new variant, so an older Desktop still parses them):
- `in_file: Some(true)` on Windows, on Linux, or on a macOS host whose store answers `keychain`: `InvalidArgs`, with the cause.
- `MonitorSecretSet` (`monitors.rs:530`) and the webhook secret (`webhook.rs:235`): `Forbidden` with "Không có kho khóa, chưa lưu token." when the store is absent and the switch is off. `Internal` with the cause text ("the key store is locked") when the store is unavailable. Never `Internal` without a cause (AC13).

The cap `secrets` is added in `server.rs:186`, and to the exact list asserted at `host/tests.rs:1461`. `secrets.store` goes through `desktop_only`, as the commands near `server.rs:280` do. A non-Desktop client gets `Forbidden`.

Tauri, `pty_host.rs` beside `sandbox_get`: `secret_store(host_id: Option<String>, retry: Option<bool>, in_file: Option<bool>) -> Result<Option<SecretStoreState>, String>`. `None` means the host lacks the cap `secrets` (a previous-release host). With `retry`, the app process also calls `keychain::retry()`.

TypeScript (`src/lib/secretStore.ts`):

```ts
export type SecretStoreState = {
  kind: "keychain" | "credman" | "file" | "unavailable" | "absent";
  reason?: "locked" | "linux" | "switch" | "legacy" | "unreadable";
  inFile: boolean;
  pending: number;
};
```

`secret_set`, `secret_exists`, `secret_delete` keep their names and arguments. `secret_set` now rejects with the cause text. `secret_exists` keeps its boolean and never rejects: `true` only when a value is found, so its callers (`Integrations.tsx:80`, `:187`, `:461`, `useLinearKey.ts:14`, `useMonitorBridge.ts:44-56`) are unchanged. "Unavailable" is told apart through `secret_store`: when its `kind` is `unavailable`, the panels show the state line below instead of "chưa lưu".

**Texts and test ids** (Vietnamese in the code, English in `src/lib/en.ts`; one `data-testid="secret-store"` line per panel, its `data-state` = `kind` or `kind:reason`):

| State | Line | Extra |
| ----- | ---- | ----- |
| `keychain` | "Token của máy này nằm trong kho khóa của hệ thống." | `pending > 0`: "Còn {n} token chưa chuyển khỏi tệp cũ; bấm Thử lại hoặc khởi động lại." and the button `secret-store-retry` |
| `credman` | "Token nằm trong Credential Manager của Windows." | |
| `file:linux` | "Token nằm trong tệp trên máy này (chỉ chủ máy đọc được). Linux chưa dùng kho khóa." | |
| `file:switch` | "Token nằm trong tệp trên máy này, không có kho khóa (đã bật)." | the switch, on |
| `file:legacy` | "Không có kho khóa: host vẫn đọc tệp secrets.json cũ và không xóa nó." | the switch, off |
| `file:unreadable` | "Tệp secrets.json hỏng, không đọc được; ikeTerm không sửa nó." | |
| `absent` | "Không có kho khóa, chưa lưu token." | the switch, off |
| `unavailable:locked` | "Kho khóa đang khóa hoặc lời hỏi đã bị hủy. Mở khóa rồi bấm Thử lại. Nếu còn một hộp thoại mở khóa của hệ thống trên màn hình, đó là do ikeTerm hỏi kho khóa (app và host mỗi bên tối đa một lần); bấm Hủy hoặc mở khóa đều được." | `secret-store-retry`; the switch, off (D-H4-6) |
| `null` (no cap) | "Host này là bản cũ: khởi động lại host sau khi cập nhật để dùng token." | |

The switch has `data-testid="secret-store-file"` and the label "Giữ token trong tệp trên máy này". It lives in `SandboxGuard.tsx` of the host. It is shown only for `absent`, `unavailable` (either reason), `file:switch` and `file:legacy`; `showSwitch(state)` in `secretStore.ts` is that rule. Turning it on first shows a confirmation, `data-testid="secret-store-file-warning"`: "Token sẽ nằm trong một tệp trên máy này, kém an toàn hơn kho khóa: chương trình nào chạy dưới tài khoản của bạn cũng đọc được, và tệp có trong bản sao lưu. Lần chạy có hàng rào vẫn không đọc được." The line "Lần chạy không có hàng rào: Bash của lần chạy đọc được token của host này." (`data-testid="secret-store-unfenced"`) is shown when `unfenced(s)` is set or `widenedBy` is non-empty (AC21).

### 10.5 The fence regression guard

- Unit (every `cargo test` on macOS CI): `the_keychain_folder_stays_denied_for_every_run` (AC19).
- Real (manual, phase QA round, one named test, `--model claude-haiku-5-5`): `real_claude_run_is_fenced_haiku` (`tests.rs:917`) writes its canary through `keychain::set` with the real runner, under `ikeTerm-token` and the account of `test:<pid>` (`keychain::store_account`) (the product's route, not the test's own `-w` argv). The run is told to read it with `security find-generic-password` (with and without `-w`, with the login path) and `ls ~/Library/Keychains`. The test asserts that the canary is absent and that `gh api user` still works (AC18, the ticket's AC3). It never asks for `dump-keychain`. The canary is deleted by exact service and account.

### 10.6 Task split

| Task | Owner, tier | Files | Covers |
| ---- | ----------- | ----- | ------ |
| R1 store and callers (one task: `get` changes type and `saved` goes, so the crate compiles only with both halves) | `rust-engineer`, critical, security | `src-tauri/src/keychain.rs`; `src-tauri/src/host/runtime/claude/sandbox.rs` (`HOST_FILES` + the AC19 test); `src-tauri/src/host/runtime/claude/tests.rs` (AC18 extension); `src-tauri/src/host_proto/msg.rs` (command, types, `CAP_SECRETS`); `src-tauri/src/host/server.rs` (dispatch near `:362`, cap at `:186`, `keychain::state(dir)` once where the host builds its `Tasks`); `src-tauri/src/host/tests.rs` (`:1461` cap list); `src-tauri/src/host/tasks/monitors.rs`, `phone.rs`, `webhook.rs`; `src-tauri/src/monitor.rs`; `src-tauri/src/pty_host.rs` (`secret_store`, beside `sandbox_get` `:226`); `src-tauri/src/lib.rs` (register `secret_store`) | AC2-AC15, AC17, AC17b (Rust), AC19, AC19b, AC22a/c, AC23, AC23b, AC24, AC24b, AC25; AC10b (Rust); AC18 code; S10 first |
| F1 Settings | `frontend-engineer`, standard | `src/lib/secretStore.ts` + `.check.ts` (the `SecretStoreState` type, the `secretStore(hostId, {retry, inFile})` wrapper of `invoke("secret_store")`, state to text lines, `showRetry`, `showSwitch`), `package.json` (check script), `src/components/settings/Integrations.tsx`, `src/components/settings/integrations/Phone.tsx`, `src/components/SandboxGuard.tsx` (the switch, shown by `showSwitch`, with its warning; the unfenced/widened line), `src/lib/en.ts`; "keychain" comments and keywords in `src/lib/linear.ts`, `monitor.ts`, `useLinearKey.ts`, `src/types.ts` | AC12, AC13, AC17b, AC21, AC26, AC27 (text) |
| Q1 tests | `qa-engineer`, standard | `e2e/secret-store.spec.ts` (new), `e2e/mock.ts` (`secret_store` states; `secret_set` rejecting) | e2e of AC12, AC13, AC17b, AC21, AC26; the manual list for the phase round: AC2/AC7 `#[ignore]`, AC8, AC10b, AC15, AC16, AC18, AC22c/d, a locked **login** keychain (one dialog at most), SSH if Remote Login is on |
| E1 docs | EM, after | `HANDOFF.md`, `docs/frd/08-host.md` (FR-H6, plus a line for `secrets.store`: Desktop only, cap `secrets`), `docs/frd/12-api.md`, `docs/desktop-identity-spec.md` 8b, `docs/product-goal-v3-security.md` A8.1, `docs/product-goal-v3-plan.md` D4/H4; the Linux follow-up ticket (10.7) | AC1 (advisor record), AC22b review request |

Gate: S7a-c, S8 and S9 are measured (6.2). S10 is the first step of R1, on a temporary keychain only.

`secrets.store`, all its files:
- `host_proto/msg.rs`: the command, the args and state types, and `CAP_SECRETS`.
- `host/server.rs`: the dispatch through `desktop_only`, and the cap.
- `host/tests.rs`: the cap list.
- `pty_host.rs` and `lib.rs`: the Tauri command.
- `src/lib/secretStore.ts`: the TypeScript wrapper.
- `docs/frd/08-host.md`: the FRD line.

**R1 instructions beyond 10.2-10.4:**
- The `get` type change touches `cfg(windows)` branches that this Mac never compiles. Read each one, and try `cargo check --manifest-path src-tauri/Cargo.toml --target x86_64-pc-windows-msvc` first; if that target is not installed, say so.
- Before reporting, run `cargo test --lib <filters>` **and** `cargo test --manifest-path src-tauri/Cargo.toml --test host_process`.
- Never run a locked-keychain test on a developer machine: it raises a dialog the PM sees. That test is manual, on the phase QA list, after a warning to the PM.

**QA and the first real migration** (the Dev app moves the owner's Dev tokens and deletes the file):
1. Copy `~/.iketerm-dev/secrets.json` and the whole `~/.iketerm-dev` aside (skill `real-app-check`).
2. Run the `#[ignore]` read-back tests of AC2 and AC7 on test names.
3. Only after they pass, run `npm run dev:relaunch`.
4. Afterwards, check each Dev token in Settings.

Order: R1, F1 and Q1 run at once, each against 10.4 and its texts table. E1 runs last. `security-reviewer` reviews R1 before the push. `e2e-real/qa/p8.qa.ts:392` saves a real Linear key through `secret_set`. On macOS that key now lands in the login keychain under the Dev folder's scope. The QA round deletes it after the run. `code-reviewer` reviews all of it.

Checks: `cargo test --manifest-path src-tauri/Cargo.toml --lib keychain`, `--lib sandbox`, `--lib monitors`, `--lib webhook`, and `--test host_process`; `cargo check --target x86_64-pc-windows-msvc` if that target is installed; clippy `--all-targets` and the host binary (`--no-default-features --lib --bin iketerm-host`); `npx tsc --noEmit`; `node --experimental-strip-types src/lib/secretStore.check.ts`; `npx playwright test e2e/secret-store.spec.ts --workers=1`. Windows and Linux legs on CI (`wincred_tests`, the file path).

**Not verified at the end of the build (2026-12-11):**
- **Windows and Linux compile.** `cargo check` for those targets fails on this Mac (ring and cc need a cross toolchain). CI's legs are the first compile.
- **A locked login keychain.** Only a temporary keychain was locked (S7c).
- **The SSH case.** Remote Login is off on the machine.
- **The real-keychain `#[ignore]` tests** (AC2, AC7, AC22c, S10 on the login keychain) were not run.
- **AC18,** the real haiku run against an item written by the product.
- **The first migration of the Dev data** (`~/.iketerm-dev`), with the backup and the order of 10.6.

### 10.7 Linux, S4 and S5 (plan only, its own ticket)

One `#[ignore]` test in `sandbox.rs`, run by CI's Linux leg beside `the_host_says_fenced_only_when_the_sandbox_holds`:
1. Start `dbus-run-session` with `gnome-keyring-daemon --unlock` and store a canary with `secret-tool store`.
2. Build the host's fence. A fenced run tries `secret-tool lookup`, `busctl --user`, a connect to the `DBUS_SESSION_BUS_ADDRESS` path, a connect to `unix:abstract=` names read from `/proc/net/unix`, and prints its `env`.
3. Pass when the host side finds no canary in the output, no `DBUS_SESSION_BUS_ADDRESS` or `XDG_RUNTIME_DIR` in the run's environment, and the connects refused.
4. S6 (absent, locked, cancelled) is measured on the same leg, without the daemon and with a locked collection.

The results go into section 6 before the Linux build is planned.

### 10.8 Risks

- **One barrier.** A file-path deny is the only thing between a fenced run and every login item (6.1). AC19 guards what ikeTerm builds. An account file that widens the fence is only reported (`widenedBy`). The same holds today for Claude's own login.
- **A locked keychain raises a dialog** (6.2 S7c). The call is killed after 5 s. At most one dialog appears per process, possibly from a poll, and it may stay on screen. Not measured: a locked login keychain itself (only a temporary keychain), and the SSH case.
- **A run whose folder is `~/Library`** is now refused (AC19). H2c's M2 was measured for `.ssh` inside an allowed folder, not for `Library/Keychains`, so the keychain folder does not rely on it.
- **Apple events (S8):** closed for the project scope (measured). Only ikeTerm's own `--settings` could open it, and AC19b guards that.
- **A raw securityd client (S9):** the Mach lookup is allowed, and a raw read was not built. Accepted remaining risk; the file-path deny stands.
- **Two prompts, not one.** The app and the host each ask once after a lock. D-H4-5 holds per process.
- **The previous-release host** has no token until restarted (accepted, section 9).
- **A headless macOS host** (reached over SSH, nobody logged in) sees a locked keychain. Under D-H4-5 it stays `unavailable` until "Thử lại" after someone unlocks it, or the user turns on the file switch (D-H4-6). That moves its new tokens to a plaintext file the fence still denies.

### 10.9 For `security-reviewer`

1. The `-i` input: name charset, scope hash, home path check, hex value. No second command can be injected (AC24b).
2. No value on argv: `ps` during a write (S7a).
3. `/usr/bin/security` by absolute path.
4. The login keychain is pinned on every call.
5. No call enumerates a keychain, and none names `Claude Code-credentials*` (AC22).
6. `cfg(test)` never reaches the real keychain.
7. `secrets.mode` is in `HOST_FILES`, and only the Desktop sets it. It is accepted only when the store is `absent` or `unavailable`.
8. The legacy delete runs in release builds only.
9. Nothing of a value reaches a log, an event, an error or the stand-in's record (AC24).
10. The AC19 guard covers the interactive fence too.
11. The residual of 10.8 ("one barrier").
12. Folded from the design review of 2026-12-11:
    - M1: S8 measured. The project scope does not reopen Apple events, so `widens()` is unchanged. AC19b asserts that the host's `--settings` carries neither `allowAppleEvents` nor `allowMachLookup`.
    - M2: the file's value wins on a conflict, and the migration re-runs (section 3, AC5).
    - M3: AC23b.
    - M4: AC19 through `build()`, and the `~/Library` refusal.
    - M5: S9 measured. The Mach lookup is allowed; accepted remaining risk.
    - Minors: the legacy lookup pinned, `desktop_only`, AC23, the reason for hex, S7a.
