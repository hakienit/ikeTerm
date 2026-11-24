/**
 * What the player's body does besides walking (user, 2026-11-24: run, jump, sit on a chair, sit down on the ground).
 * Running is Shift and the jump is Space (walk/step.js; in the air the knees tuck, a share of the squat). Here: F sits
 * on the seat within reach (a chair, a sofa, a street bench), C squats down where the player stands, G waves. A
 * movement key, Space, or the same key again stands up.
 * Clips from Microsoft Rocketbox (MIT): sit_chair_idle_neutral_01, crouch_idle, wave_01. Rocketbox has no jumping and
 * no lying clip, so the jump stays a hop of the whole body and "on the ground" is a squat.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupPose(o) {
  const { WK } = o;
  const REACH = 1.7;
  const CLIP = { sit: "sit_chair_idle_neutral_01", crouch: "crouch_idle", wave: "wave_01" };
  /** Cross-fades the player's person to `name`, making its action on first use. */
  function play(name, once = false) {
    const p = o.walkRig?.human;
    if (!p || !window.WALK?.clips?.[name]) return null;
    const a = (p.act[name] ??= p.mixer.clipAction(o.personClip(name, p.restY)));
    a.reset().play();
    a.setEffectiveWeight(1);
    a.setLoop(once ? 2200 : 2201, once ? 1 : Infinity); // THREE.LoopOnce, THREE.LoopRepeat
    a.clampWhenFinished = once;
    if (p.cur !== name) p.act[p.cur].crossFadeTo(a, 0.25, false);
    p.cur = name;
    return a;
  }
  /** The free seat of the map nearest the player within reach: { x, z, ry, h }. */
  function seatNear() {
    if (WK.ride || WK.pose || WK.seats?.world !== o.world) return null;
    let best = null,
      bd = REACH;
    for (const s of WK.seats.list) {
      const d = Math.hypot(s.x - WK.pos.x, s.z - WK.pos.z);
      if (d < bd && Math.abs((s.y ?? 0) - WK.y) < 1) ((bd = d), (best = s));
    }
    return best;
  }
  const poseCrouch = () => poseToggle(null);
  /** Onto seat `s`, or with none down into a squat; posed already, up again. */
  function poseToggle(s) {
    if (WK.ride || WK.fly) return;
    if (WK.pose) return poseStand();
    if (!play(s ? CLIP.sit : CLIP.crouch)) return;
    WK.pose = { kind: s ? "sit" : "crouch", from: WK.pos.clone(), eye: s ? 0.42 : 0.62 };
    WK.vel.set(0, 0, 0);
    if (s) {
      // onto the seat, facing the way it faces; the clip sits at a chair's height
      WK.pos.set(s.x, 0, s.z);
      WK.yaw = s.ry;
      const p = o.walkRig.human;
      p.root.position.y = (s.h ?? 0.46) - 0.46;
    }
    o.walkWake?.(1200);
  }
  function poseStand() {
    const P = WK.pose;
    if (!P) return;
    WK.pose = null;
    const p = o.walkRig?.human;
    if (p) p.root.position.y = 0;
    if (P.kind === "sit") WK.pos.copy(P.from); // back to where the player stood before the seat (a seat is a solid)
    play("idle_neutral_01");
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
  /** The jump's tuck (walk/step.js): `k` 0..1 of the squat over whatever the body is doing. */
  function poseTuck(k) {
    const p = o.walkRig?.human;
    if (!p || !window.WALK?.clips?.[CLIP.crouch] || p.cur === CLIP.crouch) return;
    const a = (p.act[CLIP.crouch] ??= p.mixer.clipAction(o.personClip(CLIP.crouch, p.restY)));
    if (k > 0 && !a.isRunning()) a.play();
    a.enabled = k > 0;
    a.setEffectiveWeight(k);
  }
  Object.assign(o, { poseToggle, poseCrouch, poseStand, poseWave, poseTuck, seatNear });
  o.cleanups.push(() => (WK.pose = null));
}
