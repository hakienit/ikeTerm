// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";

// Draft F (docs/ui-sandbox/2026-11-17-office-layouts.html, "Trạm quỹ đạo"), with live data: a space station over a
// planet. The command hub in the middle is the Monitor room; two long arms reach out from it either side, and each
// project is a module docked to an arm, under a glass dome, a bay per worktree with its agents in a row, their subagents
// in front of them. The arm towards the front leads to the shuttle dock (the lobby, the PM's office beside it), the one
// to the back to the hydroponic garden where background sessions rest. Everything stands on the station's deck, a
// step above the void, which nobody walks; the planet and the stars are scenery.
export default (kit) => {
  const { G, M, WK, addAgent, anchors, envModel, glow, hemi, keep, kitProp, label, makeCourier, realMat, scene, spots, tex, toon } = kit;
  return {
    name: "Trạm quỹ đạo",
    env: ["potted_plant_01", "potted_plant_04", "planter_box_03"],
    layout({ T, plans, st, GAP }) {
      const Y = 1.0, // the deck, over the void
        SLOT = 3.2,
        CW = 3.2, // a corridor's width
        AIR = 1.4, // an airlock between a corridor and a module
        BAYD = 5.6, // a bay's depth
        WALKW = 2.2, // the walkway along a module
        MG = 2.0,
        R0 = Math.max(st.SW, st.SD) / 2 + 2.2, // the hub's half width
        ARM = 6, // the front and back arms' length
        HUE = [0x5ad1ff, 0xf59e42, 0x7cf0b9, 0xe5669a, 0xb48aff, 0xf2c14e];
      const mods = plans.map((p, i) => {
        const wts = p.proj.worktrees;
        return {
          p,
          i,
          hue: HUE[i % HUE.length],
          wts,
          sx: i % 2 ? 1 : -1,
          w: Math.max(11, Math.max(1, ...wts.map((wt) => wt.agents.length)) * SLOT + WALKW + 2.0),
          d: wts.length * BAYD,
        };
      });
      // along each arm, outwards from the hub, the modules by turns behind and in front of the corridor
      const armEnd = {};
      for (const sx of [-1, 1]) {
        let at = R0 + 2;
        mods
          .filter((m) => m.sx === sx)
          .forEach((m, j) => {
            m.zs = j % 2 ? -1 : 1;
            const a = at,
              b = at + m.w;
            Object.assign(m, { x0: sx < 0 ? -b : a, x1: sx < 0 ? -a : b });
            m.z0 = m.zs > 0 ? CW / 2 + AIR : -(CW / 2 + AIR) - m.d;
            m.z1 = m.z0 + m.d;
            // the walkway on the hub's side of the module, the airlock from the corridor into it
            m.wx0 = sx < 0 ? m.x1 - WALKW : m.x0;
            m.wx1 = m.wx0 + WALKW;
            at = b + MG;
          });
        armEnd[sx] = at + 1;
      }
      // ── helpers ──
      const add = (...m) => kit.world.add(...m);
      const mt = (c) => (typeof c === "number" ? toon(c) : c);
      const B = (w, h, d, x, y, z, c, ink = 0) => M(G.box, mt(c), [x, y + h / 2, z], [w, h, d], [0, 0, 0], ink);
      const walkOn = (m) => ((m.userData.walk = true), m);
      const white = toon(0xe9edf2),
        steel = toon(0x8d95a6),
        gl = glow(0xbfe6ff, { transparent: true, opacity: 0.14, depthWrite: false, side: THREE.DoubleSide });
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
      // deck plating: pale panels with seams and a few hatches
      const plate = (w, d) =>
        keep(`orbitPlate${Math.round(w)}x${Math.round(d)}`, () =>
          toon(0xffffff, {
            map: tex(
              64,
              64,
              (g) => {
                g.fillStyle = "#c9d0da";
                g.fillRect(0, 0, 64, 64);
                g.fillStyle = "#9aa3b0";
                g.fillRect(0, 0, 64, 1.5);
                g.fillRect(0, 0, 1.5, 64);
                g.fillRect(31, 0, 1, 64);
                g.fillStyle = "#b3bcc8";
                for (const [x, y] of [
                  [8, 8],
                  [40, 40],
                ])
                  g.fillRect(x, y, 14, 14);
              },
              [w / 3, d / 3],
            ),
          }),
        );
      const dome = keep("orbitDome", () => new THREE.SphereGeometry(1, 28, 10, 0, Math.PI * 2, 0, Math.PI / 2));
      const decks = [];
      // a room of the station: its floor plate, a low white wall with glass over it all round, gaps where it opens
      const room = (x0, x1, z0, z1, open = {}, floor = null) => {
        add(walkOn(B(x1 - x0, 0.3, z1 - z0, (x0 + x1) / 2, Y - 0.3, (z0 + z1) / 2, steel)));
        add(walkOn(M(G.box, floor ?? plate(x1 - x0, z1 - z0), [(x0 + x1) / 2, Y + 0.01, (z0 + z1) / 2], [x1 - x0, 0.02, z1 - z0])));
        decks.push({ x0, z0, x1, z1, y: Y });
        const side = (key, a, b, fixed, alongX) => {
          let p = a;
          for (const [g0, g1] of [...(open[key] ?? []), [b, b]].sort((u, v) => u[0] - v[0])) {
            if (g0 > p + 0.05) {
              const len = g0 - p,
                mid = (p + g0) / 2;
              add(alongX ? B(len, 1.0, 0.15, mid, Y, fixed, white) : B(0.15, 1.0, len, fixed, Y, mid, white));
              add(alongX ? B(len, 1.6, 0.05, mid, Y + 1.0, fixed, gl) : B(0.05, 1.6, len, fixed, Y + 1.0, mid, gl));
              add(alongX ? B(len, 0.06, 0.18, mid, Y + 0.98, fixed, glow(0x5ad1ff)) : B(0.18, 0.06, len, fixed, Y + 0.98, mid, glow(0x5ad1ff)));
            }
            p = Math.max(p, g1);
          }
        };
        side("n", x0, x1, z0, true);
        side("s", x0, x1, z1, true);
        side("w", z0, z1, x0, false);
        side("e", z0, z1, x1, false);
      };
      // glass overhead: seen through, and no obstacle for anybody walking under it
      const domeOver = (x0, x1, z0, z1, h) => add(walkOn(M(dome, gl, [(x0 + x1) / 2, Y + 2.6, (z0 + z1) / 2], [(x1 - x0) / 2 + 0.3, h, (z1 - z0) / 2 + 0.3])));
      // ── the void: stars all round, the planet far below, a sun; scenery the walk and the overview leave out ──
      scene.background = new THREE.Color(0x02030a);
      scene.fog = null;
      hemi.color.setHex(0xa8b8ff);
      hemi.groundColor.setHex(0x1a1030);
      {
        const bd = new THREE.Group(),
          v = [];
        for (let k = 0; k < 900; k++) {
          const u = (k * 0.6180339) % 1,
            t = (k * 0.7548776) % 1,
            th = u * Math.PI * 2,
            ph = Math.acos(2 * t - 1);
          v.push(Math.sin(ph) * Math.cos(th) * 300, Math.cos(ph) * 300, Math.sin(ph) * Math.sin(th) * 300);
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.Float32BufferAttribute(v, 3));
        bd.add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false })));
        const planet = M(
          G.sph,
          new THREE.MeshBasicMaterial({
            map: tex(256, 128, (gg, w, h) => {
              const gr = gg.createLinearGradient(0, 0, 0, h);
              gr.addColorStop(0, "#1d3f8a");
              gr.addColorStop(1, "#2f6fb8");
              gg.fillStyle = gr;
              gg.fillRect(0, 0, w, h);
              for (let k = 0; k < 26; k++) {
                gg.fillStyle = k % 3 ? "#3f8f5a" : "#c9b38a";
                gg.beginPath();
                gg.ellipse((k * 97) % w, (k * 41) % h, 12 + (k % 5) * 6, 6 + (k % 4) * 4, k, 0, Math.PI * 2);
                gg.fill();
              }
              gg.fillStyle = "#ffffffaa";
              for (let k = 0; k < 30; k++) gg.fillRect((k * 53) % w, (k * 29) % h, 20 + (k % 4) * 8, 2);
            }),
          }),
          [-60, -170, -120],
          [140, 140, 140],
        );
        bd.add(planet, M(G.sph, glow(0xfff4d6), [160, 90, -200], [10, 10, 10]));
        kit.world.userData.backdrop = bd;
        add(bd);
      }
      // ── the hub: the Monitor room under the great dome, open to the four arms ──
      room(
        -R0,
        R0,
        -R0,
        R0,
        { w: [[-CW / 2, CW / 2]], e: [[-CW / 2, CW / 2]], n: [[-CW / 2, CW / 2]], s: [[-CW / 2, CW / 2]] },
        realMat("raised", 2 * R0, 2 * R0),
      );
      domeOver(-R0, R0, -R0, R0, 5.5);
      sign("Đài chỉ huy · Monitor", 0, Y + 6.4, 0, "#5ad1ff");
      // ── the side arms: a corridor each, the airlocks off it, the modules ──
      for (const sx of [-1, 1]) {
        const arm = mods.filter((m) => m.sx === sx),
          a = R0,
          b = Math.max(armEnd[sx], R0 + 4),
          gaps = (zs) => arm.filter((m) => m.zs === zs).map((m) => [m.wx0 + 0.3, m.wx1 - 0.3]);
        const cx0 = sx < 0 ? -b : a,
          cx1 = sx < 0 ? -a : b;
        room(cx0, cx1, -CW / 2, CW / 2, { n: gaps(-1), s: gaps(1), [sx < 0 ? "e" : "w"]: [[-CW / 2, CW / 2]] });
        add(walkOn(M(G.cyl, gl, [(cx0 + cx1) / 2, Y + 1.3, 0], [CW / 2 + 0.2, cx1 - cx0, 1.8], [0, 0, Math.PI / 2])));
        // the solar array at the arm's end
        for (const zs of [-1, 1]) {
          add(B(0.3, 0.3, 4, sx * (b + 0.2), Y + 1.0, zs * 3, steel));
          add(
            B(
              9,
              0.08,
              5.6,
              sx * (b + 5),
              Y + 1.1,
              zs * 6,
              keep("orbitSolar", () =>
                toon(0xffffff, {
                  map: tex(
                    32,
                    32,
                    (g) => {
                      g.fillStyle = "#1b2f6b";
                      g.fillRect(0, 0, 32, 32);
                      g.strokeStyle = "#5a78c8";
                      for (let k = 0; k <= 32; k += 8) {
                        g.strokeRect(k, 0, 0.5, 32);
                        g.strokeRect(0, k, 32, 0.5);
                      }
                    },
                    [3, 2],
                  ),
                }),
              ),
            ),
          );
        }
        for (const m of arm) {
          // the airlock: a short passage through both walls
          const az0 = m.zs > 0 ? CW / 2 : m.z1,
            az1 = m.zs > 0 ? m.z0 : -CW / 2;
          add(walkOn(B(m.wx1 - m.wx0 - 0.4, 0.3, az1 - az0, (m.wx0 + m.wx1) / 2, Y - 0.3, (az0 + az1) / 2, steel)));
          add(walkOn(M(G.box, plate(2, 2), [(m.wx0 + m.wx1) / 2, Y + 0.01, (az0 + az1) / 2], [m.wx1 - m.wx0 - 0.4, 0.02, az1 - az0])));
          decks.push({ x0: m.wx0 + 0.2, z0: az0, x1: m.wx1 - 0.2, z1: az1, y: Y });
          for (const s of [-1, 1]) add(B(0.12, 2.4, az1 - az0, (m.wx0 + m.wx1) / 2 + s * (WALKW / 2 - 0.2), Y, (az0 + az1) / 2, white));
          room(m.x0, m.x1, m.z0, m.z1, { [m.zs > 0 ? "n" : "s"]: [[m.wx0 + 0.3, m.wx1 - 0.3]] });
          domeOver(m.x0, m.x1, m.z0, m.z1, 3.2);
        }
      }
      // ── the front arm to the shuttle dock (the lobby), the PM's office on the dock; the back arm to the garden ──
      const dz0 = R0 + ARM,
        dz1 = dz0 + 11,
        gz1 = -R0 - ARM,
        gz0 = gz1 - 9;
      room(-CW / 2, CW / 2, R0, dz0, { n: [[-CW / 2, CW / 2]], s: [[-CW / 2, CW / 2]] });
      room(-CW / 2, CW / 2, gz1, -R0, { n: [[-CW / 2, CW / 2]], s: [[-CW / 2, CW / 2]] });
      room(-10, 10, dz0, dz1, { n: [[-CW / 2, CW / 2]], s: [[-3, 3]] });
      room(-8, 8, gz0, gz1, { s: [[-CW / 2, CW / 2]] }, realMat("floor", 16, 9));
      domeOver(-8, 8, gz0, gz1, 4.2);
      // the shuttle docked at the dock's front: a hull, wings, an engine glow
      {
        const sz = dz1 + 5.0;
        add(M(G.cap, white, [0, Y + 1.2, sz], [1.5, 5.0, 1.5], [Math.PI / 2, 0, 0]), M(G.sph, glow(0x5ad1ff), [0, Y + 1.6, sz - 3.6], [0.9, 0.5, 0.6]));
        add(
          B(9, 0.2, 3, 0, Y + 0.8, sz + 1.0, white),
          B(0.2, 2.2, 2.2, 0, Y + 2.0, sz + 2.6, white),
          M(G.sph, glow(0xff8a4a), [0, Y + 1.2, sz + 3.9], [0.7, 0.7, 0.3]),
        );
        add(B(3, 2.4, 2.0, 0, Y - 0.3, dz1 + 1.0, toon(0x5a6273)));
      }
      {
        // the PM's office: a glass room on the dock's right
        const ax = 3.5,
          bx = 9.6,
          az = dz0 + 4.0,
          bz = dz1 - 0.4,
          mx = (ax + bx) / 2,
          mz = (az + bz) / 2,
          door = ax + 1.2;
        for (const [a, b] of [
          [ax, door - 0.6],
          [door + 0.6, bx],
        ])
          add(B(b - a, 2.6, 0.06, (a + b) / 2, Y, az, gl), B(b - a, 0.08, 0.1, (a + b) / 2, Y + 2.6, az, steel));
        add(B(0.06, 2.6, bz - az, ax, Y, mz, gl));
        add(B(1.6, 0.74, 0.8, mx + 0.6, Y, bz - 1.0, white, 0.02));
        real("potted_plant_04", { h: 1.2 }, bx - 0.6, az + 0.6);
        sign("Phòng PM", mx, Y + 3.2, az);
        const g = new THREE.Group();
        g.position.set(mx, Y, mz);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3(door - mx, 0, az + 1.0 - mz);
        WK.zones.push({ name: "Phòng PM", x0: ax, z0: az, x1: bx, z1: bz });
      }
      return {
        lobbyX: -10,
        stationX: -st.SW / 2,
        stationY: Y,
        stationZ: 0,
        room: () => null,
        yardX: 0,
        yardY: Y,
        yardZ: (gz0 + gz1) / 2,
        yardW: 15,
        yardD: 8,
        yardName: "Vườn thủy canh",
        open: true,
        street: false,
        dir: [0.45, 0.9, 1.1],
        pmFace: Math.PI,
        stationFloor: (w, d) => realMat("raised", w, d),
        decks,
        // the void round the station: only the deck is walked
        blocked: () => [{ x0: -500, z0: -500, x1: 500, z1: 500 }],
        rooms() {
          let look = 0;
          for (const m of mods) {
            const name = m.p.proj.name,
              hx = "#" + new THREE.Color(m.hue).lerp(new THREE.Color(0xffffff), 0.3).getHexString(),
              ax0 = m.sx < 0 ? m.x0 : m.wx1, // the agents' part of the module, beside the walkway
              ax1 = m.sx < 0 ? m.wx0 : m.x1;
            m.wts.forEach((wt, j) => {
              const bz0 = m.zs > 0 ? m.z0 + j * BAYD : m.z1 - (j + 1) * BAYD,
                n = Math.max(1, wt.agents.length),
                C2 = new THREE.Group();
              C2.position.set((ax0 + ax1) / 2 - ((n - 1) * SLOT) / 2, Y, bz0 + 1.4); // facing the front
              add(C2);
              C2.userData.wt = wt.name;
              anchors.set(wt.name, C2);
              wt.agents.forEach((a) => ((a.branch = wt.branch), (a.room = name)));
              wt.agents.forEach((a, k) => {
                a.helperAt = (q) => (q === 0 ? [1.7, 0] : [((q - 1) % 3) * 1.1 - 1.1, 1.5 + 1.15 * Math.floor((q - 1) / 3)]);
                addAgent(T, a, C2, k * SLOT, 0, false, look + k * 5);
              });
              look += 4;
              sign(`${wt.name}  ·  ${wt.branch}`, (ax0 + ax1) / 2, Y + 2.6, bz0 + 0.4);
              wt.ports.forEach(([port, cmd], pi) => {
                const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                l.position.set(ax0 + 0.5, Y + 1.6 - pi * 0.5, bz0 + 1.4);
                kit.world.add(l);
              });
              // a glass partition between two bays, across the agents' part only
              if (j > 0) {
                const pz = m.zs > 0 ? bz0 : bz0 + BAYD;
                add(B(ax1 - ax0, 2.4, 0.05, (ax0 + ax1) / 2, Y, pz, gl), B(ax1 - ax0, 0.06, 0.12, (ax0 + ax1) / 2, Y + 0.02, pz, glow(m.hue)));
              }
            });
            const cat = kitProp(T, "pet"),
              wz = m.zs > 0 ? m.z1 - 1.0 : m.z0 + 1.0;
            cat.position.set((m.wx0 + m.wx1) / 2, Y, wz);
            add(cat);
            roomName(name, (m.x0 + m.x1) / 2, Y + 4.4, (m.z0 + m.z1) / 2, hx);
            kit.roomCenters.push({
              name,
              pos: new THREE.Vector3((m.wx0 + m.wx1) / 2, Y + 0.6, (m.z0 + m.z1) / 2),
              zoom: Math.min(1.5, 24 / Math.max(m.w, m.d)),
            });
            WK.zones.push({ name, x0: m.x0, z0: m.z0, x1: m.x1, z1: m.z1 });
            const mid = (m.z0 + m.z1) / 2;
            spots.set(name, {
              coffee: new THREE.Vector3((m.wx0 + m.wx1) / 2, Y, mid - 1.2),
              cat: new THREE.Vector3((m.wx0 + m.wx1) / 2, Y, wz + (m.zs > 0 ? -0.6 : 0.6)),
              catObj: cat,
              sofa: [new THREE.Vector3((m.wx0 + m.wx1) / 2, Y, mid + 0.4), new THREE.Vector3((m.wx0 + m.wx1) / 2, Y, mid + 1.6)],
            });
          }
          WK.zones.push({ name: "Lối đi", x0: -armEnd[-1], z0: -CW / 2, x1: armEnd[1], z1: CW / 2, y: Y });
        },
        // the hydroponic garden: racks of greens under grow lights; background sessions rest among them
        yard(T2, R, LWd, LDp) {
          for (let k = 0; k < 4; k++) {
            const x = -LWd / 2 + 1.4 + k * 1.6;
            R.add(B(0.6, 1.8, 3.2, x, 0, -LDp / 2 + 2.0, steel));
            for (let l = 0; l < 3; l++)
              R.add(
                B(0.62, 0.18, 3.0, x, 0.3 + l * 0.55, -LDp / 2 + 2.0, toon([0x4f9a52, 0x6dbb72, 0x3f8a48][(k + l) % 3])),
                B(0.5, 0.03, 2.8, x, 0.62 + l * 0.55, -LDp / 2 + 2.0, glow(0xd48cff)),
              );
          }
          if (!real("planter_box_03", { w: 1.4 }, R.position.x + 4.4, R.position.z - 2.4, 0)) R.add(B(1.4, 0.5, 0.6, 4.4, 0, -2.4, toon(0x4f9a52)));
          const l = label("Vườn thủy canh · chạy nền", {
            kind: "sign",
            size: 0.3,
            color: T2.ui["--text"],
            plate: T2.ui["--card"] + "ee",
            edge: T2.ui["--gold"] + "88",
          });
          l.position.set(0, 3.4, 0);
          R.add(l);
          kit.yard.forEach((a) => (a.room = "yard"));
          kit.yard.forEach((a, i) => addAgent(T2, a, R, 1.0 + (i % 3) * 1.4, -0.4 + Math.floor(i / 3) * 1.4, true, 40 + i));
        },
        // the shuttle dock: the lobby; the courier waits by the hatch
        lobby(T2) {
          roomName("Bến tàu con thoi · sảnh", -4, Y + 3.6, dz0 + 5.5);
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(-4, Y + 0.6, dz0 + 4), zoom: 1.4 });
          WK.zones.push({ name: "Sảnh", x0: -10, z0: dz0, x1: 3.5, z1: dz1, y: Y });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, -1.5, dz1 - 1.2);
        },
      };
    },
  };
};
