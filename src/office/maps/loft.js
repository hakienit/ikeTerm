// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";

// Draft C (docs/ui-sandbox/2026-11-17-office-layouts.html, "Loft gạch mở"), with live data: one brick hall at the end
// of the afternoon. A project is a cluster of desks on its own rug, a worktree is a row in the cluster (a row facing
// the room, and the second worktree as a column along the left edge), an agent is a desk under a pendant lamp. The
// Monitor room is a mezzanine in the back left corner, background sessions sit in the sofa corner in front of it, the
// lobby is by the door on the left wall, the bar kitchen is at the back right, and the glass room at the front right
// is the PM room. The draft was drawn for smaller characters, so its measures are scaled up here.
export default (kit) => {
  const { G, M, WK, addAgent, anchors, bookshelf, envModel, floorTex, glow, hemi, keep, kitProp, label, makeCourier, plant, realMat, scene, spots, tex, toon } =
    kit;
  return {
    name: "Loft gạch",
    env: ["hanging_industrial_lamp", "metal_stool_01", "modern_coffee_table_01", "sofa_03"], // its own scenery (OFFICE_ENV)
    layout({ T, plans, st, GAP }) {
      const P = WK.people, // people are smaller than chibis and sit closer: the same plan, at a person's scale
        STEP = P ? 2.0 : 3.7, // desk to desk
        SUB = 1.3, // people only: a subagent's desk, beside its parent's
        COL = P ? 3.2 : 4.6, // the room a column takes left of the row
        ROWD = P ? 3.4 : 5.0, // the depth a row takes with its chairs
        LEAD = P ? 1.0 : 1.4,
        GAPH = P ? 2.6 : 3.6, // between two clusters
        H = 9.2,
        TOP = 3.8, // mezzanine deck
        HUE = [0x7c7cf5, 0x2bb7a3, 0xf59e42, 0xe5669a, 0x4f8cff, 0xb8c24a];
      /** Where each agent of a worktree sits along its row, and the row's length as the last entry. */
      const slots = (wt) => {
        let x = 0;
        const at = wt.agents.map((a) => {
          const here = x;
          x += STEP + (P ? (a.subs?.length ?? 0) * SUB : 0);
          return here;
        });
        return [...at, Math.max(STEP, x)];
      };
      // size of each cluster, from its worktrees: pairs of (row, column)
      const hoods = plans.map((p, i) => {
        const rows = [],
          wts = p.proj.worktrees;
        let z = 0,
          w = 0;
        for (let j = 0; j < wts.length; j += 2) {
          const h = wts[j],
            nx = wts[j + 1],
            hs = slots(h),
            vs = nx ? slots(nx) : null,
            v = nx && nx.agents.length <= 3 ? nx : null,
            off = v ? COL : 0; // the column stands left of the row, and in front of it
          rows.push({ wt: h, x: off + STEP / 2, z: z + LEAD, col: false, at: hs });
          w = Math.max(w, off + hs.at(-1));
          let depth = ROWD;
          if (v) {
            rows.push({ wt: v, x: P ? 0.8 : 1.0, z: z + ROWD, col: true, at: vs });
            depth = Math.max(depth, ROWD + vs.at(-1) - (P ? 0.6 : 1.4));
          } else if (nx) {
            rows.push({ wt: nx, x: STEP / 2, z: z + ROWD + LEAD, col: false, at: vs });
            w = Math.max(w, vs.at(-1));
            depth = 2 * ROWD;
          }
          z += depth;
        }
        return { p, hue: HUE[i % HUE.length], rows, w, d: z };
      });
      const back = hoods.filter((_, i) => i % 2 === 0),
        front = hoods.filter((_, i) => i % 2 === 1),
        rowW = (l) => l.reduce((a, h) => a + h.w + GAPH, 0),
        LBW = Math.max(st.SW + 1.4, 14), // left band: mezzanine, sofa corner, lobby
        RBW = P ? 11 : 13, // right band: kitchen, PM room
        CW = Math.max(rowW(back), rowW(front), P ? 10 : 16) + 2,
        W = LBW + CW + RBW,
        dBack = Math.max(st.SD + 0.6, 8.5, ...back.map((h) => h.d + 3)),
        dFront = Math.max(17.5, ...front.map((h) => h.d + 3)), // sofa corner, then the lobby by the door
        x0 = -W / 2,
        x1 = W / 2,
        zB = -dBack,
        zF = GAP + dFront,
        D = zF - zB,
        zc = (zB + zF) / 2;
      let cx = x0 + LBW + (CW - rowW(back)) / 2 + GAPH / 2;
      for (const h of back) {
        h.x = cx;
        h.z = zB + Math.max(2.2, (dBack - h.d) / 2);
        cx += h.w + GAPH;
      }
      cx = x0 + LBW + (CW - rowW(front)) / 2 + GAPH / 2;
      for (const h of front) {
        h.x = cx;
        h.z = GAP + 2.0;
        cx += h.w + GAPH;
      }
      // ── helpers, in the draft's own terms ──
      const add = (...m) => kit.world.add(...m);
      const mt = (c) => (typeof c === "number" ? toon(c) : c);
      /** A box with its bottom at y. */
      const B = (w, h, d, x, y, z, c, ink = 0) => M(G.box, mt(c), [x, y + h / 2, z], [w, h, d], [0, 0, 0], ink);
      const steel = toon(0x24201f),
        wood = toon(0x8f6238);
      /** A rug with round corners. */
      const rug = (w, d, x, z, c, y) => {
        const r = Math.min(1, w / 2, d / 2),
          sh = new THREE.Shape();
        sh.moveTo(-w / 2 + r, -d / 2);
        sh.lineTo(w / 2 - r, -d / 2);
        sh.quadraticCurveTo(w / 2, -d / 2, w / 2, -d / 2 + r);
        sh.lineTo(w / 2, d / 2 - r);
        sh.quadraticCurveTo(w / 2, d / 2, w / 2 - r, d / 2);
        sh.lineTo(-w / 2 + r, d / 2);
        sh.quadraticCurveTo(-w / 2, d / 2, -w / 2, d / 2 - r);
        sh.lineTo(-w / 2, -d / 2 + r);
        sh.quadraticCurveTo(-w / 2, -d / 2, -w / 2 + r, -d / 2);
        const m = new THREE.Mesh(new THREE.ShapeGeometry(sh, 6), toon(c));
        m.rotation.x = -Math.PI / 2;
        m.position.set(x, y, z);
        return m;
      };
      const pendant = (x, z, y = TOP + 0.2, c = 0x24201f) => {
        const real = WK.people && envModel("hanging_industrial_lamp", { h: 0.5 });
        if (!real) return pendantDraft(x, z, y, c);
        real.position.set(x, y - 0.35, z);
        add(real, B(0.02, H - y - 0.15, 0.02, x, y + 0.15, z, steel));
      };
      const pendantDraft = (x, z, y, c) =>
        add(B(0.025, H - y, 0.025, x, y, z, steel), M(G.cone, toon(c), [x, y - 0.1, z], [0.48, 0.36, 0.48]), M(G.sph, glow(0xffe2b0), [x, y - 0.32, z], 0.1));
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
      const palm = (x, z, k = 1.8) => {
        const pl = plant(T);
        pl.scale.setScalar(WK.people ? 0.75 + k * 0.2 : k); // the demo's plant is already a person's size
        pl.position.set(x, 0, z);
        add(pl);
      };
      const sofa = (x, z, ry, len, c = 0x556b5d) => {
        const g = new THREE.Group();
        g.position.set(x, 0, z);
        g.rotation.y = ry;
        const real = WK.people && envModel("sofa_03", { w: len });
        if (real) {
          g.add(real);
          add(g);
          return;
        }
        g.add(B(len, 0.34, 0.9, 0, 0.12, 0, c, 0.03), B(len, 0.55, 0.2, 0, 0.4, -0.38, c, 0.03));
        for (const sd of [-1, 1]) g.add(B(0.22, 0.5, 0.9, sd * (len / 2 - 0.11), 0.2, 0, c, 0.03));
        add(g);
      };
      // ── the mood and the shell ──
      scene.background = new THREE.Color(0x1c1411);
      scene.fog = new THREE.Fog(0x1c1411, 70, 130);
      hemi.color.setHex(0xffe6cc);
      hemi.groundColor.setHex(0x6a5040);
      const brick = (len) =>
        WK.people
          ? realMat("brick", len, H)
          : toon(0xffffff, {
              map: tex(
                256,
                256,
                (g, w, h) => {
                  let sd = 7;
                  const r = () => (sd = (sd * 1664525 + 1013904223) >>> 0) / 4294967296;
                  g.fillStyle = "#927f6c";
                  g.fillRect(0, 0, w, h);
                  for (let row = 0; row < 8; row++)
                    for (let c = -1; c < 4; c++) {
                      const k = r();
                      g.fillStyle = `hsl(${12 + r() * 10},${k > 0.93 ? 16 : 40 + r() * 16}%,${k < 0.12 ? 26 : 34 + r() * 11}%)`;
                      g.fillRect(c * 64 + (row % 2 ? 32 : 0) + 2, row * 32 + 2, 60, 28);
                    }
                },
                [len / 2.4, H / 2.4],
              ),
            });
      add(
        B(W + 1.2, 0.9, D + 1.2, 0, -1.02, zc, 0x2a211c),
        M(
          G.box,
          WK.people ? realMat("floor", W, D) : toon(0xffffff, { map: floorTex(["#a9743f", "#9c6936", "planks"], [W / 3, D / 3]) }),
          [0, -0.05, zc],
          [W, 0.1, D],
        ),
      );
      add(
        B(W + 1.2, H, 0.6, 0, 0, zB - 0.3, brick(W)),
        B(0.6, H, D + 0.6, x0 - 0.3, 0, zc, brick(D)),
        B(W + 1.2, 0.3, 0.8, 0, H, zB - 0.3, steel),
        B(0.8, 0.3, D + 0.6, x0 - 0.3, H, zc, steel),
      );
      // the two walls and the ceiling the draft leaves out are planes that face inwards: the overview and free fly see
      // through them from outside, walk view is inside a closed hall
      add(
        M(G.plane, brick(D), [x1, H / 2, zc], [D, H, 1], [0, -Math.PI / 2, 0]),
        M(G.plane, brick(W), [0, H / 2, zF], [W, H, 1], [0, Math.PI, 0]),
        M(G.plane, toon(0x241a15), [0, H, zc], [W, D, 1], [Math.PI / 2, 0, 0]),
      );
      // tall steel windows with late sun, and the light they throw on the floor
      // kept and tagged: the time of day and the weather tint the sky behind the glass
      const winM = keep(
        "loftWin" + !!WK.people,
        () =>
          new THREE.MeshBasicMaterial({
            userData: { amb: "window" },
            map: tex(64, 128, (g) => {
              const gr = g.createLinearGradient(0, 0, 0, 128);
              gr.addColorStop(0, "#ffd9a0");
              gr.addColorStop(0.55, "#ffb777");
              gr.addColorStop(1, "#ff9a6b");
              g.fillStyle = gr;
              g.fillRect(0, 0, 64, 128);
              if (!WK.people) return;
              // people mode: the city in front of the low sun
              let sd = 5;
              const r = () => (sd = (sd * 1664525 + 1013904223) >>> 0) / 4294967296;
              for (let x = 0; x < 64;) {
                const bw = 4 + r() * 8,
                  bh = 14 + r() * 40;
                g.fillStyle = `hsl(${18 + r() * 14},${16 + r() * 10}%,${14 + r() * 10}%)`;
                g.fillRect(x, 128 - bh, bw, bh);
                g.fillStyle = "rgba(255,214,150,0.8)";
                for (let y = 128 - bh + 3; y < 126; y += 4) if (r() < 0.35) g.fillRect(x + 1 + Math.floor(r() * (bw - 2)), y, 1, 2);
                x += bw;
              }
            }),
          }),
      );
      const patchM = keep("loftPatch", () =>
        glow(0xffb060, { transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false, userData: { amb: "sunpatch" } }),
      );
      const halfDisc = new THREE.CircleGeometry(1, 32, 0, Math.PI),
        archM = WK.people ? keep("loftArch", () => glow(0xffd9a0, { userData: { amb: "window" } })) : winM; // above the skyline there is only sky
      const win = (x, z, side, w = 4.6, y0 = 3.6, h = 3.4) => {
        const g = new THREE.Group();
        g.position.set(x, 0, z);
        g.rotation.y = side ? Math.PI / 2 : 0;
        // the arch is a half disc that starts where the pane ends: a whole disc lay in the pane's own plane and flickered
        g.add(B(w, h, 0.06, 0, y0, 0, winM), M(halfDisc, archM, [0, y0 + h, 0.03], [w / 2, w / 2, 1]));
        for (let k = 0; k <= 4; k++) g.add(B(0.08, h + (k === 2 ? w / 2 : k % 4 ? w * 0.43 : 0), 0.1, -w / 2 + (k * w) / 4, y0, 0.05, steel));
        for (let k = 0; k <= 3; k++) g.add(B(w, 0.08, 0.1, 0, y0 + (k * h) / 3, 0.05, steel));
        g.add(B(w + 0.5, 0.16, 0.4, 0, y0 - 0.16, 0.1, 0x3a2f28));
        add(g);
        if (side) return;
        const a = y0 / 34,
          b = (y0 + h + w / 2) / 34,
          q = new THREE.BufferGeometry();
        q.setAttribute(
          "position",
          new THREE.Float32BufferAttribute(
            [
              x - w / 2 + 12 * a,
              0.02,
              z + 20 * a,
              x + w / 2 + 12 * a,
              0.02,
              z + 20 * a,
              x + w / 2 + 12 * b,
              0.02,
              z + 20 * b,
              x - w / 2 + 12 * b,
              0.02,
              z + 20 * b,
            ],
            3,
          ),
        );
        q.setIndex([0, 2, 1, 0, 3, 2]);
        add(new THREE.Mesh(q, patchM));
      };
      const mzX = x0 + 0.4 + st.SW / 2, // mezzanine centre
        mzZ = zB + st.SD / 2;
      for (let x = x0 + st.SW + 5; x < x1 - 3; x += 7.5) win(x, zB + 0.02, 0);
      win(x0 + 0.02, zB + st.SD + 3.5, 1, 4.4);
      for (const k of [0.3, 0.68]) {
        const z = zB + D * k;
        add(B(W, 0.3, 0.22, 0, H - 0.5, z, steel), B(W, 0.1, 0.16, 0, H - 1.0, z, steel));
        for (let x = x0 + 1.5; x < x1; x += 3.1) add(B(0.08, 0.5, 0.08, x, H - 1.0, z, steel));
      }
      {
        const neon = new THREE.Mesh(
          G.plane,
          new THREE.MeshBasicMaterial({
            transparent: true,
            map: tex(512, 128, (g) => {
              g.font = "700 84px system-ui, sans-serif";
              g.textAlign = "center";
              g.textBaseline = "middle";
              g.shadowColor = "#ff7ab8";
              g.shadowBlur = 18;
              g.fillStyle = "#ff7ab8";
              g.fillText("ship it ✦", 256, 66);
            }),
          }),
        );
        neon.scale.set(3.4, 0.85, 1);
        neon.position.set(x1 - RBW - 3.5, 5.6, zB + 0.03);
        add(neon);
      }
      // ── mezzanine: the Monitor room on top (the shared Monitor room, lifted), a library below ──
      add(B(st.SW, 0.3, st.SD, mzX, TOP - 0.42, mzZ, 0x3a2f28));
      for (const x of [mzX + st.SW / 2 - 0.2, mzX]) add(B(0.22, TOP - 0.4, 0.22, x, 0, zB + st.SD - 0.15, steel));
      for (let k = 0; k <= Math.round(st.SW / 1.2); k++)
        add(B(0.06, 1.0, 0.06, mzX - st.SW / 2 + 0.1 + (k * (st.SW - 0.2)) / Math.round(st.SW / 1.2), TOP, zB + st.SD - 0.05, steel));
      add(
        B(st.SW, 0.07, 0.09, mzX, TOP + 1.0, zB + st.SD - 0.05, steel),
        B(st.SW - 0.2, 0.8, 0.03, mzX, TOP + 0.1, zB + st.SD - 0.05, glow(0xffe8cf, { transparent: true, opacity: 0.14, depthWrite: false })),
      );
      for (let k = 0; k <= 5; k++) add(B(0.06, 1.0, 0.06, mzX + st.SW / 2 - 0.05, TOP, zB + st.SD - 0.05 - k * ((st.SD - 2.2) / 5), steel));
      add(B(0.09, 0.07, st.SD - 2.2, mzX + st.SW / 2 - 0.05, TOP + 1.0, zB + st.SD / 2 + 1.1, steel));
      for (let k = 0; k < 10; k++) {
        const step = B(0.7, 0.1, 1.6, mzX + st.SW / 2 + 0.35 + k * 0.7, TOP - 0.38 - k * 0.38, zB + 1.0, wood); // stairs along the back wall
        step.userData.walk = true; // walked on, not walked into
        add(step);
      }
      add(
        B(7.0, 0.06, 0.06, mzX + st.SW / 2 + 3.5, TOP / 2 + 0.95, zB + 1.84, steel).rotateZ(-Math.atan2(TOP, 7.0)),
        B(0.06, 1.0, 0.06, mzX + st.SW / 2 + 6.9, 0, zB + 1.84, steel),
      ); // handrail
      for (let k = 0; k < 3; k++) {
        const bs = bookshelf(T);
        bs.position.set(mzX - st.SW / 2 + 2.2 + k * 3.4, 0, zB + 0.45);
        add(bs);
      }
      {
        const bb = kitProp(T, "seat");
        bb.position.set(mzX + 2.5, 0, zB + 3.6);
        add(bb);
      }
      // ── kitchen along the back wall on the right, with its bar ──
      const kX = x1 - RBW / 2 - 0.3,
        kL = RBW - 2;
      add(
        B(kL, 1.05, 1, kX, 0, zB + 0.6, 0x2f4a43, 0.02),
        B(kL + 0.2, 0.09, 1.1, kX, 1.05, zB + 0.6, 0xc79a66),
        B(1.4, 2.7, 1.2, x1 - 1.1, 0, zB + 0.7, 0xdfe3e6, 0.02),
        B(0.06, 1.1, 0.05, x1 - 1.65, 1.1, zB + 1.32, 0x9aa3ad),
      );
      add(
        B(0.8, 0.75, 0.6, kX - kL / 2 + 0.9, 1.14, zB + 0.6, 0x23232b),
        B(0.3, 0.08, 0.02, kX - kL / 2 + 0.9, 1.6, zB + 0.92, glow(0x3ecf8e)),
        B(kL - 2, 0.08, 0.5, kX - 0.6, 3.0, zB + 0.3, wood),
      );
      for (let k = 0; k < 8; k++)
        add(M(G.cyl, toon([0xf5f3ee, 0xd9534f, 0x4f8cff, 0xf2c14e, 0x3ecf8e][k % 5]), [kX - kL / 2 + 0.8 + k * 1.05, 3.18, zB + 0.3], [0.1, 0.2, 0.1]));
      const iZ = zB + 4.0;
      add(B(kL - 3.6, 1.05, 1.2, kX - 0.4, 0, iZ, 0xf1ece4, 0.02), B(kL - 3.3, 0.1, 1.4, kX - 0.4, 1.05, iZ, wood));
      for (let k = 0; k < 4; k++) {
        const stool = WK.people && envModel("metal_stool_01", { h: 0.74 });
        if (stool) {
          stool.position.set(kX - 2.8 + k * 1.6, 0, iZ + 1.25);
          add(stool);
        } else
          add(
            M(G.cyl, toon(0xc79a66), [kX - 2.8 + k * 1.6, 0.76, iZ + 1.25], [0.27, 0.08, 0.27], [0, 0, 0], 0.04),
            M(G.cyl, steel, [kX - 2.8 + k * 1.6, 0.37, iZ + 1.25], [0.04, 0.74, 0.04]),
          );
      }
      add(
        M(G.sph, toon(0xf5a524), [kX + 0.5, 1.3, iZ], 0.16),
        M(G.sph, toon(0xd9534f), [kX + 0.8, 1.3, iZ + 0.2], 0.16),
        M(G.cyl, toon(0xf5f3ee), [kX + 0.6, 1.18, iZ + 0.1], [0.3, 0.06, 0.3]),
      );
      for (const dx of [-2.4, -0.4, 1.6]) pendant(kX + dx, iZ, 3.4, 0x2f4a43);
      sign("Bếp · quầy bar", kX - 0.4, 3.9, iZ);
      WK.zones.push({ name: "Bếp", x0: x1 - RBW, z0: zB, x1, z1: Math.min(-0.3, iZ + 3) });
      // ── the glass room at the front right: the PM room ──
      {
        const gx0 = x1 - RBW + 1.6,
          gx1 = x1 - 0.5,
          gz0 = zF - 8.6,
          gz1 = zF - 0.6,
          GH = 3.5,
          mx = (gx0 + gx1) / 2,
          mz = (gz0 + gz1) / 2,
          gl = glow(0xd6ecff, { transparent: true, opacity: 0.2, depthWrite: false, side: THREE.DoubleSide }),
          door = [gx0 + 2.2, gx0 + 3.6]; // the gap in the pane that faces the hall
        add(
          B(gx1 - gx0, 0.03, gz1 - gz0, mx, 0.0, mz, 0x3f4d5a),
          B(0.06, GH, gz1 - gz0, gx0, 0, mz, gl),
          B(door[0] - gx0, GH, 0.06, (gx0 + door[0]) / 2, 0, gz0, gl),
          B(gx1 - door[1], GH, 0.06, (door[1] + gx1) / 2, 0, gz0, gl),
        );
        for (const [x, z] of [
          [gx0, gz0],
          [gx1, gz0],
          [gx0, gz1],
          [gx1, gz1],
          [gx0, mz],
          [door[0], gz0],
          [door[1], gz0],
        ])
          add(B(0.14, GH, 0.14, x, 0, z, steel));
        add(
          B(gx1 - gx0, 0.14, 0.14, mx, GH, gz0, steel),
          B(0.14, 0.14, gz1 - gz0, gx0, GH, mz, steel),
          B(0.14, 0.14, gz1 - gz0, gx1, GH, mz, steel),
          B(gx1 - gx0, 0.14, 0.14, mx, GH, gz1, steel),
        );
        add(B(4.2, 0.1, 1.7, mx + 0.6, 0.72, mz + 0.9, 0xd9a05b, 0.03), B(3.4, 0.72, 0.12, mx + 0.6, 0, mz + 0.9, wood));
        for (const dx of [-1.4, 0, 1.4])
          for (const sd of [-1, 1])
            add(
              B(0.5, 0.08, 0.5, mx + 0.6 + dx, 0.42, mz + 0.9 + sd * 1.35, 0x8f6238, 0.06),
              B(0.07, 0.42, 0.07, mx + 0.6 + dx, 0, mz + 0.9 + sd * 1.35, steel),
            );
        add(B(3.2, 1.5, 0.05, mx + 0.6, 1.0, gz1 - 0.1, 0xf4f1ea, 0.02));
        pendant(mx + 0.6, mz + 0.9, 2.9, 0xf2c14e);
        sign("Phòng PM", mx, GH + 0.7, gz0);
        const g = new THREE.Group();
        g.position.set(mx, 0, mz);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3((door[0] + door[1]) / 2 - mx, 0, gz0 + 1.3 - mz); // just inside the door
        WK.zones.push({ name: "Phòng PM", x0: gx0, z0: gz0, x1: gx1, z1: gz1 });
      }
      return {
        lobbyX: x0,
        stationX: mzX - st.SW / 2,
        stationY: TOP,
        stationZ: mzZ,
        room: () => null,
        yardX: x0 + LBW / 2 - 0.4,
        yardZ: GAP + 3.9,
        yardW: 12,
        yardD: 7.4,
        yardName: "Góc sofa",
        open: true,
        ceiling: H,
        pmFace: Math.PI,
        // the mezzanine can be walked: its deck, and the stairs along the back wall as a ramp down to the floor
        deck: { x0: mzX - st.SW / 2, z0: zB, x1: mzX + st.SW / 2, z1: zB + st.SD, y: TOP },
        stairs: { x0: mzX + st.SW / 2, z0: zB + 0.2, x1: mzX + st.SW / 2 + 7.0, z1: zB + 1.8, y0: TOP, y1: 0 },
        rackZ: (SD) => [-SD / 2 + 3.4, -SD / 2 + 4.4],
        // the clusters: a rug in two tones, rows of desks under pendant lamps, a hanging name
        rooms() {
          let look = 0;
          const cat = kitProp(T, "pet");
          cat.position.set(x0 + LBW + 1.2, 0, GAP / 2 + 3.2);
          add(cat);
          for (const h of hoods) {
            const rw = h.w + (P ? 1.4 : 2.2),
              rd = h.d + (P ? 0.8 : 1.6),
              rx = h.x + h.w / 2 - (P ? 0 : 0.3),
              rz = h.z + h.d / 2,
              hx = "#" + new THREE.Color(h.hue).lerp(new THREE.Color(0xffffff), 0.35).getHexString();
            // people mode: woven rugs in muted tones, as in the walk demo; chibis: the draft's bright felt
            const [outer, inner] = WK.people
              ? [
                  [0x2c2623, 0.8],
                  [0x3a322d, 0.86],
                ]
              : [
                  [0x3a2a22, 0.35],
                  [0xf1e6d6, 0.55],
                ];
            add(
              rug(rw, rd, rx, rz, new THREE.Color(h.hue).lerp(new THREE.Color(outer[0]), outer[1]).getHex(), 0.004),
              rug(rw - 0.7, rd - 0.7, rx, rz, new THREE.Color(h.hue).lerp(new THREE.Color(inner[0]), inner[1]).getHex(), 0.008),
            );
            kit.roomCenters.push({ name: h.p.proj.name, pos: new THREE.Vector3(rx, 0.6, rz), zoom: Math.min(1.5, 30 / Math.max(rw, rd)) });
            WK.zones.push({ name: h.p.proj.name, x0: rx - rw / 2, z0: rz - rd / 2, x1: rx + rw / 2, z1: rz + rd / 2 });
            const rl = label(h.p.proj.name, {
              kind: "room",
              color: hx,
              size: 0.7,
              plate: T.ui["--card"] + "dd",
              edge: hx + "88",
              font: `800 44px "${kit.FONT}", sans-serif`,
            });
            rl.position.set(rx, P ? 3.4 : 4.9, rz - rd / 2 + 0.5);
            add(rl);
            for (const r of h.rows) {
              const C2 = new THREE.Group(),
                n = r.wt.agents.length;
              C2.position.set(h.x + r.x, 0, h.z + r.z);
              C2.rotation.y = r.col ? Math.PI / 2 : 0; // a column faces the room
              add(C2);
              C2.userData.wt = r.wt.name;
              anchors.set(r.wt.name, C2);
              r.wt.agents.forEach((a) => ((a.branch = r.wt.branch), (a.room = h.p.proj.name)));
              r.wt.agents.forEach((a, k) => {
                const at = r.at[k],
                  dir = r.col ? -1 : 1; // a column runs towards the front: that is -x in its own turned frame
                addAgent(T, a, C2, dir * at, 0, false, look + k * 5);
                // people: the subagents sit in the same line, right beside their parent, not in a huddle before its desk
                if (P)
                  kit.agents3d.filter((x) => x.data.helper && x.data.parentId === a.id).forEach((hp, j) => hp.group.position.set(dir * (1.65 + j * SUB), 0, 0));
                const dk = P ? 0.52 : 0.8, // the desk is this far in front of the sitter
                  wx = h.x + r.x + (r.col ? dk : at),
                  wz = h.z + r.z + (r.col ? at : dk);
                pendant(wx, wz, P ? 2.9 : TOP + 0.2);
              });
              look += 4;
              const span = r.at.at(-1) - STEP;
              sign(`${r.wt.name}  ·  ${r.wt.branch}`, h.x + r.x + (r.col ? -0.2 : span / 2), P ? 2.5 : 3.5, h.z + r.z + (r.col ? span / 2 : -0.5));
              r.wt.ports.forEach(([port, cmd], pi) => {
                const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                l.position.set(h.x + r.x + (r.col ? -0.9 : -1.3), 1.6 - pi * 0.5, h.z + r.z + (r.col ? -1.2 : -0.6));
                add(l);
              });
            }
            palm(rx + rw / 2 + 0.7, rz + rd / 2 - 0.6, 1.7);
            // idle agents walk to the bar for coffee, to the cat, and to the sofas
            spots.set(h.p.proj.name, {
              coffee: new THREE.Vector3(kX - 0.4, 0, iZ + 2.1),
              cat: cat.position.clone().add(new THREE.Vector3(0, 0, 0.6)),
              catObj: cat,
              sofa: [new THREE.Vector3(x0 + LBW / 2 - 1.2, 0, GAP + 2.9), new THREE.Vector3(x0 + LBW / 2 + 0.6, 0, GAP + 2.9)],
            });
          }
          const bs = bookshelf(T);
          bs.position.set(x0 + LBW + 0.6, 0, GAP + 6.5);
          bs.rotation.y = Math.PI / 2;
          add(bs);
          palm(x0 + LBW + 0.9, -1.2, 2);
          palm(x1 - RBW - 0.6, GAP + 1.2, 1.9);
          palm(x1 - 1.2, -1.4, 2);
          WK.zones.push({ name: "Lối đi", x0, z0: 0, x1, z1: GAP });
        },
        // the sofa corner in front of the mezzanine: background sessions sit here
        yard(T2, R, LWd, LDp) {
          const at = (x, z) => [R.position.x + x, R.position.z + z];
          add(rug(LWd - 0.6, LDp - 1.0, ...at(0, 0), 0x7a3b3b, 0.004));
          sofa(...at(0, -LDp / 2 + 1.1), 0, 4.2);
          sofa(...at(-LWd / 2 + 1.0, 0.6), Math.PI / 2, 3.0);
          const table = WK.people && envModel("modern_coffee_table_01", { w: 1.3 });
          if (table) {
            table.position.set(R.position.x + 0.2, 0, R.position.z + 0.6);
            add(table);
          } else
            add(
              M(G.cyl, wood, [R.position.x + 0.2, 0.3, R.position.z + 0.6], [0.8, 0.06, 0.8], [0, 0, 0], 0.04),
              M(G.cyl, toon(0x6a4526), [R.position.x + 0.2, 0.14, R.position.z + 0.6], [0.08, 0.28, 0.08]),
            );
          add(
            B(0.06, 2.6, 0.06, ...[R.position.x - LWd / 2 + 0.7, 0, R.position.z - LDp / 2 + 0.9], steel),
            M(G.cone, toon(0xf2c14e), [R.position.x - LWd / 2 + 0.7, 2.75, R.position.z - LDp / 2 + 0.9], [0.42, 0.42, 0.42]),
          );
          palm(R.position.x + LWd / 2 + 0.2, R.position.z - LDp / 2 + 0.6, 2);
          const l = label("Góc sofa · chạy nền", {
            kind: "sign",
            size: 0.3,
            color: T2.ui["--text"],
            plate: T2.ui["--card"] + "ee",
            edge: T2.ui["--gold"] + "88",
          });
          l.position.set(0, 3.0, 0);
          R.add(l);
          kit.yard.forEach((a) => (a.room = "yard"));
          kit.yard.forEach((a, i) => addAgent(T2, a, R, i % 2 ? -1.0 : 3.0, i % 2 ? 2.4 : 0.6 + Math.floor(i / 2) * 1.6, true, 40 + i));
        },
        // the lobby by the door on the left wall: logo, reception, the courier waiting
        lobby(T2) {
          const dz = zF - 3.2, // door
            lz = zF - 6.2;
          add(
            B(0.12, 3.5, 2.2, x0 + 0.06, 0, dz, 0x2f4a43),
            B(0.14, 0.9, 2.2, x0 + 0.07, 3.5, dz, winM),
            B(0.2, 4.5, 0.16, x0 + 0.1, 0, dz - 1.2, steel),
            B(0.2, 4.5, 0.16, x0 + 0.1, 0, dz + 1.2, steel),
            M(G.sph, toon(0xd9b26a), [x0 + 0.2, 1.7, dz - 0.8], 0.08),
            B(2.4, 0.03, 1.6, x0 + 1.4, 0.0, dz, 0x4a4038),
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
          logo.scale.set(5.2, 1.6, 1);
          logo.position.set(x0 + 0.04, 4.4, lz);
          logo.rotation.y = Math.PI / 2;
          add(logo, B(0.1, 1.8, 5.5, x0 + 0.02, 3.5, lz, 0x14131a));
          add(
            B(0.9, 1.05, 3.2, x0 + 3.4, 0, lz, wood, 0.02),
            B(1.05, 0.08, 3.4, x0 + 3.4, 1.05, lz, 0x2f4a43),
            B(0.04, 0.5, 3.2, x0 + 3.87, 0.4, lz, 0xf5a524),
          );
          add(B(0.06, 2.0, 0.06, x0 + 0.9, 0, zF - 1.0, steel)); // coat rack
          {
            const bk = new THREE.Group(); // a bicycle against the front wall
            bk.position.set(x0 + 7.2, 0, zF - 0.7);
            bk.rotation.y = 0.2;
            for (const sd of [-1, 1]) bk.add(M(G.tor, toon(0x1c1c22), [sd * 0.62, 0.48, 0], [0.46, 0.46, 0.46]));
            bk.add(
              M(G.box, toon(0xd9534f), [0, 0.82, 0], [1.1, 0.06, 0.06], [0, 0, 0.12]),
              M(G.box, toon(0xd9534f), [-0.25, 0.62, 0], [0.75, 0.06, 0.06], [0, 0, -0.75]),
              M(G.box, toon(0xd9534f), [0.25, 0.62, 0], [0.75, 0.06, 0.06], [0, 0, 0.85]),
              M(G.box, toon(0x23232b), [-0.3, 0.98, 0], [0.3, 0.07, 0.14]),
              M(G.box, toon(0x23232b), [0.52, 1.02, 0], [0.06, 0.06, 0.5]),
            );
            add(bk);
          }
          palm(x0 + 1.0, zF - 8.4, 1.9);
          const rl = label("Sảnh · lễ tân", {
            kind: "room",
            color: T2.ui["--gold"],
            size: 0.7,
            plate: T2.ui["--card"] + "dd",
            edge: T2.ui["--gold"] + "88",
            font: `800 44px "${kit.FONT}", sans-serif`,
          });
          rl.position.set(x0 + 3.6, 3.6, lz + 1.4);
          add(rl);
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(x0 + 5.5, 0.6, zF - 4.4), zoom: 1.5 });
          WK.zones.push({ name: "Sảnh", x0, z0: zF - 8.8, x1: x0 + LBW - 0.5, z1: zF });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, x0 + 6.4, zF - 3.4);
        },
        // the Monitor room's courier waits at the foot of the stairs, not on the mezzanine
        done() {
          if (!kit.mcourier) return;
          kit.world.updateMatrixWorld(true);
          const hub = new THREE.Group();
          add(hub);
          hub.attach(kit.mcourier.group);
          kit.mcourier.group.position.set(mzX + st.SW / 2 + 3.2, 0, zB + 3.4);
          kit.mcourier.group.rotation.set(0, 0, 0);
          kit.mcourier.home = kit.mcourier.group.localToWorld(new THREE.Vector3());
        },
      };
    },
  };
};
