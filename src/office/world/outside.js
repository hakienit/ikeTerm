import { OUTSIDE } from "../catalog.js";
import * as THREE from "three";

/**
 * The outside of a map: ground, streets, lamps and buildings round it.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupOutside(o) {
  Object.defineProperties(o, {
    surroundings: { get: () => surroundings, configurable: true },
  });
  const { WK, envModel, floorTex, keep, realMat, stdMat } = o;
  /** Floor plan from the world itself: every mesh that stands on the floor is a rectangle; high ones also stop the camera. */
  // A pitched roof: a prism along x with its ridge up, its triangle in the y-z plane (apex at y = 1, eaves at y = -0.5,
  // z = ±0.866). It was a three-sided cylinder only laid on its side, so its ridge pointed sideways and roofs leaned.
  let prism = null;
  /** A pitched roof over a building w × d with walls `top` high, its ridge `rise` above them. */
  const roof = (out, m, x, top, z, w, d, rise) => out.add(o.M(prism, m, [x, top + rise / 3, z], [w, rise / 1.5, d / 1.732]));
  /**
   * The outside round a building, for every map (the user: realism is a rule of all maps, not one map's fix), in the
   * map's own style (OUTSIDE): the ground under and round the building, a street in front and on the right with kerbs
   * and markings, lamps and things on the pavement, and buildings across the streets and behind, where the overview
   * looks past them. It is the world's backdrop: the overview frames the office without it, and nobody walks there. A
   * map with an outside of its own (a tower floor over a city) sets world.userData.backdrop itself.
   */
  function surroundings() {
    const ob = OUTSIDE[WK.map] ?? OUTSIDE.default;
    o.world.updateMatrixWorld(true);
    const bb = new THREE.Box3().setFromObject(o.world),
      out = new THREE.Group();
    o.world.userData.backdrop = out;
    o.world.add(out);
    const x0 = bb.min.x,
      x1 = bb.max.x,
      zB = bb.min.z,
      zF = bb.max.z,
      xc = (x0 + x1) / 2,
      zc = (zB + zF) / 2,
      PW = 4,
      RW = ob.road,
      far = 90 + Math.max(x1 - x0, zF - zB) / 2,
      G0 = ob.groundY ?? -0.15; // the ground, one step below the office floor (lower round a station platform)
    let sd = ob.seed;
    const r = () => (sd = (sd * 1664525 + 1013904223) >>> 0) / 4294967296,
      span = (a) => a[0] + r() * (a[1] - a[0]);
    const box = (m, w, h, d, x, y, z) => out.add(o.M(o.G.box, m, [x, y + h / 2, z], [w, h, d]));
    const flat = (m, w, d, x, z, y) => box(m, w, 0.1, d, x, y - 0.1, z);
    const grass =
      ob.ground === "snow"
        ? stdMat(0xf2f6fa, 0.9)
        : ob.ground === "sand"
          ? stdMat(0xe0c493, 0.95) // warm sand: the paler tone read as grey in the evening light
          : o.toon(0xffffff, { map: floorTex(["#5f8a4a", "#557e42", "grass"], [far / 2, far / 2]) });
    const bark = stdMat(0x6b4f36, 0.9),
      leaf = [stdMat(0x4c8f4f, 0.85), stdMat(0x5fa05a, 0.85), stdMat(0x3f7a48, 0.85)];
    if (ob.river) {
      // a wide river round the map: the water, the far bank behind with palms
      flat(stdMat(0x5fae9d, 0.3, 0.05), far * 2, far * 2, xc, zc, G0 - 0.3);
      flat(grass, far * 2, far, xc, zB - 24 - far / 2, G0 + 0.1);
      for (let x = xc - far; x < xc + far; x += 5 + r() * 4) {
        const k = 1 + r() * 0.5,
          tx = x,
          tz = zB - 25 - r() * 6;
        out.add(o.M(o.G.cyl, bark, [tx, G0 + 2.5 * k, tz], [0.18 * k, 5 * k, 0.18 * k], [0, 0, 0.15]));
        for (let f = 0; f < 6; f++)
          out.add(o.M(o.G.sph, leaf[f % 3], [tx + Math.cos(f) * 1.1 * k, G0 + 5 * k, tz + Math.sin(f) * 1.1 * k], [1.3 * k, 0.25 * k, 0.5 * k], [0, -f, 0.3]));
      }
    } else {
      flat(
        ob.ground === "grass" || ob.ground === "snow" || ob.ground === "sand" ? grass : realMat("pavement", far * 2, far * 2),
        far * 2,
        far * 2,
        xc,
        zc,
        G0 - 0.02,
      );
      // the pavement round the building, where there is a street or a paved site; none in a forest, a field or the snow
      if (RW || ob.ground === "pavement") flat(realMat("pavement", x1 - x0 + 2 * PW, zF - zB + 2 * PW), x1 - x0 + 2 * PW, zF - zB + 2 * PW, xc, zc, G0 - 0.01);
    }
    const sx0 = x1 + PW,
      sz0 = zF + PW;
    const at = (id, fit, x, z, ry) => {
      const m = envModel(id, fit);
      if (!m) return false;
      m.position.set(x, G0 - 0.1, z);
      m.rotation.y = ry;
      out.add(m);
      return true;
    };
    // a tree: a trunk and a crown or two (Poly Haven's trees are too heavy); `k` its size
    const tree = (x, z, k) => {
      if (ob.pines) {
        out.add(o.M(o.G.cyl, bark, [x, G0 + 0.6 * k, z], [0.18 * k, 1.2 * k, 0.18 * k]));
        for (let t = 0; t < 3; t++) out.add(o.M(o.G.cone, leaf[2], [x, G0 + (1.6 + t * 1.1) * k, z], [(1.5 - t * 0.4) * k, 1.6 * k, (1.5 - t * 0.4) * k]));
        out.add(o.M(o.G.cone, stdMat(0xf4f8fb, 0.9), [x, G0 + 4.1 * k, z], [0.45 * k, 0.5 * k, 0.45 * k]));
        return;
      }
      out.add(o.M(o.G.cyl, bark, [x, G0 + 1.2 * k, z], [0.2 * k, 2.4 * k, 0.2 * k]));
      out.add(o.M(o.G.sph, leaf[(r() * 3) | 0], [x, G0 + 3.1 * k, z], [1.6 * k, 1.4 * k, 1.6 * k]));
      if (r() < 0.6) out.add(o.M(o.G.sph, leaf[(r() * 3) | 0], [x + 0.6 * k, G0 + 3.8 * k, z - 0.4 * k], [1.0 * k, 0.9 * k, 1.0 * k]));
    };
    /** True where something drawn outside would hide the office from the overview (in front and on the right, near). */
    const hides = (x, z) => x > x1 - 2 && z > zB && x < x1 + 14 && z < zF + 14;
    if (RW) {
      flat(realMat("asphalt", far * 2, RW), far * 2, RW, xc, sz0 + RW / 2, G0 + 0.01); // the street in front
      flat(realMat("asphalt", RW, far * 2), RW, far * 2, sx0 + RW / 2, zc, G0 + 0.011); // and on the right
      const kerb = stdMat(0xc9c6bf, 0.9),
        paint = o.glow(0xf2f0e6);
      box(kerb, far * 2, 0.15, 0.25, xc, G0 - 0.1, sz0);
      box(kerb, 0.25, 0.15, far * 2, sx0, G0 - 0.1, zc);
      if (ob.parking)
        // a car park in front: white bays across its whole width, no line down the middle
        for (let x = xc - far; x < xc + far; x += 2.6) box(paint, 0.18, 0.02, RW / 2 - 1, x, G0 + 0.012, sz0 + RW / 4);
      else {
        for (let x = xc - far; x < xc + far; x += 6) box(paint, 3, 0.02, 0.22, x, G0 + 0.012, sz0 + RW / 2);
        for (let z = zc - far; z < zc + far; z += 6) box(paint, 0.22, 0.02, 3, sx0 + RW / 2, G0 + 0.012, z);
      }
      const lampH = 5.5;
      for (let x = x0 + 4; x < x1; x += 12)
        if (!at(ob.lamp, { h: lampH }, x, sz0 - 0.6, Math.PI)) box(stdMat(0x2b2e33, 0.5, 0.6), 0.12, lampH, 0.12, x, G0, sz0 - 0.6);
      for (let z = zB + 4; z < zF; z += 12) at(ob.lamp, { h: lampH }, sx0 - 0.6, z, -Math.PI / 2);
      // what stands on the pavement, by turns, between the lamps
      ob.props.forEach((id, k) => {
        for (let x = x0 + 8 + k * 3; x < x1 - 2; x += 12 + k * 4)
          at(id, id.includes("shrub") || id.includes("fern") ? { h: 1.2 } : { h: 0.9 }, x, zF + PW / 2, r() * 6);
      });
      if (ob.streetTrees) for (let x = x0 + 10; x < x1 - 4; x += 12) tree(x, sz0 - 1.4, 0.8 + r() * 0.2); // trees along the kerb
    }
    // the land round the building, as the setting has it: woods, hills on the horizon, a lake, a fence
    if (ob.hills)
      for (let k = 0; k < 9; k++) {
        const a = Math.PI * (0.55 + (k / 8) * 1.1),
          rad = far * (0.65 + r() * 0.25);
        out.add(
          o.M(
            o.G.sph,
            stdMat([0x5f8f52, 0x6a9a5a, 0x557e48][k % 3], 0.95),
            [xc + Math.cos(a) * rad, G0 - 6, zc + Math.sin(a) * rad],
            [26 + r() * 18, 14 + r() * 10, 22 + r() * 14],
          ),
        );
      }
    if (ob.fields)
      // the neighbours' fields: a patchwork of crops round the farm, never in front of it
      for (let k = 0; k < 26; k++) {
        const a = r() * Math.PI * 2,
          rad = Math.max(x1 - x0, zF - zB) / 2 + 10 + r() * 45,
          x = xc + Math.cos(a) * rad,
          z = zc + Math.sin(a) * rad;
        if (!hides(x, z)) box(stdMat([0xd9b85a, 0x8fbf5a, 0x9a7048, 0xc9d46a, 0x6fa84f][k % 5], 0.95), 14 + r() * 12, 0.05, 10 + r() * 10, x, G0 - 0.05, z);
      }
    if (ob.sea) {
      // the sea behind the coast: water to the horizon, a strip of beach
      flat(stdMat(0x3f7fb8, 0.25, 0.05), far * 2, far, xc, zB - 30 - far / 2, G0 + 0.02);
      flat(stdMat(0xe6d9b8, 0.95), far * 2, 8, xc, zB - 26, G0 + 0.015);
    }
    if (ob.runway) {
      // the runway behind the apron: asphalt, its centre line, edge lights; grass on both sides
      const rz = zB - 26;
      flat(realMat("asphalt", far * 2, 22), far * 2, 22, xc, rz, G0 + 0.01);
      for (let x = xc - far; x < xc + far; x += 10) box(o.glow(0xf2f0e6), 5, 0.02, 0.4, x, G0 + 0.012, rz);
      for (let x = xc - far; x < xc + far; x += 5) for (const s of [-1, 1]) box(o.glow(s > 0 ? 0xffd86b : 0x7fd3ff), 0.25, 0.2, 0.25, x, G0, rz + s * 10.5);
      flat(grass, far * 2, 16, xc, rz + 19, G0 + 0.005);
    }
    if (ob.lake) {
      const lx = x0 - 24,
        lz = zB - 16;
      out.add(o.M(o.G.cyl, stdMat(0xcfc6b4, 0.9), [lx, G0 - 0.06, lz], [22, 0.1, 13]), o.M(o.G.cyl, o.glow(0x67b8e0), [lx, G0 - 0.02, lz], [21, 0.06, 12]));
    }
    for (let k = 0; k < (ob.trees ?? 0); k++) {
      const a = r() * Math.PI * 2,
        rad = Math.max(x1 - x0, zF - zB) / 2 + 4 + r() * 26,
        x = xc + Math.cos(a) * rad,
        z = zc + Math.sin(a) * rad;
      if (!hides(x, z) && !(RW && (Math.abs(z - (sz0 + RW / 2)) < RW / 2 + 1 || Math.abs(x - (sx0 + RW / 2)) < RW / 2 + 1))) tree(x, z, 0.8 + r() * 0.6);
    }
    if (ob.fence) {
      // a security fence of wire mesh on posts, round the building on the pavement's edge
      const fm = stdMat(0x8d95a6, 0.5, 0.6),
        mesh = o.glow(0x9aa3ad, { transparent: true, opacity: 0.25, depthWrite: false, side: THREE.DoubleSide }),
        fx0 = x0 - PW + 0.4,
        fx1 = x1 + PW - 0.4,
        fz0 = zB - PW + 0.4,
        fz1 = zF + PW - 0.4;
      for (const [ax, az, bx2, bz2] of [
        [fx0, fz0, fx1, fz0],
        [fx0, fz0, fx0, fz1],
      ]) {
        const alongX = az === bz2,
          len = alongX ? bx2 - ax : bz2 - az;
        box(mesh, alongX ? len : 0.02, 2.2, alongX ? 0.02 : len, (ax + bx2) / 2, G0, (az + bz2) / 2);
        for (let t = 0; t <= len; t += 3) box(fm, 0.08, 2.3, 0.08, alongX ? ax + t : ax, G0, alongX ? az : az + t);
      }
    }
    if (!ob.build) return;
    // the buildings behind and on the left, where the overview looks past them
    const glassBand = stdMat(0x4f6d8a, 0.15, 0.4),
      darkBand = stdMat(0x2c3138, 0.4),
      roofM = stdMat(0x4a3b36, 0.8),
      pastel = [0xe9dcc9, 0xd8e2e6, 0xe8d0c0, 0xdfe6d2, 0xf0e6c8];
    prism ??= keep("prism2", () => new THREE.CylinderGeometry(1, 1, 1, 3).rotateY(Math.PI / 2).rotateZ(Math.PI / 2));
    const building = (x, z, w, d, h) => {
      switch (ob.build) {
        case "offices": // plaster with a glass band to every floor
          box(realMat("plaster", w, h), w, h, d, x, G0 - 0.1, z);
          for (let f = 1.1; f < h - 1; f += 3.4) box(glassBand, w + 0.05, 2.0, d + 0.05, x, G0 + f, z);
          break;
        case "warehouse": // brick sheds with a sawtooth roof and a chimney here and there
          box(realMat("brick", w, h), w, h, d, x, G0 - 0.1, z);
          // the sawtooth: each 3 m bay a roof sloping up to a glazed north light, standing on the shed's flat top
          for (let k = 0; k < Math.floor(w / 3); k++) {
            const bx = x - w / 2 + k * 3,
              top = G0 - 0.1 + h,
              t = o.M(o.G.box, roofM, [bx + 1.5, top + 0.6, z], [3.23, 0.12, d]);
            t.rotation.z = 0.38;
            out.add(t);
            box(glassBand, 0.06, 1.2, d - 0.2, bx + 3, top, z);
          }
          if (r() < 0.4) out.add(o.M(o.G.cyl, realMat("brick", 2, 8), [x + w / 3, G0 + h + 3, z], [0.5, 6, 0.5]));
          for (let k = 0; k < Math.floor(w / 4); k++) box(darkBand, 1.6, 2.2, d + 0.05, x - w / 2 + 2 + k * 4, G0 + h - 3.2, z);
          break;
        case "houses": // a pastel house with a pitched roof and two windows
          box(o.toon(pastel[(r() * pastel.length) | 0]), w, h, d, x, G0 - 0.1, z);
          roof(out, roofM, x, G0 - 0.1 + h, z, w + 0.5, d + 0.6, d * 0.45); // a gable, its ridge along the street
          for (const s of [-1, 1]) box(darkBand, 1.0, 1.2, d + 0.05, x + (s * w) / 4, G0 + h / 2, z);
          break;
        case "pavilions": // one or two floors of glass between white slabs
          for (let f = 0; f < h; f += 3.5) {
            box(stdMat(0xf2f2ef, 0.6), w, 0.35, d, x, G0 + f - 0.1, z);
            box(glassBand, w - 0.3, 3.1, d - 0.3, x, G0 + f + 0.25, z);
          }
          box(stdMat(0xf2f2ef, 0.6), w + 0.6, 0.4, d + 0.6, x, G0 + Math.ceil(h / 3.5) * 3.5 - 0.1, z);
          break;
        case "glass": // dark glass towers, a thin mullion band to every floor
          box(stdMat(0x1f2a3d, 0.15, 0.6), w, h, d, x, G0 - 0.1, z);
          for (let f = 3.4; f < h; f += 3.4) box(stdMat(0x5a6a80, 0.4, 0.5), w + 0.05, 0.12, d + 0.05, x, G0 + f, z);
          break;
        case "sheds": // corrugated metal sheds: ribs down the walls, a low pitched roof, a roller door
          box(stdMat(0xb9c0c8, 0.5, 0.5), w, h, d, x, G0 - 0.1, z);
          for (let k = 0; k < Math.floor(w / 0.8); k++) box(stdMat(0x9aa2ab, 0.5, 0.5), 0.08, h - 0.2, d + 0.06, x - w / 2 + 0.4 + k * 0.8, G0 - 0.1, z);
          roof(out, stdMat(0x8a939d, 0.6, 0.4), x, G0 - 0.1 + h, z, w + 0.3, d + 0.3, d * 0.16); // a low pitch
          box(stdMat(0x5a626b, 0.6, 0.4), Math.min(4, w / 2), 3.2, d + 0.08, x, G0 - 0.1, z);
          break;
        case "neon": // dark shopfronts with a glowing sign over the window
          box(stdMat(0x2a2633, 0.8), w, h, d, x, G0 - 0.1, z);
          box(darkBand, w - 1, 2.2, d + 0.05, x, G0 + 0.3, z);
          box(o.glow([0xff5ad1, 0x5ad1ff, 0xf2e24e, 0x9b7fe0][(r() * 4) | 0]), w * 0.6, 0.35, d + 0.1, x, G0 + 2.8, z);
          for (let f = 3.6; f < h - 1; f += 3) box(stdMat(0x4a4560, 0.3, 0.3), w - 1.2, 1.2, d + 0.05, x, G0 + f, z);
          break;
        case "stilts": // a wooden house on stilts over the water, a thatched roof
          for (const sx of [-1, 1])
            for (const sz of [-1, 1]) box(stdMat(0x5e4028, 0.9), 0.2, 1.6, 0.2, x + sx * (w / 2 - 0.3), G0 - 0.4, z + sz * (d / 2 - 0.3));
          box(stdMat(0x8a5a34, 0.85), w, h - 1.2, d, x, G0 + 1.2, z);
          box(darkBand, 1.2, 1.0, d + 0.05, x - w / 4, G0 + 2.0, z);
          roof(out, stdMat(0xc9a45c, 0.95), x, G0 + h, z, w + 0.8, d + 0.8, d * 0.45);
          break;
        case "lofts": // painted brick, a tall steel window to every bay of every floor
          box(realMat("brick", w, h), w, h, d, x, G0 - 0.1, z);
          box(o.toon([0xb5473a, 0x2f4a6b, 0x3a5a4a][(r() * 3) | 0]), w + 0.05, 0.5, d + 0.05, x, G0 + h - 0.6, z); // a painted cornice
          for (let f = 0.8; f < h - 1.6; f += 3.2)
            for (let k = 0; k < Math.floor(w / 2.4); k++) box(glassBand, 1.4, 2.0, d + 0.05, x - w / 2 + 1.2 + k * 2.4, G0 + f, z);
          break;
        case "concrete": // beige precast concrete with thin dark strip windows
          box(o.toon(0xcdbfa6), w, h, d, x, G0 - 0.1, z);
          for (let f = 1.4; f < h - 1; f += 3.0) box(darkBand, w + 0.05, 0.9, d + 0.05, x, G0 + f, z);
          break;
        default: // shops: a coloured front, a dark shop window, an awning
          box(o.toon(pastel[(r() * pastel.length) | 0]), w, h, d, x, G0 - 0.1, z);
          box(darkBand, w - 1, 2.2, d + 0.05, x, G0 + 0.3, z);
          box(o.toon([0xb5473a, 0x2f6f5a, 0x3a5a9a][(r() * 3) | 0]), w - 0.6, 0.15, 1.4, x, G0 + 2.7, z + d / 2 + 0.6);
      }
    };
    const W0 = ob.build === "houses" ? [7, 9] : ob.build === "warehouse" ? [16, 22] : ob.build === "shops" ? [6, 9] : [10, 14];
    for (let x = x0 - 8; x < x1 + 24;) {
      const w = span(W0);
      building(x + w / 2, zB - 8 - r() * 3, w, ob.build === "houses" ? 7 : 9, span(ob.h));
      x += w + (ob.build === "houses" ? 4 : ob.build === "pavilions" ? 7 : 2);
    }
    for (let z = zc - 12; z < zF + 6;) {
      const w = span(W0);
      building(x0 - 9 - r() * 3, z + w / 2, 9, w, span(ob.h));
      z += w + 3;
    }
    // nothing across the front street: the overview looks from there, and a row of buildings hid the office
  }
}
