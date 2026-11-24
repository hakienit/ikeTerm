import * as THREE from "three";
/**
 * What the player's body does besides walking (user, 2026-11-24: run, jump, sit on a chair, sit or lie down on the
 * ground). Running is Shift and the jump is Space (walk/step.js). Here: F sits on the seat within reach (a chair, a
 * sofa, a street bench), C sits down on the ground where the player stands, X lies down, G waves. A movement key,
 * Space, or the same key again stands up.
 * Clips: sit_chair_idle_neutral_01 and wave_01 from Microsoft Rocketbox (MIT), which has nobody on the floor; sitting
 * on the floor and lying down are KayKit Character Animations, the jump is Quaternius' Universal Animation Library
 * (both CC0), moved onto this skeleton by docs/ui-sandbox/2026-11-24-office-clip-retarget.mjs.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupPose(o) {
  const { WK } = o;
  const REACH = 1.7;
  const CLIP = { sit: "sit_chair_idle_neutral_01", wave: "wave_01" };
  /** On the ground: the clips going down, staying and getting up, and how far the eye comes down. */
  const GROUND = { floor: ["sit_floor_down", "sit_floor_idle", "sit_floor_up", 0.72], lie: ["lie_down", "lie_idle", "lie_up", 1.2] };
  /** Cross-fades the player's person to `name`, making its action on first use. */
  function play(name, once = false, fade = 0.25) {
    const p = o.walkRig?.human;
    if (!p || !window.WALK?.clips?.[name]) return null;
    const a = (p.act[name] ??= p.mixer.clipAction(o.personClip(name, p.restY)));
    a.reset().play();
    a.setEffectiveWeight(1);
    a.setLoop(once ? 2200 : 2201, once ? 1 : Infinity); // THREE.LoopOnce, THREE.LoopRepeat
    a.clampWhenFinished = once;
    if (p.cur !== name) p.act[p.cur].crossFadeTo(a, fade, false);
    p.cur = name;
    return a;
  }
  /** Plays `first` once, then `then` for as long as the pose `tk` lasts (`done` instead, when given). */
  function chain(first, then, tk, done) {
    const a = play(first, true);
    if (!a) return false;
    const ms = a.getClip().duration * 1000;
    o.later(() => WK.pose === tk && (done ? done() : play(then, false, 0.3)), ms - 300);
    o.walkWake?.(ms + 600);
    return true;
  }
  const sv = new THREE.Vector3(),
    sq = new THREE.Quaternion(),
    se = new THREE.Euler();
  /** The chairs at the desks nobody works at (world/furniture.js: the chair stands 0.5 behind the desk's middle). */
  const deskSeats = () =>
    (o.freeDesks ?? []).map((it) => {
      it.group.updateWorldMatrix(true, false);
      sv.set(0, 0, 0.5).applyMatrix4(it.group.matrixWorld);
      return { x: sv.x, z: sv.z, y: sv.y, ry: se.setFromQuaternion(it.group.getWorldQuaternion(sq), "YXZ").y + Math.PI, h: 0.42 };
    });
  /** The free seat nearest the player within reach: { x, z, ry, h }. */
  function seatNear() {
    if (WK.ride || WK.pose) return null;
    let best = null,
      bd = REACH;
    for (const s of [...(WK.seats?.world === o.world ? WK.seats.list : []), ...deskSeats()]) {
      const d = Math.hypot(s.x - WK.pos.x, s.z - WK.pos.z);
      if (d < bd && Math.abs((s.y ?? 0) - WK.y) < 1) ((bd = d), (best = s));
    }
    return best;
  }
  /** Onto seat `s`; seated or on the ground already, up again. */
  function poseToggle(s) {
    if (WK.ride || WK.fly) return;
    if (WK.pose) return poseStand();
    if (!s || !play(CLIP.sit)) return;
    WK.pose = { kind: "sit", from: WK.pos.clone(), eye: 0.42 };
    WK.vel.set(0, 0, 0);
    // onto the seat, facing the way it faces; the clip sits at a chair's height
    WK.pos.set(s.x, 0, s.z);
    WK.yaw = s.ry;
    o.walkRig.human.root.position.y = (s.h ?? 0.46) - 0.46;
    o.walkWake?.(1200);
  }
  /** Down on the ground, `kind` "floor" (sitting) or "lie"; there already, up again; from the one to the other. */
  function poseGround(kind) {
    if (WK.ride || WK.fly || WK.hop || ["sit", "wave", "up"].includes(WK.pose?.kind)) return;
    if (WK.pose?.kind === kind) return poseStand();
    const [down, idle, , eye] = GROUND[kind],
      tk = { kind, from: WK.pos.clone(), eye };
    if (!(WK.pose ? play(idle, false, 0.6) : chain(down, idle, tk))) return;
    WK.pose = tk;
    WK.vel.set(0, 0, 0);
    o.walkWake?.(1200);
  }
  function poseStand() {
    const P = WK.pose;
    if (!P || P.kind === "up") return;
    const p = o.walkRig?.human;
    if (p) p.root.position.y = 0;
    if (P.kind === "sit") WK.pos.copy(P.from); // back to where the player stood before the seat (a seat is a solid)
    const up = { kind: "up", from: P.from, eye: 0 },
      end = () => ((WK.pose = null), play("idle_neutral_01"));
    WK.pose = up;
    // from the ground the body gets up first; nothing moves the player until it stands
    if (!GROUND[P.kind] || !chain(GROUND[P.kind][2], null, up, end)) end();
    o.walkWake?.(800);
  }
  /** A wave of the hand, standing: once, then back to idle. */
  function poseWave() {
    if (WK.ride || WK.pose || WK.fly || WK.speed > 0.3) return;
    const a = play(CLIP.wave, true);
    if (!a) return;
    WK.pose = { kind: "wave", from: WK.pos.clone(), eye: 0 };
    const tk = WK.pose;
    o.later(() => WK.pose === tk && poseStand(), a.getClip().duration * 1000 - 250);
    o.walkWake?.(a.getClip().duration * 1000);
  }
  Object.assign(o, { poseToggle, poseGround, poseStand, poseWave, seatNear });
  o.cleanups.push(() => (WK.pose = null));
}
