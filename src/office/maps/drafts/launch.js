// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";

// Draft M3 (docs/ui-sandbox/2026-11-17-office-layouts.html, "Bãi phóng"), with live data: a spaceport at dawn. A project
// is an open assembly bay with its rocket standing inside, a band of the team's colour on the rocket and the bay's back
// wall; a worktree is half the forecourt in front of the bay; agents sit at engineers' desks there facing their rocket,
// subagents at desks behind them. The service road runs across the site (the walkway). The release rocket stands on the
// launch pad at the far end with its lattice tower; in front of the road: the mission control room with its countdown
// (the Monitor room), the PM's office, the visitor gate with a row of flags (the lobby), and the crawlerway where the
// crawler stands parked by a viewing stand, where background sessions watch. Bays line both sides of the road; the site
// grows with them.
export default (kit) => {
  const { G, M, WK, addAgent, anchors, envModel, glow, hemi, keep, kitProp, label, makeCourier, realMat, scene, spots, tex, toon } = kit;
  return {
    name: "Bãi phóng",
    env: ["concrete_road_barrier", "power_box_01", "propane_tank", "security_camera_01"],
    layout({ T, plans, st, GAP }) {
      const STEP = 2.35,
        SUB = 1.5,
        SLOT = STEP + SUB,
        HALFG = 1.6,
        BD = 14.6, // a bay with its forecourt
        BH = 16, // the bay's height
        BGAP = 3,
        PAD = 24, // the launch pad's square
        HUE = [0x2f6fb2, 0xd9302a, 0x2f9e6f, 0xe5a33a, 0x7a4e8a, 0x2f8f8f];
      const bays = plans.map((p, i) => {
        const wts = p.proj.worktrees.map((wt) => ({ wt, w: Math.max(1, wt.agents.length) * SLOT }));
        return {
          p,
          i,
          hue: HUE[i % HUE.length],
          wts,
          w: Math.max(12, wts.reduce((a, g) => a + g.w, 0) + HALFG * (wts.length - 1) + 2),
          side: i % 2 ? "front" : "back",
        };
      });
      const back = bays.filter((b) => b.side === "back"),
        front = bays.filter((b) => b.side === "front"),
        rowW = (l) => l.reduce((a, b) => a + b.w, 0) + BGAP * Math.max(0, l.length - 1),
        PMW = 6.6,
        MCW = st.SW + 1.4,
        GATEW = 12,
        YW = 14,
        W = Math.max(rowW(back) + PAD + 6, PMW + MCW + rowW(front) + GATEW + YW + 10, 50),
        x0 = -W / 2,
        x1 = W / 2,
        zB = -1.2 - Math.max(BD, PAD) - 1,
        zF = GAP + 1.2 + Math.max(BD, st.SD + 2.6, 10) + 1,
        D = zF - zB,
        zc = (zB + zF) / 2;
      {
        let x = x0 + 2;
        for (const b of back) (Object.assign(b, { ox: x, oz: -1.2 - BD, ry: 0 }), (x += b.w + BGAP));
        x = x0 + 2 + PMW + 1 + MCW + 1;
        for (const b of front) (Object.assign(b, { ox: x + b.w, oz: GAP + 1.2 + BD, ry: Math.PI }), (x += b.w + BGAP));
      }
      const toWorld = (b, lx, lz) => {
        const c = Math.cos(b.ry),
          s = Math.sin(b.ry);
        return [b.ox + lx * c + lz * s, b.oz - lx * s + lz * c];
      };
      // ── helpers ──
      const add = (...m) => kit.world.add(...m);
      const mt = (c) => (typeof c === "number" ? toon(c) : c);
      const B = (w, h, d, x, y, z, c, ink = 0) => M(G.box, mt(c), [x, y + h / 2, z], [w, h, d], [0, 0, 0], ink);
      const white = toon(0xf4f6f8),
        steel = toon(0x8d95a6),
        dark = toon(0x2b2f3a),
        gl = glow(0x9fd4ef, { transparent: true, opacity: 0.25, depthWrite: false, side: THREE.DoubleSide });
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
      const glassX = (xa, xb, z, gap, h = 3) => {
        for (const [a, b] of gap === null
          ? [[xa, xb]]
          : [
              [xa, gap - 0.8],
              [gap + 0.8, xb],
            ])
          if (b - a > 0.05) add(B(b - a, h, 0.06, (a + b) / 2, 0, z, gl), B(b - a, 0.12, 0.12, (a + b) / 2, h, z, steel));
      };
      /** A rocket standing at (x, y, z) in group p: body, a band and fins in its colour, a nose cone, engines; boosters. */
      const rocket = (p, x, y, z, h, r, hue, boost) => {
        const g = new THREE.Group();
        g.position.set(x, y, z);
        p.add(g);
        g.add(M(G.cyl, white, [0, h * 0.36, 0], [r, h * 0.72, r]), M(G.cone, white, [0, h * 0.72 + h * 0.1, 0], [r * 0.95, h * 0.2, r * 0.95]));
        g.add(M(G.cyl, glow(hue), [0, h * 0.55, 0], [r * 1.01, h * 0.04, r * 1.01]), M(G.cyl, dark, [0, h * 0.02, 0], [r * 1.01, h * 0.04, r * 1.01]));
        for (let k = 0; k < 4; k++) {
          const f = B(r * 1.2, h * 0.12, 0.2, Math.cos((k * Math.PI) / 2) * r * 1.1, 0, Math.sin((k * Math.PI) / 2) * r * 1.1, hue);
          f.rotation.y = (-k * Math.PI) / 2;
          g.add(f);
        }
        for (let k = 0; k < 3; k++) g.add(M(G.cone, dark, [Math.cos(k * 2.09) * r * 0.5, -r * 0.4, Math.sin(k * 2.09) * r * 0.5], [r * 0.4, r * 0.9, r * 0.4]));
        if (boost)
          for (const s of [-1, 1])
            g.add(
              M(G.cyl, white, [s * r * 1.5, h * 0.21, 0], [r * 0.5, h * 0.42, r * 0.5]),
              M(G.cone, toon(hue), [s * r * 1.5, h * 0.42 + h * 0.035, 0], [r * 0.5, h * 0.07, r * 0.5]),
            );
        return g;
      };
      // ── the ground: concrete aprons on the sand, the service road (the walkway) ──
      scene.background = new THREE.Color(0xf2b48f);
      scene.fog = new THREE.Fog(0xf2c3a0, 120, 260);
      hemi.color.setHex(0xffe6d6);
      hemi.groundColor.setHex(0x6a6a7a);
      add(M(G.box, realMat("concrete", W, D), [0, -0.05, zc], [W, 0.1, D]));
      (kit.world.userData.outdoor ??= []).push({ x0, z0: zB, x1, z1: zF });
      add(M(G.box, realMat("asphalt", W, GAP + 1.4), [0, -0.04, GAP / 2], [W, 0.1, GAP + 1.4]));
      for (let x = x0 + 2; x < x1; x += 6) add(B(3, 0.02, 0.18, x, 0.01, GAP / 2, glow(0xf2f0e6)));
      // ── the launch pad at the back right: the flame trench, the release rocket, the lattice tower, lightning masts ──
      {
        const px = x1 - PAD / 2 - 2,
          pz = -1.2 - PAD / 2;
        add(M(G.cyl, toon(0xa8a296), [px, 0.4, pz], [PAD / 2 - 1, 0.8, PAD / 2 - 1]), B(4, 0.82, PAD - 2, px, 0, pz, toon(0x6f6a60)));
        rocket(kit.world, px, 0.8, pz - 1, 30, 2.4, HUE[0], true);
        const tx = px + 6;
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) add(B(0.4, 36, 0.4, tx + sx * 2, 0.8, pz - 1 + sz * 2, steel));
        for (let y = 4; y < 36; y += 4) for (const sz of [-1, 1]) add(B(4.4, 0.25, 0.25, tx, y, pz - 1 + sz * 2, steel));
        for (const y of [12, 22, 30]) add(B(4.4, 0.5, 1.2, tx - 3, y, pz - 1, steel));
        for (const [mx2, mz2] of [
          [px - PAD / 2 + 1, pz - PAD / 2 + 1],
          [px + PAD / 2 - 1, pz - PAD / 2 + 1],
        ])
          add(M(G.cyl, steel, [mx2, 20, mz2], [0.2, 40, 0.2]));
        for (const s of [-1, 1])
          add(M(G.cyl, steel, [px + s * (PAD / 2 - 2), 4, -2.4], [0.12, 8, 0.12]), B(1.4, 0.6, 0.4, px + s * (PAD / 2 - 2), 8, -2.4, glow(0xfff0c8)));
        sign(kit.world, "Bệ phóng · release", px, 34, pz, "#ffd86b");
      }
      // ── in front of the road: the PM's office, mission control ──
      {
        const ax = x0 + 2,
          bx = ax + PMW,
          az = GAP + 1.2,
          bz = az + 6.4,
          mx = (ax + bx) / 2,
          mz = (az + bz) / 2,
          door = bx - 1.2;
        add(B(PMW, 0.012, bz - az, mx, 0, mz, 0xe6eaef));
        glassX(ax, bx, az, door, 2.8);
        add(
          B(0.06, 2.8, bz - az, ax, 0, mz, gl),
          B(0.06, 2.8, bz - az, bx, 0, mz, gl),
          B(PMW, 2.8, 0.06, mx, 0, bz, gl),
          B(PMW + 0.4, 0.2, bz - az + 0.4, mx, 2.8, mz, white),
        );
        add(B(1.6, 0.72, 0.8, mx, 0, bz - 1.2, steel, 0.02));
        sign(kit.world, "Phòng PM", mx, 3.4, az);
        const g = new THREE.Group();
        g.position.set(mx, 0, mz);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3(door - mx, 0, az + 1.1 - mz);
        WK.zones.push({ name: "Phòng PM", x0: ax, z0: az, x1: bx, z1: bz });
      }
      const mcx = x0 + 2 + PMW + 1;
      {
        const bz = GAP + 1.2;
        glassX(mcx, mcx + MCW, bz, mcx + MCW / 2);
        add(B(0.06, 3, st.SD + 2.0, mcx, 0, bz + (st.SD + 2.0) / 2, gl), B(0.06, 3, st.SD + 2.0, mcx + MCW, 0, bz + (st.SD + 2.0) / 2, gl));
        add(B(MCW, 3.4, 0.4, mcx + MCW / 2, 0, bz + st.SD + 2.0, toon(0x2a3142)));
        // the countdown over the room
        const cd = M(
          G.plane,
          keep(
            "launchCountdown",
            () =>
              new THREE.MeshBasicMaterial({
                toneMapped: false,
                map: tex(512, 128, (g, w, h) => {
                  g.fillStyle = "#101626";
                  g.fillRect(0, 0, w, h);
                  g.fillStyle = "#ffd86b";
                  g.font = `800 84px ui-monospace, monospace`;
                  g.textAlign = "center";
                  g.fillText("T − 00:42:17", w / 2, 96);
                }),
              }),
          ),
          [mcx + MCW / 2, 5.0, bz + st.SD + 1.7],
          [7, 1.75, 1],
          [0, Math.PI, 0],
        );
        add(cd);
        sign(kit.world, "Điều khiển bay", mcx + MCW / 2, 6.4, bz + st.SD + 1.7, "#5ad1ff");
      }
      const gateX = x1 - YW - 4 - GATEW,
        yard = { x: x1 - 2 - YW / 2, z: GAP + 1.2 + 4, w: YW, d: 8 };
      return {
        lobbyX: gateX,
        stationX: mcx + 0.7,
        stationZ: GAP + 1.2 + 1.2 + st.SD / 2,
        room: () => null,
        yardX: yard.x,
        yardZ: yard.z,
        yardW: yard.w,
        yardD: yard.d,
        yardName: "Khán đài xe bánh xích",
        open: true,
        pmFace: Math.PI,
        stationFloor: (w, d) => realMat("floor", w, d),
        rooms() {
          let look = 0;
          const cat = kitProp(T, "pet");
          cat.position.set(x0 + PMW + 4, 0, GAP / 2 + 0.2);
          add(cat);
          for (const b of bays) {
            const pg = new THREE.Group();
            pg.position.set(b.ox, 0, b.oz);
            pg.rotation.y = b.ry;
            add(pg);
            const P = (w, h, d, x, y, z, c) => pg.add(B(w, h, d, x, y, z, c)),
              hx = "#" + new THREE.Color(b.hue).lerp(new THREE.Color(0xffffff), 0.35).getHexString();
            // the bay: white columns and beams, the back wall with its band, gantry rails; the rocket on its mount
            for (const sx of [0.6, b.w - 0.6]) for (const sz of [0.6, 7.4]) P(1.0, BH, 1.0, sx, 0, sz, white);
            for (const sz of [0.6, 7.4]) P(b.w, 1.2, 1.0, b.w / 2, BH, sz, white);
            for (const sx of [0.6, b.w - 0.6]) P(1.0, 1.0, 7.8, sx, BH, 4, white);
            // the back wall and its gantry rails only where the overview sees past them: a bay across the road is left open
            if (b.side === "back") {
              P(b.w - 1.2, BH - 2, 0.4, b.w / 2, 0, 0.3, toon(0xe6eaef));
              P(b.w - 1.2, 1.8, 0.45, b.w / 2, BH * 0.6, 0.3, glow(b.hue));
              for (let y = 4; y < BH; y += 4) P(b.w - 1.2, 0.25, 0.25, b.w / 2, y, 7.4, steel);
            } else P(b.w - 1.2, 1.2, 1.05, b.w / 2, BH - 0.2, 0.6, glow(b.hue));
            pg.add(M(G.cyl, toon(0x6f6a60), [b.w / 2, 0.6, 3.8], [3.0, 1.2, 3.0]));
            rocket(pg, b.w / 2, 1.2, 3.8, BH - 3, 1.8, b.hue, false);
            // the forecourt: its edge in the team's colour, a light mast per worktree
            P(b.w, 0.012, BD - 8.2, b.w / 2, 0, 8.2 + (BD - 8.2) / 2, toon(0xa8a296));
            P(b.w, 0.02, 0.35, b.w / 2, 0, BD - 0.2, glow(b.hue));
            roomName(pg, b.p.proj.name, b.w / 2, BH + 2.4, 4, hx);
            const [c0x, c0z] = toWorld(b, 0, 0),
              [c1x, c1z] = toWorld(b, b.w, BD),
              [mx, mz] = toWorld(b, b.w / 2, BD - 0.8);
            const zx0 = Math.min(c0x, c1x),
              zx1 = Math.max(c0x, c1x),
              zz0 = Math.min(c0z, c1z),
              zz1 = Math.max(c0z, c1z);
            kit.roomCenters.push({ name: b.p.proj.name, pos: new THREE.Vector3(mx, 0.6, mz), zoom: Math.min(1.5, 30 / Math.max(b.w, BD)) });
            WK.zones.push({ name: b.p.proj.name, x0: zx0, z0: zz0, x1: zx1, z1: zz1 });
            let gx = (b.w - b.wts.reduce((a, g) => a + g.w, 0) - HALFG * (b.wts.length - 1)) / 2;
            b.wts.forEach((g, j) => {
              const { wt } = g,
                C2 = new THREE.Group();
              C2.position.set(gx + STEP / 2, 0, 9.6);
              C2.rotation.y = Math.PI; // facing the rocket
              pg.add(C2);
              C2.userData.wt = wt.name;
              anchors.set(wt.name, C2);
              wt.agents.forEach((a) => ((a.branch = wt.branch), (a.room = b.p.proj.name)));
              wt.agents.forEach((a, k) => {
                a.helperAt = (h) => [(h % 2) * 1.5 - 0.75, -2.4 - Math.floor(h / 2) * 1.3];
                addAgent(T, a, C2, -k * SLOT, 0, false, look + k * 5);
              });
              look += 4;
              pg.add(
                M(G.cyl, steel, [gx + g.w / 2, 3, 8.4], [0.08, 6, 0.08]),
                M(G.cone, glow(0xfff0c8, { transparent: true, opacity: 0.12, depthWrite: false }), [gx + g.w / 2, 3, 9.0], [2.2, 6, 2.2]),
              );
              sign(pg, `${wt.name}  ·  ${wt.branch}`, gx + g.w / 2, 2.6, BD - 0.5);
              wt.ports.forEach(([port, cmd], pi) => {
                const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                l.position.set(gx + 0.2, 1.6 - pi * 0.5, 9.6);
                pg.add(l);
              });
              gx += g.w + HALFG;
            });
            spots.set(b.p.proj.name, {
              coffee: new THREE.Vector3(yard.x - 3, 0, yard.z + 2),
              cat: cat.position.clone().add(new THREE.Vector3(0, 0, 0.6)),
              catObj: cat,
              sofa: [new THREE.Vector3(yard.x - 4, 0, yard.z + 2.6), new THREE.Vector3(yard.x - 2.6, 0, yard.z + 2.6)],
            });
          }
          for (let x = x0 + 8; x < x1 - 4; x += 18)
            real("security_camera_01", { h: 0.6 }, x, GAP + 0.9, Math.PI, 3) || add(B(0.3, 0.3, 0.5, x, 3, GAP + 0.9, dark));
          WK.zones.push({ name: "Đường công vụ", x0, z0: 0, x1, z1: GAP });
        },
        // the crawlerway at the front right: the crawler parked with a booster on its deck, a viewing stand beside it
        yard(T2, R, LWd, LDp) {
          const px = R.position.x,
            pz = R.position.z;
          add(B(LWd, 0.02, LDp, px, 0, pz, toon(0xcdbf9f)));
          const cx = px + LWd / 2 - 4.2,
            cz = pz;
          add(B(7, 2.4, 6, cx, 1.4, cz, steel, 0.02));
          for (const sx of [-1, 1]) for (const sz of [-1, 1]) add(B(2.8, 1.5, 1.4, cx + sx * 2.2, 0, cz + sz * 2.4, dark));
          add(
            M(G.cyl, white, [cx, 5.2, cz], [1.6, 7, 1.6], [0, 0, Math.PI / 2]),
            M(G.cyl, glow(HUE[1]), [cx + 2, 5.2, cz], [1.64, 0.6, 1.64], [0, 0, Math.PI / 2]),
          );
          // the viewing stand: low benches on the gravel
          for (let k = 0; k < 3; k++) add(B(4.4, 0.45, 0.6, px - LWd / 2 + 3.2, 0, pz - 2.4 + k * 1.6, toon(0xb8924a), 0.02));
          const l = label("Khán đài · chạy nền", {
            kind: "sign",
            size: 0.3,
            color: T2.ui["--text"],
            plate: T2.ui["--card"] + "ee",
            edge: T2.ui["--gold"] + "88",
          });
          l.position.set(-LWd / 2 + 3.2, 2.8, 0);
          R.add(l);
          kit.yard.forEach((a) => (a.room = "yard"));
          kit.yard.forEach((a, i) => addAgent(T2, a, R, -LWd / 2 + 1.8 + (i % 3) * 1.4, 3.0, true, 40 + i));
        },
        // the visitor gate: two pillars and a beam with the logo, reception, a row of flags in the teams' colours
        lobby(T2) {
          const gx = gateX + GATEW / 2,
            gz = zF - 1.4;
          for (const s of [-1, 1]) add(B(1, 5.4, 1, gx + s * 4.6, 0, gz, white));
          add(B(10.4, 1.1, 1, gx, 5.4, gz, white));
          sign(kit.world, "ikeTerm · spaceport", gx, 7.0, gz, T2.ui["--acc"]);
          add(B(2.6, 1.05, 0.8, gx - 3.2, 0, gz - 3.4, steel, 0.02), B(2.8, 0.06, 0.95, gx - 3.2, 1.05, gz - 3.4, white));
          for (let k = 0; k < 6; k++) {
            const fx = gateX + 0.6 + k * 2.1;
            add(M(G.cyl, steel, [fx, 2.3, GAP + 1.8], [0.05, 4.6, 0.05]), B(1.0, 0.6, 0.03, fx + 0.5, 4.0, GAP + 1.8, glow(HUE[k % HUE.length])));
          }
          roomName(kit.world, "Cổng khách · lễ tân", gx, 4.2, gz - 4);
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(gx, 0.6, gz - 2.4), zoom: 1.5 });
          WK.zones.push({ name: "Sảnh", x0: gateX, z0: GAP + 1.2, x1: gateX + GATEW, z1: zF });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, gx + 2.4, gz - 2.6);
        },
      };
    },
  };
};
