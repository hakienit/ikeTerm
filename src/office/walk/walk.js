import * as THREE from "three";
import { officePeople } from "../catalog.js";
import { store } from "../util.js";
import { ROLES, roleOf } from "../game/role.js";

/**
 * Walk view: its state, the quality steps, and the player's own person.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupWalk(o) {
  Object.defineProperties(o, {
    PR: { get: () => PR, configurable: true },
    REACH: { get: () => REACH, configurable: true },
    RUN_V: { get: () => RUN_V, configurable: true },
    WALK_V: { get: () => WALK_V, configurable: true },
    walkHolder: { get: () => walkHolder, configurable: true },
    walkPlayer: { get: () => walkPlayer, configurable: true },
    setRole: { get: () => setRole, configurable: true },
    walkQuality: { get: () => walkQuality, configurable: true },
    walkRig: {
      get: () => walkRig,
      set: (v) => {
        walkRig = v;
      },
      configurable: true,
    },
    walkWake: { get: () => walkWake, configurable: true },
  });
  const { ASSETS, PEOPLE, PPL, WK, label, moon, peopleLoad, person, personClip, resize, whileAlive } = o;
  const WALK_V = 3.2,
    RUN_V = 7.5,
    PR = 0.38, // player radius
    REACH = 2.6;
  Object.assign(WK, {
    pos: new THREE.Vector3(),
    vel: new THREE.Vector3(),
    yaw: 0, // where the body faces
    camYaw: Math.PI, // where the camera looks: 0 is -z
    pitch: 0.38,
    dist: 9, // the camera sits 0.62 of it behind the shoulder: 5.6 m, room and people in view (user, 2026-11-23)
    cur: 9,
    speed: 0,
    keys: {},
    until: 0, // keep drawing every frame until this time (mouse look, coasting to a stop)
    solids: [],
    bounds: null,
    near: null,
    placed: false,
    fly: false, // free fly: the camera leaves the body and passes through everything
    flyPos: new THREE.Vector3(),
    y: 0, // the height of the floor under the player: 0, a deck, or part of the way up the stairs
    pinned: 0, // seconds a movement key has been held without moving
    next: -1,
  });
  const walkMoving = () =>
    WK.keys.w ||
    WK.keys.a ||
    WK.keys.s ||
    WK.keys.d ||
    WK.keys.arrowup ||
    WK.keys.arrowdown ||
    WK.keys.arrowleft ||
    WK.keys.arrowright ||
    (WK.fly && (WK.keys[" "] || WK.keys.c));
  WK.live = () => WK.on && (walkMoving() || !!WK.intro || performance.now() < WK.until);
  const walkWake = (ms = 400) => {
    WK.until = performance.now() + ms;
    o.invalidate();
  };

  // Quality steps down by itself (spec 7.3). First level 0 goes "thin": every effect stays, at one pixel per screen
  // point (at 2× the effects alone took the city from 60 frames a second to 25, measured 2026-11-24). Level 1 draws
  // the plain scene; level 2 also draws walk view at 30 frames per second. Down after one second of long frames; up again after `wait` of short work, and the wait doubles
  // each time a step up is undone at once, so a slow machine settles instead of flickering between levels.
  Object.assign(WK.q, { ema: 16, work: 2, slow: 0, calm: 0, last: 0, wait: 20000, upAt: -1e9 });
  const rung = (level, thin) => (level === 0 && !thin ? -1 : level);
  function walkSetQuality(level, thin = true) {
    const q = WK.q;
    if (rung(level, thin) < rung(q.level, q.thin)) q.upAt = performance.now();
    else if (performance.now() - q.upAt < 10000) q.wait = Math.min(q.wait * 2, 300000); // the step up did not hold
    q.level = level;
    q.thin = thin;
    q.slow = q.calm = 0;
    q.ema = 16;
    q.work = Math.min(q.work, 6);
    moon.castShadow = level <= (q.floor ?? 0); // off only when a slow machine steps below its floor
    resize();
    o.walkUi.dataset.q = level || "";
  }
  /** Once per drawn frame in walk view: `work` is the time this frame's script took. */
  function walkQuality(now, work) {
    const q = WK.q,
      gap = now - q.last;
    q.last = now;
    if (!WK.live() || gap > 250) return; // not drawing continuously, or the tab was away
    q.ema += (gap - q.ema) * 0.1;
    q.work += (work - q.work) * 0.1; // averaged: one long frame (a collection, a label layout) is not a slow machine
    // long frames while uncapped, or script that alone eats most of a frame
    // a one-off hitch (the city being built, the riders baked) is not a slow machine: it is not counted
    q.slow = performance.now() > (q.grace ?? 0) && ((q.level < 2 && q.ema > 24) || q.work > 14) ? q.slow + gap : 0;
    q.calm = q.work < 6 && (q.level === 2 || q.ema < 19) ? q.calm + gap : 0;
    if (q.slow > 1000 && q.level < 2) walkSetQuality(q.level === 0 && !q.thin ? 0 : q.level + 1);
    else if (q.calm > q.wait && q.level > (q.floor ?? 0)) walkSetQuality(q.level - 1);
    else if (q.calm > q.wait && q.level === 0 && q.thin) walkSetQuality(0, false);
  }

  // ---------- walk view: the player ----------
  // The player: the PM's own person, never an agent's look.
  const walkHolder = new THREE.Group();
  let walkRig = null;
  function walkPlayer() {
    if (walkRig) return;
    const shadow = o.M(
      o.G.disc,
      o.glow(0x000000, { transparent: true, opacity: 0.28, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }),
      [0, 0.03, 0],
      [0.55, 0.55, 1],
      [-Math.PI / 2, 0, 0],
    );
    WK.role ??= roleOf(store);
    const tag = label(`${o.tr("Bạn")} · ${ROLES[WK.role]}`, { kind: "staff", size: 0.3, color: "#14110f", plate: "#ffd9a8", edge: "#ffd9a8" });
    WK.pm ??= PEOPLE[store("office.pm")] ? store("office.pm") : "Business_Male_07";
    if (!PPL.loaded || !window.WALK?.fbx[WK.pm])
      return void peopleLoad()
        .then(() => whileAlive(officePeople(ASSETS, [WK.pm])))
        .then(
          () => WK.on && walkPlayer(),
          () => {},
        );
    const p = person(WK.pm);
    for (const n of ["idle_neutral_01", "walk_neutral", "run_neutral", "jump_loop"]) {
      p.act[n] = p.mixer.clipAction(personClip(n, p.restY));
      p.act[n].play();
      p.act[n].setEffectiveWeight(n === "idle_neutral_01" ? 1 : 0);
    }
    p.cur = "idle_neutral_01";
    walkRig = { g: p.root, human: p };
    shadow.scale.set(0.4, 0.4, 1);
    tag.position.set(0, 2.05, 0);
    walkHolder.add(p.root, shadow, tag);
  }
  /** The player's role (master plan G2): kept, shown on the HUD and over the player; the start follows it. */
  function setRole(id) {
    if (!ROLES[id]) return;
    WK.role = id;
    store("office.role", id);
    o.roleSel && (o.roleSel.value = id);
    o.hudCard?.();
    walkRig = null;
    walkHolder.clear();
    if (WK.on) walkPlayer();
  }
}
