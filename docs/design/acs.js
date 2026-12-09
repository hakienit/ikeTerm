// The formal acceptance criteria on the design canvas (IKE-238). Read by index.html and, as text, by scripts/design.mjs.
//
// Every flow of an FRD is itself an AC (docs/frd/*.md: "Mỗi flow là một AC"), and each is shown by a frame or told in NO_UI (manifest.js).
// The criteria below are the ones listed as ACs in three specs. They are not flows, so each is mapped here, and `npm run check` compares
// this file with those specs.
//
// ACS: [id, English title, outcome, flows, frames, note, the criterion as the spec writes it]
//   outcome  "shown"      a frame shows it.
//            "partial"    a frame shows part of it; the note says what a frame cannot show.
//            "none"       no screen; the note names the test or the CI job that checks it.
//            "not built"  the app does not do it yet.
//   flows    [flow page, flow id] pairs: the frames that show those flows show this AC too.
//   frames   node ids of frames that show it without a flow of its own.
// Requirements without an AC list are not here: PLAN.md, product-goal-v2.1.md (M1-M9), the p1-p7 specs, P8 and p9-spec.md.
const AC_SOURCES = {
  "P0-AC": "docs/p0-host-spec.md, section 14",
  "DISC-": "docs/product-goal-v2-discovery.md, section 4.9",
  "SC-P": "docs/source-control-spec.md, Acceptance Criteria by Phase",
};
const ACS = [
  // docs/p0-host-spec.md section 14
  ["P0-AC1", "Close the app; the host and the agent keep running", "none", [], [], "src-tauri/tests/host_process.rs: a_client_starts_a_host_process_that_keeps_a_session_after_the_client_is_gone", "Giao việc cho agent trong một tab, đóng hẳn Desktop: host và agent vẫn chạy (kiểm bằng tiến trình, và agent vẫn ghi file)."],
  ["P0-AC2", "Reopen the app: the right sessions, state, missed output and result", "partial", [], ["terminal.claude", "agents.overview.board"], "The frames show a session and its state. Missed output is not a still picture. src-tauri/tests/host_process.rs: the_app_closes_and_opens_again_and_finds_the_session_with_all_its_output_once", "Mở lại Desktop: thấy đúng phiên, trạng thái thật, phần đầu ra đã bỏ lỡ, kết quả."],
  ["P0-AC3", "Cancel a session: desired stopped at once, exited only when confirmed", "partial", [], ["terminal.close-busy"], "The frame shows the confirmation that stops a busy tab. The two states are not on a screen. src-tauri/tests/host_process.rs: a_session_that_ignores_hangup_is_stopped_all_the_same_and_the_log_says_so", "Hủy phiên: desired = `stopped` ngay, observed chỉ thành `exited` sau khi xác nhận."],
  ["P0-AC4", "Kill the host by hand: the next open notices, logs it and resumes", "partial", [], ["host.lifecycle.down"], "The frame shows the host-lost state; the auto-recovery countdown has no frame yet. src-tauri/tests/host_process.rs: a_host_killed_by_hand_is_replaced_by_the_next_client", "Giết host bằng tay: lần mở sau phát hiện, ghi sự kiện, khôi phục phiên Claude bằng `--resume`."],
  ["P0-AC5", "The event log tells the whole life, without terminal content, for 30 days", "partial", [], ["agents.host.timeline"], "The Timeline shows the log. The 30-day keep (eventlog.rs, prune) and the absence of terminal content are not on a screen. src-tauri/tests/host_process.rs: the_log_tells_the_life_of_the_host_and_its_session_in_order", "Nhật ký đọc lại được toàn bộ vòng đời, không có nội dung terminal, giữ 30 ngày."],
  ["P0-AC6", "CI is green on the three systems, with the real host", "none", [], [], ".github/workflows/ci.yml (macOS, Windows and Linux matrix) and .github/workflows/host-spike.yml", "CI xanh trên ba hệ điều hành, gồm tích hợp host thật."],
  ["P0-AC7", "Quit with sessions running: a question, and the choice is kept", "shown", [], ["host.lifecycle.quit", "host.lifecycle.settings"], "e2e/app.spec.ts: a host that could not start says so with a Try again button that starts the tabs again; Settings: what quitting does", "⌘Q khi còn phiên: hiện hộp hỏi; lựa chọn được nhớ nếu chọn."],
  ["P0-AC8", "Old session.json still opens, no tab is lost", "none", [], [], "e2e/app.spec.ts: nothing is saved over the old session before it is restored", "Dữ liệu cũ (`session.json`) vẫn mở được, không mất tab."],

  // docs/product-goal-v2-discovery.md section 4.9 (the first six repeat P0-AC1 to P0-AC6)
  ["DISC-4.9.1", "Close the app; the host and the agent keep running", "none", [], [], "Same as P0-AC1.", "Giao một việc cho agent trong một tab; đóng hoàn toàn Desktop; host và agent vẫn chạy (kiểm bằng tiến trình, và agent vẫn ghi file)."],
  ["DISC-4.9.2", "Reopen the app: the right sessions, state, missed output and result", "partial", [], ["terminal.claude", "agents.overview.board"], "Same as P0-AC2.", "Mở lại Desktop: thấy đúng phiên, trạng thái thực tế, phần đầu ra đã bỏ lỡ, và kết quả."],
  ["DISC-4.9.3", "Cancel a session: desired stopped at once, exited only when confirmed", "partial", [], ["terminal.close-busy"], "Same as P0-AC3.", "Hủy phiên từ Desktop: desired = `stopped` ngay, observed chỉ về `exited` sau khi xác nhận tiến trình đã dừng."],
  ["DISC-4.9.4", "Kill the host by hand: the next open notices, logs it and resumes", "partial", [], ["host.lifecycle.down"], "Same as P0-AC4.", "Giết host bằng tay: lần mở Desktop sau phát hiện, ghi sự kiện, khôi phục phiên bằng `--resume`."],
  ["DISC-4.9.5", "The event log tells the whole life, without terminal content", "partial", [], ["agents.host.timeline"], "Same as P0-AC5.", "Event log đọc lại được toàn bộ vòng đời, không có nội dung terminal."],
  ["DISC-4.9.6", "CI is green on the three systems", "none", [], [], "Same as P0-AC6.", "CI xanh trên ba hệ điều hành."],

  // docs/source-control-spec.md, Acceptance Criteria by Phase
  ["SC-P1.1", "The branch bar shows ahead and behind, with a colour", "shown", [["source-control", "B2"], ["source-control", "B3"], ["source-control", "B5"]], [], "", "Branch bar shows ahead/behind count with color indicator"],
  ["SC-P1.2", "The stash list is visible; apply, pop and drop", "shown", [["source-control", "F1"], ["source-control", "F2"], ["source-control", "F3"], ["source-control", "F4"], ["source-control", "F5"]], [], "", "Stash list visible; user can apply/pop/drop entries"],
  ["SC-P1.3", "Conflicted files are highlighted; a merge finishes without a shell", "shown", [["source-control", "E1"], ["source-control", "E2"], ["source-control", "E4"], ["source-control", "E5"]], [], "", "Conflicted files highlighted in Changes view; merge can be completed without shell"],
  ["SC-P1.4", "Stage, commit and push still work", "shown", [["source-control", "A1"], ["source-control", "A5"], ["source-control", "B3"]], [], "", "All existing features (stage, commit, push) still work"],
  ["SC-P1.5", "File icons render correctly on every platform", "partial", [], ["source-control.changes-list"], "The frame shows the icons in the app's browser engine. Each platform's own engine is not checked by a frame.", "File icons render correctly on all platforms"],
  ["SC-P2.1", "The history tab shows the last 50 commits with message, author and date", "shown", [["source-control", "G1"], ["source-control", "G3"]], [], "", "Commit history tab shows last 50 commits with message, author, date"],
  ["SC-P2.2", "File history shows blame per line in the source view", "shown", [["source-control", "G8"], ["source-control", "G9"]], [], "", "File history shows blame per line in source view"],
  ["SC-P2.3", "Compare two branches and see a diff summary", "shown", [["source-control", "H1"]], [], "", "User can compare two branches and see diff summary"],
  ["SC-P3.1", "Interactive rebase: reorder and squash commits", "shown", [["source-control", "I1"], ["source-control", "I2"], ["source-control", "I3"], ["source-control", "I4"], ["source-control", "I5"]], [], "", "Interactive rebase UI; reorder/squash commits"],
  ["SC-P3.2", "Create and delete a branch", "shown", [["source-control", "C2"], ["source-control", "C5"]], [], "", "Branch create/delete UI"],
  ["SC-P3.3", "List and create a tag", "shown", [["source-control", "J1"], ["source-control", "J2"], ["source-control", "J3"]], [], "", "Tag list and create UI"],
  ["SC-P4.1", "Amend the last commit, with sign-off options", "not built", [], [], "The app has no amend or sign-off control. Amend is used only inside the rebase reword (src-tauri/src/git/rebase.rs). docs/frd/04-source-control.md lists it as not checked.", "Amend last commit + sign-off options"],
  ["SC-P4.2", "Other worktrees' dirty and unpushed state is visible", "shown", [], ["terminal.sidebar-options", "agents.overview.board"], "", "Other worktrees' dirty/unpushed state visible"],
  ["SC-P4.3", "Keyboard shortcuts for commit, push and stage", "partial", [], ["source-control.changes-list"], "Only commit has one: ⌘Enter (Ctrl+Enter), told in the message field. Push and stage have none.", "Keyboard shortcuts for commit, push, stage"],
];
