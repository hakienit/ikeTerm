// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";

// Draft M7 (docs/ui-sandbox/2026-11-17-office-layouts.html, "Thành trì trên mây"), with live data: cloud computing
// taken at its word, marble islands floating over a golden sea of cloud. The dock island with its balloon is the lobby;
// from it bridges of light climb from island to island, each a little higher, winding back and forth. Each project
// has a temple island, its columns racks of servers, a worktree on each half of its forecourt with agents at desks
// under light posts facing the front, their subagents in front of them. The highest island, under a hologram of the
// celestial sphere, is the Monitor room; background sessions rest on the balloon's deck by the dock.
export default (kit) => {
  const { G, M, WK, addAgent, anchors, envModel, glow, hemi, keep, kitProp, label, makeCourier, realMat, scene, spots, tex, toon } = kit;
  return {
    name: "Thành trì trên mây",
    env: ["potted_plant_01", "planter_box_03"],
    layout({ T, plans, st, GAP }) {
      const SLOT = 3.2,
        WG = 1.0,
        GAPC = 2.4,
        Y0 = 0.8, // over the void
        RISE = 1.8,
        BR = 4.4, // a bridge's length
        BW = 2.4, // its width
        ID = 8.6, // an island's depth
        CAP = 3, // islands in a row before the way turns back
        HUE = [0xf2c14e, 0x5ad1ff, 0xff8fb0, 0x7cf0b9, 0xb48aff, 0xff9a6b];
      const isles = [
        { kind: "dock", w: 14, d: ID },
        ...plans.map((p, i) => {
          const wts = p.proj.worktrees.map((wt, j) => ({ wt, side: j % 2 ? 1 : -1, w: Math.max(1, wt.agents.length) * SLOT + 0.6 }));
          const half = (s) => wts.filter((g) => g.side === s).reduce((a, g) => a + g.w + WG, -WG);
          return { kind: "temple", p, i, hue: HUE[i % HUE.length], wts, w: 2 * (Math.max(3, half(-1), half(1)) + 1.2) + GAPC, d: ID };
        }),
        { kind: "monitor", w: st.SW + 3, d: st.SD + 3 },
      ];
      // the winding way: along a row to the right, a bridge back to the next row, along it to the left, and so on
      {
        let x = 0,
          z = 0,
          dir = 1,
          inRow = 0;
        isles.forEach((s, k) => {
          s.y = Y0 + k * RISE;
          if (k === 0) Object.assign(s, { cx: 0, cz: 0 });
          else {
            const prev = isles[k - 1];
            if (inRow < CAP) Object.assign(s, { cx: prev.cx + dir * (prev.w / 2 + BR + s.w / 2), cz: prev.cz, link: "x" });
            else ((dir = -dir), (inRow = 0), Object.assign(s, { cx: prev.cx, cz: prev.cz - (prev.d / 2 + BR + s.d / 2), link: "z" }));
          }
          inRow++;
          Object.assign(s, { x0: s.cx - s.w / 2, x1: s.cx + s.w / 2, z0: s.cz - s.d / 2, z1: s.cz + s.d / 2 });
        });
      }
      const dock = isles[0],
        mon = isles.at(-1),
        temples = isles.filter((s) => s.kind === "temple");
      // ── helpers ──
      const add = (...m) => kit.world.add(...m);
      const mt = (c) => (typeof c === "number" ? toon(c) : c);
      const B = (w, h, d, x, y, z, c, ink = 0) => M(G.box, mt(c), [x, y + h / 2, z], [w, h, d], [0, 0, 0], ink);
      const walkOn = (m) => ((m.userData.walk = true), m);
      const marble = (w, d) =>
        keep(`cloudMarble${Math.round(w)}x${Math.round(d)}`, () =>
          toon(0xffffff, {
            map: tex(
              64,
              64,
              (g) => {
                g.fillStyle = "#f2ede4";
                g.fillRect(0, 0, 64, 64);
                g.strokeStyle = "#d9cfc0";
                g.lineWidth = 1;
                for (let k = 0; k < 6; k++) {
                  g.beginPath();
                  g.moveTo(0, k * 11 + 4);
                  g.bezierCurveTo(20, k * 11 - 4, 40, k * 11 + 12, 64, k * 11 + 2);
                  g.stroke();
                }
                g.strokeStyle = "#e3d9ca";
                for (let k = 0; k <= 64; k += 16) g.strokeRect(k, 0, 0.5, 64);
              },
              [w / 4, d / 4],
            ),
          }),
        );
      const gold = glow(0xf2c14e),
        rock = toon(0xb8a88a),
        gl = glow(0xfff1c0, { transparent: true, opacity: 0.2, depthWrite: false, side: THREE.DoubleSide });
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
      // ── a golden afternoon over the clouds ──
      scene.background = new THREE.Color(0xf6d9a0);
      scene.fog = new THREE.Fog(0xf6d9a0, 120, 280);
      hemi.color.setHex(0xfff0d0);
      hemi.groundColor.setHex(0xc9a679);
      {
        const bd = new THREE.Group(),
          c1 = toon(0xfff1d6),
          c2 = toon(0xf6d9a8);
        bd.add(M(G.cyl, c2, [0, -6.6, 0], [320, 0.4, 320]));
        for (let k = 0; k < 220; k++) {
          const a = k * 2.399,
            r = 4 + Math.sqrt(k / 220) * 190,
            s = 4 + (k % 7) * 1.5;
          bd.add(M(G.sph, k % 3 ? c1 : c2, [Math.cos(a) * r, -6.2 + (k % 4) * 0.3, Math.sin(a) * r], [s * 1.6, s * 0.4, s]));
        }
        bd.add(M(G.sph, glow(0xfff4d6), [140, 60, -220], [16, 16, 16]));
        kit.world.userData.backdrop = bd;
        add(bd);
      }
      const decks = [],
        stairs = [];
      // ── the islands: a marble top, a rough rock cone under it, a gold rim ──
      for (const s of isles) {
        const r = Math.hypot(s.w, s.d) / 2;
        add(walkOn(B(s.w, 0.6, s.d, s.cx, s.y - 0.6, s.cz, marble(s.w, s.d))));
        add(walkOn(M(G.cone, rock, [s.cx, s.y - 0.6 - r * 0.55, s.cz], [r * 0.75, r * 1.1, r * 0.75], [Math.PI, 0, 0])));
        for (const [x, z, w, d] of [
          [s.cx, s.z0, s.w, 0.1],
          [s.cx, s.z1, s.w, 0.1],
          [s.x0, s.cz, 0.1, s.d],
          [s.x1, s.cz, 0.1, s.d],
        ])
          add(B(w, 0.12, d, x, s.y - 0.1, z, gold));
        decks.push({ x0: s.x0, z0: s.z0, x1: s.x1, z1: s.z1, y: s.y });
      }
      // ── the bridges of light, each climbing to the next island ──
      isles.forEach((s, k) => {
        if (!k) return;
        const p = isles[k - 1];
        if (s.link === "x") {
          const right = s.cx > p.cx, // the way runs right on this row, or back left
            lo = right ? p.x1 : s.x1,
            hi = right ? s.x0 : p.x0,
            yl = right ? p.y : s.y,
            yh = right ? s.y : p.y,
            z = s.cz;
          stairs.push({ x0: lo, z0: z - BW / 2, x1: hi, z1: z + BW / 2, y0: yl, y1: yh });
          const len = Math.hypot(hi - lo, yh - yl),
            m = walkOn(M(G.box, glow(0xfff1c0, { transparent: true, opacity: 0.7 }), [(lo + hi) / 2, (yl + yh) / 2 - 0.05, z], [len, 0.1, BW]));
          m.rotation.z = Math.atan2(yh - yl, hi - lo);
          add(m);
          for (const dz of [-BW / 2, BW / 2]) {
            const e = walkOn(M(G.box, gold, [(lo + hi) / 2, (yl + yh) / 2 + 0.9, z + dz], [len, 0.05, 0.05]));
            e.rotation.z = Math.atan2(yh - yl, hi - lo);
            add(e);
          }
        } else {
          // the turn: back across the gap behind, along z
          const za = s.z1,
            zb = p.z0,
            x = s.cx;
          stairs.push({ x0: x - BW / 2, z0: za, x1: x + BW / 2, z1: zb, y0: s.y, y1: p.y, alongZ: true });
          const len = Math.hypot(zb - za, s.y - p.y),
            m = walkOn(M(G.box, glow(0xfff1c0, { transparent: true, opacity: 0.7 }), [x, (s.y + p.y) / 2 - 0.05, (za + zb) / 2], [BW, 0.1, len]));
          m.rotation.x = Math.atan2(s.y - p.y, zb - za);
          add(m);
        }
      });
      // ── the Monitor's island: the celestial sphere of light over it ──
      for (const [rx, rz] of [
        [0, 0],
        [Math.PI / 2, 0],
        [0.4, 0.9],
      ])
        add(
          walkOn(
            M(
              keep("cloudRing", () => new THREE.TorusGeometry(1, 0.015, 6, 96)),
              glow(0x5ad1ff),
              [mon.cx, mon.y + 9, mon.cz - 1],
              [4, 4, 4],
              [rx, rz, 0],
            ),
          ),
        );
      add(walkOn(M(G.sph, glow(0x5ad1ff, { transparent: true, opacity: 0.12, depthWrite: false }), [mon.cx, mon.y + 9, mon.cz - 1], [3.6, 3.6, 3.6])));
      sign("Đảo cao nhất · Monitor", mon.cx, mon.y + 4.4, mon.z1 - 0.4, "#5ad1ff");
      // ── the PM's pavilion on the dock island ──
      {
        const ax = dock.x0 + 0.6,
          bx = ax + 6.4,
          az = dock.cz - 0.6,
          bz = dock.z1 - 0.6,
          mx = (ax + bx) / 2,
          mz = (az + bz) / 2,
          door = bx - 1.1;
        for (const [x, z] of [
          [ax, az],
          [bx, az],
          [ax, bz],
          [bx, bz],
        ])
          add(M(G.cyl, marble(1, 3), [x, dock.y + 1.4, z], [0.2, 2.8, 0.2]));
        for (const [a, b] of [
          [ax, door - 0.6],
          [door + 0.6, bx],
        ])
          add(B(b - a, 0.9, 0.1, (a + b) / 2, dock.y, az, marble(b - a, 1)));
        add(B(0.1, 0.9, bz - az, ax, dock.y, mz, marble(1, 1)), B(bx - ax + 0.4, 0.15, bz - az + 0.4, mx, dock.y + 2.8, mz, gold));
        add(B(1.5, 0.74, 0.8, mx - 0.6, dock.y, bz - 1.0, toon(0xc9a679), 0.02));
        sign("Phòng PM", mx, dock.y + 3.5, az);
        const g = new THREE.Group();
        g.position.set(mx, dock.y, mz);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3(door - mx, 0, az + 1.0 - mz);
        WK.zones.push({ name: "Phòng PM", x0: ax, z0: az, x1: bx, z1: bz });
      }
      // the balloon's deck off the dock's front, a short bridge to it
      const bal = { x0: dock.cx - 4, x1: dock.cx + 4, z0: dock.z1 + 2.4, z1: dock.z1 + 8.4 };
      add(walkOn(B(bal.x1 - bal.x0, 0.4, bal.z1 - bal.z0, dock.cx, dock.y - 0.4, (bal.z0 + bal.z1) / 2, toon(0x8a5f3c))));
      add(walkOn(B(BW, 0.2, 2.4, dock.cx, dock.y - 0.2, dock.z1 + 1.2, glow(0xfff1c0, { transparent: true, opacity: 0.7 }))));
      decks.push(
        { x0: bal.x0, z0: bal.z0, x1: bal.x1, z1: bal.z1, y: dock.y },
        { x0: dock.cx - BW / 2, z0: dock.z1, x1: dock.cx + BW / 2, z1: bal.z0, y: dock.y },
      );
      return {
        lobbyX: dock.cx,
        stationX: mon.cx - st.SW / 2,
        stationY: mon.y,
        stationZ: mon.cz,
        room: () => null,
        yardX: dock.cx,
        yardY: dock.y,
        yardZ: (bal.z0 + bal.z1) / 2,
        yardW: 7.4,
        yardD: 5.4,
        yardName: "Boong khinh khí cầu",
        open: true,
        street: false,
        near: -300,
        dir: [0.38, 0.55, 1],
        pmFace: Math.PI,
        stationFloor: (w, d) => marble(w, d),
        decks,
        stairs,
        // the void under the islands
        blocked: () => [{ x0: -500, z0: -500, x1: 500, z1: 500 }],
        rooms() {
          let look = 0;
          for (const s of temples) {
            const name = s.p.proj.name,
              hx = "#" + new THREE.Color(s.hue).lerp(new THREE.Color(0xffffff), 0.3).getHexString(),
              za = s.z0 + 2.4; // in front of the columns, facing the front
            // the temple's columns along the back: racks of servers, lights between their flutes, a pediment
            for (let x = s.x0 + 0.8; x <= s.x1 - 0.7; x += 2.2) {
              if (Math.abs(x - s.cx) < BW / 2 + 0.7) continue; // the temple's door: a bridge may leave from behind it
              add(M(G.cyl, marble(1, 4), [x, s.y + 2.2, s.z0 + 0.8], [0.45, 4.4, 0.45]));
              for (let l = 0; l < 5; l++) add(B(0.06, 0.04, 0.02, x, s.y + 0.8 + l * 0.7, s.z0 + 1.26, glow(l % 2 ? 0x7cf0b9 : 0x5ad1ff)));
            }
            add(B(s.w - 0.4, 0.5, 1.6, s.cx, s.y + 4.4, s.z0 + 0.8, marble(s.w, 1)));
            for (const sd of [-1, 1]) {
              let x = s.cx + sd * (GAPC / 2);
              for (const g of s.wts.filter((gg) => gg.side === sd)) ((g.xa = sd < 0 ? x - g.w + 0.3 + SLOT / 2 : x + 0.3 + SLOT / 2), (x += sd * (g.w + WG)));
            }
            for (const g of s.wts) {
              const { wt, xa } = g,
                n = Math.max(1, wt.agents.length),
                C2 = new THREE.Group();
              C2.position.set(xa, s.y, za);
              add(C2);
              C2.userData.wt = wt.name;
              anchors.set(wt.name, C2);
              wt.agents.forEach((a) => ((a.branch = wt.branch), (a.room = name)));
              wt.agents.forEach((a, k) => {
                a.helperAt = (q) => (q === 0 ? [1.6, 0] : [((q - 1) % 3) * 1.1 - 1.1, 1.5 + 1.15 * Math.floor((q - 1) / 3)]);
                addAgent(T, a, C2, k * SLOT, 0, false, look + k * 5);
              });
              look += 4;
              sign(`${wt.name}  ·  ${wt.branch}`, xa + ((n - 1) * SLOT) / 2, s.y + 3.0, za - 0.6);
              wt.ports.forEach(([port, cmd], pi) => {
                const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                l.position.set(xa - 1.2, s.y + 1.6 - pi * 0.5, za);
                kit.world.add(l);
              });
            }
            for (const x of [s.x0 + 0.6, s.x1 - 0.6])
              add(M(G.cyl, gold, [x, s.y + 1.6, s.z1 - 0.6], [0.06, 3.2, 0.06]), M(G.sph, glow(0xfff4d6), [x, s.y + 3.25, s.z1 - 0.6], [0.22, 0.22, 0.22]));
            const cat = kitProp(T, "pet");
            cat.position.set(s.x0 + 1.4, s.y, s.z1 - 1.2);
            add(cat);
            roomName(name, s.cx, s.y + 7.0, s.cz, hx);
            kit.roomCenters.push({ name, pos: new THREE.Vector3(s.cx, s.y + 0.6, s.z1 - 1.0), zoom: Math.min(1.5, 24 / s.w) });
            WK.zones.push({ name, x0: s.x0, z0: s.z0, x1: s.x1, z1: s.z1 });
            spots.set(name, {
              coffee: new THREE.Vector3(s.x1 - 1.6, s.y, s.z1 - 1.4),
              cat: new THREE.Vector3(s.x0 + 2.0, s.y, s.z1 - 1.2),
              catObj: cat,
              sofa: [new THREE.Vector3(s.cx - 0.6, s.y, s.z1 - 1.1), new THREE.Vector3(s.cx + 0.6, s.y, s.z1 - 1.1)],
            });
          }
          WK.zones.push({ name: "Lối đi", x0: dock.x0, z0: dock.z0, x1: dock.x1, z1: dock.cz - 0.6 });
        },
        // the balloon's deck: the envelope over it, ropes down; background sessions rest on it
        yard(T2, R, LWd, LDp) {
          R.add(M(G.sph, toon(0xe5484d), [0, 9.5, -0.6], [3.6, 4.4, 3.6]), M(G.cone, toon(0xf2c14e), [0, 5.6, -0.6], [1.9, 2.2, 1.9], [Math.PI, 0, 0]));
          for (const [dx, dz] of [
            [-1.6, -1.6],
            [1.6, -1.6],
            [-1.6, 1.0],
            [1.6, 1.0],
          ])
            R.add(
              new THREE.Line(
                new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(dx, 0.1, dz), new THREE.Vector3(dx * 0.6, 6.2, dz * 0.6 - 0.4)]),
                new THREE.LineBasicMaterial({ color: 0x5a4636 }),
              ),
            );
          const l = label("Khinh khí cầu · chạy nền", {
            kind: "sign",
            size: 0.3,
            color: T2.ui["--text"],
            plate: T2.ui["--card"] + "ee",
            edge: T2.ui["--gold"] + "88",
          });
          l.position.set(0, 3.0, 1.6);
          R.add(l);
          kit.yard.forEach((a) => (a.room = "yard"));
          kit.yard.forEach((a, i) => addAgent(T2, a, R, -2.4 + (i % 4) * 1.6, -0.8 + Math.floor(i / 4) * 1.4, true, 40 + i));
        },
        // the dock island: the lobby; the courier waits at the first bridge
        lobby(T2) {
          real("planter_box_03", { w: 1.4 }, dock.x1 - 1.2, dock.z0 + 1.0, 0, dock.y);
          roomName("Đảo bến · sảnh", dock.cx + 3, dock.y + 3.6, dock.cz);
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(dock.cx + 3, dock.y + 0.6, dock.cz - 2), zoom: 1.4 });
          WK.zones.push({ name: "Sảnh", x0: dock.x0, z0: dock.z0, x1: dock.x1, z1: dock.z1 });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, dock.x1 - 2.0, dock.cz - 2.0);
        },
      };
    },
  };
};
