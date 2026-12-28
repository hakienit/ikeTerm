// The Desktop's side of the Việc of this machine's host (docs/v1-4-desktop-board-spec.md 13.2 to 13.4): the 14 wrappers of the `host_item_*` and
// `host_audit_*` commands (never a `hostId`: V1-3 refuses every other host), the caps store (which says whether this host has Việc, and whether it is
// ready), the one lane that runs every board read, the probe, the board store that the poller keeps up, the single-flight detail read, and the link
// opener. The rules themselves are pure and live in viec.ts, viecPoll.ts and viecImport.ts; this file only wires them to Tauri, the clock and React.
import { invoke } from "@tauri-apps/api/core";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect, useState, useSyncExternalStore } from "react";
import { tr } from "@/lib/i18n";
import type { Task } from "@/lib/tasks";
import type { CheckUnmet } from "@/types";
import { safeUrl } from "@/lib/trace";
import {
  ITEM_STATUSES,
  asHostError,
  capsAfter,
  isTypedWrite,
  noTypedAssignee,
  rememberAfter,
  typedOffAfter,
  type AuditList,
  type AuditListOk,
  type AuditVerifyOk,
  type Caps,
  type CapsOutcome,
  type HostError,
  type ItemBoardOk,
  type ItemCard,
  type ItemClose,
  type ItemCreate,
  type ItemDetailOk,
  type ItemEdit,
  type ItemEvents,
  type ItemEventsOk,
  type ItemGet,
  type ItemList,
  type ItemListOk,
  type ItemMove,
  type ItemOk,
  type ItemStatus,
} from "@/lib/viec";
import { fillPlaces, noPlaces, type Places } from "@/lib/places";
import {
  PAGE_LIMIT,
  addOnDemand,
  applyCycle,
  createFlights,
  createLane,
  createPoller,
  cycleStatuses,
  dropIfMoved,
  dropWritten,
  mergeCycle,
  replaceCard,
  olderRequest,
  olderStale,
  runCycle,
  type BoardRequest,
  type CycleResult,
  type CycleView,
  type OnDemand,
  type Poller,
  type RunFlags,
} from "@/lib/viecPoll";

// ---- the caps store (13.2) ----

const SEEN = "iketerm.viecSeen";
const seen = () => {
  try {
    return localStorage.getItem(SEEN) === "1";
  } catch {
    return false;
  }
};
let caps: Caps = seen() ? "notReady" : "unknown";
let gen = 0;
/** The picker of typed assignees is off: the host refused a typed write `host_too_old` (it lacks only `item_assignee`). Cleared by `typedOffAfter`. */
let typedOffNow = false;
/** `itemAssignee` of the last `host_status` of this generation: kept apart from the refusal, which the caps coming back to `ready` clears. */
let assigneeFlag: boolean | null | undefined;
const capSubs = new Set<() => void>();
const capListeners = new Set<(c: Caps, prev: Caps) => void>();

function changeCaps(next: Caps) {
  if (next === caps) return;
  const prev = caps;
  caps = next;
  typedOffNow = typedOffAfter(typedOffNow, { kind: "caps", prev, next });
  const flag = rememberAfter(prev, next);
  try {
    if (flag === "set") localStorage.setItem(SEEN, "1");
    else if (flag === "clear") localStorage.removeItem(SEEN);
  } catch {
    // the flag is only a convenience at the next launch
  }
  capSubs.forEach((f) => f());
  capListeners.forEach((f) => f(next, prev));
  syncProbe();
}
/** What a call came to: the caps move by `capsAfter`, with the generation the call was sent in. */
const feed = (o: CapsOutcome) => changeCaps(capsAfter(caps, o, gen));

const subscribeCaps = (f: () => void) => (capSubs.add(f), () => void capSubs.delete(f));
/** Whether this host has Việc: `unknown`, `none`, `ready` or `notReady` (a host that had them and is not answering now). */
export const useViecCaps = (): Caps => useSyncExternalStore(subscribeCaps, () => caps);
export const useGen = () => useSyncExternalStore(subscribeCaps, () => gen);
/** Whether the picker is off on this host: it says it lacks `item_assignee`, or it refused a typed write (until the caps are read ready again or it restarts). */
export const typedOff = () => noTypedAssignee(assigneeFlag, typedOffNow);
/** What `host_status` said of `item_assignee`, so an old host shows the text field from the first time. */
export function seeItemAssignee(flag: boolean | null | undefined) {
  if (flag === assigneeFlag) return;
  assigneeFlag = flag;
  capSubs.forEach((f) => f());
}
export const useTypedOff = (): boolean => useSyncExternalStore(subscribeCaps, typedOff);
/** A plain subscription to the caps store (not a consumer: it never starts the probe). Returns the way to stop. */
export function onViecCaps(listener: (c: Caps, prev: Caps) => void): () => void {
  capListeners.add(listener);
  return () => void capListeners.delete(listener);
}

/** A host restart: the answers of the generation before no longer count, the cards are read again, and a remembered host is "not ready", not gone. */
export function resetViecCaps() {
  gen += 1;
  writeCount += 1;
  typedOffNow = typedOffAfter(typedOffNow, { kind: "gen" });
  assigneeFlag = undefined;
  const prev = caps;
  caps = seen() ? "notReady" : "unknown";
  results = [];
  od = {};
  cap = {};
  snap = { ...EMPTY };
  if (mounts > 0) startPoller();
  else stopPoller();
  capSubs.forEach((f) => f());
  boardSubs.forEach((f) => f());
  if (caps !== prev) capListeners.forEach((f) => f(caps, prev));
  syncProbe();
}

// ---- the 14 wrappers ----

const notReady = (): HostError => ({ code: "not_ready", message: tr("Host chưa sẵn sàng. Đợi host nối lại rồi thử lại.") });

/** One call: `{ args }` and no `hostId` key (AC3). Its answer or rejection moves the caps. A rejection is always a `{ code, message }`. */
async function call<T>(cmd: string, args?: object): Promise<T> {
  const g = gen;
  const typed = isTypedWrite(cmd, args);
  try {
    const r = await invoke<T | null>(cmd, args === undefined ? undefined : { args });
    const page = cmd === "host_item_board" && typeof r === "object" && r !== null && Array.isArray((r as { cards?: unknown }).cards);
    feed({ cmd, gen: g, kind: r === null ? "null" : page ? "page" : "ok" });
    return r as T;
  } catch (e) {
    const h = asHostError(e);
    feed({ cmd, gen: g, kind: "error", code: h.code, ...(typed ? { typed: true as const } : {}) });
    if (typed && h.code === "host_too_old" && g === gen && !typedOffNow) {
      typedOffNow = typedOffAfter(typedOffNow, { kind: "typedTooOld" });
      capSubs.forEach((f) => f());
    }
    throw h;
  }
}
/** A write refuses at once, with no call, unless the host is ready (AC2). */
/**
 * A counter raised whenever a write settles, from any screen (the card menu, a dialog, the detail), and whenever the host's generation changes. A read of a
 * detail or an audit page made at another value than the call in flight began at starts its own call: it must show what the write changed.
 */
let writeCount = 0;
export const writeEpoch = () => writeCount;
async function write<T>(cmd: string, args: object): Promise<T> {
  if (caps !== "ready") throw notReady();
  try {
    return await call<T>(cmd, args);
  } finally {
    writeCount += 1;
  }
}

export const itemCreate = (a: ItemCreate) => write<ItemOk>("host_item_create", a);
export const itemEdit = (a: ItemEdit) => write<ItemOk>("host_item_edit", a);
export const itemMove = (a: ItemMove) => write<ItemOk>("host_item_move", a);
export const itemClose = (a: ItemClose) => write<ItemOk>("host_item_close", a);
/** What "Xong" would be refused for now; [] when it would close, and on a host that does not tell (V4 14.2). Not `host_item_*`: an old host must not hide the board. */
export const itemUnmet = (a: { item: string }) => call<{ unmet: CheckUnmet[] }>("host_check_unmet", a);
export const itemBlock = (a: { id: string; blocked: boolean; reason?: string }) => write<ItemOk>("host_item_block", a);
export const itemLink = (a: { item: string; task: string }) => write<ItemOk>("host_item_link", a);
export const itemUnlink = (a: { task: string }) => write<null>("host_item_unlink", a).then(() => undefined);
export const itemGet = (a: ItemGet) => call<ItemOk>("host_item_get", a);
export const itemList = (a: ItemList) => call<ItemListOk>("host_item_list", a);
export const itemDetail = (a: ItemGet) => call<ItemDetailOk | null>("host_item_detail", a);
export const itemEvents = (a: ItemEvents) => call<ItemEventsOk | null>("host_item_events", a);
export const auditList = (a: AuditList) => call<AuditListOk>("host_audit_list", a);
export const auditVerify = () => call<AuditVerifyOk>("host_audit_verify");

// ---- the read lane: one board read at a time in the whole app ----

const lane = createLane();
/** `host_item_board` through the lane (the probe, each page of a cycle, an on-demand page). `null`: the host has no board read. */
export const itemBoard = (a: BoardRequest | { status: ItemStatus; limit: number }) => lane.run(() => call<ItemBoardOk | null>("host_item_board", a));
/** A board page for the pure cycle: a `null` answer (which has moved the caps to `none`) ends the read as a failure. */
async function readBoardPage(req: BoardRequest): Promise<ItemBoardOk> {
  const r = await itemBoard(req);
  if (r === null) throw { code: "no_board", message: tr("Host này không có bảng Việc.") } satisfies HostError;
  return r;
}

// ---- the probe: does this host have Việc? ----

let consumers = 0;
let probeTimer: ReturnType<typeof setTimeout> | undefined;
let probing: number | null = null; // the generation of the probe in flight
const probeWanted = () => consumers > 0 && poller === null && (caps === "unknown" || caps === "notReady") && !document.hidden;

/** Starts, keeps or stops the probe by what is true now. One probe in flight per generation, shared by every consumer and StrictMode's second effect. */
function syncProbe() {
  if (!probeWanted()) {
    if (probeTimer !== undefined) clearTimeout(probeTimer);
    probeTimer = undefined;
    return;
  }
  if (probeTimer !== undefined || probing === gen) return;
  probeTimer = setTimeout(runProbe, 0);
}
function runProbe() {
  probeTimer = undefined;
  if (!probeWanted()) return;
  const g = gen;
  probing = g;
  itemBoard({ status: "todo", limit: 1 })
    .catch(() => undefined)
    .finally(() => {
      if (probing === g) probing = null;
      if (g === gen && probeWanted()) probeTimer = setTimeout(runProbe, 5000);
      else syncProbe();
    });
}
/** A screen that needs to know whether this host has Việc (the ticket pane, the Lượt giao pane) says so while it is mounted: the probe runs for it. */
export function useViecConsumer() {
  useEffect(() => {
    consumers += 1;
    syncProbe();
    return () => {
      consumers -= 1;
      syncProbe();
    };
  }, []);
}
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    poller?.[document.hidden ? "hide" : "show"]();
    syncProbe();
  });
}

// ---- the board store, kept up by the poller (13.2, 13.4) ----

/** What the screen shows of the board. `more[status]`: the host has more of that status than is loaded. */
export type BoardSnap = {
  cards: ItemCard[];
  loaded: boolean;
  error: HostError | null;
  more: Partial<Record<ItemStatus, boolean>>;
  olderBusy: ItemStatus | null;
  /** The view (`viewKey`) the last good cycle read; null before the first one. */
  of: string | null;
};
const EMPTY: BoardSnap = { cards: [], loaded: false, error: null, more: {}, olderBusy: null, of: null };
let snap: BoardSnap = { ...EMPTY };
let results: CycleResult[] = []; // the last cycle that went well
let od: OnDemand = {}; // the pages read on demand
let cap: Partial<Record<ItemStatus, string | null>> = {}; // where the pages of each status of the last cycle ended
let boardView: CycleView = { mode: "board", backlogOn: false, cancelledOn: false, listStatus: "open" };
const boardSubs = new Set<() => void>();
const viewKey = (v: CycleView) => `${v.mode}|${v.backlogOn}|${v.cancelledOn}|${v.listStatus}`;

function publish(patch: Partial<BoardSnap> = {}, cards?: ItemCard[]) {
  const more: BoardSnap["more"] = {};
  for (const s of ITEM_STATUSES) if ((od[s] ? od[s]!.next : (cap[s] ?? null)) !== null) more[s] = true;
  snap = { ...snap, ...patch, cards: cards ?? mergeCycle(results, od), more };
  boardSubs.forEach((f) => f());
}

async function runBoard(flags: RunFlags, g: number) {
  const read = viewKey(boardView);
  const out = await runCycle(readBoardPage, cycleStatuses(boardView), flags);
  // a kick or a stop marked this run: nothing of it is used; so is a run of a host that restarted since
  if (out === null || flags.stale || flags.stopped || g !== gen) return;
  if (out.ok) {
    results = out.results;
    cap = {};
    for (const r of out.results) {
      cap[r.status] = r.capped ? r.next : null;
      od = dropIfMoved(od, r.status, r.capped ? r.next : null);
    }
  }
  // merged when it went well; after a rejected read every card of the last good cycle stays and the error is shown
  const next = applyCycle(snap.cards, out, od);
  publish(out.ok ? { loaded: true, of: read, error: next.error } : { error: next.error }, next.cards);
}

let poller: Poller | null = null;
let mounts = 0;
let stopTimer: ReturnType<typeof setTimeout> | undefined;
function startPoller() {
  stopPoller();
  const g = gen;
  poller = createPoller({ setTimer: (f, ms) => setTimeout(f, ms), clearTimer: (h) => clearTimeout(h), run: (flags) => runBoard(flags, g) });
  if (!document.hidden) poller.show();
  syncProbe();
}
function stopPoller() {
  poller?.stop();
  poller = null;
  syncProbe();
}
/** The Việc screen is on: one poller for the app, shared by StrictMode's double effect (the last unmount stops it a tick later). */
function mountBoard(): () => void {
  mounts += 1;
  if (stopTimer !== undefined) clearTimeout(stopTimer);
  stopTimer = undefined;
  if (!poller) startPoller();
  return () => {
    mounts -= 1;
    if (mounts === 0)
      stopTimer = setTimeout(() => {
        stopTimer = undefined;
        if (mounts === 0) stopPoller();
      }, 0);
  };
}
/** A change of view reads again at once; pages read on demand belong to the view they were read in. */
function setBoardView(v: CycleView) {
  const changed = viewKey(v) !== viewKey(boardView);
  boardView = v;
  if (!changed) return;
  od = {};
  publish();
  poller?.kick();
}

/**
 * The next page of a status, read once through the lane ("Cũ hơn"). Where it reads from is fixed now, before it waits behind a cycle; a page that no
 * longer fits when it arrives (a cycle moved the first page, the view or the host changed, another page was added) is discarded.
 */
async function loadOlder(status: ItemStatus) {
  if (snap.olderBusy !== null) return;
  const req = olderRequest(od, cap, status);
  if (!req) return;
  const g = gen;
  const key = viewKey(boardView);
  publish({ olderBusy: status });
  try {
    const page = await readBoardPage({ status, limit: PAGE_LIMIT, before: req.cursor });
    if (g !== gen) return;
    if (key !== viewKey(boardView) || olderStale(od, cap, status, req)) return publish({ olderBusy: null });
    od = addOnDemand(od, status, req.from, page);
    publish({ olderBusy: null, error: null });
  } catch (e) {
    if (g === gen) publish({ olderBusy: null, error: asHostError(e) });
  }
}
/** After a write, refused or not: the Việc leaves the on-demand pages, and one cycle runs at once. */
function afterWrite(id?: string) {
  if (id) od = dropWritten(od, id);
  publish();
  poller?.kick();
}
/** A fresh copy of one Việc (read by a dialog) replaces its copy on the on-demand pages, which no cycle reads again; the first pages follow their own cycle. */
export function replaceOnDemand(card: ItemCard) {
  if (!ITEM_STATUSES.some((s) => od[s]?.cards.some((c) => c.item.id === card.item.id))) return;
  od = replaceCard(od, card);
  publish();
}
/** "Tải lại bảng Việc": the on-demand pages are dropped and every page is read again. */
function reload() {
  od = {};
  publish();
  poller?.kick();
}

const subscribeBoard = (f: () => void) => (boardSubs.add(f), () => void boardSubs.delete(f));
/** The board for the Việc screen: the loaded cards (a cycle's, and the pages read on demand), what went wrong, and the ways to read more. */
export function useViecBoard(view: CycleView) {
  const state = useSyncExternalStore(subscribeBoard, () => snap);
  const g = useGen();
  const key = viewKey(view);
  // the view is set before the poller starts, so its first cycle reads what is shown; a later change kicks it
  useEffect(() => setBoardView(view), [key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => mountBoard(), [g]);
  // `current`: the cards are of this view; false until a cycle has read it after another view was shown
  return { ...state, current: state.of === key, reload, loadOlder, afterWrite };
}

/** The Việc loaded now, read once for a dialog that is opened where the board is not mounted (the import): open statuses, Chờ xếp, Xong, Đã hủy. */
export async function readLoadedCards(): Promise<ItemCard[]> {
  const out = await runCycle(readBoardPage, cycleStatuses({ mode: "board", backlogOn: true, cancelledOn: true, listStatus: "open" }), {
    stale: false,
    stopped: false,
  });
  if (out === null) return [];
  if (!out.ok) throw out.error;
  return mergeCycle(out.results, {});
}

// ---- the detail, once per id ----

const detailFlights = createFlights<ItemDetailOk | null>();
/**
 * One `host_item_detail` call per id at a time, shared while nothing has been written since it began: a reload press, and StrictMode's second effect,
 * share it (AC11); a read after any write, wherever the write came from, or after a restart, starts its own (`writeEpoch`).
 */
export const readDetail = (id: string): Promise<ItemDetailOk | null> => detailFlights.run(id, writeCount, () => itemDetail({ id }));

// ---- Lượt giao to link, links ----

/** The root Lượt giao of this machine's host (a Plan step or a workflow stage is not one). No `hostId`, whatever host the Lượt giao pane shows. */
export async function taskRoots(): Promise<Task[]> {
  const all = await invoke<Task[]>("task_list", { limit: 200 });
  return all.filter((t) => !t.run && !t.plan);
}

/** What waits for a place on this machine (V3-5); null on a host with no limit of runs. Rejects with the host's words. No `hostId`, as above. */
export const taskWaits = (): Promise<Places | null> => invoke<unknown>("host_place_list").then(fillPlaces, noPlaces);

/** The only place an address is opened: `safeUrl` first (http and https), then the opener. */
export function openLink(url: string): Promise<void> | undefined {
  const u = safeUrl(url);
  if (u) return openUrl(u);
}

// ---- what the owner chose to see, kept for the next launch ----

const VIEW_KEY = "iketerm.viecView";
export type ViecPrefs = {
  mode: CycleView["mode"];
  /** The repo the board is narrowed to ("" for all): only compared with a card's repo, never shown as markup. */
  repo: string;
  need: boolean;
  backlogOn: boolean;
  cancelledOn: boolean;
  listStatus: CycleView["listStatus"];
};
const DEFAULT_PREFS: ViecPrefs = { mode: "board", repo: "", need: false, backlogOn: false, cancelledOn: false, listStatus: "open" };
/** The saved view: each value is checked against its allowed set, and anything else is the default. */
export function parsePrefs(raw: string | null): ViecPrefs {
  let o: Record<string, unknown> = {};
  try {
    const v: unknown = raw ? JSON.parse(raw) : {};
    if (v && typeof v === "object" && !Array.isArray(v)) o = v as Record<string, unknown>;
  } catch {
    // the default
  }
  const d = DEFAULT_PREFS;
  return {
    mode: o.mode === "board" || o.mode === "list" || o.mode === "backlog" ? o.mode : d.mode,
    repo: typeof o.repo === "string" && o.repo.length <= 1000 ? o.repo : d.repo,
    need: o.need === true,
    backlogOn: o.backlogOn === true,
    cancelledOn: o.cancelledOn === true,
    listStatus: o.listStatus === "open" || ITEM_STATUSES.includes(o.listStatus as ItemStatus) ? (o.listStatus as ViecPrefs["listStatus"]) : d.listStatus,
  };
}
export function useViecPrefs(): [ViecPrefs, (patch: Partial<ViecPrefs>) => void] {
  const [prefs, set] = useState<ViecPrefs>(() => {
    try {
      return parsePrefs(localStorage.getItem(VIEW_KEY));
    } catch {
      return DEFAULT_PREFS;
    }
  });
  return [
    prefs,
    (patch) =>
      set((p) => {
        const next = { ...p, ...patch };
        try {
          localStorage.setItem(VIEW_KEY, JSON.stringify(next));
        } catch {
          // only a convenience
        }
        return next;
      }),
  ];
}
