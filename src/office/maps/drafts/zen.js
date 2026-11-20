// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";

// Draft G (docs/ui-sandbox/2026-11-17-office-layouts.html, "Sân vườn Nhật"), with live data: a Japanese timber house in
// the early morning, its wings round a courtyard garden. A project is a room in a wing, its floor of tatami one step up;
// a worktree is a bay of it, the bays parted by folding screens; agents sit at desks facing the garden, subagents at
// small desks in front of them. Paper shoji walls with timber lattice close the house at the back and the left, tiled
// eaves over them. The engawa, a timber veranda, runs along the back wing past every room (the walkway); the duty room
// with its wall of screens (the Monitor room) is the back left corner, the tea room the back right. In the courtyard:
// raked gravel, moss and rocks, a koi pond under a red arched bridge, cherry and maple trees, a stone lantern and
// stepping stones. In front: the red gate with the reception veranda, the tea veranda where background sessions sit,
// and a grove of bamboo. Rooms fill the back wing, then the left and right wings; the house grows with them.
export default (kit) => {
  const { G, M, WK, addAgent, anchors, envModel, glow, hemi, keep, kitProp, label, makeCourier, realMat, scene, spots, tex, toon } = kit;
  return {
    name: "Nhà vườn Nhật",
    env: ["chinese_screen_panels", "chinese_tea_table", "chinese_stool", "ceramic_pot", "wooden_lantern_01", "rock_moss_set_01", "fern_02"],
    layout({ T, plans, st, GAP }) {
      const SLOT = 3.6, // an agent's desk along the room, its subagents in front of it
        BAYG = 1.2, // between two bays: a folding screen
        RD = 8.6, // a room's depth, from the outer wall to the garden
        RG = 0.4, // between two rooms: a sliding wall
        FY = 0.15, // the floor, one step up
        H = 3.0,
        HUE = [0xc8442f, 0x3f6f8f, 0x4c9f6f, 0x7a4e8a, 0xd9822b, 0x2f4a7a];
      const rooms = plans.map((p, i) => {
        const wts = p.proj.worktrees.map((wt) => ({ wt, w: Math.max(1, wt.agents.length) * SLOT }));
        return {
          p,
          hue: HUE[i % HUE.length],
          wts,
          len: wts.reduce((a, g) => a + g.w, 0) + BAYG * (wts.length - 1) + 1.6,
          wing: ["back", "left", "right"][i % 3],
        };
      });
      const on = (wing) => rooms.filter((r) => r.wing === wing),
        len = (l) => l.reduce((a, r) => a + r.len, 0) + RG * Math.max(0, l.length - 1),
        MONW = st.SW + 1.2,
        TEAW = 7,
        PML = 6.8, // the PM's room: the front end of the right wing
        BD = Math.max(RD, st.SD + 1.6), // the back wing's depth
        COURT = 20, // the courtyard's least width
        W = Math.max(MONW + len(on("back")) + TEAW + 2 * RG, COURT + 2 * RD + 2),
        x0 = -W / 2,
        x1 = W / 2,
        Df = Math.max(len(on("left")), len(on("right")) + RG + PML, 14) + 6.5, // the wings, then the front strip
        zB = -0.6 - BD,
        zF = GAP + Df,
        D = zF - zB,
        zc = (zB + zF) / 2,
        zW0 = GAP + 0.6, // where the side wings begin
        cx0 = x0 + RD + 1, // the courtyard
        cx1 = x1 - RD - 1,
        cz0 = GAP + 1.0,
        cz1 = zF - 6.0;
      // where every room goes: its frame's origin and its turn (the bays run along local x, the room goes in along local z)
      {
        let x = x0 + MONW + RG + (W - MONW - TEAW - 2 * RG - len(on("back"))) / 2;
        for (const r of on("back")) (Object.assign(r, { ox: x, oz: zB, ry: 0, fw: r.len, fd: BD }), (x += r.len + RG));
        // left wing: facing the garden (+x); its bays run towards the front
        let z = zW0;
        for (const r of on("left")) (Object.assign(r, { ox: x0, oz: z + r.len, ry: Math.PI / 2, fw: r.len, fd: RD }), (z += r.len + RG));
        // right wing: facing the garden (-x)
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
      const wood = toon(0x8a5f3c),
        woodD = toon(0x5e4028),
        paper = glow(0xfbf7ee),
        red = toon(0xc8442f);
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
      const tatamiM = (w, d) =>
        keep(`zenTatami${Math.round(w)}x${Math.round(d)}`, () => {
          const t = tex(128, 128, (g) => {
            g.fillStyle = "#cfcb93";
            g.fillRect(0, 0, 128, 128);
            g.fillStyle = "#c4c087";
            for (let i = 0; i < 128; i += 4) g.fillRect(0, i, 128, 1);
            g.strokeStyle = "#56633a";
            g.lineWidth = 5;
            g.strokeRect(0, 0, 64, 128);
            g.strokeRect(64, 0, 64, 128);
          });
          t.wrapS = t.wrapT = THREE.RepeatWrapping;
          t.repeat.set(w / 1.8, d / 1.8); // a mat is 0.9 × 1.8 m
          return new THREE.MeshStandardMaterial({ map: t, roughness: 0.9 });
        });
      const gravelM = (w, d) =>
        keep(`zenGravel${Math.round(w)}x${Math.round(d)}`, () => {
          const t = tex(128, 128, (g) => {
            g.fillStyle = "#e6e1d4";
            g.fillRect(0, 0, 128, 128);
            g.strokeStyle = "#cfc9b9";
            g.lineWidth = 2;
            for (let i = 4; i < 128; i += 8) {
              g.beginPath();
              g.moveTo(0, i);
              g.bezierCurveTo(40, i - 4, 88, i + 4, 128, i);
              g.stroke();
            }
          });
          t.wrapS = t.wrapT = THREE.RepeatWrapping;
          t.repeat.set(w / 3, d / 3);
          return new THREE.MeshStandardMaterial({ map: t, roughness: 1 });
        });
      /** A shoji wall from (ax, az) to (bx, bz): timber below, lit paper and a lattice above, posts every 4.4 m. */
      const shoji = (ax, az, bx, bz, h = H) => {
        const alongX = az === bz,
          len = Math.abs(alongX ? bx - ax : bz - az),
          g = new THREE.Group();
        g.position.set((ax + bx) / 2, FY, (az + bz) / 2);
        g.rotation.y = alongX ? 0 : Math.PI / 2;
        add(g);
        g.add(B(len, 0.8, 0.16, 0, 0, 0, wood), B(len, h - 1.0, 0.05, 0, 0.8, 0, paper), B(len, 0.16, 0.2, 0, h - 0.2, 0, woodD));
        for (let k = 0; k <= Math.round(len / 1.1); k++) g.add(B(0.05, h - 1.0, 0.09, -len / 2 + (k * len) / Math.round(len / 1.1), 0.8, 0, wood));
        for (const y of [1.6, 2.3]) g.add(B(len, 0.05, 0.09, 0, y, 0, wood));
        for (let k = 0; k <= Math.round(len / 4.4); k++) g.add(B(0.22, h, 0.24, -len / 2 + (k * len) / Math.round(len / 4.4), 0, 0, woodD));
      };
      /** The tiled eaves over an outer wall, sloping out and down. */
      const eaves = (ax, az, bx, bz, out) => {
        const alongX = az === bz,
          len = Math.abs(alongX ? bx - ax : bz - az) + 2,
          tile = keep(
            "zenTile",
            () =>
              new THREE.MeshStandardMaterial({
                roughness: 0.7,
                map: tex(64, 64, (g) => {
                  g.fillStyle = "#4a5058";
                  g.fillRect(0, 0, 64, 64);
                  g.fillStyle = "#5a626c";
                  for (let i = 0; i < 64; i += 16) g.fillRect(i + 2, 0, 10, 64);
                }),
              }),
          ),
          m = M(
            G.box,
            tile,
            [(ax + bx) / 2 + (alongX ? 0 : out * 1.2), FY + H + 0.5, (az + bz) / 2 + (alongX ? out * 1.2 : 0)],
            [alongX ? len : 3.2, 0.25, alongX ? 3.2 : len],
          );
        if (alongX) m.rotation.x = out * 0.4;
        else m.rotation.z = -out * 0.4;
        add(m);
      };
      // ── the ground, the house's stone base, the walls, the eaves ──
      scene.background = new THREE.Color(0xffe4d0);
      scene.fog = new THREE.Fog(0xffecdc, 80, 160);
      hemi.color.setHex(0xfff4e6);
      hemi.groundColor.setHex(0xb8c9a0);
      add(M(G.box, toon(0xffffff, { map: kit.floorTex(["#8fae6b", "#9bb977", "grass"], [W / 3, D / 3]) }), [0, -0.05, zc], [W, 0.1, D]));
      (kit.world.userData.outdoor ??= []).push({ x0: cx0, z0: cz0, x1: cx1, z1: zF }); // the courtyard and the front: under the sky
      shoji(x0, zB, x1, zB);
      shoji(x0, zB, x0, zF - 6);
      eaves(x0, zB, x1, zB, -1);
      eaves(x0, zB, x0, zF - 6, -1);
      // the engawa along the back wing: the walkway; verandas round the courtyard
      add(M(G.box, realMat("floor", W, GAP + 1.2), [0, FY / 2, GAP / 2], [W, FY, GAP + 1.2]));
      add(M(G.box, realMat("floor", W, 4.4), [0, FY / 2, zF - 4.0], [W, FY, 1.6]));
      // the duty room (the Monitor room) in the back left corner: tatami, shoji towards the engawa
      add(M(G.box, tatamiM(MONW, BD), [x0 + MONW / 2, FY / 2, zB + BD / 2], [MONW, FY, BD]));
      shoji(x0 + MONW, zB, x0 + MONW, -0.6, H);
      // the tea room in the back right corner: a low table, cushions, a scroll in the alcove
      {
        const ax = x1 - TEAW,
          mx = x1 - TEAW / 2,
          mz = zB + BD / 2;
        add(M(G.box, tatamiM(TEAW, BD), [mx, FY / 2, mz], [TEAW, FY, BD]));
        shoji(ax, zB, ax, -0.6, H);
        if (!real("chinese_tea_table", { w: 1.6 }, mx, mz, 0, FY)) add(B(2.4, 0.34, 1.4, mx, FY, mz, wood, 0.02));
        for (const [dx, dz, c] of [
          [-1.6, 0, 0x7a4e8a],
          [1.6, 0, 0xc8442f],
          [0, 1.3, 0x3f6f8f],
          [0, -1.3, 0x4c9f6f],
        ])
          add(M(G.sph, toon(c), [mx + dx, FY + 0.06, mz + dz], [0.45, 0.1, 0.45]));
        add(B(0.9, 1.8, 0.03, x1 - 1.2, FY + 0.9, zB + 0.12, toon(0xf3ead2)), B(0.5, 1.2, 0.02, x1 - 1.2, FY + 1.2, zB + 0.15, toon(0x3a4048)));
        real("ceramic_pot", { h: 0.5 }, x1 - 0.6, zB + 0.6, 0, FY);
        sign("Phòng trà · họp", mx, 2.6, mz);
        WK.zones.push({ name: "Phòng trà", x0: ax, z0: zB, x1, z1: -0.6 });
      }
      // the PM's room: the front end of the right wing
      {
        const z0 = zW0 + len(on("right")) + (on("right").length ? RG : 0),
          ax = x1 - RD,
          az = z0,
          bz = z0 + PML,
          mx = x1 - RD / 2,
          mz = (az + bz) / 2,
          door = az + 1.2;
        add(M(G.box, tatamiM(RD, PML), [mx, FY / 2, mz], [RD, FY, PML]));
        shoji(ax, az, x1, az, 2.4);
        add(B(0.16, 0.8, bz - door - 0.7, ax, FY, (door + 0.7 + bz) / 2, wood), B(0.05, 1.4, bz - door - 0.7, ax, FY + 0.8, (door + 0.7 + bz) / 2, paper));
        add(B(1.4, 0.34, 0.8, mx + 1.4, FY, mz, wood, 0.02));
        real("chinese_screen_panels", { h: 1.6 }, x1 - 0.5, mz, -Math.PI / 2, FY);
        sign("Phòng PM", mx, 2.8, az);
        const g = new THREE.Group();
        g.position.set(mx, 0, mz);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3(ax + 0.9 - mx, 0, door - mz); // just inside, by the side open to the garden
        WK.zones.push({ name: "Phòng PM", x0: ax, z0: az, x1, z1: bz });
      }
      // ── the courtyard garden ──
      {
        const gw = cx1 - cx0,
          gd = cz1 - cz0,
          gx = (cx0 + cx1) / 2,
          gz = (cz0 + cz1) / 2;
        add(M(G.box, gravelM(gw, gd), [gx, 0.01, gz], [gw, 0.04, gd]));
        // moss mounds with rocks
        for (const [dx, dz, rr] of [
          [-0.3, -0.2, 1.9],
          [0.25, 0.3, 1.5],
          [-0.12, 0.35, 1.1],
        ]) {
          const x = gx + dx * gw,
            z = gz + dz * gd;
          add(M(G.sph, toon(0x7fa860), [x, 0.05, z], [rr, 0.22, rr * 0.8]));
          if (!real("rock_moss_set_01", { w: rr * 1.2 }, x, z, x)) add(M(G.sph, toon(0x7d7f84), [x - 0.2, 0.3, z], [rr * 0.42, rr * 0.5, rr * 0.36]));
        }
        // the koi pond and the red arched bridge over it
        const px = gx + gw * 0.18,
          pz = gz - gd * 0.1;
        add(M(G.cyl, toon(0xbdb6a8), [px, 0.03, pz], [3.0, 0.06, 2.4]), M(G.cyl, glow(0x86cfc8), [px, 0.06, pz], [2.7, 0.04, 2.1]));
        for (let k = 0; k < 3; k++) add(M(G.sph, glow(k % 2 ? 0xff8a4a : 0xffffff), [px - 1 + k * 0.9, 0.1, pz + (k - 1) * 0.6], [0.1, 0.04, 0.26]));
        for (let k = 0; k < 7; k++) {
          const u = k / 6 - 0.5,
            p = M(G.box, red, [px + u * 3, 0.3 + (0.25 - u * u) * 1.6, pz], [0.5, 0.1, 1.5]);
          p.rotation.z = -u * 0.9;
          add(p);
        }
        // cherry and maple
        const blossom = (x, z, k, cols) => {
          add(M(G.cyl, toon(0x4a3628), [x, 1.0 * k, z], [0.22 * k, 2.0 * k, 0.22 * k]));
          for (const [bx, by, bz, rr] of [
            [0, 3.2, 0, 1.3],
            [1.2, 2.8, 0.2, 1.0],
            [-1.2, 2.7, 0.3, 1.0],
            [0.2, 2.6, -1, 0.9],
            [0, 3.9, 0.3, 0.8],
          ])
            add(M(G.sph, toon(cols[((bx * 3 + bz * 5 + 9) % cols.length) | 0]), [x + bx * k, by * k, z + bz * k], [rr * k, rr * k, rr * k]));
        };
        blossom(gx - gw * 0.3, gz - gd * 0.15, 1.2, [0xffb7d0, 0xffc9dc, 0xff9fc2]);
        blossom(gx + gw * 0.32, gz + gd * 0.3, 0.9, [0xe8663a, 0xf08a3c, 0xd9482f]);
        // the stone lantern and stepping stones
        if (!real("wooden_lantern_01", { h: 1.6 }, gx - gw * 0.05, gz + gd * 0.25)) {
          const lx = gx - gw * 0.05,
            lz = gz + gd * 0.25,
            st2 = toon(0x8d8f94);
          add(
            B(0.7, 0.2, 0.7, lx, 0, lz, st2),
            M(G.cyl, st2, [lx, 0.65, lz], [0.16, 0.9, 0.16]),
            B(0.6, 0.5, 0.6, lx, 1.1, lz, st2),
            B(0.3, 0.3, 0.62, lx, 1.2, lz, glow(0xffd9a0)),
          );
        }
        for (let k = 0; k < 7; k++) add(M(G.cyl, toon(0x9a9c9f), [gx - gw * 0.4 + k * gw * 0.12, 0.05, gz + gd * (0.4 - (k % 2) * 0.08)], [0.42, 0.06, 0.42]));
        // a garden this size gets more of everything: moss islands with rocks, small trees, shrubs along the verandas
        let sd = 61;
        const rnd = () => (sd = (sd * 1664525 + 1013904223) >>> 0) / 4294967296,
          n = Math.floor((gw * gd) / 70);
        for (let k = 0; k < n; k++) {
          const x = cx0 + 1.5 + rnd() * (gw - 3),
            z = cz0 + 1.5 + rnd() * (gd - 3);
          if (Math.hypot(x - px, z - pz) < 4) continue;
          const kind = k % 3;
          if (kind === 0) {
            add(M(G.sph, toon(0x7fa860), [x, 0.04, z], [1.2 + rnd(), 0.18, 1.0 + rnd() * 0.6]));
            if (!real("rock_moss_set_01", { w: 1.2 }, x, z, x)) add(M(G.sph, toon(0x7d7f84), [x, 0.25, z], [0.5, 0.45, 0.4]));
          } else if (kind === 1) blossom(x, z, 0.6 + rnd() * 0.3, rnd() < 0.5 ? [0xffb7d0, 0xffc9dc, 0xff9fc2] : [0x4c9f6f, 0x5fb57a, 0x3f7a48]);
          else real("fern_02", { h: 0.8 }, x, z, x);
        }
        // a path of stepping stones from the gate to the engawa
        for (let z = cz1 - 0.8; z > cz0 + 0.4; z -= 1.1) add(M(G.cyl, toon(0x9a9c9f), [gx + Math.sin(z * 0.6) * 0.8, 0.05, z], [0.42, 0.06, 0.42]));
        sign("Sân vườn", gx, 1.8, gz);
        WK.zones.push({ name: "Sân vườn", x0: cx0, z0: cz0, x1: cx1, z1: cz1 });
      }
      const tea = { x: x0 + 1.2 + 4.5, z: zF - 2.8, w: 9, d: 4.4 };
      return {
        lobbyX: (x0 + x1) / 2 - 4,
        stationX: x0 + 0.6,
        stationZ: zB + 0.4 + st.SD / 2,
        room: () => null,
        yardX: tea.x,
        yardZ: tea.z,
        yardW: tea.w,
        yardD: tea.d,
        yardName: "Hiên trà",
        open: true,
        ceiling: undefined,
        pmFace: Math.PI / 2, // out of the PM's room onto the veranda, towards the garden
        stationFloor: (w, d) => tatamiM(w, d),
        rooms() {
          let look = 0;
          const cat = kitProp(T, "pet");
          cat.position.set((x0 + x1) / 2 + 3, 0, GAP / 2 + 0.2);
          add(cat);
          for (const r of rooms) {
            const pg = new THREE.Group();
            pg.position.set(r.ox, 0, r.oz);
            pg.rotation.y = r.ry;
            add(pg);
            const hx = "#" + new THREE.Color(r.hue).lerp(new THREE.Color(0xffffff), 0.35).getHexString();
            const fl = M(G.box, tatamiM(r.fw, r.fd), [r.fw / 2, FY / 2, r.fd / 2], [r.fw, FY, r.fd]);
            fl.userData.walk = true;
            pg.add(fl, B(r.fw, 0.06, 0.12, r.fw / 2, FY, r.fd - 0.06, glow(r.hue))); // the sill on the garden side, in the team's colour
            // the sliding walls between rooms, low enough to see over
            for (const lx of [0, r.fw]) {
              pg.add(B(0.12, 0.8, r.fd - 1.6, lx, FY, (r.fd - 1.6) / 2, wood), B(0.05, 1.2, r.fd - 1.6, lx, FY + 0.8, (r.fd - 1.6) / 2, paper));
            }
            const [c0x, c0z] = toWorld(r, 0, 0),
              [c1x, c1z] = toWorld(r, r.fw, r.fd);
            const zx0 = Math.min(c0x, c1x),
              zx1 = Math.max(c0x, c1x),
              zz0 = Math.min(c0z, c1z),
              zz1 = Math.max(c0z, c1z),
              [mx, mz] = toWorld(r, r.fw / 2, r.fd - 1.2);
            roomName(r.p.proj.name, (zx0 + zx1) / 2, 3.6, (zz0 + zz1) / 2, hx);
            kit.roomCenters.push({ name: r.p.proj.name, pos: new THREE.Vector3(mx, 0.6, mz), zoom: Math.min(1.5, 30 / Math.max(r.fw, r.fd)) });
            WK.zones.push({ name: r.p.proj.name, x0: zx0, z0: zz0, x1: zx1, z1: zz1 });
            let gx = 0.8;
            r.wts.forEach((g, j) => {
              const { wt } = g,
                C2 = new THREE.Group();
              C2.position.set(gx + SLOT / 2, FY, 2.4); // by the outer wall, facing the garden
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
                l.position.set(gx + 0.2, FY + 1.6 - pi * 0.5, 2.4);
                pg.add(l);
              });
              gx += g.w;
              // a folding screen between two bays
              if (j < r.wts.length - 1)
                for (let k = 0; k < 4; k++) {
                  const s = B(0.06, 1.7, 1.1, gx + BAYG / 2 + (k % 2) * 0.25, FY, 0.8 + k * 1.05, k % 2 ? 0xe9d9a8 : 0xd9c48f);
                  s.rotation.y = k % 2 ? 0.4 : -0.4;
                  pg.add(s);
                }
              gx += BAYG;
            });
            spots.set(r.p.proj.name, {
              coffee: new THREE.Vector3(tea.x + 1.5, 0, tea.z),
              cat: cat.position.clone().add(new THREE.Vector3(0, 0, 0.6)),
              catObj: cat,
              sofa: [new THREE.Vector3(tea.x - 1.6, 0, tea.z), new THREE.Vector3(tea.x - 0.2, 0, tea.z)],
            });
          }
          // a grove of bamboo in the front right corner
          for (let k = 0; k < 30; k++) {
            const x = x1 - 0.6 - ((k * 37) % 70) / 10,
              z = zF - 0.6 - ((k * 53) % 40) / 10,
              h = 3.5 + ((k * 13) % 30) / 10;
            add(M(G.cyl, toon(0x7fae4f), [x, h / 2, z], [0.07, h, 0.07]), M(G.sph, toon(0x8fbf5a), [x, h, z], [0.6, 0.3, 0.6]));
          }
          WK.zones.push({ name: "Hiên", x0, z0: 0, x1, z1: GAP });
        },
        // the tea veranda at the front left: a low table, cushions; background sessions take tea
        yard(T2, R, LWd, LDp) {
          const px = R.position.x,
            pz = R.position.z;
          add(M(G.box, realMat("floor", LWd, LDp), [px, FY / 2, pz], [LWd, FY, LDp]));
          if (!real("chinese_tea_table", { w: 1.4 }, px, pz, 0, FY)) add(B(1.5, 0.3, 1.5, px, FY, pz, wood, 0.02));
          for (const dx of [-2, 2]) add(M(G.sph, toon(0x7a4e8a), [px + dx, FY + 0.06, pz], [0.5, 0.1, 0.5]));
          real("chinese_stool", { h: 0.45 }, px + 3.4, pz - 1, 0, FY);
          const l = label("Hiên trà · chạy nền", {
            kind: "sign",
            size: 0.3,
            color: T2.ui["--text"],
            plate: T2.ui["--card"] + "ee",
            edge: T2.ui["--gold"] + "88",
          });
          l.position.set(0, 2.6, 0);
          R.add(l);
          kit.yard.forEach((a) => (a.room = "yard"));
          kit.yard.forEach((a, i) => addAgent(T2, a, R, -2.0 + (i % 3) * 2.0, 0.8, true, 40 + i));
        },
        // the red gate at the front, the reception veranda inside it
        lobby(T2) {
          const gx = (cx0 + cx1) / 2,
            gz = zF - 0.4;
          for (const s of [-1, 1]) add(M(G.cyl, red, [gx + s * 2.6, 2.3, gz], [0.26, 4.6, 0.26]));
          add(B(7.4, 0.36, 0.5, gx, 4.3, gz, red), B(6.2, 0.26, 0.4, gx, 3.6, gz, red), B(8, 0.2, 0.7, gx, 4.66, gz, 0x3a4048));
          add(B(2.6, 1.0, 0.8, gx - 4.6, FY, gz - 2.0, toon(0xc2925f), 0.02), B(2.8, 0.06, 0.95, gx - 4.6, FY + 1.0, gz - 2.0, 0xfbf7ee));
          real("wooden_lantern_01", { h: 1.3 }, gx + 3.6, gz - 0.6);
          roomName("Cổng · hiên đón", gx, 3.4, gz - 2);
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(gx, 0.6, gz - 2.2), zoom: 1.5 });
          WK.zones.push({ name: "Sảnh", x0: gx - 6, z0: cz1, x1: gx + 6, z1: zF });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, gx - 2.0, gz - 2.0);
        },
      };
    },
  };
};
