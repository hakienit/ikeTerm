import * as THREE from "three";

/**
 * Real props: the scenery models, plants, floor lamps, shelves, trees, windows and the kit's slots.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupProps(o) {
  Object.defineProperties(o, {
    envModel: { get: () => envModel, configurable: true },
    rBox: { get: () => rBox, configurable: true },
    rCyl: { get: () => rCyl, configurable: true },
    rSph: { get: () => rSph, configurable: true },
    realFloorLamp: { get: () => realFloorLamp, configurable: true },
    realPlant: { get: () => realPlant, configurable: true },
    realProp: { get: () => realProp, configurable: true },
    realShelf: { get: () => realShelf, configurable: true },
    realTree: { get: () => realTree, configurable: true },
    realWindow: { get: () => realWindow, configurable: true },
  });
  const { PPL, keep, realCanvas, realMat, rr, stdMat } = o;
  /** The walk demo's plant: a pale pot and many thin leaves. */
  function realPlant() {
    const real = envModel("potted_plant_04", { h: 1.45 });
    if (real) return real;
    const g = new THREE.Group(),
      pot = new THREE.Mesh(o.G.cyl, stdMat(0xcfc6ba, 0.7));
    pot.scale.set(0.24, 0.42, 0.24);
    pot.position.y = 0.21;
    g.add(pot);
    const stem = new THREE.Mesh(o.G.cyl, stdMat(0x4a3524, 0.9));
    stem.scale.set(0.025, 0.8, 0.025);
    stem.position.y = 0.8;
    g.add(stem);
    const leaves = [0x35592f, 0x436b3a, 0x2a4a2c, 0x4d7440].map((c) => stdMat(c, 0.75));
    o.rs = 31;
    for (let i = 0; i < 22; i++) {
      const a = rr() * 7,
        r = 0.08 + rr() * 0.34,
        l = new THREE.Mesh(o.G.sph, leaves[i % 4]);
      l.scale.set(0.09 + rr() * 0.05, 0.17 + rr() * 0.08, 0.02);
      l.position.set(Math.cos(a) * r, 0.7 + rr() * 0.85, Math.sin(a) * r);
      l.rotation.set((rr() - 0.5) * 1.6, a, (rr() - 0.5) * 1.6);
      g.add(l);
    }
    return g;
  }
  // Real-looking props every map shares. Each stands on the floor at its group's origin and is built from the shared
  // boxes, cylinders and spheres with physical materials.
  const rBox = (p, sx, sy, sz, x, y, z, m) => {
    const ob = new THREE.Mesh(o.G.box, m);
    ob.scale.set(sx, sy, sz);
    ob.position.set(x, y + sy / 2, z);
    p.add(ob);
    return ob;
  };
  const rCyl = (p, r, h, x, y, z, m) => {
    const ob = new THREE.Mesh(o.G.cyl, m);
    ob.scale.set(r, h, r);
    ob.position.set(x, y + h / 2, z);
    p.add(ob);
    return ob;
  };
  const rSph = (p, sx, sy, sz, x, y, z, m) => {
    const ob = new THREE.Mesh(o.G.sph, m);
    ob.scale.set(sx, sy, sz);
    ob.position.set(x, y, z);
    p.add(ob);
    return ob;
  };
  /**
   * A copy of furniture `id` from the scenery file, standing on the floor at its group's origin, or null without the
   * file. `fit.h` or `fit.w` scales it to a height or a width; otherwise it keeps its real size.
   */
  function envModel(id, fit = {}) {
    const e = PPL.env?.[id];
    if (!e) return null;
    const g = new THREE.Group(),
      m = e.scene.clone(true),
      k = fit.h ? fit.h / e.size.y : fit.w ? fit.w / e.size.x : 1;
    m.scale.multiplyScalar(k);
    m.position.set(-e.mid.x * k, -e.min.y * k, -e.mid.z * k);
    g.add(m);
    g.userData.envId = id;
    if (/ceiling_lamp|hanging_light/.test(id)) g.userData.lamp = true; // the walk view's lamp shadow looks for these
    if (/plant|shrub|tree|fern|palm/i.test(id)) g.userData.sway = true; // leaves move a little in walk view
    return g;
  }
  /** A floor lamp: steel foot and pole, a linen shade that glows. */
  function realFloorLamp() {
    const g = new THREE.Group(),
      steel = stdMat(0x1b1c1f, 0.5, 0.7);
    rCyl(g, 0.17, 0.025, 0, 0, 0, steel);
    rCyl(g, 0.013, 1.5, 0, 0.02, 0, steel);
    rCyl(
      g,
      0.21,
      0.3,
      0,
      1.42,
      0,
      keep("shade", () => new THREE.MeshStandardMaterial({ color: 0xf1e3c8, emissive: 0xffc98a, emissiveIntensity: 0.55, roughness: 0.9 })),
    );
    return g;
  }
  /** A steel and wood shelf unit full of books. */
  function realShelf() {
    const real = envModel("steel_frame_shelves_03", { h: 2.0 });
    if (real) return real;
    const g = new THREE.Group(),
      steel = stdMat(0x1b1c1f, 0.55, 0.7),
      wood = realMat("desk", 1.6, 0.8),
      BOOK = [0x8c3b2e, 0x2f4a43, 0xd9b26a, 0x34495e, 0xe8e2d6, 0x6b4a7a, 0xc96b3b, 0x4a6b8a];
    rBox(g, 1.44, 2.0, 0.02, 0, 0, -0.17, steel);
    for (const sd of [-1, 1]) rBox(g, 0.035, 2.0, 0.36, sd * 0.72, 0, 0, steel);
    o.rs = 41;
    for (let r = 0; r < 5; r++) {
      const y = 0.06 + r * 0.39;
      rBox(g, 1.44, 0.03, 0.36, 0, y, 0, wood);
      for (let x = -0.66; x < 0.62;) {
        const bw = 0.03 + rr() * 0.05,
          bh = 0.2 + rr() * 0.13;
        if (rr() < 0.82) rBox(g, bw, bh, 0.22, x + bw / 2, y + 0.03, 0, stdMat(BOOK[(rr() * BOOK.length) | 0], 0.85));
        x += bw + 0.006 + (rr() < 0.12 ? 0.22 : 0);
      }
    }
    return g;
  }
  /** A tree for the yard: a trunk and a crown of leaves in several greens. */
  function realTree() {
    const g = new THREE.Group(),
      leaves = [o.leafMat(0), o.leafMat(1)]; // kept and tagged: the season recolours them
    rCyl(g, 0.11, 1.7, 0, 0, 0, stdMat(0x4a3524, 0.95));
    o.rs = 53;
    for (let i = 0; i < 11; i++) {
      const a = rr() * 6.28,
        r = rr() * 0.55,
        k = 0.42 + rr() * 0.3;
      rSph(g, k, k * 0.85, k, Math.cos(a) * r, 1.9 + rr() * 0.95, Math.sin(a) * r, leaves[i % 2]);
    }
    return g;
  }
  /** A window with a white frame and the afternoon sky behind the glass. Its middle is 1 above the group's origin. */
  function realWindow() {
    const g = new THREE.Group(),
      frame = stdMat(0xe9e6df, 0.6),
      sky = keep("sky", () => {
        const t = new THREE.CanvasTexture(
          realCanvas(64, 128, (c) => {
            const gr = c.createLinearGradient(0, 0, 0, 128);
            gr.addColorStop(0, "#8fb6e0");
            gr.addColorStop(0.6, "#f2d6a8");
            gr.addColorStop(1, "#f0b47c");
            c.fillStyle = gr;
            c.fillRect(0, 0, 64, 128);
          }),
        );
        t.colorSpace = THREE.SRGBColorSpace;
        return new THREE.MeshBasicMaterial({ map: t, userData: { amb: "window" } });
      });
    const pane = new THREE.Mesh(o.G.plane, sky);
    pane.scale.set(1.4, 1.6, 1);
    pane.position.set(0, 1.0, 0.01);
    g.add(pane);
    for (const x of [-0.72, 0, 0.72]) rBox(g, 0.06, 1.7, 0.08, x, 0.15, 0.03, frame);
    for (const y of [0.15, 0.97, 1.79]) rBox(g, 1.5, 0.06, 0.08, 0, y, 0.03, frame);
    rBox(g, 1.7, 0.05, 0.22, 0, 0.1, 0.08, frame);
    return g;
  }
  /** The kit slots: coffee bar, cat, armchair, printer, water cooler, vending machine. Other slots keep their own shape. */
  function realProp(slot) {
    const g = new THREE.Group(),
      steel = stdMat(0x1b1c1f, 0.55, 0.7),
      chrome = stdMat(0xb9bec4, 0.3, 0.9);
    if (slot === "bar") {
      const real = envModel("CoffeeCart_01");
      if (real) return real;
      rBox(g, 1.6, 0.9, 0.6, 0, 0, 0, stdMat(0x27433c, 0.7));
      rBox(g, 1.7, 0.04, 0.68, 0, 0.9, 0, realMat("desk", 1.6, 0.8));
      rBox(g, 0.38, 0.36, 0.32, -0.45, 0.94, -0.05, chrome);
      rBox(g, 0.3, 0.14, 0.02, -0.45, 1.1, 0.12, stdMat(0x101114, 0.4));
      rCyl(g, 0.012, 0.1, -0.45, 0.98, 0.18, steel);
      for (const [x, c] of [
        [0.05, 0xe8e2d6],
        [0.22, 0xc94f3d],
        [0.39, 0xe8e2d6],
        [0.56, 0xf2c14e],
      ])
        rCyl(g, 0.038, 0.085, x, 0.94, 0.08, stdMat(c, 0.5));
      rCyl(g, 0.06, 0.2, 0.62, 0.94, -0.14, stdMat(0x6a4526, 0.6));
      return g;
    }
    if (slot === "pet") {
      // a tabby, lying with its head up; it faces +x
      const fur = stdMat(0x8a7560, 0.95),
        dark = stdMat(0x5e4e40, 0.95);
      rSph(g, 0.25, 0.115, 0.13, 0, 0.12, 0, fur);
      rSph(g, 0.09, 0.085, 0.085, 0.25, 0.2, 0, fur);
      for (const sd of [-1, 1]) {
        const ear = new THREE.Mesh(o.G.cone, dark);
        ear.scale.set(0.028, 0.06, 0.02);
        ear.position.set(0.25, 0.3, sd * 0.05);
        g.add(ear);
        rSph(g, 0.07, 0.03, 0.035, 0.2, 0.035, sd * 0.07, fur);
        rSph(g, 0.012, 0.014, 0.008, 0.325, 0.215, sd * 0.035, stdMat(0x1a1a14, 0.3));
      }
      rSph(g, 0.012, 0.01, 0.014, 0.335, 0.185, 0, stdMat(0x3a2a2a, 0.6));
      const tail = new THREE.Mesh(o.G.cyl, dark);
      tail.scale.set(0.02, 0.3, 0.02);
      tail.position.set(-0.3, 0.07, 0.08);
      tail.rotation.set(Math.PI / 2, 0, 0.9);
      g.add(tail);
      for (const x of [-0.1, 0.02, 0.13]) rBox(g, 0.03, 0.012, 0.2, x, 0.222, 0, dark);
      return g;
    }
    if (slot === "seat") {
      const real = envModel("modern_arm_chair_01");
      if (real) return real;
      const fab = stdMat(0x6b5a4a, 0.95);
      rBox(g, 0.72, 0.2, 0.7, 0, 0.18, 0, fab);
      rBox(g, 0.72, 0.5, 0.16, 0, 0.3, -0.3, fab);
      for (const sd of [-1, 1]) rBox(g, 0.14, 0.34, 0.7, sd * 0.36, 0.2, 0, fab);
      rBox(g, 0.5, 0.1, 0.5, 0, 0.36, 0.05, stdMat(0x7a6857, 1));
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) rBox(g, 0.045, 0.18, 0.045, sx * 0.34, 0, sz * 0.3, steel);
      return g;
    }
    if (slot === "corner") {
      const body = stdMat(0xe4e2dc, 0.6);
      rBox(g, 0.72, 0.6, 0.52, 0, 0, 0, stdMat(0xb9bec4, 0.6, 0.2));
      rBox(g, 0.56, 0.3, 0.44, 0, 0.6, 0, body);
      rBox(g, 0.5, 0.012, 0.4, 0, 0.9, 0, stdMat(0x2a2c30, 0.4));
      rBox(g, 0.14, 0.05, 0.012, 0.16, 0.78, 0.222, stdMat(0x101114, 0.3));
      rBox(g, 0.34, 0.012, 0.2, 0, 0.66, 0.3, stdMat(0xf7f7f4, 0.8));
      rBox(g, 0.32, 0.03, 0.22, 0, 0.9, -0.02, stdMat(0xf7f7f4, 0.8));
      return g;
    }
    if (slot === "tall") {
      rBox(g, 0.32, 1.0, 0.32, 0, 0, 0, stdMat(0xeeeeea, 0.5));
      rBox(g, 0.2, 0.16, 0.02, 0, 0.62, 0.165, stdMat(0x2a2c30, 0.4));
      for (const [x, c] of [
        [-0.05, 0x3f7fd0],
        [0.05, 0xd0503f],
      ])
        rBox(g, 0.03, 0.04, 0.03, x, 0.68, 0.18, stdMat(c, 0.4));
      rCyl(
        g,
        0.13,
        0.34,
        0,
        1.0,
        0,
        keep("water", () => new THREE.MeshStandardMaterial({ color: 0x8fc8ee, transparent: true, opacity: 0.55, roughness: 0.1 })),
      );
      rCyl(g, 0.05, 0.05, 0, 1.34, 0, stdMat(0x8fc8ee, 0.2));
      return g;
    }
    if (slot === "stand") {
      rBox(g, 0.95, 1.9, 0.78, 0, 0, 0, stdMat(0x1d2026, 0.5, 0.3));
      const front = new THREE.Mesh(
        o.G.plane,
        keep("vend", () => {
          const t = new THREE.CanvasTexture(
            realCanvas(256, 512, (c, w, h) => {
              c.fillStyle = "#0f1217";
              c.fillRect(0, 0, w, h);
              o.rs = 61;
              const cols = ["#d94f3d", "#f2c14e", "#3f9d6a", "#4f8cff", "#e8e2d6", "#b46ad9"];
              for (let r = 0; r < 6; r++) {
                c.fillStyle = "#e9eef5";
                c.fillRect(10, 22 + r * 78, w - 20, 66);
                for (let k = 0; k < 6; k++) {
                  c.fillStyle = cols[(rr() * cols.length) | 0];
                  c.fillRect(18 + k * 37, 30 + r * 78, 26, 50);
                }
              }
            }),
          );
          t.colorSpace = THREE.SRGBColorSpace;
          return new THREE.MeshBasicMaterial({ map: t });
        }),
      );
      front.scale.set(0.62, 1.5, 1);
      front.position.set(-0.12, 1.02, 0.392);
      g.add(front);
      rBox(g, 0.18, 0.5, 0.02, 0.33, 0.95, 0.392, stdMat(0x2c3038, 0.4, 0.5));
      rBox(g, 0.6, 0.14, 0.03, -0.12, 0.1, 0.392, stdMat(0x0c0d10, 0.4));
      return g;
    }
    return null;
  }
}
