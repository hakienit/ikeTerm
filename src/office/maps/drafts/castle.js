// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";

// Draft O (docs/ui-sandbox/2026-11-17-office-layouts.html, "Lâu đài"), with live data: a castle in the golden evening,
// the ground floor only. A project is a hall round the courtyard, each a trade of its own: the great hall with banners in
// the team's colour and braziers, the library with its shelves of books, the smithy with its forge, the armoury with a
// cannon and barrels, the chapel. A worktree is half a hall, a red carpet between the halves; agents sit at desks facing
// the courtyard, subagents at small desks in front of them. High curtain walls with battlements close the castle at the
// back and the left, low ones at the front and the right where the overview looks in; round towers at the corners, the
// tallest with a slate roof and a flag. The walk along the back wing is the walkway; the round keep (the Monitor room)
// is the back left corner, the council chamber the back right. In the courtyard: cobbles, a well, a cart of hay, a
// training dummy, trees; the tavern corner where background sessions drink; the gatehouse with the drawbridge over the
// moat at the front (the lobby). Halls fill the back wing, then the left and right wings; the castle grows with them.
export default (kit) => {
  const { G, M, WK, addAgent, anchors, envModel, glow, hemi, keep, kitProp, label, makeCourier, realMat, scene, spots, tex, toon } = kit;
  return {
    name: "Lâu đài",
    env: [
      "Shelf_01",
      "book_encyclopedia_set_01",
      "cannon_01",
      "Barrel_01",
      "Barrel_02",
      "Lantern_01",
      "large_castle_door",
      "wooden_crate_02",
      "round_wooden_table_01",
    ],
    layout({ T, plans, st, GAP }) {
      const SLOT = 3.6,
        HALFG = 2.2, // between the two halves of a hall: the red carpet
        RD = 8.6,
        RG = 1.2, // between two halls: a stone wall
        FY = 0.15,
        WH = 5, // the high walls
        THEMES = ["great", "library", "smithy", "armoury", "chapel"],
        HUE = [0xd9534f, 0x3f6f8f, 0x4c9f6f, 0xe5a33a, 0x7a4e8a, 0x2f8f8f];
      const halls = plans.map((p, i) => {
        const wts = p.proj.worktrees.map((wt) => ({ wt, w: Math.max(1, wt.agents.length) * SLOT }));
        return {
          p,
          i,
          theme: THEMES[i % THEMES.length],
          hue: HUE[i % HUE.length],
          wts,
          len: wts.reduce((a, g) => a + g.w, 0) + HALFG * (wts.length - 1) + 2.0,
          wing: ["back", "left", "right"][i % 3],
        };
      });
      const on = (wing) => halls.filter((r) => r.wing === wing),
        len = (l) => l.reduce((a, r) => a + r.len, 0) + RG * Math.max(0, l.length - 1),
        MONW = st.SW + 1.6,
        COUNCIL = 7,
        PML = 6.8,
        BD = Math.max(RD, st.SD + 1.6),
        COURT = 20,
        W = Math.max(MONW + len(on("back")) + COUNCIL + 2 * RG, COURT + 2 * RD + 2),
        x0 = -W / 2,
        x1 = W / 2,
        Df = Math.max(len(on("left")), len(on("right")) + RG + PML, 14) + 7,
        zB = -0.6 - BD,
        zF = GAP + Df,
        D = zF - zB,
        zc = (zB + zF) / 2,
        zW0 = GAP + 0.6,
        cx0 = x0 + RD + 1,
        cx1 = x1 - RD - 1,
        cz0 = GAP + 1.0,
        cz1 = zF - 1.2;
      {
        let x = x0 + MONW + RG + (W - MONW - COUNCIL - 2 * RG - len(on("back"))) / 2;
        for (const r of on("back")) (Object.assign(r, { ox: x, oz: zB, ry: 0, fw: r.len, fd: BD }), (x += r.len + RG));
        let z = zW0;
        for (const r of on("left")) (Object.assign(r, { ox: x0, oz: z + r.len, ry: Math.PI / 2, fw: r.len, fd: RD }), (z += r.len + RG));
        z = zW0;
        for (const r of on("right")) (Object.assign(r, { ox: x1, oz: z, ry: -Math.PI / 2, fw: r.len, fd: RD }), (z += r.len + RG));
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
      const stone = toon(0xb9b2a4),
        slate = toon(0x4a5a78),
        wood = toon(0x8a5f3c),
        woodD = toon(0x5e4028),
        carpet = toon(0xa8322e);
      const stoneM = (w, h) =>
        keep(`castleStone${Math.round(w)}x${Math.round(h)}`, () => {
          const t = tex(128, 128, (g) => {
            g.fillStyle = "#9f988a";
            g.fillRect(0, 0, 128, 128);
            for (let r = 0; r < 4; r++)
              for (let c = -1; c < 2; c++) {
                g.fillStyle = ["#c4bdaf", "#b3ac9d", "#bdb6a8", "#cac3b6"][(r * 3 + c * 5 + 7) % 4];
                g.fillRect(c * 64 + (r % 2) * 32 + 2, r * 32 + 2, 60, 28);
              }
          });
          t.wrapS = t.wrapT = THREE.RepeatWrapping;
          t.repeat.set(Math.max(1, w / 4), Math.max(1, h / 2.5));
          return new THREE.MeshStandardMaterial({ map: t, roughness: 0.95 });
        });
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
      /** A curtain wall from (ax, az) to (bx, bz), `h` high, with battlements; a gap at `gap` when given. */
      const wall = (ax, az, bx, bz, h, gap = null) => {
        const alongX = az === bz,
          a0 = alongX ? ax : az,
          a1 = alongX ? bx : bz,
          seg = (s0, s1) => {
            const l = s1 - s0;
            if (l < 0.2) return;
            const m = (s0 + s1) / 2;
            add(B(alongX ? l : 1.2, h, alongX ? 1.2 : l, alongX ? m : ax, 0, alongX ? az : m, stoneM(l, h)));
            const n = Math.max(2, Math.round(l / 1.7));
            for (let k = 0; k < n; k++) {
              const t = s0 + 0.5 + (k * (l - 1)) / (n - 1);
              add(B(alongX ? 0.85 : 1.2, 0.7, alongX ? 1.2 : 0.85, alongX ? t : ax, h, alongX ? az : t, stone));
            }
          };
        if (gap === null) seg(a0, a1);
        else (seg(a0, gap - 2.4), seg(gap + 2.4, a1));
      };
      const tower = (x, z, r, h, roof, hue) => {
        add(M(G.cyl, stoneM(r * 6, h), [x, h / 2, z], [r, h, r]), M(G.cyl, stone, [x, h + 0.3, z], [r + 0.3, 0.6, r + 0.3]));
        if (roof) {
          add(
            M(G.cone, slate, [x, h + 0.6 + r * 0.8, z], [r + 0.5, r * 1.6, r + 0.5]),
            M(G.cyl, woodD, [x, h + r * 1.6 + 1.6, z], [0.05, 2, 0.05]),
            B(1.0, 0.6, 0.04, x + 0.5, h + r * 1.6 + 2.0, z, glow(hue)),
          );
        } else
          for (let k = 0; k < 8; k++) {
            const a = (k * Math.PI) / 4,
              b = B(0.7, 0.6, 0.5, x + Math.cos(a) * (r + 0.05), h + 0.6, z + Math.sin(a) * (r + 0.05), stone);
            b.rotation.y = -a + Math.PI / 2;
            add(b);
          }
      };
      // ── the moat, the stone bank, the courtyard's cobbles, the walls and the towers ──
      scene.background = new THREE.Color(0xbcd6f0);
      scene.fog = new THREE.Fog(0xffe6cc, 90, 190);
      hemi.color.setHex(0xfff6e8);
      hemi.groundColor.setHex(0x8fae7a);
      add(M(G.box, realMat("pavement", W, D), [0, -0.05, zc], [W, 0.1, D]));
      (kit.world.userData.outdoor ??= []).push({ x0: cx0, z0: cz0, x1: cx1, z1: cz1 });
      wall(x0 - 0.6, zB - 0.6, x1 + 0.6, zB - 0.6, WH);
      wall(x0 - 0.6, zB - 0.6, x0 - 0.6, zF + 0.6, WH);
      wall(x1 + 0.6, zB - 0.6, x1 + 0.6, zF + 0.6, 1.3);
      const gateX = (cx0 + cx1) / 2;
      wall(x0 - 0.6, zF + 0.6, x1 + 0.6, zF + 0.6, 1.3, gateX);
      tower(x1 + 0.6, zB - 0.6, 2.8, 9.5, true, HUE[0]);
      tower(x0 - 0.6, zB - 0.6, 2.4, 6.2, false);
      tower(x0 - 0.6, zF + 0.6, 2.4, 2.6, false);
      tower(x1 + 0.6, zF + 0.6, 2.4, 2.6, false);
      // the moat round the walls, and the drawbridge across it at the gate
      const MW = 5;
      for (const [w, d, x, z] of [
        [W + 2 * MW + 4, MW, 0, zB - 1.2 - MW / 2],
        [W + 2 * MW + 4, MW, 0, zF + 1.2 + MW / 2],
        [MW, D + 2.4, x0 - 1.2 - MW / 2, zc],
        [MW, D + 2.4, x1 + 1.2 + MW / 2, zc],
      ])
        add(B(w, 0.05, d, x, -0.14, z, glow(0x5fa8d8))); // over the ground round the castle, so it shows
      add(M(G.box, realMat("floor", 5.4, MW + 2.4), [gateX, 0.0, zF + 1.2 + MW / 2], [5.4, 0.2, MW + 2.4]));
      for (const s of [-1, 1]) add(M(G.cyl, toon(0x3a3a44), [gateX + s * 2.6, 2.4, zF + 1.6], [0.03, 5.4, 0.03], [1.1, 0, 0]));
      // the walk along the back wing: the walkway
      add(M(G.box, realMat("floor", W, GAP + 1.2), [0, FY / 2, GAP / 2], [W, FY, GAP + 1.2]));
      // ── the round keep in the back left corner (the Monitor room inside, buildStation) ──
      {
        const kx = x0 + MONW / 2,
          kz = zB + BD / 2;
        // its wall: a ring broken towards the walkway
        for (let k = 0; k < 24; k++) {
          const a = (k / 24) * Math.PI * 2;
          if (Math.sin(a) > 0.45) continue; // the open side faces the walkway (+z)
          const b = B(1.6, 2.6, 0.8, kx + Math.cos(a) * (MONW / 2 + 0.6), 0, kz + Math.sin(a) * (BD / 2 + 0.2), stoneM(2, 3));
          b.rotation.y = -a + Math.PI / 2;
          add(b);
        }
        const orb = M(G.sph, glow(0x7fe0ff), [kx + MONW / 2 - 0.6, 1.6, kz - BD / 2 + 1.2], [0.4, 0.4, 0.4]);
        add(M(G.cyl, stone, [kx + MONW / 2 - 0.6, 0.6, kz - BD / 2 + 1.2], [0.3, 1.2, 0.3]), orb);
        sign("Tháp canh", kx, 3.6, kz + BD / 2 - 0.6, "#5ad1ff");
      }
      // ── the council chamber in the back right corner ──
      {
        const ax = x1 - COUNCIL,
          mx = x1 - COUNCIL / 2,
          mz = zB + BD / 2;
        add(M(G.box, realMat("floor", COUNCIL, BD), [mx, FY / 2, mz], [COUNCIL, FY, BD]));
        add(B(0.8, WH - 1.5, BD, ax, 0, mz, stoneM(BD, WH - 1.5)));
        if (!real("round_wooden_table_01", { w: 2.4 }, mx, mz, 0, FY)) add(M(G.cyl, wood, [mx, FY + 0.75, mz], [1.2, 0.08, 1.2]));
        for (let k = 0; k < 6; k++) {
          const a = (k / 6) * Math.PI * 2;
          add(B(0.5, 0.9, 0.5, mx + Math.cos(a) * 1.8, FY, mz + Math.sin(a) * 1.8, woodD));
        }
        sign("Phòng hội đồng · họp", mx, 3.2, mz);
        WK.zones.push({ name: "Phòng hội đồng", x0: ax, z0: zB, x1, z1: -0.6 });
      }
      // ── the PM's quarters: the front end of the right wing ──
      {
        const z0 = zW0 + len(on("right")) + (on("right").length ? RG : 0),
          ax = x1 - RD,
          az = z0,
          bz = Math.min(z0 + PML, zF - 1.0),
          mx = x1 - RD / 2,
          mz = (az + bz) / 2,
          door = az + 1.6;
        add(M(G.box, realMat("floor", RD, bz - az), [mx, FY / 2, mz], [RD, FY, bz - az]));
        add(B(RD, 2.6, 0.6, mx, 0, az, stoneM(RD, 2.6)));
        add(B(0.6, 2.6, bz - door - 0.8, ax, 0, (door + 0.8 + bz) / 2, stoneM(bz - door, 2.6)));
        add(B(1.6, 0.75, 0.8, mx + 1.0, FY, mz, wood, 0.02));
        real("Lantern_01", { h: 0.6 }, mx + 1.4, mz, 0, FY + 0.75);
        sign("Phòng PM", mx, 3.0, az);
        const g = new THREE.Group();
        g.position.set(mx, 0, mz);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3(ax + 0.9 - mx, 0, door - mz);
        WK.zones.push({ name: "Phòng PM", x0: ax, z0: az, x1, z1: bz });
      }
      // ── the courtyard: a well, a hay cart, a training dummy, trees ──
      {
        const gx = (cx0 + cx1) / 2,
          gz = (cz0 + cz1) / 2;
        add(
          M(G.cyl, stone, [gx, 0.45, gz - 1], [1.2, 0.9, 1.2]),
          M(G.cyl, glow(0x4f9ad0), [gx, 0.85, gz - 1], [0.95, 0.05, 0.95]),
          M(G.cone, slate, [gx, 2.6, gz - 1], [1.6, 0.9, 1.6]),
        );
        for (const s of [-1, 1]) add(M(G.cyl, woodD, [gx + s * 1.1, 1.1, gz - 1], [0.08, 2.2, 0.08]));
        add(B(2.6, 0.9, 1.5, gx + 5, 0.5, gz + 2, wood), M(G.sph, toon(0xe8c85a), [gx + 5, 1.6, gz + 2], [1.2, 0.7, 0.7]));
        for (const s of [-1, 1]) add(M(G.cyl, woodD, [gx + 5 + s * 0.9, 0.5, gz + 2.8], [0.5, 0.12, 0.5], [Math.PI / 2, 0, 0]));
        add(
          M(G.cyl, woodD, [gx - 5, 0.9, gz + 1], [0.08, 1.8, 0.08]),
          B(1.4, 0.1, 0.1, gx - 5, 1.3, gz + 1, woodD),
          M(G.sph, toon(0xe8c85a), [gx - 5, 2.0, gz + 1], [0.3, 0.3, 0.3]),
        );
        for (const [x, z] of [
          [cx0 + 1.5, cz0 + 2],
          [cx1 - 1.5, cz0 + 2],
        ]) {
          add(M(G.cyl, toon(0x6b4f36), [x, 1.2, z], [0.2, 2.4, 0.2]), M(G.sph, toon(0x5cab66), [x, 3.1, z], [1.6, 1.4, 1.6]));
        }
        sign("Sân trong", gx, 2.0, gz + 3);
      }
      const tavern = { x: cx1 - 4.5, z: cz1 - 3.0, w: 8, d: 4.4 };
      return {
        lobbyX: gateX - 5,
        stationX: x0 + 0.8,
        stationZ: zB + 0.4 + st.SD / 2,
        room: () => null,
        yardX: tavern.x,
        yardZ: tavern.z,
        yardW: tavern.w,
        yardD: tavern.d,
        yardName: "Quán rượu",
        open: true,
        pmFace: Math.PI / 2,
        stationFloor: (w, d) => realMat("floor", w, d),
        rooms() {
          let look = 0;
          const cat = kitProp(T, "pet");
          cat.position.set(gateX + 3, 0, GAP / 2 + 0.2);
          add(cat);
          for (const r of halls) {
            const pg = new THREE.Group();
            pg.position.set(r.ox, 0, r.oz);
            pg.rotation.y = r.ry;
            add(pg);
            const P = (w, h, d, x, y, z, c) => pg.add(B(w, h, d, x, y, z, c)),
              hx = "#" + new THREE.Color(r.hue).lerp(new THREE.Color(0xffffff), 0.35).getHexString();
            const fl = M(
              G.box,
              r.theme === "smithy" ? realMat("pavement", r.fw, r.fd) : realMat("floor", r.fw, r.fd),
              [r.fw / 2, FY / 2, r.fd / 2],
              [r.fw, FY, r.fd],
            );
            fl.userData.walk = true;
            pg.add(fl);
            // the stone walls between halls, low enough to see over
            for (const lx of [0, r.fw]) P(0.6, 2.2, r.fd - 1.8, lx, 0, (r.fd - 1.8) / 2, stoneM(r.fd, 2.2));
            const [c0x, c0z] = toWorld(r, 0, 0),
              [c1x, c1z] = toWorld(r, r.fw, r.fd),
              zx0 = Math.min(c0x, c1x),
              zx1 = Math.max(c0x, c1x),
              zz0 = Math.min(c0z, c1z),
              zz1 = Math.max(c0z, c1z),
              [mx, mz] = toWorld(r, r.fw / 2, r.fd - 1.2);
            const title = { great: "đại sảnh", library: "thư viện", smithy: "lò rèn", armoury: "kho vũ khí", chapel: "nhà nguyện" }[r.theme];
            roomName(`${r.p.proj.name} · ${title}`, (zx0 + zx1) / 2, 4.6, (zz0 + zz1) / 2, hx);
            kit.roomCenters.push({ name: r.p.proj.name, pos: new THREE.Vector3(mx, 0.6, mz), zoom: Math.min(1.5, 30 / Math.max(r.fw, r.fd)) });
            WK.zones.push({ name: r.p.proj.name, x0: zx0, z0: zz0, x1: zx1, z1: zz1 });
            // banners in the team's colour on the back, and the hall's trade along its back wall
            for (let x = 1.4; x < r.fw - 1; x += 3.4) {
              P(1.2, 2.6, 0.06, x, 1.4, 0.06, glow(r.hue));
              if (r.theme === "great" && x + 1.7 < r.fw) {
                pg.add(M(G.cyl, toon(0x3a3a44), [x + 1.7, 0.65, 0.7], [0.18, 1.3, 0.18]), M(G.cone, glow(0xff9a4a), [x + 1.7, 1.6, 0.7], [0.3, 0.5, 0.3]));
              }
            }
            const back = (id, fit, lx, ry = 0) => {
              const m = envModel(id, fit);
              if (!m) return false;
              m.position.set(lx, FY, 0.5);
              m.rotation.y = ry;
              pg.add(m);
              return true;
            };
            if (r.theme === "library") for (let x = 1.0; x < r.fw - 1; x += 2.4) back("Shelf_01", { h: 2.0 }, x) || P(1.6, 2.4, 0.4, x, FY, 0.3, woodD);
            if (r.theme === "smithy") {
              P(2.6, 2.2, 1.6, r.fw - 2.0, FY, 0.9, stoneM(2.6, 2.2));
              P(1.4, 0.9, 0.1, r.fw - 2.0, FY + 0.3, 1.72, glow(0xff7a2a));
              P(0.9, 0.5, 0.5, r.fw - 4.4, FY, 1.2, woodD);
              P(1.1, 0.3, 0.45, r.fw - 4.4, FY + 0.5, 1.2, 0x3a3a44);
            }
            if (r.theme === "armoury") {
              back("cannon_01", { w: 2.0 }, r.fw - 2.0, Math.PI / 2);
              back("Barrel_01", { h: 0.9 }, 1.0);
              back("Barrel_02", { h: 0.9 }, 1.9);
            }
            if (r.theme === "chapel") for (let x = 1.4; x < r.fw - 1; x += 3.4) P(0.8, 2.6, 0.06, x + 1.7, 1.2, 0.07, toon(0x9fd4ef));
            let gx = 1.0;
            r.wts.forEach((g, j) => {
              const { wt } = g,
                C2 = new THREE.Group();
              C2.position.set(gx + SLOT / 2, FY, 2.6);
              pg.add(C2);
              C2.userData.wt = wt.name;
              anchors.set(wt.name, C2);
              wt.agents.forEach((a) => ((a.branch = wt.branch), (a.room = r.p.proj.name)));
              wt.agents.forEach((a, k) => {
                a.helperAt = (h) => [(h % 2) * 1.5 - 0.75, 2.4 + Math.floor(h / 2) * 1.3];
                addAgent(T, a, C2, k * SLOT, 0, false, look + k * 5);
              });
              look += 4;
              const [sx, sz] = toWorld(r, gx + g.w / 2, r.fd - 0.4);
              sign(`${wt.name}  ·  ${wt.branch}`, sx, 2.2, sz);
              wt.ports.forEach(([port, cmd], pi) => {
                const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                l.position.set(gx + 0.2, FY + 1.6 - pi * 0.5, 2.6);
                pg.add(l);
              });
              gx += g.w;
              if (j < r.wts.length - 1) P(HALFG - 0.4, 0.03, r.fd - 0.6, gx + HALFG / 2, FY, r.fd / 2, carpet); // the red carpet between the halves
              gx += HALFG;
            });
            spots.set(r.p.proj.name, {
              coffee: new THREE.Vector3(tavern.x + 1.5, 0, tavern.z),
              cat: cat.position.clone().add(new THREE.Vector3(0, 0, 0.6)),
              catObj: cat,
              sofa: [new THREE.Vector3(tavern.x - 1.6, 0, tavern.z), new THREE.Vector3(tavern.x - 0.2, 0, tavern.z)],
            });
          }
          WK.zones.push({ name: "Hành lang", x0, z0: 0, x1, z1: GAP });
        },
        // the tavern corner of the courtyard: a round table, mugs, barrels
        yard(T2, R, LWd, LDp) {
          const px = R.position.x,
            pz = R.position.z;
          add(M(G.box, realMat("floor", LWd, LDp), [px, FY / 2, pz], [LWd, FY, LDp]));
          add(M(G.cyl, wood, [px, FY + 0.88, pz], [1.0, 0.08, 1.0]), M(G.cyl, woodD, [px, FY + 0.45, pz], [0.1, 0.9, 0.1]));
          for (const dx of [-0.4, 0.3]) add(M(G.cyl, toon(0xd9b26a), [px + dx, FY + 1.02, pz], [0.1, 0.2, 0.1]));
          for (const [dx, dz] of [
            [LWd / 2 - 0.8, -1.0],
            [LWd / 2 - 0.7, 0.4],
          ])
            if (!real("Barrel_02", { h: 1.0 }, px + dx, pz + dz, dx, FY)) add(M(G.cyl, wood, [px + dx, FY + 0.5, pz + dz], [0.45, 1.0, 0.45]));
          const l = label("Quán rượu · chạy nền", {
            kind: "sign",
            size: 0.3,
            color: T2.ui["--text"],
            plate: T2.ui["--card"] + "ee",
            edge: T2.ui["--gold"] + "88",
          });
          l.position.set(0, 2.8, 0);
          R.add(l);
          kit.yard.forEach((a) => (a.room = "yard"));
          kit.yard.forEach((a, i) => addAgent(T2, a, R, -2.2 + (i % 3) * 1.6, 0.9, true, 40 + i));
        },
        // the gatehouse at the front: two square towers, the portcullis arch, reception inside
        lobby(T2) {
          const gz = zF + 0.6;
          for (const s of [-1, 1]) {
            add(B(2.6, 4.4, 2.6, gateX + s * 3.6, 0, gz, stoneM(2.6, 4.4)));
            for (const dx of [-0.9, 0.9]) for (const dz of [-0.9, 0.9]) add(B(0.7, 0.6, 0.7, gateX + s * 3.6 + dx, 4.4, gz + dz, stone));
          }
          add(B(6.0, 0.9, 1.4, gateX, 3.4, gz, stone));
          sign("ikeTerm", gateX, 4.4, gz + 0.8, T2.ui["--acc"]);
          add(B(2.6, 1.0, 0.8, gateX - 4.6, FY, gz - 3.4, wood, 0.02), B(2.8, 0.06, 0.95, gateX - 4.6, FY + 1.0, gz - 3.4, 0xf1ece4));
          real("Lantern_01", { h: 0.6 }, gateX - 3.6, gz - 3.4, 0, FY + 1.06);
          roomName("Cổng thành · lễ tân", gateX, 3.6, gz - 3);
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(gateX, 0.6, gz - 2.8), zoom: 1.5 });
          WK.zones.push({ name: "Sảnh", x0: gateX - 4.5, z0: cz1 - 4, x1: gateX + 4.5, z1: zF });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, gateX - 2.0, gz - 2.4);
        },
      };
    },
  };
};
