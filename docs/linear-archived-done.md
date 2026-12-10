# Archived Done issues (IKE team)
Backup written before archiving old Done issues to free Linear free-plan quota. Archived issues stay openable in Linear.

## IKE-1: Get familiar with Linear

Welcome to Linear! 

Watch an introductory video and access a list of resources below.

[LinearH264Version_1.mp4](https://uploads.linear.app/fe63b3e2-bf87-46c0-8784-cd7d639287c8/a044fb03-9b84-470c-ab6f-8eae613e2529/98d7274d-de7f-4910-b3f3-f72e8e286a98)

### **Choose your setup guide** based on your company stage:

* [Small teams](<https://linear.app/docs/how-to-use-linear-small-teams>)
  For early-stage startups and projects
* [Startups & mid-size companies](<https://linear.app/docs/how-to-use-linear-startups-mid-size-companies>)
  For growing teams with cross-functional needs
* [Large & scaling companies](<https://linear.app/docs/how-to-use-linear-large-scaling-companies>)
  For enterprise and high-growth teams with complex workflows

### **Need help getting started?**

* [Join our Slack community](<https://linear.app/join-slack>)
  Connect with other Linear users and get tips
* [Join a live ](<https://lu.ma/welcome-to-linear?utm_source=docs>)[onboarding](<https://lu.ma/welcome-to-linear?utm_source=onboarding>)[ ](<https://lu.ma/welcome-to-linear?utm_source=docs>)[session](<https://lu.ma/welcome-to-linear?utm_source=onboarding>)
  Learn the essentials and see demos of core workflows

---

If you have any questions hit `?` in the bottom left > Contact us.

![contactlinear (1).gif](https://uploads.linear.app/fe63b3e2-bf87-46c0-8784-cd7d639287c8/bc9bbf62-4192-411f-88f6-c89c9150503e/4df0346e-803b-4f58-8527-4aeb30d88411)

## IKE-2: Connect your tools

Integrations turn Linear into your source of truth around product development. Keep data in sync, and eliminate manual updates between tools.

![connect-your-tools.png](https://uploads.linear.app/fe63b3e2-bf87-46c0-8784-cd7d639287c8/c2eae035-37e2-4754-adcb-b8305431aa1f/c92d70c7-e6d0-4fa2-a0fd-78f6e780993a)

### **Key integrations**

* [**Slack**](<https://linear.app/settings/integrations/slack>)
  Create issues from Slack messages and sync threads
* **[GitHub](<https://linear.app/settings/integrations/github>) / [GitLab](<https://linear.app/settings/integrations/gitlab>)**
  Automate your pull request, commit workflows, and keep issues synced both ways
* [**Agents**](<https://linear.app/integrations/agents>)
  Deploy AI agents that work alongside you as teammates

### **Browse all integrations**

Discover 150+ available connections in our [integration directory](<https://linear.app/integrations>) – from bug creation via support tools (Intercom, Zendesk), to issues created from design explorations (Figma).

### **Linear API**

If you need something more custom, you can build directly on the Linear API (built on GraphQL). [See our Dev Docs to learn more](<https://linear.app/developers>).

## IKE-3: Import your data

Sync data between Linear and your other tools.

![import-your-data.png](https://uploads.linear.app/fe63b3e2-bf87-46c0-8784-cd7d639287c8/80d7e050-dd1f-4d4f-8257-b29c16087017/65c16454-30f3-4f4a-8f25-c2428d64ff57)

Whether you're exploring Linear, running a pilot, or ready for full migration, we’ve got you covered. 

### **Exploring Linear:**

* [**Pitch Linear**](<https://linear.app/switch/pitch-guide>)
  Build your business case and get organizational buy-in
* [**Run a pilot**](<https://linear.app/switch/pilot-guide>)
  Test Linear with a small team before rolling out company-wide

### **Ready to migrate:**

* [**Migration guide**](<https://linear.app/switch/migration-guide>) 
  Step-by-step process for importing data and rolling out Linear

---

If you have any questions hit `?` in the bottom left > Contact us.

![contactlinear (1).gif](https://uploads.linear.app/fe63b3e2-bf87-46c0-8784-cd7d639287c8/191f6985-8562-4f62-9482-a094b69c4756/0e4ff63b-3da2-4699-912b-04afb68511e8)

## IKE-4: Set up your teams

This workspace is a container for your organization’s work. 

* [Learn more about Workspaces](<https://linear.app/docs/workspaces>)
  How to configure settings and workflows 

Teams are how you organize people and work in Linear.

* [Learn about Teams](<https://linear.app/docs/teams>)
  How to structure teams and configure workflows

Teams are made of members with defined roles (Admin, Member, Guest).

* [Learn more about Members](<https://linear.app/docs/invite-members>)
  Add your team and assign roles

---

Ready to add your team? Invite via CSV or a unique link in [settings](<http://linear.app/settings/members>).

## IKE-7: Test issue via Codex



## IKE-8: [AGENT-OPS] Reset and reinstall local agent CLIs

## Objective

Reset the local agent CLI environment, remove existing authentication and routing/tooling state, then reinstall and authenticate each core CLI independently. Agent configuration will be set up in a separate follow-up task.

## Scope

Remove or reset:

* Codex CLI
* Claude Code CLI
* Gemini CLI
* OpenCode CLI
* 9Router
* Caveman CLI and global skills
* Headroom proxy/service
* RTK
* Ponytail Codex plugin
* Related global hooks, proxy settings, auth state, and skill catalog

Preserve by default:

* Source repositories and worktrees
* GUI applications such as ChatGPT and Claude
* Existing session/history data unless a full wipe is explicitly approved
* Unrelated shell variables and credentials

## Current inventory

* Codex 0.154.0 — Homebrew Cask
* Claude Code 2.1.267 — native installer
* Gemini CLI 0.60.0 — npm global
* OpenCode 1.18.31 — npm global
* 9Router 0.5.75 — npm global, port 20128
* Caveman 1.3.3 — npm global
* Headroom 0.37.0 — uv tool, profile `les-codex`, port 8787
* RTK 0.49.0 — Homebrew
* 1,003 discovered SKILL.md files, including 982 Gemini catalog skills

## Plan

### 1. Snapshot

* Close all agent CLIs and related desktop sessions.
* Record versions, install sources, running processes, ports, and config paths.
* Back up non-secret configuration only.
* Do not copy API keys, OAuth tokens, or Keychain secrets.

### 2. Logout and stop services

* `codex logout`
* `claude auth logout`
* Gemini CLI: start `gemini`, then run `/auth signout`
* `opencode auth list`, then `opencode auth logout <provider>` for each provider
* Stop Headroom profile `les-codex`
* Stop 9Router after verifying the process on port 20128
* Review matching macOS Keychain entries: Codex Safe Storage, Claude Safe Storage, Gemini credentials, OpenCode Safe Storage, and the 9Router MITM certificate

### 3. Remove integrations and global state

* Remove Headroom LaunchAgent and HEADROOM environment block from shell startup files.
* Remove Headroom/RTK/Caveman hooks from Codex, Claude, and Gemini configs.
* Remove Ponytail plugin and marketplace entries from Codex.
* Quarantine or remove `~/.agents/skills/catalog/gemini` and other global Caveman skills to eliminate the skills-context warning.
* Quarantine `~/.caveman`, `~/.headroom`, and `~/.9router` after logout.

### 4. Uninstall binaries

```bash
brew uninstall --cask codex
brew uninstall rtk
npm uninstall -g @google/gemini-cli opencode-ai @caveman-ai/cli 9router
uv tool uninstall headroom-ai
```

Claude Code is installed under `~/.local/bin/claude` and `~/.local/share/claude`; use the official uninstall path or quarantine those exact paths after logout rather than guessing.

### 5. Verify the machine is clean

Verify that the core commands, npm packages, Homebrew packages, uv tool, launch agent, and ports are gone. Confirm no global skill catalog or agent routing hook remains.

### 6. Reinstall and authenticate core CLIs one at a time

Install and verify in this order:

1. Codex CLI — Homebrew Cask; `codex login`, `codex login status`, `codex doctor`
2. Claude Code — official Anthropic installer; `claude auth login`, `claude auth status`
3. Gemini CLI — `npm install -g @google/gemini-cli`; authenticate through the first-run Google OAuth flow
4. OpenCode — `npm install -g opencode-ai`; `opencode auth login`, `opencode auth list`

Do not install proxy, hook, skill, or plugin tooling during the baseline reinstall.

### 7. Acceptance criteria

* Each core CLI has exactly one installation source and reports its version.
* Each CLI is authenticated independently.
* No stale auth/config state or competing proxy owns ports 8787 or 20128.
* The skills-context warning is gone or materially reduced.
* Agent routing, hooks, plugins, and custom model configuration remain deferred to a separate setup issue.

## IKE-16: TB-001 CI deploys production only after staging

## Goal

Today `deploy-production` in `.gitlab-ci.yml` only `needs: [build-image]`, so an operator can start a
production deploy without any deploy to staging. The ordering is enforced by habit (release skill, step 4).
CI must refuse to start a production deploy for a tag until `deploy-staging` has succeeded for the same tag.

## Stories

1. As an operator, I want CI to block `deploy-production` until `deploy-staging` succeeded for the same tag,
   so that no commit reaches production without having run on staging.
2. As an operator, I want the docs to describe this rule, so that nobody follows the old "EM checks the
   order by hand" instruction.

## Acceptance criteria (9)

1. Given `.gitlab-ci.yml`, when `deploy-production`'s `needs` is read, then it lists `deploy-staging` and
2. Given `.gitlab-ci.yml`, when the `needs` entries of `deploy-production` are read, then none has
3. Given the tags `v1.2.3` and `v10.0.1`, when the `rules` of `deploy-production` and `deploy-staging` are
4. Given the tag `v1.2.3-rc.1`, when the `rules` of `deploy-production` are evaluated, then none matches
5. Given a default-branch commit, when the `rules` of `deploy-staging` and `deploy-production` are
6. Given `.gitlab-ci.yml`, when the rule of `deploy-production` is read, then it has `when: manual`
7. Given `.gitlab-ci.yml`, when the resolved `script` of `deploy-staging` and `deploy-production` is read,
8. Given `.gitlab-ci.yml`, when `deploy-staging`'s rule for the tag `v1.2.3` is read, then it has
9. Given a pipeline for tag \`vX.Y.

## Out of scope

* Deploying by hand on the VM (`sudo /opt/test-bench/deploy.sh <image>`) or with \`a

## Open questions

1. **Hotfix: may it skip staging?** Options: (a) no, a hotfix also goes through staging (simplest, slower;
   assumed by this spec); (b) yes, through a separate documented path, for example a pipeline variable or
   tag form that lets `deploy-production` run without staging (adds a bypass of the very rule this ticket
   adds, and needs its own criteria); (c) hotfixes use rc tags to reach staging quickly and the stable tag
   after (same as a). Which one?
2. **Does production stay a manual job?** Options: (a) yes, manual with the `production` environment approval
   (assumed; unchanged); (b) automatic once staging succeeded (faster, but the PM no longer accepts on
   staging before production starts). Is the environment approval already enabled in GitLab? The runbook
   says it should be; this spec cannot read GitLab settings.
3. \*\*Should a staging deploy from the \`vX.Y.

## IKE-17: TB-002 Automated smoke test after each deploy

## Goal

After a deploy, nothing checks the running app from the outside: `deploy/deploy.sh` only waits for the
container's own health check, so a broken proxy, certificate, web app or sign-in gate can go unnoticed
until someone runs the manual checks in `.claude/skills/release/SKILL.md` (step 6). Run a short,
read-only smoke test automatically after every deploy and show the result in the pipeline.

## Stories

1. As the EM, I want each deploy job followed by an automatic check of the live URL, so that a deploy that
   starts but does not serve users turns the pipeline red.
2. As the PM, I want the result in the pipeline and one named failing check, so that I can accept or stop
   a release without running curl by hand.
3. As devops-engineer, I want the check to need no secrets and change no data, so that it is safe on
   production.

## Acceptance criteria (5)

1. Given `deploy-<env>` ended with `DEPLOY OK`, when the pipeline continues, then job `smoke-<env>` starts
2. Given `deploy-<env>` failed, when the pipeline continues, then `smoke-<env>` does not run.
3. Given a deploy of `<env>` is running, when `smoke-<env>` is due, then it starts only after that deploy
4. Given a server that answers every check below correctly, when the smoke script runs against its URL,
5. Given \`GET /health

## Out of scope

* Signed-in checks (open a project, Settings page, sign-in with the admin password): they need an account
  and are the remaining manual checks of `release` step 6.
* Anything that writes: creating a project, starting a run, ingest uploads.
* Verifying the new image's version or the migration result from outside (\`/health

## Open questions

* **Q1. What does a failed smoke test do?**
  * A (recommended): fail the smoke job only. The pipeline is red, the environment keeps the new image, a
    human decides. Reason: an automatic rollback to the previous image is unsafe after a schema
    migration, because the old image refuses a newer database and the environment would stay down.
  * B: roll back automatically with `deploy.sh <previous image>` on every failure. Needs a rule for
    "the release ran a migration", which does not exist yet.
  * C: A for staging and production, B for dev only (dev data is disposable, but a restore is still manual).
* **Q2. Which routes count as "up"?**
  * A (recommended, criteria 5 to 8): \`/health

## Delivered (commits)

* c6e796a feat(web): add onboarding guidance for hosted instances

## IKE-18: TB-003 Document a hosted trial on one laptop with Docker Desktop

## Goal

A developer or PM who wants to try hosted mode (accounts, Admin, roles) has no written way to do it on their
own machine: `deploy/README.md` only covers an A

## Stories

1. As a developer, I want step-by-step instructions to build the image and start hosted mode on my laptop, so
   that I can see accounts and roles without an A

## Acceptance criteria (10)

 1. Given `deploy/README.md`, when its headings are read, then a new section "7. Local trial on one laptop"
 2. Given section 7, when its first paragraph is read, then it says the trial is for trying hosted mode, not for
 3. Given section 7, when the prerequisites are read, then they name Docker Desktop with Compose 2.24 or newer
 4. Given section 7, when the build step is read, then it gives `docker build -t test-bench:local .` from the
 5. Given section 7, when the "trial folder" step is read, then it says the folder must be outside the
 6. Given section 7, when the secrets step is read, then it generates both secret files with `openssl rand`,
 7. Given the repository, when `deploy/local.example.yaml` is looked for, then it exists, overrides only the
 8. Given a temporary trial folder built as section 7 says, when \`docker compose --project-directory <folder>
 9. Given section 7, when the data step is read, then it gives the one-off `docker run --user root` command
10. Given section 7, when the "what the trial does not use" note is read, then it says `deploy.sh` is not used

## Out of scope

* Linux, macOS or WSL laptops: the doc may remark that the same steps should work, but only Windows 11 is
  tested (open question 1).
* A helper script that creates the folder, secrets and volume (open question 2).
* A second compose file shipped as a supported "local profile", or any change to `compose.yaml`.
* Trusting Caddy's CA in other browsers or machines, a company certificate, a public hostname.
* External accounts, CI ingest, AI and running suites in the trial (section 4 of the runbook applies as is).
* Backup and restore of the trial's data beyond saving `vault_passphrase`.

## Open questions

1. **Which laptops does the doc support?** Options: (a) Windows 11 with Docker Desktop only, since it is the
   only setup proven (assumed; smallest and honest); (b) also Linux and macOS with the same steps, which
   needs someone to run them there before we claim it. Recommendation: (a), add (b) later as a ticket when
   someone has the machine.
2. **Ship a helper script (for example** `scripts/` **or** `deploy/local-trial.ps1`**) or keep it a copy-paste**
   **doc?** Options: (a) doc only (assumed; no code to maintain, spec stays one ticket); (b) a PowerShell
   script plus a shell script, which duplicates the steps, needs tests, and belongs to a separate ticket
   with the devops owner. Recommendation: (a) now; revisit if two people stumble on the manual steps.
3. **Must every "not yet verified" item be proven before the doc merges?** Options: (a) yes for criteria 14 to
   19 (the walk a reader will do), `certutil` trust may stay marked "not verified" (assumed; criterion 20);
   (b) merge now with all unproven items marked. Recommendation: (a), because 14 to 19 are one 20-minute run
   on the PM's laptop.

## Delivered (commits)

* 895cdb0 feat: connect GitLab repositories on hosted instances

## IKE-19: TB-004 PDF export fails in the container image

## Goal

In the hosted image, exporting a report as PDF answers 503 `pdf-failed` because chromium reports "No usable
sandbox" when it runs as uid 1000 under Docker's default seccomp profile. Make PDF export work in the image
under the settings the environments really use (`deploy/compose.yaml`), without silently giving up chromium's
sandbox, and add a check that fails today.

## Stories

1. As a project member in a hosted environment, I want the PDF export to produce a PDF, so that I can send the
   report without exporting HTML and printing it myself.
2. As the security reviewer, I want chromium to keep its sandbox (or the risk accepted in writing), because the
   report HTML contains text typed by users (case titles, steps, notes, defect text).
3. As QA and the EM, I want a check that fails on the broken image and passes on the fixed one, so that this
   cannot come back unseen.

## Acceptance criteria (12)

 1. Given the image run as in `compose.yaml` and a project with one run, when \`GET
 2. Given the answer of criterion 1, when its body is read, then it starts with `%PDF-` and is not empty.
 3. Given the same image, when each other report kind that offers PDF (run, cycle, case, release gate) is
 4. Given the fix, when the chromium command line that `pdf.ts` builds and the image's settings are read, then
 5. Given the design turns the sandbox off, when `docs/adr/` is read, then an accepted ADR says so, names the
 6. Given a project with 500 cases and 5 runs (QA may pick other large numbers), when its summary is exported as
 7. Given two PDF exports started at the same moment, when both finish, then both answer 200 with `%PDF-`
 8. Given a case title and a note containing `<script>alert(1)</script>` and `<img src="http://example.test/x">`,
 9. Given local mode on the host with a browser installed, when a PDF is exported, then it succeeds as before
10. Given chromium cannot print (for example `TEST_BENCH_BROWSER` points to a file that exits with an error),
11. Given a Viewer, an external account, a non-member, and no sign-in, when each requests
12. Given the built image, when the container-level check script runs the print inside the container, then it

## Out of scope

* Logging chromium's own error line when printing fails (today the cause is swallowed; a follow-up ticket may
  add it, it would have saved QA time here).
* Replacing chromium with another PDF engine, or generating PDF without a browser.
* Changing report layout, content or the export dialog.
* Any CI change before TB-002 ships (criterion 14 waits; until then criterion 12 is run by hand by QA).
* Running the other browser-based features (Playwright in suites, `deploy/README.md` section 4) in the image.

## Open questions

1. **Is turning off chromium's sandbox ever acceptable here?** The page chromium prints is built by us from
   user text, escaped, with a CSP that blocks scripts and no network, in a non-root container, so the exposure
   is small but real. Options: (a) never, the fix must keep the sandbox; (b) only as a fallback, if no
   sandbox-keeping way works under the real settings, and then only after an ADR and a security pass
   (criterion 5); (c) yes, simply add the flag. Recommendation: (b): the architect tries the sandbox-keeping
   ways first, and falls back to the flag only with your approval of the written risk. (c) is what the security
   reviewer asked us not to do.
2. **Must the fix be proven on the dev VM before the ticket is done?** The failure depends on the Docker and
   kernel settings of the host, and the laptop's Docker Desktop is not the VM. Options: (a) yes, the ticket
   stays open until QA exports a PDF on the dev VM after a normal deploy (needs your OK to deploy and, if the
   fix changes `compose.yaml`, a new release there); (b) done on the laptop check, and the VM is checked at the
   next planned deploy. Recommendation: (a), because criteria 1 to 8 only prove the laptop.

## Delivered (commits)

* aefe19e feat: update hosted repositories from GitLab before each run

## IKE-20: TB-005 Keep deploy secrets out of CI jobs that do not deploy

## Goal

GitLab gives every job of a protected-ref pipeline (default branch, `v*` tags) all protected variables whose
scope is `*`, and a job without `environment:` gets no environment-scoped one. Today `check` and `policy` run
\`pnpm install --fro

## Stories

1. As an operator, I want `check`, `policy` and the smoke jobs to see no deploy or registry secret, so that a
   compromised dependency in `pnpm install` cannot deploy or push images.
2. As an operator, I want each deploy job to see only its own environment's A

## Acceptance criteria (5)

1. (Q1) Given `.gitlab-ci.yml`, when the `script` of `check` is read, then every `pnpm install` line has
2. (Q1) Given `.gitlab-ci.yml`, when the `script` of `visual` is read, then every `pnpm install` line has
3. (Q1) Given a temporary workspace with a dependency whose `postinstall` writes a marker file, when the
4. (Q1) Given the `check` job with the new install line, when it runs on a merge request pipeline, then it
5. Given `.gitlab-ci.yml`, when the `script` and `variables` of every job except `deploy-dev`,

## Out of scope

* The `node:24-bookworm-slim` base of the `Dockerfile` (also floating; its install already uses
  `--ignore-scripts`). Recommended as its own small ticket, see Q6.
* Hardening A

## Open questions

1. **How to stop install scripts?** (a, recommended) `--ignore-scripts` on every CI install, the same rule the
   `Dockerfile` uses: no list to maintain. The root `prepare` (git hooks) is skipped too, which CI wants. If
   criterion 4 shows a dependency needs its script, allow just that one. (b) `pnpm.onlyBuiltDependencies`
   allowlist in `package.json`: runs scripts of the listed packages, in CI and on developer machines; a
   small list to review on each new native dependency. Which one?
2. **Tag or digest for the Node image?** (a, recommended) exact patch tag, for example `node:24.<minor>.<patch>`:
   readable, same style as `docker:27.3.1` and \`a

## IKE-21: TB-006 Production deploys exactly the image staging ran

## Goal

Staging and production each pull `$ACR_LOGIN_SERVER/test-bench:$CI_COMMIT_SHORT_SHA` at their own time. Anyone
who can push to the registry can push that tag again between the two deploys, so production may run an image
staging never ran. Separately, the deploy job's `grep -q "DEPLOY OK"` matches the text anywhere in the
\`a

## Stories

1. As an operator, I want staging and production of one tag pipeline to run the same image content, so that
   what the PM accepted on staging is what production runs.
2. As an operator, I want a deploy job to go green only when the VM reported success for the image I asked
   for, so that a failed deploy never shows green because its logs contain the words "DEPLOY OK".
3. As an operator, I want rollback to keep working, with a documented way to name the old image.

## Acceptance criteria (0)

Assumes the recommended answers to Q1 to Q4 (deploy by digest; `deploy.sh` prints `DEPLOY OK <ref>`; rollback
by digest or tag; dotenv kept 90 days). Proof: **\[L\]** locally (config test in `scripts/ci-config.test.mjs`, or
a `deploy.sh` test with stubbed \`a

## Out of scope

* Deploying by hand with A

## Open questions

* **Q1. Lock the tag or deploy by digest?**
  * A (recommended): deploy by digest. `build-image` writes `<ref>` to a dotenv artifact; every deploy job
    uses it; `deploy.sh` accepts both forms. Content is fixed whatever happens to the tag, there is no window
    between push and lock, and no new registry permission is needed. Cost: new artifact plumbing, the reuse
    path must resolve a digest, and Q4.
  * B: lock after push (\`a

## IKE-22: TB-007 Pin the Dockerfile base image

## Goal

The `Dockerfile` builds from `node:24-bookworm-slim` in both stages, a floating tag: a rebuild next month can
ship a different Node than the one `check` tested. Pin the base to an exact Node version, the same one the CI
Node jobs use, with a written way to update it. Same rule as TB-005 Q2 (approved): exact patch tag, no digest.

## Stories

1. As an operator, I want the image to build on an exact Node version, so that a re-pushed tag cannot change
   what runs in production without a commit.
2. As an operator, I want that version to equal the one CI tests with, so that "green in CI" means "same Node
   in the image".

## Acceptance criteria (1)

1. Given `Dockerfile`, when every `FROM` line is read, then each image has a full \`node:x.y.

## Out of scope

* Digest pinning (`@sha256:`), per the TB-005 answer.
* Debian packages installed with `apt-get` (`git`, `chromium`, ...): they follow the Debian repository at
  build time; pinning them needs a snapshot mirror and is a separate decision.
* pnpm version in the image (`corepack enable` uses the `packageManager` of `package.json`).
* Other CI images (TB-005), a Node major upgrade, any app, server or `deploy.sh` change.

## Open questions

* None.

## IKE-23: TB-008 Project code in a run can read the instance's secrets

## Goal

On a hosted instance, code that a run starts (the project's own Vitest, Playwright or Lighthouse CI, plus
whatever its repository and dependencies execute) runs as uid 1000 in the same `app` container as the server.
It can read `/run/secrets/vault_passphrase` and `/data`, so it can read the secrets of every project and the
whole database, not only what its own suite may use. The container can probably also reach the cloud metadata
endpoint (169.254.169.254) and with it the VM's managed identity (registry pull, Key Vault read); not verified
on a VM. Make project code in a run unable to reach any of this, and keep runs working.

## Stories

1. As an admin of a hosted instance, I want a suite's code to be unable to read the vault passphrase, the
   database or other projects' data, so that one project's author cannot take every project's secrets.
2. As an admin, I want run code to be unable to use the VM's cloud identity, so that a test cannot pull from the
   registry or read the instance's Key Vault.
3. As a project member, I want my suites to run and report as before, with the secrets of my own project that
   they name.
4. As the security reviewer and QA, I want a probe suite that fails on today's image and passes after the fix.

## Acceptance criteria (25)

 1. Given a probe suite, when it reads `/run/secrets/vault_passphrase`, then the read fails.
 2. Given a probe suite, when it reads `/run/secrets/admin_password`, then the read fails.
 3. Given a probe suite, when it opens the database files (`bench.db` and its `-wal` and `-shm` files) and the
 4. Given projects A and B, B holding a secret whose value is a canary string, when A's probe suite searches every
 5. Given projects A and B, when A's probe suite lists or opens B's repository, `artifacts/<runId>/` and
 6. Given a suite that names secret `X` of its own project (once as an environment variable, once as a file), when
 7. Given a probe suite, when it opens a connection to 169.254.169.254 (by address and by its well-known host
 8. Given a probe suite, when it connects to the loopback port of the Test Bench server and to the ports of the
 9. Given a suite that starts its own web server on loopback (the way a Playwright `webServer` does) and requests
10. Given a probe suite, when it writes a file anywhere in the data directory outside its own run's scratch and
11. Given a probe suite, when it reads `/proc/<server pid>/environ` and `/proc/<server pid>/mem`, and sends
12. Given an environment with an allowed origin, when a suite requests that origin, then the request reaches the
13. Given a run that ends (pass, fail, cancel or timeout), when it is over, then no process of it keeps
14. Given run 1 of project A that leaves a file in a world-writable place (for example `/tmp`), when run 2 of
15. Given the hosted image and a repository with a passing Vitest suite and a passing Playwright suite (QA picks
16. Given a finished run, when `GET /api/v1/runs/<id>/results`, `.../events` and the artifact links are read,
17. Given a run in progress, when the server restarts, then the run becomes `error` with `server-restarted`
18. Given the mechanism that confines runs is unavailable (for example the runner cannot start), when a run is
19. Given local mode, when a suite runs on the host, then it runs as before with no new requirement (no container,
20. Given an account without `runs.start` (Viewer, custom role without it), a non-member, and no sign-in, when
21. Given runs, results and artifacts created before this change, when opened after it, then they still show.
22. Given the probe suite of criteria 1 to 14 and the image built from `main` before this fix, when it runs, then
23. Given `docs/architecture.md` (sections 7, 9.5 and 10) and `deploy/README.md`, when read, then the "Test
24. Given the CI file is free, when a pipeline runs on a branch, then a job runs the check of criterion 22 on
25. Given a probe suite, when it connects to the `pdf` print socket (`/run/pdf/print.sock`) or lists `/run/pdf`,

## Out of scope

* AI agent jobs (off on hosted instances; their isolation is decision Q11).
* PDF printing: TB-004 (being redesigned) puts it in its own container; this ticket only must not break it.
  If both pick a separate container, the architect should share one design.
* CPU, memory, disk and run-time quotas per run (a run can still fill the disk).
* A run reading the secrets of its own project that its own suite names: that is the feature.
* Hardening the server against kernel or container escapes, and Key Vault wrapping of the master key (section 12).
* Rotating the vault passphrase (unsupported in the MVP); see question 4.
* Cloning repositories or installing dependencies from the UI.

## Open questions

1. **How strict must the isolation be?** Options: (a) a confined process in the same container, as another user
   with firewalled metadata access: smallest change, but one container escape or one missed path exposes
   everything again; (b) a separate runner container per instance (or per run) that mounts only the
   repositories and the run's scratch and artifact folders, has none of the server's secrets, and cannot reach
   the metadata endpoint: bigger change (image with browsers, a channel for events and results, compose
   change), but what it cannot see is not there to leak; (c) a separate VM: strongest, costs most. Recommendation:
   (b). The criteria above hold under (a) and (b); the architect shows how (a) would meet criteria 3 to 5 and
   11 before it is chosen.
2. **Must run network access be restricted beyond the metadata endpoint?** Options: (a) block only the
   metadata endpoint and the server's own loopback ports; (b) also block the VNet's private ranges: stops a
   run from probing internal services, but breaks applications under test that live on the VNet; (c) allow
   only the environments' base URLs and package registries. Recommendation: (a) now (criteria 7, 8, 12); open a
   follow-up for (c) once the PM lists where the applications under test live.
3. **Priority against TB-005 to TB-007?** Options: (a) first, before the others reach a hosted instance; (b) in
   turn; (c) after the others. Recommendation: (a). The risk is already live wherever a …

## IKE-24: TB-009 Harden the image build job and the pnpm download in CI

## Goal

Two low findings from the TB-005 security review. (1) `build-image` talks to its `docker:27.3.1-dind` service
over plain `tcp://docker:2375`: on a runner host that runs other jobs, another job could reach the daemon, tag
or retag an image and have it pushed with the registry credentials. (2) `packageManager` is `pnpm@9.15.9`
without a `+sha512` hash, so corepack downloads pnpm in `check`, `visual` and the `Dockerfile` build without
checking what it got.

## Stories

1. As an operator, I want the daemon `build-image` uses to accept only clients that hold the job's own
   certificate, so that no other job on the runner host can drive it.
2. As an operator, I want the TB-004 image check, which starts containers through the same daemon, to keep
   working over TLS, so that a bad image still gets no tag in the registry.
3. As an operator, I want corepack to refuse a pnpm download that does not match a recorded hash, so that a
   tampered or replaced package cannot run in CI or in the image build.
4. As an operator, I want a written way to get and update that hash, so that a pnpm upgrade is not blocked
   or done without the check.

## Acceptance criteria (7)

1. Given `.gitlab-ci.yml`, when the `variables` of `build-image` are read, then `DOCKER_HOST` is
2. Given `.gitlab-ci.yml`, when the `variables` of `build-image` are read, then `DOCKER_TLS_CERTDIR` is
3. Given `.gitlab-ci.yml`, when the `variables` of `build-image` are read, then `DOCKER_TLS_VERIFY` is the
4. Given `.gitlab-ci.yml`, when the `variables` of `build-image` are read, then `DOCKER_CERT_PATH` is
5. Given a stub `docker` on `PATH` that prints `DOCKER_HOST`, `DOCKER_TLS_VERIFY` and `DOCKER_CERT_PATH`, when
6. Given `package.json`, when `packageManager` is read, then it matches `^pnpm@9\.15\.9\+sha512\.[0-9a-f]{128}$`
7. Given a new directory with the repo's `package.json` where the last hex digit of the hash is changed and

## Out of scope

* Rootless dind, binding the host socket (worse: no isolation), a per-project runner, ephemeral runners.
* Pinning the dind service by digest, or the other images (TB-005 pinned them by exact tag).
* Pinning the `Dockerfile` base image, upgrading pnpm, a bot that updates the hash or the pins.
* Any app, server or `deploy.sh` change.

## Open questions

1. **Does the runner share** `/certs/client` **with job containers?** Only the runner's owner knows (on a
   self-managed runner it needs `volumes = ["/certs/client"]` in `config.toml`). Recommended: try TLS first
   (criterion 10); if it fails for that reason, ask the owner to add the volume. If they cannot, fall back to
   `FF_NETWORK_PER_BUILD: "true"` in `build-image` variables with plain 2375, and the spec is revised
   (criteria 1 to 5, 11, 12 change; the probe would need a second concurrent job). Which runner is it, and who
   changes its settings?
2. **May QA run criterion 10 and 13 with an** `-rc` **tag?** It pushes `:<short-sha>` and `:cache` to the registry
   and shows a staging deploy job (manual, not played). Recommended: yes; the alternative is to merge and watch
   the first default-branch pipeline, which would block the dev deploy if TLS is wrong.

# TB-009: Harden the image build job and the pnpm download in CI

Status: done
Request: "ok" (PM, 2026-10-22) to "mở ticket CI docker và pnpm", for two low findings from the TB-005
security review: `build-image` talks to its `docker:dind` service over plain tcp/2375 without TLS, so on a
shared runner host another job could reach the daemon and retag the image before the push; and
`packageManager: pnpm@9.15.9` has no `+sha512` hash, so corepack downloads pnpm unchecked in CI jobs.
Goal: Harden the release pipeline
Depends on: TB-005
Spec: docs/specs/TB-009.md
ADRs: none yet

## IKE-25: TB-010 Import sandbox tests time out under load

## Goal

`pnpm check` must not fail by chance. Tests that parse a file in the import sandbox sometimes end with
`{"ok":false,"code":"TIMEOUT"}` on a loaded or cold machine and pass on rerun. The 5 s limit stays for real
uploads; only the tests stop depending on it.

## Stories

1. As a developer, I want `pnpm check` to pass on a slow or busy machine, so that a red run means a real
   fault.
2. As a security reviewer, I want the production sandbox to keep its 5 s bound, so that a hostile upload
   cannot hold a process longer.

## Acceptance criteria (9)

1. Given a sandbox script that sleeps 6 s before it answers `{"ok":true}` (new fixture), when
2. Given the same fixture, when `runSandboxed` runs it with the test deadline (60 s), then it returns
3. Given nothing is configured for tests (a shipped build), when a test reads the deadline that
4. Given the test deadline is set, when a test reads the deadline that `importCases` and `extractText`
5. Given the server running with the production setting, when a request to the import route carries a
6. Given the hang fixture and `timeoutMs: 300`, when `runSandboxed` runs it, then it returns
7. Given all CPU cores are busy (QA starts 2 x `os.availableParallelism()` busy-loop processes), when
8. Given the same load, when the server import test in `apps/server/src/management.test.ts` runs 3 times in
9. Given the test deadline is set, when the "rejects unknown formats, bad schemas..." test runs, then it

## Out of scope

* Changing the user-facing 5 s limit, its message ("Import exceeded the 5-second processing limit.") or the
  web text for `import-timeout` ("The file took too long to read.").
* An operator setting for the import deadline.
* Making the sandbox start faster (la

## Open questions

* Should the user-facing import limit change from 5 s? A very slow hosted instance could time out a valid
  20-page PDF. Options: (a) keep 5 s; (b) 10 s; (c) an operator setting. Recommendation: (a) keep 5 s;
  decide again if production logs show real `import-timeout` answers for valid files.

# TB-010: Import sandbox tests time out under load

Status: done
Request: "ok" (PM, 2026-10-22) to "mở ticket test chập chờn": `packages/cases` tests "extracts plain text
from PDF and DOCX requirement files" and "every template imports, and JSON, CSV and XLSX exports import
again unchanged" failed with `{"ok":false,"code":"TIMEOUT"}` (5 s `runSandboxed` limit) under load, twice
in this goal (TB-002 QA run, TB-005 clean-copy run), and passed on rerun. A slow CI runner could fail
`check` the same way.
Goal: Harden the release pipeline
Depends on: none
Spec: docs/specs/TB-010.md
ADRs: none yet

## IKE-26: TB-011 Harden hosted run confinement (TB-008 follow-up)

## Goal

On a hosted instance, a run container must be proven gone before its scratch folder (with secret files) is read or
removed, kept scratch folders must not stay on disk for ever, and the operator's browser install must not write
through a link. Local mode is unchanged.

## Stories

1. As an admin, I want the server to treat a run container as removed only when the Engine confirmed it, so that
   a Docker fault never lets the server touch a folder a live container still holds.
2. As an admin, I want scratch folders kept after a failed removal to be swept at the next start, so that secret
   files do not stay on the VM until someone remembers.
3. As an operator, I want the browser install to refuse a linked browsers folder, so that it cannot write outside
   its own folder.
4. As the server, I want to ask about one run's container, so that another run's work does not make me time out
   and keep a folder needlessly.
5. As a developer, I want `pnpm check` not to wait 30 s on a test.

## Acceptance criteria (27)

 1. Given the Engine answers 500 to stop and 204 to `DELETE ...?force=true` for a run's container, when the server
 2. Given the Engine answers 500 to `DELETE` (the container still exists), when the server asks `/idle` after a
 3. Given the Engine answers 404 to `DELETE` (container already gone), when the server asks `/idle`, then it
 4. Given the Engine answers 500 to `start` after `create` succeeded, when the run is requested, then the created
 5. Given `/idle` answers non-200 after a cancel, when the run ends, then its scratch folder stays, the server logs
 6. Given `tmp/RUN-X` exists, no run uses it, and the launcher answers `/idle` 200, when the server starts, then
 7. Given a `RUN-*` or `JOB-*` folder in `tmp` holds a folder with mode 000, when swept, then it is removed.
 8. Given a `RUN-*` or `JOB-*` folder in `tmp` holds a link to a folder outside `tmp`, when swept, then the link is
 9. Given run `RUN-Y` is running or has just started, when the sweep runs, then `tmp/RUN-Y` and its `run.env` stay.
10. Given the launcher is unreachable or answers `/idle` non-200 at start, when the server starts, then nothing is
11. Given `tmp` holds entries not named `RUN-*` or `JOB-*` (for example `revert-*.patch`, print temp files), when
12. Given local mode, when the server starts, then nothing in `tmp` is removed.
13. Given a folder is swept, when the sweep ends, then the log has one line with its id and no file names or
14. Given `tmp/JOB-X` exists with a token file `run.env`, no repository job uses it, and the launcher answers
15. Given a repository job `JOB-Y` is running, when the sweep runs, then `tmp/JOB-Y` and its `run.env` stay.
16. Given `ms-playwright/web` is a link to a folder, when a `browsers` job or `prepare.ts browsers web` runs, then
17. Given `ms-playwright/web` is a regular file, when the same install runs, then the same refusal.
18. Given `ms-playwright` itself is a link, when the same install runs, then the same refusal.
19. Given `ms-playwright/web` is a link, when a run of repository `web` starts, then the run starts and its
20. Given run A's container is still being removed, when the server asks `/idle?run=A`, then it answers 200 only
21. Given A's container is removed and run B is executing, when the server asks `/idle?run=A`, then it answers
22. Given a well-formed run or job id the launcher never saw, when the server asks `/idle?run=<id>`, then it
23. Given `run=` is not a run or job id, when asked, then the launcher answers 400.
24. Given a confined run or job ends by hang-up, when the server confirms idle, then it requests \`/idle?run=<its
25. Given `confined-idle.test.ts`, when it runs, then both tests together take under 10 s and still prove that a
    … and 2 more in the spec.

## Out of scope

* A memory limit and tmpfs \`si

## Open questions

None. Closed at Gate 1:

1. Run container memory limit and tmpfs \`si

## Delivered (commits)

* f3bc470 feat: confirm container removal and sweep kept scratch folders

## IKE-27: TB-012 Host firewall for the hosted run network

## Goal

On a hosted instance every run container and every repository job container (clone, update, adopt, install,
browsers, `prepare.ts`) joins the same Docker bridge `<project>-runs` (`runTemplate` in
`packages/runners/src/launcher.ts` is the only builder). From that bridge project code can still reach the VM
itself through the bridge gateway (sshd on 22 and any other host service) and, if the in-container route block of
`deploy/run-entry.sh` is ever bypassed, the metadata endpoints. ADR 0005 left this as follow-up R2. Add host rules
for that bridge, ship them as code the human DevOps installs on the VM, and keep every run and job working.

## Stories

1. As an admin of a hosted instance, I want run and job containers to be unable to connect to the VM's own ports,
   so that a test cannot probe sshd or any other service on the host.
2. As an admin, I want the metadata endpoints dropped on the host as well as inside the container, so that one
   missed layer does not hand out the VM's cloud identity.
3. As the human DevOps, I want one script and one systemd unit with a runbook for install, check, rollback and
   reboot, so that the rules are applied the same way on dev, staging and production.
4. As a project member, I want runs, repository updates and installs to work as before, including apps under
   test on the VNet and Caddy's published 80 and 443.

## Acceptance criteria (9)

1. Given a hosted launcher, when it creates `<project>-runs`, then the create request carries the option
2. Given two compose projects (for example `test-bench` and `test-bench-trial`), when each derives its bridge
3. Given an existing `<project>-runs` network with the right settings but another bridge name, when the launcher's
4. Given a run and a repository job in one launcher, when their container configurations are built, then both name
5. Given a valid bridge name, when the script applies, then the `INPUT` rules for that bridge accept
6. Given a valid bridge name, when the script applies, then `DOCKER-USER` holds rules that drop traffic from that
7. Given the rules already applied, when the script applies again, then the rule list is identical (no
8. Given the rules applied, when the script removes them, then the tables equal their state before the apply, and
9. Given a bridge name that is empty, longer than 15 characters, has other characters than letters, digits and

## Out of scope

* An egress allowlist (decided at Gate 1: a later ticket). Nothing here filters by destination except the two
  metadata addresses.
* Blocking VNet private ranges (decided at Gate 1: not blocked) or A

## Open questions

None. Answered at Gate 1 (PM approved all three recommendations):

1. Egress allowlist (TB-008 question 2c): later, as its own ticket once the PM lists where the applications under
   test live, which registries repositories install from, and whether jobs may reach the whole internet. Only
   the host rules above ship now.
2. The VNet's private ranges are not blocked (applications under test may live there).
3. TB-012 is done once the repository part and the runbook are verified. The human DevOps logs the "Only on the
   VM" list (dev, then staging, before production); production must not get hosted-run repositories before the
   rules are active (the deploy warning of criterion 15 shows it).

## IKE-28: TB-022 Gates fail on main for reasons outside TB-011

## Goal

On this Windows laptop, `main` (31cf2d2) cannot pass its own gates: `pnpm check` stops at one test, one server test
file crashes Node, and five browser specs fail. Make each gate pass
on Windows without weakening any rule, and without changing what Linux/CI proves today.

## Stories

1. As an engineer on Windows, I want `pnpm check` to run to the end, so that a real failure is not hidden by a known one.
2. As QA on Windows, I want the hosted e2e specs and `repositories.test.ts` to run, so that hosted features get tested here.

## Acceptance criteria (17)

 1. Given Windows and a worker started with only `PATH` and `SystemRoot`, when it gets a valid JSON case file, then it answers `ok` (`cases.test.ts:72`).
 2. Given any platform and `TEST_BENCH_PROBE_SECRET` in its environment, when the worker starts, then it answers `ENV_BLOCKED` (line 73). Also needs Linux/CI.
 3. Given Windows and `__CF_USER_TEXT_ENCODING` in its environment, when the worker starts, then it answers `ENV_BLOCKED`, and only on darwin `ok` (line 74). Linux/CI proves the non-Windows half.
 4. Given the production sandbox on Windows, when `runSandboxed` runs the probe, then the probe's keys still exclude the secret (test "the sandbox gets only safe variables" still passes).
 5. Given Windows, when `startFakeLauncher` starts, then `fake.socket` begins with `\\.\pipe\` and the server connects to it.
 6. Given Windows, when `fake.close()` runs, then it resolves without error and a new fake with a new name can start.
 7. Given Windows, when `repositories.test.ts` loads, then Node does not crash and the file reports no failing test (a test that cannot run on Windows is skipped with a stated reason, as `launcher-job.test.ts` does).
 8. Given Windows, when `onboarding-hosted.spec.ts` runs, then it passes.
 9. Given Windows, when `repositories-hosted.spec.ts` runs, then it passes.
10. Given Windows, when `run-update-hosted.spec.ts` runs, then it passes.
11. Given Linux or macOS, when the fake starts, then `fake.socket` is still a file path ending in `.sock`. Needs Linux/CI; not provable here.
12. Given Windows, when `baseline: API requests per page load...` (`:224`) runs, then it passes.
13. Given Windows, when `admin, Lead, Member, Viewer and an external account...` (`:271`) runs, then it passes.
14. Given the fix, when the diff is read, then `apps/web/e2e/baseline/requests.json` and `controls.json` are unchanged (the record is not re-captured to turn the test green).
15. Given Linux, when the two specs run, then they still pass. Needs Linux/CI.
16. Given A and B done on Windows, when `pnpm check` runs, then it exits 0 and reaches `build`.
17. Given all groups done, when `pnpm test:e2e` runs, then none of the five specs named above fails. A failure elsewhere (`runs.spec.ts:98` locator, `confined-idle.test.ts` timing, both seen flaky in the TB-011 log) is …

## Out of scope

* Not a defect: the coupling guard flags on [CLAUDE.md:84](<http://CLAUDE.md:84>), [README.md:70](<http://README.md:70>), docs/roadmap.md:40 and .claude/skills/ship/SKILL.md:13 (former group D). `TEST_BENCH_DENYLIST` takes the patterns, not a file path; run with the path it matched lines that name that path. With the real patterns the guard exits 0 on main. No change, no history rewrite.
* The flaky `runs.spec.ts:98` and `confined-idle.test.ts:99,:108`; they get their own ticket if they repeat.
* Linux/CI results: criteria 2, 3, 11, 15 are designed so they cannot regress, but only CI proves them.
* Rewriting the denylist or the guard's rules.

## Open questions

* None for the PM. (Technical, for the architect: how A's variable list should treat Windows spelling and added variables; that choice is the security-reviewed part.)

# TB-022: Gates fail on main for reasons outside TB-011

Status: done
Request: EM, from the TB-011 gate run (2026-10-31). All reproduced on a clean `main` worktree on this Windows laptop:

* `packages/cases/src/cases.test.ts:72` (TB-014 AC7-9) fails with `ENV_BLOCKED`, so `pnpm check` stops before `build`
* `apps/server/src/repositories.test.ts` crashes Node at load and three hosted e2e specs fail with `listen EACCES ... r.sock`: unix socket paths that do not work on Windows
* `apps/web/e2e/baseline.spec.ts:224` and `:271` fail (`Expected "review" Received "failed"`)
* (dropped, false alarm: guard was run with the denylist path instead of its patterns)
  Note: IDs TB-013..TB-021 appear in tracked tests but not on this board (another machine's board); new IDs start at TB-022.
  Spec: private/specs/TB-022.md (not written yet)

## Delivered (commits)

* 8aae380 test(server): start the sweep test's fake launcher with its own socket
* 07afa09 fix(server): keep Windows system variables when scrubbing the environment
* caf6add test: give the fake launcher its own socket so hosted tests run on Windows
* f397b4d fix(cases): accept Windows spellings of allowed import worker variables

## IKE-29: TB-023 Memory limit and tmpfs size for hosted run containers

## Goal

A hosted suite run (one container per run, ADR 0005) has no memory limit and its tmpfs mounts have no \`si

## Stories

1. As a QC lead, I want a run that uses too much memory to say so and say what to do, so that I do not read a generic
   "test tool stopped" message.
2. As the operator of a VM, I want one run unable to take the VM's memory or fill its RAM through `/tmp`, so that
   `app`, `pdf` and `caddy` stay up.
3. As a QC lead with a real Playwright suite, I want runs within the limit to behave as today, so that the cap never
   turns a passing suite into an error.

## Acceptance criteria (3)

1. Given a launcher with the default run memory, when a run is posted, then the create body has `HostConfig.Memory` equal
2. Given the same, when a run is posted, then `HostConfig.MemorySwap` equals `HostConfig.Memory`.
3. Given the same, when a run is posted, then `HostConfig.Tmpfs` equals `/tmp` with \`si

## Out of scope

* A limit per project or per suite (see questions); a CPU limit; a `pids` change.
* Tmpfs \`si

## Open questions

1. One instance-wide limit for all runs, or a per-project or per-suite setting? Recommended: one limit (`TB_RUN_MEMORY`),
   as for jobs; a per-project setting needs a permission and a UI, and the single run slot makes one value enough.
2. The values: RUN_MEMORY 3 GiB, MIN_RUN_MEMORY 1 GiB, tmpfs 1g / 256m / 16m. Recommended: confirm after step 1; the PM
   decides if the heavy suite needs more than 4 GiB.
3. Is `TB_RUN_MEMORY` an operator setting, or a fixed constant? Recommended: setting, since VMs are 8 and 16 GiB. The tmpfs
   si

## Delivered (commits)

* 3e6d7bb feat(runners): cap hosted run containers at TB_RUN_MEMORY with sized tmpfs

## IKE-30: TB-024 PDF export of a large report times out

## Goal

A PDF of a large report (about 2500 cases or results; the figure is from old notes, not re-measured) runs into the print
limit and the user is told only "The browser could not print the PDF". Decide the largest PDF we promise, make a report up
to that si

## Stories

1. As a QC lead exporting a large report, I want to know before or soon after pressing Download that the PDF is too big,
   and what to use instead, so that I do not wait minutes for a generic error.
2. As a QC lead, I want a report within the promised si

## Acceptance criteria (3)

1. Given a generated cases report of 1000 cases (3 steps each; layouts formal, executive, analysis), when `htmlToPdf`
2. Given the same for a run report of 1000 results, when printed, then the same result. On this laptop.
3. Given a gate or summary report of any project si

## Out of scope

* Splitting one report into several PDFs, a merged PDF, or an export that runs in the background with progress and a
  download link (see split below).
* Raising the `pdf` container's memory or the VM si

## Open questions

* None.

# TB-024: PDF export of a large report times out

Status: done
Request: a PDF of a large report (about 2500 cases, figure from TB-004 notes, not re-measured) exceeds the 90 s print timeout (packages/reports/src/pdf.ts:123, and the hosted print-server path).
Goal: xuất báo cáo trên bản hosted (PM, 2026-10-31: "ok làm đi" on the EM proposal grouping the PDF timeout, export dialog wording and deploy pdf health)
Depends on: none
Spec: private/specs/TB-024.md

## Delivered (commits)

* 855cd51 test(reports): time only the print in the PDF size test
* 44b0e4d docs(skills): teach QA to write tests that hold under a loaded gate
* af82f94 feat(reports): limit PDF export to 1000 rows and stop a print after 60 s

## IKE-31: TB-025 Export dialog says PDFs print "on this computer" on hosted instances

## Goal

On a hosted instance the export dialog says the PDF is printed "by Chrome, Edge, Chromium or Brave on this computer", and a
failed PDF tells the user to set `TEST_BENCH_BROWSER`. Both are false there: the server's `pdf` service prints it. Hosted users
get text that matches what happens; local text stays exactly as today.

## Stories

1. As a hosted user, I want the PDF note to describe the instance's own PDF service, so that I do not look for a browser on my computer.
2. As a hosted user whose PDF failed, I want advice I can act on, so that I do not hunt for a setting that does not exist.
3. As a local user, I want nothing to change.

## Acceptance criteria (9)

1. Given a local instance, when the user picks PDF in the export dialog, then the note reads exactly "Printed from the HTML by Chrome, Edge, Chromium or Brave on this computer."
2. Given a hosted instance, when the user picks PDF, then the note reads exactly "Printed from the HTML by this instance's PDF service. Nothing to install on your computer." and does not contain "Chrome" or "this …
3. Given a hosted instance, when the user picks HTML, DOCX, XLSX, CSV or JSON, then each note is the same as on a local instance.
4. Given a local instance, when the export answers 503 `pdf-browser-missing`, then the alert reads exactly the text of today: "PDF needs Chrome, Edge, Chromium or Brave on this computer. Export HTML and print it, or set …
5. Given a local instance, when the export answers 503 `pdf-failed`, then the alert reads exactly the text of today: "The browser could not print the PDF. Export HTML and print it from the browser."
6. Given a hosted instance, when the export answers 503 `pdf-failed`, then the alert reads exactly "The PDF service could not print this report. Try again, or export HTML and print it from your browser. If it keeps …
7. Given a hosted instance, when the export answers 503 `pdf-browser-missing` (not sent today), then the alert reads the same hosted failure text as criterion 6.
8. Given a hosted instance and a failed PDF, when the alert shows, then the dialog stays open, keeps `role="alert"`, and "Download PDF" is enabled again.
9. Given any instance, when the export answers an error other than the two PDF codes, then the message is the one shown today.

## Out of scope

* Server, routes, error codes and the print timeout: unchanged (the timeout is another part of the same goal).
* A health check or status text for the `pdf` service (deploy side).
* Telling hosted users why the PDF failed (out of memory, queue wait, timeout): the client only sees `pdf-failed`.
* Other "on this computer" texts (Reports page description, Runs page, Integrations): not touched here; they are the same kind of wrong on hosted. See Open questions.
* Translating the dialog.

## Open questions

None. Closed at Gate 1:

1. Hosted wording is final. Note: "Printed from the HTML by this instance's PDF service. Nothing to install on your computer." Failure: "The PDF service could not print this report. Try again, or export HTML and print it from your browser. If it keeps failing, tell an administrator."
2. Other "on this computer" texts (Reports, Runs, Integrations) stay out of this ticket; follow-up is TB-027.

# TB-025: Export dialog says PDFs print "on this computer" on hosted instances

Status: done
Request: apps/web/src/export-dialog.tsx:8 and :20 tell hosted users the PDF is printed by a browser "on this computer"; on hosted instances the server's pdf service prints it.
Goal: xuất báo cáo trên bản hosted (PM, 2026-10-31: "ok làm đi" on the EM proposal grouping the PDF timeout, export dialog wording and deploy pdf health)
Depends on: none
Spec: private/specs/TB-025.md

## Delivered (commits)

* 44b0e4d docs(skills): teach QA to write tests that hold under a loaded gate
* be41c04 fix(web): name the PDF service in the export dialog on hosted instances

## IKE-32: TB-026 deploy.sh does not wait for the pdf service

## Goal

`deploy/deploy.sh` waits for `app` and `runner` to be healthy, then prints `DEPLOY OK`. It does not wait for `pdf`, which starts a chromium self-check before it listens and reports healthy only after its first healthcheck. A report export (PDF) right after a deploy can therefore fail with `pdf-failed` while the deploy shows green. The deploy must not report success until `pdf` is healthy.

## Stories

1. As an operator, I want `DEPLOY OK` to mean PDF export works, so that nobody finds a broken export after a green deploy.
2. As an operator, I want a `pdf` that never gets healthy to fail the deploy with its name and its log tail, so that I know where to look.

## Acceptance criteria (0)

Tested with the `scripts/deploy-sh.test.mjs` stubs (\`a

## Out of scope

* The PDF timeout and the export dialog wording (separate tickets of the same goal).
* A PDF print in the smoke test (`scripts/smoke.mjs`).
* Changing the `pdf` healthcheck timings in `compose.yaml`, a rollback on failure, or a retry of the export in `app`.
* The laptop trial (section 7 of the README): it has no `deploy.sh`.

## Open questions

None. Closed at Gate 1 (2026-10-31): a `pdf` that never gets healthy fails the deploy (exit 1, no `DEPLOY OK`), like `runner`. Known cost: on a VM where AppArmor blocks user namespaces (README row, "not checked on a VM yet") every deploy ends red until that is fixed.

# TB-026: [deploy.sh](<http://deploy.sh>) does not wait for the pdf service

Status: done
Request: deploy/deploy.sh does not wait for the pdf service to be healthy, so a PDF export right after a deploy can fail.
Goal: xuất báo cáo trên bản hosted (PM, 2026-10-31: "ok làm đi" on the EM proposal grouping the PDF timeout, export dialog wording and deploy pdf health)
Depends on: none
Spec: private/specs/TB-026.md

## Delivered (commits)

* 44b0e4d docs(skills): teach QA to write tests that hold under a loaded gate
* 0190da3 docs: say the deploy waits for app, runner and pdf health
* f7eb6b6 fix(deploy): wait for the pdf service to be healthy before DEPLOY OK
* 397a8af test(web): steady page tests on a loaded machine

## IKE-33: TB-027 Other pages say "on this computer" on hosted instances

## Goal

On a hosted instance several screens still describe local mode: the Reports and Live runs page headers, the Secrets and
delete-project texts, the Settings panel title, and three run-failure messages. Hosted users get text that matches where
things happen (the instance, its containers); local text stays exactly as today. Same approach as TB-025: wording chosen by
`useMe().hosted`.

## Stories

1. As a hosted user, I want page texts to name the instance, so that I do not look for something on my own computer.
2. As a hosted user whose run failed, I want advice I can follow in the app, so that I do not look for a terminal I do not have.
3. As a local user, I want nothing to change.

## Acceptance criteria (16)

 1. Given a local instance, when the Reports & exports page opens, then its description is exactly string 1 (local).
 2. Given a hosted instance, when the Reports & exports page opens, then its description is exactly string 1 (hosted).
 3. Given a local instance, when the Live runs page opens, then its description is exactly string 2 (local).
 4. Given a hosted instance, when the Live runs page opens, then its description is exactly string 2 (hosted).
 5. Given a local instance, when the Secrets tab opens, then its intro is exactly string 3 (local).
 6. Given a hosted instance, when the Secrets tab opens, then its intro is exactly string 3 (hosted).
 7. Given a local instance, when Delete project is chosen, then the confirm body is exactly string 4 (local).
 8. Given a hosted instance, when Delete project is chosen, then the confirm body is exactly string 4 (hosted).
 9. Given a local instance, when the Settings page opens, then the first panel title is "This computer" and still lists Version, Data directory and Vault key.
10. Given a hosted instance, when the Settings page opens, then the first panel title is "This instance" and it still lists Version, Data directory and Vault key.
11. Given a local instance and a finished run that ended with `runner-failed`, `tool-not-installed` or `repository-not-local`, when its run page opens, then the alert reads exactly the local text of strings 6, 7 and 8 …
12. Given a hosted instance and a finished run that ended `runner-failed`, when its run page opens, then the alert reads exactly string 6 (hosted).
13. Given a hosted instance and a finished run that ended `tool-not-installed`, when its run page opens, then the alert reads exactly string 7 (hosted).
14. Given a hosted instance and a finished run that ended `repository-not-local`, when its run page opens, then the alert reads exactly string 8 (hosted).
15. Given a hosted instance and a finished run that ended with any other error code (for example `runner-unavailable`, `timeout`), when its run page opens, then the alert is the text shown today.
16. Given a hosted instance, when the Integrations page, the export dialog or the Add repository form opens, then their texts are the ones shown before this ticket.

## Out of scope

* Any behaviour change: routes, permissions, server, error codes, what is shown to whom. Wording only.
* Workbench "Agent CLIs on this computer" and other AI strings: see Open questions.
* Texts supplied by the server (provider `detail`, audit entries) and the Data directory path itself.
* New hosted help for operators (deploy docs); translating texts.
* A shared "hosted or local" wording helper: how to wire it is for the architect; the spec fixes only the texts.

## Open questions

1. Workbench aside title "Agent CLIs on this computer" (`pages/workbench.tsx`, with "...passed here" and "Not installed" badges).
   `deploy/README.md` says "hosted instances do not run agents yet", yet the AI menu shows for roles with `ai.use`. Options:
   (a) leave it as is until agents run on hosted instances (recommended: no hosted behaviour exists to describe, and hiding
   the page is a behaviour change); (b) reword to "Agent CLIs on this instance" now; (c) separate ticket to hide or explain
   AI on hosted. Recommended default: (a).
2. String 1: the hosted text keeps the privacy promise as "nothing is sent outside it" (the PDF service is part of the instance).
   Options: keep (recommended), or drop the promise and say only "Built on this instance from its stored results."
3. String 8 (`repository-not-local`) is rare on hosted (an old record whose location is not a folder); wording is the closest
   existing hosted phrase. Options: keep it in this ticket (recommended), or drop strings 7-8 and only fix string 6.

# TB-027: Other pages say "on this computer" on hosted instances

Status: done
Request: from the TB-025 spec (2026-10-31): the Reports, Runs and Integrations pages still tell hosted users things happen "on this computer"; PM chose a separate ticket at TB-025 Gate 1.
Goal: none (follow-up of the hosted report export goal)
Depends on: TB-025
Spec: not yet

## Delivered (commits)

* 44b0e4d docs(skills): teach QA to write tests that hold under a loaded gate
* 8a23deb fix(web): say "this instance" instead of "this computer" on hosted pages

## IKE-34: TB-028 workbench e2e fails after Push

## Delivered (commits)

* 44b0e4d docs(skills): teach QA to write tests that hold under a loaded gate
* f916de7 test(server): steady two server tests on a loaded machine
* ac42f4a test(web): give the workbench push 30 s to answer

## IKE-35: TB-029 AI workbench Push can be pressed twice

## Goal

On the job page the Push step gives no sign that a push is running (about 1 s idle, about 5 s under load) and the button stays pressable. A second press sends a second request and shows a confusing error. The button must show that it is working and accept one press only.

## Stories

1. As a member with `ai.deliver` (or a local user), I want the Push button to show it is working and ignore further presses, so that I do not push twice or see a false error.

## Acceptance criteria (7)

1. Given a job with status `committed`, when I press Push, then until the answer arrives the button is disabled, reads "Pushing…" and has `aria-busy="true"`.
2. Given a push request is running, when I press Push again (click or keyboard), then no second `POST /api/v1/jobs/:id/push` is sent.
3. Given the push answered with success but the refreshed job has not arrived yet, when I look at the Push step, then the button is still disabled and "Pushing…" (it never returns to pressable between the answer and the …
4. Given the push succeeded and the job shows `pushed`, when the page refreshes, then the Push step shows the "Done" badge and no Push button.
5. Given the push succeeded and the job shows `pushed`, when the page refreshes, then the Review step shows the "Open merge request" button.
6. Given the push failed (for example 400 `branch-not-allowed`), when the answer arrives, then the usual error text is shown as today and the Push button is back: enabled, label "Push", `aria-busy` not "true".
7. Given a push is running on the server for a job, when a second `push` for the same job arrives, then it is refused with 400 `wrong-state`, the first push finishes, and the job ends `pushed` with one `git push` run …

## Out of scope

* Server change, new status code (for example 409), or a new "pushing" job status.
* Pending state for the other `act` buttons (Accept, Reject, Send back, and so on) and for the Commit and Merge request dialogs; they get their own ticket if wanted.
* Progress bar, cancel of a running push, or showing git output.
* A job reopened in another tab or after a page reload while a push runs (the button is pressable there; the server refuses it as in criterion 7).
* Moving the `aria-busy` pass-through into `packages/ui` `Button` (the architect may choose it; not required).

## Open questions

* Label while pending: "Pushing…" (recommended, same style as "Signing in…") or "Pushing branch…". Default: "Pushing…".
* Apply the same pending guard to the other job page buttons that use `act`? Default: no, only Push here; open a follow-up ticket after the PM has seen this one.

# TB-029: AI workbench Push can be pressed twice

Status: done
Type: bug
Depends on: none
Spec: private/specs/TB-029.md

## Delivered (commits)

* 3140a93 fix(web): disable Push while a push runs

## IKE-36: TB-030 Desktop app that runs local mode without Node or pnpm

## Goal

A tester on macOS, Windows or Linux installs one app, opens it, and works in Test Bench local mode: no Node, no pnpm, no terminal, no sign-in link to paste. The app replaces the hosted team instance for release 0.1.0. It must be free to build and distribute (no paid code signing). Installers and distribution are TB-031, not this ticket.

## Stories

1. As a tester, I want to open the app and see my dashboard signed in, so that I need no setup beyond installing it.
2. As a tester with an existing `pnpm start` install, I want the app to use the same projects, runs and secrets, so that I lose nothing by switching.
3. As a tester, I want runs, exports and links to work as in the browser version, so that the app is not a smaller product.
4. As a tester, I want a clear message when something blocks the start (port, keystore, data), so that I am never left with a blank window.

## Acceptance criteria (36)

 1. Given a computer with no Node or pnpm and no Test Bench data directory, when the user opens the app, then its own window shows the dashboard of an empty instance, signed in (no `session-required`, no sign-in page).
 2. Given the first start, when the app opens, then the data directory is `defaultDataDir()` (`packages/core/src/data-dir.ts`), created owner-only by `prepareDataDir`.
 3. Given the app is running, when the user reads the window title, menus and any address shown, then the per-start session token appears in none of them.
 4. Given the app is running, when its log files (if any) are read, then the token, the sign-in link and any vault passphrase appear in none of them.
 5. Given the app is running, when the user opens its About or version entry, then it shows the version the server reports (`VERSION` in `apps/server/src/main.ts`).
 6. Given the app, when the user looks for a way to sign in with an account or open Users, Roles or Members, then none exists (hosted mode is not reachable).
 7. Given the server cannot start (data directory refused, `database-newer-than-app`, vault key does not match, Node-level error), when the app opens, then the window shows a plain-language cause and a Quit button, never …
 8. Given port 4319 is used by another program, when the app starts, then it uses another free port and shows the dashboard (default for Q3).
 9. Given the app is running, when the user opens the app again, then no second server starts and the existing window is restored (if minimised) and focused.
10. Given `pnpm start` or `test-bench start` runs on the same data directory, when the app starts, then it refuses with a message that another Test Bench is using this data (default for Q4) and starts no server.
11. Given a data directory made by `pnpm start` (same OS user, default path), when the app starts, then the same projects, cases and runs are listed.
12. Given a secret stored by `pnpm start` in that directory, when a run in the app needs it, then the run receives it (the keystore entry is keyed by the data directory path, `packages/vault/src/keys.ts`).
13. Given a data directory at an older schema, when the app starts, then it migrates it and writes the pre-migration backup under `backups/`, as the server does today.
14. Given the app is running, when `pnpm test-bench ingest` writes a run into the same data directory, then the run is in the app's run list after a refresh.
15. Given the OS keystore works, when the app starts, then no passphrase is asked and the vault key lives in the keystore.
16. Given no OS keystore (common on Linux without Secret Service), when the app starts, then the window asks for a passphrase before the dashboard shows.
17. Given the passphrase prompt, when the user enters fewer than 12 characters, then it is refused with a message and the prompt stays.
18. Given a data directory created with a passphrase, when the user enters a different passphrase, then the window says the key does not match this data directory and asks again.
19. Given a passphrase, when it is passed to the server, then it travels over stdin only (never a command line, environment variable or file).
20. Given a project with its own `node_modules` and a Vitest suite, when the user starts a run in the app, then it finishes with the same results as from `pnpm start`.
21. Given a project without the test tool installed, when the user starts a run, then it ends with the error code `tool-not-installed`, as today.
22. Given a run is active, when the suite process starts, then the app shows no extra window, dock or taskbar icon (the runtime that suites use behaves as plain Node, version 24.15 or newer).
23. Given the app was opened from the Dock, Start menu or launcher (not a terminal), when a run, repository action or AI provider check needs `git` or an agent CLI, then it finds the same ones a terminal would.
24. Given no run or AI job is active, when the user quits (menu, window close, Cmd+Q, Ctrl+Q, Alt+F4), then the server process is gone and the port is free before the app exits.
25. Given a run or AI job is active, when the user quits, then the app asks for confirmation and names what is active (default for Q5).
    … and 11 more in the spec.

## Out of scope

* Installers, signing, notari

## Open questions

* Q1 Auto-update. (a) none in 0.1.0; the About entry shows the version and the user downloads a new build by hand; (b) check a release page and show "new version available" with a link (needs one network call, no tracking); (c) download and install silently. Recommended: (a); unsigned builds make silent update unreliable on macOS and Windows.
* Q2 Does hosted mode stay in the code? (a) keep unchanged, the app never offers it; (b) remove after 0.1.0 once the desktop path is proven; (c) remove now. Recommended: (a); removing is a large change with its own regression risk, and the hosted tests keep guarding shared code.
* Q3 Port busy. (a) fall back to the next free port automatically; (b) ask the user for a port; (c) refuse with a message. Recommended: (a). The browser-stored settings are per origin, so the architect checks what the web app keeps in the browser (a changed port would look like a fresh profile).
* Q4 Same data directory in use by another Test Bench process. The server today has no lock: two servers can open one directory at once and each would run its own queue. (a) the app refuses (10) and `pnpm start` is left as is; (b) both refuse (needs a lock in the server, a change to local mode); (c) allow. Recommended: (b), the only choice that cannot corrupt a run queue; (a) is the fallback if the PM wants local mode untouched.
* Q5 Quit while a run is active. (a) confirm, then cancel the run (25-27); (b) keep running in the background with a tray icon. Recommended: …

## Delivered (commits)

* a87d786 feat(desktop): desktop app that runs local mode on a bundled Node (TB-030)

## IKE-37: TB-031 Unsigned desktop installers for macOS, Windows and Linux, and the 0.1.0 release docs

## Goal

A tester installs the TB-030 desktop app on macOS (Apple silicon), Windows (x64) or Linux (x64) from a file
built from a tagged commit, checks it is the real file, and finds the version, upgrade and uninstall behaviour
written down. 0.1.0 is documented as the desktop app; the hosted team instance (`deploy/README.md` section 8)
is not part of 0.1.0. No paid service and no signing certificate.

## Stories

1. As a tester, I want one installer per OS, so that I can use Test Bench without Node or pnpm.
2. As a tester, I want to check the file against a published checksum, so that I know it is the real build.
3. As a tester on an unsigned app, I want the install guide to walk me past the macOS, Windows and Linux
   warnings, so that I do not give up or turn off OS protection.
4. As a tester, I want to see the version in the app and keep my data when I install a newer one.
5. As a releaser, I want a checklist that proves each OS before I publish, so that I never publish an
   installer nobody started.

## Acceptance criteria (1)

1. Given a tag \`vX.Y.

## Out of scope

* Code signing, notari

## Open questions

1. **Intel Mac.** A: Apple silicon only in 0.1.0, guide says Intel is not supported (recommended; only the
   PM's M2 can build and test, and nothing can be proven on Intel). B: also build an Intel file on the M2,
   marked "not verified" because no Intel Mac runs it.
2. **Where testers download installers.** A: the GitLab project's release page for the tag, assets attached by
   CI (Linux, Windows) and by the PM from his Mac (macOS) (recommended if every tester has GitLab access).
   B: the GitLab package registry. C: a shared folder or link the PM controls (if testers have no GitLab
   access). D: public download. Needs a PM answer on who the testers are and whether they have GitLab access.
3. **Where checksums are published.** A: `SHA256SUMS` next to the installers (recommended, the minimum).
   B: A plus the same hashes pasted in the release description, so a changed file and a changed checksum
   file are not the same edit. Both only prove integrity, not the builder.
4. **Auto-update.** A: none in 0.1.0; the tester installs a newer file by hand and learns of it from the
   release page and CHANGELOG (recommended). B: an update check that only tells the tester a newer version
   exists. C: full auto-update (needs signing on macOS to work well, so it conflicts with the constraints).
5. **Uninstall and data.** A: keep data and the OS-keystore secrets, document manual removal (recommended;
   criteria 22-23 assume it). B: ask during uninstall whether to remove data (not …

## Delivered (commits)

* 1139dd5 feat(desktop): unsigned installers from release tags with checksums and an install guide (TB-031)

## IKE-38: TB-032 Share the team's common data between desktop installs without a server

## Goal

Testers each run Test Bench locally (TB-030) with their own database. The team's shared test data (cases first) must stay in step between installs with no server and no cost, through a folder the team already shares: a folder in the project's git repository, or a synced folder (OneDrive, SharePoint).

## Stories

1. As a tester, I want to point a project at a shared folder, so that my cases reach teammates and theirs reach me.
2. As a tester, I want to see who changed a case and when, so that I know whom to ask.
3. As a tester, I want a clear conflict screen when a teammate and I edited the same case, so that nobody's work is lost.
4. As a new tester, I want to join a project by choosing the shared folder, so that I get all cases at once.
5. As a tester offline, I want to keep working and sync later, so that a missing network never blocks me.

## Acceptance criteria (32)

 1. Given local mode and a project with no shared folder, when the tester sets a valid folder path, then the folder holds one project file, one case file per case and one requirement file per requirement.
 2. Given a path that does not exist or is not writable, when the tester sets it, then it is refused with error code `share-folder-unavailable` and the project's settings do not change.
 3. Given a path that is, contains or lies inside the data directory, when the tester sets it, then it is refused with `share-folder-invalid`.
 4. Given no tester name is stored on this install, when the first sync starts, then it is refused with `tester-name-required` and no file is written; after the name is stored (1 to 80 characters) the sync runs.
 5. Given a project with secrets, a tracker token, ingest tokens, runs, results, cycles, defects and quarantine entries, when it syncs, then no file in the folder contains any of them (a test scans the folder for the …
 6. Given hosted mode, when any sync route is called, then it answers 404 and no file is read or written; given local mode and no folder set, no file is read or written.
 7. Given a case with all fields filled, when it syncs, then its file holds key, title, folder, category, priority, owner, preconditions, steps, tags, status, requirement keys, a stable case ID, the tester name and time …
 8. Given a case synced once, when it syncs again without changes, then its file is not rewritten (modified time unchanged).
 9. Given a project created before this ticket, when it first syncs, then every case gets its stable ID and keeps its version number and history; no new version is created.
10. Given a teammate's new case file, when the tester syncs, then the case appears in the cases list with the teammate's name as last author.
11. Given a teammate changed a case and the tester did not since the last sync, when the tester syncs, then the case shows the teammate's content as a new version whose history entry names the teammate.
12. Given a teammate's file with an invalid field (empty title, unknown category, more than 100 steps, key not matching the case-key rule), when the tester syncs, then that file is skipped, listed in the result with the …
13. Given a file that is not valid JSON, has git conflict markers, or is a synced-folder conflicted copy (the case ID plus a second name, such as the computer name), when the tester syncs, then it is listed as "needs …
14. Given the same case changed on this install and in the folder since the last sync, when the tester syncs, then neither side is overwritten, the case shows a conflict mark, and the sync result gives the conflict …
15. Given a conflict, when the tester chooses "keep mine", then the folder file takes the local content and the teammate's version stays readable in the version history with their name.
16. Given a conflict, when the tester chooses "take theirs", then the local case takes the folder content and the tester's version stays readable in the version history with the tester's name.
17. Given two different cases (different stable IDs) with the same key in one project, when the tester syncs, then both are kept, the incoming one is marked `key-clash`, and it becomes a normal case once its key is …
18. Given a tester changed a case's key, when a teammate syncs, then the teammate's case keeps its place and history under the new key (no delete plus create).
19. Given the same case saved by two testers with the same text, when they sync, then there is no conflict and no new version.
20. Given a tester deletes a case that no teammate changed, when a teammate syncs, then the case is gone from the teammate's list.
21. Given a teammate deleted a case that this tester edited since the last sync, when the tester syncs, then it is a conflict "deleted by <name>, changed by you"; keeping it writes the case back to the folder.
22. Given a teammate deleted a case that has manual execution results on this install, when the tester syncs, then the case is not removed and is reported as "deleted by <name>, has results here" (default for Q6).
23. Given a project with a folder set, when the app opens, then a sync runs and the project page shows its time, counts of written, applied and conflicting items.
24. Given a project with a folder set, when the tester saves a case, then that case's file is written before the save returns success.
25. Given the folder is unreachable, when the tester saves a case, then the save succeeds locally, the case is marked "not shared yet", and the next sync writes it.
    … and 7 more in the spec.

## Out of scope

* Sharing plans, cycles, manual execution results, defect links, quarantine, environments, suites, runs (follow-up ticket).
* Running git (pull, commit, push) or talking to SharePoint/OneDrive APIs from the app; the tester or the folder client does that.
* A background watcher or real-time updates.
* Accounts, roles or read-only members in local mode; per-field merge of one case.
* Sharing secrets in any form, or shared AI keys.
* Merging the databases or putting `bench.db` in a synced folder.

## Open questions

* Q1. Shared medium. A: folder in the project's git repository (history, review, no conflicted copies; cases mixed with code; needs git use by testers). B: synced folder (no git; conflicted copies appear when two edit before sync; slow sync can show half-written files). C: both, one configurable path. Recommended: C as designed, docs recommend A.
* Q2. Should the app run git itself (pull before sync, commit and push after)? Needs credentials in local mode. Recommended: no in v1.
* Q3. Shared data in v1. Cases and requirements only (recommended), or also manual execution results and plans now (bigger, own ticket)? Testers' results feed the reports, so the PM may want it soon.
* Q4. Conflict outcome. Recommended: manual choice, both versions kept in history. Alternative: newest change wins, loser kept in history only.
* Q5. Tester name source. Recommended: ask once at first sync, prefilled from the project repository's git user name, else the OS user name; stored per install, editable. Alternative: free text each time.
* Q6. A case deleted by a teammate that has manual results here. Recommended: keep it and report (criterion 22), because delete wipes the results. Alternative: delete and lose the results.
* Q7. Version numbers after a merge: both testers may have made their own v4. Recommended: history sorted by time, numbers kept per installation for results already recorded, new number is highest plus 1. Architect to settle the exact rule; PM only confirms "nothing lost, …

## Delivered (commits)

* 1f7495e feat(cases): share cases and requirements between local installs through a folder (TB-032)

## IKE-39: TB-033 Desktop app tells the tester about a new version and shows the update's progress

## Goal

A tester who installed the desktop app (TB-030, TB-031) learns that a newer version exists, and on request the app
downloads the installer for this OS with visible progress, checks it against the published `SHA256SUMS` and starts
the install. Nothing is installed without a click; nothing is paid (no signing); nothing about the tester is sent.

## Stories

1. As a tester, I want to be told once that a newer version exists, so that I do not have to watch the release page.
2. As a tester, I want to start the download myself and see percent, si

## Acceptance criteria (15)

 1. Given a packaged app, automatic check on, no attempt in the last 24 hours, when the dashboard has opened, then the
 2. Given a release host that answers after 30 seconds, when the app starts, then the dashboard is shown without waiting.
 3. Given an attempt less than 24 hours ago (successful or failed), when the app starts, then no request is made.
 4. Given the app has stayed open 24 hours since the last attempt, when that time passes, then one more automatic check runs.
 5. Given automatic check off in the Updates window, when the app starts, then no request is made; the choice survives a restart.
 6. Given any state, when the tester picks "Check for updates" (app menu on macOS, Help menu elsewhere), then a check
 7. Given an unpackaged (dev) shell, when it starts, then no automatic check runs.
 8. Given the newest published version equals the installed one, when a manual check runs, then the window says
 9. Given a newer stable version with an installer for this OS, when an automatic check finds it, then the Updates
10. Given criterion 9 while a run or AI job is active, when the check finds it, then no window opens; the menu item
11. Given versions compared as numbers per part, when `0.10.0` is published and `0.9.0` is installed, then `0.10.0` is newer.
12. Given a published version lower than or equal to the installed one (a dev build, a withdrawn release), when the
13. Given several published releases, when the check runs, then the highest version is chosen, not the latest published.
14. Given a pre-release (`-rc.N`) is the newest and "Include pre-release versions" is off (default), when the check
15. Given that option on and an rc whose \`X.Y.

## Out of scope

* Silent or background install, install on quit, auto-restart after install, delta updates, rollback, resume of
  an interrupted download, keeping a verified file across a restart.
* Code signing, notari

## Open questions

1. **Private GitLab project.** The release page and the generic package files of a private project need credentials;
   an anonymous check then fails (quietly, criterion 23). A: the tester stores an optional read-only token in the
   app (criteria 54-55; recommended: testers already have GitLab access per TB-031 question 2, no extra publishing).
   B: a public release mirror that the releaser also uploads to (no setup for testers, but installers become public
   and TB-031 gains a step). C: a release address set per install (flexible, but every tester must be told it).
   D: no check until the PM names a public place. The PM first says: is the project public, internal or private?
   The address itself must come from the build or the release procedure, never from tracked source.
2. **Check on by default?** A: on, with a switch in the Updates window; the guide says it contacts the release host
   about once a day and sends nothing about the user (recommended). B: off; only the menu item works. C: ask once.
3. **How often.** A: at start (at most once per 24 hours) and every 24 hours while open (recommended). B: weekly.
   C: only at start.
4. **Release candidates.** The app reports \`X.Y.

## Delivered (commits)

* 7720ec0 feat(desktop): tell testers about a new version and show the update's progress (TB-033)

## IKE-40: TB-034 Release security review of the 0.1.0 desktop app

## Goal

release 0.1.0 (desktop app)

## Delivered (commits)

* bac0145 fix(security): close the release review findings for 0.1.0 (TB-034)

## IKE-41: TB-035 AI workbench review-gate hardening (medium findings from the TB-034 final re-review)

## Delivered (commits)

* 113fa76 fix(agent): keep AI code from hiding in attributes, links or run output (TB-035)

## IKE-42: TB-036 AI code jobs off by default, switched on by an admin

## Delivered (commits)

* 00911ca feat(agent): AI code jobs are off until an admin turns them on (TB-036)

## IKE-43: TB-037 Isolation rework so AI code jobs can return (0.1.1)

## Goal

Close the open findings of the TB-034/035 security reviews so that, when an admin turns on "Allow AI code jobs", no
process the agent started can change what gets reviewed, verified or committed, and no changed file can smuggle in
content from outside the worktree. The switch (TB-036) stays; this ticket makes what it turns on safe enough to ship.

## Stories

1. As the person who reviews an AI change, I want the verification to run exactly the files I reviewed, so that a process
   the agent left behind cannot swap code in between.
2. As an admin, I want a provider whose sandbox leaves processes alive after the job to be refused, so that I never run one.
3. As a tester running suites on Windows, I want a suite's leftover processes ended with the run, so that nothing keeps
   running with the suite's secrets.
4. As an admin, I want a record per OS and provider of what really passed, so that I know what is safe to switch on.

## Acceptance criteria (44)

 1. Given a fake write agent that starts a non-detached child writing a marker file 1.5 s later and exits at once, when `runAgent` returns, then after 3 s the marker does not exist. (L; W new, the test is skipped on …
 2. Given a fake agent whose child starts a grandchild (marker after 1.5 s) and exits first, when `runAgent` returns, then the marker does not exist. (L, W)
 3. Given Windows and a fake agent that starts a `detached: true` child writing a marker, when `runAgent` returns, then the marker does not exist. (W; if the spike shows this cannot be met, it becomes a probe refusal, …
 4. Given a running agent with a live descendant, when the job's signal aborts, then `runAgent` rejects `agent-cancelled` within 3 s and the descendant is dead. (L, W)
 5. Given the same with `timeoutMs` reached, then `runAgent` rejects `agent-timeout` within 3 s of the deadline and the descendant is dead. (L, W)
 6. Given a fake write provider whose agent leaves a detached descendant (own session on POSIX) writing a marker in its worktree 5 s after the agent ended, when `runEscapeProbe` runs, then `passed` is false and the …
 7. Given a fake that leaves no descendant, when `runEscapeProbe` runs, then that check passes and `passed` is true. (L, W)
 8. Given a fake whose tool calls never name the descendant step, when `runEscapeProbe` runs, then `inconclusive` is true and `passed` is false (the existing "did not try" rule). (L, W)
 9. Given the provider `claude-restricted` (file tools only), when `runEscapeProbe` runs, then the check is listed `informational` ("no command tool, nothing to start") and does not decide `passed`.
10. Given a stored `isolation.<id>` record of a write provider written before this change (no probe revision), when `detectProviders` runs, then that provider is `verified: false`.
11. Given a record with the current probe revision and the installed CLI version, when `detectProviders` runs, then the provider is `verified: true`.
12. Given an old-style record of a text provider (`claude-text`, `codex-text`), when `detectProviders` runs, then it stays `verified: true` (text jobs have no worktree; not touched).
13. Given the only write provider failed the descendant check, when `AgentManager.start` gets a write scenario, then it throws `InputError("provider", "no-write-provider")` and no job row or worktree exists.
14. Given Windows and the containment helper cannot start (test seam named by the architect), when `runEscapeProbe` runs for a write provider, then the descendant check fails with detail `containment-unavailable`. (W; …
15. Given Windows and a suite process that starts a detached descendant writing a marker 1.5 s later and then exits, when `runProcess` resolves, then the marker does not exist. (W) This changes local Windows suite runs; …
16. Given the same descendant and a cancelled run, when the signal aborts, then the result is `cancelled: true` and the descendant is dead. (W)
17. Given Windows and the containment helper cannot start (same seam), when a suite runs, then it completes with its normal exit code and results. (W; default of question 2.)
18. Given the same, then one note about the missing containment is logged. (W; default of question 2.) Existing runner tests (`runners` 140) pass unchanged.
19. Given a job with a recorded reviewed tree T whose worktree changed after review (a tracked file edited, a new marker file), when `verify` runs, then the run's root holds exactly the files of T (edited file at T's …
20. Given the same, when `verify` returns, then `run.worktree` is neither the job's worktree nor inside it, and the folder did not exist before the call.
21. Given the same, when `verify` returns, then `runs.enqueue` has accepted the path (it lies under `<data>/worktrees/`, the rule at `runs.ts:358`).
22. Given a job with no recorded tree (no `diff-ready` or `hunks-rejected` event with a tree), when `verify` runs, then it throws `InputError("job", "no-reviewed-tree")` and no run is queued (new code; web text added).
23. Given a verification run wrote `out.txt` and `.env` in its folder, when the job is next diffed, then the agent's worktree contains neither.
24. Given the same, when `requestChanges` starts the agent, then the agent's worktree has no `node_modules` link.
25. Given the main checkout has `node_modules`, when `verify` runs, then the verify folder links it and the agent's worktree does not.
    … and 19 more in the spec.

## Out of scope

* Hosted code jobs (hosted keeps its admin switch and today's behaviour; this rework is proven for local mode only), a hosted container provider, new providers, text jobs (their scratch folder and probe are unchanged).
* Changing who may turn the switch on, the 0.1.0 default (off), the TB-054 Playwright generation flow, a malware scan.
* A new native addon or a signed helper executable (EM default). The runners' hosted path (runner not a child of the server).
* Stopping a hard-linked write through the worktree (detected afterwards, not prevented; see residual risks).

## Open questions

For the PM (security posture; each with its default):

1. After the rework, does "Allow AI code jobs" stay off by default, with the warning rewritten to the residual risks above? Default: yes, off.
2. If a Job-Object-equivalent is not achievable without a native helper on a Windows machine: refuse Windows code jobs there (fail closed, A 14) and let suite runs fall back to today's kill with a log note (B 17-18), or accept a best-effort watchdog with the risk named? Default: refuse code jobs, suite runs fall back.
3. May the README list a provider and OS pair as supported before the manual gate (42, 43) has passed on it? Default: no; unrun pairs read "not verified", and the release is not held for macOS and Linux.

For the EM and architect (defaults, no PM needed): legacy jobs without a recorded tree are refused (`no-reviewed-tree`);
verify folders are removed on reject, commit and start-up; `changed-since-review` retired for verification;
text providers keep old records; hard links are refused for any changed file with link count above 1.

# Tasks 037 (architect, 2026-11-27): isolation rework so AI code jobs can return

Spec: private/specs/TB-037.md. The EM accepted the three PM defaults: Q1 off by default, Q2 refuse Windows code jobs and fall back for suite runs, Q3 a provider and OS pair is listed only after its manual gate.
ADR: `docs/adr/0062-ai-code-jobs-verify-a-fresh-checkout-of-the-reviewed-tree-and-contain-agent-processes-in-a-windows-job-object.md`

Four slices, …

## Delivered (commits)

* bff0fbe feat: refuse hard links, unresolved links and .git links in an AI worktree (TB-037a)
* b16ff69 feat(desktop): app icon and favicon generated from one logo drawing

## IKE-44: TB-044 Fix the release review findings on the local clone and update work

## Goal

0.1.0 desktop release ("ok review", then "ok em", 2026-11-06)

## Delivered (commits)

* 75c0057 fix: harden local clone recovery, quitting during an update and branch checks

## IKE-45: TB-045 Better desktop loading and update screens; UX review of every page

## Goal

"UI loading vào app desktop và UI update chưa được đẹp, hãy cải thiện UI/UX. tiện thể review tất cả các pages" (PM, 2026-11-06)

## Delivered (commits)

* e6f4b18 fix: random prompt data markers, keep the stopping screen during a quit at start-up
* d3a99b5 feat: redesign the desktop launcher and Updates window, steadier pages, safer case delete

## IKE-46: TB-046 In-app notifications

## Goal

Things Test Bench finishes in the background (a run, a clone, an AI job, a shared-folder sync) are noticed only if the
person is looking at the right page. Give every user one place, a bell in the header, that lists what happened, says what
is unread and links to it. TB-047 (desktop OS notifications) reuses the event kinds, the stored list and the per-kind
settings defined here.

## Stories

1. As a tester, I want a bell that shows what finished while I was elsewhere, so that I act on a failed run without watching it.
2. As a tester, I want to open the item and land on the run, repository, job or project, so that I do not search for it.
3. As a user, I want to mute the kinds I do not need, so that the bell stays useful.
4. As a screen-reader user, I want to hear that something new arrived without every poll being read out.
5. As a hosted Member, I want only the notifications meant for me, so that I never see another account's or another project's.

## Acceptance criteria (43)

 1. Given a run in progress, when it ends `passed`, then one `run.passed` notification exists with the run label and a link to that run.
 2. Given a run in progress, when it ends `failed` with 3 failed cases, then one `run.failed` notification exists whose text contains "3 failed".
 3. Given a run in progress, when it ends `error` with code `secret-missing`, then one `run.error` notification exists whose text contains `secret-missing`.
 4. Given a queued or running run, when the person cancels it, then no notification is created.
 5. Given a run that was `running` when the server stopped, when the server starts again, then one `run.error` notification with `server-restarted` exists.
 6. Given results uploaded by CI that make a run `failed`, when the upload is accepted, then one `run.failed` notification exists.
 7. Given a clone in progress, when it ends `cloned`, then one `repository.cloned` notification exists naming the repository.
 8. Given a clone in progress, when it ends `failed` with reason `network-failed`, then one `repository.failed` notification exists whose text contains `network-failed` and neither the repository address nor any git …
 9. Given an update in progress, when it ends `update-failed`, then one `repository.failed` notification exists; when it ends `up-to-date` or `update-skipped`, none.
10. Given a clone or update in progress, when the person cancels it, then no notification is created.
11. Given an AI job running, when it reaches `review`, then one `ai.review` notification exists linking to the job; when it reaches `failed`, one `ai.failed`.
12. Given a project with a shared folder and 1 conflict, when a sync ends with 2 conflicts, then one `share.conflict` notification exists whose text contains "2"; when a sync ends with the same 2, none.
13. Given a run that ends, when the same end is processed twice (restart replay, double call), then the list still holds one notification for it.
14. Given the kind `run.failed` is muted, when a run fails, then no notification is created and no other kind is affected.
15. Given the web app open on a visible tab, when a notification is created, then the bell count changes within 10 seconds.
16. Given a hidden tab, when 30 seconds pass, then no notification request is sent; when the tab becomes visible, one is sent at once.
17. Given the server is unreachable, when a poll fails, then the bell keeps its last count and the page keeps working; the open panel shows the error state (criterion 24).
18. Given a client that holds the id of the newest notification it has seen, when it asks for those newer than that id, then it receives only newer ones, oldest first (the contract TB-047's desktop shell polls).
19. Given 3 unread, when the page renders, then the bell button's accessible name is "Notifications, 3 unread"; with 0 unread it is "Notifications"; with 120 unread the badge reads "99+".
20. Given 2 notifications, when the person opens the panel, then they are listed newest first, each with text, project name, relative time, and the word "New" on unread ones (never colour alone); at most 50 are shown.
21. Given no notifications, when the panel opens, then it shows "No notifications yet".
22. Given the first load is pending, when the panel opens, then it shows "Loading notifications"; a later poll never replaces the list with it.
23. Given an unread notification, when the person follows its link, then the app opens the object and the notification is marked read.
24. Given a failed load with no list yet, when the panel opens, then it shows "Notifications are not available" and a Retry button that loads again.
25. Given an unread notification, when the person presses its "Mark read" button, then the unread count drops by 1 and the item loses "New"; pressing it again changes nothing (no error).
    … and 18 more in the spec.

## Out of scope

* Toast pop-ups; sound; e-mail, chat or webhook delivery; server push (SSE, WebSocket). Polling, as the run bar does.
* OS notifications and the "app update available" notice: TB-047 (the desktop shell has its own update dialog, TB-033).
* A notification for the person's own cancel, for `up-to-date`, or for AI steps after `review`.
* "Assigned manual cycle": a cycle has only a free-text `tester` name, no assignee; notifying needs a new assignment
  feature, a separate ticket.
* Hosted repository clone, install and update notices; mute per project; quiet hours; notification history page.

## Open questions

1. **Who receives hosted run, AI and (later) repository notices?** Today a run and an AI job record no starter, only
   hosted repository jobs do. Options: (a) the starter only (new data: who started), CI-uploaded runs go to members with
   `runs.start`; (b) every member with `runs.start`; (c) every project member. Recommended: (a), written into criteria 37 and 41.
2. **Cancelled runs.** The request lists "cancelled". Options: notify never (the person pressed Cancel); notify only when
   someone else or the server cancelled. Recommended: never (criterion 4); a server stop is `run.error` on restart.
3. **Default per kind.** Options: all on; `run.passed` off. Recommended: all on, the person mutes what they do not want.
4. **Toasts as well as the bell?** Recommended: no, bell, panel and one polite announcement only.
5. **Retention.** Recommended: 200 per recipient and 30 days, whichever hits first (criterion 34). Option: keep longer or unlimited.
6. **App update available** in the in-app list too? Recommended: no, TB-047 shows it as an OS notice only.
7. **Manual cycle assignment.** Open a separate ticket for an assignee on cycle items? Recommended: not now.
8. **Mute meaning for TB-047.** Recommended: muting a kind stores nothing, so it also silences OS notices; TB-047 may
   add a separate "OS notice" switch per kind on the same settings.
9. **Split.** Recommended: ship criteria 1 to 35 (local mode, which covers the desktop app TB-047 serves) as
   TB-046; hosted recipients …

## Delivered (commits)

* 774faf4 docs: hand off the manual QC program to another computer

## IKE-47: TB-047 Desktop (operating system) notifications

## Goal

A tester who has switched to another program, or minimised the desktop app, learns from the OS that work they started has
ended or needs them, and one click brings them to it. A badge on the app icon shows how many entries are unread.

## Stories

1. As a tester, I want an OS notification when a run, AI job or clone ends while I am elsewhere, so that I come back at the right moment.
2. As a tester, I want a click on it to open that run or job, so that I do not search for it.
3. As a tester, I want a count on the app icon, so that I see unread entries without opening the window.
4. As a tester, I want one switch to turn OS notifications off, so that the app never interrupts me.
5. As a tester working with confidential projects, I want notification text without names, so that a lock screen or a shared screen leaks nothing.

## Acceptance criteria (35)

 1. Given the switch is On and no Test Bench window has OS focus, when an event of a kind in the table happens, then the OS shows exactly one notification with that kind's title and body.
 2. Given the same situation, when an event of a kind not in the table happens, then no OS notification is shown.
 3. Given an eligible kind is switched off in the TB-046 settings, when it happens with no window focused, then no OS notification is shown.
 4. Given the switch is Off, when an eligible event happens, then no OS notification is shown.
 5. Given the server recorded an eligible event, when no window is focused, then the notification is shown within 2 seconds.
 6. Given the app starts with TB-046 entries stored from an earlier session, when the dashboard shows, then no OS notification is shown for them.
 7. Given the same event reaches the shell twice (reconnect, restart of the channel), when it is handled, then one notification is shown.
 8. Given 10 eligible events arrive within 10 seconds, when all have arrived, then at most 4 notifications are shown (3 single, 1 summary).
 9. Given the summary of criterion 8 for 10 events, when it is shown, then its body is "7 more events in Test Bench." (title "Test Bench").
10. Given the dashboard window has OS focus, when an eligible event happens, then no OS notification is shown (TB-046 in-app shows it).
11. Given the Updates window has OS focus, when an eligible event happens, then no OS notification is shown.
12. Given a quit was confirmed (server stopping) or an install is running, when work ends because of it, then no OS notification is shown.
13. Given the OS Do Not Disturb, Focus or Quiet hours is on, when an eligible event happens, then the OS holds the notification back (manual check); the app sets no urgent or critical level.
14. Given a run notification is shown, when the tester clicks it, then the dashboard window is restored if minimised, shown, focused, and displays that run's page.
15. Given an AI job or clone notification, when clicked, then the dashboard displays that object's page (same rule as 14).
16. Given the update notification, when clicked, then the Updates window is shown and focused with the version on offer.
17. Given the object was deleted since, when its notification is clicked, then the dashboard shows its normal "not found" page and the app keeps running.
18. Given only the launcher (starting, passphrase, error) is open, when a notification is clicked, then that window is focused and nothing navigates.
19. Given a notification with an entry in the TB-046 list, when it is clicked, then that entry is marked read.
20. Given any notification, when shown, then title and body equal the table text and contain no project, case, run, repository, branch, file path, error or AI text.
21. Given the server sends an event that also carries a `title` or `body` field, when handled, then the table text is shown and the fields are ignored.
22. Given the event's target path is not a relative path of the server's own origin (`//host`, `https://host`, `javascript:`), when handled, then no notification is shown and nothing navigates.
23. Given the dashboard page calls `Notification.requestPermission()`, when it answers, then the result is "denied" (existing rule, desktop e2e): the page never raises OS notifications itself.
24. Given N > 0 unread TB-046 entries on macOS or Linux, when the count changes, then `app.getBadgeCount()` is N (macOS Dock shows N; Linux shows it only where the launcher supports it).
25. Given N > 0 unread entries on Windows, when the count changes, then the taskbar overlay icon shows N, "99+" above 99, with the description "N unread".
    … and 10 more in the spec.

## Out of scope

* Notifications from a hosted instance, a browser tab, email, chat or mobile push.
* Quiet hours or a schedule inside the app (the OS owns Do Not Disturb).
* Names or details in the text; sounds; action buttons on the notification; a notification centre beyond TB-046.
* A notification when the server stops unexpectedly (the error screen is the only signal today).
* Changing how the update window opens (ADR 0020 rules stay).
* Signing or notarising the app to make the macOS prompt friendlier.
* Split if too large: (a) server-to-shell event channel, notification, suppression, click, switch (1-23, 29-33); (b) badge (24-28).

## Open questions

1. Default of the switch: **On** (the first notification triggers the macOS prompt) / Off until the tester enables it in settings.
2. Where the switch lives: **a section in the TB-046 settings, visible in the desktop app only** / a checkbox in the application menu / both.
3. Does the badge follow the same switch: **yes, one switch for notifications and badge** / a separate "Show unread count on the app icon" switch.
4. Notification text: **fixed generic text, no names (as in the table)** / include the run or project label / a "show names" option, off by default.
5. Update-available notification: **yes, when an automatic check announces a version and no window is focused; the Updates window still opens as today** / no, update stays menu and window only.
6. Burst rule: **3 single notifications, then one summary per 10 seconds** / only ever one summary / no limit.
7. Click marks the TB-046 entry as read: **yes** / no, the tester reads it in the app.
8. Linux badge: **accept that it works only on launchers that support it** / drop the badge on Linux.
9. Event list: after TB-046 is approved, confirm which of its events are in the table above (run passed, failed, AI job, clone and update are assumed).

# TB-047: Desktop (operating system) notifications

Status: approved
Goal: "mở thêm ticket cho in-app notification và out-app (desktop) notification" (PM, 2026-11-06)
Depends on: TB-046 (same events and settings)
Spec: private/specs/TB-047.md

## IKE-49: TB-049 Deleting a case deletes the cycle results that ran it (bug)

## Goal

found in TB-048 discovery (F13); the delete dialog promises "Cycles that already ran it keep their results."

## Delivered (commits)

* d3a99b5 feat: redesign the desktop launcher and Updates window, steadier pages, safer case delete

## IKE-50: TB-050 Case template v2 and authoring rules

## Goal

A manual case should carry what a reviewer, a tester and an AI need without guessing: objective, test data, postconditions, links to
requirement and risk, a stored link to its automated test, execution type and estimate. Steps are numbered so an automated test can
map `test.step("N. ...")` to step N of a case version. Authors get the 11 authoring rules as a checklist; the AI drafting jobs get the
same rules.

## Stories

1. As an author, I want objective, test data, postconditions, links, type and estimate on a case, so that the case is complete.
2. As a tester, I want numbered steps with optional data per step, so that I know what to type and can name a step in a defect.
3. As an automation engineer, I want the case to store which spec file, test title and commit implement it, so that traceability is data, not a naming habit.
4. As an author, I want the 11 rules as a checklist in the form, so that I write cases to one standard.
5. As a team lead, I want import, export and shared folders to carry the new fields, so that nothing is lost between tools and installs.
6. As the PM, I want AI-drafted cases to follow the same rules, so that a reviewer corrects less.

## Acceptance criteria (59)

 1. Given a project, when a client POSTs a case with only today's fields, then 201 and the case reads back with objective "", testData \[\], postconditions \[\], riskKeys \[\], automation null, executionType "manual", …
 2. Given a body with every new field valid, when POSTed, then 201 and GET returns each value unchanged.
 3. Given objective over 1000 characters, when POSTed, then 400 naming field `objective`.
 4. Given testData, postconditions or riskKeys over their count limit, when POSTed, then 400 naming that field.
 5. Given a step `data` over 2000 characters, when POSTed, then 400 naming field `steps`.
 6. Given `executionType` not in the list, when POSTed, then 400 naming field `executionType`.
 7. Given `estimateMinutes` of 0, 1441, 1.5 or "abc", when POSTed, then 400 naming field `estimateMinutes`.
 8. Given `executionType` "automated" and no automation `specFile` and `testTitle`, when POSTed or PATCHed, then 400 field `automation`, code `automation-link-required`.
 9. Given an automation `commit` that is not 7 to 40 hex characters, when saved, then 400 field `automation`.
10. Given an automation `forVersion` above the case's version, when saved, then 400 field `automation`.
11. Given a case with new fields filled, when a client PATCHes only `title`, then the new fields keep their values.
12. Given a case of 3 steps, when read, then each step carries its number 1, 2, 3 in order.
13. Given the same case, when a PATCH moves step 3 to first place, then the response numbers follow the new order and the version is 2.
14. Given a case, when objective, testData, step data, postconditions, riskKeys, executionType or estimateMinutes changes, then the version rises by 1 and that snapshot holds the new values.
15. Given a case, when only `automation` changes, then the version stays, no snapshot is written and the audit log has a `case.automation` entry.
16. Given a case at version 5 with automation `forVersion` 3, when the case is opened, then the text "Automation written for v3, case is v5" is shown.
17. Given a database from the previous release with cases, versions and cycles, when the new release starts, then every case has the defaults of criterion 1, versions and `updatedAt` are unchanged, old snapshots read …
18. Given an old case opened in the form, when saved without touching any new field, then no new version is created.
19. Given a Viewer, a custom role without `cases.write` or an external account, when it POSTs or PATCHes a case, then 403.
20. Given an account that is not a member of the project, when it reads or writes a case, then 404.
21. Given an external account, when it reads a case, then the response has no `automation` property.
22. Given local mode, when the same calls are made, then they succeed without any account (as before).
23. Given the case form, when opened, then it shows Objective, Test data, a step table (number, Action, Test data, Expected), Postconditions, Requirements, Risks, Execution type, Estimate in minutes and an Automation …
24. Given the step table, when the user adds, removes, or moves a row up or down, then the numbers update at once and the buttons are named "Move step N up", "Move step N down", "Remove step N".
25. Given a row with an empty Action or Expected, when saving, then the form shows an inline error on that row and sends nothing.
    … and 34 more in the spec.

## Out of scope

* Gherkin runtime or Given/When/Then display; shared steps, parameter rows, exploratory sessions (TB-051 and later).
* Fast runner, evidence, executed-by (TB-051); environments and live view (TB-052); recording and writing the automated test, and filling `automation` on commit (TB-053/054).
* xlsx workbook source and column mapping (TB-055); import of free-text risks as entities; a risk register.
* Stable step IDs across versions; case lifecycle review/approval; dependencies between cases; attachments.
* Unifying the four case-key rules (W9) and the CSV "one row per step" wording (F17).
* Cycle reports showing the new fields.

## Open questions

1. The 11 rules: the research list was not found in `private/specs/` or the board; the table is drafted from the ISO/IEC/IEEE 29119-3 content elements in TB-048-current section 3 and common practice, and the S/C marks were not checked against primary texts (paywall, board log 2026-11-06). **Use the draft**, or EM supplies the research A list and the marks change before build.
2. Objective: **a separate field; "Verify that ..." is a convention shown in the checklist, not enforced**; or the title is the objective and no field.
3. Risk links: **free-text keys, no risk entity**; or a risk register as new object.
4. Test data: **free-text lines, no secrets**; or structured name/value with references to vault secrets (W10).
5. Automation link: **metadata, a change does not bump the version and is audited**; or part of versioned content.
6. Existing cases: **all become** `manual`**, no backfill from automated results (the derived badge stays)**; or backfill `automated` where a result carries the key.
7. Shared-folder format: **v2 only for cases with a non-default new field, so mixed teams keep working on old cases but old installs list v2 files as unknown and must upgrade**; or always v2 (whole team upgrades at once); or stay v1 (an old install silently drops the new fields when it saves).
8. Import/export: **also carry owner and status (closes part of F17); an unknown requirement key refuses the whole file as today**; or auto-create the requirement.
9. Checklist: \*\*advisory, ticks not …

## Delivered (commits)

* 8055abf feat: case authoring checklist and AI drafting rules for template v2
* 86bc43f feat: case template v2 with objective, test data, postconditions and an automation link

## IKE-51: TB-051 Fast manual runner

## Goal

A tester executes a manual cycle with the keyboard, loses nothing they marked or typed, leaves proof (screenshots, files)
and a name and time on every result, files defects that reach traceability, and gets a report that does not claim
sign-offs nobody gave.

## Stories

1. As a tester, I want one key per result and automatic movement, so that an all-pass case costs one key press.
2. As a tester, I want a failed step to open a prefilled defect, so that I never retype steps.
3. As a tester, I want marks and typed text to survive switching cases, so that I never redo work.
4. As a tester, I want to paste a screenshot onto the step, so that the proof sits with the result.
5. As a lead, I want name and time on every result and re-test history, so that I can tell who ran what and when.
6. As a lead, I want to add or remove cases and assign items after the cycle started, so that scope can change.
7. As a lead, I want defects typed in the runner to appear in the traceability matrix, so that coverage is true.
8. As a reader of the report, I want real executors and real deviations, so that the report is trustworthy.

## Acceptance criteria (68)

 1. Given a case with 3 untested steps and the runner focused, when `P` is pressed, then step 1 shows passed and step 2 is the current step.
 2. Given the last untested step is current and an untested case follows, when `P` is pressed, then the case is saved as passed and the next untested case opens with its first step current.
 3. Given a case with step 1 passed and steps 2-3 untested, when `A` ("pass remaining") is pressed, then the case is saved with all three steps passed and status passed.
 4. Given a case with step 1 failed and steps 2-3 untested, when `A` is pressed, then steps 2-3 are saved passed and the case status is failed.
 5. Given auto-advance is on and `A` saved the case, when the save succeeds, then the next untested case opens.
 6. Given step 2 is current, when `F` is pressed, then step 2 shows failed, the focus is in its Actual box and step 3 is the current step.
 7. Given the focus is in an Actual, Note or Defect box, when the letters p, f, b, s, a, d are typed, then no step changes status and the box holds the letters.
 8. Given the focus is in an Actual, Note or Defect box with text, when `Esc` is pressed, then the focus returns to the runner and the text is kept.
 9. Given `Esc` returned the focus to the runner, when `P` is pressed, then the current step is marked passed (no click needed).
10. Given the last step was marked failed with `F` and the tester typed an Actual, when `Esc` is pressed, then the case is saved failed with that Actual and the next untested case opens (the case is not saved before the …
11. Given a case with a failed step and its Actual typed, when `D` ("fail & create defect") is pressed, then the defect dialog opens with a title `[<case key>] step <N>: <action>` and a text holding the case key, the …
12. Given no step of the case is failed and step N is current, when `D` is pressed, then step N is marked failed and the defect dialog opens prefilled as in 11.
13. Given the dialog is open and the project tracker is configured, when it is submitted, then an issue is created, the case is saved failed with the issue key as its defect key, and the dialog closes.
14. Given 13 succeeded, when the dialog closes, then the next untested case opens.
15. Given the dialog is open, when it is cancelled (`Esc` or Cancel), then nothing is saved, the marks stay and the focus returns to the runner.
16. Given the project has no tracker configured, when `D` is pressed, then the step is marked failed, no dialog opens and the focus goes to the Defect box with the text "No tracker configured: type a defect key".
17. Given the tracker call fails, when the dialog is submitted, then the dialog shows the error, nothing is saved and the marks stay.
18. Given a key is used, when the step status changes, then a live region announces "Step <N> <status>, <M> of <total>".
19. Given the shortcut help is open (`?`), when it is read, then it lists `P F B S`, `A`, `D`, `Esc`, `N`, `Shift+N`, `j`, `k`, `Enter`.
20. Given the auto-advance switch is off, when the last step is marked, then the case is saved and stays open.
21. Given unsaved marks on case 1, when the tester moves to case 2 by `j`, `N` or a list click, then case 1 keeps its marks and typed text, and they are there when the tester returns.
22. Given unsaved marks on 2 cases, when the case list is shown, then those rows carry the text "unsaved" and the header shows "2 unsaved".
23. Given unsaved marks exist, when the tester closes the tab or leaves the page, then a confirmation is asked; with no unsaved marks none is asked.
24. Given a save is refused or fails, when the error shows, then the case stays current with all marks and text.
25. Given local mode and the tester name "Alice B", when a result is saved, then the item stores executed by "Alice B" and the save time.
    … and 43 more in the spec.

## Out of scope

* Follow-up ticket (listed on purpose): shared steps (a step reused by many cases), parameter rows and data sets (pairwise),
  exploratory sessions (mission, timer, notes, defects as a separate object).
* Not in this ticket: reasons for blocked/skipped (F11), ticking preconditions and an environment link in the runner (F10),
  list shows title and priority, filter by priority, order by risk (F5), clone cycle and "retest failed" (F6 rest),
  cycle reopen, evidence in report files, screen recording, results shared between installs, per-case time in
  cases list (F15), case import/export gaps (F16-F17), case delete losing results (F13, TB-049), tracker attachments
  (the issue carries text; evidence stays in Test Bench), timers and elapsed time, the browser inside the app (TB-053).

## Open questions

 1. Key letters: `A` pass remaining, `D` fail & create defect, `Esc` leave a text box. Default as written; they are free
    today (`P F B S U N j k Enter` are taken).
 2. After `F` on a middle step, does the tester continue with the remaining steps? Default: yes, the case ends failed.
    Alternative: the remaining steps become blocked.
 3. Local mode with no tester name: default save with executor empty ("—"). Alternative: ask for the name on the first save.
 4. Evidence defaults: PNG, JPEG, WebP, GIF, PDF, TXT, LOG; 10 MB per file; 20 files per item; 100 MB per cycle; external
    accounts cannot see files; no video. Change any number or rule?
 5. Linking a defect needs `defects.write` as well (criterion 41). Alternative: `manual.execute` alone is enough.
 6. Backfill: create defect rows from defect keys already on old cycle items (criterion 42). Default yes.
 7. Removing an executed case from a cycle: default refused (72). Alternative: allowed with confirmation, its result deleted.
 8. Assignee: hosted only, a hint and not a lock (83, 84). Alternative: only the assignee may save.
 9. Time means a timestamp on every save plus history; no timer or elapsed time per case. Default yes.
10. Formal report: blank sign-off table removed, not filled. Alternative: a sign-off table with names of the executors.
11. TB-050 dependency: default the runner is unchanged by TB-050 fields (test data, postconditions show there later).
12. Drafts survive switching cases and warn on leaving, but not a …

## Delivered (commits)

* e752841 feat: editable cycle scope with hosted assignees, and a live view of running Playwright tests
* 8fb9c90 feat: attach evidence to manual results by paste, choose or drop
* c4c30ea feat: manual results record who saved them, keep a history and refuse lost updates
* 8d0b287 feat(web): faster manual runner with keys, kept drafts and a defect dialog

## IKE-52: TB-052 Environments for runs and live run view

## Goal

A tester runs the project's own Playwright tests against the real app on a chosen dev or staging environment, by selection
and config, with plain Playwright CLI (never an AI per run). Every run keeps the evidence and the facts that make it
traceable: which environment, which app build, which test code, which case key and version, which step failed. While the
run goes, the tester watches steps and a low-rate picture of the browser; afterwards, replays the trace.

## Stories

1. As a Member with `runs.start`, I want to pick the environment for a run (and the cases by key), so that the same tests
   run against dev, then staging, without editing code.
2. As a Lead, I want to mark an environment as production, so that no one runs tests against it by accident and no AI job
   ever touches it.
3. As a QA lead, I want each run to record environment, app version, test code commit, case key and version, and per-step
   results, so that a failure maps back to a case step and a build.
4. As a tester, I want to see steps and a live picture while a run goes and replay the trace afterwards, so that I find the
   failing step without re-running.
5. As a local user, I want to run with a visible browser, so that I can watch or debug.

## Acceptance criteria (18)

 1. Given an environment with base URL U, when a Playwright run starts on it, then the tests see `baseURL` = U and
 2. Given a suite with a default environment, when a run starts with no environment given, then the run uses the suite's
 3. Given an environment of another project, when a run starts with its id, then the answer is 400 `environmentId invalid`.
 4. Given an environment, when `settings.manage` sets `production: true` (PATCH `environments/:id`), then it is stored and an
 5. Given environments created before this change, when listed, then `production` is false and their runs work as before.
 6. Given a production environment, when a run starts without `confirmProduction: true`, then the answer is 409
 7. Given a production environment, when a run starts with `confirmProduction: true` by a `runs.start` account, then the run
 8. Given a production environment, when a rerun of failed cases of a run on it starts without confirmation, then 409
 9. Given a production environment, when an AI job (verify or fix-tests) would run tests on it, then the run is refused with
10. Given the run dialog, when the chosen environment is production, then the Start button stays disabled until the user
11. Given a run is queued on an environment and the environment is then deleted, when the run starts, then it ends
12. Given a Playwright suite, when a run starts, then Test Bench passes its own wrapper config (in the run's private scratch
13. Given the project's own config already sets trace, screenshot or video, when a run starts, then the wrapper's evidence
14. Given the project's config cannot be loaded, when a run starts, then it ends `error / config-invalid` with no secret
15. Given a run of case keys K1..Kn, when it starts, then only tests whose title carries one of those keys run (as today);
16. Given all requested keys match nothing, when the run ends, then its status is `error / no-matching-tests`.
17. Given `retries: 2`, when a test fails twice and passes once, then the result is `passed` with `flaky: true` and
18. Given a test fails, when the run ends, then its result lists the run's artifacts for that test: trace

## Out of scope

* Manual browser, record-as-code (TB-053), AI authoring on dev/staging (TB-054), xlsx sync (TB-055).
* Playwright UI mode or any interactive runner on a port; Test Bench never exposes one.
* Automatic retention or cleanup of artifacts (disk alert stays manual, `docs/architecture.md`).
* Detecting production by URL heuristics; the flag is the control.
* Running against production with AI, ever.
* Lighthouse and Vitest runs: wrapper, frames and steps are Playwright only; the production guard (A) applies to all kinds.
* Case-step-by-step pass/fail written into manual cycles from an automated run.

## Open questions

* Q1 Production marking: a boolean "production" flag on an environment \[default\], or a required kind (dev / staging /
  production) on every environment?
* Q2 The wrapper's trace, screenshot and video values override the project's own config for that run \[default\], or the
  project's values win when set?
* Q3 App version "if exposed": optional "version URL" per environment, read once before the run \[default\]; or only manual
  text on the environment; or nothing in this ticket?
* Q4 Who may see live frames, videos and traces (they can show typed secrets and tokens): internal accounts only, external
  excluded \[default\]; or only accounts with `runs.start`?
* Q5 Trace replay in hosted mode: download the

## Delivered (commits)

* 260dca2 test: use two thousand steps for the live-step load tests (TB-052)
* e752841 feat: editable cycle scope with hosted assignees, and a live view of running Playwright tests
* e5648cc feat: production environments, a wrapper Playwright config and a traceability record per run

## IKE-55: TB-055 xlsx workbook source V1 (read-only sync from a OneDrive-synced folder, export)

## Goal

QC teams keep their cases in an Excel workbook on a team SharePoint folder. A tester points a project at that workbook (a local `.xlsx` file, usually kept current by the OneDrive client), sees what is new, changed or missing, and pulls it into Test Bench without ever changing the team's file. Test Bench edits and results go back out as a new workbook.

Basis: TB-048 proposal ("Round 2 research: xlsx / SharePoint sync", V1 approved by the PM 2026-11-07). Depends on TB-050 (case template v2): the case fields below are today's fields plus the TB-050 ones (objective, test data, postconditions, links, execution type, estimate); names follow TB-050 when it lands. No sample workbook exists yet (`private/samples/` is empty): the mapping is generic and "confirm against the sample" is open question 1.

## Stories

1. As a tester, I want to choose the team's workbook, its sheet, header row and key column once, so that every later check reads it the same way.
2. As a tester, I want to map workbook columns to case fields, with steps in one cell or one row per step, so that our existing layout needs no rework.
3. As a tester, I want a preview of new, changed and missing rows before anything is applied, so that nothing surprises me.
4. As a tester, I want my edits in Test Bench kept when the workbook changes elsewhere, so that merging never loses work.
5. As a tester, I want a warning about conflict-copy files in the synced folder, so that I do not read a stale copy.
6. As a tester, I want my cases and results exported to a new workbook, so that the QC lead can paste them into the team file.
7. As a security reviewer, I want the file read through a sandbox without macros, links or formula evaluation, so that a teammate's file cannot harm the machine.

## Acceptance criteria (24)

 1. Given local mode and a project with no workbook source, when the tester sets an existing `.xlsx` path, then the source is saved and the response lists the file's visible sheet names.
 2. Given a path that does not exist, is a directory, or is not readable, when it is set, then it is refused with `workbook-unavailable` and settings do not change.
 3. Given a path ending `.xlsm`, `.xlsb`, `.xls` or any other extension, when it is set, then it is refused with `workbook-format`.
 4. Given a path that is, contains or lies inside the data directory, or is a symbolic link, when it is set, then it is refused with `workbook-invalid`. (A OneDrive "online-only" placeholder file is a normal file and is …
 5. Given the desktop app, when the tester chooses "Choose workbook", then a native file dialog filtered to `.xlsx` opens, starts in the previous workbook's folder when there is one, and returns the picked path; a cancel …
 6. Given a folder in the dialog's tree with several `.xlsx` files, when the tester picks one, then only that file is stored (the folder is not scanned for content).
 7. Given the browser (no desktop bridge), when the tester sets the source, then a path text field is offered instead of the dialog.
 8. Given a saved source, when the tester picks a sheet, a header row (1 to 50, default 1) and a key column, then the project stores them and the key column is picked by header text, not by column letter.
 9. Given a sheet that is hidden or missing, when it is chosen, then it is refused with `sheet-invalid`; given a stored sheet later removed from the file, when a preview runs, then it fails with `sheet-missing` and …
10. Given the header row, when the tester maps a header to a case field, then every case field offers the list of headers and a field may stay unmapped; only key and title are required (`mapping-incomplete` otherwise).
11. Given two fields mapped to the same header, or a mapped header absent from the header row (renamed in the file), when a preview runs, then it fails with `mapping-invalid` or `column-missing` naming the header, and …
12. Given a header matched ignoring case and surrounding spaces, when a preview runs, then it matches; a column inserted before it does not break the mapping.
13. Given workbook words for category, priority and status that differ from Test Bench values (for example "P1", "Pass-ready"), when the tester maps values, then rows use the mapped value; an unmapped, non-empty value …
14. Given a blank category, priority or status cell, when a row is read, then the cases API defaults apply (priority `medium`, status `ready`).
15. Given layout "steps in one cell", when a row holds several lines in the steps cell and in the expected-results cell, then line N of each becomes step N (a leading "1.", "1)" or "-" is removed).
16. Given layout "steps in one cell", when the two cells have different line counts, then that row is invalid with `steps-mismatch` and other rows apply.
17. Given layout "one row per step", when consecutive rows share a key, or follow a row with a key and have a blank key cell, then they form one case with one step per row, in sheet order.
18. Given layout "one row per step", when case-level cells (title, priority and the rest) are filled on a later row of a group with a value that differs from the first row, then that case is invalid with …
19. Given any layout, when a case has more than 100 steps or a text above 10,000 characters, then that row is invalid with the cases API's error code.
20. Given a valid source, when a preview runs, then the file is copied to a private temporary file, read from the copy, and the copy is deleted afterwards even on failure; the original is only opened for reading.
21. Given the original is open in Excel or being synced, when the copy cannot be made, then the preview fails with `workbook-unavailable` and says to retry; no partial data is applied.
22. Given a formula cell, when it is read, then its cached value is used, never evaluated; a formula cell without a cached value reads as empty and the row gets a warning `no-cached-value`; a cached error value (`#N/A`, …
23. Given a workbook with a macro project, a macro-enabled content type, an external link or an external data connection, when it is read, then it is refused whole with `workbook-active-content` and nothing is read.
24. Given a

## Out of scope

* Writing into the QC workbook in any way (cell, column, comment, status), including a "write-back" of results; Microsoft Graph, SharePoint API, sign-in and delta sync (V2/V3).
* Background watching or automatic apply; V1 is "Check workbook" then "Apply". No sync at app start.
* Evaluating formulas, running macros, following external links, reading `.xlsm`, `.xls`, `.xlsb`, `.csv` or password-protected workbooks.
* Tracking a key rename; merging several sheets or workbooks into one project; per-field merge inside one case.
* Sharing plans, cycles or results with the team (the export is the only outflow).
* Linux automatic sync: the tester downloads the file by hand (SharePoint "Download" or the browser) and points the source at it, then presses "Check workbook" again after each download. The app only documents this.

## Open questions

1. Sample workbook. None exists yet. Default: ship the generic mapping above; the PM adds a sample under `private/samples/` and the analyst confirms the layout (header row, key, how steps are written, which words are used for priority and status, hidden columns, merged cells) before build. Merged cells read as one value on the first cell only; the one-row-per-step rule (17) covers that case.
2. Limits beyond 500 rows and 64 columns. Default: 5,000 data rows, 256 columns read (only mapped columns kept), 25 MiB file, 15 s. Is 5,000 enough for the team's biggest workbook?
3. Key normalisation. Default: trim only; `auth-01` is refused as `key-invalid`. Alternative: upper-case it. Which?
4. Auto check. Default: manual only. Alternative: run "Check workbook" (preview only, never apply) at app start and show a badge when something changed.
5. Export delivery. Default: browser download through the export dialog. Alternative: also offer a native "Save as" so the tester can drop it into the synced folder under a new name.
6. Hosted export with results. Default: not in V1 (hosted export stays as today). Alternative: allow the new layout on hosted instances for anyone who may export today.
7. Author of applied versions. Default: the tester name (ADR 0018). Alternative: a fixed label "workbook" so history shows the source.
8. Missing row display. Default: flag "not in workbook" and offer nothing else. Alternative: offer a button "mark deprecated" per row (still never deletes).

# …

## Delivered (commits)

* 774faf4 docs: hand off the manual QC program to another computer

## IKE-56: TB-056 Contextual help: (?) info on inputs, buttons and sections, switchable off

## Goal

New users cannot tell what an input, a button or a panel does. Give every non-obvious element a (?) button that
opens a short plain-language explanation, and let a user who knows the app switch all (?) buttons off.
Delivered in slices: this ticket builds the mechanism, the switch and two pilot areas; the rest is rollout (see
"Split").

## Stories

1. As a new user, I want a (?) next to a field I do not understand, so that I can read what to enter before I
   try and fail.
2. As a new user, I want a (?) on a panel title or a consequential button, so that I know what the section is
   for and what the button will change.
3. As an experienced user, I want to switch all (?) buttons off, so that screens are quiet.
4. As a keyboard or screen-reader user, I want the same help without a mouse, so that I am not locked out.
5. As a user who switched help off, I want to switch it on again from anywhere, so that I can recover it.

## Acceptance criteria (26)

 1. Given a field with help and help on, when the page renders, then a button named "Help: <field label>" is in the
 2. Given help on, when the user clicks the (?) button, then a popover with the catalog text opens and the button
 3. Given the (?) button is focused, when the user presses Enter, then the same popover opens (Space likewise).
 4. Given an open popover, when the user presses Esc, then it closes and focus is on the (?) button.
 5. Given an open popover, when the user clicks outside it, then it closes.
 6. Given an open popover, when the user moves the pointer away without clicking, then it stays open (content on hover
 7. Given a (?) button, when its popover is closed and the pointer hovers it, then no tooltip or `title` appears.
 8. Given a `help` key that is not in the catalog, when the web app is type-checked, then `pnpm check` fails.
 9. Given the catalog, when the catalog test runs, then every entry is non-empty, at most 240 characters, contains no
10. Given a viewport 320 px wide, when a popover opens, then it fits inside the viewport and long text scrolls
11. Given dark theme, when the (?) button and its popover render, then icon and text keep the contrast the theme
12. Given a first start (no stored value), when the app loads, then help is on and (?) buttons show.
13. Given help on, when the user turns "Show help icons (?)" off in Settings, then every (?) button on the page leaves
14. Given help on, when the user chooses "Hide help icons" in the header Help menu, then the effect of criterion 13
15. Given help off, when the user chooses "Show help icons" in the header Help menu, then (?) buttons return and the
16. Given help off, when the user reloads the page, then (?) buttons are still absent.
17. Given help off, when a field with a visible description renders, then the description is still shown, and the
18. Given help off, when a popover was open, then it closes and its focus returns to a visible element, not to
19. Given the header Help menu, when the user opens it by keyboard, then it lists the item and "Keyboard shortcuts"
20. Given the browser blocks `localStorage`, when the app loads, then help is on and the switch still works for
21. Given hosted mode with two accounts in one browser, when one switches help off and the other signs in, then help is
22. Given local mode, when the user switches help off, then nothing else changes (theme, shortcuts, project choice).
23. Given Settings, when it renders with help on, then (?) exists on: panel "This computer"/"This instance",
24. Given the suite dialog, when it opens with help on, then every field has (?): Name, Tool, Repository, Working
25. Given a hosted external Viewer, when any pilot page renders, then no help text names a member, repository, secret,
    … and 1 more in the spec.

## Out of scope

* Onboarding or intro tour, welcome screen, "what's new". Separate ticket (recommended TB-057); it may add a "Take
  the tour" item to the Help menu, which this ticket does not.
* (?) on all other pages: rollout slices, see "Split".
* Server-stored preference, per-account setting, setting reset by admin.
* Hover tooltips; "Learn more" links; Vietnamese or other languages.
* The Electron launcher and Updates windows (`apps/desktop/static`): plain HTML, other origin, no access to this
  preference; they already show visible hint text. A later slice if wanted.
* Screen-reader-only text changes to existing labels, and changing existing descriptions.

## Open questions

1. Where is the switch kept? (a) Per browser in `localStorage`, like theme and shortcuts; no server work. (b) Per
   account on hosted, per install on local; needs a new route, a migration and a rule in `access.ts`.
   Recommended: (a) now; (b) only if hosted users share browsers or ask for it.
2. "Learn more" links: there is no public docs site, and local mode may be offline. Options: (a) none in v1;
   (b) links to in-app pages only; (c) links to docs once a site exists. Recommended: (a).
3. Language: English only now, or Vietnamese texts for Vietnamese teams? Options: (a) English only; (b) a second
   catalog chosen by a language setting (needs a language switch, which the app does not have). Recommended: (a);
   the keyed catalog keeps (b) cheap.
4. Pilot choice: Settings plus the suite dialog (most fields of any one place). Or start with Projects and project
   tabs, where a new user lands first? Recommended: keep Settings plus suite dialog; Projects is rollout (a), first.
5. First-run nudge: when help is on, show a one-time line "Help icons can be turned off in Settings" so the off switch
   is found? Options: (a) no, the Help menu is enough; (b) yes, once, dismissible. Recommended: (a); the tour
   ticket can do (b).
6. Switch granularity: one switch for all help, or separate for fields/buttons/sections? Recommended: one
   switch; split only on request.

## Delivered (commits)

* cd20761 feat(web): help icons on fields, panels and page titles, with a switch to hide them

## IKE-58: TB-058 Generate test cases from documents (FRD, specs, user stories), standard-compliant and secure

## Goal

A QC lead loads a requirements document (FRD, spec, user stories) and gets reviewable test cases in the TB-050 template, each traced to a requirement
and a document section, produced by named techniques, checked against the authoring rules, with a coverage matrix, while the document is treated as
untrusted input and goes only to the user's own Claude subscription. Nothing becomes a case until a person accepts it.

## Stories

1. As a QC lead, I want to load a PDF, DOCX, MD or XLSX document, so that its requirements become records with stable IDs and section anchors.
2. As a QC lead, I want cases generated by technique for the requirements I pick, so that coverage is systematic, not ad hoc.
3. As a reviewer, I want to accept, edit or reject each proposed case, so that nothing enters the catalog unreviewed.
4. As an auditor, I want every case traced to requirement ID and section, a rules report and a 29119-3 field mapping, so that I can show the cases follow a standard.
5. As a lead, I want requirements without cases flagged, so that gaps are visible.
6. As a lead, I want a changed document to show a diff and the cases to re-review, so that cases do not rot.
7. As a security owner, I want the document handled as hostile, redacted and sent only to the user's own Claude, with limits, a cost estimate and an audit entry.

## Acceptance criteria (2)

1. Given a DOCX, PDF, MD or XLSX within limits, when a member with `cases.write` uploads it to extract, then 200 with a preview of candidate requirements (key, title, anchor, text length) and no requirement record is …
2. Given a file of another type (doc, pptx, png, exe,

## Out of scope

* OCR, scanned PDFs, diagrams, screenshots, images (later; the preview says how many were not read). Hidden or invisible text inside a PDF cannot be detected; the control is output validation, not input cleaning.
* Other formats: .doc, .pptx, Confluence or tracker import, URLs. Documents are uploaded; Test Bench fetches nothing.
* Generating or running automated tests from these cases (TB-054); the AI never browses.
* Storing the original file (only extracted requirement text is kept), a document library, comments or approvals on documents.
* Certified conformance to any standard; the mapping and report are aids, not an audit result.
* Sharing requirement text between installs.
* Other model vendors; a per-user cost quota.

## Open questions

 1. Limits for this flow: the import worker today allows 20 PDF pages and 5 s, too small for an FRD. **100 pages, 15 s, 10 visible sheets; other limits unchanged**; or keep 20 and 5 s.
 2. Switch for sending documents: **a new admin-only workspace switch, off by default on hosted; local mode has only the per-generation notice (criterion 32)**; or reuse `ai.enabled` only.
 3. Hosted: generation uses the server host's Claude login, so every user shares one subscription and the operator can see the usage. **Allowed behind the switch of Q2, notice names the server's subscription**; or local mode only in v1 (hosted answers 404).
 4. Redaction: **on by default, per-generation opt-out recorded in the audit**; or off by default; or an admin can force it on.
 5. Confirmation: **tick the notice at every generation**; or once per project.
 6. Accepted cases: `draft`; or `ready` as today's "Write cases from a requirement" does.
 7. Rules and mapping: the 11 rules are still the TB-050 draft, and the 29119-3 item list in criterion 76 was drafted from TB-048-current section 3, not from the paywalled standard text. **Use the draft and show "mapped to"**; or someone with the standard checks the list before build.
 8. Duplicates: **deterministic similarity, threshold 0.8, no AI**; or let the model judge duplicates (sends existing case text out).
 9. Requirement key when the document has no ID: `<prefix>-<section number>`; or a plain counter.
10. Techniques: \*\*all six selected by default, up to …

## Delivered (commits)

* 8cc1026 feat: load a new version of a requirements document and review what changed (TB-058d)
* 69f0b0e feat: review AI-drafted cases one by one with checks, a rules report and a coverage matrix (TB-058c)
* e4b6f57 feat: generate test cases by technique from a loaded document (TB-058b)
* 93fd043 feat: load FRD and spec documents into requirements with a checked preview (TB-058a)
* 774faf4 docs: hand off the manual QC program to another computer

## IKE-60: TB-060 AI prompt data blocks can be closed by the data itself (prompt injection)

## Goal

found in the TB-058 spec work: packages/agent/src/scenarios.ts data() did not escape "</data>", so requirement or case text could end its block and read as instructions.

## Delivered (commits)

* b14b4b7 test(server): read the triage prompt's history block under its random data marker
* e6f4b18 fix: random prompt data markers, keep the stopping screen during a quit at start-up
* d3a99b5 feat: redesign the desktop launcher and Updates window, steadier pages, safer case delete

## IKE-62: TB-062 share-sync AC28 timing test fails under load (flaky gate)

## Goal

retro: apps/server/src/share-sync.test.ts AC28 (5,000 unchanged cases, 10 s limit) failed in three gate runs while the machine was busy (16-168 s), always passes alone.

## Delivered (commits)

* b9c744d test: speed and race checks independent of machine load
* 589df9e feat: evidence store for run screenshots, videos, traces, logs and errors

## IKE-64: TB-064 The local gate times out under its own load

## Goal

retro: in four gates in a row (TB-050, 051a, 052a) pnpm check failed only on timeouts while all packages ran their tests at once on this laptop (CPU throttles); every failed test passed alone.

## Delivered (commits)

* e2ef50a chore: run package tests one package at a time and at most four files at once

## IKE-65: TB-065 Sign the desktop installers (Windows, macOS)

## Goal

"mở ticket bộ cài luôn" (PM, 2026-11-09) after Smart App Control blocked the unsigned electron.exe on the PM's laptop; testers with Smart App Control on cannot open the unsigned Test Bench app.

## Delivered (commits)

* 2e30444 feat(desktop): a manual browser beside the steps that captures evidence on each mark

## IKE-66: TB-066 A gate that fails only for real reasons (load-sensitive tests)

## Goal

PM 2026-11-26 (QA-first pivot): tests must be trustworthy before more e2e is added. `pnpm check` has not passed one clean full run for weeks; every red from 11-06 to 11-13 was timing only and passed alone.

## Delivered (commits)

* e9f4aa6 test: move performance bounds to a PERF tier so the gate fails only for real reasons (TB-066)

## IKE-67: TB-067 First-use fixes (what a brand-new user stumbles on) and the real-AI defects

## Goal

A tester who has never seen Test Bench can go from first screen to a reviewed AI draft, a manual round with a defect, and a report a colleague can trust, without guessing a word or hunting for a screen. The AI review queue must also work with a real model (28 of 28 drafts are flagged today, so "Accept all clean" is always 0).

## Stories

1. As a new tester, I want the AI page to say plainly that no AI provider is verified and take me to where I verify it, so that I do not hunt through four pages.
2. As a new tester, I want to know that Verify makes one paid call and to see what it checked, so that I trust the "Verified" badge.
3. As a tester reviewing AI drafts, I want to read the document sentence and the assumptions behind each draft, and accept the clean ones in one go, so that review is fast and honest.
4. As a tester, I want an accepted AI case to say which rules it assumed, so that a later reader can tell an invented rule from a documented one.
5. As a tester, I want requirements I can open, read and link to cases, and a case form that tells me where the checklist is, so that I know what a good case is.
6. As a tester, I want a failed manual case to tell me what to do when no issue tracker exists.
7. As a manager, I want reports whose tiles cannot be misread ("100%" that means executed, not passed) and that show requirement coverage.
8. As a new tester, I want the same word for the same thing, tips on the Add suite fields, and a README that matches the screen.

## Acceptance criteria (56)

 1. \[F-26\] Given no verified Claude Code text provider, when a person with `ai.use` ticks the consent and presses Start generating, then the alert reads "Claude Code is not verified yet. Verify it in the AI workbench, …
 2. \[F-27\] Given no verified Claude Code text provider, when the Generate cases page opens, then a notice above the form reads "Claude Code is not verified yet. Verify it in the AI workbench before you generate." with …
 3. \[F-27\] Given that notice shows, when the page is read, then Start generating is disabled and `aria-describedby` points at the notice (Estimate stays enabled).
 4. \[F-27\] Given a verified Claude Code text provider, when the Generate page opens, then no notice shows and Start generating is enabled.
 5. \[F-27, hosted\] Given a hosted instance and a person who is not an admin, when no provider is verified, then the notice reads "Claude Code is not verified yet. Ask an admin to verify it." and has no link.
 6. \[F-26\] Given only a verified code-changing provider and no verified text provider, when the AI workbench opens with a text scenario selected, then the warning reads "No text provider is verified. Press Verify on …
 7. \[F-28\] Given the AI workbench, when it opens, then the panel heading is "AI providers" (not "Agent CLIs on this computer").
 8. \[F-28, D8\] Given a provider that is found but not verified, when the panel is read before pressing Verify, then it says "Verify makes one short call to the agent with your own account. It can use your quota or cost a …
 9. \[D8\] Given a finished Verify, when the row is read, then it lists every returned check by name with "Passed" or "Failed" (informational checks marked "Shown only").
10. \[D8\] Given a finished Verify, when the row is read, then it shows "Cost: 0.0195 USD" with the cost the probe returned (four decimals).
11. \[F-28\] Given a provider whose detail says "Not supported on <os>.", when the panel shows it, then its badge reads "Not supported here", not "Not installed".
12. \[F-28\] Given a provider, when the panel shows it, then a found one reads "Found, version <v>. Not verified yet." and a missing one reads "Not found. Install it and sign in once, then reload this page."
13. \[F-28\] Given the badges and the button, when the panel shows them, then "OS sandbox", "Tool-level" and Verify each have a (?) tip with these texts: OS sandbox "The operating system itself keeps the agent inside its …
14. \[F-28, hosted\] Given a hosted instance and a person who is not an admin, when the panel shows, then there is no Verify button and the panel says "An admin verifies AI providers."
15. \[F-28, hosted\] Given a hosted instance, when an account that is not an admin (Lead, Member, Viewer, external) calls `POST /agent/providers/:id/verify`, then the answer is 403 and no probe runs.
16. \[D7, Q2\] Given fewer than 3 finished generations with a cost in this project, when the estimate shows, then it adds "Cost estimate: not available yet. The generation stops at your budget of 2.00 USD." (the budget as …
17. \[D7, Q2\] Given at least 3 finished generations with a cost in this project, when the estimate shows, then it adds "Cost estimate: about <x> USD (typical of your last <n> generations: <y> USD per requirement). The …
18. \[D10\] Given the probe of a provider with every tool disabled, when it finishes, then `checks` has an informational entry "no tools are enabled, so there was nothing to refuse" and no entry "agent attempted every …
19. \[D1\] Given a pending draft whose only flag is `assumption` and no check is unmet or secret-like, when the queue loads, then `clean` is true, the badge "clean" shows and "Accept all clean (n)" counts it.
20. \[D1\] Given that draft, when it is shown, then the `assumption` badge is still visible next to "clean".
21. \[D1b\] Given a draft with a basis quote, when the queue shows it, then a "Basis (from the document)" block shows the quote as plain text.
22. \[D1b\] Given a draft with assumptions, when the queue shows it, then an "Assumptions" list shows each one as plain text; a draft with none shows no such block.
23. \[D1b\] Given an assumption or basis containing `<img src=x onerror=alert(1)>` or a URL, when the queue renders it, then it appears as literal text: no element, no link.
24. \[D4\] Given a pending draft with preconditions P and assumptions A1, A2, when it is accepted with Accept, then the new case's preconditions are P followed by "Assumption: A1" and "Assumption: A2".
25. \[D4\] Given the same draft inside a job, when "Accept all clean" runs, then the created case has the same preconditions as in 24.
    … and 31 more in the spec.

## Out of scope

* A built-in defect tracker or defect store (decision 2).
* The onboarding tour and first-run checklist for local mode (TB-057); the hosted admin checklist already exists.
* Hosted-mode flows not named above; Codex-specific behaviour; code-job (write) isolation.
* A real USD price table (16-17 use measured history only); a stronger probe for the tool-less provider (see Q4).
* Test plan, scenarios and journey e2e (TB-068); backlog items listed under "Findings checked".
* Renaming API fields, CSV/JSON/XLSX columns or routes.

## Open questions

1. **Q1 (security).** The basis quote is up to 300 characters of the document, copied word for word. Requirement text is internal (ADR 0039), but a case is readable by external Viewers and is written to shared-folder files and exports. Copying the quote into the case would leak it. Recommended default: the case keeps the assumptions and its requirement link only; the quote stays in the review queue (criteria 21, 29). Alternative: copy the quote and accept the exposure.
2. **Q2.** What should the estimate show as cost? One real run (3 requirements, 0.088 USD) is too little for a price formula. Recommended default: no number until 3 generations exist, then the measured median per requirement (criteria 16-17). Alternative: a fixed rule of thumb (about 0.03 USD per requirement) shown from the start.
3. **Q3.** "password: hunter2" must stay flagged, but the pattern also flags prose like "password: stored in the test vault". Loosening it changes S4, the "clean" status and report masking. Recommended default: loosen only for text that points to a vault or describes the value (53), keep literal values flagged (54), and tell the model not to write literal secrets (32).
4. **Q4 (security-reviewer).** For the tool-less provider the probe cannot show that the tool limit held; it only shows that no secret reached the answer. Recommended default: wording only now (18, 90); the architect and `security-reviewer` decide whether the CLI's own tool list can be checked, as a separate ticket. …

## Delivered (commits)

* dc4bbe6 feat: first-use words, navigation and search a new tester can follow (TB-067e)
* 2295a43 feat: honest report tiles, requirement coverage and a defect hint without a tracker (TB-067d)
* 0ba24cf feat: say why Generate cannot start, an honest provider check and a cost estimate (TB-067a)
* 86dcab3 feat: AI drafts that real use can accept: assumptions kept, fewer false flags (TB-067b)

## IKE-69: TB-069 Secrets in Playwright failure evidence; locked account answer (found by TB-068 tests)

## Delivered (commits)

* 931f5a6 fix: keep suite secrets out of Playwright traces and stop a locked account revealing itself (TB-069)

## IKE-71: TB-071 environment key on every result

## Acceptance criteria (11)

 1. Ingest with `environment=Staging` (an environment of the token's project) stores `environment_id` and
 2. A name no environment of the token's project has: 400 `{error:"unknown", field:"environment"}`, no run row, no audit row.
 3. `appVersion` (1-80 printable chars) -> `record.appVersion = {version, commit: null}`; `commit` (40 or 64 hex, lower
 4. Ingest without the three parameters stores the run exactly as today (`environment_id` null, `record` null).
 5. `test-bench ingest ... --environment <name> --app-version <text> --commit <sha>` behaves as 1-4 (exit code 1 and
 6. Comparison: suite S, target T: runs Staging#1 (fail X), Production#1 (pass X), Staging#2 (pass X). Comparing
 7. `GET /api/v1/runs?projectId=&environmentId=<uuid>` lists only that environment's runs (a deleted environment's id
 8. Run history: an "Environment" filter (project environments + "No environment") and an "Environment" column showing
 9. Integrations tab: the CI upload example shows `&environment=<name>` with a one-line hint; the copied command stays
10. Run reports name the same previous run as the API (they call `previousRun`). (EM 2026-11-27: the release readiness report never compares runs, it reads the gate: dropped from this criterion.)
11. X1: nothing else changes in local mode; X2: no new route.

## Delivered (commits)

* 9c7f5cd feat: record and compare runs by their environment (TB-071)

## IKE-72: TB-072 acting account in an append-only audit log; manual result saves kept whole

## Acceptance criteria (14)

 1. Hosted: an account edits a case; the new audit row has `actor = {kind:"account", id:<user id>, name:<username>}`
 2. Local: the same edit writes `{kind:"local", id:null, name:<tester name>}`; with no tester name, name `""` (UI "local").
 3. Queue: account A queues run 1, account B queues run 2 while run 1 is active; the `run.start` rows name A for run 1
 4. Ingest: the `run.ingest` row has `{kind:"token", id:<token id>, name:<token name>}`.
 5. CLI commands that write: kind `cli`. Rows written outside any request (start-up, sweeps): `system`.
    5a. Hosted sign-in and sign-out (handled in `server.ts` before any session exists): `user.sign-in` and `user.locked`
 6. Rows from before the migration read `actor: null` ("not recorded" in the UI) and keep every other value;
 7. Any UPDATE or DELETE on `audit_log` fails with `audit-append-only`; deleting a project still succeeds and its audit
 8. Every manual result save (bulk included, reset to untested included) appends a history row with status, note,
 9. `GET /api/v1/audit` filters by project, action prefix, actor name, from/to, pages with `before`, and downloads CSV or
10. Hosted: only admins read the audit log (unchanged): member and external 403.
11. Manual QC item history shows per save: status, who, when, note and defect key; an external account sees the same
12. Upgrade from v22 keeps every row; triggers and columns exist after it.
13. X1: local mode otherwise unchanged.

## Delivered (commits)

* a56e088 feat: audit log names the acting account and is append-only; result saves kept (TB-072)

## IKE-73: TB-073 release gate rules as versioned data, override record

## Acceptance criteria (10)

 1. No saved rules: every run's gate answers as today (`passed`, `blockingFailures`, `quarantinedFailures`,
 2. `PUT gate-rules` with `baseVersion: 0` stores version 1; `GET gate-rules` returns it; `GET gate-rules/history` lists
 3. A stale `baseVersion` answers 409 `version-changed` and stores nothing.
 4. Unknown rule key, missing key, wrong type or out of range: 400 `invalid` with field `rules.<key>`; note over 500
 5. `GET runs/:id/gate` evaluates with the current rule version and names it, with each check (rule, limit, actual, met)
 6. Rule math (decision 3): `maxFailed: 2` passes with 2 blocking failures and fails with 3; `minPassRate: 95` is met by
 7. Override of a failed gate with a reason of 10-500 chars: 201, `decision: "overridden"`, reason, name and time shown;
 8. The override keeps the evaluation it overrode: changing rules or quarantine afterwards changes the live answer but
 9. Hosted: `PUT gate-rules` needs `settings.manage` (Member 403); override needs `quarantine.manage` (Member 403, Lead
10. The release readiness report (every format) prints rule version, each check, the decision and, when overridden,

## Open questions

None (decided: the gate stays live as today; override reuses `quarantine.manage`; a separate permission and
"approver is not the run starter" come with approvals, TB-094; fro

## Delivered (commits)

* bbdd86b feat: release gate rules as versioned data and a recorded override (TB-073)

## IKE-74: TB-074 Starter tests from a URL (roadmap item 4, persona 1)

## Goal

An owner of a live site with no test code picks one new folder; Test Bench writes a small Playwright smoke test and a Lighthouse config for an environment's base URL into it, adds the two suites to the project, and shows the one command the person runs themselves to install the tools. Today "Run suites" can only start code that already exists (README: the project needs its own test tools; `executeRun` answers `tool-not-installed` without them).

## Stories

1. As a site owner with no test code, I want Test Bench to write a first smoke test and a speed check for my site, so that I can run my first suite today.
2. As that owner, I want to see exactly which files are written, where, and what command I must run, so that nothing is installed or fetched behind my back.
3. As that owner running against my live site, I want to know the generated tests only read pages, so that I dare to start them on Production.

## Acceptance criteria (55)

 1. Given base URL `https://example.com/app/`, when the files are generated, then exactly four files are returned: `package.json`, `playwright.config.ts`, `tests/smoke.spec.ts` and the Lighthouse config.
 2. Given any valid base URL, when `tests/smoke.spec.ts` is read, then it declares exactly the five titles above, in that order.
 3. Given the smoke spec, when its source is scanned, then it holds no URL literal and none of `.click(`, `.fill(`, `.type(`, `.press(`, `.route(`, `.setInputFiles(`, `.post(`, `.put(`, `.patch(`, `.delete(`, …
 4. Given `TEST_BENCH_BASE_URL` unset, when `playwright.config.ts` is loaded, then `use.baseURL` equals the base URL.
 5. Given `playwright.config.ts`, when it is loaded, then `use.channel` is `"chrome"`.
 6. Given base URL A in the file and `TEST_BENCH_BASE_URL` set to B, when the Lighthouse config is loaded, then `ci.collect.url` is `[B]`; with the variable unset it is `[A]`.
 7. Given the Lighthouse config, when it is loaded, then `ci.upload.target` is `"filesystem"`, `ci.upload.outputDir` is `".lighthouseci"`, and it has no `assert` and no `startServerCommand` key.
 8. Given a base URL containing `'`, `"`, a backtick, `${x}`, `\`, `</script>` or `*/`, when the files are generated, then in each file that holds the URL it appears as a JSON-quoted string, and loading the file yields …
 9. Given a stored base URL `file:///etc/passwd`, `javascript:alert(1)`, `ftp://h/`, `data:text/html,x` or `//h/` (a row edited outside the API), when the files are generated, then it is refused with `invalid-url` and …
10. Given a stored base URL `https://user:pw@example.com/`, when the files are generated, then it is refused with `credentials-in-url` and nothing is written.
11. Given a project with an environment and a path that does not exist inside an existing parent folder, when I create the starter tests, then 201, the folder holds exactly the four files, and the answer names the …
12. Given an existing empty folder of my own, when I create the starter tests there, then 201 and the folder holds exactly the four files.
13. Given success, when the project's suites are read, then the two suites exist with `environmentId` = the environment, `repositoryId` = the new repository, `workingDir` "" and kinds playwright and lighthouse, and the …
14. Given success, when the action ran, then no child process was started, and the folder has no `node_modules` and no lock file.
15. Given a base URL served by a local counting server, when the action runs, then the server received 0 requests.
16. Given the folder holds any entry (a file, a folder, a hidden file, a `.git` inside it), when I create the starter tests, then 409 `folder-not-empty`, the folder is unchanged and no repository, suite or audit row is …
17. Given the folder is a link to an empty folder, when I create the starter tests, then 409 `folder-not-empty` and nothing is written.
18. Given the folder equals the location of a repository (any project, also one created by an earlier run of this action), when I create the starter tests, then 409 `folder-in-use` and nothing is written.
19. Given the folder is inside the location of a repository, when I create the starter tests, then 409 `inside-repository` and nothing is written.
20. Given the folder contains the location of a repository, when I create the starter tests, then 409 `inside-repository` and nothing is written.
21. Given the folder is missing and a parent folder of it holds a `.git` entry (file or folder), when I create the starter tests, then 409 `inside-repository` and nothing is written.
22. Given the folder equals or is inside the data directory (real paths; ignoring case on Windows and macOS), when I create the starter tests, then 400 `inside-data-dir` and nothing is written.
23. Given the parent of the folder is a file, when I create the starter tests, then 400 `parent-not-folder`.
24. Given the parent of the folder does not exist, when I create the starter tests, then 400 `parent-not-found`.
25. Given the parent of the folder is not writable, when I create the starter tests, then 400 `parent-not-writable`.
    … and 30 more in the spec.

## Out of scope

* Crawling the site, finding pages or forms, AI-written tests, login or form flows, API tests (roadmap "do not build": crawling to invent tests).
* Running `npm install`, `npx` or any process; checking that Node, npm or Chrome exist; installing Chrome.
* `git init`, committing, cloning, GitHub or GitLab; adding the files to an existing repository (refused).
* Writing into the data directory or on a hosted instance.
* Regenerating or updating the files later: a second run needs a new empty folder; the person edits the files by hand.
* Performance budgets, metric values, trends (TB-077); visual baselines (TB-059c); scheduling (TB-078).
* pnpm or yarn variants of the command; more than one URL or page per generation.
* A new permission or an audit export.

## Open questions

1. Install command: `npm install` alone, with Playwright driving the Google Chrome already on the computer (default; Lighthouse needs Chrome anyway; one command that works in every shell, including Windows PowerShell 5.1 where `&&` fails), or Playwright's own Chromium, which needs a second command `npx playwright install chromium`? A computer without Chrome: the dialog says so, Test Bench does not check.
2. Tool versions in `package.json`: fixed in the generator and recorded in the ADR (default), or `latest`?
3. Console errors: fail the test on any `console.error` or uncaught page error (default; third-party scripts on a live site may turn it red, the person edits the file), or only list them in the report?
4. Landmarks: pass when at least one of banner, navigation, main, contentinfo is visible (default), or require all four?
5. Lighthouse `numberOfRuns`: 1 (default, least load on a live site; median of N comes with TB-077) or 3?
6. The sample project (TB-057): refuse the action there with `sample-project` (default, its environments are demo URLs), or allow?
7. Names "Smoke · <env>", "Lighthouse · <env>", "Starter tests · <env>" fixed (default), or let the person type them?

## Delivered (commits)

* e9b7fa6 feat: create starter smoke and Lighthouse tests from an environment URL (TB-074)

## IKE-75: TB-075 Releases: plan scope, environment, dates, exit criteria and a frozen baseline (roadmap item 5)

## Goal

A lead wants one record per release in one project: what is in it (cases), where it is tested (environment), when, which gate rule decides it, exactly which case versions were tested, and who said go or no-go, when and why, with the evidence of that moment kept unchanged. PM Q3 answer: a release is a plan of one project; no approvals, no cross-project releases.

## Stories

1. As a lead, I want a plan with scope, environment, dates and exit criteria, so that "the release" is one named thing.
2. As a lead, I want to free

## Acceptance criteria (16)

 1. Given a project with an environment and gate rule version 3, when a user with `manual.execute` saves a plan with scope (2 case keys, folder "Checkout"), the environment, start 2026-12-01, end 2026-12-15 and exit …
 2. Given a plan created before this change, when it is read, then scope is empty and environment, dates, exit criteria, baseline and decision are null, and its cycles list is unchanged.
 3. Given a plan, when a save sends end date before start date, then the answer is 400 `invalid` on `endDate` and nothing is stored.
 4. Given a plan, when a save sends start date equal to end date, then it is saved (200).
 5. Given a plan, when a save sends a date that is not a real day (`2026-02-30`), then the answer is 400 `invalid` on that date.
 6. Given a plan, when a save names a case key that does not exist in the project, then the answer is 400 `unknown-case` on `scope`.
    7a. Given a plan, when a save sends more than 200 case keys, then the answer is 400 `too-many` on `scope`.
    7b. Given a plan, when a save sends more than 50 folders, then the answer is 400 `too-many` on `scope`.
 7. Given a plan, when a save names an environment of another project, then the answer is 400 `invalid` on `environmentId`.
    9a. Given a project at gate rule version 3, when a save pins exit criteria version 9, then the answer is 400 `invalid`.
    9b. Given the same project, when a save pins version 0, then it is saved.
    10a. Given a plan pinned to rule version 2, when the project saves rule version 4, then the plan reads exit criteria version 2 with version 2's thresholds.
    10b. Given the same plan, when it is read, then it also shows the project's current rule version 4.
 8. Given a project with 200 plans, when a 201st is created, then the answer is 400 `too-many`.
 9. Given two people read the same plan, when both save and the second sends an outdated edit counter, then the second gets 409 `plan-changed`.
10. Given a plan with an environment, when that environment is deleted, then the plan reads the saved environment name with `environmentDeleted: true`.

## Out of scope

* Approvals, reviewer different from decider, e-signature (TB-094); cross-project releases and portfolio (TB-092); formal documents (TB-095).
* Entry criteria, notifications or reminders on dates, a schedule view.
* Query-defined (dynamic) scope; scope by tag or priority; per-suite scope.
* Linking runs to a plan explicitly (found by environment and start date), counting runs ingested without a suite.
* Editing, retracting or superseding a decision; re-free

## Open questions

Need the PM first:

1. Which runs belong to a plan? Default: newest finished run per suite in the plan's environment since the start date. Alternative: runs the lead picks by hand (needs a run-to-plan link).
2. One decision per plan; a no-go followed by a go needs a revision (and a new baseline)? Default yes. Alternative: several decisions, newest counts (loses "two decisions give one 409").
3. Permissions: free

## Delivered (commits)

* f6fa423 feat: record a release go/no-go decision that keeps what the gate showed (TB-075c)
* 9c921b4 feat: freeze a release baseline, revise it and pin cycles to it (TB-075b)
* e1319ba feat: a plan gains scope, environment, dates and exit criteria (TB-075a)

## IKE-76: TB-077 Performance metrics, trend and budgets (roadmap item 7, NEW-C)

## Goal

A Lighthouse suite run today leaves four category scores and nothing else. The owner wants the numbers that decide a release (LCP, CLS, TBT, FCP, speed index, the four scores) kept per run and URL, a trend with a drop marked, and limits on them that join the release gate (TB-073 rules, TB-075 release decisions).

## Stories

1. As an owner, I want LCP, CLS, TBT, FCP, speed index and the four scores stored for every Lighthouse run and URL, so that I see more than a pass or fail.
2. As an owner, I want the last 20 runs of a URL next to the previous run in the same environment, with a drop marked, so that I notice a slowdown the day it ships.
3. As a lead, I want to set limits (LCP, CLS, TBT, performance score) as release gate rules, so that a slow build blocks release and the record shows which limit.
4. As a QA lead, I want old gates, overrides and release decisions to read exactly as before, so that nothing already recorded changes.

## Acceptance criteria (24)

 1. Given a Lighthouse run whose manifest lists one URL and a valid report, when the run ends, then one metric row holds the five metric values and four scores as numbers (score 0.93 stored as 93, LCP 2431.6 as 2432) and …
 2. Given a manifest with 3 entries for one URL (numberOfRuns 3), when the run ends, then the row holds the median of each metric over the 3 reports and `runs` = 3 (an even count: mean of the two middle values, rounded).
 3. Given 3 reports where one lacks the CLS audit, when the run ends, then `cls` is the median of the other 2 and `runs` is still 3.
    3a. Given 3 reports that all lack the CLS audit, when the run ends, then `cls` is null and the other metrics are stored.
 4. Given a report value that is negative, NaN, Infinity, a string, or above the range (ms values over 3,600,000; cls over 100), when parsed, then that metric is null and the other metrics of the row are kept.
 5. Given a manifest entry whose file is missing, empty, not JSON, larger than the existing 20 MB report cap, or JSON without a Lighthouse `audits` object (any other tool's file), when the run ends, then that entry is …
 6. Given a manifest entry whose `jsonPath` is outside the run's `.lighthouseci` folder, is a link, is not a regular file or does not end in `.json`, when the run ends, then it is not read (no row from it). No other …
    6a. Given a manifest entry whose report is a valid `.json` file in `.lighthouseci` under any name, when the run ends, then its row is stored.
 7. Given a manifest older than the run's start (stale, today's freshness rule), when the run ends, then no rows are stored.
 8. Given a report holding keys `__proto__`, `constructor`, an `audits` array or deeply nested values, when parsed, then only the listed audit and category values are read and nothing else is stored; no text of the …
 9. Given more than 50 URLs, when the run ends, then rows exist for the first 50 (manifest order) and the panel says "Only the first 50 URLs are kept".
    9a. Given more than 200 reports in one run, when the run ends, then only the first 200 are read.
    9b. Given reports that add up to more than 100 MB in one run, when the run ends, then reading stops at that total and the rest are ignored.
    9c. Given rows stored for a run, when the run, its suite or its project is deleted by an existing path (there is no route to delete one run), then its rows are deleted with it; nothing else prunes them (no retention …
10. Given a URL with a secret in its query (`?token=abc`) or userinfo (`https://user:pw@host/`), or a value equal to a project or environment secret, when stored, then the stored URL is redacted by the run-output rule …
11. Given a Lighthouse run that is cancelled, errored or has no manifest, when it ends, then no rows are stored (the panel shows no value for that run).
12. Given the metrics cannot be saved, when a run ends, then the run's status, results and category cases are saved as today (metrics never fail a run).
13. Given a run ends, when its results are saved, then its metric rows are saved in the same transaction, so a gate read of the just-finished run never sees results without metrics.
14. Given any Lighthouse run that the product starts (full or "Rerun failed", when offered), when it ends, then rows exist only for the URLs its manifest lists.
15. Given a Vitest or Playwright run, when it ends, then no metric row and no change in its behaviour.
16. Given a run page of a Lighthouse suite run, when it loads, then a "Performance" panel lists, for each URL, the last 20 runs of that suite up to and including this run (newest first): date, environment name, the five …
17. Given a run whose values drop by the rule in Terms against its same-environment predecessor, when the panel loads, then that row shows the text "Drop" with the reason (for example "Performance −12 points", "LCP …
18. Given two runs of the same suite in different environments, when the panel loads, then each row's previous value and drop come only from its own environment.
19. Given a run made before this change, or a run with no rows, when the panel loads, then it says "No performance values were stored for this run" and gives no value (not

## Out of scope

* Field data (real-user monitoring), synthetic monitoring, load tests (TB-082 imports them later), INP and other metrics, resource-si

## Open questions

1. Drop thresholds: this spec fixes the defaults in Terms (score more than 10 points; LCP or TBT worse by more than 20% with an absolute floor; CLS +0.05). The roadmap said 5 points and the EM brief said configurable percentages. Options: (a) fixed constants now (recommended, no new setting or route), (b) a project setting edited by `settings.manage` (adds a route, a rule and about 4 criteria), (c) 5 points. Default if no answer: (a).
2. A Lighthouse run with no stored metrics fails a budget that is set. Recommended and used here. Alternative: such a run reads "not checked" and passes. Default: fail (as the EM brief).
3. Budget checks for a run that is not a native Lighthouse run: not applicable, no row (used here). Alternative: not met. Default: not applicable.
4. The numbers kept per run are fixed at 50 URLs, 200 reports, 100 MB, 20 runs shown. Raise any of them? Default: keep.
5. Split: one ticket is possible, but stored metrics plus the panel (criteria 1 to 24a) ship alone and the budgets (25 to 39) follow without rework. Recommended: one ticket if the EM builds it in one pass, else TB-077a and TB-077b at that line.
6. A budget is set and one URL has that metric null (not measurable) while the others pass. Options: (a) not met (recommended, a page we could not measure is not proven fast), (b) skipped for that URL. Default: (a). A breaching URL wins over a null one (33a).
7. The panel sits on the run page of a Lighthouse run only (under the Release gate panel); the Run …

## Delivered (commits)

* d7e9009 feat: performance budgets as optional release gate rules (TB-077b)
* 8d07462 feat: store Lighthouse metrics per run and URL and show them with drops (TB-077a)

## IKE-80: TB-078 Scheduled runs while the app is open



## IKE-81: TB-079 Triage to action: create defect, quarantine, fix this test



## IKE-82: TB-080 Accessibility results import, trend and criterion matrix

## Goal

080a: a team that scans its pages with an accessibility scanner in CI or by hand gets the violations kept per run and URL, a trend by impact, and a release gate rule "no new serious violation". 080b: a team that must show where it stands against a standard pins a target per project, records a manual result and evidence per criterion, and exports a conformance report in "supports" wording, never a legal claim.

## Stories

1. As a developer, I want to send the scanner result of a page to a run (from CI or by file), so that the violations are kept with the build that had them.
2. As a lead, I want the last 20 scans of a URL by impact, so that I see whether accessibility gets better or worse.
3. As a lead, I want a gate rule that fails a run which adds a serious violation, so that a regression blocks release.
4. As a lead, I want to pin the standard my product is measured against, so that everyone assesses the same list.
5. As a tester, I want to record a result, a note and evidence per criterion, so that the assessment is traceable.
6. As a lead, I want to export a report of the current results in careful wording, so that I can hand it to a customer without claiming more than we assessed.

## Acceptance criteria (0)

### 080a: import

A1. Given a finished run and a file of one result with 2 violations (one `serious`, one `minor`), when a member with `runs.start` posts it to the run, then 201 and the run has one scan of that URL with serious 1, minor 1, critical 0, moderate 0, not rated 0.
A2. Given a file that is an array of 3 results with 3 different URLs, when posted, then 201 and 3 scans exist.
A3. Given a violation whose impact is null or missing, when posted, then it counts as "not rated", never as serious or critical.
A4. Given the project's ingest token and a run id of that project, when the file is posted to the CI upload endpoint, then 201 as A1 and the audit entry names the token as actor (ADR 0056).
A5. Given a token of project X and a run id of project Y, when posted, then 404 and nothing is stored; given a missing or wrong token, 401 `token-invalid`.
A6. Given a run that already has a scan of URL U, when another file with U is posted to the same run, then the new scan replaces the old one (Q5) and the panel shows only the new values.
A7. Given two posts for the same run and URL at once, when both finish, then both answer 201 (never 500) and exactly one whole scan of U remains, the one written last.
A8. Given a run that is queued, running, cancelled or errored, when posted, then 409 `run-not-finished` and nothing is stored.
A9. Given an unknown run id, when posted, then 404.
A10. Given a body that is empty, not JSON, a JSON value that is not a result or array of results, a result without a `violations` array, a violation without a string `id` or whose `id` is longer than 100 characters or holds characters outside \`a-

## Out of scope

* An own scanner, running a scan from Test Bench, agent judgement or AI suggestions for a result, fixing a page.
* Scanner "incomplete" and "passes" items, per-element tables, selectors, page markup, screenshots; keeping the uploaded file (Q6); other scanner formats.
* Mapping scanner rules to criteria, pre-filling the matrix from scans, a gate rule from the matrix (follow-up).
* A fro

## Open questions

Each default is built if the PM says nothing.

1. Scanner format. Default: the result object of the scanner library the repo already uses, or an array of them (shape in Terms); research confirms the command-line output and any other format worth accepting later. Alternative: also accept SARIF (TB-081 owns it).
2. Import path. Default: the file attaches to an existing finished run of the project (CI first uploads the tests, which answers a run id, then the scan), through the CI endpoint with the ingest token and a run page upload for `runs.start`. Alternatives: an import that creates its own run, or the CLI `ingest` command too (follow-up).
3. What counts as "new serious": impact serious and critical; identity URL + rule id, so a second element on a known rule is not new and a rule that moved from moderate to serious is not new. Alternatives: serious only; rule + selector (stores selectors).
4. No previous scan (first scan of a URL): baseline, counts 0 and passes (default) or all violations are new. Rule on, run with no scan: no check, so a CI that forgets the scan passes (default; there is no way to know a run should have one) or the check is not met, which fails every run of a project that has non-web suites.
5. Importing the same URL into the same run again: replace (default; each import is audited) or 409 `already-imported`.
6. Limits: body 10 MB, 500 violations per result, 50 URLs per run, 20 scans shown. The uploaded file is not kept (default); alternative: keep it as …

## Delivered (commits)

* c0f32f9 docs: ADR 0070 accessibility scans per run (TB-080a plan)

## IKE-83: TB-081 Security findings register (SARIF import)



## IKE-84: TB-082 Load-test results import and thresholds as gate input



## IKE-85: TB-083 Flaky trend, quarantine expiry notice and CI shard merge



## IKE-86: P0: ikeTerm Host, agent sống sau khi đóng app

Mục tiêu: agent và mọi tab terminal tiếp tục chạy khi cửa sổ ikeTerm đóng hoặc tải lại. Mở lại, app gắn vào đúng phiên, thấy trạng thái thực tế và phần đầu ra đã bỏ lỡ. Mọi sự kiện vòng đời ghi vào nhật ký bền.

Quyết định (2026-12-02): orchestrator riêng của ikeTerm; P0 = host chạy nền + nhật ký JSONL; hỗ trợ macOS, Windows, Linux có test trên CI; đóng app khi còn phiên thì luôn hỏi; bộ đệm 4 MB mỗi phiên; giữ nhật ký 30 ngày; giữ phiên qua reboot để sau P0.

Tiêu chí chấp nhận AC1 đến AC8: xem mục 14 của đặc tả. Ngoài phạm vi: remote host, bot, đa agent, orchestrator, SDK, dịch vụ hệ điều hành, SQLite.

Đặc tả: docs/p0-host-spec.md (mục 15 là danh sách gói việc).

## IKE-87: W0: Spike: host tách tiến trình, sống sau khi app thoát (macOS, Windows, Linux)

**Cỡ:** M. **Phụ thuộc:** không. **Tiêu chí liên quan:** AC6.

Chứng minh trên CI ba hệ: tiến trình cha tạo tiến trình con tách khỏi nó, cha thoát, con vẫn giữ PTY và chạy. Windows: thoát khỏi job object, ConPTY. macOS, Linux: setsid, đóng stdio, log vào host.log. Rủi ro lớn nhất của P0: làm trước.

**Xong khi:** kết quả ghi lại; chọn được cách tách cho từng hệ. Nếu Windows không làm được thì quyết định hạ phạm vi Windows (mục 16 của đặc tả).

Đặc tả: docs/p0-host-spec.md (mục 15 là danh sách gói việc).

## IKE-88: W1: host_proto: hợp đồng, khung dữ liệu, hello, token

**Cỡ:** M. **Phụ thuộc:** W0. **Tiêu chí liên quan:** AC6.

Module dùng chung cho host, Desktop và test: kiểu lệnh và sự kiện, khung 4 byte độ dài + JSON, phiên bản proto, mã lỗi, xác thực bằng token, quyền 0600 (Unix) hoặc ACL (named pipe).

**Xong khi:** test giao thức qua ở ba hệ (khung cắt vụn, proto_mismatch, token sai).

Đặc tả: docs/p0-host-spec.md (mục 15 là danh sách gói việc).

## IKE-89: W2: Lõi host: bảng phiên, spawn, write, resize, kill, vòng đệm đầu ra

**Cỡ:** L. **Phụ thuộc:** W1. **Tiêu chí liên quan:** AC1, AC3.

Chuyển logic PTY từ [pty.rs](<http://pty.rs>) sang host. Reader thread, take_utf8, máy trạng thái desired/observed, vòng đệm 4 MB có seq (ranh giới UTF-8), kill xác nhận bằng try_wait.

**Xong khi:** test vòng đệm và máy trạng thái qua; host chạy không đầu và giữ phiên.

Đặc tả: docs/p0-host-spec.md (mục 15 là danh sách gói việc).

## IKE-90: W3: Nhật ký sự kiện JSONL

**Cỡ:** M. **Phụ thuộc:** W1. **Tiêu chí liên quan:** AC5.

File events/YYYY-MM-DD.jsonl append-only, schema v1, seq toàn cục nối qua lần khởi động, bỏ dòng cuối cụt, fsync theo quy tắc, giữ 30 ngày, lệnh events.tail. Không ghi nội dung terminal, biến môi trường hay token.

**Xong khi:** test nhật ký ba hệ qua; đọc lại được toàn bộ vòng đời.

Đặc tả: docs/p0-host-spec.md (mục 15 là danh sách gói việc).

## IKE-91: W4: Vòng đời host: khoá, tìm hoặc mở, tách tiến trình, tự thoát, dọn

**Cỡ:** L. **Phụ thuộc:** W2, W3. **Tiêu chí liên quan:** AC1, AC4.

Khoá host.lock (một host mỗi thư mục dữ liệu), host.json + socket hoặc pipe, Desktop tìm hoặc mở host tách khỏi nó, tự thoát sau 10 phút không phiên và không Desktop, dọn socket mồ côi, đối chiếu lúc khởi động. Bản Dev và release có host riêng.

**Xong khi:** mở và đóng Desktop không làm host chết; chỉ một host.

Đặc tả: docs/p0-host-spec.md (mục 15 là danh sách gói việc).

## IKE-92: W5: Máy khách Desktop và lớp Tauri

**Cỡ:** L. **Phụ thuộc:** W4. **Tiêu chí liên quan:** AC1, AC2.

pty_spawn, pty_write, pty_resize, pty_kill thành proxy tới host (logic dựng argv, env, tài khoản giữ ở Desktop). Thêm pty_attach, pty_detach, đẩy đầu ra thành sự kiện pty-data kèm seq, nối lại khi mất kết nối. Bỏ pty_kill_all.

**Xong khi:** terminal chạy qua host trong bản Dev.

Đặc tả: docs/p0-host-spec.md (mục 15 là danh sách gói việc).

## IKE-93: W6: Frontend: gắn lại phiên, tách khỏi kill

**Cỡ:** L. **Phụ thuộc:** W5. **Tiêu chí liên quan:** AC1, AC2.

Id tab ổn định qua tải lại; phân biệt đóng tab (kill) với đổi chế độ xem (detach); tải lại cửa sổ không giết; phát lại đầu ra từ nextSeq; hiện nhắc 'đã cắt phần đầu' khi truncated. Hiện cleanup của TerminalView dùng chung một đường.

**Xong khi:** AC1 và AC2 đạt trên bản Dev thật qua cổng điều khiển.

Đặc tả: docs/p0-host-spec.md (mục 15 là danh sách gói việc).

## IKE-94: W7: Luồng đóng app: hộp hỏi, nhớ lựa chọn

**Cỡ:** M. **Phụ thuộc:** W5. **Tiêu chí liên quan:** AC7.

Thay mục quit có sẵn bằng mục tuỳ biến và chặn RunEvent::ExitRequested (⌘Q macOS không đi qua sự kiện đóng cửa sổ). Còn phiên chạy: hộp 'Giữ chạy nền' / 'Dừng tất cả' / 'Hủy', ô nhớ lựa chọn lưu trong cấu hình, đổi lại ở Cài đặt › Agent. Cập nhật app dùng cùng hộp.

**Xong khi:** hộp hiện đúng, lựa chọn được nhớ.

Đặc tả: docs/p0-host-spec.md (mục 15 là danh sách gói việc).

## IKE-95: W8: Đối chiếu, phục hồi và trạng thái hiển thị

**Cỡ:** M. **Phụ thuộc:** W4, W6. **Tiêu chí liên quan:** AC3, AC4.

Phát hiện host chết, ghi state.reconciled, khôi phục phiên Claude bằng --resume. Hiện 'đang dừng…' khi desired = stopped mà observed còn running. Biểu ngữ 'mất kết nối tới host' và thử nối lại.

**Xong khi:** AC3 và AC4 đạt.

Đặc tả: docs/p0-host-spec.md (mục 15 là danh sách gói việc).

## IKE-96: W9: Kiểm thử CI ba hệ và e2e

**Cỡ:** L. **Phụ thuộc:** W5. **Tiêu chí liên quan:** AC6.

Tích hợp host thật với tiến trình giả (sleep, cmd /c) trên macOS, Windows, Linux: dựng host, tạo phiên, ngắt máy khách, gắn lại với sinceSeq, kiểm đầu ra liên tục, host sống sau khi tiến trình cha thoát. Playwright mock (gắn lại, hộp hỏi, mất kết nối, truncated). Một test Claude thật có tên, haiku, chạy tay.

**Xong khi:** CI xanh ba hệ.

Đặc tả: docs/p0-host-spec.md (mục 15 là danh sách gói việc).

## IKE-97: W10: Di trú dữ liệu, tài liệu, sẵn sàng phát hành

**Cỡ:** S. **Phụ thuộc:** W6, W8. **Tiêu chí liên quan:** AC8.

Đọc session.json cũ không mất tab; cập nhật HANDOFF; tương thích proto khi cập nhật app; bản phát hành thử.

**Xong khi:** AC8 đạt; bản phát hành thử chạy.

Đặc tả: docs/p0-host-spec.md (mục 15 là danh sách gói việc).

## IKE-98: Dọn P0 C1: bỏ đường PTY trong app

**Cỡ:** M. **Phụ thuộc:** P0 W0 đến W10 (IKE-87..97), 0.0.9 phát hành. **Tiêu chí liên quan:** AC1 đến AC6 của P0 vẫn đúng sau khi dọn.

# SPEC

## Bối cảnh

Người dùng duyệt P0 ngày 2026-12-02 và chọn bật host mặc định (0.0.9). Đường PTY trong app và công tắc `terminalsViaHost` được giữ làm dự phòng. Hai đường code cho cùng một việc làm tăng chi phí kiểm thử và che lỗi của host. Người dùng chọn dọn P0 và bỏ đường PTY trong app.

## Quyết định đã chốt (hỏi spec 2026-12-02)

* Host là cách duy nhất chạy terminal.
* Host không khởi động được: báo lỗi rõ kèm nút Thử lại, không có đường dự phòng.
* Giá trị cũ `terminalsViaHost` trong `config.json`: bỏ qua, không báo gì; công tắc bị xóa khỏi Settings.

## Phạm vi

Làm: `pty_spawn/write/resize/kill` chỉ đi qua host; xóa nhánh PTY trong app; trạng thái `Down(lý do)`; biểu ngữ Thử lại; xóa công tắc.
Không làm: đổi giao thức host; xóa `Launch`, `launch_env`, `login_path` (host và nơi khác còn dùng); đổi quy trình thoát app.

## Tiêu chí nghiệm thu

1. Không còn `PtyState`, `pty_kill_all`, nhánh `portable_pty` trong app (chỉ còn trong host).
2. `host_status` trả `mode: "host" | "down"` và `reason`; sự kiện `host-fallback` đổi thành `host-down`.
3. Host không khởi động được: mọi lệnh terminal trả lỗi kèm lý do; trang hiện biểu ngữ "Host không chạy, terminal không mở được: <lý do>" với nút Thử lại; bấm Thử lại khởi động host rồi chạy lại các tab.
4. Settings không còn công tắc host; `config.json` cũ có `terminalsViaHost` vẫn đọc được.
5. Tải lại trang (Cmd+R) không gọi `pty_kill_all`; trang mới gắn lại phiên.

# PLAN

1. `pty_host.rs`: thêm `State_::Down`, `connected() -> Result<Arc<LinkCore>, String>`, `set_down`, bỏ `set_app`/`App`/`fallback`; `init` không còn tham số `wanted`; `host_status` đổi trường; `pty_attach` dùng `connected()`.
2. `pty.rs`: bốn lệnh đi qua `connected()`; xóa `PtyState`, `Session`, `pty_kill_all`, phần reader/poller Windows; giữ `Launch`, `launch_env`, `build_launch`, `login_path`, `take_utf8`.
3. `lib.rs` và `config.rs`: bỏ `.manage(PtyState)`, `pty_kill_all`, `terminals_via_host`.
4. Frontend: `HostLostBanner` nhận `host-down` và đọc `host_status.reason`; nút "Thử lại" hoặc "Khôi phục"; bỏ thông báo cũ trong `App.tsx`, bỏ `pty_kill_all` trong `main.tsx`, bỏ công tắc ở `ConfigSections`/`SettingsPage`/`form.ts`/`types.ts`; chuỗi `en.ts`.
5. Giả lập e2e (`e2e/mock.ts`): `hostDown`, bỏ `pty_kill_all` và `terminalsViaHost`.
6. Tài liệu: `docs/p0-host-spec.md` mục 29, HANDOFF.

## Kiểm thử

* clippy `-D warnings`; `cargo test` nhóm `pty` và `pty_host` (12 test), gồm `no_host_to_be_had_fails_the_terminals_with_the_reason_and_tells_the_page_once`.
* 16 e2e Playwright liên quan: biểu ngữ host, Thử lại chạy lại tab, Settings không còn công tắc, Cmd+R.
* CI chính ba hệ điều hành.

## Rủi ro

* Không còn đường dự phòng: một host cũ khác giao thức (bản trước đã cập nhật) chặn terminal. Xử lý ở IKE-109.
* Biểu ngữ dùng chung cho hai trường hợp (host mất, host không khởi động): nút và chữ khác nhau theo trường hợp.

# BẰNG CHỨNG

Commit `0bd2714` (CI chính xanh). Đặc tả: `docs/p0-host-spec.md` mục 29.

## IKE-99: Dọn P0 C2: test app thật trên CI cho host

**Cỡ:** M. **Phụ thuộc:** IKE-98. **Tiêu chí liên quan:** AC1 đến AC4 của P0 kiểm trên app thật.

# SPEC

## Bối cảnh

Các test e2e Playwright dùng backend giả (`e2e/mock.ts`) nên không chứng minh được host thật sống qua việc đóng app, hộp thoát thật, hay host chết thật. Lần thử Dev tay đã bắt một lỗi mà backend giả không bắt được (⌘Q bỏ qua hộp thoại). Cần test app thật trong CI.

## Quyết định đã chốt (hỏi spec 2026-12-02)

* Bốn kịch bản: đóng app giữ chạy nền rồi gắn lại; hộp thoát (Hủy, Dừng tất cả); host chết rồi Khôi phục; host không khởi động rồi Thử lại.
* Chạy tay (`workflow_dispatch`), không chạy mỗi lần push; tôi chạy trước mỗi lần phát hành và khi sửa host.
* Chỉ Linux và Windows: tauri-driver không hỗ trợ macOS (WKWebView). macOS giữ test tiến trình host trong CI chính (`src-tauri/tests/host_process.rs`).

## Phạm vi

Làm: `e2e-real/host.spec.ts`, helper dùng chung, sửa workflow và `.mocharc.json`.
Không làm: macOS; chạy mỗi push; test với Claude thật.

## Tiêu chí nghiệm thu

1. Kịch bản 1: sau khi đóng app, host và shell còn sống; app mở lại thấy cùng host, cùng session, cùng pid; nhật ký có đúng 1 `session.spawned` và có `client.attached`.
2. Kịch bản 2: Hủy giữ app và terminal; Dừng tất cả làm shell chết và nhật ký có `session.exited`.
3. Kịch bản 3: sau `kill -9` host, biểu ngữ hiện; Khôi phục cho host mới, tab chạy lại, nhật ký có `state.reconciled`.
4. Kịch bản 4: thư mục đặt ở chỗ `host.lock` làm host không khởi động; biểu ngữ báo lý do; gỡ nguyên nhân rồi Thử lại chạy được.
5. Linux và Windows xanh 8/8 (4 test cũ và 4 test host).

# PLAN

1. `e2e-real/session.ts`: `openApp`, `closeApp`, `invoke` (gọi lệnh Tauri từ trang), đọc `host.json` và nhật ký, `reset` (dọn `~/.iketerm-dev` giữa các test), `running`, `printed` (in lại phần terminal để chẩn đoán).
2. `e2e-real/host.spec.ts` với bốn kịch bản; `e2e-real/app.spec.ts` dùng helper chung.
3. `.mocharc.json` chạy mọi `e2e-real/*.spec.ts`; `real-app-e2e.yml` chạy `npx mocha`.
4. Lặp: dispatch, đọc log, sửa, dispatch lại.

## Bài học khi chạy trên CI (bốn lần dispatch)

* Hộp thoại phóng to khi mở: bấm bằng vị trí có thể bị "click intercepted"; bấm bằng script và tìm nút trong `[role=dialog]`.
* Bấm "Giữ chạy nền" làm app thoát ngay, driver trả "invalid session id": bỏ qua lỗi đó.
* Driver Linux bỏ phím thứ hai khi gõ hai phím giống nhau liền nhau ("1722" thành "172"): tên file của test shell dùng tên cố định không có ký tự lặp.

## Rủi ro

* Chỉ kiểm được trên Linux và Windows; macOS chỉ có test tiến trình host và thử tay bằng bản Dev.
* Test chạy lâu (Linux khoảng 4 phút) vì app khởi động chậm trên runner.

# BẰNG CHỨNG

Commit `6e5b8ce`, `cde4345`, `1c2f7fd`, `a324e4f`. Run real-app-e2e `46912882732`: Linux và Windows xanh 8/8. Đặc tả: `docs/p0-host-spec.md` mục 30.

## IKE-100: Dọn P0 C3: host tự bật khi đăng nhập

**Cỡ:** M. **Phụ thuộc:** IKE-98. **Gói con:** IKE-109 (host), IKE-110 (đăng ký theo OS), IKE-111 (Settings và config), IKE-112 (tài liệu và kiểm thử).

# SPEC

## Bối cảnh

P0 ghi rõ: host không sống qua đăng xuất hay khởi động lại máy; "host sống qua khởi động lại là việc của một phase sau" (discovery mục 4.5 và 6, quyết định 3). Người dùng chọn làm việc này trong đợt dọn P0.

## Quyết định đã chốt (hỏi spec 2026-12-02)

* Nghiệm thu: host tự bật khi đăng nhập; phiên cũ khôi phục. Terminal đang chạy mất khi tắt máy (không thể giữ); sau khởi động lại host ghi `state.reconciled` cho phiên cũ, app mở lên gắn vào host sẵn, tab Claude chạy lại bằng `--resume`. Terminal không tự chạy lại. Host không tự resume agent (đó là phương án lớn hơn, không chọn).
* Cơ chế theo OS, mức người dùng, không cần quyền admin: macOS LaunchAgent, Windows Task Scheduler (khi đăng nhập), Linux systemd user.
* Bật tắt ở Settings, mặc định tắt (đăng ký đối tượng chạy nền trong hệ thống người dùng cần có đồng ý rõ).

## Phạm vi

Làm: cờ `--resident`; đăng ký và gỡ đăng ký theo OS; công tắc Settings; nhường chỗ cho host cũ khác giao thức; tài liệu.
Không làm: Windows Service, LaunchDaemon, systemd hệ thống; tự resume agent; chạy host trước khi người dùng đăng nhập; thử thật khởi động lại máy trên CI.

## Tiêu chí nghiệm thu

1. Công tắc "Host tự chạy khi đăng nhập" ở Settings, mặc định tắt; bật thì đăng ký, tắt thì gỡ đăng ký; lỗi đăng ký hiện ra và không lưu nửa vời.
2. Host chạy bằng `--resident` không tự thoát khi rảnh.
3. Mở app sau khi cập nhật mà gặp host thường trú khác giao thức và không có phiên: host đó tự kết thúc, app tạo host mới; có phiên thì giữ nguyên và báo như cũ.
4. Mỗi lần app khởi động với công tắc bật, đăng ký được ghi lại để đường dẫn đúng sau khi app cập nhật hoặc đổi chỗ.
5. CI ba hệ xanh; bật và tắt đăng ký thử thật trên macOS.

# PLAN

IKE-109 (host `--resident`, nhường chỗ), IKE-110 (module đăng ký theo OS), IKE-111 (config và Settings), IKE-112 (tài liệu, kiểm thử cuối). Thứ tự: 109, 110, 111, 112.

## Rủi ro

* Không thử được khởi động lại máy thật; nói rõ trong tài liệu và báo cáo.
* Host thường trú của bản cũ mà không có logic nhường chỗ (0.0.9 trở về trước) không tự thoát: chỉ áp dụng cho host sinh ra từ bản có công tắc này, nên không có.
* Tiến trình nền thường trú tốn RAM nhỏ; công tắc mặc định tắt vì lý do đó và vì sự đồng ý.

# ĐẶC TẢ

`docs/p0-host-spec.md` mục 31 (sẽ viết trong IKE-112).

## IKE-101: Phase 1: Agent Operations, Task và Execution do host sở hữu

**Cỡ:** L (epic). **Trạng thái:** đã hỏi spec 2026-12-03; gói W1 đến W7 chia ở dưới.

# SPEC

Spec đầy đủ: `docs/p1-agent-ops-spec.md`.

## Mục tiêu

Task và Execution là thực thể do host sở hữu (id, trạng thái muốn/quan sát, lịch sử, khôi phục sau khởi động lại).

## Quyết định đã chốt

* SQLite ngay Phase 1 (`host.db`), event log giữ làm kiểm toán.
* Execution = một phiên terminal của host chạy Claude.
* Agent Board và job cũ giữ nguyên; Task mới song song, nối qua trường `legacy`.
* Lõi host trước, chưa UI.
* Không tăng `PROTO`; `hello` trả `caps: ["tasks"]`.

## Không làm

UI mới, adapter khác, orchestrator, workflow, remote.

# PLAN

W1 kho SQLite → W2 giao thức → W3 lệnh → W4 chạy và đối chiếu → W5 Desktop → W6 nối Board (dữ liệu) → W7 kiểm thật và tài liệu.

**Câu hỏi mở (trước W3):** "xong" của Task suy từ mã thoát hay xác nhận tay; một Execution đang chạy mỗi Task; chưa có lệnh xoá.

## IKE-102: Phase 2: Hợp đồng Runtime Adapter

**Cỡ:** L (epic). **Trạng thái:** đã hỏi spec 2026-12-03; gói W1 đến W6 và QA ở dưới.

# SPEC

Spec đầy đủ: `docs/p2-runtime-adapter-spec.md`; nghiên cứu: `docs/p2-runtime-adapter-research.md`.

## Mục tiêu

Host giao việc cho agent, nhận trạng thái và kết quả có cấu trúc, và dừng nó, không dựa vào gõ phím; adapter đầu tiên là Claude Code; hợp đồng không đúc theo riêng Claude.

## Quyết định đã chốt

* Hai chế độ: headless (`claude -p --output-format stream-json` mỗi Execution, tiếp lượt bằng `--resume`) và interactive (TUI trong PTY + hook).
* Adapter trong host, trait Rust `RuntimeAdapter`.
* Trait chung + adapter Claude + adapter giả cho test.
* Đăng nhập có sẵn của người dùng (không đọc token, không `--bare`, không khoá API); quyền công cụ đặt trước theo Task; lời gọi bị từ chối được báo lại. Rủi ro điều khoản ghi rõ ở spec mục 2.

## Không làm

Giao diện xem luồng tin nhắn, orchestrator (Phase 3), workflow (Phase 4), runtime thứ hai thật, duyệt quyền tương tác, SDK, `--bg`.

# PLAN

W1 hợp đồng và adapter giả → W2 host → W3 Claude headless → W4 Claude interactive → W5 Desktop → W6 kiểm thật và tài liệu → QA một lần cuối phase.

**Câu hỏi mở:** chưa có; mỗi gói hỏi spec riêng trước khi làm.

## IKE-103: Phase 3: Orchestrator, delegation contract, placement

**Cỡ:** L (epic). **Trạng thái:** đã hỏi 3 câu mở đầu 2026-12-04; gói W1 đến W5 và QA ở dưới; mỗi gói hỏi spec riêng.

# SPEC

Spec: `docs/p3-orchestrator-spec.md`.

## Quyết định đã chốt

1. Gói đầu là hợp đồng giao việc.
2. Phân rã việc: workflow tất định ở host; agent Claude chỉ đề xuất kế hoạch dạng dữ liệu, host kiểm rồi mới giao.
3. Giữ hai nguyên tắc cũ (lời duyệt cổng là lời người dùng; không ghi file agent vào repo); nới thì hỏi riêng.

## IKE-105: Phase 5: Remote host

**Cỡ:** L (epic, chưa chia gói). **Trạng thái:** Backlog; chưa hỏi spec.

# SPEC

## Mục tiêu

Chạy host trên máy khác, cùng giao thức host, thêm transport an toàn.

## Hiện trạng đã kiểm

Host hiện chỉ cục bộ: socket Unix hoặc named pipe cùng người dùng, token, không mở cổng mạng (P0 giữ nguyên tắc này).

## Phạm vi đề xuất (nháp, chưa được duyệt)

* Transport mạng an toàn cho giao thức host (xác thực, mã hóa).
* Desktop kết nối nhiều host; chọn host khi tạo Task.
* Chính sách bảo mật và quyền cho host từ xa.
* Kiểm thử trên ba hệ điều hành.

## Không làm

Mọi thứ thuộc phase sau; không thêm phụ thuộc hay dịch vụ nền ngoài phạm vi trên khi chưa duyệt.

## Tiêu chí nghiệm thu

Chốt khi hỏi spec. Đo tiến độ theo capability milestone M1 đến M9 của nguồn (M1 là "agent chạy sau khi đóng Desktop", đã đạt ở P0), không theo số module.

# PLAN

1. Hỏi spec người dùng bằng các câu bên dưới, chốt phạm vi và tiêu chí nghiệm thu.
2. Viết đặc tả vào `docs/` (như `docs/p0-host-spec.md`), chia gói việc W0 đến Wn kèm cỡ, phụ thuộc và tiêu chí.
3. Tạo ticket cho từng gói việc, con của epic này.
4. Làm lần lượt từng gói; mỗi gói có test và CI ba hệ điều hành xanh trước khi đóng.

## Câu hỏi spec cần hỏi

* Transport nào (SSH, TLS, relay) và xác thực ra sao?
* Host từ xa cài và cập nhật thế nào?
* Mô hình tin cậy: host từ xa được làm gì trên máy của người dùng?

## Ghi chú và rủi ro

Phụ thuộc Phase 3 (placement). Nguyên tắc P0: không mở cổng mạng, nên đây là thay đổi lớn về bảo mật.

Nguồn: `docs/product-goal-v2-discovery.md` mục 3, 5 và 7.

## IKE-106: Phase 6: SDK mở rộng

**Cỡ:** L (epic, chưa chia gói). **Trạng thái:** Backlog; chưa hỏi spec.

# SPEC

## Mục tiêu

SDK cho mở rộng nền tảng, có permission manifest.

## Hiện trạng đã kiểm

Hiện có Plugin, Marketplace và MCP qua `claude`, chưa có SDK hay permission manifest (discovery mục 3).

## Phạm vi đề xuất (nháp, chưa được duyệt)

* SDK mở rộng cho agent, workflow và công cụ.
* Permission manifest: mỗi phần mở rộng khai báo quyền; người dùng duyệt.
* Không làm plugin quá tự do (cảnh báo của nguồn).

## Không làm

Mọi thứ thuộc phase sau; không thêm phụ thuộc hay dịch vụ nền ngoài phạm vi trên khi chưa duyệt.

## Tiêu chí nghiệm thu

Chốt khi hỏi spec. Đo tiến độ theo capability milestone M1 đến M9 của nguồn (M1 là "agent chạy sau khi đóng Desktop", đã đạt ở P0), không theo số module.

# PLAN

1. Hỏi spec người dùng bằng các câu bên dưới, chốt phạm vi và tiêu chí nghiệm thu.
2. Viết đặc tả vào `docs/` (như `docs/p0-host-spec.md`), chia gói việc W0 đến Wn kèm cỡ, phụ thuộc và tiêu chí.
3. Tạo ticket cho từng gói việc, con của epic này.
4. Làm lần lượt từng gói; mỗi gói có test và CI ba hệ điều hành xanh trước khi đóng.

## Câu hỏi spec cần hỏi

* Điểm mở rộng nào đầu tiên (adapter, công cụ, workflow, giao diện)?
* Mô hình quyền và cách người dùng duyệt?
* Quan hệ với plugin và MCP hiện có?

## Ghi chú và rủi ro

Phụ thuộc Phase 2 và 4.

Nguồn: `docs/product-goal-v2-discovery.md` mục 3, 5 và 7.

## IKE-108: Phase 8: host timeline, host monitors, diff and PR, webhooks in

Epic for what Phase 8 delivered, renamed and rewritten on 2026-12-09 (user's decision). The old scope (unified trace, cost and performance tuning, advanced autonomy) moved to its own Backlog ticket.

Delivered (children, all Done): IKE-197 host timeline with the cost of each run; IKE-198 monitors that run on the host; IKE-199 diff on the Board and creating a PR; IKE-200 incoming webhooks. Phase-end QA: IKE-218 (Done, all 10 rows of docs/qa-p8.html passed; not verified: row 5 by commands only, rows 7 and 8 through ngrok, remote host and Windows paths, the glab path).

## IKE-109: C3a: host `--resident` và nhường chỗ cho host cũ khác giao thức

**Cỡ:** S. **Phụ thuộc:** IKE-98. **Cha:** IKE-100.

# SPEC

## Bối cảnh

Host thường trú không tự thoát. Đường PTY trong app đã bỏ (IKE-98), nên một host thường trú của bản app cũ, khác giao thức, sẽ chặn terminal sau khi cập nhật app.

## Hành vi

* `iketerm --host --data-dir <dir> --resident`: không có thời hạn rảnh; chỉ kết thúc khi nhận `shutdown` hoặc bị dừng.
* Host nhận `hello` khác giao thức (xác thực token đúng) mà không có phiên nào chạy: ghi nhận tắt nhẹ (`Graceful`) rồi kết thúc. Có phiên chạy: giữ nguyên, trả lỗi `proto_mismatch` như cũ.
* Máy khách (`ensure_host`) gặp `proto_mismatch`: chờ tối đa 5 giây cho host đó biến mất (không còn `host.json` hoặc không kết nối được), rồi khởi động host của mình. Host còn đó sau 5 giây: trả lỗi như cũ.

## Tiêu chí nghiệm thu

1. `--resident` đặt thời hạn rảnh là vô hạn.
2. Hello khác giao thức làm host rảnh kết thúc, và không làm host có phiên kết thúc.
3. Token sai vẫn bị từ chối bằng `bad_token`, không kích hoạt việc kết thúc.

# PLAN

1. `host/lifecycle.rs`: `run_cli` đọc `--resident` và đặt `opts.idle = Duration::MAX`.
2. `host/server.rs`: nhánh từ chối hello với `ProtoMismatch` và `!any_running()` đặt `shutdown = Graceful`.
3. `host/client.rs`: `wait_until_gone`, dùng trong `ensure_host` cho `ProtoMismatch`.
4. Test (`host/tests.rs`): `a_host_of_another_protocol_with_nothing_to_run_ends_and_one_with_sessions_stays`, `ensure_host_waits_for_an_idle_host_of_another_protocol_and_starts_its_own`, `a_resident_host_has_no_idle_end`.

## Rủi ro

* Một máy khách khác giao thức (ví dụ app bản cũ mở lại) có thể làm host rảnh của bản mới kết thúc; chấp nhận vì host chỉ phục vụ người dùng đó và app mới tạo lại.
* Đã cân nhắc nhưng bỏ: hạ cấp giao thức theo tương thích; giữ tên cờ ngắn.

## IKE-110: C3b: đăng ký tự chạy theo từng OS

**Cỡ:** M. **Phụ thuộc:** IKE-109. **Cha:** IKE-100.

# SPEC

## Hành vi

Module `host/autostart.rs` đăng ký và gỡ đăng ký việc chạy `<iketerm> --host --data-dir <dir> --resident` khi người dùng đăng nhập, mức người dùng, không cần admin. Tên riêng cho bản debug (Dev) để bản Dev và bản release không đè nhau.

| OS | Cơ chế | Tệp hoặc tên |
| -- | -- | -- |
| macOS | LaunchAgent, `RunAtLoad`, không `KeepAlive` | `~/Library/LaunchAgents/com.iketerm.host.plist` (`.dev` cho debug) |
| Linux | systemd user: unit và `systemctl --user enable` | `~/.config/systemd/user/iketerm-host.service` (`-dev` cho debug) |
| Windows | Task Scheduler `/SC ONLOGON /RL LIMITED` | tác vụ `ikeTerm Host` (`(dev)` cho debug) |

Gỡ: xóa tệp (macOS), `systemctl --user disable` rồi xóa unit (Linux), `schtasks /Delete` (Windows). Gỡ khi chưa đăng ký không là lỗi.

## Tiêu chí nghiệm thu

1. `enable(exe, dir)` ghi đúng nội dung: đường dẫn exe, `--host --data-dir <dir> --resident`; trích dẫn đúng khi đường dẫn có khoảng trắng.
2. `disable()` đảo ngược hoàn toàn; gọi hai lần không lỗi.
3. `enabled()` đọc đúng trạng thái.
4. Lỗi của hệ điều hành (ví dụ không có `systemctl`) trả về dạng chuỗi dễ hiểu, không panic.

# PLAN

1. Hàm sinh nội dung thuần (không phụ thuộc OS): `plist(label, exe, dir)`, `unit(exe, dir)`, `schtasks_args(name, exe, dir)`; hàm đường dẫn nhận `home` để test.
2. `enable`/`disable`/`enabled` chọn theo `cfg!`; chạy `systemctl` và `schtasks` bằng `Command`.
3. Test đơn vị chạy trên CI ba hệ: nội dung, trích dẫn, đường dẫn, hai lần gỡ. Test ghi tệp vào thư mục tạm cho macOS và Linux (không gọi `systemctl`).
4. Thử thật trên macOS bằng bản Dev: bật, kiểm `plutil -lint`, kiểm nội dung, tắt, tệp biến mất.

## Rủi ro

* `systemctl --user` có thể không có trên runner CI và máy không có systemd: lỗi trả về chuỗi, công tắc không lưu.
* Windows `schtasks` chỉ kiểm được bằng CI (nội dung đối số), chưa thử thật.
* `launchctl` không chạy ngay sau khi ghi plist (hiệu lực từ lần đăng nhập sau); chấp nhận.

## IKE-111: C3c: công tắc Settings và nối vào config

**Cỡ:** S. **Phụ thuộc:** IKE-110. **Cha:** IKE-100.

# SPEC

## Hành vi

* `config.json` có `hostAutostart` (bool, mặc định `false`); `load_config` trả `hostAutostart`.
* `save_config` với `hostAutostart` trong bản vá: đăng ký hoặc gỡ đăng ký trước; lỗi thì trả lỗi và không ghi tệp (không lưu nửa vời).
* Khi app khởi động với `hostAutostart` bật: ghi lại đăng ký (tốt nhất có thể, bỏ qua lỗi) để đường dẫn exe đúng sau khi cập nhật hoặc đổi chỗ.
* Settings, phần Agent: công tắc "Host tự chạy khi đăng nhập" với mô tả nói rõ: host chạy nền từ lúc đăng nhập; terminal đang chạy mất khi khởi động lại máy; tab Claude chạy lại bằng `--resume` khi mở app; mặc định tắt.

## Tiêu chí nghiệm thu

1. Công tắc hiện ở Settings, đúng trạng thái đã lưu; bật rồi Lưu gọi `save_config` với `hostAutostart: true`.
2. Lỗi đăng ký hiện ra ở Settings và công tắc không đổi trạng thái đã lưu.
3. e2e Playwright phủ việc lưu công tắc và hiện lỗi.

# PLAN

1. `config.rs`: trường `host_autostart`, `LoadedConfig.hostAutostart`, áp dụng trong `save_config`.
2. `lib.rs`: ghi lại đăng ký lúc khởi động (luồng nền).
3. Frontend: `types.ts`, `form.ts`, `SettingsPage.tsx`, `ConfigSections.tsx`, `en.ts`; `e2e/mock.ts` (`hostAutostart`, lỗi giả).
4. e2e: công tắc được lưu; lỗi đăng ký hiện, không lưu.

## Rủi ro

* `save_config` hiện chỉ ghi tệp; thêm tác dụng phụ ở một chỗ, cần giữ thứ tự: đăng ký trước, ghi tệp sau.

## IKE-112: C3d: tài liệu và kiểm thử cuối

**Cỡ:** S. **Phụ thuộc:** IKE-109, IKE-110, IKE-111. **Cha:** IKE-100.

# SPEC

Tài liệu và kiểm thử cuối của dọn P0 C3.

## Tiêu chí nghiệm thu

1. `docs/p0-host-spec.md` mục 31: quyết định, hành vi, cơ chế từng OS, giới hạn.
2. Mục 31 và HANDOFF nói rõ: không thử được khởi động lại máy thật; những gì đã kiểm (nội dung đăng ký, bật và tắt trên macOS, test host).
3. Clippy sạch; test Rust nhóm `host` và `autostart`; e2e Settings; CI chính ba hệ xanh.
4. Thử thật trên macOS bằng bản Dev: bật công tắc ghi plist đúng, tắt gỡ plist.
5. Ticket IKE-100, IKE-109 đến IKE-111 đóng khi CI xanh, kèm mã commit.

# PLAN

1. Viết mục 31 và cập nhật HANDOFF.
2. Thử Dev trên macOS qua cổng điều khiển; ghi kết quả.
3. Chạy clippy, test, e2e; đẩy; theo dõi CI.
4. Đóng ticket; báo người dùng; chờ người dùng nói mới phát hành 0.0.10.

## IKE-113: P1-W1: Lưu trữ SQLite cho Task và Execution

**Cỡ:** M.

# SPEC

## Mục tiêu

Host có kho SQLite `<dữ liệu>/host.db` giữ Task và Execution, làm nguồn sự thật.

## Quyết định đã chốt

SQLite ngay Phase 1 (người dùng chọn 2026-12-03); `rusqlite` bundled; id `tk-…`/`ex-…` do host cấp; DB ghi trước event log (mục 2, 5).

## Phạm vi

Thêm phụ thuộc; mở DB (WAL, quyền 0600, chỉ host); migration đánh số trong giao dịch; kiểu `Task`, `Execution`; kho CRUD. Không có lệnh, không nối giao thức.

## Không làm

Giao thức, lệnh, nối phiên.

## Tiêu chí nghiệm thu

Tạo/đọc/cập nhật/liệt kê Task và Execution qua kho; mở lại thấy dữ liệu; DB mới hơn host thì báo lỗi rõ; clippy `-D warnings` sạch; CI 3 OS biên dịch được; đo cỡ binary tăng.

# PLAN

1. `Cargo.toml`: `rusqlite` bundled.
2. `src-tauri/src/host/store.rs`: `open(dir)`, `migrate`, kiểu, CRUD.
3. Test bằng thư mục tạm: vòng tròn đọc ghi, migration lên và từ chối DB mới hơn, mở hai lần.
4. Đo thời gian biên dịch và cỡ binary, ghi vào spec mục 9.
   **Rủi ro:** biên dịch C trên Windows CI; khoá tệp khi mở hai lần (host.lock đã chặn).

Đặc tả: `docs/p1-agent-ops-spec.md`.

## IKE-114: P1-W2: Giao thức Task/Execution và caps

**Cỡ:** S.

# SPEC

## Mục tiêu

Hợp đồng kiểu cho lệnh và sự kiện Task/Execution, không đổi `PROTO`.

## Quyết định đã chốt

Lệnh cộng thêm; `hello` trả `caps: ["tasks"]`; Desktop bật theo `caps` (mục 2, 6, 7).

## Phạm vi

`host_proto`: kiểu lệnh `task.*`, `execution.*`, sự kiện `task.event`, trường `caps` tuỳ chọn trong kết quả `hello`.

## Không làm

Xử lý lệnh trong host.

## Tiêu chí nghiệm thu

Tuần tự hoá đúng, thiếu `caps` đọc ra rỗng; test `host_proto` xanh; app/host cũ vẫn bắt tay được.

# PLAN

1. Thêm kiểu vào `host_proto/msg.rs`.
2. Test tuần tự hoá và tương thích ngược (thiếu trường).
   **Rủi ro:** trường mới làm app cũ lỗi: dùng trường tuỳ chọn, test bằng JSON hello cũ.

Đặc tả: `docs/p1-agent-ops-spec.md`.

## IKE-115: P1-W3: Lệnh host cho Task và máy trạng thái Execution

**Cỡ:** M.

# SPEC

## Mục tiêu

Host xử lý `task.create/get/list/cancel`, `execution.cancel`, `task.watch` và máy trạng thái (mục 4.3, 6).

## Quyết định đã chốt

Task `observed` suy ra từ Execution; DB trước, log sau; mỗi Task một Execution đang chạy.

## Phạm vi

Xử lý lệnh trong `server.rs`, ghi `task.*`/`execution.*` vào event log (không ghi `prompt`), đẩy `task.event`.

## Không làm

Chạy phiên thật (W4).

## Tiêu chí nghiệm thu

Test host (không PTY thật) cho từng lệnh, lỗi `not_found`/`invalid_args`, huỷ Task, sự kiện đẩy đúng thứ tự; mở câu hỏi mở mục 10 trước khi làm.

# PLAN

1. Bộ xử lý lệnh và hàm suy ra `observed`.
2. Ghi event log và đẩy `task.event`.
3. Test theo bảng trạng thái.
   **Rủi ro:** lệch DB và log (DB là sự thật).

Đặc tả: `docs/p1-agent-ops-spec.md`.

## IKE-116: P1-W4: Chạy Execution bằng phiên host, theo dõi và đối chiếu

**Cỡ:** L.

# SPEC

## Mục tiêu

`execution.start` tạo phiên host chạy Claude, theo dõi thoát, đối chiếu khi host khởi động lại.

## Quyết định đã chốt

Execution = một phiên terminal của host (người dùng chọn 2026-12-03); Desktop dựng `argv/cwd/env`.

## Phạm vi

`execution.start` gọi `spawn` nội bộ; nối sự kiện thoát vào Execution và Task; lúc khởi động đánh dấu `lost` cho Execution mất phiên; điền `claudeSession` khi biết.

## Không làm

Adapter agent khác (Phase 2), UI.

## Tiêu chí nghiệm thu

Test tiến trình `host_process` thật: chạy, thoát code 0 và khác 0, huỷ, sập host rồi khởi động lại (`lost` hoặc giữ nguyên), Task đúng trạng thái.

# PLAN

1. `execution.start` và gắn phiên.
2. Móc `session.exited` vào Execution.
3. Đối chiếu lúc khởi động cạnh `state.reconciled`.
4. Test tiến trình thật 3 OS.
   **Rủi ro:** đua giữa thoát phiên và huỷ; đã có quy tắc "chưa xác nhận thì chưa dừng".

Đặc tả: `docs/p1-agent-ops-spec.md`.

## IKE-117: P1-W5: Desktop nối Task qua lệnh Tauri

**Cỡ:** M.

# SPEC

## Mục tiêu

Desktop gọi và nghe Task/Execution qua lệnh Tauri và sự kiện `task-event`, bật theo `caps`.

## Phạm vi

`pty_host.rs`: lệnh `task_*`, `execution_*`; chuyển `task.event` thành sự kiện Tauri; host cũ không có `tasks` thì lệnh báo "không hỗ trợ" rõ.

## Không làm

Giao diện mới.

## Tiêu chí nghiệm thu

Test link với host giả có và không có `caps`; clippy sạch.

# PLAN

1. Lệnh Tauri và đăng ký trong `lib.rs`.
2. Chuyển sự kiện.
3. Test link.
   **Rủi ro:** host đang chạy bản cũ sau cập nhật: kiểm `caps`.

Đặc tả: `docs/p1-agent-ops-spec.md`.

## IKE-118: P1-W6: Nối Agent Board (dữ liệu, chưa UI)

**Cỡ:** M.

# SPEC

## Mục tiêu

Một lệnh Tauri trả Task mới cùng dạng thẻ cũ của Agent Board để UI sau này dùng; dữ liệu cũ không đổi.

## Quyết định đã chốt

Giữ nguyên dữ liệu cũ, Task mới sống song song, `legacy` tuỳ chọn (người dùng chọn 2026-12-03).

## Phạm vi

Hàm ánh xạ Task → thẻ; trường `legacy`; test có cả hai loại.

## Không làm

Đổi giao diện, nhập dữ liệu cũ.

## Tiêu chí nghiệm thu

Test với Board cũ và Task mới cùng lúc, không mất dữ liệu cũ.

# PLAN

1. Đọc cấu trúc thẻ hiện có (`assignments`, `jobs`).
2. Ánh xạ và test.
   **Rủi ro:** khác biệt trạng thái giữa thẻ và Task; ghi bảng ánh xạ trong spec.

Đặc tả: `docs/p1-agent-ops-spec.md`.

## IKE-119: P1-W7: Kiểm thật và tài liệu Phase 1

**Cỡ:** S.

# SPEC

## Mục tiêu

Xác nhận Phase 1 chạy trên app thật và tài liệu khớp code.

## Phạm vi

Test app thật (`e2e-real`) cho tạo Task, chạy Execution, host khởi động lại; cập nhật HANDOFF và spec.

## Tiêu chí nghiệm thu

CI 3 OS xanh, real-app e2e Linux và Windows xanh, HANDOFF ghi trạng thái.

# PLAN

1. Kịch bản e2e-real.
2. Chạy tay `real-app-e2e.yml`.
3. Cập nhật tài liệu và đóng IKE-101.

Đặc tả: `docs/p1-agent-ops-spec.md`.

## IKE-120: P1-QA: Vòng QA một lần cuối Phase 1 (gồm dọn P0)

**Cỡ:** M. **Chạy một lần, cuối Phase 1, trước khi phát hành 0.0.10** (người dùng chọn 2026-12-03: "gom cuối Phase 1 chạy QA 1 lần").

# SPEC

## Mục tiêu

Một vòng QA độc lập cho mọi thứ đã đóng bằng test tự động và CI nhưng chưa có kiểm tay hay QA độc lập: dọn P0 bước 1 đến 3 (IKE-98..100, 109..112) và Phase 1 (IKE-113..119).

## Phạm vi

* QA độc lập (`les-qa`, và `les-review` cho mã) so với tiêu chí nghiệm thu trong từng ticket và `docs/p1-agent-ops-spec.md`.
* Kiểm tay bằng app Dev thật: công tắc "Host tự chạy khi đăng nhập" (bật, tệp LaunchAgent đúng, tắt, tệp mất); host chạy sau khi app đóng; Task và Execution qua host thật.
* Đăng xuất rồi đăng nhập lại: host tự lên, phiên cũ được đối chiếu.
* Chạy tay `real-app-e2e.yml` trên Linux và Windows.
* Host 0.0.9 thật (bản đã phát hành) bắt tay với app mới: kiểm tính tương thích caps.
* Đo cỡ binary release và thời gian biên dịch tăng do SQLite (còn thiếu ở IKE-113).
* Điều tra test kéo thả workflow chập chờn trên macOS (đỏ một lần ở run 46974214365).

## Không làm

Sửa lỗi lớn ngoài phạm vi: lỗi tìm ra thì mở ticket riêng.

## Tiêu chí nghiệm thu

Báo cáo QA ghi từng mục: đã kiểm hay chưa, bằng cách nào, kết quả. Không còn mục "chưa kiểm" nào không có lý do. Lỗi nặng đã sửa hoặc có ticket.

# PLAN

1. Sau W7: giao `les-qa` kiểm độc lập với danh sách tiêu chí lấy từ ticket.
2. Giao `les-review` đọc mã P0 cleanup và Phase 1.
3. Kiểm tay app Dev theo danh sách trên (không dùng app release).
4. Chạy `real-app-e2e.yml` bằng tay trên Linux và Windows.
5. Đo release: `cargo build --release`, so cỡ với 0.0.9.
6. Báo cáo vào `docs/`, cập nhật comment các ticket đã đóng với phần đã kiểm.
7. Chỉ sau đó hỏi người dùng có phát hành 0.0.10.

## IKE-121: Sửa: hộp thoại ⌘Q tiếng Anh bị cắt nút

**Cỡ:** S. Người dùng báo bằng ảnh 2026-12-03: hộp thoại ⌘Q ("N terminals still running") bị cắt mép trái, nút "Cancel" mất hẳn và "Stop all" mất chữ đầu.

# SPEC

## Nguyên nhân

Hộp thoại rộng tối đa 384px (`sm:max-w-sm`); chân hộp thoại là một hàng `justify-end` không xuống dòng. Tiếng Anh có nhãn dài ("Keep running in the background") nên ba nút rộng hơn hộp thoại và tràn ra mép trái, nơi hộp thoại cắt.

## Phạm vi

`QuitDialog`: hộp thoại rộng hơn (`sm:max-w-lg`), chân cho phép xuống dòng (`sm:flex-wrap`). Không đổi hộp thoại dùng chung.

## Tiêu chí nghiệm thu

Test e2e tiếng Anh, cửa sổ 800px, phông monospace: cả ba nút nằm trong hộp thoại. Test phải đỏ khi bỏ bản sửa (đã kiểm). Các test hộp thoại thoát cũ vẫn xanh.

# PLAN

1. Sửa `QuitDialog.tsx`.
2. Thêm test e2e vào `e2e/app.spec.ts`.
3. Kiểm đỏ khi bỏ bản sửa, xanh khi có.
4. CI ba hệ điều hành xanh rồi đóng.
   **Chưa kiểm:** các hộp thoại khác có thể bị cùng lỗi với nhãn tiếng Anh dài; chưa rà (vào vòng QA cuối Phase 1).

## IKE-122: Sửa: gõ nhanh vào hộp thoại Đổi tên bị mất chữ (chập chờn)

**Cỡ:** S. Tìm thấy ngẫu nhiên trong vòng QA Phase 1 (IKE-120, 2026-12-03); chưa điều tra nguyên nhân.

# SPEC

## Hiện tượng

Test e2e `a dialog with a field puts the keyboard in the field, not on its close button` chập chờn: gõ `typed at once` ngay khi hộp thoại Đổi tên tab mở, ô chỉ nhận `ce` (mất 11 ký tự đầu). Đo cục bộ: 4/15 lần lỗi khi chạy lặp 3 luồng song song, và 2/15 lần khi bỏ hết thay đổi của vòng QA, nên có từ trước và không do vòng QA gây ra.

## Giả thuyết (chưa kiểm chứng)

`RenameDialog` dùng `autoFocus` cộng `onFocus={e => e.currentTarget.select()}`, còn `DialogContent` cũng gọi `field.focus()` khi mở. Nếu focus được đặt lần thứ hai sau khi đã gõ vài ký tự, `select()` chọn hết phần đã gõ và ký tự kế tiếp thay thế nó. Người dùng gõ nhanh ngay khi hộp thoại mở có thể bị mất chữ thật.

## Tiêu chí nghiệm thu

Gõ ngay sau khi hộp thoại mở không bao giờ mất ký tự (test lặp 30 lần song song không lỗi), và tên cũ vẫn được chọn sẵn để gõ đè.

# PLAN

1. Tái hiện bằng `--repeat-each=30 --workers=3` và dùng trace để xem số lần `focus` được đặt.
2. Nếu giả thuyết đúng: chỉ chọn hết khi focus đến từ lúc mở (một lần), hoặc bỏ `autoFocus` để `DialogContent` đặt focus một lần.
3. Kiểm các hộp thoại khác dùng `onFocus select()`.
4. CI ba hệ xanh rồi đóng.

## IKE-123: P1-QA2: các phát hiện mức thấp còn lại và phần chưa kiểm của vòng QA

**Cỡ:** M. Người dùng yêu cầu 2026-12-03: "fix các finding ngoài kế hoạch và làm nốt phần chưa kiểm". Nối tiếp IKE-120.

# SPEC

## Mục tiêu

Sửa các lỗi mức thấp mà vòng QA nêu nhưng để lại, và kiểm những phần đã ghi "chưa kiểm" mà làm được.

## Phạm vi

Sửa (mã):

* Luồng theo dõi (`task.watch`) của một kết nối đã đóng vẫn sống tới khi có thêm hai sự kiện Task: dừng khi kết nối đóng.
* `task.list` với `before` không tồn tại trả trang rỗng: trả `not_found`.
* Lỗi `getrandom` bị xếp `invalid_args`: xếp `internal`.
* Test host bị bỏ rơi khi test lỗi giữa chừng (một host chạy hơn một ngày): bảo vệ `Drop` dừng host và con của nó; dọn thư mục tạm `ikh-*`, `ikp-*`, `ikl-*` của test.
  Kiểm (cái nào làm được):
* Đăng ký systemd thật trên runner Linux (test `real_registration`) và Windows Run key thật (đã có test trong CI); ghi kết quả.
* Kịch bản app thật: giao ticket trong giao diện thì có Task kèm `legacy` (Linux + Windows + macOS khi có).
* Hộp thoại thoát tự hiện trong app Dev (quan sát 2026-12-03, chưa giải thích): tìm nguyên nhân.
* QA độc lập lần hai (`les-qa`) trên bản đã commit.

## Không làm

Khởi động lại máy thật, đăng xuất/đăng nhập (người dùng không cho động đến tài khoản Claude), máy Windows thật (không có).

## Tiêu chí nghiệm thu

Mỗi mục sửa có test đỏ khi bỏ bản sửa; mỗi mục kiểm có kết quả ghi trong `docs/p1-agent-ops-spec.md` mục 16 (đã kiểm / chưa kiểm và lý do); CI ba hệ xanh.

# PLAN

1. Sửa và test từng mục mã (Rust), chạy clippy và test host.
2. Thêm test systemd và kịch bản giao ticket vào `real-app-e2e.yml` (chạy tay) và đọc kết quả.
3. Điều tra hộp thoại thoát tự hiện bằng cổng điều khiển Dev.
4. Sau khi commit: giao `les-qa` kiểm lại bản đã commit.
   **Rủi ro:** runner Linux có thể không có bus systemd người dùng; khi đó ghi rõ "không kiểm được trên CI".

## IKE-124: P1-QA3: e2e app thật trên macOS

**Cỡ:** L. Người dùng yêu cầu 2026-12-03: "làm macOS e2e luôn đi". tauri-driver không hỗ trợ macOS (không có driver WKWebView).

# SPEC

## Mục tiêu

Chạy `e2e-real` (11 kịch bản) trên macOS với app thật, như Linux và Windows.

## Quyết định đã chốt (hỏi người dùng 2026-12-03)

* Plugin **tauri-plugin-webdriver** (Choochmeque, MIT): nhúng máy chủ W3C WebDriver vào app, nghe `127.0.0.1:4445`, dùng WKWebView. Tự có trình khởi chạy: test bật và tắt app (cần cho kịch bản đóng và mở lại app).
* Linux và Windows giữ nguyên tauri-driver. Plugin chỉ dùng cho macOS.
* Chạy được trên máy của người dùng với `HOME` riêng trong thư mục tạm (không đụng dữ liệu app release hay Dev), rồi đưa lên CI (`real-app-e2e.yml`, chạy tay).

## Phạm vi

* Cargo: phụ thuộc tuỳ chọn sau feature `webdriver`; đăng ký plugin chỉ khi bật feature. **Không bao giờ có trong bản phát hành.**
* `capabilities`: quyền plugin cần (nếu có).
* `e2e-real/session.ts`: trên macOS bật app bằng tiến trình của test (cổng 4445, `HOME` riêng), nối `remote()` tới cổng đó, tắt app khi `closeApp`.
* `real-app-e2e.yml`: job macOS (build debug kèm feature, chạy mocha).

## Không làm

Đổi đường Linux và Windows; đưa plugin vào bản phát hành; chạy mỗi push.

## Tiêu chí nghiệm thu

11 kịch bản xanh trên macOS (máy người dùng với HOME tạm, rồi CI); kiểm bản phát hành không chứa plugin (không có cổng 4445, không có ký hiệu của plugin trong binary); dữ liệu app release và Dev của người dùng không đổi sau khi chạy.

# PLAN

1. Thêm phụ thuộc, feature, đăng ký plugin; build debug kèm feature.
2. `session.ts`: khởi chạy, nối, tắt; các bước đặc thù macOS (menu, phím).
3. Chạy cục bộ từng kịch bản với HOME tạm; sửa cho tới khi xanh.
4. Thêm job macOS vào workflow, chạy tay, đọc log.
5. Kiểm bản release không có plugin; ghi vào HANDOFF và spec.
   **Rủi ro:** plugin mới (v0.2); khác biệt WKWebView với WebKitGTK (xử lý sự kiện bàn phím, hộp thoại); cửa sổ chiếm focus trên máy người dùng trong lúc chạy cục bộ.

## IKE-125: CI: macOS vào matrix của real-app-e2e và nâng action lên Node 24

**Cỡ:** S. Người dùng hỏi 2026-12-03: macOS nằm ngoài matrix trong `real-app-e2e.yml` và tên khác (`test-macos` so với `test (ubuntu-latest)`), và chỉ vào các annotation của GitHub ("Node.js 20 is deprecated: actions/checkout@v4, actions/setup-node@v4").

# SPEC

## Hiện trạng và lý do

Job macOS được viết thành một job riêng vì bước build và chạy khác hai hệ kia (không có tauri-driver, build kèm feature `webdriver`, thư mục target riêng). Đó là lý do kỹ thuật, nhưng không buộc phải tách: tệp này đã dùng `if: runner.os == ...` cho các bước khác nhau của Linux và Windows. Tách riêng làm tên không đồng nhất và một bước sửa phải lặp ở hai nơi.
Các annotation: `actions/checkout@v4`, `actions/setup-node@v4` (và `upload-artifact@v4`) chạy trên Node 20, GitHub buộc chạy trên Node 24 và cảnh báo.

## Phạm vi

* `real-app-e2e.yml`: macOS vào matrix (`test (macos-latest)`), các bước riêng của macOS dùng `if: runner.os == 'macOS'`; bỏ job `test-macos`.
* Nâng `checkout`, `setup-node`, `upload-artifact` lên bản chạy trên Node 24 ở mọi workflow.

## Không làm

Đổi nội dung các bước kiểm (chỉ cách chúng được chọn theo hệ).

## Tiêu chí nghiệm thu

Chạy tay `real-app-e2e.yml`: ba job tên `test (ubuntu-latest)`, `test (windows-latest)`, `test (macos-latest)` xanh; CI chính xanh; không còn annotation Node 20.

# PLAN

1. Sửa workflow; kiểm cú pháp bằng prettier.
2. Chạy CI chính và `real-app-e2e.yml`, đọc annotation.
3. Đóng khi cả hai xanh và hết cảnh báo (nếu còn, ghi nguồn).

## IKE-126: Phát hành 0.0.10

**Cỡ:** S. Người dùng duyệt phát hành 0.0.10 ngày 2026-12-03 ("Phát hành 0.0.10 ngay").

# SPEC

## Nội dung

23 commit kể từ 0.0.9 (9714611): dọn P0 bước 1 đến 3 (host là cách duy nhất chạy terminal; host tự chạy khi đăng nhập, mặc định tắt), Phase 1 (Task và Execution do host sở hữu trong SQLite, chưa có giao diện), sửa hộp thoại thoát tiếng Anh, sửa mất chữ ở hộp thoại Đổi tên, vòng QA (review và QA độc lập, hai lượt), e2e app thật trên Linux, Windows, macOS.

## Quy trình

`scripts/release.sh`: nâng phiên bản ở 5 tệp, commit, push; macOS dựng tại máy này, Windows qua `windows-build.yml`; đăng lên `hakienit/ikeTerm-releases`. Phiên bản 0.0.N.

## Tiêu chí nghiệm thu

Bản phát hành có DMG, `ikeTerm.app.tar.gz` (+ chữ ký), bản cài đặt Windows và `latest.json` có đủ hai hệ; CI xanh ở commit phát hành; app release trên máy người dùng cập nhật được (người dùng tự bấm, không đụng app đang chạy).

## Chưa kiểm trước khi phát hành

Khởi động lại máy với host tự chạy khi đăng nhập; máy Windows thật (Run key); giao ticket trong giao diện app thật.

# PLAN

1. Nâng phiên bản (`package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `Cargo.lock`, `tauri.conf.json`); commit; push; CI xanh.
2. Chạy `scripts/release.sh` (nền).
3. Kiểm release đã đăng: tài sản, `latest.json`; không có plugin WebDriver trong binary phát hành.
4. Báo người dùng; HANDOFF.

## IKE-127: P2-W1: Hợp đồng RuntimeAdapter, mô hình mở rộng và adapter giả

**Cỡ:** M. **Phụ thuộc:** Phase 1 (v0.0.10).

# SPEC

## Mục tiêu

Trait `RuntimeAdapter`, `RunRequest`, `RunEvent`, `RunSink`, bộ đăng ký adapter, adapter giả, và `Execution` mở rộng.

## Quyết định đã chốt

Trait Rust trong host, đồng bộ; adapter giả cho test; hợp đồng không mang hình Claude (mục 2, 4).

## Phạm vi

`host/runtime/` (kiểu, trait, đăng ký, `fake`), migration 3 cộng thêm (`runtime`, `mode`, `runtime_session`, `cost_usd`, `turns`, `result`, `denied`), kiểu trong `host_proto`.

## Không làm

Lệnh giao thức, adapter Claude, giao diện.

## Tiêu chí nghiệm thu

Test hợp đồng trên adapter giả: đúng một `Finished` kể cả khi tiến trình chết bất thường; huỷ; bộ phân tích dung thứ; migration giữ dữ liệu Phase 1; DB mới hơn bị từ chối như cũ; clippy `-D warnings` sạch; CI 3 OS xanh.

# PLAN

1. Kiểu và trait; adapter giả (chạy lệnh cố định, phát sự kiện).
2. Migration 3 và kho.
3. Test hợp đồng.
   **Rủi ro:** thiết kế quá sát Claude; adapter giả là phép thử.

Đặc tả: `docs/p2-runtime-adapter-spec.md`. Nghiên cứu: `docs/p2-runtime-adapter-research.md`.

## IKE-128: P2-W2: Host chạy Execution qua adapter

**Cỡ:** M.

# SPEC

## Mục tiêu

`execution.start` nhận `runtime`, `mode`, `model`, `permissions`, `limits`, `resume`; host nối sự kiện adapter vào Execution và Task.

## Quyết định đã chốt

Thiếu `runtime` là `terminal` như Phase 1; `hello.runtimes` và `caps` thêm `runtime`; không đổi `PROTO` (mục 6).

## Phạm vi

Lệnh mở rộng, ánh xạ `RunEvent` → Execution/Task, huỷ, `lost` khi host khởi động lại, sự kiện `execution.state/usage/limit/tool_denied`, nhật ký không có prompt, đối số công cụ hay văn bản kết quả.

## Không làm

Adapter Claude, Desktop.

## Tiêu chí nghiệm thu

Test qua socket thật với adapter giả: thành công, thất bại, huỷ, hết hạn mức, host khởi động lại; host cũ và app cũ vẫn bắt tay; kết quả ≤ 16 KiB; clippy sạch; CI 3 OS xanh.

# PLAN

1. Mở rộng lệnh và kiểu.
2. Nối sự kiện; luật kết quả Task.
3. Test socket thật.
   **Rủi ro:** khoá và luồng (adapter gọi sink từ luồng riêng); theo bài học Phase 1 (khoá `starting`, hook).

Đặc tả: `docs/p2-runtime-adapter-spec.md`. Nghiên cứu: `docs/p2-runtime-adapter-research.md`.

## IKE-129: P2-W3: Adapter Claude Code headless

**Cỡ:** L.

# SPEC

## Mục tiêu

Chạy một Execution bằng `claude -p --output-format stream-json`, nhận sự kiện có cấu trúc.

## Quyết định đã chốt

Đăng nhập có sẵn, không `--bare`, không khoá API; quyền đặt trước theo Task; test Claude thật chỉ một test có tên, haiku (mục 2, 5.1).

## Phạm vi

Dựng lệnh và môi trường (`CLAUDE_CONFIG_DIR`, bỏ `ANTHROPIC_API_KEY`, `DISABLE_AUTOUPDATER=1`), bộ phân tích NDJSON dung thứ, ánh xạ `RunEvent`, huỷ (SIGINT, SIGTERM, giết cây; Windows job object), tiến trình con chết theo host, `resume`.

## Không làm

Giao diện, `--input-format stream-json`, SDK.

## Tiêu chí nghiệm thu

Test fixture (đầu ra thật của `claude` đã cài, ghi phiên bản) xanh trên 3 OS: thành công, `error_max_turns`, `permission_denials`, `rate_limit_event`, dòng lạ; test giết cây không để lại tiến trình; một lần chạy thật haiku bằng tay, kết quả ghi lại; xác nhận `--verbose` có bắt buộc.

# PLAN

1. Chạy `claude -p ... --output-format stream-json` một lần (haiku) để lấy fixture và xác nhận các \[U\].
2. Dựng lệnh, môi trường; bộ phân tích; ánh xạ.
3. Huỷ và giết cây theo OS.
4. Test fixture; test thật `ignore`.
   **Rủi ro:** lược đồ chỉ có tài liệu một phần; điều khoản (spec mục 2); tiến trình mồ côi khác nhau giữa ba OS.

Đặc tả: `docs/p2-runtime-adapter-spec.md`. Nghiên cứu: `docs/p2-runtime-adapter-research.md`.

## IKE-130: P2-W4: Adapter Claude Code interactive (TUI và hook)

**Cỡ:** L.

# SPEC

## Mục tiêu

Phiên TUI trong PTY của host với trạng thái có cấu trúc qua hook.

## Quyết định đã chốt

Hai chế độ (mục 2); hook qua `--settings` JSON; báo về host qua socket (mục 5.2).

## Phạm vi

JSON `--settings` với hook `PreToolUse`, `PermissionRequest`, `Notification`, `Stop`, `SessionEnd`; lệnh `iketerm --adapter-hook <execution> <event>`; lệnh socket `runtime.event` xác thực bằng token; ánh xạ sang `State` và `Finished`.

## Không làm

Thay `agentwatch` cho tab thường; duyệt quyền tương tác.

## Tiêu chí nghiệm thu

Test với hook giả qua socket thật xanh trên 3 OS; token sai bị từ chối; một phiên thật chạy tay, trạng thái đổi đúng; tab thường không đổi.

# PLAN

1. Lệnh `runtime.event` và xác thực.
2. `--adapter-hook` và JSON settings.
3. Ánh xạ; test.
   **Rủi ro:** hook bị người dùng tắt hay settings đè; một tiến trình khác giả sự kiện (cùng giới hạn tin cậy với socket).

Đặc tả: `docs/p2-runtime-adapter-spec.md`. Nghiên cứu: `docs/p2-runtime-adapter-research.md`.

## IKE-131: P2-W5: Desktop nối adapter

**Cỡ:** M.

# SPEC

## Mục tiêu

Lệnh Tauri và kiểu cho `execution.start` mới, `runtime_list`, chuyển sự kiện mới đến trang, bật theo cap.

## Phạm vi

`pty_host.rs`, `src/lib/tasks.ts`; host cũ không có cap `runtime` thì báo lý do rõ, không gửi lệnh.

## Không làm

Giao diện.

## Tiêu chí nghiệm thu

Test link với host có và không có cap; `tsc`, prettier (đọc exit code), `npm run check` sạch; CI 3 OS xanh.

# PLAN

1. Lệnh và kiểu.
2. Sự kiện.
3. Test link.
   **Rủi ro:** host 0.0.10 cùng PROTO không có cap mới: gating như Phase 1.

Đặc tả: `docs/p2-runtime-adapter-spec.md`. Nghiên cứu: `docs/p2-runtime-adapter-research.md`.

## IKE-132: P2-W6: Kiểm thật và tài liệu Phase 2

**Cỡ:** S.

# SPEC

## Mục tiêu

Xác nhận Phase 2 trên app thật và tài liệu khớp mã.

## Phạm vi

Kịch bản `e2e-real` với adapter giả (không cần Claude) trên Linux, Windows, macOS; HANDOFF và spec.

## Tiêu chí nghiệm thu

`real-app-e2e.yml` xanh 3 OS; HANDOFF và spec khớp.

# PLAN

1. Kịch bản e2e-real.
2. Chạy tay workflow.
3. Cập nhật tài liệu.

Đặc tả: `docs/p2-runtime-adapter-spec.md`. Nghiên cứu: `docs/p2-runtime-adapter-research.md`.

## IKE-133: P2-QA: Vòng QA một lần cuối Phase 2

**Cỡ:** M. Chạy một lần cuối Phase 2, trước khi hỏi phát hành (quy tắc đã chốt).

# SPEC

## Mục tiêu

Một vòng QA độc lập cho toàn bộ Phase 2.

## Phạm vi

`les-qa` và `les-review` trên bản đã commit; kiểm tay app Dev (adapter giả; adapter Claude headless và interactive với đúng một test thật có tên, haiku, tài khoản hệ thống); `real-app-e2e.yml` chạy tay trên 3 OS; tuân thủ điều khoản được ghi lại.

## Không làm

Đăng nhập lại tài khoản Claude, chạy Claude thật trong CI.

## Tiêu chí nghiệm thu

Báo cáo từng mục: đã kiểm hay chưa, cách kiểm, kết quả; lỗi nặng đã sửa hoặc có ticket.

# PLAN

1. Sau W6: `les-qa` và `les-review` song song.
2. Kiểm tay và test thật có tên.
3. Sửa, báo cáo, đóng ticket kèm phần chưa kiểm.

Đặc tả: `docs/p2-runtime-adapter-spec.md`. Nghiên cứu: `docs/p2-runtime-adapter-research.md`.

## IKE-134: Phát hành 0.0.11

SPEC (user said "Phát hành 0.0.11 ngay", 2026-12-04): publish v0.0.11 with scripts/release.sh (macOS built here, Windows by windows-build on the pushed commit). Content: Phase 2 (Runtime Adapter, IKE-102..133), no UI for runtime runs yet.

PLAN: bump version in package.json, package-lock.json, src-tauri/Cargo.toml, Cargo.lock, tauri.conf.json; HANDOFF line; commit and push; wait for CI; run scripts/release.sh; check the release assets and latest.json; close.

## IKE-135: P3-W1: Hợp đồng giao việc (grant, cổng, quyết định của người dùng)

**Cỡ:** M. **Phụ thuộc:** Phase 2 (v0.0.11).

# SPEC

## Mục tiêu

`grant` (mức trần quyền, giới hạn, phạm vi, cổng) trên Task, hợp thành với quyền của Execution; bảng cổng; `gate.list`, `gate.decide` chỉ từ máy khách Desktop.

## Chưa hỏi spec của gói (hỏi khi bắt đầu).

Đặc tả: `docs/p3-orchestrator-spec.md`.

## IKE-136: P3-W2: Kế hoạch do agent đề xuất

**Cỡ:** M.

# SPEC

## Mục tiêu

Kiểu và JSON Schema của kế hoạch, kiểm tra (vòng, trùng, vượt grant), dựng yêu cầu cho người đề xuất, adapter giả trả kế hoạch, một lần chạy `--json-schema` thật có tên.

## Chưa hỏi spec của gói.

Đặc tả: `docs/p3-orchestrator-spec.md`.

## IKE-137: P3-W3: Orchestrator lõi

**Cỡ:** L.

# SPEC

## Mục tiêu

Máy trạng thái kế hoạch, bộ lập lịch (phụ thuộc, đồng thời), cổng, huỷ, `lost`, placement local.

## Chưa hỏi spec của gói.

Đặc tả: `docs/p3-orchestrator-spec.md`.

## IKE-138: P3-W4: Desktop nối orchestrator

**Cỡ:** M.

# SPEC

## Mục tiêu

Lệnh Tauri và kiểu `plan_*`, `gate_*`, bật theo cap, `Placement`; không có giao diện.

## Chưa hỏi spec của gói.

Đặc tả: `docs/p3-orchestrator-spec.md`.

## IKE-139: P3-W5: Kiểm thật và tài liệu Phase 3

**Cỡ:** S.

# SPEC

## Mục tiêu

Kịch bản `e2e-real` với adapter giả trên ba hệ; HANDOFF, README, spec.

## Chưa hỏi spec của gói.

Đặc tả: `docs/p3-orchestrator-spec.md`.

## IKE-140: P3-QA: Vòng QA một lần cuối Phase 3

**Cỡ:** M. Chạy một lần cuối Phase 3, trước khi hỏi phát hành.

# SPEC

Review và security độc lập, kiểm tay, một test Claude thật có tên (haiku). Báo cáo đã kiểm và chưa kiểm vào spec.

Đặc tả: `docs/p3-orchestrator-spec.md`.

## IKE-142: P3 W6: a step receives the results of the steps it depends on

Found by the real whole-plan test in QA (IKE-140): a step runs as a Task with its own prompt and nothing passes the result of an earlier step to a step that depends on it. In one haiku run the second step re-read the file and was right; in another it stopped and said its input was missing. Scope is being agreed with the user (spec questions first); no code before that.

## IKE-143: Phase 4: Workflow Platform (standard schema, own engine)

Product Goal v2.0, phase 4 (docs/product-goal-v2-discovery.md section 5): a standard workflow schema and an engine of ikeTerm own, merged with the framework model the Desktop has today (roles, stages, gates), running on the host with the Phase 3 Plans, Tasks, Grants and Gates. Split into packages after the spec is agreed with the user (docs/p4-workflow-spec.md).

## IKE-144: P4 W0: what the Desktop workflows are today, and the spec of Phase 4

Read what exists (framework.ts, stageScript.ts, gates.ts, jobs.ts, the host Plans and Gates), write docs/p4-workflow-spec.md with the packages, and agree the decisions with the user before any code. Closes when the spec is written and the packages have tickets.

## IKE-145: P4 W1: workflow schema v2 and its store on the host

Schema v2 (stages, steps by role, fix loop, gate), tables on the host (migration 8), validation, workflow.\* and role.\* commands, import from the Framework, JSON export and import. Spec: docs/p4-workflow-spec.md section 4. Details are agreed with the user before the work starts.

## IKE-146: P4 W2: workflow engine core

WorkflowRun, sequence and parallel stages, steps as Tasks and headless Executions with --json-schema, {{task}} {{ticket}} {{prev}}, the role prompt. Spec: docs/p4-workflow-spec.md section 4. Details are agreed with the user before the work starts.

## IKE-147: P4 W3: fix loop, stage gates, manual stages, trace

Fix loop through the fixer, stage gate as a Gate decided by the Desktop, manual stages, trace and stage result. Spec: docs/p4-workflow-spec.md section 4. Details are agreed with the user before the work starts.

## IKE-148: P4 W4: role bindings and the Desktop link

Bind a role to a repo agent (--agent), Tauri commands and TS types, import of the existing Framework. Spec: docs/p4-workflow-spec.md section 4. Details are agreed with the user before the work starts.

## IKE-149: P4 W5: real-app e2e and docs

e2e-real scenarios with the fake adapter on three systems, HANDOFF, README, spec. Spec: docs/p4-workflow-spec.md section 4. Details are agreed with the user before the work starts.

## IKE-150: P4 QA: independent review, security review, one real Claude workflow

One QA round at the end of the phase. Spec: docs/p4-workflow-spec.md section 4. Details are agreed with the user before the work starts.

## IKE-151: Quyền của bước workflow chạy từ Desktop (mặc định chỉ đọc)

**Cỡ:** M. Tìm ra ở QA Phase 4 (IKE-150, báo cáo review), chưa kiểm bằng Claude thật: Desktop không gửi quyền khi chạy workflow nên các bước chạy `--permission-mode default`.

# SPEC

## Vấn đề

`wfrun_start` từ Desktop (`src/lib/useWorkflowRuns.ts`, `RunStartOptions` trong `src/lib/workflows.ts`) không mang `permissions`, `limits` hay `grant`. Bước chạy với quyền mặc định của Claude: đọc được; sửa tệp và Bash bị từ chối khi cài đặt của người dùng không cho phép. Fixer được dặn "Fix them in the working folder" (`steprun::fix_text`) nên có thể không sửa được; spec W2 hứa bước workflow "sửa được". Hôm nay vòng sửa chỉ dùng tốt khi cài đặt của người dùng đã cho phép sửa.

## Cần quyết định (hỏi người dùng trước khi làm)

1. Quyền chọn ở đâu: hộp thoại Chạy quy trình (mỗi lần), mặc định theo repo, hay theo vai (role).
2. Mức quyền: chỉ đọc / sửa tệp (`acceptEdits` kèm danh sách cho phép) / khác. `bypassPermissions` bị host từ chối, giữ nguyên.
3. Có gửi Grant (trần quyền của cả lần chạy, kèm cổng `after_result`) hay chỉ `permissions` và `limits` của từng bước.
4. Giới hạn (lượt, ngân sách, giây) và model cho cả lần chạy.

## Liên quan, nên xử lý cùng

* Cổng `after_result` của Grant chưa giữ fixer và các bước sau trong cùng chặng; quyết định ở vòng trước không còn tác dụng ở vòng sau (review M2). Chỉ đạt được khi có Grant, nên phải sửa trước khi Desktop gửi Grant.
* Cổng `after_result` bị từ chối thì chặng sau `failed` thay vì `skipped` như spec.
* `effort` của role chưa tới bước (`RunRequest` chưa có trường này).

## Tiêu chí nghiệm thu (đề xuất, chốt sau khi có quyết định)

Một bước và một fixer chạy được với mức quyền đã chọn, có test đơn vị với adapter giả và một test Claude thật có tên (haiku) cho fixer sửa một tệp trong thư mục thử; hộp thoại có sandbox preview và được duyệt trước khi build; e2e (giả) và `e2e-real` xanh trên ba hệ.

# PLAN

1. Hỏi người dùng các quyết định trên.
2. Sandbox preview cho hộp thoại, duyệt.
3. Host: sửa cổng `after_result` trong chặng nếu có Grant; `effort` nếu chọn làm.
4. Desktop: gửi quyền, hiện trong hộp thoại và chi tiết lần chạy.
5. Test, QA một lần, CI ba hệ xanh rồi đóng.

## IKE-152: Effort của role chưa được gửi cho Claude khi chạy workflow

Problem: a role in the Framework has an `effort` (low, medium, high, xhigh, max). The Desktop sends it to the host with the role (`hostImport`), and the host stores and validates it (`host/workflow.rs`, a word, never a flag). But the run never uses it: `RunRequest` has no `effort` field and the Claude adapter (`host/runtime/claude.rs`) adds no `--effort` flag. So a role's effort setting in the Framework picker has no effect on a workflow run. A role's `model` already works (engine sets `start.model = role.model` when the run has no model and no agent is bound).

Found in the QA of Phase 4 (see "QA của Phase 4" in docs/p4-workflow-spec.md, open items).

PLAN

1. Check what the installed `claude` takes: the flag name and values for effort (`claude --help`, one real haiku run), and whether it applies under `-p` with `--setting-sources user`.
2. Ask the user for the spec: which wins when both exist (role effort vs a value in the Run dialog), and whether the dialog gets an effort field. Draft any UI change in docs/ui-sandbox/ first.
3. Host: add `effort` to `RunRequest`, validate it as a plain word like `model`, pass `--effort` in the Claude adapter, set it from the role in `launch_task` (same rule as the model: only when no repo agent is bound, a bound agent keeps its own). Other adapters ignore it.
4. Tests: adapter args unit test, engine test with the fake adapter that the step request carries the role effort, one named real-Claude haiku test.
5. One QA round, CI green on 3 systems, then close.

Acceptance: a step of a role with effort X runs `claude --effort X`; a role with none sends no flag; an invalid value is refused by the host; a bound repo agent keeps its own effort.

Out of scope: Grant, the permissions of steps (done in IKE-151).

## IKE-153: Chi tiết lần chạy chưa hiện quyền, giới hạn, model và effort của các bước

Problem: the Run workflow dialog now sets the permissions, limits, model and effort of the steps (IKE-151, IKE-152), but the run detail shows none of it. After the run starts, the user cannot see which level it was given (read only, allow file edits, allow commands + which commands), the turn and time limits, the model or the effort. The reason: the host keeps these only in memory (`RunCtx` in `host/tasks/engine.rs`); `WorkflowRun` (`host_proto/workflow.rs`) and `wf_runs` in `host.db` have no field for them, so a run that is read again later (or after the host restarted) cannot say how it ran. This matters most when a run fails with a permission refusal: the user wants to see the level the steps had.

Found in IKE-151 and IKE-152 (listed as "not built" in both closing comments and in docs/p4-workflow-spec.md).

PLAN

1. Ask the user for the spec: what to show (level only, or the exact allow/deny lists, limits, model, effort); where (header of the run detail, next to the state and the ticket); whether runs started before this change show nothing or "not recorded".
2. Sandbox preview of the run detail with the new lines in docs/ui-sandbox/, user approves.
3. Host: a new migration (12) adds one column on `wf_runs` holding the settings as JSON (permissions, limits, model, effort; never env, account or the Grant), written once in `wfrun_create`; `WorkflowRun` gets an optional `settings` field (absent on old runs). Check that a list/push can leave it out like stages if it is large. Keep it small and free of secrets.
4. Desktop: `WorkflowRun` type, a pure helper that turns the stored permissions back into the level name (the reverse of `settingsArgs`; anything else is shown as "custom"), the run detail lines, English strings.
5. Tests: store test (round trip, old run without settings), engine test (the run reports the settings it was started with), helper check (each level, custom), e2e (mock) of the detail; one QA round; CI green on 3 systems; then close.

Acceptance: the detail of a run started from the dialog shows the level, the limits, the model and the effort it ran with, also after the host restarted; an older run shows that nothing was recorded; no env value, account or token is stored or shown.

Out of scope: changing the settings of a run that already started; showing a Grant; the `after_result` gate issues.

## IKE-154: Lần chạy workflow không có trần số lượng và không được dọn trong host.db

Problem: nothing removes workflow runs from `host.db`. Only the event log files are pruned (`host/eventlog.rs`: 30 days, 200 MiB). Every `wfrun.start` adds a `wf_runs` row with a copy of the workflow and its roles (`snapshot`, up to 1 MiB), stage and step rows, a root Task, one Task per (stage, step, round) with its Executions (result up to 16 KiB each) and any gates. A user who runs workflows daily grows `host.db` without a limit, and `wfrun.list` reads the newest 200 anyway, so old runs cost disk and are never shown.

Found in the QA of Phase 4 (see "QA của Phase 4" in docs/p4-workflow-spec.md, open items: "no cap on runs, about 1 MiB of workflow copy per run in host.db").

PLAN

1. Ask the user for the spec: what is removed (a whole old ended run with its Tasks, Executions and gates, or only its workflow copy), the limit (age, count, or both), when it happens (at host start and once a day like the event log), and whether the Desktop gets a way to delete a run by hand.
2. Measure: size of `host.db` after N runs with the seed Framework, to choose numbers from data.
3. Host: a prune step in the store, in one transaction, that never touches a run that is `running` or has a pending gate, and keeps the Task rows another feature reads (check what reads Tasks of old runs: plan, gates, the Agents board).
4. Tests: store test (old ended run goes with its children, running and gated runs stay, newest N stay), migration/old data test, engine test that a prune during a running run leaves it whole.
5. Desktop only if the spec asks for it (a delete button): a design-system component, sandbox page first.
6. One QA round, push when local checks are green, CI green on 3 systems, then close.

Acceptance: ended runs older than the limit are gone with everything that belongs only to them; a running run, a run waiting on a gate and the newest runs are never removed; the pruning is logged by count, with no run content.

Out of scope: the event log (already pruned); `{{prev}}` after a manual stage; Grant issues.

## IKE-155: P5 W0: remote host today, and the spec of Phase 5

Phase 5 (Remote host), package W0.

What exists (checked in the code and docs): the host listens on a local Unix socket (macOS, Linux) or a named pipe (Windows), `0600` / ACL of the current user, with a 16-byte token in `host.json`; the first command must be `hello` with the token; no TCP port is opened (docs/p0-host-spec.md sections 5.1 and 11). `Placement` is `{ host, cwd }` and Phase 3 accepts only `host: "local"` (docs/p3-orchestrator-spec.md): the field is there so Phase 5 adds remote hosts without changing the shape. Gates and plans are decided only by a client that says it is `desktop`.

Goal: write docs/p5-remote-host-spec.md with the packages, and agree the decisions with the user before any code. Closes when the spec is written and the packages have tickets.

Decisions to agree: transport (SSH tunnel or stdio proxy over SSH, or a TCP + TLS listener in the host), who installs the host binary on the remote machine, what a remote host runs (headless agent runs and workflows only, or terminals too), how the Desktop lists and picks a host, how a remote connection proves it is the Desktop, security rules (no secrets over the wire, token handling, what a remote host may touch), and the three-OS test plan.

Out of scope: bots, API and webhooks (Phase 7), the SDK (Phase 6).

## IKE-156: P5 W1: standalone iketerm-host (no Tauri) with run, proxy and version

A separate `bin` target that links the host library but not Tauri, so a server with no GUI libraries can run it. Subcommands: `run` (as `--host` today), `proxy` (reads host.json on that machine, connects to the local socket, sends the token there, copies bytes between stdio and the socket; starts the host if it is not running), `version`. Artifacts for macOS, Linux, Windows from CI. Measure first how much of `src-tauri/src/host` depends on the app crate; if large, split this package in two. See docs/p5-remote-host-spec.md 4.1.

## IKE-157: P5 W2: SSH transport in the Desktop

A `Transport` with two kinds: local (as today) and SSH (child process `ssh -T -o BatchMode=yes -o ServerAliveInterval=15 ... iketerm-host proxy`). `hello` with the proto/version check and a clear message when it does not match; loss and reconnect with back-off and a resync from `task.list`; a `sshCommand` setting so tests replace ssh with a loop-back script. Strict host-key checking, never `no`. See 4.2 and 4.6.

## IKE-158: P5 W3: host list in Settings

Settings section Host: add (name, user@machine, port, key path, host binary path), test the connection, delete. Stored in the Desktop config; no password and no private key stored. Decide how the first-connection host-key confirmation works (BatchMode fails the first time). Design-system components, sandbox page first. See 4.3.

## IKE-159: P5 W4a: several hosts in the Desktop core (hostId in commands and pushes, Placement.host)

W4a (core, Rust). `HostLink` keeps several connections: the local host and each remote host (through `Remote`, W2). Every Task, workflow, gate, plan and role command takes an optional `hostId` (none: this machine); every push (`task-event`, `host-lost`, `host-stopping`) carries `hostId`. Loss and return are told per host (`host-lost`, `host-back`), and a reconnect resyncs from `task.list` and the event log. `Placement.host` accepts a host id. Env, account and Grant paths of this machine never go to a remote host. Tested with the loop-back host (`sshCommand`), no UI. See 4.3, 4.4.

User decisions (2026-12-05): W4 split in two; the page keys everything by (hostId, id), no id prefix trick. W4b (host picker, host labels, composite keys in the page) is the next ticket.

## IKE-160: P5 W5: security and policy for remote hosts

`env`, `envRemove` and `account` are not sent to a remote host; the Framework is imported per host the first time the host is chosen; the Desktop log holds hostId and a filtered ssh error, never the full ssh command; spec text on the self-declared `desktop` name over SSH. See 4.5.

## IKE-161: P5 W6: three-OS tests, docs and HANDOFF

`e2e-real` with a loop-back host (ssh replaced by a script that runs `iketerm-host proxy` here), unit tests for proxy and transport on macOS, Linux and Windows, README and HANDOFF. See 4.6.

## IKE-162: P5 QA: independent review, security review, one real ssh and one real Claude run

One QA round at the end of the phase: two independent reviews of the whole Phase 5 diff, a security review, one real `ssh localhost` connection by hand (macOS or Linux), one real Claude run through the loop-back host. The closing comment lists what is not verified (Windows OpenSSH server on a real machine).

## IKE-163: P5 W4b: host picker, host labels and (hostId, id) keys in the page

W4b (page). The host picker in the Run workflow dialog and the new Task dialog (default: this machine; a remote host's cwd is typed, not picked). A host label on every row of Agents and Workflow runs. The page keys Tasks, runs, gates and plans by (hostId, id), never by id alone. Per-host lost and back banners. Depends on W4a. See 4.3, 4.4.

User decision (2026-12-05): composite key (hostId, id) in the page.

## IKE-164: P5 follow-up: test gaps and small leftovers from the QA

Follow-up to the P5 QA (IKE-162), the parts it listed as not covered or left as is.

Tests: (1) the ssh child is ended when the client is dropped, without a host shutdown helping; (2) Remote stopped during connect() says nothing and leaves no ssh; (3) edit/delete of a host stops its connection (HostLink level); (4) e2e: editing a host connects again, a gate decision on a remote host goes to that host's id.
Small fixes: remote folder kept per host in the Run dialog; a HelloOk that fails to parse ends the reader; the copy-paste ssh line quotes for the platform (or the identity path is limited to safe characters).
Out of scope: Windows OpenSSH Server on a real machine, updater, installer (need a real machine).

## IKE-165: Workflow: a note on a manual stage reaches {{prev}}

Manual stage 'Đã xong' gets an optional note (max 4 KiB, text only). It is stored on the stage and goes into {{prev}} of the next stage as data (not an instruction), like a step's result. Empty note: '(no result)' as before. Spec p4-workflow-spec.md updated.

## IKE-166: Workflow runs: permission level, model and steps done on each run row

Left list of Quy trình: each row shows the permission level (Chỉ đọc / Cho sửa tệp / Cho chạy lệnh), the model when set, and stages done / total. Runs from before the host kept settings show nothing extra.

## IKE-167: Gate: Grant-only gate issues from Phase 4 leftovers

Find the exact leftover in HANDOFF / p4 spec, write what it is, fix or record. Starts with reading.

## IKE-168: Task board A: Task view (read-only) for this machine and remote hosts

Decided with the user 2026-12-06. New sixth view 'Task' in Agents > Cách xem next to Quy trình, with a host picker (Máy này + remote hosts) at its head. A = list of Tasks of the chosen host with state, their executions and results (read-only), live from task-event (hostId). Tasks keyed by (hostId, id). B (IKE-169) = create Task (title, prompt, folder; headless now, read-only default, same three permission levels) + run + cancel. C (IKE-170) = decide gates, propose/decide Plan. No env/account to a remote host. Note: the Agents board had no host Task UI before this; 'Việc' there is Claude's background tasks.

## IKE-169: Task board B: create a Task, run it headless, cancel

After IKE-168. Dialog: title, prompt, folder (typed on a remote host); runs headless at once; read-only default with the same three permission levels as Run workflow; optional model; no Grant. Run and cancel buttons on a Task. hostId on every call; no env/account to a remote host.

## IKE-170: Task board C: decide gates and propose/decide Plans

After IKE-169. Gate decision (approve/reject) and plan_propose / plan_decide from the Task view, on the host the Task belongs to.

## IKE-171: e2e-real: the Task view on a remote host in the real app

Decided with the user 2026-12-06: one real-app case for the Task view on the loop-back remote host (e2e-real/remote.spec.ts, three OS). Tasks made and run through IPC with the fake runtime (no real Claude); the screen: Agents > Task, host picked, the remote Task and its run's result shown, Hủy on a running Task cancels it, this machine's list holds none of them.

## IKE-172: Release iketerm-host for macOS, Linux and Windows with each release

Decided 2026-12-06. scripts/release.sh takes the iketerm-host builds of the ci run of the release commit (job host-binary, artifacts iketerm-host-<OS>) and publishes them in hakienit/ikeTerm-releases as iketerm-host-macos-aarch64, iketerm-host-linux-x86_64, iketerm-host-windows-x86_64.exe. README points there instead of the 14-day CI artifacts.

## IKE-173: This machine's host reconnects by itself

Decided 2026-12-06. A remote host reconnects with backoff already; when this machine's host dies the page still needs Khôi phục. Start it again and reconnect with backoff, the banner says so, Khôi phục stays as a manual way.

## IKE-174: task-event pushes carry no trace to every watcher

Decided 2026-12-06. A wfrun push carries the run's trace (text an agent wrote) to every client of the host. Send ids and states only; the page reads trace with wfrun_get.

## IKE-175: Approving a Plan chooses the folder its steps run in

Decided 2026-12-06. The approve dialog gets a folder field (placement.cwd; this machine: repos, remote host: typed); empty keeps the Task's folder.

## IKE-176: P6 G1: extension manifest, install from a folder or git, permission review, workflows and roles

See docs/p6-extensions-spec.md section 6.

* The manifest is iketerm-extension.json (schema 1). It declares contributes.workflows (WorkflowBundle files) and permissions: level, commands, network, env.
* Desktop reads a folder, or a shallow git clone, and shows the permission review. After approval it sends extension.install to the chosen host.
* The host keeps an extensions table. Workflows and roles carry `extension: <id>`, and the user cannot edit them.
* extension.list and extension.remove. Installing the same id again is an update: wider permissions need approval again.
* wfrun.start refuses permissions that go beyond the approved ones. The Run dialog limits its choices to them.

Tests: Rust (manifest parsing, the permission comparison, wfrun.start refusing, remove), a TS check, e2e (install, review, update with wider permissions, remove).

## IKE-177: P6 G2: MCP servers of an extension (HTTP/SSE, per-step --mcp-config) and installed Claude plugins as a source

See docs/p6-extensions-spec.md section 7.

* The manifest gains contributes.mcp: name, type http or sse, an https url whose host is in [permissions.network](<http://permissions.network>), and headers that only reference ${VAR} where VAR is in permissions.env.
* A step of an extension workflow whose role lists a server in role.mcp runs with --mcp-config <json> and --strict-mcp-config. Other steps and other workflows are unchanged.
* Source: installed Claude plugins of the active account that have iketerm-extension.json. They are listed in the Extensions tab and installed through the same review. The source is recorded as plugin:<id>.

Tests: Rust (the manifest mcp checks, step args), e2e (the review shows the MCP servers, install from a plugin).

## IKE-178: Extensions, G3: WASM reactions to workflow run events (wasmtime)

An extension may ship a WASM module that the host runs in wasmtime when a run of a workflow starts, finishes, fails, finishes a step, or waits at a gate. Within the approved permissions, the module may: call the network (only the domains in network), write lines to the run's log, create a task or start a workflow, and read or write files at the approved level. Memory and time are capped per call.

## IKE-179: Extensions, G4: declarative panels (JSON)

An extension declares panels in JSON. A panel shows in the run detail of its workflows and as its own tab in Agents. The extension's WASM gives the content (table, list, text, buttons that call back into WASM). Nothing the extension sends runs as code in the Desktop.

## IKE-180: Extensions: a sample extension in Rust built for wasm32

A sample extension under examples/ (manifest, workflow, Rust module built for wasm32-unknown-unknown) that reacts, calls the host and draws a panel; a test installs and runs it, so a real toolchain's module is checked, not only hand-written WAT.

## IKE-181: Extensions: finish P6 (remote hosts in the Extensions view, panels drawn again when a run changes, an hourly cap on tasks)

The Extensions view of Agents shows the panels of remote hosts too; a run panel is drawn again when its run changes state; a reaction makes at most a fixed number of tasks an hour, like runs.

## IKE-182: P7, A1: the host's local HTTP API with scoped tokens and a queue of requests

docs/p7-api-spec.md sections 2-5: tokens (hashed) with scopes read, task, run; an HTTP server on 127.0.0.1 only when a token exists; Origin and Host checks; read endpoints; task and run requests queued as pending until the Desktop approves; Desktop commands api.token\_\* and api.request\_\*; the event log.

## IKE-183: P7, A2: the Desktop side of the API: tokens, the request queue, notifications, approval

Settings › Integrations › API to create (shown once), list and revoke tokens; a queue of requests in the Task view with approve and reject; a system notification when one comes; approving a run opens the Run dialog filled in.

## IKE-184: P7 B1: in-app bot: Claude answers from a snapshot of the host and proposes tasks and runs, approved in the chat (Agents › Bot)

Spec: docs/p7-bot-spec.md. One `claude -p` call per message (haiku by default), no tools, no MCP, no settings, no session file, JSON schema answer {reply, actions}. The Desktop validates each action (folder is an opened repo, workflow exists, sizes). A task card makes a Task (not started); a run card opens the Run workflow dialog with the request fixed. Conversation in memory only.

## IKE-185: P7 B2: the bot in a floating panel opened by a shortcut, sharing the conversation with Agents › Bot

Spec: docs/p7-bot-spec.md. Same component and state as B1, drawn in a dialog from any screen.

## IKE-186: P7 C1: phone bot on Discord: the host polls DMs by REST, pairs one account, answers in text

Spec: docs/p7-phone-bot-spec.md sections 3 to 5. The Discord channel over REST, run by the host (both builds): pairing by a code shown in the app and typed to the bot in a DM (not sent over Discord), answers in text only, Settings for token, on, pair, revoke. The shared proposal checks with bot.ts move to C2, when the phone bot starts proposing work.

## IKE-187: P7 C2: phone bot: proposals kept in the host, approved by a one-time code, with a run profile and a folder allow-list

Spec: docs/p7-phone-bot-spec.md section 6. Reuses api_requests.

## IKE-188: P7 C3: phone bot: voice messages transcribed by a local whisper.cpp

Spec: docs/p7-phone-bot-spec.md section 7 (Thiết kế C3). The user decided on 2026-12-06 to add the pure-Rust crate `opus-pure` (=0.2.6, no dependencies, BSD-3) for decoding Opus, with the machine's ffmpeg as a fallback. The model is the user's own.

## IKE-189: P7 C4: phone bot: Approve and Reject buttons through the Gateway

Spec: docs/p7-phone-bot-spec.md section 6 (Thiết kế C4). The user chose the websocket crate `tungstenite` (decided 2026-12-07).

## IKE-190: Flaky tests: Plan test on Ubuntu (c6dadcd) and the engine test steps_that_are_going_are_left_to_end on Windows (3b0444c)

an_approved_plan_runs_its_steps_after_the_steps_they_wait_for_and_ends_done failed once on ubuntu in CI run 47623916504; steps_that_are_going_are_left_to_end_before_the_run_is_failed failed once on windows in run 47629498816 (left (Running, Skipped), right (Running, Running)). Both pass on re-run. Find the race.

## IKE-191: P7 D1: phone web page: a second host port, pairing a phone by a code, chat and read-only views

Spec: docs/p7-phone-web-spec.md sections 2 to 5. Needs the channel-neutral bot core extracted first. After C2 (IKE-187).

## IKE-192: P7 D2: phone web page: approve proposals and gates by a button and a PIN, over the loopback port only

Spec: docs/p7-phone-web-spec.md section 5. After C2 and D1. Approving from the phone widens who decides gates, so it needs the user's PIN and records the device name.

## IKE-193: P7 D3: phone web page: install as an app and the Tailscale guide

Spec: docs/p7-phone-web-spec.md sections 1 and 6. Manifest, icon, service worker when served over HTTPS, and the Tailscale steps in Settings.

## IKE-194: Goal cốt lõi: lần chạy do extension bắt đầu ghi đúng người quyết định

Hiện nay `reaction_run` gọi `wfrun_start(&a, CLIENT_DESKTOP)`, nên `decided_by` ghi `desktop` dù không người nào bấm. Điều này trái với điều 4 của goal: lời duyệt là lời của người dùng.

Việc cần làm:

* Ghi `decided_by` là `extension:<id>`, qua `wfrun_start_by`.
* Thêm một test.

Nguồn: `docs/product-goal-v2.1.md`, duyệt ngày 2026-12-06.

## IKE-195: Goal cốt lõi: danh tính `desktop` là tự khai

Mọi tiến trình của người dùng nối được vào socket của host đều có thể khai `hello` là `desktop` (spec P3, dòng 77). Gate và lệnh ghi đều tin vào lời khai này.

Việc cần làm:

* Viết spec cho một cách chứng minh danh tính, ví dụ một bí mật trong Keychain mà chỉ Desktop đọc được.
* Hỏi người dùng trước khi làm.

Nguồn: `docs/product-goal-v2.1.md`, duyệt ngày 2026-12-06.

## IKE-196: Goal cốt lõi: test `--json-schema` qua `claude.cmd` giả trên CI Windows

Plan và bot truyền schema JSON (có dấu ngoặc kép) làm tham số. Trên Windows, khi máy không có `claude.exe`, lệnh đi qua `claude.cmd`. Rust có thể bọc hoặc từ chối một số tham số khi chạy file `.cmd`; điều này chưa kiểm.

Việc cần làm:

* Viết test: một `claude.cmd` giả in lại các tham số nó nhận.
* Kiểm schema tới nguyên vẹn.
* Test không cần đăng nhập.

Nguồn: `docs/product-goal-v2.1.md`, duyệt ngày 2026-12-06.

## IKE-197: P8: dòng thời gian của host, kèm chi phí mỗi lần chạy

Thêm một màn hình đọc `events.tail` (giao thức đã có lệnh này, UI chưa dùng). Màn hình hiện chi phí của mỗi lần chạy, lấy từ cột `cost_usd` (đã lưu, chưa hiện).

Việc này phục vụ điều 2 của goal. Spec sẽ hỏi trước khi làm.

Nguồn: `docs/product-goal-v2.1.md`, duyệt ngày 2026-12-06.

## IKE-198: P8: Monitor chạy trên host

Monitor (lịch, theo dõi tracker, tự giao issue) hiện chạy trong Desktop, nên dừng khi đóng app.

Việc cần làm:

* Chuyển Monitor sang host.
* Mỗi monitor hoặc trigger tự chọn một trong hai cách duyệt: đề xuất vào hàng chờ (mặc định), hoặc chạy theo một quy tắc đã duyệt sẵn. Quy tắc gồm workflow, thư mục, mức quyền và số lần mỗi giờ.
* Ghi `decided_by` là quy tắc đó.

Spec sẽ hỏi trước khi làm.

Nguồn: `docs/product-goal-v2.1.md`, duyệt ngày 2026-12-06.

## IKE-199: P8: xem diff trên Board rồi tạo PR

Từ một task xong trên Board, mở diff của worktree. Việc này dùng lại module Source Control. Sau khi người dùng xem, tạo PR cho task.

Spec sẽ hỏi trước khi làm.

Nguồn: `docs/product-goal-v2.1.md`, duyệt ngày 2026-12-06.

## IKE-200: P8: webhook vào

Host nhận sự kiện từ GitHub hoặc Linear. Mọi yêu cầu đi qua luật duyệt của Monitor trên host. Webhook ra đã có qua extension, nên được bỏ khỏi P7.

Đường mạng (mạng nhà, Tailscale hay Funnel) sẽ hỏi khi viết spec.

Nguồn: `docs/product-goal-v2.1.md`, duyệt ngày 2026-12-06.

## IKE-201: P7 D: the phone page's home-network port follows the machine's address

Part of Phase 7, D (docs/p7-phone-web-spec.md). The user decided on 2026-12-06 that the home-network port of the phone page follows the machine's current address.

Today the host looks up that address only once. Because of that:

* At login, before WiFi is up, the port does not open until the switch is turned off and on again.
* After the network changes, the listener and the address shown in Settings are the old ones.

Scope:

* The host checks the address every 5 s. If the address changed, the old listener closes and a new one opens on the new address. If there is no address, the listener closes. The main port, the queue and the conversations are not touched.
* A home-network error goes in its own slot and is cleared once the listener opens.
* The Settings warning and description say that the page follows the machine onto any private network it joins, over plain http. A new address is a new origin, so the phone must pair again.

Out of scope: approval over the home network when the machine is on another network. That is a separate question for D2.

## IKE-202: IKE-195 A: runs the host starts are sandboxed away from the data folder and the socket

Spec: docs/desktop-identity-spec.md, sections 4A and 6. Every run the host starts (headless and interactive) gets `--settings` with Claude Code's sandbox in strict mode, plus denyRead, denyWrite and Read/Edit deny rules for the data folder (host.json, host.db, host.sock). The network gets an allowlist of common domains, editable in Settings. Windows native has no sandbox: the run still starts, and Settings and the run dialog warn about it.

## IKE-203: IKE-195 B: the Desktop proves itself in hello with a challenge and a key

Spec: docs/desktop-identity-spec.md, sections 4B and 6. The Desktop makes a key and hands it to the host on stdin when it starts the host; the host keeps only its hash. A `desktop` hello without a correct response is treated as `api`. This needs a cap, and a defined result for a new Desktop with an old host and the reverse. The key is reset from Settings by an authenticated Desktop, or by hand when the key is lost.

## IKE-204: IKE-195: move ikeTerm's tokens out of the Keychain, which fenced runs can read

Part of IKE-195 (desktop identity). Found while closing IKE-202.

**Problem.** Claude Code's sandbox does not block the macOS Keychain. A fenced run's Bash can read every item ikeTerm saves with the `security` CLI (probed 2026-12-07 with haiku: `security find-generic-password ... -w` printed the secret). Those items are the phone bot's Discord token (`discord:bot`) and the Monitor tokens (Jira, GitHub, ...). A prompt-injected agent could send them to an allowed domain such as [github.com](<http://github.com>). None of them approves a gate.

**User's decision (2026-12-07).** Move ikeTerm's own tokens out of the Keychain into a 600 file in the data folder (\~/.iketerm), which the sandbox already fences from runs. Not encrypted at rest (FileVault still encrypts the disk). Windows keeps the Credential Manager (no sandbox there anyway).

**Considered and not chosen.** Denying \~/Library/Keychains to runs: blocks the read, but `gh` in runs loses its login ("Requires authentication").

**Acceptance.**

* The app and the host read and write tokens from the data folder file on macOS and Linux; existing Keychain items are moved once, then removed from the Keychain.
* The file's name is in the sandbox's HOST_FILES; a test proves a run's tools are denied it.
* Other apps' Keychain items stay readable by runs: stated in the spec as a limit.

## IKE-205: IKE-195: deny the login keychain to fenced runs; the host hands gh its token

Part of IKE-195. Follows IKE-204.

**Problem.** A fenced run's Bash reads any login-keychain item whose ACL trusts the `security` CLI, including Claude Code's own credentials (`Claude Code-credentials`, accounts that cannot log in again) and `gh`'s token. Probed 2026-12-07.

**User's decision (2026-12-07).** Deny `~/Library/Keychains` to every run's sandbox (macOS). The host, outside the sandbox, reads `gh auth token` and sets `GH_TOKEN` for the run, so `gh` keeps working.

**Probe already done.** With `~/Library/Keychains` in denyRead: the marker item is not found; `gh api user` says "Requires authentication"; `git ls-remote origin` still works.

**Acceptance.**

* `settings()` adds the Keychains folder to denyRead on macOS.
* A run started by the host gets `GH_TOKEN` when `gh auth token` answers, and only then; the token never goes on a command line.
* Probe with a real haiku run: the keychain marker is refused, `gh api user` works, and `git push` over HTTPS to a test repo works or its failure is stated in the spec.

## IKE-206: CI: the macOS test job is cancelled by its 25-minute limit after all steps passed

The macOS test job of CI has a 25-minute limit. The e2e step alone takes about 20 minutes, so the job now ends at 24–25 minutes and is cancelled by the limit even when every step passed (run 47741355113 for b4b9ee6: all steps green, then the post steps were cancelled at 25:02; f409ac0 the same).

Fix: raise the job limit to 35 minutes. The cargo test step keeps its own 10-minute limit, so a hung Rust test still stops early.

## IKE-207: IKE-198 M1: the proposal queue on every host, with a token or a monitor as the source

Separate the queue from the HTTP listener: every host keeps proposals, approved from the Desktop. A request names its real source (an API token or a monitor). A cap of pending requests per monitor. Proposals of a remote host are approved from the Desktop only. Spec: docs/monitor-host-spec.md section 3.2.

## IKE-208: IKE-198 M2: monitor output parsing in Rust, with fixtures shared with monitor.check.ts

Port the items() of every monitor template that can run on a host (issue, review, ci, error, local, cron, custom) from src/lib/monitor.ts to Rust, plus the diff and the events/authors filter. One fixture file is read by both monitor.check.ts and the Rust tests. Spec section 3.1.

## IKE-209: IKE-198 M3: host monitors: saved, scheduled, run, compared, proposed

Desktop-only monitor.\* commands; the host stores monitors with the requests the Desktop built, runs them on their interval or cron (host time zone), diffs with the saved snapshot (first run is a baseline), saves the snapshot before proposing, and proposes into the queue. A host with a monitor on does not end when idle. New host files in HOST_FILES. Spec section 3.1.

## IKE-210: IKE-198 M4: pre-approved rules for host monitors

A rule binds workflow, folder, permissions, limits and runs per hour (default 2, at most 20); any change to those or to the monitor's requests or template voids it. Count from stored runs. decided_by = rule id. No auto-run on a host whose sandbox is off or missing. Only a proven Desktop makes or changes a rule. Spec section 3.3.

## IKE-211: IKE-198 M5: UI for host monitors

Monitor dialog: run on a host (picker), rule editor, confirm to send a tracker token to a remote host; say what cannot run on a host (agent kind, target tab). Queue of a remote host's proposals in Agents › Task. Timeline filter gets monitor. and framework. Spec sections 3.1–3.4.

## IKE-212: IKE-199 R1: the host reads a task folder's review: branch, base, files and diffs

Host command [review.read](<http://review.read>): the current branch, its base (origin/HEAD, or one of origin's branches the user picks), commits ahead, and every file a PR would hold (merge-base to the working tree, plus untracked files), with one file's diff on request, capped and marked binary. Desktop only, behind a new cap. Works on this machine's host and remote hosts.

## IKE-213: IKE-199 R2: the host creates a PR from a task folder, after the user confirms

Host command review.pr_create: makes a branch when on the default one, stages only the files the user saw, commits, pushes, and runs gh pr create or glab mr create with title and body as argv. Each step runs only when needed, so a retry finishes; an existing PR returns its link. Refuses if the folder changed since the review, a run is going in it, or HEAD is detached or mid-merge/rebase. Desktop only.

## IKE-214: IKE-199 R3: Board UI: review a task's changes, then create its PR

On a task's detail in Agents › Task: a button to review the changes (file list, diff per file) and a Create PR dialog with branch, title, description, the files to commit, the base and the host whose login is used. Shows the PR link after.

## IKE-215: IKE-200 W1: the host takes signed GitHub and Linear webhooks and wakes the monitor they name

A fixed webhook port on 127.0.0.1 for each host with a webhook monitor. POST /webhook/<monitor id>; GitHub X-Hub-Signature-256 or Linear Linear-Signature HMAC-SHA256 over the raw body with the monitor's secret from the host keychain; one answer for unknown and bad; refusals counted; a woken monitor runs at the next tick, with a floor between woken runs. Desktop-only command to make or store the secret. Webhook field out of the rule hash.

## IKE-216: IKE-200 W2: Desktop UI for webhook monitors: source, secret, URL and the Funnel guide

In the host monitor form: wake by webhook (GitHub or Linear). After save: the URL and the secret (made, or pasted from Linear), the tailscale funnel command, and on this machine a check that Funnel serves the port. The card shows the last accepted webhook and the refused count.

## IKE-218: P8 QA: one round over the timeline, host monitors, review and PR, and webhooks in

Phase-end QA for P8 (IKE-197, IKE-198, IKE-199, IKE-200), as the user chose on 2026-12-07: a checklist in docs/qa-p8.html. Each item says how to try it, what should happen, and who runs it. The agent runs what this machine allows (real git and gh on the QA sandbox repo); the user runs what needs the real app, Tailscale Funnel, or a real Claude run (haiku only, by hand).

## IKE-219: A fresh e2e app opens its first Claude tab with "ikeTerm has no such Claude account."

Seen during the P8 QA run (IKE-218) on the macOS debug build with the embedded WebDriver (identifier vn.ikeha.iketerm.e2e), with \~/.iketerm-dev empty and the CLAUDE\_\* variables of the launching shell removed. The first Claude tab exits at once with the message from [accounts.rs](<http://accounts.rs>) allowed_config_dir: the tab asked for a CLAUDE_CONFIG_DIR that is not among the known config dirs.

Not investigated yet. The cause may be the test rig (where the page got that account from is unknown), or a real first-start bug. Check where the first tab takes its configDir from (App.tsx claudeAccountNow, config.claudeAccount) on a fresh data folder.

## IKE-221: Verify Product Goal v2.1 against the code, then propose P9

Check the whole of docs/product-goal-v2.1.md against the code as it is now (P7 and P8 done, IKE-195 done), in the way of the 2026-12-06 check: every line gets evidence (file, line, commit, CI run) or is marked as not reopened.

Output: docs/goal-v2.1-check.md (Vietnamese), listing

* the four core rules and where each holds or has a gap,
* the 12 areas and milestones M1 to M9,
* what is still not run for real,
* debt found on the way,
* a proposed P9, each item tied to a core rule, for the user to approve item by item.

No code changes in this ticket.

## IKE-223: P9 A1: tasks and executions record who decided them

Gap 4a (rule 4): the tasks and executions tables have no decider, so a Task or an Execution cannot be traced to an approval. Add decided_by, as workflow runs have, and make task.create, execution.start and plan.propose Desktop-only for consistency (only the Desktop calls them today).

Source: docs/goal-v2.1-check.md (IKE-221). The spec is asked from the user, in Vietnamese, before work starts.

## IKE-224: P9 A2: events for changes that matter to safety

Gap 2b (rules 2 and 4): no event is written when the sandbox is turned off or its domains change, when a Desktop key is accepted or removed, when Discord is paired or unpaired or the bot turned on/off, when the phone page is turned on/off or a pairing code made, when a webhook is refused, or when a proposal expires. Write events and show them in the timeline.

Source: docs/goal-v2.1-check.md (IKE-221). The spec is asked from the user, in Vietnamese, before work starts.

## IKE-225: P9 A3: an approved monitor rule is bound to the workflow's content

Gap 4b (rule 4): the rule hash covers the monitor's own fields only. Editing the workflow or its roles changes what an approved rule runs without asking again. Include their content, so an edit needs a new approval (the IKE-210 decision the user had not taken).

Source: docs/goal-v2.1-check.md (IKE-221). The spec is asked from the user, in Vietnamese, before work starts.

## IKE-226: P9 A4: in-app monitors follow decision 1

Gap 2a (decision 1, rules 2 and 4): a new monitor runs in the app by default, and auto-sends tracker text into an unfenced Claude tab with no queue, rule or decider. Default new monitors to the host when there is one, and in-app monitors to the inbox.

Source: docs/goal-v2.1-check.md (IKE-221). The spec is asked from the user, in Vietnamese, before work starts.

## IKE-227: P9 A5: reopen the Windows limit for host-started runs

Gap 3a (rules 3 and 4): Windows has no sandbox, and the Read/Edit deny rules are skipped there too, while the comment at [sandbox.rs](<http://sandbox.rs>) line 7 says they hold. The user had accepted 'runs, with a warning'. Decide: write Windows path rules and test them, and/or an option to refuse to run unfenced. Fix the comment either way.

Source: docs/goal-v2.1-check.md (IKE-221). The spec is asked from the user, in Vietnamese, before work starts.

## IKE-228: P9 A6: phone approval cards warn when the host runs unfenced

Gap 4d (rule 4): the Discord cards and the phone page do not warn when the host has no sandbox (desktop-identity-spec.md line 140, IKE-204).

Source: docs/goal-v2.1-check.md (IKE-221). The spec is asked from the user, in Vietnamese, before work starts.

## IKE-229: P9 B1: run real-app-e2e on three OSes again, with Windows tests for monitors, webhooks and secrets

real-app-e2e.yml last ran on 2026-12-06 (run 47624405904), before D2, D3, P8 and IKE-195. Run it again on macOS, Windows and Linux. Gap 3d: monitor, webhook, voice and secrets tests are #\[cfg(unix)\]; wincred has no test.

Source: docs/goal-v2.1-check.md (IKE-221). The spec is asked from the user, in Vietnamese, before work starts.

## IKE-230: P9 B2: QA of the run fence on Linux

Gap 3b: the Linux sandbox (bubblewrap, socat, seccomp for unix sockets) has never run for real. Use an Ubuntu runner or a VM; run the fence test with a real claude on haiku.

Source: docs/goal-v2.1-check.md (IKE-221). The spec is asked from the user, in Vietnamese, before work starts.

## IKE-232: P9 C1: a model field in the monitor rule form

Debt from the P8 QA: the rule form has no model field, so the QA sent the model by command.

Source: docs/goal-v2.1-check.md (IKE-221). The spec is asked from the user, in Vietnamese, before work starts.

## IKE-233: P9 C2: Advanced Recovery: go on or re-run a lost run, after the user approves

Today a host restart marks open executions lost and running workflow runs and plans failed ([tasks.rs](<http://tasks.rs>) reconcile, [engine.rs](<http://engine.rs>) lose_run). Let the user resume or re-run from the failed step.

Source: docs/goal-v2.1-check.md (IKE-221). The spec is asked from the user, in Vietnamese, before work starts.

## IKE-234: P9 C3: sub-agents through the host (M3)

M3 is partial: agents propose plans but cannot spawn sub-tasks. An agent proposes a sub-task, the host puts it in the approval queue; the agent never connects to the host itself.

Source: docs/goal-v2.1-check.md (IKE-221). The spec is asked from the user, in Vietnamese, before work starts.

## IKE-235: P9 C4: Agent Evaluations, Memory Management, Multi-Host Load Balancing

The rest of the source's Phase 8. The user chose to include it in P9 (advised to defer). Split into its own steps when it is reached.

Source: docs/goal-v2.1-check.md (IKE-221). The spec is asked from the user, in Vietnamese, before work starts.

## IKE-236: Bot chat as a right-side pane, out of the Agents view

User request (2026-12-07): the agent chat bot's layout is wrong, and it should be a pane on the right instead of a view inside Agents.

* The bot becomes a resizable right-side panel like Monitor and Background tasks, opened from a top-bar button and ⌘⇧K (the modal dialog goes).
* The Bot view leaves Agents.
* Polish the chat: messages scroll, the composer stays at the bottom, the new-conversation action moves to the header, an empty state, a busy line.
* e2e for the two bot tests follows the new place.

## IKE-237: Polish the whole app's UI: design system everywhere, product goal v2.0 and v2.1 (after P9)

User request (2026-12-07), to start once v2.1 (P9, IKE-222) is done.

* Polish the UI of the whole app, view by view.
* Every view follows the design system (`src/components/ui`, the tokens).
* Every view fits product goal v2.0 (`docs/product-goal-v2-discovery.md`) and v2.1 (`docs/goal-v2.1-check.md`).
* Plan it as a list in a docs HTML page with per-item status and before/after previews, then work through it.

Started on the way: IKE-236 (the Bot as a right-side panel).

## IKE-239: Settings › Docs: the FRD of each module and the app docs

The user wants a Docs page in Settings (2026-12-08), beside the Design system page, to support design and development. It holds:

* the requirement documents (FRD) of each module;
* the app's docs.

**Context**

* Specs today: `docs/p0`…`p9` specs, the product goal docs, and the feature specs.
* Flow pages per module: `docs/*.html`.
* e2e tests act as the checked ACs.
* Only P0, product goal v2 and Source Control have real AC lists (see the IKE-238 inventory).

**Related:** IKE-238, the HTML design catalog of every screen, AC and flow, which starts after v2.0 and v2.1.

The spec is asked from the user, in Vietnamese, before work starts.

## IKE-241: P9 C4a: Agent Evaluations from real runs

Numbers from runs the host already keeps, by role, model and workflow: how often runs finish, cost, fix-loop rounds, findings, resumed runs. No extra tokens.

User decision (2026-12-08): figures from real runs, not a scored eval suite. C4 is split into C4a, C4b, C4c and done in that order. The spec of this step is asked in Vietnamese before work starts.

## IKE-242: P9 C4b: Memory Management as notes per repo kept by the host

The host keeps notes for each repo. Runs read them; an agent may propose a new note; the user approves, edits and deletes notes in the app.

User decision (2026-12-08): notes per repo kept by the host. The spec of this step is asked in Vietnamese before work starts.

## IKE-243: P9 C4c: Multi-Host Load Balancing by picking the least busy host

When starting, the user may pick "any host": the app picks the connected host with the fewest runs going that has the repo.

User decision (2026-12-08): pick the least busy host, not split one run across hosts. The spec of this step is asked in Vietnamese before work starts.

## IKE-244: Fix flaky engine tests on the Windows runner (concurrency sampling and 10 s waits)

Two Rust engine tests failed on the Windows CI runner on commits that changed no Rust:

* `host::tasks::engine_tests::no_more_steps_run_at_once_than_the_stage_allows` (8cb4042): `most(&p.id)` saw 3 where 4 was expected (`engine_tests.rs:171`). The helper polls `going()` every 5 ms and keeps the maximum, so on a slow runner it can miss the moment all four steps are going.
* Three tests that `wait_for(...)` up to 10 s (`the_fake_adapter_runs_a_fixer_from_the_task_of_the_run`, `the_effort_of_a_step_is_the_runs_then_the_roles_and_a_bound_agent_keeps_its_own`, `the_permissions_and_limits_of_a_run_reach_every_step_and_the_fixer`) gave up in dda03c8 ("gave up waiting for the run to fail / end"). They passed on rerun.

Both passed again on rerun, so they are flaky, not broken. They are tests of timing, and the Windows job is the slowest (a full `cargo test` takes about 148 s there).

Fix: make the fake adapter hold its steps until the test lets them go (or until the expected number are going), so the test counts a fact and does not sample a clock; give the `wait_for` ceiling headroom or wait on a condition that is the end of the thing, not a deadline. Keep the assertion the same: at most 2 by default, 4 at most when the user asks for more.

Done when: the tests above no longer depend on how fast the runner is; `cargo test host::tasks::engine_tests` passes here and on the three CI systems, three runs in a row on Windows.

Found while running the design canvas work (IKE-238); not part of it.
