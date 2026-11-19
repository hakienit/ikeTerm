// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";

// Draft D (docs/ui-sandbox/2026-11-17-office-layouts.html, "Mặt bằng kiến trúc"), with live data: a light, calm office
// along one corridor, like an architect's model. The corridor is the aisle every map shares (0 < z < GAP); a project is
// a glass room off it, behind or in front, with its door on the corridor; inside, a worktree is one side of a table of
// desks. The lobby with the main door is at the corridor's head, the PM room beside it; the dark Monitor room with its
// screen wall and the terrace where background sessions sit in the open air are at the far end. Any number of projects
// fit: the rooms line the corridor and it grows.
export default (kit) => {
  const { G, M, WK, addAgent, anchors, envModel, glow, hemi, keep, label, makeCourier, plant, scene, spots, tex, toon } = kit;
  return {
    name: "Hành lang phòng kính",
    env: ["potted_plant_02", "modern_ceiling_lamp_01", "drawer_cabinet", "wall_clock", "outdoor_table_chair_set_01", "planter_box_02", "Ottoman_01"],
    layout({ T, plans, st, GAP }) {
      const STEP = 2.0, // seat to seat along a table
        SUB = 1.3, // a subagent's desk, beside its parent's
        LEAD = 1.0, // from a room's table area to its first row of sitters
        BENCH = 1.9, // two rows of desks back to back
        PAIRD = LEAD + BENCH + LEAD + 1.0,
        GAPH = 3.6, // between two rooms' tables: each room keeps 1.2 of floor round its tables, so the ends are walkable
        H = 3.4, // ceiling
        WH = 2.6, // the glass rooms' walls
        HUE = [0x7c7cf5, 0x2bb7a3, 0xf59e42, 0xe5669a, 0x4f8cff, 0xb8c24a];
      const slots = (wt) => {
        let x = 0;
        const at = wt.agents.map(() => {
          const here = x;
          x += STEP + 2 * SUB; // two seats beside every agent, whether its helpers are there or not: no rebuild for them
          return here;
        });
        return [...at, Math.max(STEP, x)];
      };
      const rooms = plans.map((p, i) => {
        const wts = p.proj.worktrees,
          sides = wts.map((wt, j) => ({ wt, at: slots(wt), back: j % 2 === 1, z: Math.floor(j / 2) * PAIRD + LEAD + (j % 2 ? BENCH : 0) })),
          w = Math.max(...sides.map((s) => s.at.at(-1)));
        return { p, hue: HUE[i % HUE.length], sides, w, d: Math.ceil(wts.length / 2) * PAIRD - 1.0 };
      });
      const back = rooms.filter((_, i) => i % 2 === 0),
        front = rooms.filter((_, i) => i % 2 === 1),
        rowW = (l) => l.reduce((a, h) => a + h.w + GAPH, 0),
        LBW = 10, // the corridor's head: PM room behind, lobby in front
        RBW = Math.max(st.SW + 1.6, 12), // its far end: Monitor room behind, terrace in front
        CW = Math.max(rowW(back), rowW(front), 14) + 2,
        W = LBW + CW + RBW,
        dBack = Math.max(st.SD + 1.6, 9, ...back.map((h) => h.d + 3)),
        dFront = Math.max(14, ...front.map((h) => h.d + 3)),
        x0 = -W / 2,
        x1 = W / 2,
        zB = -dBack,
        zF = GAP + dFront,
        D = zF - zB,
        zc = (zB + zF) / 2;
      let cx = x0 + LBW + GAPH / 2;
      for (const h of back) {
        h.x = cx;
        h.z = -1.4 - h.d;
        cx += h.w + GAPH;
      }
      cx = x0 + LBW + GAPH / 2;
      for (const h of front) {
        h.x = cx;
        h.z = GAP + 1.4;
        cx += h.w + GAPH;
      }
      // ── helpers ──
      const add = (...m) => kit.world.add(...m);
      const mt = (c) => (typeof c === "number" ? toon(c) : c);
      const B = (w, h, d, x, y, z, c, ink = 0) => M(G.box, mt(c), [x, y + h / 2, z], [w, h, d], [0, 0, 0], ink);
      const white = toon(0xfbfaf7),
        ink = toon(0x3a3a44),
        oak = toon(0xc9a77c),
        gl = glow(0x9fd4ef, { transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide });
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
      const palm = (x, z, k = 1.5) => {
        if (real("potted_plant_02", { h: 0.7 + k * 0.3 }, x, z, x + z)) return;
        const pl = plant(T);
        pl.scale.setScalar(0.75 + k * 0.2);
        pl.position.set(x, 0, z);
        add(pl);
      };
      /** A glass room from (ax, az) to (bx, bz): a white plinth, glass above it, a dark top edge as in the plan, a door gap. */
      const glassRoom = (ax, az, bx, bz, door, at, floor) => {
        add(B(bx - ax, 0.015, bz - az, (ax + bx) / 2, 0, (az + bz) / 2, floor));
        const pane = (x0p, z0p, x1p, z1p) => {
          const along = Math.hypot(x1p - x0p, z1p - z0p);
          if (along < 0.05) return;
          const w = x1p === x0p ? 0.08 : along,
            d = z1p === z0p ? 0.08 : along,
            mx = (x0p + x1p) / 2,
            mz = (z0p + z1p) / 2;
          add(B(w, 0.22, d, mx, 0, mz, white), B(w, WH - 0.4, d, mx, 0.22, mz, gl), B(w, 0.06, d, mx, WH - 0.18, mz, ink));
        };
        const side = (s, x0p, z0p, x1p, z1p) => {
          if (door !== s) return pane(x0p, z0p, x1p, z1p);
          if (x0p === x1p) {
            pane(x0p, z0p, x1p, at - 0.75);
            pane(x0p, at + 0.75, x1p, z1p);
          } else {
            pane(x0p, z0p, at - 0.75, z1p);
            pane(at + 0.75, z0p, x1p, z1p);
          }
        };
        side("n", ax, az, bx, az);
        side("s", ax, bz, bx, bz);
        side("w", ax, az, ax, bz);
        side("e", bx, az, bx, bz);
      };
      // ── the mood and the shell: white walls, a pale floor with the plan's grid, a white ceiling ──
      scene.background = new THREE.Color(0x23242a);
      scene.fog = new THREE.Fog(0x23242a, 70, 130);
      hemi.color.setHex(0xffffff);
      hemi.groundColor.setHex(0xd8d2c4);
      const grid = toon(0xffffff, {
        map: tex(
          128,
          128,
          (g) => {
            g.fillStyle = "#eeebe4";
            g.fillRect(0, 0, 128, 128);
            g.strokeStyle = "rgba(58,58,68,0.10)";
            g.lineWidth = 1;
            for (let i = 0; i <= 128; i += 32) {
              g.beginPath();
              g.moveTo(i, 0);
              g.lineTo(i, 128);
              g.moveTo(0, i);
              g.lineTo(128, i);
              g.stroke();
            }
          },
          [W / 4, D / 4],
        ),
      });
      add(B(W + 1.2, 0.9, D + 1.2, 0, -1.02, zc, 0x3a3a44), M(G.box, grid, [0, -0.05, zc], [W, 0.1, D]));
      add(B(W + 1.2, H, 0.3, 0, 0, zB - 0.15, white), B(0.3, H, D + 0.3, x0 - 0.15, 0, zc, white), B(W + 1.2, 0.12, 0.34, 0, H, zB - 0.17, ink));
      add(
        M(G.plane, white, [x1, H / 2, zc], [D, H, 1], [0, -Math.PI / 2, 0]),
        M(G.plane, white, [0, H / 2, zF], [W, H, 1], [0, Math.PI, 0]),
        M(G.plane, toon(0xf6f5f2), [0, H, zc], [W, D, 1], [Math.PI / 2, 0, 0]),
      );
      // the corridor itself: a pale runner down the middle, light strips over it
      add(B(W - 1, 0.012, GAP - 0.6, 0, 0, GAP / 2, 0xdcd6ca));
      for (let x = x0 + 2; x < x1 - 1; x += 5) add(M(G.plane, glow(0xffffff), [x, H - 0.03, GAP / 2], [3.4, 0.5, 1], [Math.PI / 2, 0, 0]));
      // windows along the back wall where no room stands against it, tinted by the time of day (kept and tagged)
      const winM = keep(
        "corridorWin",
        () =>
          new THREE.MeshBasicMaterial({
            userData: { amb: "window" },
            map: tex(64, 32, (g) => {
              const gr = g.createLinearGradient(0, 0, 0, 32);
              gr.addColorStop(0, "#a9d6ff");
              gr.addColorStop(1, "#eef8ff");
              g.fillStyle = gr;
              g.fillRect(0, 0, 64, 32);
            }),
          }),
      );
      for (let x = x0 + 1.5; x < x1 - RBW; x += 4.2) add(B(3.2, 1.4, 0.06, x + 1.6, 1.2, zB + 0.03, winM));
      // ── the Monitor room: dark, glass, with the screen wall, at the far end behind the corridor ──
      const sx = x1 - RBW + 0.8;
      glassRoom(sx - 0.3, -st.SD - 1.0, sx + st.SW + 0.3, -0.3, "s", sx + st.SW / 2, 0x2a3142);
      // ── the PM room at the corridor's head, behind ──
      {
        const ax = x0 + 0.5,
          bx = x0 + LBW - 1.0,
          az = Math.max(zB + 0.5, -8),
          bz = -0.3,
          mx = (ax + bx) / 2,
          mz = (az + bz) / 2,
          door = bx - 1.4;
        glassRoom(ax, az, bx, bz, "s", door, 0xe6e1d6);
        if (!real("Ottoman_01", { w: 0.8 }, ax + 1.0, mz - 0.6, 0.3))
          add(M(G.sph, toon(0x7f9bb5), [ax + 1.0, 0.3, mz - 0.6], [0.45, 0.3, 0.45], [0, 0, 0], 0.03));
        add(B(1.6, 0.72, 0.8, ax + 1.6, 0, az + 0.8, oak, 0.02), B(2.2, 1.2, 0.05, mx, 0.9, az + 0.05, 0xf4f1ea, 0.02));
        real("drawer_cabinet", { h: 1.2 }, bx - 0.5, az + 0.5);
        sign("Phòng PM", mx, 3.0, bz);
        const g = new THREE.Group();
        g.position.set(mx, 0, mz);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3(door - mx, 0, bz - 1.0 - mz); // just inside the door
        WK.zones.push({ name: "Phòng PM", x0: ax, z0: az, x1: bx, z1: bz });
      }
      const terrace = { x: x1 - RBW / 2, z: GAP + 4.6, w: RBW - 1.2, d: 7.6 };
      return {
        lobbyX: x0,
        stationX: sx,
        stationZ: -st.SD / 2 - 0.6,
        room: () => null,
        yardX: terrace.x,
        yardZ: terrace.z,
        yardW: terrace.w,
        yardD: terrace.d,
        yardName: "Sân hiên",
        open: true,
        ceiling: H,
        pmFace: 0, // out of the PM room's door, towards the corridor
        // the project rooms: glass, a floor in the team's colour, the door on the corridor, tables of two-screen desks
        rooms() {
          let look = 0;
          for (const h of rooms) {
            const isBack = h.z < 0,
              ax = h.x - 1.2,
              bx = h.x + h.w + 1.2,
              az = isBack ? h.z - 0.8 : GAP + 0.3,
              bz = isBack ? -0.3 : h.z + h.d + 0.8,
              rx = (ax + bx) / 2,
              rz = (az + bz) / 2,
              hx = "#" + new THREE.Color(h.hue).lerp(new THREE.Color(0xffffff), 0.35).getHexString();
            glassRoom(ax, az, bx, bz, isBack ? "s" : "n", rx, new THREE.Color(h.hue).lerp(new THREE.Color(0xeeebe4), 0.8).getHex());
            kit.roomCenters.push({ name: h.p.proj.name, pos: new THREE.Vector3(rx, 0.6, rz), zoom: Math.min(1.5, 30 / Math.max(bx - ax, bz - az)) });
            WK.zones.push({ name: h.p.proj.name, x0: ax, z0: az, x1: bx, z1: bz });
            roomName(h.p.proj.name, rx, 3.0, rz, hx);
            real("modern_ceiling_lamp_01", { h: 0.8 }, rx, rz, 0, H - 0.8);
            for (const s of h.sides) {
              const C2 = new THREE.Group(),
                span = s.at.at(-1) - STEP;
              C2.position.set(h.x + STEP / 2 + (s.back ? span : 0), 0, h.z + s.z);
              C2.rotation.y = s.back ? Math.PI : 0;
              add(C2);
              C2.userData.wt = s.wt.name;
              anchors.set(s.wt.name, C2);
              s.wt.agents.forEach((a) => ((a.branch = s.wt.branch), (a.room = h.p.proj.name)));
              s.wt.agents.forEach((a, k) => {
                a.helperAt = (j) => [1.65 + (j % 2) * SUB, j < 2 ? 0 : -1.25 * Math.floor(j / 2)]; // two beside, more behind
                addAgent(T, a, C2, s.at[k], 0, false, look + k * 5);
              });
              look += 4;
              sign(`${s.wt.name}  ·  ${s.wt.branch}`, h.x + h.w / 2, 2.2, h.z + s.z + (s.back ? 0.6 : -0.6));
              s.wt.ports.forEach(([port, cmd], pi) => {
                const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                l.position.set(h.x - 0.3, 1.6 - pi * 0.5, h.z + s.z);
                add(l);
              });
            }
            // the felt divider between the two sides of a table
            for (let j = 0; j < Math.floor(h.sides.length / 2); j++)
              add(
                B(
                  h.w - 0.4,
                  0.34,
                  0.04,
                  h.x + h.w / 2,
                  0.73,
                  h.z + j * PAIRD + LEAD + BENCH / 2,
                  toon(new THREE.Color(h.hue).lerp(new THREE.Color(0xeeebe4), 0.6).getHex()),
                ),
              );
            spots.set(h.p.proj.name, {
              coffee: new THREE.Vector3(terrace.x - terrace.w / 2 + 1.6, 0, terrace.z - 1.2),
              cat: new THREE.Vector3(x0 + 3, 0, GAP + 3),
              sofa: [new THREE.Vector3(terrace.x - 1.4, 0, terrace.z + 1.6), new THREE.Vector3(terrace.x + 0.4, 0, terrace.z + 1.6)],
            });
          }
          // plants at the corridor's ends
          palm(x0 + LBW - 0.4, GAP + 0.6);
          palm(x1 - RBW + 0.2, -0.6);
          WK.zones.push({ name: "Hành lang", x0, z0: 0, x1, z1: GAP });
        },
        // the terrace at the far end, in front: a deck in the open air, tables and planters
        yard(T2, R, LWd, LDp) {
          const px = R.position.x,
            pz = R.position.z;
          add(B(LWd, 0.04, LDp, px, 0, pz, 0xb08a5e));
          for (let k = 0; k < Math.floor(LDp / 0.4); k++) add(B(LWd, 0.005, 0.02, px, 0.045, pz - LDp / 2 + k * 0.4, 0x8a6a46));
          glassRoom(px - LWd / 2, pz - LDp / 2, px + LWd / 2, pz + LDp / 2, "n", px - LWd / 2 + 1.4, 0xb08a5e);
          (kit.world.userData.outdoor ??= []).push({ x0: px - LWd / 2, z0: pz - LDp / 2, x1: px + LWd / 2, z1: pz + LDp / 2 });
          if (!real("outdoor_table_chair_set_01", { w: 1.8 }, px + 1.2, pz - 0.6)) add(B(1.2, 0.72, 1.2, px + 1.2, 0, pz - 0.6, oak, 0.02));
          for (const dx of [-LWd / 2 + 0.6, LWd / 2 - 0.6])
            if (!real("planter_box_02", { w: 1.2 }, px + dx, pz + LDp / 2 - 0.6)) palm(px + dx, pz + LDp / 2 - 0.6, 1.2);
          const l = label("Sân hiên · chạy nền", {
            kind: "sign",
            size: 0.3,
            color: T2.ui["--text"],
            plate: T2.ui["--card"] + "ee",
            edge: T2.ui["--gold"] + "88",
          });
          l.position.set(0, 2.6, 0);
          R.add(l);
          kit.yard.forEach((a) => (a.room = "yard"));
          kit.yard.forEach((a, i) => addAgent(T2, a, R, -1.6 + (i % 3) * 1.6, 0.6 + Math.floor(i / 3) * 1.6, true, 40 + i));
        },
        // the lobby at the corridor's head, in front: the main door in the left wall, reception, the courier
        lobby(T2) {
          const lz0 = GAP + 0.3,
            lz = (lz0 + zF) / 2,
            dz = lz + 1.5;
          add(B(0.12, 2.6, 2.2, x0 + 0.06, 0, dz, glow(0xcfe6ff, { transparent: true, opacity: 0.35, depthWrite: false })));
          for (const s of [-1, 1]) add(B(0.2, 2.8, 0.14, x0 + 0.1, 0, dz + s * 1.2, ink));
          add(B(2.4, 0.015, 2.0, x0 + 1.4, 0, dz, 0x5b5670));
          add(B(0.8, 1.05, 2.6, x0 + 4.2, 0, lz - 1.2, white, 0.02), B(0.95, 0.06, 2.8, x0 + 4.2, 1.05, lz - 1.2, oak));
          real("wall_clock", { w: 0.5 }, x0 + 0.05, lz - 1.2, Math.PI / 2, 2.8);
          palm(x0 + LBW - 1.2, zF - 1.0);
          roomName("Sảnh · cửa chính", x0 + LBW / 2, 3.0, lz);
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(x0 + LBW / 2, 0.6, lz), zoom: 1.5 });
          WK.zones.push({ name: "Sảnh", x0, z0: lz0, x1: x0 + LBW, z1: zF });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, x0 + 6.2, lz + 0.6);
        },
      };
    },
  };
};
