// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";

// Draft IT1 (docs/ui-sandbox/2026-11-17-office-layouts.html, "Sàn mở theo pod"), with live data: the open floor of a
// software company in daylight, on grey carpet. A project is a pod of bench desks under its team's name, a worktree is
// one side of a bench, an agent is a seat with two screens and its subagents sit beside it. Glass rooms stand at the
// edges: the meeting room at the back left, the PM room at the front left by the lobby and its door, the NOC (the
// Monitor room) at the back right, and the pantry, where background sessions take a break, at the front right.
export default (kit) => {
  const { G, M, WK, addAgent, realMat, anchors, envModel, glow, hemi, keep, kitProp, label, makeCourier, plant, scene, spots, tex, toon } = kit;
  return {
    name: "Sàn mở",
    // its own scenery (OFFICE_ENV): the sofa is shared with the loft, the rest is this floor's
    hdri: "artist_workshop", // the room that lights it (public/office/hdri/)
    grade: { tint: [0.99, 1, 1.03], lift: [0, 0, 0.006], sat: 1.04, contrast: 1.06 }, // daylight through tall windows
    env: [
      "sofa_03",
      "mid_century_lounge_chair",
      "coffee_table_round_01",
      "potted_plant_02",
      "modern_ceiling_lamp_01",
      "drawer_cabinet",
      "modern_wooden_cabinet",
      "projector_screen",
      "wall_clock",
    ],
    layout({ T, plans, st, GAP }) {
      const STEP = 2.35, // an agent's seat along a bench (the draft's two-screen seat)
        SUB = 1.5, // a subagent's one-screen desk, beside its parent's
        LEAD = 1.0, // from a pod's edge to the first row of sitters
        BENCH = 1.9, // from one side's sitters to the other's: two desks back to back
        PAIRD = LEAD + BENCH + LEAD + 1.0, // a bench with its chairs and the walkway behind it
        GAPH = 2.6, // between two pods
        H = 3.0, // ceiling: a real office floor, 2.7 to 3 m
        HUE = [0x7c7cf5, 0x2bb7a3, 0xf59e42, 0xe5669a, 0x4f8cff, 0xb8c24a];
      /** Where each agent of a worktree sits along its side of a bench, and the side's length as the last entry. */
      const slots = (wt) => {
        let x = 0;
        const at = wt.agents.map(() => {
          const here = x;
          x += STEP + SUB; // a seat beside every agent, whether its helper is there or not: no rebuild for it
          return here;
        });
        return [...at, Math.max(STEP, x)];
      };
      // each pod: worktrees in pairs, one bench per pair; the first of a pair faces the front, the second the back
      const pods = plans.map((p, i) => {
        const wts = p.proj.worktrees,
          sides = wts.map((wt, j) => ({ wt, at: slots(wt), back: j % 2 === 1, z: Math.floor(j / 2) * PAIRD + LEAD + (j % 2 ? BENCH : 0) })),
          w = Math.max(...sides.map((s) => s.at.at(-1)));
        return { p, hue: HUE[i % HUE.length], sides, w, d: Math.ceil(wts.length / 2) * PAIRD - 1.0 };
      });
      const back = pods.filter((_, i) => i % 2 === 0),
        front = pods.filter((_, i) => i % 2 === 1),
        rowW = (l) => l.reduce((a, h) => a + h.w + GAPH, 0),
        LBW = 10, // left band: meeting room, PM room, lobby
        RBW = Math.max(st.SW + 3.8, 12), // right band: NOC with its racks, pantry
        CW = Math.max(rowW(back), rowW(front), 14) + 4, // room at the ends for the booths, the printer and the kanban board
        W = LBW + CW + RBW,
        dBack = Math.max(st.SD + 1.0, 9, ...back.map((h) => h.d + 4.6)), // the phone booths stand behind the back pods
        dFront = Math.max(13, ...front.map((h) => h.d + 3)),
        x0 = -W / 2,
        x1 = W / 2,
        zB = -dBack,
        zF = GAP + dFront,
        D = zF - zB,
        zc = (zB + zF) / 2;
      let cx = x0 + LBW + (CW - rowW(back)) / 2 + GAPH / 2;
      for (const h of back) {
        h.x = cx;
        h.z = -1.4 - h.d; // the pods behind the aisle end just short of it
        cx += h.w + GAPH;
      }
      cx = x0 + LBW + (CW - rowW(front)) / 2 + GAPH / 2;
      for (const h of front) {
        h.x = cx;
        h.z = GAP + 1.4;
        cx += h.w + GAPH;
      }
      // ── helpers ──
      const add = (...m) => kit.world.add(...m);
      const mt = (c) => (typeof c === "number" ? toon(c) : c);
      /** A box with its bottom at y. */
      const B = (w, h, d, x, y, z, c, ink = 0) => M(G.box, mt(c), [x, y + h / 2, z], [w, h, d], [0, 0, 0], ink);
      const steel = toon(0x2b2e33),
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
      /** A model of this floor's scenery at (x, y, z) turned by ry, or false without it (the caller draws a stand-in). */
      const real = (id, fit, x, z, ry = 0, y = 0) => {
        const m = envModel(id, fit);
        if (!m) return false;
        m.position.set(x, y, z);
        m.rotation.y = ry;
        add(m);
        return true;
      };
      const palm = (x, z, k = 1.6) => {
        if (real("potted_plant_02", { h: 0.7 + k * 0.3 }, x, z, x + z)) return; // this floor's plant, not the loft's
        const pl = plant(T);
        pl.scale.setScalar(0.75 + k * 0.2);
        pl.position.set(x, 0, z);
        add(pl);
      };
      const sofa = (x, z, ry, len, c = 0x5f6b7a) => {
        const g = new THREE.Group();
        g.position.set(x, 0, z);
        g.rotation.y = ry;
        const real = envModel("sofa_03", { w: len });
        if (real) g.add(real);
        else {
          g.add(B(len, 0.34, 0.9, 0, 0.12, 0, c, 0.03), B(len, 0.55, 0.2, 0, 0.4, -0.38, c, 0.03));
          for (const sd of [-1, 1]) g.add(B(0.22, 0.5, 0.9, sd * (len / 2 - 0.11), 0.2, 0, c, 0.03));
        }
        add(g);
      };
      /** A glass room on the floor from (ax, az) to (bx, bz), with a door gap in one side ("n", "s", "e", "w") at `at`. */
      const glassRoom = (ax, az, bx, bz, h, door, at, floor = 0x4a5568) => {
        const mx = (ax + bx) / 2,
          mz = (az + bz) / 2,
          dw = 1.4;
        add(B(bx - ax, 0.02, bz - az, mx, 0, mz, floor));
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
        for (const [x, z] of [
          [ax, az],
          [bx, az],
          [ax, bz],
          [bx, bz],
        ])
          add(B(0.1, h, 0.1, x, 0, z, steel));
      };
      // ── the mood and the shell: plaster walls, grey carpet, a low white ceiling with light panels ──
      scene.background = new THREE.Color(0x1d2029);
      scene.fog = new THREE.Fog(0x1d2029, 70, 130);
      hemi.color.setHex(0xf4f7ff);
      hemi.groundColor.setHex(0x8a8f99);
      // carpet tiles (drawn: Poly Haven has none), painted plaster (Poly Haven), acoustic ceiling tiles (drawn)
      const wallM = realMat("plaster", W, H),
        sideM = realMat("plaster", D, H);
      // the plinth, its top below the carpet's (level tops fought over the same pixels)
      add(B(W + 0.8, 0.15, D + 0.8, 0, -0.25, zc, 0x8d8a84), M(G.box, realMat("carpet", W, D), [0, -0.05, zc], [W, 0.1, D]));
      add(B(W + 0.8, H, 0.4, 0, 0, zB - 0.2, wallM), B(0.4, H, D + 0.4, x0 - 0.2, 0, zc, sideM), B(W + 0.8, 0.25, 0.4, 0, H, zB - 0.2, steel));
      // the walls the overview looks through, and the ceiling, are planes that face inwards
      add(
        M(G.plane, sideM, [x1, H / 2, zc], [D, H, 1], [0, -Math.PI / 2, 0]),
        M(G.plane, wallM, [0, H / 2, zF], [W, H, 1], [0, Math.PI, 0]),
        M(G.plane, realMat("ceiling", W, D), [0, H, zc], [W, D, 1], [Math.PI / 2, 0, 0]),
      );
      // ribbon windows along the back wall: daylight over the city, tinted by the time of day (kept and tagged)
      const winM = keep(
        "podsWin",
        () =>
          new THREE.MeshBasicMaterial({
            userData: { amb: "window" },
            map: tex(128, 64, (g) => {
              const gr = g.createLinearGradient(0, 0, 0, 64);
              gr.addColorStop(0, "#8fc4ff");
              gr.addColorStop(1, "#e6f4ff");
              g.fillStyle = gr;
              g.fillRect(0, 0, 128, 64);
              let sd = 3;
              const r = () => (sd = (sd * 1664525 + 1013904223) >>> 0) / 4294967296;
              for (let x = 0; x < 128;) {
                const bw = 6 + r() * 12,
                  bh = 10 + r() * 30;
                g.fillStyle = `hsl(${205 + r() * 20},${10 + r() * 12}%,${52 + r() * 16}%)`;
                g.fillRect(x, 64 - bh, bw, bh);
                x += bw + 1;
              }
            }),
          }),
      );
      for (let x = x0 + LBW + 1; x < x1 - RBW - 3; x += 6.2)
        if (Math.abs(x + 2.6 - (x0 + LBW + CW / 2)) > 4.6)
          add(B(5.2, 1.5, 0.06, x + 2.6, 0.9, zB + 0.03, winM), B(5.4, 0.08, 0.16, x + 2.6, 0.85, zB + 0.06, steel));
      // ── NOC: the shared Monitor room inside glass at the back right ──
      const sx = x1 - RBW + 0.8; // the Monitor room's left edge
      glassRoom(sx - 0.3, -st.SD - 0.6, sx + st.SW + 2.3, -0.2, 2.8, "s", sx + st.SW / 2, 0x2a3142);
      // the server racks along the NOC's right side, their lights towards the overview, a cyan strip on top
      const rackM = keep(
        "podsRack",
        () =>
          new THREE.MeshBasicMaterial({
            map: tex(64, 256, (g) => {
              g.fillStyle = "#0c0e13";
              g.fillRect(0, 0, 64, 256);
              for (let r = 0; r < 20; r++) {
                g.fillStyle = "#23262e";
                g.fillRect(4, 4 + r * 12.5, 56, 9);
                for (let c = 0; c < 4; c++) {
                  const on = (r * 5 + c * 3) % 5;
                  g.fillStyle = ["#0c0e13", "#f5a524", "#5ad1ff", "#3ecf8e", "#3ecf8e"][on];
                  g.fillRect(8 + c * 5, 7 + r * 12.5, 3, 3);
                }
                g.fillStyle = "#3a3f4c";
                g.fillRect(34, 7 + r * 12.5, 22, 3);
              }
            }),
          }),
      );
      for (let z = -0.9; z > -st.SD - 0.2; z -= 1.1) {
        const rx = sx + st.SW + 1.45;
        add(
          B(1.2, 2.2, 1.0, rx, 0, z, 0x1a1c22),
          M(G.plane, rackM, [rx + 0.61, 1.1, z], [0.9, 2.0, 1], [0, Math.PI / 2, 0]),
          B(1.22, 0.07, 1.02, rx, 2.2, z, glow(0x5ad1ff)),
        );
      }
      // two phone booths against the back wall, left of the NOC
      for (const [k, hue] of [
        [0, 0x7c7cf5],
        [1, 0xf5a524],
      ]) {
        const bx = sx - 1.6 - k * 2.0,
          bz = zB + 1.0;
        add(B(1.7, 0.1, 1.7, bx, 0, bz, 0x2b2b33), B(1.7, 2.3, 0.1, bx, 0, bz - 0.8, 0x2b2b33), B(1.7, 0.1, 1.7, bx, 2.3, bz, 0x2b2b33));
        for (const sd of [-1, 1]) add(B(0.1, 2.3, 1.7, bx + sd * 0.8, 0, bz, hue));
        add(
          B(1.5, 2.2, 0.04, bx, 0.1, bz + 0.82, gl),
          M(G.cyl, toon(0x3a3a46), [bx, 0.4, bz - 0.2], [0.24, 0.6, 0.24]),
          B(1.2, 0.06, 0.4, bx, 1.1, bz - 0.5, oak),
        );
      }
      // the build board on the back wall: CI jobs, green and red
      const ciM = keep(
        "podsCI",
        () =>
          new THREE.MeshBasicMaterial({
            map: tex(256, 144, (g) => {
              g.fillStyle = "#101318";
              g.fillRect(0, 0, 256, 144);
              for (let r = 0; r < 6; r++)
                for (let c = 0; c < 8; c++) {
                  g.fillStyle = (r * 7 + c * 3) % 11 === 0 ? "#d9534f" : (r + c) % 9 === 4 ? "#f5a524" : "#3ecf8e";
                  g.fillRect(8 + c * 31, 8 + r * 22, 27, 18);
                }
            }),
          }),
      );
      add(B(3.8, 2.2, 0.1, x0 + LBW + CW / 2, 1.2, zB + 0.06, 0x16161d), M(G.plane, ciM, [x0 + LBW + CW / 2, 2.3, zB + 0.12], [3.6, 2.0, 1]));
      // the printer by the meeting room
      add(B(1.2, 1.1, 0.9, x0 + LBW + 0.9, 0, zB + 0.7, 0xdfe3e6, 0.02), B(1.0, 0.1, 0.6, x0 + LBW + 0.9, 1.1, zB + 0.7, 0x3a3d46));
      // ── meeting room at the back left ──
      let meeting;
      {
        const ax = x0 + 0.5,
          bx = x0 + LBW - 0.8,
          az = zB + 0.5,
          bz = -1.6;
        glassRoom(ax, az, bx, bz, 2.8, "e", (az + bz) / 2);
        const mx = (ax + bx) / 2,
          mz = (az + bz) / 2;
        add(B(1.6, 0.06, Math.min(4.2, bz - az - 2), mx, 0.72, mz, oak), B(0.9, 0.72, Math.min(3.2, bz - az - 3), mx, 0, mz, steel));
        for (let k = 0; k < 3; k++) for (const sd of [-1, 1]) add(B(0.48, 0.46, 0.48, mx + sd * 1.15, 0, mz - 1.1 + k * 1.1, 0x5f6b7a, 0.04));
        if (!real("projector_screen", { h: 2.0 }, ax + 0.6, mz, Math.PI / 2))
          add(B(0.06, 1.4, 2.6, ax + 0.06, 1.0, mz, 0x14161c), B(0.04, 1.2, 2.4, ax + 0.1, 1.1, mz, glow(0x2a3a5a)));
        real("modern_wooden_cabinet", { w: 2.2 }, mx, az + 0.35);
        for (const dz of [-0.8, 0.8]) real("modern_ceiling_lamp_01", { h: 0.9 }, mx, mz + dz, 0, H - 0.9);
        roomName("Phòng họp", mx, 3.3, bz - 0.5, "#bdb7cc");
        meeting = { name: "Phòng họp", pos: new THREE.Vector3(mx, 0.6, mz), zoom: 1.5 }; // listed after the pods (rooms())
        WK.zones.push({ name: "Phòng họp", x0: ax, z0: az, x1: bx, z1: bz });
      }
      // ── the PM room: the glass focus room at the front left, door on the aisle ──
      {
        const ax = x0 + 0.5,
          bx = x0 + LBW - 0.8,
          az = GAP + 0.8,
          bz = GAP + 7.0,
          mx = (ax + bx) / 2,
          mz = (az + bz) / 2,
          door = bx - 1.6;
        glassRoom(ax, az, bx, bz, 2.8, "n", door, 0x556b5d); // the draft's focus room
        const lounge = real("mid_century_lounge_chair", { h: 1.05 }, ax + 0.9, mz - 0.9, Math.PI / 2 + 0.4);
        if (lounge) real("mid_century_lounge_chair", { h: 1.05 }, ax + 0.9, mz + 0.9, Math.PI / 2 - 0.4);
        else sofa(ax + 0.7, mz, Math.PI / 2, 2.6, 0x7f9bb5);
        if (!real("coffee_table_round_01", { w: 0.9 }, ax + 2.1, mz)) add(B(0.9, 0.4, 0.9, ax + 2.1, 0, mz, oak, 0.03));
        add(B(2.4, 1.3, 0.05, mx + 0.6, 0.9, bz - 0.1, 0xf4f1ea, 0.02), B(1.6, 0.72, 0.8, bx - 1.2, 0, bz - 1.2, oak, 0.02));
        sign("Phòng PM", mx, 3.1, az);
        const g = new THREE.Group();
        g.position.set(mx, 0, mz);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3(door - mx, 0, az + 1.1 - mz); // just inside the door
        WK.zones.push({ name: "Phòng PM", x0: ax, z0: az, x1: bx, z1: bz });
      }
      const pantry = { x: x1 - RBW / 2, z: GAP + 4.6, w: RBW - 1.2, d: 7.4 };
      return {
        lobbyX: x0,
        stationX: sx,
        stationZ: -st.SD / 2 - 0.4, // inside the glass, its front just behind the aisle
        room: () => null,
        yardX: pantry.x,
        yardZ: pantry.z,
        yardW: pantry.w,
        yardD: pantry.d,
        yardName: "Pantry",
        open: true,
        ceiling: H,
        pmFace: Math.PI, // out of the PM room's door, towards the aisle
        // the pods: a carpet in the team's colour, benches of two-screen seats with a low divider, the team's name above
        rooms() {
          let look = 0;
          const cat = kitProp(T, "pet");
          cat.position.set(x0 + LBW + 1.0, 0, GAP / 2 + 0.2);
          add(cat);
          for (const h of pods) {
            const rw = h.w + 1.2,
              rd = h.d + 0.8,
              rx = h.x + h.w / 2 - STEP / 2 + STEP / 2,
              rz = h.z + h.d / 2,
              hx = "#" + new THREE.Color(h.hue).lerp(new THREE.Color(0xffffff), 0.35).getHexString();
            // the pod's rug, rounded as in the draft
            const rug = new THREE.Shape(),
              rr = 0.9,
              [ux, uz] = [rw / 2, rd / 2];
            rug.moveTo(-ux + rr, -uz);
            rug.lineTo(ux - rr, -uz);
            rug.quadraticCurveTo(ux, -uz, ux, -uz + rr);
            rug.lineTo(ux, uz - rr);
            rug.quadraticCurveTo(ux, uz, ux - rr, uz);
            rug.lineTo(-ux + rr, uz);
            rug.quadraticCurveTo(-ux, uz, -ux, uz - rr);
            rug.lineTo(-ux, -uz + rr);
            rug.quadraticCurveTo(-ux, -uz, -ux + rr, -uz);
            add(
              M(
                new THREE.ShapeGeometry(rug, 4),
                toon(new THREE.Color(h.hue).lerp(new THREE.Color(0x8f97a3), 0.7).getHex()),
                [rx, 0.012, rz],
                [1, 1, 1],
                [-Math.PI / 2, 0, 0],
              ),
            );
            // the team's sign: a post at the pod's left end with a panel in the team's colour
            add(M(G.cyl, steel, [rx - rw / 2 + 0.3, 1.2, rz], [0.05, 2.4, 0.05]), B(0.08, 0.5, 1.4, rx - rw / 2 + 0.3, 1.85, rz, glow(h.hue)));
            kit.roomCenters.push({ name: h.p.proj.name, pos: new THREE.Vector3(rx, 0.6, rz), zoom: Math.min(1.5, 30 / Math.max(rw, rd)) });
            WK.zones.push({ name: h.p.proj.name, x0: rx - rw / 2, z0: rz - rd / 2, x1: rx + rw / 2, z1: rz + rd / 2 });
            roomName(h.p.proj.name, rx - rw / 2 + 0.3, 2.9, rz, hx);
            // a light panel over each bench: a plane that faces down, lit from below and unseen from the overview above
            for (let j = 0; j < Math.ceil(h.sides.length / 2); j++)
              add(M(G.plane, glow(0xf6f8ff), [rx, H - 0.04, h.z + j * PAIRD + LEAD + BENCH / 2], [rw - 1.0, 1.2, 1], [Math.PI / 2, 0, 0]));
            for (const s of h.sides) {
              const C2 = new THREE.Group(),
                span = s.at.at(-1) - STEP;
              // the front side's seats run left to right; the back side is turned round, so its first seat is on the right
              C2.position.set(h.x + STEP / 2 + (s.back ? span : 0), 0, h.z + s.z);
              C2.rotation.y = s.back ? Math.PI : 0;
              add(C2);
              C2.userData.wt = s.wt.name;
              anchors.set(s.wt.name, C2);
              s.wt.agents.forEach((a) => ((a.branch = s.wt.branch), (a.room = h.p.proj.name)));
              s.wt.agents.forEach((a, k) => {
                // the subagents sit in the same line, right beside their parent (in its own frame: it stands at s.at[k])
                // one beside, more in lines behind them
                a.helperAt = (j) => (j === 0 ? [(STEP + SUB) / 2, 0] : [((j - 1) % 3) * 1.3 - 0.65, -1.25 * (1 + Math.floor((j - 1) / 3))]);
                addAgent(T, a, C2, s.at[k], 0, false, look + k * 5);
              });
              look += 4;
              sign(`${s.wt.name}  ·  ${s.wt.branch}`, h.x + h.w / 2, 2.4, h.z + s.z + (s.back ? 0.6 : -0.6));
              s.wt.ports.forEach(([port, cmd], pi) => {
                const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                l.position.set(h.x - 1.4, 1.6 - pi * 0.5, h.z + s.z);
                add(l);
              });
            }
            // the divider between the two sides of a bench, above the desks, with a strip of light in the team's colour
            for (let j = 0; j < Math.floor(h.sides.length / 2); j++) {
              const dz = h.z + j * PAIRD + LEAD + BENCH / 2;
              add(B(h.w - 0.4, 0.34, 0.05, h.x + h.w / 2, 0.73, dz, 0xc9ccd2), B(h.w - 0.4, 0.06, 0.07, h.x + h.w / 2, 1.07, dz, glow(h.hue)));
            }
            palm(rx + rw / 2 + 0.6, rz + rd / 2 - 0.4, 1.4);
            // idle agents walk to the pantry for coffee, to the cat, and to the pantry's sofa
            spots.set(h.p.proj.name, {
              coffee: new THREE.Vector3(pantry.x + pantry.w / 2 - 1.6, 0, pantry.z - 1.0),
              cat: cat.position.clone().add(new THREE.Vector3(0, 0, 0.6)),
              catObj: cat,
              sofa: [new THREE.Vector3(pantry.x - 1.4, 0, pantry.z + pantry.d / 2 - 1.6), new THREE.Vector3(pantry.x + 0.2, 0, pantry.z + pantry.d / 2 - 1.6)],
            });
          }
          palm(x0 + LBW + 0.6, -1.8, 1.6);
          // the kanban board on its stand, facing the floor from the pantry's corner
          {
            const kx = x1 - RBW - 1.2,
              kz = GAP + 1.6,
              kanM = keep(
                "podsKanban",
                () =>
                  new THREE.MeshBasicMaterial({
                    map: tex(256, 144, (g) => {
                      g.fillStyle = "#f4f1ea";
                      g.fillRect(0, 0, 256, 144);
                      ["#7c7cf5", "#f5a524", "#3ecf8e", "#9aa3ad"].forEach((c, k) => {
                        g.fillStyle = "#e3ded4";
                        g.fillRect(6 + k * 63, 6, 57, 132);
                        g.fillStyle = c;
                        for (let n = 0; n < 4 - (k % 3); n++) g.fillRect(10 + k * 63, 14 + n * 30, 49, 24);
                      });
                    }),
                  }),
              );
            add(M(G.cyl, steel, [kx, 0.6, kz], [0.05, 1.2, 0.05]), B(1.2, 0.06, 0.7, kx, 0, kz, steel));
            const board = new THREE.Group();
            board.position.set(kx, 0, kz);
            board.rotation.y = -0.5; // turned towards the floor, as in the draft
            board.add(B(3.0, 1.75, 0.08, 0, 1.2, 0, 0x16161d), M(G.plane, kanM, [0, 2.07, 0.05], [2.85, 1.6, 1]));
            add(board);
          }
          WK.zones.push({ name: "Lối đi", x0, z0: 0, x1, z1: GAP });
          kit.roomCenters.push(meeting);
        },
        // the pantry at the front right: background sessions on a coffee break
        yard(T2, R, LWd, LDp) {
          const px = R.position.x,
            pz = R.position.z;
          add(B(LWd, 0.012, LDp, px, 0, pz, 0x8a8f7a));
          // counter along the right wall with the coffee cart and a fridge
          add(B(0.8, 1.0, LDp - 2.4, x1 - 0.5, 0, pz - 0.4, 0x2f3b3a, 0.02), B(0.9, 0.06, LDp - 2.2, x1 - 0.5, 1.0, pz - 0.4, oak));
          for (let k = 0; k < 4; k++)
            add(M(G.cyl, toon([0xf2c14e, 0xd9534f, 0x7fd6a6, 0xf5f3ee][k]), [x1 - 0.5, 1.18, pz - 1.4 + k * 0.42], [0.13, 0.3, 0.13]));
          add(B(0.9, 2.1, 0.9, x1 - 0.55, 0, pz - LDp / 2 + 0.6, 0xdfe3e6, 0.02));
          const cart = kitProp(T2, "bar");
          cart.position.set(px + LWd / 2 - 1.8, 0, pz - LDp / 2 + 0.9);
          add(cart);
          sofa(px - 0.6, pz + LDp / 2 - 0.7, Math.PI, 3.2, 0x3e7a6a);
          add(M(G.cyl, oak, [px - 2.6, 0.72, pz], [0.6, 0.05, 0.6], [0, 0, 0], 0.04), M(G.cyl, steel, [px - 2.6, 0.36, pz], [0.06, 0.72, 0.06]));
          for (const [x, z, c] of [
            [px - 3.8, pz - 2.2, 0x7c7cf5],
            [px - 2.4, pz - 2.6, 0xf5a524],
          ])
            add(M(G.sph, toon(c), [x, 0.34, z], [0.62, 0.36, 0.62], [0, 0, 0], 0.03), M(G.sph, toon(c), [x, 0.62, z - 0.3], [0.4, 0.3, 0.32])); // beanbags
          real("modern_ceiling_lamp_01", { h: 0.9 }, px - 2.6, pz, 0, H - 0.9);
          palm(px - LWd / 2 + 0.6, pz + LDp / 2 - 0.6, 1.6);
          const l = label("Pantry · chạy nền", {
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
        // the lobby at the front left: the door in the left wall, the logo, reception, the courier waiting
        lobby(T2) {
          const lz0 = GAP + 7.6,
            dz = zF - 3.0, // door
            lz = (lz0 + zF) / 2;
          add(
            B(0.12, 2.6, 2.0, x0 + 0.06, 0, dz, glow(0xcfe6ff, { transparent: true, opacity: 0.35, depthWrite: false })),
            B(0.2, 2.8, 0.14, x0 + 0.1, 0, dz - 1.1, steel),
            B(0.2, 2.8, 0.14, x0 + 0.1, 0, dz + 1.1, steel),
            B(0.2, 0.14, 2.3, x0 + 0.1, 2.7, dz, steel),
            B(2.4, 0.02, 1.8, x0 + 1.4, 0, dz, 0x3a3d46),
          );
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
          logo.scale.set(3.8, 1.2, 1);
          logo.position.set(x0 + 0.04, 2.6, lz - 1.4);
          logo.rotation.y = Math.PI / 2;
          add(logo);
          add(
            B(0.8, 1.05, 2.6, x0 + 3.6, 0, lz - 1.4, oak, 0.02),
            B(0.95, 0.06, 2.8, x0 + 3.6, 1.05, lz - 1.4, 0xfbfaf7),
            B(0.04, 0.4, 2.6, x0 + 4.02, 0.45, lz - 1.4, toon(new THREE.Color(T2.ui["--acc"]).getHex())),
          );
          palm(x0 + LBW - 1.4, zF - 1.0, 1.6);
          // a drawer cabinet behind reception, and the clock above the logo
          real("drawer_cabinet", { h: 1.6 }, x0 + 0.5, lz + 1.4, Math.PI / 2);
          real("wall_clock", { w: 0.5 }, x0 + 0.05, lz - 1.4, Math.PI / 2, 3.5);
          roomName("Sảnh · lễ tân", x0 + 4.2, 3.4, lz);
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(x0 + LBW / 2, 0.6, lz), zoom: 1.5 });
          WK.zones.push({ name: "Sảnh", x0, z0: lz0, x1: x0 + LBW, z1: zF });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, x0 + 6.2, lz + 0.6);
        },
      };
    },
  };
};
