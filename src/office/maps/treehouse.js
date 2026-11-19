// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";

// Draft L (docs/ui-sandbox/2026-11-17-office-layouts.html, "Làng nhà cây"), with live data: a village in an old forest.
// Each project has a giant tree; each worktree a timber deck on it, the first low at the front, the next a storey higher
// and further back towards the trunk, stairs between them; agents sit at desks facing the clearing, their subagents in
// front of them by the rail. Rope bridges join the trees' low decks; a stair climbs to the middle tree's from its camp
// (the lobby). The PM's log cabin stands at the left of the clearing, the campfire where background sessions sit at its
// right, and the lookout on stilts beyond the last tree is the Monitor room. The forest grows a tree per project.
export default (kit) => {
  const { G, M, WK, addAgent, anchors, envModel, glow, hemi, keep, kitProp, label, makeCourier, realMat, scene, spots, tex, toon } = kit;
  return {
    name: "Làng nhà cây",
    env: ["fern_02", "rock_moss_set_01", "wooden_lantern_01", "wooden_crate_01", "wooden_bucket_01", "potted_plant_02"],
    layout({ T, plans, st, GAP }) {
      const SLOT = 3.2,
        PD = 7.4, // a deck's depth: a walkway behind the desks and one in front
        Y0 = 2.8,
        RISE = 2.6,
        PER = 1.6,
        BG = 5.4, // between two trees: a rope bridge, or the stair up from the camp
        RS = 1.6, // a stair's width
        HUE = [0x8fb83a, 0xf59e42, 0x4f8cff, 0xe5669a, 0x2bb7a3, 0xb48aff],
        zf0 = -0.6; // the low decks' front edge
      const trees = plans.map((p, i) => {
        const wts = p.proj.worktrees,
          w = Math.max(10, Math.max(1, ...wts.map((wt) => wt.agents.length)) * SLOT + 5.2); // room to walk round the desks at both ends
        return {
          p,
          i,
          hue: HUE[i % HUE.length],
          w,
          decks: wts.map((wt, k) => ({ wt, k, y: Y0 + RISE * k, z1: zf0 - k * (PD + RISE * PER), z0: zf0 - k * (PD + RISE * PER) - PD })),
        };
      });
      const LOOK = { w: st.SW + 3, d: st.SD + 3, y: 3.4 },
        LG = LOOK.y * PER + 1.2; // the gap before the lookout: its stair
      let at = 0;
      for (const t of trees) (Object.assign(t, { x0: at, x1: at + t.w, xc: at + t.w / 2 }), (at += t.w + BG));
      const lx0 = at - BG + LG;
      const total = lx0 + LOOK.w,
        sh = -total / 2;
      for (const t of trees) ((t.x0 += sh), (t.x1 += sh), (t.xc += sh));
      const mx0 = lx0 + sh,
        mx1 = mx0 + LOOK.w,
        mz1 = zf0,
        mz0 = mz1 - LOOK.d;
      const c = trees[Math.floor(trees.length / 2)] ?? null,
        x0 = (trees[0]?.x0 ?? mx0) - 12,
        x1 = mx1 + 4,
        zBack = Math.min(mz0, ...trees.map((t) => t.decks.at(-1).z0)) - 8,
        zFront = GAP + 12;
      // ── helpers ──
      const add = (...m) => kit.world.add(...m);
      const mt = (cc) => (typeof cc === "number" ? toon(cc) : cc);
      const B = (w, h, d, x, y, z, cc, ink = 0) => M(G.box, mt(cc), [x, y + h / 2, z], [w, h, d], [0, 0, 0], ink);
      const walkOn = (m) => ((m.userData.walk = true), m);
      const wood = toon(0x8a5f3c),
        dark = toon(0x5a3a22),
        rope = toon(0xc9b38a);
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
      const boards = (w, d) =>
        keep(`treeDeck${Math.round(w)}x${Math.round(d)}`, () =>
          toon(0xffffff, {
            map: tex(
              64,
              64,
              (g) => {
                g.fillStyle = "#b88a5c";
                g.fillRect(0, 0, 64, 64);
                g.fillStyle = "#8a6440";
                for (let i = 0; i < 64; i += 8) g.fillRect(i, 0, 1.5, 64);
                for (let i = 0; i < 64; i += 8) g.fillRect(i, ((i * 7) % 64) | 0, 8, 1);
              },
              [w / 2, d / 2],
            ),
          }),
        );
      const bark = keep("treeBark", () =>
        toon(0xffffff, {
          map: tex(
            32,
            64,
            (g) => {
              g.fillStyle = "#5a3e28";
              g.fillRect(0, 0, 32, 64);
              g.fillStyle = "#3f2a1a";
              for (let x = 0; x < 32; x += 5) g.fillRect(x, 0, 1.5, 64);
              g.fillStyle = "#6e4d33";
              for (let k = 0; k < 12; k++) g.fillRect((k * 11) % 32, (k * 17) % 64, 3, 6);
            },
            [3, 4],
          ),
        }),
      );
      const leaf = [0x2f6f3a, 0x3f8a48, 0x4f9a52].map((h) => toon(h));
      // ── a green morning under the canopy ──
      scene.background = new THREE.Color(0xa9d4b0);
      scene.fog = new THREE.Fog(0xa9d4b0, 90, 200);
      hemi.color.setHex(0xe2ffd6);
      hemi.groundColor.setHex(0x2a3a22);
      // the forest floor, a dirt path along the front (the walkway)
      add(
        walkOn(
          M(
            G.box,
            toon(0xffffff, { map: kit.floorTex(["#4f7f3e", "#5a8a46", "grass"], [(x1 - x0) / 4, (zFront - zBack) / 4]) }),
            [(x0 + x1) / 2, -0.05, (zBack + zFront) / 2],
            [x1 - x0, 0.1, zFront - zBack],
          ),
        ),
      );
      add(M(G.box, toon(0x9a7a56), [(x0 + x1) / 2, 0.005, GAP / 2], [x1 - x0, 0.02, GAP + 0.4]));
      const decks = [],
        stairs = [];
      // a deck: boards on joists, posts down to the ground, a rail round it except where `open` says
      const deck = (ax, bx, az, bz, y, open = {}) => {
        add(walkOn(B(bx - ax, 0.25, bz - az, (ax + bx) / 2, y - 0.25, (az + bz) / 2, boards(bx - ax, bz - az))));
        decks.push({ x0: ax, z0: az, x1: bx, z1: bz, y });
        for (const x of [ax + 0.3, bx - 0.3]) for (const z of [az + 0.3, bz - 0.3]) add(M(G.cyl, dark, [x, (y - 0.25) / 2, z], [0.16, y - 0.25, 0.16]));
        const rail = (a, b, fixed, alongX) => {
          // posts and a rail between a and b, with the gaps in `open` left out
          let p = a;
          for (const [g0, g1] of [...(open[alongX ? (fixed > (az + bz) / 2 ? "front" : "back") : fixed > (ax + bx) / 2 ? "right" : "left"] ?? []), [b, b]].sort(
            (u, v) => u[0] - v[0],
          )) {
            if (g0 > p + 0.1) {
              const len = g0 - p,
                mid = (p + g0) / 2;
              add(alongX ? B(len, 0.07, 0.08, mid, y + 0.95, fixed, wood) : B(0.08, 0.07, len, fixed, y + 0.95, mid, wood));
              add(alongX ? B(len, 0.9, 0.04, mid, y, fixed, rope) : B(0.04, 0.9, len, fixed, y, mid, rope));
            }
            p = Math.max(p, g1);
          }
        };
        rail(ax, bx, bz - 0.05, true);
        rail(ax, bx, az + 0.05, true);
        rail(az, bz, ax + 0.05, false);
        rail(az, bz, bx - 0.05, false);
        for (const [x, z] of [
          [ax + 0.3, bz - 0.3],
          [bx - 0.3, bz - 0.3],
        ])
          add(walkOn(M(G.cyl, rope, [x, y + 1.6, z], [0.01, 1.2, 0.01])), walkOn(M(G.sph, glow(0xffc46b), [x, y + 0.95, z], [0.18, 0.24, 0.18]))); // a lantern hangs over the rail, nobody walks into it
      };
      // ── the trees: a trunk behind its decks, branches to them, the crown high above and behind ──
      trees.forEach((t, i) => {
        const top = t.decks.at(-1),
          tz = top.z0 - 1.6,
          crownY = top.y + 10;
        add(M(new THREE.CylinderGeometry(0.9, 1.5, 1, 14), bark, [t.xc, (crownY + 1) / 2, tz], [1, crownY + 1, 1]));
        for (let r = 0; r < 5; r++) {
          const a = (r / 5) * Math.PI * 2;
          add(M(G.sph, bark, [t.xc + Math.cos(a) * 1.5, 0.2, tz + Math.sin(a) * 1.5], [1.0, 0.45, 0.6], [0, -a, 0]));
        }
        for (const d of t.decks) {
          for (const s of [-1, 1]) {
            const bx = t.xc + s * (t.w / 2 - 1),
              len = Math.hypot(bx - t.xc, d.z0 - tz + 0.5, 2),
              br = M(G.cyl, bark, [(bx + t.xc) / 2, d.y - 1.2, (d.z0 + 0.5 + tz) / 2], [0.25, len, 0.25]);
            br.lookAt(bx, d.y - 0.3, d.z0 + 0.5);
            br.rotateX(Math.PI / 2);
            add(br);
          }
        }
        for (const [dx, dy, dz, r, k] of [
          [0, 0, 0, 6, 0],
          [4.5, -1.2, 1.5, 4.5, 1],
          [-4.5, -1.0, 1.0, 4.8, 2],
          [1.5, 2.6, -1.5, 4.2, 1],
          [-2, -1.5, -3.5, 4.4, 0],
        ])
          add(M(G.sph, leaf[k], [t.xc + dx, crownY + dy, tz + dz], [r, r * 0.8, r]));
        const hx = "#" + new THREE.Color(t.hue).lerp(new THREE.Color(0xffffff), 0.3).getHexString();
        roomName(t.p.proj.name, t.xc, crownY - 5, tz + 6, hx);
        // its decks, stairs between them along the right side
        t.decks.forEach((d, k) => {
          const open = {};
          if (k > 0) open.front = [[t.x1 - RS, t.x1]];
          if (k < t.decks.length - 1) open.back = [[t.x1 - RS, t.x1]];
          if (k === 0) {
            // the rope bridges reach the walkway in front of the desks, the camp's stair the one behind them
            if (i > 0) open.left = [[d.z1 - 1.8, d.z1 - 0.2]];
            if (i < trees.length - 1) open.right = [[d.z1 - 1.8, d.z1 - 0.2]];
            if (t === c) (open.left ??= []).push([d.z0 + 0.1, d.z0 + 0.1 + RS]);
          }
          deck(t.x0, t.x1, d.z0, d.z1, d.y, open);
          if (k > 0) {
            const lo = t.decks[k - 1],
              zA = d.z1,
              zB = lo.z0,
              n = Math.round(RISE / 0.2);
            for (let s = 0; s < n; s++)
              add(walkOn(B(RS, RISE / n, (zB - zA) / n + 0.02, t.x1 - RS / 2, lo.y + s * (RISE / n), zB - (s + 0.5) * ((zB - zA) / n), wood)));
            stairs.push({ x0: t.x1 - RS, z0: zA, x1: t.x1, z1: zB, y0: d.y, y1: lo.y, alongZ: true });
            for (const x of [t.x1 - RS - 0.05, t.x1 + 0.05]) {
              const r = walkOn(M(G.box, rope, [x, (lo.y + d.y) / 2 + 0.95, (zA + zB) / 2], [0.05, 0.05, Math.hypot(zB - zA, RISE)]));
              r.rotation.x = -Math.atan2(RISE, zB - zA);
              add(r);
            }
          }
        });
        // the rope bridge to the next tree, at the low decks
        const nx = trees[i + 1];
        if (nx) {
          const d = t.decks[0],
            bz = d.z1 - 1.0;
          decks.push({ x0: t.x1, z0: bz - 0.8, x1: nx.x0, z1: bz + 0.8, y: d.y });
          for (let x = t.x1 + 0.2; x < nx.x0; x += 0.45) add(walkOn(B(0.36, 0.08, 1.5, x, d.y - 0.1 - Math.sin(((x - t.x1) / BG) * Math.PI) * 0.12, bz, wood)));
          for (const s of [-1, 1]) {
            const pts = [];
            for (let n = 0; n <= 10; n++) pts.push(new THREE.Vector3(t.x1 + (BG * n) / 10, d.y + 1.0 - Math.sin((n / 10) * Math.PI) * 0.25, bz + s * 0.8));
            add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color: 0xc9b38a })));
            add(B(BG, 0.9, 0.03, (t.x1 + nx.x0) / 2, d.y, bz + s * 0.82, glow(0xc9b38a, { transparent: true, opacity: 0.12, depthWrite: false })));
          }
        }
      });
      // the stair from the camp up to the middle tree's low deck, along its left side
      if (c) {
        const d = c.decks[0],
          xa = c.x0 - Y0 * PER,
          n = Math.round(Y0 / 0.2);
        for (let s = 0; s < n; s++)
          add(walkOn(B((c.x0 - xa) / n + 0.02, Y0 / n, RS, xa + (s + 0.5) * ((c.x0 - xa) / n), s * (Y0 / n), d.z0 + 0.1 + RS / 2, wood)));
        stairs.push({ x0: xa, z0: d.z0 + 0.1, x1: c.x0, z1: d.z0 + 0.1 + RS, y0: 0, y1: Y0 });
      }
      // ── the lookout on stilts beyond the last tree: the Monitor room, its stair up from the clearing ──
      {
        deck(mx0, mx1, mz0, mz1, LOOK.y, { left: [[mz1 - RS, mz1]] });
        const xa = mx0 - LOOK.y * PER,
          n = Math.round(LOOK.y / 0.2);
        for (let s = 0; s < n; s++)
          add(walkOn(B((mx0 - xa) / n + 0.02, LOOK.y / n, RS, xa + (s + 0.5) * ((mx0 - xa) / n), s * (LOOK.y / n), mz1 - RS / 2, wood)));
        stairs.push({ x0: xa, z0: mz1 - RS, x1: mx0, z1: mz1, y0: 0, y1: LOOK.y });
        add(
          M(G.cyl, dark, [mx1 - 0.5, LOOK.y + 3.5, mz0 + 0.5], [0.1, 7, 0.1]),
          M(G.plane, toon(0x5ad1ff, { side: THREE.DoubleSide }), [mx1, LOOK.y + 6.6, mz0 + 0.5], [1.2, 0.7, 1]),
        );
        sign("Chòi quan sát · Monitor", (mx0 + mx1) / 2, LOOK.y + 4.0, mz1, "#5ad1ff");
      }
      // ferns, mossy rocks and mushrooms on the forest floor, clear of the path and the camp
      for (let k = 0; k < 18; k++) {
        const x = x0 + 4 + ((k * 37) % Math.max(1, x1 - x0 - 8)),
          z = GAP + 8 + (k % 3) * 1.2;
        if (c && Math.abs(x - c.xc) < 9) continue;
        if (k % 3 === 0) real("rock_moss_set_01", { w: 1.6 }, x, z, k);
        else if (!real("fern_02", { h: 1.0 }, x, z, k)) add(M(G.sph, leaf[1], [x, 0.4, z], [0.6, 0.4, 0.6]));
        if (k % 4 === 1)
          add(M(G.cyl, toon(0xf4efe2), [x + 0.8, 0.15, z + 0.4], [0.06, 0.3, 0.06]), M(G.sph, toon(0xd9534f), [x + 0.8, 0.32, z + 0.4], [0.2, 0.1, 0.2]));
      }
      // ── the PM's log cabin at the left of the clearing ──
      {
        const ax = x0 + 2,
          bx = ax + 7,
          az = GAP + 1.0,
          bz = GAP + 7.0,
          mx = (ax + bx) / 2,
          mz = (az + bz) / 2,
          door = bx - 1.2,
          logs = keep("treeLogs", () =>
            toon(0xffffff, {
              map: tex(
                32,
                32,
                (g) => {
                  g.fillStyle = "#7a5232";
                  g.fillRect(0, 0, 32, 32);
                  g.fillStyle = "#55391f";
                  for (let y = 0; y < 32; y += 8) g.fillRect(0, y, 32, 2);
                },
                [2, 1],
              ),
            }),
          );
        for (const [a, b] of [
          [ax, door - 0.6],
          [door + 0.6, bx],
        ])
          add(B(b - a, 1.0, 0.25, (a + b) / 2, 0, az, logs), B(b - a, 0.2, 0.28, (a + b) / 2, 2.4, az, logs));
        for (const x of [ax, bx]) add(B(0.25, 2.6, bz - az, x, 0, mz, logs));
        add(B(bx - ax, 1.0, 0.25, mx, 0, bz, logs), B(bx - ax, 0.2, 0.28, mx, 2.4, bz, logs));
        add(B(1.6, 0.74, 0.8, mx - 0.8, 0, bz - 1.0, wood, 0.02));
        real("potted_plant_02", { h: 1.0 }, ax + 0.6, bz - 0.6);
        real("wooden_lantern_01", { h: 0.6 }, mx + 1.6, bz - 0.6, 0, 0.74);
        sign("Phòng PM · nhà gỗ", mx, 3.1, az);
        const g = new THREE.Group();
        g.position.set(mx, 0, mz);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3(door - mx, 0, az + 1.0 - mz);
        WK.zones.push({ name: "Phòng PM", x0: ax, z0: az, x1: bx, z1: bz });
      }
      const fire = { x: c ? c.xc + 11 : mx0 - 10, w: 8, d: 6 };
      return {
        lobbyX: c ? c.xc - 6 : 0,
        stationX: mx0 + 0.6,
        stationY: LOOK.y,
        stationZ: (mz0 + mz1) / 2,
        room: () => null,
        yardX: fire.x,
        yardZ: GAP + 1.0 + fire.d / 2,
        yardW: fire.w,
        yardD: fire.d,
        yardName: "Lửa trại",
        open: true,
        dir: [0.3, 0.7, 1],
        pmFace: Math.PI,
        stationFloor: (w, d) => boards(w, d),
        decks,
        stairs,
        rooms() {
          let look = 0;
          for (const t of trees) {
            const name = t.p.proj.name;
            for (const d of t.decks) {
              const { wt } = d,
                n = Math.max(1, wt.agents.length),
                zc = (d.z0 + d.z1) / 2,
                C2 = new THREE.Group();
              C2.position.set(t.xc - ((n - 1) * SLOT) / 2, d.y, zc - 1.2); // facing the clearing
              add(C2);
              C2.userData.wt = wt.name;
              anchors.set(wt.name, C2);
              wt.agents.forEach((a) => ((a.branch = wt.branch), (a.room = name)));
              wt.agents.forEach((a, k) => {
                a.helperAt = (q) => (q === 0 ? [1.7, 0] : [((q - 1) % 3) * 1.1 - 1.1, 1.5 + 1.15 * Math.floor((q - 1) / 3)]);
                addAgent(T, a, C2, k * SLOT, 0, false, look + k * 5);
              });
              look += 4;
              sign(`${wt.name}  ·  ${wt.branch}`, t.xc, d.y + 2.9, d.z1 - 0.3);
              wt.ports.forEach(([port, cmd], pi) => {
                const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                l.position.set(t.x0 + 0.5, d.y + 1.6 - pi * 0.5, zc - 1.2);
                kit.world.add(l);
              });
            }
            const d0 = t.decks[0],
              cat = kitProp(T, "pet");
            cat.position.set(t.x0 + 1.0, d0.y, d0.z1 - 0.9);
            add(cat);
            add(B(0.9, 0.7, 0.6, t.x1 - 2.4, d0.y, d0.z1 - 0.8, wood), M(G.cyl, toon(0xd9534f), [t.x1 - 2.4, d0.y + 0.88, d0.z1 - 0.8], [0.14, 0.36, 0.14]));
            kit.roomCenters.push({ name, pos: new THREE.Vector3(t.xc, d0.y + 0.6, d0.z1 - 0.9), zoom: Math.min(1.5, 22 / t.w) });
            WK.zones.push({ name, x0: t.x0, z0: t.decks.at(-1).z0 - 3, x1: t.x1, z1: zf0 });
            spots.set(name, {
              coffee: new THREE.Vector3(t.x1 - 2.4, d0.y, d0.z1 - 1.5),
              cat: new THREE.Vector3(t.x0 + 1.6, d0.y, d0.z1 - 0.9),
              catObj: cat,
              sofa: [new THREE.Vector3(t.xc - 0.8, d0.y, d0.z1 - 0.9), new THREE.Vector3(t.xc + 0.8, d0.y, d0.z1 - 0.9)],
            });
          }
          WK.zones.push({ name: "Lối đi", x0, z0: zf0, x1, z1: GAP, y: 0 });
        },
        // the campfire in the clearing: a ring of stones, the fire, logs to sit on
        yard(T2, R, LWd, LDp) {
          for (let k = 0; k < 10; k++) {
            const a = (k / 10) * Math.PI * 2;
            R.add(M(G.sph, toon(0x8e8578), [Math.cos(a) * 0.9, 0.12, Math.sin(a) * 0.9], [0.22, 0.16, 0.22]));
          }
          R.add(M(G.cone, glow(0xff8a3a), [0, 0.5, 0], [0.45, 0.9, 0.45]), M(G.cone, glow(0xffd06b), [0, 0.42, 0], [0.25, 0.6, 0.25]));
          for (const [x, z, ry] of [
            [-2.2, 0, Math.PI / 2],
            [2.2, 0, Math.PI / 2],
            [0, 2.0, 0],
          ])
            R.add(M(G.cyl, bark, [x, 0.25, z], [0.25, 2.0, 0.25], [Math.PI / 2, ry, 0]));
          const l = label("Lửa trại · chạy nền", {
            kind: "sign",
            size: 0.3,
            color: T2.ui["--text"],
            plate: T2.ui["--card"] + "ee",
            edge: T2.ui["--gold"] + "88",
          });
          l.position.set(0, 2.4, 0);
          R.add(l);
          kit.yard.forEach((a) => (a.room = "yard"));
          kit.yard.forEach((a, i) => addAgent(T2, a, R, -2.8 + (i % 4) * 1.9, -1.4 + Math.floor(i / 4) * 2.8, true, 40 + i));
        },
        // the camp under the middle tree: tents, a board, lanterns on poles; the courier waits by the stair
        lobby(T2) {
          const cx = c ? c.xc - 4 : 0,
            cz = GAP + 3.5;
          for (const [dx, col] of [
            [-3.2, 0xd9a441],
            [3.2, 0x4f8f6a],
          ])
            add(M(G.cone, toon(col), [cx + dx, 0.9, cz + 1.4], [1.4, 1.8, 1.6], [0, 0, 0], 0.02));
          add(B(0.12, 1.8, 0.12, cx, 0, cz - 0.8, dark), B(2.0, 1.0, 0.1, cx, 1.2, cz - 0.8, toon(0x8a5f3c)));
          for (const dx of [-5.5, 5.5])
            add(M(G.cyl, dark, [cx + dx, 1.4, cz - 1.2], [0.07, 2.8, 0.07]), M(G.sph, glow(0xffc46b), [cx + dx, 2.7, cz - 1.0], [0.2, 0.26, 0.2]));
          real("wooden_crate_01", { h: 0.7 }, cx + 5.5, cz + 2.4, 0.4);
          roomName("Trại · sảnh", cx, 4.2, cz);
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(cx, 0.6, GAP / 2 + 0.6), zoom: 1.5 });
          WK.zones.push({ name: "Sảnh", x0: cx - 7, z0: zf0, x1: cx + 7, z1: zFront });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, cx + 1.6, GAP / 2 + 0.8);
        },
      };
    },
  };
};
