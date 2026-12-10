import { useSyncExternalStore } from "react";
import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { confirmDialog } from "@/components/ConfirmHost";
import { IS_DEV_APP } from "@/lib/dev";
import { tr } from "@/lib/i18n";
import { onDownload, type UpdateState } from "@/lib/update";

const RECHECK_MS = 6 * 60 * 60 * 1000;

/** How the last check the user asked for went. A check the app made by itself that finds nothing stays silent. */
type Look = "idle" | "checking" | "current" | "failed";
export type UpdaterSnap = { state: UpdateState; look: Look; lookError: string | null; hidden: boolean };

let snap: UpdaterSnap = { state: { phase: "none" }, look: "idle", lookError: null, hidden: false };
let pending: Update | null = null;
let busy = 0;
let fake: ReturnType<typeof setInterval> | null = null;
const listeners = new Set<() => void>();

function set(p: Partial<UpdaterSnap>) {
  snap = { ...snap, ...p };
  listeners.forEach((l) => l());
}

async function look(asked: boolean) {
  if (IS_DEV_APP || snap.state.phase === "downloading" || snap.state.phase === "installing") return;
  if (asked) set({ look: "checking", lookError: null });
  try {
    const u = await check();
    if (u) {
      pending = u;
      // a check is the time to show the card again after "Later"
      set({ state: { phase: "found", version: u.version, current: u.currentVersion }, look: "idle", hidden: false });
    } else {
      set({ state: snap.state.phase === "found" ? { phase: "none" } : snap.state, look: asked ? "current" : "idle" });
    }
  } catch (e) {
    if (asked) set({ look: "failed", lookError: String(e) });
    else set({ look: "idle" });
  }
}

/** Checks now, because the user asked. */
export const checkNow = () => look(true);

/** Checks when the app starts and every 6 hours. Returns the stop. */
export function startUpdater() {
  void look(false);
  const timer = setInterval(() => void look(false), RECHECK_MS);
  return () => clearInterval(timer);
}

/** The number of running agents: an update restarts the app and stops them. */
export function setBusy(n: number) {
  busy = n;
}

/** Hides the card until the next check. */
export function later() {
  set({ hidden: true });
}

/** Downloads, installs and restarts. In the Dev app, which has no release, the same states run on made-up numbers. */
export async function install() {
  const s = snap.state;
  if (s.phase !== "found" && s.phase !== "error") return;
  if (busy > 0) {
    const ok = await confirmDialog(
      tr("{count} agent đang chạy. Cập nhật sẽ khởi động lại app và dừng agent. Phiên Claude được khôi phục khi mở lại.", { count: busy }),
      { title: tr("Cập nhật ikeTerm"), kind: "warning" },
    );
    if (!ok) return;
  }
  const u = pending;
  if (!u) return simulate("downloading");
  set({ state: { phase: "downloading", version: s.version, current: s.current, done: 0, total: null }, hidden: false });
  try {
    await u.downloadAndInstall((e) => set({ state: onDownload(snap.state, e) }));
    set({ state: { phase: "installing", version: s.version, current: s.current } });
    await relaunch();
  } catch (e) {
    set({ state: { phase: "error", version: s.version, current: s.current, error: String(e) }, hidden: false });
  }
}

/** Dev only (Settings › About): shows a state of the card and the row without a release. */
export function simulate(kind: UpdateState["phase"]) {
  if (fake) clearInterval(fake);
  fake = null;
  pending = null;
  const base = { version: "9.9.9", current: "0.0.0" };
  const total = 66 * 1024 * 1024;
  if (kind === "downloading") {
    set({ state: { phase: "downloading", ...base, done: 0, total }, hidden: false });
    fake = setInterval(() => {
      const s = snap.state;
      if (s.phase !== "downloading") return;
      const done = Math.min(total, s.done + 3 * 1024 * 1024);
      set({ state: done >= total ? { phase: "installing", ...base } : { ...s, done } });
      if (done >= total && fake) clearInterval(fake);
    }, 300);
    return;
  }
  set({
    state: kind === "none" ? { phase: "none" } : kind === "error" ? { phase: "error", ...base, error: tr("mất kết nối") } : { phase: kind, ...base },
    hidden: false,
  });
}

export function useUpdater(): UpdaterSnap {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => snap,
  );
}
