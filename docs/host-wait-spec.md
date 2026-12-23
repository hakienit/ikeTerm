# A slow host does not freeze the window

Linear IKE-366 (background: IKE-365). Status: built (both parts); section 9 has the decisions.

## 1. Goal

While the host is slow to start or to answer, the window keeps working and says what it waits for. A start that is only slow succeeds. A start that failed is not the end, and a real refusal is shown at once.

## 2. What waits on the main thread today

Tauri runs a plain `#[tauri::command]` on the main thread, one at a time, so the waits below **add up**. "Link" is `HostLink::connected()` (`pty_host.rs:1292`): up to 15 s, only while the app is starting. "Call" is one command and its answer (`client.rs:182`): up to 20 s, at any time.

| Where | Waits | Worst for one |
| ----- | ----- | ------------- |
| `host_status` `pty_host.rs:1502` | link + list | 35 s |
| `pty_spawn` `pty.rs:145` | link + spawn (+ list when the id exists) + attach; also the login shell's `PATH` | 55 to 75 s |
| `pty_write`, `pty_resize`, `pty_kill` `pty.rs:162, 168, 175`; `pty_attach`, `pty_detach`, `execution_start` `pty_host.rs:2055, 2060, 1985` | link + call | 35 s |
| `quit_request` `pty_host.rs:2136`, the Quit menu `lib.rs:285`, last window closed `lib.rs:605` | link + list | 35 s |
| Exit `lib.rs:608` (`on_exit`, after `quit_app` too) | link; with "stop": list + 20 s per session | 35 s and more |

- All of them can freeze the window. At launch the first is `host_status`: no saved tab opens before it answers (`useSessionStore.ts:46`). Later it is any key press.
- Not affected: `host_recover` and `host_connect` (own threads); `host_disconnect`, `hosts_connected`, `remote_host_save`, `remote_host_delete` (they never wait for a host); every `#[tauri::command(async)]`.
- Those async commands each block one worker of Tauri's pool, one per CPU core. At launch the page sends several host commands at once, so on a 4-core machine they can hold every worker, and git, files and the rest stop until the host is up.

## 3. Keeping the window alive

Order that must hold for one terminal id: spawn, write, resize, kill, and then a spawn of the **same id** by a new view (`recoverTabs`, `App.tsx:414`). The host runs one connection's commands in the order sent (`server.rs:394, 806`), so sending in order is enough.

| Option | Order | Cost of a key press | Size and risk |
| ------ | ----- | ------------------- | ------------- |
| A. Async commands, queue in the page | Holds only if every caller uses the queue | Waits for the answer to the key before it: two crossings of the web view and one of the host | About 20 calls in 6 files; a new call that forgets the queue breaks order silently |
| B. **One line in Rust: the main thread hands the command to one thread** | Same as today, by construction | One hand-over between threads, far below a frame (not measured). The host's round trip leaves the main thread | About 15 lines in one place; no command and no page call changes |

**Chosen: B.** A thread per terminal gains nothing: the host runs one connection's commands in turn. Connecting in the background exists already (`lib.rs:303`) and does not help while the commands wait on the main thread.

- `lib.rs` wraps the generated handler: `.invoke_handler(pty_host::in_line(tauri::generate_handler![...]))`. For the seven names in `pty_host::LINE` (`pty_spawn`, `pty_write`, `pty_resize`, `pty_kill`, `pty_attach`, `pty_detach`, `execution_start`) the wrapper sends the whole `Invoke` over a channel to one thread, which runs the same generated handler there. Results and errors go back to the page as now. Permission checks run before the handler (Tauri's `webview/mod.rs:2005`) and do not change.
- `host_status` becomes `#[tauri::command(async)]`: it needs no order.
- Quit: `request_quit` works on its own thread. While the link is starting it quits at once and **keeps** sessions. `on_exit` takes the link only if there is one. "Stop all" still waits for the host at exit: there the wait is the point.
- **macOS.** The seven leave the main thread, so none may touch a window, a web view or a menu. Checked: none does. They use `HostLink`, and `build_launch` reads files, environment and paths and runs `git` and the login shell. AC 1 keeps it so.
- **Giving the pool its worker back.** `tokio::task::block_in_place` panics inside a single-thread runtime or a `LocalSet`, and a panic ends the release app. Rule: it is called in **one helper only**, which uses it when `Handle::try_current()` gives a multi-thread runtime and otherwise just waits. The waits in `connected()` and `remote_core()` go through it. No code in the app makes a `LocalSet` or a single-thread runtime. `tokio` is in `Cargo.lock` already; it becomes an optional dependency under `gui`.

### 3.1 A connected host that stops answering: deferred to IKE-367

**Update 2026-12-23:** a real cause was found and is fixed in the host (section 9, decision 7). The rest of this section is about a host that is stuck for another reason, and stays deferred.

Each queued key can still wait up to 20 s and holds every terminal, as today, but the window lives. A rule that marks the link lost was designed and withdrawn: the case was never seen in use, the rule can hit a healthy host during a long command, and recovery as it is today would stop living sessions (`recoverTabs` sends `pty_kill`). First option there: when a call times out, fail what is queued behind it, without a lost link.

## 4. One time limit

Today the app gives a started host 10 s and one connection 15 s. The first connection reaches the host early and uses up the 10 s, so when it fails there is no second try. `connected()` counts its own 15 s and can end before the start does; the page then hears "down" with no reason.

Rule: **the start has one budget, 30 s, owned by `ensure_host`; everything else waits for its result.** 30 s is twice the slowest start measured (14 s) and equals the limit for a remote host (`REMOTE_WAIT`).

1. `ensure_host` takes the deadline once, at its first line. Every hello inside it, also in `wait_gone`, and the `Shutdown` sent to an old host may wait for what is left, never 15 or 20 s of their own.
2. A connection that is taken but not answered when the budget ends is a failure. No second host is started for it.
3. A started process that ends before anyone answers fails the start at once, with the reason from `host.log`. Exit code 3 (another host holds `host.lock`) is not a failure: keep connecting. `detach::spawn_detached` returns a receiver of the exit code; its `reap` thread already waits for it.
4. `connected()` loses its own limit. `init` always ends in `Host` or `Down`.
5. A command to a connected host keeps its 20 s. Two of them belong to the start and come after the hello: the Desktop's proof (`client.rs:114`) and `TaskWatch` (`pty_host.rs:180`). So a host that answers the hello and then stalls can hold the start for 70 s. They are not cut: a proof cut short would leave the terminals refused.

## 5. What the user sees

All in `HostLostBanner`; no new screen.

| State | Banner |
| ----- | ------ |
| Start under 3 s | Nothing (a normal start on Windows takes 2.5 s) |
| Start over 3 s | A quiet line, `role="status"`, `data-testid="host-starting"`, no button: "Host đang khởi động, terminal sẽ mở khi host sẵn sàng." It goes when `host_status` answers. Never `host-lost-banner`: `measureStart` (`e2e-real/session.ts:78`) stops at that one |
| Start failed, may work later | The existing message with the reason, "Tự khôi phục sau {n} giây." and Thử lại |
| Refused | The existing message with the reason and Thử lại; no automatic try |
| Host lost while running | As today (1, 2, 4 ... 30 s; not again within a minute), but a refusal now ends the tries |

- Automatic tries after a failed start: three, after 1, 2 and 4 s, then the button. They reuse `schedule` in the banner. Each first joins a host that answers, and `host.lock` ends any extra process with code 3.
- Refusals: `ClientError::Rejected` (another protocol, a wrong token) gives `retry: false`.
- A store of a newer host is **already covered**: that host starts and runs terminals without Tasks (`lifecycle.rs:187`), and every Task command gives the reason (`server.rs:209`). It is not a failed start.

## 6. Contract

```rust
#[serde(rename_all = "camelCase")]
pub struct HostDown { pub reason: String, pub retry: bool }   // State_::Down(HostDown)
host_recover() -> Result<(), HostDown>                        // was Result<(), String>
HostStatus { .., reason: Option<String>, retry: bool }        // retry: false when there is a host
```

```ts
type HostDown = { reason: string; retry: boolean };           // what host_recover rejects with
type HostStatus = { /* as now */ reason: string | null; retry: boolean };
```

- `host_status` answers when the start has ended, never before. The event `host-down` is deleted: it covered the case where `host_status` gave up first.
- A failed `host_recover` stores its reason, so `host_status` is never stale. With a live link it returns `Ok` and changes nothing.
- No data folder or executable (`lib.rs:305`): `retry: false`.

## 7. Remote hosts and the phone page

Neither can freeze the window; the host serves the phone page itself. `iketerm-host proxy` uses the same `ensure_host`, so its budget becomes 30 s, equal to the Desktop's limit (`remote.rs:250`). If both run out, the Desktop's next try joins the host that is up by then. The 15 s connection test in Settings can still fail on a first slow start, as today.

## 8. Tasks

Two parts, a commit each. No file is in two tasks.

- **Part 1, the start**: section 4, section 6, `host_status` async with the helper, quit while starting, the banner and the three tries. AC 3 to 10 and 13. R, F and Q start together.
- **Part 2, the line**: `in_line`. AC 1 and 2, and the second half of AC 10. Only if the spike passes: does `Invoke` pass to another thread, and does one real terminal take typed text through the line? If not, stop and report; option A is next.

**R. rust-engineer**, critical, security flag yes. Part 1 (the code of AC 3 to 7, 10, 13), the spike, part 2. Files: `src-tauri/src/{lib.rs, pty.rs, pty_host.rs}`, `src-tauri/src/host/{client.rs, detach.rs, tests.rs}`, `src-tauri/tests/host_process.rs`, `src-tauri/Cargo.toml`, `src-tauri/Cargo.lock`. `ensure_host` calls `ensure_host_within(dir, exe, budget)`, so a test gives a short budget; `in_line` is generic over the message, so a test needs no Tauri.

**F. frontend-engineer**, standard, security flag no. Part 1, AC 8 and 9. Files: `src/components/HostLostBanner.tsx`, `src/types.ts`, `src/lib/en.ts`.

**Q. qa-engineer**, standard, security flag no. The tests of AC 8 to 10. Files: `e2e/mock.ts`, new `e2e/host-wait.spec.ts`, new `e2e-real/slow-host.spec.ts`, the host tests of `e2e/app.spec.ts` (9537, 9683), `e2e-real/host.spec.ts`. In the mock, `host_recover` rejects with `HostDown`; `retry` defaults to `false` for `hostDown` and `true` for `recoverError`, so other specs keep their meaning. In `host.spec.ts:78` the app now tries by itself: wait for the button without "Tự khôi phục" before the cause is removed.

**EM**, last: `docs/p0-host-spec.md` (IKE-173), `HANDOFF.md`, the design catalog.

**A slow host with no sleep.** In Rust, the test is the host: a listener and a written `host.json` (pattern: `host/tests.rs:2014`) that holds the hello until the test sends on a channel. In the real app, a Node server on the host's address does the same; when the test closes it and removes `host.json`, the app starts its real host. The address is `host.sock` in the data folder, or on Windows the pipe of `transport::pipe_name` (`iketerm-host-` and the FNV-1a hash of the lower-cased folder path); `host.json` needs `proto`, `pid`, `token` (made up), `startedAt` and `version`. In the page, the mock's `host_status` returns a promise the test releases (pattern: `holdConfig`), with Playwright's clock for the 3 s.

| AC | Part | Holds | Test (fails today) |
| -- | ---- | ----- | ------------------ |
| 1 | 2 | No synchronous command waits for the host outside the line; every name in `LINE` is registered; the seven and `build_launch` name no window, web view or menu | R: scan of the sources, as `every_viec_command_is_registered` does |
| 2 | 2 | With the first command held, the sender returns at once; after release all run in the order sent: spawn, 200 writes, resize, kill, spawn of one id | R: `in_line` |
| 3 | 1 | Waiters on a starting link do not stop other async work | R: a runtime with one worker |
| 4 | 1 | A hello released late within the budget connects; a held one ends at the budget and starts no process | R: `ensure_host_within` |
| 5 | 1 | A process that ends at once fails the start before the budget ends, with its reason | R |
| 6 | 1 | A refusal gives `retry: false`, no answer gives `true`; recover with a live link changes nothing | R |
| 7 | 1 | Quit while starting returns at once and keeps sessions | R |
| 8 | 1 | The quiet line shows after 3 s and goes when the host answers | Q: `e2e/host-wait.spec.ts` |
| 9 | 1 | Three automatic tries, then the button; none after a refusal, also after a loss | Q: same file |
| 10 | 1 | Real app, hello held, no tab opened: `load_config` answers; after release a terminal opens and takes typed text | Q: `e2e-real/slow-host.spec.ts`, Windows and Linux |
| 10 | 2 | The same with a new tab opened and typed into while the hello is held: `load_config` still answers, and the text arrives in order after release | Q: same file |
| 13 | 1 | The waiting helper returns and does not panic on a plain thread, a pool worker, a blocking thread and in a single-thread runtime | R |

AC 10 on macOS is not confirmed (`startEmbedded`, `e2e-real/session.ts:61`, first waits up to 20 s for a saved tab): Q tries it, else it is a manual check. Checks: `cargo test --lib` with the test names, `cargo test --test host_process`, both clippy commands (app and `iketerm-host`), `npx tsc --noEmit`, the two new specs, `e2e/app.spec.ts -g "host"`, `e2e-real/host.spec.ts`.

**Risks**
- With part 1 alone, a tab the user opens while the host is starting still freezes the window, now for up to the whole start instead of 15 s. Do not release part 1 without part 2 or option A.
- The seven commands then run beside the main thread. A synchronous command sent before one of them still finishes first; one sent after it may overtake it. No caller found depends on that.

**security-reviewer: yes, short, on R only.** It changes when a host process is started and which failures are retried. To check: no second host beside a live one, `register_first` still writes only when no list exists (`desktops.rs:56`), a refusal never retried, permission checks still before the line. No key, token or grant changes.

Out of scope: a faster host start, answering the hello before the start-up work ends, a connected host that stops answering (IKE-367), remote terminals.

## 9. Decisions

Decided 2026-12-22 by the advisor on the PM's delegation; the PM can overrule.

1. **After a failed start the app tries again by itself: three tries, then the button.** With a host that never answers that is about 2 minutes. It replaces "waits for the button" of IKE-173. Rejected: only the button (no help on a slow machine); tries without end (a broken host would start processes for ever).
2. **Quit while the host is starting, with "stop all" set: quit at once and keep the sessions of an earlier run.** Nothing is lost, and the next start shows them. Rejected: wait up to 30 s, then stop them.

Accepted 2026-12-23 by the advisor on the PM's delegation; all are rare and need a host that is slow or down:

3. "Stop all" at quit can miss a terminal whose start still waits on the line. The next start shows it.
4. A tab closed just before a quit with "keep": the quit can overtake the close, and the tab comes back at the next start.
5. A tab closed while the host is down: when the next try joins a host of an earlier run, its session runs unseen until the next start.
6. A process that holds the host's socket and never answers blocks every start until it is gone. Before, the app put a new host in its place after 15 s; now it never starts a host beside one that may be alive (section 4).

Decided 2026-12-23 by the advisor on the PM's delegation (IKE-367); the PM can overrule:

7. **Each session writes to its terminal on a thread of its own, from a queue in order.** A program that does not read its input takes about 1 KB on macOS (measured), then the write blocks; the host made that write on the connection's command thread, so one such terminal held all the others and its own kill. The answer to `write` now means "accepted"; "the session has ended" is still refused at once. More than 1 MiB waiting: the next write is refused at once; an empty queue always takes one write. One write per call, never joined. What still waits is dropped when the terminal has ended, and on macOS and Linux already when it is asked to stop: there a program has 2 s to end by itself, so input is refused meanwhile and taken again when the stop fails. Windows ends the program at once, and its console may be waiting for an answer to a cursor question. On Linux a write that is blocked when the program ends never returns (measured in a VM; macOS ends it with an error), so the host then opens the terminal's other side again and flushes it until the write is over, for 3 s at most. The page's 200 ms before Enter now starts when the paste is accepted, not when it is written; checked on macOS with real Claude Code stopped during a 3.6 KB paste and Enter right behind it: the prompt was submitted. Other agents were not tried. Rejected: failing what is queued in the app after a time-out (the host still runs it later, so a repeated key runs twice), and marking the link lost (it can hit a healthy host that is only busy).

   Accepted with it: the 200 ms gap in `paste.ts` stays; the limit counts the bytes of the text only, not the cost of each queued entry (only a proven Desktop can write).

Still open in IKE-367, never seen in use: a request that ran out of time can still be sent later, so repeating it by hand can run it twice; and what waits to be sent has no upper limit while the host does not read.
