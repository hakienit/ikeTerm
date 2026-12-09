// Run: node scripts/design.mjs --check
// Fails when the design canvas (docs/design) misses a flow: every flow of a module in DONE (docs/design/manifest.js) is shown by a
// frame or listed in NO_UI with a reason, every frame has its file, and no file is left without a frame (IKE-238).
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import vm from "node:vm";

const root = new URL("../", import.meta.url);
const read = (p) => readFileSync(new URL(p, root), "utf8").replace(/\r\n/g, "\n");
const { DONE, FRAMES, NO_UI } = vm.runInNewContext(`${read("docs/design/manifest.js")}\n({ DONE, FRAMES, NO_UI })`);

/** The ids of the flows of a flow page, read as scripts/frd.mjs reads them. A page `frd/<name>` (FRDs 08–12, which have no flow page) is
 * the FRD itself: its flows are its requirements, the `### FR-…` headings. */
function flowIds(page) {
  if (page.startsWith("frd/")) return [...read(`docs/${page}.md`).matchAll(/^### (FR-[A-Z]+\d+)\./gm)].map((m) => m[1]);
  const html = read(`docs/${page}.html`);
  const a = html.indexOf("const GROUPS = ");
  const b = html.indexOf("\n];", html.indexOf("const FLOWS = ["));
  const { FLOWS } = vm.runInNewContext(`${html.slice(a, b + 3)}\n({ FLOWS })`);
  return FLOWS.map((r) => r[0]);
}

const MODULES = {
  terminal: ["Terminal", "terminal"],
  agents: ["Agents", "agents-view"],
  framework: ["Framework", "framework"],
  "source-control": ["Source Control", "source-control"],
  monitor: ["Monitor", "monitor"],
  browser: ["Browser", "browser"],
  preview: ["Browser", "browser"],
  settings: ["Settings", "settings"],
  host: ["Host", "frd/08-host"],
  runtime: ["Runtime", "frd/09-runtime"],
  remote: ["Remote hosts", "frd/10-remote"],
  extensions: ["Extensions", "frd/11-extensions"],
  api: ["API and phone", "frd/12-api"],
};
const savedFlows = (id) => read(`docs/design/frames/${id}.html`).match(/<meta name="shows" content="([^"]*)">/)?.[1];
const listed = new Set(FRAMES.map((f) => f[0]));
const framesDir = readdirSync(new URL("docs/design/frames/", root))
  .filter((f) => f.endsWith(".html"))
  .map((f) => f.replace(/\.html$/, ""));

// --missing: the flows of every page that no frame shows and no NO_UI row explains, counting the frames saved but not yet in the manifest
if (process.argv.includes("--missing")) {
  for (const [page] of [...new Set(Object.values(MODULES).map((m) => m[1]))].map((p) => [p])) {
    const shown = new Set([
      ...FRAMES.filter((f) => f[3] === page).flatMap((f) => f[4]),
      ...framesDir.filter((id) => !listed.has(id) && MODULES[id.split(".")[0]]?.[1] === page).flatMap((id) => (savedFlows(id) ?? "").split(" ")),
      ...NO_UI.filter((n) => n[0] === page).map((n) => n[1]),
    ]);
    const miss = flowIds(page).filter((id) => !shown.has(id));
    console.log(`${page}: ${flowIds(page).length - miss.length}/${flowIds(page).length} shown or explained; missing ${miss.join(" ") || "none"}`);
  }
  process.exit(0);
}

// --sync: lists in the manifest the frames that were saved but are not in it yet, with the flows they were saved for
if (process.argv.includes("--sync")) {
  const rows = framesDir
    .filter((id) => !listed.has(id))
    .map((id) => {
      const [mod, page] = MODULES[id.split(".")[0]] ?? [];
      const name = id.split(".").slice(1).join(" ").replace(/-/g, " ");
      return `  [${JSON.stringify(id)}, ${JSON.stringify(mod)}, ${JSON.stringify(name[0].toUpperCase() + name.slice(1))}, ${JSON.stringify(page)}, ${JSON.stringify((savedFlows(id) ?? "").split(" ").filter(Boolean))}],`;
    });
  const file = new URL("docs/design/manifest.js", root);
  let text = read("docs/design/manifest.js");
  // a frame saved again for other flows: the manifest row follows the file
  let changed = 0;
  for (const [id, , , , flows] of FRAMES) {
    const saved = (savedFlows(id) ?? "").split(" ").filter(Boolean);
    if (!saved.length || saved.join(" ") === [...flows].sort().join(" ")) continue;
    const row = new RegExp(`(\\[${JSON.stringify(id)}, "[^"]*", "[^"]*", "[^"]*", )\\[[^\\]]*\\]`);
    text = text.replace(row, `$1${JSON.stringify(saved)}`);
    changed++;
  }
  const at = text.indexOf("\n];\nconst NO_UI");
  writeFileSync(file, text.slice(0, at) + "\n" + rows.join("\n") + text.slice(at));
  console.log(`${rows.length} frame(s) added to the manifest, ${changed} row(s) updated to the flows their file was saved for`);
  process.exit(0);
}

const bad = [];
const ids = FRAMES.map((f) => f[0]);
for (const id of ids) if (ids.indexOf(id) !== ids.lastIndexOf(id)) bad.push(`frame ${id} is listed twice`);
const files = new Set(
  readdirSync(new URL("docs/design/frames/", root))
    .filter((f) => f.endsWith(".html"))
    .map((f) => f.replace(/\.html$/, "")),
);
for (const id of ids) if (!files.has(id)) bad.push(`frame ${id} has no file docs/design/frames/${id}.html`);
// the flows a frame was saved for are the flows the manifest lists for it
for (const [id, , , , flows] of FRAMES) {
  if (!files.has(id)) continue;
  const saved = read(`docs/design/frames/${id}.html`).match(/<meta name="shows" content="([^"]*)">/)?.[1];
  if (saved === undefined) bad.push(`frame ${id}: the file was not saved by a capture spec (no flows recorded)`);
  else if (saved !== [...flows].sort().join(" ")) bad.push(`frame ${id}: saved for "${saved}", the manifest says "${[...flows].sort().join(" ")}"`);
}
for (const f of files) if (!ids.includes(f)) bad.push(`docs/design/frames/${f}.html is in no frame of the manifest`);
for (const page of new Set(FRAMES.map((f) => f[3]))) {
  const known = flowIds(page);
  for (const [id, , , p, flows] of FRAMES) for (const fl of flows) if (p === page && !known.includes(fl)) bad.push(`frame ${id}: ${page} has no flow ${fl}`);
}
for (const [page, fl, why] of NO_UI) if (!why.trim()) bad.push(`NO_UI ${page} ${fl} has no reason`);
for (const page of DONE) {
  const shown = new Set([...FRAMES.filter((f) => f[3] === page).flatMap((f) => f[4]), ...NO_UI.filter((n) => n[0] === page).map((n) => n[1])]);
  const missed = flowIds(page).filter((id) => !shown.has(id));
  if (missed.length) bad.push(`${page}: no frame for ${missed.join(", ")}`);
}
// a style sheet is kept only while a frame links it
const linked = new Set([...files].flatMap((id) => [...read(`docs/design/frames/${id}.html`).matchAll(/href="css\/([^"]+)"/g)].map((m) => m[1])));
for (const f of readdirSync(new URL("docs/design/frames/css/", root))) if (!linked.has(f)) bad.push(`docs/design/frames/css/${f} is linked by no frame`);
if (bad.length) {
  console.error(bad.join("\n"));
  process.exit(1);
}
console.log(`design canvas: ${ids.length} frames, ${DONE.length} module(s) complete`);
