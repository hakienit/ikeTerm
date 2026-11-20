// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";

// Draft Q (docs/ui-sandbox/2026-11-17-office-layouts.html, "Nông trại"), with live data: a farm in the golden afternoon.
// A project is a fenced field; a worktree is a bed of it, each bed a different crop (wheat, sunflowers, cabbages,
// lavender, pumpkins, corn); agents work at desks on timber boards among the crops, facing the farm track, subagents at
// small desks in front of them. The dirt track runs across the farm past every field (the walkway). The red barn with
// its silo, the Monitor room, stands at the back with the windmill beside it; in front of the track: the farmhouse office
// of the PM, the sheep pen, the farm gate with its produce stand (the lobby), and the pond with hay bales where
// background sessions rest. The tractor is parked in the yard by the barn. Fields line up behind and in front of the
// track; the farm grows with them.
export default (kit) => {
  const { G, M, WK, addAgent, anchors, envModel, glow, hemi, kitProp, label, makeCourier, realMat, scene, spots, toon, floorTex } = kit;
  return {
    name: "Nông trại",
    env: [
      "wooden_crate_01",
      "wicker_basket_01",
      "Barrel_01",
      "rusted_spade_01",
      "watering_can_metal_01",
      "wooden_bucket_01",
      "wooden_ladder",
      "planter_box_01",
    ],
    layout({ T, plans, st, GAP }) {
      const SLOT = 3.6,
        BEDG = 1.0, // between two beds: a grass strip
        FD = 9.0, // a field's depth
        FGAP = 3.0, // between two fields: a grass lane
        CROPS = ["wheat", "sunflower", "cabbage", "lavender", "pumpkin", "corn"],
        HUE = [0x7c7cf5, 0x2bb7a3, 0xf59e42, 0xe5669a, 0x4f8cff, 0xb8c24a];
      const fields = plans.map((p, i) => {
        const wts = p.proj.worktrees.map((wt, j) => ({ wt, crop: CROPS[(i * 2 + j) % CROPS.length], w: Math.max(1, wt.agents.length) * SLOT }));
        return { p, i, hue: HUE[i % HUE.length], wts, w: wts.reduce((a, g) => a + g.w, 0) + BEDG * (wts.length - 1) + 2.0, row: i % 2 ? "front" : "back" };
      });
      const back = fields.filter((f) => f.row === "back"),
        front = fields.filter((f) => f.row === "front"),
        rowW = (l) => l.reduce((a, f) => a + f.w, 0) + FGAP * Math.max(0, l.length - 1),
        BARNW = st.SW + 2,
        MILL = 7,
        PMW = 7,
        PENW = 6,
        GATEW = 10,
        PONDW = 12,
        W = Math.max(rowW(back) + 6, PMW + PENW + rowW(front) + GATEW + PONDW + 10, BARNW + MILL + 14, 40),
        x0 = -W / 2,
        x1 = W / 2,
        Db = FD + 2.0 + st.SD + 1.6 + 1.0,
        Df = Math.max(FD + 3.0, 14),
        zB = -Db,
        zF = GAP + Df,
        D = zF - zB,
        zc = (zB + zF) / 2;
      {
        let x = -rowW(back) / 2;
        for (const f of back) (Object.assign(f, { x, z0: -1.4 - FD }), (x += f.w + FGAP));
        x = x0 + PMW + PENW + 4 + (W - PMW - PENW - GATEW - PONDW - 10 - rowW(front)) / 2;
        for (const f of front) (Object.assign(f, { x, z0: GAP + 1.4 }), (x += f.w + FGAP));
      }
      // ── helpers ──
      const add = (...m) => kit.world.add(...m);
      const mt = (c) => (typeof c === "number" ? toon(c) : c);
      const B = (w, h, d, x, y, z, c, ink = 0) => M(G.box, mt(c), [x, y + h / 2, z], [w, h, d], [0, 0, 0], ink);
      const wood = toon(0x8a5f3c),
        woodD = toon(0x5e4028),
        fenceM = toon(0xf4f1ea),
        red = toon(0xb8433a);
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
      let sd = 53;
      const rnd = () => (sd = (sd * 1664525 + 1013904223) >>> 0) / 4294967296,
        pick = (a) => a[(rnd() * a.length) | 0];
      /** A white rail fence from (ax, az) to (bx, bz), with a gap at `gap` (along its length) when given. */
      const rail = (ax, az, bx, bz, h, gap = null) => {
        const alongX = az === bz,
          a0 = alongX ? ax : az,
          a1 = alongX ? bx : bz,
          seg = (s0, s1) => {
            if (s1 - s0 < 0.1) return;
            const n = Math.max(1, Math.round((s1 - s0) / 2.2));
            for (let k = 0; k <= n; k++) {
              const t = s0 + ((s1 - s0) * k) / n;
              add(B(0.14, h, 0.14, alongX ? t : ax, 0, alongX ? az : t, fenceM));
            }
            for (const y of h > 0.8 ? [0.45, 0.9] : [0.4])
              add(B(alongX ? s1 - s0 : 0.07, 0.09, alongX ? 0.07 : s1 - s0, alongX ? (s0 + s1) / 2 : ax, y, alongX ? az : (s0 + s1) / 2, fenceM));
          };
        if (gap === null) seg(a0, a1);
        else (seg(a0, gap - 1.0), seg(gap + 1.0, a1));
      };
      // crops: walked through (the floor plan treats them as floor), never on the desks' boards
      const crop = {
        wheat: (x, z) => B(0.34, 0.7 + rnd() * 0.3, 0.34, x, 0.1, z, pick([0xe8c85a, 0xdcb84a, 0xf0d470])),
        cabbage: (x, z) => M(G.sph, toon(pick([0x7fc46a, 0x6ab45a])), [x, 0.3, z], [0.3, 0.24, 0.3]),
        pumpkin: (x, z) => (rnd() < 0.5 ? M(G.sph, toon(0xf08a2a), [x, 0.34, z], [0.36, 0.28, 0.36]) : M(G.sph, toon(0x5fa64f), [x, 0.2, z], [0.3, 0.1, 0.3])),
        lavender: (x, z) => M(G.cone, toon(pick([0x9b7fe0, 0xb294f0, 0x8a6fd0])), [x, 0.45, z], [0.2, 0.7, 0.2]),
        sunflower: (x, z) => {
          const g = new THREE.Group();
          g.position.set(x, 0, z);
          g.add(
            M(G.cyl, toon(0x4c9f4f), [0, 0.7, 0], [0.04, 1.2, 0.04]),
            M(G.cyl, toon(0xf2c12e), [0, 1.4, 0.05], [0.3, 0.06, 0.3], [1.1, 0, 0]),
            M(G.cyl, toon(0x5e4028), [0, 1.42, 0.1], [0.13, 0.05, 0.13], [1.1, 0, 0]),
          );
          return g;
        },
        corn: (x, z) => {
          const g = new THREE.Group();
          g.position.set(x, 0, z);
          g.add(B(0.2, 1.3, 0.2, 0, 0.1, 0, 0x5fa64f), B(0.14, 0.34, 0.14, 0.14, 0.8, 0, 0xf2d24e));
          return g;
        },
      };
      // ── the ground: grass in the golden afternoon, the dirt farm track across (the walkway) ──
      scene.background = new THREE.Color(0xbfe0ff);
      scene.fog = new THREE.Fog(0xffecc8, 90, 190);
      hemi.color.setHex(0xfff6e0);
      hemi.groundColor.setHex(0x9fbf7a);
      add(M(G.box, toon(0xffffff, { map: floorTex(["#7fb55c", "#8cc267", "grass"], [W / 3, D / 3]) }), [0, -0.05, zc], [W, 0.1, D]));
      (kit.world.userData.outdoor ??= []).push({ x0, z0: zB, x1, z1: zF });
      const dirt = toon(0xd2ad7c);
      add(B(W, 0.03, GAP + 1.0, 0, 0, GAP / 2, dirt));
      // ── the red barn at the back (the Monitor room inside, buildStation), the silo, the windmill ──
      const bx0 = -BARNW / 2,
        bz0 = zB + 0.4,
        bz1 = bz0 + st.SD + 0.8;
      {
        add(B(BARNW + 0.6, 0.15, st.SD + 1.4, 0, 0, (bz0 + bz1) / 2, realMat("floor", BARNW, st.SD)));
        add(B(BARNW, 4.6, 0.3, 0, 0, bz0, red), B(BARNW + 0.1, 0.3, 0.34, 0, 4.6, bz0, fenceM));
        for (const s of [-1, 1])
          add(B(0.3, 4.2, st.SD + 0.8, s * (BARNW / 2), 0, (bz0 + bz1) / 2, red), B(0.34, 0.3, st.SD + 0.9, s * (BARNW / 2), 4.2, (bz0 + bz1) / 2, fenceM));
        // the gambrel's gable over the back wall, the white X braces on the side doors
        for (const s of [-1, 1]) {
          const p = B(BARNW / 2 + 0.4, 0.3, 2.6, (s * BARNW) / 4, 4.9, bz0 + 0.8, toon(0x5a4a44));
          p.rotation.z = -s * 0.45;
          add(p);
        }
        for (const s of [-1, 1]) {
          const x = s * (BARNW / 2 + 0.17);
          for (const r of [0.6, -0.6]) {
            const b2 = B(0.06, 3.4, 0.2, x, 0.3, (bz0 + bz1) / 2, fenceM);
            b2.rotation.x = r;
            add(b2);
          }
        }
        // hay bales inside, by the back wall
        for (const x of [bx0 + 1.0, -bx0 - 1.0])
          add(B(1.4, 0.9, 1.0, x, 0.15, bz0 + 0.9, 0xe8c85a, 0.02), B(1.2, 0.8, 0.9, x, 1.05, bz0 + 0.9, 0xdcb84a, 0.02));
        // the silo
        const sx = BARNW / 2 + 3.2,
          sz = bz0 + 2.6;
        add(M(G.cyl, toon(0xe9e4da), [sx, 4.5, sz], [2.2, 9, 2.2]), M(G.sph, toon(0xcfd6dc), [sx, 9, sz], [2.2, 1.6, 2.2]));
        for (const y of [2.5, 5, 7.5]) add(M(G.cyl, toon(0xb8bec8), [sx, y, sz], [2.25, 0.14, 2.25]));
        // the tractor, parked in the yard beside the barn
        const tg = new THREE.Group();
        tg.position.set(sx + 0.4, 0, bz1 + 1.0);
        tg.rotation.y = 0.3;
        add(tg);
        tg.add(B(2.4, 1.0, 1.3, 0, 0.4, 0, 0xd9534f, 0.02), B(1.1, 1.2, 1.2, -0.6, 1.4, 0, 0x2b2b33));
        for (const s of [-1, 1])
          tg.add(
            M(G.cyl, toon(0x1c1c22), [-0.7, 0.75, s * 0.8], [0.75, 0.3, 0.75], [Math.PI / 2, 0, 0]),
            M(G.cyl, toon(0x1c1c22), [0.9, 0.42, s * 0.75], [0.42, 0.24, 0.42], [Math.PI / 2, 0, 0]),
          );
        // the windmill to the left of the barn
        const wx = bx0 - MILL / 2 - 2,
          wz = bz0 + 3;
        add(M(new THREE.CylinderGeometry(1.2, 2, 1, 16), toon(0xf1ece4), [wx, 4, wz], [1, 8, 1]), M(G.cone, red, [wx, 8.8, wz], [1.6, 1.6, 1.6]));
        const sails = new THREE.Group();
        sails.position.set(wx, 7.2, wz + 1.6);
        add(sails);
        for (let k = 0; k < 4; k++) {
          const arm = new THREE.Group();
          arm.rotation.z = (k * Math.PI) / 2 + 0.4;
          sails.add(arm);
          arm.add(B(0.14, 4.6, 0.1, 0, 0, 0, woodD), B(1.1, 3.6, 0.05, 0.6, 0.9, 0, fenceM));
        }
        add(B(1, 1.8, 0.1, wx, 0, wz + 1.95, woodD));
        // tools against the barn
        real("wooden_ladder", { h: 2.6 }, -bx0 + 0.4, bz1 - 0.6, -Math.PI / 2);
        real("Barrel_01", { h: 0.9 }, bx0 - 0.6, bz1 - 0.4);
        real("rusted_spade_01", { h: 1.1 }, bx0 - 1.2, bz1 - 0.2, 0.5);
      }
      // ── the PM's farmhouse office at the front left: white boards, a porch, its door on the track ──
      {
        const ax = x0 + 1.0,
          bx = ax + PMW,
          az = GAP + 1.4,
          bz = az + 6.2,
          mx = (ax + bx) / 2,
          mz = (az + bz) / 2,
          door = bx - 1.4;
        add(B(PMW, 0.12, 6.2, mx, 0, mz, realMat("floor", PMW, 6.2)));
        add(B(door - 0.6 - ax, 2.6, 0.15, (ax + door - 0.6) / 2, 0, az, fenceM), B(bx - door - 0.6, 2.6, 0.15, (door + 0.6 + bx) / 2, 0, az, fenceM));
        add(B(0.15, 2.6, 6.2, ax, 0, mz, fenceM), B(0.15, 2.6, 6.2, bx, 0, mz, fenceM), B(PMW, 2.6, 0.15, mx, 0, bz, fenceM));
        add(B(1.6, 0.72, 0.8, mx, 0, bz - 1.2, wood, 0.02));
        real("wicker_basket_01", { h: 0.4 }, ax + 0.6, bz - 0.6);
        sign("Nhà PM", mx, 3.2, az);
        const g = new THREE.Group();
        g.position.set(mx, 0, mz);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3(door - mx, 0, az + 1.1 - mz);
        WK.zones.push({ name: "Phòng PM", x0: ax, z0: az, x1: bx, z1: bz });
      }
      // ── the sheep pen beside it ──
      {
        const ax = x0 + PMW + 2.0,
          bx = ax + PENW,
          az = GAP + 2.0,
          bz = az + 5;
        rail(ax, az, bx, az, 0.8);
        rail(ax, bz, bx, bz, 0.8);
        rail(ax, az, ax, bz, 0.8);
        rail(bx, az, bx, bz, 0.8);
        for (let k = 0; k < 4; k++) {
          const g = new THREE.Group();
          g.position.set(ax + 1.2 + (k % 2) * 2.6, 0, az + 1.3 + Math.floor(k / 2) * 2.2);
          g.rotation.y = k * 1.3;
          add(g);
          g.add(B(1.1, 0.7, 0.75, 0, 0.1, 0, 0xf6f3ec, 0.02), B(0.4, 0.4, 0.4, 0.65, 0.5, 0, 0x2b2b33));
          for (const sx of [-0.35, 0.35]) for (const sz2 of [-0.22, 0.22]) g.add(B(0.08, 0.45, 0.08, sx, 0, sz2, 0x2b2b33));
        }
        sign("Chuồng cừu", (ax + bx) / 2, 1.8, az);
      }
      const pond = { x: x1 - 1.0 - PONDW / 2, z: GAP + 1.4 + (Df - 2.8) / 2, w: PONDW, d: Df - 2.8 };
      return {
        lobbyX: x1 - PONDW - GATEW - 2,
        stationX: -st.SW / 2,
        stationZ: bz0 + 0.4 + st.SD / 2,
        room: () => null,
        yardX: pond.x,
        yardZ: pond.z,
        yardW: pond.w,
        yardD: pond.d,
        yardName: "Bờ ao",
        open: true,
        pmFace: Math.PI,
        stationFloor: (w, d) => realMat("floor", w, d),
        // the fields: tilled earth with furrows, a white fence with its gate on the track, crops in the beds, desks on boards
        rooms() {
          let look = 0;
          const cat = kitProp(T, "pet");
          cat.position.set(x0 + PMW + PENW + 3, 0, GAP / 2 + 0.2);
          add(cat);
          for (const f of fields) {
            const xa = f.x,
              xb = f.x + f.w,
              za = f.z0,
              zb = f.z0 + FD,
              cx = (xa + xb) / 2,
              toTrack = f.row === "back" ? zb : za, // the side on the track
              hx = "#" + new THREE.Color(f.hue).lerp(new THREE.Color(0xffffff), 0.35).getHexString();
            const soil = B(f.w, 0.1, FD, cx, 0, (za + zb) / 2, 0x8a6240);
            soil.userData.walk = true;
            add(soil);
            for (let z = za + 0.55; z < zb; z += 1.1) add(B(f.w - 0.4, 0.04, 0.5, cx, 0.1, z, 0x9a7048));
            rail(xa, f.row === "back" ? za : zb, xb, f.row === "back" ? za : zb, 1.1);
            rail(xa, za, xa, zb, 1.1);
            rail(xb, za, xb, zb, 1.1);
            rail(xa, toTrack, xb, toTrack, 0.6, cx);
            // the team's flag on the fence corner, a scarecrow
            add(M(G.cyl, woodD, [xa + 0.1, 1.3, toTrack], [0.04, 2.6, 0.04]), B(0.9, 0.5, 0.03, xa + 0.55, 2.0, toTrack, glow(f.hue)));
            roomName(f.p.proj.name, cx, 3.6, (za + zb) / 2, hx);
            kit.roomCenters.push({
              name: f.p.proj.name,
              pos: new THREE.Vector3(cx, 0.6, toTrack + (f.row === "back" ? -1.2 : 1.2)),
              zoom: Math.min(1.5, 30 / Math.max(f.w, FD)),
            });
            WK.zones.push({ name: f.p.proj.name, x0: xa, z0: za, x1: xb, z1: zb });
            const faceZ = f.row === "back" ? 1 : -1, // agents face the track
              seats = [];
            let gx = xa + 1.0;
            f.wts.forEach((g) => {
              const { wt } = g,
                C2 = new THREE.Group(),
                sz0 = f.row === "back" ? za + 2.4 : zb - 2.4;
              C2.position.set(faceZ > 0 ? gx + SLOT / 2 : gx + g.w - SLOT / 2, 0.1, sz0);
              C2.rotation.y = faceZ > 0 ? 0 : Math.PI;
              add(C2);
              C2.userData.wt = wt.name;
              anchors.set(wt.name, C2);
              wt.agents.forEach((a) => ((a.branch = wt.branch), (a.room = f.p.proj.name)));
              wt.agents.forEach((a, k) => {
                a.helperAt = (h) => [(h % 2) * 1.5 - 0.75, 2.6 + Math.floor(h / 2) * 1.3];
                addAgent(T, a, C2, k * SLOT, 0, false, look + k * 5);
                const ax = faceZ > 0 ? gx + SLOT / 2 + k * SLOT : gx + g.w - SLOT / 2 - k * SLOT;
                add(B(2.8, 0.06, 6.4, ax, 0.1, sz0 + faceZ * 2.4, 0xc9a67a)); // the boards under the desks
                seats.push([ax, sz0 + faceZ * 2.4]);
              });
              look += 4;
              sign(`${wt.name}  ·  ${wt.branch}`, gx + g.w / 2, 2.0, toTrack + (f.row === "back" ? -0.4 : 0.4));
              wt.ports.forEach(([port, cmd], pi) => {
                const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                l.position.set(gx + 0.2, 1.6 - pi * 0.5, sz0);
                add(l);
              });
              // the bed's crop, everywhere but on the boards
              for (let z = za + 0.55; z < zb - 0.3; z += 1.1)
                for (let x = gx + 0.4; x < gx + g.w - 0.3; x += 0.95) {
                  if (seats.some(([sx, szz]) => Math.abs(x - sx) < 1.7 && Math.abs(z - szz) < 3.5)) continue;
                  if (Math.abs(x - cx) < 1.2 && Math.abs(z - toTrack) < 2) continue; // the way in from the gate
                  const c = crop[g.crop](x, z);
                  c.userData.walk = true;
                  c.traverse((o) => (o.userData.walk = true));
                  add(c);
                }
              gx += g.w + BEDG;
            });
            spots.set(f.p.proj.name, {
              coffee: new THREE.Vector3(pond.x - pond.w / 2 + 2, 0, pond.z),
              cat: cat.position.clone().add(new THREE.Vector3(0, 0, 0.6)),
              catObj: cat,
              sofa: [new THREE.Vector3(pond.x - pond.w / 2 + 2.6, 0, pond.z + 1.6), new THREE.Vector3(pond.x - pond.w / 2 + 4, 0, pond.z + 1.6)],
            });
          }
          // crates and baskets of harvest along the track
          for (let x = x0 + 4; x < x1 - 4; x += 9) real(x % 2 ? "wooden_crate_01" : "wicker_basket_01", { h: 0.5 }, x, GAP + 0.9, x);
          WK.zones.push({ name: "Đường trại", x0, z0: 0, x1, z1: GAP });
        },
        // the pond at the front right, ducks, hay bales: background sessions rest
        yard(T2, R, LWd, LDp) {
          const px = R.position.x,
            pz = R.position.z,
            rr = Math.min(LWd * 0.28, LDp * 0.38);
          add(
            M(G.cyl, toon(0xc9b98a), [px + LWd * 0.15, 0.03, pz], [rr + 0.4, 0.06, rr + 0.4]),
            M(G.cyl, glow(0x6fc7f0), [px + LWd * 0.15, 0.06, pz], [rr, 0.04, rr]),
          );
          for (let k = 0; k < 3; k++) {
            const a = k * 2.1,
              dx = px + LWd * 0.15 + Math.cos(a) * rr * 0.6,
              dz = pz + Math.sin(a) * rr * 0.6;
            add(M(G.sph, toon(0xffffff), [dx, 0.16, dz], [0.2, 0.15, 0.28]), M(G.sph, toon(0xffffff), [dx, 0.34, dz + 0.18], [0.12, 0.12, 0.12]));
          }
          for (const [dx, dz, r] of [
            [-LWd / 2 + 1.4, -1.2, 0],
            [-LWd / 2 + 2.4, 0.6, 0.4],
            [-LWd / 2 + 1.2, 1.8, 1.57],
          ])
            add(M(G.cyl, toon(0xe8c85a), [px + dx, 0.6, pz + dz], [0.6, 1.2, 0.6], [Math.PI / 2, 0, r]));
          real("wooden_bucket_01", { h: 0.4 }, px - LWd / 2 + 3.4, pz - 1.8);
          real("watering_can_metal_01", { h: 0.4 }, px - LWd / 2 + 3.8, pz - 1.4);
          const l = label("Bờ ao · chạy nền", { kind: "sign", size: 0.3, color: T2.ui["--text"], plate: T2.ui["--card"] + "ee", edge: T2.ui["--gold"] + "88" });
          l.position.set(0, 3.0, 0);
          R.add(l);
          kit.yard.forEach((a) => (a.room = "yard"));
          kit.yard.forEach((a, i) => addAgent(T2, a, R, -LWd / 2 + 3.2 + (i % 2) * 1.6, 1.2 + Math.floor(i / 2) * 1.3, true, 40 + i));
        },
        // the farm gate on the front edge, the produce stand inside it
        lobby(T2) {
          const gx = x1 - PONDW - GATEW / 2 - 2,
            gz = zF - 0.5;
          for (const s of [-1, 1]) add(B(0.4, 3.6, 0.4, gx + s * 3, 0, gz, wood));
          add(B(7, 0.4, 0.4, gx, 3.4, gz, wood));
          sign("ikeTerm · nông trại", gx, 4.2, gz, T2.ui["--acc"]);
          const sx = gx - 2.4,
            sz = gz - 3.2;
          add(B(4.2, 1.0, 1.3, sx, 0, sz, wood, 0.02));
          for (const s of [-1, 1]) add(B(0.14, 2.8, 0.14, sx + s * 2, 0, sz, woodD));
          const awn = B(4.8, 0.14, 2.2, sx, 2.8, sz, 0xd9534f);
          awn.rotation.x = 0.2;
          add(awn);
          [
            [-1.4, 0xd9534f],
            [-0.5, 0xf08a2a],
            [0.4, 0x7fc46a],
            [1.3, 0xf2c12e],
          ].forEach(([x, c]) => {
            add(B(0.7, 0.3, 0.8, sx + x, 1.0, sz, 0xc9a67a));
            for (let k = 0; k < 4; k++) add(M(G.sph, toon(c), [sx + x - 0.15 + (k % 2) * 0.3, 1.45, sz - 0.15 + (k > 1 ? 0.3 : 0)], [0.16, 0.16, 0.16]));
          });
          roomName("Cổng trại · lễ tân", gx, 3.6, gz - 2);
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(gx + 1.6, 0.6, gz - 2.0), zoom: 1.5 });
          WK.zones.push({ name: "Sảnh", x0: gx - GATEW / 2, z0: GAP + 1.2, x1: gx + GATEW / 2, z1: zF });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, gx + 1.4, gz - 1.6);
        },
      };
    },
  };
};
