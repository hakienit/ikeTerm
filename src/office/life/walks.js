import * as THREE from "three";

/**
 * Life in the office: agents walk over, meet up, take idle moments, and newcomers come in at the door.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupLife(o) {
  Object.defineProperties(o, {
    L: { get: () => L, configurable: true },
    atDoor: { get: () => atDoor, configurable: true },
    balls: { get: () => balls, configurable: true },
    corridorPath: { get: () => corridorPath, configurable: true },
    faceTo: { get: () => faceTo, configurable: true },
    feet: { get: () => feet, configurable: true },
    lifeBusy: { get: () => lifeBusy, configurable: true },
    meet: { get: () => meet, configurable: true },
    now: { get: () => now, configurable: true },
    onTrip: { get: () => onTrip, configurable: true },
    spots: { get: () => spots, configurable: true },
    stepLife: { get: () => stepLife, configurable: true },
    talk: { get: () => talk, configurable: true },
    trips: { get: () => trips, configurable: true },
    walk: { get: () => walk, configurable: true },
    walkOn: {
      get: () => walkOn,
      set: (v) => {
        walkOn = v;
      },
      configurable: true,
    },
  });
  const { WK, label, later, linkEvent, scene, sfx, tr } = o;
  // Agents in different rooms walk over through the corridor to talk; agents in one room turn to each other and talk
  // in place. Idle agents now and then get coffee, pet the cat, chat on the sofa or play ping-pong in the yard; yard
  // agents stroll. Walking can be switched off ("Đi lại"); then everything happens in place. Only moving agents animate.
  const spots = new Map(),
    trips = [],
    balls = [];
  let walkOn = true;
  const now = () => performance.now() / 1000,
    SPEED = 5,
    CORRIDOR_Z = 1.2;
  const feet = (it) => it.group.localToWorld(it.ch.g.position.clone().setY(0));
  const home = (it) => it.group.localToWorld(new THREE.Vector3());
  const onTrip = (it) => trips.some((t2) => t2.it === it);
  function talk(it, text, ms = 3000) {
    if (it.talkS) it.hud.remove(it.talkS);
    const sp = label(text, { kind: "say", size: 0.3, plate: "rgba(255,255,255,.96)", color: "#1a1020", edge: "rgba(0,0,0,.2)" });
    sp.position.set(0, it.data.helper ? 1.75 : 2.75, 0);
    it.hud.add(sp);
    it.talkS = sp;
    it.talkUntil = now() + ms / 1000;
    o.invalidate();
  }
  function faceTo(it, pt, sec = 3.5) {
    it.face = pt.clone();
    it.faceUntil = now() + sec;
    o.invalidate();
  }
  /**
   * Walks `it` through world points; at the end `arrive()` returns how long to stay; then it walks home unless `stay`.
   * `hurry` jogs at twice the pace (the courier on an errand). Nobody rides anything: these maps are indoors, with no
   * street or lane for a vehicle (user, 2026-11-19).
   */
  function walk(it, pts, arrive, { stay = false, via, hurry = false } = {}) {
    if (onTrip(it)) return;
    trips.push({ it, pts: [...pts], arrive, stay, via, hurry, phase: "go", until: 0 });
    o.invalidate();
  }
  /**
   * A newcomer (a new agent, subagent or task) starts at the lobby door, where the courier waits, and walks to its seat
   * along the corridor instead of appearing there. `go` starts the walk; until then it waits at the door.
   */
  function atDoor(it) {
    const door = o.courier?.home;
    if (!door || !walkOn || o.reduced) return null;
    it.ch.g.position.copy(it.group.worldToLocal(door.clone())).setY(0);
    it.hud.position.set(it.ch.g.position.x, 0, it.ch.g.position.z);
    o.invalidate();
    return () => walk(it, corridorPath(door, home(it)), () => ((it.ch.g.rotation.y = 0), 0), { stay: true });
  }
  function corridorPath(from, to) {
    return [new THREE.Vector3(from.x, 0, CORRIDOR_Z), new THREE.Vector3(to.x, 0, CORRIDOR_Z), to];
  }
  function stepLife(dt) {
    const t2 = now();
    for (const tp of [...trips]) {
      const { it } = tp,
        ch = it.ch.g;
      if (tp.phase === "stay") {
        if (t2 < tp.until) continue;
        if (tp.stay) {
          trips.splice(trips.indexOf(tp), 1);
          continue;
        }
        tp.phase = "back";
        tp.pts = tp.back;
      }
      let step = o.reduced ? 1e9 : SPEED * 0.36 * (tp.hurry ? 2 : 1) * dt; // 1.8 units a second walking, 3.6 jogging
      while (tp.pts.length && step > 0) {
        const target = it.group.worldToLocal(tp.pts[0].clone());
        target.y = 0;
        const d = target.clone().sub(ch.position.clone().setY(0)),
          len = d.length();
        if (len > 1e-3) ch.rotation.y = Math.atan2(d.x, d.z);
        if (len <= step) {
          ch.position.x = target.x;
          ch.position.z = target.z;
          step -= len;
          tp.pts.shift();
        } else {
          ch.position.addScaledVector(d.normalize(), step);
          step = 0;
        }
      }
      if (WK.on) o.walkYield(it, ch);

      it.hud.position.set(ch.position.x, 0, ch.position.z);
      if (tp.pts.length) continue;
      if (tp.phase === "go") {
        tp.phase = "stay";
        tp.until = t2 + (tp.arrive?.() ?? 0);
        tp.back = [...(tp.via ?? []).slice().reverse(), home(it)];
      } else {
        ch.rotation.y = 0;
        trips.splice(trips.indexOf(tp), 1);
      }
    }
    for (const it of [...o.agents3d, ...o.extras()]) {
      if (it.talkS && t2 > it.talkUntil) {
        it.hud.remove(it.talkS);
        it.talkS = null;
      }
      if (it.face && t2 < it.faceUntil) {
        const p = it.group.worldToLocal(it.face.clone()).sub(it.ch.g.position);
        it.ch.g.rotation.y = Math.atan2(p.x, p.z);
      } else if (it.face) {
        it.face = null;
        if (!onTrip(it)) it.ch.g.rotation.y = 0;
      }
    }
    for (const b of [...balls]) {
      const k = (t2 - b.born) / 0.7,
        i = Math.floor(k),
        f = k - i,
        [p, q] = i % 2 ? [b.b, b.a] : [b.a, b.b];
      b.mesh.position.lerpVectors(p, q, f);
      b.mesh.position.y = b.y + Math.sin(f * Math.PI) * 0.5;
      if (t2 > b.until) {
        scene.remove(b.mesh);
        balls.splice(balls.indexOf(b), 1);
      }
    }
  }
  const lifeBusy = () => trips.length > 0 || balls.length > 0 || [...o.agents3d, ...o.extras()].some((it) => it.talkS || it.face);
  const L = (k) => tr(k);
  /** One agent talks to another: walk over if they sit in different rooms and walking is on, else turn and talk in place. */
  /** One agent talks to another. Same worktree: they turn and talk in place. Same room (project), other worktree: the main
   * agent walks over. Other room: the courier carries the message there and the answer back. Walking off: all in place. */
  function meet(a, b, lineA, lineB, kind = "message") {
    if (!a || !b) return;
    const exchange = () => {
      faceTo(a, feet(b), 3.5);
      faceTo(b, feet(a), 3.5);
      talk(a, L(lineA));
      later(() => {
        talk(b, L(lineB));
        sfx("pop");
      }, 1100);
      return 3.4;
    };
    if (!walkOn || (a.data.branch === b.data.branch && a.room === b.room)) {
      if (onTrip(a) || onTrip(b)) return;
      exchange();
      linkEvent(a.group, b.group, kind);
      return;
    }
    if (a.room === b.room) {
      if (a.data.helper) a = o.agents3d.find((x) => x.data.name === a.data.parent && !x.data.helper); // only main agents walk
      if (!a || onTrip(a) || onTrip(b)) return;
      walk(a, [home(b).add(new THREE.Vector3(1.15, 0, 0.35))], exchange);
      return;
    }
    o.courierJob(a, b, L(lineA), L(lineB));
  }
}
