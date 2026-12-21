// Run: node --experimental-strip-types src/lib/viecPoll.check.ts
import {
  addOnDemand,
  createFlights,
  createRereads,
  olderRequest,
  olderStale,
  applyCycle,
  boardNext,
  createLane,
  createPoller,
  cycleStatuses,
  dropIfMoved,
  dropWritten,
  replaceCard,
  mergeCycle,
  pageNext,
  pollEvents,
  readItems,
  readStatus,
  runCycle,
  skipEvents,
  type BoardRequest,
  type OnDemand,
  type ReadPage,
  type RunFlags,
} from "./viecPoll.ts";
import type { ItemBoardOk, ItemCard, ItemStatus } from "./viec.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};
const flush = async () => {
  for (let i = 0; i < 40; i++) await Promise.resolve();
};
const mk = (id: string, status: ItemStatus = "todo", title = id): ItemCard =>
  ({
    item: { id, key: `K-${id}`, status, title },
    newest: null,
    linked: 0,
    needsYou: false,
    why: [],
    cost: { usd: 0, runs: 0, costed: 0, pruned: 0 },
  }) as unknown as ItemCard;
const many = (n: number, prefix: string, status: ItemStatus = "todo") => Array.from({ length: n }, (_, i) => mk(`${prefix}${i + 1}`, status));
const ids = (cs: ItemCard[]) => cs.map((c) => c.item.id);
const rejects = async (p: Promise<unknown>, what: string) => {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error(`${what}: did not reject`);
};

(async () => {
  // ---- cycleStatuses (AC7) ----
  const st = (v: Parameters<typeof cycleStatuses>[0]) => cycleStatuses(v).map((s) => `${s.status}:${s.pages}`);
  const base = { backlogOn: false, cancelledOn: false, listStatus: "open" as const };
  eq(st({ ...base, mode: "board" }), ["todo:3", "doing:3", "review:3", "done:1"], "board: open statuses and Xong");
  eq(st({ ...base, mode: "board", backlogOn: true }), ["todo:3", "doing:3", "review:3", "backlog:3", "done:1"], "board with the Chờ xếp column");
  eq(st({ ...base, mode: "board", cancelledOn: true }), ["todo:3", "doing:3", "review:3", "done:1", "cancelled:1"], "board with the Đã hủy filter");
  eq(st({ ...base, mode: "board", backlogOn: true, cancelledOn: true }).length, 6, "board, everything on");
  eq(st({ ...base, mode: "list" }), ["todo:3", "doing:3", "review:3"], "list of open: nothing more");
  eq(st({ ...base, mode: "list", listStatus: "doing" }), ["todo:3", "doing:3", "review:3"], "list of an open status: nothing more");
  eq(st({ ...base, mode: "list", listStatus: "backlog" }), ["todo:3", "doing:3", "review:3", "backlog:3"], "list of Chờ xếp");
  eq(st({ ...base, mode: "list", listStatus: "done" }), ["todo:3", "doing:3", "review:3", "done:1"], "list of Xong: first page only");
  eq(st({ ...base, mode: "list", listStatus: "cancelled" }), ["todo:3", "doing:3", "review:3", "cancelled:1"], "list of Đã hủy: first page only");
  eq(st({ ...base, mode: "list", backlogOn: true, cancelledOn: true }), ["todo:3", "doing:3", "review:3"], "the board's switches do not widen a list");
  eq(st({ ...base, mode: "backlog" }), ["todo:3", "doing:3", "review:3", "backlog:3"], "backlog view");
  eq(
    cycleStatuses({ mode: "board", backlogOn: true, cancelledOn: true, listStatus: "open" }).reduce((n, s) => n + s.pages, 0),
    14,
    "the worst cycle is 14 reads",
  );

  // ---- boardNext, readStatus (AC6) ----
  eq(boardNext({ cards: many(200, "a") }, 200), "a200", "a full page gives its last id");
  eq(boardNext({ cards: many(50, "a"), next: "n1" }, 200), "n1", "a cut page gives next");
  eq(boardNext({ cards: many(199, "a") }, 200), null, "a short page is the end");
  eq(boardNext({ cards: [] }, 200), null, "an empty page is the end");
  eq(boardNext({ cards: many(200, "a"), next: "n2" }, 200), "n2", "next wins over the last id");

  const script = (pages: ItemBoardOk[]) => {
    const reqs: BoardRequest[] = [];
    const read: ReadPage = async (r) => {
      reqs.push(r);
      const p = pages[reqs.length - 1];
      if (!p) throw new Error("read past the script");
      return p;
    };
    return { reqs, read };
  };
  {
    // full page without next, then a cut page with next, then a short page
    const s = script([{ cards: many(200, "a") }, { cards: many(30, "b"), next: "cut-1" }, { cards: many(5, "c") }]);
    const r = (await readStatus(s.read, "todo", 3))!;
    eq(
      s.reqs,
      [
        { status: "todo", limit: 200 },
        { status: "todo", limit: 200, before: "a200" },
        { status: "todo", limit: 200, before: "cut-1" },
      ],
      "the cursor of each next request",
    );
    eq(Object.keys(s.reqs[0]), ["status", "limit"], "the first request has no before key");
    eq(r.cards.length, 235, "every page's cards");
    eq([r.capped, r.next], [false, null], "a short page at the third read is the end, not capped");
  }
  {
    // a short page ends it at once
    const s = script([{ cards: many(10, "a") }]);
    const r = (await readStatus(s.read, "doing", 3))!;
    eq([s.reqs.length, r.capped, r.next], [1, false, null], "a short first page: one read");
  }
  {
    // at most 3 pages: capped
    const s = script([{ cards: many(200, "a") }, { cards: many(200, "b") }, { cards: many(200, "c") }, { cards: many(200, "d") }]);
    const r = (await readStatus(s.read, "review", 3))!;
    eq(s.reqs.length, 3, "three pages at most");
    eq([r.capped, r.next, r.cards.length], [true, "c200", 600], "capped, with the cursor to go on from");
    const s1 = script([{ cards: many(200, "a") }, { cards: many(1, "b") }]);
    const r1 = (await readStatus(s1.read, "done", 1))!;
    eq([s1.reqs.length, r1.capped, r1.next], [1, true, "a200"], "the first page only: capped with the cursor");
    const s2 = script([{ cards: many(2, "a"), next: "n" }]);
    eq((await readStatus(s2.read, "done", 1))!.next, "n", "a cut first page: capped by next");
  }
  {
    // a rejected page rejects with a HostError and reads no further
    const reqs: BoardRequest[] = [];
    const read: ReadPage = async (r) => {
      reqs.push(r);
      if (reqs.length === 2) throw { code: "no_host", message: "m" };
      return { cards: many(200, "a") };
    };
    eq(await rejects(readStatus(read, "todo", 3), "page 2"), { code: "no_host", message: "m" }, "the HostError");
    eq(reqs.length, 2, "no page after the rejected one");
    const bare: ReadPage = async () => {
      throw "boom";
    };
    eq(await rejects(readStatus(bare, "todo", 3), "bare"), { code: "internal", message: "boom" }, "a bare string becomes internal");
  }
  {
    // stale or stopped: no further page, no result
    const f: RunFlags = { stale: false, stopped: false };
    let n = 0;
    const read: ReadPage = async () => {
      n++;
      f.stale = true;
      return { cards: many(200, "a") };
    };
    eq(await readStatus(read, "todo", 3, 200, f), null, "stale after the first page: nothing");
    eq(n, 1, "no further page once stale");
    const f2: RunFlags = { stale: false, stopped: true };
    eq(await readStatus(script([{ cards: [] }]).read, "todo", 3, 200, f2), null, "stopped before the first read");
  }

  // ---- runCycle ----
  {
    const reqs: BoardRequest[] = [];
    const read: ReadPage = async (r) => {
      reqs.push(r);
      return { cards: [mk(`${r.status}-1`, r.status)] };
    };
    const r = await runCycle(read, cycleStatuses({ ...base, mode: "board" }), { stale: false, stopped: false });
    eq(
      reqs.map((q) => q.status),
      ["todo", "doing", "review", "done"],
      "the statuses one after another",
    );
    eq(r?.ok === true && r.results.map((x) => x.status), ["todo", "doing", "review", "done"], "results in read order");
    for (const q of reqs) eq([typeof q.status, q.limit], ["string", 200], "every request has one status and limit 200");
  }
  {
    // it stops at the first rejected read; the screen keeps the previous merge
    const reqs: string[] = [];
    const read: ReadPage = async (r) => {
      reqs.push(r.status);
      if (r.status === "doing") throw { code: "internal", message: "x" };
      return { cards: [mk(`${r.status}-new`, r.status)] };
    };
    const prev = [mk("old-1"), mk("old-2", "doing")];
    const r = (await runCycle(read, cycleStatuses({ ...base, mode: "board" }), { stale: false, stopped: false }))!;
    eq(r, { ok: false, error: { code: "internal", message: "x" } }, "the first failure");
    eq(reqs, ["todo", "doing"], "nothing read after it");
    const shown = applyCycle(prev, r, {});
    eq([ids(shown.cards), shown.error], [["old-1", "old-2"], { code: "internal", message: "x" }], "every card of the previous merge stays, the error shows");
    const good = applyCycle(prev, { ok: true, results: [{ status: "todo", cards: [mk("n")], capped: false, next: null }] }, {});
    eq([ids(good.cards), good.error], [["n"], null], "a good cycle replaces the cards and clears the error");
  }
  {
    // stale or stopped: null, also after the last read
    const f: RunFlags = { stale: false, stopped: false };
    const read: ReadPage = async () => {
      f.stopped = true;
      return { cards: [] };
    };
    eq(await runCycle(read, [{ status: "todo", pages: 1 }], f), null, "stopped during the only read");
    const f2: RunFlags = { stale: true, stopped: false };
    eq(await runCycle(script([]).read, [{ status: "todo", pages: 1 }], f2), null, "stale at the start reads nothing");
    const f3: RunFlags = { stale: false, stopped: false };
    const bad: ReadPage = async () => {
      f3.stale = true;
      throw { code: "x", message: "y" };
    };
    eq(await runCycle(bad, [{ status: "todo", pages: 1 }], f3), null, "a rejection of a stale run is dropped too");
  }

  // ---- mergeCycle (AC7, AC42) ----
  eq(
    ids(mergeCycle([{ cards: [mk("a", "todo"), mk("b", "todo")] }, { cards: [mk("c", "doing"), mk("a", "doing")] }], {})),
    ["b", "c", "a"],
    "a card read twice is kept once, from the later read",
  );
  eq(mergeCycle([{ cards: [mk("a", "todo")] }, { cards: [mk("a", "doing")] }], {})[0].item.status, "doing", "the later copy");
  eq(ids(mergeCycle([{ cards: [mk("a")] }], {})), ["a"], "a card in no read of the cycle is not there");
  {
    const od: OnDemand = { done: { after: "d1", cards: [mk("x", "done", "old copy"), mk("y", "done")], next: null } };
    const merged = mergeCycle([{ cards: [mk("a")] }], od);
    eq(ids(merged), ["a", "x", "y"], "on-demand cards stay when the cycle did not return them");
    const twice = mergeCycle([{ cards: [mk("x", "done", "cycle copy")] }], od);
    eq(
      twice.map((c) => `${c.item.id}:${c.item.title}`),
      ["x:cycle copy", "y:y"],
      "a card the cycle returned takes the cycle's copy",
    );
    eq(ids(mergeCycle([{ cards: [mk("a")] }], dropWritten(od, "x"))), ["a", "y"], "a written Việc leaves the on-demand pages");
    eq(dropWritten({}, "x"), {}, "nothing to drop");
    const fresh = mk("x", "done", "fresh copy");
    eq(
      replaceCard(od, fresh).done?.cards.map((c) => `${c.item.id}:${c.item.title}`),
      ["x:fresh copy", "y:y"],
      "a fresh read replaces the on-demand copy in place",
    );
    eq(replaceCard(od, mk("zzz")).done?.cards.length, 2, "a Việc on no on-demand page changes nothing");
    eq(replaceCard({}, fresh), {}, "no pages, nothing to replace");
    eq(Object.keys(dropWritten(od, "zzz")), ["done"], "another id changes nothing");
  }
  {
    // adding pages, and when the first page moved
    const p1 = addOnDemand({}, "done", "d200", { cards: many(2, "e"), next: "n2" }, 2);
    eq(p1, { done: { after: "d200", cards: many(2, "e"), next: "n2" } }, "the first on-demand page");
    const p2 = addOnDemand(p1, "done", "n2", { cards: many(1, "f") }, 2);
    eq(
      [p2.done?.after, ids(p2.done!.cards), p2.done?.next],
      ["d200", ["e1", "e2", "f1"], null],
      "the later page keeps the first cursor and ends at a short page",
    );
    eq(dropIfMoved(p2, "done", "d200"), p2, "the first page's last id is the same: kept");
    const gone = dropIfMoved(p2, "done", "d201");
    eq(gone, {}, "the last id of the first page changed: dropped");
    eq(Object.keys(dropIfMoved({ ...p2, cancelled: { after: "c1", cards: [], next: null } }, "done", null)), ["cancelled"], "only that status is dropped");
    eq(dropIfMoved({}, "done", "x"), {}, "nothing there");
    eq(addOnDemand(gone, "done", "d201", { cards: many(1, "g") }, 2).done?.after, "d201", "Cũ hơn reads again from the new first page's cursor");
  }

  {
    // "Cũ hơn": the cursor and the first page's cursor are fixed before the read waits; a page that no longer fits is discarded
    const req = olderRequest({}, { done: "d200" }, "done")!;
    eq(req, { cursor: "d200", from: "d200" }, "the first press reads after where the cycle stopped");
    eq(olderRequest({}, { done: null }, "done"), null, "nothing more");
    eq(olderRequest({}, {}, "done"), null, "never read: nothing to ask");
    eq(olderStale({}, { done: "d200" }, "done", req), false, "nothing moved: the page is used");
    // a cycle ran while the read waited and the first page moved: the old code stored the page against the NEW cursor
    eq(olderStale({}, { done: "d300" }, "done", req), true, "the cycle moved the first page: discarded");
    eq(olderStale({}, { done: null }, "done", req), true, "the cycle read the whole status: discarded");
    // the first page's cursor comes from the request, not from `cap` read after the wait
    eq(addOnDemand({}, "done", req.from, { cards: many(1, "e"), next: "n2" }, 2).done?.after, "d200", "the page is kept against the cursor it was asked after");
    // a later press: the next page starts at the pages' end, the first cursor stays
    const od1 = addOnDemand({}, "done", "d200", { cards: many(2, "e"), next: "n2" }, 2);
    const req2 = olderRequest(od1, { done: "d999" }, "done")!;
    eq(req2, { cursor: "n2", from: "d200" }, "the second press reads after the pages' end, against the first cursor");
    eq(olderStale(od1, { done: "d999" }, "done", req2), false, "the pages did not change");
    const od2 = addOnDemand(od1, "done", "d200", { cards: many(1, "f"), next: "n3" }, 2);
    eq(olderStale(od2, {}, "done", req2), true, "another page was added meanwhile: discarded");
    eq(olderStale({}, { done: "d999" }, "done", req2), true, "the pages were dropped meanwhile: discarded");
  }

  // ---- flights: shared at one epoch, fresh after a write ----
  {
    const f = createFlights<string>();
    const gates: (() => void)[] = [];
    let started = 0;
    const start = () => (started++, new Promise<string>((res) => gates.push(() => res(`call${started}`))));
    const a = f.run("wi-1", 0, start);
    const b = f.run("wi-1", 0, start);
    const c = f.run("wi-1", 0, start);
    eq([started, a === b, b === c], [1, true, true], "three presses at one epoch share one call (a reload, StrictMode's second effect)");
    const d = f.run("wi-1", 1, start);
    eq([started, d === a], [2, false], "a read after a write starts its own call");
    eq(f.run("wi-1", 1, start) === d, true, "and later presses at that epoch share it");
    eq(f.run("wi-2", 1, start) === d, false, "another key has its own call");
    eq(started, 3, "one call per key and epoch");
    gates[0]();
    await a;
    eq(f.run("wi-1", 1, start) === d, true, "the older call ending does not free the newer call's slot");
    gates[1]();
    await d;
    eq(f.size(), 1, "an ended call frees its slot (wi-2 is still going)");
    const e2 = f.run("wi-2", 1, start);
    gates[2]();
    await e2;
    eq(f.size(), 0, "every ended call is gone");
    const r = f.run("wi-3", 0, () => Promise.reject(new Error("boom")));
    await r.catch(() => undefined);
    eq(f.size(), 0, "a failed call frees its slot too");
    // the stale epoch after a write: the call that began before the write is not shared with the read after it
    const g = createFlights<number>();
    let n = 0;
    const slow = g.run("x", 0, () => new Promise<number>((res) => setTimeout(() => res(++n), 5)));
    const after = g.run("x", 1, () => Promise.resolve(100));
    eq([await after, await slow], [100, 1], "the read after the write returns its own answer");
  }

  // ---- rereads: one queued behind a read in flight, whoever asks ----
  {
    const q = createRereads<string>();
    let release!: () => void;
    const flight = new Promise<void>((res) => (release = res));
    let calls = 0;
    const start = () => (calls++, Promise.resolve(`r${calls}`));
    const a = q.after(flight, start);
    const b = q.after(flight, start);
    const c = q.after(flight, start);
    eq([a === b, b === c, calls], [true, true, 0], "three runs queue one re-read and nothing is read before the flight ends");
    release();
    eq([await a, calls], ["r1", 1], "the host is asked once when the flight ends");
    const d = q.after(Promise.resolve(), start);
    eq([d === a, await d, calls], [false, "r2", 2], "once started, the queue is free for the next one");
    // a flight that fails still lets the re-read go; a start that has nothing to read gives null
    const failed = Promise.reject(new Error("x"));
    failed.catch(() => undefined);
    eq(await q.after(failed, () => null), null, "a failed flight, and nothing to read: null");
    eq(await q.after(Promise.resolve(), () => Promise.resolve("ok")), "ok", "the queue works again");
  }

  // ---- lane: one read at a time, first in first out, a rejection does not wedge it ----
  {
    const lane = createLane();
    let live = 0;
    let max = 0;
    const order: string[] = [];
    const gates: Record<string, () => void> = {};
    const job = (name: string, fail = false) =>
      lane.run(async () => {
        live++;
        max = Math.max(max, live);
        order.push(`start ${name}`);
        await new Promise<void>((r) => (gates[name] = r));
        live--;
        order.push(`end ${name}`);
        if (fail) throw new Error(name);
        return name;
      });
    const a = job("a");
    const b = job("b", true);
    const c = job("c");
    await flush();
    eq(order, ["start a"], "only the first starts");
    gates.a();
    await flush();
    eq(order, ["start a", "end a", "start b"], "the second starts when the first ended");
    gates.b();
    await flush();
    gates.c();
    eq(await a, "a", "result a");
    eq(((await rejects(b, "b")) as Error).message, "b", "b's rejection reaches b");
    eq(await c, "c", "the lane goes on after a rejection");
    eq([max, order.filter((o) => o.startsWith("start")).join()], [1, "start a,start b,start c"], "one at a time, in order");
  }

  // ---- the poller, with a fake clock ----
  const clock = () => {
    let now = 0;
    let n = 0;
    let timers: { id: number; at: number; f: () => void }[] = [];
    return {
      now: () => now,
      setTimer: (f: () => void, ms: number) => {
        const id = ++n;
        timers.push({ id, at: now + ms, f });
        return id;
      },
      clearTimer: (id: number) => {
        timers = timers.filter((t) => t.id !== id);
      },
      pending: () => timers.length,
      advance: async (ms: number) => {
        const target = now + ms;
        for (;;) {
          const t = timers.filter((x) => x.at <= target).sort((a, b) => a.at - b.at)[0];
          if (!t) break;
          timers = timers.filter((x) => x !== t);
          now = t.at;
          t.f();
          await flush();
        }
        now = target;
        await flush();
      },
    };
  };
  // a run that waits for the test: `finish()` ends the oldest one
  const fakeRuns = () => {
    const started: RunFlags[] = [];
    const waiting: (() => void)[] = [];
    return {
      started,
      run: (f: RunFlags) => {
        started.push(f);
        return new Promise<void>((r) => waiting.push(r));
      },
      finish: async () => {
        const r = waiting.shift();
        if (!r) throw new Error("no run in flight");
        r();
        await flush();
      },
      inFlight: () => waiting.length,
    };
  };
  {
    // 5 s after the previous run ended
    const c = clock();
    const r = fakeRuns();
    const p = createPoller({ setTimer: c.setTimer, clearTimer: c.clearTimer, run: r.run });
    p.show();
    await flush();
    eq(r.started.length, 1, "show runs at once");
    await c.advance(7000);
    eq([r.started.length, c.pending()], [1, 0], "no timer while a run is in flight: the wait counts from its end");
    await r.finish();
    eq(c.pending(), 1, "the next cycle is scheduled when the run ended");
    await c.advance(4999);
    eq(r.started.length, 1, "not before 5 s");
    await c.advance(1);
    eq(r.started.length, 2, "5 s after the end");
    await r.finish();
    await c.advance(5000);
    eq(r.started.length, 3, "and again");
    // hide cancels the timer
    await r.finish();
    eq(c.pending(), 1, "a timer is waiting");
    p.hide();
    eq(c.pending(), 0, "hide cancels the timer");
    await c.advance(60000);
    eq(r.started.length, 3, "nothing runs while hidden");
    p.kick();
    await flush();
    eq(r.started.length, 3, "a kick while hidden and idle runs nothing");
    p.show();
    await flush();
    eq(r.started.length, 4, "show runs at once");
    p.stop();
    await r.finish();
  }
  {
    // a run that ends while hidden schedules nothing; show then runs at once
    const c = clock();
    const r = fakeRuns();
    const p = createPoller({ setTimer: c.setTimer, clearTimer: c.clearTimer, run: r.run });
    p.show();
    await flush();
    p.hide();
    await r.finish();
    eq(c.pending(), 0, "no timer after a run that ended hidden");
    await c.advance(20000);
    eq(r.started.length, 1, "nothing ran");
    p.show();
    await flush();
    eq(r.started.length, 2, "show runs at once");
    p.stop();
    await r.finish();
  }
  {
    // show during a run acts as kick; many kicks, one more run, never beside
    const c = clock();
    const r = fakeRuns();
    const p = createPoller({ setTimer: c.setTimer, clearTimer: c.clearTimer, run: r.run });
    p.show();
    await flush();
    p.show();
    p.kick();
    p.kick();
    await flush();
    eq([r.started.length, r.inFlight(), r.started[0].stale], [1, 1, true], "a kick during a run marks it stale and starts nothing beside it");
    await r.finish();
    eq([r.started.length, r.inFlight(), r.started[1].stale, c.pending()], [2, 1, false, 0], "one run right after, with no wait and one only");
    await r.finish();
    eq(c.pending(), 1, "then the usual 5 s");
    // a kick when idle and visible runs at once and drops the timer
    p.kick();
    await flush();
    eq([r.started.length, c.pending()], [3, 0], "a kick when idle runs at once");
    p.stop();
    await r.finish();
  }
  {
    // stop during a run
    const c = clock();
    const r = fakeRuns();
    const p = createPoller({ setTimer: c.setTimer, clearTimer: c.clearTimer, run: r.run });
    p.show();
    await flush();
    p.stop();
    eq(r.started[0].stopped, true, "the run is flagged stopped");
    await r.finish();
    await c.advance(60000);
    p.show();
    p.kick();
    await flush();
    eq([r.started.length, c.pending()], [1, 0], "nothing runs after stop");
  }
  {
    // a run that throws still lets the poller go on
    const c = clock();
    let n = 0;
    const p = createPoller({
      setTimer: c.setTimer,
      clearTimer: c.clearTimer,
      run: async () => {
        n++;
        throw new Error("x");
      },
    });
    p.show();
    await flush();
    await c.advance(5000);
    eq(n, 2, "a throwing run is just a run that ended");
    p.stop();
  }

  // ---- the board through the lane and the poller: probe, kick, stop, failure ----
  const board = () => {
    const world: Record<string, ItemCard[]> = { todo: [], doing: [], review: [] };
    const failOn = new Set<string>();
    const waiting: (() => void)[] = [];
    const log: string[] = [];
    let live = 0;
    let max = 0;
    const lane = createLane();
    const readAnswer = async (r: BoardRequest): Promise<ItemBoardOk> => {
      live++;
      max = Math.max(max, live);
      log.push(r.status);
      await new Promise<void>((res) => waiting.push(res));
      live--;
      if (failOn.has(r.status)) throw { code: "internal", message: `fail ${r.status}` };
      return { cards: world[r.status] ?? [] };
    };
    const read: ReadPage = (r) => lane.run(() => readAnswer(r));
    const screen = { cards: [] as ItemCard[], error: null as unknown, merges: 0 };
    let od: OnDemand = {};
    const statuses = cycleStatuses({ ...base, mode: "list" });
    const c = clock();
    const poller = createPoller({
      setTimer: c.setTimer,
      clearTimer: c.clearTimer,
      run: async (flags) => {
        const r = await runCycle(read, statuses, flags);
        if (r && !flags.stale && !flags.stopped) {
          const a = applyCycle(screen.cards, r, od);
          screen.cards = a.cards;
          screen.error = a.error;
          screen.merges++;
        }
      },
    });
    const step = async () => {
      const r = waiting.shift();
      if (!r) throw new Error("no read waiting");
      r();
      await flush();
    };
    return { world, failOn, log, screen, poller, step, read, lane, c, max: () => max, waiting: () => waiting.length, setOd: (o: OnDemand) => (od = o) };
  };
  {
    // the kicked run's result is the one merged: a card moved back from doing to todo between the stale run's two reads is on screen
    const b = board();
    const x = mk("x", "doing");
    b.world.doing = [x];
    b.poller.show();
    await flush();
    await b.step(); // todo read: x is not there
    eq(b.log, ["todo", "doing"], "the stale run's second read is waiting");
    b.world.doing = [];
    b.world.todo = [mk("x", "todo")];
    b.poller.kick();
    await b.step(); // doing read: x is not there either
    eq([b.screen.merges, ids(b.screen.cards)], [0, []], "the stale run's result is discarded");
    eq(b.log, ["todo", "doing", "todo"], "the stale run reads no further page; the kicked run starts only after it ended");
    await b.step();
    await b.step();
    await b.step();
    eq(
      [b.screen.merges, ids(b.screen.cards), b.screen.cards[0].item.status],
      [1, ["x"], "todo"],
      "the kicked run's result is the one merged, the card is on screen",
    );
    eq(b.max(), 1, "never two reads at once");
    b.poller.stop();
  }
  {
    // a probe-like call and an on-demand page queued with a cycle's pages share the lane
    const b = board();
    b.poller.show();
    await flush();
    const probe = b.read({ status: "todo", limit: 1 });
    const demand = b.read({ status: "done", limit: 200, before: "d200" });
    await flush();
    eq(b.waiting(), 1, "one read at a time");
    for (let i = 0; i < 5; i++) await b.step();
    await probe;
    await demand;
    eq(b.log, ["todo", "todo", "done", "doing", "review"], "first in, first out");
    eq(b.max(), 1, "never two reads at once");
    b.poller.stop();
  }
  {
    // stop during a run reads no further page and merges nothing
    const b = board();
    b.poller.show();
    await flush();
    b.poller.stop();
    await b.step();
    eq([b.log, b.screen.merges], [["todo"], 0], "no further page, no merge");
  }
  {
    // a failing read: nothing more in that cycle, the cards of the previous merge stay, the next cycle goes on 5 s later
    const b = board();
    b.world.todo = [mk("a")];
    b.world.doing = [mk("b", "doing")];
    b.poller.show();
    await flush();
    for (let i = 0; i < 3; i++) await b.step();
    eq(ids(b.screen.cards), ["a", "b"], "the first cycle");
    b.failOn.add("doing");
    b.world.todo = [mk("a2")];
    await b.c.advance(5000);
    await b.step(); // todo
    await b.step(); // doing fails
    eq(b.log.slice(3), ["todo", "doing"], "no read after the failing one");
    eq(
      [ids(b.screen.cards), b.screen.error],
      [["a", "b"], { code: "internal", message: "fail doing" }],
      "every card of the previous merge stays, the error shows",
    );
    b.failOn.clear();
    await b.c.advance(5000);
    for (let i = 0; i < 3; i++) await b.step();
    eq([ids(b.screen.cards), b.screen.error], [["a2", "b"], null], "the next cycle recovers");
    b.poller.stop();
  }

  // ---- events (AC14): read only while open, one in flight, invalid_args skips ----
  eq(skipEvents({ code: "invalid_args", message: "" }), true, "invalid_args skips");
  eq(skipEvents({ code: "internal", message: "" }), false, "internal does not");
  eq(await pollEvents(async () => 1), 1, "an answer");
  eq(await pollEvents(async () => Promise.reject({ code: "invalid_args", message: "m" })), null, "invalid_args: skip this poll, no error");
  eq(
    await rejects(
      pollEvents(async () => Promise.reject({ code: "no_host", message: "m" })),
      "no_host",
    ),
    { code: "no_host", message: "m" },
    "other codes are thrown",
  );
  eq(
    await rejects(
      pollEvents(async () => Promise.reject("bare")),
      "bare",
    ),
    { code: "internal", message: "bare" },
    "a bare string is thrown as internal",
  );
  {
    const c = clock();
    let reads = 0;
    let live = 0;
    let max = 0;
    const waiting: (() => void)[] = [];
    const p = createPoller({
      setTimer: c.setTimer,
      clearTimer: c.clearTimer,
      run: () =>
        pollEvents(async () => {
          reads++;
          live++;
          max = Math.max(max, live);
          await new Promise<void>((r) => waiting.push(r));
          live--;
          if (reads === 2) throw { code: "invalid_args", message: "skip me" };
        }),
    });
    await c.advance(30000);
    eq(reads, 0, "the timeline is closed: no read");
    p.show(); // the timeline opens
    await flush();
    p.kick();
    p.kick();
    await flush();
    eq([reads, max], [1, 1], "at most one read in flight");
    waiting.shift()!();
    await flush();
    eq(reads, 2, "one more right after, from the kicks");
    waiting.shift()!();
    await flush();
    await c.advance(5000);
    eq(reads, 3, "an invalid_args answer skips that poll and the next one comes on time");
    p.hide(); // the timeline closes
    waiting.shift()!();
    await flush();
    await c.advance(60000);
    eq(reads, 3, "closed: no read");
    p.stop();
  }

  // ---- V2-7 decision 3: pageNext and readItems (the host gives `next` only for a page cut by size) ----
  {
    type Row = { id: string };
    type Req = { limit: number; before?: string };
    const rows = (n: number, prefix = "r", from = 1): Row[] => Array.from({ length: n }, (_, i) => ({ id: `${prefix}${from + i}` }));
    const idsOf = (r: { items: Row[] } | null) => r?.items.map((x) => x.id);
    const feed = (pages: ({ items: Row[]; next?: string } | Error)[]) => {
      const reqs: Req[] = [];
      return {
        reqs,
        fetch: async (r: Req) => {
          reqs.push(r);
          const p = pages[reqs.length - 1];
          if (!p) throw new Error("read past the script");
          if (p instanceof Error) throw p;
          return p;
        },
      };
    };
    const hostError = (code: string) => Object.assign(new Error(code), { code, message: code });

    eq(pageNext(rows(2), undefined, 2), "r2", "pageNext: a full page gives its last id");
    eq(pageNext(rows(2), "cut", 2), "cut", "pageNext: next wins");
    eq(pageNext(rows(1), undefined, 2), null, "pageNext: a short page is the end");
    eq(pageNext([], undefined, 2), null, "pageNext: an empty page is the end");
    eq(pageNext(rows(1), "cut", 2), "cut", "pageNext: a cut page that is short still goes on");

    {
      // full pages with no next, then a short page: the store has 5 rows, limit 2
      const f = feed([{ items: rows(2) }, { items: rows(2, "r", 3) }, { items: rows(1, "r", 5) }]);
      const r = await readItems(f.fetch, { limit: 2 });
      eq(idsOf(r), ["r1", "r2", "r3", "r4", "r5"], "full pages with no next are followed to the short one");
      eq(f.reqs, [{ limit: 2 }, { limit: 2, before: "r2" }, { limit: 2, before: "r4" }], "the cursor is the last id");
      eq(Object.keys(r!), ["items"], "the end says nothing else: no complete claim");
    }
    {
      // a cut page with next, then a short page, then the end
      const f = feed([{ items: rows(1), next: "cut-1" }, { items: rows(2, "r", 2) }, { items: [] }]);
      const r = await readItems(f.fetch, { limit: 2 });
      eq(f.reqs, [{ limit: 2 }, { limit: 2, before: "cut-1" }, { limit: 2, before: "r3" }], "a cut page's next is used, short or not");
      eq(idsOf(r), ["r1", "r2", "r3"], "the rows of every page");
    }
    {
      const f = feed([{ items: [{ id: "a" }, { id: "b" }] }, { items: [{ id: "b" }, { id: "c" }] }, { items: [] }]);
      eq(idsOf(await readItems(f.fetch, { limit: 2 })), ["a", "b", "c"], "a repeated row is kept once");
    }
    {
      // the cap: always full pages; stops at 3 pages with the cursor to go on from
      const f = feed(Array.from({ length: 10 }, (_, i) => ({ items: rows(2, "p", i * 2 + 1) })));
      const r = await readItems(f.fetch, { limit: 2, cap: 3 });
      eq(f.reqs.length, 3, "the cap stops the calls");
      eq([r!.stopped, r!.next, r!.items.length], ["cap", "p6", 6], "stopped by the cap, with the cursor and the rows read");
      const g = feed([{ items: rows(1, "p", 7) }]);
      eq(idsOf(await readItems(g.fetch, { limit: 2, from: r!.next })), ["p7"], "a read from the cursor");
      eq(g.reqs, [{ limit: 2, before: "p6" }], "the first request of the second read carries the cursor");
    }
    {
      const f = feed([{ items: rows(2) }, { items: rows(1, "r", 3) }]);
      eq(Object.keys((await readItems(f.fetch, { limit: 2, cap: 2 }))!), ["items"], "the end on the last page of the cap is the end, not a stop");
    }
    {
      // the deadline is checked between calls; the clock moves 8 s per answer
      let t = 0;
      const f = feed(Array.from({ length: 10 }, (_, i) => ({ items: rows(2, "p", i * 2 + 1) })));
      const r = await readItems(
        async (q) => {
          const x = await f.fetch(q);
          t += 8000;
          return x;
        },
        { limit: 2, deadlineMs: 20_000, now: () => t },
      );
      eq(f.reqs.length, 3, "the third answer ends past 20 s, so no fourth call");
      eq([r!.stopped, r!.next], ["deadline", "p6"], "stopped by the deadline, with the cursor");
    }
    {
      // a refusal at page 3: the first two pages are kept, nothing more is asked
      const f = feed([{ items: rows(2) }, { items: rows(2, "r", 3) }, hostError("internal")]);
      const r = await readItems(f.fetch, { limit: 2 });
      eq(f.reqs.length, 3, "no fourth call after a refusal");
      eq(idsOf(r), ["r1", "r2", "r3", "r4"], "the part read is kept");
      eq([r!.error?.code, r!.next, r!.stopped], ["internal", "r4", undefined], "the host's error and the cursor of the refused page; not a stop");
      const e = await readItems(feed([new Error("plain")]).fetch, { limit: 2 });
      eq([e!.items.length, e!.error?.code, e!.next], [0, "internal", undefined], "a refusal of the first page: no rows, no cursor");
    }
    {
      let open = 0;
      let most = 0;
      const r = await readItems(
        async (q) => {
          open++;
          most = Math.max(most, open);
          await Promise.resolve();
          open--;
          return q.before === undefined ? { items: rows(2) } : { items: rows(1, "r", 3) };
        },
        { limit: 2 },
      );
      eq([most, r!.items.length], [1, 3], "one call at a time");
    }
    {
      // numbered runs: an older run's answer is dropped, and it asks no more
      let n = 1;
      const f = feed([{ items: rows(2) }, { items: rows(1, "r", 3) }]);
      const first = await readItems(
        async (q) => {
          const x = await f.fetch(q);
          n = 2; // another run took a number while this one waited
          return x;
        },
        { limit: 2, live: () => n === 1 },
      );
      eq([first, f.reqs.length], [null, 1], "an older run's answer is dropped and it asks no more");
      n = 3;
      const late = await readItems(
        async () => {
          n = 4;
          throw hostError("internal");
        },
        { limit: 2, live: () => n === 3 },
      );
      eq(late, null, "an older run's refusal is dropped too");
    }
  }

  console.log("viecPoll.check: ok");
})();
