# V2-9: the QA round at the end of phase V2 (IKE-354)

Owner of the file: `product-analyst`. Written 2026-12-21. Parent spec: `docs/v2-agent-definitions-spec.md` (section 3.1 row V2-9, line 94; section 3.2 line 116). Skill: `.claude/skills/real-app-check/SKILL.md`. Method precedent: `docs/v1-9-qa-report.md`.

## 1. Goal

Check, once, in the real app and on real host binaries, every row that V2-1 to V2-8 left to this round, and say for each row whether it was checked, on which platform and build, or why not. V2-1 to V2-8 are built and tested against fakes and mocks; this is the only round that meets a real host, a real older host or Desktop, a real Keychain and a real `claude`.

Why now: the phase is complete (V2-8 is the last step, `HANDOFF.md:3`); the PM's rule is one QA round per phase, at its end (`CLAUDE.md`, ticket flow step 7). The PM's own words for this ticket are quoted in IKE-354, not repeated here.

## 2. Today (what was read; what was not)

Read in full: `docs/v2-agent-definitions-spec.md` sections 3, 4.5 (V2-1 ACs), 13.5 (V2-2 ACs), 15.5 (V2-3 ACs), 24.10, 26.10 and 26.13; `docs/v1-9-qa-report.md` (method, limits, bugs); `docs/v1-7-kill-switch-spec.md` AC1, AC2 and AC32; `e2e-real/qa/p9.qa.ts` (head), `e2e-real/session.ts` (lines 210-230), `e2e-real/runtime.spec.ts` (head); `.mocharc.json`; `scripts/devbridge.py`; `src-tauri/src/lib.rs:84-123` (`host_cli`); `src-tauri/src/host/client.rs:245-277` (`ensure_host`); `src-tauri/src/host/store.rs:3209` (the refusal test); `HANDOFF.md` lines 3, 5, 7, 9 in full.

Read only as search results (the lines that name an AC, "manual", "V2-9" or "Chưa kiểm", not the whole section): `docs/v2-agent-definitions-spec.md` sections 17.5, 19.5, 21.5, 23.5, 25.5 (AC115, AC119, AC133, AC143, AC153, AC166, AC187 to AC194, AC219, AC247, AC262, AC295 and their "Manual" paragraphs); `HANDOFF.md` lines 11 to 17 (the "Chưa kiểm" sentences only); `docs/terminal-images-spec.md` AC2 to AC57 (the AC text, not the design sections); `src-tauri/tauri*.conf.json` (the key names only); `.github/workflows/real-app-e2e.yml` (matrix and the build line).

Facts this round stands on (each read, none run):

- An older host meeting a newer store does not exit: it records the event `host.db_failed` ("host.db is version N, newer than this host knows (M)") and keeps running terminals only; V1-9 checked it on a copy of a store with the release host (`docs/v1-9-qa-report.md:80`). The host starts with `iketerm-host run --data-dir <dir>` (`lib.rs:88`); `iketerm-host version` prints its version (`lib.rs:114`).
- `ensure_host` (`client.rs:245`) reuses a running host that lists the runtime cap or has a live terminal; only a host with neither is shut down and replaced by the app's own. A v0.0.20 host lists the runtime cap, so a HEAD app opened on a home where a v0.0.20 host already runs joins it (its forwards answer `host_too_old` for the V2 commands, spec line 4219). The same function, as it is at HEAD, lets an older app join a newer running host; **the code of the older app at its own tag was not read**, so R3 reports "not reached" if that app starts its own host instead.
- The debug build has a `fake` runtime (`e2e-real/runtime.spec.ts:6`), so a definition whose runtime is `fake` can be made available and a run under it needs no `claude`. A host in a throwaway HOME has no login keychain, so it takes the "no key store, unchained, refuse nothing" path (AC22, line 263); that is also why `monitors.spec.ts` fails there on the webhook secret (`docs/v1-9-qa-report.md:86`).
- `e2e-real/session.ts:222` (`dataIsSafeToWipe`, called by `assertDataIsSafe`, which `reset()` calls first): the exact condition to run is `!!process.env.CI || homedir() !== userInfo().homedir || process.env.IKETERM_E2E_RESET === "1"`. Otherwise the test throws; when it passes, `reset()` stops the host of `~/.iketerm-dev` (SIGKILL by its pid) and deletes that folder. `homedir()` follows the `HOME` variable and `userInfo().homedir` is the account's, so `HOME=$(mktemp -d)` makes the test safe.
- `.mocharc.json` merges its `spec` glob (`e2e-real/*.spec.ts`) with a file argument, so `npx mocha e2e-real/<file>.spec.ts` runs **every** spec (`docs/v1-9-qa-report.md:93`). To run one file, `--no-config` is used, and then the options of `.mocharc.json` are lost and must be on the command line: `npx mocha --no-config --node-option experimental-strip-types --exit --timeout 180000 e2e-real/<file> --grep <name>` (`e2e-real/qa/p9.qa.ts:3-5` is the precedent, with `--timeout 900000` for its real `claude` runs).
- The Dev app is a `tauri build --debug --bundles app` bundle (`package.json` `build:dev`), so it carries the `csp` of `tauri.conf.json:30` (`devCsp`, line 31, applies only to `tauri dev`; `tauri.dev.conf.json` sets neither).
- `HANDOFF.md:87`: the first `npm run dev:relaunch` after a fresh start moves the real tokens of `~/.iketerm-dev/secrets.json` into the Keychain. Copy that file aside first.
- The last released host is v0.0.20 (`package.json` version; spec line 705 "After the v0.0.20 release"). V2-1's step is "33 today" (spec line 220), so the v0.0.20 host should know fewer steps than every V2 step; that is **not read from the release** and R1 shows it (the `host.db_failed` text prints both numbers). If one older host binary passes R1, it stands for the floors of V2-1 to V2-5; the "one step fewer" of each AC is proven only by its Rust test.
- The real app on a throwaway HOME (a real host binary, a real app, a real WebView, no key store) is what the new CI-runnable specs of 5.1 use; it is not the PM's Dev store. The sources say "the Dev app on a real host"; this spec reads that as a real host and a real app, and keeps the PM's Dev store for the PM's own session (section 5.4 step 12).

Not checked by me: the CI figures in 5.3 (given by the coordinator, run 50803799273), whether `0f3dad60` has the `webdriver` feature, the free disk (the coordinator says about 15 GiB), whether `imgcat` is installed, the exact name of the Tauri command that returns the host's cap list (the Desktop learns caps from answers' error codes, no `host_status` flag until IKE-349, `HANDOFF.md:5`), the contents of `scripts/design.mjs`, the code of the older app at its tag.

## 3. Stories

- As the PM, I get one report that says, for every manual row of V2-1 to V2-8 and the carried rows of the terminal-images step, checked or not, on which platform and build, so that I can accept phase V2.
- As the QA engineer, I have a closed list of rows, each with a class that says who or what can do it, so that nothing is run twice and nothing is claimed that was not seen.

## 4. Acceptance criteria

Each row is one criterion with one check. "Source" cites the line of the spec that makes the row manual (never a new requirement). A check marked **[default]** has an observable the source does not give; the analyst chose it, the EM may change it. Classes:

- **A**: the QA agent, now, on this Mac: Dev app with `scripts/devbridge.py`, an `e2e-real` mocha spec (the file is named), or a shell step.
- **B**: needs a real older binary (host or Desktop); built from a worktree outside the repo (section 5.2).
- **C**: needs the PM at the screen (Keychain prompt, native dialog, a real keystroke or click, VoiceOver, a screen recording).
- **D**: needs Windows or Linux: CI-only, or the PM on another machine.
- **E**: a real `claude` run, model `claude-haiku-5-5` only, never log in or out, one named test at a time.

### 4.1 Before any row

| Id | Step | Source | What to see | How to check | Class |
| -- | ---- | ------ | ----------- | ------------ | ----- |
| P1 | all | `.claude/skills/real-app-check/SKILL.md:12` | `~/.iketerm-dev` copied aside in a folder that does not start with `.iketerm`, and `secrets.json` copied aside | `ls ~/iketerm-backups/dev-<date>` lists `host.db` and `secrets.json`; the folder name does not start with `.iketerm` | A |
| P2 | all | spec 3568 (AC187), 3569 (AC188), 4219 | In the PM's own Dev app (used only for the PM's session and the Dev-app rows T2 to T11), the Dev host is a V2 host, not the host that was running before the V2 build, and this Desktop is accepted by it | after `npm run dev:relaunch`, `scripts/devbridge.py` shows the Roles screen with the section "Định nghĩa agent" (AC187: it hides when the host lacks the cap). If it is hidden, the running Dev host is old: **stop** and ask the PM before ending it (it holds the PM's Dev terminals). If the section shows the `forbidden` line that points to Cài đặt › Agent › "Desktop được nhận" (AC188, "usual for the Dev app"), the PM accepts the Desktop there; the QA agent changes no setting of that host | A |
| P3 | all | `e2e-real/session.ts:10` | A debug binary with the `webdriver` feature exists at HEAD (read `df -h` before a build: about 15 GiB are free) | `APP_BINARY_PATH=<binary> ` points to a file that exists and was built with `npx tauri build --debug --no-bundle --config src-tauri/tauri.e2e.conf.json -- --features webdriver` (the CI command, `real-app-e2e.yml:71`) | A |

### 4.2 Class B: a real older binary

| Id | Step | Source | What to see | How to check | Class |
| -- | ---- | ------ | ----------- | ------------ | ----- |
| R1 | V2-1 to V2-5 | spec 221 (AC2), 874 (AC37), 1642 (AC78), 2268 (AC115), 2786 (AC153) | The host of v0.0.20 refuses a store of the newest step and leaves it alone | On a copy of a store made by the HEAD host (stopped by pid, folder copied with `-wal` and `-shm`): run the old host with `run --data-dir <copy>`; the log holds `host.db_failed` with "newer than this host knows (M)" where M is below the store's `user_version` (if M is not below it, the binary is not older than V2 and the row is not reached); `user_version`, `sqlite_master` and `store_floor` read with `sqlite3 -readonly` and the SHA-256 of `host.db` are equal before and after (the `kept()` shape of `store.rs:3229`); stop it by pid. Step by step in 5.2 | B |
| R2 | V2-5 | spec 2850 (AC153) | An older host's text-only edit of a Việc that holds a typed assignee cannot happen: the floor stops the older host first | After R1, the columns of `work_items` that hold the typed assignee (a Việc made with an agent as assignee before the copy) are equal to the copy's; the old host served no `item.edit` (R1's log holds no `item.` event) | B |
| R3 | V2-1 | spec 275, 116, 229 (AC5), 3636 | A role edit from an older Desktop leaves the ceiling, the budget and the availability of the definition as they were and raises the version by one | **Only if the conditions of 5.2 step 3 hold (free disk of at least 25 GiB; else "not run on a real install", covered by the Rust test `an_old_desktop_against_a_new_host_keeps_working`, `host/tests.rs:2853`).** One throwaway HOME: HEAD host; HEAD app makes a Role and a definition (ceiling, budget) and makes it available; close the app, keep the host; open the v0.0.20 app on the same HOME and send `role_save` changing the instruction only; close; open the HEAD app and read the definition: ceiling, budget and state equal to before, version plus one. If the older app starts its own host instead of joining (the unknown of section 2), that is R1's refusal and this row is reported "not reached" | B |
| R4 | V2-5 | spec 4109 (Q25), HANDOFF.md:9 | A Việc with a typed assignee edited from the older Desktop's text box loses the typed value, and keeps it when the text equals the stored name | Same conditions and setup as R3 (else "not run on a real install"; the V2-5 host tests cover the host half): older app `item_edit` of the Việc's `assignee` text with another text; the HEAD read shows no typed value; the same with the stored name as text, the typed value stays | B |
| R5 | V2-6 | spec 3636 (AC219), 3568 (AC187) | The new Desktop against an older host shows the old Roles screen: no definition section, no notice, no button, no message | v0.0.20 host started first on a throwaway HOME; HEAD app opened on it; the Roles screen has none of those four (read with the app's WebDriver `browser.$$` or the Dev app and `devbridge.py`); every Role control still works (a Role saved) | B |
| R6 | V2-7 | spec 4105 (AC262) | The new Desktop against an older host shows the old Settings and the old assignee text field | Same host as R5: Settings › Framework has no "Đội và phòng ban" and no "Cách dùng quy trình"; the Việc dialog shows the "Người làm" text box and no picker | B |
| R7 | V2-8 | spec 4529 (AC295) | The new Desktop against an older host shows the Agents view as before: no layout "Bảng agent" | Same host as R5: the layout switch of the Agents view lists no "Bảng agent" | B |
| R8 | V2-7, V2-8 | spec 4105 (AC262), 4084 (AC247), 4529 | A real host that has `teams` and `workflow_uses` and lacks `item_assignee`: the picker shows once, then the text box returns with the owner's values kept, and the Việc board keeps working | Host built from the commit of V2-4 (the one with store step 36, before V2-5), started first on a throwaway HOME; HEAD app on it; a Việc saved with a typed target shows the one line of AC247; the board and detail still load (no Việc cap goes to none) | B |

### 4.3 Class A: the QA agent, now

Host behaviour on a throwaway HOME (fake runtime, no key store), as the new CI-runnable specs of 5.1. The same rows are what the Windows and Linux legs repeat (class D, R46).

| Id | Step | Source | What to see | How to check | Class |
| -- | ---- | ------ | ----------- | ------------ | ----- |
| R9 | V2-1, V2-6 | spec 116, 254 (AC17), 3627 | A rule approved while its Role has no record is void, with the reason that the workflow changed, once that Role's definition becomes available, and starts nothing; the screen says the rule lost its approval | `e2e-real/definitions.spec.ts`: approve a column rule on a workflow of Role X (no record); make X's definition available; the rule reads void with the host's reason, the card shows no run, and the screen shows the lost-approval notice; approve again: approved | A |
| R9b | V2-1, V2-6 | spec 116, 256 (AC18), 3627 | A rule approved while the agent is available is void after a change of the ceiling, and reads approved again when the ceiling is put back exactly | `e2e-real/definitions.spec.ts`: approve a rule with Role X available; widen the ceiling: void; put it back: approved as before (a reorder of a list changes nothing) | A |
| R10 | V2-2 | spec 116, 883 (AC43); `docs/v1-7-kill-switch-spec.md:204` (AC1), 205 (AC2), 262 (AC32) | With the app closed, `stop-automatic` stops what a rule starts, and a start by hand is **not** refused by the switch (`refuse_stopped` returns Ok for a hand start, `switch.rs:297`). The order "the switch before the definition" holds for rule starts and is covered by the Rust test (AC43) only. | **Class A part:** `e2e-real/definitions.spec.ts`: a monitor rule (a local feed as in `monitors.spec.ts`) due; close the app keeping the host; run `iketerm-host stop-automatic --data-dir <home>/.iketerm-dev`: exit 0 and one line that says stopped, how many runs it ended and how many it could not end; the monitor's next start makes no run (`monitor.queued` with the stop as reason); a hand start after it is **not** refused for the stop. **Not exercised in class A:** "stops a rule-started run that runs under a definition": a rule starts its run on the `claude` runtime (`engine.rs:445`) and a rule over an available `fake`-runtime definition is refused at approval, so that half needs class E (a real `claude` run on haiku, one test) or stays "not checked". A run's pause or end is reported as the host answers (V1-9 saw "paused, not ended", `docs/v1-9-qa-report.md:70`) | A (the other half E) |
| R11 | V2-6 | spec 3627, 242 (AC12) | A save that changes the ceiling of an available agent puts it back to Tạm dừng, after the notice and the confirm | `e2e-real/definitions.spec.ts`: through the Roles screen of the real app: available agent, change `turns`, confirm; the state reads "Tạm dừng" and the version is up by one; a change of the instruction only leaves it Sẵn sàng | A |
| R12 | V2-6 | spec 3627, 915 (AC62) | Approving a monitor rule sends the real `approvalHash`; with a stale one the host's own text shows and the rule stays unapproved | `e2e-real/definitions.spec.ts`: a local monitor as in `monitors.spec.ts`; read the rule; change the Role's definition; approve with the old hash: refused with the host's text, rule unapproved; read again, approve: approved | A |
| R13 | V2-2, V2-6 | spec 946, 3627, 933 (AC71) | A start refused for a definition shows the host's refusal text (read through the host) and the screen shows it on the card or the dialog (the screen read is in QA's fix list; "partly" while it is not done); the words `agent_off` and `agent_ceiling` read as ikeTerm's own lines | `e2e-real/definitions.spec.ts`: a column rule start under a paused agent shows the `agent_off` line, under a request above the ceiling the `agent_ceiling` line (`src/lib/columnRules.ts` `REASONS`); the text names the Role and the field, never a tool word | A |
| R14 | V2-6 | spec 3627; HANDOFF.md:7 | The Role button "Đưa lên host" against a real host: Khớp host, Khác host, Chưa có trên host, and the confirm lists the names of the fields that differ | `e2e-real/definitions.spec.ts`: a Role absent on the host reads "Chưa có trên host"; push it: "Khớp host"; change one field locally: "Khác host" and the confirm lists that field's name | A |
| R15 | V2-7 | spec 4105 (AC262) | A create of an Đội, a department and a use on a real host: each is listed with its state words and its version | `e2e-real/org.spec.ts`: create the three through Settings › Framework; reload the app; the three are listed; the member shows the host's state word | A |
| R16 | V2-7 | spec 4105, 1663 (AC114) | A rename of an Đội whose member is Tạm dừng succeeds | `e2e-real/org.spec.ts`: pause a member through the host; rename the Đội; the save succeeds and the version is up by one | A |
| R17 | V2-7 | spec 4105 | The host's own words show when a delete of an Đội is refused because a use names it | `e2e-real/org.spec.ts`: a use names the Đội; delete: the host's refusal text shows and the record stays | A |
| R17b | V2-7 | spec 4105 | The host's own words show when a delete of an Đội is refused because a Việc is given to it | `e2e-real/org.spec.ts`: a Việc given to the Đội; delete: the host's refusal text shows and the record stays | A |
| R18 | V2-7 | spec 4105, 2275 (AC119) | On macOS the host refuses a folder that is relative, missing, not a folder, outside any git repo, or a network spelling, with the item number only | `e2e-real/org.spec.ts`: save a use with each bad folder through `host_workflow_use_save`; each answers `InvalidArgs` naming the item number and no path; a folder inside a temporary git repo is stored as typed in its canonical form | A |
| R19 | V2-4 | spec 2330, 2295 (AC133) | On macOS a case-different spelling of the same folder is allowed when the system gives the stored case: on a default case-insensitive APFS volume the real path returns the stored case, so a differently-cased spelling **starts**; the refusal branch is reachable only on a volume that does not give the stored case | `e2e-real/qa/v2-local.qa.ts`: a use on a temporary repo; a `wfrun_start` with a use and a `cwd` spelled in other case: starts; record the volume's kind | A |
| R20 | V2-4 | spec 2389 | **Observe and record (stated limit):** a disk image mounted inside an approved folder is its own volume (the device numbers differ) and the host accepts a `cwd` on it; a subfolder replaced by a link to a folder outside after the save matches nothing | `e2e-real/qa/v2-local.qa.ts`: `hdiutil attach -mountpoint <folder>/img` of a small image; record whether a `cwd` of `<folder>/img` starts (result "stated limit observed"; hardening is a host ticket, IKE-355, the PM decides later); the link swapped in after the save is refused (a pass); detach and remove the image after | A |
| R22 | V2-8 | spec 4529 (AC295) | The board with agents in two Đội shows each agent's name and the host's state word, the figures of `eval.stats` for the window, and the Việc each agent or Đội holds | `e2e-real/org.spec.ts`: two Đội with two agents each, two Việc given; the layout "Bảng agent" lists them grouped by department and Đội; the held Việc count equals the host's `item.list` for each target; the figures equal `eval_stats` for the same window and the board shows no sum or ratio of its own | A |
| R23 | V2-8 | spec 4529, 4835 (26.13) | The card of a Việc whose agent was then paused carries one mark line `{name} · {word}` | `e2e-real/org.spec.ts`: pause the agent through the host; reload the board; the card shows the mark with the host's word | A |
| R24 | V2-8 | spec 4529, 4841 (26.13) | The activity line reads "host này chưa báo hoạt động" and the board makes no call for it | `e2e-real/org.spec.ts`: the line's text is that sentence for every agent; the app's invoke log of the board shows no activity call | A |
| R25 | V2-8 | spec 4529 | "Giao Việc…" writes only the target; the second click opens the Giao dialog, and on the plain route the sentence "Lượt giao này không có Role, nên không chạy dưới giới hạn của agent." shows | `e2e-real/org.spec.ts`: give from the board: the Việc has the typed target, no Execution was made; open "Giao để chạy…", the sentence shows on the plain route; cancel. A run from the dialog is not part of this row (it would be class E) | A |
| R26 | V2-8 | spec 4529 | Moving a Việc that has a typed target out of Chờ xếp asks once, with and without an approved column rule on Chưa giao | `e2e-real/org.spec.ts`: without a rule: the question has three buttons and "Chuyển và giao…" is on; with an approved column rule on Chưa giao: it is off with its reason line | A |
| R27 | V2-8 | spec 4529, 4836 | A move the host refuses shows the host's words in the Việc board's refusal line, the Việc stays in Chờ xếp, no give dialog opens | `e2e-real/org.spec.ts`: make the host refuse the move (a column rule that refuses, or a Việc closed meanwhile); after "Chuyển" the line shows the host's text and the Việc's status is unchanged | A |
| R28 | V2-5 | spec 2850, 2811 (AC166), 2901 | The one 16.8 case: a Role re-created under the id of a lost record and made available becomes the assignee of a Việc that still names that id, with no word | `e2e-real/qa/v2-local.qa.ts`, on a scratch data folder with the host stopped: set `state` to `draft` and break the JSON of a record by SQL (`sqlite3`), start the host, delete the Role (the record goes), read the Việc as `missing`, re-create the Role under the id, make it available: the Việc reads the new agent's state and no event or alert says so | A |
| R29 | V2-8 | spec 4792 (26.10) | How the board opens on a store of 4,000 Việc | `e2e-real/qa/v2-local.qa.ts`: 4,000 Việc created by `item_create` on a scratch store; time `host_item_board` and the first paint; **report only, no pass or fail** (the spec gives no limit) | A |
| R30 | V2-6 | HANDOFF.md:7 | The design frames `framework.role.def*` and `framework.role.push` exist (QA captures them) | `node --experimental-strip-types scripts/design.mjs --check` exits 0 and the frames are listed; the capture command is the EM's (not read) | A |
| T2 | IKE-343 | `HANDOFF.md:11`, `docs/terminal-images-spec.md:75` (AC9), 141 (AC53) | In WKWebView a click on a picture (no text selected, mouse tracking off) opens the larger view; Esc closes it and focus returns to the terminal | Dev app, a Dev tab: print the fixed picture sequence with `pty_write` through `devbridge.py`; dispatch the click on the picture layer; the view shows; Esc; `document.activeElement` is the terminal's input. The real mouse is not needed here (the handler is a DOM listener) | A |
| T5 | IKE-343 | `docs/terminal-images-spec.md:88` (AC18b) | A picture is drawn while the WebGL renderer is active in the built Dev app | `devbridge.py`: read that the terminal canvas has a WebGL context **[default observable]**, print the fixed sequence, read that the pixels of `canvas.xterm-image-layer` are not all empty | A |
| T6 | IKE-343 | `docs/terminal-images-spec.md:122` (AC39b) | In the built Dev app (it uses `csp`, not `devCsp`) a picture draws and no policy violation is reported | `devbridge.py`: add a `securitypolicyviolation` listener on `document` that pushes to an array **[default observable]**, print the fixed sequence, read the picture's pixels and an empty array | A |
| T9 | IKE-343 | `docs/terminal-images-spec.md:124` (AC41), `HANDOFF.md:11` | On macOS (WKWebView) the fixed inline-image sequence draws (AC2) and a SIXEL sequence draws nothing while the text after it shows (AC3 guard) | `devbridge.py` with `pty_write` of each fixture in a Dev tab; pixels of the layer for the first; for the second the layer is unchanged and the next printed word is in the terminal text | A |
| T10 | IKE-343 | `HANDOFF.md:11`, `docs/terminal-images-spec.md:116` (AC35) | The Settings switch "Hiện ảnh trong terminal" off: a printed sequence draws nothing and the tab shows "[ảnh: đang tắt]"; on again: it draws | Dev app: switch off in Settings, print the fixture, read the line; switch on, print, read the pixels | A |
| T11 | IKE-343 | `HANDOFF.md:11` | A real `imgcat` (its multipart form is refused by the guard; which form it sends is not known) | Only if `command -v imgcat` finds one on this Mac: run it on a small PNG in a Dev tab; record whether a picture draws or the refusal line shows. If none is installed, report "not checked"; install nothing | A |

### 4.4 Class C: the PM at the screen

| Id | Step | Source | What to see | How to check | Class |
| -- | ---- | ------ | ----------- | ------------ | ----- |
| R32 | V2-1, V2-3, V2-4 | spec 275, 263 (AC22), 1700 (AC103), 2314 (AC143) | With the real login Keychain on macOS, a change writes a keyed audit row for each family (`agent_def.*`, `team.*`, `department.*`, `workflow_use.*`) | The QA agent drives the Dev app; the PM answers every Keychain prompt (a rebuilt debug host may prompt again). Read `audit_log` by `sqlite3 -readonly` on a copy: `num`, `kind`, `keyed` only, never a key value. Also run once by hand, alone: `cargo test --manifest-path src-tauri/Cargo.toml --test host_process a_real_login_keychain -- --ignored --nocapture` (`host_process.rs:930`) | C |
| R33 | V2-6 | spec 3627 | The keyboard path of the Role definition section in WKWebView: Tab reaches every field, the group "Chưa dùng" opens with Enter, Esc closes the confirm, focus returns to where it was | The PM presses the keys; the QA agent reads `document.activeElement` after each step with `devbridge.py` and records it | C |
| R34 | V2-7 | spec 4105 (AC262) | The keyboard path of "Đội và phòng ban", "Cách dùng quy trình" and the assignee picker in WKWebView | As R33 | C |
| R35 | V2-8 | spec 4529 (AC295) | The keyboard path of the board, the give dialog and the question on leaving Chờ xếp in WKWebView, including the Segmented layout switch (24.10: its keyboard behaviour was not read) | As R33 | C |
| R36 | V2-8 | HANDOFF.md:3 | VoiceOver reads the board's rows, the card mark and the question's three buttons by name | The PM runs VoiceOver on those three screens and says what it reads; the QA agent lists the names the DOM exposes | C |
| R37 | V2-7 | spec 4105 | The native folder dialog of a use opens, and its choice reaches the form | The PM picks a folder in the dialog; the form shows it; the QA agent reads the stored folder | C |
| R21 | V2-4 | spec 2389 | A share mounted under `/Volumes` or inside an approved folder on macOS (SMB or AFP) is not taken as inside the folder | The PM gives a share; the QA agent checks as R20 | C |
| T1 | IKE-343 | `HANDOFF.md:11`, `docs/terminal-images-spec.md:131` (AC43), 120 (AC38) | A real image on the clipboard pasted with the real keystroke draws in the pane, and the quoted path is typed | The QA agent puts a PNG on the clipboard (`osascript`); the PM presses Cmd+V in a Dev tab; the strip shows the picture and the line typed is the quoted path under `~/.iketerm-dev/paste/` | C |
| T3 | IKE-343 | `docs/terminal-images-spec.md:77` (AC11) | "Chép ảnh" puts a PNG on the macOS clipboard | The PM clicks it in the larger view; the QA agent reads `osascript -e 'clipboard info'` and finds a PNG class | C |
| T4 | IKE-343 | `docs/terminal-images-spec.md:78` (AC12) | "Lưu ảnh…" writes only the chosen path; Cancel writes nothing; no `.iketerm-save-*.tmp` stays | The PM runs the dialog twice (save, then Cancel); the QA agent lists the folder before and after each | C |
| T4b | IKE-343 | `docs/terminal-images-spec.md:78` (AC12), 1301 | On macOS, saving into `~/Documents` and into `~/Desktop` while ikeTerm has no access to them: the temp file is written beside the chosen one and renamed, and the dialog may grant the chosen file only | After the PM's word (it resets the PM's permission prompts for the Dev app): `tccutil reset SystemPolicyDocumentsFolder <the Dev app's bundle id>` and the same for `SystemPolicyDesktopFolder`; the PM saves into each; the QA agent lists the folder; record a failure as the spec's risk, not a fix | C |
| T8 | IKE-343 | `docs/terminal-images-spec.md:125` (AC42) | 10 pictures of 1 million pixels in one second in one pane leave a typed key in the other tab echoing within 200 ms | The spec's own check: a screen recording read frame by frame, made by the PM on the laptop | C |

### 4.5 Class D: Windows or Linux

CI already covers, on the three legs of `ci.yml`, the criteria that are Rust tests and Playwright tests: both clippy lines and the neighbour suites of AC29 (line 273), AC70 (929), AC112 (1696), AC152 (2326), and the e2e files of 5.3. It does **not** cover the real app, the key store, the native dialogs or the file-system cases below. `real-app-e2e.yml` runs on the three OS but by hand only (skill `real-app-check`, CI part), and runs only what its glob `e2e-real/*.spec.ts` takes: `definitions.spec.ts` and `org.spec.ts` (5.1), never `e2e-real/qa/*.qa.ts`. A row counts as run on Windows or Linux only when that run's log shows its test on that OS.

| Id | Step | Source | What to see | How to check | Class |
| -- | ---- | ------ | ----------- | ------------ | ----- |
| R42 | V2-1, V2-2, V2-3, V2-4 | spec 275, 946, 1700, 2330 | On a host with no key store, the audit rows of the V2 families are written unchained and nothing is refused | The new specs of 5.1 run on the Linux and Windows legs (a runner has no keyring, as the throwaway HOME here): `audit_log` rows of each family have `keyed` false, and a becoming-available is not refused | D |
| R43 | V2-4 | spec 2275 (AC119), 2330 | On Windows the `\\?\` form and a mapped drive are stored as the canonical folder with the prefix gone | A Windows-only Rust test on the Windows leg (an engineer's ticket, not QA's: `src-tauri/`) or the PM on a Windows PC: a use on `\\?\C:\repo` and on a mapped drive; stored with no `\\?\` | D |
| R44 | V2-4 | spec 2330, 2295 (AC133) | On Windows a junction, a `subst` drive and a different case of the drive letter match the stored folder only as AC133 says | As R43: a junction out of the folder is refused, a `subst` of the folder passes or is refused as the stored canonical text says, `c:` against `C:` is read as stated | D |
| R45 | V2-4 | spec 2389 | A Linux bind mount and a FUSE mount made inside the folder, and a network share mounted at a local path on Linux, are not taken as inside; a Windows `subst` is the stated limit | The PM on a Linux machine: `bindfs` or `sshfs` inside a use folder; a `cwd` through it is refused or the row is reported as a stated limit | D |
| R46 | V2-7 | spec 4105, 4355 | The folder dialog and the host's folder refusal on Windows and on Linux | R18's spec on the two legs for the refusals (CI); the native dialog by the PM on each machine | D |
| R47 | V2-6, V2-7, V2-8 | spec 3627, 4105, 4529 | The keyboard path of the three screens in WebView2 and WebKitGTK | The PM on each machine, as R33 to R35 | D |
| R48 | V2-6, V2-7, V2-8 | spec 3627, 4105, 4529 | The three screens against a real host on Windows and Linux | `gh workflow run real-app-e2e.yml` after the push: `definitions.spec.ts` and `org.spec.ts` are in the glob (5.1) and need no workflow edit; read the run per OS and name the tests that ran on each | D |
| T7 | IKE-343 | `docs/terminal-images-spec.md:124` (AC41), `HANDOFF.md:11` | The fixed picture sequence draws, and the SIXEL guard holds, in the built app on Windows 10 and 11 (WebView2; ConPTY may show nothing) and Linux (WebKitGTK) | The PM on each machine, as T9; a platform where the host's PTY drops the sequences is a finding, not a fix (AC41) | D |
| T7b | IKE-343 | `docs/terminal-images-spec.md:77` (AC11), 78 (AC12), `HANDOFF.md:11` | "Chép ảnh" on Linux (WebKitGTK) and "Lưu ảnh…" on Windows and Linux work as on macOS | The PM on each machine, as T3 and T4 | D |
| T7c | IKE-343 | `docs/terminal-images-spec.md:88` (AC18b), 122 (AC39b) | On Windows and Linux a picture draws with the WebGL renderer active, and in the built app the console shows no policy violation | The PM on each machine, as T5 and T6 | D |

Limits of the by-hand dispatch (R42, R46, R48): the Linux leg of `real-app-e2e.yml` has a 1500 s mocha limit and a 40-minute job limit; the last green run took 1284 s; the two new specs add about 20 tests, so a dispatch may need both limits raised. That is a workflow edit by a hand-built one-line commit as for `ci.yml` (an H6 file, not planned here); it is decided when the dispatch shows it.

### 4.6 Class E: a real `claude` run (haiku only)

| Id | Step | Source | What to see | How to check | Class |
| -- | ---- | ------ | ----------- | ------------ | ----- |
| R51 | V2-2 | spec 946, 904 (AC57), 1469 | A real run under an available definition with turns and cost: the flags take effect | `e2e-real/qa/v2.qa.ts`, one test: a Role whose definition is available with `turns` 2 and `cost` 0.05; a workflow step runs `claude`; read the process arguments in `ps` while it runs: `--max-turns 2`, `--max-budget-usd 0.05`, `--model claude-haiku-5-5` **[default observable]**; the Execution's `turns` is reported, not asserted | E |
| R52 | V2-2 | `HANDOFF.md:17`, spec 1469, 939 (AC74) | A real bound repo agent under a ceiling runs | `e2e-real/qa/v2.qa.ts`, one test, in the QA sandbox repo: a bound repo agent with a one-line file runs once under haiku and the run ends; the argument list carries `--agents` (read in `ps`) **[default observable]** | E |

## 5. Method

### 5.1 e2e-real specs to add (owner: `qa-engineer`; `.mocharc.json` and the skill are the EM's)

`real-app-e2e.yml` runs `npx mocha` on `ubuntu-latest`, `windows-latest` and `macos-latest` (matrix, by hand only) with the glob of `.mocharc.json`, `e2e-real/*.spec.ts`. That glob takes the files directly in `e2e-real/` and **not** `e2e-real/qa/*.qa.ts`. No edit of `.github/workflows/` is planned (H6's files); the two new `*.spec.ts` need none.

- `e2e-real/definitions.spec.ts` (new; **in the glob, so it runs on the three OS** when the workflow is dispatched: no `claude`, `fake` runtime): R9, R9b, R10, R11, R12, R13, R14, and the host half of R42.
- `e2e-real/org.spec.ts` (new; **in the glob, runs on the three OS**): R15, R16, R17, R17b, R18, R22 to R27, R46 (refusals), and the host half of R42 for `team.*`, `department.*`, `workflow_use.*`.
- `e2e-real/qa/v2-local.qa.ts` (new; **not in the glob, so it runs nowhere in CI**; macOS and `sqlite3` needed): R19, R20, R28, R29. A row of this file is never called CI-covered or Windows- or Linux-covered.
- `e2e-real/qa/v2.qa.ts` (new; **not in the glob, nowhere in CI**; one test at a time): R51, R52 only.
- Running them here: a mocha run under `HOME=$(mktemp -d)` passes `dataIsSafeToWipe` (section 2), so every class A mocha row, `definitions.spec.ts`, `org.spec.ts` and `qa/v2-local.qa.ts`, runs under a foreign HOME and never meets `~/.iketerm-dev`. One file, one grep, with the options `.mocharc.json` would have given put on the command line because `--no-config` drops them: `HOME=$(mktemp -d) APP_BINARY_PATH=<binary> npx mocha --no-config --node-option experimental-strip-types --exit --timeout 180000 e2e-real/<file> --grep <name>`.
- Class E has no login in a foreign HOME (the `claude` login lives in the real HOME and nobody logs in or out), so `qa/v2.qa.ts` runs on the real HOME, where `reset()` deletes `~/.iketerm-dev` and stops its host and the terminals it runs unless `IKETERM_E2E_RESET=1` is set, and with it set it does exactly that. So: only after P1 (the backup), **only with the PM's word** (`docs/v1-9-qa-report.md:69`), and with `IKETERM_E2E_RESET=1` and `--timeout 900000`. If the PM does not give the word, R51 and R52 are done by hand in the Dev app with `devbridge.py`, as V1-9 did, with no wipe.
- The Dev-app rows (T2, T5, T6, T9, T10, T11 and the PM's session) use `devbridge.py` and no mocha; they wipe nothing.
- Each test name says what holds, as a sentence.

### 5.2 Getting an older binary without touching the primary worktree (rows R1 to R8)

1. The repo has no git tags. The 0.0.20 release is commit `0f3dad60` (the docs commit `c7b50924` follows it); the host of rows R1 to R7 is built from `0f3dad60`. The commit of V2-4's store step 36 (R8) is resolved by the EM. The installed release app's own `iketerm-host` may be used for R1 if `iketerm-host version` prints a version at or below 0.0.20 (V1-9 did this with 0.0.19); otherwise build.
2. `git worktree add <outside-the-repo>/qa-old-host 0f3dad60` (the EM runs git; a path under `~/iketerm/workspaces/iketerm/`, never inside the repo and never `git checkout` in the primary worktree). Disk is tight (about 15 GiB free): read `df -h` before each build.
3. Build the old host first (cheap): `CARGO_TARGET_DIR=<scratch>/old-target cargo build --manifest-path <worktree>/src-tauri/Cargo.toml --no-default-features --bin iketerm-host`, in the background, with `<scratch>` outside the repo; the binary is `<scratch>/old-target/debug/iketerm-host`; delete `<scratch>/old-target` when the host rows are done. The old **Desktop** debug build (the CI command of P3, in its own target dir, deleted afterwards) is built only if free disk is at least 25 GiB **and** `0f3dad60` has the cargo feature `webdriver` (grep `[features]` of its `src-tauri/Cargo.toml` and the file `src-tauri/tauri.e2e.conf.json`). Without the feature mocha cannot drive that Desktop, so R3 and R4 become `devbridge.py` or by-hand checks (if its Dev build has the bridge, which is not read) or "not run on a real install". Below 25 GiB, R3 and R4 are "not run on a real install" and name the Rust test that covers them, `an_old_desktop_against_a_new_host_keeps_working` (`host/tests.rs:2853`).
4. A store at the newest step: run the HEAD host (same build, `--no-default-features --bin iketerm-host`) with `run --data-dir <scratch>/d`, make a Việc with a typed assignee through a HEAD app or frames, stop the host by the pid in `host.json` (never by name), copy the folder.
5. R1: run the old host on the copy; read the log for `host.db_failed`; compare `user_version`, `sqlite_master`, `store_floor` and the SHA-256 of `host.db` before and after; stop it by pid. A test shows "refuses the store" by that event and "left alone" by the equal reads.
6. R3: "leaves a ceiling intact" is shown by reading `agent_def.list` before and after the older Desktop's `role_save`: ceiling, budget and state equal, version plus one.
7. After the round: `git worktree remove` of the worktree and delete the scratch target (the EM).

### 5.3 Covered, say so, not repeated

| Covered | By | State |
| ------- | -- | ----- |
| Every store floor, refusal and `an_old_desktop_against_a_new_host_keeps_working` / `a_new_desktop_against_an_old_host_keeps_working` at the wire (AC2, AC24, AC37, AC64 to AC69, AC78, AC105 to AC108, AC115, AC145 to AC148, AC153) | Rust tests `store.rs:3209`, `host/tests.rs:2853`, `pty_host.rs:2889` and the per-AC tests | CI on three legs: run 50803799273, green on all six jobs at the commits after 558aaaee and d229fec7 (see the V2-8 row); V2-5 also green on three OS (`HANDOFF.md:9`) |
| The V2-6 screen on the mock (AC187 to AC221 except the manual list) | `e2e/agent-definitions.spec.ts`, `e2e/mock-agent-defs.spec.ts`, `src/lib/agentDefs.check.ts` | CI run 50492218608 green (`HANDOFF.md:7`) |
| The V2-7 screens on the mock (AC222 to AC262 except AC262) | `e2e/teams-uses.spec.ts`, `e2e/viec-assignee.spec.ts` | CI run 50728851096 green, six jobs (`HANDOFF.md:5`) |
| The V2-8 board on the mock (AC263 to AC295 except AC295) | `e2e/agent-board.spec.ts`, `e2e/viec-give.spec.ts` | Covered: V2-8 committed at 558aaaee; the CI test timeout went from 60 to 90 minutes at d229fec7 (IKE-353, the macOS job had been cut with 91 of 1455 e2e tests left); CI run 50803799273 is green on all six jobs: macOS e2e 1455 tests, 1032 passed, 423 skipped (capture specs), 0 failed; `e2e/agent-board.spec.ts` 95 of 95 |
| The terminal images step except the manual list (AC2 to AC57) | Playwright on the mock and Rust tests | CI per `HANDOFF.md:11` (not read further) |
| Clippy and neighbour suites on Windows and Linux (AC29, AC70, AC112, AC152) | `ci.yml` | three legs |

### 5.4 Order (cheap first; one cargo, one playwright, one mocha at a time; builds and long runs in the background)

1. P1, then P3 (one `cargo`/`tauri build` of HEAD with `webdriver`; background).
2. R30.
3. R1, R2 (host binary only; no app).
4. Existing specs as the regression of the start funnel and the forwarding, each one file, one at a time, under `HOME=$(mktemp -d)`, with `npx mocha --no-config --node-option experimental-strip-types --exit --timeout 180000 e2e-real/<file>.spec.ts` (the merged glob would run all of them; `--no-config` drops the options of `.mocharc.json`, so they are on the command line): `workflows.spec.ts`, `delegation.spec.ts`, `monitors.spec.ts` (its webhook test fails without a keychain, as in V1-9; report it as environmental), `tasks.spec.ts`, `runtime.spec.ts`, `host.spec.ts`, `app.spec.ts`. `remote.spec.ts` is not run (V2 forwards refuse a remote host; it needs `IKETERM_TEST_SSH`).
5. The new `definitions.spec.ts`, then `org.spec.ts`, each under `HOME=$(mktemp -d)`.
6. R5, R6, R7, R8 (older host started first; HEAD app on it).
7. R19, R20, R28, R29 (`qa/v2-local.qa.ts`, under `HOME=$(mktemp -d)`).
8. R3, R4 only under the conditions of 5.2 step 3 (free disk of at least 25 GiB and the `webdriver` feature at `0f3dad60`); otherwise "not run on a real install".
9. Every step that uses the PM's Dev app comes before any run of `qa/v2.qa.ts` (class E; `qa/v2-local.qa.ts` runs under its own HOME): P2, then `npm run dev:relaunch` in the background (P1 done, `secrets.json` copied aside), then T2, T5, T6, T9, T10, T11 with `devbridge.py`. The A rows of 4.3 are not repeated on the PM's Dev store (one check per row; "available" there asks the real audit key, which is R32).
10. The PM's session (R32 to R37, R21, T1, T3, T4, T4b, T8), with the Dev app.
11. R51, then R52 (haiku, one named test at a time, never more than one `claude` process at once), last of the local steps because it wipes the Dev store unless done by hand (5.1).
12. After the push: `gh workflow run real-app-e2e.yml`; read the run per OS (R42, R46, R48); the PM on other machines for the rest of D.
13. Stop every server and app started; restore `~/.iketerm-dev` from P1 if `qa/v2.qa.ts` replaced it.

### 5.5 Report

One table in `docs/v2-9-qa-report.md` (the EM's file, as `docs/v1-9-qa-report.md`): each row above with passed, failed, partly or not checked, platform, build and the reason; failures become bug tickets, not fixes. Unverified rows go to IKE-354 and the closing comment.

## 6. Out of scope

- Fixing anything found (a bug is a ticket; `bug-repro` first).
- Any new product row: every row above comes from a spec line cited in its Source.
- The host ticket IKE-351 (activity per agent), IKE-348, IKE-349, IKE-345 (an outside page in the main webview), and the open product questions of V2-7 and V2-8 (the action "Bắt đầu từ cách dùng này", D97).
- A real phone, Tailscale, reboot and locked screen (V1 rows; not V2).
- A release (only on the PM's request).
- Windows and Linux rows beyond what Q2 decides.

## 7. Decisions

Decided 2026-12-21; the three questions as the analyst asked them stay below for the record.

- **Q1 = (a) on conditions.** Chosen by the advisor under the PM's delegation of 2026-12-21. The older host is built from `0f3dad60` first, in its own target dir outside the repo, deleted afterwards. The older Desktop debug build is made only if free disk is at least 25 GiB and `0f3dad60` has the `webdriver` feature; otherwise R3 and R4 are "not run on a real install" and name `an_old_desktop_against_a_new_host_keeps_working` (5.2 step 3).
- **Q2 = (a).** Chosen the same way. CI only, by dispatching `real-app-e2e.yml` with the existing glob, which takes `definitions.spec.ts` and `org.spec.ts` and not `qa/*.qa.ts` (5.1). The Windows-only Rust test of R43 and R44 is a separate `rust-engineer` ticket, later. No edit of `.github/workflows/`.
- **Q3 = (a).** Chosen by the PM himself: the QA agent drives and the PM sits with the QA at the Mac. The Dev host is stopped and the Dev terminals closed only when the PM says so, after the backup of `~/.iketerm-dev` (P1).

### 7.1 The questions as asked

1. **The older Desktop (R3, R4) and the older host with teams but no `item_assignee` (R8).** (a) Build both in scratch worktrees: the v0.0.20 Desktop as a debug app with `webdriver` (one heavy build, a few GB, in the background) and the V2-4 host (cheap). (b) Build only the older hosts; accept `an_old_desktop_against_a_new_host_keeps_working` (`tests.rs:2853`) for R3 and R4, and record both "not run on a real install". (c) The PM runs the installed release app (0.0.20) by hand against a new host. **Recommendation: (a)**: V1-9 left the same rows "not checked" for lack of an older Desktop (`docs/v1-9-qa-report.md:73`), and this is the last round of the phase.
2. **Windows and Linux (class D).** (a) CI only: the new specs run on the three legs by `real-app-e2e.yml`; a Windows-only Rust test for R43 and R44 is a ticket for `rust-engineer`; keyboard, native dialogs and the Linux mounts (R45, R47, T7) stay "not checked" in the report. (b) The PM on a Windows PC and a Linux machine, with a checklist made from R43 to R47 and T7. (c) Record all of D as not checked. **Recommendation: (a)**, then (b) before the official release: this Mac cannot reach them, and CI already shows the host half.
3. **One session with the PM at the Mac (class C).** (a) One session, the QA agent drives and the PM answers the Keychain prompts, presses the keys of R33 to R35, picks the folder, pastes, clicks "Chép ảnh" and "Lưu ảnh…", and runs VoiceOver on the three new screens (R36); the recording of T8 is made in the same session; the PM also saves the Dev terminals and gives the word to end the Dev host for the R51 and R52 runs (`IKETERM_E2E_RESET=1`, 5.1), or says no and those two rows are done by hand in the Dev app. (b) The PM does the rows alone from a checklist. (c) As (a) without VoiceOver and T8 (the specs ask for the keyboard path only; `HANDOFF.md:3` adds the screen reader; AC42 asks for a recording on the reference laptop). **Recommendation: (a)**: a prompt that appears while the QA agent drives needs the PM there anyway.

No fourth question: the real `claude` rows use haiku only and run in the p9 way (`e2e-real/qa/p9.qa.ts`, real HOME, with the PM's word), the old host is one binary for every floor, and the 4,000-card row is report-only.

## Results of class A (2026-12-21)

Status words: PASS, PASS partly, stated limit observed, not run. Platform macOS; mocha under a foreign HOME, one file at a time: `definitions.spec.ts` 8 passing (2 m), `org.spec.ts` 12 passing (57 s), `qa/v2-local.qa.ts` 4 passing (23 s); prettier and oxlint clean on the four files. These are the results of the QA report after the review fixes, as the coordinator gave them to the analyst; the analyst ran nothing. The QA report is the record.

| Id | Result | Note |
| -- | ------ | ---- |
| P1 | PASS | `secrets.json` does not exist in `~/.iketerm-dev`, so none was copied; the rest of the backup is as the row says |
| P2 | not run | The Dev app was not running; the Dev store reads `user_version` 37, which is HEAD's step |
| P3 | PASS | A debug build with the `webdriver` feature; `host.spec.ts` 4 passing |
| R9 | PASS | Host: the rule is void with the reason `workflow` and no run. Screen: only the confirm sentence that contains "mất duyệt" was seen; the void line on the Việc board was not read |
| R9b | PASS | Through the host |
| R10 | PASS partly | The `stop-automatic` line, the rule's next start made no run, and a hand start is not refused for the stop (`switch.rs:297`). Not exercised: "stops a rule-started run under a definition" (a rule starts on the `claude` runtime, `engine.rs:445`; a rule over an available `fake`-runtime definition is refused at approval): class E or stays "not checked". The order of refusals is covered by the Rust test only |
| R11 | PASS | On the screen |
| R12 | PASS (host only) | A stale hash is refused with the host's text and the rule stays unapproved; the host refuses with no code; the screen's own send was not read |
| R13 | PASS partly | The screen reads "Quy tắc không chạy: agent chưa Sẵn sàng", with no tool word and no `agent_off`. The `agent_ceiling` refusal of a column rule's start is **not reachable**: after a ceiling change the rule reads void with the reason `workflow`, and a new approval is refused `invalid_args`. The row stays partial |
| R14 | PASS | On the screen |
| R15 | PASS | On the screen |
| R16 | PASS (host only) | |
| R17, R17b | PASS (host only) | The refusal code exists; the texts are "còn cách dùng quy trình" and "còn Việc giao cho mục này". The delete confirm and its refusal line were not driven on the screen |
| R18 | PASS | Through the host: five bad folders answer `invalid_args` with item number 2 and no path; a symlink is stored as its canonical path |
| R19 | PASS | A differently-cased spelling starts on the default case-insensitive APFS volume (the real path returns the stored case); the refusal branch is unreachable on this volume |
| R20 | stated limit observed | The host accepts a `cwd` on a disk image mounted inside an approved folder (its own volume, the device numbers differ; spec line 2389). Hardening is a host ticket (IKE-355, the EM opens it); the PM decides later. The link swapped in after the save passes |
| R22 | PASS | On the screen; the 7-day window is shown by the `eval_stats` request with `days: 7` |
| R23 | PASS | On the screen. It failed once (card absent after 20 s) before the reload-race fix, then passed in later full runs; the cause is assumed to be the reload race (the macOS driver's refresh does not wait), not proven |
| R24 | PASS | On the screen; the allowlist has `session_search` from the page's command palette (`App.tsx`) |
| R25 | PASS | On the screen |
| R26 | PASS | On the screen |
| R27 | PASS | On the screen; the Việc was closed elsewhere, so its status stays cancelled |
| R28 | PASS | With a step the row omits: a move to terminated seals the record before `role_delete` (otherwise `role_delete` is refused "host.db có một định nghĩa không đọc được") |
| R30 | PASS | `design.mjs --check` exits 0 with 347 frames; the frames `framework.role.def*` and `.push` are in `manifest.js` |
| R42 (host half) | PASS | Rows are unchained when `keyKind` is none; with a key store the test expects `keyed` true and the chain verdict ok, and without one `cannot_verify` |
| R29 | PASS (report only) | 4,000 Việc made in 3.7 s; `host_item_board` with no limit gives 50 cards in 11 ms; all 4,000 by cursor, 200 at a time, 21 pages in 529 ms; the first card on screen 1,118 ms after the click |
| T2, T5, T6, T9, T10 | not run | They wait for the PM session |
| T11 | not run | No `imgcat` on this Mac; nothing installed |

Other findings: `monitors.spec.ts` fails with "Không có kho khóa" under a foreign HOME; that is environmental (no login keychain), as in V1-9.

Mutation checks (QA, on temporary copies of the specs, deleted afterwards): R9 (an inverted expectation only, a weaker check), R11, R17 and R26 failed as intended. The other 25 rows are not mutation-checked.

Open items. Not shown: any rule-started run under a definition; any Windows or Linux leg; fail-without-change of 25 of 29 rows.

### Results of the by-hand CI run (2026-12-21 and 2026-12-22)

- Run 50844544864 (415a632a): three legs red. Linux was cut at its 1500 s mocha limit in the last spec with 46 passes and no failure (the limits are now 2400 s and 60 minutes, fab36078). Windows R24 saw `pty_write` from the terminal view, a watch that was too wide. macOS R42 expected the wrong chain verdict. Both were test faults, fixed in 3e4822bc.
- Run 50852390607 (3e4822bc): `real-app-e2e` green on all three legs, `48 passing` on each: Linux 26 min, macOS 9 min, Windows 6 min. The new specs `definitions.spec.ts` and `org.spec.ts` therefore ran on Windows and Linux against a real host: R9 to R18, R22 to R28 and R42 (host half) are run on all three systems. On macOS with a key store the chain verdict reads `cannot_verify` with range `restarted` for the first rows of a fresh host (not a product fault: `verify` returns `ok` only with no range at all).
- Not covered by that run: `qa/v2-local.qa.ts` (R19, R20, R28 sqlite step, R29: macOS only, outside the glob), the Dev-app rows, classes B, C and E.

### Results of class B (2026-12-22)

Spec `e2e-real/qa/v2-old-host.qa.ts` (not in the CI glob; needs local binaries from `OLD_HOST_BIN` and `V24_HOST_BIN`, skips a part when unset), under a foreign HOME: `5 passing (36s)`. Old host: the installed release app's own `iketerm-host` (`version` 0.0.20), always with `run --data-dir`; the release app itself was never launched and the PM's `~/.iketerm` was never opened. V2-4 host: built from 468ca8b4 in a worktree outside the repo (removed after).

- R1 PASS: the log holds `host.db is version 37, newer than this host knows (32)`; `user_version`, `sqlite_master`, `store_floor` and the SHA-256 of `host.db` equal before and after. Condition: the copy's WAL is checkpointed first (`PRAGMA wal_checkpoint(TRUNCATE)`), and reads use `immutable=1`. On an unclean copy (rows still in `-wal`) the old host's open folds the WAL into `host.db`, so the file's SHA-256 changes; rows were not compared on that run. Read as SQLite's own recovery on open, not proven.
- R2 PASS: `work_items` equal before and after (the copy holds `assignee_kind='agent'`); the old host added no `item.` event.
- R5 PASS: the HEAD app joined the running old host (same pid in `host.json`); the Roles screen has no definition section, notice, button or message once the read ends (it shows "Đang đọc định nghĩa agent…" first, then hides it); a Role saved and kept after a reload.
- R6 PASS: Framework has no "Đội và phòng ban" and no "Cách dùng quy trình"; the Việc dialog has the "Người làm" text box and no picker. Note: the first run took 17 s and "Việc mới…" had to be pressed again before the dialog opened; cause not found.
- R7 PASS: the layout switch has no "Bảng agent".
- R8 PASS: on the V2-4 host the picker showed once; after Save the one line of AC247 showed, the title was kept, the text box returned empty and the picker went off; `host_item_create` sent once; a text assignee saved; card, board and detail loaded.
- R3, R4: not run yet (older Desktop driven by hand; the PM session).
- Not shown: fail-without-the-change for these rows; Windows and Linux legs of class B.

### Results of the PM session on this Mac (2026-12-22)

ikeTerm Dev rebuilt from HEAD (`npm run dev:relaunch`) after a backup of `~/.iketerm-dev` to `~/iketerm-backups/dev-2026-12-22`. P2 PASS: the Dev host started with the new build (pid 33484) and reads the V2 commands. Native input was sent with `agent-desktop` after the PM granted Accessibility to ikeTerm. That grant first failed: the release app is only linker-signed ad hoc, so the stored grant matched an older build (tccd: "Failed to match existing code requirement"); fixed for this session by `tccutil reset Accessibility vn.ikeha.iketerm` and a new grant; the lasting fix is IKE-356 (sign with a stable self-signed identity, PM's choice). One early key sequence of the EM went to a window it could not see; after that every key was sent only after a check that the Dev main window had focus.

- R32 PASS partly: on the Dev host (key kind `keychain`) the rows of `agent_def`, `team` and `department` written by a QA Role, definition, department and Đội (all removed after) are keyed, and `host_audit_verify` reads `ok` with no range. `workflow_use` was not written on Dev (it is keyed on the macOS CI runner, R42). Whether a Keychain prompt showed was not recorded.
- R37 PASS: the native folder dialog of a new use opened and the folder the PM chose reached the form (`/Users/ikeha/Documents/AI/`, with a trailing slash); the form was cancelled, nothing saved.
- T1 PASS: a 24x24 PNG on the clipboard pasted into a Dev tab (the paste came through the app's Edit menu) shows the strip "Open pasted picture 1" and types the quoted path `~/.iketerm-dev/paste/clipboard-….png`; the line was not run.
- T2 PASS (also with a real Esc: focus returns to the terminal input). T3 PASS with a real key press on "Copy picture": "Picture copied.", `clipboard info` lists `«class PNGf»`; a synthetic DOM click is refused by WebKit (`NotAllowedError`), as a user gesture is needed. T5, T6, T9 PASS.
- T10 FAIL (bug IKE-357): switched off, a printed picture draws nothing and the tab shows the off line; switched on again, nothing draws in the open tab (no `canvas.xterm-image-layer`; the addon's renderer has no canvas) until the app reloads.
- R33 partly: Tab reaches the Role editor's controls in order and leaves the page after "Make a definition"; the definition fields, the "Chưa dùng" group and Esc on its confirm were not reached (no Role has a definition, and making one writes).
- R34 partly: "Teams and departments" Tab order and its edit form (Enter opens, Tab walks the fields, Enter toggles "Pick repos") work; the Việc dialog's assignee kinds are reached by Tab and chosen by Space, Esc closes the dialog with focus back on its opener and nothing saved. The kinds are toggle buttons (`aria-pressed`), not a radio group, so arrows do not move between them; entries were all disabled (no agent Ready), so not walked.
- R35 partly: the layout switch is walked by Tab and switched by Space (the board shows its rows); arrows do not move inside it. The give dialog and the leave-backlog question were not reached (both agents Ended; a give is a write).
- Not done: R36 (VoiceOver), T4 (save panel), T8 (screen recording), R21 (network share), R3 and R4 (the release app was not started on a throwaway HOME), R51 and R52 (real `claude`).

### Results of class E (2026-12-22)

With the PM's word: the Dev app was quit, its host stopped by pid, and `~/.iketerm-dev` moved aside whole; `e2e-real/qa/v2.qa.ts` (new; refuses to start when `~/.iketerm-dev` exists or `IKETERM_E2E_RESET` is not 1) ran on the real HOME with the webdriver debug build, one test at a time; then the test store was removed, the Dev folder moved back, and the Dev app reopened. The Dev audit chain read `ok` with no range before and after, so the Keychain key of the Dev folder was not replaced.

- R51 PASS: the claude child's arguments carry `--model claude-haiku-5-5 --max-turns 2 --max-budget-usd 0.05`; the run ends `done`, the Execution `exited`, `succeeded`, cost 0.00601 USD. The Execution reports 3 turns against `--max-turns 2` (reported, not asserted, as the row says; the CLI's own turn count).
- R52 PASS: a bound repo agent (`.claude/agents/qa-one.md` in a clone of the QA sandbox repo) runs with `--model claude-haiku-5-5`, `--agents` and `--agent qa-one`; the run ends `done`, `succeeded`, 3 turns, cost 0.00537 USD.
- Only `claude-haiku-5-5` ran; no login, logout or credential command ran.

## 8. Defaults the analyst took, not asked

- One older host (v0.0.20) stands for the floors of V2-1 to V2-5; per-step floors are proven by their Rust tests only.
- The audit rows with a real Keychain are class C (a rebuilt debug host can prompt); the by-hand test `a_real_login_keychain_holds_the_audit_chain_key_of_a_fresh_data_folder` already exists and is run in that session.
- A real keystroke, a native dialog and a clipboard write that needs a user gesture are class C: the QA agent has no Accessibility permission (`HANDOFF.md`, kill-switch step: `osascript` has none), and a JavaScript event is not a real key or click.
- "Third-party `imgcat`": run only when `command -v imgcat` finds one; the QA agent downloads and installs nothing (a skill or tool from outside passes `security-reviewer` first). Otherwise the row of `HANDOFF.md:11` is reported "not checked".
- A row of the sources with no observable of its own (R51, R52, R29) has one chosen here and marked **[default]** or "report only".

## 9. Counts

64 criteria, each id once: P 3 (P1 to P3); B 8 (R1 to R8); A 29 (R9, R9b, R10 to R20 with R17b, R22 to R30, T2, T5, T6, T9, T10, T11); C 12 (R21, R32 to R37, T1, T3, T4, T4b, T8); D 10 (R42 to R48, T7, T7b, T7c); E 2 (R51, R52). Row numbers are not contiguous (R21 sits in class C; R31, R38 to R41, R49 and R50 do not exist).
