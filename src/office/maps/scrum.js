// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";

// Draft IT6 (docs/ui-sandbox/2026-11-17-office-layouts.html, "Phòng Scrum"), with live data: a bright Agile team room
// round its sprint board. The board fills the back wall: TO DO, DOING, REVIEW, DONE and BLOCKED, and every agent has a
// card in the column of its state, moved as the state changes. A project is a team area marked out in coloured tape on
// the oak floor, its bench of desks inside and a screen on a stand with its kanban or burn-down; a worktree is one side
// of the bench. In front: the stand-up circle with its build light (green, amber when someone waits for you, red when
// someone is stuck), the CI/CD desk with build screens as the Monitor room, the PM's glass office. The door and
// reception are at the back left, a wall of sticky notes beside them; the retro corner with beanbags, where background
// sessions sit, is at the back right. Teams sit in two rows, behind and in front of the aisle; the room grows with them.
export default (kit) => {
  const { G, M, WK, addAgent, anchors, envModel, glow, hemi, kitProp, label, makeCourier, realMat, scene, spots, tex, toon } = kit;
  return {
    name: "Phòng Scrum",
    env: ["potted_plant_04", "modern_ceiling_lamp_01", "drawer_cabinet", "wall_clock"],
    layout({ T, plans, st, GAP }) {
      const STEP = 2.35,
        SUB = 1.5,
        LEAD = 1.0,
        BENCH = 1.9,
        PAIRD = LEAD + BENCH + LEAD + 1.4,
        GAPH = 2.2,
        H = 3.0,
        BOARD = 2.2, // the strip in front of the sprint board
        HUE = [0x7c7cf5, 0x2bb7a3, 0xf59e42, 0xe5669a, 0x4f8cff, 0xb8c24a];
      const slots = (wt) => {
        let x = 0;
        const at = wt.agents.map(() => {
          const here = x;
          x += STEP + SUB; // a seat beside every agent, whether its helper is there or not: no rebuild for it
          return here;
        });
        return [...at, Math.max(STEP, x)];
      };
      // a team area in its own frame: the bench along x from 0, a screen on a stand past its end; tape round it all
      const teams = plans.map((p, i) => {
        const wts = p.proj.worktrees,
          sides = wts.map((wt, j) => ({ wt, at: slots(wt), back: j % 2 === 1, z: 0.6 + Math.floor(j / 2) * PAIRD + LEAD + (j % 2 ? BENCH : 0) })),
          w = Math.max(...sides.map((s) => s.at.at(-1))),
          d = Math.ceil(wts.length / 2) * PAIRD - 1.4;
        return { p, i, hue: HUE[i % HUE.length], sides, w, d, fw: w + 2.8, fd: d + 1.2, row: i % 2 ? "front" : "back" };
      });
      const back = teams.filter((h) => h.row === "back"),
        front = teams.filter((h) => h.row === "front"),
        rowW = (l) => l.reduce((a, h) => a + h.fw, 0) + GAPH * Math.max(0, l.length - 1),
        deep = (l) => Math.max(0, ...l.map((h) => h.fd)),
        LOBW = 8, // the door and reception at the back left
        RETW = 8, // the retro corner at the back right
        PMW = 6.6, // the PM's office at the front left
        STANDW = 7, // the stand-up circle
        MONW = st.SW + 1.0, // the CI/CD desk at the front right
        W = Math.max(LOBW + rowW(back) + RETW + 3, PMW + STANDW + rowW(front) + MONW + 4, 30),
        x0 = -W / 2,
        x1 = W / 2,
        Db = Math.max(BOARD + deep(back) + 1.4, 9),
        Df = Math.max(deep(front) + 2.2, st.SD + 1.4, 8.6),
        zB = -Db,
        zF = GAP + Df,
        D = zF - zB,
        zc = (zB + zF) / 2;
      {
        let x = x0 + LOBW + 1.2 + (W - LOBW - RETW - 2.4 - rowW(back)) / 2;
        for (const h of back) (Object.assign(h, { ox: x, oz: -1.0 - h.fd }), (x += h.fw + GAPH));
        x = x0 + PMW + STANDW + 1.2 + (W - PMW - STANDW - MONW - 2.4 - rowW(front)) / 2;
        for (const h of front) (Object.assign(h, { ox: x, oz: GAP + 1.0 }), (x += h.fw + GAPH));
      }
      // ── helpers ──
      const add = (...m) => kit.world.add(...m);
      const mt = (c) => (typeof c === "number" ? toon(c) : c);
      const B = (w, h, d, x, y, z, c, ink = 0) => M(G.box, mt(c), [x, y + h / 2, z], [w, h, d], [0, 0, 0], ink);
      const steel = toon(0x2b2b33),
        oak = toon(0xdcc7a3),
        gl = glow(0xcfe6ff, { transparent: true, opacity: 0.2, depthWrite: false, side: THREE.DoubleSide }),
        wallM = (len) => realMat("plaster", len, H);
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
      const plant = (x, z) => real("potted_plant_04", { h: 1.3 }, x, z, x + z);
      /** Coloured tape on the floor round a rectangle. */
      const tape = (p, ax, az, bx, bz, hue) => {
        const m = toon(hue);
        p.add(B(bx - ax, 0.01, 0.08, (ax + bx) / 2, 0.005, az, m), B(bx - ax, 0.01, 0.08, (ax + bx) / 2, 0.005, bz, m));
        p.add(B(0.08, 0.01, bz - az, ax, 0.005, (az + bz) / 2, m), B(0.08, 0.01, bz - az, bx, 0.005, (az + bz) / 2, m));
      };
      /** A screen on a stand: its picture drawn by `draw` on a 256 × 144 canvas. */
      const screenStand = (p, x, z, ry, w, key, draw) => {
        const g = new THREE.Group();
        g.position.set(x, 0, z);
        g.rotation.y = ry;
        p.add(g);
        g.add(B(1.0, 0.05, 0.6, 0, 0, 0, steel), M(G.cyl, steel, [0, 0.6, 0], [0.04, 1.2, 0.04]), B(w + 0.12, w * 0.56 + 0.12, 0.08, 0, 1.2, 0, 0x16161d));
        g.add(
          M(
            G.plane,
            kit.keep(key, () => new THREE.MeshBasicMaterial({ map: tex(256, 144, draw) })),
            [0, 1.26 + (w * 0.56) / 2, 0.05],
            [w, w * 0.56, 1],
          ),
        );
      };
      const kanban = (g, w, h) => {
        g.fillStyle = "#f4f1ea";
        g.fillRect(0, 0, w, h);
        ["#9aa3ad", "#7c7cf5", "#f5a524", "#3ecf8e"].forEach((c, k) => {
          g.fillStyle = "#e3ded4";
          g.fillRect(6 + k * 63, 6, 57, h - 12);
          g.fillStyle = c;
          for (let n = 0; n < 4 - (k % 3); n++) g.fillRect(10 + k * 63, 14 + n * 30, 49, 24);
        });
      };
      const burn = (g, w, h) => {
        g.fillStyle = "#14161c";
        g.fillRect(0, 0, w, h);
        g.strokeStyle = "#3a3f4c";
        g.lineWidth = 2;
        g.beginPath();
        g.moveTo(20, 20);
        g.lineTo(w - 20, h - 20);
        g.stroke();
        g.strokeStyle = "#5ad1ff";
        g.lineWidth = 4;
        g.beginPath();
        g.moveTo(20, 20);
        [
          [60, 34],
          [100, 40],
          [140, 70],
          [180, 84],
          [220, 116],
        ].forEach(([x, y]) => g.lineTo(x, y));
        g.stroke();
      };
      // ── the mood and the shell: oak planks, white walls, pendant lamps ──
      scene.background = new THREE.Color(0x1d2029);
      scene.fog = new THREE.Fog(0x1d2029, 70, 140);
      hemi.color.setHex(0xffffff);
      hemi.groundColor.setHex(0xc8ccd6);
      // light oak: the planks' photograph is a dark walnut, so a copy of its material is lifted (the copy shares the maps)
      const oakFloor = kit.keep(`scrumOak${Math.round(W)}x${Math.round(D)}`, () => {
        const m = realMat("floor", W, D).clone();
        m.color.setRGB(1.9, 1.7, 1.45);
        return m;
      });
      add(M(G.box, oakFloor, [0, -0.05, zc], [W, 0.1, D]), B(W + 0.6, 0.15, D + 0.6, 0, -0.25, zc, 0x8d8a84));
      add(B(W + 0.4, H, 0.3, 0, 0, zB - 0.15, wallM(W)), B(0.3, H, D + 0.3, x0 - 0.15, 0, zc, wallM(D)));
      add(M(G.plane, wallM(D), [x1, H / 2, zc], [D, H, 1], [0, -Math.PI / 2, 0]), M(G.plane, wallM(W), [0, H / 2, zF], [W, H, 1], [0, Math.PI, 0]));
      add(M(G.plane, realMat("ceiling", W, D), [0, H, zc], [W, D, 1], [Math.PI / 2, 0, 0]));
      // ── the sprint board across the back wall: a canvas drawn again when a state changes (status, below) ──
      const BW = Math.min(W - LOBW - RETW - 2, 34),
        bx = (x0 + LOBW + x1 - RETW) / 2,
        board = document.createElement("canvas");
      board.width = 2048;
      board.height = 480;
      const boardTex = new THREE.CanvasTexture(board);
      boardTex.colorSpace = THREE.SRGBColorSpace;
      boardTex.anisotropy = 8;
      add(B(BW + 0.2, 2.0, 0.06, bx, 0.75, zB + 0.03, 0xdfe2e8));
      const boardMesh = M(G.plane, new THREE.MeshBasicMaterial({ map: boardTex }), [bx, 1.75, zB + 0.08], [BW, 1.9, 1]);
      boardMesh.userData.noBatch = true; // it is drawn again
      add(boardMesh);
      const COLS = [
          ["TO DO", "#9aa3ad"],
          ["DOING", "#7c7cf5"],
          ["REVIEW", "#f5a524"],
          ["DONE", "#3ecf8e"],
          ["BLOCKED", "#ef4444"],
        ],
        colOf = { busy: 1, shell: 1, waiting: 2, idle: 3, stuck: 4 },
        hueOf = Object.fromEntries(teams.map((h) => [h.p.proj.name, "#" + new THREE.Color(h.hue).lerp(new THREE.Color(0xffffff), 0.55).getHexString()]));
      let drawn = "";
      const drawBoard = (cards) => {
        const sig = JSON.stringify(cards);
        if (sig === drawn) return false;
        drawn = sig;
        const g = board.getContext("2d"),
          cw = board.width / 5;
        g.fillStyle = "#eceef3";
        g.fillRect(0, 0, board.width, board.height);
        COLS.forEach(([name, c], k) => {
          g.fillStyle = c;
          g.fillRect(k * cw + 6, 6, cw - 12, 52);
          g.fillStyle = "#fff";
          g.font = `800 34px "${kit.FONT}", sans-serif`;
          g.fillText(name, k * cw + 22, 44);
          g.fillStyle = "#d6d9e0";
          g.fillRect((k + 1) * cw - 2, 66, 2, board.height - 72);
          const mine = cards.filter((x) => x[2] === k),
            per = 3,
            rows = 6,
            shown = mine.slice(0, per * rows - (mine.length > per * rows ? 1 : 0));
          shown.forEach(([text, hue], n) => {
            const x = k * cw + 12 + (n % per) * ((cw - 24) / per),
              y = 72 + Math.floor(n / per) * 66,
              w = (cw - 24) / per - 8;
            g.save();
            g.translate(x + w / 2, y + 28);
            g.rotate((((n * 7) % 5) - 2) * 0.02);
            g.fillStyle = hue;
            g.fillRect(-w / 2, -28, w, 56);
            g.fillStyle = "#23232b";
            g.font = `600 22px "${kit.FONT}", sans-serif`;
            g.fillText(String(text).slice(0, 14), -w / 2 + 8, 6);
            g.restore();
          });
          if (shown.length < mine.length) {
            g.fillStyle = "#23232b";
            g.font = `700 24px "${kit.FONT}", sans-serif`;
            g.fillText(`+${mine.length - shown.length}`, k * cw + cw - 70, board.height - 18);
          }
        });
        boardTex.needsUpdate = true;
        return true;
      };
      const TODO = [
        ["thiết kế bản tối", "#e3e6ea", 0],
        ["đo GPU WebKit", "#e3e6ea", 0],
        ["port vào app", "#e3e6ea", 0],
      ];
      drawBoard(TODO);
      // ── the left wall: the door and reception at the back, the sticky notes further on ──
      for (let k = 0; k < 24; k++)
        add(
          B(
            0.03,
            0.36,
            0.36,
            x0 + 0.02,
            1.1 + Math.floor(k / 6) * 0.45,
            -0.4 - (k % 6) * 0.45 - (Math.floor(k / 6) % 2) * 0.1,
            [0xfff3b0, 0xffd1dc, 0xc9f0d8, 0xcfe0ff][(k * 5) % 4],
          ),
        );
      // ── the PM's glass office at the front left ──
      {
        const ax = x0 + 0.4,
          bx2 = ax + PMW,
          az = GAP + 0.8,
          bz = Math.min(zF - 0.6, GAP + 6.8),
          mx = (ax + bx2) / 2,
          mz = (az + bz) / 2,
          door = bx2 - 1.2;
        add(B(bx2 - ax, 0.012, bz - az, mx, 0, mz, 0xc9b48f));
        for (const [a, b] of [
          [ax, door - 0.7],
          [door + 0.7, bx2],
        ])
          add(B(b - a, H - 0.2, 0.05, (a + b) / 2, 0, az, gl), B(b - a, 0.08, 0.08, (a + b) / 2, H - 0.2, az, steel));
        add(B(0.05, H - 0.2, bz - az, bx2, 0, mz, gl), B(0.08, 0.08, bz - az, bx2, H - 0.2, mz, steel));
        add(B(1.6, 0.72, 0.8, mx, 0, bz - 1.2, oak, 0.02));
        real("drawer_cabinet", { h: 1.1 }, ax + 0.5, bz - 0.6, Math.PI / 2);
        sign(kit.world, "Phòng PM", mx, 2.8, az);
        const g = new THREE.Group();
        g.position.set(mx, 0, mz);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3(door - mx, 0, az + 1.1 - mz);
        WK.zones.push({ name: "Phòng PM", x0: ax, z0: az, x1: bx2, z1: bz });
      }
      // ── the stand-up circle with its build light ──
      const sx0 = x0 + PMW + 0.8 + STANDW / 2,
        sz0 = GAP + 1.0 + Math.min(STANDW, Df - 1.4) / 2,
        lamps = [];
      {
        add(M(new THREE.RingGeometry(2.7, 2.85, 48), glow(0x23232b, { side: THREE.DoubleSide }), [sx0, 0.012, sz0], [1, 1, 1], [-Math.PI / 2, 0, 0]));
        for (let k = 0; k < 7; k++) {
          const a = (k / 7) * Math.PI * 2;
          for (const s of [-1, 1]) {
            const f = M(
              G.sph,
              toon(0x9aa3ad),
              [sx0 + Math.cos(a) * 2.2 + Math.sin(a) * s * 0.16, 0.02, sz0 + Math.sin(a) * 2.2 - Math.cos(a) * s * 0.16],
              [0.12, 0.015, 0.22],
            );
            f.rotation.y = -a + Math.PI / 2;
            add(f);
          }
        }
        add(M(G.cyl, steel, [sx0, 0.05, sz0], [0.3, 0.1, 0.3]), M(G.cyl, steel, [sx0, 0.85, sz0], [0.05, 1.6, 0.05]));
        for (const [c, y] of [
          [0xef4444, 2.3],
          [0xf5a524, 1.95],
          [0x3ecf8e, 1.6],
        ]) {
          const l = M(G.sph, toon(c), [sx0, y, sz0], [0.17, 0.17, 0.17]);
          l.userData.noBatch = true; // lit by state
          l.userData.on = glow(c);
          l.userData.off = toon(new THREE.Color(c).multiplyScalar(0.35).getHex());
          add(l);
          lamps.push(l);
        }
        sign(kit.world, "Vòng stand-up · đèn build", sx0, 2.8, sz0);
        WK.zones.push({ name: "Vòng stand-up", x0: sx0 - 3, z0: sz0 - 3, x1: sx0 + 3, z1: sz0 + 3 });
      }
      // ── the CI/CD desk at the front right: build screens on stands behind the Monitor desks (buildStation) ──
      const mx0 = x1 - 0.5 - MONW;
      add(B(MONW, 0.012, st.SD + 0.4, mx0 + MONW / 2, 0, GAP + 0.8 + st.SD / 2, 0x4a4f5c));
      const retro = { x: x1 - 0.4 - RETW / 2, z: zB + 0.4 + (Db - 1.6) / 2, w: RETW, d: Db - 1.6 };
      return {
        lobbyX: x0,
        stationX: mx0 + 0.5,
        stationZ: GAP + 0.8 + st.SD / 2,
        room: () => null,
        yardX: retro.x,
        yardZ: retro.z,
        yardW: retro.w,
        yardD: retro.d,
        yardName: "Góc retro",
        open: true,
        ceiling: H,
        pmFace: Math.PI,
        // the sprint board's cards and the build light follow the agents' states
        status(list) {
          const cards = [...TODO];
          for (const it of list)
            if (!it.data.helper && !it.inYard && it.room && hueOf[it.room]) cards.push([it.data.name, hueOf[it.room], colOf[it.status] ?? 3]);
          drawBoard(cards);
          const stuck = cards.some((c) => c[2] === 4),
            waits = cards.some((c) => c[2] === 2);
          lamps.forEach((l, k) => (l.material = (k === 0 ? stuck : k === 1 ? !stuck && waits : !stuck && !waits) ? l.userData.on : l.userData.off));
        },
        rooms() {
          let look = 0;
          const cat = kitProp(T, "pet");
          cat.position.set(sx0 + 3.6, 0, GAP / 2 + 0.2);
          add(cat);
          for (const h of teams) {
            const pg = new THREE.Group();
            pg.position.set(h.ox, 0, h.oz);
            add(pg);
            const hx = "#" + new THREE.Color(h.hue).lerp(new THREE.Color(0xffffff), 0.35).getHexString();
            tape(pg, 0, 0, h.fw, h.fd, h.hue);
            roomName(pg, h.p.proj.name, 0.6, 2.7, 0.4, hx);
            screenStand(pg, h.fw - 1.0, h.fd / 2, -Math.PI / 2 + 0.3, 1.6, h.i % 2 ? "scrumBurn" : "scrumKanban", h.i % 2 ? burn : kanban);
            kit.roomCenters.push({
              name: h.p.proj.name,
              pos: new THREE.Vector3(h.ox + h.fw / 2, 0.6, h.oz + h.fd / 2),
              zoom: Math.min(1.5, 30 / Math.max(h.fw, h.fd)),
            });
            WK.zones.push({ name: h.p.proj.name, x0: h.ox, z0: h.oz, x1: h.ox + h.fw, z1: h.oz + h.fd });
            for (const s of h.sides) {
              const C2 = new THREE.Group(),
                span = s.at.at(-1) - STEP;
              C2.position.set(0.6 + STEP / 2 + (s.back ? span : 0), 0, s.z);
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
              sign(pg, `${s.wt.name}  ·  ${s.wt.branch}`, 0.6 + h.w / 2, 2.3, s.z + (s.back ? 0.6 : -0.6));
              s.wt.ports.forEach(([port, cmd], pi) => {
                const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                l.position.set(0.1, 1.6 - pi * 0.5, s.z);
                pg.add(l);
              });
            }
            for (let j = 0; j < Math.ceil(h.sides.length / 2); j++)
              if (h.sides.length > j * 2 + 1) {
                const dz = 0.6 + j * PAIRD + LEAD + BENCH / 2;
                pg.add(B(h.w - 0.4, 0.34, 0.05, 0.6 + h.w / 2, 0.73, dz, 0xe6e8ec));
              }
            for (let j = 0; j < Math.ceil(h.sides.length / 2); j++)
              real("modern_ceiling_lamp_01", { h: 0.7 }, h.ox + 0.6 + h.w / 2, h.oz + 0.6 + j * PAIRD + LEAD + BENCH / 2, 0, H - 0.7);
            spots.set(h.p.proj.name, {
              coffee: new THREE.Vector3(retro.x + retro.w / 2 - 1.0, 0, retro.z - retro.d / 2 + 0.9),
              cat: cat.position.clone().add(new THREE.Vector3(0, 0, 0.6)),
              catObj: cat,
              sofa: [new THREE.Vector3(retro.x - 1.2, 0, retro.z + 0.6), new THREE.Vector3(retro.x + 0.6, 0, retro.z + 0.6)],
            });
          }
          for (const [x, z] of [
            [x0 + 0.7, zF - 0.7],
            [x1 - 0.7, -0.8],
            [x0 + LOBW + 0.4, zB + 0.6],
          ])
            plant(x, z);
          WK.zones.push({ name: "Lối đi", x0, z0: 0, x1, z1: GAP });
        },
        // the retro corner at the back right: beanbags, a low cabinet with a game console, background sessions
        yard(T2, R, LWd, LDp) {
          const px = R.position.x,
            pz = R.position.z;
          add(B(LWd, 0.012, LDp, px, 0, pz, 0x8d9ab0));
          for (const [dx, dz, c] of [
            [1.8, -1.0, 0x7c7cf5],
            [-0.4, -2.0, 0xf5a524],
            [2.6, 1.0, 0x3ecf8e],
          ])
            add(M(G.sph, toon(c), [px + dx, 0.34, pz + dz], [0.62, 0.36, 0.62]), M(G.sph, toon(c), [px + dx, 0.62, pz + dz - 0.3], [0.4, 0.3, 0.32]));
          add(B(1.4, 0.6, 0.5, x1 - 0.7, 0, pz - LDp / 2 + 1.2, 0x2f3b3a, 0.02), B(0.06, 0.9, 1.6, x1 - 0.1, 1.0, pz - LDp / 2 + 1.2, 0x16161d));
          add(B(0.3, 0.06, 0.2, x1 - 0.7, 0.6, pz - LDp / 2 + 1.2, 0xf1ece4));
          const l = label("Góc retro · chạy nền", {
            kind: "sign",
            size: 0.3,
            color: T2.ui["--text"],
            plate: T2.ui["--card"] + "ee",
            edge: T2.ui["--gold"] + "88",
          });
          l.position.set(0, 2.6, 0);
          R.add(l);
          kit.yard.forEach((a) => (a.room = "yard"));
          kit.yard.forEach((a, i) => addAgent(T2, a, R, -2.0 + (i % 3) * 1.5, 0.4 + Math.floor(i / 3) * 1.3, true, 40 + i));
        },
        // the door and reception at the back left
        lobby(T2) {
          const ax = x0,
            bx2 = x0 + LOBW,
            mx = (ax + bx2) / 2,
            lz1 = Math.min(-0.8, zB + 7.4),
            lz = (zB + lz1) / 2;
          add(
            B(0.1, 2.4, 2.0, x0 + 0.05, 0, zB + 1.6, 0x3a3d46),
            B(0.12, 2.3, 1.8, x0 + 0.07, 0, zB + 1.6, glow(0xcfe6ff, { transparent: true, opacity: 0.35, depthWrite: false })),
          );
          const logo = new THREE.Mesh(
            G.plane,
            new THREE.MeshBasicMaterial({
              map: tex(512, 160, (g, w, h) => {
                g.fillStyle = T2.ui["--card"];
                g.fillRect(0, 0, w, h);
                g.fillStyle = T2.ui["--acc"];
                g.fillRect(28, 44, 72, 72);
                g.fillStyle = "#fff";
                g.font = `800 30px ui-monospace, monospace`;
                g.fillText(">_", 42, 92);
                g.font = `800 52px "${kit.FONT}", sans-serif`;
                g.fillText("ikeTerm", 124, 84);
                g.fillStyle = "#ffffffaa";
                g.font = `500 22px "${kit.FONT}", sans-serif`;
                g.fillText("agents at work", 126, 120);
              }),
            }),
          );
          logo.scale.set(3.0, 0.95, 1);
          logo.position.set(x0 + 0.02, 1.9, lz + 1.6);
          logo.rotation.y = Math.PI / 2;
          add(logo);
          add(
            B(0.8, 1.05, 2.6, mx, 0, lz, oak, 0.02),
            B(0.95, 0.06, 2.8, mx, 1.05, lz, 0xfbfaf7),
            B(0.04, 0.4, 2.6, mx + 0.42, 0.45, lz, toon(new THREE.Color(T2.ui["--acc"]).getHex())),
          );
          real("wall_clock", { w: 0.45 }, mx, zB + 0.05, 0, 2.3);
          roomName(kit.world, "Cửa vào · lễ tân", mx, 2.8, lz);
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(mx + 1.6, 0.6, lz), zoom: 1.5 });
          WK.zones.push({ name: "Sảnh", x0: ax, z0: zB, x1: bx2, z1: lz1 });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, mx + 1.8, lz + 1.2);
        },
      };
    },
  };
};
