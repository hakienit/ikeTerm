# V0-2 and V0-3: event ids, a stable host id and a repository id (IKE-279, IKE-280)

Spec of 2026-12-11, written before any code. Steps 2 and 3 of phase V0 (Contracts) of `docs/product-goal-v3-plan.md` (section 2.2) and of `docs/product-goal-v3-discovery.md` (section 4.3 "Envelope gap", section 6.3 V0 steps 2 and 3). One spec for two tickets because the host id is written into the event envelope and into `hello`, and the repository id is a sibling of it. **No shell was available while this was written:** the ticket texts below are the ones in the request that started this spec, not read through `scripts/linear.mjs`; `git log` was not read; nothing was run. Every `file:line` was read in this session; a line that comes only from the discovery report is marked "(discovery)" (the V0-1 spec found those numbers stale).

**Not checked:** the TypeScript readers of the log beyond the two callers of `events_page` (`src/components/HostTimelineView.tsx:117`, `src/lib/hostMonitors.ts:161`); the e2e spec of the timeline (its file name); `scripts/glossary.check.mjs` (named by the V0-1 spec, not opened); whether the git tests of `src-tauri/src/git/` run real `git`; the wrappers that raise events (discovery lists five); `docs/h4-key-store-spec.md` beyond its shape (section 1 to 6.2 read, design section not); `docs/frd/` generation. The 17 v3.0 event names are read from `docs/product-goal-v3.0.md:1157-1173`; the host kinds beside them are from discovery 4.3 unless marked read.

**Ticket texts to this spec.** The EM checks each row against `node scripts/linear.mjs show IKE-279` and `IKE-280`.

| Ticket text | Spec |
| ----------- | ---- |
| V0-2 "an event id, a stable host id and an optional `corr` and `cause` to the event envelope (additive; old readers ignore them)" | AC1 to AC5; D-V02-4 for `corr` and `cause` |
| V0-2 "a table of the v3.0 event names and kinds the host already writes (discovery 4.3)" | AC9, AC10 |
| V0-2 "The log keeps holding no output or prompt (`eventlog.rs`)" | AC7 |
| V0-2 acceptance "host tests the envelope; existing log files still read; the events page and tail command are unchanged for old clients" | AC1 to AC6 |
| V0-3 "Host id in `host.json` and in `hello`" | AC11, AC12, AC13; section 2 shows `host.json` cannot be where the id persists |
| V0-3 "repository id derived from the main worktree and the remote URL" | AC19 to AC25; D-V02-3 (section 9) |
| V0-3 acceptance "ids survive restart and worktree move; two worktrees of one repo share an id; tests; an old Desktop ignores the new field" | AC11, AC19, AC18 |
| Both: "Phase V0 changes no behaviour: documents and additive fields only; PROTO unchanged; old Desktop against a new host and the reverse must keep working" | AC17, AC18 |

**Conflict with the ticket, not hidden.** "Survives worktree move" holds for a linked worktree: the main worktree stays where it is. It cannot hold for a move of the main worktree itself when the repo has no `origin` and the id comes from the path alone. AC19 covers the linked case; the PM accepted the main-worktree case as a limit (D-V02-3).

## 1. Goal

Every line of the host's event log can be named across hosts and restarts, every host can be named by an id that stays when it restarts, and a repository can be named by an id that two worktrees of it share, so that V1 (work item), V3 and V8 (several hosts, one merged timeline) are built on ids that exist. Nothing a user sees changes: new fields are added, no field is renamed, `PROTO` stays 1.

## 2. Today

**The envelope** (`src-tauri/src/host/eventlog.rs:155`, the only place a line is written; every producer goes through `append`, `eventlog.rs:146`, and the session observer, `:303`). A line is `{ "v": 1, "seq", "ts" (UTC, millisecond), "host", "session", "type", "data" }`. `host` is the process id of the host (`EventLog::open(dir, pid)`, `lifecycle.rs:86`), a number, asserted by `src-tauri/src/host/tests.rs:322` (`host` is `77`). The glossary already calls it "pid của host" and says V0-3 adds a stable id (`docs/guide/02-kien-truc.md:123`). There is no event id, no correlation, no cause; events are linked by ids inside `data` (`task`, `run`, `execution`, `request`; discovery 4.3). `v` is one version for the whole line.

**The files.** `events/YYYY-MM-DD.jsonl` in the data folder, one file per local day, append only (`eventlog.rs:1`, `:131`). `seq` runs on across files and restarts: the next `seq` is the highest `seq` on the last whole line of the newest file plus one (`last_seq`, `:72`), **so with no log file left it restarts at 1**, and **a data folder copied to another machine continues the same `seq`**. Retention: 30 days and 200 MB, pruned once a day, the file of today kept (`Limits`, `:17-26`; `prune`, `:263`). A line the reader cannot parse, or that has no numeric `seq`, is skipped (`parse`, `:65`). A last line cut by a crash gets its newline first (`open_day`, `:130`). The log holds "never the contents of a terminal, an environment variable, a token or a full command line" (`eventlog.rs:4-6`, `docs/frd/08-host.md:111`).

**What reads it.** `events.tail` returns whole lines above a `seq` (`eventlog.rs:187`, `server.rs:587`, cap limit 1000). `events.page` (cap `events.page`, `msg.rs:408`) returns a page with each line plus the file's local `day`, the cost of each day and `head` (`eventlog.rs:210`, `server.rs:588-617`). Its `search` lower-cases **every string and number value of the whole line** and looks for the words in it (`server.rs:591-613`): an id string added to the line would be searched too. `reconcile` reads the last 20 000 lines for `session.spawned` and `session.exited` (`eventlog.rs:244`). The Desktop reads lines as JSON values (`EventsPageOk.events: Vec<Value>`, `msg.rs:1193`); no `deny_unknown_fields` is on `Hello`, `HelloOk`, `HostInfo` or the events types (a count of the attribute in `src-tauri/src` finds it only in `plan.rs`, `tasks/api.rs`, `host_proto/api.rs`, `phone.rs`, `task.rs` and `workflow.rs`; `task.rs` has one use, which type it sits on was not read).

**`host.json` and the host's identity today.** `HostInfo` is `{ proto, pid, token, startedAt, version }` (`host_proto/auth.rs:26`). The host **deletes `host.json` when it starts** (`lifecycle.rs:84`), writes a new one with a new token after the log is open (`:91`), and **deletes it when it ends** (`:133`). So `host.json` can carry a stable id but **cannot be where the id is kept between runs**. `hello` answers `HelloOk { proto, hostVersion, pid, sessions, caps, runtimes, nonce }` (`msg.rs:1134`, built at `server.rs:314`); a hook's `hello` gets no sessions and no runtimes (`server.rs:313`). The first log line is opened **before** the database (`lifecycle.rs:86` then `:93`), and the host runs terminals when `host.db` does not open (`:92`, `:112`). The host takes `host.lock` first (`:78`), so one process at a time can be creating anything in a folder. The fence names the data folder's files one by one in `HOST_FILES` (`host/runtime/claude/sandbox.rs:32`): a new file is unfenced until it is added.

**Three things are called "host id" or "host" today.** (1) The Desktop's own id for a host it talks to: `RemoteHost.id`, made by the Desktop (`remote_hosts.rs:16`), the constant `LOCAL` and the `hostId` of the `task-event`, `host-lost` and `events_page` payloads (`pty_host.rs:69`, `:157`, `:177`, `src/components/HostTimelineView.tsx:117`), and the file name of a Desktop's key in `desktop-keys` (`host_proto/proof.rs:17`). (2) The `host` of the envelope, a pid. (3) `Placement.host`, `local` or a name (`host_proto/task.rs`, discovery). The stable id of this spec is none of them. It must have a name that is not `host` and not `hostId`, and the glossary names it apart from the Desktop's id (AC26).

**Two data folders on one machine are two hosts:** the installed app uses `~/.iketerm`, a debug build `~/.iketerm-dev` (`docs/guide/02-kien-truc.md:50`). The e2e-real runs delete the debug folder (`e2e-real/session.ts:219`), which is a new host.

**How a repository is identified today.** Not at all by an id. The nearest thing is `git::main_worktree(path)` (`src-tauri/src/git/mod.rs:57`): the folder the repo's common `.git` sits in, canonicalized, the Windows `\\?\` prefix removed, `None` outside a repo (a submodule is its own top folder). The host uses it to key notes (`host/tasks/notes.rs:15`). `Task` carries `cwd: String` and `repo: Option<String>` (`host_proto/task.rs:116-117`, a folder, not an id). No code of the host keys on a remote URL. Remote URLs are read only by the review code, from `origin` with `git remote get-url` (`git/review.rs:79-80`), and shown through `hardened::redact` (`git/hardened.rs:82`), which removes the `userinfo` of a `scheme://userinfo@host` URL; `git@host:path` stays as it is. Git is run with `core.fsmonitor=false` so a repo's config cannot make a read run a program (`git/mod.rs:66-69`).

**What a move or a clone does to an id derived from these** (consequences of the code above, not measured):

| Case | Path of the main worktree | Remote URL | Id derived from path only | Id derived from URL only |
| ---- | ------------------------- | ---------- | ------------------------- | ------------------------ |
| A linked worktree moved or added | same | same | same | same |
| The main worktree folder moved or renamed | **changes** | same | **changes** | same |
| The repo cloned a second time on the same machine | different | same | different | **same: two repos, one id** |
| The same repo on two machines | different | same | different | same |
| `origin` changed (new owner, host moved, https to ssh) | same | **changes** | same | **changes** unless the form is normalised |
| No remote | any | none | works | **no id** |
| Two remotes (`origin`, `upstream`) | any | which one | works | depends on the pick |
| URL with a token in it | any | differs by the token | works | **the token must not change the id or appear in it** |

## 3. Behaviour

**Event id and host id on every line (V0-2).** Each new line has, besides today's fields, an event id and the stable host id, and may have `corr` and `cause` (Q5). The existing fields keep name, type and value: `host` stays a pid number and `v` stays 1. A line written before this step has none of the new fields and is never rewritten.

**The stable host id (V0-3).** An id that belongs to one data folder: made when a host first starts in a folder that has none, kept in a file of the data folder (not `host.json`, section 2), the same at every later start, written into every event line, into `host.json` and into the `hello` answer. It is random and derived from nothing (user, machine, path, token, key), so it reveals nothing about the machine and is no credential. Where it lives and its exact field name are the architect's, under these limits: it exists before the first log line, also when `host.db` cannot open; it is in `HOST_FILES`; a crash while it is written leaves a file that is whole or absent, never half; the name is neither `host` nor `hostId`.

**`hello` and a holder of the token only.** A connection that holds only the host token is read-only (`docs/h5-host-roles-spec.md`, section 3), and its `hello` answer already carries `sessions` with each session's `argv` and `cwd`; that is **IKE-300, open** (as given in the request; the H5 spec records it as decision 5, "a separate ticket"). This step does not widen or narrow it. A host id in `hello` is safe for a token-only holder because the id is random (AC13), grants nothing (AC13) and tells nothing a holder of `host.json` could not read in the same folder. A hook's `hello` (the credential of one run) gets nothing new, as it gets no sessions today. The events themselves are read only by a proven Desktop (H5), so the new fields in the log add no reader.

**Repository id (V0-3).** An id the host computes for the repo a folder is in, equal for every worktree of that repo, derived from the main worktree and the remote URL as the ticket says, never from a token. Which parts count is decided in D-V02-3 (section 9); the id is a host function, not on the wire in V0 (EM default on Q6). V0 adds no consumer.

**The table of v3.0 events (V0-2).** A table in the Architecture guide, one row per v3.0 name of section 13.2 (`product-goal-v3.0.md:1157-1173`), with the host kind or kinds that stand for it today, from discovery 4.3. The draft below is the starting point; the build task re-reads each kind in the code.

| v3.0 name | Host kind(s) today | Gap |
| --------- | ------------------ | --- |
| task.created | `task.created` (it is the execution, lượt giao) | none |
| task.assigned | none | no assignee exists |
| task.started | `task.updated` | one kind for every state change |
| agent.spawned | none; `agent.status` is a Claude in a terminal | no agent identity |
| agent.delegated | `subtask.proposed`, `plan.step` | a proposal and a step, no parent and child agent |
| execution.dispatched | none | the host starts the run itself |
| execution.started | `execution.started`, `execution.running` | none |
| execution.output | none, on purpose (AC7) | a decision, not a gap |
| execution.waiting | `execution.state` with phase `waiting` | name differs; only an interactive or hooked run reports it |
| execution.failed, execution.completed | `execution.exited` with an outcome (read, `eventlog.rs:219`), `execution.lost` | one end kind with an outcome field |
| workflow.node.started, workflow.node.completed | `wfrun.step` with a state | one kind, state inside |
| host.connected | `host.started` (read, `lifecycle.rs:120`); `client.attached` | a remote host's connection is in a text file, not the log (discovery) |
| host.disconnected | `host.stopping`, `host.stopped` (read, `lifecycle.rs:182`, `:128`); `client.detached` | same |
| approval.requested | `gate.created`, `api.requested`, `monitor.proposed`, `phone.proposed`, `plan.proposed`, `subtask.proposed`, `note.proposed` | seven kinds, no common one |
| approval.granted | `gate.decided`, `api.approved`, `plan.approved`, `phone.decided`, `phone.web_decided`, `monitor.rule_approved` | same |

Kinds the host writes that v3.0 does not list, to be in the table's last rows: `sandbox.set`, `desktop.key_added`, `desktop.key_accepted`, `desktop.key_removed`, `execution.tool_denied`, `execution.usage`, `execution.limit`, `wfrun.resumed`, `wfrun.round`, `state.reconciled` (read, `eventlog.rs:256`), `review.pr_created`, `host.secrets_moved` (read, `lifecycle.rs:102`), `host.db_failed` (read, `:113`), and the families `monitor.*`, `webhook.*`, `phone.*`, `ext.*`, `note.*`.

## 4. Stories

- As the engineer of V1 or V8, I find an id on every event line and on every host, so that a merged timeline from several hosts has no two lines with one name.
- As an owner whose host restarts, I find the same host id before and after, so that anything V8 keeps about that host is still about it.
- As the engineer of V1, I have one id for a repo that its linked worktrees share, so that a work item can point at a repo and not at a folder.
- As an owner of an older Desktop or an older host, I notice nothing: the timeline, the tail and the connection work as before.

## 5. Acceptance criteria

Checks are Rust tests named by the engineer (`cargo test --manifest-path src-tauri/Cargo.toml --lib <name>`), one per criterion, unless another check is named. A test of a log uses the clock and directory helpers of `eventlog.rs` and `host/tests.rs`. Git tests use temporary repos; none touches a Claude item, a keychain or the user's data folders.

**The envelope (V0-2)**

- AC1: a line written by `append` has an event id and the stable host id, and its other fields are what today's test asserts: `v` is 1, `seq`, `ts` and `session` as before, `host` is the pid as a **number**, `type`, `data`. Check: the assertion at `host/tests.rs:322` extended.
- AC2: event ids are unique: 10 000 appends through one log, then through the same folder reopened, then through a second log with another host id, give no repeated id. Check: Rust test.
- AC3: `corr` and `cause` are optional and, when absent, **absent from the line** (not `null`). A line written with them keeps both and reads back. With Q5 = a, no host event fills them. Check: Rust test on `append` with and without; a test that over a run of task, execution and session events none carries them.
- AC4: existing log files still read. A fixture folder of old-shape lines (today's fields only), spread over two day files, with the newest ending in a line cut by a crash, is read by `tail`, `page`, `reconcile` and `last_seq` with these results: each old line comes back as the same JSON value it was, with no id added; `seq` of the next new line is the old last plus one; a file holding old and new lines in turn reads whole. Check: Rust test with the fixture committed under the test's own folder.
- AC5: `events.tail` and `events.page` are unchanged for old clients. (a) On a log of old lines only, the full answer of each command to a fixed request equals a stored answer of the code before the change. (b) On new lines, every old key is present with its old value; the new keys are extra. (c) `events.page` `search` keeps matching only what it matches today: a search for the text of an event id or of the host id returns no line unless that text is in an old field. (d) `kinds`, `before`, `after`, `limit` and the cost of each day are unchanged. Check: Rust tests at the level of `Command::EventsTail` and `Command::EventsPage`, in the style of `an_old_desktop_against_a_new_host_keeps_working` (`host/tests.rs:2372`).
- AC6: the Desktop's timeline works against a log with new lines. Check: the existing e2e spec of the host timeline, unedited, run alone (`npx playwright test e2e/<file> -g "<name>" --workers=1`).
- AC7: the log still holds no output and no prompt. The new fields are the only addition: each holds an id string of the format Q1 settles, and no new key appears in `data`. Check: the existing tests that search `log.tail` for a canary (`host/tasks.rs:1142`, `:1203` and their kin) still pass unedited, plus one test that compares the key set of a line before and after.
- AC8: a log kept at the retention limits still prunes by day and size as before. Check: the existing prune tests unedited. Not measured: how much a line grows with the two ids; the 200 MB cap is not raised.
- AC9: the event table of section 3 exists in `docs/guide/02-kien-truc.md`, in a new section after "Từ vựng" (**EM default**, as V0-1 put the glossary there, because no v3.0 Architecture document exists before V0-5): one row for each of the 17 names of `product-goal-v3.0.md:1157-1173`, each saying the host kinds or "none yet", and a last block for the kinds v3.0 does not list. Check: review against `docs/product-goal-v3.0.md` section 13.2.
- AC10: every host kind the table cites is a string that the code writes. `scripts/glossary.check.mjs` (already in the `check` script of `package.json`) is extended to read the table too (design 10.6), and exits 1 naming a kind that no longer appears in `src-tauri/src`, and 0 on the table as approved. Check: exit code 0 on the table, exit 1 on a copy with one kind changed. The five wrapper functions of discovery build kinds from arguments, so the script reads the strings at their call sites; how is the architect's.

**The stable host id (V0-3)**

- AC11: the id is made once and kept. (a) A host started in an empty folder has an id before its first log line. (b) Start, stop, start in the same folder: the same id, and `host.json` was removed and rewritten in between (`lifecycle.rs:84`, `:133`). (c) With `host.db` made unopenable, the host runs, the first log line has the id, and the id is the same after a restart. (d) Two hosts started at once in one folder: one runs, the other ends with `AlreadyRunning`, and the folder has one id. Check: four Rust tests over `lifecycle::start`.
- AC12: the id is in `host.json` and in `hello`. (a) `host.json` holds it and an older `host.json` without it still reads (`read_host_info` does not return `None` for it). (b) `HelloOk` carries it for a proven Desktop and for a token-only connection; a hook's `hello` carries nothing new. (c) A `HelloOk` from a host with none (older) reads in the new type with the id absent. Check: Rust tests on `auth.rs` and on `hello` by the three roles.
- AC13: the id is safe for a token-only holder. (a) It is not derived from the user name, the machine name, a path, the host token, a key or the clock: two hosts in two different folders on one machine have different ids, and a host in `~/.iketerm`'s place and one in `~/.iketerm-dev`'s place (two temporary folders named like them) have different ids. (b) It is no credential: a `hello` that sends the id as its token gets `BadToken`. (c) The test of `hello` for a token-only connection asserts that the only new thing in the answer is the id. IKE-300 is not changed by this step. Check: Rust tests.
- AC14: the id's file is in `HOST_FILES`, so a fenced run cannot read or change it. Check: `the_host_files_are_fenced_and_no_account_folder_is_read` (`sandbox.rs:1041`) extended.
- AC15: a file of the id that is empty, cut or not an id (a crash, a copy by hand): the host still starts, makes a new id, and writes one event saying the id was made again. Check: Rust test with each of the three.
- AC16: after the folder is deleted (the e2e reset) the next host has a new id; after a folder is copied to another path and started there, the id is as Q2 decides (a: the same). Check: Rust test on each.

**Old and new together (both tickets)**

- AC17: `PROTO` is still 1; no command and no cap is added; no step is added to `MIGRATIONS` in `host/store.rs` unless the architect keeps the id in the database, and then it is a new numbered step and no shipped step is edited. Check: `grep -n "pub const PROTO" src-tauri/src/host_proto/msg.rs` prints 1; `git diff` of `msg.rs` shows no new command variant and no new `CAP_` constant; the same for `store.rs`.
- AC18: an old Desktop against a new host works: its `hello` with the old fields is answered and every command it sends keeps its answer; it reads `HelloOk` and the log lines with the new fields and does not fail. A new Desktop against an old host works: the host's `hello` has no id, nothing in the Desktop reports an error, no id is shown. Check: `an_old_desktop_against_a_new_host_keeps_working` (`host/tests.rs:2372`) and `a_new_desktop_against_an_old_host_keeps_working` (`pty_host.rs:2400`) extended for the new field. **manual, phase QA round:** the 0.0.15 release build against a dev host, and the dev build against a host of the previous release, each with a timeline page opened.

**The repository id (V0-3)** (ACs 19 to 25 follow D-V02-3 and the EM default on Q6, section 9; the rules are in section 10.4)

- AC19: the main worktree, a linked worktree made by `git worktree add`, and a subfolder of either all give the same id; a linked worktree moved with `git worktree move` gives the same id before and after; the id is the same after a host restart and after unrelated commits and branch changes. Check: Rust test on temporary repos.
- AC20: two spellings of one path give one id: with a trailing separator, through a symlink (macOS and Linux), and with another letter case on the platforms whose file system ignores case (macOS and Windows). Check: Rust tests; the Windows and case-folded cases run on CI's Windows and macOS legs (**manual** where CI does not cover them).
- AC21: two repos with different remotes have different ids. Two repos without a remote at different paths have different ids. A folder outside any repo has **no** id, and that is not an error. Check: Rust test.
- AC22: the same URL in the forms `https://h/o/r`, `https://h/o/r.git`, `ssh://git@h/o/r.git` and `git@h:o/r.git` gives one id, and the host name's letter case does not change it (**analyst default, not asked**: the same repo by another URL form is the same repo). A change of the owner or repo name in the URL changes the id. Check: Rust test over a table of URLs.
- AC23: a token inside a URL does not enter the id: `https://user:CANARY@h/o/r` gives the id of `https://h/o/r`, and the canary is in no id, no log line, no event, no error message and no test output. Check: Rust test with a canary over the id and over `EventLog` text.
- AC24: reading the repo id runs no program from the repo's config: with `core.fsmonitor` set in a test repo to a script that writes a marker file, the marker does not appear. Check: Rust test.
- AC25: with `origin` and `upstream`, the id is the one of `origin` alone (changing `upstream` does not change it). A repo with `upstream` only, or with no remote, gets the id of its main worktree's path, and a move of that main worktree changes it (D-V02-3). Check: Rust test on each.

**The words**

- AC26: the glossary in `docs/guide/02-kien-truc.md` gets two lines and a changed one: "host id (stable)" and "repo id", each with its code name from this step, in the table of words (the repo is called "repo", as the UI does today); and the Host row of the conflicts table says the Desktop's own id of a host (`RemoteHost.id`, `hostId`) is not the stable host id. Check: review; `node scripts/glossary.check.mjs` exits 0. A bare "phiên" is not written; the words are "phiên terminal", "lượt giao", "lần chạy", "Việc".
- AC27: no competitor name, label or wording in the changed documents. Check: `grep -inE "multica|orca|kiro|bridgemind|kandev|agent teams ai"` on them returns nothing.
- AC28: nothing is shown to a user: no screen, no Settings line, no phone page and no bot message carries either id (Q4 = a). Check: review of the diff for `src/`; `npx tsc --noEmit` unchanged.

## 6. Out of scope

- Showing an id anywhere (Settings, the timeline, a phone page, a bot, the API): Q4.
- Filling `corr` and `cause` in any host event: Q5. This step defines the fields only.
- The pushed frames of `msg.rs` (`Event`, `task_event`): they are not the log line; they get no id here. The `Task` and `Execution` records get no repo id (Q6).
- Rewriting old log lines, an index over the log, searching by event id, tamper evidence or signing of events.
- Merging timelines of several hosts, a duplicate-id check between hosts, a host registry (V8).
- The work item and its id (V1); the state machines (V0-4); the Architecture Proposal (V0-5).
- `hello.sessions` with `argv` and `cwd` (IKE-300), any change to roles or the hook's credential (H5).
- A repo id for a folder that is not a git repo; a repo id for a remote host chosen by the Desktop (the host computes it on its own machine from its own folders).

## 7. Questions asked (answered or defaulted, section 9)

1. **Q1. Định dạng id.** (a) Id host = UUID v4 ngẫu nhiên; id sự kiện = UUID v4 ngẫu nhiên cho từng dòng, **khuyến nghị**: không đụng nhau dù log bị xóa (seq quay về 1) hay thư mục bị sao chép (seq đi tiếp), tốn khoảng 36 ký tự mỗi dòng (chưa đo). (b) Id host ngẫu nhiên, id sự kiện = `<id host>:<seq>`: rẻ và xác định, nhưng đụng nhau khi log bị xóa rồi seq về 1 trên cùng id host, hoặc khi thư mục sao chép chạy ở hai máy. (c) Id host sinh từ băm của thứ gì của máy (tên máy, machine-id): giữ được khi xóa thư mục, nhưng lộ thông tin máy cho người chỉ có token (xem AC13).
2. **Q2. Id host khi thư mục dữ liệu bị sao chép sang máy khác.** (a) Giữ nguyên id đã sao chép, ghi vào tài liệu là giới hạn; V8 tự xử lý khi thấy hai host trùng id, **khuyến nghị**: không cần định danh máy, đúng với "id thuộc về thư mục". (b) Host tự sinh id mới khi thấy dấu máy khác: cần đọc định danh máy, dễ sai khi đổi card mạng hay cài lại hệ điều hành. (c) Desktop hỏi người dùng khi hai host cùng id: là việc của V8, không làm ở V0. Xóa thư mục (e2e reset) luôn cho id mới.
3. **Q3. Id repo khi không có remote, có hai remote, clone hai lần hoặc đổi URL.** (a) Có remote thì lấy URL của `origin` đã chuẩn hóa (bỏ thông tin đăng nhập, `.git`, hoa thường của tên máy; https và ssh coi là một); không có `origin` thì lấy remote duy nhất nếu chỉ có một; còn lại dùng đường dẫn worktree chính. Tính lại mỗi lần, không lưu. Hai bản clone của một remote trên một máy cùng id; chuyển worktree chính (không remote) hoặc đổi URL thì id đổi. **Khuyến nghị**: đúng chữ của vé, không ghi gì vào repo của người dùng, giới hạn được ghi rõ. (b) Như (a) nhưng host lưu id đã tính (đường dẫn worktree chính, id) trong thư mục dữ liệu, id giữ khi đổi URL hoặc dời thư mục; cần quy tắc nhận ra thư mục dời đi, thêm tệp và thêm việc dọn. (c) Chỉ dùng đường dẫn worktree chính (bỏ remote): đơn giản nhất, id đổi khi dời; không đúng với vé.
4. **Q4. Hai id có được hiện hay gửi đi không?** (a) Chưa hiện ở đâu cả: không UI, không trang điện thoại, không bot, không API; chỉ có trong log, `host.json` và `hello`, **khuyến nghị** vì V0 không đổi hành vi, và id repo là băm của URL nên ai có nó có thể đoán URL công khai. (b) Hiện id host (sao chép được) trong Cài đặt, mục Host. (c) Gửi cả hai cho điện thoại và bot để chúng nhận ra host: cần spec riêng cho bot và trang điện thoại.
5. **Q5. `corr` và `cause`.** (a) Chỉ định nghĩa trường, chưa sự kiện nào điền, **khuyến nghị**: V0 không đổi hành vi, và quan hệ giữa các sự kiện hôm nay nằm trong `data` (`task`, `run`, `request`), chọn nghĩa của `corr` là việc của V1 và V4. (b) Điền ngay cho họ `task.*` và `execution.*`: `corr` = id của Task, `cause` = id sự kiện trước; thêm test cho từng kiểu sự kiện, dễ chốt sai nghĩa trước khi có Việc. (c) Điền chỉ cho `execution.*` trong một lần chạy: nửa vời, không khuyến nghị.
6. **Q6. Id repo có lên dây (wire) ở V0 không?** (a) Chỉ là hàm của host kèm test, chưa gắn vào `Task`, `hello` hay sự kiện; V1 thêm trường khi Việc cần, **khuyến nghị**: "chỉ thêm trường, không đổi hành vi" vẫn đúng và không có trường chết. (b) Thêm trường tùy chọn `repoId` vào `Task` (`task.get`, `task.list`) và vào `data` của `task.created`: V1 dùng ngay, nhưng đổi hình `Task` mà Desktop cũ phải bỏ qua, thêm test và e2e.

## 8. Defaults the analyst took, not asked

- The event table and the check script live in `docs/guide/02-kien-truc.md` and `scripts/`, as V0-1 did (AC9, AC10).
- An id file that is damaged is replaced and an event says so (AC15), because the id is no secret and the host must start.
- The same repo by `https` and `ssh` is one repo (AC22), a default inside Q3 (a).
- No new cap: a client tells an old host from a new one by the field's presence (AC12, AC17).

## 9. Decisions (2026-12-11)

**The PM's decisions.**

- **D-V02-1 (Q1 = a):** the host id and the id of each event are random UUID v4.
- **D-V02-2 (Q2 = a):** a data folder copied to another machine keeps its host id; V8 handles two hosts with one id. A deleted folder gives a new id at the next start.
- **D-V02-3 (Q3, not option a as written):** the repository id is the normalised URL of `origin`; with no `origin` (no remote, or only other remotes such as `upstream`) it is the path of the main worktree. It is computed each time and never stored. Unlike Q3 (a) there is no "the only remote" step. Consequences, accepted as limits: **a repo with no `origin` whose main worktree is moved or renamed changes id**; two clones of one `origin` on one machine share an id; an `origin` changed to another repo (not only another form of the URL) changes the id.
- **D-V02-4 (Q5 = a):** `corr` and `cause` are defined only (optional, additive); no host event fills them in V0.

**The EM's defaults, not the PM's word.**

- Q4 = a: neither id is shown in the UI, a Settings line, the phone page, the bot or the HTTP API. They are in the log, `host.json` and the `hello` answer only.
- Q6 = a: the repository id is a host function with tests. It is not a field of `Task`, `hello` or any event in V0.

## 10. Design (architect, 2026-12-11)

Nothing below was compiled or run (no shell in this session). Each "engineer checks first" line is an assumption to confirm before building on it.

### 10.1 The host id

- **File:** `host.uid` in the data folder: the UUID, lowercase and hyphenated, then a newline. Written through `host.uid.tmp`, `sync_all`, then a rename, so a crash leaves the file whole or absent. Both names go in `HOST_FILES` (`sandbox.rs:32`) as constants of `lifecycle.rs`.
- **Options weighed.** (a) A file of its own: **chosen**. (b) A row of `host.db`: absent when the database does not open (AC11c), and a store step. (c) A key of `config.json`: the Desktop writes that file whole and could drop the key. (d) `host.json`: deleted at each start and stop (`lifecycle.rs:84`, `:133`).
- **When it is made.** In `lifecycle::start`, after `host.lock` is taken (`:79`) and before `EventLog` opens (`:86`):
  - The file holds a well-formed id (`is_uuid` of the trimmed text): it is used.
  - The file is missing (a first start, or the e2e reset): a new id is made and written, with no event.
  - The file is present but empty, cut or not an id: a new id is made and written. Once the log is open, the host appends `host.uid_renewed` with `data` `{}`. The file's content never goes into the event.
  - The write fails: the start fails with `StartError::Io`, as when `host.json` cannot be written (`:91`).
- **Names.** Wire, log line and `host.json`: `hostUid`. Rust: `host_uid`. It is not `host` (the pid of the line) and not `hostId` (the Desktop's own id of a host, `RemoteHost.id`). The glossary (AC26) states all three.

### 10.2 The event envelope

A new line: `{ "v": 1, "id": "<uuid>", "seq", "ts", "host": <pid>, "hostUid": "<uuid>", "session", "type", "data" }`. It gets `"corr": "<string>"` and `"cause": "<event id>"` only when given; otherwise the keys are absent, never `null`.

- `v` stays 1. Every change is additive; `v` is raised only when an old field changes meaning.
- `id` is a new `new_uuid()` for each line. A failure of the OS random source fails that append, which is counted as lost like a write failure (`eventlog.rs:305`).
- `corr` is an opaque string; V1 or V4 gives it a meaning. `cause` is the `id` of the event that led to this one, possibly another host's. Nothing fills them in V0 (D-V02-4). The writer `append_linked` exists so that AC3 can test them; `append` calls it with neither.
- **Old lines are read as they are.** `tail`, `page` and `reconcile` add no id; `page` still adds `day`. Options weighed:
  - (a) Add nothing: **chosen**.
  - (b) A random id on read: each read gives another id, so a merge would see one line twice.
  - (c) An id derived from `hostUid` and `seq`: an old line's host is not known (a copied folder, a pid only), and the derived ids would not be UUIDs.
  Old lines leave within 30 days (retention). V8 treats a line without `id` as a local line of the host that serves it.
- **Search (AC5c).** The value walk of `events.page` (`server.rs:591-613`) skips the top-level keys `id`, `hostUid`, `corr` and `cause`. `host` (the pid) stays searchable, as today.
- **Size.** About 95 more bytes per line (two ids of 36 characters with their keys). Not measured against a typical line. The 200 MB cap is not raised (AC8).

### 10.3 The wire

- `HostInfo.host_uid: Option<String>` and `HelloOk.host_uid: Option<String>`, each with `#[serde(default, skip_serializing_if = "Option::is_none")]`. `lifecycle` writes it into `host.json`. The `hello` answer carries it for every connection except a hook's, which gets `None` (AC12b).
- At `hello` no connection is proven yet (`server.rs:279-314`): a `desktop` hello and a token-only one get the same answer, so "for a proven Desktop and for a token-only connection" is one answer.
- **No `CAP_`.** A cap says that a command or a behaviour may be asked for. A read-only optional field is found by its presence, as `nonce` is (`msg.rs:1145`). `PROTO` stays 1 (AC17).
- **Who sees the id: options weighed.**
  - (a) Every hello except a hook's: **chosen**. It is the ticket's wording. The answer comes only after the token check (`auth.rs:61`), so only a holder of the current token sees the id: a process that can read `host.json`, or an SSH proxy into the account. The id grants nothing (AC13b).
  - (b) Only after `desktop.prove`, as a field of its answer: narrower. But no V0 reader needs the id, and the field would go on a second command.
  - Residual, for `security-reviewer`: the token changes at each start and the id does not. Someone who once held a token and later holds a new one can tell that the host is the same.
- **Old and new together (AC18).** `an_old_desktop_against_a_new_host_keeps_working` (`host/tests.rs:2372`) asserts that the answer has `hostUid` and every old key with its old value. `a_new_desktop_against_an_old_host_keeps_working` (`pty_host.rs:2400`) asserts that the old `HelloOk` (no `hostUid`) is read as `None` with no error. `host_proto/tests.rs` reads a `HelloOk` JSON and a `host.json` without the field: `None`, and `read_host_info` is `Some`.

### 10.4 The repository id

`pub fn repo_id(folder: &Path) -> Option<String>` in `src-tauri/src/host/repoid.rs`. The `host` module is `pub` (`lib.rs:23`), so a function with no caller yet is not dead code; `git` is private (`lib.rs:29`), so a function there would be.

- **It runs no program.**
  1. `folder` is canonicalised first (`None` if that fails): `git_dirs` walks `folder.ancestors()` by name (`hardened.rs:271`), so a link to a subfolder or a relative path would miss the repo. Then `hardened::repo_dirs` (`hardened.rs:263`) finds the top folder and the common git folder, both canonical.
  2. `hardened::read_regular(<common>/config, 64 KiB, true)` reads the config file. It does not wait on a pipe and reads a plain file only.
  3. `origin_url` takes the URL out of the text, then `normalize_remote` normalises it.
- **How to read `origin`: options weighed.**
  - (a) Read the files: **chosen**. AC24 holds by construction, and nothing can make the read wait.
  - (b) `git config --get remote.origin.url` through `git::git`: runs git inside the repo with no time limit. Git reads the repo's config with its includes as it starts, and a pipe in an include holds the host thread (`hardened.rs:4-6`).
  - (c) `git remote get-url origin`: the same, and it applies `url.*.insteadOf` (engineer checks first, in `git help remote`), so the id would follow the user's global rewrites.
- **Key and digest.**
  - The key is `"remote\0" + normalised URL` when `origin` normalises, else `"path\0" + path_key(common)`.
  - The id is the first 32 hex characters of the SHA-256 of the key (`sha2` is already a dependency, `review.rs:271`).
  - Only the digest leaves the function. The raw URL and the normalised string are never returned, logged, written into an error or put in an event.
  - Option weighed: the normalised string itself as the id. It is readable, but it would carry a path with the user's name, or the name of a private repo, into whatever stores the id later.
- **Worktrees.** The path key is the common git folder, not the worktree's top folder.
  - A linked worktree's `.git` file leads to its gitdir, then through `commondir` to the common folder, so all worktrees share it (AC19). `git worktree move` does not change it.
  - In a normal repo the common folder is `<main worktree>/.git`: the PM's "path of the main worktree", one fixed step away.
  - A bare repo with linked worktrees: the common folder is the bare folder, shared by its worktrees. `git::main_worktree` (`git/mod.rs:59`) would give each of them its own top folder. The bare folder itself (no `.git` above it) gives `None`.
  - A submodule has its own common folder under the parent's `.git/modules`, so it has its own id.
- **`path_key` (AC20).** The canonical path: links resolved, `..` and the trailing separator gone, and the Windows `\\?\` prefix stripped. It is lowercased on macOS and Windows (`cfg!(any(target_os = "macos", windows))`) and kept as it is on Linux. Rule stated here, not left to `canonicalize`. ponytail: on a case-sensitive APFS volume, two folders that differ only in case get one id.
- **`origin_url(config: &str) -> Option<String>`.** The first `url` of the section `[remote "origin"]` (section name in any case, subsection exact) or of the old form `[remote.origin]`. The key is read in any case, as `url = value` or `url=value`. The value is trimmed, an inline `#` or `;` comment outside quotes is cut, quotes are removed, and `\"` and `\\` are unescaped. Not followed: `include.path`, `includeIf`, continuation lines, `url.*.insteadOf`, `pushurl`. ponytail: an `origin` set only in an included file gives the path id.
- **`normalize_remote(url: &str) -> Option<String>`.**
  1. Trim. Empty, or holding whitespace or a control character: `None`.
  2. `scheme://rest`: the scheme `file` gives `None`.
     - The authority is `rest` up to the first `/`, `?` or `#`.
     - The host is the part of the authority after its last `@` and before a `:port` (a `[v6]` host keeps its brackets), lowercased.
     - The path is the rest after the authority, cut at the first `?` or `#`.
  3. Else the scp form `[user@]host:path`. Split at the first `:`; the host is what comes after the last `@` on the left. The form is valid when the host is not empty, has no `/` or `\`, and is not one ASCII letter (a Windows drive, `C:\x` or `C:/x`). The path is the right side, cut at the first `?` or `#`. Anything else (a local path) gives `None`.
  4. Path: trim `/` at both ends, strip one `.git`, trim `/` again. Empty: `None`.
  5. Result: `host/path`. The scheme, user, password, port, query and fragment are dropped; the path keeps its case.
- **Table for AC22 and AC23.**
  - Give `h/o/r`: `https://h/o/r`, `https://h/o/r.git`, `https://H/o/r/`, `http://h/o/r`, `ssh://git@h/o/r.git`, `ssh://git@h:2222/o/r`, `git@h:o/r.git`, `https://user:CANARY@h/o/r`, `https://CANARY@h/o/r`, `https://h/o/r?access_token=CANARY`, `https://h/o/r#CANARY`.
  - Gives another value: `https://h/O/r`.
  - Give `None`, so the path id: `/srv/r.git`, `file:///srv/r`, `C:\r`, `C:/r`, `../r`.
- **Limits.**
  - One repo written with another case of the owner (GitHub ignores that case) gives two ids.
  - An `origin` that is a local path gives the path id, so two clones of one local bare repo differ.
  - Engineer checks first that `hardened::repo_dirs` canonicalises on Windows with the `\\?\` prefix, which `path_key` strips.

### 10.5 Contracts

```rust
// host_proto/auth.rs
pub fn new_uuid() -> Result<String, String>;   // v4 from getrandom: byte 6 = (b & 0x0f) | 0x40, byte 8 = (b & 0x3f) | 0x80; lowercase 8-4-4-4-12
pub fn is_uuid(s: &str) -> bool;               // 36 chars, hyphens at 8, 13, 18, 23, the rest lowercase hex
pub struct HostInfo { /* as today */ #[serde(default, skip_serializing_if = "Option::is_none")] pub host_uid: Option<String> }
// host_proto/msg.rs
pub struct HelloOk { /* as today */ #[serde(default, skip_serializing_if = "Option::is_none")] pub host_uid: Option<String> }
// host/eventlog.rs: `open` and `open_with` keep their signatures (33 call sites) and take a fresh new_uuid() as host_uid
pub fn open_for(dir: &Path, pid: u32, host_uid: &str) -> std::io::Result<Arc<EventLog>>; // lifecycle only; spawns the sync thread like `open`
pub fn host_uid(&self) -> &str;
pub fn append_linked(&self, session: Option<&str>, kind: &str, data: Value, corr: Option<&str>, cause: Option<&str>) -> std::io::Result<u64>;
// host/lifecycle.rs
pub const UID_FILE: &str = "host.uid";
pub const UID_TMP: &str = "host.uid.tmp";
// event kind "host.uid_renewed", data {}
// host/repoid.rs
pub fn repo_id(folder: &Path) -> Option<String>;          // 32 lowercase hex, or None outside a repo; the only pub item
fn origin_url(config: &str) -> Option<String>;            // private: returns the raw URL, token and all
fn normalize_remote(url: &str) -> Option<String>;         // private: the in-file tests reach both
```

No TypeScript type changes: the Desktop's UI reads neither field (AC28).

### 10.6 Tasks

Tier and security flag: R1 critical, security yes (hello, `host.json`, `HOST_FILES`). R2 critical, security yes (a URL that may hold a token). Q1 mechanical, no. E1 standard, no.

| # | Owner | Files | Covers | Order |
| - | ----- | ----- | ------ | ----- |
| R1 | rust-engineer | `host_proto/auth.rs`, `host_proto/msg.rs`, `host_proto/tests.rs`, `host/eventlog.rs`, `host/lifecycle.rs`, `host/server.rs`, `host/runtime/claude/sandbox.rs`, `host/tests.rs`, `adapter_hook.rs`, `pty_host.rs`, new `host/testdata/v0-2-old-log/` (all under `src-tauri/src/`) | AC1 to AC5, AC7, AC8, AC11 to AC18 | first. Step 1, on the code before any change: commit the old-shape fixture (two day files, the newest ending in a cut line) and the stored `events.tail` and `events.page` answers that AC5a compares against, taken from a `Server` built straight over the fixture log as `server.rs:726` does (not `lifecycle::start`, which appends `host.started`) |
| R2 | rust-engineer | new `src-tauri/src/host/repoid.rs`, one `pub mod repoid;` line in `src-tauri/src/host/mod.rs` | AC19 to AC25 | after R1 (one crate: two engineers building it at once break each other's builds) |
| Q1 | qa-engineer | `e2e/mock.ts` | AC6, AC28 (`npx tsc --noEmit`) | at once with R1 (the mock needs no Rust): some mock timeline events get `id` and `hostUid`; the timeline test of `e2e/app.spec.ts` runs unedited, alone. AC18 manual goes to the phase QA round |
| E1 | EM | `docs/guide/02-kien-truc.md`, `scripts/glossary.check.mjs`, `docs/frd/08-host.md`, `docs/design/acs.js` if it lists these ACs, `HANDOFF.md` | AC9, AC10, AC26, AC27 | after R2 (the names it cites must exist) |

- **AC10 in E1.** `glossary.check.mjs`, already in `check`, also reads the event table's section. An `event:x` passes when `"x"` is quoted in `src-tauri/src`, or when `x` is `<family>.<rest>`, a `format!("<family>.{}"` exists, and `"<rest>"` is quoted. Those are the built kinds of `engine.rs:845` (`wfrun.`) and `orchestrator.rs:436` (`plan.`). A family row (`monitor.*`) passes when any `"<family>.` string exists. The table also lists `host.uid_renewed`.
- **Checks.**
  - `cargo test --manifest-path src-tauri/Cargo.toml --lib` with filters `eventlog`, `lifecycle`, `host::tests`, `host_proto`, `repoid`, `the_host_files_are_fenced`, `a_new_desktop_against_an_old_host`.
  - `cargo clippy` with `--all-targets`, and the host-binary variant.
  - `node scripts/glossary.check.mjs`.
  - One Playwright test.
- **Security review: yes**, on R1 and R2:
  - (1) the host id in the `hello` answer to a token-only connection, and its stability across token changes (10.3);
  - (2) the URL normaliser: userinfo, query and fragment never in an id, a log, an error or test output; only the digest leaves (10.4);
  - (3) `host.uid` and its tmp name in `HOST_FILES`;
  - (4) `host.uid_renewed` carries nothing from the file.
