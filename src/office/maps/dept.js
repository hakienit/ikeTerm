// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";

// Draft IT11 (docs/ui-sandbox/2026-11-20-office-departments.html, "Tầng phòng ban"), with live data: a bright office
// floor in daylight where every project is a department behind low white partitions, in two rows along one straight
// oak corridor. A worktree is a cluster of desks facing each other across a bench, with a ring of light on the carpet
// round it; an agent is a seat with two screens and its subagents sit beside it. Each department has its number, its
// name and its head count on the back partition, a wall screen and a small rack. The meeting room and the PM room
// stand at the left end by the lobby and its door; the Monitor room is the glass room at the right end of the back
// row, and the library across from it is where background sessions read.
export default (kit) => {
  const { G, M, WK, addAgent, realMat, anchors, envModel, glow, hemi, keep, kitProp, label, makeCourier, plant, scene, spots, tex, toon } = kit;
  return {
    name: "Tầng phòng ban",
    // the open floor's scenery (shared with IT1, but for its low wooden cabinet): nothing new to fetch
    hdri: "studio_country_hall", // the room that lights it (public/office/hdri/)
    grade: { tint: [1, 1, 0.99], lift: [0, 0, 0], sat: 1, contrast: 1.05 }, // plain office white
    env: [
      "sofa_03",
      "mid_century_lounge_chair",
      "coffee_table_round_01",
      "potted_plant_02",
      "modern_ceiling_lamp_01",
      "drawer_cabinet",
      "projector_screen",
      "wall_clock",
      "steel_frame_shelves_03",
      "book_encyclopedia_set_01",
    ],
    layout({ T, plans, st, GAP }) {
      const STEP = 2.35, // an agent's seat along a bench (two screens)
        SUB = 1.5, // a subagent's desk, beside its parent's
        BENCH = 1.9, // from one side's sitters to the other's: two desks back to back
        CGAP = 1.6, // between two clusters of one department
        WALLIN = 3.9, // from a bench's middle to the department's front or back partition (two lines of helpers fit)
        RD = 2 * WALLIN, // a department's depth
        AISLE = 1.0, // between the corridor's edge and a department's partition
        H = 3.0, // ceiling: a real office floor
        PART = 1.25, // partition height, with a band of glass above on the corridor side
        HUE = [0x2bb7a3, 0x7c7cf5, 0xf59e42, 0xe5669a, 0x4f8cff, 0xb8c24a];
      // a worktree's cluster: its agents alternate between the two sides of one bench
      const cluster = (wt) => {
        const sides = [[], []];
        wt.agents.forEach((a, k) => sides[k % 2].push(a));
        return { wt, sides, w: Math.max(STEP, Math.max(sides[0].length, sides[1].length) * (STEP + SUB)) };
      };
      const depts = plans.map((p, i) => {
        const cl = p.proj.worktrees.map(cluster),
          w = Math.max(8, cl.reduce((a, c) => a + c.w, 0) + CGAP * (cl.length - 1) + 2.4);
        return { p, i, hue: HUE[i % HUE.length], cl, w };
      });
      // each department goes to the shorter row, so both rows end close together and no long strip stays empty
      const rowW = (l) => l.reduce((a, d) => a + d.w, 0),
        back = [],
        front = [];
      for (const d of depts) (rowW(back) <= rowW(front) ? back : front).push(d);
      const LBW = 10, // left end: meeting room, PM room, lobby
        RBW = Math.max(st.SW + 3.8, 12), // right end: the Monitor room at the back, the library at the front
        EDGE = 1.8, // a walkway at each end of the rows: past the meeting room's door, and before the Monitor room
        CW = Math.max(rowW(back), rowW(front), 16) + 2 * EDGE,
        W = LBW + CW + RBW,
        dBack = Math.max(st.SD + 1.0, RD + AISLE + 0.4),
        dFront = Math.max(7.6, RD + AISLE + 0.4), // the PM room fits beside the front row; the lobby is at the corridor's end
        x0 = -W / 2,
        x1 = W / 2,
        zB = -dBack,
        zF = GAP + dFront,
        D = zF - zB,
        zc = (zB + zF) / 2;
      let cx = x0 + LBW + EDGE;
      for (const d of back) {
        d.x = cx;
        d.z0 = -AISLE - RD; // its corridor partition at -AISLE
        cx += d.w;
      }
      cx = x0 + LBW + EDGE;
      for (const d of front) {
        d.x = cx;
        d.z0 = GAP + AISLE;
        cx += d.w;
      }
      // ── helpers ──
      const add = (...m) => kit.world.add(...m);
      const mt = (c) => (typeof c === "number" ? toon(c) : c);
      /** A box with its bottom at y. */
      const B = (w, h, d, x, y, z, c, ink = 0) => M(G.box, mt(c), [x, y + h / 2, z], [w, h, d], [0, 0, 0], ink);
      const steel = toon(0x2b2e33),
        oak = toon(0xc9a77c),
        white = toon(0xf1f2f3),
        gl = glow(0xd6ecff, { transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide });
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
      /** A model of this floor's scenery at (x, y, z) turned by ry, or false without it (the caller draws a stand-in). */
      const real = (id, fit, x, z, ry = 0, y = 0) => {
        const m = envModel(id, fit);
        if (!m) return false;
        m.position.set(x, y, z);
        m.rotation.y = ry;
        add(m);
        return true;
      };
      const palm = (x, z, k = 1.6) => {
        if (real("potted_plant_02", { h: 0.7 + k * 0.3 }, x, z, x + z)) return;
        const pl = plant(T);
        pl.scale.setScalar(0.75 + k * 0.2);
        pl.position.set(x, 0, z);
        add(pl);
      };
      const sofa = (x, z, ry, len, c = 0x5f6b7a) => {
        const g = new THREE.Group();
        g.position.set(x, 0, z);
        g.rotation.y = ry;
        const m = envModel("sofa_03", { w: len });
        if (m) g.add(m);
        else {
          g.add(B(len, 0.34, 0.9, 0, 0.12, 0, c, 0.03), B(len, 0.55, 0.2, 0, 0.4, -0.38, c, 0.03));
          for (const sd of [-1, 1]) g.add(B(0.22, 0.5, 0.9, sd * (len / 2 - 0.11), 0.2, 0, c, 0.03));
        }
        add(g);
      };
      /** A glass room on the floor from (ax, az) to (bx, bz), with a door gap in one side ("n", "s", "e", "w") at `at`. */
      const glassRoom = (ax, az, bx, bz, h, door, at, floor = 0x4a5568) => {
        const dw = 1.4;
        add(B(bx - ax, 0.02, bz - az, (ax + bx) / 2, 0, (az + bz) / 2, floor));
        const pane = (x0p, z0p, x1p, z1p) => {
          const along = Math.hypot(x1p - x0p, z1p - z0p);
          if (along < 0.05) return;
          add(B(x1p === x0p ? 0.06 : along, h, z1p === z0p ? 0.06 : along, (x0p + x1p) / 2, 0, (z0p + z1p) / 2, gl));
          add(B(x1p === x0p ? 0.1 : along, 0.1, z1p === z0p ? 0.1 : along, (x0p + x1p) / 2, h, (z0p + z1p) / 2, steel));
        };
        const side = (s, x0p, z0p, x1p, z1p) => {
          if (door !== s) return pane(x0p, z0p, x1p, z1p);
          if (x0p === x1p) {
            pane(x0p, z0p, x1p, at - dw / 2);
            pane(x0p, at + dw / 2, x1p, z1p);
          } else {
            pane(x0p, z0p, at - dw / 2, z1p);
            pane(at + dw / 2, z0p, x1p, z1p);
          }
        };
        side("n", ax, az, bx, az);
        side("s", ax, bz, bx, bz);
        side("w", ax, az, ax, bz);
        side("e", bx, az, bx, bz);
        for (const [x, z] of [
          [ax, az],
          [bx, az],
          [ax, bz],
          [bx, bz],
        ])
          add(B(0.1, h, 0.1, x, 0, z, steel));
      };
      // a wall screen of a department: its builds, green and amber (one texture for every department)
      const boardM = keep(
        "deptBoard",
        () =>
          new THREE.MeshBasicMaterial({
            map: tex(256, 144, (g) => {
              g.fillStyle = "#0f2a2a";
              g.fillRect(0, 0, 256, 144);
              g.fillStyle = "#3ecfb2";
              for (let c = 0; c < 9; c++) {
                const h = 20 + ((c * 37) % 70);
                g.fillRect(14 + c * 26, 128 - h, 16, h);
              }
              g.fillStyle = "#f5a524";
              g.fillRect(14 + 4 * 26, 40, 16, 6);
              g.fillStyle = "#cfe9e4";
              g.fillRect(14, 12, 120, 8);
            }),
          }),
      );
      const rackM = keep(
        "deptRack",
        () =>
          new THREE.MeshBasicMaterial({
            map: tex(64, 256, (g) => {
              g.fillStyle = "#0c0e13";
              g.fillRect(0, 0, 64, 256);
              for (let r = 0; r < 20; r++) {
                g.fillStyle = "#23262e";
                g.fillRect(4, 4 + r * 12.5, 56, 9);
                for (let c = 0; c < 4; c++) {
                  g.fillStyle = ["#0c0e13", "#5ad1ff", "#3ecf8e", "#3ecf8e"][(r * 5 + c * 3) % 4];
                  g.fillRect(8 + c * 5, 7 + r * 12.5, 3, 3);
                }
              }
            }),
          }),
      );
      // ── the mood and the shell: plaster walls, an oak corridor between carpeted departments, a white ceiling ──
      scene.background = new THREE.Color(0x1d2029);
      scene.fog = new THREE.Fog(0x1d2029, 80, 150);
      hemi.color.setHex(0xf6f8ff);
      hemi.groundColor.setHex(0x8d9199);
      const wallM = realMat("plaster", W, H),
        sideM = realMat("plaster", D, H);
      add(B(W + 0.8, 0.15, D + 0.8, 0, -0.25, zc, 0x8d8a84), M(G.box, realMat("carpet", W, D), [0, -0.05, zc], [W, 0.1, D]));
      // the corridor's oak floor, a hair above the carpet
      add(M(G.box, realMat("floor", W - LBW - RBW + 2, GAP + 2 * AISLE), [x0 + LBW + CW / 2, -0.04, GAP / 2], [CW + 2, 0.1, GAP + 2 * AISLE]));
      add(B(W + 0.8, H, 0.4, 0, 0, zB - 0.2, wallM), B(0.4, H, D + 0.4, x0 - 0.2, 0, zc, sideM), B(W + 0.8, 0.25, 0.4, 0, H, zB - 0.2, steel));
      // the walls the overview looks through, and the ceiling, are planes that face inwards
      add(
        M(G.plane, sideM, [x1, H / 2, zc], [D, H, 1], [0, -Math.PI / 2, 0]),
        M(G.plane, wallM, [0, H / 2, zF], [W, H, 1], [0, Math.PI, 0]),
        M(G.plane, realMat("ceiling", W, D), [0, H, zc], [W, D, 1], [Math.PI / 2, 0, 0]),
      );
      // ribbon windows along the back wall: daylight over the city, tinted by the time of day
      const winM = keep(
        "deptWin",
        () =>
          new THREE.MeshBasicMaterial({
            userData: { amb: "window" },
            map: tex(128, 64, (g) => {
              const gr = g.createLinearGradient(0, 0, 0, 64);
              gr.addColorStop(0, "#8fc4ff");
              gr.addColorStop(1, "#e6f4ff");
              g.fillStyle = gr;
              g.fillRect(0, 0, 128, 64);
              let sd = 5;
              const r = () => (sd = (sd * 1664525 + 1013904223) >>> 0) / 4294967296;
              for (let x = 0; x < 128;) {
                const bw = 6 + r() * 12,
                  bh = 10 + r() * 30;
                g.fillStyle = `hsl(${205 + r() * 20},${10 + r() * 12}%,${52 + r() * 16}%)`;
                g.fillRect(x, 64 - bh, bw, bh);
                x += bw + 1;
              }
            }),
          }),
      );
      for (let x = x0 + 1; x < x1 - 3; x += 6.2) add(B(5.2, 1.0, 0.06, x + 2.6, 1.7, zB + 0.03, winM), B(5.4, 0.08, 0.16, x + 2.6, 1.65, zB + 0.06, steel));
      // ── the Monitor room: glass at the right end of the back row ──
      const sx = x1 - RBW + 0.8;
      glassRoom(sx - 0.3, -st.SD - 0.6, sx + st.SW + 2.3, -0.2, 2.8, "s", sx + st.SW / 2, 0x2a3142);
      for (let z = -0.9; z > -st.SD - 0.2; z -= 1.1) {
        const rx = sx + st.SW + 1.45;
        add(
          B(1.2, 2.2, 1.0, rx, 0, z, 0x1a1c22),
          M(G.plane, rackM, [rx + 0.61, 1.1, z], [0.9, 2.0, 1], [0, Math.PI / 2, 0]),
          B(1.22, 0.07, 1.02, rx, 2.2, z, glow(0x5ad1ff)),
        );
      }
      // ── meeting room at the back left ──
      let meeting;
      {
        const ax = x0 + 0.5,
          bx = x0 + LBW - 0.8,
          az = zB + 0.5,
          bz = -1.6;
        glassRoom(ax, az, bx, bz, 2.8, "e", (az + bz) / 2);
        const mx = (ax + bx) / 2,
          mz = (az + bz) / 2;
        add(B(1.6, 0.06, Math.min(4.2, bz - az - 2), mx, 0.72, mz, oak), B(0.9, 0.72, Math.min(3.2, bz - az - 3), mx, 0, mz, steel));
        for (let k = 0; k < 3; k++) for (const sd of [-1, 1]) add(B(0.48, 0.46, 0.48, mx + sd * 1.15, 0, mz - 1.1 + k * 1.1, 0x5f6b7a, 0.04));
        if (!real("projector_screen", { h: 2.0 }, ax + 0.6, mz, Math.PI / 2))
          add(B(0.06, 1.4, 2.6, ax + 0.06, 1.0, mz, 0x14161c), B(0.04, 1.2, 2.4, ax + 0.1, 1.1, mz, glow(0x2a3a5a)));
        real("drawer_cabinet", { h: 1.2 }, mx + 1.6, az + 0.35);
        for (const dz of [-0.8, 0.8]) real("modern_ceiling_lamp_01", { h: 0.9 }, mx, mz + dz, 0, H - 0.9);
        roomName("Phòng họp", mx, 3.3, bz - 0.5, "#bdb7cc");
        meeting = { name: "Phòng họp", pos: new THREE.Vector3(mx, 0.6, mz), zoom: 1.5 };
        WK.zones.push({ name: "Phòng họp", x0: ax, z0: az, x1: bx, z1: bz });
      }
      // ── the PM room: the glass room at the front left, door on the corridor ──
      {
        const ax = x0 + 0.5,
          bx = x0 + LBW - 0.8,
          az = GAP + 1.2,
          bz = zF - 0.5,
          mx = (ax + bx) / 2,
          mz = (az + bz) / 2,
          door = bx - 1.6;
        glassRoom(ax, az, bx, bz, 2.8, "n", door, 0x556b5d);
        const lounge = real("mid_century_lounge_chair", { h: 1.05 }, ax + 0.9, mz - 0.9, Math.PI / 2 + 0.4);
        if (lounge) real("mid_century_lounge_chair", { h: 1.05 }, ax + 0.9, mz + 0.9, Math.PI / 2 - 0.4);
        else sofa(ax + 0.7, mz, Math.PI / 2, 2.6, 0x7f9bb5);
        if (!real("coffee_table_round_01", { w: 0.9 }, ax + 2.1, mz)) add(B(0.9, 0.4, 0.9, ax + 2.1, 0, mz, oak, 0.03));
        add(B(2.4, 1.3, 0.05, mx + 0.6, 0.9, bz - 0.1, 0xf4f1ea, 0.02), B(1.6, 0.72, 0.8, bx - 1.2, 0, bz - 1.2, oak, 0.02));
        sign("Phòng PM", mx, 3.1, az);
        const g = new THREE.Group();
        g.position.set(mx, 0, mz);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3(door - mx, 0, az + 1.1 - mz); // just inside the door
        WK.zones.push({ name: "Phòng PM", x0: ax, z0: az, x1: bx, z1: bz });
      }
      const library = { x: x1 - RBW / 2, z: GAP + 4.6, w: RBW - 1.2, d: 7.4 };
      return {
        lobbyX: x0,
        stationX: sx,
        stationZ: -st.SD / 2 - 0.4,
        room: () => null,
        yardX: library.x,
        yardZ: library.z,
        yardW: library.w,
        yardD: library.d,
        yardName: "Thư viện",
        open: true,
        ceiling: H,
        pmFace: Math.PI,
        // the departments: carpet in a tint of the team's colour, partitions, clusters of desks, the team's board
        rooms() {
          let look = 0;
          const cat = kitProp(T, "pet");
          cat.position.set(x0 + LBW + 1.0, 0, GAP / 2 + 0.2);
          add(cat);
          for (const d of depts) {
            // in the plans' order, as every map seats them (it decides who wears which person)
            const isBack = d.z0 < 0,
              rx = d.x + d.w / 2,
              rz = d.z0 + RD / 2,
              near = isBack ? d.z0 + RD : d.z0, // the partition on the corridor
              far = isBack ? d.z0 : d.z0 + RD,
              hx = "#" + new THREE.Color(d.hue).lerp(new THREE.Color(0xffffff), 0.35).getHexString(),
              n = d.p.proj.worktrees.reduce((a, wt) => a + wt.agents.filter((x) => !x.free).length, 0);
            // the department's carpet, a tint of its colour over the floor's grey
            add(B(d.w - 0.3, 0.012, RD - 0.3, rx, 0, rz, new THREE.Color(d.hue).lerp(new THREE.Color(0x9aa1ab), 0.72).getHex()));
            // partitions: the far one and the two sides plain, the corridor one with a door in the middle and glass above
            const dw = 1.8;
            add(B(d.w, PART + 0.5, 0.12, rx, 0, far, white));
            // side partitions: each department draws its left one, the last of a row its right one too
            const row = isBack ? back : front;
            for (const ex of row.at(-1) === d ? [d.x, d.x + d.w] : [d.x]) add(B(0.12, PART, RD, ex, 0, rz, white));
            for (const s of [-1, 1]) {
              const len = d.w / 2 - dw / 2,
                px = rx + s * (dw / 2 + len / 2);
              add(B(len, PART, 0.12, px, 0, near, white), B(len, 0.55, 0.05, px, PART, near, gl), B(len, 0.05, 0.08, px, PART + 0.55, near, steel));
            }
            // the board on the far partition, a rack in its corner, a plant by the door
            const inward = isBack ? 1 : -1;
            add(
              B(2.4, 1.35, 0.06, d.x + 2.0, 0.45, far + inward * 0.1, 0x16191d),
              M(G.plane, boardM, [d.x + 2.0, 1.12, far + inward * 0.14], [2.25, 1.2, 1], [0, isBack ? 0 : Math.PI, 0]),
            );
            add(
              B(0.6, 1.9, 0.7, d.x + d.w - 0.6, 0, far + inward * 0.5, 0x1a1c22),
              M(G.plane, rackM, [d.x + d.w - 0.6, 0.95, far + inward * 0.86], [0.5, 1.8, 1], [0, isBack ? 0 : Math.PI, 0]),
            );
            palm(rx + dw / 2 + 0.6, near - inward * 0.5, 1.2);
            kit.roomCenters.push({ name: d.p.proj.name, pos: new THREE.Vector3(rx, 0.6, rz), zoom: Math.min(1.5, 30 / Math.max(d.w, RD)) });
            WK.zones.push({ name: d.p.proj.name, x0: d.x, z0: d.z0, x1: d.x + d.w, z1: d.z0 + RD });
            roomName(`${String(d.i + 1).padStart(2, "0")} · ${d.p.proj.name} · ${n}`, d.x + 2.0, PART + 1.6, far, hx);
            // the clusters, left to right; each bench runs along x in the middle of the department
            let ox = d.x + 1.2;
            for (const c of d.cl) {
              const bx = ox + STEP / 2;
              // a ring of light on the carpet round the cluster, in the team's colour
              const ring = M(
                new THREE.RingGeometry(0.94, 1, 48),
                glow(d.hue, { transparent: true, opacity: 0.55, depthWrite: false }),
                [ox + c.w / 2, 0.02, rz],
                [c.w / 2 + 0.5, BENCH / 2 + 1.5, 1],
                [-Math.PI / 2, 0, 0],
              );
              add(ring);
              // one group per side of the bench: side 0 faces +z, side 1 is turned round across the bench
              const C2s = c.sides.map((list, sd) => {
                if (!list.length) return null;
                const C2 = new THREE.Group();
                C2.position.set(sd ? bx + (list.length - 1) * (STEP + SUB) : bx, 0, rz + (sd ? BENCH / 2 : -BENCH / 2));
                C2.rotation.y = sd ? Math.PI : 0;
                add(C2);
                C2.userData.wt = c.wt.name;
                if (!sd) anchors.set(c.wt.name, C2);
                return C2;
              });
              // the agents are seated in the worktree's own order (the people are handed out in that order, so another
              // order gave them other avatars and they walked in from the lobby after a change of map)
              c.wt.agents.forEach((a, k) => {
                a.branch = c.wt.branch;
                a.room = d.p.proj.name;
                // one helper beside its parent, more in lines behind it, away from the bench
                a.helperAt = (j) => (j === 0 ? [(STEP + SUB) / 2, 0] : [((j - 1) % 3) * 1.3 - 0.65, -1.25 * (1 + Math.floor((j - 1) / 3))]);
                addAgent(T, a, C2s[k % 2], (k >> 1) * (STEP + SUB), 0, false, look + k * 5);
              });
              // the bench's divider, with a strip of light in the team's colour
              add(B(c.w - 0.4, 0.34, 0.05, ox + c.w / 2, 0.73, rz, 0xc9ccd2), B(c.w - 0.4, 0.06, 0.07, ox + c.w / 2, 1.07, rz, glow(d.hue)));
              add(M(G.plane, glow(0xf6f8ff), [ox + c.w / 2, H - 0.04, rz], [c.w, 1.4, 1], [Math.PI / 2, 0, 0])); // the light panel over it
              sign(`${c.wt.name}  ·  ${c.wt.branch}`, ox + c.w / 2, 2.2, rz);
              c.wt.ports.forEach(([port, cmd], pi) => {
                const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                l.position.set(ox - 0.2, 1.6 - pi * 0.5, rz);
                add(l);
              });
              look += 4;
              ox += c.w + CGAP;
            }
            // idle agents walk to the library's coffee, to the cat, and to the library's sofa
            spots.set(d.p.proj.name, {
              coffee: new THREE.Vector3(library.x + library.w / 2 - 1.6, 0, library.z - 1.0),
              cat: cat.position.clone().add(new THREE.Vector3(0, 0, 0.6)),
              catObj: cat,
              sofa: [
                new THREE.Vector3(library.x - 1.4, 0, library.z + library.d / 2 - 1.6),
                new THREE.Vector3(library.x + 0.2, 0, library.z + library.d / 2 - 1.6),
              ],
            });
          }
          // the shorter row ends in a break-out lounge: a rug, a sofa facing two lounge chairs, a table, plants
          for (const row of [back, front]) {
            const isBack = row === back,
              a = x0 + LBW + EDGE + rowW(row),
              b = x1 - RBW - EDGE,
              z = isBack ? -AISLE - RD / 2 : GAP + AISLE + RD / 2;
            if (b - a < 4.5) continue;
            const mx = (a + b) / 2,
              far = isBack ? -1 : 1; // towards the outer wall
            add(B(Math.min(b - a - 1.0, 7), 0.012, RD - 2.2, mx, 0, z, 0x8a7f6e));
            sofa(mx, z + far * 1.6, isBack ? 0 : Math.PI, Math.min(3.2, b - a - 2), 0x4f6d7a);
            if (!real("coffee_table_round_01", { w: 1.0 }, mx, z)) add(B(1.0, 0.4, 1.0, mx, 0, z, oak, 0.03));
            for (const sd of [-1, 1])
              if (!real("mid_century_lounge_chair", { h: 1.05 }, mx + sd * 1.1, z - far * 1.4, (isBack ? Math.PI : 0) + sd * 0.4))
                add(B(0.8, 0.45, 0.8, mx + sd * 1.1, 0, z - far * 1.4, 0x7f9bb5, 0.03));
            palm(a + 0.7, z + far * 2.6, 1.5);
            palm(b - 0.7, z + far * 2.6, 1.5);
            real("modern_ceiling_lamp_01", { h: 0.9 }, mx, z, 0, H - 0.9);
            sign("Góc nghỉ", mx, 2.4, z);
          }
          // the corridor: plants along it, lights over it
          for (let x = x0 + LBW + 3; x < x1 - RBW - 1; x += 7) add(M(G.plane, glow(0xf6f8ff), [x, H - 0.04, GAP / 2], [3.0, 0.8, 1], [Math.PI / 2, 0, 0]));
          WK.zones.push({ name: "Hành lang", x0: x0 + LBW, z0: -AISLE, x1, z1: GAP + AISLE });
          kit.roomCenters.push(meeting);
        },
        // the library at the front right: shelves, reading tables, background sessions reading
        yard(T2, R, LWd, LDp) {
          const px = R.position.x,
            pz = R.position.z;
          add(B(LWd, 0.012, LDp, px, 0, pz, 0xb9a27f));
          for (const [x, z, ry, w] of [
            [px - 1.8, pz + LDp / 2 - 0.35, Math.PI, 3.2],
            [px + 1.8, pz + LDp / 2 - 0.35, Math.PI, 3.2],
            [x1 - 0.35, pz - 0.6, -Math.PI / 2, 4.0],
          ]) {
            const sh = kit.bookshelf(T2);
            sh.position.set(x, 0, z);
            sh.rotation.y = ry;
            sh.scale.set(w / 2.2, 1, 1);
            add(sh);
          }
          // two reading tables and the coffee counter by the wall
          for (const tz of [pz - 1.6, pz + 0.6]) {
            add(B(2.4, 0.05, 0.9, px - 0.4, 0.72, tz, oak), B(2.2, 0.7, 0.08, px - 0.4, 0, tz, steel));
            real("book_encyclopedia_set_01", { w: 0.5 }, px - 1.2, tz, 0.3, 0.77);
          }
          const cart = kitProp(T2, "bar");
          cart.position.set(px + LWd / 2 - 1.8, 0, pz - LDp / 2 + 0.9);
          add(cart);
          sofa(px - LWd / 2 + 0.8, pz + 0.4, Math.PI / 2, 2.8, 0x6f5a46);
          real("modern_ceiling_lamp_01", { h: 0.9 }, px - 0.4, pz - 0.5, 0, H - 0.9);
          palm(px - LWd / 2 + 0.6, pz - LDp / 2 + 0.6, 1.4);
          const l = label("Thư viện · chạy nền", {
            kind: "sign",
            size: 0.3,
            color: T2.ui["--text"],
            plate: T2.ui["--card"] + "ee",
            edge: T2.ui["--gold"] + "88",
          });
          l.position.set(0, 3.0, 0);
          R.add(l);
          kit.yard.forEach((a) => (a.room = "yard"));
          kit.yard.forEach((a, i) => addAgent(T2, a, R, -1.6 + (i % 3) * 1.6, -0.6 + Math.floor(i / 3) * 1.6, true, 40 + i));
        },
        // the lobby at the front left: the door in the left wall, the logo, reception, the courier waiting
        lobby(T2) {
          const lz0 = -1.0, // between the meeting room and the PM room, where the corridor starts
            lz1 = GAP + 0.6,
            dz = GAP / 2, // the door in the left wall, on the corridor's line
            lz = (lz0 + lz1) / 2;
          add(
            B(0.12, 2.6, 2.0, x0 + 0.06, 0, dz, glow(0xcfe6ff, { transparent: true, opacity: 0.35, depthWrite: false })),
            B(0.2, 2.8, 0.14, x0 + 0.1, 0, dz - 1.1, steel),
            B(0.2, 2.8, 0.14, x0 + 0.1, 0, dz + 1.1, steel),
            B(0.2, 0.14, 2.3, x0 + 0.1, 2.7, dz, steel),
            B(2.4, 0.02, 1.8, x0 + 1.4, 0, dz, 0x3a3d46),
          );
          const logo = new THREE.Mesh(
            G.plane,
            new THREE.MeshBasicMaterial({
              map: tex(512, 160, (g, w, h) => {
                g.fillStyle = T2.ui["--card"];
                g.fillRect(0, 0, w, h);
                g.fillStyle = T2.ui["--acc"];
                g.fillRect(28, 44, 72, 72);
                g.fillStyle = "#fff";
                g.font = `800 30px ui-monospace, monospace`;
                g.fillText(">_", 42, 92);
                g.font = `800 52px "${kit.FONT}", sans-serif`;
                g.fillText("ikeTerm", 124, 84);
                g.fillStyle = "#ffffffaa";
                g.font = `500 22px "${kit.FONT}", sans-serif`;
                g.fillText("agents at work", 126, 120);
              }),
            }),
          );
          logo.scale.set(3.8, 1.2, 1);
          logo.position.set(x0 + 5.6, 2.2, lz0 + 0.08); // on the wall behind reception, facing the door's side of the lobby
          add(logo);
          // reception faces the door across the lobby, its back to the departments
          add(
            B(2.6, 1.05, 0.8, x0 + 5.6, 0, lz0 + 0.9, oak, 0.02),
            B(2.8, 0.06, 0.95, x0 + 5.6, 1.05, lz0 + 0.9, 0xfbfaf7),
            B(2.6, 0.4, 0.04, x0 + 5.6, 0.45, lz0 + 1.32, toon(new THREE.Color(T2.ui["--acc"]).getHex())),
          );
          palm(x0 + 0.7, lz1 - 0.6, 1.4);
          palm(x0 + LBW - 0.9, lz0 + 0.6, 1.4);
          add(B(4.2, 2.8, 0.1, x0 + 5.6, 0, lz0 + 0.0, 0xe9e4da)); // the wall the logo hangs on
          roomName("Sảnh · lễ tân", x0 + 4.2, 3.4, lz);
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(x0 + LBW / 2, 0.6, lz), zoom: 1.5 });
          WK.zones.push({ name: "Sảnh", x0, z0: lz0, x1: x0 + LBW, z1: lz1 });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, x0 + 7.4, lz + 0.8);
        },
      };
    },
  };
};
