import * as THREE from "three";

/**
 * Walk view: the floor plan read from the world, collisions, floors and ramps, free spots.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupCollide(o) {
  Object.defineProperties(o, {
    INTRO_MS: { get: () => INTRO_MS, configurable: true },
    v3w: { get: () => v3w, configurable: true },
    v3y: { get: () => v3y, configurable: true },
    walkCollide: { get: () => walkCollide, configurable: true },
    walkFloor: { get: () => walkFloor, configurable: true },
    walkFree: { get: () => walkFree, configurable: true },
    walkHeight: { get: () => walkHeight, configurable: true },
    walkHits: { get: () => walkHits, configurable: true },
    walkLevel: { get: () => walkLevel, configurable: true },
    walkLevelUnder: { get: () => walkLevelUnder, configurable: true },
    walkLevels: { get: () => walkLevels, configurable: true },
    walkPeople: { get: () => walkPeople, configurable: true },
    walkReadPeople: { get: () => walkReadPeople, configurable: true },
    walkSight: { get: () => walkSight, configurable: true },
    walkSolids: { get: () => walkSolids, configurable: true },
    walkYield: { get: () => walkYield, configurable: true },
  });
  const { PR, WK, extras } = o;
  function walkSolids() {
    WK.dirty = false;
    o.world.updateMatrixWorld(true);
    const skip = new Set();
    for (const it of [...o.agents3d, ...extras()]) skip.add(it.hud).add(it.ch?.g); // characters move: they are circles, read each frame
    const levels = walkLevels(),
      per = levels.map(() => []),
      b = new THREE.Box3();
    const backdrop = o.world.userData.backdrop; // scenery outside, beyond the walls: never walked, not part of the bounds
    (function walk(ob) {
      if (skip.has(ob) || !ob.visible || ob === backdrop) return;
      if (ob.isMesh) {
        b.setFromObject(ob);
        const h = b.max.y - b.min.y,
          w = b.max.x - b.min.x,
          d = b.max.z - b.min.z,
          m = ob.material;
        const faint = m && m.transparent && m.opacity < 0.3 && h < 1.5; // light cones and glows; glass walls are high and stay solid
        const floor = w > 6 && d > 3 && h < 0.6;
        if (!ob.userData.batch && !ob.userData.walk && h >= 0.25 && !faint && !floor) {
          // the same test on every floor of a map with decks
          levels.forEach((y, i) => {
            if (b.min.y < y + 1.3 && b.max.y > y + 0.12) per[i].push({ x0: b.min.x, z0: b.min.z, x1: b.max.x, z1: b.max.z, tall: b.max.y > y + 2 });
          });
        }
      }
      for (const c of ob.children) walk(c);
    })(o.world);
    // what a map marks as not walkable without drawing it: water between the boats of a floating market
    for (const r of WK.lay?.blocked?.() ?? []) per[0].push({ ...r, tall: false });
    WK.solidsAt = per;
    WK.solids = per[0];
    backdrop?.removeFromParent();
    b.setFromObject(o.world);
    if (backdrop) o.world.add(backdrop);
    WK.bounds = WK.homeBounds = { x0: b.min.x + 0.5, z0: b.min.z + 0.5, x1: b.max.x - 0.5, z1: b.max.z - 0.5, y1: b.max.y };
    o.walkMapStatic(); // the minimap draws the office's own floor plan (the city is far too big for it)
    // in the city (master plan H5) the player walks out to the play area's edge; city.js blocks buildings and water
    const CB = o.CITY?.group?.parent && o.CITY.bounds;
    if (CB) WK.bounds = { x0: Math.min(CB.x0, WK.bounds.x0), z0: Math.min(CB.z0, WK.bounds.z0), x1: Math.max(CB.x1, WK.bounds.x1), z1: Math.max(CB.z1, WK.bounds.z1), y1: WK.bounds.y1 };
  }
  /** The floors above the ground (a layout's `decks`, or its one `deck`) and the ramps between them. */
  const walkDecks = () => WK.lay?.decks ?? (WK.lay?.deck ? [WK.lay.deck] : []);
  const walkRamps = () => [].concat(WK.lay?.stairs ?? []);
  /** The heights one stands at: the ground, then every deck. */
  const walkLevels = () => [...new Set([0, ...walkDecks().map((d) => d.y)])].sort((a, b) => a - b);
  /** The level nearest to height y. */
  const walkLevel = (y) => walkLevels().reduce((a, b) => (Math.abs(b - y) < Math.abs(a - y) ? b : a), 0);
  /** The highest floor under (x, z) no higher than `top`: a deck, or the ground. */
  const walkLevelUnder = (x, z, top) => {
    // the ground counts only when it is not above `top`: a cave below it (a burrow) is reached down there
    const y = walkDecks().reduce(
      (a, d) => (d.y <= top + 0.1 && d.y > a && x >= d.x0 && x <= d.x1 && z >= d.z0 && z <= d.z1 ? d.y : a),
      top >= -0.1 ? 0 : -Infinity,
    );
    return y === -Infinity ? 0 : y;
  };
  /** The obstacles of the floor the player is on (or of the one nearest to height y). */
  const walkFloor = (y = WK.y) => WK.solidsAt?.[walkLevels().indexOf(walkLevel(y))] ?? WK.solids;
  /**
   * The height of the floor at (x, z) for someone now at height `cur`, or null where there is nothing to stand on within
   * a step up or down: the edge of a deck, the side of the stairs. Under the low end of the stairs there is no headroom.
   */
  function walkHeight(x, z, cur) {
    const inside = (r) => x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1,
      // a ramp rises along x (y0 at x0, y1 at x1), or along z with `alongZ`
      ramps = walkRamps()
        .filter(inside)
        .map((s) => (s.alongZ ? s.y0 + ((s.y1 - s.y0) * (z - s.z0)) / (s.z1 - s.z0) : s.y0 + ((s.y1 - s.y0) * (x - s.x0)) / (s.x1 - s.x0)));
    let best = null;
    // the ground, except where a layout cuts a hole in it (a shaft going down from the surface)
    const ground = (WK.lay?.holes?.() ?? []).some(inside) ? [] : [0];
    for (const h of [
      ...ground,
      ...walkDecks()
        .filter(inside)
        .map((d) => d.y),
      ...ramps,
      o.cityHeight?.(x, z) ?? 0, // a city bridge's deck (city.js)
    ])
      if (Math.abs(h - cur) <= 0.5 && (best === null || h > best)) best = h;
    if (best !== null && ramps.some((r) => r - best > 0.5 && r - best < 2.0)) return null; // no headroom under the low end of a ramp
    return best;
  }
  const walkHits = (p, s, r) => {
    const cx = Math.max(s.x0, Math.min(p.x, s.x1)),
      cz = Math.max(s.z0, Math.min(p.z, s.z1));
    return (p.x - cx) ** 2 + (p.z - cz) ** 2 < (r - 0.01) ** 2;
  };
  const walkPeople = []; // {x, z, r} of every other character, refreshed each step
  const v3w = new THREE.Vector3();
  function walkReadPeople() {
    walkPeople.length = 0;
    for (const it of [...o.agents3d, ...extras()]) {
      if (!it.ch?.g) continue;
      it.ch.g.getWorldPosition(v3w);
      walkPeople.push({ x: v3w.x, y: v3w.y, z: v3w.z, r: 0.32 * (it.ch.g.scale.x / 1.15) });
    }
  }
  /** Pushes the player's circle out of every solid and every character. A step that would end inside one is undone. */
  function walkCollide(p, from) {
    const solids = walkFloor();
    for (let k = 0; k < 4; k++) {
      for (const s of solids) {
        const cx = Math.max(s.x0, Math.min(p.x, s.x1)),
          cz = Math.max(s.z0, Math.min(p.z, s.z1));
        const dx = p.x - cx,
          dz = p.z - cz,
          d2 = dx * dx + dz * dz;
        if (d2 >= PR * PR) continue;
        if (d2 > 1e-8) {
          const d = Math.sqrt(d2);
          p.x = cx + (dx / d) * PR;
          p.z = cz + (dz / d) * PR;
        } else {
          const l = p.x - s.x0,
            r = s.x1 - p.x,
            t = p.z - s.z0,
            bt = s.z1 - p.z,
            m = Math.min(l, r, t, bt);
          if (m === l) p.x = s.x0 - PR;
          else if (m === r) p.x = s.x1 + PR;
          else if (m === t) p.z = s.z0 - PR;
          else p.z = s.z1 + PR;
        }
      }
      for (const c of walkPeople) {
        if (Math.abs(c.y - WK.y) > 1.2) continue; // on another floor
        const dx = p.x - c.x,
          dz = p.z - c.z,
          d = Math.hypot(dx, dz),
          min = PR + c.r;
        if (d >= min) continue;
        if (d > 1e-4) {
          p.x = c.x + (dx / d) * min;
          p.z = c.z + (dz / d) * min;
        } else p.x += min;
      }
    }
    // the city's buildings and the river (city.js): a step into one is undone, sliding along it when one axis is free
    if (from && o.cityBlocked?.(p.x, p.z) && !o.cityBlocked(from.x, from.z)) {
      if (!o.cityBlocked(p.x, from.z)) p.z = from.z;
      else if (!o.cityBlocked(from.x, p.z)) p.x = from.x;
      else (p.x = from.x), (p.z = from.z);
    }
    const B = WK.bounds;
    p.x = Math.max(B.x0, Math.min(B.x1, p.x));
    p.z = Math.max(B.z0, Math.min(B.z1, p.z));
    if (from && solids.some((s) => walkHits(p, s, PR))) {
      p.x = from.x;
      p.z = from.z;
    }
  }
  /** How far along a→b (0..1) the camera can go before a high solid. */
  function walkSight(ax, az, bx, bz) {
    let best = 1;
    const dx = bx - ax,
      dz = bz - az,
      pad = 0.25;
    for (const s of walkFloor()) {
      if (!s.tall) continue;
      const x0 = s.x0 - pad,
        x1 = s.x1 + pad,
        z0 = s.z0 - pad,
        z1 = s.z1 + pad;
      if (ax > x0 && ax < x1 && az > z0 && az < z1) continue;
      let t0 = 0,
        t1 = 1;
      if (Math.abs(dx) < 1e-9) {
        if (ax < x0 || ax > x1) continue;
      } else {
        const a = (x0 - ax) / dx,
          c = (x1 - ax) / dx;
        t0 = Math.max(t0, Math.min(a, c));
        t1 = Math.min(t1, Math.max(a, c));
      }
      if (Math.abs(dz) < 1e-9) {
        if (az < z0 || az > z1) continue;
      } else {
        const a = (z0 - az) / dz,
          c = (z1 - az) / dz;
        t0 = Math.max(t0, Math.min(a, c));
        t1 = Math.min(t1, Math.max(a, c));
      }
      if (t0 <= t1 && t0 < best) best = t0;
    }
    return best;
  }

  /** The free spot nearest to (x, z) where the player's circle fits, or null when there is none within 6 units. */
  function walkFree(x, z, y = 0) {
    const B = WK.bounds,
      p = { x, z, y },
      solids = walkFloor(y);
    const ok = () =>
      p.x >= B.x0 &&
      p.x <= B.x1 &&
      p.z >= B.z0 &&
      p.z <= B.z1 &&
      walkHeight(p.x, p.z, y) === y &&
      !o.cityBlocked?.(p.x, p.z) &&
      !solids.some((s) => walkHits(p, s, PR + 0.03)) &&
      !walkPeople.some((c) => Math.abs(c.y - y) < 1.2 && Math.hypot(p.x - c.x, p.z - c.z) < PR + c.r);
    if (ok()) return p;
    for (let r = 0.4; r <= 6; r += 0.4)
      for (let a = 0; a < 16; a++) {
        p.x = x + Math.cos(a * 0.3927) * r;
        p.z = z + Math.sin(a * 0.3927) * r;
        if (ok()) return p;
      }
    return null;
  }
  const v3y = new THREE.Vector3(),
    INTRO_MS = 1500;
  /** A walking agent never ends a step inside the player: it is put back on the player's edge, so it slides round. */
  function walkYield(it, ch) {
    if (WK.fly || WK.y > 1.2) return;
    ch.getWorldPosition(v3y);
    const dx = v3y.x - WK.pos.x,
      dz = v3y.z - WK.pos.z,
      d = Math.hypot(dx, dz),
      min = (PR + 0.34) * (WK.pinned > 1 ? 1.8 : 1); // a player held in place for a second gets more room
    if (d >= min) return;
    const nx = d > 1e-3 ? dx / d : 1,
      nz = d > 1e-3 ? dz / d : 0;
    v3y.x = WK.pos.x + nx * min - nz * 0.02; // the small sideways part gets a head-on agent moving round
    v3y.z = WK.pos.z + nz * min + nx * 0.02;
    it.group.worldToLocal(v3y);
    ch.position.x = v3y.x;
    ch.position.z = v3y.z;
  }
}
