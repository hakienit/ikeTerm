import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import type { AutomaticState, AutomaticStopOk, AutomaticView } from "@/lib/automaticStop";
import { tr } from "@/lib/i18n";
import { notifyDone, notifyOn } from "@/lib/notify";
import { template, type Integrations, type Monitor } from "@/lib/monitor";
import { HOSTS_CHANGED, type RemoteHost } from "@/lib/remoteHosts";
import { WORKFLOWS_CHANGED } from "@/lib/workflows";
import type { Permissions } from "@/lib/tasks";
import { LOCAL_HOST } from "@/lib/workflows";

/** A rule that starts the run of a change without asking (IKE-210), with the settings of a run. */
export type MonitorRule = {
  perHour: number;
  permissions?: Permissions;
  limits?: { maxTurns?: number; maxBudgetUsd?: number; maxSeconds?: number };
  model?: string;
  effort?: string;
};

/** A monitor a host keeps and runs (`HostMonitor` of `msg.rs`): the host's list is the only copy of it. */
export type HostMonitor = {
  id: string;
  name: string;
  repo: string;
  on: boolean;
  everySec: number;
  kind: string;
  tool: string;
  params: Record<string, string>;
  jiraHost?: string | null;
  requests: { argv: string[]; stdin?: string | null; secret?: string | null }[];
  workflow: string;
  prompt: string;
  lastRun?: string | null;
  lastError?: string | null;
  createdAt?: string;
  rule?: MonitorRule | null;
  ruleHash?: string | null;
  /** The digest of the rule text the host shows for approval; sent back with the approval so a changed rule is refused. */
  approvalHash?: string | null;
  ruleOn?: boolean;
  /** Why an approved rule is void, said by the host (IKE-225): the monitor changed, or its workflow or a role did, or the host became fenced (V1-7). */
  ruleVoid?: "monitor" | "workflow" | "fence" | null;
  /** The source whose webhook wakes it (IKE-200); a host without the cap `webhook` drops it. */
  webhook?: Webhook | null;
  /** What the host says of its webhook: whether a secret is kept, the port it listens on or why not, the last one taken, refusals. */
  webhookSecret?: boolean;
  webhookPort?: number | null;
  webhookError?: string | null;
  webhookAt?: string | null;
  webhookRefused?: number;
};

export type Webhook = "github" | "linear";
/** The port every host listens on for webhooks, and the public one of the Funnel command. */
export const WEBHOOK_PORT = 47824;
export const WEBHOOK_PUBLIC = 8443;

/** Where a monitor of the form runs, when a host runs it: the host, its id there (empty until saved), the workflow its changes propose. */
export type HostRun = { hostId: string; id: string; workflow: string; rule: MonitorRule | null; webhook?: Webhook | null };

/** A host monitor with the host that keeps it. */
export type HostMonitorRow = { hostId: string; hostName: string; monitor: HostMonitor; workflowName: string };

export const hostArgs = (hostId: string) => (hostId === LOCAL_HOST ? {} : { hostId });

/** The kill switch of a host (V1-7). `null`: a host that has none. Rejects when the host cannot be asked: that is no answer, never "running". */
export const automaticGet = (hostId: string) => invoke<AutomaticState | null>("automatic_get", hostArgs(hostId));
/** Stops automatic work; the answer comes before the sweep ends (`state.sweeping`). Rejects with the host's words. */
export const automaticStop = (hostId: string) => invoke<AutomaticStopOk>("automatic_stop", hostArgs(hostId));
/** Lifts the stop: only an accepted Desktop may. Rejects with the host's words (an unusable audit key too). */
export const automaticRearm = (hostId: string) => invoke<AutomaticState>("automatic_rearm", hostArgs(hostId));

/** The monitor the host keeps, from the form: the Desktop builds the fetch (its templates know the trackers), the host runs it. */
export function toHost(m: Monitor, cfg: Integrations, run: HostRun): HostMonitor {
  const requests = template(m)
    .requests(m, cfg)
    .map((r) => ({ argv: r.argv, stdin: r.stdin ?? null, secret: r.secret ?? null }));
  return {
    id: run.id,
    name: m.name,
    repo: m.repo,
    on: m.on,
    everySec: m.everySec,
    kind: m.kind,
    tool: m.tool,
    params: m.params,
    // only a Jira monitor's: the site is in the rule's hash, so another tool's rule never hangs on it
    jiraHost: m.tool === "jira" ? (cfg.jira?.host ?? null) : null,
    requests,
    workflow: run.workflow,
    prompt: m.template,
    rule: run.rule,
    // a schedule runs on its time only
    webhook: m.kind === "cron" ? null : (run.webhook ?? null),
  };
}

/** The form's monitor for a host's: what the form does not show (a tab, how it is sent) stays at its defaults. */
export function fromHost(h: HostMonitor, hostId: string): Monitor {
  return {
    id: h.id,
    name: h.name,
    repo: h.repo,
    kind: h.kind as Monitor["kind"],
    tool: h.tool as Monitor["tool"],
    params: h.params,
    everySec: h.everySec,
    on: h.on,
    target: null,
    deliver: "inbox",
    whenClosed: "hold",
    template: h.prompt,
    host: { hostId, id: h.id, workflow: h.workflow, rule: h.rule ?? null, webhook: h.webhook ?? null },
  };
}

/** The tokens a host monitor's fetch names. */
export const secretsOf = (h: Pick<HostMonitor, "requests">) => [...new Set(h.requests.map((r) => r.secret).filter((s): s is string => !!s))];

/** The tokens sent to each remote host, as the user confirmed; forgotten when a token of this machine is saved again. */
const SENT = "iketerm.monitorTokensSent";
const sentAll = (): Record<string, string[]> => {
  try {
    return JSON.parse(localStorage.getItem(SENT) ?? "{}");
  } catch {
    return {};
  }
};
export const tokensToSend = (hostId: string, names: string[]) => (hostId === LOCAL_HOST ? [] : names.filter((n) => !(sentAll()[hostId] ?? []).includes(n)));
export function tokensSent(hostId: string, names: string[]) {
  const all = sentAll();
  all[hostId] = [...new Set([...(all[hostId] ?? []), ...names])];
  localStorage.setItem(SENT, JSON.stringify(all));
}
/** A host that says it lacks a token it was sent (a new data folder, a reinstall) is asked for it again at the next test. */
export function tokensLost(hostId: string, names: string[], error: string) {
  const lost = names.filter((n) => error.includes(`token ${n}`));
  if (!lost.length) return;
  const all = sentAll();
  all[hostId] = (all[hostId] ?? []).filter((n) => !lost.includes(n));
  localStorage.setItem(SENT, JSON.stringify(all));
}
/** A token saved again on this machine is asked for again before it goes to a host. */
export function tokenChanged(name: string) {
  const all = sentAll();
  for (const id of Object.keys(all)) all[id] = all[id].filter((n) => n !== name);
  localStorage.setItem(SENT, JSON.stringify(all));
}

const POLL_MS = 15_000;

/** The newest event of each host's log already told (its `seq`), so a restart of the app tells nothing twice. */
const TOLD = "iketerm.monitorEventsTold";
const PAGE = 50;
type EventsPage = { events: { seq: number; data?: { monitor?: string } }[]; head: number };

/**
 * The monitors of a host that started a run by their rule since the last ask, by id. The first ask of a host only marks where its log is:
 * what came before was not missed, it is in the timeline.
 */
async function ruleStarts(hostId: string): Promise<string[]> {
  let told: Record<string, number> = {};
  try {
    told = JSON.parse(localStorage.getItem(TOLD) ?? "{}");
  } catch {
    /* read again from the head */
  }
  const after = told[hostId];
  // the first ask keeps every kind, so the newest file ends it: one for "monitor.started" alone could read the whole log
  const page = await invoke<EventsPage | null>("events_page", {
    ...hostArgs(hostId),
    page: { after: after ?? null, limit: after == null ? 1 : PAGE, kinds: after == null ? [] : ["monitor.started"], search: "" },
  }).catch(() => null);
  if (!page) return [];
  // a log that starts again (a new data folder) is marked again
  const fresh = after == null || page.head < after;
  told[hostId] = !fresh && page.events.length === PAGE ? page.events[PAGE - 1].seq : page.head;
  localStorage.setItem(TOLD, JSON.stringify(told));
  // ponytail: each ask parses the host's log file of today; keep a tail cursor on the host if that is ever slow
  return fresh ? [] : page.events.map((e) => e.data?.monitor ?? "");
}

/**
 * The monitors of every host that runs them: this machine's, and each remote host while it is connected (the poll connects none). A host
 * that does not answer keeps what it showed.
 */
export function useHostMonitors(epoch: number) {
  const [rows, setRows] = useState<HostMonitorRow[]>([]);
  /** The monitor whose webhook is being set up. */
  const [webhookOf, setWebhookOf] = useState<{ hostId: string; id: string } | null>(null);
  const [hostList, setHostList] = useState<{ id: string; name: string }[]>([{ id: LOCAL_HOST, name: tr("Máy này") }]);
  /** What each host says of its kill switch, read with its monitors: the banner and the residual text of the rows use it. */
  const [automatic, setAutomatic] = useState<Record<string, AutomaticView>>({});
  const byHost = useRef<Record<string, HostMonitorRow[]>>({});
  const hosts = useRef<{ id: string; name: string }[]>([]);
  const show = () => setRows(hosts.current.flatMap((h) => byHost.current[h.id] ?? []));

  const failing = useRef<Record<string, boolean>>({});
  /** Each host's workflow names, read once a rule names one not known yet, and again after a put. */
  const flowNames = useRef<Record<string, Record<string, string>>>({});
  /** How many puts each host has had, and as of which of them its names were read: fewer, and they are old, though still shown. */
  const puts = useRef<Record<string, number>>({});
  const namesAsOf = useRef<Record<string, number>>({});
  /** The hosts whose log is being read: two asks at once would tell the same runs twice. */
  const reading = useRef(new Set<string>());

  const readAutomatic = useCallback(
    (hostId: string) =>
      automaticGet(hostId)
        .then(
          (state): AutomaticView => ({ phase: "ready", state }),
          (e): AutomaticView => ({ phase: "error", error: String(e) }),
        )
        .then((v) => setAutomatic((m) => (JSON.stringify(m[hostId]) === JSON.stringify(v) ? m : { ...m, [hostId]: v }))),
    [],
  );

  const one = useCallback(async (h: { id: string; name: string }) => {
    const list = await invoke<HostMonitor[]>("host_monitor_list", hostArgs(h.id)).catch(() => null);
    if (!list) return;
    const named = () =>
      (byHost.current[h.id] = list.map((monitor) => ({
        hostId: h.id,
        hostName: h.name,
        monitor,
        workflowName: flowNames.current[h.id]?.[monitor.workflow] ?? monitor.workflow,
      })));
    named();
    show();
    const tell = (text: string) => notifyOn("waiting") && notifyDone(text).catch(console.error);
    // a fetch that starts failing is told once; one that failed when first seen is on its card
    for (const m of list) {
      const key = `${h.id}|${m.id}`;
      if (failing.current[key] === false && m.lastError) tell(tr("Monitor {name} trên {host} lấy dữ liệu lỗi", { name: m.name, host: h.name }));
      failing.current[key] = !!m.lastError;
    }
    const ruled = list.filter((m) => m.rule);
    if (!ruled.length) return;
    // a rule names the workflow it starts by its name, as the user approves it
    const asOf = puts.current[h.id] ?? 0;
    if ((namesAsOf.current[h.id] ?? 0) < asOf || ruled.some((m) => !flowNames.current[h.id]?.[m.workflow])) {
      const flows = await invoke<{ id: string; name: string }[]>("workflow_list", hostArgs(h.id)).catch(() => null);
      // a read sent before a put, answered after a later one, must not bring the old names back
      if (flows && asOf >= (namesAsOf.current[h.id] ?? 0)) {
        namesAsOf.current[h.id] = asOf;
        flowNames.current[h.id] = Object.fromEntries(flows.map((f) => [f.id, f.name]));
        if (byHost.current[h.id]?.[0]?.monitor === list[0]) (named(), show());
      }
    }
    if (reading.current.has(h.id)) return;
    reading.current.add(h.id);
    try {
      const ids = await ruleStarts(h.id);
      // a night of runs, read as the app opens again, is one notice
      if (ids.length > 1) tell(tr("Quy tắc của monitor trên {host} đã mở {count} lần chạy", { host: h.name, count: ids.length }));
      else if (ids.length === 1)
        tell(tr("Monitor {name} trên {host} tự mở một lần chạy theo quy tắc", { name: list.find((m) => m.id === ids[0])?.name ?? ids[0], host: h.name }));
    } finally {
      reading.current.delete(h.id);
    }
  }, []);

  const load = useCallback(async () => {
    const [remote, connected] = await Promise.all([
      invoke<RemoteHost[]>("remote_hosts").catch(() => [] as RemoteHost[]),
      invoke<string[]>("hosts_connected").catch(() => [] as string[]),
    ]);
    hosts.current = [{ id: LOCAL_HOST, name: tr("Máy này") }, ...remote.map((h) => ({ id: h.id, name: h.name }))];
    setHostList((was) => (JSON.stringify(was) === JSON.stringify(hosts.current) ? was : hosts.current));
    for (const id of Object.keys(byHost.current)) if (!hosts.current.some((h) => h.id === id)) delete byHost.current[id];
    show();
    // a host no longer connected keeps no kill switch to show: its banner goes with it
    const alive = (id: string) => id === LOCAL_HOST || connected.includes(id);
    setAutomatic((m) => (Object.keys(m).every(alive) ? m : Object.fromEntries(Object.entries(m).filter(([id]) => alive(id)))));
    await Promise.all(hosts.current.filter((h) => h.id === LOCAL_HOST || connected.includes(h.id)).map((h) => (void readAutomatic(h.id), one(h))));
  }, [one, readAutomatic]);

  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), POLL_MS);
    window.addEventListener(HOSTS_CHANGED, load);
    return () => (clearInterval(t), window.removeEventListener(HOSTS_CHANGED, load));
  }, [load, epoch]);

  const name = (hostId: string) => hosts.current.find((h) => h.id === hostId)?.name ?? hostId;
  // a put may have renamed a workflow: that host's names are read again at once, for a rule that waits for approval says one
  useEffect(() => {
    const renamed = (e: Event) => {
      const id = (e as CustomEvent<string>).detail;
      puts.current[id] = (puts.current[id] ?? 0) + 1;
      void one({ id, name: name(id) });
    };
    window.addEventListener(WORKFLOWS_CHANGED, renamed);
    return () => window.removeEventListener(WORKFLOWS_CHANGED, renamed);
    // `name` reads a ref: nothing of it changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [one]);
  const again = (hostId: string) => one({ id: hostId, name: name(hostId) });
  return {
    rows,
    /** The hosts a monitor may run on, this machine's first. */
    hosts: hostList,
    hostName: name,
    /** The kill switch of each host that was read, by host id; a host not read yet has none. */
    automatic,
    /** Reads one host's kill switch again (the banner after its own action, and while a stop sweeps). */
    readAutomatic,
    webhookOf,
    setWebhookOf,
    /** Reads one host's list again. */
    again,
    /** Saves a monitor on its host, made or changed, and reads that host's list again. */
    async save(hostId: string, m: HostMonitor) {
      const saved = await invoke<HostMonitor>("host_monitor_save", { ...hostArgs(hostId), monitor: m });
      await again(hostId);
      return saved;
    },
    async remove(hostId: string, id: string) {
      await invoke("host_monitor_delete", { ...hostArgs(hostId), id });
      await again(hostId);
    },
    async run(hostId: string, id: string) {
      await invoke("host_monitor_run", { ...hostArgs(hostId), id });
      setTimeout(() => void again(hostId), 3000);
    },
    /** `approvalHash` is the one of the row as the owner saw it; a refusal (the rule changed) also reads the list again. */
    async approveRule(hostId: string, id: string, approvalHash?: string | null) {
      try {
        await invoke("host_monitor_rule_approve", { ...hostArgs(hostId), id, ...(approvalHash ? { approvalHash } : {}) });
      } finally {
        await again(hostId);
      }
    },
  };
}
export type HostMonitors = ReturnType<typeof useHostMonitors>;
