import * as THREE from "three";
import { activeMaps, OFFICE_MAPS } from "../catalog.js";
import { store } from "../util.js";
import { ROLES, roleOf } from "../game/role.js";

/**
 * The room chips and the left rail: choose rooms to frame, the map menu and its preview.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupRail(o) {
  Object.defineProperties(o, {
    dropFly: { get: () => dropFly, configurable: true },
    mapSel: {
      get: () => mapSel,
      set: (v) => {
        mapSel = v;
      },
      configurable: true,
    },
    roomPressed: { get: () => roomPressed, configurable: true },
    roomShow: { get: () => roomShow, configurable: true },
    roomToggle: { get: () => roomToggle, configurable: true },
    walkDrag: {
      get: () => walkDrag,
      set: (v) => {
        walkDrag = v;
      },
      configurable: true,
    },
  });
  const {
    $,
    ASSETS,
    DIR,
    MAPS,
    PEOPLE,
    WK,
    camera,
    canvas,
    cleanups,
    fit,
    flyTo,
    onDoc,
    onWin,
    setMap,
    setPm,
    setWalk,
    tr,
    walkFly,
    walkList,
    walkNext,
    walkTalk,
    walkToCheckpoint,
    walkUi,
    walkWake,
    wvBtn,
  } = o;
  // Rooms: the chips are toggles. The overview frames every chosen room together; none chosen is the whole map.
  WK.rooms = new Set();
  function roomShow() {
    document.querySelectorAll("#of-roomChips button").forEach((b, k) => b.setAttribute("aria-pressed", WK.rooms.has(k)));
    $("fit").setAttribute("aria-pressed", WK.rooms.size === 0);
  }
  /** Called by the scene's own code: -1 after "Toàn cảnh" (nothing chosen), or one room. */
  function roomPressed(i) {
    WK.rooms = new Set(i < 0 ? [] : [i]);
    roomShow();
  }
  function roomToggle(i) {
    if (WK.on) return walkToCheckpoint(i + 1); // in walk view a room chip takes the player there (checkpoint 0 is the PM room)
    if (WK.rooms.has(i)) WK.rooms.delete(i);
    else WK.rooms.add(i);
    if (!WK.rooms.size) return fit();
    roomShow();
    // the box of the chosen rooms, from their zones, fitted the way fit() fits the world
    const box = new THREE.Box3();
    for (const k of WK.rooms) {
      const r = o.roomCenters[k],
        zn = WK.zones.find((z) => z.name === r.name);
      if (zn) box.expandByPoint(new THREE.Vector3(zn.x0, zn.y ?? 0, zn.z0)).expandByPoint(new THREE.Vector3(zn.x1, (zn.y ?? 0) + 3, zn.z1));
      else box.expandByPoint(r.pos.clone().addScalar(-5)).expandByPoint(r.pos.clone().addScalar(5));
    }
    const view = new THREE.Matrix4().lookAt(DIR, new THREE.Vector3(), new THREE.Vector3(0, 1, 0)).invert(),
      p = new THREE.Box3();
    for (const x of [box.min.x, box.max.x])
      for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) p.expandByPoint(new THREE.Vector3(x, y, z).applyMatrix4(view));
    const zoom = Math.min(1.5, 0.86 * Math.min((camera.right - camera.left) / (p.max.x - p.min.x), (camera.top - camera.bottom) / (p.max.y - p.min.y)));
    flyTo(box.getCenter(new THREE.Vector3()), zoom);
  }
  /** A menu of the left rail opens beside the rail, level with its button, and stays inside the window. */
  function dropFly(el, menu) {
    const hud = $("hud");
    if (!menu.classList.contains("dd-fly")) return; // menus elsewhere (the assign dialog) keep opening under their button
    // Kept inside the Office's own box, not the window: the Office sits below the app's top bar, and a fixed menu taller
    // than that box ran off its top and bottom.
    const r = o.root.getBoundingClientRect(),
      h = hud.getBoundingClientRect(),
      b = el.getBoundingClientRect(),
      pad = 8;
    menu.style.maxHeight = Math.max(120, Math.min(420, r.height - 2 * pad)) + "px";
    const w = menu.offsetWidth,
      mh = menu.offsetHeight,
      side = h.right + 6 + w <= r.right - pad; // beside the rail when it fits; a narrow window opens it under the button
    let x = side ? h.right + 6 : Math.min(b.left, r.right - pad - w),
      y = side ? b.top : b.bottom + 4;
    if (!side && y + mh > r.bottom - pad) y = b.top - 4 - mh; // no room below: above the button
    x = Math.max(r.left + pad, x);
    y = Math.max(r.top + pad, Math.min(y, r.bottom - pad - mh));
    menu.style.left = x + "px";
    menu.style.top = y + "px";
    // position: fixed counts from the window, unless an ancestor makes itself the frame (a transform or a filter): correct
    // by what was actually drawn
    menu.style.animation = "none"; // its opening scale would skew the measure
    const m = menu.getBoundingClientRect();
    menu.style.animation = "";
    menu.style.left = x + (x - m.left) + "px";
    menu.style.top = y + (y - m.top) + "px";
  }
  // the map menu: a dropdown at the top of the "Giao diện" group, above the PM and the ambience menus
  let mapSel = null,
    whoSel = null,
    pmSel = null;
  let mapKey = "";
  onWin("office-maps", () => o.T_CUR && o.build(o.T_CUR));
  o.walkMapChips = () => {
    const on = activeMaps(),
      key = on.join() + "|" + on.map(o.mapNeed).join(); // the locks are part of the menu
    if (!mapSel || mapKey !== key) {
      mapKey = key;
      $("mappv")?.remove();
      const el = document.createElement("div"),
        was = $("map"); // built again for other chosen maps: in the same place, above the PM menu
      el.className = "dd";
      if (was) was.replaceWith(el);
      else $("aSeason").before(el);
      el.id = "of-map";
      el.hidden = on.length < 2; // one map: nothing to choose (the open world grows from it)
      const sets = [...new Set(OFFICE_MAPS.filter((m) => on.includes(m[0])).map((m) => m[3]))];
      mapSel = o.dropdown(
        el,
        tr("Bản đồ"),
        sets.map((set) => ({
          label: tr(set),
          items: OFFICE_MAPS.filter((m) => m[3] === set && MAPS[m[0]] && on.includes(m[0])).map(([id, code]) => [
            id,
            (code ? code + " · " : "") + tr(MAPS[id].name) + (o.mapNeed(id) ? " · " + tr("khoá") : ""),
          ]),
        })),
      );
      mapSel.onchange = () => setMap(mapSel.value);
      // hovering an option shows that map's overview beside the menu (pictures from Settings → Asset Office → Bản đồ)
      const menu = $("map-menu"),
        pv = Object.assign(document.createElement("img"), { id: "of-mappv", alt: "", hidden: true });
      pv.onerror = () => (pv.hidden = true);
      o.root.append(pv);
      new MutationObserver(() => menu.hidden && (pv.hidden = true)).observe(menu, { attributes: true, attributeFilter: ["hidden"] });
      menu.addEventListener("pointerleave", () => (pv.hidden = true));
      for (const ob of menu.querySelectorAll("[role=option]"))
        ob.addEventListener("pointerenter", () => {
          pv.src = `${ASSETS}maps/${ob.dataset.value}.webp`;
          pv.hidden = false;
          const m = menu.getBoundingClientRect(),
            r = ob.getBoundingClientRect(),
            W = 240,
            H = 150;
          pv.style.left = `${m.right + 8 + W > innerWidth ? m.left - W - 8 : m.right + 8}px`;
          pv.style.top = `${Math.max(8, Math.min(innerHeight - H - 8, r.top + r.height / 2 - H / 2))}px`;
        });
    }
    mapSel.value = WK.map;
    if (!pmSel) {
      const el2 = document.createElement("div");
      el2.className = "dd";
      el2.id = "of-pm";
      $("hLook").after(el2); // under "Bạn" in the settings (⚙)
      pmSel = o.dropdown(el2, "PM", [{ items: Object.entries(PEOPLE).map(([id, [vi]]) => [id, tr(vi)]) }]);
      pmSel.onchange = () => setPm(pmSel.value);
    }
    WK.pm ??= PEOPLE[store("office.pm")] ? store("office.pm") : "Business_Male_07";
    pmSel.value = WK.pm;
    // the player's role (master plan G2), beside their character
    if (!o.roleSel) {
      const el3 = document.createElement("div");
      el3.className = "dd";
      el3.id = "of-role";
      $("pm").after(el3);
      o.roleSel = o.dropdown(el3, tr("Vai"), [{ items: Object.entries(ROLES) }]);
      o.roleSel.onchange = () => o.setRole(o.roleSel.value);
    }
    WK.role ??= roleOf(store);
    o.roleSel.value = WK.role;
    o.hudCard?.();
  };

  const walkTyping = (e) =>
    e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement || e.target.isContentEditable;
  onDoc("keydown", (e) => {
    if (!o.active || walkTyping(e)) return;
    // Shift+Tab switches the view only from the scene itself; inside cards and menus it still moves focus backwards.
    if (e.key === "Tab" && e.shiftKey && (document.activeElement === canvas || document.activeElement === document.body || document.activeElement === wvBtn)) {
      e.preventDefault();
      setWalk(!WK.on);
      return;
    }
    // Ctrl+F: free fly (F alone is the key that does things, user 2026-11-24)
    if (WK.on && e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === "f" && !e.repeat) {
      e.preventDefault();
      walkFly(!WK.fly);
      return void walkWake();
    }
    if (!WK.on || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    WK.keys[k] = true;
    // F does what is in reach: talk, a spot, on and off a scooter, onto a seat and up again. E stays its old key.
    if ((k === "f" || k === "e") && !e.repeat) walkTalk();
    if (k === "c" && !e.repeat && !WK.fly) o.poseGround("floor"); // sits down on the ground, again to stand (walk/pose.js); in free fly C goes down
    if (k === "x" && !e.repeat && !WK.fly) o.poseGround("lie"); // lies down
    if (k === "g" && !e.repeat) o.poseWave();
    if (k === "r" && !e.repeat) o.decorTurn(); // a decoration in hand turns (G5)
    if (k === "t" && !e.repeat) walkList();
    if (k === "n" && !e.repeat) walkNext();
    if (k >= "1" && k <= "9" && !e.repeat) walkToCheckpoint(+k - 1);
    if (k === "escape") (walkList(false), o.root.classList.remove("photo"));
    // photo mode: every overlay hides, the scene alone stays
    if (k === "p" && !e.repeat) o.root.classList.toggle("photo");
    if (k === "v" && !e.repeat) WK.fp = !WK.fp;
    if (k === "m" && !e.repeat) {
      walkUi.dataset.map = walkUi.dataset.map === "off" ? "" : "off";
      walkUi.querySelector("#of-walkmapbox").style.display = walkUi.dataset.map === "off" ? "none" : "";
    }
    if (k.startsWith("arrow") || k === " ") e.preventDefault();
    walkWake();
  });
  onDoc("keyup", (e) => {
    WK.keys[e.key.toLowerCase()] = false;
    if (e.key === "Shift") WK.keys.shift = false;
  });
  const walkBlur = () => {
    for (const k in WK.keys) WK.keys[k] = false;
    o.lockPointer(false); // another app is in front: it gets its cursor back
  };
  window.addEventListener("blur", walkBlur);
  window.addEventListener("focus", o.invalidate); // animation stops while the window is not focused: start it again
  cleanups.push(() => (window.removeEventListener("blur", walkBlur), window.removeEventListener("focus", o.invalidate)));
  let walkDrag = false;
  canvas.addEventListener("pointerdown", () => (walkDrag = true));
  onDoc("pointerup", () => (walkDrag = false));
}
