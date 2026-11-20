// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";

// Draft N (docs/ui-sandbox/2026-11-17-office-layouts.html, "Chợ nổi"), with live data: a floating market of the Mekong
// delta at dawn. A long pier runs across the river (the walkway); a project is a big wooden boat moored alongside it,
// painted eyes on its bow, a thatched shelter on its stern and a tall pole hung with the fruit it sells and a flag in the
// team's colour; a worktree is half the boat, the halves parted by baskets of fruit; agents work at desks on the deck
// facing the pier, subagents at small desks nearer the pier. The stilt house over the water at the back left is the
// Monitor room; in front of the pier: the PM's floating hut, the raft at the pier's middle with reception (the lobby),
// and the raft where the sampans tie up and background sessions rest. People walk on the pier, the decks and the rafts;
// the water is not walkable (the layout's `blocked` rectangles). Boats moor on both sides; the pier grows with them.
export default (kit) => {
  const { G, M, WK, addAgent, anchors, envModel, glow, hemi, kitProp, label, makeCourier, realMat, scene, spots, toon } = kit;
  return {
    name: "Chợ nổi",
    env: ["wicker_basket_01", "wooden_crate_01", "wooden_crate_02", "bananas", "Lantern_01", "Barrel_02"],
    layout({ T, plans, st, GAP }) {
      const SLOT = 3.6,
        HALFG = 1.6, // between the two halves of a boat: baskets of fruit
        BEAM = 7.0, // a boat's deck, from its far side to the pier
        BOW = 2.8, // the pointed ends beyond the deck
        BGAP = 1.2, // between two boats
        PE = 0.2, // the pier's edges beyond the aisle
        HUE = [0x2f6fb2, 0xd9302a, 0x2f9e6f, 0xe5a33a, 0x7a4e8a, 0x2f8f8f];
      const boats = plans.map((p, i) => {
        const wts = p.proj.worktrees.map((wt) => ({ wt, w: Math.max(1, wt.agents.length) * SLOT }));
        const deck = wts.reduce((a, g) => a + g.w, 0) + HALFG * (wts.length - 1) + 1.0;
        return { p, i, hue: HUE[i % HUE.length], wts, deck, len: deck + 2 * BOW, side: i % 2 ? "front" : "back" };
      });
      const back = boats.filter((b) => b.side === "back"),
        front = boats.filter((b) => b.side === "front"),
        rowL = (l) => l.reduce((a, b) => a + b.len, 0) + BGAP * Math.max(0, l.length - 1),
        MONW = st.SW + 1.2,
        PMW = 6.4,
        LOBW = 11,
        RAFTW = 10,
        W = Math.max(MONW + 1.5 + rowL(back), PMW + LOBW + RAFTW + 4.5 + rowL(front), 44),
        x0 = -W / 2,
        x1 = W / 2,
        zP0 = -PE, // the pier's back edge
        zP1 = GAP + PE, // and its front edge
        SDD = st.SD + 0.8, // the stilt house's depth
        zB = zP0 - Math.max(BEAM, SDD) - 1.0,
        zF = zP1 + Math.max(BEAM, 6.4) + 1.0,
        D = zF - zB,
        zc = (zB + zF) / 2,
        walk = []; // what people can stand on: the pier, the decks, the rafts, the stilt house
      {
        let x = x0 + MONW + 1.5;
        for (const b of back) (Object.assign(b, { ox: x + BOW, oz: zP0 - BEAM, ry: 0 }), (x += b.len + BGAP));
        x = x0 + PMW + 1.5;
        for (const b of front) (Object.assign(b, { ox: x + BOW + b.deck, oz: zP1 + BEAM, ry: Math.PI }), (x += b.len + BGAP));
      }
      const toWorld = (b, lx, lz) => {
        const c = Math.cos(b.ry),
          s = Math.sin(b.ry);
        return [b.ox + lx * c + lz * s, b.oz - lx * s + lz * c];
      };
      // ── helpers ──
      const add = (...m) => kit.world.add(...m);
      const mt = (c) => (typeof c === "number" ? toon(c) : c);
      const B = (w, h, d, x, y, z, c, ink = 0) => M(G.box, mt(c), [x, y + h / 2, z], [w, h, d], [0, 0, 0], ink);
      const wood = toon(0x8a5a34),
        woodD = toon(0x6b4426),
        thatch = toon(0xc9a45c),
        planks = (w, d) => realMat("floor", w, d);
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
      const real = (p, id, fit, x, z, ry = 0, y = 0) => {
        const m = envModel(id, fit);
        if (!m) return false;
        m.position.set(x, y, z);
        m.rotation.y = ry;
        p.add(m);
        return true;
      };
      let sd = 71;
      const rnd = () => (sd = (sd * 1664525 + 1013904223) >>> 0) / 4294967296;
      /** A deck of planks from (ax, az) to (bx, bz), its top at y = 0: people walk on it. */
      const deck = (ax, az, bx, bz, m) => {
        add(M(G.box, m ?? planks(bx - ax, bz - az), [(ax + bx) / 2, -0.06, (az + bz) / 2], [bx - ax, 0.12, bz - az]));
        walk.push({ x0: ax, z0: az, x1: bx, z1: bz });
      };
      /** Fruit in a heap: melons, mangoes, dragon fruit or coconuts. */
      const fruit = (p, x, y, z, kind) => {
        for (let k = 0; k < 5; k++) {
          const fx = x + ((k % 3) - 1) * 0.36,
            fz = z + (k > 2 ? 0.34 : 0) - 0.17,
            fy = y + (k === 4 ? 0.3 : 0);
          const [c, sc] = [
            [0x3f8f4f, [0.26, 0.22, 0.32]],
            [0xf2b441, [0.18, 0.26, 0.18]],
            [0xff6fa8, [0.2, 0.24, 0.2]],
            [0x8a5a34, [0.2, 0.2, 0.2]],
          ][kind % 4];
          p.add(M(G.sph, toon(c), [fx, fy + sc[1], fz], sc));
        }
      };
      // ── the mood: dawn over the river ──
      scene.background = new THREE.Color(0xffc796);
      scene.fog = new THREE.Fog(0xffe0bc, 80, 180);
      hemi.color.setHex(0xfff0dc);
      hemi.groundColor.setHex(0x6fa89a);
      (kit.world.userData.outdoor ??= []).push({ x0, z0: zB, x1, z1: zF });
      // ── the pier across the river: planks on posts, lanterns on poles at its ends ──
      deck(x0, zP0, x1, zP1);
      for (let x = x0 + 0.4; x < x1; x += 4.5) for (const z of [zP0 + 0.1, zP1 - 0.1]) add(M(G.cyl, woodD, [x, -0.9, z], [0.16, 1.8, 0.16]));
      for (const x of [x0 + 0.4, x1 - 0.4]) {
        add(M(G.cyl, woodD, [x, 1.3, GAP / 2], [0.07, 2.6, 0.07]));
        real(kit.world, "Lantern_01", { h: 0.5 }, x, GAP / 2, 0, 2.2) || add(M(G.sph, glow(0xffd08a), [x, 2.4, GAP / 2], [0.2, 0.25, 0.2]));
      }
      // ── the stilt house at the back left: the Monitor room (buildStation draws its floor and desks) ──
      {
        const ax = x0 + 0.2,
          bx = ax + MONW,
          az = zP0 - SDD,
          bz = zP0;
        walk.push({ x0: ax, z0: az, x1: bx, z1: bz });
        for (const x of [ax + 0.2, (ax + bx) / 2, bx - 0.2]) for (const z of [az + 0.2, bz - 0.2]) add(M(G.cyl, woodD, [x, -0.9, z], [0.2, 1.8, 0.2]));
        add(B(MONW, 2.6, 0.16, (ax + bx) / 2, 0, az + 0.08, wood), B(0.16, 2.6, SDD * 0.5, ax + 0.08, 0, az + SDD * 0.25, wood));
        const r = B(MONW + 1.0, 0.3, SDD * 0.6, (ax + bx) / 2, 3.3, az + SDD * 0.25, thatch);
        r.rotation.x = 0.3;
        add(r);
        sign(kit.world, "Nhà sàn", (ax + bx) / 2, 3.9, az + 1, "#5ad1ff");
      }
      // ── the PM's floating hut at the front left: a raft, plank walls, a thatched roof, its door on the pier ──
      {
        const ax = x0 + 0.4,
          bx = ax + PMW,
          az = zP1,
          bz = zP1 + 6.2,
          mx = (ax + bx) / 2,
          mz = (az + bz) / 2,
          door = bx - 1.3;
        deck(ax, az, bx, bz);
        add(
          B(door - 0.6 - ax, 2.4, 0.12, (ax + door - 0.6) / 2, 0, az + 0.06, wood),
          B(0.12, 2.4, bz - az, ax + 0.06, 0, mz, wood),
          B(PMW, 2.4, 0.12, mx, 0, bz - 0.06, wood),
        );
        const r = B(PMW + 0.8, 0.25, 6.8, mx, 2.7, mz, thatch);
        r.rotation.x = -0.15;
        add(r);
        add(B(1.5, 0.72, 0.8, mx - 0.6, 0, bz - 1.2, woodD, 0.02));
        real(kit.world, "wicker_basket_01", { h: 0.4 }, ax + 0.6, bz - 0.6);
        sign(kit.world, "Phòng PM", mx, 3.3, az);
        const g = new THREE.Group();
        g.position.set(mx, 0, mz);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3(door - mx, 0, az + 1.1 - mz);
        WK.zones.push({ name: "Phòng PM", x0: ax, z0: az, x1: bx, z1: bz });
      }
      const lobX = x0 + PMW + 1.5 + rowL(front) + 1.5,
        raft = { x: x1 - 0.4 - RAFTW / 2, z: zP1 + 3.2, w: RAFTW, d: 6.4 };
      return {
        lobbyX: lobX,
        stationX: x0 + 0.8,
        stationZ: zP0 - SDD / 2,
        room: () => null,
        yardX: raft.x,
        yardZ: raft.z,
        yardW: raft.w,
        yardD: raft.d,
        yardName: "Bè xuồng",
        open: true,
        pmFace: Math.PI,
        stationFloor: (w, d) => planks(w, d),
        // the water: every part of the map that is not a deck, a raft or the pier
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
          cat.position.set(x0 + MONW + 0.8, 0, GAP / 2 + 0.2);
          add(cat);
          for (const b of boats) {
            const pg = new THREE.Group();
            pg.position.set(b.ox, 0, b.oz);
            pg.rotation.y = b.ry;
            add(pg);
            // the hull: pointed at both ends, its top at the deck; walked on (the floor plan treats it as floor)
            const h = b.deck / 2,
              hb = BEAM / 2,
              shape = new THREE.Shape();
            shape.moveTo(-h - BOW, 0);
            shape.lineTo(-h, hb);
            shape.lineTo(h, hb);
            shape.lineTo(h + BOW, 0);
            shape.lineTo(h, -hb);
            shape.lineTo(-h, -hb);
            shape.closePath();
            const hullG = new THREE.ExtrudeGeometry(shape, { depth: 0.9, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(h, -0.9, hb);
            const hull = new THREE.Mesh(hullG, toon(0x6b4426));
            hull.userData.walk = true;
            pg.add(hull);
            const deckM = M(G.box, planks(b.deck, BEAM), [h, -0.04, hb], [b.deck, 0.1, BEAM]);
            deckM.userData.walk = true;
            pg.add(deckM);
            // the painted band along the far side, the eyes on the bow
            pg.add(B(b.deck, 0.35, 0.14, h, 0, 0.07, b.hue));
            for (const s of [-1, 1]) {
              pg.add(M(G.sph, glow(0xffffff), [b.deck + BOW * 0.55, -0.15, hb + s * hb * 0.45], [0.36, 0.3, 0.06], [0, -s * 0.62, 0]));
              pg.add(M(G.sph, glow(0xd9302a), [b.deck + BOW * 0.58, -0.15, hb + s * (hb * 0.45 + 0.05)], [0.16, 0.16, 0.05], [0, -s * 0.62, 0]));
            }
            // the thatched shelter over the stern, the pole with its fruit and the team's flag at the bow
            for (const sx of [-BOW + 0.4, -0.3]) for (const sz of [hb - 2.4, hb + 2.4]) pg.add(M(G.cyl, woodD, [sx, 1.25, sz], [0.07, 2.5, 0.07]));
            pg.add(B(BOW + 1.4, 0.25, 5.4, -BOW / 2, 2.5, hb, thatch));
            pg.add(M(G.cyl, toon(0xd9b26a), [b.deck + 0.9, 2.8, hb - 1.6], [0.05, 5.6, 0.05]));
            for (let k = 0; k < 4; k++)
              pg.add(M(G.sph, toon([0x3f8f4f, 0xf2b441, 0xff6fa8][k % 3]), [b.deck + 0.9 + (k % 2 ? 0.2 : -0.2), 5.4 - k * 0.6, hb - 1.6], [0.18, 0.18, 0.18]));
            pg.add(B(1.2, 0.7, 0.03, b.deck + 1.5, 4.9, hb - 1.6, glow(b.hue)));
            const hx = "#" + new THREE.Color(b.hue).lerp(new THREE.Color(0xffffff), 0.35).getHexString();
            roomName(pg, b.p.proj.name, h, 4.4, 1.6, hx);
            const [c0x, c0z] = toWorld(b, 0, 0),
              [c1x, c1z] = toWorld(b, b.deck, BEAM),
              zx0 = Math.min(c0x, c1x),
              zx1 = Math.max(c0x, c1x),
              zz0 = Math.min(c0z, c1z),
              zz1 = Math.max(c0z, c1z),
              [mx, mz] = toWorld(b, h, BEAM - 1.2);
            walk.push({ x0: zx0, z0: zz0, x1: zx1, z1: zz1 });
            kit.roomCenters.push({ name: b.p.proj.name, pos: new THREE.Vector3(mx, 0.6, mz), zoom: Math.min(1.5, 30 / Math.max(b.deck, BEAM)) });
            WK.zones.push({ name: b.p.proj.name, x0: zx0, z0: zz0, x1: zx1, z1: zz1 });
            let gx = 0.5;
            b.wts.forEach((g, j) => {
              const { wt } = g,
                C2 = new THREE.Group();
              C2.position.set(gx + SLOT / 2, 0, BEAM - 4.4); // facing the pier (+z)
              pg.add(C2);
              C2.userData.wt = wt.name;
              anchors.set(wt.name, C2);
              wt.agents.forEach((a) => ((a.branch = wt.branch), (a.room = b.p.proj.name)));
              wt.agents.forEach((a, k) => {
                a.helperAt = (hh) => [(hh % 2) * 1.5 - 0.75, 2.4 + Math.floor(hh / 2) * 1.3];
                addAgent(T, a, C2, k * SLOT, 0, false, look + k * 5);
              });
              look += 4;
              sign(pg, `${wt.name}  ·  ${wt.branch}`, gx + g.w / 2, 2.0, BEAM - 0.3);
              wt.ports.forEach(([port, cmd], pi) => {
                const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                l.position.set(gx + 0.2, 1.6 - pi * 0.5, BEAM - 4.4);
                pg.add(l);
              });
              gx += g.w;
              // baskets of fruit between the halves, against the far side
              if (j < b.wts.length - 1) {
                for (let k = 0; k < 2; k++) {
                  const z = 0.8 + k * 1.1;
                  if (!real(pg, k ? "wicker_basket_01" : "wooden_crate_01", { h: 0.5 }, gx + HALFG / 2, z, k))
                    pg.add(B(0.8, 0.5, 0.8, gx + HALFG / 2, 0, z, 0xc9a67a));
                  fruit(pg, gx + HALFG / 2, 0.5, z, b.i + k);
                }
              }
              gx += HALFG;
            });
            // crates and fruit along the far side
            for (let x = 1.0; x < b.deck - 0.6; x += 2.6) fruit(pg, x, 0, 0.6, Math.floor(rnd() * 4));
            spots.set(b.p.proj.name, {
              coffee: new THREE.Vector3(raft.x + 2.0, 0, raft.z),
              cat: cat.position.clone().add(new THREE.Vector3(0, 0, 0.6)),
              catObj: cat,
              sofa: [new THREE.Vector3(raft.x - 2.0, 0, raft.z + 1.0), new THREE.Vector3(raft.x - 0.6, 0, raft.z + 1.0)],
            });
          }
          WK.zones.push({ name: "Cầu tàu", x0, z0: zP0, x1, z1: zP1 });
        },
        // the raft where the sampans tie up: background sessions rest
        yard(T2, R, LWd, LDp) {
          const px = R.position.x,
            pz = R.position.z;
          deck(px - LWd / 2, zP1, px + LWd / 2, zP1 + LDp);
          for (const s of [-1, 1]) add(M(G.cyl, toon(0x3f6f8f), [px, -0.42, pz + s * (LDp / 2 - 0.6)], [0.4, LWd - 0.4, 0.4], [0, 0, Math.PI / 2]));
          // two sampans tied up beyond the raft
          for (let k = 0; k < 2; k++) {
            const g = new THREE.Group();
            g.position.set(px - LWd / 2 + 2.6 + k * 4.4, 0, zP1 + LDp + 1.4);
            add(g);
            const sh = new THREE.Shape();
            sh.moveTo(-3.4, 0);
            sh.lineTo(-2.2, 1.0);
            sh.lineTo(2.2, 1.0);
            sh.lineTo(3.4, 0);
            sh.lineTo(2.2, -1.0);
            sh.lineTo(-2.2, -1.0);
            sh.closePath();
            g.add(
              new THREE.Mesh(
                new THREE.ExtrudeGeometry(sh, { depth: 0.6, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(0, -0.6, 0),
                toon(k ? 0xf2c14e : 0x3ecf8e),
              ),
            );
            g.add(B(3.8, 0.06, 1.6, 0, -0.06, 0, 0xc79a66));
            fruit(g, 1.4, 0, 0, k * 2);
          }
          real(kit.world, "bananas", { h: 0.4 }, px + LWd / 2 - 1.0, pz - LDp / 2 + 0.8);
          real(kit.world, "Barrel_02", { h: 0.9 }, px + LWd / 2 - 0.8, pz + 0.6);
          const l = label("Bè xuồng · chạy nền", {
            kind: "sign",
            size: 0.3,
            color: T2.ui["--text"],
            plate: T2.ui["--card"] + "ee",
            edge: T2.ui["--gold"] + "88",
          });
          l.position.set(0, 2.6, 0);
          R.add(l);
          kit.yard.forEach((a) => (a.room = "yard"));
          kit.yard.forEach((a, i) => addAgent(T2, a, R, -2.6 + (i % 3) * 1.6, 0.6, true, 40 + i));
        },
        // the raft at the pier's middle: reception, lanterns, the logo
        lobby(T2) {
          const ax = lobX,
            bx = lobX + LOBW,
            mx = (ax + bx) / 2,
            az = zP1,
            bz = zP1 + 5.6,
            mz = (az + bz) / 2;
          deck(ax, az, bx, bz);
          for (const s of [-1, 1]) add(M(G.cyl, toon(0x3f6f8f), [mx, -0.42, mz + s * 2.2], [0.4, LOBW - 0.4, 0.4], [0, 0, Math.PI / 2]));
          add(
            B(3.0, 1.0, 0.8, mx - 1.6, 0, mz + 0.4, wood, 0.02),
            B(3.2, 0.06, 0.95, mx - 1.6, 1.0, mz + 0.4, 0xf6efdc),
            B(3.0, 0.04, 0.04, mx - 1.6, 0.45, mz - 0.02, toon(0xd9302a)),
          );
          for (const x of [ax + 0.5, bx - 0.5]) {
            add(M(G.cyl, woodD, [x, 1.3, bz - 0.5], [0.06, 2.6, 0.06]));
            real(kit.world, "Lantern_01", { h: 0.5 }, x, bz - 0.5, 0, 2.2);
          }
          sign(kit.world, "ikeTerm", mx + 3.0, 2.0, bz - 0.4, T2.ui["--acc"]);
          roomName(kit.world, "Bè nổi · lễ tân", mx, 3.6, mz);
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(mx + 1.6, 0.6, mz), zoom: 1.5 });
          WK.zones.push({ name: "Sảnh", x0: ax, z0: az, x1: bx, z1: bz });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, mx + 2.2, mz - 0.4);
        },
      };
    },
  };
};
