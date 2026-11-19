// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";

// Draft IT4 (docs/ui-sandbox/2026-11-17-office-layouts.html, "Startup trong gara"), with live data: a start-up in
// somebody's garage. Concrete floor, plank walls, a roll-up door half open on the driveway, a pegboard of tools, string
// lights. A project is a cluster of mismatched tables pushed together under its team's pennant; a worktree is one side
// of a table, an agent a seat with two screens and its subagents beside it. The plan is the open floor's (pods.js), so
// it holds any number of projects: the tables behind and in front of the aisle, the PM corner and the whiteboard corner
// on the left, the home-made server shelf (the Monitor room) and the sofa with the beer fridge on the right.
export default (kit) => {
  const { G, M, WK, addAgent, anchors, envModel, glow, hemi, keep, label, makeCourier, plant, scene, spots, tex, toon } = kit;
  return {
    name: "Gara khởi nghiệp",
    env: [
      "steel_frame_shelves_01",
      "wooden_crate_01",
      "cardboard_box_01",
      "wooden_ladder",
      "tool_cart",
      "caged_hanging_light",
      "sofa_03",
      "Ottoman_01",
      "old_tyre",
    ],
    layout({ T, plans, st, GAP }) {
      const STEP = 2.0, // seat to seat along a table
        SUB = 1.3, // a subagent's desk, beside its parent's
        LEAD = 1.0, // from a cluster's edge to the first row of sitters
        BENCH = 1.9, // from one side's sitters to the other's: two tables back to back
        PAIRD = LEAD + BENCH + LEAD + 1.0, // a table with its chairs and the walkway behind it
        GAPH = 2.6, // between two clusters
        H = 3.6, // the garage's low ceiling
        HUE = [0x7c7cf5, 0x2bb7a3, 0xf59e42, 0xe5669a, 0x4f8cff, 0xb8c24a];
      /** Where each agent of a worktree sits along its side of a table, and the side's length as the last entry. */
      const slots = (wt) => {
        let x = 0;
        const at = wt.agents.map(() => {
          const here = x;
          x += STEP + 2 * SUB; // two seats beside every agent, whether its helpers are there or not: no rebuild for them
          return here;
        });
        return [...at, Math.max(STEP, x)];
      };
      const clusters = plans.map((p, i) => {
        const wts = p.proj.worktrees,
          sides = wts.map((wt, j) => ({ wt, at: slots(wt), back: j % 2 === 1, z: Math.floor(j / 2) * PAIRD + LEAD + (j % 2 ? BENCH : 0) })),
          w = Math.max(...sides.map((s) => s.at.at(-1)));
        return { p, hue: HUE[i % HUE.length], sides, w, d: Math.ceil(wts.length / 2) * PAIRD - 1.0 };
      });
      const back = clusters.filter((_, i) => i % 2 === 0),
        front = clusters.filter((_, i) => i % 2 === 1),
        rowW = (l) => l.reduce((a, h) => a + h.w + GAPH, 0),
        LBW = 9, // left band: whiteboard corner, PM corner, the roll-up door
        RBW = Math.max(st.SW + 1.6, 11), // right band: server shelf, sofa
        CW = Math.max(rowW(back), rowW(front), 12) + 2,
        W = LBW + CW + RBW,
        dBack = Math.max(st.SD + 1.0, 8, ...back.map((h) => h.d + 3)),
        dFront = Math.max(14, ...front.map((h) => h.d + 3)),
        x0 = -W / 2,
        x1 = W / 2,
        zB = -dBack,
        zF = GAP + dFront,
        D = zF - zB,
        zc = (zB + zF) / 2;
      let cx = x0 + LBW + (CW - rowW(back)) / 2 + GAPH / 2;
      for (const h of back) {
        h.x = cx;
        h.z = -1.4 - h.d; // the clusters behind the aisle end just short of it
        cx += h.w + GAPH;
      }
      cx = x0 + LBW + (CW - rowW(front)) / 2 + GAPH / 2;
      for (const h of front) {
        h.x = cx;
        h.z = GAP + 1.4;
        cx += h.w + GAPH;
      }
      // ── helpers ──
      const add = (...m) => kit.world.add(...m);
      const mt = (c) => (typeof c === "number" ? toon(c) : c);
      /** A box with its bottom at y. */
      const B = (w, h, d, x, y, z, c, ink = 0) => M(G.box, mt(c), [x, y + h / 2, z], [w, h, d], [0, 0, 0], ink);
      const steel = toon(0x3a3d44),
        planks = toon(0xb89b74),
        ply = toon(0xc9a978),
        wood = toon(0x8a5f3c);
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
      /** A model of this map's scenery at (x, z) turned by ry, or false without it (the caller draws a stand-in or nothing). */
      const real = (id, fit, x, z, ry = 0, y = 0) => {
        const m = envModel(id, fit);
        if (!m) return false;
        m.position.set(x, y, z);
        m.rotation.y = ry;
        add(m);
        return true;
      };
      const crate = (x, z, s = 0.9, ry = 0) => real("wooden_crate_01", { w: s }, x, z, ry) || add(B(s, s, s, x, 0, z, 0xc9a67a, 0.03));
      const box = (x, z, s = 0.6, ry = 0, y = 0) => real("cardboard_box_01", { w: s }, x, z, ry, y) || add(B(s, s * 0.7, s, x, y, z, 0xc8a46e, 0.02));
      /** A partition of plywood boards from (ax, az) to (bx, bz), with a gap for a door at `at` (along its length). */
      const boards = (ax, az, bx, bz, h, at = null) => {
        const len = Math.hypot(bx - ax, bz - az),
          alongX = az === bz,
          seg = (a, b) => {
            if (b - a < 0.05) return;
            const m = (a + b) / 2;
            add(alongX ? B(b - a, h, 0.08, m, 0, az, ply, 0.02) : B(0.08, h, b - a, ax, 0, m, ply, 0.02));
          },
          lo = alongX ? Math.min(ax, bx) : Math.min(az, bz),
          hi = lo + len;
        if (at === null) seg(lo, hi);
        else {
          seg(lo, at - 0.7);
          seg(at + 0.7, hi);
        }
      };
      // ── the mood and the shell: concrete, plank walls, a corrugated roof, warm bulbs ──
      scene.background = new THREE.Color(0x1d1b18);
      scene.fog = new THREE.Fog(0x1d1b18, 60, 120);
      hemi.color.setHex(0xffeedd);
      hemi.groundColor.setHex(0x5a4a3c);
      const concrete = toon(0xffffff, {
        map: tex(
          256,
          256,
          (g, w, h) => {
            let sd = 4;
            const r = () => (sd = (sd * 1664525 + 1013904223) >>> 0) / 4294967296;
            g.fillStyle = "#8d8a84";
            g.fillRect(0, 0, w, h);
            for (let k = 0; k < 3000; k++) {
              g.fillStyle = r() < 0.5 ? "rgba(255,255,255,0.06)" : "rgba(0,0,0,0.08)";
              g.fillRect(r() * w, r() * h, 2, 2);
            }
            for (let k = 0; k < 5; k++) {
              g.fillStyle = "rgba(40,30,20,0.12)"; // oil stains
              g.beginPath();
              g.ellipse(r() * w, r() * h, 10 + r() * 22, 6 + r() * 14, r() * 3, 0, 7);
              g.fill();
            }
            g.strokeStyle = "rgba(0,0,0,0.18)"; // the joints of the slab
            g.strokeRect(0, 0, w, h);
          },
          [W / 4, D / 4],
        ),
      });
      add(B(W + 1.2, 0.9, D + 1.2, 0, -1.02, zc, 0x2a2622), M(G.box, concrete, [0, -0.05, zc], [W, 0.1, D]));
      add(B(W + 1.2, H, 0.3, 0, 0, zB - 0.15, planks), B(0.3, H, D + 0.3, x0 - 0.15, 0, zc, planks), B(W + 1.2, 0.2, 0.4, 0, H, zB - 0.2, steel));
      // the walls the overview looks through, and the roof, are planes that face inwards
      add(
        M(G.plane, planks, [x1, H / 2, zc], [D, H, 1], [0, -Math.PI / 2, 0]),
        M(G.plane, planks, [0, H / 2, zF], [W, H, 1], [0, Math.PI, 0]),
        M(G.plane, toon(0x7d7f82), [0, H, zc], [W, D, 1], [Math.PI / 2, 0, 0]),
      );
      for (let x = x0 + 2; x < x1; x += 4) add(B(0.18, 0.24, D, x, H - 0.24, zc, wood)); // roof beams
      // two small windows high in the back wall: daylight, tinted by the time of day (kept and tagged)
      const winM = keep(
        "garageWin",
        () =>
          new THREE.MeshBasicMaterial({
            userData: { amb: "window" },
            map: tex(64, 32, (g) => {
              const gr = g.createLinearGradient(0, 0, 0, 32);
              gr.addColorStop(0, "#9fd0ff");
              gr.addColorStop(1, "#eaf6ff");
              g.fillStyle = gr;
              g.fillRect(0, 0, 64, 32);
              g.fillStyle = "#6f9b5a"; // the neighbour's hedge
              g.fillRect(0, 24, 64, 8);
            }),
          }),
      );
      for (const x of [x0 + LBW + CW * 0.3, x0 + LBW + CW * 0.7])
        add(B(2.4, 1.1, 0.06, x, 2.1, zB + 0.03, winM), B(2.6, 0.08, 0.14, x, 2.05, zB + 0.05, steel));
      // the pegboard of tools and the shelves along the back wall
      const pbx = x0 + LBW + 2.2;
      add(B(4.6, 1.6, 0.06, pbx, 1.0, zB + 0.04, 0xd9c8a8));
      for (const [dx, y, w, h, c] of [
        [-1.8, 1.4, 0.18, 0.9, 0xd9534f],
        [-1.2, 1.5, 0.14, 0.7, 0x8d95a6],
        [-0.5, 1.8, 0.7, 0.18, 0xf2c14e],
        [0.3, 1.3, 0.16, 1.0, 0x3a3d44],
        [1.0, 1.7, 0.5, 0.5, 0x4f8cff],
        [1.7, 1.3, 0.2, 1.1, 0x2b2b33],
      ])
        add(B(w, h, 0.05, pbx + dx, y, zB + 0.09, c));
      real("wooden_ladder", { h: 2.6 }, pbx + 3.2, zB + 0.3, 0.1);
      // string lights along the back wall: warm bulbs, one shared material
      const bulbM = glow(0xffd08a);
      for (let x = x0 + 1; x < x1 - 1; x += 1.4) add(M(G.sph, bulbM, [x, H - 0.5 - Math.abs(Math.sin(x * 0.9)) * 0.3, zB + 0.25], [0.09, 0.09, 0.09]));
      // ── the server shelf (the Monitor room) at the back right: open steel shelving round the station ──
      const sx = x1 - RBW + 0.8; // the Monitor room's left edge
      add(B(st.SW + 0.6, 0.012, st.SD + 0.6, sx + st.SW / 2, 0, -st.SD / 2 - 0.4, 0x3a3f4a));
      for (let k = 0; k < 2; k++)
        if (!real("steel_frame_shelves_01", { w: 1.8 }, sx + st.SW / 2 - 1.2 + k * 2.4, -st.SD - 0.55))
          add(B(1.8, 2.2, 0.5, sx + st.SW / 2 - 1.2 + k * 2.4, 0, -st.SD - 0.55, steel, 0.02));
      for (let k = 0; k < 6; k++) add(B(0.5, 0.3, 0.4, sx + 0.6 + (k % 3) * 0.6, 0.9 + Math.floor(k / 3) * 0.6, -st.SD - 0.5, 0x23232b)); // home-made servers
      // ── the whiteboard corner at the back left (the meeting room of a garage) ──
      let meeting;
      {
        const ax = x0 + 0.5,
          bx = x0 + LBW - 0.8,
          az = zB + 0.5,
          bz = -1.6,
          mx = (ax + bx) / 2,
          mz = (az + bz) / 2;
        boards(bx, az, bx, bz, 2.0, (az + bz) / 2);
        add(B(0.06, 1.3, 2.8, ax + 0.06, 0.8, mz, 0xf8f8f4, 0.02), B(0.08, 0.06, 2.8, ax + 0.12, 0.8, mz, steel)); // whiteboard
        for (const [dx, dz, c] of [
          [1.6, -0.9, 0xf5a524],
          [1.9, 0.6, 0x7c7cf5],
          [3.2, 0, 0x3ecf8e],
        ])
          if (!real("Ottoman_01", { w: 0.7 }, ax + dx, mz + dz, dx)) add(M(G.sph, toon(c), [ax + dx, 0.3, mz + dz], [0.45, 0.3, 0.45], [0, 0, 0], 0.03));
        box(ax + 0.6, az + 0.6, 0.7);
        box(ax + 0.6, az + 0.6, 0.5, 0.4, 0.49);
        roomName("Góc whiteboard", mx, 2.9, bz - 0.5, "#bdb7cc");
        meeting = { name: "Góc whiteboard", pos: new THREE.Vector3(mx, 0.6, mz), zoom: 1.5 };
        WK.zones.push({ name: "Góc whiteboard", x0: ax, z0: az, x1: bx, z1: bz });
      }
      // ── the PM corner at the front left, behind a plywood partition with a gap on the aisle ──
      {
        const ax = x0 + 0.5,
          bx = x0 + LBW - 0.8,
          az = GAP + 0.8,
          bz = GAP + 6.6,
          mx = (ax + bx) / 2,
          mz = (az + bz) / 2,
          door = bx - 1.6;
        add(B(bx - ax, 0.012, bz - az, mx, 0, mz, 0x6b5d47));
        boards(ax, az, bx, az, 2.0, door);
        boards(bx, az, bx, bz, 2.0);
        boards(ax, bz, bx, bz, 2.0);
        add(B(1.6, 0.72, 0.8, ax + 1.2, 0, bz - 0.9, wood, 0.02), B(1.7, 0.05, 0.9, ax + 1.2, 0.72, bz - 0.9, 0xf4f1ea));
        crate(ax + 3.0, bz - 0.7, 0.7);
        real("old_tyre", { w: 0.7 }, bx - 0.6, mz + 0.8, 0.4);
        sign("Phòng PM", mx, 2.8, az);
        const g = new THREE.Group();
        g.position.set(mx, 0, mz);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3(door - mx, 0, az + 1.1 - mz); // just inside the gap
        WK.zones.push({ name: "Phòng PM", x0: ax, z0: az, x1: bx, z1: bz });
      }
      const sofaCorner = { x: x1 - RBW / 2, z: GAP + 4.4, w: RBW - 1.2, d: 7.0 };
      return {
        lobbyX: x0,
        stationX: sx,
        stationZ: -st.SD / 2 - 0.4,
        room: () => null,
        yardX: sofaCorner.x,
        yardZ: sofaCorner.z,
        yardW: sofaCorner.w,
        yardD: sofaCorner.d,
        yardName: "Sofa",
        open: true,
        ceiling: H,
        pmFace: Math.PI, // out of the PM corner's gap, towards the aisle
        // the clusters: a rug in the team's colour, tables of two-screen seats pushed together, a pennant
        rooms() {
          let look = 0;
          for (const h of clusters) {
            const rw = h.w + 1.2,
              rd = h.d + 0.8,
              rx = h.x + h.w / 2,
              rz = h.z + h.d / 2,
              hx = "#" + new THREE.Color(h.hue).lerp(new THREE.Color(0xffffff), 0.35).getHexString();
            add(B(rw, 0.012, rd, rx, 0, rz, new THREE.Color(h.hue).lerp(new THREE.Color(0x8d8a84), 0.7).getHex()));
            kit.roomCenters.push({ name: h.p.proj.name, pos: new THREE.Vector3(rx, 0.6, rz), zoom: Math.min(1.5, 30 / Math.max(rw, rd)) });
            WK.zones.push({ name: h.p.proj.name, x0: rx - rw / 2, z0: rz - rd / 2, x1: rx + rw / 2, z1: rz + rd / 2 });
            roomName(h.p.proj.name, rx, 2.9, rz, hx);
            // the team's pennant on a pole at the cluster's corner
            const px = rx + rw / 2 - 0.3,
              pz = rz - rd / 2 + 0.3;
            add(B(0.05, 2.4, 0.05, px, 0, pz, steel));
            const flag = new THREE.Mesh(new THREE.CircleGeometry(0.5, 3), glow(h.hue, { side: THREE.DoubleSide }));
            flag.position.set(px - 0.32, 2.1, pz);
            flag.rotation.z = Math.PI / 2;
            add(flag);
            for (const s of h.sides) {
              const C2 = new THREE.Group(),
                span = s.at.at(-1) - STEP;
              C2.position.set(h.x + STEP / 2 + (s.back ? span : 0), 0, h.z + s.z);
              C2.rotation.y = s.back ? Math.PI : 0;
              add(C2);
              C2.userData.wt = s.wt.name;
              anchors.set(s.wt.name, C2);
              s.wt.agents.forEach((a) => ((a.branch = s.wt.branch), (a.room = h.p.proj.name)));
              s.wt.agents.forEach((a, k) => {
                a.helperAt = (j) => [1.65 + (j % 2) * SUB, j < 2 ? 0 : -1.25 * Math.floor(j / 2)]; // two beside, more behind
                addAgent(T, a, C2, s.at[k], 0, false, look + k * 5);
              });
              look += 4;
              sign(`${s.wt.name}  ·  ${s.wt.branch}`, h.x + h.w / 2, 2.2, h.z + s.z + (s.back ? 0.6 : -0.6));
              s.wt.ports.forEach(([port, cmd], pi) => {
                const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                l.position.set(h.x - 0.9, 1.6 - pi * 0.5, h.z + s.z);
                add(l);
              });
            }
            real("caged_hanging_light", { h: 0.6 }, rx, rz, 0, H - 0.6);
            // idle agents walk to the beer fridge, the cat-less garage's sofa, and the whiteboard corner
            spots.set(h.p.proj.name, {
              coffee: new THREE.Vector3(sofaCorner.x + sofaCorner.w / 2 - 1.4, 0, sofaCorner.z - 1.6),
              cat: new THREE.Vector3(x0 + 3, 0, (zB - 1.6) / 2),
              sofa: [
                new THREE.Vector3(sofaCorner.x - 1.4, 0, sofaCorner.z + sofaCorner.d / 2 - 1.6),
                new THREE.Vector3(sofaCorner.x + 0.2, 0, sofaCorner.z + sofaCorner.d / 2 - 1.6),
              ],
            });
          }
          // clutter along the walls, clear of the aisle
          crate(x0 + LBW + 0.6, zF - 0.6, 1.0, 0.2);
          crate(x0 + LBW + 0.6, zF - 0.6, 0.7, 0.6);
          box(x1 - RBW - 0.8, zB + 0.6, 0.7);
          real("tool_cart", { h: 0.9 }, x1 - RBW - 1.8, zB + 0.6, Math.PI);
          WK.zones.push({ name: "Lối đi", x0, z0: 0, x1, z1: GAP });
          kit.roomCenters.push(meeting);
        },
        // the sofa corner at the front right: background sessions with pizza and the beer fridge
        yard(T2, R, LWd, LDp) {
          const px = R.position.x,
            pz = R.position.z;
          add(B(LWd, 0.012, LDp, px, 0, pz, 0x6b5a48));
          add(B(0.9, 1.9, 0.8, x1 - 0.55, 0, pz - LDp / 2 + 0.6, 0xdfe3e6, 0.02)); // beer fridge
          for (let k = 0; k < 4; k++)
            add(B(0.3, 0.3, 0.02, x1 - 0.98, 0.5 + k * 0.32, pz - LDp / 2 + 0.6 - 0.2 + (k % 2) * 0.3, [0xd9534f, 0xf2c14e, 0x7c7cf5, 0x3ecf8e][k])); // stickers
          if (!real("sofa_03", { w: 3.0 }, px - 0.6, pz + LDp / 2 - 0.7, Math.PI))
            add(B(3.0, 0.34, 0.9, px - 0.6, 0.12, pz + LDp / 2 - 0.7, 0x6b4a3a, 0.03), B(3.0, 0.55, 0.2, px - 0.6, 0.4, pz + LDp / 2 - 0.3, 0x6b4a3a, 0.03));
          add(B(1.0, 0.4, 0.6, px - 0.6, 0, pz + LDp / 2 - 2.0, wood, 0.02)); // low table, from a pallet
          add(B(0.7, 0.05, 0.7, px - 0.6, 0.42, pz + LDp / 2 - 2.0, 0xf1ece4), B(0.6, 0.02, 0.6, px - 0.6, 0.47, pz + LDp / 2 - 2.0, 0xc9a67a)); // pizza box
          real("Ottoman_01", { w: 0.75 }, px + 1.6, pz + LDp / 2 - 2.2, 0.3);
          const pl = plant(T2);
          pl.position.set(px - LWd / 2 + 0.6, 0, pz + LDp / 2 - 0.6);
          add(pl);
          const l = label("Sofa · chạy nền", { kind: "sign", size: 0.3, color: T2.ui["--text"], plate: T2.ui["--card"] + "ee", edge: T2.ui["--gold"] + "88" });
          l.position.set(0, 2.6, 0);
          R.add(l);
          kit.yard.forEach((a) => (a.room = "yard"));
          kit.yard.forEach((a, i) => addAgent(T2, a, R, -1.6 + (i % 3) * 1.6, -0.6 + Math.floor(i / 3) * 1.6, true, 40 + i));
        },
        // the roll-up door in the front wall at the left: half open on the driveway, the courier waiting inside it
        lobby(T2) {
          const lz0 = GAP + 7.2,
            lz = (lz0 + zF) / 2,
            dx = x0 + LBW / 2,
            DW = LBW - 2;
          add(
            M(
              G.plane,
              new THREE.MeshBasicMaterial({
                map: tex(8, 64, (g) => {
                  const gr = g.createLinearGradient(0, 0, 0, 64);
                  gr.addColorStop(0, "#cfe8ff");
                  gr.addColorStop(0.55, "#eaf6ff");
                  gr.addColorStop(0.6, "#8fbf6a");
                  gr.addColorStop(0.75, "#b9b4a8");
                  gr.addColorStop(1, "#a7a296");
                  g.fillStyle = gr;
                  g.fillRect(0, 0, 8, 64);
                }),
              }),
              [dx, 1.05, zF - 0.02],
              [DW, 2.1, 1],
              [0, Math.PI, 0],
            ),
          );
          for (let k = 0; k < 4; k++) add(B(DW + 0.3, 0.32, 0.08, dx, 2.15 + k * 0.33, zF - 0.06, 0xcfd3d8)); // the door, rolled half up
          for (const s of [-1, 1]) add(B(0.16, H, 0.2, dx + s * (DW / 2 + 0.1), 0, zF - 0.1, steel));
          add(B(DW, 0.02, 1.4, dx, 0, zF - 0.8, 0x5b5670));
          sign("Cửa cuốn · sảnh", dx, 3.0, zF - 1.2);
          roomName("Sảnh · cửa gara", dx, 2.9, lz, T2.ui["--gold"]);
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(dx, 0.6, lz), zoom: 1.5 });
          WK.zones.push({ name: "Sảnh", x0, z0: lz0, x1: x0 + LBW, z1: zF });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, dx + 1.6, lz - 0.6);
        },
      };
    },
  };
};
