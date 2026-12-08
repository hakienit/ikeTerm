// Run: node scripts/design.mjs --check
// Fails when the design canvas (docs/design) misses a flow: every flow of a module in DONE (docs/design/manifest.js) is shown by a
// frame or listed in NO_UI with a reason, every frame has its file, and no file is left without a frame (IKE-238).
import { readdirSync, readFileSync } from "node:fs";
import vm from "node:vm";

const root = new URL("../", import.meta.url);
const read = (p) => readFileSync(new URL(p, root), "utf8").replace(/\r\n/g, "\n");
const { DONE, FRAMES, NO_UI } = vm.runInNewContext(`${read("docs/design/manifest.js")}\n({ DONE, FRAMES, NO_UI })`);

/** The ids of the flows of a flow page, read as scripts/frd.mjs reads them. */
function flowIds(page) {
  const html = read(`docs/${page}.html`);
  const a = html.indexOf("const GROUPS = ");
  const b = html.indexOf("\n];", html.indexOf("const FLOWS = ["));
  const { FLOWS } = vm.runInNewContext(`${html.slice(a, b + 3)}\n({ FLOWS })`);
  return FLOWS.map((r) => r[0]);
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
