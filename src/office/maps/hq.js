// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";

// Draft IT10 (docs/ui-sandbox/2026-11-17-office-layouts.html, "Trụ sở big-tech hai tầng"), with live data: the bright,
// two-storey headquarters of a big tech company. A project is a pod of desks on a coloured rug; a worktree is one side of
// its bench, an agent a seat with two screens and its subagents beside it. The glass war room on the mezzanine at the
// back left is the Monitor room: stairs along the back wall go up to it, and a yellow slide comes back down. Under the
// mezzanine and around the floor: the reception desk with big logo letters (the lobby), the mini kitchen, the PM's glass
// office, and the ping-pong table where background sessions play. Pods sit in two rows, behind and in front of the
// walkway; the floor grows with them.
export default (kit) => {
  const { G, M, WK, addAgent, anchors, envModel, glow, hemi, keep, kitProp, label, makeCourier, realMat, scene, spots, tex, toon } = kit;
  return {
    name: "Trụ sở hai tầng",
    hdri: "photo_studio_loft_hall", // the room that lights it (public/office/hdri/)
    grade: { tint: [1.03, 1, 0.96], lift: [0.008, 0.004, 0], sat: 1.08, contrast: 1.07 }, // warm wood and plants
    env: ["potted_plant_01", "ArmChair_01", "bar_chair_round_01", "modern_ceiling_lamp_01", "CoffeeCart_01"],
    layout({ T, plans, st, GAP }) {
      const STEP = 2.35,
        SUB = 1.5,
        LEAD = 1.0,
        BENCH = 1.9,
        PAIRD = LEAD + BENCH + LEAD + 1.4,
        GAPH = 2.4,
        H = 7.2, // two storeys
        TOP = 3.6, // the mezzanine's deck
        STAIRS = 7.2,
        HUE = [0x7c7cf5, 0x2bb7a3, 0xf59e42, 0xe5669a, 0x4f8cff, 0xb8c24a];
      const slots = (wt) => {
        let x = 0;
        const at = wt.agents.map(() => {
          const here = x;
          x += STEP + SUB;
          return here;
        });
        return [...at, Math.max(STEP, x)];
      };
      const pods = plans.map((p, i) => {
        const wts = p.proj.worktrees,
          sides = wts.map((wt, j) => ({ wt, at: slots(wt), back: j % 2 === 1, z: 0.6 + Math.floor(j / 2) * PAIRD + LEAD + (j % 2 ? BENCH : 0) })),
          w = Math.max(...sides.map((s) => s.at.at(-1))),
          d = Math.ceil(wts.length / 2) * PAIRD - 1.4;
        return { p, i, hue: HUE[i % HUE.length], sides, w, d, fw: w + 1.4, fd: d + 1.2, row: i % 2 ? "front" : "back" };
      });
      const back = pods.filter((h) => h.row === "back"),
        front = pods.filter((h) => h.row === "front"),
        rowW = (l) => l.reduce((a, h) => a + h.fw, 0) + GAPH * Math.max(0, l.length - 1),
        deep = (l) => Math.max(0, ...l.map((h) => h.fd)),
        MZW = st.SW + 0.4, // the mezzanine
        LOBW = 9,
        KITW = 7,
        PMW = 6.6,
        PPW = 9, // the ping-pong corner
        W = Math.max(MZW + STAIRS + 1 + rowW(back) + 2, PMW + LOBW + rowW(front) + KITW + PPW + 6, 36),
        x0 = -W / 2,
        x1 = W / 2,
        Db = Math.max(st.SD + 1.0, deep(back) + 1.6, 9),
        Df = Math.max(deep(front) + 2.2, 9),
        zB = -Db,
        zF = GAP + Df,
        D = zF - zB,
        zc = (zB + zF) / 2,
        mzX = x0 + MZW / 2,
        mzZ = zB + st.SD / 2;
      {
        let x = x0 + MZW + STAIRS + 1 + (W - MZW - STAIRS - 1 - rowW(back)) / 2 - 0.5;
        for (const h of back) (Object.assign(h, { ox: x, oz: -1.0 - h.fd }), (x += h.fw + GAPH));
        x = x0 + PMW + LOBW + 2 + (W - PMW - LOBW - KITW - PPW - 4 - rowW(front)) / 2;
        for (const h of front) (Object.assign(h, { ox: x, oz: GAP + 1.0 }), (x += h.fw + GAPH));
      }
      // ── helpers ──
      const add = (...m) => kit.world.add(...m);
      const mt = (c) => (typeof c === "number" ? toon(c) : c);
      const B = (w, h, d, x, y, z, c, ink = 0) => M(G.box, mt(c), [x, y + h / 2, z], [w, h, d], [0, 0, 0], ink);
      const steel = toon(0x3a3d46),
        white = toon(0xf7f7fa),
        oak = toon(0xd9c4a0),
        gl = glow(0xcfe6ff, { transparent: true, opacity: 0.2, depthWrite: false, side: THREE.DoubleSide }),
        wallM = (len) => realMat("plaster", len, H);
      const sign = (p, text, x, y, z, color) => {
        const l = label(text, {
          kind: "sign",
          size: 0.3,
          color: color ?? T.ui["--text"],
          plate: T.ui["--card"] + "ee",
          edge: (color ?? T.ui["--gold"]) + "88",
        });
        l.position.set(x, y, z);
        p.add(l);
      };
      const roomName = (p, text, x, y, z, color = T.ui["--gold"]) => {
        const l = label(text, { kind: "room", color, size: 0.7, plate: T.ui["--card"] + "dd", edge: color + "88", font: `800 44px "${kit.FONT}", sans-serif` });
        l.position.set(x, y, z);
        p.add(l);
      };
      const real = (id, fit, x, z, ry = 0, y = 0) => {
        const m = envModel(id, fit);
        if (!m) return false;
        m.position.set(x, y, z);
        m.rotation.y = ry;
        add(m);
        return true;
      };
      // ── the shell: light oak floor, white walls two storeys high, high windows ──
      scene.background = new THREE.Color(0x1d2029);
      scene.fog = new THREE.Fog(0x1d2029, 80, 160);
      hemi.color.setHex(0xffffff);
      hemi.groundColor.setHex(0xc8ccd6);
      const oakFloor = keep(`hqOak${Math.round(W)}x${Math.round(D)}`, () => {
        const m = realMat("floor", W, D).clone();
        m.color.setRGB(1.9, 1.75, 1.5);
        return m;
      });
      add(M(G.box, oakFloor, [0, -0.05, zc], [W, 0.1, D]), B(W + 0.6, 0.15, D + 0.6, 0, -0.25, zc, 0x8d8a84));
      add(B(W + 0.4, H, 0.3, 0, 0, zB - 0.15, wallM(W)), B(0.3, H, D + 0.3, x0 - 0.15, 0, zc, wallM(D)));
      add(M(G.plane, wallM(D), [x1, H / 2, zc], [D, H, 1], [0, -Math.PI / 2, 0]), M(G.plane, wallM(W), [0, H / 2, zF], [W, H, 1], [0, Math.PI, 0]));
      const winM = keep(
        "hqWin",
        () =>
          new THREE.MeshBasicMaterial({
            userData: { amb: "window" },
            map: tex(8, 64, (g) => {
              const gr = g.createLinearGradient(0, 0, 0, 64);
              gr.addColorStop(0, "#8fc4ff");
              gr.addColorStop(1, "#e6f4ff");
              g.fillStyle = gr;
              g.fillRect(0, 0, 8, 64);
            }),
          }),
      );
      for (let x = x0 + MZW + STAIRS + 2; x < x1 - 3; x += 4.6) add(B(3.8, 2.6, 0.05, x + 1.9, 4.0, zB + 0.03, winM));
      // ── the mezzanine at the back left: its deck on columns, a glass rail, the glass war room on it ──
      add(B(MZW, 0.3, st.SD, mzX, TOP - 0.3, mzZ, toon(0x8d8a84)));
      for (const x of [x0 + 0.3, mzX, x0 + MZW - 0.3]) add(B(0.25, TOP - 0.3, 0.25, x, 0, zB + st.SD - 0.15, steel));
      add(B(MZW, 1.0, 0.05, mzX, TOP, zB + st.SD - 0.05, gl), B(MZW, 0.07, 0.09, mzX, TOP + 1.0, zB + st.SD - 0.05, steel));
      add(B(0.05, 1.0, st.SD - 2.2, x0 + MZW - 0.05, TOP, zB + st.SD / 2 + 1.1, gl));
      add(B(MZW - 0.4, 2.6, 0.05, mzX, TOP, zB + 0.3, gl), B(MZW, 0.1, 0.2, mzX, TOP + 2.8, zB + 0.3, white)); // the war room's glass back; no roof, so the overview looks in
      sign(kit.world, "War room · Monitor", mzX, TOP + 3.6, zB + st.SD - 0.2, "#5ad1ff");
      // the stairs along the back wall, down from the mezzanine's right end
      for (let k = 0; k < 10; k++) {
        const step = B(0.72, 0.1, 1.6, x0 + MZW + 0.36 + k * 0.72, TOP - 0.36 - k * 0.36, zB + 1.0, oak);
        step.userData.walk = true;
        add(step);
      }
      // the slide: a yellow chute from the mezzanine's front corner down to the floor
      {
        const sl = B(0.9, 0.12, 6.2, x0 + 1.2, TOP / 2 - 0.2, zB + st.SD + 2.6, toon(0xf2c14e));
        sl.rotation.x = Math.atan2(TOP, 6.2);
        sl.userData.walk = true;
        add(sl);
        for (const s of [-1, 1]) {
          const side = B(0.08, 0.4, 6.2, x0 + 1.2 + s * 0.45, TOP / 2, zB + st.SD + 2.6, toon(0xe5a33a));
          side.rotation.x = Math.atan2(TOP, 6.2);
          side.userData.walk = true;
          add(side);
        }
      }
      // under the mezzanine: armchairs and a plant
      real("ArmChair_01", { h: 0.9 }, x0 + MZW - 1.4, zB + 1.4, 0.6);
      real("potted_plant_01", { h: 1.5 }, x0 + 0.7, zB + 0.7);
      // ── the PM's glass office at the front left ──
      {
        const ax = x0 + 0.4,
          bx = ax + PMW,
          az = GAP + 0.8,
          bz = Math.min(zF - 0.6, GAP + 6.8),
          mx = (ax + bx) / 2,
          mz = (az + bz) / 2,
          door = bx - 1.2;
        add(B(bx - ax, 0.012, bz - az, mx, 0, mz, 0xcfd6dc));
        for (const [a, b] of [
          [ax, door - 0.7],
          [door + 0.7, bx],
        ])
          add(B(b - a, 2.8, 0.05, (a + b) / 2, 0, az, gl), B(b - a, 0.08, 0.08, (a + b) / 2, 2.8, az, steel));
        add(B(0.05, 2.8, bz - az, bx, 0, mz, gl));
        add(B(1.6, 0.72, 0.8, mx, 0, bz - 1.2, oak, 0.02));
        sign(kit.world, "Phòng PM", mx, 3.3, az);
        const g = new THREE.Group();
        g.position.set(mx, 0, mz);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3(door - mx, 0, az + 1.1 - mz);
        WK.zones.push({ name: "Phòng PM", x0: ax, z0: az, x1: bx, z1: bz });
      }
      // ── the mini kitchen in front, right of the pods ──
      {
        const kx = x1 - 0.4 - PPW - 1 - KITW,
          kz = zF - 0.8;
        add(B(KITW - 0.6, 0.95, 0.65, kx + KITW / 2, 0, kz, toon(0x2bb7a3), 0.02), B(KITW - 0.5, 0.06, 0.7, kx + KITW / 2, 0.95, kz, white));
        add(B(1.8, 0.95, 0.9, kx + KITW / 2, 0, kz - 2.6, oak, 0.02), B(2.0, 0.06, 1.0, kx + KITW / 2, 0.95, kz - 2.6, white));
        for (const dx of [-0.6, 0.6]) real("bar_chair_round_01", { h: 0.75 }, kx + KITW / 2 + dx, kz - 3.5, 0);
        real("CoffeeCart_01", { h: 1.1 }, kx + 0.6, kz - 0.6, 0);
        sign(kit.world, "Bếp mini", kx + KITW / 2, 2.6, kz - 1.4);
      }
      const pp = { x: x1 - 0.4 - PPW / 2, z: GAP + 0.8 + (Df - 1.4) / 2, w: PPW, d: Df - 1.4 };
      return {
        lobbyX: x0 + PMW + 1,
        stationX: x0,
        stationY: TOP,
        stationZ: mzZ,
        room: () => null,
        yardX: pp.x,
        yardZ: pp.z,
        yardW: pp.w,
        yardD: pp.d,
        yardName: "Góc bóng bàn",
        open: true,
        ceiling: H,
        pmFace: Math.PI,
        stationFloor: (w, d) => realMat("carpet", w, d),
        deck: { x0, z0: zB, x1: x0 + MZW, z1: zB + st.SD, y: TOP },
        stairs: { x0: x0 + MZW, z0: zB + 0.2, x1: x0 + MZW + STAIRS, z1: zB + 1.8, y0: TOP, y1: 0 },
        rooms() {
          let look = 0;
          const cat = kitProp(T, "pet");
          cat.position.set(x0 + PMW + 2, 0, GAP / 2 + 0.2);
          add(cat);
          for (const h of pods) {
            const pg = new THREE.Group();
            pg.position.set(h.ox, 0, h.oz);
            add(pg);
            const hx = "#" + new THREE.Color(h.hue).lerp(new THREE.Color(0xffffff), 0.35).getHexString();
            // a round-cornered rug in the team's colour, a hanging name, pendant lamps over the bench
            const rug = new THREE.Shape(),
              rr = 1.0,
              ux = h.fw / 2,
              uz = h.fd / 2;
            rug.moveTo(-ux + rr, -uz);
            rug.lineTo(ux - rr, -uz);
            rug.quadraticCurveTo(ux, -uz, ux, -uz + rr);
            rug.lineTo(ux, uz - rr);
            rug.quadraticCurveTo(ux, uz, ux - rr, uz);
            rug.lineTo(-ux + rr, uz);
            rug.quadraticCurveTo(-ux, uz, -ux, uz - rr);
            rug.lineTo(-ux, -uz + rr);
            rug.quadraticCurveTo(-ux, -uz, -ux + rr, -uz);
            pg.add(
              M(
                new THREE.ShapeGeometry(rug, 4),
                toon(new THREE.Color(h.hue).lerp(new THREE.Color(0xffffff), 0.45).getHex()),
                [ux, 0.012, uz],
                [1, 1, 1],
                [-Math.PI / 2, 0, 0],
              ),
            );
            roomName(pg, h.p.proj.name, h.fw / 2, 3.4, h.fd / 2, hx);
            kit.roomCenters.push({
              name: h.p.proj.name,
              pos: new THREE.Vector3(h.ox + h.fw / 2, 0.6, h.oz + h.fd / 2),
              zoom: Math.min(1.5, 30 / Math.max(h.fw, h.fd)),
            });
            WK.zones.push({ name: h.p.proj.name, x0: h.ox, z0: h.oz, x1: h.ox + h.fw, z1: h.oz + h.fd });
            for (const s of h.sides) {
              const C2 = new THREE.Group(),
                span = s.at.at(-1) - STEP;
              C2.position.set(0.7 + STEP / 2 + (s.back ? span : 0), 0, s.z);
              C2.rotation.y = s.back ? Math.PI : 0;
              pg.add(C2);
              C2.userData.wt = s.wt.name;
              anchors.set(s.wt.name, C2);
              s.wt.agents.forEach((a) => ((a.branch = s.wt.branch), (a.room = h.p.proj.name)));
              s.wt.agents.forEach((a, k) => {
                a.helperAt = (j) => (j === 0 ? [(STEP + SUB) / 2, 0] : [((j - 1) % 3) * 1.3 - 0.65, -1.25 * (1 + Math.floor((j - 1) / 3))]);
                addAgent(T, a, C2, s.at[k], 0, false, look + k * 5);
              });
              look += 4;
              sign(pg, `${s.wt.name}  ·  ${s.wt.branch}`, 0.7 + h.w / 2, 2.3, s.z + (s.back ? 0.6 : -0.6));
              s.wt.ports.forEach(([port, cmd], pi) => {
                const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                l.position.set(0.1, 1.6 - pi * 0.5, s.z);
                pg.add(l);
              });
            }
            for (let j = 0; j < Math.ceil(h.sides.length / 2); j++) {
              const dz = 0.6 + j * PAIRD + LEAD + BENCH / 2;
              if (h.sides.length > j * 2 + 1)
                pg.add(B(h.w - 0.4, 0.34, 0.05, 0.7 + h.w / 2, 0.73, dz, 0xe6e8ec), B(h.w - 0.4, 0.05, 0.07, 0.7 + h.w / 2, 1.07, dz, glow(h.hue)));
              const lamp = envModel("modern_ceiling_lamp_01", { h: 0.8 });
              if (lamp) {
                lamp.position.set(0.7 + h.w / 2, 3.4, dz);
                pg.add(lamp);
              }
            }
            spots.set(h.p.proj.name, {
              coffee: new THREE.Vector3(x1 - PPW - 1 - KITW / 2, 0, zF - 3.0),
              cat: cat.position.clone().add(new THREE.Vector3(0, 0, 0.6)),
              catObj: cat,
              sofa: [new THREE.Vector3(pp.x - 2.4, 0, pp.z + 1.4), new THREE.Vector3(pp.x - 1.0, 0, pp.z + 1.4)],
            });
          }
          for (const [x, z] of [
            [x1 - 0.7, zB + 0.7],
            [x1 - 0.7, -1.0],
          ])
            real("potted_plant_01", { h: 1.5 }, x, z);
          WK.zones.push({ name: "Lối đi", x0, z0: 0, x1, z1: GAP });
        },
        // the ping-pong corner at the front right: a table with its net, beanbags; background sessions play
        yard(T2, R, LWd, LDp) {
          const px = R.position.x,
            pz = R.position.z;
          add(B(LWd, 0.012, LDp, px, 0, pz, 0x5b6b8a));
          add(B(2.7, 0.08, 1.5, px, 0.7, pz - 0.4, toon(0x1f6f5a)), B(0.03, 0.16, 1.5, px, 0.78, pz - 0.4, white));
          for (const sx of [-1, 1]) for (const sz of [-1, 1]) add(B(0.06, 0.7, 0.06, px + sx * 1.2, 0, pz - 0.4 + sz * 0.6, steel));
          for (const [dx, c] of [
            [-3.2, 0xf5a524],
            [3.2, 0x7c7cf5],
          ])
            add(
              M(G.sph, toon(c), [px + dx, 0.34, pz + LDp / 2 - 1.2], [0.62, 0.36, 0.62]),
              M(G.sph, toon(c), [px + dx, 0.62, pz + LDp / 2 - 0.9], [0.4, 0.3, 0.32]),
            );
          const l = label("Bóng bàn · chạy nền", {
            kind: "sign",
            size: 0.3,
            color: T2.ui["--text"],
            plate: T2.ui["--card"] + "ee",
            edge: T2.ui["--gold"] + "88",
          });
          l.position.set(0, 2.6, 0);
          R.add(l);
          kit.yard.forEach((a) => (a.room = "yard"));
          kit.yard.forEach((a, i) => addAgent(T2, a, R, i % 2 ? 2.0 : -2.0, -0.4 + Math.floor(i / 2) * 1.4, true, 40 + i));
        },
        // reception: a long white desk, the logo in big coloured letters on the floor behind it
        lobby(T2) {
          const ax = x0 + PMW + 1,
            bx = ax + LOBW,
            mx = (ax + bx) / 2,
            az = GAP + 0.8,
            mz = (az + zF) / 2;
          add(
            B(4.4, 1.05, 0.8, mx, 0, mz - 0.8, white, 0.02),
            B(4.6, 0.06, 0.95, mx, 1.05, mz - 0.8, oak),
            B(4.4, 0.05, 0.05, mx, 0.45, mz - 1.22, toon(new THREE.Color(T2.ui["--acc"]).getHex())),
          );
          "ikeTerm".split("").forEach((c, k) => {
            const m = M(
              G.plane,
              keep(
                "hqLetter" + c,
                () =>
                  new THREE.MeshBasicMaterial({
                    transparent: true,
                    map: tex(128, 128, (g, w, h) => {
                      g.clearRect(0, 0, w, h);
                      g.fillStyle = ["#7c7cf5", "#2bb7a3", "#f59e42", "#e5669a", "#4f8cff", "#b8c24a", "#7c7cf5"][k];
                      g.font = `900 118px "${kit.FONT}", sans-serif`;
                      g.textAlign = "center";
                      g.fillText(c, w / 2, 108);
                    }),
                  }),
              ),
              [mx - 3.0 + k * 1.0, 0.75, mz + 1.6],
              [1.1, 1.1, 1],
            );
            add(m, B(0.9, 0.25, 0.4, mx - 3.0 + k * 1.0, 0, mz + 1.45, toon(0xf7f7fa))); // the big letters stand in front of the desk, facing the door
          });
          roomName(kit.world, "Lễ tân", mx, 3.2, mz);
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(mx, 0.6, az + 1.6), zoom: 1.5 });
          WK.zones.push({ name: "Sảnh", x0: ax, z0: az, x1: bx, z1: zF });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, mx + 2.6, az + 1.6);
        },
      };
    },
  };
};
