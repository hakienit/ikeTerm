// Run: node --experimental-strip-types src/lib/transcript.check.ts
// @ts-expect-error The project has no @types/node. Node runs this file.
import { readdirSync, readFileSync } from "node:fs";
import { en } from "./en.ts";
import { translate } from "./translate.ts";
import {
  BAD_RECORD,
  endWord,
  failureWords,
  fillPage,
  firstLine,
  gapWord,
  MAX_ENTRIES,
  readRound,
  reasonWord,
  recorded,
  refusal,
  rowsOf,
  stateWord,
  visible,
  type TranscriptEntry,
  type TranscriptPage,
} from "./transcript.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};
const rejects = async (p: Promise<unknown>, what: string) => {
  const e = await p.then(
    () => undefined,
    (e: unknown) => e,
  );
  eq((e as { code?: string } | undefined)?.code, "bad_record", what);
};

/** The sentence itself, with its values; fails when `en.ts` has no line for it. */
const tr = (key: string, params?: Record<string, string | number>) => {
  if (!(key in en)) throw new Error(`no line in en.ts: ${key}`);
  return translate("vi", key, params);
};
const entry = (n: number, kind: string, more: Partial<TranscriptEntry> = {}): TranscriptEntry => ({ n, at: "t", kind, ...more });

// text is shown as written, with what would act or hide turned into a code
eq(visible("\x1b[31mred\x1b[0m"), "⟨U+001B⟩[31mred⟨U+001B⟩[0m", "colour sequence");
eq(visible("a\u202Eb\u2066c\u061Cd\u200Be"), "a⟨U+202E⟩b⟨U+2066⟩c⟨U+061C⟩d⟨U+200B⟩e", "direction and zero-width");
eq(visible("x\u{E0041}y\0z\u2028w\u2029"), "x⟨U+E0041⟩y⟨U+0000⟩z⟨U+2028⟩w⟨U+2029⟩", "tag, NUL, separators");
eq(visible("a\r\nb\rc\nd\te"), "a\r\nb⟨U+000D⟩c\nd\te", "line breaks and tab");
eq(visible("👩\u200d💻 می\u200cخواهم ⚠\ufe0f"), "👩\u200d💻 می\u200cخواهم ⚠\ufe0f", "the two joiners and the emoji mark stay");
eq(visible("a\u3164b\u115Fc\u034Fd\u{E0100}e\u2800f\ufe0e"), "a⟨U+3164⟩b⟨U+115F⟩c⟨U+034F⟩d⟨U+E0100⟩e⟨U+2800⟩f⟨U+FE0E⟩", "characters that show nothing");
eq(visible("<b>[x](https://a.example) $(rm)</b>"), "<b>[x](https://a.example) $(rm)</b>", "markup stays as written");

// the fill
const bad = "a\u202E";
const page = fillPage(
  {
    state: "kept",
    entries: [
      { n: 3, at: "t", kind: "call", text: bad, tail: bad, tool: bad, outcome: bad, sub: "s", call: "c", left: 4, exitCode: 1, error: true },
      { n: 3, at: "t", kind: "text", text: "again" },
      { n: 2, at: "t", kind: "text", text: "back" },
      { n: "9", at: "t", kind: "text" },
      { n: 5, at: "t", kind: "thinking", why: 7, count: "2" },
      null,
    ],
    next: 5,
  },
  2,
);
eq(
  page.entries,
  [
    {
      n: 3,
      at: "t",
      kind: "call",
      text: "a⟨U+202E⟩",
      tail: "a⟨U+202E⟩",
      tool: "a⟨U+202E⟩",
      outcome: "a⟨U+202E⟩",
      sub: "s",
      call: "c",
      left: 4,
      exitCode: 1,
      error: true,
    },
    { n: 5, at: "t", kind: "thinking" },
  ],
  "every drawn string is visible, an n that does not go up is dropped, an unknown kind is kept",
);
eq([page.state, page.next, page.reason], ["kept", 5, undefined], "page fields");
eq(fillPage({ state: "none", reason: "off", entries: [] }, 0), { state: "none", reason: "off", entries: [] }, "none");
for (const answer of [null, {}, { state: 1, entries: [] }]) {
  try {
    fillPage(answer, 0);
    throw new Error("no state must throw");
  } catch (e) {
    eq((e as { code?: string }).code, "bad_record", "no state");
  }
}
eq(refusal(tr, { code: "no_host", message: "x\u202E" }), { code: "no_host", message: "x⟨U+202E⟩" }, "a refusal is visible");
eq(refusal(tr, "plain"), { code: "internal", message: "plain" }, "task_get rejects a string");
eq(refusal(tr, { code: "bad_record", message: "anything" }).message, BAD_RECORD, "a record that cannot be read");

// the round of pages
const answer = (from: number, next?: number) => ({ state: "kept", entries: [{ n: from + 1, at: "t", kind: "text" }], ...(next ? { next } : {}) });
{
  const calls: number[] = [];
  const took: TranscriptPage[] = [];
  let out = 0;
  await readRound({
    after: 0,
    held: 0,
    fetch: async (after) => {
      eq(++out, 1, "one call at a time");
      calls.push(after);
      await Promise.resolve();
      out--;
      return answer(after, after < 2 ? after + 1 : undefined);
    },
    take: (p) => took.push(p),
    live: () => true,
  });
  eq(
    [calls, took.flatMap((p) => p.entries.map((e) => e.n))],
    [
      [0, 1, 2],
      [1, 2, 3],
    ],
    "three pages",
  );
}
await rejects(readRound({ after: 4, held: 0, fetch: async () => answer(4, 4), take: () => {}, live: () => true }), "a next that stands still");
{
  let calls = 0;
  await rejects(
    readRound({ after: 0, held: 0, fetch: async (after) => (calls++, answer(after, after + 1)), take: () => {}, live: () => true }),
    "pages without end",
  );
  eq(calls, 8, "a ninth page is not asked");
}
for (const [alive, want] of [
  // asked before the call, before the take, then before the second call
  [2, { calls: 1, took: 1 }],
  [1, { calls: 1, took: 0 }],
  [0, { calls: 0, took: 0 }],
] as const) {
  let left = alive;
  const got = { calls: 0, took: 0 };
  await readRound({ after: 0, held: 0, fetch: async (a) => (got.calls++, answer(a, a + 1)), take: () => got.took++, live: () => left-- > 0 });
  eq(got, want, `live for ${alive} questions`);
}
{
  let took = 0;
  const read = (held: number) => readRound({ after: 0, held, fetch: async (a) => answer(a), take: () => took++, live: () => true });
  await read(MAX_ENTRIES - 1);
  eq([MAX_ENTRIES, took], [50_000, 1], "the last entry that fits");
  await rejects(read(MAX_ENTRIES), "one entry too many");
  eq(took, 1, "its page is not taken");
}

// rows
{
  const rows = rowsOf([
    entry(1, "call", { call: "a" }),
    entry(2, "call", { call: "b" }),
    entry(3, "result", { call: "b" }),
    entry(4, "result", { call: "a" }),
    entry(5, "result", { call: "a" }),
    entry(6, "result", { call: "zz" }),
    entry(7, "call"),
    entry(8, "result"),
  ]);
  eq(
    rows.map((r) => [r.entry.n, r.result?.n]),
    [
      [1, 4],
      [2, 3],
      [5, undefined],
      [6, undefined],
      [7, undefined],
      [8, undefined],
    ],
    "parallel calls, two results for one call, a result with no call",
  );
}
eq(firstLine("a\n\n b\tc"), "a b c", "one line");
eq(firstLine("x".repeat(9000)).length <= 501, true, "made from the first 500 characters");
eq(firstLine(undefined), "", "no text");
eq(
  recorded([
    { id: "1", attempt: 1, mode: "headless" },
    { id: "2", attempt: 2, mode: "terminal" },
    { id: "3", attempt: 3, mode: "headless" },
    { id: "4", attempt: 4 },
  ]).map((e) => e.id),
  ["3", "1"],
  "headless, newest first",
);

// the words
eq(stateWord(tr, "going"), "Đang ghi", "going");
eq(stateWord(tr, "incomplete"), "Bản ghi không đầy đủ: một phần không được ghi hoặc đã hỏng", "incomplete");
eq([stateWord(tr, "kept"), stateWord(tr, "none")], ["", ""], "kept adds nothing");
eq(stateWord(tr, "sealed"), "Trạng thái app này chưa biết", "unknown state");
for (const [reason, word] of [
  ["not_headless", "Chỉ lần chạy không có terminal mới có bản ghi"],
  ["older", "Host chưa lưu bản ghi khi lần chạy này bắt đầu"],
  ["off", "Lưu bản ghi đang tắt khi lần chạy này bắt đầu"],
  ["runtime", "Loại agent này không đưa ra bản ghi"],
  [
    "secrets_unread",
    'Host không đọc được kho khóa nên không lưu, để không ghi lộ khóa. Lần chạy này không lấy lại được. Cho các lần sau: xem "Nơi lưu token" trong Cài đặt › Agent, rồi khởi động lại host nếu vẫn vậy',
  ],
  ["write_failed", "Host không ghi được bản ghi (đĩa đầy, hoặc thư mục không ghi được)"],
  ["removed", "Bản ghi đã bị xóa: quá 30 ngày, hết chỗ, đã tắt lưu, hoặc lần chạy quy trình đã bị xóa"],
  ["constructor", "Không có bản ghi"],
  [undefined, "Không có bản ghi"],
])
  eq(reasonWord(tr, reason), word, `reason ${reason}`);
for (const [why, word] of [
  ["busy", "Thiếu 2 tin: agent nói nhanh hơn host kịp ghi"],
  ["size", "Đã bỏ 2 mục ở giữa vì bản ghi đầy"],
  ["long", "Một tin quá lớn không được lưu"],
  ["picture", "2 hình ảnh không được lưu"],
  ["toString", "Thiếu 2 mục, không rõ vì sao"],
  [undefined, "Thiếu 2 mục, không rõ vì sao"],
])
  eq(gapWord(tr, entry(1, "gap", { why, count: 2 })), word, `gap ${why}`);
eq(endWord(tr, entry(1, "end", { outcome: "succeeded", exitCode: 0 })), "Kết thúc: xong", "exit 0 is not said");
eq(endWord(tr, entry(1, "end", { outcome: "failed", exitCode: 1 })), "Kết thúc: hỏng · mã thoát 1", "exit 1");
eq(endWord(tr, entry(1, "end", { outcome: "limit_reached" })), "Kết thúc: chạm giới hạn", "no exit code");
eq(endWord(tr, entry(1, "end", { outcome: "constructor" })), "Kết thúc: constructor", "a word of the host is no property");
eq(endWord(tr, entry(1, "end")), "Kết thúc: đã kết thúc", "no outcome");

// ---- AC221 and the switch: what the files of a record may not do ----
// comments go, strings stay: `" // "` hides no code after it
const code = (s: string) => s.replace(/("(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`)|\/\*[\s\S]*?\*\/|\/\/.*/g, (_, text) => text ?? "");
const BANNED =
  /\b(console|localStorage|sessionStorage|indexedDB|clipboard|toast|confirmDialog|emit|dispatchEvent|setTitle|new\s+(?:Custom)?Event)\b|document\s*\.\s*title|(?<![.\w])fetch\b(?!\s*:)|\b(?:window|globalThis|self)\s*\.\s*fetch\b/;
const COMMANDS = ["task_get", "host_transcript_get", "host_transcript_keep", "hosts_connected"];

/** What a file of a record does that it may not. `wrapper`: the one file that may call the host. */
function scan(source: string, wrapper: boolean): string[] {
  const src = code(source).replace(/\bimport\s+(?:type\s+)?[^"';]*?\s*from\s*(["'])[^"']+\1\s*;?/g, "");
  const out: string[] = [];
  const found = BANNED.exec(src);
  if (found) out.push(found[0]);
  // no name or hint made of a record: the braces of the attribute, whole
  for (const m of src.matchAll(/\b(?:title|aria-label)\s*=\s*\{/g)) {
    let end = m.index + m[0].length;
    for (let open = 1; open && end < src.length; end++) open += src[end] === "{" ? 1 : src[end] === "}" ? -1 : 0;
    if (/\b(entry|result)\b/.test(src.slice(m.index, end))) out.push("an attribute made of a record");
  }
  for (const m of src.matchAll(/\binvoke\b(\s*<[^()]*>)?\s*(\(\s*(["'])([^"']*)\3)?/g))
    if (!wrapper) out.push("invoke");
    else if (!COMMANDS.includes(m[4] ?? "")) out.push(`invoke of ${m[4] ?? "no literal"}`);
  return out;
}

/** What a file imports that is not on its list: a name under another name, a bare or a dynamic import, a re-export too. */
function imports(source: string, allowed: string[]): string[] {
  const src = code(source);
  const out: string[] = [];
  if (/(^|[\s;])import\s*["'(]/m.test(src)) out.push("a bare or a dynamic import");
  if (/\bexport\s+(?:type\s+)?(?:\*|\{[^}]*\})(?:\s+as\s+\w+)?\s*from\b/.test(src)) out.push("an export from");
  for (const [, clause, , from] of src.matchAll(/\bimport\s+(?:type\s+)?([^"';]*?)\s*from\s*(["'])([^"']+)\2/g)) {
    if (!allowed.includes(from)) out.push(from);
    if (/\bas\b/.test(clause)) out.push(`as in the import of ${from}`);
  }
  return out;
}

/** The setting is set in `writeKeep` only: every other use of the command is the one call that sends no `keep`. */
function keepSent(source: string): boolean {
  const src = code(source);
  const start = src.indexOf("export async function writeKeep(");
  const end = start < 0 ? -1 : src.indexOf("\n}", start);
  const rest = start < 0 ? src : src.slice(0, start) + src.slice(end);
  return rest.replace(/\binvoke\(\s*"host_transcript_keep",\s*at\(hostId\),?\s*\)/g, "").includes("host_transcript_keep");
}

for (const sample of [
  "console.log(x)",
  "localStorage.setItem('a', x)",
  "sessionStorage.x = 1",
  "navigator.clipboard.writeText(x)",
  "toast.info(x)",
  "await confirmDialog(x)",
  "document.title = x",
  "window.dispatchEvent(e)",
  "new CustomEvent('a')",
  "emit('a', x)",
  "indexedDB.open('a')",
  "getCurrentWindow().setTitle(x)",
  "await fetch(url)",
  "window.fetch(url)",
  "const send = fetch;",
  "<p title={entry.text} />",
  "<p aria-label={`${tr('a', { n: 1 })} ${result?.tool}`} />",
  'const a = " // "; console.log(a)',
])
  eq(scan(sample, true).length > 0, true, `the scan misses: ${sample}`);
eq(scan('invoke("task_get", a)', false).length, 1, "invoke outside the wrapper file");
eq(scan('invoke<string[]>("hosts_connected")', true), [], "a listed command");
eq(scan('invoke("pty_write", a)', true).length, 1, "a command not listed");
eq(scan("invoke(cmd, a)", true).length, 1, "a command that is no literal");
eq(scan('o.fetch(after); readRound({ fetch: page }); <p title={tr("a")} /> // console', true), [], "what passes");
for (const sample of [
  'import { x } from "@/lib/other";',
  'import { invoke as go } from "a";',
  'import * as o from "a";',
  'import "a";',
  'await import("a")',
  'export { x } from "a";',
])
  eq(imports(sample, ["a"]).length > 0, true, `the import list misses: ${sample}`);
eq(imports('import type { T } from "a";', ["a"]), [], "a listed import");
eq(keepSent('invoke("host_transcript_keep", { hostId, keep: false })'), true, "a keep outside writeKeep");
eq(keepSent('invoke("host_transcript_keep", { ...at(hostId), keep: false })'), true, "a keep beside the host, in a read");
eq(
  keepSent('export async function writeKeep(h, keep) {\n  invoke("host_transcript_keep", { keep });\n}\ninvoke("host_transcript_keep", at(hostId));'),
  false,
  "writeKeep may send keep",
);

const root = "src";
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e: { isDirectory(): boolean; name: string }) =>
    e.isDirectory() ? files(`${dir}/${e.name}`) : [`${dir}/${e.name}`],
  );
const UI = ["alert", "badge", "button", "code-block", "dialog"].map((n) => `@/components/ui/${n}`);
const lib = (...names: string[]) => names.map((n) => `@/lib/${n}`);
for (const [file, wrapper, allowed] of [
  [
    "src/components/RunRecord.tsx",
    false,
    ["react", "lucide-react", ...UI, "@/components/PickSelect", "@/components/viec/ViecDialogs"].concat(
      lib("home", "i18n", "preview", "tasks", "transcript", "useTranscript", "utils"),
    ),
  ],
  ["src/lib/useTranscript.ts", true, ["react", "@tauri-apps/api/core", ...lib("i18n", "tasks", "transcript", "viecPoll", "workflows")]],
  ["src/lib/transcript.ts", false, ["./automaticStop.ts", "./engineNote.ts", "./home.ts", "./hostTasks.ts", "./tasks.ts", "./viec.ts"]],
] as const) {
  eq(scan(readFileSync(file, "utf8"), wrapper), [], file);
  eq(imports(readFileSync(file, "utf8"), [...allowed]), [], `imports of ${file}`);
}
const sources = files(root).filter((f) => /\.tsx?$/.test(f) && !/\.check\.tsx?$/.test(f));
const naming = (word: RegExp) => sources.filter((f) => word.test(code(readFileSync(f, "utf8")))).sort();
eq(naming(/host_transcript_keep/), ["src/lib/useTranscript.ts"], "one file sends the command of the setting");
eq(naming(/\bwriteKeep\b/), ["src/components/settings/RecordKeepRow.tsx", "src/lib/useTranscript.ts"], "one row sets it");
eq(keepSent(readFileSync("src/lib/useTranscript.ts", "utf8")), false, "keep goes out only in writeKeep");
// always a literal of the pressed control
for (const m of code(readFileSync("src/components/settings/RecordKeepRow.tsx", "utf8")).matchAll(/\bwriteKeep\s*\(([^)]*)\)/g))
  eq(/^\s*hostId\s*,\s*(true|false)\s*$/.test(m[1]), true, `writeKeep(${m[1]})`);

// IKE-476: only an exact sentence of the host is said in ikeTerm's words; any other stays as it came and is never a key of `tr`
const LOST = "Claude đã hết phiên đăng nhập. Đăng nhập lại rồi chạy lại.";
eq(
  ["claude: the sign-in has ended", "claude: the sign-in has ended.", "Claude: the sign-in has ended", "exit 1 | tee"].map((f) =>
    failureWords((k) => `tr(${k})`, f),
  ),
  [`tr(${LOST})`, "claude: the sign-in has ended.", "Claude: the sign-in has ended", "exit 1 | tee"],
  "the lost sign-in",
);
if (!(LOST in en)) throw new Error("no English for the lost sign-in");
console.log("transcript.check ok");
