import { officePeople } from "../catalog.js";
import * as THREE from "three";
import { personType } from "../hands.js";
import { store } from "../util.js";

/**
 * People mode: an avatar on every character, read when first needed, and the PM's own.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupAvatars(o) {
  Object.defineProperties(o, {
    peopleApply: { get: () => peopleApply, configurable: true },
    peopleFail: { get: () => peopleFail, configurable: true },
    personFor: { get: () => personFor, configurable: true },
    setPm: { get: () => setPm, configurable: true },
    stepPeople: { get: () => stepPeople, configurable: true },
  });
  const {
    $,
    ASSETS,
    PEOPLE,
    POOR,
    PPL,
    WK,
    atDoor,
    camera,
    extras,
    hashOf,
    onTrip,
    peopleLoad,
    person,
    personPlay,
    realLamp,
    realScreen,
    sitClip,
    tr,
    whileAlive,
  } = o;
  /**
   * Puts a person on every character. Runs after each build, once the avatars are loaded.
   * Nobody looks like anybody else: each character gets an avatar of its own (26 of them: skin, hair, clothes and build
   * all differ), never the PM's, and its own height and width. Only when there are more characters than avatars does
   * one come back, and then with another build and a tint. An avatar is read the first time it is needed, one per
   * timer turn, so a rebuild never blocks on reading many at once.
   */
  function peopleApply() {
    const run = ++PPL.run,
      its = [...o.agents3d, ...extras()];
    PPL.total = its.length;
    PPL.at = performance.now();
    setTimeout(o.invalidate, 2100); // the frame the hold above gives up on, if a person never arrives
    const old = PPL.kept,
      before = old.size > 0; // a first build seats everyone; later ones walk the newcomers in
    PPL.kept = new Map();
    peopleLoad().then(async () => {
      const pool = Object.keys(PEOPLE).filter((id) => id !== WK.pm && !POOR.includes(id)),
        taken = new Map(),
        names = new Map(),
        cast = its.map((it) => {
          const name = (it.data.name ?? "") + (it.data.parent ?? "") + (it.data.monitor ? "m" : ""),
            seen = names.get(name) ?? 0,
            key = name + (seen || ""), // two couriers share a name: the second is "Culi1"
            hash = (salt) => hashOf(key + salt);
          names.set(name, seen + 1);
          const from = it.data.courier ? POOR : pool; // the couriers wear only the worn, plain clothes
          let i = Math.floor(hash("") * from.length) % from.length,
            n = 0;
          while (taken.has(from[i]) && n++ < from.length) i = (i + 1) % from.length;
          const id = from[i],
            again = taken.get(id) ?? 0; // only when the characters outnumber the avatars
          taken.set(id, again + 1);
          return { it, id, again, hash, key: [key, id, again, it.data.helper ? 1 : 0].join("|") };
        });
      // only the avatars somebody wears are read, all at once
      await whileAlive(officePeople(ASSETS, [...taken.keys()]));
      let made = 0;
      for (const { it, id, again, hash, key } of cast) {
        if (run !== PPL.run) return; // rebuilt meanwhile
        // The same character in the same avatar: the person drawn before goes back on, at once, with no copy and no
        // new shaders. A rebuild then shows nobody missing, even for a frame.
        if (!old.has(key)) {
          // reading an avatar takes a while, and so does copying a few: one new avatar, or four copies, per timer turn
          if (!PPL.AV[id] || made++ % 4 === 3) await new Promise((r) => setTimeout(r));
          if (run !== PPL.run) return;
        }
        const fresh = !old.has(key);
        wear(it, id, again, hash, key, old);
        if (fresh && before && !it.data.courier && !it.data.monitor) atDoor(it)?.();
      }
    }, peopleFail);
  }
  /** Puts avatar `id` on character `it`: the person kept from the last build under `key`, or a new copy. */
  function wear(it, id, again, hash, key, old) {
    const g = it.ch.g;
    let p = old.get(key);
    old.delete(key);
    if (!p) {
      const k = it.data.helper ? 0.94 : 1,
        tall = 0.95 + hash("h") * 0.1,
        wide = 0.93 + hash("w") * 0.16;
      p = person(id, k);
      p.seatY = (1 - k * tall) * 0.765; // a shorter or taller sitter is raised or lowered so the wrists stay on the desk
      p.root.scale.set((0.01 * k * wide) / g.scale.x, (0.01 * k * tall) / g.scale.x, (0.01 * k * wide) / g.scale.x); // the rig is scaled; the person is not
      if (again || it.data.courier) {
        // a courier's clothes are faded and grimy; a second wearer of an avatar gets a tint of its own
        const tint = it.data.courier ? new THREE.Color(0x9c8f7a) : new THREE.Color().setHSL(hash("t"), 0.25, 0.72);
        p.root.traverse((ob) => {
          if (ob.isSkinnedMesh) ob.material = ob.material.map((m) => Object.assign(m.clone(), { color: tint }));
        });
      }
      p.build = [tall, wide];
    }
    p.sit = !it.inYard && !it.data.courier; // the same agent may have moved to the yard
    PPL.kept.set(key, p);
    g.add(p.root);
    g.getWorldPosition(v3p);
    p.x = v3p.x;
    p.z = v3p.z;
    p.late = 0;
    it.person = p;
    PPL.list.push(it);
    o.invalidate();
  }
  /** A person for a helper that joined without a rebuild: the same draw as peopleApply, against who is on the map now. */
  function personFor(it, then) {
    PPL.total++;
    const key = (it.data.name ?? "") + (it.data.parent ?? ""),
      hash = (salt) => hashOf(key + salt),
      taken = new Set(PPL.list.map((x) => x.person.id)),
      pool = Object.keys(PEOPLE).filter((id) => id !== WK.pm && !POOR.includes(id)),
      run = PPL.run;
    let i = Math.floor(hash("") * pool.length) % pool.length,
      n = 0;
    while (taken.has(pool[i]) && n++ < pool.length) i = (i + 1) % pool.length;
    const id = pool[i],
      again = taken.has(id) ? 1 : 0;
    whileAlive(officePeople(ASSETS, [id])).then(() => {
      if (run !== PPL.run || !o.agents3d.includes(it)) return;
      wear(it, id, again, hash, [key, id, again, 1].join("|"), new Map());
      then?.();
    }, peopleFail);
  }
  /** The avatar file is missing: the scene stays hidden and says what is missing. */
  function peopleFail() {
    PPL.ready = null;
    $("loading").textContent = tr("Thiếu bộ nhân vật (office/people/)");
    $("loading").hidden = false;
  }
  const v3p = new THREE.Vector3();
  /** Once per drawn frame: each person sits, walks or stands by what its rig is doing. Far people move at a third of the rate. */
  function stepPeople(dt, now) {
    const cam = WK.on ? WK.cam : camera;
    let i = 0;
    for (const it of PPL.list) {
      const p = it.person;
      if (!p) continue;
      if (it.realScreens && it.realSt !== it.status) {
        it.realSt = it.status;
        for (const [ob, kind] of it.realScreens) ob.material = realScreen(it.status, kind);
        if (it.realLamp) it.realLamp.material = realLamp(it.status);
      }
      i++;
      p.late += dt;
      it.ch.g.getWorldPosition(v3p);
      // nearby people move every frame, the middle distance every second frame, far ones every third
      const d2 = WK.on ? v3p.distanceToSquared(cam.position) : 1e9,
        every = d2 < 64 ? 1 : d2 < 900 ? 2 : 3;
      if ((o.frames + i) % every) continue;
      const moved = Math.hypot(v3p.x - p.x, v3p.z - p.z) / Math.max(p.late, 1e-3);
      p.x = v3p.x;
      p.z = v3p.z;
      const walking = moved > 0.4,
        jog = moved > 2.6, // the courier on an errand
        sit = p.sit && moved <= 0.4 && !onTrip(it),
        turn = Math.floor(now / 15000) + i; // a seated person changes what it does every quarter of a minute
      const a = personPlay(
        p,
        jog ? "run_neutral" : walking ? "walk_neutral" : sit ? sitClip(it.status, turn) : it.status === "busy" ? "work_table" : "idle_look_around_01",
        0.6,
      );
      a.timeScale = walking ? Math.min(1.8, Math.max(0.6, moved / ((jog ? 3.4 : 1.4) * p.k))) : 1;
      const g = it.ch.g;
      p.root.position.z = sit ? -0.1 / g.scale.x : 0;
      p.root.position.y = sit ? p.seatY / g.scale.x : 0;
      p.mixer.update(p.late);
      // typing: the hands go to the keys (in over a moment, out again when the work stops) and the fingers tap
      p.type = (p.type ?? 0) + ((sit && it.status === "busy" ? 1 : 0) - (p.type ?? 0)) * Math.min(1, p.late * 3);
      p.late = 0;
      if (p.type > 0.02) personType(it, p, now / 1000 + i * 1.7);
      personFace(it, p, now / 1000);
    }
  }
  /**
   * The face after the clip (master plan A5): the eyelids blink every few seconds, the head turns towards the player
   * standing near in walk view (yaw only, at most 50°), and the mouth and brows follow the agent's state: a small smile
   * when idle after work, raised inner brows when waiting, drawn-down brows and mouth corners when stuck. Offsets are
   * in world directions scaled by the eye distance, so they hold whatever units and bone axes the avatar uses.
   */
  const fv = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()],
    fq = [new THREE.Quaternion(), new THREE.Quaternion()],
    UP = new THREE.Vector3(0, 1, 0);
  function personFace(it, p, t) {
    if (!p.face) {
      const b = (n) => p.root.getObjectByName(`Bip01_${n}`);
      p.face = {
        head: b("Head"),
        lids: [
          [b("LEyeBlinkTop"), b("LEyeBlinkBottom")],
          [b("REyeBlinkTop"), b("REyeBlinkBottom")],
        ].filter(([a, c]) => a && c),
        mouth: [b("LMouthCorner"), b("RMouthCorner")].filter(Boolean),
        brows: [b("LInnerEyebrow"), b("RInnerEyebrow")].filter(Boolean),
        eyes: [b("LEye"), b("REye")],
        next: t + 1 + hashOf(it.data.id ?? "") * 4,
        rest: new Map(),
      };
      for (const ob of [...p.face.lids.flat(), ...p.face.mouth, ...p.face.brows]) p.face.rest.set(ob, ob.position.clone());
    }
    const F = p.face;
    if (!F.head || !F.eyes[0] || !F.eyes[1]) return;
    for (const [ob, r] of F.rest) ob.position.copy(r);
    p.root.updateMatrixWorld(true);
    const unit = F.eyes[0].getWorldPosition(fv[0]).distanceTo(F.eyes[1].getWorldPosition(fv[1])); // about 6.5 cm
    // a world-space nudge of bone `o` by `dir` × `k` eye distances
    const nudge = (ob, dir, k) => {
      ob.parent.updateWorldMatrix(true, false);
      const a = ob.getWorldPosition(fv[2]),
        b = fv[3].copy(a).addScaledVector(dir, unit * k);
      ob.position.add(ob.parent.worldToLocal(b).sub(ob.parent.worldToLocal(a)));
    };
    // blink: about 130 ms, every 2.5 to 6 s
    if (t > F.next + 0.13) F.next = t + 2.5 + Math.random() * 3.5;
    const shut = t > F.next ? Math.sin(((t - F.next) / 0.13) * Math.PI) : 0;
    if (shut > 0)
      for (const [top, bot] of F.lids) {
        top.getWorldPosition(fv[0]);
        bot.getWorldPosition(fv[1]);
        nudge(top, fv[1].sub(fv[0]).normalize(), shut * 0.16);
      }
    // expression by state
    const st = it.status,
      smile = st === "idle" ? 0.05 : 0,
      down = st === "stuck" || st === "error" ? 0.06 : 0,
      raise = st === "waiting" ? 0.05 : 0;
    for (const ob of F.mouth) nudge(ob, UP, smile - down);
    for (const ob of F.brows) nudge(ob, UP, raise - down);
    // the head turns to the player close by
    if (WK.on && !o.reduced) {
      F.head.getWorldPosition(fv[0]);
      const dx = WK.pos.x - fv[0].x,
        dz = WK.pos.z - fv[0].z,
        d = Math.hypot(dx, dz);
      F.look = (F.look ?? 0) + ((d < 3.5 && d > 0.4 ? 1 : 0) - (F.look ?? 0)) * Math.min(1, p.late + 0.05);
      if (F.look > 0.01) {
        const face = Math.atan2(fv[1].set(0, 0, 1).applyQuaternion(p.root.getWorldQuaternion(fq[0])).x, fv[1].z);
        let yaw = Math.atan2(dx, dz) - face;
        yaw = Math.atan2(Math.sin(yaw), Math.cos(yaw));
        yaw = Math.max(-0.87, Math.min(0.87, yaw)) * F.look;
        F.head.getWorldQuaternion(fq[1]);
        fq[1].premultiply(fq[0].setFromAxisAngle(UP, yaw));
        F.head.parent.getWorldQuaternion(fq[0]).invert();
        F.head.quaternion.copy(fq[0].multiply(fq[1]));
      }
    }
  }
  /** The PM's own character in people mode. */
  function setPm(id) {
    if (!PEOPLE[id] || id === WK.pm) return;
    WK.pm = id;
    store("office.pm", id);
    o.hudCard?.();
    o.walkRig = null;
    o.walkHolder.clear();
    o.build(o.T_CUR, false); // nobody else may wear the PM's character
    if (WK.on) o.walkPlayer();
  }
}
