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
  if (JSON.stringify(cap.windows ?? []) !== '["main"]')
    throw new Error(`${f}: only the main window may hold the app's commands, got ${JSON.stringify(cap.windows)}`);
}
console.log("capabilities ok");
