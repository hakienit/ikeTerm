// Packs OpenStreetMap data of central Da Nang into the Office's open world (master plan H5): the play area round the Hàn
// river's bridges, both banks, as 250 m tiles in public/office/city/danang/, read by src/office/world/city.js.
// Data © OpenStreetMap contributors (ODbL). Fetch the area with Overpass ("out geom": buildings, every highway, water,
// riverbanks, parks, landmarks), then run from the repo root:
//   node docs/ui-sandbox/2026-11-23-danang-city-pack.mjs <osm.json> [outDir]
// The query is docs/ui-sandbox/2026-11-24-danang-osm.overpassql; the answer it gave on 2026-11-24 is kept gzipped in
// docs/ui-sandbox/assets/2026-11-24-danang-osm.json.gz (gunzip it to a file and pass that).
// What OSM says and the pack keeps (2026-11-24): a building's kind (`k`: hotel, church, pagoda, school, hospital,
// university, public, commercial, roof, stadium, museum, canopy) and name (`n`); a road's lanes (`ln`) and one-way (`ow`); and per tile
// the traffic signals (`s`), bus stops (`bs`, with their names), pedestrian crossings (`cr`), mapped trees (`tr`) and
// the named places (`l`: cafés, hotels, banks, shops...); the piers out over the water (`pi`: the Love Bridge, the
// half-moon pier) and the paved squares and riverside walks mapped as areas (`pz`), each with its outline.
// Coordinates are metres: x east, z north, origin at the play area's centre. Buildings without a height get one from
// their size (shophouses 3–6 floors, blocks 5–10, big ones 6–16; taller by the river); where OSM maps no building,
// shophouses face every street and mid-rise blocks fill the blocks' insides (`gen`), as central Da Nang is built up.
import fs from "node:fs";

const [src, out = "public/office/city/danang"] = process.argv.slice(2);
const BB = { s: 16.046, w: 108.214, n: 16.077, e: 108.241 };
const O = { lat: (BB.s + BB.n) / 2, lon: (BB.w + BB.e) / 2 };
const KX = 111320 * Math.cos((O.lat * Math.PI) / 180),
  KZ = 110540;
const P = (p) => [Math.round((p.lon - O.lon) * KX * 10) / 10, Math.round((p.lat - O.lat) * KZ * 10) / 10];
const HX = ((BB.e - BB.w) * KX) / 2,
  HZ = ((BB.n - BB.s) * KZ) / 2;
const inArea = ([x, z], m = 0) => Math.abs(x) <= HX + m && Math.abs(z) <= HZ + m;
// a seeded random, so a run gives the same city every time
let rs = 20261123;
const rnd = () => {
  rs |= 0;
  rs = (rs + 0x6d2b79f5) | 0;
  let t = Math.imul(rs ^ (rs >>> 15), 1 | rs);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const els = JSON.parse(fs.readFileSync(src, "utf8")).elements;

const area = (pts) => {
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i],
      b = pts[(i + 1) % pts.length];
    s += a[0] * b[1] - b[0] * a[1];
  }
  return s / 2;
};
const centroid = (pts) => pts.reduce((c, p) => [c[0] + p[0] / pts.length, c[1] + p[1] / pts.length], [0, 0]);
const closed = (g) => g.length > 3 && g[0].lat === g.at(-1).lat && g[0].lon === g.at(-1).lon;
const ring = (g) => g.slice(0, -1).map(P);
/** Joins open ways end to end into closed rings (a multipolygon's members). */
function stitch(parts) {
  const left = parts.map((g) => g.map(P)),
    rings = [];
  const same = (a, b) => Math.abs(a[0] - b[0]) < 0.6 && Math.abs(a[1] - b[1]) < 0.6;
  while (left.length) {
    let cur = left.shift();
    for (let grew = true; grew && !(cur.length > 3 && same(cur[0], cur.at(-1))); ) {
      grew = false;
      for (let i = 0; i < left.length; i++) {
        const g = left[i];
        if (same(g[0], cur.at(-1))) cur = cur.concat(g.slice(1));
        else if (same(g.at(-1), cur.at(-1))) cur = cur.concat([...g].reverse().slice(1));
        else if (same(g.at(-1), cur[0])) cur = g.concat(cur.slice(1));
        else if (same(g[0], cur[0])) cur = [...g].reverse().concat(cur.slice(1));
        else continue;
        left.splice(i, 1);
        grew = true;
        break;
      }
    }
    if (cur.length > 3 && same(cur[0], cur.at(-1))) rings.push(cur.slice(0, -1));
  }
  return rings;
}

const buildings = [],
  roads = [],
  water = [],
  green = [],
  marks = [],
  compounds = [],
  signals = [],
  stops = [],
  crossings = [],
  trees = [],
  piers = [],
  plazas = [],
  museums = [];
/** A building's kind from its own tags, or undefined for the ordinary ones. */
const kindOf = (t) => {
  const b = t.building;
  if (t.amenity === "place_of_worship" || b === "church" || b === "temple" || b === "cathedral" || b === "chapel")
    return t.religion === "christian" || b === "church" || b === "cathedral" || b === "chapel" ? "church" : "pagoda";
  if (t.tourism === "hotel" || b === "hotel") return "hotel";
  if (t.amenity === "hospital" || b === "hospital" || t.amenity === "clinic") return "hospital";
  if (b === "university" || t.amenity === "university" || t.amenity === "college") return "university";
  if (b === "school" || t.amenity === "school" || t.amenity === "kindergarten" || b === "kindergarten") return "school";
  if (b === "government" || b === "public" || b === "civic" || t.office === "government" || t.amenity === "townhall" || t.tourism === "museum" || t.amenity === "police") return "public";
  if (b === "commercial" || b === "retail" || b === "office" || t.shop === "mall" || t.shop === "supermarket" || t.amenity === "marketplace") return "commercial";
  if (b === "roof") return t.tourism === "attraction" ? "canopy" : "roof"; // (APEC park's kite canopy is the one roof that is a sight)
  if (b === "stadium" || b === "grandstand") return "stadium";
};
const W = { trunk: 16, primary: 14, secondary: 11, tertiary: 9, trunk_link: 7, primary_link: 7, secondary_link: 7, tertiary_link: 7, residential: 6, unclassified: 6, living_street: 5, service: 4, pedestrian: 5, footway: 2.5 };
let riverRings = [];
for (const e of els) {
  const t = e.tags ?? {};
  if (e.type === "node") {
    const p = P(e);
    if (!inArea(p)) continue;
    if (t.name && (t.tourism || t.amenity || t.shop)) marks.push({ name: t.name, x: p[0], z: p[1], kind: t.tourism ?? t.amenity ?? t.shop });
    else if (t.amenity === "ferry_terminal") marks.push({ name: "Bến tàu du lịch sông Hàn", x: p[0], z: p[1], kind: "ferry_terminal" }); // (OSM has only its English name)
    if (t.highway === "traffic_signals") signals.push(p);
    else if (t.highway === "bus_stop") stops.push([...p, ...(t.name ? [t.name] : [])]);
    else if (t.highway === "crossing") crossings.push(p);
    else if (t.natural === "tree") trees.push(p);
    continue;
  }
  const outer =
    e.type === "relation"
      ? stitch((e.members ?? []).filter((m) => m.geometry && m.role !== "inner").map((m) => m.geometry))
      : e.geometry && closed(e.geometry)
        ? [ring(e.geometry)]
        : [];
  if (t.building && e.type !== "relation" ? outer.length : t.building) {
    for (const pts of outer) {
      const c = centroid(pts);
      if (pts.length < 3 || !inArea(c)) continue;
      buildings.push({ id: e.id, pts, h: t.height ? parseFloat(t.height) : t["building:levels"] ? parseFloat(t["building:levels"]) * 3.4 : null, k: kindOf(t), n: t.name });
    }
  } else if (t.tourism === "museum" && t.name && outer.length) {
    // a museum OSM maps as its grounds only (the Cham museum, the city's museum): its house stands in their middle,
    // on the grounds' outline drawn in to seven tenths
    for (const pts of outer) {
      const c = centroid(pts);
      if (inArea(c)) museums.push({ id: e.id, pts: pts.map(([x, z]) => [c[0] + (x - c[0]) * 0.7, c[1] + (z - c[1]) * 0.7]), h: 5.5, k: "museum", n: t.name });
      compounds.push(pts);
    }
  } else if (t.natural === "water" || t.waterway === "riverbank" || t.water === "river") {
    for (const pts of outer) if (pts.some((p) => inArea(p, 300))) water.push(pts), t.water === "river" || t.waterway === "riverbank" ? riverRings.push(pts) : 0;
  } else if (t.leisure || t.landuse === "grass" || t.landuse === "recreation_ground") {
    for (const pts of outer) if (inArea(centroid(pts))) green.push(pts);
  } else if (/^(place_of_worship|school|kindergarten|university|college|hospital|marketplace|parking|fuel|townhall|police)$/.test(t.amenity ?? "") || /^(religious|cemetery|military)$/.test(t.landuse ?? "") || t.tourism === "museum") {
    // a compound's grounds (a pagoda's yard, a school's): nothing is generated in them
    for (const pts of outer) if (inArea(centroid(pts))) compounds.push(pts);
  }
  // a pier out over the water, and a paved square or riverside walk mapped as an area: their own outlines
  const plaza = t.highway === "pedestrian" && t.area === "yes";
  if (t.man_made === "pier" || plaza) for (const pts of outer) if (pts.length > 2 && inArea(centroid(pts))) (plaza ? plazas : piers).push({ pts, ...(t.name ? { n: t.name } : {}) });
  if (t.highway && W[t.highway] && e.geometry && !plaza) {
    const pts = e.geometry.map(P);
    if (pts.some((p) => inArea(p, 150))) roads.push({ cls: t.highway, w: W[t.highway], name: t.name, bridge: t.bridge === "yes" || undefined, ln: +t.lanes || undefined, ow: t.oneway === "yes" || undefined, pts });
  }
  if (t.name && (t.tourism || t.amenity || (t.bridge === "yes" && t.highway)) && e.geometry) {
    const c = centroid(e.geometry.map(P));
    if (inArea(c) && !marks.some((m) => m.name === t.name)) marks.push({ name: t.name, x: Math.round(c[0]), z: Math.round(c[1]), kind: t.bridge ? "bridge" : (t.tourism ?? t.amenity) });
  }
}
if (!riverRings.length) riverRings = water;

// ---------- an occupancy grid (2 m) of everything already there ----------
const C = 2,
  GX = Math.ceil((HX * 2 + 400) / C),
  GZ = Math.ceil((HZ * 2 + 400) / C),
  grid = new Uint8Array(GX * GZ);
const gi = (x, z) => {
  const i = Math.floor((x + HX + 200) / C),
    j = Math.floor((z + HZ + 200) / C);
  return i < 0 || j < 0 || i >= GX || j >= GZ ? -1 : j * GX + i;
};
const taken = (x, z) => {
  const k = gi(x, z);
  return k < 0 || grid[k] > 0;
};
const pip = (pts, x, z) => {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, zi] = pts[i],
      [xj, zj] = pts[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
};
function fillPoly(pts, v = 1) {
  // a scanline fill: each 2 m row finds where it crosses the edges once and fills between pairs (a river ring has
  // thousands of points; testing every cell against it took minutes)
  const zs = pts.map((p) => p[1]),
    z0 = Math.max(Math.min(...zs), -HZ - 200),
    z1 = Math.min(Math.max(...zs), HZ + 200);
  for (let z = Math.ceil(z0 / C) * C; z <= z1; z += C) {
    const xs = [];
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      const [xi, zi] = pts[i],
        [xj, zj] = pts[j];
      if (zi > z !== zj > z) xs.push(((xj - xi) * (z - zi)) / (zj - zi) + xi);
    }
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2)
      for (let x = Math.max(xs[k], -HX - 200); x <= Math.min(xs[k + 1], HX + 200); x += C) {
        const g = gi(x, z);
        if (g >= 0) grid[g] = v;
      }
  }
}
function fillCapsule(a, b, r) {
  if (!inArea(a, 250) && !inArea(b, 250)) return;
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
  for (let d = 0; d <= L; d += C)
    for (let ox = -r; ox <= r; ox += C)
      for (let oz = -r; oz <= r; oz += C) {
        if (ox * ox + oz * oz > r * r) continue;
        const k = gi(a[0] + ((b[0] - a[0]) * d) / L + ox, a[1] + ((b[1] - a[1]) * d) / L + oz);
        if (k >= 0) grid[k] = 1;
      }
}
for (const w of water) fillPoly(w);
for (const g of green) fillPoly(g);
for (const b of buildings) fillPoly(b.pts);
for (const c of compounds) fillPoly(c);
for (const a of [...piers, ...plazas]) fillPoly(a.pts); // nothing is generated on a pier or a paved square
for (const r of roads) for (let i = 0; i < r.pts.length - 1; i++) fillCapsule(r.pts[i], r.pts[i + 1], r.w / 2 + (r.w >= 5 ? 2.5 : 0.8));

// ---------- heights for the buildings OSM gives none ----------
const distRiver = (x, z) => {
  let best = 1e9;
  for (const r of riverRings) for (let i = 0; i < r.length; i += 3) best = Math.min(best, Math.hypot(r[i][0] - x, r[i][1] - z));
  return best;
};
for (const b of buildings) {
  rs = b.id % 2147483647;
  const A = Math.abs(area(b.pts)),
    [cx, cz] = centroid(b.pts),
    near = distRiver(cx, cz) < 160 ? 1.35 : 1;
  const floors = A < 120 ? 3 + rnd() * 3 : A < 400 ? 3 + rnd() * 4 : A < 1500 ? 5 + rnd() * 5 : 6 + rnd() * 10;
  b.h = Math.min(120, Math.max(6, Math.round((b.h ?? Math.round(floors * near) * 3.4) * 10) / 10));
}

// ---------- shophouses on every street's empty frontage, mid-rise blocks inside the blocks ----------
const lotFree = (cx, cz, ux, uz, w, d) => {
  // a w × d lot centred at (cx, cz), w along (ux, uz), d across it
  for (let a = -w / 2; a <= w / 2; a += 1.5)
    for (let b = -d / 2; b <= d / 2; b += 1.5) if (taken(cx + ux * a - uz * b, cz + uz * a + ux * b)) return false;
  return true;
};
const lotPts = (cx, cz, ux, uz, w, d) =>
  [
    [-w / 2, -d / 2],
    [w / 2, -d / 2],
    [w / 2, d / 2],
    [-w / 2, d / 2],
  ].map(([a, b]) => [Math.round((cx + ux * a - uz * b) * 10) / 10, Math.round((cz + uz * a + ux * b) * 10) / 10]);
let gen = 0;
rs = 7;
for (const r of roads) {
  if (r.w < 5 || r.bridge) continue;
  for (let i = 0; i < r.pts.length - 1; i++) {
    const [ax, az] = r.pts[i],
      [bx, bz] = r.pts[i + 1],
      L = Math.hypot(bx - ax, bz - az);
    if (L < 6) continue;
    const ux = (bx - ax) / L,
      uz = (bz - az) / L;
    for (const side of [-1, 1])
      for (let d = 3; d < L - 3; ) {
        const w = 4 + rnd() * 2,
          dep = 14 + rnd() * 6,
          off = side * (r.w / 2 + 2.5 + dep / 2 + 0.3),
          cx = ax + ux * (d + w / 2) - uz * off,
          cz = az + uz * (d + w / 2) + ux * off;
        if (inArea([cx, cz]) && rnd() < 0.93 && lotFree(cx, cz, ux, uz, w, dep)) {
          const pts = lotPts(cx, cz, ux, uz, w, dep);
          buildings.push({ id: 9e9 + gen++, gen: 1, h: Math.round((3 + Math.floor(rnd() * 4)) * 3.4 * 10) / 10, pts });
          fillPoly(pts);
        }
        d += w + (rnd() < 0.15 ? 2 : 0);
      }
  }
}
// the blocks' insides: a 15 m lattice, each lot turned to its nearest street (street segments bucketed by 50 m cell)
const SEG = new Map(),
  sk = (x, z) => `${Math.floor(x / 50)},${Math.floor(z / 50)}`;
for (const r of roads) {
  if (r.w < 4) continue;
  for (let i = 0; i < r.pts.length - 1; i++) {
    const a = r.pts[i],
      b = r.pts[i + 1],
      n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 25);
    const keys = new Set();
    for (let k = 0; k <= n; k++) keys.add(sk(a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n));
    for (const k of keys) (SEG.get(k) ?? SEG.set(k, []).get(k)).push([a, b]);
  }
}
const nearestDir = (x, z) => {
  let best = 90,
    dir = [1, 0];
  const cand = [];
  for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) cand.push(...(SEG.get(`${Math.floor(x / 50) + i},${Math.floor(z / 50) + j}`) ?? []));
  for (const [[ax, az], [bx, bz]] of cand) {
    {
      const L = Math.hypot(bx - ax, bz - az) || 1,
        t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / (L * L))),
        dd = Math.hypot(ax + (bx - ax) * t - x, az + (bz - az) * t - z);
      if (dd < best) (best = dd), (dir = [(bx - ax) / L, (bz - az) / L]);
    }
  }
  return best < 90 ? dir : null;
};
for (let x = -HX + 8; x < HX - 8; x += 15)
  for (let z = -HZ + 8; z < HZ - 8; z += 15) {
    const cx = x + (rnd() - 0.5) * 4,
      cz = z + (rnd() - 0.5) * 4;
    if (taken(cx, cz)) continue;
    const dir = nearestDir(cx, cz);
    if (!dir) continue;
    const w = 9 + rnd() * 5,
      dep = 10 + rnd() * 6;
    if (rnd() < 0.9 && lotFree(cx, cz, dir[0], dir[1], w, dep)) {
      const pts = lotPts(cx, cz, dir[0], dir[1], w, dep);
      buildings.push({ id: 9e9 + gen++, gen: 1, h: Math.round((4 + Math.floor(rnd() * 6)) * 3.4 * 10) / 10, pts });
      fillPoly(pts);
    }
  }

// ---------- tiles ----------
buildings.push(...museums); // (after the generated houses: adding them earlier would deal every generated house anew)
const T = 250,
  tiles = new Map();
const tile = (x, z) => {
  const k = `${Math.floor(x / T)}_${Math.floor(z / T)}`;
  if (!tiles.has(k)) tiles.set(k, { b: [], r: [], w: [], p: [], l: [], s: [], bs: [], cr: [], tr: [] });
  return tiles.get(k);
};
const R1 = (pts) => pts.map(([x, z]) => [Math.round(x * 10) / 10, Math.round(z * 10) / 10]);
for (const b of buildings) {
  const [cx, cz] = centroid(b.pts);
  tile(cx, cz).b.push({ id: b.id, h: b.h, ...(b.gen ? { gen: 1 } : {}), ...(b.k ? { k: b.k } : {}), ...(b.n ? { n: b.n } : {}), pts: R1(b.pts) });
}
for (const r of roads) {
  const [cx, cz] = centroid(r.pts);
  tile(cx, cz).r.push({ cls: r.cls, w: r.w, ...(r.name ? { name: r.name } : {}), ...(r.bridge ? { bridge: true } : {}), ...(r.ln ? { ln: r.ln } : {}), ...(r.ow ? { ow: 1 } : {}), pts: R1(r.pts) });
}
for (const w of water) tile(...centroid(w)).w.push(R1(w));
for (const g of green) tile(...centroid(g)).p.push(R1(g));
for (const m of marks) tile(m.x, m.z).l.push(m);
for (const [list, key] of [
  [piers, "pi"],
  [plazas, "pz"],
])
  for (const a of list) (tile(...centroid(a.pts))[key] ??= []).push({ ...a, pts: R1(a.pts) }); // (only the tiles that have one carry the key)
for (const [list, key] of [
  [signals, "s"],
  [stops, "bs"],
  [crossings, "cr"],
  [trees, "tr"],
])
  for (const p of list) tile(p[0], p[1])[key].push(p);
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
let bytes = 0;
for (const [k, v] of tiles) {
  const s = JSON.stringify(v);
  bytes += s.length;
  fs.writeFileSync(`${out}/${k}.json`, s);
}
const counts = { buildings: buildings.length - gen, generated: gen, roads: roads.length, water: water.length, parks: green.length, landmarks: marks.length, compounds: compounds.length, signals: signals.length, busStops: stops.length, crossings: crossings.length, trees: trees.length, piers: piers.length, plazas: plazas.length };
fs.writeFileSync(
  `${out}/manifest.json`,
  JSON.stringify({ name: "Da Nang city", bbox: BB, origin: O, tile: T, tiles: [...tiles.keys()], attribution: "© OpenStreetMap contributors", counts }),
);
console.log(counts, tiles.size, "tiles,", (bytes / 1e6).toFixed(2), "MB");
console.log(Object.entries(buildings.reduce((c, b) => (b.k && (c[b.k] = (c[b.k] ?? 0) + 1), c), {})));
