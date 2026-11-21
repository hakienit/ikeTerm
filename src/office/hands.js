import * as THREE from "three";

// ---------- typing hands: shared by the Office and the Settings catalogue ----------
const ik = {
  a: new THREE.Vector3(),
  b: new THREE.Vector3(),
  c: new THREE.Vector3(),
  t: new THREE.Vector3(),
  v1: new THREE.Vector3(),
  v2: new THREE.Vector3(),
  ax0: new THREE.Vector3(),
  ax1: new THREE.Vector3(),
  qa: new THREE.Quaternion(),
  qb: new THREE.Quaternion(),
  r0: new THREE.Quaternion(),
  r1: new THREE.Quaternion(),
  r2: new THREE.Quaternion(),
  tgt: new THREE.Vector3(),
  goal: new THREE.Vector3(),
};
const acosC = (v) => Math.acos(Math.max(-1, Math.min(1, v)));
/** Two-bone reach: turns the upper arm and bends the elbow so that the wrist comes to `target` (world). */
function armReach(upper, fore, hand, target) {
  const { a, b, c, v1, v2, ax0, ax1, qa, qb, r0, r1, r2 } = ik;
  upper.getWorldPosition(a);
  fore.getWorldPosition(b);
  hand.getWorldPosition(c);
  const lab = a.distanceTo(b),
    lcb = b.distanceTo(c),
    lat = Math.max(0.05, Math.min(lab + lcb - 0.004, a.distanceTo(target)));
  const ac = v1.copy(c).sub(a).normalize(),
    ab = v2.copy(b).sub(a).normalize(),
    acab0 = acosC(ac.dot(ab)),
    acab1 = acosC((lcb * lcb - lab * lab - lat * lat) / (-2 * lab * lat));
  ax0.copy(ac).cross(ab);
  if (ax0.lengthSq() < 1e-8) ax0.set(1, 0, 0);
  ax0.normalize();
  const babc0 = acosC(ik.t.copy(a).sub(b).normalize().dot(ax1.copy(c).sub(b).normalize())),
    babc1 = acosC((lat * lat - lab * lab - lcb * lcb) / (-2 * lab * lcb));
  const at = ik.t.copy(target).sub(a).normalize(),
    acat = acosC(ac.dot(at));
  ax1.copy(ac).cross(at);
  if (ax1.lengthSq() < 1e-10) ax1.copy(ax0);
  ax1.normalize();
  upper.getWorldQuaternion(qa).invert();
  fore.getWorldQuaternion(qb).invert();
  r0.setFromAxisAngle(v1.copy(ax0).applyQuaternion(qa).normalize(), acab1 - acab0);
  r1.setFromAxisAngle(v2.copy(ax0).applyQuaternion(qb).normalize(), babc1 - babc0);
  r2.setFromAxisAngle(v1.copy(ax1).applyQuaternion(qa).normalize(), acat);
  upper.quaternion.multiply(r0.multiply(r2));
  fore.quaternion.multiply(r1);
}
/** Scratch for the hand: its directions, the frame it has and the frame it should have, and turns. */
const hb = {
  x: new THREE.Vector3(),
  s: new THREE.Vector3(),
  n: new THREE.Vector3(),
  palm: new THREE.Vector3(),
  f: new THREE.Vector3(),
  d: new THREE.Vector3(),
  m0: new THREE.Matrix4(),
  m1: new THREE.Matrix4(),
  q0: new THREE.Quaternion(),
  q1: new THREE.Quaternion(),
  gq: new THREE.Quaternion(),
};
/** A hand's frame from two directions: along the fingers, and across the knuckles from the little finger to the index. */
function handBasis(m, along, across) {
  hb.x.copy(along).normalize();
  hb.n.copy(hb.x).cross(across).normalize(); // through the hand
  hb.s.copy(hb.n).cross(hb.x);
  return m.makeBasis(hb.x, hb.s, hb.n);
}
/** The rotation each finger bone has in the bind pose, where the hand lies flat: bone name to quaternion. */
function fingerRest(root) {
  const out = {},
    m = new THREE.Matrix4(),
    inv = new THREE.Matrix4();
  root.traverse((o) => {
    if (!o.isSkinnedMesh) return;
    const { bones, boneInverses } = o.skeleton,
      at = new Map(bones.map((b, i) => [b, i]));
    for (const b of bones) {
      const pi = at.get(b.parent);
      if (pi === undefined || out[b.name] || !b.name.includes("Finger")) continue;
      // the bone's own matrix in the bind pose: its parent's inverse bind matrix times its bind matrix
      out[b.name] = new THREE.Quaternion().setFromRotationMatrix(m.copy(boneInverses[pi]).multiply(inv.copy(boneInverses[at.get(b)]).invert()));
    }
  });
  return out;
}
/** Which way a finger curls on this skeleton: the turn of the middle finger that takes its tip towards `palm` (world). Found once per hand. */
function fingerAxis(p, arm, palm) {
  const f = arm.fingers[1],
    tip = p.root.getObjectByName(`Bip01_${arm.side}_Finger21`);
  if (!f || !tip) return null;
  let best = null,
    most = 0.002 * p.root.getWorldScale(ik.c).x * 100; // the avatar may be in centimetres or in metres
  for (const axis of ["x", "y", "z"])
    for (const sign of [1, -1]) {
      const was = f.rotation[axis];
      tip.getWorldPosition(ik.b);
      f.rotation[axis] = was + sign * 0.3;
      const moved = tip.getWorldPosition(ik.c).sub(ik.b).dot(palm);
      f.rotation[axis] = was;
      if (moved > most) {
        most = moved;
        best = { axis, sign };
      }
    }
  return best;
}
/**
 * Typing: wrists a little above the keys, hands palm down with the fingers along the keys, fingers tapping. The clip
 * under it only breathes, with the hands as they rest on the table's edge. `p.type` (0..1) blends in and out of the clip.
 */
export function personType(it, p, t) {
  p.rest ??= fingerRest(p.root);
  p.arm ??= ["L", "R"].map((side) => {
    const bone = (n) => p.root.getObjectByName(`Bip01_${side}_${n}`);
    return {
      side,
      upper: bone("UpperArm"),
      fore: bone("Forearm"),
      hand: bone("Hand"),
      fingers: [1, 2, 3, 4].map((k) => bone(`Finger${k}`)), // index, middle, ring, little
      joints: [1, 2, 3, 4].map((k) => bone(`Finger${k}1`)).filter(Boolean), // their second knuckles
      digits: [0, 1, 2, 3, 4]
        .flatMap((k) => ["", "1", "2"].map((j) => bone(`Finger${k}${j}`)))
        .filter((b) => b && p.rest[b.name])
        .map((b) => ({ bone: b, rest: p.rest[b.name] })),
      curl: undefined,
    };
  });
  const laptop = !!it.data.helper;
  for (const arm of p.arm) {
    if (!arm.upper || !arm.fore || !arm.hand) continue;
    const sd = arm.side === "L" ? 1 : -1; // the sitter faces +z: its left is +x
    // the wrist's place over the keyboard, in the agent's own frame; the hands drift along the keys as they type
    ik.t.set(sd * (laptop ? 0.09 : 0.12) + Math.sin(t * 1.7 + sd) * 0.012, 0.765 + Math.max(0, Math.sin(t * 13 + sd * 2)) * 0.005, laptop ? 0.37 : 0.25);
    it.group.localToWorld(ik.t);
    ik.tgt.copy(ik.t); // armReach uses the other scratch vectors: the goal keeps its own
    arm.upper.parent.updateWorldMatrix(true, false); // the chain down to the shoulder, once
    for (let pass = 0; pass < 2; pass++) {
      arm.upper.updateMatrixWorld(true); // then only the arm
      arm.hand.getWorldPosition(ik.goal).lerp(ik.tgt, p.type);
      armReach(arm.upper, arm.fore, arm.hand, ik.goal);
    }
    // fingers: out of the clip's loose fist, towards the flat hand of the bind pose
    for (const d of arm.digits) d.bone.quaternion.slerp(d.rest, 0.85 * p.type);
    const [index, middle, , little] = arm.fingers;
    if (index && middle && little) {
      // the hand as it is now, read from where its bones are
      arm.fore.updateMatrixWorld(true);
      arm.hand.getWorldPosition(ik.a);
      handBasis(hb.m0, middle.getWorldPosition(ik.b).sub(ik.a), index.getWorldPosition(ik.c).sub(little.getWorldPosition(ik.v1)));
      // "through the hand" comes out of the palm on the left hand and out of its back on the right
      if (arm.curl === undefined) arm.curl = fingerAxis(p, arm, hb.palm.copy(hb.n).multiplyScalar(sd));
      // the hand as it types: fingers forward and a little inwards, the index on the body's side, so palm down. The
      // knuckles sit a little above the wrist; the curl below brings the fingertips down onto the keys, not through them
      it.group.getWorldQuaternion(hb.gq);
      handBasis(hb.m1, hb.f.set(-sd * 0.22, 0.08, 1).applyQuaternion(hb.gq), hb.d.set(-sd, 0, 0).applyQuaternion(hb.gq));
      hb.q0.setFromRotationMatrix(hb.m1).multiply(hb.q1.setFromRotationMatrix(hb.m0).invert()); // the turn between the two, in the world
      hb.q0.multiply(arm.hand.getWorldQuaternion(hb.q1)); // the hand's new rotation in the world
      hb.q0.premultiply(arm.hand.parent.getWorldQuaternion(hb.q1).invert()); // and in its forearm's frame
      arm.hand.quaternion.slerp(hb.q0, p.type);
    }
    if (arm.curl) {
      const { axis, sign } = arm.curl;
      // a relaxed curl over the keys, and each finger tapping in its own time
      arm.fingers.forEach((f, k) => {
        if (f) f.rotation[axis] += sign * (0.12 + Math.max(0, Math.sin(t * (8 + k * 1.9) + k * 1.3 + sd * 0.7)) * 0.15) * p.type;
      });
      for (const j of arm.joints) j.rotation[axis] += sign * 0.25 * p.type;
    }
  }
}
