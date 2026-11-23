import * as THREE from "three";

/**
 * Particles of walk view (master plan A3): dust in the sun, steam over mugs, rain on glass, swaying leaves.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupParticles(o) {
  Object.defineProperties(o, {
    PART: { get: () => PART, configurable: true },
    ambWeather: { get: () => ambWeather, configurable: true },
    dust: { get: () => dust, configurable: true },
    rainPatch: { get: () => rainPatch, configurable: true },
    steam: { get: () => steam, configurable: true },
    stepParts: { get: () => stepParts, configurable: true },
    stepWeather: { get: () => stepWeather, configurable: true },
  });
  const { AMB, PPL, WK, moon, scene } = o;
  // Dust motes float round the player and show only where the sun reaches them (each one tests the sun's shadow map);
  // steam rises from the mugs nearby; rain runs down the windows' glass on a rainy day. All in walk view only, drawn
  // only while walk view is drawing anyway.
  const PART = { time: { value: 0 }, rain: { value: 0 } };
  const dust = (() => {
    const N = 360,
      geo = new THREE.BufferGeometry(),
      pos = new Float32Array(N * 3),
      seed = new Float32Array(N);
    for (let i = 0; i < N; i++) seed[i] = Math.random();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute("seed", new THREE.BufferAttribute(seed, 1));
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { tShadow: { value: null }, shadowM: { value: new THREE.Matrix4() }, color: { value: new THREE.Color() }, time: PART.time },
      vertexShader: /* glsl */ `
        #include <packing>
        uniform sampler2D tShadow;
        uniform mat4 shadowM;
        uniform float time;
        attribute float seed;
        varying float vLit;
        void main() {
          vec4 sp = shadowM * modelMatrix * vec4(position, 1.0);
          vec3 s = sp.xyz / sp.w;
          bool inside = all(greaterThan(s, vec3(0.0))) && all(lessThan(s, vec3(1.0)));
          vLit = inside && s.z <= unpackRGBAToDepth(texture2D(tShadow, s.xy)) + 0.002 ? 0.5 + 0.5 * sin(time * 1.7 + seed * 40.0) : 0.0;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = (1.5 + seed * 2.0) * 60.0 / -mv.z;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 color;
        varying float vLit;
        void main() {
          float r = length(gl_PointCoord - 0.5);
          if (vLit <= 0.0 || r > 0.5) discard;
          gl_FragColor = vec4(color * vLit * (1.0 - r * 2.0) * 0.5, 1.0);
        }`,
    });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    return { N, pos, seed, pts, mat };
  })();
  const steam = (() => {
    const N = 6 * 14,
      geo = new THREE.BufferGeometry(),
      pos = new Float32Array(N * 3),
      age = new Float32Array(N);
    for (let i = 0; i < N; i++) age[i] = (i % 14) / 14;
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute("age", new THREE.BufferAttribute(age, 1).setUsage(THREE.DynamicDrawUsage));
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        attribute float age;
        varying float vA;
        void main() {
          vA = age;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = (4.0 + age * 14.0) * 40.0 / -mv.z;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying float vA;
        void main() {
          float r = length(gl_PointCoord - 0.5);
          if (r > 0.5) discard;
          gl_FragColor = vec4(vec3(0.95), (1.0 - r * 2.0) * (1.0 - vA) * vA * 0.5);
        }`,
    });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    return { N, pos, age, pts, mugs: [], key: "" };
  })();
  const pv = new THREE.Vector3();
  function stepParts(dt) {
    PART.time.value += dt;
    // dust: a box round the player, wrapped as the player walks, drifting slowly; daytime and sun only
    // indoors only: out on the street everything is in the sun, and the motes filled the view like snow
    const day = AMB.now && AMB.now.time !== "night" && moon.castShadow && moon.shadow.map && WK.q.level === 0 && WK.zone !== "Khu phố";
    if (day && !dust.pts.parent) scene.add(dust.pts);
    else if (!day && dust.pts.parent) dust.pts.removeFromParent();
    if (day) {
      const { N, pos, seed } = dust,
        R = 6,
        t = PART.time.value;
      for (let i = 0; i < N; i++) {
        const k = seed[i] * 1000;
        let x = (k * 7.13) % (2 * R),
          z = (k * 3.71) % (2 * R);
        x = ((x + t * 0.05 * Math.sin(k) - WK.pos.x + 1000 * R) % (2 * R)) - R + WK.pos.x;
        z = ((z + t * 0.04 * Math.cos(k) - WK.pos.z + 1000 * R) % (2 * R)) - R + WK.pos.z;
        pos.set([x, WK.y + 0.3 + ((k * 1.37 + t * 0.03) % 2.6), z], i * 3);
      }
      dust.pts.geometry.attributes.position.needsUpdate = true;
      dust.mat.uniforms.tShadow.value = moon.shadow.map.texture;
      dust.mat.uniforms.shadowM.value.copy(moon.shadow.matrix);
      dust.mat.uniforms.color.value.copy(moon.color).multiplyScalar(Math.min(1.5, moon.intensity / 2));
    }
    // steam: the six mugs nearest the player
    const key = o.world?.uuid + PPL.list.length;
    if (steam.key !== key) {
      steam.key = key;
      steam.all = [];
      o.world?.traverse((ob) => {
        if (ob.userData.steam) steam.all.push(ob);
        if (ob.userData.sway) ob.traverse((c) => c.isMesh && [c.material].flat().forEach((m) => m && !o.reduced && swayPatch(m)));
      });
    }
    steam.mugs = (steam.all ?? [])
      .map((ob) => [ob.getWorldPosition(new THREE.Vector3()), ob])
      .filter(([p]) => p.distanceToSquared(WK.pos) < 100)
      .sort((a, b) => a[0].distanceToSquared(WK.pos) - b[0].distanceToSquared(WK.pos))
      .slice(0, 6);
    if (steam.mugs.length && !steam.pts.parent) scene.add(steam.pts);
    else if (!steam.mugs.length && steam.pts.parent) steam.pts.removeFromParent();
    const { N, pos, age } = steam;
    for (let i = 0; i < N; i++) {
      const m = steam.mugs[(i / 14) | 0];
      age[i] = (age[i] + dt * 0.35) % 1;
      if (!m) pos.set([0, -99, 0], i * 3);
      else {
        const a = age[i],
          w = Math.sin(PART.time.value * 2 + i) * 0.015 * a;
        pv.copy(m[0]);
        pos.set([pv.x + w, pv.y + 0.06 + a * 0.28, pv.z + Math.cos(i * 1.3) * 0.01 * a], i * 3);
      }
    }
    steam.pts.geometry.attributes.position.needsUpdate = true;
    steam.pts.geometry.attributes.age.needsUpdate = true;
  }
  /** Leaves sway (master plan A6): a vertex offset that grows with the height in the model, patched once per material. */
  function swayPatch(m) {
    if (m.userData.sway) return;
    m.userData.sway = true;
    const before = m.onBeforeCompile,
      key = m.customProgramCacheKey;
    m.onBeforeCompile = (sh, r) => {
      before?.call(m, sh, r);
      sh.uniforms.uSwayT = PART.time;
      sh.vertexShader =
        "uniform float uSwayT;\n" +
        sh.vertexShader.replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
          float sw = max(0.0, position.y);
          transformed.x += sin(uSwayT * 1.3 + position.y * 3.0 + position.z * 2.0) * 0.012 * sw;
          transformed.z += cos(uSwayT * 1.1 + position.x * 2.5) * 0.010 * sw;`,
        );
    };
    m.customProgramCacheKey = () => (key ? key.call(m) : "") + "|sway";
    m.needsUpdate = true;
  }
  /** Rain running down a window's glass, patched once into each window material; PART.rain turns it on. */
  function rainPatch(m) {
    if (m.userData.rainy) return;
    m.userData.rainy = true;
    const before = m.onBeforeCompile;
    m.onBeforeCompile = (sh, r) => {
      before?.call(m, sh, r);
      sh.uniforms.uRain = PART.rain;
      sh.uniforms.uTime = PART.time;
      sh.vertexShader = "varying vec2 vRainUv;\n" + sh.vertexShader.replace("#include <uv_vertex>", "#include <uv_vertex>\nvRainUv = uv;");
      sh.fragmentShader =
        "uniform float uRain, uTime;\nvarying vec2 vRainUv;\n" +
        sh.fragmentShader.replace(
          "#include <dithering_fragment>",
          `#include <dithering_fragment>
          if (uRain > 0.0) {
            vec2 g = vec2(vRainUv.x * 60.0, vRainUv.y * 6.0 + uTime * (0.6 + fract(floor(vRainUv.x * 60.0) * 0.37) * 0.8));
            float col = fract(sin(floor(g.x) * 12.9898) * 43758.5453);
            float streak = smoothstep(0.45, 0.5, fract(g.x)) * smoothstep(0.55, 0.5, fract(g.x)) * smoothstep(0.0, 0.7, fract(g.y)) * step(0.55, col);
            gl_FragColor.rgb = mix(gl_FragColor.rgb * (1.0 - 0.18 * uRain), vec3(0.85, 0.9, 1.0), streak * 0.5 * uRain);
          }`,
        );
    };
    m.customProgramCacheKey = () => "rainglass";
    m.needsUpdate = true;
  }
  function ambWeather(kind) {
    if (AMB.fx && (AMB.fx.parent !== o.world || AMB.fx.userData.kind !== kind)) {
      AMB.fx.removeFromParent();
      AMB.fx.geometry.dispose();
      AMB.fx.material.dispose();
      AMB.fx = null;
    }
    const areas = o.world.userData.outdoor ?? [];
    if (!kind || AMB.fx || !areas.length) return;
    // both are short line segments: a point's size is in pixels under the overview's orthographic camera
    const rain = kind === "rain",
      N = rain ? 1400 : 1100,
      H = 7,
      seed = new Float32Array(N * 4);
    let s = 97;
    const r = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
    for (let i = 0; i < N; i++) {
      const a = areas[(r() * areas.length) | 0];
      seed.set([a.x0 + r() * (a.x1 - a.x0), r() * H, a.z0 + r() * (a.z1 - a.z0), r() * 6.28], i * 4);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(N * 6), 3).setUsage(THREE.DynamicDrawUsage));
    const fx = new THREE.LineSegments(
      geo,
      new THREE.LineBasicMaterial({ color: rain ? 0xb6c4d4 : 0xffffff, transparent: true, opacity: rain ? 0.5 : 0.95, depthWrite: false }),
    );
    fx.frustumCulled = false;
    fx.userData = { kind, seed, H, t: 0 };
    o.world.add(fx);
    AMB.fx = fx;
    stepWeather(0);
  }
  /** Moves the rain or snow on. Called by the render loop while it falls. */
  function stepWeather(dt) {
    const fx = AMB.fx,
      { kind, seed, H } = fx.userData,
      p = fx.geometry.attributes.position.array,
      rain = kind === "rain",
      t = (fx.userData.t += dt),
      len = rain ? 0.38 : 0.05;
    for (let i = 0, n = seed.length / 4; i < n; i++) {
      const k = seed[i * 4 + 3],
        y = (((seed[i * 4 + 1] - t * (rain ? 13 : 0.9 + (k % 1) * 0.5)) % H) + H) % H,
        x = seed[i * 4] + (rain ? 0 : Math.sin(t * 0.8 + k) * 0.25),
        z = seed[i * 4 + 2] + (rain ? 0 : Math.cos(t * 0.6 + k) * 0.2),
        j = i * 6;
      p[j] = x;
      p[j + 1] = y;
      p[j + 2] = z;
      p[j + 3] = x + (rain ? 0.03 : 0.02);
      p[j + 4] = y + len;
      p[j + 5] = z + 0.02;
    }
    fx.geometry.attributes.position.needsUpdate = true;
  }
}
