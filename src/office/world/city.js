import * as THREE from "three";
import { streetKit } from "./streetkit.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { Reflector } from "three/addons/objects/Reflector.js";
import { officePeople } from "../catalog.js";
import { buildBoat, buildCableStay, buildCarp, buildDeckKit, buildDragon, buildKite, buildPier, buildSailStay, buildSampan, buildSculptures, dragonSteel, railTex } from "./landmarks.js";

/**
 * The open world (master plan H5): central Da Nang round the Hàn river's bridges, from OpenStreetMap (© OpenStreetMap
 * contributors, ODbL), packed by docs/ui-sandbox/2026-11-23-danang-city-pack.mjs into public/office/city/danang/.
 * Streets, the river, parks and every building footprint come from the data; facades, shopfronts, roofs and bridges are
 * drawn here. The company office stands in a block west of Bạch Đằng, just north of the Dragon Bridge, facing the
 * river: the city is laid round it and leaves out whatever would stand where the office and its own street are.
 * Everything is merged by material into a handful of meshes, built once and kept across the office's rebuilds.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupCity(o) {
  Object.defineProperties(o, {
    cityApply: { get: () => cityApply, configurable: true },
    cityBlocked: { get: () => cityBlocked, configurable: true },
    cityHeight: { get: () => cityHeight, configurable: true },
    stepCity: { get: () => stepCity, configurable: true },
    cityNight: { get: () => applyNight, configurable: true },
    cityMap: { get: () => cityMap, configurable: true },
    CITY: { get: () => CITY, configurable: true },
  });
  const { WK, scene } = o; // realMat comes later in the setup: read it from o when the city is built
  const CITY = { data: null, loading: null, group: null, key: "" };
  // where the office stands, in the pack's metres (x east, z north, origin at the play area's centre)
  // (its street lies on Bạch Đằng: the office's +z is east, its road ~16 m east of the footprint's middle). At n 110
  // Bạch Đằng runs straight along the whole front and no alley crosses the footprint; at n 40 the street bent 8.6°
  // at the office's south end and an alley ran into its west wall.
  const HQ = { e: -381, n: 110 };
  const G0 = -0.16; // the city's ground, a step below the office floor
  // where the player cannot walk in the city: buildings and water, a 1 m grid in the office's coordinates
  const HIT = { grid: null, x0: 0, z0: 0, nx: 0, nz: 0 };
  function cityBlocked(x, z) {
    if (!HIT.grid || !CITY.group?.parent) return false;
    return gridHit(x, z);
  }
  function gridHit(x, z) {
    const i = Math.floor(x - HIT.x0),
      j = Math.floor(z - HIT.z0);
    return i < 0 || j < 0 || i >= HIT.nx || j >= HIT.nz ? true : HIT.grid[j * HIT.nx + i] === 1;
  }
  /** Marks a polygon's cells (scanline per 1 m row). */
  function hitFill(pts, v = 1) {
    const zs = pts.map((p) => p[1]);
    for (let z = Math.ceil(Math.min(...zs)) + 0.5; z <= Math.max(...zs); z += 1) {
      const xs = [];
      for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
        const [xi, zi] = pts[i],
          [xj, zj] = pts[j];
        if (zi > z !== zj > z) xs.push(((xj - xi) * (z - zi)) / (zj - zi) + xi);
      }
      xs.sort((a, b) => a - b);
      const jz = Math.floor(z - HIT.z0);
      if (jz < 0 || jz >= HIT.nz) continue;
      for (let k = 0; k + 1 < xs.length; k += 2)
        for (let x = Math.max(Math.ceil(xs[k] - HIT.x0), 0); x < Math.min(xs[k + 1] - HIT.x0, HIT.nx); x++) HIT.grid[jz * HIT.nx + x] = v;
    }
  }
  // the bridges' decks, for walking on them: segments with their width and the deck height at each end
  let DECKS = [];
  /** The deck's height under (x, z) when it is on a bridge, else null. */
  function cityHeight(x, z) {
    return CITY.group?.parent ? cityHeightRaw(x, z) : null;
  }
  function cityHeightRaw(x, z) {
    let best = null;
    for (const d of DECKS) {
      const dx = d.b[0] - d.a[0],
        dz = d.b[1] - d.a[1],
        L2 = dx * dx + dz * dz || 1,
        t = Math.max(0, Math.min(1, ((x - d.a[0]) * dx + (z - d.a[1]) * dz) / L2)),
        px = d.a[0] + dx * t - x,
        pz = d.a[1] + dz * t - z;
      if (px * px + pz * pz > d.r * d.r) continue;
      const y = d.ya + (d.yb - d.ya) * t;
      if (best === null || y > best) best = y;
    }
    return best;
  }
  // traffic (master plan H5): motorbikes and cars on the roads, in the right-hand lane, at real speeds; walk view only
  const TRAFFIC = { list: [], bikes: null, riders: null, cars: null, carGlass: null };
  CITY.traffic = TRAFFIC; // for the checks
  const tm = new THREE.Matrix4(),
    tq = new THREE.Quaternion(),
    tv = new THREE.Vector3(),
    ts = new THREE.Vector3(1, 1, 1),
    UPV = new THREE.Vector3(0, 1, 0);
  const photoMats = () => {
    const asphalt = o.realMat("asphalt", 1, 1),
      paving = o.realMat("pavement", 1, 1);
    asphalt.side = paving.side = THREE.DoubleSide;
    return { asphalt, paving };
  };
  function swapPhotos() {
    CITY.photos = true;
    const { asphalt, paving } = photoMats();
    if (CITY.walkMesh) CITY.walkMesh.material = paving;
    for (const m of [CITY.roadMesh, CITY.deckMesh]) if (m) m.material = asphalt;
    if (CITY.ground) CITY.ground.material = o.realMat("pavement", CITY.ground.userData.span, CITY.ground.userData.span);
    // the bridges' concrete and brick take the scenery's photographs (plaster stands for cast concrete)
    for (const [kind, list] of Object.entries(CITY.photoWant ?? {})) {
      const src = o.realMat(kind, 2, 2);
      if (!src.map) continue;
      for (const m of list) (Object.assign(m, { map: src.map, normalMap: src.normalMap ?? null, roughnessMap: src.roughnessMap ?? null, bumpMap: src.bumpMap ?? null, bumpScale: src.bumpScale ?? 1 }), (m.needsUpdate = true));
    }
    o.invalidate();
  }
  /** A cluster of leaves on a transparent ground: the street trees' crowns are cards of it. */
  function leafTex() {
    const c = document.createElement("canvas");
    c.width = c.height = 512;
    const g = c.getContext("2d");
    let s = 7;
    const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
    // a few twigs, then about 2,600 leaves thinning towards the rim
    g.strokeStyle = "#4a3a2a";
    g.lineWidth = 3;
    for (let k = 0; k < 7; k++) {
      g.beginPath();
      g.moveTo(256, 300);
      g.lineTo(256 + (r() - 0.5) * 380, 256 + (r() - 0.5) * 380);
      g.stroke();
    }
    for (let k = 0; k < 2600; k++) {
      const a = r() * Math.PI * 2,
        d = Math.pow(r(), 0.7) * 236,
        x = 256 + Math.cos(a) * d,
        y = 256 + Math.sin(a) * d * 0.9;
      const lit = 0.55 + 0.45 * (1 - (y / 512) * 0.8) * r(); // lighter on top
      g.fillStyle = `rgb(${Math.round(40 + 50 * lit)},${Math.round(78 + 70 * lit)},${Math.round(30 + 30 * lit)})`;
      g.save();
      g.translate(x, y);
      g.rotate(r() * Math.PI * 2);
      g.beginPath();
      g.ellipse(0, 0, 9 + r() * 5, 4 + r() * 2, 0, 0, Math.PI * 2);
      g.fill();
      g.restore();
    }
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  }
  /** A crown of crossed and tilted leaf cards round (0, 3.9, 0), its normals pointing out from the middle so it shades
   * like a round mass. */
  function crownGeo() {
    const parts = [];
    let s = 3;
    const r = () => (s = (s * 16807) % 2147483647) / 2147483647;
    for (let k = 0; k < 9; k++) {
      const size = 2.6 + r() * 1.3,
        pl = new THREE.PlaneGeometry(size, size * 0.85);
      pl.rotateX((r() - 0.5) * 1.2);
      pl.rotateY(r() * Math.PI);
      pl.translate((r() - 0.5) * 1.8, 3.6 + r() * 1.4, (r() - 0.5) * 1.8);
      parts.push(pl);
    }
    const P = [],
      N = [],
      U = [];
    const v = new THREE.Vector3();
    for (const pl of parts) {
      const gn = pl.toNonIndexed(),
        pos = gn.attributes.position,
        uv = gn.attributes.uv;
      // each card twice, wound both ways, with the one normal pointing out from the crown's middle: lit as a round mass
      for (const order of [
        [0, 1, 2],
        [0, 2, 1],
      ])
        for (let t = 0; t < pos.count; t += 3)
          for (const k of order) {
            const i = t + k;
            v.set(pos.getX(i), pos.getY(i) - 4.1, pos.getZ(i)).normalize();
            v.y += 0.45; // the sky lights the top
            v.normalize();
            P.push(pos.getX(i), pos.getY(i), pos.getZ(i));
            N.push(v.x, v.y, v.z);
            U.push(uv.getX(i), uv.getY(i));
          }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
    geo.setAttribute("normal", new THREE.Float32BufferAttribute(N, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(U, 2));
    return geo;
  }
  // The sun's shadows in the city: outside, its shadow map covers 240 m round the player and moves with them in 8 m
  // steps (the office's own setting, lighting.js, comes back at the door).
  const SUN = { home: null, at: new THREE.Vector3(1e9, 0, 0), dir: new THREE.Vector3() };
  function sunFollow() {
    const moon = o.moon,
      cam = moon.shadow.camera,
      // also one quality level down (no post-processing): the sun's shadows are what makes a street read as real, and
      // drawn three times a second they are cheap
      out = WK.on && WK.outside && !NIGHT.on && (WK.q.level ?? 0) <= 1;
    if (!out) {
      if (SUN.home) {
        moon.castShadow = (WK.q.level ?? 0) <= (WK.q.floor ?? 0); // as lighting.js has it
        Object.assign(cam, SUN.home.cam);
        cam.updateProjectionMatrix();
        moon.shadow.mapSize.set(2048, 2048);
        moon.shadow.map?.dispose();
        moon.shadow.map = null;
        moon.shadow.autoUpdate = true;
        SUN.home = null;
        SUN.at.set(1e9, 0, 0);
        o.applyAmbience(); // the sun back round the office
      }
      return;
    }
    moon.castShadow = true;
    if (cam.right !== 120) {
      // (again after a rebuild of the office: lighting.js sets its own frame)
      SUN.home ??= { cam: { left: cam.left, right: cam.right, top: cam.top, bottom: cam.bottom, near: cam.near, far: cam.far } };
      SUN.at.set(1e9, 0, 0);
      Object.assign(cam, { left: -120, right: 120, top: 120, bottom: -120, near: 1, far: 700 });
      cam.updateProjectionMatrix();
      moon.shadow.mapSize.set(4096, 4096);
      moon.shadow.map?.dispose();
      moon.shadow.map = null;
    }
    // the whole city is drawn into the shadow map: redrawn when the map moves and three times a second (the traffic's
    // and the people's shadows), not every frame
    moon.shadow.autoUpdate = false;
    SUN.tick = (SUN.tick ?? 0) + 1;
    if (SUN.tick % 20 === 0) moon.shadow.needsUpdate = true;
    const gx = Math.round(WK.pos.x / 8) * 8,
      gz = Math.round(WK.pos.z / 8) * 8;
    if (gx === SUN.at.x && gz === SUN.at.z) return;
    moon.shadow.needsUpdate = true;
    SUN.dir.copy(moon.position).sub(moon.target.position).normalize(); // as the ambience set it for this time of day
    SUN.at.set(gx, 0, gz);
    moon.target.position.copy(SUN.at);
    moon.position.copy(SUN.at).addScaledVector(SUN.dir, 320);
    moon.target.updateMatrixWorld();
  }
  /** The sky: a dome with the day's gradient and clouds, tinted by the ambience; stars by night. */
  function skyBuild(g) {
    const tex = canvasTex(2048, 512, (c, w, h) => {
      // white at the horizon (the fog's colour comes through the material), deeper towards the zenith
      const gr = c.createLinearGradient(0, 0, 0, h);
      gr.addColorStop(0, "rgb(88,132,205)");
      gr.addColorStop(0.55, "rgb(150,186,232)");
      gr.addColorStop(1, "rgb(255,255,255)");
      c.fillStyle = gr;
      c.fillRect(0, 0, w, h);
      // cumulus: clusters of soft puffs, flat under, larger near the horizon's band
      let sd = 11;
      const r = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
      for (let k = 0; k < 46; k++) {
        const cx = r() * w,
          cy = h * (0.3 + r() * 0.5),
          sc = 0.5 + r() * 1.1;
        for (let j = 0; j < 22; j++) {
          const px = cx + (r() - 0.5) * 170 * sc,
            py = cy - r() * 26 * sc,
            pr = (14 + r() * 26) * sc,
            puff = c.createRadialGradient(px, py, 0, px, py, pr);
          puff.addColorStop(0, "rgba(255,255,255,0.5)");
          puff.addColorStop(1, "rgba(255,255,255,0)");
          c.fillStyle = puff;
          for (const dx of [0, -w, w]) c.fillRect(px + dx - pr, py - pr, pr * 2, pr * 2);
        }
      }
    });
    tex.wrapT = THREE.ClampToEdgeWrapping;
    // the upper half of a sphere: its texture runs from the zenith (top) to the horizon (bottom)
    const dome = new THREE.Mesh(new THREE.SphereGeometry(2350, 40, 14, 0, Math.PI * 2, 0, Math.PI * 0.53), new THREE.MeshBasicMaterial({ map: tex, side: THREE.BackSide, fog: false, depthWrite: false }));
    dome.renderOrder = -10;
    dome.frustumCulled = false;
    const sp = [];
    let sd = 5;
    const r = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
    for (let k = 0; k < 1400; k++) {
      const a = r() * Math.PI * 2,
        e = Math.asin(0.06 + r() * 0.94);
      sp.push(Math.cos(a) * Math.cos(e) * 2300, Math.sin(e) * 2300, Math.sin(a) * Math.cos(e) * 2300);
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute("position", new THREE.Float32BufferAttribute(sp, 3));
    const stars = new THREE.Points(sg, new THREE.PointsMaterial({ color: 0xdfe8ff, size: 1.6, sizeAttenuation: false, fog: false, depthWrite: false, transparent: true, opacity: 0.85 }));
    stars.renderOrder = -9;
    stars.frustumCulled = false;
    g.add(dome, stars);
    CITY.sky = { dome, stars };
  }
  // night in the city (master plan H5 step 3): lit windows and shops, lamp halos and pools, the river carrying the
  // lights, the bridges' LED lines, the dragon turning through its colours as the real one does
  const NIGHT = { on: null, t: 0 };
  function applyNight(night) {
    NIGHT.on = night;
    SUN.at.set(1e9, 0, 0); // the ambience has just put the sun back round the office: follow again
    const k = night ? 1 : 0,
      m = NIGHT.mats;
    if (!m) return;
    m.shopG.emissiveIntensity = 0.62 * k;
    m.shopU.emissiveIntensity = 1.1 * k;
    m.block.emissiveIntensity = 1.1 * k;
    m.glass.emissiveIntensity = 1.2 * k;
    NIGHT.waterM.emissiveIntensity = 0.85 * k;
    // (the sun's and the moon's glint lay on the flat river as a wide white patch: the water's specular share is kept low)
    NIGHT.waterM.clearcoat = 0;
    NIGHT.waterM.envMapIntensity = night ? 0.06 : 0.08; // (by day too the bright part of the sky lay on the river as a wide white patch) // (the sky it mirrors is the day's: by night its clouds lay on the river as a white patch)
    NIGHT.railM.emissiveIntensity = 0.05 * k;
    NIGHT.steelY.emissiveIntensity = 1.1 * k; // only the scales' edges glow (landmarks.js)
    for (const [m, v] of CITY.breath?.mats ?? []) m.emissiveIntensity = v * k; // the tubes and the scale plates in the same colour
    for (const ob of NIGHT.glows ?? []) ob.visible = night;
    if (CITY.sky && scene.fog) CITY.sky.dome.material.color.copy(scene.fog.color); // the horizon is the haze's colour
    for (const [mat, v] of NIGHT.extra ?? []) mat.emissiveIntensity = v * k;
    o.invalidate();
  }
  // Riders near the player are people (master plan H5 step 5): an avatar posed in a sitting clip, its skin baked into a
  // plain mesh once, then instanced. At most RIDERS_MAX within RIDERS_NEAR metres: an avatar is some 10,000 triangles.
  const RIDER_CLIP = "sit_table_idle_relaxed_01", // (work_table stands the avatar at its desk's place, turned)
    RIDER_IDS = ["Male_Adult_02", "Female_Adult_01", "Male_Adult_05", "Female_Adult_03"], // street clothes, not the office's suits
    GRIP = [0.3, 1.1, 0.46], // the handlebar's grip in the scooter's frame (scooterGeo)
    SEAT_Z = -0.18, // the body's middle behind the scooter's
    RIDERS_MAX = 48,
    RIDERS_NEAR = 75,
    ZERO = new THREE.Matrix4().makeScale(0, 0, 0);
  function bakeRiders() {
    const ids = RIDER_IDS.filter((id) => window.WALK.fbx?.[id]);
    if (!ids.length) throw new Error("no avatars");
    const v = new THREE.Vector3(),
      sets = [],
      Cv = new THREE.Vector3();
    for (const id of ids) {
      const p = o.person(id);
      p.mixer.clipAction(o.personClip(RIDER_CLIP, p.restY)).play();
      p.mixer.update(0.3);
      p.root.updateMatrixWorld(true);
      const parts = [],
        box = new THREE.Box3();
      // where the sitting body is (before the arms move: they must not shift the seat)
      p.root.traverse((n) => {
        if (!n.isSkinnedMesh) return;
        for (let i = 0; i < n.geometry.attributes.position.count; i += 7) box.expandByPoint(n.getVertexPosition(i, v).applyMatrix4(n.matrixWorld));
      });
      const c0 = box.getCenter(new THREE.Vector3());
      // leaning to the handlebar a little, as a rider does
      const spine = p.root.getObjectByName("Bip01_Spine1") ?? p.root.getObjectByName("Bip01_Spine");
      if (spine) turn(spine, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.22));
      // the hands on the grips: each arm reaches for the grip on its own side (the seating below, undone)
      for (const side of ["L", "R"]) {
        const [upper, fore, hand] = ["UpperArm", "Forearm", "Hand"].map((n) => p.root.getObjectByName(`Bip01_${side}_${n}`));
        if (!upper || !fore || !hand) continue;
        const sx = Math.sign(hand.getWorldPosition(Cv).x - c0.x) || 1;
        reach(upper, fore, hand, new THREE.Vector3(c0.x + sx * GRIP[0], GRIP[1] - 0.4 + box.min.y + 0.04, c0.z + GRIP[2] - SEAT_Z - 0.06));
      }
      p.root.traverse((n) => {
        if (!n.isSkinnedMesh) return;
        n.skeleton.update();
        const src = n.geometry,
          pos = src.attributes.position,
          out = new Float32Array(pos.count * 3);
        for (let i = 0; i < pos.count; i++) {
          n.getVertexPosition(i, v).applyMatrix4(n.matrixWorld);
          out.set([v.x, v.y, v.z], i * 3);
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.BufferAttribute(out, 3));
        if (src.attributes.uv) geo.setAttribute("uv", src.attributes.uv);
        geo.setIndex(src.index);
        for (const gr of src.groups) geo.addGroup(gr.start, gr.count, gr.materialIndex);
        geo.computeVertexNormals();
        parts.push([geo, n.material]);
      });
      // seated on the scooter: feet on the footboard, the hips over the seat, facing the way it goes
      const c = c0;
      const meshes = parts.map(([geo, mat]) => {
        geo.translate(-c.x, 0.4 - box.min.y, -c.z).rotateY(RIDER_YAW).translate(0, 0, SEAT_Z);
        const m = new THREE.InstancedMesh(geo, mat, Math.ceil(RIDERS_MAX / ids.length) + 1);
        m.count = 0;
        m.frustumCulled = false;
        CITY.fine.add(m);
        return m;
      });
      // a helmet (the law in Vietnam): half a shell over the top of the head, found from the highest vertices
      let hx = 0,
        hz = 0,
        hn = 0;
      let top = 0; // of the head as it is now, leaning
      for (const [geo] of parts) for (let a = geo.attributes.position.array, i = 1; i < a.length; i += 3) top = Math.max(top, a[i]);
      for (const [geo] of parts) {
        const a = geo.attributes.position.array;
        for (let i = 0; i < a.length; i += 3)
          if (a[i + 1] > top - 0.1) {
            hx += a[i];
            hz += a[i + 2];
            hn++;
          }
      }
      const helmet = new THREE.InstancedMesh(
        new THREE.SphereGeometry(0.128, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.56).translate(hx / hn, top - 0.1, hz / hn),
        new THREE.MeshStandardMaterial({ color: [0xe8e8e4, 0x1d1d20, 0xb3261e, 0x2a4f8f][sets.length % 4], roughness: 0.3 }),
        Math.ceil(RIDERS_MAX / ids.length) + 1,
      );
      helmet.count = 0;
      helmet.frustumCulled = false;
      CITY.fine.add(helmet);
      meshes.push(helmet);
      sets.push({ meshes, n: 0 });
    }
    TRAFFIC.riderSets = sets;
    WK.q.grace = performance.now() + 3000;
  }
  const ZEBRA = 10.5, // metres from a crossing's middle to its zebra marks
    STOP = ZEBRA + 3.6, // and to where the first vehicle waits
    SIGNAL = 20; // seconds of green each way
  /** Whether a crossing of phase `h` shows green to the roads of `axis` (0 north-south, 1 east-west). */
  const greenFor = (h, axis, t) => (Math.floor(t / SIGNAL) + h + axis) % 2 === 0;
  function signalApply() {
    const lit = new THREE.Color(1, 1, 1),
      off = new THREE.Color(0.1, 0.1, 0.1);
    for (const [meshes, red] of [
      [CITY.signals.red, true],
      [CITY.signals.green, false],
    ])
      for (const m of meshes) {
        m.userData.items.forEach(([, , axis, h], i) => m.setColorAt(i, greenFor(h, axis, TRAFFIC.t) !== red ? lit : off));
        m.instanceColor.needsUpdate = true;
      }
  }
  // a place's name in the colour of its kind
  const POI_COL = { cafe: "#f0c48a", restaurant: "#f5a07a", fast_food: "#f5a07a", bar: "#d9a0f0", pub: "#d9a0f0", hotel: "#9cc8ff", hostel: "#9cc8ff", guest_house: "#9cc8ff", bank: "#8fe0b0", atm: "#8fe0b0", pharmacy: "#7fe3d0", hospital: "#ff9a9a", school: "#ffe08a", university: "#ffe08a", public: "#ffe08a", church: "#f6b8c8", pagoda: "#f0cf7a", place_of_worship: "#f0cf7a", museum: "#ffe08a", attraction: "#ffd27a", marketplace: "#ffb86b", convenience: "#b9e58a", supermarket: "#b9e58a" };
  const BIKE_FAR = 400,
    CAR_FAR = 700; // metres from the player within which the traffic is drawn
  /**
   * The people who sit and stand along the walking street (CITY.crowd): each avatar's body posed once in a clip, its
   * skin baked into a plain mesh, then instanced. ponytail: they do not move; walkers need a skinned crowd.
   */
  function bakeCrowd() {
    const C = CITY.crowd;
    if (!C || !CITY.fine) return;
    const ids = RIDER_IDS.filter((id) => window.WALK.fbx?.[id]),
      v = new THREE.Vector3(),
      m4 = new THREE.Matrix4(),
      up = new THREE.Vector3(0, 1, 0),
      q4 = new THREE.Quaternion(),
      one = new THREE.Vector3(1, 1, 1);
    let made = 0;
    for (const [kind, clip, lift] of [
      ["sit", "sit_chair_idle_neutral_01", 0.04],
      ["stand", "idle_neutral_01", 0],
    ]) {
      if (!window.WALK.clips?.[clip]) continue;
      ids.forEach((id, n) => {
        const list = C[kind].filter((_, i) => i % ids.length === n);
        if (!list.length) return;
        const p = o.person(id);
        p.mixer.clipAction(o.personClip(clip, p.restY)).play();
        p.mixer.update(0.3 + n * 0.7); // (each a little further into the clip: not all alike)
        p.root.updateMatrixWorld(true);
        const box = new THREE.Box3(),
          parts = [];
        p.root.traverse((nd) => {
          if (!nd.isSkinnedMesh) return;
          nd.skeleton.update();
          const src = nd.geometry,
            pos = src.attributes.position,
            out = new Float32Array(pos.count * 3);
          for (let i = 0; i < pos.count; i++) {
            nd.getVertexPosition(i, v).applyMatrix4(nd.matrixWorld);
            out.set([v.x, v.y, v.z], i * 3);
            box.expandByPoint(v);
          }
          const geo = new THREE.BufferGeometry();
          geo.setAttribute("position", new THREE.BufferAttribute(out, 3));
          if (src.attributes.uv) geo.setAttribute("uv", src.attributes.uv);
          geo.setIndex(src.index);
          for (const gr of src.groups) geo.addGroup(gr.start, gr.count, gr.materialIndex);
          geo.computeVertexNormals();
          parts.push([geo, nd.material]);
        });
        const c = box.getCenter(new THREE.Vector3());
        for (const [geo, mat] of parts) {
          geo.translate(-c.x, lift - box.min.y, -c.z);
          const m = new THREE.InstancedMesh(geo, mat, list.length);
          list.forEach(([x, z, a], i) => m.setMatrixAt(i, m4.compose(v.set(x, G0 + 0.03, z), q4.setFromAxisAngle(up, a), one)));
          m.computeBoundingSphere();
          m.castShadow = true;
          CITY.fine.add(m);
        }
        made += list.length;
      });
    }
    CITY.crowd.made = made;
  }
  const RIDER_YAW = 0; // the sitting clip faces +z, the way the scooter goes
  function stepCity(dt) {
    if (CITY.group) {
      sunFollow();
      if (CITY.sky) {
        // the sky stands round the camera, in walk view only (the overview looks down from outside it)
        const eye = WK.fly ? WK.flyPos : WK.pos;
        CITY.sky.dome.visible = !!WK.on && !NIGHT.on;
        CITY.sky.stars.visible = !!WK.on && !!NIGHT.on;
        CITY.sky.dome.position.set(eye.x, -30, eye.z);
        CITY.sky.stars.position.set(eye.x, 0, eye.z);
      }
      // the street's cells near the player; the overview draws them all (but the fine group, hidden there). A far cell
      // leaves the scene graph, not only the picture: some 45,000 small meshes walked by every frame's matrix update and
      // label pass took the walk view to 50–70 ms a frame (measured 2026-11-25).
      const me = WK.fly ? WK.flyPos : WK.pos;
      for (const c of CITY.chunks ?? []) {
        const on = WK.on ? (c.cx - me.x) ** 2 + (c.cz - me.z) ** 2 < c.far2 : c.p !== CITY.fine;
        if (on !== (c.m.parent === c.p)) on ? c.p.add(c.m) : c.m.removeFromParent();
      }
      const night = NIGHT.on;
      if (CITY.ripples && WK.on) ((CITY.ripples.offset.x = (CITY.ripples.offset.x + dt * 0.035) % 1), (CITY.ripples.offset.y = (CITY.ripples.offset.y + dt * 0.02) % 1));
      if (night && WK.on) {
        NIGHT.t += dt;
        NIGHT.steelY.emissive.setHSL((0.11 + NIGHT.t * 0.012) % 1, 1, 0.5); // gold first, then round the colours
        NIGHT.waterTex.offset.y = (NIGHT.t * 0.0035) % 1; // the reflections drift
      }
      // the river mirrors the city only where it shows and can be afforded (the nearness is read once a second)
      if (CITY.mirror) {
        const M = CITY.mirror;
        if ((M.userData.tick = (M.userData.tick ?? 0) - dt) < 0) {
          M.userData.tick = 1;
          M.userData.close = M.userData.near.some((p) => (p[0] - me.x) ** 2 + (p[1] - me.z) ** 2 < 350 ** 2);
        }
        if (M.visible && WK.q.slow > 400) M.userData.rest = performance.now() + 300000; // too dear here: before the quality steps down for it
        const on = !!WK.on && !!WK.outside && WK.q.level === 0 && M.userData.close && performance.now() > (M.userData.rest ?? 0);
        M.visible = on;
        CITY.water.visible = !on;
        if (on) {
          const u = M.material.uniforms;
          // drawn again only when the camera has moved, and then every fourth frame: standing at the rail costs
          // nothing, walking shows the reflection a few frames late (the ripples hide it)
          const ud = M.userData,
            e = WK.cam?.matrixWorld.elements;
          ud.age = (ud.age ?? 9) + 1;
          // (and every 90 frames anyway: the dragon's colours turn, the hour changes)
          if (e && ud.age >= 4 && (ud.age > 90 || !(ud.seen && e.every((v, i) => Math.abs(v - ud.seen[i]) < 1e-4)))) {
            ud.seen = e.slice();
            ud.age = 0;
            ud.drawn = (ud.drawn ?? 0) + 1;
            ud.draw(o.renderer, scene, WK.cam);
          }
          u.time.value += dt;
          if (scene.fog) (u.fogColor.value.copy(scene.fog.color), (u.fogNear.value = scene.fog.near ?? 1), (u.fogFar.value = scene.fog.far ?? 2000));
        }
      }
      // the names of the places near the player (read once a second): up to ten within 70 m
      if ((CITY.poiTick = (CITY.poiTick ?? 0) - dt) < 0 && CITY.pois) {
        CITY.poiTick = 1;
        const near = WK.on && WK.outside ? CITY.pois.filter((p) => (p.x - me.x) ** 2 + (p.z - me.z) ** 2 < 70 * 70) : [];
        near.sort((a, b) => (a.x - me.x) ** 2 + (a.z - me.z) ** 2 - ((b.x - me.x) ** 2 + (b.z - me.z) ** 2));
        const want = new Set(near.slice(0, 10));
        for (const [p, l] of CITY.poiShown) if (!want.has(p)) (CITY.group.remove(l), CITY.poiShown.delete(p));
        for (const p of want) {
          if (CITY.poiShown.has(p)) continue;
          const c = POI_COL[p.kind] ?? "#e8e4da",
            l = o.label(p.name, { kind: "sign", size: 0.3, color: c, plate: "rgba(18,20,26,.82)", edge: c + "88" });
          l.position.set(p.x, G0 + p.y, p.z);
          CITY.group.add(l);
          CITY.poiShown.set(p, l);
        }
      }
      // the tour boats out in the river go up and down their reach at a walking boat's pace (by the clock: no frame
      // is drawn for them, they are where they should be whenever one is)
      for (const b of CITY.cruise ?? []) {
        const span = b.hi - b.lo,
          d = (((performance.now() / 1000) * 2.6 + b.at * 7) % (span * 2) + span * 2) % (span * 2),
          s2 = b.lo + (d < span ? d : span * 2 - d);
        b.boat.position.x = b.x + b.ax * s2;
        b.boat.position.z = b.z + b.az * s2;
        b.boat.rotation.y = b.yaw + (d < span ? 0 : Math.PI);
      }
      // The Dragon Bridge's show, by night, every two minutes while the player is within sight of the head: fire in
      // bursts for 18 s, then water for 18 s (the real one: weekend evenings at nine).
      if (CITY.breath?.breath && WK.on) {
        const t = NIGHT.t % 120,
          near = CITY.breath.head.distanceToSquared(me) < 900 ** 2;
        CITY.show = night && near ? (t < 18 ? (t % 3 < 2 ? "fire" : null) : t > 20 && t < 38 ? "water" : null) : null;
        CITY.breath.breath(dt, CITY.show);
        if (CITY.show) o.walkWake?.(500); // the show plays on while the player stands and watches
      }
    }
    if (CITY.group && !CITY.photos && o.PPL?.ktx2) swapPhotos();
    // the office's street reads its asphalt dark under the lamps; a city street in the sun is a lighter grey
    if (CITY.photos && !CITY.asphalt && CITY.roadMesh?.material.map) {
      CITY.asphalt = CITY.roadMesh.material.clone();
      CITY.asphalt.color.setHex(0xb4b2ae);
      for (const m of [CITY.roadMesh, CITY.deckMesh]) if (m) m.material = CITY.asphalt;
    }
    if (CITY.fine) CITY.fine.visible = !!WK.on;
    if (!CITY.group?.parent || !WK.on || !TRAFFIC.list.length) return;
    if (!TRAFFIC.riderLoad && o.PPL?.loaded && window.WALK?.clips?.[RIDER_CLIP])
      TRAFFIC.riderLoad = o
        .whileAlive(officePeople(o.ASSETS, RIDER_IDS))
        .then(bakeRiders)
        .then(bakeCrowd)
        .catch((e) => console.warn("city riders", e)); // the plain figures stay
    for (const set of TRAFFIC.riderSets ?? []) set.n = 0;
    let real = 0;
    const me = WK.fly ? WK.flyPos : WK.pos;
    const counts = { bike: 0, car: 0 };
    TRAFFIC.t = (TRAFFIC.t ?? 0) + dt;
    if (CITY.signals && CITY.sigTick !== (CITY.sigTick = Math.floor(TRAFFIC.t / SIGNAL))) signalApply();
    const near = (TRAFFIC.near ??= []),
      yield_ = !WK.fly && WK.outside;
    near.length = 0;
    for (const v of TRAFFIC.list) {
      // red ahead: it waits behind the stop line
      let go = true;
      // the player ahead in its lane (on foot or riding): it slows to a stop behind them
      if (yield_ && v.x !== undefined) {
        const dx = me.x - v.x,
          dz = me.z - v.z,
          ahead = dx * v.ux + dz * v.uz;
        if (ahead > 0.5 && ahead < (v.kind === "bike" ? 6 : 9) && Math.abs(dz * v.ux - dx * v.uz) < 1.3) go = false;
      }
      const jn = v.road.jn;
      if (jn) {
        const ni = v.dir > 0 ? v.i + 1 : v.i,
          h = jn[ni];
        if (h >= 0 && !(h & (v.dir > 0 ? 4 : 8))) {
          const far = Math.abs(v.road.cum[ni] - v.d) - STOP - v.gap,
            a = v.road.pts[v.i],
            b = v.road.pts[v.i + 1];
          go = far < 0 || far > 2 || greenFor(h & 1, Math.abs(b[1] - a[1]) > Math.abs(b[0] - a[0]) ? 0 : 1, TRAFFIC.t);
        }
      }
      if (go) v.d += v.speed * dt * v.dir;
      const L = v.road.len;
      if (v.d > L && v.road.ow) (v.d = 0), (v.i = 0); // a one-way street: in again at its start
      else if (v.d > L) (v.d = L), (v.dir = -1);
      else if (v.d < 0) (v.d = 0), (v.dir = 1);
      // the point and heading on the road's polyline, the lane to the right of the direction of travel
      const pts = v.road.pts,
        cum = v.road.cum;
      let i = v.i;
      while (i < pts.length - 2 && cum[i + 1] < v.d) i++;
      while (i > 0 && cum[i] > v.d) i--;
      v.i = i;
      const a = pts[i],
        b = pts[i + 1],
        sl = cum[i + 1] - cum[i] || 1,
        t = (v.d - cum[i]) / sl,
        ux = ((b[0] - a[0]) / sl) * v.dir,
        uz = ((b[1] - a[1]) / sl) * v.dir,
        lane = v.lane;
      const x = a[0] + (b[0] - a[0]) * t - uz * lane,
        z = a[1] + (b[1] - a[1]) * t + ux * lane;
      // only the vehicles near the player are drawn: every one of the city's 6,400 each frame was 5.4 of the frame's
      // 6.7 million triangles (measured 2026-11-24); a scooter 400 m off is a few pixels in the haze
      const d2 = (x - me.x) ** 2 + (z - me.z) ** 2;
      if (d2 < 900) ((v.x = x), (v.z = z), (v.ux = ux), (v.uz = uz));
      else v.x = undefined;
      if (d2 < 100) near.push(x, z, v.kind === "bike" ? 1.0 : 1.9); // what a ridden scooter can run into (CITY.blocked)
      if (d2 > (v.kind === "bike" ? BIKE_FAR : CAR_FAR) ** 2) continue;
      tq.setFromAxisAngle(UPV, Math.atan2(ux, uz));
      tm.compose(tv.set(x, G0 + 0.06, z), tq, ts);
      const mesh = v.kind === "bike" ? TRAFFIC.bikes : TRAFFIC.cars;
      mesh.setMatrixAt(counts[v.kind], tm);
      mesh.setColorAt(counts[v.kind], v.col); // its own colour, whichever slot it is drawn in this frame
      if (v.kind === "car") TRAFFIC.carGlass.setMatrixAt(counts.car, tm);
      else {
        TRAFFIC.riders.setColorAt(counts.bike, v.shirt);
        // near the player a rider is a person (bakeRiders), farther off the plain figure
        const sets = TRAFFIC.riderSets,
          near = sets && real < RIDERS_MAX && d2 < RIDERS_NEAR ** 2;
        if (near) {
          const set = sets[real % sets.length];
          for (const m of set.meshes) m.setMatrixAt(set.n, tm);
          set.n++;
          real++;
          TRAFFIC.riders.setMatrixAt(counts.bike, ZERO); // its plain figure is put away
        } else TRAFFIC.riders.setMatrixAt(counts.bike, tm);
      }
      counts[v.kind]++;
    }
    TRAFFIC.bikes.count = TRAFFIC.riders.count = TRAFFIC.bikeL.count = counts.bike;
    TRAFFIC.cars.count = TRAFFIC.carGlass.count = TRAFFIC.carL.count = counts.car;
    for (const m of [TRAFFIC.bikes, TRAFFIC.cars, TRAFFIC.riders]) m.instanceColor.needsUpdate = true;
    TRAFFIC.bikes.instanceMatrix.needsUpdate = true;
    TRAFFIC.cars.instanceMatrix.needsUpdate = true;
    TRAFFIC.carGlass.instanceMatrix.needsUpdate = true;
    TRAFFIC.riders.instanceMatrix.needsUpdate = true;
    for (const set of TRAFFIC.riderSets ?? [])
      for (const m of set.meshes) {
        m.count = set.n;
        m.instanceMatrix.needsUpdate = true;
      }
  }
  /** The city on the walk minimap: buildings and water round the player from the collision grid. */
  function cityMap(g, toMap, me, R, K) {
    if (!HIT.grid || !CITY.group?.parent) return;
    const r = Math.ceil(R / K) + 2;
    g.fillStyle = "#4b4658";
    for (let z = Math.floor(me.z) - r; z <= me.z + r; z += 1)
      for (let x = Math.floor(me.x) - r; x <= me.x + r; x += 1) {
        if (!gridHit(x, z)) continue;
        const [px, py] = toMap(x + 0.5, z + 0.5, me);
        g.fillRect(px - K * 0.6, py - K * 0.6, K * 1.2, K * 1.2);
      }
  }
  async function load() {
    const base = `${o.ASSETS}city/danang/`,
      man = await (await fetch(base + "manifest.json")).json();
    const tiles = await Promise.all(man.tiles.map((t) => fetch(`${base}${t}.json`).then((r) => (r.ok ? r.json() : null), () => null)));
    // a road split across tiles comes once per tile: keep one copy of each
    const seen = new Set(),
      roads = [],
      buildings = [],
      water = [],
      green = [],
      marks = [],
      piers = [],
      plazas = [],
      osm = {}; // what OSM maps as points: traffic signals, bus stops, pedestrian crossings, trees
    for (const t of tiles.filter(Boolean)) {
      for (const r of t.r ?? []) {
        const k = r.pts.map((p) => p.join(",")).join(";");
        if (!seen.has(k)) seen.add(k), roads.push(r);
      }
      for (const b of t.b ?? []) if (!seen.has("b" + b.id)) seen.add("b" + b.id), buildings.push(b);
      water.push(...(t.w ?? []));
      green.push(...(t.p ?? []));
      marks.push(...(t.l ?? []));
      piers.push(...(t.pi ?? []));
      plazas.push(...(t.pz ?? []));
      for (const k of ["s", "bs", "cr", "tr"]) (osm[k] ??= []).push(...(t[k] ?? []));
    }
    return (CITY.data = { man, roads, buildings, water, green, marks, piers, plazas, signals: osm.s, stops: osm.bs, crossings: osm.cr, trees: osm.tr });
  }

  // ---------- facades: canvas textures, white where the building's own colour goes (vertex colours tint them) ----------
  const canvasTex = (w, h, draw) => {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    draw(c.getContext("2d"), w, h);
    const t = new THREE.CanvasTexture(c);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  };
  let seed = 7;
  const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  // Weather on a wall cell: fine grain, rain streaks under the ledges, grime at the foot. Real walls are never one tone.
  const weather = (g, x, y, w, h, k = 1) => {
    for (let i = 0; i < 900; i++) {
      g.fillStyle = rnd() < 0.5 ? `rgba(0,0,0,${0.035 * k})` : `rgba(255,255,255,${0.04 * k})`;
      g.fillRect(x + rnd() * w, y + rnd() * h, 1 + rnd() * 2, 1 + rnd() * 2);
    }
    for (let i = 0; i < 7; i++) {
      const sx = x + rnd() * w,
        len = h * (0.25 + rnd() * 0.5),
        gr = g.createLinearGradient(0, y, 0, y + len);
      gr.addColorStop(0, `rgba(60,52,40,${0.16 * k})`);
      gr.addColorStop(1, "rgba(60,52,40,0)");
      g.fillStyle = gr;
      g.fillRect(sx, y, 3 + rnd() * 7, len);
    }
    const foot = g.createLinearGradient(0, y + h - 26, 0, y + h);
    foot.addColorStop(0, "rgba(40,36,30,0)");
    foot.addColorStop(1, `rgba(40,36,30,${0.2 * k})`);
    g.fillStyle = foot;
    g.fillRect(x, y + h - 26, w, 26);
  };
  /** An air conditioner's outdoor unit: a box with its fan grille, a stain under it. */
  const acUnit = (g, x, y) => {
    g.fillStyle = "rgba(50,44,36,0.25)";
    g.fillRect(x + 6, y + 30, 8, 46);
    g.fillStyle = "#d9d9d4";
    g.fillRect(x, y, 44, 32);
    g.fillStyle = "#b9b9b4";
    g.fillRect(x, y + 28, 44, 4);
    g.strokeStyle = "#8d8d88";
    g.lineWidth = 2;
    g.beginPath();
    g.arc(x + 17, y + 15, 11, 0, 7);
    g.stroke();
    for (let k = 0; k < 4; k++) g.fillRect(x + 33, y + 6 + k * 6, 8, 2);
  };
  /** Pot plants along a balcony's rail. */
  const plants = (g, x, y, w) => {
    for (let px = x + 8; px < x + w - 10; px += 22 + rnd() * 14) {
      g.fillStyle = ["#a2553b", "#8e8a80", "#b5653f"][Math.floor(rnd() * 3)];
      g.fillRect(px, y - 8, 14, 10);
      for (let k = 0; k < 9; k++) {
        g.fillStyle = ["#3f7a34", "#4f8f3d", "#2f6a2c", "#6aa24a"][Math.floor(rnd() * 4)];
        g.beginPath();
        g.ellipse(px + 7 + (rnd() - 0.5) * 16, y - 12 - rnd() * 16, 6, 4, rnd() * 3, 0, 7);
        g.fill();
      }
    }
  };
  // A shophouse's upper floor, 4 m × 3.3 m a bay: four bays by two floors, each its own (shutters, an air conditioner,
  // a balcony of iron, masonry or glass, plants, washing). The window stands at the same place in all of them: the
  // night's lit windows (litTex) are laid over it.
  const shopUpper = () => {
    const t = canvasTex(1024, 424, (g) => {
      for (let f = 0; f < 2; f++)
        for (let b = 0; b < 4; b++) {
          const x0 = b * 256,
            y0 = f * 212,
            v = (b + f * 2) % 4,
            w = 256,
            h = 212;
          g.save();
          g.translate(x0, y0);
          g.fillStyle = "#ffffff";
          g.fillRect(0, 0, w, h);
          weather(g, 0, 0, w, h);
          g.fillStyle = "#e3dfd7"; // the floor slab's edge
          g.fillRect(0, h - 14, w, 14);
          const wx = 46,
            wy = 30,
            ww = w - 92,
            wh = h - 76;
          g.fillStyle = "#c9c1b4";
          g.fillRect(wx - 6, wy - 6, ww + 12, wh + 12);
          const gl = g.createLinearGradient(0, wy, 0, wy + wh);
          gl.addColorStop(0, "#93a9ba");
          gl.addColorStop(1, "#414f5a");
          g.fillStyle = gl;
          g.fillRect(wx, wy, ww, wh);
          if (v === 1) {
            // louvred wooden shutters, one leaf folded back on each side
            for (const sx of [wx, wx + ww - 46]) {
              g.fillStyle = ["#3f6f66", "#6b4a32"][f];
              g.fillRect(sx, wy, 46, wh);
              g.fillStyle = "rgba(0,0,0,0.28)";
              for (let yy = wy + 4; yy < wy + wh - 2; yy += 7) g.fillRect(sx + 4, yy, 38, 2);
            }
          } else if (v === 2) {
            // a sliding aluminium window, a curtain drawn half across
            g.fillStyle = "#e6dcc6";
            g.fillRect(wx + 4, wy + 4, ww * 0.42, wh - 8);
            g.fillStyle = "rgba(0,0,0,0.08)";
            for (let cx = wx + 10; cx < wx + ww * 0.42; cx += 12) g.fillRect(cx, wy + 4, 3, wh - 8);
            g.fillStyle = "#b8bcc0";
            g.fillRect(wx + ww / 2 - 2, wy, 4, wh);
          } else {
            g.fillStyle = "#e9e6e0";
            g.fillRect(wx + ww / 2 - 3, wy, 6, wh);
            g.fillRect(wx, wy + wh * 0.38, ww, 5);
          }
          if (v === 2 || (v === 0 && f)) acUnit(g, 208, 112);
          // the balcony
          g.fillStyle = "#d3cec5";
          g.fillRect(10, h - 30, w - 20, 8);
          if (v === 1) {
            g.fillStyle = "#f4f1ea"; // a masonry parapet with a band
            g.fillRect(10, h - 64, w - 20, 34);
            g.fillStyle = "rgba(0,0,0,0.12)";
            g.fillRect(10, h - 64, w - 20, 4);
            weather(g, 10, h - 64, w - 20, 34, 1.4);
          } else if (v === 2) {
            g.fillStyle = "rgba(150,185,200,0.55)"; // glass
            g.fillRect(10, h - 62, w - 20, 32);
            g.fillStyle = "#c9cdd0";
            g.fillRect(10, h - 64, w - 20, 4);
          } else {
            g.fillStyle = "#2a2b2e";
            g.fillRect(10, h - 62, w - 20, 4);
            for (let x = 14; x < w - 12; x += 12) g.fillRect(x, h - 62, 3, 34);
          }
          if (v === 3 || (v === 1 && !f)) plants(g, 10, h - 60, w - 20);
          if (v === 3 && f) {
            // washing on a line
            g.fillStyle = "#3a3a3a";
            g.fillRect(50, wy + 20, 150, 1);
            for (let k = 0; k < 5; k++) {
              g.fillStyle = ["#d8dde6", "#c44d4d", "#3b6ea5", "#e6d9a8", "#5c8f6a"][k];
              g.fillRect(58 + k * 28, wy + 21, 20, 30 + (k % 2) * 10);
            }
          }
          g.restore();
        }
    });
    t.repeat.set(1 / 4, 1 / 2);
    return t;
  };
  // Shopfronts along a street: eight bays of 4 m, each its own trade, as on a Vietnamese street: a café open to the
  // pavement, a shuttered shop, phones, a pharmacy, phở, clothes, a motorbike repairer, a minimart.
  // `lit`: what glows by night (the back-lit signs and the shops' insides), black elsewhere.
  const shopGround = (lit = false) => {
    const t = canvasTex(8192, 512, (g) => {
      const h = 256;
      g.scale(2, 2); // drawn on a 256-pixel bay, kept at twice that: lettering one can read from the pavement
      const SHOPS = [
        { name: "CÀ PHÊ MUỐI", sub: "Trà · Sinh tố", sign: "#5b3a22", ink: "#f3e3c2", kind: "open", in0: "#6a4a30", in1: "#2c1f16", awn: "#7a4a2a" },
        { name: "TẠP HÓA CÔ BA", sub: "", sign: "#e8e2d2", ink: "#b3261e", kind: "shutter" },
        { name: "ĐIỆN THOẠI", sub: "Sửa chữa · Phụ kiện", sign: "#0d57b3", ink: "#ffffff", kind: "glass", in0: "#f4f7fb", in1: "#c9d3df" },
        { name: "NHÀ THUỐC", sub: "Pharmacy", sign: "#ffffff", ink: "#0f8a4b", kind: "glass", in0: "#f2fbf4", in1: "#bfe0c9", cross: true },
        { name: "PHỞ · BÚN BÒ", sub: "Cơm gà · Mì Quảng", sign: "#c1201a", ink: "#ffe14a", kind: "open", in0: "#8a6a45", in1: "#3a2a1c", awn: "#c1201a", stall: true },
        { name: "THỜI TRANG", sub: "Sale 50%", sign: "#1c1c1c", ink: "#f0d9b0", kind: "glass", in0: "#efe7dc", in1: "#b9a996", dolls: true },
        { name: "SỬA XE MÁY", sub: "Rửa xe · Thay nhớt", sign: "#f2c21a", ink: "#1d1d1d", kind: "open", in0: "#4a4640", in1: "#1b1a18", awn: "#3a5f8a", tyres: true },
        { name: "SIÊU THỊ MINI", sub: "Mở cửa 24/7", sign: "#12813f", ink: "#ffffff", kind: "glass", in0: "#f6f6ee", in1: "#c7cbb7", shelves: true },
        { name: "BÁNH MÌ CÔ LAN", sub: "Patê · Chả · Trứng", sign: "#f2c21a", ink: "#b3261e", kind: "open", in0: "#8a7a5a", in1: "#33291c", awn: "#e2b21c" },
        { name: "TRÀ SỮA · KEM", sub: "Mua 2 tặng 1", sign: "#e86a9a", ink: "#ffffff", kind: "glass", in0: "#fff1f5", in1: "#e3c2cd" },
        { name: "BÚN RIÊU CUA", sub: "Bánh đa cua · Miến trộn", sign: "#c1201a", ink: "#ffffff", kind: "open", in0: "#86694a", in1: "#35271b", awn: "#c1201a", stall: true },
        { name: "CẮT TÓC NAM", sub: "Gội · Cạo · Nhuộm", sign: "#1f3f78", ink: "#ffffff", kind: "glass", in0: "#eef2f6", in1: "#b9c3cf" },
        { name: "TẠP HÓA MINH ANH", sub: "Bia · Nước ngọt · Thuốc lá", sign: "#1f7a45", ink: "#fff3c2", kind: "open", in0: "#77705f", in1: "#2a261d", awn: "#1f7a45", shelves: true },
        { name: "VÀNG BẠC KIM THÀNH", sub: "Mua bán · Cầm đồ", sign: "#b3261e", ink: "#ffd84a", kind: "glass", in0: "#fff6d6", in1: "#d9c486", shelves: true },
        { name: "PHOTOCOPY · IN ẤN", sub: "In màu · Ép plastic", sign: "#1c56b0", ink: "#ffe14a", kind: "glass", in0: "#f2f5f9", in1: "#c2ccd8" },
        { name: "CƠM TẤM SƯỜN BÌ", sub: "Cơm gà · Canh chua", sign: "#e2731c", ink: "#ffffff", kind: "open", in0: "#8a6f4c", in1: "#372a1c", awn: "#e2b21c", stall: true },
      ];
      SHOPS.forEach((s, b) => {
        const x = b * 256;
        g.fillStyle = lit ? "#000000" : "#ffffff";
        g.fillRect(x, 0, 256, h);
        if (!lit) weather(g, x, 0, 256, h, 1.2);
        const dark = lit && s.kind === "shutter"; // a closed shop is dark by night
        // the sign board over the opening
        if (!dark) {
          g.fillStyle = lit && s.sign === "#1c1c1c" ? "#30302c" : s.sign;
          g.fillRect(x + 8, 6, 240, 50);
          g.strokeStyle = lit ? "#000" : "rgba(0,0,0,0.35)";
          g.lineWidth = 2;
          g.strokeRect(x + 9, 7, 238, 48);
          g.fillStyle = s.ink;
          g.font = `bold ${s.name.length > 15 ? 18 : s.name.length > 11 ? 22 : 27}px sans-serif`;
          g.textAlign = "center";
          g.fillText(s.name, x + 128, s.sub ? 32 : 40);
          if (s.sub) {
            g.font = "13px sans-serif";
            g.fillText(s.sub, x + 128, 49);
          }
          g.textAlign = "left";
          if (s.cross) {
            g.fillStyle = "#0f8a4b";
            g.fillRect(x + 20, 16, 8, 26);
            g.fillRect(x + 11, 25, 26, 8);
          }
        } else {
          g.fillStyle = "#000";
          g.fillRect(x + 8, 6, 240, 50);
        }
        // an awning over the pavement
        if (s.awn) {
          for (let k = 0; k < 12; k++) {
            g.fillStyle = lit ? "#0b0906" : k % 2 ? s.awn : "#efe9dc";
            g.fillRect(x + 6 + k * 20.3, 58, 20.3, 22);
          }
          if (!lit) {
            g.fillStyle = "rgba(0,0,0,0.25)";
            g.fillRect(x + 6, 78, 244, 3);
          }
        }
        const top = 84,
          ox = x + 14,
          ow = 228,
          oh = h - top - 8;
        if (s.kind === "shutter") {
          // a rolled steel shutter, pulled down: ribs, a handle, rust at its foot
          g.fillStyle = lit ? "#030303" : "#9aa0a4";
          g.fillRect(ox, top, ow, oh);
          if (!lit) {
            for (let yy = top; yy < top + oh; yy += 6) {
              g.fillStyle = "rgba(0,0,0,0.2)";
              g.fillRect(ox, yy + 4, ow, 2);
              g.fillStyle = "rgba(255,255,255,0.18)";
              g.fillRect(ox, yy, ow, 1);
            }
            g.fillStyle = "#4b4f52";
            g.fillRect(ox + ow / 2 - 14, top + oh - 22, 28, 6);
            const rust = g.createLinearGradient(0, top + oh - 40, 0, top + oh);
            rust.addColorStop(0, "rgba(120,70,30,0)");
            rust.addColorStop(1, "rgba(120,70,30,0.4)");
            g.fillStyle = rust;
            g.fillRect(ox, top + oh - 40, ow, 40);
          }
        } else {
          // the inside, lit warm or white; the rolled shutter's box on top
          g.fillStyle = lit ? "#000" : "#6d6a66";
          g.fillRect(ox, top, ow, 12);
          const gi = g.createLinearGradient(0, top + 12, 0, h);
          gi.addColorStop(0, lit ? (s.kind === "glass" ? "#ffffff" : "#ffe2b4") : s.in0);
          gi.addColorStop(1, lit ? (s.kind === "glass" ? "#c9d2da" : "#a87d4e") : s.in1);
          g.fillStyle = gi;
          g.fillRect(ox, top + 12, ow, oh - 12);
          const dim = lit ? 0.9 : 1;
          g.globalAlpha = dim;
          if (s.shelves || s.kind === "glass") {
            // shelves of goods at the back
            for (let r = 0; r < 3; r++) {
              g.fillStyle = "#8f8f8a";
              g.fillRect(ox + 10, top + 44 + r * 34, ow - 20, 3);
              if (s.shelves || s.cross)
                for (let k = 0; k < 14; k++) {
                  g.fillStyle = ["#e6c27a", "#d1553f", "#5b8fb9", "#6fae6a", "#f0e6d2", "#ffffff"][(k * 5 + r * 3 + b) % 6];
                  g.fillRect(ox + 14 + k * 14.6, top + 24 + r * 34, 10, 20);
                }
            }
          }
          if (s.dolls)
            for (const dx of [50, 114, 178]) {
              // mannequins in the window
              g.fillStyle = ["#b23b3b", "#2f4f7f", "#d9c9a8"][(dx / 64) | 0];
              g.fillRect(ox + dx - 12, top + 52, 24, 58);
              g.fillStyle = "#e7d2bd";
              g.beginPath();
              g.arc(ox + dx, top + 40, 9, 0, 7);
              g.fill();
              g.fillStyle = "#3a3a3a";
              g.fillRect(ox + dx - 9, top + 110, 18, 42);
            }
          if (s.kind === "open" && !s.tyres && !s.shelves) {
            // low tables and stools just inside, a counter at the back
            g.fillStyle = "#5a4634";
            g.fillRect(ox + 130, top + 50, 90, 46);
            g.fillStyle = "#d9d2c4";
            g.fillRect(ox + 136, top + 26, 78, 22); // the menu board
            for (const tx of [26, 84]) {
              g.fillStyle = "#b9b3a6";
              g.fillRect(ox + tx, top + 118, 40, 5);
              g.fillRect(ox + tx + 18, top + 123, 4, 28);
              g.fillStyle = "#c7302b";
              g.fillRect(ox + tx - 12, top + 136, 12, 16);
              g.fillRect(ox + tx + 40, top + 136, 12, 16);
            }
          }
          if (s.stall) {
            // the cook's steel stall on the pavement's edge: glass case, pots
            g.fillStyle = "#c9ced1";
            g.fillRect(ox + 4, top + 74, 96, 82);
            g.fillStyle = "rgba(190,220,235,0.7)";
            g.fillRect(ox + 8, top + 44, 88, 30);
            g.fillStyle = "#8a8f92";
            g.beginPath();
            g.ellipse(ox + 30, top + 74, 16, 6, 0, 0, 7);
            g.ellipse(ox + 70, top + 74, 16, 6, 0, 0, 7);
            g.fill();
          }
          if (s.tyres) {
            for (let k = 0; k < 4; k++) {
              g.strokeStyle = "#0f0f0f";
              g.lineWidth = 9;
              g.beginPath();
              g.ellipse(ox + 40, top + 140 - k * 14, 24, 7, 0, 0, 7);
              g.stroke();
            }
            g.fillStyle = "#b3261e"; // a tool chest
            g.fillRect(ox + 150, top + 96, 56, 60);
            g.fillStyle = "#1d1d1d";
            for (let k = 0; k < 4; k++) g.fillRect(ox + 154, top + 104 + k * 13, 48, 2);
          }
          g.globalAlpha = 1;
          if (s.kind === "glass") {
            // the shop window: aluminium frame, a double door, a sky reflection
            g.fillStyle = lit ? "#111" : "#b9bec2";
            g.fillRect(ox, top + 12, ow, 4);
            g.fillRect(ox + ow / 2 - 2, top + 12, 4, oh - 12);
            g.fillRect(ox + ow / 4, top + 12, 3, oh - 12);
            g.fillRect(ox + (ow * 3) / 4, top + 12, 3, oh - 12);
            if (!lit) {
              g.fillStyle = "rgba(255,255,255,0.14)";
              g.beginPath();
              g.moveTo(ox, top + 30);
              g.lineTo(ox + ow, top + 12);
              g.lineTo(ox + ow, top + 60);
              g.lineTo(ox, top + 96);
              g.fill();
            }
          }
        }
        // the party walls and the step
        g.fillStyle = lit ? "#000000" : "#cfc8bd";
        g.fillRect(x, 0, 6, h);
        g.fillRect(x + 250, 0, 6, h);
        g.fillStyle = lit ? "#000000" : "#a9a49a";
        g.fillRect(x, h - 8, 256, 8);
      });
    });
    t.repeat.set(1 / 4, 1); // the wall's uvs count four bays a unit, the strip holds sixteen
    return t;
  };
  // a hall (a church's nave, a pagoda, a school's or a ministry's front): plain plaster with a plinth and a cornice, one
  // tall arched window a bay; the wall takes it once over its whole height
  const hallFacade = () => {
    const t = canvasTex(512, 512, (g, w, h) => {
      g.fillStyle = "#ffffff";
      g.fillRect(0, 0, w, h);
      weather(g, 0, 0, w, h);
      g.fillStyle = "#e3ded3";
      g.fillRect(0, 0, w, 34); // the cornice
      g.fillStyle = "#cfc9bd";
      g.fillRect(0, h - 46, w, 46); // the plinth
      for (const x of [128, 384]) {
        g.fillStyle = "#d9d3c6"; // the surround
        g.beginPath();
        g.moveTo(x - 62, h - 80);
        g.lineTo(x - 62, 190);
        g.arc(x, 190, 62, Math.PI, 0);
        g.lineTo(x + 62, h - 80);
        g.fill();
        const gl = g.createLinearGradient(0, 120, 0, h - 90);
        gl.addColorStop(0, "#7f97aa");
        gl.addColorStop(1, "#34424d");
        g.fillStyle = gl;
        g.beginPath();
        g.moveTo(x - 48, h - 92);
        g.lineTo(x - 48, 190);
        g.arc(x, 190, 48, Math.PI, 0);
        g.lineTo(x + 48, h - 92);
        g.fill();
        g.fillStyle = "#e3ded3"; // the mullions
        g.fillRect(x - 2, 142, 4, h - 234);
        g.fillRect(x - 48, 250, 96, 4);
      }
    });
    t.repeat.set(0.5, 1); // a unit of u is 4 m: the two windows take 8 m
    return t;
  };
  // an apartment or office block: banded floors with two windows a bay, four bays each its own
  const blockFacade = () => {
    const t = canvasTex(1024, 212, (g) => {
      for (let b = 0; b < 4; b++) {
        const w = 256,
          h = 212;
        g.save();
        g.translate(b * 256, 0);
        g.fillStyle = "#ffffff";
        g.fillRect(0, 0, w, h);
        weather(g, 0, 0, w, h);
        g.fillStyle = "#d8d4cc";
        g.fillRect(0, h - 22, w, 22);
        for (const x of [22, 136]) {
          g.fillStyle = "#c4bdb2";
          g.fillRect(x - 4, 36, 106, 120);
          const gl = g.createLinearGradient(0, 40, 0, 152);
          gl.addColorStop(0, "#8ea7ba");
          gl.addColorStop(1, "#3f4d58");
          g.fillStyle = gl;
          g.fillRect(x, 40, 98, 112);
          g.fillStyle = "#d9d4cc";
          g.fillRect(x + 47, 40, 4, 112);
          if (b === 1) {
            g.fillStyle = "#e4dcc8"; // a curtain
            g.fillRect(x + 2, 42, 40, 108);
          }
          if (b === 3) g.fillRect(x, 92, 98, 4);
        }
        if (b === 1 || b === 2) acUnit(g, b === 1 ? 104 : 6, 158);
        if (b === 2) {
          g.fillStyle = "#2a2b2e"; // a balcony rail across the bay
          g.fillRect(8, 128, w - 16, 3);
          for (let x = 12; x < w - 10; x += 11) g.fillRect(x, 128, 2, 30);
          plants(g, 8, 132, w - 16);
        }
        g.restore();
      }
    });
    t.repeat.set(1 / 4, 1);
    return t;
  };
  // a tower's curtain wall: tinted glass panels on aluminium mullions, a spandrel band each floor
  const glassFacade = () =>
    canvasTex(256, 212, (g, w, h) => {
      const gl = g.createLinearGradient(0, 0, w, h);
      // (pale blue: the towers by the Hàn are light glass and white, not dark blocks)
      gl.addColorStop(0, "#b3cbdb");
      gl.addColorStop(0.55, "#7fa2b9");
      gl.addColorStop(1, "#98b8cb");
      g.fillStyle = gl;
      g.fillRect(0, 0, w, h);
      g.fillStyle = "#e9edef"; // the floor's white band
      g.fillRect(0, h - 26, w, 26);
      g.fillStyle = "#b9c3ca";
      for (let x = 0; x <= w; x += 64) g.fillRect(x - 2, 0, 4, h);
      g.fillRect(0, h - 28, w, 3);
      g.fillStyle = "#ffffff22"; // a sky reflection across the panes
      g.beginPath();
      g.moveTo(0, h * 0.15);
      g.lineTo(w, 0);
      g.lineTo(w, h * 0.3);
      g.lineTo(0, h * 0.5);
      g.fill();
    });
  /** Lit windows by night for a facade tile: `cols` × `rows` bays and floors, each with its own windows on or off
   * (`wins`: the tile's windows in a 128 × 106 cell), so a street does not light up in one pattern. */
  const litTex = (cols, rows, wins, prob, palette) => {
    const t = canvasTex(cols * 128, rows * 106, (g, w, h) => {
      g.fillStyle = "#000";
      g.fillRect(0, 0, w, h);
      for (let r = 0; r < rows; r++)
        for (let c = 0; c < cols; c++)
          for (const [x, y, ww, wh] of wins) {
            if (rnd() > prob) continue;
            const col = palette[Math.floor(rnd() * palette.length)];
            const gr = g.createLinearGradient(0, r * 106 + y, 0, r * 106 + y + wh);
            gr.addColorStop(0, col);
            gr.addColorStop(1, col + "aa"); // dimmer towards the sill: curtains, furniture
            g.fillStyle = gr;
            g.fillRect(c * 128 + x, r * 106 + y, ww, wh);
          }
    });
    t.repeat.set(1 / cols, 1 / rows);
    return t;
  };
  /** A soft round glow, for the lamps' halos and their pools of light on the ground. */
  const glowTex = () => {
    const t = canvasTex(128, 128, (g) => {
      const gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
      gr.addColorStop(0, "rgba(255,255,255,1)");
      gr.addColorStop(0.25, "rgba(255,255,255,0.45)");
      gr.addColorStop(1, "rgba(255,255,255,0)");
      g.fillStyle = gr;
      g.fillRect(0, 0, 128, 128);
    });
    t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping;
    return t;
  };
  /** The city's lights on the river by night: streaks of gold, white, blue and pink drawn out along the water. */
  // The lights of the far bank on the water by night, where the river is not a mirror (stepCity): columns of light
  // drawn out across the river, each broken by the ripples into soft dashes that widen and fade away from the light.
  const riverTex = () => {
    const t = canvasTex(1024, 1024, (g) => {
      g.fillStyle = "#000";
      g.fillRect(0, 0, 1024, 1024);
      g.globalCompositeOperation = "lighter";
      const cols = ["255,196,96", "255,236,200", "90,150,255", "255,96,170", "255,170,60", "120,220,255", "255,214,150", "255,226,180"];
      for (let k = 0; k < 170; k++) {
        const x = rnd() * 1024,
          y = rnd() * 1024,
          L = 70 + rnd() * 260,
          c = cols[Math.floor(rnd() * cols.length)],
          a0 = 0.25 + rnd() * 0.5,
          w0 = 5 + rnd() * 9;
        for (let d = 0; d < L; d += 3.5 + rnd() * 3.5) {
          const f = d / L,
            rx = w0 * (0.7 + f * 1.3) * (0.6 + rnd() * 0.8),
            ry = 1.6 + rnd() * 1.4,
            cx = x + Math.sin((y + d) * 0.21) * 3 + (rnd() - 0.5) * 5,
            a = a0 * (1 - f) ** 1.3 * (0.45 + rnd() * 0.55);
          // (drawn three times, so that a dash over the canvas's edge comes round: the texture repeats)
          for (const oy of [-1024, 0, 1024])
            for (const ox of [-1024, 0, 1024]) {
              const px = cx + ox,
                py = ((y + d) % 1024) + oy;
              if (px < -40 || px > 1064 || py < -8 || py > 1032) continue;
              g.save();
              g.translate(px, py);
              g.scale(rx, ry);
              const gr = g.createRadialGradient(0, 0, 0, 0, 0, 1);
              gr.addColorStop(0, `rgba(${c},${a})`);
              gr.addColorStop(1, `rgba(${c},0)`);
              g.fillStyle = gr;
              g.fillRect(-1, -1, 2, 2);
              g.restore();
            }
        }
      }
    });
    t.repeat.set(1 / 110, 1 / 380); // the uvs are metres: drawn out across the river
    return t;
  };
  const roofTex = () =>
    canvasTex(128, 128, (g, w, h) => {
      g.fillStyle = "#ffffff";
      g.fillRect(0, 0, w, h);
      for (let i = 0; i < 400; i++) {
        g.fillStyle = `rgba(0,0,0,${0.03 + rnd() * 0.05})`;
        g.fillRect(rnd() * w, rnd() * h, 2 + rnd() * 6, 2 + rnd() * 6);
      }
    });

  // ---------- geometry ----------
  /** Arrays of one merged mesh: positions, normals, uvs, colours, by material name. */
  const bucket = () => ({ p: [], n: [], u: [], c: [] });
  // a building's tint: plaster colours of Da Nang's streets for shophouses and blocks, cool greys for towers
  const PLASTER = [0xf3efe6, 0xefe2c2, 0xe9d49a, 0xf1dcc8, 0xdde6ea, 0xe7efe0, 0xf6f4ee, 0xe3c9a8, 0xd8dde3, 0xf0e4d0];
  const PODIUM = new THREE.Color(0xdcd6ca);
  /** The trades of the shopfront strip that stand open to the street (shopGround's `kind: "open"`). */
  const OPEN_SHOP = new Set([0, 4, 6, 8, 10, 12, 15]);
  const TOWER = [0xdfe6ea, 0xc9d3da, 0xe8ebec, 0xbfcbd3];
  const quadWall = (B, a, b, y0, y1, u0, u1, v0, v1, col, shade) => {
    // two triangles of a wall from a to b (x, z), y0 to y1, facing out (the ring is counter-clockwise seen from above)
    const dx = b[0] - a[0],
      dz = b[1] - a[1],
      L = Math.hypot(dx, dz) || 1,
      nx = -dz / L,
      nz = dx / L;
    const P = [
      [a[0], y0, a[1]],
      [b[0], y0, b[1]],
      [b[0], y1, b[1]],
      [a[0], y1, a[1]],
    ];
    const U = [
      [u0, v0],
      [u1, v0],
      [u1, v1],
      [u0, v1],
    ];
    for (const i of [0, 1, 2, 0, 2, 3]) {
      B.p.push(...P[i]);
      B.n.push(nx, 0, nz);
      B.u.push(...U[i]);
      const k = P[i][1] === y0 ? shade : 1; // the foot of a wall a little darker: contact shadow
      B.c.push(col.r * k, col.g * k, col.b * k);
    }
  };
  const area = (pts) => {
    let s = 0;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i],
        b = pts[(i + 1) % pts.length];
      s += a[0] * b[1] - b[0] * a[1];
    }
    return s / 2;
  };
  function cityApply() {
    if (!WK.lay?.city) {
      if (CITY.group) CITY.group.removeFromParent();
      return;
    }
    if (!CITY.data) {
      CITY.loading ??= load().then(() => o.T_CUR && WK.lay?.city && cityApply(), (e) => console.warn("city", e));
      return;
    }
    // the office's own footprint (rooms, its street, the buildings across it), where the city leaves room
    o.world.updateMatrixWorld(true);
    const bb = new THREE.Box3().setFromObject(o.world),
      key = [bb.min.x, bb.max.x, bb.min.z, bb.max.z].map((v) => v.toFixed(0)).join();
    if (CITY.group && CITY.key === key) {
      if (!CITY.group.parent) scene.add(CITY.group);
      return;
    }
    CITY.group?.removeFromParent();
    CITY.key = key;
    const cx = (bb.min.x + bb.max.x) / 2,
      cz = (bb.min.z + bb.max.z) / 2;
    // pack metres to the office's: north is the office's +x, east its +z (the office faces the river)
    const toO = ([e, n]) => [n - HQ.n + cx, e - HQ.e + cz];
    const M = 3,
      inside = ([x, z]) => x > bb.min.x - M && x < bb.max.x + M && z > bb.min.z - M && z < bb.max.z + M;
    const g = new THREE.Group();
    g.name = "city";
    const D = CITY.data;
    // the walkable extent: the play area round the office, a 1 m collision grid over it
    const ext = D.man.bbox,
      ex = ((ext.e - ext.w) * 111320 * Math.cos((D.man.origin.lat * Math.PI) / 180)) / 2,
      ez = ((ext.n - ext.s) * 110540) / 2,
      c0 = toO([-ex, -ez]),
      c1 = toO([ex, ez]);
    HIT.x0 = Math.floor(Math.min(c0[0], c1[0]));
    HIT.z0 = Math.floor(Math.min(c0[1], c1[1]));
    HIT.nx = Math.ceil(Math.abs(c1[0] - c0[0])) + 1;
    HIT.nz = Math.ceil(Math.abs(c1[1] - c0[1])) + 1;
    HIT.grid = new Uint8Array(HIT.nx * HIT.nz);
    CITY.llToO = toO; // the pack's metres (x east, z north) to the scene's, for the checks
    CITY.bounds = { x0: HIT.x0 + 2, z0: HIT.z0 + 2, x1: HIT.x0 + HIT.nx - 2, z1: HIT.z0 + HIT.nz - 2 };
    for (const w of D.water) hitFill(w.map(toO));
    // The piers out over the river, from their mapped outlines (landmarks.js): the Love Bridge on the east bank, by the
    // Carp-Dragon, with its heart posts; the half-moon pier on the west bank. Their decks are walkable.
    NIGHT.extra = [];
    {
      const carpM = D.marks.find((m) => /Ca Chep|Cá Chép/i.test(m.name)),
        carp = carpM && toO([carpM.x, carpM.z]),
        decks = [];
      CITY.piers = [];
      for (const p of D.piers ?? []) {
        const pts = p.pts.map(toO),
          cx = pts.reduce((t, q2) => t + q2[0], 0) / pts.length,
          cz = pts.reduce((t, q2) => t + q2[1], 0) / pts.length,
          love = !p.n && !!carp && Math.hypot(cx - carp[0], cz - carp[1]) < 150;
        if (inside([cx, cz])) continue;
        const pier = buildPier(pts, G0 + 0.2, gridHit, love);
        g.add(pier);
        NIGHT.extra.push(...pier.userData.glow);
        decks.push(pts);
        if (love) {
          CITY.pier = [cx, cz];
          // the yachts moored along it (satellite pictures): smaller white boats, on the water to either side
          let far = 0,
            ax = 1,
            az = 0;
          for (const a of pts) for (const b of pts) if (Math.hypot(b[0] - a[0], b[1] - a[1]) > far) ((far = Math.hypot(b[0] - a[0], b[1] - a[1])), (ax = (b[0] - a[0]) / far), (az = (b[1] - a[1]) / far));
          CITY.yachts = 0;
          for (const [al, sd] of [
            [-0.2, 1],
            [0.15, -1],
            [0.3, 1],
          ]) {
            const bx = cx + ax * far * al - az * 11 * sd,
              bz = cz + az * far * al + ax * 11 * sd;
            if (!gridHit(bx, bz) || pts.some((q2) => Math.hypot(q2[0] - bx, q2[1] - bz) < 4)) continue; // on open water only
            const yacht = buildBoat();
            yacht.scale.setScalar(0.55);
            yacht.position.set(bx, G0 + 0.08, bz);
            yacht.rotation.y = Math.atan2(ax, az);
            g.add(yacht);
            NIGHT.extra.push(...yacht.userData.glow);
            CITY.yachts++;
          }
        }
        CITY.piers.push({ name: p.n ?? (love ? "Cầu Tình Yêu" : ""), x: cx, z: cz, pts, posts: pier.userData.posts });
      }
      // The tour boats' landing, where OSM maps the ferry terminal: a pontoon on the nearest water, a boat moored at
      // it and two more lying out in the river.
      const ferry = D.marks.find((m) => m.kind === "ferry_terminal");
      if (ferry) {
        const [fx, fz] = toO([ferry.x, ferry.z]);
        let best = null;
        for (let k = 0; k < 16 && !inside([fx, fz]); k++) {
          const dx = Math.cos((k / 16) * Math.PI * 2),
            dz = Math.sin((k / 16) * Math.PI * 2);
          for (let d = 2; d < 90; d += 1)
            if (gridHit(fx + dx * d, fz + dz * d)) {
              if (!best || d < best.d) best = { d, dx, dz };
              break;
            }
        }
        if (best) {
          const { d, dx, dz } = best,
            yaw = Math.atan2(-dz, dx), // local +x out over the water
            px = fx + dx * (d + 3.5),
            pz = fz + dz * (d + 3.5);
          const pontoon = new THREE.Mesh(new THREE.BoxGeometry(7, 0.7, 20), new THREE.MeshStandardMaterial({ color: 0x8d9296, roughness: 0.8, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -16 }));
          pontoon.position.set(px, G0 + 0.05, pz);
          pontoon.rotation.y = yaw;
          g.add(pontoon);
          {
            // the landing's own: mooring piles at its corners, a gangway to the bank, a ticket booth under a red roof
            const steelM = new THREE.MeshStandardMaterial({ color: 0x4a5560, roughness: 0.6, metalness: 0.4 }),
              L3 = new THREE.Group();
            L3.position.set(px, G0, pz);
            L3.rotation.y = yaw;
            for (const lx of [-3.2, 3.2])
              for (const lz of [-9.5, 9.5]) {
                const pile = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 4.4, 8), steelM);
                pile.position.set(lx, 0.6, lz);
                L3.add(pile);
              }
            const gang = new THREE.Mesh(new THREE.BoxGeometry(6.5, 0.12, 2), new THREE.MeshStandardMaterial({ color: 0x9a7a52, roughness: 0.9 }));
            gang.position.set(-6, 0.42, 0);
            const booth = new THREE.Mesh(new THREE.BoxGeometry(2.4, 2.4, 3), new THREE.MeshStandardMaterial({ color: 0xf2f1ec, roughness: 0.7 })),
              win = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.9, 1.8), new THREE.MeshStandardMaterial({ color: 0x1c2f44, roughness: 0.2 })),
              roof = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.16, 3.8), new THREE.MeshStandardMaterial({ color: 0xb3261e, roughness: 0.6 }));
            booth.position.set(-1.8, 1.6, -6.5);
            win.position.set(-0.58, 1.9, -6.5);
            roof.position.set(-1.6, 2.9, -6.5);
            L3.add(gang, booth, win, roof);
            for (const lz of [-10, 10]) {
              const rl = new THREE.Mesh(new THREE.BoxGeometry(7, 0.06, 0.06), steelM);
              rl.position.set(0, 1.45, lz);
              L3.add(rl);
            }
            g.add(L3);
          }
          decks.push([[-3.5, -10], [3.5, -10], [3.5, 10], [-3.5, 10]].map(([lx, lz]) => [px + dx * lx - dz * lz, pz + dz * lx + dx * lz]));
          CITY.boats = [];
          for (const [out, along] of [
            [10, 0],
            [70, -60],
            [95, 80],
          ]) {
            const bx = fx + dx * (d + out) - dz * along,
              bz = fz + dz * (d + out) + dx * along;
            if (!gridHit(bx, bz)) continue; // (water is what the grid holds so far)
            const boat = buildBoat();
            if (along) {
              // out in the river it cruises: up and down along the bank, 300 m each way at most, as far as there is water
              // (under the bridges' middles, where the decks are high)
              let lo = 0,
                hi = 0;
              while (hi < 300 && gridHit(bx - dz * (hi + 30), bz + dx * (hi + 30))) hi += 10;
              while (lo > -300 && gridHit(bx - dz * (lo - 30), bz + dx * (lo - 30))) lo -= 10;
              if (hi - lo > 60) (CITY.cruise ??= []).push({ boat, x: bx, z: bz, ax: -dz, az: dx, lo, hi, yaw: Math.atan2(-dz, dx), at: along });
            }
            boat.position.set(bx, G0 + 0.1, bz);
            boat.rotation.y = Math.atan2(-dz, dx) + (along ? 0.15 : 0); // along the bank
            g.add(boat);
            NIGHT.extra.push(...boat.userData.glow);
            CITY.boats.push([bx, bz]);
          }
          CITY.landing = [px, pz];
        }
      }
      for (const pts of decks) hitFill(pts, 0); // (after all are built: a pier's rails stand where its edge is over water)
      if (carp) {
        // where OSM maps it, facing the river; on its round plinth of dark stone with the name cut in it (photographs)
        const PH = 4.6,
          name = canvasTex(1024, 256, (c2) => {
            c2.fillStyle = "#4a443e";
            c2.fillRect(0, 0, 1024, 256);
            for (let r = 0; r < 8; r++)
              for (let k = 0; k < 17; k++) {
                c2.fillStyle = ["#4f4942", "#453f39", "#57504a", "#3f3a35"][(r * 5 + k * 3) % 4];
                c2.fillRect(k * 64 - (r % 2 ? 32 : 0) + 1, r * 32 + 1, 62, 30);
              }
            c2.fillStyle = "#f1ede2";
            c2.textAlign = "center";
            for (const x of [256, 768]) {
              c2.font = "italic bold 44px serif";
              c2.fillText("Cá chép hóa Rồng", x, 118);
              c2.font = "bold 26px serif";
              c2.fillText("ĐÀ NẴNG - VIỆT NAM", x, 160);
            }
          }),
          stone = new THREE.MeshStandardMaterial({ map: name, roughness: 0.85 }),
          cap = new THREE.MeshStandardMaterial({ color: 0xd9d6cd, roughness: 0.6 });
        name.repeat.set(1, 1);
        const drum = new THREE.Mesh(new THREE.CylinderGeometry(3.3, 3.5, PH, 32), stone);
        drum.position.set(carp[0], G0 + PH / 2, carp[1]);
        drum.rotation.y = Math.PI / 2;
        const top = new THREE.Mesh(new THREE.CylinderGeometry(3.7, 3.4, 0.7, 32), cap);
        top.position.set(carp[0], G0 + PH + 0.35, carp[1]);
        drum.castShadow = top.castShadow = true;
        g.add(drum, top, buildCarp((CITY.carpAt = carp), Math.PI, G0 + PH + 0.6));
        hitFill([0, 1, 2, 3, 4, 5, 6, 7].map((k) => [carp[0] + Math.cos(k * 0.785) * 3.6, carp[1] + Math.sin(k * 0.785) * 3.6]));
      }
    }
    // ground: the whole area paved, the river and the parks over it
    const span = 4200;
    const ground = (CITY.ground = new THREE.Mesh(new THREE.PlaneGeometry(span, span).rotateX(-Math.PI / 2), o.realMat("pavement", span, span)));
    ground.userData.span = span;
    ground.position.set(cx, G0 - 0.02, cz);
    ground.receiveShadow = true;
    g.add(ground);
    const flatShapes = (rings, y, mat) => {
      const geos = [];
      for (const ring of rings) {
        const pts = ring.map(toO);
        if (pts.length < 3) continue;
        const sh = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)));
        geos.push(new THREE.ShapeGeometry(sh).rotateX(-Math.PI / 2).translate(0, y, 0));
      }
      if (!geos.length) return;
      const m = new THREE.Mesh(mergeGeos(geos), mat);
      m.receiveShadow = true;
      g.add(m);
      return m;
    };
    // The water and the parks lie 3 cm over the paved ground: from a few hundred metres the depth buffer cannot tell them
    // apart, and the paving showed through the river in blocks (found 2026-11-24). They win the depth test by an offset.
    const OVER = { polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8 };
    // the river: deep green-blue, glossy, set below the banks
    const waterTex = riverTex();
    // the river's surface: small waves as a normal map (sums of whole-number sines, so it tiles), drifting (stepCity)
    const ripples = canvasTex(256, 256, (c2) => {
      const img = c2.createImageData(256, 256),
        W = [
          [2, 1, 1],
          [-1, 3, 0.8],
          [5, 3, 0.4],
          [3, -7, 0.3],
          [11, 4, 0.12],
          [-8, 9, 0.1],
        ];
      for (let y = 0; y < 256; y++)
        for (let x = 0; x < 256; x++) {
          let dx = 0,
            dy = 0;
          for (const [fx, fy, amp] of W) {
            const c = Math.cos(((x * fx + y * fy) / 256) * Math.PI * 2) * amp;
            dx += c * fx;
            dy += c * fy;
          }
          const k = (y * 256 + x) * 4,
            n = Math.hypot(dx * 0.09, dy * 0.09, 1);
          img.data[k] = 128 - ((dx * 0.09) / n) * 127;
          img.data[k + 1] = 128 - ((dy * 0.09) / n) * 127;
          img.data[k + 2] = (1 / n) * 255;
          img.data[k + 3] = 255;
        }
      c2.putImageData(img, 0, 0);
    });
    ripples.colorSpace = THREE.NoColorSpace;
    ripples.repeat.set(1 / 31, 1 / 31); // the uvs are metres
    CITY.ripples = ripples;
    const waterM = new THREE.MeshPhysicalMaterial({ color: 0x1f4b56, roughness: 0.3, metalness: 0.0, specularIntensity: 0.1, normalMap: ripples, normalScale: new THREE.Vector2(0.4, 0.4), clearcoat: 0.18, clearcoatRoughness: 0.15, envMapIntensity: 0.08, emissive: 0xffffff, emissiveMap: waterTex, emissiveIntensity: 0, ...OVER });
    CITY.water = flatShapes(D.water, G0 + 0.012, waterM); // over the paved ground plane (below it, the plane hid the river)
    // The river as a mirror (quality level 0, the player near the water; stepCity): the scene drawn once more from
    // under the surface, rippled, weighed by the angle of view over the water's own green. Elsewhere the plain water.
    // ponytail: one more draw of the city, 6 to 8 ms in Chrome on the M2 whatever its size or what is hidden (measured
    // 2026-11-24: the 16,000 buildings' vertices): 60 frames a second become about 45 at the river. It rests for five
    // minutes when frames run long. So it is drawn again only when the camera has moved, every fourth frame (stepCity).
    // Cells for the buildings did not help: the mirror looks at the far bank, and more draw calls cost more.
    {
      const geos = [],
        near = [];
      for (const ring of D.water) {
        const pts = ring.map(toO);
        if (pts.length < 3) continue;
        geos.push(new THREE.ShapeGeometry(new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)))));
        // points along the banks every 60 m or so (a bank is often one long edge)
        pts.forEach((a, i) => {
          const b = pts[(i + 1) % pts.length],
            n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 60);
          for (let k = 0; k < n; k++) near.push([a[0] + ((b[0] - a[0]) * k) / n, a[1] + ((b[1] - a[1]) * k) / n]);
        });
      }
      CITY.mirror = null;
      if (geos.length) {
        const mirror = new Reflector(mergeGeos(geos), {
          multisample: 0,
          textureWidth: 1024,
          textureHeight: 512,
          shader: {
            name: "RiverMirror",
            uniforms: {
              color: { value: null },
              tDiffuse: { value: null },
              textureMatrix: { value: null },
              time: { value: 0 },
              deep: { value: new THREE.Color(0x163a44) },
              fogColor: { value: new THREE.Color() },
              fogNear: { value: 1 },
              fogFar: { value: 2000 },
            },
            vertexShader: `uniform mat4 textureMatrix; varying vec4 vUv; varying vec3 vW;
              void main() { vUv = textureMatrix * vec4(position, 1.0); vW = (modelMatrix * vec4(position, 1.0)).xyz; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
            fragmentShader: `uniform sampler2D tDiffuse; uniform vec3 deep; uniform vec3 fogColor; uniform float fogNear; uniform float fogFar; uniform float time;
              varying vec4 vUv; varying vec3 vW;
              void main() {
                vec2 rip = vec2(sin(vW.x * 0.9 + time * 1.3) + sin(vW.z * 1.7 - time * 0.9), cos(vW.z * 0.8 + time * 1.1) + sin(vW.x * 2.1 + time * 0.7));
                vec3 toEye = cameraPosition - vW; float dist = length(toEye);
                vec4 uv = vUv; uv.xy += rip * 0.0025 * uv.w * min(1.0, 50.0 / dist); // far ripples are finer than a pixel: they only shimmer
                vec3 refl = texture2DProj(tDiffuse, uv).rgb;
                float fres = 0.1 + 0.9 * pow(1.0 - max(toEye.y / dist, 0.0), 4.0);
                vec3 col = mix(deep, refl, fres);
                col = mix(col, fogColor, smoothstep(fogNear, fogFar, dist));
                gl_FragColor = vec4(col, 1.0);
                #include <tonemapping_fragment>
                #include <colorspace_fragment>
              }`,
          },
        });
        Object.assign(mirror.material, OVER);
        mirror.rotation.x = -Math.PI / 2;
        mirror.position.y = G0 + 0.012;
        mirror.visible = false;
        // drawn once a frame by stepCity, not by the mirror's own hook: the passes of the post-processing draw the scene
        // again, and each of them would draw the reflection again
        const draw = mirror.onBeforeRender;
        mirror.onBeforeRender = () => {};
        mirror.userData.draw = (...a) => {
          // without the street's small things and the traffic: they are half of the draw and do not read in rippled water
          // nor the flat ground and streets, which a river never shows from the bank
          // nor the office and the people in it, behind its walls
          const hide = [CITY.fine, CITY.ground, CITY.roadMesh, CITY.walkMesh, o.world].filter((ob) => ob?.visible);
          for (const ob of hide) ob.visible = false;
          draw.apply(mirror, a);
          for (const ob of hide) ob.visible = true;
        };
        mirror.userData.near = near;
        g.add((CITY.mirror = mirror));
      }
    }
    flatShapes(D.green, G0 + 0.02, new THREE.MeshStandardMaterial({ color: 0x5f8546, roughness: 0.95, ...OVER }));
    // roads: a pavement ribbon under each (the sidewalks and kerbs), the carriageway over it, lane marks on wide ones
    const road = bucket(),
      walk = bucket(),
      mark = bucket(),
      deck = bucket(),
      rail = bucket();
    const white = new THREE.Color(0xffffff);
    const ribbon = (B, pts, w, y, yAt) => {
      let u = 0;
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i],
          b = pts[i + 1],
          dx = b[0] - a[0],
          dz = b[1] - a[1],
          L = Math.hypot(dx, dz);
        if (L < 0.05) continue;
        const nx = (-dz / L) * (w / 2),
          nz = (dx / L) * (w / 2),
          ya = y + (yAt ? yAt(i) : 0),
          yb = y + (yAt ? yAt(i + 1) : 0);
        const P = [
          [a[0] + nx, ya, a[1] + nz],
          [a[0] - nx, ya, a[1] - nz],
          [b[0] - nx, yb, b[1] - nz],
          [b[0] + nx, yb, b[1] + nz],
        ];
        const U = [
          [0, u],
          [w, u],
          [w, u + L],
          [0, u + L],
        ];
        for (const k of [0, 2, 1, 0, 3, 2]) {
          B.p.push(...P[k]);
          B.n.push(0, 1, 0);
          B.u.push(U[k][0], U[k][1]);
          B.c.push(1, 1, 1);
        }
        u += L;
      }
    };
    const piersM = new THREE.MeshStandardMaterial({ color: 0xbdb6a8, roughness: 0.85 });
    CITY.photoWant = { plaster: [piersM], brick: [] };
    CITY.photos = false; // (asked again for this build's materials)
    const wantPhotos = (ob) => (CITY.photoWant.plaster.push(...ob.userData.photo.plaster), CITY.photoWant.brick.push(...ob.userData.photo.brick), ob);
    DECKS = [];
    const bridgeLines = [];
    // A bridge by its tag, or by its name over the water (the Hàn River Bridge's swing span is tagged "movable").
    const isBridge = (r, pts) => r.bridge || (/^Cầu /.test(r.name ?? "") && pts.some(([x, z]) => gridHit(x, z)));
    // A named bridge comes in pieces (two carriageways, spans): one profile for all of them, along the line through
    // its ends, so the deck stays up between the pieces instead of ramping down at each joint.
    const spans = new Map();
    for (const r of D.roads) {
      const pts = r.pts.map(toO);
      if (!r.name || !isBridge(r, pts)) continue;
      const sp = spans.get(r.name) ?? spans.set(r.name, { pts: [] }).get(r.name);
      sp.pts.push(...pts);
      sp.w = Math.max(sp.w ?? 0, r.w);
    }
    for (const sp of spans.values()) {
      // the two points farthest apart give the bridge's line
      let best = 0;
      for (const a of sp.pts)
        for (const b of sp.pts) {
          const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
          if (d > best) (best = d), (sp.a = a), (sp.u = [(b[0] - a[0]) / (d || 1), (b[1] - a[1]) / (d || 1)]);
        }
      sp.len = best;
      sp.rise = (p) => {
        const s = (p[0] - sp.a[0]) * sp.u[0] + (p[1] - sp.a[1]) * sp.u[1];
        return Math.min(8, Math.max(0, Math.min(s, sp.len - s)) * 0.12);
      };
    }
    CITY.spans = Object.fromEntries([...spans].map(([n, sp]) => [n, { a: sp.a, u: sp.u, len: sp.len, w: sp.w }])); // for the checks
    // the crossings of two wide roads: traffic lights stand there, zebra marks cross each arm, the traffic stops on red
    const jKey = (p) => Math.round(p[0]) + "," + Math.round(p[1]),
      JUNC = new Map();
    {
      // where OpenStreetMap maps traffic signals (its nodes are the roads' own points); the signals of one crossing
      // share a phase, and neighbouring crossings alternate
      const sig = new Set(D.signals.map(jKey));
      for (const r of D.roads)
        if (r.w >= 6 && !r.bridge) for (const p of r.pts) if (sig.has(jKey(p))) JUNC.set(jKey(p), (Math.floor(p[0] / 60) + Math.floor(p[1] / 60)) & 1);
      if (!sig.size) {
        // a pack without them: the crossings of two wide roads
        const ends = new Map();
        for (const r of D.roads) if (r.w >= 9 && !r.bridge) for (const p of r.pts) ends.set(jKey(p), (ends.get(jKey(p)) ?? 0) + 1);
        let h = 0;
        for (const [k, n] of ends) if (n >= 2) JUNC.set(k, h++ % 2);
      }
    }
    const CROSS = new Set(D.crossings.map(jKey)); // the pedestrian crossings OSM maps, on the roads' points
    // Where the carriageways lie, on the collision grid's cells: a tree, a lamp or a parked scooter set along one
    // road's kerb must not stand in the road that crosses it (they did, at every junction; seen 2026-11-24).
    const ROADG = new Uint8Array(HIT.nx * HIT.nz);
    for (const r of D.roads) {
      if (r.w < 5) continue;
      const pts = r.pts.map(toO);
      for (let i = 0; i < pts.length - 1; i++) {
        const [ax, az] = pts[i],
          L = Math.hypot(pts[i + 1][0] - ax, pts[i + 1][1] - az) || 1,
          ux = (pts[i + 1][0] - ax) / L,
          uz = (pts[i + 1][1] - az) / L;
        // (half a width past each end: the round of asphalt where roads meet)
        for (let d = -r.w / 2; d <= L + r.w / 2; d += 0.7)
          for (let k = -r.w / 2; k <= r.w / 2; k += 0.7) {
            const ci = Math.floor(ax + ux * d - uz * k - HIT.x0),
              cj = Math.floor(az + uz * d + ux * k - HIT.z0);
            if (ci >= 0 && cj >= 0 && ci < HIT.nx && cj < HIT.nz) ROADG[cj * HIT.nx + ci] = 1;
          }
      }
    }
    const onRoad = (x, z) => {
      const ci = Math.floor(x - HIT.x0),
        cj = Math.floor(z - HIT.z0);
      return ci >= 0 && cj >= 0 && ci < HIT.nx && cj < HIT.nz && ROADG[cj * HIT.nx + ci] === 1;
    };
    // the points where roads meet (a point of two roads or more): lane lines stop short of them
    const MEET = new Map();
    for (const r of D.roads) if (r.w >= 5) for (const p of new Set(r.pts.map(jKey))) MEET.set(p, (MEET.get(p) ?? 0) + 1);
    const JPTS = [...JUNC.keys()].map((k) => toO(k.split(",").map(Number)));
    /**
     * Whether the arm from crossing `j` towards `n` is clear `d` metres out: a wide road's two carriageways cross as
     * two points close together, and marks or a stop line there would lie inside the other one's crossing.
     */
    const armClear = (j, n, d) => {
      const L = Math.hypot(n[0] - j[0], n[1] - j[1]) || 1,
        x = j[0] + ((n[0] - j[0]) / L) * d,
        z = j[1] + ((n[1] - j[1]) / L) * d;
      return !JPTS.some((p) => Math.hypot(p[0] - j[0], p[1] - j[1]) > 2 && Math.hypot(p[0] - x, p[1] - z) < 16);
    };
    for (const r of D.roads) {
      const pts = r.pts.map(toO);
      if (pts.every(inside)) continue;
      if (isBridge(r, pts)) {
        // a bridge: its deck rises from the banks to 8 m over the water, on piers, with a rail each side
        let len = 0;
        const at = [0];
        for (let i = 1; i < pts.length; i++) at.push((len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1])));
        const sp = spans.get(r.name);
        const yAt = (i) => (sp ? sp.rise(pts[i]) : Math.min(8, Math.min(at[i], len - at[i]) * 0.12));
        ribbon(deck, pts, r.w + 2, G0 + 0.05, yAt);
        for (let i = 0; i < pts.length - 1; i++) DECKS.push({ a: pts[i], b: pts[i + 1], r: r.w / 2 + 0.8, ya: yAt(i), yb: yAt(i + 1) });
        bridgeLines.push({ name: r.name ?? "", pts, at, len, yAt, w: r.w });
        for (const s of [-1, 1]) {
          const side = pts.map((p, i) => {
            const q = pts[Math.min(i + 1, pts.length - 1)],
              pr = pts[Math.max(i - 1, 0)],
              dx = q[0] - pr[0],
              dz = q[1] - pr[1],
              L = Math.hypot(dx, dz) || 1;
            return [p[0] + (-dz / L) * (r.w / 2 + 1) * s, p[1] + (dx / L) * (r.w / 2 + 1) * s];
          });
          // the rail follows the deck's slope in 4 m pieces (one level per piece)
          const railC = new THREE.Color(0xd9d4c8);
          for (let i = 0; i < side.length - 1; i++) {
            const [ax, az] = side[i],
              [bx, bz] = side[i + 1],
              n = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / 4));
            for (let k = 0; k < n; k++) {
              const t0 = k / n,
                t1 = (k + 1) / n,
                p0 = [ax + (bx - ax) * t0, az + (bz - az) * t0],
                p1 = [ax + (bx - ax) * t1, az + (bz - az) * t1],
                y0 = G0 + 0.05 + yAt(i) + (yAt(i + 1) - yAt(i)) * ((t0 + t1) / 2);
              quadWall(rail, p0, p1, y0, y0 + 1.1, 0, 1, 0, 1, railC, 0.9);
              quadWall(rail, p1, p0, y0, y0 + 1.1, 0, 1, 0, 1, railC, 0.9);
            }
          }
        }
        // piers every 35 m where the deck is high
        // (not the Dragon Bridge: its four real piers come with the dragon, landmarks.js)
        for (let d = 20; d < len - 20 && !/Rồng/i.test(r.name ?? ""); d += 35) {
          const i = at.findIndex((v) => v >= d),
            p = pts[Math.max(1, i)],
            h = yAt(Math.max(1, i));
          if (h < 3) continue;
          const pier = new THREE.Mesh(o.G.box, piersM);
          pier.scale.set(2.2, h + 1.2, r.w * 0.7);
          pier.position.set(p[0], G0 - 1.1 + (h + 1.2) / 2, p[1]);
          const q = pts[Math.min(i + 1, pts.length - 1)];
          pier.rotation.y = -Math.atan2(q[1] - p[1], q[0] - p[0]);
          g.add(pier);
          // its cap under the girders, and a fender at the water
          for (const [w2, h2, y2] of [
            [3.2, 0.9, G0 + h - 1.45],
            [3.4, 1.0, G0 + 0.3],
          ]) {
            const cap = new THREE.Mesh(o.G.box, piersM);
            cap.scale.set(w2, h2, r.w * 0.86);
            cap.position.set(p[0], y2, p[1]);
            cap.rotation.y = pier.rotation.y;
            g.add(cap);
          }
        }
        continue;
      }
      if (r.cls === "footway" || r.cls === "pedestrian") {
        // a path for people is paved, not asphalt (they lay as black strips across the squares and the riverside walk)
        ribbon(walk, pts, r.w, G0 + 0.03);
        continue;
      }
      ribbon(walk, pts, r.w + (r.w >= 9 ? 7 : 3), G0 + 0.03);
      ribbon(road, pts, r.w, G0 + 0.06);
      // Where roads meet and where one bends, a round of asphalt as wide as the road: the ribbons' square ends left
      // wedges of pavement in the middle of the junctions (seen 2026-11-24).
      for (let i = 0; i < pts.length; i++) {
        const meet = MEET.get(jKey(r.pts[i])) > 1,
          a = pts[i - 1],
          b = pts[i + 1],
          bend = a && b && Math.abs(Math.atan2(b[1] - pts[i][1], b[0] - pts[i][0]) - Math.atan2(pts[i][1] - a[1], pts[i][0] - a[0])) > 0.2;
        if (!meet && !bend) continue;
        const [cx, cz] = pts[i],
          R = r.w / 2;
        for (let k = 0; k < 10; k++) {
          const a0 = (k / 10) * Math.PI * 2,
            a1 = ((k + 1) / 10) * Math.PI * 2;
          // (wound to face up, as the ribbons are)
          for (const [x, z] of [
            [cx, cz],
            [cx + Math.cos(a1) * R, cz + Math.sin(a1) * R],
            [cx + Math.cos(a0) * R, cz + Math.sin(a0) * R],
          ]) {
            road.p.push(x, G0 + 0.06, z);
            road.n.push(0, 1, 0);
            road.u.push(x - cx + R, z - cz);
            road.c.push(1, 1, 1);
          }
        }
      }
      // the pedestrian crossings OSM maps on this road: zebra bars across it at each
      if (r.w >= 5)
        for (let i = 0; i < pts.length; i++) {
          if (!CROSS.has(jKey(r.pts[i]))) continue;
          const a = pts[Math.max(0, i - 1)],
            b = pts[Math.min(pts.length - 1, i + 1)],
            L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1,
            ux = (b[0] - a[0]) / L,
            uz = (b[1] - a[1]) / L;
          for (let k = -r.w / 2 + 0.5; k <= r.w / 2 - 0.5; k += 0.9)
            ribbon(mark, [[pts[i][0] - ux * 1.5 - uz * k, pts[i][1] - uz * 1.5 + ux * k], [pts[i][0] + ux * 1.5 - uz * k, pts[i][1] + uz * 1.5 + ux * k]], 0.45, G0 + 0.076);
        }
      // lane lines: with OSM's lane count, a line between every two lanes (the middle one of a two-way road solid,
      // the others dashed 3 m on, 4 m off); without it, a dashed centre line on the wide roads
      {
        const offs = r.ln > 1 ? [...Array(r.ln - 1)].map((_, k) => [-r.w / 2 + ((k + 1) * r.w) / r.ln, !r.ow && r.ln % 2 === 0 && k + 1 === r.ln / 2]) : r.w >= 9 && !r.ln ? [[0, false]] : [];
        const meets = offs.length ? pts.filter((_, i) => MEET.get(jKey(r.pts[i])) > 1) : [];
        for (const [off, solid] of offs)
          for (let i = 0; i < pts.length - 1; i++) {
            const a = pts[i],
              b = pts[i + 1],
              L = Math.hypot(b[0] - a[0], b[1] - a[1]);
            if (L < 0.5) continue;
            const nx = (-(b[1] - a[1]) / L) * off,
              nz = ((b[0] - a[0]) / L) * off,
              at = (t) => [a[0] + (b[0] - a[0]) * t + nx, a[1] + (b[1] - a[1]) * t + nz];
            // pieces of 3 m (a solid line end to end, a dashed one every 7 m), none within 11 m of a junction
            for (let d = 0; d < L; d += solid ? 3 : 7) {
              const e = Math.min(L, d + 3),
                mx = a[0] + ((b[0] - a[0]) * (d + e)) / 2 / L,
                mz = a[1] + ((b[1] - a[1]) * (d + e)) / 2 / L;
              if (e - d < 1 || meets.some((m) => Math.hypot(m[0] - mx, m[1] - mz) < 11)) continue;
              ribbon(mark, [at(d / L), at(e / L)], solid ? 0.16 : 0.15, G0 + 0.075);
            }
          }
      }
      if (r.w >= 6) {
        // each arm of a crossing: zebra bars 10.5 m out, a stop line on the arriving side behind them
        if (!r.bridge)
          for (let i = 0; i < pts.length; i++) {
            if (!JUNC.has(jKey(r.pts[i]))) continue;
            for (const n of [i - 1, i + 1]) {
              if (!pts[n]) continue;
              const [jx, jz] = pts[i],
                L = Math.hypot(pts[n][0] - jx, pts[n][1] - jz);
              if (L < ZEBRA + 6 || !armClear(pts[i], pts[n], ZEBRA)) continue;
              const ux = (pts[n][0] - jx) / L,
                uz = (pts[n][1] - jz) / L,
                at = (d, k) => [jx + ux * d - uz * k, jz + uz * d + ux * k];
              // (the zebra marks: where OSM maps a crossing; only a pack without them gets them here)
              if (!CROSS.size) for (let k = -r.w / 2 + 0.5; k <= r.w / 2 - 0.5; k += 0.9) ribbon(mark, [at(ZEBRA - 1.5, k), at(ZEBRA + 1.5, k)], 0.45, G0 + 0.076);
              // arriving traffic drives towards the crossing on its right: the side of -k here
              ribbon(mark, [at(ZEBRA + 2.6, -r.w / 4), at(ZEBRA + 2.9, -r.w / 4)], r.w / 2 - 0.4, G0 + 0.076);
            }
          }
      }
    }
    // buildings: shopfront strip, upper floors, roof; towers in glass
    // the named places of OSM (its cafés, hotels, banks, shops, and the named buildings): shown by name near the player
    const POIS = (CITY.pois = D.marks.map((m) => ({ name: m.name, kind: m.kind, x: toO([m.x, m.z])[0], z: toO([m.x, m.z])[1], y: 4.6 })).filter((m) => !inside([m.x, m.z])));
    CITY.poiShown = new Map();
    CITY.kinds = {};
    CITY.rooms = 0;
    const B = { shopG: bucket(), shopU: bucket(), block: bucket(), hall: bucket(), glass: bucket(), roof: bucket() };
    const canopies = [];
    const doorsAt = []; // the towers' entrances: x, z, facing
    CITY.cham = null;
    const bays = []; // the shophouses' ground-floor bays: x, z, facing, trade
    const tanks = [];
    for (const b of D.buildings) {
      let pts = b.pts.map(toO);
      if (pts.length > 2 && pts[0][0] === pts.at(-1)[0] && pts[0][1] === pts.at(-1)[1]) pts = pts.slice(0, -1);
      if (pts.length < 3 || pts.some(inside)) continue;
      if (b.k === "canopy") {
        canopies.push(pts); // APEC park's kite: an open shell one walks under (landmarks.js), not a house
        continue;
      }
      hitFill(pts);
      // counter-clockwise seen from above (in x, z with z down the screen: positive area)
      if (area(pts) < 0) pts.reverse();
      const A = Math.abs(area(pts)),
        kind = b.k, // what OSM says the building is (the pack's kindOf)
        h = kind === "roof" ? Math.min(6, b.h ?? 5) : Math.max(4, b.h ?? (kind === "church" ? 14 : kind === "pagoda" ? 7 : 10));
      seed = Math.abs(b.id % 100000) + 1;
      // public buildings in Vietnam are painted yellow; the cathedral is the pink one; a pagoda is ochre under red tiles
      const civic = kind === "school" || kind === "university" || kind === "hospital" || kind === "public" || kind === "museum",
        holy = kind === "church" || kind === "pagoda",
        tower = !holy && !civic && kind !== "roof" && (h >= 30 || (A > 1500 && h >= 18) || (kind === "hotel" && h >= 16)),
        shop = !tower && !kind && (b.gen || A < 260),
        col = new THREE.Color(
          civic ? 0xf1d78a : kind === "church" ? (/chính tòa|con gà|cathedral/i.test(b.n ?? "") ? 0xf2b3c2 : 0xf3ead8) : kind === "pagoda" ? 0xe9c877 : tower ? TOWER[(rnd() * TOWER.length) | 0] : PLASTER[(rnd() * PLASTER.length) | 0],
        );
      const [bcx, bcz] = pts.reduce((s2, p) => [s2[0] + p[0] / pts.length, s2[1] + p[1] / pts.length], [0, 0]);
      if (b.n) POIS.push({ name: b.n, x: bcx, z: bcz, kind: kind ?? "building", y: Math.min(h + 1.5, 9) });
      if (kind) ((CITY.kinds ??= {})[kind] ??= []).push({ x: bcx, z: bcz, name: b.n ?? kind }); // for the checks
      if (kind === "church") {
        // A church as Da Nang's are built (the pink cathedral of 1923 the model): a pitched tile roof along the nave, and
        // at the front, the end nearest a street, one bell tower with louvred openings, a tall spire and a cross (the
        // cathedral's carries its rooster), white trim at the corners and under the eaves.
        let li = 0,
          ll = 0;
        pts.forEach((p, i) => {
          const q2 = pts[(i + 1) % pts.length],
            d = Math.hypot(q2[0] - p[0], q2[1] - p[1]);
          if (d > ll) ((ll = d), (li = i));
        });
        const q0 = pts[li],
          q1 = pts[(li + 1) % pts.length],
          ax = (q1[0] - q0[0]) / ll,
          az = (q1[1] - q0[1]) / ll,
          along = pts.map((p) => (p[0] - bcx) * ax + (p[1] - bcz) * az),
          across = pts.map((p) => -(p[0] - bcx) * az + (p[1] - bcz) * ax),
          half = (Math.max(...along) - Math.min(...along)) / 2,
          wide = (Math.max(...across) - Math.min(...across)) / 2,
          ends = [1, -1].map((sd) => [bcx + ax * half * sd, bcz + az * half * sd, sd]),
          toRoad = ([x, z]) => Math.min(...D.roads.filter((r) => r.w >= 6).map((r) => Math.min(...r.pts.map((p) => Math.hypot(toO(p)[0] - x, toO(p)[1] - z))))),
          front = toRoad(ends[0]) <= toRoad(ends[1]) ? ends[0] : ends[1],
          yaw = Math.atan2(ax, az),
          rooster = /chính tòa|con gà|cathedral/i.test(b.n ?? ""),
          wallM = new THREE.MeshStandardMaterial({ color: col, roughness: 0.85 }),
          trimM = new THREE.MeshStandardMaterial({ color: 0xfbf6ee, roughness: 0.8 }),
          tileM = new THREE.MeshStandardMaterial({ color: 0x8d4a3a, roughness: 0.8 }),
          darkM = new THREE.MeshStandardMaterial({ color: 0x3a3338, roughness: 0.6 });
        /** A box w (across) × hh × d (along) at `f` metres along the nave from the front and `sd` across, its foot at y. */
        const put = (geo, m, f, sd, y) => {
          const ms = new THREE.Mesh(geo, m);
          ms.position.set(front[0] - ax * front[2] * f - az * sd, G0 + y, front[1] - az * front[2] * f + ax * sd);
          ms.rotation.y = yaw;
          ms.castShadow = true;
          g.add(ms);
          return ms;
        };
        // the nave's roof: a prism along it
        const gable = new THREE.Shape([new THREE.Vector2(-wide - 0.4, 0), new THREE.Vector2(wide + 0.4, 0), new THREE.Vector2(0, wide * 0.75)]);
        put(new THREE.ExtrudeGeometry(gable, { depth: half * 2, bevelEnabled: false }).translate(0, 0, -half), tileM, half, 0, h);
        put(new THREE.BoxGeometry(wide * 2 + 0.5, 0.5, half * 2 + 0.3).translate(0, 0.25, 0), trimM, half, 0, h - 0.5); // the eaves' band
        // the tower at the front, a third of the nave's width
        const tw = Math.max(3.5, Math.min(7, wide * 0.7)),
          th = h + (rooster ? 22 : 12);
        put(new THREE.BoxGeometry(tw, th, tw).translate(0, th / 2, 0), wallM, tw / 2 - 0.6, 0, 0);
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) put(new THREE.BoxGeometry(0.5, th, 0.5).translate((sx * tw) / 2, th / 2, (sz * tw) / 2), trimM, tw / 2 - 0.6, 0, 0); // corner trim
        for (const y of [h + 1, th - 0.6]) put(new THREE.BoxGeometry(tw + 0.7, 0.5, tw + 0.7).translate(0, 0.25, 0), trimM, tw / 2 - 0.6, 0, y); // string courses
        put(new THREE.BoxGeometry(tw * 0.42, 4.2, tw + 0.14).translate(0, 2.1, 0), darkM, tw / 2 - 0.6, 0, th - 6.5); // the belfry's openings, front and back
        put(new THREE.BoxGeometry(tw + 0.14, 4.2, tw * 0.42).translate(0, 2.1, 0), darkM, tw / 2 - 0.6, 0, th - 6.5); // and to the sides
        put(new THREE.BoxGeometry(tw * 0.5, Math.min(5, h * 0.5), 0.3).translate(0, Math.min(5, h * 0.5) / 2, 0), darkM, -0.62, 0, 0); // the door
        put(new THREE.CylinderGeometry(tw * 0.22, tw * 0.22, 0.2, 16).rotateX(Math.PI / 2), trimM, -0.66, 0, Math.min(h - 1.5, 8.5)); // the rose window
        const sp = rooster ? 16 : 9;
        put(new THREE.ConeGeometry(tw * 0.72, sp, 4).rotateY(Math.PI / 4).translate(0, sp / 2, 0), darkM, tw / 2 - 0.6, 0, th);
        put(new THREE.BoxGeometry(0.16, 2.6, 0.16).translate(0, 1.3, 0), darkM, tw / 2 - 0.6, 0, th + sp);
        put(new THREE.BoxGeometry(1.3, 0.16, 0.16).translate(0, 1.7, 0), darkM, tw / 2 - 0.6, 0, th + sp);
        if (rooster) put(new THREE.SphereGeometry(0.35, 8, 6).scale(1, 1.1, 1.8).translate(0, 3.0, 0), darkM, tw / 2 - 0.6, 0, th + sp); // the weathercock
        // four pinnacles round the spire's foot
        for (const sx of [-1, 1]) for (const sz of [-1, 1]) put(new THREE.ConeGeometry(0.5, 3, 4).translate((sx * tw) / 2, 1.5, (sz * tw) / 2), trimM, tw / 2 - 0.6, 0, th);
      } else if (kind === "museum" && /Điêu khắc Chăm/.test((b.n ?? "").normalize("NFC"))) {
        // The Museum of Cham Sculpture (1915–19, Delaval and Auclair after Parmentier), as photographs show it: one
        // storey of ochre-yellow plaster on a moulded plinth, a flat parapet, and along the parapet small finials
        // shaped like the top of a Cham tower. (No tiled roof shows, and it has no towers.)
        const finial = new THREE.LatheGeometry(
            [
              [0.34, 0],
              [0.34, 0.3],
              [0.2, 0.36],
              [0.3, 0.6],
              [0.16, 0.95],
              [0, 1.15],
            ].map(([r, y]) => new THREE.Vector2(r, y)),
            8,
          ),
          plaster = new THREE.MeshStandardMaterial({ color: 0xd9b45c, roughness: 0.85 }),
          at2 = [];
        for (let i = 0; i < pts.length; i++) {
          const a = pts[i],
            c = pts[(i + 1) % pts.length],
            n = Math.max(1, Math.round(Math.hypot(c[0] - a[0], c[1] - a[1]) / 6));
          for (let k = 0; k < n; k++) at2.push([a[0] + ((c[0] - a[0]) * k) / n, a[1] + ((c[1] - a[1]) * k) / n]);
        }
        {
          // a low hipped roof of brown tiles behind the parapet: the outline drawn in, 2.4 m up
          const rp2 = [],
            K = 0.55,
            top = h + 2.4;
          for (let i = 0; i < pts.length; i++) {
            const a = pts[i],
              c = pts[(i + 1) % pts.length],
              ai = [bcx + (a[0] - bcx) * K, bcz + (a[1] - bcz) * K],
              ci = [bcx + (c[0] - bcx) * K, bcz + (c[1] - bcz) * K];
            rp2.push(a[0], G0 + h + 0.1, a[1], c[0], G0 + h + 0.1, c[1], ci[0], G0 + top, ci[1], a[0], G0 + h + 0.1, a[1], ci[0], G0 + top, ci[1], ai[0], G0 + top, ai[1]);
            rp2.push(bcx, G0 + top, bcz, ai[0], G0 + top, ai[1], ci[0], G0 + top, ci[1]);
          }
          const rg2 = new THREE.BufferGeometry();
          rg2.setAttribute("position", new THREE.Float32BufferAttribute(rp2, 3));
          rg2.computeVertexNormals();
          const tiles = new THREE.Mesh(rg2, new THREE.MeshStandardMaterial({ color: 0x8a4a30, roughness: 0.85, side: THREE.DoubleSide }));
          tiles.castShadow = true;
          g.add(tiles);
          // Cham sandstone pieces on plinths along the garden before it
          const stone = new THREE.MeshStandardMaterial({ color: 0xb08a66, roughness: 0.9 });
          at2.filter((_, i) => i % 3 === 0).forEach(([x, z], i) => {
            const ox2 = x + ((x - bcx) / Math.hypot(x - bcx, z - bcz)) * 5,
              oz2 = z + ((z - bcz) / Math.hypot(x - bcx, z - bcz)) * 5;
            if (gridHit(ox2, oz2) || onRoad(ox2, oz2)) return;
            const base = new THREE.Mesh(new THREE.BoxGeometry(1, 0.8, 1), stone),
              piece = new THREE.Mesh(i % 2 ? new THREE.CylinderGeometry(0.28, 0.42, 1.3, 8) : new THREE.ConeGeometry(0.5, 1.5, 4), stone);
            base.position.set(ox2, G0 + 0.4, oz2);
            piece.position.set(ox2, G0 + 1.5, oz2);
            base.castShadow = piece.castShadow = true;
            g.add(base, piece);
          });
        }
        const fm = new THREE.InstancedMesh(finial, plaster, at2.length);
        at2.forEach(([x, z], i) => fm.setMatrixAt(i, new THREE.Matrix4().makeTranslation(x, G0 + h, z)));
        fm.castShadow = true;
        g.add(fm);
        (CITY.cham ??= []).push([bcx, bcz]);
      } else if (kind === "pagoda") {
        // two tiers of red tiles with wide eaves
        const xs = pts.map((p) => p[0]),
          zs = pts.map((p) => p[1]),
          // (the hall, not the whole compound OSM draws: 9 m at most from the middle, and inside the footprint's box)
          rx = Math.min(9, ((Math.max(...xs) - Math.min(...xs)) / 2) * 0.7),
          rz = Math.min(9, ((Math.max(...zs) - Math.min(...zs)) / 2) * 0.7),
          tile = new THREE.MeshStandardMaterial({ color: 0x8a2f1f, roughness: 0.8 });
        for (const [k, y, hh] of [
          [1.12, h, 2.6],
          [0.7, h + 3.2, 3.2],
        ]) {
          const ms = new THREE.Mesh(new THREE.ConeGeometry(Math.SQRT2, hh, 4).rotateY(Math.PI / 4).translate(0, hh / 2, 0), tile);
          ms.scale.set(rx * k, 1, rz * k);
          ms.position.set(bcx, G0 + y, bcz);
          ms.castShadow = true;
          g.add(ms);
        }
        const body = new THREE.Mesh(new THREE.BoxGeometry(rx * 1.1, 3.2, rz * 1.1), new THREE.MeshStandardMaterial({ color: col, roughness: 0.85 }));
        body.position.set(bcx, G0 + h + 1.6, bcz);
        g.add(body);
      }
      let u = 0,
        door = null; // a tower's longest front: its entrance
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i],
          c = pts[(i + 1) % pts.length],
          L = Math.hypot(c[0] - a[0], c[1] - a[1]);
        if (L < 0.2 || kind === "roof") continue; // a roof on posts has no walls
        const u0 = u / 4,
          u1 = (u + L) / 4;
        if (holy) quadWall(B.hall, a, c, G0, G0 + h, u0, u1, 0, 1, col, 0.9);
        else if (civic && h < 9) quadWall(B.hall, a, c, G0, G0 + h, u0, u1, 0, 1, col, 0.9);
        else if (tower) {
          // a tower stands on a podium of two floors in pale stone, 0.8 m proud of the glass (detail plan D1)
          quadWall(B.glass, a, c, G0 + 7, G0 + h, u0, u1, 0, (h - 7) / 3.4, col, 0.8);
          const out = (p) => [p[0] + ((p[0] - bcx) / (Math.hypot(p[0] - bcx, p[1] - bcz) || 1)) * 0.8, p[1] + ((p[1] - bcz) / (Math.hypot(p[0] - bcx, p[1] - bcz) || 1)) * 0.8],
            pa = out(a),
            pc = out(c);
          quadWall(B.hall, pa, pc, G0, G0 + 7, u0, u1, 0, 1, PODIUM, 0.85);
          // its ledge
          for (const k of [0, 1, 2, 0, 2, 3]) {
            const P = [
              [pa[0], G0 + 7, pa[1]],
              [pc[0], G0 + 7, pc[1]],
              [c[0], G0 + 7, c[1]],
              [a[0], G0 + 7, a[1]],
            ][k];
            B.roof.p.push(...P);
            B.roof.n.push(0, 1, 0);
            B.roof.u.push(P[0] / 4, P[2] / 4);
            B.roof.c.push(0.82, 0.8, 0.76);
          }
          if (L > (door?.L ?? 8)) door = { L, x: (pa[0] + pc[0]) / 2, z: (pa[1] + pc[1]) / 2, ry: Math.atan2(pc[0] - pa[0], pc[1] - pa[1]) };
        }
        else if (shop) {
          // the ground floor's shops: 4 m high, the strip of sixteen trades shifted per building
          const first = seed % 16,
            off = first * 0.25;
          // (detail plan D2) a shop open to the street is a real room 3 m deep: the wall keeps its sign band, the
          // painted inside moves to the back, with side walls and a ceiling; the others keep the flat front
          {
            const P = (d2, in2 = 0) => [a[0] + ((c[0] - a[0]) * d2) / L - ((c[1] - a[1]) / L) * in2, a[1] + ((c[1] - a[1]) * d2) / L + ((c[0] - a[0]) / L) * in2],
              U = (d2) => (u + d2) / 16 + off,
              flat = (d0, d1) => d1 - d0 > 0.01 && quadWall(B.shopG, P(d0), P(d1), G0, G0 + 4, U(d0), U(d1), 0, 1, col, 0.75),
              SIGN = 0.672, // of the bay's height: below it the opening
              yS = G0 + 4 * SIGN;
            let done = 0;
            for (let d = (4 - (u % 4)) % 4; d + 4 <= L + 0.01; d += 4) {
              const trade = 15 - ((Math.round((u + d) / 4) + first) % 16);
              if (!OPEN_SHOP.has(trade) || L < 4.2) continue;
              flat(done, d);
              done = d + 4;
              quadWall(B.shopG, P(d), P(d + 4), yS, G0 + 4, U(d), U(d + 4), SIGN, 1, col, 1);
              quadWall(B.shopG, P(d, 3), P(d + 4, 3), G0, yS, U(d), U(d + 4), 0, SIGN, col, 0.75);
              const wall = U(d) + 0.002; // the party wall's strip of the bay's picture: plain plaster
              quadWall(B.shopG, P(d + 0.05), P(d + 0.05, 3), G0, yS, wall, wall + 0.001, 0.3, 0.5, col, 0.7);
              quadWall(B.shopG, P(d + 3.95), P(d + 3.95, 3), G0, yS, wall, wall + 0.001, 0.3, 0.5, col, 0.7);
              const C4 = [P(d), P(d + 4), P(d + 4, 3), P(d, 3)];
              for (const k of [0, 1, 2, 0, 2, 3]) {
                B.shopG.p.push(C4[k][0], yS, C4[k][1]);
                B.shopG.n.push(0, -1, 0);
                B.shopG.u.push(wall, 0.4);
                B.shopG.c.push(col.r * 0.6, col.g * 0.6, col.b * 0.6);
              }
              CITY.rooms = (CITY.rooms ?? 0) + 1;
            }
            flat(done, L);
          }
          // each whole bay of the wall: its middle, the way it faces, its trade (the street's solid things, streetkit.js)
          for (let d = (4 - (u % 4)) % 4; d + 4 <= L + 0.01; d += 4)
            bays.push([a[0] + ((c[0] - a[0]) * (d + 2)) / L, a[1] + ((c[1] - a[1]) * (d + 2)) / L, Math.atan2(c[1] - a[1], -(c[0] - a[0])), 15 - ((Math.round((u + d) / 4) + first) % 16)]); // (the rings run clockwise here: out is to the right of a to c, and the strip reads from c to a)
          quadWall(B.shopU, a, c, G0 + 4, G0 + h, u0, u1, 0, (h - 4) / 3.3, col, 1);
        } else quadWall(B.block, a, c, G0, G0 + h, u0, u1, 0, h / 3.3, col, 0.78);
        u += L;
      }
      if (door) {
        // the entrance (set down later, instanced: one a tower was 845 groups of eight meshes, 15 ms a frame)
        const ry = door.ry + Math.PI / 2 + ((door.x - bcx) * Math.cos(door.ry) - (door.z - bcz) * Math.sin(door.ry) > 0 ? Math.PI : 0);
        doorsAt.push([door.x, door.z, ry]);
        if (b.n) {
          // its name over the door, lit by night
          const sign = canvasTex(1024, 128, (c2) => {
            c2.fillStyle = "#1d1f24";
            c2.fillRect(0, 0, 1024, 128);
            c2.fillStyle = "#f6f1e0";
            c2.textAlign = "center";
            c2.font = `bold ${b.n.length > 26 ? 44 : 64}px sans-serif`;
            c2.fillText(b.n.toUpperCase().slice(0, 40), 512, 86);
          });
          sign.repeat.set(1, 1);
          const sm = new THREE.MeshStandardMaterial({ map: sign, roughness: 0.6, emissive: 0xffffff, emissiveMap: sign, emissiveIntensity: 0 }),
            board = new THREE.Mesh(new THREE.PlaneGeometry(9, 1.12), sm);
          board.position.set(door.x + Math.cos(ry) * 0.3, G0 + 5.2, door.z - Math.sin(ry) * 0.3);
          board.rotation.y = ry + Math.PI / 2;
          g.add(board);
          NIGHT.extra.push([sm, 0.9]);
          CITY.towerSigns = (CITY.towerSigns ?? 0) + 1;
        }
      }
      // the roof: flat, a parapet colour; shophouses keep a water tank (as Da Nang's roofs do)
      const sh = new THREE.Shape(pts.map(([x, z]) => new THREE.Vector2(x, -z)));
      const rg = new THREE.ShapeGeometry(sh).rotateX(-Math.PI / 2).translate(0, G0 + h, 0);
      const rp = rg.attributes.position.array,
        rc = new THREE.Color(tower ? 0x8d9399 : 0xb9b2a6);
      const idx = rg.index ? rg.index.array : [...Array(rp.length / 3).keys()];
      for (const k of idx) {
        B.roof.p.push(rp[k * 3], rp[k * 3 + 1], rp[k * 3 + 2]);
        B.roof.n.push(0, 1, 0);
        B.roof.u.push(rp[k * 3] / 6, rp[k * 3 + 2] / 6);
        B.roof.c.push(rc.r, rc.g, rc.b);
      }
      rg.dispose();
      if (shop && rnd() < 0.7) {
        const [sx, sz] = pts.reduce((s, p) => [s[0] + p[0] / pts.length, s[1] + p[1] / pts.length], [0, 0]);
        tanks.push([sx, G0 + h, sz, rnd() < 0.5]);
      }
    }
    // the bridges' corridors over the river are walkable (their decks carry the player, cityHeight)
    for (const d of DECKS) {
      const L = Math.hypot(d.b[0] - d.a[0], d.b[1] - d.a[1]) || 1;
      for (let s = 0; s <= L; s += 0.5)
        for (let o2 = -d.r; o2 <= d.r; o2 += 0.5) {
          const x = d.a[0] + ((d.b[0] - d.a[0]) * s) / L - ((d.b[1] - d.a[1]) / L) * o2,
            z = d.a[1] + ((d.b[1] - d.a[1]) * s) / L + ((d.b[0] - d.a[0]) / L) * o2,
            i = Math.floor(x - HIT.x0),
            j = Math.floor(z - HIT.z0);
          if (i >= 0 && j >= 0 && i < HIT.nx && j < HIT.nz) HIT.grid[j * HIT.nx + i] = 0;
        }
    }
    // APEC park: the kite canopy over its mapped outline, and round it the garden of sculptures on their plinths
    for (const pts of canopies) {
      const kite = buildKite(pts, G0);
      g.add(kite);
      NIGHT.extra.push(...kite.userData.glow);
      const [cx, cz] = kite.userData.at,
        r = Math.max(...pts.map((p) => Math.hypot(p[0] - cx, p[1] - cz))) + 9,
        at = [];
      for (let k = 0; k < 18; k++) {
        const x = cx + Math.cos((k / 18) * Math.PI * 2) * r,
          z = cz + Math.sin((k / 18) * Math.PI * 2) * r;
        if (!gridHit(x, z) && !onRoad(x, z) && !inside([x, z])) at.push([x, z]);
      }
      for (const [x, z] of kite.userData.legs) hitFill([[x - 0.6, z - 0.6], [x + 0.6, z - 0.6], [x + 0.6, z + 0.6], [x - 0.6, z + 0.6]]);
      g.add(buildSculptures(at, G0));
      {
        // under the canopy a paved floor with a shallow pool; round it a ring path through the sculpture garden,
        // four paths in to the canopy, a name plate before each work
        const pave = new THREE.MeshStandardMaterial({ color: 0xcfc8b8, roughness: 0.85, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -12 }),
          flat = (geo, mat, y) => {
            const m = new THREE.Mesh(geo.rotateX(-Math.PI / 2), mat);
            m.position.set(cx, G0 + y, cz);
            m.receiveShadow = true;
            g.add(m);
          };
        flat(new THREE.CircleGeometry(r - 7, 48), pave, 0.03);
        flat(new THREE.RingGeometry(r + 2.2, r + 5, 64), pave, 0.03);
        flat(new THREE.CircleGeometry(4.5, 32), new THREE.MeshStandardMaterial({ color: 0x3f8fa8, roughness: 0.1, metalness: 0.3, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -20 }), 0.04);
        const rim = new THREE.Mesh(new THREE.TorusGeometry(4.6, 0.22, 6, 40).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x9d9a92, roughness: 0.8 }));
        rim.position.set(cx, G0 + 0.2, cz);
        g.add(rim);
        for (let k = 0; k < 4; k++) {
          const a2 = (k / 4) * Math.PI * 2 + 0.6,
            path = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 13).rotateX(-Math.PI / 2), pave);
          path.position.set(cx + Math.cos(a2) * (r - 2), G0 + 0.03, cz + Math.sin(a2) * (r - 2));
          path.rotation.y = -a2 + Math.PI / 2;
          g.add(path);
        }
        const plate = new THREE.InstancedMesh(new THREE.BoxGeometry(0.5, 0.05, 0.35).translate(0, 0.72, 0), new THREE.MeshStandardMaterial({ color: 0x1d1d20, roughness: 0.4, metalness: 0.6 }), at.length),
          stand = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.03, 0.03, 0.7, 6).translate(0, 0.35, 0), new THREE.MeshStandardMaterial({ color: 0x6a6d72, roughness: 0.5, metalness: 0.6 }), at.length);
        at.forEach(([x, z], i) => {
          const m = new THREE.Matrix4().makeRotationY(Math.atan2(cx - x, cz - z)).setPosition(x + ((cx - x) / r) * 1.3, G0, z + ((cz - z) / r) * 1.3);
          plate.setMatrixAt(i, m);
          stand.setMatrixAt(i, m);
        });
        g.add(plate, stand);
      }
      // two of the garden's works have their names on the map
      ["Động cơ thịnh vượng", "Cây đời xanh tươi"].forEach((name, k) => at[k * 3] && CITY.pois.push({ name, kind: "artwork", x: at[k * 3][0], z: at[k * 3][1], y: 3.4 }));
      // the park's lawns rise in low mounds round the canopy, between winding paths (satellite pictures)
      const lawn = new THREE.MeshStandardMaterial({ color: 0x5f9548, roughness: 0.95 });
      for (let k = 0; k < 7; k++) {
        const a = (k / 7) * Math.PI * 2 + 0.4,
          rr = r + 12 + (k % 3) * 7,
          x = cx + Math.cos(a) * rr,
          z = cz + Math.sin(a) * rr;
        if (gridHit(x, z) || onRoad(x, z) || inside([x, z])) continue;
        const mound = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 8, 0, Math.PI * 2, 0, Math.PI / 2), lawn);
        mound.scale.set(9 + (k % 2) * 4, 1.6 + (k % 3) * 0.5, 6 + (k % 3) * 2);
        mound.position.set(x, G0, z);
        mound.rotation.y = a;
        mound.receiveShadow = true;
        g.add(mound);
      }
      for (const [x, z] of at) hitFill([[x - 0.7, z - 0.7], [x + 0.7, z - 0.7], [x + 0.7, z + 0.7], [x - 0.7, z + 0.7]]);
      CITY.apec = { at: [cx, cz], top: kite.userData.top, sculptures: at.length };
    }
    // the Dragon Bridge's dragon and the Hàn River Bridge's pylon and stays, built by hand (landmarks.js)
    const steelY = dragonSteel();
    // the point at t (0..1, west to east) along a bridge line, with its deck height
    const along = (br, t) => {
      if (br.pts.at(-1)[1] < br.pts[0][1]) t = 1 - t; // the office's +z is east
      const d = t * br.len;
      let i = 0;
      while (i < br.pts.length - 2 && br.at[i + 1] < d) i++;
      const k = (d - br.at[i]) / (br.at[i + 1] - br.at[i] || 1);
      return [br.pts[i][0] + (br.pts[i + 1][0] - br.pts[i][0]) * k, br.pts[i][1] + (br.pts[i + 1][1] - br.pts[i][1]) * k, br.yAt(i) + (br.yAt(i + 1) - br.yAt(i)) * k];
    };
    // the Dragon Bridge is two carriageways: the dragon runs in the median between the two longest lines
    const dragonL = bridgeLines.filter((b) => /Rồng/i.test(b.name)).sort((a, b) => b.len - a.len);
    if (dragonL[0]) {
      const br = dragonL[0],
        twin = dragonL[1]?.len > br.len * 0.5 ? dragonL[1] : null;
      const median = (t) => {
        const p = along(br, t);
        if (!twin) return p;
        const q2 = along(twin, t);
        return [(p[0] + q2[0]) / 2, (p[1] + q2[1]) / 2, Math.max(p[2], q2[2])];
      };
      // half the deck: from the median to a carriageway's line, and half that carriageway with its footway
      const mid = along(br, 0.5),
        mid2 = twin ? along(twin, 0.5) : mid,
        halfDeck = Math.hypot(mid[0] - mid2[0], mid[1] - mid2[1]) / 2 + br.w / 2 + 1;
      // the median between the carriageways' edges (each deck is its road and a metre a side)
      const gapDeck = twin ? Math.hypot(mid[0] - mid2[0], mid[1] - mid2[1]) - (br.w + twin.w) / 2 - 2 : 0;
      // The dragon is 666 m long and lies over the river, its tail at the west bank and its head some 20 m short of the
      // east bank (satellite pictures); OSM's bridge line is longer (the approaches). So it is laid centred on the water.
      const rings = D.water.map((w) => w.map(toO)),
        wet = (x, z) => rings.some((pts) => {
          let inn = false;
          for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) if (pts[i][1] > z !== pts[j][1] > z && x < ((pts[j][0] - pts[i][0]) * (z - pts[i][1])) / (pts[j][1] - pts[i][1]) + pts[i][0]) inn = !inn;
          return inn;
        });
      let w0 = -1,
        best = [0, 1],
        run = 0;
      for (let k = 0; k <= 400; k++) {
        const p = median(k / 400),
          on = wet(p[0], p[1]);
        if (on && w0 < 0) w0 = k;
        if ((!on || k === 400) && w0 >= 0) {
          if (k - w0 > run) ((run = k - w0), (best = [w0 / 400, k / 400]));
          w0 = -1;
        }
      }
      const mid0 = (best[0] + best[1]) / 2 - 35 / br.len, // (35 m to the west: the tail lies on the west abutment, the head stops short of the east bank)
        share = Math.min(1, 666.565 / br.len),
        onWater = (t) => median(Math.min(1, Math.max(0, mid0 + (t - 0.5) * share)));
      CITY.dragonSpan = { water: best, share };
      // at the east bank a round viewing terrace stands out from each side of the deck (satellite pictures): people
      // watch the fire from them. ponytail: not walkable (the decks' height map knows only the roads).
      {
        const e1 = median(best[1]),
          e0 = median(best[1] - 0.02),
          L1 = Math.hypot(e1[0] - e0[0], e1[1] - e0[1]) || 1,
          ux2 = (e1[0] - e0[0]) / L1,
          uz2 = (e1[1] - e0[1]) / L1,
          conc = new THREE.MeshStandardMaterial({ color: 0xc9c5ba, roughness: 0.85 }),
          railM2 = new THREE.MeshStandardMaterial({ color: 0xe0ac16, roughness: 0.45, metalness: 0.4 });
        CITY.terraces = [];
        for (const sd of [-1, 1]) {
          const x = e1[0] + ux2 * 14 - uz2 * sd * (halfDeck + 7),
            z = e1[1] + uz2 * 14 + ux2 * sd * (halfDeck + 7),
            hgt = Math.max(1.2, e1[2] + 0.1),
            drum = new THREE.Mesh(new THREE.CylinderGeometry(9, 8.4, hgt, 28), conc),
            rail = new THREE.Mesh(new THREE.TorusGeometry(8.8, 0.06, 5, 40), railM2);
          drum.position.set(x, G0 + hgt / 2, z);
          rail.rotation.x = Math.PI / 2;
          rail.position.set(x, G0 + hgt + 1.1, z);
          drum.castShadow = drum.receiveShadow = true;
          g.add(drum, rail);
          CITY.terraces.push([x, z]);
          // a ramp up from the bank side, the top paved; both carry the player (the decks' height map)
          const rx = x + ux2 * 16.5,
            rz = z + uz2 * 16.5,
            ramp = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.3, Math.hypot(16, hgt) + 0.4), conc),
            top = new THREE.Mesh(new THREE.CylinderGeometry(8.7, 8.7, 0.06, 28), new THREE.MeshStandardMaterial({ color: 0xd9a79a, roughness: 0.85 }));
          ramp.position.set(x + ux2 * 16.6, G0 + hgt / 2 - 0.1, z + uz2 * 16.6);
          ramp.rotation.set(Math.atan2(hgt, 16), Math.atan2(ux2, uz2), 0, "YXZ");
          top.position.set(x, G0 + hgt + 0.03, z);
          g.add(ramp, top);
          DECKS.push({ a: [x, z], b: [x + ux2 * 0.01, z + uz2 * 0.01], r: 8.6, ya: hgt, yb: hgt }, { a: [x + ux2 * 8.4, z + uz2 * 8.4], b: [x + ux2 * 24.6, z + uz2 * 24.6], r: 1.7, ya: hgt, yb: 0 });
          for (const bx of [-1, 1]) {
            const bench = new THREE.Mesh(new THREE.BoxGeometry(2, 0.45, 0.5), conc);
            bench.position.set(x - uz2 * bx * 5, G0 + hgt + 0.25, z + ux2 * bx * 5);
            bench.rotation.y = Math.atan2(ux2, uz2);
            g.add(bench);
          }
        }
      }
      const dragon = buildDragon(onWater, G0, steelY, halfDeck, gapDeck);
      {
        const dl = br.len * share;
        g.add(wantPhotos(buildDeckKit((d) => { const p = onWater(d / dl); return [p[0], p[1], G0 + 0.04 + p[2]]; }, dl, halfDeck, G0, { deck: false, led: 0x2a6bff })));
        NIGHT.extra.push(...g.children.at(-1).userData.glow); // the blue line along both edges by night (pictures)
      }
      CITY.dragonDeck = { half: halfDeck, gap: gapDeck }; // for the checks
      g.add(dragon);
      CITY.breath = dragon.userData;
      CITY.dragon = { west: median(0.05).slice(0, 2) }; // where its tail stands (e2e walks up the deck from there)
    }
    for (const [name, sp] of spans) {
      if (!/Sông Hàn/i.test(name)) continue;
      const mid = [sp.a[0] + (sp.u[0] * sp.len) / 2, sp.a[1] + (sp.u[1] * sp.len) / 2];
      g.add(buildCableStay(mid, sp.u, G0 + 0.05 + sp.rise(mid), sp.w, 61)); // its two stayed spans are 122.7 m together
      g.add(wantPhotos(
        buildDeckKit((d) => [sp.a[0] + sp.u[0] * d, sp.a[1] + sp.u[1] * d, G0 + 0.06 + sp.rise([sp.a[0] + sp.u[0] * d, sp.a[1] + sp.u[1] * d])], sp.len, sp.w / 2 + 1, G0, {
          rail: 0x1f4fa8, // the bridge's blue
          lanes: [-3.4, -0.12, 0.12, 3.4],
          led: 0xffb347,
        })),
      );
      NIGHT.extra.push(...g.children.at(-1).userData.glow);
    }
    // The Trần Thị Lý Bridge: the leaning mast stands 200 m from the west abutment, between the two carriageways
    // (OSM names the second one "Đường Trần Thị Lý")
    {
      const sp = spans.get("Cầu Trần Thị Lý"),
        twin = spans.get("Đường Trần Thị Lý");
      if (sp && sp.len > 400) {
        const eastward = sp.u[1] > 0 ? 1 : -1, // the office's +z is east
          east = [sp.u[0] * eastward, sp.u[1] * eastward],
          west = eastward > 0 ? sp.a : [sp.a[0] + sp.u[0] * sp.len, sp.a[1] + sp.u[1] * sp.len],
          foot = [west[0] + east[0] * 200, west[1] + east[1] * 200];
        // from this carriageway's line to its twin's, across the bridge
        let off = [0, 0];
        if (twin) {
          const dx = twin.a[0] - foot[0],
            dz = twin.a[1] - foot[1],
            along2 = dx * east[0] + dz * east[1];
          off = [dx - east[0] * along2, dz - east[1] * along2];
        }
        const gapHalf = Math.hypot(off[0], off[1]) / 2,
          c = [foot[0] + off[0] / 2, foot[1] + off[1] / 2];
        g.add(buildSailStay(c, east, G0 + 0.05 + sp.rise(foot), gapHalf + sp.w / 2 + 1));
        // its deck is one slab 34.5 m wide: the strip between the two carriageways is closed
        if (twin && gapHalf * 2 > sp.w) {
          const slab = bucket(),
            wide = gapHalf * 2 - sp.w + 1.6,
            grey = new THREE.Color(0xb9b6ad),
            line = [];
          for (let d = 0; d <= sp.len; d += 12) {
            const p = [west[0] + east[0] * d, west[1] + east[1] * d];
            line.push([p[0] + off[0] / 2, p[1] + off[1] / 2, G0 + 0.02 + sp.rise(p)]);
          }
          const sx = -east[1] * (wide / 2),
            sz = east[0] * (wide / 2);
          for (let i = 0; i < line.length - 1; i++) {
            const a = line[i],
              b = line[i + 1],
              P = [
                [a[0] - sx, a[2], a[1] - sz],
                [a[0] + sx, a[2], a[1] + sz],
                [b[0] + sx, b[2], b[1] + sz],
                [b[0] - sx, b[2], b[1] - sz],
              ];
            for (const k of [0, 1, 2, 0, 2, 3, 0, 2, 1, 0, 3, 2]) (slab.p.push(...P[k]), slab.n.push(0, 1, 0), slab.u.push(0, 0), slab.c.push(grey.r, grey.g, grey.b));
          }
          g.add(meshOf(slab, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9 })));
        }
        CITY.sail = { at: c, east };
        {
          const half = gapHalf + sp.w / 2 + 1,
            lane = sp.w / 6;
          g.add(wantPhotos(
            buildDeckKit((d) => [west[0] + east[0] * d + off[0] / 2, west[1] + east[1] * d + off[1] / 2, G0 + 0.06 + sp.rise([west[0] + east[0] * d, west[1] + east[1] * d])], sp.len, half, G0, {
              rail: 0xdfe3e6, // stainless
              lanes: [-1, 1].flatMap((sd) => [sd * (gapHalf - lane), sd * (gapHalf + lane)]),
              led: 0xff5fa8,
            })),
          );
          NIGHT.extra.push(...g.children.at(-1).userData.glow);
        }
      }
    }
    const tex = { shopG: shopGround(), shopU: shopUpper(), block: blockFacade(), hall: hallFacade(), glass: glassFacade(), roof: roofTex() };
    // by night (applyNight): windows lit bay by bay, warm in homes, cooler in offices, a television's blue here and there
    const glowOff = { emissive: 0xffffff, emissiveIntensity: 0 },
      WARM = ["#ffd9a0", "#ffcf8a", "#ffe8c4", "#fff1dc", "#9fc4ff", "#ffc670"],
      COOL = ["#e8f1ff", "#fff3dc", "#d5e6ff", "#ffe9c0"];
    // both faces drawn: footprints come in either winding, and a wall seen from inside a courtyard is still a wall
    const facadeM = (t, opts = {}) => new THREE.MeshStandardMaterial({ map: t, vertexColors: true, roughness: 0.85, side: THREE.DoubleSide, ...opts });
    const mats = {
      shopG: facadeM(tex.shopG, { roughness: 0.7, emissiveMap: shopGround(true), ...glowOff }),
      shopU: facadeM(tex.shopU, { emissiveMap: litTex(8, 8, [[23, 15, 82, 68]], 0.42, WARM), ...glowOff }),
      hall: facadeM(tex.hall, { roughness: 0.9 }),
      block: facadeM(tex.block, { emissiveMap: litTex(8, 8, [[11, 20, 49, 56], [68, 20, 49, 56]], 0.4, WARM), ...glowOff }),
      glass: facadeM(tex.glass, { roughness: 0.2, metalness: 0.25, envMapIntensity: 1.0, emissiveMap: litTex(4, 16, [0, 1, 2, 3].map((k) => [k * 32 + 2, 2, 28, 88]), 0.3, COOL), ...glowOff }),
      roof: facadeM(tex.roof, { roughness: 0.95 }),
    };
    // the walls' u runs right to left seen from the street: the textures are mirrored so that the signs read
    for (const m of Object.values(mats)) for (const t of [m.map, m.emissiveMap]) if (t) t.repeat.x = -Math.abs(t.repeat.x);
    for (const [k, bk] of Object.entries(B)) if (bk.p.length) g.add(meshOf(bk, mats[k], true));
    // the photographed asphalt and paving, repeated in metres (the ribbons' uvs are metres), drawn from either side
    // (the shared materials themselves: their photographs arrive later; built before the files are read, the stand-ins
    // are swapped for them once they are, swapPhotos)
    const { asphalt, paving } = photoMats();
    if (walk.p.length) g.add((CITY.walkMesh = meshOf(walk, paving)));
    if (road.p.length) g.add((CITY.roadMesh = meshOf(road, asphalt)));
    if (mark.p.length) g.add(meshOf(mark, new THREE.MeshStandardMaterial({ color: 0xf1efe6, roughness: 0.6, side: THREE.DoubleSide })));
    if (deck.p.length) g.add((CITY.deckMesh = meshOf(deck, asphalt)));
    CITY.photos = !!o.PPL?.ktx2;
    // the bridges' rails carry a blue LED line by night
    const railM = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, side: THREE.DoubleSide, emissive: 0x2a63ff, emissiveIntensity: 0 });
    if (rail.p.length) g.add(meshOf(rail, railM));
    NIGHT.mats = mats;
    Object.assign(NIGHT, { waterM, waterTex, steelY, railM });
    // street trees along both kerbs of the wider streets (evergreen, as Da Nang's are) and LED lamps on the main ones,
    // instanced: thousands of them in a few draw calls
    const trees = [],
      lamps = [];
    for (const r of D.roads) {
      if (r.w < 6 || r.bridge) continue;
      const pts = r.pts.map(toO);
      let acc = 0;
      for (let i = 0; i < pts.length - 1; i++) {
        const [ax, az] = pts[i],
          [bx, bz] = pts[i + 1],
          L = Math.hypot(bx - ax, bz - az);
        if (L < 1) continue;
        const ux = (bx - ax) / L,
          uz = (bz - az) / L;
        for (let d = (12 - (acc % 12)) % 12; d < L; d += 12) {
          const n = Math.round((acc + d) / 12);
          for (const s of [-1, 1]) {
            const off = r.w / 2 + 1.4,
              x = ax + ux * d - uz * off * s,
              z = az + uz * d + ux * off * s;
            if (inside([x, z]) || gridHit(x, z) || onRoad(x, z)) continue;
            if (r.w >= 9 && n % 2 === 0) lamps.push([x, z, Math.atan2(-uz * -s, ux * -s)]);
            else trees.push([x, z, (n * 7 + (s > 0 ? 3 : 0)) % 5]);
          }
        }
        acc += L;
      }
    }
    const mat4 = new THREE.Matrix4(),
      q = new THREE.Quaternion(),
      sc = new THREE.Vector3(),
      ps = new THREE.Vector3();
    // The street's instanced things in 200 m cells, each drawn only within `far` m of the player (stepCity) and culled by
    // the camera's view: all 21,000 trees at once halved the frame rate (measured 2026-11-23: 18 against 42 a second).
    CITY.chunks = [];
    const chunked = (parent, geo, mat, list, place, far, colour, cell = 200) => {
      const cells = new Map();
      for (const it of list) {
        const k = Math.floor(it[0] / cell) + "," + Math.floor(it[1] / cell);
        (cells.get(k) ?? cells.set(k, []).get(k)).push(it);
      }
      const made = [];
      for (const [k, items] of cells) {
        const m = new THREE.InstancedMesh(geo, mat, items.length);
        m.userData.items = items;
        made.push(m);
        items.forEach((it, i) => {
          m.setMatrixAt(i, place(it));
          if (colour) m.setColorAt(i, colour(it));
        });
        m.computeBoundingSphere();
        const [cx, cz] = k.split(",").map((v) => +v * cell + cell / 2);
        m.matrixAutoUpdate = false; // the instances carry their places; the mesh itself never moves
        CITY.chunks.push({ m, p: parent, cx, cz, far2: (far + cell * 0.71) ** 2 }); // to the cell's far corner
        parent.add(m);
      }
      return made;
    };
    // the water tanks: stainless steel or blue plastic, in the cells
    for (const steel of [true, false])
      chunked(
        g,
        new THREE.CylinderGeometry(0.55, 0.55, 1.3, 10).rotateZ(Math.PI / 2),
        new THREE.MeshStandardMaterial({ color: steel ? 0xd7dade : 0x2f6fb3, roughness: steel ? 0.25 : 0.5, metalness: steel ? 0.85 : 0 }),
        tanks.filter((t) => t[3] === steel).map(([x, y, z]) => [x, z, y]), // chunked reads x and z first
        ([x, z, y]) => mat4.makeTranslation(x, y + 0.9, z),
        500,
      );
    if (trees.length) {
      // Vietnamese street trees: the trunk's foot whitewashed to a metre
      const trunkGeo = new THREE.CylinderGeometry(0.14, 0.2, 3, 6, 6).translate(0, 1.5, 0),
        tc = [],
        lime = new THREE.Color(0xeeeeea),
        bark = new THREE.Color(0x5b4636);
      for (let k = 0; k < trunkGeo.attributes.position.count; k++) {
        const y = trunkGeo.attributes.position.getY(k);
        tc.push(...(y < 1.1 ? lime : bark).toArray());
      }
      trunkGeo.setAttribute("color", new THREE.Float32BufferAttribute(tc, 3));
      const leaf = [0xdfe8d2, 0xffffff, 0xc9d8bb, 0xeef3d8, 0xd5e3c3].map((c) => new THREE.Color(c)); // tints over the leaves' own greens
      const kOf = (v) => 0.85 + (v % 3) * 0.15,
        leafT = leafTex(),
        leafDepth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map: leafT, alphaTest: 0.45, side: THREE.DoubleSide });
      chunked(g, trunkGeo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95 }), trees, ([x, z, v]) => mat4.compose(ps.set(x, G0, z), q.identity(), sc.setScalar(kOf(v))), 260);
      chunked(
        g,
        crownGeo(),
        new THREE.MeshLambertMaterial({ map: leafT, alphaTest: 0.45 }), // thousands of cards: the cheap shading; both faces are in the geometry
        trees,
        ([x, z, v]) => mat4.compose(ps.set(x, G0, z), q.setFromAxisAngle(sc.set(0, 1, 0), v * 1.7 + x), sc.set(0.95 * kOf(v), kOf(v), 0.95 * kOf(v))),
        380,
        ([, , v]) => leaf[v],
      );
      // the crowns shade the street (their leaves' gaps let the sun through)
      for (const c of CITY.chunks)
        if (c.m.material.alphaTest) {
          c.m.castShadow = true;
          c.m.customDepthMaterial = leafDepth;
        }
    }
    if (lamps.length) {
      const dark = new THREE.MeshStandardMaterial({ color: 0x2b2e33, roughness: 0.5, metalness: 0.5 }),
        at = ([x, z, a]) => mat4.compose(ps.set(x, G0, z), q.setFromAxisAngle(sc.set(0, 1, 0), a), sc.set(1, 1, 1));
      chunked(g, new THREE.CylinderGeometry(0.07, 0.09, 7, 6).translate(0, 3.5, 0), dark, lamps, at, 300);
      chunked(g, new THREE.BoxGeometry(0.34, 0.1, 1.9).translate(0, 7, 0.9), dark, lamps, at, 300);
      chunked(g, new THREE.BoxGeometry(0.26, 0.02, 0.6).translate(0, 6.94, 1.5), new THREE.MeshBasicMaterial({ color: 0xfff1d6 }), lamps, at, 700);
      // by night: a halo round each lamp's head and its pool of light on the ground (drawn, not real lights: thousands)
      const glow = glowTex(),
        hp = [],
        pool = new THREE.Group(),
        heads = lamps.map(([x, z, a]) => [x + Math.sin(a) * 1.5, z + Math.cos(a) * 1.5]);
      for (const [lx, lz] of heads) hp.push(lx, G0 + 6.9, lz);
      chunked(
        pool,
        new THREE.PlaneGeometry(17, 17).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ map: glow, color: 0xffd7a0, transparent: true, opacity: 0.42, blending: THREE.AdditiveBlending, depthWrite: false }),
        heads,
        ([lx, lz]) => mat4.compose(ps.set(lx, G0 + 0.1, lz), q.identity(), sc.set(1, 1, 1)),
        260,
      );
      for (const m of pool.children) m.renderOrder = 2;
      const hg = new THREE.BufferGeometry();
      hg.setAttribute("position", new THREE.Float32BufferAttribute(hp, 3));
      const halo = new THREE.Points(hg, new THREE.PointsMaterial({ map: glow, color: 0xffe6bd, size: 4.5, sizeAttenuation: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
      halo.renderOrder = 3;
      pool.visible = halo.visible = false;
      g.add(pool, halo);
      NIGHT.glows = [pool, halo];
    }
    const riverside = { bench: [], planter: [], palm: [], bin: [], bollard: [] }; // what stands along the banks (set down with the street's kit)
    // The embankments: along every water's edge a paved promenade, an iron rail and globe lamps (the walks along the
    // Hàn's two banks). The promenade's strip lies centred on the edge just under the water's level: its water half is
    // covered, its land half shows.
    {
      const pip = (pts, x, z) => {
          let inn = false;
          for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) if (pts[i][1] > z !== pts[j][1] > z && x < ((pts[j][0] - pts[i][0]) * (z - pts[i][1])) / (pts[j][1] - pts[i][1]) + pts[i][0]) inn = !inn;
          return inn;
        },
        onPier = (x, z) => CITY.piers.some((p) => pip(p.pts, x, z));
      const quay = bucket(),
        prom = bucket(),
        globes = [],
        white = new THREE.Color(0xffffff);
      for (const ring of D.water) {
        const pts = ring.map(toO);
        if (pts.length < 3) continue;
        ribbon(prom, [...pts, pts[0]], 30, G0 + 0.008); // 15 m of walk on the land side (streets and houses lie over it where they are)
        let run = 0;
        let wa = 0;
        for (let i = 0; i < pts.length; i++) wa += pts[i][0] * pts[(i + 1) % pts.length][1] - pts[(i + 1) % pts.length][0] * pts[i][1];
        const wsgn = wa > 0 ? 1 : -1,
          runs = { bench: 7, planter: 17, palm: 3, bin: 23, bollard: 0 };
        for (let i = 0; i < pts.length; i++) {
          const a = pts[i],
            b = pts[(i + 1) % pts.length],
            L = Math.hypot(b[0] - a[0], b[1] - a[1]);
          if (L < 0.5 || inside(a) || inside(b)) continue;
          const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
          if (cityHeightRaw(mid[0], mid[1]) !== null) continue; // a bridge crosses the bank here
          // (out of the water's ring is the land)
          const nx = ((b[1] - a[1]) / L) * wsgn,
            nz = (-(b[0] - a[0]) / L) * wsgn;
          if (onPier(mid[0] - nx * 1.5, mid[1] - nz * 1.5)) continue; // a pier's way in
          quadWall(quay, a, b, G0 + 0.02, G0 + 1.12, 0, L / 2.4, 0, 1, white, 1);
          for (run += L; run > 26; run -= 26) globes.push([b[0], b[1]]);
          // the walk along the bank: stone benches facing the water, planters of flowers, a row of palms
          for (const [key, every, off] of [
            ["bench", 19, 2.6],
            ["planter", 31, 4.3],
            ["palm", 14, 5.7],
            ["bin", 47, 3.4],
            ["bollard", 3, 13.6],
          ])
            for (runs[key] += L; runs[key] > every; runs[key] -= every) {
              const t = Math.min(1, Math.max(0, 1 - (runs[key] - every) / L)),
                x = a[0] + (b[0] - a[0]) * t + nx * off,
                z = a[1] + (b[1] - a[1]) * t + nz * off;
              if (!gridHit(x, z) && !inside([x, z]) && !onRoad(x, z) && cityHeightRaw(x, z) === null) riverside[key].push([x, z, Math.atan2(-nx, -nz)]);
            }
        }
      }
      // the walk's paving as on the Hàn's banks (photographs): square concrete pavers, pink fields between grey bands
      const pavers = canvasTex(512, 512, (c2) => {
        for (let r = 0; r < 16; r++)
          for (let k = 0; k < 16; k++) {
            const grey = r % 8 === 0 || k % 8 === 0;
            c2.fillStyle = grey ? ["#9a9a98", "#8f8f8d", "#a3a3a0"][(r * 3 + k * 5) % 3] : ["#d9a79a", "#d39d90", "#deb0a3", "#cf9789"][(r * 7 + k * 3) % 4];
            c2.fillRect(k * 32, r * 32, 31, 31);
            c2.fillStyle = "rgba(60,50,45,0.5)";
            c2.fillRect(k * 32 + 31, r * 32, 1, 32);
            c2.fillRect(k * 32, r * 32 + 31, 32, 1);
          }
        weather(c2, 0, 0, 512, 512, 0.8);
      });
      pavers.repeat.set(1 / 6.4, 1 / 6.4); // the ribbons' uvs are metres
      // the paved squares OSM maps as areas: a chequerboard of pale and dark granite in 10 m fields, as the square
      // by the Dragon Bridge's west end is laid (satellite pictures)
      const chequer = canvasTex(256, 256, (c2) => {
        for (let r = 0; r < 2; r++)
          for (let k = 0; k < 2; k++) {
            c2.fillStyle = (r + k) % 2 ? "#8f8a80" : "#d9cfb8";
            c2.fillRect(k * 128, r * 128, 128, 128);
          }
        c2.strokeStyle = "rgba(70,62,52,0.35)";
        for (let k = 0; k <= 256; k += 16) (c2.strokeRect(k, 0, 0.5, 256), c2.strokeRect(0, k, 256, 0.5));
        weather(c2, 0, 0, 256, 256, 0.7);
      });
      chequer.repeat.set(1 / 20, 1 / 20);
      flatShapes((D.plazas ?? []).map((a) => a.pts), G0 + 0.026, new THREE.MeshStandardMaterial({ map: chequer, roughness: 0.85, ...OVER }));
      if (prom.p.length) g.add(meshOf(prom, new THREE.MeshStandardMaterial({ map: pavers, roughness: 0.85, side: THREE.DoubleSide })));
      if (quay.p.length) g.add(meshOf(quay, new THREE.MeshStandardMaterial({ map: railTex(true), color: 0xf3f3ef, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.5, metalness: 0.3 }))); // painted white, a medallion a bay
      const at = ([x, z]) => mat4.compose(ps.set(x, G0, z), q.identity(), sc.set(1, 1, 1));
      // the walk's lamp (pictures): a dark fluted post with four arms, a globe on each and one on top
      const arms = [0, 1, 2, 3].map((k) => [Math.cos((k * Math.PI) / 2) * 0.62, Math.sin((k * Math.PI) / 2) * 0.62]);
      chunked(
        g,
        mergeGeometries([new THREE.CylinderGeometry(0.06, 0.11, 3.6, 8).translate(0, 1.8, 0), new THREE.CylinderGeometry(0.16, 0.2, 0.5, 8).translate(0, 0.25, 0), new THREE.BoxGeometry(1.3, 0.05, 0.05).translate(0, 3.05, 0), new THREE.BoxGeometry(0.05, 0.05, 1.3).translate(0, 3.05, 0), ...arms.map(([x, z]) => new THREE.CylinderGeometry(0.02, 0.02, 0.3, 5).translate(x, 3.2, z))]),
        new THREE.MeshStandardMaterial({ color: 0x1f2023, roughness: 0.5, metalness: 0.5 }),
        globes,
        at,
        260,
      );
      chunked(g, mergeGeos([new THREE.SphereGeometry(0.24, 10, 8).translate(0, 3.8, 0), ...arms.map(([x, z]) => new THREE.SphereGeometry(0.19, 8, 6).translate(x, 3.5, z))]), new THREE.MeshBasicMaterial({ color: 0xfff2d2 }), globes, at, 500);
      if (globes.length) {
        const hg = new THREE.BufferGeometry();
        hg.setAttribute("position", new THREE.Float32BufferAttribute(globes.flatMap(([x, z]) => [x, G0 + 3.75, z]), 3));
        const halo = new THREE.Points(hg, new THREE.PointsMaterial({ map: glowTex(), color: 0xffe6bd, size: 3.2, sizeAttenuation: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
        halo.renderOrder = 3;
        halo.visible = false;
        g.add(halo);
        (NIGHT.glows ??= []).push(halo);
      }
    }
    // parked motorbikes in rows on the pavement before the shophouses, café stools here and there, concrete utility poles
    // with sagging wires along the smaller streets, traffic lights at the big crossings
    // the street's small things and the traffic: walk view only (the overview would draw tens of thousands for nothing)
    const fine = (CITY.fine = new THREE.Group());
    g.add(fine);
    const parked = [],
      stools = [],
      poles = [];
    let pn = 0;
    for (const r of D.roads) {
      if (r.bridge || r.w < 5) continue;
      const pts = r.pts.map(toO);
      for (let i = 0; i < pts.length - 1; i++) {
        const [ax, az] = pts[i],
          [bx, bz] = pts[i + 1],
          L = Math.hypot(bx - ax, bz - az);
        if (L < 4) continue;
        const ux = (bx - ax) / L,
          uz = (bz - az) / L;
        for (let d = 2; d < L - 2; d += 0.9) {
          pn++;
          for (const s of [-1, 1]) {
            const off = r.w / 2 + (r.w >= 9 ? 2.9 : 1.1),
              x = ax + ux * d - uz * off * s,
              z = az + uz * d + ux * off * s;
            if (inside([x, z]) || gridHit(x, z) || onRoad(x, z)) continue;
            // a frontage within a step: shops behind the pavement
            if (!gridHit(x - uz * s * 2.2, z + ux * s * 2.2)) continue;
            const k = (pn * 13 + (s > 0 ? 7 : 0)) % 23;
            if (k < 9) parked.push([x, z, Math.atan2(-uz * s, ux * s) + (k % 2 ? 0.25 : -0.2), k]);
            else if (k === 11 && r.w < 9) stools.push([x, z]);
          }
        }
        if (r.w < 9)
          for (let d = 15; d < L; d += 30) {
            const x = ax + ux * d - uz * (r.w / 2 + 0.6),
              z = az + uz * d + ux * (r.w / 2 + 0.6);
            if (!inside([x, z]) && !gridHit(x, z) && !onRoad(x, z)) poles.push([x, z]);
          }
      }
    }
    const inst = (geo, mat, list, place, colour) => chunked(fine, geo, mat, list, place, 170, colour);
    // The street at eye level (streetkit.js): before every shop bay that has pavement its trade's solid things, a kerb
    // along every carriageway, no-parking signs and electrical cabinets. In cells of 50 m, drawn within some 110 m.
    {
      const kit = streetKit(canvasTex);
      // by night the shops' own light falls on what stands before them (and the light boxes glow)
      Object.assign(kit.mat, { emissive: new THREE.Color(0xffffff), emissiveMap: kit.mat.map, emissiveIntensity: 0 });
      NIGHT.extra.push([kit.mat, 0.22]);
      const near = (geo, list, place) => chunked(fine, geo, kit.mat, list, place, 75, null, 50).forEach((m) => ((m.castShadow = true), (m.receiveShadow = true))),
        turned = ([x, z, a]) => mat4.compose(ps.set(x, G0 + 0.03, z), q.setFromAxisAngle(sc.set(0, 1, 0), a), sc.set(1, 1, 1));
      const open = bays.filter(([x, z, a]) => {
        const px = x + Math.sin(a) * 1.3,
          pz = z + Math.cos(a) * 1.3;
        // pavement before it, and more than a gap between two houses
        return !inside([px, pz]) && !gridHit(px, pz) && !onRoad(px, pz) && !gridHit(x + Math.sin(a) * 3, z + Math.cos(a) * 3);
      });
      // OSM draws some houses twice (a building and its part), their bays out of step: of two bays that overlap on
      // one frontage the one farther out stays
      {
        const cells = new Map(),
          key = (x, z) => Math.floor(x / 4) + "," + Math.floor(z / 4),
          out = (b) => b[0] * Math.sin(b[2]) + b[1] * Math.cos(b[2]);
        open.sort((p, r) => out(r) - out(p)); // (only bays facing the same way are compared: `out` orders them)
        const kept = [];
        for (const b of open) {
          let clash = false;
          for (let i = -1; i <= 1 && !clash; i++)
            for (let j = -1; j <= 1 && !clash; j++)
              for (const o2 of cells.get(key(b[0] + i * 4, b[1] + j * 4)) ?? [])
                if (Math.hypot(o2[0] - b[0], o2[1] - b[1]) < 3.4 && Math.cos(o2[2] - b[2]) > 0.9) {
                  clash = true;
                  break;
                }
          if (clash) continue;
          kept.push(b);
          const k = key(b[0], b[1]);
          (cells.get(k) ?? cells.set(k, []).get(k)).push(b);
        }
        open.length = 0;
        open.push(...kept);
      }
      kit.trades.forEach((geo, t) => near(geo, open.filter((b) => b[3] === t), turned));
      CITY.bays = open.length;
      CITY.baysAt = open; // for the checks
      const kerbs = [],
        signs = [],
        cabinets = [];
      let n = 0;
      for (const r of D.roads) {
        if (r.bridge || r.w < 5) continue;
        const pts = r.pts.map(toO);
        for (let i = 0; i < pts.length - 1; i++) {
          const [ax, az] = pts[i],
            [bx, bz] = pts[i + 1],
            L = Math.hypot(bx - ax, bz - az);
          if (L < 2) continue;
          const ux = (bx - ax) / L,
            uz = (bz - az) / L,
            yaw = Math.atan2(-uz, ux);
          for (const s of [-1, 1]) {
            // pavement beside the carriageway here? (not another road, not the office's own ground)
            const free = (d, off) => {
              const x = ax + ux * d - uz * off * s,
                z = az + uz * d + ux * off * s;
              return !inside([x, z]) && !onRoad(x, z) && [x, z];
            };
            let from = null;
            for (let d = 0; d <= L + 1.99; d += 2) {
              const ok = d <= L && free(Math.min(d, L), r.w / 2 + 1.2);
              if (ok && from === null) from = d;
              if (!ok && from !== null) {
                const to = Math.min(d - 2, L),
                  mid = (from + to) / 2;
                if (to - from >= 2) kerbs.push([ax + ux * mid - uz * (r.w / 2 + 0.08) * s, az + uz * mid + ux * (r.w / 2 + 0.08) * s, yaw, to - from]);
                from = null;
              }
            }
            for (let d = 9; d < L - 4; d += 14) {
              n++;
              const at = n % 3 === 0 && free(d, r.w / 2 + 0.5);
              if (at && !gridHit(at[0], at[1])) signs.push([at[0], at[1], Math.atan2(-ux * s, -uz * s)]); // read by who drives up on this side
              const cb = n % 9 === 4 && free(d, r.w / 2 + 0.75);
              if (cb && !gridHit(cb[0], cb[1])) cabinets.push([cb[0], cb[1], Math.atan2(uz * s, -ux * s)]); // its doors to the road
            }
          }
        }
      }
      // Bạch Đằng walking street: the west bank's walk from the Dragon Bridge to the Trần Thị Lý Bridge (1.2 km; in
      // life a night market at weekends): a gate at each end, stalls along the land side of the walk.
      {
        const west = (sp) => (sp ? (sp.u[1] > 0 ? sp.a : [sp.a[0] + sp.u[0] * sp.len, sp.a[1] + sp.u[1] * sp.len]) : null),
          A = west(spans.get("Cầu Rồng")),
          Bq = west(spans.get("Cầu Trần Thị Lý"));
        if (A && Bq) {
          const dx = Bq[0] - A[0],
            dz = Bq[1] - A[1],
            L2 = dx * dx + dz * dz,
            zone = [...riverside.planter, ...riverside.bench.map(([x, z, a]) => [x - Math.sin(a) * 1.7, z - Math.cos(a) * 1.7, a])]
              .map((it) => ({ it, t: ((it[0] - A[0]) * dx + (it[1] - A[1]) * dz) / L2, off: Math.abs((it[0] - A[0]) * dz - (it[1] - A[1]) * dx) / Math.sqrt(L2) }))
              .filter((q2) => q2.t > 0.03 && q2.t < 0.97 && q2.off < 140)
              .sort((p1, p2) => p1.t - p2.t);
          const stalls = zone.map(({ it: [x, z, a] }) => [x - Math.sin(a) * 4.5, z - Math.cos(a) * 4.5, a]) // on the land side of the planters, facing the water.filter(([x, z]) => !gridHit(x, z) && !onRoad(x, z));
          kit.stalls.forEach((geo, k) => near(geo, stalls.filter((_, i) => i % 3 === k), turned));
          const sign = canvasTex(1024, 128, (c2) => {
            c2.fillStyle = "#b3261e";
            c2.fillRect(0, 0, 1024, 128);
            c2.fillStyle = "#ffe14a";
            c2.font = "bold 76px sans-serif";
            c2.textAlign = "center";
            c2.fillText("PHỐ ĐI BỘ BẠCH ĐẰNG", 512, 90);
          });
          sign.repeat.set(1, 1);
          const signM = new THREE.MeshStandardMaterial({ map: sign, roughness: 0.6, emissive: 0xffffff, emissiveMap: sign, emissiveIntensity: 0 }),
            postM = new THREE.MeshStandardMaterial({ color: 0xb3261e, roughness: 0.5 });
          NIGHT.extra.push([signM, 0.9]);
          CITY.walkStreet = { stalls: stalls.length, gates: [] };
          // the people of the walking street (baked once the avatars are read, bakeCrowd): seated on the benches of
          // the stretch, a customer before every other stall, and a few who stand and talk along the walk
          const inZone = (x, z) => {
            const t = ((x - A[0]) * dx + (z - A[1]) * dz) / L2;
            return t > 0.03 && t < 0.97 && Math.abs((x - A[0]) * dz - (z - A[1]) * dx) / Math.sqrt(L2) < 140;
          };
          CITY.crowd = {
            sit: riverside.bench.filter(([x, z], i) => i % 2 === 0 && inZone(x, z)).map(([x, z, a], i) => [x + Math.cos(a) * (i % 2 ? 0.45 : -0.45), z - Math.sin(a) * (i % 2 ? 0.45 : -0.45), a]),
            stand: [
              ...stalls.filter((_, i) => i % 2 === 0).map(([x, z, a]) => [x + Math.sin(a) * 1.5, z + Math.cos(a) * 1.5, a + Math.PI]),
              ...stalls.filter((_, i) => i % 5 === 1).flatMap(([x, z, a]) => [
                [x + Math.sin(a) * 3.2 + Math.cos(a) * 6, z + Math.cos(a) * 3.2 - Math.sin(a) * 6, a + Math.PI / 2],
                [x + Math.sin(a) * 3.2 + Math.cos(a) * 6.9, z + Math.cos(a) * 3.2 - Math.sin(a) * 6.9, a - Math.PI / 2],
              ]),
            ],
          };
          // strings of bulbs from stall to stall: a wire by day, lit by night
          {
            const wire = [],
              bulbs = [];
            for (let i = 0; i < stalls.length - 1; i++) {
              const [ax, az, aa] = stalls[i],
                [bx, bz] = stalls[i + 1],
                L3 = Math.hypot(bx - ax, bz - az);
              if (L3 > 45 || L3 < 4) continue;
              const ox = Math.sin(aa) * 1.1,
                oz = Math.cos(aa) * 1.1,
                n = Math.max(4, Math.round(L3 / 1.6));
              for (let k = 0; k <= n; k++) {
                const t = k / n,
                  p3 = [ax + ox + (bx - ax) * t, G0 + 2.75 - Math.sin(Math.PI * t) * 0.6, az + oz + (bz - az) * t];
                if (k) wire.push(...bulbs.slice(-3), ...p3);
                bulbs.push(...p3);
                if (!k) continue;
              }
              bulbs.push(NaN, NaN, NaN); // (a break between two strings, taken out below)
            }
            const clean = [],
              segs = [];
            for (let k = 0; k < bulbs.length; k += 3) if (!Number.isNaN(bulbs[k])) clean.push(bulbs[k], bulbs[k + 1], bulbs[k + 2]);
            for (let k = 0; k < wire.length; k += 6) if (!Number.isNaN(wire[k])) segs.push(...wire.slice(k, k + 6));
            const wg = new THREE.BufferGeometry(),
              bg = new THREE.BufferGeometry();
            wg.setAttribute("position", new THREE.Float32BufferAttribute(segs, 3));
            bg.setAttribute("position", new THREE.Float32BufferAttribute(clean, 3));
            fine.add(new THREE.LineSegments(wg, new THREE.LineBasicMaterial({ color: 0x2a2a2a })));
            const lit = new THREE.Points(bg, new THREE.PointsMaterial({ map: glowTex(), color: 0xffd9a0, size: 1.7, sizeAttenuation: true, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false }));
            lit.renderOrder = 3;
            lit.visible = false;
            fine.add(lit);
            (NIGHT.glows ??= []).push(lit);
            CITY.walkStreet.bulbs = clean.length / 3;
          }
          for (const q2 of zone.length > 1 ? [zone[0], zone.at(-1)] : []) {
            const [x, z, a] = q2.it,
              gate = new THREE.Group();
            for (const sx of [-4.5, 4.5]) {
              const post = new THREE.Mesh(new THREE.BoxGeometry(0.4, 5, 0.4), postM);
              post.position.set(sx, 2.5, 0);
              post.castShadow = true;
              gate.add(post);
            }
            for (const rz of [0, Math.PI]) {
              const board = new THREE.Mesh(new THREE.PlaneGeometry(9.4, 1.2), signM);
              board.position.set(0, 4.5, rz ? -0.03 : 0.03);
              board.rotation.y = rz;
              gate.add(board);
            }
            gate.position.set(x - Math.sin(a) * 2.2, G0, z - Math.cos(a) * 2.2); // across the walk, between the planters and the rail
            gate.rotation.y = a + Math.PI / 2;
            fine.add(gate);
            CITY.walkStreet.gates.push([gate.position.x, gate.position.z]);
            // from the gate on, the tunnel of light the walking street is known for (pictures): white arches across
            // the walk every 3 m, lit by night in blue, violet, pink and gold
            {
              const s0 = CITY.walkStreet.gates.length === 1 ? 1 : -1, // into the street from either end
                L1 = Math.sqrt(L2),
                ux2 = (dx / L1) * s0,
                uz2 = (dz / L1) * s0,
                spots = [];
              for (let k = 0; k < 22; k++) {
                // (in line with the gate, which stands on the walk clear of the rail)
                const ax2 = gate.position.x - Math.sin(a) * 2.2 + ux2 * (9 + k * 3),
                  az2 = gate.position.z - Math.cos(a) * 2.2 + uz2 * (9 + k * 3);
                if (!gridHit(ax2, az2) && !onRoad(ax2, az2)) spots.push([ax2, az2, k]);
              }
              const ag = new THREE.TorusGeometry(3.6, 0.09, 6, 24, Math.PI);
              [0x4f8bff, 0xb04dff, 0xff5fa8, 0xffc24a].forEach((col, ci) => {
                const list = spots.filter((sp) => sp[2] % 4 === ci),
                  mat = new THREE.MeshStandardMaterial({ color: 0xf2f2ee, roughness: 0.4, emissive: col, emissiveIntensity: 0 }),
                  im = new THREE.InstancedMesh(ag, mat, Math.max(1, list.length));
                list.forEach(([ax2, az2], i) => im.setMatrixAt(i, mat4.compose(ps.set(ax2, G0 + 0.03, az2), q.setFromAxisAngle(sc.set(0, 1, 0), Math.atan2(ux2, uz2)), sc.set(1, 1, 1))));
                im.count = list.length;
                im.computeBoundingSphere();
                fine.add(im);
                NIGHT.extra.push([mat, 2.2]);
              });
              CITY.walkStreet.arches = (CITY.walkStreet.arches ?? 0) + spots.length;
              // no palm or planter stands inside the tunnel
              for (const k2 of ["planter", "palm"]) riverside[k2] = riverside[k2].filter(([px, pz]) => !spots.some(([sx, sz]) => Math.hypot(px - sx, pz - sz) < 4.4));
            }
            // nothing of the walk stands in the gateway
            for (const k of ["bench", "planter", "palm"]) riverside[k] = riverside[k].filter(([px, pz]) => Math.hypot(px - gate.position.x, pz - gate.position.z) > 7);
          }
        }
      }
      // (bollards only where the walk meets a street, not across the squares)
      riverside.bollard = riverside.bollard.filter(([x, z, a]) => onRoad(x - Math.sin(a) * 3.5, z - Math.cos(a) * 3.5));
      for (const k of ["bench", "planter", "palm", "bin", "bollard"]) near(kit[k], riverside[k], turned);
      // the towers' entrances: a glass canopy on two posts over dark doors, a pot plant either side (local +x out)
      inst(
        colGeo([
          [box3(0.2, 3.2, 5, 0.12, 1.6, 0), 0x3a3f45],
          [box3(4.5, 0.12, 9, 2.3, 4.1, 0), 0x9fc4d6],
          ...[-4.2, 4.2].map((z2) => [box3(0.16, 4.1, 0.16, 4.3, 2.05, z2), 0x3a3f45]),
          ...[-3.2, 3.2].flatMap((z2) => [
            [box3(0.7, 0.6, 0.7, 1.0, 0.3, z2), 0xbdb6a8],
            [new THREE.SphereGeometry(0.55, 8, 6).translate(1.0, 1.0, z2), 0x3f7a34],
          ]),
        ]),
        new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.2 }),
        doorsAt,
        turned,
      );
      CITY.doors = doorsAt.length;
      // fishing boats lie at anchor off both banks: 22 m out from every twelfth bench, where that is open water
      {
        const rings = D.water.map((w) => w.map(toO)),
          wet = (x, z) => rings.some((pts) => {
            let inn = false;
            for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) if (pts[i][1] > z !== pts[j][1] > z && x < ((pts[j][0] - pts[i][0]) * (z - pts[i][1])) / (pts[j][1] - pts[i][1]) + pts[i][0]) inn = !inn;
            return inn;
          });
        CITY.sampans = 0;
        riverside.bench.forEach(([x, z, a], i) => {
          if (i % 12 !== 5) return;
          const bx = x + Math.sin(a) * 22,
            bz = z + Math.cos(a) * 22;
          if (!wet(bx, bz) || cityHeightRaw(bx, bz) !== null || CITY.piers.some((p) => Math.hypot(p.x - bx, p.z - bz) < 60)) return;
          const boat = buildSampan();
          boat.position.set(bx, G0 + 0.05, bz);
          boat.rotation.y = a + Math.PI / 2 + (i % 5) * 0.2;
          fine.add(boat);
          CITY.sampans++;
        });
      }
      // the round flower bed of the square by the Dragon Bridge's west end ("Đường hoa Bạch Đằng", 16.06031 N
      // 108.22426 E on the satellite picture)
      {
        const m = D.man,
          bed = toO([(108.22426 - m.origin.lon) * 111320 * Math.cos((m.origin.lat * Math.PI) / 180), (16.06031 - m.origin.lat) * 110540]);
        if (!inside(bed) && !gridHit(bed[0], bed[1])) {
          near(kit.flowerBed, [[bed[0], bed[1], 0]], turned);
          CITY.flowerBed = bed;
        }
        // Rose Square (Quảng trường Hoa Hồng) on the east bank north of the Trần Thị Lý Bridge, where the map labels
        // it. ponytail: no picture of the square itself was found (searched twice; the satellite picture shows a small
        // riverside garden with a round feature): a small round paved place with beds of roses.
        const ll = (lat, lon) => toO([(lon - m.origin.lon) * 111320 * Math.cos((m.origin.lat * Math.PI) / 180), (lat - m.origin.lat) * 110540]);
        let rose = ll(16.05432, 108.22983);
        for (let k = 0; k < 40 && (gridHit(rose[0], rose[1]) || onRoad(rose[0], rose[1])); k++) rose = [rose[0], rose[1] + 3]; // inland: the office's +z is east
        if (!gridHit(rose[0], rose[1]) && !inside(rose)) {
          const disc = new THREE.Mesh(new THREE.CircleGeometry(11, 40).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xd9cfb8, roughness: 0.85, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -12 }));
          disc.position.set(rose[0], G0 + 0.03, rose[1]);
          disc.receiveShadow = true;
          g.add(disc);
          near(kit.flowerBed, [[rose[0], rose[1], 0], ...[0, 1, 2, 3].map((k) => [rose[0] + Math.cos(k * 1.571 + 0.8) * 8, rose[1] + Math.sin(k * 1.571 + 0.8) * 8, k])], ([x, z, k]) => mat4.compose(ps.set(x, G0 + 0.04, z), q.identity(), sc.setScalar(k === 0 && x === rose[0] ? 0.8 : 0.35)));
          CITY.pois.push({ name: "Quảng trường Hoa Hồng", kind: "attraction", x: rose[0], z: rose[1], y: 4 });
          CITY.rose = rose;
        }
        // places the map names that have no shape here yet
        for (const [name, lat, lon] of [
          ["Công viên Bờ Đông Cầu Rồng", 16.06215, 108.2306],
          ["Bến tàu Bạch Đằng", 16.0499, 108.2241],
        ]) {
          const at3 = ll(lat, lon);
          if (!inside(at3)) CITY.pois.push({ name, kind: "attraction", x: at3[0], z: at3[1], y: 4 });
        }
      }
      CITY.riverside = { benches: riverside.bench.length, planters: riverside.planter.length, palms: riverside.palm.length };
      near(kit.kerb, kerbs, ([x, z, a, len]) => mat4.compose(ps.set(x, G0 + 0.02, z), q.setFromAxisAngle(sc.set(0, 1, 0), a), sc.set(len, 1, 1)));
      near(kit.noPark, signs, turned);
      near(kit.cabinet, cabinets, turned);
      CITY.kerbs = kerbs.length;
    }
    // bus stops on the widest streets, one about every 380 m on alternating sides: a shelter with a glass back, a
    // bench, an advertising panel and the blue stop sign, open to the road
    {
      const stops = [];
      // where OSM maps them: the shelter stands at the node, its open side to the nearest road
      for (const bs of D.stops) {
        const [x, z] = toO(bs);
        if (inside([x, z])) continue;
        // the nearest carriageway: the foot of the perpendicular on its nearest piece, and that road's width
        let best = null,
          bd = 40;
        for (const r of D.roads) {
          if (r.w < 6 || r.bridge) continue;
          let prev = null;
          for (const p of r.pts) {
            const cur = toO(p);
            if (prev && Math.abs(cur[0] - x) + Math.abs(cur[1] - z) < 400) {
              const vx = cur[0] - prev[0],
                vz = cur[1] - prev[1],
                t = Math.max(0, Math.min(1, ((x - prev[0]) * vx + (z - prev[1]) * vz) / (vx * vx + vz * vz || 1))),
                fx = prev[0] + vx * t,
                fz = prev[1] + vz * t,
                d = Math.hypot(fx - x, fz - z);
              if (d < bd) ((bd = d), (best = [fx, fz, r.w]));
            }
            prev = cur;
          }
        }
        if (!best) continue;
        // the shelter stands on the pavement, 2.6 m off the kerb, on the side OSM maps the stop (to the right of the
        // travel there when it is mapped on the centre line)
        let nx = x - best[0],
          nz = z - best[1];
        const nl = Math.hypot(nx, nz);
        if (nl < 0.5) continue;
        const off = best[2] / 2 + 2.6,
          sx = best[0] + (nx / nl) * off,
          sz = best[1] + (nz / nl) * off;
        if (!gridHit(sx, sz) && !onRoad(sx, sz)) stops.push([sx, sz, Math.atan2(best[0] - sx, best[1] - sz), bs[2]]);
      }
      let side = 1;
      for (const r of D.stops.length ? [] : D.roads) {
        if (r.w < 11 || r.bridge) continue;
        const pts = r.pts.map(toO);
        let next = 120,
          acc = 0;
        for (let i = 0; i < pts.length - 1; i++) {
          const [ax, az] = pts[i],
            L = Math.hypot(pts[i + 1][0] - ax, pts[i + 1][1] - az) || 1,
            ux = (pts[i + 1][0] - ax) / L,
            uz = (pts[i + 1][1] - az) / L;
          for (; next < acc + L; next += 380) {
            const d = next - acc,
              off = r.w / 2 + 2.6,
              x = ax + ux * d - uz * off * side,
              z = az + uz * d + ux * off * side;
            if (inside([x, z]) || gridHit(x, z) || JPTS.some((p) => Math.hypot(p[0] - x, p[1] - z) < 30)) continue;
            stops.push([x, z, Math.atan2(uz * side, -ux * side)]); // +z towards the road
            side = -side;
          }
          acc += L;
        }
      }
      CITY.busStops = stops.length;
      CITY.busStopsAt = stops; // for the checks
      const steel = 0x3a3f45;
      inst(
        colGeo([
          ...[-1.9, 1.9].map((x) => [box3(0.08, 2.5, 0.08, x, 1.25, -0.6), steel]),
          [box3(4.3, 0.08, 1.6, 0, 2.52, -0.05), 0x1f6f8f], // the roof
          [box3(3.7, 1.7, 0.03, 0, 1.3, -0.6), 0xa9c3cf], // the glass back
          [box3(2.4, 0.06, 0.4, 0, 0.48, -0.32), 0x8a5a34], // the bench
          ...[-1.0, 1.0].map((x) => [box3(0.06, 0.48, 0.36, x, 0.24, -0.32), steel]),
          [box3(0.08, 1.9, 1.1, 1.9, 1.2, -0.05), 0xf2efe6], // the advertising panel
          [box3(0.1, 1.3, 0.8, 1.9, 1.25, -0.05), 0xd9482b],
          [new THREE.CylinderGeometry(0.035, 0.035, 2.8, 6).translate(-2.6, 1.4, 0.3), steel], // the stop's sign
          [box3(0.5, 0.5, 0.04, -2.6, 2.55, 0.3), 0x1c56b0],
          [box3(0.3, 0.16, 0.05, -2.6, 2.58, 0.3), 0xffffff],
        ]),
        new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6, metalness: 0.2 }),
        stops,
        ([x, z, a]) => mat4.compose(ps.set(x, G0 + 0.03, z), q.setFromAxisAngle(sc.set(0, 1, 0), a), sc.set(1, 1, 1)),
      );
    }
    const bikeCols = [0xb8bcc4, 0x23262b, 0x9b1c1c, 0x1f3f78, 0xe7e2d6, 0x5a5f66].map((c) => new THREE.Color(c));
    const parkedM = inst(
      scooterGeo(),
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.35 }),
      parked,
      ([x, z, a]) => mat4.compose(ps.set(x, G0 + 0.06, z), q.setFromAxisAngle(sc.set(0, 1, 0), a), sc.set(1, 1, 1)),
      ([, , , k]) => bikeCols[k % bikeCols.length],
    );
    // the player can ride them (walk/ride.js): the nearest parked scooter, taking it out of its row, and a scooter of one's own
    const rideGeo = scooterGeo(),
      rideMat = (k) => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.35, color: bikeCols[k % bikeCols.length] }),
      rideMake = (k) => {
        const m = new THREE.Mesh(rideGeo, rideMat(k));
        m.castShadow = true;
        return m;
      };
    o.cityRide = {
      y: G0 + 0.06,
      grip: GRIP,
      /** A vehicle of the traffic stands or drives at (x, z). ponytail: the vehicles do not queue behind each other. */
      blocked(x, z) {
        const n = TRAFFIC.near ?? [];
        for (let i = 0; i < n.length; i += 3) if ((n[i] - x) ** 2 + (n[i + 1] - z) ** 2 < n[i + 2] ** 2) return true;
        return false;
      },
      make: rideMake,
      near(x, z, reach) {
        let best = null;
        for (const m of parkedM) {
          if (!m.visible) continue;
          m.userData.items.forEach((it, i) => {
            const d = Math.hypot(it[0] - x, it[1] - z);
            if (!it.taken && d < (best?.d ?? reach)) best = { d, m, i, x: it[0], z: it[1], yaw: it[2], k: it[3] };
          });
        }
        return best;
      },
      take(hit) {
        hit.m.userData.items[hit.i].taken = true;
        hit.m.setMatrixAt(hit.i, ZERO);
        hit.m.instanceMatrix.needsUpdate = true;
        return rideMake(hit.k);
      },
    };
    inst(new THREE.CylinderGeometry(0.17, 0.14, 0.42, 8).translate(0, 0.21, 0), new THREE.MeshStandardMaterial({ color: 0xc7302b, roughness: 0.6 }), stools.flatMap(([x, z]) => [[x, z], [x + 0.55, z + 0.3], [x - 0.5, z + 0.35]]), ([x, z]) => mat4.compose(ps.set(x, G0 + 0.06, z), q.identity(), sc.set(1, 1, 1)));
    inst(new THREE.CylinderGeometry(0.12, 0.17, 8.5, 6).translate(0, 4.25, 0), new THREE.MeshStandardMaterial({ color: 0xa9a59c, roughness: 0.9 }), poles, ([x, z]) => mat4.compose(ps.set(x, G0, z), q.identity(), sc.set(1, 1, 1)));
    // the wires between neighbouring poles: a few sagging lines each
    {
      const wp = [];
      for (let i = 0; i < poles.length - 1; i++) {
        const [ax, az] = poles[i],
          [bx, bz] = poles[i + 1],
          L = Math.hypot(bx - ax, bz - az);
        if (L > 40 || L < 5) continue;
        for (let w = 0; w < 4; w++)
          for (let k = 0; k < 8; k++) {
            const t0 = k / 8,
              t1 = (k + 1) / 8,
              sag = (t) => 4 * t * (1 - t) * (0.6 + w * 0.15);
            wp.push(ax + (bx - ax) * t0, G0 + 7.6 - w * 0.35 - sag(t0), az + (bz - az) * t0, ax + (bx - ax) * t1, G0 + 7.6 - w * 0.35 - sag(t1), az + (bz - az) * t1);
          }
      }
      if (wp.length) {
        const geo = new THREE.BufferGeometry();
        geo.setAttribute("position", new THREE.Float32BufferAttribute(wp, 3));
        fine.add(new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0x1b1c1f })));
      }
    }
    // traffic lights where OSM maps signals: on each road through the node a pole at the kerb to the right, its
    // head turned to the traffic that arrives along that road, red over green
    {
      const lights = [];
      for (const r of D.roads) {
        if (r.w < 6 || r.bridge) continue;
        const pts = r.pts.map(toO);
        for (let i = 0; i < pts.length; i++) {
          const h = JUNC.get(jKey(r.pts[i]));
          if (h === undefined) continue;
          const a = pts[Math.max(0, i - 1)],
            b = pts[Math.min(pts.length - 1, i + 1)],
            L = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1,
            ux = (b[0] - a[0]) / L,
            uz = (b[1] - a[1]) / L,
            x = pts[i][0] - uz * (r.w / 2 + 0.9),
            z = pts[i][1] + ux * (r.w / 2 + 0.9);
          if (inside([x, z]) || onRoad(x, z) || lights.some((l) => Math.hypot(l[0] - x, l[1] - z) < 3)) continue;
          lights.push([x, z, Math.abs(uz) > Math.abs(ux) ? 0 : 1, h & 1, Math.atan2(-ux, -uz)]); // the head looks back along the road
        }
      }
      const up1 = new THREE.Vector3(0, 1, 0),
        placeL = ([x, z, , , ry]) => mat4.compose(ps.set(x, G0, z), q.setFromAxisAngle(up1, ry), sc.set(1, 1, 1));
      const lamp = (y, hex) => inst(new THREE.SphereGeometry(0.11, 8, 6).translate(0, y, 0.16), new THREE.MeshBasicMaterial({ color: hex }), lights, placeL, () => white);
      inst(new THREE.CylinderGeometry(0.09, 0.1, 4.2, 6).translate(0, 2.1, 0), new THREE.MeshStandardMaterial({ color: 0x2a2d31, roughness: 0.5 }), lights, placeL);
      inst(new THREE.BoxGeometry(0.36, 1.1, 0.3).translate(0, 4.6, 0), new THREE.MeshStandardMaterial({ color: 0x1b1c1f, roughness: 0.6 }), lights, placeL);
      CITY.signals = { red: lamp(4.95, 0xff3b30), green: lamp(4.25, 0x34c759) };
      CITY.sigTick = -1;
    }
    // traffic: on the roads of 6 m and more; motorbikes outnumber cars as in Da Nang
    {
      const roadsT = [];
      for (const r of D.roads) {
        if (r.w < 6 || r.bridge) continue;
        const pts = r.pts.map(toO);
        if (pts.every(inside)) continue;
        const cum = [0];
        for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
        if (cum.at(-1) < 30) continue;
        // its points that are crossings with lights: the phase there
        // (+4: no stopping when arriving from the point before, +8: from the point after; armClear)
        const stopless = (i, n) => !pts[n] || !armClear(pts[i], pts[n], STOP);
        const jn =
          r.pts.some((p) => JUNC.has(jKey(p)))
            ? r.pts.map((p, i) => (JUNC.has(jKey(p)) ? (JUNC.get(jKey(p)) % 2) + (stopless(i, i - 1) ? 4 : 0) + (stopless(i, i + 1) ? 8 : 0) : -1))
            : null;
        roadsT.push({ pts, cum, len: cum.at(-1), w: r.w, jn, ow: !!r.ow });
      }
      TRAFFIC.list = [];
      let s = 1;
      const rr = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
      for (const road of roadsT) {
        const n = Math.max(1, Math.round(road.len / (road.w >= 11 ? 22 : 45)));
        for (let k = 0; k < n; k++) {
          const bike = rr() < 0.82,
            flip = rr() < 0.5,
            dir = road.ow || flip ? 1 : -1; // a one-way street runs the way OSM draws it
          TRAFFIC.list.push({
            road,
            kind: bike ? "bike" : "car",
            d: rr() * road.len,
            dir,
            i: 0,
            speed: bike ? 8 + rr() * 4 : 10 + rr() * 4,
            // (on a one-way street the whole width is theirs)
            lane: road.ow ? (rr() - 0.5) * (road.w - 2.4) : road.w / 4 + (bike ? 0.6 + rr() * 0.8 : 0),
            gap: rr() * 12, // how far behind the stop line it waits. ponytail: no queue; a car may wait inside another
          });
        }
      }
      const nb = TRAFFIC.list.filter((v) => v.kind === "bike").length,
        nc = TRAFFIC.list.length - nb;
      // a motorbike with its rider; a car body and its glasshouse
      TRAFFIC.bikes = new THREE.InstancedMesh(scooterGeo(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.35, metalness: 0.35 }), Math.max(1, nb));
      TRAFFIC.riders = new THREE.InstancedMesh(riderGeo(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.8 }), Math.max(1, nb));
      TRAFFIC.cars = new THREE.InstancedMesh(carGeo(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.25, metalness: 0.6 }), Math.max(1, nc));
      TRAFFIC.carGlass = new THREE.InstancedMesh(carGlassGeo(), new THREE.MeshStandardMaterial({ color: 0x1d2630, roughness: 0.08, metalness: 0.8 }), Math.max(1, nc));
      const carCols = [0xf2f2f0, 0x1c1d20, 0xb7bcc2, 0x8d1b1b, 0x274a7a, 0x9a9a92].map((c) => new THREE.Color(c));
      for (let i = 0; i < nc; i++) TRAFFIC.cars.setColorAt(i, carCols[i % carCols.length]);
      const shirts = [0xffffff, 0xcfe0f5, 0xf3d1d6, 0xe9dcc4, 0xd2d4d8, 0xf4ecb8].map((c) => new THREE.Color(c));
      for (let i = 0; i < nb; i++) (TRAFFIC.bikes.setColorAt(i, bikeCols[i % bikeCols.length]), TRAFFIC.riders.setColorAt(i, shirts[i % shirts.length]));
      let nth = 0;
      for (const v of TRAFFIC.list) {
        v.col = (v.kind === "bike" ? bikeCols : carCols)[nth % 6];
        v.shirt = shirts[nth++ % 6];
      }
      // headlights and tail lights: their own unlit meshes on the vehicles' matrices, bright enough to bloom
      const lightM = new THREE.MeshBasicMaterial({ vertexColors: true, color: new THREE.Color(2.2, 2.2, 2.2) });
      TRAFFIC.bikeL = new THREE.InstancedMesh(colGeo([[box3(0.2, 0.13, 0.06, 0, 1.0, 0.68), 0xfff4d6], [box3(0.16, 0.08, 0.05, 0, 0.78, -0.76), 0xff2a1a]]), lightM, Math.max(1, nb));
      TRAFFIC.carL = new THREE.InstancedMesh(
        colGeo([-0.62, 0.62].flatMap((x) => [[box3(0.32, 0.13, 0.05, x, 0.76, 2.22), 0xfff4d6], [box3(0.32, 0.1, 0.05, x, 0.8, -2.22), 0xff2a1a]])),
        lightM,
        Math.max(1, nc),
      );
      TRAFFIC.bikeL.instanceMatrix = TRAFFIC.bikes.instanceMatrix;
      TRAFFIC.carL.instanceMatrix = TRAFFIC.cars.instanceMatrix;
      for (const m of [TRAFFIC.bikes, TRAFFIC.riders, TRAFFIC.cars, TRAFFIC.carGlass, TRAFFIC.bikeL, TRAFFIC.carL]) {
        m.frustumCulled = false;
        fine.add(m);
      }
    }
    skyBuild(g);
    WK.q.grace = performance.now() + 6000; // the build and its first frames (shaders, textures) are a hitch
    CITY.group = g;
    scene.add(g);
    applyNight(o.AMB.now?.time === "night");
    WK.dirty = true; // the walkable bounds grow to the city
    o.invalidate();
  }
  /** One mesh from a bucket. */
  function meshOf(bk, mat, shadows = false) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(bk.p, 3));
    geo.setAttribute("normal", new THREE.Float32BufferAttribute(bk.n, 3));
    geo.setAttribute("uv", new THREE.Float32BufferAttribute(bk.u, 2));
    geo.setAttribute("color", new THREE.Float32BufferAttribute(bk.c, 3));
    geo.computeBoundingSphere();
    const m = new THREE.Mesh(geo, mat);
    m.receiveShadow = true;
    m.castShadow = shadows; // out in the city the sun's shadow map follows the player (sunFollow)
    m.matrixAutoUpdate = false;
    m.updateMatrix();
    return m;
  }
  /** Parts [geometry, colour] as one geometry with vertex colours (white parts take the instance's colour). */
  function colGeo(parts) {
    const P = [],
      N = [],
      C = [],
      c = new THREE.Color();
    for (const [geo, hex] of parts) {
      const gn = geo.toNonIndexed();
      c.set(hex);
      P.push(...gn.attributes.position.array);
      N.push(...gn.attributes.normal.array);
      for (let k = 0; k < gn.attributes.position.count; k++) C.push(c.r, c.g, c.b);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(P, 3));
    geo.setAttribute("normal", new THREE.Float32BufferAttribute(N, 3));
    geo.setAttribute("color", new THREE.Float32BufferAttribute(C, 3));
    return geo;
  }
  // a Vietnamese scooter, its rider sitting on it, and a sedan; +z is forward
  const box3 = (w, h, d, x, y, z) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
  const wheel = (r, w, x, y, z) => new THREE.CylinderGeometry(r, r, w, 14).rotateZ(Math.PI / 2).translate(x, y, z);
  /** A side profile [forward, up] extruded across `w` metres, rounded at its edges; +z is forward. */
  const shell = (profile, w, bevel = 0.05) => {
    const sh = new THREE.Shape(profile.map(([f, y]) => new THREE.Vector2(-f, y)));
    return new THREE.ExtrudeGeometry(sh, { depth: w - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 8 })
      .translate(0, 0, -(w - bevel * 2) / 2)
      .rotateY(Math.PI / 2);
  };
  const disc = (r, w, x, y, z, seg = 16) => new THREE.CylinderGeometry(r, r, w, seg).rotateZ(Math.PI / 2).translate(x, y, z);
  // a Vietnamese step-through scooter: leg shield, flat floorboard, a long seat over the engine, small wheels
  const scooterGeo = () =>
    colGeo([
      // the painted body (white: the instance's colour)
      [shell([[0.5, 0.34], [0.6, 0.6], [0.64, 0.98], [0.5, 1.06], [0.42, 0.98], [0.4, 0.5], [0.3, 0.4], [-0.12, 0.4], [-0.2, 0.74], [-0.86, 0.8], [-0.94, 0.72], [-0.8, 0.5], [-0.42, 0.3], [0.3, 0.28]], 0.36), 0xffffff],
      [shell([[0.52, 0.52], [0.86, 0.5], [0.92, 0.38], [0.5, 0.4]], 0.16, 0.03), 0xffffff], // the front mudguard
      [shell([[-0.14, 0.78], [-0.82, 0.84], [-0.84, 0.92], [-0.2, 0.9]], 0.3, 0.04), 0x16161a], // the seat
      [disc(0.25, 0.1, 0, 0.25, 0.7), 0x111111],
      [disc(0.25, 0.11, 0, 0.25, -0.62), 0x111111],
      [disc(0.14, 0.12, 0, 0.25, 0.7, 10), 0x9a9da2], // the rims
      [disc(0.14, 0.13, 0, 0.25, -0.62, 10), 0x9a9da2],
      [box3(0.05, 0.5, 0.05, 0.07, 0.5, 0.68).rotateX(0), 0x2a2a2e], // the fork
      [box3(0.05, 0.5, 0.05, -0.07, 0.5, 0.68), 0x2a2a2e],
      [new THREE.CylinderGeometry(0.018, 0.018, 0.66, 6).rotateZ(Math.PI / 2).translate(0, 1.1, 0.46), 0x1c1c1e], // the handlebar
      [box3(0.1, 0.05, 0.05, 0.3, 1.1, 0.46), 0x0e0e0e],
      [box3(0.1, 0.05, 0.05, -0.3, 1.1, 0.46), 0x0e0e0e],
      [box3(0.012, 0.2, 0.012, 0.24, 1.22, 0.46), 0x1c1c1e], // the mirrors
      [box3(0.012, 0.2, 0.012, -0.24, 1.22, 0.46), 0x1c1c1e],
      [box3(0.1, 0.07, 0.02, 0.26, 1.34, 0.45), 0x30343a],
      [box3(0.1, 0.07, 0.02, -0.26, 1.34, 0.45), 0x30343a],
      [new THREE.CylinderGeometry(0.05, 0.06, 0.55, 8).rotateX(Math.PI / 2).translate(0.2, 0.36, -0.55), 0xb9bcc0], // the exhaust
      [box3(0.16, 0.1, 0.02, 0, 0.56, -0.93), 0xf2f2ee], // the number plate
    ]);
  const riderGeo = () =>
    colGeo([
      [box3(0.36, 0.2, 0.45, 0, 0.98, -0.15), 0x2e3b55], // hips and thighs
      [box3(0.3, 0.45, 0.14, 0, 0.68, 0.18), 0x2e3b55], // shins
      [box3(0.4, 0.55, 0.26, 0, 1.36, -0.22), 0xffffff], // the shirt
      [box3(0.1, 0.1, 0.55, 0.2, 1.38, 0.12), 0xffffff],
      [box3(0.1, 0.1, 0.55, -0.2, 1.38, 0.12), 0xffffff],
      [new THREE.SphereGeometry(0.16, 12, 9).translate(0, 1.82, -0.18), 0xe8e8e8], // the helmet
      [box3(0.18, 0.1, 0.04, 0, 1.76, -0.03), 0xc69c7d], // the face under the visor
    ]);
  // a saloon car: the body's side profile across 1.74 m, wheels with rims in the arches
  const carGeo = () =>
    colGeo([
      [shell([[2.2, 0.32], [2.22, 0.62], [2.05, 0.84], [1.0, 0.93], [0.42, 1.38], [-0.82, 1.4], [-1.42, 0.98], [-2.1, 0.94], [-2.2, 0.8], [-2.2, 0.34]], 1.74, 0.08), 0xffffff],
      ...[-1, 1].flatMap((sx) => [1.36, -1.34].flatMap((z) => [
        [disc(0.33, 0.22, sx * 0.79, 0.33, z), 0x101010],
        [disc(0.2, 0.23, sx * 0.795, 0.33, z, 10), 0xa5a8ad],
      ])),
      [box3(1.3, 0.1, 0.03, 0, 0.5, 2.22), 0x1a1a1a], // the grille
      [box3(0.5, 0.12, 0.02, 0, 0.62, -2.21), 0xf2f2ee], // the number plate
      [box3(0.14, 0.08, 0.2, 0.93, 1.0, 0.72), 0xffffff], // the mirrors
      [box3(0.14, 0.08, 0.2, -0.93, 1.0, 0.72), 0xffffff],
    ]);
  /** The car's glasshouse: windscreen, side and rear windows as one dark shape just proud of the body. */
  const carGlassGeo = () => shell([[0.92, 0.97], [0.4, 1.34], [-0.8, 1.36], [-1.34, 1.0]], 1.76, 0.02);
  function mergeGeos(geos) {
    let n = 0;
    for (const g of geos) n += (g.index ? g.index.count : g.attributes.position.count) * 3;
    const p = new Float32Array(n),
      nr = new Float32Array(n);
    let o2 = 0;
    for (const g of geos) {
      const a = g.attributes.position.array,
        idx = g.index ? g.index.array : [...Array(a.length / 3).keys()];
      for (const k of idx) {
        p.set([a[k * 3], a[k * 3 + 1], a[k * 3 + 2]], o2);
        nr.set([0, 1, 0], o2);
        o2 += 3;
      }
      g.dispose();
    }
    const uv = new Float32Array((n / 3) * 2);
    for (let i = 0; i < n / 3; i++) uv.set([p[i * 3], p[i * 3 + 2]], i * 2); // metres
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(p, 3));
    geo.setAttribute("normal", new THREE.BufferAttribute(nr, 3));
    geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    return geo;
  }
}

const wq = new THREE.Quaternion(),
  pq = new THREE.Quaternion(),
  A = new THREE.Vector3(),
  Bv = new THREE.Vector3(),
  Cv = new THREE.Vector3(),
  ab = new THREE.Vector3(),
  cb = new THREE.Vector3();
/** Turns `bone` by the world rotation `q`. */
export function turn(bone, q) {
  bone.parent.getWorldQuaternion(pq);
  bone.getWorldQuaternion(wq).premultiply(q);
  bone.quaternion.copy(pq.invert().multiply(wq));
  bone.updateMatrixWorld(true);
}
/** Two-bone reach: bends the elbow to the target's distance, then swings the arm onto it. */
export function reach(upper, fore, hand, target) {
  upper.getWorldPosition(A);
  fore.getWorldPosition(Bv);
  hand.getWorldPosition(Cv);
  const la = A.distanceTo(Bv),
    lb = Bv.distanceTo(Cv),
    d = Math.min(A.distanceTo(target), (la + lb) * 0.98);
  ab.subVectors(A, Bv).normalize();
  cb.subVectors(Cv, Bv).normalize();
  const now = ab.angleTo(cb),
    want = Math.acos(THREE.MathUtils.clamp((la * la + lb * lb - d * d) / (2 * la * lb), -1, 1)),
    axis = ab.clone().cross(cb);
  if (axis.lengthSq() > 1e-8) turn(fore, new THREE.Quaternion().setFromAxisAngle(axis.normalize(), want - now));
  hand.getWorldPosition(Cv);
  turn(upper, new THREE.Quaternion().setFromUnitVectors(Cv.sub(A).normalize(), target.clone().sub(A).normalize()));
}
