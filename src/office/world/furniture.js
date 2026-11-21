import * as THREE from "three";

/**
 * Real furniture: screens with code, desk lamps, and the desk and chair of each seat.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupFurniture(o) {
  Object.defineProperties(o, {
    realDesk: { get: () => realDesk, configurable: true },
    realLamp: { get: () => realLamp, configurable: true },
    realScreen: { get: () => realScreen, configurable: true },
  });
  const { C, WK, hashOf, keep, realCanvas, realMat, rr, stHex, stdMat } = o;
  /** A screen of code with a bar in the state's colour; kind 1 is a terminal. */
  const realScreen = (st, kind) =>
    keep(`s${stHex(st)}${kind}`, () => {
      o.rs = kind * 7 + 3;
      const t = new THREE.CanvasTexture(
        realCanvas(512, 320, (g, w, h) => {
          g.fillStyle = "#12141c";
          g.fillRect(0, 0, w, h);
          g.fillStyle = stHex(st);
          g.fillRect(0, 0, w, 22);
          g.fillStyle = "#1b1e29";
          g.fillRect(0, 22, kind ? w : 96, h);
          const cols = ["#7aa2f7", "#9ece6a", "#e0af68", "#bb9af7", "#c0caf5", "#565f89"];
          for (let y = 36; y < h - 8; y += 13) {
            if (kind) {
              g.fillStyle = y % 39 < 13 ? "#9ece6a" : "#c0caf5";
              g.fillRect(12, y, 6, 6);
              g.fillStyle = "#a9b1d6";
              g.fillRect(26, y, 60 + rr() * 380, 6);
              continue;
            }
            let x = 108 + ((rr() * 4) | 0) * 14;
            for (let k = 0; k < 2 + rr() * 4 && x < w - 40; k++) {
              const len = 18 + rr() * 80;
              g.fillStyle = cols[(rr() * cols.length) | 0];
              g.fillRect(x, y, len, 6);
              x += len + 8;
            }
            g.fillStyle = "#3b4261";
            g.fillRect(12, y, 40 + rr() * 40, 5);
          }
        }),
      );
      t.colorSpace = THREE.SRGBColorSpace;
      return new THREE.MeshBasicMaterial({ map: t, toneMapped: false });
    });
  const realLamp = (st) => keep(`l${stHex(st)}`, () => new THREE.MeshBasicMaterial({ color: C[st] ?? C.idle, toneMapped: false }));
  /** The walk demo's desk and chair in front of a seated agent; a subagent gets a small desk with a laptop. */
  function realDesk(it) {
    const helper = !!it.data.helper,
      w = helper ? 1.1 : 1.6,
      g = new THREE.Group(),
      steel = stdMat(0x1b1c1f, 0.55, 0.7),
      chrome = stdMat(0xb9bec4, 0.3, 0.9),
      dark = stdMat(0x1c1d21, 0.6),
      wood = realMat("desk", 1.6, 0.8);
    const bx = (p, sx, sy, sz, x, y, z, m) => {
      const ob = new THREE.Mesh(o.G.box, m);
      ob.scale.set(sx, sy, sz);
      ob.position.set(x, y + sy / 2, z);
      p.add(ob);
      return ob;
    };
    // The sitter is at the group's origin facing +z; the demo's desk has its sitter on its own +z side. Measured on the
    // sitting clips: the wrists are 0.21 in front of the origin and 0.765 up, the hips 0.1 behind it and 0.575 up. So
    // the desk's near edge is at 0.12, the keys under the fingers at 0.3, the seat under the thighs. The top is at
    // 0.715: the clips that rest the forearms on the table have the elbow's underside there, and a higher top (it was
    // 0.75) had wrists, elbows and fingertips 2 to 4 cm inside the wood.
    const top = 0.715;
    g.position.set(0, 0, 0.52);
    g.rotation.y = Math.PI;
    bx(g, w, 0.035, 0.8, 0, top - 0.035, 0, wood);
    // a map may set its own kind of desk (layout `desk`): "trestle" is a board on two wooden A-frames, as in a garage
    const trestle = WK.lay?.desk === "trestle";
    if (trestle) {
      const pine = stdMat(0xb08a5e, 0.85);
      for (const sd of [-1, 1]) {
        for (const t of [-1, 1]) bx(g, 0.05, top - 0.01, 0.05, sd * (w / 2 - 0.18), 0, t * 0.16, pine).rotation.x = t * 0.32;
        bx(g, 0.05, 0.05, 0.55, sd * (w / 2 - 0.18), top - 0.09, 0, pine);
      }
    } else {
      for (const sd of [-1, 1]) {
        bx(g, 0.05, top - 0.035, 0.05, sd * (w / 2 - 0.07), 0, -0.33, steel);
        bx(g, 0.05, top - 0.035, 0.05, sd * (w / 2 - 0.07), 0, 0.33, steel);
        bx(g, 0.05, 0.04, 0.7, sd * (w / 2 - 0.07), top - 0.075, 0, steel);
      }
      bx(g, w - 0.14, 0.04, 0.04, 0, top - 0.075, -0.33, steel);
    }
    it.realScreens = [];
    const screen = (p, sx, sy, x, y, z, kind) => {
      const ob = new THREE.Mesh(o.G.plane, realScreen(it.status, kind));
      ob.scale.set(sx, sy, 1);
      ob.position.set(x, y, z);
      ob.userData.noBatch = true; // its picture follows the agent's state
      p.add(ob);
      it.realScreens.push([ob, kind]);
      return ob;
    };
    if (helper) {
      // further from the sitter than the keys of the big desk: a hand stretched out on the table stops short of the lid
      bx(g, 0.34, 0.012, 0.24, 0, top, 0.04, stdMat(0x9aa0a8, 0.4, 0.6));
      const lid = new THREE.Group();
      lid.position.set(0, top + 0.012, -0.08);
      lid.rotation.x = -0.45; // open wide: a hand stretched out on the table stops short of it
      g.add(lid);
      bx(lid, 0.34, 0.22, 0.012, 0, 0, 0, stdMat(0x9aa0a8, 0.4, 0.6));
      screen(lid, 0.31, 0.19, 0, 0.11, 0.008, 1);
    } else if (WK.lay?.desk === "crt") {
      // the 1990s: one deep beige CRT on the desk, its screen a little sunk in the bezel, the status lamp on its foot
      const beige = stdMat(0xd8d0bc, 0.7),
        m = new THREE.Group();
      m.position.set(0, top, -0.16);
      g.add(m);
      bx(m, 0.3, 0.04, 0.26, 0, 0, -0.02, beige); // the swivel foot
      bx(m, 0.46, 0.4, 0.42, 0, 0.04, -0.06, beige); // the tube's case
      bx(m, 0.32, 0.26, 0.2, 0, 0.1, -0.33, beige); // the back of the tube
      screen(m, 0.36, 0.27, 0, 0.245, 0.152, 0);
      const l = new THREE.Mesh(o.G.cyl, realLamp(it.status));
      l.scale.set(0.02, 0.012, 0.02);
      l.rotation.x = Math.PI / 2;
      l.position.set(0.18, 0.08, 0.152);
      l.userData.noBatch = true;
      m.add(l);
      it.realLamp = l;
    } else
      // two screens; three in a gaming studio ("rgb"), the outer ones turned in
      for (const sd of WK.lay?.desk === "rgb" ? [-1, 0, 1] : [-1, 1]) {
        const m = new THREE.Group(),
          three = WK.lay?.desk === "rgb";
        m.position.set(sd * (three ? 0.6 : 0.31), top, -0.2 + (three ? Math.abs(sd) * 0.1 : 0));
        m.rotation.y = -sd * (three ? 0.4 : 0.2);
        g.add(m);
        bx(m, 0.2, 0.012, 0.16, 0, 0, 0, steel);
        bx(m, 0.04, 0.16, 0.03, 0, 0, -0.02, steel);
        bx(m, 0.6, 0.36, 0.025, 0, 0.12, 0, stdMat(0x101114, 0.5));
        screen(m, 0.57, 0.33, 0, 0.3, 0.014, sd > 0 ? 1 : 0);
        if (sd > 0) {
          const l = new THREE.Mesh(o.G.cyl, realLamp(it.status));
          l.scale.set(0.032, 0.08, 0.032);
          l.position.set(0.22, 0.56, 0);
          l.userData.noBatch = true;
          m.add(l);
          it.realLamp = l;
        }
      }
    if (!helper) {
      bx(g, 0.42, 0.012, 0.14, 0, top, 0.2, WK.lay?.desk === "crt" ? stdMat(0xd8d0bc, 0.7) : dark); // keyboard, under the fingers; thin, because resting forearms lie across it
      bx(g, 0.06, 0.025, 0.1, -0.34, top, 0.2, dark); // mouse, by the right hand
    }
    const mug = new THREE.Mesh(o.G.cyl, stdMat([0xe8e2d6, 0xc94f3d, 0x2f4a43, 0xf2c14e][(hashOf(it.data.name ?? "") * 4) | 0], 0.5));
    mug.userData.steam = true; // a hot drink: walk view shows its steam
    mug.scale.set(0.04, 0.09, 0.04);
    mug.position.set(w / 2 - 0.2, top + 0.045, 0.05);
    g.add(mug);
    // environmental storytelling (master plan B7): a small gold cup on the desk for each approved delivery, up to 3
    let won = 0;
    try {
      won = JSON.parse(localStorage.getItem("office.deliveries") ?? "[]").filter((d) => d.agent === it.data.id).length;
    } catch {}
    for (let k = 0; k < Math.min(3, won); k++) {
      const cup = new THREE.Mesh(o.G.cyl, stdMat(0xd4a62a, 0.3, 0.9));
      cup.scale.set(0.035, 0.07, 0.035);
      cup.position.set(-w / 2 + 0.15 + k * 0.1, top + 0.035, -0.18);
      g.add(cup);
    }
    // office chair under the sitter
    const c = new THREE.Group(),
      // the chairs of a garage start-up were bought one at a time: each its own colour
      cm = stdMat(trestle ? [0x26282c, 0x6b2f2f, 0x2f4a6b, 0x4a5a3a, 0x7a6a4a][(hashOf((it.data.name ?? "") + "chair") * 5) | 0] : 0x26282c, 0.9);
    c.position.set(0, 0, 0.5);
    g.add(c);
    bx(c, 0.48, 0.07, 0.46, 0, 0.385, 0, cm); // the seat's top is under the knees' underside
    // the back stands behind the seat and leans away: a sitter who leans back (yawn, at ease) had the chest 12 cm inside it
    bx(c, 0.44, 0.52, 0.06, 0, 0.54, 0.33, cm).rotation.x = 0.2;
    const pole = new THREE.Mesh(o.G.cyl, chrome);
    pole.scale.set(0.028, 0.33, 0.028);
    pole.position.set(0, 0.245, 0);
    c.add(pole);
    // five feet, turned so that one points straight ahead between the sitter's shoes and none lies under them
    for (let i = 0; i < 5; i++) {
      const a = (i + 0.5) * 1.2566;
      bx(c, 0.05, 0.035, 0.3, Math.sin(a) * 0.15, 0.05, Math.cos(a) * 0.15, steel).rotation.y = a;
    }
    for (const sd of [-1, 1]) {
      bx(c, 0.04, 0.03, 0.26, sd * 0.25, 0.6, 0.05, steel);
      bx(c, 0.03, 0.2, 0.03, sd * 0.25, 0.42, 0.1, steel); // the armrest's post
    }
    // a castor at the end of each foot, the gas lift's shroud, and the back's mesh in a frame
    for (let i = 0; i < 5; i++) {
      const a = (i + 0.5) * 1.2566,
        w = new THREE.Mesh(o.G.sph, cm);
      w.scale.setScalar(0.035);
      w.position.set(Math.sin(a) * 0.29, 0.035, Math.cos(a) * 0.29);
      c.add(w);
    }
    const shroud = new THREE.Mesh(o.G.cyl, cm);
    shroud.scale.set(0.045, 0.12, 0.045);
    shroud.position.set(0, 0.14, 0);
    c.add(shroud);
    const back = bx(c, 0.36, 0.42, 0.012, 0, 0.6, 0.37, stdMat(0x3a3d44, 0.95));
    // a gaming studio's desk: a strip of light under its front edge and stripes up the chair, in the team's colour
    const hue = WK.lay?.desk === "rgb" && WK.lay.deskHue?.(it.data.room);
    if (hue) {
      bx(g, w - 0.1, 0.02, 0.02, 0, top - 0.06, 0.39, o.glow(hue));
      bx(c, 0.46, 0.5, 0.05, 0, 0.62, 0.35, stdMat(0x1c1c22, 0.6)).rotation.x = 0.2; // the tall gaming back
      for (const sx of [-0.14, 0.14]) bx(c, 0.05, 0.5, 0.055, sx, 0.62, 0.35, o.glow(hue)).rotation.x = 0.2;
    }
    back.rotation.x = 0.2;
    // what lies on a desk: a notebook and a pen, a sticky note on the screen, the cables down the back; a phone or
    // headphones on some
    const h = hashOf((it.data.name ?? "") + "desk");
    if (!helper) {
      const book = bx(g, 0.18, 0.015, 0.24, 0.42, top, 0.14, stdMat([0x2f4a43, 0x8a2f2f, 0x23364f, 0x4a4a4a][(h * 4) | 0], 0.7));
      book.rotation.y = (h - 0.5) * 0.5;
      bx(g, 0.01, 0.01, 0.13, 0.28, top, -0.06, stdMat(0x1f3f8f, 0.4)).rotation.y = 0.3;
      bx(g, 0.07, 0.07, 0.005, 0.12, top + 0.4, -0.16, stdMat(0xf5e27a, 0.8)); // the sticky note on the screen's bezel
      bx(g, 0.04, 0.01, 0.4, 0.05, top - 0.4, -0.38, dark); // the cable tray under the top
      bx(g, 0.02, top - 0.05, 0.02, 0.02, 0, -0.37, dark); // the cables down to the floor
      if (h > 0.66) {
        bx(g, 0.18, 0.04, 0.2, -0.55, top, -0.05, dark); // a desk phone
        bx(g, 0.05, 0.03, 0.18, -0.6, top + 0.04, -0.05, dark);
      } else if (h > 0.33) {
        const band = new THREE.Mesh(o.G.tor, dark); // headphones lying flat
        band.scale.setScalar(0.08);
        band.rotation.x = Math.PI / 2;
        band.position.set(-0.55, top + 0.02, -0.05);
        g.add(band);
      }
    }
    it.realSt = it.status;
    it.group.add(g);
  }
}
