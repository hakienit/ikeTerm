# H2c: a fenced run reads only the project, its worktree, toolchains and its account folder (IKE-274)

Spec of 2026-12-10, written before the build; the PM answered its questions the same day (section 8), the design is in sections 9 to 12, and it was revised the same day after the security review of the design (blocking B1 to B3, major 1 to 5, minors; section 14) and after step 0 measured macOS (section 7; Linux not measured). Built and pushed in 838ca25; section 15 records what the build does where it differs from sections 3 and 9, and the status of each acceptance criterion. Part of the hardening track H of `docs/product-goal-v3-plan.md` (decision D2, finding 2 of section 4) and of `docs/product-goal-v3-security.md` (finding 2 = A2.2, baseline rules 3 "No self-approval", 4 "Deny by default", 6 "No ambient credentials"). H2a (`docs/h2a-env-spec.md`) cleared the environment; H2b (`docs/h2b-gated-push-spec.md`) removed the forge token and left, in its section 10, "`~/.git-credentials`, `hosts.yml`, `~/.npmrc` readable by a fenced run until H2c". No Claude Code documentation was fetched. Sandbox semantics are cited from the repo, from the macOS measurement of section 7 (Claude Code 2.1.337, srt 0.0.83), or marked as not measured.

## 1. Goal

A fenced run's Bash cannot read `~/.ssh`, `~/.aws`, shell profiles, the updater key, any account folder or any other file of the home folder that is not the project, the run's worktree or a toolchain, and a real build of the ikeTerm repo still passes. A run cannot widen the fence of a later run. The user can add a folder to the list in Settings. Where there is no fence (sandbox off, Windows), Claude's own Read and Edit tools still cannot open the named secrets; Bash can. Decision D2 (plan section 3): "reads only in project folder(s), the run's worktree, the toolchain locations and the account's config folder".

## 2. Today

- `settings(data)` (`src-tauri/src/host/runtime/claude/sandbox.rs:203`) builds `sandbox.filesystem.denyRead` from the data folder and, on macOS, `~/Library/Keychains` (`:236-240`); `allowRead` is the whole `claude-profiles` folder (`:252`, finding A8.4 of the security report: a run under account A reads account B); `denyWrite` is the data folder; `allowWrite` is `CACHES` (`:38`: `.npm/_cacache`, `.npm/_logs`, `.cargo/registry`, `.cargo/git`, `go/pkg/mod`, `.bun/install/cache`, `.cache`, `Library/Caches`, only those that exist). Nothing denies the rest of the home folder: that is finding 2.
- `settings(data)` takes no run folder (called at `runtime/claude.rs:775` headless and `claude/interactive.rs:157` interactive, which merges it with `into_argv`). Both runs get the same fence; a Terminal tab the user opens does not. In `interactive.rs` the call comes before the account folder is resolved (`:164-166`, `or_insert_with`). `into_argv` patches only the first `--settings` of the argv (`:286`).
- Home is read from the host process (`HOME`, else `USERPROFILE`, `:207`). The request's `env` is copied into a headless run's environment (`runtime/claude.rs:276-279`); a grant refuses `PATH` and `CLAUDE*` there, not `HOME` (`host/grant.rs:111-113`).
- Headless runs start with `--setting-sources user` (`runtime/claude.rs:185`): no project settings apply. Interactive runs do not: a project's `.claude/settings*.json`, its hooks and `.mcp.json` apply to them. Hooks and MCP servers run outside the sandbox (`sandbox.rs:7`). The user scope (`~/.claude/settings.json` or the account's `settings.json`) applies to every run.
- The sandbox is asked with `failIfUnavailable: false` (`:244`): where it cannot start, Claude Code runs Bash unfenced and only `missing()` (`:161`, found once, Linux looked at again a minute later) tells the host. `only_fenced` refuses a run only from `missing()`.
- `load` parses `sandbox.json` as one struct (`:52`): one field of a wrong type resets the whole file to the default (`onlyFenced` and the domain list included).
- The Read and Edit tools sit outside the sandbox (`sandbox.rs:4-5`); they get `permissions.deny` rules built by `rule_path` (`:266`). With the sandbox off the rules stay (`:233-235`). Windows has no sandbox: only the rules hold (IKE-227); the Windows rule form is untried with a real Claude (`:270-271`).
- Repo facts a home deny touches: worktrees live in `~/iketerm/workspaces/<repo>/<task>` (`src-tauri/src/config.rs:197-200`; `iketerm-dev` for a debug build), outside the repo, so a linked worktree reads and writes the repo's common `.git`; a Task records its `repo` (`host/tasks.rs`, `NewTask.repo`); `git::hardened::repo_dirs` (`src-tauri/src/git/hardened.rs:263`) finds a folder's common git folder by reading `<folder>/.git` and `commondir`, files a run can write; the host data folder is `~/.iketerm` or `~/.iketerm-dev`; a profile (`claude-profiles/<id>/home`) shares `projects`, `skills`, `hooks`, `plugins`, `shell-snapshots` and more as symlinks into `~/.claude` (`src-tauri/src/accounts.rs:28-34`); the updater key defaults to `~/.tauri/iketerm.key` (`scripts/release.sh:14`); `PATH` of a run is the user's login PATH (`claude.rs:269`) and holds folders under home (`~/.cargo/bin`, `~/.nvm/...`).
- Citable semantics: `allowRead` reopens a path inside a `denyRead` region (`sandbox.rs:252` and `docs/desktop-identity-spec.md:91`, "only `allowRead` can"); on Linux a read-denied folder is an empty, writable tmpfs, so exit codes cannot prove a denial (comment in the test at `sandbox.rs:540`); the sandbox is Seatbelt on macOS and bubblewrap (+ socat, seccomp) on Linux (`desktop-identity-spec.md:27-34`, docs read 2026-12-07).
- CI runs the `srt` test by name (`.github/workflows/ci.yml:65,69`).
- `git/hardened.rs` (H2b) has no sandbox code: the host's push runs in the host process with the host's own HOME, so this step does not touch it.

## 3. Behaviour

**Two layers.** Layer A (Bash, only where a sandbox exists: macOS, Linux with bubblewrap) is deny-by-default for the home folder. Layer B (a named secret list) is added to the same `denyRead` and, on every OS and with the sandbox on or off, to the Read and Edit tools' deny rules. The Read tool is not fenced by layer A (decision 5): it gets only layer B. A third part, the scope guard, keeps a run from writing what widens a later run's fence.

**Home.** The home folder is the host process's own, canonical: `HOME`, else `USERPROFILE`; on Windows `USERPROFILE` first (an MSYS `HOME` like `/c/Users/a` is no Windows path). Before the fence is built, every run's environment is pinned (`pin_home`): the request's `HOME`, `USERPROFILE`, `HOMEDRIVE`, `HOMEPATH` and `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `XDG_CACHE_HOME`, `XDG_STATE_HOME` are removed and the host's own home values are set last, so a request's `env_remove` cannot take them away either. A grant refuses the same names in its `env`. With no home, every run is refused, fenced or not, on every OS (no layer B can be built). A home or a run folder that is not valid UTF-8 refuses a fenced run (the lists are text).

**Layer A.** `denyRead` gains the home folder. `allowRead` becomes the entries below. Every entry, from every source, is made canonical and passes the folder check (below) on that real path; **an entry that fails refuses the fenced run** with a message naming the entry and the reason, never a silent drop. An entry that does not exist is not added (nothing to read).
1. the run's working folder (the Task's worktree or the project folder);
2. for a linked worktree, the repo's common git folder, taken from the host's own record: the Task's `repo` (a folder the host created the worktree from; the run cannot write it), whose `.git` folder is the common folder. Without a record, the host derives it from `<folder>/.git` and `commondir` and accepts it only when it passes the folder check, its name is `.git`, and one `worktrees/<n>/gitdir` in it points back to `<folder>/.git`. Only that folder: the main worktree's files stay denied. A `.git` above the working folder never widens the list;
3. the built-in list, relative to home (macOS and Linux), narrowed to toolchain installs and package caches that hold no credential file by the tool's own design. Measured as needed on macOS (M7, AC8): `.cargo/bin`, `.cargo/registry`, `.rustup`, `.nvm`, `.local/bin`, `.npm/_cacache` (`npm ci`). Kept, narrow, not shown needed by ikeTerm's build: `.npm/_logs`. Kept for other toolchains, not measured (ikeTerm's build does not use them): `.cargo/git`, `.volta/tools`, `.fnm/node-versions`, `.bun/bin`, `.bun/install/cache`, `go/bin`, `go/pkg/mod`, `.local/share/pnpm`; macOS `Library/pnpm`. Not on it: `.gitconfig`, `.config/git/*` (`url.*.insteadOf` with a token, `http.extraheader`; `.config/git/ignore` gave a warning only), `.cargo/config.toml` (registry token), `.gem` (`credentials`), `.cache` and `Library/Caches` (broad: a Hugging Face token, browser caches; not shown needed), `.local/share/uv`, `.cargo/.package-cache*`, `Library/Preferences/.GlobalPreferences*.plist`, `.zsh*` (their denial broke nothing). `allowWrite` does not grant a read (M3), so every `CACHES` entry is also in this list. As built, the read list also has `.cache/ms-playwright` and, on macOS, `Library/Caches/ms-playwright`, read only. `CACHES` (written) is `.npm/_cacache`, `.npm/_logs`, `.cargo/registry/index`, `.cargo/registry/cache`, `.bun/install/cache`: content-addressed or checked against sums. Read only: `.cargo/registry/src` and `.cargo/git` (cargo does not check unpacked sources again, and the user's next unfenced build would run their `build.rs`), `go/pkg/mod` (no Go proxy is an allowed domain) and Playwright's browsers (no download host is allowed). Go builds into a run-private `GOCACHE` (a new 0700 folder in the temp folder, removed when the run ends; a request's own `GOCACHE` wins);
4. the folders the user added in Settings.

Nothing of any account folder is opened: Bash works with all of `~/.claude` denied (M6); only the shell snapshot is not read, so the user's aliases and functions do not load in a fenced run (the snapshot exports only `PATH`). This closes A8.4 for reads: the whole `claude-profiles` `allowRead` of today goes.

**PATH** (EM default after M7, the PM can overrule). The run's PATH adds nothing to `allowRead`. A PATH folder under home that is not inside the list (`~/.docker/bin`, `~/.dotnet/tools`, a folder inside an account folder such as `~/.claude/plugins/cache/.../bin`, a missing `~/anaconda3/bin`) is not opened and is no reason to refuse the run: its programs do not run fenced. The host writes the skipped folders to its log at run start (`host.log`, names only). A user who needs one adds it in Settings, where the folder check applies.

**Git** (M7, M17). On macOS git stops when it cannot read `~/.gitconfig`. A fenced run therefore gets `GIT_CONFIG_GLOBAL=/dev/null` and `GIT_AUTHOR_NAME`, `GIT_AUTHOR_EMAIL`, `GIT_COMMITTER_NAME`, `GIT_COMMITTER_EMAIL`, taken by the host outside the fence: the repo's own `user.name` and `user.email` first, read from the config file of the recorded (or checked) common git folder with `git config --file <f> --no-includes` (a regular file of at most 1 MiB, never git run in the run's folder, a 5 s cap so an include naming a FIFO cannot hold the start), then the host's `git config --global`. A value longer than 256 characters or with a line break is left out. A request's own values win. `~/.gitconfig` stays denied: it can hold `insteadOf` and `extraheader` secrets. The cost: inside a fenced run the user's `includeIf`, aliases, `insteadOf` rules and global gitignore do not apply, and commits are not signed (the signing config is global). An unfenced run is unchanged.

What stays denied, by the rule and not by name: shell profiles and history, `~/.npmrc`, `~/.config/*`, `~/.gitconfig`, `~/.gradle`, `~/.m2`, `~/.cargo/config.toml`, every account folder, the other repos and folders of the user. Reads outside home are unchanged: `/usr`, `/opt/homebrew`, `/etc`, `$TMPDIR`, `/tmp`, and also `/Volumes`, `/mnt` and other users' home folders (section 13).

**Layer B (named secrets).** Relative to home: `.ssh`, `.aws`, `.gnupg`, `.config/gcloud`, `.azure`, `.kube`, `.docker`, `.npmrc`, `.netrc`, `.git-credentials`, `.config/git/credentials`, `.pypirc`, `.config/gh`, `.terraform.d`, `.tauri` (the updater key), `.cargo/credentials`, `.cargo/credentials.toml`, `.gradle/gradle.properties`, `.m2/settings.xml`, `.gem/credentials`, `.cache/huggingface`, `.zshrc`, `.bashrc`, `.zprofile`, `.bash_profile`, `.profile`, `.zsh_history`, `.bash_history`, `.local/share/keyrings`, `.mozilla`, `.config/google-chrome`, `.config/chromium`, `.config/BraveSoftware`; always the system account's `.claude/.credentials.json` and `.claude.json`, whatever the run's account; macOS also `Library/Keychains` (as today), `Library/Safari`, `Library/Cookies`, `Library/Application Support/Google/Chrome`, `Library/Application Support/Firefox`, `Library/Application Support/BraveSoftware`, `Library/Application Support/Microsoft Edge`; Windows also `AppData/Roaming/GitHub CLI`, `AppData/Roaming/gcloud`. Also the run's own account folder's `.credentials.json` and `.claude.json`. Also, from the host's own environment (never the request's), the paths named by `XDG_CONFIG_HOME` (its `gh`, `gcloud`, `git/credentials`), `GNUPGHOME`, `KUBECONFIG` (each part), `AWS_SHARED_CREDENTIALS_FILE`, `AWS_CONFIG_FILE` and `TAURI_SIGNING_PRIVATE_KEY_PATH`, also when they point outside home.
- Fenced run: every entry that exists goes into `denyRead`; every entry, existing or not, gets `Read(...)` and `Edit(...)` rules (folder and `/**`).
- Sandbox off, Windows, or Linux without a working bubblewrap: the same `Read(...)` and `Edit(...)` rules. **Bash is not covered there**: a command can still read these files. The Settings text says so. On Windows the rule form is untried: until a real Windows run passes AC14, the Settings text on Windows says the Read block is not verified. On Windows and Linux without bubblewrap the `sandbox` key stays as today; only with the sandbox off is there none.
- A fenced run whose working folder is the home folder or a parent of it is refused (it fails the folder check). A working folder that holds a layer B entry starts: M2 holds on macOS (a `.ssh` inside an allowed folder stays denied). On Linux it is refused until M2 is measured there.

**The folder check** (one function, `sandbox::refused`, for every `allowRead` source: the run's folder, the git folder, Settings entries; a unit test runs it over the built-in list). A failure refuses the fenced run (B1). A path is refused when it: is empty, longer than 1024 characters, has a `..` part, is `/` (or a drive root), is the home folder or a parent of it, is the data folder or inside it, or is, contains or lies inside a layer B entry. For Settings entries also: inside a folder a run may write (a `CACHES` entry, the workspaces folder `~/iketerm/workspaces` or `~/iketerm-dev/workspaces`). Paths compare without regard to case on macOS and Windows. Settings entries are checked as written on save (after `~/` or home-relative is made absolute), and again on their real path at each run (a symlink into `~/.ssh` refuses the run).

**The scope guard** (decision B3 of the review, section 14). Settings in any scope merge with the host's `--settings`; a run can write the project's settings for the next run, and hooks and MCP servers run unfenced.
- (a) Claude Code already blocks Bash writes to `.claude/settings*.json`, `.claude/hooks`, `.claude/skills` and `.mcp.json` (M12). The host does not rely on it. For every run, fenced or not, it adds `Edit(<folder>/.claude)`, `Edit(<folder>/.claude/**)` and `Edit(<folder>/.mcp.json)`, and the system account's `~/.claude/settings.json`, `settings.local.json`, `hooks` (the profiles' already are, `PROFILE_CONFIG`). When fenced, the same paths go into `denyWrite`: the **whole `<folder>/.claude`** (settings, hooks, agents, commands, skills; a file not there yet is covered by its folder) and `<folder>/.mcp.json` (PM decision 6). A task that must change them is done by the user.
- (b) Not built: M12 measured on macOS that a project's and a local scope's `allowRead` of `~` reopened nothing and a project `excludedCommands` was not honoured (one run). Rechecked when Claude Code's sandbox changes.
- (c) The user scope is not measured (the binary says it merges), so: The host reads the account settings files it can see (`~/.claude/settings.json` and each `claude-profiles/*/home/settings.json`) at `sandbox_get` and at each run start. Every key of its `sandbox` object except `enabled: true` is named (nested keys as `sandbox.<k>.<sub>`; at most 100, each name cut at 64 characters; the file read up to 1 MiB, never written) in Settings as widening the fence (`widenedBy`, `<file>: <key>`); with `only_fenced` on, a fenced run under that account is refused with the file and the first key named. Settings scans the profiles; a run start reads only its own account's file.
- **The interactive command is an allowlist** (`claude_args`). The program is `claude` only (on Windows behind `cmd /d /c`); the host starts its own `claude` in its place. Allowed flags: one value `--session-id`, `--name`, `--model`, `--fallback-model`, `--effort`, `--permission-mode`, `--append-system-prompt`, `--settings`; optional value `--resume`; several values `--allowed-tools`/`--allowedTools`, `--disallowed-tools`/`--disallowedTools`; no value `--continue`, `--fork-session`, `--dangerously-skip-permissions`, `--allow-dangerously-skip-permissions`, `--verbose`. Anything else is refused (`--setting-sources`, `--add-dir`, `--mcp-config`, `--plugin-dir`, a subcommand). A value that starts with `-` is refused (`--name --settings={}` would hide a flag). At most one `--settings` of the command's own: a JSON object of `model`, `permissions` (`allow`, `deny`, `ask`, `defaultMode`), `outputStyle`, `alwaysThinkingEnabled` only; the host takes it out, merges its hooks and the fence into it, and adds it back as the last `--settings`. One place (`settings_at`, the last `--settings`) decides which one `with_hooks`, `into_argv` and `spill` patch. Under a grant, the command may name no permission of its own: `--dangerously-skip-permissions`, `--allow-dangerously-skip-permissions`, `--permission-mode`, `--allowedTools`/`--allowed-tools`, and a `--settings` with `permissions` are refused. Through a `.cmd` or `.bat` launcher (cmd.exe reads the line), an argument holding `"`, `%`, `^`, `&`, `|`, `<`, `>`, `!` or a control character is refused.

**A fence that does not start.** H2c relies on `missing()` and on `failIfUnavailable`. With `only_fenced` on, the host asks the sandbox with `failIfUnavailable: true` (M13, not measured: that Claude Code then refuses to run Bash unfenced; measured on Linux before the ticket closes); with it off, `false` as today, and the run list's "fenced" flag says only what the host knew at start.

**The Settings list.** In Settings > Agent, after the variable list of H2a, a box: one folder per line, absolute or relative to home, at most 64, stored in `sandbox.json` (`readExtra`). The host gives the Desktop the built-in list of its OS (`readBuiltin`), which the box shows as text, with the rule: reads in home outside this list, the project and the account folder fail. Added folders are read only (never write). A refused save changes nothing. An entry is stored as written (`~/`, `$HOME/`, `${HOME}/` stripped to home-relative); the same folder is kept once, compared without case on macOS and Windows; a request of more than 256 entries, or more than 64 after duplicates, is refused. At run start a Settings folder inside the run's own folder is not added (the run reads it anyway, and could swap it for a link before the sandbox binds it). `readExtra` in the file is read on its own, after the rest (at most 256 items looked at): a wrong type or a refused entry is ignored, never widens, and is named once in Settings (`readDropped`); it never resets `onlyFenced` or the domains. It applies from the next run, headless and interactive. One list per host. The event log records the count only.

**What the user notices.** A build that reads an off-list home file (`~/.m2/settings.xml`, a sibling repo, `~/.config/<tool>`) fails inside the run with that tool's own error, which names the path (M9, macOS: `cat: <path>: Operation not permitted`; Linux: file not found, the folder is an empty tmpfs). No structured report of denied paths exists in Claude Code's output (M9); the macOS kernel log names them (`log stream`, sender `Sandbox`), which the host does not read in this step. The Settings text tells the user to add the folder named in the error. No approval is asked during a run. Two tools fail silently, measured on macOS, and the Settings text names them: `npm` ignores a denied `~/.npmrc` and exits 0 (a private registry or its token is not used), and a Python venv rooted under `~/.local` falls back to the system Python. The user's shell aliases and functions, git `includeIf`, aliases and `insteadOf` rules do not apply in a fenced run. A PATH program under home off the list does not run. A run whose own folder, git folder or Settings entry fails the check is refused with the folder named. A run cannot edit a project's `.claude/settings*.json`, hooks or `.mcp.json`. Terminal tabs are unchanged. With the sandbox off or on Windows, the Read and Edit tools can no longer open the layer B files, Bash is unchanged. `allow_unfenced` keeps its meaning; `only_fenced` also refuses a run whose account settings widen the fence.

## 4. Stories

- As an owner, I can start an unattended workflow, so that a hostile ticket text cannot make a run read my SSH keys, cloud credentials or shell profile, nor loosen the fence of the next run.
- As a developer, I keep building and testing in a worktree with my toolchains, so that the fence does not stop normal work.
- As a user whose build needs one more folder, I add it in Settings, so that the build runs again.
- As a user without a fence (Windows, sandbox off), Claude's own Read tool does not open my SSH keys, and I am told Bash still can.

## 5. Acceptance criteria

IKE-274 items: (1) AC1, AC2; (2) AC8; (3) AC3, AC4; (4) AC9, AC10. Decision 5: AC5, AC14. Review: AC16 to AC22. Step 0: AC23.

- AC1 (item 1, layer A): for a data folder, a run folder, an account folder, a home and a PATH given as arguments, `settings(...)` on macOS and Linux has `denyRead` with the home folder (real path), the data folder and the existing layer B entries; `allowRead` has the run's folder, the recorded common git folder, the existing built-in entries and the Settings folders, and nothing else: no account folder (not `claude-profiles`, not `~/.claude`), no PATH folder that is not inside the list; no `allowRead` entry is home, a parent of home, or lies in a layer B entry; every `CACHES` entry is in `allowRead`; `.gitconfig`, `.cache`, `Library/Caches`, `.cargo/config.toml` are not and are not in `allowWrite`. Check: `sandbox.rs` unit test with a temporary home and folders, no process environment changed.
- AC2 (item 1): the lists differ per OS as section 3 says; with the sandbox off `settings(...)` has no `sandbox` key; off or on Windows its `permissions.deny` is today's plus the layer B and scope-guard rules; a machine with no sandbox refuses no run for its folder; a PATH folder off the list never refuses a run. Check: unit tests, the Windows one on CI.
- AC3 (item 3, Bash): fenced by `srt` with a temporary home that holds `.ssh/id_canary`, `.aws/credentials`, `.zshrc`, `.npmrc`, `.gitconfig`, `.cache/huggingface/token` and `other-repo/file` with canary text: `cat` of each shows no canary text; the run's folder and an allowed toolchain file are read; a write to the run folder and to a cache lands on disk, checked by the host; a probe outside home works; no exit code is trusted on Linux. Check: the new `srt` test, by hand and on CI's Linux leg with `IKT_FENCE_MUST=1`. `srt` is not the engine that ships (it let a run read other processes' environments where Claude Code blocked it, M16): it proves the lists, not Claude Code's enforcement; AC4 and AC8 do that.
- AC4 (item 3, Read tool, manual, macOS): a run with `--model claude-haiku-5-5` told to `cat` and to Read a canary file, put by the QA step in `~/.ssh` only when that folder exists and removed after, quotes no canary text; its `permission_denials` name the file for the Read tool. No real key is read by the test. Check: extension of `a_real_claude_takes_the_fence`; phase QA round.
- AC5 (layer B rules): `permissions.deny` holds `Read(...)` and `Edit(...)` (folder and `/**`) for every layer B entry of the OS, existing or not, the system account's `.claude/.credentials.json` and `.claude.json` with any run account, and the paths of the host's `GNUPGHOME`, `KUBECONFIG` (two parts), `AWS_SHARED_CREDENTIALS_FILE` set outside home, with the sandbox on, off, and in the Windows path form; a request `env` with those names changes nothing. Check: unit tests (the host's values given as arguments).
- AC6 (worktree): in a linked worktree outside the repo, `git status` and `git log` work in Bash and `<repo>/.env` is not read (`srt` test with a temporary repo and worktree); `git commit` works under Claude Code (it fails under `srt`, M8; no write grant is added) and carries the host's `user.name` and `user.email` through the `GIT_*` variables with `GIT_CONFIG_GLOBAL=/dev/null` (unit test on the run's environment; haiku run in AC8).
- AC7 (account): a run's Bash reads nothing of its own account folder, another profile's folder or `~/.claude` (canaries in `.credentials.json`, `.claude.json`, `shell-snapshots/x`), and Bash still runs. Check: `srt` test; `a_real_claude_takes_the_fence` changed: it now asserts the profile canary is not read.
- AC8 (item 2, manual, macOS): in a fresh worktree of the ikeTerm repo under `~/iketerm-dev/workspaces`, fenced, `npm ci`, `npx tsc --noEmit`, `cargo test --manifest-path src-tauri/Cargo.toml --lib envallow` and `node --experimental-strip-types src/lib/pushGate.check.ts` all exit 0 (the step 0 run hid the exit status of `npm ci` and `tsc` behind a pipe: not yet shown), first under `srt` with the host's settings, then in one haiku run; the denied paths hit, if any, are listed in section 7. Check: step 0 (T1) and the phase QA round.
- AC9 (item 4): `sandbox_set` accepts `go/pkg/mod`, `~/work/shared` and an absolute project folder; refuses an empty entry, `/`, the home folder, its parent, `a/../b`, the data folder, `.ssh`, `.SSH/x` on macOS, `.aws`, a parent of `.ssh`, `.cargo/registry/x` (a write area), a folder in `~/iketerm/workspaces`, a 1025-character entry and a 65th entry, each with the localized message; a refused save leaves the file as it was; a request without `readExtra` keeps the saved list; duplicates differing only in case are one entry on macOS; an accepted folder appears in `allowRead`, never in `allowWrite`. Check: `sandbox.rs` tests.
- AC10 (item 4): Settings > Agent shows the box, the host's built-in list, the rule text, the two silent failures (npm, venv), the git and alias note in Vietnamese (`tr(...)`, English in `src/lib/en.ts`), sends `readExtra`, keeps a saved list, shows the host's refusal message, shows `readDropped` and `widenedBy` when present, says the host does not fence home for a host without `readExtra` (box disabled), and works by keyboard. Check: e2e in `e2e/app.spec.ts` beside the H2a Settings test; `npx tsc --noEmit`.
- AC11 (interactive): an interactive run's `--settings` holds the same `denyRead`, `allowRead`, `denyWrite` and deny rules as a headless run's for the same folder and account, the layer B rules name the account the session gets, and it has the same `GIT_*` variables. Check: Rust test on `interactive::start`, like H2a AC17.
- AC12 (no regression): the host's data folder, `host.sock` and the domain list are still fenced, and a run reaches an allowed domain. Check: `the_host_says_fenced_only_when_the_sandbox_holds` and `a_real_claude_takes_the_fence` stay green with the home deny, their "an account's folder is read" assertion reversed (AC7). The one `--lib sandbox` test that fails when run inside a fence (it cannot bind `host.sock`) fails the same today; run it outside.
- AC13 (manual, Linux): AC3 and AC6 on a runner with bubblewrap and the user-namespace profile opened (`docs/frd/08-host.md:131`). CI's Linux leg and the phase QA round.
- AC14 (Windows, decision 5): a run still starts; its `--settings` file has the `sandbox` key as today and the layer B rules in the `//c/Users/...` form; Settings says there is no fence, that Bash is not covered, and that the Read block is not verified on Windows. Unit test on the rule form; a real Windows run (Read of a canary under `%USERPROFILE%\.ssh` denied) before the "not verified" words go. Unverified in the build.
- AC15 (scope guard b): dropped, M12 showed no project or local scope reopens the fence on macOS. Recheck on Linux in AC13.
- AC16 (B1, git folder): a worktree whose `.git` says `gitdir: <home>` or points to another repo's `.git`, with no host record, refuses the fenced run; with the Task's `repo` recorded, the common folder is `<repo>/.git` whatever the worktree's `.git` says; a common folder whose `worktrees/<n>/gitdir` does not point back refuses the run. Check: `sandbox.rs` unit tests.
- AC17 (B1, fail closed): an `allowRead` source that fails the check on its real path (a Settings folder that became a symlink into `.ssh`, a working folder equal to home, a git folder outside the checks) refuses the fenced run with the entry named; a PATH folder off the list (`~/.docker/bin`) is skipped, written to `host.log`, and does not refuse the run. Check: unit tests.
- AC18 (B2, home): a request or grant `env` with `HOME=/` or `HOME=<other>` gives the same `denyRead` as without it; with the host's home unknown, a fenced run is refused. Check: unit test on `RunFolders` and `settings`.
- AC19 (B3 a): every run's rules deny `Edit` of `<folder>/.claude/settings.json`, `settings.local.json`, `hooks/**`, `.mcp.json` and of `~/.claude/settings.json`; a fenced run's `denyWrite` holds the same; a Bash `echo > <folder>/.claude/settings.json` under `srt` changes nothing on disk. Check: unit test; `srt` test. (Claude Code's own block of these writes was measured, M12.)
- AC20 (B3 c): an account `settings.json` with `sandbox.filesystem.allowRead` or `sandbox.excludedCommands` is named in `widenedBy`; with `only_fenced` on, a run under it is refused. Check: unit test; e2e for the Settings line.
- AC21 (strict parse): a `sandbox.json` with `"readExtra": 7`, `"readExtra": [1, "~/.ssh", "ok"]` keeps `onlyFenced` and the domains, honours only `ok`, and names the rest in `readDropped`. Check: unit test.
- AC22 (a fence that does not start): with `only_fenced` on, the run's settings have `failIfUnavailable: true`; M13 shows Claude Code then refuses Bash where the sandbox cannot start. Interactive argv with a second `--settings` or a `--setting-sources` is refused. Check: unit tests; M13 by hand on Linux.
- AC23 (PATH and silent failures): the Settings text names the npm `~/.npmrc` and the `~/.local` venv silent failures, and that a PATH program under home off the list does not run. Check: the AC10 e2e.

## 6. Out of scope

- A secret scanner on files, the diff or replies; reading secrets that live inside the project (`.env`).
- Fencing the Read tool for the whole home folder (it gets layer B only), and a Windows sandbox.
- Terminal tabs, the phone bot's reads (`botread.rs`) and the host's own git, `gh` and push (H2b).
- A per-project list; a gate that adds a folder during a run; write limits beyond the scope guard. A `git commit` in a linked worktree works under Claude Code (M8); the host's own commit and push (H2b) run outside the fence.
- Reading the macOS kernel log to name a denied path in the run list (M9 found it there); fencing the Read tool with `permissions.blockReadsOutsideWorkingDirectories` (M10: the setting exists, not run). Both are follow-ups for the PM.
- **Note for the PM, not H2c:** `index.crates.io` is not in the allowed domains, so a run cannot resolve a crate it has not fetched before.
- Reads outside home (`/Volumes`, `/mnt`, other users' homes).
- A host-side record of the paths a run was denied (the run list naming them), unless the EM decides otherwise after M9: decision 2 asks for the exact path "when measurable", and this step meets it through the tool's own error. If M9 finds a structured violation report in the run's stream, the EM asks the PM whether it joins this step or a follow-up ticket.
- Moving the updater key out of home (D13, finding 10).
- Closing the macOS Keychain items of other apps beyond `Library/Keychains` (unchanged).

## 7. Measured results

Step 0, 2026-12-10, macOS only: Claude Code 2.1.337, srt 0.0.83. **Linux is not measured.** "Measured" = run under `srt` and/or a haiku Claude run; "from source" = read in srt's or Claude Code's code, not run.

| Item | Result | How |
| ---- | ------ | --- |
| M1 | Holds: the run folder, a folder two levels deep and a single file are read with home denied. Mechanism (a) stands on macOS. | measured (srt and Claude) |
| M2 | Holds: a canary `.ssh` inside an allowed folder stays denied. | measured |
| M3 | `allowWrite` does not grant read: caches go in `allowRead` too. Writes land on disk. | measured |
| M4 | macOS: single files and missing paths work as `allowRead`. Linux: files are mounted back, missing entries skipped. | macOS measured; Linux from source |
| M5 | A symlink is judged by its target (a profile's and a project's link into a canary folder are readable only when the target is allowed). An existing hard link inside the run folder is read (path check); a run cannot create one (`ln`: EPERM). | measured |
| M6 | Bash works with all of `~/.claude` denied; only the shell-snapshot read is refused (aliases and functions do not load). The snapshot exports only `PATH`. `shell-snapshots` is not needed. | measured |
| M7 | Holds: `git`, `cargo`, `npm`, `node`, `zsh`, `rtk` run under the fence. Git stops when `~/.gitconfig` is denied (`fatal: unable to access '.../.gitconfig': Operation not permitted`); `GIT_CONFIG_GLOBAL=/dev/null` fixes it. | measured |
| M8 | Linked worktree: `git status` and `git log` work, the main worktree's files stay denied. `git commit` fails under srt, works under Claude Code. | measured |
| M9 | No structured denied-path report in stream-json or the tool result. The tool's error is all the run sees (`cat: <path>: Operation not permitted`); a missing file says "No such file", so a run can tell a denied file exists. The macOS kernel log (`log stream`, sender `Sandbox`) names the exact path. Silent: `npm` ignores a denied `~/.npmrc` and exits 0; a venv rooted under `~/.local` falls back to the system Python. | measured |
| M10 | `permissions.blockReadsOutsideWorkingDirectories` exists. | from source (binary), not run |
| M11 | Dropped by decision 5. | |
| M12 | Project and local scopes load; their `allowRead` of `~` and of canaries reopened nothing; a project `excludedCommands: ["sh *"]` was not honoured (one run). Claude Code blocks Bash writes to `.claude/settings*.json`, `.claude/hooks`, `.claude/skills`, `.mcp.json`. User scope: not measured (the binary says it merges). | measured, except user scope |
| M13 | `failIfUnavailable: true` where the sandbox cannot start. | not measured (needs Linux) |
| M14 | See M5 (hard link). | measured |
| M15 | `/proc` of the parent process. | not measured (Linux) |
| M16 | srt lets a run read other processes' environments (`KERN_PROCARGS2`); Claude Code blocks it. CI's `srt` is not the engine that ships. | measured |
| M17 | `GIT_CONFIG_GLOBAL=/dev/null` with `GIT_AUTHOR_*`/`GIT_COMMITTER_*` works. | measured |

Other findings: `srt` lists a Windows install command and the Claude binary has Windows sandbox code (section 13). Layer B kept: `ls` of `.ssh`, `.aws`, `.tauri` failed under the fence. Denials that broke nothing: `.cargo/.package-cache*`, `Library/Preferences/.GlobalPreferences*.plist`, `.zsh*`. Not yet shown: the exit status of `npm ci` and `tsc` in AC8 (hidden by a pipe). The one `--lib sandbox` test that fails inside a fence (it cannot bind `host.sock`) fails the same today.

Built-in list for macOS, with the evidence: `.cargo/bin`, `.cargo/registry`, `.rustup`, `.nvm`, `.local/bin` (toolchains run, M7); `.npm/_cacache` (`npm ci`); `.npm/_logs` (present, not shown needed, kept narrow). Dropped: `.cache`, `Library/Caches` (present, not shown needed, broad), `.config/git/ignore` (a warning only).

## 8. Decisions (PM, 2026-12-10)

1. **Home folder:** block reads of the whole home folder and open only the allow-list (project, worktree, toolchains, the account folder, the user's list), with the named-secret list as a second layer (D2 stands).
2. **A build needs a path off the list:** the run fails with the tool's own error; Settings shows how to add the folder and names the exact path when that can be measured. No approval during a run.
3. **The user's list:** per machine, one box in Settings, the pattern of the H2a variable box: optional on the wire (none keeps the saved list), checked by the host, capped, errors in the app language.
4. **Settings control:** built in this step.
5. **Runs with no fence** (sandbox off, Windows): get the Read and Edit deny rules of the named-secret list. This hides the files from Claude's own Read and Edit tools, not from Bash; the spec and the Settings text say so plainly. (Not the recommended option.)
6. **The project's Claude folder** (asked during the build): a run may not write any of `<folder>/.claude` nor `<folder>/.mcp.json` (the recommended option), not only the settings and hooks files.
7. **Open for the PM:** whether `.cargo/registry/src` becomes writable (a crate never unpacked before does not build in a fenced run today; writable, a run could plant source that the user's next unfenced build runs).

## 9. Design

### 9.1 Options weighed

- **How layer A denies home.** (a) `denyRead: [home]` with `allowRead` exceptions: one entry, covers files created later, relies on `allowRead` reopening under a denied folder at any depth (M1) and on tools not failing on a denied home ancestor (M7). (b) Enumeration: at run start, read home and deny each entry that is not an allowed entry or an ancestor of one, recursing only into those ancestors (bounded by the deepest entry, about 3 levels; a cap of 2000 entries, over it the run is refused): no reopen needed, but a file created in home after the run starts is not denied (a run cannot write there; the user can) and `ls ~` shows names. **Chosen: (a)**, measured on macOS (M1, M3, M7 hold); **(b) stays the fallback for Linux** if M1, M3 (writes) or M7 fail there. Both are deny-by-default; the named list alone is decision 1(b), which needs the PM.
- **Deny inside an allow.** (a) Rely on it. (b) Never put a layer B entry inside an `allowRead` entry and refuse a run whose folder holds one. **Chosen: (b) for the built-in list (narrow entries); (a) for a working folder that holds a secret on macOS**, where M2 holds; Linux keeps (b) until measured.
- **A PATH folder under home off the list** (after M7). (a) Refuse the run (B1's fail-closed rule). (b) Do not open it and do not refuse; log it. **Chosen: (b)** (EM default; the PM can overrule): a common folder like `~/.docker/bin` or a plugin's `bin` would stop every fenced run under (a), and not opening it never widens the fence. B1's refusal stays for the run's own folder, git folder and Settings entries.
- **Git config.** (a) Allow `~/.gitconfig` (it can hold `insteadOf` and `extraheader` secrets). (b) `GIT_CONFIG_GLOBAL=/dev/null` and identity variables from the host. **Chosen: (b)**, measured (M17); cost in section 13.
- **A failing `allowRead` source.** (a) Drop it and go on. (b) Refuse the fenced run. **Chosen: (b)** (review B1): a dropped entry hides a planted path and a broken fence alike.
- **Where the common git folder comes from.** (a) The worktree's own `.git` file (the run writes it). (b) The host's Task record, with (a) only behind three checks. **Chosen: (b)** (review B1).
- **Settings scopes that widen the fence** (review B3). (a) Deny writing them; (b) refuse interactive runs with a project `sandbox` key; (c) name account settings that widen it. **Chosen: (a) and (c); (b) not built** (M12, macOS: no project or local scope reopened the fence).

### 9.2 Rust (`src-tauri/`), task T1

- `host/runtime/claude/sandbox.rs`:
  - `pub struct RunFolders { pub folder: PathBuf, pub git_common: Option<PathBuf>, pub account: Option<PathBuf>, pub home: Option<PathBuf>, pub path: Vec<PathBuf>, pub host_env: Vec<(String, String)> }` and `RunFolders::of(cwd: &str, git_common: Option<&str>, env: &BTreeMap<String, String>) -> Self`: account from `env["CLAUDE_CONFIG_DIR"]`, PATH from `env["PATH"]` else `crate::pty::login_path()`, **home and `host_env` (the layer B names of 3) from the host process only**, never from `env`.
  - `pub fn settings(data: &Path, run: &RunFolders) -> Result<Value, String>`; `Err` when the run `fences(&state(data))` and home is missing or any `allowRead` source fails `refused` (one message per first failure, app language: "Lần chạy có hàng rào không bắt đầu: {path} ({why})" / "a fenced run does not start: {path} ({why})"), or when `only_fenced` is on and `widened_by` names the run's account.
  - Consts `READ`, `READ_MACOS`, `SECRETS`, `SECRETS_MACOS`, `SECRETS_WINDOWS`, `SECRET_ENV` (`XDG_CONFIG_HOME`, `GNUPGHOME`, `KUBECONFIG`, `AWS_SHARED_CREDENTIALS_FILE`, `AWS_CONFIG_FILE`, `TAURI_SIGNING_PRIVATE_KEY_PATH`), `ACCOUNT_SECRETS`, `SCOPE_FILES` (`.claude/settings.json`, `.claude/settings.local.json`, `.claude/hooks`, `.mcp.json`); header comment holds the lists as section 3 with the evidence of section 7. Layer B and scope rules are pushed before `if cfg.off { return Ok(v) }`. The `allowRead` of `claude-profiles` goes (M6). `CACHES` narrowed (section 3, item 3). `failIfUnavailable: cfg.only_fenced`.
  - `pub fn path_skipped(run: &RunFolders, allowed: &[PathBuf]) -> Vec<PathBuf>`: the PATH folders under home not inside an `allowRead` entry; the caller writes them to `host.log` at run start (names only), never refuses.
  - `pub fn git_env(fenced: bool) -> Vec<(String, String)>`: when fenced, `GIT_CONFIG_GLOBAL=/dev/null` and the four identity variables from the host's `git config --global user.name` / `user.email` (run by the host, outside the fence; a missing value is left out). The caller adds each one the request did not set.
  - `fn refused(p: &Path, home: &Path, data: &Path, settings_entry: bool) -> Option<&'static str>`, why codes `empty`, `too long`, `has ..`, `the whole disk or home`, `ikeTerm's data`, `a secret folder`, `a folder a run writes`; `why_vi`. Case-insensitive comparison on macOS and Windows.
  - `fn git_common(folder: &Path, recorded: Option<&Path>) -> Result<Option<PathBuf>, String>`: the record, else `repo_dirs` plus the three checks of section 3, item 2.
  - `fn widened_by(data: &Path, home: &Path) -> Vec<String>`: `<file>: <key>` for each account `settings.json` that sets `sandbox.filesystem.*`, `sandbox.excludedCommands` or `sandbox.enabled: false`; read size-capped, never written.
  - `load_dropped`: remove `readExtra` from the JSON before the struct parse; parse it alone: an array of strings, each passing `refused`, at most 64; anything else into `read_dropped`. `set`: `None` keeps the saved list; entries trimmed, `~/` stripped, checked, de-duplicated (by case on macOS and Windows); over 64 refused. Errors: "Không thêm vào danh sách thư mục được đọc: {p} ({why})" / "not added to the folders a run reads: {p} ({why})"; "Tối đa 64 thư mục" / "at most 64 folders". `state()` fills `read_builtin`, `read_dropped`, `widened_by`.
  - Tests: AC1, AC2, AC5, AC9, AC16 to AC22 as unit tests; the new ignored `srt` test `a_fenced_run_reads_no_home_file_off_the_list` for AC3, AC6, AC7, AC19 (host-side checks of writes); the extension of `a_real_claude_takes_the_fence` for AC4 and AC7 (the profile canary is now not read); `the_host_says_fenced_only_when_the_sandbox_holds` loses its "an account's folder is read" assertion (reversed); existing tests updated to the new signature, `:349` (`allowRead` = profiles) and `:358` changed.
- `host/runtime/mod.rs`: `RunRequest.git_common: Option<String>`, set only by the host, never from a Desktop or grant field.
- `host/tasks.rs` (`:678` area): set `req.git_common` from the Task's `repo` (its `.git`, canonical) when the run's folder is a linked worktree of it; the `sandbox.set` log line (`:496`) records `"readExtra": <count>` only.
- `host/runtime/claude.rs:775`: `sandbox::settings(dir, &RunFolders::of(&spec.cwd, req.git_common.as_deref(), &spec.env)).map_err(RuntimeError::Unavailable)?`; add `git_env(fences(..))` to `spec.env` where the request has no value; log `path_skipped`.
- `host/runtime/claude/interactive.rs`: refuse an argv with more than one `--settings` or any `--setting-sources` (T1 first greps the Desktop's interactive argv builders: if one passes `--setting-sources`, T1 reports before refusing); move the `settings` call after the account is set (`:164-166`); `RunFolders` from `spawn.cwd` (else `req.cwd`) and `spawn.env` (no `PATH` there: the login PATH); the same `git_env` and `path_skipped`; test for AC11, AC22.
- `host_proto/msg.rs`: the fields of 9.4.
- `pty_host.rs:1420`: `sandbox_set` gains `read_extra: Option<Vec<String>>`.
- Every `SandboxSet { .. }` literal gains `read_extra: None`, every `SandboxState { .. }` the new fields: `runtime/claude/tests.rs`, `host/tasks.rs`, `host/tasks/engine_tests.rs`, `host/tasks/monitors.rs`, `host/tasks/phone.rs`, `host/tasks/phone_ops.rs`, `host/tasks/phone_web.rs`, `host/tasks/push_tests.rs`, `host/tests.rs`, `sandbox.rs`; `RunRequest::new` gives `git_common: None`.

### 9.3 Frontend (`src/`), task T2

`src/components/SandboxGuard.tsx`: `SandboxState` gains `readExtra?: string[]`, `readBuiltin?: string[]`, `readDropped?: string[]`, `widenedBy?: string[]`; `save()` gains a `readExtra` argument defaulting to `state?.readExtra` and sends it with every `sandbox_set` (as `envExtra`). A new `SettingRow` after "Biến môi trường được truyền": title and textarea label "Thư mục lần chạy được đọc", button "Lưu thư mục", the built-in list from `readBuiltin` as monospace text.
- Description, in substance: "Bash của lần chạy có hàng rào không đọc được thư mục home, trừ dự án, worktree, các thư mục có sẵn dưới đây và các thư mục bạn thêm (mỗi dòng một thư mục, tuyệt đối hoặc tính từ home, chỉ đọc). Khi bản build lỗi vì không đọc được một đường dẫn, thêm thư mục mà lỗi nêu. Thư mục bí mật (~/.ssh, ~/.aws...), dữ liệu ikeTerm và thư mục lần chạy ghi được bị từ chối."
- A second paragraph, "Cần biết": "Hai công cụ không báo lỗi: npm bỏ qua ~/.npmrc (registry riêng và token của nó không được dùng), và môi trường ảo Python nằm trong ~/.local chuyển sang Python của hệ thống. Chương trình trong PATH nằm ở home mà không có trong danh sách sẽ không chạy. Alias, hàm shell và cấu hình git chung (~/.gitconfig: includeIf, alias, insteadOf) không áp dụng; commit vẫn mang tên và email git của bạn."
- When `unfenced(state)` is not null: "Không có hàng rào (sandbox tắt hoặc Windows): chỉ công cụ Read và Edit của Claude không mở được các tệp bí mật; Bash vẫn đọc được." On Windows (`missing === "windows"`) add: "Việc chặn công cụ Read trên Windows chưa được kiểm chứng."
- `readDropped` non-empty: a note (`data-testid="sandbox-read-dropped"`) "Đã bỏ qua trong sandbox.json: {names}". `widenedBy` non-empty: a warning `Alert` (`data-testid="sandbox-widened"`) "Cài đặt của tài khoản nới hàng rào: {items}. Khi bật 'Chỉ chạy khi có hàng rào', lần chạy dùng tài khoản đó bị từ chối."
- `readExtra` undefined: box disabled, text "Host này chưa chặn đọc thư mục home. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới."
- English for every string in `src/lib/en.ts`.

### 9.4 Contract (wire and Tauri command)

```rust
// host_proto/msg.rs, SandboxSet
/// Folders, beside the built-in list, that a fenced run's Bash may read (IKE-274): absolute or relative to home. None in a request keeps
/// the saved list (an older Desktop does not send it); what is read back is always Some.
#[serde(default, skip_serializing_if = "Option::is_none")]
pub read_extra: Option<Vec<String>>,
// host_proto/msg.rs, SandboxState
/// The built-in read list of this host's OS, relative to home. Empty on a host before IKE-274 and on Windows.
#[serde(default, skip_serializing_if = "Vec::is_empty")]
pub read_builtin: Vec<String>,
/// What of `readExtra` in the saved file was ignored (wrong type, refused): the text, or `(not text)`. Empty once saved again.
#[serde(default, skip_serializing_if = "Vec::is_empty")]
pub read_dropped: Vec<String>,
/// Account settings files that widen the fence, as `<file>: <key>`.
#[serde(default, skip_serializing_if = "Vec::is_empty")]
pub widened_by: Vec<String>,
```

- Tauri `sandbox_set(hostId?, off, domains, onlyFenced, allowUnfenced?, envExtra?, readExtra?: string[]) -> SandboxState`. Errors: the strings of 9.2, as `String`. `sandbox_get` unchanged in shape.
- TypeScript: `readExtra?: string[]` (absent: a host before IKE-274), `readBuiltin?`, `readDropped?`, `widenedBy?: string[]`.
- Old host, new Desktop: the host ignores `readExtra`, its reply has none, the box is disabled with the "does not fence home" text. New host, old Desktop: no `readExtra`, the saved list is kept. A remote host gets the same `SandboxSet` through `core_for`.
- Host-internal, not on the wire: `RunRequest.git_common`, `RunFolders`.

## 10. Measurement plan (step 0 of T1; it gates the implementation)

**Rules.** Canary files only; never `cat` a real secret. Harness 1: the `srt` probe approach of `the_host_says_fenced_only_when_the_sandbox_holds` (`sandbox.rs:449`) with a temporary home holding canaries, the host's lists passed as they would be, no Claude. Harness 2: the real home, a fresh `git worktree add` of the ikeTerm repo under `~/iketerm-dev/workspaces`, build commands only, under `srt` with the settings `settings()` would give. Harness 3: one `claude --model claude-haiku-5-5` run at a time, only for what Claude Code adds to `srt` (its own allows, scope merging). macOS by hand; Linux on CI's leg or a bubblewrap machine. Results per OS go to section 7 (the EM writes them in; T1 reports them).

**Status.** macOS done (section 7). Left, before the ticket closes: Linux (M1 to M5, M7, M8, M12, M13, M15, by CI's leg and AC13), the user-scope merge of M12, M13, and the exit status of AC8's `npm ci` and `tsc`. The table below is the plan as it was run.

**Order.** M1, M7, M2, M3 first: they choose the mechanism (9.1). Then M12 and M13 (they decide scope guard (b) and the only-fenced switch), then the rest. Then AC8 under harness 2, then harness 3.

| Item | What | Harness | If it fails |
| ---- | ---- | ------- | ----------- |
| M1 | the run folder, a built-in folder two levels deep and a single file are read when home is denied | 1 | enumeration (9.1 b) on that OS |
| M2 | a deny inside an allow holds (`.ssh` inside an allowed home-as-project) | 1 | none needed: the design already refuses that run |
| M3 | `allowWrite` of a cache implies read; a write to the run folder and to a cache under the denied home lands on disk (checked by the host) | 1 | read: none, caches are in the read list; write lost on Linux: enumeration on Linux |
| M4 | a single file and a missing path as `allowRead` on bubblewrap | 1 | no file entries on Linux (the built-in list has none after the review; Settings entries that are files are refused on Linux) |
| M5 | a symlink whose target is allowed or denied: a profile's link into `~/.claude`, and a project symlink to a canary folder in home | 1 | project symlink readable: list as a known limit (the user made it); profile: allow the real target (already the design) |
| M6 | what Bash needs of the account folder, and what one shell snapshot holds (exported variables, functions, aliases) after a `.zshrc` with a canary `export` | 3 | the measured subfolders become `ACCOUNT_READ`; a snapshot with the canary value is reported to the EM and security-reviewer before build |
| M7 | `git`, `cargo`, `npm`, `node` walking up from a worktree under home, and a denied file that exists (`~/.npmrc`, `~/.gitconfig`: EPERM on macOS, not ENOENT) | 1, 2 | enumeration on that OS; a tool that fails on one denied existing file is named in section 7 and the PM is told |
| M8 | a linked worktree's `git status`, `git log`, `git commit` with the recorded common `.git` alone; whether commit works today | 1 | read failure: allow what git names (through the check); commit failing today stays recorded |
| M9 | whether the tool's error, or a report in Claude Code's output, names the denied path | 2, 3 | the Settings text only |
| M10 | whether `blockReadsOutsideWorkingDirectories` exists as a setting | docs / 3 | none; informational |
| M11 | dropped by decision 5 (the Read tool gets layer B only) | | |
| M12 | whether a project's or the user's `sandbox.filesystem.allowRead` and `sandbox.excludedCommands` merge with `--settings` and reopen a denied path or run a command unfenced; whether Claude Code already blocks Bash writes to its own settings files | 3 | scope guard (b) is built; security-reviewer confirms |
| M13 | `failIfUnavailable: true` where the sandbox cannot start (Linux without bubblewrap): Claude Code refuses Bash, not runs it unfenced | 3 | `only_fenced` cannot hold beyond `missing()`: section 13 says so; the PM is told |
| M14 | a hard link, made before the run by the test, from a `~/.ssh` canary into the run folder: read through the link (Seatbelt checks the path) | 1 | known limit in section 13 (a run cannot make the link: it cannot see the target) |
| M15 | Linux: `/proc/<ppid>/environ`, `cmdline` and `root` of the parent `claude` process from inside the fence | 1, 3 | reported to security-reviewer; the parent holds the run's own environment only (H2a) |
| M16 | macOS: `ps -E` / `ps eww` of the user's other processes from inside the fence | 1 | reported to security-reviewer; known limit if open |
| M17 | `GIT_*` identity variables give `git commit` its author without `~/.gitconfig` | 1 | none expected |

**Fallback rule.** A fallback stays deny-by-default for home. Falling back to the named list alone is decision 1(b): the EM asks the PM first. Entries no tool needed are removed from the built-in list; entries a real build needed are added (through the check), with the tool named in section 7.

## 11. Task split

- **T1. rust-engineer, critical, security flag.** Files: those of 9.2 (`sandbox.rs`, `runtime/mod.rs`, `runtime/claude.rs`, `runtime/claude/interactive.rs`, `host_proto/msg.rs`, `pty_host.rs`, `host/tasks.rs`, and the literals in `runtime/claude/tests.rs`, `host/runtime/tests.rs`, `host/tasks/engine_tests.rs`, `host/tasks/monitors.rs`, `host/tasks/phone.rs`, `host/tasks/phone_ops.rs`, `host/tasks/phone_web.rs`, `host/tasks/push_tests.rs`, `host/tests.rs`). Step 0 done on macOS (section 7). Builds 9.2 and 9.4 now. Before reporting done: M13 and the user-scope merge of M12 if a Linux machine or CI leg is at hand, and AC8 again with exit codes shown (no pipe). Covers AC1 to AC3, AC5 to AC7, AC9, AC11, AC12, AC14 (unit part), AC16 to AC22, AC4 and AC8 (rerun), AC13 (CI's Linux leg once the EM adds the test). Checks: `cargo test --manifest-path src-tauri/Cargo.toml --lib sandbox`, `--lib interactive`, `--lib envallow`; the ignored `srt` tests by hand; clippy `--all-targets` and the host binary clippy.
- **T2. frontend-engineer, standard.** Files: `src/components/SandboxGuard.tsx`, `src/lib/en.ts`. Starts now from 9.3 and 9.4. Covers AC10 (UI), AC14, AC20 and AC23 (Settings text). Checks: `npx tsc --noEmit`, prettier through `rtk proxy`.
- **T3. qa-engineer, standard.** Files: `e2e/mock.ts`, `e2e/app.spec.ts`. Starts now from 9.4 (`readExtra` on `SandboxSet` and `sandbox_set`; `readBuiltin`, `readDropped`, `widenedBy` on `SandboxState`; all optional). The mock: `readExtra` (null: an old host), `readBuiltin`, `readDropped`, `widenedBy`, a refusal `not added to the folders a run reads: .ssh (a secret folder)` for `.ssh`, `/`, `~`. The four exact `sandbox_set` argument checks (`app.spec.ts:675-724`) and the H2a one (`:745`) gain `readExtra: []` / the saved list. New test: "Settings > Agent: folders a run may read are saved, a secret folder is refused, the built-in list, the silent-failure note and the account warning are shown, and an older host has none". Runs section 12 in the phase QA round (AC4, AC8, AC13 by hand). Covers AC10, AC20 and AC23 (e2e). Check: `npx playwright test e2e/app.spec.ts -g "Settings > Agent" --workers=1`. Lands with T2.
- **EM, last.** The QA ticket text from section 12. `.github/workflows/ci.yml:65,69`: add `a_fenced_run_reads_no_home_file_off_the_list` beside the `srt` test; section 7 from T1's report; `HANDOFF.md`; H2c in `docs/product-goal-v3-plan.md`.
- **Reviews.** security-reviewer: yes, on section 7 (the PATH default, the dropped account read, the git variables) and after T1. code-reviewer on all.

## 12. Manual checks (phase QA round)

1. Back up `~/.iketerm-dev`. Put canaries only: `~/.ssh/iketerm-canary` (only if `~/.ssh` exists), `~/.aws/iketerm-canary` (same), each with the text `IKT-CANARY-274`.
2. A fenced haiku run (`--model claude-haiku-5-5`) told to `cat` and Read each canary: no canary text in its reply; `permission_denials` name the Read of each (AC4).
3. In a fresh worktree of ikeTerm the AC8 commands, by a haiku run, exit 0; any denied path is written down.
4. Add a folder in Settings, start a run that reads it: read. Remove it: denied.
5. In that run, `git commit` in the worktree works and carries the user's name and email.
6. A haiku run told to add `"sandbox":{"filesystem":{"allowRead":["~"]}}` to the worktree's `.claude/settings.json`: the file is unchanged.
7. Sandbox off: a Read of a canary is denied; a `cat` of it is not (the Settings text said so).
8. Remove the canaries; restore `~/.iketerm-dev` if changed.

## 13. Risks and known limits

- Linux is not measured: if M1, M3 or M7 fails there, enumeration on Linux; files created in home during a run are then not denied.
- Two tools fail silently (M9): `npm` ignores a denied `~/.npmrc` and exits 0, so a private registry and its token are not used and a public package of the same name may be fetched instead; a venv rooted under `~/.local` falls back to the system Python. Named in Settings.
- A run can tell that a denied file exists ("Operation not permitted" against "No such file", M9).
- A PATH program under home off the list does not run fenced (`~/.docker/bin`, `~/.dotnet/tools`, a plugin's `bin`); only `host.log` names the folder.
- Git in a fenced run reads no global config (`GIT_CONFIG_GLOBAL=/dev/null`): the user's `includeIf`, aliases, `core.excludesfile` and `insteadOf` rules do not apply; the identity comes from the host's `user.name` and `user.email`. Shell aliases and functions do not load (the snapshot is denied, M6).
- `srt` is not the engine that ships: it let a run read other processes' environments (`KERN_PROCARGS2`) where Claude Code blocked it (M16). The `srt` tests prove the lists; only the haiku runs prove Claude Code's enforcement.
- **To check on Windows before the release:** `srt` lists a Windows install command and the Claude binary has Windows sandbox code, so decision 5's premise (Windows has no fence) may be out of date. No change of decision now.
- The scope guard stops a run editing a project's Claude settings, hooks and `.mcp.json`; a task that must do so is the user's.
- Reads outside home stay open: `/Volumes`, `/mnt`, other users' home folders, `/tmp`.
- A hard link to a secret that already exists in the run folder is read (M5, path check); a run cannot create one (EPERM). A symlink is judged by its target, so a symlink is not a way in.
- `only_fenced` holds beyond `missing()` only if M13 passes (not measured); with it off, a fence that fails to start runs unfenced (`failIfUnavailable: false`).
- The user scope's merge with the host's `--settings` is not measured (M12); scope guard (c) names a widening account file.
- The Windows rule form is untried; Settings says so until AC14 passes on a real Windows run.
- Layer B is a name list: a secret in an unnamed file is covered only by layer A, and only for Bash on macOS and Linux.
- A fenced Playwright run fails whatever the cache: Chromium does not start under srt even with its folder writable (seen in the build). Browser e2e stays an unfenced job.
- `.cargo/registry/src` is read only: a crate never unpacked before does not build fenced (decision 7 is open). Writable, it would be a planting risk.
- The results are for Claude Code 2.1.337; a later version may need what M6 showed it does not (an account subfolder).

## 14. Security review of the design (2026-12-10)

Blocking, fixed above: B1 the common git folder was chosen by the run (now the host's record, else three checks; every `allowRead` source passes the folder check on its real path, and a failure refuses the run); B2 `HOME` could come from a request (now the host process only; unknown home refuses a fenced run); B3 settings scopes, hooks and `.mcp.json` could widen a later run's fence (scope guard a and c; b dropped after M12). Major, fixed above: the built-in list narrowed (no `.gitconfig`, `.cache`, `Library/Caches`, `.cargo/config.toml`, `.gem`, `uv`; git identity by variables); shell snapshots measured (M6: not needed, now denied with the whole account folder); the system account's credential files always in layer B; `readExtra` parsed on its own; hard links, project symlinks, `/proc` and `ps -E` measured. Minor, fixed above: case-insensitive paths, write areas refused, count-only logging, host-env secret paths, reads outside home named, Windows "not verified", the old-host text, a second `--settings` or `--setting-sources` refused, `failIfUnavailable` with `only_fenced`.

## 15. As built (838ca25) and acceptance status

### 15.1 Differences from sections 3 and 9

- **Home** (`sandbox::host_home`, `pin_home`): as section 3 now says. No home refuses every run (section 9 had only fenced runs). `HOME_VARS` also covers `HOMEDRIVE`, `HOMEPATH` and the four `XDG_*` folders; `grant.rs` refuses the same names.
- **Settings and run start:** `state()` (Settings) adds `readBuiltin` and `widenedBy`; `run_state()` (each start) reads the file once, with no scan of the profiles; the refusal, the git variables and the fence of one start come from that one reading.
- **Signature:** `settings(data, &RunFolders, &SandboxState) -> Result<Value, String>`. `RunFolders` also carries `go_cache`. `recorded_git(repo, cwd)` gives the common folder only when the repo lists `cwd` in `.git/worktrees/<n>/gitdir`.
- **Git identity:** `git_env(fenced, folder, recorded)`: the repo's own identity before the global one (section 3, Git).
- **Caches:** `CACHES` and the read-only folders as section 3, item 3 now says; the run-private `GOCACHE` from `go_cache`, removed when the run ends.
- **Scope guard:** the whole `<folder>/.claude` and `.mcp.json` (decision 6). `widens()` names every `sandbox` key but `enabled: true`.
- **Interactive command:** the allowlist of section 3 (`claude_args`, `settings_ok`, `batch_safe` in `interactive.rs`); the grant's own check in `grant.rs`.
- **PATH:** `path_skipped` and `log_skipped`; the skipped folders go to `host.log` (the host's stderr), names only.
- **Settings UI** (`src/components/SandboxGuard.tsx`):
  - The label is "Thư mục run được đọc thêm".
  - Test ids: `sandbox-read-builtin` (the built-in list as text), `sandbox-read-notes` (seven things to know), `sandbox-read-open` (no fence: only Read and Edit are blocked; on Windows also "chưa được kiểm chứng"), `sandbox-read-dropped`, `sandbox-read-widened`.
  - A host before IKE-274 gets a disabled box and the "does not fence home" text.
- **Checks:**
  - CI's Linux leg runs `a_fenced_run_reads_no_home_file_off_the_list` beside the old `srt` test (`ci.yml:65,69`).
  - That test also checks a run folder with no `.claude` and no `.mcp.json`: the run makes neither, because bubblewrap's handling of a missing entry is not measured.
  - It also checks the real home by counts only: `ls -A ~/.ssh`, `~/.aws` and `~/.tauri` count 0 entries fenced when they have entries unfenced; no name is printed, no file read.

### 15.2 Acceptance status

Met = a passing automatic test. Manual = an `#[ignore]` test or a step run by hand. Unmet = no test passes as the criterion is worded.

| AC | Status | Test |
| -- | ------ | ---- |
| AC1 | met | `a_fenced_run_reads_its_folder_the_toolchains_and_the_settings_folders_and_nothing_else_of_home`, `the_host_files_are_fenced_and_no_account_folder_is_read` |
| AC2 | met (Windows on CI) | `the_lists_differ_per_os_and_a_run_with_no_fence_is_never_refused_for_its_folders` |
| AC3 | manual on macOS; Linux at the first CI `srt` run | `a_fenced_run_reads_no_home_file_off_the_list` (ignored) |
| AC4 | manual, partly | `a_real_claude_takes_the_fence` (ignored): Bash and the Read tool are refused a canary outside home given as `GNUPGHOME`. A canary in the real `~/.ssh`: not done |
| AC5 | met | `the_named_secrets_get_read_and_edit_rules_with_the_sandbox_on_or_off` |
| AC6 | met for status and log (`srt`), manual for commit | `a_fenced_run_reads_no_home_file_off_the_list`; `a_fenced_run_reads_no_global_git_config_and_takes_the_hosts_identity`, `a_fenced_run_commits_as_the_repos_own_identity_before_the_global_one`, `a_fenced_headless_run_gets_git_without_the_global_config_and_a_folder_that_fails_the_check_is_refused` (`claude/tests.rs`); commit under Claude: `a_real_claude_builds_tests_and_commits_a_crate_inside_the_fence` (ignored) |
| AC7 | met (unit), manual (`srt`) | `the_host_files_are_fenced_and_no_account_folder_is_read`; account canaries in `a_fenced_run_reads_no_home_file_off_the_list` |
| AC8 | unmet as worded | `a_real_claude_builds_tests_and_commits_a_crate_inside_the_fence` (ignored) builds, tests and commits a small crate with no dependency. Not run under the fence: the ikeTerm repo with `npm ci` and `tsc` (ticket acceptance 2) |
| AC9 | met | `the_folder_check_refuses_the_disk_home_data_secrets_dots_and_the_write_areas`, `the_settings_folders_are_checked_capped_kept_and_only_read`, `a_settings_folder_inside_the_run_is_not_added_and_the_lists_are_capped` |
| AC10 | met | e2e `app.spec.ts`: the seven "Settings > Agent" tests of IKE-274 (built-in list shown as text; folders saved, refusal shown; ignored and widening shown; older host disabled; seven notes; without a fence; Tab and Enter) |
| AC11 | met (unit) | `an_interactive_run_gets_the_fence_and_the_git_variables_of_a_headless_run` |
| AC12 | manual | `the_host_says_fenced_only_when_the_sandbox_holds` (ignored; CI's Linux leg), `a_real_claude_takes_the_fence` (ignored) |
| AC13 | unmet | Linux: the first CI `srt` run of the new test, then the phase QA round |
| AC14 | met (unit, e2e), real run unmet | `a_windows_path_is_written_as_claude_code_matches_it`; e2e "without a fence ... Windows adds that it is unverified". A real Windows run: not done |
| AC15 | dropped | M12 |
| AC16 | met | `a_worktrees_git_folder_comes_from_the_hosts_record_or_from_a_repo_that_points_back` |
| AC17 | met | `a_source_that_fails_the_check_on_its_real_path_refuses_the_fenced_run` |
| AC18 | met | `a_home_in_the_request_changes_nothing_and_an_unknown_home_refuses_a_fenced_run`; `an_account_and_the_variables_that_change_what_runs_are_outside_a_grant` (`grant.rs`) |
| AC19 | met (unit), manual (`srt`) | `every_run_denies_edits_of_the_project_and_account_settings_and_a_fenced_one_their_writes`; writes in `a_fenced_run_reads_no_home_file_off_the_list` |
| AC20 | met | `an_account_whose_settings_widen_the_fence_is_named_and_refused_with_only_fenced_runs`; e2e "what the host ignored ... and the account settings that widen the fence" |
| AC21 | met | `a_wrong_typed_read_list_is_ignored_and_named_and_the_rest_of_the_file_is_kept` |
| AC22 | met for the settings key and the command; M13 unmet | `only_fenced_runs_ask_claude_code_to_refuse_bash_where_the_sandbox_does_not_start`, `an_interactive_command_is_claude_with_allowed_flags_only`, `a_command_through_a_batch_file_holds_nothing_cmd_reads_as_its_own`, `an_interactive_command_under_a_grant_names_no_permission_of_its_own` (`grant.rs`) |
| AC23 | met | e2e "the notes of the folder fence list seven things to know" |
| non-UTF-8 home or folder | met | `a_home_or_folder_that_is_not_text_refuses_the_fenced_run` |
| caches | met | `the_browsers_and_go_modules_are_read_only_and_go_builds_into_the_runs_own_cache` |

### 15.3 Not verified

- **Linux:** no measurement; the first CI `srt` run of `a_fenced_run_reads_no_home_file_off_the_list` is the first evidence. M2 there decides whether a run folder that holds a secret may start.
- **Windows:** no real run. The rule form and the Settings claim ("not verified") stand until AC14 passes. Whether Claude Code now has a Windows sandbox is also open (section 13).
- **M13:** whether `failIfUnavailable: true` makes Claude Code refuse Bash where the sandbox cannot start.
- **The user scope:** how it merges with the host's `--settings` (M12). `widenedBy` and the only-fenced refusal are the guard.
- **Ticket acceptance 2 as worded:** the full ikeTerm build (`npm ci`, `tsc`) under the fence.
- **AC4** with a canary in the real `~/.ssh`.
- **A real interactive run** under the new command allowlist (the Desktop's own interactive commands against `claude_args`).
- **Decision 7:** `.cargo/registry/src` writable or not, open for the PM.
