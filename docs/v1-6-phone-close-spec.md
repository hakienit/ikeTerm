# V1-6: a paired phone closes a Việc (IKE-315)

Spec of 2026-12-13, step V1-6 of `docs/v1-work-item-spec.md` (row V1-6 at `:68`, paragraph V1-6 at `:85`, order at `:97` and `:99`, test ownership at `:106-110`; parent ticket IKE-287). It builds on V1-1 (`Tasks::item_close_by`, G4, G5, G6, `tasks/items.rs:405-414`; V1-1 built it with its refusal tests and left the phone caller to this step), on V1-2 (the audit row in the status transaction), on V0-4 (`docs/v0-4-state-machines-spec.md`: A6 at `:264`, risk 7.4 at `:343-353`, D-V04-2, D-V04-7, D-V04-8, D-V04-9 at `:430-440`, AC19, AC20, AC23 at `:413-419`) and on the phone page of Phase 7 (`docs/p7-phone-web-spec.md` sections 5 and 11, the PIN and its order of checks at `:171-177`).

**This is a host step with a small page change.** No file under `src/` (the Desktop) changes. No new Desktop cap, no new `Command`, no store step, `PROTO` stays 1 (AC25). The parent's "may change" list for this step (`v1-work-item-spec.md:85`) names `phone_web.rs` and the phone page's list of Việc. The build also needs two small edits the parent did not list, both in `host/tasks/items.rs`: the phone decider constructor and the scan test that pins the callers of `item_close_by` (section 3.7, AC9). Security review is required before merge (`:85`).

**Nothing was compiled or run.** Every `file:line` below was read in this session unless a line says otherwise. What I could not verify is in section 11.

**Users.** The owner, away from the Desktop, at a phone paired with this machine's host; the owner at the Desktop, who sees the result at the next board read; the engineer of V1-7, whose phone action shares this page; the security reviewer; an owner whose phone page was installed before the update.

## 1. Goal

The owner, away from the Desktop, opens the paired phone page, sees the Việc that are being worked on (Đang làm) or waiting for review (Chờ duyệt) and closes one (Xong) with the PIN, and sees the Việc not yet given (Chưa giao) as a read-only list with no button (PM, Q12 = b, section 8), so that finished work is closed without the Desktop. Plan words: "A paired phone closes a Việc (`POST /v1/decide`, `kind: "item"`)" (`v1-work-item-spec.md:68`); story "I close a Việc from my paired phone with my PIN, so that finished work is closed when I am away" (`:39`). The phone does only this one thing to a Việc: it cannot cancel, reopen, move, edit, give or stop a run (D-V04-7). The close is bound to the status and revision the page showed (V0-4 risk 7.4, "Replay"), is recorded with the device id, and never counts as an approval of anything later (D-V04-8). Why now: V1-1 and V1-2 are built; V1-7's phone action shares this page and must wait for it (`:97`).

## 2. Today (facts settled from the code)

### 2.1 The page and where its data comes from

- **The page is static files, not HTML inside the Rust.** `src-tauri/phone-web/{index.html, app.js, app.css, sw.js, manifest.webmanifest, icon-192.png}` are embedded with `include_bytes!` (`phone_web.rs:56-64`) and served with `Content-Security-Policy: default-src 'self'` (`:54`). So the host and its page are one binary: a page is always served by a host of the same build. The only way to see another pairing is a copy the service worker kept: it fetches the network first and falls back to the kept copy only when the host is off or answers an error (`sw.js:25-47`).
- **The page's one data call is `GET /v1/overview`** (`phone_web.rs:625-689`): `runs` (20), `tasks` (30; the page calls them "Task"), `gates` (20), `proposals`, `profileRev`, `canDecide`, `why`, `unfenced`. The page refreshes it every 10 seconds while the tab is shown and no PIN form is open (`app.js:354`). Every call except the chat poll is written to the event log as `phone.call` (`phone_web.rs:578`, `:585-587`), so each overview refresh is one log row.
- **No call of the phone returns a Việc today.** `item_board`, `item_detail`, `item_events` check `item_check(by, false)` (`tasks/item_view.rs:92`, `:103`, `:122`), which refuses a phone decider (`tasks/items.rs:213-228`); the nine `item.*` commands and the three reads are `Need::Desktop` in `roles.rs:114-127` ("reads too: they carry the user's text", `roles.rs:23-25`; the parent's rule 5, `v1-work-item-spec.md:608`). The phone page does not pass through `roles.rs` at all: it calls `Tasks` methods directly (the same comment, `phone_web.rs` routes at `:622-725`). **V1-6 is the first exception to "a Việc's text reaches only the Desktop"**; it needs a security review of its own (R1).
- **The page draws everything with `textContent`**, never as markup (`app.js:146-163`, `:167-202`). Its words are Vietnamese literals; it has no i18n table. A refusal is told by `code` (`app.js:315-323`, the `CANNOT` table at `:267-273`).
- **The page's PIN form is one form outside the refreshed lists** (`index.html:50-59`). Its heading and button words are set from `approve` (`app.js:280-281`: "Duyệt" or "Từ chối"). `ask(d)` takes a descriptor `{kind, id, approve, title, bind}`, and `bind` is spread into the body (`app.js:309`): this is how a push gate sends back what it showed (`:239`).

### 2.2 `POST /v1/decide` as built

`phone_web_decide` (`phone_web.rs:394-461`):

1. The body must be JSON with `kind` in `proposal` or `gate`, a non-empty `id` and a boolean `approve`, else **400 with no `code` and before the PIN is looked at** (`:395-399`). So a body of any other kind is refused with a 400 that counts no wrong try and needs no PIN.
2. Then, under one mutex (`:401`): the home-network refusal (403 `lan`), no PIN set (403 `no_pin`), locked at 5 wrong tries (423 `locked`) (`phone_web_cannot_decide`, `:366-376`); then the PIN compare, a wrong PIN counts for every phone and every kind together (403 `wrong_pin` with `left`, and 423 on the fifth), a right PIN sets the count back to 0 (`:409-423`). This is the order of `p7-phone-web-spec.md:171-177`.
3. Only then the kind: 404 `not_found`, 409 `decided`, 409 `profile_changed`, 403 `app_only` (`:425-457`).
4. It answers `200 {message, state}` and logs `phone.web_decided` {device, kind, id, approve} (`:459-460`).
5. **`by` is `phone:{name}`** (`:424`): the device's **name**, which the host does not keep unique (`phone_device_add` is a plain insert, `store.rs:1882-1886`; the name is 1 to 60 characters, `:595`). A gate decided by a phone stores `phone:Pixel` (test at `:1025`). Changed 2026-12-31 (IKE-317): a gate and a proposal record `phone:<device id>` too, and the name stands in the `phone.web_decided` line.

### 2.3 What V1-1 left for the phone

- `item_close_by(id, by, shown, rev)` (`tasks/items.rs:405-414`) in order: `item_check(by, true)` (the phone is allowed here only); `id_ok`; `move_kind(shown, Done)`, which is defined only for `doing` and `review` (`:90`), else `invalid_args`; `audit_signer(Class::Refused)` (`:409`), which refuses while the audit key is unusable (`audit.rs:51-60`, `Forbidden`); then, under the start lock, the decider again (`:383-386`), `item_going` ("dừng Lượt giao trước", `Exists`, `:393-395`), and the one status write (`store/items.rs:339-361`): one `UPDATE ... WHERE id AND status = from AND rev = shown AND rev < u32::MAX` and its audit row in the same transaction; zero rows is `Changed` (`Exists`, "the Việc changed; look again", `:77-79`) or `Missing` (`NotFound`). Then the event `item.moved` with `decidedBy`, `corr` = the Việc id (`:230-241`).
- `item_check` lets a phone through only when `by` is `phone:<x>`, `<x>` equals the decider's id and is a row of `phone_devices` now (`items.rs:219-226`; `store/items.rs:451-453`). `item_close_by` makes that check twice: first, and again under the start lock (`items.rs:383-386`). A device revoked between the token check and either check is refused. A revoke that lands after the second check and before the write transaction (`store/items.rs:339-361`, a separate hold of the store) is not seen: that one close passes, by a device that was paired a moment before. AC14 tests the first check.
- **No constructor for a phone decider exists** (a grep of `src-tauri/src` for `ItemDecider::phone` finds nothing; there are `from_proven_key` and the test-only `raw`, `items.rs:28-38`), so the phone cannot call the close today. The parent says "V1-6 adds `phone(device_id)`, called by the phone page only" (`v1-work-item-spec.md:370`).
- **The scan test pins the callers.** `items.rs:1554` asserts `item_close_by(` has exactly one production caller, `host/server.rs`; `:1556` asserts `ItemDecider::from_proven_key` has one. V1-6's caller makes the first assertion fail, so the test changes (AC9).
- V1-1's refusal tests at function level: `items.rs:1116-1130` (a `phone:Ann` name, an unpaired id, empty, a stranger key, and the two accepted callers).
- What a phone close writes: the Việc row `decided_by = phone:<device id>`, `decider_id = <device id>` (the type's own comment, `host_proto/item.rs:64-67`); the **audit row stores the actor as the word `phone` and the device id in `decider_id`** (`audit.rs:96-98`, `store/items.rs:12-15`, test `store/audit.rs:490-501`: "a device name is not a row's to hold"). The audit row is kind `item.moved` with `from_state`, `to_state`, `rev_before`, `rev_after` (`store/items.rs:351`).

### 2.4 Refusals and how the HTTP layer sees them

`status_of` (`tasks/api.rs:75-82`) gives `NotFound` 404, `Forbidden` 403, `InvalidArgs` and `Exists` 400, the rest 500, and **no `code`**. The page tells apart by `code` (`app.js:315-323`), and the existing refusals build their own with `refuse(status, code, message)` (`phone_web.rs:127-129`). From the close, three different causes arrive under one error code:

- `Exists` is both "the Việc changed" (`items.rs:77-79`) and "stop the run of the Lượt giao first" (`:394`).
- `Forbidden` is both "the decider is refused" (`:214`) and "the audit key is unusable" (`audit.rs:57`).
- With compare-and-set, a Việc that was closed, cancelled, reopened or edited-through-a-move since the page showed it all arrive as the same `Changed`; the host does not say which status it has now.

The spec therefore requires distinct codes (section 3.3) and leaves the way to the architect.

### 2.5 No rule reads a close yet (V0-4 AC23, V1 half)

- The extension reactions receive only workflow events: `reaction(event)` is called from `engine.rs:824`, `:1105` and `push.rs:79`; the first and third are `wfrun.gate`, and `:1105` passes the `wfrun.*` data of a run event (`:1096-1105`). Monitors have no `item.` in `monitors.rs` (grep). A grep of `src/lib/{monitor,useMonitors,chatMessages,useViec,viecPoll}.ts` for the literals `item.moved`, `item.cancelled`, `item.reopened` finds none.
- The only readers of `Done` outside `tasks/items.rs` are the start check and the link check (`store/items.rs:394`, `:472`; `tasks/items.rs:502`) and the "needs you" read, which says a closed Việc needs nothing (`store/item_view.rs:27`). None starts anything.
- So a phone close today triggers nothing. The rule side belongs to V1-8 (`:89`, `:110`); this step proves the state of today and keeps a scan that V1-8 must edit on purpose (AC22).

### 2.6 The phone chat cannot see or close a Việc

The page's chat answers with `phone_answer`, which asks Claude with `input_of(phone_snapshot, history, text)` (`phone.rs:852`). `phone_snapshot` (`phone.rs:607-626`) holds the workflows, 20 runs, 30 Tasks, pending gates and the phone's own proposals: **no Việc**. A grep of `phone.rs`, `phone_ops.rs`, `monitors.rs` and `reactions.rs` for the words of AC7 and AC22 finds none today, so those two scans hold on `main`. A test says the page chat never stops anything (`phone_web.rs:1492`). The Discord bot cannot approve (`v0-4` `:330`). No path but `/v1/decide` will reach `item_close_by` from the phone side.

### 2.7 Tests to follow

Rust: `a_phone_decides_only_with_the_pin_and_five_wrong_pins_lock_it_until_the_app_unlocks` (`phone_web.rs:982`, including 12 parallel guesses of which 4 are counted), `the_home_network_decides_only_where_the_user_allowed_it_and_a_new_address_turns_that_off` (`:1142`), `only_a_paired_phones_token_reads_and_a_revoked_one_stops_at_once` (`:1201`). Page: `e2e/phone-web.spec.ts` (Playwright with `page.route` answers for `/v1/overview` and `/v1/decide`, `:24-80`, `:246-269`). Table-dump pattern for "nothing else moved": `store/items.rs:1114-1122`.

## 3. Behaviour

### 3.1 What the page lists

- A new section on the overview tab, for the Việc a phone may close and, read-only, those not yet given. The words are the designer's, from what the app uses ("Việc", "Lượt giao"). **Care with the word "Việc":** the Discord stop list already says "việc số N" for a run or a Lượt giao (`phone_ops.rs:705-708`), and the page names the Lượt giao list "Task" (`index.html:69`). The designer picks words so the three do not collide.
- Which Việc (PM, Q12 = b): three statuses are listed. **Đang làm (`doing`) and Chờ duyệt (`review`)** are closable (`items.rs:90`: the pairs (doing, done) and (review, done) are the only ones; a fact of the host). **Chưa giao (`todo`)** is listed **read-only: no "Đóng", no other action**, because the host would refuse a close from it (`move_kind(todo, done)` is none). Not listed: Chờ xếp (`backlog`), Xong, Đã hủy.
- Each row shows: the key (`VIEC-12`), the title as text, the status word, and the state of the newest Lượt giao (Lượt giao words as the Desktop card uses, from `new | running | succeeded | failed | cancelled`, `host_proto/task.rs:31`; no Lượt giao: a "chưa có" word). Nothing else (PM, Q13 = a).
- **Order and cap (taken, D3, D11).** One list of at most 30 rows: the closable rows (Đang làm and Chờ duyệt) first, newest change first, then the Chưa giao rows, newest change first. A read-only row never pushes a closable one out of the 30. When any row of either group is left out the page says so in one line and sends the owner to ikeTerm.
- **Empty states (taken, D12).** No row at all (`items: []`): one line that says no Việc is being worked on, waiting or not yet given. Only Chưa giao rows (no closable one): the rows, and one line that says nothing is ready to close. A closable row exists but `canDecide` is false: the reason line below.
- A row shows "Đóng" only when its status is `doing` or `review` (D13: the page decides by the status word, the host stays the authority, AC15) **and** the host says this phone may decide (`canDecide`, the same flag the gates use, `:660-661`, `:684`) **and** the Việc is not going. When `canDecide` is false the rows are shown with no button, and one reason line from the page's table (`CANNOT[why]`, `app.js:267-273`) appears if the list has a row in Đang làm or Chờ duyệt (a list of Chưa giao rows only shows no reason line: nothing is offered); the PIN form never opens (`app.js:348`; p7 `:195`).
- A Việc in Đang làm or Chờ duyệt with a going lần chạy: the row is shown, with **no "Đóng"** and a line that says to stop the Lượt giao in ikeTerm first (PM, Q14 = a); the phone cannot stop a run. A Chưa giao row shows no such line (it offers nothing; its newest Lượt giao state word already says "đang chạy"). `going` is a boolean the host sends for every row, true exactly when the phone's close would answer `going` now. **For the phone (PM, D14, section 8)** that is: a lần chạy `starting` or `running` of a Lượt giao linked to the Việc, or of a step whose root is linked (`item_going`, `store/items.rs:434-447`); **or** a linked root with a workflow run in `running` (also one waiting at a stage gate, with no lần chạy going); **or** a linked root with a Plan in `approved` or `running` (also between two steps). A Plan in `proposed` does not count: it runs nothing (EM, D15). The Desktop keeps V1-1's rule (`item_going` only). It is not the card's "newest Lượt giao" rule of V1-5 2.6, which misses an older Lượt giao or a Plan step still going. How the host computes it is in 12.4. The host stays the authority anyway: a lần chạy may start between two refreshes, so a close the page offered can still be refused with the host's words (3.3).
- A failed newest Lượt giao, or a pending gate, does not block a close (G0: a Việc's status and its runs are independent). The row shows the state word so the owner sees it before the PIN.

### 3.2 Where the list comes from (what leaks)

- **The phone reads an allow-list, never a card.** `ItemCard` carries the repo's absolute path, the source (tracker, key, address), labels, assignee, the blocked reason, cost, the pull request address, `decided_by` and `decider_id` (the Desktop key's fingerprint) (`host_proto/item.rs:43-71`, `:271-279`). The board read empties the description and criteria (`store/item_view.rs:261-270`) but keeps the rest. The phone gets only: `id`, `key`, `title`, `status` (`doing`, `review` or `todo`), `rev`, `newest` (`null` or `{state}`), `going` (PM, Q13 = a: nothing more). **Not sent:** description, criteria, repo and repo id, source, labels, assignee, blocked flag and reason, parent, priority, type, cost, pull request, decider fields, any timestamp but what the order needs. AC1 holds this with canaries.
- **Source of the data (default D5, section 7).** One new key `items` in the existing `GET /v1/overview` answer, built by a host function made for the phone (not `item_board`, which stays Desktop-only: AC5, AC6). Reason: one refresh, one `canDecide`, and no second logged call every 10 seconds (2.1). The architect may choose a path of its own if every AC holds.
- **Absent is not empty.** The page has no caps; it learns that the host knows Việc from the key's presence. `items` present (also `[]`) shows the section (an empty list says what 3.1 says); `items` absent hides it with no line (a host that does not have this step; 3.6). One exception: `itemsError: true` (a host of this step that could not read the list, 12.4) shows the section with one line saying so.
- **The title is the owner's text, or a tracker ticket's title.** It is a plain line of 1 to 200 characters with no control character (`items.rs:114-116`; `char::is_control` is the C0 and C1 set, so a right-to-left override U+202E or a zero-width character **passes**). The page shows it as text only, in an element that isolates its direction so a title cannot reorder the key or the status beside it (AC11). The page never turns a title into a link.
- **An imported ticket's text.** The Việc holds only the tracker's title, key and address (V1-4, `v1-work-item-spec.md:81`: "the Desktop sends the host a tracker ticket's key, title and link only, never its body"). The phone sees the title and not the key or the address of the source (they are not in the allow-list). So nothing of the ticket's body is on the phone, and nothing of its source either.
- **Same exposure as the rest of the overview (PM, Q16 = a).** The overview already carries Task titles, run names, gate titles and, for a push gate, commit subjects, authors and file paths (`phone_web.rs:662-674`, `app.js:246-265`), to a holder of the token, also on the home network's plain http port, where only a decision is refused. The Việc list, **its read-only Chưa giao rows included**, travels there too, with the same limit: the port exists only when the owner turned the home network on (`phone_web.rs:903-957`), and a close from it is refused (`lan`) unless the owner allowed approvals for that address (the existing switch, no new one). AC29 holds it.
- **The list never reaches the bot or a log.** The Việc list is not given to the chat's Claude call (2.6), and no log row or event of this step holds a title (the `phone.web_decided` row of a close holds the device id, the kind and the Việc id).

### 3.3 The close

The page sends `POST /v1/decide` with `{kind: "item", id, shownStatus, shownRev, pin}`: the id, status and revision of the row the page showed, and the PIN. **No `approve`**: a phone can only close, and a body with `approve` (true or false) for this kind is refused as a bad body, so no `false` is ever read as "reject" or "do nothing" by one path and as a close by another.

The host (not the page) checks, in the order of the existing path, **before it reads the Việc**: bad body (400, no try counted), then the home network, no PIN, locked, wrong PIN, as for a gate (2.2). Then the phone's own checks, before `item_close_by` (12.3): not paired, a shown status that cannot close, and the D14 `going` (a linked run or Plan still open). Then `item_close_by` with a decider made from the device the token proved (the device **id**, never the name; 3.7). Every other refusal comes from `item_close_by`.

| Case | HTTP | `code` | What the page says |
| ---- | ---- | ------ | ------------------ |
| closed | 200 | (none; `{message, state: "done"}`) | done; the list reloads and the row is gone |
| body is not `{kind, id, shownStatus, shownRev, pin}` (a missing field, a status that is not one of the six words, a revision that is not a `u32`, an empty id, an `approve` key) | 400 | (none, as today) | the host's words |
| token unknown, an API token, or the phone already revoked when the request arrives | 401 | (none, as today) | the page's existing "revoked, pair again" (`app.js:38`) |
| the phone revoked after the token check and before the decider checks (`items.rs:214-227`; a revoke after the second check and before the write transaction is not seen, 2.3) | 403 | `not_paired` | "this phone is no longer paired; pair it again" |
| home network not allowed | 403 | `lan` | existing sentence |
| no PIN set | 403 | `no_pin` | existing sentence |
| PIN wrong | 403 | `wrong_pin`, `left` | "PIN sai. Còn N lần thử." |
| locked | 423 | `locked` | existing sentence |
| no such Việc | 404 | `not_found` | "this Việc is no longer there" |
| status or revision differ from the stored ones (closed, cancelled, reopened, moved or changed since the page showed it) | 409 | `changed`, with `now`: `done`, `cancelled` or `other` (12.3) | one sentence for `done`, one for `cancelled`, one for `other` ("changed; look again") |
| a lần chạy of the Việc is going, or (phone only, D14) a linked workflow run is `running` or a linked Plan is `approved` or `running` (D15) | 409 | `going` | "stop the Lượt giao in ikeTerm first" |
| shown status is not `doing` or `review` (a listed Chưa giao Việc included: the page offers no button for it, so this is a hand-made or stale request) | 400 | `not_closable` | the host's words |
| the audit key is unusable | 403 | `audit` | "the host cannot write its record now; open ikeTerm" |

After any refusal other than a wrong PIN the page closes the PIN form and reloads the overview (as for a gate, `app.js:320-324`); a wrong PIN keeps the form open with the count left. No response, log row or event echoes the PIN or a Việc's title. `not_paired` and `audit` are both `Forbidden` in V1-1's error type (2.4), so the host must tell them apart before it answers. The 409 `changed` carries the Việc's current status, reduced to the three words the page needs (`done`, `cancelled`, `other`), so the page can say "already closed" or "cancelled" instead of one vague line; how the host learns it without a race that matters is the architect's (it is informational, the write is already refused). The rows `lan`, `no_pin`, `wrong_pin`, `locked` use the codes that exist today.

### 3.4 Who is recorded

- The Việc row: `decided_by = phone:<device id>`, `decider_id = <device id>`, `decided_at`, status `done`, `rev` plus 1 (2.3).
- The audit row: `item.moved`, actor `phone`, `decider_id` = the device id, `from_state`, `to_state = done`, `rev_before`, `rev_after`, in the same transaction as the status (V1-2). **No AC asks for an audit actor of `phone:<id>`: the actor is `phone` by design** (`audit.rs:96-98`).
- The event `item.moved` {item, from, rev, decidedBy, to}, `corr` = the Việc id (`items.rs:235-241`), and the log row `phone.web_decided`.
- The device name is never used as an id anywhere in this path: two phones named "Pixel" close as two ids, and a phone named like another device's id closes as itself (AC10).

### 3.5 "A phone close is never an approval" (V0-4 D-V04-8, AC23)

The stored row says who closed (`decided_by` starting `phone:`), and any later reader that treats Xong as an approval must require `decided_by = desktop` (V0-4 `:351`). V1-6 does three things: it records the decider as above; it proves that a close **starts and changes nothing else**, and adds a scan so that the day a reader appears it is on purpose (both AC22). It writes no reader: the rule side is V1-8 (`v1-work-item-spec.md:89`, `:110`).

### 3.6 Old and new together

- **Old page, new host** (a copy kept by the service worker, `sw.js:31-44`, while the host answers an error): the old `app.js` reads named fields only (`app.js:331-355`), so the new `items` key is ignored and nothing breaks; it never sends `kind: "item"`. The next load over the network brings the new page. AC24 holds that the old keys and their shapes are unchanged.
- **New page, old host** (a kept copy opened against a host of the release before, or a host downgraded): the overview has no `items` key, so the page hides the section and sends nothing. If it did send `kind: "item"`, the old host answers 400 with no code **before it looks at the PIN** (`phone_web.rs:397`): no try is counted and nothing changes. The `work_items` cap of the Desktop protocol is not involved: the page has no caps and the host serves it from its own build (2.1).
- **A host left running from the release before is the common case, and it serves the old page.** The host is not ended while the phone page is on: the idle test counts "a phone bot, phone page or monitor on" as busy (`lifecycle.rs:257-261`, `server.rs:168-170`: `phone_running() || phone_web_running() || monitors_on()`). So after an app update an owner who uses the phone page keeps the old host, and its old page, until the host is stopped some other way; no Việc list appears on the phone, nothing is broken, and the Desktop has no cap to tell it (AC25: this step adds none). This is the same flaw as V1-5 3.5 and its open ticket for the `host_too_old` words. PM, Q17 = a: no message in this step; V1-9 notes it (AC27). How the owner restarts the host is not verified.
- A host that has the step but refused the store, or whose store has no `work_items`: not verified (section 11).

### 3.7 The phone decider (the host edit the parent did not list)

- `tasks/items.rs` gains the one constructor that makes `phone:<device id>` with the same id, visible only inside the host, with the phone page as its one production caller. The device id comes from the token lookup (`phone_device_use`, `phone_web.rs:580`), never from the request body.
- The scan test (`items.rs:1554-1556`) changes on purpose to the exact new counts (AC9). It is the proof that G4 still has two callers and no more.
- `item_check` and `item_close_by` are not changed: V1-1 wrote them for this caller.

### 3.8 How V1-6 leaves room for V1-7 (the kill switch on the same page)

V1-7's phone action (parent `:87`, order `:97`, `:99`) is a PIN-confirmed action that is not a close. V1-6 does not build it and does not guess its shape. It only keeps three things true:

1. **One PIN block for every kind.** The checks of 2.2 (2) stay one block that runs for every kind before any kind-specific read, and the list of kinds the path accepts is in one place on the host. V1-7 adds its kind to that list and inherits the PIN, the lock and the home-network refusal. AC12 is one test that loops over the kinds, so V1-7 adds one entry to the loop.
2. **One PIN form whose words come from the thing asked.** The form's heading and button word come from the descriptor the page passes to `ask`, not from `approve` (today `app.js:280-281`). A close says "Đóng Việc"; V1-7 says its own word. The existing gate and proposal flows keep "Duyệt" and "Từ chối" (AC18).
3. **No stop action, no placeholder, no generic "actions" key.** V1-6 adds nothing named for the kill switch, and the `items` key is only the list of Việc.

## 4. Stories

- As the owner away from the Desktop, I see on my paired phone the Việc that are being worked on or waiting for review, with the state of the newest Lượt giao, so that I know what is left to close.
- As the owner, I also see, read-only, the Việc not yet given, so that I know what is coming; I cannot close or change them from the phone.
- As the owner, I see a Việc that still has a going Lượt giao with no "Đóng" and a line that says to stop it in ikeTerm first, so that I do not spend a PIN on a close that cannot work.
- As the owner, I close one of them with my PIN, so that finished work is closed when I am away.
- As the owner, I am told in plain words when the close was refused (the Việc changed, is already closed or cancelled, a run is still going, the PIN is wrong or locked, this phone is not paired), so that I know what to do next.
- As the owner, I am sure a phone can do nothing to a Việc but close it, and that a close from a phone is never taken for my approval of anything later.
- As the owner of a phone with a page kept from before the update, or a host older than the page, I see no broken screen.

## 5. Acceptance criteria

32 ACs (AC1 to AC30; AC17 and AC22 are split into A and B; AC30 was added with D14). Each AC has one check and says which side it tests: **host** (Rust, in `host/tasks/phone_web.rs` tests or `host/tasks/items.rs` tests; names are the engineer's), **page** (Playwright in `e2e/phone-web.spec.ts`, one test at a time: `npx playwright test e2e/phone-web.spec.ts -g "<name>" --workers=1`), or **manual**. The Rust fixtures use the existing helpers (`on`, `pair`, `set`, `decide`, `get`, `post`, `call`, `phone_web.rs:804-980`) and `ItemDecider::raw` and `test_desktop` for the Desktop side (`items.rs:36`, `:57`).

### What the page reads

- AC1 (host): with Việc in all six statuses, each with a canary in the description, criteria, labels, assignee, source tracker, key and address, blocked reason, repo path and pull request address, and with a Lượt giao in a different state each, the overview's `items` holds only the Việc in Đang làm, Chờ duyệt and Chưa giao (`doing`, `review`, `todo`; never Chờ xếp, Xong or Đã hủy), the first two statuses before the third (order: AC2); each element has exactly the keys `id`, `key`, `title`, `status`, `rev`, `newest`, `going`, where `newest` is `null` or an object with exactly `state`; and the overview's whole JSON text holds none of the canaries and none of the Desktop key's fingerprint.
- AC2 (host): order and cap (D3, D11). (a) 31 Việc in Đang làm or Chờ duyệt: the answer has 30 items, all of them from those two statuses, none in Chưa giao, and `itemsCut` is true. (b) 20 closable and 20 Chưa giao: 30 items, the 20 closable first (newest change first inside each group), then 10 Chưa giao (newest change first), and `itemsCut` is true. (c) 10 closable and 5 Chưa giao: 15 items and `itemsCut` is false or absent. (d) 30 closable and 0 Chưa giao: 30 items and `itemsCut` is false or absent. `itemsCut` is a boolean in all cases it is present.
- AC3 (host): `going` is true exactly when the phone's close would answer `going` for that Việc at that moment (D14): a Lượt giao execution `starting` or `running`; an older Lượt giao going while the newest has ended; a step of a workflow run or Plan whose root is the Việc; **a linked workflow run in `running` that waits at a stage gate with no lần chạy going**; **a linked Plan in `approved` or `running` with no step going**; and false for a Việc with none of these (also one with `newest: null`, one whose run ended `done`, `failed` or `cancelled`, one whose Plan ended, and one whose only Plan is in `proposed`, D15). It is sent for rows of all three statuses. Rust test over the cases: each row's `going` equals the expected value of the case, and is true whenever `item_going` is true.
- AC4 (host): `items` is present, and `[]`, on a host with no Việc, and also on a host whose Việc are all in Chờ xếp, Xong or Đã hủy; it is a key of the overview and not of any other call. When the read of the list fails (a row this host cannot read), the overview still answers 200 with its other keys, has no `items` and no `itemsCut`, and has `itemsError: true`.
- AC5 (host): what the phone reads is not what the Desktop reads: with a paired phone's decider (`phone:<paired id>`) the three reads `item_board`, `item_detail`, `item_events`, the Desktop commands `item_create`, `item_get`, `item_list`, `item_page`, `item_edit`, `item_move_by`, `item_block`, `item_link` and `item_unlink`, and the linking start `wfrun_start_item` each answer `Forbidden`, and `roles.rs` and its enumerating test are unchanged (the nine `item.*` and the three reads stay `Need::Desktop`).
- AC6 (host): the host function that builds `items` has one production caller, the overview route in `phone_web.rs`; the phone's going read (D14) has one production caller in `phone_web.rs`; and `item_board` has none there (a count scan in the style of `items.rs:1539-1548`).
- AC7 (host): the Việc list is not given to the chat: the production text of `host/tasks/phone.rs`, `host/tasks/phone_ops.rs` and `host/tasks/phone_gateway.rs` holds none of `WorkItem`, `item_get(`, `item_list(`, `item_board(`, `item_close_by(`, `work_items`, `.criteria` (a scan test of its own, 12.5). A grep of those words over the two files finds none on `main` today (2.6).

### The close

- AC8 (host): a paired phone with the right PIN closes a Việc in Đang làm, and one in Chờ duyệt, through `POST /v1/decide` with `{kind: "item", id, shownStatus, shownRev, pin}`: answer 200 `{message, state: "done"}`; the Việc row has `status = done`, `rev` = shown plus 1, `decided_by = phone:<device id>`, `decider_id = <device id>`, a `decided_at`; the audit table has one new row: kind `item.moved`, actor `phone`, `decider_id` = the device id, `from_state`, `to_state = done`, `rev_before`, `rev_after`; the event log has one `item.moved` with `decidedBy` `phone:<device id>` and `corr` = the Việc id, and one `phone.web_decided` with the device, kind `item` and the Việc id; and no log line or event of the request holds the title, the description or the PIN.
- AC9 (host): the callers of G4 are exactly known: a scan over the production text (as `items.rs:1527-1548`) finds `item_close_by(` called from `host/server.rs` once and `host/tasks/phone_web.rs` once and nowhere else; `ItemDecider::from_proven_key` once, in `host/server.rs`; the phone constructor once, in `host/tasks/phone_web.rs`, with the token-proven device's id; `phone_web_close(` once, inside `phone_web_decide` and after its PIN block; `item_status_write(` still twice, in `host/tasks/items.rs`; and the existing check that only the close passes `Done` to the status write still holds. The test at `items.rs:1551-1573` is edited by this step to say so.
- AC10 (host): the decider is the id. Two phones both paired as "Pixel" each close a different Việc: the two rows hold their own two device ids. A phone paired with a name equal to another device's id closes as itself, never as the other. A body that names a device (a `device` or `by` key) changes nothing. A phone whose name is `desktop` or `phone:dev-x` records its own id. Rust test.
- AC11 (page): rows of `items` whose titles hold `<img src=x onerror="window.__x=1">`, `</li><script>window.__x=1</script>`, 200 characters, and U+202E: no element is created from a title and no `window.__x` is set; each row's key and status words are text nodes outside the title's element and read in their order; the title's element has the computed `unicode-bidi` value `isolate` (or is a `bdi`); the row holds no link and no `href`. **The format and control characters are removed from the title before it is shown** (the set of `cleanText`, `src/lib/viecGive.ts:63`, `:75`): the text of the row and the text of the PIN form opened from it hold no U+202E, no U+200B and no other character of that set, and the title's other characters are kept in order.
- AC12 (host): the PIN rules are the same for every kind and come first. For each kind in the list [`proposal`, `gate`, `item`], with a real Việc, gate and proposal: (a) no PIN set: 403 `no_pin`; (b) the home network not allowed: 403 `lan`; (c) five wrong PINs spread over the three kinds in one run: the counts go 4, 3, 2, 1 left and the fifth is 423 `locked`, the right PIN then still gives 423, nothing was written, and after the Desktop unlocks the right PIN closes; (d) 12 wrong PINs sent at once count one by one, never more than five (the pattern of `phone_web.rs:1013-1016`); (e) in each of (a) to (d) the same refusal comes when the Việc's id does not exist (it is not read before the PIN passes: no 404); (f) a right PIN sets the count back to 0. The loop is over a list so V1-7 adds its kind.
- AC13 (host): malformed item bodies (a missing `shownStatus` or `shownRev`, a `shownStatus` outside the six words, a negative or `u32`-overflowing `shownRev`, an empty or over-long `id`, any `approve` key) answer 400 with no PIN needed, count no wrong try, and write nothing. The body of every such answer is exactly `{"error":"the body is JSON: {kind: \"item\", id, shownStatus, shownRev, pin}"}`; the test checks it for `"pin": 123456` (a number) and for `"shownStatus": "<canary>"`, and the answer holds neither the canary nor the parser's own words.
- AC14 (host): not paired. No token, an unknown `iktp_` token, an API token (`ikt_`), and a token of a phone revoked before the request: 401, nothing written, and the unauthorized count goes up (`phone_web_unauthorized`). A phone revoked between the token check and the close (the test calls `phone_web_close` with the device of a phone that was just deleted): 403 `not_paired`, not `audit`, nothing written; the Việc is unchanged. This tests the decider check that comes first; a revoke that lands after the check under the start lock and before the write transaction is not seen (2.3).
- AC15 (host): the phone may close only; there is no target in the path; and a Việc the page lists read-only cannot be closed through the path. With a real Việc in each of `backlog`, `todo`, `done` and `cancelled`, the matching `shownStatus` and `shownRev`, and the right PIN: 400 `not_closable`, nothing written (the Việc row, its `rev`, the audit table and the event log are unchanged), and no body or log row holds the title. **The `todo` case is the listed one (Chưa giao, Q12 = b).** `todo` with a `shownStatus` of `doing` (a request the page never sends) is 409 `changed` with `now` = `other`, nothing written. **D14:** a Việc in `doing` whose linked workflow run waits at a stage gate (run `running`, no lần chạy going): its row has `going: true` (no "Đóng" on the page, AC19), and a close with the right PIN and the shown status and revision is 409 `going`, nothing written; after the run is cancelled at the Desktop the same request closes it. A Việc in `doing` or `review` is the only one that closes. The PIN block runs first, so the right PIN is spent (the wrong count goes back to 0) and a wrong PIN on a `todo` Việc is `wrong_pin`, not `not_closable`. The set of statuses where the close succeeds equals the set where the page shows "Đóng" (AC19 reads the same two words).
- AC16 (host): replay and compare-and-set through the path (V0-4 AC20, `v1-work-item-spec.md:107`): (a) the request of a close, then a Desktop reopen (A8) and moves back to Đang làm, then the same request again: 409 `changed`, `now` = `other`, the Việc is not closed; (b) the same request sent twice: the first 200, the second 409 `changed` with `now` = `done`, and exactly one audit row and one `item.moved` event exist; two identical requests sent at once give exactly one 200; (c) a request whose `shownStatus` is not the stored one (`review` for a Việc in `doing` at the same revision) writes nothing; (d) a request whose `shownRev` is older than the stored one writes nothing. A Việc closed by the Desktop and then asked to close by a phone: 409 `changed` with `now` = `done`; one cancelled by the Desktop: `now` = `cancelled`.
- AC17-A (host): a Việc with a going lần chạy (a Lượt giao execution, and a step of a workflow run whose root is the Việc, as `item_going` counts) answers 409 `going` and writes nothing; the same close succeeds once the lần chạy ended and, for the step of a workflow run, once the run itself ended (D14).
- AC30 (host; PM D14, EM D15): a Plan between steps. A Việc in `doing` whose linked root has a Plan in `running`, with its last step ended and the next not started (no lần chạy going): the row has `going: true`, and a close with the right PIN is 409 `going` and writes nothing (the Việc row, the audit table and the event log are unchanged). A Plan in `approved` gives the same. A Plan in `proposed` does not: the row has `going: false` and the close is 200 (D15: it runs nothing). Once the Plan is `done`, `failed` or `cancelled`, the row has `going: false` and the same close is 200. The Desktop's `item_close_by` on a Việc in the same state (between steps) is not refused for it (V1-1's rule; the test shows the two rules differ on purpose).
- AC17-B (host): with the audit key made unusable (the audit tests' way, `audit_tests.rs`) the close answers 403 `audit`, writes nothing and echoes no key text; it is not the answer of AC14's `not_paired`.
- AC28 (host): the table in 3.3 is held row by row: for each row one request gives the status and `code` of the row, and its body, the `phone.call` row and any event hold neither the title nor the PIN. (AC14, AC16, AC17-A and AC17-B may share the fixtures.)
- AC18 (page): the gate and proposal flows are unchanged: the existing tests of `e2e/phone-web.spec.ts` pass unmodified, one at a time; the PIN form's heading and button word come from the descriptor: "Duyệt" and "Từ chối" for those kinds, the close's own word for an item.

### The page's close flow

- AC19 (page): the overview with `items` shows the section with key, title, status word and the newest Lượt giao's state word for each row, and nothing else of a Việc. With `items: []` it shows the one empty line of 3.1 (nothing being worked on, waiting or not yet given). With only `todo` rows it shows them and the line "nothing is ready to close", and no reason line even when `canDecide` is false. **With no `items` key it shows no section and no line** (old host). With `canDecide` true, "Đóng" is on each `doing` and `review` row that is not going and on **no `todo` row**; with `canDecide` false no row has it, no PIN form can open, and the reason line of `why` is shown when a `doing` or `review` row exists; a `doing` or `review` row with `going: true` shows no "Đóng" and the line that says to stop the Lượt giao in ikeTerm first (Q14 = a), and a `todo` row with `going: true` shows neither. The cut line shows when `itemsCut` is true. **The "only `todo` rows" case is tested with no gate and no proposal waiting** (the reason line is shared with them, 12.6). With `itemsError: true` and no `items` the section shows the one line "Không đọc được danh sách Việc. Xem trong ikeTerm." and no row. Playwright over these answers.
- AC20 (page): tapping "Đóng" opens the one PIN form with the key and the title of that row (as text) and the close's own word; submitting sends exactly one `POST /v1/decide` whose JSON is `{kind: "item", id, shownStatus, shownRev, pin}` with the id, status and revision of the row **as the overview showed it** and no other key; the PIN field is empty at once and the PIN is kept nowhere (the existing test's way of reading `localStorage` and the DOM, `phone-web.spec.ts:149-246`); no `GET /v1/overview` is sent while the close form is open, neither by the timer nor by tapping the "Tình hình" tab nor by the page becoming visible again (a gate's or proposal's form keeps today's behaviour, 12.6), and **an overview fetch already in flight when the close form opens does not redraw the rows under it** (its answer, arriving while the form is open, changes no row and no button), so the revision sent is the one on screen; on 200 the message shows and the overview reloads.
- AC21 (page): each row of the table in 3.3 has its own sentence, matched by `code` and never by words: `wrong_pin` shows the count left and keeps the form; `changed` with `now` = `done`, with `cancelled` and with `other` shows three different sentences, each naming the row's key; `going`, `not_found`, `not_paired`, `not_closable`, `audit`, `lan`, `no_pin`, `locked` and a 401 each show theirs; after each but `wrong_pin` the form is closed and the overview is asked again; text in the host's `error` field is set as text.

### A phone close is not an approval, nothing else moves (AC23, V1 half)

- AC22-A (host): after a phone close the tables `tasks`, `executions`, `gates`, `plans`, `plan_steps`, `wf_runs`, `wf_run_stages`, `wf_run_steps`, `item_costs` and `api_requests` are as they were (`phone_devices` is not in the list: every call but the chat poll sets the device's `last_seen`, `store.rs:1890-1894`) (the dump pattern of `store/items.rs:1114-1122`); the event log holds no `task.created`, `task.*` state change, `execution.*`, `wfrun.*`, `plan.*` or `gate.*` event after the close; the only changes are one `work_items` row (status, rev, decider fields, `updated_at`) and one audit row; and the stored `decided_by` starts with `phone:` and is not `desktop`.
- AC22-B (host): **scan.** The production text of `host/tasks/monitors.rs`, `host/tasks/reactions.rs`, `host/tasks/phone.rs` and `host/tasks/phone_ops.rs` holds none of `ItemStatus::`, `item.moved`, `WorkItem` (the scan test of AC7, 12.5, which also reads `host/tasks/phone_gateway.rs`; the grep of 2.6 found none on `main`). V1-8, when it adds its one reader of a Việc's `decided_by`, edits this scan on purpose and adds the test that a `phone:` close does not trigger a rule (parent `:110`); V1-6 does not.

### Compatibility, build, manual

- AC23 (page): the new page against an overview with no `items` key shows no section and sends no `kind: "item"` (as AC19). **Mixed files** (the service worker falls back file by file, `sw.js:33-44`): the new `app.js` with an `index.html` that has no `#items-section` shows the gates and proposals, approves a gate with the PIN, and throws no page error; the served `index.html` has `#items-section` hidden in its markup, so with no script run it shows nothing. (A kept old `app.js` cannot be loaded by Playwright, which serves the tree: the old page against the new host is held by AC24 on the host side and by the manual AC27.)
- AC24 (host): the old overview keys (`device`, `runs`, `tasks`, `gates`, `proposals`, `profileRev`, `canDecide`, `why`, `unfenced`) keep their names and shapes; the existing tests of `phone_web.rs` pass unmodified.
- AC25 (host): no new Desktop surface: `PROTO` is 1 (`grep -n "pub const PROTO" src-tauri/src/host_proto/msg.rs` prints 1); the exact caps list test (`host/tests.rs:2702`) passes unchanged; no `Command` variant, no `ErrorCode` variant and no store step is added (the store step count and the store floor are those of `main`; a grep of `host/store.rs` for the step list shows no new step).
- AC26 (host): `cargo test --manifest-path src-tauri/Cargo.toml --lib <name>` for each new test, and both clippy lines of the Rust rule exit 0: `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings` and `cargo clippy --manifest-path src-tauri/Cargo.toml --no-default-features --lib --bin iketerm-host -- -D warnings`. The new tests run on the three CI legs (a LAN port test must not depend on a fixed address, as `phone_web.rs:903-957`).
- AC27 (**manual**, V1-9): on macOS, Windows and Linux hosts and a real phone: pair, set the PIN, open the Tình hình tab over Tailscale, see the list with its Chưa giao rows read-only and no button on them, close a Việc in Đang làm and one in Chờ duyệt with the PIN; the Desktop's board shows Xong at its next read and the Việc's audit view shows the device id; five wrong PINs lock the page and the Desktop unlocks it; the same over the home network with and without the switch; a page installed before the update opens against the updated host and still works; **a host left running from the release before (the phone page on keeps it alive, `lifecycle.rs:257-261`) shows the old page with no Việc section and breaks nothing, and shows it after the host is restarted** (the way the owner restarts it is not verified); **a close with the app closed, the host alone running, and the audit key store locked (screen locked on macOS): record what happens** (a close is refused while the key is unusable, `items.rs:409`; not verified here).

- AC29 (host; PM Q16 = a): the home network. With the home network's port on, the overview on that port carries the same `items` (also the Chưa giao rows) as the loopback port, with `canDecide` false and `why` = `lan` while approvals are not allowed for that address; a close sent to that port is 403 `lan` and writes nothing; with the owner's switch on for that address the close works with the PIN. Rust test, in the style of `phone_web.rs:1142`, on a free port and the address the test finds (not a fixed one).

## 6. Out of scope

- Any other action by a phone on a Việc: cancel, reopen, move, edit, block, link, give, stop a run (D-V04-7). The page chat still starts and stops nothing (`phone_web.rs:1492`).
- The kill switch and the void of standing approvals, including the phone action for it: V1-7, which waits for this step (`v1-work-item-spec.md:97`, `:99`). Section 3.8 is all V1-6 does for it.
- Column rules, "a Desktop-decided move triggers a rule", and the test that a phone close triggers no rule: V1-8 (AC22 is the state of today and a scan).
- Any Desktop screen or text for a phone close (a notice, a "closed from the phone" line): PM, Q15 = a, none in this step; the Desktop board shows Xong at its next read (V1-4) and the audit view shows the actor.
- A message to the owner about a host left running from the release before (PM, Q17 = a, none in this step; V1-9 notes it).
- The description, the criteria, the pull request, the cost and the source of a Việc on the phone (PM, Q13 = a).
- Any action on a Chưa giao Việc from the phone, and the other statuses (Chờ xếp, Xong, Đã hủy) in the list.
- Creating, importing or giving a Việc from the phone; a second PIN, a biometric or a per-device PIN; a per-device or a per-Việc rate limit (the PIN lock is the limit); a new "Cho duyệt qua mạng nội bộ"-style switch for Việc (D2).
- Changing the PIN rules, the lock count, the pairing, the revoke, or what a phone may do with gates and proposals (`v1-work-item-spec.md:85`: "May not change: gates and proposals on the page; the PIN rules").
- Making a device name unique (the name is not an id here; the id is used).
- The gate and proposal path still records `by = phone:{name}` (`phone_web.rs:424`). Changing it is outside this step (the parent's "may not change: gates and proposals on the page"); the EM filed IKE-317 (security review N7). As built, gates still recorded `phone:{name}` (`phone_web.rs:507`). Changed 2026-12-31 (IKE-317): a gate and a proposal record `phone:<device id>` too, and the name stands in the `phone.web_decided` line.
- The Desktop's close rule: D14 applies to the phone only; the Desktop keeps `item_going` (V1-1).

## 7. Defaults taken (not asked)

- **D1. The PIN form is the confirmation.** Tapping "Đóng" opens the form with the key and title of the Việc; the PIN is the second step. No extra "are you sure" tap (the gate flow has none).
- **D2. The PIN rules and the network rule are unchanged.** One wrong-count over all phones and all kinds; the right PIN resets it; the home network port refuses a close unless the owner turned on the same switch that governs gates, for the address it listens on now; no new setting (`p7-phone-web-spec.md:66-68`, `:171-177`).
- **D3. A list of at most 30 rows**, closable ones first, then Chưa giao, newest change first inside each group, with a line when any row was left out (forced by Q12 = b; D11).
- **D4. `approve` is not part of an item body** and its presence is a bad body (3.3).
- **D5. The data comes in the overview**, as the `items` key, built by a function made for the phone (3.2). The architect may use another path if every AC holds.
- **D6. A failed newest Lượt giao or a pending gate does not block a close**; the row shows the state word (G0).
- **D7. The page's words are Vietnamese literals**, as the rest of the page (it has no i18n table); the host's error text uses `tr(...)` as `phone_web.rs` does.
- **D8. A close returns `{message, state: "done"}`**, as a gate does, and no Việc.
- **D9. The audit key unusable refuses the close** (V1-2 class `Refused`, `items.rs:409`): the owner is told to open ikeTerm. A stop-class action is not involved.
- **D11. Closable rows are never pushed out by read-only ones.** With one cap of 30 and the Chưa giao backlog possibly large, a plain "newest change first" would hide a Việc that can be closed behind ones that cannot be. So the cap is filled by Đang làm and Chờ duyệt first (AC2). Not asked: it follows from Q12 = b.
- **D12. Empty states** (3.1, AC19): three lines, for no row, for only read-only rows, and the reason line only when something closable exists. Not asked.
- **D13. The page decides "Đóng" by the status word** (`doing` or `review`), with no extra `canClose` key: the host's `move_kind` stays the authority, and AC15 ties the two sets together. A `going` row follows Q14 = a.
- **D10. Revision, not title, binds the close** (R4): `item.edit` never changes the revision (`v1-work-item-spec.md` AC31 a, section 8.5), so a title edited at the Desktop after the page showed the row is not a refusal.

## 8. Decisions already made (not asked again)

- **D-V04-2 (PM, 2026-12-11):** a Việc is moved to Xong by the proven Desktop **and** by a paired phone, against the analyst's earlier recommendation (`v0-4-state-machines-spec.md:430`, Q2 at `:455`). The parent's list says the same (`v1-work-item-spec.md:5`).
- **D-V04-7:** only the move to Xong is open to the phone; Đã hủy and "Mở lại" are the Desktop's (`:438`).
- **D-V04-8 (security default):** a phone close does not count as approval of anything else; a later rule, workflow or quality gate treats Xong as approval only when `decided_by = desktop` (`:439`).
- **D-V04-9 (EM default, the PM may tighten):** the PIN is required for a close, and a close is allowed straight from Đang làm as well as from Chờ duyệt (`:440`).
- **D-V04-6 (EM default):** no close while a lần chạy of the Việc is going (A6 at `:264`).
- **Phone page rules of Phase 7 (PM, 2026-12-06):** every decision needs the PIN, five wrong PINs lock all phones until the Desktop unlocks, the home network refuses a decision unless the owner allowed that address (`p7-phone-web-spec.md:63-70`).
- **Order:** V1-6 after V1-2, and V1-7's phone action waits for V1-6 (`v1-work-item-spec.md:97`); a security review before merge (`:85`).
- **PM answers of 2026-12-13** (numbering continues from V1-5's Q8 to Q11; the recommendation was taken each time except Q12):
  - **Q12 = b:** the phone lists Đang làm and Chờ duyệt (with the Close action) **and** Chưa giao, read-only, no Close button. Not the analyst's recommendation (a). Changes: 3.1, 3.2, AC1, AC2, AC4, AC15, AC19, AC27, D3, D11 to D13, stories, R1.
  - **Q13 = a:** a row shows key, title, status and the newest Lượt giao's state only.
  - **Q14 = a:** a Việc with a Lượt giao going: the row is shown, no Close button, a line says to stop the Lượt giao in ikeTerm first.
  - **Q15 = a:** no Desktop notice of a phone close in this step.
  - **Q16 = a:** the Việc list goes through the plain-http home-network port like the rest of the page, under the owner's existing switch (AC29).
  - **Q17 = a:** no notice for a host left running from the release before in this step; V1-9 notes it (AC27).
  - **D14 (PM, 2026-12-13, after the design reviews):** the phone closes a Việc only when its linked workflow run has ended. For the phone, a linked root whose run is `running` (also waiting at a stage gate) or whose Plan has not ended counts as `going`: no "Đóng", the `going` line, and the host's `phone_web_close` refuses with `going` before it calls `item_close_by`. The Desktop keeps V1-1's rule (the PM accepted the AC27 gap there, V1-5 12.7). Changes: 3.1, 3.3, AC3, AC15, AC30 (new), 12.3, 12.4.
  - **D15 (EM, 2026-12-13, within D14's intent "the phone closes only when live work has ended"):** for the phone, a linked root's Plan counts as going only in `approved` and `running`; a Plan in `proposed` does not count. Reason (fact verified in R1): a `proposed` Plan runs nothing and can stay `proposed` forever (only the Desktop decides it, it has no expiry, and ending or cancelling the root Task does not touch it), so counting it would make a Việc closable from the phone never again; `approved` and `running` end by themselves (`end_plan`, the reconcile at restart). A Plan approved later at the Desktop for a Việc the phone closed has its first step refused by G6 and fails visibly (V1-5 12.7). *(Precision from the build review: true for a first step that starts a lần chạy; a run whose first stage is `manual` starts nothing and stays `running` until the Desktop ends it, 12.3.)* Changes: 3.1, AC3, AC30, 12.4, 12.8, 12.9.

## 9. Open questions for the PM

None open. Q12 to Q17 were answered by the PM on 2026-12-13 (section 8). The decisions the answers forced that the PM did not make are D11 to D13 (section 7); none of them needs the PM.

## 10. Risks handed over

- **R1. The first phone read of a Việc's text** (security review; `product-goal-v3-security.md:132`, `:294-295`): an exception to the Desktop-only rule for reads. Held by the allow-list (AC1), by `item_board` and the Desktop commands staying closed to a phone decider (AC5), by the single caller (AC6) and by the bot not seeing it (AC7). The title of an imported ticket is a third party's text; it reaches a phone as a plain line, shown as text. With Q12 = b more titles leave the host than with the recommendation (the Chưa giao rows, owner's or imported text, also over the home network's plain http port, Q16 = a): the reviewer judges that the allow-list still holds (no description, criteria, source or repo).
- **R2. A host edit outside the parent's "may change" list:** `host/tasks/items.rs` gains the phone constructor and the scan test changes (3.7, AC9). The G4 rule is unchanged: two callers, exactly counted.
- **R3. Shared error codes.** `Exists` and `Forbidden` each stand for two causes and `Changed` hides the status now (2.4). The spec demands distinct codes and the status in `changed`, not the way. If the architect cannot give them without touching V1-1's error types, the page would say one vague sentence for each pair; the architect brings that to the PM.
- **R4. What the page showed is bound by status and revision only.** `item.edit` does not change the revision, so the title on screen can be older than the stored one when the PIN is entered; the PIN form pauses the 10-second refresh, so the window is as long as the owner takes to type. The Việc closed is still the one whose id the page sent. Accepted as D10.
- **R5. A stolen unlocked phone and a guessed or watched PIN close Việc** (V0-4 7.4, accepted by the PM with D-V04-2). What limits it: only Đang làm and Chờ duyệt can be closed (the listed Chưa giao rows have no action, AC15), only Xong, the close is reversible at the Desktop (A8), the row names the device id, the PIN locks at 5 for every phone, and a close approves nothing (D-V04-8).
- **R6. The PIN and the token travel in the clear on the home network's http port** when the owner allowed approvals there (accepted in D2; `p7-phone-web-spec.md:68`). A captured close request cannot be replayed after the Việc changed (AC16), but a captured PIN can close a Việc in the status the capturer sees. The warning the app shows when the switch is turned on says this.
- **R7. One lock for all phones.** Five wrong PINs from any paired device lock gates, proposals and now closes for every phone until the Desktop unlocks (as `p7-phone-web-spec.md:162`).
- **R8. The audit key.** A close is refused while the audit key is unusable (D9). With the owner away and a locked key store the phone may be unable to close; AC27 records what happens.
- **R9. Words.** "Việc" on the phone page can be read as the Discord stop list's "việc số N" or the page's "Task" (3.1). The designer decides the words.
- **R10. A bidi or format character in a title** passes the host's check (`items.rs:98-104`, control characters only). The page's isolation (AC11) is the guard; the host's validation is V1-1's and is not changed here.
- **R12. The old host keeps the old page.** After an update a host that serves the phone page is never idle (3.6), so the Việc list may not appear for a long time; nothing breaks, and the Desktop cannot tell. Accepted by the PM (Q17 = a): V1-9 notes it.
- **R11. V1-7 shares the form and the handler.** If V1-7 starts before V1-6 merges, the two edit the same files (`phone_web.rs`, `app.js`, `index.html`); the parent orders V1-7's phone action after V1-6 (`:97`).

## 11. What was read, and what could not be verified

**Read:** `docs/v1-5-board-actions-spec.md` (lines 1-293 whole, for the layout), `docs/v1-4-desktop-board-spec.md:1-30`, `docs/v1-work-item-spec.md:5-110` (grep and `:60-130`, `:360-410`, plus a grep of `phone`, `V1-6`, `item_close_by`, `AC13`, `AC19`, `AC20`, `AC23`), `docs/v0-4-state-machines-spec.md:340-355` and a grep of `AC19`, `AC20`, `AC23`, `PIN`, `D-V04-2`, `D-V04-8`, `D-V04-9`; `docs/p7-phone-web-spec.md` (a grep of its headings and PIN lines, `:166-184`). Host: `host/tasks/phone_web.rs:1-135`, `:360-470`, `:570-735`, `:980-1030` and a grep of the whole file; `host/tasks/items.rs:1-250`, `:380-432`, `:1520-1593` and greps; `host/tasks/item_view.rs:1-130`; `host/store/items.rs:8-20`, `:325-375` and greps; `host/store/item_view.rs:18-60`, `:225-272`; `host/store.rs:1860-1911`; `host/roles.rs:14-35`, `:110-150`, `:222-234`; `host/audit.rs:92-100`; `host/tasks/audit.rs:51-80`; `host/tasks/api.rs:69-86`; `host/tasks/reactions.rs:196-262`; `host/tasks/phone.rs:438-460`; `host/tasks/phone_ops.rs:696-710` and a grep; `host/tasks/phone.rs:607-626`, `:848-886`; `host/lifecycle.rs:250-269`; `host/server.rs:168-170`; `host/tasks/engine.rs:1090-1106`; `host/store/items.rs:424-447`; `host_proto/item.rs:43-71`, `:138-290`; `host_proto/task.rs` (the enum lines); the phone page `src-tauri/phone-web/app.js:90-376`, `index.html`, `sw.js`; greps of `e2e/phone-web.spec.ts` and of `src/components/viec`, `src/lib`.

**Could not be verified:**
- The text of the ticket IKE-315 and the state of IKE-287 (`scripts/linear.mjs` not run).
- `docs/v1-2-audit-spec.md` and `docs/v1-3-read-model-spec.md` (read through the code instead); `docs/product-goal-v3-security.md` row P2 and rule lines (cited from the parent and V1-5, not re-read); `PLAN.md`.
- ~~Whether the scans of AC7 and AC22-B hold on `main`~~: a grep of the words over the four files finds none (2.6); `engine.rs:1096-1105` passes `wfrun.*` data only.
- How the owner restarts a host that the phone page keeps alive (3.6), and what `lifecycle.rs` does above `:250` (read only `:250-269`).
- The cost of computing `going` for 30 rows on every overview refresh (R3's sibling): the architect's.
- Whether the Desktop's Việc detail and audit view show a `phone` actor sensibly (the Desktop's audit view was not read); `ViecDetail.tsx` shows a gate's `decidedBy` only (`:491`).
- Whether a host that refused the store, or whose store lacks `work_items`, still serves the phone page, and what the overview then holds.
- Whether the audit key store is usable with the app closed or the screen locked (AC27, manual): `audit_signer` refuses an unusable key (`audit.rs:57`) and the close inherits it.
- Behaviour on a real phone browser, over real Tailscale, and on Windows and Linux.
- Whether the architect can give `changed` the current status and separate `going` and `audit` without an error type of V1-1 changing (R3).
- Nothing was compiled or run.

## 12. Design and split (architect, 2026-12-13)

**Read for this section:** `.claude/skills/task-split/SKILL.md`, `.claude/rules/{rust,frontend,docs}.md`; `docs/v1-5-board-actions-spec.md` section 12 (the format); `docs/v1-work-item-spec.md` by grep (`:68`, `:85`, `:96-99`, `:106-107`, `:126`, `:370`, `:382`, `:590`); `docs/h3-bot-approval-spec.md:246` (who owned the page before). Host: `host/tasks/phone_web.rs:1-140`, `:340-740`, `:796-1040`; `host/tasks/items.rs:1-250`, `:340-530`, `:1100-1135`, `:1400-1415`, `:1480-1593`; `host/store/items.rs:1-40`, `:220-460`, `:790-821`; `host/store/item_view.rs:1-275`; `host/store.rs:1860-1911` and a grep of its `CREATE INDEX` lines for `work_items` and `tasks(work_item_id)`; `host/roles.rs:14-35`, `:108-129`; `host/lifecycle.rs:250-269`; `host/audit.rs:97-99`; `host/tasks/audit.rs:40-80`; `host/tasks/api.rs:71-82`, `:221-223`; `host/tasks/phone.rs:600-626`; `host_proto/task.rs:8-40` (`text_enum`: `ItemStatus` and `TaskObserved` deserialize from their words only); `host/tasks.rs` grep (`pub use items::ItemDecider`, the module list) and `:183-189` (`from_store`); `host/tasks/items.rs:525-565` (the test rig); a grep of `audit_tests.rs` for the unusable key. Page: `src-tauri/phone-web/app.js` whole, `index.html` whole, `sw.js` whole, `app.css:170-247` and a grep of its rules. `e2e/phone-web.spec.ts` by grep (the `host()` mock at `:24-80`, the body assertions at `:200-217`, `:288`, `:310`). A grep of `monitors.rs`, `reactions.rs`, `phone.rs`, `phone_ops.rs` and `phone_web.rs` for the words of AC7 and AC22-B finds none today. **Not read:** `phone_ops.rs` beyond that grep, `host/server.rs` (the `item.close` arm is not changed). Nothing compiled or run.

**Amended 2026-12-13 after the security review (m1 to m4, N1 to N7) and the code review (1 to 10), and the PM's D14 (section 8).** Read for the amendment: `src/lib/viecGive.ts:40-84` (`FORMAT`, `cleanText`); `host/tasks/audit_tests.rs:40-79`, `:720-744` (`rig_in`, `restarted`, `locked_host`); `host/tasks/items_tests.rs:80-110` (`seed_link`, `seed_rev`); `host_proto/task.rs:58-71` (`PlanState`, `StepState`, `RunState`); `host/store.rs:708` (`PhoneDevice`); a grep of `host/tasks/phone_gateway.rs` for the words of AC7 and AC22-B (none). The code reviewer's timing of 12.4 (23 ms against 2.6 ms at 3000 Việc) is theirs, not re-measured. Nothing compiled or run.

**No store step, no new cap, no `Command`, no `ErrorCode`, `PROTO` stays 1** (AC25). The page is embedded in the host binary (`phone_web.rs:56-64`), so the host change and the page change ship in one build.

### 12.1 Impact

| File | Change |
| --- | --- |
| `src-tauri/src/host/tasks/phone_web.rs` | the `items`, `itemsCut` and `itemsError` keys of `GET /v1/overview`; the `item` kind of `POST /v1/decide` (the body read before the PIN, the close after it, the D14 check, the refusal codes); `phone_web_route` and `phone_web_decide` take the `&PhoneDevice` the token proved instead of two `&str`; the device name in the `phone.device_paired` log row (N4); the tests of the host ACs |
| `src-tauri/src/host/tasks/items.rs` | `ItemDecider::phone`; the G4 header lines (`:5-6`) say two callers; the scan of AC9 changes; two new scan tests (AC6, AC7 and AC22-B) |
| `src-tauri/src/host/store/item_view.rs` | the reads the phone gets: `Store::phone_items`, `Store::phone_going`, their shared `phone_going_in`, and the two narrow structs |
| `src-tauri/src/host/tasks/items_tests.rs` | the test of AC3 (it has the fixtures for going runs and Plans) |
| `src-tauri/phone-web/app.js`, `index.html`, `app.css` | the Việc section, the descriptor-driven PIN form, the refusal sentences |
| `e2e/phone-web.spec.ts` | the page ACs |

**Not changed:** `item_check`, `item_close_by`, `item_written`, `status_of`, `ErrorBody`, `ErrorCode`, `roles.rs` and its enumerating test (AC5), `host/server.rs`, `store/items.rs` (so the AC36b scan at `store/items.rs:813` still reads the same `item_going`), `sw.js` (network first: the new `app.js` arrives at the next load, no cache name change), the gate and proposal paths (they keep `by = phone:{name}`, `phone_web.rs:424`: the parent forbids changing them in this step).

### 12.2 The phone decider (3.7)

In `host/tasks/items.rs`, beside `from_proven_key`:

```rust
/// A paired phone, by the id of the device whose token the phone page checked (`phone_device_use`), never its name. `item_check(by, true)`
/// accepts it only while that id is a row of `phone_devices`. One non-test caller: the close of the phone page (`phone_web.rs`).
pub(super) fn phone(device_id: &str) -> ItemDecider {
    ItemDecider { by: format!("phone:{device_id}"), id: device_id.into() }
}
```

`pub(super)` is the `tasks` module, which is narrower than `from_proven_key`'s `pub(in crate::host)`: `server.rs` cannot call it. The struct comment at `:21-22` ("the only way to make a Desktop is `from_proven_key`") stays true. The header at `:5-6` changes to: "It has two non-test callers: the `item.close` arm of `server.rs` and the close of the phone page (`phone_web.rs`)."

**How the id reaches it (security m1).** `phone_web_call` gets a `PhoneDevice` (`host/store.rs:708`) from the token's hash (`phone_web.rs:579-580`). Today it passes `&device.id` and `&device.name` to the route as two `&str`, which a later edit could swap. Instead, `phone_web_route` and `phone_web_decide` take `device: &PhoneDevice` and read `device.id` or `device.name` where they need them (the gate and proposal code keep `phone:{device.name}` and `PHONE_WEB_PREFIX{device.id}` as today: same values, same output). The close takes the struct, never a string:

```rust
/// The close of a Việc by this phone, after the body and the PIN passed. `device` is the row the token proved (`phone_device_use`); only its
/// id is used.
fn phone_web_close(&self, device: &PhoneDevice, id: &str, shown: ItemStatus, rev: u32) -> Result<Reply, Reply>
```

It builds `ItemDecider::phone(&device.id)` and calls `self.item_close_by(id, &by, shown, rev)` once. A newtype `DeviceId` was weighed and dropped: `PhoneDevice` already is the token-proven value, and a `PhoneDevice` is made only by the store's reads (`store.rs:1884`, `:1895`, `:1903`). Tests call `phone_web_close` directly for the "revoked before the close" case (AC14): pair, read the `PhoneDevice` with `store.phone_device_use(&sha256_hex(&token), false)`, delete it with `store.phone_device_delete`, call `phone_web_close`. No test-only hook is needed.

### 12.3 `POST /v1/decide` with `kind: "item"`

**Body, read before the PIN.** `phone_web_decide` reads the body into one enum by one function, which is the one place that lists the kinds the path accepts (3.8 point 1):

```rust
/// What a phone asks to decide, read from the body before the PIN is looked at. The one list of kinds: V1-7 adds its own arm here.
enum Asked { Proposal { id: String, approve: bool, pin: String }, Gate { id: String, approve: bool, pin: String }, Item(PhoneClose) }

impl Asked {
    /// The PIN the block below compares, for every kind.
    fn pin(&self) -> &str
}

/// `{kind: "item", id, shownStatus, shownRev, pin}` and no other key. (Not `ItemClose`: that name is the Desktop's command type in
/// `host_proto`, which `phone_web.rs` imports with `*`.) No `Debug`: nothing can print it, the PIN included.
#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct PhoneClose { #[serde(rename = "kind")] _kind: String, id: String, shown_status: ItemStatus, shown_rev: u32, pin: String }
```

*As built* (`phone_web.rs:137-182`): the proposal and gate arms also keep the parsed `body: Value`, because their kind code still reads `profileRev`, `head`, `stamp` and `textHash` from it; `Asked::read` is the one function that reads the body (`:160`).

(`_kind` is declared so that `deny_unknown_fields` accepts the key; it is never read, and the underscore keeps `dead_code` quiet under `-D warnings`. `pin` is read: the PIN block compares `asked.pin()` for every kind (code review 8; *as built*, `:484`), so the item's PIN comes from the typed body and the proposal's and gate's from `body["pin"].as_str().unwrap_or_default()` as today.)

For `proposal` and `gate` the reading is today's (`:395-399`: a bool `approve`, a non-empty `id`) and so are their 400 words. For `item`: `serde_json::from_value::<PhoneClose>` of the body, then `super::items::id_ok(&c.id)` (1 to 64 bytes, the close's own check). **Any failure is the fixed answer** `fail(400, "the body is JSON: {kind: \"item\", id, shownStatus, shownRev, pin}")`, with no `code`, before the PIN mutex is taken, so no try is counted and nothing is read (AC13). The parse error is dropped with `map_err(|_| ...)` and never logged or put in the answer (security m4): serde's own words quote the value they refused (an unknown variant names it), and a PIN sent as a number would be named in them. What `deny_unknown_fields` and the typed fields refuse: an `approve` key with any value (also `null`), a `device` or `by` key, any other key, a `shownStatus` outside the six words, a `shownRev` that is negative, fractional or over `u32::MAX`, and a missing `pin`. Unlike the gate path (where a missing `pin` is read as empty and counted as a wrong PIN), a missing `pin` here is a bad body: the page always sends one.

**Then the PIN block, unchanged and shared** (`:400-423`): the home network, no PIN, locked, the compare of `asked.pin()` under the PIN mutex, the count over all phones and kinds, the reset on a right PIN. The mutex is released before the kind is handled, as today. Nothing of the Việc is read before this block passes, so an unknown Việc id gets the PIN refusals, never 404 (AC12 e). `phone_web_close(` is called once in production, inside `phone_web_decide`, after the block (the scan of 12.5 holds both).

**Then the close** (`phone_web_close`), in this order:

1. `store.item_device_paired(&device.id)` false: `403 not_paired` (the same check `item_close_by` makes first; done here so that a revoked phone learns nothing of the Việc from step 3).
2. `shown` not `doing` or `review`: `400 not_closable` (no read).
3. **D14, the phone's own going check:** a private helper `fn phone_web_open(&self, id: &str, shown: ItemStatus) -> Result<Option<Reply>, Reply>` holds the only `store.phone_going(id)` call (12.4). Going: it reads `store.item_gate(id)` and returns `404 not_found` when gone, `409 changed` with `now` when the status differs from `shown`, else `409 going`; not going: `None`. On `Some`, nothing is written and `item_close_by` is not called. The `Exists` row below calls the same helper, so `phone_going(` has one production call.
4. `item_close_by(id, &ItemDecider::phone(&device.id), shown, rev)`, its refusals mapped by the table below.

Any store error in steps 1 and 3, and in the reads after a refusal in the table, is a 500 with no code. *As built* (`close_fault`, `phone_web.rs:580-583`): the answer is one fixed sentence, `tr("host chưa đọc hoặc ghi được Việc lúc này; hãy thử lại hoặc mở ikeTerm", "the host could not read or write the Việc now; try again or open ikeTerm")`, never the store's words (they may name a table or a column); the store's words go to the event log as `phone.close_failed` `{device, id, reason}`, ids only besides the reason.

Success: log `phone.web_decided` `{device, kind: "item", id}` (no `approve`), answer `200 {message: tr(format!("Đã đóng {key}."), format!("{key} closed.")), state: "done"}` with the Việc's key from the returned `WorkItem` (a host-made `VIEC-n`, not owner text; code review 6: "Việc" alone reads like the gate sentences).

**The window of step 3.** The D14 check is made outside the start lock: `item_close_by` takes that lock itself (`items.rs:383-386`), and it is a plain `Mutex`, so `phone_web_close` cannot hold it around the call. A workflow run or Plan that starts between step 3 and the write is not seen by the phone rule; `item_going` inside the close still sees a lần chạy that is going. A run started in that window then meets V1-5's rule **only when its first stage is automatic**: that stage's first step is refused by G6 and the run fails (V1-5 12.7). **A first stage that is `manual` runs nothing** (`engine.rs:716-717`, `manual_pass`), so no step meets G6: the run stays `running` on the closed Việc until the Desktop calls `wfrun.stage_done` (or cancels the run). A Plan approved in the same window behaves the same, as the build review found: it may stay open on the closed Việc rather than fail. This is the AC27 gap the PM accepted for the Desktop (V1-5 12.7), now also reachable through the race between a phone close and a Desktop start, narrowed to a few milliseconds. Holding it fully would need a change to `item_close_by` (a phone rule under the lock), which the spec keeps unchanged.

**Refusals of `item_close_by`: classified after the fact, with reads that exist, never by message text** (the messages follow the app language, `tr`). `item_close_by` refuses in this order: decider, id, `move_kind`, audit key, (under the start lock) decider again, going, the compare-and-set write. `phone_web_close` maps its `ErrorBody` and answers through `refuse(status, code, message)` (`:127-129`); `status_of` and V1-1's types are untouched (R3 closed):

| `ErrorBody.code` from `item_close_by` | Read made after the refusal | Answer |
| --- | --- | --- |
| `InvalidArgs`, and `shown` is not `doing` or `review` | none (the id was checked in the body; `move_kind(shown, Done)` is the refusal) | `400 {code: "not_closable"}`, words `tr("điện thoại chỉ đóng được Việc Đang làm hoặc Chờ duyệt", "a phone closes only a Việc in Đang làm or Chờ duyệt")` |
| `InvalidArgs`, and `shown` is `doing` or `review` | none | 500, no code, the fixed sentence of `close_fault` (no store text; *as built*, `phone_web.rs:605-607`): `from_store` (`host/tasks.rs:183-189`) turns any store text that does not start with `database` or `host.db` into `InvalidArgs`, so on this path an `InvalidArgs` with a closable `shown` is a store or audit fault, not a refusal of the phone. *As built, the `not_closable` row above never reaches this table*: `phone_web_close` refuses a non-closable `shown` itself (step 2) before `item_close_by` |
| `NotFound` | none | `404 {code: "not_found"}`, the host's words (`không có Việc này`) |
| `Forbidden` | `store.item_device_paired(device)` | `false`: `403 {code: "not_paired"}`, `tr("máy này không còn được gắn", "this phone is no longer paired")`. `true`: `403 {code: "audit"}`, the audit refusal's own fixed words (`tasks/audit.rs:57`: a fixed text that never holds the key store's words). A store error: 500, no code |
| `Exists` | `phone_web_open(id, shown)`, and when it returns `None`, `store.item_gate(id)` (the status and whether a repo is set: no text of the Việc is read on this path); a failed read is a plain 500 with no code | going: the helper's answer (gone `404 not_found`, status differs `409 changed` with `now`, else `409 going`). Not going: gone `404 not_found`, else `409 {code: "changed", now}` |
| anything else | none | 500, no code, the fixed sentence of `close_fault` (*as built*; the store's text goes to the log only) |

**`now` is one of three words (security N2: the page has three sentences, so it gets no more):** `done` for Xong, `cancelled` for Đã hủy, `other` for any other status. A phone that sends any id after a right PIN therefore learns only whether that Việc is closed, cancelled or neither.

`Forbidden`, `Exists` and `NotFound` come only from the task layer on this path (`from_store` gives `Internal` or `InvalidArgs`, never these three), so those rows cannot be a store fault in disguise.

Why the `Exists` rule is sound. `item_written` checks going before the compare-and-set, so `Exists` is "going" or `Changed`. A different status now is always `changed`, whatever refused. With the same status: going now means the refusal was almost surely the going check; not going now means the revision moved at the same status (for example Đang làm, Chờ duyệt, Đang làm again), or the lần chạy ended between the refusal and the read, or the `rev` is `u32::MAX` (the write's own clause, `store/items.rs:346`). All of those answer `changed`, and the page reloads. One rare mislabel is left: a request whose revision is stale, at the same status, while a lần chạy is going, answers `going` instead of `changed`. Either word refuses, writes nothing and reloads the page, which then shows the row without "Đóng".

**Races left, all harmless.** `now` is read after the refusal, so it can be newer than the state that refused (it is informational, 3.3). If the device is revoked between an audit refusal and the pairing read, the answer is `not_paired` instead of `audit`; both refuse and write nothing. A revoke after `item_close_by`'s second decider check and before its write transaction is not seen and that one close passes (2.3, security N1). In tests the first two are deterministic: AC14 deletes the device first, and AC17-B keeps it paired.

**Order of refusals a hand-made request can see** (*as built*, read in `phone_web_decide` `:472-503`, `phone_web_close` `:548-562`, `phone_web_open` `:567-576`, `phone_web_refused` `:587-611`, and `item_close_by` `items.rs:405-414`; the design's list and the code agree): bad body (400, `Asked::read` before the PIN mutex), PIN block (`lan`, `no_pin`, `locked`, then `wrong_pin` or `locked` on the fifth; it compares `asked.pin()` for every kind, `:484`), `not_paired` (`item_device_paired`, `:549`), `not_closable` (`shown`, `:552`; before the Việc is read, so a `todo` request for an id that does not exist is 400 `not_closable`, not 404), the D14 check (`phone_going`: when open, `not_found`, `changed` or `going`, `:555`, `:571-575`), then `item_close_by`'s own order: decider again (`not_paired`), `audit` (the key, `items.rs:409`), under the start lock decider again (`not_paired`), `going` (V1-1's `item_going`), the compare-and-set (`changed` or `not_found`).

**Contract for the page and QA:**

```ts
// request
type ItemCloseBody = { kind: "item"; id: string; shownStatus: "doing" | "review"; shownRev: number; pin: string }; // exactly these keys
// answers
type Ok = { message: string; state: "done" };                                  // 200
type Refusal = { error: string; code?: string; left?: number; now?: "done" | "cancelled" | "other" }; // 400/403/404/409/423; 401 has no code
// codes for kind "item": not_closable (400), not_paired | audit | lan | no_pin | wrong_pin (403, with left) , locked (423), not_found (404),
// changed (409, with now), going (409). A 400 without code is a bad body: exactly
// {"error":"the body is JSON: {kind: \"item\", id, shownStatus, shownRev, pin}"}.
// overview additions: items?: PhoneItem[]; itemsCut?: boolean; itemsError?: true (items and itemsCut absent then)
type PhoneItem = { id: string; key: string; title: string; status: "doing" | "review" | "todo"; rev: number; newest: { state: "new" | "running" | "succeeded" | "failed" | "cancelled" } | null; going: boolean };
```

### 12.4 The `items` key of `GET /v1/overview`

**One store read, made for the phone, that never builds a `WorkItem` or an `ItemCard`** (in `host/store/item_view.rs`, which already holds `effective_state`, `ROOT_RUN` and `capped`):

```rust
/// One Việc as a paired phone sees it (V1-6, Q13 = a): these seven fields and nothing else. Built only by `phone_items`, from the columns it
/// selects: no other field of a Việc is ever read into it.
#[derive(Serialize)]
pub(in crate::host) struct PhoneItem { pub id: String, pub key: String, pub title: String, pub status: ItemStatus, pub rev: u32, pub newest: Option<PhoneNewest>, pub going: bool }
#[derive(Serialize)]
pub(in crate::host) struct PhoneNewest { pub state: TaskObserved }

/// The Việc a phone lists: Đang làm and Chờ duyệt first, then Chưa giao, newest change first inside each group, at most `cap`; and whether any
/// was left out. Two statements under one hold, whatever the number of rows: the rows, then which of them are going for the phone (D14).
pub(in crate::host) fn phone_items(&self, cap: u32) -> Result<(Vec<PhoneItem>, bool), String>

/// D14: whether the phone may not close this Việc now because work of it is open. The same statement as the list's (`phone_going_in`).
pub(in crate::host) fn phone_going(&self, item_id: &str) -> Result<bool, String>

/// The ids of `ids` (a JSON array) that are going for the phone: `item_going`'s three branches, a linked root's workflow run in `running`, or
/// a linked root's Plan in `approved` or `running` (D15: not `proposed`, which runs nothing).
fn phone_going_in(c: &Connection, ids: &str) -> Result<HashSet<String>, String>
```

The statement of the rows (one, with `cap + 1` as the limit, then `capped(v, cap)`). **The page is chosen first, then the newest Lượt giao is read for those rows only** (code review 3: the reviewer measured 23 ms for the one-level form against 2.6 ms for this one at 3000 Việc):

```sql
SELECT p.id, p.key, p.title, p.status, p.rev,
       (SELECT t.desired || char(31) || t.observed || char(31) || COALESCE({ROOT_RUN}, '')
          FROM tasks t WHERE t.work_item_id = p.id ORDER BY t.created_at DESC, t.rowid DESC LIMIT 1)
  FROM (SELECT id, key, title, status, rev, updated_at FROM work_items
         WHERE status IN ('doing', 'review', 'todo')
         ORDER BY CASE status WHEN 'todo' THEN 1 ELSE 0 END, updated_at DESC, id DESC
         LIMIT ?1) p
 ORDER BY CASE p.status WHEN 'todo' THEN 1 ELSE 0 END, p.updated_at DESC, p.id DESC
```

The outer `ORDER BY` repeats the inner one: SQLite does not promise to keep a subquery's order.

`ROOT_RUN` (`item_view.rs:23`) gives `run id \x1f run state`; only its state is used. The newest Lượt giao is picked by the card's own rule (`created_at`, then `rowid`, `item_view.rs:229`) and its word by `effective_state` (`:35-47`), so the phone and the Desktop card say the same word for the same Việc (a test compares them, AC1). A status or a state this host does not know is an error, as on the board (`item_view.rs:581`). The order "newest change first" is the board's (`updated_at DESC, id DESC`, `store/items.rs:241`). The cap is 30, and closable rows come first by construction, so a Chưa giao row never pushes a closable one out (D11). `itemsCut` is the `capped` flag: true when a 31st row exists in either group.

**`going` (D14).** In the same hold, one more statement, `phone_going_in`, over the ids of the rows (a JSON array, as `cards_in` passes them, `item_view.rs:115`):

```sql
WITH {CHAIN}
SELECT ch.item FROM chain ch JOIN executions e ON e.task_id = ch.task WHERE e.observed IN ('starting', 'running')
UNION SELECT r.item FROM roots r JOIN wf_runs w ON w.task_id = r.root WHERE w.state = 'running'
UNION SELECT r.item FROM roots r JOIN plans p ON p.task_id = r.root WHERE p.state IN ('approved', 'running')
```

`CHAIN` (`item_view.rs:11-14`) defines `roots` (the linked roots) and `chain` (the roots, the steps of their runs and the steps of their Plans). The first branch is `item_going`'s rule (`store/items.rs:438-442`), the predicate statement (6) of `cards_in` already uses (`:193`). The second and third are D14: a run in `running` (`RunState`, `host_proto/task.rs:71`; also waiting at a stage gate) and a Plan in `approved` or `running` (`PlanState`, `:60`; not `proposed`, D15, and not `done`, `failed`, `cancelled`). A row is `going` when its id is in the answer. `Store::phone_going(id)` runs the same function with a one-id array, so the list and the close cannot drift. It reads no text of a Việc.

One reading of D14, stated: **any** linked root's run in `running` counts, not only the newest run's (a superset; in practice one run per root is running at a time). A Plan counts in `approved` and `running` only (D15): a `proposed` Plan runs nothing and may stay so forever.

Options weighed: (a, chosen) this one batch statement: constant statement count, one snapshot with the rows, keeps `item_view.rs`'s header true ("a number of statements that does not depend on the number of Việc", `:1-2`), and one text for the list and the close. Its first branch is a second text of `item_going`'s rule; AC3 asserts that a row's `going` is true whenever `item_going` is. (b) Call `item_going` per row plus the two D14 reads: no new copy of V1-1's rule, but up to 90 statements per refresh and several snapshots. (c) Move `item_going`'s statement into a shared `going_in` under one hold: it edits `store/items.rs` and the AC36b scan, which reads `item_going`'s body and wants at least 100 characters (`store/items.rs:813-817`).

**In the overview** (`phone_web.rs:675-689`): after the existing object is built, `match self.store.phone_items(30) { Ok((items, cut)) => { v["items"] = json!(items); v["itemsCut"] = json!(cut); } Err(_) => v["itemsError"] = json!(true) }` (code review 1). **A failed read leaves `items` and `itemsCut` out and sends `itemsError: true`**, so the page shows one line, "Không đọc được danh sách Việc. Xem trong ikeTerm.", and the rest of the overview (gates, proposals) still answers. Today any failed read in the overview makes it 500, which would also take away gate approvals; a broken Việc row must not do that. The error text is not sent (it is the store's, and may name a column). Nothing is logged for it (the overview is polled every 10 seconds); the Desktop board reads the same rows and shows the same store error. `itemsCut` is always a boolean when present. Both keys are added on the loopback port and on the home network's port alike (Q16 = a, AC29); `canDecide` and `why` are today's per-port values.

**Why this cannot copy a card field by accident.** The statement selects five columns of `work_items` and one string per row. The struct has seven named fields and `derive(Serialize)` with no `flatten`. `phone_web.rs` serializes `PhoneItem` only. No `WorkItem` or `ItemCard` exists on the path. AC1 (canaries over the whole overview text) is the check; AC6 pins the one caller.

### 12.5 Scan tests (AC6, AC7, AC9, AC22-B)

All in `host/tasks/items.rs`'s test module, with its `prod_sources()` and `calls()` (`:1527-1548`). `calls()` matches substrings, so the new names avoid `item_board(`, `item_list(`, `item_get(`, `item_close_by(` inside them (`phone_items(`, `phone_going(`, `phone_going_in(` and `phone_web_close(` do; `phone_going(` is not a substring of `phone_going_in(`). The order of `sources()` follows `read_dir`, which differs by platform, so the new assertions compare **sorted** vectors.

- **AC9, `the_status_of_a_viec_is_written_only_where_g4_and_g5_allow` (edited):** `item_close_by` gives `[("host/server.rs", 1), ("host/tasks/phone_web.rs", 1)]` sorted; `ItemDecider::from_proven_key` stays `[("host/server.rs", 1)]`; new `ItemDecider::phone` gives `[("host/tasks/phone_web.rs", 1)]`; the `phone_web.rs` text contains `ItemDecider::phone(&device.id)` (the token-proven row's id, not its name); **`phone_web_close` gives `[("host/tasks/phone_web.rs", 1)]`, and that one call is inside the body of `fn phone_web_decide` (the text from `fn phone_web_decide` to the next `\n    fn `) and after the last `phone_web_pin_wrong(` in it** (security m1: the close is reached only after the PIN block); `item_status_write` and the "only the close passes Done" check are unchanged. The messages say "two callers".
- **AC6 (new test, `the_phone_reads_viec_only_through_its_own_read`):** `phone_items` and `phone_going` each give `[("host/tasks/phone_web.rs", 1)]`, and no entry of `calls(&files, "item_board")` is `host/tasks/phone_web.rs`.
- **AC7 and AC22-B (one new test, `the_phone_chat_and_the_rules_read_no_viec`):** `host/tasks/phone.rs`, `host/tasks/phone_ops.rs` and `host/tasks/phone_gateway.rs` (code review 9) hold none of `WorkItem`, `item_get(`, `item_list(`, `item_board(`, `item_close_by(`, `work_items`, `.criteria`, `ItemStatus::`, `item.moved`; `host/tasks/monitors.rs` and `host/tasks/reactions.rs` hold none of `ItemStatus::`, `item.moved`, `WorkItem`. The test asserts that all five files were found. A grep of the five finds none of these words today. This replaces the first draft's "the list of files at `items.rs:1580` gains these files" (12.10, point 1; AC7 and AC22-B in section 5 are edited to say so).

### 12.6 The page (`src-tauri/phone-web/`)

**`api()`** (`app.js:42`) also passes `now` from the answer: `{ code: data.code, left: data.left, now: data.now }`. **`said()`** (`:18`): the chat sentence for a 400 ("Tin nhắn trống hoặc quá dài.") applies to `path === "/v1/messages"` only; any other 400 without a code falls to "Lỗi 400." (today a bad decide body would show the chat sentence).

**One PIN form, driven by a descriptor** (3.8 point 2). `ask(d)` takes:

```js
/** One thing the PIN confirms. lead: the words before the title; title: the thing's own text (set as text, inside a <bdi>); ok: the button's
 * word; send: the body without the PIN; said(err): the page's sentence for a refusal of this kind, or undefined to use CANNOT. */
ask({ lead, title, ok, send, said })
```

- `#decide-what` gets `lead` as a text node and `title` in a `<bdi>` (so a title cannot reorder the key before it, also in the form). For an item, `title` is the cleaned title (below). For a gate or a proposal, `lead` is `"Duyệt: "` or `"Từ chối: "` and `ok` is `"Duyệt"` or `"Từ chối"`, so the text is byte for byte today's (`e2e/phone-web.spec.ts:200`, `:215`).
- Submit sends `{ ...d.send, pin }`. For a gate or a proposal `send = { kind, id, approve, ...(approve ? bind : {}) }`, so the bodies equal today's (`:209-211`, `:288`, `:310`).
- A refusal: `wrong_pin` as today (keeps the form, "PIN sai. Còn N lần thử."); otherwise `endAsk()`, then `d.said?.(err) ?? CANNOT[err.code] ?? err.message` as text, then `overview()`. The gate and proposal descriptor's `said` gives today's two sentences for `decided` and `not_found` (`app.js:323`).
- `decidable()` builds its descriptor from what it has today; `decidables`, `proposalLine` and `gateLine` do not change their output.

**The cleaned title (security m2).** A copy of `cleanText`'s character set (`src/lib/viecGive.ts:63`, `:75`), in `app.js`:

```js
/** The format characters of `steprun::is_format`, as src/lib/viecGive.ts FORMAT: a title is shown without them, and without control characters. */
const FORMAT = /[­​-‏‪-‮⁠-⁤⁦-⁯﻿]/g;
const plain = (s) => String(s ?? "").replace(/\p{Cc}/gu, (c) => (c === "\n" || c === "\t" ? c : "")).replace(FORMAT, "");
```

*As built* (`app.js:345-347`): `plain` keeps a new line and a tab, exactly as `cleanText` does, so the two copies of the set stay one rule. A host title has no line break or tab anyway (`items.rs:114-116`). `plain(it.title)` is what the row's `bdi.viec-title` and the PIN form show; the `<bdi>` stays as well (an Arabic or Hebrew title still reorders inside itself, not around it). `plain` is applied to the Việc's title and key only; gate and proposal texts are shown as today (AC18's frozen texts). The host keeps the title as stored: this is display only, and the host's validation is V1-1's (R10).

**The Việc section** (in `index.html`, after "Gate đang chờ" and before "Lần chạy": things to act on come first). Element ids are the contract with Q1; the table is *as built* (`index.html:67-74`, `app.js:349-430`):

| Element | Id or class | When |
| --- | --- | --- |
| section wrapper | `<section id="items-section" hidden>` (**`hidden` in the markup**, security m3) | shown only when `Array.isArray(r.items)` or `r.itemsError === true` (absent: old host, no line at all) |
| read error line | `<p id="items-error" class="error" hidden>` with its text in the markup, "Không đọc được danh sách Việc. Xem trong ikeTerm." (code review 1); no `role="alert"` (it is a state of the list, polled every 10 seconds, not an event to announce) | shown only when `itemsError === true` and no `items`; no row, no other line |
| heading | `h2` inside it, "Việc trên bảng" | with the section |
| list | `ul#items` | the rows in the host's order (the page does not sort) |
| empty or nothing-to-close line | `<p id="items-empty" class="muted small" hidden>`, text set by the script | `items: []`: "Không có Việc nào đang làm, chờ duyệt hay chưa giao."; rows but none in `doing` or `review`: "Chưa có Việc nào đóng được từ đây."; else hidden |
| cut line | `<p id="items-cut" class="muted small" hidden>` with its text in the markup, "Còn Việc khác không hiện ở đây. Xem đủ trong ikeTerm." | shown only when `itemsCut === true` |
| row | `li.viec` with `data-id` | one per element of `items` |
| key | `span.viec-key` | text `key` |
| title | `bdi.viec-title` | text `plain(title)` (a `bdi` computes `unicode-bidi: isolate`) |
| status line | `small.viec-state` | `"Đang làm"`, `"Chờ duyệt"` or `"Chưa giao"`, then `" · Lượt giao: "` and `stateText(newest.state)` or `"chưa có"` |
| going line | `small.viec-going` | only for `doing` or `review` with `going: true`: "Còn Lượt giao, quy trình hoặc kế hoạch chưa xong: dừng hoặc chờ xong ở ikeTerm trước khi đóng." (the EM's words; D14 adds a run waiting at a stage gate and a Plan between steps) |
| close button | `button.viec-close` inside `div.row`, "Đóng" | only when status is `doing` or `review`, `going` is false and `canDecide` is true |

The key, the title and the status line are siblings in that order, all set with `textContent`; no row has a link or an `href`. "Đóng" calls `ask({ lead: "Đóng " + plain(it.key) + ": ", title: plain(it.title), ok: "Đóng Việc", send: { kind: "item", id: it.id, shownStatus: it.status, shownRev: it.rev }, said: (err) => closeSaid(err, plain(it.key)) })`. The descriptor is built from the row object of the overview that drew the button.

**No overview read while the close form is open (security N3, code review 7).** The timer already stops (`app.js:464`). The two other paths that call `overview()`, the tab button (`:472`) and `visibilitychange` (`:479`), skip it while **an item** is being decided (*as built*: `const closing = () => deciding?.send?.kind === "item"`, `:343`). **A refresh already in flight when the close form opens does not redraw the rows under it** (*as built*, `:441-443`: after the answer arrives, `overview()` returns before drawing anything when `closing()`). So the list under the close form never changes while the PIN is typed, and the revision sent is the one on screen (AC20). **Gates and proposals keep today's behaviour** on purpose: the existing test "a phone that cannot decide is never asked for its PIN…" (`e2e/phone-web.spec.ts:223-228`) opens a proposal's form, taps "Chat" then "Tình hình", and expects the reload to close the form because the host now says `locked` (`app.js:347-348`). A guard for every kind would break that test, which AC18 says passes unmodified. A gate or proposal approval is bound by its own fields (`profileRev`, the push gate's head, stamp and text hash), not by a revision the reload could change.

**Mixed old and new files (security m3, code review 4).** The service worker falls back to a kept copy file by file (`sw.js:33-44`), so a new `app.js` may run with an old `index.html`, and an old `app.js` with a new one. Therefore: (1) `overview()` draws the Việc list **last**, after the runs and Tasks (`:349-350`), and returns from that step when `$("items-section")` is `null`, so the gates, proposals, runs and Tasks are drawn and nothing throws; (2) `#items-section` carries `hidden` in the markup, so an old `app.js`, which never touches it, shows no empty section; (3) the PIN form uses only ids the old `index.html` has (`decide-form`, `decide-what`, `decide-ok`, `pin`, `decide-error`, `decide-done`); the `<bdi>` is made by the script.

**The reason line** stays the page's one line, `#decide-note` (`CANNOT[why]`). Its `waiting` also counts every row in `doing` or `review`, **going rows included** (*as built*, `app.js:448`: `(r.items ?? []).filter(closable)`, where `closable` is the status alone): it shows when `canDecide` is false and a proposal, a gate or a row in Đang làm or Chờ duyệt is listed. A list of `todo` rows alone adds nothing to it (12.10, point 6).

**`closeSaid(err, key)`** (Vietnamese literals, D7; the row's key in place of "Việc này", so no sentence reads like the gate sentences "Việc này đã được quyết định." and "Việc này không còn chờ.", code review 6):

| `code` | Sentence (`{key}` is the row's key, e.g. `VIEC-12`) |
| --- | --- |
| `changed`, `now: "done"` | "{key} đã xong rồi." |
| `changed`, `now: "cancelled"` | "{key} đã bị hủy trong ikeTerm." |
| `changed`, `now: "other"` | "{key} đã đổi. Xem lại danh sách." |
| `going` | "{key} còn Lượt giao, quy trình hoặc kế hoạch chưa xong. Dừng hoặc chờ xong ở ikeTerm trước." (the EM's words) |
| `not_found` | "{key} không còn trên bảng." |
| `not_paired` | "Máy này không còn được gắn. Gắn lại bằng một mã mới." |
| `not_closable` | "{key} không đóng được từ điện thoại: chỉ đóng được Việc Đang làm hoặc Chờ duyệt." |
| `audit` | "Host chưa ghi được bản ghi lúc này. Mở ikeTerm rồi thử lại." |
| `lan`, `no_pin`, `locked` | `undefined`, so `CANNOT` gives today's sentences |
| a 401 | handled in `api()` as today (pairing screen, "Máy này đã bị thu hồi…") |

`app.css`: the rows reuse `ul li`, `ul li small`, `.row`, `.muted`, `.small`; at most one rule for `.viec-key` (a weight or the monospace of `pre.detail`, with the existing variables). No new colour. **No kill-switch action, placeholder or generic "actions" key** (3.8 point 3).

**Sandbox draft: the EM's call.** `CLAUDE.md` step 4 drafts UI previews in `docs/ui-sandbox/` first. The architect's view: the section only reuses the page's existing row, line and button styles, so a draft adds little. If the EM wants one, it is made before P1 by the EM or `frontend-engineer` (`docs/ui-sandbox/2026-12-13-phone-viec.html` and its README line), not by `rust-engineer`.

### 12.7 Old and new together

| Page | Host | What happens |
| --- | --- | --- |
| new | new | the section, the close |
| old (kept by the service worker) | new | the old `app.js` reads named keys only; `items` and `itemsCut` are ignored; it never sends `kind: "item"` (AC23, AC24) |
| new (kept copy) | old | no `items` key: the section stays hidden and nothing is sent. A hand-made `kind: "item"` gets 400 with no code before the PIN (`phone_web.rs:397`) |
| old | old, kept alive by the phone page after an update | the old page with no section (`lifecycle.rs:257`; R12, Q17 = a; AC27 records it) |
| new | new, the list unreadable | `itemsError: true`: the section with its one line; gates and proposals as usual (AC4, AC19) |
| new `app.js`, old `index.html` (mixed kept copies) | new | no `#items-section`: the Việc step is skipped, drawn last so nothing before it is lost; gates, proposals and the PIN form work (AC23, Q1 test) |
| old `app.js`, new `index.html` (mixed kept copies) | new | `#items-section` stays hidden by its markup; the old script works as before (held by the markup check of AC23; the old script itself cannot be loaded by Playwright, AC27 manual) |

### 12.8 Tests by AC and owner

**Host (R1, `rust-engineer`; one test per AC, named below so the reviewer can find each; run each with `cargo test --manifest-path src-tauri/Cargo.toml --lib <name>`).** Fixtures: `on`, `pair`, `set`, `decide`, `get`, `post`, `call` (`phone_web.rs:804-980`); the Việc made with `super::super::items::test_desktop(&dir)` as decider (path from the test module of `phone_web.rs`); a `ItemDecider::phone` built in tests is not a production caller (the scan cuts tests).

**Set-ups of the hard cases (code review 2).**
- **Going lần chạy (AC3, AC17-A):** seed a Lượt giao linked to the Việc and an `executions` row with `observed = 'running'` by SQL, as `seed_link` does (`items_tests.rs:88-90`); "ended" is the same row set to `exited`. **For the step of a workflow run, the run itself must end too** (`wf_runs.state` to `done` or `cancelled`): with the run still `running`, D14 keeps the phone's answer at `going`.
- **A run waiting at a stage gate (AC3, AC15, D14):** a `wf_runs` row in `running` whose root is linked and no `executions` row going (through `store.wfrun_create` with a manual stage, as `items.rs` tests seed runs with `NewRun` and `RunStageSeed`, or by SQL); "ended" is `wfrun_cancel_by(.., "desktop")`.
- **A Plan between steps (AC30):** `store.plan_create(&root.id, None, &[Step::new(..)])` on the linked root, then `UPDATE plans SET state = ?` by SQL to `running`, `approved`, `proposed` and an ended state in turn (`store.rs:3145` seeds plans by `INSERT`; the `plans` columns that are `NOT NULL` are `id`, `task_id` (a real `tasks` row), `state` and `created_at`, as R1 verified). No lần chạy going.
- **Unusable audit key (AC17-B):** the `restarted` pattern of `audit_tests.rs:48-69`, `:733-737`. Tasks A on a folder with `audit_source_for_tests(KeySource::Mem(keys))` makes the Việc, moves it to `doing` and pairs the phone; Tasks B is opened on the same folder with the same `keys`; `keys.answer(KeyMode::Locked)`; `phone_web_close` is called on B with the `PhoneDevice` read from B's store. The imports are those of `audit_tests.rs`.

| AC | Test name (in `phone_web.rs` tests unless said) | What the test does |
| --- | --- | --- |
| AC1 | `the_phone_reads_only_the_seven_fields_of_a_viec_and_no_canary` | six statuses with canaries in every field AC1 names and a Lượt giao in a different state each; `items` keys exactly as listed; `newest` exactly `{state}`; the state equals the board card's `newest.state` for the same Việc (`item_board` with the Desktop decider); the whole overview text holds no canary and not the Desktop fingerprint |
| AC2 | `the_phone_list_puts_closable_viec_first_and_cuts_at_thirty` | the four cases (a) to (d); `updated_at` set apart per row so the order is fixed |
| AC3 | `the_phone_going_flag_counts_runs_at_a_gate_and_open_plans` (`items_tests.rs`) | each case of AC3 with its expected value; `going` true whenever `store.item_going(id)` is; `store.phone_going(id)` equals the row's `going` |
| AC4 | `the_phone_list_is_empty_not_absent_and_a_failed_read_says_so` | no Việc, and only Chờ xếp, Xong, Đã hủy: `items: []`; no other route answers an `items` key; a listed Việc whose `rev` is set over `u32::MAX` by SQL (the `seed_rev` pattern, `items_tests.rs:92-94`; only `phone_items` reads it as a `u32`; a task row with an unknown `observed`, as `item_view.rs:584` seeds, would also fail the Tasks list read the overview makes first and give a 500): 200, no `items`, no `itemsCut`, `itemsError: true`, gates still listed |
| AC5 | `a_phone_decider_is_refused_by_every_desktop_read_and_command` | `ItemDecider::phone(<paired id>)` on the three reads, the nine Desktop commands and `wfrun_start_item`: `Forbidden` each; `roles.rs` and its test untouched (diff) |
| AC6 | `the_phone_reads_viec_only_through_its_own_read` (`items.rs`) | 12.5 |
| AC7, AC22-B | `the_phone_chat_and_the_rules_read_no_viec` (`items.rs`) | 12.5 |
| AC8 | `a_paired_phone_closes_a_viec_with_the_pin_and_is_recorded_by_its_id` | a close from `doing` and one from `review`; the row, the audit row (actor `phone`, `decider_id`), `item.moved` with `corr`, `phone.web_decided`; the message names the key; the event log file and the answer hold no title, description or PIN |
| AC9 | `the_status_of_a_viec_is_written_only_where_g4_and_g5_allow` (`items.rs`, edited) | 12.5 |
| AC10 | `the_phone_close_records_the_device_id_never_its_name` | two phones named "Pixel"; a phone named like another device's id; names `desktop` and `phone:dev-x`; a body with a `device` or `by` key is 400 and writes nothing |
| AC12 | `the_pin_rules_come_first_and_are_the_same_for_every_kind` | a loop over `["proposal", "gate", "item"]` for (a) to (f), with a real gate, proposal and Việc, and an unknown Việc id for (e) |
| AC13 | `a_bad_item_body_is_a_fixed_400_before_the_pin` | each malformed body: the exact fixed body, no `code`, the wrong count unchanged, nothing written; `"pin": 123456` and `"shownStatus": "<canary>"` named |
| AC14 | `an_unpaired_or_revoked_phone_closes_nothing` | the four 401 cases and the unauthorized count; then `phone_web_close` with a deleted `PhoneDevice`: 403 `not_paired`, the Việc unchanged |
| AC15 | `a_phone_closes_only_from_doing_or_review_and_never_while_a_run_waits` | `backlog`, `todo`, `done`, `cancelled`: 400 `not_closable`, nothing written, the count reset; `todo` shown as `doing`: 409 `changed` `now: "other"`; a wrong PIN on a `todo` Việc: `wrong_pin`; the stage-gate case of D14: row `going: true`, 409 `going`, nothing written, then 200 after the run is cancelled |
| AC16 | `a_phone_close_is_bound_to_the_status_and_revision_it_showed` | (a) to (d), the Desktop close and the Desktop cancel; two requests at once: one 200 |
| AC17-A | `a_phone_close_waits_for_a_going_lan_chay` | a going lần chạy and a going step of a linked run: 409 `going`; the same request after the run ended: 200 |
| AC17-B | `a_phone_close_is_refused_while_the_audit_key_is_locked` | the set-up above: 403 `audit`, nothing written, no key text |
| AC22-A | `a_phone_close_moves_nothing_else` | the table dump before and after a close (`store/items.rs:1114-1122` pattern), the event kinds after it, `decided_by` starts with `phone:` |
| AC24 | existing | the existing tests of `phone_web.rs` pass unmodified |
| AC25 | grep and existing | `PROTO` is 1, the caps test at `host/tests.rs:2702` unchanged, no store step |
| AC26 | all | the filters above and both clippy commands |
| AC28 | `every_refusal_of_a_phone_close_has_its_code_and_no_title_or_pin` | one request per row of the table in 3.3 (may share AC14 to AC17 fixtures); the body, the `phone.call` row and the events hold neither title nor PIN |
| AC29 | `the_home_network_lists_viec_and_closes_only_where_allowed` | the home network's port on a free port at the address the test finds (as `:903-957`): `items` equal to the loopback's, `canDecide: false`, `why: "lan"`; a close 403 `lan`; with the switch on for that address, the close works |
| AC30 | `a_phone_close_waits_for_a_plan_between_steps` | the set-up above: `going: true`, 409 `going`, nothing written, for `running` and `approved`; `going: false` and 200 for `proposed` (D15) and once the Plan is `done`, `failed` or `cancelled`; the Desktop's `item_close_by` on the `running` state succeeds |
| N4 | `a_paired_phone_is_logged_with_its_name` | the `phone.device_paired` row holds `device` and `name` |

**Page (Q1, `qa-engineer`, `e2e/phone-web.spec.ts`, one test at a time):** AC11 (also: no U+202E or U+200B in the row's or the form's text), AC18 (the existing tests unmodified, plus the item word in the form), AC19 (also the `itemsError` line, and "only `todo` rows" with no gate or proposal waiting), AC20 (also: with the close form open, a tap on "Tình hình" and a `visibilitychange` send no `GET /v1/overview`, counted from `h.calls`; the existing "locked" step with a proposal's form still passes; an overview answer held back by `page.route` and released after "Đóng" is tapped leaves the rows and the form as they were), AC21 (the sentences with the key, `now` as `done`, `cancelled`, `other`), AC23 (the new page with no `items` key; the mixed case served by `page.route` with an `index.html` that has no `#items-section`: no page error, a gate approved with the PIN; and the served `index.html` has `hidden` on `#items-section`). The mock `host()` already answers `h.overview` and `h.decide` (`:24-80`), so Q1 writes against 12.3 and 12.6 now.

**Manual:** AC27, in the V1-9 QA round (the EM).

### 12.9 Risks

- **The classification reads after the refusal** (12.3). Wrong only in the races named there, and both directions refuse and write nothing.
- **A failed `items` read** shows one line (`itemsError`, 12.4), with no detail; the Desktop board shows the store error.
- **Two texts of the going rule** (12.4): `item_going` and the first branch of `phone_going_in`. AC3's test holds the phone's flag true whenever `item_going` is; a later change of `item_going` that widens it without the phone's copy fails AC3.
- **The D14 window** (12.3): a run or Plan that starts between the phone's check and the close's write is not seen by the phone rule. With an automatic first stage the run fails at its first step (G6); with a `manual` first stage it runs nothing and stays `running` on the closed Việc until the Desktop ends the stage or the run, and a Plan approved in the window may stay open the same way. It is the Desktop's accepted AC27 gap, narrowed to milliseconds.
- **D14 does not cover a queued Lượt giao** (desired running, no `executions` row yet): `item_going` counts lần chạy only, and the phone's two extra branches count runs and Plans. The Desktop behaves the same. Its first lần chạy is then checked by G6 at its start (`startable`).
- **The scan matcher counts `name(` only** (`calls()`, `items.rs:1539-1548`). A call through an alias import (`use ... as other`) would not be counted. What still holds: `phone_web_close` is private to `phone_web.rs`, and `item_close_by(` and `ItemDecider::phone(` are pinned by count, so a second phone path still needs a counted call of one of them unless it also aliases them. The reviewers read for aliases.
- **A revoke after the second decider check** (2.3, N1) lets one close pass. It is the device that was paired a moment before, with the right PIN.
- **A stale Plan blocking the phone: resolved by D15.** R1 verified that a `proposed` Plan can stay so forever (only the Desktop decides it, no expiry, and ending or cancelling the root Task does not touch it), while `approved` and `running` end by themselves (`end_plan`, the reconcile at restart). Since a `proposed` Plan does not count for the phone, no Plan can make a Việc closable from the phone never again. What is left: a Plan approved at the Desktop after the phone closed the Việc has its first automatic step refused by G6 and fails visibly (V1-5 12.7); one that starts nothing stays open, as a manual first stage of a run does (12.3).
- **Not verified:** that no existing test calls `phone_web_route` or `phone_web_decide` directly (a grep of `src-tauri/src` finds only the two production call sites, `phone_web.rs:584`, `:722`, so the `&PhoneDevice` signature touches no test); whether an existing test pins the `phone.device_paired` row's shape (N4; AC24 says existing tests pass unmodified); that `test_desktop` and `Tasks::new` are all a Việc write needs from `phone_web.rs`'s tests (the `items.rs` rig at `:539-545` needs nothing more); that `PhoneItem`, `PhoneNewest`, `PhoneClose` and `Asked` clash with nothing (a grep of `src-tauri/src` finds none of the four today); the code reviewer's 3000-Việc timing.
- **The words** (12.6) are the architect's, since the team has no designer. They follow the app's terms (Việc, Lượt giao, Đang làm, Chờ duyệt, Chưa giao) and avoid "việc số N" (Discord) and the page's "Task" heading. The EM or PM may change them before P1 merges; Q1 matches by code and id, and only AC21's sentences would follow.
- **R11 holds:** V1-7 waits for this merge (same `phone_web.rs`, `app.js`, `index.html`).
- **`by = phone:{name}` stays on the gate path** (`phone_web.rs:424`). It is outside this step (the parent forbids changing gates on the page). **Open note (security N7): IKE-317**; as built, gates still record `phone:{name}` (`phone_web.rs:507`). Until then a gate decided by a phone names the device by its name, which is not unique; N4 (the name in the pairing log row) lets an owner map a name back to the devices that had it. Changed 2026-12-31 (IKE-317): a gate and a proposal record `phone:<device id>` too, and the name stands in the `phone.web_decided` line.

### 12.10 Where this section reads or changes the spec

1. **AC7 and AC22-B: a new scan test instead of more files in the list at `items.rs:1580`.** That test is "no module that builds a prompt reads a Việc", with its own words. Adding `monitors.rs` and `reactions.rs` there would hold them to words AC22-B does not name, and adding AC7's two new words would hold `engine.rs` and the others to them. The new test holds exactly the files and words of AC7 and AC22-B. Same checks, different place.
2. **AC10's "a body that names a device (a `device` or `by` key) changes nothing":** it is refused with 400 (`deny_unknown_fields`), which changes nothing. The 3.3 row "body is not `{kind, id, shownStatus, shownRev, pin}`" says the same. A missing `pin` is also a 400 here (no try counted), unlike the gate path.
3. **3.3's "the host's words" for the 400 rows:** the host's words are English and meant for scripts (`app.js:10`), and the page has no i18n. `not_closable` gets its own page sentence (as AC21 asks); a 400 with no code shows "Lỗi 400." once `said()` keeps the chat sentence for `/v1/messages` only. Today a 400 from `/v1/decide` would show "Tin nhắn trống hoặc quá dài.", which is wrong. Proposal: accept.
4. **The title is also isolated in the PIN form** (a `<bdi>` in `#decide-what`), not only in the row (AC11). The form is where the owner reads what the PIN confirms. Gate and proposal titles go in a `<bdi>` too; their text is unchanged, so AC18 holds.
5. **`changed` and `going` are told apart by the status now** (12.3): a different status is `changed` with `now`; the same status is `going` while work of the Việc is open for the phone, else `changed`. A request with a stale revision at the same status while a run is going answers `going`. The table in 3.3 does not order the two causes. AC16 (c) and (d) and AC17-A each have one cause only, so they hold.
6. **The reason line is shared:** `#decide-note` shows when `canDecide` is false and a proposal, a gate or a closable row is offered. AC19 now says the "only `todo` rows" case has no gate or proposal waiting (section 5 edited).
7. **A failed `items` read omits `items` and `itemsCut` and sends `itemsError: true`** instead of failing the overview (12.4; AC4 and AC19 edited).
8. **Not a change, a precision:** `not_paired` comes before `not_closable`, and `not_closable` before `not_found` (12.3, order of refusals).
9. **Two more files than the spec's footprint.** The header and R2 say the build needs `phone_web.rs`, the page, and two edits in `host/tasks/items.rs`; the parent's may-change list (`v1-work-item-spec.md:85`) names `phone_web.rs` and the page's list. This design also adds `Store::phone_items` in `host/store/item_view.rs` (production code: the read the phone gets lives with the read model, beside `effective_state`, `ROOT_RUN` and `capped`) and the AC3 test in `host/tasks/items_tests.rs`. Option weighed: the same read as private SQL inside `phone_web.rs`, which keeps the footprint but puts a second copy of the newest-Lượt-giao rule outside the read model. Proposal: accept the two files.
10. **AC23's first half could not run as written** (Playwright serves the page from the tree, so it cannot load an old `app.js`). Section 5 is edited: AC24 and the manual AC27 hold the old page; AC23 now tests the new page without `items` and the mixed files case.
11. **The gate and proposal code of the page is touched, its output is not.** The parent says "may not change: gates and proposals on the page". 3.8 point 2 already asks the form's words to come from the descriptor, so `ask`, `decidable` and the submit change shape. Their texts and bodies stay byte-identical (AC18), with two differences that are not visible as text: the title in `#decide-what` sits in a `<bdi>` for every kind (point 4), and a 400 with no code from `/v1/decide` says "Lỗi 400." instead of the chat sentence (point 3). If the PM reads the parent's line strictly, the `<bdi>` can be limited to the item kind. The tab and visibility guard of N3 applies to the close form only; applied to every kind it would break the existing "locked" step of `e2e/phone-web.spec.ts:223-228` (12.6).
12. **D14 adds a phone-only rule beside `item_close_by`** (3.1, 3.3, AC3, AC15, AC30). `item_close_by` is unchanged, as 3.7 asks; the phone rule is a check before it, with the window named in 12.3. D15 (EM) narrows its Plan branch to `approved` and `running`, so a `proposed` Plan, which may stay forever, never blocks the phone.
13. **N4 touches the pairing's log row** (the device name added to `phone.device_paired`). Section 6 puts "changing the pairing" out of scope; this changes no behaviour of pairing, only what its log row holds. It is in R1; the EM drops it if the PM reads section 6 strictly.
14. **`now` is reduced to three words** (N2). 3.3, AC15, AC16 and AC21 are edited to `done`, `cancelled`, `other`.

### 12.11 Security (flag: `security-reviewer` must look before merge, `v1-work-item-spec.md:85`)

Questions for the reviewer, in order:

1. **The first phone read of Việc text (R1).** Does `phone_items` let anything but `id`, `key`, `title`, `status`, `rev`, `newest.state` and `going` out (the SQL, the two structs, the one caller)? Is the Chưa giao list, also on the home network's plain http port (Q16 = a), acceptable for imported tickets' titles? Do `tasks` and `runs` of the same overview carry any Việc text indirectly? (V1-5 route A names the Lượt giao by the key and puts the framed description in its prompt; the overview sends Task titles only, `phone_web.rs:680`, and the chat snapshot titles only, `phone.rs:615`.)
2. **Text-only rendering.** Every Việc field goes through `textContent`; the title is cleaned of the `cleanText` character set and sits in a `<bdi>`, in the row and in the form; no link, no `href`, no markup (AC11, m2).
3. **The PIN counter shared across kinds.** The block is one, compares `asked.pin()` for every kind, runs before any read of the Việc, and the body is checked before it without counting; the 400 is a fixed string (m4). The scan pins `phone_web_close(` to one call after the block (m1). Can 12 parallel guesses over mixed kinds exceed five?
4. **Replay.** The compare-and-set on `(shownStatus, shownRev)`; the `Exists` classification and the D14 check by `item_gate` and `phone_going` (no text of the Việc is read). `now` is `done`, `cancelled` or `other` only (N2).
5. **Device id, not name.** `phone_web_close` takes the `&PhoneDevice` the token proved; the scan pins `ItemDecider::phone(&device.id)`; `item_check` requires `phone:<id>` with the same id and a row of `phone_devices` at both checks (and the revoke window of N1, 2.3).
6. **D14 and D15.** The phone's going rule reads only ids and states (`phone_going_in`: a run in `running`, a Plan in `approved` or `running`; a `proposed` Plan does not count); the window between the check and the write (12.3) is the Desktop's accepted gap, narrowed. Is it acceptable that a run or Plan started at the Desktop in the window fails at its first automatic step (G6), or with a `manual` first stage stays `running` on the closed Việc until the Desktop ends it, rather than being prevented?
7. **The home network's port.** Reads carry the list; a close is refused there unless the owner allowed that address, through the same `phone_web_cannot_decide`. The PIN and token travel in clear there when the owner allowed it (R6).
8. **Audit and error texts.** `audit` passes the audit refusal's fixed words; no answer, event or log line holds a title or the PIN; `phone.web_decided` for an item holds `{device, kind, id}`; `itemsError` sends no store text; `phone.device_paired` now holds the device name (N4).
9. **What the phone cannot do.** Only `move_kind(doing|review, done)` passes; no other kind or target exists on the path (AC15); a phone close sets `decided_by = phone:<id>`, which no reader treats as an approval (AC22).

### 12.12 Split and order

**Order.** R1, P1 and Q1 start together (disjoint files; the contract is 12.3 and 12.6). R1 and P1 are pushed **together**, in one commit or back to back, after both checks pass and after `security-reviewer` and `code-reviewer`: the page lives in the host binary, and either half alone is harmless (an old page ignores `items`; a new page hides the section without it), but the security review covers both halves at once. V1-7's phone action starts after this merge. E last.

| Task | Owner | Tier | Files (nobody else edits them in V1-6) | Covers | Security |
| --- | --- | --- | --- | --- | --- |
| R1 the host: decider, `&PhoneDevice` routes, body, close, D14 check, refusal codes, `items` read, `itemsError`, pairing log name, scans, host tests | `rust-engineer` | critical | `src-tauri/src/host/tasks/phone_web.rs`, `src-tauri/src/host/tasks/items.rs`, `src-tauri/src/host/store/item_view.rs`, `src-tauri/src/host/tasks/items_tests.rs` | AC1 to AC10, AC12 to AC17-B, AC22-A, AC22-B, AC24 to AC26, AC28 to AC30, N4 | yes |
| P1 the page: Việc section, cleaned titles, descriptor PIN form, refusal sentences, no reload while the form is open, mixed files | `rust-engineer` (second instance: the files are under `src-tauri/`, as `h3-bot-approval-spec.md:246` did; no React, no shadcn, so `frontend-engineer` has nothing in this step) | standard | `src-tauri/phone-web/app.js`, `src-tauri/phone-web/index.html`, `src-tauri/phone-web/app.css` | AC11, AC18 to AC21, AC23 (the build side) | yes |
| Q1 the page tests | `qa-engineer` | standard | `e2e/phone-web.spec.ts` | the Playwright tests of AC11, AC18, AC19, AC20, AC21, AC23 (second half) | no |
| E docs | EM (the parent spec's row through `product-analyst` if the EM prefers the owner table) | mechanical | `HANDOFF.md`, `PLAN.md` (if a decision line is wanted), `docs/frd/` (generated), the V1-6 row of `docs/v1-work-item-spec.md` | AC27 at V1-9 | no |

**Instructions in short** (details in 12.2 to 12.6):

- **R1.** 12.2, 12.3, 12.4, 12.5, and the host rows of 12.8. Keep `item_check`, `item_close_by`, `status_of`, `roles.rs`, `server.rs` and `store/items.rs` as they are. New host words through `tr(vi, en)`. No `unwrap` on the body. Checks: `cargo test --manifest-path src-tauri/Cargo.toml --lib <name>` for each new test, plus the filters `phone_web`, `the_status_of_a_viec_is_written_only_where_g4_and_g5_allow`, `no_module_that_builds_a_prompt_reads_a_viec`, `no_start_refusal_decider_check_or_link_guard_reads_the_cost_record_or_a_pull_request_column`, `a_decider_that_is_not_an_accepted_desktop_is_refused_and_writes_nothing`; `cargo clippy --manifest-path src-tauri/Cargo.toml --all-targets -- -D warnings`; `cargo clippy --manifest-path src-tauri/Cargo.toml --no-default-features --lib --bin iketerm-host -- -D warnings`; `grep -n "pub const PROTO" src-tauri/src/host_proto/msg.rs`.
- **R1, N4:** `phone.device_paired` logs `{device: d.id, name: d.name}` (`phone_web.rs:618`); check first that no existing test pins that row.
- **P1.** 12.6 exactly: the ids and classes of the table (`hidden` in the markup of `#items-section`), `plain`, the descriptor, `closeSaid(err, key)`, the `api()` and `said()` edits, the item-only guard on the tab and visibility paths, the Việc list drawn last and skipped without its element. The existing gate and proposal texts and bodies must come out unchanged. Check: `rtk proxy npx prettier --check src-tauri/phone-web/app.js src-tauri/phone-web/index.html src-tauri/phone-web/app.css`; the existing page tests one at a time; then Q1's tests once both exist.
- **Q1.** Tests from 12.3, 12.6 and the ACs, against the mock (`h.overview` with `items` and `itemsCut`, `h.decide` answering the codes of 12.3 with `now`). Each body sent is asserted from `h.decided`. AC11: the four titles, `window.__x` unset, `getComputedStyle(title).unicodeBidi === "isolate"` or a `BDI` tag, key and status outside the title element and in order, no `a` or `[href]` in a row. Check: `npx playwright test e2e/phone-web.spec.ts -g "<name>" --workers=1` per test; `rtk proxy npx prettier --check e2e/phone-web.spec.ts`.
- **E.** After the merge: `HANDOFF.md`, the FRD (`node scripts/frd.mjs --check`), the V1-6 row of the parent marked built. Not run by anyone in this step: the full e2e and `npm run check` (CI), AC27 (manual, V1-9).
