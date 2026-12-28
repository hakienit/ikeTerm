// The Việc (work item) of the ikeTerm host on the Desktop: the wire types of the 14 `host_item_*` / `host_audit_*` commands, the rules that
// decide what the page offers and sends (moves, close, block, create, edit), the caps store's transition, and the clean-up of what the host
// returns. docs/v1-4-desktop-board-spec.md 13.2. Pure code (no Tauri, no React): src/lib/viec.check.ts runs it under node.
// Every user-facing text is in the component; this file returns codes, except the six status words (a key of the English table).
// the one shape of a line of the host log lives with the timeline that reads it (a type only: erased, so node runs this file without React)
import type { CheckUnmet } from "../types.ts";
export type { CheckUnmet };
import type { LogEvent } from "../components/HostTimelineView.tsx";
import type { RuleReason } from "./columnRules.ts";
import type { ExecutionObserved, GateKind, GateState, PlanState, StageState, TaskObserved } from "./tasks.ts";
import type { RunState } from "./workflows.ts";

// ---- types (13.2; every struct is camelCase on the wire; `?` = skipped when none, else `T | null`) ----

export const ITEM_STATUSES = ["backlog", "todo", "doing", "review", "done", "cancelled"] as const;
export type ItemStatus = (typeof ITEM_STATUSES)[number];
export type ItemTarget = "todo" | "doing" | "review" | "cancelled"; // no "done": item.rs:11-14
export const ITEM_TYPES = ["epic", "story", "task", "bug", "research"] as const;
export type ItemType = (typeof ITEM_TYPES)[number];
export type ItemNeed = "gate_pending" | "plan_proposed" | "failed" | "waiting";
export type RunOutcome = "succeeded" | "failed" | "cancelled" | "limit_reached";
export type RunPhase = "running" | "waiting" | "idle";
export type ItemSource = { tracker: string; key: string; url: string | null };
/** The typed assignee as the host finds it now (computed on each read, stored nowhere): the host skips each key it has nothing for. */
export type AssigneeNow = { kind?: AssigneeKind; id?: string; state?: string; missing?: boolean; workflowMissing?: boolean; unreadable?: boolean };
export type AssigneeKind = "agent" | "team" | "use";
/** What a create or an edit sends for a typed assignee. */
export type AssigneeRef = { kind: AssigneeKind; id: string };
export type WorkItem = {
  id: string;
  key: string;
  type: ItemType;
  parent: string | null;
  title: string;
  description: string;
  criteria: string;
  status: ItemStatus;
  rev: number;
  priority: number;
  labels: string[];
  assignee: string | null;
  assigneeTarget?: AssigneeNow;
  source: ItemSource | null;
  blocked: boolean;
  blockedReason: string | null;
  repo: string | null;
  repoId: string | null;
  decidedBy: string;
  deciderId: string;
  decidedAt: string;
  createdAt: string;
  updatedAt: string;
};
export type ItemCost = { usd: number; runs: number; costed: number; pruned: number; prunedUsd?: number };
export type ItemRunBrief = {
  id: string;
  attempt: number;
  observed: ExecutionObserved;
  outcome: RunOutcome | null;
  runPhase: RunPhase | null;
  failure: string | null;
  startedAt: string;
  endedAt: string | null;
};
export type ItemNewest = { task: string; state: TaskObserved; createdAt: string; execution: ItemRunBrief | null; run: { id: string; state: RunState } | null };
export type ItemCard = {
  item: WorkItem;
  newest: ItemNewest | null;
  linked: number;
  needsYou: boolean;
  why: ItemNeed[];
  cost: ItemCost;
  pr: string | null;
  /** The reason word of the latest refused column-rule trigger of this Việc, while it is still at the revision of that move (V1-8, Q31); absent on a host without the cap. */
  ruleRefused?: RuleReason;
};
export type ItemBoardOk = { cards: ItemCard[]; next?: string };
export type ItemListOk = { items: WorkItem[]; next?: string };
export type ItemOk = { item: WorkItem };
export type ChainTask = { id: string; title: string; desired: "active" | "cancelled"; state: TaskObserved; createdAt: string; updatedAt: string };
export type ChainRun = {
  id: string;
  task: string;
  attempt: number;
  desired: "running" | "stopped";
  observed: ExecutionObserved;
  outcome: RunOutcome | null;
  runPhase: RunPhase | null;
  mode: "terminal" | "headless" | "interactive";
  runtime: string;
  startedAt: string;
  endedAt: string | null;
  exitCode: number | null;
  costUsd: number | null;
  turns: number | null;
  failure: string | null;
  limitKind: string | null;
  limitResetsAt: string | null;
};
export type ChainStep = { key: string; title: string; state: StageState; gate: boolean; task: string | null };
export type ChainPlan = { id: string; task: string; state: PlanState; createdAt: string; steps: ChainStep[]; stepsCut: boolean };
export type ChainPush = { branch: string; url: string | null; pushing: boolean; blocked: string | null; error: string | null }; // no `pushed`
export type ChainGate = {
  id: string;
  task: string;
  kind: GateKind;
  state: GateState;
  execution: string | null;
  createdAt: string;
  decidedAt: string | null;
  decidedBy: string | null;
  run: string | null;
  stage: string | null;
  label: string | null;
  push: ChainPush | null;
};
export type ChainWfRun = {
  id: string;
  name: string;
  state: RunState;
  task: string;
  startedAt: string;
  endedAt: string | null;
  stages: { id: string; state: StageState }[];
};
export type ItemDetailOk = {
  card: ItemCard;
  tasks: ChainTask[];
  runs: ChainRun[];
  plans: ChainPlan[];
  gates: ChainGate[];
  wfruns: ChainWfRun[];
  prs: { task: string | null; url: string; at: string | null }[];
  diffTask: string | null;
  cut: string[];
};
export type ItemEventsOk = { events: unknown[]; next?: number }; // lines are cast to LogEvent only after `eventLines`
export type AuditEntry = {
  num: number;
  id: string;
  at: string;
  hostUid: string;
  kind: string;
  actor: string;
  deciderId: string | null;
  targetKind: string;
  targetId: string;
  item: string | null;
  task: string | null;
  execution: string | null;
  from: string | null;
  to: string | null;
  revBefore: number | null;
  revAfter: number | null;
  outcome: string | null;
  keyed: boolean;
  cpFirst: number | null;
  cpLast: number | null;
  cpCount: number | null;
};
export type AuditFlag = { tamperEvident: boolean; reasons: string[]; keyKind: string };
export type AuditListOk = { rows: AuditEntry[]; next?: number; flag: AuditFlag };
export type AuditVerifyOk = {
  status: "ok" | "broken" | "cannot_verify";
  rows: number;
  unchained: number;
  firstBad?: number;
  why?: string;
  ranges: { from: number; to: number; why: string }[];
  limits: string[];
  flag: AuditFlag;
};
export type HostError = { code: string; message: string }; // pty_host.rs:88-93

// args: deny_unknown_fields on every one, so an undefined key is never built and an emptied field goes in `clear`, never as null
export type ItemCreate = {
  title: string;
  type: ItemType;
  description?: string;
  criteria?: string;
  status?: "backlog" | "todo";
  parent?: string;
  priority?: number;
  labels?: string[];
  assignee?: string;
  assigneeTarget?: AssigneeRef;
  source?: { tracker: string; key: string; url?: string };
  repo?: string;
};
export type ItemEdit = {
  id: string;
  title?: string;
  type?: ItemType;
  description?: string;
  criteria?: string;
  parent?: string;
  priority?: number;
  labels?: string[];
  assignee?: string;
  assigneeTarget?: AssigneeRef;
  source?: ItemCreate["source"];
  repo?: string;
  clear?: ("parent" | "assignee" | "source" | "repo")[];
};
export type ItemList = { status?: ItemStatus; parent?: string; limit?: number; before?: string }; // cursor: a Việc id
export type ItemEvents = { item: string; limit?: number; before?: number }; // cursor: seq
export type AuditList = { limit?: number; before?: number; item?: string; target?: string; kind?: string }; // cursor: num
export type ItemMove = { id: string; to: ItemTarget; shownStatus: ItemStatus; shownRev: number };
export type ItemClose = { id: string; shownStatus: ItemStatus; shownRev: number; unmet?: CheckUnmet[] };
export type ItemBlock = { id: string; blocked: boolean; reason?: string };
export type ItemLink = { item: string; task: string };
export type ItemUnlink = { task: string };
export type ItemGet = { id: string };

// ---- words ----

/** The six status words. Each is a key of the English table (`en.ts`), which the check asserts. */
export const STATUS_WORD: Record<ItemStatus, string> = {
  backlog: "Chờ xếp",
  todo: "Chưa giao",
  doing: "Đang làm",
  review: "Chờ duyệt",
  done: "Xong",
  cancelled: "Đã hủy",
};

// ---- board, list ----

/** The columns of the board (Q7 b): Chưa giao, Đang làm, Chờ duyệt, Xong; Chờ xếp first when on; Đã hủy last when its filter is on. */
export function boardColumns(o: { backlog: boolean; cancelled: boolean }): ItemStatus[] {
  return [...(o.backlog ? (["backlog"] as const) : []), "todo", "doing", "review", "done", ...(o.cancelled ? (["cancelled"] as const) : [])];
}

/** The cards that pass the filters given: a status, one repo (equal to the card's `repo`), and the "cần bạn" mark. Order is kept. */
export function filterCards(cards: ItemCard[], f: { status?: ItemStatus; repo?: string; need?: boolean }): ItemCard[] {
  return cards.filter(
    (c) => (f.status === undefined || c.item.status === f.status) && (f.repo === undefined || c.item.repo === f.repo) && (!f.need || c.needsYou),
  );
}

// ---- writes (3.5) ----

/** What a move from `from` to `to` is, or null: the 14 allowed pairs of the 36 (`tasks/items.rs` `move_kind`). `done` is the close, never a move. */
export function actionFor(from: ItemStatus, to: ItemStatus): { kind: "move"; to: ItemTarget } | { kind: "close" } | null {
  if (to === "done") return from === "doing" || from === "review" ? { kind: "close" } : null;
  if (to === "cancelled") return from === "backlog" || from === "todo" || from === "doing" || from === "review" ? { kind: "move", to } : null;
  const ok =
    (from === "backlog" && to === "todo") ||
    (from === "todo" && to === "doing") ||
    (from === "doing" && (to === "review" || to === "todo")) ||
    (from === "review" && (to === "doing" || to === "todo")) ||
    ((from === "done" || from === "cancelled") && to === "todo");
  return ok ? { kind: "move", to: to as ItemTarget } : null;
}

/** The button of the notice after "Hủy"; its move is always to Chưa giao. An undo only for a Việc that was in Chưa giao. None from Chờ xếp, where a
 * reopen would pass its question over, and none where a rule of Chưa giao would, or might, start work. */
export const cancelButton = (from: ItemStatus, mayStart: boolean): "undo" | "reopen" | null =>
  mayStart || from === "backlog" ? null : from === "todo" ? "undo" : "reopen";

/** Whether the host takes a link to this Việc: it must be in Chưa giao, Đang làm or Chờ duyệt and have a repo (`store/items.rs` link rules). */
export const canLinkTo = (item: Pick<WorkItem, "status" | "repo">): boolean =>
  (item.status === "todo" || item.status === "doing" || item.status === "review") && !!item.repo;

/** `item.move` args: the status and revision of the Việc as the page showed it. */
export const moveArgs = (item: Pick<WorkItem, "id" | "status" | "rev">, to: ItemTarget): ItemMove => ({
  id: item.id,
  to,
  shownStatus: item.status,
  shownRev: item.rev,
});
/** `item.close` args, the same way. */
export const closeArgs = (item: Pick<WorkItem, "id" | "status" | "rev">, unmet?: CheckUnmet[]): ItemClose => ({
  id: item.id,
  shownStatus: item.status,
  shownRev: item.rev,
  // only what the owner was shown and agreed to, as the host said it (V4 14.2)
  ...(unmet && { unmet }),
});

export const TITLE_MAX = 200;
export const REASON_MAX = 200;
export type LineProblem = "empty" | "long" | "control";
/** What is wrong with a one-line text (the host's `line`): 1 to `max` code points once trimmed, no control character. */
export function lineProblem(s: string, max: number): LineProblem | null {
  const t = s.trim();
  if (t === "") return "empty";
  if ([...t].length > max) return "long";
  return /\p{Cc}/u.test(t) ? "control" : null;
}
export const titleProblem = (title: string) => lineProblem(title, TITLE_MAX);
/** What is wrong with a reason for a block (trimmed first: spaces only is "empty"), or null. */
export const blockProblem = (reason: string) => lineProblem(reason, REASON_MAX);

/** `item.block` args; null when blocking with a reason the host would refuse. The trimmed reason is what is sent; unblocking sends none. */
export function blockArgs(id: string, blocked: boolean, reason: string): ItemBlock | null {
  if (!blocked) return { id, blocked };
  return blockProblem(reason) ? null : { id, blocked, reason: reason.trim() };
}

/** What the create and edit forms hold. A string field is filled when it is not empty after trimming; `priority` when not null; `labels` when not empty. */
export type ItemForm = {
  title: string;
  type: ItemType;
  status?: "backlog" | "todo";
  description?: string;
  criteria?: string;
  parent?: string;
  priority?: number | null;
  labels?: string[];
  assignee?: string;
  /** A typed choice of the picker. `undefined`: the picker is off or untouched; `null`: it was chosen "Người" or "Không giao" (the text decides). */
  assigneeTarget?: AssigneeRef | null;
  repo?: string;
  source?: ItemCreate["source"] | null;
};
const filled = (s: string | undefined): s is string => s !== undefined && s.trim() !== "";

/** `item.create` args: `title` (trimmed), `type`, and only what the owner filled; no status when none was chosen (the host puts a new Việc in Chờ xếp). Null for a title the host would refuse. */
export function createArgs(f: ItemForm): ItemCreate | null {
  if (titleProblem(f.title)) return null;
  const a: ItemCreate = { title: f.title.trim(), type: f.type };
  if (f.status !== undefined) a.status = f.status;
  if (filled(f.description)) a.description = f.description;
  if (filled(f.criteria)) a.criteria = f.criteria;
  if (filled(f.parent)) a.parent = f.parent.trim();
  if (f.priority != null) a.priority = f.priority;
  if (f.labels && f.labels.length > 0) a.labels = f.labels;
  if (f.assigneeTarget) a.assigneeTarget = { kind: f.assigneeTarget.kind, id: f.assigneeTarget.id };
  else if (filled(f.assignee)) a.assignee = f.assignee.trim();
  if (f.source) a.source = f.source;
  if (filled(f.repo)) a.repo = f.repo.trim();
  return a;
}

const sameSource = (a: ItemSource | null, b: ItemCreate["source"] | null | undefined) =>
  a === null || !b ? (a === null) === !b : a.tracker === b.tracker && a.key === b.key && a.url === (b.url ?? null);

/**
 * `item.edit` args: only the fields that differ from `before`; an emptied `parent`, `assignee`, `source` or `repo` goes in `clear`; never a status.
 * A field left `undefined` in the form is not touched. Null when nothing changed, or when the title is one the host would refuse (ask `titleProblem` first).
 */
export function editArgs(before: WorkItem, f: ItemForm): ItemEdit | null {
  if (titleProblem(f.title)) return null;
  const a: ItemEdit = { id: before.id };
  const clear: NonNullable<ItemEdit["clear"]> = [];
  const title = f.title.trim();
  if (title !== before.title) a.title = title;
  if (f.type !== before.type) a.type = f.type;
  if (f.description !== undefined && f.description !== before.description) a.description = f.description;
  if (f.criteria !== undefined && f.criteria !== before.criteria) a.criteria = f.criteria;
  const text = (key: "parent" | "assignee" | "repo", now: string | undefined) => {
    if (now === undefined) return;
    const v = now.trim();
    if (v === "") {
      if (before[key] !== null) clear.push(key);
    } else if (v !== before[key]) a[key] = v;
  };
  text("parent", f.parent);
  if (f.priority != null && f.priority !== before.priority) a.priority = f.priority;
  if (f.labels && JSON.stringify(f.labels) !== JSON.stringify(before.labels)) a.labels = f.labels;
  if (f.assigneeTarget) {
    // a typed choice sends the one key and never the text; the same target as the stored one sends nothing (D92)
    const now = before.assigneeTarget;
    if (now?.kind !== f.assigneeTarget.kind || now.id !== f.assigneeTarget.id) a.assigneeTarget = { kind: f.assigneeTarget.kind, id: f.assigneeTarget.id };
  } else if (f.assigneeTarget === null && f.assignee !== undefined && f.assignee.trim() === "") {
    // "Không giao", chosen in the picker: the host ends the text and the typed value together, so one clear when either is stored
    if (before.assignee !== null || before.assigneeTarget != null) clear.push("assignee");
  } else text("assignee", f.assignee); // the box (no picker): only a difference from the stored text counts, so a typed Việc with no text is left alone
  if (f.source !== undefined && !sameSource(before.source, f.source)) {
    if (f.source) a.source = f.source;
    else clear.push("source");
  }
  text("repo", f.repo);
  if (clear.length > 0) a.clear = clear;
  return Object.keys(a).length > 1 ? a : null;
}

/** The cost of a run as the detail shows it: an ended run with no recorded cost is "none", never 0; a going one is "so far". */
export function runCost(r: Pick<ChainRun, "observed" | "costUsd">): { kind: "none" } | { kind: "sofar"; usd: number } | { kind: "final"; usd: number } {
  if (r.observed === "starting" || r.observed === "running") return { kind: "sofar", usd: r.costUsd ?? 0 };
  return r.costUsd === null ? { kind: "none" } : { kind: "final", usd: r.costUsd };
}

// ---- errors, caps (13.2) ----

/** A rejection as `{ code, message }`: an object with string `code` and `message` as is; anything else (a bare string) is `internal`. */
export function asHostError(e: unknown): HostError {
  if (e && typeof e === "object") {
    const { code, message } = e as Record<string, unknown>;
    if (typeof code === "string" && typeof message === "string") return { code, message };
  }
  return { code: "internal", message: String(e) };
}

export type Caps = "unknown" | "none" | "ready" | "notReady";
/** What a call to the host came to. `cmd` is the Tauri command name; `gen` the caps generation when the call was sent. */
export type CapsOutcome = { cmd: string; gen: number; typed?: true } & ({ kind: "page" } | { kind: "null" } | { kind: "ok" } | { kind: "error"; code: string });

/** Whether a call is a typed write: a create or an edit that carries a non-null `assigneeTarget` (a key present with `null` or `undefined` is not typed). */
export function isTypedWrite(cmd: string, args: object | undefined): boolean {
  return (cmd === "host_item_create" || cmd === "host_item_edit") && (args as { assigneeTarget?: unknown } | undefined)?.assigneeTarget != null;
}

/**
 * The caps after an answer. Only a page gives `ready`; only a `null` from the board, detail or events read, or `host_too_old` from a `host_item_*`
 * call, gives `none`; `no_host` and `host_stopping` give `notReady` from `ready` or `notReady`. Everything else changes nothing: `internal`
 * (also the fallback of `asHostError`), a write's `null` or success, any audit answer, and an answer of an older generation (`outcome.gen` is not `gen`).
 * Also `host_too_old` to a typed write (`typed`): the host lacks only the typed assignee, so the Việc caps stay as they were.
 */
export function capsAfter(prev: Caps, o: CapsOutcome, gen: number): Caps {
  if (o.gen !== gen || o.cmd.startsWith("host_audit_")) return prev;
  if (o.kind === "page") return "ready";
  if (o.kind === "null") return o.cmd === "host_item_board" || o.cmd === "host_item_detail" || o.cmd === "host_item_events" ? "none" : prev;
  if (o.kind === "error") {
    if (o.code === "host_too_old") return o.cmd.startsWith("host_item_") && !o.typed ? "none" : prev;
    if (o.code === "no_host" || o.code === "host_stopping") return prev === "ready" || prev === "notReady" ? "notReady" : prev;
  }
  return prev;
}

/** An event that moves the typed-assignee mark: a typed write refused `host_too_old`, a change of the Việc caps, or a new host generation. */
export type TypedEvent = { kind: "typedTooOld" } | { kind: "caps"; prev: Caps; next: Caps } | { kind: "gen" };
/**
 * Whether the picker is off because the host refused a typed write (`host_too_old`). Set by that refusal; cleared when the caps come back to `ready`
 * from something else (the host was read again) and when the generation changes; any other change, a page answer while already ready included, keeps it.
 */
export function typedOffAfter(off: boolean, e: TypedEvent): boolean {
  if (e.kind === "typedTooOld") return true;
  if (e.kind === "gen") return false;
  return e.next === "ready" && e.prev !== "ready" ? false : off;
}

/**
 * Whether the assignee is the text field: this machine's host said it lists no `item_assignee` (`host_status`, V3-2b), or it refused a typed write.
 * `null` (no host) and a missing flag (an older app build) are unknown: only the refusal counts then.
 */
export const noTypedAssignee = (flag: boolean | null | undefined, refused: boolean): boolean => flag === false || refused;

/** What to do with the remembered flag `iketerm.viecSeen` on a change of caps: set on entering `ready`, clear on entering `none`, else nothing. */
export function rememberAfter(prev: Caps, next: Caps): "set" | "clear" | null {
  if (next === "ready" && prev !== "ready") return "set";
  if (next === "none" && prev !== "none") return "clear";
  return null;
}

// ---- events (AC49) ----

const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

/** The lines `summary()` can read: an object with a numeric `seq`, a string `type` and an object `data`. Anything else is dropped; order is kept. */
export function eventLines(raw: unknown[]): LogEvent[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (x): x is LogEvent =>
      isObject(x) && typeof x.seq === "number" && typeof x.type === "string" && isObject(x.data) && (x.session == null || typeof x.session === "string"),
  );
}

/** A word of the host looked up in a table of ours: the table's text for a word it knows (an own key), else the word as it came. Never a prototype key. */
export const wordOf = (map: Record<string, string>, code: string): string => (Object.hasOwn(map, code) ? map[code] : code);

/**
 * The labels a form field means. The field shows the labels joined with ", "; a label may hold a comma (the host allows it), so a field the owner did not
 * change gives the labels as they were, never a re-split copy. A changed field is split on commas.
 */
export function labelsFrom(text: string, before: string[]): string[] {
  if (text === before.join(", ")) return before;
  return text
    .split(",")
    .map((l) => l.trim())
    .filter(Boolean);
}
