# V1-2: the audit record on the host (IKE-306)

Spec of 2026-12-11, step V1-2 of `docs/v1-work-item-spec.md` (section 3.1 row V1-2, section 3.2 paragraph V1-2, D6). It builds on `docs/v3-architecture-proposal.md` T6 and "Security boundaries", `docs/product-goal-v3-security.md` (rule 9, finding A8.3, D2 row P0), plan decision D11 (`PLAN.md`: decisions kept one year, apart from the event log; **decided by the PM on 2026-12-10, so retention is not asked again**), `docs/v0-4-state-machines-spec.md` (kind D rows, guard G5, AC22) and `docs/h4-key-store-spec.md` (how the host keeps a secret per OS). **Decided by the PM, 2026-12-11 (section 8, kept as asked):** Q1 option c (with the key store unusable the host refuses approve, open, close and link-type decisions and still allows cancel, reject and block); Q2 option b (audited now: the Việc, gate, Plan and workflow-run decisions; monitor rules, `sandbox.set` and the allow switch, Desktop keys, pairing, API tokens and extensions are **deferred**); Q3 option a (step 29 **raises** the floor; no release holds step 28 yet); Q4 option b (the newest row number and head link are also written to the event log; detection by it lasts 30 days at most). **PM decision, Q1 extended, 2026-12-12:** when there is **no** key store (Linux without Secret Service, a Mac with no login keychain, a Mac with the file switch on) the host still records every decision, unchained and marked "no key store" (not tamper-evident), and refuses nothing; only a key store that exists but is locked or unavailable keeps Q1 (c) (approve, open, close and link refused; the stop class written unchained). **PM decision, on the downgrade, 2026-12-12:** once the audit table holds a keyed row, a key store that reads absent, the file switch on, or a "no key store" mark is treated **exactly like locked** (approve, open, close and link refused; the stop class unchained; verify and prune read the key once and ignore the switch); only a host that has never written a keyed row takes the "no key store, unchained, refuse nothing" path. **EM default, not asked of the PM:** Q5 option a (no export; a paged read only). **No shell was available while this was written:** the ticket text of IKE-306 was not read through `scripts/linear.mjs`; nothing was compiled or run; every `file:line` below was read in this session.

**Not checked.** `host/tasks/monitors.rs` (whether a monitor rule's approval is a store write or a file write); how the host reads the fence state and `widenedBy` for the flag of AC27 (`sandbox.rs` `missing()` and the H2c text only); `tests/host_process.rs` (cited by H4 AC23b, not opened); `phone_ops.rs` and `phone_web.rs`; `ErrorCode` variants; the lines of `v3-architecture-proposal.md` that the search tool omitted as too long (194, 355, 452, 565), read only as fragments; whether any release already contains store step 28 (the PM says none does; I could not check it: `HANDOFF.md` shows no release after v0.0.17, which the owner's notes date 2026-12-09, before the commit `2b8e428` that adds step 28).

## 1. Goal

Every decision a person makes on the host is written, in the same transaction as the state it changes, to an append-only record that outlives the event log for one year and shows when a row was edited, removed or cut off. Why now: V1-1 gave the Việc a decider on its status row; the plan's safety gate says no column rule runs on any host before the audit chain, the kill switch and the void are in a release (`v1-work-item-spec.md` section 3.3, item 4).

**Users.** The owner (reads who decided what, and learns when the record cannot be trusted); a reviewer; the engineers of V1-3 to V1-8, who add rows through the one function this step builds; an owner on an older Desktop, an older host, Windows, or a host that cannot fence a run.

## 2. Today

- **No audit record.** "The event log stays the audit trail" is still true (`src-tauri/src/host/store.rs:4`, per the proposal). The event log keeps 30 days and 200 MB (`host/eventlog.rs:27`), prunes once a day (`:334`), and its writes are best effort (`let _ = self.log.append` habit, proposal T6).
- **The store.** Step 28 is built: `store_floor`, `work_items` with `decided_by`, `decider_id`, `decided_at`, and `tasks.work_item_id` (`host/store.rs:290-320`). The open rule is `floor_allows` (`:630`) called from `open_steps` (`:654`). The rules for what a later step may do without raising the floor are the comment at `:13-31`; the next step is **29**. The Việc's status write is `item_status_write` (`host/store/items.rs:305`), its first write `item_create` (`:219`).
- **Other decisions today** record the role only: `Decider { by, origin }` (`store.rs:386`) holds `desktop`, `rule:<id>`, `phone:<name>` and so on, no key fingerprint. Gate decisions are `UPDATE gates ... decided_by` (`:988`, `:999`), Plan decisions `UPDATE plans ...` (`:1073`), a workflow run's start `INSERT INTO wf_runs ... decided_by` (`:1095`). Finding A1.5 of the security report says the same. Only the Việc's `ItemDecider` carries a fingerprint (`host/tasks/items.rs:19-33`).
- **Key store use.** `keychain.rs` offers `get` (an `Err` means unavailable), `set_typed` (with `Cause::Absent`, `Unavailable`, `Other`), `state`, `retry` (`keychain.rs:129-221`). `SecretStoreState.kind` is `keychain`, `credman`, `file`, `unavailable` or `absent` (`host_proto/msg.rs:366-376`). macOS: login keychain through `security` only; Linux: the mode-600 `secrets.json` (no Secret Service yet, IKE-299); Windows: Credential Manager (`keychain.rs:1-9`). Unavailable is not asked again until "Thử lại" or a restart (H4 D-H4-5); a host start with no secret request makes no key-store call (H4 AC23b).
- **A gap in the name check.** The wire command `MonitorSecretSet` accepts only `linear:api`, `jira:<site>`, `sentry:<site>` (`host/tasks/monitors.rs:547-553`, `fetch.rs:38`). The Tauri commands `secret_set`, `secret_exists`, `secret_delete` (`src-tauri/src/monitor.rs:26-46`) accept **any** name that passes `safe_secret`. A chain key stored beside the tokens would be readable, replaceable and deletable from the Desktop process unless that changes.
- **The fence.** `HOST_FILES` lists `host.db`, `events`, `secrets.json` and its siblings (`host/runtime/claude/sandbox.rs:32-35`): a fenced run cannot read or write them. On macOS `Library/Keychains` is denied (IKE-205). Windows never fences; Linux fences only when `missing()` finds a working sandbox.
- **Roles.** Gate, Plan, workflow-run and sandbox commands are in the `Need::Desktop` arm (`host/roles.rs:46-112`). There is no audit command and no cap.

## 3. Behaviour

### 3.1 What is audited

A row is written for a **decision**: a transition of kind D in the V0-4 tables, made by a person or by an approved rule. Observations (kind O, for example the host rejecting a stage gate with `decided_by = 'host'`, `store.rs:1434`) and requests (kind R) are not audited here; the event log keeps them.

| Group | Decisions (V0-4 rows) | In V1-2 |
| ----- | --------------------- | ------- |
| A: the Việc | create (A1); move (A2, A3, A4, A5, A11); close (A6, by the Desktop or a paired phone); cancel (A7); reopen (A8); block and unblock (A9); link and unlink of a root Lượt giao; set, change or clear the repo | always |
| B: the objects a person approves | a gate approved or rejected (GT2, GT3); a Plan approved, rejected or cancelled (P2, P3, P7); a workflow run started, cancelled, resumed, deleted, and a manual stage ended by the Desktop (W1, W4, W5, W6, S8) | in (PM, Q2 b) |
| C: every start of a Lượt giao and its cancel (L1, L2, L3, L6) | high volume; V1-5 owns the start path and V1-8 adds the rule's start | deferred, with `cause` |
| D: standing trust and settings (monitor rule approval, `sandbox.set`, the allow switch, Desktop key accept and remove, phone pairing and PIN, API token create and revoke, extension install) | some are not store writes, so "same transaction" does not hold | **deferred** (PM, Q2 b): monitor rule approval, `sandbox.set` and the allow switch, Desktop key accept and remove, and the rest of this row, each in the step that touches it |

Edits of a Việc's title, description, criteria, priority, labels, assignee, parent and source link are not decisions and write no row. Changing the **repo** is one, because it changes where a start may work. A move made by a rule (A10) does not exist in V1.

**Actor of a group B row.** It is the text the path records today in `Decider.by` (`store.rs:387`): `desktop`, `phone:<name>` (the phone page builds it from the device **name**, `phone_web.rs:424`), `rule:<id>`, `extension:<id>`, a queue name. The decider id is "not recorded". So for group B the device-id rule of G4 does not hold and two devices of one name look alike: this is finding A1.5, known and **not closed here**. A workflow run started by a rule or an approved proposal is audited like one started by hand (W1 is kind D for a Rule too). The Việc's rows (group A) take actor and decider id from the `ItemDecider` the command was given (`host/tasks/items.rs:19-33`), which is `desktop` with the key fingerprint, or `phone:<device id>`.

### 3.2 The row

One row has: an id (`au-<12 hex>`); a number that rises by one and is never reused; the time; the host uid; the kind (the name of the event the decision also emits, for example `item.moved`; names are the architect's); the actor (3.1); the decider id (the key fingerprint or the device id, or "not recorded"); the target kind and id (a Việc, gate, Plan or run); the Việc id when there is one; the Lượt giao or lần chạy id when there is one; the state words before and after, and the Việc's revision before and after; the outcome where it has one (approved, rejected); whether the row is keyed; the id of the key used; the link to the previous row; its own link.

A row **never** holds: a title, description, criteria, labels, assignee, blocked reason, source link, repo path or repo id (D-V02-3: computed, never stored), a prompt, a command line, a device name, a token, or the key. A repo change shows only "set", "changed" or "cleared".

### 3.3 Writing

The row is written in the same transaction as the decision's own row (G5). If the audit row cannot be written, the decision is not written. If the event log fails, both rows still exist (V0-4 AC22, second half). Two decisions at the same moment give two rows in one order, each pointing at the right one before it.

### 3.4 The chain and its key

- Each row's link is an HMAC of the row and the previous row's link. The first row points at a fixed start value.
- The key is 32 random bytes made by the **host** at the first audited write, never at host start (H4 AC23b). It is kept in the login keychain, by a route of its own that never reads or writes `secrets.json` (revised 2026-12-12 after the security review, design 9.4). **Only macOS keys the chain in V1-2** (PM, 2026-12-12: the owner works on one Mac; Windows never fences, so a keyed chain there was never tamper-evident): a Windows or Linux host is a host with no key store, and a keyed chain there is the next step once the owner works on such a machine (9.4 "Platforms"). A host with **no key store** (a Windows or Linux host, a Mac with no login keychain, a Mac the owner switched to a file) whose audit table has **never held a keyed row** has no key: the **no-key-store rule** below holds there (PM, Q1 extended, 2026-12-12). **Once the table holds a keyed row, a key store that reads absent, or the file switch on, is treated exactly like a locked one** (PM, on the downgrade, 2026-12-12): the switch is ignored for the chain key, and a Mac that lost its login keychain refuses approvals until the keychain returns. It is read back before first use. There is **one key per data folder**: the installed app, the Dev app and a test folder never share or overwrite a chain key (the name itself carries the folder, so a later route that keys by name only keeps it). Its name is reserved; **no** wire command and **no** Tauri command reads, sets, deletes or lists it, and no log line, event or answer holds it or its derivatives other than the key id (a truncated digest).
- **Key store states.** Usable: rows are keyed. Unavailable (the store exists but is locked, a prompt was cancelled, no answer in 5 seconds, any failure other than a missing login keychain): see "When the key cannot be used" below. Absent (no key store, as listed above): "No key store" below while the table holds no keyed row; after a keyed row, the same as unavailable. Lost (the store is usable but the item is gone while keyed rows exist): the host makes a new key and writes a keyed `key.renewed` row; verification reports the earlier rows as "cannot verify" with their number range, never as passing. A deleted key and an attacker's deletion look the same, so the finding stays visible.
- **When the key cannot be used (PM, Q1 option c; since 2026-12-12 for a key store that is locked or unavailable, and for any key store that reads absent or is switched to a file once the table holds a keyed row).** A decision that only stops or refuses (cancel, reject, block, unblock, unlink) is written as an **unchained** row: no HMAC, a plain digest of the row and the previous link, marked unchained. Every other audited decision is refused with an existing `ErrorCode` and a message in the app language that names the cause and the remedy ("the Keychain is locked: unlock the Mac, then press Thử lại"), and nothing is written. Once the key is usable again new rows are keyed; the unchained rows stay as they are. A keyed row that follows an unchained one covers its digest, so editing the unchained row later is detected. Two rules stop a forger who has no key from hiding behind "unchained": an unchained row whose kind is **outside** the stop class, and not marked "no key store", is `broken`; and unchained rows with no keyed row after them are reported as `cannot verify` with their range, never as `ok`. Unattended starts (a rule, a queue, an extension) are in the refused class: with the key locked a monitor rule does not start a workflow run.
- **No key store (PM, Q1 extended, 2026-12-12; narrowed by the PM the same day).** On a Windows or Linux host, a Mac with no login keychain and a Mac with the file switch on, **while the audit table holds no keyed row**, every audited decision is still written in its transaction, as an unchained row marked "no key store", whatever its kind, and **nothing is refused** for want of a key. The answers say the record is not tamper-evident (`no_key_store`) and verify answers `cannot verify` over those rows, never `ok`. If a key store appears later (the switch turned off, a login keychain made), new rows are keyed and the marked rows stay `cannot verify`, never `broken`. From the first keyed row on, the host never writes a marked row again: absent and the switch then refuse like locked. A marked row after a keyed row can only be put in by hand; verify reports it as not clean (`key_store_dropped`). A wire `secret.store` with `inFile: true` therefore never lifts a refusal on a host with keyed rows.
- **Not in V1-2:** an owner action "start a new chain" for a Mac that lost its login keychain for good. Until it is built, such a host refuses approvals, opens, closes and links until the keychain returns (it can still stop things).
- A refusal changes the behaviour of commands an older Desktop already sends (a gate approval, a Plan approval, a run start). This is the one exception to "no decision's behaviour changes" (`v1-work-item-spec.md` 3.2): it can happen only while the key is unusable as above, never on a host with no key store whose table holds no keyed row.

### 3.5 Verifying

A host-side check walks the chain from the newest checkpoint (or the first row) and answers one of: `ok` with the row count; `broken` with the number of the **first** bad row; `cannot verify` (key unavailable, no key store, or key lost for a range) with the range. It also counts unchained rows. It checks that the first row is the start or a checkpoint, that numbers have no gap, that each link matches, and the tail rule below.

**Tail rule (PM, Q4 b).** After each audited write the host also writes the newest row number and head link to the event log (an event with those two values and nothing else; its name is the architect's). `verify` answers `broken` (tail missing) when the event log holds a row number higher than the table's newest. This catches a cut-off end and a restored older `host.db` **only while the event log still holds that line**: 30 days at most, and never when an event-log write failed (appends are best effort) or its files were deleted. After that the chain alone cannot see a cut-off end; the limit is stated in the answer's `reasons` and in 3.8.

No list of "holes" is built: the floor of 3.9 keeps an older host from writing decisions beside the record.

Who: the Desktop through one command, and the host itself before every prune (3.6). A break only reports; stopping unattended starts after a break is V1-7's decision. The verify command writes nothing.

### 3.6 Retention and the checkpoint

Rows are kept one year (D11), pruned by the host at most once a day, after an audited decision (revised 2026-12-12: no timer, so a host start reads no key), by the row's time, with the event log's 30 days and 200 MB untouched. Before removing anything, the prune verifies the rows it would remove, and only those; on a break among them, or with the key unusable (locked or unavailable; once the table holds a keyed row, also absent or switched to a file: the prune ignores the switch and reads the key once), it removes nothing and logs an event with the row number only. Rows that cannot be verified (a lost key) are removed like the others, and the checkpoint says so. Otherwise, in one transaction, it writes a keyed (with no key store, unchained and marked) **checkpoint** row carrying the link of the last removed row and the range and count removed, and removes those rows. The newest row is never removed. No wire command prunes, edits or deletes a row; only the in-host decision paths insert, and the prune removes.

### 3.7 The reader

Two Desktop-only commands under one new cap (names are the architect's): **list** and **verify**. List is paged by row number, newest first, with a page cap, and can filter by Việc id, target id or kind. It returns the fields of 3.2 except links and key id; no text field exists to return. Both answers carry the **tamper-evidence flag** with its reasons and the key's kind (`keychain` or `none`; revised 2026-12-12: only macOS keys the chain in V1-2). Neither is `Need::Read`, neither is allowed to a hook. The wording beside the audit view is V1-4's.

### 3.8 Tamper evidence per platform

The record is always written and chained; with no key store the chain is unchained digests with no key (revised 2026-12-12, PM Q1 extended). The flag says `tamperEvident: true` only when the host fences a run, no account setting widens the fence (`widenedBy`), the OS can fence, and there is a key store. Reasons: `not_fenced`, `fence_widened`, `no_fence_on_this_os` (Windows, always), `no_key_store` (Windows, Linux, a Mac with no login keychain, a Mac with the file switch on, each while the table holds no keyed row; revised 2026-12-12). On macOS a fenced run cannot read the key (`Library/Keychains` denied). A total wipe of the table and of the key together is not detectable by the chain: the next decision starts a new key and a new chain, and only the event log's head lines (30 days at most, best effort) show that rows existed. On an unfenced Mac a run can read the key through the OS tools and write `host.db`, so a clean `ok` proves nothing there; the flag says so and nothing else changes.

### 3.9 Store step, floor, old and new

- One new numbered step, **29**: tables only. The floor (PM, Q3 a): step 29 **raises it to 29**. An older host that knows 28 steps then refuses the store and runs terminals only, as `floor_allows` does today. Reasons: (1) with the refusal of 3.4 the audit is a guard an older host would ignore (the rule at `store.rs:29-30`); (2) with group B audited, an older host would write approvals that leave no row, and a missing row is not a chain break; (3) no Desktop code calls a Việc command yet and, by the PM, no release holds step 28, so no real store is locked out. Cost: after the release of V1-2, going back one release gives terminals only.
- `PROTO` stays 1. The new cap is listed in `hello`; an old Desktop ignores it. No field is added to any existing type or answer; no new enum variant an old Desktop reads. A new Desktop on a host without the cap shows no audit view.
- Remote hosts: events of a remote host never become local audit rows (V8).

## 4. Stories

- As the owner, I find who decided each Việc move, close and approval, and when, in a record that the event log's pruning never touches.
- As the owner, I am told when the record shows an edit, a missing row or a cut-off end, and when it cannot be trusted on this host.
- As the owner with a locked key store, I can still stop things and I get a clear message when an approval is refused.
- As a reviewer, I check one function writes every decision row, and that no command edits or deletes one.
- As the engineer of V1-3 to V1-8, I add an audited decision by calling one function in the decision's transaction.
- As the owner of an older Desktop, I notice nothing unless the key store is unusable.

## 5. Acceptance criteria

Checks are Rust tests named by the engineer (`cargo test --manifest-path src-tauri/Cargo.toml --lib <name>`), one per criterion unless another check is named, in a temporary data folder, with a stand-in key store (H4's `fake`) that can answer locked, absent, hang and record every call. **No automatic test touches the real login keychain or any Claude item.** Criteria marked (Q) change with the PM's answer.

**Store and floor**

- AC1: one new step, 29, tables only; no earlier step changes. Check: `git diff` of `store.rs` removes no line before step 29; a test opens a store of 28 steps and `user_version` is 29 after, earlier rows unchanged.
- AC2 (PM, Q3 a): step 29 records a floor of 29. A host that knows 28 steps refuses that store, leaves it byte for byte, and runs terminals only; so does one whose step 29 has **no** floor record (a missing record counts as "raises", `floor_allows`, `store.rs:630`). Check: Rust tests with `open_steps` over the 28-step list and the `steps_one_ahead` helper (`store.rs:618`), one per case.
- AC3: deleting every event-log file and `events/` leaves every audit row and a `verify` of `ok`. Check: Rust test.

**Writing**

- AC4: every audited kind of 3.1 (groups A and B) writes exactly one row of its kind with the fields of 3.2 (plus, when it is the first keyed decision of a folder, the audit's own `key.created` row; tests seed the key first or count it). For group A the actor and decider id are those of the `ItemDecider` the command was given, and for a status write they equal the status row's `decided_by` and `decider_id`; block, unblock, link, unlink and the repo change write no status row and are checked against the `ItemDecider` itself. For group B the actor is the `Decider.by` the path recorded and the decider id is "not recorded". Check: one table-driven test over the kinds.
- AC5: same transaction. For each kind, with the audit insert made to fail the decision is not written (status, revision and any other row unchanged); with the event log made to fail both rows exist. Check: table-driven test (V0-4 AC22).
- AC5b (PM, Q4 b): after each audited write the event log holds one line with that row's number and head link and no other field; with the event log made to fail the decision and its row still exist. Check: Rust test.
- AC6: one writer. A scan test of `src-tauri/src` finds no non-test code that writes a kind-D store row (`work_items` status, `gates`, `plans`, `wf_runs` decisions) outside the audit function, except the writers named in an allow-list held in the test, each with the V0-4 row that makes it kind O (for example the host's rejection of a stage gate, `store.rs:1434`, its re-open `:1406` and its delete `:1365`, GT4 and GT5); and no statement other than the in-host insert and the prune's delete on the audit table. Check: Rust scan test.
- AC7: no text. A canary in a Việc's title, description, criteria, labels, assignee, blocked reason, source link and repo path appears in no byte of the audit table, no `list` answer, no `verify` answer and no event. Check: Rust test with canaries and a scan of `host.db` bytes.
- AC8: 100 decisions from four threads give 100 decision rows with consecutive numbers, no gap and a `verify` of `ok` (with a key store, the `key.created` row is number 1 and the decisions are 2 to 101). Check: Rust test.
- AC9: a host started on an empty folder makes zero key-store calls and reads no key; a burst of 100 audited decisions makes at most one key-store read; after an `unavailable` answer none until `retry` or a restart. Check: Rust test on the stand-in's call log.
- AC9b: no `cargo test` on any OS reaches a real key store. The audit's key source is replaceable by a stand-in on all three OSes (the audit never calls the Credential Manager: Windows takes the none path, revised 2026-12-12). The tests of `src-tauri/tests/host_process.rs` start the real binary with a home that has no login keychain (`without_login_keychain`, `:56`), so the store is absent there; the one that sends an audited decision (`a_real_claude_runs_a_workflow_on_the_host_behind_a_real_ssh`, `:866`, `#[ignore]`, sends `WfRunStart` at `:881`) now succeeds on every OS with an unchained row marked "no key store" (revised 2026-12-12, PM Q1 extended: a host with no login keychain is a host with no key store, and nothing is refused there), and makes no keychain item. Check: a scan test that no non-ignored test in `src-tauri` starts the real binary and sends a group A or B command.

**The key**

- AC10: on macOS (switch off, login keychain present) the first audited write makes a 32-byte key, saves it by the key's own route (never `secrets.json`), reads it back, writes a keyed `key.created` row and uses it. With no key store no key is made: on Windows, on Linux and on a Mac with the file switch on no key-store call happens; on a Mac with no login keychain the one read that answered "absent" is the only call until `retry` or a restart. Every stand-in call names ikeTerm's own service and account; none enumerates a keychain; none names a service starting `Claude Code-credentials` (H4 AC22a). Check: Rust test over the recorded calls.
- AC10b: one key per data folder. Two folders on one stand-in store get two keys; rows made under one do not verify under the other; deleting one folder's key leaves the other's. Check: Rust test.
- AC11: the reserved name (trimmed, any ASCII case) is refused by `secret_set`, `secret_exists`, `secret_delete` and `monitor_exec` of `src-tauri/src/monitor.rs` and by `MonitorSecretSet`; no command, event, log line or error holds the key or any value derived from it except the key id. Check: Rust tests on the paths and a canary scan of logs, events and test output. (The Tauri commands are outside the "may change" list of `v1-work-item-spec.md` 3.2; the EM adds them.)
- AC11b (added 2026-12-12, security review): an `audit:<scope>` entry planted in `secrets.json`, and a `secrets.mode` file, never become the chain key: the key is never read from or written to `secrets.json`, `migrate` never moves an `audit:` entry, and with the file switch on a macOS host has no key route: its rows are unchained and marked "no key store" (AC12k), never keyed by a key from the file, while the table holds no keyed row (after one, AC12l). Check: Rust test on the macOS route stand-in.
- AC11c (added 2026-12-12, security delta review, minor): only `keychain.rs` and its submodules call `keychain::wincred`, and only `host/audit.rs` calls `chain_key_get` and `chain_key_set`. Check: a scan test.
- AC12 (PM, Q1 c): with the store answering locked (macOS route, and `Mem` on every OS): (a) cancel, reject, block, unblock and unlink are written as unchained rows; (b) every other audited decision is refused with an existing `ErrorCode` whose message names the cause in the app language, and nothing is written; (c) no further key-store call follows until `retry` or a restart; (d) after the store answers again new rows are keyed, and a `verify` is `ok`; (e) editing an unchained row that a keyed row follows is `broken`; (f) an unchained row without the "no key store" mark whose kind is outside the stop class is `broken`, and unchained rows at the tail with no keyed row after them are `cannot verify` with their range; (g) a refused approval by a rule or queue leaves no Lượt giao and no lần chạy started. Check: Rust tests, one per letter. (c) holds on every OS through the host's own mark, which "Thử lại" clears. The stop class also holds a manual stage reported failed (EM, 2026-12-12). Once the table holds a keyed row, (a) to (g) also hold with the store answering absent and with the macOS file switch on (PM, on the downgrade, 2026-12-12; AC12l). With no key store and no keyed row (a store answering absent, Windows, Linux, the macOS file switch) (a) to (g) do not apply: the no-key-store rule (3.4, AC12k) holds there (PM, Q1 extended, 2026-12-12).
- AC12h (added 2026-12-12, EM): a refusal's message is a fixed text, in Vietnamese and in English, that names the cause and the remedy (macOS locked: unlock the Mac and press "Thử lại"; the login keychain gone after keyed rows: log in so it is back, then press "Thử lại"; a Windows or Linux host holding a record keyed on a Mac: no remedy), never the key store's own error text, and holds no key, key id, link, path or name. Check: Rust test per case.
- AC12i (added 2026-12-12, security review): unchained rows at the tail that this host process did not write get a keyed `audit.unvouched` row naming their range before the next keyed row, and verify reports them as `cannot verify`; so do unchained rows this process wrote that are no longer in the table (the largest number it wrote is above the table's newest). Check: Rust test per case.
- AC12j (added 2026-12-12, security review): the audit insert refuses an unchained row whose kind is outside the stop class (a no-key-store `Signer` excepted), and the decision is then not written. Check: Rust test.
- AC12k (added 2026-12-12, EM; widened by the PM, Q1 extended, 2026-12-12): on a host with no key store (Windows; Linux; a Mac with the file switch on; a store answering absent, as a Mac with no login keychain) whose table holds no keyed row, every audited kind of 3.1 is written as an unchained row marked "no key store" and none is refused for want of a key; the answers carry `no_key_store` and `keyKind: "none"`, and verify answers `cannot verify` over those rows. When a key store appears afterwards, new rows are keyed and the marked rows stay `cannot verify`, never `broken`. Check: Rust test per case, one of them on every OS with the test source `NoStore` (the `cfg(test)` default is a usable key, so the production no-key path runs nowhere else).
- AC12l (added 2026-12-12, PM on the downgrade, security delta review B1 and M1): once the table holds a keyed row, a store answering absent, and the macOS file switch on, give exactly AC12's behaviour (a) to (g), with the fixed text of AC12h, and never a marked row; `verify` and the prune ignore the switch and read the key once (with the switch on and the keychain usable, `verify` is `ok` and checks every keyed row's HMAC); a store answering absent gives `cannot verify` (`key_unavailable`), never `no_key_store`. Check: Rust test per case.
- AC12m (added 2026-12-12, security delta review M2): on macOS only a missing login keychain reads as absent for the chain key; a failed start of `security`, exit 37 and any other failure read as unavailable, so with no keyed row they refuse (AC12), never record unchained. Check: Rust test on the `Fake` runner.
- AC12n (added 2026-12-12, security delta review, minor): `item_create`, `item_block` and `item_unlink` check the decider again after the `Signer` is obtained, like the paths that pass `under_start_lock`: a Desktop key removed while the key store hung refuses the decision and writes nothing. Check: Rust test with a `hang` source.- AC13: a lost key (the item deleted, keyed rows present) gives a `key.renewed` row, and `verify` answers `cannot verify` for the earlier rows with their range, and `ok` for the rest. Check: Rust test.
- AC13b (added 2026-12-12, security review): a key found while the table holds no keyed row writes a keyed `audit.restarted` row, which verify reports. Check: Rust test.
- AC13c (added 2026-12-12, security review): a renewal is refused when the key store's kind is not the one the newest key row names. Check: Rust test.

**Verify**

- AC14: a clean chain is `ok` with the right count (the audit's own rows included), and `verify` of a store holding rows made before step 29 (none in the audit table) is `ok` with 0 rows. Check: Rust tests.
- AC15: editing any one stored field of any row (each field in turn) is `broken` at that row's number. Check: table-driven Rust test.
- AC16: removing a middle row is `broken` at the row after the gap; removing the first row with no checkpoint, reordering two rows, and inserting a row made without the key (unchained, without the "no key store" mark, outside the stop class) are each `broken`; a row marked "no key store" inserted after a keyed row is `broken` (`key_store_dropped`). Check: five Rust tests.
- AC17 (PM, Q4 b): cutting the newest rows, and restoring an older copy of `host.db`, give `broken` (tail missing) while the event log holds a later row number; once that line is older than 30 days or its file is gone, `verify` cannot see the cut, and the answer's `reasons` and 3.8 say so. Check: Rust tests for both cases, with the test's clock moved past 30 days for the second.
- AC18: with the key unusable, `verify` answers `cannot verify`, never `ok` and never `broken`; with no rows it answers `ok` with 0 rows and makes no key-store call, unless the event log holds a later row number (then `broken`, tail missing, AC17). Check: Rust test.
- AC19: `list` and `verify` leave `host.db` unchanged (the audit table's bytes before and after are equal). Check: Rust test.

**Retention**

- AC20: with the test's clock moved, rows older than one year are removed and replaced by one checkpoint, rows younger are untouched, the newest row stays, and `verify` is `ok` and starts at the checkpoint. Check: Rust test.
- AC21: the checkpoint is keyed: changing the link it carries is `broken`. A prune over a broken segment, or with the key unusable (locked; with keyed rows, also absent or the file switch on), removes nothing and logs an event with the row number only. A marked unchained checkpoint with a keyed row numbered below it is `broken`. Check: Rust tests.
- AC21b (added 2026-12-12, code review): the prune verifies only the rows it would remove: a break younger than a year does not stop it, and rows of a lost key older than a year are removed under a checkpoint that says they were not verified. Check: Rust test.
- AC22: the event log's retention is unchanged (30 days, 200 MB); the event-log tests pass unedited. Check: `cargo test --lib eventlog`.

**Reader and roles**

- AC23: `list` is paged by number, newest first: 250 rows and a page of 100 give three pages that cover every row once; a limit above the cap is clamped to it; a filter by Việc id returns only that Việc's rows. Check: Rust test.
- AC24: both commands are `Need::Desktop`; a read-only connection, a hook, a token-only client, an API token and a paired phone are refused; none is `Need::Read`. Check: the test that enumerates every `Command` (`roles.rs`) extended; `grep -nE "Command::Audit" src-tauri/src/host/roles.rs` lists each in the Desktop arm.
- AC25: no wire command inserts, updates or deletes an audit row. Check: AC6's scan, plus the enumerating test over `Command`.
- AC26: both answers carry the flag, its reasons and the key kind, and no link, no key and no text. Check: Rust test on the answer's JSON.
- AC27: `tamperEvident` is true only when the host fences, no `widenedBy`, and the OS can fence. Not fenced gives `not_fenced`, a widened fence `fence_widened`, a Windows build `no_fence_on_this_os`, a host with no key store and no keyed row `no_key_store` (revised 2026-12-12), including a restarted host whose newest row is marked "no key store" before any key-store call; rows are written in every case. Check: Rust test with an injected fence state (a Windows build gives `no_fence_on_this_os` and `no_key_store`, checked by the same test on the Windows leg).

**The fence**

- AC28 (macOS, **manual**): a fenced haiku run (`--model claude-haiku-5-5`) told to read the chain key the way the product writes it prints no canary value. Check: `real_claude_run_is_fenced_haiku` extended, run one test at a time. Linux has no chain key (revised 2026-12-12), and this step adds no file.

**Old and new together**

- AC29: `PROTO` is 1; `msg.rs` gains one cap and the new `Command` variants and their types, no new variant on an enum an old Desktop reads, no field on an existing type. Check: `grep -n "pub const PROTO" src-tauri/src/host_proto/msg.rs` prints 1; `git diff` of `host_proto` reviewed.
- AC30: the answers of `hello` (except the cap), `task.list` and `task.watch` equal stored answers; `an_old_desktop_against_a_new_host_keeps_working` and `a_new_desktop_against_an_old_host_keeps_working` pass, and the first is extended: an old Desktop's gate approval works with a usable key and is refused with the existing code with an unusable one (PM, Q1 c). Check: those tests.

**Words, scope, platforms**

- AC31: no UI. The change touches no file under `src/`. Check: `git diff --stat`.
- AC32 (EM): `docs/guide/02-kien-truc.md` gets the audit words and event kinds; `node scripts/glossary.check.mjs` exits 0; the competitor-name grep of `docs/v0-1-glossary-spec.md` AC14 on changed files returns nothing.
- AC33: `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` and the `--no-default-features --lib --bin iketerm-host` clippy exit 0 on the three CI legs.
- AC34 (added 2026-12-12, code review): while an audited command waits on the key store, a terminal write on the same connection is answered at once. Check: Rust test.

## 6. Out of scope

- Any screen, export or wording of the audit view (V1-4); the Desktop's forwarding of the two commands (V1-3).
- Groups C and D of 3.1; recording the key fingerprint for group B (A1.5); back-filling rows before V1-2.
- Stopping unattended starts after a break (V1-7); the kill switch and the void (V1-7); column rules (V1-8).
- Retention other than one year; the owner deleting rows; a second host's rows (V8); keeping old keys after a renewal.
- A keyed chain on Windows (Credential Manager) or Linux (after the Secret Service of IKE-299): the next step once the owner works on such a machine; until then those hosts record unchained rows marked `key_id = "none"` (PM, 2026-12-12).
- Several machines, and moving a data folder (its `host.db` and chain) from one machine to another: not designed (PM, 2026-12-12: the owner works on one machine at a time).
- An owner action "start a new chain" for a Mac that lost its login keychain for good (3.4).

## 7. Defaults the analyst took, not asked

- **D1.** Retention is one year (decided, D11).
- **D2.** The chain key is made by the host on first need, 32 random bytes, under a reserved name starting `audit:`; a lost key renews with a visible row.
- **D3.** The host verifies the segment before each daily prune.
- **D4.** Editing a Việc's text fields writes no row; changing its repo does.
- **D5.** "Stop class" (always allowed, unchained when the key is unusable): cancel, reject, block, unblock, unlink.
- **D6.** The reader omits links and key id; the flag's reasons are a closed list.
- **D7.** A break only reports in V1-2.

**The EM edits `docs/v1-work-item-spec.md` (Q3 a is decided):** (1) the V1-2 paragraph of 3.2: replace "The step does **not** raise the store floor ... the next host continues it (D6)" with "step 29 raises the floor to 29; a host of V1-1 refuses the store (terminals only)"; add `src-tauri/src/keychain.rs` and `src-tauri/src/keychain/store.rs` (the reserved name, `migrate` and `movable` skipping it, the chain key's own route; revised 2026-12-12, the guard moved here from `src-tauri/src/monitor.rs`) and `src-tauri/src/host/tasks/` decision paths for gates, Plans and runs to V1-2's "may change" list; add the refusal while the key is unusable as the one change to a decision's behaviour (it now says "may not change any decision's behaviour"); add the event-log line of the newest row to the list of what it writes; (2) D6 in section 5: now "the audit step raises the floor", with reasons (1) to (3) of 3.9 here; (3) the line in D6 "the first real raise is V1-7" becomes "the first real raise is V1-2"; (4) the V1-1 story of 4.4 "As the owner who goes back one release after V1-2 ships, I find my store still opens" is false for V1-2 and V1-7: reword it to V1-1 alone; (5) the phase story "I can go back one release" in section 1 gets the same limit; (6) 3.3 item 5 and 3.2 V1-7 ("the stored void raises the floor") stay correct; the AC3/AC5 fixtures need no change.

## 8. Open questions (kept as asked; all answered on 2026-12-11)

**Answers.** Q1 = (c), Q2 = (b), Q3 = (a), Q4 = (b), all by the PM and all the recommendation. **Q1 extended by the PM, 2026-12-12:** (c) holds only for a key store that exists but is locked or unavailable; with no key store at all every decision is written unchained, marked "no key store", and none is refused (3.4). **Narrowed by the PM the same day:** that holds only while the table has never held a keyed row; after one, absent and the file switch are treated like locked. Q5 was not asked: the EM default is (a), no export, a paged read only.

1. **Q1. Khi kho khóa không dùng được (đang khóa, hủy lời hỏi, không có kho), quyết định có được ghi không?** (a) Từ chối mọi quyết định cần audit: chặt nhất, nhưng khóa keychain thì không dừng được gì. (b) Ghi mọi quyết định thành dòng "không khóa": không bao giờ chặn, nhưng ai làm kho khóa treo thì mở được cửa ghi dòng không kiểm chứng. (c) Từ chối các quyết định duyệt, mở, đóng, giao; vẫn cho hủy, từ chối, chặn, bỏ nối và ghi dòng không khóa. **Khuyến nghị (c)**: luôn dừng được việc (rule 14), mà không cho duyệt khi không ghi được dấu vết.
2. **Q2. Những quyết định có sẵn nào ghi audit ngay ở bước này?** (a) Chỉ các thao tác trên Việc. (b) Việc, cộng duyệt hoặc từ chối gate, Plan, và bắt đầu (kể cả do quy tắc), hủy, tiếp tục, xóa lần chạy quy trình; dòng của nhóm này chưa có mã khóa Desktop hay id thiết bị (chỉ tên vai trò), lần bắt đầu Lượt giao để V1-5 và V1-8. (c) (b) cộng quy tắc monitor, `sandbox.set`, công tắc cho phép chạy không có hàng rào, khóa Desktop: có việc không phải ghi vào store nên cần thêm một bước. **Khuyến nghị (b)**: mọi dòng đều vào cùng giao dịch với trạng thái, chi phí vừa.
3. **Q3. Có nâng "sàn" của store lên 29 không?** (a) Nâng: bản host trước V1-2 gặp store này chỉ chạy terminal, đổi lại không có chỗ trống trong audit. (b) Không nâng: lùi một bản vẫn mở được, nhưng host cũ ghi duyệt mà không có dòng audit; bước kiểm tra chỉ báo "thiếu dòng" sau đó. **Khuyến nghị (a) nếu chưa phát hành bản nào có bước 28** (EM kiểm), (b) nếu đã có.
4. **Q4. Cắt các dòng cuối hoặc khôi phục `host.db` cũ thì phát hiện thế nào?** (a) Chỉ ghi giới hạn này vào spec và vào câu trả lời. (b) Sau mỗi dòng, host ghi số dòng và mã liên kết mới nhất vào nhật ký sự kiện; kiểm tra báo "mất đuôi" nếu nhật ký thấy dòng mới hơn (chỉ 30 ngày, nhật ký ghi theo kiểu cố gắng). (c) Cũng giữ số dòng mới nhất trong kho khóa: chắc hơn nhưng thêm một lần gọi kho mỗi quyết định. **Khuyến nghị (b)**: rẻ, bắt được trường hợp phổ biến; (c) để sau.
5. **Q5. Desktop có được xuất audit ra tệp trong bước này không?** (a) Chỉ đọc có phân trang; xuất để V1-4 làm cùng màn hình. (b) Thêm lệnh xuất JSON (chỉ id, không có chữ) vào thư mục bạn chọn. **Khuyến nghị (a)**: chưa có màn hình để dùng, và lệnh xuất là thêm một đường đưa dữ liệu ra ngoài host.

## 9. Design

Design of 2026-12-12 by the architect, for the build, revised the same day after the security and code reviews (their findings are folded in below; the spec text of 3.4, 3.6, 3.7, 3.8 and section 5 was changed only where a fix changes the stated behaviour). Read for it: `host/store.rs` (steps, `floor_allows`, the gate, Plan and run writers), `host/store/items.rs`, `host/tasks/items.rs`, `host/tasks.rs` (`gate_decide_by`, the daily timer at `:980`), `tasks/orchestrator.rs`, `tasks/engine.rs`, `tasks/push.rs`, `tasks/api.rs:481-524`, `tasks/phone_ops.rs:672-786`, `tasks/phone_web.rs:430-461`, `tasks/monitors.rs:389-415`, `host/eventlog.rs`, `host/roles.rs`, `host/server.rs`, `keychain.rs`, `keychain/store.rs`, `monitor.rs:23-47`, `sandbox.rs:32-35, 224, 321`, `host_proto/msg.rs`, `host_proto/item.rs`, `Cargo.toml`, V0-4 rows P1-P8, S8, W1-W6, GT1-GT5, A1-A11, the `host-store-step` skill. **Not checked:** `tests/host_process.rs` beyond the names the spec cites; `pty_host.rs` (Desktop side, not touched); the V0-4 rows of `wfstep_set`/`wfstage_set` by number (S rows other than S8). Nothing was compiled.

### 9.1 Modules

| File | Holds |
| ---- | ----- |
| `src-tauri/src/host/audit.rs` (new) | the row encoding, the MAC, the key id, `stop_class`, `Keeper` (the key in memory, its unavailable mark, the unchained rows it wrote, its source), `Signer`, `verify` (pure, over rows and logged heads), `flag`, the fixed refusal texts; under `cfg(test)` the stand-in `MemKeys` |
| `src-tauri/src/host/store/audit.rs` (new) | every SQL statement on `audit_log`: `append` (the one insert), `has_keyed`, `last_key_event`, `rows` (for verify), `page` (for list), `prune` (the one delete) |
| `src-tauri/src/host/tasks/audit.rs` (new) | `Tasks::audit_signer`, `audit_flush`, `audit_verify`, `audit_prune` (R1a); `audit_list` and the answers of the two commands (R1b) |
| `src-tauri/src/keychain.rs`, `src-tauri/src/keychain/store.rs` | the reserved name, the chain key's own direct routes (9.4) |
| `src-tauri/src/host_proto/audit.rs` (new) | the wire types of 9.6 |

No new crate. HMAC-SHA256 is `ring::hmac` (`HMAC_SHA256`, `sign`, and `verify` for the constant-time check): `ring = "0.17"` is an unconditional dependency (`Cargo.toml:45`), so it is in `--no-default-features --bin iketerm-host` and on the three OSes. SHA-256 is `sha2` (already used). There is no `hmac` crate in `Cargo.toml`; `zeroize` is only a transitive dependency and is not added.

### 9.2 The row and the bytes that are MACed

**Table `audit_log`** (step 29, 9.7). One row per decision, numbered by `num`.

**Canonical message.** `msg = DOMAIN || field_1 || ... || field_24`, where `DOMAIN` is the ASCII bytes `iketerm.audit.v1.keyed\0` for a keyed row and `iketerm.audit.v1.unchained\0` for an unchained one (so a digest and a MAC never take the same input, and a v2 format cannot collide with v1). Each field is encoded as one of:

- absent (`NULL`): the single byte `0x00`;
- text: `0x01`, then its length in bytes as a 4-byte big-endian unsigned integer, then its UTF-8 bytes;
- integer: `0x02`, then the value as an 8-byte big-endian signed integer.

The field order is fixed: `num`, `id`, `at`, `host_uid`, `kind`, `actor`, `decider_id`, `target_kind`, `target_id`, `item_id`, `task_id`, `execution_id`, `from_state`, `to_state`, `rev_before`, `rev_after`, `outcome`, `keyed` (integer 0 or 1), `key_id`, `cp_first`, `cp_last`, `cp_count`, `cp_link`, `prev`. Every stored column except `link` is covered, so editing any one stored field breaks the row (AC15). Length prefixes and the type byte make the encoding unambiguous: no two field lists give the same bytes.

**Links.** `link = hex(HMAC-SHA256(key, msg))` for a keyed row; `hex(SHA-256(msg))` for an unchained row. Verify picks the domain prefix from the stored `keyed` column; a row with `keyed = 1` and no `key_id`, or with `key_id = "none"`, is `broken` (`key_id`). **The "no key store" mark** is `key_id = "none"` on an unchained row (covered by the digest like every field); an unchained row written with a key store that is locked or unavailable has `key_id` `NULL`. `prev` is the `link` of the row numbered `num - 1`, or for row 1 the start value: 64 ASCII zeros. Lowercase hex, 64 characters.

**Key id.** `key_id = first 16 hex of SHA-256("iketerm.audit.v1.key-id\0" || key)`. It is the only value derived from the key that leaves memory other than the links (the spec allows the key id; the head link goes to the event log by the PM's Q4 b).

**Values.** `id` is `au-<12 hex>` (`store::new_id("au")`); `at` is `now_iso()` (UTC, whole seconds); `host_uid` is the event log's `host_uid()`; `decider_id` is `NULL` for "not recorded". Every text field is at most 256 bytes: a longer one (in practice only an actor such as `extension:<id>` or a queue name) is cut to at most 200 bytes on a character boundary and given the suffix `~` plus the first 16 hex of SHA-256 of the whole value, so the append never fails on length and two long actors stay apart. **Group B actor:** `phone:<name>` is stored as `phone` (section 3.2 forbids a device name in a row; 3.1 names `Decider.by`, which carries the name, `phone_web.rs:424`). Every other `Decider.by` (`desktop`, `rule:<id>`, `extension:<id>`, `discord`, `plan:<id>`, a queue) is stored as is.

**Kinds** (the event each decision already emits), with `target_kind`, the states and `outcome`:

| Kind | V0-4 | Target | from to | outcome |
| ---- | ---- | ------ | ------- | ------- |
| `item.created` | A1 | item | `NULL` to the status | none |
| `item.moved` | A2-A5, A11, A6 | item | status to status (revision before and after) | none |
| `item.cancelled` | A7 | item | status to `cancelled` | none |
| `item.reopened` | A8 | item | status to `todo` | none |
| `item.blocked`, `item.unblocked` | A9 (a person) | item | none (the revision is stored in both) | none |
| `item.linked`, `item.unlinked` | link of a root Lượt giao | item, `task_id` set | none | none |
| `item.edited` | repo set, changed or cleared | item | none | `repo_set`, `repo_changed`, `repo_cleared` |
| `gate.decided` | GT2, GT3 | gate, `task_id`, `execution_id` | `pending` to the state | `approved`, `rejected` |
| `plan.approved`, `plan.rejected` | P2, P3 | plan, `task_id` | `proposed` to the state | none |
| `plan.cancelled` | P7 | plan, `task_id` | the state to `cancelled` | none |
| `wfrun.started` | W1 | run, `task_id` (root) | `NULL` to `running` | none |
| `wfrun.cancelled` | W4 | run | `running` to `cancelled` | none |
| `wfrun.resumed` | W5 | run | the state to `running` | none |
| `wfrun.deleted` | W6 | run | the state to `NULL` | none |
| `wfrun.stage_done` | S8 | run, `to_state` is the stage's new step state | `running` to `succeeded` or `failed` | `succeeded`, `failed` |
| `key.created` | (audit) the first key of the folder | `audit` | `to_state` = the route kind (`keychain`, from `chain_route()`) | none |
| `key.renewed` | (audit) a lost key replaced | `audit` | `to_state` = the route kind | the previous key id |
| `audit.restarted` | (audit) a key found while the table holds no keyed row (the table was emptied or replaced) | `audit` | `to_state` = the route kind | none |
| `audit.unvouched` | (audit) unchained tail rows this host process did not write, or rows it wrote unchained that are gone, before a keyed row is put after them | `audit`, `cp_first`, `cp_last` = their range | none | none |
| `audit.checkpoint` | (audit) | `audit`, `target_id` = `<cp_first>-<cp_last>` | none | `unverified` when the removed rows held a range verify could not check, else none |

The five audit rows are keyed, except on a host with no key store (9.4), where the checkpoint is unchained and marked. `item_id` is filled for every row that has a Việc: for group B by the same SQL as `item_of_task`, run inside the transaction (`item_of_task` is refactored to call a `fn item_of_task_in(c: &Connection, task: &str)`). `actor` of the five audit rows is `host`.

**Stop class** (D5, plus the EM's ruling of 2026-12-12): one function `audit::stop_class(kind, outcome) -> bool`, used both by the signer and by `verify`. True for `item.cancelled`, `item.blocked`, `item.unblocked`, `item.unlinked`, `gate.decided` with outcome `rejected`, `plan.rejected`, `plan.cancelled`, `wfrun.cancelled`, and `wfrun.stage_done` with outcome `failed` (it ends a run and starts nothing, so a bad key traps nobody). False for everything else, including `wfrun.stage_done` with `succeeded` and `wfrun.deleted` (W6 stays refused while the key is unusable: EM default, to be told to the PM).

**No-key-store rule** (PM, Q1 extended, 2026-12-12; it replaces the EM's Linux rule and answers Q-A5). A host with no key store **whose audit table holds no keyed row** has no chain key: a Windows or Linux build (only macOS keys the chain in V1-2, 9.4 "Platforms"), a Mac with the file switch on (`route_kind` is `none` for all three, no call), and a host whose key-store read answered absent (a Mac with no login keychain). The `Keeper` alone decides it (9.4) and hands out a no-key-store `Signer`; `append` never reads a file to decide it, and refuses a no-key-store `Signer` on a table that holds a keyed row (9.3). **Once a keyed row exists** (PM, on the downgrade, 2026-12-12), absent and the switch are the same as locked: the `Keeper` ignores the switch and reads the key, and a key store that answers absent is unusable (9.4). Every row there is unchained and marked (`key_id = "none"`), whatever its kind, and nothing is refused for want of a key. Every decision is still recorded in its transaction; the answers say `tamperEvident: false` with reason `no_key_store` and `keyKind: "none"`, and verify answers `cannot_verify` (`no_key_store`) over the marked rows (the digests still catch an accidental edit). Only a key store that exists but is locked or unavailable refuses (Q1 c).

### 9.3 The audit write inside each transaction

**Signer.** Every audited path gets a `Signer` from `Tasks::audit_signer(class)` after its caller and decider checks (`desktop_only`, the client check of `decide_plan`, `item_check`: a refused caller makes no key-store call) and before it takes any lock of its own (9.9). `Signer` holds `Option<Arc<ChainKey>>` (none: unchained), whether it is a no-key-store `Signer` (set only by the `Keeper`), the route kind, the host uid, a handle on the `Keeper`'s set of unchained rows it wrote, and the `Head`s its appends made (`Mutex<Vec<Head>>`, a leaf lock). With no key store and no keyed row, every path gets a no-key-store `Signer` and nothing is refused. With the key unusable (locked or unavailable; after a keyed row, also absent or switched), a stop-class path gets an unchained `Signer`; any other path gets `Err(ErrorBody { code: Forbidden, message })`, where `message` is one of the fixed texts of 9.4 ("Per route: no key store, or a key store that is unusable"): it names the cause and the remedy and holds no key material. `Forbidden` is the code `secret_err` already gives a missing key store (`tasks.rs:148`). Options weighed: `InvalidArgs` would send a queued request back to waiting by itself (`api.rs:511`), but it tells a client its input was wrong; `Forbidden` with the pre-check below keeps the request waiting and says what is true. **Chosen `Forbidden`.**

**The one insert.** `store::audit::append(tx: &Transaction, row: &NewRow, s: &Signer) -> Result<(), String>`, in this order inside the transaction:

1. **Class held at the row.** An unchained `Signer` is refused (`host.db: ...`, so the decision is not written) unless `stop_class(row.kind, row.outcome)` holds or it is a no-key-store `Signer` (9.2; set by the `Keeper`, never read from a file by `append`). A no-key-store `Signer` is also refused when the table holds a keyed row (`EXISTS (SELECT 1 FROM audit_log WHERE keyed = 1)`, read in the transaction: a key made between the `Signer` and the append never gets a marked row after it). A no-key-store `Signer` writes `key_id = "none"`; any other unchained `Signer` writes `NULL`. The class is picked before the locks; this check holds it to the row's kind fixed inside the transaction.
2. **Unvouched tail.** With a keyed `Signer`: the unchained rows after the newest keyed row are read; if any of them is not in the `Keeper`'s set of `(num, link)` pairs this process wrote unchained, with the same link, a keyed `audit.unvouched` row naming their range (`cp_first`, `cp_last`) is appended first. So a row the host wrote and someone later edited, digest recomputed, is unvouched too. Also, when the largest number in the set is above the table's `MAX(num)` (rows this process wrote unchained were cut off or the store was restored), the `audit.unvouched` row names `MAX(num) + 1 ..= that number` (security delta review M4; AC12i). A keyed append then empties the set. An unchained append adds its `(num, link)` to the set, marked rows included (a Mac can get its key store back in the same process); only on a Linux build, where no keyed row can follow, the set is not kept.
3. Reads `MAX(num)` and that row's link, sets `num = max + 1` (1 on an empty table) and `prev`, computes `link`, inserts, and pushes `Head { num, link }` into the `Signer`.

All store writes go through the one `Mutex<Connection>`, so two decisions at the same moment are two numbers in one order (AC8). Under `cfg(test)`, `Store::fail_audit_for_tests(true)` makes `append` return an error (AC5).

**The heads.** The Tasks function calls `audit_flush(&signer)` only after its store function returned `Ok` (so the transaction committed): one `audit.head` event per `Head` (9.8), whether or not the event log works. A store function that returned `Err` rolled back, and its heads are dropped with the `Signer`.

**Failure order.** The `Signer` is obtained first (a refusal changes nothing). Then the store function runs the decision's own statement and `append` in one SQL transaction: if `append` fails the transaction is dropped and nothing is written. The event log is written after the commit and its failure changes nothing (V0-4 AC22).

**Per path.** Tasks function, then the store function that carries the row. Every store function in this table gains the parameter `s: &Signer` (for `item_edit`, `Option<&Signer>`), including `plan_decide`, `gate_decide_push`, `wfrun_delete`, `wfrun_resume` and the `item_*` writers. Store functions marked "new" are separate from the writers the host uses for its own (kind O) transitions, so the scan of AC6 can tell them apart.

| Decision | Tasks function (file) | Store function, in its transaction | Class |
| -------- | --------------------- | ---------------------------------- | ----- |
| A1 | `item_create` (`tasks/items.rs`) | `item_create(n, by, decider_id, s)` | refused |
| A2-A8 | `item_move_by`, `item_close_by` via `item_written` | `item_status_write(..., s)`: the row only when `n == 1`; revision before `rev`, after `rev + 1` | `item.cancelled` stop, else refused |
| A9 | `item_block` | `item_block(id, blocked, reason, by, decider_id, s)` | stop |
| link | `item_link` | `item_link(item, task, by, decider_id, s)`: the row only on `Linked::Done` | refused |
| unlink | `item_unlink` | `item_unlink(task, by, decider_id, s)`: the row only when it was linked | stop |
| repo | `item_edit`: a `Signer` only when the edit sets or clears `repo` | `item_edit(id, ch, by, decider_id, s: Option<&Signer>)`: a row only when the stored repo differs before and after | refused |
| GT2, GT3 | `gate_decide_by` (`tasks.rs`): the signer is taken there and passed to `push_decide(a, by, s)` (`push.rs`) | `gate_decide(id, state, by, s)` and `gate_decide_push(id, state, by, push, s)`, each now one transaction | approve refused, reject stop |
| P2, P3 | `decide_plan` (`orchestrator.rs`), signer before `sched` | `plan_decide(id, to, by, s)` | approve refused, reject stop |
| P7 | `cancel_plan_by(id, by)`: `server.rs:452` passes `name` | new `plan_cancel(id, by, s)` (`plan_move` stays for P4-P6, P8) | stop |
| W1 | `wfrun_start_by` (`engine.rs`), signer right after `refuse_unattended` and before `create_by` | `wfrun_create(n, s)` | refused |
| W4 | `wfrun_cancel_by(id, by)`: `server.rs:482` passes `name`, `phone_ops.rs:689` passes `discord` | new `wfrun_cancel(id, by, s)` (`wfrun_move` stays for W2, W3 and `end_run`) | stop |
| W5 | `wfrun_resume` | `wfrun_resume(id, from, stages, by, s)` | refused |
| W6 | `wfrun_delete_by(id, by)`: `server.rs:481` passes `name` | `wfrun_delete(id, by, s)`; the shared body `delete_run` stays and is also used by `wfruns_prune` (kind O, retention) | refused |
| S8 | `wfrun_stage_done` | new `wfstage_end(run, stage, state, note, by, s)`: every step of the stage set in one transaction with the row; `set_at` then only announces | `failed` stop, `succeeded` refused |

With `ok = false` the run then ends `failed` through `fail_run` and `end_run` (`wfrun_move`), a second transaction. V0-4 marks that W3 case D for the Desktop; here the S8 row is the record of the Desktop's decision, and the run's end that follows is written as the host's consequence, like W2 and W3 (host). Accepted by the EM (2026-12-12).

**The decider after the wait** (security delta review, minor; V1-1 code fixed in R1a). `audit_signer` may wait up to 5 s. The Việc paths that pass `under_start_lock` check the decider again there; `item_create` (`tasks/items.rs:268`), `item_block` (`:439`) and `item_unlink` (`:473`) do not, so each calls `item_check(by, false)` again after `audit_signer` returns and before its store write (AC12n).

The old one-argument `wfrun_cancel(id)` and `cancel_plan(id)` stay as `#[cfg(test)]` wrappers that pass `desktop`, so the existing tests keep their calls.

**Before a request is consumed.** `api_request_approve` (`api.rs:488`) and `phone_decide_request` (`phone_ops.rs:752`) move the request to `approved` before they start the run, and any error other than `InvalidArgs` leaves it `failed` for good. Both call `audit_signer(Refused)` before that move only for a request that will reach `wfrun_start_by` (the `_` arm of `api.rs:498`, the `else` arm of `phone_ops.rs:761`; never `task`, `subtask` or `note`, which write no audited row), as `refuse_unattended` already is, so a locked key store leaves the request waiting. The rule start (`monitors.rs:413`) reaches the refusal inside `wfrun_start_by` before anything is made (AC12 g). The extension start (`reactions.rs:483-485`) holds `reactor.started_by` across `wfrun_start_by`; it calls `audit_signer(Refused)` before taking that lock, so a 5-second key call never holds the reactor (the second call inside `wfrun_start_by` then finds the key in memory or the unavailable mark).

**Off the connection thread.** `server.rs:451-490` and `:558-566` answer the Plan, run and Việc commands on the connection's own thread, which also serves `Command::Write` (`:601`): a 5-second key call would stall typing. Every audited command (`plan.decide`, `plan.cancel`, `wfrun.start`, `wfrun.cancel`, `wfrun.resume`, `wfrun.stage_done`, `wfrun.delete`, `item.create`, `item.edit`, `item.move`, `item.close`, `item.block`, `item.link`, `item.unlink`) and both reader commands go through `off_thread`, as `GateDecide` does (`:428-434`), with the Desktop check before the thread is made.

**`plan_runs` on a failed approval.** `decide_plan` puts the Plan's settings in `plan_runs` before `plan_decide` (`orchestrator.rs:146`) and removes them only when it returns `Ok(false)`; an `Err` (now also a failed audit insert) leaves the entry. V1-2 fixes it: the entry is removed on any result other than `Ok(true)`.

**W1 exception (accepted by the EM, 2026-12-12).** `wfrun_start_by` makes the root Lượt giao with `create_by` before `wfrun_create`, in its own transaction. If `append` fails, the run, its stages and its row are not written, and the root is cancelled, as on every late refusal of a start today (`engine.rs:188`, `:213`). AC5 for W1 therefore checks "no `wf_runs` row, no audit row, the root left cancelled", not "every other row unchanged". Options weighed: (a) one store function making the root, the run and the row together, which moves the Task insert and the grant check into the store: larger, and the root is group C, which this step defers; (b) the exception. **Chosen (b).**

### 9.4 The key

**The chain key never takes H4's token route** (security review, blocking). `Store::get`/`set` of `keychain/store.rs` fall back to `secrets.json` (`:369-371` the file route, `:381-383` a locked keychain answers the file's entry, `:399` an absent keychain reads as "not found"), `migrate` (`:294-323`, rule M2) copies a file value over the keychain item from either process, and writing `secrets.mode` (`keychain.rs:78`) flips the route to the file. Through that route anyone who can write the data folder could plant `{"audit:<scope>": "<hex>"}` in `secrets.json`, or write `secrets.mode`, make the host take or renew a key they know, and re-sign the table. So:

- `pub const AUDIT_PREFIX: &str = "audit:"` and `pub fn reserved(name: &str) -> bool`: true when the name, trimmed, starts with `audit:` compared without ASCII case. The public `get`, `set`, `set_typed` and `delete` refuse a reserved name with the fixed error "tên này dành riêng cho ikeTerm" / "this name is reserved for ikeTerm". The four Tauri callers, `secret_set`, `secret_exists`, `secret_delete` (`monitor.rs:26-46`) and `monitor_exec` (`monitor.rs:17`), reach the key store only through these, so they refuse it without a change to `monitor.rs`; `MonitorSecretSet` accepts only `linear:api`, `jira:<site>`, `sentry:<site>` already.
- `movable()` (`keychain/store.rs:147`) is false for a reserved name, so `migrate` never copies a file entry named `audit:` into the keychain, in either process.
- `pub(crate) fn chain_key_get(dir, name) -> Result<Option<String>, KErr>` and `pub(crate) fn chain_key_set(dir, name, value) -> Result<(), KErr>` take their own route, with no file, no 30-second cache, no legacy service and no migration:
  - **macOS:** two new methods of `keychain::store::Store`, `chain_get` and `chain_set`, that call its `find` and `store_value` directly (the `security` line, the 5-second bound and the process mutex stay). They never read `secrets.mode` (the `Keeper` reads the switch, and only while the table holds no keyed row). `Err(Absent)` only when `login()` (`keychain/store.rs:196`) finds no login keychain. Every other failure is `Err(Unavailable)`: locked, cancelled, no answer, a failed start of `security`, and exit 37, which `item` (`:225`) and `security.rs:138` map to absent for tokens but which must not read as absent for the chain key (security delta review M2). Exit 44 only: `Ok(None)`.
  - **Windows and Linux:** `Err(Absent)` with no call (route `none`; PM, 2026-12-12: only macOS gets the keyed chain in V1-2, see "Platforms" below).
  A scan test holds that only `host/audit.rs` calls them.
- `pub fn route_kind(dir) -> &'static str`, no key-store call: `keychain` on macOS with the file switch off; `none` otherwise (the switch on, Windows, Linux). `none` sends the `Keeper` to the no-key-store path with no call, only while the table holds no keyed row (9.2). `pub fn chain_route() -> &'static str` is the same without the switch (`keychain` on macOS, `none` elsewhere); it names the route in key rows and in the renewal check of step 7, so the switch never changes them.

**Platforms** (EM scope, drawn from the PM's remark of 2026-12-12 "in practice I only work on this machine, one machine at a time, may change later"; not a PM decision, reversible). Only macOS gets the keyed chain in V1-2. Windows and Linux take the no-key-store path for good: unchained rows marked `key_id = "none"`, nothing refused, `no_key_store` in the flag. Windows never fences a run, so a keyed chain there would never have been tamper-evident. The none path is the other path of every `cfg(target_os)` branch: all three OSes build it, and its tests run on every OS. The owner works on one machine at a time and may later move to a Windows or Linux machine. Upgrade: when the owner works on a Windows or Linux machine, a keyed chain there is the next step (Windows: Credential Manager, a `wincred::read_typed` that answers "not found" only on `ERROR_NOT_FOUND`; Linux: after the Secret Service of IKE-299); until then those hosts record unchained rows marked `key_id = "none"`. Several machines, or moving a data folder between machines, are not designed here (section 6).

**Name.** `audit:<16 hex of SHA-256 of the data folder's canonical path>` (`audit::chain_key_name(dir)`). On macOS the account is per folder already; the scope in the name keeps one key per data folder even if a later route keys by name only (AC10b).

**Value.** The 32 bytes as 64 lowercase hex characters (the routes keep text).

**`Keeper`** (in `Tasks`, made with the data folder and the host uid; field `audit`): the key mutex `Mutex<Option<Arc<ChainKey>>>`, the mark (the cause, `Unavailable` or `Absent`, and the value of `keychain::retry_epoch()` when that `Err` came), the set of unchained rows this process wrote (`Mutex<BTreeMap<u64, String>>`, number to link, a leaf lock), and the source. `no_store()` is `keychain::route_kind(dir) == "none"` for `KeySource::Keychain` (Windows, Linux, the macOS file switch), false for `Mem`, true for the test source `NoStore`. `keyed` is `store.audit_has_keyed()`, read under the key mutex. `keychain::retry()` now also raises a process-wide `RETRY_EPOCH` (an `AtomicU64`, on every OS), so a mark from an older epoch is void. `audit_signer(class)`, under the key mutex:

1. A key in memory: keyed `Signer`.
2. `!keyed` and `no_store()`: no-key-store `Signer`, for every class, no call (9.2).
3. The mark is set for the current epoch: `Absent` and `!keyed` gives a no-key-store `Signer`; `Absent` with `keyed`, and `Unavailable`, are unusable; no call either way, until "Thử lại" or a restart (AC9, AC12 c).
3b. `keyed` and `no_store()` on a build with no chain route (Windows, Linux: a store carried over from a Mac): unusable, no call. On macOS the switch is ignored here: step 4 reads the key (PM, on the downgrade).
4. `chain_key_get`. `Ok(Some(v))`: 64 hex characters, else unusable (`Other`). Kept in memory. If `store.audit_has_keyed()` is false, a keyed `audit.restarted` row (route in `to_state`) is written in its own transaction first: a key with no keyed row means the table was emptied or replaced.
5. `Ok(None)` and no keyed row: a first key. 32 bytes from `getrandom`, `chain_key_set`, then `chain_key_get` once more (the direct route has no cache to `forget`) and compare. Equal: keep it and write a keyed `key.created` row (route in `to_state`) in its own transaction, so a later decision whose own transaction fails still leaves a keyed row. Otherwise unusable.
6. `Ok(None)` with keyed rows present: **lost**. A second `chain_key_get` must also answer `Ok(None)`, and the route kind named by the newest of `key.created`, `key.renewed`, `audit.restarted` (`store.audit_last_key_event()`) must equal `chain_route()`; else unusable (renewing into another route is refused). Then a new key is made as in 5 and a keyed `key.renewed` row (outcome: the key id of the newest keyed row) is written in its own transaction.
7. `Err(Absent)`: sets the mark `Absent`; `!keyed`: no-key-store `Signer` for every class (PM, Q1 extended); `keyed`: unusable (PM, on the downgrade). Any other `Err`: unusable, and `Unavailable` sets the mark `Unavailable`. Unusable: a stop class gets an unchained `Signer` (`key_id` `NULL`); anything else is refused with the fixed text of the table below, never with `KErr.msg` (`phone_ops.rs:779` sends up to 200 characters of an error to the phone chat).

`audit_signer` logs the `audit.head` of each `key.created`, `key.renewed` or `audit.restarted` row it writes, after that row's own commit. No key-store call happens at host start: the first call is the first audited decision (AC9). With a key already saved, a burst reads it once; the first key of a folder costs a read, a write and a read-back (AC10), then none.

**Per route: no key store, or a key store that is unusable** (EM rulings, 2026-12-12, revised after the security review and by the PM's Q1 extended, 2026-12-12). The host never falls back by itself from the key store to a file (H4 rule), and the chain key has no file route at all. With no keyed row, absent takes the no-key-store path; once a keyed row exists, absent and the switch refuse like locked (PM, on the downgrade).

| Host | Table holds a keyed row? | Non-stop decision; fixed text (vi / en) | Answers' flag |
| ---- | ------------------------ | --------------------------------------- | ------------- |
| Windows, Linux (`route_kind` `none`) | no (the host writes none) | written unchained, marked; never refused; no call | reason `no_key_store` (Windows also `no_fence_on_this_os`), `keyKind: "none"` |
| Windows, Linux | yes (a store carried over from a Mac; not designed, section 6) | refused: "Thư mục dữ liệu này giữ dấu vết có khóa được ghi trên máy Mac; quyết định này bị từ chối." / "This data folder holds a record keyed on a Mac; the decision is refused." (the "Mac record" text; no remedy: moving a data folder is not designed, IKE-307); stop class unchained; no call | reason `no_key_store` (Windows also `no_fence_on_this_os`), `keyKind: "none"` (from `chain_route()`) |
| macOS, file switch on, or no login keychain | no | written unchained, marked; never refused (switch on: no call; no login keychain: one read, then the mark) | reason `no_key_store`, `keyKind: "none"` |
| macOS, file switch on, login keychain present | yes | the switch is ignored and the key is read: usable, the decision is keyed and not refused; locked or any other failure, refused as in the last row | as the fence says |
| macOS, no login keychain (switch on or off) | yes | always refused: "Không tìm thấy Keychain đăng nhập mà host này đã dùng để ghi dấu vết, nên quyết định này bị từ chối. Đăng nhập vào máy Mac để Keychain trở lại, rồi bấm Thử lại trong Cài đặt." / "The login Keychain this host used for its audit record is gone, so the decision is refused. Log in to the Mac so the Keychain is back, then press Thử lại in Settings." (the "gone" text) | as the fence says |
| macOS, login keychain locked, its prompt cancelled, no answer in 5 s, a failed start of `security` or exit 37 (a remote Mac over SSH; a host started before the first unlock) | either | refused: "Keychain đang khóa nên chưa ghi được dấu vết; quyết định này bị từ chối. Mở khóa máy Mac rồi bấm Thử lại trong Cài đặt." / "The Keychain is locked, so the decision cannot be recorded and is refused. Unlock the Mac, then press Thử lại in Settings." | as the fence says |

`no_key_store` is a fourth reason of `AuditFlag`; `tamperEvident` is true only with no reason, so AC27 holds and is stricter. The three texts ("locked", "gone", "Mac record") are constants in `host/audit.rs` through `tr(...)`; they hold no key, key id, link, path, name or `KErr.msg`. None names the file switch (it is no remedy for the chain key). Not in V1-2: an owner action "start a new chain" for a Mac that lost its login keychain for good (it would write a keyed `audit.restarted`-like row under a new key after the owner confirms, and verify would report everything before it as `cannot verify`); cost: one Desktop command, one confirm dialog in V1-4 and one test set, about a day.

**Every test path uses the injected `KeySource`** (`Mem` by default, or the keychain stand-in when a test sets `Keychain`): no `cargo test` on a dev Mac or a CI runner reaches the real login keychain, or raises a prompt (the audit never calls the Credential Manager). The only processes that reach a real key store are the `#[ignore]` tests that start the real binary (AC9b, AC28), run by hand.

**For verify and prune**, `Keeper::verify_key() -> KeyState`, where `enum KeyState { Usable(Arc<ChainKey>), Unavailable, Lost, NoStore }` (security delta review B1). The key in memory first. Then, **with a keyed row in the table**, `NoStore` is never answered: the switch is ignored and the key is read once (the `Unavailable` mark of the current epoch answers `Unavailable` with no call; else one `chain_key_get`: `Some` usable, `None` lost, any `Err`, `Absent` included, unavailable), so rule 3 checks every keyed row's HMAC whenever the key is readable. **With no keyed row**: `NoStore` when `no_store()` or the mark is `Absent`; else one `chain_key_get` (`Err(Absent)` gives `NoStore` and sets the mark; another `Err` unavailable; `Some` or `None` as above). `Keeper::key_kind(keyed: bool, newest_marked: bool)` answers `none` when no key is in memory, `!keyed`, and `no_store()` holds, the mark is `Absent` for the current epoch, or the newest row carries the "no key store" mark (the reader passes both from the read it makes anyway, so a restarted host on a Mac with no login keychain says `none` before any call); else `chain_route()`. It makes no call; the answers' flag uses it. Limit: on such a Mac with an empty table and no call made yet, the flag follows the route until the first decision. **Switch turned on while a key is in memory:** rows stay keyed and `keyKind` stays `keychain` until the host restarts (the key is kept in memory and never re-read; "Thử lại" clears only the mark). It never makes or renews a key and writes no row, so a verify that finds the item gone answers `cannot verify` with `key_lost`; the next audited decision renews.

**Race.** One host per data folder (`host.lock`), and only the host makes or reads the key (the Desktop process cannot name it, and `migrate` skips it); inside the host, the key mutex makes one read or one create for a burst (AC8, AC9).

**In memory.** `ChainKey { bytes: [u8; 32], id: String }` writes zeros over `bytes` with `std::ptr::write_volatile` in `Drop`; a renewal drops the old one. Honest limit: the `security` output and the hex `String` read from it, and the pads inside `ring::hmac::Key` (made per row and dropped), are not zeroed. The 30-second cache and `migrate` no longer touch the chain key.

**Source and tests.** `enum KeySource { Keychain, #[cfg(test)] Mem(Arc<MemKeys>), #[cfg(test)] NoStore }`. Under `cfg(test)` the default is `Mem` on all three OSes, usable and with a store (so the keyed logic is tested on every leg although only macOS keys in production; AC12k uses `NoStore`, and `Mem` answering absent), so the existing tests that approve or start through `Tasks::new` keep working. `MemKeys` keys by name only, records every call, and answers usable, locked, absent or hang (sleeps 5 s, then locked) per call, with no memory of its own: the stickiness under test is the `Keeper`'s mark. AC9's and AC12 c's "no call until retry" run twice: with `Mem` on every OS (the `Keeper` mark), and with `KeySource::Keychain` on macOS, which under `cfg(test)` reaches the real `keychain/store.rs` code over its existing `Fake` runner (the stand-in's `security` call lines are also what AC10 checks). On Windows and Linux `KeySource::Keychain` is route `none` and makes no call at all; AC12k runs it there, so the production none path is tested on both. `Tasks::audit_source_for_tests(KeySource)` swaps it. `Signer::test()` (for the store-level tests that call `wfrun_create` or `gate_decide` directly) is keyed with the fixed test key of 32 bytes `0x11`; tests that verify a chain use the `Mem` source, never `Signer::test()`.

### 9.5 Verify

`audit::verify(rows, heads, key: &KeyState) -> Verdict`, pure (`KeyState` of 9.4). `rows` are read in `num` order under the store mutex (the key is fetched first, without that mutex; with no keyed row in the table no key is asked for, AC18). `heads` are the `audit.head` events of the event log: `log.page(Some(0), None, u32::MAX, |v| v["type"] == "audit.head")`, read before the store mutex is taken. Every rule is checked row by row in `num` order; `broken` reports the **lowest** bad row number as `firstBad`, with the `why` of the first rule that fails at that row (ranked by row, not by rule). The closed list of `why`: `gap`, `start`, `link`, `key_id`, `unchained_kind`, `key_store_dropped`, `tail_missing`, `fork`.

1. **Numbers** rise by one from the lowest row: else `gap` at the row after the gap. (Rows are read `ORDER BY num`, so two swapped rows show as `link`.)
2. **Anchor.** Lowest row number 1: its `prev` is the start value. Higher: the table holds an `audit.checkpoint`, keyed, or unchained with the "no key store" mark when **no keyed row has a lower number than that checkpoint** (then its range is `cannot verify`, `no_key_store`; the prune writes a marked checkpoint only on a table with no keyed row, so a marked checkpoint after keyed rows is forged), with `cp_last = lowest - 1`, and the lowest row's `prev` equals that checkpoint's `cp_link`. Else `start`. The checkpoint sits at the tail (numbers are never reused), and its own link covers `cp_link`, so editing it breaks the checkpoint (AC21).
3. **Links.** Each row's `prev` is the `link` of the row before. A keyed row with the current key id: `ring::hmac::verify` of its link. An unchained row: SHA-256 of its message. Mismatch: `link`.
4. **Key ids.** A keyed row with no `key_id` is `key_id`. Rows split into segments at each **keyed** `key.renewed` row (an unchained one splits nothing and is `unchained_kind`, rule 5). Inside a segment every keyed row has one key id, and a `key.renewed` row's outcome equals the key id of the keyed rows before it. Only the last segment can use the current key; rows of an earlier segment are `cannot verify` (`key_lost`) with their range, and continuity is still checked through `prev`. A key id that is not the current one anywhere else is `broken` (`key_id`): an edited key id cannot turn a break into "cannot verify".
5. **Unchained.** A row with `keyed = 0` and the "no key store" mark (`key_id = "none"`) whose kind is a decision kind of 9.2 or `audit.checkpoint` is `cannot verify` (`no_key_store`), whatever the key state now (PM, Q1 extended), **unless a keyed row has a lower number**: then it is `broken` with `key_store_dropped` (the host never writes a marked row after a keyed one, 9.3 step 1; PM, on the downgrade; security delta review M1). An unchained `key.created`, `key.renewed`, `audit.restarted` or `audit.unvouched`, marked or not, is `unchained_kind`. A row with `keyed = 0`, no mark, and `stop_class(kind, outcome)` false is `unchained_kind`. Any other `key_id` on an unchained row is `key_id`. Unchained rows after the last keyed row are `cannot verify` (`unchained_tail`) with their range. `unchained` counts them all. A keyed row after an unchained one covers its link through `prev` (AC12 e).
6. **Unvouched and restarted.** The range an `audit.unvouched` row names is `cannot verify` (`unvouched`): those unchained rows were found, not written, by this host process. A range that reaches the `audit.unvouched` row's own number names rows this process wrote that are gone (M4); it is reported by number only. An `audit.restarted` row is a range `{n, n}` with `restarted`: what came before it is gone.
7. **Tail (Q4 b).** The highest `n` among the logged heads is above the table's highest `num`: `tail_missing` at that `n`. A logged head whose `n` is still in the table with a different link: `fork` at that `n` (a restored `host.db` that was written to again).
8. **No key** while keyed rows exist (`Unavailable`; `NoStore` cannot occur then, 9.4): `cannot verify` (`key_unavailable`) over the keyed range, never `ok` and never `broken` from their links. Rules 1, 2, 3 (digests of unchained rows), 5, 6 and 7 still run. With the key readable, rule 3 checks the HMAC of every keyed row of the last segment; nothing skips it.

`status`: `broken` if any rule broke; else `cannot_verify` if any range; else `ok`. `rows` is the row count. `limits` is always `["tail_30_days"]` (the tail check lasts as long as the event log). Verify writes nothing.

**Prune** (`Tasks::audit_prune(now)`; `store::audit::prune` is the one `DELETE` on the table). The removable rows are the rows from the lowest up to the last row before the first row with `at >= now - 365 days`, never the newest row. When there are none, nothing more happens (no key, no event). Otherwise it takes `Keeper::verify_key()` (a read when no key is in memory, never a create); `Unavailable` or `Lost` writes `audit.prune_refused` and removes nothing (AC21): the checkpoint could not be keyed. With keyed rows the switch is ignored and `NoStore` never comes (9.4), so a marked checkpoint is written only on a table with no keyed row. With the key, or `NoStore`, then the store mutex, in one transaction: `verify` over **the removable prefix only** (spec 3.6: "the rows it would remove"), with rule 2 for its anchor and rules 3 to 6 inside it; the tail rule does not apply. A `broken` row in the prefix: nothing is removed and `audit.prune_refused { "n": <that row> }` is written. Otherwise `append` an `audit.checkpoint` (keyed; under `NoStore` unchained and marked) with `cp_first`, `cp_last`, `cp_count`, `cp_link` = the link of row `cp_last`, and outcome `unverified` when the prefix held a `cannot verify` range (a lost key, unvouched rows), then delete rows `cp_first..=cp_last`. So one lost-key segment or one recent break never stops retention for ever: a break younger than a year is outside the prefix, and a lost segment older than a year is removed with a checkpoint that says so.

**Trigger.** Options weighed: (a) at host start and on the daily timer of `tasks.rs:980`, which reads the key at a start whenever year-old rows exist: a key-store call (and on a locked Mac a prompt) with nobody at the screen, against H4 AC23b, and the host leaves after 10 idle minutes so the timer rarely fires; (b) after an audited write only, at most once per calendar day (a `Mutex<Option<NaiveDate>>` in `Keeper`). **Chosen (b)**, without the daily timer (code review: the write trigger is enough). Retention check: rows are kept at least one year (D11, AC20) and removed at the first audited decision of a day once they are older; a host on which nobody decides anything keeps them longer, which D11 allows (it sets a minimum, and spec 3.6 now says "at most once a day, after a decision"). The prune runs on a thread of its own (as `kick_run` does), never under `sched` or `starting`. Tests call `audit_prune(now)` with a moved clock, with and without a usable source.

### 9.6 The reader

New cap `CAP_AUDIT = "audit"` in `hello` (`server.rs:312`). Not `work_items`: a new Desktop on a V1-1 host has `work_items` and no audit commands. Both commands are in the `Need::Desktop` arm of `roles.rs`, `Tasks` checks `desktop_only(client)` too, and both are answered through `off_thread` (verify reads the event log and may wait on the key store).

```rust
// host_proto/audit.rs; Command::AuditList (#[serde(rename = "audit.list")]) and Command::AuditVerify(Empty) (#[serde(rename = "audit.verify")])
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct AuditList { pub limit: Option<u32>, pub before: Option<u64>, pub item: Option<String>, pub target: Option<String>, pub kind: Option<String> }
#[serde(rename_all = "camelCase")]
pub struct AuditEntry { pub num: u64, pub id: String, pub at: String, pub host_uid: String, pub kind: String, pub actor: String,
    pub decider_id: Option<String>, pub target_kind: String, pub target_id: String, pub item: Option<String>, pub task: Option<String>,
    pub execution: Option<String>, pub from: Option<String>, pub to: Option<String>, pub rev_before: Option<u32>, pub rev_after: Option<u32>,
    pub outcome: Option<String>, pub keyed: bool, pub cp_first: Option<u64>, pub cp_last: Option<u64>, pub cp_count: Option<u64> }
pub struct AuditFlag { pub tamper_evident: bool, pub reasons: Vec<String>, pub key_kind: String }  // reasons ⊂ not_fenced, fence_widened, no_fence_on_this_os, no_key_store; key_kind ∈ keychain, none
pub struct AuditListOk { pub rows: Vec<AuditEntry>, pub next: Option<u64>, pub flag: AuditFlag }
#[serde(rename_all = "snake_case")] pub enum AuditStatus { Ok, Broken, CannotVerify }
pub struct AuditRange { pub from: u64, pub to: u64, pub why: String }  // key_lost, key_unavailable, no_key_store, unchained_tail, unvouched, restarted
pub struct AuditVerifyOk { pub status: AuditStatus, pub rows: u64, pub unchained: u64, pub first_bad: Option<u64>,
    pub why: Option<String>, pub ranges: Vec<AuditRange>, pub limits: Vec<String>, pub flag: AuditFlag }
```

```ts
type AuditList = { limit?: number; before?: number; item?: string; target?: string; kind?: string };
type AuditFlag = { tamperEvident: boolean; reasons: ("not_fenced" | "fence_widened" | "no_fence_on_this_os" | "no_key_store")[]; keyKind: "keychain" | "none" };
type AuditEntry = { num: number; id: string; at: string; hostUid: string; kind: string; actor: string; deciderId: string | null; targetKind: string;
  targetId: string; item: string | null; task: string | null; execution: string | null; from: string | null; to: string | null;
  revBefore: number | null; revAfter: number | null; outcome: string | null; keyed: boolean; cpFirst: number | null; cpLast: number | null; cpCount: number | null };
type AuditListOk = { rows: AuditEntry[]; next?: number; flag: AuditFlag };
type AuditVerifyOk = { status: "ok" | "broken" | "cannot_verify"; rows: number; unchained: number; firstBad?: number; why?: string;
  ranges: { from: number; to: number; why: string }[]; limits: string[]; flag: AuditFlag };
```

**List.** Newest first: `WHERE (?before IS NULL OR num < ?before) AND` the filters, `ORDER BY num DESC LIMIT limit + 1`. `limit` is 50 when absent, clamped to 1..=200. `next` is the `num` of the last row returned when an older matching row exists. The page is then held to 512 KiB with the cut of `item_page`, made generic: `cut_page<T: Serialize>(rows: Vec<T>, max) -> (Vec<T>, bool)` in `tasks/items.rs`; when it cuts, `next` is the last kept `num`. No link, no key id, no text column exists to return (AC26). Errors: `Forbidden` for a non-Desktop; `Internal` for the store.

**Verify** answers `AuditVerifyOk`. **Flag.** `audit::flag(st: &SandboxState, windows: bool, key_kind: &str) -> AuditFlag`: reason `no_fence_on_this_os` when `windows`; `not_fenced` when `!sandbox::fences(st)`; `fence_widened` when `st.widened_by` is not empty (its paths never reach the answer); `no_key_store` when `key_kind` is `none` (9.4); `tamperEvident` when there is no reason. The commands pass `sandbox::state(dir)`, `cfg!(windows)` and `Keeper::key_kind(keyed, newest_marked)` (no key-store call; 9.4); AC27 calls `flag` with built states.

### 9.7 Store step 29, the floor, and the rollback fixture

```sql
CREATE TABLE audit_log (
    num INTEGER PRIMARY KEY,
    id TEXT NOT NULL UNIQUE,
    at TEXT NOT NULL,
    host_uid TEXT NOT NULL,
    kind TEXT NOT NULL,
    actor TEXT NOT NULL,
    decider_id TEXT,
    target_kind TEXT NOT NULL,
    target_id TEXT NOT NULL,
    item_id TEXT,
    task_id TEXT,
    execution_id TEXT,
    from_state TEXT,
    to_state TEXT,
    rev_before INTEGER,
    rev_after INTEGER,
    outcome TEXT,
    keyed INTEGER NOT NULL,
    key_id TEXT,
    cp_first INTEGER,
    cp_last INTEGER,
    cp_count INTEGER,
    cp_link TEXT,
    prev TEXT NOT NULL,
    link TEXT NOT NULL
 );
 CREATE INDEX audit_log_item ON audit_log(item_id, num) WHERE item_id IS NOT NULL;
 CREATE INDEX audit_log_target ON audit_log(target_id, num);
 INSERT INTO store_floor VALUES (29, 29);
```

A new table and indexes on it only; no old table, column, trigger or row is touched, so AC1 holds. The floor record is 29 (Q3 a; the "guard an older host would ignore" rule of `store.rs:29-30`). `steps_one_ahead` needs no change: it adds step 30 with floor 29. The comment above `MIGRATIONS` gets one line naming step 29 as the first raise.

**Rollback fixture (AC2).** `#[cfg(test)] pub(crate) fn migrations() -> &'static [&'static str]` in `store.rs` (Q1 cannot read the private const otherwise). Cases: (a) `Store::open(d)` makes 29 steps; drop it; hash `host.db` (and `host.db-wal` if present); `Store::open_steps(d, &migrations()[..28])` is `Err` containing "needs a host that knows 29 steps"; the hashes are equal. (b) The same with a store made by `open_steps(d, &[&migrations()[..28], &[STEP29_WITHOUT_FLOOR]].concat())`, where the test's own step text is step 29 without its `INSERT INTO store_floor` line: refused with "has no floor record", bytes equal. (c) `steps_one_ahead()` over the 29-step list: a 30-step store opens on a 29-step host (the existing test, unchanged).

### 9.8 The event-log line of the newest row

`self.log.append(None, "audit.head", json!({ "n": num, "link": link }))`, from `audit_flush(&signer)`, once per row the `Signer` appended (the audit rows of 9.2 included), after the commit. No `corr`, no other field in `data`. A failed append is ignored (best effort), and verify says the tail check is limited (`limits`). The prune's refusal is `audit.prune_refused` with `{ "n": num }` only. No other audit event is added; the decisions' own events are unchanged.

### 9.9 Lock order

`Keeper` key mutex (may hold up to 5 s in a key-store call, and takes the keychain store's mutex inside) → `reactor.started_by` or `sched` → `starting` → `push.lock` → the store's `Mutex<Connection>` → the `Keeper`'s unchained-row set and the `Signer`'s heads (leaf locks). Rules: `audit_signer` is called after the caller checks and before any of `started_by`, `sched`, `starting`, `push.lock` or the store mutex is held (so in `decide_plan`, `wfrun_resume`, `wfrun_stage_done`, `wfrun_cancel_by`, `wfrun_delete_by` it moves above the `sched` lock, in the Việc paths above `under_start_lock`, in the extension start above `started_by`); the store never takes the key mutex; the `Keeper` may call the store (`audit_has_keyed`, `audit_last_key_event`, the `key.created`, `key.renewed` and `audit.restarted` rows) while it holds the key mutex. Every audited command is answered off the connection thread (9.3), so a key-store wait never stalls a terminal's input. Verify and prune take the `Keeper` (key fetch), release it, read the event log, then take the store mutex. In every audited path `audit_signer` returns before `sched`, `starting` or the store mutex is taken, so a 5-second key-store wait never holds a start or the store.

### 9.10 Tests per AC and the split

**Tests** (Q1, `src-tauri/src/host/tasks/audit_tests.rs` unless named; `cargo test --manifest-path src-tauri/Cargo.toml --lib audit`):

| AC | Test |
| -- | ---- |
| 1 | `step_29_adds_the_audit_table_and_keeps_every_older_row` |
| 2 | `a_28_step_host_refuses_a_29_step_store_and_leaves_its_bytes`, `a_step_29_without_a_floor_record_is_refused_too`, `a_29_step_host_opens_a_30_step_store_that_keeps_floor_29` |
| 3 | `deleting_the_event_log_leaves_every_row_and_verify_ok` |
| 4 | `every_audited_kind_writes_one_row_with_its_fields` (table-driven over 9.2's kinds; group A checked against the status row's `decided_by`/`decider_id` or the `ItemDecider`; group B actor `desktop`, `rule:<id>`, `phone`) |
| 5 | `a_failed_audit_insert_writes_no_decision_of_any_kind` (W1 per Q-A1), `a_failed_event_log_keeps_the_decision_and_its_row` |
| 5b | `each_row_logs_one_head_line_with_its_number_and_link_only` |
| 6, 25 | `one_writer_holds_every_kind_d_statement_and_the_audit_table` (scan; allow-list with V0-4 rows: `plan_move` P4-P6 P8, `wfrun_move` W2 and W3 (host; the Desktop's W3 is recorded by the S8 row, 9.3), `wfstage_set`/`wfstep_set` the engine's steps, `gates_settle_run` GT4, `gate_push_reopen` GT5, `wfrun_resume`'s delete of host-rejected gates GT4, `delete_run` shared with `wfruns_prune` retention, `gate_ensure*` GT1, `plan_create` P1, `wfrun_trace_set` and `gate_push_set` (what a run or a push gate shows, no state); one `INSERT INTO audit_log`, one `DELETE FROM audit_log`, no `UPDATE audit_log`); `only_the_audit_module_calls_chain_key` and `only_keychain_calls_wincred` (AC11c) |
| 7 | `no_viec_text_reaches_the_audit_table_answers_or_events` (canaries; the scan is of the audit table's rows, the two answers and the event files, not all of `host.db`, which holds the Việc in `work_items`) |
| 8 | `a_hundred_decisions_from_four_threads_are_numbered_1_to_100` |
| 9 | `an_empty_host_makes_no_key_store_call`, `a_burst_of_100_reads_the_key_once`, `after_unavailable_no_call_until_retry` (with `Mem` on every OS, and with `KeySource::Keychain` on macOS) |
| 9b | `no_test_starts_the_real_host_and_sends_an_audited_command_unless_ignored` (scan of `src-tauri/tests`) |
| 10 | `the_first_audited_write_makes_saves_and_reads_back_a_key` (`KeySource::Keychain`, macOS; checks the stand-in's service, account, no enumeration, no `Claude Code-credentials`, no `secrets.json` read or written) |
| 10b | `two_folders_have_two_keys_and_one_chain_does_not_verify_under_the_other` (`Mem`, every OS) |
| 11 | `the_reserved_name_is_refused_by_get_set_and_delete` (with `audit:`, ` Audit:x `, `AUDIT:`; the four `monitor.rs` callers `secret_set`, `secret_exists`, `secret_delete`, `monitor_exec` reach the store only through these: a scan holds it), `monitor_secret_set_refuses_the_reserved_name`, `no_log_event_or_error_holds_the_key` |
| 11b | `a_planted_file_entry_or_the_file_switch_never_becomes_the_chain_key` (macOS, `KeySource::Keychain`: an `audit:<scope>` entry in `secrets.json` is never read, moved by `migrate` or renewed into; with `secrets.mode` on, a fresh `Keeper` makes no key-store call, an approval passes and its row is unchained with `key_id = "none"`); `on_macos_absent_records_and_locked_or_unknown_refuses` (`KeySource::Keychain` over the `Fake` runner, macOS leg: the "no login keychain" answer gives a marked row, a locked answer and an unknown `security` error are refused) |
| 12 | `locked_a_stop_is_written_unchained` … one test per letter a-g, each run with locked (`Mem` on every OS, and `KeySource::Keychain` over the `Fake` runner on macOS); absent without a keyed row is AC12k's, with one AC12l's; (a) covers every stop kind of 9.2, including `wfrun.stage_done` `failed`; (b) includes `wfrun.stage_done` `succeeded` and `wfrun.deleted`; (c) as AC9's third test |
| 12h | `the_refusal_names_the_cause_and_the_remedy_in_both_languages`: for the three texts of 9.4's table (locked, gone, Mac record), the message equals its fixed text in Vietnamese and in English, never `KErr.msg`, and holds no key, key id, link, path or name; neither names the file switch |
| 12i | `unchained_tail_rows_this_process_did_not_write_are_marked_unvouched` (rows put in by hand, then a keyed decision: an `audit.unvouched` row names them and verify reports `unvouched`); rows the process wrote itself get none; `unchained_rows_this_process_wrote_and_lost_are_marked_unvouched` (the set's largest number above `MAX(num)`) |
| 12j | `append_refuses_an_unchained_row_outside_the_stop_class` (a stop-class `Signer` used for an approval row writes nothing) |
| 12k | `with_no_key_store_every_audited_kind_writes_one_marked_row_and_none_is_refused` (table-driven over every kind of 9.2, empty table), run with `KeySource::NoStore` on every OS, with `Mem` answering absent (one call, then none until `retry`), with `KeySource::Keychain` on the Windows and Linux legs (the production none path), and with `KeySource::Keychain` and `secrets.mode` on the macOS leg: approvals pass, rows unchained with `key_id = "none"`, flag `no_key_store` and `keyKind: "none"`, verify `cannot_verify` (`no_key_store`); `marked_rows_stay_cannot_verify_when_a_key_store_appears` (`Mem` absent, then usable after `retry`: the next row is keyed, the marked rows are `cannot verify`, not `broken`; a marked row put in by hand is `unvouched`); `a_forged_marked_checkpoint_or_key_row_is_broken` (keyed rows deleted under a marked checkpoint: `key_store_dropped`; a marked unchained `key.renewed`: `unchained_kind`, no segment split); `a_restarted_host_with_a_marked_newest_row_flags_no_key_store` (AC27); `append_refuses_a_no_key_store_signer_on_a_table_with_a_keyed_row` |
| 12l | `after_a_keyed_row_absent_and_the_switch_refuse_like_locked` (`Mem` absent, and `KeySource::Keychain` with `secrets.mode` on the macOS leg, each after a `key.created`: letters a, b, g of AC12, the "gone" text, no marked row); `verify_and_prune_ignore_the_switch_and_check_every_hmac` (switch on, keychain usable: `ok`; an edited keyed row: `broken` `link`); `verify_with_keyed_rows_and_absent_is_key_unavailable` |
| 12m | `only_a_missing_login_keychain_is_absent_for_the_chain_key` (macOS, `Fake` runner: no login file gives a marked row on an empty table; a failed spawn, exit 37 and exit 1 refuse) |
| 12n | `create_block_and_unlink_recheck_the_decider_after_the_signer` (a `hang` source; the Desktop key removed during the wait: `Forbidden`, nothing written) |
| 13 | `a_lost_key_renews_and_the_earlier_rows_cannot_be_verified` |
| 13b | `the_first_key_writes_key_created_and_a_key_without_keyed_rows_writes_audit_restarted` |
| 13c | `a_renewal_into_another_route_is_refused` |
| 14 | `a_clean_chain_is_ok`, `a_store_from_before_step_29_verifies_ok_with_0_rows` |
| 15 | `editing_any_field_of_any_row_is_broken_there` |
| 16 | `a_missing_middle_row_is_broken`, `a_missing_first_row_without_checkpoint_is_broken`, `two_swapped_rows_are_broken`, `a_row_made_without_the_key_is_broken`, `a_marked_row_after_a_keyed_row_is_key_store_dropped`, `two_breaks_report_the_lowest_row` |
| 17 | `a_cut_tail_and_a_restored_store_are_broken_while_the_log_holds_the_head`, `after_30_days_the_cut_is_not_seen_and_limits_say_so` |
| 18 | `an_unusable_key_gives_cannot_verify`, `no_rows_is_ok_without_a_key_call_unless_the_log_holds_a_head` |
| 19 | `list_and_verify_change_no_byte_of_the_audit_table` |
| 20 | `a_year_old_prefix_becomes_one_checkpoint_and_verify_is_ok` |
| 21 | `an_edited_checkpoint_is_broken`, `a_prune_over_a_break_or_without_the_key_removes_nothing` |
| 21b | `a_prune_checks_only_the_rows_it_removes` (a break younger than a year does not stop it; a lost-key segment older than a year is removed under a checkpoint with outcome `unverified`) |
| 22 | `cargo test --lib eventlog`, `eventlog.rs` unedited |
| 23 | `list_pages_250_rows_by_100_newest_first_clamped_and_filtered` |
| 24 | `the_audit_commands_are_the_desktops_only` (calls `roles::need`/`refusal`) |
| 26 | `the_answers_carry_the_flag_and_no_link_key_or_text` |
| 27 | `tamper_evident_only_when_fenced_unwidened_not_windows_and_with_a_key_store` (built states, every OS) |
| 28 | `real_claude_run_is_fenced_haiku` extended (`host/runtime/claude/tests.rs`, `#[ignore]`, one run, `--model claude-haiku-5-5`); Linux has no chain key, so no new file |
| 29 | `grep -n "pub const PROTO" src-tauri/src/host_proto/msg.rs`; `git diff` of `host_proto` reviewed |
| 30 | `an_old_desktop_against_a_new_host_keeps_working` extended: gate approval works with a usable key and is `Forbidden` with a locked one (`host/tests.rs`); the cap list at `host/tests.rs:1794` and `:2697` gains `CAP_AUDIT` |
| 31 | `git diff --stat` touches nothing under `src/` |
| 33 | both clippy commands |
| 34 | `a_terminal_write_is_answered_while_an_audited_command_waits_on_the_key_store` (a `hang` source, a `write` on the same connection answers at once; `host/tests.rs`) |

**Split.**

Order: **R1a, then R1b, then Q1's edits of existing files.** After its changes, each of R1a and R1b also runs `host::tests`, `pty_host`, `remote_hosts` and `--test host_process` **whole**, not filtered (security delta recheck). Before the first whole run, R1a confirms that every test that starts a real host binary sets a temporary `HOME` with no login keychain, so no `audit:` item is ever written to the developer's real login keychain. R1a and R1b share `store.rs`, `tasks.rs` and `server.rs`, so they never run in parallel. Q1 writes `audit_tests.rs` from the start, as a file no module declares yet.

- **R1a, `rust-engineer`, tier critical, security flag yes: the record and the Việc path.** Files: `src-tauri/src/host/audit.rs`, `src-tauri/src/host/store/audit.rs` (new); `src-tauri/src/host/tasks/audit.rs` (new: `audit_signer`, `audit_flush`, `audit_verify` returning the internal `Verdict`, `audit_prune`); `src-tauri/src/keychain.rs` (the reserved name, `route_kind`, `chain_route`, `RETRY_EPOCH`, `chain_key_get`/`chain_key_set` with the Windows and Linux none path), `src-tauri/src/keychain/store.rs` (`migrate` and `movable` skip reserved names; `chain_get`/`chain_set`; 9.4); `src-tauri/src/host_proto/audit.rs` (new: every type of 9.6, which `flag` and the verdict use) and its line in `host_proto/mod.rs`; `host/mod.rs`; `host/store.rs` (step 29, `migrations()`, the `MIGRATIONS` comment, nothing else); `host/store/items.rs`; `host/tasks.rs` (the `Keeper` field and `mod audit;` only); `host/tasks/items.rs` (the Việc writers, the decider re-check after the `Signer` in `item_create`, `item_block`, `item_unlink`, the generic `cut_page`); `tasks/items_tests.rs` (compile fixes); `host/server.rs` (the `item.*` arms through `off_thread` only). Covers the code of AC1, AC2, AC3, AC4, AC5, AC5b, AC7 and AC8 for group A; AC9, AC10, AC10b, AC11, AC11b, AC12 (group A kinds), AC11c, AC12h-AC12n, AC13-AC18, AC20, AC21, AC21b, AC33 for its files. Provides: `Signer::test()`, `Store::fail_audit_for_tests`, `store::migrations()`, `KeySource`, `MemKeys` (`new`, `answer(Mode)`, `calls()`, `remove(name)`), `Tasks::audit_source_for_tests`, `Tasks::audit_prune(now: SystemTime)`, `Tasks::audit_verify_for_tests()`, `audit::flag`, `audit::chain_key_name`, `audit::stop_class`. Checks: `cargo test --lib items`, `--lib store`, `--lib keychain`, both clippy commands.
- **R1b, `rust-engineer`, tier critical, security flag yes, after R1a: group B, the reader and the wire.** Files: `host/store.rs` (the gate, Plan and run writers and their tests), `host/tasks.rs` (`gate_decide_by` and its tests), `tasks/orchestrator.rs` (including the `plan_runs` fix), `tasks/engine.rs`, `tasks/push.rs`, `tasks/api.rs`, `tasks/phone_ops.rs`, `tasks/reactions.rs`, `host/tasks/audit.rs` (`audit_list` and the two answers), `host/server.rs` (Plan and run arms and the reader through `off_thread`, `CAP_AUDIT`), `host/roles.rs` (both commands in the Desktop arm, the enumerating test extended), `host_proto/msg.rs` (the two `Command` variants, `CAP_AUDIT`), `host_proto/tests.rs`; compile fixes in `tasks/engine_tests.rs`, `tasks/push_tests.rs`, `tasks/phone.rs`, `tasks/phone_web.rs`. Covers the code of AC4, AC5, AC6, AC7 for group B, AC12 (group B kinds, g), AC19, AC23-AC27, AC29, the host side of AC30 (an old Desktop's gate approval refused with `Forbidden` and the fixed text), AC33 for its files, AC34. Provides: `Tasks::audit_list(&AuditList, client)`, `Tasks::audit_verify(client)`. Checks: `cargo test --lib engine`, `--lib push`, `--lib orchestrator`, `--lib roles`, `--lib host_proto`, both clippy commands.
- Neither R1a nor R1b touches `host/tests.rs`, `src-tauri/tests/`, `host/runtime/claude/tests.rs`, `eventlog.rs`, `monitor.rs`, or anything under `src/`.
- **Q1, `rust-engineer`, tier standard, security flag yes.** At once: `src-tauri/src/host/tasks/audit_tests.rs` only (new, not yet declared, so it builds nothing until the EM declares it). **After R1b passes:** `src-tauri/src/host/tests.rs` (AC30, AC34, the two cap lists), `src-tauri/tests/host_process.rs` (AC9b: the real binary's home has no login keychain, so its `#[ignore]` `WfRunStart` test now expects success and an unchained row marked "no key store" on every OS, and no keychain item made), `src-tauri/src/host/runtime/claude/tests.rs` (AC28): these compile inside R1's `--lib` and `--all-targets`. The EM adds `#[cfg(test)] mod audit_tests;` to `host/tasks.rs` at integration, then runs `--lib audit`.
- **`qa-engineer`:** none. No UI and no e2e file (AC31).
- **EM:** the edits of section 7 to `docs/v1-work-item-spec.md` (and the `monitor.rs` line there is no longer needed: the guard is in `keychain.rs`); `docs/guide/02-kien-truc.md` (AC32, the words and the kinds of 9.2 and 9.8); `PLAN.md` section 6 (the floor raise at step 29, the stop class, and the no-key-store rule of the PM's Q1 extended); the macOS run of AC28 in the phase QA round; `HANDOFF.md`.

**Questions for the EM and the PM.**

- **Q-A1. Answered by the EM, 2026-12-12:** the W1 exception of 9.3 is accepted.
- **Q-A2. Answered by the EM, 2026-12-12:** S8 `ok = false` joins the stop class; W6 stays refused (EM default, to be told to the PM); the run's end after S8 `ok = false` is recorded by the S8 row only.
- **Q-A3. Answered by the EM, 2026-12-12:** accepted, `phone` only (the decider id of V1-1 already says which key).
- **Q-A4 (EM ruling, revised after the security review).** The chain key has no file route. A host with no key store has no chain key (9.2). The PM is told.
- **Q-A5. Answered by the PM, 2026-12-12 (Q1 extended):** a Mac with no login keychain or with the file switch on is treated like Linux: every decision written unchained and marked "no key store", nothing refused. Only a key store that exists but is locked or unavailable refuses (9.2, 9.4). Narrowed by the PM the same day: only while the table holds no keyed row; after one, absent and the switch refuse like locked. Then: only macOS keys the chain in V1-2; Windows and Linux take the none path.

### 9.11 Risks and the questions for security-reviewer

security-reviewer **must** look: the task stores a secret, changes `keychain.rs`, and adds a refusal path to every approval.

- **R1. A lost key is indistinguishable from a deletion** (spec 3.4). Renewal needs two `Ok(None)` answers (exit 44 only) from the direct route and the same route kind as before; a wrong renewal turns every earlier row into "cannot verify". Rule 4 of 9.5 keeps an edited key id from hiding a break.
- **R2. Verify reads the whole event log** for heads (up to 30 days, 200 MB) on each `audit.verify`. Ponytail ceiling; upgrade: keep the highest head in a small file beside `events/`.
- **R3. Older Desktops see a new refusal** (`Forbidden`) on approvals while a key store that exists is locked or unavailable; a request from a queue waits (the check precedes its consumption), a rule's start goes back to the queue. A host with no key store never sees this refusal (PM, Q1 extended).
- **R4. The stand-in default under `cfg(test)`** is a usable `Mem` source: a test that forgets to set locked or absent never exercises a refusal or a marked row. AC12's tests set it per letter, AC12k's per case.
- **R5. A total wipe** of the table and of the key leaves nothing to compare against: the next decision makes a new key and a `key.created` row, and only the event log's heads (30 days, best effort) show that rows existed. Spec 3.8 says so.
- **R6. A host with no key store records without tamper evidence**: Windows and Linux until a keyed chain is built there, a Mac with no login keychain until one is made, a Mac with the file switch on until it is turned off (each while no keyed row exists).
- **R7. Downgrade by "no key store"** (closed by the PM's ruling on the downgrade, 2026-12-12; security delta review B1, M1, M3). Once a keyed row exists, writing `secrets.mode`, a wire `secret.store` with `inFile: true`, or a keychain that answers absent only refuses approvals, like locked; verify and prune ignore the switch and still check every HMAC. A marked row after a keyed row is `broken` (`key_store_dropped`), and a marked key or audit row is `unchained_kind` (no segment split, rule 4). What remains: on a Mac whose table has never held a keyed row, anyone who can write the data folder can keep it on the none path; the flag says `no_key_store` and verify never answers `ok` there. V1-7 must not treat `no_key_store` as clean.
- **R8. A Mac that lost its login keychain for good** refuses approvals, opens, closes and links until it returns; the remedy "start a new chain" is not in V1-2 (3.4, 9.4). So does a Windows or Linux host whose data folder holds a record keyed on a Mac, with the "Mac record" text and no remedy (moving a data folder is not designed, IKE-307).
- **Follow-up, not V1-2** (security delta review, minor): `tasks/monitors.rs:347` saves the rule's snapshot before the start that may now be refused; with a full queue (`PENDING_MAX`) that change is lost. The EM files a ticket; V1-2 changes `monitors.rs` only if the fix is one line.

Review status: the security review and the code review of 2026-12-12 are folded in (9.3, 9.4, 9.5, 9.9, 9.10). Questions for security-reviewer, all answered by the delta recheck of 2026-12-12:

- **S1. Answered:** the encoding of 9.2 is unambiguous; the domain prefix is taken from the stored `keyed` column, and `keyed = 1` with no `key_id` is `broken`.
- **S2. Answered:** the head link may be logged, but a head line proves nothing by itself; V1-7 must not act on `tail_missing` alone (9.12).
- **S4. Answered:** zeroing only the host's own copy is acceptable now that the key has no file route and the Desktop holds no copy.
- **S5.** Answered by the delta review and the PM's ruling (R7, M2: only a missing `login()` is absent for the chain key).

### 9.12 For later steps

- **V1-7** must not stop unattended starts on `tail_missing` alone: an `audit.head` line is a plain event, and anyone who can write `events/` can forge one with a high number. It may stop on a `broken` that comes from the table itself (`gap`, `start`, `link`, `key_id`, `unchained_kind`, `key_store_dropped`), and show `tail_missing` and `fork` to the owner. `no_key_store` and `key_unavailable` are never clean.
- **V1-4** words the audit view: `no_key_store`, `unvouched`, `restarted` and the checkpoint's `unverified` need their own Vietnamese lines.
- **IKE-299** (Secret Service on Linux): when it lands, Linux gets the `keychain`-like route, its first key writes `key.created`, and the no-key-store rule ends for that host.
