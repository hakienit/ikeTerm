// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";

// Draft E (docs/ui-sandbox/2026-11-17-office-layouts.html, "Nhà kính bậc thang"), with live data: a round greenhouse at
// night, a great tree in the middle under a geodesic glass dome. A project is a stretch of terraces round the tree, at the
// back or on either side; a worktree is one terrace of it, the outer ones a step higher; agents sit at desks on the
// terrace facing the tree, their subagents beside them. Lanterns hang from the tree's branches, a ring bench circles its
// trunk where people meet. The path along the back terraces is the walkway. The observation deck at the back left is
// the Monitor room, the tea corner at the back right; the glowing fish pond in front where background sessions sit, the
// arched gate at the front (the lobby), the PM's corner at the front of the right terraces. The ring of terraces grows
// with the projects; the dome grows with them.
export default (kit) => {
  const { G, M, WK, addAgent, anchors, envModel, glow, hemi, keep, kitProp, label, makeCourier, realMat, scene, spots, tex, toon } = kit;
  return {
    name: "Nhà kính bậc thang",
    env: ["fern_02", "potted_plant_01", "potted_plant_02", "planter_box_03", "wooden_lantern_01", "painted_wooden_bench", "rock_moss_set_01"],
    layout({ T, plans, st, GAP }) {
      const SLOT = 3.6,
        TD = 4.2, // a terrace's depth: the desks, the subagents' seats beside, the step
        RISE = 0.15,
        RG = 1.2, // between two stretches of terraces: planters
        FY = 0.15,
        HUE = [0x7fd6cf, 0xffb86b, 0xb294f0, 0x7fc46a, 0xff8fb0, 0x6fa8ff];
      const beds = plans.map((p, i) => {
        const wts = p.proj.worktrees.map((wt) => ({ wt, w: Math.max(1, wt.agents.length) * SLOT + 1.0 }));
        return {
          p,
          i,
          hue: HUE[i % HUE.length],
          wts,
          len: Math.max(8, ...wts.map((g) => g.w)) + 1.0,
          depth: wts.length * TD,
          wing: ["back", "left", "right"][i % 3],
        };
      });
      const on = (wing) => beds.filter((r) => r.wing === wing),
        len = (l) => l.reduce((a, r) => a + r.len, 0) + RG * Math.max(0, l.length - 1),
        deep = (l) => Math.max(TD, ...l.map((r) => r.depth)),
        MONW = st.SW + 1.4,
        TEAW = 7,
        PML = 6.8,
        BD = Math.max(deep(on("back")), st.SD + 1.6),
        LD = deep(on("left")),
        RDp = deep(on("right")),
        COURT = 20,
        W = Math.max(MONW + len(on("back")) + TEAW + 2 * RG, COURT + LD + RDp + 2),
        x0 = -W / 2,
        x1 = W / 2,
        Df = Math.max(len(on("left")), len(on("right")) + RG + PML, 16) + 7,
        zB = -0.6 - BD,
        zF = GAP + Df,
        D = zF - zB,
        zc = (zB + zF) / 2,
        zW0 = GAP + 0.6,
        cx0 = x0 + LD + 1,
        cx1 = x1 - RDp - 1,
        cz0 = GAP + 1.0,
        cz1 = zF - 1.2,
        tx = (cx0 + cx1) / 2,
        tz = (cz0 + cz1) / 2 - 1; // the tree
      {
        let x = x0 + MONW + RG + (W - MONW - TEAW - 2 * RG - len(on("back"))) / 2;
        for (const r of on("back")) (Object.assign(r, { ox: x, oz: zB + (BD - r.depth), ry: 0, fw: r.len, fd: r.depth }), (x += r.len + RG));
        let z = zW0;
        for (const r of on("left")) (Object.assign(r, { ox: x0 + (LD - r.depth), oz: z + r.len, ry: Math.PI / 2, fw: r.len, fd: r.depth }), (z += r.len + RG));
        z = zW0;
        for (const r of on("right")) (Object.assign(r, { ox: x1 - (RDp - r.depth), oz: z, ry: -Math.PI / 2, fw: r.len, fd: r.depth }), (z += r.len + RG));
      }
      const toWorld = (r, lx, lz) => {
        const c = Math.cos(r.ry),
          s = Math.sin(r.ry);
        return [r.ox + lx * c + lz * s, r.oz - lx * s + lz * c];
      };
      // ── helpers ──
      const add = (...m) => kit.world.add(...m);
      const mt = (c) => (typeof c === "number" ? toon(c) : c);
      const B = (w, h, d, x, y, z, c, ink = 0) => M(G.box, mt(c), [x, y + h / 2, z], [w, h, d], [0, 0, 0], ink);
      const wood = toon(0xb88a5c),
        stone = toon(0x51696b),
        bark = toon(0x6b4a2f),
        gl = glow(0x9fe8e0, { transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide });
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
      const stoneFloor = (w, d) =>
        keep(`atriumStone${Math.round(w)}x${Math.round(d)}`, () => {
          const m = realMat("pavement", w, d).clone();
          m.color.setRGB(0.34, 0.48, 0.5);
          return m;
        });
      // ── the night: a dark teal sky, the floor of slate, the glass dome's frame over it all ──
      scene.background = new THREE.Color(0x0c2630);
      scene.fog = new THREE.Fog(0x0c2630, 80, 170);
      hemi.color.setHex(0xa8e0e6);
      hemi.groundColor.setHex(0x10302e);
      add(M(G.box, stoneFloor(W, D), [0, -0.05, zc], [W, 0.1, D]), B(W + 0.6, 0.15, D + 0.6, 0, -0.25, zc, 0x1d2f33));
      {
        // the dome: a geodesic frame of thin lines over the whole floor, its ring at the floor
        const R = Math.hypot(W, D) / 2 + 1,
          e = new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(1, 3), 1),
          p = e.attributes.position.array,
          v = [];
        for (let i = 0; i < p.length; i += 6) if (p[i + 1] > 0.05 && p[i + 4] > 0.05) v.push(p[i], p[i + 1], p[i + 2], p[i + 3], p[i + 4], p[i + 5]);
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.Float32BufferAttribute(v, 3));
        const dome = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x9fe8e0, transparent: true, opacity: 0.22 }));
        dome.scale.set(W / 2 + 1, Math.min(R * 0.55, 18), D / 2 + 1);
        dome.position.set(0, 0, zc);
        add(dome);
      }
      // the path along the back terraces: the walkway
      add(M(G.box, realMat("floor", W, GAP + 1.2), [0, FY / 2, GAP / 2], [W, FY, GAP + 1.2]));
      // ── the tree in the middle: its bed, the ring bench, the trunk, branches, the crown, lanterns hanging ──
      {
        add(M(G.cyl, stone, [tx, 0.25, tz], [4.2, 0.5, 4.2]), M(G.cyl, toon(0x3f8f5a), [tx, 0.52, tz], [3.9, 0.06, 3.9]));
        const ring = new THREE.Shape();
        ring.absarc(0, 0, 5.3, 0, Math.PI * 2, false);
        const hole = new THREE.Path();
        hole.absarc(0, 0, 4.3, 0, Math.PI * 2, true);
        ring.holes.push(hole);
        add(M(new THREE.ExtrudeGeometry(ring, { depth: 0.45, bevelEnabled: false, curveSegments: 40 }).rotateX(-Math.PI / 2), wood, [tx, 0, tz]));
        add(M(G.cyl, bark, [tx, 6.2, tz], [0.7, 11.6, 0.7]));
        for (const a of [0.3, 2.3, 4.5]) {
          const b = M(G.cyl, bark, [tx + Math.cos(a) * 1.3, 10.6, tz + Math.sin(a) * 1.3], [0.2, 3.4, 0.2]);
          b.rotation.set(Math.sin(a) * 0.8, 0, -Math.cos(a) * 0.8);
          add(b);
        }
        for (const [x, y, z, r, c] of [
          [0, 13.8, 0, 2.8, 0x2f8a5c],
          [2.3, 12.9, 0.8, 2.0, 0x3a9d68],
          [-2.4, 12.7, 0.5, 2.1, 0x2a7a52],
          [0.5, 12.6, -2.2, 2.0, 0x2f8a5c],
          [-0.5, 12.7, 2.2, 1.9, 0x45ab72],
          [1.2, 15.3, -0.4, 1.7, 0x45ab72],
        ])
          add(M(G.sph, toon(c), [tx + x, y, tz + z], [r, r, r]));
        for (let i = 0; i < 12; i++) {
          const a = (i / 12) * Math.PI * 2 + 0.2,
            r = 1.5 + (i % 3) * 0.9,
            l = 1.6 + (i % 4) * 1.0;
          add(
            M(G.cyl, toon(0x1c2a2c), [tx + Math.cos(a) * r, 11.6 - l / 2, tz + Math.sin(a) * r], [0.012, l, 0.012]),
            M(G.sph, glow([0xffd08a, 0xffb86b, 0xffe2a8][i % 3]), [tx + Math.cos(a) * r, 11.4 - l, tz + Math.sin(a) * r], [0.2, 0.26, 0.2]),
          );
        }
        // fireflies: still points of light round the tree
        const v = [];
        for (let i = 0; i < 50; i++) v.push(tx + Math.cos(i * 2.4) * (3 + (i % 7) * 1.4), 1.2 + (i % 5) * 1.1, tz + Math.sin(i * 2.4) * (3 + (i % 7) * 1.4));
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.Float32BufferAttribute(v, 3));
        add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0xfff09a, size: 3.2, sizeAttenuation: false, transparent: true, opacity: 0.9 })));
        sign("Họp dưới tán cây", tx, 2.2, tz + 5.6);
        WK.zones.push({ name: "Gốc cây", x0: tx - 5.3, z0: tz - 5.3, x1: tx + 5.3, z1: tz + 5.3 });
      }
      // the courtyard is a garden: a lawn with flowerbeds round the tree's bed
      add(
        M(
          G.box,
          toon(0xffffff, { map: kit.floorTex(["#3f8f5a", "#4ea568", "grass"], [(cx1 - cx0) / 3, (cz1 - cz0) / 3]) }),
          [(cx0 + cx1) / 2, 0.005, (cz0 + cz1) / 2],
          [cx1 - cx0, 0.02, cz1 - cz0],
        ),
      );
      for (const [dx, dz, c] of [
        [-0.32, -0.3, 0xff8fb0],
        [0.32, -0.3, 0xffd86b],
        [-0.34, 0.3, 0xb294f0],
        [0.3, 0.32, 0xff8a4a],
      ]) {
        const fx = tx + dx * (cx1 - cx0),
          fz = tz + dz * (cz1 - cz0);
        add(M(G.cyl, toon(0x5e4028), [fx, 0.12, fz], [1.4, 0.24, 1.0]));
        for (let k = 0; k < 9; k++)
          add(
            M(
              G.sph,
              toon(k % 3 ? c : 0x3f8f5a),
              [fx + Math.cos(k * 2.4) * (0.3 + (k % 3) * 0.35), 0.36, fz + Math.sin(k * 2.4) * (0.25 + (k % 3) * 0.22)],
              [0.22, 0.18, 0.22],
            ),
          );
      }
      // ferns, rocks and plants round the courtyard's edge
      for (let k = 0; k < 10; k++) {
        const a = (k / 10) * Math.PI * 2,
          x = tx + Math.cos(a) * 7.4,
          z = tz + Math.sin(a) * 6.4;
        if (z < cz0 + 0.6 || z > cz1 - 0.6 || x < cx0 + 0.6 || x > cx1 - 0.6) continue;
        real(k % 2 ? "fern_02" : "potted_plant_02", { h: 0.9 }, x, z, a);
      }
      // ── the observation deck at the back left (the Monitor room), the tea corner at the back right ──
      add(M(G.box, realMat("floor", MONW, BD), [x0 + MONW / 2, FY / 2, zB + BD / 2], [MONW, FY, BD]));
      add(B(MONW, 1.0, 0.05, x0 + MONW / 2, FY, zB + 0.05, gl), B(0.05, 1.0, BD, x0 + MONW, FY, zB + BD / 2, gl));
      sign("Đài quan sát", x0 + MONW / 2, 3.4, zB + BD - 0.4, "#5ad1ff");
      {
        const ax = x1 - TEAW,
          mx = x1 - TEAW / 2,
          mz = zB + BD / 2;
        add(M(G.box, realMat("floor", TEAW, BD), [mx, FY / 2, mz], [TEAW, FY, BD]));
        add(M(G.cyl, wood, [mx, FY + 0.36, mz], [0.9, 0.06, 0.9]), M(G.cyl, toon(0x3a3d46), [mx, FY + 0.18, mz], [0.1, 0.36, 0.1]));
        for (let k = 0; k < 4; k++)
          add(
            M(
              G.sph,
              toon([0x7a4e8a, 0xc8442f, 0x3f6f8f, 0x4c9f6f][k]),
              [mx + Math.cos(k * 1.57) * 1.5, FY + 0.06, mz + Math.sin(k * 1.57) * 1.5],
              [0.45, 0.1, 0.45],
            ),
          );
        real("potted_plant_01", { h: 1.5 }, x1 - 0.7, zB + 0.7, 0, FY);
        sign("Góc trà", mx, 2.8, mz);
        WK.zones.push({ name: "Góc trà", x0: ax, z0: zB, x1, z1: -0.6 });
      }
      // ── the PM's corner: the front end of the right terraces ──
      {
        const z0 = zW0 + len(on("right")) + (on("right").length ? RG : 0),
          ax = x1 - Math.max(RDp, 6.6),
          az = z0,
          bz = Math.min(z0 + PML, zF - 1.0),
          mx = (ax + x1) / 2,
          mz = (az + bz) / 2,
          door = az + 1.4;
        add(M(G.box, realMat("floor", x1 - ax, bz - az), [mx, FY / 2, mz], [x1 - ax, FY, bz - az]));
        add(B(x1 - ax, 1.0, 0.05, mx, FY, az, gl), B(0.05, 1.0, bz - door - 0.8, ax, FY, (door + 0.8 + bz) / 2, gl));
        add(B(1.6, 0.72, 0.8, mx + 0.6, FY, mz, wood, 0.02));
        real("potted_plant_02", { h: 1.2 }, x1 - 0.6, bz - 0.6, 0, FY);
        sign("Phòng PM", mx, 2.6, az);
        const g = new THREE.Group();
        g.position.set(mx, 0, mz);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3(ax + 0.9 - mx, 0, door - mz);
        WK.zones.push({ name: "Phòng PM", x0: ax, z0: az, x1, z1: bz });
      }
      const pond = { x: cx0 + 6, z: cz1 - 3.4, w: 10, d: 5.6 };
      return {
        lobbyX: tx - 5,
        stationX: x0 + 0.7,
        stationZ: zB + 0.4 + st.SD / 2,
        room: () => null,
        yardX: pond.x,
        yardZ: pond.z,
        yardW: pond.w,
        yardD: pond.d,
        yardName: "Hồ cá",
        open: true,
        pmFace: Math.PI / 2,
        stationFloor: (w, d) => realMat("floor", w, d),
        street: false,
        rooms() {
          let look = 0;
          const cat = kitProp(T, "pet");
          cat.position.set(tx + 3, 0, GAP / 2 + 0.2);
          add(cat);
          for (const r of beds) {
            const pg = new THREE.Group();
            pg.position.set(r.ox, 0, r.oz);
            pg.rotation.y = r.ry;
            add(pg);
            const hx = "#" + new THREE.Color(r.hue).lerp(new THREE.Color(0xffffff), 0.35).getHexString();
            // the terraces: the outer one first and highest, each a step lower towards the tree, the edge lit in the team's colour
            r.wts.forEach((g, j) => {
              const k = r.wts.length - 1 - j, // its step: the outer terrace is the highest
                z0 = j * TD,
                y = FY + k * RISE;
              const fl = M(G.box, realMat("floor", r.fw, TD), [r.fw / 2, y / 2, z0 + TD / 2], [r.fw, y, TD]);
              fl.userData.walk = true;
              pg.add(fl, B(r.fw, 0.04, 0.06, r.fw / 2, y - 0.02, z0 + TD - 0.03, glow(r.hue)));
              const { wt } = g,
                C2 = new THREE.Group();
              C2.position.set((r.fw - g.w) / 2 + 0.5 + SLOT / 2 - 0.6, y, z0 + 1.2); // facing the tree (+z)
              pg.add(C2);
              C2.userData.wt = wt.name;
              anchors.set(wt.name, C2);
              wt.agents.forEach((a) => ((a.branch = wt.branch), (a.room = r.p.proj.name)));
              wt.agents.forEach((a, k2) => {
                // beside the agent along the terrace, then a second row nearer the step
                a.helperAt = (h) => (h === 0 ? [1.9, 0] : [((h - 1) % 3) * 1.1 - 1.1, 1.9]);
                addAgent(T, a, C2, k2 * SLOT, 0, false, look + k2 * 5);
              });
              look += 4;
              const [sx, sz] = toWorld(r, r.fw / 2, z0 + TD - 0.3);
              sign(`${wt.name}  ·  ${wt.branch}`, sx, y + 1.9, sz);
              wt.ports.forEach(([port, cmd], pi) => {
                const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                l.position.set(0.3, y + 1.6 - pi * 0.5, z0 + 1.2);
                pg.add(l);
              });
            });
            // potted plants along each terrace's front, a lantern at the stretch's end
            r.wts.forEach((g, j) => {
              for (const lx of [0.5, r.fw - 0.5]) {
                const pl = envModel(j % 2 ? "potted_plant_02" : "potted_plant_01", { h: 1.2 });
                if (pl) {
                  pl.position.set(lx, FY + (r.wts.length - 1 - j) * RISE, j * TD + TD - 0.5);
                  pg.add(pl);
                }
              }
            });
            const lamp = envModel("wooden_lantern_01", { h: 1.2 });
            if (lamp) {
              lamp.position.set(r.fw - 0.4, FY, r.depth - 0.4);
              pg.add(lamp);
            }
            const [c0x, c0z] = toWorld(r, 0, 0),
              [c1x, c1z] = toWorld(r, r.fw, r.fd),
              zx0 = Math.min(c0x, c1x),
              zx1 = Math.max(c0x, c1x),
              zz0 = Math.min(c0z, c1z),
              zz1 = Math.max(c0z, c1z),
              [mx, mz] = toWorld(r, r.fw / 2, r.fd - 1.0);
            roomName(r.p.proj.name, (zx0 + zx1) / 2, 3.6, (zz0 + zz1) / 2, hx);
            kit.roomCenters.push({ name: r.p.proj.name, pos: new THREE.Vector3(mx, 0.6, mz), zoom: Math.min(1.5, 30 / Math.max(r.fw, r.fd)) });
            WK.zones.push({ name: r.p.proj.name, x0: zx0, z0: zz0, x1: zx1, z1: zz1 });
            spots.set(r.p.proj.name, {
              coffee: new THREE.Vector3(pond.x + 3, 0, pond.z - 1.6),
              cat: cat.position.clone().add(new THREE.Vector3(0, 0, 0.6)),
              catObj: cat,
              sofa: [new THREE.Vector3(tx - 4.8, 0, tz + 1.2), new THREE.Vector3(tx + 4.8, 0, tz + 1.2)],
            });
          }
          for (const r of beds.slice(0, -1)) {
            const [ex, ez] = toWorld(r, r.fw + RG / 2, r.fd / 2);
            real("planter_box_03", { w: 1.0 }, ex, ez, r.ry + Math.PI / 2);
          }
          WK.zones.push({ name: "Lối đi", x0, z0: 0, x1, z1: GAP });
        },
        // the glowing fish pond at the front left of the courtyard: a stone rim, koi, benches; background sessions sit
        yard(T2, R, LWd, LDp) {
          const px = R.position.x,
            pz = R.position.z;
          add(M(G.cyl, stone, [px + 1.8, 0.15, pz - 0.6], [2.6, 0.3, 1.8]), M(G.cyl, glow(0x58d6c8), [px + 1.8, 0.31, pz - 0.6], [2.4, 0.02, 1.6]));
          for (let k = 0; k < 4; k++)
            add(M(G.sph, glow(k % 2 ? 0xff8a4a : 0xffffff), [px + 1.0 + k * 0.6, 0.34, pz - 0.6 + (k % 2 ? 0.4 : -0.3)], [0.1, 0.04, 0.24]));
          if (!real("painted_wooden_bench", { w: 1.8 }, px - 2.6, pz + 1.4, 0)) add(B(1.8, 0.45, 0.5, px - 2.6, 0, pz + 1.4, wood));
          const l = label("Hồ cá · chạy nền", { kind: "sign", size: 0.3, color: T2.ui["--text"], plate: T2.ui["--card"] + "ee", edge: T2.ui["--gold"] + "88" });
          l.position.set(0, 2.6, 0);
          R.add(l);
          kit.yard.forEach((a) => (a.room = "yard"));
          kit.yard.forEach((a, i) => addAgent(T2, a, R, -3.6 + (i % 3) * 1.3, -0.6 + Math.floor(i / 3) * 1.2, true, 40 + i));
        },
        // the arched gate at the front, reception inside it
        lobby(T2) {
          const gx = tx + 4,
            gz = zF - 0.4;
          const arch = new THREE.Mesh(new THREE.TorusGeometry(2.6, 0.22, 8, 24, Math.PI), wood);
          arch.position.set(gx, 2.0, gz);
          add(arch);
          for (const s of [-1, 1]) add(B(0.44, 2.0, 0.44, gx + s * 2.6, 0, gz, wood));
          add(B(2.6, 1.0, 0.8, gx + 4.6, 0, gz - 2.0, wood, 0.02), B(2.8, 0.06, 0.95, gx + 4.6, 1.0, gz - 2.0, toon(0xf1ece4)));
          sign("ikeTerm · nhà kính", gx, 5.4, gz, T2.ui["--acc"]);
          roomName("Cổng vòm · lễ tân", gx, 3.4, gz - 2);
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(gx, 0.6, gz - 2.0), zoom: 1.5 });
          WK.zones.push({ name: "Sảnh", x0: gx - 3, z0: gz - 4, x1: gx + 7, z1: zF });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, gx + 2.0, gz - 2.4);
        },
      };
    },
  };
};
