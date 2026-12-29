// The record of a headless run (docs/v3-home-operations-spec.md 4G.9, IKE-388): what `host_transcript_get` answers, the round of pages, the rows and the
// words. Pure code (no Tauri): src/lib/transcript.check.ts runs it under node. Every string an agent chose goes through `visible` here, in `fillPage`.
import type { Tr } from "./automaticStop.ts";
import { oneLine } from "./home.ts";
import { OUTCOME } from "./hostTasks.ts";
import type { Execution } from "./tasks.ts";
import { asHostError, type HostError } from "./viec.ts";

export type TranscriptEntry = {
  n: number;
  at: string;
  /** text, call, result, denied, gap, end; any other word is a kind this app does not know. */
  kind: string;
  /** Said by a sub-agent. The id itself is not shown. */
  sub?: string;
  text?: string;
  left?: number;
  tail?: string;
  tool?: string;
  call?: string;
  error?: true;
  why?: string;
  count?: number;
  outcome?: string;
  exitCode?: number;
};
export type TranscriptPage = { state: string; reason?: string; entries: TranscriptEntry[]; next?: number };
export type Row = { entry: TranscriptEntry; result?: TranscriptEntry };

export const BAD_RECORD = "Host gửi một bản ghi app này không đọc được";
export const badRecord = (): HostError => ({ code: "bad_record", message: BAD_RECORD });

/** A reading holds no more: a hostile host could answer `going` with new entries for ever and freeze the page. */
export const MAX_ENTRIES = 50_000;
/** A record is at most 1 MiB and a page ends before 512 KiB: a host that goes on after this many pages is not answering a record. */
const MAX_PAGES = 8;

const rec = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});

/** The host's rule for a character its owner cannot see in a box of text (`hidden` in src-tauri/src/host/tasks/checks.rs): the same set. */
export const hasHidden = (text: string): boolean =>
  // oxlint-disable-next-line no-misleading-character-class -- each combining mark is one of the characters refused, on its own
  /[\p{Cc}\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u2028-\u202e\u2060-\u2064\u2066-\u206f\u2800\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff9-\ufffb\u{e0000}-\u{e007f}\u{e0100}-\u{e01ef}]|[^\S ]/u.test(
    text,
  );

/**
 * Control, format, line-separator and invisible characters (the braille blank too) as `⟨U+001B⟩`; a line break (`\r\n` too), a tab, the two joiners
 * U+200C and U+200D and the emoji mark U+FE0F stay.
 */
export function visible(text: string): string {
  return text.replace(/\r\n|[\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2028\u2029\u2800]/gu, (c) =>
    c === "\r\n" || c === "\n" || c === "\t" || c === "\u200c" || c === "\u200d" || c === "\ufe0f"
      ? c
      : `⟨U+${c.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}⟩`,
  );
}

/** The words of a refusal as they may be shown: a host chooses them, and a parser's sentence can quote a value. */
export function refusal(tr: Tr, e: unknown): HostError {
  const { code, message } = asHostError(e);
  return { code, message: code === "bad_record" ? tr(BAD_RECORD) : visible(message) };
}

/** The answer of host_transcript_get. An entry whose `n` is no number above `after` and the one before is dropped. No `state`: throws a HostError. */
export function fillPage(answer: unknown, after: number): TranscriptPage {
  const a = rec(answer);
  if (typeof a.state !== "string" || !a.state) throw badRecord();
  let last = after;
  const entries: TranscriptEntry[] = [];
  for (const raw of Array.isArray(a.entries) ? a.entries : []) {
    const e = rec(raw);
    if (typeof e.n !== "number" || !(e.n > last)) continue;
    last = e.n;
    const entry: TranscriptEntry = { n: e.n, at: typeof e.at === "string" ? e.at : "", kind: typeof e.kind === "string" ? e.kind : "" };
    for (const k of ["text", "tail", "tool", "outcome"] as const) if (typeof e[k] === "string") entry[k] = visible(e[k]);
    // not drawn: `sub` marks, `call` joins, `why` is looked up
    for (const k of ["sub", "call", "why"] as const) if (typeof e[k] === "string") entry[k] = e[k];
    for (const k of ["left", "count", "exitCode"] as const) if (typeof e[k] === "number") entry[k] = e[k];
    if (e.error === true) entry.error = true;
    entries.push(entry);
  }
  return {
    state: a.state,
    ...(typeof a.reason === "string" ? { reason: a.reason } : {}),
    entries,
    ...(typeof a.next === "number" ? { next: a.next } : {}),
  };
}

/**
 * One round: pages from `after` until there is no `next`. `take` gets each page. `live` is asked before each call and before each `take`: false ends
 * the round. A `next` that does not go up, a ninth page, or more than `MAX_ENTRIES` with the `held` ones, throws; that page is not taken.
 */
export async function readRound(o: {
  fetch: (after: number) => Promise<unknown>;
  after: number;
  /** The entries the reading has already. */
  held: number;
  take: (p: TranscriptPage) => void;
  live: () => boolean;
}): Promise<void> {
  let after = o.after;
  let held = o.held;
  for (let pages = 0; o.live(); pages++) {
    if (pages === MAX_PAGES) throw badRecord();
    const answer = await o.fetch(after);
    if (!o.live()) return;
    const page = fillPage(answer, after);
    if ((held += page.entries.length) > MAX_ENTRIES) throw badRecord();
    o.take(page);
    if (page.next === undefined) return;
    if (!(page.next > after)) throw badRecord();
    after = page.next;
  }
}

/** A result goes under the first call with its `call` id that has none; else it is a row of its own. The order of the calls is the order read. */
export function rowsOf(entries: TranscriptEntry[]): Row[] {
  const rows: Row[] = [];
  /** The calls still without a result, by id, in the order read. */
  const open = new Map<string, Row[]>();
  for (const e of entries) {
    if (e.kind === "result" && e.call) {
      const call = open.get(e.call)?.shift();
      if (call) {
        call.result = e;
        continue;
      }
    }
    const row: Row = { entry: e };
    if (e.kind === "call" && e.call) {
      const same = open.get(e.call);
      if (same) same.push(row);
      else open.set(e.call, [row]);
    }
    rows.push(row);
  }
  return rows;
}

/** One line of a text, made from its first 500 characters. */
export const firstLine = (text: string | undefined): string => oneLine((text ?? "").slice(0, 500));

/** The headless ones, newest first. */
export function recorded<T extends Pick<Execution, "id" | "attempt" | "mode" | "fenced">>(executions: T[]): T[] {
  return executions.filter((e) => e.mode === "headless").sort((a, b) => b.attempt - a.attempt);
}

// A word of the host is never looked up as a property name: a switch, or `Object.hasOwn`.

/** "" for a record that adds nothing to what it shows. */
export function stateWord(tr: Tr, state: string): string {
  switch (state) {
    case "going":
      return tr("Đang ghi");
    case "incomplete":
      return tr("Bản ghi không đầy đủ: một phần không được ghi hoặc đã hỏng");
    case "kept":
    case "none":
      return "";
    default:
      return tr("Trạng thái app này chưa biết");
  }
}

/** The `failure` of a run as the page says it: the one sentence the host words itself for a lost sign-in is ikeTerm's, any other stays as it came. */
export const failureWords = (tr: Tr, failure: string): string =>
  failure === "claude: the sign-in has ended" ? tr("Claude đã hết phiên đăng nhập. Đăng nhập lại rồi chạy lại.") : failure;

export function reasonWord(tr: Tr, reason?: string): string {
  switch (reason) {
    case "not_headless":
      return tr("Chỉ lần chạy không có terminal mới có bản ghi");
    case "older":
      return tr("Host chưa lưu bản ghi khi lần chạy này bắt đầu");
    case "off":
      return tr("Lưu bản ghi đang tắt khi lần chạy này bắt đầu");
    case "runtime":
      return tr("Loại agent này không đưa ra bản ghi");
    case "secrets_unread":
      return tr(
        'Host không đọc được kho khóa nên không lưu, để không ghi lộ khóa. Lần chạy này không lấy lại được. Cho các lần sau: xem "Nơi lưu token" trong Cài đặt › Agent, rồi khởi động lại host nếu vẫn vậy',
      );
    case "write_failed":
      return tr("Host không ghi được bản ghi (đĩa đầy, hoặc thư mục không ghi được)");
    case "removed":
      return tr("Bản ghi đã bị xóa: quá 30 ngày, hết chỗ, đã tắt lưu, hoặc lần chạy quy trình đã bị xóa");
    default:
      return tr("Không có bản ghi");
  }
}

export function gapWord(tr: Tr, e: TranscriptEntry): string {
  const count = e.count ?? 0;
  switch (e.why) {
    case "busy":
      return tr("Thiếu {count} tin: agent nói nhanh hơn host kịp ghi", { count });
    case "size":
      return tr("Đã bỏ {count} mục ở giữa vì bản ghi đầy", { count });
    case "long":
      return tr("Một tin quá lớn không được lưu");
    case "picture":
      return tr("{count} hình ảnh không được lưu", { count });
    default:
      return tr("Thiếu {count} mục, không rõ vì sao", { count });
  }
}

export function endWord(tr: Tr, e: TranscriptEntry): string {
  const word = e.outcome ?? "";
  const ended = tr("Kết thúc: {outcome}", { outcome: Object.hasOwn(OUTCOME, word) ? tr(OUTCOME[word]) : word || tr("đã kết thúc") });
  return e.exitCode ? `${ended} · ${tr("mã thoát {code}", { code: e.exitCode })}` : ended;
}
