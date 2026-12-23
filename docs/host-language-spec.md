# The host speaks the app's language

Ticket IKE-368, from the review of IKE-367. Status: built (AC14 is a manual check of the phase QA).

## 1. Goal

A user reads the ikeTerm Host's messages in the app's language, and sees in the terminal tab that a key was refused.

## 2. Today

Read in the code; nothing was run.

**Language.** The page takes it from `localStorage`, else from the system (`src/lib/i18n.ts:10-12`), and calls `set_lang` at startup and on every change (`:26-42`). That sets a static of the app process only (`src-tauri/src/lang.rs:3-10`, `lib.rs:508`). So the host process (`iketerm --host`, `iketerm-host`) always answers its `tr()` texts in Vietnamese, including those of the shared modules it calls (git, keychain, fetch). `stop-automatic`, a third process (`lib.rs:111`, `:141`), does too. A switch in the running app changes the app's own messages, not the host's.

| Host text reaches the user as | Example | Read later or elsewhere |
| ----------------------------- | ------- | ----------------------- |
| Answers to app commands, passed on as text (`pty_host.rs:74-85`, `:107-114`) | `Input::push`, `Session::write` in `host/session.rs` (English only); `host/tasks/column_rules.rs:192` | No |
| Stored push gate error | `host/tasks/push.rs:230`, `:277`; `host/store.rs:1958`; shown `ViecDetail.tsx:528` | Yes |
| Stored and logged monitor error | `host/tasks/monitors.rs:357-358`; shown `HostMonitorList.tsx:171` | Yes, until the next run |
| Monitor change lines, stored as a proposal and put in a run's prompt | `host/monitor_parse.rs:247-286`; `host/tasks/monitors.rs:134`, `:383-397` | Yes, also by Claude |
| Phone bot | `host/tasks/phone.rs:767`; `phone_ops.rs:554-566` | Yes, on the phone |
| Phone page success messages and chat replies | `host/tasks/phone_web.rs:554`, `:600`; `phone-web/app.js:127`, `:325` | Yes, on the phone |
| Desktop notifications | the page's own words and names (`src/lib/hostMonitors.ts:228-252`, `useApiRequests.ts:61-73`) | No host sentence in those |

**Phone, by itself.** Once the host follows the app, an English user's bot answers in English. The phone page shows host messages in English among its own words, which stay Vietnamese (`phone-web/index.html:2`, `app.js:11-21`). No phone file changes for this.

**A refused key.** `send` (`src/components/TerminalView.tsx:322`) ends in `.catch(console.error)`, and later keys are still sent. It hides every refusal: more than 1 MiB waiting (very rare), a stop under way (macOS, Linux), an ended session, a Desktop the host has not accepted (`pty_host.rs:577-584`). An ended tab still sends keys: the view is not told to stop. Other senders of `pty_write` show the error. What a refused write means: `docs/host-wait-spec.md` section 9, decision 7. Terminals run only on this machine's host (`pty_host.rs:170`).

**Between versions.** A host of the same `proto` is kept after an app update (`docs/p0-host-spec.md`, the `hello` and `proto` rule). An older host ends the connection on a new command (`host_proto/frame.rs:14`, `host/server.rs:394`), so one needs a new capability in `HelloOk.caps`. `PROTO` stays 1.

**Only a host** outlives the app, can start at login and work with no app connected, and (remote) serves Desktops of different languages.

**Not checked:** nothing tried in the app; the `tr()` calls were not read one by one; whether every run start error is stored.

## 3. Stories

- As an English user, I can read what my host answers and stores, so that I know why something was refused.
- As a Vietnamese user, I can read why a terminal did not take my input.
- As any user, I can see that a key was not taken, so that I check the line before I press Enter.

## 4. Acceptance criteria

They follow the decisions of section 6 (marked Q).

| Vietnamese (new) | English (as today) |
| ---------------- | ------------------ |
| Chương trình không đọc dữ liệu nhập: đã có hơn 1 MiB đang chờ | the program is not reading its input: more than 1 MiB already waits for it |
| Terminal đang được dừng | the terminal is being stopped |
| Terminal không nhận thêm dữ liệu nhập | the terminal takes no more input |
| Phiên đã kết thúc | the session has ended |

- **AC1** Each of these four refusals, wherever the host gives it (resize too), has the text of the host's language and the same error code as today.
- **AC2** After a Desktop in English connects, the host answers in English.
- **AC3** (Q2) After a switch in the running app, the host answers in the new language within a second, with no restart or reconnect. After two quick switches it has the last one.
- **AC4** (Q1) A host restarted on the same data folder with no Desktop keeps the last language. A folder that never heard one, or whose file holds anything but a known language, answers in Vietnamese. A language the host does not know is refused, changes nothing, and the connection stays.
- **AC5** (Q1) With accepted Desktops of different languages, the one that last connected or switched decides for all. A Desktop the host has not accepted changes nothing; once it is accepted, its language counts from its next switch or connect, or as soon as the app sees that it is accepted.
- **AC6** An older app (it says no language) connects as today and leaves the language unchanged. A hook, a connection with only the host token and an unproven Desktop are refused the new command.
- **AC7** A remote host answers in the Desktop's language after connect, after a switch, and after a switch made while the connection was lost.
- **AC8** A host without the new capability is sent no new command, at connect or at a switch; the connection stays and terminals take input.
- **AC9** (Q1) `stop-automatic` on a data folder whose saved language is English prints English.
- **AC10** (Q3) A push gate error written in Vietnamese reads the same after a switch to English; one written after the switch is English.
- **AC11** (Q4) A key refused in a tab whose program has not ended, also during a stop, shows an error toast: "Terminal không nhận được phím bạn vừa gõ: {error}" ("The terminal did not take what you typed: {error}"). The next key is still sent.
- **AC12** (Q4) Many refused keys in one terminal show one such toast at a time; a refusal for another reason replaces it.
- **AC13** Keys typed in a tab whose program has ended, or never started, show no toast. A key refused in the last half second before the end shows none either. Neither does a key refused after this machine's host was lost (the banner says it), nor a report the terminal sends by itself, such as a change of focus.
- **AC14** (manual, phase QA) Dev app in English: a host monitor whose command prints no JSON shows "Cannot read the output: ..." after its next run.
- **AC15** A step refused by the kill switch still waits, and is not failed, when the language changes between the refusal and its check.
- **AC16** An app that has connected but whose page has not said its language yet sends none: a saved English stays English through an app start.

## 5. Out of scope

- A language per Desktop or per request, message codes, a new translation system.
- Other host texts written only in English (for example `no session {id}`, `host/mod.rs:84`; `host/tasks.rs:773`; `monitors.rs:421-447`), and `NOT_ACCEPTED`, which the app recognises by its text and translates itself (`pty_host.rs:582`).
- The usage line of `stop-automatic` after wrong arguments: no data folder is known then, so it stays Vietnamese.
- Rewriting stored rows.
- A still-running older host: it stays as today until it is replaced.
- Sending refused keys again, or holding input after a refusal.
- Any phone feature, and the phone page's own words (on hold, IKE-362, IKE-337).

## 6. Decisions

Decided 2026-12-23 by the advisor on the PM's delegation; the PM can overrule.

1. **(Q1) One language per host: the last one an accepted Desktop said, saved in its data folder.** A folder that never heard one is Vietnamese. Accepted cost: a shared remote host shows the last Desktop's language to everyone. Rejected: the same but not saved (a host with no Desktop since its start, its stored text, the bot and `stop-automatic` would be Vietnamese); one language per Desktop (`tr()` does not know who asks, and stored text and the bot have no asker: a new translation system).
2. **(Q2) The host follows at once, also when the language is switched while the app runs.** Rejected: only at the next connection (the host keeps the old language until the app restarts).
3. **(Q3) Stored text keeps the language it was written in.** Rejected: rows with codes and values, translated when read (a new store step, and old rows stay as they are anyway).
4. **(Q4) A refused key shows the error toast the other `pty_write` senders use, one at a time; later keys are still sent.** Rejected: a red line in the terminal (it writes over a full-screen program such as Claude Code); no input until the toast is closed (it can block the Ctrl+C that would free a stuck program).

Decided in the design:

5. **A new command alone, no field in `hello`.** `hello` is sent before the Desktop has proved its key, so a field there could not be trusted, and the command is needed for a switch anyway.
6. **The app sends only what the page has said.** At an app start the link is often up before the page has loaded. If the app sent its built-in default then, every start would turn an English host Vietnamese for a moment, and that would be saved.
7. **`set_lang` stays a synchronous command and hands the sending to a thread.** Rejected: an async command (two quick switches could be stored in the wrong order).

## 7. Design

### 7.1 Contract

```rust
// host_proto/msg.rs
#[serde(rename = "language.set")] LanguageSet(LanguageSet),   // answer: Empty
pub struct LanguageSet { pub lang: String }                   // "vi" | "en"
pub const CAP_LANGUAGE: &str = "language";                    // always listed in hello, last
```

- **Role:** `Need::Desktop` in `host/roles.rs`. The gate in `serve` then refuses a hook, a token-only and an unproven or waiting connection with `forbidden`. The phone and the HTTP API have no way to send a `Command`.
- **Errors:** `invalid_args` for any other `lang`; `internal` when the file cannot be written. In both cases the language stays as it was and the connection goes on.
- **`lang` is a `String`, checked in the handler, not an enum.** A value an enum does not know makes the frame unreadable, and that ends the connection: a later app with a third language would lose its host at every connect.
- It needs no Tasks: a host whose database did not open follows the language too.
- **The page's side does not change:** `invoke("set_lang", { lang })`, no answer. There is no new Tauri command and no new TypeScript type.

### 7.2 The host

`src-tauri/src/lang.rs`, built without `gui` too:

- `FILE = "host.lang"` and `FILE_TMP = "host.lang.tmp"`: `vi` or `en` and a newline.
- `read(dir) -> Option<&'static str>`: only a regular file (`symlink_metadata`) of at most 8 bytes that holds exactly a known language.
- `load(dir)`: sets the process's language from `read`; with none it changes nothing, and the process starts Vietnamese.
- `write(dir, lang) -> Result<(), String>`: only the file, unless it already holds `lang`. As `write_host_uid` does (`lifecycle.rs:121`): remove the temporary file, make it new with mode 0600 on Unix, rename.
- `keep(dir, lang) -> Result<(), String>`: under one lock, `write`, then sets the process's language. Only the handler of `language.set` calls it, so no lib test may send that command as an accepted Desktop to a host in its own process.

Who loads it:

- `lifecycle::run_cli`, as soon as it knows the folder. That is before `reconcile` stores its first text (`store.rs:1958`). Not `lifecycle::start`: lib tests run it inside their own process.
- `stop_cli::folder`, when it returns a folder. Both programs and the Windows console path go through it.

Both names go into `HOST_FILES` (`runtime/claude/sandbox.rs:32`), so no run reads or writes them.

**The kill switch compares translated text.** `stop_cause` (`tasks/switch.rs:37`) and `from_store` (`tasks.rs:206`) compare a message with `stopped_text()` in the language of the moment of the compare. Until now a host never changed its language. With a switch in between, a step that should wait is marked failed (`engine.rs:1372`). Fix: `stop_cause` accepts a sentence in either language, and `from_store` asks `stop_cause`. The other compares found are safe: `rule_word` and `TargetOff` use fixed texts; the page looks for `already` and `decided already`, which the host does not translate there, and for `token <name>`, which both languages contain. `terminal_failed` (`pty_host.rs:582`) compares with `roles::NOT_ACCEPTED`: that stays one fixed English constant and never goes through `tr()`.

### 7.3 The app: who sends what, and when

`HostLink` keeps what the page said (`None` until then) with a counter that goes up at each change of it. `LinkCore` keeps `said`: the counter this host answered Ok to.

- `LinkCore::say_language`: returns at once without `CAP_LANGUAGE`. Else it locks `said`, then reads the language and its counter; with `None`, or the counter `said` holds, it sends nothing. Else it sends the command, and sets `said` only when the host answered Ok. The counter, not the language, is compared: after a call that ran out of time, or a switch away and back, the app does not know what the host has, so the last switch is always sent. The order lock, then read, makes the last frame the last language the page said, however many threads run.
- `HostLink::tell(core)` runs `say_language` on a thread of its own. Nobody waits for it, so the start of the host (`docs/host-wait-spec.md` section 4) gets no longer.
- `HostLink::set_language(&self, lang: &str)` stores the language, then calls `tell` for this machine's link and every connected remote one. It looks at the state and never calls `connected()` or `core_for()`. `set_lang` sets the app's own static and calls it. It holds a lock only to copy the links.

| Order | What happens |
| ----- | ------------ |
| The page speaks, then the link comes up | `init` publishes the link, then `tell` |
| The link is up, then the page speaks | `tell` finds nothing to say; `set_language` finds the link |
| Both at the same moment | The page's side stores and then looks for links; the link's side publishes and then reads. One of them sees the other |
| The local host is lost, with or without a switch meanwhile | `recover` makes a new link (`said` is empty), publishes it, then `tell` |
| A remote host connects, or comes back | `E::Connected`: `s.set(...)`, then `tell` |
| A switch while a remote host is lost | Stored; sent when it is back |
| The page reloads | Same language: nothing is sent |
| The host has not accepted this Desktop | Refused, `said` stays empty. The Tauri command `desktop_status` calls `tell` when the state is `accepted`; the page asks it when it shows the kill switch or the sandbox of that host, and on window focus while the kill switch is shown. The next switch works too |

Limit, accepted: a command the page sends in the few milliseconds between the link and the language is answered in the host's saved language.

The scan `no_command_waits_for_the_host_on_the_main_thread` will name `set_lang`, because it names `HostLink`. Add it to `NO_WAIT` (6 names become 7) with the reason "tells each host on a thread of its own".

### 7.4 The page

In `TerminalView.tsx`:

- `ended`: true after `pty-exit` (an ended session replays it on attach), when `host` is `ended`, and when the spawn or attach failed, and on `host-lost` (a recovery makes the view again).
- What xterm sends by itself through `onData` (focus reports, answers to queries) is still sent; its refusal shows nothing, as nobody typed it.
- `send` still catches every error, so the chain goes on. On an error it starts one 500 ms timer unless one runs, the view is gone or `ended` is set. When the timer fires and the view is still there and not `ended`, it shows `toast.error(...)` with the last error of that time. The wait is needed because the refusal can come before the exit event: a held Ctrl+D does that.
- It keeps the id of its last toast. When the new one has another id, the old one is dismissed. It is dismissed too when the view goes. The store already shows an equal text once.
- An error toast stays until the user closes it, as for the other senders.

### 7.5 Tests and the one static

`tr()` reads one static per process, and lib tests run side by side. No lib test sets it.

- Host texts in both languages, in lib: a `#[cfg(test)]` thread-local in `lang.rs`, set by `lang::as_if("en", || ...)`, which `tr()` reads first. It works where the text is made on the test's own thread: AC1, AC10, AC15.
- A host that changes its language runs as a process of its own: `src-tauri/tests/host_process.rs`. The app's side takes the language from its `HostLink`, so those tests do not disturb each other.
- What to ask there: `item.get` of `wi-000000000000` is answered "không có Việc này" or "no such Việc". Ask over a second connection that proves the same accepted key (`HostClient::connect`, or `remote::connect` for a remote host, then `prove`): it says no language itself, as an older app. Without the proof the answer is a fixed English refusal, which says nothing about the language.

## 8. Tasks

No file is in two tasks. F and Q start at once. R waits until IKE-367 and IKE-369 are pushed, because it edits `session.rs` and `host/tests.rs`. Neither F nor Q waits for R.

**R. rust-engineer**, critical, security flag yes. Section 7.1, 7.2, 7.3 and 7.5: AC1 to AC10, AC15, AC16.
- Files, under `src-tauri/`: `src/lang.rs`, `src/pty_host.rs`, `src/host_proto/{msg,tests}.rs`, `src/host/{roles,server,lifecycle,stop_cli,session,store,tasks,tests}.rs`, `src/host/tasks/switch.rs`, `src/host/runtime/claude/sandbox.rs`, `tests/host_process.rs`. `lib.rs` does not change.
- Tests that will break: the English texts in `session.rs:901`, `:977` and `host/tests.rs:133`; the lists of capabilities in `host/tests.rs:1966` and `:3174-3180`; the file names in `sandbox.rs:1669` (add the two).

**F. frontend-engineer**, standard, security flag no. Section 7.4: AC11 to AC13. Files: `src/components/TerminalView.tsx`, `src/lib/en.ts`. `src/lib/i18n.ts` does not change.

**Q. qa-engineer**, standard, security flag no. Tests of AC11 to AC13. File: new `e2e/refused-key.spec.ts`. It makes `pty_write` fail by wrapping `invoke`, as `holdFirstWrite` in `e2e/host-wait.spec.ts` does, and moves the page's clock. `mock.ts` does not change.

**EM**, last: `HANDOFF.md`, and the lists of host commands and data files in `docs/` where they have one.

| AC | Test | Owner |
| -- | ---- | ----- |
| 1 | `session.rs`: `Input::push` closed, held and full, and `write` and `resize` of an ended session, each in both languages with its code | R, lib |
| 2, 3, 7, 16 | One `HostLink` with a local and a loop-back remote host. A folder saved as English stays so after `init` with nothing said; then say, switch, switch twice, switch while each host is killed and comes back | R, host_process |
| 4, 6 | `language.set` en, stop, start, ask with no language said; a new folder; `ja` refused and the connection still answers | R, host_process |
| 4 (a part) | `read` and `write`: round trip; an empty, long, unknown or linked file is none | R, lib |
| 5 | A second key waits: refused, file unchanged; accepted: it decides | R, host_process |
| 5 (a part) | `fake_host` that refuses the first `language.set`: after a `desktop_status` that says accepted it hears a second one | R, `pty_host.rs` |
| 6 (a part) | The role table: every role but the Desktop is refused `language.set` | R, `roles.rs` |
| 8 | `fake_host` without the capability hears no `language.set` and still takes a write. With it: one frame, none for the same language again, and another try after a refusal | R, `pty_host.rs` |
| 9 | Both programs' `stop-automatic` on a stopped English folder | R, host_process |
| 10 | `gates_push_interrupted` in Vietnamese, then a second gate in English | R, `store.rs` |
| 11 | One refused key: the toast with the reason, and the next key is sent; the same after `pty-state` says stopping | Q |
| 12 | Ten refused keys: one toast; another reason: still one, with the new text | Q |
| 13 | Refused after `pty-exit`, 300 ms before it, and after a failed start: no toast | Q |
| 14 | By hand | Phase QA |
| 15 | `stop_cause` and `from_store` in one language on a sentence made in the other | R, `switch.rs` |

Checks: `cargo test --lib` with the test names, `cargo test --test host_process language`, both clippy commands (the app, and `--no-default-features --lib --bin iketerm-host`), `npx tsc --noEmit`, `npx playwright test e2e/refused-key.spec.ts --workers=1`, and `e2e/host-wait.spec.ts -g "typed keys"`. Windows and Linux run in CI.

## 9. Risks

- **Scripts that read the host's text.** A client of the local HTTP API, or a script around `stop-automatic`, now gets English from an English user's host. Codes and exit codes do not change.
- **The phone bot compares one `tr()` text** (`host/tasks/phone.rs:330`): a switch between its error and that check costs the bot one automatic retry. Left as it is: phone work is on hold.
- **A text compare that was missed.** The search covered equality and `contains` in the host and the page, not every `tr()` call. R looks again before the push.
- **Two languages in one list.** After a switch, stored rows keep the old language (decision 3).
- **The half second of AC13 is an estimate.** A program that leaves a child on the terminal can take longer to be reported as ended; a key typed then shows a toast.

**security-reviewer: yes, short, on R only.** To check: only a proven Desktop changes the language, also after its key is removed; nothing but `vi` or `en` reaches the disk; no link is followed when the file is read or written; both names are behind the fence; the kill switch still refuses and waits in both languages.
