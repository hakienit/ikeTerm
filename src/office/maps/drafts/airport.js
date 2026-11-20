// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";

// Draft P (docs/ui-sandbox/2026-11-17-office-layouts.html, "Sân bay"), with live data: the apron of an airport on a
// sunny day. A project is an aircraft parked at a gate, its roof cut away so the overview looks into the cabin, its
// tail in the team's colour; a worktree is a section of the cabin, the sections parted by curtains; agents sit at desks
// by the windows facing the terminal, their first subagent beside them and the others in the aisle. The terminal's pier
// runs along the apron (the walkway), its glass walls open onto a jet bridge to every aircraft, aircraft parked on both
// sides. At its head stands the terminal building: the check-in hall (the lobby), the airline office (the PM's) and the
// base of the control tower (the Monitor room), the tower's cab high above it. The gate lounge at the pier's far end is
// where background sessions wait. The apron lies 3 m below the pier: baggage tugs and carts stand parked on it, nobody
// walks there (`blocked`). More aircraft park along the pier as projects come.
export default (kit) => {
  const { G, M, WK, addAgent, anchors, envModel, glow, hemi, keep, kitProp, label, makeCourier, realMat, scene, spots, tex, toon } = kit;
  return {
    name: "Sân bay",
    env: ["potted_plant_01", "concrete_road_barrier", "hand_truck", "cardboard_box_01", "vintage_suitcase"],
    layout({ T, plans, st, GAP }) {
      const STEP = 2.35,
        SUB = 1.5,
        SLOT = STEP + SUB,
        CW = 4.8, // the cabin's floor, from the window side to the aisle side
        VEST = 1.6, // the door area at the front of the cabin
        CURT = 0.8, // between two sections: a curtain
        NOSE = 3.6,
        TAIL = 5,
        BR = 2.4, // a jet bridge's length
        PG = 3, // between two aircraft
        APRON = -3.0,
        PE = 1.2, // the pier beyond the aisle on either side
        HUE = [0x2f6fb2, 0xd9302a, 0x2f9e6f, 0xe5a33a, 0x7a4e8a, 0x2f8f8f];
      const planes = plans.map((p, i) => {
        const wts = p.proj.worktrees.map((wt) => ({ wt, w: Math.max(1, wt.agents.length) * SLOT }));
        const len = wts.reduce((a, g) => a + g.w, 0) + CURT * (wts.length - 1) + VEST + 1.0;
        return { p, i, hue: HUE[i % HUE.length], wts, len, side: i % 2 ? "front" : "back" };
      });
      const back = planes.filter((q) => q.side === "back"),
        front = planes.filter((q) => q.side === "front"),
        rowL = (l) => l.reduce((a, q) => a + NOSE + q.len + TAIL, 0) + PG * Math.max(0, l.length - 1),
        LOBW = 11,
        PMW = 6.6,
        HEADW = Math.max(st.SW + 1.4, LOBW + PMW + 0.4),
        YW = 10, // the gate lounge
        W = HEADW + 3 + Math.max(rowL(back) + 3 + YW, rowL(front) + 3, 24),
        x0 = -W / 2,
        x1 = W / 2,
        zP0 = -PE,
        zP1 = GAP + PE,
        zBn = zP0 - BR, // the back aircraft's cabin, aisle side
        zFn = zP1 + BR, // the front aircraft's
        zB = Math.min(zBn - CW - 5, zP0 - st.SD - 2.8),
        zF = zFn + CW + 5,
        D = zF - zB,
        zc = (zB + zF) / 2,
        walk = [];
      {
        let x = x0 + HEADW + 3;
        for (const q of back) (Object.assign(q, { ox: x + NOSE, oz: zBn - CW, ry: 0 }), (x += NOSE + q.len + TAIL + PG));
        x = x0 + HEADW + 3;
        for (const q of front) (Object.assign(q, { ox: x + TAIL + q.len, oz: zFn + CW, ry: Math.PI }), (x += NOSE + q.len + TAIL + PG));
      }
      const toWorld = (q, lx, lz) => {
        const c = Math.cos(q.ry),
          s = Math.sin(q.ry);
        return [q.ox + lx * c + lz * s, q.oz - lx * s + lz * c];
      };
      // ── helpers ──
      const add = (...m) => kit.world.add(...m);
      const mt = (c) => (typeof c === "number" ? toon(c) : c);
      const B = (w, h, d, x, y, z, c, ink = 0) => M(G.box, mt(c), [x, y + h / 2, z], [w, h, d], [0, 0, 0], ink);
      const white = toon(0xf4f6f8),
        steel = toon(0x8d95a6),
        dark = toon(0x1c2230),
        gl = glow(0x9fd4ef, { transparent: true, opacity: 0.25, depthWrite: false, side: THREE.DoubleSide });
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
      /** A floor people walk on, its top at y = 0, standing on the apron; with its rectangle for `blocked`. */
      const floor = (ax, az, bx, bz, m) => {
        const f = M(G.box, m ?? realMat("floor", bx - ax, bz - az), [(ax + bx) / 2, APRON / 2, (az + bz) / 2], [bx - ax, -APRON, bz - az]);
        f.userData.walk = true;
        add(f);
        walk.push({ x0: ax, z0: az, x1: bx, z1: bz });
      };
      /** Glass along x at z from xa to xb, with door gaps at `gaps` (centres, 1.6 wide). */
      const glassX = (xa, xb, z, gaps, h = 3) => {
        let a = xa;
        for (const gx of [...gaps.filter((g) => g > xa && g < xb).sort((p, q) => p - q), Infinity]) {
          const b = Math.min(xb, gx - 0.8);
          if (b - a > 0.05) add(B(b - a, h, 0.06, (a + b) / 2, 0, z, gl), B(b - a, 0.12, 0.12, (a + b) / 2, h, z, white));
          a = gx + 0.8;
          if (a >= xb) break;
        }
      };
      // ── the mood: a bright day ──
      scene.background = new THREE.Color(0x8fc4f0);
      scene.fog = new THREE.Fog(0xcfe9ff, 90, 200);
      hemi.color.setHex(0xffffff);
      hemi.groundColor.setHex(0xb8c4cc);
      (kit.world.userData.outdoor ??= []).push({ x0, z0: zB, x1, z1: zF });
      // the apron under it all: concrete, taxi lines, stand markings
      add(M(G.box, realMat("pavement", W, D), [0, APRON - 0.05, zc], [W, 0.1, D]));
      for (const z of [zBn - CW / 2, zFn + CW / 2]) add(B(W, 0.02, 0.2, 0, APRON, z, glow(0xf2c14e)));
      // ── the pier: the walkway, glass on both sides with a gap at every jet bridge ──
      floor(x0 + HEADW, zP0, x1, zP1, realMat("floor", W - HEADW, zP1 - zP0));
      const gapsB = back.map((q) => toWorld(q, VEST / 2, 0)[0]),
        gapsF = front.map((q) => toWorld(q, VEST / 2, 0)[0]);
      const YX = x1 - YW; // the gate lounge on the back side, at the pier's end
      glassX(x0 + HEADW, YX, zP0, gapsB);
      glassX(x0 + HEADW, x1, zP1, gapsF);
      add(B(0.06, 3, zP1 - zP0, x1, 0, (zP0 + zP1) / 2, gl));
      // ── the terminal building at the pier's head ──
      floor(x0, zB + 1, x0 + HEADW, zF - 1, realMat("floor", HEADW, D - 2));
      // the control tower: its shaft behind the building, the cab high up, a radar on top
      {
        const tx = x0 + 3,
          tz = zB - 2;
        add(
          M(G.cyl, white, [tx, 6, tz], [1.4, 18, 1.4]),
          M(G.cyl, white, [tx, 15.2, tz], [4.2, 0.5, 4.2]),
          M(G.cyl, gl, [tx, 16.2, tz], [4.0, 1.6, 4.0]),
          M(G.cyl, glow(0x5ad1ff), [tx, 15.5, tz], [4.25, 0.12, 4.25]),
        );
        add(
          M(G.cyl, white, [tx, 17.2, tz], [4.3, 0.3, 4.3]),
          B(2.6, 0.9, 0.12, tx, 18.0, tz, steel),
          M(G.sph, glow(0xff4455), [tx, 19.2, tz], [0.15, 0.15, 0.15]),
        );
      }
      // the Monitor room at the back of the building, glass towards the pier (buildStation inside)
      glassX(x0 + 0.4, x0 + st.SW + 1.2, zP0, [x0 + (st.SW + 1.6) / 2]);
      add(B(0.06, 3, -zP0 + (zP0 - (zB + 1)), x0 + st.SW + 1.2, 0, (zP0 + zB + 1) / 2, gl));
      // the outer walls of the building: glass facades on the outer side and the back
      add(B(0.08, 4, D - 2, x0, 0, zc, gl), B(HEADW, 4, 0.08, x0 + HEADW / 2, 0, zB + 1, gl), B(HEADW + 0.6, 0.3, D - 1.4, x0 + HEADW / 2, 4.0, zc, white));
      // ── the airline office (the PM's) at the front of the building ──
      {
        const ax = x0 + LOBW + 0.4,
          bx = x0 + HEADW,
          az = zP1,
          bz = Math.min(zF - 1, zP1 + 6.4),
          mx = (ax + bx) / 2,
          mz = (az + bz) / 2,
          door = ax + 1.2;
        glassX(ax, bx, az, [door], 2.8);
        add(B(0.06, 2.8, bz - az, ax, 0, mz, gl));
        add(B(1.6, 0.72, 0.8, mx, 0, bz - 1.2, toon(0x3f6f9f), 0.02));
        real("potted_plant_01", { h: 1.4 }, bx - 0.6, bz - 0.6);
        sign(kit.world, "Văn phòng hãng · PM", mx, 3.3, az);
        const g = new THREE.Group();
        g.position.set(mx, 0, mz);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3(door - mx, 0, az + 1.1 - mz);
        WK.zones.push({ name: "Phòng PM", x0: ax, z0: az, x1: bx, z1: bz });
      }
      // the apron's ground equipment: baggage tugs with their carts, cones, a fuel truck, all parked
      for (const q of planes) {
        const [tx, tz] = toWorld(q, q.len * 0.6, -2.4);
        add(B(2.0, 1.0, 1.2, tx, APRON, tz, toon(0xf2c14e), 0.02), B(0.9, 0.7, 1.0, tx - 0.4, APRON + 1.0, tz, dark));
        for (let k = 0; k < 2; k++)
          add(
            B(1.8, 0.8, 1.3, tx + 2.3 + k * 2.1, APRON + 0.3, tz, toon(0x5a616b)),
            B(1.6, 0.6, 1.1, tx + 2.3 + k * 2.1, APRON + 1.1, tz, toon([0x3f6f9f, 0xd9534f][k])),
          );
        for (const dx of [-3, 3]) add(M(G.cone, toon(0xf08a2a), [tx + dx, APRON + 0.35, tz + 2.6], [0.25, 0.7, 0.25]));
      }
      const yard = { x: YX + YW / 2, z: zP0 - 3.4, w: YW, d: 6.8 };
      return {
        lobbyX: x0,
        stationX: x0 + 0.6,
        stationZ: zP0 - st.SD / 2 - 1.2, // a walkway between the desks and the glass
        room: () => null,
        yardX: yard.x,
        yardZ: yard.z,
        yardW: yard.w - 0.4,
        yardD: yard.d - 0.4,
        yardName: "Phòng chờ ra máy bay",
        open: true,
        pmFace: Math.PI,
        stationFloor: (w, d) => realMat("floor", w, d),
        blocked() {
          const out = [],
            C = 0.5;
          for (let z = zB; z < zF; z += C) {
            let run = null;
            for (let x = x0; x <= x1; x += C) {
              const cx = x + C / 2,
                cz = z + C / 2,
                wet = x < x1 && !walk.some((r) => cx > r.x0 && cx < r.x1 && cz > r.z0 && cz < r.z1);
              if (wet && run === null) run = x;
              if (!wet && run !== null) (out.push({ x0: run, z0: z, x1: x, z1: z + C }), (run = null));
            }
            if (run !== null) out.push({ x0: run, z0: z, x1, z1: z + C });
          }
          return out;
        },
        rooms() {
          let look = 0;
          const cat = kitProp(T, "pet");
          cat.position.set(x0 + HEADW + 2, 0, GAP / 2 + 0.2);
          add(cat);
          for (const q of planes) {
            const pg = new THREE.Group();
            pg.position.set(q.ox, 0, q.oz);
            pg.rotation.y = q.ry;
            add(pg);
            const P = (w, h, d, x, y, z, c) => pg.add(B(w, h, d, x, y, z, c)),
              r = 3.0,
              cz = CW / 2,
              cy = 0.4,
              hx = "#" + new THREE.Color(q.hue).lerp(new THREE.Color(0xffffff), 0.35).getHexString();
            // the cabin floor, the lower half of the fuselage, the window side, the aisle side with its door
            const fl = M(G.box, toon(new THREE.Color(q.hue).lerp(new THREE.Color(0xe9edf3), 0.62).getHex()), [q.len / 2, -0.06, cz], [q.len, 0.12, CW]);
            fl.userData.walk = true;
            pg.add(fl);
            const sh = new THREE.Mesh(
              new THREE.CylinderGeometry(r, r, q.len, 28, 1, true, 0, Math.PI),
              keep("planeShell", () => new THREE.MeshStandardMaterial({ color: 0xf4f6f8, side: THREE.DoubleSide, roughness: 0.5 })),
            );
            sh.rotation.z = -Math.PI / 2;
            sh.position.set(q.len / 2, cy, cz);
            sh.userData.walk = true;
            pg.add(sh);
            P(q.len, 1.5, 0.12, q.len / 2, 0, 0, white);
            for (let k = 0; k < Math.floor(q.len / 1.5); k++) P(0.5, 0.6, 0.04, 0.8 + k * 1.5, 0.6, 0.08, glow(0x9fd4ef));
            P(q.len, 0.24, 0.08, q.len / 2, 1.5, 0.02, glow(q.hue));
            P(q.len - VEST, 0.8, 0.12, (VEST + q.len) / 2, 0, CW, white);
            // the nose, the tail cone and fin, the wings and engines, the gear
            // the nose: the lower front quarter of a sphere, the roof cut away like the cabin's
            pg.add(
              M(
                keep("planeNose", () => new THREE.SphereGeometry(1, 24, 12, -Math.PI / 2, Math.PI, Math.PI / 2, Math.PI / 2)),
                keep("planeShell", () => new THREE.MeshStandardMaterial({ color: 0xf4f6f8, side: THREE.DoubleSide, roughness: 0.5 })),
                [0, cy, cz],
                [NOSE, r, r],
              ),
            );
            const tail = M(
              keep("planeTail", () => new THREE.ConeGeometry(1, 1, 24, 1, true, Math.PI / 2, Math.PI)),
              keep("planeShell", () => new THREE.MeshStandardMaterial({ color: 0xf4f6f8, side: THREE.DoubleSide, roughness: 0.5 })),
              [q.len + TAIL / 2, cy, cz],
              [r, TAIL, r],
              [0, 0, -Math.PI / 2],
            ); // its lower half
            pg.add(tail);
            const fin = B(TAIL * 0.7, r * 1.6, 0.25, q.len + TAIL * 0.55, cy + 0.6, cz, q.hue);
            fin.rotation.z = -0.45;
            pg.add(fin);
            for (const s of [-1, 1]) {
              const wing = B(q.len * 0.22, 0.25, 9, q.len * 0.45, cy - r * 0.7, cz + s * (r + 4.2), white);
              wing.rotation.y = s * 0.3;
              wing.userData.walk = true;
              pg.add(wing);
              pg.add(M(G.cyl, toon(0xd0d5db), [q.len * 0.42, cy - r * 0.95, cz + s * (r + 2.6)], [0.75, 2.6, 0.75], [0, 0, Math.PI / 2]));
              pg.add(
                M(G.cyl, steel, [q.len * 0.5, (cy - r + APRON) / 2, cz + s * (r - 0.6)], [0.12, cy - r - APRON, 0.12]),
                M(G.cyl, dark, [q.len * 0.5, APRON + 0.4, cz + s * (r - 0.6)], [0.4, 0.3, 0.4], [Math.PI / 2, 0, 0]),
              );
            }
            pg.add(M(G.cyl, steel, [1.4, (cy - r + APRON) / 2, cz], [0.1, cy - r - APRON, 0.1]));
            // the jet bridge from the pier to the door
            const [bx0, bz0] = toWorld(q, VEST / 2 - 0.8, CW),
              [bx1, bz1] = toWorld(q, VEST / 2 + 0.8, CW + BR);
            const ax = Math.min(bx0, bx1),
              bxx = Math.max(bx0, bx1),
              az = Math.min(bz0, bz1),
              bz = Math.max(bz0, bz1);
            const br = M(G.box, toon(0xd9dee4), [(ax + bxx) / 2, -0.15, (az + bz) / 2], [bxx - ax, 0.3, bz - az]);
            br.userData.walk = true;
            add(br);
            walk.push({ x0: ax, z0: az, x1: bxx, z1: bz });
            for (const xx of [ax, bxx]) add(B(0.08, 2.4, bz - az, xx, 0, (az + bz) / 2, gl));
            add(B(bxx - ax + 0.2, 0.2, bz - az, (ax + bxx) / 2, 2.4, (az + bz) / 2, steel));
            add(M(G.cyl, steel, [(ax + bxx) / 2, APRON / 2, (az + bz) / 2], [0.25, -APRON, 0.25]));
            roomName(pg, q.p.proj.name, q.len / 2, 4.2, 0.4, hx);
            const [c0x, c0z] = toWorld(q, 0, 0),
              [c1x, c1z] = toWorld(q, q.len, CW),
              [mx, mz] = toWorld(q, VEST / 2, CW - 0.8);
            const zx0 = Math.min(c0x, c1x),
              zx1 = Math.max(c0x, c1x),
              zz0 = Math.min(c0z, c1z),
              zz1 = Math.max(c0z, c1z);
            walk.push({ x0: zx0, z0: zz0, x1: zx1, z1: zz1 });
            kit.roomCenters.push({ name: q.p.proj.name, pos: new THREE.Vector3(mx, 0.6, mz), zoom: Math.min(1.5, 30 / q.len) });
            WK.zones.push({ name: q.p.proj.name, x0: zx0, z0: zz0, x1: zx1, z1: zz1 });
            let gx = VEST;
            q.wts.forEach((g, j) => {
              const { wt } = g,
                C2 = new THREE.Group();
              C2.position.set(gx + STEP / 2, 0, 1.0); // by the windows, facing the aisle and the terminal
              pg.add(C2);
              C2.userData.wt = wt.name;
              anchors.set(wt.name, C2);
              wt.agents.forEach((a) => ((a.branch = wt.branch), (a.room = q.p.proj.name)));
              wt.agents.forEach((a, k) => {
                a.helperAt = (h) => (h === 0 ? [(STEP + SUB) / 2, 0] : [((h - 1) % 3) * 1.25 - 1.25 + SLOT / 2 - STEP / 2, 2.25]);
                addAgent(T, a, C2, k * SLOT, 0, false, look + k * 5);
              });
              look += 4;
              sign(pg, `${wt.name}  ·  ${wt.branch}`, gx + g.w / 2, 1.4, CW + 0.2);
              wt.ports.forEach(([port, cmd], pi) => {
                const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                l.position.set(gx + 0.2, 1.6 - pi * 0.5, 1.0);
                pg.add(l);
              });
              gx += g.w;
              if (j < q.wts.length - 1) {
                P(0.06, 1.9, CW - 2.0, gx + CURT / 2, 0, (CW - 2.0) / 2, q.hue);
                P(0.1, 0.06, CW - 2.0, gx + CURT / 2, 1.9, (CW - 2.0) / 2, steel);
              }
              gx += CURT;
            });
            spots.set(q.p.proj.name, {
              coffee: new THREE.Vector3(yard.x + 2.6, 0, yard.z),
              cat: cat.position.clone().add(new THREE.Vector3(0, 0, 0.6)),
              catObj: cat,
              sofa: [new THREE.Vector3(yard.x - 2.0, 0, yard.z + 1.4), new THREE.Vector3(yard.x - 0.6, 0, yard.z + 1.4)],
            });
          }
          // plants and departure boards along the pier
          for (let x = x0 + HEADW + 6; x < x1 - 4; x += 14) {
            real("potted_plant_01", { h: 1.4 }, x, zP1 - 0.5);
            add(
              B(0.12, 2.4, 0.12, x + 3, 0, zP0 + 0.4, steel),
              B(1.8, 0.9, 0.08, x + 3, 2.2, zP0 + 0.4, dark),
              B(1.6, 0.7, 0.02, x + 3, 2.3, zP0 + 0.46, glow(0xf2c14e)),
            );
          }
          WK.zones.push({ name: "Hành lang ra máy bay", x0: x0 + HEADW, z0: zP0, x1, z1: zP1 });
        },
        // the gate lounge at the pier's far end: rows of seats facing the windows
        yard(T2, R, LWd, LDp) {
          const px = R.position.x,
            pz = R.position.z;
          floor(YX, zP0 - 6.8, x1, zP0, toon(0xd9dee4));
          add(B(YW, 3, 0.06, px, 0, zP0 - 6.8, gl), B(0.06, 3, 6.8, YX, 0, zP0 - 3.4, gl), B(0.06, 3, 6.8, x1, 0, zP0 - 3.4, gl));
          for (const z of [-2.0, -0.4])
            for (let k = 0; k < 6; k++) {
              const x = px - 3.4 + k * 1.1;
              add(
                B(0.9, 0.12, 0.8, x, 0.45, pz + z, toon(0x3f6f9f), 0.02),
                B(0.9, 0.6, 0.12, x, 0.5, pz + z - 0.36, toon(0x3f6f9f)),
                B(0.08, 0.45, 0.08, x, 0, pz + z, steel),
              );
            }
          real("vintage_suitcase", { h: 0.5 }, px + 3.6, pz + 1.0);
          const l = label("Phòng chờ · chạy nền", {
            kind: "sign",
            size: 0.3,
            color: T2.ui["--text"],
            plate: T2.ui["--card"] + "ee",
            edge: T2.ui["--gold"] + "88",
          });
          l.position.set(0, 3.0, 0);
          R.add(l);
          kit.yard.forEach((a) => (a.room = "yard"));
          kit.yard.forEach((a, i) => addAgent(T2, a, R, -3.0 + (i % 3) * 1.8, 1.6, true, 40 + i));
        },
        // the check-in hall at the front of the terminal building: counters, a departures board, the logo
        lobby(T2) {
          const ax = x0,
            bx = x0 + LOBW,
            az = zP1,
            bz = zF - 1,
            mx = (ax + bx) / 2,
            mz = (az + bz) / 2;
          for (let k = 0; k < 3; k++) {
            const cx = ax + 1.8 + k * 3.2;
            add(
              B(2.4, 1.05, 0.8, cx, 0, bz - 1.8, toon(0x3f6f9f), 0.02),
              B(2.6, 0.06, 0.95, cx, 1.05, bz - 1.8, white),
              B(0.8, 0.3, 0.6, cx + 1.4, 0, bz - 2.8, steel),
            );
          }
          add(B(4.4, 1.6, 0.1, mx, 2.2, bz - 0.1, dark), B(4.2, 1.4, 0.02, mx, 2.3, bz - 0.16, glow(0xf2c14e)));
          for (const [x, c] of [
            [ax + 1.2, 0xd9534f],
            [ax + 2.2, 0x3f6f9f],
            [bx - 1.6, 0xf2c14e],
          ])
            add(B(0.7, 1.0, 0.45, x, 0, mz - 0.4, toon(c), 0.03));
          sign(kit.world, "ikeTerm · sân bay", mx, 4.6, bz, T2.ui["--acc"]);
          roomName(kit.world, "Nhà ga · quầy thủ tục", mx, 3.8, mz);
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(mx, 0.6, mz), zoom: 1.5 });
          WK.zones.push({ name: "Sảnh", x0: ax, z0: az, x1: bx, z1: bz });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, mx + 2.4, mz);
        },
      };
    },
  };
};
