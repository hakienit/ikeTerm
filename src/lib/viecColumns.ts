// The columns of one repo's Việc board (docs/v1-8-column-rules-spec.md 3.10, 12.10). A column set is presentation only: the six statuses, each once,
// each with a name the owner chose and a shown flag. A Việc sits in the column of its status; the host stores no column. Kept in the Desktop's own
// file (`framework.json`, key `viecColumns`, by the Việc repo string). Pure code: src/lib/viecColumns.check.ts runs it under node.
import type { BoardColumn } from "./boardColumns.ts";
import { ITEM_STATUSES, STATUS_WORD, type ItemCard, type ItemStatus } from "./viec.ts";

export type ViecColumn = { status: ItemStatus; name: string; shown: boolean };

export const NAME_MAX = 40;
/** The four statuses whose columns the owner shows or hides; Chờ xếp and Đã hủy follow the board's two toggles (D15). */
export const MIDDLE: ItemStatus[] = ["todo", "doing", "review", "done"];
// oxlint-disable-next-line no-control-regex -- a control character is what a column name must not hold
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;
const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

export type NameProblem = "empty" | "long" | "control";
/** Why a column name is refused, or null. The name is judged trimmed (the editor saves it trimmed). */
export function nameProblem(name: string): NameProblem | null {
  const t = name.trim();
  return t === "" ? "empty" : Array.from(t).length > NAME_MAX ? "long" : CONTROL.test(t) ? "control" : null;
}

/** Today's board: the six statuses in order, each under its own word, all shown. Chờ xếp and Đã hủy are shown by the toggles, not by this flag. */
export const sampleSet = (): ViecColumn[] => ITEM_STATUSES.map((status) => ({ status, name: STATUS_WORD[status], shown: true }));

type Say = (key: string, params?: Record<string, string | number>) => string;
const plain: Say = (k, p) => k.replace(/\{(\w+)\}/g, (_, n: string) => String(p?.[n]));

type Problem = { code: "dupe" | "none_shown" | NameProblem; status?: ItemStatus };
function problems(set: ViecColumn[]): Problem[] {
  const out: Problem[] = [];
  if (set.length !== ITEM_STATUSES.length || new Set(set.map((c) => c.status)).size !== ITEM_STATUSES.length) out.push({ code: "dupe" });
  if (!set.some((c) => MIDDLE.includes(c.status) && c.shown)) out.push({ code: "none_shown" });
  for (const c of set) {
    const p = nameProblem(c.name);
    if (p) out.push({ code: p, status: c.status });
  }
  return out;
}

/** The sentences that stop a save; empty when the set is fine. `say` is `tr` in the app. */
export function setProblems(set: ViecColumn[], say: Say = plain): string[] {
  return problems(set).map((p) => {
    const status = p.status ? say(STATUS_WORD[p.status]) : "";
    return p.code === "dupe"
      ? say("Mỗi trạng thái chỉ có một cột.")
      : p.code === "none_shown"
        ? say("Cần ít nhất một cột hiện trong Chưa giao, Đang làm, Chờ duyệt, Xong.")
        : p.code === "empty"
          ? say("Cột {status}: nhập tên.", { status })
          : p.code === "long"
            ? say("Cột {status}: tên tối đa {max} ký tự.", { status, max: NAME_MAX })
            : say("Cột {status}: tên không có ký tự điều khiển.", { status });
  });
}

/** The set with every name trimmed: what the editor saves and what `parseSet` reads back. */
export const trimSet = (set: ViecColumn[]): ViecColumn[] => set.map((c) => ({ ...c, name: c.name.trim() }));

/** A stored set read back: rebuilt entry by entry, or null for anything outside the shape (the caller then uses the sample set, as `parsePrefs` does). */
export function parseSet(raw: unknown): ViecColumn[] | null {
  if (!Array.isArray(raw) || raw.length !== ITEM_STATUSES.length) return null;
  const set: ViecColumn[] = [];
  for (const e of raw as unknown[]) {
    if (!e || typeof e !== "object" || Array.isArray(e)) return null;
    const o = e as Record<string, unknown>;
    if (!ITEM_STATUSES.includes(o.status as ItemStatus) || typeof o.name !== "string" || typeof o.shown !== "boolean") return null;
    set.push({ status: o.status as ItemStatus, name: o.name.trim(), shown: o.shown });
  }
  return problems(set).length === 0 ? set : null;
}

/** The set of a repo: its own when the file holds a good one, else the sample set (no repo, no set, any bad value). Own keys only. */
export function setFor(sets: unknown, repo: string): ViecColumn[] {
  if (repo === "" || !sets || typeof sets !== "object" || Array.isArray(sets) || !own(sets, repo)) return sampleSet();
  return parseSet((sets as Record<string, unknown>)[repo]) ?? sampleSet();
}

/** The set the board draws: the repo's own only on a host that lists the cap (last known `true` kept); without it, today's columns even when the file holds a set. */
export const boardSet = (cap: boolean, sets: unknown, repo: string): ViecColumn[] => (cap ? setFor(sets, repo) : sampleSet());

/**
 * The file's `viecColumns` with `repo` set to `set`. Other repos' entries are kept as they are (a newer Desktop may hold another shape; reads go through
 * `setFor`, which refuses a bad one), but a value that is not a plain object is never spread.
 */
export function withSet(sets: unknown, repo: string, set: ViecColumn[]): Record<string, ViecColumn[]> {
  const kept = sets && typeof sets === "object" && !Array.isArray(sets) ? Object.entries(sets).filter(([k]) => k !== repo) : [];
  // `fromEntries` makes own properties, so a repo called `__proto__` stays data
  return Object.fromEntries([...kept, ...(repo ? [[repo, trimSet(set)] as const] : [])]) as Record<string, ViecColumn[]>;
}

/** The statuses that have a column on the board, in the set's order. Chờ xếp and Đã hủy follow the toggles. With the sample set it is `boardColumns(toggles)`. */
export function shownStatuses(set: ViecColumn[], toggles: { backlog: boolean; cancelled: boolean }): ItemStatus[] {
  return set.filter((c) => (c.status === "backlog" ? toggles.backlog : c.status === "cancelled" ? toggles.cancelled : c.shown)).map((c) => c.status);
}

/** The name a column shows: its own word translated while the owner has not renamed it, else the owner's text. */
export const columnName = (set: ViecColumn[], status: ItemStatus, say: Say = plain): string => {
  const c = set.find((x) => x.status === status);
  return !c || c.name === STATUS_WORD[status] ? say(STATUS_WORD[status]) : c.name;
};

// ---- edits: each returns a new set and touches no Việc ----

const edit = (set: ViecColumn[], status: ItemStatus, f: (c: ViecColumn) => ViecColumn) => set.map((c) => (c.status === status ? f(c) : c));
export const rename = (set: ViecColumn[], status: ItemStatus, name: string): ViecColumn[] => edit(set, status, (c) => ({ ...c, name }));
export const setShown = (set: ViecColumn[], status: ItemStatus, shown: boolean): ViecColumn[] => edit(set, status, (c) => ({ ...c, shown }));
function swap(set: ViecColumn[], status: ItemStatus, d: -1 | 1): ViecColumn[] {
  const i = set.findIndex((c) => c.status === status);
  const j = i + d;
  if (i < 0 || j < 0 || j >= set.length) return set;
  const next = [...set];
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}
export const moveUp = (set: ViecColumn[], status: ItemStatus): ViecColumn[] => swap(set, status, -1);
export const moveDown = (set: ViecColumn[], status: ItemStatus): ViecColumn[] => swap(set, status, 1);

/** The Việc that have no column: how many sit in each of the four middle statuses that the board does not show. Chờ xếp and Đã hủy follow their toggles and are never counted. */
export function hiddenWith(cards: ItemCard[], shown: ItemStatus[]): Partial<Record<ItemStatus, number>> {
  const out: Partial<Record<ItemStatus, number>> = {};
  for (const c of cards) {
    const s = c.item.status;
    if (MIDDLE.includes(s) && !shown.includes(s)) out[s] = (out[s] ?? 0) + 1;
  }
  return out;
}

/** The statuses of a set that a hide would newly take off the board, compared with the set it replaces: the dialog names the rules among them (D18). */
export const newlyHidden = (before: ViecColumn[], after: ViecColumn[]): ItemStatus[] =>
  MIDDLE.filter((s) => before.find((c) => c.status === s)?.shown !== false && after.find((c) => c.status === s)?.shown === false);

// ---- the conversion of an old per-repo set (3.10) ----

const ROLE_STATUS: Record<string, ItemStatus> = { todo: "todo", doing: "doing", review: "review", done: "done" };

export type ConvCode = "kept" | "second_of_role" | "no_role" | "added_hidden";
/** What happened to one old column (or to a missing status): data, so the screen words it. `result` is where it went: a column of the set, or nowhere. */
export type ConvLine = {
  name: string;
  result: "column" | "dropped";
  code: ConvCode;
  status?: ItemStatus;
  /** The old tracker statuses and handler of a column left out, named so the owner can remake them as a rule. */
  tracker?: string[];
  handler?: BoardColumn["handler"]["kind"];
};

/** An old name made fit: no control character, trimmed, at most NAME_MAX; the status's own word when nothing is left. */
function cleanName(raw: string, status: ItemStatus): string {
  const t = Array.from(raw.replace(new RegExp(CONTROL.source, "g"), " "))
    .slice(0, NAME_MAX)
    .join("")
    .trim();
  return t || STATUS_WORD[status];
}

/**
 * The old columns of a repo as a set: the first column of each role (todo, doing, review, done) keeps its name and order; a second of a role and a
 * column with no role are listed and not converted; the middle statuses left over are added hidden. With no column converted the set is the sample set.
 * Pure: converting twice gives the same set.
 */
export function convertColumns(old: BoardColumn[]): { set: ViecColumn[]; lines: ConvLine[] } {
  // `boards` comes from the file, which `isFramework` does not check below the top level: read every field as untrusted
  const middle: ViecColumn[] = [];
  const lines: ConvLine[] = [];
  for (const raw of Array.isArray(old) ? (old as unknown[]) : []) {
    if (!raw || typeof raw !== "object") continue;
    const c = raw as Partial<Record<keyof BoardColumn, unknown>>;
    const name = typeof c.name === "string" ? c.name : "";
    const status = typeof c.role === "string" && own(ROLE_STATUS, c.role) ? ROLE_STATUS[c.role] : undefined;
    const kind = (c.handler as { kind?: unknown } | null | undefined)?.kind;
    const base = {
      name,
      tracker: Array.isArray(c.statuses) ? c.statuses.filter((x): x is string => typeof x === "string") : [],
      handler: (kind === "workflow" || kind === "prompt" ? kind : "none") as ConvLine["handler"],
    };
    if (!status) lines.push({ ...base, result: "dropped", code: "no_role" });
    else if (middle.some((m) => m.status === status)) lines.push({ ...base, result: "dropped", code: "second_of_role", status });
    else {
      middle.push({ status, name: cleanName(name, status), shown: true });
      lines.push({ name, result: "column", code: "kept", status });
    }
  }
  if (middle.length === 0) return { set: sampleSet(), lines };
  const added = MIDDLE.filter((s) => !middle.some((m) => m.status === s));
  for (const s of added) lines.push({ name: STATUS_WORD[s], result: "column", code: "added_hidden", status: s });
  return {
    set: [
      { status: "backlog", name: STATUS_WORD.backlog, shown: true },
      ...middle,
      ...added.map((status) => ({ status, name: STATUS_WORD[status], shown: false })),
      { status: "cancelled", name: STATUS_WORD.cancelled, shown: true },
    ],
    lines,
  };
}

/** One conversion line as a sentence for the owner. `say` is `tr`. */
export function convLineText(l: ConvLine, say: Say = plain): string {
  const status = l.status ? say(STATUS_WORD[l.status]) : "";
  if (l.code === "kept") return say("Thành cột {status}, giữ tên và thứ tự.", { status });
  if (l.code === "added_hidden") return say("Chưa có cột cũ cho trạng thái này: thêm cột {status}, đang ẩn.", { status });
  if (l.code === "second_of_role") return say("Không chuyển: đã có một cột cho {status}, mỗi trạng thái chỉ một cột.", { status });
  const handler = l.handler === "workflow" ? say("chạy quy trình") : l.handler === "prompt" ? say("gõ chỉ dẫn vào tab") : say("không có việc xử lý");
  return say("Không chuyển: cột không có vai trò. Trạng thái tracker: {tracker}; việc xử lý: {handler}.", {
    tracker: l.tracker?.length ? l.tracker.join(", ") : "-",
    handler,
  });
}
