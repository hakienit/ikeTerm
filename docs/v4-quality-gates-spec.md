# V4: Kiểm tra do hệ thống chạy (IKE-408)

Status: written 2026-12-25. The PM answered Q1 to Q4 the same day. V4-1 (IKE-411) is designed in section 11 and waits for nothing. V4-2 (IKE-412) is designed in section 10; its runner waits for the trial of 10.3. V4-4, V4-5 and V4-6 are designed in sections 12, 13 and 14 (2026-12-27); security's conditions of the same day are in them, and their tasks and open points are in section 15. What is built is in `HANDOFF.md`. On 2026-12-27 the criteria AC30, AC33 to AC36, AC45 and AC47 were amended to match sections 12 to 15 (each has a line "Đổi 2026-12-27"), AC50 was split from AC45, and AC51 to AC63 were added for the QA round of V4-2, and AC64 for the push of `wfrun.updated`. On 2026-12-28 the PM's answers to P5 to P11 were written in, and the amendments after the review of R9 (12.1, 12.2, 12.4, 15.1).

## Quyết định của PM (2026-12-25)

- **Q1 (a). "Xong" khi một kiểm tra bắt buộc không đạt, chưa chạy hoặc đã cũ:** chặn, kèm lối "Đóng dù chưa đạt" có hỏi lại và được ghi lại. Bỏ: chặn hẳn (kiểm tra hỏng vì môi trường thì phải tắt "bắt buộc" rồi duyệt lại); chỉ hiện kết quả ("Xong" không đảm bảo gì).
- **Q2 (a). Kiểm tra tự chạy** sau mỗi Lượt giao thành công mà nội dung thư mục chưa có kết quả, ở mỗi chặng quy trình có yêu cầu, và khi bấm. Bỏ: chỉ ở chặng và khi bấm; chỉ khi bấm.
- **Q3 (a). Trên máy không rào được, kiểm tra theo đúng việc nó kiểm:** việc giao bằng tay (hoặc bước của Plan đã duyệt) thì chạy và ghi "Không rào"; việc tự động chỉ khi công tắc cho phép của host đang bật. Giá đã nhận: kiểm tra chạy mã agent viết với toàn quyền của bạn, như chính agent đó đã chạy. Bỏ: chỉ khi bấm và hỏi mỗi lần; không chạy.
- **Q4 (a). Kiểm tra của chặng không đạt:** người sửa của vòng sửa nhận đầu ra của lệnh (đóng khung là dữ liệu), tối đa số vòng đã đặt; hết vòng hoặc không có vòng sửa thì lần chạy quy trình thất bại và "Chạy tiếp" được. Bỏ: luôn thất bại và chờ.

## 1. Goal

A repo has a short list of check commands (typecheck, lint, test, build) that the owner approves.
The host runs them itself; an agent's word is never the result.
A result belongs to the exact content it checked.
A workflow stage can require checks to pass.
"Xong" of a Việc takes them into account.

PM, 2026-12-25: "làm task mới". Plan row V4: "The host runs typecheck, lint, test, build; completion needs them to pass" (`docs/product-goal-v3-plan.md:64`). Built on the stage model, not the graph (D-V05-4). Size L (`docs/v3-architecture-proposal.md:505`).

## 2. Today and after

| What the owner sees | Today | After V4 |
| ------------------- | ----- | -------- |
| Whether agent work passes the tests | The agent says so, or the owner runs them by hand | A "Kiểm tra" part on the Việc and the Task, with a result per command |
| A workflow stage | Ends when its steps answer, then its approval | Also needs its required checks, before the approval and before a push |
| "Xong" | Needs no run going | Also looks at required checks (Q1) |
| The command | One install and one compare command for all repos, or a guess from the repo's files | A list per repo, approved by the owner |

Read in code:

- Stages have steps, a fix loop, an approval label and a push flag; no check (`src-tauri/src/host_proto/workflow.rs:92-109`; `host/tasks/engine.rs:1055-1165`). `Stage` refuses unknown fields.
- A failed or cancelled run goes on with "Chạy tiếp từ bước hỏng": succeeded stages and steps stand (`host/tasks/engine.rs:528-573`).
- "Xong" is written by one function (`host/tasks/items.rs:519-529`, G4).
- The host has **no fence of its own for a command**: the fence is what Claude Code applies to a run (`host/runtime/claude/sandbox.rs`); the other uses of a sandbox tool there are a probe and tests. A command Task is a terminal, unfenced.
- Work the owner started by hand (the Desktop, a step of an approved Plan) is not refused for a missing fence or by "Dừng mọi việc tự động" (`sandbox.rs:417-421`, `host/tasks/switch.rs:299-305`).
- The Desktop can run a compare command through a shell with a 300 s limit (`src-tauri/src/git/checks.rs:25-82`); no screen was found that calls it. Commands are guessed from fixed strings (`:84-125`). "New task" runs the post-create or guessed install command when its box is ticked (`src/App.tsx:607-625`); Giao runs neither (`docs/v1-5-board-actions-spec.md:74`).
- The host already runs approved argument lists for monitors, at most 300 s (`src-tauri/src/fetch.rs:78-94`), and voids an approval when what was approved changes (`host/tasks/monitors.rs:230-265`).
- The host commits only for a push (`src-tauri/src/git/review.rs:566-571`), so agent work is usually uncommitted.
- The run limit counts headless lần chạy only (`host/store.rs:1819-1822`); the host stays up while a run or a terminal is alive (`host/mod.rs:160`).

## 3. Stories

- As the owner, I can write and approve the check commands of a repo, so that only what I agreed to runs.
- As the owner, I can run them on an agent's work and see pass or fail from the host, so that I do not rely on the agent's word.
- As the owner, I can see that a result is out of date, so that I do not trust a pass of older code.
- As the owner, I can have a workflow stage wait for checks, so that unchecked work does not move on.
- As the owner, I am stopped before I close a Việc whose checks did not pass, so that I do not do it by mistake.

## 4. Words and states

A check is a "kiểm tra", never a "gate": a gate is a person's approval. In Vietnamese sentences of the UI a gate is "điểm chờ duyệt" and a workflow is "quy trình", never "workflow" (PM, 2026-12-28; Đổi 2026-12-28).

| State | When | Counts for "Xong" and a stage |
| ----- | ---- | ----------------------------- |
| Chưa chạy | in the list, and never run in this folder (the word: advisor, on the PM's delegation, 2026-12-26; not a stored state) | no |
| Chờ chạy | waits for a place, for a lần chạy in the folder to end, or for a typed port | no |
| Đang chạy | the command runs | no |
| Đạt | exit code 0, content unchanged since | **yes** |
| Không đạt | another exit code, or the command could not start | no |
| Quá giờ | stopped at its time limit | no |
| Đã dừng | by the owner or "Dừng mọi việc tự động" | no |
| Mất liên lạc | the host restarted while it ran | no |
| Không chạy | refused: approval gone, no fence, folder gone; the reason is shown | no |
| Cũ | it was "Đạt" or "Không đạt", and since then the content, the command or the approval changed, or the content cannot be measured (`stale`, 10.7) | no |

A repo with no approved check has no state: nothing runs and nothing is blocked. A result never moves a Việc (G0).

## 5. Decisions

Already decided elsewhere, not asked:

- A check command comes only from the definition the owner approved, stored on the host outside every worktree, per repo folder approved at the Desktop, never per repo id (`v3-architecture-proposal.md:211`, `:318`, `:483`).
- **The approval binds the command, not what it runs.** An approved `npm test` still runs the script of the repo's `package.json`, which an agent can edit. Hence the fence and AC24.
- Checks run fenced wherever the host can fence (security rule 11, `docs/product-goal-v3-security.md:280`).
- A command is a list of arguments, no shell (`v3-architecture-proposal.md:325`).
- A phone close is never an approval (D-V04-8).
- An old Desktop cannot open a workflow with a required check (EM default O3 a, `:463`). The older host refuses the store (`:483`).

Defaults proposed by the analyst; the PM has not rejected them (đề xuất của analyst, PM chưa bác):

- A running check takes a place of the run limit, and a host runs one check at a time.
- No automatic retry. "Chạy lại" is by hand; a pass after a fail on the same content counts and says so.
- The time limit is per check, 10 minutes unless set, 1 to 60.
- "Digest of the output" is read as: a fingerprint of the whole output, plus its last 8 KiB, filtered of secrets, kept to show.
- The last 10 results of a check in a folder are kept, at most 30 days.
- A phone cannot close a Việc whose required checks did not pass.
- A check's approval is void when a host that could not fence becomes able to, as monitor rules are.

## 6. Steps

| Step | What | Size | Needs |
| ---- | ---- | ---- | ----- |
| V4-1 | The check list of a repo and its approval (host, Settings) | M | plan D1 (built) |
| V4-2 | Run a check on a press: the host's fence for commands, states, output, out of date | L, **high risk** | V4-1 |
| V4-3 | The "Kiểm tra" part on the Việc and the Task | M | V4-2 |
| V4-4 | Run by itself after a Lượt giao; places, stop, restart | M | V4-2, V3-4 |
| V4-5 | A workflow stage requires checks; the fixer | M | V4-4 |
| V4-6 | "Xong" looks at the checks | S to M | V4-3 |
| V4-7 | The one QA round | S | all |

`security-reviewer`: V4-1, V4-2, V4-4, V4-5, V4-6. Each criterion is checked by a Rust test on the three systems unless it names another check.

### V4-1: the check list and its approval

- **AC1.** Cài đặt has, for a repo and a host, a list of checks, each with a name, a command, a time limit and "bắt buộc" (on by default); and one optional "Lệnh chuẩn bị" (an install, for example). Check: Playwright.
- **AC2.** With no list, the screen of a repo on this machine offers the test and install commands the app already guesses, never a text copied from a repo's file; for a remote host it offers none. Nothing is saved or run until "Lưu và duyệt". Check: Playwright.
- **AC3.** The question of "Lưu và duyệt" shows every command exactly as it will run; on a host that cannot fence it adds "Máy này không rào được lệnh kiểm tra: mã trong thư mục sẽ chạy với toàn quyền của bạn." **Đổi 2026-12-29:** not on a Linux host that runs no check (`os` `linux`, `canRun` false), on the card or in the question: nothing runs there. Check: Playwright.
- **AC4.** A command with `&&`, `||`, `|`, `;`, `>` or `<` outside quotes is refused: "Mỗi kiểm tra là một lệnh, không nối hay chuyển hướng."
- **AC5.** No file in the repo or a worktree can add, change or remove a check.
- **AC6.** Only a proven Desktop saves or approves; every other caller gets `forbidden`. Check: the role table test.
- **AC7.** A change of a name, a command, its time limit, "bắt buộc" or the preparing command takes effect only with a new "Lưu và duyệt". Until then the screen marks it "Chưa lưu", and the list the owner approved stays as it was. No command stores a change without an approval. Check: a Rust test, and Playwright for "Chưa lưu".
- **AC8.** The list applies to the approved folder, and to a worktree only when it is a worktree of that repo under the app's workspaces folder. Check: the approved folder with V4-1; the worktree rule with V4-2, where a check starts.
- **AC9.** When a host that could not fence becomes able to, approvals given before are void.
- **AC10.** An older host: the screen says "Host này chưa chạy được kiểm tra. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới." Check: Playwright.

### V4-2: one check, on a press

- **AC11.** A fenced check cannot read the host's token, database, keys or secret files, nor `~/.ssh`, and reaches only the domains a run may reach. Check: a command that tries, and fails, on macOS and Linux; a machine that cannot fence reports the test as skipped, never as passed.
- **AC12.** A check gets the environment of a run: the allowed variables only, no API key, no `CLAUDE_CODE_*`, no forge token.
- **AC13.** On a host that cannot fence, a pressed check runs and its result reads "Không rào" (Q3). Check: a Rust test of the result; its words on the screen with V4-3, Playwright.
- **AC14.** Exit code 0 gives "Đạt"; any other "Không đạt" with the code; a program that does not exist gives "Không đạt" with the reason.
- **AC15.** At its time limit the check and the processes it started are gone, and it reads "Quá giờ". One kind can remain on macOS, and on Linux without a fence: a process that made a session of its own and whose parent has ended (a double fork, as a build daemon does). Check: on the three systems, a command that starts a child and waits; on macOS and Linux also a child in a session of its own whose parent still runs.
- **AC16.** A check can be stopped; it and its children are gone and it reads "Đã dừng".
- **AC17.** The result keeps: command, approval, time, duration, exit code, a fingerprint of the content, a fingerprint of the output and its last 8 KiB through the secret filter of the run record (`docs/v3-home-operations-spec.md` 4F). Check: a canary key printed by the command is absent from every file the host writes.
- **AC18.** No word of the output is in the event log or in a task push. The events of a check carry the Việc (`corr`) and, in `data.execution`, the lần chạy it checked (`cause` holds only an event id, so it is not used for this).
- **AC19.** "Cũ" is about the folder's content alone, compared with the content when the check started: a tracked file that changes, or a file git does not ignore that appears or goes, makes the result "Cũ". A commit of the same content, the push gate's too, does not (two rare exceptions, on the safe side: 10.5). Ignored files do not count.
- **AC20.** A check whose command changed such files reads "Cũ" at once, with "Lệnh đã đổi file, hoặc không đo lại được nội dung." (the second half: the content could not be measured again after the command, which counts as changed).
- **AC21.** A check does not start while a lần chạy goes in its folder: it reads "Chờ chạy". A lần chạy that starts during a check makes the result "Cũ".
- **AC22.** The preparing command runs before the first check of a folder where it has not yet succeeded; when it fails, the checks read "Không chạy: chuẩn bị không đạt". On Linux too since 2026-12-29: trial 3 (10.3) passed there; without `socat` a fenced check has no network, and a command that needs it works only from filled caches.
- **AC23.** Measuring "Cũ" runs no program named by the repo's own git settings. Git LFS with its standard filter values is accepted: `git-lfs` is the owner's own program (10.5).
- **AC24.** When the work changed a file that decides what a check runs (`package.json`, `Cargo.toml`, `Makefile`, `go.mod`, `pyproject.toml`), the result shows "Tác tử đã sửa {file}: nó quyết định kiểm tra chạy gì."

### V4-3: on the screen

- **AC25.** The Việc page and the Task view show "Kiểm tra": each check of the repo with its state word of section 4, how long ago, "Chạy kiểm tra" (all) and "Chạy lại" (one). Check: Playwright.
- **AC26.** A result opens to the command, the folder, exit code, duration and the kept output as plain text: no link, no markup, control characters visible. Check: Playwright with a tag and an address in the output.
- **AC27.** The screen reads the results, and "Cũ" is measured, when it opens, on each push of its folder (10.7), when a lần chạy in the folder ended, when the host is ready again and on "Làm mới"; never as time passes. One push is one read; what is told while a read is out gives one more read after it, however much it was. Check: Playwright, the mocked host counts the reads.
- **AC28.** A repo with no approved check reads "Repo này chưa có lệnh kiểm tra" with a way to Cài đặt. Check: Playwright.
- **AC29.** Every control works with the keyboard alone, and every new text is English when the app is in English. Tab goes to "Chạy kiểm tra", "Làm mới", then for each row its button, "Lệnh và đầu ra" and the open output, which the arrow keys scroll. The button of a row is read with the name of its check. "Chạy lại" turns into "Dừng" and back in place and keeps the focus. A button that goes off while it has the focus keeps the focus too. A status region reads each change of a state word once, with the name of the check; it is silent on the first read and never reads the output. Check: Playwright.

Draft: `docs/ui-sandbox/2026-12-26-checks-on-the-viec.html`. Decided (advisor, on the PM's delegation, 2026-12-26): the three points below, the word "Chưa chạy" for a check that never ran (section 4), and the additions to the contract that this screen needs (10.7).

- **Place (A).** On the Việc page the part stands under "Lượt giao" and above "Lần chạy"; on the Task view above "Các lần chạy".
- **English** words reuse the entries `src/lib/en.ts` already has.
- **The header keeps its badges** (how many "bắt buộc" are not "Đạt", "Bắt buộc đã đạt", "Đang kiểm tra"), and "Chạy kiểm tra" is off while a check of this folder waits or runs.

Settled after the e2e tests were written (architect, 2026-12-27). Where this and the draft differ, this holds:

- **"Đạt" with "Không rào" counts**, in the badge "Bắt buộc đã đạt" as everywhere: section 4 counts "Đạt", and Q3 (a) accepted the unfenced run. "Không rào" stays on the row.
- **The focus stays on a button that goes off** (`aria-disabled`, not `disabled`). The draft moved it from "Chạy kiểm tra" to "Làm mới"; a focus that jumps by itself is worse, and the rows do not do it.
- **A stopped row** reads "chạy được {time}" ("ran for {time}") before how long ago, when its command had started; one stopped while it waited has only how long ago.
- **A list to approve again** reads "Cần duyệt lại." and then a sentence of 11.6, with the way to Cài đặt:

  | `void` | Vietnamese | English |
  | ------ | ---------- | ------- |
  | `changed` | Cần duyệt lại. Danh sách hoặc thư mục repo đã đổi từ lúc duyệt. Xem lại rồi duyệt lại. | Needs approval again. The list or the repo folder changed since the approval. Read it again, then approve it again. |
  | `fence` | Cần duyệt lại. Host này giờ rào được lệnh kiểm tra. Xem lại danh sách rồi duyệt lại. | Needs approval again. This host can fence check commands now. Read the list again, then approve it again. |
  | `network` (Đổi 2026-12-28, P9) | Cần duyệt lại. Danh sách được duyệt trước khi lệnh kiểm tra có quy định về mạng. Xem lại rồi duyệt lại. | Needs approval again. The list was approved before check commands had a rule about the network. Read it again, then approve it again. |

- **The line above the output** has two forms. The whole output was at most 8 KiB (`outputBytes`): "Toàn bộ đầu ra, đã lọc khóa bí mật." ("The whole output, secrets filtered out."). Longer: "{kept} cuối trong {size} đầu ra, đã lọc khóa bí mật. Mở ra ở dòng cuối." A command that printed nothing has neither line nor box.
- **The card in Cài đặt** still says "Bản ikeTerm này chưa chạy kiểm tra; danh sách được giữ cho bản sau.", in the saved line and in the question. Both go once checks run: 11.6 has the rule, F2 the change, and Q2 the old `e2e/checks.spec.ts`, which asserts the sentence.

From the contract (10.7), for this screen:

- **Reasons.** The page shows the host's `message` as plain text and writes no sentence from `reason`. Its own sentences are those for `stale`, `waitsFor`, "Mất liên lạc", "Không rào" and AC24.
- **Why a check waits** is `waitsFor`, never a guess: the page does not see the checks of other folders, nor every lần chạy. `run`: "Chờ lần chạy trong thư mục kết thúc". `check`: "Chờ host rảnh: mỗi lúc một kiểm tra". `port`: "Chờ cổng đã khai được trả lại". Absent, or a word the page does not know: only "Chờ chạy".
- **"Dừng"** on each waiting or running row, the preparing command's too, is `check.stop` with the row's `id`.
- **"Chạy lại" and "Chạy kiểm tra" are off** by `list.state` `void` and by `folderGone`, not by the `reason` of the last row: after a new approval that row still says `approval`, and running again is right.
- **Three states of the draft change:** `gone` keeps its "Chạy lại", since such a row is shown only while the list has a check of that name; under a list to be approved again, and in a folder that is gone, a result reads "Cũ" ("lần trước: Đạt"), not "Đạt", because it does not count.

### V4-4: by itself

- **AC30.** When the lần chạy of a Lượt giao that is one Task ends "Xong", every approved check of its folder, optional ones too, that has no ended result for the folder's content and its command is queued once (Q2). An ended result is "Đạt", "Không đạt", "Quá giờ" or "Đã dừng"; "Mất liên lạc" and "Không chạy" are none, so they are asked again. A failed or cancelled lần chạy, a terminal and a Plan's proposal queue none. A step of a workflow run or of a Plan queues none: the run, or the Plan, queues the checks once for its folder when it ends "done". Content that cannot be measured queues every check, and each reads "Không chạy" with its reason. In the repo's own folder, when the list has a "Lệnh chuẩn bị", nothing is queued by itself until the owner pressed it there and it passed; a worktree of the repo is queued at once. Check: a Rust test for each row of 12.1 and for the repo's own folder.
  - Đổi 2026-12-27: before, "every approved check" after any "Xong", with no rule for a Plan, optional checks, what counts as a result, or the repo's own folder. Now 12.1 and C7 (taken by the EM, asked as P5).
- **AC31.** With the app closed, queued checks run and their results are there when it is opened. The host does not end while a check runs or waits.
- **AC32.** At most one check runs per host. With a run limit set, a running check is counted as going, and a lần chạy over the limit waits as today. With a limit of 1, a run with a required check and a fix loop still ends.
- **AC33.** A queued check counts as started by whoever started the work it checks: the Desktop, or a step of a Plan the owner approved, is by hand; any other name, or none, is not. A pressed check counts as the owner's, and so does a waiting or running one that a press reaches; only a host restart takes it back to not by hand. After a host restart a waiting check counts as not by hand until it is pressed. Check: a Rust test for the cases of 12.2 (a press on a waiting row, the end of work by hand, a restart twice).
  - Đổi 2026-12-27: added who is by hand, that a press is one way only, and the restart (C4, C5; asked as P5). Before, the text had neither.
- **AC34.** "Dừng mọi việc tự động" stops the checks of work not started by hand: a waiting one reads "Đã dừng cùng mọi việc tự động.", a running one is stopped as by "Dừng", and none is queued for such work while the switch is on. The stop is done and is not undone when a check cannot be stopped or written. A preparing command follows its check. Checks of work started by hand, and pressed checks, go on. Turning the switch off again queues nothing again by itself for what was stopped (a workflow stage asks again, 13.2), and is refused while a check of such work still has a process. Check: a Rust test for each cell of 12.4.
  - Đổi 2026-12-27: "removes" is "stops": the row stays as "Đã dừng", reason `stop`, so the owner sees it (12.4). Added the re-arm and that the stop never waits for a check (C17).
- **AC35.** After a host restart a check that was running when the host died reads "Mất liên lạc"; one that was running when the host ended in order reads "Đã dừng". Neither is run again by itself. A waiting one stays and counts as not by hand (AC33). It starts only when the approval and the fence were read again, AC36 allows it, and no process of the old host is left, neither of a check nor of an agent; until then it reads "Chờ chạy" and can be stopped. Check: a Rust test for the restart column of 12.4.
  - Đổi 2026-12-27: added the clean end ("Đã dừng", as `checks_halt` and `check_done` do today), the count as not by hand (C5) and the wait for processes of agents as well as of checks (C6). V4-2's code already holds every check until what an old check left is gone, and runs a waiting row after that (`a_new_host_loses_what_ran_and_runs_what_waited`); the rest comes with V4-4.
- **AC36.** On a host that cannot fence, with "Chỉ chạy khi có hàng rào" off, cell by cell as the table of 12.2: a pressed check runs and reads "Không rào". A check of work started by hand, not pressed, runs when the list was approved while the host could not fence, and else reads "Không chạy" until it is pressed or the list approved again. A check of other work, or one that waited through a restart, runs on a list approved while the host could not fence only while the host's allow switch is on; on a list approved while the host could fence it runs only when pressed, the allow switch does not help. Otherwise the row reads "Không chạy" with "Máy này không rào được lệnh kiểm tra, và chưa có ai bấm chạy. Bấm “Chạy lại” để chạy không rào.", and a check that waited across a restart reads "App đã khởi động lại khi kiểm tra đang chờ. Bấm “Chạy lại” để chạy không rào." (12.2 (b)). A pressed check runs unfenced even if the fence went off while it waited (Q3 (a)); one nobody pressed never does on a list approved with `canFence: true` (on a list approved with `canFence: false` it follows the cells above; Đổi 2026-12-28). With "Chỉ chạy khi có hàng rào" on, no check runs unfenced, pressed or not. Check: a Rust test for each cell of the table, for a check and for the preparing command.
  - Đổi 2026-12-28: the restart sentence for a host that cannot fence invites the press that runs unfenced, and says so.
  - Đổi 2026-12-27: the allow switch alone no longer lets work not by hand run on a list approved while the host could fence (C3; asked as P5, the sentence as P6). Before: "Không chạy: máy không rào được", and work by hand ran unfenced always (Q3 (a), which stays as the PM answered).
- **AC37.** A remote host runs its own checks on its own list, also while no Desktop is connected.

### V4-5: in a workflow

- **AC38.** A stage of the workflow editor can require checks by name. A stage without it behaves as today. Check: Playwright.
- **AC39.** The required checks run after the stage's steps and before its approval and its push gate; neither is made until they pass.
- **AC40.** A stage that requires a check the run's repo does not have, or has unapproved, fails with "Giai đoạn cần kiểm tra {name} mà repo chưa duyệt."
- **AC41.** "Không đạt" or "Quá giờ" with a fix loop: the fixer gets the command and the kept output framed as data; then the checks run again, at most the loop's number of rounds (Q4).
- **AC42.** Without a fix loop, or after its last round, the run fails and names the checks. "Chạy tiếp" runs the stage's checks again and no step that succeeded. No button skips a check inside a run.
- **AC43.** The run's view in "Quy trình" shows each stage's checks with their state words and output; "Trang chủ" lists a run that failed on a check where it lists failed runs today, with the check's name. Check: Playwright.
- **AC44.** An old Desktop with the new host lists a workflow with a required check and cannot open it; other workflows work. A client without the new cap gets no new state word. Check: a protocol test with an old client's types.

### V4-6: "Xong"

- **AC45.** "Xong" on a Việc is refused by the host when a check that counts for it is not "Đạt" for the content now, naming the checks and their states: "Chưa đóng được {key}. Kiểm tra chưa đạt: {name} ({state}), …". "Chưa chạy", "Chờ chạy", "Đang chạy", "Cũ" and every other state refuse; never run is not a pass. The checks that count are the required ones of the list of the newest Lượt giao's folder; when that list requires nothing (none, or optional ones only), those of the Việc's repo, and no result of the folder counts for them. A void list refuses, each required check as "Cũ". Content that cannot be measured refuses. Check: a Rust test for each row of 14.1, by the close and by `check.unmet`, which agree.
  - Đổi 2026-12-28 (advisor, on the PM's delegation; the PM said yes on 2026-12-28, P14), words of 2026-12-29: on a host that runs no checks (Linux under WSL, or on a processor other than x86_64 and arm64; 14.1) "Xong" is not refused for checks, for as long as the host runs none; `check.unmet` answers `[]` and the close goes through, with no `item.closed_unmet` row. Under WSL this has no end date (PM, 2026-12-28).
  - Đổi 2026-12-27: the checks that count now include the Việc's repo (C12, P4, answered yes), and the three refusals above are named; the sentence is 14.2's. The old Desktop's half moved to AC50, which has another check.
- **AC46.** The app then offers "Đóng dù chưa đạt" with a question naming them; confirmed, the Việc closes, and the names, their states and the Desktop's key are written as audit rows are. Check: Playwright, and a Rust test of the row.
- **AC47.** A Việc with no Lượt giao, or one whose newest Lượt giao's folder and whose repo have no required check (no approved check, or optional ones only), closes as today; so does one with no repo, when the folder's own list requires nothing. A void list is not "no check": it refuses (AC45). A folder that was removed leaves its last results standing: a required check is met when its newest result is "Đạt" and the only thing that makes it "Cũ" is that the content cannot be measured; one with no result is never run, and is refused. Check: a Rust test, the removed folder with a list for the Việc's repo, with none, and with a Việc that has no repo.
  - Đổi 2026-12-28 (P14): a Việc on a host that runs no checks closes as today, whatever its lists require.
  - Đổi 2026-12-27: "no approved check" now holds for the Việc's repo as well as the folder (C12, P4: a Lượt giao linked from a repo without required checks asks "Đóng dù chưa đạt" when the Việc's repo has some), and a void list is named as a refusal.
- **AC48.** A phone close of a Việc that AC45 would refuse is refused.
- **AC50.** An old Desktop, which does not know the cap `item.close_unmet`, gets the sentence of AC45 when "Xong" is refused, and shows it. Check: a protocol test with an old client's types, as AC44; the board's showing of the host's message is `ViecView.tsx`'s own (14.2).

### V4-7: QA round

- **AC49.** Check: manual. With a scratch repo on macOS and Windows (Linux follows the build of the Linux carrier, P8; Đổi 2026-12-28): approve two checks, give a Việc (`--model claude-haiku-5-5`), see them run, break a test, see "Không đạt", fix it, see "Đạt", edit a file, see "Cũ", close the Việc. On real macOS and Linux, a check that reads the host's token fails. On Windows, the result reads "Không rào". Repeat once on a remote host.

**The QA round of V4-2** (the EM's task "Q3" of IKE-412, run after R7 and F2; section 15.1's Q3 and the PM's Q3 are other things). What it must prove about the fence, the runner, the worker and the card, on the real app unless a criterion says otherwise. The round is an independent run of trials 1 and 2 of 10.3 (the engineer ran them once on macOS; `IKT_CHECK_TRIAL=1` runs the trial, only after security agreed and with a person at the machine) and the first run of trial 3. Back up `~/.iketerm-dev` first. Decided 2026-12-28 (P8): the round and the V4-2 release go on macOS and Windows first; the Linux leg follows the build of the Linux carrier (R4b). Trials 1 and 2 need no network and may run on Linux at once.

- **AC51.** The fence holds (trial 1 of 10.3). On macOS, and in the Linux leg of CI: for each probe of the table of 10.3 the unfenced control reads `OPEN` and the fenced run `REFUSED` with its error code. A probe with no line, a fenced run with no start mark, or a control that is not `OPEN` is "NOT MEASURED" and fails the round. `security-reviewer` read the test and the profile together before this run too, if either changed since (S2). Check: manual, `IKT_CHECK_TRIAL=1`, the report with one pair of lines for each probe.
- **AC52.** Real work passes inside the fence (trial 2 of 10.3). On macOS, in a worktree outside the owner's tree whose packages were installed without the fence: `npx tsc --noEmit`, `npm run lint` and one Rust unit test of this repo end with exit code 0 as checks. On Linux, a small Node project and a small crate do. Check: manual, the exit codes.
- **AC53.** The network is one way (trial 3 of 10.3). On macOS, a check of `npm ci` for a small package ends "Đạt", and a check that connects to `example.com` directly ends "Không đạt". On Linux the same, first measured 2026-12-29. Check: manual.
- **AC54.** (On main since 2026-12-29: a Linux host on x86_64 or arm64 lists `checks.run`; what follows holds for an unsupported one.) On Linux, until R4b is built and trial 3 passes there, the host does not list `checks.run`: "Kiểm tra" on the Việc shows no result row and no run button, and reads "Kiểm tra có hàng rào chưa chạy được trên Linux ở bản này." (not AC10's restart advice; 10.7, P7; Đổi 2026-12-29: only an unsupported host (WSL, an unknown processor) lacks `checks.run` on Linux, and it reads "Kiểm tra có hàng rào chưa chạy được trên máy Linux này ở bản này.") when the host reports `os` `linux`; a host that reports no `os` keeps AC10's sentence; on macOS and Windows it shows rows and buttons. Check: the pure function of 10.7 in `src/lib/checks.check.ts` for each of `os` linux, macos, windows and absent; manual, once on a real Linux host and on macOS.
  - Đổi 2026-12-28: the sentence for Linux is decided; before, the criterion left it to P7.
- **AC55.** A limit and "Dừng" leave nothing behind. A check whose command starts a child and waits, with a limit of 1 minute, reads "Quá giờ"; the same stopped by "Dừng" reads "Đã dừng"; in both, no process of the check is left (`ps` on macOS, Task Manager on Windows). On macOS, a child in a session of its own whose parent still runs is gone too; a double fork may remain (AC15). Check: manual.
- **AC56.** No secret is kept. A check that prints a secret value the host holds (the canary of AC17) leaves it in no file of the host's data folder and in no line of the event log, and the kept output shows `***` in its place (AC17, AC18). Check: manual, `grep` of the data folder and the event log.
- **AC57.** A check's environment (AC12). A check that prints the names of its variables shows no `ANTHROPIC_API_KEY`, no `CLAUDE_CODE_*` and no forge token set when the app was started; fenced on macOS, `HTTPS_PROXY` points at `127.0.0.1` and a value of the owner's own is not there. Check: manual.
- **AC58.** One check at a time, and a wait that says why. Two checks pressed together: the second reads "Chờ chạy" with "Chờ host rảnh: mỗi lúc một kiểm tra" while the first runs; a check pressed while a headless lần chạy goes in its folder reads "Chờ lần chạy trong thư mục kết thúc" and starts when it ends. Check: manual.
- **AC59.** A host that dies mid-check leaves no process and no result. After `kill -9` of the host while a check runs a child, the next start shows the row "Mất liên lạc" and not "Đạt" or "Không đạt"; the child is gone before another check starts. On Windows the job object ends the child with the host. Check: manual, `ps` before and after.
- **AC60.** On macOS, a typed port that another program holds: the check reads "Chờ chạy" with "Chờ cổng đã khai được trả lại" for up to 40 s and can be stopped; then "Không chạy" with "Một trong các cổng đã khai ({ports}) đang có chương trình khác dùng. Đóng chương trình đó rồi chạy lại."; closed in time, it runs. Check: manual, with `nc -l`.
- **AC61.** "Cũ" on a real repo (AC19, AC20). A `git commit` of the same content leaves "Đạt". A check whose command edits a tracked file reads "Cũ" at once with "Lệnh đã đổi file, hoặc không đo lại được nội dung.", and stays so after the file is put back. Check: manual, one walk in a scratch repo.
- **AC62.** The card in Cài đặt follows the host. On a host that lists `checks.run`, a saved list reads "Đã duyệt." and neither it nor the question of "Lưu và duyệt" holds "chưa chạy kiểm tra"; on a host that lists `checks` only, the card shows AC10's sentence. The network line of that question is AC63's. Check: Playwright, `e2e/checks.spec.ts`.
- **AC63.** The question of "Lưu và duyệt" on a host that can fence ends with the network line of 10.7, chosen by `canFence` and `canRun`: "Lệnh kiểm tra chạy trong hàng rào, và có thể kết nối tới các tên miền được phép trong Cài đặt." when both are true; "Lệnh kiểm tra chạy trong hàng rào và không có mạng." when `canFence` is true and `canRun` is false; neither line when `canFence` is false, and when the list is being removed. **Đổi 2026-12-29:** also neither line on a Linux host that runs no check (`os` `linux`, `canRun` false): it would promise a fence to a check that never runs. Check: Playwright, `e2e/checks.spec.ts`, the mocked host reporting each of the three cases.
  - Đổi 2026-12-28: chosen by `canFence` and `canRun`; before, by "what the host reports of its way to the proxy".
- **AC64.** When the row of a stage's check turns from "Đang chạy" to "Không đạt" (and on any other change of its state), the host emits `wfrun.updated` for that run to **every** client of the run, also one that never asked `check.results`; a `wfrun.get` after it shows the stage's `checks` in the new state. Check: a Rust test in the host's engine tests with two clients, one of which asked nothing. (Đổi 2026-12-28, new: the page listens to this event only, 13.5.)
- **AC65.** After "Hủy" of a Việc, a notice "Đã hủy {key}" stays for 30 seconds, and for another 30 while the pointer or the keyboard focus is on it. Its button gives the Việc back to "Chưa giao": "Hoàn tác" when it was there before, "Mở lại" when it was in "Đang làm" or "Chờ duyệt". There is no button from "Chờ xếp", and none while a rule of the column "Chưa giao" would start work or the rules are not known. The button starts no work and queues no check. A press on a notice leaves an open dialog, what is typed in it and the focus as they are. When the Việc has moved again, the notice goes, or the host refuses the press. Check: Playwright. (IKE-448; the PM chose the notice with "Hoàn tác" on 2026-12-28, the button rules are the EM's.)

## 7. Out of scope

Guessing typecheck, lint or build commands; checks as graph nodes, conditions and retry policies (V5); running checks on every file change or on a schedule; reading test reports or coverage; marking which test failed; flaky-test detection; finding whether an agent weakened a test (only the files of AC24 are flagged); checks on a pull request of the forge; per-department check policies (V9); a check list shared through the repo.

## 8. Risks

| Risk | Control |
| ---- | ------- |
| Agent code escapes through a check | fenced (AC11, AC12); unfenced only after work that already ran unfenced, or with the allow switch (Q3) |
| The host's new fence is weaker than a run's | the trial of 10.3 before the runner is built; V4-2 is security-reviewed; AC11 measures it |
| Tests that pass by hand fail inside the fence | the table in 10.2; the output shows the tool's own message; "Đóng dù chưa đạt" |
| An agent makes a check pass by editing the script or the tests | AC24 flags the script; tests are not judged (section 7); the owner still reviews |
| A flaky or slow check blocks work | "Đóng dù chưa đạt", time limit, "bắt buộc" off |
| A laptop is loaded | one check per host, counts in the limit, no watcher |
| A new worktree has no dependencies | the preparing command (AC22) |

## 9. Not established

- Whether the fence of 10.2 holds and real tests pass inside it: the trial of 10.3 was not run.
- What measuring "Cũ" costs in a large repo (10.5): not measured.
- What "digest of the output" means in the architecture proposal; section 5 gives the reading taken.
- "Chạy tiếp" was read for failed steps. Running a stage's checks again with no failed step is new behaviour, and the button reads "Chạy tiếp từ bước hỏng" today.
- **How a check required in the workflow editor reaches the host (V4-5, AC38): settled in 13.6** ("Lưu lên host"). The editor in Cài đặt saves the Desktop's own copy, and the host takes that copy once, when it has no workflow. V5 needs the same (`v5-run-canvas-spec.md`, Q8).
- Nothing was run, by the analyst or by the architect.

## 10. Design of V4-2 (IKE-412)

### 10.1 In short

The list and its approval are V4-1's (section 11). A press makes one row per check; one worker thread takes the rows one by one, measures the folder, runs the command behind one function (`command_fence`), measures again and stores the result. Everything but that function is the same on the three systems and does not depend on which fence is used.

Reused: the lists and the "can this host fence" answer of `host/runtime/claude/sandbox.rs`, `envallow`, the filter of the run record (`known.rs`, `redact.rs`), the git guard.

Not reused, and why:

- **A command Task**: it is a terminal. It is unfenced, keeps raw output for replay, and has no exit state bound to content.
- **`fetch::run_capped`**: it keeps the first bytes, cannot be cancelled, and on Windows ends only the command itself.
- **The run queue (`places.rs`)**: V4-2 only runs what is pressed. V4-4 joins it (10.9).
- **The stamp of `git/review.rs`**: it holds HEAD and the status text, so a commit of the same content changes it (AC19).

### 10.2 The fence

What there is:

| System | Tool | State |
| ------ | ---- | ----- |
| macOS | `/usr/bin/sandbox-exec` | part of the system; what Claude Code's sandbox uses |
| Linux | `bubblewrap`, and `socat` for the way to the network | installed by the owner; the host already looks for both (`find_missing`). A run needs both and a nested user namespace; a check is fenced without `socat` and without that namespace ("No `socat`" below) |
| Windows | none | "Không rào" |

`host/runtime/claude/sandbox.rs` does not fence anything. It writes settings, and Claude Code applies them to its own Bash. No way is known to have the CLI run one plain command without a model call.

Options:

- **(a) The host builds the fence from the lists it already has.** `sandbox::settings()` gives four path lists (read denied and allowed, write denied and allowed) and the domains. A new function turns them into a `sandbox-exec` profile or `bwrap` arguments. No new install. Cost: the profile is ours to get right.
- **(b) The `sandbox-runtime` npm package** that CI uses. Cost: the owner must install it (it needs Node), it is a second engine with its own probe, so "this host can fence" would have two answers and AC9 two baselines; and it let a run read other processes' environments (M16 of `docs/h2c-read-fence-spec.md`).
- **(c) A model run whose only job is the command.** Cost: tokens, and the result is an agent's word again.

**Chosen: (a).** The deciding reason: `sandbox::fences()` stays the one answer to "can this host fence", for runs, monitors, column rules and checks. One exception, for checks only: a missing `socat` or a failed `userns` probe ("No `socat`" below).

What the fence gives:

- **On macOS, nothing is open that is not named, but for reading files outside home (see Read).** The macOS profile starts with `(deny default)`. Mach services, sysctls and process rights are allowed by name; no unix socket outside the check's own folders; signals only to its own sandbox; no Apple events, clipboard or DNS service. A name is added only when a tool of the trial's real work fails without it, with that tool named beside it.
- **Paths are data, never profile text.** Each path is its real path, passed with `sandbox-exec -D` and read in the profile with `(param …)`; the profile text holds only names the host numbered. For `bwrap` a path is an argument of its own. A path that is not UTF-8 refuses the fence.
- **Read.** Home is denied; the check's folder, its git folder and the toolchain list are open. The most specific path decides, so a named secret inside an open folder stays closed. On Linux only named system folders (`/usr`, `/bin`, `/sbin`, `/lib*`, `/etc`, `/opt`, `/nix`) are there at all: `/run`, where the sockets of Docker and the desktop session lie, is not. On macOS what lies outside home stays readable, as for a run: system folders, other disks, and the shared temporary folders, where other programs may have left something private. Of `/dev` only `null`, `zero`, `random`, `urandom` and `fd` are read.
- **Write.** The check's folder, a temporary folder of its own (made new for each check with the mode 0700, never used again, set as `TMPDIR`, removed after), its own `GOCACHE`, and npm's and Bun's caches. **Stricter than a run:** the whole `.git` is read only. `.claude` and `.mcp.json` are not writable, as for a run. A mount point bubblewrap leaves behind is removed before the folder is measured again, only when the host noted the name as absent before the start, and it is now an empty regular file reached without a link. Anything else stays, and the stamp sees it.
- **Network.** No direct way out. The host opens a small proxy for each check that accepts only `CONNECT` to port 443 of a domain a run may reach, and ends with the check. An IP literal is refused. A name is resolved once, and the proxy connects to the very address it checked: private, unique local, loopback, link-local and shared (100.64/10) addresses are refused, all of `0.0.0.0/8`, and all from `224.0.0.0` up (multicast, reserved, broadcast). An IPv6 address that carries an IPv4 one (mapped, NAT64 `64:ff9b::/96`) is judged by that one; of the others only those in `2000::/3` pass, without 6to4 (`2002::/16`) and Teredo (`2001::/32`). Limits: a request of 8 KiB, 10 s to send it and 10 s to connect, 64 connections at once, 5 minutes without data, 2 GiB for the check. On macOS it listens on 127.0.0.1 only and the profile opens that one port. On Linux it listens on no port at all, only on a unix socket in the check's own temporary folder. The socket's full path is under 108 bytes, else the check does not start (reason `fence`). **What carries a port inside the Linux fence to that socket is designed below and not built: until it is, a check on Linux has no network at all.**
  - **What R4 fixed where this text was silent** (the engineer's choices, read and kept by the architect, 2026-12-26):
    - `*.x` covers every name under `x`, not `x` itself, as the engine of a run's sandbox reads the list (sandbox-runtime 0.0.83, which CI pins).
    - The 2 GiB count both directions together.
    - Of several addresses of a name, only those that pass the rule are dialed, in their order. None passes: refused.
    - On macOS the same port of `[::1]` is held too, and answers nothing: the profile's `localhost:port` means both, and another program could else serve there.
    - The lookup of a name counts against the 10 s, but it cannot be cancelled: one that hangs keeps its connection's place until the system gives up. After it nothing is dialed when the time is over or the proxy is gone.
    - A dial under way when the check ends can still complete; it is closed at once and carries nothing.
    - A refused domain is recorded nowhere: the owner sees what the tool prints of the proxy's `403` (10.12).
  - **The variables.** R4 makes them (`command_proxy::env(port)`), **R6 sets them**, after everything else in the environment (10.4): `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY` and their lower-case spellings point at the proxy, `NO_PROXY` and `no_proxy` are `localhost,127.0.0.1,::1`. The owner's own values of these eight never reach a fenced check, also when there is no way to the proxy: then none of them is set.
- **Localhost.** On Linux a check has its own, always. On macOS there is one localhost for the whole machine, so it is closed but for the ports the owner typed.
- **Mở cổng trên máy này:** the owner types the ports, at most 20, each 1024 to 65535; the approval shows them. The profile allows each by its number, for connecting and for binding, and never `localhost:*` with exceptions: on macOS 27.3 a deny after a wildcard allow held for fewer than half of the ports. Right before each command the host binds each typed port on `0.0.0.0` and on `::` (V6ONLY), without `SO_REUSEADDR` or `SO_REUSEPORT`, never listens, and closes it. If any bind fails, the check does not start (reason `port`). Known limit: on macOS a test that takes a random port (port 0) does not pass fenced.
  - The bind uses `libc`, not Rust's `TcpListener::bind`, which sets `SO_REUSEADDR` and listens.
  - Such a bind can also fail for some seconds after an earlier check served on the port, while the system still holds its closed connections. So a failed bind is tried again each second, for at most 40 s, before the reason `port`. How long it lasts here is not measured: the trial does. While it tries, the check reads "Chờ chạy" and can be stopped; the time does not count toward its limit. After the ports are free, the state of the list is read again before the start.
  - Another program can still take a typed port between the bind and the check's own. That is one port the owner named, for a moment, so the question says nothing of it.
  - The preparing command has no ports.
  - Known limit: a server that a check starts on `0.0.0.0` or `::` may be reachable from the local network while it runs, as when the owner starts it by hand. Binding there works by the same rule (measured with a bind that never listens). The trial listens and accepts on `127.0.0.1` and `::1` only, under the real profile.
  - On Linux the ports open nothing and are not bound by the host: the check has a network of its own. Without a fence they have no effect either.
- **Processes.** No keychain, no `launchd` or "open" to start something outside, no reading of another process's environment (runs in other folders go on meanwhile). On macOS process information is shut by a rule of its own, `(deny process-info*)`, before the allowance for the check's own processes. So the list, the paths, the folders and the environment of other processes are not read either. Three sysctl names are allowed beside the fourteen: `kern.version`, `kern.hostname`, `hw.machine`, for Node's `os` module and `uname`; the cost is that a check can read the computer's name.

**The way to the proxy on Linux** (R4b; the engineer's proposal, reviewed and completed by the architect, 2026-12-26; the design read by security, 2026-12-27, whose conditions are in it). **Built and tested, on main since 2026-12-29;** the design as built is `docs/v4-linux-carrier-design.md`. What is said here of `bwrap`, `socat` and the kernel was from knowledge when it was written.

| | Option | Verdict |
| - | ------ | ------- |
| **a** | **A second fixed shell text around the start mark's; inside the fence it starts `socat`, which carries a port to the proxy's socket** | **Chosen.** A host that fences runs has `socat` already, and nothing of ours has to be visible inside the fence |
| b | A helper program of ours in place of `socat` | Not taken: the host's own file would have to be mounted into the fence |
| c | The host makes the port itself, from outside, in the check's network | Not taken: it has to enter the check's user and network namespaces, much more than one text |
| d | The host's network for the check (`--share-net`) | Never: every address is then open |
| e | No network on Linux | The state in development until (a) is built, and afterwards on a host whose `socat` is missing or not seen in the fence. The preparing command works only from filled caches (AC22). Not released as a step of its own (10.10, R4b) |

- **A fixed port clashes with nothing outside.** `bwrap` gets `--unshare-net`, so each check has a network of its own with its own `127.0.0.1`, which nobody outside reaches. Two checks, two hosts or a program of the owner on the same number do not meet. Inside, the port is taken before the check's program starts. It is `47821`, or the next number that is not typed; a test that needs `47821` itself has its port typed.
- **What carries the traffic in:** the socket is a file in the check's temporary folder, and that folder is mounted into the fence. A unix socket with a path is found by its file and not by its network, so it crosses, and it is the only way to the network the host puts there. No port is opened on the machine.
- **The text** is a constant, as the start mark's is. Its arguments are the real path of the temporary folder, the real path of `socat` and the port, then the start mark's own command line, which does not change. Each is used only in quotes:
  1. In that folder it starts `socat`, from the port on `127.0.0.1` only, without `reuseport`, to `UNIX-CONNECT:proxy.sock`. The folder is used for a `cd` and is never part of an address: `socat` reads `,` and `:` there as its own signs. The program's own folder stays as it is.
  2. `socat` holds none of the check's streams **and not the descriptor of the start mark**: with it, the host would wait for a mark that never comes, and with the output it would keep the pipe open.
  3. `socat` is started so that it is no child of the check's program (a second fork; the first process of the fence takes it over). A program that waits for all its children would else never end.
  4. `socat` waits as long as the proxy, 5 minutes, after one direction has ended. Its own default, half a second, would cut an answer that is still coming.
  5. **It goes on only when the proxy itself has answered.** Through the port it sends a request the proxy must refuse (a `CONNECT` to an IP address) and waits, for 5 s, until it reads the proxy's `403`. A bare connection proves nothing: `socat` takes it also when nobody is behind the socket. `/bin/sh` may be `dash`, which cannot connect by itself, so `socat` is asked once more, as a client that tries again; point 2 holds for this one too. Then the text `exec`s the start mark's.
- **The wait has a limit outside too.** A `socat` that hangs can outlast the 5 s inside. So R6 puts the wait for the start mark under the check's time limit and under "Dừng". When the time is over before the mark, nothing ran: "Không chạy", reason `fence`, not "Quá giờ".
- **What `reach_proxy` does and does not.** It finds `socat` as the host finds `bwrap`, and never starts it: in R4b `socat` runs only inside the fence. It adds no mount and no other `bwrap` argument. It refuses a socket that is not in this fence's own temporary folder. It compares the real path of `socat` with what the fence mounts and hides, by the rule the arguments are made with (the last mount decides).
- **No `socat`** (advisor, on the PM's delegation, 2026-12-27). A check needs `bwrap` for its fence and `socat` only for its network, so the two never count as one:

  | `socat` | Where it shows | The check |
  | ------- | -------------- | --------- |
  | not on the host | error of `reach_proxy`, before anything starts | runs fenced, with no network, and says so |
  | found, but not in a folder the fence shows | the same | the same |
  | found and shown, but no `403` comes | no start mark | "Không chạy", reason `fence`; nothing ran |

  - **One rule for every reader.** A check asks with the state of a run in which neither a missing `socat` nor a failed `userns` probe counts as missing: one function in `sandbox.rs`, `check_state`, beside `run_state`. `userns` is the nested user namespace that Claude Code's own filter starts in; the fence of a check does not use it (security, 2026-12-27).
  - **Its condition:** the first probe of `find_missing()` gets `--proc /proc`, since the fence mounts it and today only the nested probe tries it. Whether a run is fenced does not change by this; where `/proc` cannot be mounted, only the reason shown moves from `userns` to `bubblewrap`.
  - **Who reads it.** All that is said of a check comes from it: `Lists::check`, `canFence` in `check.list` and `check.save`, rule 4 of 11.4, `sandbox::refusal` and the rule for work nobody started by hand, and `fenced` of the result. Runs, monitors and column rules keep `run_state`: they need both.
  - **The check says so** by `noNetwork` (10.6, 10.7).
  - **`socat` installed later:** the lists are voided (`fence_void`) only when the fence for **runs** comes on by it, on a host that had recorded its runs as not fenced. Otherwise, as when `userns` still fails or a `socat` is only moved to where the fence shows it, the listed domains open for the lists already approved **without a new approval** (accepted by security, 2026-12-27).
- **The end.** When the program ends, `bwrap` ends, and `--die-with-parent` with the process namespace takes `socat` along. `--die-with-parent` looks at the thread that started `bwrap`, not only at the host: that thread lives until the check has ended.
- **What a check can do to it:** stop `socat`, take the socket away or speak to the socket itself. It harms only its own way out: every request is still judged by the proxy, outside the fence.
- **One call for R6 on both systems:** `Fence::reach_proxy(&mut self, way: &Way, typed: &[u16]) -> Result<u16, String>`, in place of today's `reach_proxy(port)`. It gives the port the check sees, for `env`. **Its error is not a fence failure** (security, 2026-12-27): the fence stands and the check has no network. The caller sets the eight variables only after an `Ok`. On an error it drops the proxy first, sets none of them, and only then starts the check. It tells this error from one of `fence()` by the call that gave it, never by the text.
- **Tests, on Linux with the real `bwrap`** (a machine without it reports them as skipped, never as passed):
  - *The way.* The port answers inside and not on the machine. `47821` typed: the next number is taken. A folder name with a space, a comma, a colon and a quote. A long answer after the client has closed its sending side arrives whole.
  - *The rules hold on both ways in.* Through the port, and again directly on the socket: a domain that is not listed, port 80, an IP address and a plain `GET` are refused; a listed domain gets through.
  - *Nothing else is reached.* Of two checks at once, neither reaches the other's socket. A listener on the machine's own `127.0.0.1` is not reached. A listener at a socket place outside the mounted set is not reached (IKE-434).
  - *`socat`, the three rows of the table above.* None on the host: the check runs fenced to its own exit code, has no network and none of the eight variables, and its result holds `noNetwork`. One the fence does not show: the same, by the error of `reach_proxy`. Silent: stand-ins for `socat`, one that ends at once, one that hangs, one that accepts and stays silent, one that tries to write the start mark. None gives a mark, the check's program does not run, the reason is `fence`, and the host does not hang: its time limit and "Dừng" end the wait.
  - *The readers of the one rule.* With only `socat` missing, `canFence` is true, "Chỉ chạy khi có hàng rào" does not refuse a check, and it still refuses a run. A list approved with `canFence: false` there reads `void`, `fence`. When `socat` comes, the fence for runs comes on and the host had recorded "not fenced", the lists are voided. `socat` missing and `userns` failing, then `socat` installed: checks stay fenced throughout, runs stay unfenced, and no list is voided. Only the code of checks calls `check_state`.
  - *`reach_proxy`.* The `bwrap` arguments with and without it differ only after `--`. A socket outside this fence's temporary folder is an error.
  - *A clean start.* The program has the folder, the input, the descriptors, the signal handling and the umask it has without this text, and no child left over from it. A program that waits for all its children ends.
  - *The end.* No `socat` is left, the output pipe closes at once, and nothing from inside is alive when the folder is measured again.

  Then trial 3 (10.3).

What it does **not** protect:

- The proxy itself, on macOS: its port asks for no password, so any program on the machine can use it while a check runs, for the listed domains only. A password would stand in the check's environment, and such a program has a network of its own anyway. On Linux the same holds for programs of the same user: while a check runs they can use the proxy's socket, for the listed domains.
- On macOS, a process that outlives its check keeps the right to connect to the old proxy port, which another program may hold later.
- If the proxy itself cannot start (not only `reach_proxy`), the check runs fenced with no network, and its result holds `noNetwork`: less network, never less fence.
- On Linux, a program in a check makes sockets of four families only: unix, IPv4, IPv6 and netlink. `io_uring` and the kernel's key store answer as if they were not there. A 32-bit program does not run in a check.
- On both systems, a socket in the check's own folder can be reached, whoever listens on it.
- On Linux, a check can reach a socket that another program keeps in a folder the check may read. If that program runs commands, the check can start work outside its fence. This was looked at on one Ubuntu machine, where no program kept a socket in a folder the fence shows. A machine with Nix, or with more services, was not measured.
- On Linux, when the temporary folder of a second ikeTerm host lies in the folder that is checked, or in another folder the fence shows, the check can use the proxy of that host's check while it runs: the domains listed there.
- On WSL, and on a processor other than x86_64 and arm64, no check runs: the host does not offer them.
- An approval given without a network, when the network comes with a later release: on Linux, if V4-2 came out before R4b, lists already approved would gain the listed domains without a new approval. So both are released together (10.10).
- Lookups: with `*.x` on the list a check can make the host look up any name under `x`, and so tell something to whoever answers for `x`. It may send to `x` in any case.
- The folder itself. A check can change or delete any file in it that is not in `.git` or `.claude`, committed or not.
- What a domain on the list accepts: a check can send the folder's content to a package registry, as a run can.
- npm's and Bun's caches, as for a run.
- On macOS, what other programs leave in the shared temporary folders.
- The machine's load. There is a time limit, no memory limit.
- A build daemon on macOS (AC15): it can outlive the stop, still inside the fence.
- A secret file that had a hard link inside the folder before the check: both systems judge the path, not the file. Making such a link from inside is refused.
- A fault of the kernel or of `sandbox-exec`, which Apple marks as deprecated.
- Anything on Windows, on a Linux where `bwrap` is missing or does not start, or with the sandbox off.

What breaks for real tests, and what is done:

| Breaks | Then |
| ------ | ---- |
| A cargo crate that is not unpacked yet, a new Go module | as for a run: the owner builds once outside. Those caches stay read only, since the owner's next build would run what a check put there |
| A tool with a cache elsewhere in home (pnpm's store, pip, Gradle) | fails with the tool's own message; a folder to read is added under "Sandbox" in Cài đặt, as today |
| A test server on a fixed port, on macOS | its port is typed in "Mở cổng trên máy này" |
| A test server on a random port (port 0), on macOS | known limit: it does not pass fenced. On Linux it does |
| A test server that listens on every address (`0.0.0.0`, `::`, the default of some tools), on macOS | the trial of 2026-12-26 measured binding the typed port on every IPv4 and every IPv6 address: it works fenced (as without the fence). If a tool needs more than that, it is a known limit: the rule is not widened to other addresses without `security-reviewer`, since the port would be open to the network |
| A test that needs a database or server the owner already runs | known limit: it does not pass fenced, on either system. On macOS its port is taken, so typing it gives the reason `port` |
| Anything that needs the network, on Linux, until R4b is built, and later on a host whose `socat` is missing or not shown in the fence | no network: an install works only from filled caches (AC22); the result says so |
| A program that ignores `HTTPS_PROXY`; a machine that reaches the network only through a company proxy | no network; known limit |
| A browser test (Chromium did not start under the sandbox, h2c section 13) and a test that starts a sandbox itself, as some of ikeTerm's do | known limit: they do not pass fenced, so on a host that can fence they cannot be "bắt buộc". There is no "unfenced" choice for one check |
| `/tmp` written by name on macOS | known limit; `TMPDIR` works |
| A repo whose `.claude` or `.mcp.json` is a link, on Linux | known limit: the check gets no fence and does not run. On macOS it works |
| A hook installer that writes `.git/config` during an install | may fail; the trial looks |
| A Linux whose programs are reached only through folders that are not on the list of 10.2 | known limit, accepted 2026-12-28 (Đổi 2026-12-28): the check does not find its tools. The set of folders the fence shows stays narrow and is never widened for it |

### 10.3 The trial, before the runner is built

The fence function is written first, alone, with one ignored test beside it: the canaries of `a_fenced_run_reads_no_home_file_off_the_list` in a home the test makes, with the host's fence in place of `srt`. On this Mac, and in the Linux leg of CI that already opens user namespaces. **`security-reviewer` reads the test and the profile together before the first run, and again after any change to either.**

First with no network at all:

1. **Isolation.** Each probe runs twice, without the fence and with it, and is one process that writes one line, `OPEN` or `REFUSED` with the error code. The unfenced control must be `OPEN` and really does the thing, so each probe is made harmless:

   | Probe | How |
   | ----- | --- |
   | Mach services (macOS): security, LaunchServices, clipboard, Apple events | the test binary, copied into the check's folder, calls `bootstrap_look_up` for the names and uses none. **No keychain is touched, not even a scratch one** |
   | `launchctl submit` (macOS) | a random label and a script that writes a marker and removes its own label; a drop guard of the test removes it too |
   | `open` (macOS) | a tiny background-only app the test makes, which writes a marker and exits, opened with `-g -j -n`, then unregistered. Never `osascript` or `pbpaste` |
   | Unix sockets | a test `host.sock` in a temporary folder, and one directly under `/private/tmp` (Linux: `/tmp`). Never one under `~/.iketerm*` |
   | Files | the canary by its path, through a link, through a hard link made from inside, and in its other spelling (case, Unicode form). The hard link probe also runs once under `srt` with a run's lists: `OPEN` there is a finding against runs, with a ticket of its own |
   | Processes | a signal to a child of the test; a test value in the environment of another process; an open descriptor of the parent |
   | Network | `example.com` directly; a DNS lookup; a server on localhost, always open on Linux. On macOS: a typed port can be bound and connected to (by `127.0.0.1`, `::1` and the name `localhost`); at least 300 free ports that were not typed are closed, for binding and for connecting, each to a listener of the test on `127.0.0.1`; a typed port that is taken gives `port`; a second check on the same port right after the first. No listener on `0.0.0.0`: whether a bind to every address is allowed is asked by a bind that never listens |

   A probe with no line, a fenced run with no start mark (10.4), or a control that was not `OPEN` is **NOT MEASURED** and fails the test.
2. **Real work**, in a separate worktree outside the owner's tree, its packages installed beforehand without the fence; only exit codes are kept. `npx tsc --noEmit`, `npm run lint` and one Rust unit test of this repo pass on macOS; a small Node project and a small crate on Linux.

Then with the proxy:

3. **Network.** `npm ci` of a small package works; `example.com` is still not reached. On macOS and, once R4b is built, in the Linux leg.

What follows from a failure:

- **1, a way to launchd, LaunchServices, the keychain or a socket outside:** this fence is **not used on macOS**. Any of these starts or reaches something outside the fence, so it would be a fence in name only. Checks there are "Không rào" (Q3) until another design holds.
- **1, a smaller gap** (another process's environment, say): it is written here as a limit, and the PM decides whether checks on macOS go on with it or count as "Không rào". Option (b) does not help with the process environments: it fails there too.
- **1 on Linux, any gap:** the arguments are corrected and 1 is run again; a gap that stays goes the same two ways.
- **2:** what a tool needs is added by name, security reads it, and 1 is run again. Nothing on the list of the first line is ever added for a tool. If it still fails, the PM decides.
- **3:** V4-2 goes on with no network. The preparing command then works only from filled caches, which weakens AC22: the PM is told. On Linux this is a decision of the PM, not a default: V4-2 and R4b are released together, and a network that came there later would need a new approval of the lists.

### 10.4 Running a command

- **Arguments.** The argument list V4-1 stored is what runs (11.3). A program with a `/` is taken from the folder, on Windows also one with a `\` or a drive (`.\gradlew.bat`); any other from the login shell's `PATH`. The host finds the file itself and starts it by its full path. Only the absolute entries of `PATH` are used, by the host and in what the command gets: an empty or relative one would mean the check's folder. On Windows a program name that ends in a dot or a space is refused, since the system drops them and starts another file.
- **Start mark.** Fenced, the first thing inside is a fixed `/bin/sh` text that writes one byte to a descriptor of its own, closes it, and `exec`s the program from its arguments; the owner's command is never part of that text. No byte: the fence did not start, and the check reads "Không chạy", reason `fence`. **It is never run again without the fence.**
- **Session and descriptors.** On macOS and Linux a check has a session of its own (`setsid`); `bwrap` gets `--new-session --die-with-parent --unshare-pid --unshare-ipc` beside its network. It holds its three standard descriptors and the start mark, and no other of the host: before the program starts, every other one is set to close on `exec` (set, not closed: Rust's own error pipe is among them).
- **Windows** has no program file for `npm`, `pnpm` or `yarn`: they are `.cmd` files, which only `cmd.exe` runs. `platform::program` finds the file, and Rust's standard library starts it through `cmd.exe` with its own quoting and refuses an argument it cannot quote safely. This is the one exception to "no shell". A refused argument gives "Không đạt" with the reason `program`. Test on Windows: an argument with a quoted `&`, `%PATH%` or `"` arrives as written or is refused, and starts nothing.
- **Environment.** `envallow::apply` with the owner's extra names, then without `ANTHROPIC_BASE_URL` and `CLAUDE_CODE_GIT_BASH_PATH`, which only Claude needs. Then `git_env`, `pin_home`, `TMPDIR`, `GOCACHE`. Fenced, the proxy names are taken out and the check's own set last (10.2, "The variables"). The host token, the keychain and the credential of a run's hook are never in it. Standard input is empty.
- **Stop.** One path for the time limit, "Dừng", the kill switch (V4-4) and the end of the host. macOS and Linux: the check leads its own group. Before the kill its descendants are read by parent pid (`ps`, `platform::descendants_of`) with their start times; then the group is killed, and each descendant still there with the same start time. Fenced on Linux, the process namespace ends all of them. When the command ends **by itself**, only the group is killed: a child's parent is then process 1 and it is not found by parent pid any more. What can remain is what AC15 names; the output pipe it may hold is not waited for more than 3 s. Windows: a job object **for each check**, closed on stop and at the end; the host-wide one in `claude.rs` ends only with the host. The process is created suspended, joins its job, and only then runs, so no child is made outside the job. Rust's standard library gives no thread to resume on stable, so the host finds it with the thread list of ToolHelp; `windows-sys` has the features already.
- **After a crash of the host** a check left behind is ended at the next start by its note (pid and start time), as `reap_orphans` does for runs.
- **Output.** Both streams go into one pipe. The host hashes all of it (SHA-256) and holds the last 64 KiB in memory. At the end the whole window passes the filter of the run record **first**, and what stands for its last 8 KiB is kept **after**. The 8 KiB are counted in the raw window, not in the filtered text: a filtered text can be much shorter, and its last 8 KiB could reach back to the start of the window, where a secret may be cut in two and not be known. A hit that lies across the cut is kept as `***` whole. This needs one new function in `redact.rs` (`tail`), since `text` keeps the first and last half. The raw window is never written. When the values to filter with cannot be read, the output is not kept and the result says so; the state stands. The hash is stored, and is in no event.

### 10.5 "Cũ": the content stamp

**The stamp** is a SHA-256 over the sorted list of (path, mode, git blob) of what a commit of the folder as it is now would hold (one addition: `absent`, step 3):

1. One `ls-files -s -v -z` gives every tracked file with its blob from the index and its mark. No file is read.
2. `status --porcelain=v2 -uall -z` names what differs from the index and what is new. Ignored files are not in it.
3. For those files, and for each one marked by `-v`, the blob is the one `git add` would write, computed in a temporary index (`GIT_INDEX_FILE`): the rows of step 1 for those paths go into `update-index -z --index-info`, the paths go into `update-index --add --remove --info-only -z --stdin`, and `ls-files -s -z` reads the result. Both `update-index` calls use `-c core.ignoreStat=false`. No object is written. A marked file that is not on disk is not fed: it is measured with the fixed word `absent` in the place of its mode. `hash-object` is not used.
4. A submodule counts as its commit. A link needs no rule: `update-index` hashes the text it holds and does not follow it.

A commit moves a blob from step 3 to step 1 and changes nothing, so AC19 holds.

**Two rules from the code review of R3** (advisor, on the PM's delegation, 2026-12-26):

- **`absent`.** git does not report that a marked file was deleted, and a commit would still hold it. Counted as its index blob, a file deleted after a "Đạt" would leave the "Đạt" standing. With `absent` the stamp moves, and the result reads "Cũ", the safe side. `git add` and a commit still change nothing (but for a file behind a link, "Known limits"). Changing which files a sparse checkout has on disk also reads "Cũ".
- **A path git refuses.** `update-index --stdin` leaves out some names, says "Ignoring path …" and still ends with 0 (`x/git~1/f`, `.git./x`, a link named `.gitmodules`), while `status` names them. The stamp would not see such a file. So each new path is looked for in the result: one that is missing there and still on disk makes the content "cannot be measured", and the sentence names it.

**Why a temporary index** (the Rust engineer's probe, 2026-12-26, git 2.54: 60 of 60 cases gave the blob of `git add` and wrote no object, with `core.autocrlf` true, input and false, ten attribute settings with a clean filter and `ident` among them, and CRLF or LF in the index):

- `hash-object` gives another blob than `git add` when the index already holds CRLF and git decides the line ends by itself (`core.autocrlf` true or input, or `text=auto`): it converts them, `git add` keeps them. `--no-filters` and `-c core.autocrlf=false` both fail with a clean filter. `hash-object --stdin-paths` also stops at a skip-worktree file that is not on disk (a sparse checkout).
- A copy of the real index does not do: it keeps the marks, and an edited "assume unchanged" file was missed. Rows fed by `--index-info` carry no marks, but the mode, which Windows cannot read from the file; the mode in the stamp is the one of the result too.

**How it is fed.** The rows for `--index-info` are those of step 1 without their tag (`<tag> <mode> <id> <stage>\t<path>`; the tags H, S, h and s were seen), so no path is ever an argument: 5000 of them do not fit a command line on Windows, and git would read some names as patterns. The paths for `--stdin` go in the order `status` gives them, tracked before new, so that a file that became a folder, or a folder that became a file, is taken out before the new one comes in.

**The temporary index** has an absolute path in a new folder of its own for each measurement, in the host's data folder, where a fenced check cannot write; it is removed afterwards, also after a failure. It holds paths and ids, no content. The real index is never written. `-c core.splitIndex=false` goes on both `update-index` calls too: with that setting on, git would put a shared part of the index into the repo's own `.git`. (This and the order above come from reading, not from the probe: R3 tests them.)

**Oldest git: 2.15**, for `--no-optional-locks`; `status --porcelain=v2` needs 2.11, and the options of `ls-files` and `update-index` used here are older than both. The app's sidebar uses the first two already, so the stamp asks for nothing newer. These numbers are from knowledge of git and **not tested on an older git**: only 2.54 was run. A git that refuses an option gives "cannot be measured", never a stamp.

**A marked file is looked at only after its path.** The host walks the path from the top of the repo and asks of each folder whether it is a link, before it looks at the file itself. The first link stops the walk: what lies behind it is not in the folder, so it is not looked at, and the file counts as not on disk: `absent`.

**Git LFS is accepted.** The guard lets the LFS filter pass only with the exact values `git lfs install` writes, and `git-lfs` is then the owner's own program, found on the PATH below. So it may run while the stamp is taken (AC23). When it is missing and a changed or marked file needs it, `filter.lfs.required` decides: with `true`, which `git lfs install` sets, the content "cannot be measured"; without it git takes the content unfiltered and ends with 0, so there is a stamp, of the blob a `git add` would write there too. Two things hold for a repo **without** LFS only: that nothing is written into `.git`, and that no program but git runs. In a repo with LFS, `git-lfs clean` probably keeps a copy of a changed file under `.git/lfs`, as at a `git add`; git's own objects and the index stay as they are there too.

**Not tested yet:** `core.safecrlf`, Windows, a real `git-lfs`.

**The commands that run:** `rev-parse --show-toplevel`, `ls-files -s -v -z`, `status`, `update-index` twice, `ls-files -s -z` on the temporary index, and for AC24 `merge-base HEAD refs/remotes/origin/HEAD` and `diff`. The full name of the ref is given, so a branch named like an option is never taken for one. All of them go through `guard::at(.., Who::Auto)`, with the PATH of `hardened::clean_path` (absolute entries only, none inside the folder); the host sets `GIT_INDEX_FILE` on the command it gets back. Where the guard refuses a repo for its settings, no command that reads the files is started (AC23). `rev-parse` and `ls-files -s` still run there: they read only what git stored.

**When it cannot be measured** (the guard refuses, more than 5000 changed files, a list over 64 MiB, another repo inside the folder that git does not ignore, a new file whose name git refuses, more than 30 s), a check does not start: "Không chạy", with the guard's or the host's sentence. An existing result then reads "Cũ", never "Đạt".

**Cost.** Two git commands whose cost grows with the number of tracked files, `status` being the one the app already runs for the sidebar, plus the three of step 3, which see only the changed and marked files (none of them runs when there are none). It is taken before a check, after it, and when a screen asks (AC27). Not on a timer. The two around a check, and the one a stage or "Xong" decides by, always start fresh and never take an answer that is there or under way: a short check that rewrote a file would else read "Đạt". Only a screen's read may take an answer under 5 s old. It is to be measured once on a repo of about 100 000 files; over 2 s there, the screen shows the last answer while it waits.

**What the check itself writes.** Ignored files (`target/`, `node_modules/`, `dist/`) do not count. If the stamp after differs from the one before, the result is stored as changed by itself and reads "Cũ" at once (AC20). It stays so even when the files are put back.

**A result counts** only when its stamp is the folder's now, its command is the approved one, and no lần chạy without a person at it started in the folder while it ran (AC21).

**Known limits.** A changed file inside a submodule is not seen until its commit moves. An ignored file (`.env`) can change a result and is not seen: AC19 says so. A program with the owner's rights can deceive the stamp; a fenced check or run cannot write git's settings.

**Two known limits read "Cũ" too early**, never "Đạt" wrongly: the two exceptions to AC19. Running the check once more after the `git add` ends both.

*A marked file behind a link.* When the folder `sub` was replaced by a link, the marked file `sub/a` counts as `absent`. `git add -A` drops `sub/a` and keeps only the link `sub`, so the stamp moves at `git add`.

*A folder renamed only in its case* (R3's finding, accepted 2026-12-26). Where the disk does not tell case apart (macOS), a folder renamed outside git only in its case (`sub` to `Sub`) and then given a new file: the temporary index names that file `Sub/new`, `git add -A` names it `sub/new`. So the stamp moves at `git add`, although the content is the same. It never goes the other way: another name gives another stamp. A fix would copy git's own folding of folder names into the host, for a rare case that is safe as it is.

**AC24** uses the same reading: changed and new paths, plus `diff --name-only` from where the branch left origin's default branch (HEAD when there is none), compared by file name in any subfolder. At most five are kept.

### 10.6 The store: step 42, floor 42

After V4-1's step 41. The floor rises: a waiting row is a start, and later a Việc closes by these rows.

```sql
CREATE TABLE check_runs (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
  repo TEXT NOT NULL, folder TEXT NOT NULL, folder_made TEXT,   -- NULL where the system gives none; creation time: a new worktree at an old path is another folder
  name TEXT NOT NULL,               -- of the check; '' is the preparing command
  command TEXT NOT NULL, approval TEXT NOT NULL,
  by TEXT NOT NULL,                 -- who started the work it checks: 'desktop' in V4-2
  item_id TEXT, execution_id TEXT,
  state TEXT NOT NULL CHECK (state IN ('waiting','running','passed','failed','timeout','stopped','lost','refused')),
  reason TEXT, fenced INTEGER, no_network INTEGER,   -- no_network 1: fenced, with no way to the proxy (10.2)
  asked_at TEXT NOT NULL, started_at TEXT, ended_at TEXT, exit_code INTEGER,
  stamp TEXT, changed TEXT CHECK (changed IN ('self','run')), flagged TEXT,
  out_hash TEXT, out_bytes INTEGER, out_tail TEXT);
CREATE UNIQUE INDEX check_runs_open ON check_runs (folder, name) WHERE state IN ('waiting','running');
CREATE INDEX check_runs_of ON check_runs (folder, name, seq);
INSERT INTO store_floor VALUES (42, 42);
```

- "Cũ" is not a stored state: it is computed when asked.
- The unique index makes a second press give the row that is there.
- At each end, rows past the tenth of a check in a folder and rows over 30 days old go; a waiting or running one never does.
- `reason` is one word: `approval`, `fence`, `folder`, `unmeasured`, `prepare`, `program`, `port`, `gone`. The host makes the sentence when it answers `check.results`, in its Desktop's language (`lang::tr`), and sends it as `message`; the guard's own is asked again, not stored. The words and sentences:

| `reason` | State | When | `message` |
| -------- | ----- | ---- | --------- |
| `approval` | refused | the list is `void` | Duyệt không còn hiệu lực. Duyệt lại trong Cài đặt. |
| `gone` | refused | the list was removed or saved anew while the check waited, and has no check of this name with the command the row was asked with | Danh sách kiểm tra đã đổi từ lúc bấm chạy. Chạy lại để dùng lệnh đang có. |
| `fence` | refused | the start mark did not come, the fence could not be looked at, or `sandbox::refusal` refuses | the sentence of `sandbox::refusal`; else: Không dựng được hàng rào, nên lệnh không được chạy. |
| `folder` | refused | the folder is gone, is another one (`folder_made`), or is no worktree of the repo any more | Thư mục không còn. / Thư mục này không còn là worktree của repo đã duyệt. |
| `unmeasured` | refused | the stamp could not be taken (10.5) | the guard's or the host's sentence, asked again (for a name git refuses: Git không nhận tệp {path}, nên không đo được nội dung thư mục. Control characters in the path are made visible); when it can be measured by now: Lúc đó không đo được nội dung thư mục. Chạy lại. |
| `prepare` | refused | the preparing command did not end with 0 | Chuẩn bị không đạt ({command}, mã thoát {code}). Past its limit or stopped: Chuẩn bị quá giờ. / Chuẩn bị đã bị dừng. When its row is there no more: Chuẩn bị không đạt. |
| `port` | refused | a typed port stayed taken (10.2) | Một trong các cổng đã khai ({ports}) đang có chương trình khác dùng. Đóng chương trình đó rồi chạy lại. |
| `program` | **failed**, with no `exitCode` | the program was not found or could not be started, or an argument was refused (10.4) | Không khởi động được {program}. Xem nó đã được cài trên máy của host chưa. On Windows also: Tham số có dấu như & hoặc % cũng có thể bị từ chối. |

`message` is there for every `refused` row and for `program`, and nowhere else. It can hold a command or a path, so like the rest of the answer it is in no event and no log.

### 10.7 The contract

Capability: **`checks.run`**, beside V4-1's `checks`. Roles, forwards and refusals are V4-1's (11.3). `CheckDef` gets one more field, `localPorts?: number[]` ("Mở cổng trên máy này"), left out when empty, so lists approved before keep their approval; the app sends it only to a host with `checks.run`. The host refuses more than 20, one outside 1024 to 65535 and one named twice (`invalid_args`), and stores them sorted. The field is shown for every host, with one line under it: "Chỉ cần khi host là macOS và kiểm tra tự mở máy chủ ở cổng cố định. Trên Linux, kiểm tra luôn có mạng riêng." The question names the ports of each check.

**The question of "Lưu và duyệt" says what a fenced check may reach** (security, 2026-12-27; wording decided 2026-12-28, Đổi 2026-12-28). It shows one line, where `canFence` is true and the list is not being removed, chosen by what the host reports. **No new field**: the page uses `canFence` and `canRun` of the card (Đổi 2026-12-28, architect):

| System | `canFence` | `canRun` | Line |
| ------ | ---------- | -------- | ---- |
| macOS | true | true | Lệnh kiểm tra chạy trong hàng rào, và có thể kết nối tới các tên miền được phép trong Cài đặt. |
| Windows | false | true | none |
| Linux that runs no check (before R4b; since 2026-12-29, an unsupported host) | true | false | none (Đổi 2026-12-29; it was "Lệnh kiểm tra chạy trong hàng rào và không có mạng.") |
| Linux after R4b | true | true | Lệnh kiểm tra chạy trong hàng rào, và có thể kết nối tới các tên miền được phép trong Cài đặt. |
| any system | false | any | none |

The line goes in the same build as the hash of version 2 (15.1, release conditions). AC63 checks it. **R4b** raises the version of the hash (`HASH_VERSION`) to 3 **on Linux only**, so a list approved under "không có mạng" reads void, `network`, and needs one new approval; security reads this with the Linux part of R4b.

**The flag.** `HostStatus` gets **`checksRun: boolean | null`** (Rust `checks_run`), from the cap `checks.run` of this machine's host. It is not `checks`: hosts have sent that cap since V4-1 and run nothing. The page offers "Kiểm tra" by it:

| `checksRun` | "Kiểm tra" on the Việc and the Task |
| ----------- | ----------------------------------- |
| `true` | works |
| `false`, said by the host: it lists no `checks.run` | AC10's sentence, no row and no run button. **On a Linux host** (Đổi 2026-12-28, P7): "Kiểm tra có hàng rào chưa chạy được trên Linux ở bản này." instead, since a restart does not help there. Đổi 2026-12-29: only an unsupported host (WSL, an unknown processor) lacks `checks.run` on Linux, and it reads "Kiểm tra có hàng rào chưa chạy được trên máy Linux này ở bản này." |
| `null`: no host, or not known yet | "host not ready"; the last read stays, nothing is sent |
| absent: the app under the page does not know the flag | nothing is drawn |

**The system of the host** (Đổi 2026-12-28, architect). The answer to `hello` gets one optional field **`os`**: `macos`, `windows` or `linux`. The host sets it from its own build, and leaves it out for a hook, as it does `hostUid`. The Desktop's forward copies it to `HostStatus.os` and to `ChecksHere.os`, beside `canRun`. The page decides with **one pure function in `src/lib/checks.ts`**, with its own check: it shows the Linux sentence only when `checksRun` (or `canRun`) is `false` **and** `os` is `linux`. With no `os` the host is an older one, and AC10's sentence stays. The `host_too_old` text of `checks_ready` (`pty_host.rs`) gives the restart advice and takes the same choice. The test of the exact keys of `hello` (`host/tests.rs`) and every `HelloOk` literal take the field.

- Only an explicit `false` is an older host. Absent never shows AC10's sentence.
- **R7 puts `checks.run` in the host's `hello`**, when the runner can really run: R5, R6 and R7 are all in. R5 makes the constant (`CAP_CHECKS_RUN`) and the field, and sends no cap. The field and the cap reach `main` in one commit (10.10): with the field alone, a new host would read as an old one.
- **A remote host.** The flag speaks of this machine's host only. For another host the run commands answer `host_too_old` without sending a frame, and the page then shows the row `false`. The card in Cài đặt sends no run command, so the answer of `host_check_list` gets `canRun: boolean`. The forward fills it from the caps of the host it asked, this machine's too; it is not on the wire.

| Wire | Tauri | Args | Answer |
| ---- | ----- | ---- | ------ |
| `check.run` | `host_check_run` | `{ folder, names?: string[], item?: string, execution?: string }` | `{ runs: CheckRun[] }` |
| `check.stop` | `host_check_stop` | `{ id }` | `{}` |
| `check.results` | `host_check_results` | `{ folder }` | `CheckResults` |

```ts
type CheckState = "waiting" | "running" | "passed" | "failed" | "timeout" | "stopped" | "lost" | "refused";
type CheckRun = {
  id: string; name: string; command: string; state: CheckState; reason?: string; message?: string; fenced?: boolean;
  noNetwork?: true; // it ran fenced and `reach_proxy` gave an error (10.2); never with fenced: false
  waitsFor?: "run" | "check" | "port"; // only with waiting; absent until the worker has looked at the row
  askedAt: string; startedAt?: string; endedAt?: string; exitCode?: number;
  stale?: "approval" | "command" | "self" | "run" | "unmeasured" | "content"; // only with passed and failed; the first that holds, in this order
  passedAfterFail?: true; flagged?: string[];
  output?: string; outputBytes?: number; outputHash?: string; outputKept?: false; // false: could not be filtered
};
// one entry per check of the list, in its order, with its newest row; `prepare` is the preparing command's newest row
type CheckResults = {
  repo: string | null; list: CheckList | null; checks: { name: string; required: boolean; run: CheckRun | null }[]; prepare: CheckRun | null;
  folderGone?: true;    // the folder is not there
  unmeasured?: string;  // why the content cannot be measured now, for every row with that `stale`
};
```

Added from the V4-3 draft, before R5 (advisor, on the PM's delegation, 2026-12-26): `waitsFor`, `stale: "approval"`, `folderGone`, `unmeasured`, the push `Event::Checks` also when `waitsFor` changes, and the rules below. `check.stop` was there already.

- **`waitsFor`** is what held the row when the worker last looked: `run`, a headless lần chạy in the folder; `port`, the 40 s of 10.2; `check`, another check or preparing command on this host, in any folder. It is kept in memory, not in the store. V4-4 adds a word for the run limit.
- **`noNetwork`** is set on the row of a check or of the preparing command, on every system. The page writes its own words from it, as for `fenced`: "Không có mạng" on the row, and under it "Host không mở được đường ra mạng cho lệnh này. Trên Linux, cài `socat` bằng trình quản lý gói của hệ thống rồi chạy lại." It changes no state: a "Đạt" stays a "Đạt".
- **`stale: "approval"`**: the list is `void`, so no command is the approved one and no result counts (10.5).
- **A folder that is gone** still answers with its last results: the repo is then the one its newest row names, `folderGone` is set, and `passed` and `failed` rows are `unmeasured`. With no row, `repo` is null. Rows of an earlier folder at the same path (`folder_made`) are never shown.
- **`check.stop`** takes the `id` of any row, the preparing command's too. A waiting row becomes `stopped` at once. For a running one it answers at once, and the row becomes `stopped` when its processes are gone; the push tells. A row that has ended is left as it is, and an id nobody has is `not_found`. When the preparing command is stopped, the checks that waited for it read `refused`, `prepare`.

- **`check.run`** without `names` takes every check. `names: [""]` runs the preparing command again. It answers at once with the waiting rows. `folder` must be the approved repo, or a worktree that repo itself lists under a workspaces folder (the default ones or `worktreeRoot` of that host's settings), told by file reads (`recorded_git`). `item` and `execution` must exist, and the execution's folder must be this one.
- **Push.** `Event::Checks { folder }` goes only to a connection that has asked `check.results` of that folder, so an old client never gets it. It is sent when a row is made, changes its state or changes its `waitsFor`. It holds no state and no text.
- **`folder` in the push is the text the page asked with**, byte for byte, never a resolved path (`/private/tmp/x` for `/tmp/x`, another case on Windows). The page compares it as text with the `cwd` of the Task, and nothing polls, so another spelling is a change nobody sees. The host keeps, for each connection, the spellings it asked `check.results` with (the 200 newest), beside the folder each leads to, and sends one push for each spelling of the folder that changed. The forward passes the text on as it came.
- **Events** (log): `check.asked`, `check.started`, `check.ended`. They hold ids, the state, the exit code and `fenced`; never a command, a path or output. `corr` is the Việc; the lần chạy is in `data.execution`.

**The worker.** One thread, woken by a press, by the end of a run and by the start of the host; no timer. For the oldest row that can go it takes in order: `fence_look_checked`, the approval (all of 11.4, read again), `sandbox::refusal` (with "Chỉ chạy khi có hàng rào" on, the check reads "Không chạy", as a run by hand is refused there), the folder, no headless run going in it, the preparing command when needed, the stamp; then it runs. The state of the list is read again right before each command starts, not only at the press. A row whose folder is busy waits and does not hold the others. While a check runs it counts in `Host::run_started`, so the host stays up. At the start of a host, `running` rows become `lost`; waiting ones go through the same steps.

**AC21** is read as a headless lần chạy. A Claude tab can stay open for days, and a check would never start; what it edits meanwhile makes the result "Cũ".

### 10.8 Versions

| Desktop | Host | What happens |
| ------- | ---- | ------------ |
| of V4-1 or older | new | nothing new is asked or sent, except that a list with `localPorts` fails the whole `check.list` answer there (`CheckDef` refuses unknown fields): failing is safer than showing a list without its ports; whether a V4-1 Desktop was ever released is not known (no tags) |
| new | of V4-1 | `checks` without `checks.run` (`checksRun` is `false`): the list works, "Kiểm tra" shows AC10's sentence and no run button, `localPorts` is not offered |
| new | older | as in 11.5 |
| any | an older host binary on this store | refuses to open it |

### 10.9 What the later steps take from here

- **V4-4.** `by` is `desktop`, `plan:<id>` or the name of what started the work, as a lần chạy has it; `by_hand(by)` decides AC33, AC34 and AC36. A check becomes an entry of the line in `tasks/places.rs` and counts in the going runs. A stage's checks start only when its steps have ended, so a limit of 1 does not lock. The kill switch calls the same stop.
- **V4-5.** `Stage.checks: string[]`, left out when empty: an old Desktop opens every workflow that has none, and refuses the others by its unknown-field rule (AC44). The fixer gets the stored `output`, never the raw one.
- **V4-6.** One function `checks_unmet(folder)` gives the required checks that are not "Đạt" now, with their states. The stage and "Xong" both ask it. It measures before it takes a store lock.

### 10.10 Tasks

| Task | Owner | Size | Files | Covers | After |
| ---- | ----- | ---- | ----- | ------ | ----- |
| **R2** The profile and the `bwrap` arguments, the start mark, trial 1 and 2 | rust | M to L, **critical** | `host/command_fence.rs` with its tests (new), `host/mod.rs`, `host/runtime/claude/sandbox.rs` (only if a private function must be opened to the crate) | AC11 (all but the domains) | |
| **R3** Stamp | rust | S to M, critical | `git/content.rs` with its tests (new), `git/mod.rs` | AC19, AC23, AC24 | |
| **R4** Proxy, trial 3 | rust | S to M, **critical** | `host/command_proxy.rs` with its tests (new), `host/command_fence.rs` | AC11 (the domains) | R2 |
| **R4b** The way to the proxy on Linux, trial 3 there | rust | S to M, **critical** | `host/command_fence.rs`, `host/command_fence_tests.rs`, `host/runtime/claude/sandbox.rs` (`check_state` and the first probe, only), the Linux leg of trial 3; **`HASH_VERSION` 3 on Linux only** (Đổi 2026-12-28: a list approved under "không có mạng" reads void, `network`; security reads it with this task) | AC11 (the domains), AC22 on Linux | R4 |
| **R5** Wire, store, forwards | rust | M, standard | `host_proto/{check,mod,msg,tests}.rs`, `host/roles.rs`, `host/store.rs` (step 42), `host/store/checks.rs`, `pty_host.rs`, `lib.rs` | | V4-1 |
| **R6** Runner | rust | M, **critical** | `host/command_run.rs` with its tests (new), `host/runtime/claude/envallow.rs` | AC12, AC14, AC15, AC16 | R2 holds |
| **R7** Worker and results | rust | M, critical | `host/tasks/checks.rs`, `host/tasks/checks_tests.rs`, `host/tasks.rs`, `host/server.rs`, `host/redact.rs` (`tail`) | AC8 (worktrees), AC13, AC17, AC18, AC20, AC21, AC22 | R3, R4, R5, R6 |
| **F2** "Mở cổng trên máy này"; the "chưa chạy" sentences of 11.6 go, the card reads `canRun` | frontend | S, standard | `src/components/settings/ChecksCard.tsx`, `src/lib/checks.ts`, `src/lib/checks.check.ts`, `src/lib/en.ts`, `src/types.ts` | (10.2, Localhost), AC10 | R7 |
| **Q2** Tests | qa | S | `e2e-real/checks.spec.ts` (new), `e2e/checks.spec.ts` | AC11, AC13, AC15 on the real app; F2's choice | R7, F2 |
| **S2, S3** | security | | read only | S2: R2's profile and test together, **before the first run** and after any change to either; then the trial's report, and R4; R4b's text and tests before their first run. S3: R6, R7 | |
| **E1** | EM | S | `.github/workflows/ci.yml` (the trial's test beside the two of the fence leg; the trial file is kept outside the public repository for now, so this waits), `HANDOFF.md` | | R2 |

What each Rust task takes from 10.2 to 10.4:

- **R2:** `(deny default)` and the names; paths by `-D`; the start mark; session and descriptors, as one function R6 calls too; the typed ports in the profile and the function that binds them before a start; the list of mount names that were absent; the probes and the real work.
- **R4:** the proxy, its addresses and limits, the values of the variables; trial 3 on macOS. It does not touch `host/tasks/reactions.rs` (10.13).
- **R4b:** the second text and its tests; `reach_proxy` for both systems; `check_state` and `--proc /proc` in the first probe, in `sandbox.rs`. The other tasks can be built without the second text, but **V4-2 is not released on Linux before R4b** (10.2, what it does not protect). No release is made with R7 in and R4b out, or `hello` leaves out `checks.run` on Linux until R4b is in. **Done 2026-12-29:** R4b is on main and Linux lists `checks.run`.
- **R6:** the temporary folder, new, 0700, never used again; the proxy started before the fence and dropped with the check; `reach_proxy`, then `env` set last (when `reach_proxy` fails: the proxy dropped before the start, no variables, and the check still runs; the runner's answer keeps this apart from an error of `fence()`, see R7); the wait for the start mark under the time limit and "Dừng"; the thread that starts `bwrap` lives until the check has ended; the program and `PATH`; the stop with descendants; the Windows job and the suspended start; "Không chạy" without a start mark or when a typed port is taken; removing the leftover mount files; the hash and the raw window.
- **R7:** the worker applies the switch "only fenced runs" itself through `sandbox::refusal`, before a check starts (the fence's own list no longer refuses for it); a test holds it; the filter, then the cut counted in the raw window; the reasons `fence` and `port`. **It tells an error of `fence()` from one of `reach_proxy()` by the call, not by the text:** the first is the reason `fence` and nothing runs; after the second it drops the proxy, sets no proxy variable, runs the check inside the fence with no network and stores `no_network`. `canFence`, `sandbox::refusal` and `fenced` ask with the state of a check (10.2, "No `socat`"). A test holds each: with the second, the check ends with its own exit code, none of the eight variables is in its environment, and nothing listens for it any more. `localPorts` in `check.save`; no second start; the cap `checks.run` in `hello` (10.7), and V4-1's test that the caps do not hold it, turned over.

No new crate. `bootstrap_look_up` and `bootstrap_port` are in the system library every macOS program is linked with, so the test declares them in an `extern "C"` block, in the test only, as `keychain/security.rs` does for its two functions. The rest is in `libc` and `windows-sys`.

R2 and R3 touch no file of V4-1 and can start beside it. R2 declares the modules of R4 and R6 in `host/mod.rs`, so those do not touch it. A new `Command` needs its arm in `host/server.rs` to compile, so R5 and R7 are one commit by one engineer, in that order. `ls-files` takes `-s`, `-v` and `-z` together on git 2.54 (probe of 2026-12-26), so it is one command. R3 first confirms that a `GIT_INDEX_FILE` set on the command of `guard::at` reaches git: `git::command` removes only the inherited one, by reading; a test holds it, with the real index unchanged byte for byte.

Checks: `cargo test --manifest-path src-tauri/Cargo.toml --lib <module>`, and clippy for the app and for `iketerm-host`. CI runs the Rust tests on three systems: AC15 and the `.cmd` test prove nothing on macOS alone. The CRLF test does reproduce there, as written below.

Tests that must exist beside one for each criterion:

- The stamp of a folder is the same before and after `git add` and `git commit`: a CRLF file, an executable file, a link (one that points nowhere too), a new file, a deleted one, a file that became a folder and the reverse, a name with a line break, an unmerged path once it is resolved. The CRLF file is committed with `core.autocrlf` off, which is then turned on, and the file edited: only so does the index hold CRLF, on every system.
- Taking the stamp writes no object, leaves the real index as it was and adds no file to `.git`, also with `core.splitIndex` on (a repo without LFS). A marked file behind a folder that is now a link is not looked at and counts as `absent`. A sparse checkout, whose marked files are not on disk, is measured; its stamp is the same after `git add` and a commit, and another after the sparse set changes.
- A marked file ("assume unchanged", and "skip worktree") that is deleted changes the stamp.
- A new file whose name git refuses (`x/git~1/f`, `.git./x`, a link named `.gitmodules`; each where the system can make it) gives "cannot be measured" with its path, and no stamp. A new file that is gone before it is read does not.
- A check that ends in under a second and rewrites a tracked file reads "Cũ".
- A file marked "assume unchanged" and then edited changes the stamp.
- A canary that the 8 KiB cut falls on leaves no part of itself in any file of the data folder.
- A `check_lists` row changed in the database runs nothing.
- R7, the answer to a screen: each `reason` gives its sentence in both languages; a check that waits behind one in **another** folder says `check`, and `run` behind a lần chạy; a list saved with another command while a check waits gives `gone` and runs neither command; a void list gives `stale: "approval"`; a removed folder gives its last results with `folderGone`, none of them without `stale`; a stop of a waiting row, a running one, an ended one and an unknown id.
- R5, the flag: `checksRun` is `null` with no host, `false` for a host that lists `checks` only, `true` for one that lists `checks.run`; `canRun` says the same of a remote host; the forward gives the page the `folder` of a push unchanged.
- R7, the flag and the push: `hello` lists `checks.run`. A folder asked through a link (macOS, Linux) and in another case (Windows) is pushed with the text it was asked with. Two spellings of one folder give two pushes, and a connection that did not ask gets none.

### 10.11 For `security-reviewer`

The fence and proxy (10.2) with the trial's report; **the way to the proxy on Linux (R4b), its text and tests before the first run**: the arguments, the descriptors, that no mark comes without the proxy's `403`, that nothing outside reaches the port, that a missing or unseen `socat` takes the network and never the fence; the proxy variables set last; a folder name with a quote, a bracket or a line break, which reaches the `sandbox-exec` profile only as a parameter (tested); the stop on three systems, `.cmd` files and the environment (10.4); filter first, cut after; the folder rule (10.7); "Mở cổng trên máy này" on macOS; that no event, log line or push holds a command, a path or output.

### 10.12 Left out

A choice to run one check without the fence, on a host that can fence (advisor, 2026-12-25, in `PLAN.md` section 6). A memory limit; variables for one check; a preparing command that runs again when a lock file changes; older results on a screen (kept, only used for "đạt sau khi hỏng"); the unused compare command of `git/checks.rs`, which stays as it is; a search for processes that left the group; a list of the domains the proxy refused a check.

### 10.13 Extension HTTP address rule (proposal, not part of V4-2)

An extension's HTTP request (`host/tasks/reactions.rs`) has an address rule of its own, older than the proxy's. Proposal: both use the one rule of the proxy (`command_proxy::public`), so there is one place to keep right. It changes what is refused to an extension the owner has approved, so it is a step of its own with its own ticket, test and security read, and R4 leaves the file as it is. Until then there are two rules.

## 11. Design of V4-1 (IKE-411)

V4-1 stores a list and its approval. It runs nothing and reads no file of the repo on the host. It follows column rules (`host/tasks/column_rules.rs`, `host/store/column_rules.rs`), with one difference: the button is "Lưu và duyệt", so saving and approving are one act and there is no saved draft.

V4-1 can be released without V4-2: the cap `checks` promises the list and its approval only, and `checks.run` comes with the runner.

### 11.1 What the trial of 10.3 can still change

No table, command, type or rule of V4-1. If the fence of option (a) does not hold on a system:

| Part of V4-1 | Then |
| ------------ | ---- |
| `canFence` in `check.list`, `check.save` and the question | stays, with the same meaning: "this host can fence a check". Only the answer changes: V4-1 takes it from `sandbox::fences(&run_state(..))`, the answer for runs; V4-2 would answer `false` for checks on that system |
| Approvals given there on `canFence: true` | the owner was not shown AC3's sentence, so V4-2's store step voids them once, there only. The column `can_fence` is kept for this |
| The void by the fence (AC9) | stays. On that system it would ask for one approval more than needed when the fence for runs comes on: harmless |
| `localPorts` ("Mở cổng trên máy này") | **not in V4-1**: not in the body, the type or the screen |

`localPorts` is added by V4-2 as an optional field that is left out of the body when it is not set. The hash binds the stored body, so a list approved before has the same hash and stays approved; typing a port is a change like any other and needs "Lưu và duyệt". An app offers it only to a host with `checks.run`.

### 11.2 The store: step 41, floor 41

41 is the next free number on 2026-12-25 (the last is 40); look again before writing it. The floor rises because the row holds an approval and a void, which an older host would ignore.

```sql
CREATE TABLE check_lists (
  id TEXT PRIMARY KEY,              -- 'cl-…', what the event log and the audit name
  repo TEXT NOT NULL UNIQUE,        -- path of the main worktree, as `items::repo` gives it
  repo_made TEXT,                   -- creation time of that folder at the approval; NULL: the system gives none
  body TEXT NOT NULL,               -- JSON: checks and preparing command, each as written and as split arguments
  can_fence INTEGER NOT NULL CHECK (can_fence IN (0, 1)),   -- what the question said
  approved_hash TEXT,               -- NULL: the approval was taken back
  approved_by TEXT NOT NULL,        -- the Desktop key's fingerprint
  approved_at TEXT NOT NULL,
  fence_void TEXT);                 -- when the fence took the approval back
INSERT INTO store_floor VALUES (41, 41);
```

`body` is `{"checks":[{"name","command","args":[…],"minutes","required"}],"prepare":{"command","args":[…]}|null}`.

### 11.3 The contract

Capability: **`checks`** (V4-2 adds `checks.run`). Both commands need a proven Desktop (`Need::Desktop`), the read too: it holds the owner's commands. Both forwards serve any host, as `host_place_list` does: `host_id` absent is this machine. `HostStatus` gets `checks: boolean | null`, as `places`.

| Wire | Tauri | Args | Answer |
| ---- | ----- | ---- | ------ |
| `check.list` | `host_check_list` | `{ repo?: string }` | `ChecksOk` |
| `check.save` | `host_check_save` | `CheckSave` | `CheckSaved` |

```ts
type CheckDef = { name: string; command: string; minutes: number; required: boolean };
type CheckList = {
  id: string; repo: string; checks: CheckDef[]; prepare: string | null;
  state: "approved" | "void";
  void?: "fence" | "changed"; // with state "void" only (11.4)
  approvedAt: string; // of the last approval, also when void
};
// `repo`: the main worktree the asked folder stands for; null when none was asked, or it is in no git repo
type ChecksOk = { canFence: boolean; repo: string | null; lists: CheckList[] };
type CheckSave = { repo: string; checks: CheckDef[]; prepare: string | null; canFence: boolean };
type CheckSaved = { list: CheckList | null }; // null: removed
```

In Rust: `host_proto/check.rs`, camelCase, `minutes: u32`, args with `deny_unknown_fields`. In Tauri the args travel as `{ hostId?, args }`, as the column rule commands do.

- **`check.list`** without `repo` gives every list, by path. With `repo` it looks for that exact stored path first, and resolves the folder to its main worktree only when there is none; so a folder that is gone is still found. A row whose body cannot be read comes with empty `checks`, `void`, `changed`, and does not hide the others.
- **`check.save`** takes these steps in order, and writes nothing unless all pass:
  1. the caller;
  2. the names and commands, by the rules below;
  3. the repo: the path sent must be the main worktree itself, as `check.list` gave it, or the save is refused ("Thư mục này không còn là repo vừa hỏi. Đọc lại rồi duyệt."; when a list is stored for exactly that path, as after a move that left a link: "Thư mục này giờ là một repo khác. Bỏ danh sách này rồi lưu lại."), so an approval never lands on another repo than the question named; and its creation time;
  4. no secret in a command, no saved value in a name (below);
  5. `fence_look_checked`: an error refuses the save. An approval given just after the fence came on is then not voided by the next look;
  6. `canFence` compared with the host's answer;
  7. the audit signer;
  8. in one transaction: the count of lists (a new one only), the row with its hash and an empty `fence_void`, and the audit row.
- **To remove** a list, send `checks: []` and `prepare: null`. Only the exact stored path is looked for, never a repo resolved from it. Only the caller is checked: no `canFence`, no look at the fence, and the audit key is not waited for (`stop_signer`, as `column_rule_withdraw`); a row the audit could not take is the event `check_list.audit_failed`. A list that is not there answers `list: null` too. A preparing command without a check is refused.
- **The question** names the repo by `ChecksOk.repo`, and the app sends that path. It shows each check's time limit, and "tối đa 10 phút" for the preparing command, whose limit is fixed.
- **Limits:** 100 lists on a host, 10 checks in a list, a name of 1 to 40 characters, unique whatever its case, a command of 1 to 1000 bytes, 1 to 60 minutes.
- **Hidden characters** are refused anywhere, in a name and in a command, quoted or not: `char::is_control`, `steprun::is_format`, what `redact.rs` treats as hidden, the fillers and blanks that show nothing (U+115F, U+1160, U+17B4, U+17B5, U+2800, U+3164, U+FFA0, U+FFF9 to U+FFFB), U+2028, U+2029, and any white space but the plain space.
- **A command becomes arguments once, when it is saved.** Spaces separate; single and double quotes group and are taken away; nothing is expanded (`$X`, `~`, `*` and `\` stay as written). Refused outside quotes: `&`, `|`, `;`, `<`, `>`, with AC4's sentence (a single `&` too: a shell reads it as "in the background"). Refused anywhere: a `\` right before a quote or a space, since a shell would read it another way; a quote that is not closed; an empty command or an empty first argument; a first argument with `=`, looked at after its quotes are gone.
- **No secret in a command.** The filter of the run record (`known.rs`: its own `Run`, dropped after) judges each command; one it would change is refused, named by position only. Every argument, the command as written and its arguments joined by a space are first searched for the saved values alone (a small `Filter` method over `values_in`). Then the list is read by `Filter::input`, where an argument that does not start with `-` and is made only of letters, digits and `- _ . / :` is read with a space for each `:`, or `npm run auth:test` and `//auth:all` would be refused as a name with its value. An unknown secret typed as `token:abc` passes: the owner sees it in the question, and it stays on this host. When the saved keys cannot be read, the save is refused.
- **Time.** Reading the keys can take 45 s and the audit key 5 s, over the 20 s a call waits. The forward of `check.save` uses `call_within` with 90 s, and the button shows that it is working. After a call with no answer the app reads the list again before it says anything.

Refusals (`invalid_args` unless named), each with one sentence in the app's language:

| When | Vietnamese |
| ---- | ---------- |
| a sign of AC4 | Mỗi kiểm tra là một lệnh, không nối hay chuyển hướng. |
| a first word with `=` | Lệnh bắt đầu bằng tên chương trình, không đặt biến ở trước. |
| a hidden character, in a name or a command | Tên hoặc lệnh có ký tự ẩn: gõ lại bằng tay. |
| a quote not closed, empty, an empty first argument | Lệnh kiểm tra không đọc được: xem lại dấu nháy. |
| a `\` before a quote or a space | Dấu \ ngay trước dấu nháy hoặc dấu cách không dùng được ở đây. |
| a secret in a command | Kiểm tra thứ {n} có khóa hoặc mật khẩu trong lệnh. Hãy bỏ nó ra. ("Lệnh chuẩn bị có…" for the preparing command) |
| a saved value in a name | Tên của kiểm tra thứ {n} có khóa hoặc mật khẩu. Hãy bỏ nó ra. |
| the saved keys, or the fence, could not be read | Host chưa kiểm tra được danh sách này nên chưa duyệt. Thử lại sau. |
| two checks of one name | Hai kiểm tra trùng tên. |
| over a limit | the limit, with its number |
| `canFence` is not so any more | Cách host rào lệnh vừa đổi, hãy xem lại rồi duyệt. |
| not a proven Desktop | `forbidden`, as the item commands |
| an older host | `host_too_old`, AC10's sentence |

The screen shows a refusal beside the list and keeps what was typed. After "vừa đổi" it reads the list again and asks again.

### 11.4 The approval and what makes it void

`approved_hash` is the SHA-256 of `{v: 2, repo, repoMade, canFence, body}` as compact JSON, made of the values stored in the row, `body` parsed first so key order does not matter. What the host can do later does not enter it.

- Đổi 2026-12-27 (R8 built): the version is 2, not 1, and a list has a third void word, **`network`**: a list whose stored hash is of version 1 reads void, `network`. That includes a list approved on a dev build of V4-2. The owner approves once more; a new save lifts it, as 1 to 3 below. The sentence the owner reads for `network` is in the table of section 6 (V4-3, "A list to approve again"; decided 2026-12-28, P9).

A list is `approved` when none of these holds, looked at in this order each time it is read:

1. **`fence`**: `fence_void` is set or `approved_hash` is NULL. The host went from not fencing to fencing: `fence_void` in `store/switch.rs` sets `approved_hash` NULL and the time, in the transaction that voids monitors and column rules, one audit row each.
2. **`changed`**: the hash, computed now, is not the stored one.
3. **`changed`**: the folder `repo` is there, `repo_made` is not NULL, and the folder's creation time is another or cannot be read. Another repo took the place. A folder that is gone is not judged; V4-2 runs nothing there.
4. **`fence`**: `can_fence` is 0 and the host can fence now. This is needed beside 1: `fence_look` records "cannot fence" only after two probes that agree, so a list approved before that would miss the void.

Only a new save lifts 1 to 3; 4 also ends when the host cannot fence again, which is what the owner was told.

- **An edit in the app is never a stored state.** It is an unsaved form ("Chưa lưu", AC7), and `check.save` stores it approved. `changed` is about what happened outside the app.
- A host that stops being able to fence does not void (Q3): V4-2 then goes by the work it checks. From V4-4 on, such a list starts only what the owner pressed, until a new approval (12.2, C3).
- **What the hash is worth.** It finds a damaged row and a careless edit. A body that cannot be read is `changed` before any hash is made, so it never counts as approved (`column_rule_hash` hashes such a body as `null`: not copied). It does not stop a program with the owner's rights, which can write a row and its hash. The hash is also in the signed row `check_list.approved` (`to_state`), so the audit tells later which list was approved.
- **What the creation time is worth.** It tells a repo that was replaced, not one whose files were. Some programs change it (a restore, a copy with old times on macOS): the owner approves once more. Windows may give a folder made again within seconds under the same name the old time; not measured.

Audit kinds, all three in `DECISION_KINDS`: `check_list.approved` (class `Refused`: without the key nothing is saved), and `check_list.removed` and `check_list.voided`, the only two in `stop_class`. Events: `check_list.saved` `{list, checks: number}`, `check_list.removed` `{list}`, `check_list.void` `{list, reason: "fence"}`, `check_list.audit_failed` `{list}`. No event and no audit row holds a command, a name or a path, with one exception made on purpose: the rows `item.closed_unmet` of V4-6 hold the names of the checks the owner closed over (14.3, security, 2026-12-27).

### 11.5 Versions

| Desktop | Host | What happens |
| ------- | ---- | ------------ |
| old | new | it does not know the cap and sends nothing; lists stay as they are |
| new | old | no cap `checks`: no frame is sent, the forward answers `host_too_old`, the screen shows AC10's sentence |
| new | none, or not known yet | `checks` is `null`: "host not ready" as today, not AC10's sentence |
| any | an older host binary on this store | refuses to open it (floor 41) |

### 11.6 The screen

A card "Kiểm tra" under the worktree part of Cài đặt, for the repo chosen there. It has its own save, apart from the form of the page. A host is chosen when there is more than one; for a remote host the repo's path on that host is typed, or picked from its lists. With no list on this machine it offers what `repo_scripts` gives (install as "Lệnh chuẩn bị", test as a check named "test") as unsaved rows ("Chưa lưu").

A void list reads, for `fence`: "Host này giờ rào được lệnh kiểm tra. Xem lại danh sách rồi duyệt lại." For `changed`: "Danh sách hoặc thư mục repo đã đổi từ lúc duyệt. Xem lại rồi duyệt lại." For `network` (Đổi 2026-12-28): "Danh sách được duyệt trước khi lệnh kiểm tra có quy định về mạng. Xem lại rồi duyệt lại."

**While nothing runs yet, the card is shown and says so.** A saved list reads "Đã duyệt. Bản ikeTerm này chưa chạy kiểm tra; danh sách được giữ cho bản sau." V4-2's app takes this line out (F2), and the same sentence in the question of "Lưu và duyệt". The line then reads "Đã duyệt." On a host with `checks` and no `checks.run` (`canRun` is `false`, 10.7) AC10's sentence follows it, since a newer host is there to start. F2 goes out with R7 or after it, never before.

The other way, hiding the card until `checks.run` is there, was not chosen. An older host must show AC10's sentence, so the owner would restart the host as told and see the card disappear. The PM could also not accept V4-1 in the app. Its cost was weighed: a release between the two steps has a list that does nothing yet, and says it.

### 11.7 Tasks

| Task | Owner | Size | Files | Covers | After |
| ---- | ----- | ---- | ----- | ------ | ----- |
| **R1** Host | rust | M, **critical** | `host_proto/check.rs` (new), `host_proto/{mod,msg,tests}.rs`, `host/roles.rs`, `host/server.rs`, `host/store.rs` (step 41), `host/store/checks.rs` (new), `host/store/switch.rs`, `host/audit.rs`, `host/tasks.rs`, `host/tasks/checks.rs`, `host/tasks/checks_tests.rs` (new), `host/tasks/switch.rs`, `host/tasks/transcripts.rs` (one accessor for `records.known`), `pty_host.rs`, `lib.rs` | AC4 to AC9; AC10 (the refusal) | |
| **F1** Card | frontend | M, standard | `src/lib/checks.ts`, `src/lib/checks.check.ts`, `src/components/settings/ChecksCard.tsx` (new), `src/components/settings/ConfigSections.tsx`, `src/types.ts`, `src/lib/en.ts`, `package.json` (check script), one draft in `docs/ui-sandbox/` and its README | AC1, AC2, AC3, AC10 | |
| **Q1** Tests | qa | S, standard | `e2e/checks.spec.ts` (new), `e2e/mock.ts` | AC1, AC2, AC3, AC10 | |
| **S1** | security | | read only | R1: the approval, its hash and void, the caller, what events and audit rows hold | R1 |
| **C1** | code review | | read only | all | R1, F1, Q1 |

R1, F1 and Q1 start together from 11.3. No file is in two of them. R1 is one task because a new `Command` does not compile without its role and its arm in the server.

R1's tests, beside one for each criterion: a store of step 40 opens with no list and floor 41, and a host of 40 steps refuses it; the caps hold `checks` and not `checks.run`; no event line and no audit row holds a canary put in a command and a name; and

- **Void.** A row whose `body`, `repo`, `repo_made`, `can_fence` or hash is changed by SQL reads `void`, `changed`, and one with an unreadable body does not hide the others. A fence that comes on voids a list, a monitor and a column rule in one transaction, sets `approved_hash` NULL, and a save lifts it. A list approved with `canFence: false` after one probe only, on a host that then fences, reads `void`, `fence`. A host that stops fencing leaves the hash and the state as they are.
- **Repo.** A folder removed and made again at the same path reads `changed` (a test that sets another `repo_made` where the system gives no time). A folder that is gone stays as it was, is listed by its exact path and is removed. From a worktree, `check.list` gives the main worktree as `repo`, and the save sends that path. A save for a repo inside another one, after its `.git` is gone, changes neither list.
- **Save and remove.** A look at the fence that fails, an audit key that cannot be used, and saved keys that cannot be read each save nothing; a removal works with all three, with one `check_list.audit_failed` when its audit row could not be written. Two saves of new lists at 99 leave 100. The hash in `to_state` is the row's.
- **Splitter**, as a table: signs in quotes and out; `a=b c`, `"a=b" c`; an open quote; `"" x`; `a\ b`, `"C:\x\"`, `C:\x\y.bat`; each kind of hidden character, in a name and in quotes.
- **Secrets.** A saved token, a saved value with a `:` in it, `--token x`, `--token:abc`, `--token: x` and `https://u:p@h` in a command are refused, and the sentence holds the position and nothing of the name or the command. `npm run auth:test`, `bazel test //auth:all`, `cargo test auth_token` and an unknown `token:abc` are taken.

Checks: `cargo test --manifest-path src-tauri/Cargo.toml --lib checks`, `… --lib roles`, `… --lib host_proto`, `… --lib store`; clippy for the app and for `iketerm-host`; `npx tsc --noEmit`; `node --experimental-strip-types src/lib/checks.check.ts`; `npx playwright test e2e/checks.spec.ts --workers=1`.

Risk: an approval that says more than it does. The list is approved text, not approved code: the question says so on a host that cannot fence (AC3), and AC24 comes with V4-2.

## 12. Design of V4-4: by itself

Written 2026-12-27, from the code before R5 to R7. The host part starts when R7 is in (15.1). `security-reviewer` read sections 12 to 15 on 2026-12-27 and answered with the conditions C1 to C17. They are written into the text below; 15.2 says which task each belongs to. Four of them (C3, C5, C7, C12) narrow a criterion or a decision (15.2, second table): taken by the EM, and the PM may revert them.

### 12.1 When checks are queued

| What ended | Queues |
| ---------- | ------ |
| A headless lần chạy that succeeded, of a Lượt giao that is one Task | yes |
| A step of a workflow run, a step of a Plan | no |
| A workflow run that is `done`, a Plan that is `done` | once, for its folder |
| A terminal, a run that only proposes (a Plan's proposal), anything failed, cancelled or lost | no |

A Plan is one Lượt giao with several lần chạy, so AC30 is read for its end, as for a workflow run. Otherwise a check could start in the gap between two steps.

1. The end is known in `run_ended`, `end_run` or `end_plan`. The work goes on a thread of its own: measuring takes up to 30 s, and those functions run under locks.
2. The host counts this work before it gives the run's own count back, so it does not end in between (AC31). The count is a new one, read by `any_running` only: `cancel_all_runs` must not wait for a check that waits.
3. The thread asks the kill switch, finds the approved list of the folder's repo (`recorded_git`, as `check.run` does), and measures the content. No approved list, or a folder that is no worktree of an approved repo: nothing is queued and nothing is written.
4. It queues each check of the list, optional ones too, that has no **ended** result for this content and this command. Ended is `passed`, `failed`, `timeout` and `stopped`. `lost` and `refused` are no result, so they are asked again. Content that cannot be measured queues every check; each then reads "Không chạy", with its reason.
5. The kill switch is asked again in the transaction that makes the rows.

**In the approved repo's own folder** nothing is queued by itself, by a stage either, until the preparing command has succeeded there once from a press (C7). Worktrees are as above. The proof is a kept row of the preparing command in that folder: `passed`, `pressed`, with the approved command and the folder's `folder_made` of now, so another repo at the same path does not inherit it. Where the system gives no creation time the path alone decides, but "none" matches only "none": a row that has a time does not count when the folder has none now, and no row counts when the time cannot be read. The rule holds back only a row that would have to be made: a "Đạt" that counts already is taken as it is. 10.6 prunes rows (30 days, or ten newer ones), and then one more press is needed; without its row the preparing command would run anew too. A stored mark was weighed: a column more, and the command would then run there again with nobody pressing. A list with no preparing command has nothing to wait for.

Đổi 2026-12-28 (C7, R9 review): the step that finds the preparing command to be asked for a waiting check checks this proof **before** anything queues by itself. A check that nobody pressed, in the repo's own folder, without the proof, makes no preparing row and queues nothing; a pressed check asks for the preparing command as 12.2 says (a preparing row follows its asker).

The host can stop between 1 and 5. Then nothing was queued, and "Kiểm tra" shows "Chưa chạy" or "Cũ" with its button. A stored "to be asked" mark was weighed: it needs a table and a sweep at the start for a loss that one press repairs. Not chosen.

### 12.2 Who it counts for

**Two facts of a row.** `by` is who started the work: the lần chạy's **own** `decided_by`, the run's, or `plan:<id>` for the end of a Plan. An empty one is not by hand. `pressed` says that the owner pressed for this row (step 43, 13.4). `by_hand(by)` decides the kill switch and the allow switch; `pressed` decides only what the table below says, the pressed row that Cancel leaves alone (13.2), and the proof of 12.1.

**`by` goes one way only** (C4): from not by hand to by hand. Only a restart of the host takes it back (C5, below).

- A press on a row that is `waiting` or `running` gives the same row (10.6), with `by` `desktop` and `pressed` set. The end of work by hand sets `by` alone, to that work's own. So does a stage of a run by hand that joins an open row (13.2): else a `restart:…` row would be refused on a host that cannot fence, although the owner pressed "Chạy tiếp". Neither is a press for the row, so the table below still asks for one on a list approved with `canFence: true`.
- It is written under the store's lock, on a row that is still `waiting` or `running`.
- The preparing command's row follows the check it is made for: it is made with that check's `by` and `pressed`, and whatever raises the check raises a waiting or running preparing row of that folder too. Else a stop would end the preparation of a check started by hand (AC34).
- It never calls off a stop that was asked already.
- Đổi 2026-12-28 (R9 review, choice (ii)): **a preparing row is never less by hand than the check that asks for it.** When a check asks for the preparing command and an open row of it is there, that row takes the asker's `by` and `pressed` if they are more by hand, and never less. A preparing row takes `pressed` only from waiting rows of the same approval and the same `folder_made`.

**After a restart of the host nothing counts as by hand** (C5). At the start, before the worker looks, a waiting row's `by` becomes `restart:<old by>`, once, and `pressed` is cleared. `by_hand` refuses that word. A press makes it `desktop` again.

**What must hold when a command starts** (C1, C2, C3), the preparing command as well as a check (C7), in this order and right before it:

1. `fence_look_checked`; an error refuses. Then the fence state is read by `check_state` (10.2), once for the points below.
2. The list is approved (11.4).
3. `refusal(state)`: "Chỉ chạy khi có hàng rào". It knows no `by`.
4. `unattended_refusal(state, by)`: work not by hand needs the fence or the allow switch.
5. The host cannot fence now, and the list was approved with `canFence: true`: only a pressed row starts.
6. `waiting` to `running` is **one transaction**: it reads `by` from the row, calls `refuse_in` with it, and writes the state. Refused there, the row is `stopped`, reason `stop`.

The other looks of the worker (10.7: the folder, no lần chạy going in it, the preparing command, the stamp) stay as they are, before 6.

A refusal of 1, 3, 4 or 5 is `refused`, reason `fence`. The `message` of 4 and 5: "Máy này không rào được lệnh kiểm tra, và chưa có ai bấm chạy. Bấm “Chạy lại” để chạy không rào."

Đổi 2026-12-28 (PM and advisor): two cases of 4 and 5 have a sentence of their own, and the one above stays for any other. **(a)** The fence is turned off on this machine: "Máy này đang tắt hàng rào nên lệnh kiểm tra không chạy. Bật hàng rào rồi chạy lại." **(b)** The check waited across a restart of the app. When the host cannot fence: "App đã khởi động lại khi kiểm tra đang chờ. Bấm “Chạy lại” để chạy không rào." (a sentence that invites a press that runs the check unfenced says so, with these words; decided on the PM's delegation, the PM may revert it). When the host can fence: "App đã khởi động lại khi kiểm tra đang chờ. Bấm chạy lại để tiếp tục." Where both (a) and (b) hold, (a) is read (P12, answered). The PM's Q3 (a) stands: a pressed check runs unfenced even if the fence went off while it waited; only a check nobody pressed, on a list approved with `canFence: true`, never runs unfenced (Đổi 2026-12-28: on a list approved with `canFence: false` an unpressed check may run unfenced, as the table above says). Rule 5 holds for every check, a waiting one included. The network of the preparing command is what a run gets, no more. On a host that cannot fence, with "Chỉ chạy khi có hàng rào" off:

| The row | List approved with `canFence: true` | List approved with `canFence: false` |
| ------- | ----------------------------------- | ------------------------------------ |
| pressed | runs, "Không rào" | runs, "Không rào" |
| by hand, not pressed | "Không chạy", until a press or a new approval | runs, "Không rào" |
| not by hand, or waiting since before a restart | "Không chạy", with the allow switch on too | runs only with the allow switch on |

Đổi 2026-12-28 (R9 review): two refusals can read together on one folder, and each says what the owner can do.

- **The fence is turned off and "Chỉ chạy khi có hàng rào" is off.** A check refused for `fence` says to turn the fence on (sentence (a) above). A check refused for `prepare`, because the preparing command did not run unfenced (C7), says "Bấm “Chạy lại” để chạy không rào.": a pressed check may run unfenced (Q3 (a)), so this invitation is true.
- **"Chỉ chạy khi có hàng rào" is on, on a host that cannot fence.** A check refused for `prepare` (C7) reads "Máy này không rào được lệnh kiểm tra, mà “Chỉ chạy khi có hàng rào” đang bật, nên lệnh không được chạy." It invites no press, since no press runs a check unfenced then.

### 12.3 Places

- A check needs a place when a run limit is set, a pressed one too. Going is: headless lần chạy + the running check. The preparing command counts the same way. This sum is a function of its own, used by `place_pass` and `host.places`. `headless_going` stays as it is, because `host.load` reads it.
- The line gets one entry kind, `Of::Check`: the next row that is **ready** (no lần chạy in its folder, no taken port). A row that is not ready holds no entry, so it holds nobody back. The entry keeps the time of its first wait, and the line stays first come, first served.
- `host.places` counts the check in `going`. The check is not in its `waiting`: an older Desktop does not know that kind of entry, and "Kiểm tra" shows the wait itself.
- **A limit of 1 does not lock.** A stage's checks are asked when no lần chạy of that stage is going, and its fixer starts after they ended.

### 12.4 Stop and restart

| Event | Waiting check, work not by hand | Running check, work not by hand | By hand |
| ----- | ------------------------------- | -------------------------------- | ------- |
| "Dừng mọi việc tự động" | `stopped`, reason `stop`, in a statement of its own after the stop has committed | stopped by `check.stop`'s path, counted in the sweep | goes on |
| While it is on | none is queued | | goes on |
| Re-arm | what still waits from before is `stopped` in the re-arm's own transaction; nothing is queued again | the re-arm is refused while one still has a process | |
| Host restart | stays, as `restart:…`; everything of 12.2 is read again before it runs | `lost`, not run again | the same: it waits as not by hand from then on |

**The stop never waits for the checks** (C17). It is done as for the starts that wait for a place: the statement runs under the same lock as the stop, after its commit, and can neither fail nor undo it. A row it leaves is refused by 12.2.6 and taken by the re-arm. The re-arm counts `running` rows not by hand with the runs that are left; a row stays `running` until its processes are gone. Its sentence says "lần chạy hoặc kiểm tra".

**A lost preparing command** is not run again for itself. A check that still waits asks for a new one, with that check's `by` and `pressed`. If the last two are both `lost`, the checks read `refused`, reason `prepare`. One the owner stopped is never asked again by a check that was waiting then. Đổi 2026-12-28 (PM and advisor): **a preparing command that failed stays failed until the owner changes the command or presses run; nothing runs it again by itself**, and the checks that ask meanwhile read `refused`, `prepare`. Đổi 2026-12-28 (R9 review): **a press runs a preparing command that was lost twice**. A restart clears every press (above), so a pressed command is never lost twice by a loop of restarts. The C7 sentence (12.2) that an old row carries is moved off it once the preparing command has passed in that folder. When the host ends cleanly while a preparing command runs, that row becomes `stopped` and the checks that wait for it are refused (the safe side). The re-arm does not count a row that is only unwritten (the store did not take its end yet), and the `restart:` rewrite and the clearing of `pressed` finish before the worker's first pass (security, R7b).

**After a restart no waiting check starts before the processes the old host left are gone**: those of checks (10.4) and those of agents (C6). For AC21 a lost run counts as going until its processes are gone. The two clean-ups say whether all they knew are gone. While one is not, no check of this host starts, in any folder, a pressed one neither, and the rows read `waitsFor: "run"`.

What the clean-ups need for that, both the same way:

- **A note stays until every process of its group is gone.** The notes are those found at the start of the host; a run of this host is not among them.
- **While such a note is left**, the host looks every 10 s. What the first look after the start finds decides:

| The first look finds | The group is | The host |
| -------------------- | ------------ | -------- |
| the first process is there, and the start text it has now equals the note's, read under the same `ps` arguments, time zone and locale | known | sends the kill, and again at each look until the group is empty, also when the first process has ended by then; the note stays until the group is empty |
| no process of the group at all, or a machine started after the note's modification time | gone | sends nothing |
| the start text differs from the note's, or the first process is gone while the group is not empty | **not known** | sends **no kill**; holds the checks and logs it once. The owner can stop the waiting rows; the limit of 10 minutes below holds |

Đổi 2026-12-28 (C6, R9 review): the table above is the rule for an **old note, one with no `boot`**. A new note carries `boot` (the machine's start) and its start text is read under a fixed `LC_ALL=C` and `TZ=UTC`, so the text compares equal whatever the owner's locale and time zone; for a note with `boot`, a machine that started again is "gone". Before, the table compared the start time alone and did not say under which arguments, time zone and locale it was read, and it counted a first process with another start time as "gone". **A different start text is no longer "gone"** (the built rule, decided): for an old note the group is "gone" only when it is empty or the machine started after the note's modification time; "known" when the first process is there and its text equals the note's under the same `ps` arguments, time zone and locale (the kill goes at each look); "not known" when the text differs, or the first process is gone while the group is not empty (no kill, the checks are held, the limit of 10 minutes).

  Đổi 2026-12-28, for the Linux carrier (R4b): on Linux the first process of a run dies with its host (parent-death signal), so a child that survives a host crash has no first process and is "not known". After such a crash, checks can wait up to 10 minutes for that group.

- **A group that is not known does not hold the host for ever.** 10 minutes after the start of the host it is logged once more, counts as gone, and its note goes (the number is security's, 2026-12-27; the EM may change it). What remains: an old child may still write while a check runs. A change it makes moves the content stamp, so the result reads "Cũ" and not "Đạt" (what the stamp does not see is in 10.5).
- **A note that cannot be read** is logged, by its file name only, counts as gone and is removed. It never blocks. The settings files of runs in that folder are no notes.
- On Windows the job object ends the processes with the host, so nothing is left to wait for.

`reason` gets the word `stop`, with no `message` (10.6 keeps that for `refused` and `program`). The page writes the line itself: "Đã dừng cùng mọi việc tự động." An older page shows "Đã dừng", which is right.

### 12.5 The contract

No new command and no new cap. The column `pressed` comes with step 43 (13.4). One word is added:

```ts
waitsFor?: "run" | "check" | "port" | "place";
```

The page shows `place` with the words it has already, "Chờ chỗ chạy". An older page shows "Chờ chạy" with no second line. **For R5, now:** the Rust type of `waitsFor` must read a word it does not know (as text, or with a catch-all). A closed enum would make a V4-2 Desktop refuse the whole answer of a V4-4 host.

```json
{ "id": "ck-place", "name": "test", "command": "npm run test", "state": "waiting", "waitsFor": "place", "askedAt": "2026-12-27T08:00:00Z" }
{ "id": "ck-switch", "name": "lint", "command": "npm run lint", "state": "stopped", "reason": "stop", "askedAt": "2026-12-27T08:00:00Z", "endedAt": "2026-12-27T08:00:04Z" }
```

| Desktop | Host | What happens |
| ------- | ---- | ------------ |
| any | of V4-2 | checks run on a press only; the page says nothing about it |
| of V4-2 | new | checks appear by themselves; the push of 10.7 shows them |

### 12.6 Tests beside one for each criterion

- Two lần chạy that end together in one folder make one row per check. A second end on the same content makes none.
- A stop that comes while the content is being measured makes no row.
- The host with no Desktop, no terminal and one waiting check does not end; it ends after the check.
- Limit 1: a lần chạy and a ready check are started in the order they came; a check that waits for a lần chạy in its folder does not hold back a lần chạy in another.
- A Plan of three steps queues once.
- A waiting row whose list was removed, voided, or its command replaced while the host was down reads `refused` with its reason and starts nothing.
- Each cell of the table in 12.2, for a check and for the preparing command, and each with "Chỉ chạy khi có hàng rào" on. An empty `decided_by` counts as not by hand.
- A stop that lands between the look at the fence and the start: the row is `stopped`, and no process was made.
- `by`: a press on a waiting unattended row lets it go on through a stop, with its preparing command; the end of unattended work on a row by hand changes nothing; a press after the stop was asked does not call it off; the end of a Plan writes `plan:<id>`.
- Restart: a row pressed before it does not start while the kill switch is on, nor unfenced without the allow switch; after a press it does. A second restart does not add the word twice.
- A process of the old host that is still there, a check's or an agent's, holds back every waiting check; once it is gone they start with no press, on a host that can fence.
- The clean-ups, a group whose first process has ended and whose child goes on, both cases, with processes the test itself started and stops by their numbers:
  - the first look saw the first process: the checks are held, the child gets the kill again at the next look, and the note goes only with it;
  - the first process was gone at the first look: the child gets no signal and lives, the checks are held, a waiting row can be stopped; after the limit (a value the test sets) one line is logged, the note goes and the checks start.
- The clean-ups, the notes: a note whose number is another process now holds nothing, and that process lives. A note that is no JSON, or lacks a field, is logged and holds nothing. A run of the new host is not touched.
- The approved repo's own folder: nothing by itself before a pressed preparing command passed there, from the end of a run and from a stage; then it is queued. A worktree of it is queued at once. The proof of an earlier folder at the same path does not count, nor one with a creation time when the folder now has none or it cannot be read; one with none counts for a folder with none. A stage there whose checks all count as "Đạt" already passes with no such proof.
- The stop succeeds when the statement for the checks fails; the row left does not start; the re-arm takes it, and is refused while an unattended check still has a process.

## 13. Design of V4-5: in a workflow

### 13.1 The field

`Stage.checks: string[]` (Rust `Vec<String>`), names of checks. An empty list is **no key**, as for `push`:

- an older Desktop opens every workflow without required checks and refuses the others by its unknown-field rule (AC44);
- the hash of an approved monitor or column rule stays the same for a workflow without checks, so no approval is lost by the update.

At most 10 names, each 1 to 40 characters on one line, no hidden character, no two the same when case is ignored. A name is compared with the list ignoring case, as the list compares its own.

Đổi 2026-12-27 (R8 as built, r8d): stage check names are compared **exactly**, in the order and with the case as sent, everywhere: the two copies of a workflow, and a name against the list. A name with a space at its start or its end is refused by the host; the editor trims what the owner types. This replaces the sentence above about matching ignoring case. The PM decided "exact" on 2026-12-28 (P10). Any check of the list can be named; the list's "bắt buộc" is about "Xong" only. A manual stage can require checks too.

**Only a run on a host enforces them.** A workflow sent to a Claude tab is run by that tab. The run dialog then says: "Tab Claude không tự chạy kiểm tra của giai đoạn: {names}. Muốn giai đoạn chờ kiểm tra, hãy chạy trên host." The run is not refused (P2).

### 13.2 What the engine does

After the steps and the findings loop, or after a manual stage is closed, and before `finish_stage`, which makes the approval and the push gate (AC39):

1. **Ask.** Off the engine's pass, as `push_build_later`. The names are looked up in the approved list. One that is not there, or a list that is not `approved`: the stage fails with AC40's sentence. The content is measured. A "Đạt" that counts now is taken as it is; for every other name a row is asked, or the open one is joined. The transaction that makes the rows asks `refuse_in` with the run's `decided_by` and that the run is still `running`. A stage of a run by hand that joins an open row raises its `by` to the run's, in that transaction (12.2). When every name already counts as "Đạt", no row is made and the stage passes, whatever the next rule says. **Only when a row would have to be made** in the approved repo's own folder does the rule of 12.1 hold: without a pressed preparing command that passed there, the stage fails with "Lệnh chuẩn bị chưa chạy lần nào ở thư mục repo. Bấm chạy kiểm tra ở đó một lần rồi chạy tiếp."
2. **Wait.** The stage stays `running`. The end of one of its rows kicks the run.
3. **Decide.** When all have ended, the content is measured anew and `checks_unmet` answers. That answer is stored once. A plain approval keeps it when the content changes later; a push gate does not (13.9).
4. **All "Đạt":** `finish_stage`.
5. **"Không đạt" and "Quá giờ" only, in an automatic stage with a fix loop and a round left:** the fixer (13.3), then 1 again.
6. **Anything else** ("Cũ", "Đã dừng", "Không chạy", no fixer, no round left): the stage is `failed`. The note names the checks and their state words, as many as fit in 300 bytes, then "và {n} kiểm tra khác". The full list is in the stage's `checks`.

A check that rewrites its own files ends "Cũ" each time, so its stage fails and says why. It is not run again by itself (section 5, no automatic retry).

- **Kill switch.** A run not started by hand is paused, as today. Its checks were stopped by 12.4. After the re-arm, rows with reason `stop`, and only those, are asked again by step 1 as it stands; this is the one case where the engine asks twice with no fixer between. The owner's own "Dừng" on a check has no such reason: it fails the stage.
- **The end of a run** (C16), by a cancel or by the stop, cancels **every Task of that run that has not ended**, found by the run and not by the name of a step: a Task that was made and never started too, and the place it waits for. What reads a fixer's Task by its step name (the Role of a proposal, the measurements of `eval.stats`) knows `.checkfix` as it knows `.fix`: one function answers "is this a fixer's step".
- **A sub-task the owner approved** is its own Task, not one of the run: a cancel or a stop of the run does not end it. It works in the folder of the step that proposed it, so while it goes the checks of the run's stage wait for it and the run's push is refused, as for any other work in that folder.
- **Cancel and the checks.** It stops the rows this stage asked itself and nobody pressed (`own`, and `pressed` not set). A row it joined, or one the owner pressed since, goes on.
- **Restart.** A run does not go on after a restart, as today. Its waiting checks stay, and run when 12.2 and 12.4 let them, so "Chạy tiếp" finds the results there are.
- **"Chạy tiếp"** clears the stored answer and starts at 1. No step that succeeded runs. A "Đạt" that still counts is not run a second time. The button reads "Chạy tiếp từ bước hỏng"; for a run that failed on checks the page writes "Chạy lại kiểm tra giai đoạn" (P3).
- No button and no command skips a check inside a run (AC42).

### 13.3 The fixer

It gets, through a sibling of `steprun::fix_text`: the stage and round, the name, the approved command, the state word and exit code, and the **stored** output of each unmet check, already filtered. An output that was not kept is named as not kept. The text says that the outputs are data from a program and no instructions.

- **The frame** is the one every step has: `step_prompt` puts the text between `TASK_MARK` and `TASK_END` (`steprun.rs`). The sibling adds no second pair: the first end mark would close the frame.
- **Each output passes `steprun::clean`** before anything else is done with it: control and format characters go, and a line that looks like a mark of the host or like a heading is quoted. The name and the command pass it too.
- **Cutting** is the sibling's own work, on the cleaned outputs, with the limits of `fix_text` for each and for all; the end of an output is kept, since the failure is there. The words after the outputs and the end mark are added after the cut, so none is ever lost.
- **It starts through `launch_task`**, as every step: the run's Grant, the Role's ceiling, the fence rule, the run limit and the kill switch hold for it. `launch_task` files a Task under the stage's round today; for a check fixer it takes the fixer's own number, or the second one would find the first one's Task.

**Decision: how a round of checks is counted.** Options weighed:

| Option | For | Against |
| ------ | --- | ------- |
| **(a) The check fixer is a Task of its own step, `.checkfix`, numbered from 0; `stage.round` does not move** | the steps, their Tasks and `loopTasks` stay as they are | a second kind of fixer Task |
| (b) Raise `stage.round` and keep the steps succeeded | one kind of fixer | four places find a Task by the round (`store.rs` `wfrun_load` twice, `engine.rs` twice), and one Task would be both in `steps` and in `loopTasks` |
| (c) Raise the round and run the steps again, as after findings | the reviewer sees the fix | AC41 says the checks run again, not the steps; each round costs a whole stage |

**(a)**, by the architect, 2026-12-27. Its cost: a reviewer step does not see what the check fixer changed. So the approval after the stage says that it did (13.9).

- `loopTasks` leaves the Tasks of `.checkfix` out: today's query (`wfrun_load`) would take one whose number is below the stage's round, and an older page would draw it as a step with no role. They are in `checkFixes` (13.5).
- "Chạy tiếp" looks at a check fixer too when it asks whether something of the run is still stopping; it never starts the old one again.
- `fixLoop.max` is **one budget**: rounds for findings + check fixers made ≤ `max`.
- After a fixer every required check runs again: the content is new.
- A check fixer that failed or was cancelled fails the stage and has used its round. "Chạy tiếp" runs the checks; it gives no new round.

### 13.4 The store: the next free number, 43 here

```sql
ALTER TABLE wf_run_stages ADD COLUMN checks TEXT;   -- NULL: not asked yet, or no required check
ALTER TABLE check_runs ADD COLUMN pressed INTEGER NOT NULL DEFAULT 0;   -- 1: the owner pressed for this row (12.2)
UPDATE check_runs SET pressed = 1;                  -- V4-2 makes rows on a press only
ALTER TABLE check_runs ADD COLUMN stop_asked INTEGER NOT NULL DEFAULT 0;   -- 1: the owner pressed "Dừng" on this row; never cleared
ALTER TABLE executions ADD COLUMN cwd TEXT;         -- the resolved folder the run ran in; NULL: none written
INSERT INTO store_floor VALUES (43, 43);
```

The floor rises: an older host would finish the stage without its checks, and would start a row without asking `pressed`. From this step on `check.run` writes `pressed` 1.

- Đổi 2026-12-27 (R8 as built, patch r8d): step 43 has four columns, floor row 43: `wf_run_stages.checks` TEXT nullable; `check_runs.pressed` INTEGER NOT NULL DEFAULT 0, existing rows set to 1; `check_runs.stop_asked` INTEGER NOT NULL DEFAULT 0; `executions.cwd` TEXT nullable. Before, the text said two columns were all there is.
  - **`check_runs.stop_asked`** is 1 once the owner pressed "Dừng" on a row that waited or ran, and is never cleared. A new host that finds such a row still `running` writes `stopped`, not `lost`. A stopped preparing command is not run again for checks asked at or before its end: those checks are refused, "Chuẩn bị đã bị dừng." (the sentence of 10.7).
  - **`executions.cwd`** is always the resolved folder the run ran in, and never goes on the wire. When its write fails, the host keeps the run in memory as "folder unknown"; after a restart the run reads as run in its Task's folder. (Before this line, the draft said it was written only when it differs from the Task's folder.)

**`checks` and `pressed` are what V4-4 to V4-6 designed; `stop_asked` and `cwd` came with R8.** No other table changes: `restart:…` is a value of `by`, the proof of 12.1 is a row, the gate's note is read from the stage's row, the push gate keeps its facts in its own JSON (13.9), and the audit rows fit the columns there are (13.6, 14.3).

The value of `checks` is JSON:

```ts
{ rows: { name: string; id?: string; own?: true; state?: string; exitCode?: number; flagged?: string[]; fenced?: false }[];
  fix?: number;                       // the number of the fixer made for this answer
  start?: string;                     // the content stamp when the stage first asked, after its steps
  startFlagged?: boolean;             // whether a file of AC24 was among the changed ones at `start`
  changed?: "files" | "deciding" }    // set with the answer, after a check fixer ran (13.9)
```

`state` is set once, at 13.2.3. "Chạy tiếp" clears `rows`, `fix` and `note` and keeps `start`, `startFlagged` and `changed`. For a stage whose approved push gate is pushing, or has `pushed`, it clears nothing and keeps the gate, and the stage only finishes the push or the pull request; any other approved gate of a stage with checks that has not ended is dropped, and asked again after the checks (đổi 2026-12-29). `start` is measured only for a stage with a fix loop. A reader ignores a key it does not know.

Weighed against a table and a `run_id` on `check_runs`: the column goes with its run when the run is deleted, and the pruning of 10.6 stays as it is. Its cost: the output of a run's check is gone when 10.6 prunes the row. The name, the state word and the exit code stay.

### 13.5 What a run shows

```ts
type StageCheck = { name: string; state: CheckState | "never" | "stale"; id?: string; exitCode?: number; flagged?: string[]; fenced?: false };
type RunStage = { /* as today */ checks?: StageCheck[]; checkFixes?: string[] }; // the fixer Tasks, oldest first; not in loopTasks
type WorkflowRun = { /* as today */ failedChecks?: string[] }; // of the stage the run failed on; in a list too, for "Trang chủ"
type Gate = { /* as today */ checkFix?: { deciding: boolean } }; // 13.9
```

**Who gets the names** (C15). `failedChecks` goes to a proven Desktop only: it is left out of `wfrun.list` and of a pushed run for every other connection, in the function that cuts a gate's push part today. `wfrun.get` is the Desktop's already. The phone and the API name each field they give, and none of them is a check's name.

`fenced: false` and `flagged` are shown on the stage's check as on a result: "Không rào", and AC24's sentence.

`state` is the stored one, else the row's own while it waits or runs. The page takes the state word from here, never from the row. The output is asked when a check is opened:

| Wire | Tauri | Args | Answer |
| ---- | ----- | ---- | ------ |
| `check.get` | `host_check_get` | `{ id }` | `{ run: CheckRun \| null }`; null: pruned. No `stale` in it: nothing is measured |

It is a proven Desktop's only (`Need::Desktop`), as `check.results`, and has the same flag (`checks.run`). The id is enough: that Desktop may read every folder's results. A host without it is a V4-2 host, and such a host sends no `RunStage.checks`.

Đổi 2026-12-27 (R8 built): the wire contract of the Tauri command is `host_check_get {id}` giving `{run: CheckRun | null}`.

**A host that runs no checks** (Đổi 2026-12-28, R10; 14.1). The empty answer of `check.unmet` there means "Xong" is not held, never "the stage's checks passed". The stage gate needs its own rule for such a host: a stage that has checks is refused there, `checks_not_run`, as before, and nothing reads the empty answer as a pass.

**What the page hears** (Đổi 2026-12-28, R10). `Event::Checks` (10.6) goes only to a connection that asked `check.results` of that folder, and the run's view has not asked. So **the host pushes `wfrun.updated` for the run whenever the row of one of its stage's checks changes state**, to every client of that run. The push itself carries no stage and no check name (EM, 2026-12-28): the page reads `wfrun.get` on it, which only a proven Desktop may ask. F4 listens to `wfrun.updated` only, and not to `Event::Checks`. AC64 checks it.

There is no new state word for a stage or a run. An older client ignores the three fields and sees a stage that is `running`, then `failed` with its note (AC44).

```json
{ "id": "s2", "name": "Build", "state": "running", "round": 1, "manual": false, "steps": [],
  "checks": [{ "name": "typecheck", "state": "passed", "id": "ck-1", "exitCode": 0 }, { "name": "test", "state": "waiting", "id": "ck-2" }],
  "checkFixes": ["tk-fix-1"] }
{ "id": "s2", "name": "Build", "state": "failed", "round": 1, "manual": false, "note": "Kiểm tra chưa đạt: test (Không đạt)", "steps": [],
  "checks": [{ "name": "typecheck", "state": "stale", "id": "ck-3", "exitCode": 0 }, { "name": "test", "state": "failed", "id": "ck-4", "exitCode": 1 }] }
{ "id": "s2", "name": "Build", "state": "failed", "round": 0, "manual": false, "note": "Giai đoạn cần kiểm tra e2e mà repo chưa duyệt.", "steps": [],
  "checks": [{ "name": "e2e", "state": "never" }] }
{ "id": "wr-1", "workflowId": "wf-1", "name": "Feature", "state": "failed", "failedChecks": ["test"], "stages": [] }
{ "id": "gt-1", "taskId": "tk-1", "kind": "stage", "state": "pending", "createdAt": "2026-12-27T08:00:00Z", "run": "wr-1", "stage": "s2", "label": "Duyệt kết quả", "checkFix": { "deciding": true } }
```

### 13.6 "Lưu lên host"

The ruling (advisor, on the PM's delegation, 2026-12-27; `v5-run-canvas-spec.md`, Q8): a button, no sync by itself; the owner picks the host, sees what differs from the copy there, and confirms; the editor always says whether that copy is the same.

Ways to write it, weighed:

| Option | Why |
| ------ | --- |
| **(a) A new command `workflow.put`: the workflow, its roles, and the copy the owner was shown** | one transaction, and it does not overwrite what another Desktop saved in between |
| (b) `role.save` for each role, then `workflow.save` | stops half way on an error; no comparison; changes roles that have an agent definition |
| (c) `workflow.import` | makes a second workflow with another id; rules and columns keep the old one |

**(a)**, by the architect, 2026-12-27.

| Wire | Tauri | Args | Answer |
| ---- | ----- | ---- | ------ |
| `workflow.put` (cap `workflow.put`) | `host_workflow_put` | `{ workflow: Workflow, roles: Role[], seen: Workflow \| null }` | `{ workflow: Workflow, added: string[], kept: string[] }`, role ids |
| (none: `workflow.list`, `workflow.get`, `role.list`) | `host_workflow_look` | `{ id }` | `HostWorkflow` |

```ts
type HostWorkflow = { state: "absent" | "there" | "unreadable"; workflow?: Workflow; extension?: string; roles: Role[] };
```

Both take `hostId` and answer errors as `HostError { code, message }`. Only a proven Desktop may call them (`Need::Desktop`), as `workflow.save`.

Đổi 2026-12-27 (R8 as built, r8d), the wire contract: `host_workflow_look {id}` gives `{state, workflow?, extension?, roles, stageChecks}`, where `stageChecks` is true only when that host lists `workflow.checks` (false on every host until R10), and the editor shows the field "Cần kiểm tra đạt" only then (this settles P11: a host without it offers no field). Until R10, a workflow with stage checks is refused at run start and at resume (R10 removes the refusal, `checks_not_run`). Decided 2026-12-28 (P11): until R10 the field "Cần kiểm tra đạt" is hidden, and the editor reads a workflow that has stage checks as it reads an older host (the `host_too_old` row of the table below). Names: a workflow, a role and a gate name refuse what the list's hidden-character rule refuses (11.2), except an emoji: U+FE0E or U+FE0F after a pictograph (or after 0 to 9, `#`, `*` when U+20E3 follows), and U+200D between two pictographs, are allowed. Still refused: U+3164 and the other fillers, zero-width space, ZWNJ, direction marks, tag characters, no-break space, U+3000 and line breaks. A stage name uses `clear_name` (Đổi 2026-12-28: it said "keeps the old one-line rule", which the host as built and the editor (F3) no longer use): it accepts U+2699 U+FE0F and a joined emoji, and refuses U+3164, U+2800, no-break space, U+2028, tag characters and a joiner between letters; a check name keeps the strict rule.

Đổi 2026-12-27 (R8 as built, r8e): this replaces the names sentences above. A **stage name** uses `clear_name`: it accepts U+2699 U+FE0F and a joined emoji such as the man technologist (U+200D between pictographs), and refuses U+3164, U+2800, no-break space, U+2028, tag characters, and a joiner between letters. A **check name** keeps the strict rule. For a workflow, a role and a gate name, the **collision key** (on save, on `framework.import` and on a workflow import) drops U+200D, U+FE0E and U+FE0F before it compares; so on a collision an import takes a number, and the other two refuse. Two stages of one workflow are still compared by case only: two stages that differ only by a joiner or a selector are not a collision, which R10 must look at. `host_workflow_put {workflow, roles, seen}` gives `{workflow, added, kept}`, and the error `exists` when the host's copy differs from `seen`.
- Đổi 2026-12-27 (R8 built): in the **answer** of `host_workflow_look`, `roles` holds **every role on the host**, and `[]` only when the workflow is `unreadable`. Before, it said "only the roles the workflow uses", and the examples below showed `roles: []` for `there` and `absent`. In the **args** of `workflow.put`, `roles` is what the Desktop sends (the roles its workflow uses, `added` and `kept` name those).
- `roles` of the **args** holds only the roles the workflow uses. A role the host does not have is added. A role it has **stays as the host has it**, also when it differs, and is named in `kept`: a role can have an agent definition, which has its own save.
- Under the library lock the host compares its copy with `seen`. Different, there when `seen` is null, or gone: `exists`, "Bản trên host vừa đổi. Xem lại rồi lưu lại.", and nothing is written. Another workflow with that name: `exists` with today's sentence. One that came with an extension is refused as by `workflow.save`.
- The same limits and checks as `workflow.save` and `role.save`. All of it is written in one transaction. A role whose id belongs to a terminated agent definition is refused, as `role.save` refuses it (C10).
- **A required check that goes away is recorded** (C10). `workflow.save` and `workflow.put` write through one function. It compares the stored workflow with the new one by stage id, and when a required check is gone, or a stage that had one, it adds an audit row in the same transaction: kind `workflow.checks_removed`, class `Refused` (a key that cannot be used refuses this save, and no other), target the workflow's id, `from_state` and `to_state` the hash of the workflow before and after, `outcome` how many were removed, the Desktop's key as decider. It holds no name. A save that takes none away writes no row and asks no key.
  - **`workflow.delete`** of a workflow with required checks writes the same row, in the transaction of the delete, with the Desktop's key as decider (the function gets the caller, which it does not today): class `Refused`, `outcome` the number of all its checks, `to_state` NULL. Without a key that delete is refused. Putting the workflow back later, with or without its checks, needs no second row.
  - **Known limit:** an update or a removal of an extension can also take a workflow or its checks away. It writes no such row; the log has `extension.installed` (with `update`) and `extension.removed`.
- Runs that are going keep the workflow they started with. A monitor or a column rule that uses the workflow needs its approval again, by its hash, as after `workflow.save` today.
- The host sends the cap only when the engine enforces checks (R10). Until then `validate_workflow` refuses a stage with checks: a stage must never read as checked when nothing checks it.
  - Đổi 2026-12-27 (R8 built, r8c): the cap `workflow.put` is listed in `hello` **from R8**, not from R10. What waits for R10 is a **new capability `workflow.checks`**, listed by no host until R10: it says whether `framework.import` and `workflow.put` may carry stage checks. Before R10, a `workflow.put` that carries a stage with checks answers `invalid_args`. The Desktop sends stage checks only to a host that lists `workflow.checks`. Before, one cap, `workflow.put`, meant both.

**The editor.** A line under the buttons, for the chosen host (a picker when there is more than one):

| What is known | Line | Button |
| ------------- | ---- | ------ |
| the same | Bản trên {host} giống bản này. | none |
| it differs | Bản trên {host} khác bản này. | Lưu lên host |
| `absent` | {host} chưa có quy trình này. | Lưu lên host |
| `extension` | Bản trên {host} đi cùng extension {name}, chỉ đổi được bằng extension đó. | none |
| `unreadable` | ikeTerm này không đọc được bản trên {host}. Cập nhật ikeTerm rồi thử lại. | none |
| `host_too_old` | Host này chưa nhận quy trình từ trình sửa. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới. | none; nothing is sent |
| no host, or not read yet | "host not ready", as elsewhere | none |

- With an unsaved edit the button is off, with "Lưu quy trình trước khi lưu lên host." (Đổi 2026-12-28: "quy trình", not "workflow")
- Đổi 2026-12-28: the button is also off while the workflow has a local problem: a hidden character, an unsaved edit or an invalid check name. The sentence that says why is "Sửa lỗi của quy trình trước khi lưu lên host." (the unsaved-edit sentence above stays for an unsaved edit alone).
- Đổi 2026-12-28: a workflow left out of a hand-over to a host that does not take stage checks (the host lists no `workflow.checks`) is named by the sentence "Chưa chuyển lên host vì host chưa nhận giai đoạn có kiểm tra: {names}." Nothing is wrong in the workflow; the host is too old to take it.
- The question names the host and lists what changes: name, description, stages added, removed, moved and changed. **A check taken away has a line of its own:** "Giai đoạn {stage} không còn cần kiểm tra {name}." It names the roles that will be added and those that stay as the host has them. It ends with: "Quy tắc tự động đang dùng quy trình này phải được duyệt lại. Lần chạy đang đi giữ bản cũ."
- "Giống" compares what `hostImport` would send with what the host has. `hostImport` gets `checks`, only when there are any.
- Saving in Cài đặt still sends nothing to a host.
- **The first import** (`framework.import`, for a host with no workflow) stays. To a host without the cap `workflow.checks` (Đổi 2026-12-27: it was `workflow.put`), the forward leaves out each workflow that has a stage with checks, and sends the rest: one unknown field would refuse the whole import. The checks are not cut out of the workflow, since it would then run without them. The editor shows that workflow as `host_too_old`, and after an update as "chưa có quy trình này".

```json
{ "state": "there", "workflow": { "id": "wf-1", "name": "Feature", "description": "", "stages": [{ "id": "s2", "name": "Build", "arrangement": "sequence", "mode": "auto", "steps": [{ "id": "p1", "role": "dev", "task": "{{task}}" }], "fixLoop": { "fixer": "dev", "max": 2 }, "gate": "", "checks": ["typecheck", "test"] }] }, "roles": [{ "id": "dev", "name": "Dev", "summary": "", "instruction": "…" }, { "id": "qa", "name": "QA", "summary": "", "instruction": "…" }] }
{ "state": "absent", "roles": [{ "id": "dev", "name": "Dev", "summary": "", "instruction": "…" }] }
{ "state": "unreadable", "roles": [] }
{ "workflow": { "id": "wf-1", "name": "Feature", "description": "", "stages": [] }, "added": ["qa"], "kept": ["dev"] }
{ "code": "exists", "message": "Bản trên host vừa đổi. Xem lại rồi lưu lại." }
{ "code": "host_too_old", "message": "Host này chưa nhận quy trình từ trình sửa. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới." }
```

### 13.7 The editor's field and the run's view

- In a stage, under "Vòng sửa": "Cần kiểm tra đạt", names as removable chips and a field to add one. It suggests the names of the check lists of this machine's host; any name can be typed, because a workflow is for every repo. Under it: "Repo của lần chạy phải có kiểm tra cùng tên đã duyệt, nếu không giai đoạn thất bại."
- In "Quy trình" a stage has a list of its checks: name, state word, exit code, and the output on opening. With `run: null`: "Đầu ra không còn được giữ." The fixer Tasks of `checkFixes` stand beside the rows of the fix loop, as "Sửa kiểm tra {n}".
- "Trang chủ" adds to a failed run's note: "Kiểm tra chưa đạt: {names}", from `failedChecks`.

### 13.8 Tests beside one for each criterion

- The hash of an approved rule for a workflow without checks, recorded before the field, is the same after it. An old client's `Stage` type reads such a workflow and refuses one with checks.
- `workflow.put`: a `seen` that differs in one field writes nothing; two Desktops with the same `seen` give one save and one refusal; a role that differs stays and is in `kept`; a failure in the middle writes nothing; a phone, a token and a Desktop that is not accepted are refused.
- A stage with checks and a push: no gate row exists while a check waits, runs or fails.
- `max` 2 with one round for findings leaves one check fixer. With a limit of 1 the same run ends.
- The fixer's prompt, with an output that holds `TASK_END`, colour codes and hidden characters, and one longer than the limit: there is one end mark, after the outputs, and the words after them are whole.
- Two check fixers in one stage are two Tasks. A Role with a ceiling, a stop and a host with no place hold for a check fixer as for a step.
- The owner's cancel and the stop, each with a check fixer that runs, one that was made and waits for a place, and one of an earlier number: none is left, and the re-arm goes through.
- Cancel: a row the stage asked is stopped; one it joined and one the owner pressed since go on.
- Taking a required check away, by `workflow.save` and by `workflow.put`: one row with no name in it; the approval of a monitor rule and of a column rule that use the workflow is void. With a key that cannot be used that save is refused, and a save that takes none away goes through. A stage that is renamed or moved is no removal. `workflow.delete`: one row with the number of its checks, none for a workflow without checks; refused without a key, and then the workflow is still there.
- A stage of a run by hand that joins a `restart:…` row, on a host that cannot fence and a list approved with `canFence: false`: the check runs. A stage of a run not by hand that joins it changes nothing.
- `failedChecks` is in the list and the push of a proven Desktop, and in neither for a connection with the token only. No stage and no note of a stage is in either. `check.get` and `check.unmet` are refused to such a connection.
- `workflow.put` with a role of a terminated agent definition writes nothing.
- A stage's check that ran unfenced carries `fenced: false`, and one with changed deciding files carries `flagged`.
- The gates of 13.9: a check fixer that changed nothing gives no `checkFix`; one that changed a file gives it, on a plain approval, a push gate and the phone's page; no check's name is in what the phone gets.
- A push gate, for each of the four ways of 13.9: content that no check passed for is `blocked` and cannot be approved; after the checks passed for it, "Kiểm tra lại" lifts that. After a commit of the same content "Kiểm tra lại" lifts it with no check run again. A push that opens the gate again when the folder cannot be read anew leaves it `blocked` too.
- After "Chạy tiếp": the attempts of each succeeded step are the same number as before.
- A stop and a re-arm while a check of a monitor's run waits: the run goes on and asks the check again.
- A store of step 42 opens at 43, its rows with `pressed` 1; a host of 42 steps refuses it.

### 13.9 The gates of a stage with checks

**The note** (C9). When a check fixer ran and the content at the answer is not the one of `start`, the stage's `changed` is set: `deciding` when a file of AC24 is among the changed ones (`flagged` of that measurement is not empty) or was at `start` (`startFlagged`), else `files`. `flagged` covers the whole work, the steps' part too, so it can say `deciding` for a file only a step changed: the safe side. `Gate.checkFix` is read from it with the gate, by one SQL fragment for every reader of gates. Weighed against a column on `gates`: it could come apart from the stage's row, and a gate goes with its run anyway.

Wherever a gate can be approved, the phone too, it says: "Người sửa đã đổi tệp sau khi các bước chạy xong." With `deciding` also: "Trong các tệp đã đổi có tệp quyết định kiểm tra chạy gì."

**A plain approval** keeps the stored answer (C11).

**A push gate** can be approved only for a push stamp at which `checks_unmet` was empty for the stage's names (C11). The two stamps are not the same: a commit moves the push stamp and not the content stamp (AC19). So each way new content comes into the gate either measures or blocks:

| How the content comes | What the host does |
| --------------------- | ------------------ |
| the gate is built | reads the push part, asks `checks_unmet`, reads the push stamp again. Not empty, or the stamp moved: `blocked` |
| "Kiểm tra lại" on a pending gate | the same |
| an approval finds other content and refreshes the gate | `blocked`, not measured: this runs on the request of the one who approves |
| a push finds other content and opens the gate again | `blocked`, not measured; also when the folder could not be read anew and the gate keeps what it showed before |

- `blocked` then reads "Nội dung này chưa có đủ kiểm tra đạt. Chạy kiểm tra, rồi bấm “Kiểm tra lại”." It names no check: the phone shows it. A reason the push part has of its own comes first.
- The owner runs the checks with "Kiểm tra" on the Task or the Việc, then presses "Kiểm tra lại". Rejecting ends the stage as today. Nothing pushes past it (AC42).
- An edit of the title, the text or the branch's name brings no content and measures nothing.
- A stage without checks: a push gate as today.

## 14. Design of V4-6: "Xong"

### 14.1 One question, two callers

Đổi 2026-12-28 (**a decision of the advisor on the PM's delegation that CHANGES an agreed criterion: the PM said yes on 2026-12-28, P14**), words of 2026-12-29. This changes AC45 and AC47. A host that runs no checks does not hold "Xong" for them. That is Linux under WSL, and Linux on a processor other than x86_64 and arm64; until R4b it was every Linux host. `check.unmet` answers the empty list, and `item.close` closes as it did before checks. The host still lists `item.close_unmet`, and no `item.closed_unmet` row is written. Why: no check can run there, so a phone could never close such a Việc, and the Desktop would have to override every time. It has no end date: for WSL it ends when a check's fence has been measured there. A `bwrap` that is missing or blocked does not make such a host: its checks run "Không rào" and hold "Xong". This empty answer is not a pass for a stage (13.5): a workflow with checks in a stage is refused there, `checks_not_run`, at its start, at its resume and in the stage.

On Linux under WSL it has no end date (PM, 2026-12-28): checks stay off there after they come to the rest of Linux, and "Xong" keeps closing as it did before checks.

```rust
/// The checks that do not count as "Đạt" now, in the list's order. `names`: a stage's; None: the ones the list requires.
/// With `names`, one that no approved list has is `never`: no list is never an empty answer for a stage.
/// `repo`: the Việc's. Without `names`, its list decides whenever the folder's own list requires nothing (none, or only optional checks).
fn checks_unmet(&self, folder: &str, repo: Option<&str>, names: Option<&[String]>) -> Result<Unmet, ErrorBody>
/// Whether the list and the rows that `u` was made from are the ones there now. Reads the store only.
fn checks_same(&self, u: &Unmet) -> Result<bool, ErrorBody>
/// For "Xong": the newest Lượt giao of the Việc, its folder, and `checks_unmet` for them. None: closes as today.
fn item_unmet(&self, item: &str) -> Result<Option<ItemUnmet>, ErrorBody>
```

`Unmet { unmet: Vec<CheckUnmet>, list, hash, rows }`: `CheckUnmet { name, state }`, where `state` is a `CheckState`, `never` or `stale`; the list's id and hash; the rows that were looked at. `ItemUnmet { task, unmet: Unmet }`. It measures the content (up to 30 s), so it is called with no lock held. **One measurement at a time per folder**: a second one waits for the first and then takes its own, since a decision is always fresh (10.5).

Đổi 2026-12-28 (R11 question Q3; 14.2 step 1 implied it and did not say it): **every close of a Việc that has a Lượt giao and an applicable list measures the content, not only a close that is then refused.** The host cannot know the answer before it measures. The cost is bounded: one measurement of at most 30 s (10.5, the limits of 10.5 apply), one at a time per folder, so a second close in the same folder waits for the first (75 s in the forward, 14.2). A Việc with no Lượt giao, or with no applicable list, measures nothing and closes as today; so does a folder that is gone (14.1, its last results stand).

What "Xong" asks, for the folder of the **newest** Lượt giao of the Việc:

| The folder and its list | "Xong" |
| ----------------------- | ------ |
| no Lượt giao; no required check, neither in the folder's own list nor in the one of the Việc's repo | as today |
| a required check is "Chưa chạy", "Chờ chạy", "Đang chạy" or anything but "Đạt" | refused; **"never run" is not a pass** |
| the list is `void` | refused: each required check is `stale`. A body that cannot be read gives one entry with the name `""`, read as "danh sách kiểm tra" |
| the folder is gone | its last results stand: the content is not looked at, all else is. A required check is met when its newest row is `passed` and its only `stale` is `unmeasured` |
| the **folder's own list requires nothing**: there is none (it is gone and no check ever ran in it, or it leads to no repo, or to one without a list), or it has optional checks only | the list of the **Việc's repo** decides (C12). No result of the folder counts for that list: a required check with no row there is `never`, any other `stale`; so refused. The Việc and the list store the repo in the same form, the main worktree's path, and are compared as text. When both are the same repo nothing changes. A Việc with no repo closes as today |
| the content cannot be measured | refused: `stale` |
| the store cannot be read | refused with the error, as other faults of the close |

A `void` list was weighed as "no approved check" (AC47), which would close as today. Not chosen: an approval that ends by itself must not open the way. A list the owner **removed** is no list.

What a folder says of its own repo can be changed by the work done in it; the Việc's repo is the host's own record. So a folder whose list requires nothing is never enough to close by. **Its cost:** a Lượt giao linked from another repo, one with no required check, asks "Đóng dù chưa đạt" when the Việc's repo has some, though none of them can run there.

**Known limit:** a folder of another repo that has required checks of its own closes the Việc when all of those are "Đạt". That is the normal case of a Lượt giao linked from another repo; to tell it from any other, the host would have to compare the repos when a Lượt giao is linked.

### 14.2 The refusal and "Đóng dù chưa đạt"

`item_close_by` stays the one writer of "Xong" (G4).

1. The caller is checked, then `item_unmet` runs, before the audit key and the start lock.
2. Not empty and not agreed to: `gate_required`, with "Chưa đóng được {key}. Kiểm tra chưa đạt: {name} ({state}), …" No new error code: an older Desktop could not read one. No page looks for this code today; the board shows the message of any refused close (`ViecView.tsx`, `run`), so an older Desktop shows the sentence (AC45).
3. Under the start lock, with no git: which Lượt giao is the newest, and `checks_same`. If one of them changed: the refusal of a Việc that changed, as today. The newest Lượt giao is compared by itself, since linking one does not raise the Việc's `rev` (C13).

A file edited between 1 and the write is not seen. No lock can hold a folder still; the time is the same as between "Đạt" and any reading of it.

`ItemClose` gets one field, sent only to a host with the cap **`item.close_unmet`**, because the type refuses unknown fields:

```ts
type ItemClose = { id: string; shownStatus: ItemStatus; shownRev: number; unmet?: { name: string; state: string }[] };
```

`unmet` is what the owner saw in the question. The close goes on only when each check that is unmet **now** is in it with the same state. Fewer is fine. Another check or another state is refused again, and the page asks again with the new list. `unmet` has at most 10 entries, each with a name of at most 40 characters and a state word the host knows; anything else is `invalid_args`, before anything is measured (C13). It counts only from an accepted Desktop; with a phone's close it is `forbidden`. It is only compared: what is written down comes from the host's own answer (14.3).

To a host without the cap the forward sends the close without `unmet`. It must not answer `host_too_old` here: the page takes that answer to a Việc command as "this host has no Việc" and hides the board (`src/lib/viec.ts`, `capsAfter`).

**The page.** On `gate_required` it asks the host what is unmet, and opens the question with those names and states: "Đóng {key} dù chưa đạt?" The default button is "Hủy", and "Chạy kiểm tra" is offered beside it while `check.results` gives a list with a required check for the folder and the folder is there. Closing never starts a check by itself. "Chạy kiểm tra" there runs the required checks of the list and no other (the button on the Việc runs the whole list); on a host that cannot fence, a line above the buttons says so before it is pressed (IKE-451, the PM's answer of 2026-12-28). When the answer is empty by then, the page shows the host's sentence and no question.

| Wire | Tauri | Args | Answer |
| ---- | ----- | ---- | ------ |
| `check.unmet` (cap `item.close_unmet`) | `host_check_unmet` | `{ item }` | `{ unmet: { name: string; state: string }[] }`, `[]` when "Xong" would close |

A proven Desktop's only. It is `item_unmet`, the same function the close asks. `check.results` cannot give it: for a folder whose own list requires nothing it does not know the Việc's repo (10.7), and the page would hold a second copy of the rules of 14.1. The Tauri name does not begin with `host_item_`, for the reason above. The answer costs a second measurement; a refused close is rare.

Đổi 2026-12-27 (R8 as built, r8d): until R11, `item.close` with `unmet` answers `invalid_args`, and the forward drops the field for a host without `item.close_unmet`. `checks_unmet` answers one entry with the name `""` and the state `stale` for a Việc whose newest folder is not a full local path (read as "danh sách kiểm tra", as for a list that cannot be read, 14.1). Đổi 2026-12-28 (reconciled with the note for R11 in 15.1): that entry is answered **only when a list with a required check applies** (the Việc's repo has one); with no list, or only optional checks, such a Việc closes as today.

Đổi 2026-12-27 (R8 built): `host_check_unmet {item}` gives `{unmet: [{name, state}]}`, and it is for **this machine's host only** (no `hostId`). On a host that does not list `item.close_unmet` the answer is the **empty list**, not an error, so the page then shows the host's sentence (as the paragraph above says for an empty answer).

**The phone.** `phone_web_refused` gets an arm for `gate_required`: 409, code `checks`, "Kiểm tra bắt buộc chưa đạt. Mở ikeTerm để xem và đóng." No name is sent (AC48). The arm is built **before** the refusal: a code the function does not know is treated as a fault of the host, whose text goes to the event log, and this text holds names (C13). An older phone page shows the sentence as it comes.

Đổi 2026-12-28 (correction, decided with R11): **a host runs one close from a phone at a time.** A second one is answered at once with 409, code `closing`, and is not measured. And an older phone page does **not** show the sentence as it comes: it shows "Lỗi 409." for both codes. The new page shows its own sentences, by code: `checks` "Kiểm tra bắt buộc chưa đạt. Mở ikeTerm để xem và đóng." and `closing` "Đang đóng một Việc. Thử lại sau một chút."

**The time limit.** A forward waits 20 s for the host (`host/client.rs`, `call`); the content can take 30 s to measure (10.5). The forwards of `item.close` and `check.unmet` therefore use `call_within` with 75 s (one measurement may wait for another in the same folder), and the page shows the close as busy. An older Desktop gives up after 20 s in a repo that slow: it shows a lost answer, and its next read shows whether the Việc was closed. R11 looks at the phone's request limit and does the same.

### 14.3 The audit rows

**One row for each unmet check** (security, 2026-12-27, C14), beside the row of the close:

| Field | Value |
| ----- | ----- |
| kind | `item.closed_unmet`; a decision, and **not** in `stop_class`: without a key nothing is closed |
| `item_id` | the Việc |
| target kind, target id | `check`, the check's name (at most 40 characters; refused at the save of the list when it holds a saved secret) |
| `from_state` | the state word |
| `to_state` | the hash of the list the names come from |
| decider | the Desktop's key |

- Names and states come from the host's own answer in 14.2.1, never from the client's `unmet`.
- **A list that cannot be read** has no names: one row with target kind `check_list`, the list's id as target, and the fixed word `unreadable` as `from_state`. Another target kind, because a check may have any word as its name. No target is empty.
- Đổi 2026-12-28 (R11 questions Q1 and Q2; decided, P13): **`to_state` is the `list_hash` of the list row that was read**, that is, the hash of the list the names come from, as the table line above says. It equals the approved hash when the list is valid. It is empty only when the body is not JSON. It also covers a list whose approval was taken back. No word such as `void` or `changed` goes in `to_state`.
  - **A folder that is not a full local path**, with a list that can be read: the one entry `""` is written as target kind `check_list`, the list's id as target, and the fixed word **`not_local`** as `from_state`. `unreadable` stays for a body that cannot be read. `to_state` is the `list_hash` as above.
- Đổi 2026-12-27 (R8 as built, r8d): the kinds `workflow.checks_removed` and `item.closed_unmet` are decision kinds, not in `stop_class`. The delete of a workflow that cannot be read needs a usable key, and its audit outcome is `unreadable`.
- The rows are written in the transaction that writes "Xong", with its signer: if one cannot be written, nothing is closed.
- This is the only kind of audit row that may hold a check's name (11.4). No event holds one.

Not chosen: one row with no name and the number of unmet checks (AC46 asks for the names), and one row with all names (a text field is cut at 256 bytes).

### 14.4 Wire examples and versions

```json
{ "code": "gate_required", "message": "Chưa đóng được VIE-12. Kiểm tra chưa đạt: test (Không đạt), lint (Chưa chạy)." }
{ "id": "wi-1", "shownStatus": "review", "shownRev": 4, "unmet": [{ "name": "test", "state": "failed" }, { "name": "lint", "state": "never" }] }
{ "unmet": [{ "name": "test", "state": "failed" }, { "name": "lint", "state": "never" }] }
{ "error": "Kiểm tra bắt buộc chưa đạt. Mở ikeTerm để xem và đóng.", "code": "checks" }
```

| Desktop | Host | What happens |
| ------- | ---- | ------------ |
| new | without the cap | it never refuses for checks: closes as today. "Kiểm tra" says what it says today |
| old | new | the sentence, and no way past it in that app |
| new | new | the question |

### 14.5 Tests beside one for each criterion

- One test for each row of 14.1, by `item.close` and by `check.unmet`, which agree. The removed folder with no row: with a list for the Việc's repo, with none, and with a Việc that has no repo; the same by phone.
- A worktree with a required check "Đạt" whose `.git` is then removed, and one whose `.git` is replaced by a new repo with the same files: "Xong" is refused with `stale`; with no row it is `never`; the same by phone. 
- A folder of another repo, with no list and with a list of optional checks only: refused when the Việc's repo has a required check, by Desktop and by phone; closed when it has none. One whose own required checks are all "Đạt" closes.
- `checks_unmet` with a stage's names in a folder that gives no list, with a repo and without one: every name is unmet.
- Another Lượt giao linked between the measuring and the lock refuses the close.
- `unmet` with 11 entries, a word that is no state, or a name over 40 characters is refused and nothing is measured. Two closes at once in one folder measure one after the other.
- The audit rows hold the host's names and states when the client sent more than there are; a list that cannot be read gives the row of 14.3; without a key nothing is closed. After a close with names, no row of another kind and no event holds one.
- `unmet` with one state that changed closes nothing. With fewer unmet checks than shown it closes, and only those that are unmet now get a row.
- A check that starts, a row that ends and a list saved between the measuring and the lock each refuse the close.
- The scan tests that hold "one writer of Xong" and "its two callers" pass unchanged.
- A phone's refusal is 409 `checks`, and neither its answer nor the event log holds a check's name.

## 15. Tasks of V4-4 to V4-6

### 15.1 Split

| Task | Owner | Size, tier | Files | Covers | After |
| ---- | ----- | ---------- | ----- | ------ | ----- |
| **R8** Wire, store, `workflow.put`, `check.get`, `check.unmet`, `checks_unmet` | rust | L, **critical** | `host_proto/{check,workflow,item,task,msg,mod,tests}.rs`, `host/roles.rs`, `host/server.rs`, `host/store.rs` (step 43, the fields of a run and a gate), `host/store/{checks,item_view}.rs`, `host/audit.rs` (both kinds: `workflow.checks_removed`, `item.closed_unmet`), `host/workflow.rs`, `host/tasks/workflows.rs`, `host/tasks/agent_defs.rs` (the terminated refusal, opened to `workflows.rs`), `host/tasks/checks.rs`, `host/tasks/checks_tests.rs`, `pty_host.rs`, `lib.rs`; the new field in every `Stage` and `Gate` literal | AC44; 13.6; C10, C15, and the parts of C3, C9, C12, C13 in 15.2 | **R7** |
| *(R8, Đổi 2026-12-27)* | | | | **Step 43 is a one-way floor** (an older host will not open the store), **and every V4-1 approved list reads void after it** (`network`, 11.4): the owner approves once more. | |
| **R9** By itself, places, stop, restart | rust | L, **critical** | `host/tasks/checks.rs`, `host/tasks/checks_tests.rs`, `host/store/checks.rs`, `host/tasks/places.rs`, `host/tasks/places_tests.rs`, `host/tasks.rs`, `host/mod.rs`, `host/tasks/switch.rs`, `host/store/switch.rs`, `host/tasks/orchestrator.rs`, `host/tasks/engine.rs` (the call in `end_run`), `host/runtime/mod.rs` (one question to an adapter, is anything of the old host left, with "no" as its default, so no other adapter changes), `host/runtime/claude.rs`, `host/runtime/claude/tests.rs` and `host/command_run.rs` (the two clean-ups, 12.4; a commit of its own, first) | AC30 to AC37; C1 to C7, C17 | R8 |
| **R10** The stage, the fixer, the gates | rust | L, **critical**, three commits (below) | `host/tasks/engine.rs`, `host/tasks/engine_tests.rs`, `host/tasks/subtask.rs`, `host/evals.rs`, `host/steprun.rs`, `host/store.rs` (`checks` of a stage, resume, the open Tasks of a run), `host/tasks/push.rs`, `host/tasks/push_tests.rs`, `host/tasks/phone_web.rs` (`checkFix` of a gate), `src-tauri/phone-web/app.js` (`gateLine`), `host/workflow.rs` (the refusal of 13.6 goes), `host/tasks/checks.rs`, `host/server.rs` (cap `workflow.put`); **Đổi 2026-12-28:** the push of `wfrun.updated` when the row of a stage's check changes state (13.5) | AC39 to AC43 (host), AC64; C8, C9, C11, C16 | R9, R11 |
| **R11** "Xong" | rust | M, **critical** | `host/tasks/items.rs`, `host/tasks/items_tests.rs`, `host/store/items.rs`, `host/tasks/phone_web.rs`, `host/server.rs` (cap `item.close_unmet`); **Đổi 2026-12-28:** phone closes go **one at a time per host**, a second answers at once with 409 and a code of its own (not 429); a stale `rev` or status is refused **before** anything is measured; the recheck under the lock compares the Việc's **repo** too, since editing the repo does not raise `rev` | AC45 to AC48 (host); C12, C13, C14 | R8 |
| **F3** The field and "Lưu lên host" | frontend | M, standard | `src/lib/framework.ts` and its check, `src/lib/workflows.ts` and its check (all new types of 13.5 and 13.6), `src/lib/workflowPut.ts` and its check (new: same or not, and what differs), `src/components/settings/StageEditor.tsx`, `src/components/settings/FrameworkPanel.tsx`, `src/components/settings/HostCopy.tsx` (new), `src/components/RunWorkflowDialog.tsx`, `package.json` (check script), one draft in `docs/ui-sandbox/` and its README | AC38 | **now** |
| **F4** The run's view, the gate's note and "Trang chủ" | frontend | S to M, standard | `src/components/WorkflowRunsView.tsx`, `src/components/StageChecks.tsx` (new), `src/components/PushGateDialog.tsx`, `src/lib/tasks.ts` (`Gate.checkFix`), `src/lib/home.ts`, `src/lib/home.check.ts` | AC43; C9 on the screen | F3 (its types); **no host needed**. Đổi 2026-12-28: the view listens to `wfrun.updated` only (13.5), never to `Event::Checks` |
| **F5** "Đóng dù chưa đạt" (names from `check.unmet`), `place`, `stop` | frontend | S, standard | `src/lib/checks.ts`, `src/lib/checks.check.ts`, `src/lib/check_fixtures.json`, `src/types.ts`, `src/lib/useViec.ts`, `src/lib/viec.ts` and its check, `src/components/viec/ViecView.tsx`, `src/components/viec/CloseUnmet.tsx` (new) | AC45, AC46 (page) | **F2**; no host needed |
| **R12** The system of the host in `hello` (Đổi 2026-12-28) | rust | S, standard | `host_proto/msg.rs` (`HelloOk.os`, optional, left out for a hook), `host/server.rs`, `host/tests.rs` (the exact keys of `hello`), every `HelloOk` literal, `pty_host.rs` (`HostStatus.os`, `ChecksHere.os`, the text of `checks_ready`), `host_proto/tests.rs` | AC54 (host); 10.7 | R7 |
| **F6** The Linux sentence and the network line (Đổi 2026-12-28) | frontend | S, standard | `src/lib/checks.ts` (the pure function of 10.7 and the choice of the network line), `src/lib/checks.check.ts`, `src/components/settings/ChecksCard.tsx`, `src/types.ts`, `src/lib/en.ts`, `e2e/checks.spec.ts` (AC63) | AC54 (page), AC63 | **F2**, R12; in the same release as the hash of version 2. Đổi 2026-12-28: on a **remote** Linux host the page uses the message of the refusal or `ChecksHere.os`, since `HostStatus.os` describes this machine's host only; `os: null` reads as absent; the page compares `os` with known values and never prints it |
| **Q3** Tests with the mocked host | qa | S to M, standard | `e2e/mock.ts`, `e2e/stage-checks.spec.ts` (new), `e2e/close-unmet.spec.ts` (new), `e2e/phone-web.spec.ts` (the note on a gate, after R10) | AC38, AC43, AC46; C9 | the tests of V4-3 (`mock.ts`); no host needed; green after F3, F4, F5 |
| **Q4** Tests on the real app | qa | S | `e2e-real/checks.spec.ts` | AC30, AC31, AC39, AC45 | R10, R11, F5, Q2 |
| **SR** | security | | read only: the design was read (15.2); now the code of R8, R9, R10 and R11, each against its conditions | | each task |
| **C2** | code review | | read only | all | each task |
| **E2** | EM | S | `src/lib/en.ts` at the end of each frontend task, `HANDOFF.md`, `docs/frd/` | | |

- **`src/lib/en.ts`** is needed by F2, F3, F4 and F5. Its owner is F2 until F2 is in. Until then F3 and F4 give their English lines in their report and the EM adds them.
- **Rust goes one task at a time, except R9 and R11.** Their files are disjoint, but one crate does not build while two people change it: side by side only in two worktrees. R8 touches about 26 files for the new field, so nothing runs beside it. The order R8, R9, R11, R10 keeps `server.rs`, `checks.rs`, `engine.rs`, `store.rs` and `phone_web.rs` with one owner at a time. `checks_unmet` with its one measurement per folder, `item_unmet`, `checks_same` and both audit kinds are R8's, so R11 needs no file of R9.
- **R10 in three commits**, each checked by itself: (1) the end of a run cancels every open Task, and the one function for a fixer's step; it stands without the rest and comes first; (2) the stage, the fixer, "Chạy tiếp"; (3) the gates of 13.9. The cap `workflow.put` and the end of the refusal in `validate_workflow` come with (3), never earlier: until then no stage with checks can be saved on a host.
  - Đổi 2026-12-27 (R8 built, r8c): `workflow.put` is already listed in `hello` from R8. What comes with (3) is the capability **`workflow.checks`** and the end of the refusal; until then a `workflow.put` with stage checks answers `invalid_args` and no host lists `workflow.checks`.
- **Release conditions** (Đổi 2026-12-28; they replace "R10 must land before any release", which stood here from 2026-12-27; security's list). A build is released only when:
  1. the network line of the approval question (10.7, AC63) is in the same build as the hash of version 2;
  2. R9 (V4-4) is in the build;
  3. a card or a release note says that "Bắt buộc" does not block closing a Việc until R11 is in;
  4. the owner is told that step 43 is one-way: back up first, and every list approved in V4-1 needs one new approval;
  5. Linux keeps `checks.run` unlisted until R4b-Linux is built. Built 2026-12-29.

  As built (r8d), a workflow with stage checks is refused at run start and at resume until R10 removes that refusal, and a stage check with no stored state counts as **failed**. Notes from r8e for the tasks after R8: **R9** a preparing row takes `pressed` only from waiting rows of the same approval and the same `folder_made`; **R10** the stage-uniqueness note of 13.6; **R11** a folder that is not a full local path forces "Đóng dù chưa đạt" **only when a list with a required check applies**: with a required check in the Việc's repo, the answer is the one entry `""`/`stale` of 14.2; with no list, or only optional checks, the Việc closes as today (14.1). The EM puts the five conditions on the release checklist; `release` and `push-main` do not look for them by themselves.
- **What reaches `main` when.** F3 is built now and goes in after R8: before it the app has no `host_workflow_look` to answer. F4 can go in at any time: a run without `checks` draws nothing, and nothing is asked. F5 goes in after F2 and R8. The field "Cần kiểm tra đạt" is offered only when the look at this machine's host did not answer `host_too_old` (and, from the change of 2026-12-27, the host lists `workflow.checks`: P11); else a stage that has checks shows them, and they can only be removed.
- **Files with an owner today that the EM confirms first:** `e2e/mock.ts` (V4-3's tests use it; Q3 starts when they are in) and `ChecksPart.tsx`, whose `Result` F4 would like to use. F4 does not edit it: the EM asks its owner to export `Result`.
- **V5-1 and V5-2** start after R10 and V4-7. They change the same files.
- `src/lib/workflowPut.ts` compares; it does not send. The two calls are in `HostCopy.tsx`.

Checks: `cargo test --manifest-path src-tauri/Cargo.toml --lib <checks|places|switch|engine|workflow|items|phone_web|host_proto|store|roles>` for the task's modules; clippy for the app and for `iketerm-host`; `npx tsc --noEmit`; the `.check.ts` of each lib touched; `npx playwright test e2e/<file> --workers=1`.

### 15.2 The conditions of `security-reviewer`

Read on 2026-12-27; the design may be built with these conditions. Each is a rule of the text it points to, and is checked again in the code of its task.

| | The rule, in short | Text | Task |
| --- | ------------------ | ---- | ---- |
| C1 | both fence rules at the start, on one reading of `check_state` after `fence_look_checked` | 12.2 | R9 |
| C2 | `by` read, kill switch asked and state written in one transaction | 12.2 | R9 |
| C3 | `pressed`: without it no unfenced start on a list approved for a host that fenced | 12.2, 13.4 | R8 the column and `check.run`; R9 the rule; R10 Cancel |
| C4 | `by` goes one way, also for the preparing command | 12.2 | R9 |
| C5 | after a restart nothing counts as by hand | 12.2 | R9 |
| C6 | no check of the host starts before the old host's processes are gone, whole groups; what the clean-ups need for it | 12.4 | R9 |
| C7 | the preparing command is held to the rules of a check; the repo's own folder waits for a press, when a row must be made | 12.1, 12.2, 13.2 | R9; R10 for a stage |
| C8 | the fixer's text: one frame, cleaned, cut inside it, started as a step | 13.3 | R10 |
| C9 | `flagged` and `fenced: false` on a stage's check; the gates tell of the check fixer | 13.5, 13.9 | R8 types and reading; R10 values and the phone's page; F4 |
| C10 | a required check that goes away is recorded, by a delete too; a terminated agent's role is refused | 13.6 | R8 |
| C11 | a push only for content the checks passed for | 13.9 | R10 |
| C12 | a folder whose own list requires nothing, removed or not, goes by the Việc's repo | 14.1 | R8 the function; R11 the close and the phone |
| C13 | the newest Lượt giao compared again; `unmet` held to its size and words; one measurement per folder; the phone's arm first | 14.1, 14.2 | R8 the measurement; R11 the rest |
| C14 | audit rows with the host's own names, and no other row with names | 14.3, 11.4 | R8 the kind; R11 the rows |
| C15 | `check.get` and the names for a proven Desktop only | 13.5 | R8 |
| C16 | the end of a run cancels every open Task of it | 13.2 | R10, its first commit; **blocks the rest of R10** |
| C17 | the stop never waits for, nor fails by, the checks | 12.4 | R9 |

Asking again after a re-arm (S12 of the first draft) is in 13.2: R10. So is raising `by` when a stage by hand joins an open row.

Security read the folded text on 2026-12-27; its additions are in 12.1, 12.2, 12.4, 13.2, 13.6, 13.9 and 14.1.

**What R8 must know before it writes step 43**, since a shipped step is never edited (13.4): `check_runs.pressed`, with 1 for the rows of V4-2 (C3); that `restart:…` needs no column (C5); that the proof for the repo's own folder is a row and no mark (C7); that the gate's note lives in the stage's JSON and `blocked` in the push part (C9, C11); that both audit kinds fit the table there is (C10, C14). The keys of the stage's JSON are no part of the step, but R8 reads them, so 13.4 lists them.

**What this narrows** (taken by the EM on 2026-12-27; the PM may revert each one). The criteria were edited to match on 2026-12-27, each with a line "Đổi 2026-12-27"; the PM's decision is not edited here:

| Written | Now |
| ------- | --- |
| Q3 (a), AC36: work by hand runs unfenced, work not by hand with the allow switch | true only on a list approved while the host could not fence; else only a pressed check runs (C3) |
| AC30: every approved check is queued after a successful Lượt giao | in the repo's own folder only after a pressed preparing command passed there (C7) |
| AC33, AC34: a check counts as started by whoever started the work | until the host restarts; then as not by hand, until a press (C5) |
| 10.7, "The worker"; 10.9, V4-4 and V4-6: the order at the start, and `checks_unmet(folder)` | 12.2 and 14.1 replace them from V4-4 on; the worker's one timer is the 10 s look of 12.4, only while a note of the old host is left |
| 10.4, "After a crash of the host": a check left behind is ended at the next start by its note | the note is kept until the whole group is gone; the kill is sent again to a group that is known, none to one that is not, which counts as gone after 10 minutes (12.4) |
| AC47: a repo with no approved check, or with optional ones only, closes as today | the Việc's repo must have no required check either (C12 and security's second and third reading, P4) |

### 15.3 For the PM

- **P1.** After a workflow run's checks have used the last round, "Chạy tiếp" runs the checks and gives no new round. Recommended: keep it so; the owner fixes by hand, then goes on.
- **P2.** A workflow with required checks sent to a Claude tab: **(a)** a line says they are not enforced there (recommended, built so); (b) refuse to send it.
- **P3.** The words of 12.4, 13.6, 13.7 and 14.2, and "Chạy lại kiểm tra giai đoạn" as the button of a run that failed on checks.
- **P4. Answered: yes** (security's C12, taken by the EM, 2026-12-27; the PM may revert it). A worktree that was removed with a required check not "Đạt" or never run: "Xong" needs "Đóng dù chưa đạt", since nothing can run there (14.1). The same for a folder that is there and whose own list requires nothing, so also for a Lượt giao linked from another repo without a required check. From the phone it is refused.
- **P5. Answered 2026-12-28: kept as written; the PM reviews the effect on the real UI at the QA round.** The narrowings C3, C5 and C7 of 15.2 (C12 is P4). What the owner will notice: on a machine that lost its fence, checks wait for a press or a new approval; in the repo's own folder the first run of the preparing command is a press, and again when its row was pruned (30 days).
- **P6. The new sentences are listed below in one place, for the PM to review on the real UI at the QA round (decided 2026-12-28).** They are in 12.2 (no fence, nobody pressed, fence off, a restart), 12.4, 13.2 (the preparing command never ran in the repo's folder), 13.9 (the note of a gate and `blocked`), 10.7 and 11.6.

  A stage is "giai đoạn" and a workflow "quy trình" in every sentence of this table and of the app (IKE-451, đổi 2026-12-29).

  | Where | Sentence |
  | ----- | -------- |
  | 12.2, any other refusal of rule 4 or 5 | Máy này không rào được lệnh kiểm tra, và chưa có ai bấm chạy. Bấm “Chạy lại” để chạy không rào. |
  | 12.2 (a), the fence is off | Máy này đang tắt hàng rào nên lệnh kiểm tra không chạy. Bật hàng rào rồi chạy lại. |
  | 12.2 (b), waited across a restart, host cannot fence (Đổi 2026-12-28) | App đã khởi động lại khi kiểm tra đang chờ. Bấm “Chạy lại” để chạy không rào. |
  | 12.2 (b), waited across a restart, host can fence | App đã khởi động lại khi kiểm tra đang chờ. Bấm chạy lại để tiếp tục. |
  | 12.4, a stop of all automatic work | Đã dừng cùng mọi việc tự động. |
  | 13.2, the preparing command never ran in the repo's folder | Lệnh chuẩn bị chưa chạy lần nào ở thư mục repo. Bấm chạy kiểm tra ở đó một lần rồi chạy tiếp. |
  | 13.9, the note on an approval point (điểm chờ duyệt) | Người sửa đã đổi tệp sau khi các bước chạy xong. Trong các tệp đã đổi có tệp quyết định kiểm tra chạy gì. |
  | 13.9, `blocked` | Nội dung này chưa có đủ kiểm tra đạt. Chạy kiểm tra, rồi bấm “Kiểm tra lại”. |
  | 10.7, network line, with a way to the proxy | Lệnh kiểm tra chạy trong hàng rào, và có thể kết nối tới các tên miền được phép trong Cài đặt. |
  | 10.7, network line, without | Lệnh kiểm tra chạy trong hàng rào và không có mạng. |
  | 10.7, a Linux host without `checks.run` | Kiểm tra có hàng rào chưa chạy được trên máy Linux này ở bản này. |
  | 13.6, "Lưu lên host" is off for a local problem (Đổi 2026-12-28) | Sửa lỗi của quy trình trước khi lưu lên host. |
  | 13.6, a workflow left out of a hand-over to a host without `workflow.checks` (Đổi 2026-12-28) | Chưa chuyển lên host vì host chưa nhận giai đoạn có kiểm tra: {names}. |
  | 11.6, a list void by `network` | Danh sách được duyệt trước khi lệnh kiểm tra có quy định về mạng. Xem lại rồi duyệt lại. |

  Added 2026-12-28 (Đổi 2026-12-28), from R9, R12, F4 and F5:

  | Where | Sentence |
  | ----- | -------- |
  | 12.2, a `prepare` refusal (C7), when a press runs inside the fence | Lệnh chuẩn bị chưa chạy đạt ở thư mục chính của repo. Bấm “Chạy lại” để chạy nó. |
  | 12.2, a `prepare` refusal (C7), when a press runs without the fence | Lệnh chuẩn bị chưa chạy đạt ở thư mục chính của repo. Bấm “Chạy lại” để chạy không rào. |
  | 12.2, a `prepare` refusal (C7) on a host that cannot fence, "Chỉ chạy khi có hàng rào" on; no press is invited | Máy này không rào được lệnh kiểm tra, mà “Chỉ chạy khi có hàng rào” đang bật, nên lệnh không được chạy. |
  | 12.4, the count after a stop of all automatic work | Đã dừng {n} lần chạy hoặc kiểm tra |
  | 10.7 (R12), a Linux host without `checks.run`; in English | Fenced checks do not run on this Linux machine in this version yet. |
  | 13.5 (F4), the name of a fixer's round beside the checks of a stage | Sửa kiểm tra {n} |
  | 13.5 (F4), an output not kept | Đầu ra không còn được giữ. |
  | 13.9 (F4), the note on a gate, first line | Người sửa đã đổi tệp sau khi các bước chạy xong. |
  | 13.9 (F4), the note on a gate, second line | Trong các tệp đã đổi có tệp quyết định kiểm tra chạy gì. |
  | 13.5 (F4), a button | Chạy lại kiểm tra giai đoạn |
  | 13.5 (F4), a stage that failed on checks | Kiểm tra chưa đạt: {names} |
  | 14.2 (F5), the question | Đóng {key} dù chưa đạt? |
  | 14.2 (F5), the button | Đóng dù chưa đạt |
  | 12.4 (F5), the line of a row stopped with the rest | Đã dừng cùng mọi việc tự động. |
  | 14.2 (F5), the text under the question | Những kiểm tra bắt buộc này chưa đạt. Đóng vẫn được, và tên của chúng được ghi lại. |
  | 14.2 (F5), while the close is sent | Đang đóng… |
  | 14.2 (IKE-446), the card while the question waits for another dialog or a text field to be left | Chưa đóng, đang chờ hỏi bạn |
  | IKE-446, the check list in Settings while the approval question waits in the same way | Chưa lưu gì, đang chờ hỏi bạn |
  | IKE-448, the notice after "Hủy" of a Việc | Đã hủy {key} |
  | IKE-448, its button after a cancel from "Chưa giao"; from "Đang làm" and "Chờ duyệt" it is "Mở lại", from "Chờ xếp" there is none | Hoàn tác |
  | 14.2 (F5), the question asked again with other names | Kiểm tra chưa đạt đã đổi từ lúc hỏi. Xem lại trước khi đóng. |
  | 14.2 (R11), the refusal on the Desktop | Chưa đóng được {key}. Kiểm tra chưa đạt: {name} ({state}), …. |
  | 14.2 (R11), the phone, code `checks` | Kiểm tra bắt buộc chưa đạt. Mở ikeTerm để xem và đóng. |
  | 14.2 (R11), the phone, code `closing` | Đang đóng một Việc. Thử lại sau một chút. |
  | 14.2 (R11), a client that is not the Desktop sends `unmet` | chỉ đóng dù kiểm tra chưa đạt được trong ikeTerm |
  | 14.2 (R11), `unmet` over its limits | danh sách kiểm tra gửi kèm lệnh đóng không hợp lệ |
  | 13.5 (F4), the dialog that runs a stage's checks again, first line | Các bước đã xong không chạy lại. Host chạy lại những kiểm tra của giai đoạn chưa được tính là đạt; nếu giai đoạn có vòng sửa, người sửa có thể đổi tệp trong thư mục. |
  | 13.5 (F4), the same dialog, second line | Nếu một lần chạy khác đang dùng cùng thư mục, hai lần chạy có thể ghi đè lên nhau. |
- **P14. A host that runs no checks does not hold "Xong"** (**decided, option (a), by the PM on 2026-12-28**; first by the advisor on the PM's delegation; it **changes AC45 and AC47**, the PM said yes on 2026-12-28). Reason: no check can run on such a host (every Linux host then; since 2026-12-29 only Linux under WSL or on another processor), so a phone could never close such a Việc and the Desktop would override every time. It ends when the host runs checks, and a Linux release ships AC54's Linux sentence in the same release. Options: **(a)** as decided: closes as before checks (recommended); **(b)** keep the hold, so the owner closes each Việc with "Đóng dù chưa đạt" on the Desktop, never from the phone; **(c)** do not release on Linux until R4b.
- **P13. Decided 2026-12-28** (the advisor, on the PM's delegation; not open for the PM). The audit row of a list that is not the approved one: `to_state` is the `list_hash` of the list row that was read; `from_state` is the fixed word `not_local` for a folder that is not a full local path with a readable list, and `unreadable` for a body that cannot be read (14.3). Options weighed and not taken: fixed words `void` and `changed` in `to_state`; one word `void`; `folder` instead of `not_local`.
- **P12. Answered 2026-12-28: option (a), the fence sentence is read.** **Which fence sentence when both (a) and (b) of 12.2 hold** (a check that waited across a restart, with the fence off). Options: **(a)** the fence sentence, "Máy này đang tắt hàng rào…": the owner can act on it first (recommended; written so in 12.2); **(b)** the restart sentence, "App đã khởi động lại…"; **(c)** both, one after the other.
- **P7. Answered 2026-12-28: a Linux host without `checks.run` gets its own sentence**, "Kiểm tra có hàng rào chưa chạy được trên Linux ở bản này." (10.7, AC54); AC10's restart advice stays for any other host without the cap. (Đổi 2026-12-29: only an unsupported host (WSL, an unknown processor) lacks `checks.run` on Linux, and it reads "Kiểm tra có hàng rào chưa chạy được trên máy Linux này ở bản này.".) The options below are the record. **What a Linux owner reads until R4b is built** (2026-12-27, from `host/server.rs`: the host leaves `checks.run` out of `hello` on Linux). 10.7 gives a host without that cap AC10's sentence, "Host này chưa chạy được kiểm tra. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới." On Linux a restart does not help, so the advice is wrong there. Options: **(a)** keep AC10's sentence until R4b lands; **(b)** a sentence of its own for a Linux host, for example "Kiểm tra chưa chạy được trên Linux trong bản này.", if the page can tell the host's system (the architect looks; none of the files read says it can); **(c)** do not release Linux builds until R4b is in. Recommended: (b) if the page can tell, else (a) with the release note saying so; (c) only if the PM prefers no Linux release without checks.
- **P8. Answered 2026-12-28: option (b).** The QA round of V4-7 and the V4-2 release go on macOS and Windows first; the Linux leg follows the build of the Linux carrier. **When the QA round of V4-7 runs on Linux.** AC49 asks for macOS, Windows and Linux, but a Linux host runs no check until R4b (AC54). Options: **(a)** V4-7 waits for R4b, so one round covers all three; **(b)** run the round on macOS and Windows now, and the Linux legs of AC49 and AC53 to AC62 (trials 1 and 2, AC51 and AC52, can run on Linux at once) as one extra round when R4b is in, with its own ticket; **(c)** skip Linux in V4-7 and leave it to CI. Recommended: (b), since R4b is the last piece and the other two systems need no wait.
- **P9. Answered 2026-12-28: "Danh sách được duyệt trước khi lệnh kiểm tra có quy định về mạng. Xem lại rồi duyệt lại."** (the table of V4-3, 11.6). **What the owner reads for a list void by `network`** (R8, 11.4). Every list approved before R8 reads void, `network`, and 11.4 has sentences for `fence` and `changed` only. Options: **(a)** a sentence of its own, for example "Cách duyệt đã đổi trong bản này. Xem lại danh sách rồi duyệt lại."; **(b)** reuse the `changed` sentence; **(c)** approve again by itself (refused: an approval is the owner's act). Recommended: (a), since (b) tells the owner something changed that they did not change. (What `stop_asked` is for is answered in 13.4.)
- **P10. Answered 2026-12-28: exact, everywhere** (option (a)). **Stage check names: exact or ignoring case?** R8 compares them exactly everywhere (order and case as sent; 13.1), while the list of checks itself refuses two names that differ only in case. Options: **(a)** exact everywhere, as built (recommended: one rule, no surprise when a name is recased); **(b)** the engine matches the list ignoring case, the copies of a workflow compare exactly (the first draft of 13.1); **(c)** ignoring case everywhere, so a recased name shows no difference. Recommended: (a).
- **P11. Answered 2026-12-28: the field is hidden, and a workflow with stage checks reads as an older host until R10** (option (a); 13.6). **A host that lists `workflow.put` but not `workflow.checks`** (R8 to R10, 13.6). As built (r8d), the editor offers no field then, by `stageChecks` false; what is left open is the line it shows for a workflow that already has stage checks. The editor's line `host_too_old` is for a host without `workflow.put`; a put with stage checks to this host answers `invalid_args`. Options: **(a)** the editor reads "no `workflow.checks`" as `host_too_old` for a workflow that has stage checks, and offers no field "Cần kiểm tra đạt" (recommended: one sentence, and no refused save); **(b)** a new line for it; **(c)** let the owner press and show the host's `invalid_args` sentence. Recommended: (a).

### 15.4 Not established

- Nothing was run. The tables and types come from reading the code before R5 to R7, so R8 starts by comparing 12 to 14 with what R7 left.
- How long the phone's request waits today was not read.
- **Confirmed by security, 2026-12-27**, so no longer open: a restart clears `pressed` as well as changing `by` (12.2); the allow switch does not help a row nobody pressed on a list approved with `canFence: true` (12.2, the table); the re-arm takes the waiting rows in its own transaction, as it does waiting starts (12.4); content found at an approval or a push is `blocked` and measured only by "Kiểm tra lại" (13.9); the test of 11.4 that no row holds a name stays, and the one for `item.closed_unmet` is new (14.5). **Confirmed with additions, now in the text:** the rule for the repo's own folder holds for a stage too, and asks nothing where the list has no preparing command (12.1, 13.2); a process left by the old host holds back every check of the host (12.4).
- **Confirmed by security in its third reading, 2026-12-27**, so no longer open: when the Việc's repo decides, no result of the folder counts, an earlier "Đạt" neither (14.1); `checks_unmet` with a stage's names and no list answers `never` for each (14.1); where the system gives no creation time, a proof row counts by its path alone, and "none" matches only "none" (12.1); a stage by hand that joins a row raises `by` and is no press (12.2); the fields of the row of a delete (13.6).
- That a number is not given anew while a group still has it, on macOS and Linux: from knowledge, not tested. The repeated kill to a known group whose first process has ended rests on it (12.4).
- The clean-up of checks is R6's to write; 12.4 rests on the text of 10.4 for it, not on code.
- A process of a known group that no kill ends holds every check of the host back; the rows then say that they wait, and can be stopped.
