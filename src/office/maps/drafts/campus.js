// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";

// Draft B (docs/ui-sandbox/2026-11-17-office-layouts.html, "Khuôn viên ngoài trời"), with live data: a company campus in
// daylight, on the ground (the draft's floating island is left out, as the plan says). A project is a pavilion of its
// own: a timber deck one step up, a glass back wall on a low white wall, a pergola roof with a strip of green and solar
// panels, open at the front onto the campus path; a worktree is one wing of it, the wings parted by planters; agents sit
// at desks under the pergola facing the open front, their subagents at small desks out in front. The paved main path
// runs across the campus past every pavilion; in front of it the plaza with its fountain and benches, the Monitor
// station on its round deck with an aerial and a blinking light, the PM's glass kiosk, the meeting pergola, the pond with
// its ducks and the picnic deck where background sessions sit, and the gate with reception at the campus entrance.
// Pavilions line up behind the path, in more rows when there are many.
export default (kit) => {
  const { G, M, WK, addAgent, anchors, envModel, glow, hemi, kitProp, label, makeCourier, realMat, scene, spots, toon, floorTex } = kit;
  return {
    name: "Khuôn viên",
    env: [
      "shrub_02",
      "fern_02",
      "outdoor_table_chair_set_01",
      "planter_box_02",
      "planter_box_03",
      "planter_pot_clay",
      "painted_wooden_bench",
      "round_wooden_table_01",
      "bar_chair_round_01",
      "potted_plant_01",
      "street_lamp_01",
    ],
    layout({ T, plans, st, GAP }) {
      const SLOT = 3.4, // an agent's desk along the pavilion, its subagents in front of it
        WGAP = 1.2, // between two wings: a planter
        PD = 10.2, // a pavilion's depth
        PGAP = 3.2, // between two pavilions
        RISE = 0.15, // the deck, one step up
        HUE = [0x7c7cf5, 0x2bb7a3, 0xf59e42, 0xe5669a, 0x4f8cff, 0xb8c24a];
      const pavs = plans.map((p, i) => {
        const wts = p.proj.worktrees.map((wt) => ({ wt, w: Math.max(1, wt.agents.length) * SLOT }));
        return { p, hue: HUE[i % HUE.length], wts, w: wts.reduce((a, g) => a + g.w, 0) + WGAP * (wts.length - 1) + 2.4 };
      });
      const MONW = st.SW + 2,
        PMW = 6,
        PLAZA = 14,
        PONDW = 13,
        frontW = MONW + PMW + PLAZA + PONDW + 8,
        RW = Math.max(30, frontW - 4, ...pavs.map((v) => v.w)),
        rows = [];
      for (const v of pavs) {
        let r = rows.find((r) => r.used + (r.list.length ? PGAP : 0) + v.w <= RW);
        if (!r) rows.push((r = { used: 0, list: [] }));
        r.used += (r.list.length ? PGAP : 0) + v.w;
        r.list.push(v);
      }
      if (!rows.length) rows.push({ used: 0, list: [] });
      const W = Math.max(RW + 4, frontW),
        x0 = -W / 2,
        x1 = W / 2,
        Db = rows.length * (PD + 2.4) + 1.2,
        Df = Math.max(st.SD + 3, 17),
        zB = -Db,
        zF = GAP + Df,
        D = zF - zB,
        zc = (zB + zF) / 2;
      rows.forEach((r, k) => {
        r.z0 = -1.2 - PD - k * (PD + 2.4); // the first row along the main path
        let x = -r.used / 2;
        for (const v of r.list) ((v.x = x), (v.z0 = r.z0), (x += v.w + PGAP));
      });
      // ── helpers ──
      const add = (...m) => kit.world.add(...m);
      const mt = (c) => (typeof c === "number" ? toon(c) : c);
      const B = (w, h, d, x, y, z, c, ink = 0) => M(G.box, mt(c), [x, y + h / 2, z], [w, h, d], [0, 0, 0], ink);
      const wht = toon(0xf7f5ef),
        gl = glow(0xbfe9ff, { transparent: true, opacity: 0.25, depthWrite: false, side: THREE.DoubleSide }),
        grass = toon(0xffffff, { map: floorTex(["#63b356", "#74c264", "grass"], [W / 3, D / 3]) }),
        paving = (w, d) => realMat("pavement", w, d);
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
      /** A tree: a trunk and a crown of two balls (Poly Haven's trees are too heavy for the Office). */
      const tree = (x, z, k = 1) => {
        add(M(G.cyl, toon(0x7a5a3c), [x, 1.1 * k, z], [0.18 * k, 2.2 * k, 0.18 * k]));
        add(
          M(G.sph, toon(0x4c9f6f), [x, 2.9 * k, z], [1.4 * k, 1.3 * k, 1.4 * k]),
          M(G.sph, toon(0x5fb57a), [x + 0.5 * k, 3.5 * k, z - 0.3 * k], [0.9 * k, 0.9 * k, 0.9 * k]),
        );
      };
      const bench = (x, z, ry) => {
        if (real("painted_wooden_bench", { w: 1.8 }, x, z, ry)) return;
        const g = new THREE.Group();
        g.position.set(x, 0, z);
        g.rotation.y = ry;
        add(g);
        g.add(B(1.8, 0.08, 0.5, 0, 0.42, 0, 0xb9824f), B(1.8, 0.4, 0.06, 0, 0.5, -0.24, 0xb9824f));
        for (const s of [-1, 1]) g.add(B(0.08, 0.42, 0.45, s * 0.75, 0, 0, 0x4a4a55));
      };
      /** A paved path from (ax, az) to (bx, bz), straight along x or z. */
      const path = (ax, az, bx, bz, w = 2.4) => {
        const alongX = az === bz,
          len = Math.abs(alongX ? bx - ax : bz - az);
        add(M(G.box, paving(alongX ? len : w, alongX ? w : len), [(ax + bx) / 2, 0.005, (az + bz) / 2], [alongX ? len : w, 0.06, alongX ? w : len]));
      };
      // ── the ground: grass, the main path across, the sky ──
      scene.background = new THREE.Color(0x9fd2ff);
      scene.fog = new THREE.Fog(0xcfe9ff, 90, 190);
      hemi.color.setHex(0xffffff);
      hemi.groundColor.setHex(0xa8d890);
      add(M(G.box, grass, [0, -0.05, zc], [W, 0.1, D]));
      (kit.world.userData.outdoor ??= []).push({ x0, z0: zB, x1, z1: zF }); // all of it under the sky: rain and snow fall here
      path(x0, GAP / 2, x1, GAP / 2, GAP + 0.8); // the main path: the walkway every map has
      for (const r of rows.slice(1)) path(x0, r.z0 + PD + 1.2, x1, r.z0 + PD + 1.2, 2.0); // a path behind each row in front of it
      // a hedge and a row of trees along the back and the left of the campus
      for (let x = x0 + 2; x < x1 - 1; x += 5) tree(x, zB + 0.9, 0.9 + ((x * 7) % 3) * 0.1);
      for (let z = zB + 6; z < zF - 2; z += 5) tree(x0 + 0.9, z, 0.9);
      // ── in front of the path: the plaza with its fountain and benches ──
      const pxc = x0 + MONW + PMW + 4 + PLAZA / 2,
        pzc = GAP + 1.2 + PLAZA / 2;
      {
        add(M(G.cyl, paving(PLAZA, PLAZA), [pxc, 0.02, pzc], [PLAZA / 2, 0.08, PLAZA / 2]));
        add(
          M(G.cyl, wht, [pxc, 0.3, pzc], [2.4, 0.55, 2.4]),
          M(G.cyl, glow(0x74d2ff), [pxc, 0.6, pzc], [2.1, 0.04, 2.1]),
          M(G.cyl, wht, [pxc, 1.2, pzc], [0.28, 1.4, 0.28]),
        );
        add(M(G.cyl, wht, [pxc, 1.95, pzc], [0.9, 0.12, 0.9]), M(G.cyl, glow(0x9be0ff), [pxc, 2.03, pzc], [0.78, 0.04, 0.78]));
        for (const a of [0.6, 2.2, 3.9, 5.3]) bench(pxc + Math.cos(a) * 5.0, pzc + Math.sin(a) * 5.0, -a - Math.PI / 2);
        sign("Quảng trường", pxc, 3.2, pzc);
        path(pxc, pzc + PLAZA / 2, pxc, zF, 2.4); // to the gate
      }
      // ── the PM's glass kiosk ──
      {
        const ax = x0 + MONW + 2.5,
          bx = ax + PMW,
          az = GAP + 1.6,
          bz = az + 5.6,
          mx = (ax + bx) / 2,
          mz = (az + bz) / 2,
          door = ax + 1.2;
        add(M(G.box, realMat("floor", PMW, 5.6), [mx, 0.03, mz], [PMW, 0.06, 5.6]));
        for (const [a, b] of [
          [ax, door - 0.7],
          [door + 0.7, bx],
        ])
          add(B(b - a, 2.7, 0.05, (a + b) / 2, 0, az, gl), B(b - a, 0.1, 0.1, (a + b) / 2, 2.7, az, wht));
        for (const [x, z, w, d] of [
          [ax, mz, 0.05, 5.6],
          [bx, mz, 0.05, 5.6],
          [mx, bz, PMW, 0.05],
        ])
          add(B(w, 2.7, d, x, 0, z, gl));
        add(B(PMW + 0.4, 0.18, 6.0, mx, 2.7, mz, wht));
        add(B(1.6, 0.72, 0.8, mx, 0, bz - 1.2, toon(0xc9a274), 0.02));
        sign("Phòng PM", mx, 3.4, az);
        const g = new THREE.Group();
        g.position.set(mx, 0, mz);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3(door - mx, 0, az + 1.1 - mz);
        WK.zones.push({ name: "Phòng PM", x0: ax, z0: az, x1: bx, z1: bz });
      }
      // ── the meeting pergola between the plaza and the pond ──
      {
        const gx = pxc + PLAZA / 2 + 1.0,
          gz = zF - 4.0;
        add(M(G.box, realMat("floor", 6, 5), [gx + 3, 0.03, gz], [6, 0.06, 5]));
        for (const sx of [0.2, 5.8]) for (const sz of [-2.3, 2.3]) add(B(0.18, 2.8, 0.18, gx + sx, 0, gz + sz, wht));
        for (let k = 0; k < 8; k++) add(B(0.1, 0.16, 5.4, gx + 0.2 + k * 0.8, 2.8, gz, wht));
        add(B(2.6, 0.06, 1.2, gx + 3, 0.72, gz, toon(0xdcbf96)), B(1.8, 0.72, 0.5, gx + 3, 0, gz, toon(0x4a4a55)));
        for (let k = 0; k < 3; k++) for (const sd of [-1, 1]) add(B(0.45, 0.45, 0.45, gx + 2 + k * 1.0, 0, gz + sd * 1.0, 0x6f8f7a, 0.04));
        sign("Phòng họp ngoài trời", gx + 3, 3.4, gz);
      }
      // ── the Monitor station at the front left: a round paved deck, an aerial with a blinking light ──
      {
        const sx = x0 + 1.0 + MONW / 2,
          sz = GAP + 1.6 + st.SD / 2;
        add(M(G.cyl, toon(0x3d4560), [sx, 0.02, sz], [Math.max(st.SW, st.SD) / 2 + 1.2, 0.04, Math.max(st.SW, st.SD) / 2 + 1.2]));
        add(
          M(G.cyl, wht, [sx + st.SW / 2 + 0.4, 2.6, sz - st.SD / 2 + 0.6], [0.09, 5.2, 0.09]),
          M(G.sph, wht, [sx + st.SW / 2 + 0.4, 5.3, sz - st.SD / 2 + 0.6], [0.8, 0.25, 0.8]),
        );
        add(M(G.sph, glow(0xff4455), [sx + st.SW / 2 + 0.4, 5.6, sz - st.SD / 2 + 0.6], [0.13, 0.13, 0.13]));
      }
      const pond = { x: x1 - 1.0 - PONDW / 2, z: GAP + 1.4 + (Df - 2.6) / 2, w: PONDW, d: Df - 2.6 };
      return {
        lobbyX: pxc - 6,
        stationX: x0 + 1.0 + MONW / 2 - st.SW / 2,
        stationZ: GAP + 1.6 + st.SD / 2,
        room: () => null,
        yardX: pond.x,
        yardZ: pond.z,
        yardW: pond.w,
        yardD: pond.d,
        yardName: "Bờ hồ",
        open: true,
        pmFace: Math.PI,
        stationFloor: (w, d) => realMat("pavement", w, d),
        // the pavilions
        rooms() {
          let look = 0;
          const cat = kitProp(T, "pet");
          cat.position.set(pxc - PLAZA / 2 - 1.2, 0, GAP / 2 + 0.2);
          add(cat);
          for (const v of pavs) {
            const z0 = v.z0,
              xa = v.x,
              xb = v.x + v.w,
              cx = (xa + xb) / 2,
              hx = "#" + new THREE.Color(v.hue).lerp(new THREE.Color(0xffffff), 0.35).getHexString();
            // the deck, one step up (walked on), a white kerb, the steps at the front
            const deck = M(G.box, realMat("floor", v.w, PD), [cx, RISE / 2, z0 + PD / 2], [v.w, RISE, PD]);
            deck.userData.walk = true;
            add(deck, B(v.w + 0.4, 0.08, PD + 0.4, cx, 0, z0 + PD / 2, wht));
            // the back: a low white wall, glass above it, posts; glass down the left side to half the depth
            add(B(v.w, 1.0, 0.25, cx, RISE, z0 + 0.12, wht), B(v.w, 2.2, 0.06, cx, RISE + 1.0, z0 + 0.12, gl));
            for (let k = 0; k <= Math.round(v.w / 3.2); k++)
              add(B(0.14, 3.3, 0.2, xa + 0.07 + (k * (v.w - 0.14)) / Math.round(v.w / 3.2), RISE, z0 + 0.12, wht));
            add(
              B(0.2, 3.3, 0.2, xa + 0.1, RISE, z0 + PD * 0.55, wht),
              B(0.06, 2.2, PD * 0.55, xa + 0.1, RISE + 1.0, z0 + PD * 0.275, gl),
              B(0.2, 1.0, PD * 0.55, xa + 0.1, RISE, z0 + PD * 0.275, wht),
            );
            // the pergola: slats over the desks, a green strip and solar panels at the back, the team's colour on its edge
            for (let x = xa + 0.4; x < xb - 0.2; x += 0.9) add(B(0.1, 0.14, 4.0, x, RISE + 3.3, z0 + 2.0, wht));
            add(B(v.w + 0.6, 0.16, 0.2, cx, RISE + 3.3, z0 + 4.0, wht), B(v.w + 0.6, 0.06, 0.08, cx, RISE + 3.46, z0 + 4.08, glow(v.hue)));
            add(B(v.w - 1.0, 0.14, 1.0, cx, RISE + 3.44, z0 + 0.6, toon(0x5aa84f)));
            for (const s of [-1, 1]) {
              const sp = B(Math.min(3, v.w / 3), 0.05, 1.1, cx + s * v.w * 0.25, RISE + 3.6, z0 + 1.6, toon(0x27406b));
              sp.rotation.x = 0.25;
              add(sp);
            }
            for (const s of [-1, 1]) add(B(0.18, 3.3, 0.18, cx + s * (v.w / 2 - 0.3), RISE, z0 + 4.0, wht));
            add(B(4.0, RISE, 0.8, cx, 0, z0 + PD + 0.35, 0xe9e3d7)); // the step
            roomName(v.p.proj.name, cx, RISE + 4.6, z0 + 2.0, hx);
            kit.roomCenters.push({ name: v.p.proj.name, pos: new THREE.Vector3(cx, 0.6, z0 + PD - 1.4), zoom: Math.min(1.5, 30 / Math.max(v.w, PD)) });
            WK.zones.push({ name: v.p.proj.name, x0: xa, z0, x1: xb, z1: z0 + PD });
            let gx = xa + 1.2;
            v.wts.forEach((g, j) => {
              const { wt } = g,
                C2 = new THREE.Group();
              C2.position.set(gx + SLOT / 2, RISE, z0 + 2.6); // under the pergola, facing the open front (+z)
              add(C2);
              C2.userData.wt = wt.name;
              anchors.set(wt.name, C2);
              add(B(g.w - 0.2, 0.012, 4.2, gx + g.w / 2, RISE, z0 + 4.4, new THREE.Color(v.hue).lerp(new THREE.Color(0xf4efe6), 0.5).getHex()));
              wt.agents.forEach((a) => ((a.branch = wt.branch), (a.room = v.p.proj.name)));
              wt.agents.forEach((a, k) => {
                // the subagents at small desks out in front, two to a row
                a.helperAt = (h) => [(h % 2) * 1.5 - 0.75, 2.6 + Math.floor(h / 2) * 1.35];
                addAgent(T, a, C2, k * SLOT, 0, false, look + k * 5);
              });
              look += 4;
              sign(`${wt.name}  ·  ${wt.branch}`, gx + g.w / 2, RISE + 2.0, z0 + PD - 0.5);
              wt.ports.forEach(([port, cmd], pi) => {
                const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                l.position.set(gx + 0.2, RISE + 1.6 - pi * 0.5, z0 + 2.6);
                add(l);
              });
              gx += g.w;
              // a planter between two wings
              if (j < v.wts.length - 1) {
                add(B(0.7, 0.55, PD - 3.6, gx + WGAP / 2, RISE, z0 + 1.0 + (PD - 3.6) / 2, wht));
                for (let k = 0; k < 3; k++) add(M(G.sph, toon(0x4c9f6f), [gx + WGAP / 2, RISE + 0.85, z0 + 1.6 + k * ((PD - 4.8) / 2)], [0.55, 0.45, 0.55]));
              }
              gx += WGAP;
            });
            spots.set(v.p.proj.name, {
              coffee: new THREE.Vector3(pond.x - pond.w / 2 + 1.5, 0, pond.z + pond.d / 2 - 1.0),
              cat: cat.position.clone().add(new THREE.Vector3(0, 0, 0.6)),
              catObj: cat,
              sofa: [new THREE.Vector3(pond.x - pond.w / 2 + 2.4, 0, pond.z), new THREE.Vector3(pond.x - pond.w / 2 + 3.6, 0, pond.z)],
            });
          }
          for (let x = x0 + 4; x < x1 - 2; x += 10) real("street_lamp_01", { h: 4.0 }, x, GAP + 0.9, Math.PI);
          // planters along the main path, clay pots and shrubs by the pavilions' steps, a high table on each deck's corner
          for (let x = x0 + 9; x < x1 - 4; x += 10) real("planter_box_03", { w: 1.6 }, x, -0.6, 0);
          for (const v of pavs) {
            const cx = v.x + v.w / 2,
              fz = v.z0 + PD + 0.5;
            for (const s of [-1, 1]) {
              if (!real("planter_pot_clay", { h: 0.6 }, cx + s * 2.6, fz, s)) add(M(G.cyl, toon(0xb5653a), [cx + s * 2.6, 0.3, fz], [0.3, 0.6, 0.3]));
              real("fern_02", { h: 0.7 }, cx + s * 2.6, fz, s, 0.5);
            }
            real("potted_plant_01", { h: 1.6 }, v.x + v.w - 0.7, v.z0 + 0.8, 0.4, RISE);
            if (real("round_wooden_table_01", { h: 0.75 }, v.x + v.w - 1.2, v.z0 + PD - 1.4, 0, RISE))
              real("bar_chair_round_01", { h: 0.75 }, v.x + v.w - 0.5, v.z0 + PD - 1.4, 0, RISE);
          }
          // shrubs and ferns round the plaza and along the left edge
          for (let k = 0; k < 8; k++) {
            const a = (k / 8) * Math.PI * 2 + 0.2;
            real(k % 2 ? "fern_02" : "shrub_02", { h: 0.9 }, pxc + Math.cos(a) * (PLAZA / 2 + 0.8), pzc + Math.sin(a) * (PLAZA / 2 + 0.8), a);
          }
          WK.zones.push({ name: "Lối đi", x0, z0: 0, x1, z1: GAP });
        },
        // the pond at the front right, its ducks, a picnic deck with an umbrella: background sessions
        yard(T2, R, LWd, LDp) {
          const px = R.position.x,
            pz = R.position.z,
            rr = Math.min(LWd * 0.3, LDp * 0.4);
          add(
            M(G.cyl, toon(0xcfc6b4), [px + LWd * 0.18, 0.03, pz], [rr + 0.4, 0.06, rr + 0.4]),
            M(G.cyl, glow(0x67c8f0), [px + LWd * 0.18, 0.07, pz], [rr, 0.03, rr]),
          );
          for (let k = 0; k < 3; k++) {
            const a = k * 2.1,
              dx = px + LWd * 0.18 + Math.cos(a) * rr * 0.6,
              dz = pz + Math.sin(a) * rr * 0.6;
            add(M(G.sph, toon(0xfff2a8), [dx, 0.18, dz], [0.22, 0.16, 0.3]), M(G.sph, toon(0xfff2a8), [dx, 0.36, dz + 0.2], [0.13, 0.13, 0.13]));
          }
          const dx = px - LWd / 2 + 2.6;
          add(M(G.box, realMat("floor", 4.6, 3.6), [dx, 0.05, pz], [4.6, 0.1, 3.6]));
          if (!real("outdoor_table_chair_set_01", { w: 1.8 }, dx, pz, 0.3)) add(B(2, 0.75, 0.9, dx, 0, pz, 0xb9824f));
          add(M(G.cyl, wht, [dx, 1.4, pz], [0.05, 2.8, 0.05]), M(G.cone, toon(0xff8f6b), [dx, 2.9, pz], [2.0, 0.7, 2.0]));
          real("planter_box_02", { w: 1.2 }, px - LWd / 2 + 0.8, pz + LDp / 2 - 0.6);
          const l = label("Bờ hồ · chạy nền", { kind: "sign", size: 0.3, color: T2.ui["--text"], plate: T2.ui["--card"] + "ee", edge: T2.ui["--gold"] + "88" });
          l.position.set(0, 3.2, 0);
          R.add(l);
          kit.yard.forEach((a) => (a.room = "yard"));
          kit.yard.forEach((a, i) => addAgent(T2, a, R, -LWd / 2 + 1.4 + (i % 3) * 1.2, -1.6 + Math.floor(i / 3) * 1.2, true, 40 + i));
        },
        // the gate at the campus entrance: two pillars, a beam with the logo, reception inside it
        lobby(T2) {
          const gx = pxc,
            gz = zF - 0.6,
            lz0 = pzc + PLAZA / 2 + 0.2;
          for (const s of [-1, 1])
            add(
              B(0.7, 4.0, 0.7, gx + s * 3.2, 0, gz, wht),
              B(1.2, 0.6, 1.2, gx + s * 4.6, 0, gz, wht),
              M(G.sph, toon(0x4c9f6f), [gx + s * 4.6, 1.0, gz], [0.8, 0.6, 0.8]),
            );
          add(B(8, 0.6, 0.9, gx, 4.0, gz, wht));
          add(B(2.6, 1.05, 0.8, gx - 4.6, 0, gz - 2.4, toon(0xdcc7a3), 0.02), B(2.8, 0.06, 0.95, gx - 4.6, 1.05, gz - 2.4, 0xfbfaf7));
          sign("ikeTerm", gx, 4.9, gz, T2.ui["--acc"]);
          roomName("Cổng · lễ tân", gx, 3.4, gz - 1.6);
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(gx, 0.6, gz - 1.8), zoom: 1.5 });
          WK.zones.push({ name: "Sảnh", x0: gx - 6, z0: lz0, x1: gx + 6, z1: zF });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, gx - 2.0, gz - 2.0);
        },
      };
    },
  };
};
