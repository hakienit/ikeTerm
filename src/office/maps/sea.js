// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";

// Draft M9 (docs/ui-sandbox/2026-11-17-office-layouts.html, "Thành phố dưới biển"), with live data: a city of glass domes
// on the sea floor. A glass tube runs along it; the central dome, its tower rising to the surface, is the Monitor room;
// each project has a dome off the tube, behind it or in front by turns, a row of desks per worktree under light posts,
// subagents in front of them. The submarine pen at the tube's left end is the lobby, the PM's office in it; the
// observation dome at the right end, where diving bells drift outside, is where background sessions rest. Outside: sand,
// rocks, coral and kelp, a glowing data cable, fish, a whale far off. The domes' floors stand a step over the sea bed,
// which nobody walks.
export default (kit) => {
  const { G, M, WK, addAgent, anchors, envModel, glow, hemi, keep, kitProp, label, makeCourier, realMat, scene, spots, tex, toon } = kit;
  return {
    name: "Thành phố dưới biển",
    env: ["rock_moss_set_01", "potted_plant_02", "fern_02"],
    layout({ T, plans, st, GAP }) {
      const Y = 0.6,
        SLOT = 3.2,
        CW = 3.2, // the tube's width
        SP = 3.0, // a spur from the tube to a dome
        BAYD = 5.4,
        WALKW = 2.2,
        GAPX = 3.0,
        R0 = Math.max(st.SW, st.SD) / 2 + 2.2,
        HUE = [0x5ad1ff, 0xff8fb0, 0xf2c14e, 0x7cf0b9, 0xb48aff, 0xff9a6b];
      const domes = plans.map((p, i) => {
        const wts = p.proj.worktrees,
          w = Math.max(1, ...wts.map((wt) => wt.agents.length)) * SLOT + WALKW + 2.4,
          d = 1.8 + wts.length * BAYD + 0.6;
        return { p, i, hue: HUE[i % HUE.length], wts, h: Math.max(w, d) / 2, zs: i % 2 ? 1 : -1, side: i % 4 < 2 ? -1 : 1 };
      });
      // the domes along the tube outwards from the central dome, on its left and right by pairs, behind and in front
      let xLob = 0,
        xObs = 0;
      for (const side of [-1, 1]) {
        // spaced by their round glass (1.42 times the square floor's half width), not by the floor
        let at = { [-1]: R0 * 1.42 + GAPX, [1]: R0 * 1.42 + GAPX };
        for (const d of domes.filter((dd) => dd.side === side)) {
          const a = at[d.zs];
          d.x = side * (a + d.h * 1.42);
          at[d.zs] = a + 2 * d.h * 1.42 + GAPX;
          d.z = d.zs * (CW / 2 + SP + d.h * 1.42);
        }
        const far = Math.max(R0 * 1.42 + GAPX, ...domes.filter((dd) => dd.side === side).map((dd) => Math.abs(dd.x) + dd.h * 1.42 + GAPX));
        if (side < 0) xLob = -(far + 7);
        else xObs = far + 6;
      }
      const PEN = { h: 7 },
        OBS = { h: 6 };
      xLob -= PEN.h * 0.42;
      xObs += OBS.h * 0.42;
      const xA = xLob + PEN.h, // the tube's ends
        xB = xObs - OBS.h;
      // ── helpers ──
      const add = (...m) => kit.world.add(...m);
      const mt = (c) => (typeof c === "number" ? toon(c) : c);
      const B = (w, h, d, x, y, z, c, ink = 0) => M(G.box, mt(c), [x, y + h / 2, z], [w, h, d], [0, 0, 0], ink);
      const walkOn = (m) => ((m.userData.walk = true), m);
      const steel = toon(0x5a6273),
        rib = toon(0x8d95a6),
        gl = glow(0x9fe8ff, { transparent: true, opacity: 0.14, depthWrite: false, side: THREE.DoubleSide });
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
      const real = (id, fit, x, z, ry = 0, y = Y) => {
        const m = envModel(id, fit);
        if (!m) return false;
        m.position.set(x, y, z);
        m.rotation.y = ry;
        add(m);
        return true;
      };
      const hemiG = keep("seaDome", () => new THREE.SphereGeometry(1, 32, 10, 0, Math.PI * 2, 0, Math.PI / 2)),
        ribG = keep("seaRib", () => new THREE.TorusGeometry(1, 0.01, 6, 48, Math.PI)),
        ringG = keep("seaRing", () => new THREE.TorusGeometry(1, 0.025, 6, 64));
      const decks = [];
      // a dome: a round floor on a plinth, its square middle walked, glass over it on ribs, a lit ring round its foot
      const dome = (x, z, h, c, floor) => {
        const r = h * 1.42;
        add(walkOn(M(G.cyl, steel, [x, Y / 2 - 0.05, z], [r + 0.3, Y - 0.1, r + 0.3])));
        add(walkOn(M(G.cyl, floor ?? realMat("floor", 2 * r, 2 * r), [x, Y - 0.04, z], [r, 0.08, r])));
        add(walkOn(M(ringG, glow(c), [x, Y + 0.05, z], [r, r, 1], [Math.PI / 2, 0, 0])));
        add(walkOn(M(hemiG, gl, [x, Y, z], [r, Math.min(r * 0.75, 9), r])));
        for (let k = 0; k < 4; k++) add(walkOn(M(ribG, rib, [x, Y, z], [r, Math.min(r * 0.75, 9), 1], [0, (k * Math.PI) / 4, 0])));
        decks.push({ x0: x - h, z0: z - h, x1: x + h, z1: z + h, y: Y });
      };
      // a glass tube: a floor strip and a half cylinder of glass over it
      const tube = (x0, x1, z0, z1) => {
        add(walkOn(B(x1 - x0, Y, z1 - z0, (x0 + x1) / 2, 0, (z0 + z1) / 2, steel)));
        add(walkOn(M(G.box, realMat("raised", x1 - x0, z1 - z0), [(x0 + x1) / 2, Y + 0.01, (z0 + z1) / 2], [x1 - x0, 0.02, z1 - z0])));
        const alongX = x1 - x0 > z1 - z0,
          len = alongX ? x1 - x0 : z1 - z0;
        add(walkOn(M(G.cyl, gl, [(x0 + x1) / 2, Y, (z0 + z1) / 2], [CW / 2 + 0.3, len, CW / 2 + 0.3], alongX ? [0, 0, Math.PI / 2] : [Math.PI / 2, 0, 0])));
        decks.push({ x0, z0, x1, z1, y: Y });
      };
      // ── the deep: blue-green light, the sea bed, rocks, coral, kelp, a cable, fish, a whale; scenery ──
      scene.background = new THREE.Color(0x0a3a52);
      scene.fog = new THREE.Fog(0x0a3a52, 50, 150);
      hemi.color.setHex(0x9fe8ff);
      hemi.groundColor.setHex(0x0a2a3a);
      {
        const bd = new THREE.Group(),
          sand = toon(0xffffff, {
            map: tex(
              64,
              64,
              (g) => {
                g.fillStyle = "#c9b38a";
                g.fillRect(0, 0, 64, 64);
                g.strokeStyle = "#b39c74";
                for (let k = 0; k < 8; k++) {
                  g.beginPath();
                  g.moveTo(0, k * 8 + 3);
                  g.quadraticCurveTo(32, k * 8 - 2, 64, k * 8 + 3);
                  g.stroke();
                }
              },
              [60, 60],
            ),
          });
        bd.add(M(G.box, sand, [0, -0.05, 0], [500, 0.1, 500]));
        for (let k = 0; k < 70; k++) {
          const a = k * 2.399,
            r = 8 + Math.sqrt(k / 70) * 120,
            x = Math.cos(a) * r * 1.4,
            z = Math.sin(a) * r;
          if (Math.abs(z) < 30 && x > xLob - 12 && x < xObs + 10) continue; // clear of the domes
          if (k % 3 === 0) bd.add(M(G.sph, toon(0x5f6a70), [x, 0.4, z], [1.6 + (k % 4), 1.0 + (k % 3) * 0.6, 1.4 + (k % 5) * 0.5]));
          else if (k % 3 === 1)
            for (let f = 0; f < 4; f++) bd.add(M(G.cyl, toon(0x3f8a48), [x + f * 0.4, 2.5 + f * 0.4, z], [0.08, 5 + f, 0.08], [0.1 * f, 0, 0.12 * f]));
          else bd.add(M(G.cone, toon([0xff8fb0, 0xff9a6b, 0xb48aff][k % 3]), [x, 0.7, z], [0.6, 1.4, 0.6]));
        }
        // the data cable along the sea bed, glowing
        bd.add(M(G.box, glow(0x5ad1ff), [0, 0.05, -24], [400, 0.12, 0.3]));
        // fish and a whale far off
        for (let k = 0; k < 40; k++)
          bd.add(M(G.sph, toon(k % 2 ? 0xf2c14e : 0xc9d0da), [-30 + ((k * 7) % 60), 7 + (k % 5), -30 - ((k * 3) % 12)], [0.4, 0.18, 0.12]));
        bd.add(M(G.sph, toon(0x3a4a5a), [60, 18, -70], [12, 4, 4]), M(G.cone, toon(0x3a4a5a), [73, 18, -70], [3, 6, 1], [0, 0, Math.PI / 2]));
        kit.world.userData.backdrop = bd;
        add(bd);
      }
      // ── the central dome: the Monitor room, its tower up to the surface ──
      dome(0, 0, R0, 0x5ad1ff, realMat("raised", 2 * R0, 2 * R0));
      add(M(G.cyl, steel, [0, Y + 14, -R0 * 0.9], [1.0, 26, 1.0]), M(G.cyl, glow(0x5ad1ff), [0, Y + 27, -R0 * 0.9], [1.4, 0.4, 1.4]));
      sign("Vòm trung tâm · Monitor", 0, Y + Math.min(R0 * 1.42 * 0.75, 9) + 1.0, R0, "#5ad1ff");
      // ── the tube from the pen to the observation dome, the spurs to the domes ──
      tube(xA, -R0, -CW / 2, CW / 2);
      tube(R0, xB, -CW / 2, CW / 2);
      for (const d of domes) {
        tube(d.x - CW / 2, d.x + CW / 2, d.zs > 0 ? CW / 2 : d.z + d.h, d.zs > 0 ? d.z - d.h : -CW / 2);
        dome(d.x, d.z, d.h, d.hue);
      }
      // ── the submarine pen at the left end (the lobby), the PM's office in it ──
      dome(xLob, 0, PEN.h, 0xf2c14e);
      {
        // the moon pool and the submarine floating in it
        add(M(G.cyl, glow(0x3fa6c8), [xLob - 3, Y + 0.02, -3.2], [2.6, 0.04, 1.6]));
        add(
          M(G.cap, toon(0xf2c14e), [xLob - 3, Y + 0.3, -3.2], [0.9, 2.6, 0.9], [0, 0, Math.PI / 2]),
          B(0.8, 0.9, 0.8, xLob - 3, Y + 0.6, -3.2, toon(0xf2c14e)),
        );
        const ax = xLob + 0.6,
          bx = xLob + PEN.h - 0.4,
          az = 1.0,
          bz = PEN.h - 0.4,
          mx = (ax + bx) / 2,
          mz = (az + bz) / 2,
          door = ax + 1.2;
        for (const [a, b] of [
          [ax, door - 0.6],
          [door + 0.6, bx],
        ])
          add(B(b - a, 2.5, 0.06, (a + b) / 2, Y, az, gl), B(b - a, 0.08, 0.1, (a + b) / 2, Y + 2.5, az, rib));
        add(B(0.06, 2.5, bz - az, ax, Y, mz, gl));
        add(B(1.5, 0.74, 0.8, mx + 0.4, Y, bz - 1.0, toon(0xe9edf2), 0.02));
        real("potted_plant_02", { h: 1.0 }, bx - 0.6, az + 0.6);
        sign("Phòng PM", mx, Y + 3.1, az);
        const g = new THREE.Group();
        g.position.set(mx, Y, mz);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3(door - mx, 0, az + 1.0 - mz);
        WK.zones.push({ name: "Phòng PM", x0: ax, z0: az, x1: bx, z1: bz, y: Y });
      }
      dome(xObs, 0, OBS.h, 0x7cf0b9);
      return {
        lobbyX: xLob - 4,
        stationX: -st.SW / 2,
        stationY: Y,
        stationZ: 0,
        room: () => null,
        yardX: xObs,
        yardY: Y,
        yardZ: 0,
        yardW: 2 * OBS.h - 1,
        yardD: 2 * OBS.h - 1,
        yardName: "Vòm quan sát",
        open: true,
        street: false,
        dir: [0.42, 0.75, 1.0],
        pmFace: Math.PI,
        stationFloor: (w, d) => realMat("raised", w, d),
        decks,
        // the sea bed round the domes: nobody walks out there
        blocked: () => [{ x0: -500, z0: -500, x1: 500, z1: 500 }],
        rooms() {
          let look = 0;
          for (const d of domes) {
            const name = d.p.proj.name,
              hx = "#" + new THREE.Color(d.hue).lerp(new THREE.Color(0xffffff), 0.3).getHexString(),
              ax0 = d.x - d.h + WALKW, // the walkway on the dome's left, from its door to every row
              ax1 = d.x + d.h,
              ze = d.zs > 0 ? d.z - d.h + 1.8 : d.z + d.h - 1.8; // past the door's landing
            d.wts.forEach((wt, j) => {
              const n = Math.max(1, wt.agents.length),
                bz0 = d.zs > 0 ? ze + j * BAYD : ze - (j + 1) * BAYD,
                C2 = new THREE.Group();
              C2.position.set((ax0 + ax1) / 2 - ((n - 1) * SLOT) / 2, Y, bz0 + 1.3); // facing the front
              add(C2);
              C2.userData.wt = wt.name;
              anchors.set(wt.name, C2);
              wt.agents.forEach((a) => ((a.branch = wt.branch), (a.room = name)));
              wt.agents.forEach((a, k) => {
                a.helperAt = (q) => (q === 0 ? [1.6, 0] : [((q - 1) % 3) * 1.1 - 1.1, 1.5 + 1.15 * Math.floor((q - 1) / 3)]);
                addAgent(T, a, C2, k * SLOT, 0, false, look + k * 5);
              });
              look += 4;
              sign(`${wt.name}  ·  ${wt.branch}`, (ax0 + ax1) / 2, Y + 2.8, bz0 + 0.4);
              add(
                M(G.cyl, rib, [ax0 - 0.3, Y + 1.6, bz0 + 1.3], [0.06, 3.2, 0.06]),
                M(G.sph, glow(0xfff4d6), [ax0 - 0.3, Y + 3.25, bz0 + 1.3], [0.2, 0.2, 0.2]),
              );
              wt.ports.forEach(([port, cmd], pi) => {
                const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                l.position.set(ax0 + 0.3, Y + 1.6 - pi * 0.5, bz0 + 1.3);
                kit.world.add(l);
              });
            });
            const cat = kitProp(T, "pet"),
              cz = d.zs > 0 ? d.z - d.h + 0.9 : d.z + d.h - 0.9;
            cat.position.set(d.x + d.h - 1.2, Y, cz);
            add(cat);
            roomName(name, d.x, Y + Math.min(d.h * 1.42 * 0.75, 9) + 1.2, d.z, hx);
            kit.roomCenters.push({ name, pos: new THREE.Vector3(d.x - d.h + 1.1, Y + 0.6, d.z), zoom: Math.min(1.5, 24 / (2 * d.h)) });
            WK.zones.push({ name, x0: d.x - d.h, z0: d.z - d.h, x1: d.x + d.h, z1: d.z + d.h, y: Y });
            spots.set(name, {
              coffee: new THREE.Vector3(d.x - d.h + 1.1, Y, d.z - 0.6),
              cat: new THREE.Vector3(d.x + d.h - 1.8, Y, cz),
              catObj: cat,
              sofa: [new THREE.Vector3(d.x - d.h + 1.1, Y, d.z + 0.6), new THREE.Vector3(d.x - d.h + 1.1, Y, d.z + 1.8)],
            });
          }
          WK.zones.push({ name: "Lối đi", x0: xA, z0: -CW / 2, x1: xB, z1: CW / 2, y: Y });
        },
        // the observation dome: seats round a low table; the diving bells drift outside the glass
        yard(T2, R, LWd, LDp) {
          R.add(M(G.cyl, toon(0xe9edf2), [0, 0.35, -1.6], [1.0, 0.7, 1.0]));
          for (const [x, y, z] of [
            [OBS.h * 1.8, 4, -3],
            [OBS.h * 1.5, 6.5, 4],
            [-OBS.h * 0.2, 8, -OBS.h * 1.9],
          ]) {
            R.add(M(G.sph, gl, [x, y, z], [1.4, 1.4, 1.4]), M(G.tor, toon(0xf2c14e), [x, y, z], [1.4, 1.4, 1.4], [Math.PI / 2, 0, 0]));
            R.add(
              new THREE.Line(
                new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(x, y + 1.4, z), new THREE.Vector3(x, y + 14, z)]),
                new THREE.LineBasicMaterial({ color: 0x9aa3ad }),
              ),
            );
          }
          const l = label("Vòm quan sát · chạy nền", {
            kind: "sign",
            size: 0.3,
            color: T2.ui["--text"],
            plate: T2.ui["--card"] + "ee",
            edge: T2.ui["--gold"] + "88",
          });
          l.position.set(0, 3.0, 0);
          R.add(l);
          kit.yard.forEach((a) => (a.room = "yard"));
          kit.yard.forEach((a, i) => addAgent(T2, a, R, -2.4 + (i % 4) * 1.6, 0.6 + Math.floor(i / 4) * 1.3, true, 40 + i));
        },
        // the submarine pen: the lobby; the courier waits by the moon pool
        lobby(T2) {
          roomName("Âu tàu ngầm · sảnh", xLob, Y + Math.min(PEN.h * 1.42 * 0.75, 9) + 1.2, 0);
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(xLob + 3.5, Y + 0.6, -0.2), zoom: 1.4 });
          WK.zones.push({ name: "Sảnh", x0: xLob - PEN.h, z0: -PEN.h, x1: xLob + PEN.h, z1: PEN.h, y: Y });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, xLob + 3.0, -1.6);
        },
      };
    },
  };
};
