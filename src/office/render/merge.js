import * as THREE from "three";

/**
 * Draw calls: merges what never changes into a few meshes per material.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupMerge(o) {
  Object.defineProperties(o, {
    batchInto: { get: () => batchInto, configurable: true },
    batchable: { get: () => batchable, configurable: true },
    matKey: { get: () => matKey, configurable: true },
    officeBatch: { get: () => officeBatch, configurable: true },
  });
  const { SHARED, WK, extras, later, renderer, spots } = o;
  // The world is built from about 2,300 small meshes, each with its own material object, so each is one draw call.
  // After a build, everything that never changes is merged: meshes whose materials differ only in colour become one
  // mesh, with the colour moved into the vertices. A wall, a fence post and a desk leg end up in the same draw call.
  // The originals stay in the graph (the floor plan, picking and disposal still read them) but move to a layer the
  // cameras do not draw. Characters are merged per moving part (body, head, each arm), so they still bob, nod and type.
  // The work is cut into slices of a few milliseconds, so a build never adds one long block to the main thread.
  const matKey = (m) =>
    [
      m.type,
      m.roughness,
      m.metalness,
      m.bumpMap?.uuid,
      m.normalMap?.uuid,
      m.roughnessMap?.uuid,
      m.metalnessMap?.uuid,
      m.aoMap?.uuid,
      m.map?.uuid,
      m.gradientMap?.uuid,
      m.side,
      m.transparent && m.opacity,
      m.depthWrite,
      m.depthTest,
      m.blending,
      m.alphaTest,
      m.emissive?.getHex(),
      m.toneMapped,
      m.fog,
      m.flatShading,
    ].join("|");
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
    for (const ob of list) {
      const g = ob.geometry;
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
    for (const ob of list) {
      const g = ob.geometry,
        P = g.attributes.position,
        N = g.attributes.normal,
        U = g.attributes.uv,
        I = g.index,
        n = P.count,
        c = ob.material.color;
      m.multiplyMatrices(inv, ob.matrixWorld);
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
    // one material kept for the page's life (a piece of furniture): its copies merge under it as it is
    const one = SHARED.has(list[0].material) && list.every((ob) => ob.material === list[0].material),
      mat = one ? list[0].material : list[0].material.clone();
    if (!one) {
      mat.color?.set(0xffffff);
      mat.vertexColors = true;
    }
    const mesh = new THREE.Mesh(merged, mat);
    mesh.userData.batch = true;
    mesh.castShadow = mesh.receiveShadow = renderer.shadowMap.enabled && !mat.transparent;
    parent.add(mesh);
    for (const ob of list) ob.layers.set(1);
    return list.length - 1;
  }
  /** Opaque meshes always; see-through ones only when they lie flat on the floor (zone tints and lines), where draw order cannot show. */
  const batchable = (ob) => {
    if (
      !ob.isMesh ||
      ob.isSkinnedMesh ||
      ob.userData.batch ||
      ob.userData.noBatch ||
      ob.layers.mask !== 1 ||
      Array.isArray(ob.material) ||
      !ob.geometry.attributes.position
    )
      return false;
    if (!ob.material.transparent) return true;
    batchBox.setFromObject(ob);
    return batchBox.max.y - batchBox.min.y < 0.12;
  };
  let batchRun = 0;
  function officeBatch() {
    const run = ++batchRun,
      t0 = performance.now(),
      queue = [];
    o.world.updateMatrixWorld(true);
    const skip = new Set(o.pickable);
    for (const it of [...o.agents3d, ...extras()]) {
      for (const ob of [it.hud, it.ch?.g, it.lamp, it.aura]) if (ob) skip.add(ob);
    }
    for (const sp of spots.values()) if (sp.catObj) skip.add(sp.catObj);
    const groups = new Map();
    // a map's backdrop merges into itself, so the overview can still leave it out of its frame (fit)
    const backdrop = o.world.userData.backdrop;
    (function walk(ob, parent) {
      if (skip.has(ob) || !ob.visible) return;
      if (ob === backdrop) parent = ob;
      if (batchable(ob)) {
        const k = (parent === o.world ? "" : "backdrop ") + matKey(ob.material);
        (groups.get(k) ?? groups.set(k, { parent, list: [] }).get(k)).list.push(ob);
      }
      for (const c of ob.children) walk(c, parent);
    })(o.world, o.world);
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
      o.invalidate();
      if (jobs.length) {
        WK.batch.slices++;
        later(step, 0);
      } else WK.batch.done = true;
    };
    later(step, 0);
  }
}
