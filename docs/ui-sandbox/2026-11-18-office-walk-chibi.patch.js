// Walk view for today's Office, as blocks the build script inserts into a copy of src/office/scene.js.
// Each block: `//@ <before|after|replace> <text of one line of scene.js>`; the text must match exactly once.
// Spec: docs/office-view-spec.md, section 10 steps 2 and 3: walk, camera, collision, PM room, talk with E, minimap,
// free fly, checkpoints, teleport, agents that go round the player; and step 4 (section 7): static meshes merged
// (officeBatch), no animation while the window is not focused (hasFocus() in animating()), quality that steps down by itself.

//@ after const controls = new OrbitControls(camera, canvas);
  /** Walk view state. `cam` is the third-person camera; the overview keeps its own orthographic camera. */
  const WK = { on: false, cam: null, pmRoom: null, dirty: true, live: () => false, q: { level: 0 } };

//@ replace [0, 1.8, 3.0, 0.05],
[-0.95, 1.8, 1.1, 0.05],
      [1.05, 1.8, 0.9, 0.05], // walk view: the gap between the two panes is the door of the PM room

//@ replace const ml = label(tr("Phòng họp"),
const ml = label("Phòng PM",

//@ after mr.add(ml);
    WK.pmRoom = mr;

//@ after if (sized && refit) fit();
    WK.dirty = true; // the floor plan is read again from the new world
    if (!location.hash.includes("nobatch")) officeBatch();

//@ replace active && !document.hidden && (fly ||
active && !document.hidden && document.hasFocus() && (WK.live() || fly ||

//@ after function loop(now) {
    const wkT0 = performance.now();

//@ before if (animating() && !rafId) rafId = requestAnimationFrame(loop);
    if (WK.on) walkQuality(now, performance.now() - wkT0);

//@ replace if (anim && now - last < 33) {
if (anim && now - last < (WK.live() && WK.q.level < 2 ? 0 : 33)) { // walking draws every frame; everything else stays at 30

//@ before if (needs || anim) {
    if (WK.on) stepWalk(dt, now);

//@ replace renderer.render(scene, camera);
renderer.render(scene, WK.on ? WK.cam : camera);

//@ replace if (moved || needs) labelR.render(scene, camera);
if (moved || needs) labelR.render(scene, WK.on ? WK.cam : camera);

//@ replace labelsEl.dataset.zoom = camera.zoom < 0.9
labelsEl.dataset.zoom = WK.on ? "near" : camera.zoom < 0.9

//@ replace v3.project(camera);
v3.project(WK.on ? WK.cam : camera);

//@ replace ray.setFromCamera(ptr, camera);
ray.setFromCamera(ptr, WK.on ? WK.cam : camera);

//@ after renderer.setSize(r.width, r.height, false);
    if (WK.cam) {
      WK.cam.aspect = asp;
      WK.cam.updateProjectionMatrix();
    }

//@ before ch.position.y = it.vehicle ? (it.vehicle.userData.lift ?? 0.09) : tp.pts.length
      if (WK.on) walkYield(it, ch);

//@ before // ---------- picking + detail card ----------
  // ---------- draw calls: merge what never changes (sandbox patch, spec section 7) ----------
  // The world is built from about 2,300 small meshes, each with its own material object, so each is one draw call.
  // After a build, everything that never changes is merged: meshes whose materials differ only in colour become one
  // mesh, with the colour moved into the vertices. A wall, a fence post and a desk leg end up in the same draw call.
  // The originals stay in the graph (the floor plan, picking and disposal still read them) but move to a layer the
  // cameras do not draw. Characters are merged per moving part (body, head, each arm), so they still bob, nod and type.
  // The work is cut into slices of a few milliseconds, so a build never adds one long block to the main thread.
  const matKey = (m) =>
    [m.type, m.map?.uuid, m.gradientMap?.uuid, m.side, m.transparent && m.opacity, m.depthWrite, m.depthTest, m.blending, m.alphaTest, m.emissive?.getHex(), m.toneMapped, m.fog, m.flatShading].join("|");
  const batchM4 = new THREE.Matrix4(),
    batchM4b = new THREE.Matrix4(),
    batchN3 = new THREE.Matrix3(),
    batchBox = new THREE.Box3();
  /**
   * Merges `list` (meshes whose materials differ only in colour) into one mesh in the space of `parent`.
   * It writes straight into the final arrays: no clone per mesh, so a build leaves no pile of garbage to collect later.
   */
  function batchInto(parent, list) {
    if (list.length < 2) return 0;
    let nv = 0,
      ni = 0,
      noNormal = false;
    for (const o of list) {
      const g = o.geometry;
      nv += g.attributes.position.count;
      ni += g.index ? g.index.count : g.attributes.position.count;
    }
    const pos = new Float32Array(nv * 3),
      nor = new Float32Array(nv * 3),
      uv = new Float32Array(nv * 2),
      col = new Float32Array(nv * 3),
      idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
    const inv = batchM4.copy(parent.matrixWorld).invert(),
      m = batchM4b,
      e = m.elements,
      f = batchN3.elements;
    let v0 = 0,
      i0 = 0;
    for (const o of list) {
      const g = o.geometry,
        P = g.attributes.position,
        N = g.attributes.normal,
        U = g.attributes.uv,
        I = g.index,
        n = P.count,
        c = o.material.color;
      m.multiplyMatrices(inv, o.matrixWorld);
      batchN3.getNormalMatrix(m);
      if (!N) noNormal = true;
      for (let i = 0; i < n; i++) {
        const k = (v0 + i) * 3,
          x = P.getX(i),
          y = P.getY(i),
          z = P.getZ(i);
        pos[k] = e[0] * x + e[4] * y + e[8] * z + e[12];
        pos[k + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
        pos[k + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
        if (N) {
          const a = N.getX(i),
            b = N.getY(i),
            d = N.getZ(i),
            nx = f[0] * a + f[3] * b + f[6] * d,
            ny = f[1] * a + f[4] * b + f[7] * d,
            nz = f[2] * a + f[5] * b + f[8] * d,
            l = Math.hypot(nx, ny, nz) || 1;
          nor[k] = nx / l;
          nor[k + 1] = ny / l;
          nor[k + 2] = nz / l;
        }
        if (U) {
          uv[(v0 + i) * 2] = U.getX(i);
          uv[(v0 + i) * 2 + 1] = U.getY(i);
        }
        col[k] = c ? c.r : 1;
        col[k + 1] = c ? c.g : 1;
        col[k + 2] = c ? c.b : 1;
      }
      const count = I ? I.count : n,
        flip = m.determinant() < 0; // a mirrored part: its triangles are written the other way round
      for (let t = 0; t < count; t += 3) {
        const a = I ? I.getX(t) : t,
          b = I ? I.getX(t + 1) : t + 1,
          d = I ? I.getX(t + 2) : t + 2;
        idx[i0 + t] = v0 + a;
        idx[i0 + t + 1] = v0 + (flip ? d : b);
        idx[i0 + t + 2] = v0 + (flip ? b : d);
      }
      v0 += n;
      i0 += count;
    }
    const merged = new THREE.BufferGeometry();
    merged.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    merged.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
    merged.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    merged.setAttribute("color", new THREE.BufferAttribute(col, 3));
    merged.setIndex(new THREE.BufferAttribute(idx, 1));
    if (noNormal) merged.computeVertexNormals();
    const mat = list[0].material.clone();
    mat.color?.set(0xffffff);
    mat.vertexColors = true;
    const mesh = new THREE.Mesh(merged, mat);
    mesh.userData.batch = true;
    parent.add(mesh);
    for (const o of list) o.layers.set(1);
    return list.length - 1;
  }
  /** Opaque meshes always; see-through ones only when they lie flat on the floor (zone tints and lines), where draw order cannot show. */
  const batchable = (o) => {
    if (!o.isMesh || o.userData.batch || o.layers.mask !== 1 || Array.isArray(o.material) || !o.geometry.attributes.position) return false;
    if (!o.material.transparent) return true;
    batchBox.setFromObject(o);
    return batchBox.max.y - batchBox.min.y < 0.12;
  };
  /** A character's groups to merge: per joint (the groups the scene rotates) and per kind of material. */
  function batchChibiGroups(rig, out) {
    const joints = new Set([rig.g, rig.body, rig.head, ...rig.arms]),
      groups = new Map();
    (function walk(o, joint) {
      if (!o.visible) return;
      if (joints.has(o)) joint = o;
      // a face is a painted texture that blink() swaps: it stays its own mesh
      if (batchable(o) && !o.material.map) {
        const k = joint.uuid + matKey(o.material);
        (groups.get(k) ?? groups.set(k, { parent: joint, list: [] }).get(k)).list.push(o);
      }
      for (const c of o.children) walk(c, joint);
    })(rig.g, rig.g);
    out.push(...groups.values());
  }
  let batchRun = 0;
  function officeBatch() {
    const run = ++batchRun,
      t0 = performance.now(),
      queue = [];
    world.updateMatrixWorld(true);
    const skip = new Set(pickable);
    for (const it of [...agents3d, ...extras()]) {
      for (const o of [it.hud, it.ch?.g, it.glow, it.rune, it.lamp, it.aura]) if (o) skip.add(o);
      if (it.ch?.g) batchChibiGroups(it.ch, queue);
    }
    for (const f of flames) skip.add(f);
    for (const sp of spots.values()) if (sp.catObj) skip.add(sp.catObj);
    const groups = new Map();
    (function walk(o) {
      if (skip.has(o) || !o.visible) return;
      if (batchable(o)) {
        const k = matKey(o.material);
        (groups.get(k) ?? groups.set(k, { parent: world, list: [] }).get(k)).list.push(o);
      }
      for (const c of o.children) walk(c);
    })(world);
    queue.push(...groups.values());
    WK.batch = { saved: 0, ms: performance.now() - t0, longest: performance.now() - t0, slices: 1, done: false };
    // big groups are cut so that no single merge takes long
    const jobs = [];
    for (const g of queue) for (let i = 0; i < g.list.length; i += 250) jobs.push({ parent: g.parent, list: g.list.slice(i, i + 250) });
    const step = () => {
      if (run !== batchRun) return; // the world was rebuilt meanwhile: this queue is stale
      const t = performance.now();
      while (jobs.length && performance.now() - t < 6) {
        const j = jobs.pop();
        WK.batch.saved += batchInto(j.parent, j.list);
      }
      const d = performance.now() - t;
      WK.batch.ms += d;
      WK.batch.longest = Math.max(WK.batch.longest, d);
      invalidate();
      if (jobs.length) {
        WK.batch.slices++;
        later(step, 0);
      } else WK.batch.done = true;
    };
    later(step, 0);
  }

  // ---------- walk view (sandbox patch) ----------
  const WALK_V = 3.2,
    RUN_V = 7.5,
    PR = 0.38, // player radius
    REACH = 2.6;
  Object.assign(WK, {
    pos: new THREE.Vector3(),
    vel: new THREE.Vector3(),
    yaw: 0, // where the body faces
    camYaw: Math.PI, // where the camera looks: 0 is -z
    pitch: 0.3,
    dist: 6.2,
    cur: 6.2,
    speed: 0,
    phase: 0,
    keys: {},
    until: 0, // keep drawing every frame until this time (mouse look, coasting to a stop)
    solids: [],
    bounds: null,
    near: null,
    placed: false,
    fly: false, // free fly: the camera leaves the body and passes through everything
    flyPos: new THREE.Vector3(),
    pinned: 0, // seconds a movement key has been held without moving
    next: -1,
  });
  const walkMoving = () =>
    WK.keys.w || WK.keys.a || WK.keys.s || WK.keys.d || WK.keys.arrowup || WK.keys.arrowdown || WK.keys.arrowleft || WK.keys.arrowright || (WK.fly && (WK.keys[" "] || WK.keys.c));
  WK.live = () => WK.on && (walkMoving() || performance.now() < WK.until);
  const walkWake = (ms = 400) => {
    WK.until = performance.now() + ms;
    invalidate();
  };

  // Quality steps down by itself (spec 7.3). Level 1 draws at device pixel ratio 1; level 2 also draws walk view at 30
  // frames per second. Down after one second of long frames; up again after `wait` of short work, and the wait doubles
  // each time a step up is undone at once, so a slow machine settles instead of flickering between levels.
  Object.assign(WK.q, { ema: 16, work: 2, slow: 0, calm: 0, last: 0, wait: 20000, upAt: -1e9 });
  function walkSetQuality(level) {
    const q = WK.q;
    if (level < q.level) q.upAt = performance.now();
    else if (performance.now() - q.upAt < 10000) q.wait = Math.min(q.wait * 2, 300000); // the step up did not hold
    q.level = level;
    q.slow = q.calm = 0;
    q.ema = 16;
    q.work = Math.min(q.work, 6);
    renderer.setPixelRatio(level >= 1 ? 1 : Math.min(devicePixelRatio, 2));
    resize();
    walkUi.dataset.q = level || "";
  }
  /** Once per drawn frame in walk view: `work` is the time this frame's script took. */
  function walkQuality(now, work) {
    const q = WK.q,
      gap = now - q.last;
    q.last = now;
    if (!WK.live() || gap > 250) return; // not drawing continuously, or the tab was away
    q.ema += (gap - q.ema) * 0.1;
    q.work += (work - q.work) * 0.1; // averaged: one long frame (a collection, a label layout) is not a slow machine
    // long frames while uncapped, or script that alone eats most of a frame
    q.slow = (q.level < 2 && q.ema > 24) || q.work > 14 ? q.slow + gap : 0;
    q.calm = q.work < 6 && (q.level === 2 || q.ema < 19) ? q.calm + gap : 0;
    if (q.slow > 1000 && q.level < 2) walkSetQuality(q.level + 1);
    else if (q.calm > q.wait && q.level > 0) walkSetQuality(q.level - 1);
  }

  // The player: one fixed chibi, never an agent's look. ponytail: reuses the scene's chibi style; a reserved skin comes with the skin work.
  const walkHolder = new THREE.Group();
  let walkRig = null;
  function walkPlayer() {
    if (walkRig) return;
    walkRig = CH.makeChibi(+ctype.value || 0, "school", 0.58);
    walkRig.g.scale.setScalar(1.15);
    walkRig.rest = walkRig.arms.map((a) => a.rotation.x);
    const shadow = M(G.disc, glow(0x000000, { transparent: true, opacity: 0.28, depthWrite: false }), [0, 0.02, 0], [0.55, 0.55, 1], [-Math.PI / 2, 0, 0]);
    const tag = label("Bạn · PM", { kind: "staff", size: 0.3, color: "#14110f", plate: "#ffd9a8", edge: "#ffd9a8" });
    tag.position.set(0, 2.25, 0);
    walkHolder.add(walkRig.g, shadow, tag);
    walkHolder.updateMatrixWorld(true);
    if (!location.hash.includes("nobatch")) {
      const groups = [];
      batchChibiGroups(walkRig, groups);
      for (const g of groups) batchInto(g.parent, g.list);
    }
  }

  /** Floor plan from the world itself: every mesh that stands on the floor is a rectangle; high ones also stop the camera. */
  function walkSolids() {
    WK.dirty = false;
    world.updateMatrixWorld(true);
    const skip = new Set();
    for (const it of [...agents3d, ...extras()]) skip.add(it.hud).add(it.ch?.g); // characters move: they are circles, read each frame
    const out = [],
      b = new THREE.Box3();
    (function walk(o) {
      if (skip.has(o) || !o.visible) return;
      if (o.isMesh) {
        b.setFromObject(o);
        const h = b.max.y - b.min.y,
          w = b.max.x - b.min.x,
          d = b.max.z - b.min.z,
          m = o.material;
        const faint = m && m.transparent && m.opacity < 0.3 && h < 1.5; // light cones and glows; glass walls are high and stay solid
        const floor = w > 6 && d > 3 && h < 0.6;
        if (!o.userData.batch && h >= 0.25 && b.min.y < 1.3 && b.max.y > 0.12 && !faint && !floor) out.push({ x0: b.min.x, z0: b.min.z, x1: b.max.x, z1: b.max.z, tall: b.max.y > 2 });
      }
      for (const c of o.children) walk(c);
    })(world);
    WK.solids = out;
    b.setFromObject(world);
    WK.bounds = { x0: b.min.x + 0.5, z0: b.min.z + 0.5, x1: b.max.x - 0.5, z1: b.max.z - 0.5 };
    walkMapStatic();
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
    for (const it of [...agents3d, ...extras()]) {
      if (!it.ch?.g) continue;
      it.ch.g.getWorldPosition(v3w);
      walkPeople.push({ x: v3w.x, z: v3w.z, r: 0.32 * (it.ch.g.scale.x / 1.15) });
    }
  }
  /** Pushes the player's circle out of every solid and every character. A step that would end inside one is undone. */
  function walkCollide(p, from) {
    for (let k = 0; k < 4; k++) {
      for (const s of WK.solids) {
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
    const B = WK.bounds;
    p.x = Math.max(B.x0, Math.min(B.x1, p.x));
    p.z = Math.max(B.z0, Math.min(B.z1, p.z));
    if (from && WK.solids.some((s) => walkHits(p, s, PR))) {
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
    for (const s of WK.solids) {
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
  function walkFree(x, z) {
    const B = WK.bounds,
      p = { x, z };
    const ok = () =>
      p.x >= B.x0 && p.x <= B.x1 && p.z >= B.z0 && p.z <= B.z1 && !WK.solids.some((s) => walkHits(p, s, PR + 0.03)) && !walkPeople.some((c) => Math.hypot(p.x - c.x, p.z - c.z) < PR + c.r);
    if (ok()) return p;
    for (let r = 0.4; r <= 6; r += 0.4)
      for (let a = 0; a < 16; a++) {
        p.x = x + Math.cos(a * 0.3927) * r;
        p.z = z + Math.sin(a * 0.3927) * r;
        if (ok()) return p;
      }
    return null;
  }
  const v3y = new THREE.Vector3();
  /** A walking agent never ends a step inside the player: it is put back on the player's edge, so it slides round. */
  function walkYield(it, ch) {
    if (WK.fly) return;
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
  /** Free fly: the camera moves where it looks, through everything, inside the map's fly bounds. The body stays put. */
  function walkFlyStep(dt) {
    const K = WK.keys,
      cp = Math.cos(WK.pitch),
      sp = Math.sin(WK.pitch),
      B = WK.bounds;
    wFwd.set(-Math.sin(WK.camYaw) * cp, -sp, -Math.cos(WK.camYaw) * cp);
    wRight.set(Math.cos(WK.camYaw), 0, -Math.sin(WK.camYaw));
    const ix = (K.d || K.arrowright ? 1 : 0) - (K.a || K.arrowleft ? 1 : 0),
      iz = (K.w || K.arrowup ? 1 : 0) - (K.s || K.arrowdown ? 1 : 0),
      iy = (K[" "] ? 1 : 0) - (K.c ? 1 : 0);
    wWant.set(0, iy, 0).addScaledVector(wFwd, iz).addScaledVector(wRight, ix);
    if (wWant.lengthSq() > 0) wWant.normalize().multiplyScalar(K.shift ? 26 : 10);
    WK.vel.lerp(wWant, 1 - Math.exp(-dt * 8));
    WK.flyPos.addScaledVector(WK.vel, dt);
    WK.flyPos.x = Math.max(B.x0 - 8, Math.min(B.x1 + 8, WK.flyPos.x));
    WK.flyPos.z = Math.max(B.z0 - 8, Math.min(B.z1 + 8, WK.flyPos.z));
    WK.flyPos.y = Math.max(0.8, Math.min(32, WK.flyPos.y));
    if (WK.vel.lengthSq() > 0.01) WK.until = Math.max(WK.until, performance.now() + 250);
    WK.cam.position.copy(WK.flyPos);
    WK.cam.lookAt(WK.flyPos.x + wFwd.x, WK.flyPos.y + wFwd.y, WK.flyPos.z + wFwd.z);
    needs = true;
    walkNear();
    walkMap();
  }
  function walkFly(on) {
    if (on === WK.fly || !WK.on) return;
    WK.vel.set(0, 0, 0);
    if (on) {
      WK.fly = true;
      WK.flyPos.copy(WK.cam.position); // take off from where the camera is: no jump
      walkRig.g.visible = true;
    } else {
      // land on the floor under the camera; where there is none, at the nearest checkpoint
      const to = walkFree(WK.flyPos.x, WK.flyPos.z) ?? walkNearestCheckpoint(WK.flyPos.x, WK.flyPos.z);
      walkGo(to.x, to.z);
    }
    walkUi.dataset.fly = WK.fly ? "on" : "";
    walkWake();
  }

  const wFwd = new THREE.Vector3(),
    wRight = new THREE.Vector3(),
    wWant = new THREE.Vector3(),
    wPivot = new THREE.Vector3(),
    wFrom = { x: 0, z: 0 };
  function stepWalk(dt, now) {
    if (WK.dirty) walkSolids();
    walkReadPeople();
    if (WK.fly) return walkFlyStep(dt);
    const K = WK.keys;
    wFwd.set(-Math.sin(WK.camYaw), 0, -Math.cos(WK.camYaw));
    wRight.set(Math.cos(WK.camYaw), 0, -Math.sin(WK.camYaw));
    const ix = (K.d || K.arrowright ? 1 : 0) - (K.a || K.arrowleft ? 1 : 0),
      iz = (K.w || K.arrowup ? 1 : 0) - (K.s || K.arrowdown ? 1 : 0);
    const moving = ix || iz,
      run = moving && K.shift;
    wWant.set(0, 0, 0);
    if (moving) wWant.addScaledVector(wFwd, iz).addScaledVector(wRight, ix).normalize().multiplyScalar(run ? RUN_V : WALK_V);
    WK.vel.lerp(wWant, 1 - Math.exp(-dt * (moving ? 9 : 13)));
    wFrom.x = WK.pos.x;
    wFrom.z = WK.pos.z;
    WK.pos.addScaledVector(WK.vel, dt);
    walkCollide(WK.pos, wFrom);
    WK.speed = Math.hypot(WK.pos.x - wFrom.x, WK.pos.z - wFrom.z) / Math.max(dt, 1e-4);
    WK.pinned = moving && WK.speed < 0.2 ? WK.pinned + dt : 0;
    if (moving) {
      let d = Math.atan2(wWant.x, wWant.z) - WK.yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      WK.yaw += d * (1 - Math.exp(-dt * 12));
    }
    if (moving || WK.speed > 0.05) WK.until = Math.max(WK.until, performance.now() + 250); // coast to a stop, then rest
    walkHolder.position.copy(WK.pos);
    walkHolder.rotation.y = WK.yaw;
    // chibis have no legs: a walk is a bob, a waddle, a lean and an arm swing
    const k = Math.min(1, WK.speed / RUN_V),
      go = WK.speed > 0.25 ? 1 : 0;
    WK.phase += dt * (7 + 9 * k) * go;
    const sw = go ? Math.sin(WK.phase) : 0,
      rig = walkRig;
    rig.g.position.y = go ? Math.abs(Math.sin(WK.phase)) * (0.05 + 0.08 * k) : Math.sin(now / 600) * 0.008;
    rig.g.rotation.z = sw * 0.05;
    rig.body.rotation.x += ((go ? 0.07 + 0.2 * k : 0) - rig.body.rotation.x) * Math.min(1, dt * 10);
    rig.head.rotation.z = -sw * 0.04;
    rig.arms.forEach((a, i) => (a.rotation.x = rig.rest[i] + (i ? -1 : 1) * sw * (0.55 + 0.5 * k)));
    // camera: over the right shoulder, pulled in by high solids
    const side = 0.8 * walkSight(WK.pos.x, WK.pos.z, WK.pos.x + wRight.x * 0.8, WK.pos.z + wRight.z * 0.8);
    wPivot.copy(WK.pos).addScaledVector(wRight, side);
    wPivot.y = 2.0;
    const cp = Math.cos(WK.pitch),
      sp = Math.sin(WK.pitch);
    let allow = WK.dist * walkSight(wPivot.x, wPivot.z, wPivot.x - wFwd.x * cp * WK.dist, wPivot.z - wFwd.z * cp * WK.dist) - 0.05;
    if (sp < 0) allow = Math.min(allow, (wPivot.y - 0.3) / -sp);
    allow = Math.max(0.4, allow);
    WK.cur = WK.cur > allow ? allow : WK.cur + (allow - WK.cur) * (1 - Math.exp(-dt * 5));
    WK.cam.position.set(wPivot.x - wFwd.x * cp * WK.cur, wPivot.y + sp * WK.cur, wPivot.z - wFwd.z * cp * WK.cur);
    WK.cam.lookAt(wPivot.x + wFwd.x * 4, wPivot.y - sp * 4, wPivot.z + wFwd.z * 4);
    walkRig.g.visible = WK.cur > 1.4;
    needs = true; // labels and pins follow the camera
    walkNear();
    walkMap();
  }

  // Talking: the nearest agent or monitor within reach, opened with E through the cards the overview already has.
  function walkNear() {
    const me = WK.fly ? WK.flyPos : WK.pos;
    let best = WK.fly ? REACH * 2 : REACH, // from the air the reach is wider
      hit = null;
    for (const o of pickable) {
      const d = o.userData.agent ?? o.userData.monitor;
      if (!d) continue;
      o.getWorldPosition(v3w);
      const dist = Math.hypot(v3w.x - me.x, v3w.z - me.z);
      if (dist < best) {
        best = dist;
        hit = o;
      }
    }
    WK.near = hit;
    const open = selected || monOpen;
    walkPrompt.style.display = hit && !open ? "block" : "none";
    if (hit && !open) {
      const a = hit.userData.agent,
        name = a ? (a.data?.name ?? "") : (hit.userData.monitor.data?.name ?? hit.userData.monitor.name ?? "monitor");
      if (walkPrompt.dataset.for !== name) {
        walkPrompt.dataset.for = name;
        walkPrompt.innerHTML = `<kbd>E</kbd> ${a ? "Nói chuyện với" : "Xem"} <b>${esc(name)}</b>`;
      }
    }
    if (selected?.ch?.g && !selected.inYard) {
      selected.ch.g.getWorldPosition(v3w);
      if (Math.hypot(v3w.x - me.x, v3w.z - me.z) > (WK.fly ? REACH * 2 : REACH) + 2.5) showCard(null); // walked away
    }
  }
  function walkTalk() {
    if (selected || monOpen) {
      showCard(null);
      showMon(null);
      return;
    }
    const o = WK.near;
    if (!o) return;
    if (document.pointerLockElement === canvas) document.exitPointerLock();
    if (o.userData.monitor) showMon(o.userData.monitor);
    else showCard(o.userData.agent);
  }

  /** The map's checkpoints: the PM room first, then every room the overview already lists. */
  function walkCheckpoints() {
    WK.pmRoom.updateMatrixWorld(true);
    const pm = WK.pmRoom.localToWorld(new THREE.Vector3(0.1, 0, 1.35));
    return [{ name: "Phòng PM", x: pm.x, z: pm.z }, ...roomCenters.map((r) => ({ name: tr(r.name), x: r.pos.x, z: r.pos.z }))];
  }
  function walkNearestCheckpoint(x, z) {
    let best = null,
      bd = 1e9;
    for (const c of walkCheckpoints()) {
      const d = Math.hypot(c.x - x, c.z - z);
      if (d < bd) {
        bd = d;
        best = c;
      }
    }
    return walkFree(best.x, best.z) ?? best;
  }
  /** Teleports the player to (x, z), facing `look` when given. A short fade, or a cut with reduced motion. Ends free fly. */
  function walkGo(x, z, look) {
    const land = () => {
      WK.fly = false;
      walkUi.dataset.fly = "";
      WK.pos.set(x, 0, z);
      WK.vel.set(0, 0, 0);
      if (look) {
        WK.yaw = Math.atan2(look.x - x, look.z - z);
        WK.camYaw = Math.atan2(-(look.x - x), -(look.z - z));
      }
      WK.pitch = Math.max(-0.35, Math.min(1.2, WK.pitch)); // back inside the walking range after a flight
      WK.cur = WK.dist;
      walkFadeEl.style.opacity = 0;
      walkWake(600);
    };
    if (reduced) return land();
    walkFadeEl.style.opacity = 1;
    later(land, 130);
  }
  function walkToCheckpoint(i) {
    const c = walkCheckpoints()[i];
    if (!c) return;
    const to = walkFree(c.x, c.z) ?? c;
    walkGo(to.x, to.z);
    walkList(false);
  }
  /** Next to an agent, facing it. */
  function walkToAgent(it) {
    it.ch.g.getWorldPosition(v3w);
    const a = { x: v3w.x, z: v3w.z },
      to = walkFree(a.x + 1.5, a.z + 0.4) ?? walkFree(a.x, a.z + 1.8) ?? a;
    walkGo(to.x, to.z, a);
  }
  /** The next agent that needs the user (waiting or stuck), in the order the scene lists them. */
  function walkNext() {
    const need = agents3d.filter((it) => !it.data.helper && (it.status === "waiting" || it.status === "stuck"));
    if (!need.length) return walkToast("Không có agent nào đang chờ bạn");
    WK.next = (WK.next + 1) % need.length;
    walkToAgent(need[WK.next]);
    walkToast(`${need[WK.next].data.name} · ${WK.next + 1}/${need.length}`);
  }
  function walkToast(text) {
    walkToastEl.textContent = text;
    walkToastEl.style.display = "block";
    clearTimeout(walkToastEl._t);
    walkToastEl._t = setTimeout(() => (walkToastEl.style.display = "none"), 1800);
  }
  function walkList(on = walkListEl.style.display === "none") {
    walkListEl.style.display = on ? "block" : "none";
    if (!on) return;
    if (document.pointerLockElement === canvas) document.exitPointerLock();
    walkListEl.innerHTML = "<b>Checkpoint</b>" + walkCheckpoints().map((c, i) => `<button data-i="${i}"><kbd>${i + 1}</kbd> ${esc(c.name)}</button>`).join("");
    walkListEl.querySelectorAll("button").forEach((b) => (b.onclick = () => walkToCheckpoint(+b.dataset.i)));
  }

  // HUD of walk view: prompt, hint, minimap. Built once, shown only in walk view.
  const walkUi = document.createElement("div");
  walkUi.id = "of-walkui";
  walkUi.innerHTML = `<style>
    #of-walkui { position: absolute; inset: 0; pointer-events: none; display: none; font: 13px/1.4 system-ui, sans-serif; color: var(--text, #eee); z-index: 3; }
    #of-walkui .plate { position: absolute; background: color-mix(in srgb, var(--card, #16131c) 86%, transparent); border: 1px solid color-mix(in srgb, var(--text, #fff) 16%, transparent); border-radius: 10px; padding: 7px 12px; }
    #of-walkui kbd { display: inline-block; min-width: 16px; padding: 0 5px; margin: 0 1px; text-align: center; font: 600 11px/18px ui-monospace, Menlo, monospace; color: #1a1512; background: #e9dfd2; border-radius: 4px; }
    #of-walkprompt { left: 50%; bottom: 17%; transform: translateX(-50%); font-size: 14px; white-space: nowrap; display: none; }
    #of-walkhint { left: 50%; bottom: 12px; transform: translateX(-50%); white-space: nowrap; }
    #of-walkmapbox { right: 12px; top: 12px; padding: 6px; pointer-events: auto; cursor: pointer; }
    #of-walktoast { left: 50%; top: 14px; transform: translateX(-50%); display: none; white-space: nowrap; }
    #of-walklist { left: 50%; top: 22%; transform: translateX(-50%); pointer-events: auto; padding: 10px 12px; min-width: 190px; }
    #of-walklist b { display: block; margin-bottom: 6px; }
    #of-walklist button { display: block; width: 100%; text-align: left; margin: 2px 0; padding: 5px 6px; color: inherit; background: none; border: 0; border-radius: 6px; font: inherit; cursor: pointer; }
    #of-walklist button:hover, #of-walklist button:focus-visible { background: color-mix(in srgb, var(--acc, #88f) 25%, transparent); }
    #of-walkfade { position: absolute; inset: 0; background: #000; opacity: 0; transition: opacity 0.12s linear; }
    #of-walkui[data-fly="on"] #of-walkzone::after { content: " · bay tự do"; color: var(--acc, #9af); }
    #of-walkui[data-q="1"] #of-walkzone::before { content: "nét giảm · "; opacity: 0.7; }
    #of-walkui[data-q="2"] #of-walkzone::before { content: "nét giảm, 30 fps · "; opacity: 0.7; }
    #of-walkmap { display: block; width: 440px; height: 106px; }
    #of-walkzone { margin-top: 3px; font-size: 12px; opacity: 0.85; }
  </style>
  <div class="plate" id="of-walkmapbox"><canvas id="of-walkmap" width="880" height="212"></canvas><div id="of-walkzone"></div></div>
  <div id="of-walkfade"></div>
  <div class="plate" id="of-walkprompt"></div>
  <div class="plate" id="of-walktoast" role="status"></div>
  <div class="plate" id="of-walklist" style="display:none"></div>
  <div class="plate" id="of-walkhint"><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> đi · <kbd>Shift</kbd> chạy · <kbd>chuột</kbd> nhìn (bấm vào cảnh) · <kbd>cuộn</kbd> gần/xa · <kbd>E</kbd> nói chuyện · <kbd>F</kbd> bay (<kbd>Space</kbd>/<kbd>C</kbd> lên xuống) · <kbd>T</kbd> <kbd>1</kbd>–<kbd>9</kbd> checkpoint · <kbd>N</kbd> agent đang chờ · <kbd>M</kbd> bản đồ · <kbd>Shift</kbd>+<kbd>Tab</kbd> toàn cảnh</div>`;
  canvas.parentElement.append(walkUi);
  cleanups.push(() => walkUi.remove());
  const walkFadeEl = walkUi.querySelector("#of-walkfade"),
    walkToastEl = walkUi.querySelector("#of-walktoast"),
    walkListEl = walkUi.querySelector("#of-walklist"),
    walkPrompt = walkUi.querySelector("#of-walkprompt"),
    walkMapEl = walkUi.querySelector("#of-walkmap"),
    walkZone = walkUi.querySelector("#of-walkzone"),
    mapCtx = walkMapEl.getContext("2d"),
    mapBase = document.createElement("canvas");
  let mapK = 1,
    mapFrame = 0;
  /** The part of the minimap that only changes with the world: floor, solids, room names. */
  function walkMapStatic() {
    const B = WK.bounds,
      w = (mapBase.width = walkMapEl.width),
      h = (mapBase.height = walkMapEl.height),
      g = mapBase.getContext("2d");
    mapK = Math.min(w / (B.x1 - B.x0 + 1), h / (B.z1 - B.z0 + 1));
    g.fillStyle = "#1b1722";
    g.fillRect(0, 0, w, h);
    g.fillStyle = "#3a3346";
    for (const s of WK.solids) g.fillRect((s.x0 - B.x0 + 0.5) * mapK, (s.z0 - B.z0 + 0.5) * mapK, Math.max(1, (s.x1 - s.x0) * mapK), Math.max(1, (s.z1 - s.z0) * mapK));
    g.font = "600 17px system-ui, sans-serif";
    g.textAlign = "center";
    g.fillStyle = "#ffffffb0";
    for (const r of roomCenters) g.fillText(tr(r.name), (r.pos.x - B.x0 + 0.5) * mapK, (r.pos.z - B.z0 + 0.5) * mapK + 6);
    g.font = "700 13px system-ui, sans-serif";
    walkCheckpoints().forEach((c, i) => {
      const x = (c.x - B.x0 + 0.5) * mapK,
        y = (c.z - B.z0 + 0.5) * mapK - 16;
      g.fillStyle = "#ffd9a8";
      g.fillRect(x - 8, y - 8, 16, 16);
      g.fillStyle = "#14110f";
      g.fillText(String(i + 1), x, y + 5);
    });
  }
  walkUi.querySelector("#of-walkmapbox").addEventListener("click", (e) => {
    // A click on the minimap teleports next to the nearest agent or checkpoint, whichever is closer to the click.
    const r = walkMapEl.getBoundingClientRect(),
      B = WK.bounds,
      x = (((e.clientX - r.left) / r.width) * walkMapEl.width) / mapK + B.x0 - 0.5,
      z = (((e.clientY - r.top) / r.height) * walkMapEl.height) / mapK + B.z0 - 0.5;
    let best = 6,
      go = null;
    for (const it of agents3d) {
      it.ch.g.getWorldPosition(v3w);
      const d = Math.hypot(v3w.x - x, v3w.z - z);
      if (d < best) {
        best = d;
        go = () => walkToAgent(it);
      }
    }
    walkCheckpoints().forEach((c, i) => {
      const d = Math.hypot(c.x - x, c.z - z);
      if (d < best) {
        best = d;
        go = () => walkToCheckpoint(i);
      }
    });
    go?.();
  });
  function walkMap() {
    if (walkUi.dataset.map === "off" || mapFrame++ % 2) return;
    const B = WK.bounds,
      X = (x) => (x - B.x0 + 0.5) * mapK,
      Z = (z) => (z - B.z0 + 0.5) * mapK,
      g = mapCtx;
    g.drawImage(mapBase, 0, 0);
    for (const it of agents3d) {
      it.ch.g.getWorldPosition(v3w);
      g.fillStyle = "#" + (C[it.status] ?? C.idle).toString(16).padStart(6, "0");
      g.beginPath();
      g.arc(X(v3w.x), Z(v3w.z), it.ch.g.scale.x < 1 ? 4 : 6.5, 0, 7);
      g.fill();
    }
    const me = WK.fly ? WK.flyPos : WK.pos;
    g.save();
    g.translate(X(me.x), Z(me.z));
    g.rotate(-WK.camYaw);
    g.fillStyle = "#ffffff26";
    g.beginPath();
    g.moveTo(0, 0);
    g.arc(0, 0, 46, -Math.PI / 2 - 0.5, -Math.PI / 2 + 0.5);
    g.fill();
    g.restore();
    g.save();
    g.translate(X(me.x), Z(me.z));
    g.rotate(WK.fly ? -WK.camYaw : Math.PI - WK.yaw);
    g.fillStyle = "#fff";
    g.strokeStyle = "#000";
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(0, -11);
    g.lineTo(7, 8);
    g.lineTo(0, 4);
    g.lineTo(-7, 8);
    g.closePath();
    g.fill();
    g.stroke();
    g.restore();
    let zone = me.z > 2.4 ? "sân sau" : me.z > 0.1 ? "Hành lang" : "";
    if (!zone) {
      let best = 1e9;
      for (const r of roomCenters) {
        const d = Math.abs(r.pos.x - me.x);
        if (r.pos.z < 0 && d < best) {
          best = d;
          zone = r.name;
        }
      }
    }
    if (walkZone.textContent !== tr(zone)) walkZone.textContent = tr(zone);
  }

  /** Enters or leaves walk view. The world is not rebuilt: only the camera, the player and the controls change. */
  function setWalk(on) {
    if (on === WK.on || (on && !WK.pmRoom)) return;
    WK.on = on;
    controls.enabled = !on;
    walkUi.style.display = on ? "block" : "none";
    wvBtn.setAttribute("aria-pressed", on);
    wvBtn.textContent = on ? "Đi bộ: bật" : "Đi bộ: tắt";
    if (on) {
      const r = canvas.parentElement.getBoundingClientRect();
      WK.cam ??= new THREE.PerspectiveCamera(52, r.width / r.height, 0.15, 112); // the scene fog ends at 110: nothing beyond it shows
      walkPlayer();
      if (WK.dirty) walkSolids();
      if (!WK.placed) {
        WK.pmRoom.updateMatrixWorld(true);
        WK.pos.copy(WK.pmRoom.localToWorld(new THREE.Vector3(0.1, 0, 1.35))); // just inside the door of the PM room
        WK.pos.y = 0;
        WK.yaw = 0;
        WK.placed = true;
      }
      scene.add(walkHolder);
      canvas.focus();
    } else {
      scene.remove(walkHolder);
      WK.fly = false;
      walkUi.dataset.fly = "";
      walkList(false);
      for (const k in WK.keys) WK.keys[k] = false;
      if (document.pointerLockElement === canvas) document.exitPointerLock();
    }
    store("office.view", on ? "walk" : "over");
    walkWake();
  }
  const wvBtn = document.createElement("button");
  wvBtn.className = "chip";
  wvBtn.id = "of-walkview";
  wvBtn.setAttribute("aria-pressed", "false");
  wvBtn.title = "Shift+Tab";
  wvBtn.textContent = "Đi bộ: tắt";
  wvBtn.onclick = () => setWalk(!WK.on);
  $("fit").before(wvBtn);

  const walkTyping = (e) => e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement || e.target.isContentEditable;
  onDoc("keydown", (e) => {
    if (!active || walkTyping(e)) return;
    // Shift+Tab switches the view only from the scene itself; inside cards and menus it still moves focus backwards.
    if (e.key === "Tab" && e.shiftKey && (document.activeElement === canvas || document.activeElement === document.body || document.activeElement === wvBtn)) {
      e.preventDefault();
      setWalk(!WK.on);
      return;
    }
    if (!WK.on || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    WK.keys[k] = true;
    if (k === "e" && !e.repeat) walkTalk();
    if (k === "f" && !e.repeat) walkFly(!WK.fly);
    if (k === "t" && !e.repeat) walkList();
    if (k === "n" && !e.repeat) walkNext();
    if (k >= "1" && k <= "9" && !e.repeat) walkToCheckpoint(+k - 1);
    if (k === "escape") walkList(false);
    if (k === "m" && !e.repeat) {
      walkUi.dataset.map = walkUi.dataset.map === "off" ? "" : "off";
      walkUi.querySelector("#of-walkmapbox").style.display = walkUi.dataset.map === "off" ? "none" : "";
    }
    if (k.startsWith("arrow") || k === " ") e.preventDefault();
    walkWake();
  });
  onDoc("keyup", (e) => {
    WK.keys[e.key.toLowerCase()] = false;
    if (e.key === "Shift") WK.keys.shift = false;
  });
  const walkBlur = () => {
    for (const k in WK.keys) WK.keys[k] = false;
  };
  window.addEventListener("blur", walkBlur);
  window.addEventListener("focus", invalidate); // animation stops while the window is not focused: start it again
  cleanups.push(() => (window.removeEventListener("blur", walkBlur), window.removeEventListener("focus", invalidate)));
  let walkDrag = false;
  canvas.addEventListener("pointerdown", () => (walkDrag = true));
  onDoc("pointerup", () => (walkDrag = false));
  onDoc("mousemove", (e) => {
    if (!WK.on || !(document.pointerLockElement === canvas || walkDrag)) return;
    WK.camYaw -= e.movementX * 0.0028;
    WK.pitch = Math.max(WK.fly ? -1.2 : -0.35, Math.min(WK.fly ? 1.5 : 1.2, WK.pitch + e.movementY * 0.0024));
    walkWake();
  });
  canvas.addEventListener("click", () => {
    // A click on a character opens its card (the handler below); a click on anything else captures the pointer.
    if (WK.on && !selected && !monOpen && document.pointerLockElement !== canvas) canvas.requestPointerLock?.()?.catch?.(() => {}); // refused (no user gesture, or not supported): dragging still turns the camera
  });
  canvas.addEventListener(
    "wheel",
    (e) => {
      if (!WK.on) return;
      WK.dist = Math.max(2.2, Math.min(11, WK.dist * Math.exp(e.deltaY * 0.0012)));
      walkWake();
    },
    { passive: true },
  );
  // Sandbox hooks: `#walk` starts in walk view; x, z, yaw, pitch, dist, keys place a fixed shot for checks.
  {
    const q = Object.fromEntries(new URLSearchParams(location.hash.slice(1)));
    const start = () => {
      if (!WK.pmRoom || !sized) return setTimeout(start, 100);
      setWalk(true);
      if (q.x) WK.pos.set(+q.x, 0, +q.z);
      for (const k of ["pitch", "dist"]) if (q[k]) WK[k] = +q[k];
      if (q.yaw) WK.camYaw = +q.yaw;
      for (const k of (q.keys ?? "").split(",").filter(Boolean)) WK.keys[k] = true;
      walkWake(1000);
    };
    if ("walk" in q) start();
    window.__walk = { WK, setWalk, walkCollide, walkSolids, walkFree, walkCheckpoints, walkPeople, walkYield, PR, THREE, renderer, controls, get world() { return world; }, get agents3d() { return agents3d; }, get selected() { return selected; }, get monOpen() { return monOpen; }, get frames() { return frames; } };
  }
