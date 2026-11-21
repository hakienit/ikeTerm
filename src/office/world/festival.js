import * as THREE from "three";

/**
 * Festival decorations: one group per festival, on free floor near the lobby, merged.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupFestival(o) {
  Object.defineProperties(o, {
    ambDeco: { get: () => ambDeco, configurable: true },
  });
  const { AMB, SHARED, WK, batchInto, batchable, keep, matKey, rBox, rCyl, rSph, stdMat } = o;
  // One group of decorations for the festival, in free floor near the lobby. Built from shared shapes, then merged.
  function ambDeco(festival) {
    if (AMB.deco && AMB.deco.parent === o.world && AMB.deco.userData.festival === festival) return;
    if (AMB.deco) {
      AMB.deco.removeFromParent();
      AMB.deco.traverse((ob) => {
        if (!ob.userData.batch) return;
        ob.geometry.dispose();
        if (!SHARED.has(ob.material)) ob.material.dispose(); // a merge's own copy of a material
      });
      WK.dirty = true; // the floor plan loses the old decorations
    }
    AMB.deco = null;
    if (festival === "none") return;
    const lobby = WK.zones.find((z) => z.name === "Sảnh");
    if (!lobby) return;
    const spots = ambSpots(lobby, 2);
    if (!spots.length) return;
    const deco = new THREE.Group();
    deco.userData.festival = festival;
    const make = { tet: decoTet, midautumn: decoMidAutumn, halloween: decoHalloween, christmas: decoChristmas }[festival];
    spots.forEach((p, i) => {
      const g = make(i);
      g.position.set(p.x, 0, p.z);
      g.rotation.y = Math.atan2(lobby.x0 + lobby.x1 - 2 * p.x, lobby.z0 + lobby.z1 - 2 * p.z); // facing into the lobby
      deco.add(g);
    });
    o.world.add(deco);
    deco.updateMatrixWorld(true);
    const groups = new Map();
    deco.traverse((ob) => {
      if (!batchable(ob)) return;
      const k = matKey(ob.material);
      (groups.get(k) ?? groups.set(k, []).get(k)).push(ob);
    });
    for (const list of groups.values()) batchInto(deco, list);
    AMB.deco = deco;
    WK.dirty = true; // the decorations are solid
  }
  /** Up to `n` points of free floor in `zone`: 1.4 inside its edges, 1.3 from furniture (a decoration is about 1.6 wide), 2.5 apart. */
  function ambSpots(zone, n) {
    if (WK.dirty) o.walkSolids();
    const out = [],
      clear = (x, z) =>
        x > zone.x0 + 1.4 &&
        x < zone.x1 - 1.4 &&
        z > zone.z0 + 1.4 &&
        z < zone.z1 - 1.4 &&
        !WK.solids.some((s) => x > s.x0 - 1.3 && x < s.x1 + 1.3 && z > s.z0 - 1.3 && z < s.z1 + 1.3) &&
        out.every((p) => Math.hypot(p.x - x, p.z - z) > 2.5);
    // nearest the front edge (the corridor or the door side) first, from both ends
    for (const end of [0, 1]) {
      let best = null;
      for (let z = zone.z1; z > zone.z0; z -= 0.25)
        for (let k = 0; k <= (zone.x1 - zone.x0) / 0.25; k++) {
          const x = end ? zone.x1 - k * 0.25 : zone.x0 + k * 0.25;
          if (!best && clear(x, z)) best = { x, z };
        }
      if (best) out.push(best);
      if (out.length >= n) break;
    }
    return out;
  }
  const glowMat = (key, color, emissive, k = 1) => keep(key, () => new THREE.MeshStandardMaterial({ color, emissive, emissiveIntensity: k, roughness: 0.6 }));
  /** A tree in a pot with blossom: pink peach for one spot, yellow apricot for the other. */
  function decoTet(i) {
    const g = new THREE.Group(),
      flower = glowMat(i ? "mai" : "dao", i ? 0xf5c518 : 0xf4a3c0, i ? 0x6a5000 : 0x5a2034, 0.35);
    rCyl(g, 0.3, 0.42, 0, 0, 0, stdMat(0x8a4a2e, 0.7));
    rCyl(g, 0.045, 1.2, 0, 0.42, 0, stdMat(0x3b2a20, 0.95));
    let s = 7 + i;
    const r = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
    for (let k = 0; k < 12; k++) {
      const a = r() * 6.28,
        d = 0.15 + r() * 0.45;
      rSph(g, 0.13, 0.13, 0.13, Math.cos(a) * d, 1.35 + r() * 0.6, Math.sin(a) * d, flower);
    }
    // a red lantern on a stand beside the pot, and a red envelope's worth of gold
    rCyl(g, 0.02, 1.9, 0.75, 0, 0, stdMat(0x1b1c1f, 0.5, 0.6));
    rBox(g, 0.4, 0.03, 0.03, 0.6, 1.88, 0, stdMat(0x1b1c1f, 0.5, 0.6));
    rSph(g, 0.2, 0.24, 0.2, 0.45, 1.55, 0, glowMat("lanternRed", 0xc8202a, 0xff3a2a, 0.7));
    for (const y of [1.29, 1.81]) rCyl(g, 0.09, 0.04, 0.45, y, 0, stdMat(0xd9a72e, 0.4, 0.6));
    rCyl(g, 0.012, 0.22, 0.45, 1.07, 0, stdMat(0xd9a72e, 0.4, 0.6));
    return g;
  }
  /** A star lantern on a pole and a string of round lanterns. */
  function decoMidAutumn(i) {
    const g = new THREE.Group(),
      pole = stdMat(0x5a4632, 0.9);
    if (!i) {
      rCyl(g, 0.02, 1.7, 0, 0, 0, pole);
      const star = new THREE.Shape();
      for (let k = 0; k < 10; k++) {
        const a = (k / 10) * Math.PI * 2 + Math.PI / 2,
          d = k % 2 ? 0.14 : 0.34;
        star[k ? "lineTo" : "moveTo"](Math.cos(a) * d, Math.sin(a) * d);
      }
      const geo = keep("starGeo", () => new THREE.ExtrudeGeometry(star, { depth: 0.12, bevelEnabled: false }).translate(0, 0, -0.06));
      const m = new THREE.Mesh(geo, glowMat("lanternStar", 0xd8262a, 0xff4a2a, 0.8));
      m.position.set(0, 1.95, 0);
      g.add(m);
      return g;
    }
    for (const x of [-0.9, 0.9]) rCyl(g, 0.025, 2.2, x, 0, 0, pole);
    rBox(g, 1.8, 0.015, 0.015, 0, 2.1, 0, stdMat(0x1b1c1f, 0.6));
    [0xff7a1a, 0xd8262a, 0xf5c518, 0xff7a1a, 0xd8262a].forEach((col, k) => {
      const x = -0.64 + k * 0.32;
      rCyl(g, 0.006, 0.18, x, 1.92, 0, stdMat(0x1b1c1f, 0.6));
      rSph(g, 0.1, 0.13, 0.1, x, 1.8, 0, glowMat("lanternRound" + col, col, col, 0.55));
    });
    return g;
  }
  /** Pumpkins that glow from inside, smallest in front. */
  function decoHalloween(i) {
    const g = new THREE.Group(),
      skin = glowMat("pumpkin", 0xe2701c, 0x5a1e00, 0.5),
      face = glowMat("pumpkinFace", 0x2a1200, 0xffb040, 1.4),
      stem = stdMat(0x3f5a2a, 0.8);
    for (const [x, z, k] of i
      ? [[0, 0, 0.9]]
      : [
          [0, 0, 1],
          [0.55, 0.25, 0.7],
          [-0.45, 0.35, 0.6],
        ]) {
      rSph(g, 0.32 * k, 0.24 * k, 0.32 * k, x, 0.24 * k, z, skin);
      rCyl(g, 0.03 * k, 0.12 * k, x, 0.46 * k, z, stem);
      // two eyes and a mouth, on the side that faces the room
      for (const sd of [-1, 1]) rBox(g, 0.07 * k, 0.07 * k, 0.04 * k, x + sd * 0.1 * k, 0.28 * k, z + 0.3 * k, face);
      rBox(g, 0.2 * k, 0.05 * k, 0.04 * k, x, 0.15 * k, z + 0.3 * k, face);
    }
    return g;
  }
  /** A decorated fir with a star for one spot, presents for the other. */
  function decoChristmas(i) {
    const g = new THREE.Group();
    if (i) {
      [
        [0, 0, 0.45, 0xb3202a],
        [0.5, 0.15, 0.32, 0x2f6b3a],
        [-0.35, 0.3, 0.28, 0xd9a72e],
      ].forEach(([x, z, k, col]) => {
        rBox(g, k, k * 0.8, k, x, 0, z, stdMat(col, 0.6));
        rBox(g, k + 0.01, 0.05, k * 0.2, x, k * 0.8 - 0.02, z, stdMat(0xf2efe8, 0.5));
      });
      return g;
    }
    rCyl(g, 0.08, 0.4, 0, 0, 0, stdMat(0x3b2a20, 0.95));
    const fir = stdMat(0x1f5a32, 0.85);
    for (const [y, rad, h] of [
      [0.35, 0.75, 0.9],
      [0.9, 0.58, 0.8],
      [1.4, 0.4, 0.7],
    ]) {
      const c = new THREE.Mesh(o.G.cone, fir);
      c.scale.set(rad, h, rad);
      c.position.set(0, y + h / 2, 0);
      g.add(c);
    }
    rSph(g, 0.1, 0.1, 0.1, 0, 2.15, 0, glowMat("xmasStar", 0xf5c518, 0xffd24a, 1.2));
    let s = 3;
    const r = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
    for (let k = 0; k < 16; k++) {
      const y = 0.45 + r() * 1.45,
        rad = 0.75 * (1 - (y - 0.35) / 1.9) + 0.02,
        a = r() * 6.28,
        col = [0xff3030, 0xffd24a, 0x4aa8ff][k % 3];
      rSph(g, 0.045, 0.045, 0.045, Math.cos(a) * rad, y, Math.sin(a) * rad, glowMat("bulb" + col, col, col, 1.2));
    }
    return g;
  }
}
