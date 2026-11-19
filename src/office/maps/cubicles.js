// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";

// Draft IT5 (docs/ui-sandbox/2026-11-17-office-layouts.html, "Mê cung cubicle"), with live data: an IT floor of the
// 1990s. A project is a block of cubicles edged in its team's colour; a worktree is one row of cells in the block, an
// agent one cell with its beige CRT, its subagents in the cell beside and in the walkway behind. Grey fabric partitions
// 1.25 m high close each cell on three sides; it is open on the walkway. The IT helpdesk, a glass corner office with
// vertical blinds, is the Monitor room at the back left; the lifts and reception, the lobby, are at the back right.
// The break room with the vending machine and the water cooler is at the front right, behind a low partition, where
// background sessions stand; the PM's office is at the front left. Filing cabinets line the left wall, the copier
// stands by the aisle, ficus trees in the corners, a low ceiling of fluorescent panels. Blocks sit in two rows, behind
// and in front of the aisle; the floor grows to hold them.
export default (kit) => {
  const { G, M, WK, addAgent, anchors, envModel, glow, hemi, keep, kitProp, label, makeCourier, realMat, scene, spots, tex, toon } = kit;
  return {
    name: "Mê cung cubicle",
    env: ["potted_plant_02", "drawer_cabinet", "wall_clock", "steel_frame_shelves_02"],
    layout({ T, plans, st, GAP }) {
      const CELL = 3.6, // an agent's cell: its desk and a seat beside it for a subagent
        PITCH = 6.4, // from one row of cells to the next: the cell, the subagents behind it, the walkway
        SIT = 3.3, // from a block's walkway edge to its first row of sitters
        GAPH = 2.2, // between two blocks
        H = 2.7, // a 1990s drop ceiling
        PH = 1.25, // partitions
        HUE = [0x7c7cf5, 0x2bb7a3, 0xf59e42, 0xe5669a, 0x4f8cff, 0xb8c24a];
      // a block in its own frame: rows of cells along x from 0, the first row's sitters at z = SIT, each row further in +z
      const blocks = plans.map((p, i) => {
        const wts = p.proj.worktrees,
          w = Math.max(...wts.map((wt) => Math.max(1, wt.agents.length))) * CELL + 0.2;
        return { p, hue: HUE[i % HUE.length], wts, w, fw: w + 0.8, fd: wts.length * PITCH - 1.4, row: i % 2 ? "front" : "back" };
      });
      const back = blocks.filter((b) => b.row === "back"),
        front = blocks.filter((b) => b.row === "front"),
        rowW = (l) => l.reduce((a, b) => a + b.fw, 0) + GAPH * Math.max(0, l.length - 1),
        deep = (l) => Math.max(0, ...l.map((b) => b.fd)),
        HDW = st.SW + 1.2, // the helpdesk at the back left
        LOBW = 11, // the lobby at the back right
        PMW = 6.6, // the PM's office at the front left
        BRW = 9.4, // the break room at the front right
        W = Math.max(HDW + rowW(back) + LOBW + 3, PMW + rowW(front) + BRW + 5, 30),
        x0 = -W / 2,
        x1 = W / 2,
        Db = Math.max(st.SD + 3.0, deep(back) + 2.6, 8.4),
        Df = Math.max(deep(front) + 2.2, 8.4),
        zB = -Db,
        zF = GAP + Df,
        D = zF - zB,
        zc = (zB + zF) / 2;
      {
        let x = x0 + HDW + 1.2 + (W - HDW - LOBW - 2.4 - rowW(back)) / 2;
        for (const b of back) (Object.assign(b, { ox: x, oz: -1.2 - b.fd }), (x += b.fw + GAPH));
        x = x0 + PMW + 1.6 + (W - PMW - BRW - 3.2 - rowW(front)) / 2;
        for (const b of front) (Object.assign(b, { ox: x, oz: GAP + 1.0 }), (x += b.fw + GAPH));
      }
      // ── helpers ──
      const add = (...m) => kit.world.add(...m);
      const mt = (c) => (typeof c === "number" ? toon(c) : c);
      const B = (w, h, d, x, y, z, c, ink = 0) => M(G.box, mt(c), [x, y + h / 2, z], [w, h, d], [0, 0, 0], ink);
      const steel = toon(0x3a3d46),
        part = toon(0xb9b4a6),
        beige = toon(0xd9d2bf),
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
      /** A ficus in a terracotta pot. */
      const ficus = (x, z) => {
        if (real("potted_plant_02", { h: 1.6 }, x, z, x)) return;
        add(M(G.cyl, toon(0x8a5f3c), [x, 0.3, z], [0.35, 0.6, 0.35]), M(G.sph, toon(0x3f9b5a), [x, 1.3, z], [0.6, 0.8, 0.6]));
      };
      /** A partition with its cap in `cap`, from (ax, az) to (bx, bz). */
      const panel = (p, ax, az, bx, bz, cap, h = PH) => {
        const alongX = az === bz,
          len = Math.hypot(bx - ax, bz - az),
          mx = (ax + bx) / 2,
          mz = (az + bz) / 2;
        p.add(B(alongX ? len : 0.06, h, alongX ? 0.06 : len, mx, 0, mz, part));
        p.add(B(alongX ? len : 0.1, 0.05, alongX ? 0.1 : len, mx, h, mz, cap));
      };
      /** Glass from (ax, az) to (bx, bz), a door gap at `at`. */
      const glass = (ax, az, bx, bz, at = null) => {
        const alongX = az === bz,
          a0 = alongX ? ax : az,
          a1 = alongX ? bx : bz,
          seg = (s0, s1) => {
            if (s1 - s0 < 0.05) return;
            const m = (s0 + s1) / 2;
            add(B(alongX ? s1 - s0 : 0.05, H - 0.2, alongX ? 0.05 : s1 - s0, alongX ? m : ax, 0, alongX ? az : m, gl));
            add(B(alongX ? s1 - s0 : 0.08, 0.08, alongX ? 0.08 : s1 - s0, alongX ? m : ax, H - 0.2, alongX ? az : m, steel));
          };
        if (at === null) seg(a0, a1);
        else (seg(a0, at - 0.7), seg(at + 0.7, a1));
      };
      // ── the mood and the shell: blue-grey carpet tiles, beige plaster, a low ceiling of fluorescent panels ──
      scene.background = new THREE.Color(0x2a2824);
      scene.fog = new THREE.Fog(0x2a2824, 70, 140);
      hemi.color.setHex(0xfffbe8);
      hemi.groundColor.setHex(0xc9c2b0);
      add(M(G.box, realMat("carpet", W, D), [0, -0.05, zc], [W, 0.1, D]), B(W + 0.6, 0.15, D + 0.6, 0, -0.25, zc, 0x8d8a84));
      add(B(W + 0.4, H, 0.3, 0, 0, zB - 0.15, wallM(W)), B(0.3, H, D + 0.3, x0 - 0.15, 0, zc, wallM(D)));
      add(M(G.plane, wallM(D), [x1, H / 2, zc], [D, H, 1], [0, -Math.PI / 2, 0]), M(G.plane, wallM(W), [0, H / 2, zF], [W, H, 1], [0, Math.PI, 0]));
      add(M(G.plane, realMat("ceiling", W, D), [0, H, zc], [W, D, 1], [Math.PI / 2, 0, 0]));
      const tube = glow(0xf6f8ff);
      for (let x = x0 + 3; x < x1 - 2; x += 4.8)
        for (let z = zB + 2.4; z < zF - 1; z += 3.6) add(M(G.plane, tube, [x, H - 0.02, z], [1.2, 0.6, 1], [Math.PI / 2, 0, 0]));
      // windows along the middle of the back wall, between the helpdesk and the lifts
      const winM = keep(
        "cubeWin",
        () =>
          new THREE.MeshBasicMaterial({
            userData: { amb: "window" },
            map: tex(8, 64, (g) => {
              const gr = g.createLinearGradient(0, 0, 0, 64);
              gr.addColorStop(0, "#bcd6ee");
              gr.addColorStop(1, "#eef5fa");
              g.fillStyle = gr;
              g.fillRect(0, 0, 8, 64);
            }),
          }),
      );
      for (let x = x0 + HDW + 1.5; x < x1 - LOBW - 2.5; x += 3.2)
        add(B(2.4, 1.3, 0.05, x + 1.2, 0.95, zB + 0.03, winM), B(2.6, 0.06, 0.18, x + 1.2, 0.9, zB + 0.1, 0xe8e0cc));
      // ── the IT helpdesk at the back left: glass with vertical blinds on its front, a rack, CRT desks (buildStation) ──
      {
        const ax = x0 + 0.4,
          bx = ax + HDW,
          bz = zB + st.SD + 1.9, // a walkway between the desks and the glass
          door = (ax + bx) / 2;
        glass(ax, bz, bx, bz, door);
        glass(bx, zB, bx, bz);
        for (let x = ax + 0.3; x < bx - 0.2; x += 0.45)
          if (Math.abs(x - door) > 0.8) {
            const s = B(0.32, 2.2, 0.02, x, 0.2, bz - 0.08, 0xf1ece4);
            s.rotation.y = 0.5;
            add(s);
          }
        add(B(0.8, 2.0, 0.9, bx - 0.6, 0, zB + 0.7, 0x1a1c22), B(0.02, 1.6, 0.6, bx - 1.01, 0.2, zB + 0.7, glow(0x5ad1ff)));
      }
      // ── filing cabinets down the left wall, a notice board above them ──
      {
        const z0 = zB + st.SD + 2.6;
        for (let k = 0; k < 5 && z0 + k * 1.05 < -0.6; k++) {
          add(B(0.9, 1.6, 1.0, x0 + 0.5, 0, z0 + k * 1.05, 0x9aa3ad, 0.02));
          for (let r = 0; r < 3; r++) add(B(0.02, 0.06, 0.4, x0 + 0.96, 0.5 + r * 0.5, z0 + k * 1.05, 0x2b2b33));
        }
        add(B(0.05, 1.0, 2.4, x0 + 0.03, 1.7, GAP / 2, 0xc9a67a));
        for (let k = 0; k < 6; k++)
          add(B(0.02, 0.22, 0.22, x0 + 0.06, 1.95 - (k % 2) * 0.4, GAP / 2 - 0.9 + Math.floor(k / 2) * 0.8, [0xffd34f, 0xff9ab0, 0x9be7c4, 0xf7f7f4][k % 4]));
      }
      // ── the PM's office at the front left, glass on the aisle ──
      {
        const ax = x0 + 0.4,
          bx = ax + PMW,
          az = GAP + 0.8,
          bz = Math.min(zF - 0.6, GAP + 6.8),
          mx = (ax + bx) / 2,
          mz = (az + bz) / 2,
          door = bx - 1.2;
        add(B(bx - ax, 0.012, bz - az, mx, 0, mz, 0x6f6a60));
        glass(ax, az, bx, az, door);
        glass(bx, az, bx, bz);
        add(B(1.8, 0.75, 0.9, mx, 0, bz - 1.2, toon(0x8a5f3c), 0.02));
        real("drawer_cabinet", { h: 1.1 }, ax + 0.5, bz - 0.6, Math.PI / 2);
        sign(kit.world, "Phòng PM", mx, 2.5, az);
        const g = new THREE.Group();
        g.position.set(mx, 0, mz);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3(door - mx, 0, az + 1.1 - mz);
        WK.zones.push({ name: "Phòng PM", x0: ax, z0: az, x1: bx, z1: bz });
      }
      // ── the copier by the aisle ──
      {
        const cx = x1 - BRW - 2.2,
          cz = GAP + 1.0;
        add(B(1.8, 1.3, 1.1, cx, 0, cz, beige, 0.02), B(1.8, 0.1, 1.1, cx, 1.3, cz, part), B(0.8, 0.06, 0.6, cx + 1.2, 0.9, cz, 0xf7f7fa));
      }
      for (const [x, z] of [
        [x0 + HDW + 1.0, zB + 0.8],
        [x1 - LOBW - 0.6, zB + 0.8],
        [x1 - 0.8, -0.8],
        [x0 + PMW + 1.0, zF - 0.8],
      ])
        ficus(x, z);
      const brk = { x: x1 - 0.4 - BRW / 2, z: GAP + 0.8 + (Df - 1.2) / 2, w: BRW, d: Df - 1.2 };
      return {
        lobbyX: x1 - LOBW,
        stationX: x0 + 0.8,
        stationZ: zB + 0.4 + st.SD / 2,
        room: () => null,
        yardX: brk.x,
        yardZ: brk.z,
        yardW: brk.w,
        yardD: brk.d,
        yardName: "Phòng nghỉ",
        open: true,
        ceiling: H,
        pmFace: Math.PI,
        desk: "crt", // a beige CRT on every desk (realDesk in scene.js)
        // the blocks of cubicles: cells of grey partitions capped in the team's colour, open on the walkway
        rooms() {
          let look = 0;
          const cat = kitProp(T, "pet");
          cat.position.set(x0 + PMW + 2.0, 0, GAP / 2 + 0.2);
          add(cat);
          for (const b of blocks) {
            const pg = new THREE.Group();
            pg.position.set(b.ox, 0, b.oz);
            add(pg);
            const cap = toon(b.hue),
              hx = "#" + new THREE.Color(b.hue).lerp(new THREE.Color(0xffffff), 0.35).getHexString();
            pg.add(B(b.fw, 0.012, b.fd, b.fw / 2, 0, b.fd / 2, new THREE.Color(b.hue).lerp(new THREE.Color(0x7f8a96), 0.82).getHex()));
            roomName(pg, b.p.proj.name, -0.2, 2.6, b.fd / 2, hx);
            kit.roomCenters.push({
              name: b.p.proj.name,
              pos: new THREE.Vector3(b.ox + b.fw / 2, 0.6, b.oz + b.fd / 2),
              zoom: Math.min(1.5, 30 / Math.max(b.fw, b.fd)),
            });
            WK.zones.push({ name: b.p.proj.name, x0: b.ox, z0: b.oz, x1: b.ox + b.fw, z1: b.oz + b.fd });
            b.wts.forEach((wt, r) => {
              const sz = SIT + r * PITCH, // the row's sitters
                n = Math.max(1, wt.agents.length),
                cx0 = 0.5; // the row's first cell
              // the back partition across the row, the side partitions between cells, capped in the team's colour
              panel(pg, cx0, sz + 1.55, cx0 + n * CELL, sz + 1.55, cap);
              for (let k = 0; k <= n; k++) panel(pg, cx0 + k * CELL, sz - 1.4, cx0 + k * CELL, sz + 1.55, cap);
              const C2 = new THREE.Group();
              C2.position.set(cx0 + 1.1, 0, sz);
              pg.add(C2);
              C2.userData.wt = wt.name;
              anchors.set(wt.name, C2);
              wt.agents.forEach((a) => ((a.branch = wt.branch), (a.room = b.p.proj.name)));
              wt.agents.forEach((a, k) => {
                // one in the cell beside the desk, more in lines in the walkway behind the cell
                a.helperAt = (j) => (j === 0 ? [1.35, 0] : [((j - 1) % 3) * 1.1 - 0.6, -1.5 - 1.25 * Math.floor((j - 1) / 3)]);
                addAgent(T, a, C2, k * CELL, 0, false, look + k * 5);
              });
              look += 4;
              sign(pg, `${wt.name}  ·  ${wt.branch}`, cx0 + (n * CELL) / 2, 1.7, sz + 1.6);
              wt.ports.forEach(([port, cmd], pi) => {
                const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                l.position.set(0.1, 1.5 - pi * 0.5, sz);
                pg.add(l);
              });
            });
            spots.set(b.p.proj.name, {
              coffee: new THREE.Vector3(x1 - 1.2, 0, brk.z - 1.0),
              cat: cat.position.clone().add(new THREE.Vector3(0, 0, 0.6)),
              catObj: cat,
              sofa: [new THREE.Vector3(brk.x - 1.0, 0, brk.z + 0.6), new THREE.Vector3(brk.x + 0.6, 0, brk.z + 0.6)],
            });
          }
          WK.zones.push({ name: "Lối đi", x0, z0: 0, x1, z1: GAP });
        },
        // the break room at the front right: a low partition, the vending machine, the water cooler, a round table
        yard(T2, R, LWd, LDp) {
          const px = R.position.x,
            pz = R.position.z;
          add(B(LWd, 0.012, LDp, px, 0, pz, 0x8f8a7a));
          panel(kit.world, px - LWd / 2, pz - LDp / 2 + 1.6, px - LWd / 2, pz + LDp / 2, toon(0x9aa3ad));
          const vend = keep(
            "cubeVend",
            () =>
              new THREE.MeshBasicMaterial({
                map: tex(64, 128, (g) => {
                  g.fillStyle = "#101626";
                  g.fillRect(0, 0, 64, 128);
                  for (let r = 0; r < 6; r++)
                    for (let c = 0; c < 4; c++) {
                      g.fillStyle = ["#ef4444", "#3ecf8e", "#f5a524", "#5ad1ff", "#ff8fe0"][(r + c * 2) % 5];
                      g.fillRect(6 + c * 14, 8 + r * 18, 10, 13);
                    }
                }),
              }),
          );
          add(B(1.2, 1.9, 0.9, x1 - 0.55, 0, pz - 0.8, 0x2a3142, 0.02), M(G.plane, vend, [x1 - 1.16, 1.0, pz - 0.8], [0.7, 1.5, 1], [0, -Math.PI / 2, 0]));
          add(
            B(0.5, 1.0, 0.5, px - LWd / 2 + 1.0, 0, pz - LDp / 2 + 2.4, 0xeef1f3),
            M(G.cyl, glow(0x9fd4ef, { transparent: true, opacity: 0.6 }), [px - LWd / 2 + 1.0, 1.25, pz - LDp / 2 + 2.4], [0.2, 0.5, 0.2]),
          );
          add(M(G.cyl, toon(0xdcc7a3), [px + 0.6, 0.74, pz + 0.8], [0.7, 0.05, 0.7]), M(G.cyl, steel, [px + 0.6, 0.37, pz + 0.8], [0.06, 0.74, 0.06]));
          real("wall_clock", { w: 0.45 }, px, pz + LDp / 2 - 0.05, Math.PI, 2.0);
          const l = label("Phòng nghỉ · chạy nền", {
            kind: "sign",
            size: 0.3,
            color: T2.ui["--text"],
            plate: T2.ui["--card"] + "ee",
            edge: T2.ui["--gold"] + "88",
          });
          l.position.set(0, 2.4, 0);
          R.add(l);
          kit.yard.forEach((a) => (a.room = "yard"));
          kit.yard.forEach((a, i) => addAgent(T2, a, R, -2.2 + (i % 3) * 1.5, -0.6 + Math.floor(i / 3) * 1.3, true, 40 + i));
        },
        // the lifts and reception at the back right
        lobby(T2) {
          const ax = x1 - LOBW,
            mx = (ax + x1) / 2,
            lz1 = Math.min(-1.0, zB + 7.2),
            lz = (zB + lz1) / 2;
          add(B(LOBW - 0.4, 0.012, lz1 - zB - 0.4, mx, 0, lz, 0xcfc6b2));
          for (const s of [-1, 1]) {
            add(B(2.4, 2.4, 0.1, mx + 1.4 + s * 1.7, 0, zB + 0.05, 0x8d95a6));
            for (const t of [-1, 1]) add(B(1.0, 2.3, 0.05, mx + 1.4 + s * 1.7 + t * 0.55, 0, zB + 0.12, 0xcfd6dc));
            add(B(0.4, 0.14, 0.05, mx + 1.4 + s * 1.7, 2.45, zB + 0.12, glow(0xf5a524)));
          }
          const logo = new THREE.Mesh(
            G.plane,
            new THREE.MeshBasicMaterial({
              map: tex(512, 160, (g, w, h) => {
                g.fillStyle = T2.ui["--card"];
                g.fillRect(0, 0, w, h);
                g.fillStyle = T2.ui["--acc"];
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
          logo.scale.set(2.6, 0.8, 1);
          logo.position.set(ax + 2.0, 1.6, zB + 0.04);
          add(logo);
          add(B(3.0, 1.05, 0.8, mx + 1.0, 0, lz + 1.2, toon(0xb9824f), 0.02), B(3.2, 0.06, 0.95, mx + 1.0, 1.05, lz + 1.2, 0xe8e0cc));
          add(B(3.0, 0.04, 0.04, mx + 1.0, 0.45, lz + 1.62, toon(new THREE.Color(T2.ui["--acc"]).getHex())));
          roomName(kit.world, "Thang máy · lễ tân", mx, 2.5, lz);
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(mx, 0.6, lz + 2.4), zoom: 1.5 });
          WK.zones.push({ name: "Sảnh", x0: ax, z0: zB, x1, z1: lz1 });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, mx - 2.4, lz + 2.0);
        },
      };
    },
  };
};
