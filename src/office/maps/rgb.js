// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";

// Draft IT9 (docs/ui-sandbox/2026-11-17-office-layouts.html, "Studio RGB"), with live data: a dark coding studio lit by
// LEDs. A project is a pod of desks inside a glowing hexagon on the floor, in its team's colour; a worktree is one side of
// the bench, an agent a desk with three screens, a strip of light under it and a gaming chair striped in the team's
// colour, its subagents at the desk beside. Neon signs on the walls, an LED strip along the top of the back wall, a row
// of arcade machines and a shelf of figures at the back left. The glass server closet with glowing racks, the Monitor
// room, is at the back right; the LED reception counter by the door at the back left; the console corner with beanbags,
// where background sessions play, at the front right; the PM's office at the front left. Pods sit in two rows, behind
// and in front of the aisle; the studio grows with them.
export default (kit) => {
  const { G, M, WK, addAgent, anchors, envModel, glow, hemi, keep, kitProp, label, makeCourier, realMat, scene, spots, tex, toon } = kit;
  return {
    name: "Studio RGB",
    env: ["potted_plant_04", "steel_frame_shelves_02", "drawer_cabinet"],
    layout({ T, plans, st, GAP }) {
      const STEP = 2.35,
        SUB = 1.5,
        LEAD = 1.0,
        BENCH = 1.9,
        PAIRD = LEAD + BENCH + LEAD + 1.4,
        GAPH = 2.6,
        H = 3.4,
        BACKZ = 2.0, // the strip along the back wall: arcades, shelves, the server closet's front
        HUE = [0xff5ad1, 0x5ad1ff, 0x9b7fe0, 0x3ecf8e, 0xf2e24e, 0xff8a3d];
      const slots = (wt) => {
        let x = 0;
        const at = wt.agents.map(() => {
          const here = x;
          x += STEP + SUB;
          return here;
        });
        return [...at, Math.max(STEP, x)];
      };
      const pods = plans.map((p, i) => {
        const wts = p.proj.worktrees,
          sides = wts.map((wt, j) => ({ wt, at: slots(wt), back: j % 2 === 1, z: 0.8 + Math.floor(j / 2) * PAIRD + LEAD + (j % 2 ? BENCH : 0) })),
          w = Math.max(...sides.map((s) => s.at.at(-1))),
          d = Math.ceil(wts.length / 2) * PAIRD - 1.4;
        return { p, i, hue: HUE[i % HUE.length], sides, w, d, fw: w + 1.6, fd: d + 1.6, row: i % 2 ? "front" : "back" };
      });
      const back = pods.filter((h) => h.row === "back"),
        front = pods.filter((h) => h.row === "front"),
        rowW = (l) => l.reduce((a, h) => a + h.fw, 0) + GAPH * Math.max(0, l.length - 1),
        deep = (l) => Math.max(0, ...l.map((h) => h.fd)),
        LOBW = 8,
        SRVW = st.SW + 1.2,
        PMW = 6.6,
        CONW = 9,
        W = Math.max(LOBW + rowW(back) + SRVW + 3, PMW + rowW(front) + CONW + 3, 30),
        x0 = -W / 2,
        x1 = W / 2,
        Db = Math.max(BACKZ + deep(back) + 1.2, st.SD + 3.0, 9),
        Df = Math.max(deep(front) + 2.2, 8.6),
        zB = -Db,
        zF = GAP + Df,
        D = zF - zB,
        zc = (zB + zF) / 2,
        hueOf = Object.fromEntries(pods.map((h) => [h.p.proj.name, h.hue]));
      {
        let x = x0 + LOBW + 1.2 + (W - LOBW - SRVW - 2.4 - rowW(back)) / 2;
        for (const h of back) (Object.assign(h, { ox: x, oz: -1.0 - h.fd }), (x += h.fw + GAPH));
        x = x0 + PMW + 1.2 + (W - PMW - CONW - 2.4 - rowW(front)) / 2;
        for (const h of front) (Object.assign(h, { ox: x, oz: GAP + 1.0 }), (x += h.fw + GAPH));
      }
      // ── helpers ──
      const add = (...m) => kit.world.add(...m);
      const mt = (c) => (typeof c === "number" ? toon(c) : c);
      const B = (w, h, d, x, y, z, c, ink = 0) => M(G.box, mt(c), [x, y + h / 2, z], [w, h, d], [0, 0, 0], ink);
      const steel = toon(0x1c1c22),
        gl = glow(0xb9a8ff, { transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide });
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
      const dark = (kind, w, h, rgb) =>
        keep(`rgb${kind}${Math.round(w)}x${Math.round(h)}`, () => {
          const m = realMat(kind, w, h).clone();
          m.color.setRGB(...rgb);
          return m;
        });
      const glass = (ax, az, bx, bz, h, at = null) => {
        const alongX = az === bz,
          a0 = alongX ? ax : az,
          a1 = alongX ? bx : bz,
          seg = (s0, s1) => {
            if (s1 - s0 < 0.05) return;
            const m = (s0 + s1) / 2;
            add(B(alongX ? s1 - s0 : 0.05, h, alongX ? 0.05 : s1 - s0, alongX ? m : ax, 0, alongX ? az : m, gl));
            add(B(alongX ? s1 - s0 : 0.08, 0.08, alongX ? 0.08 : s1 - s0, alongX ? m : ax, h, alongX ? az : m, steel));
          };
        if (at === null) seg(a0, a1);
        else (seg(a0, at - 0.7), seg(at + 0.7, a1));
      };
      /** A neon sign: glowing letters on the wall, (x, y, z), turned by ry. */
      const neon = (text, color, x, y, z, w, ry = 0) => {
        const m = M(
          G.plane,
          keep(
            "rgbNeon" + text,
            () =>
              new THREE.MeshBasicMaterial({
                transparent: true,
                toneMapped: false,
                map: tex(512, 128, (g, cw, ch) => {
                  g.clearRect(0, 0, cw, ch);
                  g.font = `700 64px "${kit.FONT}", sans-serif`;
                  g.textAlign = "center";
                  g.shadowColor = color;
                  g.shadowBlur = 18;
                  g.fillStyle = color;
                  g.fillText(text, cw / 2, 84);
                  g.fillText(text, cw / 2, 84);
                }),
              }),
          ),
          [x, y, z],
          [w, w / 4, 1],
          [0, ry, 0],
        );
        add(m);
      };
      // ── the mood and the shell: dark planks, purple walls, LEDs ──
      scene.background = new THREE.Color(0x06050b);
      scene.fog = new THREE.Fog(0x06050b, 60, 140);
      hemi.color.setHex(0xc0b0ff);
      hemi.groundColor.setHex(0x1a1428);
      add(M(G.box, dark("floor", W, D, [0.55, 0.5, 0.65]), [0, -0.05, zc], [W, 0.1, D]), B(W + 0.6, 0.15, D + 0.6, 0, -0.25, zc, 0x0a0810));
      const wallM = (len) => dark("plaster", len, H, [0.24, 0.2, 0.34]);
      add(B(W + 0.4, H, 0.3, 0, 0, zB - 0.15, wallM(W)), B(0.3, H, D + 0.3, x0 - 0.15, 0, zc, wallM(D)));
      add(M(G.plane, wallM(D), [x1, H / 2, zc], [D, H, 1], [0, -Math.PI / 2, 0]), M(G.plane, wallM(W), [0, H / 2, zF], [W, H, 1], [0, Math.PI, 0]));
      add(M(G.plane, dark("ceiling", W, D, [0.25, 0.22, 0.32]), [0, H, zc], [W, D, 1], [Math.PI / 2, 0, 0]));
      // the LED strip along the top of the back wall, neon on the walls
      for (let x = x0 + 1.5, k = 0; x < x1 - 1; x += 3, k++) add(B(2.9, 0.08, 0.06, x, H - 0.3, zB + 0.03, glow(HUE[k % 4])));
      neon("</> ikeTerm", "#5ad1ff", x0 + LOBW + 5, 2.4, zB + 0.04, 5);
      neon("ship it ✦", "#ff5ad1", (x0 + x1) / 2 + 2, 2.3, zB + 0.04, 4.4);
      neon("it works on my machine", "#f2e24e", x0 + 0.04, 2.3, Math.min(zF - 3, GAP + 4.5), 6, Math.PI / 2);
      // a row of arcade machines and a shelf of figures at the back, beside the door
      [
        [0xd9534f, 0xffd86b],
        [0x4f8cff, 0xff5ad1],
        [0x3ecf8e, 0x5ad1ff],
      ].forEach(([c, sc], k) => {
        const g = new THREE.Group();
        g.position.set(x0 + LOBW + 1.0 + k * 1.0, 0, zB + 0.6);
        add(g);
        g.add(
          B(0.8, 1.8, 0.8, 0, 0, 0, c),
          B(0.62, 0.5, 0.04, 0, 1.15, 0.38, glow(sc)),
          B(0.8, 0.25, 0.1, 0, 1.6, 0.42, glow(0xffffff)),
          B(0.8, 0.08, 0.4, 0, 0.9, 0.55, 0x1c1c22),
        );
      });
      real("steel_frame_shelves_02", { h: 1.8 }, x0 + LOBW + 4.6, zB + 0.4);
      for (let k = 0; k < 6; k++)
        add(M(G.sph, toon(HUE[k % 6]), [x0 + LOBW + 4.0 + (k % 3) * 0.4, 1.0 + Math.floor(k / 3) * 0.55, zB + 0.4], [0.08, 0.12, 0.08]));
      // ── the glass server closet at the back right: racks glowing pink, cyan and violet (buildStation inside) ──
      {
        const ax = x1 - SRVW - 0.4,
          bz = zB + st.SD + 1.9; // a walkway between the desks and the glass
        glass(ax, bz, x1 - 0.4, bz, 3.0, (ax + x1) / 2);
        glass(ax, zB, ax, bz, 3.0);
      }
      // ── the PM's office at the front left ──
      {
        const ax = x0 + 0.4,
          bx = ax + PMW,
          az = GAP + 0.8,
          bz = Math.min(zF - 0.6, GAP + 6.8),
          mx = (ax + bx) / 2,
          mz = (az + bz) / 2,
          door = bx - 1.2;
        add(B(bx - ax, 0.012, bz - az, mx, 0, mz, 0x241e30));
        glass(ax, az, bx, az, 2.8, door);
        glass(bx, az, bx, bz, 2.8);
        add(B(1.6, 0.72, 0.8, mx, 0, bz - 1.2, toon(0x2e2738), 0.02));
        real("drawer_cabinet", { h: 1.1 }, ax + 0.5, bz - 0.6, Math.PI / 2);
        sign(kit.world, "Phòng PM", mx, 3.1, az);
        const g = new THREE.Group();
        g.position.set(mx, 0, mz);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3(door - mx, 0, az + 1.1 - mz);
        WK.zones.push({ name: "Phòng PM", x0: ax, z0: az, x1: bx, z1: bz });
      }
      const corner = { x: x1 - 0.4 - CONW / 2, z: GAP + 0.8 + (Df - 1.6) / 2, w: CONW, d: Df - 1.6 };
      const HEX = keep("rgbHex", () => new THREE.TorusGeometry(1, 0.03, 4, 6));
      return {
        lobbyX: x0,
        stationX: x1 - SRVW - 0.4 + 0.6,
        stationZ: zB + 0.4 + st.SD / 2,
        room: () => null,
        yardX: corner.x,
        yardZ: corner.z,
        yardW: corner.w,
        yardD: corner.d,
        yardName: "Góc console",
        open: true,
        ceiling: H,
        pmFace: Math.PI,
        desk: "rgb", // three screens, a gaming chair, light under the desk (realDesk in scene.js)
        deskHue: (room) => hueOf[room],
        stationFloor: (w, d) => dark("floor", w, d, [0.4, 0.38, 0.55]),
        rooms() {
          let look = 0;
          const cat = kitProp(T, "pet");
          cat.position.set(x0 + PMW + 2.0, 0, GAP / 2 + 0.2);
          add(cat);
          for (const h of pods) {
            const pg = new THREE.Group();
            pg.position.set(h.ox, 0, h.oz);
            add(pg);
            const hx = "#" + new THREE.Color(h.hue).lerp(new THREE.Color(0xffffff), 0.35).getHexString();
            // the glowing hexagon round the pod, stretched to its shape, and its light
            pg.add(M(HEX, glow(h.hue), [h.fw / 2, 0.03, h.fd / 2], [h.fw / 2 + 0.2, h.fd / 2 + 0.3, 1], [Math.PI / 2, 0, 0]));
            pg.add(B(h.fw - 0.8, 0.008, h.fd - 0.8, h.fw / 2, 0, h.fd / 2, new THREE.Color(h.hue).lerp(new THREE.Color(0x1a1428), 0.86).getHex()));
            roomName(pg, h.p.proj.name, h.fw / 2, 2.8, 0.6, hx);
            kit.roomCenters.push({
              name: h.p.proj.name,
              pos: new THREE.Vector3(h.ox + h.fw / 2, 0.6, h.oz + h.fd / 2),
              zoom: Math.min(1.5, 30 / Math.max(h.fw, h.fd)),
            });
            WK.zones.push({ name: h.p.proj.name, x0: h.ox, z0: h.oz, x1: h.ox + h.fw, z1: h.oz + h.fd });
            for (const s of h.sides) {
              const C2 = new THREE.Group(),
                span = s.at.at(-1) - STEP;
              C2.position.set(0.8 + STEP / 2 + (s.back ? span : 0), 0, s.z);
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
              sign(pg, `${s.wt.name}  ·  ${s.wt.branch}`, 0.8 + h.w / 2, 2.3, s.z + (s.back ? 0.6 : -0.6));
              s.wt.ports.forEach(([port, cmd], pi) => {
                const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                l.position.set(0.2, 1.6 - pi * 0.5, s.z);
                pg.add(l);
              });
            }
            for (let j = 0; j < Math.floor(h.sides.length / 2); j++)
              pg.add(B(h.w - 0.4, 0.3, 0.05, 0.8 + h.w / 2, 0.73, 0.8 + j * PAIRD + LEAD + BENCH / 2, 0x1c1c22));
            spots.set(h.p.proj.name, {
              coffee: new THREE.Vector3(x1 - 1.0, 0, corner.z - corner.d / 2 + 1.0),
              cat: cat.position.clone().add(new THREE.Vector3(0, 0, 0.6)),
              catObj: cat,
              sofa: [new THREE.Vector3(corner.x - 1.6, 0, corner.z + 0.6), new THREE.Vector3(corner.x, 0, corner.z + 0.6)],
            });
          }
          real("potted_plant_04", { h: 1.2 }, x0 + 0.7, zF - 0.7);
          WK.zones.push({ name: "Lối đi", x0, z0: 0, x1, z1: GAP });
        },
        // the console corner at the front right: a big screen on a stand, beanbags, the energy drink fridge
        yard(T2, R, LWd, LDp) {
          const px = R.position.x,
            pz = R.position.z;
          add(B(LWd, 0.012, LDp, px, 0, pz, 0x241e30));
          add(B(0.4, 1.1, 0.4, x1 - 0.8, 0, pz, steel), B(0.08, 1.4, 2.4, x1 - 0.6, 1.1, pz, 0x0d0d12), B(0.02, 1.3, 2.3, x1 - 0.65, 1.15, pz, glow(0x3a6cff)));
          add(B(1.2, 0.3, 0.8, x1 - 2.2, 0, pz, steel));
          for (const [dx, dz, c] of [
            [-1.2, -1.2, 0x7c7cf5],
            [-1.6, 1.0, 0xff5ad1],
          ])
            add(M(G.sph, toon(c), [px + dx, 0.34, pz + dz], [0.62, 0.36, 0.62]), M(G.sph, toon(c), [px + dx - 0.3, 0.62, pz + dz], [0.32, 0.3, 0.4]));
          add(
            B(1.0, 2.0, 0.9, px - LWd / 2 + 0.7, 0, pz - LDp / 2 + 0.8, 0x16161d),
            B(0.8, 1.7, 0.02, px - LWd / 2 + 0.7, 0.15, pz - LDp / 2 + 1.26, glow(0x3ecf8e)),
          );
          const l = label("Góc console · chạy nền", {
            kind: "sign",
            size: 0.3,
            color: T2.ui["--text"],
            plate: T2.ui["--card"] + "ee",
            edge: T2.ui["--gold"] + "88",
          });
          l.position.set(0, 2.6, 0);
          R.add(l);
          kit.yard.forEach((a) => (a.room = "yard"));
          kit.yard.forEach((a, i) => addAgent(T2, a, R, -0.6 + (i % 3) * 1.4, -0.4 + Math.floor(i / 3) * 1.3, true, 40 + i));
        },
        // the LED reception counter by the door at the back left
        lobby(T2) {
          const ax = x0,
            bx = x0 + LOBW,
            mx = (ax + bx) / 2,
            lz1 = Math.min(-0.8, zB + 7.6),
            lz = (zB + lz1) / 2;
          add(B(LOBW - 0.4, 0.012, lz1 - zB - 0.4, mx, 0, lz, 0x241e30));
          add(
            B(0.1, 2.4, 2.0, x0 + 0.05, 0, zB + 1.6, 0x2e2738),
            B(0.12, 2.3, 1.8, x0 + 0.07, 0, zB + 1.6, glow(0xb9a8ff, { transparent: true, opacity: 0.3, depthWrite: false })),
          );
          add(B(0.8, 1.0, 3.2, mx, 0, lz + 0.4, steel, 0.02), B(1.0, 0.08, 3.4, mx, 1.0, lz + 0.4, 0x2e2738));
          for (const [y, c] of [
            [0.2, 0xff5ad1],
            [0.5, 0x9b7fe0],
            [0.8, 0x5ad1ff],
          ])
            add(B(0.02, 0.06, 3.2, mx + 0.41, y, lz + 0.4, glow(c)));
          roomName(kit.world, "Quầy LED · lễ tân", mx, 3.0, lz);
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(mx + 1.8, 0.6, lz), zoom: 1.5 });
          WK.zones.push({ name: "Sảnh", x0: ax, z0: zB, x1: bx, z1: lz1 });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, mx + 2.0, lz + 1.6);
        },
      };
    },
  };
};
