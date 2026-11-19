// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";

// Draft H (docs/ui-sandbox/2026-11-17-office-layouts.html, "Đoàn tàu tuyết"), with live data: a train stopped at a small
// station in the snow. A project is a carriage, its roof off so the overview looks in; a worktree is a compartment of
// it, the compartments parted by glass; agents sit at desks by the windows on the far side facing the platform, their
// first subagent beside them and the others at small desks in the aisle. The platform runs along the whole train (the
// walkway); doors at both ends of every carriage open onto it. The steam engine leads the train at the right; the
// lounge car at its tail is where background sessions sit. On the platform: the station building with its ticket
// counter (the lobby), the dispatch office with its screens (the Monitor room), the waiting room as the PM's office,
// lamps and benches. Off the platform the ground lies 1.4 m lower, under snow; nobody walks there (`blocked`).
// Carriages couple on as projects come; the station grows with them.
export default (kit) => {
  const { G, M, WK, addAgent, anchors, envModel, glow, hemi, keep, kitProp, label, makeCourier, realMat, scene, spots, tex, toon } = kit;
  return {
    name: "Đoàn tàu tuyết",
    env: ["painted_wooden_bench", "street_lamp_02", "wall_clock", "vintage_suitcase", "wooden_crate_02"],
    layout({ T, plans, st, GAP }) {
      const STEP = 2.35,
        SUB = 1.5,
        SLOT = STEP + SUB,
        CW = 4.8, // a carriage's inside width
        VEST = 1.5, // the vestibule at each end, where the door is
        COMP = 1.0, // between two compartments: a glass partition
        CGAP = 1.2, // between two carriages: the couplers
        LOW = -1.4, // the ground off the platform
        HUE = [0x2f6fb2, 0xd9302a, 0x2f9e6f, 0xe5a33a, 0x7a4e8a, 0x2f8f8f];
      const cars = plans.map((p, i) => {
        const wts = p.proj.worktrees.map((wt) => ({ wt, w: Math.max(1, wt.agents.length) * SLOT }));
        return { p, i, hue: HUE[i % HUE.length], wts, len: wts.reduce((a, g) => a + g.w, 0) + COMP * (wts.length - 1) + 2 * VEST };
      });
      const LOUNGE = 10, // the lounge car at the tail
        ENGINE = 9,
        trainL = LOUNGE + CGAP + cars.reduce((a, c) => a + c.len + CGAP, 0) + ENGINE,
        PMW = 7,
        LOBW = 12,
        DISP = st.SW + 1.2,
        W = Math.max(trainL + 6, PMW + LOBW + DISP + 6, 40),
        x0 = -W / 2,
        x1 = W / 2,
        zT1 = -1.0, // the carriages' platform side
        zT0 = zT1 - CW, // and their far side
        zB = zT0 - 3.0,
        zF = GAP + 1.0 + Math.max(st.SD + 1.6, 8),
        D = zF - zB,
        zc = (zB + zF) / 2,
        walk = [];
      {
        let x = x0 + 3;
        cars.lounge = { x, len: LOUNGE };
        x += LOUNGE + CGAP;
        for (const c of cars) ((c.x = x), (x += c.len + CGAP));
        cars.engineX = x;
      }
      // ── helpers ──
      const add = (...m) => kit.world.add(...m);
      const mt = (c) => (typeof c === "number" ? toon(c) : c);
      const B = (w, h, d, x, y, z, c, ink = 0) => M(G.box, mt(c), [x, y + h / 2, z], [w, h, d], [0, 0, 0], ink);
      const iron = toon(0x3a3f4a),
        snow = toon(0xf4f8fb),
        gl = glow(0xcfe6ff, { transparent: true, opacity: 0.25, depthWrite: false, side: THREE.DoubleSide });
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
      /** Something people walk on, its top at y = 0. */
      const walkOn = (m, rect) => {
        m.userData.walk = true;
        add(m);
        if (rect) walk.push(rect);
      };
      const winM = keep(
        "trainWin",
        () =>
          new THREE.MeshBasicMaterial({
            userData: { amb: "window" },
            map: tex(8, 64, (g) => {
              const gr = g.createLinearGradient(0, 0, 0, 64);
              gr.addColorStop(0, "#9fc0de");
              gr.addColorStop(1, "#eef5fa");
              g.fillStyle = gr;
              g.fillRect(0, 0, 8, 64);
            }),
          }),
      );
      /**
       * A carriage from x to x + len: its floor at y = 0 on bogies down to the rails, the far wall with its windows, a low
       * wall on the platform side with a door at each end, end walls with their gangway doors; the roof is left off.
       */
      const carriage = (x, len, body, hue) => {
        const mx = x + len / 2,
          mz = (zT0 + zT1) / 2;
        walkOn(M(G.box, realMat("floor", len, CW), [mx, -0.05, mz], [len, 0.1, CW]), { x0: x, z0: zT0, x1: x + len, z1: zT1 });
        const skirt = B(len, 0.6, CW + 0.4, mx, -0.7, mz, iron);
        skirt.userData.walk = true;
        add(skirt);
        for (const s of [-1, 1]) {
          const bx = mx + s * (len / 2 - 1.8),
            bogie = B(2.6, 0.5, 2.8, bx, -1.2, mz, toon(0x2b2f38));
          bogie.userData.walk = true;
          add(bogie);
          for (const dx of [-0.8, 0.8])
            for (const sz of [-1, 1]) {
              const w = M(G.cyl, iron, [bx + dx, -1.0, mz + sz * 1.3], [0.45, 0.2, 0.45], [Math.PI / 2, 0, 0]);
              w.userData.walk = true;
              add(w);
            }
        }
        // the far wall: a panel, the windows, a band in the team's colour, the cornice
        add(
          B(len, 1.0, 0.2, mx, 0, zT0, body),
          B(len, 1.3, 0.08, mx, 1.0, zT0, winM),
          B(len, 0.12, 0.24, mx, 0.95, zT0, glow(hue)),
          B(len, 0.4, 0.2, mx, 2.3, zT0, body),
        );
        for (let k = 0; k <= Math.round(len / 2.4); k++) add(B(0.16, 1.3, 0.22, x + (k * len) / Math.round(len / 2.4), 1.0, zT0, body));
        // the platform side: low wall between the doors, the band
        add(B(len - 2 * VEST, 0.8, 0.2, mx, 0, zT1, body), B(len - 2 * VEST, 0.1, 0.24, mx, 0.8, zT1, glow(hue)));
        for (const s of [-1, 1]) add(B(0.2, 2.6, 0.2, mx + s * (len / 2 - VEST), 0, zT1, body), B(0.2, 2.6, 0.2, mx + s * (len / 2 - 0.1), 0, zT1, body));
        // the end walls, each with a gangway door in its middle
        for (const s of [-1, 1]) for (const sz of [-1, 1]) add(B(0.2, 2.6, 1.6, mx + s * (len / 2 - 0.1), 0, mz + sz * 1.6, body));
        return { mx, mz };
      };
      // ── the mood: a winter morning ──
      scene.background = new THREE.Color(0xbfd3e6);
      scene.fog = new THREE.Fog(0xe6eef5, 70, 170);
      hemi.color.setHex(0xffffff);
      hemi.groundColor.setHex(0xcfdcea);
      // ── the platform along the whole train, raised over the snow; its yellow edge line ──
      walkOn(M(G.box, realMat("pavement", W, zF - zT1), [0, LOW / 2, (zT1 + zF) / 2], [W, -LOW, zF - zT1]), { x0, z0: zT1, x1, z1: zF });
      add(B(W, 0.02, 0.3, 0, 0, zT1 + 0.35, glow(0xf2c14e)));
      (kit.world.userData.outdoor ??= []).push({ x0, z0: zT1, x1, z1: zF });
      // the track: ballast, sleepers, rails, in the snow below the platform
      add(B(W + 8, 0.25, CW + 1.4, 0, LOW, (zT0 + zT1) / 2, toon(0x8d949c)));
      for (let x = x0 - 3; x < x1 + 3; x += 1.6) add(B(0.4, 0.12, 3.7, x, LOW + 0.25, (zT0 + zT1) / 2, toon(0x5a4636)));
      for (const s of [-1, 1]) add(B(W + 8, 0.14, 0.14, 0, LOW + 0.37, (zT0 + zT1) / 2 + s * 1.3, toon(0x5a616b)));
      // lamps and benches along the platform, snow on its far end
      for (let x = x0 + 4; x < x1 - 2; x += 10) real("street_lamp_02", { h: 4.2 }, x, zT1 + 1.4, 0);
      // ── on the platform, beyond the walkway: the waiting room (PM), the station building (lobby), the dispatch office ──
      const fz0 = GAP + 1.0,
        timber = toon(0x8a3f34),
        trim = toon(0xf1ece4);
      /** A station room from ax to bx in x, fz0 to fz1 in z: timber walls, a glass front with its door on the platform. */
      const stationRoom = (ax, bx, fz1, door, floor) => {
        add(B(bx - ax, 0.012, fz1 - fz0, (ax + bx) / 2, 0, (fz0 + fz1) / 2, floor));
        for (const [a, b] of [
          [ax, door - 0.7],
          [door + 0.7, bx],
        ])
          add(B(b - a, 2.6, 0.05, (a + b) / 2, 0, fz0, gl), B(b - a, 0.12, 0.12, (a + b) / 2, 2.6, fz0, trim));
        add(
          B(0.2, 2.8, fz1 - fz0, ax, 0, (fz0 + fz1) / 2, timber),
          B(0.2, 2.8, fz1 - fz0, bx, 0, (fz0 + fz1) / 2, timber),
          B(bx - ax, 2.8, 0.2, (ax + bx) / 2, 0, fz1, timber),
        );
        // the roof is left off so the overview looks in; a snowy eave along the back wall
        add(B(bx - ax + 1, 0.25, 1.4, (ax + bx) / 2, 2.85, fz1 + 0.3, snow));
      };
      {
        const ax = x0 + 1,
          bx = ax + PMW,
          fz1 = fz0 + 6.4,
          mx = (ax + bx) / 2,
          mz = (fz0 + fz1) / 2,
          door = bx - 1.3;
        stationRoom(ax, bx, fz1, door, 0x6b5a48);
        add(B(1.6, 0.72, 0.8, mx, 0, fz1 - 1.1, toon(0x8a5f3c), 0.02));
        real("vintage_suitcase", { h: 0.5 }, ax + 0.7, fz1 - 0.6);
        sign("Phòng chờ · PM", mx, 3.6, fz0);
        const g = new THREE.Group();
        g.position.set(mx, 0, mz);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3(door - mx, 0, fz0 + 1.1 - mz);
        WK.zones.push({ name: "Phòng PM", x0: ax, z0: fz0, x1: bx, z1: fz1 });
      }
      const dx0 = x1 - 1 - DISP;
      stationRoom(dx0, x1 - 1, zF - 0.4, dx0 + 1.2, 0x4a4f5c);
      sign("Phòng điều độ", dx0 + DISP / 2, 3.6, fz0, "#5ad1ff");
      // the platform's front edge: a timber fence, pines in planters, snow heaps; luggage trolleys, ticket machines
      add(B(W - 1, 0.9, 0.08, 0, 0, zF - 0.3, toon(0x6b4f36)), B(W - 1, 0.08, 0.14, 0, 0.9, zF - 0.3, snow));
      for (let x = x0 + 2; x < x1 - 1; x += 2.4) add(B(0.12, 1.0, 0.12, x, 0, zF - 0.3, toon(0x5e4028)));
      for (let x = x0 + 5; x < x1 - 3; x += 7) {
        add(B(1.0, 0.6, 1.0, x, 0, zF - 1.1, toon(0x8a5f3c)));
        for (let t = 0; t < 3; t++) add(M(G.cone, toon(0x3f7a48), [x, 0.6 + 0.7 + t * 0.6, zF - 1.1], [0.8 - t * 0.2, 1.0, 0.8 - t * 0.2]));
        add(M(G.sph, snow, [x + 2.6, 0.1, zF - 1.0], [1.1, 0.4, 0.7]));
      }
      // benches along the station's front, never in front of a door
      {
        const doors = [x0 + 1 + PMW - 1.3, x0 + 1 + PMW + 1.5 + LOBW / 2 + 2.6, dx0 + 1.2];
        for (let x = x0 + 9; x < x1 - 4; x += 10)
          if (!doors.some((d) => Math.abs(d - x) < 2.4) && !real("painted_wooden_bench", { w: 1.8 }, x, GAP + 0.6, Math.PI))
            add(B(1.8, 0.45, 0.5, x, 0, GAP + 0.6, toon(0x8a5f3c)));
      }
      // luggage trolleys and ticket machines out on the open platform, clear of the station's rooms
      {
        const rooms = [
          [x0, x0 + 1 + PMW + 1],
          [x0 + 1 + PMW + 0.5, x0 + 1 + PMW + 1.5 + LOBW + 1],
          [dx0 - 1, x1],
        ];
        for (let x = x0 + 14; x < x1 - 10; x += 12) {
          if (rooms.some(([a, b]) => x + 5 > a && x - 1 < b)) continue;
          const z = GAP + 3.2;
          add(B(1.6, 0.08, 0.9, x, 0.45, z, toon(0x5a616b)), B(0.08, 0.9, 0.9, x - 0.8, 0, z, toon(0x5a616b)));
          for (const s2 of [-1, 1]) add(M(G.cyl, toon(0x23262d), [x + s2 * 0.6, 0.15, z], [0.15, 0.1, 0.15], [Math.PI / 2, 0, 0]));
          if (!real("vintage_suitcase", { h: 0.4 }, x - 0.2, z, 0.3, 0.5)) add(B(0.7, 0.35, 0.5, x - 0.2, 0.5, z, toon(0x8a3f34)));
          add(B(0.7, 1.7, 0.5, x + 4, 0, z, toon(0x2f6fb2)), B(0.5, 0.4, 0.02, x + 4, 1.1, z - 0.26, glow(0x9fd4ef)));
        }
      }
      const lobX = x0 + 1 + PMW + 1.5,
        loungeC = { x: cars.lounge.x + LOUNGE / 2, z: (zT0 + zT1) / 2 };
      return {
        lobbyX: lobX,
        stationX: dx0 + 0.6,
        stationZ: fz0 + 0.6 + st.SD / 2,
        room: () => null,
        yardX: loungeC.x,
        yardZ: loungeC.z,
        yardW: LOUNGE - 0.4,
        yardD: CW - 0.4,
        yardName: "Toa nghỉ",
        open: true,
        pmFace: Math.PI,
        stationFloor: (w, d) => realMat("floor", w, d),
        // off the platform and the carriages: the snow below, the couplings between cars
        blocked() {
          const out = [],
            C = 0.5;
          for (let z = zB; z < zF; z += C) {
            let run = null;
            for (let x = x0; x <= x1; x += C) {
              const cx = x + C / 2,
                cz = z + C / 2,
                wet = x < x1 && !walk.some((r) => cx > r.x0 && cx < r.x1 && cz > r.z0 && cz < r.z1);
              if (wet && run === null) run = x;
              if (!wet && run !== null) (out.push({ x0: run, z0: z, x1: x, z1: z + C }), (run = null));
            }
            if (run !== null) out.push({ x0: run, z0: z, x1, z1: z + C });
          }
          return out;
        },
        rooms() {
          let look = 0;
          const cat = kitProp(T, "pet");
          cat.position.set(lobX + 2, 0, GAP / 2 + 0.2);
          add(cat);
          for (const c of cars) {
            const { mx } = carriage(c.x, c.len, toon(0x2f5d62), c.hue),
              hx = "#" + new THREE.Color(c.hue).lerp(new THREE.Color(0xffffff), 0.35).getHexString();
            roomName(c.p.proj.name, mx, 4.0, zT0 + 0.4, hx);
            kit.roomCenters.push({ name: c.p.proj.name, pos: new THREE.Vector3(c.x + VEST / 2, 0.6, zT1 - 1.0), zoom: Math.min(1.5, 30 / c.len) });
            WK.zones.push({ name: c.p.proj.name, x0: c.x, z0: zT0, x1: c.x + c.len, z1: zT1 });
            let gx = c.x + VEST;
            c.wts.forEach((g, j) => {
              const { wt } = g,
                C2 = new THREE.Group();
              add(B(g.w - 0.3, 0.012, CW - 0.6, gx + g.w / 2, 0, (zT0 + zT1) / 2, new THREE.Color(c.hue).lerp(new THREE.Color(0xf1e6d6), 0.5).getHex()));
              C2.position.set(gx + STEP / 2, 0, zT0 + 1.0); // by the windows, facing the platform
              add(C2);
              C2.userData.wt = wt.name;
              anchors.set(wt.name, C2);
              wt.agents.forEach((a) => ((a.branch = wt.branch), (a.room = c.p.proj.name)));
              wt.agents.forEach((a, k) => {
                // one beside, three at small desks in the aisle
                a.helperAt = (h) => (h === 0 ? [(STEP + SUB) / 2, 0] : [((h - 1) % 3) * 1.25 - 1.25 + SLOT / 2 - STEP / 2, 2.25]);
                addAgent(T, a, C2, k * SLOT, 0, false, look + k * 5);
              });
              look += 4;
              sign(`${wt.name}  ·  ${wt.branch}`, gx + g.w / 2, 1.4, zT1 + 0.2);
              wt.ports.forEach(([port, cmd], pi) => {
                const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                l.position.set(gx + 0.2, 1.6 - pi * 0.5, zT0 + 1.0);
                add(l);
              });
              gx += g.w;
              if (j < c.wts.length - 1)
                add(
                  B(0.08, 2.2, CW - 1.8, gx + COMP / 2, 0, zT0 + (CW - 1.8) / 2, gl),
                  B(0.14, 0.1, CW - 1.8, gx + COMP / 2, 2.2, zT0 + (CW - 1.8) / 2, toon(0x2f5d62)),
                );
              gx += COMP;
            });
            spots.set(c.p.proj.name, {
              coffee: new THREE.Vector3(loungeC.x + 2.6, 0, loungeC.z),
              cat: cat.position.clone().add(new THREE.Vector3(0, 0, 0.6)),
              catObj: cat,
              sofa: [new THREE.Vector3(loungeC.x - 1.6, 0, loungeC.z + 0.8), new THREE.Vector3(loungeC.x - 0.2, 0, loungeC.z + 0.8)],
            });
          }
          // the steam engine at the head of the train: boiler, smokebox, chimney, dome, cab, wheels, cowcatcher
          {
            const ex = cars.engineX,
              ez = (zT0 + zT1) / 2,
              red = toon(0xc0392b),
              dk = toon(0x23262d);
            add(B(ENGINE, 0.4, 4.2, ex + ENGINE / 2, -0.6, ez, iron));
            add(
              B(2.6, 2.8, 4.0, ex + 1.3, -0.2, ez, red),
              B(2.8, 0.3, 4.4, ex + 1.3, 2.6, ez, dk),
              B(1.8, 1.0, 0.08, ex + 1.3, 1.2, zT1 + 0.02, glow(0xfff0b8)),
            );
            add(
              M(G.cyl, red, [ex + 5.4, 1.4, ez], [1.5, 5.4, 1.5], [0, 0, Math.PI / 2]),
              M(G.cyl, dk, [ex + 8.2, 1.4, ez], [1.55, 0.3, 1.55], [0, 0, Math.PI / 2]),
              M(G.sph, glow(0xfff0b8), [ex + 8.4, 2.0, ez], [0.35, 0.35, 0.35]),
            );
            for (const dx of [3.6, 6.2]) add(M(G.tor, toon(0xd9b26a), [ex + dx, 1.4, ez], [1.52, 1.52, 1.4], [0, Math.PI / 2, 0]));
            add(
              M(G.cyl, dk, [ex + 7.0, 3.4, ez], [0.45, 1.4, 0.45]),
              M(G.cyl, dk, [ex + 7.0, 4.2, ez], [0.65, 0.3, 0.65]),
              M(G.sph, toon(0xd9b26a), [ex + 4.8, 3.0, ez], [0.55, 0.55, 0.55]),
            );
            for (const dx of [3.2, 5.0, 6.8]) for (const s of [-1, 1]) add(M(G.cyl, red, [ex + dx, -0.6, ez + s * 1.4], [0.8, 0.2, 0.8], [Math.PI / 2, 0, 0]));
            add(M(G.cone, dk, [ex + ENGINE + 0.4, -0.7, ez], [1.6, 1.4, 1.2], [0, 0, -Math.PI / 2]));
            for (let k = 0; k < 4; k++)
              add(M(G.sph, toon(0xffffff), [ex + 6.6 - k * 1.2, 5.0 + k * 0.9, ez + Math.sin(k * 2.1) * 0.6], [0.6 + k * 0.3, 0.5 + k * 0.25, 0.6 + k * 0.3]));
            sign("Đầu máy", ex + 4.5, 5.4, ez);
          }
          WK.zones.push({ name: "Sân ga", x0, z0: zT1, x1, z1: GAP + 1.0 });
        },
        // the lounge car at the tail: a sofa, a low table, a plant; background sessions sit
        yard(T2, R) {
          const { mx, mz } = carriage(cars.lounge.x, LOUNGE, toon(0x6b3f3a), 0x3ecf8e);
          add(B(3.0, 0.45, 0.9, mx - 1.4, 0, zT0 + 0.8, toon(0x556b5d), 0.03), B(3.0, 0.5, 0.15, mx - 1.4, 0.45, zT0 + 0.32, toon(0x556b5d)));
          add(B(1.2, 0.4, 0.7, mx - 1.4, 0, mz + 0.2, toon(0x8a5f3c), 0.02));
          add(M(G.sph, toon(0xf5a524), [mx + 2.6, 0.34, mz + 0.6], [0.62, 0.36, 0.62]));
          const l = label("Toa nghỉ · chạy nền", {
            kind: "sign",
            size: 0.3,
            color: T2.ui["--text"],
            plate: T2.ui["--card"] + "ee",
            edge: T2.ui["--gold"] + "88",
          });
          l.position.set(0, 3.0, 0);
          R.add(l);
          kit.yard.forEach((a) => (a.room = "yard"));
          kit.yard.forEach((a, i) => addAgent(T2, a, R, -3.0 + (i % 3) * 1.6, 0.8, true, 40 + i));
        },
        // the station building: a timber hall, the ticket counter, a clock, the station's name
        lobby(T2) {
          const ax = lobX,
            bx = lobX + LOBW,
            fz1 = fz0 + 6.8,
            mx = (ax + bx) / 2,
            mz = (fz0 + fz1) / 2;
          stationRoom(ax, bx, fz1, mx + 2.6, 0x8d949c);
          add(
            B(4.0, 1.1, 0.8, mx - 2.0, 0, fz1 - 1.6, toon(0x8a5f3c), 0.02),
            B(4.2, 0.06, 0.95, mx - 2.0, 1.1, fz1 - 1.6, trim),
            B(4.0, 1.0, 0.05, mx - 2.0, 1.2, fz1 - 1.2, gl),
          );
          real("wall_clock", { w: 0.6 }, mx, fz0 + 0.1, Math.PI, 2.3) || add(M(G.cyl, trim, [mx, 2.4, fz0 + 0.1], [0.3, 0.05, 0.3], [Math.PI / 2, 0, 0]));
          sign("Ga ikeTerm", mx, 4.0, fz0, T2.ui["--acc"]);
          roomName("Nhà ga · lễ tân", mx, 3.4, mz);
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(mx + 2.6, 0.6, fz0 + 1.4), zoom: 1.5 });
          WK.zones.push({ name: "Sảnh", x0: ax, z0: fz0, x1: bx, z1: fz1 });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, mx + 1.0, mz);
        },
      };
    },
  };
};
