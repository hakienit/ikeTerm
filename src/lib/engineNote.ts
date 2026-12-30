/**
 * The engine's own notes on a run's stage, step or node are fixed English words. This is the one table that says them in the page's
 * language (IKE-507). Pure: src/lib/engineNote.check.ts runs it under node, and holds each `host` to the Rust source that writes it.
 */
import type { Tr } from "./automaticStop.ts";

/**
 * `host`: the words as the host sends them, with a `{…}` for each value it puts in; `file`: where, under src-tauri/src/host; each one writes it.
 * `say`: the key, with `{a}` and `{b}` for those values; null: the page says it already, beside the note. `written`: the literals the
 * source builds `host` from, where it does not hold it whole.
 */
export const ENGINE_NOTES: readonly { host: string; file: string | string[]; say: string | null; written?: string[] }[] = [
  { host: "the condition is not true", file: "store.rs", say: null },
  { host: "the user rejected the gate of the step", file: "tasks/orchestrator.rs", say: "Bạn đã từ chối." },
  { host: "done by hand", file: "tasks/engine.rs", say: "Đã xong bằng tay." },
  { host: "the user said the stage failed", file: "tasks/engine.rs", say: "Bạn đã báo giai đoạn không xong." },
  { host: "the user rejected the gate of the stage", file: "tasks/engine.rs", say: "Bạn đã từ chối." },
  { host: "the user rejected the gate of the stage before", file: "tasks/engine.rs", say: "Bạn đã từ chối ở giai đoạn trước." },
  { host: "an earlier step did not go through", file: "tasks/engine.rs", say: "Một bước trước đó không xong." },
  { host: "an earlier stage did not go through", file: "tasks/engine.rs", say: "Một giai đoạn trước đó không xong." },
  { host: "a step did not go through", file: "tasks/engine.rs", say: "Có bước không xong." },
  { host: "the host restarted", file: "tasks/engine.rs", say: "Host đã khởi động lại." },
  { host: "not pushed", file: "tasks/push.rs", say: "Bạn đã chọn không push." },
  { host: "nothing to push", file: "tasks/push.rs", say: "Không có gì để push." },
  { host: "the stage is not in the workflow", file: "tasks/engine.rs", say: "Giai đoạn không có trong quy trình." },
  {
    host: "this host cannot do what follows the steps of this stage",
    file: "tasks/engine.rs",
    say: "Host này không làm được phần sau các bước của giai đoạn.",
  },
  { host: "the step gave no answer", file: "tasks/engine.rs", say: "Bước không trả lời." },
  { host: "the role of the step is not in the workflow", file: "tasks/engine.rs", say: "Role của bước không có trong quy trình." },
  { host: "the task of the step was cancelled", file: "tasks/engine.rs", say: "Task của bước đã bị hủy." },
  { host: "the fixer did not go through", file: "tasks/engine.rs", say: "Người sửa không xong." },
  { host: "the fixer: {why}", file: "tasks/engine.rs", say: "Người sửa: {a}" },
  { host: "{} blocker or high findings are left after {} rounds of fixes", file: "tasks/engine.rs", say: "Còn {a} lỗi chặn hoặc cao sau {b} vòng sửa." },
  { host: "the answer of the step does not fit the schema: {m}", file: "tasks/engine.rs", say: "Câu trả lời của bước không đúng dạng: {a}" },
  { host: "the task for the step could not be made: {e}", file: "tasks/engine.rs", say: "Không tạo được Task cho bước: {a}" },
  { host: "the summary is over {SUMMARY_MAX} bytes", file: "steprun.rs", say: "Phần tóm tắt dài quá {a} byte." },
  { host: "the answer has more than {FINDINGS_MAX} findings", file: "steprun.rs", say: "Câu trả lời có hơn {a} lỗi." },
  { host: "the answer is not JSON (line {}, column {})", file: "steprun.rs", say: "Câu trả lời không phải JSON (dòng {a}, cột {b})" },
  { host: "the answer is not a JSON object", file: "steprun.rs", say: "Câu trả lời không phải một đối tượng JSON" },
  { host: "the answer has no summary", file: "steprun.rs", say: "Câu trả lời không có phần tóm tắt" },
  { host: "the answer has no list of findings", file: "steprun.rs", say: "Câu trả lời không có danh sách lỗi" },
  { host: "a finding has no severity of blocker, high, medium or low", file: "steprun.rs", say: "Có lỗi không ghi mức (chặn, cao, vừa hoặc thấp)" },
  { host: "a finding has no text", file: "steprun.rs", say: "Có lỗi không có nội dung" },
  // the host writes these in the language it had then, which may not be the page's: both forms
  { host: "Agent sửa kiểm tra: {why}", file: "tasks/engine/stage_checks.rs", say: "Agent sửa kiểm tra: {a}" },
  { host: "The check fixer: {why}", file: "tasks/engine/stage_checks.rs", say: "Agent sửa kiểm tra: {a}" },
  { host: "Agent sửa kiểm tra không chạy xong", file: "tasks/engine/stage_checks.rs", say: "Agent sửa kiểm tra không chạy xong" },
  { host: "The check fixer did not go through", file: "tasks/engine/stage_checks.rs", say: "Agent sửa kiểm tra không chạy xong" },
  { host: "Giai đoạn cần kiểm tra {name} mà repo chưa duyệt.", file: "tasks/engine/stage_checks.rs", say: "Giai đoạn cần kiểm tra {a} mà repo chưa duyệt." },
  {
    host: "The stage needs the check {name}, which the repo has not approved.",
    file: "tasks/engine/stage_checks.rs",
    say: "Giai đoạn cần kiểm tra {a} mà repo chưa duyệt.",
  },
  {
    host: "Lệnh chuẩn bị chưa chạy lần nào ở thư mục repo. Bấm chạy kiểm tra ở đó một lần rồi chạy tiếp.",
    file: "tasks/engine/stage_checks.rs",
    say: "Lệnh chuẩn bị chưa chạy lần nào ở thư mục repo. Bấm chạy kiểm tra ở đó một lần rồi chạy tiếp.",
  },
  {
    host: "The setup command has never run in the repo's folder. Run a check there once, then continue the run.",
    file: "tasks/engine/stage_checks.rs",
    say: "Lệnh chuẩn bị chưa chạy lần nào ở thư mục repo. Bấm chạy kiểm tra ở đó một lần rồi chạy tiếp.",
  },
  // the runtime adapter's own words for how a run failed; the order matters where one sentence starts as another does
  { host: "claude: the sign-in has ended", file: "runtime/claude.rs", say: "Claude đã hết phiên đăng nhập. Đăng nhập lại rồi chạy lại." },
  {
    host: "claude is not signed in (exit code {c})",
    file: "runtime/claude.rs",
    say: "Claude chưa đăng nhập (mã thoát {a}).",
    written: ["claude is not signed in", "{NOT_SIGNED_IN} (exit code {c})"],
  },
  { host: "reached the maximum number of turns", file: "runtime/claude.rs", say: "Đã hết số lượt tối đa." },
  { host: "reached the maximum budget", file: "runtime/claude.rs", say: "Đã hết ngân sách tối đa." },
  {
    host: "the run took longer than the maximum time ({n} seconds)",
    file: "runtime/claude.rs",
    say: "Lần chạy quá thời gian tối đa ({a} giây).",
    written: ["the run took longer than the maximum time", "{TOO_LONG} ({} seconds)"],
  },
  { host: "claude answered with an error", file: "runtime/claude.rs", say: "Claude trả lời bằng một lỗi." },
  { host: "claude stopped on an error", file: "runtime/claude.rs", say: "Claude dừng vì lỗi." },
  { host: "claude reported an error", file: "runtime/claude.rs", say: "Claude báo lỗi." },
  { host: "claude reported {}", file: "runtime/claude.rs", say: "Claude báo: {a}" },
  { host: "claude exited with code {c} before it answered", file: "runtime/claude.rs", say: "Claude thoát với mã {a} trước khi trả lời." },
  { host: "claude was stopped before it answered", file: "runtime/claude.rs", say: "Claude bị dừng trước khi trả lời." },
  { host: "claude exited with code {n}", file: "runtime/claude/interactive.rs", say: "Claude thoát với mã {a}." },
  { host: "claude was stopped", file: "runtime/claude/interactive.rs", say: "Claude bị dừng." },
  { host: "the terminal of the run is gone", file: "runtime/claude/interactive.rs", say: "Terminal của lần chạy không còn." },
  { host: "the runtime ended without saying how the run ended", file: "runtime/mod.rs", say: "Lần chạy dừng mà không cho biết kết thúc ra sao." },
  {
    host: "claude is not installed, or not on the PATH of the user's login shell",
    file: ["runtime/claude.rs", "runtime/claude/interactive.rs"],
    say: "Chưa cài Claude, hoặc PATH của shell đăng nhập không có nó.",
  },
  { host: "claude could not be started: {e}", file: ["runtime/claude.rs", "runtime/claude/interactive.rs"], say: "Không khởi động được Claude: {a}" },
  { host: "claude could not be started", file: "runtime/claude.rs", say: "Không khởi động được Claude." },
  { host: "no random id: {e}", file: "runtime/claude.rs", say: "Không tạo được mã ngẫu nhiên: {a}" },
  { host: "this adapter runs headless", file: "runtime/claude.rs", say: "Chỗ này chỉ chạy được ở chế độ nền." },
  { host: "the folder {} does not exist", file: "runtime/claude.rs", say: "Thư mục {a} không tồn tại." },
  { host: "the session to go on from is not valid", file: "runtime/claude.rs", say: "Phiên để chạy tiếp không hợp lệ." },
  { host: "the model is not valid", file: "runtime/claude.rs", say: "Model không hợp lệ." },
  { host: "a run does not bypass permissions", file: "runtime/claude.rs", say: "Lần chạy không được bỏ qua quyền." },
  { host: "lần chạy không dùng chế độ tự duyệt", file: "runtime/claude.rs", say: "Lần chạy không dùng chế độ tự duyệt." },
  { host: "a run does not use the automatic approval mode", file: "runtime/claude.rs", say: "Lần chạy không dùng chế độ tự duyệt." },
  { host: "permission mode {word} is not one Claude Code has", file: "runtime/claude.rs", say: "Claude Code không có chế độ quyền {a}." },
  { host: "a tool name is not valid", file: "runtime/claude.rs", say: "Tên công cụ không hợp lệ." },
  {
    host: "một quy tắc cho phép {tool} có đường dẫn ngoài thư mục lần chạy",
    file: "runtime/claude.rs",
    say: "Một quy tắc cho phép {a} có đường dẫn ngoài thư mục lần chạy.",
  },
  {
    host: "an allow rule for {tool} names a path outside the run's folder",
    file: "runtime/claude.rs",
    say: "Một quy tắc cho phép {a} có đường dẫn ngoài thư mục lần chạy.",
  },
  { host: "the effort is not valid", file: "runtime/claude.rs", say: "Effort không hợp lệ." },
  { host: "the schema is not JSON, or is over 16 KiB", file: "runtime/claude.rs", say: "Schema không phải JSON, hoặc quá 16 KiB." },
  { host: "the MCP configuration is not JSON, or over 64 KiB", file: "runtime/claude.rs", say: "Cấu hình MCP không phải JSON, hoặc quá 64 KiB." },
  { host: "the budget is a number above zero", file: "runtime/claude.rs", say: "Ngân sách phải là số lớn hơn 0." },
  { host: "an agent name is not valid", file: "runtime/claude.rs", say: "Tên agent không hợp lệ.", written: ["{what} is not valid", "an agent name"] },
  {
    host: "the account folder is not valid",
    file: "runtime/claude.rs",
    say: "Thư mục tài khoản không hợp lệ.",
    written: ["{what} is not valid", "the account folder"],
  },
  {
    host: "agent của repo gắn với Role này không đọc được tệp; lần chạy không bắt đầu",
    file: "runtime/claude.rs",
    say: "Không đọc được tệp của agent repo gắn với Role này; lần chạy không bắt đầu.",
  },
  {
    host: "the repo agent bound to this Role cannot be read from its file; the run does not start",
    file: "runtime/claude.rs",
    say: "Không đọc được tệp của agent repo gắn với Role này; lần chạy không bắt đầu.",
  },
  { host: "lần chạy này cần hàng rào mà máy này chưa dựng được", file: "runtime/claude.rs", say: "Lần chạy này cần hàng rào mà máy này chưa dựng được." },
  { host: "this run needs a fence, and this machine has none now", file: "runtime/claude.rs", say: "Lần chạy này cần hàng rào mà máy này chưa dựng được." },
];

const escaped = (text: string) => text.replace(/[.*+?^$()|[\]\\]/g, "\\$&");
const known = ENGINE_NOTES.map((n) => {
  const parts = n.host.split(/\{\w*\}/);
  return { say: n.say, values: parts.length > 1, whole: new RegExp(`^${parts.map(escaped).join("([\\s\\S]+?)")}$`) };
});

/** On a manual stage a note may be a person's own: there only words with no value in them are taken for the engine's. */
const engine = (note: string, manual: boolean) => known.find((n) => !(manual && n.values) && n.whole.test(note));

/** Whether these are the engine's own words, not a person's. */
export const isEngineNote = (note: string, manual = false): boolean => !!engine(note, manual);

/**
 * A note to show: an engine's note in the page's language, any other as it came; undefined: there is none to show. `manual`: it is of a
 * manual stage.
 */
export function shownNote(tr: Tr, note: string | null | undefined, manual = false): string | undefined {
  if (!note) return undefined;
  const found = engine(note, manual);
  if (!found) return note;
  if (found.say === null) return undefined;
  // a value may be a note of the engine itself, as the fixer's reason is
  const [a, b] = found.whole
    .exec(note)!
    .slice(1)
    .map((v) => shownNote(tr, v) ?? v);
  return tr(found.say, { a, b });
}
