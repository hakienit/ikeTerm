// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";

// Draft IT8 (docs/ui-sandbox/2026-11-17-office-layouts.html, "Team làm từ xa"), built as a place, with live data: a team
// working from home, seen as the grid of a video call. Each agent is a tile, a corner of a home with its own walls,
// window and things, the agent at the desk facing the camera at the front, subagents pinned in the tile's corner;
// a worktree is a row of tiles, a project a block of rows under its name. The column on the right, the home server
// rack, is the Monitor room; the reception tile is the lobby, the PM's own tile beside it, and the café and balcony
// tiles are where background sessions sit. One walks the gaps between the tiles.
export default (kit) => {
  const { G, M, WK, addAgent, anchors, envModel, glow, hemi, keep, kitProp, label, makeCourier, realMat, scene, spots, tex, toon } = kit;
  return {
    name: "Team làm từ xa",
    env: ["potted_plant_01", "potted_plant_04", "steel_frame_shelves_03", "ArmChair_01", "CoffeeCart_01"],
    layout({ T, plans, st, GAP }) {
      const TW = 4.4, // a tile's width
        TD = 4.4, // its depth
        TH = 2.6,
        GX = 0.9, // between two tiles in a row
        GZ = 2.4, // between two rows: the walk in front of a row
        BG = 4, // between two blocks
        HUE = [0x7c7cf5, 0x2bb7a3, 0xf59e42, 0xe5669a, 0x4f8cff, 0x8fb83a],
        WALL = [0xf1e4c8, 0xdfe8ef, 0xe8d6d0, 0xdde8d6, 0xece4f2, 0xf4ecdc, 0xd8e2ea];
      const blocks = plans.map((p, i) => {
        const wts = p.proj.worktrees,
          cols = Math.max(1, ...wts.map((wt) => wt.agents.length));
        return { p, i, hue: HUE[i % HUE.length], wts, w: cols * (TW + GX) - GX, d: wts.length * (TD + GZ) };
      });
      // the blocks side by side in rows of the call's grid, the server column on the right
      const ROW = Math.max(40, ...blocks.map((b) => b.w + 2));
      {
        let x = 0,
          z = 0,
          rowD = 0;
        for (const b of blocks) {
          if (x > 0 && x + b.w > ROW) ((z += rowD + BG), (x = 0), (rowD = 0));
          Object.assign(b, { x0: x, z0: -z - b.d });
          x += b.w + BG;
          rowD = Math.max(rowD, b.d);
        }
      }
      const gw = Math.max(...blocks.map((b) => b.x0 + b.w), 10),
        sh = -gw / 2 - (st.SW + BG) / 2;
      for (const b of blocks) ((b.x0 += sh), (b.x1 = b.x0 + b.w), (b.z1 = b.z0 + b.d));
      const zTop = Math.min(-st.SD - 2, ...blocks.map((b) => b.z0)) - 2,
        mx0 = sh + gw + BG, // the server column
        x0 = sh - 3,
        x1 = mx0 + st.SW + 3,
        zF = GAP + 12;
      // ── helpers ──
      const add = (...m) => kit.world.add(...m);
      const mt = (c) => (typeof c === "number" ? toon(c) : c);
      const B = (w, h, d, x, y, z, c, ink = 0) => M(G.box, mt(c), [x, y + h / 2, z], [w, h, d], [0, 0, 0], ink);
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
      const winM = keep(
        "remoteWin",
        () =>
          new THREE.MeshBasicMaterial({
            userData: { amb: "window" },
            map: tex(16, 32, (g) => {
              const gr = g.createLinearGradient(0, 0, 0, 32);
              gr.addColorStop(0, "#8fc4ff");
              gr.addColorStop(1, "#e6f4ff");
              g.fillStyle = gr;
              g.fillRect(0, 0, 16, 32);
            }),
          }),
      );
      // a tile: a corner of someone's home, open at the front where the camera is; a bezel and a name tag
      let seed = 0;
      const tile = (x, z, c, name) => {
        const k = seed++,
          wall = toon(WALL[k % WALL.length]),
          floor = k % 2 ? realMat("floor", TW, TD) : realMat("carpet", TW, TD);
        add(M(G.box, floor, [x, 0.01, z], [TW, 0.02, TD]));
        add(B(TW, TH, 0.12, x, 0, z - TD / 2 + 0.06, wall), B(0.12, TH, TD, x - TW / 2 + 0.06, 0, z, wall), B(0.12, TH, TD, x + TW / 2 - 0.06, 0, z, wall));
        // something of its own on the back wall: a window, a shelf, a poster; a plant or a lamp in its corner
        if (k % 3 === 0) add(B(1.6, 1.2, 0.04, x - 0.6, 1.2, z - TD / 2 + 0.14, winM));
        else if (k % 3 === 1) real("steel_frame_shelves_03", { h: 1.8 }, x - TW / 2 + 0.6, z - TD / 2 + 0.4, 0);
        else add(B(1.0, 1.3, 0.03, x + 0.8, 1.1, z - TD / 2 + 0.14, toon([0xe5484d, 0x4f8cff, 0xf2c14e][k % 3])));
        if (k % 2) real("potted_plant_04", { h: 1.1 }, x + TW / 2 - 0.5, z - TD / 2 + 0.5);
        // the call's bezel round the tile, lit in the block's colour when someone speaks; the name tag at its foot
        add(
          B(TW, 0.06, 0.06, x, TH, z + TD / 2, glow(c)),
          B(0.06, TH, 0.06, x - TW / 2, 0, z + TD / 2, glow(c)),
          B(0.06, TH, 0.06, x + TW / 2, 0, z + TD / 2, glow(c)),
        );
        if (name) sign(name, x - TW / 2 + 1.0, 0.5, z + TD / 2 + 0.05);
      };
      // ── the call's background: a dark room, the grid's gaps lit faintly ──
      scene.background = new THREE.Color(0x14161c);
      scene.fog = new THREE.Fog(0x14161c, 90, 200);
      hemi.color.setHex(0xffffff);
      hemi.groundColor.setHex(0x2a2e36);
      add(M(G.box, toon(0x23262e), [(x0 + x1) / 2, -0.05, (zTop + zF) / 2], [x1 - x0, 0.1, zF - zTop]));
      // ── the server column on the right: the Monitor room, racks behind it ──
      for (let k = 0; k < 5; k++) {
        const rx = mx0 + 1 + k * (st.SW / 5);
        add(B(1.1, 2.4, 0.9, rx + 0.5, 0, zTop + 1.0, toon(0x2f3340)));
        for (let l = 0; l < 6; l++) add(B(0.7, 0.05, 0.02, rx + 0.5, 0.3 + l * 0.34, zTop + 1.46, glow((k + l) % 2 ? 0x3ecf8e : 0x5ad1ff)));
      }
      sign("Tủ server ở nhà · Monitor", mx0 + st.SW / 2, 3.6, -st.SD / 2 + 1, "#5ad1ff");
      // ── the front row of tiles: reception, the PM's tile ──
      const fz = GAP + 1.0 + TD / 2;
      tile(x0 + 3 + TW / 2, fz, 0xf2c14e, null);
      tile(x0 + 3 + TW * 1.5 + GX, fz, 0x7cf0b9, "PM");
      {
        const px = x0 + 3 + TW * 1.5 + GX,
          g = new THREE.Group();
        add(B(1.4, 0.74, 0.7, px, 0, fz - 0.6, toon(0x8a5f3c), 0.02));
        g.position.set(px, 0, fz);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3(0, 0, 1.2);
        WK.zones.push({ name: "Phòng PM", x0: px - TW / 2, z0: fz - TD / 2, x1: px + TW / 2, z1: fz + TD / 2 });
        sign("Phòng PM", px, TH + 0.6, fz + TD / 2);
      }
      const cafe = { x: mx0 + st.SW / 2, z: fz, w: TW * 2 + GX, d: TD };
      return {
        lobbyX: x0 + 3,
        stationX: mx0,
        stationZ: -st.SD / 2 - 0.4,
        room: () => null,
        yardX: cafe.x,
        yardZ: cafe.z,
        yardW: cafe.w,
        yardD: cafe.d,
        yardName: "Quán cà phê · ban công",
        open: true,
        street: false,
        dir: [0.22, 0.6, 1],
        pmFace: 0,
        stationFloor: (w, d) => realMat("floor", w, d),
        blocked: () => [
          { x0: -500, z0: -500, x1: 500, z1: zTop },
          { x0: -500, z0: zF, x1: 500, z1: 500 },
          { x0: -500, z0: zTop, x1: x0, z1: zF },
          { x0: x1, z0: zTop, x1: 500, z1: zF },
        ],
        rooms() {
          let look = 0;
          for (const b of blocks) {
            const name = b.p.proj.name,
              hx = "#" + new THREE.Color(b.hue).lerp(new THREE.Color(0xffffff), 0.3).getHexString();
            b.wts.forEach((wt, j) => {
              const tz = b.z0 + j * (TD + GZ) + TD / 2,
                C2 = new THREE.Group();
              C2.position.set(b.x0 + TW / 2, 0, tz - 0.4); // in each tile, at the desk, facing the camera
              add(C2);
              C2.userData.wt = wt.name;
              anchors.set(wt.name, C2);
              wt.agents.forEach((a) => ((a.branch = wt.branch), (a.room = name)));
              wt.agents.forEach((a, k) => {
                tile(b.x0 + TW / 2 + k * (TW + GX), tz, b.hue, a.name ?? "");
                // subagents pinned in the tile's front corners, then in front of it
                a.helperAt = (q) => (q === 0 ? [1.5, 1.0] : q === 1 ? [-1.5, 1.0] : [((q - 2) % 3) * 1.1 - 1.1, 2.6 + 0.0 * Math.floor((q - 2) / 3)]);
                addAgent(T, a, C2, k * (TW + GX), 0, false, look + k * 5);
              });
              look += 4;
              sign(`${wt.name}  ·  ${wt.branch}`, b.x0 + b.w / 2, TH + 0.9, tz - TD / 2);
              wt.ports.forEach(([port, cmd], pi) => {
                const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                l.position.set(b.x0 - 0.6, 1.6 - pi * 0.5, tz);
                kit.world.add(l);
              });
            });
            const cat = kitProp(T, "pet");
            cat.position.set(b.x0 + TW / 2 + 1.0, 0, b.z0 + TD - 0.6);
            add(cat);
            roomName(name, b.x0 + b.w / 2, TH + 2.6, b.z0 + b.d / 2, hx);
            kit.roomCenters.push({ name, pos: new THREE.Vector3(b.x0 + b.w / 2, 0.6, b.z0 + TD + GZ / 2), zoom: Math.min(1.5, 24 / Math.max(b.w, b.d)) });
            WK.zones.push({ name, x0: b.x0 - 0.5, z0: b.z0, x1: b.x1 + 0.5, z1: b.z1 });
            spots.set(name, {
              coffee: new THREE.Vector3(b.x1 + 1.2, 0, b.z0 + TD + 1.0),
              cat: new THREE.Vector3(b.x0 + TW / 2 + 1.0, 0, b.z0 + TD + 0.4),
              catObj: cat,
              sofa: [new THREE.Vector3(b.x0 + b.w / 2 - 0.6, 0, b.z1 - 1.0), new THREE.Vector3(b.x0 + b.w / 2 + 0.6, 0, b.z1 - 1.0)],
            });
          }
          WK.zones.push({ name: "Lối đi", x0, z0: 0, x1, z1: GAP });
        },
        // the café and balcony tiles: a coffee cart, armchairs, a railing with the sky beyond
        yard(T2, R, LWd, LDp) {
          const wx = R.position.x,
            wz = R.position.z;
          tile(wx - (TW + GX) / 2, wz, 0xff9a6b, null);
          tile(wx + (TW + GX) / 2, wz, 0x7cf0b9, null);
          real("CoffeeCart_01", { h: 1.1 }, wx - (TW + GX) / 2 - 1.0, wz - 1.2, 0);
          real("ArmChair_01", { h: 0.9 }, wx + (TW + GX) / 2 - 0.9, wz - 0.8, 0.4);
          R.add(B(TW - 0.6, 0.9, 0.05, (TW + GX) / 2, 0, -TD / 2 + 0.6, toon(0x3a3d46)));
          const l = label("Cà phê · ban công · chạy nền", {
            kind: "sign",
            size: 0.3,
            color: T2.ui["--text"],
            plate: T2.ui["--card"] + "ee",
            edge: T2.ui["--gold"] + "88",
          });
          l.position.set(0, TH + 0.8, TD / 2);
          R.add(l);
          kit.yard.forEach((a) => (a.room = "yard"));
          kit.yard.forEach((a, i) => addAgent(T2, a, R, -3.2 + (i % 4) * 2.1, 0.6, true, 40 + i));
        },
        // the reception tile: the lobby; the courier waits in front of it
        lobby(T2) {
          const lx = x0 + 3 + TW / 2;
          add(B(2.6, 1.0, 0.7, lx, 0, fz - 0.8, toon(0xf4f1ea), 0.02));
          roomName("Ô lễ tân · sảnh", lx, TH + 1.8, fz);
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(lx, 0.6, fz + TD / 2 + 1.0), zoom: 1.4 });
          WK.zones.push({ name: "Sảnh", x0: lx - TW / 2, z0: fz - TD / 2, x1: lx + TW / 2, z1: zF });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, lx + 1.0, fz + TD / 2 + 1.2);
        },
      };
    },
  };
};
