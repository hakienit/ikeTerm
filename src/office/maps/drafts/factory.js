// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";

// Draft M8 (docs/ui-sandbox/2026-11-17-office-layouts.html, "Đại xưởng pipeline"), with live data: CI/CD as a great
// factory hall. A project is a production line along the hall: a conveyor belt with its stations, BUILD (a robot arm),
// TEST (a scanning arch), PACK (a press) and DEPLOY (a ring in the team's colour into production), packages in the
// team's colour on the belt; a worktree is a stretch of the line before or after TEST; agents sit at consoles beside the
// belt facing it, subagents at consoles behind them. The hall's back wall carries columns, high windows and the
// chilled, return and gas pipes; an overhead crane runs on rails above. The glass control room, the Monitor room, is at
// the back left; beyond the walkway: the PM's office, the AGV charging bay where background sessions take their break,
// and the loading dock with its shutter door (the lobby). Lines run behind and in front of the walkway; the hall grows
// with them. The moving parts of the draft (belts, arms, the crane) stand still: the Office draws only on change.
export default (kit) => {
  const { G, M, WK, addAgent, anchors, envModel, glow, hemi, keep, kitProp, label, makeCourier, realMat, scene, spots, tex, toon } = kit;
  return {
    name: "Đại xưởng pipeline",
    env: [
      "overhead_crane",
      "modular_industrial_pipes_01",
      "tool_cart",
      "power_box_01",
      "propane_tank",
      "korean_fire_extinguisher_01",
      "wooden_crate_02",
      "fire_alarm",
    ],
    layout({ T, plans, st, GAP }) {
      const SLOT = 3.6,
        LD = 9.4, // a line's depth: the belt, the consoles, the subagents behind
        ST = 4, // a station's length along the belt
        LGAP = 2.4, // between two lines in a row
        H = 8, // the hall
        HUE = [0x4f8cff, 0xe5669a, 0x3ecf8e, 0xf5a524, 0x9b7fe0, 0x2bb7a3];
      const lines = plans.map((p, i) => {
        const wts = p.proj.worktrees.map((wt) => ({ wt, w: Math.max(1, wt.agents.length) * SLOT }));
        // BUILD, the first worktree, TEST, the others, PACK, DEPLOY
        const len = ST + wts.reduce((a, g) => a + g.w, 0) + ST * Math.min(1, wts.length - 1) + 0.8 * Math.max(0, wts.length - 2) + 2 * ST;
        return { p, i, hue: HUE[i % HUE.length], wts, len, row: i % 2 ? "front" : "back" };
      });
      const back = lines.filter((l) => l.row === "back"),
        front = lines.filter((l) => l.row === "front"),
        rowL = (l) => l.reduce((a, x) => a + x.len, 0) + LGAP * Math.max(0, l.length - 1),
        CTRL = st.SW + 1.4,
        PMW = 6.6,
        BAYW = 10,
        DOCKW = 10,
        W = Math.max(CTRL + 2 + rowL(back) + 2, PMW + rowL(front) + BAYW + DOCKW + 6, 44),
        x0 = -W / 2,
        x1 = W / 2,
        Db = Math.max(LD + 1.0 + 1.2, st.SD + 3.4),
        Df = Math.max(LD + 2.2, 9),
        zB = -Db,
        zF = GAP + Df,
        D = zF - zB,
        zc = (zB + zF) / 2;
      {
        let x = x0 + CTRL + 2;
        for (const l of back) (Object.assign(l, { ox: x, oz: -1.0 - LD, ry: 0 }), (x += l.len + LGAP));
        x = x0 + PMW + 2;
        for (const l of front) (Object.assign(l, { ox: x + l.len, oz: GAP + 1.0 + LD, ry: Math.PI }), (x += l.len + LGAP));
      }
      const toWorld = (l, lx, lz) => {
        const c = Math.cos(l.ry),
          s = Math.sin(l.ry);
        return [l.ox + lx * c + lz * s, l.oz - lx * s + lz * c];
      };
      // ── helpers ──
      const add = (...m) => kit.world.add(...m);
      const mt = (c) => (typeof c === "number" ? toon(c) : c);
      const B = (w, h, d, x, y, z, c, ink = 0) => M(G.box, mt(c), [x, y + h / 2, z], [w, h, d], [0, 0, 0], ink);
      const steel = toon(0x8d95a6),
        yel = toon(0xf2c14e),
        dark = toon(0x2a2f3a),
        gl = glow(0x9fd4ef, { transparent: true, opacity: 0.2, depthWrite: false, side: THREE.DoubleSide });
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
      const real = (p, id, fit, x, z, ry = 0, y = 0) => {
        const m = envModel(id, fit);
        if (!m) return false;
        m.position.set(x, y, z);
        m.rotation.y = ry;
        p.add(m);
        return true;
      };
      const glass = (ax, az, bx, bz, h, at = null) => {
        const alongX = az === bz,
          a0 = alongX ? ax : az,
          a1 = alongX ? bx : bz,
          seg = (s0, s1) => {
            if (s1 - s0 < 0.05) return;
            const m = (s0 + s1) / 2;
            add(B(alongX ? s1 - s0 : 0.05, h, alongX ? 0.05 : s1 - s0, alongX ? m : ax, 0, alongX ? az : m, gl));
            add(B(alongX ? s1 - s0 : 0.08, 0.08, alongX ? 0.08 : s1 - s0, alongX ? m : ax, h, alongX ? az : m, toon(0x4a5362)));
          };
        if (at === null) seg(a0, a1);
        else (seg(a0, at - 0.7), seg(at + 0.7, a1));
      };
      /** A station's sign: white letters on a coloured plate, high over the belt. */
      const plate = (p, text, color, x, y, z) => {
        const m = M(
          G.plane,
          keep(
            "factory" + text,
            () =>
              new THREE.MeshBasicMaterial({
                toneMapped: false,
                map: tex(256, 64, (g, w, h) => {
                  g.fillStyle = color;
                  g.fillRect(0, 0, w, h);
                  g.fillStyle = "#fff";
                  g.font = `800 40px "${kit.FONT}", sans-serif`;
                  g.textAlign = "center";
                  g.fillText(text, w / 2, 46);
                }),
              }),
          ),
          [x, y, z],
          [2.4, 0.6, 1],
        );
        p.add(m);
      };
      const beltM = keep(
        "factoryBelt",
        () =>
          new THREE.MeshStandardMaterial({
            roughness: 0.8,
            map: tex(64, 16, (g) => {
              g.fillStyle = "#1c1f26";
              g.fillRect(0, 0, 64, 16);
              g.fillStyle = "#2f3440";
              for (let i = 0; i < 64; i += 16) g.fillRect(i, 0, 8, 16);
            }),
          }),
      );
      // ── the hall: concrete, tall walls, columns and high windows on the back wall, the pipes, the crane ──
      scene.background = new THREE.Color(0x101217);
      scene.fog = new THREE.Fog(0x101217, 80, 170);
      hemi.color.setHex(0xffffff);
      hemi.groundColor.setHex(0x8a8f9c);
      add(M(G.box, realMat("concrete", W, D), [0, -0.05, zc], [W, 0.1, D]), B(W + 0.6, 0.15, D + 0.6, 0, -0.25, zc, 0x16181d));
      const wallM = (len) => realMat("plaster", len, H);
      add(B(W + 0.4, H, 0.3, 0, 0, zB - 0.15, toon(0x3a4250)), B(0.3, H, D + 0.3, x0 - 0.15, 0, zc, toon(0x3a4250)));
      add(M(G.plane, wallM(D), [x1, H / 2, zc], [D, H, 1], [0, -Math.PI / 2, 0]), M(G.plane, wallM(W), [0, H / 2, zF], [W, H, 1], [0, Math.PI, 0]));
      for (let x = x0 + 2; x < x1; x += 8) add(B(0.8, H, 0.8, x, 0, zB + 0.4, toon(0x4a5362)));
      for (let x = x0 + 6; x < x1 - 2; x += 8) add(B(5, 2.2, 0.06, x, H - 3.2, zB + 0.04, glow(0xffe2a8)));
      for (const [c, y] of [
        [0x4f8cff, 4.4],
        [0xd9534f, 4.9],
        [0xf2c14e, 5.4],
      ])
        add(M(G.cyl, toon(c), [0, y, zB + 1.0], [0.25, W, 0.25], [0, 0, Math.PI / 2]));
      // the crane's rails along the hall, its bridge across it
      for (const z of [zB + 1.6, zF - 1.6]) add(B(W, 0.5, 0.5, 0, H - 1.0, z, yel));
      add(
        B(1.2, 0.8, D - 3.2, x0 + W * 0.62, H - 1.3, zc, yel),
        B(1.6, 0.8, 1.6, x0 + W * 0.62, H - 2.1, zc - 2, dark),
        B(0.08, 3.4, 0.08, x0 + W * 0.62, H - 5.5, zc - 2, toon(0x16181d)),
      );
      // ── the control room at the back left: glass towards the hall (buildStation inside) ──
      {
        const bx = x0 + CTRL,
          bz = zB + st.SD + 2.1; // a walkway between the desks and the glass
        glass(x0 + 0.4, bz, bx, bz, 3.0, (x0 + bx) / 2);
        glass(bx, zB, bx, bz, 3.0);
        add(B(CTRL, 0.2, st.SD + 1.4, x0 + CTRL / 2, 3.0, zB + (st.SD + 1.2) / 2, toon(0x4a5362)));
        sign(kit.world, "Phòng điều khiển", x0 + CTRL / 2, 3.8, bz, "#5ad1ff");
      }
      // ── the PM's office at the front left ──
      {
        const ax = x0 + 0.4,
          bx = ax + PMW,
          az = GAP + 0.8,
          bz = Math.min(zF - 0.6, GAP + 6.8),
          mx = (ax + bx) / 2,
          mz = (az + bz) / 2,
          door = bx - 1.2;
        add(B(bx - ax, 0.012, bz - az, mx, 0, mz, 0x4a5362));
        glass(ax, az, bx, az, 2.8, door);
        glass(bx, az, bx, bz, 2.8);
        add(B(1.6, 0.72, 0.8, mx, 0, bz - 1.2, toon(0x8d95a6), 0.02));
        sign(kit.world, "Phòng PM", mx, 3.3, az);
        const g = new THREE.Group();
        g.position.set(mx, 0, mz);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3(door - mx, 0, az + 1.1 - mz);
        WK.zones.push({ name: "Phòng PM", x0: ax, z0: az, x1: bx, z1: bz });
      }
      const bay = { x: x1 - 0.4 - DOCKW - 1 - BAYW / 2, z: GAP + 0.8 + (Df - 1.4) / 2, w: BAYW, d: Df - 1.4 };
      return {
        lobbyX: x1 - DOCKW - 0.4,
        stationX: x0 + 0.8,
        stationZ: zB + 0.4 + st.SD / 2,
        room: () => null,
        yardX: bay.x,
        yardZ: bay.z,
        yardW: bay.w,
        yardD: bay.d,
        yardName: "Bãi sạc AGV",
        open: true,
        ceiling: H,
        pmFace: Math.PI,
        stationFloor: (w, d) => realMat("concrete", w, d),
        // the lines
        rooms() {
          let look = 0;
          const cat = kitProp(T, "pet");
          cat.position.set(x0 + CTRL + 3, 0, GAP / 2 + 0.2);
          add(cat);
          for (const l of lines) {
            const pg = new THREE.Group();
            pg.position.set(l.ox, 0, l.oz);
            pg.rotation.y = l.ry;
            add(pg);
            const P = (w, h, d, x, y, z, c) => pg.add(B(w, h, d, x, y, z, c)),
              hx = "#" + new THREE.Color(l.hue).lerp(new THREE.Color(0xffffff), 0.35).getHexString(),
              bz = 1.6; // the belt's middle
            // the belt: its frame, the moving surface, yellow guard rails, packages in the team's colour
            P(l.len, 1.0, 2.8, l.len / 2, 0, bz, dark);
            pg.add(M(G.box, beltM, [l.len / 2, 1.03, bz], [l.len, 0.06, 2.4]));
            for (const s of [-1, 1]) P(l.len, 0.25, 0.15, l.len / 2, 1.0, bz + s * 1.45, yel);
            for (let x = 2.4; x < l.len - 1.5; x += 3.2) {
              P(1.2, 1.2, 1.2, x, 1.06, bz, new THREE.Color(l.hue).lerp(new THREE.Color(0x23232b), 0.2).getHex());
              P(0.9, 0.1, 0.9, x, 2.26, bz, glow(l.hue));
            }
            // BUILD: a robot arm over the belt's start
            pg.add(M(G.cyl, yel, [ST / 2, 0.8, bz - 2.0], [0.9, 1.6, 0.9]));
            const arm = B(0.7, 3.6, 0.7, ST / 2, 1.6, bz - 2.0, yel);
            arm.rotation.x = 0.5;
            pg.add(arm);
            P(0.4, 0.4, 0.4, ST / 2, 3.3, bz - 0.4, glow(0xfff6c8));
            plate(pg, "BUILD", "#3f6fd0", ST / 2, 4.6, bz - 1.4);
            let gx = ST;
            l.wts.forEach((g, j) => {
              const { wt } = g,
                C2 = new THREE.Group();
              C2.position.set(gx + SLOT / 2, 0, 4.8);
              C2.rotation.y = Math.PI; // facing the belt
              pg.add(C2);
              C2.userData.wt = wt.name;
              anchors.set(wt.name, C2);
              wt.agents.forEach((a) => ((a.branch = wt.branch), (a.room = l.p.proj.name)));
              wt.agents.forEach((a, k) => {
                // behind the agent, away from the belt
                a.helperAt = (h) => [(h % 2) * 1.5 - 0.75, -2.4 - Math.floor(h / 2) * 1.3];
                addAgent(T, a, C2, -k * SLOT, 0, false, look + k * 5);
              });
              look += 4;
              sign(pg, `${wt.name}  ·  ${wt.branch}`, gx + g.w / 2, 2.6, LD - 0.4);
              wt.ports.forEach(([port, cmd], pi) => {
                const lb = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                lb.position.set(gx + 0.2, 1.6 - pi * 0.5, 4.8);
                pg.add(lb);
              });
              gx += g.w;
              if (j === 0 && l.wts.length > 1) {
                // TEST: a scanning arch across the belt
                for (const s of [-1, 1]) P(0.5, 4.2, 0.5, gx + ST / 2, 0, bz + s * 1.9, steel);
                P(0.5, 0.5, 4.3, gx + ST / 2, 4.2, bz, steel);
                P(0.08, 3.0, 3.6, gx + ST / 2, 1.1, bz, glow(0x3ecf8e, { transparent: true, opacity: 0.35, depthWrite: false }));
                plate(pg, "TEST", "#1f9d68", gx + ST / 2, 5.2, bz);
                gx += ST;
              } else if (j < l.wts.length - 1) gx += 0.8;
            });
            // PACK: a press over the belt; DEPLOY: a glowing ring at its end
            for (const s of [-1, 1]) P(0.5, 4.6, 0.5, gx + ST / 2 + s * 1.6, 0, bz - 1.8, steel);
            P(3.8, 0.6, 0.6, gx + ST / 2, 4.6, bz - 1.8, steel);
            P(2.4, 1.0, 2.4, gx + ST / 2, 2.6, bz, toon(0x4a5362));
            plate(pg, "PACK", "#b8741f", gx + ST / 2, 5.6, bz - 1.8);
            gx += ST;
            pg.add(M(G.tor, glow(l.hue), [gx + ST / 2, 2.4, bz], [2.0, 2.0, 2.0], [0, Math.PI / 2, 0]));
            plate(pg, "DEPLOY", "#7a4e8a", gx + ST / 2, 5.0, bz);
            // the team's stripe on the floor along the consoles, its name over the line
            P(l.len - 0.4, 0.012, 0.3, l.len / 2, 0, LD - 0.2, glow(l.hue));
            roomName(pg, l.p.proj.name, 1.2, 6.2, bz, hx);
            const [c0x, c0z] = toWorld(l, 0, 0),
              [c1x, c1z] = toWorld(l, l.len, LD),
              [mx, mz] = toWorld(l, l.len / 2, LD - 0.9);
            const zx0 = Math.min(c0x, c1x),
              zx1 = Math.max(c0x, c1x),
              zz0 = Math.min(c0z, c1z),
              zz1 = Math.max(c0z, c1z);
            kit.roomCenters.push({ name: l.p.proj.name, pos: new THREE.Vector3(mx, 0.6, mz), zoom: Math.min(1.5, 30 / Math.max(l.len, LD)) });
            WK.zones.push({ name: l.p.proj.name, x0: zx0, z0: zz0, x1: zx1, z1: zz1 });
            spots.set(l.p.proj.name, {
              coffee: new THREE.Vector3(bay.x + 2, 0, bay.z),
              cat: cat.position.clone().add(new THREE.Vector3(0, 0, 0.6)),
              catObj: cat,
              sofa: [new THREE.Vector3(bay.x - 2.0, 0, bay.z + 0.8), new THREE.Vector3(bay.x - 0.6, 0, bay.z + 0.8)],
            });
          }
          // safety: extinguishers and alarms on the columns, a tool cart, the power boxes
          for (let x = x0 + 10; x < x1 - 2; x += 16) real(kit.world, "korean_fire_extinguisher_01", { h: 0.6 }, x, zB + 0.9, 0);
          real(kit.world, "tool_cart", { h: 0.9 }, x1 - 1.2, -1.6, -Math.PI / 2);
          real(kit.world, "power_box_01", { h: 1.4 }, x1 - 0.4, zB + 3, -Math.PI / 2);
          for (let k = 0; k < Math.floor(W / 6); k++) add(B(3, 0.012, 0.4, x0 + 3 + k * 6, 0, GAP + 0.3, k % 2 ? 0xf2c14e : 0x16181d)); // hazard stripes along the walkway
          WK.zones.push({ name: "Lối đi", x0, z0: 0, x1, z1: GAP });
        },
        // the AGV charging bay: parked carts on their chargers; background sessions take their break by them
        yard(T2, R, LWd, LDp) {
          const px = R.position.x,
            pz = R.position.z;
          add(B(LWd, 0.012, LDp, px, 0, pz, 0x3a3f4c));
          for (let k = 0; k < 2; k++) {
            const ax = px - LWd / 2 + 1.6 + k * 3.6,
              az = pz + LDp / 2 - 1.4;
            add(
              B(2.4, 0.5, 1.6, ax, 0.1, az, yel, 0.02),
              B(0.2, 0.2, 1.5, ax + 1.2, 0.3, az, glow(0x3ecf8e)),
              B(0.3, 1.4, 0.6, ax, 0, az + 1.0, dark),
              B(0.2, 0.3, 0.05, ax, 1.0, az + 0.7, glow(0x3ecf8e)),
            );
            if (!real(kit.world, "wooden_crate_02", { h: 0.6 }, ax - 0.3, az, 0, 0.6)) add(B(0.9, 0.6, 0.9, ax - 0.3, 0.6, az, 0xc9a67a));
          }
          add(
            B(1.2, 0.9, 0.6, px + LWd / 2 - 1.2, 0, pz - LDp / 2 + 0.6, toon(0x2f3b3a)),
            B(0.6, 1.8, 0.6, px + LWd / 2 - 0.4, 0, pz - LDp / 2 + 0.6, toon(0xdfe3e6)),
          );
          const l = label("Bãi sạc AGV · chạy nền", {
            kind: "sign",
            size: 0.3,
            color: T2.ui["--text"],
            plate: T2.ui["--card"] + "ee",
            edge: T2.ui["--gold"] + "88",
          });
          l.position.set(0, 3.0, 0);
          R.add(l);
          kit.yard.forEach((a) => (a.room = "yard"));
          kit.yard.forEach((a, i) => addAgent(T2, a, R, -2.2 + (i % 3) * 1.6, -LDp / 2 + 1.6, true, 40 + i));
        },
        // the loading dock at the front right: the shutter door in the front wall, pallets, reception
        lobby(T2) {
          const ax = x1 - DOCKW - 0.4,
            bx = x1 - 0.4,
            mx = (ax + bx) / 2,
            az = GAP + 0.8,
            mz = (az + zF) / 2;
          add(B(DOCKW, 0.012, zF - az, mx, 0, mz, 0x3a3f4c));
          for (let k = 0; k < 6; k++) add(B(5.2, 0.4, 0.06, mx + 1.6, 1.0 + k * 0.42, zF - 0.06, 0xcfd3d8));
          for (const s of [-1, 1]) add(B(0.2, 3.6, 0.2, mx + 1.6 + s * 2.7, 0, zF - 0.1, dark));
          add(B(1.2, 0.15, 1.0, ax + 1.2, 0, mz + 0.6, 0xb98a58), B(1.0, 0.8, 0.9, ax + 1.2, 0.15, mz + 0.6, 0xc9a67a));
          add(
            B(2.6, 1.05, 0.8, mx - 1.6, 0, mz - 0.6, steel, 0.02),
            B(2.8, 0.06, 0.95, mx - 1.6, 1.05, mz - 0.6, toon(0x2a2f3a)),
            B(2.6, 0.04, 0.04, mx - 1.6, 0.45, mz - 1.02, yel),
          );
          sign(kit.world, "ikeTerm", mx + 1.6, 4.2, zF - 0.2, T2.ui["--acc"]);
          roomName(kit.world, "Cửa nhập hàng · lễ tân", mx, 4.6, mz);
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(mx, 0.6, mz), zoom: 1.5 });
          WK.zones.push({ name: "Sảnh", x0: ax, z0: az, x1: bx, z1: zF });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, mx - 2.4, mz + 1.2);
        },
      };
    },
  };
};
