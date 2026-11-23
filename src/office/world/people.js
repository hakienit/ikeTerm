import { OFFICE_PEOPLE, officePeople, officeEnv, officeEnvSharp, officeKTX2, ENV_SHARED, outsideEnv } from "../catalog.js";
import * as THREE from "three";

/**
 * People: loading the avatars, clips and scenery files, and the people's materials and textures.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupPeople(o) {
  Object.defineProperties(o, {
    PEOPLE: { get: () => PEOPLE, configurable: true },
    POOR: { get: () => POOR, configurable: true },
    PPL: { get: () => PPL, configurable: true },
    envLoad: { get: () => envLoad, configurable: true },
    envNeeded: { get: () => envNeeded, configurable: true },
    gone: {
      get: () => gone,
      set: (v) => {
        gone = v;
      },
      configurable: true,
    },
    peopleDesks: { get: () => peopleDesks, configurable: true },
    peopleLoad: { get: () => peopleLoad, configurable: true },
    person: { get: () => person, configurable: true },
    personClip: { get: () => personClip, configurable: true },
    personPlay: { get: () => personPlay, configurable: true },
    sitClip: { get: () => sitClip, configurable: true },
    warm: { get: () => warm, configurable: true },
    whileAlive: { get: () => whileAlive, configurable: true },
  });
  const { ASSETS, MAPS, SHARED, WK, extras, renderer } = o;
  // The avatars are Microsoft Rocketbox (MIT), in public/office/people/ (rebuilt by docs/ui-sandbox/2026-11-18-office-walk-pack.mjs).
  // Each person rides on its character's carrier, so walks, status marks and cards all work on the carrier.
  const PEOPLE = OFFICE_PEOPLE;
  /** The plainest clothes of the pool (hoodies, T-shirts, shorts): only the couriers wear them. */
  const POOR = ["Male_Adult_04", "Male_Adult_09", "Male_Adult_11", "Male_Adult_20", "Female_Adult_12", "Female_Adult_17"];
  let gone = false; // set by destroy()
  const PPL = {
    ready: null,
    loaded: false,
    AV: {},
    CLIP: {},
    TEX: {},
    list: [],
    run: 0,
    env: {},
    envAsked: new Set(),
    kept: new Map(), // the people of the last build, by character and avatar, put back on by the next one
    envDone: new Set(),
    envChain: Promise.resolve(),
  };
  /** What a seated person does, by the agent's state: at ease when idle, typing when busy (see personType). */
  const sitClip = (st, turn) =>
    st === "busy"
      ? "sit_table_breathe_01"
      : st === "waiting"
        ? "sit_table_idle_waiting_01"
        : st === "stuck"
          ? ["sit_table_idle_scratch_head", "sit_table_gestic_thoughtful"][turn % 2]
          : st === "shell"
            ? "sit_table_idle_look_around"
            : ["sit_table_idle_relaxed_01", "sit_table_idle_roll_head", "sit_table_idle_relaxed_01", "sit_table_idle_yawn"][turn % 4];
  /** Never settles once the scene is destroyed: a scene that went away while its files were read must not build or draw again. */
  const whileAlive = (p) => {
    const stop = () => new Promise(() => {});
    return p.then(
      (v) => (gone ? stop() : v),
      (e) => (gone ? stop() : Promise.reject(e)),
    );
  };
  const peopleLoad = () => whileAlive(peopleFiles());
  function peopleFiles() {
    return (PPL.ready ??= (async () => {
      await officePeople(ASSETS, []); // the clips; each avatar is read when somebody wears it (peopleApply, walkPlayer)
      const [fbx, su] = await Promise.all([import("three/addons/loaders/FBXLoader.js"), import("three/addons/utils/SkeletonUtils.js")]);
      PPL.FBXLoader = fbx.FBXLoader;
      PPL.clone = su.clone;
      PPL.texL = new THREE.TextureLoader();
      PPL.loaded = true;
    })());
  }
  /**
   * Reads and parses the scenery `ids` not asked for yet, with the materials the first time: only what the map on screen
   * draws. Reads queue behind each other, so whoever waits on one also waits on the reads before it.
   */
  function envLoad(ids) {
    const todo = ids.filter((id) => !PPL.envAsked.has(id));
    for (const id of todo) PPL.envAsked.add(id); // a missing file is not asked for again
    return (PPL.envChain = PPL.envChain.then(async () => {
      if (!todo.length && PPL.envDone.has("materials")) return;
      const ktx2 = await officeKTX2(renderer, ASSETS, o.options.ramGB <= 8.5);
      // the floors and walls nearest the camera at 2k where the RAM allows (master plan A4.2), read with the rest
      await Promise.all([officeEnv(ASSETS, todo), o.options.ramGB > 8.5 && officeEnvSharp(ASSETS)]);
      PPL.ktx2 = ktx2; // the materials' photographs are read from here on (envTex), every file of them in
      const { GLTFLoader } = await import("three/addons/loaders/GLTFLoader.js"),
        loader = new GLTFLoader().setKTX2Loader(ktx2);
      await Promise.all(
        todo
          .filter((id) => window.WALKENV?.models[id])
          .map(
            (id) =>
              new Promise((ok) =>
                loader.parse(
                  window.WALKENV.models[id],
                  "",
                  (g) => {
                    const box = new THREE.Box3().setFromObject(g.scene);
                    PPL.env[id] = { scene: g.scene, min: box.min, size: box.getSize(new THREE.Vector3()), mid: box.getCenter(new THREE.Vector3()) };
                    // kept for the life of the page: a rebuild must not dispose what every copy shares
                    g.scene.traverse((ob) => {
                      if (!ob.isMesh) return;
                      // glass that bends light (transmission: a clock's cover, a lantern's panes) makes three.js draw every
                      // opaque thing a second time into a texture, on every frame: one clock doubled IT1's draw calls. It
                      // is drawn as plain see-through glass instead.
                      for (const m of [ob.material].flat())
                        if (m.transmission > 0) Object.assign(m, { transmission: 0, transparent: true, opacity: Math.min(m.opacity, 0.3), depthWrite: false });
                      SHARED.add(ob.geometry).add(ob.material);
                      for (const k of ["map", "normalMap", "roughnessMap", "metalnessMap", "aoMap"]) if (ob.material[k]) warm(shrink(ob.material[k]));
                    });
                    // kept parsed for the page (Settings › Asset Office draws from it too); the base64 text can go
                    (window.WALKENV.scenes ??= {})[id] = g.scene;
                    delete window.WALKENV.models[id];
                    ok();
                  },
                  () => ok(),
                ),
              ),
          ),
      );
      for (const id of [...todo, "materials"]) PPL.envDone.add(id);
    }));
  }
  /** The scenery the map on screen needs: the materials, the shared pieces and its own. */
  const envNeeded = () => ["materials", ...ENV_SHARED, ...(MAPS[WK.map]?.env ?? []), ...(WK.map === "tower" ? [] : outsideEnv(WK.map))];
  /** The same geometry with its triangles sorted by material, so that each material is drawn once instead of once per group. */
  function byMaterial(geo) {
    if (geo.index || geo.groups.length < 2) return geo;
    const groups = [...geo.groups].sort((a, b) => a.materialIndex - b.materialIndex),
      out = new THREE.BufferGeometry();
    for (const [name, at] of Object.entries(geo.attributes)) {
      const arr = new at.array.constructor(at.array.length);
      let w = 0;
      for (const g of groups) {
        arr.set(at.array.subarray(g.start * at.itemSize, (g.start + g.count) * at.itemSize), w);
        w += g.count * at.itemSize;
      }
      out.setAttribute(name, new THREE.BufferAttribute(arr, at.itemSize, at.normalized));
    }
    let start = 0;
    for (const g of groups) {
      const last = out.groups.at(-1);
      if (last && last.materialIndex === g.materialIndex) last.count += g.count;
      else out.addGroup(start, g.count, g.materialIndex);
      start += g.count;
    }
    return out;
  }
  // A texture goes to the graphics card as soon as it is read, not the first time its owner comes into view: that
  // upload, in the middle of a walk, was a frame of 37 ms.
  const warm = (t) => renderer.initTexture(t);
  /**
   * Texture `t` drawn down to `size` px a side. WebKit's GPU process holds about 25 MB per 1024 px texture (measured
   * 2026-11-19): at 512 the four shared props alone took 212 MB less, and the Office must stay under 400 MB.
   */
  function shrink(t, size = 512) {
    const im = t.image;
    if (!im || Math.max(im.width, im.height) <= size) return t;
    const c = document.createElement("canvas");
    c.width = c.height = size;
    c.getContext("2d").drawImage(im, 0, 0, size, size);
    im.close?.();
    t.image = c;
    t.needsUpdate = true;
    return t;
  }
  /**
   * Skin: a physical material with a soft sheen, and light that wraps past the shadow line reddened, as it does
   * through ears, the nose and fingers (subsurface scattering, faked by wrapped diffuse from each directional light).
   */
  const skinMat = (map) => {
    const m = new THREE.MeshPhysicalMaterial({ map, roughness: 0.5, sheen: 0.25, sheenRoughness: 0.6, sheenColor: new THREE.Color(0xffd6c4) });
    m.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace(
        "#include <lights_fragment_end>",
        `#include <lights_fragment_end>
        #if NUM_DIR_LIGHTS > 0
          for (int i = 0; i < NUM_DIR_LIGHTS; i++) {
            float nl = dot(normal, directionalLights[i].direction);
            reflectedLight.directDiffuse += directionalLights[i].color * (max(0.0, (nl + 0.6) / 1.6) - max(0.0, nl)) * diffuseColor.rgb * vec3(1.0, 0.5, 0.4) * 0.3;
          }
        #endif`,
      );
    };
    m.customProgramCacheKey = () => "skin";
    return m;
  };
  /** Avatar texture `k`, read once (KTX2 since master plan D5, so it arrives a moment after the avatar); null without one. */
  const personTex = (k) => {
    const url = window.WALK.tex[k];
    return (PPL.TEX[k] ??= url
      ? (url.startsWith("data:image/ktx2") ? officeKTX2(renderer, ASSETS, o.options.ramGB <= 8.5).then((l) => l.loadAsync(url)) : PPL.texL.loadAsync(url)).then((t) => {
          t.colorSpace = THREE.SRGBColorSpace;
          warm(t);
          return t;
        })
      : null);
  };
  /** A fresh copy of avatar `id`, 1.75 units tall times `k`, with its mixer. */
  function person(id, k = 1) {
    if (!PPL.AV[id]) {
      const warn = console.warn;
      console.warn = () => {}; // the FBX names TGA files that are not shipped; the maps are set just below
      const root = new PPL.FBXLoader(new THREE.LoadingManager()).parse(Uint8Array.from(atob(window.WALK.fbx[id]), (c) => c.charCodeAt(0)).buffer, "");
      console.warn = warn;
      for (const c of [...root.children]) if (c.isLight) root.remove(c);
      root.traverse((n) => {
        if (!n.isSkinnedMesh) return;
        n.frustumCulled = false;
        n.castShadow = true;
        n.geometry = byMaterial(n.geometry);
        n.material = [].concat(n.material).map((m) => {
          const tex = personTex(m.name);
          if (!tex) return new THREE.MeshStandardMaterial({ color: 0x8a8a8a, roughness: 0.8 });
          const mat = m.name.endsWith("opacity")
            ? new THREE.MeshStandardMaterial({ alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.7 })
            : // the head map is the face, the neck and the hair: skin lets light through; the body map is mostly cloth
              m.name.endsWith("head")
              ? skinMat(null)
              : new THREE.MeshStandardMaterial({ roughness: 0.78 });
          // hidden until its texture is in, not drawn grey for a moment; every copy of the avatar shares it
          mat.visible = false;
          tex.then(
            (map) => Object.assign(mat, { map, visible: true, needsUpdate: true }),
            () => (mat.visible = true), // grey rather than missing
          );
          return mat;
        });
      });
      root.userData.restY = root.getObjectByName("Bip01").position.y;
      PPL.AV[id] = root;
    }
    const root = PPL.clone(PPL.AV[id]);
    root.scale.setScalar(0.01 * k);
    return { id, root, k, mixer: new THREE.AnimationMixer(root), act: {}, cur: "", restY: root.userData.restY };
  }
  /** Rocketbox clips also move a helper node that the avatars do not have. */
  const boneTrack = (t) => !t.n.startsWith("MotionExtractionHelper");
  function personClip(name, restY) {
    const c = window.WALK.clips[name],
      k = restY / window.WALK.clips.walk_neutral.rest; // the standing skeleton: a sitting clip's own rest pose is already seated
    return (PPL.CLIP[name + k.toFixed(3)] ??= new THREE.AnimationClip(
      name,
      c.d,
      c.tracks.filter(boneTrack).map((t) =>
        t.n.endsWith(".position")
          ? new THREE.VectorKeyframeTrack(
              t.n,
              t.t,
              t.v.map((v, i) => (i % 3 === 1 ? v * k : v)),
            )
          : new THREE.QuaternionKeyframeTrack(t.n, t.t, t.v),
      ),
    ));
  }
  /** Cross-fades a person to clip `name`. */
  function personPlay(p, name, fade = 0.25) {
    if (p.cur === name) return p.act[name];
    const a = (p.act[name] ??= p.mixer.clipAction(personClip(name, p.restY)));
    a.reset().play();
    if (p.cur) p.act[p.cur].crossFadeTo(a, fade, false);
    p.cur = name;
    return a;
  }
  /** Every seated character gets a real desk of a person's height and a chair. */
  function peopleDesks() {
    const all = [...o.agents3d, ...extras()],
      groups = new Set(all.map((it) => it.group));
    for (const it of all) {
      if (it.inYard || it.data.courier) continue;
      for (const c of it.group.children) {
        if (c === it.hud || c === it.ch.g || groups.has(c)) continue;
        c.visible = false; // a keeper's lamp (it stays clickable)
      }
      o.realDesk(it);
    }
    // one unseen box takes the clicks of a free desk, so the desk itself still merges with the room (a pickable mesh is
    // never merged: every part of every free desk was its own draw call)
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    for (const it of o.freeDesks) {
      o.realDesk(it);
      const hit = new THREE.Mesh(o.G.box, hitMat);
      hit.scale.set(1.7, 1.2, 1.9);
      hit.position.set(0, 0.6, 0.6);
      hit.userData.free = it;
      it.group.add(hit);
      o.pickable.push(hit);
    }
  }
}
