// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";

// Draft T (docs/ui-sandbox/2026-11-17-office-layouts.html, "Bản đồ metro"), built as a place, with live data: the office
// drawn as a metro map printed across a plaza, life-size. Each project is a line in its colour running out from the
// interchange in the middle (the Monitor room); each worktree a station on it, a raised platform with its agents at
// desks facing the front, subagents in front of them; little trains wait between stations. The terminus at the front
// is the lobby, its station office the PM's room; the grey depot branch at the back is where background sessions wait.
export default (kit) => {
  const { G, M, WK, addAgent, anchors, envModel, glow, hemi, keep, kitProp, label, makeCourier, realMat, scene, spots, tex, toon } = kit;
  return {
    name: "Bản đồ metro",
    env: ["potted_plant_01", "planter_box_02"],
    layout({ T, plans, st, GAP }) {
      const SLOT = 3.2,
        PD = 6.4, // a platform's depth
        PH = 0.3, // its height: a step up from the map
        SG = 7, // between two stations: track, and a train waiting
        ROWD = 12, // between two lines
        LW = 1.4, // a line's width on the map
        HUE = [0xe5484d, 0x2f7fd8, 0x2bb76a, 0xf2a33a, 0x9d5bd2, 0x1fb7c9];
      const lines = plans.map((p, i) => {
        const sts = p.proj.worktrees.map((wt) => ({ wt, w: Math.max(1, wt.agents.length) * SLOT + 2.4 }));
        return { p, i, hue: HUE[i % HUE.length], sts, s: i % 2 ? 1 : -1, r: Math.floor(i / 2) };
      });
      const rows = Math.max(1, ...lines.map((l) => l.r + 1)),
        IW = st.SW + 3,
        ID = Math.max(st.SD + 3, (rows - 1) * ROWD + PD + 2); // the interchange spans every line
      for (const l of lines) {
        l.z = (l.r - (rows - 1) / 2) * ROWD;
        let x = IW / 2 + SG;
        for (const s of l.sts) {
          const a = x,
            b = x + s.w;
          Object.assign(s, { x0: l.s < 0 ? -b : a, x1: l.s < 0 ? -a : b, z0: l.z - PD / 2, z1: l.z + PD / 2 });
          x = b + SG;
        }
        l.end = x;
      }
      const HX = Math.max(IW / 2 + 30, ...lines.map((l) => l.end + 4)), // the plaza's half width
        zT = ID / 2 + 12, // the terminus
        zD = -ID / 2 - 10, // the depot
        zB = zD - 8,
        zF = zT + 12;
      // ── helpers ──
      const add = (...m) => kit.world.add(...m);
      const mt = (c) => (typeof c === "number" ? toon(c) : c);
      const B = (w, h, d, x, y, z, c, ink = 0) => M(G.box, mt(c), [x, y + h / 2, z], [w, h, d], [0, 0, 0], ink);
      const walkOn = (m) => ((m.userData.walk = true), m);
      const white = toon(0xf4f1ea);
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
      // a station: a white platform a step up, a rim in its line's colour
      const decks = [];
      const platform = (x0, x1, z0, z1, c) => {
        add(walkOn(B(x1 - x0, PH, z1 - z0, (x0 + x1) / 2, 0, (z0 + z1) / 2, white)));
        decks.push({ x0, z0, x1, z1, y: PH });
        for (const [x, z, w, d] of [
          [(x0 + x1) / 2, z0 + 0.1, x1 - x0, 0.2],
          [(x0 + x1) / 2, z1 - 0.1, x1 - x0, 0.2],
          [x0 + 0.1, (z0 + z1) / 2, 0.2, z1 - z0],
          [x1 - 0.1, (z0 + z1) / 2, 0.2, z1 - z0],
        ])
          add(B(w, 0.04, d, x, PH, z, toon(c)));
      };
      const train = (x, z, c, along = "x") => {
        const g = new THREE.Group();
        g.position.set(x, 0, z);
        if (along === "z") g.rotation.y = Math.PI / 2;
        for (const k of [-1, 0, 1]) {
          g.add(M(G.box, toon(c), [k * 1.7, 0.75, 0], [1.6, 1.1, 1.0]), M(G.box, glow(0xdff0ff), [k * 1.7, 0.95, 0.51], [1.2, 0.35, 0.02]));
        }
        add(g);
      };
      // ── the plaza printed as the map: pale paper with a faint grid ──
      scene.background = new THREE.Color(0xdfe6ee);
      scene.fog = new THREE.Fog(0xdfe6ee, 120, 260);
      hemi.color.setHex(0xffffff);
      hemi.groundColor.setHex(0xd9d4c8);
      add(
        walkOn(
          M(
            G.box,
            toon(0xffffff, {
              map: tex(
                64,
                64,
                (g) => {
                  g.fillStyle = "#f4f1e8";
                  g.fillRect(0, 0, 64, 64);
                  g.strokeStyle = "#e3ded2";
                  g.strokeRect(0.5, 0.5, 63, 63);
                },
                [HX / 2, (zF - zB) / 4],
              ),
            }),
            [0, -0.1, (zB + zF) / 2],
            [2 * HX, 0.2, zF - zB],
          ),
        ),
      );
      // the lines: a band of colour from the interchange to the end, the trunk through the interchange to the terminus
      for (const l of lines) add(B(l.end - IW / 2, 0.02, LW, (l.s * (l.end + IW / 2)) / 2, 0.005, l.z, toon(l.hue)));
      add(B(LW, 0.02, zT - ID / 2, -2, 0.006, (zT + ID / 2) / 2, toon(0x3a3d46)), B(LW, 0.02, -zD - ID / 2, 2, 0.006, (zD - ID / 2) / 2, toon(0x9aa3ad)));
      // ── the interchange: the Monitor room on a platform ringed in every line's colour ──
      platform(-IW / 2, IW / 2, -ID / 2, ID / 2, 0x3a3d46);
      lines.forEach((l, k) => add(B(IW + 0.6 + k * 0.4, 0.03, 0.12, 0, 0.005, -ID / 2 - 0.3 - k * 0.2, toon(l.hue))));
      sign("Ga trung chuyển · Monitor", 0, 4.4, ID / 2, "#5ad1ff");
      // ── the stations, the trains waiting between them, the roundels ──
      for (const l of lines) {
        l.sts.forEach((s, j) => {
          platform(s.x0, s.x1, s.z0, s.z1, l.hue);
          const rx = l.s < 0 ? s.x1 + SG / 2 : s.x0 - SG / 2;
          if (j % 2 === 0) train(rx, l.z, l.hue);
          add(
            M(G.cyl, toon(0x3a3d46), [s.x0 + 0.6, 1.3, s.z1 - 0.5], [0.06, 2.6, 0.06]),
            M(G.cyl, toon(l.hue), [s.x0 + 0.6, 2.7, s.z1 - 0.5], [0.45, 0.08, 0.45], [Math.PI / 2, 0, 0]),
          );
        });
      }
      // ── the terminus at the front (the lobby), its station office (the PM's room) ──
      platform(-9, 9, zT - 3.2, zT + 3.2, 0x3a3d46);
      {
        const ax = 11,
          bx = 18,
          az = zT - 3.2,
          bz = zT + 3.2,
          mx = (ax + bx) / 2,
          mz = (az + bz) / 2,
          door = ax + 1.2,
          gl = glow(0xcfe6ff, { transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide });
        for (const [a, b] of [
          [ax, door - 0.6],
          [door + 0.6, bx],
        ])
          add(B(b - a, 2.6, 0.06, (a + b) / 2, 0, az, gl), B(b - a, 0.1, 0.12, (a + b) / 2, 2.6, az, toon(0x3a3d46)));
        add(B(0.06, 2.6, bz - az, bx, 0, mz, gl), B(bx - ax, 2.6, 0.06, mx, 0, bz, gl), B(0.06, 2.6, bz - az, ax, 0, mz, gl));
        add(B(1.6, 0.74, 0.8, mx + 0.6, 0, bz - 1.0, white, 0.02));
        real("potted_plant_01", { h: 1.2 }, bx - 0.6, az + 0.6);
        sign("Phòng PM · văn phòng ga", mx, 3.2, az);
        const g = new THREE.Group();
        g.position.set(mx, 0, mz);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3(door - mx, 0, az + 1.0 - mz);
        WK.zones.push({ name: "Phòng PM", x0: ax, z0: az, x1: bx, z1: bz });
      }
      return {
        lobbyX: -9,
        stationX: -st.SW / 2,
        stationY: PH,
        stationZ: 0,
        room: () => null,
        yardX: 8,
        yardZ: zD,
        yardW: 14,
        yardD: 6,
        yardName: "Depot",
        open: true,
        street: false,
        dir: [0.15, 1, 0.8],
        pmFace: Math.PI,
        stationFloor: (w, d) => white,
        decks,
        // off the map's edge: nobody walks there
        blocked: () => [
          { x0: -500, z0: -500, x1: 500, z1: zB },
          { x0: -500, z0: zF, x1: 500, z1: 500 },
          { x0: -500, z0: zB, x1: -HX, z1: zF },
          { x0: HX, z0: zB, x1: 500, z1: zF },
        ],
        rooms() {
          let look = 0;
          for (const l of lines) {
            const name = l.p.proj.name,
              hx = "#" + new THREE.Color(l.hue).lerp(new THREE.Color(0xffffff), 0.25).getHexString();
            for (const s of l.sts) {
              const { wt } = s,
                n = Math.max(1, wt.agents.length),
                za = s.z0 + 1.4,
                C2 = new THREE.Group();
              C2.position.set((s.x0 + s.x1) / 2 - ((n - 1) * SLOT) / 2, PH, za);
              add(C2);
              C2.userData.wt = wt.name;
              anchors.set(wt.name, C2);
              wt.agents.forEach((a) => ((a.branch = wt.branch), (a.room = name)));
              wt.agents.forEach((a, k) => {
                a.helperAt = (q) => (q === 0 ? [1.6, 0] : [((q - 1) % 3) * 1.1 - 1.1, 1.5 + 1.1 * Math.floor((q - 1) / 3)]);
                addAgent(T, a, C2, k * SLOT, 0, false, look + k * 5);
              });
              look += 4;
              sign(`${wt.name}  ·  ${wt.branch}`, (s.x0 + s.x1) / 2, PH + 2.8, za - 0.8);
              wt.ports.forEach(([port, cmd], pi) => {
                const lb = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                lb.position.set(s.x0 + 0.3, PH + 1.6 - pi * 0.5, za);
                kit.world.add(lb);
              });
            }
            const first = l.sts[0],
              cat = kitProp(T, "pet");
            cat.position.set(l.s < 0 ? first.x1 - 1 : first.x0 + 1, PH, first.z1 - 0.8);
            add(cat);
            const xs = l.sts.flatMap((s) => [s.x0, s.x1]);
            roomName(`${name}`, (Math.min(...xs) + Math.max(...xs)) / 2, 4.2, l.z, hx);
            kit.roomCenters.push({
              name,
              pos: new THREE.Vector3((first.x0 + first.x1) / 2, PH + 0.6, first.z1 - 0.9),
              zoom: Math.min(1.5, 30 / (Math.max(...xs) - Math.min(...xs))),
            });
            WK.zones.push({ name, x0: Math.min(...xs), z0: l.z - PD / 2, x1: Math.max(...xs), z1: l.z + PD / 2 });
            spots.set(name, {
              coffee: new THREE.Vector3(first.x1 - 1.4, PH, first.z1 - 1.4),
              cat: new THREE.Vector3(l.s < 0 ? first.x1 - 1.6 : first.x0 + 1.6, PH, first.z1 - 0.8),
              catObj: cat,
              sofa: [
                new THREE.Vector3((first.x0 + first.x1) / 2 - 0.6, PH, first.z1 - 0.9),
                new THREE.Vector3((first.x0 + first.x1) / 2 + 0.6, PH, first.z1 - 0.9),
              ],
            });
          }
          WK.zones.push({ name: "Lối đi", x0: -HX, z0: ID / 2, x1: HX, z1: ID / 2 + GAP });
        },
        // the depot: grey sidings, trains parked; background sessions wait by them
        yard(T2, R, LWd, LDp) {
          for (const dz of [-1.8, 1.8]) R.add(B(LWd, 0.02, 0.9, 0, 0.005, dz, toon(0x9aa3ad)));
          const g = new THREE.Group();
          for (const [dx, dz] of [
            [-3.4, -1.8],
            [2.6, 1.8],
          ])
            for (const k of [-1, 0, 1]) g.add(M(G.box, toon(0x9aa3ad), [dx + k * 1.7, 0.75, dz], [1.6, 1.1, 1.0]));
          R.add(g);
          const lb = label("Depot · chạy nền", {
            kind: "sign",
            size: 0.3,
            color: T2.ui["--text"],
            plate: T2.ui["--card"] + "ee",
            edge: T2.ui["--gold"] + "88",
          });
          lb.position.set(0, 2.6, 0);
          R.add(lb);
          kit.yard.forEach((a) => (a.room = "yard"));
          kit.yard.forEach((a, i) => addAgent(T2, a, R, -4.8 + (i % 5) * 2.2, 0, true, 40 + i));
        },
        // the terminus: the lobby; the courier waits on its platform
        lobby(T2) {
          add(
            M(G.cyl, toon(0x3a3d46), [-6, 1.6, zT + 2.6], [0.08, 3.2, 0.08]),
            M(G.cyl, toon(0xe5484d), [-6, 3.3, zT + 2.6], [0.7, 0.1, 0.7], [Math.PI / 2, 0, 0]),
          );
          roomName("Ga đầu tuyến · sảnh", 0, 4.0, zT);
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(-3, PH + 0.6, zT), zoom: 1.4 });
          WK.zones.push({ name: "Sảnh", x0: -9, z0: zT - 3.2, x1: 9, z1: zT + 3.2 });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, 3, zT + 0.6);
        },
      };
    },
  };
};
