import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { HOSTS_CHANGED, type RemoteHost } from "@/lib/remoteHosts";
import { tr } from "@/lib/i18n";
import { fillPlaces, noPlaces, placeError, placeGone, requestOf, waitingOf, waitsMessage, type Fenced, type Places } from "@/lib/places";
import { toast } from "@/lib/toast";
import { usePoll } from "@/lib/tracking";
import { createFlights } from "@/lib/viecPoll";
import { applyGateEvent, applyHostTaskEvent, mergeRead, newTaskArgs, planApproveArgs, rerunArgs, rootsOf, shownTasks } from "@/lib/hostTasks";
import type { Execution, Gate, Plan, Task, TaskEvent } from "@/lib/tasks";
import { LOCAL_HOST, type ConnState, type RunSettings, type WorkflowRun } from "@/lib/workflows";

/** A command for the host `hostId`: this machine's names none. */
const call = <T>(hostId: string, command: string, args: Record<string, unknown> = {}) => invoke<T>(command, hostId === LOCAL_HOST ? args : { ...args, hostId });

/** One list read at a time for a host, epoch and turn: StrictMode's second effect shares it. */
const lists = createFlights<Places | null>();

/** A Task with what ran for it (`task_get`): the final text of a run is only here, never in a push. */
export type TaskDetail = { task: Task; executions: Execution[] };

/**
 * The Tasks of one host at a time, this machine's or a remote one in Settings, kept up from `task-event` pushes (each says which host it is
 * from). Read-only (IKE-168). A remote host is connected when the view opens and read again when its connection returns (`host-state`).
 */
export function useHostTasks(epoch: number) {
  const [hostList, setHostList] = useState<RemoteHost[]>([]);
  const [conn, setConn] = useState<Record<string, ConnState>>({});
  const [hostId, setHostId] = useState(LOCAL_HOST);
  const [tasks, setTasks] = useState<Task[] | null>(null);
  const [roots, setRoots] = useState<Set<string>>(new Set());
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<TaskDetail | null>(null);
  const [gates, setGates] = useState<Gate[]>([]);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [error, setError] = useState<string | null>(null);
  /** What waits for a place on the host in view (V3-5); null before it was read, and on a host with no limit of runs. */
  const [places, setPlaces] = useState<Places | null>(null);
  /** Goes up after each write made here: the list is read again at once. */
  const [turn, setTurn] = useState(0);
  const again = () => setTurn((t) => t + 1);
  /** The `hostId|epoch` that answered it has no limit of runs. */
  const noList = useRef<string | null>(null);
  /** Counts the pushes of the host in view: an answer that one overtook is older than what was pushed. */
  const pushes = useRef(0);
  const host = useRef(hostId);
  host.current = hostId;
  const picked = useRef<string | null>(null);
  picked.current = selected;

  useEffect(() => {
    const read = () => void invoke<RemoteHost[]>("remote_hosts").then(setHostList, () => setHostList([]));
    read();
    window.addEventListener(HOSTS_CHANGED, read);
    return () => window.removeEventListener(HOSTS_CHANGED, read);
  }, []);

  const loadDetail = useCallback((on: string, id: string | null) => {
    if (!id) {
      setPlans([]);
      return setDetail(null);
    }
    const here = () => host.current === on && picked.current === id;
    call<TaskDetail>(on, "task_get", { id }).then(
      (d) => here() && setDetail(d),
      (e) => setError(String(e)),
    );
    // the Plans of the Task, with their steps (a list leaves the steps out); a host with no Plans has none to show
    call<Plan[]>(on, "plan_list", { task: id, limit: 5 })
      .then((list) => Promise.all(list.map((p) => call<Plan>(on, "plan_get", { id: p.id }).catch(() => p))))
      .then(
        (full) => here() && setPlans(full),
        () => here() && setPlans([]),
      );
  }, []);

  /**
   * The Tasks of `on` and the roots of its runs, read: a Task of a person is the rest. It leaves an error that is shown. `live` turns false when
   * the host in view, its connection or `epoch` changes: the answer is then dropped.
   */
  const load = useCallback((on: string, live: () => boolean) => {
    // a push during a read: read once more, 3 reads in a row at most, so that a busy host does not cause reads without end
    const read = (n: number) => {
      const at = pushes.current;
      void call<Gate[]>(on, "gate_list", { state: "pending" }).then(
        (g) => live() && setGates(g.filter((x) => x.kind !== "stage")),
        () => live() && setGates([]),
      );
      void Promise.all([call<Task[]>(on, "task_list", { limit: 200 }), call<WorkflowRun[]>(on, "wfrun_list", {}).catch(() => [] as WorkflowRun[])]).then(
        ([list, runs]) => {
          if (!live()) return;
          const older = pushes.current !== at;
          setRoots((r) => new Set([...(older ? r : []), ...rootsOf(runs)]));
          setTasks((t) => (older ? mergeRead(list, t) : list));
          if (older && n < 3) read(n + 1);
        },
        (e) => live() && (setTasks((t) => t ?? []), setError(String(e))),
      );
    };
    read(1);
  }, []);

  /** The queue of `on`; the callers of one moment share the read. */
  const readPlaces = (on: string, key: string) => lists.run(`${key}|${turn}`, 0, () => call<unknown>(on, "host_place_list").then(fillPlaces, noPlaces));

  // each remote host is connected in the background; one taken off the list is let go of by Settings itself (`remote_host_delete`)
  useEffect(() => {
    let live = true;
    for (const h of hostList) {
      setConn((c) => (c[h.id] ? c : { ...c, [h.id]: { state: "connecting" } }));
      invoke<ConnState>("host_connect", { hostId: h.id }).then(
        (s) => live && setConn((c) => ({ ...c, [h.id]: s })),
        (e) => live && setConn((c) => ({ ...c, [h.id]: { state: "failed", message: String(e) } })),
      );
    }
    if (hostId !== LOCAL_HOST && !hostList.some((h) => h.id === hostId)) setHostId(LOCAL_HOST);
    return () => {
      live = false;
    };
  }, [hostList, hostId]);

  const connected = hostId === LOCAL_HOST || conn[hostId]?.state === "connected";
  // the host in view changes, or its connection comes back (a remote one), or this machine's host is replaced (`epoch`)
  useEffect(() => {
    setSelected(null);
    picked.current = null;
    setDetail(null);
    setTasks(null);
    setGates([]);
    setPlans([]);
    setPlaces(null);
    setError(null);
    if (!connected) return;
    let live = true;
    const key = `${hostId}|${epoch}`;
    // the queue before the Tasks (V3-5): a start between the two reads then shows as waiting, not as never run
    const first: Promise<unknown> = document.hidden || noList.current === key ? Promise.resolve() : readPlaces(hostId, key);
    void first.catch(() => null).then(() => live && load(hostId, () => live));
    return () => void (live = false);
  }, [hostId, connected, epoch, load]); // eslint-disable-line react-hooks/exhaustive-deps

  usePoll(
    () => {
      // a call to a host that is not connected would connect it
      if (!connected) {
        noList.current = null;
        return null;
      }
      const key = `${hostId}|${epoch}`;
      if (document.hidden || noList.current === key) return null;
      return readPlaces(hostId, key).then(
        (read) => {
          if (!read) noList.current = key;
          return { read };
        },
        // the list from before stays; a start gets the host's own refusal
        () => null,
      );
    },
    ({ read }) => setPlaces(read),
    [hostId, connected, epoch, turn],
    10_000,
  );

  useEffect(() => {
    const events = listen<TaskEvent>("task-event", (e) => {
      const ev = e.payload;
      if ((ev.hostId ?? LOCAL_HOST) !== host.current) return;
      pushes.current++;
      if (ev.kind.startsWith("wfrun.")) {
        // a run's root Task is the run's, not a Task of a person
        if (ev.run) setRoots((r) => new Set(r).add(ev.run!.taskId));
        return;
      }
      if (ev.kind.startsWith("gate.")) setGates((g) => applyGateEvent(g, ev));
      if (ev.kind.startsWith("plan.")) {
        if (picked.current && ev.task.id === picked.current) loadDetail(host.current, picked.current);
        return;
      }
      if (ev.kind.startsWith("gate.")) return;
      setTasks((t) => (t ? applyHostTaskEvent(t, ev) : t));
      if (picked.current && (ev.task.id === picked.current || ev.execution?.taskId === picked.current)) loadDetail(host.current, picked.current);
    });
    const states = listen<ConnState & { hostId: string }>("host-state", (e) => {
      const { hostId: on, ...state } = e.payload;
      setConn((c) => ({ ...c, [on]: state }));
    });
    return () => {
      void events.then((un) => un());
      void states.then((un) => un());
    };
  }, [loadDetail]);

  const shown = useMemo(() => (tasks ? shownTasks(tasks, roots) : null), [tasks, roots]);
  const hosts = useMemo(
    () => [
      { id: LOCAL_HOST, name: "", state: { state: "connected" } as ConnState },
      ...hostList.map((h) => ({ id: h.id, name: h.name, state: conn[h.id] ?? ({ state: "connecting" } as ConnState) })),
    ],
    [hostList, conn],
  );

  const select = (id: string | null) => {
    // a refusal belongs to the Task it was about; with none picked before, the error is of the list and stays
    if (picked.current) setError(null);
    setSelected(id);
    picked.current = id;
    setDetail(null);
    loadDetail(host.current, id);
  };

  /** A start the host kept: where it waits, and what the host's fence means for it. */
  const sayWaits = async (on: string, answer: unknown) => {
    if (!waitingOf(answer)) return;
    const sandbox = await call<Fenced>(on, "sandbox_get").catch(() => null);
    const name = on === LOCAL_HOST ? tr("Máy này") : (hostList.find((h) => h.id === on)?.name ?? on);
    toast.info(waitsMessage(tr, { host: name, sandbox }), { life: 10_000 });
  };

  return {
    hosts,
    hostId,
    setHostId,
    tasks: shown,
    /** Every Task the host sent, steps of Plans and runs too: a gate may be for one of them. */
    allTasks: tasks,
    gates,
    plans,
    selected,
    detail,
    error,
    connected,
    select,
    /** The request of this Task that waits for a place, when it has one. */
    waiting: (task: Task) => requestOf(places, task.id, task),
    /** Makes a Task on the host in view, or on `target` (the least busy one, IKE-243: the view then goes to it), and runs it headless. A
     * reason comes back when the Task was not made; a run that did not start leaves the Task and says so on the page. */
    create: async (title: string, prompt: string, cwd: string, set: RunSettings, target?: string): Promise<string | null> => {
      const on = target ?? host.current;
      const a = newTaskArgs(title, prompt, cwd, set);
      let made: Task;
      try {
        made = await call<Task>(on, "task_create", a.create);
      } catch (e) {
        return String(e);
      }
      if (host.current === on) select(made.id);
      else setHostId(on);
      try {
        void sayWaits(on, await call(on, "execution_run", a.run(made.id)));
      } catch (e) {
        setError(String(e));
      }
      again();
      return null;
    },
    /** Runs a Task again with the level and limits chosen; the Task's own prompt is used. */
    rerun: async (id: string, set: RunSettings): Promise<string | null> => {
      const on = host.current;
      try {
        void sayWaits(on, await call(on, "execution_run", rerunArgs(id, set)));
        return null;
      } catch (e) {
        return String(e);
      } finally {
        again();
      }
    },
    /** The user's decision on a gate: only from what they clicked. */
    decide: async (gate: string, approve: boolean) => {
      try {
        await call(host.current, "gate_decide", { id: gate, approve });
        setGates((g) => g.filter((x) => x.id !== gate));
      } catch (e) {
        setError(String(e));
      }
    },
    /** Asks an agent for a Plan for the Task; the Plan comes back as a push. */
    propose: async (task: string): Promise<string | null> => {
      try {
        await call(host.current, "plan_propose", { task });
        return null;
      } catch (e) {
        return String(e);
      }
    },
    /** `cwd`: another folder than the Task's for the steps; none keeps the Task's. */
    approvePlan: async (plan: string, set: RunSettings, cwd?: string): Promise<string | null> => {
      try {
        await call(host.current, "plan_decide", planApproveArgs(plan, set, cwd));
        loadDetail(host.current, picked.current);
        return null;
      } catch (e) {
        return String(e);
      }
    },
    rejectPlan: async (plan: string) => {
      try {
        await call(host.current, "plan_decide", { id: plan, approve: false });
        loadDetail(host.current, picked.current);
      } catch (e) {
        setError(String(e));
      }
    },
    cancelPlan: async (plan: string) => {
      try {
        await call(host.current, "plan_cancel", { id: plan });
        loadDetail(host.current, picked.current);
      } catch (e) {
        setError(String(e));
      }
    },
    cancel: async (id: string) => {
      try {
        await call(host.current, "task_cancel", { id });
      } catch (e) {
        setError(String(e));
      }
      again();
    },
    /** Drops a waiting start by the id of the request, so it can end no run that goes. */
    cancelWait: async (id: string) => {
      try {
        await call(host.current, "host_place_cancel", { id });
      } catch (e) {
        if (placeGone(e)) toast.info(tr("Lệnh chờ không còn: đã bắt đầu hoặc đã bị bỏ"));
        else setError(placeError(e));
      }
      again();
    },
    reconnect: (id: string) => {
      setConn((c) => ({ ...c, [id]: { state: "connecting" } }));
      invoke<ConnState>("host_connect", { hostId: id }).then(
        (s) => setConn((c) => ({ ...c, [id]: s })),
        (e) => setConn((c) => ({ ...c, [id]: { state: "failed", message: String(e) } })),
      );
    },
  };
}
