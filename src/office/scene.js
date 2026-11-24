// Office view: agents as people in a 3D office. Started from the approved previews in docs/ui-sandbox;
// src/components/OfficeView.tsx feeds it data.
// Plain JS like the preview; its types live in scene.d.ts. mountOffice makes the renderer and the shared state, then sets
// up each part of the Office from its own file (world/, render/, walk/, life/, game/, ui/, data/): see README.md.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { CSS2DRenderer } from "three/addons/renderers/CSS2DRenderer.js";
import { resolveAmbience } from "./ambience.js";
import "./office.css";
import { MARKUP } from "./markup.js";
import { EN } from "./i18n.js";
import { personType } from "./hands.js";
import { setupIncidents } from "./game/incidents.js";
import { setupSound } from "./walk/sound.js";
import { setupEvents } from "./life/events.js";
import { setupDeliveries } from "./game/deliveries.js";
import { setupOrganisation } from "./game/organisation.js";
import { setupEnvironment } from "./ui/environment.js";
import { setupQuick } from "./ui/quick.js";
import { setupCharacter } from "./ui/character.js";
import { setupMusicWall } from "./ui/musicwall.js";
import { setupCard } from "./ui/card.js";
import { setupMissions } from "./game/missions.js";
import { setupEconomy } from "./game/economy.js";
import { setupThemes } from "./world/themes.js";
import { setupPost } from "./render/post.js";
import { setupHelpers } from "./world/helpers.js";
import { setupThemeKits } from "./world/theme-kits.js";
import { setupBuild } from "./world/build.js";
import { setupLobby } from "./world/lobby.js";
import { setupMonitorRoom } from "./world/monitor-room.js";
import { setupPins } from "./ui/pins.js";
import { setupLinks } from "./life/links.js";
import { setupLife } from "./life/walks.js";
import { setupCourier } from "./life/courier.js";
import { setupNpcs } from "./life/npcs.js";
import { setupCity } from "./world/city.js";
import { setupLoop } from "./render/loop.js";
import { setupCamera } from "./render/camera.js";
import { setupMaps } from "./world/maps.js";
import { setupMerge } from "./render/merge.js";
import { setupPeople } from "./world/people.js";
import { setupMaterials } from "./world/materials.js";
import { setupFurniture } from "./world/furniture.js";
import { setupLighting } from "./render/lighting.js";
import { setupProps } from "./world/props.js";
import { setupAmbience } from "./world/ambience.js";
import { setupParticles } from "./render/particles.js";
import { setupFestival } from "./world/festival.js";
import { setupAvatars } from "./world/avatars.js";
import { setupWalk } from "./walk/walk.js";
import { setupOutside } from "./world/outside.js";
import { setupCollide } from "./walk/collide.js";
import { setupStep } from "./walk/step.js";
import { setupTalk } from "./walk/talk.js";
import { setupRide } from "./walk/ride.js";
import { setupPose } from "./walk/pose.js";
import { setupHud } from "./walk/hud.js";
import { setupEnter } from "./walk/enter.js";
import { setupRail } from "./ui/rail.js";
import { setupInput } from "./walk/input.js";
import { setupPicking } from "./ui/picking.js";
import { setupControls } from "./ui/controls.js";
import { setupMusic } from "./ui/music.js";
import { setupMenus } from "./ui/menus.js";
import { setupAssign } from "./ui/assign.js";
import { setupLive } from "./data/live.js";
// the asset and map catalogue and the typing hands are part of this module's API (OfficeView, Settings, checks)
export * from "./catalog.js";
export { personType };

const FONTS =
  "https://fonts.googleapis.com/css2?family=Cinzel:wght@500;700&family=UnifrakturMaguntia&family=Nunito:wght@600;800&family=Orbitron:wght@600;700&family=Shippori+Mincho:wght@600;700&display=swap";
let mounts = 0;

export function mountOffice(root, callbacks, options) {
  // <office-context> the names this file shares with the parts in other files, as live accessors (README.md)
  const o = {};
  Object.defineProperties(o, {
    ago: { get: () => ago, configurable: true },
    $: { get: () => $, configurable: true },
    ASSETS: { get: () => ASSETS, configurable: true },
    C: { get: () => C, configurable: true },
    C0: { get: () => C0, configurable: true },
    DIR: { get: () => DIR, configurable: true },
    FONT: {
      get: () => FONT,
      set: (v) => {
        FONT = v;
      },
      configurable: true,
    },
    LANG: {
      get: () => LANG,
      set: (v) => {
        LANG = v;
      },
      configurable: true,
    },
    VIEW: { get: () => VIEW, configurable: true },
    WK: { get: () => WK, configurable: true },
    active: {
      get: () => active,
      set: (v) => {
        active = v;
      },
      configurable: true,
    },
    ambMenus: {
      get: () => ambMenus,
      set: (v) => {
        ambMenus = v;
      },
      configurable: true,
    },
    applyStatus: { get: () => applyStatus, configurable: true },
    callbacks: { get: () => callbacks, configurable: true },
    camera: { get: () => camera, configurable: true },
    canvas: { get: () => canvas, configurable: true },
    cleanups: { get: () => cleanups, configurable: true },
    controls: { get: () => controls, configurable: true },
    every: { get: () => every, configurable: true },
    fly: {
      get: () => fly,
      set: (v) => {
        fly = v;
      },
      configurable: true,
    },
    hashOf: { get: () => hashOf, configurable: true },
    hemi: { get: () => hemi, configurable: true },
    labelR: { get: () => labelR, configurable: true },
    labelsEl: { get: () => labelsEl, configurable: true },
    later: { get: () => later, configurable: true },
    mode: {
      get: () => mode,
      set: (v) => {
        mode = v;
      },
      configurable: true,
    },
    monFeed: { get: () => monFeed, configurable: true },
    monitors: {
      get: () => monitors,
      set: (v) => {
        monitors = v;
      },
      configurable: true,
    },
    moon: { get: () => moon, configurable: true },
    offDoc: { get: () => offDoc, configurable: true },
    onDoc: { get: () => onDoc, configurable: true },
    onWin: { get: () => onWin, configurable: true },
    options: { get: () => options, configurable: true },
    playing: {
      get: () => playing,
      set: (v) => {
        playing = v;
      },
      configurable: true,
    },
    projects: {
      get: () => projects,
      set: (v) => {
        projects = v;
      },
      configurable: true,
    },
    record: { get: () => record, configurable: true },
    reduced: {
      get: () => reduced,
      set: (v) => {
        reduced = v;
      },
      configurable: true,
    },
    renderer: { get: () => renderer, configurable: true },
    rnd: { get: () => rnd, configurable: true },
    rooms: {
      get: () => rooms,
      set: (v) => {
        rooms = v;
      },
      configurable: true,
    },
    root: { get: () => root, configurable: true },
    scene: { get: () => scene, configurable: true },
    seed: {
      get: () => seed,
      set: (v) => {
        seed = v;
      },
      configurable: true,
    },
    selected: {
      get: () => selected,
      set: (v) => {
        selected = v;
      },
      configurable: true,
    },
    stale: { get: () => stale, configurable: true },
    t: {
      get: () => t,
      set: (v) => {
        t = v;
      },
      configurable: true,
    },
    timers: { get: () => timers, configurable: true },
    tr: { get: () => tr, configurable: true },
    uid: { get: () => uid, configurable: true },
    yard: {
      get: () => yard,
      set: (v) => {
        yard = v;
      },
      configurable: true,
    },
  });
  // </office-context>
  const uid = ++mounts;
  if (!document.querySelector(`link[href="${FONTS}"]`)) document.head.append(Object.assign(document.createElement("link"), { rel: "stylesheet", href: FONTS }));
  root.classList.add("office-root");
  root.innerHTML = MARKUP;
  const $ = (id) => root.querySelector(`[id="of-${id}"]`);
  /** A stable 0..1 number from a key: who wears which avatar, and the colour of a mug. */
  const hashOf = (key) => {
    let h = 2166136261;
    for (const ch of key) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
    return h / 4294967296;
  };
  // Everything that outlives a call is tracked here, so destroy() can undo it.
  let active = true;
  const cleanups = [],
    timers = new Set(),
    stale = []; // geometries and materials of the last world, disposed after the next frame (see disposeStale)
  const every = (fn, ms) => {
    const h = setInterval(() => {
      if (active) fn();
    }, ms);
    timers.add(() => clearInterval(h));
    return h;
  };
  const later = (fn, ms) => {
    const h = setTimeout(fn, ms);
    timers.add(() => clearTimeout(h));
    return h;
  };
  const onDoc = (type, fn, opts) => {
    document.addEventListener(type, fn, opts);
    cleanups.push(() => document.removeEventListener(type, fn, opts));
  };
  const offDoc = (type, fn, opts) => document.removeEventListener(type, fn, opts);
  const onWin = (type, fn, opts) => {
    window.addEventListener(type, fn, opts);
    cleanups.push(() => window.removeEventListener(type, fn, opts));
  };

  // ---------- i18n: same scheme as src/lib/translate.ts (the key is the Vietnamese text, English falls back to it) ----------
  // Language is set once in ikeTerm's Settings (localStorage "iketerm.lang"); the preview also takes ?lang=en.
  let LANG = options.lang === "en" ? "en" : "vi";
  /** Where the people and scenery files are served from (public/office in the app). */
  const ASSETS = options.assets ?? "/office/";
  // the English strings, keyed by the Vietnamese text (src/office/i18n.js)
  function tr(key, params) {
    let t = LANG === "en" ? (EN[key] ?? key) : key;
    return params ? t.replace(/\{(\w+)\}/g, (_, k) => String(params[k] ?? "")) : t;
  }
  const ago = (ms) => (ms < 60000 ? tr("vừa xong") : tr("{m} phút", { m: Math.round(ms / 60000) }));

  /** Translates the plain text nodes and labels under `root` whose Vietnamese text is a key. Static markup only; dynamic text calls tr(). */
  function localize(root) {
    if (LANG === "vi") return;
    const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n; (n = w.nextNode());) {
      const k = n.nodeValue.trim();
      if (k && EN[k]) n.nodeValue = n.nodeValue.replace(k, EN[k]);
    }
    for (const el of root.querySelectorAll("[aria-label],[placeholder],[title]"))
      for (const a of ["aria-label", "placeholder", "title"]) {
        const v = el.getAttribute(a);
        if (v && EN[v]) el.setAttribute(a, EN[v]);
      }
  }
  localize(root);

  setupThemes(o);
  // ---------- sample data: what session_activity / listening_ports / background_sessions would return ----------
  const C0 = { busy: 0x3ecf8e, waiting: 0xf5a524, shell: 0xa78bfa, stuck: 0xff4d6d, idle: 0x8a7a95 },
    C = { ...C0 };
  let FONT = "Nunito";
  // Live data from the app, kept in the shape the scene was written for (subs/tasks as tuples).
  let projects = [],
    rooms = [],
    yard = [],
    monitors = [];
  /** Recent monitor events for the video wall, newest first: { time, tool, text }. */
  const monFeed = [];
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  /** Status history per agent id, [ms, status] pairs over the last 30 minutes, for the time slider. */
  const hist = new Map();
  function record(id, st) {
    const now = Date.now();
    let h = hist.get(id);
    if (!h) hist.set(id, (h = []));
    if (!h.length || h[h.length - 1][1] !== st) h.push([now, st]);
    while (h.length > 1 && h[1][0] < now - 1800e3) h.shift();
    return h;
  }
  const statusAt = (a, t) => {
    const at = Date.now() + t * 1000,
      h = a.history ?? [];
    let s = h[0]?.[1] ?? a.status;
    for (const [ms, st] of h) if (ms <= at) s = st;
    return s;
  };

  // ---------- renderer ----------
  const canvas = $("c");
  // No multisampling on a dense display: its pixels already hide the jagged edges, and the samples cost about 220 MB
  // at 2× (measured in WebKit, 2026-11-19).
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: devicePixelRatio < 2, powerPreference: "low-power" });
  const labelsEl = $("labels");
  const labelR = new CSS2DRenderer({ element: $("labels") });
  // One canvas pixel per screen point (master plan A7c): every pass of the post-processing runs at that size, so a 2×
  // canvas only held an upscaled copy (about 45 MB in WebKit, measured 2026-11-21).
  renderer.setPixelRatio(1);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.5;
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 3000); // deep enough for the city round the office
  setupPost(o);
  // ---------- the overview camera, the walk view's state, the sun and the sky light ----------
  const VIEW = 10,
    DIR = new THREE.Vector3(1, 0.95, 1.1).normalize();
  const controls = new OrbitControls(camera, canvas);
  /** Walk view state. `cam` is the third-person camera; the overview keeps its own orthographic camera. */
  const WK = { on: false, cam: null, pmRoom: null, dirty: true, live: () => false, q: { level: 0, floor: 0 } };
  // the memory budget by the machine's RAM (master plan rules, D5): an 8 GB machine starts at quality level 1 and
  // never goes below it, so no post-processing buffers are made (the sun's shadow stays); 16 GB draws every effect
  if (options.ramGB && options.ramGB <= 8.5) WK.q.level = WK.q.floor = 1;
  controls.enableDamping = false;
  controls.maxPolarAngle = Math.PI * 0.42;
  controls.minZoom = 0.2; // the overview of the biggest maps (a gorge with its dam, a long ship) fits
  controls.maxZoom = 4;
  controls.screenSpacePanning = true;
  const hemi = new THREE.HemisphereLight(0xffffff, 0x000000, 2.1);
  scene.add(hemi);
  const moon = new THREE.DirectionalLight(0xffffff, 1.6);
  moon.position.set(10, 18, 14);
  scene.add(moon);

  setupHelpers(o);
  setupThemeKits(o);
  setupBuild(o);
  setupLobby(o);
  setupMonitorRoom(o);
  // ---------- state ----------
  let mode = "3d",
    t = 0,
    reduced = matchMedia("(prefers-reduced-motion: reduce)").matches,
    selected = null,
    playing = false,
    fly = null;
  const motionQ = matchMedia("(prefers-reduced-motion: reduce)");
  const onMotion = (e) => {
    reduced = e.matches;
    o.invalidate();
  };
  motionQ.addEventListener("change", onMotion);
  cleanups.push(() => motionQ.removeEventListener("change", onMotion));
  function applyStatus() {
    let wait = 0,
      busy = 0;
    for (const it of o.agents3d) {
      const st = mode === "4d" ? statusAt(it.data, t) : it.data.status;
      if (!it.data.helper && t >= 0 && it.data.heard && it.data.heard !== st) {
        if (st === "waiting") o.sfx("ask");
        else if (st === "idle" && it.data.heard === "busy") o.sfx("done");
      }
      if (t >= 0) it.data.heard = st;
      it.status = st;
      if (!it.data.helper) {
        if (st === "waiting") wait++;
        if (st === "busy" || st === "shell") busy++;
      }
      it.bang.visible = st === "waiting";
      it.zz.visible = st === "idle";
      it.aura.visible = st === "stuck";
    }
    o.syncPins();
    WK.lay?.status?.(o.agents3d); // a map that shows state of its own (a sprint board, a build light)
    if (t >= 0) o.incidentsSync(); // the present only, not a replayed past
    o.invalidate();
  }

  setupIncidents(o);
  setupPins(o);
  setupLinks(o);
  setupSound(o);
  setupLife(o);
  setupEvents(o);
  setupCourier(o);
  setupNpcs(o);
  setupCity(o);
  setupLoop(o);
  setupCamera(o);
  setupMaps(o);
  setupMerge(o);
  setupPeople(o);
  setupMaterials(o);
  setupFurniture(o);
  setupLighting(o);
  setupProps(o);
  setupAmbience(o);
  setupParticles(o);
  setupFestival(o);
  // ---------- ambience: Auto follows the clock and the calendar ----------
  // the clock and the calendar move "Auto" on: look once a minute
  {
    const iv = setInterval(() => {
      if (!o.AMB.now) return;
      const next = resolveAmbience(o.AMB.pick);
      if (JSON.stringify(next) === JSON.stringify(o.AMB.now)) return;
      o.applyAmbience();
      ambMenus?.();
    }, 60_000);
    cleanups.push(() => clearInterval(iv));
  }
  let ambMenus = null;

  setupAvatars(o);
  setupWalk(o);
  setupOutside(o);
  setupCollide(o);
  setupStep(o);
  setupTalk(o);
  setupRide(o);
  setupPose(o);
  setupHud(o);
  setupEnter(o);
  setupRail(o);
  setupInput(o);
  setupPicking(o);
  setupDeliveries(o);
  setupOrganisation(o);
  setupEnvironment(o);
  setupQuick(o);
  setupCharacter(o);
  setupCard(o);
  setupControls(o);
  setupMusic(o);
  setupMusicWall(o);
  setupMenus(o);
  setupAssign(o);
  setupLive(o);
  setupMissions(o);
  setupEconomy(o);
  // ---------- start: once every part above is set up, the ambience menus, the first build, the 3D or 4D mode ----------
  ambMenus();
  o.build(o.curTheme());
  o.setMode(options.mode === "3d" ? "3d" : "4d");
  return {
    update: o.update,
    setOptions: o.setOptions,
    setActive: o.setActive,
    destroy: o.destroy,
    monitorEvent: o.monitorEvent,
    setEarnings: o.setEarnings,
    music: () => !!$("ytIframe"),
  };
}
