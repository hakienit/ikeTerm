// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";

// Draft R (docs/ui-sandbox/2026-11-17-office-layouts.html, "Kim tự tháp bậc"), with live data: a stepped pyramid with
// hanging gardens at sunset. Each project has a tier, the widest at the bottom; the great stair up the middle of the
// front splits a tier in two, its worktrees to the left and the right of it, agents at desks on the terrace facing the
// plaza, their subagents in front of them by the planters along the edge. The temple on the top is the Monitor room;
// the plaza at the foot is the lobby, a pavilion on it the PM's room, and the oasis on the left where background
// sessions rest. The pyramid grows a tier per project.
export default (kit) => {
  const { G, M, WK, addAgent, anchors, envModel, glow, hemi, keep, kitProp, label, makeCourier, realMat, scene, spots, tex, toon } = kit;
  return {
    name: "Kim tự tháp bậc",
    env: ["potted_plant_01", "fern_02", "planter_box_03", "rock_moss_set_01", "wooden_crate_02"],
    layout({ T, plans, st, GAP }) {
      const SLOT = 3.2,
        TH = 2.6, // a tier's height
        PER = 1.6,
        RUN = TH * PER,
        SH = 2.0, // half the stair's width with its walls
        TDp = 7.6, // a terrace's depth
        EDGE = 1.2,
        HUE = [0xe5a33a, 0x2bb7a3, 0xe5669a, 0x7c7cf5, 0x8fb83a, 0x4f8cff];
      const tiers = plans
        .map((p, i) => {
          const wts = p.proj.worktrees.map((wt, j) => ({ wt, j, side: j % 2 ? 1 : -1, w: Math.max(1, wt.agents.length) * SLOT + 1.0 }));
          const half = (s) => wts.filter((g) => g.side === s).reduce((a, g, _k, l) => a + g.w + 0.8, -0.8);
          return { p, i, hue: HUE[i % HUE.length], wts, need: 2 * (Math.max(4, half(-1), half(1)) + EDGE + SH) };
        })
        .sort((a, b) => b.need - a.need); // the widest at the bottom
      const N = tiers.length,
        top = { w: Math.max(st.SW + 3, 12), d: st.SD + 2.4 };
      // from the top down, each tier at least a step wider on each side than the one above it
      let wAbove = top.w;
      for (let k = N - 1; k >= 0; k--) wAbove = tiers[k].w = Math.max(tiers[k].need, wAbove + 4);
      const zF0 = -RUN - 0.4; // the bottom tier's face: the stair's foot is just behind the walkway
      tiers.forEach((t, k) => Object.assign(t, { y: TH * (k + 1), z1: zF0 - k * TDp, z0: zF0 - (k + 1) * TDp }));
      const yT = TH * (N + 1),
        zT1 = zF0 - N * TDp, // the temple terrace's front
        zT0 = zT1 - top.d,
        zC = (zT0 + zT1) / 2,
        W0 = tiers[0]?.w ?? top.w + 4,
        PX = W0 / 2 + 16, // the plaza's half width
        zFront = GAP + 12;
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
      const real = (id, fit, x, z, ry = 0, y = 0) => {
        const m = envModel(id, fit);
        if (!m) return false;
        m.position.set(x, y, z);
        m.rotation.y = ry;
        add(m);
        return true;
      };
      // sandstone in coursed blocks, warm in the low sun
      const stone = (w, h) =>
        keep(`pyrStone${Math.round(w)}x${Math.round(h)}`, () =>
          toon(0xffffff, {
            map: tex(
              64,
              64,
              (g) => {
                g.fillStyle = "#d9b98a";
                g.fillRect(0, 0, 64, 64);
                g.fillStyle = "#b8956a";
                for (let y = 0; y < 64; y += 16) {
                  g.fillRect(0, y, 64, 1.5);
                  for (let x = (y / 16) % 2 ? 0 : 16; x < 64; x += 32) g.fillRect(x, y, 1.5, 16);
                }
                for (let k = 0; k < 30; k++) {
                  g.fillStyle = k % 2 ? "#e3c79c" : "#c9a679";
                  g.fillRect((k * 29) % 64, (k * 13) % 64, 3, 2);
                }
              },
              [Math.max(1, w / 3), Math.max(1, h / 3)],
            ),
          }),
        );
      const leafM = [0x3f8a48, 0x4f9a52, 0x2f6f3a].map((h) => toon(h));
      const palm = (x, z, y = 0, k = 1) => {
        const tr = M(G.cyl, toon(0x8a6a44), [x, y + 2.2 * k, z], [0.16 * k, 4.4 * k, 0.16 * k]);
        tr.rotation.z = 0.08;
        add(tr);
        for (let f = 0; f < 7; f++)
          add(M(G.sph, leafM[f % 3], [x + Math.cos(f) * 1.1 * k, y + 4.4 * k, z + Math.sin(f) * 1.1 * k], [1.4 * k, 0.18 * k, 0.45 * k], [0, -f, 0.35]));
      };
      // ── sunset over the desert ──
      scene.background = new THREE.Color(0xc35f7c);
      scene.fog = new THREE.Fog(0xe8a27a, 110, 240);
      hemi.color.setHex(0xffe6cc);
      hemi.groundColor.setHex(0x8a6a4a);
      // the plaza at the foot: paving, a strip down its middle to the stair, braziers, obelisks
      add(walkOn(M(G.box, stone(2 * PX, zFront - zF0 + 2), [0, -0.05, (zF0 + zFront) / 2], [2 * PX, 0.1, zFront - zF0 + 2])));
      add(M(G.box, toon(0xb8956a), [0, 0.006, (zF0 + zFront) / 2 + 2], [5, 0.02, zFront - zF0 - 2])); // the processional way to the stair
      for (const s of [-1, 1]) {
        add(
          B(1.2, 0.5, 1.2, s * 7, 0, GAP + 6, stone(1, 1)),
          B(0.8, 7, 0.8, s * 7, 0.5, GAP + 6, stone(1, 7)),
          M(G.cone, toon(0xe5c07a), [s * 7, 8.0, GAP + 6], [0.6, 1.0, 0.6]),
        );
        add(
          M(G.cyl, toon(0x4a3a2a), [s * 3.2, 0.5, zF0 + RUN + 1.0], [0.35, 1.0, 0.35]),
          M(G.cone, glow(0xff9a3a), [s * 3.2, 1.3, zF0 + RUN + 1.0], [0.3, 0.6, 0.3]),
        );
      }
      // ── the tiers: a block of stone each, the terrace's floor, the hanging gardens along its edge ──
      const decks = [],
        stairs = [];
      const tierBlock = (w, y, zf, d) => {
        const zb = zC - (zf - zC); // as deep behind the temple as in front of it
        add(walkOn(B(w, y, zf - zb, 0, 0, (zf + zb) / 2, stone(zf - zb, y))));
      };
      tiers.forEach((t) => {
        tierBlock(t.w, t.y, t.z1, TDp);
        decks.push({ x0: -t.w / 2, z0: t.z0, x1: t.w / 2, z1: t.z1, y: t.y });
        add(walkOn(M(G.box, stone(t.w, TDp), [0, t.y + 0.01, (t.z0 + t.z1) / 2], [t.w - 0.4, 0.02, TDp])));
      });
      tierBlock(top.w, yT, zT1, top.d);
      decks.push({ x0: -top.w / 2, z0: zT0, x1: top.w / 2, z1: zT1, y: yT });
      // the hanging gardens: planters along each terrace's front edge, vines down the face, a palm at each corner
      [...tiers.map((t, k) => ({ w: t.w, y: t.y, zf: t.z1, k })), { w: top.w, y: yT, zf: zT1, k: N }].forEach(({ w, y, zf, k }) => {
        for (let x = -w / 2 + 0.9; x < w / 2 - 0.6; x += 2.2) {
          if (Math.abs(x) < SH + 0.6) continue;
          add(B(1.6, 0.5, 0.6, x, y, zf - 0.35, stone(1, 1)), M(G.sph, leafM[(k + Math.round(x)) & 1], [x, y + 0.6, zf - 0.35], [0.9, 0.35, 0.4]));
          for (let v = 0; v < 3; v++)
            add(B(0.12, TH * (0.4 + ((v + k) % 3) * 0.15), 0.06, x - 0.5 + v * 0.5, y - TH * (0.4 + ((v + k) % 3) * 0.15), zf + 0.03, leafM[(v + k) % 3]));
          if (((x + 20) | 0) % 7 === 0) add(M(G.sph, glow([0xff8fb0, 0xffd86b, 0xffffff][k % 3]), [x + 0.4, y + 0.75, zf - 0.2], [0.12, 0.12, 0.12]));
        }
        for (const s of [-1, 1]) palm(s * (w / 2 - 0.9), zf - 1.0, y, 0.75);
      });
      // ── the great stair up the middle: a flight from the plaza and from each terrace to the one above ──
      const flight = (ylo, yhi, zFoot) => {
        const n = Math.round((yhi - ylo) / 0.2),
          run = (zFoot - (zFoot - RUN)) / n;
        for (let s = 0; s < n; s++)
          add(walkOn(B(2 * SH - 0.6, (yhi - ylo) / n, run + 0.02, 0, ylo + s * ((yhi - ylo) / n), zFoot - (s + 0.5) * run, stone(1, 1))));
        add(walkOn(B(2 * SH - 0.6, Math.max(0.05, ylo), RUN, 0, 0, zFoot - RUN / 2, stone(RUN, ylo))));
        for (const s of [-1, 1]) {
          const len = Math.hypot(RUN, yhi - ylo),
            wall = M(G.box, stone(len, 1), [s * (SH - 0.15), (ylo + yhi) / 2 + 0.3, zFoot - RUN / 2], [0.3, 0.6, len]);
          wall.rotation.x = Math.atan2(yhi - ylo, RUN);
          wall.userData.walk = true;
          add(wall);
        }
        stairs.push({ x0: -SH + 0.3, z0: zFoot - RUN, x1: SH - 0.3, z1: zFoot, y0: yhi, y1: ylo, alongZ: true });
      };
      flight(0, tiers[0]?.y ?? yT, zF0 + RUN);
      tiers.forEach((t, k) => flight(t.y, tiers[k + 1]?.y ?? yT, t.z0 + RUN));
      // ── the temple on the top: columns round it, the lintels over them, open to the sky ──
      {
        const cols = [];
        for (let x = -top.w / 2 + 0.6; x <= top.w / 2 - 0.5; x += (top.w - 1.2) / Math.max(1, Math.round((top.w - 1.2) / 3))) {
          cols.push([x, zT0 + 0.5]);
          if (Math.abs(x) > SH + 0.4) cols.push([x, zT1 - 0.5]);
        }
        for (const [x, z] of cols) add(M(G.cyl, toon(0xe8d4b0), [x, yT + 2.2, z], [0.3, 4.4, 0.3]), B(0.8, 0.3, 0.8, x, yT + 4.4, z, stone(1, 1)));
        for (const z of [zT0 + 0.5, zT1 - 0.5]) add(B(top.w - 0.6, 0.5, 0.7, 0, yT + 4.7, z, stone(top.w, 1)));
        add(M(G.cone, glow(0xffd86b), [0, yT + 6.0, zC], [0.5, 1.0, 0.5]));
        sign("Đền · Monitor", 0, yT + 5.8, zT1 - 0.3, "#5ad1ff");
      }
      // ── the PM's pavilion on the plaza, at the right ──
      {
        const ax = PX - 10,
          bx = PX - 2.5,
          az = GAP + 1.2,
          bz = GAP + 7.2,
          mx = (ax + bx) / 2,
          mz = (az + bz) / 2,
          door = ax + 1.2;
        for (const [x, z] of [
          [ax, az],
          [bx, az],
          [ax, bz],
          [bx, bz],
        ])
          add(M(G.cyl, toon(0xe8d4b0), [x, 1.4, z], [0.18, 2.8, 0.18]));
        for (const [a, b] of [
          [ax, door - 0.6],
          [door + 0.6, bx],
        ])
          add(B(b - a, 0.9, 0.12, (a + b) / 2, 0, az, stone(b - a, 1)));
        for (const x of [ax, bx]) add(B(0.12, 0.9, bz - az, x, 0, mz, stone(bz - az, 1)));
        add(B(bx - ax, 0.9, 0.12, mx, 0, bz, stone(bx - ax, 1)));
        // a striped awning on poles over it, high enough to see under from the overview
        add(
          B(
            bx - ax + 0.6,
            0.08,
            bz - az + 0.6,
            mx,
            2.85,
            mz,
            keep("pyrAwning", () =>
              toon(0xffffff, {
                map: tex(
                  32,
                  8,
                  (g) => {
                    for (let x = 0; x < 32; x += 8) {
                      g.fillStyle = "#c8442f";
                      g.fillRect(x, 0, 4, 8);
                      g.fillStyle = "#f4efe2";
                      g.fillRect(x + 4, 0, 4, 8);
                    }
                  },
                  [3, 1],
                ),
              }),
            ),
          ),
        );
        add(B(1.6, 0.74, 0.8, mx + 0.6, 0, bz - 1.0, toon(0x8a5f3c), 0.02));
        real("potted_plant_01", { h: 1.2 }, bx - 0.6, bz - 0.6);
        sign("Phòng PM · lều", mx, 3.6, az);
        const g = new THREE.Group();
        g.position.set(mx, 0, mz);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3(door - mx, 0, az + 1.0 - mz);
        WK.zones.push({ name: "Phòng PM", x0: ax, z0: az, x1: bx, z1: bz });
      }
      const oasis = { x: -PX + 8, w: 11, d: 7 };
      return {
        lobbyX: -3,
        stationX: -st.SW / 2,
        stationY: yT,
        stationZ: zC,
        room: () => null,
        yardX: oasis.x,
        yardZ: GAP + 1.0 + oasis.d / 2,
        yardW: oasis.w,
        yardD: oasis.d,
        yardName: "Ốc đảo",
        open: true,
        dir: [0.25, 0.75, 1.1],
        pmFace: Math.PI,
        stationFloor: (w, d) => stone(w, d),
        decks,
        stairs,
        rooms() {
          let look = 0;
          // seated in the projects' own order, not the tiers': the people kept from the last map keep their names
          for (const t of [...tiers].sort((a, b) => a.i - b.i)) {
            const { p, y, hue } = t,
              name = p.proj.name,
              hx = "#" + new THREE.Color(hue).lerp(new THREE.Color(0xffffff), 0.3).getHexString(),
              zA = t.z0 + 1.6; // the desks at the back of the terrace, facing the plaza
            // each side's worktrees outwards from the stair; seated in the worktrees' own order
            for (const s of [-1, 1]) {
              let x = s * (SH + EDGE);
              for (const g of t.wts.filter((gg) => gg.side === s)) ((g.xa = s < 0 ? x - g.w + 0.5 + SLOT / 2 : x + 0.5 + SLOT / 2), (x += s * (g.w + 0.8)));
            }
            {
              for (const g of t.wts) {
                const { wt, xa } = g,
                  n = Math.max(1, wt.agents.length),
                  C2 = new THREE.Group();
                C2.position.set(xa, y, zA);
                add(C2);
                C2.userData.wt = wt.name;
                anchors.set(wt.name, C2);
                wt.agents.forEach((a) => ((a.branch = wt.branch), (a.room = name)));
                wt.agents.forEach((a, k) => {
                  a.helperAt = (q) => (q === 0 ? [1.7, 0] : [((q - 1) % 3) * 1.1 - 1.1, 1.5 + 1.15 * Math.floor((q - 1) / 3)]);
                  addAgent(T, a, C2, k * SLOT, 0, false, look + k * 5);
                });
                look += 4;
                const cx = xa + ((n - 1) * SLOT) / 2;
                sign(`${wt.name}  ·  ${wt.branch}`, cx, y + 2.6, zA - 0.9);
                wt.ports.forEach(([port, cmd], pi) => {
                  const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                  l.position.set(xa - 1.4, y + 1.6 - pi * 0.5, zA);
                  kit.world.add(l);
                });
              }
            }
            const cat = kitProp(T, "pet");
            cat.position.set(SH + 1.0, y, t.z1 - 1.4);
            add(cat);
            add(B(1.0, 0.9, 0.6, -SH - 1.2, y, t.z1 - 1.6, toon(0x8a5f3c)), M(G.cyl, toon(0x3f86b8), [-SH - 1.2, y + 1.1, t.z1 - 1.6], [0.2, 0.4, 0.2]));
            roomName(name, t.w / 2 - 3, y + 3.6, (t.z0 + t.z1) / 2, hx);
            kit.roomCenters.push({ name, pos: new THREE.Vector3(0, y + 0.6, t.z1 - 1.6), zoom: Math.min(1.5, 26 / t.w) });
            WK.zones.push({ name, x0: -t.w / 2, z0: t.z0, x1: t.w / 2, z1: t.z1 });
            spots.set(name, {
              coffee: new THREE.Vector3(-SH - 1.2, y, t.z1 - 2.4),
              cat: new THREE.Vector3(SH + 1.6, y, t.z1 - 1.4),
              catObj: cat,
              sofa: [new THREE.Vector3(-SH - 0.6, y, t.z1 - 2.2), new THREE.Vector3(SH + 0.6, y, t.z1 - 2.2)],
            });
          }
          WK.zones.push({ name: "Lối đi", x0: -PX, z0: -0.4, x1: PX, z1: GAP, y: 0 });
        },
        // the oasis: a pool among palms, rugs and cushions; background sessions rest in the shade
        yard(T2, R, LWd, LDp) {
          R.add(M(G.cyl, toon(0xd9c49a), [1.6, 0.04, 0.4], [3.0, 0.08, 2.2]), M(G.cyl, glow(0x3fa6c8), [1.6, 0.06, 0.4], [2.7, 0.06, 1.9]));
          for (const [x, z, k] of [
            [-4.4, -2.4, 1.0],
            [4.6, -2.0, 0.9],
            [3.6, 2.6, 0.8],
          ])
            palm(R.position.x + x, R.position.z + z, 0, k);
          R.add(B(2.6, 0.03, 1.8, -2.6, 0, 1.6, toon(0xa83a2e)));
          for (const [x, z, c] of [
            [-3.5, 1.6, 0xe5a33a],
            [-1.7, 1.6, 0x2bb7a3],
          ])
            R.add(M(G.sph, toon(c), [x, 0.2, z], [0.4, 0.22, 0.4]));
          const l = label("Ốc đảo · chạy nền", {
            kind: "sign",
            size: 0.3,
            color: T2.ui["--text"],
            plate: T2.ui["--card"] + "ee",
            edge: T2.ui["--gold"] + "88",
          });
          l.position.set(0, 2.6, 0);
          R.add(l);
          kit.yard.forEach((a) => (a.room = "yard"));
          kit.yard.forEach((a, i) => addAgent(T2, a, R, -4.2 + (i % 3) * 1.2, -1.6 + Math.floor(i / 3) * 1.2, true, 40 + i)); // on the rugs, clear of the pool
        },
        // the plaza in front of the stair: the lobby; the courier waits at the stair's foot
        lobby(T2) {
          roomName("Quảng trường · sảnh", 0, 3.8, GAP + 3);
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(-3, 0.6, GAP / 2 + 0.6), zoom: 1.4 });
          WK.zones.push({ name: "Sảnh", x0: -6, z0: -0.4, x1: 6, z1: zFront });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, 3.2, GAP / 2 + 0.6);
        },
      };
    },
  };
};
