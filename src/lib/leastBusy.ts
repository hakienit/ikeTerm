import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { tr } from "@/lib/i18n";
import type { RemoteHost } from "@/lib/remoteHosts";
import { LOCAL_HOST } from "@/lib/workflows";

/** What a host says of itself (IKE-243): its headless runs going, and whether the folder asked is there. */
type HostLoad = { headless: number; cwd?: boolean | null };

/** The host picked, with its runs going; or none, with why each host was left out. */
export type Picked = { id: string; name: string; headless: number } | { id: null; why: string[] };

/**
 * The least busy host that can run in `cwd`: this machine and the remote hosts connected now (one the user disconnected is not connected
 * again), each asked how many headless runs it has going. A host is left out when it does not say (an older host), when the folder is not
 * there, or when `can` says no (it lacks the workflow). Fewest runs wins; on a tie this machine, then the order of the host list.
 */
export async function leastBusy(cwd: string, can: (hostId: string) => boolean): Promise<Picked> {
  const [hosts, connected] = await Promise.all([
    invoke<RemoteHost[]>("remote_hosts").catch(() => [] as RemoteHost[]),
    invoke<string[]>("hosts_connected").catch(() => [] as string[]),
  ]);
  const asked = [{ id: LOCAL_HOST, name: tr("Máy này") }, ...hosts.filter((h) => connected.includes(h.id))];
  const loads = await Promise.all(
    asked.map((h) => invoke<HostLoad | null>("host_load", { ...(h.id === LOCAL_HOST ? {} : { hostId: h.id }), cwd }).catch((e) => String(e))),
  );
  const why: string[] = [];
  let best: { id: string; name: string; headless: number } | null = null;
  asked.forEach((h, i) => {
    const l = loads[i];
    if (typeof l === "string") why.push(tr("{host}: {error}", { host: h.name, error: l }));
    else if (l === null) why.push(tr("{host}: host cũ, chưa cho biết độ bận", { host: h.name }));
    else if (l.cwd === false) why.push(tr("{host}: không có thư mục này", { host: h.name }));
    else if (!can(h.id)) why.push(tr("{host}: không có quy trình này", { host: h.name }));
    // asked in order: a later host wins only with fewer runs
    else if (!best || l.headless < best.headless) best = { id: h.id, name: h.name, headless: l.headless };
  });
  return best ?? { id: null, why };
}

/** The option of a host picker that asks for the least busy host. */
export const LEAST_BUSY = "@least-busy";

/**
 * The least busy host while `on`, asked again when the folder or `key` (the workflow) changes, so the dialog shows that host's warnings
 * before the user starts. `again` asks once more when the user starts: the loads may have changed meanwhile.
 */
export function useLeastBusy(on: boolean, cwd: string, can: (hostId: string) => boolean, key = "") {
  const [picked, setPicked] = useState<Picked | null>(null);
  const canRef = useRef(can);
  canRef.current = can;
  useEffect(() => {
    setPicked(null);
    if (!on || !cwd) return;
    let live = true;
    // a folder being typed is asked once it rests
    const t = setTimeout(() => void leastBusy(cwd, (id) => canRef.current(id)).then((p) => live && setPicked(p)), 300);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [on, cwd, key]);
  return {
    picked,
    again: async () => {
      const p = await leastBusy(cwd, (id) => canRef.current(id));
      setPicked(p);
      return p;
    },
  };
}

/** What the least busy pick found, said under the host picker. */
export function pickedText(p: Picked | null, cwd: string): string {
  if (!cwd) return tr("Chọn thư mục để tìm host rảnh nhất.");
  if (!p) return tr("Đang hỏi các host…");
  if (p.id === null) return tr("Không host nào chạy được: {why}", { why: p.why.join("; ") });
  return tr("Host rảnh nhất: {host}, {n} lần chạy headless đang chạy.", { host: p.name, n: p.headless });
}
