// How the Desktop reads the board of Việc (docs/v1-4-desktop-board-spec.md 13.2): which statuses a cycle reads and how many pages each, the paging by
// cursor, one read at a time (the lane), a cycle that stops at its first failure, the merge of a cycle with the pages read on demand, and the
// poller (5 s after a run ended, single flight, `kick` marks a run stale). Pure code (no Tauri, no React, no real clock): the timer and the read
// are injected. src/lib/viecPoll.check.ts runs it under node.
import { ITEM_STATUSES, asHostError, type HostError, type ItemBoardOk, type ItemCard, type ItemStatus } from "./viec.ts";

export const PAGE_LIMIT = 200;
export const EVERY_MS = 5000;

/** What one `host_item_board` read asks: one status, a page size, and the cursor of the page before (none for the first page). */
export type BoardRequest = { status: ItemStatus; limit: number; before?: string };
export type ReadPage = (req: BoardRequest) => Promise<ItemBoardOk>;
/** Set by the poller while a run is in flight: `stale` (a `kick` came: its result is discarded) and `stopped` (`stop` came: read no more, merge nothing). */
export type RunFlags = { stale: boolean; stopped: boolean };
const over = (f: RunFlags) => f.stale || f.stopped;

/**
 * The cursor of the next page of any list of rows with an `id`: `next` when the host cut the page, else the last row's id when the page is full, else
 * null (the end). The host gives `next` only when it cut a page by size, never because more rows remain (24.1 decision 3).
 */
export function pageNext(rows: { id: string }[], next: string | undefined, limit: number): string | null {
  if (next !== undefined) return next;
  return rows.length === limit && rows.length > 0 ? rows[rows.length - 1].id : null;
}
/** `pageNext` for a board page. */
export function boardNext(page: ItemBoardOk, limit: number): string | null {
  return pageNext(
    page.cards.map((c) => c.item),
    page.next,
    limit,
  );
}

export const READ_PAGES = 25;
export const READ_MS = 20_000;
export type ItemsRead<R> = {
  items: R[];
  /** Where a read goes on from; set when it stopped early or failed. */
  next?: string;
  /** The read stopped before the end: the page budget or the clock ran out. It claims nothing about what was not read. */
  stopped?: "cap" | "deadline";
  /** A page was refused: `items` holds the pages before it. */
  error?: HostError;
};
/**
 * Reads `host_item_list` (or any list the host pages the same way) page after page, one call at a time, and retries nothing. Rows are kept once by id.
 * It goes on while the answer holds `next` or is a full page; it stops at `cap` pages or after `deadlineMs`, both checked between calls, so one hung call
 * can still run past the deadline by its own timeout. `live` is asked after each answer: false (an older run, the host changed) returns null and
 * nothing of the read is used. Never says it read everything: the cursor moves with edits, so a row edited during the read can be skipped.
 */
export async function readItems<R extends { id: string }>(
  fetch: (req: { limit: number; before?: string }) => Promise<{ items: R[]; next?: string }>,
  o: { cap?: number; deadlineMs?: number; now?: () => number; limit?: number; from?: string; live?: () => boolean } = {},
): Promise<ItemsRead<R> | null> {
  const { cap = READ_PAGES, deadlineMs = READ_MS, now = Date.now, limit = PAGE_LIMIT, live = () => true } = o;
  const start = now();
  const seen = new Set<string>();
  const items: R[] = [];
  let before = o.from;
  for (let pages = 1; ; pages++) {
    let page: { items: R[]; next?: string };
    try {
      page = await fetch(before === undefined ? { limit } : { limit, before });
    } catch (e) {
      return live() ? { items, ...(before !== undefined ? { next: before } : {}), error: asHostError(e) } : null;
    }
    if (!live()) return null;
    for (const r of page.items)
      if (!seen.has(r.id)) {
        seen.add(r.id);
        items.push(r);
      }
    const next = pageNext(page.items, page.next, limit);
    if (next === null) return { items };
    if (pages >= cap) return { items, next, stopped: "cap" };
    if (now() - start >= deadlineMs) return { items, next, stopped: "deadline" };
    before = next;
  }
}

export type CycleView = { mode: "board" | "list" | "backlog"; backlogOn: boolean; cancelledOn: boolean; listStatus: ItemStatus | "open" };

/**
 * The statuses one cycle reads, with their page budget. Always `todo`, `doing`, `review` (3 pages each), then by view. Board: Chờ xếp (3) when its
 * column is on, Xong (1: its column is always on), Đã hủy (1) when its filter is on. List: its status when that is Chờ xếp (3), Xong (1) or Đã hủy (1).
 * Backlog view: Chờ xếp (3). At most 14 reads.
 */
export function cycleStatuses(v: CycleView): { status: ItemStatus; pages: number }[] {
  const out: { status: ItemStatus; pages: number }[] = [
    { status: "todo", pages: 3 },
    { status: "doing", pages: 3 },
    { status: "review", pages: 3 },
  ];
  if (v.mode === "board") {
    if (v.backlogOn) out.push({ status: "backlog", pages: 3 });
    out.push({ status: "done", pages: 1 });
    if (v.cancelledOn) out.push({ status: "cancelled", pages: 1 });
  } else if (v.mode === "backlog") out.push({ status: "backlog", pages: 3 });
  else if (v.listStatus === "backlog") out.push({ status: "backlog", pages: 3 });
  else if (v.listStatus === "done" || v.listStatus === "cancelled") out.push({ status: v.listStatus, pages: 1 });
  return out;
}

export type StatusRead = { cards: ItemCard[]; capped: boolean; next: string | null };

/**
 * Reads one status page after page, at most `pages` of them. `capped`: the budget ran out and the host has more (`next` is the cursor to go on from).
 * Rejects with the first failed page's `HostError` and reads no further page. Null, at once, when `flags` say stale or stopped (checked before each read).
 */
export async function readStatus(readPage: ReadPage, status: ItemStatus, pages: number, limit = PAGE_LIMIT, flags?: RunFlags): Promise<StatusRead | null> {
  const cards: ItemCard[] = [];
  let before: string | undefined;
  for (let i = 0; i < pages; i++) {
    if (flags && over(flags)) return null;
    let page: ItemBoardOk;
    try {
      page = await readPage(before === undefined ? { status, limit } : { status, limit, before });
    } catch (e) {
      throw asHostError(e);
    }
    cards.push(...page.cards);
    const next = boardNext(page, limit);
    if (next === null) return { cards, capped: false, next: null };
    before = next;
  }
  return flags && over(flags) ? null : { cards, capped: true, next: before ?? null };
}

export type CycleResult = { status: ItemStatus } & StatusRead;
export type CycleOutcome = { ok: true; results: CycleResult[] } | { ok: false; error: HostError };

/**
 * One cycle: the statuses one after another. It stops at the first rejected read and reads nothing more (`ok: false`); the caller keeps the cards it
 * had. Null when the run went stale or was stopped, at any point (also after the last read): nothing of it is used.
 */
export async function runCycle(
  readPage: ReadPage,
  statuses: { status: ItemStatus; pages: number }[],
  flags: RunFlags,
  limit = PAGE_LIMIT,
): Promise<CycleOutcome | null> {
  const results: CycleResult[] = [];
  for (const s of statuses) {
    if (over(flags)) return null;
    let r: StatusRead | null;
    try {
      r = await readStatus(readPage, s.status, s.pages, limit, flags);
    } catch (e) {
      return over(flags) ? null : { ok: false, error: asHostError(e) };
    }
    if (r === null || over(flags)) return null;
    results.push({ status: s.status, ...r });
  }
  return over(flags) ? null : { ok: true, results };
}

// ---- pages read on demand ("Cũ hơn") ----

/** The pages of one status read on demand: `after` is the cursor of the first of them (to see when the first page moved), `next` where the following one starts. */
export type OnDemandPages = { after: string | null; cards: ItemCard[]; next: string | null };
export type OnDemand = Partial<Record<ItemStatus, OnDemandPages>>;

/** `od` with one more page of `status` read after cursor `from` (the cursor of the cycle's first page for the first on-demand page; later pages keep the first `after`). */
export function addOnDemand(od: OnDemand, status: ItemStatus, from: string | null, page: ItemBoardOk, limit = PAGE_LIMIT): OnDemand {
  const old = od[status];
  return { ...od, [status]: { after: old ? old.after : from, cards: [...(old?.cards ?? []), ...page.cards], next: boardNext(page, limit) } };
}

/**
 * What "Cũ hơn" asks, fixed BEFORE the read waits in the lane: `cursor` is where the next page starts (the on-demand pages' end, else where the cycle
 * stopped), `from` the cursor of the first page, which the on-demand pages are kept against. Null when the status has no more.
 */
export type OlderRequest = { cursor: string; from: string | null };
export function olderRequest(od: OnDemand, cap: Partial<Record<ItemStatus, string | null>>, status: ItemStatus): OlderRequest | null {
  const p = od[status];
  const cursor = p ? p.next : (cap[status] ?? null);
  return cursor === null ? null : { cursor, from: p ? p.after : cursor };
}

/**
 * Whether the page read for `req` no longer fits: something moved while it waited (a cycle moved where the first page ends, another page was added, the
 * pages were dropped). The page is then discarded and the owner presses again.
 */
export function olderStale(od: OnDemand, cap: Partial<Record<ItemStatus, string | null>>, status: ItemStatus, req: OlderRequest): boolean {
  const p = od[status];
  return (p ? p.next : (cap[status] ?? null)) !== req.cursor;
}

/** After a successful write: the Việc leaves every on-demand page (the next read brings its new copy). */
export function dropWritten(od: OnDemand, id: string): OnDemand {
  const out: OnDemand = {};
  for (const s of ITEM_STATUSES) {
    const p = od[s];
    if (p) out[s] = { ...p, cards: p.cards.filter((c) => c.item.id !== id) };
  }
  return out;
}

/** `card` in place of its copy on the on-demand pages (a fresh read of one Việc); a Việc on no on-demand page changes nothing. */
export function replaceCard(od: OnDemand, card: ItemCard): OnDemand {
  const out: OnDemand = {};
  for (const s of ITEM_STATUSES) {
    const p = od[s];
    if (p) out[s] = { ...p, cards: p.cards.map((c) => (c.item.id === card.item.id ? card : c)) };
  }
  return out;
}

/** The on-demand pages of `status` are dropped when the cursor of the status's first page (`firstLast`) is not the one they were read after. */
export function dropIfMoved(od: OnDemand, status: ItemStatus, firstLast: string | null): OnDemand {
  const p = od[status];
  if (!p || p.after === firstLast) return od;
  const { [status]: _gone, ...rest } = od;
  return rest;
}

/**
 * The cards of a cycle, results in read order. A card read twice (moved between two reads) is kept once, from the later read; a card in no read leaves.
 * An on-demand card is kept unless a read of the cycle returned it, and then the cycle's copy wins.
 */
export function mergeCycle(results: { cards: ItemCard[] }[], od: OnDemand): ItemCard[] {
  const seen = new Map<string, ItemCard>();
  for (const r of results)
    for (const c of r.cards) {
      seen.delete(c.item.id);
      seen.set(c.item.id, c);
    }
  for (const s of ITEM_STATUSES) for (const c of od[s]?.cards ?? []) if (!seen.has(c.item.id)) seen.set(c.item.id, c);
  return [...seen.values()];
}

/** The screen after a cycle: merged when it went well; after a rejected read every card of `prev` stays and the error is shown. */
export function applyCycle(prev: ItemCard[], r: CycleOutcome, od: OnDemand): { cards: ItemCard[]; error: HostError | null } {
  return r.ok ? { cards: mergeCycle(r.results, od), error: null } : { cards: prev, error: r.error };
}

// ---- the lane: one board read at a time, whatever queues it ----

/** First in, first out, one `f` at a time. A rejection reaches its caller and does not stop the lane. */
export function createLane(): { run<T>(f: () => Promise<T>): Promise<T> } {
  let tail: Promise<unknown> = Promise.resolve();
  return {
    run<T>(f: () => Promise<T>): Promise<T> {
      const p = tail.then(() => f());
      tail = p.catch(() => undefined);
      return p;
    },
  };
}

// ---- the poller ----

export type Poller = { show(): void; hide(): void; kick(): void; stop(): void };

/**
 * One run at a time; the next 5 s after a run ENDED (a `setTimeout` chain), and only while visible. `run(flags)` does one cycle and the merge: it
 * must use its result only when `flags.stale` and `flags.stopped` are both false, checked right before the merge.
 * - `show`: runs at once; during a run it acts as `kick`. `hide`: cancels the timer; a run that ends while hidden schedules nothing (and nothing runs after it).
 * - `kick`: runs at once, or during a run marks it stale and runs one more right after it ends, never beside it. While hidden and idle it does nothing (`show` runs).
 * - `stop`: the timer is cleared, the run in flight is flagged stopped, nothing runs again.
 */
export function createPoller<H>(o: {
  every?: number;
  setTimer: (f: () => void, ms: number) => H;
  clearTimer: (h: H) => void;
  run: (flags: RunFlags) => Promise<unknown>;
}): Poller {
  const every = o.every ?? EVERY_MS;
  let visible = false;
  let stopped = false;
  let current: RunFlags | null = null;
  let again = false;
  let timer: { h: H } | null = null;

  const cancel = () => {
    if (timer) o.clearTimer(timer.h);
    timer = null;
  };
  const start = () => {
    cancel();
    const flags: RunFlags = { stale: false, stopped: false };
    current = flags;
    const end = () => {
      if (current !== flags) return;
      current = null;
      if (stopped || !visible) {
        again = false;
        return;
      }
      if (again) {
        again = false;
        start();
      } else {
        timer = {
          h: o.setTimer(() => {
            timer = null;
            start();
          }, every),
        };
      }
    };
    let p: Promise<unknown>;
    try {
      p = Promise.resolve(o.run(flags));
    } catch {
      p = Promise.resolve();
    }
    void p.then(end, end);
  };
  const kick = () => {
    if (stopped) return;
    if (current) {
      current.stale = true;
      again = true;
    } else if (visible) start();
  };
  return {
    show() {
      if (stopped) return;
      visible = true;
      kick();
    },
    hide() {
      visible = false;
      cancel();
    },
    kick,
    stop() {
      stopped = true;
      again = false;
      cancel();
      if (current) current.stopped = true;
    },
  };
}

// ---- reads that share a call in flight ----

/**
 * One call per key at a time, shared only while nothing has been written since it began. `epoch` is a counter the caller raises when a write settles
 * (from anywhere) or the host's generation changes: a read made at another epoch than the call in flight starts its own, so it never shows what the
 * write changed as it was before. The same epoch twice (a reload press, StrictMode's second effect) shares the one call. A call frees its slot when it
 * ends, success or failure, unless a newer call took the slot.
 */
export function createFlights<T>(): { run(key: string, epoch: number, start: () => Promise<T>): Promise<T>; size(): number } {
  const m = new Map<string, { p: Promise<T>; epoch: number }>();
  return {
    run(key, epoch, start) {
      const cur = m.get(key);
      if (cur && cur.epoch === epoch) return cur.p;
      const p: Promise<T> = start().finally(() => {
        if (m.get(key)?.p === p) m.delete(key);
      });
      m.set(key, { p, epoch });
      return p;
    },
    size: () => m.size,
  };
}

/**
 * At most one re-read queued behind a read in flight. Every caller that wants a re-read while the one in flight has not ended gets the same queued
 * promise, so the host is asked once when it ends. `start` runs when the wait is over and may return null (nothing to read any more: the screen closed,
 * the host is not ready); the queue is free again once `start` has been called.
 */
export function createRereads<T>(): { after(wait: Promise<unknown>, start: () => Promise<T> | null): Promise<T | null> } {
  let queued: Promise<T | null> | null = null;
  return {
    after(wait, start) {
      queued ??= wait
        .then(
          () => undefined,
          () => undefined,
        )
        .then(() => {
          queued = null;
          return start();
        });
      return queued;
    },
  };
}

// ---- events (the timeline) ----

/** `invalid_args` from an events read means "skip this poll": no error is shown. */
export const skipEvents = (e: HostError) => e.code === "invalid_args";

/** One poll of the timeline: the answer, or null when the host says skip; any other failure is thrown as a `HostError`. */
export async function pollEvents<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (e) {
    const h = asHostError(e);
    if (skipEvents(h)) return null;
    throw h;
  }
}
