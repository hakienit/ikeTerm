import * as THREE from "three";

/**
 * The overview camera: fit the map, fly to a room, resize.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupCamera(o) {
  Object.defineProperties(o, {
    fit: { get: () => fit, configurable: true },
    flyTo: { get: () => flyTo, configurable: true },
    renderRoomChips: { get: () => renderRoomChips, configurable: true },
    resize: { get: () => resize, configurable: true },
    stepFly: { get: () => stepFly, configurable: true },
  });
  const { $, DIR, VIEW, WK, camera, canvas, cleanups, controls, labelR, post, renderer, tr } = o;
  function resize() {
    const r = canvas.parentElement.getBoundingClientRect();
    if (!r.width || !r.height) return;
    o.viewSize = r;
    const asp = r.width / r.height;
    camera.left = -VIEW * asp;
    camera.right = VIEW * asp;
    camera.top = VIEW;
    camera.bottom = -VIEW;
    camera.updateProjectionMatrix();
    // One buffer pixel per screen point saves about 150 MB of GPU memory at 2×; walk view on a machine with more than
    // 8 GB draws at the display's own density (up to 2×), sharp like a game (user, 2026-11-23)
    // (not while the effects of quality level 0 are too dear at that density: "thin", walk.js)
    const pr = WK.on && o.options.ramGB > 8.5 && !(WK.q.level === 0 && WK.q.thin) ? Math.min(devicePixelRatio, 2) : 1;
    renderer.setPixelRatio(pr);
    renderer.setSize(r.width, r.height, false);
    post.setPixelRatio(pr);
    // their buffers exist only at quality level 0, the one level that draws them (about 110 MB, master plan D5)
    if (WK.q.level) post.setSize(1, 1);
    else post.setSize(r.width, r.height);
    if (WK.cam) {
      WK.cam.aspect = asp;
      WK.cam.updateProjectionMatrix();
    }
    labelR.setSize(r.width, r.height);
    o.invalidate();
    if (!o.sized && o.world) {
      o.sized = true;
      fit(); // the Office opens on the overview
    }
  }
  const ro = new ResizeObserver(resize);
  ro.observe(canvas.parentElement);
  cleanups.push(() => ro.disconnect());
  function flyTo(target, zoom) {
    o.fly = { from: controls.target.clone(), to: target.clone(), z0: camera.zoom, z1: zoom, k: 0 };
    o.invalidate();
  }
  function stepFly(dt) {
    o.fly.k = Math.min(1, o.fly.k + dt * (o.reduced ? 10 : 2.2));
    const e = 1 - Math.pow(1 - o.fly.k, 3);
    controls.target.lerpVectors(o.fly.from, o.fly.to, e);
    camera.zoom = o.fly.z0 + (o.fly.z1 - o.fly.z0) * e;
    camera.updateProjectionMatrix();
    camera.position.copy(controls.target).addScaledVector(DIR, 60);
    camera.lookAt(controls.target);
    controls.update();
    o.needs = true;
    if (o.fly.k >= 1) o.fly = null;
  }
  // Zoom that fits the whole world in the view, from its bounding box corners in camera space.
  function fit() {
    // a map's backdrop (a city below a tower floor) is scenery, not the office: the overview frames the office
    const backdrop = o.world.userData.backdrop;
    backdrop?.removeFromParent();
    const f = WK.lay?.frame, // a map whose walkable street lies outside its building frames the building
      box = f ? new THREE.Box3(new THREE.Vector3(f.x0, 0, f.z0), new THREE.Vector3(f.x1, f.y1 ?? 3, f.z1)) : new THREE.Box3().setFromObject(o.world),
      c = box.getCenter(new THREE.Vector3());
    if (backdrop) o.world.add(backdrop);
    const view = new THREE.Matrix4().lookAt(DIR, new THREE.Vector3(), new THREE.Vector3(0, 1, 0)).invert();
    const p = new THREE.Box3();
    for (const x of [box.min.x, box.max.x])
      for (const y of [box.min.y, box.max.y]) for (const z of [box.min.z, box.max.z]) p.expandByPoint(new THREE.Vector3(x, y, z).applyMatrix4(view));
    const zoom = 0.94 * Math.min((camera.right - camera.left) / (p.max.x - p.min.x), (camera.top - camera.bottom) / (p.max.y - p.min.y));
    flyTo(c, zoom);
    setRoomPressed(-1);
  }
  function renderRoomChips() {
    const box = $("roomChips");
    if (!box) return;
    box.innerHTML = "";
    o.roomCenters.forEach((r, i) => {
      const b = document.createElement("button");
      b.className = "chip";
      b.textContent = tr(r.name);
      b.onclick = () => {
        o.roomToggle(i);
        // roomToggle marks the chips itself
      };
      box.append(b);
    });
  }
  function setRoomPressed(i) {
    o.roomPressed(i);
  }
  $("fit").onclick = fit;
  camera.position.copy(DIR).multiplyScalar(60);
  controls.target.set(0, 0.5, 0.8);
  camera.zoom = 0.72;
  camera.updateProjectionMatrix();
}
