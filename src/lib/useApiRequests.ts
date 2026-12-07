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
  kind: "task" | "run";
  body: { title?: string; prompt?: string; workflow?: string; task?: string; ticket?: string; cwd?: string };
  state: "pending" | "approved" | "rejected" | "failed";
  result?: string | null;
  reason?: string | null;
  createdAt: string;
  decidedAt?: string | null;
};

/** A request of the queue, with the host that keeps it: every decision about it goes to that host. */
export type QueuedRequest = ApiRequest & { hostId: string; hostName: string };

export type ApiToken = { id: string; name: string; scopes: string[]; createdAt: string; lastUsedAt?: string | null };

const POLL_MS = 10_000;

/** A proposal a host's own monitor made (IKE-209): filed under `monitor:<id>`, with the monitor's name. */
export const byMonitor = (r: ApiRequest) => r.tokenId.startsWith("monitor:");
const byPhone = (r: ApiRequest) => r.tokenId === "phone-bot" || r.tokenId.startsWith("phone-web:");

/** The args of a call about a request: a remote host is named, this machine's is not. */
export const hostArgs = (r: { hostId: string }) => (r.hostId === LOCAL_HOST ? {} : { hostId: r.hostId });

/** What a new request is called in a notification: who asked, never what it asks. */
function told(fresh: QueuedRequest[], first: boolean): string {
  if (fresh.every((r) => !byPhone(r) && !byMonitor(r)) && (fresh.length > 1 || first))
    return tr("{count} yêu cầu từ API đang chờ bạn duyệt", { count: fresh.length });
  if (fresh.length > 1 || first) return tr("{count} đề xuất đang chờ bạn duyệt", { count: fresh.length });
  const r = fresh[0];
  if (byMonitor(r)) return tr("Monitor {name} đề xuất chạy một quy trình", { name: r.tokenName });
  if (byPhone(r)) return tr("Điện thoại đề xuất một việc");
  return r.kind === "run" ? tr("{name} xin chạy một quy trình qua API", { name: r.tokenName }) : tr("{name} xin tạo một task qua API", { name: r.tokenName });
}

/**
 * The proposals waiting for the user on every host, asked every 10 seconds: an API token's, a phone's, a host monitor's. A host that does
 * not answer keeps what it had, so a lost connection neither empties the queue nor tells anything again. A request seen for the first time
 * is told by a notification (the "waiting" one); those already waiting when the app opens are told once, together.
 */
export function useApiRequests(epoch: number) {
  const [pending, setPending] = useState<QueuedRequest[]>([]);
  const seen = useRef<Set<string> | null>(null);
  const byHost = useRef<Record<string, QueuedRequest[]>>({});
  const load = useCallback(async () => {
    const hosts = await invoke<RemoteHost[]>("remote_hosts").catch(() => [] as RemoteHost[]);
    const all = [{ id: LOCAL_HOST, name: tr("Máy này") }, ...hosts];
    const lists = await Promise.all(
      all.map((h) =>
        invoke<ApiRequest[]>("api_request_list", { ...hostArgs({ hostId: h.id }), state: "pending" }).then(
          (l) => l.map((r) => ({ ...r, hostId: h.id, hostName: h.name })),
          () => null,
        ),
      ),
    );
    const next: Record<string, QueuedRequest[]> = {};
    all.forEach((h, i) => (next[h.id] = lists[i] ?? byHost.current[h.id] ?? []));
    byHost.current = next;
    const list = Object.values(next).flat();
    setPending(list);
    const first = seen.current === null;
    const known = seen.current ?? new Set<string>();
    const fresh = list.filter((r) => !known.has(`${r.hostId}|${r.id}`));
    for (const r of fresh) known.add(`${r.hostId}|${r.id}`);
    seen.current = known;
    if (fresh.length === 0 || !notifyOn("waiting")) return;
    notifyDone(told(fresh, first)).catch(console.error);
  }, []);
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), POLL_MS);
    window.addEventListener(HOSTS_CHANGED, load);
    return () => (clearInterval(t), window.removeEventListener(HOSTS_CHANGED, load));
  }, [load, epoch]);
  return { pending, reload: load };
}

export type ApiQueueState = ReturnType<typeof useApiRequests>;
