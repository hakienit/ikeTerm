// The run queue of a host on the Desktop (docs/v3-home-operations-spec.md 4E.9, IKE-381): what `host_place_list` answers, when a wait is over, and the words.
// Pure code (no Tauri): src/lib/places.check.ts runs it under node. The host owns the queue; nothing here decides whether a run starts.
import type { Tr } from "./automaticStop.ts";
import type { Task } from "./tasks.ts";
import { asHostError } from "./viec.ts";

/** A start that waits: a stored request of the owner (`request`), or the next step of a run or a Plan. */
export type PlaceWaiting = { task: string; request?: string; run?: string; plan?: string; askedAt: string };
export type PlaceRemoved = { request: string; task: string; askedAt: string; removedAt: string; reason: string };
export type Places = { limit?: number; going: number; waiting: PlaceWaiting[]; removed: PlaceRemoved[] };
/** What `sandbox_get` says of the fence; null: not read. */
export type Fenced = { off: boolean; onlyFenced?: boolean | null; missing?: string | null } | null;

const rec = (x: unknown): Record<string, unknown> => (x && typeof x === "object" ? (x as Record<string, unknown>) : {});
const str = (x: unknown): string => (typeof x === "string" ? x : "");
const list = (x: unknown) => (Array.isArray(x) ? x.map(rec).filter((e) => str(e.task)) : []);
const waits = (w: Record<string, unknown>): PlaceWaiting => ({
  task: str(w.task),
  ...(str(w.request) ? { request: str(w.request) } : {}),
  ...(str(w.run) ? { run: str(w.run) } : {}),
  ...(str(w.plan) ? { plan: str(w.plan) } : {}),
  askedAt: str(w.askedAt),
});

/** The answer of host_place_list. A missing list is []; an entry without `task` is dropped; a `limit` that is no number is none. */
export function fillPlaces(answer: unknown): Places {
  const a = rec(answer);
  return {
    ...(typeof a.limit === "number" ? { limit: a.limit } : {}),
    going: typeof a.going === "number" ? a.going : 0,
    waiting: list(a.waiting).map(waits),
    removed: list(a.removed).map((r) => ({
      request: str(r.request),
      task: str(r.task),
      askedAt: str(r.askedAt),
      removedAt: str(r.removedAt),
      reason: str(r.reason),
    })),
  };
}

/** For .catch: null for host_too_old. Any other refusal is thrown on as the host's words: the text itself, not an Error. */
export function noPlaces(e: unknown): null {
  const { code, message } = asHostError(e);
  if (code === "host_too_old") return null;
  throw message;
}

/** The host's words of a refusal. */
export const placeError = (e: unknown): string => asHostError(e).message;

/** A cancel the host answered with "no such wait": the request has started or was dropped. */
export const placeGone = (e: unknown): boolean => asHostError(e).code === "not_found";

/**
 * The host for a new run (IKE-383): one with a free place before one without, then the fewest runs; the first listed on a tie. A host has no free
 * place when its limit is taken or a start waits there. No limit, or `places` not read (null): free.
 */
export function leastOf<T extends { headless: number; places: Places | null }>(hosts: T[]): T | null {
  const full = (p: Places | null) => p?.limit !== undefined && (p.going >= p.limit || p.waiting.length > 0);
  return [...hosts].sort((a, b) => Number(full(a.places)) - Number(full(b.places)) || a.headless - b.headless)[0] ?? null;
}

/** The answer of execution_run: what waits, or null when a run was made. */
export function waitingOf(answer: unknown): PlaceWaiting | null {
  const w = rec(answer).waiting;
  return w ? waits(rec(w)) : null;
}

/** "running", or `updatedAt` later than `askedAt`: the wait is over. A Task that was not read still waits. */
export const stillWaits = (w: PlaceWaiting, task?: Pick<Task, "observed" | "updatedAt">): boolean =>
  !task || (task.observed !== "running" && !(task.updatedAt > w.askedAt));

/** The request of this Task that still waits. A waiting step is never one. */
export const requestOf = (places: Places | null, id: string, task?: Pick<Task, "observed" | "updatedAt">): PlaceWaiting | undefined =>
  places?.waiting.find((w) => w.task === id && !!w.request && stillWaits(w, task));

// a Map: a word of the host's is never looked up as a property name
const REASONS = new Map([
  ["gone", "Task không còn"],
  ["old", "Đã chờ quá 24 giờ"],
  ["item", "Việc ở Chờ xếp, đã đóng hoặc không còn repo"],
  ["assignee", "Việc hoặc người nhận đã đổi"],
  ["folder", "Thư mục đã đổi hoặc không còn"],
  ["fence", "Host không có hàng rào"],
  ["gate", "Cổng duyệt không cho chạy"],
  ["refused", "Host không cho chạy nữa"],
  ["stopped", "Đã dừng mọi việc tự động"],
]);

/** The table of AC154; an unknown word reads as `refused`. */
export const reasonWord = (tr: Tr, word: string): string => tr(REASONS.get(word) ?? REASONS.get("refused")!);

/** The added sentence of AC143, "" when fenced; null is "not read". */
export function fenceNote(tr: Tr, sandbox: Fenced): string {
  if (!sandbox) return tr("Chưa đọc được hàng rào của host.");
  if (!sandbox.off && !sandbox.missing) return "";
  if (!sandbox.onlyFenced) return tr("Host này không có hàng rào: lần chạy có thể bắt đầu khi bạn không ngồi máy.");
  // no sandbox to wait for: the host drops the request at its turn
  if (sandbox.off || sandbox.missing === "windows" || sandbox.missing === "os")
    return tr("Host chỉ chạy khi có hàng rào: tới lượt mà vẫn chưa có thì lệnh chờ bị bỏ.");
  return tr("Host chỉ chạy khi có hàng rào: lệnh chờ ở lại tới khi máy rào được, tối đa 24 giờ.");
}

/** The message of AC141 (with `key`) or AC142 (without), then the sentence of AC143 on its own line. */
export function waitsMessage(tr: Tr, on: { host: string; key?: string; sandbox: Fenced }): string {
  const said = on.key
    ? tr("Lượt giao {key} đang chờ chỗ chạy trên {host}. Xem ở Trang chủ.", { key: on.key, host: on.host })
    : tr("Đang chờ chỗ chạy trên {host}. Tự chạy khi có chỗ.", { host: on.host });
  const note = fenceNote(tr, on.sandbox);
  return note ? `${said}\n${note}` : said;
}

/** The field: "" is null (no limit), 1 to 64 in one or two digits is the number, anything else undefined. */
export function limitFrom(text: string): number | null | undefined {
  const t = text.trim();
  if (!t) return null;
  const n = /^\d{1,2}$/.test(t) ? Number(t) : 0;
  return n >= 1 && n <= 64 ? n : undefined;
}

/** AC156: the text of a `place.*` line of the event log; null for any other type, and for a `place.` type it does not know. No request id, no Desktop id. `name`: how the line's Task reads, when the caller knows (IKE-492); else its id. */
export function placeLine(tr: Tr, type: string, data: Record<string, unknown>, name?: string): string | null {
  const about = (what: string) => [name ?? str(data.task), what].filter(Boolean).join(" · ");
  if (type === "place.asked") return about(tr("Chờ chỗ chạy"));
  if (type === "place.removed")
    return about(data.reason === "cancelled" ? tr("Đã hủy lệnh chờ") : tr("Không chạy: {reason}", { reason: reasonWord(tr, str(data.reason)) }));
  if (type === "place.limit")
    return typeof data.limit === "number" ? tr("Giới hạn lần chạy: {limit}", { limit: data.limit }) : tr("Giới hạn lần chạy: không giới hạn");
  return null;
}
