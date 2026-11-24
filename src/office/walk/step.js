import * as THREE from "three";

/**
 * Walk view: each step of the player and the camera, and free fly.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupStep(o) {
  Object.defineProperties(o, {
    stepWalk: { get: () => stepWalk, configurable: true },
    walkFly: { get: () => walkFly, configurable: true },
  });
  const {
    INTRO_MS,
    PR,
    RUN_V,
    WALK_V,
    WK,
    camera,
    controls,
    v3y,
    walkCollide,
    walkFloor,
    walkFree,
    walkHeight,
    walkHits,
    walkHolder,
    walkLevel,
    walkLevelUnder,
    walkReadPeople,
    walkSight,
    walkSolids,
    walkWake,
  } = o;
  /** Free fly: the camera moves where it looks, through everything, inside the map's fly bounds. The body stays put. */
  function walkFlyStep(dt) {
    const K = WK.keys,
      cp = Math.cos(WK.pitch),
      sp = Math.sin(WK.pitch),
      B = WK.bounds;
    wFwd.set(-Math.sin(WK.camYaw) * cp, -sp, -Math.cos(WK.camYaw) * cp);
    wRight.set(Math.cos(WK.camYaw), 0, -Math.sin(WK.camYaw));
    const ix = (K.d || K.arrowright ? 1 : 0) - (K.a || K.arrowleft ? 1 : 0),
      iz = (K.w || K.arrowup ? 1 : 0) - (K.s || K.arrowdown ? 1 : 0),
      iy = (K[" "] ? 1 : 0) - (K.c ? 1 : 0);
    wWant.set(0, iy, 0).addScaledVector(wFwd, iz).addScaledVector(wRight, ix);
    if (wWant.lengthSq() > 0) wWant.normalize().multiplyScalar(K.shift ? 26 : 10);
    WK.vel.lerp(wWant, 1 - Math.exp(-dt * 8));
    WK.flyPos.addScaledVector(WK.vel, dt);
    WK.flyPos.x = Math.max(B.x0 - 8, Math.min(B.x1 + 8, WK.flyPos.x));
    WK.flyPos.z = Math.max(B.z0 - 8, Math.min(B.z1 + 8, WK.flyPos.z));
    // (out in the city the flight goes up to 400 m: high enough to see a bridge whole, or the river from bank to bank)
    WK.flyPos.y = Math.max(0.8, Math.min(Math.max(32, B.y1 + 4, WK.outside && o.CITY?.group ? 400 : 0), WK.flyPos.y));
    if (WK.flyPos.y > 60 && wWant.lengthSq() > 0) WK.flyPos.addScaledVector(WK.vel, dt * Math.min(3, WK.flyPos.y / 60 - 1)); // and faster the higher it is
    if (WK.vel.lengthSq() > 0.01) WK.until = Math.max(WK.until, performance.now() + 250);
    WK.cam.position.copy(WK.flyPos);
    WK.cam.lookAt(WK.flyPos.x + wFwd.x, WK.flyPos.y + wFwd.y, WK.flyPos.z + wFwd.z);
    o.needs = true;
    o.walkNear();
    o.walkMap();
  }
  function walkFly(on) {
    if (on === WK.fly || !WK.on) return;
    WK.vel.set(0, 0, 0);
    if (on) {
      WK.fly = true;
      WK.flyPos.copy(WK.cam.position); // take off from where the camera is: no jump
      if (o.walkRig) o.walkRig.g.visible = true;
    } else {
      // land on the floor under the camera; where there is none, at the nearest checkpoint
      const y = walkLevelUnder(WK.flyPos.x, WK.flyPos.z, WK.flyPos.y),
        to = walkFree(WK.flyPos.x, WK.flyPos.z, y);
      if (to) o.walkGo(to.x, to.z, null, y);
      else {
        const c = o.walkNearestCheckpoint(WK.flyPos.x, WK.flyPos.z);
        o.walkGo(c.x, c.z, null, c.y ?? 0);
      }
    }
    o.walkUi.dataset.fly = WK.fly ? "on" : "";
    walkWake();
  }

  const wFwd = new THREE.Vector3(),
    wRight = new THREE.Vector3(),
    wWant = new THREE.Vector3(),
    wPivot = new THREE.Vector3(),
    wFrom = { x: 0, z: 0 };
  function stepWalk(dt) {
    if (WK.edge) {
      WK.camYaw -= WK.edge * dt * 1.6 * WK.sens; // the pointer rests at an edge of the scene: keep turning that way
      walkWake();
    }
    if (WK.lookX || WK.lookY) {
      // most of the gathered mouse move this frame, the rest over the next few: smooth, and still quick
      const k = 1 - Math.exp(-dt * 30),
        dx = WK.lookX * k,
        dy = WK.lookY * k;
      WK.lookX = Math.abs(WK.lookX - dx) < 0.05 ? 0 : WK.lookX - dx;
      WK.lookY = Math.abs(WK.lookY - dy) < 0.05 ? 0 : WK.lookY - dy;
      WK.camYaw -= dx * 0.0028 * WK.sens;
      WK.pitch = Math.max(WK.fly ? -1.2 : -0.35, Math.min(WK.fly ? 1.5 : 1.2, WK.pitch + dy * 0.0024 * WK.sens));
      walkWake();
    }
    const rebuilt = WK.dirty;
    if (rebuilt) walkSolids();
    walkReadPeople();
    if (rebuilt && (walkFloor().some((s) => walkHits(WK.pos, s, PR)) || walkHeight(WK.pos.x, WK.pos.z, WK.y) === null)) {
      // the world was rebuilt under the player (an agent came or went): step to the nearest free spot, on the ground
      const up = walkFree(WK.pos.x, WK.pos.z, walkLevel(WK.y)),
        to = up ?? walkFree(WK.pos.x, WK.pos.z) ?? o.walkNearestCheckpoint(WK.pos.x, WK.pos.z);
      WK.pos.set(to.x, 0, to.z);
      WK.y = up ? walkLevel(WK.y) : (to.y ?? 0);
    }
    if (WK.fly) return walkFlyStep(dt);
    // talking: the camera turns to face the agent whose card is open, then the player can look away again
    if (o.selected?.group && WK.lockOn !== o.selected) {
      o.selected.group.getWorldPosition(v3y);
      let d = Math.atan2(-(v3y.x - WK.pos.x), -(v3y.z - WK.pos.z)) - WK.camYaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      WK.camYaw += d * Math.min(1, dt * 6);
      if (Math.abs(d) < 0.02) WK.lockOn = o.selected;
      WK.until = Math.max(WK.until, performance.now() + 100);
    } else if (!o.selected) WK.lockOn = null;
    const K = WK.keys;
    wFwd.set(-Math.sin(WK.camYaw), 0, -Math.cos(WK.camYaw));
    wRight.set(Math.cos(WK.camYaw), 0, -Math.sin(WK.camYaw));
    const ix = (K.d || K.arrowright ? 1 : 0) - (K.a || K.arrowleft ? 1 : 0),
      iz = (K.w || K.arrowup ? 1 : 0) - (K.s || K.arrowdown ? 1 : 0);
    // seated or squatting (walk/pose.js): a movement key or Space stands the player up first
    if (WK.pose && (ix || iz || K[" "]) && WK.pose.kind !== "wave") o.poseStand();
    const moving = !WK.pose && (ix || iz),
      run = moving && K.shift;
    wWant.set(0, 0, 0);
    if (moving)
      wWant
        .addScaledVector(wFwd, iz)
        .addScaledVector(wRight, ix)
        .normalize()
        .multiplyScalar((WALK_V + (RUN_V - WALK_V) * WK.runK) * 0.58); // a person's stride
    // momentum (master plan B2): a run builds up over about a second, through a jog, and a runner slides to a stop
    // (by the clock, not the frame step, so a slow frame rate does not slow the build-up)
    const nowMs = performance.now(),
      step = Math.min(0.25, (nowMs - (WK.runAt ?? nowMs)) / 1000);
    WK.runAt = nowMs;
    WK.runK = run ? Math.min(1, (WK.runK ?? 0) + step) : Math.max(0, (WK.runK ?? 0) - step * 3);
    const fast = WK.vel.length() > WALK_V * 0.7;
    // on a scooter (walk/ride.js) the keys are throttle, brake and steering; on foot they are where to walk
    if (WK.ride) o.rideStep(dt, ix, iz, K.shift);
    else WK.vel.lerp(wWant, 1 - Math.exp(-dt * (moving ? (run ? 4 : 9) : fast ? 5 : 13)));
    // a jump: Space on the ground, a jump of about 50 cm; only the body and the camera rise, the floor rules stay
    if (WK.keys[" "] && !WK.hop && !WK.jumpV && !WK.ride && !WK.pose) WK.jumpV = 3.2;
    if (WK.jumpV || WK.hop) {
      WK.hop = Math.max(0, (WK.hop ?? 0) + WK.jumpV * dt);
      WK.jumpV -= 9.8 * dt;
      if (!WK.hop && WK.jumpV < 0) WK.jumpV = 0;
      WK.until = Math.max(WK.until, performance.now() + 100);
    }
    wFrom.x = WK.pos.x;
    wFrom.z = WK.pos.z;
    if (WK.pose) WK.vel.set(0, 0, 0); // on a seat the player is inside a solid: nothing moves or pushes them
    else {
      WK.pos.addScaledVector(WK.vel, dt);
      walkCollide(WK.pos, wFrom);
    }
    const floorY = WK.pose ? WK.y : walkHeight(WK.pos.x, WK.pos.z, WK.y);
    if (floorY === null) {
      // nothing to stand on there (the edge of the deck, the side of the stairs): stay
      WK.pos.x = wFrom.x;
      WK.pos.z = wFrom.z;
    } else WK.y += (floorY - WK.y) * Math.min(1, dt * 16);
    if (WK.ride) o.rideAfter(wFrom, Math.hypot(WK.pos.x - wFrom.x, WK.pos.z - wFrom.z) / Math.max(dt, 1e-4));
    WK.speed = Math.hypot(WK.pos.x - wFrom.x, WK.pos.z - wFrom.z) / Math.max(dt, 1e-4);
    WK.pinned = moving && WK.speed < 0.2 ? WK.pinned + dt : 0;
    if (moving && !WK.ride) {
      let d = Math.atan2(wWant.x, wWant.z) - WK.yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      WK.yaw += d * (1 - Math.exp(-dt * 12));
    }
    if (WK.speed > 0.05) WK.moved = true;
    else if (WK.moved) ((WK.moved = false), o.walkSave()); // came to rest: the next open starts here
    if (moving || WK.speed > 0.05) WK.until = Math.max(WK.until, performance.now() + 250); // coast to a stop, then rest
    walkHolder.position.set(WK.pos.x, WK.y + (WK.hop ?? 0), WK.pos.z);
    walkHolder.rotation.set(0, WK.yaw, WK.ride?.lean ?? 0, "YXZ"); // a scooter leans into its bends (walk/ride.js)
    const rig = o.walkRig;
    if (rig?.human) {
      // a person: idle, walk and run clips, cross-faded by speed (in the air: the jump), played at the speed the feet really move
      // (seated on a scooter: the sitting clip ride.js put on)
      const p = rig.human,
        want = WK.ride || WK.pose ? p.cur : WK.hop ? "jump_loop" : WK.speed < 0.25 ? "idle_neutral_01" : WK.speed > 3.1 ? "run_neutral" : "walk_neutral";
      if (want !== p.cur) {
        p.act[want].enabled = true;
        p.act[want].setEffectiveWeight(1);
        p.act[want].time = /walk|run/.test(want) && /walk|run/.test(p.cur) ? p.act[p.cur].time : 0; // the stride carries over
        p.act[p.cur].crossFadeTo(p.act[want], want === "jump_loop" ? 0.1 : 0.22, false);
        p.cur = want;
      }
      p.act.walk_neutral.timeScale = Math.min(1.5, Math.max(0.55, WK.speed / window.WALK.clips.walk_neutral.speed));
      p.act.run_neutral.timeScale = Math.min(1.5, Math.max(0.7, WK.speed / window.WALK.clips.run_neutral.speed));
      p.mixer.update(dt);
      o.rideHands?.(); // on a scooter the hands go to the grips (walk/ride.js)
    }
    // camera: over the right shoulder, pulled in by high solids
    // first person (V): the eye at the head, no shoulder offset, the body hidden (master plan B5)
    const sh = WK.fp ? 0 : 0.45,
      side = sh && sh * walkSight(WK.pos.x, WK.pos.z, WK.pos.x + wRight.x * sh, WK.pos.z + wRight.z * sh);
    wPivot.copy(WK.pos).addScaledVector(wRight, side);
    WK.eyeDrop = (WK.eyeDrop ?? 0) + ((WK.pose?.eye ?? (WK.ride ? 0.25 : 0)) - (WK.eyeDrop ?? 0)) * Math.min(1, dt * 6); // seated: the camera comes down with the head
    wPivot.y = WK.y + 1.55 - WK.eyeDrop + (WK.hop ?? 0) * 0.6;
    const cp = Math.cos(WK.pitch),
      sp = Math.sin(WK.pitch);
    // a person is small on screen: the camera sits closer; out in the city it stands farther back to show the streets
    const far = WK.fp ? 0.05 : WK.dist * 0.62 * (WK.outside ? 1.6 : 1) * (WK.ride ? 1.25 : 1);
    let allow = far * walkSight(wPivot.x, wPivot.z, wPivot.x - wFwd.x * cp * far, wPivot.z - wFwd.z * cp * far) - 0.05;
    if (sp < 0) allow = Math.min(allow, (wPivot.y - WK.y - 0.3) / -sp);
    else if (sp > 0 && WK.lay?.ceiling) allow = Math.min(allow, ((WK.lay.ceilingAt?.(WK.y) ?? WK.lay.ceiling) - 0.4 - wPivot.y) / sp);
    allow = Math.max(WK.fp ? 0.05 : 0.4, allow);
    WK.cur = WK.cur > allow ? allow : WK.cur + (allow - WK.cur) * (1 - Math.exp(-dt * 5));
    WK.cam.position.set(wPivot.x - wFwd.x * cp * WK.cur, wPivot.y + sp * WK.cur, wPivot.z - wFwd.z * cp * WK.cur);
    // a light bob while running (none with reduced motion)
    const runK = WK.ride ? Math.min(1, WK.speed / 16) * 0.6 : Math.min(1, Math.max(0, (WK.speed - 3.2) / 3));
    WK.bobT = (WK.bobT ?? 0) + dt * WK.speed * 1.9;
    if (!o.reduced) WK.cam.position.y += Math.sin(WK.bobT * 2) * 0.025 * runK;
    WK.cam.lookAt(wPivot.x + wFwd.x * 4, wPivot.y - sp * 4, wPivot.z + wFwd.z * 4);
    // the field of view opens a little at a run
    const fov = 60 + (WK.outside ? 6 : 0) + 7 * runK;
    if (Math.abs(WK.cam.fov - fov) > 0.05) ((WK.cam.fov += (fov - WK.cam.fov) * Math.min(1, dt * 4)), WK.cam.updateProjectionMatrix());
    // entering walk view: the camera flies down from where the overview camera was (cut with reduced motion)
    if (WK.intro) {
      const left = o.reduced ? 0 : Math.max(0, 1 - (performance.now() - WK.intro) / INTRO_MS),
        k = left * left * (3 - 2 * left);
      WK.cam.position.lerp(camera.position, k);
      WK.cam.lookAt(v3y.copy(wPivot).lerp(controls.target, k));
      if (!left) WK.intro = 0;
    }
    if (o.walkRig) o.walkRig.g.visible = WK.cur > 0.8;
    o.needs = true; // labels and pins follow the camera
    if (o.carrying) o.decorStep(); // a decoration in hand: it follows, and E only puts it down (G5)
    else o.walkNear();
    walkOutside();
    o.walkMap();
  }
  /**
   * Outside the office (its street and beyond, master plan H5): the labels of what is inside it are hidden, they showed
   * through the walls from the street; the lens keeps the distance sharp. Back inside, both come back.
   */
  function walkOutside() {
    const h = WK.homeBounds,
      street = WK.zones.find((z) => z.name === "Khu phố");
    if (!h) return;
    const inZ = street ? street.z0 : h.z1;
    const out = WK.pos.x < h.x0 || WK.pos.x > h.x1 || WK.pos.z < h.z0 || WK.pos.z > inZ;
    WK.lblTick = (WK.lblTick ?? 0) + 1;
    if (out === WK.outside && WK.lblTick % 20) return; // labels made since (rebuilds) are sorted once a second
    WK.outside = out;
    o.world.updateMatrixWorld(true);
    o.world.traverse((ob) => {
      if (!ob.isCSS2DObject) return;
      ob.getWorldPosition(wPivot);
      const inside = wPivot.x > h.x0 - 1 && wPivot.x < h.x1 + 1 && wPivot.z > h.z0 - 1 && wPivot.z < inZ,
        far = out && Math.hypot(wPivot.x - WK.pos.x, wPivot.z - WK.pos.z) > 150; // the street's own labels, from across the river
      ob.element.classList.toggle("lbl-out", (out && inside) || far);
    });
  }
}
