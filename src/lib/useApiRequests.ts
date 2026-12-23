import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { tr } from "@/lib/i18n";
import { notifyDone, notifyOn } from "@/lib/notify";
import { HOSTS_CHANGED, type RemoteHost } from "@/lib/remoteHosts";
import { LOCAL_HOST } from "@/lib/workflows";

/** A request a script made through the local HTTP API (Phase 7, docs/p7-api-spec.md). A list cuts its texts; `api_request_get` has it whole. */
export type ApiRequest = {
  id: string;
  tokenId: string;
  tokenName: string;
  kind: "task" | "run" | "subtask" | "note";
  body: {
    title?: string;
    prompt?: string;
    workflow?: string;
    task?: string;
    ticket?: string;
    cwd?: string;
    /** A sub-task (P9 C3): the workflow run its parent step is of, and the most it may do (its parent's run). */
    run?: string | null;
    ceiling?: SubtaskCeiling;
    /** A note (P9 C4b): its text and the repo whose runs will read it. */
    text?: string;
    repo?: string;
  };
  state: "pending" | "approved" | "rejected" | "failed";
  result?: string | null;
  reason?: string | null;
  createdAt: string;
  decidedAt?: string | null;
};

/** What a proposed sub-task may do at most: what the run that proposed it had. */
export type SubtaskCeiling = {
  model?: string | null;
  permissionModes?: string[];
  allow?: string[];
  deny?: string[];
  limits?: { maxTurns?: number | null; maxBudgetUsd?: number | null; maxSeconds?: number | null };
};

/** A request of the queue, with the host that keeps it: every decision about it goes to that host. */
export type QueuedRequest = ApiRequest & { hostId: string; hostName: string };

export type ApiToken = { id: string; name: string; scopes: string[]; createdAt: string; lastUsedAt?: string | null };

const POLL_MS = 10_000;
/** A host that has not answered by now is said not to have. Its own calls give up at 20 s; this holds when a call never settles. */
const LATE_MS = 30_000;

/** A proposal a host's own monitor made (IKE-209): filed under `monitor:<id>`, with the monitor's name. */
export const byMonitor = (r: ApiRequest) => r.tokenId.startsWith("monitor:");
const byPhone = (r: ApiRequest) => r.tokenId === "phone-bot" || r.tokenId.startsWith("phone-web:");
/** A sub-task an agent proposed at the end of its run (P9 C3): filed under `agent:<task id>`, with the Task's title. */
export const byAgent = (r: ApiRequest) => r.tokenId.startsWith("agent:");

/** The args of a call about a request: a remote host is named, this machine's is not. */
export const hostArgs = (r: { hostId: string }) => (r.hostId === LOCAL_HOST ? {} : { hostId: r.hostId });

/** What a new request is called in a notification: who asked, never what it asks. */
function told(fresh: QueuedRequest[], first: boolean): string {
  if (fresh.every((r) => !byPhone(r) && !byMonitor(r) && !byAgent(r)) && (fresh.length > 1 || first))
    return tr("{count} yêu cầu từ API đang chờ bạn duyệt", { count: fresh.length });
  if (fresh.length > 1 || first) return tr("{count} đề xuất đang chờ bạn duyệt", { count: fresh.length });
  const r = fresh[0];
  if (byMonitor(r)) return tr("Monitor {name} đề xuất chạy một quy trình", { name: r.tokenName });
  if (byPhone(r)) return tr("Điện thoại đề xuất một việc");
  if (byAgent(r))
    return r.kind === "note"
      ? tr("Agent của task {name} đề xuất một ghi chú", { name: r.tokenName })
      : tr("Agent của task {name} đề xuất một task con", { name: r.tokenName });
  return r.kind === "run" ? tr("{name} xin chạy một quy trình qua API", { name: r.tokenName }) : tr("{name} xin tạo một task qua API", { name: r.tokenName });
}

/**
 * The proposals waiting for the user on every host, asked every 10 seconds: an API token's, a phone's, a host monitor's. This machine's host
 * is always asked; a remote one only while it is connected, so the poll never connects one the user disconnected. Each host's answer is
 * taken as it comes, so a slow one holds no other back, and a host that does not answer keeps what it had: a lost connection neither empties
 * the queue nor tells anything again. A request seen for the first time is told by a notification (the "waiting" one); those a host has
 * when it is first asked are told once, together.
 */
export function useApiRequests(epoch: number) {
  const [pending, setPending] = useState<QueuedRequest[]>([]);
  /** The last read of each host asked: null when it was read, else why not. A host with no entry has not answered yet. */
  const [reads, setReads] = useState<Record<string, string | null>>({});
  const note = useCallback((id: string, error: string | null) => setReads((r) => (r[id] === error ? r : { ...r, [id]: error })), []);
  const seen = useRef(new Set<string>());
  const hostsSeen = useRef(new Set<string>());
  const byHost = useRef<Record<string, QueuedRequest[]>>({});
  const order = useRef<string[]>([LOCAL_HOST]);
  /** The hosts whose poll is still out: one read of a host at a time. */
  const busy = useRef(new Set<string>());

  const one = useCallback(
    async (h: { id: string; name: string }) => {
      let list: ApiRequest[];
      const late = setTimeout(() => note(h.id, tr("host chưa trả lời")), LATE_MS);
      try {
        list = await invoke<ApiRequest[]>("api_request_list", { ...hostArgs({ hostId: h.id }), state: "pending" });
      } catch (e) {
        return note(h.id, String(e));
      } finally {
        clearTimeout(late);
      }
      note(h.id, null);
      byHost.current[h.id] = list.map((r) => ({ ...r, hostId: h.id, hostName: h.name }));
      setPending(order.current.flatMap((id) => byHost.current[id] ?? []));
      const first = !hostsSeen.current.has(h.id);
      hostsSeen.current.add(h.id);
      const fresh = byHost.current[h.id].filter((r) => !seen.current.has(`${r.hostId}|${r.id}`));
      for (const r of fresh) seen.current.add(`${r.hostId}|${r.id}`);
      if (fresh.length && notifyOn("waiting")) notifyDone(told(fresh, first)).catch(console.error);
    },
    [note],
  );

  const load = useCallback(async () => {
    const [hosts, connected] = await Promise.all([
      invoke<RemoteHost[]>("remote_hosts").catch(() => [] as RemoteHost[]),
      invoke<string[]>("hosts_connected").catch(() => [] as string[]),
    ]);
    order.current = [LOCAL_HOST, ...hosts.map((h) => h.id)];
    // a host taken off the list takes its requests with it
    for (const id of Object.keys(byHost.current)) if (!order.current.includes(id)) delete byHost.current[id];
    setPending(order.current.flatMap((id) => byHost.current[id] ?? []));
    const asked = [{ id: LOCAL_HOST, name: tr("Máy này") }, ...hosts.filter((h) => connected.includes(h.id))];
    // a host that is not asked now has no answer: when it is back it is "not read yet" again
    setReads((r) =>
      Object.keys(r).every((id) => asked.some((h) => h.id === id)) ? r : Object.fromEntries(Object.entries(r).filter(([id]) => asked.some((h) => h.id === id))),
    );
    // not awaited: a host that does not answer is asked again only when its read ends, and holds no other back
    for (const h of asked) {
      if (busy.current.has(h.id)) continue;
      busy.current.add(h.id);
      void one(h).finally(() => busy.current.delete(h.id));
    }
  }, [one]);

  /** After a decision: that host again, now. */
  const reload = useCallback((hostId: string = LOCAL_HOST) => one({ id: hostId, name: byHost.current[hostId]?.[0]?.hostName ?? tr("Máy này") }), [one]);
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), POLL_MS);
    window.addEventListener(HOSTS_CHANGED, load);
    return () => (clearInterval(t), window.removeEventListener(HOSTS_CHANGED, load));
  }, [load, epoch]);
  return { pending, reads, reload };
}

export type ApiQueueState = ReturnType<typeof useApiRequests>;
