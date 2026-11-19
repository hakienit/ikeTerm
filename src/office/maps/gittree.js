// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";
import { switchback } from "./stairs.js";

// Draft M5 (docs/ui-sandbox/2026-11-17-office-layouts.html, "Cây Git khổng lồ"), with live data: the repositories drawn
// as a giant tree of light over a night sea of cloud. The trunk is main; each project is a great branch, higher the
// further back, reached up a ramp from the root deck; its worktrees are twigs along it, a working deck at each, its
// agents at desks there and subagents in front; commits are points of light along the branches. A stair climbs inside
// the trunk to the crown, whose deck under a halo is the Monitor room. The root deck on the clouds is the lobby with
// the PM's commit-node pavilion, and fallen leaves drift round the roots where background sessions (the stash) rest.
export default (kit) => {
  const { G, M, WK, addAgent, anchors, envModel, glow, hemi, keep, kitProp, label, makeCourier, realMat, scene, spots, tex, toon } = kit;
  return {
    name: "Cây Git khổng lồ",
    env: [],
    layout({ T, plans, st, GAP }) {
      const SLOT = 3.2,
        TW = 1.6, // between two twigs
        BD = 7.2, // a branch deck's depth
        RW = 2.4, // a ramp's width
        PER = 2.0,
        CT = 6, // the trunk's half width
        HUE = [0x7cf0b9, 0xff8fb0, 0x5ad1ff, 0xf2c14e, 0xb48aff, 0xff9a6b];
      const branches = plans.map((p, i) => {
        const wts = p.proj.worktrees.map((wt) => ({ wt, w: Math.max(1, wt.agents.length) * SLOT + 1.6 }));
        return { p, i, hue: HUE[i % HUE.length], wts, s: i % 2 ? 1 : -1, j: Math.floor(i / 2), len: wts.reduce((a, g) => a + g.w + TW, -TW) + 1.6 };
      });
      const rows = Math.max(1, ...branches.map((b) => b.j + 1)),
        HR = Math.max(14, (rows * (BD + 3)) / 2 + 3), // the root deck's half width
        yTopB = Math.max(4, ...branches.map((b) => (b.y = 3.4 + 2.6 * b.j + (b.s > 0 ? 1.3 : 0)))),
        yTop = Math.ceil((yTopB + 5) / 3) * 3, // the crown
        HC = Math.max(st.SW, st.SD) / 2 + 2;
      for (const b of branches) {
        b.z1 = HR - 2 - b.j * (BD + 3);
        b.z0 = b.z1 - BD;
        b.zc = (b.z0 + b.z1) / 2;
        b.rx = b.s * HR; // the ramp starts at the root deck's edge
        b.px = b.s * (HR + b.y * PER); // the deck starts where the ramp ends
        b.x0 = b.s < 0 ? b.px - b.len : b.px;
        b.x1 = b.s < 0 ? b.px : b.px + b.len;
      }
      // ── helpers ──
      const add = (...m) => kit.world.add(...m);
      const mt = (c) => (typeof c === "number" ? toon(c) : c);
      const B = (w, h, d, x, y, z, c, ink = 0) => M(G.box, mt(c), [x, y + h / 2, z], [w, h, d], [0, 0, 0], ink);
      const walkOn = (m) => ((m.userData.walk = true), m);
      const bark = glow(0x2f5f7a),
        steel = toon(0x3a3d46),
        gl = glow(0x9fe8d0, { transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide });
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
      // a deck of light: dark translucent boards, edges lit in a colour
      const lightDeck = (x0, x1, z0, z1, y, c) => {
        add(walkOn(B(x1 - x0, 0.3, z1 - z0, (x0 + x1) / 2, y - 0.3, (z0 + z1) / 2, toon(0x1c2a3a))));
        for (const [x, z, w, d] of [
          [(x0 + x1) / 2, z0, x1 - x0, 0.08],
          [(x0 + x1) / 2, z1, x1 - x0, 0.08],
          [x0, (z0 + z1) / 2, 0.08, z1 - z0],
          [x1, (z0 + z1) / 2, 0.08, z1 - z0],
        ])
          add(B(w, 0.06, d, x, y - 0.05, z, glow(c)));
      };
      // ── night over the clouds ──
      scene.background = new THREE.Color(0x070a18);
      scene.fog = new THREE.Fog(0x0a1030, 90, 260);
      hemi.color.setHex(0x9fb4ff);
      hemi.groundColor.setHex(0x101830);
      {
        const bd = new THREE.Group(),
          c1 = toon(0x3a4468),
          c2 = toon(0x2f3858);
        bd.add(M(G.cyl, c2, [0, -4.6, 0], [320, 0.4, 320]));
        for (let k = 0; k < 220; k++) {
          const a = k * 2.399,
            r = 6 + Math.sqrt(k / 220) * 190,
            s = 4 + (k % 7) * 1.5;
          bd.add(M(G.sph, k % 3 ? c1 : c2, [Math.cos(a) * r, -4.2 + (k % 4) * 0.3, Math.sin(a) * r], [s * 1.6, s * 0.4, s]));
        }
        const v = [];
        for (let k = 0; k < 600; k++) {
          const u = (k * 0.618) % 1,
            t = (k * 0.7548) % 1;
          v.push(Math.cos(u * 6.283) * 260 * Math.sin(t * 1.4), 40 + Math.cos(t * 1.4) * 200, Math.sin(u * 6.283) * 260 * Math.sin(t * 1.4));
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.Float32BufferAttribute(v, 3));
        bd.add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffffff, size: 1.4, sizeAttenuation: false })));
        kit.world.userData.backdrop = bd;
        add(bd);
      }
      // ── the root deck on the clouds, the roots spreading over its edge ──
      lightDeck(-HR, HR, -HR, HR, 0, 0x7cf0b9);
      const decks = [{ x0: -HR, z0: -HR, x1: HR, z1: HR, y: 0 }],
        stairs = [];
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2 + 0.3,
          r = M(G.cyl, bark, [Math.cos(a) * (CT + 3), 0.2, Math.sin(a) * (CT + 3)], [0.5, 7, 0.5], [0, 0, Math.PI / 2]);
        r.rotation.set(0, -a, Math.PI / 2 - 0.08);
        add(walkOn(r));
      }
      // ── the trunk: a shell of light with the stair climbing inside, three flights to the crown ──
      add(walkOn(M(G.cyl, glow(0x2f8f9a, { transparent: true, opacity: 0.22, depthWrite: false }), [0, yTop / 2, 0], [CT * 1.25, yTop, CT * 1.25])));
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2;
        add(walkOn(M(G.cyl, glow(0x7cf0b9), [Math.cos(a) * CT * 1.2, yTop / 2, Math.sin(a) * CT * 1.2], [0.08, yTop, 0.08])));
      }
      const levels = [0, yTop / 3, (2 * yTop) / 3, yTop],
        core = switchback(kit, add, {
          x0: -CT,
          x1: CT,
          zB: -CT,
          levels,
          lnd: 1.2,
          wall: toon(0x1c2a3a),
          step: toon(0x2f5f7a),
          rail: glow(0x7cf0b9),
          glass: gl,
        });
      stairs.push(...core.stairs);
      for (const y of levels.slice(1, -1)) {
        for (const r of core.landings(y)) add(walkOn(B(r.x1 - r.x0, 0.3, r.z1 - r.z0, (r.x0 + r.x1) / 2, y - 0.3, (r.z0 + r.z1) / 2, toon(0x1c2a3a))));
        decks.push(...core.landings(y));
      }
      // ── the crown: its deck over the trunk, the halo over it ──
      // the crown's deck, open over the last flight
      {
        const [h0, h1] = core.bands[0];
        for (const r of [
          { x0: -HC, z0: h1, x1: HC, z1: HC },
          { x0: -HC, z0: -HC, x1: HC, z1: h0 },
          { x0: -HC, z0: h0, x1: core.xs0, z1: h1 },
          { x0: core.xs1, z0: h0, x1: HC, z1: h1 },
        ]) {
          add(walkOn(B(r.x1 - r.x0, 0.3, r.z1 - r.z0, (r.x0 + r.x1) / 2, yTop - 0.3, (r.z0 + r.z1) / 2, toon(0x1c2a3a))));
          decks.push({ ...r, y: yTop });
        }
        for (const [x, z, w, d] of [
          [0, HC, 2 * HC, 0.08],
          [0, -HC, 2 * HC, 0.08],
          [-HC, 0, 0.08, 2 * HC],
          [HC, 0, 0.08, 2 * HC],
        ])
          add(B(w, 0.06, d, x, yTop - 0.05, z, glow(0x5ad1ff)));
      }
      // the canopy: a cloud of small lights over the crown and out over the branches, a thin halo above it
      {
        const v = [],
          span = Math.max(HC, ...branches.map((b) => Math.abs(b.s < 0 ? b.x0 : b.x1))) * 0.8;
        for (let k = 0; k < 700; k++) {
          const u = (k * 0.618034) % 1,
            t = (k * 0.754878) % 1,
            r = 0.35 + 0.65 * Math.sqrt((k * 0.56984) % 1);
          v.push(Math.cos(u * 6.283) * span * r, yTop + 6 + Math.sin(t * 3.14) * 7 * (1 - r * 0.5), Math.sin(u * 6.283) * HR * 0.9 * r - 2);
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.Float32BufferAttribute(v, 3));
        add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0x9ff0d0, size: 3, sizeAttenuation: false, transparent: true, opacity: 0.8 })));
        add(
          walkOn(
            M(
              keep("gitHalo", () => new THREE.TorusGeometry(1, 0.012, 6, 96)),
              glow(0xfff4d6),
              [0, yTop + 14, -2],
              [HC, HC, HC],
              [Math.PI / 2, 0, 0],
            ),
          ),
        );
      }
      sign("Tán đỉnh · Monitor", 0, yTop + 4.4, HC - 0.4, "#5ad1ff");
      // ── the branches: a ramp up from the root deck, the twigs' decks, the bough of light from the trunk ──
      for (const b of branches) {
        const z0 = b.zc - RW / 2,
          z1 = b.zc + RW / 2,
          xa = Math.min(b.rx, b.px),
          xb = Math.max(b.rx, b.px),
          n = Math.round(b.y / 0.2),
          run = (xb - xa) / n;
        for (let s = 0; s < n; s++)
          add(walkOn(B(run + 0.02, b.y / n, RW, b.s < 0 ? xb - (s + 0.5) * run : xa + (s + 0.5) * run, s * (b.y / n), b.zc, toon(0x1c2a3a))));
        for (const z of [z0, z1]) {
          const len = Math.hypot(xb - xa, b.y),
            e = walkOn(M(G.box, glow(b.hue), [(xa + xb) / 2, b.y / 2 + 0.05, z], [len, 0.06, 0.06]));
          e.rotation.z = Math.atan2(b.y, xb - xa) * (b.s < 0 ? -1 : 1);
          add(e);
        }
        stairs.push(b.s < 0 ? { x0: xa, z0, x1: xb, z1, y0: b.y, y1: 0 } : { x0: xa, z0, x1: xb, z1, y0: 0, y1: b.y });
        lightDeck(b.x0, b.x1, b.z0, b.z1, b.y, b.hue);
        decks.push({ x0: b.x0, z0: b.z0, x1: b.x1, z1: b.z1, y: b.y });
        // the bough: from the trunk up and out to the branch's far end, commits as points of light along it
        const from = new THREE.Vector3(b.s * CT * 1.1, b.y + 3, b.zc),
          to = new THREE.Vector3(b.s < 0 ? b.x0 : b.x1, b.y + 2.2, b.zc),
          mid = from.clone().add(to).multiplyScalar(0.5),
          bough = walkOn(M(G.cyl, glow(b.hue, { transparent: true, opacity: 0.55 }), [mid.x, mid.y, mid.z], [0.22, from.distanceTo(to), 0.22]));
        bough.lookAt(to);
        bough.rotateX(Math.PI / 2);
        add(bough);
        for (let k = 1; k < 8; k++) {
          const p = from.clone().lerp(to, k / 8);
          add(walkOn(M(G.sph, glow(0xffffff), [p.x, p.y, p.z], [0.18, 0.18, 0.18])));
        }
      }
      // ── the PM's commit node at the front left of the root deck ──
      {
        // clear of the root deck's edges, where the ramps start
        const ax = -11,
          bx = -4,
          az = HR - 6.6,
          bz = HR - 0.8,
          mx = (ax + bx) / 2,
          mz = (az + bz) / 2,
          door = bx - 1.2;
        for (const [a, b] of [
          [ax, door - 0.6],
          [door + 0.6, bx],
        ])
          add(B(b - a, 2.5, 0.05, (a + b) / 2, 0, az, gl), B(b - a, 0.06, 0.08, (a + b) / 2, 2.5, az, glow(0xf2c14e)));
        add(B(0.05, 2.5, bz - az, bx, 0, mz, gl));
        add(B(1.5, 0.74, 0.8, mx - 0.6, 0, bz - 1.0, toon(0x2f3858), 0.02));
        add(walkOn(M(G.sph, glow(0xf2c14e), [mx, 3.4, mz], [0.6, 0.6, 0.6])));
        sign("Phòng PM · commit", mx, 4.3, az);
        const g = new THREE.Group();
        g.position.set(mx, 0, mz);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3(door - mx, 0, az + 1.0 - mz);
        WK.zones.push({ name: "Phòng PM", x0: ax, z0: az, x1: bx, z1: bz, y: 0 });
      }
      const stash = { x: 8.5, z: HR - 4.0, w: 9, d: 6 };
      return {
        lobbyX: -3,
        stationX: -st.SW / 2,
        stationY: yTop,
        stationZ: (core.bands[0][1] + 0.3 + HC) / 2, // in front of the stairwell
        room: () => null,
        yardX: stash.x,
        yardZ: stash.z,
        yardW: stash.w,
        yardD: stash.d,
        yardName: "Lá rụng (stash)",
        open: true,
        street: false,
        near: -300,
        dir: [0.22, 0.5, 1],
        pmFace: Math.PI,
        stationFloor: (w, d) => toon(0x1c2a3a),
        decks,
        stairs,
        // the clouds: nobody walks off the root deck, except up the ramps
        blocked: () => {
          const out = [
            { x0: -500, z0: -500, x1: 500, z1: -HR },
            { x0: -500, z0: HR, x1: 500, z1: 500 },
          ];
          for (const s of [-1, 1]) {
            let z = -HR;
            for (const b of branches.filter((bb) => bb.s === s).sort((u, v) => u.zc - v.zc)) {
              out.push(s < 0 ? { x0: -500, z0: z, x1: -HR, z1: b.zc - RW / 2 } : { x0: HR, z0: z, x1: 500, z1: b.zc - RW / 2 });
              z = b.zc + RW / 2;
            }
            out.push(s < 0 ? { x0: -500, z0: z, x1: -HR, z1: HR } : { x0: HR, z0: z, x1: 500, z1: HR });
          }
          return out;
        },
        rooms() {
          let look = 0;
          for (const b of branches) {
            const name = b.p.proj.name,
              hx = "#" + new THREE.Color(b.hue).lerp(new THREE.Color(0xffffff), 0.3).getHexString(),
              za = b.z0 + 1.4;
            let x = b.s < 0 ? b.x1 - 0.8 : b.x0 + 0.8; // outwards from the ramp's head
            b.wts.forEach((g, k) => {
              const { wt } = g,
                n = Math.max(1, wt.agents.length),
                gx0 = b.s < 0 ? x - g.w : x,
                C2 = new THREE.Group();
              C2.position.set(gx0 + 0.8 + SLOT / 2, b.y, za);
              add(C2);
              C2.userData.wt = wt.name;
              anchors.set(wt.name, C2);
              wt.agents.forEach((a) => ((a.branch = wt.branch), (a.room = name)));
              wt.agents.forEach((a, q) => {
                a.helperAt = (h) => (h === 0 ? [1.6, 0] : [((h - 1) % 3) * 1.1 - 1.1, 1.5 + 1.15 * Math.floor((h - 1) / 3)]);
                addAgent(T, a, C2, q * SLOT, 0, false, look + q * 5);
              });
              look += 4;
              sign(`${wt.name}  ·  ${wt.branch}`, gx0 + g.w / 2, b.y + 2.8, za - 0.8);
              wt.ports.forEach(([port, cmd], pi) => {
                const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                l.position.set(gx0 + 0.3, b.y + 1.6 - pi * 0.5, za);
                kit.world.add(l);
              });
              // the twig's joint: a ring of light between two worktrees' decks
              if (k > 0) add(walkOn(M(G.tor, glow(b.hue), [b.s < 0 ? x + TW / 2 : x - TW / 2, b.y + 0.05, b.zc], [0.6, 0.6, 0.6], [Math.PI / 2, 0, 0])));
              x += b.s * (g.w + TW);
            });
            const cat = kitProp(T, "pet");
            cat.position.set(b.s < 0 ? b.x1 - 0.9 : b.x0 + 0.9, b.y, b.z1 - 0.9);
            add(cat);
            roomName(name, (b.x0 + b.x1) / 2, b.y + 4.4, b.zc, hx);
            kit.roomCenters.push({ name, pos: new THREE.Vector3((b.x0 + b.x1) / 2, b.y + 0.6, b.z1 - 1.0), zoom: Math.min(1.5, 24 / b.len) });
            WK.zones.push({ name, x0: b.x0, z0: b.z0, x1: b.x1, z1: b.z1, y: b.y });
            spots.set(name, {
              coffee: new THREE.Vector3(b.s < 0 ? b.x1 - 1.6 : b.x0 + 1.6, b.y, b.z1 - 1.6),
              cat: new THREE.Vector3(b.s < 0 ? b.x1 - 1.5 : b.x0 + 1.5, b.y, b.z1 - 0.9),
              catObj: cat,
              sofa: [new THREE.Vector3((b.x0 + b.x1) / 2 - 0.6, b.y, b.z1 - 1.0), new THREE.Vector3((b.x0 + b.x1) / 2 + 0.6, b.y, b.z1 - 1.0)],
            });
          }
          WK.zones.push({ name: "Lối đi", x0: -HR, z0: CT, x1: HR, z1: CT + GAP, y: 0 });
        },
        // the fallen leaves drifting round the roots: the stash, where background sessions rest
        yard(T2, R, LWd, LDp) {
          for (let k = 0; k < 26; k++) {
            const lf = walkOn(
              M(
                G.sph,
                glow([0x7cf0b9, 0xf2c14e, 0xff8fb0][k % 3], { transparent: true, opacity: 0.8 }),
                [-LWd / 2 + ((k * 3.7) % LWd), 0.3 + (k % 5) * 0.7, -LDp / 2 + ((k * 2.3) % LDp)],
                [0.3, 0.04, 0.18],
              ),
            );
            lf.rotation.y = k;
            R.add(lf);
          }
          const l = label("Lá rụng · stash · chạy nền", {
            kind: "sign",
            size: 0.3,
            color: T2.ui["--text"],
            plate: T2.ui["--card"] + "ee",
            edge: T2.ui["--gold"] + "88",
          });
          l.position.set(0, 3.6, 0);
          R.add(l);
          kit.yard.forEach((a) => (a.room = "yard"));
          kit.yard.forEach((a, i) => addAgent(T2, a, R, -3.2 + (i % 4) * 2.0, -1.0 + Math.floor(i / 4) * 1.4, true, 40 + i));
        },
        // the root of the tree in front of the trunk: the lobby
        lobby(T2) {
          roomName("Gốc cây · sảnh", -2, 3.6, CT + 3);
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(-2, 0.6, CT + GAP / 2), zoom: 1.4 });
          WK.zones.push({ name: "Sảnh", x0: -3.5, z0: CT, x1: 3.5, z1: HR, y: 0 });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, 2.0, CT + GAP / 2);
        },
      };
    },
  };
};
