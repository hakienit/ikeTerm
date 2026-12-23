// The reads of the Agent Board (docs/v2-agent-definitions-spec.md 25 and 26, IKE-350, decisions 1, 3, 4, 7 and 15): the agents and the Roles, the figures the host keeps, the Việc each
// target holds, and the Roles of a workflow. Reads only, this machine's host only: no call carries a `hostId` and no call writes. Every read takes a number and an answer older than
// the last one applied is dropped (StrictMode runs an effect twice in a dev build). No event, and one timer (what the agents run now, every 10 s, V3-3): a read runs when its screen opens, on the owner's click and after a write of
// the board's own. The one place a command name is a variable is `ask`, and `BoardCmd` below is the list of what this file may send (src/lib/agentBoard.check.ts scans for it and
// pins the imports of this file). The fills of the pure libs run here, at the boundary; the figures and the workflow are returned as the host answered them and read field by field
// by `statsOf` and `workflowRoles`.
import { invoke } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { applies, capOf, fillActivity, fillDefs, type AgentActivity, type AgentDef, type AgentUnreadable } from "@/lib/agentDefs";
import { asHostError, type HostError, type ItemCard, type ItemStatus } from "@/lib/viec";
import { createFlights, PAGE_LIMIT, readItems } from "@/lib/viecPoll";
import { usePoll } from "@/lib/tracking";
import { itemBoard } from "@/lib/useViec";

/** Every command this file may send. The scan reads this union. */
type BoardCmd = "host_agent_def_list" | "role_list" | "eval_stats" | "workflow_get" | "host_agent_activity";
/** The one place a command name is a variable. `eval_stats` and `workflow_get` take their arguments flat, as the host's Tauri commands do. */
const ask = (cmd: BoardCmd, args?: Record<string, unknown>): Promise<unknown> => invoke<unknown>(cmd, args);

export type Phase = "off" | "loading" | "old" | "forbidden" | "error" | "ready";

// ---- the agents, with the names of the host's Roles (decision 1) ----

export type AgentListApi = {
  phase: Phase;
  /** The coded error of the list (`forbidden`, `no_host` ...), shown as text. */
  error: HostError | null;
  defs: AgentDef[];
  unreadable: AgentUnreadable[];
  /** The host's Roles as `role_list` answered, `null` when it was not asked (`names: false`) or refused. */
  hostRoles: unknown[] | null;
  /** The text of a read after the first that failed: the data stay and the screen says it. */
  readError: string | null;
  /** The first read again (the screen's "Thử lại"). */
  retry: () => void;
  /** The list again, keeping what is shown while it is out (the board's "Làm mới" and the pass after a write). */
  reload: () => Promise<void>;
};

/**
 * `host_agent_def_list`, then `role_list` once the list answered a list (`names`, default true). The code of the first answer decides the tab: `host_too_old` and `not_local` are
 * "old" (the Agents view stays as it is today), `forbidden` and every other code are shown. `role_list` fails with a plain string and then the names are the ids.
 */
export function useAgentList(on: boolean, o: { names?: boolean } = {}): AgentListApi {
  const names = o.names ?? true;
  const [phase, setPhase] = useState<Phase>("loading");
  const [error, setError] = useState<HostError | null>(null);
  const [defs, setDefs] = useState<AgentDef[]>([]);
  const [unreadable, setUnreadable] = useState<AgentUnreadable[]>([]);
  const [hostRoles, setHostRoles] = useState<unknown[] | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const taken = useRef(0);
  const applied = useRef(0);

  const read = useCallback(
    async (first: boolean) => {
      const me = ++taken.current;
      try {
        const ok = fillDefs(await ask("host_agent_def_list", {}));
        let roles: unknown[] | null = null;
        if (names) {
          try {
            const got = await ask("role_list", {});
            roles = Array.isArray(got) ? got : [];
          } catch {
            roles = null;
          }
        }
        if (!applies(applied.current, me)) return;
        applied.current = me;
        setDefs(ok.agents);
        setUnreadable(ok.unreadable);
        setHostRoles(roles);
        setError(null);
        setReadError(null);
        setPhase("ready");
      } catch (e) {
        if (!applies(applied.current, me)) return;
        applied.current = me;
        if (first) {
          setError(asHostError(e));
          setPhase(capOf(e));
        } else setReadError(asHostError(e).message);
      }
    },
    [names],
  );
  useEffect(() => {
    if (!on) return;
    void read(true);
  }, [on, read]);
  const retry = useCallback(() => {
    setPhase("loading");
    void read(true);
  }, [read]);
  const reload = useCallback(() => read(false), [read]);
  return { phase: on ? phase : "off", error, defs, unreadable, hostRoles, readError, retry, reload };
}

// ---- the figures (decision 7) ----

export type StatsApi = {
  phase: "off" | "loading" | "ready" | "error";
  /** The answer of `eval_stats { days, by: "role" }` as the host sent it; `null` when the host has no statistics (the board says "chưa có số liệu"). Read with `statsOf`. */
  answer: unknown;
  /** The text of a failed read, once (the call fails with a plain string, not `{ code }`). */
  error: string | null;
  retry: () => void;
};

/** `eval_stats` for the window of days, numbered; a new window reads again. */
export function useEvalStats(on: boolean, days: number): StatsApi {
  const [state, setState] = useState<Omit<StatsApi, "retry">>({ phase: "loading", answer: null, error: null });
  const taken = useRef(0);
  const applied = useRef(0);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    if (!on) return;
    const me = ++taken.current;
    ask("eval_stats", { days, by: "role" }).then(
      (a) => {
        if (!applies(applied.current, me)) return;
        applied.current = me;
        setState({ phase: "ready", answer: a ?? null, error: null });
      },
      (e) => {
        if (!applies(applied.current, me)) return;
        applied.current = me;
        setState({ phase: "error", answer: null, error: String(e) });
      },
    );
  }, [on, days, again]);
  const retry = useCallback(() => {
    setState((s) => ({ ...s, phase: "loading", error: null }));
    setAgain((n) => n + 1);
  }, []);
  return { ...state, phase: on ? state.phase : "off", retry };
}

// ---- the Việc each target holds (decision 3) ----

/** The statuses of a pass: three listed, Chờ xếp counted. Each is read at most `PASS_PAGES` pages, and the whole pass stops at `PASS_MS`. */
export const PASS_STATUSES: ItemStatus[] = ["todo", "doing", "review", "backlog"];
export const PASS_PAGES = 5;
export const PASS_MS = 20_000;
export type HeldApi = {
  phase: "idle" | "loading" | "done" | "error";
  cards: ItemCard[];
  /** The statuses a pass stopped early on (the page budget or the clock), with the number of Việc read of each: "Danh sách chưa đủ: mới đọc {n} Việc." */
  partial: { status: ItemStatus; read: number }[];
  /** The refusal that ended the pass: the pass reads nothing after it. */
  error: HostError | null;
  /** One pass again (the board's "Làm mới" and after a write). */
  read: () => void;
};

/**
 * `host_item_board` one status at a time through the shared lane, so the caps are learned by the pass's own pages (no probe, no timer). The deadline of each status is what is left of
 * the pass; a status with no time left is not read and says it stopped. A `null` answer (the host has no board) and every refusal end the pass at once. It never says it read everything.
 * Worst case for the lane: each call holds it for one host call (at most 20 s, the host client's own limit) and the Việc board's read waits behind that one call, never behind the pass.
 */
export function useHeld(on: boolean): HeldApi {
  const [state, setState] = useState<Omit<HeldApi, "read">>({ phase: "idle", cards: [], partial: [], error: null });
  const taken = useRef(0);
  const applied = useRef(0);
  const read = useCallback(() => {
    const me = ++taken.current;
    setState((s) => ({ ...s, phase: "loading", error: null }));
    const t0 = Date.now();
    void (async () => {
      const cards: ItemCard[] = [];
      const partial: HeldApi["partial"] = [];
      let error: HostError | null = null;
      for (const status of PASS_STATUSES) {
        const left = PASS_MS - (Date.now() - t0);
        if (left <= 0) {
          partial.push({ status, read: 0 });
          continue;
        }
        const r = await readItems<{ id: string; card: ItemCard }>(
          async (req) => {
            const page = await itemBoard(req.before === undefined ? { status, limit: req.limit } : { status, limit: req.limit, before: req.before });
            if (page === null) throw { code: "no_board", message: "" } satisfies HostError;
            return { items: page.cards.map((card) => ({ id: card.item.id, card })), next: page.next };
          },
          { cap: PASS_PAGES, deadlineMs: left, limit: PAGE_LIMIT, live: () => taken.current === me },
        );
        if (r === null) return;
        cards.push(...r.items.map((i) => i.card));
        if (r.stopped) partial.push({ status, read: r.items.length });
        if (r.error) {
          error = r.error;
          break;
        }
      }
      if (taken.current !== me || !applies(applied.current, me)) return;
      applied.current = me;
      setState({ phase: error ? "error" : "done", cards, partial, error });
    })();
  }, []);
  useEffect(() => {
    if (!on) return;
    read();
    return () => {
      taken.current += 1; // the screen closed: no answer is used
    };
  }, [on, read]);
  return { ...state, read };
}

// ---- the Roles of a workflow (decision 15) ----

/** At most this many workflows are read per opening of the give dialog, one at a time. */
export const ROLE_READS = 20;
export type RolesRead = { state: "loading" } | { state: "ok"; workflow: unknown } | { state: "error" };

/** `workflow_get` for the first `ROLE_READS` ids, one at a time, each once per opening; a failure is that workflow's own line and nothing retries. Read the Roles with `workflowRoles`. */
export function useWorkflowRoles(on: boolean, ids: string[]): Record<string, RolesRead> {
  const [got, setGot] = useState<Record<string, RolesRead>>({});
  const done = useRef(new Set<string>());
  const key = ids.slice(0, ROLE_READS).join("\n");
  useEffect(() => {
    if (!on || key === "") return;
    let live = true;
    void (async () => {
      for (const id of key.split("\n")) {
        if (done.current.has(id)) continue;
        if (!live) return;
        setGot((g) => ({ ...g, [id]: { state: "loading" } }));
        let next: RolesRead;
        try {
          next = { state: "ok", workflow: await ask("workflow_get", { id }) };
        } catch {
          next = { state: "error" };
        }
        if (!live) return; // not marked done: the run that follows reads it
        done.current.add(id);
        setGot((g) => ({ ...g, [id]: next }));
      }
    })();
    return () => {
      live = false;
    };
  }, [on, key]);
  return got;
}

// ---- what each agent runs now (V3-3; the Board's line and the names on Home) ----

export type ActivityRead = {
  state: "reading" | "old" | "failed" | "ready";
  /** [] unless "ready". */
  agents: AgentActivity[];
  /** The host's words when "failed". */
  error: string | null;
};
const NOT_READ: ActivityRead = { state: "reading", agents: [], error: null };
/** One call at a time in the whole app: a screen that closes and another that opens share the one that is out. */
const activityFlight = createFlights<ActivityRead>();
const readActivity = () =>
  activityFlight.run("activity", 0, () =>
    ask("host_agent_activity", {}).then(
      (a): ActivityRead => ({ state: "ready", agents: fillActivity(a), error: null }),
      (e): ActivityRead => {
        const h = asHostError(e);
        return h.code === "host_too_old" ? { state: "old", agents: [], error: null } : { state: "failed", agents: [], error: h.message };
      },
    ),
  );

/** Every 10 s while `on` and the window is visible. A host with no such answer is not asked again until `on` changes. */
export function useAgentActivity(on: boolean): ActivityRead {
  const [read, setRead] = useState(NOT_READ);
  const old = useRef(false);
  usePoll(
    () => (!on || old.current || document.hidden ? null : readActivity()),
    (next) => {
      old.current = next.state === "old";
      setRead((prev) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next));
    },
    [on],
    10_000,
  );
  // on the way out of `on`: the next time starts with no answer
  useEffect(
    () => () => {
      old.current = false;
      setRead(NOT_READ);
    },
    [on],
  );
  return on ? read : NOT_READ;
}

/** The host's Roles for the ids given. `asked`: the ask made for this id has ended, well or not. `hostRoles` is null when it was refused. Each id is asked for once per mount. */
export function useHostRoles(roles: string[]): { hostRoles: unknown[] | null; asked: (role: string) => boolean } {
  const [got, setGot] = useState<{ hostRoles: unknown[] | null; done: string[] }>({ hostRoles: null, done: [] });
  const sent = useRef(new Set<string>());
  const known = (role: string) => (got.hostRoles ?? []).some((r) => (r as { id?: unknown } | null)?.id === role);
  useEffect(() => {
    // an id an earlier answer already names needs no new ask
    const fresh = roles.filter((r) => !sent.current.has(r) && !known(r));
    if (!fresh.length) return;
    for (const r of fresh) sent.current.add(r);
    ask("role_list", {}).then(
      (list) => setGot((s) => ({ hostRoles: Array.isArray(list) ? list : [], done: [...s.done, ...fresh] })),
      () => setGot((s) => ({ hostRoles: s.hostRoles, done: [...s.done, ...fresh] })),
    );
  }, [roles.join("\n")]); // eslint-disable-line react-hooks/exhaustive-deps
  return { hostRoles: got.hostRoles, asked: (role) => got.done.includes(role) || known(role) };
}
