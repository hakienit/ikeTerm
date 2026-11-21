import * as THREE from "three";

/**
 * The couriers: one character in the lobby and one in the Monitor room that carry messages between rooms.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupCourier(o) {
  Object.defineProperties(o, {
    courier: {
      get: () => courier,
      set: (v) => {
        courier = v;
      },
      configurable: true,
    },
    courierJob: { get: () => courierJob, configurable: true },
    extras: { get: () => extras, configurable: true },
    makeCourier: { get: () => makeCourier, configurable: true },
    mcourier: {
      get: () => mcourier,
      set: (v) => {
        mcourier = v;
      },
      configurable: true,
    },
    watchers: {
      get: () => watchers,
      set: (v) => {
        watchers = v;
      },
      configurable: true,
    },
  });
  const { L, PACKET, WK, balls, carrier, corridorPath, every, faceTo, feet, label, later, now, onDoc, onTrip, scene, sfx, spots, talk, tr, walk } = o;
  let courier = null,
    mcourier = null,
    watchers = [];
  const extras = () => [courier, mcourier, ...watchers].filter(Boolean);
  /** A runner: orange cap in the lobby, blue cap in the Monitor room. Both are named Culi; their tags (like the watchers') are "staff", not "agent". */
  function makeCourier(T, R, x, z, ob = {}) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    R.add(g);
    const it = { data: { name: tr(ob.name ?? "Culi"), helper: false, courier: true }, group: g, hud: new THREE.Group(), k: 0.9, status: "idle", jobs: [] };
    g.add(it.hud);
    it.ch = carrier(1);
    g.add(it.ch.g);
    const nl = label(tr(ob.name ?? "Culi"), { kind: "staff", size: 0.26, color: "#1a1020", plate: ob.plate ?? "rgba(245,165,36,.95)", edge: "rgba(0,0,0,.3)" });
    nl.position.set(0, 1.9, 0);
    it.hud.add(nl);
    it.home = g.localToWorld(new THREE.Vector3());
    return it;
  }
  /** Queues a delivery: jog to `from`, take the message, jog to `to`, hand it over, bring the answer back, jog home. */
  function courierJob(from, to, ask, answer, c = courier) {
    if (!c) return;
    c.jobs.push({ from, to, ask, answer });
    if (c.jobs.length > 6) c.jobs.shift();
    runCourier(c);
  }
  function runCourier(c) {
    if (!c || c.job || !c.jobs.length) return;
    const job = (c.job = c.jobs.shift());
    const leg = (target, arrive, next) =>
      walk(
        c,
        corridorPath(feet(c), target),
        () => {
          const d = arrive();
          later(next, d * 1000 + 60);
          return d;
        },
        { stay: true, hurry: true },
      );
    const beside = (who) => feet(who).add(new THREE.Vector3(-1.0, 0, 0.5));
    leg(
      beside(job.from),
      () => {
        faceTo(c, feet(job.from), 2);
        faceTo(job.from, feet(c), 2);
        talk(job.from, job.ask, 2200);
        talk(c, "📨", 1500);
        sfx("pop");
        return 1.6;
      },
      () =>
        leg(
          beside(job.to),
          () => {
            faceTo(c, feet(job.to), 3);
            faceTo(job.to, feet(c), 3);
            talk(c, job.ask, 2200);
            later(() => {
              talk(job.to, job.answer, 2400);
              sfx("pop");
            }, 1100);
            return 2.8;
          },
          () =>
            leg(
              beside(job.from),
              () => {
                faceTo(c, feet(job.from), 2);
                talk(c, job.answer, 2200);
                sfx("deliver");
                return 1.8;
              },
              () =>
                walk(
                  c,
                  corridorPath(feet(c), c.home),
                  () => {
                    c.job = null;
                    c.ch.g.rotation.y = 0;
                    later(() => runCourier(c), 300);
                    return 0.1;
                  },
                  { stay: true, hurry: true },
                ),
            ),
        ),
    );
  }
  const LINES = {
    dispatch: [
      ["Viết test cho phần này nhé", "Ok, làm ngay!"],
      ["Đọc giúp tôi module auth", "Để em xem"],
    ],
    result: [
      ["Xong rồi ✓ 12 test pass", "Tuyệt, cảm ơn!"],
      ["Tìm ra lỗi rồi!", "Gửi tôi chi tiết nhé"],
    ],
    message: [
      ["API leave đổi field à?", "Đúng, xem MR !214"],
      ["Branch main mới chưa?", "Vừa merge xong"],
      ["Cho mượn port 3000?", "Lấy 3001 nhé"],
    ],
    idle: ["☕ Cà phê thôi", "Mèo ơi ♥", "Duỗi người~", "Hết việc rồi!"],
  };
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
  // Idle life is for someone watching: a minute after the last input it stops, so an Office left open does not draw
  // at 30 fps for nothing (a quarter of a core in the built app). Busy agents still animate; any input brings life back.
  WK.input = performance.now();
  for (const type of ["pointermove", "pointerdown", "wheel", "keydown"]) onDoc(type, () => (WK.input = performance.now()), { passive: true });
  function idleMoment() {
    if (document.hidden || o.t < 0 || performance.now() - WK.input > 60_000) return;
    // Yard sessions stroll in the yard only (below): the yard has no coffee bar, cat or sofa to walk to.
    const free = o.agents3d.filter((it) => !it.data.helper && !it.inYard && it.status === "idle" && !onTrip(it) && o.selected !== it && !it.data.exited);
    const yardFree = o.agents3d.filter((it) => it.inYard && !onTrip(it) && o.selected !== it);
    const ys = spots.get("yard");
    if (o.walkOn && ys && yardFree.length && Math.random() < 0.5) {
      const it = pick(yardFree),
        [p, q] = ys.box,
        to = new THREE.Vector3(p.x + Math.random() * (q.x - p.x), 0, p.z + Math.random() * (q.z - p.z));
      walk(it, [to], () => 0.1, { stay: true });
      return;
    }
    if (!free.length) return;
    const it = pick(free),
      sp = spots.get(it.room),
      r = Math.random();
    if (!o.walkOn || !sp) {
      talk(it, L(pick(LINES.idle)), 1800);
      return;
    }
    const mates = free.filter((x) => x !== it && x.room === it.room);
    if (r < 0.25)
      walk(it, [sp.coffee], () => {
        talk(it, L("☕ Cà phê thôi"));
        faceTo(it, sp.coffee.clone().add(new THREE.Vector3(0, 0, -1)), 2.5);
        return 2.6;
      });
    else if (r < 0.5)
      walk(it, [sp.cat], () => {
        talk(it, L("Mèo ơi ♥"));
        sp.catObj.position.y = 0.12;
        later(() => {
          sp.catObj.position.y = 0;
          o.invalidate();
        }, 900);
        return 2.8;
      });
    else if (r < 0.7 && mates.length) {
      const m = pick(mates);
      walk(it, [sp.sofa[0]], () => {
        faceTo(it, sp.sofa[1], 4);
        talk(it, L("Trưa nay ăn gì?"));
        return 4.2;
      });
      walk(m, [sp.sofa[1]], () => {
        faceTo(m, sp.sofa[0], 4);
        later(() => talk(m, L("Phở nhé 🍜")), 900);
        return 4.2;
      });
    } else if (r < 0.85 && ys) {
      const others = free.filter((x) => x !== it);
      if (!others.length) return;
      const m = pick(others),
        [pa, pb] = ys.pingpong;
      let ready = 0;
      const go = () => {
        if (++ready < 2) return 7;
        faceTo(it, pb, 6.5);
        faceTo(m, pa, 6.5);
        talk(it, L("Làm ván bóng bàn!"), 2000);
        const ball = new THREE.Mesh(PACKET, new THREE.MeshBasicMaterial({ color: 0xffffff }));
        ball.scale.setScalar(0.4);
        scene.add(ball);
        balls.push({ mesh: ball, a: pa.clone(), b: pb.clone(), y: ys.pingY, born: now(), until: now() + 6 });
        return 6.5;
      };
      const pathA = corridorPath(feet(it), pa),
        pathB = corridorPath(feet(m), pb);
      walk(it, pathA, go, { via: pathA.slice(0, 2) });
      walk(m, pathB, go, { via: pathB.slice(0, 2) });
    } else {
      talk(it, L("Duỗi người~"), 1800);
    }
  }
  every(idleMoment, 3500);
}
