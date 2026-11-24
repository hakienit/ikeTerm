// Moves clips from two CC0 libraries onto the Rocketbox skeleton the Office people use, and writes them as
// public/office/people/clips/<name>.js in the format of 2026-11-18-office-walk-pack.mjs. Rocketbox has no jump,
// nobody sitting on the floor and nobody lying down; these fill that gap.
// Sources (both CC0):
//   Quaternius, Universal Animation Library: https://opengameart.org/content/universal-animation-library
//     (universal_animation_librarystandard.zip, Godot/AnimationLibrary_Godot_Standard.glb): the jump
//   Kay Lousberg, KayKit Character Animations 1.1: https://kaylousberg.itch.io/kaykit-character-animations
//     (Animations/gltf/Rig_Medium/Rig_Medium_Simulation.glb): sitting on the floor, lying down
// Run from the repo root: node docs/ui-sandbox/2026-11-24-office-clip-retarget.mjs <UAL.glb> <KayKit Simulation.glb> public/office/people
// How: both skeletons are put in the same rest pose (each target limb is turned onto the source limb's
// direction), then every frame the source bone's turn away from rest, in world space, is given to the target bone.
// The source bodies are not this body's size: for a pose on the floor the hips are set down on it, and a foot or
// hand that then ends under the floor is brought back up (`floor`).
import fs from "node:fs";
import path from "node:path";
const NM = process.cwd() + "/node_modules/three/";
globalThis.document = { createElementNS: () => ({ addEventListener() {}, removeEventListener() {}, style: {} }) };
globalThis.window = globalThis;
console.warn = () => {};
const THREE = await import(NM + "build/three.module.js");
const { FBXLoader } = await import(NM + "examples/jsm/loaders/FBXLoader.js");
const [, , glb1, glb2, out] = process.argv;
const AVATAR = "Male_Adult_02";
const FPS = 30;

/** name: [library, source clip, the source clip in which the body rests on the floor (see `floor` below)]. */
const WANT = {
  jump_loop: [0, "Jump_Loop"],
  sit_floor_down: [1, "Sit_Floor_Down", "Sit_Floor_Idle"],
  sit_floor_idle: [1, "Sit_Floor_Idle", "Sit_Floor_Idle"],
  sit_floor_up: [1, "Sit_Floor_StandUp", "Sit_Floor_Idle"],
  lie_down: [1, "Lie_Down", "Lie_Idle"],
  lie_idle: [1, "Lie_Idle", "Lie_Idle"],
  lie_up: [1, "Lie_StandUp", "Lie_Idle"],
};
const HIP_DOWN = 11; // cm from the hip joint to the floor when the body sits or lies on it
/** Limbs set back on the floor when they end below it: [upper, lower, end, how high (cm) the end joint rests]. */
const LIMBS = ["L", "R"].flatMap((s) => [
  [`Bip01_${s}_Thigh`, `Bip01_${s}_Calf`, `Bip01_${s}_Foot`, null],
  [`Bip01_${s}_UpperArm`, `Bip01_${s}_Forearm`, `Bip01_${s}_Hand`, 3],
]);
/** Target bone: [source bone, target child that gives the limb's direction, source child]. */
const side = (S, s) => ({
  [`Bip01_${S}_Clavicle`]: [`DEF-shoulder.${s}`, `Bip01_${S}_UpperArm`, `DEF-upper_arm.${s}`],
  [`Bip01_${S}_UpperArm`]: [`DEF-upper_arm.${s}`, `Bip01_${S}_Forearm`, `DEF-forearm.${s}`],
  [`Bip01_${S}_Forearm`]: [`DEF-forearm.${s}`, `Bip01_${S}_Hand`, `DEF-hand.${s}`],
  [`Bip01_${S}_Hand`]: [`DEF-hand.${s}`, `Bip01_${S}_Finger2`, `DEF-f_middle.01.${s}`],
  [`Bip01_${S}_Thigh`]: [`DEF-thigh.${s}`, `Bip01_${S}_Calf`, `DEF-shin.${s}`],
  [`Bip01_${S}_Calf`]: [`DEF-shin.${s}`, `Bip01_${S}_Foot`, `DEF-foot.${s}`],
  [`Bip01_${S}_Foot`]: [`DEF-foot.${s}`, `Bip01_${S}_Toe0`, `DEF-toe.${s}`],
  [`Bip01_${S}_Toe0`]: [`DEF-toe.${s}`],
});
const MAP = {
  Bip01: ["DEF-hips"],
  Bip01_Spine: ["DEF-spine.001", "Bip01_Spine1", "DEF-spine.002"],
  Bip01_Spine1: ["DEF-spine.002", "Bip01_Spine2", "DEF-spine.003"],
  Bip01_Spine2: ["DEF-spine.003", "Bip01_Neck", "DEF-neck"],
  Bip01_Neck: ["DEF-neck", "Bip01_Head", "DEF-head"],
  Bip01_Head: ["DEF-head"],
  ...side("L", "L"),
  ...side("R", "R"),
};

/** KayKit's rig names its bones otherwise, and has no collarbone, neck or middle spine bone (null: left at rest). */
const KK_NAME = { hips: "hips", "spine.001": "spine", "spine.002": null, "spine.003": "chest", neck: null, head: "head", shoulder: null, upper_arm: "upperarm", forearm: "lowerarm", hand: "wrist", "f_middle.01": "hand", thigh: "upperleg", shin: "lowerleg", foot: "foot", toe: "toes" };
const KK = (n) => {
  const [, base, s] = n.match(/^DEF-(.+?)(?:\.([LR]))?$/);
  return KK_NAME[base] && KK_NAME[base] + (s ? "." + s.toLowerCase() : "");
};

/** A .glb as { nodes by name (Object3D with rest pose), clips: name -> [{ node, path, times, values }] }. */
function readGlb(file) {
  const b = fs.readFileSync(file);
  const len = b.readUInt32LE(12);
  const j = JSON.parse(b.subarray(20, 20 + len).toString());
  const bin = b.subarray(20 + len + 8);
  const acc = (i) => {
    const a = j.accessors[i], v = j.bufferViews[a.bufferView];
    const n = a.count * { SCALAR: 1, VEC3: 3, VEC4: 4 }[a.type];
    const o = (v.byteOffset ?? 0) + (a.byteOffset ?? 0);
    return new Float32Array(bin.buffer.slice(bin.byteOffset + o, bin.byteOffset + o + n * 4));
  };
  const objs = j.nodes.map((n) => {
    const o = new THREE.Object3D();
    o.name = n.name;
    if (n.translation) o.position.fromArray(n.translation);
    if (n.rotation) o.quaternion.fromArray(n.rotation);
    if (n.scale) o.scale.fromArray(n.scale);
    return o;
  });
  const root = new THREE.Object3D();
  j.nodes.forEach((n, i) => (n.children ?? []).forEach((c) => objs[i].add(objs[c])));
  objs.filter((o) => !o.parent).forEach((o) => root.add(o));
  const clips = {};
  for (const a of j.animations)
    clips[a.name] = a.channels
      .filter((c) => c.target.path !== "scale")
      .map((c) => {
        const s = a.samplers[c.sampler];
        if (s.interpolation === "CUBICSPLINE") throw new Error("cubic spline in " + a.name);
        return { node: objs[c.target.node], path: c.target.path, times: acc(s.input), values: acc(s.output), step: s.interpolation === "STEP" };
      });
  const rest = objs.map((o) => [o.position.clone(), o.quaternion.clone()]);
  return { root, objs, rest, byName: Object.fromEntries(objs.map((o) => [o.name, o])), clips };
}
/** Puts the source skeleton in the pose of clip channels `ch` at time `t`. */
function pose(src, ch, t) {
  src.objs.forEach((o, i) => (o.position.copy(src.rest[i][0]), o.quaternion.copy(src.rest[i][1])));
  const qa = new THREE.Quaternion(), qb = new THREE.Quaternion();
  for (const c of ch) {
    const T = c.times, n = T.length;
    let i = 0;
    while (i < n - 2 && T[i + 1] <= t) i++;
    const k = n < 2 || c.step ? 0 : Math.min(1, Math.max(0, (t - T[i]) / (T[i + 1] - T[i] || 1)));
    const j = Math.min(i + 1, n - 1);
    if (c.path === "translation") {
      c.node.position.fromArray(c.values, i * 3).lerp(qa.set(0, 0, 0, 0) && new THREE.Vector3().fromArray(c.values, j * 3), k);
    } else c.node.quaternion.copy(qa.fromArray(c.values, i * 4)).slerp(qb.fromArray(c.values, j * 4), k);
  }
  src.root.updateMatrixWorld(true);
}
const wq = (o) => o.getWorldQuaternion(new THREE.Quaternion());
const wp = (o) => o.getWorldPosition(new THREE.Vector3());

// the target: one avatar's skeleton in its bind pose
await import("file://" + path.resolve(out, AVATAR + ".js"));
const tgt = new FBXLoader().parse(Buffer.from(window.WALK.fbx[AVATAR], "base64").buffer, "");
tgt.updateMatrixWorld(true);
const T = (n) => tgt.getObjectByName(n);
const order = [];
tgt.traverse((o) => MAP[o.name] && order.push(o)); // parents before children
const tRestLocal = new Map();
tgt.traverse((o) => tRestLocal.set(o, [o.position.clone(), o.quaternion.clone()]));
/** Which way a skeleton faces at rest, from its hips: left thigh to right thigh, crossed with up. */
const facing = (l, r) => new THREE.Vector3().subVectors(r, l).setY(0).normalize().cross(new THREE.Vector3(0, 1, 0)).negate();
const tFace = facing(wp(T("Bip01_L_Thigh")), wp(T("Bip01_R_Thigh")));
const tHip = wp(T("Bip01"));
const tGround = Math.min(wp(T("Bip01_L_Toe0")).y, wp(T("Bip01_R_Toe0")).y);
const ankle = wp(T("Bip01_L_Foot")).y - tGround;
const turn = (o, R) => (o.parent.updateWorldMatrix(true, false), o.quaternion.copy(wq(o.parent).invert().multiply(R.clone().multiply(wq(o)))), o.updateMatrixWorld(true));
/** Two-bone reach: bends the middle joint to the target's distance, then swings the limb onto the target. */
function reach(upper, lower, end, to) {
  const a = wp(upper), b = wp(lower), c = wp(end);
  const l1 = a.distanceTo(b), l2 = b.distanceTo(c), want = Math.min(l1 + l2 - 0.5, Math.max(Math.abs(l1 - l2) + 0.5, a.distanceTo(to)));
  const ang = (d) => Math.acos(Math.min(1, Math.max(-1, (l1 * l1 + l2 * l2 - d * d) / (2 * l1 * l2))));
  const axis = new THREE.Vector3().subVectors(a, b).cross(new THREE.Vector3().subVectors(c, b)).normalize();
  if (axis.lengthSq() > 0.5) turn(lower, new THREE.Quaternion().setFromAxisAngle(axis, ang(want) - ang(a.distanceTo(c))));
  turn(upper, new THREE.Quaternion().setFromUnitVectors(wp(end).sub(a).normalize(), to.clone().sub(a).normalize()));
}

const libs = [readGlb(glb1), readGlb(glb2)];
const prep = libs.map((src) => {
  src.root.updateMatrixWorld(true);
  const S = (n) => src.byName[n] ?? src.byName[KK(n)];
  const sFace = facing(wp(S("DEF-thigh.L")), wp(S("DEF-thigh.R")));
  const G = new THREE.Quaternion().setFromUnitVectors(sFace, tFace); // source world -> target world (a turn about up)
  const sHip = wp(S("DEF-hips"));
  const sGround = Math.min(wp(S("DEF-toe.L")).y, wp(S("DEF-toe.R")).y);
  const scale = (tHip.y - tGround) / (sHip.y - sGround);
  // per bone: off = (G * srcRest)^-1 * A * tgtRest, so that target world = G * srcWorld(t) * off
  const off = new Map();
  for (const o of order) {
    const [sb, tc, sc] = MAP[o.name];
    if (!S(sb)) continue; // this library has no such bone
    const sRest = G.clone().multiply(wq(S(sb)));
    const A = new THREE.Quaternion();
    if (tc && S(sc)) {
      const td = wp(T(tc)).sub(wp(o)).normalize();
      const sd = wp(S(sc)).sub(wp(S(sb))).applyQuaternion(G).normalize();
      A.setFromUnitVectors(td, sd);
    }
    off.set(o, sRest.invert().multiply(A).multiply(wq(o)));
  }
  return { src, S, G, sHip, scale, off };
});

const r = (v, p) => +v.toFixed(p);
const HEAD = "// Generated by 2026-11-24-office-clip-retarget.mjs from Quaternius' Universal Animation Library and KayKit Character Animations (both CC0), moved onto the Rocketbox skeleton.\n";
fs.mkdirSync(path.join(out, "clips"), { recursive: true });
for (const [name, [lib, clip, rests]] of Object.entries(WANT)) {
  const { src, S, G, sHip, scale, off } = prep[lib];
  const ch = src.clips[clip];
  if (!ch) throw new Error("no clip " + clip);
  const d = Math.max(...ch.map((c) => c.times[c.times.length - 1]));
  const n = Math.round(d * FPS) + 1;
  const bones = order.filter((o) => off.has(o));
  const tracks = new Map(bones.map((o) => [o, { n: o.name + ".quaternion", t: [], v: [] }]));
  const posT = { n: "Bip01.position", t: [], v: [] };
  const last = new Map(bones.map((o) => [o, {}]));
  const bip = T("Bip01");
  let floor = null;
  if (rests) {
    const rc = src.clips[rests];
    let low = Infinity;
    for (let t = 0; t <= rc[0].times.at(-1); t += 0.1) (pose(src, rc, t), (low = Math.min(low, wp(S("DEF-hips")).y)));
    floor = { low };
  }
  for (let i = 0; i < n; i++) {
    const t = (i / (n - 1)) * d;
    pose(src, ch, t);
    tgt.traverse((o) => tRestLocal.has(o) && (o.position.copy(tRestLocal.get(o)[0]), o.quaternion.copy(tRestLocal.get(o)[1])));
    const p = wp(S("DEF-hips")).sub(sHip).applyQuaternion(G).multiplyScalar(scale).add(tHip);
    bip.position.copy(bip.parent.worldToLocal(p.clone()));
    for (const o of bones) {
      o.parent.updateWorldMatrix(true, false);
      const w = G.clone().multiply(wq(S(MAP[o.name][0]))).multiply(off.get(o));
      o.quaternion.copy(wq(o.parent).invert().multiply(w));
    }
    for (const o of bones) o.updateMatrixWorld(true), (last.get(o).w = wq(o));
    if (floor) {
      // the hips come down from standing height to the floor as far as the source's do, whatever its legs' length
      const k = (wp(S("DEF-hips")).y - floor.low) / (sHip.y - floor.low);
      p.y = tGround + HIP_DOWN + k * (tHip.y - tGround - HIP_DOWN);
      bip.position.copy(bip.parent.worldToLocal(p.clone()));
      tgt.updateMatrixWorld(true);
      // then a foot or hand that ends under the floor is brought back up onto it
      for (const [u, l, e, h] of LIMBS) {
        const at = wp(T(e)), min = tGround + (h ?? ankle);
        if (at.y >= min) continue;
        reach(T(u), T(l), T(e), at.setY(min));
        turn(T(e), wq(T(e)).invert().premultiply(last.get(T(e)).w)); // the foot or hand keeps the way it faced
      }
    }
    for (const o of bones) {
      const prev = last.get(o).q;
      if (prev && prev.dot(o.quaternion) < 0) o.quaternion.set(-o.quaternion.x, -o.quaternion.y, -o.quaternion.z, -o.quaternion.w);
      last.get(o).q = o.quaternion.clone();
      const tr = tracks.get(o);
      tr.t.push(r(t, 3));
      tr.v.push(...o.quaternion.toArray().map((v) => r(v, 4)));
    }
    posT.t.push(r(t, 3));
    posT.v.push(r(bip.position.x, 2), r(bip.position.y, 2), r(bip.position.z, 2));
  }
  const c = { d: r(d, 3), speed: 0, rest: r(tRestLocal.get(bip)[0].y, 2), tracks: [posT, ...tracks.values()] };
  fs.writeFileSync(path.join(out, "clips", name + ".js"), `${HEAD}((window.WALK ??= { fbx: {}, tex: {} }).clips ??= {})[${JSON.stringify(name)}] = ${JSON.stringify(c)};\n`);
  console.log(name, "from", clip, "dur", d.toFixed(2), "frames", n, "hipY", posT.v[1], posT.v[posT.v.length - 2], (JSON.stringify(c).length / 1024) | 0, "KB");
}
