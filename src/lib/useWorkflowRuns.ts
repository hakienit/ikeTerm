import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { Framework } from "@/lib/framework";
import type { Gate, TaskEvent } from "@/lib/tasks";
import { applyRunEvent, hostImport, runArgs, shouldImport, type RunStartOptions, type WorkflowRun, type WorkflowSummary } from "@/lib/workflows";
import type { HostStatus } from "@/types";

/**
 * The workflow runs the host holds, kept up from its `task-event` pushes. The first time the host holds no workflow, the Framework is
 * handed over once (`framework_import`): an `exists` answer later is not an error to show. `ready` is false until the Framework has been read.
 * `epoch` counts the times the host was recovered: the runs, gates and the picked run are read again, for a lost host failed its runs before the page listened.
 */
export function useWorkflowRuns(fw: Framework, ready: boolean, epoch: number) {
  /** null until the host has said whether it holds workflows. */
  const [supported, setSupported] = useState<boolean | null>(null);
  const [workflows, setWorkflows] = useState<WorkflowSummary[]>([]);
  const [runs, setRuns] = useState<WorkflowRun[]>([]);
  const [gates, setGates] = useState<Gate[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<WorkflowRun | null>(null);
  const [error, setError] = useState<string | null>(null);
  const picked = useRef<string | null>(null);
  picked.current = selected;
  const imported = useRef(false);

  const loadDetail = useCallback((id: string | null) => {
    if (!id) return setDetail(null);
    invoke<WorkflowRun>("wfrun_get", { id }).then(
      (r) => picked.current === id && setDetail(r),
      (e) => setError(String(e)),
    );
  }, []);
  const loadGates = useCallback(() => void invoke<Gate[]>("gate_list", { state: "pending" }).then(setGates, () => setGates([])), []);
  const loadRuns = useCallback(
    () =>
      void invoke<WorkflowRun[]>("wfrun_list", {}).then(
        (r) => setRuns(r),
        (e) => setError(String(e)),
      ),
    [],
  );

  useEffect(() => {
    void invoke<HostStatus>("host_status").then(
      (s) => setSupported(s.workflows),
      () => setSupported(false),
    );
  }, [epoch]);

  // The first time the host holds no workflow, it takes the Framework.
  useEffect(() => {
    if (!supported || !ready) return;
    void (async () => {
      let held = await invoke<WorkflowSummary[]>("workflow_list").catch(() => null);
      if (held === null) return;
      if (!imported.current && shouldImport({ workflows: true }, fw, held.length)) {
        imported.current = true;
        // "has workflows already" is no error to show (another window got there first); anything else is, or the screen stays empty with no reason
        await invoke("framework_import", { import: hostImport(fw) }).catch((e) => {
          if (!String(e).includes("already")) setError(String(e));
        });
        held = (await invoke<WorkflowSummary[]>("workflow_list").catch(() => null)) ?? held;
      }
      setWorkflows(held);
    })();
  }, [supported, ready, fw]);

  useEffect(() => {
    if (!supported) return;
    loadRuns();
    loadGates();
    const off = listen<TaskEvent>("task-event", (e) => {
      const ev = e.payload;
      if (ev.kind.startsWith("wfrun.")) {
        setRuns((rs) => applyRunEvent(rs, ev));
        if (ev.run && ev.run.id === picked.current) loadDetail(ev.run.id);
      }
      if (ev.kind.startsWith("gate.") || ev.kind.startsWith("wfrun.")) loadGates();
    });
    loadDetail(picked.current);
    return () => void off.then((f) => f());
  }, [supported, epoch, loadRuns, loadGates, loadDetail]);

  const select = (id: string | null) => {
    setSelected(id);
    picked.current = id;
    loadDetail(id);
  };

  /** Runs one command on a run; the answer is the run as it is now. */
  const act = async (command: string, args: Record<string, unknown>) => {
    setError(null);
    try {
      const run = await invoke<WorkflowRun>(command, args);
      setRuns((rs) => applyRunEvent(rs, { kind: "wfrun.updated", run }));
      if (run.id === picked.current) loadDetail(run.id);
      loadGates();
      return run;
    } catch (e) {
      setError(String(e));
      return null;
    }
  };

  return {
    supported,
    workflows,
    runs,
    gates,
    selected,
    detail,
    error,
    select,
    cancel: (id: string) => act("wfrun_cancel", { id }),
    /** Deletes a run that has ended, with its Tasks and results; the list drops it and a picked run is let go. */
    remove: async (id: string) => {
      setError(null);
      try {
        await invoke("wfrun_delete", { id });
        setRuns((rs) => rs.filter((r) => r.id !== id));
        if (picked.current === id) select(null);
        loadGates();
        return true;
      } catch (e) {
        setError(String(e));
        return false;
      }
    },
    stageDone: (run: string, stage: string, ok: boolean) => act("wfrun_stage_done", { id: run, stage, ok }),
    decide: async (gate: string, approve: boolean) => {
      setError(null);
      try {
        await invoke("gate_decide", { id: gate, approve });
        loadGates();
        if (picked.current) loadDetail(picked.current);
      } catch (e) {
        setError(String(e));
      }
    },
    /** Starts a run of `workflowId` in `cwd`, with the repo agent the Framework binds to each role. The run is picked once it exists. */
    start: async (workflowId: string, task: string, cwd: string, o: RunStartOptions = {}) => {
      const w = fw.workflows.find((x) => x.id === workflowId);
      const args = runArgs(w ?? { id: workflowId, stages: [] }, task, cwd, fw, cwd, o);
      const run = await act("wfrun_start", args);
      if (run) select(run.id);
      return run;
    },
  };
}
