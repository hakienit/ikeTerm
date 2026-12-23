import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { HOSTS_CHANGED, type RemoteHost } from "@/lib/remoteHosts";
import { applyGateEvent, applyHostTaskEvent, newTaskArgs, planApproveArgs, rerunArgs, rootsOf, shownTasks } from "@/lib/hostTasks";
import type { Execution, Gate, Plan, Task, TaskEvent } from "@/lib/tasks";
import { LOCAL_HOST, type ConnState, type RunSettings, type WorkflowRun } from "@/lib/workflows";

/** A command for the host `hostId`: this machine's names none. */
const call = <T>(hostId: string, command: string, args: Record<string, unknown> = {}) => invoke<T>(command, hostId === LOCAL_HOST ? args : { ...args, hostId });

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

  /** The Tasks of `on` and the roots of its runs, read: a Task of a person is the rest. */
  const load = useCallback((on: string) => {
    setError(null);
    void call<Gate[]>(on, "gate_list", { state: "pending" }).then(
      (g) => host.current === on && setGates(g.filter((x) => x.kind !== "stage")),
      () => host.current === on && setGates([]),
    );
    void Promise.all([call<Task[]>(on, "task_list", { limit: 200 }), call<WorkflowRun[]>(on, "wfrun_list", {}).catch(() => [] as WorkflowRun[])]).then(
      ([list, runs]) => {
        if (host.current !== on) return;
        setRoots(rootsOf(runs));
        setTasks(list);
      },
      (e) => host.current === on && (setTasks([]), setError(String(e))),
    );
  }, []);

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
    if (connected) load(hostId);
  }, [hostId, connected, epoch, load]);

  useEffect(() => {
    const events = listen<TaskEvent>("task-event", (e) => {
      const ev = e.payload;
      if ((ev.hostId ?? LOCAL_HOST) !== host.current) return;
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
        await call(on, "execution_run", a.run(made.id));
      } catch (e) {
        setError(String(e));
      }
      return null;
    },
    /** Runs a Task again with the level and limits chosen; the Task's own prompt is used. */
    rerun: async (id: string, set: RunSettings): Promise<string | null> => {
      try {
        await call(host.current, "execution_run", rerunArgs(id, set));
        return null;
      } catch (e) {
        return String(e);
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
