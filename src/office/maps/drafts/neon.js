// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";

// Draft J (docs/ui-sandbox/2026-11-17-office-layouts.html, "Mạng neon"), redrawn in 3D, with live data: no building at
// all, a graph of floating hexagonal tiles over a dark grid. The core in the middle, under rings of hologram, is the
// Monitor room; a bus of light runs through it, and off it each project is a chain of tiles in its colour, a tile per
// worktree with its agents at desks and subagents in front, joined by bridges of light. The teleport gate at the bus's
// left end is the lobby, the PM's tile beside it; small tiles at the right end are where background sessions idle.
export default (kit) => {
  const { G, M, WK, addAgent, anchors, envModel, glow, hemi, keep, kitProp, label, makeCourier, realMat, scene, spots, tex, toon } = kit;
  return {
    name: "Mạng neon",
    env: [],
    layout({ T, plans, st, GAP }) {
      const Y = 1.2,
        SLOT = 3.2,
        CW = 2.6, // the bus's width
        BRG = 3.0, // a bridge between two tiles
        BW = 2.0,
        LANE = 2.2, // the lane down a tile's middle, from point to point
        S3 = Math.sqrt(3),
        HUE = [0xff3df2, 0x3df2ff, 0xffd23d, 0x7cff6b, 0xff6b3d, 0x9d6bff];
      const RC = Math.max((st.SW + 1.5) / S3, st.SD + 1.5); // the core's radius: its middle band holds the Monitor room
      const chains = plans.map((p, i) => {
        const wts = p.proj.worktrees,
          r = Math.max(4.8, (Math.max(1, ...wts.map((wt) => wt.agents.length)) * SLOT + LANE + 2.4) / S3); // a tile's radius
        return { p, i, hue: HUE[i % HUE.length], wts, r, side: i % 4 < 2 ? -1 : 1, zs: i % 2 ? 1 : -1 };
      });
      // the chains off the bus, outwards on its left and right, behind it and in front by turns
      let xL = -(RC * S3) / 2,
        xR = (RC * S3) / 2;
      for (const side of [-1, 1]) {
        const at = { [-1]: (RC * S3) / 2 + 3, [1]: (RC * S3) / 2 + 3 };
        for (const c of chains.filter((cc) => cc.side === side)) {
          c.cx = side * (at[c.zs] + (c.r * S3) / 2);
          at[c.zs] += c.r * S3 + 3;
          // its tiles one behind another away from the bus, points towards it (a hexagon's points lie along z)
          c.tiles = c.wts.map((wt, j) => ({ wt, cz: c.zs * (CW / 2 + BRG + c.r + j * (2 * c.r + BRG)) }));
          if (side < 0) xL = Math.min(xL, c.cx - (c.r * S3) / 2 - 3);
          else xR = Math.max(xR, c.cx + (c.r * S3) / 2 + 3);
        }
      }
      const GATE = { r: 6, cx: xL - (6 * S3) / 2 - BRG },
        IDLE = { r: 5.4, cx: xR + (5.4 * S3) / 2 + BRG };
      // ── helpers ──
      const add = (...m) => kit.world.add(...m);
      const mt = (c) => (typeof c === "number" ? toon(c) : c);
      const B = (w, h, d, x, y, z, c, ink = 0) => M(G.box, mt(c), [x, y + h / 2, z], [w, h, d], [0, 0, 0], ink);
      const walkOn = (m) => ((m.userData.walk = true), m);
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
      const hexG = keep("neonHex", () => new THREE.CylinderGeometry(1, 1, 1, 6)),
        coneG = keep("neonCone", () => new THREE.ConeGeometry(1, 1, 6)),
        decks = [];
      // a tile: a dark hexagonal slab lit at its rim, a cone under it; its middle band and its points are walked
      const tile = (x, z, r, c) => {
        add(walkOn(M(hexG, toon(0x1a1e2e), [x, Y - 0.3, z], [r, 0.6, r])));
        add(walkOn(M(hexG, toon(new THREE.Color(c).lerp(new THREE.Color(0x1a1e2e), 0.75).getHex()), [x, Y + 0.01, z], [r - 0.4, 0.02, r - 0.4])));
        add(walkOn(M(hexG, glow(c), [x, Y - 0.2, z], [r + 0.12, 0.08, r + 0.12])));
        add(walkOn(M(coneG, toon(0x10131f), [x, Y - 0.6 - r * 0.5, z], [r * 0.94, r, r * 0.94], [Math.PI, 0, 0])));
        // the band across its middle, and the narrower bands towards its two points (pointy ends along z)
        for (const [w, d] of [
          [(r * S3) / 1, r],
          [(r * S3) / 2, r * 1.5],
        ])
          decks.push({ x0: x - w / 2, z0: z - d / 2, x1: x + w / 2, z1: z + d / 2, y: Y });
      };
      const bridge = (x0, x1, z0, z1, c) => {
        add(walkOn(B(x1 - x0, 0.12, z1 - z0, (x0 + x1) / 2, Y - 0.12, (z0 + z1) / 2, glow(c, { transparent: true, opacity: 0.75 }))));
        decks.push({ x0, z0, x1, z1, y: Y });
      };
      // ── the void: a dark grid far below, stars of data; scenery ──
      scene.background = new THREE.Color(0x05060c);
      scene.fog = new THREE.Fog(0x05060c, 80, 220);
      hemi.color.setHex(0x9fb0ff);
      hemi.groundColor.setHex(0x0a0a14);
      {
        const bd = new THREE.Group();
        bd.add(
          M(
            G.box,
            new THREE.MeshBasicMaterial({
              map: tex(
                128,
                128,
                (g) => {
                  g.fillStyle = "#070912";
                  g.fillRect(0, 0, 128, 128);
                  g.strokeStyle = "#141838";
                  for (let i = 0; i <= 128; i += 32) {
                    g.beginPath();
                    g.moveTo(i, 0);
                    g.lineTo(i, 128);
                    g.moveTo(0, i);
                    g.lineTo(128, i);
                    g.stroke();
                  }
                },
                [24, 24],
              ),
            }),
            [0, -16, 0],
            [600, 0.1, 600],
          ),
        );
        kit.world.userData.backdrop = bd;
        add(bd);
      }
      // ── the core: the Monitor room, the hologram's rings over it ──
      tile(0, 0, RC, 0x5ad1ff);
      for (const [r, y, rx] of [
        [3.2, Y + 7, 0.3],
        [2.4, Y + 8, -0.4],
        [1.6, Y + 9, 0.8],
      ])
        add(
          walkOn(
            M(
              keep("neonRing", () => new THREE.TorusGeometry(1, 0.03, 6, 64)),
              glow(0x5ad1ff),
              [0, y, -RC / 3],
              [r, r, r],
              [Math.PI / 2 + rx, 0, 0],
            ),
          ),
        );
      add(walkOn(M(G.cyl, glow(0x5ad1ff, { transparent: true, opacity: 0.12, depthWrite: false }), [0, Y + 5, -RC / 3], [0.5, 8, 0.5])));
      sign("Lõi · Monitor", 0, Y + 4.4, RC / 2, "#5ad1ff");
      // ── the bus of light, the chains off it ──
      bridge(GATE.cx + (GATE.r * S3) / 2, -(RC * S3) / 2, -CW / 2, CW / 2, 0x9fb4ff);
      bridge((RC * S3) / 2, IDLE.cx - (IDLE.r * S3) / 2, -CW / 2, CW / 2, 0x9fb4ff);
      for (const c of chains) {
        c.tiles.forEach((t, j) => {
          tile(c.cx, t.cz, c.r, c.hue);
          // the bridge to the bus or to the tile before: from one tile's point to the next one's
          const near = c.zs > 0 ? t.cz - (c.r * 1.5) / 2 : t.cz + (c.r * 1.5) / 2,
            from = j === 0 ? c.zs * (CW / 2) : c.zs > 0 ? c.tiles[j - 1].cz + (c.r * 1.5) / 2 : c.tiles[j - 1].cz - (c.r * 1.5) / 2;
          bridge(c.cx - BW / 2, c.cx + BW / 2, Math.min(near, from), Math.max(near, from), c.hue);
        });
      }
      // ── the teleport gate at the left end (the lobby), the PM's tile in front of it ──
      tile(GATE.cx, 0, GATE.r, 0xff3df2);
      add(walkOn(M(G.tor, glow(0xff3df2), [GATE.cx - GATE.r * 0.5, Y + 2.6, 0], [2.2, 2.2, 2.2])));
      add(
        walkOn(
          M(
            G.cyl,
            glow(0xff3df2, { transparent: true, opacity: 0.15, depthWrite: false }),
            [GATE.cx - GATE.r * 0.5, Y + 2.6, 0],
            [2.0, 0.1, 2.0],
            [0, 0, Math.PI / 2],
          ),
        ),
      );
      const PMT = { r: 4.8, cx: GATE.cx, cz: GATE.r * 0.75 + BRG + 4.8 * 0.75 };
      tile(PMT.cx, PMT.cz, PMT.r, 0x7cff6b);
      bridge(GATE.cx - BW / 2, GATE.cx + BW / 2, GATE.r * 0.75, PMT.cz - PMT.r * 0.75, 0x7cff6b);
      {
        const mx = PMT.cx,
          mz = PMT.cz;
        add(B(1.5, 0.74, 0.8, mx, Y, mz + 0.6, toon(0x2a2e3a), 0.02));
        sign("Phòng PM", mx, Y + 3.0, mz - PMT.r * 0.5);
        const g = new THREE.Group();
        g.position.set(mx, Y, mz);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3(0, 0, -1.6);
        WK.zones.push({ name: "Phòng PM", x0: mx - (PMT.r * S3) / 2, z0: mz - PMT.r * 0.75, x1: mx + (PMT.r * S3) / 2, z1: mz + PMT.r * 0.75 });
      }
      tile(IDLE.cx, 0, IDLE.r, 0x9d6bff);
      return {
        lobbyX: GATE.cx,
        stationX: -st.SW / 2,
        stationY: Y,
        stationZ: 0,
        room: () => null,
        yardX: IDLE.cx,
        yardY: Y,
        yardZ: 0,
        yardW: IDLE.r * S3 - 1,
        yardD: IDLE.r - 0.6,
        yardName: "Ô rìa",
        open: true,
        street: false,
        dir: [0.55, 0.85, 1],
        pmFace: Math.PI,
        stationFloor: (w, d) => toon(0x1a1e2e),
        decks,
        // the void: only the tiles and the bridges are walked
        blocked: () => [{ x0: -500, z0: -500, x1: 500, z1: 500 }],
        rooms() {
          let look = 0;
          for (const c of chains) {
            const name = c.p.proj.name,
              hx = "#" + new THREE.Color(c.hue).lerp(new THREE.Color(0xffffff), 0.3).getHexString();
            c.tiles.forEach((t) => {
              const { wt } = t,
                n = Math.max(1, wt.agents.length),
                za = t.cz - c.r * 0.5 + 0.3, // across the tile's back, facing the front
                C2 = new THREE.Group();
              // the desks either side of the lane down the middle, so a bridge's end is never blocked
              const half = Math.ceil(n / 2),
                xs = wt.agents.map((_, k) => k * SLOT + (k >= half ? LANE : 0)),
                span = (Math.max(1, n) - 1) * SLOT + (n > half ? LANE : 0);
              C2.position.set(c.cx - span / 2 - (n === 1 ? LANE / 2 + SLOT / 2 : 0), Y, za);
              add(C2);
              C2.userData.wt = wt.name;
              anchors.set(wt.name, C2);
              wt.agents.forEach((a) => ((a.branch = wt.branch), (a.room = name)));
              wt.agents.forEach((a, k) => {
                a.helperAt = (q) => (q === 0 ? [1.6, 0] : [((q - 1) % 3) * 1.1 - 1.1, 1.4 + 1.1 * Math.floor((q - 1) / 3)]);
                addAgent(T, a, C2, xs[k], 0, false, look + k * 5);
              });
              look += 4;
              sign(`${wt.name}  ·  ${wt.branch}`, c.cx, Y + 2.8, za - 0.7);
              wt.ports.forEach(([port, cmd], pi) => {
                const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                l.position.set(c.cx - (c.r * S3) / 2 + 0.6, Y + 1.6 - pi * 0.5, za);
                kit.world.add(l);
              });
            });
            const t0 = c.tiles[0],
              cat = kitProp(T, "pet");
            cat.position.set(c.cx + (c.r * S3) / 2 - 1.0, Y, t0.cz);
            add(cat);
            const zs = c.tiles.map((t) => t.cz);
            roomName(name, c.cx, Y + 4.6, (Math.min(...zs) + Math.max(...zs)) / 2, hx);
            kit.roomCenters.push({ name, pos: new THREE.Vector3(c.cx, Y + 0.6, t0.cz + c.r * 0.55), zoom: Math.min(1.5, 24 / (c.r * 2 * c.tiles.length)) });
            WK.zones.push({ name, x0: c.cx - (c.r * S3) / 2, z0: Math.min(...zs) - c.r, x1: c.cx + (c.r * S3) / 2, z1: Math.max(...zs) + c.r });
            spots.set(name, {
              coffee: new THREE.Vector3(c.cx + (c.r * S3) / 2 - 1.2, Y, t0.cz + 0.8),
              cat: new THREE.Vector3(c.cx + (c.r * S3) / 2 - 1.6, Y, t0.cz),
              catObj: cat,
              sofa: [new THREE.Vector3(c.cx - 0.6, Y, t0.cz + c.r * 0.55), new THREE.Vector3(c.cx + 0.6, Y, t0.cz + c.r * 0.55)],
            });
          }
          WK.zones.push({ name: "Lối đi", x0: GATE.cx, z0: -CW / 2, x1: IDLE.cx, z1: CW / 2 });
        },
        // the small edge tiles: background sessions idle on them, in the dim
        yard(T2, R, LWd, LDp) {
          const l = label("Ô rìa · chạy nền", { kind: "sign", size: 0.3, color: T2.ui["--text"], plate: T2.ui["--card"] + "ee", edge: T2.ui["--gold"] + "88" });
          l.position.set(0, 3.0, 0);
          R.add(l);
          kit.yard.forEach((a) => (a.room = "yard"));
          kit.yard.forEach((a, i) => addAgent(T2, a, R, -2.4 + (i % 4) * 1.6, -0.6 + Math.floor(i / 4) * 1.2, true, 40 + i));
        },
        // the teleport gate: the lobby; the courier waits by the ring
        lobby(T2) {
          roomName("Cổng dịch chuyển · sảnh", GATE.cx, Y + 6.0, 0);
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(GATE.cx + 1.5, Y + 0.6, -0.4), zoom: 1.4 });
          WK.zones.push({ name: "Sảnh", x0: GATE.cx - (GATE.r * S3) / 2, z0: -GATE.r * 0.75, x1: GATE.cx + (GATE.r * S3) / 2, z1: GATE.r * 0.75 });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, GATE.cx + 2.0, 1.4);
        },
      };
    },
  };
};
