// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";

// Draft M4 (docs/ui-sandbox/2026-11-17-office-layouts.html, "Đập thủy điện dữ liệu"), with live data: a data fortress in
// a mountain gorge. A river runs from the dam at the back towards the front; each project has a terrace cut into the
// cliff on one bank or the other, the next one a storey higher towards the dam, with its machine hall against the rock
// and its agents in the yard in front of it under tall lights, facing the river; a worktree is a stretch of the yard.
// Stone stairs climb the river's edge from terrace to terrace, and on to the crest of the dam, where the control
// gallery is the Monitor room. The bridge across the river at the front is the lobby, the guard post beside it the PM's
// room; background sessions sit on the boat dock on the reservoir behind the dam.
export default (kit) => {
  const { G, M, WK, addAgent, anchors, envModel, glow, hemi, keep, kitProp, label, makeCourier, realMat, scene, spots, tex, toon } = kit;
  return {
    name: "Đập thủy điện",
    env: ["rock_moss_set_01", "potted_plant_02", "painted_wooden_bench", "fern_02", "utility_box_01"],
    layout({ T, plans, st, GAP }) {
      const SLOT = 3.2,
        WG = 1.6,
        EDGE = 1.4,
        RW = 14, // the river
        TD = 12, // a terrace's depth, from the cliff to the river
        HALL = 5,
        RS = 1.6, // the stairs' strip along the river's edge
        RISE = 3.0,
        Y1 = 2.4,
        PER = 1.6, // stairs run this far for each unit they climb
        CD = st.SD + 2.4, // the crest's depth
        ZF = -1, // where the banks rise from the road along the front
        HUE = [0x4f8cff, 0xf59e42, 0x2bb7a3, 0xe5669a, 0x8fb83a, 0x7c7cf5];
      const terr = plans.map((p, i) => {
        const wts = p.proj.worktrees.map((wt) => ({ wt, w: Math.max(1, wt.agents.length) * SLOT }));
        return {
          p,
          i,
          s: i % 2 ? 1 : -1,
          hue: HUE[i % HUE.length],
          wts,
          len: Math.max(12, wts.reduce((a, g) => a + g.w, 0) + WG * Math.max(0, wts.length - 1) + 2 * EDGE),
        };
      });
      const banks = [-1, 1].map((s) => ({ s, ts: terr.filter((t) => t.s === s), xr: (s * RW) / 2, xo: s * (RW / 2 + TD) }));
      for (const b of banks) b.ts.forEach((t, j) => (t.y = Y1 + RISE * j));
      const HC = Math.max(Y1, ...terr.map((t) => t.y)) + RISE; // the crest
      // along each bank from the front: stairs up, a terrace, stairs up, ... and the last stairs up to the crest
      for (const b of banks) {
        let z = ZF,
          y = 0;
        b.steps = [];
        for (const t of b.ts) {
          b.steps.push({ z1: z, z0: z - (t.y - y) * PER, ylo: y, yhi: t.y });
          z -= (t.y - y) * PER;
          Object.assign(t, { z1: z, z0: z - t.len });
          z -= t.len;
          y = t.y;
        }
        b.end = z - (HC - y) * PER;
        b.top = y;
      }
      const zC1 = Math.min(...banks.map((b) => b.end)); // the crest's downstream edge
      for (const b of banks) {
        const t = b.ts.at(-1);
        if (t) ((t.z0 -= b.end - zC1), (t.len = t.z1 - t.z0)); // the shorter bank's top terrace runs on to the dam
        b.steps.push({ z1: t ? zC1 + (HC - b.top) * PER : ZF, z0: zC1, ylo: b.top, yhi: HC }); // a bank without terraces climbs all the way
        b.rx0 = Math.min(b.xr, b.xr + b.s * RS); // the strip on the bank's side of the river's edge
        b.rx1 = Math.max(b.xr, b.xr + b.s * RS);
      }
      const zC0 = zC1 - CD,
        XW = RW / 2 + TD, // the crest's half width
        DK = 6; // the dock behind the crest
      // ── helpers ──
      const add = (...m) => kit.world.add(...m);
      const mt = (c) => (typeof c === "number" ? toon(c) : c);
      const B = (w, h, d, x, y, z, c, ink = 0) => M(G.box, mt(c), [x, y + h / 2, z], [w, h, d], [0, 0, 0], ink);
      const walkOn = (m) => ((m.userData.walk = true), m);
      const steel = toon(0x3a3d46),
        conc = toon(0xc9c4ba),
        gl = glow(0xcfe6ff, { transparent: true, opacity: 0.2, depthWrite: false, side: THREE.DoubleSide });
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
      const rock = (w, h) =>
        keep(`damRock${Math.round(w)}x${Math.round(h)}`, () =>
          toon(0xffffff, {
            map: tex(
              64,
              64,
              (g) => {
                // weathered granite: blotches of grey and brown, a few cracks
                g.fillStyle = "#7d7468";
                g.fillRect(0, 0, 64, 64);
                for (let k = 0; k < 60; k++) {
                  g.fillStyle = ["#6b6358", "#8e8578", "#5f584e", "#857a6a"][k % 4];
                  g.beginPath();
                  g.ellipse((k * 37) % 64, (k * 23 + k * k) % 64, 3 + (k % 5) * 2, 2 + (k % 3) * 1.5, k, 0, Math.PI * 2);
                  g.fill();
                }
                g.strokeStyle = "#4a443c";
                g.lineWidth = 1;
                for (let k = 0; k < 5; k++) {
                  g.beginPath();
                  g.moveTo((k * 13) % 64, 0);
                  g.lineTo(((k * 13) % 64) + 6, 30);
                  g.lineTo(((k * 13) % 64) - 3, 64);
                  g.stroke();
                }
              },
              [Math.max(1, w / 4), Math.max(1, h / 4)],
            ),
          }),
        );
      const water = (w, d) =>
        keep(`damWater${Math.round(w)}x${Math.round(d)}`, () =>
          toon(0xffffff, {
            map: tex(
              64,
              64,
              (g) => {
                g.fillStyle = "#3f86b8";
                g.fillRect(0, 0, 64, 64);
                g.strokeStyle = "#7fb8dc";
                g.lineWidth = 2;
                for (let k = 0; k < 8; k++) {
                  g.beginPath();
                  g.moveTo((k * 23) % 64, (k * 41) % 64);
                  g.quadraticCurveTo(((k * 23) % 64) + 6, ((k * 41) % 64) - 3, ((k * 23) % 64) + 12, (k * 41) % 64);
                  g.stroke();
                }
              },
              [w / 8, d / 8],
            ),
          }),
        );
      // ── a clear mountain morning ──
      scene.background = new THREE.Color(0xcfe6ff);
      scene.fog = new THREE.Fog(0xcfe6ff, 120, 260);
      hemi.color.setHex(0xffffff);
      hemi.groundColor.setHex(0x8fa88f);
      const zBack = zC0 - DK - 14,
        zFront = GAP + 14,
        XO = XW + 10; // the cliffs' outer edge
      // the river from the foot of the dam to the front, the lowlands either side of it at the front
      add(M(G.box, water(RW, zFront - zC1), [0, -1.5, (zC1 + zFront) / 2], [RW, 0.1, zFront - zC1]));
      for (const s of [-1, 1])
        add(
          walkOn(
            M(
              G.box,
              toon(0xffffff, { map: kit.floorTex(["#5f8a4a", "#6a9a52", "grass"], [4, 3]) }),
              [(s * (RW / 2 + XO)) / 2, -1.2, (ZF + zFront) / 2],
              [XO - RW / 2, 2.4, zFront - ZF],
            ),
          ),
        );
      // the road along the front, across the bridge
      add(walkOn(M(G.box, realMat("asphalt", 2 * XO, GAP + 2), [0, -0.05, (ZF + GAP + 1) / 2], [2 * XO, 0.1, GAP + 2])));
      for (const s of [-1, 1])
        add(B(RW, 0.08, 0.15, 0, 0, s < 0 ? ZF + 0.08 : GAP + 0.92, steel), B(RW, 1.0, 0.04, 0, 0.08, s < 0 ? ZF + 0.08 : GAP + 0.92, gl));
      add(B(RW, 1.5, GAP + 2, 0, -1.6, (ZF + GAP + 1) / 2, conc));
      // ── each bank: the rock under its terraces, the cliff behind them, the stairs at the river's edge ──
      const decks = [],
        stairs = [];
      for (const b of banks) {
        const { s, xr, xo } = b,
          bx = (xr + xo) / 2;
        // the cliff behind the halls, its top uneven
        for (let z = ZF, k = 0; z > zC0 - 2; z -= 9, k++) {
          const h = HC + 6 + ((k * 7) % 5) * 1.6;
          add(B(XO - XW, h + 2, 9.2, (s * (XW + XO)) / 2, -2, z - 4.5, rock(9, h)));
        }
        for (const t of b.ts) {
          add(walkOn(B(TD, t.y + 2, t.len, bx, -2, (t.z0 + t.z1) / 2, rock(t.len, t.y))));
          add(walkOn(M(G.box, realMat("pavement", TD - RS, t.len), [bx + (s * RS) / 2, t.y + 0.01, (t.z0 + t.z1) / 2], [TD - RS, 0.02, t.len])));
          decks.push({ x0: Math.min(xr, xo), z0: t.z0, x1: Math.max(xr, xo), z1: t.z1, y: t.y });
          // a rail along the river's edge, past the stairs
          add(B(0.06, 1.0, t.len, xr - s * 0.05, t.y, (t.z0 + t.z1) / 2, gl), B(0.08, 0.06, t.len, xr - s * 0.05, t.y + 1.0, (t.z0 + t.z1) / 2, steel));
        }
        for (const st2 of b.steps) {
          const len = st2.z1 - st2.z0,
            rise = st2.yhi - st2.ylo,
            n = Math.max(1, Math.round(rise / 0.2)),
            run = len / n,
            mz = (st2.z0 + st2.z1) / 2;
          // the rock under this stretch at the lower height, the stone steps on it in the strip by the river
          if (st2.ylo > 0) add(walkOn(B(TD, st2.ylo + 2, len, bx, -2, mz, rock(len, st2.ylo))));
          for (let k = 0; k < n; k++)
            add(walkOn(B(RS, rise / n, run + 0.02, (b.rx0 + b.rx1) / 2, st2.ylo + k * (rise / n), st2.z1 - (k + 0.5) * run, toon(0xa39b8e))));
          add(walkOn(B(RS, Math.max(0.1, st2.ylo + 2), len, (b.rx0 + b.rx1) / 2, -2, mz, rock(len, 2))));
          stairs.push({ x0: b.rx0, z0: st2.z0, x1: b.rx1, z1: st2.z1, y0: st2.yhi, y1: st2.ylo, alongZ: true });
          // the cliff's face beside the stairs, so the stairs never open onto the drop
          const wall = M(G.box, rock(len, rise), [b.rx0 + (b.rx1 - b.rx0) / 2 + s * (RS / 2 + 0.15), st2.ylo + 0.6, mz], [0.3, 1.2, len]);
          add(wall);
        }
      }
      // ── the dam: its body, the spillway down its face, the crest with its rails, the reservoir behind ──
      add(walkOn(B(2 * XO, HC + 2, CD, 0, -2, (zC0 + zC1) / 2, conc)));
      add(walkOn(M(G.box, realMat("concrete", 2 * XW, CD), [0, HC + 0.01, (zC0 + zC1) / 2], [2 * XW, 0.02, CD])));
      decks.push({ x0: -XW, z0: zC0, x1: XW, z1: zC1, y: HC });
      add(
        M(
          G.plane,
          keep(
            "damSpill",
            () =>
              new THREE.MeshBasicMaterial({
                map: tex(16, 64, (g) => {
                  const gr = g.createLinearGradient(0, 0, 0, 64);
                  gr.addColorStop(0, "#9fd0ee");
                  gr.addColorStop(1, "#f4fbff");
                  g.fillStyle = gr;
                  g.fillRect(0, 0, 16, 64);
                  g.fillStyle = "#ffffff88";
                  for (let x = 0; x < 16; x += 4) g.fillRect(x, 0, 1, 64);
                }),
              }),
          ),
          [0, (HC - 2) / 2 - 0.5, zC1 + 0.03],
          [RW * 0.6, HC, 1],
        ),
      );
      for (let k = 0; k < 14; k++)
        add(M(G.sph, toon(0xf4fbff), [-RW * 0.28 + (k % 7) * RW * 0.093, -1.2, zC1 + 0.8 + Math.floor(k / 7) * 0.9], [0.8, 0.4, 0.7]));
      // the crest's rails: on the downstream edge, open where the stairs arrive; on the reservoir's side, open at the dock
      {
        const gaps = banks.map((b) => [b.rx0 - 0.1, b.rx1 + 0.1]).sort((a, b) => a[0] - b[0]);
        let a = -XW;
        for (const [g0, g1] of [...gaps, [XW, XW]]) {
          if (g0 > a) add(B(g0 - a, 1.1, 0.06, (a + g0) / 2, HC, zC1 - 0.05, gl), B(g0 - a, 0.08, 0.1, (a + g0) / 2, HC + 1.1, zC1 - 0.05, steel));
          a = g1;
        }
        for (const [p, q] of [
          [-XW, -3],
          [3, XW],
        ])
          add(B(q - p, 1.1, 0.25, (p + q) / 2, HC, zC0 + 0.12, conc));
        for (let x = -XW + 3; x < XW; x += 8)
          add(M(G.cyl, steel, [x, HC + 2.2, zC0 + 0.3], [0.08, 4.4, 0.08]), M(G.sph, glow(0xfff1d0), [x, HC + 4.4, zC0 + 0.3], [0.25, 0.25, 0.25]));
        sign("Hành lang điều khiển · Monitor", 0, HC + 4.6, zC1 - 0.4, "#5ad1ff");
      }
      // the reservoir, its dock at the crest's height
      add(M(G.box, water(2 * XO, zC0 - zBack), [0, HC - 1.3, (zBack + zC0) / 2], [2 * XO, 0.1, zC0 - zBack]));
      add(walkOn(M(G.box, realMat("floor", 6, DK), [0, HC - 0.15, zC0 - DK / 2], [6, 0.3, DK])));
      decks.push({ x0: -3, z0: zC0 - DK, x1: 3, z1: zC0, y: HC });
      for (const s of [-1, 1]) add(B(0.06, 0.9, DK, s * 3, HC, zC0 - DK / 2, toon(0x6b4a2f)));
      for (const [bx, bz, c] of [
        [-6.2, zC0 - 3, 0xe5484d],
        [6.2, zC0 - 4, 0x4f8cff],
      ]) {
        add(M(G.sph, toon(c), [bx, HC - 1.1, bz], [0.9, 0.35, 2.2]), B(1.2, 0.1, 3.2, bx, HC - 0.9, bz, toon(0xd9bf94)));
      }
      // power pylons marching up the right cliff, their wires down to the dam
      {
        const pts = [
          [XO - 4, zC0 - 6],
          [XO - 4, zC1 + 20],
        ];
        for (const [x, z] of pts) {
          const top = HC + 18;
          for (const dx of [-1, 1])
            for (const dz of [-1, 1]) {
              const leg = M(G.box, steel, [x + dx * 0.8, top / 2 + HC / 2 + 3, z + dz * 0.8], [0.12, top - HC - 6, 0.12]);
              leg.rotation.set(dz * 0.06, 0, -dx * 0.06);
              add(leg);
            }
          add(B(5, 0.15, 0.15, x, top - 2, z, steel), B(3.4, 0.15, 0.15, x, top, z, steel));
        }
        for (const dx of [-2.4, 0, 2.4]) {
          const p = [];
          for (let n = 0; n <= 12; n++) {
            const u = n / 12;
            p.push(new THREE.Vector3(pts[0][0] + dx * (1 - u * 0.3), HC + 16 - Math.sin(u * Math.PI) * 3, pts[0][1] + (pts[1][1] - pts[0][1]) * u));
          }
          add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(p), new THREE.LineBasicMaterial({ color: 0x23232b })));
        }
      }
      // ── the guard post at the left end of the bridge: the PM's room ──
      {
        const ax = -RW / 2 - 9,
          bx = -RW / 2 - 1.6,
          az = GAP + 1.6,
          bz = GAP + 7.4,
          mx = (ax + bx) / 2,
          mz = (az + bz) / 2,
          door = bx - 1.2;
        for (const [a, b] of [
          [ax, door - 0.6],
          [door + 0.6, bx],
        ])
          add(B(b - a, 1.0, 0.15, (a + b) / 2, 0, az, conc), B(b - a, 0.12, 0.18, (a + b) / 2, 2.5, az, conc), B(b - a, 1.5, 0.04, (a + b) / 2, 1.0, az, gl));
        for (const x of [ax, bx]) add(B(0.15, 2.6, bz - az, x, 0, mz, conc));
        add(B(bx - ax, 1.0, 0.15, mx, 0, bz, conc), B(bx - ax, 0.12, 0.18, mx, 2.5, bz, conc));
        add(B(bx - ax, 1.5, 0.04, mx, 1.0, bz, gl)); // windows all round, open at the door
        add(B(1.6, 0.74, 0.8, mx - 0.8, 0, bz - 1.0, toon(0x8a5f3c), 0.02));
        real("potted_plant_02", { h: 1.1 }, ax + 0.6, bz - 0.6);
        // a red and white barrier arm across the lowland path
        add(B(0.3, 1.0, 0.3, bx + 0.5, 0, az - 0.2, toon(0xd9534f)));
        sign("Phòng PM · trạm gác", mx, 3.1, az);
        const g = new THREE.Group();
        g.position.set(mx, 0, mz);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3(door - mx, 0, az + 1.0 - mz);
        WK.zones.push({ name: "Phòng PM", x0: ax, z0: az, x1: bx, z1: bz });
      }
      return {
        lobbyX: -RW / 2,
        stationX: -st.SW / 2,
        stationY: HC,
        stationZ: (zC0 + zC1) / 2,
        room: () => null,
        yardX: 0,
        yardY: HC,
        yardZ: zC0 - DK / 2,
        yardW: 5.6,
        yardD: DK - 0.6,
        yardName: "Bến thuyền hồ chứa",
        open: true,
        dir: [0.32, 0.6, 1.0],
        pmFace: Math.PI,
        stationFloor: (w, d) => realMat("concrete", w, d),
        decks,
        stairs,
        // the river and the rock: walked only on the road, the lowlands, the terraces and the stairs
        blocked: () => [
          { x0: -RW / 2, z0: GAP + 1, x1: RW / 2, z1: 300 },
          { x0: -RW / 2, z0: -300, x1: RW / 2, z1: ZF },
          { x0: -300, z0: -300, x1: banks[0].rx0, z1: ZF },
          { x0: banks[1].rx1, z0: -300, x1: 300, z1: ZF },
        ],
        rooms() {
          let look = 0;
          for (const t of terr) {
            const { p, s, y, hue } = t,
              b = banks[s < 0 ? 0 : 1],
              name = p.proj.name,
              hx = "#" + new THREE.Color(hue).lerp(new THREE.Color(0xffffff), 0.3).getHexString(),
              hf = b.xo - s * HALL, // the hall's front
              mz = (t.z0 + t.z1) / 2;
            // the machine hall against the cliff: concrete, a glass front lit by the racks inside, units on its roof
            add(B(HALL, 4.6, t.len, b.xo - (s * HALL) / 2, y, mz, conc));
            add(
              M(
                G.plane,
                keep(
                  "damRacks",
                  () =>
                    new THREE.MeshBasicMaterial({
                      map: tex(
                        64,
                        32,
                        (g) => {
                          g.fillStyle = "#1c2530";
                          g.fillRect(0, 0, 64, 32);
                          for (let c = 0; c < 8; c++)
                            for (let r = 0; r < 6; r++) {
                              g.fillStyle = (c + r) % 3 ? "#3ecf8e" : "#5ad1ff";
                              g.fillRect(c * 8 + 2, r * 5 + 2, 4, 1.5);
                            }
                        },
                        [4, 1],
                      ),
                    }),
                ),
                [hf - s * 0.02, y + 1.9, mz],
                [t.len - 1.0, 2.8, 1],
                [0, (-s * Math.PI) / 2, 0],
              ),
            );
            for (let z = t.z0 + 2; z < t.z1 - 1; z += 4) add(B(1.4, 0.8, 1.4, b.xo - (s * HALL) / 2, y + 4.6, z, toon(0x8d939c)));
            roomName(name, b.xo - (s * HALL) / 2, y + 6.6, mz, hx);
            // the yard in front of it, a stretch per worktree, agents facing the river under tall lights
            let z = t.z1 - EDGE;
            t.wts.forEach((g, j) => {
              const { wt } = g,
                C2 = new THREE.Group();
              C2.position.set(hf - s * 1.6, y, s < 0 ? z - SLOT / 2 : z - g.w + SLOT / 2);
              C2.rotation.y = s < 0 ? Math.PI / 2 : -Math.PI / 2;
              add(C2);
              C2.userData.wt = wt.name;
              anchors.set(wt.name, C2);
              wt.agents.forEach((a) => ((a.branch = wt.branch), (a.room = name)));
              wt.agents.forEach((a, k) => {
                a.helperAt = (q) => (q === 0 ? [1.7, 0] : [((q - 1) % 3) * 1.1 - 1.1, 1.5 + 1.15 * Math.floor((q - 1) / 3)]);
                addAgent(T, a, C2, k * SLOT, 0, false, look + k * 5);
              });
              look += 4;
              const lz = z - g.w / 2;
              add(
                M(G.cyl, steel, [hf - s * 0.5, y + 3.5, lz], [0.09, 7, 0.09]),
                B(0.8, 0.2, 0.5, hf - s * 0.8, y + 7.0, lz, steel),
                B(0.7, 0.05, 0.4, hf - s * 0.8, y + 6.95, lz, glow(0xfff4d6)),
              );
              sign(`${wt.name}  ·  ${wt.branch}`, hf - s * 3.2, y + 3.0, lz);
              wt.ports.forEach(([port, cmd], pi) => {
                const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                l.position.set(hf - s * 0.4, y + 1.6 - pi * 0.5, z - 0.3);
                kit.world.add(l);
              });
              z -= g.w + WG;
              if (j < t.wts.length - 1) real("rock_moss_set_01", { w: 1.2 }, hf - s * 0.8, z + WG / 2, j, y);
            });
            // a bench and a vending machine at the terrace's front end, the site's cat
            const fz = t.z1 - 0.7;
            add(B(0.9, 1.8, 0.7, hf - s * 0.6, y, fz, toon(0xd9534f)), B(0.6, 0.9, 0.02, hf - s * 0.6, y + 0.7, fz + 0.36, glow(0xbfe6ff)));
            const cat = kitProp(T, "pet");
            cat.position.set(hf - s * 4.0, y, t.z0 + 1.0);
            add(cat);
            kit.roomCenters.push({ name, pos: new THREE.Vector3(hf - s * 5.2, y + 0.6, mz), zoom: Math.min(1.5, 24 / t.len) });
            WK.zones.push({ name, x0: Math.min(b.xr, b.xo), z0: t.z0, x1: Math.max(b.xr, b.xo), z1: t.z1 });
            spots.set(name, {
              coffee: new THREE.Vector3(hf - s * 1.6, y, fz - 0.4),
              cat: new THREE.Vector3(hf - s * 4.6, y, t.z0 + 1.0),
              catObj: cat,
              sofa: [new THREE.Vector3(hf - s * 5.2, y, mz - 0.8), new THREE.Vector3(hf - s * 5.2, y, mz + 0.8)],
            });
          }
          WK.zones.push({ name: "Lối đi", x0: -XO, z0: ZF, x1: XO, z1: GAP + 1, y: 0 });
        },
        // the boat dock on the reservoir: benches, a lantern; background sessions sit and watch the water
        yard(T2, R, LWd, LDp) {
          if (!real("painted_wooden_bench", { w: 1.6 }, R.position.x - 1.8, R.position.z - LDp / 2 + 0.6, 0, HC))
            R.add(B(1.6, 0.45, 0.5, -1.8, 0, -LDp / 2 + 0.6, toon(0x8a5f3c)));
          const l = label("Bến thuyền · chạy nền", {
            kind: "sign",
            size: 0.3,
            color: T2.ui["--text"],
            plate: T2.ui["--card"] + "ee",
            edge: T2.ui["--gold"] + "88",
          });
          l.position.set(0, 2.6, 0);
          R.add(l);
          kit.yard.forEach((a) => (a.room = "yard"));
          kit.yard.forEach((a, i) => addAgent(T2, a, R, -1.6 + (i % 3) * 1.6, -0.4 + Math.floor(i / 3) * 1.3, true, 40 + i));
        },
        // the bridge across the river: the lobby; a visitors' board at its right end
        lobby(T2) {
          add(B(0.12, 2.2, 0.12, RW / 2 + 1.5, 0, GAP + 2.0, steel), B(2.4, 1.4, 0.1, RW / 2 + 1.5, 1.4, GAP + 2.0, toon(0x27406b)));
          roomName("Cầu · sảnh", 0, 4.0, GAP / 2);
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(0, 0.6, GAP / 2), zoom: 1.4 });
          WK.zones.push({ name: "Sảnh", x0: -RW / 2, z0: ZF, x1: RW / 2, z1: GAP + 1, y: 0 });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, RW / 2 - 2, GAP / 2);
        },
      };
    },
  };
};
