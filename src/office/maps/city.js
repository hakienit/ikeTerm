// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";

// Draft M6 (docs/ui-sandbox/2026-11-17-office-layouts.html, "Hẻm vực siêu đô thị"), with live data: a neon megacity at
// night in the rain. A street runs down a canyon between towers; each project works on a sky bridge across it, higher
// and further back than the one before, a worktree on each half of it, agents at desks under light posts facing the
// street's mouth, their subagents in front of them. A walkway climbs the left towers' face from bridge to bridge; the
// highest bridge, under a giant hologram, is the Monitor room. Down on the street: the neon gate (the lobby), the PM's
// kiosk, and the night noodle stall where background sessions eat. Flying cars hover over the street.
export default (kit) => {
  const { G, M, WK, addAgent, anchors, envModel, glow, hemi, keep, kitProp, label, makeCourier, realMat, scene, spots, tex, toon } = kit;
  return {
    name: "Hẻm phố neon",
    env: ["Barrel_02", "wooden_crate_02", "potted_plant_02", "utility_box_01"],
    layout({ T, plans, st, GAP }) {
      const SLOT = 3.2,
        WG = 1.0,
        EDGE = 1.0,
        GAPC = 2.6, // the walkway down the middle of a bridge
        BD = 7.2, // a bridge's depth
        Y0 = 6.0,
        RISE = 4.2,
        PER = 1.6,
        WS = 2.6, // the walkway up the left towers' face
        HUE = [0xff3df2, 0x3df2ff, 0xffd23d, 0x7cff6b, 0xff6b3d, 0x9d6bff];
      const bridges = plans.map((p, i) => {
        const wts = p.proj.worktrees.map((wt, j) => ({ wt, side: j % 2 ? 1 : -1, w: Math.max(1, wt.agents.length) * SLOT + 0.6 }));
        const half = (s) => wts.filter((g) => g.side === s).reduce((a, g) => a + g.w + WG, -WG);
        return { p, i, hue: HUE[i % HUE.length], wts, need: 2 * (Math.max(3, half(-1), half(1)) + EDGE) + GAPC, d: BD };
      });
      const CW = Math.max(18, st.SW + 3, ...bridges.map((b) => b.need)), // the canyon's width
        xL = -CW / 2,
        xR = CW / 2,
        xW = xL - WS; // the left towers' face
      // down the canyon from the front: a flight up the walkway, a bridge, a flight, ... the Monitor's bridge last
      const top = { d: st.SD + 1.6 };
      {
        let z = -0.4,
          y = 0;
        for (const b of [...bridges, top]) {
          const ny = y === 0 ? Y0 : y + RISE;
          b.flight = { z1: z, z0: z - (ny - y) * PER, ylo: y, yhi: ny };
          z -= (ny - y) * PER;
          Object.assign(b, { y: ny, z1: z, z0: z - (b.d ?? BD) });
          z -= b.d ?? BD;
          y = ny;
        }
      }
      const zEnd = top.z0 - 6,
        zFront = GAP + 12,
        yTop = top.y;
      // ── helpers ──
      const add = (...m) => kit.world.add(...m);
      const mt = (c) => (typeof c === "number" ? toon(c) : c);
      const B = (w, h, d, x, y, z, c, ink = 0) => M(G.box, mt(c), [x, y + h / 2, z], [w, h, d], [0, 0, 0], ink);
      const walkOn = (m) => ((m.userData.walk = true), m);
      const steel = toon(0x3a3d46),
        dark = toon(0x1c1f2a),
        gl = glow(0x9fd8ff, { transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide });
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
      // a tower's face at night: rows of lit and dark windows
      const facade = (w, h, seed) =>
        keep(
          `cityFace${seed}`,
          () =>
            new THREE.MeshBasicMaterial({
              map: tex(
                64,
                128,
                (g) => {
                  g.fillStyle = "#11131c";
                  g.fillRect(0, 0, 64, 128);
                  for (let r = 0; r < 32; r++)
                    for (let c = 0; c < 8; c++) {
                      const v = (r * 7 + c * 13 + seed * 5) % 11;
                      g.fillStyle = v < 3 ? "#ffd9a0" : v < 4 ? "#6fd6ff" : v < 5 ? "#ff7ad9" : "#1d2130";
                      g.fillRect(c * 8 + 2, r * 4 + 1, 4, 2);
                    }
                },
                [Math.max(1, w / 8), Math.max(1, h / 16)],
              ),
            }),
        );
      // a neon board: a word in a colour on black, lit
      const neon = (text, color, w, h) =>
        keep(
          `cityNeon${text}${color}`,
          () =>
            new THREE.MeshBasicMaterial({
              map: tex(256, 64, (g, cw, ch) => {
                g.fillStyle = "#0a0b10";
                g.fillRect(0, 0, cw, ch);
                g.strokeStyle = color;
                g.lineWidth = 4;
                g.strokeRect(4, 4, cw - 8, ch - 8);
                g.fillStyle = color;
                g.font = `900 40px "${kit.FONT}", sans-serif`;
                g.textAlign = "center";
                g.fillText(text, cw / 2, 46);
              }),
            }),
        );
      // ── night and rain ──
      scene.background = new THREE.Color(0x0a0b16);
      scene.fog = new THREE.Fog(0x1a1030, 70, 190);
      hemi.color.setHex(0x8a7cff);
      hemi.groundColor.setHex(0x1a1030);
      {
        const bd = new THREE.Group(),
          v = [];
        // rain: short streaks through the canyon and over it
        for (let k = 0; k < 900; k++) {
          const x = xW - 10 + ((k * 37.3) % (CW + WS + 20)),
            y = ((k * 13.7) % (yTop + 20)) + 1,
            z = zEnd + ((k * 53.9) % (zFront - zEnd));
          v.push(x, y, z, x - 0.05, y - 0.9, z + 0.05);
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.Float32BufferAttribute(v, 3));
        bd.add(new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x9fb4d8, transparent: true, opacity: 0.35 })));
        // the city beyond: towers to the horizon
        for (let k = 0; k < 40; k++) {
          // behind and beside the canyon, never in front of it where the overview looks from
          const a = Math.PI * (1.05 + (k / 40) * 0.9),
            r = 70 + ((k * 41) % 80),
            h = 50 + ((k * 23) % 70);
          bd.add(M(G.box, facade(10, h, k % 5), [Math.cos(a) * r, h / 2 - 2, Math.sin(a) * r + zEnd / 2], [10 + (k % 4) * 3, h, 10]));
        }
        kit.world.userData.backdrop = bd;
        add(bd);
      }
      // ── the street down the canyon: wet asphalt, neon puddles, the kerbs ──
      add(walkOn(M(G.box, realMat("asphalt", CW + WS, zFront - zEnd), [(xW + xR) / 2, -0.05, (zEnd + zFront) / 2], [CW + WS, 0.1, zFront - zEnd])));
      for (let k = 0; k < 14; k++)
        add(
          M(
            G.box,
            glow(HUE[k % HUE.length], { transparent: true, opacity: 0.22, depthWrite: false }),
            [xL + ((k * 7.3) % CW), 0.01, zFront - 3 - ((k * 11.7) % (zFront - zEnd - 6))],
            [2.4, 0.01, 1.4],
          ),
        );
      for (let z = zFront - 2; z > zEnd + 2; z -= 7) add(B(3, 0.02, 0.18, (xL + xR) / 2, 0.01, z, glow(0xf2f0e6)));
      // ── the towers either side: tall faces, neon boards on them ──
      const towers = (x0, x1, seed) => {
        // from the street's mouth back, a little over the highest bridge: the overview frames the canyon, not the towers
        for (let z = 2, k = 0; z > zEnd - 10; z -= 16, k++) {
          const h = yTop + 6 + ((k * 17 + seed) % 5) * 3;
          add(M(G.box, facade(x1 - x0, h, (k + seed) % 5), [(x0 + x1) / 2, h / 2, z - 7.5], [x1 - x0, h, 15]));
        }
      };
      towers(xW - 14, xW, 1);
      towers(xR, xR + 14, 3);
      add(M(G.box, facade(CW + WS, yTop + 12, 2), [(xW + xR) / 2, (yTop + 12) / 2, zEnd - 4], [CW + WS + 28, yTop + 12, 8])); // the tower closing the canyon's end
      [
        ["RAMEN", 0xff3df2, xR + 0.06, 9, -6, Math.PI / 2],
        ["日本", 0x3df2ff, xR + 0.06, 15, -24, Math.PI / 2],
        ["ikeTerm", 0xffd23d, xW - 0.06, 18, -14, -Math.PI / 2],
        ["BUILD OK", 0x7cff6b, xR + 0.06, 22, -44, Math.PI / 2],
        ["24/7", 0xff6b3d, xW - 0.06, 26, -38, -Math.PI / 2],
      ].forEach(([t, c, x, y, z, ry]) => add(M(G.plane, neon(t, "#" + c.toString(16).padStart(6, "0")), [x, y, z], [8, 2, 1], [0, ry, 0])));
      // ── the walkway up the left face: a balcony at each bridge, a flight between them ──
      const decks = [],
        stairs = [];
      for (const b of [...bridges, top]) {
        const f = b.flight,
          n = Math.round((f.yhi - f.ylo) / 0.2),
          run = (f.z1 - f.z0) / n;
        for (let s = 0; s < n; s++)
          add(walkOn(B(WS - 0.4, (f.yhi - f.ylo) / n, run + 0.02, xW + WS / 2 - 0.1, f.ylo + s * ((f.yhi - f.ylo) / n), f.z1 - (s + 0.5) * run, steel)));
        stairs.push({ x0: xW + 0.1, z0: f.z0, x1: xL - 0.3, z1: f.z1, y0: f.yhi, y1: f.ylo, alongZ: true });
        const len = Math.hypot(f.z1 - f.z0, f.yhi - f.ylo),
          r = walkOn(M(G.box, glow(0x3df2ff), [xL - 0.2, (f.ylo + f.yhi) / 2 + 1.0, (f.z0 + f.z1) / 2], [0.05, 0.05, len]));
        r.rotation.x = -Math.atan2(f.yhi - f.ylo, f.z1 - f.z0);
        add(r);
        // the balcony along the face beside the bridge
        add(walkOn(B(WS, 0.4, b.z1 - b.z0, xW + WS / 2, b.y - 0.4, (b.z0 + b.z1) / 2, steel)));
        decks.push({ x0: xW, z0: b.z0, x1: xL, z1: b.z1, y: b.y });
      }
      // ── the bridges: a deck across the canyon on two beams, glass rails, light posts ──
      for (const b of [...bridges, top]) {
        const zc = (b.z0 + b.z1) / 2,
          c = b === top ? 0x5ad1ff : b.hue;
        add(walkOn(B(CW, 0.5, b.z1 - b.z0, 0, b.y - 0.5, zc, dark)));
        add(walkOn(M(G.box, realMat("raised", CW, b.z1 - b.z0), [0, b.y + 0.01, zc], [CW, 0.02, b.z1 - b.z0])));
        decks.push({ x0: xL, z0: b.z0, x1: xR, z1: b.z1, y: b.y });
        for (const z of [b.z0 + 0.05, b.z1 - 0.05])
          add(B(CW, 1.1, 0.05, 0, b.y, z, gl), B(CW, 0.06, 0.1, 0, b.y + 1.1, z, steel), B(CW, 0.08, 0.08, 0, b.y - 0.55, z, glow(c)));
        for (const z of [b.z0 + 0.4, b.z1 - 0.4]) add(B(CW, 0.5, 0.4, 0, b.y - 1.1, z, steel));
        for (const x of [xL + 1.4, 0, xR - 1.4])
          add(M(G.cyl, steel, [x, b.y + 2.2, b.z0 + 0.3], [0.07, 4.4, 0.07]), B(0.6, 0.12, 0.5, x, b.y + 4.3, b.z0 + 0.55, glow(0xfff4d6)));
      }
      // the hologram over the Monitor's bridge: rings and a figure of light
      for (const [r, y] of [
        [4.0, yTop + 6],
        [3.2, yTop + 8.5],
        [2.4, yTop + 10.5],
      ])
        add(walkOn(M(G.tor, glow(0x5ad1ff, { transparent: true, opacity: 0.6 }), [0, y, (top.z0 + top.z1) / 2], [r, r, r], [Math.PI / 2, 0, 0])));
      add(walkOn(M(G.cyl, glow(0x5ad1ff, { transparent: true, opacity: 0.12, depthWrite: false }), [0, yTop + 7, (top.z0 + top.z1) / 2], [1.2, 8, 1.2])));
      sign("Cầu cao nhất · Monitor", 0, yTop + 4.6, top.z1 - 0.3, "#5ad1ff");
      // the flying cars hovering over the street, lit underneath
      for (const [x, y, z, c] of [
        [xL + 4, 3.2, -6, 0xff3df2],
        [xR - 5, 4.0, -26, 0x3df2ff],
        [xL + 7, 3.6, -48, 0xffd23d],
      ]) {
        add(M(G.cap, toon(0xd9dde3), [x, y, z], [0.9, 2.4, 0.9], [Math.PI / 2, 0, 0]), B(1.6, 0.3, 2.6, x, y - 0.55, z, steel));
        add(M(G.box, glow(c), [x, y - 0.75, z], [1.4, 0.05, 2.4]));
      }
      // ── the PM's kiosk on the street, at the right ──
      {
        const ax = xR - 7.5,
          bx = xR - 0.6,
          az = GAP + 1.0,
          bz = GAP + 6.6,
          mx = (ax + bx) / 2,
          mz = (az + bz) / 2,
          door = ax + 1.2;
        for (const [a, b] of [
          [ax, door - 0.6],
          [door + 0.6, bx],
        ])
          add(B(b - a, 2.7, 0.06, (a + b) / 2, 0, az, gl), B(b - a, 0.1, 0.12, (a + b) / 2, 2.7, az, steel));
        add(B(0.06, 2.7, bz - az, ax, 0, mz, gl), B(bx - ax, 2.7, 0.06, mx, 0, bz, gl));
        add(B(1.6, 0.74, 0.8, mx + 0.6, 0, bz - 1.0, steel, 0.02));
        add(M(G.plane, neon("PM", "#7cff6b"), [mx, 3.3, az - 0.05], [2.4, 0.6, 1]));
        real("potted_plant_02", { h: 1.1 }, bx - 0.6, az + 0.6);
        const g = new THREE.Group();
        g.position.set(mx, 0, mz);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3(door - mx, 0, az + 1.0 - mz);
        WK.zones.push({ name: "Phòng PM", x0: ax, z0: az, x1: bx, z1: bz, y: 0 });
      }
      const stall = { x: xL + 5.0, w: 9, d: 5.6 };
      return {
        lobbyX: -4,
        stationX: -st.SW / 2,
        stationY: yTop,
        stationZ: (top.z0 + top.z1) / 2,
        room: () => null,
        yardX: stall.x,
        yardZ: GAP + 1.0 + stall.d / 2,
        yardW: stall.w,
        yardD: stall.d,
        yardName: "Quán mì đêm",
        open: true,
        street: false,
        dir: [0.02, 0.62, 1], // straight down the canyon: the towers either side never hide the bridges
        pmFace: Math.PI,
        stationFloor: (w, d) => realMat("raised", w, d),
        decks,
        stairs,
        // only the street is walked at its level: the towers' feet stand either side of it
        blocked: () => [
          { x0: -500, z0: -500, x1: xW, z1: 500 },
          { x0: xR, z0: -500, x1: 500, z1: 500 },
          { x0: -500, z0: -500, x1: 500, z1: zEnd },
          { x0: -500, z0: zFront, x1: 500, z1: 500 },
        ],
        rooms() {
          let look = 0;
          for (const b of bridges) {
            const name = b.p.proj.name,
              hx = "#" + new THREE.Color(b.hue).lerp(new THREE.Color(0xffffff), 0.25).getHexString(),
              za = b.z0 + 1.5;
            // each half's worktrees outwards from the middle walkway; seated in their own order
            for (const s of [-1, 1]) {
              let x = s * (GAPC / 2);
              for (const g of b.wts.filter((gg) => gg.side === s)) ((g.xa = s < 0 ? x - g.w + 0.3 + SLOT / 2 : x + 0.3 + SLOT / 2), (x += s * (g.w + WG)));
            }
            for (const g of b.wts) {
              const { wt, xa } = g,
                n = Math.max(1, wt.agents.length),
                C2 = new THREE.Group();
              C2.position.set(xa, b.y, za); // facing the street's mouth
              add(C2);
              C2.userData.wt = wt.name;
              anchors.set(wt.name, C2);
              wt.agents.forEach((a) => ((a.branch = wt.branch), (a.room = name)));
              wt.agents.forEach((a, k) => {
                a.helperAt = (q) => (q === 0 ? [1.6, 0] : [((q - 1) % 3) * 1.1 - 1.1, 1.5 + 1.15 * Math.floor((q - 1) / 3)]);
                addAgent(T, a, C2, k * SLOT, 0, false, look + k * 5);
              });
              look += 4;
              sign(`${wt.name}  ·  ${wt.branch}`, xa + ((n - 1) * SLOT) / 2, b.y + 3.0, za - 0.9);
              wt.ports.forEach(([port, cmd], pi) => {
                const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                l.position.set(xa - 1.2, b.y + 1.6 - pi * 0.5, za);
                kit.world.add(l);
              });
            }
            // the bridge's name in neon under its deck, facing the street
            add(M(G.plane, neon(name, hx), [0, b.y - 1.6, b.z1 + 0.05], [7, 1.75, 1]));
            const cat = kitProp(T, "pet");
            cat.position.set(xL + 1.2, b.y, b.z1 - 1.0);
            add(cat);
            roomName(name, xR - 3, b.y + 3.8, (b.z0 + b.z1) / 2, hx);
            kit.roomCenters.push({ name, pos: new THREE.Vector3(0, b.y + 0.6, b.z1 - 1.0), zoom: Math.min(1.5, 26 / CW) });
            WK.zones.push({ name, x0: xW, z0: b.z0, x1: xR, z1: b.z1, y: b.y });
            spots.set(name, {
              coffee: new THREE.Vector3(xL + 1.6, b.y, b.z1 - 1.6),
              cat: new THREE.Vector3(xL + 1.8, b.y, b.z1 - 1.0),
              catObj: cat,
              sofa: [new THREE.Vector3(-0.6, b.y, b.z1 - 1.2), new THREE.Vector3(0.6, b.y, b.z1 - 1.2)],
            });
          }
          WK.zones.push({ name: "Lối đi", x0: xW, z0: -0.4, x1: xR, z1: GAP, y: 0 });
        },
        // the noodle stall: a counter under an awning, stools, steam; background sessions eat here
        yard(T2, R, LWd, LDp) {
          R.add(B(4.4, 1.0, 0.8, 0, 0, -LDp / 2 + 0.8, toon(0x8a5f3c)), B(4.6, 0.06, 1.0, 0, 1.0, -LDp / 2 + 0.8, toon(0xc8442f)));
          R.add(B(5.0, 0.1, 2.0, 0, 2.6, -LDp / 2 + 0.9, toon(0xc8442f)));
          R.add(M(G.plane, neon("MÌ ĐÊM", "#ff3df2"), [0, 2.95, -LDp / 2 + 1.9], [3.2, 0.8, 1]));
          for (let k = 0; k < 3; k++)
            R.add(M(G.sph, glow(0xffffff, { transparent: true, opacity: 0.25, depthWrite: false }), [-1 + k, 1.6 + k * 0.2, -LDp / 2 + 0.7], [0.3, 0.4, 0.3]));
          for (let k = 0; k < 5; k++) R.add(M(G.cyl, toon(k % 2 ? 0x3df2ff : 0xff3df2), [-2 + k, 0.3, -LDp / 2 + 1.8], [0.2, 0.6, 0.2]));
          const l = label("Quán mì · chạy nền", {
            kind: "sign",
            size: 0.3,
            color: T2.ui["--text"],
            plate: T2.ui["--card"] + "ee",
            edge: T2.ui["--gold"] + "88",
          });
          l.position.set(0, 3.6, 0);
          R.add(l);
          kit.yard.forEach((a) => (a.room = "yard"));
          kit.yard.forEach((a, i) => addAgent(T2, a, R, -2.4 + (i % 4) * 1.6, 0.6 + Math.floor(i / 4) * 1.2, true, 40 + i));
        },
        // the neon gate down the street: the lobby; the courier waits under it
        lobby(T2) {
          const gz = GAP + 6.4;
          for (const s of [-1, 1]) add(B(0.5, 6, 0.5, s * 4, 0, gz, steel), B(0.12, 6, 0.12, s * 4 + s * 0.3, 0, gz + 0.3, glow(0xff3df2)));
          add(B(8.5, 0.8, 0.5, 0, 6, gz, steel), M(G.plane, neon("ikeTerm", "#3df2ff"), [0, 6.4, gz + 0.3], [7.6, 1.6, 1]));
          roomName("Cổng neon · sảnh", 0, 8.2, gz);
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(0, 0.6, GAP / 2 + 0.6), zoom: 1.4 });
          WK.zones.push({ name: "Sảnh", x0: -4.5, z0: -0.4, x1: 4.5, z1: zFront, y: 0 });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, 2.2, GAP / 2 + 0.6);
        },
      };
    },
  };
};
