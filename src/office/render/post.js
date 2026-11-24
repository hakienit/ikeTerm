import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import * as THREE from "three";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { GTAOPass } from "three/addons/postprocessing/GTAOPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { SMAAPass } from "three/addons/postprocessing/SMAAPass.js";

/**
 * Post-processing at quality level 0: occlusion, reflections, light shafts, lens, bloom, anti-aliasing, the finish.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupPost(o) {
  Object.defineProperties(o, {
    ao: { get: () => ao, configurable: true },
    bloom: { get: () => bloom, configurable: true },
    draw: { get: () => draw, configurable: true },
    finish: { get: () => finish, configurable: true },
    lamp: { get: () => lamp, configurable: true },
    lens: { get: () => lens, configurable: true },
    post: { get: () => post, configurable: true },
    ssr: { get: () => ssr, configurable: true },
    volume: { get: () => volume, configurable: true },
  });
  const { camera, renderer, scene } = o;
  // Post-processing at quality level 0: ambient occlusion darkens corners, the floor under furniture and where people
  // touch the ground; a faint bloom lets lamps and screens glow. The output pass applies the renderer's tone mapping.
  // Lower levels draw the plain scene. ponytail: one sample count for all.
  const post = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType }));
  const postScene = new RenderPass(scene, camera);
  const ao = new GTAOPass(scene, camera, 1, 1);
  ao.updateGtaoMaterial({ radius: 1, distanceExponent: 1.5, thickness: 1.5, scale: 2, samples: 12 });
  ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });
  // GPU memory (master plan A7c): the occlusion and its denoise run at half resolution with no depth buffer (they are
  // full-screen passes; shadow in corners is soft anyway), and the normals fit 8 bits. Depth stays full size: the
  // reflections and the lens read it.
  ao.normalRenderTarget.texture.type = THREE.UnsignedByteType;
  for (const rt of [ao.gtaoRenderTarget, ao.pdRenderTarget]) rt.depthBuffer = false;
  const aoSize = ao.setSize.bind(ao);
  ao.setSize = (w, h) => {
    aoSize(w, h);
    const hw = Math.max(1, w >> 1),
      hh = Math.max(1, h >> 1);
    ao.gtaoRenderTarget.setSize(hw, hh);
    ao.pdRenderTarget.setSize(hw, hh);
    ao.gtaoMaterial.uniforms.resolution.value.set(hw, hh);
    ao.pdMaterial.uniforms.resolution.value.set(hw, hh);
  };
  // glass and other see-through surfaces cast no occlusion on what is behind them
  const aoHide = ao.overrideVisibility.bind(ao);
  ao.overrideVisibility = () => {
    aoHide();
    // (nor do thin plates set close together, userData.noAO: at half resolution they come out black)
    scene.traverse((ob) => ob.isMesh && (ob.material?.transparent || ob.userData.noAO) && (ob.visible = false));
  };
  // The lens of the walk view, on the linear picture before the bloom, from the depth the AO pass already drew:
  // camera motion blur (each pixel's world point projected with last frame's camera gives its streak) and depth of
  // field (sharp at the player, a disc blur growing with the distance from it). ponytail: camera motion only, people
  // walking past are not streaked; a per-object velocity buffer would add that.
  const lens = new ShaderPass({
    uniforms: {
      tDiffuse: { value: null },
      tDepth: { value: null },
      near: { value: 0.1 },
      far: { value: 100 },
      focus: { value: 4 },
      aperture: { value: 0 },
      shutter: { value: 0 },
      px: { value: new THREE.Vector2(1, 1) },
      invVP: { value: new THREE.Matrix4() },
      prevVP: { value: new THREE.Matrix4() },
    },
    vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: /* glsl */ `
      uniform sampler2D tDiffuse, tDepth;
      uniform float near, far, focus, aperture, shutter;
      uniform vec2 px;
      uniform mat4 invVP, prevVP;
      varying vec2 vUv;
      float viewZ(float d) { return 2.0 * near * far / (far + near - (d * 2.0 - 1.0) * (far - near)); }
      float coc(vec2 uv) {
        float d = texture2D(tDepth, uv).x;
        if (d >= 1.0) return 1.0;
        float z = viewZ(d);
        return clamp(abs(z - focus) / z * aperture, 0.0, 1.0);
      }
      void main() {
        vec2 uv = vUv;
        float d = texture2D(tDepth, uv).x;
        vec3 c = texture2D(tDiffuse, uv).rgb;
        // motion blur: where this pixel's world point was on screen last frame
        if (shutter > 0.0 && d < 1.0) {
          vec4 w = invVP * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
          vec4 prev = prevVP * vec4(w.xyz / w.w, 1.0);
          vec2 v = (uv - (prev.xy / prev.w * 0.5 + 0.5)) * shutter;
          float l = length(v);
          if (l > 0.035) v *= 0.035 / l;
          if (l * 600.0 > 1.0) {
            vec3 sum = c;
            for (int i = 1; i < 8; i++) sum += texture2D(tDiffuse, uv - v * (float(i) / 7.0 - 0.5)).rgb;
            c = sum / 8.0;
          }
        }
        // depth of field: a golden-angle disc, each sample weighted by its own blur so a sharp near edge does not smear
        float r = coc(uv);
        if (aperture > 0.0 && r > 0.04) {
          vec3 sum = c;
          float wsum = 1.0;
          for (int i = 1; i < 20; i++) {
            float a = float(i) * 2.39996, rr = sqrt(float(i) / 20.0) * r * 14.0;
            vec2 o = uv + vec2(cos(a), sin(a)) * rr * px;
            float w = smoothstep(0.0, 0.25, coc(o));
            sum += texture2D(tDiffuse, o).rgb * w;
            wsum += w;
          }
          c = sum / wsum;
        }
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  lens.uniforms.tDepth.value = ao.depthTexture; // after: ShaderPass clones its uniforms
  const lensVP = new THREE.Matrix4(),
    lensPrev = new THREE.Matrix4(),
    lensHead = new THREE.Vector3();
  let lensCam = null;
  // See-through obstruction, walk view only: whatever stands between the camera and the player's head is drawn with
  // three pixels of four left out (a dither), so walls, glass frames and plants never hide the player. One shared
  // uniform, patched into every lit material of the world once per build.
  const WALK_FADE = { value: new THREE.Vector4() },
    fadeSeen = new WeakSet();
  let fadeKey = "";
  function fadePatch(m) {
    if (fadeSeen.has(m) || !(m.isMeshStandardMaterial || m.isMeshLambertMaterial)) return;
    fadeSeen.add(m);
    const before = m.onBeforeCompile,
      key = m.customProgramCacheKey;
    m.onBeforeCompile = (sh, r) => {
      before?.call(m, sh, r);
      sh.uniforms.uWalkFade = WALK_FADE;
      sh.fragmentShader =
        "uniform vec4 uWalkFade;\n" +
        sh.fragmentShader.replace(
          "#include <clipping_planes_fragment>",
          `#include <clipping_planes_fragment>
          if (uWalkFade.w > 0.0) {
            vec3 f = -vViewPosition, h = uWalkFade.xyz;
            float L = length(h), t = dot(f, h / L);
            if (t > 0.25 && t < L - 0.6 && length(f - h / L * t) < 0.75 && mod(floor(gl_FragCoord.x) + 2.0 * floor(gl_FragCoord.y), 4.0) > 0.5) discard;
          }`,
        );
    };
    m.customProgramCacheKey = () => (key ? key.call(m) : "") + "|fade";
    m.needsUpdate = true;
  }
  function fadeApply(cam) {
    WALK_FADE.value.w = 0;
    if (!cam.isPerspectiveCamera || !o.world || o.WK.y > 1.2 || o.WK.fly) return;
    const k = o.world.uuid + (o.WK.batch?.done ? "b" : "") + o.PPL.list.length;
    if (k !== fadeKey) {
      fadeKey = k;
      scene.traverse((ob) => ob.isMesh && [ob.material].flat().forEach((m) => m && fadePatch(m))); // people too: one may stand in the way
    }
    o.v3y.set(o.WK.pos.x, o.WK.y + 1.6, o.WK.pos.z).applyMatrix4(cam.matrixWorldInverse);
    WALK_FADE.value.set(o.v3y.x, o.v3y.y, o.v3y.z, 1);
  }
  /** The lens's numbers for this frame: on in walk view only, with last frame's camera for the motion blur. */
  function lensApply(cam) {
    const u = lens.uniforms;
    lens.enabled = lens.allowed !== false && ao.enabled && cam.isPerspectiveCamera; // allowed: the previews switch it off
    if (!lens.enabled) return void (lensCam = null);
    cam.updateMatrixWorld();
    lensVP.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    if (lensCam !== cam) lensPrev.copy(lensVP); // the first frame of a walk has nothing to streak from
    lensCam = cam;
    u.prevVP.value.copy(lensPrev);
    u.invVP.value.copy(lensVP).invert();
    lensPrev.copy(lensVP);
    u.near.value = cam.near;
    u.far.value = cam.far;
    u.focus.value = cam.position.distanceTo(lensHead.copy(o.WK.pos).setY(o.WK.pos.y + 1.2));
    u.aperture.value = o.WK.outside ? 0.04 : 0.35; // out in the city the far streets stay sharp
    // the city by night: its lamps, windows and signs bloom
    const nightOut = o.WK.outside && o.AMB.now?.time === "night";
    bloom.strength = nightOut ? 0.42 : 0.16;
    bloom.threshold = nightOut ? 0.9 : 0.95;
    u.shutter.value = 0.5;
    const c = renderer.domElement;
    u.px.value.set(1 / c.width, 1 / c.height).multiplyScalar(renderer.getPixelRatio());
  }
  // Screen-space reflections on floors, walk view only: from the depth and normals the AO pass already drew (no extra
  // scene render), each floor pixel marches its mirrored view ray through the depth buffer and, where it meets a
  // surface, adds that pixel's colour weighted by Fresnel, so a polished floor shows people, desks and windows. Only
  // what is on screen can reflect. ponytail: 24 steps, one strength for every floor; per-material gloss if carpets
  // look too shiny.
  const ssr = new ShaderPass({
    uniforms: {
      tDiffuse: { value: null },
      tDepth: { value: null },
      tNormal: { value: null },
      proj: { value: new THREE.Matrix4() },
      invProj: { value: new THREE.Matrix4() },
      viewToWorld: { value: new THREE.Matrix3() },
      strength: { value: 0 },
    },
    vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: /* glsl */ `
      uniform sampler2D tDiffuse, tDepth, tNormal;
      uniform mat4 proj, invProj;
      uniform mat3 viewToWorld;
      uniform float strength;
      varying vec2 vUv;
      vec3 viewPos(vec2 uv) {
        vec4 p = invProj * vec4(uv * 2.0 - 1.0, texture2D(tDepth, uv).x * 2.0 - 1.0, 1.0);
        return p.xyz / p.w;
      }
      void main() {
        vec4 src = texture2D(tDiffuse, vUv);
        gl_FragColor = src;
        float d = texture2D(tDepth, vUv).x;
        if (strength <= 0.0 || d >= 1.0) return;
        vec3 n = normalize(texture2D(tNormal, vUv).xyz * 2.0 - 1.0);
        if ((viewToWorld * n).y < 0.9) return; // floors only
        vec3 P = viewPos(vUv), V = normalize(P), R = reflect(V, n);
        float t = 0.15;
        for (int i = 0; i < 24; i++) {
          vec3 Q = P + R * t;
          vec4 s = proj * vec4(Q, 1.0);
          vec2 uv = s.xy / s.w * 0.5 + 0.5;
          if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0 || s.w <= 0.0) break;
          float z = viewPos(uv).z;
          if (Q.z < z && z - Q.z < 0.35 + t * 0.05) {
            vec2 e = smoothstep(0.0, 0.12, uv) * smoothstep(1.0, 0.88, uv);
            float fres = 0.04 + 0.96 * pow(1.0 - max(dot(-V, n), 0.0), 5.0);
            gl_FragColor.rgb += texture2D(tDiffuse, uv).rgb * strength * fres * e.x * e.y * (1.0 - float(i) / 24.0);
            break;
          }
          t += 0.12 + t * 0.18;
        }
      }`,
  });
  ssr.uniforms.tDepth.value = ao.depthTexture; // after: ShaderPass clones its uniforms
  ssr.uniforms.tNormal.value = ao.normalRenderTarget.texture;
  function ssrApply(cam) {
    const u = ssr.uniforms;
    // not out in the city: the floor reflections are the office's, and the city's size makes the pass dear
    ssr.enabled = ssr.allowed !== false && ao.enabled && cam.isPerspectiveCamera && !o.WK.outside;
    if (!ssr.enabled) return;
    u.proj.value.copy(cam.projectionMatrix);
    u.invProj.value.copy(cam.projectionMatrixInverse);
    u.viewToWorld.value.setFromMatrix4(cam.matrixWorld);
    u.strength.value = 0.5; // carpets read as wet floors above this
  }
  // Volumetric sunlight, walk view only: each pixel's ray from the camera to what it shows is marched through the sun's
  // shadow map, and the lit steps scatter sunlight towards the eye (Henyey-Greenstein, forward), so the air shows the
  // shafts that walls, columns and furniture cut out of the sun. Ceilings are too thin to cast a shadow, so today the
  // air of a whole floor is lit: a sunny haze more than shafts. ponytail: 20 steps with a per-pixel jitter, full
  // resolution; march at half resolution if it costs too much on the minimum device.
  const volume = new ShaderPass({
    uniforms: {
      tDiffuse: { value: null },
      tDepth: { value: null },
      tShadow: { value: null },
      shadowM: { value: new THREE.Matrix4() },
      invVP: { value: new THREE.Matrix4() },
      sunDir: { value: new THREE.Vector3(0, 1, 0) },
      sunColor: { value: new THREE.Color() },
      density: { value: 0 },
      seed: { value: 0 },
    },
    vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: /* glsl */ `
      #include <packing>
      uniform sampler2D tDiffuse, tDepth, tShadow;
      uniform mat4 shadowM, invVP;
      uniform vec3 sunDir, sunColor;
      uniform float density, seed;
      varying vec2 vUv;
      vec3 unproject(vec2 uv, float d) {
        vec4 w = invVP * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
        return w.xyz / w.w;
      }
      void main() {
        vec4 src = texture2D(tDiffuse, vUv);
        if (density <= 0.0) { gl_FragColor = src; return; }
        vec3 a = unproject(vUv, 0.0), b = unproject(vUv, min(texture2D(tDepth, vUv).x, 0.9999));
        vec3 ray = b - a;
        float len = min(length(ray), 18.0);
        vec3 dir = normalize(ray);
        float jitter = fract(sin(dot(vUv * 913.0 + seed, vec2(12.9898, 78.233))) * 43758.5453), lit = 0.0;
        for (int i = 0; i < 20; i++) {
          vec4 sp = shadowM * vec4(a + dir * len * (float(i) + jitter) / 20.0, 1.0);
          vec3 s = sp.xyz / sp.w;
          bool inside = all(greaterThan(s, vec3(0.0))) && all(lessThan(s, vec3(1.0)));
          lit += inside && s.z <= unpackRGBAToDepth(texture2D(tShadow, s.xy)) + 0.002 ? 1.0 : 0.0;
        }
        float g = 0.55, mu = dot(dir, sunDir), phase = (1.0 - g * g) / (4.0 * 3.14159 * pow(1.0 + g * g - 2.0 * g * mu, 1.5));
        gl_FragColor = vec4(src.rgb + sunColor * (lit / 20.0) * len * density * phase, src.a);
      }`,
  });
  volume.uniforms.tDepth.value = ao.depthTexture; // after: ShaderPass clones its uniforms
  /** The volume's numbers for this frame: the sun's shadow map and direction, thinner on a grey day, none at night. */
  function volumeApply(cam) {
    const u = volume.uniforms,
      on = volume.allowed !== false && ao.enabled && cam.isPerspectiveCamera && o.moon.castShadow && o.moon.shadow.map && o.AMB.now;
    // in the city (master plan H5) the sun's shadow map covers only the office: past it the rays add up over hundreds
    // of metres of unshadowed air and veil the streets, so the haze stays a trace there
    u.density.value = on ? 0.1 * o.AMB_WEATHER[o.AMB.now.weather].sun * (o.AMB.now.time === "night" ? 0 : 1) * (o.WK.lay?.city ? 0.12 : 1) : 0;
    volume.enabled = u.density.value > 0;
    if (!volume.enabled) return;
    u.tShadow.value = o.moon.shadow.map.texture;
    u.shadowM.value.copy(o.moon.shadow.matrix);
    u.invVP.value.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse).invert();
    u.sunDir.value.subVectors(o.moon.position, o.moon.target.position).normalize(); // towards the sun: the glow peaks looking at it
    u.sunColor.value.copy(o.moon.color).multiplyScalar(o.moon.intensity);
    u.seed.value = (u.seed.value + 3.7) % 100;
  }
  // Lamp shadows, walk view only: the hanging lamp nearest the player becomes a soft spot light with its own shadow map,
  // so people and furniture under it get the short, soft shadow an overhead light gives. ponytail: one lamp at a time
  // (it switches as the player walks), soft PCF rather than true PCSS; light more lamps if the switch shows.
  const lamp = new THREE.SpotLight(0xffe2bd, 0, 12, 1.15, 0.85, 1.2);
  lamp.castShadow = true;
  lamp.shadow.mapSize.set(1024, 1024);
  lamp.shadow.bias = -0.0008;
  lamp.shadow.normalBias = 0.03;
  lamp.shadow.radius = 6;
  lamp.visible = false;
  scene.add(lamp, lamp.target);
  const lampAt = new THREE.Vector3(),
    lampGrid = new THREE.Vector3();
  function lampApply(cam) {
    const on = lamp.allowed !== false && ao.enabled && cam.isPerspectiveCamera && o.WK.lamps?.length;
    lamp.visible = !!on;
    if (!on) return;
    let best = null,
      bd = Infinity;
    for (const l of o.WK.lamps) {
      const d = l.distanceToSquared(o.WK.pos);
      if (d < bd) ((bd = d), (best = l));
    }
    // no hanging lamp near: the ceiling's light panels, on a 4 m grid under the ceiling
    if (bd > 36) {
      const h = o.WK.lay?.ceilingAt?.(o.WK.y) ?? o.WK.lay?.ceiling;
      if (!h) return void (lamp.visible = false);
      best = lampGrid.set(Math.round(o.WK.pos.x / 4) * 4, (o.WK.y || 0) + h - 0.05, Math.round(o.WK.pos.z / 4) * 4);
    }
    if (!lampAt.equals(best)) {
      lampAt.copy(best);
      lamp.position.copy(best);
      lamp.target.position.copy(best).setY(0);
      lamp.target.updateMatrixWorld();
    }
    lamp.intensity = (o.WK.outside ? 6 : 22) * (o.AMB.lamp ?? 1); // outside it stands in for the nearest street lamp
  }
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.16, 0.45, 0.95);
  post.addPass(postScene);
  post.addPass(ao);
  post.addPass(ssr);
  post.addPass(volume);
  post.addPass(lens);
  post.addPass(bloom);
  post.addPass(new OutputPass());
  // Anti-aliasing: SMAA on the tone-mapped picture. MSAA on the post buffers cost about 250 MB more in WebKit
  // (measured 2026-11-21), so the buffers have none and the passes run at one pixel per screen point.
  const smaa = new SMAAPass(1, 1);
  // its edges and blend weights fit 8 bits (master plan A7c)
  for (const rt of [smaa.edgesRT, smaa.weightsRT]) rt.texture.type = THREE.UnsignedByteType;
  post.addPass(smaa);
  // The finish, on the tone-mapped picture: a lens flare from the brightest spots the bloom found (ghosts mirrored
  // through the centre, with a little colour fringe; walk view only), the map's colour grade, a vignette and
  // film grain. ponytail: a parametric grade (tint, lift, saturation, contrast), not a LUT; add LUT files per map if a
  // look needs curves the four numbers cannot give.
  const finish = new ShaderPass({
    uniforms: {
      tDiffuse: { value: null },
      tFlare: { value: null },
      flare: { value: 0 },
      tint: { value: new THREE.Vector3(1, 1, 1) },
      lift: { value: new THREE.Vector3(0, 0, 0) },
      sat: { value: 1 },
      contrast: { value: 1 },
      vignette: { value: 0 },
      grain: { value: 0 },
      seed: { value: 0 },
      aspect: { value: new THREE.Vector2(1, 1) },
    },
    vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: /* glsl */ `
      uniform sampler2D tDiffuse, tFlare;
      uniform float flare, sat, contrast, vignette, grain, seed;
      uniform vec3 tint, lift;
      uniform vec2 aspect;
      varying vec2 vUv;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      vec3 fringe(vec2 uv, vec2 dir) {
        // only what is far brighter than the room flares: a white wall or floor gives none
        return max(vec3(texture2D(tFlare, uv + dir).r, texture2D(tFlare, uv).g, texture2D(tFlare, uv - dir).b) - 2.0, 0.0);
      }
      vec3 lensFlare(vec2 uv) {
        vec2 t = vec2(1.0) - uv, step = (vec2(0.5) - t) * 0.38, dir = normalize(vec2(0.5) - t + 1e-5) * 0.003;
        vec3 c = vec3(0.0);
        for (int i = 0; i < 5; i++) {
          vec2 o = fract(t + step * float(i));
          c += fringe(o, dir) * pow(1.0 - length(vec2(0.5) - o) / 0.7071, 2.0);
        }
        return c;
      }
      void main() {
        vec4 src = texture2D(tDiffuse, vUv);
        vec3 c = src.rgb;
        if (flare > 0.0) c += lensFlare(vUv) * flare * vec3(1.0, 0.9, 0.8);
        c = c * tint + lift;
        c = mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, sat);
        c = (c - 0.5) * contrast + 0.5;
        c *= 1.0 - vignette * smoothstep(0.3, 0.95, length((vUv - 0.5) * aspect));
        c += (hash(vUv * 1931.0 + seed) - 0.5) * grain;
        gl_FragColor = vec4(clamp(c, 0.0, 1.0), src.a);
      }`,
  });
  finish.uniforms.tFlare.value = bloom.renderTargetsVertical[1].texture; // after: ShaderPass clones its uniforms
  post.addPass(finish);
  /** The finish's numbers for this map, this time of day and this view. */
  function finishApply(cam) {
    const g = { tint: [1, 1, 1], lift: [0, 0, 0], sat: 1, contrast: 1, ...o.MAPS[o.WK.map]?.grade },
      night = o.AMB.now?.time === "night",
      walk = cam.isPerspectiveCamera,
      u = finish.uniforms;
    u.tint.value.fromArray(g.tint);
    u.lift.value.fromArray(g.lift);
    u.sat.value = g.sat * (night ? 0.9 : 1);
    u.contrast.value = g.contrast;
    u.vignette.value = walk ? 0.28 : 0.14;
    u.grain.value = walk ? 0.03 : 0.018;
    u.flare.value = walk ? 0.5 : 0;
    u.seed.value = (u.seed.value + 7.31) % 1000;
    const c = renderer.domElement;
    u.aspect.value.set(c.width / c.height, 1);
  }
  /** Draws a frame with `cam`: through the post-processing at quality level 0, plainly below it. */
  function draw(cam) {
    fadeApply(cam);
    if (o.WK.q.level > 0) return renderer.render(scene, cam);
    if (ao.camera !== cam) {
      ao.camera = postScene.camera = cam;
      ao.gtaoMaterial.defines.PERSPECTIVE_CAMERA = cam.isPerspectiveCamera ? 1 : 0;
      ao.gtaoMaterial.needsUpdate = true;
    }
    lensApply(cam);
    lampApply(cam);
    ssrApply(cam);
    volumeApply(cam);
    finishApply(cam);
    post.render();
  }
}
