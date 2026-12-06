import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { tr } from "@/lib/i18n";
import { notifyDone, notifyOn } from "@/lib/notify";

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

export type ApiToken = { id: string; name: string; scopes: string[]; createdAt: string; lastUsedAt?: string | null };

const POLL_MS = 10_000;

/**
 * The requests waiting for the user, asked of this machine's host every 10 seconds while it opens the API. A request seen for the first time
 * is told by a notification (the "waiting" one): its token's name, never what it asks. Those already waiting when the app opens are told once,
 * together.
 */
export function useApiRequests(epoch: number) {
  const [on, setOn] = useState(false);
  const [pending, setPending] = useState<ApiRequest[]>([]);
  const seen = useRef<Set<string> | null>(null);
  const load = useCallback(async () => {
    const status = await invoke<{ api?: boolean }>("host_status").catch(() => null);
    if (!status?.api) {
      setOn(false);
      setPending([]);
      return;
    }
    setOn(true);
    const list = await invoke<ApiRequest[]>("api_request_list", { state: "pending" }).catch(() => null);
    if (!list) return;
    setPending(list);
    const first = seen.current === null;
    const known = seen.current ?? new Set<string>();
    const fresh = list.filter((r) => !known.has(r.id));
    for (const r of fresh) known.add(r.id);
    seen.current = known;
    if (fresh.length === 0 || !notifyOn("waiting")) return;
    const body =
      fresh.length > 1 || first
        ? tr("{count} yêu cầu từ API đang chờ bạn duyệt", { count: fresh.length })
        : fresh[0].kind === "run"
          ? tr("{name} xin chạy một quy trình qua API", { name: fresh[0].tokenName })
          : tr("{name} xin tạo một task qua API", { name: fresh[0].tokenName });
    notifyDone(body).catch(console.error);
  }, []);
  useEffect(() => {
    void load();
    const t = setInterval(() => void load(), POLL_MS);
    return () => clearInterval(t);
  }, [load, epoch]);
  return { on, pending, reload: load };
}

export type ApiQueueState = ReturnType<typeof useApiRequests>;
