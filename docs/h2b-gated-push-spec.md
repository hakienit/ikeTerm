# H2b: a run holds no GitHub credential; the host pushes and opens the pull request behind a gate (IKE-273)

Spec of 2026-12-10, written before the build. Part of the hardening track H of `docs/product-goal-v3-plan.md` (decision D2, finding 3) and of `docs/product-goal-v3-security.md` (finding 3, baseline rule 6 "No ambient credentials", rule 12 "Fixed never-autonomous list"). H2a (`docs/h2a-env-spec.md`) left `gh_env` in place "until H2b". The ticket was not read through `scripts/linear.mjs` (no shell in this session); its acceptance list comes from the request that started this spec. The PM answered the open questions on 2026-12-10 (section 7). The design (section 8) was revised after the security review of 2026-12-10 (4 blocking, 5 major findings, all applied); the split and the risks are sections 9 and 10.

## 1. Goal

A fenced run, and every command it starts, holds no credential for a git forge and may not reach `github.com`. When work should leave the machine, the host pushes the branch and opens the pull request after a person approves a gate that shows what will go; the log records who approved. This keeps the repository rule "the app never pushes, merges or deletes a branch by itself" true for workflows and not only for the Desktop's buttons.

## 2. Today

What gives a run its power to push:
- `gh_env` (`src-tauri/src/host/runtime/claude/sandbox.rs:178`, macOS, sandbox on, `gh` logged in) puts `GH_TOKEN` and a `!gh auth git-credential` helper into the run. Called at `runtime/claude.rs:776` (headless) and `runtime/claude/interactive.rs:158` (interactive). It exists because the macOS sandbox denies `~/Library/Keychains` (`docs/desktop-identity-spec.md` section 8c, which also records that a real `git push` over HTTPS from a run worked).
- `DOMAINS` (`sandbox.rs:29`) lists `github.com`, `api.github.com`, `codeload.github.com`, `*.githubusercontent.com` and `gitlab.com`. It is the default of `load` (`sandbox.rs:40`); `set` saves the list whole (`sandbox.rs:95`), so a saved `sandbox.json` keeps its own list. `sandbox.json` is a file, not a table of `host.db`: no host store step can change it.
- The shipped Developer role says "Do not push" (`src/lib/frameworkSeed.ts:92`). Nothing in the engine pushes: `host/tasks/engine.rs` has no push, and `host/workflow.rs` has no step kind for it. A custom or imported workflow may tell a role to run `git push`. Not checked: the user's saved and extension workflows.
- The sandbox denies writes to the data folder only (`sandbox.rs:250`); a run writes its own folder. In a repo's main worktree, `.git/config` and `.git/hooks` are inside that folder. In a linked worktree (ikeTerm's own worktrees), the `.git` file that says where the git folder is lies inside the run's folder too, so a run can point it at a git folder of its own making, with any config and hooks. Either way a run can change the config, the hooks and `origin` that the host's git then uses. On Windows there is no sandbox at all. Not verified: whether Claude Code's sandbox itself fences writes to `.git` inside the working folder.

What already pushes from the host, outside any run:
- `review.pr_create` (`host/tasks/review.rs:23`, Desktop only, refused while work goes on in the folder): `git::review::create_pr` (`src-tauri/src/git/review.rs:235`) makes a branch when the folder is on the base's own (`:254-260`, the name checked for syntax only), commits what the user saw (checked by a `stamp`), runs `git push -q -u origin <branch>` (`:273`, a bare refspec) and `gh pr create` or `glab mr create` (`:279-284`), from the host process with the user's own `gh` login and git credential helper; the commands get no prompt (`:179`). The only git override is `SAFE` = `core.fsmonitor=false` (`git/mod.rs:68`): the folder's hooks, filters and config apply. `forge()` (`review.rs:34-39`) matches `github` or `gitlab` as a substring of origin's host. The Desktop's confirm box is `src/components/TaskReviewDialog.tsx`. The server runs it on its own thread (`host/server.rs:358`); the Desktop waits up to 600 s (`pty_host.rs:297`). Its programs run through `fetch::run_capped` (`src-tauri/src/fetch.rs:76`), which kills the child after the timeout but then joins the output readers with no limit (`fetch.rs:104`); on Windows a grandchild (`ssh`) that holds the pipe keeps that join waiting.
- `review::read` (`review.rs:73`), used by the Desktop's review box and by `create_pr`, runs `git status` and `git diff`, which apply the folder's clean filters (`filter.<x>.clean` with a `.gitattributes` line), and runs them through plain `git()` with no timeout.
- The Changes panel: `BranchBar.tsx:107` and `:125` and `FileList.tsx:121` invoke `git_push` (`src-tauri/src/git/commit.rs:157`) and `git_push_force` (`git/rebase.rs:136`) from the Desktop process, on a click.

What is recorded and who decides a gate:
- A gate has `decided_by` (`host_proto/task.rs:190`). `gate_decide` (`host/tasks.rs:509`) refuses every client but the Desktop (`:510`), then calls `gate_decide_by` (`:517`). The phone page reaches `gate_decide_by` only after its PIN check (`host/tasks/phone_web.rs:380-403`), with `by = "phone:<device id>"` (`:404`, `:417`). Every approval passes `refuse_unattended` (`tasks.rs:519-520`, H1). No other path decides a gate. The event `gate.decided` carries `decidedBy` (`tasks.rs:541`). The doc comments at `host_proto/task.rs:177` and `:189` ("decided only by the Desktop") are out of date since Phase 7. The phone page (`src-tauri/phone-web/app.js`) is served by the host, so it is always of the host's build.
- `store.gate_decide` (`host/store.rs:888-893`) changes only a `pending` gate, and the decision is final. A stage gate is unique per run and stage (`store.rs:164`, `INSERT OR IGNORE` at `:1269`).
- A rejected stage gate fails the stage and the run (`engine.rs:729`), and such a run cannot be resumed (`engine.rs:308`).
- The engine pass runs under the `sched` lock (`engine.rs:438` and others); `kick_run` (`engine.rs:429`) starts a pass on its own thread. Steps run in the root Task's folder (`engine.rs:922`).
- `store.busy_in` (`store.rs:1632`) counts every run not ended and every running Task in a folder.
- `review.pr_created` (`tasks/review.rs:34`) logs task, branch and url, not who confirmed.
- `ReviewOk` (`host_proto/msg.rs:638`) has `ahead` (a count), `files` (up to 2000 paths) and `branch`, not the commit list.
- The phone page's overview lists a gate as id, kind, task, title, run and stage (`phone_web.rs:622`), nothing of a push.
- The e2e asserts the exact arguments of `gate_decide` for gates that are not push gates: `e2e/app.spec.ts:1057`, `:1061`, `:1335`, `:1344`, `:9748`.

## 3. Behaviour

**A run holds nothing.** `gh_env` is deleted. A headless and an interactive run get no `GH_TOKEN`, no `GIT_CONFIG_*` and no helper. The default domain list loses `github.com` and `api.github.com` and keeps `codeload.github.com` and `*.githubusercontent.com` (anonymous downloads). A saved list loses those two names once; Settings › Agent says which names were dropped, and the user may add them back (a run still has no token). A run still makes commits in its own folder; `git push`, `gh` calls and clones of private repositories fail inside a fenced run, and the failure is the run's own. What a run can still reach when it is not fenced is in section 10.

**The push is a host operation, done one hardened way.** The host pushes and opens the pull request from its own process, never the run's, with the user's own `gh`/`glab` login and git credential helper from the user's global config. ikeTerm stores no forge token, and the Keychain rule (`.claude/rules/rust.md`) is unchanged. The same hardened code serves the workflow's push gate and the Desktop's "Tạo PR" button (`review.pr_create`): before any other git command it checks the folder's own git config against an allowlist (section 8.4) and refuses, naming the key, when anything else is set; it runs no hook of the folder; it pushes the approved commit, pinned by its hash, to the approved address; it only creates a branch on origin, never moves one.

**What is approved is what is pushed.** The gate is made from a review of the folder and keeps its `stamp`, its head commit and a hash of the PR text. The client that approves sends back the head, stamp and text hash it showed; a mismatch is refused and the gate stays pending with the fresh content. At approval the host reads the folder again before it records the decision; a different stamp refuses the approval. Work not committed yet is listed with the changed files, and is committed by the host with the PR title, hooks off, before the push; the push sends that commit, whose parent must be the approved head.
- A folder on the base's own branch (a run that committed on local `main`): the gate proposes a new branch name, editable, and the host makes the branch; it never pushes `main`.

**The gate.** A push gate shows before anything leaves:
- the push address of `origin` (a userinfo part or a token in the query is never shown or logged), the branch to push and whether it is new here, the base of the pull request, the short head commit;
- the commit list `base..HEAD`: short hash, subject, author, at most 50, with the total count; the changed paths, committed and not committed, at most 50, with the total and the line counts; a mark on each path a CI system runs (section 8.5);
- the pull request title and body, editable at the Desktop before approval.
Nothing is pushed or opened until the gate is approved. Rejecting leaves the branch local and ends the stage "not pushed".

**Who may decide.** The Desktop, and the phone page with its PIN, through the one existing path (`gate_decide_by`), exactly as for any other gate, except that a push that changes a CI path is approved by the Desktop only: the phone sees the push and the mark, and its approval is refused with a message; it may reject. Every approval passes `refuse_unattended`. The gate, the event `gate.decided` and the event of the push record the decider (`desktop`, `phone:<device id>`) and the Task and run. Editing the text and asking for a retry are the Desktop's only.

**What the host never does.** It never pushes to origin's default branch or to the base of the pull request, never pushes to a branch that already exists on origin (the gate says so when it is known, and the push itself refuses it), never force-pushes, never deletes a remote branch. A push that fails (the remote refuses, the machine has no git or `gh` login, a remote host) leaves the gate "approved, push failed" with the message, redacted; the branch stays local; a retry from the Desktop runs only the steps still needed.

**How a workflow asks.** A stage has a new field `push` (on or off), like its `gate` label. A stage with `push` on ends in a push gate after its steps; with a label too, the label names that one gate. A run never asks by writing text the host parses. Approval ends the stage when the push succeeded, with the pull request link on the gate and as the stage's note. Rejection ends the stage "not pushed" and the run goes on to its next stage. A stage with nothing to push ends with the note "nothing to push" and makes no gate.

**Workflows that push today.** None shipped does (section 2). A custom or imported workflow whose role says `git push` still starts; its push fails inside the run. The author turns `push` on for its last stage. The host does not rewrite or detect them.

**Other paths.** The Desktop's "Tạo PR" box (`review.pr_create`) now uses the hardened path (PM decision, section 7): hooks off, the allowlist, a pinned create-only push, an exact forge host. A folder whose config the allowlist refuses, a branch that already exists on origin, or a repository that needs its hooks (Git LFS) cannot be pushed from there any more; the message says to use the Changes panel, whose `git_push` keeps the folder's hooks and config and is unchanged. Terminal tabs keep the user's environment.

## 4. Stories

- As an owner, I can let a workflow run unattended, so that a bug or a hostile ticket text cannot push or open a pull request with my login.
- As a reviewer at the Desktop or on the phone, I see the branch, the commits and the files that will be pushed, so that I approve what I read.
- As a workflow author, I end a workflow with a push, so that the work reaches a pull request after approval.
- As an owner, I can read who approved each push in the event log.

## 5. Acceptance criteria

IKE-273 items: (1) AC1, AC2; (2) AC5, AC13; (3) AC3; (4) AC14, AC15; (5) AC7, AC16.

- AC1 (item 1): for a fenced run, no code path adds `GH_TOKEN`, `GIT_CONFIG_COUNT`, `GIT_CONFIG_KEY_*` or `GIT_CONFIG_VALUE_*` to the run. Check: Rust test on the process built by `start_process` and on `interactive::start`, with a stub `gh` on the `PATH` that prints a token; the child's environment has none of the names. (An unfenced run can read what the user can: section 10.)
- AC2 (item 1, Q4): `gh_env` no longer exists (a search under `src-tauri/src` finds nothing). `sandbox::state(...).defaults` and `settings(...)` for a data folder with no `sandbox.json` hold neither `github.com` nor `api.github.com`, and hold `codeload.github.com` and `*.githubusercontent.com`. A `sandbox.json` saved before (no `domainsV`) that lists them loads without them and `state(...).dropped` names them; after `set`, a list where the user added `github.com` back keeps it and `dropped` is empty. Settings › Agent shows the dropped names. Check: `sandbox.rs` tests; the real-sandbox tests that use `github.com` as their sample (`sandbox.rs:484`, `544`) switch to another domain; e2e for the Settings line.
- AC3 (item 3): a push gate's `push` holds the push address with no userinfo and no token, the branch, whether it is new here, the base, the head commit, the commit list (at most 50 plus the total), the changed paths (at most 50 plus the total, each marked committed, not committed, CI), the line counts, the PR title and body, and the text hash. Check: Rust test against a bare origin whose URL is `https://u:tok@host/x.git`; the gate, every event and the log have no `tok`.
- AC4: while the gate is pending or rejected, the remote has no new branch and no pull request was made. Check: Rust test with a bare origin and a stub `gh` that records its calls (as `git/review.rs` tests do).
- AC5 (item 2): after approval the remote has the branch at exactly the approved commit (or the host's commit of the listed work, whose parent is the approved head), pushed as `<sha>:refs/heads/<b>` to the gate's address with `--no-verify` and the create-only lease `--force-with-lease=refs/heads/<b>:`; no `--force` and no other lease form; a commit made in the folder after approval is not pushed; the gate holds the pull request link. A second decision on the gate is refused (`Exists`, `tasks.rs:525`). Check: Rust test `allowlist_refuses_core_worktree_and_pushes_approved_sha_only` and the same setup.
- AC6 (Q6): the host refuses, with no push, a branch equal to origin's default branch or the base (short name or `origin/` name), a name that `check-ref-format --branch` rejects, one that starts with `-`, and a branch that exists on origin and is not the base: at the gate when the last fetch knows it (`blocked`, with a message saying the branch is already on origin and to push it from Changes), and at the push by the lease when it does not. At `gate.push_edit` and inside the shared push (so `review.pr_create` too). Check: Rust tests.
- AC7 (item 5): the event log has `decidedBy` on `gate.decided`, and `push.done` (task, run, gate, branch, link, the sha pushed, `by`) or `push.failed` (task, run, gate, branch, `by`, the message redacted); never the remote's userinfo, a token, the PR title or body. `review.pr_created` gains `by`. Check: Rust test reads the log after an approval by `desktop` and by `phone:x`.
- AC8 (H1 rule): an approval of a push gate by `phone:x` that `unattended_refusal` refuses (host unfenced, `allow_unfenced` off) changes nothing and logs `unattended.refused`. Check: the existing pattern in `engine_tests.rs:1570`.
- AC9 (Q7): a push that fails (a bare origin whose `pre-receive` hook refuses; and a stub `gh` that fails as not logged in) leaves the gate approved with `push.error` holding a message that says the host could not push and git's or `gh`'s words, redacted; the branch stays local; `gate.push_retry` after the cause is fixed finishes, also when the gate listed work not committed (the host's own commit, recorded as `committed`, is accepted), and does not push again when only `gh` had failed (origin already has the branch at the pinned sha: the push is skipped, the PR is made). The same retry through `review.pr_create` (no gate) finishes. Check: Rust tests, origin URL with `u:tok@`, a folder with one file not committed; a stub `gh` that fails once, on both paths.
- AC10: a folder with other work still going in it (another run, a running Task) cannot be pushed: the approval is refused and the gate stays pending; the gate's own run and its Tasks do not count. Check: Rust test.
- AC11: the push gate shows in the Agents run view (`WorkflowRunsView`) in Vietnamese (`tr(...)`) with English in `src/lib/en.ts`, in the states loading, host not ready, pending, blocked, pushing, failed (with retry), done (with the link) and rejected, and with the CI mark; the inline Approve of a stage gate is not offered for a push gate, which is approved from its dialog; approve, reject, retry and the text fields work by keyboard. Check: `src/lib/pushGate.check.ts` and `e2e/push-gate.spec.ts`.
- AC12 (manual, macOS): a real workflow with `--model claude-haiku-5-5` ends at the push gate; the Desktop shows the commits; approving pushes a temporary branch to the private test repository `iketerm-qa-sandbox` and opens the PR, which is then closed with its branch deleted. A `git push` typed by the run fails. For the phase QA round.
- AC13 (item 2, manual): see AC12; the host process, not the run, held the credential. Check: the run's environment dump taken in the same run has no `GH_TOKEN`.
- AC14 (item 4, Q2): an engine test on the `fake` runtime: a workflow whose last stage has `push` on stops at a pending stage gate with `push` set, from the fake run's folder; approving ends the stage succeeded with the link as its note and the run `succeeded`; rejecting ends the stage succeeded with the note "not pushed", the run goes on, and nothing is on the remote; a stage with nothing to push makes no gate.
- AC15 (item 4): the shipped workflows, and a workflow with no `push`, run exactly as before (no push gate made): the existing `engine_tests.rs` stay green with no change but `push: false` in `Stage` literals. A stage JSON without `push` parses; a stage with `push` off serializes with no `push` key; a gate row from before store step 27 reads with no `push`; `gate.decide` without `head`, `stamp`, `textHash` still decides a gate that is not a push gate. Check: `host_proto` and `store.rs` tests; the five e2e assertions of section 2 stay unchanged.
- AC16 (item 5, Q3): the phone page with the PIN approves a push gate with no CI path through `phone_web` exactly as the Desktop: `decided_by` and `push.done` say `phone:<device id>` (the paired device's id, never its name, IKE-317; the name is the `name` field of the `phone.web_decided` event; rows written before keep what they had). The overview holds the whole payload (address, branch and whether it is new, base, short head, every subject up to 50 with the total, every changed path up to 50 with the total and its marks, full title and body, `blocked`), and the page shows it, the body as text it cannot edit. `gate.decide` from any client but the Desktop (`rule:<id>`, `extension:<id>`, `bot`, `discord`, `plan:<id>`, a run's hook) is refused and the gate stays pending. `gate.push_edit` and `gate.push_retry` are the Desktop's only. Check: Rust tests over each name, as `engine_tests.rs:1570` and `phone_web.rs:969`.
- AC17: approval is bound to the folder: if the folder changed (a new commit or file) after the gate was made, the approval records nothing, pushes nothing and the gate stays pending with the new content (event `gate.updated`); if it changed after approval and before a retry (anything but the host's own commit of the listed work, with a clean folder), the retry pushes nothing and the gate is pending again with the new content. Check: Rust test, bare origin.
- AC18 (manual, Windows and Linux): the same host push works with the user's own credential helper; Windows has no sandbox, so only the push path is checked. Not verified in the build.
- AC19 (both paths): the shared push runs no hook of the folder (`checkout -b`, `commit`, `push` with `core.hooksPath` = an empty host folder and `--no-verify`), and refuses before any other git command, naming the key, when the folder's own config files (read with `--no-includes` from the host's own folder, and read again before `status`, `checkout`, `add`, `ls-remote`, `push` and `gh`/`glab`) set a key not on the allowlist of section 8.4: `core.worktree`, `include.path`, `credential.helper`, `commit.gpgsign`, `user.signingkey`, `url.<x>.insteadof`, a remote's `pushurl` and a remote named like an address each refuse; `remote.upstream.url`, `remote.origin.gh-resolved`, `core.hookspath` and `blame.*` do not. Check: Rust tests: a `pre-push` and a `post-checkout` hook that write a file do not run; a local `credential.helper` refuses with no push and no `gh` call; the same through `review.pr_create`.
- AC20 (Q5): the PR title defaults to the root Task's title and the body to the stage's step answers (their summaries), or the Task's prompt when there are none, cut to 16 KiB; `gate.push_edit` changes them while the gate is pending; the phone approves the saved text. Check: Rust test and the e2e.
- AC21 (M2, PM decision): a push whose changed paths include a CI path (section 8.5), among the first 50 or beyond, has `ci: true`; its approval by `phone:<device id>` is refused (`Forbidden`, with a message that it is approved at the Desktop) and the gate stays pending; a rejection from the phone is recorded; the Desktop approves it. Check: Rust test with `.github/workflows/x.yml` changed.
- AC22 (B4): an approval is bound to what the client showed. `gate.decide` on a push gate must carry all three of `head`, `stamp`, `textHash` equal to the gate's, or none; a mismatch or only some of them is refused (`InvalidArgs`), records nothing and leaves the gate pending with its current content; with none of the three it is accepted only when the gate's `rev` is 0 (never refreshed or edited since it was made). Check: Rust test `stale_phone_approval_after_update_is_refused` (the phone page approves with the values of an overview read before a `gate.push_edit`); e2e asserts the exact arguments of a push approval.
- AC23 (B2): building a gate in a folder whose local config has `filter.x.clean = "touch $T/pwn; cat"`, with a `.gitattributes` line for it and a changed tracked file, refuses the gate (`blocked`, naming `filter.x.clean`) and `$T/pwn` does not exist. Check: Rust test.
- AC24 (B3): a push gate is built off the engine lock and every git command of the build has a timeout: with a stub `git` (the test's program override) that sleeps past the cap, another run's `engine_pass` still finishes and the gate ends `blocked` with the timeout message; with `include.path` pointing at a FIFO, the allowlist refuses at once (`--no-includes`). Check: Rust tests.
- AC28: a `blocked` gate can clear: after the cause is fixed (a key removed from the config), "Kiểm tra lại" at the Desktop (`gate.push_retry` on a pending gate) builds the payload again, `blocked` is gone, `rev` rises, and the gate can be approved. Check: Rust test and the e2e.
- AC25 (M3): the forge is the exact host of origin's fetch and push addresses, which must be the same host: `github.com` or `gitlab.com`, or another host only when `gh auth status --hostname <h>` (or `glab auth status --hostname <h>`) succeeds; `github.com.evil.example` and a fetch/push host pair that differs are `blocked`. `gh`/`glab` get `--repo <host>/<owner>/<name>` from the gate's address and run in a host folder, not the repo. Check: Rust tests with a stub `gh` that records its arguments and working folder.
- AC26 (M5): the host's `git`, `gh` and `glab` run by absolute path, found on a PATH with no relative entry and no entry inside the folder; their environment has none of the removed names of section 8.6, keeps `HOME` and `SSH_AUTH_SOCK`, and sets `GIT_TERMINAL_PROMPT=0`, `SSH_ASKPASS_REQUIRE=never`, `GCM_INTERACTIVE=never`; a stub `ssh` grandchild that keeps the output pipe open does not hold the call past its timeout plus 2 s. `redact` removes `user:pass@`, percent-encoded userinfo (`u%40x:t%3A@`) and the values of `access_token`, `private_token`, `oauth_token`, `token` query parameters. Check: Rust tests (the pipe test on all three CI systems).
- AC27 (LFS): a folder whose local config has `filter.lfs.*` (refused by the allowlist) or whose tracked `.gitattributes` files hold `filter=lfs` is `blocked` with a message that LFS files must be pushed from Changes. Check: Rust test.

## 6. Out of scope

- Pushes the user makes by hand from the Changes panel (`git_push`, `git_push_force`) or a terminal tab.
- Pushing to a branch that already exists on origin from the host (update of an open pull request): the user pushes it from Changes.
- Picking another base at the gate: it is origin's default branch.
- GitLab or another forge login for a run: a run never had one. `gitlab.com` stays in the default domain list.
- A narrow per-project token the user creates (option (c) of D2); a secret scanner on the diff or the PR body; reading files outside the project (H2c, IKE-274).
- A push from a clean host-owned clone (option (c) of 8.1 "hardening").
- Merging a pull request, deleting a remote branch, tags.
- Detecting a custom workflow whose role text says `git push`.
- A push gate on a host older than this build: the Desktop's workflow with `push` on is refused by such a host (`deny_unknown_fields`), with its error shown.
- Uploading Git LFS objects from the host.

## 7. Decisions (PM, 2026-12-10)

- **Q1. When the push gate asks:** on every push. One gate is one push; a retry of a failed push is the same approved content, not a new push.
- **Q2. How a workflow asks:** a new field `push` on the stage, like the existing `gate` field, never by the run's text.
- **Q3. Phone:** the phone approves the push gate exactly like the Desktop, as other gates today: the PIN path of `phone_web.rs:380-403` calls `gate_decide_by` with `phone:<device id>` (`:404`, `:417`), which applies `refuse_unattended` (`tasks.rs:519-520`) and writes `decided_by` (`store.rs:893`). It is reused, with the binding of AC22. Amended after the security review (2026-12-10): **a push that changes a CI path is approved by the Desktop only**; the phone sees it with its mark and may reject it. Every other push the phone approves exactly like the Desktop.
- **Q4. Domains:** drop `github.com` and `api.github.com` from a run's domains; keep `codeload.github.com` and `*.githubusercontent.com`; clean the saved lists once, with a note in Settings. `sandbox.json` is a file, so "once" is a marker in that file (section 8.2), not a host store step.
- **Q5. PR text:** title and body pre-filled from the Task and the run's final answer, editable at the gate.
- **Q6. Branches:** the host never pushes the default or the base branch and never forces; work on `main` needs a new branch name.
- **Q7. Remote host or no login:** the push fails with a clear message, the branch stays, a retry works.
- **One hardened push (after the security review, 2026-12-10):** the Desktop's `review.pr_create` uses the same hardened function as the push gate (hooks off, allowlist, pinned push). The Changes panel stays for a push that needs the folder's hooks.

## 8. Design

### 8.1 Options weighed

- **Where the push data lives.** (a) A new `GateKind::Push`: clear, but `GateKind` is a closed enum (`host_proto/task.rs:50`) and `kind = 'stage'` is fixed in `store.rs:1259/1273/1280`, `workflows.ts:285` and `WorkflowRunsView.tsx:129`; a Desktop and a host of different builds would fail to read each other's gates. (b) **Chosen:** a stage gate with an optional `push` payload in a new nullable column. Cost: an older Desktop shows a push gate as a plain stage gate; its approval carries no `head`/`stamp`/`textHash`, so it is accepted only while `rev` is 0 (AC22).
- **How the edited text reaches the host.** (a) Title and body on `gate.decide`: the phone could not edit them anyway. (b) **Chosen:** a Desktop-only `gate.push_edit` saves them on the pending gate (and raises `rev`); `gate.decide` carries only what binds the decision (`head`, `stamp`, `textHash`), optional on the wire.
- **Where the gate is built and the push runs.** Inside the engine pass (under `sched`) or inside `gate_decide_by` (the phone's HTTP request), git would hold either with no limit. **Chosen:** both on threads of their own (the `self.me.upgrade()` pattern of `kick_run`, `engine.rs:430`), every command with a timeout; each thread writes the gate and kicks the run; `finish_stage` only reads.
- **Rejection.** (a) As any stage gate: the run fails and cannot be resumed (`engine.rs:729`, `:308`). (b) **Chosen:** the stage succeeds with the note "not pushed" and the run goes on: not pushing is a normal outcome. A stage with both a label and `push` follows (b); no shipped stage has `push` on, so the shipped labels ("Approve the result and open the merge request", `frameworkSeed.ts:319/345/517`) keep failing the run on reject.
- **A retry after the host committed.** The stamp hashes HEAD and status (`git/review.rs:98`), so after the host's own commit the folder never matches the stamp. (a) Every retry asks again. (b) **Chosen:** the gate keeps `committed`; a retry is allowed when the stamp is unchanged, or when HEAD is `committed`, its parent is the approved head and the folder is clean; anything else reopens the gate. The push always sends the pinned sha, so nothing unapproved leaves.
- **The one-time domain cleanup.** (a) Rewrite `sandbox.json` on load: a write in a read path. (b) **Chosen:** `set` writes `"domainsV": 1`; `load` of a file without it drops the two names in memory and `state` reports them as `dropped`, until the user saves.
- **Hardening the host's git in a folder a run wrote.** (a) A deny list of local keys: the review found keys it missed (`core.worktree` makes the host commit and push files outside the folder). (b) **Chosen:** an allowlist checked before any other git command, hooks off, a fixed `-c` set, the pinned create-only push to the re-read address, an exact forge host, a cleaned environment. (c) A push from a clean host-owned clone: strongest, a new path, out of scope.
- **The hand path (`review.pr_create`).** (a) Keep it as it was. (b) **Chosen by the PM:** one hardened function for both; the Changes panel stays for hooks.

### 8.2 Rust (`src-tauri/`)

**Credential and domains (`host/runtime/claude/sandbox.rs`, `runtime/claude.rs`, `runtime/claude/interactive.rs`, `host_proto/msg.rs` for `dropped` only). Task T1a.**
- Delete `gh_env` (`sandbox.rs:174-196`) and its loops at `claude.rs:776` and `interactive.rs:158`. Fix the comment at `sandbox.rs:234` that says `gh` gets its token from the host.
- `DOMAINS` loses `github.com` and `api.github.com`. `const DROPPED: &[&str] = &["github.com", "api.github.com"]`.
- `load`: parse the file to a `serde_json::Value` first; when it has no `domainsV`, remove `DROPPED` from `domains` and remember what was removed. `state` fills `SandboxState.dropped`. `set` writes the body with `"domainsV": 1`. `SandboxSet` gets no new field.
- `SandboxState` gains `#[serde(default, skip_serializing_if = "Vec::is_empty")] pub dropped: Vec<String>`.
- Add `"no-hooks"` to `HOST_FILES` (the empty host folder of 8.6; a run cannot write it).
- Tests: AC1 (stub `gh`), AC2; switch the samples at `sandbox.rs:484`, `544`.

**Protocol (`host_proto/task.rs`, `host_proto/msg.rs`, `host_proto/workflow.rs`). Task T1b.**

```rust
// task.rs
pub struct Gate { /* as now */ #[serde(default, skip_serializing_if = "Option::is_none")] pub push: Option<PushGate> }

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct PushGate {
    pub remote: String,           // origin's push address, redacted; fetch and push host are the same (8.5)
    pub branch: String,           // the branch to push; when `new_branch`, the name the host makes
    pub new_branch: bool,         // the folder is on the base's or the default's branch
    pub base: String,             // origin/<name>
    pub head: String,             // full sha of HEAD when the gate was made or refreshed
    pub stamp: String,            // ReviewOk.stamp
    pub text_hash: String,        // sha256 hex of "{title}\0{body}\0{branch}"
    pub rev: u32,                 // 0 when made; +1 on every refresh or edit
    pub commits: Vec<PushCommit>, // newest first, at most 50
    pub total: u32,               // commits base..HEAD
    pub paths: Vec<PushPath>,     // changed paths, committed and not, at most 50, CI paths first
    pub paths_total: u32,
    pub added: u32, pub removed: u32,
    pub ci: bool,                 // any changed path (all of them, not only the 50) is a CI path
    pub title: String,            // one line, 1 to 200 bytes
    pub body: String,             // at most 16 KiB
    #[serde(default, skip_serializing_if = "Option::is_none")] pub blocked: Option<String>,   // why it cannot be approved now
    #[serde(default)] pub pushing: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub committed: Option<String>, // sha of the host's commit of the listed work
    #[serde(default, skip_serializing_if = "Option::is_none")] pub pushed: Option<String>,    // sha the remote accepted
    #[serde(default, skip_serializing_if = "Option::is_none")] pub url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub error: Option<String>,     // redacted, at most 2000 bytes
}
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PushCommit { pub hash: String, pub subject: String, pub author: String } // short hash; subject at most 200 bytes
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PushPath { pub path: String, pub committed: bool, pub uncommitted: bool, pub ci: bool }

// msg.rs: gate.decide gains the binding, optional on the wire
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GateDecide {
    pub id: String,
    pub approve: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub head: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub stamp: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")] pub text_hash: Option<String>,
}
#[derive(Serialize, Deserialize, Debug, Clone, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GatePushEdit { pub id: String, pub title: String, #[serde(default)] pub body: String, #[serde(default)] pub branch: Option<String> }
// Command: #[serde(rename = "gate.push_edit")] GatePushEdit(GatePushEdit) -> GateOk
//          #[serde(rename = "gate.push_retry")] GatePushRetry(IdRef)     -> GateOk (answered at once; the push runs on its thread)
```
- `host_proto/workflow.rs` `Stage` gains `#[serde(default, skip_serializing_if = "std::ops::Not::not")] pub push: bool` (it has `deny_unknown_fields`, so the Desktop omits it when off).
- Fix the doc comments at `task.rs:177` and `:189`: the Desktop or a phone with the PIN.
- Every `Gate { .. }`, `Stage { .. }` and `GateDecide { .. }` literal in `src-tauri` gains `push: None` / `push: false` / `..` the three `None`.

**Store (`host/store.rs`). T1b.** Before writing it, `git fetch` and check `origin/main` has no store step 27 from another session; take the next free number if it has. Step 27: `"ALTER TABLE gates ADD COLUMN push TEXT;"` (JSON of `PushGate`; null for every gate from before). `GATE_SELECT` and `gate_row` read it; JSON that does not parse reads as `None` (no `unwrap`). `gate_ensure_stage(task, run, stage, label, push: Option<&PushGate>)`. `gate_push_set(id, &PushGate) -> Result<bool, String>` writes the payload of any state. `gate_push_reopen(id, &PushGate) -> Result<bool, String>` sets an `approved` push gate with no `url` back to `pending` (decided_at and decided_by null). At host start, `gates_push_interrupted()` turns every `pushing` payload into `pushing: false, error: "the host stopped during the push; retry"`. `busy_in(cwd, except_run: Option<&str>)` leaves out that run, its root Task and the Tasks with that `run_id`; `tasks/review.rs:29` passes `None`. Tests: a step-26 database with a stage gate reads after step 27 with `push: None`; round trip of a payload.

**Hardened git (`git/hardened.rs` new, `git/review.rs`, `fetch.rs`). T1b.** See 8.4 to 8.6. `git/review.rs`: every git call of `read`, `file_diff` and `create_pr` goes through `hardened::git(top, args, secs)`; `read` and `file_diff` start with `hardened::config_refusal(folder)` and give its message as `blocked` (read) or an error (diff). `create_pr` becomes the one push of both paths: it takes `PrAsk { stamp, head, base, branch, title, body, committed, pushed }`, and returns `Result<PrDone { branch, url, committed, pushed }, PrFail { message, committed, pushed }>`, every message through `redact`. Steps, each only when still needed: allowlist; re-read (stamp or the `committed` rule of 8.1); `branch_refusal`; forge check (8.5); LFS check; `checkout -b` when `new_branch`; `add` and `commit --no-verify` of the listed paths, checking the new commit's parent is the approved head; `git ls-remote <URL> refs/heads/<b>` (hardened, timed): equal to the target sha, the push is skipped (it landed before: a retry after the PR step failed, also on the hand path and after a host stop); absent, the push of 8.4; another sha, refused ("the branch is already on origin"); `pushed` on the gate is only a record; `git config branch.<b>.remote origin` and `branch.<b>.merge refs/heads/<b>` (in place of `-u`); `open_pr` and `pr create` with `--repo`. `branch_for(title, fallback)` and `branch_refusal(top, base, name)` as before (refusal adds "exists on origin": `refs/remotes/origin/<name>` is known). `push_view` gives the commit list (`log --no-show-signature --format=%h%x00%s%x00%an -n 50`) and the changed paths with their marks.

**Engine and tasks (`host/tasks/engine.rs`, `host/tasks/push.rs` new, `host/tasks.rs`, `host/tasks/review.rs`, `host/server.rs`). T1b.**
- `finish_stage` (`engine.rs:713`): when `def.push`: a stage gate exists, read its state (as below); none, and nothing built yet, then `push::build_later(root, run, stage)` and return `Flow::Wait`. `build_later` keeps an in-memory set of `(run, stage)` being built (one thread each), and on its thread: `review::read` (hardened, timed), the payload, then nothing to push (`ahead == 0 && files.is_empty()`) is kept in an in-memory map as "nothing" (the next pass ends the stage with the note "nothing to push", no gate), else `gate_ensure_stage(..., Some(&payload))`, `gate.created`, `wfrun.gate` reaction; then `kick_run`. A host restart loses the map and the set; the next pass builds again. Title = root Task title; body = the stage's `results` summaries joined by a blank line, else the Task's prompt; branch = `r.branch` or, when `on_base`, `branch_for(title, run.id)`. Label = `def.gate` trimmed, else "Push". Gate states: `Pending` waits; `Rejected` ends the stage succeeded with the note `NOT_PUSHED` ("not pushed") and the run goes on; `Approved` with `url` ends the stage succeeded with the url as its note; `Approved` without `url` waits.
- `gate_decide_by` (`tasks.rs:517`): for a push gate and `a.approve`, before `store.gate_decide`, in this order: `refuse_unattended`; `by` starts with `phone:` and `push.ci`: `Forbidden` ("a push that changes CI files is approved at the Desktop"); the binding (AC22): any of `head`, `stamp`, `text_hash` given and different, or none given and `rev > 0`: `InvalidArgs` ("the push changed; look again"); not busy (`busy_in(cwd, Some(run))`) else `InvalidArgs`; `push::before_approve`: allowlist, re-read with timeouts, recompute `blocked` (the stamp does not cover config); a different stamp or a `blocked` writes the new payload with `rev + 1` (`gate_push_set`), announces and logs `gate.updated`, and returns `InvalidArgs` with the reason. ponytail: the re-read runs on the caller's thread (the phone's request, the server's thread) with the 60 s cap; move it to the push thread if it is slow. After the decision is recorded, `push::start(gate, by)`: sets `pushing`, spawns a thread that calls `create_pr` with the gate's values, writes `url`/`pushed`/`committed` or `error` (prefixed "the host could not push: ", redacted), logs `push.done` / `push.failed`, announces `gate.pushed`, and `kick_run`. The phone's path and the Desktop's are the same function. Rejection runs none of the checks.
- `gate_push_edit(a, client)`: Desktop only; a pending push gate; title one line of 1 to 200 bytes; body at most 16 KiB; `branch` only when `new_branch`, checked by `branch_refusal`; `rev + 1`, a new `text_hash`. Logs `gate.updated` without the text.
- `gate_push_retry(a, client)`: Desktop only. On an approved push gate with no `url` and not `pushing`: `push::start(gate, "desktop")`. On a pending push gate ("Kiểm tra lại", AC28): build the payload again on a thread (as `build_later`), keep the edited title, body and branch, write it with `rev + 1`, announce `gate.updated`. Answered at once with the gate as it is.
- `announce_gate` (`tasks.rs:538`): the log line of a push gate gains `"push": {branch, head, remote, ci, rev}`, never title or body. New log and watcher kinds: `gate.updated`, `gate.pushed` (a `TaskEvent` with the gate), and log only: `push.done {task, run, gate, branch, url, sha, by}`, `push.failed {task, run, gate, branch, by, error}`.
- `review_pr_create` (`tasks/review.rs`): `ReviewPrCreate` gains `#[serde(default)] head: Option<String>` (from `ReviewOk`, which gains `head`); `None` (an older Desktop) pins the HEAD of the re-read whose stamp matched; calls the hardened `create_pr`; the log gains `"by": client`.
- `host/server.rs`: route `gate.push_edit` and `gate.push_retry` like `GateDecide` (`server.rs:277`).
- `host/tasks/phone_web.rs`: the overview (`:622`) adds the whole `push` payload of a push gate; the decision body (`:377`) reads optional `head`, `stamp`, `textHash` and passes them in `GateDecide`. `src-tauri/phone-web/app.js` shows the payload (address, branch and "mới" when new, base, short head, the subjects with the total, the paths with their marks and the total, title and body as text), marks CI paths and says such a push is approved at the Desktop (Approve off, Reject on), and sends the three values of the payload it shows.
- Desktop commands (`pty_host.rs`, `lib.rs`): `gate_decide(host_id, id, approve, head: Option<String>, stamp: Option<String>, text_hash: Option<String>)`; `gate_push_edit(host_id: Option<String>, id: String, title: String, body: String, branch: Option<String>) -> Result<Gate, String>`; `gate_push_retry(host_id: Option<String>, id: String) -> Result<Gate, String>`; `host_review_pr_create` gains `head: Option<String>`.

### 8.3 Frontend (`src/`). Tasks T1a-ui and T2.

- T1a-ui: `src/components/SandboxGuard.tsx`: when `dropped` is not empty, one line naming the names dropped from the run's domains and that they can be added back. Words in `src/lib/en.ts`.
- `src/lib/tasks.ts`: `Gate.push?: PushGate`, `PushGate`, `PushCommit`, `PushPath` mirroring 8.2 (camelCase, optional fields optional).
- `src/lib/framework.ts`: `Stage.push?: boolean`; `src/lib/workflows.ts:110`: send `push: true` only when on. `waitingFor` (`workflows.ts:281`) adds `{ kind: "push"; stage; gate; label }` for a push gate that is pending, or approved with no `url` (pushing or failed), while the run runs; `kind: "gate"` stays for the others.
- `src/lib/pushGate.ts` (pure) + `src/lib/pushGate.check.ts` (added to the `check` script): `pushStatus(g: Gate): "pending" | "blocked" | "pushing" | "failed" | "done" | "rejected" | null`; `decideArgs(g: Gate, approve: boolean): { id; approve; head?; stamp?; textHash? }` (the three values only for a push gate, taken from the payload shown); `branchHint(name, base): string | null` (empty, `-` first, spaces, `..`, equal to the base; the host decides); `textProblem(title, body)` (sizes of 8.2).
- `src/lib/useWorkflowRuns.ts`: `decide` sends `decideArgs`; `pushEdit`, `pushRetry`; gate events `gate.updated` and `gate.pushed` upsert the gate by id like `gate.decided`. `src/lib/useHostTasks.ts` is unchanged (it lists no stage gate).
- `src/components/PushGateDialog.tsx` (new): opened from the stage in `WorkflowRunsView.tsx` with "Xem và duyệt push"; shows address, branch (input when `newBranch`), base, short head, the commit list with the total, the changed paths with the CI mark and the total, line counts, title and body (`Input`, `Textarea` of `src/components/ui/`). Approve saves with `gate_push_edit` when the text changed (then uses the returned gate's values), then `gate_decide` with `decideArgs`. A `gate.updated` or an `InvalidArgs` answer shows the new content and the message. States: loading, host not ready (buttons off, the reason shown), blocked (reason, Approve off, "Kiểm tra lại" calls `gate_push_retry`), empty commit list (only work not committed), pushing, failed (message, "Thử lại" calls `gate_push_retry`), done (the link, opened with the app's link opener), rejected, call error. Esc closes; Enter in the title approves; every button reachable by Tab.
- `src/components/WorkflowRunsView.tsx`: a push gate shows a footer with the status and the button that opens the dialog, never the inline Approve of `:174`.
- `src/components/TaskReviewDialog.tsx`: sends `head` from the review to `host_review_pr_create`; shows the hardened path's refusals as they come (no new state).
- `src/components/settings/StageEditor.tsx`: a switch "Kết thúc bằng push (cần duyệt)" beside the gate label. `settings/FrameworkPanel.tsx` and `settings/WorkflowCanvas.tsx`: a mark on a stage with `push` (the gate mark's style).
- Every new word through `tr(...)`, English in `src/lib/en.ts`.

### 8.4 The folder's config allowlist and the pinned push

**Allowlist, checked first (as built, `git/hardened.rs` `ALLOWED` and `allowed`).** The host finds the git folders itself (the first `.git` up from the folder, its `commondir`), without running git there, and reads each config file (`<common>/config`, `<gitdir>/config.worktree`, `<common>/config.worktree`) with `git config --file <f> --list --no-includes --name-only -z`, run from the host's own empty folder: git reads a repo's config with its includes as it starts, so an include of a pipe would hold any git run inside the repo. A config path that is not a plain file refuses. Then `git rev-parse --path-format=absolute --git-dir --git-common-dir` must name the same folders, else it refuses as `core.worktree / .git` (a `.git` file pointed elsewhere, `core.worktree`). Allowed keys:
- `core.{repositoryformatversion, filemode, bare, logallrefupdates, ignorecase, precomposeunicode, symlinks, hookspath}` (`hookspath` is overridden by the host's own on every command);
- `extensions.{worktreeconfig, refstorage, objectformat}`; `user.{name, email, username}`; `blame.*`;
- `branch.<name>.*` except `pushremote`;
- `remote.<name>.{url, fetch, gh-resolved, glab-resolved-head, glab-resolved-base}`, where `<name>` is letters, digits, `.`, `-`, `_` only: a remote named like an address would take that address over in `ls-remote` and `push`.

Any other key refuses, naming it, with "push it by hand from Changes, or remove that key". Why each kind is out: `core.worktree` would make the host commit and push files outside the folder (`~/.ssh`); `include.path`, `credential.*`, `url.*`, `filter.*`, `core.sshcommand`, a remote's `pushurl`, `receivepack`, `uploadpack`, `proxy`, `vcs`, `promisor`, `mirror`, `push`, and `extensions.partialclone` each run a program or move the login or the push; `commit.gpgsign`/`user.signingkey` are off by the fixed set. `remote.upstream.url` and `*.gh-resolved` are no longer refused (the first draft did; `gh` writes the second itself). Checked against the owner's 21 local repos: none is refused.

**Rechecked.** The allowlist runs again (`Git::recheck`) just before `status`, `checkout -b`, `add`, `ls-remote`, `push` and `gh`/`glab`: a key written after the first check stops the push there. The global and system config stay as they are (`GIT_CONFIG_GLOBAL`/`SYSTEM` are not blanked): the user's credential helper lives there. The checks are on what the run can write, the folder's own config.

**The hardened `-c` set** on every git command of the path: `-c core.hooksPath=<data>/no-hooks -c core.fsmonitor=false -c protocol.allow=never -c protocol.https.allow=always -c protocol.ssh.allow=always -c push.recurseSubmodules=no -c commit.gpgSign=false --no-optional-locks --no-replace-objects -c diff.ignoreSubmodules=dirty -c submodule.recurse=false -c diff.submodule=short -c gc.auto=0 -c maintenance.auto=false` (never into a nested repo: its own config could run a filter), plus `-c core.sshCommand="ssh -o BatchMode=yes"` only when neither `GIT_SSH`/`GIT_SSH_COMMAND` nor any config scope names the user's own ssh command. `<data>/no-hooks` is an empty folder the host makes in its data folder (a run cannot write it).

**The push.** `git <hardened> push --no-verify --porcelain <URL> <sha>:refs/heads/<b>`, with `--force-with-lease=refs/heads/<b>:` (create only: refused when `<b>` exists on origin). `<URL>` is origin's push address read again just before; it must equal the gate's `remote` once redacted, and be `https://`, `ssh://` or `user@host:`; anything else is `blocked`. `<sha>` is the approved head, or the host's commit of the listed work. The branch in the folder may hold later commits: they do not go.

**LFS.** With hooks off, Git LFS uploads nothing. As built: `git check-attr -z --stdin filter` over the changed paths; any path with `filter` set (`lfs` or another, a new `.gitattributes` in the change included) makes the gate `blocked` ("push it from Changes"). A local `filter.lfs.*` is refused by the allowlist.

### 8.7 As built (differences from 8.2 to 8.6)

- **Address binding on both paths.** `ReviewOk.remote` holds origin's push address, redacted. `ReviewPrCreate.remote` sends it back; a missing or different one is refused ("update ikeTerm" / "look again"). An older Desktop cannot make a PR through a new host until it updates: on purpose.
- **Nested repos.** A changed gitlink (mode 160000) between the merge base and the working tree makes the gate `blocked`.
- **Paths on stdin.** `hash-object --stdin-paths`, `add --pathspec-from-file=- --pathspec-file-nul`, `check-attr --stdin`: no command-line limit (32K on Windows). A changed file whose name holds a line break makes the gate `blocked`.
- **The stamp covers link targets** (`read_link` of each changed link): a link pointed elsewhere after the review is not pushed.
- **One decision write.** `store.gate_decide_push` records the decision and `pushing` in one `UPDATE`.
- **A gate of an ended run** is refused with `Exists` ("the run of this gate has ended").
- **Retry record.** `push.done` and `push.failed` carry `retriedBy` when the push was a retry.
- **`fetch::run_capped`.** stdin is written by its own thread; the output readers are waited for only until the deadline (2 s after the child exits), so a grandchild holding the pipe cannot hold the call.
- **Old git.** `--path-format` needs git 2.31; an older git fails the folder check, and the host never pushes (blocked with git's message).

### 8.5 Forge and CI paths

**Forge.** `forge()` takes the exact host of origin's fetch and push addresses (after `user@`, before `:` or `/`, lower case), which must be the same host. `github.com` is GitHub and `gitlab.com` GitLab; another host is accepted only when `gh auth status --hostname <h>` (else `glab auth status --hostname <h>`) succeeds, and is that forge. Anything else is `blocked` ("origin is not a forge this host is logged in to"). `gh pr list|create` and `glab mr list|create` get `--repo <host>/<owner>/<name>` (from the gate's address) and run with the current folder set to `<data>/no-hooks`, not the repo.

**CI paths** (`const CI_PATHS` in `git/hardened.rs`, for the review to adjust): `.github/workflows/`, `.github/actions/`, `.gitlab-ci.yml`, `.gitlab/ci/`, `.circleci/`, `azure-pipelines*.yml`, `.azure-pipelines/`, `Jenkinsfile`, `.buildkite/`, `.drone.yml`, `.travis.yml`, `bitbucket-pipelines.yml`. `ci` is computed over every changed path, not only the 50 listed; CI paths are listed first.

### 8.6 The environment of the host's git, gh and glab

- Program: `git`, `gh`, `glab` resolved once per call to an absolute path from the login PATH (`pty::login_path`) with relative entries and entries inside the folder dropped; not found is an error naming the program (Q7's "this host has no git or gh login").
- Removed: `GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE`, `GIT_OBJECT_DIRECTORY`, `GIT_ALTERNATE_*`, `GIT_CONFIG_*` (except that `GIT_CONFIG_GLOBAL`/`SYSTEM` are passed through as the host has them), `GIT_CONFIG_PARAMETERS`, `GIT_EXEC_PATH`, `GIT_TRACE*`, `GIT_CURL_VERBOSE`, `GH_DEBUG`, `GIT_ASKPASS`, `SSH_ASKPASS`, `CLAUDECODE`, `CLAUDE_CODE_*`. Kept: `HOME`, `SSH_AUTH_SOCK` and the rest of the host's environment. Set: `GIT_TERMINAL_PROMPT=0`, `SSH_ASKPASS_REQUIRE=never`, `GCM_INTERACTIVE=never`, `GH_PROMPT_DISABLED=1`, `NO_COLOR=1`.
- `fetch::run_capped` (`fetch.rs:104`): the output readers send through a channel and are waited for at most until the deadline (and 2 s after the child exits); what was read by then is returned. A killed `ssh` grandchild on Windows then cannot hold the call. Its other callers (`monitor.rs`, `tailscale.rs`, `claude_admin.rs`) get the same bound.
- `redact(text)`: removes the userinfo of every `scheme://userinfo@host` (percent-encoded too), and replaces the values of the query parameters `access_token`, `private_token`, `oauth_token`, `token` with `***`; leaves `git@host:path`. Applied to the address, every error on a gate, every answer and every log line.

## 9. Task split

Every file has one owner at a time. T1a and T1a-ui start at once; T1b starts after T1a lands (same owner; both touch `host_proto/msg.rs` and the sandbox tests). T2 and T3 start with T1b, against the contract of 8.2 and 8.3; T2 after T1a-ui (same owner, `en.ts`).

**T1a. rust-engineer, standard, security flag yes.** Files: `src-tauri/src/host/runtime/claude/sandbox.rs`, `host/runtime/claude.rs`, `host/runtime/claude/interactive.rs`, `host_proto/msg.rs` (`SandboxState.dropped` only), `host/tasks/phone_ops.rs` (its `SandboxState` test literal only). Covers AC1, AC2 (Rust). The e2e of AC2's Settings line is in T3, which runs after T1a and T1a-ui land. Delivery keeps working through the existing `review.pr_create` meanwhile. Checks: `cargo test --manifest-path src-tauri/Cargo.toml --lib sandbox`, `--lib interactive`; clippy `--all-targets`; host binary clippy.

**T1a-ui. frontend-engineer, mechanical.** Files: `src/components/SandboxGuard.tsx`, `src/lib/en.ts`. Covers AC2 (Settings line). Check: `npx tsc --noEmit`, prettier through `rtk proxy`.

**T1b. rust-engineer, critical, security flag yes.** Files: `host_proto/task.rs`, `host_proto/msg.rs`, `host_proto/workflow.rs`, `host_proto/tests.rs`, `host/store.rs`, `git/hardened.rs` (new), `git/review.rs`, `fetch.rs`, `host/tasks.rs`, `host/tasks/push.rs` (new), `host/tasks/engine.rs`, `host/tasks/engine_tests.rs`, `host/tasks/review.rs`, `host/tasks/phone_web.rs`, `host/server.rs`, `host/workflow.rs`, `host/grant.rs` and every other `src-tauri` file with a `Gate`/`Stage`/`GateDecide` literal, `host/tests.rs`, `pty_host.rs`, `lib.rs`, `src-tauri/phone-web/app.js`. First: `git fetch`, confirm store step 27 is free. Covers AC3-AC10, AC14-AC17, AC19-AC28 and the Rust side of AC11. Order inside: protocol and store, `hardened.rs` and `fetch.rs`, `review.rs`, tasks and engine, phone. Checks: `cargo test --lib hardened`, `--lib review`, `--lib push`, `--lib engine`, `--lib store`, `--lib phone_web`, `--lib host_proto`, `--lib fetch`; clippy `--all-targets`; host binary clippy `--no-default-features --lib --bin iketerm-host`.

**T2. frontend-engineer, standard, security flag no.** Files: `src/lib/tasks.ts`, `src/lib/framework.ts`, `src/lib/workflows.ts`, `src/lib/workflows.check.ts`, `src/lib/pushGate.ts`, `src/lib/pushGate.check.ts` (new), `src/lib/useWorkflowRuns.ts`, `src/lib/en.ts`, `src/components/PushGateDialog.tsx` (new), `src/components/WorkflowRunsView.tsx`, `src/components/TaskReviewDialog.tsx`, `src/components/settings/StageEditor.tsx`, `src/components/settings/FrameworkPanel.tsx`, `src/components/settings/WorkflowCanvas.tsx`, `package.json` (the `check` script line only). Covers AC11, AC20 (UI), AC21 and AC22 (Desktop side). Checks: `npx tsc --noEmit`, `node --experimental-strip-types src/lib/pushGate.check.ts`, `src/lib/workflows.check.ts`, prettier through `rtk proxy`.

**T3. qa-engineer, standard.** Files: `e2e/mock.ts` (answers for `gate_push_edit`, `gate_push_retry`, a stage gate with `push`, `gate_decide` with the binding, `sandbox_get` with `dropped`), `e2e/push-gate.spec.ts` (new). Covers in the UI: AC2's Settings line; AC11; AC20; AC21 (the CI mark); AC22: approve sends exactly `{ id, approve: true, head, stamp, textHash }` (plus `hostId` on a remote host), edit then approve sends `gate_push_edit` then `gate_decide` with the edited gate's `textHash`; reject; failed then retry; blocked then "Kiểm tra lại" (AC28); the inline Approve is absent for a push gate; keyboard. The five assertions of `e2e/app.spec.ts` listed in section 2 stay as they are (no push gate there). Writes the manual steps of AC12, AC13, AC18 for the phase QA round. Check: `npx playwright test e2e/push-gate.spec.ts --workers=1`, after T2.

AC owners: AC1, AC2 by T1a (Settings line T1a-ui, e2e T3); AC3-AC10, AC14-AC17, AC19-AC28 by T1b with its Rust tests (AC28's button by T2, e2e by T3); AC11 by T2 (`pushGate.check.ts`), end to end by T3; the UI parts of AC20-AC22 by T2, tested by T3; AC12, AC13, AC18 by the phase QA round.

**After all:** `security-reviewer` again on T1a and T1b (credentials, the sandbox list, the phone path, the hardened git); `code-reviewer`. The EM updates `HANDOFF.md` and `docs/product-goal-v3-plan.md` (H2b done) last.

## 10. Risks and what is not guaranteed

Known limits of the build (2026-12-10):
- **Each branch is pushed once** by the host (create-only lease); later commits on it go from Changes.
- **GitLab `include:`**: a CI file another CI file pulls in from elsewhere is not marked CI (by path only).
- **git older than 2.31** never pushes from the host (`--path-format`).
- **The hardened push never ran against a real remote** in the build: the tests rewrite origin's address to a bare repo through a test seam (`hardened::TEST_SEAM`) and use stub `gh`/`glab`. AC12 is the first real push.
- **Windows and Linux were not run locally**; their CI runs the unit tests. AC18 is manual.
- **Sandbox off, Windows, or `allow_unfenced` on**: a run can still push with the user's login.
- **`gitlab.com` and plain-file tokens** stay readable or reachable by a fenced run until H2c (IKE-274).

Not guaranteed by H2b:
- **Unfenced runs.** With the sandbox off, on Windows (no sandbox), or with `allow_unfenced` on, a run is the user: it reads the keychain, `~/.git-credentials`, `~/.config/gh/hosts.yml`, and can push by itself. AC1's "no credential" holds for fenced runs only.
- **Tokens in plain files and open domains.** `gitlab.com` stays reachable; a token in `~/.git-credentials`, in `hosts.yml` without a keyring, or in `~/.npmrc` (with `registry.npmjs.org` open) is readable by a fenced run until H2c (IKE-274). A user who adds `github.com` back gives a run that reach again (still without a token).
- **Terminal tabs** keep the user's whole environment and login.
- **Code that runs in CI after the push.** The CI mark and the Desktop-only rule for it narrow this; a pushed change still runs in the repository's CI.
- **Not verified:** whether Claude Code's sandbox fences writes to `.git` inside the working folder. The design assumes it does not.

Risks:
- **The run writes the folder the host pushes from.** The allowlist, hooks off, the fixed `-c` set, the pinned create-only push to the re-read address and the cleaned environment cover the known ways to run a program or move the login; the approver must still read the push address. A clean-clone push (8.1 option c) is the stronger answer.
- **One push per branch.** The create-only rule means the host pushes a branch once; a second push stage on the same branch is refused (the user pushes later commits from Changes). This narrows Q1 in practice; the PM may want to hear it.
- **False refusals.** A repository may hold other local keys (`pull.rebase`, `core.autocrlf` on Windows, `lfs.*`); its push is refused, naming the key, on both paths. As built, `core.hookspath`, `blame.*`, `branch.<x>.*` and the forges' `*-resolved*` marks are allowed, and none of the owner's 21 repos is refused; the user pushes from Changes or removes the key. The `const` is the knob.
- **The hand path changed** (PM decision): no hooks, no push to a branch already on origin, no LFS, exact forge host (GitHub Enterprise only when `gh` is logged in to it), no `-u` (the upstream is written as config instead).
- **The phone approves from a smaller screen.** It shows the whole payload but cannot edit the text; CI pushes are the Desktop's; the PIN, the `lan` and lock rules, `refuse_unattended` and the binding of AC22 hold. An older Desktop approves a push gate only while `rev` is 0.
- **Model text goes into a pull request.** The body defaults to the run's answer, which could hold something the run read. It is shown in full on both screens and editable at the Desktop. No secret scanner (out of scope).
- **The approval re-read runs on the caller's thread** with a 60 s cap (the phone's request waits for it).
- **A push in flight when the host stops** leaves the gate "failed" at the next start, with retry.
- **The gate payload size:** every list is capped (50 commits, 50 paths, 16 KiB body), so 20 gates fit a 1 MiB frame.

Security review: **required**, again on the build (T1a, T1b).

## 11. Acceptance status (2026-12-10, after the build)

"Met" names the test that covers the AC. The architect did not run them; their pass state is the EM's report of the build. Rust tests are in `src-tauri/src` (file shown once per AC); e2e in `e2e/push-gate.spec.ts` unless named.

| AC | Status | Covered by |
| --- | --- | --- |
| AC1 | met | `runtime/claude/tests.rs` `a_headless_run_is_given_no_forge_login_when_gh_would_print_a_token`; `claude/interactive.rs` `an_interactive_run_is_given_no_forge_login_when_gh_would_print_a_token` |
| AC2 | met | `sandbox.rs` `the_default_list_holds_no_forge_login_or_api_and_the_anonymous_downloads`, `a_list_saved_before_loses_the_two_names_once_and_says_so_and_a_readded_name_stays`; `e2e/app.spec.ts` "Settings > Agent: the names a host dropped…". The two real-sandbox tests now use `codeload.github.com` and are `#[ignore]` (not run) |
| AC3 | met | `tasks/push_tests.rs` `a_push_stage_waits_at_a_gate_that_shows_what_will_go_and_the_desktop_approval_pushes_it`; `git/review/tests.rs` `a_branch_holds_its_commits_and_the_work_not_committed_against_origins_default` (origin `https://u:tok@host/o/r.git`) |
| AC4 | met | `a_push_stage_waits_at_a_gate…`, `rejecting_a_push_gate_ends_the_stage_not_pushed_and_the_run_goes_on` |
| AC5 | met | `allowlist_refuses_core_worktree_and_pushes_approved_sha_only`; `a_push_stage_waits_at_a_gate…` |
| AC6 | met | `a_branch_the_host_would_push_to_is_refused_when_it_is_a_base_not_a_name_or_already_on_origin` |
| AC7 | met | `a_push_stage_waits_at_a_gate…` (desktop); `phone_web.rs` `a_phone_sees_the_whole_push_gate_and_its_approval_is_bound_to_what_it_showed` (phone); `the_desktops_pull_request_goes_through_the_same_hardened_push_and_logs_who_asked` (`review.pr_created.by`) |
| AC8 | met | `where_no_fence_holds_a_phone_cannot_approve_a_push_gate` |
| AC9 | met | `a_push_that_fails_leaves_the_gate_approved_and_a_retry_finishes_it`; `a_push_that_fails_keeps_the_branch_local_and_a_retry_runs_only_what_is_left`; `a_retry_after_the_push_landed_makes_the_pull_request_even_if_the_folder_moved_on` |
| AC10 | met | `a_folder_with_other_work_going_in_it_is_not_pushed`; `store.rs` `a_push_gates_own_run_and_its_tasks_do_not_make_the_folder_busy` |
| AC11 | met | `src/lib/pushGate.check.ts`; e2e: the dialog, no inline Approve, pushing, rejected, failed/retry, host not connected, keyboard tests |
| AC12 | manual | phase QA round; not run |
| AC13 | manual | phase QA round; not run |
| AC14 | met | `a_push_stage_waits_at_a_gate…`, `rejecting_a_push_gate…`, `a_push_stage_with_nothing_to_push_makes_no_gate` |
| AC15 | met | existing `engine_tests.rs`; `host_proto/tests.rs` `a_push_gate_and_its_commands_round_trip_and_what_is_off_has_no_key`; `store.rs` `a_gate_from_before_the_push_column_reads_without_a_push_and_a_push_gate_keeps_its_payload`; e2e "a push gate offers the dialog and no inline Approve, while a plain stage gate keeps…" |
| AC16 | met | `a_phone_sees_the_whole_push_gate…`; `host/tests.rs` `a_gate_is_decided_only_by_a_connection_that_said_desktop_and_the_push_carries_the_gate` |
| AC17 | met | `a_folder_that_changed_since_the_gate_refreshes_it_and_the_approval_records_nothing`; `a_commit_with_a_path_the_stamp_did_not_cover_is_refused`; `a_link_pointed_elsewhere_after_the_review_is_not_pushed` |
| AC18 | manual | Windows and Linux; not run |
| AC19 | met | `hardened.rs` `the_allowlist_takes_what_real_repos_set_and_nothing_that_runs_a_program_or_moves_the_push`, `a_key_written_after_the_check_is_found_by_the_check_again`; `a_folder_whose_config_sets_a_key_off_the_allowlist_is_read_as_blocked_and_nothing_else`; `a_config_key_written_during_the_push_stops_the_pull_request`; `a_blocked_push_gate_clears_when_checked_again_and_its_push_runs_no_hook`; `the_desktops_pull_request_goes_through_the_same_hardened_push…` |
| AC20 | met | `the_default_body_is_what_the_steps_said_else_the_tasks_words_cut_to_16_kib`; e2e "editing the title, the body and the new branch name then approving…" |
| AC21 | met | `a_push_that_changes_ci_files_is_refused_from_the_phone_and_approved_at_the_desktop`; `ci_paths_are_marked_whatever_their_case_and_other_paths_are_not`; e2e CI mark tests |
| AC22 | met | `stale_phone_approval_after_update_is_refused`; `a_phone_sees_the_whole_push_gate…`; e2e "approving a push gate sends the head, the stamp and the text hash…" |
| AC23 | met | `a_clean_filter_of_the_folder_is_not_run_when_a_gate_is_built`; `a_filter_written_after_the_open_stops_the_push_before_add`; `a_nested_repo_with_a_clean_filter_is_not_entered_and_blocks_the_push` |
| AC24 | met | `a_slow_git_holds_neither_another_runs_pass_nor_another_gate`; `an_include_of_a_pipe_is_refused_at_once` |
| AC25 | met | `the_forge_is_the_exact_host_of_both_addresses_and_another_host_only_with_a_login`; `a_push_address_is_https_ssh_or_scp_and_its_host_and_repo_are_exact` |
| AC26 | met (macOS) | `the_hosts_tools_get_no_variable_that_steers_git_and_never_wait_for_a_prompt`; `a_program_is_found_by_absolute_path_never_in_the_folder_or_a_relative_entry`; `fetch.rs` `a_grandchild_holding_the_pipe_does_not_hold_the_call`; `redact_takes_out_userinfo_and_query_tokens_and_leaves_scp_addresses`. Windows and Linux: CI only |
| AC27 | met | `a_repository_that_uses_git_lfs_is_blocked`; `a_new_gitattributes_with_a_filter_in_the_change_blocks_the_push` |
| AC28 | met | `a_blocked_push_gate_clears_when_checked_again_and_its_push_runs_no_hook`; e2e "a blocked push gate shows the reason with Approve off, and Kiểm tra lại…" |

Also covered, beyond the ACs: `a_push_gate_of_a_run_that_ended_is_not_approved` (`Exists`), `work_in_a_linked_worktree_of_the_repo_holds_the_push`, `a_resumed_run_asks_again_at_a_push_gate_its_cancel_settled`, `a_replace_ref_does_not_change_what_a_gate_shows`, `a_file_git_converts_on_commit_is_pushed`; e2e "the review box shows the host's redacted push address and sends the same string back…".
