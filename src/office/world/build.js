import * as THREE from "three";
import { activeMaps } from "../catalog.js";
import { store } from "../util.js";

/**
 * Building the world: a map's layout, rooms, desks and characters, rebuilt on a theme or map change.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupBuild(o) {
  Object.defineProperties(o, {
    T_CUR: {
      get: () => T_CUR,
      set: (v) => {
        T_CUR = v;
      },
      configurable: true,
    },
    agents3d: {
      get: () => agents3d,
      set: (v) => {
        agents3d = v;
      },
      configurable: true,
    },
    build: { get: () => build, configurable: true },
    freeDesks: {
      get: () => freeDesks,
      set: (v) => {
        freeDesks = v;
      },
      configurable: true,
    },
    lights: {
      get: () => lights,
      set: (v) => {
        lights = v;
      },
      configurable: true,
    },
    pickable: {
      get: () => pickable,
      set: (v) => {
        pickable = v;
      },
      configurable: true,
    },
    roomCenters: {
      get: () => roomCenters,
      set: (v) => {
        roomCenters = v;
      },
      configurable: true,
    },
    sized: {
      get: () => sized,
      set: (v) => {
        sized = v;
      },
      configurable: true,
    },
    world: {
      get: () => world,
      set: (v) => {
        world = v;
      },
      configurable: true,
    },
  });
  const {
    $,
    C,
    C0,
    DIR,
    SHARED,
    WK,
    applyStatus,
    camera,
    canvas,
    floorTex,
    glassTex,
    hemi,
    kitProp,
    label,
    labelsEl,
    renderer,
    rugTex,
    scene,
    stale,
    tr,
    wallTex,
  } = o;
  let sized = false,
    world = null,
    agents3d = [],
    freeDesks = [],
    pickable = [],
    lights = [],
    roomCenters = [];
  let T_CUR = null;
  function build(T, refit = true) {
    T_CUR = T;
    if (world) {
      // A world that was never drawn (the view is hidden) holds no shader the next one needs: free the older one now,
      // so hidden rebuilds cannot pile up.
      o.disposeStale();
      // the people are kept for the next build (peopleApply): take them off before the old world is freed
      for (const p of o.PPL.kept.values()) p.root.removeFromParent();
      scene.remove(world);
      world.traverse((ob) => {
        if (ob.isCSS2DObject) ob.element.remove(); // removing a parent does not remove its labels
        if (ob.geometry && !SHARED.has(ob.geometry)) stale.push(ob.geometry);
        for (const m of [ob.material].flat().filter(Boolean)) if (!SHARED.has(m)) stale.push(m);
      });
    }
    world = new THREE.Group();
    scene.add(world);
    for (const el of o.pins.values()) el.remove();
    o.pins.clear(); // agents are rebuilt, so their pins and links are too
    for (const l of [...o.links]) o.dropLink(l);
    o.anchors.clear();
    o.spots.clear();
    o.trips.length = 0;
    o.balls.length = 0;
    agents3d = [];
    freeDesks = [];
    pickable = [];
    lights = [];
    roomCenters = [];
    o.seed = 11;
    scene.background = new THREE.Color(T.sky);
    scene.fog = new THREE.Fog(T.sky, 60, 110);
    renderer.toneMappingExposure = T.exposure;
    hemi.color.setHex(T.hemi[0]);
    hemi.groundColor.setHex(T.hemi[1]);
    for (const [k, v] of Object.entries(T.ui)) o.root.style.setProperty(k, v);
    // Text on the accent colour: dark on a light accent (Ink Mono's is white), white otherwise.
    {
      const c = new THREE.Color(T.ui["--acc"]),
        l = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
      o.root.style.setProperty("--accfg", l > 0.45 ? "#111111" : "#ffffff");
    }
    o.FONT = T.font;
    Object.assign(C, T.status ?? C0);
    o.root.style.setProperty("--font-display", `"${T.font}", system-ui, sans-serif`);
    o.root.style.setProperty("--font-brand", `"${T.font}", system-ui, sans-serif`);
    for (const [k, v] of Object.entries({ "--busy": C.busy, "--waiting": C.waiting, "--shell": C.shell, "--error": C.stuck, "--idle": C.idle }))
      o.root.style.setProperty(k, "#" + v.toString(16).padStart(6, "0"));
    const glassMap = glassTex(),
      wallMap = wallTex(T.wall[1]),
      rugMap = rugTex(T.rug);
    // Office: one big room per project, one corner per worktree, one desk per agent session in that corner.
    const GAP = 2.4,
      PAD = 0.7,
      CD = 7.4,
      LOUNGE = 3.4;
    const plans = o.projects.map((proj) => {
      const cols = proj.worktrees.length > 1 ? 2 : 1,
        rows = Math.ceil(proj.worktrees.length / cols);
      const cw = proj.worktrees.map((w) => Math.max(7.2, w.agents.length * 4.4 + 1));
      const colW = [...Array(cols)].map((_, c) => Math.max(...cw.filter((_, i) => i % cols === c)));
      const W = colW.reduce((a, b) => a + b, 0) + (cols + 1) * PAD,
        D = rows * CD + (rows + 1) * PAD + LOUNGE;
      const corners = proj.worktrees.map((wt, i) => {
        const c = i % cols,
          r = Math.floor(i / cols);
        const x = -W / 2 + PAD + colW.slice(0, c).reduce((a, b) => a + b, 0) + c * PAD + colW[c] / 2;
        return { wt, x, z: -D / 2 + PAD + r * (CD + PAD) + CD / 2, w: colW[c] };
      });
      return { proj, W, D, corners };
    });
    // One office floor, left to right: lobby, project rooms, Monitor room, on one slab with a corridor in front.
    const LW = 10,
      LD = 9,
      st = o.stationSize(),
      maxD = Math.max(LD, st.SD, ...plans.map((p) => p.D));
    const rowW = LW + plans.reduce((a, p) => a + p.W, 0) + st.SW + GAP * (plans.length + 1),
      YD = 6;
    // The map contract (spec 5.2): the map decides where things stand and draws its own shell; the code below draws what
    // every map shares (lobby, project rooms with their worktree corners, Monitor room, yard) at the places it returns.
    const asked = new URLSearchParams(location.hash.slice(1)).get("map"), // the preview and the map shots name any map
      on = activeMaps();
    WK.map ??= asked || store("office.map");
    if (!o.MAPS[WK.map] || (WK.map !== asked && !on.includes(WK.map))) ((WK.map = on[0]), (WK.respawn = true));
    WK.zones = [];
    WK.roofs = []; // roofs shown only in walk view (a map's own)
    WK.reception = null; // set by a map with a reception desk
    WK.pmSpawn = null;
    const LAY = (WK.lay = o.MAPS[WK.map].layout({ T, plans, LW, LD, st, GAP, YD, maxD, rowW, glassMap }));
    DIR.set(...(LAY.dir ?? [1, 0.95, 1.1])).normalize(); // a tall map looks from lower down, into its floors
    // a map over a wide ground seen low (a sea of cloud) draws what lies nearer than the camera too: below zero, an
    // orthographic view keeps it, where the default near plane cut the ground off at the bottom of the overview
    camera.near = LAY.near ?? 0.1;
    camera.updateProjectionMatrix();
    if (!LAY.open) {
      world.add(
        o.M(o.G.box, o.toon(new THREE.Color(T.wall[0]).multiplyScalar(0.55).getHex()), [0, -0.16, -maxD / 2 + GAP / 2], [rowW + 1.2, 0.2, maxD + GAP + 0.6]),
      );
      world.add(o.M(o.G.box, o.toon(new THREE.Color(T.rug[0]).multiplyScalar(0.7).getHex()), [0, -0.05, GAP / 2], [rowW, 0.1, GAP - 0.2]));
      world.add(o.M(o.G.box, o.glow(new THREE.Color(T.ui["--acc"]).getHex(), { transparent: true, opacity: 0.5 }), [0, 0.006, GAP / 2], [rowW, 0.01, 0.06]));
    }
    let cx = -rowW / 2,
      look = 0;
    (LAY.lobby ?? o.buildLobby)(T, LAY.lobbyX, LW, LAY.lobbyD ?? LD);
    cx += LW + GAP;
    for (const plan of LAY.rooms ? [] : plans) {
      const { proj, W, D } = plan;
      const R = new THREE.Group();
      R.position.set(LAY.room(plan).x, 0, LAY.room(plan).z);
      world.add(R);
      cx += W + GAP;
      roomCenters.push({ name: proj.name, pos: R.position.clone().add(new THREE.Vector3(0, 0.6, 0)), zoom: Math.min(1.5, 30 / Math.max(W, D)) });
      WK.zones.push({ name: proj.name, x0: R.position.x - W / 2, z0: R.position.z - D / 2, x1: R.position.x + W / 2, z1: R.position.z + D / 2 });
      if (!WK.lay.open) R.add(o.M(o.G.box, o.toon(0xffffff, { map: floorTex(T.floor, [W / 2, D / 2]) }), [0, -0.1, 0], [W, 0.2, D]));
      for (const [x, z, sx, sz] of [
        [0, D / 2, W, 0.12],
        [W / 2, 0, 0.12, D],
      ])
        R.add(o.M(o.G.box, o.toon(T.trim), [x, 0.03, z], [sx, 0.1, sz]));
      if (!LAY.open) {
        // back wall full height, left wall low so the room stays open to the camera
        R.add(o.M(o.G.box, o.toon(T.wall[0], { map: wallMap }), [0, 1.7, -D / 2], [W, 3.6, 0.25]));
        R.add(o.M(o.G.box, o.toon(T.wall[0], { map: wallMap }), [-W / 2, 0.45, 0], [0.25, 0.9, D]));
        R.add(o.M(o.G.box, o.toon(T.trim), [0, 3.55, -D / 2 + 0.05], [W, 0.12, 0.35]));
        R.add(o.M(o.G.box, o.toon(T.trim), [-W / 2, 0.92, 0], [0.35, 0.06, D]));
        const nWin = Math.max(2, Math.floor(W / 4.2));
        for (let k = 0; k < nWin; k++) {
          const wx = -W / 2 + ((k + 0.5) * W) / nWin;
          const w = o.realWindow();
          w.position.set(wx, 0.9, -D / 2 + 0.14);
          R.add(w);
        }
        for (let k = 0; k <= nWin; k++)
          R.add(
            o.M(
              o.G.cyl,
              o.toon(T.wall[0]),
              [Math.min(W / 2 - 0.25, Math.max(-W / 2 + 0.25, -W / 2 + (k * W) / nWin)), 1.7, -D / 2 + 0.25],
              [0.18, 3.4, 0.18],
              [0, 0, 0],
              0.04,
            ),
          );
        for (let pz = -D / 2 + 2.5; pz < D / 2; pz += 4) R.add(o.M(o.G.cyl, o.toon(T.wall[0]), [-W / 2, 0.75, pz], [0.2, 1.5, 0.2], [0, 0, 0], 0.04));
      }
      const pl = new THREE.PointLight(T.light, 14, Math.max(W, D) * 0.9, 1.4);
      pl.position.set(0, 3.2, 0);
      R.add(pl);
      lights.push(pl);
      const rl = label(proj.name, {
        kind: "room",
        color: T.ui["--gold"],
        size: 0.7,
        plate: T.ui["--card"] + "dd",
        edge: T.ui["--gold"] + "88",
        font: `800 44px "${o.FONT}", sans-serif`,
      });
      rl.position.set(0, 4.3, -D / 2);
      R.add(rl);
      // lounge along the front
      const lz = D / 2 - LOUNGE / 2;
      R.add(o.M(o.G.disc, o.toon(0xffffff, { map: rugMap }), [0, 0.012, lz], [1.5, 1.5, 1], [-Math.PI / 2, 0, 0]));
      const sofa = new THREE.Group();
      sofa.position.set(0, 0, lz + 1.0);
      R.add(sofa);
      sofa.add(o.M(o.G.box, o.toon(new THREE.Color(T.rug[0]).getHex()), [0, 0.22, 0], [2.0, 0.3, 0.6], [0, 0, 0], 0.03));
      sofa.add(o.M(o.G.box, o.toon(new THREE.Color(T.rug[0]).getHex()), [0, 0.5, 0.25], [2.0, 0.5, 0.15], [0, 0, 0], 0.03));
      R.add(o.M(o.G.cyl, o.toon(T.wood[0]), [0, 0.25, lz], [0.4, 0.05, 0.4], [0, 0, 0], 0.06));
      R.add(o.M(o.G.cyl, o.toon(T.wood[1]), [0, 0.12, lz], [0.06, 0.25, 0.06]));
      const lp = o.realFloorLamp();
      lp.position.set(1.6, 0, lz + 1.0);
      R.add(lp);
      const d1 = o.realPlant();
      d1.position.set(-W / 2 + 0.8, 0, lz);
      R.add(d1);
      for (const px of [-2.4, 2.6, W / 2 - 0.7]) {
        const p = o.realPlant();
        p.position.set(px, 0, lz + 0.6);
        R.add(p);
      }
      // scenery that idle agents visit: a coffee bar, a cat on the rug, beanbags, a wall clock
      const cb = kitProp(T, "bar");
      cb.position.set(W / 2 - 2.4, 0, lz - 0.4);
      R.add(cb);
      const cat = kitProp(T, "pet");
      cat.position.set(-0.9, 0, lz - 0.5);
      R.add(cat);
      for (const bx of [-W / 2 + 2.4, -W / 2 + 3.4]) {
        const st = kitProp(T, "seat");
        st.position.set(bx, 0, lz + 0.6);
        R.add(st);
      }
      if (!LAY.open) {
        const wb = o.whiteboard(look);
        wb.position.set(W / 4, 1.9, -D / 2 + 0.16);
        R.add(wb);
        const clock = new THREE.Group();
        clock.position.set(-W / 4, 2.7, -D / 2 + 0.14);
        R.add(clock);
        clock.add(
          o.M(o.G.cyl, o.toon(0xffffff), [0, 0, 0], [0.32, 0.05, 0.32], [Math.PI / 2, 0, 0], 0.08),
          o.M(o.G.box, o.toon(0x222222), [0, 0.09, 0.03], [0.03, 0.2, 0.01]),
          o.M(o.G.box, o.toon(0x222222), [0.06, 0, 0.03], [0.14, 0.03, 0.01]),
        );
        // along the back wall: bookshelves and a printer; by the side wall: a water cooler and a tall plant
        for (const bx of [-W / 2 + 1.4, W / 2 - 1.4]) {
          const bs = o.realShelf();
          bs.position.set(bx, 0, -D / 2 + 0.4);
          R.add(bs);
        }
        const pr = kitProp(T, "corner");
        pr.position.set(W / 2 - 3.2, 0, -D / 2 + 0.5);
        R.add(pr);
        const wc = kitProp(T, "tall");
        wc.position.set(-W / 2 + 0.6, 0, lz - 1.6);
        R.add(wc);
        const tall = o.realPlant();
        tall.scale.setScalar(1.8);
        tall.position.set(W / 2 - 0.6, 0, -D / 2 + 0.7);
        R.add(tall);
      }
      const at = (x, z) => R.position.clone().add(new THREE.Vector3(x, 0, z));
      o.spots.set(proj.name, { coffee: at(W / 2 - 2.4, lz + 0.3), cat: at(-0.9, lz - 0.05), catObj: cat, sofa: [at(-0.7, lz + 0.4), at(0.7, lz + 0.4)] });
      for (const c of plan.corners) {
        c.wt.agents.forEach((a) => (a.room = proj.name));
        buildCorner(T, R, c, look++);
        look += 3;
      }
    }
    LAY.rooms?.(); // a map with rooms of its own kind draws them here, instead of the loop above
    o.buildStation(T, LAY.stationX, { ...st, SD: LAY.stationD ?? st.SD });
    // yard for detached sessions along the front of all rooms
    const Y = new THREE.Group();
    Y.position.set(LAY.yardX ?? 0, LAY.yardY ?? 0, LAY.yardZ);
    world.add(Y);
    roomCenters.push({ name: LAY.yardName ?? "sân sau", pos: Y.position.clone().add(new THREE.Vector3(0, 0.6, 0)), zoom: 1.4 });
    WK.zones.push({
      name: LAY.yardName ?? "sân sau",
      x0: Y.position.x - LAY.yardW / 2,
      z0: Y.position.z - (LAY.yardD ?? YD) / 2,
      x1: Y.position.x + LAY.yardW / 2,
      z1: Y.position.z + (LAY.yardD ?? YD) / 2,
      y: LAY.yardY,
    });

    // In an open map the shell has the walls and the floor: the lobby, the rooms and the Monitor room draw none of their own.
    (LAY.yard ?? buildYard)(T, Y, LAY.yardW, LAY.yardD ?? YD);
    applyStatus();
    o.renderRoomChips();
    if (!world.userData.backdrop && LAY.street !== false && !LAY.city) o.surroundings();
    o.cityApply(); // a map in the real city gets it round it (and any other map drops it)
    if (sized && refit) o.fit();
    WK.lay.done?.();
    o.applyLocks();
    o.decorPlace();
    WK.dirty = true; // the floor plan is read again from the new world
    o.PPL.list = [];
    // the clips, or this map's scenery, are still being read: build again when they are in
    const wait = !o.PPL.loaded || o.envNeeded().some((id) => !o.PPL.envDone.has(id));
    // while the files are read the scene stays hidden
    canvas.style.visibility = labelsEl.style.visibility = wait ? "hidden" : "";
    $("loading").hidden = !wait;
    $("loading").textContent = tr("Đang tải văn phòng…");
    if (wait)
      o.peopleLoad()
        .then(() => o.whileAlive(o.envLoad(o.envNeeded())))
        .then(() => build(T_CUR, false), o.peopleFail);
    if (!wait) {
      o.peopleDesks(); // before the merge pass: it reads the desks as they will stay
      o.peopleReal();
    }
    if (!location.hash.includes("nobatch")) o.officeBatch();
    if (!wait) {
      o.peopleApply();
      o.applyAmbience();
    }
    if (WK.respawn) {
      // another map: the player starts again in its PM room
      WK.respawn = false;
      WK.placed = false;
      WK.fly = false;
      if (WK.on) o.walkPlace();
    }
    o.walkMapChips?.();
    o.roomShow(); // the room chips are new after a build: mark the chosen ones again
  }
  /** One worktree's corner of a project room: a tinted zone, its name, its agents and their helpers, its ports. */
  function buildCorner(T, R, { wt, x, z, w }, lookIdx) {
    const C2 = new THREE.Group();
    C2.position.set(x, 0, z);
    R.add(C2);
    C2.userData.wt = wt.name;
    o.anchors.set(wt.name, C2);
    const tint = new THREE.Color(T.rug[0]);
    C2.add(o.M(o.G.plane, o.glow(tint, { transparent: true, opacity: 0.16, depthWrite: false }), [0, 0.015, 0], [w - 0.2, CD_ - 0.2, 1], [-Math.PI / 2, 0, 0]));
    for (const [px, pz, sx, sz] of [
      [0, -CD_ / 2 + 0.1, w - 0.2, 0.06],
      [0, CD_ / 2 - 0.1, w - 0.2, 0.06],
      [-w / 2 + 0.1, 0, 0.06, CD_ - 0.2],
      [w / 2 - 0.1, 0, 0.06, CD_ - 0.2],
    ])
      C2.add(o.M(o.G.box, o.glow(tint, { transparent: true, opacity: 0.7 }), [px, 0.02, pz], [sx, 0.02, sz]));
    const sign = label(`${wt.name}  ·  ${wt.branch}`, {
      kind: "sign",
      size: 0.36,
      color: T.ui["--text"],
      plate: T.ui["--card"] + "ee",
      edge: T.ui["--gold"] + "aa",
    });
    sign.center.set(0, 0.5);
    sign.position.set(-w / 2 + 0.3, 0.3, CD_ / 2 - 0.35);
    C2.add(sign); // front edge, where nobody covers it
    const n = wt.agents.length;
    wt.agents.forEach((a) => (a.branch = wt.branch));
    wt.agents.forEach((a, i) => o.addAgent(T, a, C2, (i - (n - 1) / 2) * 4.4, -1.9, false, lookIdx + i * 5));
    if (wt.ports.length) {
      const lp = new THREE.Group();
      lp.position.set(w / 2 - 0.5, 0, CD_ / 2 - 0.6);
      C2.add(lp);
      lp.add(o.M(o.G.cyl, o.toon(0x15101a), [0, 1.1, 0], [0.05, 2.2, 0.05], [0, 0, 0], 0.2));
      lp.add(o.M(o.G.box, o.toon(0x15101a), [-0.3, 2.15, 0], [0.7, 0.05, 0.05]));
      wt.ports.forEach(([port, cmd], pi) => {
        const y = 1.85 - pi * 0.55;
        lp.add(o.M(o.G.box, o.toon(0x15101a), [-0.55, y + 0.2, 0], [0.02, 0.3 + pi * 0.55, 0.02]));
        lp.add(o.M(o.G.box, o.glow(0x3ecf8e, { transparent: true, opacity: 0.9 }), [-0.55, y, 0], [0.18, 0.24, 0.18], [0, 0, 0], 0.15));
        lp.add(o.M(o.G.cone, o.toon(0x15101a), [-0.55, y + 0.16, 0], [0.15, 0.1, 0.15]));
        const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
        l.position.set(-0.55, y - 0.3, 0.25);
        lp.add(l);
      });
    }
  }
  const CD_ = 7.4;
  function buildYard(T, R, W, D) {
    const grass = o.M(o.G.box, o.toon(0xffffff, { map: floorTex([T.ground[0], T.ground[1], "grass"], [W / 3, D / 3]) }), [0, -0.12, 0], [W, 0.16, D]);
    grass.userData = { amb: "grass", noBatch: true }; // the season and the weather recolour it
    R.add(grass);
    // the yard is open sky: where rain and snow fall
    (world.userData.outdoor ??= []).push({ x0: R.position.x - W / 2, z0: R.position.z - D / 2, x1: R.position.x + W / 2, z1: R.position.z + D / 2 });
    R.add(o.M(o.G.box, o.toon(0x8a8478), [0, -0.02, 0], [W, 0.04, 1.6]));
    // fountain
    R.add(o.M(o.G.cyl, o.toon(0x8a8478), [0, 0.2, 0], [1.3, 0.4, 1.3], [0, 0, 0], 0.03));
    R.add(o.M(o.G.cyl, o.glow(0x5ab0d8, { transparent: true, opacity: 0.75 }), [0, 0.38, 0], [1.15, 0.04, 1.15]));
    R.add(o.M(o.G.cyl, o.toon(0x8a8478), [0, 0.8, 0], [0.12, 1.0, 0.12]));
    R.add(o.M(o.G.cyl, o.toon(0x8a8478), [0, 1.3, 0], [0.5, 0.08, 0.5], [0, 0, 0], 0.05));
    for (let x = -W / 2 + 0.2; x <= W / 2; x += 0.45) {
      R.add(o.M(o.G.cyl, o.toon(0x0f0b12), [x, 0.4, D / 2 - 0.1], [0.025, 0.8, 0.025]));
      R.add(o.M(o.G.cone, o.toon(0x0f0b12), [x, 0.85, D / 2 - 0.1], [0.05, 0.1, 0.05]));
    }
    R.add(o.M(o.G.box, o.toon(0x0f0b12), [0, 0.7, D / 2 - 0.1], [W, 0.03, 0.03]));
    for (const [tx, tz] of [
      [-W / 2 + 1.2, -D / 2 + 1.2],
      [W / 2 - 1.2, -D / 2 + 1.5],
      [-W / 2 + 4, D / 2 - 1.6],
      [W / 2 - 4, D / 2 - 1.4],
      [-9, -1],
      [9, 1],
    ]) {
      const tr2 = o.realTree();
      tr2.position.set(tx, 0, tz);
      R.add(tr2);
    }
    for (const lx of [-1.6, 1.6]) {
      R.add(o.M(o.G.cyl, o.toon(0x15101a), [lx, 0.9, 2.5], [0.04, 1.8, 0.04]));
      R.add(o.M(o.G.box, o.glow(T.light), [lx, 1.85, 2.5], [0.2, 0.25, 0.2], [0, 0, 0], 0.15));
    }
    const pl = new THREE.PointLight(T.light, 8, 10, 1.5);
    pl.position.set(0, 2.5, 1);
    R.add(pl);
    lights.push(pl);
    const l = label("Sân sau", {
      kind: "room",
      color: T.ui["--gold"],
      size: 0.5,
      plate: T.ui["--card"] + "dd",
      edge: T.ui["--gold"] + "88",
    });
    l.position.set(0, 2.2, -D / 2 + 0.3);
    R.add(l);
    // benches, flower beds, a vending machine and a ping-pong table for idle agents
    for (const bx of [-6, 6]) {
      const b = new THREE.Group();
      b.position.set(bx, 0, -D / 2 + 1.2);
      R.add(b);
      b.add(
        o.M(o.G.box, o.toon(T.wood[0]), [0, 0.35, 0], [1.6, 0.08, 0.45], [0, 0, 0], 0.04),
        o.M(o.G.box, o.toon(T.wood[0]), [0, 0.6, -0.2], [1.6, 0.4, 0.06], [0, 0, 0], 0.04),
      );
      for (const lx of [-0.65, 0.65]) b.add(o.M(o.G.box, o.toon(0x2a2a2a), [lx, 0.17, 0], [0.06, 0.34, 0.4]));
    }
    for (const [fx, fz] of [
      [-3.2, 1.9],
      [3.2, 1.9],
      [-12, -1.8],
      [12, -1.8],
    ]) {
      R.add(o.M(o.G.box, o.toon(0x7a5034), [fx, 0.12, fz], [1.5, 0.24, 0.6], [0, 0, 0], 0.04));
      for (let k = 0; k < 6; k++)
        R.add(o.M(o.G.sph, o.toon([0xff6a8a, 0xffd34f, 0xb48aff][k % 3]), [fx - 0.6 + k * 0.24, 0.32, fz + (k % 2 ? 0.1 : -0.1)], 0.09));
    }
    const vm = kitProp(T, "stand");
    vm.position.set(W / 2 - 1.8, 0, -D / 2 + 0.9);
    R.add(vm);
    const pp = new THREE.Group();
    pp.position.set(-W / 2 + 7, 0, 1.2);
    R.add(pp);
    pp.add(o.M(o.G.box, o.toon(0x2f7a52), [0, 0.55, 0], [1.8, 0.05, 1.0], [0, 0, 0], 0.03), o.M(o.G.box, o.toon(0xffffff), [0, 0.64, 0], [0.02, 0.14, 1.0]));
    for (const lx of [-0.75, 0.75]) pp.add(o.M(o.G.box, o.toon(0x2a2a2a), [lx, 0.27, 0], [0.06, 0.55, 0.8]));
    // three theme props (a picnic table, a swing and a hoop in the modern kit)
    for (const [slot, x, z] of [
      ["yardA", -W / 2 + 12, -0.6],
      ["yardB", W / 2 - 8, 1.6],
      ["yardC", W / 2 - 4.5, 2.2],
    ]) {
      const ob = kitProp(T, slot);
      ob.position.set(x, 0, z);
      R.add(ob);
    }
    const ya = (x, z) => R.position.clone().add(new THREE.Vector3(x, 0, z));
    o.spots.set("yard", {
      pingpong: [ya(-W / 2 + 5.8, 1.2), ya(-W / 2 + 8.2, 1.2)],
      pingY: 0.75,
      box: [ya(-W / 2 + 2, -D / 2 + 1.5), ya(W / 2 - 3, D / 2 - 1.5)],
      vending: ya(W / 2 - 1.8, -D / 2 + 1.9),
    });
    o.yard.forEach((a) => (a.room = "yard"));
    o.yard.forEach((a, i) => o.addAgent(T, a, R, -5 + i * 10, 0.4, true, 40 + i));
  }
}
