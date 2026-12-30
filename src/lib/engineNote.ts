/**
 * The engine's own notes on a run's stage, step or node are fixed English words. This is the one table that says them in the page's
 * language (IKE-507). Pure: src/lib/engineNote.check.ts runs it under node, and holds each `host` to the Rust source that writes it.
 */
import type { Tr } from "./automaticStop.ts";

/**
 * `host`: the words as the Rust source has them, with a `{…}` for each value it puts in; `file`: where, under src-tauri/src/host.
 * `say`: the key, with `{a}` and `{b}` for those values; null: the page says it already, beside the note.
 */
export const ENGINE_NOTES: readonly { host: string; file: string; say: string | null }[] = [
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
