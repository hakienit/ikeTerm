# H3: Discord can ask and stop; approval only by PIN on the phone page or in the app (IKE-275)

Spec of 2026-12-10, written before the build. Part of the hardening track H of `docs/product-goal-v3-plan.md` (decision D3, finding 8 of section 4) and of `docs/product-goal-v3-security.md` (finding 8, baseline rule 3 "No self-approval"). It changes what IKE-259 and the earlier Discord work (C2 and C4 of `docs/p7-phone-bot-spec.md`, section 6) shipped up to 0.0.17. The ticket was not read through `scripts/linear.mjs` (no shell in this session); its five acceptance points are not quoted here. The criteria below come from the request that started this spec, and the EM maps them to the ticket's five points when asked. No Discord documentation was fetched; Discord facts are cited from `docs/p7-phone-bot-spec.md`. The PM answered the four questions on 2026-12-10 (section 8); the design and the task split are sections 9 and 10.

**Ticket map.** The architect could not read IKE-275 either (no shell). The ACs group by theme as below; the EM checks the five ticket points against it and corrects the numbering in this table.

| Theme (ticket point, to confirm) | ACs |
| -------------------------------- | --- |
| 1. Chat never approves (typed, spoken, button, old codes) | AC1-AC6, AC24 |
| 2. Chat may reject | AC7 |
| 3. Chat may stop, with log and limit | AC8-AC17, AC30 |
| 4. Approval by PIN on the phone page, or in the app | AC18-AC23, AC28, AC29 |
| 5. Texts and the real check | AC25-AC27 |

## 1. Goal

A message typed in the Discord chat can ask the bot things, reject a proposal and stop running work, but can never start work. Work the bot proposed starts only after a person decides it with the PIN on the phone page, or in the app. Decision D3 (plan section 3): "chat may only ask and stop; approval only by PIN on the phone page or in the app, because the code arrives and is typed on the same channel."

## 2. Today

- Approval words are caught by `command_of` (`src-tauri/src/host/tasks/phone_ops.rs:219`: `duyệt`, `duyet`, `approve`; `từ chối`, `tu choi`, `reject`; the word alone, or with one token, or with a number code and words after it). `phone_decide` (`:384`) answers fixed text and, for a waiting proposal with that code, calls `phone_decide_request` (`:401`), which on approve makes the Task or starts the run with the phone profile (`phone_profile`, `:242`, read-only by default). The Discord reader calls it before the model sees the message (`phone.rs:669`); a spoken approval never reaches it (`phone.rs:887`).
- The card is written by the host: `card` (`phone_ops.rs:189`) ends with `duyệt {code}  ·  từ chối {code}`. The code is made only when the whole card fits (`:335-336`) and is the typed key of the proposal (`phone_new_code`, `:370`; column `code` of `api_requests`; no code: the card says "decide in the app").
- C4 buttons: a card with a code gets "Duyệt" and "Từ chối" (`custom_id` `ikt:a:<code>` and `ikt:r:<code>`, `phone_gateway.rs:375`); a click from the paired user in the paired DM runs `phone_decide("approve <code>" | "reject <code>", "discord")` (`phone.rs:763`).
- The phone page decides only its own proposals and gates: `phone_web_decide` (`phone_web.rs:374`) refuses a proposal whose owner is not `phone-web:<this device>` (`:409`), and its overview lists only that device's proposals (`:598`). Discord's proposals (owner `phone-bot`, `store.rs:481`) are decided in the app (Agents › Task queue) or by code. PIN: 6 to 12 digits, five wrong ones lock all phones until the Desktop unlocks (`:52`), checked before the decision; the decision is written `phone:<name>`.
- The in-app bot (panel on the right, `docs/p7-bot-spec.md`) shows a card per proposal; the user's click calls `task_create` or opens the Run workflow dialog. No code, no chat channel.
- Reports: `phone_report` (`phone.rs:702`) tells the chat, once, how an approved proposal ended (`xong`, `bị lỗi`, `đã bị hủy`), and the model's snapshot carries each proposal's `outcome` (`phone.rs:611`).
- Nothing in the chat stops work. Stopping exists as host functions any client may call: `wfrun_cancel` (`engine.rs:385`: marks the run cancelled, rejects its pending stage gates as `host` through `gates_settle_run`, `store.rs:1341`, cancels its steps' Tasks) and `cancel_task` (`tasks.rs:328`: marks the Task cancelled, asks each running Execution to stop; the Execution stays `running` until its session is confirmed gone, `tasks.rs:348`). The snapshot lists 20 runs and 30 Tasks (`phone.rs:595-604`).
- Rate and limits: five queued messages (`QUEUE_MAX`, `phone.rs:26`), 429 waits (`phone.rs:116`), five wrong pairing codes (`WRONG_MAX`). A typed approval or rejection is answered before the queue, so it has no limit today. A wrong code is not counted.
- Texts that name the code or the buttons: Settings › Phone bot (`src/components/settings/integrations/Phone.tsx:148`, `:280`), `docs/p7-phone-bot-spec.md` section 6 and the C4 design, `docs/frd/12-api.md` (FR-P6), `docs/design/acs.js` PB-3.
- Not checked: what `cancel_task` of a Task that belongs to a run does to that run; whether a push in flight (H2b, `pushing`) ends when its run is cancelled; Windows and Linux (the host code has no OS branch here).
- Checked by the architect (2026-12-10): `src-tauri/phone-web/app.js` renders each proposal of the overview generically (`proposalLine`, `:210`; `decidable`, `:167`, which already has a reject-only form, `extra.noApprove`), so a Discord proposal shows once the host lists it. A run's own Task (`WorkflowRun.task_id`, made by `create_by` at `engine.rs:183`) never gets an Execution, so its `observed` stays `new`; step Tasks carry `run`. An approved push gate pushes on a thread of its own (`push.rs:195`); `wfrun_cancel` settles only pending gates, so a push already approved and in flight goes on after a stop.

## 3. Behaviour

**Chat never approves.** `duyệt <code>`, `approve <code>`, `duyệt` alone, `duyệt 482913 nhé` and the "Duyệt" button decide nothing. The message is still swallowed (never reaches the model, not in its history) and the bot answers a fixed text that points to where to approve: the phone page, in words only ("tab Tình hình của trang điện thoại", with the PIN), when the page is on, has a PIN and is not locked; the app (ikeTerm › Agents › Task) always. The pointer holds no link, no address, no code and no proposal text (decision 1). It is the same text whatever the code, so it never tells whether a code exists.

**Chat may reject.** `từ chối <code>`, `reject <code>` and the "Từ chối" button still reject a waiting proposal, as today (`phone.decided`, state `rejected`). The card keeps a code, which can only reject; it never approves. A code of a proposal that is decided or expired answers as today.

**Chat may stop.** New words `dừng` and `stop` (lower case; the word alone, or the word and one token), and `dung` for the list only. Typed only, in the paired DM by the paired account: a spoken one answers "Lệnh từ chối và dừng phải gõ, không nói được." and stops nothing; a button never stops; the phone page's chat never stops. The word is swallowed like an approval.
- **The horn and the grave decide (review M2).** `dừng` counts only as ư with the grave tone, in any Unicode form: precomposed `ừ` (U+1EEB, NFC), or `u` or `ư` with U+031B and U+0300 in either order (NFD or mixed). Any other tone (`dựng`, `dứng`, `dửng`, `dững`) and no tone (`dưng`) never stop and are no command. `dung` without marks (how people type "đúng" or "dùng" with no marks) may only list: `dung` alone lists, and `dung <anything>` is no command and goes to the model, so `dung 2` never stops anything. `dừng lại` (the word and one token that is not a number) lists. `stop <n>` stops like `dừng <n>`.
- Alone, it lists what runs on this host and can be stopped (decision 4: any of them, whoever started it): workflow runs in state `running`, and Tasks whose `observed` is `running` and that have no `run` link (a step Task is part of its run; a run's own Task never runs, so it is never listed). At most 10, newest first. **No title is sent (review B1):** a title can hold a pasted token and nothing filters what leaves for Discord. Each line is the number, then kind, workflow id (a run only), the repo folder's last name and the age: `1. Quy trình feature · ikeTerm · 12 phút`, `2. Task · ikeTerm · 3 giờ`. The list ends with the words `Gõ: dừng 1`. Nothing runs: "Không có gì đang chạy."
- `dừng <n>` stops the item with that number. **Numbers are stable (review m1):** while the stop window lives, each id keeps the number it was given the first time it was listed; a later `dừng` lists what runs now with those numbers and gives a new item the next unused number. A number is never reused or moved, so a run that ended or a new one never shifts a number. The window lives 10 minutes from the last list and in memory only (a host restart, a new pairing or a revoke drops it; the next list starts again at 1). A number never given, a token that is not a number, or a window gone: "Danh sách đã cũ; gõ dừng để xem lại." There is no word that stops everything (decision 2).
- A run is stopped with `wfrun_cancel`, a Task with `cancel_task`. The answer says the stop was asked for, not that it happened: "Đã yêu cầu dừng việc số {n} ({line}). Việc đã commit, đã push hoặc đã ghi trong worktree không bị hoàn tác.", where `{line}` is the list line without its number. A run or Task that has ended already: "Việc số {n} đã kết thúc rồi."
- What a stop cannot do: undo a commit, a push already approved, a file written in the worktree, or a pull request already opened; delete a worktree or a branch (the app never does, `CLAUDE.md`); stop a Terminal tab or a session the user typed in (they are no Task); decide a gate (a pending stage gate of a stopped run is rejected by `host`, as `wfrun_cancel` does today, and a push gate rejected this way pushes nothing); recall a message already sent. A pending proposal is not touched by a stop.
- Allowed whatever the host's fence says: a stop starts no work, so the unattended refusal of IKE-271 (`refuse_unattended`) does not apply to it.
- Audit: one log line per stop, `phone.stopped` with `kind` (`run` or `task`), `id`, `by` (`discord`) and `result` (`asked` or `ended`); no name, prompt, code or Discord id. A stop refused for a stale list is logged `phone.stop_refused` with `reason` `stale`. The command limit writes `phone.limited` once, when it starts dropping. The run's and Task's own events (`wfrun.cancelled`, `task.cancelled`) are as today.

**Where a Discord proposal is decided.**
- The app: Agents › Task queue, as today, with the Desktop's own click.
- The phone page: its overview lists every waiting proposal of the Discord bot (owner `phone-bot`) as well as the device's own, with the same full content and the words "từ Discord" under a Discord one, and `POST /v1/decide` accepts both. The checks are those of today's page: PIN, lock, loopback port or the home-network switch. The decision is written `phone:<name>` (`decided_by`), and a run still passes `refuse_unattended`. A device never decides another phone page's proposal.
- **Hidden characters (review M1, security ruling 2026-12-10).** One shared check, `proposal_shown_as_written`, decides both whether a Discord proposal gets a code and whether a proposal is `appOnly` on the page: every text of the body passes `shown_as_written`, and the one-line fields (title, ticket, workflow, cwd) hold no line break and no control character. A proposal that fails it, whoever filed it (Discord or the phone page itself), is reject-only on the page: it is listed with "Từ chối" only and the note "Đề xuất này chỉ duyệt trong ikeTerm (Agents › Task).", and `/v1/decide` refuses its approval. Length is not part of it: a Discord proposal that got no code only because its card was too long is approvable on the page, which shows all of it ("no code means appOnly" was rejected). `shown_as_written` (`phone_ops.rs:107`) refuses, besides a backtick: every Cc control character except the line break; U+00AD; U+034F; U+061C; U+115F, U+1160; U+180E; U+200B to U+200F; U+2028, U+2029; U+202A to U+202E; U+2060 to U+2064; U+2066 to U+206F; U+3164; U+FE00 to U+FE0F; U+FEFF; U+FFA0; U+E0000 to U+E007F; U+E0100 to U+E01EF. Accepted limit: the page shows a long text in a 12em scroll box, so text past the fold is easy to miss.
- **Bound to what was shown (review m2).** A proposal's body never changes once filed (`store.rs:1746`), so an approval is bound to the proposal id. The run profile can change: the page loads a profile revision with the overview and sends it back with an approval; the host refuses the approval when the profile changed since ("Hồ sơ chạy đã đổi; xem lại đề xuất.") and the proposal stays pending.
- The result reaches the chat through the existing report (`phone_report`), unchanged.
- When the phone page is off, has no PIN or is locked: the pointer names only the app, and says why ("Trang điện thoại đang tắt", "Trang điện thoại chưa đặt PIN", "Trang điện thoại đang khóa duyệt"). The bot never says an approval is possible where it is not.

**The card** (host-written, as today): head, body in a code block, then where to approve and the reject code: `Duyệt: tab Tình hình của trang điện thoại (nhập PIN) hoặc ikeTerm › Agents › Task  ·  từ chối {code}`. English: `Approve: the Overview tab of the phone page (PIN) or ikeTerm › Agents › Task  ·  reject {code}`. The page is named only when the pointer would name it, and for a run only when `refuse_unattended` would let a phone approve it; otherwise the line is `Duyệt: ikeTerm › Agents › Task  ·  từ chối {code}` (`Approve: ikeTerm › Agents › Task  ·  reject {code}`), so it never contradicts the unfenced warning above it. The "Duyệt" button is removed; the "Từ chối" button is kept and the Gateway with it (decision 3). The card still fits in 2000 characters before a code is made (unchanged); a card with no code says to decide in the app (unchanged). The model's system prompt tells it that it cannot approve or stop anything and that only the user can, by the means above; it never says a proposal was approved or a run stopped unless the host's report said so.

**Codes already issued.** On upgrade nothing is deleted or rejected. Every proposal that waits keeps waiting and can be decided in the app or on the phone page. A code on an old card, typed after `duyệt`, gets the pointer; typed after `từ chối`, rejects. An old card's "Duyệt" button, if tapped, answers the pointer. A proposal that waited with the old card text keeps that text in Discord (the host cannot edit it); the pointer corrects it.

**Rate limits.** The host answers at most 10 chat commands (approval pointers, rejects and stops together, typed or clicked) per minute. The 11th gets one "Nhiều lệnh quá; chờ một phút." and the rest of that minute is dropped without an answer; nothing is stopped or rejected by a dropped command. Messages that are not commands keep the five-queue rule. Only the paired id's messages count (unchanged: other authors and other channels are ignored without an answer). A stop never retries by itself.

**No secrets in messages.** A pointer, a list, a card and a stop answer hold no token, PIN, pairing code, path of the home folder, prompt text, internal id or address. The PIN is never asked for in Discord and a message that holds a PIN-like number after `duyệt` is swallowed like any approval. A stop list or answer holds no title, prompt or task text: only kind, workflow id, the repo folder's last name and the age.

**In-app bot.** Unchanged: its cards are approved with the Desktop's click, no PIN, no code.

## 4. Stories

- As an owner, I can ask the bot about my runs and have it propose work, so that a message in a chat cannot start work, even if someone else holds my phone or the chat is read by another party.
- As an owner away from the Mac, I can type `dừng` to see what runs and `dừng 2` to stop one, so that a run that goes wrong does not wait for me to reach the Desktop.
- As an owner, I decide the bot's proposals with the PIN on my phone page, so that I still approve from the phone.
- As an owner who typed `duyệt 123456` out of habit, I am told where to approve, so that nothing starts and I am not left guessing.
- As an owner reading the log, I can see which stops came from Discord, and who approved each proposal.

## 5. Acceptance criteria

Check names are Rust tests with a fake Discord unless said otherwise (`phone.rs` rig), and `phone_web.rs` tests with the raw HTTP client.

Approval in chat
- AC1: for a waiting Discord proposal, each of `duyệt <code>`, `Duyệt <code>`, `duyet <code>`, `approve <code>`, `duyệt <code> nhé` and `duyệt` alone makes no Task and no run, leaves the proposal `pending`, and the bot's answer is the pointer. The model is not called and the text is not in the conversation history. Check: Rust test over each form, counting Tasks, runs and model calls.
- AC2: the pointer names "tab Tình hình của trang điện thoại" only when the page is on, has a PIN and is not locked, otherwise only the app and "Trang điện thoại đang tắt", "chưa đặt PIN" or "đang khóa duyệt". It holds no link, no address, no digit run of 4 or more, no proposal text. Check: Rust test, page on and off, PIN set and not, locked.
- AC3: a code that is unknown, expired or of a decided proposal, typed after `duyệt`, answers the pointer (no hint whether the code exists). Check: Rust test.
- AC4: a Discord button click with `custom_id` `ikt:a:<code>` (an old card) answers the pointer and decides nothing; with `ikt:r:<code>` it rejects. A stranger's click, or one in another channel, does nothing, as today. Check: the fake Gateway tests of `phone_gateway.rs`.
- AC5: a new card has no "Duyệt" button and has one "Từ chối" button (`custom_id` `ikt:r:<code>`), and its text holds the line of section 3 in Vietnamese and in English, with the code only after `từ chối`; with the page off, and for a run on a host where `refuse_unattended` refuses a phone, the line names only the app. A card that does not fit has no code and says to decide in the app. Check: Rust test on `card` and on the message sent.
- AC6: a spoken `duyệt <code>` does nothing and gets the pointer; a spoken `từ chối <code>` and a spoken `dừng` do nothing and get "Lệnh từ chối và dừng phải gõ, không nói được.". Check: the voice test pattern of `phone.rs`.

Rejecting
- AC7: `từ chối <code>` and `reject <code>` reject a waiting proposal, write `phone.decided` with state `rejected` and `by` `discord`, and the chat answers "Đã từ chối.". Behaviour as today. Check: the existing test, kept.

Stop
- AC8: `dừng` lists running runs and running Tasks outside any run, numbered, at most 10, newest first, each line only kind, workflow id (a run), the repo folder's last name and the age; no title (a title holding `ghp_` + 36 characters does not appear), no id, full path or prompt; a step Task, a run's own Task and a Task that is `new` (made, never run) are not listed; with nothing running it answers "Không có gì đang chạy.". Check: Rust test with two runs, one step Task (not listed), one lone running Task and one `new` Task (not listed).
- AC9: `dừng 1` after a list cancels exactly that item: a run goes to `cancelled` with its running steps cancelled, a Task goes to `cancelled`; the answer says the stop was asked for and that commits, pushes and files are not undone. Check: Rust test on a fake runtime.
- AC10: numbers do not move: after the list, one run ends and another starts; `dừng 2` still stops the item that was number 2 (ended: "đã kết thúc rồi", nothing else cancelled). A second `dừng` inside the window shows the remaining items under their first numbers and the new run under the next unused number (never a number given before). Check: Rust test.
- AC11: a number never given, a token that is not a number, a window older than 10 minutes since the last list, or no window (host restarted, paired again, revoked) answers "Danh sách đã cũ; gõ dừng để xem lại." and cancels nothing. Check: Rust test with a clock override or a short TTL.
- AC12: stopping a run with a pending stage gate rejects that gate with `decided_by` `host`, as `wfrun_cancel` does today, pushes nothing (a push gate included, bare origin with no new branch), and no gate is approved. Stopping a run whose push gate is approved and pushing: the answer still carries the "không bị hoàn tác" line; the test records what the push thread does (not checked today, section 2). Check: Rust test with a bare origin.
- AC13: a stop works on a host the unattended rule refuses (`allow_unfenced` off, sandbox off), and on a host with no phone page. Check: Rust test.
- AC14: a worktree and its branch exist after a stop and the host deletes none. Check: Rust test on the run's folder.
- AC15: `dừng cả đám`, `stop the build` (two or more tokens after the word) go to the model as chat; the model's reply cannot stop anything; a button click and the phone page's chat never stop. Check: Rust test.
- AC30 (review M2): `dừng 1` stops in NFC (`d` U+1EEB `ng`), in NFD (`d u` U+031B U+0300 `ng`, and U+0300 before U+031B) and in the mixed form (U+01B0 U+0300), and as `stop 1`; `dung` alone lists; `dừng lại` lists; `dung 1`, `Dung 1`, an NFD `dùng 1` (`u` U+0300, no horn), `dựng 1`, `dứng 1` and `dưng 1` never stop: they go to the model and nothing is cancelled. Check: Rust test.
- AC16 (log): each stop writes `phone.stopped` with `kind`, `id`, `by` `discord`, `result`; no name, prompt, code or Discord id; a stale list writes `phone.stop_refused` with `reason` `stale`; the first dropped command of a minute writes `phone.limited`. Check: Rust test reading the event log.
- AC17 (rate limit): 11 commands inside a minute (typed or clicked): the first 10 are answered, the 11th gets one notice, later ones get none, and none of the dropped ones stops or rejects anything; after the minute commands work again; plain chat is not counted. Check: a unit test of the limiter with given instants, and a Rust test with the rig for the 11th.

Deciding where it is allowed
- AC18: the phone page's overview lists a waiting Discord proposal with the whole content the card showed (kind, title, folder, prompt or workflow, ticket, task, how the run starts) and `from` `discord`; `POST /v1/decide` with the right PIN approves it: a Task is made (not run), or a run starts with the phone profile; `decided_by` is `phone:<name>`; the proposal is `approved` with its result id. A proposal whose text fails `shown_as_written` (a Discord one or the device's own) is listed with `appOnly` `true`; its approval is refused with `app_only` and it stays pending; its rejection works. A Discord proposal that only was too long for a card is approvable. Check: `phone_web.rs` test; the page side in `e2e/phone-web.spec.ts` ("từ Discord" shown, an app-only one has "Từ chối" only and the note).
- AC19: the same call with a wrong PIN counts, locks at five and decides nothing; with no PIN set, a locked page, or a home-network port without the switch it is refused, as today. A device cannot decide another phone page's proposal; both devices can decide a Discord one. Check: `phone_web.rs` tests, extending `a_phone_decides_its_own_proposals_with_all_of_them_shown_and_no_other_phones`.
- AC20: a run approved on the page passes `refuse_unattended` as today (the host refuses it and the proposal stays pending when the host cannot fence). Check: the existing IKE-271 test, extended to a Discord proposal on the page.
- AC21: after a page approval the chat gets the existing report when the work ends (`xong`, `bị lỗi`, `đã bị hủy`), once, and the snapshot's `outcome` is as today. Check: the existing report tests, kept.
- AC28 (review M1): `shown_as_written` refuses every character of the list in section 3 ("Hidden characters"): each Cc but the line break, U+00AD, U+034F, U+061C, U+115F, U+1160, U+180E, U+200B to U+200F, U+2028, U+2029, U+202A to U+202E, U+2060 to U+2064, U+2066 to U+206F, U+3164, U+FE00 to U+FE0F, U+FEFF, U+FFA0, U+E0000 to U+E007F, U+E0100 to U+E01EF, and a backtick. A line break in title, ticket, workflow or cwd fails `proposal_shown_as_written` too. A Discord proposal that fails it gets no code, and on the page any proposal that fails it is `appOnly`; a Discord proposal that is only too long for a card is not `appOnly`. Check: Rust unit test over each character and range ends; `phone_web.rs` tests with a phone page's own proposal and with a long Discord one.
- AC29 (review m2): the overview carries `profileRev`; an approval of a proposal sent with an older `profileRev` (the profile was saved in between), or with none, is refused 409 `profile_changed`, makes nothing and leaves the proposal pending; with the current one it passes; a rejection needs none. Check: `phone_web.rs` test.
- AC22: the Desktop's decision of a Discord proposal in Agents › Task is unchanged. Check: e2e `a proposal of the phone bot or of a phone of the phone page is in the queue as theirs, not as an API token's`, kept.
- AC23: the in-app bot's cards approve with the click as today. Check: the existing e2e of `docs/p7-bot-spec.md` section 6, kept.

Old codes and upgrade
- AC24: a database that holds a waiting Discord proposal with a code, from 0.0.17, opens with the proposal still `pending`; `duyệt <code>` answers the pointer; `từ chối <code>` rejects; the page lists it and approves it. No host store step is needed. Check: Rust test on a store fixture of that shape.

Texts
- AC25: Settings › Phone bot says in Vietnamese (`tr(...)`, English in `src/lib/en.ts`) that Discord cannot approve, that approval is the PIN on the phone page or in the app, that `dừng` stops work, and that `từ chối` rejects; the sentence "Đề xuất có nút Duyệt và Từ chối ... gõ mã" and "Mã duyệt vẫn phải gõ" are gone. Check: e2e in the Settings › Integrations spec; `npx tsc --noEmit`.
- AC26: wording follows `CLAUDE.md`: no competitor name or label; every host message in the app language through `tr`. Check: code review.
- AC27 (manual, a real Discord account): a real DM shows the new card, `duyệt <code>` gets the pointer, the Reject button rejects, `dừng` lists, `dừng 1` stops a real run that uses `--model claude-haiku-5-5`, and a PIN approval on the phone page makes the Task. Not checked by any test. For the phase QA round.

## 6. What an existing user sees differently (0.0.17 and earlier)

- A card no longer says `duyệt <mã>`: it says to approve on the phone page or in the app, and keeps `từ chối <mã>`.
- The "Duyệt" button is gone; "Từ chối" stays.
- Typing `duyệt <mã>` no longer makes a Task or starts a run: the bot points to the phone page or the app. This is the main change.
- Proposals made by the Discord bot appear on the phone page, marked "từ Discord", where the PIN approves them. They did not before; the user could only approve them in the app or in the chat. One that holds a hidden character, or a line break in a one-line field, is approved in the app only; one that was only too long for a card is approved on the page too.
- New words `dừng` and `dừng <số>` (with its marks) list and stop running work. The list shows kind, workflow, repo folder and age, never a title.
- A proposal with a hidden character can only be rejected on the phone page, also the page's own. An approval on the page is refused when the run profile changed since the page loaded.
- A limit of 10 chat commands a minute.
- A card sent before the upgrade still shows its old text in Discord; its approve code and button now answer the pointer.
- Settings › Phone bot text changes (two paragraphs).
- Unchanged: pairing, voice messages, reports of finished work, the in-app bot, the phone profile (read-only by default), the Reject by code.

## 7. Out of scope

- Telegram (decision D10) and Microsoft Teams.
- Approving or rejecting a gate from chat (a gate stays the Desktop's and the phone page's with PIN, as H2b says); a push gate approved from chat.
- Stopping from the phone page (the plan puts Stop for bots in V7; the page is not asked for it here).
- A "stop everything" word, a stop by name or id, resuming a stopped run, deleting a stopped run's worktree or branch.
- Stopping a Terminal tab or a session the user typed in.
- Changing the PIN rules, the five-wrong lock, the home-network switch or the phone profile.
- A durable audit record of stops and approvals (D11 and the V0 audit table); the event log keeps its 30 days.
- Changing the expiry of a waiting proposal (30 minutes for a coded one, as today).
- Editing a card already sent to Discord.
- Docs to update after the build, the EM's by `docs-sync`: `docs/p7-phone-bot-spec.md` (sections 6 and C4), `docs/frd/12-api.md` (FR-P6), `docs/design/acs.js` PB-3 and new PB-5 to PB-7, `HANDOFF.md`, the H3 line of `docs/product-goal-v3-plan.md`.

## 8. Decisions (PM, 2026-12-10)

1. The pointer is words only: it names "tab Tình hình" of the phone page or the app. No link and no address travels through Discord (option a).
2. A bare `dừng` lists the running runs and Tasks, numbered; `dừng <số>` stops that one. No stop-all word (option a).
3. The Gateway stays, with one button, "Từ chối". The "Duyệt" button is removed (option a).
4. `dừng` may stop every running run and every running Task outside a run on this host, whoever started it. Only the paired Discord account can type it (option a).

Security design review, 2026-12-10 (folded in; decision 4 is unchanged):

- B1: the stop list sends no title: kind, workflow id, repo folder name and age only.
- M1: any proposal that fails the extended `shown_as_written` is reject-only on the phone page, whoever filed it.
- M2: a numbered stop needs `dừng` with the horn mark, or `stop`; `dung` only lists.
- m1: inside the stop window a number stays with its id and is never reused.
- m2: a page approval carries the profile revision it was shown and is refused when the profile changed.

The questions as they were asked, kept for the record:

1. **What the pointer says about the phone page.** (a) Words only: "trang điện thoại, tab Tình hình" (recommended: a LAN or tailnet address would travel through Discord's servers, and a link in a chat is what an attacker would send; the page needs the phone's own token anyway). (b) A link to the page. (c) A link only when the page is on the Tailscale HTTPS address.
2. **What a bare `dừng` does.** (a) Lists what runs, numbered; `dừng <số>` stops one (recommended: two steps, no wrong stop, no long ids to type on a phone). (b) Stops everything that runs at once (fast, but one word can kill unrelated runs). (c) `dừng` lists and `dừng hết` also stops all.
3. **The Gateway and the Reject button.** (a) Keep the Gateway with one button, "Từ chối" (recommended: reject is allowed and the audited crate is in place). (b) Remove all buttons and the Gateway thread (less code and no Identify-limit risk, but a shipped feature goes). (c) Keep both buttons and make "Duyệt" answer the pointer (not recommended: a button that does nothing).
4. **Which runs and Tasks `dừng` may stop.** (a) Any run and any Task outside a run on this host (recommended: the owner's own machine, stopping is the safe direction, the main use is stopping what was started at the Desktop). (b) Only those the phone or Discord started.

## 9. Design (architect, 2026-12-10)

### 9.1 Choices weighed

- **Which proposals are reject-only on the page.** (a) Chosen after review M1: any proposal whose body fails the extended `shown_as_written`, whoever filed it, checked from the body on each overview and each decision (no store read). (b) The first draft: a Discord proposal that got no code. It left the page's own proposals open to a direction override and made a merely long Discord proposal app-only for no reason.
- **What binds a page approval.** (a) Chosen after review m2: the proposal id (its body never changes, `store.rs:1746`) and a revision of the run profile, a SHA-256 of the effective profile's JSON. (b) A hash of the shown text: the body cannot change, so it binds nothing more than the id.
- **Where the stop window lives.** (a) Chosen: memory of the bot (`Phone`), 10 minutes from the last list, dropped on restart, pairing and revoke. (b) A store table: survives a restart, but a number from before a restart is exactly the stale case to refuse. No store step.
- **How the stop list names an item.** (a) Chosen after review B1: kind, workflow id, the repo folder's last name, age. (b) The title, cut: readable, but a title can hold a pasted secret and no filter runs on what leaves for Discord.
- **The command limit.** (a) Chosen: one fixed window of 60 seconds, 10 commands, clicks included, in memory. (b) A sliding log of instants: more exact at the window edge, more code, no gain for a single paired account.

### 9.2 Host changes (src-tauri)

`phone_ops.rs`
- `command_of` returns `Option<Command>`: `enum Command { Approve, Reject(Option<String>), Stop(Option<String>) }`. Approve keeps today's forms (the word alone, the word and one token, a digit code followed by words); its token is dropped, never looked up. Reject as today. `Stop(Option<String>)` for `dừng` (horn and grave) or `stop`, alone or with exactly one token (a token that is not a number lists, as in `dừng lại`); `List` for `dung` alone (`dung` with any token is `None`); `dưng`, `dựng`, `dứng`, `dửng`, `dững` are `None`. The test runs on the raw text, before `fold` (which drops U+031B and the tone): lower-case, then the first word matches when it is `d`, then the vowel as U+1EEB or as `u`/U+01B0 followed by a set of combining marks that is exactly {U+031B, U+0300} (U+031B may be absent after U+01B0), in either order, then `ng`; the enum is `enum Command { Approve, Reject(Option<String>), Stop(Option<String>), List }`.
- `shown_as_written` refuses the full list of section 3 ("Hidden characters"). New `pub(super) fn proposal_shown_as_written(body: &Value) -> bool`: every string value of the body passes `shown_as_written`, and `title`, `ticket`, `workflow` and `cwd` hold no line break. `phone_propose_noted` uses it for the code in place of today's `texts()`/`one_line()` checks (the length check stays separate), and T2 uses it for `appOnly`: one rule for both.
- `phone_decide_request(&self, r: &ApiRequest, approve: bool, by: &str, shown_rev: Option<&str>)`: on approve, read the profile once at the top; refuse with "Hồ sơ chạy đã đổi; xem lại đề xuất." / "The run profile changed; look at the proposal again." unless `shown_rev == Some(phone_profile_rev(&profile))` (T2's function), and refuse when `!proposal_shown_as_written(&r.body)`; both before the `pending` to `approved` move, and that same profile is the one used. A rejection ignores `shown_rev`. Both Discord paths (`phone.rs:669` typed, `phone.rs:763` clicked) reach it only with `approve` false.
- `phone_decide` is replaced by `pub(super) fn phone_command(&self, message: &str) -> Option<Option<String>>`: `None` when the message is no command (it goes to the queue), `Some(None)` when it is swallowed without an answer (dropped by the limit), `Some(Some(text))` with the answer. Approve: the pointer. Reject: today's path (`phone_proposal_by_code`, `phone_decide_request(.., false, "discord", None)`). Stop and List: 9.3.
- `pub(super) fn phone_click(&self, approve: bool, code: &str) -> Option<String>`: same limit; approve gives the pointer, reject gives today's rejection. It never reaches Stop.
- `card` takes where approval is possible (`page: bool`) and writes the line of section 3. `phone_propose_noted` works it out once per call: `phone_web_can_approve().is_ok()` and, for a run, `unattended_refusal(.., "phone:")` is `None`.
- The pointer text, one function, from `phone_web_can_approve()`:
  - `Ok`: "Chat không duyệt được. Duyệt bằng PIN ở tab Tình hình của trang điện thoại, hoặc trong ikeTerm › Agents › Task." / "Chat cannot approve. Approve with the PIN in the Overview tab of the phone page, or in ikeTerm › Agents › Task."
  - `off`, `no_pin`, `locked`: "Chat không duyệt được. Trang điện thoại đang tắt | chưa đặt PIN | đang khóa duyệt: duyệt trong ikeTerm › Agents › Task." / "Chat cannot approve. The phone page is off | has no PIN | is locked: approve in ikeTerm › Agents › Task."

`phone.rs`
- `phone_tick` calls `phone_command(&m.content)` where it called `phone_decide`; only there, after the paired-author check. The click closure calls `phone_click`. The voice path: `Command::Approve` answers the pointer; `Reject` and `Stop` answer "Lệnh từ chối và dừng phải gõ, không nói được." / "Reject and stop are typed, never spoken.".
- `Phone` gains `stops: Mutex<Option<StopWindow>>` and `limit: Mutex<Window>`. `phone_revoke` and a successful pairing set `stops` to `None`.
- `send_said` sends one button, `ikt:r:<code>`, label "Từ chối" / "Reject".
- `SYSTEM` (shared with the phone page's chat through `phone_world`): the model cannot approve or stop anything; only the user can, approving with the PIN on the phone page or in the app, and, in the Discord chat only, stopping by typing `dừng`; never say a proposal was approved or a run stopped unless the snapshot says so.

`phone_gateway.rs`: no change to parsing (`ikt:a:` stays readable for old cards); its tests change (AC4).

`phone_web.rs`
- `pub(super) fn phone_web_can_approve(&self) -> Result<(), &'static str>`: `Err("off")` when the page is not listening (`phone_web.run` is `None`), else `phone_web_cannot_decide(pin, None)` mapped (`no_pin`, `locked`). The home-network switch is not part of it: the pointer cannot know which port the phone uses.
- `pub(super) fn phone_profile_rev(p: &PhoneProfile) -> String`: SHA-256 hex, with the file's `sha256_hex`, of `serde_json::to_string(&(&p.dirs, &p.start))` of the effective profile (`phone_profile()`). Only the folders and how a run starts count; a voice setting change does not refuse an approval.
- Overview: top-level `"profileRev"`; proposals with `token_id` equal to `phone-web:<device>` or `phone-bot`; each gains `"from": "phone" | "discord"`, and `"appOnly": true` when `!proposal_shown_as_written(&r.body)`, whoever filed it.
- `/v1/decide`, kind `proposal`, body gains `profileRev` (string, needed for an approval): the owner filter takes both owners; an approval of an `appOnly` proposal returns 403 `{ "error": "this proposal is approved in ikeTerm only", "code": "app_only" }`; one with a missing or old `profileRev` returns 409 `{ "error": "the run profile changed", "code": "profile_changed" }`; both checked before `phone_decide_request`, which checks again (passing `Some(profileRev)`). Nothing changes on a refusal; a rejection goes through without either.

`src-tauri/phone-web/app.js`: keeps `profileRev` of the last overview and sends it with an approval; a proposal with `from === "discord"` has " · từ Discord" after its sub-line; with `appOnly` it passes `{ noApprove: "Đề xuất này chỉ duyệt trong ikeTerm (Agents › Task)." }` to `decidable`; `CANNOT.app_only` is that sentence; `CANNOT.profile_changed` is "Hồ sơ chạy đã đổi; xem lại đề xuất.", and the overview reloads after it.

No `store.rs` change.

### 9.3 Stop

- `struct StopWindow { last: Instant, next: u32, items: Vec<StopItem> }`, `struct StopItem { n: u32, kind: StopKind /* Run | Task */, id: String, line: String }`. `STOP_TTL` is 10 minutes from `last` (shorter under `#[cfg(test)]`).
- List (`dừng`, `stop` or `dung` alone): drop the window when older than `STOP_TTL`. Collect `wfrun_list` with state `running`, and `store.task_list(Some(TaskObserved::Running), ..)` filtered to `run.is_none()` and to ids that are no listed run's `task_id` (a run's own Task never gets an Execution today, so this only guards a later change); newest first by `created_at`, first 10. An id already in the window keeps its `n`; a new one gets `next` and `next` grows. Set `last` to now. Send the items running now, by `n`.
- `line`, made once when the number is given: `Quy trình {workflow_id} · {folder} · {age}` or `Task · {folder} · {age}` (English `Run` / `Task`), where `folder` is the last component of the cwd (the run's own Task's cwd for a run), `age` is minutes under an hour, else hours, else days ("12 phút", "3 giờ", "2 ngày"). Line breaks, control characters and backticks are removed from `workflow_id` and `folder`, each cut at 40 characters. Nothing else of the run or Task goes in.
- `dừng <n>` or `stop <n>`: `n` must be an `n` of the live window, else the stale answer and `phone.stop_refused`. A run: `wfrun_cancel(id)`; `Exists` means ended. A Task: when its `observed` is no longer `running`, ended; else `cancel_task(id)`. The answer and `phone.stopped` follow section 3. The item stays in the window (a second `dừng 1` answers "đã kết thúc rồi" once the stop landed).
- No `refuse_unattended`, no PIN, no gate decided except by `wfrun_cancel` itself.

### 9.4 Limit

`struct Window { start: Instant, count: u32, told: bool }` and a pure `fn take(w: &mut Window, now: Instant) -> Take` with `Take::{Go, Notice, Drop}`: a new window when `now - start >= 60 s`; `Go` while `count < 10`; the first refusal of a window is `Notice` (writes `phone.limited`), later ones `Drop`. The limiter is taken at the top of `phone_command` (only once `command_of` says it is a command) and of `phone_click`.

### 9.5 Settings text (frontend and QA code against these words)

- `Phone.tsx:148`, Vietnamese: "Nhắn bot từ điện thoại trong tin nhắn riêng Discord; bot trả lời bằng chữ, kể cả khi cửa sổ ikeTerm đã đóng. Mọi tin nhắn và câu trả lời đi qua máy chủ của Discord. Chỉ chạy khi máy này bật và có mạng. Chat không duyệt được việc: đề xuất của bot được duyệt bằng PIN ở tab Tình hình của trang điện thoại, hoặc trong ikeTerm (Agents › Task). Gõ từ chối kèm mã, hoặc bấm nút Từ chối, để bỏ một đề xuất; gõ dừng để xem việc đang chạy, rồi dừng 1 (có dấu) để dừng việc số 1. Nút Từ chối không chạy nếu ứng dụng của bot có đặt Interactions Endpoint URL trong Discord Developer Portal; khi đó gõ mã."
- English: "Message the bot from your phone in a Discord DM; it answers in words, even when the ikeTerm window is closed. Every message and answer passes through Discord's servers. It runs only while this machine is on and online. The chat cannot approve work: the bot's proposals are approved with the PIN in the Overview tab of the phone page, or in ikeTerm (Agents › Task). Type reject and the code, or press Reject, to drop a proposal; type stop to see what runs, then stop 1 to stop item 1. The Reject button does not work if the bot's application has an Interactions Endpoint URL set in the Discord Developer Portal; type the code then."
- `Phone.tsx:280`: the last sentence "Mã duyệt vẫn phải gõ, nói không duyệt được." becomes "Từ chối và dừng phải gõ, nói không được." / "Reject and stop are typed, never spoken."

### 9.6 Platforms

No OS branch is added. The list, the limit and the pointer use `Instant` and pure string work. Stopping goes through `wfrun_cancel` and `cancel_task`, whose process ending is the runtime's existing path on each OS. The page change is plain DOM. CI's three builds cover it; nothing here needs a Windows or Linux path of its own.

### 9.7 Security (for `security-reviewer`)

- Who can stop: only a typed message of the paired account in the paired DM (`phone_tick`'s author check); never a click, a spoken message, the model, the phone page's chat or another channel. A stop starts nothing and decides no gate but the pending ones `wfrun_cancel` rejects as `host`.
- Replay of an old code: an approve code is never looked up, so an old card's code or button cannot approve anything; a reject code still works on a waiting proposal, which only removes it.
- Guessing a reject code: 10 commands a minute; one paired account.
- No address or secret in a message: the pointer and the card name places in words; the stop list carries kind, workflow id, folder name and age, never a title, prompt or id (review B1).
- Page: a Discord proposal is decided only with the PIN, under today's lock and home-network rules; any proposal with a hidden character only rejected (M1); an approval is bound to the proposal id and the profile revision the page showed (m2).
- Typo stops: `dung 2` (no horn, how "đúng 2" is typed without marks) never stops (M2); numbers never move or get reused inside the window (m1).
- Known limits: a push already approved and in flight finishes after a stop (section 2); a bare `dung` (or "đúng" typed without marks, as a one-word answer) is swallowed and answered with the list, which stops nothing. A click is acknowledged (its buttons removed) before the limiter runs, so a dropped reject click leaves a card with no button; the typed code still rejects. A Task that is `new` (made, never run, or a Plan step waiting for its turn) is not listed: it is not running, and a Plan is stopped in the app.

## 10. Task split

| # | Owner | Files | Covers | Tier | Security |
| - | ----- | ----- | ------ | ---- | -------- |
| T1 | rust-engineer | `src-tauri/src/host/tasks/phone_ops.rs`, `phone.rs`, `phone_gateway.rs` (tests) | AC1-AC17, AC20 and AC21 (`phone.rs` tests), AC24 (chat side), AC26, AC28 (the check), AC30; the stop window, the reject-only Discord paths, `proposal_shown_as_written`, the `shown_rev` check in `phone_decide_request` | critical | yes |
| T2 | rust-engineer (second instance) | `src-tauri/src/host/tasks/phone_web.rs`, `src-tauri/phone-web/app.js` | AC18, AC19, AC20 (page), AC24 (page side), AC28 (page), AC29; owns `phone_profile_rev` and `phone_web_can_approve` | critical | yes |
| T3 | frontend-engineer | `src/components/settings/integrations/Phone.tsx`, `src/lib/en.ts` | AC25 (text of 9.5) | standard | no |
| T4 | qa-engineer | `e2e/app.spec.ts` (Settings test), `e2e/phone-web.spec.ts` | AC18, AC19, AC28 and AC29 page side ("từ Discord"; a page's own proposal with a hidden character has "Từ chối" only; the overview's `profileRev` is sent with an approval; `profile_changed` shows its sentence and reloads), AC22, AC23, AC25 | standard | no |
| T5 | EM, last | `docs/p7-phone-bot-spec.md`, `docs/p7-phone-web-spec.md`, `docs/monitor-host-spec.md`, `docs/monitor.html`, `docs/agents-view.html`, `docs/qa-p9-manual.html`, then `docs/frd/12-api.md` (FR-P6) and the frames `docs/design/frames/api.bot.*.html` regenerated by `docs-sync`, `docs/design/acs.js` PB-3 and new PB-5 to PB-7, `HANDOFF.md`, the H3 line of `docs/product-goal-v3-plan.md` | docs | standard | no |

- T1: the `phone.rs` tests that approve by a typed code or an `ikt:a` click (the report tests of AC21, the IKE-271 test of AC20, the profile and "made once" tests) approve through `phone_decide_request(.., true, "phone:test", Some(&rev))` instead, and their `decided_by` expectations follow; the test at `phone.rs:1198` is one of them. The typed and clicked forms are asserted to give the pointer (AC1, AC4). `code_of` reads the code after `từ chối` / `reject`.
- T2: the `phone_web.rs` test at `:1187` reads the old card's last line; it reads the new one. The existing page approval tests send `profileRev`.
- T1 and T2 start together and compile together: T1 calls T2's `phone_web_can_approve` and `phone_profile_rev`; T2 calls T1's `proposal_shown_as_written` and the new `phone_decide_request` signature. Run `cargo test` once both land. T3 and T4 start with them from 9.2 and 9.5. T5 waits for the build.
- AC27 is manual, in the phase QA round. The in-app bot (`src/`, `docs/p7-bot-spec.md`) does not change, so `BOT-*` in `acs.js` needs no edit.

### 10.1 Wire, test names and doc rows (so nothing is unowned)

- **Host commands and `host_proto`:** none new, none changed. No `server.rs` dispatch change, no cap, no Tauri command, no TypeScript mirror type. `phone_decide` is internal to the host and becomes `phone_command` and `phone_click`.
- **Phone page HTTP (T2):** `GET /v1/overview` gains top-level `profileRev: string`; its proposals gain `from: "phone" | "discord"` and, when the body fails `proposal_shown_as_written`, `appOnly: true`. `POST /v1/decide` body gains `profileRev` (needed for a proposal approval), and the refusals 403 `code: "app_only"` and 409 `code: "profile_changed"`. No new path.
- **Event names (T1):** `phone.stopped`, `phone.stop_refused`, `phone.limited`. No other file lists event names.
- **Test names, fixed so the docs can name them:**
  - T1 renames `a_proposal_is_a_card_with_a_code_and_the_code_makes_the_task_once` to `a_typed_approval_makes_nothing_and_points_to_the_pin` (AC1-AC3). It adds `a_card_names_where_to_approve_and_has_one_reject_button` (AC5), `stop_lists_what_runs_and_stops_the_numbered_one` (AC8-AC10, AC16; asserts no title), `a_stale_stop_list_stops_nothing` (AC11), `only_dung_with_the_horn_stops` (AC30), `hidden_characters_are_not_shown_as_written` (AC28), and `chat_commands_are_limited_to_ten_a_minute` (AC17).
  - T2 keeps `a_phone_decides_its_own_proposals_with_all_of_them_shown_and_no_other_phones`, extended for AC19. It adds `a_discord_proposal_is_approved_on_the_page_with_the_pin` (AC18), `a_proposal_with_a_hidden_character_is_only_rejected_on_the_page` (AC18, AC28) and `an_approval_shown_an_old_profile_is_refused` (AC29).
- **Doc rows (T5, EM), with the names above:**
  - `docs/design/acs.js` PB-3 is rewritten: "Chat never approves: `duyệt <mã>` and the old Duyệt button get a pointer to the PIN on the phone page or the app; `từ chối <mã>` and the Từ chối button still reject". Its test is the renamed one.
  - New PB-5: "`dừng` lists running runs and Tasks by kind, workflow, folder and age (no title), with numbers that never move; `dừng <số>` with its marks stops that one, `dung <số>` never". Tests: `stop_lists_what_runs_and_stops_the_numbered_one`, `a_stale_stop_list_stops_nothing`, `only_dung_with_the_horn_stops`.
  - New PB-6: "10 chat commands a minute". Test: `chat_commands_are_limited_to_ten_a_minute`.
  - New PB-7: "a Discord proposal is approved with the PIN on the phone page, bound to the profile shown; one with a hidden character, from any source, only in the app". Tests: the three new T2 tests and `hidden_characters_are_not_shown_as_written`.
  - PB-1, PB-2 and PB-4 are unchanged. MH-3 is unchanged: the queue and the Desktop approval stay. V21-M8 is unchanged: still partial.
  - `docs/frd/12-api.md` (hand-written, no generated markers):
    - Line 3 and line 17: "duyệt bằng mã hay nút" becomes "từ chối bằng mã hay nút, dừng việc đang chạy; duyệt bằng PIN trên trang điện thoại hoặc trong app".
    - Line 31, the term **Mã duyệt**: rename it **Mã đề xuất**, which only rejects.
    - FR-P6: add a bullet for `dừng` and the limit. The AC at line 85 becomes "Tin duyệt trong chat không tạo gì, chỉ trả lời nơi duyệt" with the renamed test. Add the AC rows of PB-5 and PB-6.
    - FR-P7: add "Trang liệt kê và duyệt cả đề xuất của bot Discord; đề xuất có ký tự ẩn chỉ từ chối được; lần duyệt gắn với hồ sơ chạy đã hiện", with the T2 tests.
  - Then regenerate with `node --experimental-strip-types scripts/design.mjs` for `flows.js`, `manifest.js` and the frames `api.bot.*` and `api.requests.phone`.
  - `docs/p7-phone-bot-spec.md`: these sentences change. Line 7: approval on the phone page. Line 18: "C2 duyệt bằng mã gõ". Line 50: "Duyệt là mã". Line 52: the card's last line. Line 53: approve words swallowed and answered with the pointer. Line 63, line 124 and line 168: one button. Line 125: the spoken answer. Line 126: `phone_click`. Lines 135, 137 and 155: one button, the click rejects. Line 166: C2. Line 87: `phone_decide` renamed. Each changed sentence links to this spec.
- Checks: `cargo test --manifest-path src-tauri/Cargo.toml --lib phone`; clippy `--all-targets` and the host binary build; `npx tsc --noEmit`; `npx playwright test e2e/phone-web.spec.ts --workers=1`; `npx playwright test e2e/app.spec.ts -g "Bot điện thoại" --workers=1`; prettier through `rtk proxy` on the two `src/` files and `app.js`.
