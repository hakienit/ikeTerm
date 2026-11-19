// A map of the Office (docs/office-view-spec.md section 5.2). `kit` is what scene.js lends a layout; see MAPS there.
import * as THREE from "three";

// Draft S (docs/ui-sandbox/2026-11-17-office-layouts.html, "Văn phòng tí hon"), redrawn in 3D, with live data: a tiny
// office on a giant work desk under a desk lamp. Each project is a thing lying on the desk, an open book, a spiral
// notebook, a sketch pad, by turns; a worktree is a page of it, its tiny agents at desks on the page facing the front,
// subagents in front of them; a ruler leans up to each thing too high to step onto. The giant laptop at the back is the
// Monitor room, on its keyboard deck; the mouse pad is the lobby, the PM's office on a phone lying beside it, and
// background sessions sit on a stack of sticky notes. Nobody walks off the desk's edge.
export default (kit) => {
  const { G, M, WK, addAgent, anchors, envModel, glow, hemi, keep, kitProp, label, makeCourier, realMat, scene, spots, tex, toon } = kit;
  return {
    name: "Văn phòng tí hon",
    env: [],
    layout({ T, plans, st, GAP }) {
      const SLOT = 3.2,
        PG = 1.2, // between two pages: the gutter, or a pen laid down
        ID = 8.2, // a thing's depth
        PER = 2.2,
        HUE = [0xc8442f, 0x2f6f8f, 0x4f8f3e, 0x7a4e8a, 0xd9a441, 0x3a5f9a],
        KIND = [
          { name: "book", h: 1.2 },
          { name: "notebook", h: 0.7 },
          { name: "pad", h: 0.35 },
        ];
      const things = plans.map((p, i) => {
        const wts = p.proj.worktrees.map((wt) => ({ wt, w: Math.max(1, wt.agents.length) * SLOT + 1.6 }));
        return { p, i, hue: HUE[i % HUE.length], wts, kind: KIND[i % 3], w: wts.reduce((a, g) => a + g.w + PG, -PG) + 1.2 };
      });
      const lap = { w: st.SW + 4, d: st.SD + 3.4, h: 0.4 },
        ROW = Math.max(lap.w + 10, 60),
        rows = [[]];
      for (const t of things) {
        const r = rows.at(-1);
        if (r.length && r.reduce((a, u) => a + u.w + 5, 0) + t.w > ROW) rows.push([t]);
        else r.push(t);
      }
      const zLap1 = -4; // the laptop's front edge
      rows.forEach((r, k) => {
        const z1 = zLap1 - 0 + (k + 1) * (ID + 6) + 0.0,
          tw = r.reduce((a, u) => a + u.w + 5, -5);
        let x = -tw / 2;
        for (const t of r) {
          Object.assign(t, { x0: x, x1: x + t.w, z0: z1 - ID, z1, cx: x + t.w / 2 });
          x += t.w + 5;
        }
      });
      const zFront = Math.max(zLap1 + 8, ...things.map((t) => t.z1 + (t.kind.h > 0.5 ? t.kind.h * PER : 0))) + 14,
        zBack = zLap1 - lap.d - 6,
        DW = Math.max(ROW / 2 + 8, lap.w / 2 + 20, ...things.map((t) => Math.max(-t.x0, t.x1) + 6)); // the desk's half width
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
      // paper: cream with faint ruled lines, or squared for a sketch pad
      const paper = (w, d, squared) =>
        keep(`deskPaper${squared ? "Sq" : ""}${Math.round(w)}x${Math.round(d)}`, () =>
          toon(0xffffff, {
            map: tex(
              64,
              64,
              (g) => {
                g.fillStyle = "#f6f1e4";
                g.fillRect(0, 0, 64, 64);
                g.strokeStyle = squared ? "#cfd8e3" : "#b9cde0";
                g.lineWidth = 1;
                for (let k = 0; k < 64; k += 8) {
                  g.beginPath();
                  g.moveTo(0, k + 4);
                  g.lineTo(64, k + 4);
                  if (squared) (g.moveTo(k + 4, 0), g.lineTo(k + 4, 64));
                  g.stroke();
                }
              },
              [w / 3, d / 3],
            ),
          }),
        );
      // ── the room round the desk, dim; the desk lamp's pool of light on it ──
      scene.background = new THREE.Color(0x2a2430);
      scene.fog = new THREE.Fog(0x2a2430, 110, 260);
      hemi.color.setHex(0xfff0d8);
      hemi.groundColor.setHex(0x3a2a20);
      {
        const bd = new THREE.Group();
        bd.add(M(G.box, toon(0x3a3038), [0, -40, 0], [600, 0.2, 600]));
        bd.add(M(G.box, toon(0x4a4048), [0, 30, zBack - 30], [600, 140, 1]), M(G.box, glow(0x9fc4e8), [-40, 40, zBack - 29.4], [50, 40, 0.2]));
        for (let k = 0; k < 6; k++) bd.add(M(G.box, toon([0x8a5f3c, 0x6b4a2f][k % 2]), [60 + k * 9, 10, zBack - 25], [7, 60, 6]));
        kit.world.userData.backdrop = bd;
        add(bd);
      }
      // the desk: a walnut top, its edge
      add(
        walkOn(
          M(
            G.box,
            toon(0xffffff, {
              map: tex(
                64,
                64,
                (g) => {
                  g.fillStyle = "#6b4a2f";
                  g.fillRect(0, 0, 64, 64);
                  g.strokeStyle = "#5a3d26";
                  for (let k = 0; k < 10; k++) {
                    g.beginPath();
                    g.moveTo(0, k * 6.4 + 2);
                    g.bezierCurveTo(20, k * 6.4 - 1, 44, k * 6.4 + 5, 64, k * 6.4 + 2);
                    g.stroke();
                  }
                },
                [DW / 6, (zFront - zBack) / 12],
              ),
            }),
            [0, -1.5, (zBack + zFront) / 2],
            [2 * DW, 3, zFront - zBack],
          ),
        ),
      );
      const decks = [],
        stairs = [];
      // ── the laptop at the back: its keyboard deck (the Monitor room), its screen standing behind ──
      {
        const z0 = zLap1 - lap.d;
        add(walkOn(B(lap.w, lap.h, lap.d, 0, 0, (z0 + zLap1) / 2, toon(0xc9ced6))));
        decks.push({ x0: -lap.w / 2, z0, x1: lap.w / 2, z1: zLap1, y: lap.h });
        for (let r = 0; r < 4; r++)
          for (let c = 0; c < 12; c++) add(B(lap.w / 14, 0.05, 0.9, -lap.w / 2 + (c + 1) * (lap.w / 13), lap.h, z0 + 0.8 + r * 1.0, toon(0x2a2e36)));
        const scr = new THREE.Group();
        scr.position.set(0, lap.h, z0);
        scr.rotation.x = -0.2;
        scr.add(
          M(G.box, toon(0xc9ced6), [0, lap.d * 0.45, -0.2], [lap.w, lap.d * 0.9, 0.3]),
          M(G.box, glow(0x1d3f6a), [0, lap.d * 0.45, -0.04], [lap.w - 1.2, lap.d * 0.8, 0.02]),
        );
        for (let k = 0; k < 8; k++)
          scr.add(
            M(
              G.box,
              glow([0x5ad1ff, 0x7cf0b9, 0xf2c14e][k % 3]),
              [-lap.w / 2 + 2 + (k % 4) * (lap.w / 4.6), lap.d * 0.2 + Math.floor(k / 4) * lap.d * 0.3, 0],
              [lap.w / 6, 0.4, 0.02],
            ),
          );
        add(scr);
        sign("Laptop · Monitor", 0, lap.h + 4.0, zLap1 - 0.4, "#5ad1ff");
      }
      // the desk lamp at the back left: its foot, its arm, its shade, the cone of its light
      {
        const lx = -lap.w / 2 - 12,
          lz = zLap1 - lap.d + 2;
        add(M(G.cyl, toon(0x2a2e36), [lx, 0.3, lz], [3, 0.6, 3]), M(G.cyl, toon(0x3a3d46), [lx, 9, lz], [0.4, 18, 0.4]));
        const arm = M(G.cyl, toon(0x3a3d46), [lx + 6, 20, lz + 3], [0.35, 14, 0.35]);
        arm.rotation.z = -1.0;
        add(arm, M(G.cone, toon(0x2a2e36), [lx + 12, 22, lz + 5], [4, 5, 4]));
        add(walkOn(M(G.cone, glow(0xfff1c0, { transparent: true, opacity: 0.08, depthWrite: false }), [lx + 12, 10, lz + 6], [16, 24, 16])));
      }
      // a mug of coffee at the back right, pencils, an eraser and paper clips about
      add(M(G.cyl, toon(0xf4f1ea), [lap.w / 2 + 9, 3, zLap1 - 3], [3, 6, 3]), M(G.cyl, toon(0x3a2416), [lap.w / 2 + 9, 5.95, zLap1 - 3], [2.7, 0.1, 2.7]));
      for (const [x, z, a, c] of [
        [DW - 10, zBack + 6, 0.4, 0xf2c14e],
        [-DW + 6, zBack + 16, -0.3, 0x4f8cff],
        [DW - 5, zBack + 22, 1.4, 0xe5484d],
      ]) {
        const pen = M(G.cyl, toon(c), [x, 0.35, z], [0.35, 14, 0.35]);
        pen.rotation.set(Math.PI / 2, 0, a);
        add(pen);
      }
      add(B(3, 1.0, 1.6, -DW + 8, 0, zBack + 6, toon(0xff8fb0)));
      // ── the things on the desk: each a deck at its own height, a ruler up to it when too high to step onto ──
      for (const t of things) {
        const { h, name: kind } = t.kind;
        add(walkOn(B(t.w, h, ID, t.cx, 0, (t.z0 + t.z1) / 2, toon(t.hue))));
        add(walkOn(M(G.box, paper(t.w - 0.4, ID - 0.4, kind === "pad"), [t.cx, h + 0.01, (t.z0 + t.z1) / 2], [t.w - 0.4, 0.02, ID - 0.4])));
        decks.push({ x0: t.x0, z0: t.z0, x1: t.x1, z1: t.z1, y: h });
        if (kind === "notebook")
          for (let x = t.x0 + 0.5; x < t.x1 - 0.3; x += 0.7) add(walkOn(M(G.tor, toon(0x9aa3ad), [x, h, t.z0 + 0.2], [0.3, 0.3, 0.3], [0, Math.PI / 2, 0])));
        if (h > 0.5) {
          const len = h * PER,
            rx = t.x1 - 1.2,
            n = Math.round(h / 0.15);
          for (let s = 0; s < n; s++) add(walkOn(B(1.6, h / n, len / n + 0.02, rx, s * (h / n), t.z1 + len - (s + 0.5) * (len / n), toon(0xd9c49a))));
          for (let k = 1; k < 8; k++) add(B(0.04, 0.02, 0.3, rx - 0.7, h * (1 - k / 8) + 0.02, t.z1 + (len * k) / 8, toon(0x3a2416)));
          stairs.push({ x0: rx - 0.8, z0: t.z1, x1: rx + 0.8, z1: t.z1 + len, y0: h, y1: 0, alongZ: true });
        }
      }
      // ── the phone lying by the mouse pad: the PM's office on its screen ──
      const ph = { x0: -DW + 6, x1: -DW + 13, z0: zFront - 12, z1: zFront - 5, h: 0.4 };
      {
        const mx = (ph.x0 + ph.x1) / 2,
          mz = (ph.z0 + ph.z1) / 2;
        add(walkOn(B(ph.x1 - ph.x0, ph.h, ph.z1 - ph.z0, mx, 0, mz, toon(0x23232b))));
        add(walkOn(M(G.box, glow(0x2a4a7a), [mx, ph.h + 0.01, mz], [ph.x1 - ph.x0 - 0.5, 0.02, ph.z1 - ph.z0 - 0.5])));
        decks.push({ x0: ph.x0, z0: ph.z0, x1: ph.x1, z1: ph.z1, y: ph.h });
        add(B(1.5, 0.74, 0.8, mx, ph.h, ph.z0 + 1.2, toon(0xf4f1ea), 0.02));
        sign("Phòng PM · điện thoại", mx, ph.h + 3.0, ph.z1);
        const g = new THREE.Group();
        g.position.set(mx, ph.h, mz);
        add(g);
        WK.pmRoom = g;
        WK.pmSpawn = new THREE.Vector3(0, 0, 1.6);
        WK.zones.push({ name: "Phòng PM", x0: ph.x0, z0: ph.z0, x1: ph.x1, z1: ph.z1 });
      }
      const notes = { x: DW - 10, z: zFront - 8, w: 10, d: 7, h: 0.4 };
      decks.push({ x0: notes.x - notes.w / 2, z0: notes.z - notes.d / 2, x1: notes.x + notes.w / 2, z1: notes.z + notes.d / 2, y: notes.h });
      return {
        lobbyX: -DW + 16,
        stationX: -st.SW / 2,
        stationY: lap.h,
        stationZ: zLap1 - lap.d / 2 - 0.4,
        room: () => null,
        yardX: notes.x,
        yardY: notes.h,
        yardZ: notes.z,
        yardW: notes.w,
        yardD: notes.d,
        yardName: "Xấp giấy nhớ",
        open: true,
        street: false,
        dir: [0.3, 0.85, 1.1],
        pmFace: 0,
        stationFloor: (w, d) => toon(0xb9bec6),
        decks,
        stairs,
        // off the desk's edge: nobody walks there
        blocked: () => [
          { x0: -500, z0: -500, x1: 500, z1: zBack },
          { x0: -500, z0: zFront, x1: 500, z1: 500 },
          { x0: -500, z0: zBack, x1: -DW, z1: zFront },
          { x0: DW, z0: zBack, x1: 500, z1: zFront },
        ],
        rooms() {
          let look = 0;
          for (const t of things) {
            const name = t.p.proj.name,
              hx = "#" + new THREE.Color(t.hue).lerp(new THREE.Color(0xffffff), 0.35).getHexString(),
              { h } = t.kind,
              za = t.z0 + 1.6;
            let x = t.x0 + 0.6;
            t.wts.forEach((g, j) => {
              const { wt } = g,
                C2 = new THREE.Group();
              C2.position.set(x + 0.8 + SLOT / 2, h, za);
              add(C2);
              C2.userData.wt = wt.name;
              anchors.set(wt.name, C2);
              wt.agents.forEach((a) => ((a.branch = wt.branch), (a.room = name)));
              wt.agents.forEach((a, k) => {
                a.helperAt = (q) => (q === 0 ? [1.6, 0] : [((q - 1) % 3) * 1.1 - 1.1, 1.5 + 1.15 * Math.floor((q - 1) / 3)]);
                addAgent(T, a, C2, k * SLOT, 0, false, look + k * 5);
              });
              look += 4;
              sign(`${wt.name}  ·  ${wt.branch}`, x + g.w / 2, h + 2.8, za - 0.8);
              wt.ports.forEach(([port, cmd], pi) => {
                const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                l.position.set(x + 0.3, h + 1.6 - pi * 0.5, za);
                kit.world.add(l);
              });
              x += g.w;
              // between two pages: the book's gutter, or a pen laid across the page
              if (j < t.wts.length - 1) {
                if (t.kind.name === "book") add(B(0.12, 0.04, ID - 0.6, x + PG / 2, h, (t.z0 + t.z1) / 2, toon(0xcfc6b0)));
                else {
                  const pen = walkOn(M(G.cyl, toon(0x23232b), [x + PG / 2, h + 0.12, (t.z0 + t.z1) / 2], [0.12, ID - 1.6, 0.12], [Math.PI / 2, 0, 0]));
                  add(pen);
                }
                x += PG;
              }
            });
            const cat = kitProp(T, "pet");
            cat.position.set(t.x0 + 1.0, h, t.z1 - 0.9);
            add(cat);
            roomName(name, t.cx, h + 4.4, (t.z0 + t.z1) / 2, hx);
            kit.roomCenters.push({ name, pos: new THREE.Vector3(t.cx, h + 0.6, t.z1 - 1.0), zoom: Math.min(1.5, 24 / t.w) });
            WK.zones.push({ name, x0: t.x0, z0: t.z0, x1: t.x1, z1: t.z1 });
            spots.set(name, {
              coffee: new THREE.Vector3(t.x0 + 1.6, h, t.z1 - 1.6),
              cat: new THREE.Vector3(t.x0 + 1.6, h, t.z1 - 0.9),
              catObj: cat,
              sofa: [new THREE.Vector3(t.cx - 0.6, h, t.z1 - 1.0), new THREE.Vector3(t.cx + 0.6, h, t.z1 - 1.0)],
            });
          }
          WK.zones.push({ name: "Lối đi", x0: -DW, z0: zLap1, x1: DW, z1: zLap1 + 4, y: 0 });
        },
        // the stack of sticky notes: background sessions sit on it
        yard(T2, R, LWd, LDp) {
          R.add(walkOn(B(LWd, notes.h, LDp, 0, -notes.h, 0, toon(0xf2e05a))));
          for (let k = 0; k < 4; k++)
            R.add(B(LWd - 0.2, 0.02, LDp - 0.2, 0.05 * k, -notes.h + 0.1 * (k + 1) - 0.01, 0.05 * k, toon([0xf2e05a, 0xffb0c8, 0x9fe0b0, 0xf2e05a][k])));
          const l = label("Giấy nhớ · chạy nền", {
            kind: "sign",
            size: 0.3,
            color: T2.ui["--text"],
            plate: T2.ui["--card"] + "ee",
            edge: T2.ui["--gold"] + "88",
          });
          l.position.set(0, 2.6, 0);
          R.add(l);
          kit.yard.forEach((a) => (a.room = "yard"));
          kit.yard.forEach((a, i) => addAgent(T2, a, R, -3.0 + (i % 4) * 2.0, -0.8 + Math.floor(i / 4) * 1.4, true, 40 + i));
        },
        // the mouse pad: the lobby; the mouse sits on it, the courier waits by it
        lobby(T2) {
          const mx = -DW + 22,
            mz = zFront - 8;
          add(walkOn(B(12, 0.05, 9, mx, 0, mz, toon(0x2f3858))));
          add(M(G.sph, toon(0xe9edf2), [mx + 3, 0.5, mz - 1], [1.4, 0.9, 2.2]));
          roomName("Tấm lót chuột · sảnh", mx, 3.6, mz);
          kit.roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(mx - 2, 0.6, mz), zoom: 1.4 });
          WK.zones.push({ name: "Sảnh", x0: mx - 6, z0: mz - 4.5, x1: mx + 6, z1: mz + 4.5, y: 0 });
          const hub = new THREE.Group();
          add(hub);
          kit.courier = makeCourier(T2, hub, mx - 3, mz + 1.6);
        },
      };
    },
  };
};
