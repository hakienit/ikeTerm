// Run: node --experimental-strip-types src/lib/engineNote.check.ts
// @ts-expect-error The project has no @types/node. Node runs this file.
import { readFileSync } from "node:fs";
import { ENGINE_NOTES, isEngineNote, shownNote } from "./engineNote.ts";
import { translate } from "./translate.ts";

const eq = (got: unknown, want: unknown, why = "check") => {
  const [a, b] = [JSON.stringify(got), JSON.stringify(want)];
  if (a !== b) throw new Error(`${why}: got ${a}, want ${b}`);
};

// each note is held to the source that writes it: a word the host changes fails here, the name of a value it puts in does not
const unnamed = (text: string) => text.replace(/\{[\w.:?#]*\}/g, "{}");
for (const { host, file: files, written } of ENGINE_NOTES) {
  for (const file of [files].flat()) {
    const source = readFileSync(new URL(`../../src-tauri/src/host/${file}`, import.meta.url), "utf8");
    // what stands before the file's own tests
    const text = unnamed(source.split(/\n#\[cfg\(test\)\]\nmod \w+ \{/)[0]);
    for (const part of written ?? [host]) if (!text.includes(`"${unnamed(part)}"`)) throw new Error(`${file} no longer writes "${part}"`);
  }
}

const vi = (key: string, p?: Record<string, string | number>) => translate("vi", key, p);
const said = (note?: string) => shownNote(vi, note);
eq([said("done by hand"), said("the host restarted")], ["Đã xong bằng tay.", "Host đã khởi động lại."], "fixed");
eq(said("the user rejected the gate of the stage before"), "Bạn đã từ chối ở giai đoạn trước.", "not the shorter one");
eq(said("the condition is not true"), undefined, "said beside it already");
eq([said(undefined), said("")], [undefined, undefined], "none");
eq(said("3 blocker or high findings are left after 2 rounds of fixes"), "Còn 3 lỗi chặn hoặc cao sau 2 vòng sửa.", "numbers");
eq(said("the fixer: the step gave no answer"), "Người sửa: Bước không trả lời.", "a note inside a note");
eq(
  said("the answer of the step does not fit the schema: the summary is over 8192 bytes"),
  "Câu trả lời của bước không đúng dạng: Phần tóm tắt dài quá 8192 byte.",
  "a limit",
);
eq(said("the task for the step could not be made: disk\nfull"), "Không tạo được Task cho bước: disk\nfull", "any other value as it came");
// a person's words, a commit and a near miss stay as they are
for (const note of ["xem video ở /tmp/a.mp4", "abc1234", "done by hand.", "Checks not passed: lint (failed)"]) eq(said(note), note, "as it came");

const en = (key: string, p?: Record<string, string | number>) => translate("en", key, p);
eq(shownNote(en, "an earlier stage did not go through"), "An earlier stage did not go through.", "English");

eq([isEngineNote("done by hand"), isEngineNote("xem /tmp/a.mp4")], [true, false], "whose words");
eq(said("The check fixer: the answer has no summary"), "Agent sửa kiểm tra: Câu trả lời không có phần tóm tắt", "the fixer's reason, from an English host");
eq(shownNote(en, "Agent sửa kiểm tra không chạy xong"), "The check fixer did not go through", "a Vietnamese note on an English page");
eq(said("the answer is not JSON (line 3, column 7)"), "Câu trả lời không phải JSON (dòng 3, cột 7)", "brackets");

// on a manual stage the words may be a person's
const typed = "the fixer: forgot tests";
eq([shownNote(vi, typed, true), isEngineNote(typed, true)], [typed, false], "a person's note");
eq(shownNote(vi, "done by hand", true), "Đã xong bằng tay.", "the engine's own, on a manual stage");
eq(said("the user rejected the gate of the step"), "Bạn đã từ chối.", "a Plan step's");

// how a run failed, in the adapter's words
eq(
  [
    "claude stopped on an error",
    "claude reported an error",
    "claude reported error_new",
    "claude exited with code 3 before it answered",
    "claude exited with code 3",
    "claude was stopped before it answered",
    "claude is not signed in (exit code 1)",
    "the run took longer than the maximum time (600 seconds)",
  ].map(said),
  [
    "Claude dừng vì lỗi.",
    "Claude báo lỗi.",
    "Claude báo: error_new",
    "Claude thoát với mã 3 trước khi trả lời.",
    "Claude thoát với mã 3.",
    "Claude bị dừng trước khi trả lời.",
    "Claude chưa đăng nhập (mã thoát 1).",
    "Lần chạy quá thời gian tối đa (600 giây).",
  ],
  "adapter",
);
eq(said("claude stopped on an error: disk"), "claude stopped on an error: disk", "as it came");

console.log("engineNote: ok");
