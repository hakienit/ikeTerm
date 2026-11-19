// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";

// Draft A (docs/ui-sandbox/2026-11-17-office-layouts.html, "Tòa tháp cắt lớp"), with live data: an office tower at
// sunset, its front cut away like a doll's house. The ground floor is the lobby (reception, the PM's glass office, a
// café); each project has a floor of its own, read from the bottom up like a lift panel; a worktree is a bay of the
// floor between glass partitions, its agents in a row at the back facing out, their subagents in front of them. The
// floor above the projects holds the Monitor room and a meeting room; the roof is a garden where background sessions
// rest. A switchback stair in the core at the left joins every floor; the tower grows a floor per project.
export default (kit) => {
  const { G, M, WK, addAgent, anchors, envModel, glow, hemi, keep, kitProp, label, makeCourier, realMat, scene, spots, tex, toon } = kit;
  return {
    name: "Cao ốc cắt lớp",
    env: [
      "potted_plant_01",
      "potted_plant_04",
      "ArmChair_01",
      "bar_chair_round_01",
      "CoffeeCart_01",
      "steel_frame_shelves_03",
      "modern_ceiling_lamp_01",
      "planter_box_02",
      "shrub_02",
      "painted_wooden_bench",
      "outdoor_table_chair_set_01",
    ],
    layout({ T, plans, st, GAP }) {
      const FH = 4.4, // floor to floor
        SLAB = 0.3,
        SLOT = 3.6,
        WG = 1.4, // between two bays: a glass partition
        EDGE = 1.2,
        CORE = 9, // the stair core at the left
        LND = 1.2, // its landings
        BK = 5.2, // the back of a floor: desks; the aisle in front; the lounge by the rail at the front
        MEET = 11,
        N = plans.length,
        yM = (N + 1) * FH,
        yR = (N + 2) * FH,
        HUE = [0x7c7cf5, 0x2bb7a3, 0xf59e42, 0xe5669a, 0x4f8cff, 0xb8c24a];
      const floors = plans.map((p, i) => {
        const wts = p.proj.worktrees.map((wt) => ({ wt, w: Math.max(1, wt.agents.length) * SLOT }));
        return { p, i, y: (i + 1) * FH, hue: HUE[i % HUE.length], wts, need: wts.reduce((a, g) => a + g.w, 0) + WG * Math.max(0, wts.length - 1) + 2 * EDGE };
      });
      const WO = Math.max(32, st.SW + 1 + MEET + 4, ...floors.map((f) => f.need)),
        W = CORE + WO,
        x0 = -W / 2,
        x1 = W / 2,
        xo = x0 + CORE,
        D = Math.max(BK + GAP + 3.6, st.SD + 0.8),
        zB = -BK,
        zF = zB + D,
        zc = (zB + zF) / 2,
        xs0 = x0 + LND,
        xs1 = xo - LND,
        bands = [
          [zB + 0.1, zB + 1.7],
          [zB + 1.95, zB + 3.55],
        ],
        zCore = zB + 3.55;
      // ── helpers ──
      const add = (...m) => kit.world.add(...m);
      const mt = (c) => (typeof c === "number" ? toon(c) : c);
      const B = (w, h, d, x, y, z, c, ink = 0) => M(G.box, mt(c), [x, y + h / 2, z], [w, h, d], [0, 0, 0], ink);
      const walkOn = (m) => ((m.userData.walk = true), m);
      const steel = toon(0x3a3d46),
        white = toon(0xf4f1ea),
        oak = toon(0xc9a97c),
        conc = toon(0xcfc8c0),
        gl = glow(0xcfe6ff, { transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide });
      const sign = (text, x, y, z, color, p = kit.world) => {
        const l = label(text, { kind: "sign", size: 0.3, color: color ?? T.ui["--text"], plate: T.ui["--card"] + "ee", edge: (color ?? T.ui["--gold"]) + "88" });
        l.position.set(x, y, z);
        p.add(l);
      };
      const roomName = (text, x, y, z, color = T.ui["--gold"]) => {
        const l = label(text, { kind: "room", color, size: 0.7, plate: T.ui["--card"] + "dd", edge: color + "88", font: `800 44px "${kit.FONT}", sans-serif` });
        l.position.set(x, y, z);
        add(l);
      };
      const real = (id, fit, x, z, ry = 0, y = 0, p = kit.world) => {
        const m = envModel(id, fit);
        if (!m) return false;
        m.position.set(x, y, z);
        m.rotation.y = ry;
        p.add(m);
        return true;
      };
      // light oak boards with a touch of the floor's colour
      const tint = (kind, w, d, hex, k) =>
        keep(`cut${kind}${hex}${Math.round(w)}x${Math.round(d)}`, () => {
          const m = realMat(kind, w, d).clone();
          m.color.set(new THREE.Color(0xe9e3da).lerp(new THREE.Color(hex), k)).multiplyScalar(1.7);
          return m;
        });
      // ── the evening: warm light from the low sun ──
      scene.background = new THREE.Color(0x43296a);
      scene.fog = new THREE.Fog(0x43296a, 90, 200);
      hemi.color.setHex(0xffe2c8);
      hemi.groundColor.setHex(0x5a4a6a);
      const winM = keep(
        "cutWin",
        () =>
          new THREE.MeshBasicMaterial({
            userData: { amb: "window" },
            map: tex(16, 64, (g) => {
              const gr = g.createLinearGradient(0, 0, 0, 64);
              gr.addColorStop(0, "#5a3f8f");
              gr.addColorStop(0.6, "#e0707f");
              gr.addColorStop(1, "#ffc089");
              g.fillStyle = gr;
              g.fillRect(0, 0, 16, 64);
            }),
          }),
      );
      // ── the shell: the back wall and the two sides the full height, columns along the cut front ──
      const HT = yR + 1.1;
      add(B(W + 0.6, HT, 0.3, 0, 0, zB - 0.15, realMat("plaster", W, HT)));
      for (const x of [x0 - 0.15, x1 + 0.15]) add(B(0.3, HT, D + 0.3, x, 0, zc, realMat("concrete", D, HT)));
      const LOB = 14,
        PMW = 7,
        lobX0 = xo + PMW + 0.6,
        lobMid = lobX0 + LOB / 2;
      for (let x = x0 + 0.3; x < x1; x += Math.max(6, (W - 0.6) / Math.round((W - 0.6) / 8)))
        if (Math.abs(x - lobMid) > 2.2) add(B(0.45, yR, 0.45, Math.min(x, x1 - 0.3), 0, zF - 0.25, conc)); // none in the door
      // the sidewalk in front, the glass canopy over the door
      add(M(G.box, realMat("pavement", W + 8, 6), [0, -0.05, zF + 3], [W + 8, 0.1, 6]));
      // ── every floor: its slab, its finish, its ceiling, its windows, the rail along the cut ──
      const level = (k) => k * FH;
      const deckRects = (y) => [
        { x0: xo, z0: zB, x1, z1: zF, y },
        { x0, z0: zCore, x1: xo, z1: zF, y },
        { x0, z0: zB, x1: xs0, z1: zCore, y },
        { x0: xs1, z0: zB, x1: xo, z1: zCore, y },
      ];
      const decks = [];
      for (let k = 1; k <= N + 2; k++) {
        const y = level(k),
          rects = deckRects(y);
        if (k === N + 2) rects.push({ x0: xs0, z0: bands[k % 2][0] - 0.1, x1: xs1, z1: bands[k % 2][1] + 0.1, y }); // the roof covers the band no stair comes up
        decks.push(...rects);
        // the slabs throw no shadow: each floor is lit as by its own ceiling lights, not left dark under the one above
        for (const r of rects) add(Object.assign(walkOn(B(r.x1 - r.x0, SLAB, r.z1 - r.z0, (r.x0 + r.x1) / 2, y - SLAB, (r.z0 + r.z1) / 2, conc)), { castShadow: false }));
      }
      const finish = (k) => (k === 0 ? realMat("floor", WO, D) : k <= N ? tint("floor", WO, D, floors[k - 1].hue, 0.12) : realMat("floor", WO, D));
      for (let k = 0; k <= N + 1; k++) {
        const y = level(k);
        add(walkOn(M(G.box, finish(k), [xo + WO / 2, y + 0.01, zc], [WO, 0.02, D])));
        if (k === 0) add(walkOn(M(G.box, realMat("concrete", CORE, D), [x0 + CORE / 2, 0.01, zc], [CORE, 0.02, D]))); // upstairs the slab is the core's floor, open over the flights
        // the ceiling under the next slab, with strips of light (the core's stays open: the flights go up through it)
        add(M(G.plane, realMat("ceiling", WO, D), [xo + WO / 2, y + FH - SLAB - 0.01, zc], [WO, D, 1], [Math.PI / 2, 0, 0]));
        for (let x = xo + 4; x < x1 - 2; x += 6.4) add(B(2.6, 0.05, 0.25, x, y + FH - SLAB - 0.07, GAP / 2, glow(0xfff1d0)));
        // the windows in the back wall, the sunset behind them
        for (let x = x0 + 2.2; x < x1 - 1.8; x += 5.2) {
          add(B(3.8, 2.4, 0.04, x, y + 1.3, zB + 0.02, winM));
          add(B(3.9, 0.08, 0.1, x, y + 3.7, zB + 0.05, steel), B(0.08, 2.4, 0.1, x, y + 1.3, zB + 0.05, steel));
        }
        if (k >= 1) {
          // the cut: a glass rail along the front edge, its top lit in the floor's colour
          const c = k <= N ? floors[k - 1].hue : 0x5ad1ff;
          add(B(W, 1.05, 0.05, 0, y, zF - 0.05, gl), B(W, 0.06, 0.1, 0, y + 1.05, zF - 0.05, steel), B(W, 0.08, 0.06, 0, y - 0.22, zF + 0.02, glow(c)));
        }
      }
      // ground floor front: a glass shop front, a revolving door at the lobby
      const shop = glow(0xdff0ff, { transparent: true, opacity: 0.07, depthWrite: false, side: THREE.DoubleSide });
      for (const [a, b] of [
        [x0 + 0.5, lobMid - 1.6],
        [lobMid + 1.6, x1 - 0.5],
      ])
        add(B(b - a, 3.6, 0.06, (a + b) / 2, 0, zF - 0.05, shop), B(b - a, 0.1, 0.12, (a + b) / 2, 3.6, zF - 0.05, steel));
      add(B(3.6, 0.08, 2.4, lobMid, 3.5, zF + 1.1, gl), B(3.6, 0.1, 0.1, lobMid, 3.5, zF + 2.3, steel));
      // ── the stair core: one flight a floor, switching back between two bands, a wall between them ──
      const stairs = [];
      const run = xs1 - xs0,
        nStep = Math.round(FH / 0.2),
        sw = run / nStep;
      add(B(run, yR + 1.0, 0.25, (xs0 + xs1) / 2, 0, zB + 1.825, realMat("plaster", run, yR)));
      for (let k = 0; k <= N + 1; k++) {
        const [za, zb] = bands[k % 2],
          bw = zb - za,
          bz = (za + zb) / 2,
          lo = level(k),
          up = k % 2 === 0; // rises along +x on even flights, back along -x on odd ones
        stairs.push({ x0: xs0, z0: za, x1: xs1, z1: zb, y0: up ? lo : lo + FH, y1: up ? lo + FH : lo });
        for (let s = 0; s < nStep; s++) {
          const top = lo + (s + 1) * 0.2,
            x = up ? xs0 + (s + 0.5) * sw : xs1 - (s + 0.5) * sw;
          add(walkOn(B(sw + 0.02, 0.2, bw, x, top - 0.2, bz, oak)));
        }
        // the stringer under the steps, a handrail on the open side
        const len = Math.hypot(run, FH),
          tilt = Math.atan2(FH, run) * (up ? 1 : -1);
        const str = walkOn(M(G.box, conc, [(xs0 + xs1) / 2, lo + FH / 2 - 0.25, bz], [len, 0.25, bw]));
        str.rotation.z = tilt;
        add(str);
        if (k % 2 === 1) {
          const rail = walkOn(M(G.box, steel, [(xs0 + xs1) / 2, lo + FH / 2 + 0.95, zb + 0.05], [len, 0.06, 0.06]));
          rail.rotation.z = tilt;
          add(rail);
        }
      }
      // a guard rail across the well where a flight leaves the floor below, and along the front of the open band
      for (let k = 1; k <= N + 2; k++) {
        const y = level(k),
          [za, zb] = bands[(k - 1) % 2],
          lowX = (k - 1) % 2 === 0 ? xs0 : xs1;
        add(B(0.06, 1.0, zb - za, lowX + ((k - 1) % 2 === 0 ? -0.03 : 0.03), y, (za + zb) / 2, steel));
        if ((k - 1) % 2 === 1) add(B(run, 1.0, 0.05, (xs0 + xs1) / 2, y, zCore + 0.03, gl), B(run, 0.06, 0.08, (xs0 + xs1) / 2, y + 1.0, zCore + 0.03, steel));
      }
      for (let k = 0; k <= N + 1; k++) sign(`${k === 0 ? "G" : k}F`, x0 + 0.7, level(k) + 2.4, zCore + 0.6, "#ffd9a8");
      // ── the roof: a parapet round it, the stair house over the core, the name on top ──
      add(B(W + 0.6, 1.1, 0.3, 0, yR, zF + 0.1, conc));
      {
        const ph = 3.2;
        add(B(0.25, ph, D - 2.6, xo, yR, zB + (D - 2.6) / 2, realMat("plaster", D, ph)), B(0.25, ph, 0.8, xo, yR, zF - 0.4, realMat("plaster", 1, ph)));
        add(B(CORE, ph, 0.25, x0 + CORE / 2, yR, zF - 0.15, realMat("plaster", CORE, ph)));
        add(B(CORE + 0.5, 0.25, D + 0.3, x0 + CORE / 2, yR + ph, zc, conc), B(CORE + 0.6, 0.35, 0.2, x0 + CORE / 2, yR + ph + 0.25, zF + 0.05, conc));
        add(B(2.4, 1.6, 1.6, x0 + 2.4, yR + ph + 0.25, zB + 1.5, toon(0x8a8f98)), B(1.8, 1.0, 1.2, x0 + 5.6, yR + ph + 0.25, zB + 1.4, toon(0x9aa0a8)));
        add(M(G.cyl, toon(0x6f7680), [x0 + 2.4, yR + ph + 2.4, zB + 3.6], [1.0, 1.6, 1.0]));
        sign("ikeTerm", x0 + CORE / 2, yR + ph + 1.4, zF + 0.3, T.ui["--acc"]);
      }
      // ── the ground floor: the PM's glass office, the lobby with reception, the café ──
      {
        const ax = xo + 0.4,
          bx = ax + PMW - 0.4,
          az = zB + 0.2,
          bz = -0.4,
          mx = (ax + bx) / 2,
          mz = (az + bz) / 2,
          door = bx - 1.1;
        add(B(bx - ax, 0.012, bz - az, mx, 0.02, mz, 0xcfd6dc));
        for (const [a, b] of [
          [ax, door - 0.7],
          [door + 0.7, bx],
        ])
          add(B(b - a, 2.9, 0.05, (a + b) / 2, 0, bz, gl), B(b - a, 0.08, 0.08, (a + b) / 2, 2.9, bz, steel));
        add(B(0.05, 2.9, bz - az, bx, 0, mz, gl));
        add(B(1.8, 0.74, 0.8, mx - 0.6, 0, az + 1.6, oak, 0.02));
        real("steel_frame_shelves_03", { h: 1.9 }, ax + 0.6, az + 0.5);
        real("potted_plant_04", { h: 1.3 }, bx - 0.5, az + 0.5);
        sign("Phòng PM", mx, 3.2, bz);
        const g = new THREE.Group();
        g.position.set(mx, 0, mz);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3(door - mx, 0, bz - 1.0 - mz);
        WK.zones.push({ name: "Phòng PM", x0: ax, z0: az, x1: bx, z1: bz, y: 0 });
      }
      {
        const cx0 = lobX0 + LOB + 0.6,
          cmid = (cx0 + x1) / 2,
          cw = x1 - cx0 - 0.8;
        add(B(cw, 1.0, 0.7, cmid, 0, zB + 0.6, toon(0x2f3a4a), 0.02), B(cw + 0.1, 0.06, 0.8, cmid, 1.0, zB + 0.6, toon(0xc79a66)));
        real("CoffeeCart_01", { h: 1.1 }, cx0 + 0.9, zB + 1.7, 0);
        for (let k = 0; k < Math.floor((cw - 2) / 1.3); k++) real("bar_chair_round_01", { h: 0.75 }, cx0 + 2.4 + k * 1.3, zB + 1.5, 0);
        add(B(Math.min(cw, 4), 1.3, 0.05, cmid, 1.9, zB + 0.03, toon(0x23232b)));
        for (let k = 0; k < 4; k++) add(B(1.8 - (k % 2) * 0.6, 0.07, 0.02, cmid - 0.3, 2.2 + k * 0.26, zB + 0.06, glow(0xf1ece4)));
        for (let x = cx0 + 1.4; x < x1 - 1.4; x += 3.2) {
          add(M(G.cyl, toon(0xc79a66), [x, 0.74, zF - 1.6], [0.6, 0.05, 0.6]), M(G.cyl, steel, [x, 0.37, zF - 1.6], [0.06, 0.74, 0.06]));
          for (const s of [-1, 1]) real("bar_chair_round_01", { h: 0.75 }, x + s * 0.8, zF - 1.6, s * Math.PI / 2);
        }
        roomName("Café", cmid, 3.3, zc);
        WK.zones.push({ name: "Café", x0: cx0, z0: zB, x1, z1: zF, y: 0 });
      }
      for (const x of [x0 - 2, x1 + 2]) real("planter_box_02", { w: 1.6 }, x, zF + 1.5, Math.PI / 2);
      for (const x of [lobMid - 5, lobMid + 5]) real("shrub_02", { h: 1.1 }, x, zF + 1.2);
      const yd = { x: xo + WO / 2 + 2, w: WO - 8, d: D - 2.4 };
      return {
        lobbyX: lobX0,
        stationX: xo,
        stationY: yM,
        stationZ: zB + st.SD / 2 + 0.1,
        room: () => null,
        yardX: yd.x,
        yardY: yR,
        yardZ: zc,
        yardW: yd.w,
        yardD: yd.d,
        yardName: "Vườn sân thượng",
        open: true,
        ceiling: FH - SLAB,
        ceilingAt: (y) => (y > yR - 0.5 ? yR + 40 : Math.round(y / FH) * FH + FH - SLAB),
        dir: [0.5, 0.4, 1],
        pmFace: 0, // out of the PM's office, towards the aisle
        stationFloor: (w, d) => realMat("carpet", w, d),
        decks,
        stairs,
        rooms() {
          let look = 0;
          for (const f of floors) {
            const { y, p, hue } = f,
              name = p.proj.name,
              hx = "#" + new THREE.Color(hue).lerp(new THREE.Color(0xffffff), 0.35).getHexString(),
              rug = new THREE.Color(hue).lerp(new THREE.Color(0xe9e3da), 0.6).getHex();
            const pg = new THREE.Group();
            pg.position.set(xo, y, 0);
            add(pg);
            let x = (WO - f.need) / 2 + EDGE,
              q = 0;
            f.wts.forEach((g, j) => {
              const { wt } = g;
              pg.add(B(g.w - 0.3, 0.012, 4.4, x + g.w / 2, 0.02, -2.4, rug));
              const C2 = new THREE.Group();
              C2.position.set(x + SLOT / 2, 0, -3.6); // the agents face the cut, out over the city
              pg.add(C2);
              C2.userData.wt = wt.name;
              anchors.set(wt.name, C2);
              wt.agents.forEach((a) => ((a.branch = wt.branch), (a.room = name)));
              wt.agents.forEach((a, k) => {
                a.helperAt = (h) => (h === 0 ? [1.8, 0] : [((h - 1) % 3) * 1.1 - 1.1, 1.6 + 1.2 * Math.floor((h - 1) / 3)]);
                addAgent(T, a, C2, k * SLOT, 0, false, look + k * 5);
                // against the back wall behind each desk: shelves, a whiteboard or a plant
                const ax = x + SLOT * (k + 0.5),
                  kind = q++ % 3;
                if (kind === 0) real("steel_frame_shelves_03", { h: 1.9 }, ax, zB + 0.4, 0, 0, pg);
                else if (kind === 1) pg.add(B(2.2, 1.2, 0.05, ax, 1.1, zB + 0.04, white), B(2.3, 0.06, 0.1, ax, 1.1, zB + 0.06, steel));
                else real("potted_plant_01", { h: 1.5 }, ax + 1.0, zB + 0.5, 0, 0, pg);
              });
              look += 4;
              sign(`${wt.name}  ·  ${wt.branch}`, x + g.w / 2, 3.2, -0.5, null, pg);
              const lamp = envModel("modern_ceiling_lamp_01", { h: 0.7 });
              if (lamp) {
                lamp.position.set(x + g.w / 2, FH - SLAB - 0.75, -2.6);
                pg.add(lamp);
              }
              wt.ports.forEach(([port, cmd], pi) => {
                const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                l.position.set(x + 0.2, 1.6 - pi * 0.5, -3.6);
                pg.add(l);
              });
              x += g.w + WG;
              if (j < f.wts.length - 1) {
                const px = x - WG / 2;
                pg.add(B(0.06, 2.8, -0.4 - zB, px, 0, (zB - 0.4) / 2, gl), B(0.1, 0.08, -0.4 - zB, px, 2.8, (zB - 0.4) / 2, steel));
              }
            });
            // the lounge along the rail at the front: armchairs, a coffee point, plants, the floor's cat
            const fz = (GAP + zF) / 2,
              lx = WO - 6;
            real("ArmChair_01", { h: 0.9 }, lx - 1.2, fz, Math.PI / 2, 0, pg);
            real("ArmChair_01", { h: 0.9 }, lx + 1.2, fz, -Math.PI / 2, 0, pg);
            pg.add(M(G.cyl, oak, [lx, 0.4, fz], [0.5, 0.06, 0.5]), M(G.cyl, steel, [lx, 0.2, fz], [0.05, 0.4, 0.05]));
            real("CoffeeCart_01", { h: 1.1 }, WO - 1.6, fz, -Math.PI / 2, 0, pg);
            for (let px = 2; px < WO - 9; px += 7) real(px % 2 ? "potted_plant_04" : "potted_plant_01", { h: 1.2 }, px, zF - 0.6, 0, 0, pg);
            const cat = kitProp(T, "pet");
            cat.position.set(lx - 3, 0, GAP + 0.7);
            pg.add(cat);
            roomName(`${f.i + 1}F · ${name}`, x1 + 3.2, y + 2.2, zc, hx);
            kit.roomCenters.push({ name, pos: new THREE.Vector3(xo + WO / 2, y + 0.6, GAP / 2), zoom: Math.min(1.5, 30 / WO) });
            WK.zones.push({ name, x0: xo, z0: zB, x1, z1: zF, y });
            const at = (lx2, lz) => new THREE.Vector3(xo + lx2, y, lz);
            spots.set(name, {
              coffee: at(WO - 2.6, fz),
              cat: at(lx - 3, GAP + 1.3),
              catObj: cat,
              sofa: [at(lx - 0.6, fz + 0.6), at(lx + 0.6, fz + 0.6)],
            });
          }
          // the floor above the projects: a glass meeting room beside the Monitor room
          {
            const ax = xo + st.SW + 1,
              bx = ax + MEET,
              mx = (ax + bx) / 2,
              az = zB + 0.2,
              bz = -0.4;
            for (const [a, b] of [
              [ax, mx - 0.8],
              [mx + 0.8, bx],
            ])
              add(B(b - a, 2.9, 0.05, (a + b) / 2, yM, bz, gl), B(b - a, 0.08, 0.08, (a + b) / 2, yM + 2.9, bz, steel));
            for (const x of [ax, bx]) add(B(0.05, 2.9, bz - az, x, yM, (az + bz) / 2, gl));
            add(B(5.6, 0.74, 1.6, mx, yM, (az + bz) / 2 + 0.2, oak, 0.02));
            for (let k = 0; k < 4; k++)
              for (const s of [-1, 1]) add(B(0.5, 0.45, 0.5, mx - 2.1 + k * 1.4, yM, (az + bz) / 2 + 0.2 + s * 1.3, toon(0x3a3d46)));
            add(B(3.4, 1.2, 0.05, mx, yM + 1.1, zB + 0.04, white));
            sign("Phòng họp", mx, yM + 3.3, bz);
            WK.zones.push({ name: "Phòng họp", x0: ax, z0: az, x1: bx, z1: bz, y: yM });
            for (let x = bx + 1.5; x < x1 - 1; x += 3) real("potted_plant_04", { h: 1.3 }, x, zB + 0.6, 0, yM);
            roomName(`${N + 1}F · Monitor · phòng họp`, x1 + 3.2, yM + 2.2, zc, "#5ad1ff");
          }
          roomName(`GF · Sảnh`, x1 + 3.2, 2.2, zc);
          // zones without a floor of their own, last: the core on every floor, the ground floor's aisle
          WK.zones.push({ name: "Cầu thang", x0, z0: zB, x1: xo, z1: zF });
          WK.zones.push({ name: "Lối đi", x0, z0: 0, x1, z1: GAP, y: 0 });
        },
        // the roof garden: a timber deck, lawns, a pergola, benches; background sessions rest here
        yard(T2, R, LWd, LDp) {
          R.add(walkOn(M(G.box, realMat("floor", LWd, LDp), [0, 0.03, 0], [LWd, 0.06, LDp])));
          for (const s of [-1, 1]) {
            R.add(M(G.box, toon(0xffffff, { map: kit.floorTex(["#4f9a5c", "#5fae6b", "grass"], [3, 1]) }), [s * (LWd / 2 - 2.2), 0.08, -LDp / 2 + 1.4], [3.6, 0.1, 2.0]));
            real("planter_box_02", { w: 1.6 }, s * (LWd / 2 - 0.8), LDp / 2 - 0.8, Math.PI / 2, 0, R);
          }
          // the pergola over the middle, string lights between its posts
          for (const sx of [-1, 1]) for (const sz of [-1, 1]) R.add(B(0.18, 2.6, 0.18, sx * 3, 0, sz * 1.8, toon(0x8a5f3c)));
          for (let k = 0; k < 9; k++) R.add(B(0.1, 0.12, 4.0, -3 + k * 0.75, 2.6, 0, toon(0x8a5f3c)));
          for (let k = 0; k < 14; k++) R.add(M(G.sph, glow([0xffd08a, 0xfff1d0][k % 2]), [-3 + k * 0.46, 2.35 - Math.sin((k / 13) * Math.PI) * 0.3, 1.8], [0.07, 0.07, 0.07]));
          if (!real("outdoor_table_chair_set_01", { w: 2.0 }, 0, -0.2, 0, 0, R)) R.add(B(1.6, 0.74, 0.9, 0, 0, -0.2, oak));
          for (const s of [-1, 1]) if (!real("painted_wooden_bench", { w: 1.8 }, s * 5.4, 0.6, s * Math.PI / 2, 0, R)) R.add(B(0.5, 0.45, 1.8, s * 5.4, 0, 0.6, oak));
          const l = label("Vườn sân thượng · chạy nền", { kind: "sign", size: 0.3, color: T2.ui["--text"], plate: T2.ui["--card"] + "ee", edge: T2.ui["--gold"] + "88" });
          l.position.set(0, 3.4, 0);
          R.add(l);
          kit.yard.forEach((a) => (a.room = "yard"));
          kit.yard.forEach((a, i) => addAgent(T2, a, R, -2.4 + (i % 4) * 1.6, 1.0 + Math.floor(i / 4) * 1.3, true, 40 + i));
        },
        // reception: a long desk before the logo on the back wall, armchairs by the door
        lobby(T2) {
          const mx = lobMid,
            dz = zB + 2.4;
          add(B(5.0, 1.05, 0.9, mx, 0, dz, white, 0.02), B(5.2, 0.06, 1.05, mx, 1.05, dz, toon(0xc79a66)));
          add(B(5.0, 0.05, 0.05, mx, 0.5, dz + 0.47, glow(new THREE.Color(T2.ui["--acc"]).getHex())));
          add(
            M(
              G.plane,
              keep(
                "cutLogo",
                () =>
                  new THREE.MeshBasicMaterial({
                    transparent: true,
                    map: tex(512, 128, (g, w, h) => {
                      g.clearRect(0, 0, w, h);
                      g.fillStyle = "#f4f1ea";
                      g.font = `900 96px "${kit.FONT}", sans-serif`;
                      g.textAlign = "center";
                      g.fillText("ikeTerm", w / 2, 100);
                    }),
                  }),
              ),
              [mx, 2.6, zB + 0.05],
              [5.4, 1.35, 1],
            ),
          );
          for (const s of [-1, 1]) real("ArmChair_01", { h: 0.9 }, mx + s * 4.2, zF - 1.8, Math.PI + s * 0.5);
          real("potted_plant_01", { h: 1.6 }, lobX0 + 0.8, zB + 0.8);
          real("potted_plant_01", { h: 1.6 }, lobX0 + LOB - 0.8, zB + 0.8);
          roomName("Sảnh · lễ tân", mx, 3.4, dz);
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(mx, 0.6, GAP / 2), zoom: 1.5 });
          WK.zones.push({ name: "Sảnh", x0: lobX0, z0: zB, x1: lobX0 + LOB, z1: zF + 6, y: 0 });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, mx + 3.2, dz + 1.4);
        },
      };
    },
  };
};
