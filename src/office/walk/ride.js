import * as THREE from "three";
import { reach, turn } from "../world/city.js";
/**
 * Riding a scooter through the city (user, 2026-11-24: "tương tác nhân vật và phương tiện để người chơi di chuyển trong
 * khu vực game"). F at a parked scooter gets on; W opens the throttle, S brakes and backs up, A and D steer, Shift rides
 * faster; F gets off and the scooter stays where it was left. One scooter waits on the pavement before the office.
 * Vehicles rule: streets only. A ridden scooter does not enter the office; the player gets off at the door.
 * The rider's hands hold the grips (the arms reach for them every frame, over the sitting clip), the traffic slows
 * behind the player (city.js) and running into a vehicle takes the speed, and the engine is heard (walk/sound.js).
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupRide(o) {
  const { WK } = o;
  const CRUISE = 11, // m/s, 40 km/h: the city's pace
    FAST = 16.5, // 60 km/h with Shift
    REACH = 3,
    CLIP = "sit_chair_idle_neutral_01"; // upright, the hands on the thighs
  let bike = null; // the scooter the player rides or left: { mesh, world }
  const holder = new THREE.Group(); // the ridden scooter, under the player
  /** Outside the office's own floor (walk/step.js, walkOutside). */
  const indoors = (x, z) => {
    const h = WK.homeBounds,
      street = WK.zones.find((zn) => zn.name === "Khu phố");
    return !!h && x > h.x0 && x < h.x1 && z > h.z0 && z < (street ? street.z0 : h.z1);
  };
  /** The player's own scooter: made once the city stands, on the pavement to the right of the door. */
  function ensure() {
    const C = o.cityRide;
    if (!C || (bike && bike.world === o.world && bike.mesh.parent)) return;
    const street = WK.zones.find((zn) => zn.name === "Khu phố");
    if (!street) return;
    const mesh = C.make(2);
    mesh.position.set(3.4, C.y, street.z0 + 1.6);
    mesh.rotation.y = Math.PI / 2;
    o.world.add(mesh);
    bike = { mesh, world: o.world };
  }
  /** What E would get on: the player's scooter or a parked one within reach, nearest first. */
  function rideNear() {
    if (WK.ride || !WK.outside || !o.cityRide) return null;
    ensure();
    const own = bike?.mesh.parent && !WK.ride ? Math.hypot(bike.mesh.position.x - WK.pos.x, bike.mesh.position.z - WK.pos.z) : Infinity,
      park = o.cityRide.near(WK.pos.x, WK.pos.z, REACH);
    if (own < REACH && own <= (park?.d ?? Infinity)) return { own: true };
    return park;
  }
  function rideOn(hit = rideNear()) {
    if (!hit || WK.ride) return false;
    o.poseStand?.();
    let yaw;
    if (hit.own) {
      WK.pos.set(bike.mesh.position.x, 0, bike.mesh.position.z);
      yaw = bike.mesh.rotation.y;
      bike.mesh.removeFromParent();
    } else {
      // a parked one becomes the player's: its place in the row is left empty
      bike?.mesh.removeFromParent();
      bike = { mesh: o.cityRide.take(hit), world: o.world };
      WK.pos.set(hit.x, 0, hit.z);
      yaw = hit.yaw;
    }
    WK.yaw = yaw;
    WK.ride = { v: 0 };
    bike.mesh.position.set(0, 0.06, 0);
    bike.mesh.rotation.set(0, 0, 0);
    holder.add(bike.mesh);
    seat();
    o.walkWake?.(800);
    return true;
  }
  /** Puts the scooter under the player and the player on it (again after the player's person was changed or read). */
  function seat() {
    if (holder.parent !== o.walkHolder) o.walkHolder.add(holder);
    const p = o.walkRig?.human;
    if (!p || p.cur === "ride") return;
    p.act.ride ??= p.mixer.clipAction(o.personClip(CLIP, p.restY));
    p.act.ride.reset().play();
    p.act.ride.setEffectiveWeight(1);
    p.act[p.cur].crossFadeTo(p.act.ride, 0.2, false);
    p.cur = "ride";
    p.root.position.set(0, SEAT[0], SEAT[1]); // the hips over the seat
  }
  const SEAT = [0.4, -0.12]; // the sitting person on the scooter: up, and back from its middle
  function rideOff() {
    if (!WK.ride) return false;
    WK.ride = null;
    WK.vel.set(0, 0, 0);
    // the scooter stays here; the player steps off to its left
    holder.remove(bike.mesh);
    o.walkHolder.remove(holder);
    bike.mesh.position.set(WK.pos.x, (o.cityRide?.y ?? 0) + WK.y, WK.pos.z);
    bike.mesh.rotation.set(0, WK.yaw, 0);
    o.world.add(bike.mesh);
    bike.world = o.world;
    const sx = Math.cos(WK.yaw),
      sz = -Math.sin(WK.yaw),
      to = o.walkFree?.(WK.pos.x + sx * 0.9, WK.pos.z + sz * 0.9, WK.y);
    if (to) WK.pos.set(to.x, 0, to.z);
    const p = o.walkRig?.human;
    if (p) {
      p.root.position.set(0, 0, 0);
      p.act.idle_neutral_01.reset().play();
      p.act.idle_neutral_01.setEffectiveWeight(1);
      p.act.ride.crossFadeTo(p.act.idle_neutral_01, 0.2, false);
      p.cur = "idle_neutral_01";
    }
    o.walkWake?.(800);
    return true;
  }
  /**
   * The ridden scooter's speed and heading for this frame, into WK.vel and WK.yaw: `iz` the throttle (1) or brake
   * (-1), `ix` the steering (1 right), `fast` Shift. The walk's own step then moves and collides the player.
   */
  function rideStep(dt, ix, iz, fast) {
    const R = WK.ride,
      top = fast ? FAST : CRUISE;
    seat();
    if (iz > 0) R.v = Math.min(top, R.v + 5.5 * dt);
    else if (iz < 0) R.v = Math.max(-2, R.v - (R.v > 0 ? 11 : 3) * dt);
    else R.v -= Math.sign(R.v) * Math.min(Math.abs(R.v), 2.2 * dt); // rolling to a stop
    if (R.v > top) R.v = Math.max(top, R.v - 6 * dt);
    // a vehicle right ahead: hard on the brake, to a stop behind it
    if (R.v > 0 && o.cityRide?.blocked(WK.pos.x + Math.sin(WK.yaw) * 1.6, WK.pos.z + Math.cos(WK.yaw) * 1.6)) R.v = Math.max(0, R.v - 30 * dt);
    // steering turns less the faster it goes; a standing scooter does not turn
    WK.yaw -= ix * Math.sign(R.v || 1) * Math.min(1, Math.abs(R.v) / 2) * (1.9 - 0.9 * Math.min(1, Math.abs(R.v) / FAST)) * dt;
    WK.vel.set(Math.sin(WK.yaw) * R.v, 0, Math.cos(WK.yaw) * R.v);
    // leaning into the bend
    // leaning into the bend: the whole of the player's holder (walk/step.js sets its turn)
    R.lean = (R.lean ?? 0) + (ix * Math.min(1, Math.abs(R.v) / 8) * 0.28 - (R.lean ?? 0)) * Math.min(1, dt * 6);
    WK.rideKmh = Math.round(Math.abs(R.v) * 3.6);
  }
  /** After the move: what stopped it. A wall takes the speed; the office's door ends the ride. */
  function rideAfter(from, moved) {
    const R = WK.ride;
    if (indoors(WK.pos.x, WK.pos.z)) {
      WK.pos.x = from.x;
      WK.pos.z = from.z;
      R.v = 0;
      o.walkToast?.(o.tr("Xe để ngoài phố. Bấm F để xuống xe."));
      return;
    }
    if (Math.abs(R.v) > 1 && moved < Math.abs(R.v) * 0.4) R.v *= 0.2; // ran into something
  }
  const RIGHT = new THREE.Vector3(),
    TO = new THREE.Vector3(),
    LEAN = new THREE.Quaternion();
  /** After the clip has posed the body (walk/step.js): leaning to the handlebar, a hand on each grip. */
  function rideHands() {
    const p = o.walkRig?.human,
      G = o.cityRide?.grip;
    if (!WK.ride || !p || !G) return;
    const B = (p.rideBones ??= Object.fromEntries(["Spine1", "L_UpperArm", "L_Forearm", "L_Hand", "R_UpperArm", "R_Forearm", "R_Hand"].map((n) => [n, p.root.getObjectByName("Bip01_" + n)])));
    if (Object.values(B).some((b) => !b)) return;
    o.walkHolder.updateMatrixWorld(true);
    turn(B.Spine1, LEAN.setFromAxisAngle(RIGHT.set(1, 0, 0).transformDirection(o.walkHolder.matrixWorld), 0.42));
    for (const [s, sx] of [["L", 1], ["R", -1]]) reach(B[s + "_UpperArm"], B[s + "_Forearm"], B[s + "_Hand"], o.walkHolder.localToWorld(TO.set(sx * G[0], G[1] + 0.06, G[2])));
  }
  Object.assign(o, { rideNear, rideOn, rideOff, rideStep, rideAfter, rideHands });
  o.cleanups.push(() => (WK.ride = null));
}
