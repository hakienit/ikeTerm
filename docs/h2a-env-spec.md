# H2a: an agent run gets an allowlisted environment (IKE-272)

Spec of 2026-12-10, written after the build. Part of the hardening track H of `docs/product-goal-v3-plan.md` section 4 (finding 4) and of `docs/product-goal-v3-security.md` (finding 4, baseline rule 6 "No ambient credentials"). The owner decided on 2026-12-10:

1. "applies to every run the host starts, including with the sandbox off and runs the Desktop starts by hand; terminal tabs keep the full environment";
2. a built-in list (section 3), always on Windows for the Windows names;
3. "one text box in Settings > Agent adds names (values come from the host's own environment)", with names that look like secrets refused;
4. "a run that needs a variable outside the list runs normally and the run list shows how many host variables were not passed, with their names (never values) in a tooltip".

## 1. Goal

A secret in the environment where the host was started (a cloud key, a token, `SSH_AUTH_SOCK`) never reaches an agent run or the commands it starts, whatever the fence (sandbox) allows. The user can add the few variables a project needs, and sees what a run was not given.

## 2. Today (before this step, and what the build changed)

- Before: `start_process` in `src-tauri/src/host/runtime/claude.rs` removed a few keys (`ANTHROPIC_API_KEY`, `CLAUDECODE`, `CLAUDE_CODE_ENTRYPOINT`) and kept the rest of the host's environment.
- Now: the process starts with `env_clear`, then the host's variables that `src-tauri/src/host/runtime/claude/envallow.rs` lets through, then `env_remove`, then what the request sets (`spec.env`: the Claude account folder, the macOS GitHub token from `gh_env`, request variables).
- The extra names are stored with the sandbox settings (`sandbox::load/set`, command `sandbox_set`, field `env_extra`). The box is in `src/components/SandboxGuard.tsx` ("Biến môi trường được truyền").
- The names left out are recorded per run: `RunEvent::EnvDropped`, column `executions.env_dropped` (new store step), `Execution.envDropped` in `src/lib/hostTasks.ts`, shown in `src/components/HostTasksView.tsx`.
- The phone bot's ask (`claude_once` in `host/tasks/phone.rs`) also uses `env_clear` and `clean_env` with an empty extra list.
- Found in review, since closed (section 7): an interactive run (`runtime/claude/interactive.rs`) starts through `sessions.spawn` and `Session::launch` in `host/session.rs`, which inherits the host's whole environment (it only removes and adds keys). The Desktop's own `claude` calls (`bot_ask` and the ask box in `src-tauri/src/claude.rs`) are not changed and inherit the Desktop's environment. See Q1 and Q2.
- Not checked: the remote-host path (`without_local` in `pty_host.rs` already sends no local environment).

## 3. Behaviour

**The built-in list** (a comment in `envallow.rs` holds the same list). A name is matched whole; on Windows, without regard to case.
- Basic: `PATH`, `HOME`, `USER`, `LOGNAME`, `SHELL`, `TMPDIR`, `LANG`, `TERM`, and the standard locale names (`LC_ALL`, `LC_COLLATE`, `LC_CTYPE`, `LC_MESSAGES`, `LC_MONETARY`, `LC_NUMERIC`, `LC_TIME` and the rest of the POSIX set), not any `LC_*`.
- Company network: `HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY`, `ALL_PROXY` (upper and lower case), `SSL_CERT_FILE`, `SSL_CERT_DIR`, `NODE_EXTRA_CA_CERTS`, and `ANTHROPIC_BASE_URL` (an address without a login; `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` stay out).
- Toolchain: `CARGO_HOME`, `RUSTUP_HOME`, `NVM_DIR`, `GOPATH`, `JAVA_HOME`, `VIRTUAL_ENV`.
- Windows, only on Windows: `SystemRoot`, `windir`, `SystemDrive`, `ComSpec`, `PATHEXT`, `USERPROFILE`, `USERNAME`, `HOMEDRIVE`, `HOMEPATH`, `APPDATA`, `LOCALAPPDATA`, `TEMP`, `TMP`, `ProgramData`, `ProgramFiles`, `ProgramFiles(x86)`, `CommonProgramFiles`, `NUMBER_OF_PROCESSORS`, `PROCESSOR_ARCHITECTURE`.

**The Settings list.** One name per line, at most 64 names, a name at most 128 characters. The value comes from the host's own environment; a host started from Finder or by autostart may not have it. The host refuses a name that:
- is not shaped like a variable name (a letter or `_`, then letters, digits, `_`, `(`, `)`);
- contains `TOKEN`, `SECRET`, `PASS`, `PWD`, `CREDENTIAL`, `APIKEY`, `API_KEY`, `PRIVATE`, `DSN`, `SESSION`, `COOKIE` or `AUTH`, ends with `_KEY`, or is `KEY` (not case-sensitive);
- starts with `AWS_`, `GH_`, `GITHUB_`, `GITLAB_`, `GOOGLE_`, `GCP_`, `AZURE_`, `ANTHROPIC_`, `OPENAI_`, `CLAUDE_`, `SSH_`, `GPG_`, `NPM_` or `DOCKER_`.

A refused save changes nothing. The saved file is read again at every run and a refused name in it is ignored, because the user can edit that file.

**The run list.** After a run starts, the host records the names (never the values) of its own variables that were not passed: sorted, no duplicates, at most 100 names, each cut at 64 characters. The run list shows "{n} biến môi trường của host không được truyền cho lần chạy này" with the names in a tooltip. Nothing is shown when no name was left out, and for a run from before this step. The event log keeps the count only.

**Behaviour changes the user will notice.**
- A host `GH_TOKEN`, `SSH_AUTH_SOCK`, `ANTHROPIC_*` (except `ANTHROPIC_BASE_URL`, and that only when it carries no login or query: `https://user:pw@host/` or `?key=` is left out and named in the dropped list) and a host `CLAUDE_CONFIG_DIR` no longer reach a run. The account a request chooses still sets `CLAUDE_CONFIG_DIR` for that run.
- macOS runs still get the user's GitHub token from `gh` (`gh_env`) until H2b (IKE-273).
- A proxy URL on the list may carry `user:password`: it is the account's own proxy login, accepted.
- The phone bot's ask gets only the built-in list, never the Settings list: it reads files and runs nothing.
- Sandbox on or off, a headless run gets the same environment. Terminal tabs keep the shell's own environment.
- Decided, not built (build defect against decision 1): an interactive run and the Desktop's in-app bot still inherit the full environment. Q1, Q2.

## 4. Stories

- As an owner, I can start the app from a shell that holds cloud keys, so that no agent run or command it starts can read them.
- As a developer behind a company proxy, I keep working because proxy and certificate variables pass.
- As a user with a custom tool variable, I add its name in Settings, so that runs receive it.
- As a user, I see how many host variables a run did not get, so that I can tell why a tool failed.

## 5. Acceptance criteria

- AC1 and AC2 (IKE-272): a headless run's process is started with `env_clear` plus the allowlist. A variable present in the host and not on the list is absent in the child; a variable set by the request is present; `PATH` is present. Check: `a_started_process_does_not_inherit_the_environment_of_the_host` in `runtime/claude/tests.rs`.
- AC3 (IKE-272, manual): a real run with `--model claude-haiku-5-5` on macOS finishes and answers, with the host started from a shell where `GH_TOKEN` is set. For the phase QA round.
- AC4 (IKE-272): the list is in this spec and in the header comments of `envallow.rs`.
- AC5: the built-in list above is exactly what passes: `envallow.rs` test `a_run_gets_the_built_in_list_and_none_of_the_host_credentials` (`GH_TOKEN`, `GITHUB_TOKEN`, `SSH_AUTH_SOCK`, `ANTHROPIC_API_KEY`, `AWS_SECRET_ACCESS_KEY` absent; `LC_ALL`, lower-case proxy names, `CARGO_HOME` present).
- AC6: names are matched whole, and without regard to case only on Windows; the Windows names pass only on Windows. Check: `windows_names_are_not_case_sensitive_and_the_windows_list_is_only_there`.
- AC7: `sandbox_set` refuses each of `MY_TOKEN`, `db_password`, `AWS_REGION`, `gh_host`, `SSH_AUTH_SOCK`, `DB_PASS`, `SENTRY_DSN`, `sk-ant-api03-abc` (not a name), `KEY`, `A B`, `A=B`, an empty name, and accepts `MY_PROXY_URL`, `PYTHONPATH`, `XDG_CONFIG_HOME`, `KEYBOARD`. Check: `the_settings_list_refuses_secret_looking_and_service_names_and_what_is_not_a_name`.
- AC8: a list of 65 names is refused and the saved list stays as it was. Check: the test in `sandbox.rs`.
- AC9: a name on the Settings list that the host has is given to the run; a secret-looking name written into the saved file is not. Check: `a_name_of_the_settings_list_is_given_unless_it_looks_like_a_secret`.
- AC10: the recorded dropped names hold no value, are at most 100, each at most 64 characters, and a name that is not UTF-8 does not panic the host. Check: `what_is_recorded_as_dropped_is_cut_and_never_fails_on_a_name_that_is_not_utf8`.
- AC11: `env_dropped` is absent for a run from before this step (no claim), holds the names for a new run, and an empty list is kept as "nothing was left out". Check: the store test in `host/store.rs`.
- AC12: the run list shows the count text, the names in the tooltip and the accessible name (`task-exec-<n>-env-dropped`) when a run has dropped names, and nothing when it has none. Check: e2e `Agents, Task: the Tasks of this machine and of a remote host…` and `src/lib/hostTasks.check.ts`.
- AC13: with the sandbox switched off the same environment is built: nothing in `start_process` or `envallow` reads the sandbox state (only the extras list from the same file). Check: reading; no separate test.
- AC14 (manual, macOS): a run still reaches GitHub with the `gh` token. Phase QA round.
- AC15: a terminal tab still shows the full environment (a session spawned without `allow_env` lists a variable not on the list). Check: `a_session_asked_for_the_allowed_environment_does_not_inherit_the_rest_of_the_hosts` (its first assertion).
- AC16: the phone bot's ask process has no variable outside the built-in list, and none from the Settings list. Check: `a_command_started_through_apply_does_not_inherit_the_rest_of_the_hosts_environment` (`claude_once`, the ask box and the Desktop bot all start through `envallow::apply`).
- AC17 (met, test `an_interactive_run_starts_from_the_allowed_environment_and_says_what_it_was_not_given` and `a_session_asked_for_the_allowed_environment_does_not_inherit_the_rest_of_the_hosts`): an interactive run's process has no variable outside the list. Check: Rust test on `interactive::start`.

## 6. Out of scope

- Reading files outside the project: H2c (IKE-274).
- Push and pull request as a gated host operation, and removing the `gh` token from runs: H2b (IKE-273).
- Terminal tabs started by hand, and the remote-host path (it already sends no local environment).
- Starts of `claude` that are not runs or answers: the version and login probes, and the plugin, marketplace and MCP commands of Settings › Integrations (`claude_base`, `claude_admin.rs`), which the user starts and which need the user's own environment; the terminal-mode record of a tab (`tasks.rs`, `allow_env: None`), which only the Desktop can start.
- A per-project or per-run list: one list per host.
- Removing a secret from a value that is allowed (a proxy password).

## 7. Decisions on the open questions (PM, 2026-12-10)

- **Interactive runs** (a run in a terminal session of the host): start from the same filtered environment (`Spawn.allow_env`). A terminal tab started by hand keeps the full environment. Built.
- **The Desktop's in-app bot (`bot_ask`) and the ask box**: the same built-in list, no Settings list (`claude_asking` in `src-tauri/src/claude.rs`). `ANTHROPIC_API_KEY` is kept only when the user chose to keep it. Built.
- **`ANTHROPIC_BASE_URL`**: added to the built-in list (an address, not a key). `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` stay out, and the `ANTHROPIC_` prefix stays refused for the Settings list. Built.
- **`XDG_*`**: not on the list. A user who needs them adds them in the Settings list.

## 8. Review follow-ups

- The Settings list is `Option` on the wire: a request without it keeps the saved list; a hand-edited name that `set` would refuse is not honoured and not given back.
- `LC_*` is the standard locale names only, not the prefix. The Windows list also has `ProgramW6432`, `CommonProgramFiles(x86)`, `PSModulePath`, `COMPUTERNAME`, `OS` and `CLAUDE_CODE_GIT_BASH_PATH` (a path; Claude Code on Windows needs Git Bash).
- A name for the Settings list must look like a variable name (letters, digits, `_`, `(`, `)`) and not contain TOKEN, SECRET, PASS, PWD, CREDENTIAL, APIKEY, API_KEY, PRIVATE, DSN, SESSION, COOKIE or AUTH, nor end with `_KEY`.
- `sandbox.set` in the event log records only how many names the Settings list has (a mistyped secret in the box must not reach the log). The saved name is refused when it starts like a pasted key (`GHP_`, `GHO_`, `GHS_`, `GHU_`, `GHR_`, `AKIA`, `ASIA`, `XOXB`, `XOXP`, `GLPAT`).
- `gh_env` (macOS) no longer looks at the host's own `GH_TOKEN` or `GIT_CONFIG_COUNT`: the `gh auth token` child itself starts from the allowed environment, so a host `GH_TOKEN` does not come back through it. H2b (IKE-273) removes `gh_env`.
- Decided by the PM (2026-12-10): `CLAUDE_CODE_GIT_BASH_PATH` stays on the Windows list, although the repository rule says the app removes `CLAUDE_CODE_*` when it starts `claude`: a Windows run needs it to find Git Bash. Unverified on Windows.
- Known limits: only the first 100 dropped names are recorded (the run list shows `100+`); an older Desktop that does not send the list keeps what is saved; the dropped names are readable by every client of the host through `TaskGet`.
