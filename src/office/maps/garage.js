// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";

// Draft IT4 (docs/ui-sandbox/2026-11-17-office-layouts.html, "Startup trong gara"), with live data: a start-up in
// somebody's garage. A concrete floor, plank walls, joists under a low roof, string lights and bare bulbs. The roll-up
// door in the back wall is half open on the driveway; reception is a folding table just inside it. A project is a
// cluster of boards on trestles pushed together under its team's pennant; a worktree is one side of a table, an agent
// a seat with two screens and its subagents beside it. The pegboard of tools is on the back wall at the left, the
// logo banner, a bike and the whiteboard on the left wall. The home-made server shelf in the back right corner is the
// Monitor room; the sofa, the beer fridge and the pizza boxes in the front right corner are where background sessions
// sit; the PM's corner is boarded off at the front left. Projects sit in two rows, behind and in front of the aisle;
// the garage grows to hold them.
export default (kit) => {
  const { G, M, WK, addAgent, anchors, envModel, glow, hemi, kitProp, label, makeCourier, realMat, scene, spots, tex, toon } = kit;
  return {
    name: "Gara khởi nghiệp",
    hdri: "autoshop_01", // the room that lights it (public/office/hdri/)
    grade: { tint: [1.06, 1, 0.9], lift: [0.012, 0.008, 0], sat: 1.06, contrast: 1.08 }, // tungsten work lights
    env: ["steel_frame_shelves_01", "wooden_crate_01", "cardboard_box_01", "wooden_ladder", "tool_cart", "caged_hanging_light", "sofa_03", "old_tyre"],
    layout({ T, plans, st, GAP }) {
      const STEP = 2.35,
        SUB = 1.5,
        LEAD = 1.0,
        BENCH = 1.9,
        PAIRD = LEAD + BENCH + LEAD + 1.8, // a table with its chairs, and a walkway behind past the helpers' seats
        GAPH = 2.2, // between two clusters
        H = 2.9, // to the joists
        WALLZ = 3.8, // the strip along the back wall: the door, reception, the pegboard
        HUE = [0x7c7cf5, 0x2bb7a3, 0xf59e42, 0xe5669a, 0x4f8cff, 0xb8c24a];
      const slots = (wt) => {
        let x = 0;
        const at = wt.agents.map(() => {
          const here = x;
          x += STEP + SUB; // a seat beside every agent, whether its helper is there or not: no rebuild for it
          return here;
        });
        return [...at, Math.max(STEP, x)];
      };
      // a cluster in its own frame: the tables run along x from 0, the cluster goes from z = 0 to its depth
      const pods = plans.map((p, i) => {
        const wts = p.proj.worktrees,
          sides = wts.map((wt, j) => ({ wt, at: slots(wt), back: j % 2 === 1, z: 0.4 + Math.floor(j / 2) * PAIRD + LEAD + (j % 2 ? BENCH : 0) })),
          w = Math.max(...sides.map((s) => s.at.at(-1))),
          d = Math.ceil(wts.length / 2) * PAIRD - 1.0;
        return { p, hue: HUE[i % HUE.length], sides, w, d, fw: w + 1.2, fd: d + 0.8, row: i % 2 ? "front" : "back" };
      });
      const back = pods.filter((h) => h.row === "back"),
        front = pods.filter((h) => h.row === "front"),
        rowW = (l) => l.reduce((a, h) => a + h.fw, 0) + GAPH * Math.max(0, l.length - 1),
        deep = (l) => Math.max(0, ...l.map((h) => h.fd)),
        PMW = 6.6, // the PM's corner at the front left
        SOFW = 8, // the sofa corner at the front right
        W = Math.max(rowW(back) + st.SW + 3.6, rowW(front) + PMW + SOFW + 3.6, 26),
        x0 = -W / 2,
        x1 = W / 2,
        Db = Math.max(st.SD + 0.8, WALLZ + 0.8 + deep(back) + 1.2, 10),
        Df = Math.max(deep(front) + 2.2, 8.4),
        zB = -Db,
        zF = GAP + Df,
        D = zF - zB,
        zc = (zB + zF) / 2,
        sx = x1 - 0.6 - st.SW, // the Monitor corner's left edge
        doorX = (x0 + sx) / 2 + 1.5, // the roll-up door
        DW = 4.2;
      {
        let x = x0 + 1.2;
        for (const h of back) (Object.assign(h, { ox: x, oz: -1.2 - h.fd }), (x += h.fw + GAPH));
        x = x0 + 0.4 + PMW + 1.2 + (x1 - 0.4 - SOFW - 1.2 - (x0 + 0.4 + PMW + 1.2) - rowW(front)) / 2;
        for (const h of front) (Object.assign(h, { ox: x, oz: GAP + 1.0 }), (x += h.fw + GAPH));
      }
      // ── helpers ──
      const add = (...m) => kit.world.add(...m);
      const mt = (c) => (typeof c === "number" ? toon(c) : c);
      const B = (w, h, d, x, y, z, c, ink = 0) => M(G.box, mt(c), [x, y + h / 2, z], [w, h, d], [0, 0, 0], ink);
      const steel = toon(0x3a3d46),
        pine = toon(0xc79a66),
        ply = toon(0xd9c8a8);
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
      /** Plywood boards from (ax, az) to (bx, bz), `h` high, with a door gap at `at` along its length. */
      const boards = (ax, az, bx, bz, h, at = null) => {
        const alongX = az === bz,
          a0 = alongX ? ax : az,
          a1 = alongX ? bx : bz,
          seg = (s0, s1) => {
            if (s1 - s0 < 0.05) return;
            const m = (s0 + s1) / 2;
            add(B(alongX ? s1 - s0 : 0.05, h, alongX ? 0.05 : s1 - s0, alongX ? m : ax, 0, alongX ? az : m, ply, 0.02));
            add(B(alongX ? s1 - s0 : 0.08, 0.06, alongX ? 0.08 : s1 - s0, alongX ? m : ax, h, alongX ? az : m, pine)); // its top rail
          };
        if (at === null) seg(a0, a1);
        else (seg(a0, at - 0.6), seg(at + 0.6, a1));
      };
      // ── the mood and the shell ──
      scene.background = new THREE.Color(0x2a2622);
      scene.fog = new THREE.Fog(0x2a2622, 60, 130);
      hemi.color.setHex(0xffeedd);
      hemi.groundColor.setHex(0x5a4a3c);
      const plank = (w) => realMat("floor", w, H);
      add(M(G.box, realMat("concrete", W, D), [0, -0.05, zc], [W, 0.1, D]), B(W + 0.6, 0.15, D + 0.6, 0, -0.25, zc, 0x8d8a84));
      // the back wall of planks, with the opening of the roll-up door
      add(B(doorX - DW / 2 - x0 + 0.3, H, 0.3, (x0 - 0.3 + doorX - DW / 2) / 2, 0, zB - 0.15, plank(doorX - x0)));
      add(B(x1 + 0.3 - (doorX + DW / 2), H, 0.3, (x1 + 0.3 + doorX + DW / 2) / 2, 0, zB - 0.15, plank(x1 - doorX)));
      add(B(DW, H - 2.6, 0.3, doorX, 2.6, zB - 0.15, plank(DW)));
      // the door, half open: slats down to 1.5 m, daylight and the driveway under it
      const day = new THREE.MeshBasicMaterial({
        userData: { amb: "window" },
        map: tex(8, 64, (g) => {
          const gr = g.createLinearGradient(0, 0, 0, 64);
          gr.addColorStop(0, "#bfe3ff");
          gr.addColorStop(0.55, "#fff1d6");
          gr.addColorStop(0.6, "#9a958c");
          gr.addColorStop(1, "#6f6b64");
          g.fillStyle = gr;
          g.fillRect(0, 0, 8, 64);
        }),
      });
      add(M(G.plane, day, [doorX, 1.3, zB - 0.32], [DW, 2.6, 1]));
      for (let k = 0; k < 7; k++) add(B(DW + 0.1, 0.15, 0.05, doorX, 1.5 + k * 0.16, zB - 0.05, 0xcfd3d8));
      for (const s of [-1, 1]) add(B(0.12, 2.6, 0.12, doorX + (s * DW) / 2, 0, zB - 0.06, steel));
      // the left wall of planks; the front and right walls face inwards, so the overview looks through them
      add(B(0.3, H, D + 0.3, x0 - 0.15, 0, zc, plank(D)));
      add(M(G.plane, plank(D), [x1, H / 2, zc], [D, H, 1], [0, -Math.PI / 2, 0]), M(G.plane, plank(W), [0, H / 2, zF], [W, H, 1], [0, Math.PI, 0]));
      // the roof: a dark underside (the overview looks past it), string lights along the back wall, caged bulbs
      add(M(G.plane, toon(0x3a332c), [0, H + 0.25, zc], [W, D, 1], [Math.PI / 2, 0, 0]));
      const bulbM = glow(0xffd08a);
      for (let x = x0 + 0.8; x < x1 - 0.6; x += 1.2) add(M(G.sph, bulbM, [x, H - 0.25 - Math.abs(Math.sin(x * 0.7)) * 0.25, zB + 0.3], [0.07, 0.07, 0.07]));
      for (let x = x0 + 4; x < x1 - 2; x += 7) for (const z of [zB + Db / 2, GAP + Df / 2]) real("caged_hanging_light", { h: 0.6 }, x, z, 0, H - 0.6);
      // ── the back wall at the left: the pegboard of tools, a tool cart, the ladder, boxes ──
      {
        const px = x0 + 3.6;
        add(B(5.2, 2.0, 0.05, px, 0.8, zB + 0.03, 0xd9c8a8));
        for (const [dx, y, c, w, h] of [
          [-2.0, 2.3, 0xd9534f, 0.2, 1.0],
          [-1.4, 2.2, 0x3a3d46, 0.16, 1.2],
          [-0.6, 2.5, 0xf2c14e, 0.8, 0.2],
          [0.3, 2.1, 0x3a3d46, 0.2, 1.0],
          [1.0, 2.4, 0x4f8cff, 0.6, 0.6],
          [1.8, 2.0, 0x2b2b33, 0.22, 1.1],
        ])
          add(B(w, h, 0.05, px + dx, y - h, zB + 0.08, c));
        real("tool_cart", { h: 0.9 }, px - 1.2, zB + 0.8, 0.2);
        real("wooden_ladder", { h: 2.4 }, x0 + 0.4, zB + 2.4, Math.PI / 2);
        for (const [x, z, k] of [
          [x0 + 0.6, -2.4, 0],
          [x0 + 0.6, -3.1, 1],
          [x0 + 1.3, -2.6, 2],
        ])
          if (!real("cardboard_box_01", { h: 0.5 }, x, z, k * 0.7)) add(B(0.6, 0.45, 0.5, x, 0, z, 0xb08a5e));
      }
      // ── the left wall: the logo banner, a bike hung up, the whiteboard ──
      {
        const logo = new THREE.Mesh(
          G.plane,
          new THREE.MeshBasicMaterial({
            map: tex(512, 160, (g, w, h) => {
              g.fillStyle = "#1b1b22";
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
        logo.scale.set(3.6, 1.1, 1);
        logo.position.set(x0 + 0.02, 2.0, zB + 4.6);
        logo.rotation.y = Math.PI / 2;
        add(logo);
        const bike = new THREE.Group();
        bike.position.set(x0 + 0.25, 1.9, -0.6);
        bike.rotation.y = Math.PI / 2;
        add(bike);
        for (const s of [-1, 1]) bike.add(M(G.tor, toon(0x1c1c22), [s * 0.5, 0, 0], [0.34, 0.34, 0.34]));
        bike.add(B(0.9, 0.05, 0.05, 0, 0.2, 0, 0x3ecf8e));
        add(B(0.05, 1.2, 2.6, x0 + 0.03, 1.0, Math.min(zF - 1.6, GAP + 8.2), 0xf7f7f4));
      }
      // ── the PM's corner at the front left, boarded off, its door on the aisle ──
      {
        const ax = x0 + 0.4,
          bx = x0 + 0.4 + PMW,
          az = GAP + 0.8,
          bz = Math.min(zF - 0.6, GAP + 6.8),
          mx = (ax + bx) / 2,
          mz = (az + bz) / 2,
          door = bx - 1.2;
        add(B(bx - ax, 0.012, bz - az, mx, 0, mz, 0x6b5a48));
        boards(ax, az, bx, az, 2.0, door);
        boards(bx, az, bx, bz, 2.0);
        if (!real("sofa_03", { w: 2.4 }, ax + 0.6, mz, Math.PI / 2)) add(B(0.9, 0.45, 2.4, ax + 0.6, 0, mz, 0x6b4a3a, 0.03));
        add(B(1.6, 0.72, 0.8, bx - 1.4, 0, bz - 1.0, pine, 0.02));
        sign(kit.world, "Góc PM", mx, 2.6, az);
        const g = new THREE.Group();
        g.position.set(mx, 0, mz);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3(door - mx, 0, az + 1.1 - mz);
        WK.zones.push({ name: "Phòng PM", x0: ax, z0: az, x1: bx, z1: bz });
      }
      // ── the home-made server shelf in the back right corner: the Monitor room ──
      {
        for (let r = 0; r < 3; r++) {
          add(B(0.9, 0.06, 2.6, x1 - 0.6, 0.9 + r * 0.9, zB + 2.4, steel));
          for (let k = 0; k < 3; k++) {
            add(B(0.6, 0.34, 0.6, x1 - 0.6, 0.96 + r * 0.9, zB + 1.6 + k * 0.8, 0x23232b));
            add(B(0.02, 0.06, 0.3, x1 - 0.92, 1.06 + r * 0.9, zB + 1.6 + k * 0.8, glow([0x3ecf8e, 0x5ad1ff, 0xf5a524][(r + k) % 3])));
          }
        }
        for (const dz of [1.1, 3.7]) add(B(0.08, 2.8, 0.08, x1 - 0.6, 0, zB + dz, steel));
        real("steel_frame_shelves_01", { h: 2.0 }, x1 - 0.5, zB + 5.0, -Math.PI / 2);
      }
      const sofa = { x: x1 - 0.4 - SOFW / 2, z: GAP + 0.8 + 3.7, w: SOFW, d: 7.4 };
      return {
        lobbyX: doorX - 4,
        stationX: sx,
        stationZ: zB + 0.4 + st.SD / 2,
        room: () => null,
        yardX: sofa.x,
        yardZ: sofa.z,
        yardW: sofa.w,
        yardD: sofa.d,
        yardName: "Sofa",
        open: true,
        ceiling: H,
        pmFace: Math.PI,
        desk: "trestle", // boards on wooden A-frames (realDesk in scene.js)
        // the clusters: a worn rug in the team's colour, the tables, the team's pennant on a pole
        rooms() {
          let look = 0;
          const cat = kitProp(T, "pet");
          cat.position.set(doorX - 2.6, 0, GAP / 2 + 0.2);
          add(cat);
          for (const h of pods) {
            const pg = new THREE.Group();
            pg.position.set(h.ox, 0, h.oz);
            add(pg);
            const hx = "#" + new THREE.Color(h.hue).lerp(new THREE.Color(0xffffff), 0.35).getHexString();
            pg.add(B(h.fw, 0.012, h.fd, h.fw / 2, 0, h.fd / 2, new THREE.Color(h.hue).lerp(new THREE.Color(0x8a8378), 0.72).getHex()));
            // the pennant: a pole and a triangle of cloth in the team's colour
            const flag = new THREE.Shape();
            flag.moveTo(0, 0);
            flag.lineTo(1.1, -0.3);
            flag.lineTo(0, -0.6);
            pg.add(M(G.cyl, steel, [-0.3, 1.2, h.fd / 2], [0.03, 2.4, 0.03]));
            pg.add(M(new THREE.ShapeGeometry(flag), toon(h.hue, { side: THREE.DoubleSide }), [-0.3, 2.35, h.fd / 2], [1, 1, 1], [0, -0.5, 0]));
            roomName(pg, h.p.proj.name, -0.3, 2.9, h.fd / 2, hx);
            kit.roomCenters.push({
              name: h.p.proj.name,
              pos: new THREE.Vector3(h.ox + h.fw / 2, 0.6, h.oz + h.fd / 2),
              zoom: Math.min(1.5, 30 / Math.max(h.fw, h.fd)),
            });
            WK.zones.push({ name: h.p.proj.name, x0: h.ox - 0.6, z0: h.oz, x1: h.ox + h.fw, z1: h.oz + h.fd });
            for (const s of h.sides) {
              const C2 = new THREE.Group(),
                span = s.at.at(-1) - STEP;
              C2.position.set(0.6 + STEP / 2 + (s.back ? span : 0), 0, s.z);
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
              sign(pg, `${s.wt.name}  ·  ${s.wt.branch}`, 0.6 + h.w / 2, 2.3, s.z + (s.back ? 0.6 : -0.6));
              s.wt.ports.forEach(([port, cmd], pi) => {
                const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                l.position.set(0.1, 1.6 - pi * 0.5, s.z);
                pg.add(l);
              });
            }
            // a cable across the floor to the next socket
            pg.add(B(0.04, 0.02, h.fd - 0.6, h.fw + 0.3, 0, h.fd / 2, 0x1c1c22));
            spots.set(h.p.proj.name, {
              coffee: new THREE.Vector3(x1 - 1.4, 0, sofa.z - sofa.d / 2 + 1.2),
              cat: cat.position.clone().add(new THREE.Vector3(0, 0, 0.6)),
              catObj: cat,
              sofa: [new THREE.Vector3(sofa.x - 1.4, 0, sofa.z + 0.6), new THREE.Vector3(sofa.x + 0.2, 0, sofa.z + 0.6)],
            });
          }
          // a tyre and a crate against the walls
          real("old_tyre", { h: 0.25 }, x0 + 0.6, zF - 0.6, 0);
          real("wooden_crate_01", { h: 0.6 }, x1 - 0.6, -0.8, 0.3);
          WK.zones.push({ name: "Lối đi", x0, z0: 0, x1, z1: GAP });
        },
        // the sofa corner at the front right: the sofa, the beer fridge, pizza boxes, a beanbag
        yard(T2, R, LWd, LDp) {
          const px = R.position.x,
            pz = R.position.z;
          add(B(LWd, 0.012, LDp, px, 0, pz, 0x7a5a48));
          if (!real("sofa_03", { w: 3.2 }, px - 0.4, pz + LDp / 2 - 0.8, Math.PI)) add(B(3.2, 0.45, 0.9, px - 0.4, 0, pz + LDp / 2 - 0.8, 0x6b4a3a, 0.03));
          add(B(1.2, 0.4, 0.7, px - 0.4, 0, pz + 0.9, pine, 0.02));
          for (let k = 0; k < 3; k++) {
            const b = B(0.42, 0.05, 0.42, px - 0.5 + k * 0.05, 0.4 + k * 0.05, pz + 0.9, k === 2 ? 0xf1ece4 : 0xc9a67a);
            b.rotation.y = k * 0.3;
            add(b);
          }
          for (const [dx, c] of [
            [-0.8, 0x3ecf8e],
            [0.2, 0xd9534f],
          ])
            add(M(G.cyl, toon(c), [px + dx, 0.5, pz + 0.7], [0.04, 0.12, 0.04]));
          // the beer fridge with stickers
          add(B(0.8, 1.8, 0.7, x1 - 0.5, 0, pz - LDp / 2 + 0.8, 0xdfe3e6, 0.02));
          for (let k = 0; k < 4; k++)
            add(B(0.02, 0.16, 0.16, x1 - 0.91, 0.8 + (k % 2) * 0.4, pz - LDp / 2 + 0.6 + (k > 1 ? 0.3 : 0), [0xd9534f, 0xf2c14e, 0x7c7cf5, 0x3ecf8e][k]));
          add(M(G.sph, toon(0xf5a524), [px + 2.4, 0.34, pz + 0.4], [0.62, 0.36, 0.62]), M(G.sph, toon(0xf5a524), [px + 2.4, 0.62, pz + 0.1], [0.4, 0.3, 0.32]));
          const l = label("Sofa · chạy nền", { kind: "sign", size: 0.3, color: T2.ui["--text"], plate: T2.ui["--card"] + "ee", edge: T2.ui["--gold"] + "88" });
          l.position.set(0, 2.6, 0);
          R.add(l);
          kit.yard.forEach((a) => (a.room = "yard"));
          kit.yard.forEach((a, i) => addAgent(T2, a, R, -1.6 + (i % 3) * 1.6, -1.2 + Math.floor(i / 3) * 1.4, true, 40 + i));
        },
        // reception: a folding table just inside the roll-up door, the courier waiting by it
        lobby(T2) {
          const lz0 = zB + 0.3,
            lz1 = zB + WALLZ,
            lz = (lz0 + lz1) / 2;
          add(
            B(2.6, 0.05, 1.0, doorX, 0.9, lz + 0.6, 0xdfe3e6),
            B(0.06, 0.9, 0.9, doorX - 1.1, 0, lz + 0.6, steel),
            B(0.06, 0.9, 0.9, doorX + 1.1, 0, lz + 0.6, steel),
          );
          add(B(0.5, 0.34, 0.04, doorX - 0.6, 0.95, lz + 0.4, 0x16161d));
          add(B(2.4, 0.012, 1.6, doorX, 0, lz1 - 0.9, 0x4a4038)); // a doormat
          roomName(kit.world, "Cửa gara · lễ tân", doorX, 2.7, lz);
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(doorX, 0.6, lz), zoom: 1.5 });
          WK.zones.push({ name: "Sảnh", x0: doorX - DW / 2 - 1, z0: lz0, x1: doorX + DW / 2 + 1, z1: lz1 });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, doorX + 1.8, lz + 0.4);
        },
      };
    },
  };
};
