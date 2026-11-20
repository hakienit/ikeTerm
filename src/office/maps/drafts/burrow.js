// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";
import { switchback } from "./stairs.js";

// Draft M (docs/ui-sandbox/2026-11-17-office-layouts.html, "Tổ kiến dưới đất"), redrawn in 3D, with live data: an
// ant's nest seen in a cut through the ground. On the meadow at the top, the burrow's mouth (the lobby) and the PM's
// hut; below it the first cave is the Monitor room; deeper, each project has a storey of caves, a cave per worktree
// joined by low tunnels, its agents at desks under lanterns, subagents in front; at the bottom the store cave lit by
// glowing mushrooms is where background sessions rest. A stair winds down a shaft at the left from storey to storey.
export default (kit) => {
  const { G, M, WK, addAgent, anchors, envModel, glow, hemi, keep, kitProp, label, makeCourier, realMat, scene, spots, tex, toon } = kit;
  return {
    name: "Tổ kiến dưới đất",
    env: ["wooden_lantern_01", "wooden_crate_01", "Barrel_01", "rock_moss_set_01", "fern_02"],
    layout({ T, plans, st, GAP }) {
      const FH = 5.0, // between two storeys
        CAVE = 3.6, // a cave's height
        SLOT = 3.2,
        TUN = 2.6, // a tunnel between two caves
        CORE = 9,
        N = plans.length,
        HUE = [0xf2c14e, 0x7cf0b9, 0xff8fb0, 0x5ad1ff, 0xb48aff, 0xff9a6b];
      const floors = plans.map((p, i) => {
        const wts = p.proj.worktrees.map((wt) => ({ wt, w: Math.max(1, wt.agents.length) * SLOT + 1.6 }));
        return { p, i, y: -(i + 2) * FH, hue: HUE[i % HUE.length], wts, need: wts.reduce((a, g) => a + g.w + TUN, -TUN) + 2 };
      });
      const yM = -FH, // the Monitor's cave
        yS = -(N + 2) * FH, // the store cave at the bottom
        WO = Math.max(30, st.SW + 4, ...floors.map((f) => f.need)),
        W = CORE + WO,
        x0 = -W / 2,
        x1 = W / 2,
        xo = x0 + CORE,
        zB = -Math.max(5, st.SD - 2.4),
        zF = GAP + 3.2,
        zc = (zB + zF) / 2,
        levels = [yS, ...floors.map((f) => f.y).reverse(), yM, 0],
        xs0 = x0 + 1.2, // the stair's run, between its landings
        xs1 = x0 + CORE - 1.2;
      // ── helpers ──
      const add = (...m) => kit.world.add(...m);
      const mt = (c) => (typeof c === "number" ? toon(c) : c);
      const B = (w, h, d, x, y, z, c, ink = 0) => M(G.box, mt(c), [x, y + h / 2, z], [w, h, d], [0, 0, 0], ink);
      const walkOn = (m) => ((m.userData.walk = true), m);
      const soil = (w, h) =>
        keep(`burrowSoil${Math.round(w)}x${Math.round(h)}`, () =>
          toon(0xffffff, {
            map: tex(
              64,
              64,
              (g) => {
                g.fillStyle = "#5a3e28";
                g.fillRect(0, 0, 64, 64);
                for (let k = 0; k < 50; k++) {
                  g.fillStyle = ["#6e4d33", "#4a3220", "#8a7a6a", "#3f2a1a"][k % 4];
                  g.beginPath();
                  g.ellipse((k * 37) % 64, (k * 23 + k * k) % 64, 1 + (k % 3), 0.8 + (k % 2), k, 0, Math.PI * 2);
                  g.fill();
                }
              },
              [Math.max(1, w / 4), Math.max(1, h / 4)],
            ),
          }),
        );
      const packed = (w, d) =>
        keep(`burrowFloor${Math.round(w)}x${Math.round(d)}`, () =>
          toon(0xffffff, {
            map: tex(
              32,
              32,
              (g) => {
                g.fillStyle = "#9a7a56";
                g.fillRect(0, 0, 32, 32);
                g.fillStyle = "#8a6a48";
                for (let k = 0; k < 12; k++) g.fillRect((k * 11) % 32, (k * 7) % 32, 3, 2);
              },
              [w / 3, d / 3],
            ),
          }),
        );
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
      // ── daylight on the meadow over the nest ──
      scene.background = new THREE.Color(0xbfe3f5);
      scene.fog = new THREE.Fog(0xbfe3f5, 90, 200);
      hemi.color.setHex(0xfff4e0);
      hemi.groundColor.setHex(0x5a3e28);
      // the meadow on top, running forward past the cut
      const grass = toon(0xffffff, { map: kit.floorTex(["#4f8f3e", "#5a9a46", "grass"], [W / 4, 4]) }),
        sb = [zB + 0.1, zB + 3.55], // the shaft's opening: its two bands (the stair's flights)
        piece = (a, b, c, d, y, h, m) => add(walkOn(B(b - a, h, d - c, (a + b) / 2, y, (c + d) / 2, m)));
      // everything but the shaft: a layer at height y, h thick, of material m, round the stair's flights
      const roundShaft = (y, h, m, z1 = zF, xl = x0, xr = x1) => {
        piece(xo, xr, zB, z1, y, h, m);
        piece(xl, xo, sb[1], z1, y, h, m);
        piece(xl, xs0, zB, sb[1], y, h, m);
        piece(xs1, xo, zB, sb[1], y, h, m);
      };
      // the soil behind the caves and at both ends, the full depth of the cut
      const deep = -yS + CAVE;
      add(B(W + 8, deep, 3, 0, yS - 1.5, zB - 1.5, soil(W, deep)));
      for (const x of [x0 - 2, x1 + 2]) add(B(4, deep, zF - zB + 3, x, yS - 1.5, zc - 1.5, soil(zF - zB, deep)));
      // ── the storeys: under each, the soil down to the cave below; its floor of packed earth; lanterns ──
      const decks = [];
      for (const y of levels.slice(0, -1)) {
        roundShaft(y + CAVE, FH - CAVE, soil(W, FH - CAVE));
        roundShaft(y - 1.0, 1.0, soil(W, 1));
        add(walkOn(M(G.box, packed(WO, zF - zB), [xo + WO / 2, y + 0.01, zc], [WO, 0.02, zF - zB])));
        for (const x of [xo + 3, x1 - 3]) real("wooden_lantern_01", { h: 0.7 }, x, zB + 0.6, 0, y + CAVE - 1.2);
      }
      // roots hanging into the first cave, through the ceiling from the meadow
      for (let k = 0; k < 10; k++)
        add(M(G.cyl, toon(0x6b4a2f), [xo + 2 + k * (WO / 10), yM + CAVE - 0.4, zB + 0.8 + (k % 3)], [0.05, 0.8 + (k % 3) * 0.3, 0.05]));
      // ── the shaft at the left: the stair down from the meadow to the store cave ──
      const core = switchback(kit, add, {
        x0,
        x1: xo,
        zB,
        levels,
        lnd: 1.2,
        wall: soil(CORE, -yS),
        step: toon(0x8a6a48),
        rail: toon(0x6b4a2f),
        glass: toon(0x6b4a2f),
      });
      const { zCore, bands } = core;
      roundShaft(-0.2, 0.2, grass, zF, x0 - 4, x1 + 4); // the meadow
      piece(x0 - 4, x1 + 4, zF, zF + 12, -0.2, 0.2, grass);
      for (const y of levels.slice(0, -1)) {
        decks.push({ x0: xo, z0: zB, x1, z1: zF, y }, { x0, z0: zCore, x1: xo, z1: zF, y }, ...core.landings(y));
        if (y === yS) decks.push({ x0: xs0, z0: bands[0][0] - 0.1, x1: xs1, z1: bands[1][1] + 0.1, y }); // the bottom of the shaft
        add(walkOn(M(G.box, packed(CORE, zF - zCore), [x0 + CORE / 2, y + 0.01, (zCore + zF) / 2], [CORE, 0.02, zF - zCore])));
      }
      // the burrow's mouth on the meadow: stones along the shaft's opening
      for (let k = 0; k < 9; k++) add(M(G.sph, toon(0x8a7a6a), [xs0 + (k * (xs1 - xs0)) / 8, 0.15, sb[1] + 0.35], [0.45, 0.3, 0.35]));
      sign("Cửa hang", x0 + CORE / 2, 3.2, zCore, "#ffd9a8");
      // the cut's front edge: the grass's sod and the topsoil over the first cave
      add(B(W, 0.4, 0.3, 0, -0.4, zF, toon(0x3f7a38)));
      // ── the Monitor's cave: the first under the meadow ──
      sign("Hang đầu · Monitor", xo + st.SW / 2 + 1, yM + CAVE - 0.6, zF - 0.4, "#5ad1ff");
      // ── the PM's hut on the meadow ──
      {
        const ax = xo + 2,
          bx = ax + 7,
          az = zF + 1.0,
          bz = zF + 7.0,
          mx = (ax + bx) / 2,
          mz = (az + bz) / 2,
          door = ax + 1.2,
          wood = toon(0x8a5f3c);
        for (const [a, b] of [
          [ax, door - 0.6],
          [door + 0.6, bx],
        ])
          add(B(b - a, 1.0, 0.15, (a + b) / 2, 0, az, wood), B(b - a, 0.12, 0.18, (a + b) / 2, 2.4, az, wood));
        for (const x of [ax, bx]) add(B(0.15, 2.5, bz - az, x, 0, mz, wood));
        add(B(bx - ax, 1.0, 0.15, mx, 0, bz, wood), B(bx - ax, 0.12, 0.18, mx, 2.4, bz, wood));
        add(B(1.5, 0.74, 0.8, mx + 0.6, 0, bz - 1.0, toon(0xc79a66), 0.02));
        sign("Phòng PM", mx, 3.0, az);
        const g = new THREE.Group();
        g.position.set(mx, 0, mz);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3(door - mx, 0, az + 1.0 - mz);
        WK.zones.push({ name: "Phòng PM", x0: ax, z0: az, x1: bx, z1: bz, y: 0 });
      }
      return {
        lobbyX: x0,
        stationX: xo + 1,
        stationY: yM,
        stationZ: zB + st.SD / 2 + 0.2,
        room: () => null,
        yardX: xo + WO / 2,
        yardY: yS,
        yardZ: zc,
        yardW: WO - 4,
        yardD: zF - zB - 1,
        yardName: "Hầm nấm",
        open: true,
        street: false,
        ceiling: CAVE,
        ceilingAt: (y) => (y > -0.5 ? 40 : y + CAVE),
        dir: [0.08, 0.2, 1], // nearly level: the overview looks into the caves through the cut, as in an ant farm
        pmFace: Math.PI,
        stationFloor: (w, d) => packed(w, d),
        decks,
        stairs: core.stairs,
        holes: () => [{ x0: xs0, z0: sb[0], x1: xs1, z1: sb[1] }],
        // the meadow's edges: nobody walks off it
        blocked: () => [
          { x0: -500, z0: -500, x1: 500, z1: zB },
          { x0: -500, z0: zF + 12, x1: 500, z1: 500 },
          { x0: -500, z0: zB, x1: x0, z1: zF + 12 },
          { x0: x1, z0: zB, x1: 500, z1: zF + 12 },
        ],
        rooms() {
          let look = 0;
          for (const f of floors) {
            const { p, y, hue } = f,
              name = p.proj.name,
              hx = "#" + new THREE.Color(hue).lerp(new THREE.Color(0xffffff), 0.3).getHexString();
            let x = xo + (WO - f.need) / 2 + 1;
            f.wts.forEach((g, j) => {
              const { wt } = g,
                C2 = new THREE.Group();
              C2.position.set(x + 0.8 + SLOT / 2, y, zB + 1.4);
              add(C2);
              C2.userData.wt = wt.name;
              anchors.set(wt.name, C2);
              wt.agents.forEach((a) => ((a.branch = wt.branch), (a.room = name)));
              wt.agents.forEach((a, k) => {
                a.helperAt = (q) => (q === 0 ? [1.6, 0] : [((q - 1) % 3) * 1.1 - 1.1, 1.5 + 1.15 * Math.floor((q - 1) / 3)]);
                addAgent(T, a, C2, k * SLOT, 0, false, look + k * 5);
              });
              look += 4;
              sign(`${wt.name}  ·  ${wt.branch}`, x + g.w / 2, y + CAVE - 0.7, zB + 0.6);
              wt.ports.forEach(([port, cmd], pi) => {
                const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                l.position.set(x + 0.4, y + 1.6 - pi * 0.5, zB + 1.4);
                kit.world.add(l);
              });
              // the cave's rounded back, lit in the project's colour
              add(
                M(
                  G.sph,
                  toon(new THREE.Color(hue).lerp(new THREE.Color(0x3f2a1a), 0.8).getHex()),
                  [x + g.w / 2, y + CAVE / 2, zB + 0.05],
                  [g.w / 2, CAVE / 2, 0.4],
                ),
              );
              x += g.w;
              // the low tunnel to the next cave: pillars of soil either side of its opening
              if (j < f.wts.length - 1) {
                for (const s of [0, 1]) add(B(0.5, CAVE, 1.2, x + 0.25 + s * (TUN - 0.5), y, zB + 0.6, soil(1, CAVE)));
                add(B(TUN, CAVE - 2.4, zF - zB, x + TUN / 2, y + 2.4, zc, soil(TUN, 1)));
                x += TUN;
              }
            });
            real("wooden_crate_01", { h: 0.8 }, x1 - 1.4, zF - 1.2, 0.4, y);
            const cat = kitProp(T, "pet");
            cat.position.set(x1 - 2.6, y, zF - 1.0);
            add(cat);
            roomName(`${name}`, x1 + 3, y + 2.0, zc, hx);
            kit.roomCenters.push({ name, pos: new THREE.Vector3(xo + WO / 2, y + 0.6, zF - 1.0), zoom: Math.min(1.5, 30 / WO) });
            WK.zones.push({ name, x0: xo, z0: zB, x1, z1: zF, y });
            spots.set(name, {
              coffee: new THREE.Vector3(x1 - 2.0, y, zF - 1.8),
              cat: new THREE.Vector3(x1 - 3.2, y, zF - 1.0),
              catObj: cat,
              sofa: [new THREE.Vector3(xo + WO / 2 - 0.6, y, zF - 1.2), new THREE.Vector3(xo + WO / 2 + 0.6, y, zF - 1.2)],
            });
          }
          WK.zones.push({ name: "Giếng thang", x0, z0: zB, x1: xo, z1: zF });
          WK.zones.push({ name: "Lối đi", x0: xo, z0: zF, x1, z1: zF + 1.0, y: 0 });
        },
        // the store cave at the bottom: sacks and jars, glowing mushrooms; background sessions rest here
        yard(T2, R, LWd, LDp) {
          for (let k = 0; k < 14; k++) {
            const x = -LWd / 2 + 0.8 + ((k * 3.1) % (LWd - 1.6)),
              z = -LDp / 2 + 0.5 + (k % 2) * 0.4,
              h = 0.4 + (k % 3) * 0.25;
            R.add(
              M(G.cyl, toon(0xf4efe2), [x, h / 2, z], [0.08, h, 0.08]),
              M(G.sph, glow([0x7cf0b9, 0x5ad1ff, 0xb48aff][k % 3]), [x, h + 0.1, z], [0.35, 0.18, 0.35]),
            );
          }
          for (let k = 0; k < 4; k++) R.add(M(G.sph, toon(0xc9b38a), [LWd / 2 - 1.2 - k * 1.1, 0.45, -LDp / 2 + 0.7], [0.5, 0.45, 0.45]));
          const l = label("Hầm nấm · chạy nền", {
            kind: "sign",
            size: 0.3,
            color: T2.ui["--text"],
            plate: T2.ui["--card"] + "ee",
            edge: T2.ui["--gold"] + "88",
          });
          l.position.set(0, 3.0, 0);
          R.add(l);
          kit.yard.forEach((a) => (a.room = "yard"));
          kit.yard.forEach((a, i) => addAgent(T2, a, R, -3.6 + (i % 4) * 2.2, 0.4 + Math.floor(i / 4) * 1.2, true, 40 + i));
        },
        // the meadow by the burrow's mouth: the lobby; the courier waits there
        lobby(T2) {
          roomName("Cửa hang · sảnh", x0 + CORE / 2, 4.6, zF + 2);
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(x0 + CORE / 2, 0.6, zF + 2.4), zoom: 1.4 });
          WK.zones.push({ name: "Sảnh", x0, z0: zB, x1: xo + 1.5, z1: zF + 12, y: 0 });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, x0 + CORE / 2 + 2, zF + 2.0);
        },
      };
    },
  };
};
