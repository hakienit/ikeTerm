import * as THREE from "three";

/**
 * Da Nang's landmarks, built by hand where OpenStreetMap only has a line (master plan H5 step 4): the Dragon Bridge's
 * steel dragon, the Hàn River Bridge's pylon and stay cables, the Trần Thị Lý Bridge's mast, the piers, APEC park's
 * canopy and sculptures, the river's tour boats. Pure builders: city.js gives each the line it stands
 * on and adds the group they return.
 */

const canvasTex = (w, h, draw) => {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
};
/** Rows of overlapping scales: `glow` draws what lights up by night (the LED line on each scale's edge). */
const scales = (glow) =>
  canvasTex(256, 256, (g, w, h) => {
    g.fillStyle = glow ? "#1c1c1c" : "#d6a312";
    g.fillRect(0, 0, w, h);
    const R = 34;
    for (let row = -1; row < 9; row++)
      for (let col = -1; col < 5; col++) {
        const x = col * 64 + (row % 2 ? 32 : 0),
          y = row * 32;
        if (!glow) {
          const gr = g.createRadialGradient(x + 32, y + 6, 4, x + 32, y + 16, R);
          gr.addColorStop(0, "#f6cf4a");
          gr.addColorStop(0.7, "#d19a10");
          gr.addColorStop(1, "#8f6606");
          g.fillStyle = gr;
          g.beginPath();
          g.arc(x + 32, y, R, 0, Math.PI);
          g.fill();
        }
        g.strokeStyle = glow ? "#ffffff" : "#7a5604";
        g.lineWidth = glow ? 5 : 3;
        g.beginPath();
        g.arc(x + 32, y, R, 0.15, Math.PI - 0.15);
        g.stroke();
      }
  });

/** The dragon's steel: gold scales by day, their edges lit by night (city.js turns `emissive` through the colours). */
export function dragonSteel() {
  const map = scales(false),
    glow = scales(true);
  map.colorSpace = THREE.SRGBColorSpace;
  return new THREE.MeshStandardMaterial({ map, emissiveMap: glow, emissive: 0xffb300, emissiveIntensity: 0, roughness: 0.36, metalness: 0.7 });
}

// The Dragon Bridge as built (Cầu Rồng, 2013; vi.wikipedia.org/wiki/Cầu_Rồng, hellodanang.vn, ledinside.com):
// 666.565 m in five spans, from the west 64.15 (the tail), 128, 200 (the main span), 128 and 72 m (the head, which
// faces east, to the sea). The body is a bundle of five steel tubes 1.2 m across bent to a radius of 130 m: over each
// of the three middle spans it arches above the deck, and at the four piers it dips below the deck to spring from
// them. Hangers of three steel bars carry the deck from the arches. Steel scale plates sit on the body (2,500 LED
// points light it by night, through five colours). The head is 18 m long, after a Lý dynasty dragon; the tail is
// 19 m, after a lotus.
// Not found in the sources and drawn from photographs: how the five tubes sit in the bundle (here one on top, two
// at the sides, two below), the scale plates' shape and rows, the depth of the springings below the deck.
const BRIDGE = 666.565,
  PIERS = [64.15, 192.15, 392.15, 520.15].map((d) => d / BRIDGE), // from the west end
  T0 = 0.02, // the tail's tip
  T1 = 0.955, // the neck's top, the head beyond it
  DIP = -7.5, // the springings, below the deck
  BR = 1.25; // the tubes' centres from the body's middle
/** The body's middle over the deck (m) at t (0 the west end of the bridge, 1 the east end). */
function dragonRise(t) {
  const arc = (a, b) => {
    const c = (b - a) * BRIDGE,
      x = ((t - a) / (b - a) - 0.5) * c;
    return DIP + Math.sqrt(130 * 130 - x * x) - Math.sqrt(130 * 130 - (c / 2) ** 2);
  };
  const ease = (v) => v * v * (3 - 2 * v);
  if (t < PIERS[0]) {
    // the tail: up from the first pier to lie along the median, its end lifting into the lotus fan
    const v = (t - T0) / (PIERS[0] - T0);
    return v > 0.4 ? 2.2 + (DIP - 2.2) * ease((v - 0.4) / 0.6) : 2.2 + 5.5 * (1 - v / 0.4) ** 2;
  }
  for (let i = 0; i < 3; i++) if (t < PIERS[i + 1]) return arc(PIERS[i], PIERS[i + 1]);
  return DIP + (13 - DIP) * ease((t - PIERS[3]) / (T1 - PIERS[3])); // the neck rises to the head
}

/**
 * The dragon over the Dragon Bridge's median, with the bridge's piers and lamps. `at(t)` gives [x, z, deck height] at
 * t (0 west, 1 east) along the bridge; `y0` is the ground's level; `half` half the deck's width. Returns the group;
 * its userData carries `mats` (what lights up with the scales by night), `breath` and `head`.
 */
export function buildDragon(at, y0, steel, half = 16, gap = 0) {
  const G = new THREE.Group(),
    N = 560,
    [ax0, az0] = at(0),
    [ax1, az1] = at(1),
    KS = Math.hypot(ax1 - ax0, az1 - az0) / BRIDGE; // this bridge's size against the real one
  // painted steel: the tubes take the scales' night colour, dimmer
  const tubeM = new THREE.MeshStandardMaterial({ color: 0xe0ac16, roughness: 0.42, metalness: 0.55, emissive: 0x000000, emissiveIntensity: 0 });
  tubeM.emissive = steel.emissive; // one colour object: city.js turns it through the colours
  // the scale plates: brighter gold, and by night the brightest thing on the bridge (the LED points sit on them)
  const scaleM = new THREE.MeshStandardMaterial({ color: 0xf2c531, roughness: 0.45, metalness: 0.25, emissive: 0x000000, emissiveIntensity: 0 });
  scaleM.emissive = steel.emissive;
  G.userData.mats = [
    [tubeM, 0.22],
    [scaleM, 0.95],
  ];
  // the spine and its frames (the body lies in the vertical plane of the bridge: `side` is level)
  const P = [],
    T = [],
    S = [],
    U = [];
  for (let k = 0; k <= N; k++) {
    const t = T0 + (k / N) * (T1 - T0),
      [x, z, y] = at(t);
    P.push(new THREE.Vector3(x, y0 + y + dragonRise(t) * KS, z));
  }
  const up = new THREE.Vector3(0, 1, 0);
  let len = 0;
  const L = [0];
  for (let k = 0; k <= N; k++) {
    const t = P[Math.min(N, k + 1)].clone().sub(P[Math.max(0, k - 1)]).normalize(),
      s = new THREE.Vector3().crossVectors(t, up).normalize();
    T.push(t);
    S.push(s);
    U.push(new THREE.Vector3().crossVectors(s, t).normalize());
    if (k) L.push((len += P[k].distanceTo(P[k - 1])));
  }
  const taper = (k) => (k / N < 0.05 ? 0.3 + 0.7 * (k / N / 0.05) : 1) * KS;
  // the body: five tubes 1.2 m across, one on top, two at the sides, two below
  {
    const SEG = 8,
      pos = [],
      nor = [],
      idx = [];
    [90, 162, 18, 234, 306].forEach((deg, ti) => {
      const oa = (deg * Math.PI) / 180,
        base = ti * (N + 1) * (SEG + 1);
      for (let k = 0; k <= N; k++) {
        const g = taper(k),
          cx = P[k].x + (S[k].x * Math.cos(oa) + U[k].x * Math.sin(oa)) * BR * g,
          cy = P[k].y + (S[k].y * Math.cos(oa) + U[k].y * Math.sin(oa)) * BR * g,
          cz = P[k].z + (S[k].z * Math.cos(oa) + U[k].z * Math.sin(oa)) * BR * g;
        for (let j = 0; j <= SEG; j++) {
          const a = (j / SEG) * Math.PI * 2,
            nx = S[k].x * Math.cos(a) + U[k].x * Math.sin(a),
            ny = S[k].y * Math.cos(a) + U[k].y * Math.sin(a),
            nz = S[k].z * Math.cos(a) + U[k].z * Math.sin(a);
          pos.push(cx + nx * 0.6 * g, cy + ny * 0.6 * g, cz + nz * 0.6 * g);
          nor.push(nx, ny, nz);
        }
        if (k < N)
          for (let j = 0; j < SEG; j++) {
            const a = base + k * (SEG + 1) + j,
              b = a + SEG + 1;
            idx.push(a, b, a + 1, b, b + 1, a + 1);
          }
      }
    });
    const body = new THREE.BufferGeometry();
    body.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    body.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
    body.setIndex(idx);
    const mesh = new THREE.Mesh(body, tubeM);
    mesh.castShadow = true;
    G.add(mesh);
  }
  // along the spine at d metres: the ring index
  const ringAt = (d) => {
    let k = 0;
    while (k < N && L[k] < d) k++;
    return k;
  };
  const basis = new THREE.Matrix4(),
    m4 = new THREE.Matrix4(),
    loc = new THREE.Matrix4(),
    rot = new THREE.Matrix4();
  const frame = (k, lift) => basis.makeBasis(S[k], U[k], T[k]).setPosition(P[k].x + U[k].x * lift, P[k].y + U[k].y * lift, P[k].z + U[k].z * lift);
  // the plates that tie the five tubes: one every 6 m
  {
    const at6 = [];
    for (let d = 3; d < len - 2; d += 6) at6.push(ringAt(d));
    const tie = new THREE.InstancedMesh(new THREE.CylinderGeometry(BR + 0.15, BR + 0.15, 0.08, 5).rotateX(Math.PI / 2).rotateZ(Math.PI / 10), tubeM, at6.length);
    at6.forEach((k, i) => tie.setMatrixAt(i, m4.copy(frame(k, 0)).multiply(loc.makeScale(taper(k), taper(k), 1))));
    tie.frustumCulled = false;
    G.add(tie);
  }
  // the scales: steel plates on the top tube and the two side tubes, three rows staggered, leaning back to the tail
  {
    const plate = new THREE.Shape();
    plate.moveTo(-0.62, 0);
    plate.quadraticCurveTo(-0.7, 0.75, 0, 1.25);
    plate.quadraticCurveTo(0.7, 0.75, 0.62, 0);
    plate.closePath();
    const geo = new THREE.ExtrudeGeometry(plate, { depth: 0.06, bevelEnabled: false }).translate(0, 0, -0.03);
    const list = [];
    for (let d = 5, n = 0; d < len - 1.5; d += 1.7, n++)
      for (const [deg, off] of [
        [90, 0],
        [162, 0.85],
        [18, 0.85],
      ]) {
        const k = ringAt(d + off);
        if (k < N) list.push([k, (deg * Math.PI) / 180 - Math.PI / 2, 0.85 + ((n * 7) % 5) * 0.06]);
      }
    const sc = new THREE.InstancedMesh(geo, scaleM, list.length);
    list.forEach(([k, a, h], i) => {
      const g = taper(k);
      // round the body's axis to its tube, out to the tube's back, leaning back, then its size
      m4.copy(frame(k, 0))
        .multiply(rot.makeRotationZ(a))
        .multiply(loc.makeTranslation(0, (BR + 0.5) * g, 0))
        .multiply(rot.makeRotationX(-0.75))
        .multiply(loc.makeScale(g, h * g, g));
      sc.setMatrixAt(i, m4);
    });
    sc.frustumCulled = false;
    sc.userData.noAO = true; // render/post.js
    G.add(sc);
  }
  // the hangers: three steel bars side by side every 8 m, from the arches down to the deck's median
  {
    const rods = [];
    for (let d = 0; d < len; d += 8) {
      const k = ringAt(d),
        t = T0 + (k / N) * (T1 - T0),
        [, , dy] = at(t),
        top = P[k].y - BR * KS,
        foot = y0 + dy + 0.2;
      if (t < PIERS[0] || t > PIERS[3] || top - foot < 2.5) continue;
      for (const s of [-0.45, 0, 0.45]) rods.push([P[k].x + S[k].x * s, foot, P[k].z + S[k].z * s, top - foot]);
    }
    const rod = new THREE.InstancedMesh(
      new THREE.CylinderGeometry(0.05, 0.05, 1, 6).translate(0, 0.5, 0),
      new THREE.MeshStandardMaterial({ color: 0xd8d4c6, roughness: 0.35, metalness: 0.85 }),
      rods.length,
    );
    rods.forEach(([x, y, z, h], i) => rod.setMatrixAt(i, m4.makeScale(1, h, 1).setPosition(x, y, z)));
    rod.frustumCulled = false;
    G.add(rod);
  }
  // the four piers in the river: a concrete shaft to the springing, and from it two raking legs up to the deck
  {
    const conc = new THREE.MeshStandardMaterial({ color: 0xb9b6ad, roughness: 0.9 }),
      box = new THREE.BoxGeometry(1, 1, 1),
      yaw = Math.atan2(ax1 - ax0, az1 - az0),
      put = (w, h, d, x, y, z, rx = 0) => {
        const m = new THREE.Mesh(box, conc);
        m.scale.set(w, h, d);
        m.position.set(x, y, z);
        m.rotation.set(rx, yaw, 0, "YXZ");
        m.castShadow = m.receiveShadow = true;
        G.add(m);
      };
    for (const pt of PIERS) {
      const [x, z, dy] = at(pt),
        deck = y0 + dy,
        spring = deck + DIP * KS,
        low = y0 - 3;
      put(half * 1.5, spring - low, 5 * KS, x, (spring + low) / 2, z);
      put(half * 1.7, 1.2, 7 * KS, x, spring + 0.6, z); // the cap
      for (const sd of [-1, 1]) {
        // a leg from the cap to the deck 16 m along the bridge
        const run = 16 * KS,
          rise = deck - 1.4 - spring,
          L2 = Math.hypot(run, rise);
        for (const side of [-1, 1])
          put(1.6, L2, 1.8, x + Math.sin(yaw) * sd * (run / 2) + Math.cos(yaw) * side * half * 0.55, spring + rise / 2 + 0.6, z + Math.cos(yaw) * sd * (run / 2) - Math.sin(yaw) * side * half * 0.55, sd * Math.atan2(run, rise));
      }
    }
    // The deck's median (6 m in life) between the two carriageways: a kerbed strip the dragon stands in, a clipped
    // hedge along each side of it, and at its edges the steel rail that keeps people from the hangers.
    if (gap > 1.2) {
      const kerbM = new THREE.MeshStandardMaterial({ color: 0xcfccc4, roughness: 0.85 }),
        hedgeM = new THREE.MeshStandardMaterial({ color: 0x4f8a45, roughness: 0.95 }),
        railM2 = new THREE.MeshStandardMaterial({ color: 0xe0ac16, roughness: 0.45, metalness: 0.5 }),
        STEP = 6 * KS,
        n = Math.floor((BRIDGE * KS) / STEP),
        kerb = new THREE.InstancedMesh(new THREE.BoxGeometry(gap + 0.5, 0.3, 1).translate(0, 0.15, 0), kerbM, n),
        hedge = new THREE.InstancedMesh(new THREE.BoxGeometry(0.7, 0.55, 0.92).translate(0, 0.57, 0), hedgeM, n * 2),
        bar = new THREE.InstancedMesh(new THREE.BoxGeometry(0.06, 0.06, 1).translate(0, 1.15, 0), railM2, n * 2),
        post = new THREE.InstancedMesh(new THREE.BoxGeometry(0.07, 0.9, 0.07).translate(0, 0.72, 0), railM2, n * 2),
        q = new THREE.Quaternion(),
        e = new THREE.Euler(),
        v = new THREE.Vector3(),
        one = new THREE.Vector3(1, 1, 1);
      for (let i = 0; i < n; i++) {
        const a = at((i * STEP) / (BRIDGE * KS)),
          b = at(((i + 1) * STEP) / (BRIDGE * KS)),
          L2 = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]),
          mx = (a[0] + b[0]) / 2,
          mz = (a[1] + b[1]) / 2,
          my = y0 + (a[2] + b[2]) / 2;
        q.setFromEuler(e.set(-Math.atan2(b[2] - a[2], Math.hypot(b[0] - a[0], b[1] - a[1])), yaw, 0, "YXZ")); // along the deck's slope
        kerb.setMatrixAt(i, m4.compose(v.set(mx, my, mz), q, one.set(1, 1, L2 + 0.02)));
        for (const [k, side] of [-1, 1].entries()) {
          const ox = Math.cos(yaw) * side,
            oz = -Math.sin(yaw) * side;
          hedge.setMatrixAt(i * 2 + k, m4.compose(v.set(mx + ox * (gap / 2 - 0.55), my, mz + oz * (gap / 2 - 0.55)), q, one.set(1, 1, L2)));
          bar.setMatrixAt(i * 2 + k, m4.compose(v.set(mx + ox * (gap / 2 + 0.1), my, mz + oz * (gap / 2 + 0.1)), q, one.set(1, 1, L2 + 0.02)));
          post.setMatrixAt(i * 2 + k, m4.compose(v.set(a[0] + ox * (gap / 2 + 0.1), y0 + a[2], a[1] + oz * (gap / 2 + 0.1)), q, one.set(1, 1, 1)));
        }
      }
      for (const im of [kerb, hedge, bar, post]) ((im.frustumCulled = false), (im.receiveShadow = true), G.add(im));
    }
    // the lamps along both edges: a tall tapered pole, an arm over the carriageway, a warm lens (lit by night with the scales)
    const lampM = new THREE.MeshBasicMaterial({ color: 0xfff1d6 }),
      poleM = new THREE.MeshStandardMaterial({ color: 0x6a6d72, roughness: 0.5, metalness: 0.6 }),
      spots = [];
    for (let d = 15 * KS; d < BRIDGE * KS - 10; d += 30 * KS) {
      const [x, z, dy] = at(d / (BRIDGE * KS));
      for (const side of [-1, 1]) spots.push([x + Math.cos(yaw) * side * (half - 0.4), y0 + dy, z - Math.sin(yaw) * side * (half - 0.4), side]);
    }
    const pole = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.07, 0.12, 9, 8).translate(0, 4.5, 0), poleM, spots.length),
      arm = new THREE.InstancedMesh(new THREE.BoxGeometry(2.4, 0.09, 0.12).translate(-1.2, 8.95, 0), poleM, spots.length),
      lens = new THREE.InstancedMesh(new THREE.BoxGeometry(0.7, 0.06, 0.3).translate(-2.2, 8.88, 0), lampM, spots.length);
    spots.forEach(([x, y, z, side], i) => {
      m4.makeRotationY(yaw + (side > 0 ? 0 : Math.PI)).setPosition(x, y, z);
      for (const im of [pole, arm, lens]) im.setMatrixAt(i, m4);
    });
    for (const im of [pole, arm, lens]) ((im.frustumCulled = false), G.add(im));
  }
  // the tail's fin: five blades fanned in the body's plane
  // (19 m in life, after a lotus: the five blades, grown)
  const tail = new THREE.Group();
  tail.applyMatrix4(frame(0, 0).multiply(new THREE.Matrix4().makeScale(1.7 * KS, 1.7 * KS, 1.7 * KS)));
  for (let b = -2; b <= 2; b++) {
    const blade = new THREE.Mesh(new THREE.ConeGeometry(0.75, 6 - Math.abs(b) * 0.8, 4).scale(0.22, 1, 1), steel);
    blade.rotation.x = -Math.PI / 2 + b * 0.42; // pointing back (-z), fanned up and down
    blade.position.set(0, Math.sin(b * 0.42) * 2.4, -Math.cos(b * 0.42) * 2.4);
    tail.add(blade);
  }
  G.add(tail);
  const head = dragonHead();
  head.applyMatrix4(frame(N, 0).multiply(new THREE.Matrix4().makeScale(1.3 * KS, 1.3 * KS, 1.3 * KS))); // 18 m long with its mane
  // The show (the real one: fire, then water, from the mouth): points flung forward from the jaws, in the head's own
  // frame. `mode` "fire" | "water" | null; the last ones fly out after it ends.
  // ponytail: 600 points on the CPU, no lighting of the bridge by the fire; a shader and a light if it reads flat.
  {
    const MAXP = 600,
      pp = new Float32Array(MAXP * 3).fill(1e6),
      pc = new Float32Array(MAXP * 3),
      vel = new Float32Array(MAXP * 3),
      life = new Float32Array(MAXP),
      span = new Float32Array(MAXP),
      wet = new Uint8Array(MAXP);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(pp, 3));
    geo.setAttribute("color", new THREE.BufferAttribute(pc, 3));
    const cv = document.createElement("canvas");
    cv.width = cv.height = 64;
    const cx = cv.getContext("2d"),
      gr = cx.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, "rgba(255,255,255,1)");
    gr.addColorStop(0.4, "rgba(255,255,255,0.45)");
    gr.addColorStop(1, "rgba(255,255,255,0)");
    cx.fillStyle = gr;
    cx.fillRect(0, 0, 64, 64);
    const pts = new THREE.Points(
      geo,
      new THREE.PointsMaterial({ size: 2.6, map: new THREE.CanvasTexture(cv), vertexColors: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, fog: false }),
    );
    pts.frustumCulled = false;
    pts.visible = false;
    head.add(pts);
    let next = 0,
      alive = 0;
    const hot = new THREE.Color(),
      A = new THREE.Color(0xfff0b0),
      B = new THREE.Color(0xff5a10),
      W = new THREE.Color(0x9fc8e6);
    G.userData.breath = (dt, mode) => {
      if (!mode && !alive) return void (pts.visible = false);
      pts.visible = true;
      for (let n = mode ? Math.ceil(dt * 260) : 0; n > 0; n--) {
        const i = next++ % MAXP,
          w = mode === "water";
        pp.set([(Math.random() - 0.5) * 0.8, -0.6 + (Math.random() - 0.5) * 0.6, 6.2], i * 3);
        vel.set([(Math.random() - 0.5) * (w ? 5 : 6), (w ? 5 : 1) + (Math.random() - 0.5) * 5, (w ? 24 : 30) + Math.random() * 8], i * 3);
        span[i] = life[i] = w ? 2.4 : 0.8 + Math.random() * 0.5;
        wet[i] = +w;
      }
      alive = 0;
      for (let i = 0; i < MAXP; i++) {
        if (life[i] <= 0) continue;
        life[i] -= dt;
        if (life[i] <= 0) {
          pp[i * 3 + 1] = 1e6; // out of sight
          continue;
        }
        alive++;
        const k = life[i] / span[i];
        vel[i * 3 + 1] += (wet[i] ? -9.8 : 3) * dt; // water falls, fire rises
        if (!wet[i]) vel[i * 3 + 2] *= 1 - dt * 1.6; // and the flame slows in the air
        for (let a = 0; a < 3; a++) pp[i * 3 + a] += vel[i * 3 + a] * dt;
        if (wet[i]) hot.copy(W).multiplyScalar(0.16 * Math.min(1, k * 3));
        else hot.copy(B).lerp(A, k * k).multiplyScalar(0.3 * Math.min(1, k * 2.5)); // many overlap, and they add up
        pc.set([hot.r, hot.g, hot.b], i * 3);
      }
      geo.attributes.position.needsUpdate = geo.attributes.color.needsUpdate = true;
    };
    G.userData.head = P[N].clone();
  }
  return G;

  /**
   * The head, +z forward, after the Lý dynasty's stone dragons as the bridge's own head is: a long upper lip that
   * curls up into a trunk, an open jaw with fangs and a tongue, a flame crest over the skull, a mane and a beard in
   * long strands, branching horns, two whiskers, and the heart-shaped eyes the bridge got in 2015 (lit red by night).
   */
  function dragonHead() {
    const H = new THREE.Group(),
      add = (geo, mat, x, y, z, rx = 0, ry = 0, rz = 0) => {
        const m = new THREE.Mesh(geo, mat);
        m.position.set(x, y, z);
        m.rotation.set(rx, ry, rz);
        m.castShadow = true;
        H.add(m);
        return m;
      };
    const V = (x, y, z) => new THREE.Vector3(x, y, z),
      /** A strand along the points, thick at its root and thin at its end. */
      strand = (pts, r0, r1 = r0 * 0.25, mat = steel) => {
        const c = new THREE.CatmullRomCurve3(pts),
          g = new THREE.TubeGeometry(c, 18, 1, 7),
          pa = g.attributes.position,
          q = new THREE.Vector3();
        // TubeGeometry has one radius: each ring is drawn in to its own
        for (let i = 0; i <= 18; i++) {
          const mid = c.getPointAt(i / 18),
            r = r0 + (r1 - r0) * (i / 18);
          for (let j = 0; j <= 7; j++) {
            const k = i * 8 + j;
            q.fromBufferAttribute(pa, k).sub(mid).multiplyScalar(r).add(mid);
            pa.setXYZ(k, q.x, q.y, q.z);
          }
        }
        g.computeVertexNormals();
        const m = new THREE.Mesh(g, mat);
        m.castShadow = true;
        H.add(m);
      };
    const white = new THREE.MeshStandardMaterial({ color: 0xf2efe6, roughness: 0.4 }),
      red = new THREE.MeshStandardMaterial({ color: 0xb3211b, roughness: 0.5 }),
      heart = new THREE.MeshBasicMaterial({ color: 0xff4d5e }),
      dark = new THREE.MeshStandardMaterial({ color: 0x1c1a17, roughness: 0.4 });
    add(new THREE.SphereGeometry(2.2, 20, 14).scale(1.1, 1, 1.45), steel, 0, 0.6, 0.4); // the skull
    add(new THREE.SphereGeometry(1.5, 14, 10).scale(1.25, 0.8, 1.2), steel, 0, -0.4, -0.6); // the jowls behind the jaw
    add(new THREE.CylinderGeometry(0.85, 1.7, 5.4, 12).rotateX(Math.PI / 2).scale(1.05, 0.8, 1), steel, 0, 0.75, 4.3, -0.1); // the upper jaw
    // the upper lip curls up and back into a trunk
    strand([V(0, 1.15, 6.6), V(0, 1.7, 7.9), V(0, 2.9, 8.6), V(0, 4.2, 8.2), V(0, 4.7, 7.2), V(0, 4.2, 6.6)], 0.78, 0.22);
    for (const s of [-1, 1]) add(new THREE.SphereGeometry(0.52, 10, 8).scale(1, 0.8, 1.1), steel, s * 0.62, 1.35, 6.5); // the nostrils' swell
    add(new THREE.CylinderGeometry(0.5, 1.35, 4.8, 12).rotateX(Math.PI / 2).scale(1, 0.7, 1), steel, 0, -1.75, 3.2, 0.44); // the lower jaw, open
    strand([V(0, -2.75, 5.2), V(0, -2.9, 6.0), V(0, -2.4, 6.5)], 0.42, 0.16); // its lip, turned up at the tip
    // the tongue: out of the throat, curling up at its end
    strand([V(0, -0.9, 1.2), V(0, -1.3, 3.2), V(0, -1.2, 4.8), V(0, -0.5, 5.6)], 0.42, 0.14, red);
    for (const s of [-1, 1]) {
      // an eye: a heart in a deep socket under a flame brow
      const hs = new THREE.Shape();
      hs.moveTo(0, -0.42);
      hs.bezierCurveTo(-0.7, 0.05, -0.5, 0.62, 0, 0.3);
      hs.bezierCurveTo(0.5, 0.62, 0.7, 0.05, 0, -0.42);
      add(new THREE.SphereGeometry(0.7, 12, 10), dark, s * 1.62, 1.55, 2.3);
      add(new THREE.ExtrudeGeometry(hs, { depth: 0.08, bevelEnabled: false }), heart, s * 2.24, 1.6, 2.3, 0, (s * Math.PI) / 2);
      for (let k = 0; k < 4; k++) add(new THREE.ConeGeometry(0.34, 2.0 - k * 0.2, 4).scale(1, 1, 0.3), steel, s * (1.75 + k * 0.05), 2.45 + k * 0.1, 2.4 - k * 0.65, -1.15 - k * 0.1, 0, -s * 0.35);
      // the horn, swept back, with two tines
      strand([V(s * 1.1, 2.3, 0.6), V(s * 1.8, 4.6, -0.6), V(s * 1.9, 6.4, -2.6), V(s * 1.5, 7.6, -5.0)], 0.36, 0.08);
      strand([V(s * 1.75, 4.5, -0.6), V(s * 2.7, 5.5, -1.2), V(s * 3.2, 6.9, -2.4)], 0.22, 0.06);
      strand([V(s * 1.85, 6.0, -2.2), V(s * 2.4, 7.4, -2.7), V(s * 2.5, 8.6, -3.6)], 0.18, 0.05);
      // the whisker: forward from the lip, then up and back in a long curl
      strand([V(s * 0.9, 0.9, 6.2), V(s * 2.4, 0.3, 8.6), V(s * 3.6, 2.2, 10.2), V(s * 3.4, 5.0, 9.6), V(s * 2.6, 6.2, 8.0), V(s * 2.9, 6.4, 6.6)], 0.2, 0.05);
      // fangs at the front, teeth along both jaws
      add(new THREE.ConeGeometry(0.26, 1.5, 6), white, s * 0.78, -0.35, 5.9, Math.PI);
      add(new THREE.ConeGeometry(0.22, 1.2, 6), white, s * 0.46, -2.0, 5.0, 0.44);
      for (let k = 0; k < 6; k++) {
        add(new THREE.ConeGeometry(0.15, 0.6, 5), white, s * (1.3 - k * 0.08), -0.1, 2.2 + k * 0.6, Math.PI);
        add(new THREE.ConeGeometry(0.13, 0.5, 5), white, s * (1.02 - k * 0.07), -1.1 - k * 0.27, 2.1 + k * 0.52, 0.44);
      }
      // the cheek's fins, and the mane behind them in strands that stream back, each its own wave
      for (let k = 0; k < 3; k++) add(new THREE.ConeGeometry(0.6, 3.0 - k * 0.5, 4).scale(1, 1, 0.22), steel, s * 2.3, 0.4 - k * 0.7, -0.4 - k * 0.2, -1.25, 0, -s * (0.95 + k * 0.2));
      for (let k = 0; k < 7; k++) {
        const y = 2.4 - k * 0.75,
          w = Math.sin(k * 1.7) * 0.5;
        strand([V(s * (1.9 - k * 0.05), y, -0.8), V(s * (2.9 + w * 0.4), y + 0.5, -3.2), V(s * (2.5 - w), y - 0.2 + w, -5.8), V(s * (3.1 + w), y + 0.7, -8.2 - (k % 3) * 0.7)], 0.3, 0.05);
      }
      // the beard under the chin
      for (let k = 0; k < 3; k++) strand([V(s * (0.25 + k * 0.3), -2.6, 2.6 - k * 0.5), V(s * (0.4 + k * 0.4), -4.0, 1.2 - k * 0.4), V(s * (0.3 + k * 0.5), -4.4 - k * 0.3, -1.2), V(s * (0.6 + k * 0.4), -3.6, -3.0 - k * 0.4)], 0.2, 0.04);
    }
    // the flame crest: blades down the middle of the skull, taller towards the back
    for (let k = 0; k < 7; k++) add(new THREE.ConeGeometry(0.55, 2.0 + k * 0.42, 4).scale(0.24, 1, 1), steel, 0, 2.9 + k * 0.16, 2.6 - k * 0.8, -0.75 - k * 0.07);
    G.add(H);
    return H;
  }
}

/**
 * A cable-stayed bridge's pylon and stays (the Hàn River Bridge): two tapered legs joined by beams at the deck's middle,
 * cables fanning from them to both edges of the deck. `c` [x, z] the pylon's place, `u` [ux, uz] along the bridge,
 * `deckY` the deck's level there, `w` the deck's width, `reach` how far the stays go each way.
 */
export function buildCableStay(c, u, deckY, w, reach) {
  const G = new THREE.Group(),
    conc = new THREE.MeshStandardMaterial({ color: 0xe8e4da, roughness: 0.7 }),
    steel = new THREE.MeshStandardMaterial({ color: 0xf4f4f0, roughness: 0.35, metalness: 0.6 }),
    side = [-u[1], u[0]],
    H = 34,
    half = w / 2 + 1.6,
    yaw = Math.atan2(u[0], u[1]);
  for (const s of [-1, 1]) {
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.5, H + 6, 4).rotateY(Math.PI / 4), conc);
    leg.position.set(c[0] + side[0] * half * s, deckY - 6 + (H + 6) / 2, c[1] + side[1] * half * s);
    leg.rotation.y = yaw;
    G.add(leg);
  }
  for (const [y, t] of [
    [H - 1.5, 1.4],
    [H * 0.62, 1.1],
  ]) {
    const beam = new THREE.Mesh(new THREE.BoxGeometry(half * 2, t, 1.6), conc);
    beam.position.set(c[0], deckY + y, c[1]);
    beam.rotation.y = yaw;
    G.add(beam);
  }
  // the stays: each a thin rod from a leg to the deck's edge
  const rods = [];
  for (const s of [-1, 1])
    for (const dir of [-1, 1])
      for (let k = 1; k <= 8; k++) {
        const d = (reach / 8) * k,
          a = new THREE.Vector3(c[0] + side[0] * half * s, deckY + H - 2 - k * 1.5, c[1] + side[1] * half * s),
          b = new THREE.Vector3(c[0] + side[0] * (half - 0.6) * s + u[0] * d * dir, deckY + 1.1, c[1] + side[1] * (half - 0.6) * s + u[1] * d * dir);
        rods.push([a, b]);
      }
  G.add(rodsMesh(rods, 0.07, steel));
  return G;
}

/** An iron railing 2.4 m long and 1.1 m high on a transparent ground: rails, bars and a ring between each pair. */
export function railTex() {
  const t = canvasTex(256, 128, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.fillStyle = g.strokeStyle = "#ffffff"; // tinted by the material
    g.fillRect(0, 6, w, 9);
    g.fillRect(0, h - 14, w, 9);
    g.fillRect(0, 34, w, 5);
    g.fillRect(0, 0, 12, h); // the post
    for (let x = 12; x < w; x += 20) g.fillRect(x + 8, 12, 5, h - 22);
    g.lineWidth = 4;
    for (let x = 32; x < w; x += 40) {
      g.beginPath();
      g.arc(x + 10, 25, 7, 0, Math.PI * 2);
      g.stroke();
    }
  });
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Thin rods between pairs of points, one instanced mesh. */
function rodsMesh(pairs, r, mat) {
  const rod = new THREE.InstancedMesh(new THREE.CylinderGeometry(r, r, 1, 5).translate(0, 0.5, 0), mat, pairs.length),
    m4 = new THREE.Matrix4(),
    q = new THREE.Quaternion(),
    up = new THREE.Vector3(0, 1, 0),
    v = new THREE.Vector3();
  pairs.forEach(([a, b], i) => {
    v.subVectors(b, a);
    const L = v.length();
    q.setFromUnitVectors(up, v.normalize());
    rod.setMatrixAt(i, m4.compose(a, q, new THREE.Vector3(1, L, 1)));
  });
  rod.frustumCulled = false;
  return rod;
}

/**
 * The Trần Thị Lý Bridge's mast and stays ("the sail"): one concrete mast 145 m high leaning 12° to the west, 33
 * stays in one plane down to the median of the 230 m main span east of it, and 30 back stays in two planes spread to
 * the deck's two edges on the west side (figures: the bridge's designers, as reported 2013–2026). `c` [x, z] the
 * mast's foot on the bridge's middle line, `east` the unit vector along the bridge to the main span, `deckY` the
 * deck's level there, `half` from the middle line to the deck's edge.
 */
export function buildSailStay(c, east, deckY, half) {
  const G = new THREE.Group(),
    conc = new THREE.MeshStandardMaterial({ color: 0xf1efe9, roughness: 0.6 }),
    steel = new THREE.MeshStandardMaterial({ color: 0xf6f6f2, roughness: 0.35, metalness: 0.5 }),
    side = [-east[1], east[0]],
    H = 133, // above the deck (145 m above the water)
    lean = Math.tan((12 * Math.PI) / 180),
    at = (h, e = 0, s = 0) => new THREE.Vector3(c[0] - east[0] * h * lean + east[0] * e + side[0] * s, deckY + h, c[1] - east[1] * h * lean + east[1] * e + side[1] * s);
  // the mast: a tapering shaft of four faces, on a pier that goes down into the river
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 3.6, H, 4).rotateY(Math.PI / 4).translate(0, H / 2, 0), conc);
  mast.position.set(c[0], deckY, c[1]);
  mast.rotation.set(0, Math.atan2(east[0], east[1]), 0);
  mast.rotateX(-Math.atan(lean)); // (local +z is east: the head goes west)
  mast.castShadow = true;
  const pier = new THREE.Mesh(new THREE.CylinderGeometry(5.5, 6.5, deckY + 14, 12).translate(0, -(deckY + 14) / 2, 0), conc);
  pier.position.set(c[0], deckY - 1.2, c[1]);
  G.add(mast, pier);
  const rods = [];
  // the main span: one plane along the median
  for (let k = 0; k < 33; k++) rods.push([at(H * (0.44 + (0.54 * k) / 32)), new THREE.Vector3(c[0] + east[0] * (22 + k * 6.2), deckY + 0.6, c[1] + east[1] * (22 + k * 6.2))]);
  // the back stays: two planes, out to the two edges
  for (const s of [-1, 1])
    for (let k = 0; k < 15; k++) rods.push([at(H * (0.46 + (0.5 * k) / 14)), new THREE.Vector3(c[0] - east[0] * (34 + k * 10.5) + side[0] * half * s, deckY + 0.6, c[1] - east[1] * (34 + k * 10.5) + side[1] * half * s)]);
  G.add(rodsMesh(rods, 0.11, steel));
  G.userData.glow = [];
  return G;
}

/**
 * A pier out over the water, from its mapped outline: a deck of planks, iron rails along the edges that stand over
 * water, lamps; `hearts`: the Love Bridge (Cầu Tình Yêu), whose posts branch into red hearts that light up by night.
 * `pts` the outline [x, z], `y` the deck's level, `wet(x, z)` whether that point is water.
 * The group's userData.glow lists the materials city.js lights by night.
 */
export function buildPier(pts, y, wet, hearts) {
  const G = new THREE.Group();
  const planks = canvasTex(256, 256, (g) => {
    for (let k = 0; k < 8; k++) {
      g.fillStyle = ["#8a4a3a", "#93503d", "#7f4435", "#8e4c3a"][k % 4];
      g.fillRect(0, k * 32, 256, 31);
      g.fillStyle = "#4b271e";
      g.fillRect(0, k * 32 + 31, 256, 1);
      g.fillRect((k * 97) % 256, k * 32, 2, 31);
    }
  });
  planks.colorSpace = THREE.SRGBColorSpace;
  planks.wrapS = planks.wrapT = THREE.RepeatWrapping;
  planks.repeat.set(0.5, 0.5); // the deck's uvs are metres
  // (drawn over the river's surface, which is itself pulled towards the eye: see OVER in city.js)
  const over = { polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -16 };
  const deck = new THREE.Mesh(
    new THREE.ExtrudeGeometry(new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z))), { depth: 0.35, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(0, y - 0.35, 0),
    new THREE.MeshStandardMaterial({ map: planks, roughness: 0.8, ...over }),
  );
  deck.receiveShadow = true;
  G.add(deck);
  // which way is out of the outline
  let area = 0;
  for (let i = 0; i < pts.length; i++) area += pts[i][0] * pts[(i + 1) % pts.length][1] - pts[(i + 1) % pts.length][0] * pts[i][1];
  const sgn = area > 0 ? 1 : -1,
    rp = [],
    ru = [],
    posts = [];
  let run = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i],
      b = pts[(i + 1) % pts.length],
      L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 0.3) continue;
    const nx = ((b[1] - a[1]) / L) * sgn,
      nz = (-(b[0] - a[0]) / L) * sgn;
    if (!wet((a[0] + b[0]) / 2 + nx * 1.5, (a[1] + b[1]) / 2 + nz * 1.5)) continue; // the way in from the bank
    const P = [
        [a[0], y, a[1]],
        [b[0], y, b[1]],
        [b[0], y + 1.1, b[1]],
        [a[0], y + 1.1, a[1]],
      ],
      U = [
        [0, 0],
        [L / 2.4, 0],
        [L / 2.4, 1],
        [0, 1],
      ];
    for (const k of [0, 1, 2, 0, 2, 3]) rp.push(...P[k]), ru.push(...U[k]);
    for (run += L; run > 9; run -= 9) {
      const t = 1 - (run - 9) / L;
      posts.push([a[0] + (b[0] - a[0]) * Math.min(1, Math.max(0, t)) - nx * 0.3, a[1] + (b[1] - a[1]) * Math.min(1, Math.max(0, t)) - nz * 0.3]);
    }
  }
  const rg = new THREE.BufferGeometry();
  rg.setAttribute("position", new THREE.Float32BufferAttribute(rp, 3));
  rg.setAttribute("uv", new THREE.Float32BufferAttribute(ru, 2));
  rg.computeVertexNormals();
  const rt = railTex();
  rt.wrapS = THREE.RepeatWrapping;
  G.add(new THREE.Mesh(rg, new THREE.MeshStandardMaterial({ map: rt, color: 0x1d1d20, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.5, metalness: 0.6 })));
  const dark = new THREE.MeshStandardMaterial({ color: 0x1a1a1c, roughness: 0.5, metalness: 0.5 }),
    m4 = new THREE.Matrix4(),
    q = new THREE.Quaternion(),
    e = new THREE.Euler();
  const pole = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.07, 0.1, hearts ? 5.6 : 3.6, 6).translate(0, hearts ? 2.8 : 1.8, 0), dark, Math.max(1, posts.length));
  posts.forEach(([x, z], i) => pole.setMatrixAt(i, m4.makeTranslation(x, y, z)));
  pole.count = posts.length;
  pole.frustumCulled = false;
  G.add(pole);
  if (hearts) {
    // the heart posts: five tiers of branches, wide in the middle, a round crown of red hearts
    const heart = new THREE.Shape();
    heart.moveTo(0, -0.42);
    heart.bezierCurveTo(-0.7, 0.05, -0.42, 0.55, 0, 0.22);
    heart.bezierCurveTo(0.42, 0.55, 0.7, 0.05, 0, -0.42);
    const red = new THREE.MeshStandardMaterial({ color: 0xd3161c, roughness: 0.35, emissive: 0xff1a22, emissiveIntensity: 0 }),
      list = [];
    posts.forEach(([x, z], i) => {
      for (let tier = 0; tier < 5; tier++) {
        const yy = 2.6 + tier * 0.72,
          r = [0.75, 1.15, 1.3, 1.0, 0.5][tier],
          n = [5, 7, 8, 6, 3][tier];
        for (let k = 0; k < n; k++) {
          const ang = (k / n) * Math.PI * 2 + tier * 0.6 + i;
          list.push([x + Math.cos(ang) * r, y + yy, z + Math.sin(ang) * r, -ang + Math.PI / 2]);
        }
      }
    });
    const hm = new THREE.InstancedMesh(new THREE.ExtrudeGeometry(heart, { depth: 0.12, bevelEnabled: false }).translate(0, 0, -0.06), red, Math.max(1, list.length));
    list.forEach(([x, yy, z, ry], i) => hm.setMatrixAt(i, m4.compose(new THREE.Vector3(x, yy, z), q.setFromEuler(e.set(0, ry, 0)), new THREE.Vector3(0.62, 0.62, 0.62))));
    hm.count = list.length;
    hm.frustumCulled = false;
    G.add(hm);
    G.userData.glow = [[red, 1.6]];
  } else {
    const lampM = new THREE.MeshStandardMaterial({ color: 0xfff2d2, emissive: 0xffe2b0, emissiveIntensity: 0 }),
      lamp = new THREE.InstancedMesh(new THREE.SphereGeometry(0.26, 10, 8), lampM, Math.max(1, posts.length));
    posts.forEach(([x, z], i) => lamp.setMatrixAt(i, m4.makeTranslation(x, y + 3.75, z)));
    lamp.count = posts.length;
    lamp.frustumCulled = false;
    G.add(lamp);
    G.userData.glow = [[lampM, 2]];
  }
  G.userData.posts = posts.length;
  return G;
}

/**
 * The Carp turning into a Dragon (Cá chép hoá rồng): white marble, a carp's body rising from the waves with a
 * dragon's head, a jet of water from its mouth. At `c` [x, z], facing `yaw`, on the level `y`.
 */
export function buildCarp(c, yaw, y) {
  const G = new THREE.Group();
  G.position.set(c[0], y, c[1]);
  G.rotation.y = yaw;
  const marble = new THREE.MeshStandardMaterial({ color: 0xf1efe9, roughness: 0.32, metalness: 0.05 }),
    add = (geo, x, yy, z, rx = 0, ry = 0, rz = 0, mat = marble) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, yy, z);
      m.rotation.set(rx, ry, rz);
      G.add(m);
      return m;
    };
  // the base: a drum with a rim of waves
  add(new THREE.CylinderGeometry(3.2, 3.6, 1.6, 20), 0, 0.3, 0, 0, 0, 0, new THREE.MeshStandardMaterial({ color: 0xbfbab0, roughness: 0.8 }));
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2;
    add(new THREE.SphereGeometry(0.9, 10, 8).scale(1, 0.7, 0.6), Math.cos(a) * 2.6, 1.2, Math.sin(a) * 2.6, 0, -a, 0);
  }
  // the body: an S rising to 7 m, thick in the middle, a tube of rings
  const spine = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 1.0, -1.6),
    new THREE.Vector3(0, 2.2, -0.2),
    new THREE.Vector3(0, 3.6, 0.9),
    new THREE.Vector3(0, 5.2, 0.6),
    new THREE.Vector3(0, 6.6, 1.2),
    new THREE.Vector3(0, 7.3, 2.4),
  ]);
  const N = 40,
    SEG = 12,
    pos = [],
    idx = [],
    side = new THREE.Vector3(1, 0, 0);
  for (let k = 0; k <= N; k++) {
    const u = k / N,
      p = spine.getPoint(u),
      t = spine.getTangent(u),
      up = new THREE.Vector3().crossVectors(side, t).normalize(),
      r = 0.5 + 0.75 * Math.sin(Math.PI * Math.min(1, u * 1.15));
    for (let j = 0; j <= SEG; j++) {
      const a = (j / SEG) * Math.PI * 2;
      pos.push(p.x + Math.cos(a) * r * 0.85, p.y + up.y * Math.sin(a) * r, p.z + up.z * Math.sin(a) * r);
    }
    if (k < N)
      for (let j = 0; j < SEG; j++) {
        const a = k * (SEG + 1) + j,
          b = a + SEG + 1;
        idx.push(a, b, a + 1, b, b + 1, a + 1);
      }
  }
  const body = new THREE.BufferGeometry();
  body.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  body.setIndex(idx);
  // scales: rows of scallops carved into the marble, round the body and along it
  const uvs = [];
  for (let k = 0; k <= N; k++) for (let j = 0; j <= SEG; j++) uvs.push((j / SEG) * 10, (k / N) * 22);
  body.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  body.computeVertexNormals();
  const sc = document.createElement("canvas");
  sc.width = sc.height = 128;
  const sx = sc.getContext("2d");
  sx.fillStyle = "#f4f2ec";
  sx.fillRect(0, 0, 128, 128);
  for (const [oy, ox] of [
    [0, 0],
    [64, 64],
    [128, 0],
  ]) {
    for (let x = ox - 128; x <= 256; x += 128) {
      const gr = sx.createRadialGradient(x, oy - 64, 40, x, oy - 64, 92);
      gr.addColorStop(0, "rgba(244,242,236,0)");
      gr.addColorStop(0.82, "rgba(255,255,255,0.9)");
      gr.addColorStop(0.93, "rgba(120,116,108,0.9)"); // the scale's shadowed edge
      gr.addColorStop(1, "rgba(244,242,236,0)");
      sx.fillStyle = gr;
      sx.beginPath();
      sx.arc(x, oy - 64, 92, 0, Math.PI * 2);
      sx.fill();
    }
  }
  const scaleT = new THREE.CanvasTexture(sc);
  scaleT.wrapS = scaleT.wrapT = THREE.RepeatWrapping;
  scaleT.colorSpace = THREE.SRGBColorSpace;
  const bumpT = new THREE.CanvasTexture(sc);
  bumpT.wrapS = bumpT.wrapT = THREE.RepeatWrapping;
  G.add(new THREE.Mesh(body, new THREE.MeshStandardMaterial({ color: 0xffffff, map: scaleT, bumpMap: bumpT, bumpScale: 2.5, roughness: 0.38, metalness: 0.05 })));
  // the dorsal fin: blades all along the back, tallest at the middle
  for (let u = 0.1; u < 0.93; u += 0.045) {
    const pt = spine.getPoint(u),
      back = new THREE.Vector3().crossVectors(side, spine.getTangent(u)).normalize().negate(),
      r = 0.5 + 0.75 * Math.sin(Math.PI * Math.min(1, u * 1.15)),
      hgt = 0.7 + Math.sin(Math.PI * u) * 0.8,
      fin = new THREE.Mesh(new THREE.ConeGeometry(0.34, hgt, 4).scale(0.22, 1, 1).translate(0, hgt / 2, 0), marble);
    fin.position.copy(pt).addScaledVector(back, r * 0.92);
    fin.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), back.clone().add(new THREE.Vector3(0, -0.35, 0)).normalize()); // swept back
    G.add(fin);
  }
  // the head's eyes, brows, nostrils and mane (a dragon's head on a carp's body)
  {
    const hd = spine.getPoint(1),
      dark = new THREE.MeshStandardMaterial({ color: 0x2a2a2c, roughness: 0.3 });
    for (const s of [-1, 1]) {
      add(new THREE.SphereGeometry(0.16, 10, 8), s * 0.62, hd.y + 0.55, hd.z + 0.95, 0, 0, 0, dark);
      add(new THREE.SphereGeometry(0.3, 10, 8).scale(1, 0.55, 1.3), s * 0.6, hd.y + 0.78, hd.z + 0.9, -0.2, 0, s * 0.3); // the brow
      add(new THREE.SphereGeometry(0.1, 8, 6), s * 0.2, hd.y + 0.45, hd.z + 2.55, 0, 0, 0, dark); // a nostril
      for (let k = 0; k < 5; k++) add(new THREE.ConeGeometry(0.2, 1.3 - k * 0.12, 4).scale(1, 1, 0.3), s * (0.85 + k * 0.03), hd.y + 0.5 - k * 0.32, hd.z - 0.45 - k * 0.1, -1.25, 0, -s * (0.5 + k * 0.12)); // the mane
      for (let k = 0; k < 4; k++) add(new THREE.ConeGeometry(0.06, 0.24, 5), s * (0.3 - k * 0.03), hd.y - 0.12, hd.z + 1.2 + k * 0.32, Math.PI); // teeth
    }
  }
  // the breast fins, three blades each, spread like a hand
  for (const s of [-1, 1]) for (let k = -1; k <= 1; k++) add(new THREE.ConeGeometry(0.36, 1.9, 4).scale(1, 1, 0.22), s * 1.25, 3.5 + k * 0.28, 1.0 + k * 0.3, 0.4 * k, 0, -s * (1.75 + k * 0.18));
  // a second, higher ring of wave crests curling round the body's foot
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * Math.PI * 2 + 0.3;
    add(new THREE.TorusGeometry(0.62, 0.3, 8, 14, Math.PI * 1.35), Math.cos(a) * 1.5, 1.75, Math.sin(a) * 1.5 - 0.5, 0, -a + Math.PI / 2, 0.5);
  }
  // the tail's fan and the fins
  for (let b = -2; b <= 2; b++) add(new THREE.ConeGeometry(0.45, 2.4, 4).scale(0.25, 1, 1), 0, 1.3 + Math.cos(b * 0.5) * 0.4, -2.3 - Math.cos(b * 0.5) * 0.5, -1.9 + b * 0.38, 0, 0);
  // the head
  const h = spine.getPoint(1);
  add(new THREE.SphereGeometry(0.95, 14, 10).scale(1, 0.95, 1.2), 0, h.y + 0.2, h.z + 0.3);
  add(new THREE.CylinderGeometry(0.4, 0.75, 1.9, 8).rotateX(Math.PI / 2), 0, h.y + 0.3, h.z + 1.7, -0.25);
  add(new THREE.CylinderGeometry(0.25, 0.55, 1.6, 8).rotateX(Math.PI / 2), 0, h.y - 0.5, h.z + 1.4, 0.3);
  for (const s of [-1, 1]) {
    const horn = new THREE.QuadraticBezierCurve3(new THREE.Vector3(s * 0.5, h.y + 0.9, h.z), new THREE.Vector3(s * 0.8, h.y + 2.0, h.z - 0.5), new THREE.Vector3(s * 0.6, h.y + 2.6, h.z - 1.5));
    G.add(new THREE.Mesh(new THREE.TubeGeometry(horn, 10, 0.12, 6), marble));
    const wh = new THREE.QuadraticBezierCurve3(new THREE.Vector3(s * 0.4, h.y + 0.2, h.z + 2.4), new THREE.Vector3(s * 1.2, h.y + 0.6, h.z + 3.2), new THREE.Vector3(s * 1.0, h.y + 1.5, h.z + 2.8));
    G.add(new THREE.Mesh(new THREE.TubeGeometry(wh, 10, 0.06, 5), marble));
  }
  // the jet: water arcing out of the mouth into the river
  const jet = new THREE.QuadraticBezierCurve3(new THREE.Vector3(0, h.y - 0.1, h.z + 2.4), new THREE.Vector3(0, h.y + 0.8, h.z + 7), new THREE.Vector3(0, -0.4, h.z + 13));
  G.add(new THREE.Mesh(new THREE.TubeGeometry(jet, 24, 0.16, 6), new THREE.MeshBasicMaterial({ color: 0xdff1ff, transparent: true, opacity: 0.6 })));
  return G;
}

/**
 * APEC park's canopy ("the kite flying high", opened 2022): a white steel shell 11.2 m high that stands on four arched
 * legs set 20 m by 24 m apart and reaches 12 to 13.5 m beyond them, its rim rising and falling (figures: the steel
 * contractor's and the city's reports). Drawn over the mapped outline: `pts` [x, z], `y` the ground.
 * ponytail: the rim's wave and the legs' flare are drawn from descriptions, not from the plans.
 */
export function buildKite(pts, y) {
  const c = pts.reduce((s, p) => [s[0] + p[0] / pts.length, s[1] + p[1] / pts.length], [0, 0]);
  // the long axis: through the two points farthest apart
  let far = 0,
    th0 = 0;
  for (const a of pts) for (const b of pts) if (Math.hypot(b[0] - a[0], b[1] - a[1]) > far) ((far = Math.hypot(b[0] - a[0], b[1] - a[1])), (th0 = Math.atan2(b[1] - a[1], b[0] - a[0])));
  // the outline in steps of 3 m at most
  const edge = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i],
      b = pts[(i + 1) % pts.length],
      n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 3));
    for (let k = 0; k < n; k++) edge.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
  }
  const R = 8,
    top = 11.2,
    pos = [],
    idx = [],
    rim = (p) => 6.6 + 2.4 * Math.sin(2 * (Math.atan2(p[1] - c[1], p[0] - c[0]) - th0) + 0.6), // two tips up, two down
    high = (p, t) => top * (1 - t * t) + rim(p) * t * t;
  for (let r = 0; r <= R; r++) {
    const t = r / R;
    for (const p of edge) pos.push(c[0] + (p[0] - c[0]) * t, y + high(p, t), c[1] + (p[1] - c[1]) * t);
  }
  const n = edge.length;
  for (let r = 0; r < R; r++)
    for (let k = 0; k < n; k++) {
      const a = r * n + k,
        b = r * n + ((k + 1) % n);
      idx.push(a, a + n, b, b, a + n, b + n);
    }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const white = new THREE.MeshStandardMaterial({ color: 0xf4f3ee, roughness: 0.45, metalness: 0.1, side: THREE.DoubleSide });
  const shell = new THREE.Mesh(geo, white);
  shell.castShadow = shell.receiveShadow = true;
  const G = new THREE.Group();
  G.add(shell);
  // the four legs: each flares from its foot up into the shell
  const ux = Math.cos(th0),
    uz = Math.sin(th0),
    legs = [];
  for (const a of [-12, 12])
    for (const b of [-10, 10]) {
      const x = c[0] + ux * a - uz * b,
        z = c[1] + uz * a + ux * b,
        h = top * (1 - (Math.hypot(a, b) / (far / 2)) ** 2 * 0.5); // about where the shell passes over it
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 0.55, h, 10, 1, true).translate(0, h / 2, 0), white);
      leg.position.set(x, y, z);
      leg.castShadow = true;
      G.add(leg);
      legs.push([x, z]);
    }
  G.userData = { at: c, top, legs };
  return G;
}

/** A garden of sculptures on granite plinths (APEC park's): one at each of `at` [x, z], on the level `y`. */
export function buildSculptures(at, y) {
  const G = new THREE.Group(),
    plinth = new THREE.MeshStandardMaterial({ color: 0x9d9a92, roughness: 0.8 }),
    mats = [
      new THREE.MeshStandardMaterial({ color: 0x8a5a2b, roughness: 0.4, metalness: 0.8 }), // bronze
      new THREE.MeshStandardMaterial({ color: 0xf1efe9, roughness: 0.35 }), // marble
      new THREE.MeshStandardMaterial({ color: 0xc9ced3, roughness: 0.2, metalness: 0.9 }), // steel
    ],
    forms = [
      () => new THREE.SphereGeometry(0.75, 20, 14).translate(0, 0.75, 0),
      () => new THREE.TorusGeometry(0.8, 0.22, 12, 28).translate(0, 1.02, 0),
      () => new THREE.CylinderGeometry(0.28, 0.5, 2.6, 4, 6).translate(0, 1.3, 0),
      () => new THREE.TorusKnotGeometry(0.55, 0.16, 80, 10).translate(0, 0.95, 0),
      () => new THREE.ConeGeometry(0.6, 2.4, 5).translate(0, 1.2, 0),
      () => new THREE.OctahedronGeometry(0.85).translate(0, 0.95, 0),
    ];
  at.forEach(([x, z], i) => {
    const base = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.9, 1.3).translate(0, 0.45, 0), plinth),
      form = forms[i % forms.length]();
    if (i % forms.length === 2) {
      // a shaft twisted a quarter turn from foot to head
      const p = form.attributes.position;
      for (let k = 0; k < p.count; k++) {
        const a = (p.getY(k) / 2.6) * (Math.PI / 2),
          px = p.getX(k),
          pz = p.getZ(k);
        p.setXYZ(k, px * Math.cos(a) - pz * Math.sin(a), p.getY(k), px * Math.sin(a) + pz * Math.cos(a));
      }
      form.computeVertexNormals();
    }
    const work = new THREE.Mesh(form, mats[i % mats.length]);
    work.position.y = 0.9;
    work.rotation.y = i * 1.3;
    const one = new THREE.Group();
    one.add(base, work);
    one.position.set(x, y, z);
    base.castShadow = work.castShadow = true;
    G.add(one);
  });
  return G;
}

/**
 * A tour boat of the Hàn (the "dragon ships" that take visitors along the river by night): a white hull, two decks of
 * windows that light up, a canopy on top, a gilded prow. Its bow to +z, its waterline at the group's level.
 * The group's userData.glow lists the materials city.js lights by night.
 */
export function buildBoat() {
  const G = new THREE.Group(),
    white = new THREE.MeshStandardMaterial({ color: 0xf2f1ec, roughness: 0.5 }),
    hullM = new THREE.MeshStandardMaterial({ color: 0x8a1f1c, roughness: 0.6 }),
    glass = new THREE.MeshStandardMaterial({ color: 0x1c2f44, roughness: 0.15, metalness: 0.4, emissive: 0xffd9a0, emissiveIntensity: 0 }),
    gold = new THREE.MeshStandardMaterial({ color: 0xd9a52b, roughness: 0.35, metalness: 0.7, emissive: 0xffb03a, emissiveIntensity: 0 });
  const plan = new THREE.Shape([
    [-2.7, -11],
    [2.7, -11],
    [2.9, 5],
    [1.6, 9.5],
    [0, 12],
    [-1.6, 9.5],
    [-2.9, 5],
  ].map(([x, z]) => new THREE.Vector2(x, -z)));
  const hull = new THREE.Mesh(new THREE.ExtrudeGeometry(plan, { depth: 1.7, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(0, -0.5, 0), hullM);
  const band = new THREE.Mesh(new THREE.ExtrudeGeometry(plan, { depth: 0.5, bevelEnabled: false }).rotateX(-Math.PI / 2).scale(1.02, 1, 1.01).translate(0, 0.75, 0), white);
  G.add(hull, band);
  const box = (w, h, d, yy, z, mat) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(0, yy, z);
    m.castShadow = true;
    G.add(m);
  };
  box(5.0, 2.4, 15, 2.45, -2.5, white);
  box(5.06, 1.1, 14.2, 2.6, -2.5, glass);
  box(4.5, 2.2, 10.5, 4.75, -3.5, white);
  box(4.56, 1.0, 9.8, 4.9, -3.5, glass);
  box(5.2, 0.14, 12.5, 6.1, -3.2, hullM); // the canopy over the top deck
  box(0.5, 1.6, 0.5, 2.2, 10.2, gold); // the prow's neck
  const head = new THREE.Mesh(new THREE.ConeGeometry(0.5, 1.8, 6).rotateX(Math.PI / 2.6), gold);
  head.position.set(0, 3.2, 10.8);
  G.add(head);
  G.userData.glow = [
    [glass, 1.4],
    [gold, 0.5],
  ];
  return G;
}
