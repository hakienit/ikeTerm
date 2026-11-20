// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";

// Draft M1 (docs/ui-sandbox/2026-11-17-office-layouts.html, "Thành phố bo mạch"), with live data: the office as a city
// on a motherboard. Each project is a big chip, its agents at work on its top under status lights, a worktree on each
// half of it with its name in silkscreen; gold traces run from every chip to the CPU in the middle, whose top under a
// hologram is the Monitor room. The I/O ports on the board's edge are the lobby, the BIOS chip beside them the PM's
// room, and the giant cooling fan where background sessions sit. A ramp of pins climbs to each chip's top; nobody
// walks off the board.
export default (kit) => {
  const { G, M, WK, addAgent, anchors, envModel, glow, hemi, keep, kitProp, label, makeCourier, realMat, scene, spots, tex, toon } = kit;
  return {
    name: "Thành phố bo mạch",
    env: ["utility_box_01"],
    layout({ T, plans, st, GAP }) {
      const SLOT = 3.2,
        WG = 1.0,
        GAPC = 2.4, // the walkway down a chip's middle
        CH = 1.4, // a chip's height
        PH = 2.2, // the CPU's
        CD = 7.4, // a chip's depth
        PER = 1.6,
        GX = 4, // between chips
        HUE = [0x5ad1ff, 0xf2c14e, 0xff8fb0, 0x7cf0b9, 0xb48aff, 0xff9a6b];
      const chips = plans.map((p, i) => {
        const wts = p.proj.worktrees.map((wt, j) => ({ wt, side: j % 2 ? 1 : -1, w: Math.max(1, wt.agents.length) * SLOT + 0.6 }));
        const half = (s) => wts.filter((g) => g.side === s).reduce((a, g) => a + g.w + WG, -WG);
        return { p, i, hue: HUE[i % HUE.length], wts, w: 2 * (Math.max(3, half(-1), half(1)) + 1.0) + GAPC, row: i % 2 ? 1 : -1 };
      });
      const cpu = { w: st.SW + 3, d: st.SD + 3 },
        rowW = (r) => chips.filter((c) => c.row === r).reduce((a, c) => a + c.w + GX, -GX);
      for (const r of [-1, 1]) {
        let x = -Math.max(0, rowW(r)) / 2;
        for (const c of chips.filter((cc) => cc.row === r)) {
          Object.assign(c, { x0: x, x1: x + c.w, z1: r < 0 ? -cpu.d / 2 - CH * PER - 4 : cpu.d / 2 + CH * PER + 4 + CD });
          c.z0 = c.z1 - CD;
          x += c.w + GX;
        }
      }
      const BW = Math.max(cpu.w + 40, rowW(-1) + 16, rowW(1) + 16, 60) / 2, // the board's half width
        zB = Math.min(-cpu.d / 2 - 8, ...chips.map((c) => c.z0 - 4)),
        zF = Math.max(cpu.d / 2 + PH * PER + 12, ...chips.map((c) => c.z1 + CH * PER + 3)) + 10;
      // ── helpers ──
      const add = (...m) => kit.world.add(...m);
      const mt = (c) => (typeof c === "number" ? toon(c) : c);
      const B = (w, h, d, x, y, z, c, ink = 0) => M(G.box, mt(c), [x, y + h / 2, z], [w, h, d], [0, 0, 0], ink);
      const walkOn = (m) => ((m.userData.walk = true), m);
      const black = toon(0x1c1f26),
        silver = toon(0xc9d0da),
        gold = glow(0xe8c25a),
        gl = glow(0xbfe6ff, { transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide });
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
      // silkscreen: white letters printed on a chip's top
      const silk = (text, w) =>
        keep(
          `boardSilk${text}`,
          () =>
            new THREE.MeshBasicMaterial({
              transparent: true,
              map: tex(256, 48, (g, cw, ch) => {
                g.clearRect(0, 0, cw, ch);
                g.fillStyle = "#e9edf2";
                g.font = `700 32px monospace`;
                g.textAlign = "center";
                g.fillText(text, cw / 2, 34);
              }),
            }),
        );
      const decks = [],
        stairs = [];
      // a chip: its black body on pins, the top walked, a ramp of pins up its front middle
      const chip = (x0, x1, z0, z1, h, rampW = 2.0) => {
        add(walkOn(B(x1 - x0, h, z1 - z0, (x0 + x1) / 2, 0, (z0 + z1) / 2, black)));
        add(walkOn(M(G.box, toon(0x2a2e38), [(x0 + x1) / 2, h + 0.01, (z0 + z1) / 2], [x1 - x0 - 0.3, 0.02, z1 - z0 - 0.3])));
        for (let x = x0 + 0.4; x < x1 - 0.2; x += 0.8)
          for (const z of [z0 - 0.15, z1 + 0.15]) if (Math.abs(x - (x0 + x1) / 2) > rampW / 2 + 0.3 || z < z0) add(B(0.3, 0.35, 0.3, x, 0, z, silver));
        decks.push({ x0, z0, x1, z1, y: h });
        const mx = (x0 + x1) / 2,
          len = h * PER,
          n = Math.round(h / 0.2);
        for (let s = 0; s < n; s++) add(walkOn(B(rampW, h / n, len / n + 0.02, mx, s * (h / n), z1 + len - (s + 0.5) * (len / n), silver)));
        stairs.push({ x0: mx - rampW / 2, z0: z1, x1: mx + rampW / 2, z1: z1 + len, y0: h, y1: 0, alongZ: true });
      };
      // ── inside the case: the dark floor far below, the case's walls; scenery ──
      scene.background = new THREE.Color(0x0b0f16);
      scene.fog = new THREE.Fog(0x0b0f16, 90, 220);
      hemi.color.setHex(0xbfe6ff);
      hemi.groundColor.setHex(0x0a1a12);
      {
        const bd = new THREE.Group();
        bd.add(M(G.box, toon(0x14181f), [0, -6, 0], [400, 0.2, 400]));
        // RAM sticks standing in their slots behind the board's back edge, a graphics card on the right
        for (let k = 0; k < 4; k++)
          bd.add(M(G.box, toon(0x1b5e3a), [-12 + k * 2.2, 5, zB - 4], [0.4, 10, 26]), M(G.box, toon(0x23232b), [-12 + k * 2.2, 0.4, zB - 4], [0.8, 0.8, 27]));
        bd.add(M(G.box, toon(0x2a2e38), [BW + 6, 3, 0], [3, 6, 40]), M(G.cyl, toon(0x3a3d46), [BW + 7.6, 3, -8], [2.6, 0.3, 2.6], [0, 0, Math.PI / 2]));
        kit.world.userData.backdrop = bd;
        add(bd);
      }
      // ── the board: green solder mask with fine traces, its edge, the gold traces to the CPU ──
      add(
        walkOn(
          M(
            G.box,
            toon(0xffffff, {
              map: tex(
                64,
                64,
                (g) => {
                  g.fillStyle = "#1f5b3a";
                  g.fillRect(0, 0, 64, 64);
                  g.strokeStyle = "#2f7a50";
                  g.lineWidth = 1;
                  for (let k = 0; k < 10; k++) {
                    g.beginPath();
                    g.moveTo((k * 13) % 64, 0);
                    g.lineTo((k * 13) % 64, 20 + (k % 3) * 10);
                    g.lineTo(((k * 13) % 64) + 12, 34 + (k % 3) * 10);
                    g.lineTo(((k * 13) % 64) + 12, 64);
                    g.stroke();
                  }
                  g.fillStyle = "#c9a24a";
                  for (let k = 0; k < 8; k++) g.fillRect((k * 23) % 64, (k * 37) % 64, 2, 2);
                },
                [(2 * BW) / 6, (zF - zB) / 6],
              ),
            }),
            [0, -0.4, (zB + zF) / 2],
            [2 * BW, 0.8, zF - zB],
          ),
        ),
      );
      for (const c of chips) {
        const cx = (c.x0 + c.x1) / 2,
          from = c.row < 0 ? c.z1 + CH * PER : c.z0,
          to = c.row < 0 ? -cpu.d / 2 : cpu.d / 2 + PH * PER;
        for (const dx of [-0.9, 0, 0.9]) add(B(0.18, 0.02, Math.abs(to - from), cx + dx, 0.005, (from + to) / 2, gold));
        add(B(Math.abs(cx), 0.02, 0.18, cx / 2, 0.006, to + (c.row < 0 ? -0.3 : 0.3), gold));
      }
      // capacitors and resistors along the board's sides
      for (let k = 0; k < 16; k++) {
        const x = (k % 2 ? 1 : -1) * (BW - 3 - (k % 3) * 1.6),
          z = zB + 4 + ((k * 7.3) % Math.max(4, zF - zB - 22)); // clear of the BIOS chip and the fan at the front
        if (k % 3) add(M(G.cyl, toon([0x3a5f9a, 0x2a2e38][k % 2]), [x, 0.9, z], [0.6, 1.8, 0.6]), M(G.cyl, silver, [x, 1.82, z], [0.6, 0.04, 0.6]));
        else add(B(1.0, 0.4, 0.4, x, 0, z, toon(0xc9a679)));
      }
      // ── the CPU in the middle: its heat spreader, the Monitor room on top, the hologram over it ──
      chip(-cpu.w / 2, cpu.w / 2, -cpu.d / 2, cpu.d / 2, PH, 2.4);
      add(M(G.box, silver, [0, PH + 0.02, 0], [cpu.w - 1.2, 0.02, cpu.d - 1.2]));
      for (const [r, y] of [
        [3.4, PH + 5],
        [2.6, PH + 6.6],
      ])
        add(walkOn(M(G.tor, glow(0x5ad1ff, { transparent: true, opacity: 0.55 }), [0, y, -cpu.d / 2 + 1.6], [r, r, r], [Math.PI / 2, 0, 0])));
      add(M(G.plane, silk("CPU · Monitor", 4), [0, PH + 0.04, cpu.d / 2 - 0.5], [5, 0.9, 1], [-Math.PI / 2, 0, 0]));
      sign("CPU · Monitor", 0, PH + 4.0, cpu.d / 2, "#5ad1ff");
      for (const c of chips) chip(c.x0, c.x1, c.z0, c.z1, CH);
      // ── the BIOS chip at the front left: the PM's room on its top ──
      const bios = { x0: -BW + 4, x1: -BW + 11, z0: zF - 13, z1: zF - 13 + 6 };
      chip(bios.x0, bios.x1, bios.z0, bios.z1, CH, 1.8);
      {
        const { x0: ax, x1: bx, z0: az, z1: bz } = bios,
          mx = (ax + bx) / 2,
          mz = (az + bz) / 2;
        for (const [a, b] of [
          [ax + 0.2, mx - 1.0],
          [mx + 1.0, bx - 0.2],
        ])
          add(B(b - a, 1.0, 0.05, (a + b) / 2, CH, bz - 0.1, gl));
        add(B(1.6, 0.74, 0.8, mx, CH, az + 1.0, toon(0xe9edf2), 0.02));
        add(M(G.plane, silk("BIOS", 2), [ax + 1.4, CH + 0.04, az + 0.5], [2.4, 0.5, 1], [-Math.PI / 2, 0, 0]));
        sign("Phòng PM · BIOS", mx, CH + 2.6, bz);
        const g = new THREE.Group();
        g.position.set(mx, CH, mz);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3(0, 0, bz - 0.9 - mz);
        WK.zones.push({ name: "Phòng PM", x0: ax, z0: az, x1: bx, z1: bz, y: CH });
      }
      const fan = { x: BW - 9, z: zF - 9, w: 12, d: 8 };
      return {
        lobbyX: -BW + 14,
        stationX: -st.SW / 2,
        stationY: PH,
        stationZ: 0,
        room: () => null,
        yardX: fan.x,
        yardZ: fan.z,
        yardW: fan.w,
        yardD: fan.d,
        yardName: "Quạt tản nhiệt",
        open: true,
        street: false,
        dir: [0.55, 0.85, 1.0],
        pmFace: 0,
        stationFloor: (w, d) => toon(0x9aa3ad),
        decks,
        stairs,
        // off the board's edge: nobody walks there
        blocked: () => [
          { x0: -500, z0: -500, x1: 500, z1: zB },
          { x0: -500, z0: zF, x1: 500, z1: 500 },
          { x0: -500, z0: zB, x1: -BW, z1: zF },
          { x0: BW, z0: zB, x1: 500, z1: zF },
        ],
        rooms() {
          let look = 0;
          for (const c of chips) {
            const name = c.p.proj.name,
              hx = "#" + new THREE.Color(c.hue).lerp(new THREE.Color(0xffffff), 0.3).getHexString(),
              cx = (c.x0 + c.x1) / 2,
              za = c.z0 + 1.4; // at the back of the top, facing the front
            for (const s of [-1, 1]) {
              let x = cx + s * (GAPC / 2);
              for (const g of c.wts.filter((gg) => gg.side === s)) ((g.xa = s < 0 ? x - g.w + 0.3 + SLOT / 2 : x + 0.3 + SLOT / 2), (x += s * (g.w + WG)));
            }
            for (const g of c.wts) {
              const { wt, xa } = g,
                n = Math.max(1, wt.agents.length),
                C2 = new THREE.Group();
              C2.position.set(xa, CH, za);
              add(C2);
              C2.userData.wt = wt.name;
              anchors.set(wt.name, C2);
              wt.agents.forEach((a) => ((a.branch = wt.branch), (a.room = name)));
              wt.agents.forEach((a, k) => {
                a.helperAt = (q) => (q === 0 ? [1.6, 0] : [((q - 1) % 3) * 1.1 - 1.1, 1.5 + 1.15 * Math.floor((q - 1) / 3)]);
                addAgent(T, a, C2, k * SLOT, 0, false, look + k * 5);
                // a status light post behind each desk
                add(
                  M(G.cyl, silver, [xa + k * SLOT - 1.0, CH + 1.4, c.z0 + 0.4], [0.05, 2.8, 0.05]),
                  M(G.sph, glow(c.hue), [xa + k * SLOT - 1.0, CH + 2.85, c.z0 + 0.4], [0.16, 0.16, 0.16]),
                );
              });
              look += 4;
              // the worktree's name printed on the chip in silkscreen
              add(M(G.plane, silk(`${wt.name}`, 4), [xa + ((n - 1) * SLOT) / 2, CH + 0.04, c.z1 - 0.5], [Math.min(g.w, 5), 0.8, 1], [-Math.PI / 2, 0, 0]));
              sign(`${wt.name}  ·  ${wt.branch}`, xa + ((n - 1) * SLOT) / 2, CH + 3.2, za - 0.8);
              wt.ports.forEach(([port, cmd], pi) => {
                const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                l.position.set(xa - 1.2, CH + 1.6 - pi * 0.5, za);
                kit.world.add(l);
              });
            }
            const cat = kitProp(T, "pet");
            cat.position.set(c.x0 + 1.0, CH, c.z1 - 0.9);
            add(cat);
            roomName(name, cx, CH + 4.6, (c.z0 + c.z1) / 2, hx);
            kit.roomCenters.push({ name, pos: new THREE.Vector3(cx, CH + 0.6, c.z1 - 1.0), zoom: Math.min(1.5, 24 / c.w) });
            WK.zones.push({ name, x0: c.x0, z0: c.z0, x1: c.x1, z1: c.z1, y: CH });
            spots.set(name, {
              coffee: new THREE.Vector3(c.x1 - 1.2, CH, c.z1 - 1.0),
              cat: new THREE.Vector3(c.x0 + 1.6, CH, c.z1 - 0.9),
              catObj: cat,
              sofa: [new THREE.Vector3(cx - 0.6, CH, c.z1 - 1.1), new THREE.Vector3(cx + 0.6, CH, c.z1 - 1.1)],
            });
          }
          WK.zones.push({ name: "Lối đi", x0: -BW, z0: cpu.d / 2 + PH * PER, x1: BW, z1: cpu.d / 2 + PH * PER + GAP, y: 0 });
        },
        // the cooling fan: a square frame, the blades, the hub; background sessions sit in its breeze
        yard(T2, R, LWd, LDp) {
          const fz = -LDp / 2 + 0.6;
          R.add(B(7.2, 7.2, 0.6, 0, 0, fz, toon(0x23232b)));
          R.add(M(G.cyl, toon(0x3a3d46), [0, 3.6, fz + 0.3], [1.0, 0.3, 1.0], [Math.PI / 2, 0, 0]));
          for (let k = 0; k < 7; k++) {
            const a = (k / 7) * Math.PI * 2,
              bl = M(G.box, toon(0x5a6273), [Math.cos(a) * 1.9, 3.6 + Math.sin(a) * 1.9, fz + 0.35], [2.6, 0.9, 0.05]);
            bl.rotation.z = a;
            R.add(bl);
          }
          const l = label("Quạt tản nhiệt · chạy nền", {
            kind: "sign",
            size: 0.3,
            color: T2.ui["--text"],
            plate: T2.ui["--card"] + "ee",
            edge: T2.ui["--gold"] + "88",
          });
          l.position.set(0, 7.8, fz);
          R.add(l);
          kit.yard.forEach((a) => (a.room = "yard"));
          kit.yard.forEach((a, i) => addAgent(T2, a, R, -3.6 + (i % 4) * 2.4, 1.6 + Math.floor(i / 4) * 1.4, true, 40 + i));
        },
        // the I/O ports on the board's front edge: the lobby; the courier waits by them
        lobby(T2) {
          const x0 = -BW + 13,
            z = zF - 1.6;
          for (const [dx, w, h, c] of [
            [0, 2.4, 1.6, silver],
            [3.0, 2.4, 1.6, silver],
            [6.2, 2.8, 2.2, toon(0x3a3d46)],
            [9.6, 2.2, 1.2, toon(0x3a5f9a)],
          ])
            add(B(w, h, 2.4, x0 + dx, 0, z, c), B(w * 0.7, h * 0.4, 0.05, x0 + dx, h * 0.3, z + 1.23, toon(0x0b0f16)));
          roomName("Cổng I/O · sảnh", x0 + 5, 3.6, z - 3);
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(x0 + 5, 0.6, z - 4), zoom: 1.4 });
          WK.zones.push({ name: "Sảnh", x0: x0 - 2, z0: z - 8, x1: x0 + 12, z1: zF, y: 0 });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, x0 + 6, z - 3.4);
        },
      };
    },
  };
};
