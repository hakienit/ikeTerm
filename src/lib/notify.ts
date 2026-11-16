import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";

/** Tells the user an agent finished. Asks for permission on first use; a refusal is silent. */
export async function notifyDone(body: string) {
  const granted = (await isPermissionGranted()) || (await requestPermission()) === "granted";
  if (granted) sendNotification({ title: "ikeTerm", body });
}

export type NotifyKind = "done" | "waiting";
const notifyKey = (kind: NotifyKind) => `iketerm.notify.${kind}`;

/** Whether this kind of notice is on. A per-machine preference kept in localStorage, like the theme; on unless turned off. */
export function notifyOn(kind: NotifyKind): boolean {
  try {
    return localStorage.getItem(notifyKey(kind)) !== "off";
  } catch {
    return true;
  }
}

export function setNotifyOn(kind: NotifyKind, on: boolean) {
  localStorage.setItem(notifyKey(kind), on ? "on" : "off");
}
