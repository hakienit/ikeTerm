// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";

// Draft K (docs/ui-sandbox/2026-11-17-office-layouts.html, "Thuyền buồm"), with live data: a long wooden sailing ship
// moored along a pier out in blue water. Each project has a stretch of deck, a step higher than the one before from the
// bow to the stern; masts split a stretch into its worktrees, each flying the project's colour; agents sit at desks
// across the deck facing the pier, their subagents in front of them by the rail. The quarterdeck at the stern is the
// Monitor room, by the ship's wheel. On the pier: the gangway and the ticket booth (the lobby), the harbour master's hut
// (the PM's room) at its left end, and anglers at its right end where background sessions fish. The ship grows with the
// projects; the pier with the ship.
export default (kit) => {
  const { G, M, WK, addAgent, anchors, envModel, glow, hemi, keep, kitProp, label, makeCourier, realMat, scene, spots, tex, toon } = kit;
  return {
    name: "Thuyền buồm",
    env: ["Barrel_01", "Barrel_02", "wooden_crate_01", "wooden_crate_02", "wooden_bucket_01", "wooden_lantern_01", "potted_plant_02"],
    layout({ T, plans, st, GAP }) {
      const SLOT = 3.2,
        WG = 1.8, // between two worktrees: a mast
        EDGE = 1.4,
        DY = 0.45, // a stretch of deck is this much above the one before: a step
        Y0 = 1.2,
        BOW = 9,
        BEAM = Math.max(11, st.SD + 1.8),
        N = plans.length,
        HUE = [0xe5484d, 0x2bb7a3, 0xf2c14e, 0x7c7cf5, 0x4f8cff, 0x8fb83a];
      const segs = plans.map((p, i) => {
        const wts = p.proj.worktrees.map((wt) => ({ wt, w: Math.max(1, wt.agents.length) * SLOT }));
        return {
          p,
          i,
          hue: HUE[i % HUE.length],
          wts,
          len: Math.max(10, wts.reduce((a, g) => a + g.w, 0) + WG * Math.max(0, wts.length - 1) + 2 * EDGE),
          y: Y0 + DY * (i + 1),
        };
      });
      const STERN = st.SW + 3.5,
        L = BOW + segs.reduce((a, s) => a + s.len, 0) + STERN,
        sx0 = -L / 2,
        zH0 = -0.6, // the hull's side on the pier
        zH1 = zH0 - BEAM,
        zD0 = zH0 - 0.25, // the deck inside the bulwarks
        zD1 = zH1 + 0.25,
        zc = (zH0 + zH1) / 2,
        yS = Y0 + DY * (N + 1), // the quarterdeck
        PD = GAP + 6.5, // the pier's depth
        px0 = sx0 - 8,
        px1 = sx0 + L + 8;
      {
        let x = sx0 + BOW;
        for (const s of segs) (Object.assign(s, { x0: x, x1: x + s.len, mid: x + s.len / 2 }), (x += s.len));
      }
      const stX0 = sx0 + BOW + segs.reduce((a, s) => a + s.len, 0),
        stX1 = sx0 + L;
      // ── helpers ──
      const add = (...m) => kit.world.add(...m);
      const mt = (c) => (typeof c === "number" ? toon(c) : c);
      const B = (w, h, d, x, y, z, c, ink = 0) => M(G.box, mt(c), [x, y + h / 2, z], [w, h, d], [0, 0, 0], ink);
      const walkOn = (m) => ((m.userData.walk = true), m);
      const rope = toon(0xc9b38a),
        iron = toon(0x2b2b33),
        brass = toon(0xc9a24a),
        sailM = toon(0xf4efe2),
        spar = toon(0x6b4a2f);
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
      const line = (pts, color = 0x3a3024) =>
        add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts.map((p) => new THREE.Vector3(...p))), new THREE.LineBasicMaterial({ color })));
      // planks: the hull's dark tarred strakes, the deck's pale scrubbed boards
      const planks = (key, bg, seam, rep) =>
        keep(`ship${key}`, () =>
          toon(0xffffff, {
            map: tex(
              64,
              64,
              (g) => {
                g.fillStyle = bg;
                g.fillRect(0, 0, 64, 64);
                g.fillStyle = seam;
                for (let i = 0; i < 64; i += 8) g.fillRect(0, i, 64, 1.5);
                for (let i = 0; i < 64; i += 8) g.fillRect(((i * 13) % 64) | 0, i, 1.5, 8);
              },
              rep,
            ),
          }),
        );
      const hullM = planks("Hull", "#5a3a22", "#3a2514", [L / 6, 2]),
        deckM = (w, d) => planks(`Deck${Math.round(w)}x${Math.round(d)}`, "#d9bf94", "#a88a5e", [w / 2, d / 2]);
      // ── a bright day on the water ──
      scene.background = new THREE.Color(0xbfe3f5);
      scene.fog = new THREE.Fog(0xbfe3f5, 100, 220);
      hemi.color.setHex(0xffffff);
      hemi.groundColor.setHex(0x7fc4e8);
      // ── the pier: boards on piles, bollards along its edge, lamps, crates and barrels ──
      add(walkOn(M(G.box, realMat("floor", px1 - px0, PD + 0.4), [(px0 + px1) / 2, -0.15, (PD - 0.4) / 2], [px1 - px0, 0.3, PD + 0.4])));
      for (let x = px0 + 0.5; x < px1; x += 3) for (const z of [-0.3, PD - 0.2]) add(M(G.cyl, toon(0x4a3422), [x, -1.6, z], [0.22, 3.0, 0.22]));
      const bollards = [];
      for (let x = sx0 + 4; x < sx0 + L - 2; x += 10) {
        add(M(G.cyl, iron, [x, 0.3, -0.15], [0.2, 0.6, 0.2]), M(G.cyl, iron, [x, 0.62, -0.15], [0.26, 0.08, 0.26]));
        bollards.push(x);
      }
      for (let x = px0 + 4; x < px1 - 2; x += 14) {
        add(M(G.cyl, iron, [x, 2.0, PD - 0.4], [0.07, 4, 0.07]), M(G.sph, glow(0xfff1d0), [x, 4.1, PD - 0.4], [0.22, 0.22, 0.22]));
      }
      // ── the hull: the bow's wedge, a stretch per project, the quarterdeck; each a step higher ──
      const hull = (x0, x1, top) => {
        const h = top + 1.8;
        add(walkOn(M(G.box, hullM, [(x0 + x1) / 2, top - h / 2, zc], [x1 - x0, h, BEAM])));
        add(walkOn(M(G.box, deckM(x1 - x0, BEAM - 0.5), [(x0 + x1) / 2, top + 0.01, zc], [x1 - x0, 0.02, BEAM - 0.5])));
        // a white band under the rail, the dark bottom at the waterline
        for (const z of [zH0 + 0.01, zH1 - 0.01])
          add(B(x1 - x0, 0.28, 0.02, (x0 + x1) / 2, top - 0.5, z, toon(0xf4efe2)), B(x1 - x0, 0.6, 0.02, (x0 + x1) / 2, -0.9, z, toon(0x27406b)));
      };
      const bulwark = (x0, x1, top, gaps = []) => {
        for (const z of [zH0 - 0.12, zH1 + 0.12]) {
          let a = x0;
          for (const [g0, g1] of [...(z === zH0 - 0.12 ? gaps : []), [x1, x1]]) {
            if (g0 > a) add(B(g0 - a, 0.9, 0.25, (a + g0) / 2, top, z, hullM), B(g0 - a, 0.08, 0.34, (a + g0) / 2, top + 0.9, z, spar));
            a = g1;
          }
        }
      };
      {
        // the bow: a wedge from the first stretch to the stem, the bowsprit, the anchor and the bell
        const sh = new THREE.Shape();
        sh.moveTo(sx0 + BOW, -zH0);
        sh.lineTo(sx0 + BOW, -zH1);
        sh.quadraticCurveTo(sx0 + BOW * 0.35, -zH1 - 0.5, sx0, -zc);
        sh.quadraticCurveTo(sx0 + BOW * 0.35, -zH0 + 0.5, sx0 + BOW, -zH0);
        const h = Y0 + 1.8 + 0.9;
        const bow = new THREE.Mesh(new THREE.ExtrudeGeometry(sh, { depth: h, bevelEnabled: false }).rotateX(-Math.PI / 2), hullM);
        bow.position.y = -1.8;
        bow.castShadow = bow.receiveShadow = true;
        add(walkOn(bow));
        const inner = new THREE.Shape();
        inner.moveTo(sx0 + BOW, -zD0);
        inner.lineTo(sx0 + BOW, -zD1);
        inner.quadraticCurveTo(sx0 + BOW * 0.4, -zD1 - 0.4, sx0 + 0.8, -zc);
        inner.quadraticCurveTo(sx0 + BOW * 0.4, -zD0 + 0.4, sx0 + BOW, -zD0);
        const deck = new THREE.Mesh(new THREE.ExtrudeGeometry(inner, { depth: 0.92, bevelEnabled: false }).rotateX(-Math.PI / 2), deckM(BOW, BEAM));
        deck.position.y = Y0 + 0.01;
        add(walkOn(deck));
        const bs = walkOn(M(G.cyl, spar, [sx0 - 2.4, Y0 + 2.2, zc], [0.16, 7, 0.16]));
        bs.rotation.z = Math.PI / 2 - 0.3;
        add(bs);
        // the forecastle's top, a step over the first stretch: the windlass and the bell on it
        add(
          M(G.cyl, iron, [sx0 + BOW - 2.2, Y0 + 1.3, zc], [0.4, 0.8, 0.4], [Math.PI / 2, 0, 0]),
          M(G.tor, brass, [sx0 + BOW - 2.2, Y0 + 2.9, zc + 1.4], [0.25, 0.25, 0.25]),
        );
        add(B(0.1, 2.0, 0.1, sx0 + BOW - 2.2, Y0 + 0.93, zc + 1.4, spar));
        line([
          [sx0 - 5.4, Y0 + 3.2, zc],
          [sx0 + BOW + 4, Y0 + 15.5, zc],
        ]);
      }
      const decks = [];
      for (const s of segs) {
        hull(s.x0, s.x1, s.y);
        decks.push({ x0: s.x0, z0: zD1, x1: s.x1, z1: zD0, y: s.y });
      }
      hull(stX0, stX1, yS);
      decks.push({ x0: stX0, z0: zD1, x1: stX1, z1: zD0, y: yS });
      // the gangway from the pier up to the first stretch, through a gap in its rail
      const gx = segs.length ? segs[0].x0 + 2.4 : stX0 + 2.4,
        gy = segs.length ? segs[0].y : yS;
      {
        const len = Math.hypot(3.0, gy),
          gw = walkOn(M(G.box, realMat("floor", 1.4, len), [gx, gy / 2 + 0.05, 0.1], [1.4, 0.1, len]));
        gw.rotation.x = Math.atan2(gy, 3.0);
        add(gw);
        for (const s of [-1, 1]) {
          const r = walkOn(M(G.box, rope, [gx + s * 0.68, gy / 2 + 0.95, 0.1], [0.04, 0.04, len]));
          r.rotation.x = Math.atan2(gy, 3.0);
          add(r);
        }
      }
      const stairs = [{ x0: gx - 0.7, z0: -1.4, x1: gx + 0.7, z1: 1.6, y0: gy, y1: 0, alongZ: true }];
      segs.forEach((s, i) => bulwark(s.x0, s.x1, s.y, i === 0 ? [[gx - 0.8, gx + 0.8]] : []));
      bulwark(stX0, stX1, yS);
      // mooring lines from the bollards up to the rail
      for (const x of bollards)
        line([
          [x, 0.6, -0.15],
          [x + 1.2, 1.0, -0.3],
          [x + 2.0, Y0 + 1.0, zH0],
        ]);
      // ── the masts: one between two worktrees, its yards with the sails furled, its shrouds, a flag on top ──
      const mast = (x, y, hue, tall = 15) => {
        add(M(G.cyl, spar, [x, y + tall / 2, zc], [0.22, tall, 0.22]));
        for (const [h, w] of [
          [tall * 0.42, BEAM * 0.85],
          [tall * 0.66, BEAM * 0.68],
          [tall * 0.86, BEAM * 0.5],
        ]) {
          add(
            M(G.cyl, spar, [x, y + h, zc], [0.09, w, 0.09], [Math.PI / 2, 0, 0]),
            M(G.cyl, sailM, [x + 0.12, y + h - 0.2, zc], [0.2, w * 0.92, 0.2], [Math.PI / 2, 0, 0]),
          );
        }
        add(M(G.cyl, spar, [x, y + tall * 0.55, zc], [0.9, 0.12, 0.9]));
        add(M(G.plane, toon(hue, { side: THREE.DoubleSide }), [x + 0.7, y + tall + 0.3, zc], [1.4, 0.8, 1]));
        add(M(G.box, glow(0xffd08a), [x, y + 2.8, zc + 0.3], [0.2, 0.3, 0.2]));
        for (const z of [zH0 - 0.1, zH1 + 0.1])
          for (const dx of [-1.2, 0, 1.2])
            line([
              [x + dx, y + 0.9, z],
              [x, y + tall * 0.55, zc + (z > zc ? 0.4 : -0.4)],
            ]);
        for (const dx of [-1, 1])
          line(
            [
              [x, y + tall * 0.95, zc],
              [x + dx * 7, y + 1, zc],
            ],
            0x5a4a36,
          );
      };
      for (const s of segs) {
        let x = s.x0 + EDGE;
        s.wts.forEach((g, j) => {
          g.x = x;
          x += g.w + WG;
          if (j < s.wts.length - 1) mast(x - WG / 2, s.y, s.hue, 15 + (s.i % 2) * 2);
        });
        if (s.wts.length === 1) mast(s.x0 + 0.7, s.y, s.hue, 14); // at the stretch's end, clear of the desks
      }
      // ── the quarterdeck: the wheel, lanterns at the stern, the ensign ──
      {
        const wx = stX1 - 1.6;
        add(B(0.3, 1.0, 0.3, wx, yS, zc, spar));
        const wheel = M(G.tor, spar, [wx - 0.2, yS + 1.3, zc], [0.55, 0.55, 0.55]);
        wheel.rotation.y = Math.PI / 2;
        add(wheel);
        for (let k = 0; k < 4; k++) {
          const sp = M(G.box, spar, [wx - 0.2, yS + 1.3, zc], [0.04, 1.4, 0.04]);
          sp.rotation.x = (k * Math.PI) / 4;
          add(sp);
        }
        for (const z of [zH0 - 0.3, zH1 + 0.3]) real("wooden_lantern_01", { h: 0.9 }, stX1 - 0.4, z, 0, yS + 0.9);
        add(
          M(G.cyl, spar, [stX1 + 0.2, yS + 2.5, zc], [0.06, 5, 0.06]),
          M(G.plane, toon(0x27406b, { side: THREE.DoubleSide }), [stX1 + 1.0, yS + 4.6, zc], [1.6, 1.0, 1]),
        );
        // the transom: the stern windows lit inside
        for (let k = 0; k < 4; k++) add(B(0.05, 0.7, 1.2, stX1 + 0.01, yS - 1.4, zc - 3 + k * 2, glow(0xffd08a)));
        sign("Buồng lái · Monitor", (stX0 + stX1) / 2, yS + 4.2, zD0, "#5ad1ff");
      }
      // ── the harbour master's hut at the left end of the pier: the PM's room ──
      {
        const ax = px0 + 1.0,
          bx = ax + 7,
          az = GAP + 0.6,
          bz = PD - 0.6,
          mx = (ax + bx) / 2,
          mz = (az + bz) / 2,
          door = bx - 1.2,
          wd = planks("Hut", "#7a5232", "#55391f", [3, 1]);
        for (const [a, b] of [
          [ax, door - 0.6],
          [door + 0.6, bx],
        ])
          add(B(b - a, 1.0, 0.15, (a + b) / 2, 0, az, wd), B(b - a, 0.1, 0.18, (a + b) / 2, 2.4, az, wd));
        for (const x of [ax, bx]) add(B(0.15, 2.5, bz - az, x, 0, mz, wd));
        add(B(bx - ax, 1.0, 0.15, mx, 0, bz, wd), B(bx - ax, 0.1, 0.18, mx, 2.4, bz, wd)); // low on the overview's side, its windows open
        add(B(1.6, 0.74, 0.8, mx - 0.6, 0, bz - 1.0, toon(0x8a5f3c), 0.02));
        add(M(G.tor, brass, [mx + 1.4, 1.6, bz - 0.1], [0.35, 0.35, 0.35]), M(G.sph, toon(0xf4efe2), [mx + 1.4, 1.6, bz - 0.08], [0.3, 0.3, 0.05]));
        real("potted_plant_02", { h: 1.1 }, ax + 0.6, bz - 0.6);
        sign("Phòng PM · trạm cảng", mx, 3.0, az);
        const g = new THREE.Group();
        g.position.set(mx, 0, mz);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3(door - mx, 0, az + 1.0 - mz);
        WK.zones.push({ name: "Phòng PM", x0: ax, z0: az, x1: bx, z1: bz });
      }
      // crates and barrels on the pier, out of the walkway
      for (let x = px0 + 12; x < px1 - 12; x += 11) {
        if (Math.abs(x - gx) < 7) continue;
        real((x | 0) % 2 ? "wooden_crate_01" : "Barrel_02", { h: 0.9 }, x, PD - 1.2, x * 0.7);
        real("wooden_crate_02", { h: 0.7 }, x + 1.1, PD - 1.0, x);
      }
      const yd = { x: px1 - 7, w: 10, d: PD - GAP - 1.2 };
      return {
        lobbyX: gx,
        stationX: stX0 + 0.6,
        stationY: yS,
        stationZ: zc,
        room: () => null,
        yardX: yd.x,
        yardZ: GAP + 0.6 + yd.d / 2,
        yardW: yd.w,
        yardD: yd.d,
        yardName: "Câu cá",
        open: true,
        dir: [0.4, 0.8, 1.1],
        pmFace: Math.PI,
        stationFloor: (w, d) => deckM(w, d),
        decks,
        stairs,
        // the water round the pier, nobody walks there
        blocked: () => [
          { x0: px0 - 60, z0: -60, x1: px1 + 60, z1: -0.4 },
          { x0: px0 - 60, z0: PD, x1: px1 + 60, z1: PD + 60 },
          { x0: px0 - 60, z0: -0.4, x1: px0, z1: PD },
          { x0: px1, z0: -0.4, x1: px1 + 60, z1: PD },
        ],
        rooms() {
          let look = 0;
          for (const s of segs) {
            const { p, y, hue } = s,
              name = p.proj.name,
              hx = "#" + new THREE.Color(hue).lerp(new THREE.Color(0xffffff), 0.3).getHexString();
            s.wts.forEach((g) => {
              const { wt } = g,
                C2 = new THREE.Group();
              C2.position.set(g.x + SLOT / 2, y, zc - 1.0); // facing the pier
              add(C2);
              C2.userData.wt = wt.name;
              anchors.set(wt.name, C2);
              wt.agents.forEach((a) => ((a.branch = wt.branch), (a.room = name)));
              wt.agents.forEach((a, k) => {
                a.helperAt = (q) => (q === 0 ? [1.7, 0] : [((q - 1) % 3) * 1.1 - 1.1, 1.5 + 1.15 * Math.floor((q - 1) / 3)]);
                addAgent(T, a, C2, k * SLOT, 0, false, look + k * 5);
              });
              look += 4;
              sign(`${wt.name}  ·  ${wt.branch}`, g.x + g.w / 2, y + 3.0, zc - 2.6);
              wt.ports.forEach(([port, cmd], pi) => {
                const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                l.position.set(g.x + 0.1, y + 1.6 - pi * 0.5, zc - 1.0);
                kit.world.add(l);
              });
              // cargo against the far rail behind the desks: barrels, crates, a coil of rope
              real("Barrel_01", { h: 0.9 }, g.x + 0.6, zD1 + 0.6, 0, y);
              real("wooden_crate_01", { h: 0.8 }, g.x + g.w - 0.7, zD1 + 0.6, 0.3, y);
              add(M(G.tor, rope, [g.x + g.w / 2, y + 0.1, zD1 + 0.8], [0.5, 0.5, 0.9], [Math.PI / 2, 0, 0]));
            });
            const cat = kitProp(T, "pet");
            cat.position.set(s.x0 + 1.0, y, zD0 - 0.9);
            add(cat);
            roomName(name, s.mid, y + 5.4, zc, hx);
            kit.roomCenters.push({ name, pos: new THREE.Vector3(s.mid, y + 0.6, zD0 - 1.6), zoom: Math.min(1.5, 26 / s.len) });
            WK.zones.push({ name, x0: s.x0, z0: zH1, x1: s.x1, z1: zH0 });
            spots.set(name, {
              coffee: new THREE.Vector3(s.x1 - 1.6, y, zD0 - 1.4),
              cat: new THREE.Vector3(s.x0 + 1.6, y, zD0 - 1.2),
              catObj: cat,
              sofa: [new THREE.Vector3(s.mid - 0.8, y, zD0 - 1.4), new THREE.Vector3(s.mid + 0.8, y, zD0 - 1.4)],
            });
          }
          WK.zones.push({ name: "Mũi tàu", x0: sx0, z0: zH1, x1: sx0 + BOW, z1: zH0 });
          WK.zones.push({ name: "Lối đi", x0: px0, z0: -0.4, x1: px1, z1: GAP, y: 0 });
        },
        // the anglers at the right end of the pier: stools, buckets, rods out over the water
        yard(T2, R, LWd, LDp) {
          for (let k = 0; k < 4; k++) {
            const x = -LWd / 2 + 1.4 + k * 2.4,
              z = LDp / 2 - 0.4;
            const rod = M(G.cyl, toon(0x3a3024), [x, 1.3, z + 1.2], [0.025, 3.2, 0.025]);
            rod.rotation.x = 0.9;
            R.add(rod);
            R.add(
              new THREE.Line(
                new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(x, 2.3, z + 2.4), new THREE.Vector3(x, -0.4, z + 3.4)]),
                new THREE.LineBasicMaterial({ color: 0xf4f4f4 }),
              ),
            );
            const b = envModel("wooden_bucket_01", { h: 0.4 });
            if (b) {
              b.position.set(x + 0.6, 0, z - 0.2);
              R.add(b);
            }
          }
          const l = label("Câu cá · chạy nền", {
            kind: "sign",
            size: 0.3,
            color: T2.ui["--text"],
            plate: T2.ui["--card"] + "ee",
            edge: T2.ui["--gold"] + "88",
          });
          l.position.set(0, 2.6, 0);
          R.add(l);
          kit.yard.forEach((a) => (a.room = "yard"));
          kit.yard.forEach((a, i) => addAgent(T2, a, R, -LWd / 2 + 1.4 + (i % 4) * 2.4, LDp / 2 - 1.0 - Math.floor(i / 4) * 1.2, true, 40 + i));
        },
        // the ticket booth by the gangway: the lobby; the courier waits at the foot of the gangway
        lobby(T2) {
          const bx = gx + 4.5,
            bz = GAP + 2.4,
            wd = planks("Booth", "#2f6f8f", "#1f4f66", [2, 1]);
          add(B(3.0, 1.1, 1.6, bx, 0, bz, wd, 0.02), B(3.2, 0.08, 1.8, bx, 1.1, bz, toon(0xf4efe2)));
          for (const s of [-1, 1]) add(B(0.1, 1.4, 0.1, bx + s * 1.45, 1.1, bz + 0.75, wd));
          add(B(3.4, 0.12, 2.0, bx, 2.5, bz, toon(0xe5484d)));
          add(
            M(
              G.plane,
              keep(
                "shipBoard",
                () =>
                  new THREE.MeshBasicMaterial({
                    map: tex(512, 96, (g, w, h) => {
                      g.fillStyle = "#27406b";
                      g.fillRect(0, 0, w, h);
                      g.fillStyle = "#fff";
                      g.font = `900 56px "${kit.FONT}", sans-serif`;
                      g.textAlign = "center";
                      g.fillText("BẾN TÀU IKETERM", w / 2, 68);
                    }),
                  }),
              ),
              [bx, 3.2, bz + 1.0],
              [3.6, 0.68, 1],
            ),
          );
          roomName("Cầu cảng · sảnh", gx, 4.2, 1.2);
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(gx + 1.5, 0.6, GAP + 1.2), zoom: 1.5 });
          WK.zones.push({ name: "Sảnh", x0: gx - 4, z0: -0.4, x1: gx + 8, z1: PD });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, gx + 2.0, GAP + 1.0);
        },
      };
    },
  };
};
