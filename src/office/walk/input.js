import { personType } from "../hands.js";
import * as THREE from "three";
import { store } from "../util.js";

/**
 * Walk view: the mouse looks, the keys move, the pointer is held and given back.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupInput(o) {
  Object.defineProperties(o, {
    lockPointer: { get: () => lockPointer, configurable: true },
  });
  const {
    AMB,
    MAPS,
    PART,
    PEOPLE,
    PPL,
    PR,
    REAL,
    SND,
    WK,
    ao,
    applyAmbience,
    bloom,
    camera,
    canvas,
    cleanups,
    controls,
    draw,
    dust,
    finish,
    fit,
    gi,
    lamp,
    lens,
    onDoc,
    personClip,
    renderer,
    scene,
    setMap,
    setPm,
    setWalk,
    ssr,
    steam,
    stepFly,
    volume,
    walkCheckpoints,
    walkCollide,
    walkFloor,
    walkFree,
    walkHeight,
    walkLevels,
    walkPeople,
    walkSolids,
    walkUi,
    walkWake,
    walkYield,
  } = o;
  // Moving the mouse over the scene looks around, no click needed (user, 2026-11-19). The pointer stops at the edge of
  // the screen, so resting it near the left or right edge keeps turning (stepWalk). A click still captures the pointer.
  // The moves are gathered and eased in over a few frames (stepWalk): applied as they came, uneven event timing made the
  // view stutter. The canvas box is the one resize() keeps: measuring it on every move forced a layout each time.
  const sensIn = walkUi.querySelector("#of-walksens input");
  try {
    sensIn.value = localStorage.getItem("office.lookSens") ?? "1";
  } catch {}
  WK.sens = +sensIn.value || 1;
  sensIn.addEventListener("input", () => {
    WK.sens = +sensIn.value || 1;
    try {
      localStorage.setItem("office.lookSens", sensIn.value);
    } catch {}
  });
  // Esc (or a card, or the checkpoint list) gives the cursor back: the scene stops following the mouse, so the cursor
  // can reach the rail and the cards. A click on the scene takes the pointer again.
  /**
   * Takes or gives back the pointer. Tauri's web view has no Pointer Lock, so the app holds it natively
   * (callbacks.pointer: the cursor stays put and hidden, the mouse still reports its moves); in a browser the Pointer
   * Lock API does it. Where neither works, moving the mouse over the scene still looks (the edges keep turning).
   */
  function lockPointer(on) {
    if (!!WK.locked === on) return;
    WK.locked = on;
    WK.free = !on;
    canvas.style.cursor = on ? "none" : "";
    const refused = () => {
      // the cursor shows, and hovering looks
      WK.locked = false;
      canvas.style.cursor = "";
    };
    if (o.callbacks.pointer) return void o.callbacks.pointer(on).catch(() => on && refused());
    if (!on) return void (document.pointerLockElement === canvas && document.exitPointerLock());
    canvas.requestPointerLock?.()?.catch?.(refused);
  }
  cleanups.push(() => lockPointer(false));
  // the browser's own Esc ends its lock without a key event: follow it
  onDoc("pointerlockchange", () => {
    if (document.pointerLockElement === canvas) WK.granted = true;
    else if (WK.granted && WK.locked) {
      WK.granted = false;
      lockPointer(false);
    }
  });
  onDoc("mousemove", (e) => {
    const over = e.target === canvas && !WK.free;
    if (WK.on && over && !WK.locked && o.viewSize.width) {
      const f = (e.clientX - (o.viewSize.left ?? 0)) / o.viewSize.width;
      WK.edge = f < 0.05 ? -1 : f > 0.95 ? 1 : 0;
      if (WK.edge) walkWake();
    } else WK.edge = 0;
    if (!WK.on || !(WK.locked || o.walkDrag || over)) return;
    WK.lookX = (WK.lookX ?? 0) + e.movementX;
    WK.lookY = (WK.lookY ?? 0) + e.movementY;
    walkWake();
  });
  canvas.addEventListener("mouseleave", () => (WK.edge = 0));
  canvas.addEventListener("click", () => {
    // A click on a character opens its card (the handler below); a click on anything else captures the pointer.
    if (WK.on && !o.selected && !o.monOpen && !WK.locked) lockPointer(true);
  });
  canvas.addEventListener(
    "wheel",
    (e) => {
      if (!WK.on) return;
      WK.dist = Math.max(2.2, Math.min(14, WK.dist * Math.exp(e.deltaY * 0.0012)));
      walkWake();
    },
    { passive: true },
  );
  // Sandbox hooks: `#walk` starts in walk view; x, z, yaw, pitch, dist, keys place a fixed shot for checks.
  {
    const q = Object.fromEntries(new URLSearchParams(location.hash.slice(1)));
    const start = () => {
      if (!WK.pmRoom || !o.sized) return setTimeout(start, 100);
      setWalk(true);
      if (q.x) WK.pos.set(+q.x, 0, +q.z);
      for (const k of ["pitch", "dist"]) if (q[k]) WK[k] = +q[k];
      if (q.yaw) WK.camYaw = +q.yaw;
      for (const k of (q.keys ?? "").split(",").filter(Boolean)) WK.keys[k] = true;
      walkWake(1000);
    };
    if (o.options.debug && "walk" in q) start();
    else if (store("office.view") === "walk") start(); // the view the Office was left in
    if (o.options.debug)
      window.__walk = {
        WK: WK,
        MAPS: MAPS,
        personClip: personClip,
        personType,
        PPL: PPL,
        PEOPLE: PEOPLE,
        AMB: AMB,
        applyAmbience: applyAmbience,
        officeEvent: o.officeEvent,
        camera0: camera,
        setMap: (id) => setMap(id, true), // checks and map shots visit every map, locked or not
        cityHeight: (x, z) => o.cityHeight?.(x, z) ?? null, // the bridges' decks (e2e walks onto the Dragon Bridge)
        city: () => o.CITY,
        REAL: REAL,
        scene: scene,
        /** The post-processing passes, for the before/after previews of docs/office-graphics-plan.html (e2e/office-look.spec.ts). */
        post: {
          ao: ao,
          ssr: ssr,
          parts: { dust: dust, steam: steam, PART: PART },
          sound: SND,
          volume: volume,
          lens: lens,
          bloom: bloom,
          finish: finish,
          draw: draw,
          gi: gi,
          lamp: lamp,
          /** The ceilings' shadow in walk view. */
          ceil: {
            set visible(v) {
              for (const ob of REAL.ceils ?? []) ob.castShadow = v && WK.on;
            },
          },
        },
        feed(d) {
          o.fed = d;
          o.update(d);
        },
        setPm: setPm,
        setWalk: setWalk,
      setRole: (id) => o.setRole(id),
      get npcs() {
        return o.npcs;
      },
        /** The rooms and furniture alone: every person and their tags hidden (the map pictures in Settings). */
        noPeople() {
          for (const it of PPL.list) {
            if (it.person) it.person.root.visible = false;
            if (it.hud) it.hud.visible = false;
          }
          o.invalidate();
        },
        /** The overview of this map without people, 1600 px wide (Settings, the map menu, docs/office-maps.html), as a WebP data URL (e2e MAP_SHOTS). */
        shot() {
          this.noPeople();
          fit();
          while (o.fly) stepFly(1);
          draw(camera);
          const c = Object.assign(document.createElement("canvas"), { width: 1600, height: Math.round((1600 * canvas.height) / canvas.width) });
          c.getContext("2d").drawImage(canvas, 0, 0, c.width, c.height);
          return c.toDataURL("image/webp", 0.85);
        },
        get rig() {
          return o.walkRig;
        },
        walkCollide: walkCollide,
        walkSolids: walkSolids,
        walkFree: walkFree,
        walkFloor: walkFloor,
        walkHeight: walkHeight,
        walkLevels: walkLevels,
        walkCheckpoints: walkCheckpoints,
        walkPeople: walkPeople,
        walkYield: walkYield,
        PR: PR,
        THREE,
        renderer: renderer,
        controls: controls,
        get world() {
          return o.world;
        },
        get agents3d() {
          return o.agents3d;
        },
        get pickable() {
          return o.pickable;
        },
        get selected() {
          return o.selected;
        },
        get monOpen() {
          return o.monOpen;
        },
        get frames() {
          return o.frames;
        },
      };
  }
}
