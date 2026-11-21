import { RGBELoader } from "three/addons/loaders/RGBELoader.js";
import * as THREE from "three";
import { LightProbeGenerator } from "three/addons/lights/LightProbeGenerator.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";

/**
 * Lighting: the map's HDRI, the bounce light probe, the sun and its shadows.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupLighting(o) {
  Object.defineProperties(o, {
    envApply: { get: () => envApply, configurable: true },
    gi: { get: () => gi, configurable: true },
    giRT: { get: () => giRT, configurable: true },
    giTimer: {
      get: () => giTimer,
      set: (v) => {
        giTimer = v;
      },
      configurable: true,
    },
    giUpdate: { get: () => giUpdate, configurable: true },
    peopleReal: { get: () => peopleReal, configurable: true },
  });
  const { ASSETS, INK, MAPS, REAL, WK, hemi, keep, moon, renderer, scene, surfDetail } = o;
  /**
   * The lighting a map's `hdri` (a Poly Haven photo of a real room in public/office/hdri/) gives, once loaded:
   * { tex, scale }, where scale brings its mean brightness to HDRI_MEAN, since a photo's windows are far brighter than
   * the generic room. Undefined until loaded. Each is read once and kept.
   * ponytail: plain mean over the equirect pixels, no cos-latitude weight; weight it if a sky-heavy photo looks off.
   */
  const HDRI_MEAN = 0.4;
  function hdri(id) {
    if (!id) return;
    REAL.hdri ??= {};
    if (!(id in REAL.hdri)) {
      REAL.hdri[id] = null;
      new RGBELoader().setDataType(THREE.FloatType).load(`${ASSETS}hdri/${id}.hdr`, (t) => {
        const d = t.image.data;
        let sum = 0;
        for (let i = 0; i < d.length; i += 4) sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
        const pm = new THREE.PMREMGenerator(renderer);
        REAL.hdri[id] = { tex: pm.fromEquirectangular(t).texture, scale: HDRI_MEAN / (sum / (d.length / 4)) };
        t.dispose();
        pm.dispose();
        envApply();
        o.invalidate();
      });
    }
    return REAL.hdri[id] ?? undefined;
  }
  /**
   * Bounce light: once a map is built and after each change of light, the scene is photographed in six directions from
   * the middle of the floor and turned into a light probe, so walls, floor and furniture tint what stands among them
   * (coloured light from a brick wall, warm light off a wooden floor). ponytail: one probe for the whole map; a grid
   * of probes would let each room keep its own colour.
   */
  const giRT = new THREE.WebGLCubeRenderTarget(32, { type: THREE.HalfFloatType }),
    giCam = new THREE.CubeCamera(0.1, 120, giRT),
    gi = new THREE.LightProbe();
  gi.intensity = 0;
  scene.add(gi);
  let giTimer = 0;
  function giUpdate() {
    clearTimeout(giTimer);
    giTimer = setTimeout(async () => {
      if (!o.world || !REAL.center || o.gone) return;
      giCam.position.copy(REAL.center).setY(1.4);
      gi.intensity = 0; // the probe does not light its own photograph
      giCam.update(renderer, scene);
      const p = await LightProbeGenerator.fromCubeRenderTarget(renderer, giRT);
      if (o.gone) return;
      gi.sh.copy(p.sh);
      gi.intensity = 0.8;
      o.invalidate();
    }, 400);
  }
  /** Lights the scene with the map's HDRI by day once it is loaded; with the generic room otherwise, dimmed at night. */
  function envApply() {
    if (!REAL.env) return;
    const night = o.AMB.now?.time === "night",
      h = !night && hdri(MAPS[WK.map]?.hdri);
    scene.environment = h ? h.tex : REAL.env;
    scene.environmentIntensity = 0.42 * (night ? 0.35 : 1) * (h ? h.scale : 1);
    giUpdate();
  }
  /** Physical materials, no outlines, shadows from one sun, a room environment. Runs after each build in people mode. */
  function peopleReal() {
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    if (!REAL.env) {
      const pm = new THREE.PMREMGenerator(renderer);
      REAL.env = pm.fromScene(new RoomEnvironment(), 0.04).texture;
      pm.dispose(); // its blur buffer stayed allocated
    }
    envApply();
    renderer.toneMappingExposure = 1.12;
    hemi.intensity = 0.95;
    o.world.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(o.world),
      c = box.getCenter(new THREE.Vector3()),
      r = Math.max(box.max.x - box.min.x, box.max.z - box.min.z) / 2 + 2;
    REAL.center = c; // ambience moves the sun around it
    moon.intensity = 2.8;
    moon.color.setHex(0xffd3a0);
    moon.position.copy(c).add(new THREE.Vector3(-18, 34, 22));
    moon.target.position.copy(c);
    scene.add(moon.target);
    moon.castShadow = (WK.q.level ?? 0) <= (WK.q.floor ?? 0); // the sun's shadow stays at the RAM floor (D5)
    Object.assign(moon.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 1, far: 140 });
    moon.shadow.camera.updateProjectionMatrix();
    moon.shadow.mapSize.set(2048, 2048);
    moon.shadow.bias = -0.0006;
    moon.shadow.normalBias = 0.04;
    const conv = new Map(),
      ink = [],
      b = new THREE.Box3();
    REAL.ceils = [];
    o.world.traverse((ob) => {
      if (!ob.isMesh || ob.isSkinnedMesh) return;
      if (ob.material === INK) return void ink.push(ob); // the outline is a cartoon device
      const m = ob.material;
      // a glass wall: a faint flat tint read as frosted glass; real glass is clear face on and mirrors at a grazing angle
      if (m?.isMeshBasicMaterial && m.transparent && !m.map && m.opacity <= 0.4 && b.setFromObject(ob).max.y - b.min.y > 1.5) {
        if (!conv.has(m)) conv.set(m, glassMat(m.side));
        ob.material = conv.get(m);
        return;
      }
      if (m?.isMeshToonMaterial) {
        let n = conv.get(m);
        if (!n) {
          const l = 0.3 * m.color.r + 0.59 * m.color.g + 0.11 * m.color.b,
            metal = l < 0.06; // the near-black parts are steel
          n = new THREE.MeshStandardMaterial({
            color: m.color,
            map: m.map,
            normalMap: surfDetail().nor,
            normalScale: new THREE.Vector2(0.12, 0.12),
            roughnessMap: surfDetail().rough,
            roughness: metal ? 0.5 : 0.82,
            metalness: metal ? 0.55 : 0,
            transparent: m.transparent,
            opacity: m.opacity,
            side: m.side,
            depthWrite: m.depthWrite,
          });
          conv.set(m, n);
          m.dispose(); // not its map: the new material keeps it
        }
        ob.material = n;
      }
      b.setFromObject(ob);
      ob.receiveShadow = true;
      ob.castShadow = !ob.material.transparent && b.max.y - b.min.y > 0.15 && !ob.material.isMeshBasicMaterial;
      // a ceiling: a wide plane overhead. It shades the floor in walk view, so the sun comes in only through windows
      // and glass walls (and the sunlit air shows its shafts); the overview, which looks through it, keeps the sun.
      if (!ob.castShadow && !ob.material.transparent && b.min.y > 2 && (b.max.x - b.min.x) * (b.max.z - b.min.z) > 20) REAL.ceils.push(ob);
    });
    for (const ob of REAL.ceils) ob.castShadow = WK.on;
    WK.lamps = [];
    o.world.traverse((ob) => ob.userData.lamp && WK.lamps.push(ob.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, -0.15, 0))));
    for (const ob of ink) ob.removeFromParent();
  }
  /**
   * Glass: a dark, smooth physical surface whose see-through-ness follows the angle (Schlick's Fresnel): about 6% face
   * on, nearly a mirror of the environment at a grazing angle. Shared by every glass wall of the map.
   */
  function glassMat(side) {
    return keep(`glass${side}`, () => {
      const m = new THREE.MeshStandardMaterial({ color: 0x0b0f12, roughness: 0.04, metalness: 0, transparent: true, depthWrite: false, side });
      m.onBeforeCompile = (sh) => {
        sh.fragmentShader = sh.fragmentShader.replace(
          "#include <opaque_fragment>",
          `float fres = 0.06 + 0.94 * pow(1.0 - abs(dot(normalize(vViewPosition), normal)), 5.0);
          diffuseColor.a = clamp(fres * 1.6, 0.0, 0.85);
          #include <opaque_fragment>`,
        );
      };
      m.customProgramCacheKey = () => "glass";
      return m;
    });
  }
}
