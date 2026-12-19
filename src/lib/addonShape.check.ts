// Run: node --experimental-strip-types src/lib/addonShape.check.ts
// ikeTerm reads the image addon's private picture table (`addonStore` in termImages.ts, a narrow exception to the public
// API, see its comment). This check fails when the pinned version or any private name that accessor depends on changes,
// so a package upgrade cannot silently break it. When it fails: read the addon's ImageStorage again, update `addonStore`
// and the literals below together, and re-run the e2e of the picture budget.
// @ts-expect-error The project has no @types/node. Node runs this file.
import { readFileSync } from "node:fs";

const root = new URL("../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");
const fail = (message: string) => {
  throw new Error(`addonShape: ${message}`);
};

const own = JSON.parse(read("package.json")) as { dependencies?: Record<string, string> };
if (own.dependencies?.["@xterm/addon-image"] !== "0.9.0")
  fail(`package.json must list "@xterm/addon-image": "0.9.0" exactly, not ${own.dependencies?.["@xterm/addon-image"]}`);

const pkg = JSON.parse(read("node_modules/@xterm/addon-image/package.json")) as { version?: string; module?: string };
if (pkg.version !== "0.9.0") fail(`the installed addon is ${pkg.version}, not 0.9.0`);
if (pkg.module !== "lib/addon-image.mjs") fail(`the addon's module entry is ${pkg.module}, not lib/addon-image.mjs`);

// The names `addonStore` reads (`_storage`, `_images`, `_lastId`) and the order the page relies on: a picture's id is
// `_lastId + 1` when the veto passes it, and `_images` holds it once the addon has stored it.
const source = read("node_modules/@xterm/addon-image/lib/addon-image.mjs");
for (const literal of [
  "this._images=new Map;this._lastId=0",
  "=++this._lastId",
  "this._images.set(",
  "this._storage=new ",
  "get storageUsage(){return this._storage?this._storage.getUsage():-1}",
  // where the addon stores a picture: `live`, `size` and `bitmap` read `orig` of this record
  "{orig:e,origCellSize:t,actual:e,actualCellSize:{...t}",
]) {
  if (!source.includes(literal)) fail(`lib/addon-image.mjs no longer contains: ${literal}`);
}

// `_lastId` is written once (init) and read once (`++`): a third use is a change in how ids are handed out.
const lastIds = source.split("_lastId").length - 1;
if (lastIds !== 2) fail(`_lastId occurs ${lastIds} times in lib/addon-image.mjs, not 2`);

console.log("addonShape.check: ok");
