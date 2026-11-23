// Draws the OpenStreetMap data of central Da Nang (master plan H5) as one SVG overview, to judge the open world's extent
// before building it: water, coast and beaches, parks and hills' woods, roads by class, buildings, named bridges and
// the sights. Data © OpenStreetMap contributors (ODbL).
// Fetch the JSON with Overpass ("out geom") first, then run from the repo root:
//   node docs/ui-sandbox/2026-11-23-danang-osm-preview.mjs <osm.json> <out.svg>
import fs from "node:fs";

const [src, out] = process.argv.slice(2);
const els = JSON.parse(fs.readFileSync(src, "utf8")).elements;
const LAT0 = 16.065,
  LON0 = 108.2525,
  KX = 111320 * Math.cos((LAT0 * Math.PI) / 180),
  KY = 110540;
// the area drawn: BBOX="south,west,north,east" and SCALE (pixels per metre) in the environment, the whole fetch by default
const [SO, WE, NO, EA] = (process.env.BBOX ?? "15.995,108.175,16.135,108.330").split(",").map(Number);
const S = +(process.env.SCALE ?? 0.1);
const W = Math.round((EA - WE) * KX * S),
  H = Math.round((NO - SO) * KY * S);
const px = (lon) => ((lon - WE) * KX * S).toFixed(1),
  py = (lat) => ((NO - lat) * KY * S).toFixed(1);
const path = (g, close) => "M" + g.map((p) => px(p.lon) + " " + py(p.lat)).join("L") + (close ? "Z" : "");
const layers = { water: [], coast: [], beach: [], green: [], wood: [], road: [], bldg: [], bridge: [], label: [] };
const ROAD = { motorway: 4, trunk: 3.4, primary: 2.8, secondary: 2.2, tertiary: 1.6, residential: 0.9, unclassified: 0.9, living_street: 0.7, pedestrian: 0.7 };
const named = new Map();
/** Joins open ways into chains by their shared end nodes (a relation's members, the coastline's many ways). */
function stitch(parts) {
  const key = (p) => p.lat.toFixed(7) + "," + p.lon.toFixed(7);
  const left = parts.map((g) => [...g]),
    out = [];
  while (left.length) {
    let cur = left.shift();
    for (let grew = true; grew; ) {
      grew = false;
      for (let i = 0; i < left.length; i++) {
        const g = left[i];
        if (key(g[0]) === key(cur.at(-1))) cur = cur.concat(g.slice(1));
        else if (key(g.at(-1)) === key(cur[0])) cur = g.concat(cur.slice(1));
        else if (key(g.at(-1)) === key(cur.at(-1))) cur = cur.concat([...g].reverse().slice(1));
        else if (key(g[0]) === key(cur[0])) cur = [...g].reverse().concat(cur.slice(1));
        else continue;
        left.splice(i, 1);
        grew = true;
        break;
      }
    }
    out.push(cur);
  }
  return out;
}
const coastParts = [];
for (const e of els) {
  const t = e.tags ?? {};
  if (e.type === "node") {
    if (t.name && (t.tourism || t.natural === "peak")) named.set(t.name, [e.lon, e.lat, t.natural === "peak" ? "peak" : "sight"]);
    continue;
  }
  const geoms =
    e.type === "relation" ? stitch((e.members ?? []).filter((m) => m.geometry && m.role !== "inner").map((m) => m.geometry)) : e.geometry ? [e.geometry] : [];
  for (const g of geoms) {
    if (g.length < 2) continue;
    const closed = g[0].lat === g.at(-1).lat && g[0].lon === g.at(-1).lon;
    if (t.natural === "water" || t.waterway === "riverbank") layers.water.push(path(g, true));
    else if (t.waterway) layers.water.push(`<path d="${path(g)}" stroke="#7fb3d8" stroke-width="3" fill="none"/>`);
    else if (t.natural === "coastline") coastParts.push(g);
    else if (t.natural === "beach") layers.beach.push(path(g, true));
    else if (t.leisure) layers.green.push(path(g, true));
    else if (t.natural === "wood" || t.natural === "scrub") layers.wood.push(path(g, true));
    else if (t.building && closed) layers.bldg.push(path(g, true));
    else if (t.highway) {
      if (t.bridge === "yes" && t.name) layers.bridge.push(`<path d="${path(g)}" stroke="#e5484d" stroke-width="5" fill="none" stroke-linecap="round"/>`);
      else layers.road.push(`<path d="${path(g)}" stroke-width="${ROAD[t.highway] ?? 0.8}"/>`);
    }
    if (t.bridge === "yes" && t.name && !named.has(t.name)) named.set(t.name, [g[(g.length / 2) | 0].lon, g[(g.length / 2) | 0].lat, "bridge"]);
    if ((t.tourism === "attraction" || t.tourism === "museum") && t.name && !named.has(t.name)) named.set(t.name, [g[0].lon, g[0].lat, "sight"]);
  }
}
const coast = stitch(coastParts);
for (const c of coast) layers.coast.push(path(c));
for (const [name, [lon, lat, kind]] of named) {
  const c = kind === "bridge" ? "#e5484d" : kind === "peak" ? "#4a6b3a" : "#6d28d9";
  layers.label.push(`<circle cx="${px(lon)}" cy="${py(lat)}" r="5" fill="${c}" stroke="#fff" stroke-width="2"/><text x="${+px(lon) + 8}" y="${+py(lat) + 4}" fill="${c}">${name.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</text>`);
}
const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" font-family="system-ui, sans-serif" font-size="13" font-weight="600">
<rect width="${W}" height="${H}" fill="#f1ede4"/>
<g fill="#d7ead0">${layers.green.map((d) => `<path d="${d}"/>`).join("")}</g>
<g fill="#b9d3a8">${layers.wood.map((d) => `<path d="${d}"/>`).join("")}</g>
<g fill="#f3e2b3">${layers.beach.map((d) => `<path d="${d}"/>`).join("")}</g>
<g fill="#a9cde8">${layers.water.filter((d) => !d.startsWith("<")).map((d) => `<path d="${d}"/>`).join("")}</g>
${layers.water.filter((d) => d.startsWith("<")).join("")}
<g stroke="#5f9ccc" stroke-width="4" fill="none">${layers.coast.map((d) => `<path d="${d}"/>`).join("")}</g>
<g fill="#8c8a86">${layers.bldg.map((d) => `<path d="${d}"/>`).join("")}</g>
<g stroke="#ffffff" fill="none" stroke-linecap="round" stroke-linejoin="round">${layers.road.join("")}</g>
${layers.bridge.join("")}
<g paint-order="stroke" stroke="#fff" stroke-width="3">${layers.label.join("")}</g>
${(() => {
  // MARK="south,west,north,east": the area chosen, outlined on the overview
  if (!process.env.MARK) return "";
  const [s2, w2, n2, e2] = process.env.MARK.split(",").map(Number);
  return `<rect x="${px(w2)}" y="${py(n2)}" width="${px(e2) - px(w2)}" height="${py(s2) - py(n2)}" fill="#6d6cf0" fill-opacity=".12" stroke="#6d6cf0" stroke-width="5"/>`;
})()}
<text x="12" y="${H - 12}" fill="#555" font-weight="400">© OpenStreetMap contributors · 1 px = ${(1 / S).toFixed(1)} m</text>
</svg>`;
fs.writeFileSync(out, svg);
console.log(W, "x", H, "px;", layers.bldg.length, "buildings,", layers.road.length, "roads,", named.size, "names");
