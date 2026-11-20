// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";
import { switchback } from "./stairs.js";

// Draft I (docs/ui-sandbox/2026-11-17-office-layouts.html, "Phố nhà ống"), with live data: a row of narrow Vietnamese
// tube houses on a morning street, their fronts cut open. Each project has a house of its own, each worktree a storey of
// it, its agents in a row facing the street, their subagents in front of them; a stair climbs along the back of every
// house. The café at the head of the row is the lobby, the PM's office above it; the station house with its antenna at
// the end is the Monitor room; background sessions drink iced tea on low stools on the pavement. The pavement in front
// of the houses is the walkway; motorbikes stand at its kerb, power lines and lanterns hang over it.
export default (kit) => {
  const { G, M, WK, addAgent, anchors, envModel, glow, hemi, keep, kitProp, label, makeCourier, realMat, scene, spots, tex, toon } = kit;
  return {
    name: "Phố nhà ống",
    env: ["potted_plant_01", "potted_plant_02", "fern_02", "bar_chair_round_01", "steel_frame_shelves_03", "CoffeeCart_01", "planter_box_01"],
    layout({ T, plans, st, GAP }) {
      const FH = 4.2,
        SLAB = 0.3,
        SLOT = 3.2,
        BAL = 1.3, // the balconies over the pavement
        zB = -9.6,
        SIDE = GAP + 4.6, // the pavement's depth
        HUE = [0xf0a33c, 0x2bb7a3, 0x7c7cf5, 0xe5669a, 0x4f8cff, 0x8fb83a],
        PAINT = [0xf0c36b, 0xe8a38f, 0x9cc7e6, 0xa8d5b5, 0xd7b8e8, 0xf2d6a2];
      const houses = [];
      let at = 0;
      const push = (h) => (houses.push(Object.assign(h, { x0: at, x1: at + h.w })), (at += h.w), h);
      const cafe = push({ kind: "cafe", w: 10, F: 2, paint: 0xf6eedd });
      const reps = plans.map((p, i) => {
        const most = Math.max(1, ...p.proj.worktrees.map((wt) => wt.agents.length));
        return push({
          kind: "repo",
          p,
          i,
          w: Math.max(10, most * SLOT + 3.2),
          F: Math.max(2, p.proj.worktrees.length),
          paint: PAINT[i % PAINT.length],
          hue: HUE[i % HUE.length],
        });
      });
      const sta = push({ kind: "station", w: Math.max(10, st.SW + 1.2), F: 2, paint: 0xdfe6ee });
      for (const h of houses) ((h.x0 -= at / 2), (h.x1 -= at / 2), (h.mid = (h.x0 + h.x1) / 2), (h.zb = h === sta ? Math.min(zB, -st.SD - 0.4) : zB));
      const x0 = houses[0].x0,
        x1 = houses.at(-1).x1;
      // ── helpers ──
      const add = (...m) => kit.world.add(...m);
      const mt = (c) => (typeof c === "number" ? toon(c) : c);
      const B = (w, h, d, x, y, z, c, ink = 0) => M(G.box, mt(c), [x, y + h / 2, z], [w, h, d], [0, 0, 0], ink);
      const walkOn = (m) => ((m.userData.walk = true), m);
      const iron = toon(0x2b2b33),
        wood = toon(0x8a5f3c),
        cream = toon(0xf8f1e2),
        conc = toon(0xcfc8c0),
        gl = glow(0xcfe6ff, { transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide });
      const sign = (text, x, y, z, color) => {
        const l = label(text, {
          kind: "sign",
          size: 0.3,
          color: color ?? T.ui["--text"],
          plate: T.ui["--card"] + "ee",
          edge: (color ?? T.ui["--gold"]) + "88",
        });
        l.position.set(x, y, z);
        add(l);
      };
      const roomName = (text, x, y, z, color = T.ui["--gold"]) => {
        const l = label(text, { kind: "room", color, size: 0.7, plate: T.ui["--card"] + "dd", edge: color + "88", font: `800 44px "${kit.FONT}", sans-serif` });
        l.position.set(x, y, z);
        add(l);
      };
      const real = (id, fit, x, z, ry = 0, y = 0) => {
        const m = envModel(id, fit);
        if (!m) return false;
        m.position.set(x, y, z);
        m.rotation.y = ry;
        add(m);
        return true;
      };
      // encaustic cement tiles (gạch bông), a pattern per floor
      const tiles = (w, d, k) =>
        keep(`streetTile${k % 3}x${Math.round(w)}x${Math.round(d)}`, () =>
          toon(0xffffff, {
            map: tex(
              64,
              64,
              (g) => {
                const [bg, fg] = [
                  ["#efe9dc", "#c9736a"],
                  ["#f1e4c8", "#7fa8a0"],
                  ["#ece6f0", "#8a7fb0"],
                ][k % 3];
                g.fillStyle = bg;
                g.fillRect(0, 0, 64, 64);
                g.fillStyle = fg;
                for (const [cx, cy] of [
                  [0, 0],
                  [64, 0],
                  [0, 64],
                  [64, 64],
                  [32, 32],
                ]) {
                  g.beginPath();
                  g.arc(cx, cy, 14, 0, Math.PI * 2);
                  g.fill();
                }
                g.strokeStyle = fg;
                g.lineWidth = 3;
                g.strokeRect(1.5, 1.5, 61, 61);
              },
              [w / 1.2, d / 1.2],
            ),
          }),
        );
      const bars = keep("streetBars", () =>
        toon(0x2b2b33, {
          transparent: true,
          alphaTest: 0.5,
          side: THREE.DoubleSide,
          map: tex(64, 32, (g) => {
            g.clearRect(0, 0, 64, 32);
            g.fillStyle = "#fff";
            for (let i = 0; i < 64; i += 8) g.fillRect(i, 0, 2, 32);
            g.beginPath();
            g.lineWidth = 2;
            g.strokeStyle = "#fff";
            for (let i = 0; i < 64; i += 16) g.arc(i + 8, 16, 7, 0, Math.PI * 2);
            g.stroke();
          }),
        }),
      );
      const board = (text, x, y, w, bg) =>
        add(
          B(w, 0.8, 0.12, x, y, 0.08, toon(0x2b2b33)),
          M(
            G.plane,
            keep(
              `streetBoard${text}`,
              () =>
                new THREE.MeshBasicMaterial({
                  map: tex(512, 80, (g, cw, ch) => {
                    g.fillStyle = bg;
                    g.fillRect(0, 0, cw, ch);
                    g.fillStyle = "#fff";
                    g.font = `900 52px "${kit.FONT}", sans-serif`;
                    g.textAlign = "center";
                    g.fillText(text.toUpperCase(), cw / 2, 60);
                  }),
                }),
            ),
            [x, y + 0.4, 0.15],
            [w - 0.1, 0.72, 1],
          ),
        );
      // ── the morning: bright sky light, warm ground ──
      scene.background = new THREE.Color(0xcfe3f2);
      scene.fog = new THREE.Fog(0xcfe3f2, 90, 200);
      hemi.color.setHex(0xffffff);
      hemi.groundColor.setHex(0xe6d2b0);
      // the pavement: the walkway along the houses, deep enough for the kerb's motorbikes, trees and the tea stall
      add(M(G.box, realMat("pavement", x1 - x0 + 6, SIDE), [(x0 + x1) / 2, -0.05, SIDE / 2], [x1 - x0 + 6, 0.1, SIDE]));
      add(B(x1 - x0 + 6, 0.16, 0.25, (x0 + x1) / 2, -0.06, SIDE + 0.1, conc));
      // ── every house: floors, walls, the stair, balconies, the front, the roof ──
      const decks = [],
        stairs = [];
      for (const h of houses) {
        const { x0: a, x1: b, mid, zb, F } = h,
          w = b - a,
          D = -zb,
          top = F * FH,
          paint = toon(h.paint),
          climb = h !== sta;
        // the back wall, the side walls: down to the pavement on the ground floor, out to the balcony upstairs
        add(B(w, top + 0.9, 0.3, mid, 0, zb - 0.15, cream));
        for (const sx of [a + 0.15, b - 0.15]) add(B(0.3, FH, D, sx, 0, zb / 2, paint), B(0.3, top - FH + 0.9, D + BAL, sx, FH, (zb + BAL) / 2, paint));
        const core = climb
          ? switchback(kit, add, {
              x0: a + 0.3,
              x1: b - 0.3,
              zB: zb,
              levels: Array.from({ length: F }, (_, k) => k * FH),
              lnd: 1.1,
              wall: cream,
              step: tiles(1, 1, 0),
              rail: iron,
              glass: gl,
            })
          : null;
        if (core) stairs.push(...core.stairs);
        for (let k = 0; k < F; k++) {
          const y = k * FH;
          // the floor: cement tiles in the rooms; upstairs the slab under them, open over the flights
          add(
            walkOn(
              M(
                G.box,
                tiles(w - 0.6, core ? -core.zCore : D, k + (h.i ?? 0)),
                [mid, y + 0.01, core ? core.zCore / 2 : zb / 2],
                [w - 0.6, 0.02, core ? -core.zCore : D],
              ),
            ),
          );
          if (k > 0) {
            const rects = core
              ? [
                  { x0: a, z0: core.zCore, x1: b, z1: BAL, y },
                  ...core.landings(y),
                  ...(k === F - 1 ? [{ x0: core.xs0, z0: core.bands[k % 2][0] - 0.1, x1: core.xs1, z1: core.bands[k % 2][1] + 0.1, y }] : []),
                ]
              : [{ x0: a, z0: zb, x1: b, z1: BAL, y }];
            if (core) decks.push(...rects);
            for (const r of rects)
              add(Object.assign(walkOn(B(r.x1 - r.x0, SLAB, r.z1 - r.z0, (r.x0 + r.x1) / 2, y - SLAB, (r.z0 + r.z1) / 2, conc)), { castShadow: false }));
            // the balcony: tiles, a wrought-iron rail, pots of flowers at its ends
            add(walkOn(M(G.box, tiles(w - 0.6, BAL, 1), [mid, y + 0.01, BAL / 2], [w - 0.6, 0.02, BAL])));
            add(
              B(w - 0.6, 0.95, 0.04, mid, y + 0.05, BAL - 0.05, bars),
              B(w - 0.6, 0.07, 0.1, mid, y + 1.0, BAL - 0.05, iron),
              B(w - 0.6, 0.06, 0.08, mid, y, BAL - 0.05, iron),
            );
            for (const sx of [a + 0.8, b - 0.8])
              add(
                B(0.45, 0.35, 0.35, sx, y + 0.02, BAL - 0.35, toon(0xb5573a)),
                M(G.sph, toon([0x4c9f6f, 0xff8fa3, 0x6dbb72][(k + h.x0) & 1 ? 0 : 2]), [sx, y + 0.6, BAL - 0.35], [0.32, 0.3, 0.32]),
              );
          }
          // the ceiling under the next floor, a fan turning slowly in the morning heat
          const cd = core ? -core.zCore : D; // the ceiling stops at the stairwell, open over the flights
          add(M(G.plane, realMat("ceiling", w - 0.6, cd), [mid, y + FH - SLAB - 0.01, -cd / 2], [w - 0.6, cd, 1], [Math.PI / 2, 0, 0]));
          add(B(0.05, 0.5, 0.05, mid - 1.2, y + FH - SLAB - 0.5, -2.4, iron));
          for (let f = 0; f < 3; f++) {
            const bl = B(
              1.3,
              0.03,
              0.22,
              mid - 1.2 + Math.cos((f * 2 * Math.PI) / 3) * 0.65,
              y + FH - SLAB - 0.55,
              -2.4 + Math.sin((f * 2 * Math.PI) / 3) * 0.65,
              wood,
            );
            bl.rotation.y = (-f * 2 * Math.PI) / 3;
            add(bl);
          }
          add(B(0.5, 0.5, 0.04, b - 0.32, y + 2.2, -3.2, toon(0xf4f1ea)), B(0.04, 0.5, 0.42, b - 0.32, y + 2.2, -3.2, toon(0xd9534f)));
        }
        // the ground floor's front: pillars, a lintel with the rolled-up shutter and the shop sign
        add(B(w, FH - 3.1 - SLAB, 0.3, mid, 3.1, -0.15, paint), B(w - 0.6, 0.22, 0.4, mid, 2.85, -0.35, toon(0x9aa0a8)));
        // the roof: a flat slab with a parapet, a tiled eave over the top balcony, the water tank, the solar heater
        add(B(w, SLAB, D + BAL, mid, top - SLAB, (zb + BAL) / 2, conc), B(w, 0.9, 0.2, mid, top, BAL - 0.1, paint));
        {
          const eave = B(
            w + 0.3,
            0.12,
            1.9,
            mid,
            top + 0.45,
            BAL - 0.2,
            keep("streetRoofTile", () =>
              toon(0xffffff, {
                map: tex(
                  32,
                  32,
                  (g) => {
                    g.fillStyle = "#b5573a";
                    g.fillRect(0, 0, 32, 32);
                    g.fillStyle = "#8e3f28";
                    for (let i = 0; i < 32; i += 8) g.fillRect(0, i, 32, 2);
                    for (let i = 0; i < 32; i += 6) g.fillRect(i, 0, 1, 32);
                  },
                  [6, 2],
                ),
              }),
            ),
          );
          eave.rotation.x = 0.42;
          add(eave);
        }
        if (h !== sta) {
          for (const s of [-1, 1]) add(B(0.1, 0.9, 1.1, mid - 1.8 + s * 0.6, top, zb + 2.2, toon(0x8d8d99)));
          add(M(G.cyl, toon(0xdfe3e8), [mid - 1.8, top + 1.35, zb + 2.2], [0.55, 1.9, 0.55], [0, 0, Math.PI / 2]));
          const sol = B(2.0, 0.08, 1.2, mid + 1.8, top + 0.8, zb + 2.6, toon(0x27406b));
          sol.rotation.x = -0.5;
          add(sol, B(0.06, 0.8, 0.06, mid + 1.8, top, zb + 2.0, iron));
          real("potted_plant_02", { h: 1.0 }, b - 0.8, zb + 0.8, 0, top);
        }
      }
      // ── the café at the head of the row (the lobby), the PM's office over it ──
      {
        const { x0: a, x1: b, mid } = cafe;
        board("Cà phê sảnh", mid, 3.05, cafe.w - 1.0, "#3f7d5c");
        add(B(0.7, 1.0, 4.0, a + 0.8, 0, -3.4, wood, 0.02), B(0.8, 0.06, 4.1, a + 0.8, 1.0, -3.4, toon(0xc79a66)));
        add(B(0.4, 0.45, 0.35, a + 0.8, 1.06, -4.6, toon(0x23232b)), B(0.08, 0.06, 0.02, a + 0.8, 1.35, -4.4, glow(0x3ecf8e)));
        add(B(0.04, 1.2, 2.2, a + 0.32, 1.6, -3.4, toon(0x2b2b33)));
        for (let k = 0; k < 4; k++) add(B(0.02, 0.06, 1.5 - (k % 2) * 0.4, a + 0.35, 2.4 - k * 0.22, -3.4, glow(0xf1ece4)));
        for (const [tx, tz] of [
          [mid + 0.6, -3.4],
          [mid + 2.8, -1.6],
          [mid - 0.6, -1.4],
        ]) {
          add(M(G.cyl, toon(0xc79a66), [tx, 0.6, tz], [0.5, 0.05, 0.5]), M(G.cyl, iron, [tx, 0.3, tz], [0.05, 0.6, 0.05]));
          for (const s of [-1, 1]) add(M(G.cyl, toon(s > 0 ? 0xd9534f : 0x4f8cff), [tx + s * 0.75, 0.22, tz], [0.2, 0.44, 0.2]));
        }
        real("fern_02", { h: 0.9 }, b - 0.8, -0.6);
        WK.zones.push({ name: "Sảnh", x0: a, z0: zB, x1: b, z1: 0, y: 0 });
        // upstairs: the PM's office, a desk facing the balcony, shelves, a plant
        const y = FH,
          g = new THREE.Group();
        add(B(1.8, 0.74, 0.8, mid, y, -4.0, wood, 0.02));
        real("steel_frame_shelves_03", { h: 1.9 }, b - 1.0, -5.0, -Math.PI / 2, y);
        real("potted_plant_01", { h: 1.4 }, a + 0.9, -0.6, 0, y);
        g.position.set(mid, y, -2.4);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3(0, 0, 0.8);
        WK.zones.push({ name: "Phòng PM", x0: a, z0: zB, x1: b, z1: BAL, y });
        sign("Phòng PM", mid, y + 3.3, -0.4);
      }
      // ── the station house at the end: the Monitor room below, the server room above, the antenna on top ──
      {
        const { x1: b, mid, zb } = sta,
          y = FH;
        board("Trạm Monitor", mid, 3.05, sta.w - 1.0, "#27406b");
        add(B(sta.w - 0.6, 2.8, 0.05, mid, y + 0.3, -0.05, gl));
        for (let r = 0; r < 4; r++) {
          add(B(1.1, 2.6, 0.9, mid - 3 + r * 2, y, zb + 1.2, toon(0x2f3340)));
          for (let l = 0; l < 6; l++) add(B(0.7, 0.05, 0.02, mid - 3 + r * 2, y + 0.4 + l * 0.34, zb + 1.66, glow((r + l) % 2 ? 0x3ecf8e : 0x5ad1ff)));
        }
        sign("Phòng máy chủ", mid, y + 3.3, -0.4);
        const top = sta.F * FH;
        add(M(G.cyl, toon(0x8d8d99), [b - 2.2, top + 2.5, zb / 2], [0.09, 5, 0.09]));
        for (let k = 0; k < 4; k++) add(B(1.8 - k * 0.3, 0.05, 0.05, b - 2.2, top + 2.4 + k * 0.6, zb / 2, toon(0x8d8d99)));
        add(M(G.sph, glow(0xff4455), [b - 2.2, top + 5.1, zb / 2], [0.16, 0.16, 0.16]));
        const dish = M(G.sph, toon(0xf4f1ea), [mid - 2, top + 1.6, zb / 2], [1.1, 0.35, 1.1]);
        dish.rotation.set(0.7, 0, 0.3);
        add(dish, M(G.cyl, toon(0x8d8d99), [mid - 2, top + 0.7, zb / 2], [0.08, 1.4, 0.08]));
      }
      // ── the street furniture: trees with whitewashed trunks, motorbikes at the kerb, poles, wires and lanterns ──
      const kerb = SIDE - 0.6;
      const treeAt = (tx) => {
        add(M(G.cyl, toon(0x6b4a2f), [tx, 1.4, kerb], [0.2, 2.8, 0.2]), M(G.cyl, toon(0xf4f1ea), [tx, 0.4, kerb], [0.22, 0.8, 0.22]));
        for (const [dx, dy, dz, r] of [
          [0, 3.4, 0, 1.3],
          [0.8, 3.0, 0.3, 0.9],
          [-0.7, 3.1, -0.2, 1.0],
        ])
          add(M(G.sph, toon(0x4f9a5c), [tx + dx, dy, kerb + dz], [r, r * 0.85, r]));
      };
      const scooter = (sx, c, ry) => {
        const g = new THREE.Group();
        g.position.set(sx, 0, SIDE - 1.3); // parked square to the kerb, nose to the street
        g.rotation.y = Math.PI / 2 + ry;
        for (const s of [-1, 1]) g.add(M(G.cyl, toon(0x1c1c22), [s * 0.62, 0.3, 0], [0.3, 0.14, 0.3], [Math.PI / 2, 0, 0]));
        g.add(M(G.box, toon(c), [0, 0.45, 0], [1.0, 0.3, 0.36]), M(G.box, toon(0x23232b), [-0.25, 0.68, 0], [0.6, 0.14, 0.34]));
        const fork = M(G.box, toon(c), [0.52, 0.7, 0], [0.14, 0.8, 0.3]);
        fork.rotation.z = -0.25;
        g.add(fork, M(G.box, toon(0x23232b), [0.64, 1.1, 0], [0.08, 0.06, 0.7]));
        add(g);
      };
      const yd = { x: reps.length ? reps[0].mid : cafe.mid + 6, w: 7, d: 3.4 };
      const free = (x) => Math.abs(x - yd.x) > yd.w / 2 + 1.2;
      const poles = [];
      for (let x = x0 + 3; x < x1 - 2; x += 14) poles.push(x);
      for (const px of poles) {
        add(
          M(G.cyl, toon(0x9a9aa4), [px, 5, kerb], [0.14, 10, 0.14]),
          B(2.0, 0.1, 0.1, px, 8.6, kerb, toon(0x5a4636)),
          B(0.5, 0.7, 0.4, px, 6.6, kerb - 0.25, toon(0x8d8d99)),
        );
      }
      for (let k = 0; k < poles.length - 1; k++) {
        const a = poles[k],
          b = poles[k + 1];
        for (let wi = 0; wi < 5; wi++) {
          const pts = [];
          for (let n = 0; n <= 12; n++) {
            const u = n / 12;
            pts.push(new THREE.Vector3(a + (b - a) * u, 8.5 - wi * 0.12 - Math.sin(u * Math.PI) * (0.6 + wi * 0.15), kerb + (wi - 2) * 0.12));
          }
          add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0x23232b })));
        }
        for (let n = 1; n < 9; n++) {
          const u = n / 9;
          add(
            M(
              G.sph,
              glow([0xff5a5a, 0xffc94a, 0xff8fb8, 0x4fd0c0, 0xff9a4a][(n + k) % 5]),
              [a + (b - a) * u, 7.4 - Math.sin(u * Math.PI) * 0.8, kerb - 0.6],
              [0.22, 0.3, 0.22],
            ),
          );
        }
      }
      const SC = [0xd9534f, 0x4f8cff, 0xf4f1ea, 0x3ecf8e, 0xf2c14e, 0x23232b];
      let si = 0;
      for (let x = x0 + 6; x < x1 - 2; x += 7) {
        if (!free(x)) continue;
        if (si % 3 === 1) treeAt(x);
        else {
          scooter(x - 0.6, SC[si % SC.length], 0.2);
          scooter(x + 0.6, SC[(si + 3) % SC.length], -0.2);
        }
        si++;
      }
      return {
        lobbyX: cafe.x0,
        stationX: sta.mid - st.SW / 2,
        stationZ: -st.SD / 2 - 0.2,
        room: () => null,
        yardX: yd.x,
        yardZ: GAP + 0.4 + yd.d / 2,
        yardW: yd.w,
        yardD: yd.d,
        yardName: "Quán trà đá",
        open: true,
        ceiling: FH - SLAB,
        ceilingAt: (y) => Math.round(y / FH) * FH + FH - SLAB,
        dir: [0.35, 0.45, 1],
        pmFace: 0,
        stationFloor: (w, d) => tiles(w, d, 2),
        decks,
        stairs,
        rooms() {
          let look = 0;
          for (const h of reps) {
            const { p, mid, hue } = h,
              name = p.proj.name,
              hx = "#" + new THREE.Color(hue).lerp(new THREE.Color(0xffffff), 0.3).getHexString(),
              wts = p.proj.worktrees;
            board(name, mid, 3.05, h.w - 1.0, hx);
            for (let k = 0; k < h.F; k++) {
              const y = k * FH,
                wt = wts[k];
              if (!wt) {
                // a house of one worktree: its upper storey is the team's meeting room
                add(B(3.4, 0.74, 1.4, mid, y, -2.8, wood, 0.02), B(2.4, 1.2, 0.05, mid, y + 1.3, -5.4, toon(0xf4f1ea)));
                for (const s of [-1, 1]) for (const d of [-0.9, 0.9]) add(B(0.45, 0.45, 0.45, mid + d, y, -2.8 + s * 1.1, toon(0x3f7d5c)));
                sign(`${name} · phòng họp`, mid, y + 3.2, -0.6);
                continue;
              }
              const n = Math.max(1, wt.agents.length),
                C2 = new THREE.Group();
              C2.position.set(mid - ((n - 1) * SLOT) / 2, y, -4.3); // facing the street
              add(C2);
              C2.userData.wt = wt.name;
              anchors.set(wt.name, C2);
              wt.agents.forEach((a) => ((a.branch = wt.branch), (a.room = name)));
              wt.agents.forEach((a, j) => {
                a.helperAt = (q) => (q === 0 ? [1.7, 0] : [((q - 1) % 3) * 1.1 - 1.1, 1.5 + 1.15 * Math.floor((q - 1) / 3)]);
                addAgent(T, a, C2, j * SLOT, 0, false, look + j * 5);
              });
              look += 4;
              sign(`${wt.name}  ·  ${wt.branch}`, mid, y + 3.2, -0.6);
              wt.ports.forEach(([port, cmd], pi) => {
                const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                l.position.set(h.x0 + 0.6, y + 1.6 - pi * 0.5, -4.3);
                kit.world.add(l);
              });
            }
            // the ancestors' altar high on the ground floor's wall, a cat by the door
            add(B(1.0, 0.06, 0.4, h.x0 + 0.55, 2.4, -2.0, toon(0xb33a2a)), B(0.6, 0.5, 0.3, h.x0 + 0.5, 2.46, -2.0, toon(0xd9534f)));
            const cat = kitProp(T, "pet");
            cat.position.set(h.x1 - 1.0, 0, -0.6);
            add(cat);
            roomName(name, mid, h.F * FH + 1.6, 0, hx);
            kit.roomCenters.push({ name, pos: new THREE.Vector3(mid, 0.6, GAP / 2), zoom: Math.min(1.5, 24 / h.w) });
            WK.zones.push({ name, x0: h.x0, z0: zB, x1: h.x1, z1: 0 }); // every storey of the house
            spots.set(name, {
              coffee: new THREE.Vector3(h.x1 - 1.4, 0, -0.8),
              cat: cat.position.clone().add(new THREE.Vector3(-0.6, 0, 0)),
              catObj: cat,
              sofa: [new THREE.Vector3(mid - 0.8, 0, -1.0), new THREE.Vector3(mid + 0.8, 0, -1.0)],
            });
          }
          roomName("Cà phê · sảnh", cafe.mid, cafe.F * FH + 1.6, 0);
          roomName("Trạm Monitor", sta.mid, sta.F * FH + 1.6, 0, "#5ad1ff");
          WK.zones.push({ name: "Lối đi", x0: x0 - 3, z0: 0, x1: x1 + 3, z1: SIDE, y: 0 });
        },
        // the iced-tea stall on the pavement: a low table, plastic stools, the big jug; background sessions sit here
        yard(T2, R, LWd, LDp) {
          R.add(B(1.6, 0.42, 0.7, 0, 0, 0, toon(0x4f8cff)), B(1.7, 0.04, 0.8, 0, 0.42, 0, toon(0xf4f1ea)));
          R.add(M(G.cyl, toon(0xd9534f), [2.6, 1.1, -0.9], [0.32, 0.6, 0.32]), M(G.cyl, toon(0xf4f1ea), [2.6, 1.45, -0.9], [0.34, 0.1, 0.34]));
          R.add(B(1.2, 0.8, 0.6, 2.6, 0, -0.9, toon(0x8a5f3c)));
          for (let k = 0; k < 6; k++) R.add(M(G.cyl, glow(0xe9d9a8), [-0.6 + k * 0.24, 0.5, 0.1], [0.05, 0.12, 0.05]));
          for (const [sx, sz, c] of [
            [-1.4, 0.5, 0xd9534f],
            [1.4, 0.5, 0x4f8cff],
            [0, 1.0, 0xd9534f],
            [-0.7, -0.8, 0x4f8cff],
            [0.7, -0.8, 0xf2c14e],
            [-2.6, 0.3, 0x3ecf8e],
          ])
            R.add(B(0.38, 0.3, 0.38, sx, 0, sz, toon(c)));
          const l = label("Trà đá · chạy nền", {
            kind: "sign",
            size: 0.3,
            color: T2.ui["--text"],
            plate: T2.ui["--card"] + "ee",
            edge: T2.ui["--gold"] + "88",
          });
          l.position.set(0, 2.4, 0);
          R.add(l);
          kit.yard.forEach((a) => (a.room = "yard"));
          kit.yard.forEach((a, i) => addAgent(T2, a, R, -2.4 + (i % 4) * 1.6, 1.0 + Math.floor(i / 4) * 0.9, true, 40 + i));
        },
        // the café's front: the courier waits by its door
        lobby(T2) {
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(cafe.mid, 0.6, -1.0), zoom: 1.5 });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, cafe.mid + 2.0, -0.8);
        },
      };
    },
  };
};
