import { isPermissionGranted, requestPermission, sendNotification } from "@tauri-apps/plugin-notification";

/** Tells the user an agent finished. Asks for permission on first use; a refusal is silent. */
export async function notifyDone(body: string) {
  const granted = (await isPermissionGranted()) || (await requestPermission()) === "granted";
  if (granted) sendNotification({ title: "ikeTerm", body });
}
