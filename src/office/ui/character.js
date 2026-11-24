import * as THREE from "three";
import { ROLES } from "../game/role.js";
/**
 * The character screen (master plan H2): the player card opens it. The six roles with what each starts as, and the
 * outfits as a grid; the player turns to face the walk view's camera, so the choice shows at once on the real person,
 * full body, in the real light. The card's face is a picture taken of that person's head.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupCharacter(o) {
  const { $, PEOPLE, WK, tr } = o;
  const box = $("charBox"),
    card = $("player-card");
  // a role is authority and a starting point, never a limit (game/role.js)
  const STARTS = {
    ceo: "Chủ công ty. Bắt đầu ở phòng CEO.",
    cto: "Dẫn kỹ thuật cả công ty. Bắt đầu ở sảnh.",
    em: "Quản lý các nhóm kỹ sư. Bắt đầu ở sảnh.",
    lead: "Dẫn một nhóm. Bắt đầu ở sảnh.",
    architect: "Thiết kế hệ thống. Bắt đầu ở sảnh.",
    senior: "Tự tay làm việc khó. Bắt đầu ở sảnh.",
  };
  let back = null, // the camera as it was before the screen opened
    turn = 0;
  function draw() {
    const groups = [
      ["Nam", Object.entries(PEOPLE).filter(([, [vi]]) => !vi.startsWith("Nữ"))],
      ["Nữ", Object.entries(PEOPLE).filter(([, [vi]]) => vi.startsWith("Nữ"))],
    ];
    box.innerHTML =
      `<h4>${tr("Nhân vật")}</h4><div class="char-roles" role="radiogroup" aria-label="${tr("Vai")}">` +
      Object.entries(ROLES)
        .map(([id, name]) => `<button role="radio" data-role="${id}" aria-checked="${id === WK.role}"><b>${name}</b><span>${tr(STARTS[id])}</span></button>`)
        .join("") +
      `</div><p class="sub">${tr("Vai không giới hạn việc bạn được làm.")}</p>` +
      groups
        .map(
          ([g, list]) =>
            `<h5>${tr("Trang phục")} · ${tr(g)}</h5><div class="char-grid" role="radiogroup" aria-label="${tr("Trang phục")} · ${tr(g)}">` +
            list.map(([id, [vi]]) => `<button role="radio" data-pm="${id}" aria-checked="${id === WK.pm}">${tr(vi).replace(/^[^·]*·\s*/, "")}</button>`).join("") +
            "</div>",
        )
        .join("");
  }
  function show(on) {
    if (on === !box.hidden) return;
    box.hidden = !on;
    card.setAttribute("aria-expanded", String(on));
    if (on) {
      draw();
      if (!WK.on) o.setWalk(true);
      // the cursor is for the screen: the scene stops following the mouse until a click on it (walk/input.js)
      o.lockPointer(false);
      WK.free = true;
      // the player turns to face the camera (the camera stays where the room lets it stand), once the flight down
      // from the overview is over
      clearInterval(turn);
      turn = setInterval(() => {
        if (WK.intro || !WK.placed) return;
        clearInterval(turn);
        if (box.hidden) return;
        back = { yaw: WK.yaw, pitch: WK.pitch };
        Object.assign(WK, { yaw: WK.camYaw, pitch: 0.12 }); // the body faces (sin yaw, cos yaw), the camera looks the other way
        o.walkWake?.(1500);
      }, 100);
      portraitSoon();
    } else if (back) {
      Object.assign(WK, back);
      back = null;
    }
    o.walkWake?.(1500);
  }
  card.onclick = () => show(box.hidden);
  box.onclick = (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    if (b.dataset.role) o.setRole(b.dataset.role);
    if (b.dataset.pm) o.setPm(b.dataset.pm);
    draw();
    portraitSoon();
    o.walkWake?.(1500);
  };
  o.onDoc("keydown", (e) => e.key === "Escape" && show(false));
  o.onDoc("pointerdown", (e) => !box.hidden && !e.target.closest?.("#of-charBox, #of-player-card") && e.target.closest?.("#of-hud, aside") && show(false));

  // The face on the card: the player's head drawn once to the canvas with a camera of its own, copied from there in
  // the same turn (the next frame draws the scene again before anything shows), and kept per outfit.
  const faces = new Map(),
    cam = new THREE.PerspectiveCamera(8.5, 1, 0.1, 30), // a long lens from 3 m: nearer, a person fades out of the camera's way
    at = new THREE.Vector3();
  function portrait() {
    const id = WK.pm,
      head = o.walkRig?.human.root.getObjectByName("Bip01_Head");
    if (faces.has(id)) return void (($("face").style.backgroundImage = `url(${faces.get(id)})`), ($("face").textContent = ""));
    if (!head || !WK.on || WK.intro || WK.fly) return false; // (in free fly the camera has left the body)
    o.walkHolder.updateMatrixWorld(true);
    head.getWorldPosition(at);
    if (Math.hypot(at.x - WK.pos.x, at.z - WK.pos.z) > 1.5 || at.y - WK.pos.y < 1) return false; // not yet standing in their place
    const c = o.renderer.domElement,
      S = Math.min(c.width, c.height);
    cam.aspect = c.width / c.height;
    cam.updateProjectionMatrix();
    cam.position.set(at.x + Math.sin(WK.yaw) * 3, at.y + 0.15, at.z + Math.cos(WK.yaw) * 3); // before the face
    cam.lookAt(at.x, at.y + 0.07, at.z);
    // the person's meshes carry the bounding sphere of their rest pose: this narrow camera would cull them by it
    const skins = [];
    o.walkRig.human.root.traverse((n) => n.isMesh && n.frustumCulled && (skins.push(n), (n.frustumCulled = false)));
    cam.updateMatrixWorld();
    o.draw(cam); // the scene's own draw: it also aims the walk view's see-through (what stands before the head) at this camera
    for (const n of skins) n.frustumCulled = true;
    const cv = Object.assign(document.createElement("canvas"), { width: 128, height: 128 });
    cv.getContext("2d").drawImage(c, (c.width - S) / 2, (c.height - S) / 2, S, S, 0, 0, 128, 128);
    faces.set(id, cv.toDataURL("image/jpeg", 0.85));
    o.invalidate();
    return portrait();
  }
  let tries = 0,
    timer = 0;
  /** The person is read and dressed over a few timer turns: try until they stand there. */
  function portraitSoon() {
    clearInterval(timer);
    tries = 0;
    // (not on the first turns: a person just put on is not yet posed)
    timer = setInterval(() => ++tries > 2 && (portrait() !== false || tries > 30) && clearInterval(timer), 400);
  }
  o.cleanups.push(() => (clearInterval(timer), clearInterval(turn)));
  o.portraitSoon = portraitSoon;
}
