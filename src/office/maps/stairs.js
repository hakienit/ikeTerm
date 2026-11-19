// A switchback stair for a map of many floors (the cutaway tower, the tube houses): one flight a floor along the back
// wall, in two bands that take turns, a wall between them, a landing at each end. Each flight rises along x, the even
// ones towards x1 and the odd ones back towards x0, so a floor's landing at one end leads to the next flight up.

/**
 * Draws the stairs between `x0` and `x1` against the back wall at `zB`, joining the heights in `levels` (the ground
 * first), with `add`. Returns what the layout gives the walk view: `stairs` (its ramps), `landings(y)` (the floor at
 * each end on a level above the ground), and `zCore`, where the core ends towards the front.
 */
export function switchback(kit, add, { x0, x1, zB, levels, lnd = 1.2, wall, step, rail, glass }) {
  const { G, M } = kit,
    xs0 = x0 + lnd,
    xs1 = x1 - lnd,
    run = xs1 - xs0,
    mx = (xs0 + xs1) / 2,
    bands = [
      [zB + 0.1, zB + 1.7],
      [zB + 1.95, zB + 3.55],
    ],
    zCore = zB + 3.55,
    stairs = [];
  const B = (w, h, d, x, y, z, m) => M(G.box, m, [x, y + h / 2, z], [w, h, d]);
  const walkOn = (m) => ((m.userData.walk = true), m);
  const top = levels.at(-1);
  add(B(run, top - levels[0] + 1.0, 0.25, mx, levels[0], zB + 1.825, wall));
  for (let k = 0; k < levels.length - 1; k++) {
    const [za, zb] = bands[k % 2],
      bw = zb - za,
      bz = (za + zb) / 2,
      lo = levels[k],
      FH = levels[k + 1] - lo,
      n = Math.round(FH / 0.2),
      rise = FH / n,
      sw = run / n,
      up = k % 2 === 0;
    stairs.push({ x0: xs0, z0: za, x1: xs1, z1: zb, y0: up ? lo : lo + FH, y1: up ? lo + FH : lo });
    for (let s = 0; s < n; s++) add(walkOn(B(sw + 0.02, rise, bw, up ? xs0 + (s + 0.5) * sw : xs1 - (s + 0.5) * sw, lo + s * rise, bz, step)));
    // the stringer under the steps, a handrail on the open side (the other band's side has the wall)
    const len = Math.hypot(run, FH),
      tilt = Math.atan2(FH, run) * (up ? 1 : -1);
    const str = walkOn(M(G.box, wall, [mx, lo + FH / 2 - 0.25, bz], [len, 0.25, bw]));
    str.rotation.z = tilt;
    add(str);
    if (k % 2 === 1) {
      const r = walkOn(M(G.box, rail, [mx, lo + FH / 2 + 0.95, zb + 0.05], [len, 0.06, 0.06]));
      r.rotation.z = tilt;
      add(r);
    }
  }
  // on each floor: a guard across the well where the flight from below starts, a glass rail along the open band's front
  for (let k = 1; k < levels.length; k++) {
    const y = levels[k],
      [za, zb] = bands[(k - 1) % 2],
      even = (k - 1) % 2 === 0;
    add(B(0.06, 1.0, zb - za, even ? xs0 - 0.03 : xs1 + 0.03, y, (za + zb) / 2, rail));
    if (!even) add(B(run, 1.0, 0.05, mx, y, zCore + 0.03, glass), B(run, 0.06, 0.08, mx, y + 1.0, zCore + 0.03, rail));
  }
  return {
    stairs,
    bands,
    zCore,
    xs0,
    xs1,
    landings: (y) => [
      { x0, z0: zB, x1: xs0, z1: zCore, y },
      { x0: xs1, z0: zB, x1, z1: zCore, y },
    ],
  };
}
