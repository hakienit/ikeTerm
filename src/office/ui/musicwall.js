import * as THREE from "three";
/**
 * The music wall (master plan H3): the YouTube player mounted on the cafeteria's back wall. It stays the real DOM
 * player (it takes clicks): while mounted, a transform recomputed each frame lays its box over the wall's screen as the
 * walk view's camera sees it. E at the wall mounts it and brings the camera before it; Esc gives the camera back. The
 * ceiling speakers set the volume by the nearest one, and the street hears nothing. A chip on the HUD says what plays
 * and takes the player off the wall again.
 * ponytail: the player draws over the canvas, so a person walking before the wall passes behind it; it is hidden when
 * the wall is out of reach or faces away. A cut-out in the canvas would let people pass in front.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupMusicWall(o) {
  const { $, WK, tr } = o;
  const player = $("player"),
    chip = $("nowchip");
  let raf = 0,
    back = null; // the camera as it was before E brought it to the wall
  const wall = () => (WK.on && WK.musicWall?.world === o.world ? WK.musicWall : null);
  const v = new THREE.Vector3();

  /** The CSS matrix3d that takes the box (0,0)-(w,h) to the four screen points `q` (top left, top right, bottom right, bottom left). */
  function quadMatrix(w, h, q) {
    // the projective map of the unit square to the quad, then the box scaled to the unit square
    const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q,
      dx1 = x1 - x2,
      dx2 = x3 - x2,
      sx = x0 - x1 + x2 - x3,
      dy1 = y1 - y2,
      dy2 = y3 - y2,
      sy = y0 - y1 + y2 - y3,
      den = dx1 * dy2 - dx2 * dy1,
      g = (sx * dy2 - dx2 * sy) / den,
      hh = (dx1 * sy - sx * dy1) / den,
      a = x1 - x0 + g * x1,
      b = x3 - x0 + hh * x3,
      d = y1 - y0 + g * y1,
      e = y3 - y0 + hh * y3;
    return `matrix3d(${a / w},${d / w},0,${g / w},${b / h},${e / h},0,${hh / h},0,0,1,0,${x0},${y0},0,1)`;
  }
  function frame() {
    raf = requestAnimationFrame(frame);
    const W = wall(),
      cam = WK.cam;
    let q = null;
    if (W && cam && !player.hidden && Math.hypot(WK.pos.x - W.x, WK.pos.z - W.z) < 14 && (WK.pos.z - W.z) * W.nz > 0.6) {
      const box = o.viewSize ?? o.canvas.getBoundingClientRect(),
        bw = player.offsetWidth,
        bh = player.offsetHeight,
        hw = W.w / 2,
        hh = (W.w * bh) / bw / 2; // the screen takes the box's own shape
      q = [
        [-hw, hh],
        [hw, hh],
        [hw, -hh],
        [-hw, -hh],
      ].map(([dx, dy]) => {
        v.set(W.x + dx * W.nz, W.y + dy, W.z + 0.05 * W.nz).project(cam);
        return v.z > 1 ? null : [(v.x * 0.5 + 0.5) * box.width, (-v.y * 0.5 + 0.5) * box.height];
      });
      if (q.includes(null)) q = null;
      else player.style.transform = quadMatrix(bw, bh, q);
    }
    player.style.visibility = q ? "" : "hidden"; // out of sight it plays on
  }
  /** Mounts the player on the wall, or takes it off (back to its floating box). */
  function mount(on) {
    if (on === player.classList.contains("wall")) return;
    player.classList.toggle("wall", on);
    cancelAnimationFrame(raf);
    player.style.transform = player.style.visibility = "";
    if (on) frame();
    chipShow();
  }
  /** E at the wall: the player goes up, and the camera stands before it, looking at it. */
  function focus() {
    const W = wall();
    if (!W) return;
    if (player.hidden) $("music").click();
    mount(true);
    back ??= { x: WK.pos.x, z: WK.pos.z, yaw: WK.yaw, camYaw: WK.camYaw, pitch: WK.pitch, fp: WK.fp };
    WK.pos.set(W.x, WK.pos.y, W.z + W.nz * 3.4);
    Object.assign(WK, { fp: true, pitch: 0, camYaw: W.nz > 0 ? 0 : Math.PI, yaw: W.nz > 0 ? Math.PI : 0 }); // the camera looks along -z at yaw 0
    o.lockPointer(false);
    WK.free = true; // the cursor is for the player's buttons
    o.walkWake?.(1500);
  }
  function unfocus() {
    if (!back) return;
    WK.pos.set(back.x, WK.pos.y, back.z);
    Object.assign(WK, { yaw: back.yaw, camYaw: back.camYaw, pitch: back.pitch, fp: back.fp });
    back = null;
    o.walkWake?.(1500);
  }
  o.musicWall = focus;
  o.onDoc("keydown", (e) => e.key === "Escape" && unfocus());

  // the HUD's chip: what plays while the player hangs on the wall; a click brings the player back to the HUD
  function chipShow() {
    chip.hidden = !player.classList.contains("wall") || player.hidden;
    chip.textContent = $("ytNow").textContent || "♪";
    chip.title = tr("Đưa trình phát nhạc về HUD");
  }
  chip.onclick = () => (unfocus(), mount(false));
  new MutationObserver(chipShow).observe($("ytNow"), { childList: true, characterData: true, subtree: true });
  new MutationObserver(() => (player.hidden && mount(false), chipShow())).observe(player, { attributes: true, attributeFilter: ["hidden"] });

  // The speakers: the volume falls from full under one to a third 14 m away, and to nothing out in the street.
  // Outside walk view, and on maps without speakers, the player keeps its full volume.
  let vol = -1;
  const iv = setInterval(() => {
    const f = $("ytIframe");
    if (!f?.contentWindow) return void (vol = -1);
    let want = 100;
    if (WK.on && WK.speakers?.world === o.world) {
      const S = WK.speakers,
        d = Math.min(...S.at.map(([x, z]) => Math.hypot(WK.pos.x - x, WK.pos.z - z)), ...S.rooms.map((c) => Math.hypot(WK.pos.x - c.pos.x, WK.pos.z - c.pos.z)));
      want = WK.outside ? 0 : Math.round(35 + 65 * Math.min(1, Math.max(0, (14 - d) / 10)));
    }
    if (want === vol) return;
    vol = want;
    WK.musicVol = want; // for the checks
    f.contentWindow.postMessage(JSON.stringify({ event: "command", func: "setVolume", args: [want] }), "*");
  }, 500);
  o.cleanups.push(() => (clearInterval(iv), cancelAnimationFrame(raf)));
}
