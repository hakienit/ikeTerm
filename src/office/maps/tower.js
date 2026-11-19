// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";

// Draft IT7 (docs/ui-sandbox/2026-11-17-office-layouts.html, "Tầng cao ốc lõi giữa"), with live data: one floor high in
// an office tower. Glass curtain walls on every side with the city far below, the lift core in the middle of the back
// half, the lobby and reception in front of it across the aisle. Projects are pods of desks along the glass, left and
// right of the core and of the lobby; the corner office at the back right is the Monitor room, the lounge at the front
// right looks over the city and holds the background sessions; the PM room and the meeting booths are on the left. Any
// number of projects fit: the pods line up on both sides of the core and the floor widens.
export default (kit) => {
  const { G, M, WK, addAgent, anchors, envModel, glow, hemi, kitProp, label, makeCourier, plant, scene, spots, tex, toon } = kit;
  return {
    name: "Tầng cao ốc",
    env: [
      "potted_plant_02",
      "modern_ceiling_lamp_01",
      "sofa_03",
      "mid_century_lounge_chair",
      "coffee_table_round_01",
      "drawer_cabinet",
      "wall_clock",
      "Ottoman_01",
    ],
    layout({ T, plans, st, GAP }) {
      const STEP = 2.0,
        SUB = 1.3,
        LEAD = 1.0,
        BENCH = 1.9,
        PAIRD = LEAD + BENCH + LEAD + 1.0,
        GAPH = 2.6,
        H = 4.0, // floor to ceiling
        CC = 12, // the central column: the lift core behind the aisle, the lobby in front of it
        HUE = [0x7c7cf5, 0x2bb7a3, 0xf59e42, 0xe5669a, 0x4f8cff, 0xb8c24a];
      const slots = (wt) => {
        let x = 0;
        const at = wt.agents.map(() => {
          const here = x;
          x += STEP + 2 * SUB; // two seats beside every agent, whether its helpers are there or not: no rebuild for them
          return here;
        });
        return [...at, Math.max(STEP, x)];
      };
      const pods = plans.map((p, i) => {
        const wts = p.proj.worktrees,
          sides = wts.map((wt, j) => ({ wt, at: slots(wt), back: j % 2 === 1, z: Math.floor(j / 2) * PAIRD + LEAD + (j % 2 ? BENCH : 0) })),
          w = Math.max(...sides.map((s) => s.at.at(-1)));
        return { p, hue: HUE[i % HUE.length], sides, w, d: Math.ceil(wts.length / 2) * PAIRD - 1.0 };
      });
      // four rows round the centre: behind the aisle left and right of the core, in front of it left and right of the lobby
      const rows = [[], [], [], []];
      pods.forEach((h, i) => rows[[0, 2, 1, 3][i % 4]].push(h));
      const [backL, backR, frontL, frontR] = rows,
        rowW = (l) => l.reduce((a, h) => a + h.w + GAPH, 0),
        LW = Math.max(rowW(backL), rowW(frontL), 6),
        RW = Math.max(rowW(backR), rowW(frontR), 6),
        LBW = 10, // left band: meeting booths, PM room
        RBW = Math.max(st.SW + 1.6, 12), // right band: the corner office (Monitor room), the lounge
        W = LBW + LW + CC + RW + RBW + 2,
        dBack = Math.max(st.SD + 1.6, 12, ...[...backL, ...backR].map((h) => h.d + 3)),
        dFront = Math.max(14, ...[...frontL, ...frontR].map((h) => h.d + 3)),
        x0 = -W / 2,
        x1 = W / 2,
        zB = -dBack,
        zF = GAP + dFront,
        D = zF - zB,
        zc = (zB + zF) / 2,
        cxL = x0 + LBW + 1, // where the left rows start
        coreX = cxL + LW + CC / 2, // the centre column's middle
        cxR = coreX + CC / 2; // where the right rows start
      const place = (row, from, z) => {
        let cx = from + GAPH / 2;
        for (const h of row) {
          h.x = cx;
          h.z = z(h);
          cx += h.w + GAPH;
        }
      };
      place(backL, cxL + LW - rowW(backL), (h) => -1.4 - h.d); // the left rows hug the core
      place(frontL, cxL + LW - rowW(frontL), () => GAP + 1.4);
      place(backR, cxR, (h) => -1.4 - h.d);
      place(frontR, cxR, () => GAP + 1.4);
      // ── helpers ──
      const add = (...m) => kit.world.add(...m);
      const mt = (c) => (typeof c === "number" ? toon(c) : c);
      const B = (w, h, d, x, y, z, c, ink = 0) => M(G.box, mt(c), [x, y + h / 2, z], [w, h, d], [0, 0, 0], ink);
      const steel = toon(0x3a3d46),
        slab = toon(0xe4e9ee),
        stone = toon(0xe9e4da),
        oak = toon(0xc9a77c),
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
      const glassRoom = (ax, az, bx, bz, h, door, at, floor) => {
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
      };
      // ── the mood: a high floor in daylight, the sky round it ──
      scene.background = new THREE.Color(0x8fc4f0);
      scene.fog = new THREE.Fog(0xbfe0f8, 80, 170);
      hemi.color.setHex(0xffffff);
      hemi.groundColor.setHex(0xb8c8d8);
      const carpet = toon(0xffffff, {
        map: tex(
          256,
          256,
          (g, w, h) => {
            let sd = 7;
            const r = () => (sd = (sd * 1664525 + 1013904223) >>> 0) / 4294967296;
            g.fillStyle = "#8f97a3";
            g.fillRect(0, 0, w, h);
            for (let ty = 0; ty < 4; ty++)
              for (let tx = 0; tx < 4; tx++)
                if ((tx + ty) % 2) {
                  g.fillStyle = "#868e9a";
                  g.fillRect(tx * 64, ty * 64, 64, 64);
                }
            for (let k = 0; k < 2400; k++) {
              g.fillStyle = r() < 0.5 ? "rgba(255,255,255,0.05)" : "rgba(0,0,0,0.06)";
              g.fillRect(r() * w, r() * h, 2, 2);
            }
          },
          [W / 3, D / 3],
        ),
      });
      add(M(G.box, carpet, [0, -0.05, zc], [W, 0.1, D]));
      // the backdrop, which the overview leaves out of its frame: the tower below this floor and the city round it
      const backdrop = new THREE.Group();
      kit.world.userData.backdrop = backdrop;
      add(backdrop);
      backdrop.add(B(W + 0.8, 40, D + 0.8, 0, -40.6, zc, 0x6fa4cf));
      for (let k = 0; k < 8; k++) backdrop.add(B(W + 1.2, 0.5, D + 1.2, 0, -0.6 - k * 4.4, zc, slab));
      // the glass curtain wall on every side, mullions every 2.5, the slab edge at the floor and the ceiling
      const curtain = (ax, az, bx, bz) => {
        const along = Math.hypot(bx - ax, bz - az),
          alongX = az === bz;
        add(B(alongX ? along : 0.06, H, alongX ? 0.06 : along, (ax + bx) / 2, 0, (az + bz) / 2, gl));
        add(B(alongX ? along + 0.2 : 0.2, 0.3, alongX ? 0.2 : along + 0.2, (ax + bx) / 2, H - 0.1, (az + bz) / 2, slab));
        for (let k = 0; k <= Math.floor(along / 2.5); k++) {
          const t = Math.min(along, k * 2.5);
          add(B(0.08, H, 0.1, alongX ? Math.min(ax, bx) + t : ax, 0, alongX ? az : Math.min(az, bz) + t, steel));
        }
      };
      curtain(x0, zB, x1, zB);
      curtain(x0, zB, x0, zF);
      curtain(x0, zF, x1, zF);
      curtain(x1, zB, x1, zF);
      add(M(G.plane, toon(0xf2f1ee), [0, H, zc], [W, D, 1], [Math.PI / 2, 0, 0]));
      // the city round the tower, far below: few boxes, four shared colours, windows as bands
      {
        const cols = [0x9fb8cf, 0xb4c7d8, 0x8faac4, 0xc4d2df].map((c) => toon(c)),
          band = toon(0x6f8fae);
        let sd = 5;
        const r = () => (sd = (sd * 1664525 + 1013904223) >>> 0) / 4294967296;
        for (let k = 0; k < 40; k++) {
          const a = r() * Math.PI * 2,
            rad = Math.max(W, D) / 2 + 12 + r() * 60,
            w = 8 + r() * 10,
            h = 10 + r() * 34,
            x = Math.cos(a) * rad,
            z = zc + Math.sin(a) * rad;
          backdrop.add(B(w, h, w, x, -46, z, cols[k % 4]));
          for (let f = 3; f < h - 2; f += 6) backdrop.add(B(w + 0.1, 0.5, w + 0.1, x, -46 + f, z, band));
        }
      }
      // ── the lift core in the middle of the back half: lift doors and the logo face the aisle ──
      const coreD = Math.min(dBack - 4, 9),
        coreZ = -1.6 - coreD / 2;
      add(B(CC - 2, H, coreD, coreX, 0, coreZ, stone));
      for (const s of [-1, 1]) {
        add(B(2.4, 3.0, 0.08, coreX + s * 3.0, 0, -1.58, 0x8d95a6));
        for (const t of [-1, 1]) add(B(1.0, 2.9, 0.04, coreX + s * 3.0 + t * 0.55, 0, -1.52, 0xcfd6dc));
        add(B(0.5, 0.16, 0.04, coreX + s * 3.0, 3.25, -1.52, glow(0xf5a524)));
      }
      const logo = new THREE.Mesh(
        G.plane,
        new THREE.MeshBasicMaterial({
          map: tex(512, 160, (g, w, h) => {
            g.fillStyle = T.ui["--card"];
            g.fillRect(0, 0, w, h);
            g.fillStyle = T.ui["--acc"];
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
      logo.scale.set(3.2, 1.0, 1);
      logo.position.set(coreX, 2.2, -1.5);
      add(logo);
      // ── the corner office at the back right: the Monitor room in glass ──
      const sx = x1 - RBW + 0.8;
      glassRoom(sx - 0.3, -st.SD - 1.0, sx + st.SW + 0.3, -0.2, 3.4, "s", sx + st.SW / 2, 0x2a3142);
      // ── meeting booths at the back left ──
      let meeting;
      {
        const ax = x0 + 0.5,
          bx = x0 + LBW - 0.8,
          az = zB + 0.5,
          bz = -1.6,
          mx = (ax + bx) / 2,
          mz = (az + bz) / 2;
        glassRoom(ax, az, bx, bz, 3.2, "e", (az + bz) / 2, 0x4a5568);
        add(B(1.6, 0.06, Math.min(4.2, bz - az - 2), mx, 0.72, mz, oak), B(0.9, 0.72, Math.min(3.2, bz - az - 3), mx, 0, mz, steel));
        for (let k = 0; k < 3; k++) for (const sd of [-1, 1]) add(B(0.48, 0.46, 0.48, mx + sd * 1.15, 0, mz - 1.1 + k * 1.1, 0x5f6b7a, 0.04));
        real("modern_ceiling_lamp_01", { h: 0.9 }, mx, mz, 0, H - 0.9);
        roomName("Phòng họp", mx, 3.6, bz - 0.5, "#bdb7cc");
        meeting = { name: "Phòng họp", pos: new THREE.Vector3(mx, 0.6, mz), zoom: 1.5 };
        WK.zones.push({ name: "Phòng họp", x0: ax, z0: az, x1: bx, z1: bz });
      }
      // ── the PM room at the front left, by the glass ──
      {
        const ax = x0 + 0.5,
          bx = x0 + LBW - 0.8,
          az = GAP + 0.8,
          bz = GAP + 7.0,
          mx = (ax + bx) / 2,
          mz = (az + bz) / 2,
          door = bx - 1.6;
        glassRoom(ax, az, bx, bz, 3.2, "n", door, 0x3f4d5a);
        if (real("mid_century_lounge_chair", { h: 1.05 }, ax + 0.9, mz - 0.9, Math.PI / 2 + 0.4))
          real("mid_century_lounge_chair", { h: 1.05 }, ax + 0.9, mz + 0.9, Math.PI / 2 - 0.4);
        if (!real("coffee_table_round_01", { w: 0.9 }, ax + 2.1, mz)) add(B(0.9, 0.4, 0.9, ax + 2.1, 0, mz, oak, 0.03));
        add(B(1.6, 0.72, 0.8, bx - 1.2, 0, bz - 1.2, oak, 0.02));
        sign("Phòng PM", mx, 3.6, az);
        const g = new THREE.Group();
        g.position.set(mx, 0, mz);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3(door - mx, 0, az + 1.1 - mz);
        WK.zones.push({ name: "Phòng PM", x0: ax, z0: az, x1: bx, z1: bz });
      }
      const lounge = { x: x1 - RBW / 2, z: GAP + 4.8, w: RBW - 1.2, d: 7.6 };
      return {
        lobbyX: x0,
        stationX: sx,
        stationZ: -st.SD / 2 - 0.6,
        room: () => null,
        yardX: lounge.x,
        yardZ: lounge.z,
        yardW: lounge.w,
        yardD: lounge.d,
        yardName: "Lounge",
        open: true,
        ceiling: H,
        pmFace: Math.PI,
        rooms() {
          let look = 0;
          const cat = kitProp(T, "pet");
          cat.position.set(x0 + LBW + 0.6, 0, GAP / 2 + 0.2);
          add(cat);
          for (const h of pods) {
            const rw = h.w + 1.2,
              rd = h.d + 0.8,
              rx = h.x + h.w / 2,
              rz = h.z + h.d / 2,
              hx = "#" + new THREE.Color(h.hue).lerp(new THREE.Color(0xffffff), 0.35).getHexString();
            add(B(rw, 0.012, rd, rx, 0, rz, new THREE.Color(h.hue).lerp(new THREE.Color(0x8f97a3), 0.78).getHex()));
            kit.roomCenters.push({ name: h.p.proj.name, pos: new THREE.Vector3(rx, 0.6, rz), zoom: Math.min(1.5, 30 / Math.max(rw, rd)) });
            WK.zones.push({ name: h.p.proj.name, x0: rx - rw / 2, z0: rz - rd / 2, x1: rx + rw / 2, z1: rz + rd / 2 });
            roomName(h.p.proj.name, rx, 3.3, rz, hx);
            for (let j = 0; j < Math.ceil(h.sides.length / 2); j++)
              add(M(G.plane, glow(0xf6f8ff), [rx, H - 0.04, h.z + j * PAIRD + LEAD + BENCH / 2], [rw - 1.0, 1.2, 1], [Math.PI / 2, 0, 0]));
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
              sign(`${s.wt.name}  ·  ${s.wt.branch}`, h.x + h.w / 2, 2.4, h.z + s.z + (s.back ? 0.6 : -0.6));
              s.wt.ports.forEach(([port, cmd], pi) => {
                const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                l.position.set(h.x - 0.9, 1.6 - pi * 0.5, h.z + s.z);
                add(l);
              });
            }
            for (let j = 0; j < Math.floor(h.sides.length / 2); j++)
              add(
                B(
                  h.w - 0.4,
                  0.34,
                  0.04,
                  h.x + h.w / 2,
                  0.73,
                  h.z + j * PAIRD + LEAD + BENCH / 2,
                  toon(new THREE.Color(h.hue).lerp(new THREE.Color(0xe6e3dc), 0.6).getHex()),
                ),
              );
            spots.set(h.p.proj.name, {
              coffee: new THREE.Vector3(lounge.x + lounge.w / 2 - 1.6, 0, lounge.z - 1.2),
              cat: cat.position.clone().add(new THREE.Vector3(0, 0, 0.6)),
              catObj: cat,
              sofa: [new THREE.Vector3(lounge.x - 1.4, 0, lounge.z + lounge.d / 2 - 1.6), new THREE.Vector3(lounge.x + 0.2, 0, lounge.z + lounge.d / 2 - 1.6)],
            });
          }
          palm(cxL + 0.4, -1.0);
          palm(x1 - RBW - 0.6, GAP + 1.0);
          WK.zones.push({ name: "Lối đi", x0, z0: 0, x1, z1: GAP });
          kit.roomCenters.push(meeting);
        },
        // the lounge at the front right: sofas facing the glass and the city, the background sessions
        yard(T2, R, LWd, LDp) {
          const px = R.position.x,
            pz = R.position.z;
          add(B(LWd, 0.012, LDp, px, 0, pz, 0x556b7a));
          for (const [dx, dz, ry] of [
            [-1.2, LDp / 2 - 0.8, Math.PI],
            [LWd / 2 - 0.8, 0.4, -Math.PI / 2],
          ])
            if (!real("sofa_03", { w: 3.0 }, px + dx, pz + dz, ry)) add(B(3.0, 0.4, 0.9, px + dx, 0.1, pz + dz, 0x7f9bb5, 0.03));
          if (!real("coffee_table_round_01", { w: 1.0 }, px, pz + 0.8)) add(B(1.0, 0.4, 1.0, px, 0, pz + 0.8, oak, 0.03));
          real("Ottoman_01", { w: 0.75 }, px - 2.4, pz - 1.4, 0.3);
          const cart = kitProp(T2, "bar");
          cart.position.set(px - LWd / 2 + 1.0, 0, pz - LDp / 2 + 0.9);
          add(cart);
          palm(px + LWd / 2 - 0.6, pz - LDp / 2 + 0.6, 1.4);
          const l = label("Lounge · chạy nền", {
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
        // the lobby in front of the core, across the aisle: reception facing the lifts, the courier waiting
        lobby(T2) {
          const lz0 = GAP + 0.3,
            lz1 = GAP + 7.0,
            lz = (lz0 + lz1) / 2;
          add(B(CC - 1, 0.012, lz1 - lz0, coreX, 0, lz, 0xd9d4ca));
          add(B(3.2, 1.05, 0.8, coreX, 0, lz + 0.6, oak, 0.02), B(3.4, 0.06, 0.95, coreX, 1.05, lz + 0.6, 0xfbfaf7));
          add(B(3.2, 0.04, 0.04, coreX, 0.45, lz + 0.18, toon(new THREE.Color(T2.ui["--acc"]).getHex())));
          real("drawer_cabinet", { h: 1.2 }, coreX + 2.8, lz1 - 0.6);
          real("wall_clock", { w: 0.5 }, coreX, -1.5, 0, 3.4);
          palm(coreX - CC / 2 + 1.0, lz1 - 0.8);
          palm(coreX + CC / 2 - 1.0, lz1 - 0.8);
          roomName("Sảnh thang máy · lễ tân", coreX, 3.4, lz);
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(coreX, 0.6, lz), zoom: 1.5 });
          WK.zones.push({ name: "Sảnh", x0: coreX - CC / 2, z0: lz0, x1: coreX + CC / 2, z1: lz1 });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, coreX - 2.4, lz + 1.2);
        },
      };
    },
  };
};
