// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";

// Draft D (docs/ui-sandbox/2026-11-17-office-layouts.html, "Mặt bằng kiến trúc"), with live data: a light office built
// round one long corridor, the plan an architect would draw. Every project is a room on the back side of the corridor,
// walled off from its neighbours, glass towards the corridor with a door that swings in. Inside, a worktree is a group of
// desks, the groups parted by low felt screens; agents sit at the back by the windows facing the corridor, their
// subagents at small desks in front of them. On the front side: the lobby with the main door at the head of the
// corridor, the PM's room, the dark Monitor room with its wall of screens, and at the far end the open-air terrace where
// background sessions take a break. A water cooler and the coffee machine stand at the ends of the corridor. More
// projects add rooms along the corridor.
export default (kit) => {
  const { G, M, WK, addAgent, anchors, envModel, glow, hemi, keep, kitProp, label, makeCourier, realMat, scene, spots, tex, toon } = kit;
  return {
    name: "Hành lang phòng kính",
    env: ["potted_plant_02", "drawer_cabinet", "wall_clock", "outdoor_table_chair_set_01", "planter_box_02", "steel_frame_shelves_02", "sofa_03"],
    layout({ T, plans, st, GAP }) {
      const SLOT = 3.5, // an agent's place along the back wall, its subagents' desks in front of it
        WGAP = 1.6, // between two worktrees' groups: a low felt screen
        H = 2.8,
        CW = 0.6, // from the aisle strip to the glass on either side: the corridor is GAP + 2 CW wide
        RD = 9.6, // a project room's depth: the agents by the windows, up to three rows of subagents, the way to the door
        HUE = [0x7c7cf5, 0x2bb7a3, 0xf59e42, 0xe5669a, 0x4f8cff, 0xb8c24a];
      // each project's room: its worktrees' groups side by side
      const rooms = plans.map((p, i) => {
        const wts = p.proj.worktrees.map((wt) => ({ wt, w: Math.max(1, wt.agents.length) * SLOT }));
        return { p, hue: HUE[i % HUE.length], wts, w: wts.reduce((a, g) => a + g.w, 0) + WGAP * (wts.length - 1) + 2.4 };
      });
      const LOBW = 9, // the front rooms, left to right
        PMW = 6.6,
        MONW = st.SW + 1.0,
        TERW = 9,
        frontW = LOBW + PMW + MONW + TERW,
        backW = rooms.reduce((a, r) => a + r.w, 0),
        W = Math.max(frontW, backW, 30),
        x0 = -W / 2,
        x1 = W / 2,
        zG = -CW, // the glass of the back rooms
        zB = zG - RD,
        zGF = GAP + CW, // the glass of the front rooms
        Df = Math.max(st.SD + 1.2, 8),
        zF = zGF + Df,
        D = zF - zB,
        zc = (zB + zF) / 2;
      // the back rooms fill the back side: a narrow leftover goes to the last room, a wide one becomes a meeting room
      let meetW = W - backW;
      if (meetW < 5 && rooms.length) ((rooms.at(-1).w += meetW), (meetW = 0));
      {
        let x = x0;
        for (const r of rooms) ((r.x = x), (x += r.w));
      }
      const lobX = x0,
        pmX = lobX + LOBW,
        monX = pmX + PMW,
        terX = x1 - TERW;
      // ── helpers ──
      const add = (...m) => kit.world.add(...m);
      const mt = (c) => (typeof c === "number" ? toon(c) : c);
      const B = (w, h, d, x, y, z, c, ink = 0) => M(G.box, mt(c), [x, y + h / 2, z], [w, h, d], [0, 0, 0], ink);
      const steel = toon(0x3a3d46),
        oak = toon(0xc9a77c),
        felt = toon(0x8f8a80),
        gl = glow(0xcfe6ff, { transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide }),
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
      const palm = (x, z, k = 1.4) => real("potted_plant_02", { h: 0.7 + k * 0.3 }, x, z, x + z);
      /** A plaster wall across the floor at x, from z0 to z1. */
      const wallX = (x, z0, z1) => add(B(0.2, H, z1 - z0, x, 0, (z0 + z1) / 2, wallM(z1 - z0)));
      /**
       * The glass wall of a room along the corridor, at z, from xa to xb, with a door gap at `door` and the door leaf
       * swung open into the room (`into`: +1 or -1), its arc drawn on the floor as on a plan.
       */
      const glassFront = (xa, xb, z, door, into) => {
        const pane = (a, b) => {
          if (b - a < 0.05) return;
          add(
            B(b - a, 0.25, 0.08, (a + b) / 2, 0, z, 0xfbfaf7),
            B(b - a, H - 0.3, 0.05, (a + b) / 2, 0.25, z, gl),
            B(b - a, 0.06, 0.1, (a + b) / 2, H - 0.06, z, steel),
          );
        };
        pane(xa, door - 0.7);
        pane(door + 0.7, xb);
        add(B(0.05, 2.1, 1.3, door - 0.7, 0, z + into * 0.65, oak)); // the leaf, open against the glass
        add(
          M(
            new THREE.RingGeometry(1.32, 1.36, 24, 1, 0, Math.PI / 2),
            glow(0x3a3a44, { side: THREE.DoubleSide }),
            [door - 0.7, 0.015, z],
            [1, into, 1],
            [-Math.PI / 2, 0, 0],
          ),
        );
      };
      // ── the mood and the shell: light, plaster, carpet tiles in the rooms, oak planks down the corridor ──
      scene.background = new THREE.Color(0xe9e4d8);
      scene.fog = new THREE.Fog(0xe9e4d8, 80, 160);
      hemi.color.setHex(0xffffff);
      hemi.groundColor.setHex(0xd8d2c4);
      add(M(G.box, realMat("carpet", W, D), [0, -0.05, zc], [W, 0.1, D]), B(W + 0.6, 0.15, D + 0.6, 0, -0.25, zc, 0xd8d2c4));
      add(M(G.box, realMat("floor", W, zGF - zG), [0, -0.04, (zG + zGF) / 2], [W, 0.1, zGF - zG])); // the corridor's planks, 1 cm proud
      add(B(W - 4, 0.012, 1.4, 0, 0.06, GAP / 2, 0xcfd6d2)); // a runner down the middle
      // the back and left walls are plaster; the front and right walls face inwards, so the overview looks through them
      add(B(W + 0.4, H, 0.3, 0, 0, zB - 0.15, wallM(W)), B(0.3, H, D + 0.3, x0 - 0.15, 0, zc, wallM(D)));
      add(M(G.plane, wallM(D), [x1, H / 2, zc], [D, H, 1], [0, -Math.PI / 2, 0]));
      add(M(G.plane, wallM(terX - x0), [(x0 + terX) / 2, H / 2, zF], [terX - x0, H, 1], [0, Math.PI, 0])); // the terrace is open to the front
      add(M(G.plane, realMat("ceiling", W, D), [0, H, zc], [W, D, 1], [Math.PI / 2, 0, 0]));
      // windows along the back wall, one band per room, the sky in them tinted by the time of day
      const winM = keep(
        "planWin",
        () =>
          new THREE.MeshBasicMaterial({
            userData: { amb: "window" },
            map: tex(8, 64, (g) => {
              const gr = g.createLinearGradient(0, 0, 0, 64);
              gr.addColorStop(0, "#9fd4ef");
              gr.addColorStop(1, "#e6f4ff");
              g.fillStyle = gr;
              g.fillRect(0, 0, 8, 64);
            }),
          }),
      );
      for (let x = x0 + 1.4; x < x1 - 2; x += 3.6) add(B(2.6, 1.4, 0.05, x + 1.3, 0.9, zB + 0.03, winM), B(2.8, 0.06, 0.2, x + 1.3, 0.85, zB + 0.1, 0xfbfaf7));
      // ── the corridor's ends: a water cooler at the head, the coffee machine at the far end, plants along it ──
      add(
        B(0.5, 1.1, 0.5, x0 + 0.6, 0, zG + 0.45, 0xeef1f3),
        M(G.cyl, glow(0x9fd4ef, { transparent: true, opacity: 0.6 }), [x0 + 0.6, 1.35, zG + 0.45], [0.2, 0.5, 0.2]),
      );
      add(B(1.1, 0.9, 0.6, terX - 0.8, 0, zGF - 0.4, 0xdfe3e6, 0.02), B(0.9, 0.05, 0.5, terX - 0.8, 0.9, zGF - 0.4, 0x3a3a44));
      // ── the back rooms: the projects ──
      // the dividing walls between the back rooms, and the meeting room in what is left at the far end
      for (const r of rooms.slice(1)) wallX(r.x, zB, zG);
      if (meetW) {
        const mx0 = x1 - meetW;
        wallX(mx0, zB, zG);
        glassFront(mx0, x1, zG, mx0 + 1.6, -1);
        const mx = (mx0 + x1) / 2,
          mz = (zB + zG) / 2;
        add(B(1.4, 0.06, Math.min(4, RD - 3), mx, 0.72, mz, oak), B(0.8, 0.72, Math.min(3, RD - 4), mx, 0, mz, steel));
        for (let k = 0; k < 3; k++) for (const sd of [-1, 1]) add(B(0.48, 0.46, 0.48, mx + sd * 1.05, 0, mz - 1.1 + k * 1.1, 0x5f6b7a, 0.04));
        roomName("Phòng họp", mx, 3.1, mz, "#bdb7cc");
        WK.zones.push({ name: "Phòng họp", x0: mx0, z0: zB, x1, z1: zG });
      }
      // ── the front rooms: the lobby, the PM's room, the Monitor room; the terrace at the end ──
      for (const x of [pmX, monX, terX]) wallX(x, zGF, zF);
      // the PM's room
      {
        const ax = pmX,
          bx = monX,
          door = ax + 1.2,
          mx = (ax + bx) / 2,
          mz = (zGF + zF) / 2;
        glassFront(ax, bx, zGF, door, 1);
        if (!real("sofa_03", { w: 2.4 }, bx - 0.6, mz + 0.4, -Math.PI / 2)) add(B(0.9, 0.45, 2.4, bx - 0.6, 0, mz + 0.4, 0x7f9bb5, 0.03));
        add(B(1.6, 0.72, 0.8, ax + 1.6, 0, zF - 1.0, oak, 0.02), M(G.box, toon(0xfbfaf7), [mx, 1.4, zF - 0.05], [2.4, 1.2, 0.04]));
        sign("Phòng PM", mx, 3.0, zGF);
        const g = new THREE.Group();
        g.position.set(mx, 0, mz);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3(door - mx, 0, zGF + 1.1 - mz);
        WK.zones.push({ name: "Phòng PM", x0: ax, z0: zGF, x1: bx, z1: zF });
      }
      // the Monitor room: glass to the corridor, dark inside (buildStation draws its floor, the wall of screens, the desks)
      glassFront(monX, monX + MONW, zGF, monX + 1.0, 1);
      // between the Monitor room and the terrace, when the back rooms make the corridor long: meeting rooms, the pantry,
      // the print and store room, in turn, so no stretch of the front side stands empty
      {
        const fill = terX - (monX + MONW),
          n = Math.floor(fill / 6.5),
          kinds = ["Phòng họp", "Pantry", "Kho · máy in", "Phòng họp nhỏ"];
        for (let k = 0; k < n; k++) {
          const ax = monX + MONW + (k * fill) / n,
            bx = monX + MONW + ((k + 1) * fill) / n,
            mx = (ax + bx) / 2,
            mz = (zGF + zF) / 2,
            kind = kinds[k % kinds.length];
          wallX(ax, zGF, zF);
          glassFront(ax, bx, zGF, ax + 1.1, 1);
          if (kind.startsWith("Phòng họp")) {
            add(B(1.4, 0.06, Math.min(3.6, zF - zGF - 3), mx, 0.72, mz + 0.3, oak), B(0.8, 0.72, Math.min(2.6, zF - zGF - 4), mx, 0, mz + 0.3, steel));
            for (let c = 0; c < 3; c++) for (const sd of [-1, 1]) add(B(0.48, 0.46, 0.48, mx + sd * 1.05, 0, mz - 0.8 + c * 1.1, 0x5f6b7a, 0.04));
            add(B(2.4, 1.3, 0.06, mx, 0.8, zF - 0.06, 0x16161d), M(G.plane, glow(0x2a3a5a), [mx, 1.45, zF - 0.1], [2.2, 1.1, 1], [0, Math.PI, 0]));
          } else if (kind === "Pantry") {
            add(B(bx - ax - 1.0, 0.95, 0.65, mx, 0, zF - 0.4, 0x2f3b3a, 0.02), B(bx - ax - 0.9, 0.06, 0.7, mx, 0.95, zF - 0.4, 0xdcc7a3));
            add(
              B(0.9, 2.0, 0.7, bx - 0.6, 0, zF - 0.45, 0xdfe3e6, 0.02),
              M(G.cyl, oak, [mx, 0.74, mz - 0.4], [0.55, 0.05, 0.55]),
              M(G.cyl, steel, [mx, 0.36, mz - 0.4], [0.05, 0.72, 0.05]),
            );
          } else {
            add(B(1.5, 1.1, 1.0, mx - 1.0, 0, zF - 0.7, 0xdfe3e6, 0.02), B(1.3, 0.1, 0.7, mx - 1.0, 1.1, zF - 0.7, 0x3a3d46));
            if (!real("steel_frame_shelves_02", { h: 1.8 }, bx - 0.5, mz, -Math.PI / 2)) add(B(0.5, 1.8, 2.0, bx - 0.4, 0, mz, steel));
          }
          sign(kind, mx, 2.9, zGF);
          WK.zones.push({ name: kind, x0: ax, z0: zGF, x1: bx, z1: zF });
        }
      }
      const terrace = { x: terX + TERW / 2, z: (zGF + zF) / 2, w: TERW, d: zF - zGF };
      return {
        lobbyX: lobX,
        stationX: monX + 0.5,
        stationZ: zGF + 0.1 + st.SD / 2,
        room: () => null,
        yardX: terrace.x,
        yardZ: terrace.z,
        yardW: terrace.w - 0.4,
        yardD: terrace.d - 0.4,
        yardName: "Sân hiên",
        open: true,
        ceiling: H,
        pmFace: Math.PI, // out of the PM room's door, towards the corridor
        rooms() {
          let look = 0;
          const cat = kitProp(T, "pet");
          cat.position.set(x0 + 3, 0, GAP / 2 + 0.2);
          add(cat);
          rooms.forEach((r) => {
            const rx = r.x + r.w / 2,
              rz = (zB + zG) / 2,
              hx = "#" + new THREE.Color(r.hue).lerp(new THREE.Color(0xffffff), 0.35).getHexString();
            add(B(r.w - 0.2, 0.012, RD - 0.2, rx, 0, rz, new THREE.Color(r.hue).lerp(new THREE.Color(0x9aa0a8), 0.78).getHex())); // the room's carpet
            glassFront(r.x, r.x + r.w, zG, r.x + r.w - 1.4, -1);
            roomName(r.p.proj.name, rx, 3.1, zG - 1.2, hx);
            kit.roomCenters.push({ name: r.p.proj.name, pos: new THREE.Vector3(rx, 0.6, rz), zoom: Math.min(1.5, 30 / Math.max(r.w, RD)) });
            WK.zones.push({ name: r.p.proj.name, x0: r.x, z0: zB, x1: r.x + r.w, z1: zG });
            let gx = r.x + 1.2;
            r.wts.forEach((g, j) => {
              const { wt } = g;
              // the group's own tint, a shelf or a plant behind each seat
              add(
                B(
                  g.w - 0.3,
                  0.014,
                  RD - 3.0,
                  gx + g.w / 2,
                  0,
                  zB + (RD - 3.0) / 2 + 0.6,
                  new THREE.Color(r.hue).lerp(new THREE.Color(0xffffff), 0.55).getHex(),
                ),
              );
              const C2 = new THREE.Group();
              C2.position.set(gx + SLOT / 2, 0, zB + 1.7); // the agents by the windows, facing the corridor
              add(C2);
              C2.userData.wt = wt.name;
              anchors.set(wt.name, C2);
              wt.agents.forEach((a) => ((a.branch = wt.branch), (a.room = r.p.proj.name)));
              wt.agents.forEach((a, k) => {
                // the subagents at small desks in front, two to a row, up to three rows
                a.helperAt = (h) => [(h % 2) * 1.5 - 0.75, 2.5 + Math.floor(h / 2) * 1.4];
                addAgent(T, a, C2, k * SLOT, 0, false, look + k * 5);
                if (k % 2) palm(gx + SLOT / 2 + k * SLOT + 1.2, zB + 0.5, 1.0);
                else real("steel_frame_shelves_02", { h: 1.4 }, gx + SLOT / 2 + k * SLOT - 1.1, zB + 0.35);
              });
              look += 4;
              sign(`${wt.name}  ·  ${wt.branch}`, gx + g.w / 2, 2.3, zG - 0.6);
              wt.ports.forEach(([port, cmd], pi) => {
                const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                l.position.set(gx + 0.2, 1.6 - pi * 0.5, zB + 1.7);
                add(l);
              });
              gx += g.w;
              // a low felt screen between two groups
              if (j < r.wts.length - 1)
                add(
                  B(0.1, 1.25, RD - 3.4, gx + WGAP / 2, 0, zB + (RD - 3.4) / 2 + 0.4, felt),
                  B(0.16, 0.05, RD - 3.4, gx + WGAP / 2, 1.25, zB + (RD - 3.4) / 2 + 0.4, steel),
                );
              gx += WGAP;
            });
            spots.set(r.p.proj.name, {
              coffee: new THREE.Vector3(terX - 0.8, 0, zGF - 1.0),
              cat: cat.position.clone().add(new THREE.Vector3(0, 0, 0.6)),
              catObj: cat,
              sofa: [new THREE.Vector3(terrace.x - 1.2, 0, terrace.z + 0.8), new THREE.Vector3(terrace.x + 0.4, 0, terrace.z + 0.8)],
            });
          });
          for (const x of [x0 + 8, 0, x1 - 6]) palm(x, zGF - 0.35, 1.2);
          WK.zones.push({ name: "Hành lang", x0, z0: zG, x1, z1: zGF });
        },
        // the terrace at the far end of the front side: open to the sky, a deck, a table and planters
        yard(T2, R, LWd, LDp) {
          const px = R.position.x,
            pz = R.position.z;
          add(M(G.box, realMat("floor", LWd, LDp), [px, 0.01, pz], [LWd, 0.06, LDp]));
          (kit.world.userData.outdoor ??= []).push({ x0: px - LWd / 2, z0: pz - LDp / 2, x1: px + LWd / 2, z1: pz + LDp / 2 });
          glassFront(terX, x1, zGF, terX + 1.2, 1);
          if (!real("outdoor_table_chair_set_01", { w: 1.8 }, px + 1.4, pz - 0.4)) add(B(1.2, 0.72, 1.2, px + 1.4, 0, pz - 0.4, oak, 0.02));
          for (const dx of [-LWd / 2 + 0.6, LWd / 2 - 0.6]) real("planter_box_02", { w: 1.2 }, px + dx, pz + LDp / 2 - 0.5);
          add(B(LWd, 1.0, 0.06, px, 0, pz + LDp / 2 + 0.1, gl), B(LWd, 0.06, 0.1, px, 1.0, pz + LDp / 2 + 0.1, steel)); // the rail
          const l = label("Sân hiên · chạy nền", {
            kind: "sign",
            size: 0.3,
            color: T2.ui["--text"],
            plate: T2.ui["--card"] + "ee",
            edge: T2.ui["--gold"] + "88",
          });
          l.position.set(0, 2.6, 0);
          R.add(l);
          kit.yard.forEach((a) => (a.room = "yard"));
          kit.yard.forEach((a, i) => addAgent(T2, a, R, -2.4 + (i % 3) * 1.6, -0.4 + Math.floor(i / 3) * 1.4, true, 40 + i));
        },
        // the lobby at the head of the corridor: the main door in the front wall, reception, the logo, a sofa
        lobby(T2) {
          const ax = lobX,
            bx = pmX,
            mx = (ax + bx) / 2,
            mz = (zGF + zF) / 2;
          // open to the corridor; the main door in the front wall
          add(
            B(2.0, 2.3, 0.08, ax + 3.2, 0, zF - 0.04, glow(0xcfe6ff, { transparent: true, opacity: 0.35, depthWrite: false })),
            B(2.2, 0.12, 0.14, ax + 3.2, 2.3, zF - 0.05, steel),
          );
          add(B(3.2, 1.05, 0.8, mx + 0.6, 0, mz - 0.6, oak, 0.02), B(3.4, 0.06, 0.95, mx + 0.6, 1.05, mz - 0.6, 0xfbfaf7));
          add(B(3.2, 0.04, 0.04, mx + 0.6, 0.45, mz - 0.18, toon(new THREE.Color(T2.ui["--acc"]).getHex())));
          if (!real("sofa_03", { w: 2.4 }, ax + 0.6, mz + 0.6, Math.PI / 2)) add(B(0.9, 0.45, 2.4, ax + 0.6, 0, mz + 0.6, 0x7f9bb5, 0.03));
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
          logo.scale.set(3.2, 1.0, 1);
          logo.position.set(ax + 0.02, 1.9, mz - 1.0);
          logo.rotation.y = Math.PI / 2;
          add(logo);
          real("wall_clock", { w: 0.45 }, ax + 0.05, mz + 1.4, Math.PI / 2, 2.2);
          real("drawer_cabinet", { h: 1.1 }, bx - 0.5, zF - 0.5, Math.PI);
          roomName("Sảnh · cửa chính", mx, 3.0, mz);
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(mx, 0.6, mz), zoom: 1.5 });
          WK.zones.push({ name: "Sảnh", x0: ax, z0: zGF, x1: bx, z1: zF });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, mx - 1.6, mz + 1.0);
        },
      };
    },
  };
};
