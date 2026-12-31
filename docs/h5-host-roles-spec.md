# H5: role-scoped host connections and a per-run hook credential (IKE-277)

Spec of 2026-12-11, written before any code. Part of the hardening track H of `docs/product-goal-v3-plan.md` (finding 9 of section 4) and of `docs/product-goal-v3-security.md` (finding 9 = A1.1 and A1.2). It narrows what `docs/desktop-identity-spec.md` section 9 (IKE-203) left open: "a connection that said `desktop` and did not prove it still does everything that is not Desktop-only, such as terminals". **No shell was available while this was written:** the ticket text of IKE-277 is the one in the request that started this spec, not read through `scripts/linear.mjs`; nothing was run (no test, no host, no real `claude`). Every claim below comes from reading the code at the paths named, and what was not read is said in "Not checked". The ticket says no owner decision is needed (a prerequisite for governed autonomy); the questions of section 7 were forks in what is built, and the PM answered them on 2026-12-11 (section 7 holds the decisions). The design is section 8, the task split section 9.

**Ticket IKE-277 acceptance to this spec's ACs.** The EM checks each row against `node scripts/linear.mjs show IKE-277`.

| Ticket | Spec |
| ------ | ---- |
| AC1 commands split by role (Desktop proof, hook, read-only) | section 2 table, AC1 to AC5 |
| AC2 the hook gets a credential valid for one execution that can only post `runtime.event` for that execution | AC6 to AC16 |
| AC3 `shutdown`, `spawn` and gate decisions need the Desktop proof | AC3, AC2 (gate decisions: already so, kept and tested). Wider than the ticket by the PM's decision 3 (section 7): `write`, `resize`, `attach`, `kill`, the cancels, the log reads, `task.get` and the by-id reads need the proof too |
| AC4 protocol compatible, old Desktop against new host and the reverse tested | AC17 to AC22 |
| AC5 tests for each denied command | AC1, AC3, AC4, AC8 |

## 1. Goal

A client that holds only the host token can no longer start a terminal, write to one, stop the host or stop work, and the hook of an interactive run no longer holds the host token: it holds a credential that is good for one run and for one command, `runtime.event` for that run. So code running as the user that is not the proven Desktop (a hook child, an unfenced agent run, a process on a remote host) gets a read-only view at most, as long as it cannot also read the Desktop's key file (an unfenced process on the Desktop's own machine can: section 6). This is the shortest way out the security report names for an unfenced run: "A token holder that is not the Desktop ... gets an unsandboxed shell on the host and can stop work" (A1.1).

## 2. Today

**How a connection gets its name** (`src-tauri/src/host/server.rs`, `serve`, `:164-262`). The first frame must be `hello`; `check_hello` (`host_proto/auth.rs:60`) checks only the host token (constant time, `token_eq`) and the protocol number. The connection's name is then **whatever `client` the hello says** (`:175`), with one exception: `desktop` becomes `desktop-unproven` and gets a nonce (`:176-179`). A connection becomes `desktop` only through `desktop.prove` (an Ed25519 signature of the nonce by a key the host accepted, `:236-256`), or at its next command once the Desktop's key it proved while waiting is accepted (`:257-261`). So `hook`, `phone-bot` or any string is a self-declared name that carries no power; the only power a name earns is `desktop`. The host token is one 16-byte random value in `<data>/host.json`, mode 600 on Unix (`auth.rs:5-57`), the same for every client.

**How a command is checked.** `dispatch` (`:276-519`) calls `tasks.desktop_only(name)` (`tasks.rs:485`, `name == "desktop"`) or an equivalent check inside the `Tasks` function (`gate_decide`, `tasks.rs:518`; `wfrun_start`, `engine.rs:147`; the `monitor_*`, `phone_*`, `api_*`, `note_*`, `review_*`, `sandbox_*`, `secret_store` functions). The lines that call the **terminal host or the log with no check at all** are `Spawn`, `Write`, `Resize`, `Kill`, `List`, `EventsTail`, `EventsPage`, `Detach`, `Shutdown`, `Attach` (`:448-511`), the reads and cancels of Tasks, gates, plans, roles, workflows, extensions and runs (`task.get` `:282`, `task.list` `:283`, `task.cancel` `:284`, `execution.cancel` `:285`, `gate.list` `:287`, `plan.get` `:312`, `plan.cancel` `:314`, `plan.list` `:315`, `role.list` `:317`, `workflow.get` `:320`, `workflow.list` `:321`, `workflow.export` `:323`, `extension.list` `:326`, `wfrun.get` `:341`, `wfrun.list` `:342`, `wfrun.cancel` `:344`), `task.watch` (`:424-447`) and `runtime.event` (`:423`, `tasks.rs:580`: it takes any execution id, checks only the length and charset of the text fields, and for an execution that is `starting` or `running` passes the event to the run). A refused command to an unproven Desktop gets the text "this Desktop is not accepted by this host yet: accept it in Settings › Agent of a Desktop the host knows" (`:513-518`).

**What the hook is** (`src-tauri/src/adapter_hook.rs`, `host/runtime/claude/interactive.rs`). For each interactive run the host adds five hooks (`SessionStart`, `UserPromptSubmit`, `PermissionRequest`, `Notification`, `Stop`) to Claude's `--settings`; each is `"<iketerm>" --adapter-hook <execution> <event>` (`interactive.rs:34-62`, `:270`). The hook process runs **outside the sandbox** (`:288-289`), reads the folder from the environment variable `IKETERM_HOST_DIR` that the host puts in the session's environment (`:281`, `HOST_DIR_ENV` at `:20`, only when the host has a data folder and a fence state), connects as `hook` with the host token it reads from `<dir>/host.json` (`HostClient::connect_as`, `client.rs:88-101`), and sends `runtime.event` (`adapter_hook.rs:26-36`). It ends with 0 whatever happens, connects within 2 seconds and waits at most 20. The event moves the run's phase: `SessionStart` sets Running and tells the run's id; `UserPromptSubmit` Running; a permission prompt Waiting; `Stop` or an idle notification Idle (`interactive.rs:100-113`). Docs: `docs/p2-runtime-adapter-spec.md` section 12 (not read in full).

**Who connects, and by what road** (read in the code; the HTTP routing code was not read in full).

| Client | Road to the host | Role today | What H5 does to it |
| ------ | ---------------- | ---------- | ------------------ |
| Desktop on this machine | local socket or named pipe, hello `desktop` with the token of `host.json`, then `desktop.prove` with its own key (`client.rs:88-113`); the Desktop registers its key as the first before it starts the host (`client.rs:255`) | `desktop` | nothing: the proven Desktop keeps every command |
| Desktop on a remote host | `ssh ... iketerm-host proxy`: the proxy puts the host token into the Desktop's `hello` (`proxy.rs:24-38`), the Desktop sends no token, proves with its key (`remote.rs:136`) | `desktop`, or `desktop-unproven` while its key waits for acceptance (a new key on a host that has keys) | a waiting Desktop loses the terminal and log commands (decision 3); an accepted one loses nothing |
| `HostClient::connect` for liveness and start (`ensure_host`, `wait_gone`, `client.rs:204-269`) | hello `desktop`, proves when it has a key | as above; `ensure_host` sends `shutdown` to an older host that has no runtimes (`client.rs:241-242`) | the shutdown still works for a proven Desktop; for an older host it is the old host's own rule |
| Hook of an interactive run | hello `hook` with the host token from `host.json` found through `IKETERM_HOST_DIR` | token only; `runtime.event` for any execution | the hook role: credential of its run, `runtime.event` of its run only |
| Phone page (PIN) | HTTP inside the host process; decides with `gate_decide_by` as `phone:<device id>` (`tasks.rs:525-526`, "never reached by any other client") | in-host, not a host connection | none: it never connects to the socket |
| Local HTTP API (tokens) | HTTP inside the host process, tokens hashed in `host.db` (`tasks/api.rs`) | in-host | none |
| Discord bot (ask, reject, stop) | inside the host process, calls `Tasks` functions (`docs/h3-bot-approval-spec.md`) | in-host | none |
| Monitors and webhooks | inside the host process | in-host | none |
| `e2e-real` harness (`e2e-real/session.ts:166-189`) | raw socket, hello `desktop` with the token of `host.json` and **no proof**, then `shutdown` `kill` | `desktop-unproven`, so today `shutdown` works | its `shutdown` is refused after H5; it already falls back to `SIGKILL` of the pid (`:190-196`); the harness is QA's to adjust |
| Rust tests that start a real host (`src-tauri/tests/host_process.rs`, `host/tests.rs`) | `HostClient::connect` or `ensure_host`, then `Spawn` (`host_process.rs:97`) and `Shutdown` (`:35`, `:126`, `:223`, `:280`). `host/tests.rs` makes a Desktop key for its folder first (`dir()`, `:577`, so those connections prove); `host_process.rs` has no `DesktopKey` (grep) and so connects unproven | `host/tests.rs`: proven. `host_process.rs`: unproven, so its `Spawn` and `Shutdown` are refused | `host_process.rs` makes a key for its folders first (AC23) |
| A token holder that is none of these (another process of the same user that read `host.json`) | local socket, any `client` string | token only | read-only role |

**What every command may do today, and what it should** (the table the ticket asks for, final after the PM's decisions). Roles: **D** = proven Desktop (`name == desktop`); **H(X)** = the hook credential of execution X; **R** = read-only: any connection that holds the host token and has neither proof nor a hook credential. "Token" in the Today column means any connection that passed `hello`. The rows marked D3 follow the PM's decision 3; the others are what the code does today and do not depend on it. `docs/frd/08-host.md` lists the commands only in part.

| Command (enum `Command`, `host_proto/msg.rs:38`) | Today | After | Note |
| ------- | ----- | ----- | ---- |
| `hello` | token (once, first) | every role | a hook says `hook` and gives its credential (AC11); its answer has no `sessions` and no `runtimes` |
| `desktop.prove` | a connection that said `desktop`, once | same | H: `Forbidden` (the gate); R that did not say `desktop`: no nonce, `InvalidArgs` as today |
| `spawn` | token | D | starts any command as the user, outside the agent fence (A1.1). D3 |
| `write`, `resize` | token | D | `write` into any session is a command run as the user; closing `spawn` and leaving `write` open would close nothing. D3 |
| `attach` | token | D | reads the terminal's output and, with `answersQueries`, answers its queries. D3 |
| `kill` | token | D | stops a session. D3 |
| `detach` | token (own connection's attachment only, `server.rs:484-487`) | R | has no effect beyond the connection that sends it |
| `list` | token | R | session metadata, no environment (`SessionInfo`, `msg.rs:1108`). Note: `hello`'s own answer already carries the same `sessions`, with `argv` and `cwd` (decision 5, residual) |
| `shutdown` | token | D | stops the host (`Graceful` or `Kill`, which stops every session) |
| `events.tail`, `events.page` | token | D | the log holds titles, repos, costs. D3 |
| `runtime.event` | token, any execution | H(X) for execution X only; nothing else | `tasks.rs:580`. D gets `Forbidden` too: only the hook sends it |
| `task.get` | token | D | full Task and the results of its Executions (`tasks.rs:308`); `task.list` strips prompts, `get` does not. D3 |
| `task.list` | token | R | prompts stripped (`tasks.rs:325-331`) |
| `task.watch` | token | R, with what is pushed cut to its pull twin's role | the Task and Execution in a push are stripped (`without_prompt`, `without_result`). A gate event carries the whole `Gate` (`announce_gate`, `tasks.rs:562`); its pull twin `gate.list` is D, so for a connection that is not proven *at the time of the push* the watch thread sends the gate without `push` (8.2). Kept R because the Desktop asks it once at connect and ignores a refusal (`pty_host.rs:104`), so a Desktop accepted while connected (AC5) gets the full pushes from then on without reconnecting. Rule: every push or subscribe path has the role of its pull twin |
| `task.cancel`, `execution.cancel`, `wfrun.cancel`, `plan.cancel` | token | D | each stops work. D3 |
| `plan.list`, `workflow.list`, `wfrun.list` | token | R | read by the architect: `plan.list` has no steps (`PLAN_SELECT`, `store.rs:1845`), `workflow.list` is `WorkflowSummary` (names and counts, `workflow.rs:126`), `wfrun.list` has no stages (`store.rs:1022`) and its `RunTrace` and `RunSettings` hold a branch, a commit, a link, a model and limits, no prompt and no result |
| `extension.list` | token | D | an extension's MCP servers carry `headers` (`ExtMcp`, `workflow.rs:264`), which may hold an authorization value |
| `gate.list` | token | D | carries a push gate's title, body (up to 16 KiB) and commit subjects (`PushGate`, `task.rs:207`): user text, so D by the rule of D3 |
| `role.list` | token | D | carries each role's `instruction`, text written for the model (`workflow.rs:23`): D by the rule of D3 |
| `plan.get`, `workflow.get`, `workflow.export`, `wfrun.get` | token | D | full content by id. D3 |
| `task.create`, `execution.start`, `plan.propose`, `plan.decide` | D | D | unchanged |
| `gate.decide`, `gate.push_edit`, `gate.push_retry` | D | D | unchanged; tested as a denied command for H and R (AC3, AC8) |
| `role.save`, `role.delete`, `workflow.save`, `workflow.delete`, `workflow.import`, `extension.install`, `extension.remove`, `extension.panel`, `framework.import`, `wfrun.start`, `wfrun.resume`, `wfrun.stage_done`, `WfRunDelete` | D | D | unchanged (the enum has no `serde(rename)` on it, `msg.rs:170-171`, so its wire name is the variant's, not `wfrun.delete`) |
| `note.list`, `note.add`, `note.update`, `note.delete`, `host.load`, `eval.stats` | D | D | unchanged |
| `api.token_create`, `api.token_list`, `api.token_revoke`, `api.request_list`, `api.request_get`, `api.request_approve`, `api.request_reject` | D | D | unchanged |
| `phone.status`, `phone.pair`, `phone.enable`, `phone.profile_get`, `phone.profile_set`, `phone.revoke`, `phone_web.status`, `phone_web.enable`, `phone_web.pair`, `phone_web.set`, `phone_web.revoke`, `phone_web.unlock` | D | D | unchanged |
| `monitor.list`, `monitor.save`, `monitor.delete`, `monitor.run`, `monitor.secret_set`, `monitor.rule_approve`, `monitor.test`, `monitor.webhook_secret` | D | D | unchanged |
| `review.read`, `review.diff`, `review.pr_create` | D | D | unchanged |
| `sandbox.get`, `sandbox.set`, `secrets.store` | D | D | unchanged |
| `desktop.keys`, `desktop.key_accept`, `desktop.key_remove` | D | D | unchanged |

**What the protocol says today.** `PROTO = 1` ("a change of meaning of a command or a removed field raises it; an added optional field does not", `msg.rs:9-10`). `Hello` is `{ proto, token, client, version }` (`msg.rs:431-439`). A feature is announced by a string in `HelloOk.caps` (`server.rs:180-204`); a client that does not see the cap does not send the command (`client.rs:105` for `desktop.proof`). The Settings card "Sandbox và Desktop" already says, for a host without the proof cap, that the host trusts every connection that says it is the Desktop (`docs/desktop-identity-spec.md` section 9, "Giao diện").

**The fence and the environment.** A fenced run cannot read `host.json`, `host.db`, `host.sock` or the data folder (`sandbox.rs:33`, test `sandbox.rs:1041`). An unfenced run (sandbox off, a machine that cannot fence, `allowUnfenced`) can read `host.json` as any process of the user can: this is what A1.1 calls "the shortest way out". `IKETERM_HOST_DIR` is in the environment of Claude and so of the Bash a run starts; `docs/p2-runtime-adapter-spec.md:157` records it as a path only, because `host.json` is readable by every process of the user anyway.

**Not checked.** The ticket text (the architect had no shell either on 2026-12-11; the EM compares the ticket map above with `node scripts/linear.mjs show IKE-277`). `docs/p2-runtime-adapter-spec.md` section 12 in full. What the orchestrator does when a run goes Idle (whether a forged phase can move a Plan step on). How `hello`'s `sessions` is used by an older Desktop beyond `ensure_host` (`client.rs:240`). The Windows named pipe's access rights (A1.4, a separate finding). A real interactive haiku run. Checked by the architect: the lists (table above); a refused `spawn` reaches the page as the host's English message through `failed` (`pty_host.rs:72-83`, `:453`); `session.spawned` logs `argv0` and `cwd`, never the environment (`session.rs:132`); `Server::broadcast` sends only `Host { Stopping }` (`lifecycle.rs:183`).

## 3. Behaviour

**Three roles, and the host decides which one a connection has.** A connection has exactly one role, fixed by what it showed in its `hello` and, for the Desktop, by the proof. The name a client says is never a role by itself.
- **Desktop (D):** a connection that proved a key the host accepted. Every command as today, except `runtime.event`, which only a hook sends (nothing but `adapter_hook.rs` sends it, and an older Desktop never does).
- **Hook (H(X)):** a connection whose `hello` showed the credential of execution X. It may send `runtime.event` with execution X, and nothing else. It is not given the nonce flow and cannot become a Desktop.
- **Read-only (R):** a connection that showed the host token and nothing else, whatever its `client` says, and a Desktop that has not proved a key or whose key waits. It may call the R rows of the table, and gets `Forbidden` for the rest.

**The hook credential.**
- The host makes one credential per interactive run when it starts the run, as unguessable as the host token (at least 128 bits from the operating system), different for every run, and different from the host token.
- It is given to the run's session in its environment, beside `IKETERM_HOST_DIR`. It is never in the arguments of `claude`, of the hook, or of anything else, and not in `--settings` (the hooks stay `"<iketerm>" --adapter-hook <execution> <event>`), not in a file.
- It is valid for that execution only, from the start of the run until the execution ends (succeeded, failed, cancelled, never started, or the host stops). After that, and after a restart of the host, the host does not accept it.
- The hook shows it in its `hello` instead of the host token. With it the hook program no longer opens `host.json`; it needs only the folder, to find the host's socket.
- The credential does not change who can read the run's own environment: a run's Bash, fenced or not, sees its own credential. What it buys is only the right to send `runtime.event` for that run. A fenced run cannot use it: `host.sock` is in `HOST_FILES` (`sandbox.rs:33`), so the fence stops the connection (`docs/frd/08-host.md` FR-H5 says the fence test asserts it). An unfenced run could already read `host.json`, so it gains nothing it did not have.

**Compatibility.** `PROTO` stays 1. `Hello` keeps its four fields. The cap `roles` (`CAP_ROLES`) in `HelloOk.caps` tells a client that the host enforces roles. A Desktop that does not see the cap behaves exactly as today and says so in Settings (decision 1). A host that does not list the cap enforces nothing, as today. A hook that finds no credential in its environment sends nothing and never reads `host.json` (decision 2).

## 4. Stories

- As an owner, when a program of mine that is not the Desktop connects to the host with the host token, I know it can look but not start a terminal, type into one, stop work or stop the host, so that an unfenced agent run cannot use the token to leave its fence.
- As an owner of a host on another machine, I know a Desktop that is waiting for acceptance cannot open a terminal there, so that a second Desktop cannot get a shell before an accepted one lets it in.
- As an owner who runs a fenced or unfenced interactive run, I know the hook of that run holds a credential good for that run alone, so that nothing it carries can stop the host, start a terminal, decide a gate or report on another run.
- As an owner who updates ikeTerm while an older host is still running, I find my Desktop still works with that host and is told it has no roles, so that nothing breaks on the day of the update.
- As the next developer who adds a command, I cannot add one without saying which role may call it, so that a new command is never open to every token holder by accident.

## 5. Acceptance criteria

**How the tests run.** Connection tests use a real host started in a temporary folder with a fake runtime and the fake session host the repo already has (`host/tests.rs`, `host/runtime/fake.rs`, `host/tasks/*_tests.rs`); a "connection" is a real socket connection, not a call of `Tasks` with a name string (the existing tests call `tasks.gate_decide(.., "hook")`, which does not prove what the server decides). Nothing touches a real `claude`, the real keychain or the user's data folder.

Roles and the denied commands
- AC1: every variant of `Command` has one entry in a list that says which roles may call it (D, H, R). Adding a variant with no entry fails to compile or fails a test. The list is the table of section 2 as final, after the PM's answers. Check: Rust test `every_command_has_a_role`; code review compares it with the table.
- AC2: a proven Desktop calls one command of every group in the table and gets the same answer as before: `spawn`, `write`, `resize`, `attach`, `detach`, `kill`, `list`, `events.tail`, `events.page`, `task.get`, `task.cancel`, `shutdown`, `gate.decide` (on a pending gate). It gets `Forbidden` for `runtime.event`, which is the hook's alone. Check: Rust test on a real connection that proved its key.
- AC3: a connection that holds only the host token (hello `client` of `desktop` with no proof, of `hook`, of an empty string and of `x`) gets `Forbidden` for every command whose "After" is D, one case per command, and nothing changes: no session exists afterwards, the host answers again, the log has no new line of the refused command, `list` is equal before and after. For `desktop-unproven` the message is the existing one that says to accept the Desktop in Settings (`server.rs:513-518`). Check: Rust test over the list of AC1, one assertion per command.
- AC4 (a read-only client cannot mutate): the same connection calls every R command and gets the data it got before H5, and after calling every command of every role, the host's tasks, gates, plans, runs, monitors, roles, workflows, keys and sessions are equal to before. Check: Rust test that counts them.
- AC5: a connection that said `desktop` and whose key waits for acceptance (a remote host, a second Desktop) gets the same refusals as AC3 and, once a proven Desktop accepts its key, its next command works with no reconnect, as today (`server.rs:257-261`), and its `task.watch` pushes carry `gate.push` from then on. The reverse holds too: once a proven Desktop removes a key (`desktop.key_remove`), a connection that proved that key loses D at the moment of the removal: it gets the R refusals from its next command, and its `task.watch` pushes and its attach output stop at its next event, with no reconnect and no command of its own in between. Check: Rust test, extending `the_first_key_is_accepted_a_later_one_waits_and_a_bad_proof_or_file_accepts_nobody`'s setup.

The hook credential
- AC6: starting an interactive run makes a credential for its execution: at least 128 bits, different from the host token, different for two runs started one after the other. Check: Rust test on two runs.
- AC7: a hook that shows the credential of X is accepted, and `runtime.event` for X changes the phase as before (`SessionStart`, `UserPromptSubmit`, `PermissionRequest`, `Stop` give Running, Running, Waiting, Idle). Check: the existing interactive-run tests, kept, run through a real connection.
- AC8: a connection with the credential of X gets `Forbidden` for every command but `runtime.event` (and `hello` once). One case per command of the list of AC1, among them `shutdown`, `spawn`, `write`, `kill`, `gate.decide`, `gate.push_edit`, `gate.push_retry`, `plan.decide`, `events.tail`, `list`, `task.get`, `task.cancel`. `desktop.prove` is refused with `Forbidden` too (the gate runs before it; an R connection without a nonce keeps today's `InvalidArgs`) and the connection stays H(X). Its `hello` answer has an empty `sessions` and `runtimes`. The host keeps running, no session appears. Check: Rust test over the list.
- AC9: the credential of X sending `runtime.event` with execution Y, for any Y that is not X (a running one, an ended one, one that does not exist) gets `Forbidden`; the phase of X and of Y are equal before and after. Check: Rust test with two running executions.
- AC10: after execution X ends (succeeded, failed, cancelled, `spawn` of its session failed, the host stopping), a new `hello` with X's credential is refused with `BadToken`, and a connection that was open already gets `Forbidden` on its next `runtime.event`. After a restart of the host, the credential of a run from before it is refused with `BadToken`. Check: Rust test per ending, and one test that restarts the host in the same folder.
- AC11: the host token is not a credential and a credential is not the host token. A `hello` with a credential as its `token` and `client` of `desktop` gets `BadToken` and no nonce. A `hello` with the host token and `client` of `hook` gets a connection that is read-only: its `runtime.event` is `Forbidden`. Check: Rust test.
- AC12: the credential is compared the way the host token is (constant time, `token_eq`). A wrong credential gets `BadToken` and the message does not say whether the execution exists. Check: Rust test on the error text for an existing and for a missing execution (same text).

What the hook can find
- AC13 (no host token for the hook): `adapter_hook::run` with a credential in its environment connects and posts with no `host.json` in the data folder (the file is absent in the test), and never opens it. Without a credential in the environment it ends with 0 and makes no connection, even when `host.json` is there (decision 2). Check: Rust test with a fake host that records the hello it got and a data folder with no `host.json` and one with a `host.json` that holds a canary token; the canary is never in any hello.
- AC14: the environment the host gives an interactive run's session holds the credential of its own execution and no other: not the host token, not another run's credential. Check: Rust test of `interactive::start` with two runs, comparing every value of `spawn.env` with the host token and with the two credentials.
- AC15 (never in a log, an event or an argument): the credential's value is not in: the arguments of `claude` and of the hook, `--settings` (and the file a Windows run spills its settings to), the log (`events/`, `host.log`), the host's answer to `hello`, `list`, `task.get` and every error text, a `BadToken` included. The host token's value is in none of the hook's `hello`s. Check: Rust test that starts a run, drives hooks, refuses a wrong credential, then searches the data folder and every answer for the values.
- AC16 (not on disk): no file under the data folder holds the credential after the run starts. Check: the same test, reading every file of the tree.
- AC16b (manual, macOS, one real interactive run with `--model claude-haiku-5-5`): the phase of the run moves in the Agents view as before (Running, then Idle), and `env` printed in that run's terminal, compared by a script that prints only counts, holds the run's credential once and the host token zero times. Check: phase QA round.
- AC16c (the credential survives the real launch): an interactive run started through the real `Host::spawn` and `Session::launch` (the allowlist and `env_clear` of `session.rs:82-87`, not a recording `SessionHost`) has `IKETERM_HOOK_CREDENTIAL` and `IKETERM_HOST_DIR` in the child's environment (the child prints `env` into a file of the test folder; the test compares and deletes it). A headless run has neither. No `list`, `hello`, log line or event holds any value of the session's environment. Check: Rust test. Plus one named real run, `claude --model claude-haiku-5-5`, interactive, where the host receives `SessionStart` and `Stop` through the credential (phase QA round, or the R2 engineer's local check, named in the closing comment).
- AC16d (nothing presets or inherits the credential): a `spawn.env`, an `execution.start` env or a grant's env that names `IKETERM_HOOK_CREDENTIAL` or `IKETERM_HOST_DIR` does not reach the session with its value: the host sets both last, with `insert`, after `pin_home`. A grant refuses any variable starting with `IKETERM_` (`grant.rs:111-115`). A host started from a process that has either variable (a `dev:relaunch` from inside a run) removes both from its own environment at start, so a plain terminal it opens does not carry them. Check: Rust tests (the request case, the grant case, the host-start case through `detach::host_command`).
- AC16e (a forged event changes the least): a second `SessionStart` for a run that has a `runtime_session` keeps the first id (a later `resume: last`, `tasks.rs:655`, continues the run's own conversation) and only sets Running; a phase equal to the last one writes no log line. Check: Rust test in `interactive.rs`.

Compatibility
- AC16f (an idle host is not stopped by a stranger's hello): a hello with the host token and another `proto` ends an idle host only when it has no session, no run, and no phone page, monitor or bot on (`server.rs:212-214` gets `&& !self.phone_running()`); a hello with a credential never does. Check: extend `a_host_of_another_protocol_with_nothing_to_run_ends_and_one_with_sessions_stays`.
- AC17: `PROTO` is still 1, and a `hello` of today's shape (and a `hello` answer of today's shape, from the Desktop's side) is accepted by the new code. Check: the existing `host_proto` tests; a test that feeds the `hello` bytes of today to the new host and the `hello` answer of an old host to the new client.
- AC18 (named, old Desktop against new host): `an_old_desktop_against_a_new_host_keeps_working`. A client written from the handshake every release since 0.0.15 makes (the last release is commit `02b2724`, "Release 0.0.18"; the repo has no tags): one connection, hello `desktop` with the token, `desktop.prove` right after, then every command on that same connection, with no knowledge of the new cap. Raw frames, not the new client with a step left out. It opens a terminal, writes, resizes, attaches, detaches, kills, reads the log, cancels a task, decides a gate and shuts the host down, all with the answers it had. Check: Rust test.
- AC19 (named, new Desktop against old host): `a_new_desktop_against_an_old_host_keeps_working`. A host whose `hello` lists no `roles` cap serves a new Desktop's terminal, task, gate and shutdown commands as before, and `desktop_status` reports `roles: false` (AC24). The old host is a scripted one over a pipe pair (`HostClient::over`) that answers a `HelloOk` of today and records the commands it gets; the real `Server` has no switch to act old. Check: Rust test.
- AC20: a hook of an older build (hello `hook` with the host token, as today) against a new host gets `Forbidden` on `runtime.event`, the host is unharmed, the hook ends with 0 and Claude is not held up. Check: Rust test with a client written like today's hook.
- AC21: a new hook with no credential in its environment (a run an older host started) ends with 0, makes no connection, and Claude is not held up; the run goes on and its phase is not reported until it ends (decision 2). This is the cost of decision 2 on the day of an update: a run an old host started keeps its last phase once the app binary on disk is the new one, since the hook runs that binary. Check: Rust test on `adapter_hook::run`.
- AC22: what does not use the socket is untouched. The phone page's PIN decision, the HTTP API, the Discord ask, reject and stop, the monitors and the webhooks give the same results; the SSH proxy carries a proven Desktop's `spawn` and `shutdown` and refuses a waiting Desktop's. Check: the existing suites `phone_web`, `api`, `phone_ops` and `monitors` and the `proxy` test, run unchanged and green; a Rust test for the proxy case on a connected pair; manual on a real ssh host in the phase QA round.
- AC23: nothing in the repository starts a terminal or stops a host with the token alone. `e2e-real/session.ts` `stopHost` no longer sends the token `shutdown` (it would be refused and every `reset()` would wait 20 s for the answer before the kill): it stops its host by the pid at once, with no key signing in the harness, and `reset()` still works. `src-tauri/tests/host_process.rs` (21 of its 24 tests use `dir()` with no key): the tests of a local folder make a Desktop key first, as `host/tests.rs` does (a `desktop_dir()`-style helper); the tests of a remote-host folder stay keyless, as its comment at lines 80-83 explains, and assert what a waiting Desktop gets; all pass. Check: a search of `e2e/`, `e2e-real/`, `scripts/`, `src-tauri/src` and `src-tauri/tests` for a `HostClient::connect`, `ensure_host` or raw hello that says `desktop`, is followed by `Spawn`, `Shutdown`, `Write` or `Kill`, and has no key, reviewed by `code-reviewer`; `cargo test --manifest-path src-tauri/Cargo.toml --test host_process`; one `e2e-real` spec started on its own.
- AC23c (no lock-out on update): a new host started over a data folder an older release left (its `desktops.json`, `desktop-keys/local.key`, `host.db`) accepts that Desktop as D at once. Restoring a backup of `~/.iketerm-dev` as the `e2e-real` harness does leaves the key and the list in step (both come from the same backup, or neither). Check: Rust test over a folder made the old way; a read of `e2e-real/session.ts`'s restore by QA; before the push, the Dev app (after a backup of `~/.iketerm-dev`, `secrets.json` included): open a terminal, type, run one tracked haiku task, quit the host.
- AC23b (a Desktop that cannot prove to its own host, decision 4): when this Desktop has no key, a broken key file (`Proof::Failed`) or a key the host's list does not hold, it connects as read-only and Settings says so in Vietnamese: the cause, and how to recover: stop the host (its pid), remove `desktops.json` from the data folder, and for a broken key also `desktop-keys/local.key` (a damaged key is never replaced, `proof.rs:122`), then open ikeTerm again. The host is stopped by the user, as `docs/desktop-identity-spec.md` section 9 says; there is no reset button. It does not send `shutdown` in a loop, and it does not start a second host: `ensure_host` returns the read-only client for any host with `runtime` (`client.rs:240`), and the cause reaches the page through `desktop_status` (`state`, `hostPid`, `resetFiles`), not through an error of `ensure_host`. Check: Rust test on `ensure_host` with a broken key and with a key not in the list (the host stays, the client's proof is `Failed` or `Waiting`, `desktop_status` lists the files); e2e for the text.

Texts and docs
- AC24: Settings › Agent, the card "Sandbox và Desktop", says in Vietnamese through `tr(...)` (English in `src/lib/en.ts`) when the host has no roles (`roles: false` and a state other than `trusted`), with what to do: the old host ends by itself only after 10 minutes with no connection, no session, no run, no phone page and no monitor (`lifecycle.rs:171`, `server.rs:106-109`), and never when it was started `--resident`; a connected ikeTerm keeps it alive. So the text says: stop its terminals and runs, then either quit ikeTerm and open it again after that time, or stop the host (pid `hostPid`) and open ikeTerm again; wording the frontend's. A refused terminal (`spawn`, `write`, `resize`, `attach`, `kill`) on a host where this Desktop is not proven says, from the Rust side through `crate::lang::tr` (as `failed`'s protocol message does), the text of section 8.6, not the host's English text, not "Forbidden" and not "Internal". Check: e2e for both texts (the second through the mock's refusal); Rust test of the mapping; `npx tsc --noEmit`.
- AC25: the docs say what the code does: `docs/frd/08-host.md` has the roles and the hook credential (through the flow page and `node scripts/frd.mjs --check`), and the line of `docs/desktop-identity-spec.md` section 9 that says an unproven Desktop "still does terminals" is corrected. Check: `node scripts/frd.mjs --check`; review.

## 6. Out of scope

- **Anything about a process of this machine that is not fenced.** An unfenced run, a Terminal tab, any program of the user still reads the data folder: `host.json`, and also `desktop-keys/local.key` (mode 600, same user), with which it can prove itself as this machine's Desktop and get D. So on the Desktop's own machine H5 does not stop an unfenced process; it stops what holds only the token or a credential (a hook child, a copied `host.json`), a process on an SSH host (where the Desktop's key is not), and a waiting Desktop. The fence (H2, which denies `desktop-keys` and `host.json`) and `onlyFenced` (IKE-227) are what keep a run from reading them. Moving the key out of an unfenced process's reach is a separate finding.
- **The run's own phase, in an unfenced run.** An unfenced run's Bash can read its own credential (and `host.json`) and connect, so it can send false `Running`, `Waiting` or `Idle` events for itself (A1.2's "confusion of status", now limited to its own execution; a fenced run cannot connect at all). Not stopped here. Delivering the credential in a file the fence denies would not stop it either, since an unfenced run reads that file too.
- **First-come acceptance of the first Desktop key (A1.3)** and the Windows pipe's rights (A1.4): other findings, other tickets.
- **`hello`'s `sessions`** with `argv` and `cwd`, given to any token holder (decision 5, the EM's default, not the PM's word): a separate ticket. The gates pushed by `task.watch` are in scope (8.2).
- **`iketerm-host --adapter-hook`.** The host binary for other machines does not dispatch the hook flag (`host_cli`, `lib.rs:69-105`; only the app's `cli` does, `lib.rs:118`), so an interactive run on an SSH host never reports its phase, before H5 and after. A separate ticket.
- **An audit line for each refusal.** Refusals are answered, not logged, as `desktop_only` does today.
- **Splitting the Desktop role** (a role that may decide gates and not start terminals, a per-feature token). One Desktop role.
- **A new transport or a change of the wire format.** `PROTO` stays 1; the command names, the frame format and the nonce flow are unchanged.
- **Changing the other clients' own authentication** (phone PIN, API tokens, Discord pairing).
- **Tools that read or stop the host from outside ikeTerm** (a user's own script that sends `shutdown` with the token): they need the Desktop key after H5. Not supported, not provided.

## 7. Decisions (PM, 2026-12-11)

1. **A new Desktop against an old host without roles** keeps working, and Settings warns that the host has no roles (option a).
2. **A run opened by an old host** (its hook finds no credential of its own): the hook is silent. The hook never reads the full host token any more, whatever host it talks to (option a).
3. **A token-only connection** (no Desktop proof) is read-only: `spawn`, `write`, `resize`, `attach`, `kill`, `shutdown`, every cancel, the log reads and `task.get` all need the proof, wider than the ticket (option a). The architect applied the same rule to the by-id reads and to the three lists that carry user text or a header value (`gate.list`, `role.list`, `extension.list`, section 2).
4. **A Desktop that lost or damaged its key** and cannot prove itself: the app says the cause and how to recover. No reset button, no new command (option a).
5. **The EM's default, not the PM's word:** `hello.sessions` with `argv` and `cwd` for every token holder stays as it is; a separate ticket.

The questions as they were asked, kept for the record:

Facts for question 4. Today a Desktop that cannot prove itself to its own host (no key file, a broken one, or a key `desktops.json` does not hold) still opens terminals and can send `shutdown`, because those commands need only the token. After H5 it can do neither. The recovery `docs/desktop-identity-spec.md` section 9 gives ("stop the host and delete the list") already asks the user to stop the host, but today the app could do that step. `ensure_host` also sends `shutdown` to an older host that has no runtimes (`client.rs:241-242`); with no proof that is refused and the host stays.

1. **Host cũ chưa có vai (không có cap mới) mà Desktop mới nối vào:** (a) vẫn chạy như hôm nay và Cài đặt hiện cảnh báo "host này chưa phân vai", **khuyến nghị**, vì host giữ session của người dùng qua lần cập nhật; (b) từ chối nối, bắt người dùng tự tắt host; (c) như (a), thêm nút "Khởi động lại host" khi host không có session.
2. **Lần chạy tương tác do host cũ mở (hook không có credential):** (a) hook im lặng, trạng thái Running/Waiting/Idle của lần chạy đó không cập nhật cho đến khi nó kết thúc, **khuyến nghị**, vì giữ yêu cầu "hook không tìm thấy token đầy đủ"; (b) hook vẫn đọc `host.json`, chỉ khi host đó không có cap vai.
3. **Kết nối chỉ có token (không phải Desktop đã chứng minh):** (a) **khuyến nghị:** `spawn`, `write`, `resize`, `attach`, `kill`, `shutdown`, các lệnh hủy, đọc nhật ký và `task.get` đều cần Desktop đã chứng minh; chỉ còn danh sách và theo dõi sự kiện. Hệ quả: Desktop đang chờ được nhận trên host từ xa không dùng được terminal ở đó cho đến khi được nhận (trước đây vẫn dùng được); (b) chỉ `spawn`, `shutdown` và quyết định cổng như ticket ghi, `write`, `kill`, `attach` và đọc nhật ký để mở. (b) chừa lỗ hổng: gõ vào một terminal có sẵn vẫn chạy được lệnh.
4. **Desktop mất khóa hoặc khóa hỏng (không chứng minh được với chính host của máy này), sau H5 không còn tự tắt host được:** (a) Desktop nói rõ nguyên nhân và hướng dẫn tự khôi phục (pid của host, tệp cần xóa), **khuyến nghị**, vì khớp cách khôi phục đã có và không thêm cửa mới; (b) thêm nút "Đặt lại khóa Desktop" trong app cho host của máy này, tự chứng minh bằng quyền ghi vào thư mục dữ liệu (cùng mức tin như "ai nối trước được nhận", A1.3); (c) thêm lệnh `iketerm-host` chạy từ terminal để dừng host và xóa danh sách khóa.
5. **`hello` trả `sessions` kèm `argv` và `cwd` cho mọi kết nối có token, kể cả chưa chứng minh:** (a) để nguyên, ghi là tồn dư và mở vé riêng, **khuyến nghị**, vì Desktop cũ đọc danh sách session từ `hello` và cắt đi sẽ làm nó không tìm lại được tab; (b) cắt `argv` và `cwd` khỏi `hello` cho kết nối chưa chứng minh, Desktop mới gọi `list` sau khi chứng minh; Desktop cũ mất việc tìm lại tab của session đang chạy.

## 8. Design (solution architect, 2026-12-11)

### 8.1 Roles on a connection

One role per connection, decided by the host from what the connection showed, never from the `client` string alone.

| Role | How a connection gets it | May call |
| ---- | ------------------------ | -------- |
| D | `hello` with the host token and `client` `desktop`, then `desktop.prove` with a key `desktops.json` accepts (now, or later: `server.rs:257-261` stays) | every D and R row of section 2 |
| H(X) | `hello` with `client` `hook` and, as `token`, the live credential of execution X | `runtime.event` with `execution == X`, nothing else |
| R | `hello` with the host token and anything else: any `client`, a `desktop` that did not prove, proved a waiting key or failed its proof | the R rows of section 2 |

How every client connects after H5 (the "who connects" table of section 2 stays true; this is the summary):
- Desktop on this machine: local socket or pipe, token from `host.json`, proves with `desktop-keys/local.key`: D.
- Desktop on an SSH host: `iketerm-host proxy`, which puts the host token in the hello, then proves with the key kept for that host: D once accepted, R while waiting.
- `ensure_host` and `wait_gone`: the same connection as the Desktop; `wait_gone` only needs the hello. `ensure_host`'s `shutdown` of a host from before runtimes is that old host's own rule (it has no roles).
- Hook of an interactive run: the credential, H(X).
- Phone page (PIN), HTTP API tokens, Discord bot, monitors and webhooks: in the host process, never on the socket. Untouched.
- `e2e-real` harness: R after H5; it stops its host by the pid.
- Any other process of the user that read `host.json`: R.

### 8.2 The command gate

- A new file `src-tauri/src/host/roles.rs` holds `pub enum Need { Desktop, Hook, Read }` and `pub fn need(cmd: &Command) -> Need`, one exhaustive `match` with no `_` arm: a new `Command` variant does not compile until it has a row (AC1). `Hello` and `DesktopProve` have rows too (`Read`); their own handling in `serve` is unchanged.
- `serve` keeps, for the connection, `name` as today plus `hook: Option<(String /* execution */, String /* credential */)>`, `proven_key: Option<String>` (the public key it proved, set where `name` becomes `desktop`, `server.rs:251` and `:259`) and `proven: Arc<AtomicBool>` (shared with the connection's watch thread). The role is: `hook` set: H; `name == desktop`: D; else R.
- **A removed key loses D at once.** `Server` gets `keys_gen: AtomicU64`, bumped by `desktops_change` (accept and remove). Before each command, when the generation differs from the one the connection last saw, the gate reloads `desktops.json`: a `proven_key` no longer accepted sets `name` back to `desktop-unproven` and `proven` to false (AC5).
- **Pushes follow their pull twin.** The `task.watch` thread reads `proven` for every event and sends a `TaskEvent` whose `gate` has `push: None` when it is false. `Host { Stopping }` (`broadcast`) carries nothing. Attach output exists only for D.
- **A hook connection accepts only `runtime.event`.** `need` marks `Hello` and `DesktopProve` `Read`; the gate refuses H everything but `runtime.event`, the R rows included.
- The check runs once, in `serve`'s read loop, for every request after the `hello`, before the `DesktopProve` arm and before `dispatch`, after the existing "accepted while waiting" promotion. Several `dispatch` arms answer from a thread and `return` early, so the check must be there and must write its own refusal; the rewrite at `server.rs:513-518` stays for the `Forbidden`s the `Tasks` functions give.
- A refusal is `ErrorCode::Forbidden` with: for `desktop-unproven`, the existing text ("this Desktop is not accepted by this host yet: accept it in Settings › Agent of a Desktop the host knows"); for H, "a hook reports only the run it belongs to"; for any other R, "this needs a proven Desktop". Nothing is logged for a refusal.
- `runtime.event` from H(X): refused with `Forbidden` (the H text) when `a.execution != X` or when the credential is no longer live (`Tasks::hook_owner(credential) != Some(X)`), checked on every event and before `Tasks::runtime_event`, so a missing, an ended and another live execution answer alike (AC9, AC10, AC12).
- The `desktop_only` checks inside `Tasks` stay as they are: the gate is a second wall, not a replacement.

### 8.3 The hook credential

- **Made:** in `interactive::start` (`interactive.rs:255`), before the `Run` is put in `adapter.runs` (`:321`): `crate::host_proto::auth::new_token()` (16 bytes from the operating system, 32 hex characters), only when the run has a data folder and a fence state, the same condition that sets `IKETERM_HOST_DIR` (`:280`).
- **Kept:** as a field `credential: String` of `Run`, in memory only. Its life is the `Runs` entry: removed when the session ends (`:346`), when `spawn` fails (`:323`), and gone with the host process. So the credential is dead when the execution ends, and after a restart (AC10).
- **Given:** `spawn.env` gets `IKETERM_HOOK_CREDENTIAL` (constant `HOOK_CREDENTIAL_ENV` beside `HOST_DIR_ENV`, `interactive.rs:20`), set with `insert` after `pin_home` (`interactive.rs:282`), never `entry().or_insert` (the request's env is in `spawn.env` already, `tasks.rs:711`, and must not choose the value); `IKETERM_HOST_DIR` is moved to the same place. `Session::launch` applies `spawn.env` after the allowlist and `env_clear` (`session.rs:82-96`), so the name passes; AC16c proves it through the real path. A grant refuses any `IKETERM_` variable (`grant.rs:111-115`).
- **Not inherited:** the host removes `IKETERM_HOOK_CREDENTIAL` and `IKETERM_HOST_DIR` from its own environment when it starts (`detach::host_command` sets `env_remove` on both, `detach.rs:12`; `run_cli` removes them too for `iketerm-host run`), so a host started from inside a run passes neither to a plain terminal.
- **Forged events** (unfenced run, its own execution): `Runs::hook` turns a second `SessionStart` into Running only and keeps the first `runtime_session` (AC16e); an unchanged phase is not logged (`Run::phase` already skips it for `State`). It is never in `argv`, `--settings`, the Windows settings file, the log (`session.spawned` logs `argv0` and `cwd` only) or `SessionInfo`. Claude passes its environment to the hooks it starts, so the hook gets it; so does the run's Bash (section 3, accepted).
- **Looked up:** `RuntimeAdapter::hook_owner(&self, credential: &str) -> Option<String>` (default `None`), implemented by the Claude adapter over its `Runs` with `token_eq` on each entry (no map keyed by the secret); `Registry::hook_owner` asks each adapter; `Tasks::hook_owner` asks the registry.
- **Hello of a hook** (`serve`): when `token_eq(hello.token, host token)` fails and `hello.client == "hook"` and `Tasks::hook_owner(&hello.token)` is `Some(X)`, the connection is H(X): `proto` is checked as for any hello, the answer has `caps` as for anyone, `sessions` and `runtimes` empty, no nonce. Every other failure is today's `BadToken` with today's text, the same whether or not an execution exists (AC12). The `ProtoMismatch` side effect (`server.rs:212-214`, an idle host ends) stays only for a hello that showed the host token, and only when `!self.phone_running()` too (AC16f).
- **The hook program** (`adapter_hook.rs`): reads `IKETERM_HOOK_CREDENTIAL`; absent or empty: ends with 0 at once, no connection, `host.json` never opened (decision 2). Present: reads stdin as today and connects with a new `HostClient::connect_hook(dir: &Path, credential: &str, answer_within: Duration) -> Result<HostClient, ClientError>`, which opens the socket of `dir` (`transport::connect`) and sends `hello { proto: PROTO, token: credential, client: "hook", version }` through `HostClient::over`, without reading `host.json`. `HostClient::connect_as` is no longer used by the hook.
- **A fenced run** cannot reach `host.sock` or `host.json` (`HOST_FILES`, `sandbox.rs:33`), so it can neither read the host token nor use its own credential. The hook runs outside the fence.

### 8.4 Protocol and caps

- `PROTO` stays 1, `Hello` and `HelloOk` keep their fields. New constants in `host_proto/msg.rs`: `CAP_ROLES = "roles"` (listed by every new host, always, after `CAP_SECRETS`) and `CLIENT_HOOK = "hook"`.
- A new Desktop reads the cap only to report it (`DesktopStatus.roles`); it sends the same commands to any host. Every release since 0.0.15 (IKE-203) proves right after `hello` on its one host connection, which carries terminals, tasks, the event pump and Settings, and on each remote host's client; there is no second token-only client. So an old Desktop with an accepted key is D on a new host and loses nothing (AC18); it loses terminals only when its key is missing, damaged or not accepted, the case of decision 4.
- Old hook (host token, `client` `hook`) on a new host: R, its `runtime.event` refused, it ends with 0 (AC20). New hook on an old host: it has no credential, so it is silent (AC21).

### 8.5 Migration: hosts running during an update

- The app is updated while its host runs: the new Desktop joins the old host (it has `runtime`, `client.rs:240`), works as before, and Settings shows the "no roles" warning until that host ends. A host ends by itself after 10 minutes with no connection, session, run, phone page or monitor (`lifecycle.rs:171`), never when `--resident`; a connected Desktop keeps it alive, so the warning tells the user to quit ikeTerm for that time or to stop the host by its pid (AC24). The next `ensure_host` starts a new host with roles.
- Interactive runs of the old host keep running; once the binary on disk is new their hooks are silent and their phase stays where it was until they end (decision 2's cost).
- A new host and a Desktop that cannot prove to it (no key, broken key, key not listed): read-only, the cause in Settings (8.6). Nothing stops or replaces the host by itself.
- No store step, no file format change: `host.json`, `desktops.json` and `host.db` are as before.

### 8.6 Desktop side: status and texts (contract)

`desktop_status` (Tauri command, `pty_host.rs:1413`, unchanged arguments `hostId?: string`) returns, in addition to today's fields:

```rust
pub struct DesktopStatus {
    state: &'static str,            // unchanged: accepted | waiting | failed | nokey | trusted
    message: Option<String>,        // unchanged
    keys: Vec<DesktopKeyInfo>,      // unchanged
    me: Option<String>,             // unchanged
    roles: bool,                    // the host's hello lists CAP_ROLES
    host_pid: Option<u32>,          // hello.pid, for the host of this machine only; None for an SSH host
    reset_files: Vec<String>,       // absolute paths; empty unless host of this machine and state is waiting, failed or nokey:
                                    //   <data>/desktops.json, and for failed also <data>/desktop-keys/local.key
}
```

```ts
export type DesktopStatus = {
  state: "accepted" | "waiting" | "failed" | "nokey" | "trusted";
  message?: string | null;
  keys: { publicKey: string; label: string; accepted: boolean; addedAt: string }[];
  me?: string | null;
  /** The host enforces roles (cap `roles`). Absent: a Desktop from before H5 never sends it. */
  roles?: boolean;
  hostPid?: number | null;
  resetFiles?: string[];
};
```

A refused terminal command: `pty_host`'s `spawn`, `attach`, `write`, `resize` and `kill` map `ClientError::Failed` with `ErrorCode::Forbidden`, when this connection's proof is not `Accepted`, to exactly:
`tr("Desktop này chưa được host nhận: xem Cài đặt › Agent, mục Desktop được nhận.", "This Desktop is not accepted by the host yet: see Settings › Agent, Accepted Desktops.")`. Every other error goes through `failed` as today.

Settings (frontend, `SandboxGuard.tsx`): `roles === false` and `state !== "trusted"`: the "no roles" text of AC24. `resetFiles` not empty: after the existing cause text of `unaccepted`, the recovery: stop the host (pid `hostPid`) when nothing runs on it, remove each file of `resetFiles`, open ikeTerm again. Wording the frontend's, through `tr`, English in `src/lib/en.ts`.

### 8.7 Platforms

- macOS and Linux: the hook finds `host.sock` in `IKETERM_HOST_DIR`; the fence (Seatbelt, bubblewrap) denies it to a fenced run, not to the hook, which Claude starts outside its sandbox.
- Windows: the hook is `"<ikeTerm.exe>" --adapter-hook <execution> <event>`, run by Claude through its shell; it inherits Claude's environment, which ConPTY took from `spawn.env`. The pipe name is derived from the data folder (`transport.rs`), so the hook needs no `host.json`. Windows has no fence, so every run there can read `host.json`, its own credential and `desktop-keys/local.key`, and so can prove itself as the Desktop and get D. On Windows H5 stops only what holds the token or a credential and nothing else (a hook child, a process on another machine); it does not stop a run. Settings already says Windows runs are not fenced (`unfenced`, `SandboxGuard.tsx:75`). The interactive settings file (`settings_path`, `interactive.rs:307`) holds the hooks without the credential (AC15).
- No `cfg(target_os)` branch is added. The credential is hex, safe in every environment and shell.

### 8.8 Residuals and what security-reviewer looks at

Security review: **yes**, on both Rust tasks. The design review of 2026-12-11 found no blocker; its findings 1 to 8 are in 8.2, 8.3, 8.7 and AC5, AC16c to AC16f, AC23. Points to check on the code:
- The proven flag and the key generation: a removed key loses D before its next command and its next push.
- The gate: one place, exhaustive, before every early `return` of `dispatch`; `runtime.event` X-match and liveness on every event.
- The hello: host token first, then the credential only with `client` `hook`; constant time; one `BadToken` text; no nonce and no `sessions` for H; the `ProtoMismatch` shutdown only for the host token.
- The credential: 128 bits from the operating system, per run, in memory only, removed on every ending; never in `argv`, settings, log, event, answer or error; the env name passes the allowlist only because it is set in `spawn.env`.
- The hook never opens `host.json` (AC13 canary).

Residuals, recorded, not fixed here:
1. `hello.sessions` (`argv`, `cwd`) to any token holder: a separate ticket (decision 5, the EM's default).
2. A token holder whose `hello` has another `proto` still ends a host with no session, no run, no phone page, no monitor and no bot (`server.rs:212-214` with AC16f): the update path between protocols, which loses nothing.
3. On the Desktop's own machine an unfenced process of the user reads `desktop-keys/local.key` and proves as D, and reads `host.db` and `events/` directly (section 6). H5's wall holds against the hook, a copied token, a process on an SSH host and a waiting Desktop, not against an unfenced local process. Flagged to security-reviewer; the key's place is a separate finding.
6. An empty key list accepts the first proof (`server.rs:241-245`, A1.3). `ensure_host` registers this Desktop first only when its key loads (`client.rs:255`). The recovery of decision 4 removes `desktops.json` and, for a broken key, the key; the app makes a new key at its start (`pty_host.rs:1096`) before `ensure_host` registers it, so the window is the same as A1.3's.
4. An unfenced run can forge its own run's phase (section 6).
5. `iketerm-host` has no `--adapter-hook` (section 6).

## 9. Task split

Order: R1 and F1 and Q1 start together; R2 after R1 (same crate, so one engineer's build at a time); E1 last. Every file has one owner. R1 and R2 land in **one commit**: R1 alone makes the hook send a credential that no server accepts, so phases stop being reported.

**Server tests with a hook (R2).** No test drives an interactive run through a real `Server` today. R2 builds one in `host/tests.rs`: `Tasks::with_registry` with a registry holding `ClaudeAdapter::with_launcher(..)` (`claude.rs:73`) `.with_sessions(<a recording SessionHost>, Some(dir), Some(exe))` (`claude.rs:78`), `Server::new` on it, a real socket. The test reads the credential from the `spawn.env` its `SessionHost` recorded. No test accessor and no switch in production code.

**R1, rust-engineer, critical, security flag yes. The hook credential.**
- Files: `src-tauri/src/host_proto/msg.rs` (`CAP_ROLES`, `CLIENT_HOOK`), `src-tauri/src/host/runtime/claude/interactive.rs` (with its tests), `src-tauri/src/host/runtime/mod.rs`, `src-tauri/src/host/runtime/claude.rs`, `src-tauri/src/host/tasks.rs` (only `hook_owner`), `src-tauri/src/host/grant.rs` (the `IKETERM_` refusal and its test), `src-tauri/src/host/detach.rs` and `src-tauri/src/lib.rs` (`host_cli`: both variables removed at host start), `src-tauri/src/host/client.rs` (`connect_hook`), `src-tauri/src/adapter_hook.rs`.
- Do: 8.3 except the hello in `serve`; the two constants of 8.4. `Tasks::hook_owner(&self, credential: &str) -> Option<String>`, `HostClient::connect_hook` as in 8.3, `HOOK_CREDENTIAL_ENV = "IKETERM_HOOK_CREDENTIAL"`; `insert` after `pin_home`; the first `runtime_session` kept.
- Covers: AC6, AC13, AC14, AC16 (unit part), AC16d, AC16e, AC21.
- Checks: `cargo test --manifest-path src-tauri/Cargo.toml --lib interactive`, `--lib adapter_hook`; clippy `--all-targets` and the host binary clippy.

**R2, rust-engineer, critical, security flag yes, after R1. Roles on the socket, the Desktop status and the tests.**
- Files: `src-tauri/src/host/roles.rs` (new), `src-tauri/src/host/mod.rs` (`mod roles`), `src-tauri/src/host/server.rs`, `src-tauri/src/host/tests.rs` (the caps list at `:1488` and the new tests), `src-tauri/src/host_proto/tests.rs`, `src-tauri/tests/host_process.rs` (local folders get a key, remote-host folders stay keyless, AC23), `src-tauri/src/pty_host.rs` (`DesktopStatus` fields, the terminal refusal text).
- Do: 8.1, 8.2 (proven flag, key generation, watch stripping, hook only `runtime.event`), the hello of 8.3 and its `phone_running` guard, 8.4, 8.6 Rust side. AC18 from raw frames of the 0.0.15+ handshake. AC16c through the real `Host::spawn`. AC23c over a folder made the old way. The named haiku run of AC16c before handing back.
- Covers: AC1 to AC5, AC7 to AC12, AC15, AC16, AC16c, AC16f, AC17 to AC20, AC22 (proxy case), AC23 (Rust part and the search), AC23b and AC23c (Rust part), AC24 (Rust text).
- Checks: `cargo test --manifest-path src-tauri/Cargo.toml --lib host::tests`, `--lib host_proto`, `--lib pty_host`, `--test host_process`; `cargo test --lib phone_web`, `api`, `phone_ops`, `monitors`, `proxy` unchanged (AC22); both clippy runs.

**F1, frontend-engineer, standard, no security flag. Settings texts.**
- Files: `src/components/SandboxGuard.tsx`, `src/lib/en.ts`.
- Do: the `DesktopStatus` type of 8.6; the "no roles" text in an element with `data-testid="desktop-no-roles"` (holds `hostPid` when there is one); the recovery text after `unaccepted`'s cause when `resetFiles` is not empty, in `data-testid="desktop-recover"`, holding the pid and every path of `resetFiles` in full, in both the Settings card and the warning above a run form (`SandboxGuard.tsx:128`). Missing fields (an older Rust side) show nothing new.
- Covers: AC24 (Settings text), AC23b (text).
- Checks: `npx tsc --noEmit`, prettier through `rtk proxy`, `npm run lint`.

**Q1, qa-engineer, standard.**
- Files: `e2e/mock.ts` (`desktop_status` variants with `roles: false`, and `state` `failed`/`nokey`/`waiting` with `hostPid` and `resetFiles`; a `pty_spawn` refusal with the 8.6 text), `e2e/host-roles.spec.ts` (new), `e2e-real/session.ts` (`stopHost`: drop the token `shutdown`, stop by the pid at once; check that the restore of `~/.iketerm-dev` keeps `desktops.json` and `desktop-keys/` in step, AC23c).
- Asserts: `desktop-no-roles` visible for `roles: false` with state `accepted`, absent for `trusted` and for `roles: true`; `desktop-recover` contains the pid and each `resetFiles` path for `failed` (two paths) and `nokey` (one), absent when `resetFiles` is empty; a refused `pty_spawn` shows exactly the 8.6 text.
- Covers: AC24 and AC23b (e2e), AC23 (harness).
- Checks: `npx playwright test e2e/host-roles.spec.ts --workers=1`; one `e2e-real` spec on its own. AC16b manual waits for the phase QA round.

**E1, EM, after R2 and F1.**
- Files: `docs/frd/08-host.md` and `docs/frd/10-remote.md` (the host FRDs have no flow page and are written by hand; every command stays named), `docs/design/acs.js` (the AC entries), `HANDOFF.md`, and the line of `docs/desktop-identity-spec.md` section 9 that says an unproven Desktop "still does terminals" (the EM owns that file's edit here).
- Also, before the push: the Dev-app check of AC23c (back up `~/.iketerm-dev`, `secrets.json` included; terminal, typing, one tracked haiku task, quit the host).
- Covers: AC25, AC23c (Dev app).
- Checks: `node scripts/frd.mjs --check`, `node --experimental-strip-types scripts/design.mjs --check`.

Then `code-reviewer` on the whole change and `security-reviewer` on R1 and R2 (8.8).
