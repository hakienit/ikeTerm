import * as THREE from "three";
import { resolveAmbience } from "../ambience.js";

/**
 * Ambience (spec section 8): season, weather, time of day and festival applied to the scene.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupAmbience(o) {
  Object.defineProperties(o, {
    AMB: { get: () => AMB, configurable: true },
    AMB_NAME: { get: () => AMB_NAME, configurable: true },
    AMB_WEATHER: { get: () => AMB_WEATHER, configurable: true },
    ambFog: { get: () => ambFog, configurable: true },
    applyAmbience: { get: () => applyAmbience, configurable: true },
    leafMat: { get: () => leafMat, configurable: true },
  });
  const { REAL, WK, envApply, hemi, keep, moon, renderer, scene } = o;
  // Changing it never rebuilds the map: it sets lights, sky and fog, recolours the materials tagged `userData.amb`
  // (kept ones, so the merge pass leaves them as they are), swaps one weather group and one decoration group.
  const AMB = { pick: { season: "auto", weather: "auto", time: "auto", festival: "auto" }, now: null, lamp: 1, fx: null, deco: null };
  const AMB_NAME = {
    auto: "Tự động",
    spring: "Xuân",
    summer: "Hạ",
    autumn: "Thu",
    winter: "Đông",
    clear: "Quang",
    cloudy: "Nhiều mây",
    rain: "Mưa",
    snow: "Tuyết",
    fog: "Sương mù",
    morning: "Sáng",
    noon: "Trưa",
    afternoon: "Chiều",
    night: "Tối",
    none: "Không",
    tet: "Tết",
    midautumn: "Trung thu",
    halloween: "Halloween",
    christmas: "Giáng sinh",
  };
  // sun: colour, strength and where it stands from the middle of the map; hemi: sky, ground, strength; win: what the windows show
  const AMB_TIME = {
    morning: { sun: [0xffe2bf, 2.4], dir: [22, 16, 12], hemi: [0xd6e6ff, 0x8a7a66, 1.0], sky: 0x9fc3e6, exp: 1.08, lamp: 0.35, win: 0xcfe0ff, patch: 0.12 },
    noon: { sun: [0xfff8ee, 3.0], dir: [-4, 40, 10], hemi: [0xeaf2ff, 0x8c8070, 1.1], sky: 0x8dbbe8, exp: 1.05, lamp: 0.25, win: 0xeef4ff, patch: 0.08 },
    afternoon: { sun: [0xffd3a0, 2.8], dir: [-18, 34, 22], hemi: [0xffe6cc, 0x6a5040, 0.95], sky: 0xa9c3da, exp: 1.12, lamp: 0.7, win: 0xffffff, patch: 0.2 },
    night: { sun: [0x8ea6ff, 0.5], dir: [-12, 30, -16], hemi: [0x2b3552, 0x15110e, 0.5], sky: 0x0c1222, exp: 1.2, lamp: 1.2, win: 0x2a3454, patch: 0 },
  };
  // grey: how far the sky and the windows go to overcast grey; fog: the map's fog distances times this
  const AMB_WEATHER = {
    clear: { sun: 1, hemi: 1, grey: 0, fog: 1 },
    cloudy: { sun: 0.4, hemi: 1.25, grey: 0.55, fog: 1 },
    rain: { sun: 0.25, hemi: 1.1, grey: 0.75, fog: 0.75, fx: "rain" },
    snow: { sun: 0.35, hemi: 1.3, grey: 0.5, fog: 0.8, fx: "snow" },
    fog: { sun: 0.3, hemi: 1.2, grey: 0.7, fog: 0.3 },
  };
  const AMB_LEAVES = { spring: [0x7fb24f, 0xf0a8c4], summer: [0x3f6534, 0x2f5230], autumn: [0xc8662a, 0xd9a03a], winter: null }; // winter: bare
  const AMB_GRASS = { spring: 0xffffff, summer: 0xe9f2dc, autumn: 0xe0c98f, winter: 0xc9c2a6 };
  const AMB_GREY = new THREE.Color(0x8e959c),
    ambV = new THREE.Vector3();
  /** Kept, tagged materials of the things ambience recolours: the two leaf colours of every yard tree. */
  const leafMat = (i) =>
    keep("leaf" + i, () => Object.assign(new THREE.MeshStandardMaterial({ color: AMB_LEAVES.summer[i], roughness: 0.85 }), { userData: { amb: "leaf", i } }));

  /** Draws the current ambience on the current world. Runs after each build and on every change. */
  function applyAmbience() {
    if (!o.world) return;
    const A = (AMB.now = resolveAmbience(AMB.pick)),
      Tm = AMB_TIME[A.time],
      Wt = AMB_WEATHER[A.weather],
      night = A.time === "night",
      grey = AMB_GREY.clone().multiplyScalar(night ? 0.22 : 1);
    o.PART.rain.value = A.weather === "rain" ? 1 : 0; // rain runs down the windows
    // the map's own fog distances, read once per build
    if (o.world.userData.fog === undefined) o.world.userData.fog = scene.fog ? [scene.fog.near, scene.fog.far] : [60, 110];
    const sky = new THREE.Color(Tm.sky).lerp(grey, Wt.grey);
    scene.background = sky;
    scene.fog = new THREE.Fog(sky);
    ambFog();
    const c = REAL.center ?? new THREE.Vector3();
    moon.color.setHex(Tm.sun[0]);
    moon.intensity = Tm.sun[1] * Wt.sun;
    moon.position.copy(c).add(ambV.set(...Tm.dir));
    moon.target.position.copy(c);
    hemi.color.setHex(Tm.hemi[0]).lerp(grey, Wt.grey * 0.5);
    hemi.groundColor.setHex(Tm.hemi[1]);
    hemi.intensity = Tm.hemi[2] * Wt.hemi;
    renderer.toneMappingExposure = Tm.exp;
    envApply(); // the rooms of the HDRIs are photographed by day: a night falls back to the generic room
    o.cityNight?.(night); // the city's windows, lamps and river lights (city.js)
    AMB.lamp = Tm.lamp * (Wt.grey > 0.5 && !night ? 1.6 : 1); // a dark day turns the lamps up
    for (const l of o.lights) l.intensity = (l.userData.base ??= l.intensity) * AMB.lamp;
    if (REAL.shade) REAL.shade.emissiveIntensity = 0.55 * Math.min(1.2, AMB.lamp + 0.2);
    // tagged materials: windows, the sun on the floor, leaves, grass
    const seen = new Set();
    o.world.traverse((ob) => {
      const m = ob.material;
      if (!m || Array.isArray(m) || seen.has(m)) return;
      const tag = m.userData.amb ?? ob.userData.amb;
      if (!tag) return;
      seen.add(m);
      if (tag === "window") {
        m.color.setHex(Tm.win).lerp(grey, Wt.grey * 0.6);
        o.rainPatch(m);
      } else if (tag === "sunpatch") m.visible = (m.opacity = Tm.patch * Wt.sun) > 0.01;
      else if (tag === "leaf") {
        const p = AMB_LEAVES[A.season];
        m.visible = !!p;
        if (p) m.color.setHex(p[m.userData.i]).lerp(new THREE.Color(0xffffff), A.weather === "snow" ? 0.45 : 0);
      } else if (tag === "grass") {
        const snow = A.weather === "snow",
          map0 = (ob.userData.map0 ??= m.map);
        if ((m.map === null) !== snow) {
          m.map = snow ? null : map0;
          m.needsUpdate = true;
        }
        m.color.setHex(snow ? 0xeef2f6 : AMB_GRASS[A.season]);
        if (A.weather === "rain") m.color.multiplyScalar(0.72); // wet ground is darker and shines
        m.roughness = A.weather === "rain" ? 0.35 : 0.82;
      }
    });
    o.ambWeather(Wt.fx);
    o.ambDeco(A.festival);
    o.invalidate();
  }

  /** Fog distances for the view in use: a foggy day is thick at eye level, a haze from the overview's 60 units away. */
  function ambFog() {
    if (!AMB.now || !scene.fog || o.world?.userData.fog === undefined) return;
    const [near, far] = o.world.userData.fog,
      k = AMB_WEATHER[AMB.now.weather].fog;
    // a closed hall (no outdoor area) keeps clear air inside: there a foggy day shows only in the windows
    if (AMB.now.weather === "fog") [scene.fog.near, scene.fog.far] = o.world.userData.outdoor?.length ? (WK.on ? [1, 22] : [30, 110]) : [near, far];
    else [scene.fog.near, scene.fog.far] = [near * k, k < 1 ? far * (k + 0.25) : far];
  }
  // Rain or snow, over the map's outdoor areas only (the yard of the row of rooms; the loft has none), in one draw call.
}
