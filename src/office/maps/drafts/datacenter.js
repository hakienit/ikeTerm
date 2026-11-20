// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";

// Draft IT3 (docs/ui-sandbox/2026-11-17-office-layouts.html, "Phòng máy chủ"), with live data: a data centre hall on a
// raised floor. A project keeps a row of racks, a strip of its colour along their tops, a yellow cable tray above and the
// cold aisle lit in front; its agents work at desks facing their racks, each worktree in a cage of wire mesh, subagents
// beside and behind them. The cooling units stand along the left wall, the chilled and return pipes run along the back
// wall, the gas tanks of the fire system stand in the back right corner. Beyond the walkway: the glass control room (the
// Monitor room) at the front left, the PM's office, the security gate with turnstiles (the lobby), and the loading bay
// with pallets and boxes where background sessions unbox. More projects add rows of racks.
export default (kit) => {
  const { G, M, WK, addAgent, anchors, envModel, glow, hemi, keep, kitProp, label, makeCourier, realMat, scene, spots, tex, toon } = kit;
  return {
    name: "Phòng máy chủ",
    env: ["cardboard_box_01", "hand_truck", "korean_fire_extinguisher_01", "drawer_cabinet"],
    layout({ T, plans, st, GAP }) {
      const STEP = 2.35,
        SUB = 1.5,
        SLOT = STEP + SUB,
        WTG = 0.8, // between two cages: the mesh
        SEGG = 1.8, // between two projects in a band: a cross aisle
        BD = 8.4, // a band: the racks, the cold aisle, the desks, the subagents behind, the hot aisle (1.2 m)
        SIT = 3.6, // from a band's back to its sitters
        H = 4.0,
        CRAC = 2.6, // the cooling units along the left wall
        HUE = [0x7c7cf5, 0x2bb7a3, 0xf59e42, 0xe5669a, 0x4f8cff, 0xb8c24a];
      const segs = plans.map((p, i) => {
        const wts = p.proj.worktrees.map((wt) => ({ wt, w: Math.max(1, wt.agents.length) * SLOT }));
        return { p, hue: HUE[i % HUE.length], wts, w: wts.reduce((a, g) => a + g.w, 0) + WTG * (wts.length - 1) + 1.2 };
      });
      const MONW = st.SW + 1.0,
        PMW = 6.6,
        LOBW = 10,
        BAYW = 10,
        frontW = MONW + PMW + LOBW + BAYW + 3,
        RW = Math.max(24, ...segs.map((s) => s.w)),
        bands = [];
      for (const s of segs) {
        let b = bands.find((b) => b.used + (b.list.length ? SEGG : 0) + s.w <= RW);
        if (!b) bands.push((b = { used: 0, list: [] }));
        b.used += (b.list.length ? SEGG : 0) + s.w;
        b.list.push(s);
      }
      if (!bands.length) bands.push({ used: 0, list: [] });
      const W = Math.max(CRAC + 1.0 + RW + 2.0, frontW),
        x0 = -W / 2,
        x1 = W / 2,
        rx0 = x0 + CRAC + 1.0, // the rows' left end
        rxc = rx0 + (W - CRAC - 1.0 - 2.0) / 2,
        Db = bands.length * BD + 1.0 + 1.2,
        Df = Math.max(st.SD + 1.6, 8.6),
        zB = -Db,
        zF = GAP + Df,
        D = zF - zB,
        zc = (zB + zF) / 2;
      bands.forEach((b, k) => {
        b.z0 = zB + 1.2 + (bands.length - 1 - k) * BD; // the first band is next to the walkway
        let x = rxc - b.used / 2;
        for (const s of b.list) ((s.x = x), (s.band = b), (x += s.w + SEGG));
      });
      // ── helpers ──
      const add = (...m) => kit.world.add(...m);
      const mt = (c) => (typeof c === "number" ? toon(c) : c);
      const B = (w, h, d, x, y, z, c, ink = 0) => M(G.box, mt(c), [x, y + h / 2, z], [w, h, d], [0, 0, 0], ink);
      const steel = toon(0x2b2f3c),
        gl = glow(0xcfe6ff, { transparent: true, opacity: 0.2, depthWrite: false, side: THREE.DoubleSide }),
        wallM = (len) => realMat("plaster", len, H);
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
      const glass = (ax, az, bx, bz, h, at = null) => {
        const alongX = az === bz,
          a0 = alongX ? ax : az,
          a1 = alongX ? bx : bz,
          seg = (s0, s1) => {
            if (s1 - s0 < 0.05) return;
            const m = (s0 + s1) / 2;
            add(B(alongX ? s1 - s0 : 0.05, h, alongX ? 0.05 : s1 - s0, alongX ? m : ax, 0, alongX ? az : m, gl));
            add(B(alongX ? s1 - s0 : 0.08, 0.08, alongX ? 0.08 : s1 - s0, alongX ? m : ax, h, alongX ? az : m, steel));
          };
        if (at === null) seg(a0, a1);
        else (seg(a0, at - 0.7), seg(at + 0.7, a1));
      };
      const rackM = keep(
        "dcRack",
        () =>
          new THREE.MeshBasicMaterial({
            map: tex(64, 256, (g) => {
              g.fillStyle = "#0c0e13";
              g.fillRect(0, 0, 64, 256);
              for (let r = 0; r < 20; r++) {
                g.fillStyle = "#23262e";
                g.fillRect(4, 4 + r * 12.5, 56, 9);
                for (let c = 0; c < 4; c++) {
                  g.fillStyle = ["#0c0e13", "#f5a524", "#5ad1ff", "#3ecf8e", "#3ecf8e"][(r * 5 + c * 3) % 5];
                  g.fillRect(8 + c * 5, 7 + r * 12.5, 3, 3);
                }
                g.fillStyle = "#3a3f4c";
                g.fillRect(34, 7 + r * 12.5, 22, 3);
              }
            }),
          }),
      );
      const meshM = keep(
        "dcMesh",
        () =>
          new THREE.MeshBasicMaterial({
            transparent: true,
            depthWrite: false,
            side: THREE.DoubleSide,
            map: tex(64, 64, (g) => {
              g.clearRect(0, 0, 64, 64);
              g.strokeStyle = "rgba(60,70,85,0.75)";
              g.lineWidth = 1;
              for (let k = 0; k <= 64; k += 8) {
                g.beginPath();
                g.moveTo(k, 0);
                g.lineTo(k, 64);
                g.moveTo(0, k);
                g.lineTo(64, k);
                g.stroke();
              }
            }),
          }),
      );
      // ── the mood and the shell: a raised floor of white tiles, white walls, a high ceiling ──
      scene.background = new THREE.Color(0x090e17);
      scene.fog = new THREE.Fog(0x090e17, 70, 150);
      hemi.color.setHex(0xdfeaff);
      hemi.groundColor.setHex(0x6f7f95);
      add(M(G.box, realMat("raised", W, D), [0, -0.05, zc], [W, 0.1, D]), B(W + 0.6, 0.15, D + 0.6, 0, -0.25, zc, 0x1a2030));
      add(B(W + 0.4, H, 0.3, 0, 0, zB - 0.15, wallM(W)), B(0.3, H, D + 0.3, x0 - 0.15, 0, zc, wallM(D)));
      add(M(G.plane, wallM(D), [x1, H / 2, zc], [D, H, 1], [0, -Math.PI / 2, 0]), M(G.plane, wallM(W), [0, H / 2, zF], [W, H, 1], [0, Math.PI, 0]));
      add(M(G.plane, realMat("ceiling", W, D), [0, H, zc], [W, D, 1], [Math.PI / 2, 0, 0]));
      // the chilled and return pipes along the back wall, the fire system's gas tanks in the back right corner
      for (const [c, y] of [
        [0x4f8cff, 3.6],
        [0xd9534f, 3.25],
      ])
        add(M(G.cyl, toon(c), [0, y, zB + 0.25], [0.12, W, 0.12], [0, 0, Math.PI / 2]));
      for (let k = 0; k < 4; k++)
        add(
          M(G.cyl, toon(0xd9302a), [x1 - 0.6 - k * 0.9, 0.9, zB + 0.6], [0.36, 1.8, 0.36]),
          M(G.sph, toon(0xd9302a), [x1 - 0.6 - k * 0.9, 1.8, zB + 0.6], [0.36, 0.36, 0.36]),
          M(G.cyl, steel, [x1 - 0.6 - k * 0.9, 2.15, zB + 0.6], [0.08, 0.3, 0.08]),
        );
      // the cooling units along the left wall: grilles, a green lamp
      for (let z = zB + 2.4; z < -1.6; z += 4.2) {
        add(B(1.6, 2.4, 2.8, x0 + 0.9, 0, z, 0xcfd6de, 0.02));
        for (let k = 0; k < 5; k++) add(B(0.03, 0.1, 2.3, x0 + 1.71, 1.4 + k * 0.18, z, 0x8d95a6));
        add(B(0.03, 0.2, 0.4, x0 + 1.71, 0.9, z + 0.9, glow(0x3ecf8e)));
      }
      // ── the control room at the front left: glass on the walkway and towards the PM's office (buildStation inside) ──
      glass(x0 + 0.4, GAP + 0.6, x0 + MONW, GAP + 0.6, 3.0, x0 + MONW - 1.2);
      glass(x0 + MONW, GAP + 0.6, x0 + MONW, zF, 3.0);
      // ── the PM's office ──
      {
        const ax = x0 + MONW + 0.6,
          bx = ax + PMW,
          az = GAP + 0.6,
          bz = Math.min(zF - 0.6, GAP + 7.0),
          mx = (ax + bx) / 2,
          mz = (az + bz) / 2,
          door = ax + 1.2;
        add(B(bx - ax, 0.012, bz - az, mx, 0, mz, 0x8d95a6));
        glass(ax, az, bx, az, 3.0, door);
        glass(bx, az, bx, bz, 3.0);
        add(B(1.6, 0.72, 0.8, mx + 0.6, 0, bz - 1.2, toon(0xe9edf3), 0.02));
        real("drawer_cabinet", { h: 1.1 }, bx - 0.5, bz - 0.6, -Math.PI / 2);
        sign("Phòng PM", mx, 3.4, az);
        const g = new THREE.Group();
        g.position.set(mx, 0, mz);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3(door - mx, 0, az + 1.1 - mz);
        WK.zones.push({ name: "Phòng PM", x0: ax, z0: az, x1: bx, z1: bz });
      }
      const lobX = x0 + MONW + 0.6 + PMW + 0.8,
        bay = { x: x1 - 0.4 - BAYW / 2, z: GAP + 0.8 + (Df - 1.6) / 2, w: BAYW, d: Df - 1.6 };
      return {
        lobbyX: lobX,
        stationX: x0 + 0.6,
        stationZ: GAP + 1.0 + st.SD / 2,
        room: () => null,
        yardX: bay.x,
        yardZ: bay.z,
        yardW: bay.w,
        yardD: bay.d,
        yardName: "Khu nhập máy",
        open: true,
        ceiling: H,
        pmFace: Math.PI,
        stationFloor: (w, d) => realMat("raised", w, d),
        // the rows: racks, the cable tray, the cold aisle, the desks facing the racks, cages of mesh
        rooms() {
          let look = 0;
          const cat = kitProp(T, "pet");
          cat.position.set(rx0 + 2, 0, GAP / 2 + 0.2);
          add(cat);
          for (const s of segs) {
            const b = s.band,
              z0 = b.z0,
              cx = s.x + s.w / 2,
              hx = "#" + new THREE.Color(s.hue).lerp(new THREE.Color(0xffffff), 0.35).getHexString();
            // the racks: 60 cm wide, their fronts (lights) towards the desks, the team's colour on top
            for (let x = s.x + 0.35; x < s.x + s.w - 0.3; x += 0.62)
              add(B(0.6, 2.0, 1.05, x, 0, z0 + 0.6, 0x1a1c22), M(G.plane, rackM, [x, 1.0, z0 + 1.13], [0.54, 1.85, 1]));
            add(B(s.w - 0.4, 0.06, 1.07, cx, 2.0, z0 + 0.6, glow(s.hue)));
            add(B(s.w - 0.2, 0.1, 0.5, cx, 2.55, z0 + 0.6, 0xf2c14e)); // the cable tray
            add(B(s.w - 0.4, 0.012, 1.0, cx, 0.006, z0 + 1.75, glow(0x7fd3ff, { transparent: true, opacity: 0.55 }))); // the cold aisle
            roomName(s.p.proj.name, cx, 3.4, z0 + 0.6, hx);
            kit.roomCenters.push({
              name: s.p.proj.name,
              pos: new THREE.Vector3(cx, 0.6, z0 + 1.75) /* the cold aisle: open at both ends */,
              zoom: Math.min(1.5, 30 / Math.max(s.w, BD)),
            });
            WK.zones.push({ name: s.p.proj.name, x0: s.x, z0: z0, x1: s.x + s.w, z1: z0 + BD });
            let gx = s.x + 0.6;
            s.wts.forEach((g, j) => {
              const { wt } = g,
                C2 = new THREE.Group();
              // the agents face their racks (-z); turned round, their first seat is on the left
              C2.position.set(gx + STEP / 2, 0, z0 + SIT);
              C2.rotation.y = Math.PI;
              add(C2);
              C2.userData.wt = wt.name;
              anchors.set(wt.name, C2);
              wt.agents.forEach((a) => ((a.branch = wt.branch), (a.room = s.p.proj.name)));
              wt.agents.forEach((a, k) => {
                // one beside, more behind (away from the racks), three to a line
                a.helperAt = (h) => (h === 0 ? [-(STEP + SUB) / 2, 0] : [-(((h - 1) % 3) * 1.2 - 0.6), -1.6 - 1.25 * Math.floor((h - 1) / 3)]);
                addAgent(T, a, C2, -k * SLOT, 0, false, look + k * 5);
              });
              look += 4;
              sign(`cage ${wt.name}  ·  ${wt.branch}`, gx + g.w / 2, 2.6, z0 + BD - 0.8);
              wt.ports.forEach(([port, cmd], pi) => {
                const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                l.position.set(gx, 1.6 - pi * 0.5, z0 + SIT);
                add(l);
              });
              gx += g.w;
              // the cage's mesh between two worktrees, on posts
              if (j < s.wts.length - 1) {
                const mx = gx + WTG / 2,
                  len = BD - 4.6; // from past the cold aisle to short of the hot aisle: both stay open to walk along
                add(M(G.plane, meshM, [mx, 1.2, z0 + 2.8 + len / 2], [len, 2.4, 1], [0, Math.PI / 2, 0]));
                for (const dz of [2.8, 2.8 + len / 2, 2.8 + len]) add(B(0.06, 2.4, 0.06, mx, 0, z0 + dz, steel));
              }
              gx += WTG;
            });
            spots.set(s.p.proj.name, {
              coffee: new THREE.Vector3(bay.x + 2, 0, bay.z - 1.0),
              cat: cat.position.clone().add(new THREE.Vector3(0, 0, 0.6)),
              catObj: cat,
              sofa: [new THREE.Vector3(bay.x - 1.2, 0, bay.z + 0.6), new THREE.Vector3(bay.x + 0.4, 0, bay.z + 0.6)],
            });
          }
          real("korean_fire_extinguisher_01", { h: 0.6 }, x1 - 0.4, -1.2, -Math.PI / 2);
          for (let x = rx0; x < x1 - 2; x += 6) add(M(G.plane, glow(0xf6f8ff), [x + 3, H - 0.03, zc - 2], [2.4, 0.4, 1], [Math.PI / 2, 0, 0]));
          WK.zones.push({ name: "Lối đi", x0, z0: 0, x1, z1: GAP });
        },
        // the loading bay at the front right: hazard stripes, a pallet of boxes, a server on a cart
        yard(T2, R, LWd, LDp) {
          const px = R.position.x,
            pz = R.position.z;
          add(B(LWd, 0.012, LDp, px, 0, pz, 0x9aa3ad));
          for (const s2 of [-1, 1])
            for (let k = 0; k < Math.floor(LWd / 1.6); k++)
              add(B(0.8, 0.014, 0.25, px - LWd / 2 + 0.6 + k * 1.6, 0, pz + s2 * (LDp / 2 - 0.2), k % 2 ? 0xf2c14e : 0x23232b));
          add(B(2.4, 0.15, 2.0, px + 2.4, 0, pz + 1.2, 0xb98a58));
          for (const [dx, dz, y] of [
            [1.9, 0.8, 0.15],
            [2.9, 0.8, 0.15],
            [2.4, 1.6, 0.15],
            [2.4, 1.0, 0.75],
          ])
            if (!real("cardboard_box_01", { h: 0.6 }, px + dx, pz + dz, dx, y)) add(B(0.9, 0.6, 0.8, px + dx, y, pz + dz, 0xc9a67a));
          add(B(1.3, 0.1, 0.8, px - 2.6, 0.3, pz - 1.4, 0x8d95a6), B(1.1, 0.5, 0.7, px - 2.6, 0.4, pz - 1.4, 0x1a1c22));
          real("hand_truck", { h: 1.2 }, px - 3.8, pz + 1.6, 0.4);
          const l = label("Khu nhập máy · chạy nền", {
            kind: "sign",
            size: 0.3,
            color: T2.ui["--text"],
            plate: T2.ui["--card"] + "ee",
            edge: T2.ui["--gold"] + "88",
          });
          l.position.set(0, 2.8, 0);
          R.add(l);
          kit.yard.forEach((a) => (a.room = "yard"));
          kit.yard.forEach((a, i) => addAgent(T2, a, R, -1.8 + (i % 3) * 1.5, -0.4 + Math.floor(i / 3) * 1.3, true, 40 + i));
        },
        // the security gate: reception, three turnstiles, the logo on the floor
        lobby(T2) {
          const ax = lobX,
            bx = ax + LOBW,
            mx = (ax + bx) / 2,
            mz = GAP + 0.8 + (Df - 1.6) / 2;
          add(B(LOBW, 0.012, Df - 1.6, mx, 0, mz, 0xcfd6de));
          add(
            B(2.6, 1.05, 0.8, ax + 2.0, 0, mz + 1.2, toon(0xcfd6de), 0.02),
            B(2.8, 0.06, 0.95, ax + 2.0, 1.05, mz + 1.2, 0x2a3142),
            B(2.6, 0.04, 0.04, ax + 2.0, 0.45, mz + 0.78, glow(0x5ad1ff)),
          );
          for (let k = 0; k < 3; k++) {
            const tx = ax + 5.0 + k * 1.6;
            add(B(0.34, 1.05, 1.5, tx, 0, mz - 0.4, 0x8d95a6, 0.02), B(0.1, 0.06, 0.3, tx, 1.06, mz - 0.8, glow(k === 1 ? 0xef4444 : 0x3ecf8e)));
            if (k < 2) add(B(1.1, 0.8, 0.04, tx + 0.8, 0.25, mz - 0.4, glow(0x9fd4ef, { transparent: true, opacity: 0.4, depthWrite: false })));
          }
          const logo = new THREE.Mesh(
            G.plane,
            new THREE.MeshBasicMaterial({
              transparent: true,
              map: tex(512, 160, (g, w, h) => {
                g.clearRect(0, 0, w, h);
                g.fillStyle = "#23232b";
                g.fillRect(28, 44, 72, 72);
                g.fillStyle = "#fff";
                g.font = `800 30px ui-monospace, monospace`;
                g.fillText(">_", 42, 92);
                g.fillStyle = "#23232b";
                g.font = `800 52px "${kit.FONT}", sans-serif`;
                g.fillText("ikeTerm", 124, 84);
              }),
            }),
          );
          logo.scale.set(4.2, 1.3, 1);
          logo.rotation.x = -Math.PI / 2;
          logo.position.set(mx, 0.02, mz + 2.2);
          add(logo);
          roomName("Cổng an ninh · lễ tân", mx, 3.4, mz);
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(mx, 0.6, mz), zoom: 1.5 });
          WK.zones.push({ name: "Sảnh", x0: ax, z0: GAP + 0.6, x1: bx, z1: zF });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, ax + 3.6, mz + 1.6);
        },
      };
    },
  };
};
