import * as THREE from "three";

/**
 * The open world (master plan H5): central Da Nang round the Hàn river's bridges, from OpenStreetMap (© OpenStreetMap
 * contributors, ODbL), packed by docs/ui-sandbox/2026-11-23-danang-city-pack.mjs into public/office/city/danang/.
 * Streets, the river, parks and every building footprint come from the data; facades, shopfronts, roofs and bridges are
 * drawn here. The company office stands in a block west of Bạch Đằng, just north of the Dragon Bridge, facing the
 * river: the city is laid round it and leaves out whatever would stand where the office and its own street are.
 * Everything is merged by material into a handful of meshes, built once and kept across the office's rebuilds.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupCity(o) {
  Object.defineProperties(o, {
    cityApply: { get: () => cityApply, configurable: true },
    cityBlocked: { get: () => cityBlocked, configurable: true },
    CITY: { get: () => CITY, configurable: true },
  });
  const { WK, scene } = o; // realMat comes later in the setup: read it from o when the city is built
  const CITY = { data: null, loading: null, group: null, key: "" };
  // where the office stands, in the pack's metres (x east, z north, origin at the play area's centre)
  // (its street lies on Bạch Đằng: the office's +z is east, its road ~16 m east of the footprint's middle)
  const HQ = { e: -381, n: 40 };
  const G0 = -0.16; // the city's ground, a step below the office floor
  // where the player cannot walk in the city: buildings and water, a 1 m grid in the office's coordinates
  const HIT = { grid: null, x0: 0, z0: 0, nx: 0, nz: 0 };
  function cityBlocked(x, z) {
    if (!HIT.grid || !CITY.group?.parent) return false;
    return gridHit(x, z);
  }
  function gridHit(x, z) {
    const i = Math.floor(x - HIT.x0),
      j = Math.floor(z - HIT.z0);
    return i < 0 || j < 0 || i >= HIT.nx || j >= HIT.nz ? true : HIT.grid[j * HIT.nx + i] === 1;
  }
  /** Marks a polygon's cells (scanline per 1 m row). */
  function hitFill(pts) {
    const zs = pts.map((p) => p[1]);
    for (let z = Math.ceil(Math.min(...zs)) + 0.5; z <= Math.max(...zs); z += 1) {
      const xs = [];
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const [xi, zi] = pts[i],
          [xj, zj] = pts[j];
        if (zi > z !== zj > z) xs.push(((xj - xi) * (z - zi)) / (zj - zi) + xi);
      }
      xs.sort((a, b) => a - b);
      const jz = Math.floor(z - HIT.z0);
      if (jz < 0 || jz >= HIT.nz) continue;
      for (let k = 0; k + 1 < xs.length; k += 2)
        for (let x = Math.max(Math.ceil(xs[k] - HIT.x0), 0); x < Math.min(xs[k + 1] - HIT.x0, HIT.nx); x++) HIT.grid[jz * HIT.nx + x] = 1;
    }
  }
  async function load() {
    const base = `${o.ASSETS}city/danang/`,
      man = await (await fetch(base + "manifest.json")).json();
    const tiles = await Promise.all(man.tiles.map((t) => fetch(`${base}${t}.json`).then((r) => (r.ok ? r.json() : null), () => null)));
    // a road split across tiles comes once per tile: keep one copy of each
    const seen = new Set(),
      roads = [],
      buildings = [],
      water = [],
      green = [],
      marks = [];
    for (const t of tiles.filter(Boolean)) {
      for (const r of t.r ?? []) {
        const k = r.pts.map((p) => p.join(",")).join(";");
        if (!seen.has(k)) seen.add(k), roads.push(r);
      }
      for (const b of t.b ?? []) if (!seen.has("b" + b.id)) seen.add("b" + b.id), buildings.push(b);
      water.push(...(t.w ?? []));
      green.push(...(t.p ?? []));
      marks.push(...(t.l ?? []));
    }
    return (CITY.data = { man, roads, buildings, water, green, marks });
  }

  // ---------- facades: canvas textures, white where the building's own colour goes (vertex colours tint them) ----------
  const canvasTex = (w, h, draw) => {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    draw(c.getContext("2d"), w, h);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  };
  let seed = 7;
  const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  // one bay (4 m) of a shophouse's upper floor (3.3 m): plastered wall, a tall window with a frame, a balcony rail
  const shopUpper = () =>
    canvasTex(256, 212, (g, w, h) => {
      g.fillStyle = "#ffffff";
      g.fillRect(0, 0, w, h);
      g.fillStyle = "#e9e6e0"; // the floor slab's edge
      g.fillRect(0, h - 14, w, 14);
      const wx = 46,
        wy = 30,
        ww = w - 92,
        wh = h - 76;
      g.fillStyle = "#cfc7bb";
      g.fillRect(wx - 6, wy - 6, ww + 12, wh + 12);
      const gl = g.createLinearGradient(0, wy, 0, wy + wh);
      gl.addColorStop(0, "#9fb4c4");
      gl.addColorStop(1, "#4d5c68");
      g.fillStyle = gl;
      g.fillRect(wx, wy, ww, wh);
      g.fillStyle = "#e9e6e0";
      g.fillRect(wx + ww / 2 - 3, wy, 6, wh);
      g.fillRect(wx, wy + wh * 0.38, ww, 5);
      // the balcony: a slab and a rail of black iron bars
      g.fillStyle = "#d8d3ca";
      g.fillRect(10, h - 30, w - 20, 8);
      g.fillStyle = "#2a2b2e";
      g.fillRect(10, h - 62, w - 20, 4);
      for (let x = 14; x < w - 12; x += 12) g.fillRect(x, h - 62, 3, 34);
    });
  // shopfronts along a street: four bays, each its own trade (awning, sign, goods, a half-open shutter)
  const shopGround = () =>
    canvasTex(1024, 256, (g, w, h) => {
      const AW = ["#c0392b", "#1f6f8b", "#e1a12b", "#2e7d4f", "#7a3f8f", "#d35400", "#34495e", "#b03a5b"];
      const SIGN = ["#f4d03f", "#ffffff", "#e74c3c", "#3498db", "#f39c12", "#ecf0f1"];
      for (let b = 0; b < 4; b++) {
        const x = b * 256;
        g.fillStyle = "#ffffff";
        g.fillRect(x, 0, 256, h);
        // the sign board over the opening
        g.fillStyle = SIGN[(b * 5 + 1) % SIGN.length];
        g.fillRect(x + 10, 6, 236, 44);
        g.fillStyle = "#222";
        g.font = "bold 26px sans-serif";
        g.fillText(["CÀ PHÊ", "TẠP HÓA", "NHÀ HÀNG", "THỜI TRANG", "ĐIỆN THOẠI", "NHÀ THUỐC", "BÁNH MÌ", "SPA"][(b * 3 + 2) % 8], x + 22, 38);
        // the awning: a striped canvas
        for (let s = 0; s < 12; s++) {
          g.fillStyle = s % 2 ? AW[(b * 3) % AW.length] : "#f2efe8";
          g.fillRect(x + 6 + s * 20, 56, 20, 26);
        }
        // the opening: a warm-lit interior with shelves and goods, a rolled shutter on top
        g.fillStyle = "#6d6a66";
        g.fillRect(x + 14, 84, 228, 14);
        const gi = g.createLinearGradient(0, 98, 0, h);
        gi.addColorStop(0, "#5a4636");
        gi.addColorStop(1, "#2a211b");
        g.fillStyle = gi;
        g.fillRect(x + 14, 98, 228, h - 104);
        for (let r = 0; r < 4; r++) {
          g.fillStyle = "#8a7360";
          g.fillRect(x + 22, 116 + r * 34, 212, 4);
          for (let k = 0; k < 9; k++) {
            g.fillStyle = ["#e6c27a", "#d1553f", "#5b8fb9", "#6fae6a", "#f0e6d2"][(k + r + b) % 5];
            g.fillRect(x + 26 + k * 23, 96 + r * 34, 16, 20);
          }
        }
        g.fillStyle = "#cfc8bd";
        g.fillRect(x, 0, 6, h);
        g.fillRect(x + 250, 0, 6, h);
      }
    });
  // an apartment or office block: banded floors with two windows a bay
  const blockFacade = () =>
    canvasTex(256, 212, (g, w, h) => {
      g.fillStyle = "#ffffff";
      g.fillRect(0, 0, w, h);
      g.fillStyle = "#dedad3";
      g.fillRect(0, h - 22, w, 22);
      for (const x of [22, 136]) {
        g.fillStyle = "#c9c2b8";
        g.fillRect(x - 4, 36, 106, 120);
        const gl = g.createLinearGradient(0, 40, 0, 152);
        gl.addColorStop(0, "#8ea7ba");
        gl.addColorStop(1, "#3f4d58");
        g.fillStyle = gl;
        g.fillRect(x, 40, 98, 112);
        g.fillStyle = "#d9d4cc";
        g.fillRect(x + 47, 40, 4, 112);
      }
    });
  // a tower's curtain wall: tinted glass panels on aluminium mullions, a spandrel band each floor
  const glassFacade = () =>
    canvasTex(256, 212, (g, w, h) => {
      const gl = g.createLinearGradient(0, 0, w, h);
      gl.addColorStop(0, "#6f8ea3");
      gl.addColorStop(0.55, "#2f4656");
      gl.addColorStop(1, "#486577");
      g.fillStyle = gl;
      g.fillRect(0, 0, w, h);
      g.fillStyle = "#2a3238";
      g.fillRect(0, h - 26, w, 26);
      g.fillStyle = "#b9c3ca";
      for (let x = 0; x <= w; x += 64) g.fillRect(x - 2, 0, 4, h);
      g.fillRect(0, h - 28, w, 3);
      g.fillStyle = "#ffffff22"; // a sky reflection across the panes
      g.beginPath();
      g.moveTo(0, h * 0.15);
      g.lineTo(w, 0);
      g.lineTo(w, h * 0.3);
      g.lineTo(0, h * 0.5);
      g.fill();
    });
  const roofTex = () =>
    canvasTex(128, 128, (g, w, h) => {
      g.fillStyle = "#ffffff";
      g.fillRect(0, 0, w, h);
      for (let i = 0; i < 400; i++) {
        g.fillStyle = `rgba(0,0,0,${0.03 + rnd() * 0.05})`;
        g.fillRect(rnd() * w, rnd() * h, 2 + rnd() * 6, 2 + rnd() * 6);
      }
    });

  // ---------- geometry ----------
  /** Arrays of one merged mesh: positions, normals, uvs, colours, by material name. */
  const bucket = () => ({ p: [], n: [], u: [], c: [] });
  // a building's tint: plaster colours of Da Nang's streets for shophouses and blocks, cool greys for towers
  const PLASTER = [0xf3efe6, 0xefe2c2, 0xe9d49a, 0xf1dcc8, 0xdde6ea, 0xe7efe0, 0xf6f4ee, 0xe3c9a8, 0xd8dde3, 0xf0e4d0];
  const TOWER = [0xdfe6ea, 0xc9d3da, 0xe8ebec, 0xbfcbd3];
  const quadWall = (B, a, b, y0, y1, u0, u1, v0, v1, col, shade) => {
    // two triangles of a wall from a to b (x, z), y0 to y1, facing out (the ring is counter-clockwise seen from above)
    const dx = b[0] - a[0],
      dz = b[1] - a[1],
      L = Math.hypot(dx, dz) || 1,
      nx = -dz / L,
      nz = dx / L;
    const P = [
      [a[0], y0, a[1]],
      [b[0], y0, b[1]],
      [b[0], y1, b[1]],
      [a[0], y1, a[1]],
    ];
    const U = [
      [u0, v0],
      [u1, v0],
      [u1, v1],
      [u0, v1],
    ];
    for (const i of [0, 1, 2, 0, 2, 3]) {
      B.p.push(...P[i]);
      B.n.push(nx, 0, nz);
      B.u.push(...U[i]);
      const k = P[i][1] === y0 ? shade : 1; // the foot of a wall a little darker: contact shadow
      B.c.push(col.r * k, col.g * k, col.b * k);
    }
  };
  const area = (pts) => {
    let s = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i],
        b = pts[(i + 1) % pts.length];
      s += a[0] * b[1] - b[0] * a[1];
    }
    return s / 2;
  };
  function cityApply() {
    if (!WK.lay?.city) {
      if (CITY.group) CITY.group.removeFromParent();
      return;
    }
    if (!CITY.data) {
      CITY.loading ??= load().then(() => o.T_CUR && WK.lay?.city && cityApply(), (e) => console.warn("city", e));
      return;
    }
    // the office's own footprint (rooms, its street, the buildings across it), where the city leaves room
    o.world.updateMatrixWorld(true);
    const bb = new THREE.Box3().setFromObject(o.world),
      key = [bb.min.x, bb.max.x, bb.min.z, bb.max.z].map((v) => v.toFixed(0)).join();
    if (CITY.group && CITY.key === key) {
      if (!CITY.group.parent) scene.add(CITY.group);
      return;
    }
    CITY.group?.removeFromParent();
    CITY.key = key;
    const cx = (bb.min.x + bb.max.x) / 2,
      cz = (bb.min.z + bb.max.z) / 2;
    // pack metres to the office's: north is the office's +x, east its +z (the office faces the river)
    const toO = ([e, n]) => [n - HQ.n + cx, e - HQ.e + cz];
    const M = 3,
      inside = ([x, z]) => x > bb.min.x - M && x < bb.max.x + M && z > bb.min.z - M && z < bb.max.z + M;
    const g = new THREE.Group();
    g.name = "city";
    const D = CITY.data;
    // the walkable extent: the play area round the office, a 1 m collision grid over it
    const ext = D.man.bbox,
      ex = ((ext.e - ext.w) * 111320 * Math.cos((D.man.origin.lat * Math.PI) / 180)) / 2,
      ez = ((ext.n - ext.s) * 110540) / 2,
      c0 = toO([-ex, -ez]),
      c1 = toO([ex, ez]);
    HIT.x0 = Math.floor(Math.min(c0[0], c1[0]));
    HIT.z0 = Math.floor(Math.min(c0[1], c1[1]));
    HIT.nx = Math.ceil(Math.abs(c1[0] - c0[0])) + 1;
    HIT.nz = Math.ceil(Math.abs(c1[1] - c0[1])) + 1;
    HIT.grid = new Uint8Array(HIT.nx * HIT.nz);
    CITY.bounds = { x0: HIT.x0 + 2, z0: HIT.z0 + 2, x1: HIT.x0 + HIT.nx - 2, z1: HIT.z0 + HIT.nz - 2 };
    for (const w of D.water) hitFill(w.map(toO));
    // ground: the whole area paved, the river and the parks over it
    const span = 4200;
    const ground = new THREE.Mesh(new THREE.PlaneGeometry(span, span).rotateX(-Math.PI / 2), o.realMat("pavement", span, span));
    ground.position.set(cx, G0 - 0.02, cz);
    ground.receiveShadow = true;
    g.add(ground);
    const flatShapes = (rings, y, mat) => {
      const geos = [];
      for (const ring of rings) {
        const pts = ring.map(toO);
        if (pts.length < 3) continue;
        const sh = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)));
        geos.push(new THREE.ShapeGeometry(sh).rotateX(-Math.PI / 2).translate(0, y, 0));
      }
      if (!geos.length) return;
      const m = new THREE.Mesh(mergeGeos(geos), mat);
      m.receiveShadow = true;
      g.add(m);
    };
    // the river: deep green-blue, glossy, set below the banks
    const waterM = new THREE.MeshPhysicalMaterial({ color: 0x1f4b56, roughness: 0.22, metalness: 0.0, clearcoat: 0.35, clearcoatRoughness: 0.2, envMapIntensity: 0.55 });
    flatShapes(D.water, G0 + 0.012, waterM); // over the paved ground plane (below it, the plane hid the river)
    flatShapes(D.green, G0 + 0.02, new THREE.MeshStandardMaterial({ color: 0x5f8546, roughness: 0.95 }));
    // roads: a pavement ribbon under each (the sidewalks and kerbs), the carriageway over it, lane marks on wide ones
    const road = bucket(),
      walk = bucket(),
      mark = bucket(),
      deck = bucket(),
      rail = bucket();
    const white = new THREE.Color(0xffffff);
    const ribbon = (B, pts, w, y, yAt) => {
      let u = 0;
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i],
          b = pts[i + 1],
          dx = b[0] - a[0],
          dz = b[1] - a[1],
          L = Math.hypot(dx, dz);
        if (L < 0.05) continue;
        const nx = (-dz / L) * (w / 2),
          nz = (dx / L) * (w / 2),
          ya = y + (yAt ? yAt(i) : 0),
          yb = y + (yAt ? yAt(i + 1) : 0);
        const P = [
          [a[0] + nx, ya, a[1] + nz],
          [a[0] - nx, ya, a[1] - nz],
          [b[0] - nx, yb, b[1] - nz],
          [b[0] + nx, yb, b[1] + nz],
        ];
        const U = [
          [0, u],
          [w, u],
          [w, u + L],
          [0, u + L],
        ];
        for (const k of [0, 2, 1, 0, 3, 2]) {
          B.p.push(...P[k]);
          B.n.push(0, 1, 0);
          B.u.push(U[k][0], U[k][1]);
          B.c.push(1, 1, 1);
        }
        u += L;
      }
    };
    const piersM = new THREE.MeshStandardMaterial({ color: 0xbdb6a8, roughness: 0.85 });
    for (const r of D.roads) {
      const pts = r.pts.map(toO);
      if (pts.every(inside)) continue;
      if (r.bridge) {
        // a bridge: its deck rises from the banks to 8 m over the water, on piers, with a rail each side
        let len = 0;
        const at = [0];
        for (let i = 1; i < pts.length; i++) at.push((len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])));
        const yAt = (i) => Math.min(8, Math.min(at[i], len - at[i]) * 0.12);
        ribbon(deck, pts, r.w + 2, G0 + 0.05, yAt);
        for (const s of [-1, 1]) {
          const side = pts.map((p, i) => {
            const q = pts[Math.min(i + 1, pts.length - 1)],
              pr = pts[Math.max(i - 1, 0)],
              dx = q[0] - pr[0],
              dz = q[1] - pr[1],
              L = Math.hypot(dx, dz) || 1;
            return [p[0] + (-dz / L) * (r.w / 2 + 1) * s, p[1] + (dx / L) * (r.w / 2 + 1) * s];
          });
          for (let i = 0; i < side.length - 1; i++) {
            const y0 = G0 + 0.05 + yAt(i);
            quadWall(rail, side[i], side[i + 1], y0, y0 + 1.1, 0, 1, 0, 1, new THREE.Color(0xd9d4c8), 0.9);
            quadWall(rail, side[i + 1], side[i], y0, y0 + 1.1, 0, 1, 0, 1, new THREE.Color(0xd9d4c8), 0.9);
          }
        }
        // piers every 35 m where the deck is high
        for (let d = 20; d < len - 20; d += 35) {
          const i = at.findIndex((v) => v >= d),
            p = pts[Math.max(1, i)],
            h = Math.min(8, Math.min(d, len - d) * 0.12);
          if (h < 3) continue;
          const pier = new THREE.Mesh(o.G.box, piersM);
          pier.scale.set(2.2, h + 1.2, r.w * 0.7);
          pier.position.set(p[0], G0 - 1.1 + (h + 1.2) / 2, p[1]);
          const q = pts[Math.min(i + 1, pts.length - 1)];
          pier.rotation.y = -Math.atan2(q[1] - p[1], q[0] - p[0]);
          g.add(pier);
        }
        continue;
      }
      ribbon(walk, pts, r.w + (r.w >= 9 ? 7 : 3), G0 + 0.03);
      ribbon(road, pts, r.w, G0 + 0.06);
      if (r.w >= 9) {
        // a dashed centre line: 3 m paint, 4 m gap
        for (let i = 0; i < pts.length - 1; i++) {
          const a = pts[i],
            b = pts[i + 1],
            L = Math.hypot(b[0] - a[0], b[1] - a[1]);
          for (let d = 0; d + 3 < L; d += 7) {
            const t0 = d / L,
              t1 = (d + 3) / L;
            ribbon(
              mark,
              [
                [a[0] + (b[0] - a[0]) * t0, a[1] + (b[1] - a[1]) * t0],
                [a[0] + (b[0] - a[0]) * t1, a[1] + (b[1] - a[1]) * t1],
              ],
              0.18,
              G0 + 0.075,
            );
          }
        }
      }
    }
    // buildings: shopfront strip, upper floors, roof; towers in glass
    const B = { shopG: bucket(), shopU: bucket(), block: bucket(), glass: bucket(), roof: bucket() };
    const tanks = [];
    for (const b of D.buildings) {
      let pts = b.pts.map(toO);
      if (pts.length > 2 && pts[0][0] === pts.at(-1)[0] && pts[0][1] === pts.at(-1)[1]) pts = pts.slice(0, -1);
      if (pts.length < 3 || pts.some(inside)) continue;
      hitFill(pts);
      // counter-clockwise seen from above (in x, z with z down the screen: positive area)
      if (area(pts) < 0) pts.reverse();
      const A = Math.abs(area(pts)),
        h = Math.max(4, b.h ?? 10);
      seed = Math.abs(b.id % 100000) + 1;
      const tower = h >= 30 || (A > 1500 && h >= 18),
        shop = !tower && (b.gen || A < 260),
        col = new THREE.Color(tower ? TOWER[(rnd() * TOWER.length) | 0] : PLASTER[(rnd() * PLASTER.length) | 0]);
      let u = 0;
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i],
          c = pts[(i + 1) % pts.length],
          L = Math.hypot(c[0] - a[0], c[1] - a[1]);
        if (L < 0.2) continue;
        const u0 = u / 4,
          u1 = (u + L) / 4;
        if (tower) quadWall(B.glass, a, c, G0, G0 + h, u0, u1, 0, h / 3.4, col, 0.8);
        else if (shop) {
          // the ground floor's shops: 4 m high, the strip of four trades shifted per building
          const off = (seed % 4) * 0.25;
          quadWall(B.shopG, a, c, G0, G0 + 4, u0 / 4 + off, u1 / 4 + off, 0, 1, col, 0.75);
          quadWall(B.shopU, a, c, G0 + 4, G0 + h, u0, u1, 0, (h - 4) / 3.3, col, 1);
        } else quadWall(B.block, a, c, G0, G0 + h, u0, u1, 0, h / 3.3, col, 0.78);
        u += L;
      }
      // the roof: flat, a parapet colour; shophouses keep a water tank (as Da Nang's roofs do)
      const sh = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)));
      const rg = new THREE.ShapeGeometry(sh).rotateX(-Math.PI / 2).translate(0, G0 + h, 0);
      const rp = rg.attributes.position.array,
        rc = new THREE.Color(tower ? 0x8d9399 : 0xb9b2a6);
      const idx = rg.index ? rg.index.array : [...Array(rp.length / 3).keys()];
      for (const k of idx) {
        B.roof.p.push(rp[k * 3], rp[k * 3 + 1], rp[k * 3 + 2]);
        B.roof.n.push(0, 1, 0);
        B.roof.u.push(rp[k * 3] / 6, rp[k * 3 + 2] / 6);
        B.roof.c.push(rc.r, rc.g, rc.b);
      }
      rg.dispose();
      if (shop && rnd() < 0.7) {
        const [sx, sz] = pts.reduce((s, p) => [s[0] + p[0] / pts.length, s[1] + p[1] / pts.length], [0, 0]);
        tanks.push([sx, G0 + h, sz, rnd() < 0.5]);
      }
    }
    const tex = { shopG: shopGround(), shopU: shopUpper(), block: blockFacade(), glass: glassFacade(), roof: roofTex() };
    // both faces drawn: footprints come in either winding, and a wall seen from inside a courtyard is still a wall
    const facadeM = (t, opts = {}) => new THREE.MeshStandardMaterial({ map: t, vertexColors: true, roughness: 0.85, side: THREE.DoubleSide, ...opts });
    const mats = {
      shopG: facadeM(tex.shopG, { roughness: 0.7 }),
      shopU: facadeM(tex.shopU),
      block: facadeM(tex.block),
      glass: facadeM(tex.glass, { roughness: 0.12, metalness: 0.55, envMapIntensity: 1.3 }),
      roof: facadeM(tex.roof, { roughness: 0.95 }),
    };
    for (const [k, bk] of Object.entries(B)) if (bk.p.length) g.add(meshOf(bk, mats[k], true));
    // the photographed asphalt and paving, repeated in metres (the ribbons' uvs are metres), drawn from either side
    const asphalt = Object.assign(o.realMat("asphalt", 1, 1).clone(), { side: THREE.DoubleSide, vertexColors: false }),
      paving = Object.assign(o.realMat("pavement", 1, 1).clone(), { side: THREE.DoubleSide, vertexColors: false });
    if (walk.p.length) g.add(meshOf(walk, paving));
    if (road.p.length) g.add(meshOf(road, asphalt));
    if (mark.p.length) g.add(meshOf(mark, new THREE.MeshStandardMaterial({ color: 0xf1efe6, roughness: 0.6, side: THREE.DoubleSide })));
    if (deck.p.length) g.add(meshOf(deck, asphalt));
    if (rail.p.length) g.add(meshOf(rail, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, side: THREE.DoubleSide })));
    // the water tanks: stainless steel or blue plastic, one instanced mesh each
    for (const steel of [true, false]) {
      const list = tanks.filter((t) => t[3] === steel);
      if (!list.length) continue;
      const im = new THREE.InstancedMesh(
        new THREE.CylinderGeometry(0.55, 0.55, 1.3, 14).rotateZ(Math.PI / 2),
        new THREE.MeshStandardMaterial({ color: steel ? 0xd7dade : 0x2f6fb3, roughness: steel ? 0.25 : 0.5, metalness: steel ? 0.85 : 0 }),
        list.length,
      );
      const m = new THREE.Matrix4();
      list.forEach(([x, y, z], i) => im.setMatrixAt(i, m.makeTranslation(x, y + 0.9, z)));
      g.add(im);
    }
    // street trees along both kerbs of the wider streets (evergreen, as Da Nang's are) and LED lamps on the main ones,
    // instanced: thousands of them in a few draw calls
    const trees = [],
      lamps = [];
    for (const r of D.roads) {
      if (r.w < 6 || r.bridge) continue;
      const pts = r.pts.map(toO);
      let acc = 0;
      for (let i = 0; i < pts.length - 1; i++) {
        const [ax, az] = pts[i],
          [bx, bz] = pts[i + 1],
          L = Math.hypot(bx - ax, bz - az);
        if (L < 1) continue;
        const ux = (bx - ax) / L,
          uz = (bz - az) / L;
        for (let d = (12 - (acc % 12)) % 12; d < L; d += 12) {
          const n = Math.round((acc + d) / 12);
          for (const s of [-1, 1]) {
            const off = r.w / 2 + 1.4,
              x = ax + ux * d - uz * off * s,
              z = az + uz * d + ux * off * s;
            if (inside([x, z]) || gridHit(x, z)) continue;
            if (r.w >= 9 && n % 2 === 0) lamps.push([x, z, Math.atan2(-uz * -s, ux * -s)]);
            else trees.push([x, z, (n * 7 + (s > 0 ? 3 : 0)) % 5]);
          }
        }
        acc += L;
      }
    }
    const mat4 = new THREE.Matrix4(),
      q = new THREE.Quaternion(),
      sc = new THREE.Vector3(),
      ps = new THREE.Vector3();
    if (trees.length) {
      const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.14, 0.2, 3, 6).translate(0, 1.5, 0), new THREE.MeshStandardMaterial({ color: 0x5b4636, roughness: 0.95 }), trees.length),
        crown = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshStandardMaterial({ roughness: 0.9, flatShading: true }), trees.length);
      const leaf = [0x3f6b34, 0x4b7a3a, 0x355e2e, 0x5a8442, 0x46703a].map((c) => new THREE.Color(c));
      trees.forEach(([x, z, v], i) => {
        const k = 0.85 + (v % 3) * 0.15;
        trunk.setMatrixAt(i, mat4.compose(ps.set(x, G0, z), q.identity(), sc.set(k, k, k)));
        crown.setMatrixAt(i, mat4.compose(ps.set(x, G0 + 3.6 * k, z), q.identity(), sc.set(2.1 * k, 1.7 * k, 2.1 * k)));
        crown.setColorAt(i, leaf[v]);
      });
      g.add(trunk, crown);
    }
    if (lamps.length) {
      const dark = new THREE.MeshStandardMaterial({ color: 0x2b2e33, roughness: 0.5, metalness: 0.5 }),
        pole = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.07, 0.09, 7, 6).translate(0, 3.5, 0), dark, lamps.length),
        head = new THREE.InstancedMesh(new THREE.BoxGeometry(0.34, 0.1, 1.9).translate(0, 7, 0.9), dark, lamps.length),
        lens = new THREE.InstancedMesh(new THREE.BoxGeometry(0.26, 0.02, 0.6).translate(0, 6.94, 1.5), new THREE.MeshBasicMaterial({ color: 0xfff1d6 }), lamps.length);
      lamps.forEach(([x, z, a], i) => {
        mat4.compose(ps.set(x, G0, z), q.setFromAxisAngle(sc.set(0, 1, 0), a), sc.set(1, 1, 1));
        pole.setMatrixAt(i, mat4);
        head.setMatrixAt(i, mat4);
        lens.setMatrixAt(i, mat4);
      });
      g.add(pole, head, lens);
    }
    CITY.group = g;
    scene.add(g);
    WK.dirty = true; // the walkable bounds grow to the city
    o.invalidate();
  }
  /** One mesh from a bucket. */
  function meshOf(bk, mat, shadows = false) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(bk.p, 3));
    geo.setAttribute("normal", new THREE.Float32BufferAttribute(bk.n, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(bk.u, 2));
    geo.setAttribute("color", new THREE.Float32BufferAttribute(bk.c, 3));
    geo.computeBoundingSphere();
    const m = new THREE.Mesh(geo, mat);
    m.receiveShadow = true;
    m.castShadow = shadows && false; // the sun's shadow map covers the office; the city's own would cost too much
    m.matrixAutoUpdate = false;
    m.updateMatrix();
    return m;
  }
  function mergeGeos(geos) {
    let n = 0;
    for (const g of geos) n += (g.index ? g.index.count : g.attributes.position.count) * 3;
    const p = new Float32Array(n),
      nr = new Float32Array(n);
    let o2 = 0;
    for (const g of geos) {
      const a = g.attributes.position.array,
        idx = g.index ? g.index.array : [...Array(a.length / 3).keys()];
      for (const k of idx) {
        p.set([a[k * 3], a[k * 3 + 1], a[k * 3 + 2]], o2);
        nr.set([0, 1, 0], o2);
        o2 += 3;
      }
      g.dispose();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(p, 3));
    geo.setAttribute("normal", new THREE.BufferAttribute(nr, 3));
    return geo;
  }
}
