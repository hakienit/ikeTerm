// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";

// The company office of the game (docs/ui-sandbox/2026-11-21-office-game-world.html, master plan phase D): one building
// whose rooms each have a job. At the back, the CEO's office (the player's room: approvals and the company's numbers),
// the project war room (a board of every department's state; it opens when the company grows) and the server / AI
// operations room (the Monitor sessions among the racks). In the middle, the departments: one per project, its teams
// (worktrees) on benches. At the front, by the street, the cafeteria (background sessions and idle agents), the lobby
// with the main door, and the glass meeting room. Shop decorations (phase D4) stand at the spots in `decor`.
// the company office stands in central Da Nang (world/city.js, master plan H5)
const CITY = "danang";
export default (kit) => {
  const { G, M, WK, addAgent, realMat, anchors, envModel, glow, hemi, keep, kitProp, label, makeCourier, plant, scene, spot, spots, tex, toon } = kit;
  return {
    name: "Công ty",
    hdri: "artist_workshop",
    grade: { tint: [0.99, 1, 1.03], lift: [0, 0, 0.006], sat: 1.04, contrast: 1.06 }, // daylight through the street front
    env: [
      "mid_century_lounge_chair",
      "coffee_table_round_01",
      "modern_coffee_table_01",
      "modern_coffee_table_02",
      "modern_arm_chair_01",
      "potted_plant_04",
      "steel_frame_shelves_01",
      "desk_lamp_arm_01",
      "potted_plant_02",
      "modern_ceiling_lamp_01",
      "modern_wooden_cabinet",
      "projector_screen",
      "wall_clock",
      "office_notepads",
      "binder_notebook",
      "book_encyclopedia_set_01",
      "korean_fire_extinguisher_01",
      "fire_alarm",
      "modular_street_seating",
      "fire_hydrant",
    ],
    layout({ T, plans, st, GAP }) {
      const seats = (WK.seats = { world: kit.world, list: [] }).list; // where the player can sit (walk/pose.js): x, z, facing, seat height
      const npc = []; // people who are not agents (life/npcs.js): the street and the lobby add them as they are built
      const STEP = 2.35, // an agent's seat along a bench (two screens)
        SUB = 1.5, // a subagent's one-screen desk, beside its parent's
        LEAD = 1.0, // from a department's edge to the first row of sitters
        BENCH = 1.9, // from one side's sitters to the other's: two desks back to back
        PAIRD = LEAD + BENCH + LEAD + 1.0, // a bench with its chairs and the walkway behind it
        GAPH = 2.6, // between two departments
        WALK = 2.4, // the corridor between the departments and the rooms
        H = 3.2, // ceiling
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
      // each department: worktrees in pairs, one bench per pair; the first of a pair faces the front, the second the back
      const deps = plans.map((p, i) => {
        const wts = p.proj.worktrees,
          sides = wts.map((wt, j) => ({ wt, at: slots(wt), back: j % 2 === 1, z: Math.floor(j / 2) * PAIRD + LEAD + (j % 2 ? BENCH : 0) })),
          w = Math.max(...sides.map((s) => s.at.at(-1)));
        return { p, hue: HUE[i % HUE.length], sides, w, d: Math.ceil(wts.length / 2) * PAIRD - 1.0 };
      });
      const back = deps.filter((_, i) => i % 2 === 0),
        front = deps.filter((_, i) => i % 2 === 1),
        rowW = (l) => l.reduce((a, h) => a + h.w + GAPH, 0),
        CEOW = 12, // the CEO's office
        SRVW = Math.max(st.SW + 4.6, 12), // the server room round the Monitor desks
        W = Math.max(rowW(back) + 6, rowW(front) + 6, CEOW + 14 + SRVW, 42),
        dBP = Math.max(5, ...back.map((h) => h.d + 1.4)), // the back departments, from -dBP to -1.4
        dFP = Math.max(5, ...front.map((h) => h.d + 1.4)), // the front departments, from GAP + 1.4 to GAP + dFP
        RD = Math.max(8.5, st.SD + 2.4), // the back rooms' depth
        FD = 11, // the front rooms' depth
        zRB = -dBP - WALK, // the back rooms' glass front
        zB = zRB - RD, // the back wall
        zRF = GAP + dFP + WALK, // the front rooms' back edge
        zF = zRF + FD, // the street front
        x0 = -W / 2,
        x1 = W / 2,
        D = zF - zB,
        zc = (zB + zF) / 2,
        FW = W / 3; // each front room's width
      let cx = -rowW(back) / 2 + GAPH / 2;
      for (const h of back) {
        h.x = cx;
        h.z = -1.4 - h.d;
        cx += h.w + GAPH;
      }
      cx = -rowW(front) / 2 + GAPH / 2;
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
        walnut = toon(0x6b4a33),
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
        return l;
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
        if (real("potted_plant_02", { h: 0.7 + k * 0.3 }, x, z, x + z)) return;
        const pl = plant(T);
        pl.scale.setScalar(0.75 + k * 0.2);
        pl.position.set(x, 0, z);
        add(pl);
      };
      // ── modern furniture, drawn (master plan H4): one palette (light oak, white, charcoal, a green accent), one kind
      // of leg (slim black steel). The scanned classical pieces (the chesterfield sofa, the block seats) are gone. ──
      const CHAR = 0x4a4f58, // charcoal fabric
        WHITE = 0xf4f2ec,
        LEG = toon(0x1d1f23);
      /** A group at (x, z) turned by ry, added to the floor. */
      const grp = (x, z, ry = 0) => {
        const g = new THREE.Group();
        g.position.set(x, 0, z);
        g.rotation.y = ry;
        add(g);
        return g;
      };
      /** A modular sofa `len` long, its back at -z: seat modules, back cushions, a low arm each end, an accent pillow; `chaise` (m) turns one end into an L. */
      const sofa = (x, z, ry, len, c = CHAR, chaise = 0) => {
        const g = grp(x, z, ry),
          n = Math.max(2, Math.round(len / 0.85)),
          mw = len / n;
        for (let k = 0; k < n; k++) {
          const lx = -len / 2 + mw * (k + 0.5); // each module a seat, facing the sofa's front
          seats.push({ x: x + Math.cos(ry) * lx + Math.sin(ry) * 0.12, z: z - Math.sin(ry) * lx + Math.cos(ry) * 0.12, ry, h: 0.42 });
        }
        g.add(B(len, 0.1, 0.9, 0, 0.06, 0, LEG)); // the plinth
        for (let k = 0; k < n; k++) {
          const mx = -len / 2 + mw * (k + 0.5);
          g.add(B(mw - 0.03, 0.26, 0.86, mx, 0.16, 0.02, c, 0.03), B(mw - 0.06, 0.36, 0.2, mx, 0.42, -0.33, c, 0.03));
        }
        for (const sd of [-1, 1]) g.add(B(0.14, 0.46, 0.9, sd * (len / 2 + 0.07), 0.16, 0, c, 0.03));
        g.add(B(0.4, 0.34, 0.14, -len / 2 + 0.4, 0.44, -0.16, 0x58b36a, 0.02)); // the accent pillow
        if (chaise) g.add(B(mw, 0.1, chaise, len / 2 - mw / 2, 0.06, 0.45 + chaise / 2, LEG), B(mw - 0.03, 0.26, chaise, len / 2 - mw / 2, 0.16, 0.45 + chaise / 2, c, 0.03));
        return g;
      };
      /** A chair facing +z at ry 0: a shell seat and back on a slim sled frame. */
      const chair = (x, z, ry, c = CHAR) => {
        const g = grp(x, z, ry);
        seats.push({ x, z, ry, h: 0.47 });
        g.add(B(0.46, 0.05, 0.44, 0, 0.44, 0, c, 0.02), B(0.44, 0.42, 0.05, 0, 0.5, -0.21, c, 0.02));
        for (const sd of [-1, 1]) g.add(B(0.03, 0.44, 0.03, sd * 0.2, 0, 0.18, LEG), B(0.03, 0.44, 0.03, sd * 0.2, 0, -0.18, LEG), B(0.03, 0.03, 0.44, sd * 0.2, 0, 0, LEG));
        return g;
      };
      /** A bar stool: a round seat on one steel post with a foot ring. */
      const stool = (x, z, c = CHAR) =>
        add(M(G.cyl, mt(c), [x, 0.74, z], [0.19, 0.06, 0.19]), M(G.cyl, LEG, [x, 0.37, z], [0.025, 0.74, 0.025]), M(G.cyl, LEG, [x, 0.01, z], [0.2, 0.02, 0.2]), M(G.cyl, LEG, [x, 0.3, z], [0.15, 0.015, 0.15]));
      /** A meeting table `len` long along x with its chairs: oak top, a black steel frame, `n` chairs a side and one at each end. */
      const meetTable = (mx, mz, len, n) => {
        const top = B(len, 0.05, 1.3, mx, 0.71, mz, oak, 0.02);
        add(top, B(len - 0.9, 0.04, 0.06, mx, 0.67, mz, LEG));
        for (const sd of [-1, 1]) add(B(0.06, 0.67, 1.0, mx + sd * (len / 2 - 0.5), 0, mz, LEG));
        for (let k = 0; k < n; k++) for (const sd of [-1, 1]) chair(mx - len / 2 + (len / n) * (k + 0.5), mz + sd * 1.0, sd > 0 ? Math.PI : 0);
        for (const sd of [-1, 1]) chair(mx + sd * (len / 2 + 0.38), mz, (-sd * Math.PI) / 2);
        return top;
      };
      /** A one-person phone booth, its glass door at +z of ry 0: a dark frame, an acoustic back in a colour, a shelf and a stool. */
      const booth = (x, z, ry, c) => {
        const g = grp(x, z, ry);
        g.add(B(1.3, 0.08, 1.3, 0, 2.3, 0, LEG), B(1.3, 0.04, 1.3, 0, 0, 0, 0x3a3d46)); // roof and floor
        g.add(B(1.3, 2.3, 0.06, 0, 0, -0.62, c, 0.02)); // the acoustic back
        for (const sd of [-1, 1]) g.add(B(0.06, 2.3, 1.3, sd * 0.62, 0, 0, gl), B(0.07, 2.3, 0.07, sd * 0.62, 0, 0.62, LEG), B(0.07, 2.3, 0.07, sd * 0.62, 0, -0.62, LEG));
        g.add(B(0.62, 2.3, 0.04, -0.3, 0, 0.62, gl)); // the fixed half of the front; the door half stands open
        g.add(B(0.9, 0.04, 0.34, 0, 1.02, -0.42, oak), B(1.0, 0.03, 0.2, 0, 2.24, 0, glow(0xfff1d6))); // shelf, light
        g.add(M(G.cyl, mt(CHAR), [0, 0.6, 0.05], [0.17, 0.06, 0.17]), M(G.cyl, LEG, [0, 0.3, 0.05], [0.025, 0.6, 0.025]));
        return g;
      };
      /** A row of `n` steel lockers along x, their doors at +z of ry 0, one in five in the accent colour. */
      const lockers = (x, z, ry, n) => {
        const g = grp(x, z, ry);
        g.add(B(n * 0.42 + 0.04, 1.9, 0.5, 0, 0.08, 0, 0x8a8f9c, 0.02), B(n * 0.42 + 0.04, 0.08, 0.46, 0, 0, 0, LEG));
        for (let k = 0; k < n; k++)
          for (const [y, hh] of [
            [0.12, 0.9],
            [1.06, 0.9],
          ])
            g.add(B(0.38, hh, 0.02, -(n * 0.42) / 2 + 0.21 + k * 0.42, y, 0.26, (k * 2 + (y > 1 ? 1 : 0)) % 5 === 0 ? 0x58b36a : 0xc9ccd2), B(0.03, 0.1, 0.02, -(n * 0.42) / 2 + 0.36 + k * 0.42, y + hh / 2, 0.275, LEG));
        return g;
      };
      /** A low planter that parts two clusters: a white box `len` long along z with a clipped hedge. */
      const divider = (x, z, len) => add(B(0.5, 0.6, len, x, 0, z, WHITE, 0.02), B(0.42, 0.42, len - 0.1, x, 0.6, z, 0x4e8b4e));
      /** A glass room from (ax, az) to (bx, bz), with a door gap in one side ("n", "s", "e", "w") at `at`. */
      const DW = 1.4;
      const glassRoom = (ax, az, bx, bz, h, door, at, floor) => {
        if (floor !== undefined) add(B(bx - ax, 0.02, bz - az, (ax + bx) / 2, 0, (az + bz) / 2, floor));
        const pane = (x0p, z0p, x1p, z1p) => {
          const along = Math.hypot(x1p - x0p, z1p - z0p);
          if (along < 0.05) return;
          add(B(x1p === x0p ? 0.06 : along, h, z1p === z0p ? 0.06 : along, (x0p + x1p) / 2, 0, (z0p + z1p) / 2, gl));
          add(B(x1p === x0p ? 0.1 : along, 0.1, z1p === z0p ? 0.1 : along, (x0p + x1p) / 2, h, (z0p + z1p) / 2, steel));
        };
        const side = (s, x0p, z0p, x1p, z1p) => {
          if (door !== s) return pane(x0p, z0p, x1p, z1p);
          if (x0p === x1p) {
            pane(x0p, z0p, x1p, at - DW / 2);
            pane(x0p, at + DW / 2, x1p, z1p);
          } else {
            pane(x0p, z0p, at - DW / 2, z1p);
            pane(at + DW / 2, z0p, x1p, z1p);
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
      /**
       * A room the company has not opened yet (master plan C8, D2): a closed glass door in its door gap and a sign with
       * the revenue it needs. Both carry userData.lock, and the scene shows them while the company is below that level.
       */
      const lock = (id, x, z, along, need) => {
        const g = new THREE.Group();
        g.userData.lock = id;
        g.add(B(along ? DW : 0.06, 2.9, along ? 0.06 : DW, x, 0, z, glow(0xb8c6d6, { transparent: true, opacity: 0.45, depthWrite: false })));
        const l = label(`🔒 $${need.toLocaleString("en-US")}`, { kind: "sign", size: 0.3, color: "#f5c26b", plate: T.ui["--card"] + "ee", edge: "#f5c26b88" });
        l.position.set(x, 1.8, z);
        g.add(l);
        add(g);
      };
      // ── the mood and the shell ──
      scene.background = new THREE.Color(0x1d2029);
      scene.fog = new THREE.Fog(0x1d2029, 260, 1900); // the city round the office stays in view to the river's far bank (H5)
      hemi.color.setHex(0xf4f7ff);
      hemi.groundColor.setHex(0x8a8f99);
      const wallM = realMat("plaster", W, H),
        sideM = realMat("plaster", D, H);
      add(B(W + 0.8, 0.15, D + 0.8, 0, -0.25, zc, 0x8d8a84), M(G.box, realMat("carpet", W, D), [0, -0.05, zc], [W, 0.1, D]));
      add(B(W + 0.8, H, 0.4, 0, 0, zB - 0.2, wallM), B(0.4, H, D + 0.4, x0 - 0.2, 0, zc, sideM), B(W + 0.8, 0.25, 0.4, 0, H, zB - 0.2, steel));
      add(
        M(G.plane, sideM, [x1, H / 2, zc], [D, H, 1], [0, -Math.PI / 2, 0]),
        M(G.plane, realMat("ceiling", W, D), [0, H, zc], [W, D, 1], [Math.PI / 2, 0, 0]),
      );
      // the street front: floor-to-ceiling glass on steel mullions, the main door in the middle of the lobby
      const DOOR = 2.6;
      for (const [a, b] of [
        [x0, -DOOR / 2],
        [DOOR / 2, x1],
      ]) {
        add(B(b - a, H, 0.06, (a + b) / 2, 0, zF, gl), B(b - a, 0.18, 0.14, (a + b) / 2, H - 0.18, zF, steel), B(b - a, 0.1, 0.14, (a + b) / 2, 0, zF, steel));
        for (let x = a; x <= b + 0.01; x += (b - a) / Math.max(1, Math.round((b - a) / 2.4))) add(B(0.08, H, 0.12, x, 0, zF, steel));
      }
      add(B(DOOR + 0.4, 0.2, 0.16, 0, H - 0.2, zF, steel), B(DOOR, 0.02, 1.6, 0, 0, zF - 0.8, 0x3a3d46)); // the door's head and its mat
      // the entrance reads as one from the street (user, 2026-11-23: "khó phân biệt cửa ra vào với kính"): stone-clad
      // piers either side, a canopy out over the pavement with the company's lit name on its edge, a dark steel frame
      // and two glass leaves slid open behind the fixed glass
      {
        const stone = realMat("plaster", 1, H + 0.6),
          dark = 0x22252b;
        for (const s of [-1, 1]) add(B(0.55, H + 0.7, 0.7, s * (DOOR / 2 + 0.3), 0, zF + 0.1, stone));
        add(B(DOOR + 1.9, 0.28, 2.6, 0, H + 0.05, zF + 1.1, dark)); // the canopy
        const sign = new THREE.Mesh(
          G.plane,
          new THREE.MeshBasicMaterial({
            map: tex(512, 96, (g, w, h) => {
              g.fillStyle = "#16181d";
              g.fillRect(0, 0, w, h);
              g.fillStyle = T.ui["--acc"];
              g.fillRect(18, 22, 52, 52);
              g.fillStyle = "#fff";
              g.font = `800 30px ui-monospace, monospace`;
              g.fillText(">_", 26, 60);
              g.font = `800 46px "${kit.FONT}", sans-serif`;
              g.fillText("ikeTerm", 88, 64);
            }),
          }),
        );
        sign.scale.set(DOOR + 1.6, 0.28, 1);
        sign.position.set(0, H + 0.19, zF + 2.41);
        add(sign);
        for (const s of [-1, 1]) {
          add(B(0.1, H, 0.18, s * (DOOR / 2 + 0.02), 0, zF, dark)); // the frame's jambs
          add(B(DOOR / 2 - 0.1, H - 0.25, 0.04, s * (DOOR / 2 + 0.55), 0, zF - 0.12, gl)); // a leaf, slid open
          add(B(0.05, H - 0.25, 0.06, s * (DOOR / 2 + 0.1), 0, zF - 0.12, dark));
        }
      }
      // a roof over the whole office, seen from outside in walk view; the overview looks in through where it would be
      {
        const roof = B(W + 0.8, 0.45, D + 0.8, 0, H + 0.02, zc, 0x5d6168);
        roof.userData.noBatch = true;
        roof.visible = !!WK.on;
        add(roof, B(W + 0.8, 0.5, 0.25, 0, H + 0.02, zF + 0.3, 0x2b2e33));
        (WK.roofs ??= []).push(roof);
      }
      // ── the street outside the main door (master plan D3): walkable, part of the map, not the backdrop. A pavement,
      // the road with a zebra crossing, the far pavement, and across it the furniture store (the shop) and the clients'
      // building. No vehicles: the street is quiet (vehicles rule: only on a street, never indoors). ──
      const PV = 4, // pavement
        RDW = 14, // the road: Bạch Đằng's mapped width, so the city's carriageway meets it edge to edge
        zRd = zF + PV,
        zFar = zRd + RDW,
        zAc = zFar + PV, // the buildings across
        AD = 9, // their depth
        out = (w, d, x, z, m, y = -0.02) => add(M(G.box, m, [x, y - 0.05, z], [w, 0.1, d]));
      out(W, PV, 0, zF + PV / 2, realMat("pavement", W, PV));
      out(W, RDW, 0, zRd + RDW / 2, realMat("asphalt", W, RDW), -0.04);
      out(W, PV, 0, zFar + PV / 2, realMat("pavement", W, PV));
      const paint = glow(0xf2f0e6);
      for (let x = x0 + 2; x < x1 - 2; x += 6) if (Math.abs(x + 1.5) > 4) add(B(3, 0.01, 0.2, x + 1.5, -0.03, zRd + RDW / 2, paint));
      for (let z = zRd + 0.6; z < zFar - 0.6; z += 1.2) add(B(3, 0.01, 0.6, 0, -0.03, z + 0.3, paint)); // the crossing, at the door
      for (const z of [zRd, zFar]) add(B(W, 0.15, 0.25, 0, -0.1, z, toon(0xc9c6bf)));
      /** A modern LED street lamp: a slim dark pole, a flat head reaching over the road, a warm-white lens. */
      const ledLamp = (x, z, ry) => {
        const g = new THREE.Group();
        g.position.set(x, 0, z);
        g.rotation.y = ry;
        g.add(B(0.12, 6.2, 0.12, 0, 0, 0, 0x2b2e33), B(0.12, 0.1, 1.6, 0, 6.1, 0.75, 0x2b2e33), B(0.36, 0.08, 0.7, 0, 6.05, 1.45, 0x2b2e33));
        g.add(B(0.3, 0.02, 0.6, 0, 6.03, 1.45, glow(0xfff4dc)));
        add(g);
      };
      for (let x = x0 + 4; x < x1; x += 12)
        for (const [z, ry] of [
          [zRd - 0.6, Math.PI],
          [zFar + 0.6, 0],
        ])
          ledLamp(x, z, ry + Math.PI); // the head reaches over the road
      // modern planters: a low concrete box with a clipped shrub (the wooden crates were the old street's)
      for (let x = x0 + 10; x < x1 - 4; x += 12) add(B(1.8, 0.55, 0.8, x, 0, zF + PV / 2, 0x9a978f), B(1.6, 0.35, 0.6, x, 0.55, zF + PV / 2, 0x4f7a3f));
      // street furniture (master plan G8.2): trees along both kerbs between the lamps, a bench and a bin by every other
      // tree, a fire hydrant near the crossing. Scanned Poly Haven pieces; the trees are the kit's (their leaves turn
      // with the season). The crossing and the doors across stay clear.
      const tree = (x, z, k) => {
        const t = kit.tree();
        t.scale.setScalar(k);
        t.position.set(x, 0, z);
        add(t); // like the yard trees: no sway, and bare in winter (ambience)
      };
      let n = 0;
      for (let x = x0 + 10; x < x1 - 3; x += 12, n++) {
        if (Math.abs(x) < 4) continue;
        tree(x, zRd - 1.1, 1.7 + (n % 3) * 0.15);
        tree(x + 0.5, zFar + 1.3, 1.6 + ((n + 1) % 3) * 0.15);
        if (n % 2 === 0) {
          if (real("modular_street_seating", { w: 1.9 }, x + 2.6, zRd - 1.2, 0)) seats.push({ x: x + 2.6, z: zRd - 1.2, ry: Math.PI, h: 0.45 }); // facing the office
          add(B(0.5, 0.95, 0.4, x - 1.6, 0, zRd - 0.7, 0x2f3338), B(0.52, 0.06, 0.42, x - 1.6, 0.95, zRd - 0.7, 0x58b36a)); // a sorting bin
        }
      }
      real("fire_hydrant", { h: 0.8 }, 5, zRd - 0.45, Math.PI / 2);
      // passers-by, two on each pavement, each one way to the end and back (master plan G8.3)
      for (const [z, k] of [
        [zF + 2.9, 0],
        [zFar + 2.6, 1],
      ])
        for (const f of [0.25, 0.7]) {
          const right = (k + (f > 0.5 ? 1 : 0)) % 2 === 0;
          npc.push({ role: "walk", x: x0 + 3 + (W - 6) * f, z, ry: right ? Math.PI / 2 : -Math.PI / 2, x0: x0 + 3, x1: x1 - 3 });
        }
      /**
       * What stands across the street with a door that takes E. In the city (master plan H5) the street is Bạch Đằng and
       * the far side is the riverside promenade: a glass kiosk there, not a block that would stand on the river bank.
       */
      const across = (ax, bx, h, wall, band, name, act, signC) => {
        const w = bx - ax,
          cx = (ax + bx) / 2;
        if (CITY) {
          const kw = Math.min(5, w - 1),
            kd = 3.2,
            kh = 3;
          h = kh;
          add(B(kw + 0.4, 0.2, kd + 0.4, cx, kh, zAc + kd / 2, steel)); // the roof
          for (const s of [-1, 1]) add(B(0.12, kh, kd, cx + (s * kw) / 2, 0, zAc + kd / 2, steel));
          add(B(kw, kh, 0.06, cx, 0, zAc + kd, band), B(kw - 2, kh - 0.4, 0.05, cx, 0.2, zAc, band));
          add(B(kw, 0.5, 0.08, cx, kh - 0.5, zAc - 0.02, wall)); // the sign band over the front
        } else {
          add(B(w, h, AD, cx, 0, zAc + AD / 2, wall));
          for (let f = 0.4; f < h - 1; f += 3.2) add(B(w - 1.2, f < 1 ? 2.4 : 1.8, 0.06, cx, f, zAc - 0.02, band));
        }
        const door = B(1.8, 2.4, 0.04, cx, 0, zAc - 0.06, glow(0xf3e2b8, { transparent: true, opacity: 0.85 }));
        spot(door, name, act);
        add(door, B(2.2, 0.16, 0.5, cx, 2.5, zAc - 0.25, steel));
        const l = label(name, {
          kind: "room",
          color: signC,
          size: 0.55,
          plate: T.ui["--card"] + "dd",
          edge: signC + "88",
          font: `800 40px "${kit.FONT}", sans-serif`,
        });
        l.position.set(cx, h + 0.8, zAc);
        add(l);
      };
      across(
        x0 + 2,
        x0 + 2 + Math.min(14, W * 0.3),
        6.4,
        realMat("brick", 18, 6.4),
        glow(0xffd9a0, { transparent: true, opacity: 0.55 }),
        "Cửa hàng nội thất",
        "shop",
        "#e0a878",
      );
      across(
        x1 - 2 - Math.min(16, W * 0.34),
        x1 - 2,
        8,
        toon(0x3d4f63),
        glow(0xbfd8f0, { transparent: true, opacity: 0.5 }),
        "Tòa khách hàng",
        "client",
        "#8fb8ff",
      );
      // between them, at the end of the crossing: the technology partners (master plan G7, GDD v0.6 §7). Its door
      // opens the environment panel, whose MCP servers are the user's real partners
      {
        const a = x0 + 2 + Math.min(14, W * 0.3) + 1,
          b = x1 - 2 - Math.min(16, W * 0.34) - 1,
          w = Math.min(12, b - a, 2 * Math.min(-a, b)); // centred on the crossing
        if (w >= 5) across(-w / 2, w / 2, 10, toon(0x2c3440), glow(0x9ff0d2, { transparent: true, opacity: 0.45 }), "Công viên công nghệ · đối tác", "partners", "#7cf0b9");
      }
      WK.zones.push({ name: "Khu phố", x0, z0: zF, x1, z1: zAc });
      // windows along the back wall: daylight over the city (tagged, so the time of day tints them)
      const winM = keep(
        "companyWin",
        () =>
          new THREE.MeshBasicMaterial({
            userData: { amb: "window" },
            map: tex(128, 64, (g) => {
              const gr = g.createLinearGradient(0, 0, 0, 64);
              gr.addColorStop(0, "#8fc4ff");
              gr.addColorStop(1, "#e6f4ff");
              g.fillStyle = gr;
              g.fillRect(0, 0, 128, 64);
              let sd = 5;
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
      for (let x = x0 + 1.2; x < x1 - 4; x += 6.2) add(B(5.2, 1.6, 0.06, x + 2.6, 0.9, zB + 0.03, winM), B(5.4, 0.08, 0.16, x + 2.6, 0.85, zB + 0.06, steel));
      // ── the CEO's office: the player's room at the back left ──
      {
        const ax = x0 + 0.3,
          bx = x0 + CEOW,
          az = zB + 0.3,
          bz = zRB,
          mx = (ax + bx) / 2,
          mz = (az + bz) / 2,
          door = bx - 1.6;
        glassRoom(ax, az, bx, bz, 2.9, "s", door, 0x5a4a3a);
        // the desk, the computer that opens the company's panels, the chair behind it facing the door
        const pc = B(0.82, 0.46, 0.01, mx - 1.2, 0.86, az + 2.23, glow(0x5ad1ff));
        spot(pc, "Máy tính CEO: nhiệm vụ và cấp công ty", "ceo");
        // the player's workstation beside it (master plan G4): E opens ikeTerm's real terminal, Workspace Mode
        const ws = B(0.56, 0.34, 0.01, mx - 0.3, 0.86, az + 2.23, glow(0x7cf0b9));
        spot(ws, "Máy trạm: mở Terminal", "work");
        add(ws, B(0.62, 0.42, 0.04, mx - 0.3, 0.82, az + 2.2, 0x16161d));
        add(
          pc,
          B(2.6, 0.06, 1.1, mx - 1.2, 0.74, az + 2.4, walnut, 0.02),
          B(0.12, 0.74, 1.0, mx - 2.4, 0, az + 2.4, walnut),
          B(0.12, 0.74, 1.0, mx, 0, az + 2.4, walnut),
          B(2.4, 0.5, 0.06, mx - 1.2, 0.24, az + 1.9, walnut),
          B(0.9, 0.55, 0.04, mx - 1.2, 0.82, az + 2.2, 0x16161d),
          B(0.7, 1.2, 0.12, mx - 1.2, 0.3, az + 1.3, 0x2b2b33, 0.04),
        );
        const shelf = kit.bookshelf();
        shelf.position.set(ax + 0.45, 0, mz - 0.4);
        shelf.rotation.y = Math.PI / 2;
        add(shelf);
        // guests: two lounge chairs and a round table on a rug by the glass, a low cabinet along the back wall
        add(M(G.cyl, mt(0xd9d4c8), [bx - 2.4, 0.03, mz + 0.5], [1.9, 0.02, 1.9]));
        if (!real("mid_century_lounge_chair", { h: 1.05 }, bx - 1.3, mz + 0.2, -Math.PI / 2 - 0.4)) chair(bx - 1.3, mz + 0.2, -Math.PI / 2);
        if (!real("mid_century_lounge_chair", { h: 1.05 }, bx - 2.5, mz + 1.7, Math.PI + 0.3)) chair(bx - 2.5, mz + 1.7, Math.PI);
        if (!real("coffee_table_round_01", { w: 0.9 }, bx - 2.6, mz + 0.6)) add(B(0.9, 0.4, 0.9, bx - 2.6, 0, mz + 0.6, oak, 0.03));
        real("desk_lamp_arm_01", { h: 0.5 }, mx - 2.15, az + 2.15, 0.6, 0.8);
        real("potted_plant_04", { h: 0.4 }, mx + 2.7, az + 0.45, 0, 0.82);
        if (!real("modern_wooden_cabinet", { w: 2.0 }, mx + 2.2, az + 0.45, 0)) add(B(2.0, 0.8, 0.45, mx + 2.2, 0, az + 0.45, oak, 0.02), B(2.04, 0.04, 0.5, mx + 2.2, 0.8, az + 0.45, WHITE));
        palm(ax + 0.7, bz - 0.7, 1.6);
        real("wall_clock", { w: 0.5 }, mx - 1.2, az + 0.08, 0, 2.6);
        // scanned things on and round the desk (its top at 0.8): notepads by the screen, a set of books and a binder at
        // the far end, the room's fire extinguisher by the door and its alarm by the clock
        real("office_notepads", { w: 0.3 }, mx - 0.35, az + 2.55, 0.25, 0.8);
        real("book_encyclopedia_set_01", { w: 0.45 }, mx - 2.2, az + 2.75, 0, 0.8);
        real("binder_notebook", { w: 0.32 }, mx - 1.75, az + 2.6, -0.4, 0.8);
        real("korean_fire_extinguisher_01", { h: 0.55 }, bx - 0.35, bz - 0.35, Math.PI);
        real("fire_alarm", { h: 0.16 }, mx + 0.4, az + 0.1, 0, 1.45); // on the back wall: the others are glass
        roomName("Phòng CEO", mx, 3.4, bz - 0.4, "#e0b778");
        const g = new THREE.Group();
        g.position.set(mx, 0, mz);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3(door - mx, 0, bz - 1.1 - mz); // just inside the door
        WK.zones.push({ name: "Phòng CEO", x0: ax, z0: az, x1: bx, z1: bz });
      }
      // ── the project war room: a board of every department's state, opens at the company's second level ──
      const war = { ax: x0 + CEOW + 0.4, bx: x1 - SRVW - 0.4, az: zB + 0.3, bz: zRB };
      {
        const { ax, bx, az, bz } = war,
          mx = (ax + bx) / 2,
          mz = (az + bz) / 2;
        glassRoom(ax, az, bx, bz, 2.9, "s", mx, 0x3c4656);
        const len = Math.min(6, bx - ax - 3);
        meetTable(mx, mz + 0.4, len, Math.max(2, Math.min(4, Math.floor(len / 1.2)))); // ten seats when the room is wide enough
        add(B(Math.min(6.4, bx - ax - 1), 0.05, 0.06, mx, 2.92, az + 0.14, glow(0x7cf0b9))); // the light over the screen wall
        // the board: drawn again from the agents' states (status below)
        war.cv = Object.assign(document.createElement("canvas"), { width: 512, height: 256 });
        war.tex = new THREE.CanvasTexture(war.cv);
        war.tex.colorSpace = THREE.SRGBColorSpace;
        const board = M(G.plane, new THREE.MeshBasicMaterial({ map: war.tex }), [mx, 1.9, az + 0.12], [Math.min(6.2, bx - ax - 1.2), 1.8, 1]);
        spot(board, "Bảng dự án: sơ đồ tổ chức", "war");
        add(B(Math.min(6.4, bx - ax - 1), 2.0, 0.1, mx, 0.9, az + 0.06, 0x16161d), board);
        roomName("War Room", mx, 3.4, bz - 0.4, "#8fb8ff");
        WK.zones.push({ name: "War Room", x0: ax, z0: az, x1: bx, z1: bz });
        kit.roomCenters.push({ name: "War Room", pos: new THREE.Vector3(mx, 0.6, mz), zoom: 1.5, lock: "war" });
        lock("war", mx, bz, true, 50_000);
      }
      // ── the server and AI operations room: the Monitor desks among the racks, at the back right ──
      const sx = x1 - SRVW + 1.2; // the Monitor desks' left edge
      {
        const ax = x1 - SRVW,
          bx = x1 - 0.3,
          az = zB + 0.3,
          bz = zRB;
        glassRoom(ax, az, bx, bz, 2.9, "s", ax + 1.0, 0x2a3142);
        const rackM = keep(
          "companyRack",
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
        for (let x = ax + 1.0; x < bx - 0.8; x += 1.4)
          add(
            B(1.2, 2.3, 1.0, x, 0, az + 0.8, 0x1a1c22),
            M(G.plane, rackM, [x, 1.15, az + 1.31], [0.9, 2.1, 1]),
            B(1.22, 0.07, 1.02, x, 2.3, az + 0.8, glow(0x5ad1ff)),
          );
        // the duty desk by the right wall, clear of the Monitor desks: two screens with the racks' load, a chair
        {
          const dx = bx - 0.75,
            dz = (az + bz) / 2 + 1.4;
          add(B(0.8, 0.05, 2.0, dx, 0.71, dz, oak, 0.02));
          for (const sd of [-1, 1]) add(B(0.7, 0.71, 0.05, dx, 0, dz + sd * 0.9, LEG));
          for (const [sd, c] of [
            [-1, 0x5ad1ff],
            [1, 0x7cf0b9],
          ])
            add(B(0.04, 0.42, 0.74, dx + 0.22, 0.86, dz + sd * 0.42, 0x16161d), B(0.01, 0.36, 0.68, dx + 0.195, 0.89, dz + sd * 0.42, glow(c)), B(0.2, 0.1, 0.2, dx + 0.22, 0.76, dz + sd * 0.42, LEG));
          chair(dx - 0.75, dz, Math.PI / 2);
        }
        roomName("Máy chủ · AI Ops", (ax + bx) / 2, 3.4, bz - 0.4, "#5ad1ff");
      }
      // ── the meeting room at the front right ──
      let meeting;
      {
        // two glass rooms (master plan H4): the big one for eight, where the company's events meet, and beside it
        // a small one for four when the front is wide enough
        const ax = x1 - FW,
          ex = x1 - 0.3,
          two = ex - ax >= 12,
          bx = two ? ex - 4.4 : ex,
          az = zRF,
          bz = zF - 0.4,
          mx = (ax + bx) / 2,
          mz = (az + bz) / 2;
        glassRoom(ax, az, bx, bz, 2.9, "n", ax + 1.4, 0x4a5568);
        const len = Math.min(4.8, bx - ax - 4),
          table = meetTable(mx, mz, len, 3);
        spot(table, "Họp ngay", "meet");
        if (two) {
          const sx2 = (bx + ex) / 2,
            sz2 = az + 2.6;
          glassRoom(bx + 0.2, az, ex, az + 5.2, 2.9, "n", sx2, 0x4a5568);
          const t2 = B(1.5, 0.05, 1.0, sx2, 0.71, sz2, oak, 0.02);
          add(t2, M(G.cyl, LEG, [sx2, 0.35, sz2], [0.05, 0.7, 0.05]), M(G.cyl, LEG, [sx2, 0.01, sz2], [0.35, 0.02, 0.35]));
          for (const sd of [-1, 1]) for (const dx of [-0.38, 0.38]) chair(sx2 + dx, sz2 + sd * 0.85, sd > 0 ? Math.PI : 0);
          add(B(1.6, 0.9, 0.05, sx2, 1.1, az + 5.14, 0x14161c), B(1.5, 0.8, 0.02, sx2, 1.15, az + 5.1, glow(0x2a3a5a))); // its screen
          real("modern_ceiling_lamp_01", { h: 0.8 }, sx2, sz2, 0, H - 0.8);
          real("potted_plant_04", { h: 0.3 }, sx2, sz2, 0, 0.76);
          // behind it, by the street glass: a pair of armchairs for a quiet talk
          sofa(sx2, bz - 1.0, Math.PI, 2.4);
          palm(ex - 0.6, bz - 2.6, 1.4);
        }
        if (!real("projector_screen", { h: 2.0 }, bx - 0.6, mz, -Math.PI / 2))
          add(B(0.06, 1.4, 2.6, bx - 0.1, 1.0, mz, 0x14161c), B(0.04, 1.2, 2.4, bx - 0.14, 1.1, mz, glow(0x2a3a5a)));
        for (const dx of [-1, 1]) real("modern_ceiling_lamp_01", { h: 0.9 }, mx + dx, mz, 0, H - 0.9);
        roomName("Phòng họp", mx, 3.4, az + 0.4, "#bdb7cc");
        meeting = {
          name: "Phòng họp",
          pos: new THREE.Vector3(mx, 0.6, mz),
          zoom: 1.5,
          meet: [len / 2 + 1.0, 1.6],
          via: [new THREE.Vector3(ax + 1.4, 0, az - 1.2), new THREE.Vector3(ax + 1.4, 0, az + 1.0)],
        }; // company events meet here, in through the door
        WK.zones.push({ name: "Phòng họp", x0: ax, z0: az, x1: ex, z1: bz });
      }
      const caf = { x: x0 + FW / 2, z: (zRF + zF) / 2, w: FW - 1.0, d: FD - 1.0 };
      return {
        lobbyX: x0 + FW,
        stationX: sx,
        stationZ: zRB - st.SD / 2 - 0.6, // inside the server room, in front of the racks
        room: () => null,
        yardX: caf.x,
        yardZ: caf.z,
        yardW: caf.w,
        yardD: caf.d,
        yardName: "Căng tin",
        open: true,
        ceiling: H,
        pmFace: 0, // out of the CEO's door, towards the departments
        city: CITY, // the open world round the office (world/city.js, master plan H5)
        npc,
        frame: { x0, z0: zB, x1, z1: zF + 4, y1: H }, // the overview frames the building; the street lies in front of it
        /** The spots where shop decorations stand (phase D4): id, where, facing. */
        decor: {
          plantDoorL: [-DOOR / 2 - 0.9, zF - 0.8, 0],
          plantDoorR: [DOOR / 2 + 0.9, zF - 0.8, 0],
          lobbyRug: [0, zRF + 5.6, 0],
          art: [0, zRF + 0.44, Math.PI], // on the back of the logo wall, towards the departments
          aquarium: [x1 - FW - 1.2, zRF + 2.0, -Math.PI / 2],
          coffee: [x0 + 0.5, zRF + 0.6, Math.PI / 2],
          arcade: [x0 + FW - 0.8, zF - 1.2, -Math.PI / 2],
          neon: [x0 + 0.02, (zRF + zF) / 2, Math.PI / 2], // over the cafeteria's counter
          shelf: [x0 + CEOW - 0.6, zB + 1.2, -Math.PI / 2],
          globe: [x0 + 1.4, zB + 1.4, 0],
          plantDepL: [x0 + 0.8, GAP / 2, 0], // the aisle's two ends, by the walls
          plantDepR: [x1 - 0.8, GAP / 2, 0],
        },
        /** The war room's board: per department, how many are working, waiting, stuck or idle. */
        status(list) {
          if (!war.cv) return;
          const g = war.cv.getContext("2d"),
            w = war.cv.width,
            h = war.cv.height,
            by = new Map();
          for (const it of list) {
            if (it.data?.helper || !it.room || it.room === "yard") continue;
            const c = by.get(it.room) ?? { busy: 0, waiting: 0, stuck: 0, idle: 0 };
            const s = it.status === "busy" || it.status === "shell" ? "busy" : it.status === "waiting" ? "waiting" : it.status === "stuck" ? "stuck" : "idle";
            c[s]++;
            by.set(it.room, c);
          }
          g.fillStyle = "#0f1420";
          g.fillRect(0, 0, w, h);
          g.fillStyle = "#c9d4e5";
          g.font = "700 22px sans-serif";
          g.fillText("Projects", 16, 32);
          const COL = { busy: "#7c7cf5", waiting: "#f5a524", stuck: "#ef4444", idle: "#3ecf8e" };
          [...by].slice(0, 6).forEach(([name, c], i) => {
            const y = 58 + i * 32;
            g.fillStyle = "#e8edf5";
            g.font = "600 18px sans-serif";
            g.fillText(name.slice(0, 18), 16, y + 16);
            let x = 220;
            for (const k of ["busy", "waiting", "stuck", "idle"]) {
              const n = c[k];
              g.fillStyle = COL[k];
              g.fillRect(x, y + 2, Math.max(4, n * 22), 18);
              g.fillStyle = "#0f1420";
              if (n) g.fillText(String(n), x + 5, y + 17);
              x += Math.max(4, n * 22) + 8;
            }
          });
          war.tex.needsUpdate = true;
        },
        // the departments: a rug in the team's colour, benches of two-screen seats, the department's name above
        rooms() {
          let look = 0;
          const cat = kitProp(T, "pet");
          cat.position.set(x0 + FW + 1.2, 0, zRF + 1.6);
          add(cat);
          for (const h of deps) {
            const rw = h.w + 1.2,
              rd = h.d + 0.8,
              rx = h.x + h.w / 2,
              rz = h.z + h.d / 2,
              hx = "#" + new THREE.Color(h.hue).lerp(new THREE.Color(0xffffff), 0.35).getHexString();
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
            // the department's sign: a post at its left end with a panel in its colour
            add(M(G.cyl, steel, [rx - rw / 2 + 0.3, 1.2, rz], [0.05, 2.4, 0.05]), B(0.08, 0.5, 1.4, rx - rw / 2 + 0.3, 1.85, rz, glow(h.hue)));
            kit.roomCenters.push({ name: h.p.proj.name, pos: new THREE.Vector3(rx, 0.6, rz), zoom: Math.min(1.5, 30 / Math.max(rw, rd)) });
            WK.zones.push({ name: h.p.proj.name, x0: rx - rw / 2, z0: rz - rd / 2, x1: rx + rw / 2, z1: rz + rd / 2 });
            roomName(h.p.proj.name, rx - rw / 2 + 0.3, 2.9, rz, hx);
            for (let j = 0; j < Math.ceil(h.sides.length / 2); j++)
              add(M(G.plane, glow(0xf6f8ff), [rx, H - 0.04, h.z + j * PAIRD + LEAD + BENCH / 2], [rw - 1.0, 1.2, 1], [Math.PI / 2, 0, 0]));
            for (const s of h.sides) {
              const C2 = new THREE.Group(),
                span = s.at.at(-1) - STEP;
              C2.position.set(h.x + STEP / 2 + (s.back ? span : 0), 0, h.z + s.z);
              C2.rotation.y = s.back ? Math.PI : 0;
              add(C2);
              C2.userData.wt = s.wt.name;
              anchors.set(s.wt.name, C2);
              s.wt.agents.forEach((a) => ((a.branch = s.wt.branch), (a.room = h.p.proj.name)));
              s.wt.agents.forEach((a, k) => {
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
            for (let j = 0; j < Math.floor(h.sides.length / 2); j++) {
              const dz = h.z + j * PAIRD + LEAD + BENCH / 2;
              add(B(h.w - 0.4, 0.34, 0.05, h.x + h.w / 2, 0.73, dz, 0xc9ccd2), B(h.w - 0.4, 0.06, 0.07, h.x + h.w / 2, 1.07, dz, glow(h.hue)));
            }
            palm(rx + rw / 2 + 0.6, rz + rd / 2 - 0.4, 1.4);
            // idle agents walk to the cafeteria for coffee and its sofa, and to the lobby's cat
            spots.set(h.p.proj.name, {
              coffee: new THREE.Vector3(x0 + 1.9, 0, zRF + 2.6),
              cat: cat.position.clone().add(new THREE.Vector3(0, 0, 0.6)),
              catObj: cat,
              sofa: [new THREE.Vector3(caf.x - 0.7, 0, zF - 2.2), new THREE.Vector3(caf.x + 0.7, 0, zF - 2.2)],
            });
          }
          // between two clusters of a row, a planter divider along the half away from the aisle; at the rows' right
          // end the phone booths (back row) and the lockers (front row)
          for (const [row, far] of [
            [back, -1],
            [front, 1],
          ])
            row.slice(0, -1).forEach((h) => {
              const len = Math.max(1.6, h.d * 0.55),
                edge = far < 0 ? -1.4 - h.d : GAP + 1.4 + h.d; // the cluster's side away from the aisle
              divider(h.x + h.w + GAPH / 2, edge - (far * len) / 2, len);
            });
          const endB = back.length ? back.at(-1).x + back.at(-1).w + 1.9 : x0 + 2,
            endF = front.length ? front.at(-1).x + front.at(-1).w + 1.9 : x0 + 2;
          if (x1 - endB >= 1.6) for (const [k, c] of [0x7c7cf5, 0x2bb7a3].entries()) booth(x1 - 0.8, -2.2 - k * 1.5, -Math.PI / 2, c);
          if (x1 - endF >= 1.2) lockers(x1 - 0.3, GAP + 1.4 + Math.min(dFP - 1.4, 3.6) / 2, -Math.PI / 2, Math.max(4, Math.floor(Math.min(dFP - 1.4, 3.6) / 0.42)));
          WK.zones.push({ name: "Lối đi", x0, z0: 0, x1, z1: GAP });
          kit.roomCenters.push(meeting);
        },
        // the cafeteria at the front left: background sessions and idle agents on a break
        yard(T2, R, LWd, LDp) {
          const px = R.position.x,
            pz = R.position.z;
          add(B(LWd, 0.012, LDp, px, 0, pz, 0x9a8a72));
          // the kitchen along the left wall: oak cabinets under a white top, wall cabinets over it, a coffee machine,
          // cups, a sink, a tall steel fridge
          {
            const cl = LDp - 3,
              cz = pz - 0.8;
            add(B(0.62, 0.9, cl, x0 + 0.42, 0, cz, oak, 0.02), B(0.68, 0.05, cl + 0.04, x0 + 0.44, 0.9, cz, WHITE), B(0.6, 0.08, cl, x0 + 0.44, 0, cz, LEG));
            for (let z = cz - cl / 2 + 0.3; z < cz + cl / 2; z += 0.6) add(B(0.02, 0.5, 0.03, x0 + 0.74, 0.3, z, LEG)); // the doors' pulls
            add(B(0.36, 0.6, cl, x0 + 0.29, 1.55, cz, WHITE, 0.02), B(0.3, 0.02, cl - 0.1, x0 + 0.3, 1.52, cz, glow(0xfff1d6))); // wall cabinets, lit under
            add(B(0.34, 0.42, 0.3, x0 + 0.4, 0.95, cz - cl / 2 + 0.5, 0x1d1f23, 0.02), B(0.1, 0.12, 0.1, x0 + 0.52, 0.95, cz - cl / 2 + 0.5, 0xd9d4c8)); // the coffee machine
            for (let k = 0; k < 4; k++) add(M(G.cyl, toon([0xf2c14e, 0xd9534f, 0x7fd6a6, 0xf5f3ee][k]), [x0 + 0.5, 1.0, cz - cl / 2 + 1.1 + k * 0.2], [0.07, 0.1, 0.07]));
            add(B(0.4, 0.02, 0.6, x0 + 0.46, 0.94, cz + cl / 2 - 0.9, 0xb9bcc0), M(G.cyl, LEG, [x0 + 0.26, 1.1, cz + cl / 2 - 0.9], [0.02, 0.3, 0.02])); // the sink
            add(B(0.75, 2.0, 0.8, x0 + 0.5, 0, pz + LDp / 2 - 1.6, 0xc9ccd2, 0.02), B(0.02, 1.2, 0.03, x0 + 0.89, 0.6, pz + LDp / 2 - 1.35, LEG));
          }
          const cart = kitProp(T2, "bar");
          cart.position.set(px + 1.2, 0, pz - LDp / 2 + 0.9);
          add(cart);
          // the island: a white top on an oak body, four stools along its open side; a high table for two beside it
          add(B(2.8, 0.9, 0.9, px + 0.9, 0, pz - 1.4, oak, 0.02), B(3.0, 0.05, 1.1, px + 0.9, 0.9, pz - 1.4, WHITE), B(2.7, 0.08, 0.8, px + 0.9, 0, pz - 1.4, LEG));
          for (let k = 0; k < 4; k++) stool(px - 0.15 + k * 0.7, pz - 0.6);
          add(M(G.cyl, mt(WHITE), [px + 2.6, 1.02, pz + 1.7], [0.42, 0.04, 0.42]), M(G.cyl, LEG, [px + 2.6, 0.51, pz + 1.7], [0.03, 1.02, 0.03]), M(G.cyl, LEG, [px + 2.6, 0.01, pz + 1.7], [0.3, 0.02, 0.3]));
          for (const sd of [-1, 1]) stool(px + 2.6 + sd * 0.62, pz + 1.7);
          // an L-shaped sofa by the street glass, a low table before it
          sofa(px - 0.6, zF - 1.2, Math.PI, 3.2, CHAR, 1.3);
          if (!real("modern_coffee_table_02", { w: 1.1 }, px - 0.2, zF - 2.6))
            add(B(1.1, 0.04, 0.6, px - 0.2, 0.36, zF - 2.5, oak, 0.02), B(0.9, 0.36, 0.04, px - 0.2, 0, zF - 2.5, LEG));
          real("potted_plant_04", { h: 0.35 }, px + 2.0, pz - 1.4, 0.4, 0.95); // on the island
          real("steel_frame_shelves_01", { h: 2.0 }, x0 + 0.45, pz + LDp / 2 - 0.55, Math.PI / 2); // beside the fridge
          palm(px - 2.7, zF - 0.9, 1.4);
          real("modern_ceiling_lamp_01", { h: 0.9 }, px + 1, pz, 0, H - 0.9);
          palm(px + LWd / 2 - 0.4, zF - 0.9, 1.6);
          // the music wall (master plan H3): a screen on the back wall that the YouTube player is mounted on
          // (ui/musicwall.js), and two speakers in the ceiling
          {
            const wx = px - 1.2, // beside the bar cart
              wz = pz - LDp / 2 + 0.06,
              screen = B(3.3, 2.15, 0.05, wx, 0.55, wz, 0x0e0f12, 0.02);
            add(screen, B(3.46, 2.31, 0.03, wx, 0.47, wz - 0.02, 0x2a2d33));
            spot(screen, "Tường nhạc", "music");
            WK.musicWall = { world: kit.world, x: wx, y: 1.625, z: wz, w: 3.1, nz: 1 };
            const at = [
              [px - 0.6, pz],
              [px + 2.4, pz],
            ];
            for (const [sx, sz] of at) add(M(G.cyl, mt(0xe9e9e6), [sx, H - 0.05, sz], [0.36, 0.05, 0.36]), M(G.cyl, mt(0x1b1c1f), [sx, H - 0.08, sz], [0.27, 0.02, 0.27]));
            WK.speakers = { world: kit.world, at, rooms: kit.roomCenters }; // and one over every room's middle
          }
          roomName("Căng tin", px, 3.4, pz - LDp / 2 + 0.4, "#e0a878");
          kit.yard.forEach((a) => (a.room = "yard"));
          kit.yard.forEach((a, i) => addAgent(T2, a, R, -1.6 + (i % 3) * 1.6, 0.4 + Math.floor(i / 3) * 1.4, true, 40 + i));
        },
        // the lobby at the front: the main door to the street, reception, the logo, the trophy cabinet
        lobby(T2) {
          const lx = 0,
            lz = (zRF + zF) / 2;
          // the logo on a free-standing wall that faces the door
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
          add(B(5.2, 2.8, 0.3, lx, 0, zRF + 0.6, wallM));
          logo.scale.set(3.8, 1.2, 1);
          logo.position.set(lx, 1.9, zRF + 0.77);
          add(logo);
          // reception in front of it, facing the door
          add(
            B(3.0, 1.05, 0.8, lx, 0, zRF + 2.6, oak, 0.02),
            B(3.2, 0.06, 0.95, lx, 1.05, zRF + 2.6, 0xfbfaf7),
            B(3.0, 0.4, 0.04, lx, 0.45, zRF + 3.02, toon(new THREE.Color(T2.ui["--acc"]).getHex())),
          );
          // the trophy cabinet: the delivery cups and mission medals of the HUD (B7) have a home here
          add(B(2.4, 1.9, 0.5, x1 - FW - 1.6, 0, zRF + 0.6, walnut, 0.02), B(2.2, 1.6, 0.04, x1 - FW - 1.6, 0.15, zRF + 0.86, gl));
          for (let k = 0; k < 3; k++) add(M(G.cyl, toon(0xe8b84a), [x1 - FW - 2.3 + k * 0.7, 1.15, zRF + 0.6], [0.1, 0.3, 0.1]));
          // two waiting clusters, one each side of the way in: a sofa against the room beside it, a low table, a plant
          for (const [sxx, ry] of [
            [x0 + FW + 0.9, Math.PI / 2],
            [x1 - FW - 0.9, -Math.PI / 2],
          ]) {
            sofa(sxx, lz + 1.4, ry, 2.5);
            const tx = sxx - Math.sin(-ry) * 1.35; // before the sofa, towards the middle of the lobby
            if (!real("modern_coffee_table_01", { w: 1.0 }, tx, lz + 1.4, ry + Math.PI / 2))
              add(M(G.cyl, oak, [tx, 0.36, lz + 1.4], [0.4, 0.04, 0.4]), M(G.cyl, LEG, [tx, 0.18, lz + 1.4], [0.03, 0.36, 0.03]));
            if (real("modern_arm_chair_01", { h: 0.85 }, tx - Math.sin(-ry) * 1.25, lz + 1.4, ry + Math.PI)) seats.push({ x: tx - Math.sin(-ry) * 1.25, z: lz + 1.4, ry: ry + Math.PI, h: 0.42 }); // facing the sofa
            palm(sxx, lz - 0.4, 1.5);
          }
          real("wall_clock", { w: 0.5 }, lx + 2.0, zRF + 0.77, 0, 2.4);
          roomName("Sảnh · lễ tân", lx, 3.4, zRF + 1.2);
          // where a player who is not the CEO starts (master plan G2): in front of the desk, facing it
          const desk = new THREE.Group();
          desk.position.set(lx, 0, zRF + 4.3);
          add(desk);
          WK.reception = { at: desk, yaw: Math.PI };
          // the receptionist stands behind the desk, facing the door (master plan G8.3)
          npc.push({ role: "reception", x: lx, z: zRF + 1.85, ry: 0 });
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(lx, 0.6, lz), zoom: 1.5 });
          WK.zones.push({ name: "Sảnh", x0: x0 + FW, z0: zRF, x1: x1 - FW, z1: zF });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, lx + 1.8, zF - 2.4);
        },
      };
    },
  };
};
