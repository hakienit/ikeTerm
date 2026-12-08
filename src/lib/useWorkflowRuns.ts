import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { Framework } from "@/lib/framework";
import { HOSTS_CHANGED, type RemoteHost } from "@/lib/remoteHosts";
import type { Gate, TaskEvent } from "@/lib/tasks";
import {
  LOCAL_HOST,
  applyHostRunEvent,
  hostImport,
  mergeRuns,
  runArgs,
  runKey,
  shouldImport,
  type AgainRun,
  type ConnState,
  type HostRun,
  type RunStartOptions,
  type WorkflowRun,
  type WorkflowSummary,
} from "@/lib/workflows";
import type { HostStatus } from "@/types";

type Sel = { hostId: string; id: string };

/** A command for the host `hostId`: this machine's names none. */
const call = <T>(hostId: string, command: string, args: Record<string, unknown> = {}) => invoke<T>(command, hostId === LOCAL_HOST ? args : { ...args, hostId });

/**
 * The workflow runs of this machine's host and of every remote host in Settings, kept up from `task-event` pushes (each says which host it is
 * from; a run id is only unique within one host, so a run is keyed by both). The first time this machine's host holds no workflow, the Framework
 * is handed over once (`framework_import`); a remote host is only offered it (`needsFramework`, `importFramework`), since that writes to another
 * machine. A remote host is connected when the screen opens and read again whenever its connection returns (`host-state`).
 * `ready` is false until the Framework has been read. `epoch` counts the times the local host was recovered: its runs, gates and the picked run
 * are read again, for a lost host failed its runs before the page listened.
 */
/** The workflows of a host that are the user's: an extension's come and go with it, so they do not count as a Framework handed over. */
const ownCount = (list: WorkflowSummary[]) => list.filter((w) => !w.extension).length;

export function useWorkflowRuns(fw: Framework, ready: boolean, epoch: number) {
  /** null until this machine's host has said whether it holds workflows. */
  const [supported, setSupported] = useState<boolean | null>(null);
  const [hostList, setHostList] = useState<RemoteHost[]>([]);
  const [conn, setConn] = useState<Record<string, ConnState>>({});
  const [workflowsBy, setWorkflowsBy] = useState<Record<string, WorkflowSummary[]>>({});
  const [runsBy, setRunsBy] = useState<Record<string, WorkflowRun[]>>({});
  const [gatesBy, setGatesBy] = useState<Record<string, Gate[]>>({});
  const [selected, setSelected] = useState<Sel | null>(null);
  const [detail, setDetail] = useState<HostRun | null>(null);
  const [error, setError] = useState<string | null>(null);
  const picked = useRef<Sel | null>(null);
  picked.current = selected;
  const imported = useRef(false);
  const known = useRef<string[]>([]);

  const loadDetail = useCallback((sel: Sel | null) => {
    if (!sel) return setDetail(null);
    call<WorkflowRun>(sel.hostId, "wfrun_get", { id: sel.id }).then(
      (r) => picked.current?.hostId === sel.hostId && picked.current.id === sel.id && setDetail({ ...r, hostId: sel.hostId }),
      (e) => setError(String(e)),
    );
  }, []);
  const loadGates = useCallback(
    (hostId: string) =>
      void call<Gate[]>(hostId, "gate_list", { state: "pending" }).then(
        (g) => setGatesBy((m) => ({ ...m, [hostId]: g })),
        () => setGatesBy((m) => ({ ...m, [hostId]: [] })),
      ),
    [],
  );
  const loadRuns = useCallback(
    (hostId: string) =>
      void call<WorkflowRun[]>(hostId, "wfrun_list", {}).then(
        (r) => setRunsBy((m) => ({ ...m, [hostId]: r })),
        (e) => setError(String(e)),
      ),
    [],
  );
  const loadWorkflows = useCallback(
    (hostId: string) => call<WorkflowSummary[]>(hostId, "workflow_list").then((w) => (setWorkflowsBy((m) => ({ ...m, [hostId]: w })), w)),
    [],
  );
  /** Everything about one remote host, read again: when it connects, and when its connection returns. */
  const loadHost = useCallback(
    (hostId: string) => {
      void loadWorkflows(hostId).catch((e) => setError(String(e)));
      loadRuns(hostId);
      loadGates(hostId);
    },
    [loadWorkflows, loadRuns, loadGates],
  );

  // The remote hosts of Settings, and again when Settings changes them.
  useEffect(() => {
    const read = () => void invoke<RemoteHost[]>("remote_hosts").then(setHostList, () => setHostList([]));
    read();
    window.addEventListener(HOSTS_CHANGED, read);
    return () => window.removeEventListener(HOSTS_CHANGED, read);
  }, []);

  // Each remote host is connected (in the background: a first ssh can take seconds); one taken off the list is let go.
  useEffect(() => {
    let live = true;
    for (const gone of known.current.filter((id) => !hostList.some((h) => h.id === id))) {
      void invoke("host_disconnect", { hostId: gone });
      setConn(({ [gone]: _, ...rest }) => rest);
      setRunsBy(({ [gone]: _, ...rest }) => rest);
      setGatesBy(({ [gone]: _, ...rest }) => rest);
      setWorkflowsBy(({ [gone]: _, ...rest }) => rest);
      if (picked.current?.hostId === gone) {
        picked.current = null;
        setSelected(null);
        setDetail(null);
      }
    }
    known.current = hostList.map((h) => h.id);
    for (const h of hostList) {
      setConn((c) => (c[h.id] ? c : { ...c, [h.id]: { state: "connecting" } }));
      invoke<ConnState>("host_connect", { hostId: h.id }).then(
        (s) => {
          if (!live) return;
          setConn((c) => ({ ...c, [h.id]: s }));
          if (s.state === "connected") loadHost(h.id);
        },
        (e) => live && setConn((c) => ({ ...c, [h.id]: { state: "failed", message: String(e) } })),
      );
    }
    return () => {
      live = false;
    };
  }, [hostList, loadHost]);

  useEffect(() => {
    void invoke<HostStatus>("host_status").then(
      (s) => setSupported(s.workflows),
      () => setSupported(false),
    );
  }, [epoch]);

  // The first time this machine's host holds no workflow, it takes the Framework.
  useEffect(() => {
    if (!supported || !ready) return;
    void (async () => {
      let held = await invoke<WorkflowSummary[]>("workflow_list").catch(() => null);
      if (held === null) return;
      if (!imported.current && shouldImport({ workflows: true }, fw, ownCount(held))) {
        imported.current = true;
        // "has workflows already" is no error to show (another window got there first); anything else is, or the screen stays empty with no reason
        await invoke("framework_import", { import: hostImport(fw) }).catch((e) => {
          if (!String(e).includes("already")) setError(String(e));
        });
        held = (await invoke<WorkflowSummary[]>("workflow_list").catch(() => null)) ?? held;
      }
      setWorkflowsBy((m) => ({ ...m, [LOCAL_HOST]: held }));
    })();
  }, [supported, ready, fw]);

  useEffect(() => {
    if (!supported) return;
    loadRuns(LOCAL_HOST);
    loadGates(LOCAL_HOST);
    if (picked.current?.hostId === LOCAL_HOST) loadDetail(picked.current);
  }, [supported, epoch, loadRuns, loadGates, loadDetail]);

  // What any host pushes: a run changing, a gate, a connection.
  useEffect(() => {
    const events = listen<TaskEvent>("task-event", (e) => {
      const ev = e.payload;
      const hostId = ev.hostId ?? LOCAL_HOST;
      if (ev.kind.startsWith("wfrun.")) {
        setRunsBy((m) => applyHostRunEvent(m, hostId, ev));
        if (ev.run && picked.current?.hostId === hostId && picked.current.id === ev.run.id) loadDetail(picked.current);
      }
      if (ev.kind.startsWith("gate.") || ev.kind.startsWith("wfrun.")) loadGates(hostId);
    });
    const states = listen<ConnState & { hostId: string }>("host-state", (e) => {
      const { hostId, ...state } = e.payload;
      setConn((c) => ({ ...c, [hostId]: state }));
      // the connection came back: what happened while it was gone is read again
      if (state.state === "connected") {
        loadHost(hostId);
        if (picked.current?.hostId === hostId) loadDetail(picked.current);
      }
    });
    return () => {
      void events.then((f) => f());
      void states.then((f) => f());
    };
  }, [loadDetail, loadGates, loadHost]);

  const select = (hostId: string | null, id?: string) => {
    const sel = hostId && id ? { hostId, id } : null;
    setSelected(sel);
    picked.current = sel;
    loadDetail(sel);
  };

  /** Runs one command on a run; the answer is the run as it is now. */
  const act = async (hostId: string, command: string, args: Record<string, unknown>) => {
    setError(null);
    try {
      const run = await call<WorkflowRun>(hostId, command, args);
      setRunsBy((m) => applyHostRunEvent(m, hostId, { kind: "wfrun.updated", run }));
      if (picked.current?.hostId === hostId && picked.current.id === run.id) loadDetail(picked.current);
      loadGates(hostId);
      return { ...run, hostId };
    } catch (e) {
      setError(String(e));
      return null;
    }
  };

  const order = useMemo(() => [LOCAL_HOST, ...hostList.map((h) => h.id)], [hostList]);
  const runs = useMemo(() => mergeRuns(runsBy, order), [runsBy, order]);
  const hosts = useMemo(
    () => [
      { id: LOCAL_HOST, name: "", state: { state: "connected" } as ConnState },
      ...hostList.map((h) => ({ id: h.id, name: h.name, state: conn[h.id] ?? ({ state: "connecting" } as ConnState) })),
    ],
    [hostList, conn],
  );

  return {
    supported,
    hosts,
    workflowsOf: (hostId: string) => workflowsBy[hostId] ?? [],
    runs,
    /** The pending gates of one host: a gate's run id means a run of that host only. */
    gatesOf: (hostId: string) => gatesBy[hostId] ?? [],
    selected,
    detail,
    error,
    select,
    cancel: (run: HostRun) => act(run.hostId, "wfrun_cancel", { id: run.id }),
    /** A run that failed or was cancelled goes on from its failed step (IKE-233): only after the user confirmed it. */
    resume: (run: HostRun) => act(run.hostId, "wfrun_resume", { id: run.id }),
    /** What "run again from the start" fills the Run dialog with: the run's workflow, ticket and settings, and its task and folder (its root Task). */
    again: async (run: HostRun): Promise<AgainRun | null> => {
      setError(null);
      try {
        const { task } = await call<{ task: { prompt: string; cwd: string } }>(run.hostId, "task_get", { id: run.taskId });
        return { hostId: run.hostId, workflow: run.workflowId, task: task.prompt, cwd: task.cwd, ticket: run.ticket, settings: run.settings };
      } catch (e) {
        setError(String(e));
        return null;
      }
    },
    /** Deletes a run that has ended, with its Tasks and results; the list drops it and a picked run is let go. */
    remove: async (run: HostRun) => {
      setError(null);
      try {
        await call(run.hostId, "wfrun_delete", { id: run.id });
        setRunsBy((m) => ({ ...m, [run.hostId]: (m[run.hostId] ?? []).filter((r) => r.id !== run.id) }));
        if (picked.current && runKey(picked.current.hostId, picked.current.id) === runKey(run.hostId, run.id)) select(null);
        loadGates(run.hostId);
        return true;
      } catch (e) {
        setError(String(e));
        return false;
      }
    },
    stageDone: (run: HostRun, stage: string, ok: boolean, note = "") =>
      act(run.hostId, "wfrun_stage_done", { id: run.id, stage, ok, ...(note ? { note } : {}) }),
    decide: async (hostId: string, gate: string, approve: boolean) => {
      setError(null);
      try {
        await call(hostId, "gate_decide", { id: gate, approve });
        loadGates(hostId);
        if (picked.current) loadDetail(picked.current);
      } catch (e) {
        setError(String(e));
      }
    },
    /**
     * Starts a run of `workflowId` on host `hostId` in `cwd` (a folder on that machine). Only this machine's runs get the repo agent the
     * Framework binds to each role: a remote folder is no repo of this machine. The run is picked once it exists.
     */
    start: async (hostId: string, workflowId: string, task: string, cwd: string, o: RunStartOptions = {}) => {
      const w = fw.workflows.find((x) => x.id === workflowId);
      const args = runArgs(w ?? { id: workflowId, stages: [] }, task, cwd, fw, hostId === LOCAL_HOST ? cwd : null, o);
      const run = await act(hostId, "wfrun_start", args);
      if (run) select(hostId, run.id);
      return run;
    },
    /** Remote hosts that hold no workflow while the Framework has some: the screen offers to hand it over. */
    needsFramework: hostList
      .filter((h) => conn[h.id]?.state === "connected" && workflowsBy[h.id] && shouldImport({ workflows: true }, fw, ownCount(workflowsBy[h.id])))
      .map((h) => h.id),
    /** Hands the Framework to one remote host, once: a host that has a workflow already refuses it, which is no error to show. */
    importFramework: async (hostId: string) => {
      setError(null);
      try {
        await call(hostId, "framework_import", { import: hostImport(fw) }).catch((e) => {
          if (!String(e).includes("already")) throw e;
        });
        await loadWorkflows(hostId);
      } catch (e) {
        setError(String(e));
      }
    },
    /** Connects a remote host again (after a failure for good, or while it waits to retry). */
    reconnect: (hostId: string) => {
      setConn((c) => ({ ...c, [hostId]: { state: "connecting" } }));
      invoke<ConnState>("host_connect", { hostId }).then(
        (s) => {
          setConn((c) => ({ ...c, [hostId]: s }));
          if (s.state === "connected") loadHost(hostId);
        },
        (e) => setConn((c) => ({ ...c, [hostId]: { state: "failed", message: String(e) } })),
      );
    },
  };
}
