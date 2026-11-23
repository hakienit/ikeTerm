import * as THREE from "three";
import { store } from "../util.js";
import { ROLES, roleOf } from "../game/role.js";

/**
 * Walk view: entering and leaving it, where the player starts, and changing map.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupEnter(o) {
  Object.defineProperties(o, {
    setMap: { get: () => setMap, configurable: true },
    setWalk: { get: () => setWalk, configurable: true },
    walkPlace: { get: () => walkPlace, configurable: true },
    walkSave: { get: () => walkSave, configurable: true },
    wvBtn: { get: () => wvBtn, configurable: true },
  });
  const {
    $,
    MAPS,
    REAL,
    WK,
    ambFog,
    canvas,
    controls,
    giUpdate,
    scene,
    tr,
    walkFree,
    walkHolder,
    walkLevel,
    walkLevelUnder,
    walkList,
    walkPlayer,
    walkSolids,
    walkUi,
    walkWake,
  } = o;
  /**
   * Puts the player where their role starts (master plan G2): a CEO just inside the door of the CEO's office, facing
   * out; any other role where they stood last time on this map, or at reception (the PM room on a map without one).
   */
  function walkPlace() {
    WK.pmRoom.updateMatrixWorld(true);
    WK.pos.copy(WK.pmRoom.localToWorld((WK.pmSpawn ?? new THREE.Vector3(0.1, 0, 1.35)).clone()));
    WK.y = walkLevelUnder(WK.pos.x, WK.pos.z, WK.pos.y); // a PM room upstairs starts upstairs
    WK.pos.y = 0;
    WK.vel.set(0, 0, 0);
    WK.yaw = WK.lay.pmFace ?? 0; // the way out of the PM room
    WK.camYaw = WK.yaw + Math.PI;
    WK.pitch = 0.38; // a little higher over the shoulder: desks and people below in view (G8.1)
    const ceo = roleOf(store) === "ceo";
    if (!ceo && WK.reception) {
      WK.reception.at.updateMatrixWorld(true);
      WK.reception.at.getWorldPosition(WK.pos);
      WK.y = walkLevelUnder(WK.pos.x, WK.pos.z, 0);
      WK.pos.y = 0;
      WK.yaw = WK.reception.yaw;
      WK.camYaw = WK.yaw + Math.PI;
    }
    // where the player stood last time on this map, when that spot is still free floor (never for a CEO)
    let s = null;
    try {
      s = JSON.parse(store(`office.pose.${WK.map}`) ?? "null");
    } catch {}
    if (WK.dirty) walkSolids();
    const f = !ceo && s && walkFree(s.x, s.z, s.y ?? 0);
    if (f) {
      WK.pos.set(f.x, 0, f.z);
      WK.y = f.y;
      WK.yaw = s.yaw;
      WK.camYaw = s.camYaw;
      WK.pitch = s.pitch;
    }
    WK.cur = WK.dist;
    WK.placed = true;
    // started at reception: the receptionist greets the player (G6), and the lobby needs no other word
    if (!ceo && WK.reception && !f) o.walkHint("Sảnh", tr("Lễ tân: chào mừng {x} đến công ty!", { x: ROLES[roleOf(store)] }));
    walkWake(600);
  }
  /** Keeps where the player stands on this map, so the next open starts there. */
  function walkSave() {
    if (!WK.placed) return;
    const r = (v) => Math.round(v * 100) / 100;
    store(
      `office.pose.${WK.map}`,
      JSON.stringify({ x: r(WK.pos.x), y: walkLevel(WK.y), z: r(WK.pos.z), yaw: r(WK.yaw), camYaw: r(WK.camYaw), pitch: r(WK.pitch) }),
    );
  }
  addEventListener("pagehide", () => WK.on && walkSave());
  /** Another map: the same data and theme, built again by the other layout. */
  function setMap(id, force = false) {
    if (id === WK.map || !MAPS[id]) return;
    const need = !force && o.mapNeed(id);
    if (need) {
      // locked: the company has not grown enough yet; the menu goes back to the map on screen
      if (o.mapSel) o.mapSel.value = WK.map;
      return void o.showMissions(tr("{m} mở khoá khi doanh thu ảo đạt {v}.", { m: tr(MAPS[id].name), v: "$" + need.toLocaleString("en-US") }));
    }
    WK.map = id;
    WK.respawn = true;
    store("office.map", id);
    o.build(o.T_CUR);
  }
  /** Enters or leaves walk view. The world is not rebuilt: only the camera, the player and the controls change. */
  function setWalk(on) {
    if (on === WK.on || (on && !WK.pmRoom)) return;
    WK.on = on;
    o.resize(); // walk view draws at the display's density (camera.js)
    for (const ob of REAL.ceils ?? []) ob.castShadow = on;
    for (const ob of WK.roofs ?? []) ob.visible = on; // the office's roof: outside in walk view, never over the overview
    if (WK.cam && WK.cam.far < 2600) (WK.cam.far = 2600), WK.cam.updateProjectionMatrix(); // a camera made before the city
    giUpdate(); // the shaded floor changes the bounce light
    controls.enabled = !on;
    walkUi.style.display = on ? "block" : "none";
    wvBtn.setAttribute("aria-pressed", on);
    wvBtn.textContent = tr(on ? "Đi bộ: bật" : "Đi bộ: tắt");
    if (on) {
      const r = canvas.parentElement.getBoundingClientRect();
      WK.cam ??= new THREE.PerspectiveCamera(60, r.width / r.height, 0.15, 2600); // the city to the fog's end (H5)
      walkPlayer();
      if (WK.dirty) walkSolids();
      if (!WK.placed) walkPlace();
      scene.add(walkHolder);
      WK.intro = performance.now(); // the camera flies down from the overview (stepWalk) for INTRO_MS
      canvas.focus();
      // the pointer is taken at once: the mouse looks, no cursor shows, Esc gives it back
      WK.free = false;
      o.lockPointer(true);
    } else {
      walkSave();
      o.decorDrop(); // a decoration in hand goes down where the player stands (G5)
      scene.remove(walkHolder);
      WK.fly = false;
      walkUi.dataset.fly = "";
      walkList(false);
      for (const k in WK.keys) WK.keys[k] = false;
      o.lockPointer(false);
    }
    store("office.view", on ? "walk" : "over");
    ambFog();
    walkWake();
  }
  const wvBtn = document.createElement("button");
  wvBtn.className = "chip";
  wvBtn.id = "of-walkview";
  wvBtn.setAttribute("aria-pressed", "false");
  wvBtn.title = "Shift+Tab";
  wvBtn.textContent = tr("Đi bộ: tắt");
  wvBtn.onclick = () => setWalk(!WK.on);
  $("fit").before(wvBtn);
}
