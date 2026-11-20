// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";
import { switchback } from "./stairs.js";

// Draft M2 (docs/ui-sandbox/2026-11-17-office-layouts.html, "Siêu tháp trên mây"), with live data: a megatower rising
// through a sea of cloud at dawn. Round its glass core hang open floors, one per project and higher with each; a
// worktree is a stretch of the floor's front, its agents at desks by the edge facing the sky, their subagents in front
// of them by the rail. The crown on the top is the Monitor room. The landing deck just over the clouds is the lobby,
// the PM's office on it, and a hot-air balloon moored at its corner where background sessions rest. A long stair
// climbs the back of the tower from floor to floor; light runs up the core where the lifts go.
export default (kit) => {
  const { G, M, WK, addAgent, anchors, envModel, glow, hemi, keep, kitProp, label, makeCourier, realMat, scene, spots, tex, toon } = kit;
  return {
    name: "Siêu tháp trên mây",
    env: ["potted_plant_01", "potted_plant_04", "ArmChair_01", "planter_box_02"],
    layout({ T, plans, st, GAP }) {
      const FH = 4.6,
        SLAB = 0.35,
        SLOT = 3.2,
        WG = 1.4,
        N = plans.length,
        HUE = [0xff9a6b, 0x5ad1ff, 0xf2c14e, 0xb48aff, 0x7cf0b9, 0xff8fb0];
      const floors = plans.map((p, i) => {
        const wts = p.proj.worktrees.map((wt) => ({ wt, w: Math.max(1, wt.agents.length) * SLOT }));
        return { p, i, y: (i + 1) * FH, hue: HUE[i % HUE.length], wts, need: wts.reduce((a, g) => a + g.w, 0) + WG * Math.max(0, wts.length - 1) };
      });
      const C = Math.max(10, st.SW * 0.5), // the core's width
        H = Math.max(12, C / 2 + 7, ...floors.map((f) => f.need / 2 + 2.4), st.SW / 2 + 1.5, st.SD / 2 + 1.5), // a floor's half width
        HL = H + 9, // the landing deck's
        yC = (N + 1) * FH, // the crown
        zB = -H,
        LND = 1.4;
      // ── helpers ──
      const add = (...m) => kit.world.add(...m);
      const mt = (c) => (typeof c === "number" ? toon(c) : c);
      const B = (w, h, d, x, y, z, c, ink = 0) => M(G.box, mt(c), [x, y + h / 2, z], [w, h, d], [0, 0, 0], ink);
      const walkOn = (m) => ((m.userData.walk = true), m);
      const steel = toon(0x8d95a6),
        conc = toon(0xd9dde3),
        gl = glow(0xcfe6ff, { transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide });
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
      // ── dawn over the clouds: the sea of cloud and the far towers are scenery ──
      scene.background = new THREE.Color(0xf6c9a8);
      scene.fog = new THREE.Fog(0xf6d9c0, 140, 320);
      hemi.color.setHex(0xfff0e0);
      hemi.groundColor.setHex(0xb8c4e0);
      {
        const bd = new THREE.Group(),
          cloud = toon(0xffffff),
          cloud2 = toon(0xf4e6f0);
        // a sea of cloud to the horizon: a soft floor of it, billows heaped on it everywhere, round the column too
        bd.add(M(G.cyl, cloud2, [0, -4.6, 0], [320, 0.4, 320]));
        for (let k = 0; k < 260; k++) {
          const a = k * 2.399,
            r = 4 + Math.sqrt(k / 260) * 190,
            s = 4 + (k % 7) * 1.5;
          bd.add(M(G.sph, k % 3 ? cloud : cloud2, [Math.cos(a) * r, -4.2 + (k % 4) * 0.3, Math.sin(a) * r], [s * 1.6, s * 0.4, s]));
        }
        for (const [x, z, h] of [
          [-110, -140, 70],
          [130, -170, 55],
          [-170, -60, 40],
        ])
          bd.add(M(G.box, toon(0xc9cde0), [x, h / 2 - 4, z], [8, h, 8]), M(G.cone, toon(0xc9cde0), [x, h - 2, z], [4, 8, 4]));
        bd.add(M(G.sph, glow(0xfff1c0), [-120, 30, -260], [14, 14, 14]));
        kit.world.userData.backdrop = bd;
        add(bd);
      }
      // ── the landing deck over the clouds, the core going down through them ──
      add(walkOn(B(2 * HL, 1.2, 2 * HL, 0, -1.2, 0, conc)));
      add(walkOn(M(G.box, realMat("concrete", 2 * HL, 2 * HL), [0, 0.01, 0], [2 * HL, 0.02, 2 * HL])));
      for (const [x, z, w, d] of [
        [0, HL - 0.05, 2 * HL, 0.06],
        [0, -HL + 0.05, 2 * HL, 0.06],
        [HL - 0.05, 0, 0.06, 2 * HL],
        [-HL + 0.05, 0, 0.06, 2 * HL],
      ])
        add(B(w, 1.1, d, x, 0, z, gl), B(w + 0.04, 0.06, d + 0.04, x, 1.1, z, steel));
      add(M(G.cyl, steel, [0, -22, 0], [C * 0.45, 40, C * 0.45]));
      // ── the core: glass over a steel frame, light running up where the lifts go ──
      add(B(C, yC - SLAB, C, 0, 0, 0, glow(0x9fc4e8, { transparent: true, opacity: 0.55 }))); // up to the crown's floor
      for (const [x, z] of [
        [-C / 2, -C / 2],
        [C / 2, -C / 2],
        [-C / 2, C / 2],
        [C / 2, C / 2],
      ])
        add(B(0.5, yC - SLAB, 0.5, x, 0, z, steel));
      for (const x of [-C / 4, C / 4]) add(B(0.14, yC - SLAB - 1, 0.05, x, 0.5, C / 2 + 0.04, glow(0xfff4d6)));
      // ── the stair up the back of the tower, from the deck to the crown ──
      const levels = Array.from({ length: N + 2 }, (_, k) => k * FH),
        core = switchback(kit, add, { x0: -H, x1: H, zB, levels, lnd: LND, wall: conc, step: toon(0xc9cdd6), rail: steel, glass: gl });
      const decks = [],
        { zCore, bands, xs0, xs1 } = core;
      for (let k = 1; k <= N + 1; k++) {
        const y = k * FH,
          rects = [
            { x0: -H, z0: C / 2, x1: H, z1: H, y },
            { x0: -H, z0: zCore, x1: -C / 2, z1: C / 2, y },
            { x0: C / 2, z0: zCore, x1: H, z1: C / 2, y },
            { x0: -H, z0: zCore, x1: H, z1: -C / 2, y },
            ...core.landings(y),
          ];
        if (k === N + 1)
          rects.push({ x0: -C / 2, z0: -C / 2, x1: C / 2, z1: C / 2, y }, { x0: xs0, z0: bands[k % 2][0] - 0.1, x1: xs1, z1: bands[k % 2][1] + 0.1, y }); // the crown covers the core, and the band no flight comes up
        decks.push(...rects);
        for (const r of rects)
          add(Object.assign(walkOn(B(r.x1 - r.x0, SLAB, r.z1 - r.z0, (r.x0 + r.x1) / 2, y - SLAB, (r.z0 + r.z1) / 2, conc)), { castShadow: false }));
        // the rail round the open edge, lit underneath in the floor's colour
        const c = k <= N ? floors[k - 1].hue : 0x5ad1ff;
        for (const [x, z, w, d] of [
          [0, H - 0.05, 2 * H, 0.06],
          [0, -H + 0.05, 2 * H, 0.06],
          [H - 0.05, 0, 0.06, 2 * H],
          [-H + 0.05, 0, 0.06, 2 * H],
        ])
          add(B(w, 1.1, d, x, y, z, gl), B(w + 0.04, 0.06, d + 0.04, x, y + 1.1, z, steel), B(w + 0.06, 0.08, d + 0.06, x, y - SLAB - 0.06, z, glow(c)));
      }
      // ── the crown: a ring of tall glass fins round the Monitor room, a spire with a light ──
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * Math.PI * 2,
          r = H - 0.6,
          x = Math.max(-H + 0.4, Math.min(H - 0.4, Math.cos(a) * r * 1.3)),
          z = Math.max(-H + 0.4, Math.min(H - 0.4, Math.sin(a) * r * 1.3));
        if ((z > H - 1 && Math.abs(x) < st.SW / 2) || z < -C / 2 + 0.5) continue; // open at the front, where the overview looks in; none over the stair
        add(B(0.3, 4 + (k % 3) * 1.2, 1.6, x, yC + 1.2, z, glow(0xbfe6ff, { transparent: true, opacity: 0.35 })));
      }
      add(M(G.cone, steel, [0, yC + 7, zB + 1.825], [0.6, 14, 0.6]), M(G.sph, glow(0xff5a5a), [0, yC + 14.2, zB + 1.825], [0.3, 0.3, 0.3])); // the spire on the stair's wall
      sign("Vương miện · Monitor", 0, yC + 5.0, H - 0.6, "#5ad1ff");
      // ── the PM's office on the deck, at its left ──
      {
        const ax = -HL + 1,
          bx = ax + 7,
          az = H + 1.4,
          bz = HL - 0.8,
          mx = (ax + bx) / 2,
          mz = (az + bz) / 2,
          door = bx - 1.2;
        for (const [a, b] of [
          [ax, door - 0.6],
          [door + 0.6, bx],
        ])
          add(B(b - a, 2.6, 0.06, (a + b) / 2, 0, az, gl), B(b - a, 0.08, 0.1, (a + b) / 2, 2.6, az, steel));
        add(B(0.06, 2.6, bz - az, bx, 0, mz, gl));
        add(B(1.6, 0.74, 0.8, mx - 0.6, 0, bz - 1.0, toon(0xf4f1ea), 0.02));
        real("potted_plant_04", { h: 1.2 }, ax + 0.6, az + 0.6);
        sign("Phòng PM", mx, 3.2, az);
        const g = new THREE.Group();
        g.position.set(mx, 0, mz);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3(door - mx, 0, az + 1.0 - mz);
        WK.zones.push({ name: "Phòng PM", x0: ax, z0: az, x1: bx, z1: bz, y: 0 });
      }
      const ball = { x: HL - 6.5, z: H + 4.6, w: 10, d: 6 };
      return {
        lobbyX: -4,
        stationX: -st.SW / 2,
        stationY: yC,
        stationZ: 0,
        room: () => null,
        yardX: ball.x,
        yardZ: ball.z,
        yardW: ball.w,
        yardD: ball.d,
        yardName: "Khinh khí cầu",
        open: true,
        street: false,
        ceiling: FH - SLAB,
        ceilingAt: (y) => (y > yC - 0.5 ? yC + 40 : Math.round(y / FH) * FH + FH - SLAB),
        near: -300,
        dir: [0.32, 0.62, 1], // high enough that the camera's near plane never cuts the cloud sea on screen
        pmFace: Math.PI,
        stationFloor: (w, d) => realMat("raised", w, d),
        decks,
        stairs: core.stairs,
        // the clouds round the landing deck: nobody walks off it
        blocked: () => [
          { x0: -500, z0: -500, x1: 500, z1: -HL },
          { x0: -500, z0: HL, x1: 500, z1: 500 },
          { x0: -500, z0: -HL, x1: -HL, z1: HL },
          { x0: HL, z0: -HL, x1: 500, z1: HL },
        ],
        rooms() {
          let look = 0;
          for (const f of floors) {
            const { p, y, hue } = f,
              name = p.proj.name,
              hx = "#" + new THREE.Color(hue).lerp(new THREE.Color(0xffffff), 0.3).getHexString(),
              za = C / 2 + 1.6; // by the core, facing out over the edge
            add(walkOn(M(G.box, realMat("floor", 2 * H, H - C / 2), [0, y + 0.01, (H + C / 2) / 2], [2 * H, 0.02, H - C / 2])));
            let x = -f.need / 2;
            f.wts.forEach((g) => {
              const { wt } = g,
                C2 = new THREE.Group();
              C2.position.set(x + SLOT / 2, y, za);
              add(C2);
              C2.userData.wt = wt.name;
              anchors.set(wt.name, C2);
              wt.agents.forEach((a) => ((a.branch = wt.branch), (a.room = name)));
              wt.agents.forEach((a, k) => {
                a.helperAt = (q) => (q === 0 ? [1.7, 0] : [((q - 1) % 3) * 1.1 - 1.1, 1.5 + 1.15 * Math.floor((q - 1) / 3)]);
                addAgent(T, a, C2, k * SLOT, 0, false, look + k * 5);
              });
              look += 4;
              sign(`${wt.name}  ·  ${wt.branch}`, x + g.w / 2, y + 3.0, za - 0.9);
              wt.ports.forEach(([port, cmd], pi) => {
                const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                l.position.set(x + 0.2, y + 1.6 - pi * 0.5, za);
                kit.world.add(l);
              });
              x += g.w + WG;
            });
            // the sides: a lounge on the left, plants and the floor's cat on the right
            real("ArmChair_01", { h: 0.9 }, -H + 2.0, 1.0, Math.PI / 2, y);
            real("ArmChair_01", { h: 0.9 }, -H + 2.0, -1.4, Math.PI / 2, y);
            real("potted_plant_01", { h: 1.4 }, H - 1.0, 2.4, 0, y);
            const cat = kitProp(T, "pet");
            cat.position.set(H - 2.4, y, 0);
            add(cat);
            roomName(`${f.i + 1} · ${name}`, H + 3.2, y + 2.0, H - 2, hx);
            kit.roomCenters.push({ name, pos: new THREE.Vector3(0, y + 0.6, H - 1.2), zoom: Math.min(1.5, 30 / (2 * H)) });
            WK.zones.push({ name, x0: -H, z0: -H, x1: H, z1: H, y });
            spots.set(name, {
              coffee: new THREE.Vector3(-H + 2.6, y, -0.2),
              cat: new THREE.Vector3(H - 3.0, y, 0),
              catObj: cat,
              sofa: [new THREE.Vector3(-H + 3.0, y, 1.0), new THREE.Vector3(-H + 3.0, y, -1.4)],
            });
          }
          WK.zones.push({ name: "Lối đi", x0: -HL, z0: H, x1: HL, z1: H + 1.4, y: 0 });
        },
        // the balloon moored at the deck's corner: its basket on the deck, the envelope above, ropes down
        yard(T2, R, LWd, LDp) {
          R.add(B(2.2, 1.1, 2.2, 2.6, 0, -0.4, toon(0x8a5f3c)));
          R.add(M(G.sph, toon(0xe5484d), [2.6, 9.0, -0.4], [4.2, 5.0, 4.2]), M(G.cone, toon(0xf2c14e), [2.6, 4.6, -0.4], [2.2, 2.6, 2.2], [Math.PI, 0, 0]));
          for (const [dx, dz] of [
            [-1, -1],
            [1, -1],
            [-1, 1],
            [1, 1],
          ])
            R.add(
              new THREE.Line(
                new THREE.BufferGeometry().setFromPoints([
                  new THREE.Vector3(2.6 + dx, 1.1, -0.4 + dz),
                  new THREE.Vector3(2.6 + dx * 1.6, 5.4, -0.4 + dz * 1.6),
                ]),
                new THREE.LineBasicMaterial({ color: 0x5a4636 }),
              ),
            );
          R.add(M(G.cyl, steel, [-LWd / 2 + 0.6, 0.4, LDp / 2 - 0.6], [0.2, 0.8, 0.2]));
          const l = label("Khinh khí cầu · chạy nền", {
            kind: "sign",
            size: 0.3,
            color: T2.ui["--text"],
            plate: T2.ui["--card"] + "ee",
            edge: T2.ui["--gold"] + "88",
          });
          l.position.set(-1, 2.6, 0);
          R.add(l);
          kit.yard.forEach((a) => (a.room = "yard"));
          kit.yard.forEach((a, i) => addAgent(T2, a, R, -3.6 + (i % 3) * 1.4, -1.6 + Math.floor(i / 3) * 1.4, true, 40 + i));
        },
        // reception on the deck in front of the core: the lobby
        lobby(T2) {
          const mx = -4,
            dz = H + 4.4;
          add(B(4.4, 1.05, 0.8, mx, 0, dz, toon(0xf4f1ea), 0.02), B(4.6, 0.06, 0.95, mx, 1.05, dz, steel));
          real("planter_box_02", { w: 1.6 }, mx - 4, dz + 2.0, 0);
          roomName("Sàn đáp · sảnh", mx, 3.4, dz);
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(mx, 0.6, H + 2.0), zoom: 1.5 });
          WK.zones.push({ name: "Sảnh", x0: -HL + 8.5, z0: H, x1: HL - 12, z1: HL, y: 0 });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, mx + 3.0, dz - 1.4);
        },
      };
    },
  };
};
