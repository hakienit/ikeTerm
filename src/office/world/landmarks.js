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
// Read off photographs (Wikimedia Commons, Category:Dragon Bridge (Danang), 2013–2023), not found in figures: the five
// tubes lie side by side in a shallow arch some 6 m across, tied by plates; on their back stand big folded triangular
// fins, one after another; the side arches top out about half as high over the deck as the main one; the hangers are
// pairs of bars crossed in a lattice; the piers are plain rounded concrete with the yellow body coming down onto
// them under the deck; the head and the tail are cut from flat plate, the head a crown of flame blades swept back.
// Its paint is a clear chrome yellow.
const BRIDGE = 666.565,
  PIERS = [64.15, 192.15, 392.15, 520.15].map((d) => d / BRIDGE), // from the west end
  T0 = 0.02, // the tail's tip
  T1 = 0.955, // the neck's top, the head beyond it
  DIP = -7.5, // the springings, below the deck
  TUBES = [-2.5, -1.25, 0, 1.25, 2.5].map((x) => [x, -0.12 * x * x]), // each tube's middle across the body, and how far below its crown
  SAG = [26, 47, 26]; // the three arches' rise from their springings: 18.5 m over the deck at the sides, 39.5 m in the middle
/** The body's middle over the deck (m) at t (0 the west end of the bridge, 1 the east end). */
function dragonRise(t) {
  const arc = (a, b, sag) => {
    const c = (b - a) * BRIDGE,
      R = ((c / 2) ** 2 + sag * sag) / (2 * sag), // the circle through the two springings and the crown (130 m for the main span)
      x = ((t - a) / (b - a) - 0.5) * c;
    return DIP + Math.sqrt(R * R - x * x) - (R - sag);
  };
  const ease = (v) => v * v * (3 - 2 * v);
  if (t < PIERS[0]) {
    // the tail: up from the first pier to lie along the median, its end lifting into the lotus fan
    const v = (t - T0) / (PIERS[0] - T0);
    return v > 0.4 ? 2.2 + (DIP - 2.2) * ease((v - 0.4) / 0.6) : 2.2 + 5.5 * (1 - v / 0.4) ** 2;
  }
  for (let i = 0; i < 3; i++) if (t < PIERS[i + 1]) return arc(PIERS[i], PIERS[i + 1], SAG[i]);
  return DIP + (15 - DIP) * ease((t - PIERS[3]) / (T1 - PIERS[3])); // the neck rises to the head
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
  const tubeM = new THREE.MeshStandardMaterial({ color: 0xf0b90b, roughness: 0.5, metalness: 0.15, emissive: 0x000000, emissiveIntensity: 0 });
  tubeM.emissive = steel.emissive; // one colour object: city.js turns it through the colours
  // the scale plates: brighter gold, and by night the brightest thing on the bridge (the LED points sit on them)
  const scaleM = new THREE.MeshStandardMaterial({ color: 0xf6c61a, roughness: 0.5, metalness: 0.12, side: THREE.DoubleSide, emissive: 0x000000, emissiveIntensity: 0 });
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
  // the body: five tubes 1.2 m across, side by side in a shallow arch
  {
    const SEG = 8,
      pos = [],
      nor = [],
      idx = [];
    TUBES.forEach(([os, ou], ti) => {
      const base = ti * (N + 1) * (SEG + 1);
      for (let k = 0; k <= N; k++) {
        const g = taper(k),
          cx = P[k].x + (S[k].x * os + U[k].x * ou) * g,
          cy = P[k].y + (S[k].y * os + U[k].y * ou) * g,
          cz = P[k].z + (S[k].z * os + U[k].z * ou) * g;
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
    const tie = new THREE.InstancedMesh(new THREE.BoxGeometry(6.4, 1.3, 0.1).translate(0, -0.45, 0), tubeM, at6.length);
    at6.forEach((k, i) => tie.setMatrixAt(i, m4.copy(frame(k, 0)).multiply(loc.makeScale(taper(k), taper(k), 1))));
    tie.frustumCulled = false;
    G.add(tie);
  }
  // the fins: on the body's back a row of big folded plates, each a ridge 7.8 m wide that runs back to a point
  {
    const L0 = [-3.9, -0.5, 0.8],
      R0 = [3.9, -0.5, 0.8],
      top = [0, 2.3, 1.2],
      tip = [0, 1.9, -6.6],
      geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute([...L0, ...top, ...tip, ...top, ...R0, ...tip, ...L0, ...R0, ...top], 3));
    geo.computeVertexNormals();
    const list = [];
    for (let d = 7; d < len - 3; d += 4.6) {
      const k = ringAt(d);
      if (dragonRise(T0 + (k / N) * (T1 - T0)) > 1.2) list.push(k); // (none where the body is under the deck, on its way down to a pier)
    }
    const sc = new THREE.InstancedMesh(geo, scaleM, list.length);
    list.forEach((k, i) => sc.setMatrixAt(i, m4.copy(frame(k, 0.45 * taper(k))).multiply(loc.makeScale(taper(k), taper(k), taper(k)))));
    sc.frustumCulled = false;
    sc.castShadow = true;
    sc.userData.noAO = true; // render/post.js
    G.add(sc);
  }
  // the hangers: bars in two planes, crossed in a lattice, from the body down to the deck's median
  {
    const rods = [];
    for (let d = 0; d < len; d += 8) {
      const k = ringAt(d),
        t = T0 + (k / N) * (T1 - T0),
        top = P[k].y - 1.2 * KS;
      if (t < PIERS[0] || t > PIERS[3] || top - (y0 + at(t)[2]) < 4) continue;
      for (const dd of [-4, 4]) {
        const kf = ringAt(d + dd),
          [fx, fz, fy] = at(T0 + (kf / N) * (T1 - T0));
        for (const sd of [-1, 1]) rods.push([new THREE.Vector3(P[k].x + S[k].x * sd * 1.9 * KS, top, P[k].z + S[k].z * sd * 1.9 * KS), new THREE.Vector3(fx + S[kf].x * sd * 1.2, y0 + fy + 0.2, fz + S[kf].z * sd * 1.2)]);
      }
    }
    G.add(rodsMesh(rods, 0.07, new THREE.MeshStandardMaterial({ color: 0xe6e4dc, roughness: 0.35, metalness: 0.7 })));
  }
  // the four piers in the river: a rounded concrete shaft up to the springing, where the body comes down onto it, and
  // a bearing block each side of the body up to the deck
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
      const shaft = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 20), conc);
      shaft.scale.set(half * 0.8, spring - low, 4.2 * KS);
      shaft.position.set(x, (spring + low) / 2, z);
      shaft.rotation.y = yaw;
      shaft.castShadow = shaft.receiveShadow = true;
      G.add(shaft);
      for (const side of [-1, 1]) put(half * 0.36, deck - 1.2 - spring, 3 * KS, x + Math.cos(yaw) * side * half * 0.5, (deck - 1.2 + spring) / 2, z - Math.sin(yaw) * side * half * 0.5);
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
    // The deck's own detail (satellite and street pictures): along each outer edge a footway of red brick behind a
    // kerb, with the yellow steel rail; on each carriageway the lane lines.
    {
      const brickM = new THREE.MeshStandardMaterial({ color: 0xa8584a, roughness: 0.9 }),
        lineM = new THREE.MeshBasicMaterial({ color: 0xe9e7df }),
        yel = new THREE.MeshStandardMaterial({ color: 0xe0ac16, roughness: 0.45, metalness: 0.5 }),
        STEP = 6 * KS,
        n = Math.floor((BRIDGE * KS) / STEP),
        walk = new THREE.InstancedMesh(new THREE.BoxGeometry(2.6, 0.16, 1).translate(0, 0.08, 0), brickM, n * 2),
        bar = new THREE.InstancedMesh(new THREE.BoxGeometry(0.07, 0.07, 1).translate(0, 1.15, 0), yel, n * 4),
        post = new THREE.InstancedMesh(new THREE.BoxGeometry(0.08, 1.15, 0.08).translate(0, 0.58, 0), yel, n * 4),
        dash = new THREE.InstancedMesh(new THREE.BoxGeometry(0.16, 0.02, 1).translate(0, 0.075, 0), lineM, n * 4),
        arrowG = new THREE.ShapeGeometry(new THREE.Shape([[0, 2.6], [0.55, 1.5], [0.16, 1.5], [0.16, 0], [-0.16, 0], [-0.16, 1.5], [-0.55, 1.5]].map(([x, z]) => new THREE.Vector2(x, z)))).rotateX(Math.PI / 2).translate(0, 0.08, 0),
        arrow = new THREE.InstancedMesh(arrowG, new THREE.MeshBasicMaterial({ color: 0xe9e7df, side: THREE.DoubleSide }), Math.ceil(n / 8) * 6),
        q = new THREE.Quaternion(),
        e = new THREE.Euler(),
        v = new THREE.Vector3(),
        one = new THREE.Vector3(1, 1, 1),
        qa = new THREE.Quaternion(),
        inner = gap / 2 + 0.6, // the carriageway's inner edge
        outer = half - 2.7; // and its outer one, at the footway's kerb
      let na = 0;
      for (let i = 0; i < n; i++) {
        const a = at((i * STEP) / (BRIDGE * KS)),
          b = at(((i + 1) * STEP) / (BRIDGE * KS)),
          L2 = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]),
          mx = (a[0] + b[0]) / 2,
          mz = (a[1] + b[1]) / 2,
          my = y0 + (a[2] + b[2]) / 2;
        q.setFromEuler(e.set(-Math.atan2(b[2] - a[2], Math.hypot(b[0] - a[0], b[1] - a[1])), yaw, 0, "YXZ"));
        [-1, 1].forEach((side, k) => {
          const ox = Math.cos(yaw) * side,
            oz = -Math.sin(yaw) * side,
            put = (im, idx, off, len, px = mx, py = my, pz = mz) => im.setMatrixAt(idx, m4.compose(v.set(px + ox * off, py, pz + oz * off), q, one.set(1, 1, len)));
          put(walk, i * 2 + k, half - 1.35, L2 + 0.02);
          [half - 0.12, half - 0.12].forEach((off, j) => put(bar, i * 4 + k * 2 + j, off, L2 + 0.02, mx, my - j * 0.5, mz)); // the top rail and a mid rail
          put(post, i * 4 + k * 2, half - 0.12, 1, a[0], y0 + a[2], a[1]);
          put(post, i * 4 + k * 2 + 1, half - 0.12, 1, mx, my, mz);
          for (let j = 0; j < 2; j++) put(dash, i * 4 + k * 2 + j, inner + ((outer - inner) * (j + 1)) / 3, 3); // 3 m of line, 3 m of gap: three lanes
          // an arrow in each lane every 48 m, pointing the way that side drives (on the right)
          if (i % 8 === 4)
            for (let j = 0; j < 3; j++) {
              const off = inner + ((outer - inner) * (j + 0.5)) / 3;
              arrow.setMatrixAt(na++, m4.compose(v.set(mx + ox * off, my, mz + oz * off), qa.setFromEuler(e.set(0, yaw + (side > 0 ? Math.PI : 0), 0, "YXZ")), one.set(1, 1, 1)));
            }
        });
      }
      arrow.count = na;
      for (const im of [walk, bar, post, dash, arrow]) ((im.frustumCulled = false), (im.receiveShadow = true), G.add(im));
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
  // flat plate cut to a flame: a blade one long and one wide at its foot, curved to a point
  const flame = new THREE.Shape();
  flame.moveTo(-0.5, 0);
  flame.bezierCurveTo(-0.6, 0.45, -0.12, 0.6, 0.26, 1);
  flame.bezierCurveTo(0.2, 0.62, 0.52, 0.36, 0.5, 0);
  flame.closePath();
  const flameG = new THREE.ExtrudeGeometry(flame, { depth: 0.1, bevelEnabled: false }).translate(0, 0, -0.05);
  /** A flame blade in `into`, at angle `a` round the +z axis, `r` out and `z` along, leaning back by `lean`. */
  const blade = (into, a, r, z, lean, w, l, mat = scaleM) => {
    const piv = new THREE.Group(),
      m = new THREE.Mesh(flameG, mat);
    piv.rotation.z = a;
    m.position.set(0, r, z);
    m.rotation.x = -lean;
    m.scale.set(w, l, 1);
    m.castShadow = true;
    piv.add(m);
    into.add(piv);
  };
  // the tail (19 m in life, after a lotus): a fan of flame blades in the body's plane, opening up and back
  const tail = new THREE.Group();
  tail.applyMatrix4(frame(0, 0).multiply(new THREE.Matrix4().makeScale(KS, KS, KS)));
  for (let b = -3; b <= 3; b++) {
    const m = new THREE.Mesh(flameG, scaleM);
    m.rotation.set(-Math.PI / 2 + 0.5 + b * 0.3, 0, 0); // back (-z) and up, fanned
    m.rotation.y = Math.PI / 2; // the plate stands in the bridge's vertical plane
    m.rotation.order = "XYZ";
    m.scale.set(3.4, 11 - Math.abs(b) * 1.3, 1);
    tail.add(m);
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
   * The head, +z forward, as the bridge's own is (photographs): cut and folded from flat plate. A faceted skull and
   * snout, the jaw open, and all round it a crown of flame blades swept back in three rings; two long whiskers; the
   * heart-shaped eyes the bridge got in 2015 (lit red by night).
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
    const white = new THREE.MeshStandardMaterial({ color: 0xf2efe6, roughness: 0.4 }),
      red = new THREE.MeshStandardMaterial({ color: 0xb3211b, roughness: 0.5 }),
      heart = new THREE.MeshBasicMaterial({ color: 0xff4d5e }),
      dark = new THREE.MeshStandardMaterial({ color: 0x1c1a17, roughness: 0.4 });
    // the skull and the two jaws: faceted, as folded plate is, and covered in scales
    const headM = steel.clone();
    headM.color.set(0xffe9a0); // (over the scale map: as bright as the body's yellow)
    headM.emissive = steel.emissive;
    headM.metalness = 0.2;
    headM.roughness = 0.5;
    G.userData.mats.push([headM, 0.5]);
    // nostrils, and a ridge of small blades down the snout
    for (const sd of [-1, 1]) add(new THREE.SphereGeometry(0.2, 8, 6), dark, sd * 0.35, 1.25, 7.25);
    for (let k = 0; k < 5; k++) blade(H, 0, 1.45 - k * 0.09, 2.6 + k * 0.85, 0.9, 0.5, 1.1 - k * 0.1);
    add(new THREE.CylinderGeometry(1.5, 2.6, 4.6, 6).rotateX(Math.PI / 2), headM, 0, 0.5, 0.2);
    add(new THREE.CylinderGeometry(0.7, 1.7, 5.6, 5).rotateX(Math.PI / 2).scale(1.1, 0.7, 1), headM, 0, 0.9, 4.6, -0.08); // the upper jaw
    add(new THREE.CylinderGeometry(0.45, 1.3, 4.6, 5).rotateX(Math.PI / 2).scale(1, 0.6, 1), headM, 0, -1.7, 3.4, 0.42); // the lower jaw, open
    add(new THREE.BoxGeometry(1.2, 0.2, 3.6), red, 0, -1.0, 3.4, 0.3); // the tongue
    // the nose: a plate curled up over the snout's tip
    blade(H, 0, 1.0, 7.2, -0.5, 1.6, 2.6);
    for (const sd of [-1, 1]) {
      // an eye: a heart in a dark socket, under a brow of two blades
      const hs = new THREE.Shape();
      hs.moveTo(0, -0.42);
      hs.bezierCurveTo(-0.7, 0.05, -0.5, 0.62, 0, 0.3);
      hs.bezierCurveTo(0.5, 0.62, 0.7, 0.05, 0, -0.42);
      add(new THREE.SphereGeometry(0.5, 12, 10), dark, sd * 1.45, 1.5, 2.3);
      add(new THREE.ExtrudeGeometry(hs, { depth: 0.08, bevelEnabled: false }).scale(0.75, 0.75, 1), heart, sd * 1.92, 1.52, 2.3, 0, (sd * Math.PI) / 2);
      blade(H, -sd * 0.75, 2.2, 2.6, 1.1, 1.3, 3.6);
      // the whisker: a long thin plate forward from the lip, turning up
      blade(H, -sd * 1.5, 1.1, 6.2, -0.55, 0.6, 4.6);
      // fangs at the front, teeth along both jaws
      add(new THREE.ConeGeometry(0.26, 1.5, 4), white, sd * 0.7, -0.2, 6.4, Math.PI);
      add(new THREE.ConeGeometry(0.22, 1.2, 4), white, sd * 0.42, -2.1, 5.0, 0.42);
      for (let k = 0; k < 5; k++) {
        add(new THREE.ConeGeometry(0.15, 0.6, 4), white, sd * (1.2 - k * 0.1), 0.05, 2.6 + k * 0.7, Math.PI);
        add(new THREE.ConeGeometry(0.13, 0.5, 4), white, sd * (0.95 - k * 0.08), -1.2 - k * 0.27, 2.2 + k * 0.55, 0.42);
      }
    }
    // the crown of flames: three rings of blades round the skull, each swept back, the back ring the longest;
    // under the chin the blades are short (the beard)
    for (const [z, r, lean, w, l, n, turn] of [
      [1.6, 2.0, 1.0, 1.9, 5.0, 9, 0],
      [0.2, 2.3, 1.12, 2.3, 7.2, 11, 0.28],
      [-1.4, 2.2, 1.25, 2.6, 9.5, 13, 0.1],
    ])
      for (let k = 0; k < n; k++) {
        const a = (k / n) * Math.PI * 2 + turn,
          under = Math.cos(a) < -0.55; // (angle 0 is the crown of the head)
        blade(H, a, r, z, lean, w * (under ? 0.7 : 1), l * (under ? 0.5 : 1) * (0.85 + ((k * 7) % 5) * 0.06));
      }
    G.add(H);
    return H;
  }
}

/**
 * The Hàn River Bridge's tower and stays (the swing bridge of 2000), read off photographs (Wikimedia Commons,
 * Category:Han River Bridge): a blue steel tower of four legs that rise from the deck's two edges, spread 11 m each
 * way along the bridge, to meet 24 m over the deck; a mast on from there to 36 m with a gilt spray at its head; stays
 * in two planes fanning from the mast to the deck's edges over the two stayed spans (122.7 m together); and under
 * it the round white pier the span turns on. `c` [x, z] the tower's place, `u` [ux, uz] along the bridge, `deckY` the
 * deck's level there, `w` the deck's width, `reach` how far the stays go each way.
 */
export function buildCableStay(c, u, deckY, w, reach) {
  const G = new THREE.Group(),
    blue = new THREE.MeshStandardMaterial({ color: 0x1f4fa8, roughness: 0.45, metalness: 0.4 }),
    conc = new THREE.MeshStandardMaterial({ color: 0xe9e6de, roughness: 0.75 }),
    steel = new THREE.MeshStandardMaterial({ color: 0xf4f4f0, roughness: 0.35, metalness: 0.6 }),
    gilt = new THREE.MeshStandardMaterial({ color: 0xd9b24a, roughness: 0.35, metalness: 0.7 }),
    side = [-u[1], u[0]],
    half = w / 2 + 0.6,
    APEX = 24,
    TOP = 36,
    at = (al, ac, y) => new THREE.Vector3(c[0] + u[0] * al + side[0] * ac, deckY + y, c[1] + u[1] * al + side[1] * ac);
  const legs = [];
  for (const al of [-11, 11]) for (const ac of [-half, half]) legs.push([at(al, ac, 0), at(0, 0, APEX)]);
  G.add(rodsMesh(legs, 0.55, blue));
  // each leg stands in a steel shoe bolted to the deck's edge
  for (const [foot] of legs) {
    const shoe = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.7, 1.7), blue);
    shoe.position.copy(foot).setY(deckY + 0.35);
    shoe.rotation.y = Math.atan2(u[0], u[1]);
    G.add(shoe);
  }
  // tie beams between the four legs a third of the way up
  const tie = (al, ac, y) => at(al * (1 - y / APEX), ac * (1 - y / APEX), y);
  G.add(rodsMesh([[tie(-11, -half, 8), tie(-11, half, 8)], [tie(11, -half, 8), tie(11, half, 8)], [tie(-11, -half, 8), tie(11, -half, 8)], [tie(-11, half, 8), tie(11, half, 8)]], 0.3, blue));
  G.add(rodsMesh([[at(0, 0, APEX - 1), at(0, 0, TOP)]], 0.75, blue));
  // the spray at the mast's head
  const spray = [];
  for (let k = 0; k < 14; k++) {
    const a = (k / 14) * Math.PI * 2,
      out = k % 2 ? 2.6 : 1.5;
    spray.push([at(0, 0, TOP), at(Math.cos(a) * out, Math.sin(a) * out, TOP + (k % 2 ? 3.2 : 4.6))]);
  }
  spray.push([at(0, 0, TOP), at(0, 0, TOP + 5.4)]);
  G.add(rodsMesh(spray, 0.09, gilt));
  // the stays: eight a side in each plane
  const rods = [];
  for (const s of [-1, 1]) for (const dir of [-1, 1]) for (let k = 1; k <= 8; k++) rods.push([at(0, 0, APEX + 1 + k * 1.2), at((dir * reach * (k + 1)) / 9, s * (half - 0.4), 1.1)]);
  G.add(rodsMesh(rods, 0.07, steel));
  // the pier the span turns on: a round drum with a band of openings under its cap
  const mid = at(0, 0, 0);
  {
    // a walkway with a rail round the cap, and four red buoys marking the two channels
    const ring = new THREE.Mesh(new THREE.TorusGeometry(10.8, 0.07, 5, 48), steel),
      red = new THREE.MeshStandardMaterial({ color: 0xc7302b, roughness: 0.6 });
    ring.rotation.x = Math.PI / 2;
    ring.position.set(mid.x, deckY + 0.3, mid.z);
    G.add(ring);
    for (const al of [-1, 1])
      for (const ac of [-1, 1]) {
        const p = at(al * 26, ac * 18, 0),
          buoy = new THREE.Mesh(new THREE.ConeGeometry(0.7, 2.2, 10), red);
        buoy.position.set(p.x, 0.9, p.z);
        G.add(buoy);
      }
  }
  for (const [r, h, y, mat] of [
    [9.5, deckY + 6, -2.2 - (deckY + 6) / 2, conc],
    [11, 1.6, -1.6, conc],
    [9.7, 1.2, -4.2, new THREE.MeshStandardMaterial({ color: 0x4a5560, roughness: 0.6 })],
  ]) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, 28), mat);
    m.position.set(mid.x, deckY + y, mid.z);
    m.castShadow = true;
    G.add(m);
  }
  return G;
}

/**
 * A railing 2.4 m long and 1.1 m high on a transparent ground: rails, bars and a ring between each pair (the piers'
 * iron); `medallion`: the Hàn's riverside rail instead, a round plate with a bird in the middle of the bay.
 */
export function railTex(medallion = false) {
  const t = canvasTex(256, 128, (g, w, h) => {
    g.clearRect(0, 0, w, h);
    g.fillStyle = g.strokeStyle = "#ffffff"; // tinted by the material
    g.fillRect(0, 6, w, 9);
    g.fillRect(0, h - 14, w, 9);
    g.fillRect(0, 0, 14, h); // the post
    if (medallion) {
      for (let x = 14; x < w; x += 13) if (Math.abs(x + 2 - 135) > 34) g.fillRect(x + 6, 12, 4, h - 22);
      g.beginPath();
      g.arc(135, 64, 30, 0, Math.PI * 2);
      g.fill();
      g.globalCompositeOperation = "destination-out"; // the bird, cut out of the plate
      g.beginPath();
      g.moveTo(113, 70);
      g.quadraticCurveTo(128, 44, 150, 50);
      g.quadraticCurveTo(138, 58, 158, 66);
      g.quadraticCurveTo(140, 84, 113, 70);
      g.fill();
      g.globalCompositeOperation = "source-over";
      return;
    }
    g.fillRect(0, 34, w, 5);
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
 * stays in one plane down to the median of the 230 m main span east of it, and 30 red back stays in two planes down
 * to an anchorage at the deck's two edges on the west side (figures: the bridge's designers, as reported 2013–2026). `c` [x, z] the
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
  // the mast's foot (pictures): it stands on a steel ball bearing over a pedestal, in a well in the deck's median
  const dark = new THREE.MeshStandardMaterial({ color: 0x3a3f45, roughness: 0.5, metalness: 0.6 }),
    ped = new THREE.Mesh(new THREE.CylinderGeometry(4.6, 5.2, 1.4, 20), conc),
    ball = new THREE.Mesh(new THREE.SphereGeometry(2.6, 20, 12), dark),
    kerb = new THREE.Mesh(new THREE.TorusGeometry(6.2, 0.25, 6, 28), conc);
  ped.position.set(c[0], deckY + 0.7, c[1]);
  ball.position.set(c[0], deckY + 1.6, c[1]);
  kerb.rotation.x = Math.PI / 2;
  kerb.position.set(c[0], deckY + 0.25, c[1]);
  G.add(ped, ball, kerb);
  // the joints of its casting, a ring every 12 m up the shaft
  const rings = [];
  for (let h = 12; h < H - 6; h += 12) {
    const r = 3.6 + (1.7 - 3.6) * (h / H) + 0.08;
    for (let k = 0; k < 4; k++) rings.push([at(h, Math.cos((k * Math.PI) / 2) * r * 0.72, Math.sin((k * Math.PI) / 2) * r * 0.72), at(h, Math.cos(((k + 1) * Math.PI) / 2) * r * 0.72, Math.sin(((k + 1) * Math.PI) / 2) * r * 0.72)]);
  }
  G.add(rodsMesh(rings, 0.09, dark));
  const rods = [];
  // the main span: one plane along the median
  for (let k = 0; k < 33; k++) rods.push([at(H * (0.44 + (0.54 * k) / 32)), new THREE.Vector3(c[0] + east[0] * (22 + k * 6.2), deckY + 0.6, c[1] + east[1] * (22 + k * 6.2))]);
  G.add(rodsMesh(rods, 0.11, steel));
  // the back stays (photographs): painted red, in two planes, steep and close together, all down to one anchorage
  // at the deck's two edges some 150 to 195 m west of the mast
  const back = [],
    red = new THREE.MeshStandardMaterial({ color: 0xe0563a, roughness: 0.45, metalness: 0.3 });
  for (const s of [-1, 1])
    for (let k = 0; k < 15; k++) back.push([at(H * (0.46 + (0.5 * k) / 14)), new THREE.Vector3(c[0] - east[0] * (150 + k * 3.2) + side[0] * half * s, deckY + 0.6, c[1] - east[1] * (150 + k * 3.2) + side[1] * half * s)]);
  G.add(rodsMesh(back, 0.11, red));
  // where the stays land: a steel anchor box at each main stay's foot along the median, and the two concrete
  // anchorages the back stays run down to
  const boxM = new THREE.MeshStandardMaterial({ color: 0xe9e9e4, roughness: 0.5, metalness: 0.3 }),
    anchors = new THREE.InstancedMesh(new THREE.BoxGeometry(0.7, 0.9, 1.6).translate(0, 0.45, 0), boxM, rods.length),
    m4 = new THREE.Matrix4().makeRotationY(Math.atan2(east[0], east[1]));
  rods.forEach(([, foot], i) => anchors.setMatrixAt(i, m4.clone().setPosition(foot.x, deckY, foot.z)));
  anchors.frustumCulled = false;
  G.add(anchors);
  for (const s of [-1, 1]) {
    const blk = new THREE.Mesh(new THREE.BoxGeometry(3.2, 3.4, 52), conc);
    blk.position.set(c[0] - east[0] * 172 + side[0] * half * s, deckY + 0.6, c[1] - east[1] * 172 + side[1] * half * s);
    blk.rotation.y = Math.atan2(east[0], east[1]);
    blk.castShadow = true;
    G.add(blk);
  }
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
    posts = [],
    piles = [];
  let run = 0,
    entry = null;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i],
      b = pts[(i + 1) % pts.length],
      L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (L < 0.3) continue;
    const nx = ((b[1] - a[1]) / L) * sgn,
      nz = (-(b[0] - a[0]) / L) * sgn;
    if (!wet((a[0] + b[0]) / 2 + nx * 1.5, (a[1] + b[1]) / 2 + nz * 1.5)) {
      if (L > (entry?.L ?? 2)) entry = { L, x: (a[0] + b[0]) / 2, z: (a[1] + b[1]) / 2, ry: Math.atan2(-(b[1] - a[1]), b[0] - a[0]) };
      continue; // the way in from the bank
    }
    for (let d = 1; d < L; d += 5) piles.push([a[0] + ((b[0] - a[0]) * d) / L - nx * 0.5, a[1] + ((b[1] - a[1]) * d) / L - nz * 0.5]);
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
  if (hearts) {
    // the love locks couples hang on the rail: brass, red, pink, blue, thick along the middle rail
    const locks = canvasTex(256, 128, (g) => {
      g.clearRect(0, 0, 256, 128);
      let sd = 5;
      const rnd = () => (sd = (sd * 1664525 + 1013904223) >>> 0) / 4294967296;
      for (let k = 0; k < 90; k++) {
        const x = rnd() * 250,
          y = 40 + rnd() * 62;
        g.strokeStyle = "#c9ccd0";
        g.lineWidth = 1.6;
        g.beginPath();
        g.arc(x + 3.5, y, 3, Math.PI, 0);
        g.stroke();
        g.fillStyle = ["#d9a52b", "#d9a52b", "#c7302b", "#e86a9a", "#2f5fa8", "#d6d9dc"][Math.floor(rnd() * 6)];
        g.fillRect(x, y, 7, 6);
      }
    });
    locks.colorSpace = THREE.SRGBColorSpace;
    G.add(new THREE.Mesh(rg, new THREE.MeshStandardMaterial({ map: locks, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.4, metalness: 0.5, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 })));
  }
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
    // each post carries its hearts in one flat panel shaped like a heart, 2.6 m wide and 3 m high, tall over the
    // rail (photographs): rows of hearts, all facing the same way, the panel turned a little from post to post
    posts.forEach(([x, z], i) => {
      const ry = i * 0.9;
      for (let r = 0; r < 8; r++) {
        const v2 = r / 7, // 0 at the panel's foot, 1 at its top
          half = v2 < 0.72 ? 1.3 * (v2 / 0.72) ** 0.8 : 1.3 * (0.75 + 0.25 * Math.cos(((v2 - 0.72) / 0.28) * Math.PI * 0.5)),
          n = Math.max(1, Math.round(half / 0.36) * 2 - (r % 2));
        for (let k = 0; k < n; k++) {
          const u = n === 1 ? 0 : (k / (n - 1) - 0.5) * 2 * half;
          if (v2 > 0.86 && Math.abs(u) < 0.22) continue; // the notch between the two lobes
          list.push([x + Math.cos(ry) * u, y + 2.5 + v2 * 3, z - Math.sin(ry) * u, ry]);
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
  // the concrete piles it stands on, along its edges over the water
  {
    const pm = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.22, 0.22, 3.4, 8).translate(0, -1.9, 0), new THREE.MeshStandardMaterial({ color: 0x8d8a84, roughness: 0.9 }), Math.max(1, piles.length));
    piles.forEach(([x, z], i) => pm.setMatrixAt(i, m4.makeTranslation(x, y, z)));
    pm.count = piles.length;
    pm.frustumCulled = false;
    G.add(pm);
  }
  // the Love Bridge's way in: a gate of two posts under one big red heart
  if (hearts && entry) {
    const gate = new THREE.Group(),
      hs = new THREE.Shape(),
      redG = G.userData.glow[0][0];
    hs.moveTo(0, -0.42);
    hs.bezierCurveTo(-0.7, 0.05, -0.42, 0.55, 0, 0.22);
    hs.bezierCurveTo(0.42, 0.55, 0.7, 0.05, 0, -0.42);
    const hole = new THREE.Path();
    hole.moveTo(0, -0.26);
    hole.bezierCurveTo(-0.5, 0.06, -0.3, 0.42, 0, 0.14);
    hole.bezierCurveTo(0.3, 0.42, 0.5, 0.06, 0, -0.26);
    hs.holes.push(hole);
    const big = new THREE.Mesh(new THREE.ExtrudeGeometry(hs, { depth: 0.08, bevelEnabled: false }).translate(0, 0, -0.04), redG);
    big.scale.setScalar(4.4);
    big.position.y = 4.4;
    gate.add(big);
    for (const sx of [-1.7, 1.7]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, 3.2, 8).translate(0, 1.6, 0), dark);
      post.position.x = sx;
      gate.add(post);
    }
    gate.position.set(entry.x, y, entry.z);
    gate.rotation.y = entry.ry;
    G.add(gate);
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
 * From photographs (press pictures, 2022–2025): the shell is an open white lattice of square cells, one sees through
 * it; its rim rises in wide arches and comes down to the ground at the legs; by night it is lit violet.
 * ponytail: the rim's wave and the legs' flare are read off photographs, not taken from the plans.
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
    uv = [],
    idx = [],
    rim = (p) => 4.6 - 3.8 * Math.cos(4 * (Math.atan2(p[1] - c[1], p[0] - c[0]) - th0)), // an arch over each side, down to the ground at the four corners where the legs are
    high = (p, t) => top * (1 - t * t) + rim(p) * t * t;
  for (let r = 0; r <= R; r++) {
    const t = r / R;
    for (const p of edge) {
      pos.push(c[0] + (p[0] - c[0]) * t, y + high(p, t), c[1] + (p[1] - c[1]) * t);
      uv.push((c[0] + (p[0] - c[0]) * t) / 1.3, (c[1] + (p[1] - c[1]) * t) / 1.3);
    }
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
  geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx);
  geo.computeVertexNormals();
  const lattice = canvasTex(64, 64, (g) => {
    g.clearRect(0, 0, 64, 64);
    g.strokeStyle = "#ffffff";
    g.lineWidth = 11;
    for (const d of [-64, 0, 64]) {
      g.beginPath();
      g.moveTo(d, 0);
      g.lineTo(d + 64, 64);
      g.moveTo(d + 64, 0);
      g.lineTo(d, 64);
      g.stroke();
    }
  });
  lattice.colorSpace = THREE.SRGBColorSpace;
  const white = new THREE.MeshStandardMaterial({ map: lattice, alphaTest: 0.5, color: 0xf4f3ee, roughness: 0.45, metalness: 0.1, side: THREE.DoubleSide, emissive: 0x9a3cff, emissiveMap: lattice, emissiveIntensity: 0 });
  const shell = new THREE.Mesh(geo, white);
  shell.castShadow = shell.receiveShadow = true;
  const G = new THREE.Group();
  G.add(shell);
  // the four legs: each flares from its foot up into the shell, the same open lattice (one sees through them)
  const legTex = lattice.clone();
  legTex.repeat.set(9, 5);
  legTex.needsUpdate = true;
  const legM = white.clone();
  legM.map = legM.emissiveMap = legTex;
  legM.emissive = white.emissive;
  const ux = Math.cos(th0),
    uz = Math.sin(th0),
    legs = [];
  for (const a of [-12, 12])
    for (const b of [-10, 10]) {
      const x = c[0] + ux * a - uz * b,
        z = c[1] + uz * a + ux * b,
        h = top * (1 - (Math.hypot(a, b) / (far / 2)) ** 2 * 0.5); // about where the shell passes over it
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(3.4, 0.5, h, 14, 1, true).translate(0, h / 2, 0), legM);
      leg.position.set(x, y, z);
      leg.castShadow = true;
      G.add(leg);
      legs.push([x, z]);
    }
  G.userData = { at: c, top, legs, glow: [[white, 0.9], [legM, 0.9]] };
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
      // a standing figure, as a turned profile
      () => new THREE.LatheGeometry([[0.34, 0], [0.28, 0.5], [0.4, 1.1], [0.2, 1.5], [0.34, 1.85], [0.3, 2.3], [0.12, 2.45], [0.22, 2.7], [0, 2.9]].map(([r, y]) => new THREE.Vector2(r, y)), 14),
      // a wave: a ribbon bent over
      () => new THREE.TorusGeometry(1.1, 0.12, 8, 30, Math.PI * 1.4).scale(1, 1, 3.2).translate(0, 0.6, 0),
      // three stacked stones
      () => { const g = new THREE.SphereGeometry(0.62, 10, 8).scale(1.2, 0.7, 1).translate(0, 0.44, 0); return g; },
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
    panes = canvasTex(256, 64, (g) => {
      // a row of windows in white frames
      g.fillStyle = "#f2f1ec";
      g.fillRect(0, 0, 256, 64);
      for (let k = 0; k < 8; k++) {
        g.fillStyle = "#1c2f44";
        g.fillRect(k * 32 + 4, 10, 24, 44);
        g.fillStyle = "rgba(255,255,255,0.18)";
        g.fillRect(k * 32 + 4, 10, 24, 12);
      }
    }),
    glass = new THREE.MeshStandardMaterial({ map: panes, roughness: 0.25, metalness: 0.2, emissive: 0xffd9a0, emissiveMap: panes, emissiveIntensity: 0 }),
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
  panes.colorSpace = THREE.SRGBColorSpace;
  panes.repeat.set(2, 1);
  // rails round the fore deck, the top deck and the stern; a mast with the flag; benches up top; life rings
  const steel = new THREE.MeshStandardMaterial({ color: 0xdfe3e6, roughness: 0.3, metalness: 0.7 }),
    V = (x, y, z) => new THREE.Vector3(x, y, z),
    loop = (pts, y, h) => {
      const out = [];
      for (let i = 0; i < pts.length - 1; i++) {
        const [ax, az] = pts[i],
          [bx, bz] = pts[i + 1];
        out.push([V(ax, y + h, az), V(bx, y + h, bz)], [V(ax, y + h / 2, az), V(bx, y + h / 2, bz)], [V(ax, y, az), V(ax, y + h, az)]);
      }
      return out;
    };
  G.add(
    rodsMesh(
      [
        ...loop([[-2.5, 5], [-1.5, 9.4], [0, 11.6], [1.5, 9.4], [2.5, 5]], 1.25, 0.95),
        ...loop([[-2.25, -8.7], [-2.25, 1.7], [2.25, 1.7], [2.25, -8.7], [-2.25, -8.7]], 5.85, 0.0),
        ...loop([[-2.6, -10.8], [2.6, -10.8]], 1.25, 0.95),
        [V(0, 6.1, -1), V(0, 9.2, -1)],
        ...[-2.5, 2.5].flatMap((x) => [-8, -3, 2].map((z) => [V(x, 6.1, z), V(x, 3.6, z)])), // the canopy's posts
      ],
      0.035,
      steel,
    ),
  );
  const flag = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 0.8), new THREE.MeshStandardMaterial({ color: 0xda251d, side: THREE.DoubleSide, roughness: 0.8 }));
  flag.position.set(0, 8.7, -1.65);
  flag.rotation.y = Math.PI / 2;
  G.add(flag);
  for (const sd of [-1, 1]) {
    for (const z of [-7, -1]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.09, 6, 14), new THREE.MeshStandardMaterial({ color: 0xe2501c, roughness: 0.6 }));
      ring.position.set(sd * 2.56, 2.2, z);
      ring.rotation.y = Math.PI / 2;
      G.add(ring);
    }
    const bench = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.45, 8), hullM);
    bench.position.set(sd * 1.6, 3.9, -3.4);
    G.add(bench);
  }
  const head = new THREE.Mesh(new THREE.ConeGeometry(0.5, 1.8, 6).rotateX(Math.PI / 2.6), gold);
  head.position.set(0, 3.2, 10.8);
  G.add(head);
  G.userData.glow = [
    [glass, 1.4],
    [gold, 0.5],
  ];
  return G;
}

/** A small wooden fishing boat of the Hàn: a blue hull with red trim, a low cabin aft. Its bow to +z. */
export function buildSampan() {
  const G = new THREE.Group(),
    blue = new THREE.MeshStandardMaterial({ color: 0x2f6ea8, roughness: 0.8 }),
    red = new THREE.MeshStandardMaterial({ color: 0xb3261e, roughness: 0.8 }),
    wood = new THREE.MeshStandardMaterial({ color: 0x9a7a52, roughness: 0.9 });
  const plan = new THREE.Shape([[-0.9, -3.4], [0.9, -3.4], [1.05, 1.2], [0.5, 3.4], [0, 4.2], [-0.5, 3.4], [-1.05, 1.2]].map(([x, z]) => new THREE.Vector2(x, -z)));
  const hull = new THREE.Mesh(new THREE.ExtrudeGeometry(plan, { depth: 0.75, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(0, -0.3, 0), blue);
  const trim = new THREE.Mesh(new THREE.ExtrudeGeometry(plan, { depth: 0.1, bevelEnabled: false }).rotateX(-Math.PI / 2).scale(1.04, 1, 1.02).translate(0, 0.45, 0), red);
  const cabin = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.9, 2.2), wood);
  cabin.position.set(0, 1.0, -1.8);
  const roof = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.08, 2.6), red);
  roof.position.set(0, 1.5, -1.8);
  G.add(hull, trim, cabin, roof);
  return G;
}

/**
 * What a road bridge carries besides its slab (detail plan A1–A5): under it three box girders and a cross beam every
 * 6 m with a fascia along each edge; on it a brick footway and a two-rail parapet each side, lane lines, lamps.
 * `at(d)` gives [x, z, y] of the deck's middle d metres along it, `len` its length, `half` half its width,
 * `ground` the level under it. `deck: false` leaves the top alone (the Dragon Bridge dresses its own).
 */
export function buildDeckKit(at, len, half, ground, { deck = true, walk = 2.2, rail = 0xd9d4c8, lanes = [], lamps = true, led = null } = {}) {
  const G = new THREE.Group(),
    STEP = 6,
    n = Math.max(1, Math.floor(len / STEP)),
    m4 = new THREE.Matrix4(),
    q = new THREE.Quaternion(),
    e = new THREE.Euler(),
    v = new THREE.Vector3(),
    one = new THREE.Vector3(),
    box = (w, h, d, y = 0) => new THREE.BoxGeometry(w, h, d).translate(0, y, 0),
    mk = (geo, mat, count) => {
      const im = new THREE.InstancedMesh(geo, mat, Math.max(1, count));
      im.count = 0;
      im.frustumCulled = false;
      im.castShadow = im.receiveShadow = true;
      G.add(im);
      return im;
    },
    put = (im, x, y, z, sx = 1, sz = 1) => im.setMatrixAt(im.count++, m4.compose(v.set(x, y, z), q, one.set(sx, 1, sz)));
  const conc = new THREE.MeshStandardMaterial({ color: 0xaeaba2, roughness: 0.92 }),
    brick = new THREE.MeshStandardMaterial({ color: 0xa8584a, roughness: 0.9 }),
    railM = new THREE.MeshStandardMaterial({ color: rail, roughness: 0.45, metalness: 0.5 }),
    lineM = new THREE.MeshBasicMaterial({ color: 0xe9e7df }),
    poleM = new THREE.MeshStandardMaterial({ color: 0x6a6d72, roughness: 0.5, metalness: 0.6 });
  const girder = mk(box(1.7, 1.6, 1, -1.0), conc, n * 3),
    cross = mk(box(1, 1.0, 0.6, -0.8), conc, n),
    fascia = mk(box(0.35, 1.0, 1, -0.3), conc, n * 2),
    // a line of LEDs along each edge (`led`: its colour), dark by day; userData.glow lists it for the night
    ledM = led ? new THREE.MeshStandardMaterial({ color: 0x30343a, roughness: 0.5, emissive: led, emissiveIntensity: 0 }) : null,
    ledI = led ? mk(box(0.1, 0.4, 1, -0.3), ledM, n * 2) : null,
    // under it the water main that feeds the bridge's show and its hydrants, on brackets
    pipe = led ? mk(new THREE.CylinderGeometry(0.11, 0.11, 1, 8).rotateX(Math.PI / 2).translate(0, -0.72, 0), poleM, n * 2) : null,
    walkI = deck ? mk(box(walk, 0.16, 1, 0.08), brick, n * 2) : null,
    bar = deck ? mk(box(0.07, 0.07, 1), railM, n * 4) : null,
    post = deck ? mk(box(0.08, 1.15, 0.08, 0.58), railM, n * 4) : null,
    dash = deck ? mk(box(0.16, 0.02, 1, 0.075), lineM, n * Math.max(1, lanes.length)) : null,
    pole = deck && lamps ? mk(new THREE.CylinderGeometry(0.07, 0.12, 9, 8).translate(0, 4.5, 0), poleM, n) : null,
    arm = pole ? mk(new THREE.BoxGeometry(2.4, 0.09, 0.12).translate(-1.2, 8.95, 0), poleM, n) : null,
    lens = pole ? mk(new THREE.BoxGeometry(0.7, 0.06, 0.3).translate(-2.2, 8.88, 0), new THREE.MeshBasicMaterial({ color: 0xfff1d6 }), n) : null;
  for (let i = 0; i < n; i++) {
    const a = at(i * STEP),
      b = at(Math.min(len, (i + 1) * STEP)),
      L2 = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]) + 0.02,
      mx = (a[0] + b[0]) / 2,
      mz = (a[1] + b[1]) / 2,
      my = (a[2] + b[2]) / 2,
      yaw = Math.atan2(b[0] - a[0], b[1] - a[1]),
      ox = Math.cos(yaw),
      oz = -Math.sin(yaw);
    q.setFromEuler(e.set(-Math.atan2(b[2] - a[2], Math.hypot(b[0] - a[0], b[1] - a[1])), yaw, 0, "YXZ"));
    if (my - ground > 2.6) {
      for (const k of [-0.62, 0, 0.62]) put(girder, mx + ox * half * k, my, mz + oz * half * k, 1, L2);
      put(cross, mx, my, mz, half * 2 - 0.4, 1);
    }
    for (const side of [-1, 1]) {
      put(fascia, mx + ox * side * (half + 0.1), my, mz + oz * side * (half + 0.1), 1, L2);
      if (ledI) put(ledI, mx + ox * side * (half + 0.32), my, mz + oz * side * (half + 0.32), 1, L2);
      if (pipe) put(pipe, mx + ox * side * (half + 0.42), my, mz + oz * side * (half + 0.42), 1, L2);
      if (!deck) continue;
      put(walkI, mx + ox * side * (half - walk / 2), my, mz + oz * side * (half - walk / 2), 1, L2);
      for (const h of [1.15, 0.62]) put(bar, mx + ox * side * (half - 0.12), my + h, mz + oz * side * (half - 0.12), 1, L2);
      put(post, a[0] + ox * side * (half - 0.12), a[2], a[1] + oz * side * (half - 0.12));
      put(post, mx + ox * side * (half - 0.12), my, mz + oz * side * (half - 0.12));
    }
    if (deck) for (const off of lanes) put(dash, mx + ox * off, my, mz + oz * off, 1, 3);
    if (pole && i % 5 === 2) {
      const side = (i / 5) % 2 < 1 ? 1 : -1;
      m4.makeRotationY(yaw + (side > 0 ? 0 : Math.PI)).setPosition(mx + ox * side * (half - 0.4), my, mz + oz * side * (half - 0.4));
      for (const im of [pole, arm, lens]) im.setMatrixAt(im.count++, m4);
    }
  }
  if (ledI) ledI.castShadow = false;
  G.userData.glow = ledM ? [[ledM, 5]] : [];
  G.userData.photo = { plaster: [conc], brick: [brick] }; // city.js gives these the scenery's photographs once they are read
  return G;
}
