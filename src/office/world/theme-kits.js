import * as THREE from "three";

/**
 * Theme kits and props: what each theme furnishes rooms and yards with.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupThemeKits(o) {
  Object.defineProperties(o, {
    glassTex: { get: () => glassTex, configurable: true },
    kitProp: { get: () => kitProp, configurable: true },
    rugTex: { get: () => rugTex, configurable: true },
  });
  // Slots are the same in every kit (bar, pet, seat, corner, tall, tree, stand, yardA, yardB, yardC), so idle agents
  // visit the same spots whatever the theme; only what stands there changes.
  function pet(T, { fur, ears = "cat", eye = 0x1a1a1a, tail = true, extra = null }) {
    const g = new THREE.Group(),
      m = o.toon(fur);
    g.add(o.M(o.G.sph, m, [0, 0.14, 0], [0.26, 0.14, 0.17], [0, 0, 0], 0.08), o.M(o.G.sph, m, [0.24, 0.2, 0.02], [0.12, 0.11, 0.11], [0, 0, 0], 0.08));
    for (const e of [-1, 1]) {
      if (ears === "bunny") g.add(o.M(o.G.cap, m, [0.24, 0.38, e * 0.05], [0.03, 0.09, 0.025], [e * 0.2, 0, 0], 0.12));
      else g.add(o.M(o.G.cone, m, [0.27, 0.32, e * 0.06], [0.04, ears === "fox" ? 0.1 : 0.07, 0.03], [0, 0, 0], 0.12));
      g.add(o.M(o.G.sph, o.glow(eye), [0.34, 0.22, e * 0.045], [0.015, 0.02, 0.015]));
    }
    if (tail)
      g.add(
        o.M(
          ears === "fox" ? o.G.cone : o.G.cap,
          ears === "fox" ? o.toon(0xffffff) : m,
          [-0.32, 0.18, 0.04],
          ears === "fox" ? [0.08, 0.3, 0.08] : [0.04, 0.12, 0.04],
          [0.3, 0, 1.2],
          0.1,
        ),
      );
    if (extra) g.add(extra);
    return g;
  }
  function kitProp(T, slot) {
    const real = o.realProp(slot);
    if (real) return real;
    const g = new THREE.Group(),
      W1 = o.toon(T.wood[0]),
      W2 = o.toon(T.wood[1]);
    const add = (...ob) => ob.forEach((x) => g.add(x));
    // bar: where idle agents get a drink
    if (slot === "bar") {
      add(o.M(o.G.box, W1, [0, 0.45, 0], [1.6, 0.9, 0.5], [0, 0, 0], 0.03), o.M(o.G.box, o.toon(0xf4f1ea), [0, 0.92, 0], [1.7, 0.05, 0.6]));
      add(
        o.M(o.G.box, o.toon(0x3a3a44), [-0.4, 1.17, -0.05], [0.36, 0.45, 0.32], [0, 0, 0], 0.05),
        o.M(o.G.box, o.glow(0xff6a3a), [-0.4, 1.25, 0.115], [0.08, 0.05, 0.01]),
      );
      for (const [mx, c] of [
        [0.2, 0xff8a8a],
        [0.45, 0x8ad0ff],
        [0.65, 0xffd34f],
      ])
        add(o.M(o.G.cyl, o.toon(c), [mx, 1.0, 0.05], [0.06, 0.1, 0.06], [0, 0, 0], 0.15));
    }
    if (slot === "pet") return pet(T, { fur: 0xf0a050 });
    if (slot === "seat") add(o.M(o.G.sph, o.toon(new THREE.Color(T.ui["--acc"]).getHex()), [0, 0.22, 0], [0.42, 0.26, 0.42], [0, 0, 0], 0.04));
    if (slot === "corner")
      add(
        o.M(o.G.box, W2, [0, 0.35, 0], [0.8, 0.7, 0.5], [0, 0, 0], 0.03),
        o.M(o.G.box, o.toon(0xe8e8ee), [0, 0.86, 0], [0.62, 0.3, 0.42], [0, 0, 0], 0.04),
        o.M(o.G.box, o.toon(0xffffff), [0, 0.99, 0.12], [0.36, 0.01, 0.22]),
      );
    if (slot === "tall")
      add(
        o.M(o.G.box, o.toon(0xeeeeee), [0, 0.5, 0], [0.4, 1.0, 0.4], [0, 0, 0], 0.04),
        o.M(o.G.cyl, o.glow(0x8fd3ff, { transparent: true, opacity: 0.75 }), [0, 1.25, 0], [0.17, 0.5, 0.17]),
      );
    if (slot === "stand")
      add(
        o.M(o.G.box, o.toon(0xd63a4a), [0, 0.9, 0], [0.9, 1.8, 0.6], [0, 0, 0], 0.03),
        o.M(o.G.box, o.glow(0xbfe6ff, { transparent: true, opacity: 0.8 }), [-0.1, 1.05, 0.31], [0.55, 1.0, 0.01]),
      );
    if (slot === "yardA") {
      add(o.M(o.G.box, W1, [0, 0.5, 0], [1.4, 0.06, 0.8], [0, 0, 0], 0.04));
      for (const z of [-0.65, 0.65]) add(o.M(o.G.box, W1, [0, 0.28, z], [1.4, 0.05, 0.25], [0, 0, 0], 0.04));
      add(o.M(o.G.cyl, o.toon(0xdddddd), [0, 1.1, 0], [0.025, 1.3, 0.025]), o.M(o.G.cone, o.toon(0xff7a6a), [0, 1.85, 0], [1.1, 0.4, 1.1], [0, 0, 0], 0.03));
    }
    if (slot === "yardB") {
      const c = 0x3a6aa8;
      for (const x of [-0.7, 0.7]) add(o.M(o.G.box, o.toon(c), [x, 0.9, 0], [0.08, 1.8, 0.08], [0, 0, 0], 0.08));
      add(o.M(o.G.box, o.toon(c), [0, 1.8, 0], [1.5, 0.08, 0.08], [0, 0, 0], 0.08));
      for (const x of [-0.2, 0.2]) add(o.M(o.G.cyl, o.toon(0x888888), [x, 1.2, 0], [0.01, 1.2, 0.01]));
      add(o.M(o.G.box, o.toon(0xffd34f), [0, 0.6, 0], [0.5, 0.05, 0.25], [0, 0, 0], 0.08));
    }
    if (slot === "yardC")
      add(
        o.M(o.G.cyl, o.toon(0x444444), [0, 1.3, 0], [0.05, 2.6, 0.05]),
        o.M(o.G.box, o.toon(0xffffff), [0, 2.6, 0.12], [0.9, 0.6, 0.04], [0, 0, 0], 0.05),
        o.M(o.G.tor, o.toon(0xff6a2a), [0, 2.35, 0.35], [0.2, 0.2, 0.3], [Math.PI / 2, 0, 0]),
      );
    return g;
  }

  // ---------- props ----------
  /** The sky behind a window pane. */
  function glassTex() {
    return o.tex(128, 192, (c, w, h) => {
      const g2 = c.createLinearGradient(0, 0, 0, h);
      g2.addColorStop(0, "#7ec8ff");
      g2.addColorStop(1, "#dff1ff");
      c.fillStyle = g2;
      c.fillRect(0, 0, w, h);
      c.fillStyle = "#fff";
      for (const [x, y, r] of [
        [30, 50, 16],
        [50, 46, 20],
        [72, 52, 14],
        [90, 120, 12],
        [106, 116, 16],
      ]) {
        c.beginPath();
        c.arc(x, y, r, 0, Math.PI * 2);
        c.fill();
      }
    });
  }
  function rugTex([a, b]) {
    return o.tex(256, 256, (c, w) => {
      c.fillStyle = a;
      c.beginPath();
      c.arc(w / 2, w / 2, w / 2, 0, Math.PI * 2);
      c.fill();
      c.strokeStyle = b;
      c.lineWidth = 6;
      for (const r of [118, 100, 44]) {
        c.beginPath();
        c.arc(w / 2, w / 2, r, 0, Math.PI * 2);
        c.stroke();
      }
      c.fillStyle = b;
      for (let k = 0; k < 12; k++) {
        const a2 = (k / 12) * Math.PI * 2;
        c.beginPath();
        c.arc(w / 2 + Math.cos(a2) * 72, w / 2 + Math.sin(a2) * 72, 8, 0, Math.PI * 2);
        c.fill();
      }
    });
  }
}
