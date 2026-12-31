// Run: node --experimental-strip-types src/lib/places.check.ts
import { en } from "./en.ts";
import {
  fenceNote,
  fillPlaces,
  leastOf,
  limitFrom,
  noPlaces,
  placeError,
  placeGone,
  placeLine,
  reasonWord,
  requestOf,
  stillWaits,
  waitingOf,
  waitsMessage,
} from "./places.ts";
import { translate } from "./translate.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};
// a sentence with no line in en.ts fails here (AC161)
const tr = (key: string, params?: Record<string, string | number>) => {
  if (!(key in en)) throw new Error(`no English for: ${key}`);
  return translate("vi", key, params);
};

// ---- the answer of the host ----
eq(fillPlaces(null), { going: 0, waiting: [], removed: [] }, "no answer");
eq(
  fillPlaces({ limit: "4", going: 2, waiting: [{ request: "r" }, { task: "t", request: "r", askedAt: "a" }] }),
  {
    going: 2,
    waiting: [{ task: "t", request: "r", askedAt: "a" }],
    removed: [],
  },
  "a limit that is no number, an entry without a Task",
);
eq(
  fillPlaces({
    limit: 4,
    going: 1,
    waiting: [{ task: "s", run: "w", askedAt: "a" }],
    removed: [{ task: "t", request: "r", askedAt: "a", removedAt: "b", reason: "old" }, {}],
  }),
  {
    limit: 4,
    going: 1,
    waiting: [{ task: "s", run: "w", askedAt: "a" }],
    removed: [{ request: "r", task: "t", askedAt: "a", removedAt: "b", reason: "old" }],
  },
  "a step and a removal",
);
eq(noPlaces({ code: "host_too_old", message: "old" }), null, "a host without the cap");
for (const [refusal, words] of [
  [{ code: "forbidden", message: "not accepted" }, "not accepted"],
  ["no host", "no host"],
] as const) {
  let thrown: unknown;
  try {
    noPlaces(refusal);
  } catch (e) {
    thrown = e;
  }
  eq([thrown, typeof thrown, placeError(refusal)], [words, "string", words], "thrown on as text");
}
eq([placeGone({ code: "not_found", message: "x" }), placeGone({ code: "forbidden", message: "x" }), placeGone("not_found")], [true, false, false], "gone");
eq(waitingOf({ id: "ex-1", task: "t" }), null, "a run was made");
eq(waitingOf({ waiting: { task: "t", request: "r", askedAt: "a" } }), { task: "t", request: "r", askedAt: "a" }, "it waits");

// ---- when a wait is over ----
const w = { task: "t", request: "r", askedAt: "2026-12-24T10:00:00Z" };
const seen = (observed: "new" | "running" | "failed", updatedAt: string) => ({ observed, updatedAt });
eq(stillWaits(w), true, "a Task not read");
eq(stillWaits(w, seen("running", "2026-12-24T09:00:00Z")), false, "running");
eq(stillWaits(w, seen("failed", "2026-12-24T10:00:01Z")), false, "changed later: it ran");
eq(stillWaits(w, seen("failed", w.askedAt)), true, "changed at the same moment");
eq(stillWaits(w, seen("new", "2026-12-24T09:00:00Z")), true, "not touched since");
const places = fillPlaces({ going: 1, waiting: [{ task: "t", run: "w", askedAt: w.askedAt }, w] });
eq(requestOf(places, "t")?.request, "r", "the request, never the step");
eq([requestOf(places, "x"), requestOf(null, "t"), requestOf(places, "t", seen("running", w.askedAt))], [undefined, undefined, undefined], "none");

// ---- the reasons (AC154) ----
const REASONS = {
  gone: "Task không còn",
  old: "Đã chờ quá 24 giờ",
  item: "Việc ở Chờ xếp, đã đóng hoặc không còn repo",
  assignee: "Việc hoặc người nhận đã đổi",
  folder: "Thư mục đã đổi hoặc không còn",
  fence: "Host không có hàng rào",
  gate: "Cổng duyệt không cho chạy",
  refused: "Host không cho chạy nữa",
  stopped: "Đã dừng mọi việc tự động",
};
for (const [word, text] of Object.entries(REASONS)) eq(reasonWord(tr, word), text, `the reason ${word}`);
for (const word of ["made-up", "constructor", ""]) eq(reasonWord(tr, word), REASONS.refused, `an unknown word: ${word}`);

// ---- the fence sentence (AC143) ----
const NONE = "Host này không có hàng rào: lần chạy có thể bắt đầu khi bạn không ngồi máy.";
const DROPPED = "Host chỉ chạy khi có hàng rào: tới lượt mà vẫn chưa có thì lệnh chờ bị bỏ.";
const STAYS = "Host chỉ chạy khi có hàng rào: lệnh chờ ở lại tới khi máy rào được, tối đa 24 giờ.";
eq(fenceNote(tr, { off: false, missing: null, onlyFenced: true }), "", "fenced");
eq(fenceNote(tr, { off: true, onlyFenced: false }), NONE, "off");
eq(fenceNote(tr, { off: false, missing: "bubblewrap" }), NONE, "a piece missing, not only fenced");
eq(fenceNote(tr, { off: true, onlyFenced: true }), DROPPED, "only fenced, sandbox off");
for (const missing of ["windows", "os"]) eq(fenceNote(tr, { off: false, onlyFenced: true, missing }), DROPPED, `only fenced, ${missing}`);
for (const missing of ["bubblewrap", "socat", "userns"]) eq(fenceNote(tr, { off: false, onlyFenced: true, missing }), STAYS, `only fenced, ${missing}`);
eq(fenceNote(tr, null), "Chưa đọc được hàng rào của host.", "not read");
eq(waitsMessage(tr, { host: "build-01", sandbox: { off: false } }), "Đang chờ chỗ chạy trên build-01. Tự chạy khi có chỗ.", "AC142, fenced");
eq(
  waitsMessage(tr, { host: "Máy này", key: "IKE-4", sandbox: { off: true } }),
  `Lượt giao IKE-4 đang chờ chỗ chạy trên Máy này. Xem ở Trang chủ.\n${NONE}`,
  "AC141, unfenced",
);

// ---- the field ----
eq(
  ["", " 8 ", "1", "64", "0", "65", "1.5", "-1", "abc", "100"].map((t) => limitFrom(t) ?? String(limitFrom(t))),
  ["null", 8, 1, 64, "undefined", "undefined", "undefined", "undefined", "undefined", "undefined"],
  "limitFrom",
);

// ---- the lines of the event log (AC156) ----
const lines = [
  ["place.asked", { request: "rq-secret", task: "tk-1" }, "tk-1 · Chờ chỗ chạy"],
  ["place.removed", { request: "rq-secret", task: "tk-2", reason: "old" }, "tk-2 · Không chạy: Đã chờ quá 24 giờ"],
  ["place.removed", { request: "rq-secret", task: "tk-3", reason: "cancelled" }, "tk-3 · Đã hủy lệnh chờ"],
  ["place.removed", { request: "rq-secret", task: "tk-4", reason: "rq-secret" }, "tk-4 · Không chạy: Host không cho chạy nữa"],
  ["place.limit", { limit: 3, by: "desktop-secret" }, "Giới hạn lần chạy: 3"],
  ["place.limit", { limit: null, by: "desktop-secret" }, "Giới hạn lần chạy: không giới hạn"],
] as const;
for (const [type, data, text] of lines) eq(placeLine(tr, type, data), text, `${type} ${JSON.stringify(data)}`);
eq(
  placeLine(tr, "place.asked", { request: "rq-secret", task: "tk-0123456789ab" }, "Fix login"),
  "Fix login · Chờ chỗ chạy",
  "the Task by the name the caller knows",
);
eq([placeLine(tr, "task.created", { task: "t" }), placeLine(tr, "place.new", { task: "t" })], [null, null], "not a line of this file");

// ---- the host for a new run (IKE-383): a free place counts before the runs going ----
const host = (id: string, headless: number, places?: unknown) => ({ id, headless, places: places === undefined ? null : fillPlaces(places) });
const pick = (...hosts: ReturnType<typeof host>[]) => leastOf(hosts)?.id;
const full = { limit: 1, going: 1 };
const waits = { limit: 4, going: 2, waiting: [{ task: "t", askedAt: "a" }] };
eq(pick(host("a", 1, full), host("b", 3, { limit: 4, going: 3 })), "b", "a full host comes after a free one");
eq(pick(host("a", 1, waits), host("b", 3, { limit: 4, going: 3 })), "b", "a host where a start waits has no free place");
eq(pick(host("a", 2, full), host("b", 3, { going: 9 })), "b", "a host with no limit is free");
eq(pick(host("a", 2, full), host("b", 3)), "b", "a host whose limit was not read counts by load, and is not left out");
eq(pick(host("a", 2), host("b", 1, { limit: 4, going: 1 })), "b", "among free hosts, fewest runs");
eq(pick(host("a", 1, { limit: 4, going: 1 }), host("b", 1)), "a", "a tie keeps the order");
eq(pick(host("a", 3, full), host("b", 2, waits)), "b", "all full: fewest runs, as before");
eq(pick(host("a", 2, full), host("b", 2, full)), "a", "all full and even: the order");
// the two rules meet on a host whose limit was taken away while a start still waits there: no limit wins
eq(pick(host("a", 1, { going: 1, waiting: waits.waiting }), host("b", 3)), "a", "no limit is free, a waiting start or not");
eq(leastOf([]), null, "no host");

console.log("places ok");
