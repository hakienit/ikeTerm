// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";

// Draft M10 (docs/ui-sandbox/2026-11-17-office-layouts.html, "Hành tinh tí hon"), with live data: a tiny planet in space,
// walked on its northern cap, flattened where the towns stand, its sides curving away below into seas and coasts. The
// station at the pole under an aurora is the Monitor room; round it each project is a town of houses in its colour, a
// worktree a square of desks in it facing the front, subagents in front of them. The spaceport at the cap's front edge
// is the lobby, the PM's dome house beside it, and the beach on the cap's rim where background sessions lie in the sun.
export default (kit) => {
  const { G, M, WK, addAgent, anchors, envModel, glow, hemi, keep, kitProp, label, makeCourier, realMat, scene, spots, tex, toon } = kit;
  return {
    name: "Hành tinh tí hon",
    env: ["potted_plant_01", "shrub_02", "planter_box_02"],
    layout({ T, plans, st, GAP }) {
      const SLOT = 3.2,
        BAYD = 5.4,
        R0 = Math.max(st.SW, st.SD) / 2 + 2.5, // the pole's station
        HUE = [0xe5669a, 0x4f8cff, 0xf2c14e, 0x2bb7a3, 0xb48aff, 0xff9a6b];
      const towns = plans.map((p, i) => {
        const wts = p.proj.worktrees,
          w = Math.max(10, Math.max(1, ...wts.map((wt) => wt.agents.length)) * SLOT + 3),
          d = 3.2 + wts.length * BAYD; // houses along the back, then the worktrees' squares
        return { p, i, hue: HUE[i % HUE.length], wts, w, d };
      });
      // the towns on a ring round the pole, spaced by their size; the front of the ring left for the spaceport
      const span = towns.reduce((a, t) => a + Math.max(t.w, t.d) + 6, 0),
        big = Math.max(10, ...towns.map((t) => Math.max(t.w, t.d))),
        Rt = Math.max(R0 + big / 2 + 6, span / (1.5 * Math.PI)),
        Rc = Rt + big * 0.75 + 12; // the cap's radius
      {
        let a = Math.PI * 1.75; // from the front right, round the back, to the front left
        const per = (1.5 * Math.PI) / Math.max(1, span);
        for (const t of towns) {
          const step = (Math.max(t.w, t.d) + 6) * per;
          a += step / 2;
          t.cx = Math.cos(a) * Rt;
          t.cz = -Math.sin(a) * Rt;
          a += step / 2;
          Object.assign(t, { x0: t.cx - t.w / 2, x1: t.cx + t.w / 2, z0: t.cz - t.d / 2, z1: t.cz + t.d / 2 });
        }
      }
      // ── helpers ──
      const add = (...m) => kit.world.add(...m);
      const mt = (c) => (typeof c === "number" ? toon(c) : c);
      const B = (w, h, d, x, y, z, c, ink = 0) => M(G.box, mt(c), [x, y + h / 2, z], [w, h, d], [0, 0, 0], ink);
      const walkOn = (m) => ((m.userData.walk = true), m);
      const prism = keep("planetPrism", () => new THREE.CylinderGeometry(1, 1, 1, 3).rotateY(Math.PI / 2).rotateZ(Math.PI / 2));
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
      // a little house: walls in a colour, a pitched roof of tiles, a lit window
      const house = (x, z, w, d, h, c) => {
        add(B(w, h, d, x, 0, z, toon(c)));
        // the same prism the outside's houses use: [width, a third of the rise up, depth / √3] gives a ridge along x
        const rise = 1.1;
        add(M(prism, toon(0xb5573a), [x, h + rise / 3, z], [w + 0.3, rise / 1.5, (d + 0.3) / 1.732]));
        add(B(0.5, 0.6, 0.02, x - w / 4, h * 0.45, z + d / 2 + 0.01, glow(0xffe6a8)), B(0.5, 0.6, 0.02, x + w / 4, h * 0.45, z + d / 2 + 0.01, glow(0xffe6a8)));
      };
      // ── space: stars, a sun; the planet's lower sides with its seas and coasts; scenery ──
      scene.background = new THREE.Color(0x050814);
      scene.fog = null;
      hemi.color.setHex(0xdfe8ff);
      hemi.groundColor.setHex(0x2a3a5a);
      const th = 0.85,
        Rp = Rc / Math.sin(th); // the planet's radius: its cap cut flat at y = 0 has radius Rc
      {
        const bd = new THREE.Group(),
          v = [];
        for (let k = 0; k < 900; k++) {
          const u = (k * 0.618034) % 1,
            t = (k * 0.754878) % 1,
            a = u * Math.PI * 2,
            ph = Math.acos(2 * t - 1);
          v.push(Math.sin(ph) * Math.cos(a) * 400, Math.cos(ph) * 400, Math.sin(ph) * Math.sin(a) * 400);
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute("position", new THREE.Float32BufferAttribute(v, 3));
        bd.add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0xffffff, size: 1.6, sizeAttenuation: false })));
        const globe = new THREE.Mesh(
          new THREE.SphereGeometry(Rp, 64, 40, 0, Math.PI * 2, th, Math.PI - th),
          toon(0xffffff, {
            map: tex(512, 256, (gg, w, h) => {
              gg.fillStyle = "#2f6fb8";
              gg.fillRect(0, 0, w, h);
              for (let k = 0; k < 40; k++) {
                gg.fillStyle = k % 4 ? "#4f9a52" : "#c9b38a";
                gg.beginPath();
                gg.ellipse((k * 97) % w, 30 + ((k * 53) % (h - 40)), 14 + (k % 5) * 8, 8 + (k % 4) * 6, k, 0, Math.PI * 2);
                gg.fill();
              }
            }),
          }),
        );
        globe.position.y = -Rp * Math.cos(th);
        bd.add(globe, M(G.sph, glow(0xfff4d6), [-180, 120, -260], [18, 18, 18]));
        kit.world.userData.backdrop = bd;
        add(bd);
      }
      // ── the cap: grass to a sandy rim, paths from the pole to the towns and the spaceport ──
      add(walkOn(M(G.cyl, toon(0xe0c493), [0, -0.12, 0], [Rc, 0.24, Rc])));
      add(walkOn(M(G.cyl, toon(0xffffff, { map: kit.floorTex(["#4f8f3e", "#5a9a46", "grass"], [Rc / 3, Rc / 3]) }), [0, -0.04, 0], [Rc - 3, 0.1, Rc - 3])));
      for (const t of towns) {
        const len = Math.hypot(t.cx, t.cz),
          path = M(G.box, toon(0xcdb894), [t.cx / 2, 0.02, t.cz / 2], [2.4, 0.02, len]);
        path.rotation.y = Math.atan2(t.cx, t.cz);
        add(path);
      }
      add(B(3, 0.02, Rc - 6, 0, 0.0, (Rc - 6) / 2, toon(0xcdb894)));
      // ── the pole: the Monitor's station on a round plaza, the aurora over it ──
      add(M(G.cyl, realMat("pavement", 2 * R0, 2 * R0), [0, 0.02, 0], [R0 * 1.2, 0.04, R0 * 1.2]));
      for (let k = 0; k < 5; k++) {
        const rb = M(
          G.plane,
          glow([0x7cf0b9, 0x5ad1ff, 0xb48aff][k % 3], { transparent: true, opacity: 0.22, depthWrite: false, side: THREE.DoubleSide }),
          [-6 + k * 3, 14 + (k % 2) * 2, -R0 + 1 - k * 0.8],
          [6, 10, 1],
        );
        rb.rotation.y = 0.3 * (k - 2);
        add(walkOn(rb));
      }
      add(M(G.cyl, toon(0x9aa3ad), [0, 4, -R0 + 0.8], [0.1, 8, 0.1]), M(G.sph, glow(0xff4455), [0, 8.1, -R0 + 0.8], [0.18, 0.18, 0.18]));
      sign("Cực bắc · Monitor", 0, 4.4, R0 - 0.4, "#5ad1ff");
      // ── the PM's dome house by the spaceport ──
      {
        const mx = -7.5,
          mz = Rc - 12,
          r = 3.4;
        add(
          walkOn(
            M(
              keep("planetDome", () => new THREE.SphereGeometry(1, 24, 10, 0, Math.PI * 2, 0, Math.PI / 2)),
              glow(0xbfe6ff, { transparent: true, opacity: 0.18, depthWrite: false, side: THREE.DoubleSide }),
              [mx, 0, mz],
              [r, r * 0.8, r],
            ),
          ),
        );
        // its wall: a ring of low segments, open on the side facing the pole
        for (let k = 0; k < 12; k++) {
          const a = (k / 12) * Math.PI * 2;
          if (Math.abs(Math.sin(a) + 1) < 0.5) continue; // the door: towards -z
          const seg = B(1.8, 0.9, 0.15, mx + Math.cos(a) * r, 0, mz + Math.sin(a) * r, toon(0xe9edf2));
          seg.rotation.y = -a + Math.PI / 2;
          add(seg);
        }
        add(B(1.4, 0.74, 0.7, mx, 0, mz + 1.4, toon(0x8a5f3c), 0.02));
        sign("Phòng PM", mx, 3.4, mz - r);
        const g = new THREE.Group();
        g.position.set(mx, 0, mz);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3(0, 0, -1.6);
        WK.zones.push({ name: "Phòng PM", x0: mx - r, z0: mz - r, x1: mx + r, z1: mz + r });
      }
      const beach = { x: 9, z: Rc - 6, w: 10, d: 5 };
      return {
        lobbyX: -3,
        stationX: -st.SW / 2,
        stationZ: 0,
        room: () => null,
        yardX: beach.x,
        yardZ: beach.z,
        yardW: beach.w,
        yardD: beach.d,
        yardName: "Bãi biển",
        open: true,
        street: false,
        dir: [0.2, 0.75, 1],
        pmFace: Math.PI,
        stationFloor: (w, d) => realMat("raised", w, d),
        // off the cap's rim: nobody walks there (the rim's circle as strips)
        blocked: () => {
          const out = [
            { x0: -500, z0: -500, x1: 500, z1: -Rc },
            { x0: -500, z0: Rc, x1: 500, z1: 500 },
          ];
          for (let z = -Rc; z < Rc; z += 1) {
            const zz = Math.abs(z) > Math.abs(z + 1) ? z : z + 1, // the strip's end nearer the rim
              hw = Math.sqrt(Math.max(0, Rc * Rc - zz * zz)) - 1.2;
            out.push({ x0: -500, z0: z, x1: -hw, z1: z + 1 }, { x0: hw, z0: z, x1: 500, z1: z + 1 });
          }
          return out;
        },
        rooms() {
          let look = 0;
          for (const t of towns) {
            const name = t.p.proj.name,
              hx = "#" + new THREE.Color(t.hue).lerp(new THREE.Color(0xffffff), 0.3).getHexString();
            // the town: its square paved, a row of houses in its colour along the back
            add(walkOn(M(G.box, realMat("pavement", t.w, t.d), [t.cx, 0.03, t.cz], [t.w, 0.04, t.d])));
            const hn = Math.max(2, Math.floor(t.w / 3.4));
            for (let k = 0; k < hn; k++) {
              const hx0 = t.x0 + 0.4 + (k * (t.w - 0.8)) / hn;
              house(
                hx0 + (t.w - 0.8) / hn / 2,
                t.z0 + 1.1,
                (t.w - 0.8) / hn - 0.4,
                1.8,
                2.2 + (k % 3) * 0.5,
                new THREE.Color(t.hue).lerp(new THREE.Color(0xffffff), 0.35 + (k % 2) * 0.2).getHex(),
              );
            }
            t.wts.forEach((wt, j) => {
              const n = Math.max(1, wt.agents.length),
                bz0 = t.z0 + 3.2 + j * BAYD,
                C2 = new THREE.Group();
              C2.position.set(t.cx - ((n - 1) * SLOT) / 2, 0, bz0 + 1.3); // facing the front
              add(C2);
              C2.userData.wt = wt.name;
              anchors.set(wt.name, C2);
              wt.agents.forEach((a) => ((a.branch = wt.branch), (a.room = name)));
              wt.agents.forEach((a, k) => {
                a.helperAt = (q) => (q === 0 ? [1.6, 0] : [((q - 1) % 3) * 1.1 - 1.1, 1.5 + 1.15 * Math.floor((q - 1) / 3)]);
                addAgent(T, a, C2, k * SLOT, 0, false, look + k * 5);
              });
              look += 4;
              sign(`${wt.name}  ·  ${wt.branch}`, t.cx, 2.8, bz0 + 0.4);
              add(
                M(G.cyl, toon(0x3a3d46), [t.x0 + 0.4, 1.6, bz0 + 1.3], [0.06, 3.2, 0.06]),
                M(G.sph, glow(0xfff4d6), [t.x0 + 0.4, 3.25, bz0 + 1.3], [0.2, 0.2, 0.2]),
              );
              wt.ports.forEach(([port, cmd], pi) => {
                const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                l.position.set(t.x0 + 0.8, 1.6 - pi * 0.5, bz0 + 1.3);
                kit.world.add(l);
              });
            });
            const cat = kitProp(T, "pet");
            cat.position.set(t.x1 + 1.0, 0, t.z1 - 1.0);
            add(cat);
            real("shrub_02", { h: 1.0 }, t.x0 - 1.0, t.z1 - 1.0);
            roomName(name, t.cx, 5.0, t.cz, hx);
            kit.roomCenters.push({ name, pos: new THREE.Vector3(t.cx, 0.6, t.z1 + 0.8), zoom: Math.min(1.5, 24 / Math.max(t.w, t.d)) });
            WK.zones.push({ name, x0: t.x0 - 1.5, z0: t.z0, x1: t.x1 + 1.5, z1: t.z1 + 1.5 });
            spots.set(name, {
              coffee: new THREE.Vector3(t.x1 + 1.0, 0, t.z1 - 2.0),
              cat: new THREE.Vector3(t.x1 + 1.0, 0, t.z1 - 0.4),
              catObj: cat,
              sofa: [new THREE.Vector3(t.cx - 0.6, 0, t.z1 + 0.8), new THREE.Vector3(t.cx + 0.6, 0, t.z1 + 0.8)],
            });
          }
          WK.zones.push({ name: "Lối đi", x0: -1.5, z0: R0 * 1.2, x1: 1.5, z1: Rc - 6 });
        },
        // the beach on the rim: sand, a parasol, towels; background sessions lie in the sun
        yard(T2, R, LWd, LDp) {
          R.add(M(G.cyl, toon(0xf4f1ea), [-2, 1.2, -0.6], [0.05, 2.4, 0.05]), M(G.cone, toon(0xe5484d), [-2, 2.5, -0.6], [1.6, 0.6, 1.6]));
          for (const [x, c] of [
            [0.6, 0x4f8cff],
            [2.6, 0xf2c14e],
          ])
            R.add(B(0.8, 0.02, 1.8, x, 0.02, 0.4, toon(c)));
          const l = label("Bãi biển · chạy nền", {
            kind: "sign",
            size: 0.3,
            color: T2.ui["--text"],
            plate: T2.ui["--card"] + "ee",
            edge: T2.ui["--gold"] + "88",
          });
          l.position.set(0, 3.0, 0);
          R.add(l);
          kit.yard.forEach((a) => (a.room = "yard"));
          kit.yard.forEach((a, i) => addAgent(T2, a, R, -3.6 + (i % 4) * 2.2, 1.2 - Math.floor(i / 4) * 1.4, true, 40 + i));
        },
        // the spaceport at the cap's front: a landing ring, a small rocket, the lobby; the courier waits by the pad
        lobby(T2) {
          const pz = Rc - 9;
          add(
            M(G.cyl, toon(0x9aa3ad), [0, 0.03, pz], [3.2, 0.06, 3.2]),
            M(
              keep("planetPad", () => new THREE.TorusGeometry(1, 0.03, 6, 64)),
              glow(0xf2c14e),
              [0, 0.08, pz],
              [3.0, 3.0, 3.0],
              [Math.PI / 2, 0, 0],
            ),
          );
          add(M(G.cap, toon(0xf4f1ea), [0, 2.6, pz - 0.6], [0.8, 3.6, 0.8]), M(G.cone, toon(0xe5484d), [0, 5.3, pz - 0.6], [0.8, 1.2, 0.8]));
          for (const s of [-1, 1]) add(B(0.1, 1.2, 1.0, s * 0.8, 0.2, pz - 0.6, toon(0xe5484d)));
          roomName("Sân bay vũ trụ · sảnh", 0, 7.4, pz);
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(-2.6, 0.6, pz + 2.6), zoom: 1.4 });
          WK.zones.push({ name: "Sảnh", x0: -4, z0: pz - 4, x1: 4, z1: Rc });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, 3.0, pz + 2.4);
        },
      };
    },
  };
};
