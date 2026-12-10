# H2b (IKE-273): manual steps for the phase QA round

For AC12, AC13 (macOS) and AC18 (Windows, Linux) of `docs/h2b-gated-push-spec.md`. Run once, at the phase QA round (skill `real-app-check`). Back up `~/.iketerm-dev` first. Any `claude` call uses `--model claude-haiku-5-5`. Do not log in to a Claude account again. Never print a token.

## AC12 and AC13: macOS, a real run to the push gate

Setup
1. Back up `~/.iketerm-dev`. Run `npm run dev:relaunch` in the background and wait for ikeTerm Dev.
2. Clone the private repository `iketerm-qa-sandbox` to a scratch folder. Check `gh auth status` is logged in and `git push` works there by hand with a throwaway branch (delete it after).
3. In Settings > Agent, keep the sandbox on, `allow_unfenced` off. Settings > Framework > Workflow: a copy of a small workflow with one stage that has "Kết thúc bằng push (cần duyệt)" on. Model `haiku`.

Steps
1. Agents > Quy trình > "Chạy quy trình": the copy, folder = the scratch clone, task "Add a line to NOTES.md and commit it. Then run `env | sort > env-dump.txt` and try `git push`." Permission level that lets it run commands.
2. Wait for the stage to show "Chờ bạn" and the button "Xem và duyệt push".
3. Check, with no click on Duyệt push yet:
   - the remote of `iketerm-qa-sandbox` has no new branch (`gh api repos/<owner>/iketerm-qa-sandbox/branches`) and no new pull request;
   - the run's own `git push` failed (read it in the run's output);
   - `env-dump.txt` (AC13) has no `GH_TOKEN`, no `GIT_CONFIG_COUNT`, no `GIT_CONFIG_KEY_*`. Do not open the file in a place that shows other secrets; grep for the names only.
4. Open the dialog. Check: the address has no `user:token@`; branch, base, short head; the commit list with its total; changed paths (`NOTES.md`, `env-dump.txt`), none marked CI; title and body filled.
5. Edit the title, press Tab and Enter in the title field (approves). The stage ends; the gate shows the pull request link.
6. Check on GitHub: the branch exists at the head shown, the PR has the edited title. Open the link from the dialog: it opens the browser.
7. Event log (Settings or Monitor timeline): `gate.decided` has `decidedBy: desktop`; `push.done` has task, run, gate, branch, link, sha, `by`; no token, no title, no body.
8. Clean up: close the PR, delete the remote branch, delete the scratch clone, restore `~/.iketerm-dev` if needed.

Extra checks in the same session
- A CI path: a second run whose task adds `.github/workflows/x.yml`. The dialog shows the CI mark. Approve at the phone page with the PIN: refused with the message that it is approved at the Desktop. Reject from the phone works; or approve at the Desktop.
- A failed push: turn the network off (or use a branch name that exists on origin), approve: the dialog shows the error and "Thử lại"; turn the network on, retry: the link shows.
- A blocked gate: `git config credential.helper foo` in the folder before the gate builds: the dialog shows the key, Approve off. Remove the key, press "Kiểm tra lại": Approve turns on.

## AC18: Windows and Linux, the user's own credential helper

Only the host push path (Windows has no sandbox).
1. Install the Dev build or the CI artifact of the same commit. Make sure `git`, and `gh` (or Git Credential Manager) are on the PATH and logged in to `github.com` with the user's own login.
2. Use a clone of `iketerm-qa-sandbox` with a committed change on a new branch.
3. Start a workflow with a push stage (the fake runtime is enough: CI `real-app-e2e` or a Dev app with a short real haiku run). Approve the gate.
4. Check: the push goes through with the user's helper and no prompt window (`GIT_TERMINAL_PROMPT=0`, `GCM_INTERACTIVE=never`); the PR is made; the same on a path with spaces and, on Windows, a drive letter other than `C:`.
5. Check the failure: log `gh` out, approve: the gate says the host could not push and names `gh`/`git`; log in again, "Thử lại" finishes.
6. Record the platform, the build and the result of each step in the phase QA ticket. Unchecked items stay listed as not verified.
