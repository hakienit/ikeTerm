import * as THREE from "three";

/**
 * Da Nang's landmarks, built by hand where OpenStreetMap only has a line (master plan H5 step 4): the Dragon Bridge's
 * steel dragon and the Hàn River Bridge's pylon and stay cables. Pure builders: city.js gives each the line it stands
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

/** The dragon's height over the deck at u (0 the tail's tip in the west, 1 the neck's top in the east). */
function dragonRise(u) {
  const arch = (v, peak) => -2.5 + (peak + 2.5) * Math.pow(Math.sin(Math.PI * v), 0.85);
  if (u < 0.1) return -2.5 + 11 * Math.pow(1 - u / 0.1, 2); // the tail curls up to its fin
  if (u < 0.33) return arch((u - 0.1) / 0.23, 15);
  if (u < 0.66) return arch((u - 0.33) / 0.33, 25); // the main span's arch
  if (u < 0.87) return arch((u - 0.66) / 0.21, 15);
  const v = (u - 0.87) / 0.13;
  return -2.5 + 17 * v * v * (3 - 2 * v); // the neck rises to the head
}
const dragonGirth = (u) => (u < 0.1 ? 0.35 + 1.25 * (u / 0.1) : u > 0.9 ? 1.6 - 0.25 * ((u - 0.9) / 0.1) : 1.6);

/**
 * The dragon over the Dragon Bridge's median. `at(t)` gives [x, z, deck height] at t (0 west, 1 east) along the bridge;
 * `y0` is the ground's level. Returns the group.
 */
export function buildDragon(at, y0, steel) {
  const G = new THREE.Group(),
    N = 520,
    SEG = 14;
  // the spine and its frames (the body lies in the vertical plane of the bridge: `side` is level)
  const P = [],
    T = [],
    S = [],
    U = [];
  for (let k = 0; k <= N; k++) {
    const u = k / N,
      [x, z, y] = at(0.05 + u * 0.9);
    P.push(new THREE.Vector3(x, y0 + y + 1.6 + dragonRise(u), z));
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
  // the body: a tube of the girth at each ring, its scales about 2 m long
  const pos = [],
    nor = [],
    uv = [],
    idx = [];
  for (let k = 0; k <= N; k++) {
    const r = dragonGirth(k / N);
    for (let j = 0; j <= SEG; j++) {
      const a = (j / SEG) * Math.PI * 2,
        n = S[k]
          .clone()
          .multiplyScalar(Math.cos(a))
          .addScaledVector(U[k], Math.sin(a));
      pos.push(P[k].x + n.x * r, P[k].y + n.y * r, P[k].z + n.z * r);
      nor.push(n.x, n.y, n.z);
      uv.push(L[k] / 8, (j / SEG) * 2);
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
  body.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
  body.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  body.setIndex(idx);
  G.add(new THREE.Mesh(body, steel));
  // along the spine at d metres: the ring index
  const ringAt = (d) => {
    let k = 0;
    while (k < N && L[k] < d) k++;
    return k;
  };
  const basis = new THREE.Matrix4(),
    m4 = new THREE.Matrix4();
  const frame = (k, lift) => basis.makeBasis(S[k], U[k], T[k]).setPosition(P[k].x + U[k].x * lift, P[k].y + U[k].y * lift, P[k].z + U[k].z * lift);
  // the dorsal fin: a blade every 2.6 m
  const fins = [];
  for (let d = 4; d < len - 2; d += 2.6) fins.push(ringAt(d));
  const fin = new THREE.InstancedMesh(new THREE.ConeGeometry(1, 1, 4).scale(0.16, 1, 1).translate(0, 0.5, 0), steel, fins.length);
  fins.forEach((k, i) => {
    const r = dragonGirth(k / N);
    fin.setMatrixAt(i, m4.copy(frame(k, r * 0.9)).multiply(new THREE.Matrix4().makeScale(1, r * 1.25, r * 0.95)));
  });
  G.add(fin);
  // the hangers: pairs of steel rods from the arches down to the deck
  const rods = [];
  for (let d = 0; d < len; d += 7) {
    const k = ringAt(d),
      u = k / N,
      [, , dy] = at(0.05 + u * 0.9),
      top = P[k].y - dragonGirth(u) * 0.8,
      foot = y0 + dy + 0.2;
    if (u < 0.1 || u > 0.87 || top - foot < 3) continue;
    for (const s of [-1, 1]) rods.push([P[k].x + S[k].x * s * 1.1, foot, P[k].z + S[k].z * s * 1.1, top - foot]);
  }
  const rod = new THREE.InstancedMesh(
    new THREE.CylinderGeometry(0.09, 0.09, 1, 6).translate(0, 0.5, 0),
    new THREE.MeshStandardMaterial({ color: 0xc9a227, roughness: 0.4, metalness: 0.8 }),
    rods.length,
  );
  rods.forEach(([x, y, z, h], i) => rod.setMatrixAt(i, m4.makeScale(1, h, 1).setPosition(x, y, z)));
  G.add(rod);
  // the tail's fin: five blades fanned in the body's plane
  const tail = new THREE.Group();
  tail.applyMatrix4(frame(0, 0));
  for (let b = -2; b <= 2; b++) {
    const blade = new THREE.Mesh(new THREE.ConeGeometry(0.75, 6 - Math.abs(b) * 0.8, 4).scale(0.22, 1, 1), steel);
    blade.rotation.x = -Math.PI / 2 + b * 0.42; // pointing back (-z), fanned up and down
    blade.position.set(0, Math.sin(b * 0.42) * 2.4, -Math.cos(b * 0.42) * 2.4);
    tail.add(blade);
  }
  G.add(tail);
  const head = dragonHead();
  head.applyMatrix4(frame(N, 0));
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
        pp.set([(Math.random() - 0.5) * 0.8, -0.3 + (Math.random() - 0.5) * 0.6, 6.4], i * 3);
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
  fin.frustumCulled = rod.frustumCulled = false; // their instances lie along the whole bridge
  return G;

  /** The head, +z forward: a long snout over an open jaw, horns swept back, whiskers, a mane, lit eyes. */
  function dragonHead() {
    const H = new THREE.Group(),
      add = (geo, mat, x, y, z, rx = 0, ry = 0, rz = 0) => {
        const m = new THREE.Mesh(geo, mat);
        m.position.set(x, y, z);
        m.rotation.set(rx, ry, rz);
        H.add(m);
        return m;
      };
    const white = new THREE.MeshStandardMaterial({ color: 0xf2efe6, roughness: 0.4 }),
      red = new THREE.MeshStandardMaterial({ color: 0xb3211b, roughness: 0.5 }),
      eye = new THREE.MeshBasicMaterial({ color: 0xfff3a8 });
    add(new THREE.SphereGeometry(2.3, 18, 14).scale(1, 0.95, 1.25), steel, 0, 0.6, 0.6); // the skull
    add(new THREE.CylinderGeometry(0.95, 1.75, 5.2, 10).rotateX(Math.PI / 2), steel, 0, 0.75, 4.2, -0.08); // the snout
    add(new THREE.SphereGeometry(1.05, 12, 10).scale(1.15, 0.8, 1), steel, 0, 1.0, 6.7); // the nose
    add(new THREE.CylinderGeometry(0.6, 1.4, 4.6, 10).rotateX(Math.PI / 2), steel, 0, -1.5, 3.3, 0.42); // the lower jaw, open
    add(new THREE.BoxGeometry(1.5, 0.25, 3.6), red, 0, -0.75, 3.2, 0.3); // the tongue
    for (const s of [-1, 1]) {
      add(new THREE.SphereGeometry(0.42, 10, 8), eye, s * 1.55, 1.55, 2.3);
      add(new THREE.SphereGeometry(0.75, 10, 8).scale(1, 0.6, 1.2), steel, s * 1.5, 2.0, 2.2); // the brow
      // a horn swept back and up, a whisker curling forward
      const horn = new THREE.QuadraticBezierCurve3(new THREE.Vector3(s * 1.2, 2.2, 0.4), new THREE.Vector3(s * 1.9, 5.2, -1.2), new THREE.Vector3(s * 1.5, 7.2, -4.2));
      H.add(new THREE.Mesh(new THREE.TubeGeometry(horn, 14, 0.3, 8), steel));
      const prong = new THREE.QuadraticBezierCurve3(new THREE.Vector3(s * 1.7, 4.6, -0.8), new THREE.Vector3(s * 2.6, 5.4, -1.4), new THREE.Vector3(s * 3.0, 6.6, -2.6));
      H.add(new THREE.Mesh(new THREE.TubeGeometry(prong, 8, 0.2, 6), steel));
      const whisker = new THREE.CubicBezierCurve3(new THREE.Vector3(s * 1.0, 0.6, 6.2), new THREE.Vector3(s * 2.6, 0.2, 8.4), new THREE.Vector3(s * 3.4, 2.6, 9.4), new THREE.Vector3(s * 2.6, 4.2, 8.2));
      H.add(new THREE.Mesh(new THREE.TubeGeometry(whisker, 18, 0.13, 6), steel));
      // teeth along both jaws
      for (let k = 0; k < 6; k++) {
        add(new THREE.ConeGeometry(0.16, 0.6, 5), white, s * (1.25 - k * 0.09), -0.05, 2.4 + k * 0.72, Math.PI);
        add(new THREE.ConeGeometry(0.14, 0.5, 5), white, s * (1.0 - k * 0.08), -1.15 - k * 0.26, 2.2 + k * 0.6, 0.42);
      }
    }
    // the mane: blades fanned round the back of the head
    for (let k = 0; k < 9; k++) {
      const a = -1.3 + (k / 8) * 2.6;
      add(new THREE.ConeGeometry(0.7, 4.2, 4).scale(1, 1, 0.25), steel, Math.sin(a) * 2.2, 0.8 + Math.cos(a) * 1.9, -1.9, -1.15, 0, -a);
    }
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
  const rod = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.07, 0.07, 1, 5).translate(0, 0.5, 0), steel, rods.length),
    m4 = new THREE.Matrix4(),
    q = new THREE.Quaternion(),
    up = new THREE.Vector3(0, 1, 0),
    v = new THREE.Vector3();
  rods.forEach(([a, b], i) => {
    v.subVectors(b, a);
    const L = v.length();
    q.setFromUnitVectors(up, v.normalize());
    rod.setMatrixAt(i, m4.compose(a, q, new THREE.Vector3(1, L, 1)));
  });
  rod.frustumCulled = false;
  G.add(rod);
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

/**
 * The Love Bridge (Cầu Tình Yêu): a pier out into the Hàn river with a platform at its end, iron rails, and posts
 * branching into red hearts that light up by night. From `a` [x, z] on the bank along `dir` for `len` metres, its
 * deck at `y`. The group's userData.glow lists the materials city.js lights by night.
 */
export function buildLovePier(a, dir, len, y) {
  const G = new THREE.Group(),
    W = 5,
    PL = 11; // the end platform's side
  G.position.set(a[0], y, a[1]);
  G.rotation.y = Math.atan2(-dir[1], dir[0]); // local +x runs out over the water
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
  const wood = (rx, rz) => {
    const t = planks.clone();
    t.repeat.set(rx / 2, rz / 2);
    t.needsUpdate = true;
    return new THREE.MeshStandardMaterial({ map: t, roughness: 0.8 });
  };
  const box = (w, h, d, x, yy, z, mat) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, yy, z);
    G.add(m);
    return m;
  };
  box(len, 0.3, W, len / 2, -0.15, 0, wood(len, W));
  box(PL, 0.3, PL, len + PL / 2, -0.15, 0, wood(PL, PL));
  const conc = new THREE.MeshStandardMaterial({ color: 0x8d8a84, roughness: 0.9 });
  for (let x = 4; x < len + PL; x += 8) for (const z of [-W / 2 + 0.4, W / 2 - 0.4]) box(0.5, 3, 0.5, x, -1.8, z, conc);
  // the rails: both sides of the walk, three sides of the platform
  const rt = railTex(),
    iron = (L) => {
      const t = rt.clone();
      t.repeat.set(L / 2.4, 1);
      t.needsUpdate = true;
      return new THREE.MeshStandardMaterial({ map: t, color: 0x1d1d20, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.5, metalness: 0.6 });
    },
    rail = (L, x, z, ry) => {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(L, 1.1), iron(L));
      m.position.set(x, 0.55, z);
      m.rotation.y = ry;
      G.add(m);
    };
  for (const s of [-1, 1]) {
    rail(len, len / 2, (s * W) / 2, 0);
    rail(PL, len + PL / 2, (s * PL) / 2, 0);
    rail((PL - W) / 2, len, s * (W / 2 + (PL - W) / 4), Math.PI / 2);
  }
  rail(PL, len + PL, 0, Math.PI / 2);
  // the heart posts: a pole whose branches carry red hearts, along both rails and round the platform
  const heart = new THREE.Shape();
  heart.moveTo(0, -0.42);
  heart.bezierCurveTo(-0.7, 0.05, -0.42, 0.55, 0, 0.22);
  heart.bezierCurveTo(0.42, 0.55, 0.7, 0.05, 0, -0.42);
  const red = new THREE.MeshStandardMaterial({ color: 0xd3161c, roughness: 0.35, emissive: 0xff1a22, emissiveIntensity: 0 }),
    dark = new THREE.MeshStandardMaterial({ color: 0x1a1a1c, roughness: 0.5, metalness: 0.5 }),
    posts = [];
  for (let x = 6; x < len; x += 10) posts.push([x, -W / 2 + 0.25], [x, W / 2 - 0.25]);
  for (const s of [-1, 1]) posts.push([len + PL - 0.4, s * (PL / 2 - 0.4)], [len + 0.4, s * (PL / 2 - 0.4)]);
  const hearts = [],
    m4 = new THREE.Matrix4(),
    q = new THREE.Quaternion(),
    e = new THREE.Euler();
  const pole = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.07, 0.1, 5.6, 6).translate(0, 2.8, 0), dark, posts.length);
  posts.forEach(([x, z], i) => {
    pole.setMatrixAt(i, m4.makeTranslation(x, 0, z));
    // five tiers of branches, wide in the middle: a round crown of hearts
    for (let tier = 0; tier < 5; tier++) {
      const yy = 2.6 + tier * 0.72,
        r = [0.75, 1.15, 1.3, 1.0, 0.5][tier],
        n = [5, 7, 8, 6, 3][tier];
      for (let k = 0; k < n; k++) {
        const ang = (k / n) * Math.PI * 2 + tier * 0.6 + i;
        hearts.push([x + Math.cos(ang) * r, yy, z + Math.sin(ang) * r, -ang + Math.PI / 2]);
      }
    }
  });
  const hm = new THREE.InstancedMesh(new THREE.ExtrudeGeometry(heart, { depth: 0.12, bevelEnabled: false }).translate(0, 0, -0.06), red, hearts.length);
  hearts.forEach(([x, yy, z, ry], i) => hm.setMatrixAt(i, m4.compose(new THREE.Vector3(x, yy, z), q.setFromEuler(e.set(0, ry, 0)), new THREE.Vector3(0.62, 0.62, 0.62))));
  pole.frustumCulled = hm.frustumCulled = false;
  G.add(pole, hm);
  G.userData.glow = [[red, 1.6]];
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
