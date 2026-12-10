# H3 (IKE-275): manual check with a real Discord account (AC27)

Not covered by any test. Run in the Dev app (`npm run dev:relaunch`) after backing up `~/.iketerm-dev`. Any `claude` run uses `--model claude-haiku-5-5`.

Setup: bot token saved, account paired, bot on; a PIN set and the phone page on (Settings › Integrations › Phone); the phone page open on the phone, tab Tình hình.

1. Ask the bot for a Task in the DM (a small one in the sandbox repo). A card arrives with a code, the line saying where to approve (PIN on the phone page or in the app), and one button: Từ chối. There is no Duyệt button.
2. Type `duyệt <code>` in the DM. Expected: the bot answers with the pointer (PIN on the phone page, tab Tình hình, or the app). No Task is made; the proposal stays pending in Agents › Task.
3. Type `duyệt` alone, then `approve <code>`. Same pointer, nothing made.
4. Ask for a second proposal. Press Từ chối on its card. Expected: "Đã từ chối."; the proposal shows rejected in the app.
5. Ask for a third proposal. Type `từ chối <code>`. Expected: "Đã từ chối.".
6. Ask for a fourth proposal. Open the phone page, tab Tình hình. Expected: it is listed with "từ Discord". Press Duyệt, type the PIN. Expected: the Task is made (not run); the app shows `decided_by` as the phone.
7. Start a real run (haiku) that takes a minute or more. Type `dừng`. Expected: a numbered list with kind, workflow, folder and age; no title, no path.
8. Type `dừng 1`. Expected: the run is cancelled and the answer says commits, pushes and files are not undone. The worktree and branch still exist.
9. Type `dừng 1` again. Expected: "đã kết thúc rồi".
10. Type `dung 2` (no horn). Expected: nothing is stopped; the text goes to the model as chat.
11. Type `dừng 9` (never listed). Expected: "Danh sách đã cũ; gõ dừng để xem lại.".
12. Optional: send 11 commands inside a minute. Expected: the 11th gets one notice, later ones get none.

Record on the QA ticket which steps were done, the build, and the platform.
