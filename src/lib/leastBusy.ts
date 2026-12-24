import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { tr } from "@/lib/i18n";
import { fillPlaces, leastOf } from "@/lib/places";
import type { RemoteHost } from "@/lib/remoteHosts";
import { LOCAL_HOST } from "@/lib/workflows";

/** What a host says of itself (IKE-243): its headless runs going, and whether the folder asked is there. */
type HostLoad = { headless: number; cwd?: boolean | null };

/** The host picked, with its runs going; or none, with why each host was left out. */
export type Picked = { id: string; name: string; headless: number } | { id: null; why: string[] };

/**
 * The least busy host that can run in `cwd`: this machine and the remote hosts connected now (one the user disconnected is not connected
 * again), each asked how many headless runs it has going. A host is left out when it does not say (an older host), when the folder is not
 * there, or when `can` says no (it lacks the workflow). A free place counts before the fewest runs (`leastOf`); on a tie this machine, then the
 * order of the host list. A host whose limit of runs cannot be read is taken by its load.
 */
export async function leastBusy(cwd: string, can: (hostId: string) => boolean): Promise<Picked> {
  const [hosts, connected] = await Promise.all([
    invoke<RemoteHost[]>("remote_hosts").catch(() => [] as RemoteHost[]),
    invoke<string[]>("hosts_connected").catch(() => [] as string[]),
  ]);
  const asked = [{ id: LOCAL_HOST, name: tr("Máy này") }, ...hosts.filter((h) => connected.includes(h.id))];
  const at = (id: string) => (id === LOCAL_HOST ? {} : { hostId: id });
  const loads = await Promise.all(asked.map((h) => invoke<HostLoad | null>("host_load", { ...at(h.id), cwd }).catch((e) => String(e))));
  const why: string[] = [];
  const able: { id: string; name: string; headless: number }[] = [];
  asked.forEach((h, i) => {
    const l = loads[i];
    if (typeof l === "string") why.push(tr("{host}: {error}", { host: h.name, error: l }));
    else if (l === null) why.push(tr("{host}: host cũ, chưa cho biết độ bận", { host: h.name }));
    else if (l.cwd === false) why.push(tr("{host}: không có thư mục này", { host: h.name }));
    else if (!can(h.id)) why.push(tr("{host}: không có quy trình này", { host: h.name }));
    else able.push({ id: h.id, name: h.name, headless: l.headless });
  });
  // asked for the limit only after it answered and can run. As `host_load`, the read is given 5 s; a host silent by then counts as free
  const places = await Promise.all(
    able.map((h) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<null>((done) => (timer = setTimeout(done, 5000, null)));
      const read = invoke<unknown>("host_place_list", at(h.id)).then(fillPlaces, () => null);
      return Promise.race([read, late]).finally(() => clearTimeout(timer));
    }),
  );
  const best = leastOf(able.map((h, i) => ({ ...h, places: places[i] })));
  return best ? { id: best.id, name: best.name, headless: best.headless } : { id: null, why };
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
