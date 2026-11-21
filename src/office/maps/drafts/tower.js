// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";

// Draft IT7 (docs/ui-sandbox/2026-11-17-office-layouts.html, "Tầng cao ốc lõi giữa"), with live data: one floor high in
// an office tower, glass on every side and the city far below. The lift core stands in the middle of the floor, its
// lift doors and the logo on the aisle; the lift lobby and reception are in front of it. Projects are pods of desks that
// hug the glass on three sides: along the back, and down the left and right sides behind the aisle, every seat by a
// window. Beside the core are the phone booths and the floor's rack room, behind it the pantry. In front, the corner
// office at the front right is the Monitor room, the lounge at the front left looks over the city and holds the
// background sessions, and the PM room is between the lounge and the lobby. More projects add pods along the sides;
// the floor grows to hold them.
export default (kit) => {
  const { G, M, WK, addAgent, anchors, envModel, glow, hemi, keep, kitProp, label, makeCourier, plant, realMat, scene, spots, tex, toon } = kit;
  return {
    name: "Tầng cao ốc",
    hdri: "cayley_interior", // the room that lights it (public/office/hdri/)
    grade: { tint: [0.96, 1, 1.05], lift: [0, 0.004, 0.01], sat: 0.96, contrast: 1.1 }, // cool glass high-rise
    env: ["potted_plant_02", "modern_ceiling_lamp_01", "sofa_03", "mid_century_lounge_chair", "coffee_table_round_01", "drawer_cabinet", "wall_clock"],
    layout({ T, plans, st, GAP }) {
      const STEP = 2.35, // an agent's two-screen seat along a bench
        SUB = 1.5, // a subagent's desk beside it
        LEAD = 1.0,
        BENCH = 1.9,
        PAIRD = LEAD + BENCH + LEAD + 1.0,
        GAPH = 2.4, // between two pods on one side
        H = 3.2, // floor to ceiling
        MG = 1.0, // from the glass to the pods
        CC = 10, // the lift core, across
        CD = 7, // and deep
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
      // a pod in its own frame: the bench runs along x from 0, the window is at z = 0 and the room goes in along +z
      const pods = plans.map((p, i) => {
        const wts = p.proj.worktrees,
          sides = wts.map((wt, j) => ({ wt, at: slots(wt), back: j % 2 === 1, z: 0.4 + Math.floor(j / 2) * PAIRD + LEAD + (j % 2 ? BENCH : 0) })),
          w = Math.max(...sides.map((s) => s.at.at(-1)));
        const d = Math.ceil(wts.length / 2) * PAIRD - 1.0;
        return { p, hue: HUE[i % HUE.length], sides, w, d, fw: w + 1.2, fd: d + 0.8, side: ["N", "W", "E"][i % 3] };
      });
      const on = (s) => pods.filter((h) => h.side === s),
        len = (l) => l.reduce((a, h) => a + h.fw, 0) + GAPH * Math.max(0, l.length - 1),
        deep = (l) => Math.max(0, ...l.map((h) => h.fd)),
        dW = deep(on("W")),
        dE = deep(on("E")),
        dN = deep(on("N")),
        mid = CC + 2 * 3.8, // the core with the booths on its left and the rack room on its right
        // in front: the lounge, the PM room, the lobby round the core's axis, the Monitor room
        halfL = MG + 8 + 0.8 + 6.6 + 0.6 + 6,
        halfR = 6 + 0.8 + st.SW + 0.6 + MG,
        W = 2 * Math.max(halfL, halfR, MG + dW + 1.5 + len(on("N")) / 2, MG + dE + 1.5 + len(on("N")) / 2, MG + Math.max(dW, dE) + 1.2 + mid / 2),
        Db = Math.max(1.4 + CD + 3.2 + dN + MG, 1.8 + Math.max(len(on("W")), len(on("E"))) + MG, 14),
        Df = Math.max(st.SD + 1.6, 9.5),
        x0 = -W / 2,
        x1 = W / 2,
        zB = -Db,
        zF = GAP + Df,
        D = zF - zB,
        zc = (zB + zF) / 2,
        coreZ0 = -1.4 - CD; // the core's back
      // where each pod stands: its frame's origin and its turn
      {
        let x = -len(on("N")) / 2;
        for (const h of on("N")) (Object.assign(h, { ox: x, oz: zB + MG, ry: 0 }), (x += h.fw + GAPH));
        let z = -1.8;
        for (const h of on("W")) (Object.assign(h, { ox: x0 + MG, oz: z, ry: Math.PI / 2 }), (z -= h.fw + GAPH));
        z = -1.8;
        for (const h of on("E")) (Object.assign(h, { ox: x1 - MG, oz: z - h.fw, ry: -Math.PI / 2 }), (z -= h.fw + GAPH));
      }
      /** A point of pod `h`'s frame in the world. */
      const toWorld = (h, lx, lz) => {
        const c = Math.cos(h.ry),
          s = Math.sin(h.ry);
        return [h.ox + lx * c + lz * s, h.oz - lx * s + lz * c];
      };
      // ── helpers ──
      const add = (...m) => kit.world.add(...m);
      const mt = (c) => (typeof c === "number" ? toon(c) : c);
      const B = (w, h, d, x, y, z, c, ink = 0) => M(G.box, mt(c), [x, y + h / 2, z], [w, h, d], [0, 0, 0], ink);
      const steel = toon(0x3a3d46),
        slab = toon(0xe4e9ee),
        oak = toon(0xc9a77c),
        gl = glow(0xd6ecff, { transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide });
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
      const palm = (x, z, k = 1.6) => {
        if (real("potted_plant_02", { h: 0.7 + k * 0.3 }, x, z, x + z)) return;
        const pl = plant(T);
        pl.scale.setScalar(0.75 + k * 0.2);
        pl.position.set(x, 0, z);
        add(pl);
      };
      /** A glass room from (ax, az) to (bx, bz) with a door gap in side `door` ("n", "s", "e", "w") at `at`. */
      const glassRoom = (ax, az, bx, bz, h, door, at, floor) => {
        const dw = 1.4;
        if (floor !== undefined) add(B(bx - ax, 0.02, bz - az, (ax + bx) / 2, 0, (az + bz) / 2, floor));
        const pane = (x0p, z0p, x1p, z1p) => {
          const along = Math.hypot(x1p - x0p, z1p - z0p);
          if (along < 0.05) return;
          add(B(x1p === x0p ? 0.06 : along, h, z1p === z0p ? 0.06 : along, (x0p + x1p) / 2, 0, (z0p + z1p) / 2, gl));
          add(B(x1p === x0p ? 0.1 : along, 0.1, z1p === z0p ? 0.1 : along, (x0p + x1p) / 2, h, (z0p + z1p) / 2, steel));
        };
        const side = (s, x0p, z0p, x1p, z1p) => {
          if (door !== s) return pane(x0p, z0p, x1p, z1p);
          if (x0p === x1p) (pane(x0p, z0p, x1p, at - dw / 2), pane(x0p, at + dw / 2, x1p, z1p));
          else (pane(x0p, z0p, at - dw / 2, z1p), pane(at + dw / 2, z0p, x1p, z1p));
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
      // ── the mood: a high floor in daylight, the sky round it ──
      scene.background = new THREE.Color(0x8fc4f0);
      scene.fog = new THREE.Fog(0xbfe0f8, 90, 190);
      hemi.color.setHex(0xffffff);
      hemi.groundColor.setHex(0xb8c8d8);
      // carpet tiles, the ceiling's tiles, the slab under the floor
      add(M(G.box, realMat("carpet", W, D), [0, -0.05, zc], [W, 0.1, D]), B(W + 0.6, 0.5, D + 0.6, 0, -0.6, zc, slab));
      add(M(G.plane, realMat("ceiling", W, D), [0, H, zc], [W, D, 1], [Math.PI / 2, 0, 0]));
      // ── outside: the tower below this floor, its slabs, the city round it and a few clouds. A backdrop: the overview
      // frames the floor without it, and nobody walks there ──
      const backdrop = new THREE.Group();
      kit.world.userData.backdrop = backdrop;
      add(backdrop);
      backdrop.add(B(W + 0.4, 40, D + 0.4, 0, -40.6, zc, 0x6fa4cf));
      for (let k = 0; k < 9; k++) backdrop.add(B(W + 0.9, 0.5, D + 0.9, 0, -0.6 - k * 4.2, zc, slab));
      for (let k = 0; k <= Math.round(W / 4); k++) backdrop.add(B(0.16, 40, 0.16, x0 + (k * W) / Math.round(W / 4), -40.6, zF + 0.22, slab));
      for (let k = 0; k <= Math.round(D / 4); k++) backdrop.add(B(0.16, 40, 0.16, x1 + 0.22, -40.6, zB + (k * D) / Math.round(D / 4), slab));
      {
        const cols = [0x9fb8cf, 0xb4c7d8, 0x8faac4, 0xc4d2df].map((c) => toon(c)),
          band = toon(0x6f8fae),
          cloud = glow(0xffffff);
        let sd = 5;
        const r = () => (sd = (sd * 1664525 + 1013904223) >>> 0) / 4294967296;
        for (let k = 0; k < 46; k++) {
          const a = r() * Math.PI * 2,
            rad = Math.max(W, D) / 2 + 14 + r() * 70,
            w = 8 + r() * 8,
            h = 10 + r() * 40,
            x = Math.cos(a) * rad,
            z = zc + Math.sin(a) * rad;
          if (x > W / 2 && z > zF) continue; // the corner the overview looks from stays clear
          backdrop.add(B(w, h, w, x, -46, z, cols[k % 4]));
          for (let f = 2; f < h - 1; f += 2.6) backdrop.add(B(w + 0.06, 0.45, w + 0.06, x, -46 + f, z, band));
        }
        for (let k = 0; k < 9; k++) {
          const a = r() * Math.PI * 2,
            rad = Math.max(W, D) / 2 + 20 + r() * 50,
            y = -20 + r() * 14;
          for (let c = 0; c < 4; c++)
            backdrop.add(M(G.sph, cloud, [Math.cos(a) * rad + c * 4, y + r(), zc + Math.sin(a) * rad], [4 + r() * 3, 1.6 + r() * 0.8, 3 + r() * 2]));
        }
      }
      // ── the curtain wall: full height at the back and on the left, a waist-high glass rail at the front and on the right,
      // where the overview looks in ──
      const curtain = (ax, az, bx, bz, h) => {
        const along = Math.hypot(bx - ax, bz - az),
          alongX = az === bz;
        add(
          B(
            alongX ? along : 0.06,
            h,
            alongX ? 0.06 : along,
            (ax + bx) / 2,
            0,
            (az + bz) / 2,
            glow(0xbfe3ff, { transparent: true, opacity: h > 2 ? 0.16 : 0.25, depthWrite: false, side: THREE.DoubleSide }),
          ),
        );
        add(B(alongX ? along + 0.2 : 0.2, 0.2, alongX ? 0.2 : along + 0.2, (ax + bx) / 2, h, (az + bz) / 2, steel));
        if (h > 2)
          for (let k = 0; k <= Math.floor(along / 2.5); k++)
            add(B(0.1, h, 0.12, alongX ? Math.min(ax, bx) + k * 2.5 : ax, 0, alongX ? az : Math.min(az, bz) + k * 2.5, steel));
      };
      curtain(x0, zB, x1, zB, H);
      curtain(x0, zB, x0, zF, H);
      curtain(x0, zF, x1, zF, 1.0);
      curtain(x1, zB, x1, zF, 1.0);
      // ── the lift core in the middle: plaster, four lift doors and the logo facing the aisle ──
      add(B(CC, H, CD, 0, 0, coreZ0 + CD / 2, realMat("plaster", CC, H)));
      for (const s of [-1, 1]) {
        add(B(2.4, 2.6, 0.08, s * 2.6, 0, -1.36, 0x8d95a6));
        for (const t of [-1, 1]) add(B(1.0, 2.5, 0.04, s * 2.6 + t * 0.55, 0, -1.3, 0xcfd6dc));
        add(B(0.5, 0.16, 0.04, s * 2.6, 2.75, -1.3, glow(0xf5a524)));
      }
      const logo = new THREE.Mesh(
        G.plane,
        new THREE.MeshBasicMaterial({
          map: tex(512, 160, (g, w, h) => {
            g.fillStyle = T.ui["--card"];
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
      logo.scale.set(2.6, 0.8, 1);
      logo.position.set(0, 2.0, -1.28);
      add(logo);
      // ── beside the core: two phone booths on the left, the floor's rack room in glass on the right ──
      for (const [k, hue] of [
        [0, 0x7c7cf5],
        [1, 0x2bb7a3],
      ]) {
        const bx = -CC / 2 - 1.4,
          bz = -3.2 - k * 2.2;
        add(B(1.7, 0.1, 1.7, bx, 0, bz, 0x2b2b33), B(0.1, 2.3, 1.7, bx + 0.8, 0, bz, 0x2b2b33), B(1.7, 0.1, 1.7, bx, 2.3, bz, 0x2b2b33));
        for (const sd of [-1, 1]) add(B(1.7, 2.3, 0.1, bx, 0, bz + sd * 0.8, hue));
        add(
          B(0.04, 2.2, 1.5, bx - 0.82, 0.1, bz, gl),
          M(G.cyl, toon(0x3a3a46), [bx + 0.2, 0.4, bz], [0.24, 0.6, 0.24]),
          B(0.4, 0.06, 1.2, bx + 0.5, 1.1, bz, oak),
        );
      }
      {
        const ax = CC / 2 + 0.6,
          bx = CC / 2 + 3.6;
        glassRoom(ax, coreZ0, bx, -1.6, 2.8, "s", ax + 1.5, 0x1c2233);
        const rackM = keep(
          "towerRack",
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
                }
              }),
            }),
        );
        for (let z = coreZ0 + 0.8; z < -2.4; z += 1.1)
          add(
            B(1.0, 2.2, 1.0, bx - 0.7, 0, z, 0x1a1c22),
            M(G.plane, rackM, [bx - 1.21, 1.1, z], [0.9, 2.0, 1], [0, -Math.PI / 2, 0]),
            B(1.02, 0.07, 1.02, bx - 0.7, 2.2, z, glow(0x5ad1ff)),
          );
        sign(kit.world, "Tủ rack tầng", (ax + bx) / 2, 3.0, (coreZ0 - 1.6) / 2);
      }
      // ── the pantry behind the core: a counter, the coffee machine, a fridge ──
      {
        const pz = coreZ0 - 1.2;
        add(B(5.4, 1.0, 0.9, 0, 0, pz, 0x2f3b3a, 0.02), B(5.6, 0.08, 1.0, 0, 1.0, pz, 0xdcc7a3), B(0.7, 0.7, 0.55, -1.8, 1.08, pz, 0x23232b));
        for (let k = 0; k < 4; k++) add(M(G.cyl, toon([0xf2c14e, 0xd9534f, 0x7fd6a6, 0xf5f3ee][k]), [-0.6 + k * 0.42, 1.23, pz], [0.13, 0.3, 0.13]));
        add(B(1.2, 2.3, 1.0, 3.4, 0, pz, 0xdfe3e6, 0.02));
      }
      // ── the PM room at the front, between the lounge and the lobby, its door on the aisle ──
      {
        const ax = -6 - 0.6 - 6.6,
          bx = -6 - 0.6,
          az = GAP + 0.8,
          bz = Math.min(zF - 1.2, GAP + 7.2),
          mx = (ax + bx) / 2,
          mz = (az + bz) / 2,
          door = bx - 1.4;
        glassRoom(ax, az, bx, bz, 2.8, "n", door, 0x556b5d);
        if (real("mid_century_lounge_chair", { h: 1.0 }, ax + 0.9, mz - 0.9, Math.PI / 2 + 0.4))
          real("mid_century_lounge_chair", { h: 1.0 }, ax + 0.9, mz + 0.9, Math.PI / 2 - 0.4);
        if (!real("coffee_table_round_01", { w: 0.9 }, ax + 2.1, mz)) add(B(0.9, 0.4, 0.9, ax + 2.1, 0, mz, oak, 0.03));
        add(B(1.6, 0.72, 0.8, bx - 1.2, 0, bz - 1.2, oak, 0.02));
        sign(kit.world, "Phòng PM", mx, 3.1, az);
        const g = new THREE.Group();
        g.position.set(mx, 0, mz);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3(door - mx, 0, az + 1.1 - mz);
        WK.zones.push({ name: "Phòng PM", x0: ax, z0: az, x1: bx, z1: bz });
      }
      // ── the corner office at the front right: the Monitor room in glass, its door on the aisle ──
      const sx = x1 - MG - 0.6 - st.SW; // the Monitor room's left edge
      glassRoom(sx - 0.3, GAP + 0.6, sx + st.SW + 0.3, GAP + 0.6 + st.SD, 2.8, "n", sx + 1.2);
      const lounge = { x: x0 + MG + 4.2, z: GAP + 0.8 + 3.8, w: 8, d: 7.4 };
      return {
        lobbyX: -6,
        stationX: sx,
        stationZ: GAP + 0.6 + st.SD / 2,
        room: () => null,
        yardX: lounge.x,
        yardZ: lounge.z,
        yardW: lounge.w,
        yardD: lounge.d,
        yardName: "Lounge",
        open: true,
        ceiling: H,
        pmFace: Math.PI, // out of the PM room's door, towards the aisle
        street: false,
        // the pods along the glass: a rug in the team's colour, benches of two-screen seats with a lit divider, the
        // team's sign on a post, a light panel over each bench
        rooms() {
          let look = 0;
          const cat = kitProp(T, "pet");
          cat.position.set(-CC / 2 - 2.2, 0, GAP / 2 + 0.2);
          add(cat);
          for (const h of pods) {
            const pg = new THREE.Group();
            pg.position.set(h.ox, 0, h.oz);
            pg.rotation.y = h.ry;
            add(pg);
            const P = (w, hh, d, x, y, z, c) => pg.add(B(w, hh, d, x, y, z, c)),
              hx = "#" + new THREE.Color(h.hue).lerp(new THREE.Color(0xffffff), 0.35).getHexString();
            // the rug, rounded
            const rug = new THREE.Shape(),
              rr = 0.9,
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
                toon(new THREE.Color(h.hue).lerp(new THREE.Color(0x8f97a3), 0.7).getHex()),
                [ux, 0.012, uz],
                [1, 1, 1],
                [-Math.PI / 2, 0, 0],
              ),
            );
            // the team's sign on a post at the pod's start, and its name
            pg.add(M(G.cyl, steel, [0.3, 1.2, h.fd / 2], [0.05, 2.4, 0.05]));
            P(0.08, 0.5, 1.4, 0.3, 1.85, h.fd / 2, glow(h.hue));
            roomName(pg, h.p.proj.name, 0.3, 2.9, h.fd / 2, hx);
            const [c0x, c0z] = toWorld(h, 0, 0),
              [c1x, c1z] = toWorld(h, h.fw, h.fd);
            const zx0 = Math.min(c0x, c1x),
              zx1 = Math.max(c0x, c1x),
              zz0 = Math.min(c0z, c1z),
              zz1 = Math.max(c0z, c1z);
            kit.roomCenters.push({
              name: h.p.proj.name,
              pos: new THREE.Vector3((zx0 + zx1) / 2, 0.6, (zz0 + zz1) / 2),
              zoom: Math.min(1.5, 30 / Math.max(h.fw, h.fd)),
            });
            WK.zones.push({ name: h.p.proj.name, x0: zx0, z0: zz0, x1: zx1, z1: zz1 });
            for (let j = 0; j < Math.ceil(h.sides.length / 2); j++)
              pg.add(M(G.plane, glow(0xf6f8ff), [h.fw / 2, H - 0.04, 0.4 + j * PAIRD + LEAD + BENCH / 2], [h.fw - 1.0, 1.2, 1], [Math.PI / 2, 0, 0]));
            for (const s of h.sides) {
              const C2 = new THREE.Group(),
                span = s.at.at(-1) - STEP;
              // the front side's seats run along +x; the back side is turned round, so its first seat is at the far end
              C2.position.set(0.6 + STEP / 2 + (s.back ? span : 0), 0, s.z);
              C2.rotation.y = s.back ? Math.PI : 0;
              pg.add(C2);
              C2.userData.wt = s.wt.name;
              anchors.set(s.wt.name, C2);
              s.wt.agents.forEach((a) => ((a.branch = s.wt.branch), (a.room = h.p.proj.name)));
              s.wt.agents.forEach((a, k) => {
                // one beside, more in lines behind them
                a.helperAt = (j) => (j === 0 ? [(STEP + SUB) / 2, 0] : [((j - 1) % 3) * 1.3 - 0.65, -1.25 * (1 + Math.floor((j - 1) / 3))]);
                addAgent(T, a, C2, s.at[k], 0, false, look + k * 5);
              });
              look += 4;
              sign(pg, `${s.wt.name}  ·  ${s.wt.branch}`, 0.6 + h.w / 2, 2.4, s.z + (s.back ? 0.6 : -0.6));
              s.wt.ports.forEach(([port, cmd], pi) => {
                const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                l.position.set(0.1, 1.6 - pi * 0.5, s.z);
                pg.add(l);
              });
            }
            for (let j = 0; j < Math.floor(h.sides.length / 2); j++) {
              const dz = 0.4 + j * PAIRD + LEAD + BENCH / 2;
              P(h.w - 0.4, 0.34, 0.05, 0.6 + h.w / 2, 0.73, dz, 0xc9ccd2);
              P(h.w - 0.4, 0.06, 0.07, 0.6 + h.w / 2, 1.07, dz, glow(h.hue));
            }
            spots.set(h.p.proj.name, {
              coffee: new THREE.Vector3(1.2, 0, coreZ0 - 2.2),
              cat: cat.position.clone().add(new THREE.Vector3(0, 0, 0.6)),
              catObj: cat,
              sofa: [new THREE.Vector3(lounge.x - 1.4, 0, lounge.z + lounge.d / 2 - 1.6), new THREE.Vector3(lounge.x + 0.2, 0, lounge.z + lounge.d / 2 - 1.6)],
            });
          }
          // between the left pods and the booths: a high table for a quick talk, stools round it, plants by it
          {
            const tx = (x0 + MG + dW - CC / 2 - 2.4) / 2,
              tz = (coreZ0 - 1.4) / 2;
            add(B(2.6, 0.06, 0.9, tx, 1.02, tz, oak, 0.02), M(G.cyl, steel, [tx, 0.51, tz], [0.07, 1.02, 0.07]), B(1.2, 0.04, 0.6, tx, 0, tz, steel));
            for (const [dx, dz] of [
              [-0.8, -0.8],
              [0.8, -0.8],
              [-0.8, 0.8],
              [0.8, 0.8],
            ])
              add(M(G.cyl, toon(0x3a3d46), [tx + dx, 0.38, tz + dz], [0.2, 0.06, 0.2]), M(G.cyl, steel, [tx + dx, 0.19, tz + dz], [0.03, 0.38, 0.03]));
            palm(tx - 2.2, tz - 1.6, 1.4);
            palm(tx + 2.2, tz + 1.6, 1.4);
          }
          // plants in the corners of the glass
          for (const [x, z] of [
            [x0 + 0.7, zB + 0.7],
            [x1 - 0.7, zB + 0.7],
            [x0 + 0.7, -1.2],
            [x1 - 0.7, -1.2],
            [x1 - 0.7, zF - 0.7],
          ])
            palm(x, z, 1.5);
          WK.zones.push({ name: "Lối đi", x0, z0: 0, x1, z1: GAP });
        },
        // the lounge at the front left: sofas facing the glass and the city, the background sessions
        yard(T2, R, LWd, LDp) {
          const px = R.position.x,
            pz = R.position.z;
          add(B(LWd, 0.012, LDp, px, 0, pz, 0x556b7a));
          for (const [dx, dz, ry] of [
            [-LWd / 2 + 0.8, 0, Math.PI / 2],
            [0.2, LDp / 2 - 0.9, Math.PI],
          ])
            if (!real("sofa_03", { w: 3.0 }, px + dx, pz + dz, ry)) add(B(3.0, 0.4, 0.9, px + dx, 0.1, pz + dz, 0x7f9bb5, 0.03));
          if (!real("coffee_table_round_01", { w: 1.0 }, px - 0.6, pz + 0.6)) add(B(1.0, 0.4, 1.0, px - 0.6, 0, pz + 0.6, oak, 0.03));
          const cart = kitProp(T2, "bar");
          cart.position.set(px + LWd / 2 - 1.0, 0, pz - LDp / 2 + 0.9);
          add(cart);
          real("modern_ceiling_lamp_01", { h: 0.8 }, px - 0.6, pz + 0.6, 0, H - 0.8);
          const l = label("Lounge · chạy nền", {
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
        // the lift lobby in front of the core: reception facing the lifts, the courier waiting
        lobby(T2) {
          const lz0 = GAP + 0.3,
            lz1 = zF - 0.8,
            lz = (lz0 + lz1) / 2;
          add(B(12, 0.012, lz1 - lz0, 0, 0, lz, 0xd9d4ca));
          add(B(3.2, 1.05, 0.8, 0, 0, lz + 0.4, oak, 0.02), B(3.4, 0.06, 0.95, 0, 1.05, lz + 0.4, 0xfbfaf7));
          add(B(3.2, 0.04, 0.04, 0, 0.45, lz + 0.0, toon(new THREE.Color(T2.ui["--acc"]).getHex())));
          real("drawer_cabinet", { h: 1.2 }, 2.8, lz1 - 0.6);
          real("wall_clock", { w: 0.5 }, 0, -1.28, 0, 2.6);
          palm(-5.2, lz1 - 0.6);
          palm(5.2, lz1 - 0.6);
          roomName(kit.world, "Sảnh thang máy · lễ tân", 0, 3.4, lz);
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(0, 0.6, lz), zoom: 1.5 });
          WK.zones.push({ name: "Sảnh", x0: -6, z0: lz0, x1: 6, z1: lz1 });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, -2.4, lz + 1.4);
        },
      };
    },
  };
};
