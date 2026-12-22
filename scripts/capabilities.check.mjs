// Run: node scripts/capabilities.check.mjs
// The embedded browser shows any web page inside the main window. Tauri gives a page its commands only when a capability
// lists it: with no `remote` entry anywhere, a remote page gets none. This keeps it that way.
import { readdirSync, readFileSync } from "node:fs";

const dir = new URL("../src-tauri/capabilities/", import.meta.url);
const files = readdirSync(dir).filter((f) => f.endsWith(".json"));
if (files.length === 0) throw new Error("no capability files found");
for (const f of files) {
  const cap = JSON.parse(readFileSync(new URL(f, dir), "utf8"));
  if (cap.remote !== undefined) throw new Error(`${f}: a remote entry lets web pages in the browser call the app's commands`);
  // `windows` would also match the browser tabs: they are webviews inside the main window (IKE-345)
  if (cap.windows !== undefined || JSON.stringify(cap.webviews) !== '["main"]')
    throw new Error(`${f}: only the main webview may hold the app's commands, got ${JSON.stringify({ windows: cap.windows, webviews: cap.webviews })}`);
}
// On Windows no navigation rule sees a frame, so only this header keeps a page in a browser tab from framing the app (IKE-345).
const csp = JSON.parse(readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url), "utf8")).app.security.csp;
if (!/(^|;)\s*frame-ancestors 'self'\s*(;|$)/.test(csp)) throw new Error("tauri.conf.json: the CSP must say frame-ancestors 'self'");
console.log("capabilities ok");
