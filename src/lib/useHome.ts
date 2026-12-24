// The reads of "Trang chủ" (V3-1, IKE-372; docs/v3-home-operations-spec.md 4.5): every 10 s while Home is shown and the window is visible, for this
// machine's host and each remote host connected now. It never connects a host. The one thing it changes: `cancel` sends the cancel of one Task, run, Plan or waiting
// start, for one press (V3-3, V3-5). What the answers mean is in `home.ts`.
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { applyRead, newHost, type HomeHost, type HostStop } from "@/lib/home";
import { tr } from "@/lib/i18n";
import { fillPlaces, noPlaces, placeError, placeGone } from "@/lib/places";
import { runPushes } from "@/lib/pushGate";
import type { RemoteHost } from "@/lib/remoteHosts";
import type { Gate, Plan, Task } from "@/lib/tasks";
import { usePoll } from "@/lib/tracking";
import { LOCAL_HOST, type WorkflowRun } from "@/lib/workflows";
import type { HostStatus } from "@/types";

const POLL_MS = 10_000;
/** The read going for each host. Outside the screen: a Home opened again waits for it and does not start a second one beside it. */
const reading = new Map<string, Promise<void>>();

/** This machine first, then the remote hosts in the order of Settings. */
export function useHome(epoch: number): {
  hosts: HomeHost[];
  /** Sends one cancel. "ended": a Task no longer running; "off": a remote host not connected now. Nothing is sent for either. "gone": the host has no such
   * wait any more. Rejects with the host's words. */
  cancel: (stop: HostStop) => Promise<"sent" | "ended" | "off" | "gone">;
  /** Waits for the read of the host that is out, then reads it once more. Never rejects. */
  reread: (hostId: string) => Promise<void>;
} {
  const [hosts, setHosts] = useState<HomeHost[]>(() => [newHost(LOCAL_HOST, tr("Máy này"))]);
  const byId = useRef<Record<string, HomeHost>>({});
  const order = useRef<string[]>([LOCAL_HOST]);
  /** The hosts to read, as the last tick found them. */
  const wanted = useRef(new Set<string>([LOCAL_HOST]));
  /** Hosts that answered that they have no limit of runs: not asked again until they have been off, or `epoch` changes. */
  const noList = useRef(new Set<string>());
  useEffect(() => noList.current.clear(), [epoch]);
  /** The hosts this screen reads or waits to read: a tick skips them. */
  const busy = useRef(new Set<string>());
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  /** Asked after every await: nothing more is read once Home is gone or the window is hidden. */
  const going = () => mounted.current && !document.hidden;
  const publish = () => setHosts(order.current.map((id) => byId.current[id]));
  const put = (host: HomeHost) => {
    if (!wanted.current.has(host.id)) return;
    byId.current[host.id] = host;
    publish();
  };

  /** A read that starts once the one that is out, if any, has ended. */
  async function readNext(id: string) {
    while (reading.has(id)) await reading.get(id);
    if (!going()) return;
    const run = readHost(id).finally(() => reading.delete(id));
    reading.set(
      id,
      run.catch(() => {}),
    );
    await run;
  }

  /** One read of a host at a time, however long it takes. */
  async function read(id: string) {
    if (busy.current.has(id)) return;
    busy.current.add(id);
    try {
      await readNext(id);
    } finally {
      busy.current.delete(id);
    }
  }

  /** Asked now, not taken from the last tick: a call with the id of a host that is not connected would connect it. */
  const connectedNow = async (id: string) => id === LOCAL_HOST || (await invoke<string[]>("hosts_connected")).includes(id);

  async function reread(id: string) {
    try {
      // asked after the wait, with nothing between the answer and the read: a host disconnected meanwhile is not connected again
      do {
        while (reading.has(id)) await reading.get(id);
        if (!going()) return;
        // the next round falls back to `wanted` when it cannot ask who is connected: a host found off leaves it now
        if (!(await connectedNow(id))) return void wanted.current.delete(id);
      } while (reading.has(id));
      await readNext(id);
    } catch (e) {
      console.error(e);
    }
  }

  async function cancel({ kind, hostId, id }: HostStop) {
    if (!(await connectedNow(hostId))) return "off";
    const at = hostId === LOCAL_HOST ? {} : { hostId };
    // no default: a new kind must not fall into another kind's command
    switch (kind) {
      case "task": {
        // a Task that has ended since the last read is not cancelled
        const running = await invoke<Task[]>("task_list", { ...at, observed: "running", limit: 200 });
        if (!running.some((t) => t.id === id && t.observed === "running")) return "ended";
        await invoke("task_cancel", { ...at, id });
        break;
      }
      case "run":
        await invoke("wfrun_cancel", { ...at, id });
        break;
      case "plan":
        await invoke("plan_cancel", { ...at, id });
        break;
      case "request":
        // the request's id, never a Task's: one that has started answers `not_found`, so this cannot end a run that goes
        try {
          await invoke("host_place_cancel", { ...at, id });
        } catch (e) {
          if (placeGone(e)) return "gone";
          throw placeError(e);
        }
    }
    return "sent";
  }

  async function readHost(id: string) {
    const at = id === LOCAL_HOST ? {} : { hostId: id };
    let workflows = true;
    let delegation = true;
    let agentActivity = false;
    if (id === LOCAL_HOST) {
      const s = await invoke<HostStatus>("host_status").catch((e): Pick<HostStatus, "mode" | "reason"> & Partial<HostStatus> => ({
        mode: "down",
        reason: String(e),
      }));
      if (!going()) return;
      // a host that is down also answers `tasks: false`, so this comes first
      if (s.mode === "down")
        return put({ ...byId.current[id], state: "failed", error: s.reason ?? undefined, missing: [], fence: "unknown", agentActivity: false });
      if (s.tasks === false) return put({ ...newHost(id, byId.current[id].name), state: "old", fence: "open" });
      workflows = s.workflows !== false;
      delegation = s.delegation !== false;
      agentActivity = s.agentActivity === true;
    }
    // the list before the Tasks, never beside them: a start between the two reads then shows as waiting, not nowhere
    let places: PromiseSettledResult<unknown> = { status: "fulfilled", value: null };
    if (!noList.current.has(id)) {
      [places] = await Promise.allSettled([invoke("host_place_list", at).then(fillPlaces, noPlaces)]);
      if (places.status === "fulfilled" && !places.value) noList.current.add(id);
      if (!going()) return;
    }
    const [tasks, running, runs, goingRuns, gates, plans, proposed, fence, stop] = await Promise.allSettled([
      invoke<Task[]>("task_list", { ...at, limit: 200 }),
      invoke<Task[]>("task_list", { ...at, observed: "running", limit: 200 }),
      workflows ? invoke<WorkflowRun[]>("wfrun_list", { ...at, limit: 200 }) : [],
      workflows ? invoke<WorkflowRun[]>("wfrun_list", { ...at, state: "running", limit: 200 }) : [],
      delegation ? invoke<Gate[]>("gate_list", { ...at, state: "pending" }) : [],
      delegation ? invoke<Plan[]>("plan_list", { ...at, limit: 500 }) : [],
      delegation ? invoke<Plan[]>("plan_list", { ...at, state: "proposed", limit: 500 }) : [],
      invoke("sandbox_get", at),
      invoke("automatic_get", at),
    ]);
    if (!going()) return;
    // the stages of each running run, one after another: a manual stage that waits is only there
    let stages: PromiseSettledResult<unknown> = goingRuns;
    if (tasks.status === "fulfilled" && goingRuns.status === "fulfilled") {
      const whole: WorkflowRun[] = [];
      stages = { status: "fulfilled", value: whole };
      for (const run of new Set(goingRuns.value.filter((r) => r.state === "running").map((r) => r.id))) {
        if (!going()) return;
        try {
          whole.push(await invoke<WorkflowRun>("wfrun_get", { ...at, id: run }));
        } catch (e) {
          stages = { status: "rejected", reason: e };
          break;
        }
      }
      if (!going()) return;
    }
    // the push each running run waits at, asked run by run: a list of the newest approved gates would drop an old one (IKE-373)
    let held: PromiseSettledResult<unknown> = delegation ? goingRuns : { status: "fulfilled", value: [] };
    if (delegation && goingRuns.status === "fulfilled") {
      [held] = await Promise.allSettled([
        runPushes(
          goingRuns.value.filter((r) => r.state === "running"),
          (task) => invoke<Gate[]>("gate_list", { ...at, task, state: "approved", limit: 1 }),
          going,
        ),
      ]);
      if (!going()) return;
    }
    put({ ...applyRead(byId.current[id], { tasks, running, runs, goingRuns, stages, gates, held, plans, proposed, fence, stop, places }), agentActivity });
  }

  usePoll<never>(
    async () => {
      if (document.hidden) return null;
      const [list, connected] = await Promise.all([
        invoke<RemoteHost[]>("remote_hosts").catch(() => null),
        invoke<string[]>("hosts_connected").catch(() => [...wanted.current]),
      ]);
      if (!going()) return null;
      const all = [
        { id: LOCAL_HOST, name: tr("Máy này") },
        // a list that could not be read keeps the hosts known before
        ...(list ?? order.current.slice(1).map((id) => byId.current[id])),
      ];
      // a call with the id of a host that is not connected would connect it: only the connected ones are read
      const on = all.filter((h) => h.id === LOCAL_HOST || connected.includes(h.id));
      wanted.current = new Set(on.map((h) => h.id));
      order.current = all.map((h) => h.id);
      for (const { id, name } of all) {
        const prev = byId.current[id];
        if (!wanted.current.has(id)) noList.current.delete(id);
        byId.current[id] = !wanted.current.has(id)
          ? { ...newHost(id, name), state: "off" }
          : !prev || prev.state === "off"
            ? newHost(id, name)
            : { ...prev, name };
      }
      publish();
      // not awaited: a slow host holds no other back
      for (const h of on) void read(h.id);
      return null;
    },
    () => {},
    [epoch],
    POLL_MS,
  );

  return { hosts, cancel, reread };
}
