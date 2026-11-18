// Office view: agents as chibis in a 3D office. Ported from the approved previews
// docs/ui-sandbox/2026-11-13-office-chibi-themes.html and 2026-11-16-office-monitor.html (lobby, Monitor room);
// src/components/OfficeView.tsx feeds it data.
// Plain JS like the preview; its types live in scene.d.ts.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { CSS2DRenderer, CSS2DObject } from "three/addons/renderers/CSS2DRenderer.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { chibiLib } from "./chibi.js";
import { AMBIENCE, resolveAmbience, weatherChoices } from "./ambience.js";
import "./office.css";

const MARKUP = `<div id="of-app">
  <main>
    <canvas id="of-c" tabindex="0" aria-label="Văn phòng chibi của các agent. Bấm vào một nhân vật để xem chi tiết."></canvas>
    <nav id="of-hud" aria-label="Office">
      <div class="grp" role="group" aria-labelledby="of-hLook"><span class="h" id="of-hLook">Giao diện</span>
        <div class="dd" id="of-theme"></div><div class="dd" id="of-ctype"></div>
        <div class="dd" id="of-aSeason"></div><div class="dd" id="of-aWeather"></div><div class="dd" id="of-aTime"></div><div class="dd" id="of-aFest"></div></div>
      <button class="chip" id="of-assign" style="color:var(--acc);border-color:var(--acc)">+ Giao việc</button>
      <div class="grp" role="group" aria-labelledby="of-hRooms"><span class="h" id="of-hRooms">Phòng</span>
        <button class="chip" id="of-fit">Toàn cảnh</button>
        <span id="of-roomChips" style="display:contents"></span></div>
      <div class="grp" role="group" aria-labelledby="of-hSet"><span class="h" id="of-hSet">Cài đặt</span>
        <button class="chip" id="of-walk" aria-pressed="true">Đi lại: bật</button>
        <button class="chip" id="of-sound" aria-pressed="true">Âm báo: bật</button>
        <button class="chip" id="of-music" aria-expanded="false" aria-controls="of-player">♪ Nhạc</button>
        <button class="chip" id="of-help" aria-expanded="false" aria-controls="of-legend">? Chú thích</button></div>
    </nav>
    <div id="of-legend" hidden>
      <span class="chip"><span class="dot" style="background:var(--busy)"></span>busy: gõ phím</span>
      <span class="chip"><span class="dot" style="background:var(--waiting)"></span>waiting: bóng thoại !</span>
      <span class="chip"><span class="dot" style="background:var(--shell)"></span>shell: canh lọ thuốc</span>
      <span class="chip"><span class="dot" style="background:var(--error)"></span>stuck: hào quang đỏ</span>
      <span class="chip"><span class="dot" style="background:var(--idle)"></span>idle: ngủ gật Zz</span>
      <span class="chip">chibi nhỏ trước bàn = subagent / tác vụ nền của agent đó (mỗi cái 1 chibi)</span>
      <span class="chip">cầm bảng = subagent · laptop = bash · kính lúp = monitor · sách = workflow</span>
      <span class="chip">đèn lồng = port dev server</span>
      <span class="chip">cùng worktree: nói tại chỗ · cùng room: main đi bộ sang · khác room: culi chạy việc</span>
      <span class="chip"><span class="dot" style="background:#7c7cf5"></span>giao việc cho subagent</span>
      <span class="chip"><span class="dot" style="background:#3ecf8e"></span>subagent trả kết quả</span>
      <span class="chip"><span class="dot" style="background:#f5a524"></span>session nhắn session</span>
      <span class="chip"><span class="dot" style="background:#c084fc"></span>worktree merge</span>
      <span class="chip">1 phòng = 1 project · 1 góc = 1 worktree · sân sau = session --bg</span>
      <span class="chip">Một tầng văn phòng: sảnh · phòng các project · phòng Monitor, nối bằng một hành lang; sân sau chạy dọc phía trước</span>
      <span class="chip">Phòng Monitor: mỗi monitor 1 người canh, đèn = trạng thái (xanh chạy, vàng có sự kiện, đỏ lỗi, xám tạm dừng)</span>
      <span class="chip">Culi mũ cam (ở sảnh) chạy tin giữa các phòng · culi mũ xanh (ở phòng Monitor) mang sự kiện tới session đích</span>
    </div>
    <div id="of-labels"></div>
    <section id="of-player" hidden aria-label="YouTube">
      <div class="main">
        <div class="grip" id="of-ytGrip" role="separator" aria-label="Kéo để đổi cỡ" title="Kéo để đổi cỡ"></div>
        <div class="bar" id="of-ytBar"><button type="button" class="ic add" id="of-ytAdd" aria-label="Thêm link YouTube" title="Thêm link YouTube" aria-expanded="false" aria-controls="of-ytForm"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg></button>
          <span class="now" id="of-ytNow">♪</span>
          <form id="of-ytForm" hidden><input id="of-ytUrl" type="url" placeholder="Dán link YouTube rồi Enter" aria-label="Dán link YouTube rồi Enter"></form>
          <button type="button" class="ic" id="of-ytPrev" aria-label="Bài trước" title="Bài trước"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 20 9 12l10-8v16Z"/><path d="M5 19V5"/></svg></button><button type="button" class="ic" id="of-ytNext" aria-label="Bài sau" title="Bài sau"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m5 4 10 8-10 8V4Z"/><path d="M19 5v14"/></svg></button>
          <button type="button" class="ic" id="of-ytShuffle" aria-pressed="false" aria-label="Phát ngẫu nhiên" title="Phát ngẫu nhiên"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m18 14 4 4-4 4"/><path d="m18 2 4 4-4 4"/><path d="M2 18h1.97a4 4 0 0 0 3.3-1.7l5.46-8.6a4 4 0 0 1 3.3-1.7H22"/><path d="M2 6h1.97a4 4 0 0 1 3.3 1.7l.5.8"/><path d="M22 18h-6.04a4 4 0 0 1-3.3-1.8l-.5-.7"/></svg></button>
          <button type="button" class="ic" id="of-ytSideBtn" aria-label="Danh sách nhạc đã lưu" title="Danh sách nhạc đã lưu" aria-controls="of-ytSide" aria-expanded="true"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6h18"/><path d="M3 12h18"/><path d="M3 18h12"/></svg></button>
          <button type="button" class="ic" id="of-ytMin" aria-label="Thu nhỏ" title="Thu nhỏ"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/></svg></button><button type="button" class="ic" id="of-ytStop" aria-label="Tắt nhạc" title="Tắt nhạc"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg></button></div>
        <div id="of-ytFrame"></div>
        <span class="hint" id="of-ytMsg"></span>
      </div>
      <aside id="of-ytSide" aria-label="Danh sách nhạc đã lưu"><div class="h">Đã lưu</div><ul id="of-ytList"></ul></aside>
    </section>
    <div id="of-asks" aria-label="Agent đang hỏi"></div>
    <div id="of-card" role="dialog" aria-label="Chi tiết agent"></div>
    <div id="of-monCard" role="dialog" aria-label="Monitor"></div>
    <dialog id="of-assignDlg" aria-labelledby="of-assignTitle">
      <form method="dialog" id="of-assignForm">
        <h3 id="of-assignTitle">Giao việc cho agent mới</h3>
        <div class="field"><span>Worktree</span><div class="dd" id="of-aWt"></div></div>
        <div class="field"><span>Agent</span><div class="dd" id="of-aAgent"></div></div>
        <label>Việc cần làm<textarea id="of-aPrompt" rows="4" required placeholder="Ví dụ: viết e2e test cho Office view"></textarea></label>
        <p class="hint">Mở tab agent mới trong worktree đó, dán prompt khi agent sẵn sàng. Một bàn mới xuất hiện trong góc worktree.</p>
        <div class="actions"><button value="cancel" formnovalidate>Huỷ</button><button value="ok" class="primary">Giao việc</button></div>
      </form>
    </dialog>
    <div id="of-note" hidden>Kéo trái để xoay, kéo phải hoặc 2 ngón để di chuyển, cuộn để zoom. Bấm tên phòng để bay tới. Toàn bộ hình vẽ bằng code, không có asset. Chỉ vẽ khi có thay đổi, tối đa 30 fps.</div>
  </main>
  <footer id="of-timeline">
    <button id="of-play" aria-label="Phát lại">▶</button>
    <span class="chip" id="of-tLabel">bây giờ</span>
    <input type="range" id="of-t" min="-1800" max="0" step="5" value="0" aria-label="Thời điểm (30 phút qua)">
    <span class="chip">−30 phút … bây giờ</span>
  </footer>
</div>`;
const FONTS =
  "https://fonts.googleapis.com/css2?family=Cinzel:wght@500;700&family=UnifrakturMaguntia&family=Nunito:wght@600;800&family=Orbitron:wght@600;700&family=Shippori+Mincho:wght@600;700&display=swap";
let mounts = 0;

/** The people of the Office: Microsoft Rocketbox avatar id and the name its menu shows, in Vietnamese and English. */
export const OFFICE_PEOPLE = {
  Business_Male_07: ["Nam · sơ mi trắng, quần jean", "Man · white shirt, jeans"],
  Business_Male_02: ["Nam · vest xanh navy", "Man · navy suit"],
  Business_Male_04: ["Nam · áo khoác ô liu", "Man · olive jacket"],
  Business_Male_06: ["Nam · sơ mi trắng, quần tây", "Man · white shirt, trousers"],
  Male_Adult_02: ["Nam · áo len be", "Man · beige sweater"],
  Male_Adult_03: ["Nam · áo khoác xám", "Man · grey jacket"],
  Male_Adult_04: ["Nam · hoodie", "Man · hoodie"],
  Male_Adult_05: ["Nam · áo gi-lê", "Man · waistcoat"],
  Male_Adult_06: ["Nam · áo đỏ", "Man · red top"],
  Male_Adult_08: ["Nam · sơ mi xanh nhạt", "Man · light blue shirt"],
  Male_Adult_09: ["Nam · áo thun đen", "Man · black T-shirt"],
  Male_Adult_10: ["Nam · áo khoác đỏ", "Man · red jacket"],
  Male_Adult_11: ["Nam · áo thun ô liu", "Man · olive T-shirt"],
  Male_Adult_12: ["Nam · áo khoác jean", "Man · denim jacket"],
  Business_Female_01: ["Nữ · vest đen", "Woman · black suit"],
  Business_Female_02: ["Nữ · blazer đỏ", "Woman · red blazer"],
  Business_Female_03: ["Nữ · vest be", "Woman · beige suit"],
  Female_Adult_01: ["Nữ · áo hồng", "Woman · pink top"],
  Female_Adult_02: ["Nữ · sơ mi trắng", "Woman · white shirt"],
  Female_Adult_03: ["Nữ · áo tím", "Woman · purple top"],
  Female_Adult_04: ["Nữ · áo khoác nâu", "Woman · brown jacket"],
  Female_Adult_05: ["Nữ · sơ mi hồng", "Woman · pink shirt"],
  Female_Adult_07: ["Nữ · áo khoác nâu, quần jean", "Woman · brown jacket, jeans"],
  Female_Adult_08: ["Nữ · áo xám", "Woman · grey top"],
  Female_Adult_09: ["Nữ · áo khoác be", "Woman · beige jacket"],
  Female_Adult_11: ["Nữ · váy nâu", "Woman · brown dress"],
};
/** The clips the people play, one file each under public/office/people/clips/. */
export const OFFICE_CLIPS = [
  "idle_look_around_01",
  "idle_neutral_01",
  "run_neutral",
  "sit_table_breathe_01",
  "sit_table_gestic_thoughtful",
  "sit_table_idle_look_around",
  "sit_table_idle_relaxed_01",
  "sit_table_idle_roll_head",
  "sit_table_idle_scratch_head",
  "sit_table_idle_waiting_01",
  "sit_table_idle_yawn",
  "walk_neutral",
  "work_table",
];
/** The Poly Haven scenery, one file each under public/office/env/<kind of object>/; "materials" are textures, the rest models. */
export const OFFICE_ENV = {
  materials: ["brick", "floor"],
  seating: ["sofa_03", "modern_arm_chair_01", "metal_stool_01"],
  tables: ["modern_coffee_table_01"],
  plants: ["potted_plant_04"],
  storage: ["steel_frame_shelves_03"],
  lighting: ["hanging_industrial_lamp"],
  kitchen: ["CoffeeCart_01"],
};
const assetFiles = {};
/** Loads one of the Office's asset files (the env files fill window.WALKENV, the people files window.WALK) once per page. */
export const officeAsset = (url) =>
  (assetFiles[url] ??= new Promise((ok, no) => {
    const sc = document.createElement("script");
    sc.src = url;
    sc.onload = ok;
    sc.onerror = () => {
      delete assetFiles[url];
      no(new Error("missing " + url));
    };
    document.head.append(sc);
  }));
/** Loads the people from `base`people/: one file per avatar and one per clip, each adding its part to window.WALK. */
/** Loads the scenery from `base`env/. It is optional: a file that is missing only leaves its piece out. */
export const officeEnv = (base) =>
  Promise.allSettled(Object.entries(OFFICE_ENV).flatMap(([kind, names]) => names.map((n) => officeAsset(`${base}env/${kind}/${n}.js`))));
export const officePeople = (base) =>
  Promise.all([...Object.keys(OFFICE_PEOPLE), ...OFFICE_CLIPS.map((c) => "clips/" + c)].map((f) => officeAsset(`${base}people/${f}.js`)));

// ---------- typing hands: shared by the Office and the Settings catalogue ----------
const ik = {
  a: new THREE.Vector3(),
  b: new THREE.Vector3(),
  c: new THREE.Vector3(),
  t: new THREE.Vector3(),
  v1: new THREE.Vector3(),
  v2: new THREE.Vector3(),
  ax0: new THREE.Vector3(),
  ax1: new THREE.Vector3(),
  qa: new THREE.Quaternion(),
  qb: new THREE.Quaternion(),
  r0: new THREE.Quaternion(),
  r1: new THREE.Quaternion(),
  r2: new THREE.Quaternion(),
  tgt: new THREE.Vector3(),
  goal: new THREE.Vector3(),
};
const acosC = (v) => Math.acos(Math.max(-1, Math.min(1, v)));
/** Two-bone reach: turns the upper arm and bends the elbow so that the wrist comes to `target` (world). */
function armReach(upper, fore, hand, target) {
  const { a, b, c, v1, v2, ax0, ax1, qa, qb, r0, r1, r2 } = ik;
  upper.getWorldPosition(a);
  fore.getWorldPosition(b);
  hand.getWorldPosition(c);
  const lab = a.distanceTo(b),
    lcb = b.distanceTo(c),
    lat = Math.max(0.05, Math.min(lab + lcb - 0.004, a.distanceTo(target)));
  const ac = v1.copy(c).sub(a).normalize(),
    ab = v2.copy(b).sub(a).normalize(),
    acab0 = acosC(ac.dot(ab)),
    acab1 = acosC((lcb * lcb - lab * lab - lat * lat) / (-2 * lab * lat));
  ax0.copy(ac).cross(ab);
  if (ax0.lengthSq() < 1e-8) ax0.set(1, 0, 0);
  ax0.normalize();
  const babc0 = acosC(ik.t.copy(a).sub(b).normalize().dot(ax1.copy(c).sub(b).normalize())),
    babc1 = acosC((lat * lat - lab * lab - lcb * lcb) / (-2 * lab * lcb));
  const at = ik.t.copy(target).sub(a).normalize(),
    acat = acosC(ac.dot(at));
  ax1.copy(ac).cross(at);
  if (ax1.lengthSq() < 1e-10) ax1.copy(ax0);
  ax1.normalize();
  upper.getWorldQuaternion(qa).invert();
  fore.getWorldQuaternion(qb).invert();
  r0.setFromAxisAngle(v1.copy(ax0).applyQuaternion(qa).normalize(), acab1 - acab0);
  r1.setFromAxisAngle(v2.copy(ax0).applyQuaternion(qb).normalize(), babc1 - babc0);
  r2.setFromAxisAngle(v1.copy(ax1).applyQuaternion(qa).normalize(), acat);
  upper.quaternion.multiply(r0.multiply(r2));
  fore.quaternion.multiply(r1);
}
/** Scratch for the hand: its directions, the frame it has and the frame it should have, and turns. */
const hb = {
  x: new THREE.Vector3(),
  s: new THREE.Vector3(),
  n: new THREE.Vector3(),
  palm: new THREE.Vector3(),
  f: new THREE.Vector3(),
  d: new THREE.Vector3(),
  m0: new THREE.Matrix4(),
  m1: new THREE.Matrix4(),
  q0: new THREE.Quaternion(),
  q1: new THREE.Quaternion(),
  gq: new THREE.Quaternion(),
};
/** A hand's frame from two directions: along the fingers, and across the knuckles from the little finger to the index. */
function handBasis(m, along, across) {
  hb.x.copy(along).normalize();
  hb.n.copy(hb.x).cross(across).normalize(); // through the hand
  hb.s.copy(hb.n).cross(hb.x);
  return m.makeBasis(hb.x, hb.s, hb.n);
}
/** The rotation each finger bone has in the bind pose, where the hand lies flat: bone name to quaternion. */
function fingerRest(root) {
  const out = {},
    m = new THREE.Matrix4(),
    inv = new THREE.Matrix4();
  root.traverse((o) => {
    if (!o.isSkinnedMesh) return;
    const { bones, boneInverses } = o.skeleton,
      at = new Map(bones.map((b, i) => [b, i]));
    for (const b of bones) {
      const pi = at.get(b.parent);
      if (pi === undefined || out[b.name] || !b.name.includes("Finger")) continue;
      // the bone's own matrix in the bind pose: its parent's inverse bind matrix times its bind matrix
      out[b.name] = new THREE.Quaternion().setFromRotationMatrix(m.copy(boneInverses[pi]).multiply(inv.copy(boneInverses[at.get(b)]).invert()));
    }
  });
  return out;
}
/** Which way a finger curls on this skeleton: the turn of the middle finger that takes its tip towards `palm` (world). Found once per hand. */
function fingerAxis(p, arm, palm) {
  const f = arm.fingers[1],
    tip = p.root.getObjectByName(`Bip01_${arm.side}_Finger21`);
  if (!f || !tip) return null;
  let best = null,
    most = 0.002 * p.root.getWorldScale(ik.c).x * 100; // the avatar may be in centimetres or in metres
  for (const axis of ["x", "y", "z"])
    for (const sign of [1, -1]) {
      const was = f.rotation[axis];
      tip.getWorldPosition(ik.b);
      f.rotation[axis] = was + sign * 0.3;
      const moved = tip.getWorldPosition(ik.c).sub(ik.b).dot(palm);
      f.rotation[axis] = was;
      if (moved > most) {
        most = moved;
        best = { axis, sign };
      }
    }
  return best;
}
/**
 * Typing: wrists a little above the keys, hands palm down with the fingers along the keys, fingers tapping. The clip
 * under it only breathes, with the hands as they rest on the table's edge. `p.type` (0..1) blends in and out of the clip.
 */
export function personType(it, p, t) {
  p.rest ??= fingerRest(p.root);
  p.arm ??= ["L", "R"].map((side) => {
    const bone = (n) => p.root.getObjectByName(`Bip01_${side}_${n}`);
    return {
      side,
      upper: bone("UpperArm"),
      fore: bone("Forearm"),
      hand: bone("Hand"),
      fingers: [1, 2, 3, 4].map((k) => bone(`Finger${k}`)), // index, middle, ring, little
      joints: [1, 2, 3, 4].map((k) => bone(`Finger${k}1`)).filter(Boolean), // their second knuckles
      digits: [0, 1, 2, 3, 4]
        .flatMap((k) => ["", "1", "2"].map((j) => bone(`Finger${k}${j}`)))
        .filter((b) => b && p.rest[b.name])
        .map((b) => ({ bone: b, rest: p.rest[b.name] })),
      curl: undefined,
    };
  });
  const laptop = !!it.data.helper;
  for (const arm of p.arm) {
    if (!arm.upper || !arm.fore || !arm.hand) continue;
    const sd = arm.side === "L" ? 1 : -1; // the sitter faces +z: its left is +x
    // the wrist's place over the keyboard, in the agent's own frame; the hands drift along the keys as they type
    ik.t.set(sd * (laptop ? 0.09 : 0.12) + Math.sin(t * 1.7 + sd) * 0.012, 0.765 + Math.max(0, Math.sin(t * 13 + sd * 2)) * 0.005, laptop ? 0.37 : 0.25);
    it.group.localToWorld(ik.t);
    ik.tgt.copy(ik.t); // armReach uses the other scratch vectors: the goal keeps its own
    arm.upper.parent.updateWorldMatrix(true, false); // the chain down to the shoulder, once
    for (let pass = 0; pass < 2; pass++) {
      arm.upper.updateMatrixWorld(true); // then only the arm
      arm.hand.getWorldPosition(ik.goal).lerp(ik.tgt, p.type);
      armReach(arm.upper, arm.fore, arm.hand, ik.goal);
    }
    // fingers: out of the clip's loose fist, towards the flat hand of the bind pose
    for (const d of arm.digits) d.bone.quaternion.slerp(d.rest, 0.85 * p.type);
    const [index, middle, , little] = arm.fingers;
    if (index && middle && little) {
      // the hand as it is now, read from where its bones are
      arm.fore.updateMatrixWorld(true);
      arm.hand.getWorldPosition(ik.a);
      handBasis(hb.m0, middle.getWorldPosition(ik.b).sub(ik.a), index.getWorldPosition(ik.c).sub(little.getWorldPosition(ik.v1)));
      // "through the hand" comes out of the palm on the left hand and out of its back on the right
      if (arm.curl === undefined) arm.curl = fingerAxis(p, arm, hb.palm.copy(hb.n).multiplyScalar(sd));
      // the hand as it types: fingers forward and a little inwards, the index on the body's side, so palm down. The
      // knuckles sit a little above the wrist; the curl below brings the fingertips down onto the keys, not through them
      it.group.getWorldQuaternion(hb.gq);
      handBasis(hb.m1, hb.f.set(-sd * 0.22, 0.08, 1).applyQuaternion(hb.gq), hb.d.set(-sd, 0, 0).applyQuaternion(hb.gq));
      hb.q0.setFromRotationMatrix(hb.m1).multiply(hb.q1.setFromRotationMatrix(hb.m0).invert()); // the turn between the two, in the world
      hb.q0.multiply(arm.hand.getWorldQuaternion(hb.q1)); // the hand's new rotation in the world
      hb.q0.premultiply(arm.hand.parent.getWorldQuaternion(hb.q1).invert()); // and in its forearm's frame
      arm.hand.quaternion.slerp(hb.q0, p.type);
    }
    if (arm.curl) {
      const { axis, sign } = arm.curl;
      // a relaxed curl over the keys, and each finger tapping in its own time
      arm.fingers.forEach((f, k) => {
        if (f) f.rotation[axis] += sign * (0.12 + Math.max(0, Math.sin(t * (8 + k * 1.9) + k * 1.3 + sd * 0.7)) * 0.15) * p.type;
      });
      for (const j of arm.joints) j.rotation[axis] += sign * 0.25 * p.type;
    }
  }
}

export function mountOffice(root, callbacks, options) {
  const uid = ++mounts;
  if (!document.querySelector(`link[href="${FONTS}"]`)) document.head.append(Object.assign(document.createElement("link"), { rel: "stylesheet", href: FONTS }));
  root.classList.add("office-root");
  root.innerHTML = MARKUP;
  const $ = (id) => root.querySelector(`[id="of-${id}"]`);
  const CH = chibiLib();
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
  const EN = {
    "Một tầng văn phòng: sảnh · phòng các project · phòng Monitor, nối bằng một hành lang; sân sau chạy dọc phía trước":
      "One office floor: lobby · project rooms · Monitor room, joined by a corridor; the yard runs along the front",
    "Phòng Monitor: mỗi monitor 1 người canh, đèn = trạng thái (xanh chạy, vàng có sự kiện, đỏ lỗi, xám tạm dừng)":
      "Monitor room: one watcher per monitor, lamp = state (green running, amber event, red error, grey paused)",
    "Culi mũ cam (ở sảnh) chạy tin giữa các phòng · culi mũ xanh (ở phòng Monitor) mang sự kiện tới session đích":
      "Orange-cap runner (lobby) carries messages between rooms · blue-cap runner (Monitor room) takes events to the target session",
    Sảnh: "Lobby",
    "Sảnh · lễ tân": "Lobby · reception",
    "Phòng họp": "Meeting room",
    "Phòng Monitor": "Monitor room",
    "Chưa có monitor": "No monitors yet",
    "● {n} monitor đang chạy": "● {n} monitors running",
    "▲ {n} lỗi": "▲ {n} errors",
    "có sự kiện": "event",
    lỗi: "error",
    "tạm dừng": "paused",
    Params: "Params",
    "Chu kỳ": "Interval",
    "Gửi tới": "Sends to",
    "Lần chạy cuối": "Last run",
    "Sự kiện gần đây": "Recent events",
    "Chưa có sự kiện.": "No events yet.",
    "tự gửi": "auto-send",
    "hộp thư": "inbox",
    "Chạy ngay": "Run now",
    "Tạm dừng": "Pause",
    "Tiếp tục": "Resume",
    "Sửa…": "Edit…",
    Đóng: "Close",
    "Mở monitor": "Open monitor",
    "Đã nhận": "Got it",
    "Phương án": "Mode",
    "4D · có thời gian": "4D · with time",
    "3D · chỉ hiện tại": "3D · now only",
    "cần bạn": "need you",
    "đang chạy": "running",
    "Ngôn ngữ": "Language",
    "Văn phòng chibi của các agent. Bấm vào một nhân vật để xem chi tiết.": "Chibi office of your agents. Click a character for details.",
    "+ Giao việc": "+ Assign task",
    "Toàn cảnh": "Overview",
    "giảm chuyển động": "reduce motion",
    "sân sau": "Yard",
    "busy: gõ phím": "busy: typing",
    "waiting: bóng thoại !": "waiting: speech bubble !",
    "shell: canh lọ thuốc": "shell: watching a potion",
    "stuck: hào quang đỏ": "stuck: red aura",
    "idle: ngủ gật Zz": "idle: dozing Zz",
    "chibi nhỏ trước bàn = subagent / tác vụ nền của agent đó (mỗi cái 1 chibi)":
      "small chibis at a desk = that agent's subagents and background tasks (one each)",
    "cầm bảng = subagent · laptop = bash · kính lúp = monitor · sách = workflow":
      "clipboard = subagent · laptop = bash · magnifier = monitor · books = workflow",
    "đèn lồng = port dev server": "lantern = dev server port",
    "1 phòng = 1 project · 1 góc = 1 worktree · sân sau = session --bg": "1 room = 1 project · 1 corner = 1 worktree · yard = --bg sessions",
    "Agent đang hỏi": "Agents asking",
    "Đã lưu": "Saved",
    "Phát ngẫu nhiên": "Shuffle",
    "Thêm link YouTube": "Add a YouTube link",
    "Dán link YouTube rồi Enter": "Paste a YouTube link and press Enter",
    "Kéo để đổi cỡ": "Drag to resize",
    Phòng: "Rooms",
    "Cài đặt": "Settings",
    "? Chú thích": "? Legend",
    "Giao diện": "Appearance",
    "Theo ikeTerm": "Follow ikeTerm",
    "Đang tải…": "Loading…",
    "Chưa có hội thoại.": "No conversation yet.",
    "Session chạy nền: mở bằng claude attach.": "Background session: open it with claude attach.",
    "Đi lại: bật": "Walking: on",
    "Đi lại: tắt": "Walking: off",
    "Âm báo: bật": "Alerts: on",
    "Âm báo: tắt": "Alerts: off",
    "♪ Nhạc": "♪ Music",
    "Dán link YouTube (video hoặc playlist)": "Paste a YouTube link (video or playlist)",
    Phát: "Play",
    "Tắt nhạc": "Stop music",
    "Xoá khỏi danh sách": "Remove from list",
    "Chưa có bài nào": "Nothing saved yet",
    "Đã lưu ({n})": "Saved ({n})",
    "Bài trước": "Previous",
    "Bài sau": "Next",
    "Thu nhỏ": "Minimise",
    "Mở rộng": "Expand",
    Nhạc: "Music",
    "YouTube không phát khi mở file trực tiếp (lỗi 153). Mở qua http://localhost.":
      "YouTube will not play from a file:// page (error 153). Open it over http://localhost.",
    "Danh sách nhạc đã lưu": "Saved music",
    "Link YouTube không hợp lệ.": "Not a YouTube link.",
    Culi: "Runner",
    "Viết test cho phần này nhé": "Write tests for this part",
    "Ok, làm ngay!": "On it!",
    "Đọc giúp tôi module auth": "Read the auth module for me",
    "Để em xem": "Let me look",
    "Xong rồi ✓ 12 test pass": "Done ✓ 12 tests pass",
    "Tuyệt, cảm ơn!": "Great, thanks!",
    "Tìm ra lỗi rồi!": "Found the bug!",
    "Gửi tôi chi tiết nhé": "Send me the details",
    "API leave đổi field à?": "Did the leave API change a field?",
    "Đúng, xem MR !214": "Yes, see MR !214",
    "Branch main mới chưa?": "Is main up to date?",
    "Vừa merge xong": "Just merged",
    "Cho mượn port 3000?": "Can I have port 3000?",
    "Lấy 3001 nhé": "Take 3001",
    "☕ Cà phê thôi": "☕ Coffee time",
    "Mèo ơi ♥": "Hi kitty ♥",
    "Duỗi người~": "Stretch~",
    "Hết việc rồi!": "All done!",
    "Trưa nay ăn gì?": "Lunch?",
    "Phở nhé 🍜": "Pho! 🍜",
    "Làm ván bóng bàn!": "Ping-pong?",
    "giao việc cho subagent": "main hands work to a subagent",
    "cùng worktree: nói tại chỗ · cùng room: main đi bộ sang · khác room: culi chạy việc":
      "same worktree: talk in place · same room: the main walks over · other room: the runner carries it",
    "subagent trả kết quả": "subagent returns its result",
    "session nhắn session": "session messages a session",
    "worktree merge": "worktree merge",
    "Chi tiết agent": "Agent details",
    "Giao việc cho agent mới": "Assign a task to a new agent",
    "Việc cần làm": "Task",
    "Ví dụ: viết e2e test cho Office view": "e.g. write e2e tests for the Office view",
    "Mở tab agent mới trong worktree đó, dán prompt khi agent sẵn sàng. Một bàn mới xuất hiện trong góc worktree.":
      "Opens a new agent tab in that worktree and pastes the prompt once the agent is ready. A new desk appears in the worktree's corner.",
    Huỷ: "Cancel",
    "Giao việc": "Assign",
    "+ Worktree mới…": "+ New worktree…",
    "Dữ liệu mẫu.": "Sample data.",
    "Kéo trái để xoay, kéo phải hoặc 2 ngón để di chuyển, cuộn để zoom. Bấm tên phòng để bay tới. Toàn bộ hình vẽ bằng code, không có asset. Chỉ vẽ khi có thay đổi, tối đa 30 fps.":
      "Left-drag to orbit, right-drag or two fingers to pan, scroll to zoom. Click a room name to fly there. Everything is drawn in code, no assets. Draws only on change, 30 fps at most.",
    "bây giờ": "now",
    "−30 phút … bây giờ": "−30 min … now",
    "Phát lại": "Replay",
    "{n} phút trước": "{n} min ago",
    "Thời điểm (30 phút qua)": "Time (last 30 minutes)",
    "Theo theme ikeTerm": "Follow ikeTerm theme",
    "Chủ đề riêng": "Themed sets",
    "app đang dùng": "current",
    Office: "Office",
    Chibi: "Chibi",
    "SD cổ điển": "Classic SD",
    "2 đầu": "2 heads tall",
    "đầu to, mắt chấm": "big head, dot eyes",
    "tai + đuôi thú": "animal ears + tail",
    "tròn như bánh nếp": "round rice cake",
    "Thú bông": "Plush animal",
    "khối vuông": "blocky",
    "Robot mini": "Mini robot",
    "Sân sau": "Yard",
    "đang animate (≤30)": "animating (≤30)",
    "đứng yên": "still",
    Subagent: "Subagent",
    "Lệnh bash nền": "Background bash",
    xong: "done",
    "của {p}": "of {p}",
    "Xem output": "View output",
    Stop: "Stop",
    "Hội thoại với {n}": "Conversation with {n}",
    "Cần bạn:": "Needs you:",
    "{n} đang làm…": "{n} is working…",
    "1 prompt chờ:": "1 queued prompt:",
    "Trả lời agent…": "Answer the agent…",
    Gửi: "Send",
    "Cho phép": "Allow",
    "Luôn cho phép": "Always allow",
    "Từ chối": "Deny",
    "Sửa file src/lib/telex.ts?": "Edit src/lib/telex.ts?",
    "Gắn nhãn issue #231 thế nào?": "How should issue #231 be labelled?",
    Chat: "Chat",
    "Chi tiết": "Details",
    Model: "Model",
    Effort: "Effort",
    Context: "Context",
    "CPU · RAM": "CPU · RAM",
    Nhánh: "Branch",
    "Thời gian chạy": "Uptime",
    "Hoạt động cuối": "Last activity",
    Compact: "Compact",
    Handoff: "Handoff",
    Clear: "Clear",
    Exit: "Exit",
    "Mở tab": "Open tab",
    "Đã thoát": "Exited",
    "Xoá toàn bộ hội thoại của {n}? Không hoàn tác được.": "Clear {n}'s whole conversation? This cannot be undone.",
    "Thoát session {n}? Tab vẫn mở, có thể resume sau.": "Exit {n}'s session? The tab stays open and can be resumed later.",
    "Tiếp tục việc của {n}: {t}": "Continue {n}'s work: {t}",
    "Đã nén context: {a} → {b}": "Context compacted: {a} → {b}",
    "Đã dừng theo yêu cầu.": "Stopped on request.",
    "Subagents ({n})": "Subagents ({n})",
    "Tác vụ nền ({n})": "Background tasks ({n})",
    Dừng: "Stop",
    "Dừng lệnh nền này. Agent và các lệnh khác vẫn chạy.": "Stops this background command. The agent and its other commands keep running.",
    "Xong. Đã cập nhật và chạy kiểm tra, tất cả pass.": "Done. Updated and ran the checks, all pass.",
    "Đã xong việc: {t}": "Finished: {t}",
    "Chat…": "Chat…",
    "Mở chat": "Open chat",
    "{n} hỏi": "{n} asks",
    "chạy nền": "background",
    "{m} phút": "{m} min",
    "vừa xong": "just now",
    // walk view, maps and people
    ...Object.fromEntries(Object.values(OFFICE_PEOPLE)),
    "Bạn · PM": "You · PM",
    "Phòng PM": "PM room",
    "Bản đồ": "Map",
    "Dãy phòng": "Row of rooms",
    "Loft gạch": "Brick loft",
    "Hành lang": "Corridor",
    "Lối đi": "Aisle",
    Bếp: "Kitchen",
    "Bếp · quầy bar": "Kitchen · bar",
    "Góc sofa": "Sofa corner",
    "Góc sofa · chạy nền": "Sofa corner · background",
    "Đi bộ: bật": "Walk: on",
    "Đi bộ: tắt": "Walk: off",
    "Nói chuyện với": "Talk to",
    Xem: "View",
    "Không có agent nào đang chờ bạn": "No agent is waiting for you",
    "Đang tải nhân vật người thật…": "Loading the people…",
    "Thiếu bộ nhân vật (office/people/)": "The people pack is missing (office/people/)",
    "bay tự do": "free fly",
    "nét giảm": "lower detail",
    "nét giảm, 30 fps": "lower detail, 30 fps",
    đi: "walk",
    chạy: "run",
    chuột: "mouse",
    "nhìn (bấm vào cảnh)": "look (click the scene)",
    cuộn: "scroll",
    "gần/xa": "zoom",
    "nói chuyện": "talk",
    bay: "fly",
    "lên xuống": "up and down",
    "agent đang chờ": "waiting agent",
    "bản đồ": "map",
    "toàn cảnh": "overview",
    // ambience
    Mùa: "Season",
    "Thời tiết": "Weather",
    Giờ: "Time of day",
    "Lễ hội": "Festival",
    "Tự động": "Auto",
    Xuân: "Spring",
    Hạ: "Summer",
    Thu: "Autumn",
    Đông: "Winter",
    Quang: "Clear",
    "Nhiều mây": "Cloudy",
    Mưa: "Rain",
    Tuyết: "Snow",
    "Sương mù": "Fog",
    Sáng: "Morning",
    Trưa: "Noon",
    Chiều: "Late afternoon",
    Tối: "Night",
    Không: "None",
    Tết: "Tết",
    "Trung thu": "Mid-Autumn",
    Halloween: "Halloween",
    "Giáng sinh": "Christmas",
  };
  function tr(key, params) {
    let t = LANG === "en" ? (EN[key] ?? key) : key;
    return params ? t.replace(/\{(\w+)\}/g, (_, k) => String(params[k] ?? "")) : t;
  }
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

  // ---------- themes ----------
  const THEMES = {
    gothic: {
      kit: "gothic",
      name: "Gothic",
      font: "Cinzel",
      brand: "UnifrakturMaguntia",
      window: "arch",
      glassStyle: "stained",
      lamp: "candles",
      familiar: "bat",
      famLabel: "dơi",
      decor: "candelabra",
      ui: {
        "--bg": "#0c0810",
        "--side": "#140d19",
        "--card": "#1b1222",
        "--line": "#3a2443",
        "--text": "#efe6f2",
        "--mut": "#a993b3",
        "--acc": "#c2185b",
        "--gold": "#d9b26a",
      },
      sky: 0x0c0810,
      hemi: [0xb79ae0, 0x2a1a33],
      light: 0xffb36b,
      flame: 0xffb347,
      floor: ["#2e2335", "#3d2f48", "checker"],
      wall: [0x8a70a0, "brick"],
      trim: 0xd9b26a,
      rug: ["#4a1430", "#d9b26a"],
      plant: 0x3b2a4a,
      glass: ["#c2185b", "#7a1040", "#d9b26a", "#5a1a6e", "#26a69a"],
      ground: ["#1f2a22", "#26332a"],
      wood: [0x3a2418, 0x24160f],
      skin: 0xf6e4e9,
      iris: 0xc2185b,
      looks: [
        { hair: 0xd8d4e8, outfit: 0x15111c, accent: 0xc2185b, hat: "witch", tails: false },
        { hair: 0x1a1420, outfit: 0x3b1f4a, accent: 0xe0e0e0, hat: "bow", tails: true },
        { hair: 0xf2eef7, outfit: 0x1b2340, accent: 0x7e57c2, hat: "cat", tails: false },
        { hair: 0x9e1b32, outfit: 0x120c12, accent: 0xd9b26a, hat: "crown", tails: true },
        { hair: 0xb9a6e0, outfit: 0x1a1a22, accent: 0xc2185b, hat: "bow", tails: false },
        { hair: 0x2b2233, outfit: 0x2a2730, accent: 0x9a8aa8, hat: "none", tails: false },
      ],
    },
    sweet: {
      kit: "sweet",
      name: "Sweet Lolita",
      exposure: 0.85,
      font: "Nunito",
      window: "round",
      glassStyle: "stained",
      lamp: "pendant",
      familiar: "bunny",
      famLabel: "thỏ",
      decor: "cake",
      ui: {
        "--bg": "#1e1520",
        "--side": "#2a1d2c",
        "--card": "#342437",
        "--line": "#5a3f5e",
        "--text": "#fff3f8",
        "--mut": "#d4b5cc",
        "--acc": "#ff6fa3",
        "--gold": "#ffc8dd",
      },
      sky: 0x3a2a40,
      hemi: [0xfff0f7, 0x6a4a6a],
      light: 0xfff0f5,
      flame: 0xffd27a,
      floor: ["#f5d7e5", "#fcecf3", "checker"],
      wall: [0xffe3ee, "panel"],
      trim: 0xffffff,
      rug: ["#bde0fe", "#ffffff"],
      plant: 0x9bd8b4,
      glass: ["#ffc8dd", "#bde0fe", "#cdb4db", "#fff1a8", "#caffbf"],
      ground: ["#bfe8c9", "#d3f2da"],
      wood: [0xf3d9c6, 0xe8c4ad],
      skin: 0xfff0ea,
      iris: 0x6a4cff,
      looks: [
        { hair: 0xffb6d3, outfit: 0xffe0ee, accent: 0xff6fa3, hat: "bunny", tails: true },
        { hair: 0xfff1b8, outfit: 0xd6ecff, accent: 0x7aa7ff, hat: "bow", tails: false },
        { hair: 0xc8b6ff, outfit: 0xf3e8ff, accent: 0xa78bfa, hat: "crown", tails: true },
        { hair: 0xa8e6cf, outfit: 0xfff5e6, accent: 0x5fb89a, hat: "bow", tails: false },
        { hair: 0x8a5a44, outfit: 0xffd6e0, accent: 0xff6fa3, hat: "cat", tails: true },
        { hair: 0xffffff, outfit: 0xe8f4ff, accent: 0xff9ec4, hat: "halo", tails: false },
      ],
    },
    vampire: {
      kit: "vampire",
      name: "Vampire Night",
      font: "Cinzel",
      brand: "UnifrakturMaguntia",
      window: "arch",
      glassStyle: "stained",
      lamp: "candles",
      familiar: "bat",
      famLabel: "dơi",
      decor: "coffin",
      ui: {
        "--bg": "#08040a",
        "--side": "#120709",
        "--card": "#1c0b10",
        "--line": "#4a1a24",
        "--text": "#f5e6e8",
        "--mut": "#b38c94",
        "--acc": "#d4143c",
        "--gold": "#e8b04a",
      },
      sky: 0x08040a,
      hemi: [0xd08aa0, 0x200a10],
      light: 0xff6b5b,
      flame: 0xff6040,
      floor: ["#22100f", "#331816", "checker"],
      wall: [0x8a4a55, "brick"],
      trim: 0x9e1b32,
      rug: ["#5c0a1c", "#e8b04a"],
      plant: 0x2a0a12,
      glass: ["#9e1b32", "#3a0a12", "#e8b04a", "#5c0a1c", "#1a0a0e"],
      ground: ["#1a1414", "#221a1a"],
      wood: [0x2a1010, 0x1a0808],
      skin: 0xf4e6e8,
      iris: 0xff1f3d,
      looks: [
        { hair: 0x0e0a10, outfit: 0x1a0508, accent: 0xd4143c, hat: "horns", tails: false, cape: true },
        { hair: 0xeeeeee, outfit: 0x2a0a14, accent: 0xe8b04a, hat: "crown", tails: true, cape: true },
        { hair: 0x6a0a1c, outfit: 0x120608, accent: 0xd4143c, hat: "bow", tails: true },
        { hair: 0x2a1a2a, outfit: 0x30101c, accent: 0xe8b04a, hat: "horns", tails: false, cape: true },
        { hair: 0xd8c8b0, outfit: 0x1a0a0e, accent: 0x9e1b32, hat: "none", tails: true },
        { hair: 0x3a0a14, outfit: 0x0e0608, accent: 0xd4143c, hat: "witch", tails: false },
      ],
    },
    cyber: {
      kit: "cyber",
      name: "Cyber-goth",
      font: "Orbitron",
      window: "rect",
      glassStyle: "screen",
      lamp: "neon",
      familiar: "drone",
      famLabel: "drone",
      decor: "neon",
      ui: {
        "--bg": "#05060c",
        "--side": "#0a0c18",
        "--card": "#101428",
        "--line": "#23305a",
        "--text": "#e6f6ff",
        "--mut": "#8aa0c8",
        "--acc": "#ff2bd6",
        "--gold": "#00f0ff",
      },
      sky: 0x05060c,
      hemi: [0x8a9cff, 0x10101e],
      light: 0x9a7cff,
      flame: 0x00f0ff,
      floor: ["#0f1326", "#151b34", "grid"],
      wall: [0x4a5590, "panel"],
      trim: 0x00f0ff,
      rug: ["#1a0a2e", "#ff2bd6"],
      plant: 0x00c8a0,
      glass: ["#00f0ff", "#ff2bd6", "#7b2bff", "#0a0a1a", "#2bff88"],
      ground: ["#0a0e1a", "#0f1424"],
      wood: [0x1a1e30, 0x101424],
      skin: 0xf0e8ff,
      iris: 0x00f0ff,
      looks: [
        { hair: 0x00f0ff, outfit: 0x0a0a12, accent: 0xff2bd6, hat: "headset", tails: true },
        { hair: 0xff2bd6, outfit: 0x12101e, accent: 0x00f0ff, hat: "cat", tails: false },
        { hair: 0x101018, outfit: 0x1a1030, accent: 0x2bff88, hat: "horns", tails: true },
        { hair: 0xeeeeff, outfit: 0x0a0a12, accent: 0x7b2bff, hat: "headset", tails: false },
        { hair: 0x7b2bff, outfit: 0x101020, accent: 0x00f0ff, hat: "none", tails: true },
        { hair: 0x2bff88, outfit: 0x0e0e18, accent: 0xff2bd6, hat: "cat", tails: false },
      ],
    },
    miko: {
      kit: "miko",
      name: "Miko Shrine",
      exposure: 1.2,
      font: "Shippori Mincho",
      window: "rect",
      glassStyle: "shoji",
      lamp: "lanterns",
      familiar: "fox",
      famLabel: "hồ ly",
      decor: "lantern",
      ui: {
        "--bg": "#120a0a",
        "--side": "#1a0f0e",
        "--card": "#241614",
        "--line": "#4a2a24",
        "--text": "#fbf0e6",
        "--mut": "#c8a898",
        "--acc": "#c62828",
        "--gold": "#f0c674",
      },
      sky: 0x1a0f12,
      hemi: [0xffe0c0, 0x3a2018],
      light: 0xffcf8a,
      flame: 0xffb050,
      floor: ["#b9ab72", "#c6b880", "tatami"],
      wall: [0xf3e8d4, "shoji"],
      trim: 0xc62828,
      rug: ["#7a1010", "#f0c674"],
      plant: 0x4a7a3a,
      glass: ["#fff5e0", "#f5e6c8", "#ffe7c0", "#fff0d8"],
      ground: ["#5a6a3a", "#667845"],
      wood: [0x6a3a20, 0x4a2814],
      skin: 0xfbe9df,
      iris: 0x8b1a1a,
      looks: [
        { hair: 0x141014, outfit: 0xffffff, accent: 0xc62828, hat: "bow", tails: true, hakama: true },
        { hair: 0xeeeeee, outfit: 0xffffff, accent: 0xc62828, hat: "cat", tails: false, hakama: true },
        { hair: 0x8a3a1a, outfit: 0xfff5f0, accent: 0xc62828, hat: "bow", tails: false, hakama: true },
        { hair: 0x2a1a30, outfit: 0xffffff, accent: 0x7a1010, hat: "none", tails: true, hakama: true },
        { hair: 0xf0b070, outfit: 0xffffff, accent: 0xc62828, hat: "cat", tails: true, hakama: true },
        { hair: 0x1a1a1a, outfit: 0xf8f0ff, accent: 0x6a3aa0, hat: "halo", tails: false, hakama: true },
      ],
    },
  };

  // The default: follow ikeTerm's own theme (src/lib/themes.ts palettes), in a plain modern studio.
  const APP = {
    midnight: [
      "Midnight Indigo",
      {
        bg: "#0b0b10",
        side: "#0e0e14",
        sel: "#1a1a24",
        text: "#ececf1",
        mut: "#9a9aa8",
        acc: "#7c7cf5",
        wait: "#f5a524",
        busy: "#3ecf8e",
        shell: "#8b8bf7",
        err: "#f87171",
      },
      true,
    ],
    amber: [
      "Graphite Amber",
      {
        bg: "#121212",
        side: "#161616",
        sel: "#1f1d18",
        text: "#e8e6e1",
        mut: "#a09d96",
        acc: "#ffb000",
        wait: "#ffb000",
        busy: "#7fd962",
        shell: "#6cb6ff",
        err: "#ff6b6b",
      },
      true,
    ],
    frost: [
      "Frost Glass",
      {
        bg: "#0a1215",
        side: "#0f1b20",
        sel: "#16282e",
        text: "#e6f3f2",
        mut: "#8fb0b0",
        acc: "#4fd1c5",
        wait: "#ffbf5a",
        busy: "#5fe3a1",
        shell: "#79b8ff",
        err: "#ff8a8a",
      },
      true,
    ],
    paper: [
      "Paper Light",
      {
        bg: "#f4efe6",
        side: "#ede7db",
        sel: "#e3dccd",
        text: "#2a2118",
        mut: "#6e6354",
        acc: "#c2542d",
        wait: "#b7791f",
        busy: "#2f855a",
        shell: "#3b6fb6",
        err: "#c53030",
      },
      false,
    ],
    dusk: [
      "Dusk Rosé",
      {
        bg: "#191724",
        side: "#1f1d2e",
        sel: "#26233a",
        text: "#e0def4",
        mut: "#908caa",
        acc: "#ebbcba",
        wait: "#f6c177",
        busy: "#9ccfd8",
        shell: "#c4a7e7",
        err: "#eb6f92",
      },
      true,
    ],
    ink: [
      "Ink Mono",
      {
        bg: "#000000",
        side: "#050505",
        sel: "#141414",
        text: "#fafafa",
        mut: "#a1a1a1",
        acc: "#ffffff",
        wait: "#f5a524",
        busy: "#3ecf8e",
        shell: "#52a8ff",
        err: "#ff5555",
      },
      true,
    ],
  };
  const hexN = (h) => new THREE.Color(h).getHex();
  const mix = (a, b, k) => "#" + new THREE.Color(a).lerp(new THREE.Color(b), k).getHexString();
  function appTheme(id) {
    const [name, p, dark] = APP[id];
    return {
      name,
      app: true,
      kit: "modern",
      font: "Nunito",
      window: "rect",
      glassStyle: "sky",
      lamp: "pendant",
      familiar: "bird",
      famLabel: "chim",
      decor: "whiteboard",
      exposure: dark ? 0.95 : 0.9,
      ui: {
        "--bg": p.bg,
        "--side": p.side,
        "--card": p.sel,
        "--line": mix(p.sel, p.mut, 0.35),
        "--text": p.text,
        "--mut": p.mut,
        "--acc": p.acc,
        "--gold": p.acc,
      },
      status: { busy: hexN(p.busy), waiting: hexN(p.wait), shell: hexN(p.shell), stuck: hexN(p.err), idle: hexN(p.mut) },
      sky: hexN(p.bg),
      hemi: [0xfff4e6, hexN(mix(p.bg, "#3a3428", 0.5))],
      light: 0xffe2b0,
      flame: 0xffd27a,
      floor: dark ? [mix(p.sel, "#6a4a32", 0.45), mix(p.sel, "#5a3e2a", 0.45), "planks"] : [mix("#c9a27a", p.bg, 0.3), mix("#b8916a", p.bg, 0.3), "planks"],
      wall: [hexN(dark ? mix(p.side, p.text, 0.22) : mix("#fbf8f2", p.acc, 0.06)), "plaster"],
      trim: hexN(mix(p.acc, dark ? p.side : "#ffffff", 0.45)),
      rug: [mix(p.acc, dark ? p.side : "#ffffff", 0.45), mix(p.text, p.acc, 0.3)],
      plant: hexN(mix("#4caf50", p.side, 0.25)),
      glass: [p.acc],
      ground: dark ? [mix("#3f6a3a", p.bg, 0.35), mix("#4a7a44", p.bg, 0.35)] : ["#7fa86a", "#8ab474"],
      wood: [hexN(mix("#8a5e3c", p.side, 0.25)), hexN(mix("#6a4630", p.side, 0.25))],
      skin: 0xffe3d3,
      iris: hexN(mix(p.acc, "#203040", 0.3)),
      looks: [
        { hair: 0x3a2a20, outfit: hexN(p.acc), accent: 0xffffff, hat: "none", style: "hoodie" },
        { hair: 0xe8b26a, outfit: 0xff8a65, accent: 0x2b2b2b, hat: "cap", style: "hoodie" },
        { hair: 0x1a1a1a, outfit: 0x66bb6a, accent: 0xfff3c4, hat: "beanie", style: "hoodie" },
        { hair: 0xc06040, outfit: 0x9575cd, accent: 0xffffff, hat: "headset", style: "hoodie", tails: true },
        { hair: 0x7a4a2a, outfit: 0xffd54f, accent: hexN(p.acc), hat: "bow", style: "hoodie", tails: true },
        { hair: 0xdddddd, outfit: 0x455a64, accent: 0xff7043, hat: "none", style: "hoodie" },
      ],
    };
  }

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
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "low-power" });
  const labelsEl = $("labels");
  const labelR = new CSS2DRenderer({ element: $("labels") });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); // full Retina for crisp edges; frames are drawn only on change
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.5;
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 400);
  const VIEW = 10,
    DIR = new THREE.Vector3(1, 0.95, 1.1).normalize();
  const controls = new OrbitControls(camera, canvas);
  /** Walk view state. `cam` is the third-person camera; the overview keeps its own orthographic camera. */
  const WK = { on: false, cam: null, pmRoom: null, dirty: true, live: () => false, q: { level: 0 } };
  controls.enableDamping = false;
  controls.maxPolarAngle = Math.PI * 0.42;
  controls.minZoom = 0.35;
  controls.maxZoom = 4;
  controls.screenSpacePanning = true;
  const hemi = new THREE.HemisphereLight(0xffffff, 0x000000, 2.1);
  scene.add(hemi);
  const moon = new THREE.DirectionalLight(0xffffff, 1.6);
  moon.position.set(10, 18, 14);
  scene.add(moon);

  // ---------- shared geometry and helpers ----------
  const grad = new THREE.DataTexture(new Uint8Array([80, 160, 255]), 3, 1, THREE.RedFormat);
  grad.minFilter = grad.magFilter = THREE.NearestFilter;
  grad.needsUpdate = true;
  const toon = (color, o = {}) => new THREE.MeshToonMaterial({ color, gradientMap: grad, ...o });
  const glow = (color, o = {}) => new THREE.MeshBasicMaterial({ color, ...o });
  const INK = new THREE.MeshBasicMaterial({ color: 0x07030a, side: THREE.BackSide });
  const G = {
    box: new THREE.BoxGeometry(1, 1, 1),
    sph: new THREE.SphereGeometry(1, 24, 16),
    cyl: new THREE.CylinderGeometry(1, 1, 1, 18),
    cone: new THREE.ConeGeometry(1, 1, 20),
    cap: new THREE.CapsuleGeometry(1, 1, 4, 10),
    tor: new THREE.TorusGeometry(1, 0.18, 8, 28),
    hairCap: new THREE.SphereGeometry(1, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.58),
    ring: new THREE.RingGeometry(0.42, 0.5, 40),
    hex: new THREE.RingGeometry(0.3, 0.32, 6),
    disc: new THREE.CircleGeometry(1, 48),
    plane: new THREE.PlaneGeometry(1, 1),
  };
  const SHARED = new Set([...Object.values(G), INK, grad]);
  function M(geo, mat, p = [0, 0, 0], s = [1, 1, 1], r = [0, 0, 0], ink = 0) {
    const o = new THREE.Mesh(geo, mat);
    o.position.set(...p);
    o.scale.set(...(typeof s === "number" ? [s, s, s] : s));
    o.rotation.set(...r);
    if (ink) {
      const e = new THREE.Mesh(geo, INK);
      e.scale.setScalar(1 + ink);
      o.add(e);
    } // inverted-hull outline
    return o;
  }
  function tex(w, h, draw, rep = [1, 1]) {
    const cv = document.createElement("canvas");
    cv.width = w;
    cv.height = h;
    draw(cv.getContext("2d"), w, h);
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(...rep);
    t.anisotropy = 4;
    return t;
  }
  function sprite(w, h, draw, size) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex(w, h, draw), transparent: true, depthWrite: false }));
    s.scale.set((size * w) / h, size, 1);
    return s;
  }
  /** Text over the scene as HTML, so it stays sharp at any zoom and DPR. `kind` sets which zoom levels show it. */
  function label(text0, { color = "#efe6f2", size = 0.34, plate = "rgba(20,12,26,.85)", edge = "#d9b26a88", kind = "agent" } = {}) {
    const el = document.createElement("div");
    el.className = "lbl lbl-" + kind;
    el.textContent = tr(text0);
    Object.assign(el.style, {
      color,
      background: plate ?? "transparent",
      borderColor: plate ? edge : "transparent",
      fontSize: Math.round(9 + size * 18) + "px",
    });
    return new CSS2DObject(el);
  }
  function spriteLabel(
    text0,
    { color = "#efe6f2", size = 0.34, font = `700 40px "${FONT}", sans-serif`, plate = "rgba(20,12,26,.85)", edge = "#d9b26a88" } = {},
  ) {
    const text = tr(text0),
      m = document.createElement("canvas").getContext("2d");
    m.font = font;
    const w = Math.ceil(m.measureText(text).width) + 36,
      h = 60;
    return sprite(
      w,
      h,
      (ctx) => {
        if (plate) {
          ctx.fillStyle = plate;
          ctx.strokeStyle = edge;
          ctx.lineWidth = 2;
          ctx.beginPath();
          ctx.roundRect(2, 6, w - 4, h - 12, 12);
          ctx.fill();
          ctx.stroke();
        }
        ctx.font = font;
        ctx.fillStyle = color;
        ctx.textBaseline = "middle";
        ctx.textAlign = "center";
        ctx.fillText(text, w / 2, h / 2 + 1);
      },
      size,
    );
  }
  const floorTex = ([a, b, style], rep) =>
    tex(
      128,
      128,
      (c, w, h) => {
        c.fillStyle = a;
        c.fillRect(0, 0, w, h);
        if (style === "checker") {
          c.fillStyle = b;
          c.fillRect(0, 0, w / 2, h / 2);
          c.fillRect(w / 2, h / 2, w / 2, h / 2);
          c.strokeStyle = "#0004";
          c.lineWidth = 2;
          c.strokeRect(0, 0, w, h);
        }
        if (style === "grid") {
          c.strokeStyle = b;
          c.lineWidth = 2;
          c.strokeRect(1, 1, w - 2, h - 2);
          c.strokeStyle = "#00f0ff33";
          c.beginPath();
          c.moveTo(w / 2, 0);
          c.lineTo(w / 2, h);
          c.moveTo(0, h / 2);
          c.lineTo(w, h / 2);
          c.stroke();
        }
        if (style === "tatami") {
          c.fillStyle = b;
          c.fillRect(0, 0, w, h / 2);
          c.strokeStyle = "#3a2a14";
          c.lineWidth = 5;
          c.strokeRect(0, 0, w, h);
          c.beginPath();
          c.moveTo(0, h / 2);
          c.lineTo(w, h / 2);
          c.stroke();
        }
        if (style === "planks")
          for (let y = 0; y < h; y += 16) {
            c.fillStyle = y % 32 ? a : b;
            c.fillRect(0, y, w, 16);
            c.fillStyle = "#0002";
            c.fillRect(0, y + 15, w, 1);
            c.fillRect((y * 37) % w, y, 2, 16);
          }
        if (style === "grass") {
          for (let i = 0; i < 90; i++) {
            c.fillStyle = rnd() > 0.5 ? b : "#0001";
            c.fillRect(rnd() * w, rnd() * h, 3, 6);
          }
        }
      },
      rep,
    );
  const wallTex = (style) =>
    tex(
      256,
      128,
      (c, w, h) => {
        c.fillStyle = "#777";
        c.fillRect(0, 0, w, h);
        if (style === "brick")
          for (let y = 0; y < 4; y++)
            for (let x = -1; x < 5; x++) {
              const l = 150 + Math.floor(rnd() * 50);
              c.fillStyle = `rgb(${l},${l},${l})`;
              c.fillRect(x * 64 + (y % 2) * 32 + 2, y * 32 + 2, 60, 28);
            }
        if (style === "panel") {
          c.fillStyle = "#eee";
          c.fillRect(0, 0, w, h);
          c.strokeStyle = "#bbb";
          c.lineWidth = 4;
          for (let x = 8; x < w; x += 64) c.strokeRect(x, 14, 48, h - 28);
        }
        if (style === "plaster") {
          c.fillStyle = "#f4f4f4";
          c.fillRect(0, 0, w, h);
          c.fillStyle = "#ddd";
          c.fillRect(0, h - 14, w, 14);
        }
        if (style === "shoji") {
          c.fillStyle = "#fff";
          c.fillRect(0, 0, w, h);
          c.strokeStyle = "#6a3a20";
          c.lineWidth = 5;
          for (let x = 0; x <= w; x += 32) {
            c.beginPath();
            c.moveTo(x, 0);
            c.lineTo(x, h);
            c.stroke();
          }
          for (let y = 0; y <= h; y += 32) {
            c.beginPath();
            c.moveTo(0, y);
            c.lineTo(w, y);
            c.stroke();
          }
        }
      },
      [4, 1.4],
    );
  const bubble = (txt, color) =>
    sprite(
      120,
      110,
      (c) => {
        c.fillStyle = "#fbf4ff";
        c.strokeStyle = "#1a0f1f";
        c.lineWidth = 6;
        c.beginPath();
        c.roundRect(8, 6, 104, 74, 26);
        c.moveTo(42, 78);
        c.lineTo(54, 102);
        c.lineTo(66, 78);
        c.fill();
        c.stroke();
        c.fillStyle = "#fbf4ff";
        c.fillRect(44, 72, 20, 10);
        c.fillStyle = color;
        c.font = `900 56px "${FONT}", sans-serif`;
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.fillText(txt, 60, 46);
      },
      0.62,
    );

  // ---------- theme kits: each theme furnishes its rooms and yard with its own props and vehicle ----------
  // Slots are the same in every kit (bar, pet, seat, corner, tall, tree, stand, yardA, yardB, yardC), so idle agents
  // visit the same spots whatever the theme; only what stands there changes.
  function pet(T, { fur, ears = "cat", eye = 0x1a1a1a, tail = true, extra = null }) {
    const g = new THREE.Group(),
      m = toon(fur);
    g.add(M(G.sph, m, [0, 0.14, 0], [0.26, 0.14, 0.17], [0, 0, 0], 0.08), M(G.sph, m, [0.24, 0.2, 0.02], [0.12, 0.11, 0.11], [0, 0, 0], 0.08));
    for (const e of [-1, 1]) {
      if (ears === "bunny") g.add(M(G.cap, m, [0.24, 0.38, e * 0.05], [0.03, 0.09, 0.025], [e * 0.2, 0, 0], 0.12));
      else g.add(M(G.cone, m, [0.27, 0.32, e * 0.06], [0.04, ears === "fox" ? 0.1 : 0.07, 0.03], [0, 0, 0], 0.12));
      g.add(M(G.sph, glow(eye), [0.34, 0.22, e * 0.045], [0.015, 0.02, 0.015]));
    }
    if (tail)
      g.add(
        M(
          ears === "fox" ? G.cone : G.cap,
          ears === "fox" ? toon(0xffffff) : m,
          [-0.32, 0.18, 0.04],
          ears === "fox" ? [0.08, 0.3, 0.08] : [0.04, 0.12, 0.04],
          [0.3, 0, 1.2],
          0.1,
        ),
      );
    if (extra) g.add(extra);
    return g;
  }
  function tree(T, kit) {
    if (WK.people) return realTree();
    const g = new THREE.Group(),
      trunk = toon(T.wood[1]);
    if (kit === "gothic" || kit === "vampire") {
      g.add(M(G.cyl, toon(0x2a2026), [0, 0.8, 0], [0.09, 1.6, 0.09], [0, 0, 0], 0.1));
      for (const [y, r, l] of [
        [1.2, 0.8, 0.6],
        [1.5, -0.9, 0.5],
        [1.75, 0.5, 0.4],
      ])
        g.add(M(G.cyl, toon(0x2a2026), [(Math.sin(r) * l) / 2, y + 0.15, 0], [0.035, l, 0.035], [0, 0, r], 0.15));
      if (kit === "vampire") g.add(M(G.sph, glow(0xff2244), [0.2, 1.62, 0.04], 0.03));
    } else if (kit === "sweet") {
      g.add(M(G.cyl, toon(0xffffff), [0, 0.7, 0], [0.05, 1.4, 0.05]), M(G.sph, toon(0xff9ac8), [0, 1.6, 0], [0.5, 0.5, 0.16], [0, 0, 0], 0.04));
      g.add(M(G.tor, toon(0xffffff), [0, 1.6, 0.1], [0.3, 0.3, 0.6]));
    } else if (kit === "cyber") {
      g.add(M(G.cyl, toon(0x1a1e30), [0, 1.0, 0], [0.08, 2.0, 0.08]));
      for (const y of [0.6, 1.1, 1.6])
        g.add(M(G.tor, glow(y > 1 ? 0xff2bd6 : 0x00f0ff), [0, y, 0], [0.35 - y * 0.1, 0.35 - y * 0.1, 0.3], [Math.PI / 2, 0, 0]));
    } else if (kit === "miko") {
      g.add(M(G.cyl, trunk, [0, 0.6, 0], [0.09, 1.2, 0.09], [0, 0, 0.1], 0.1));
      for (const [x, y, z, r] of [
        [0, 1.5, 0, 0.6],
        [0.4, 1.3, 0.2, 0.4],
        [-0.35, 1.35, -0.1, 0.42],
        [0.1, 1.8, -0.2, 0.35],
      ])
        g.add(M(G.sph, toon(0xffb7d0), [x, y, z], r, [0, 0, 0], 0.04));
    } else {
      g.add(M(G.cyl, trunk, [0, 0.5, 0], [0.1, 1.0, 0.1], [0, 0, 0], 0.1));
      for (const [y, r] of [
        [1.2, 0.7],
        [1.7, 0.5],
        [2.1, 0.3],
      ])
        g.add(M(G.cone, toon(T.plant), [0, y, 0], [r, 0.7, r], [0, 0, 0], 0.04));
    }
    return g;
  }
  function kitProp(T, slot) {
    if (WK.people) {
      const real = realProp(slot);
      if (real) return real;
    }
    const kit = T.kit ?? "modern",
      g = new THREE.Group(),
      W1 = toon(T.wood[0]),
      W2 = toon(T.wood[1]),
      dark = toon(0x1a1420);
    const add = (...o) => o.forEach((x) => g.add(x));
    switch (`${slot}:${kit}`) {
      // ----- bar: where idle agents get a drink
      case "bar:gothic":
        add(M(G.sph, dark, [0, 0.5, 0], [0.5, 0.42, 0.5], [0, 0, 0], 0.04), M(G.cyl, glow(0x6aff6a), [0, 0.8, 0], [0.42, 0.02, 0.42]));
        for (let k = 0; k < 3; k++)
          add(
            M(G.cyl, dark, [Math.cos(k * 2.1) * 0.4, 0.25, Math.sin(k * 2.1) * 0.4], [0.03, 0.5, 0.03], [Math.sin(k * 2.1) * 0.3, 0, -Math.cos(k * 2.1) * 0.3]),
          );
        for (let k = 0; k < 4; k++)
          add(M(G.sph, glow([0x6aff6a, 0xb48aff][k % 2], { transparent: true, opacity: 0.8 }), [-0.2 + k * 0.13, 0.95 + (k % 2) * 0.1, 0], 0.035));
        break;
      case "bar:vampire":
        add(M(G.box, toon(0x3a0a14), [0, 0.45, 0], [1.6, 0.9, 0.5], [0, 0, 0], 0.03), M(G.box, toon(0xe8b04a), [0, 0.92, 0], [1.7, 0.04, 0.6]));
        for (let k = 0; k < 4; k++) add(M(G.cyl, toon(k % 2 ? 0x5c0a1c : 0x1a0a0e), [-0.6 + k * 0.22, 1.12, -0.1], [0.05, 0.36, 0.05], [0, 0, 0], 0.12));
        for (const x of [0.35, 0.6]) add(M(G.cone, glow(0xd4143c), [x, 1.02, 0.1], [0.06, 0.12, 0.06], [Math.PI, 0, 0]));
        break;
      case "bar:sweet":
        add(M(G.box, toon(0xffd6e7), [0, 0.45, 0], [1.6, 0.9, 0.5], [0, 0, 0], 0.03), M(G.box, toon(0xffffff), [0, 0.92, 0], [1.7, 0.05, 0.6]));
        [
          [0.32, 0xffc8dd],
          [0.24, 0xffffff],
          [0.16, 0xbde0fe],
        ].forEach(([r, c], i) => add(M(G.cyl, toon(c), [-0.35, 1.02 + i * 0.13, 0], [r, 0.12, r], [0, 0, 0], 0.05)));
        for (const x of [0.25, 0.5])
          add(M(G.cyl, toon(0xffb3c7), [x, 1.0, 0], [0.07, 0.08, 0.07], [0, 0, 0], 0.1), M(G.sph, toon(0xffffff), [x, 1.08, 0], 0.07));
        break;
      case "bar:cyber":
        add(
          M(G.box, toon(0x101424), [0, 0.9, 0], [1.2, 1.8, 0.5], [0, 0, 0], 0.03),
          M(G.box, glow(0x00f0ff), [0, 1.2, 0.26], [0.9, 0.6, 0.01]),
          M(G.box, glow(0xff2bd6), [0, 0.5, 0.26], [1.0, 0.04, 0.01]),
        );
        break;
      case "bar:miko":
        add(M(G.cyl, W1, [0, 0.25, 0], [0.6, 0.05, 0.6], [0, 0, 0], 0.05), M(G.cyl, W2, [0, 0.12, 0], [0.08, 0.24, 0.08]));
        add(M(G.sph, toon(0x3a5a3a), [0, 0.36, 0], [0.12, 0.1, 0.12], [0, 0, 0], 0.1));
        for (const a of [0, 2, 4]) add(M(G.cyl, toon(0xf0e6d0), [Math.cos(a) * 0.35, 0.31, Math.sin(a) * 0.35], [0.05, 0.06, 0.05], [0, 0, 0], 0.15));
        break;
      case "bar:modern":
      default:
        if (slot === "bar") {
          add(M(G.box, W1, [0, 0.45, 0], [1.6, 0.9, 0.5], [0, 0, 0], 0.03), M(G.box, toon(0xf4f1ea), [0, 0.92, 0], [1.7, 0.05, 0.6]));
          add(
            M(G.box, toon(0x3a3a44), [-0.4, 1.17, -0.05], [0.36, 0.45, 0.32], [0, 0, 0], 0.05),
            M(G.box, glow(0xff6a3a), [-0.4, 1.25, 0.115], [0.08, 0.05, 0.01]),
          );
          for (const [mx, c] of [
            [0.2, 0xff8a8a],
            [0.45, 0x8ad0ff],
            [0.65, 0xffd34f],
          ])
            add(M(G.cyl, toon(c), [mx, 1.0, 0.05], [0.06, 0.1, 0.06], [0, 0, 0], 0.15));
          break;
        }
    }
    if (slot === "pet")
      return pet(
        T,
        {
          gothic: { fur: 0x15121a, eye: 0xffd34f },
          vampire: { fur: 0x1a0a10, eye: 0xff2244, ears: "fox" },
          sweet: { fur: 0xffffff, ears: "bunny", eye: 0xff6fa3, tail: false },
          cyber: { fur: 0x9aa4b8, eye: 0x00f0ff, extra: M(G.cyl, glow(0x00f0ff), [0.24, 0.33, 0], [0.008, 0.12, 0.008]) },
          miko: { fur: 0xfff4e4, ears: "fox", eye: 0xc62828 },
          modern: { fur: 0xf0a050 },
        }[kit] ?? { fur: 0xf0a050 },
      );
    if (slot === "seat") {
      if (kit === "gothic" || kit === "vampire") {
        const c = kit === "vampire" ? 0x7a0a1c : 0x4a2a6a;
        add(
          M(G.cyl, toon(c), [0, 0.2, 0], [0.32, 0.4, 0.32], [0, 0, 0], 0.04),
          M(G.tor, toon(0xe8b04a), [0, 0.38, 0], [0.32, 0.32, 0.25], [Math.PI / 2, 0, 0]),
        );
      } else if (kit === "sweet") {
        for (const [y, c] of [
          [0.1, 0xff9ac8],
          [0.22, 0xfff4e4],
          [0.34, 0xff9ac8],
        ])
          add(M(G.cyl, toon(c), [0, y, 0], [0.34, 0.12, 0.34], [0, 0, 0], 0.04));
      } else if (kit === "cyber")
        add(M(G.box, toon(0x101424), [0, 0.22, 0], [0.5, 0.44, 0.5], [0, 0, 0], 0.04), M(G.box, glow(0xff2bd6), [0, 0.45, 0], [0.52, 0.02, 0.52]));
      else if (kit === "miko") add(M(G.box, toon(0x7a1010), [0, 0.04, 0], [0.6, 0.08, 0.6], [0, 0, 0], 0.05));
      else add(M(G.sph, toon(new THREE.Color(T.ui["--acc"]).getHex()), [0, 0.22, 0], [0.42, 0.26, 0.42], [0, 0, 0], 0.04));
    }
    if (slot === "corner") {
      if (kit === "gothic") {
        add(
          M(G.box, W2, [0, 0.55, 0], [0.4, 1.1, 0.4], [0, 0, 0], 0.04),
          M(G.box, toon(0xf1e6cf), [0, 1.15, 0.05], [0.6, 0.05, 0.42], [-0.4, 0, 0], 0.06),
          M(G.box, glow(0xb48aff, { transparent: true, opacity: 0.5 }), [0, 1.2, 0.08], [0.5, 0.01, 0.34], [-0.4, 0, 0]),
        );
      } else if (kit === "vampire") add(decor(T, "coffin", []));
      else if (kit === "sweet") {
        [
          [0, 0.2, 0.5, 0xbde0fe],
          [0.05, 0.55, 0.38, 0xffc8dd],
          [-0.02, 0.82, 0.26, 0xfff1a8],
        ].forEach(([x, y, s2, c]) =>
          add(M(G.box, toon(c), [x, y, 0], [s2, s2 * 0.7, s2], [0, x * 4, 0], 0.05), M(G.box, toon(0xff6fa3), [x, y, 0], [s2 + 0.01, s2 * 0.72, 0.06])),
        );
      } else if (kit === "cyber") {
        add(M(G.box, toon(0x101424), [0, 0.9, 0], [0.6, 1.8, 0.5], [0, 0, 0], 0.03));
        for (let k = 0; k < 8; k++)
          add(M(G.box, glow(k % 3 ? 0x2bff88 : 0x00f0ff), [-0.18 + (k % 2) * 0.36, 0.3 + Math.floor(k / 2) * 0.38, 0.26], [0.08, 0.03, 0.01]));
      } else if (kit === "miko") {
        add(M(G.box, W1, [0, 0.3, 0], [0.7, 0.6, 0.45], [0, 0, 0], 0.04));
        for (let k = 0; k < 6; k++) add(M(G.box, dark, [-0.3 + k * 0.12, 0.61, 0], [0.03, 0.02, 0.45]));
        add(M(G.cyl, toon(0xe8c070), [0, 2.0, 0.1], [0.12, 0.14, 0.12], [0, 0, 0], 0.1), M(G.cyl, toon(0xc62828), [0, 1.3, 0.1], [0.03, 1.3, 0.03]));
      } else
        add(
          M(G.box, W2, [0, 0.35, 0], [0.8, 0.7, 0.5], [0, 0, 0], 0.03),
          M(G.box, toon(0xe8e8ee), [0, 0.86, 0], [0.62, 0.3, 0.42], [0, 0, 0], 0.04),
          M(G.box, toon(0xffffff), [0, 0.99, 0.12], [0.36, 0.01, 0.22]),
        );
    }
    if (slot === "tall") {
      if (kit === "gothic") {
        const st = toon(0x8a8a96);
        add(
          M(G.box, st, [0, 0.55, 0], [0.34, 0.6, 0.22], [0, 0, 0], 0.04),
          M(G.sph, st, [0, 1.05, 0], 0.17, [0, 0, 0], 0.06),
          M(G.box, dark, [0, 1.05, 0.15], [0.18, 0.03, 0.04]),
          M(G.cyl, st, [0.25, 0.8, 0], [0.02, 1.6, 0.02]),
          M(G.cone, st, [0.25, 1.65, 0], [0.05, 0.12, 0.05]),
        );
        for (const x of [-0.08, 0.08]) add(M(G.box, st, [x, 0.13, 0], [0.1, 0.26, 0.12]));
      } else if (kit === "vampire") add(decor(T, "candelabra", flames));
      else if (kit === "sweet")
        add(
          M(G.cyl, toon(0xff4f7a), [0, 0.3, 0], [0.2, 0.6, 0.2], [0, 0, 0], 0.05),
          M(G.sph, glow(0xffffff, { transparent: true, opacity: 0.6 }), [0, 0.85, 0], 0.27),
          ...[0xff6a8a, 0xffd34f, 0x8ad0ff, 0xb48aff].map((c, k) =>
            M(G.sph, toon(c), [Math.cos(k * 1.6) * 0.12, 0.78 + (k % 2) * 0.1, Math.sin(k * 1.6) * 0.12], 0.06),
          ),
        );
      else if (kit === "cyber")
        add(
          M(G.cyl, toon(0x101424), [0, 0.05, 0], [0.35, 0.1, 0.35], [0, 0, 0], 0.05),
          M(G.cone, glow(0x00f0ff, { transparent: true, opacity: 0.35, depthWrite: false }), [0, 0.7, 0], [0.32, 1.2, 0.32], [Math.PI, 0, 0]),
          M(G.sph, glow(0xff2bd6), [0, 1.0, 0], 0.1),
        );
      else if (kit === "miko") add(decor(T, "lantern", flames));
      else
        add(
          M(G.box, toon(0xeeeeee), [0, 0.5, 0], [0.4, 1.0, 0.4], [0, 0, 0], 0.04),
          M(G.cyl, glow(0x8fd3ff, { transparent: true, opacity: 0.75 }), [0, 1.25, 0], [0.17, 0.5, 0.17]),
        );
    }
    if (slot === "stand") {
      if (kit === "gothic" || kit === "vampire") {
        const st = toon(0x6a6a74);
        for (const [x, h] of [
          [-0.6, 0.7],
          [0, 0.9],
          [0.6, 0.6],
        ])
          add(M(G.box, st, [x, h / 2, 0], [0.4, h, 0.14], [0, 0, 0], 0.05), M(G.cyl, st, [x, h, 0], [0.2, 0.14, 0.2], [Math.PI / 2, 0, 0]));
      } else if (kit === "sweet") {
        add(M(G.box, toon(0xbde0fe), [0, 0.45, 0], [1.0, 0.5, 0.55], [0, 0, 0], 0.04));
        for (const x of [-0.35, 0.35]) add(M(G.cyl, toon(0x666666), [x, 0.15, 0.3], [0.12, 0.05, 0.12], [Math.PI / 2, 0, 0]));
        add(
          M(G.cone, toon(0xe8b880), [0, 0.95, 0], [0.12, 0.3, 0.12], [Math.PI, 0, 0]),
          M(G.sph, toon(0xffc8dd), [0, 1.15, 0], 0.13),
          M(G.cyl, toon(0xff9ac8), [0, 1.7, 0], [0.02, 1.0, 0.02]),
          M(G.cone, toon(0xff6fa3), [0, 2.2, 0], [0.6, 0.3, 0.6]),
        );
      } else if (kit === "cyber") {
        for (const [x, c, h] of [
          [-0.6, 0xff2bd6, 2.4],
          [0.6, 0x00f0ff, 1.8],
        ])
          add(M(G.cyl, toon(0x1a1e30), [x, h / 2, 0], [0.04, h, 0.04]), M(G.box, glow(c), [x, h, 0.05], [0.8, 0.35, 0.03]));
      } else if (kit === "miko") {
        const red = toon(0xc62828);
        for (const x of [-1, 1]) add(M(G.cyl, red, [x, 1.1, 0], [0.09, 2.2, 0.09], [0, 0, 0], 0.06));
        add(M(G.box, dark, [0, 2.25, 0], [2.8, 0.14, 0.24], [0, 0, 0], 0.04), M(G.box, red, [0, 1.85, 0], [2.4, 0.1, 0.16], [0, 0, 0], 0.05));
      } else
        add(
          M(G.box, toon(0xd63a4a), [0, 0.9, 0], [0.9, 1.8, 0.6], [0, 0, 0], 0.03),
          M(G.box, glow(0xbfe6ff, { transparent: true, opacity: 0.8 }), [-0.1, 1.05, 0.31], [0.55, 1.0, 0.01]),
        );
    }
    if (slot === "yardA") {
      if (kit === "miko") {
        add(M(G.cyl, glow(0x3a8ac0, { transparent: true, opacity: 0.85 }), [0, 0.03, 0], [1.4, 0.06, 1.0]));
        for (let k = 0; k < 6; k++) add(M(G.sph, toon(0x8a8478), [Math.cos(k) * 1.45, 0.1, Math.sin(k) * 1.05], 0.16));
        for (const [x, z, c] of [
          [0.3, 0.2, 0xff7a2a],
          [-0.4, -0.2, 0xffffff],
        ])
          add(M(G.sph, toon(c), [x, 0.08, z], [0.18, 0.05, 0.08]));
      } else if (kit === "sweet") {
        add(
          M(G.cyl, toon(0xffffff), [0, 0.1, 0], [1.2, 0.2, 1.2], [0, 0, 0], 0.03),
          M(G.cone, toon(0xff9ac8), [0, 2.3, 0], [1.3, 0.6, 1.3], [0, 0, 0], 0.03),
          M(G.cyl, toon(0xfff1a8), [0, 1.1, 0], [0.08, 2.0, 0.08]),
        );
        for (let k = 0; k < 4; k++) {
          const a2 = (k * Math.PI) / 2;
          add(
            M(G.cyl, toon(0xe8c070), [Math.cos(a2) * 0.85, 1.1, Math.sin(a2) * 0.85], [0.02, 2.0, 0.02]),
            M(
              G.sph,
              toon([0xbde0fe, 0xffffff, 0xcdb4db, 0xfff1a8][k]),
              [Math.cos(a2) * 0.85, 0.75, Math.sin(a2) * 0.85],
              [0.12, 0.14, 0.26],
              [0, -a2, 0],
              0.08,
            ),
          );
        }
      } else if (kit === "cyber") {
        for (const x of [-0.8, 0.8])
          add(
            M(G.cyl, toon(0x101424), [x, 0.05, 0], [0.55, 0.1, 0.55], [0, 0, 0], 0.04),
            M(G.tor, glow(0x00f0ff), [x, 0.12, 0], [0.45, 0.45, 0.2], [Math.PI / 2, 0, 0]),
          );
      } else if (kit === "gothic" || kit === "vampire") {
        const ir = toon(0x15101a);
        for (const x of [-1.2, 1.2]) add(M(G.box, toon(0x5a5a64), [x, 1.0, 0], [0.4, 2.0, 0.4], [0, 0, 0], 0.03));
        add(M(G.tor, ir, [0, 2.0, 0], [1.2, 0.7, 0.2], [0, 0, 0]));
        for (let x = -0.9; x <= 0.9; x += 0.3) add(M(G.cyl, ir, [x, 1.0, 0], [0.02, 2.0, 0.02]));
      } else {
        add(M(G.box, W1, [0, 0.5, 0], [1.4, 0.06, 0.8], [0, 0, 0], 0.04));
        for (const z of [-0.65, 0.65]) add(M(G.box, W1, [0, 0.28, z], [1.4, 0.05, 0.25], [0, 0, 0], 0.04));
        add(M(G.cyl, toon(0xdddddd), [0, 1.1, 0], [0.025, 1.3, 0.025]), M(G.cone, toon(0xff7a6a), [0, 1.85, 0], [1.1, 0.4, 1.1], [0, 0, 0], 0.03));
      }
    }
    if (slot === "yardB") {
      if (kit === "miko") {
        for (let k = 0; k < 7; k++)
          add(
            M(
              G.cyl,
              toon(0x6aa84a),
              [Math.cos(k * 2.4) * 0.4, 1.2 + (k % 3) * 0.2, Math.sin(k * 2.4) * 0.3],
              [0.05, 2.4 + (k % 3) * 0.4, 0.05],
              [0, 0, 0],
              0.15,
            ),
          );
      } else if (kit === "cyber") {
        add(M(G.cyl, toon(0x2a2e40), [0, 1.6, 0], [0.06, 3.2, 0.06]));
        for (const y of [1.2, 2.2, 3.1]) add(M(G.box, toon(0x2a2e40), [0, y, 0], [0.6, 0.04, 0.04]));
        add(M(G.sph, glow(0xff2244), [0, 3.25, 0], 0.08));
      } else if (kit === "gothic" || kit === "vampire") {
        for (const [x, z] of [
          [-0.5, 0],
          [0.3, 0.4],
          [0.6, -0.3],
        ])
          add(
            M(G.box, toon(0x6a6a74), [x, 0.3, z], [0.3, 0.6, 0.1], [0, x, 0], 0.05),
            M(G.cyl, toon(0x6a6a74), [x, 0.6, z], [0.15, 0.1, 0.15], [Math.PI / 2, 0, x]),
          );
      } else {
        const c = kit === "sweet" ? 0xff9ac8 : 0x3a6aa8;
        for (const x of [-0.7, 0.7]) add(M(G.box, toon(c), [x, 0.9, 0], [0.08, 1.8, 0.08], [0, 0, 0], 0.08));
        add(M(G.box, toon(c), [0, 1.8, 0], [1.5, 0.08, 0.08], [0, 0, 0], 0.08));
        for (const x of [-0.2, 0.2]) add(M(G.cyl, toon(0x888888), [x, 1.2, 0], [0.01, 1.2, 0.01]));
        add(M(G.box, toon(0xffd34f), [0, 0.6, 0], [0.5, 0.05, 0.25], [0, 0, 0], 0.08));
      }
    }
    if (slot === "yardC") {
      if (kit === "modern")
        add(
          M(G.cyl, toon(0x444444), [0, 1.3, 0], [0.05, 2.6, 0.05]),
          M(G.box, toon(0xffffff), [0, 2.6, 0.12], [0.9, 0.6, 0.04], [0, 0, 0], 0.05),
          M(G.tor, toon(0xff6a2a), [0, 2.35, 0.35], [0.2, 0.2, 0.3], [Math.PI / 2, 0, 0]),
        );
      else return tree(T, kit);
    }
    return g;
  }
  /** What an agent rides to another room: a scooter, a broom, a hoverboard or a little cloud. `userData.lift` raises the rider. */
  function vehicle(T) {
    const kit = T.kit ?? "modern";
    if (kit === "gothic" || kit === "vampire") {
      const v = new THREE.Group();
      v.add(
        M(G.cyl, toon(0x6a4a2a), [0, 0, 0.1], [0.025, 1.2, 0.025], [Math.PI / 2, 0, 0], 0.15),
        M(G.cone, toon(0xc8a050), [0, 0, -0.6], [0.12, 0.35, 0.12], [-Math.PI / 2, 0, 0], 0.08),
      );
      v.position.y = 0.25;
      v.userData.lift = 0.35;
      return v;
    }
    if (kit === "cyber") {
      const v = new THREE.Group();
      v.add(M(G.rbox ?? G.box, toon(0x101424), [0, 0, 0], [0.32, 0.05, 0.8], [0, 0, 0], 0.08), M(G.box, glow(0x00f0ff), [0, -0.03, 0], [0.3, 0.01, 0.78]));
      v.position.y = 0.05;
      v.userData.lift = 0.25;
      return v;
    }
    if (kit === "miko") {
      const v = new THREE.Group();
      for (const [x, z, r] of [
        [0, 0, 0.32],
        [0.25, 0.15, 0.22],
        [-0.25, -0.1, 0.24],
        [0.1, -0.3, 0.2],
      ])
        v.add(M(G.sph, toon(0xfff8f0), [x, 0, z], [r, r * 0.55, r]));
      v.position.y = 0.02;
      v.userData.lift = 0.22;
      return v;
    }
    return scooter(kit === "sweet" ? 0xff9ac8 : new THREE.Color(T.ui["--acc"]).getHex());
  }

  // ---------- props ----------
  function candle(T, p, flames) {
    const g = new THREE.Group();
    g.position.set(...p);
    g.add(M(G.cyl, toon(0xefe6d6), [0, 0.09, 0], [0.035, 0.18, 0.035], [0, 0, 0], 0.15));
    const f = M(G.cone, glow(T.flame), [0, 0.22, 0], [0.025, 0.07, 0.025]);
    f.userData.k = flames.length;
    g.add(f);
    flames.push(f);
    return g;
  }
  function glassTex(T) {
    const colors = T.glass;
    if (T.glassStyle === "sky")
      return tex(128, 192, (c, w, h) => {
        const g2 = c.createLinearGradient(0, 0, 0, h);
        g2.addColorStop(0, "#7ec8ff");
        g2.addColorStop(1, "#dff1ff");
        c.fillStyle = g2;
        c.fillRect(0, 0, w, h);
        c.fillStyle = "#fff";
        for (const [x, y, r] of [
          [30, 50, 16],
          [50, 46, 20],
          [72, 52, 14],
          [90, 120, 12],
          [106, 116, 16],
        ]) {
          c.beginPath();
          c.arc(x, y, r, 0, Math.PI * 2);
          c.fill();
        }
      });
    if (T.glassStyle === "screen")
      return tex(128, 192, (c, w, h) => {
        c.fillStyle = "#06081a";
        c.fillRect(0, 0, w, h);
        for (let y = 10; y < h; y += 12) {
          c.fillStyle = colors[Math.floor(rnd() * colors.length)];
          c.fillRect(10 + rnd() * 20, y, 30 + rnd() * 70, 4);
        }
      });
    if (T.glassStyle === "shoji")
      return tex(128, 192, (c, w, h) => {
        c.fillStyle = "#fff6e4";
        c.fillRect(0, 0, w, h);
        c.strokeStyle = "#6a3a20";
        c.lineWidth = 5;
        for (let x = 0; x <= w; x += 32) {
          c.beginPath();
          c.moveTo(x, 0);
          c.lineTo(x, h);
          c.stroke();
        }
        for (let y = 0; y <= h; y += 48) {
          c.beginPath();
          c.moveTo(0, y);
          c.lineTo(w, y);
          c.stroke();
        }
      });
    return tex(128, 192, (c, w, h) => {
      c.fillStyle = "#120a16";
      c.fillRect(0, 0, w, h);
      for (let y = 0; y < h; y += 24)
        for (let x = 0; x < w; x += 22) {
          c.fillStyle = colors[Math.floor(rnd() * colors.length)];
          c.beginPath();
          c.moveTo(x + rnd() * 6, y + rnd() * 6);
          c.lineTo(x + 22, y + rnd() * 6);
          c.lineTo(x + 22 - rnd() * 6, y + 24);
          c.lineTo(x, y + 24 - rnd() * 6);
          c.fill();
        }
      c.strokeStyle = "#0a050c";
      c.lineWidth = 4;
      for (let x = 0; x <= w; x += 22) {
        c.beginPath();
        c.moveTo(x, 0);
        c.lineTo(x, h);
        c.stroke();
      }
      for (let y = 0; y <= h; y += 24) {
        c.beginPath();
        c.moveTo(0, y);
        c.lineTo(w, y);
        c.stroke();
      }
      c.beginPath();
      c.arc(w / 2, 52, 26, 0, Math.PI * 2);
      c.fillStyle = "#fff3";
      c.fill();
      c.lineWidth = 5;
      c.stroke();
    });
  }
  function windowMesh(T, map) {
    if (WK.people) return realWindow();

    // People mode: the chibi plant (five balls with outlines) gives way to the walk demo's plant.
    // The Monitor room's server racks stand where a map says (the loft keeps them off its stair landing).
    if (T.window === "arch") return archWindow(T, map);
    const g = new THREE.Group(),
      frame = toon(T.trim);
    if (T.window === "round") {
      g.add(M(G.disc, new THREE.MeshBasicMaterial({ map }), [0, 1.0, 0], [0.7, 0.7, 1]));
      g.add(M(G.tor, frame, [0, 1.0, 0.02], [0.72, 0.72, 0.3]));
      g.add(M(G.box, frame, [0, 1.0, 0.02], [1.4, 0.05, 0.04]));
      g.add(M(G.box, frame, [0, 1.0, 0.02], [0.05, 1.4, 0.04]));
      return g;
    }
    const w = 1.5,
      h = 1.8;
    g.add(M(G.plane, new THREE.MeshBasicMaterial({ map }), [0, h / 2 + 0.1, 0], [w, h, 1]));
    for (const [x, y, sx, sy] of [
      [0, 0.1, w + 0.1, 0.08],
      [0, h + 0.1, w + 0.1, 0.08],
      [-w / 2, h / 2 + 0.1, 0.08, h],
      [w / 2, h / 2 + 0.1, 0.08, h],
      [0, h / 2 + 0.1, 0.05, h],
    ])
      g.add(M(G.box, frame, [x, y, 0.03], [sx, sy, 0.06]));
    return g;
  }
  function archWindow(T, map) {
    const w = 1.2,
      h = 1.4,
      s = new THREE.Shape();
    s.moveTo(-w / 2, 0);
    s.lineTo(-w / 2, h);
    s.absarc(0, h, w / 2, Math.PI, 0, true);
    s.lineTo(w / 2, 0);
    s.lineTo(-w / 2, 0);
    const geo = new THREE.ShapeGeometry(s, 16);
    const pos = geo.attributes.position,
      uv = geo.attributes.uv;
    for (let i = 0; i < pos.count; i++) uv.setXY(i, (pos.getX(i) + w / 2) / w, pos.getY(i) / (h + w / 2));
    const g = new THREE.Group();
    g.add(new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map, side: THREE.DoubleSide })));
    const frame = new THREE.Mesh(new THREE.ShapeGeometry(s, 16), toon(T.trim));
    frame.scale.set(1.12, 1.06, 1);
    frame.position.set(0, -0.04, -0.01);
    g.add(frame);
    return g;
  }
  function rugTex([a, b]) {
    return tex(256, 256, (c, w) => {
      c.fillStyle = a;
      c.beginPath();
      c.arc(w / 2, w / 2, w / 2, 0, Math.PI * 2);
      c.fill();
      c.strokeStyle = b;
      c.lineWidth = 6;
      for (const r of [118, 100, 44]) {
        c.beginPath();
        c.arc(w / 2, w / 2, r, 0, Math.PI * 2);
        c.stroke();
      }
      c.fillStyle = b;
      for (let k = 0; k < 12; k++) {
        const a2 = (k / 12) * Math.PI * 2;
        c.beginPath();
        c.arc(w / 2 + Math.cos(a2) * 72, w / 2 + Math.sin(a2) * 72, 8, 0, Math.PI * 2);
        c.fill();
      }
    });
  }
  /** Floor lamp beside the sofa. A ceiling light projects onto the desks in this camera angle and hides the chibis. */
  function lamp(T, flames) {
    if (WK.people) return realFloorLamp();
    const g = new THREE.Group();
    g.position.set(2.7, 0, 3.7);
    const pole = toon(0x222222);
    g.add(M(G.cyl, pole, [0, 0.04, 0], [0.22, 0.08, 0.22], [0, 0, 0], 0.08));
    if (T.lamp === "candles") {
      g.add(M(G.cyl, pole, [0, 0.7, 0], [0.04, 1.4, 0.04], [0, 0, 0], 0.2));
      g.add(M(G.box, pole, [0, 1.4, 0], [0.6, 0.04, 0.04]));
      for (const x of [-0.28, 0, 0.28]) g.add(candle(T, [x, 1.42, 0], flames));
    } else if (T.lamp === "neon") {
      g.add(M(G.box, glow(hexN(T.ui["--acc"])), [0, 0.9, 0], [0.06, 1.6, 0.06]));
      g.add(M(G.tor, glow(hexN(T.ui["--gold"])), [0, 1.75, 0], [0.18, 0.18, 0.3]));
    } else if (T.lamp === "lanterns") {
      g.add(M(G.cyl, toon(0x4a2814), [0, 0.6, 0], [0.04, 1.2, 0.04]));
      g.add(M(G.sph, glow(0xff6a50), [0, 1.45, 0], [0.24, 0.32, 0.24]));
      for (const y of [1.15, 1.75]) g.add(M(G.cyl, toon(0x1a1a1a), [0, y, 0], [0.12, 0.05, 0.12]));
    } else {
      g.add(M(G.cyl, pole, [0, 0.8, 0], [0.025, 1.6, 0.025]));
      g.add(M(G.cyl, toon(hexN(T.ui["--acc"]), { side: THREE.DoubleSide }), [0, 1.62, 0], [0.24, 0.3, 0.24], [0, 0, 0], 0.06));
      g.add(M(G.sph, glow(0xfff2c8), [0, 1.5, 0], [0.08, 0.08, 0.08]));
    }
    return g;
  }
  function decor(T, kind, flames) {
    if (WK.people) return realPlant();
    const g = new THREE.Group(),
      [W1, W2] = T.wood.map((c) => toon(c));
    if (kind === "candelabra") {
      g.add(M(G.cyl, toon(0x15101a), [0, 0.7, 0], [0.04, 1.4, 0.04], [0, 0, 0], 0.2));
      g.add(M(G.cone, toon(0x15101a), [0, 0.08, 0], [0.2, 0.16, 0.2]));
      g.add(M(G.box, toon(0x15101a), [0, 1.4, 0], [0.6, 0.04, 0.04]));
      for (const x of [-0.28, 0, 0.28]) g.add(candle(T, [x, 1.42, 0], flames));
    } else if (kind === "whiteboard") {
      for (const x of [-0.55, 0.55]) g.add(M(G.cyl, toon(0x777777), [x, 0.75, 0], [0.025, 1.5, 0.025]));
      g.add(M(G.box, toon(0xfafafa), [0, 1.15, 0], [1.3, 0.8, 0.04], [0, 0, 0], 0.03));
      [0xffd54f, 0x81d4fa, 0xf48fb1, 0xa5d6a7, 0xffd54f].forEach((c, i) =>
        g.add(M(G.box, toon(c), [-0.45 + (i % 3) * 0.3, 1.3 - Math.floor(i / 3) * 0.28, 0.025], [0.2, 0.2, 0.01])),
      );
    } else if (kind === "cake") {
      g.add(M(G.cyl, W1, [0, 0.4, 0], [0.45, 0.04, 0.45], [0, 0, 0], 0.05));
      g.add(M(G.cyl, W2, [0, 0.2, 0], [0.05, 0.4, 0.05]));
      [
        [0.3, 0xffc8dd],
        [0.22, 0xffffff],
        [0.14, 0xbde0fe],
      ].forEach(([r, c], i) => g.add(M(G.cyl, toon(c), [0, 0.5 + i * 0.14, 0], [r, 0.13, r], [0, 0, 0], 0.06)));
      g.add(M(G.sph, toon(0xff3355), [0, 0.95, 0], [0.05, 0.05, 0.05]));
    } else if (kind === "coffin") {
      const cs = new THREE.Shape();
      cs.moveTo(0, 0);
      cs.lineTo(0.22, 0.1);
      cs.lineTo(0.28, 1.0);
      cs.lineTo(0, 1.35);
      cs.lineTo(-0.28, 1.0);
      cs.lineTo(-0.22, 0.1);
      cs.lineTo(0, 0);
      const geo = new THREE.ExtrudeGeometry(cs, { depth: 0.25, bevelEnabled: false });
      const cf = new THREE.Mesh(geo, toon(0x2a0a10));
      cf.position.set(0, 0.02, -0.12);
      cf.rotation.x = -0.12;
      g.add(cf);
      g.add(M(G.box, toon(0xe8b04a), [0, 0.8, 0.12], [0.05, 0.4, 0.03], [-0.12, 0, 0]));
      g.add(M(G.box, toon(0xe8b04a), [0, 0.88, 0.13], [0.22, 0.05, 0.03], [-0.12, 0, 0]));
    } else if (kind === "neon") {
      g.add(M(G.box, toon(0x101424), [0, 0.9, 0], [0.5, 1.8, 0.12], [0, 0, 0], 0.03));
      [0xff2bd6, 0x00f0ff, 0x7b2bff].forEach((c, i) => g.add(M(G.box, glow(c), [0, 0.4 + i * 0.5, 0.07], [0.38, 0.06, 0.02])));
      g.add(M(G.tor, glow(0x00f0ff), [0, 1.55, 0.08], [0.14, 0.14, 0.14]));
    } else {
      // stone lantern
      const S = toon(0x8a8478);
      g.add(M(G.cyl, S, [0, 0.1, 0], [0.22, 0.2, 0.22], [0, 0, 0], 0.05));
      g.add(M(G.cyl, S, [0, 0.45, 0], [0.08, 0.5, 0.08]));
      g.add(M(G.box, S, [0, 0.82, 0], [0.34, 0.26, 0.34], [0, 0, 0], 0.05));
      g.add(M(G.box, glow(0xffcf8a), [0, 0.82, 0.171], [0.16, 0.14, 0.01]));
      g.add(M(G.cone, S, [0, 1.08, 0], [0.32, 0.22, 0.32], [0, Math.PI / 4, 0], 0.05));
    }
    return g;
  }
  function plant(T) {
    if (WK.people) return realPlant();
    const g = new THREE.Group();
    g.add(M(G.cyl, toon(0x6a4a3a), [0, 0.18, 0], [0.18, 0.36, 0.18], [0, 0, 0], 0.08));
    for (let k = 0; k < 5; k++)
      g.add(M(G.sph, toon(T.plant), [Math.cos(k * 1.3) * 0.13, 0.5 + (k % 2) * 0.15, Math.sin(k * 1.3) * 0.13], [0.16, 0.16, 0.16], [0, 0, 0], 0.08));
    return g;
  }
  function bookshelf(T) {
    if (WK.people) return realShelf();
    const g = new THREE.Group(),
      cols = T.glass.concat([T.wood[0]]);
    g.add(M(G.box, toon(T.wood[1]), [0, 1.0, 0], [1.4, 2.0, 0.4], [0, 0, 0], 0.03));
    for (let sy = 0; sy < 4; sy++)
      for (let b = 0; b < 9; b++)
        g.add(
          M(
            G.box,
            toon(new THREE.Color(cols[Math.floor(rnd() * cols.length)]).getHex()),
            [-0.56 + b * 0.14, 0.32 + sy * 0.45, 0.12],
            [0.11, 0.3 + rnd() * 0.08, 0.15],
          ),
        );
    return g;
  }

  // ---------- world (rebuilt on theme change) ----------
  let sized = false,
    world = null,
    agents3d = [],
    pickable = [],
    flames = [],
    lights = [],
    roomCenters = [];
  let T_CUR = null;
  function build(T, refit = true) {
    T_CUR = T;
    if (world) {
      // A world that was never drawn (the view is hidden) holds no shader the next one needs: free the older one now,
      // so hidden rebuilds cannot pile up.
      disposeStale();
      scene.remove(world);
      world.traverse((o) => {
        if (o.isCSS2DObject) o.element.remove(); // removing a parent does not remove its labels
        if (o.geometry && !SHARED.has(o.geometry)) stale.push(o.geometry);
        for (const m of [o.material].flat().filter(Boolean)) if (!SHARED.has(m)) stale.push(m);
      });
    }
    world = new THREE.Group();
    scene.add(world);
    for (const el of pins.values()) el.remove();
    pins.clear(); // agents are rebuilt, so their pins and links are too
    for (const l of [...links]) dropLink(l);
    anchors.clear();
    spots.clear();
    trips.length = 0;
    balls.length = 0;
    agents3d = [];
    pickable = [];
    flames = [];
    lights = [];
    roomCenters = [];
    seed = 11;
    scene.background = new THREE.Color(T.sky);
    scene.fog = new THREE.Fog(T.sky, 60, 110);
    renderer.toneMappingExposure = T.app ? T.exposure : (T.exposure ?? 1.5) * 0.82;
    hemi.color.setHex(T.hemi[0]);
    hemi.groundColor.setHex(T.hemi[1]);
    for (const [k, v] of Object.entries(T.ui)) root.style.setProperty(k, v);
    // Text on the accent colour: dark on a light accent (Ink Mono's is white), white otherwise.
    {
      const c = new THREE.Color(T.ui["--acc"]),
        l = 0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b;
      root.style.setProperty("--accfg", l > 0.45 ? "#111111" : "#ffffff");
    }
    FONT = T.font;
    Object.assign(C, T.status ?? C0);
    root.style.setProperty("--font-display", `"${T.font}", system-ui, sans-serif`);
    root.style.setProperty("--font-brand", `"${T.brand ?? T.font}", system-ui, sans-serif`);
    for (const [k, v] of Object.entries({ "--busy": C.busy, "--waiting": C.waiting, "--shell": C.shell, "--error": C.stuck, "--idle": C.idle }))
      root.style.setProperty(k, "#" + v.toString(16).padStart(6, "0"));
    const glassMap = glassTex(T),
      wallMap = wallTex(T.wall[1]),
      rugMap = rugTex(T.rug);
    // Office: one big room per project, one corner per worktree, one desk per agent session in that corner.
    const GAP = 2.4,
      PAD = 0.7,
      CD = 7.4,
      LOUNGE = 3.4;
    const plans = projects.map((proj) => {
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
      st = stationSize(),
      maxD = Math.max(LD, st.SD, ...plans.map((p) => p.D));
    const rowW = LW + plans.reduce((a, p) => a + p.W, 0) + st.SW + GAP * (plans.length + 1),
      YD = 6;
    // The map contract (spec 5.2): the map decides where things stand and draws its own shell; the code below draws what
    // every map shares (lobby, project rooms with their worktree corners, Monitor room, yard) at the places it returns.
    WK.map ??= new URLSearchParams(location.hash.slice(1)).get("map") || store("office.map") || "strip";
    if (!MAPS[WK.map]) WK.map = "strip";
    WK.zones = [];
    WK.pmSpawn = null;
    const LAY = (WK.lay = MAPS[WK.map].layout({ T, plans, LW, LD, st, GAP, YD, maxD, rowW, glassMap }));
    if (!LAY.open) {
      world.add(M(G.box, toon(new THREE.Color(T.wall[0]).multiplyScalar(0.55).getHex()), [0, -0.16, -maxD / 2 + GAP / 2], [rowW + 1.2, 0.2, maxD + GAP + 0.6]));
      world.add(M(G.box, toon(new THREE.Color(T.rug[0]).multiplyScalar(0.7).getHex()), [0, -0.05, GAP / 2], [rowW, 0.1, GAP - 0.2]));
      world.add(M(G.box, glow(new THREE.Color(T.ui["--acc"]).getHex(), { transparent: true, opacity: 0.5 }), [0, 0.006, GAP / 2], [rowW, 0.01, 0.06]));
    }
    let cx = -rowW / 2,
      look = 0;
    (LAY.lobby ?? buildLobby)(T, LAY.lobbyX, LW, LAY.lobbyD ?? LD);
    cx += LW + GAP;
    for (const plan of LAY.rooms ? [] : plans) {
      const { proj, W, D } = plan;
      const R = new THREE.Group();
      R.position.set(LAY.room(plan).x, 0, LAY.room(plan).z);
      world.add(R);
      cx += W + GAP;
      roomCenters.push({ name: proj.name, pos: R.position.clone().add(new THREE.Vector3(0, 0.6, 0)), zoom: Math.min(1.5, 30 / Math.max(W, D)) });
      WK.zones.push({ name: proj.name, x0: R.position.x - W / 2, z0: R.position.z - D / 2, x1: R.position.x + W / 2, z1: R.position.z + D / 2 });
      if (!WK.lay.open) R.add(M(G.box, toon(0xffffff, { map: floorTex(T.floor, [W / 2, D / 2]) }), [0, -0.1, 0], [W, 0.2, D]));
      for (const [x, z, sx, sz] of [
        [0, D / 2, W, 0.12],
        [W / 2, 0, 0.12, D],
      ])
        R.add(M(G.box, toon(T.trim), [x, 0.03, z], [sx, 0.1, sz]));
      if (!LAY.open) {
        // back wall full height, left wall low so the room stays open to the camera
        R.add(M(G.box, toon(T.wall[0], { map: wallMap }), [0, 1.7, -D / 2], [W, 3.6, 0.25]));
        R.add(M(G.box, toon(T.wall[0], { map: wallMap }), [-W / 2, 0.45, 0], [0.25, 0.9, D]));
        R.add(M(G.box, toon(T.trim), [0, 3.55, -D / 2 + 0.05], [W, 0.12, 0.35]));
        R.add(M(G.box, toon(T.trim), [-W / 2, 0.92, 0], [0.35, 0.06, D]));
        const nWin = Math.max(2, Math.floor(W / 4.2));
        for (let k = 0; k < nWin; k++) {
          const wx = -W / 2 + ((k + 0.5) * W) / nWin;
          const w = windowMesh(T, glassMap);
          w.position.set(wx, T.window === "arch" ? 1.2 : 0.9, -D / 2 + 0.14);
          R.add(w);
        }
        for (let k = 0; k <= nWin; k++)
          R.add(
            M(
              G.cyl,
              toon(T.wall[0]),
              [Math.min(W / 2 - 0.25, Math.max(-W / 2 + 0.25, -W / 2 + (k * W) / nWin)), 1.7, -D / 2 + 0.25],
              [0.18, 3.4, 0.18],
              [0, 0, 0],
              0.04,
            ),
          );
        for (let pz = -D / 2 + 2.5; pz < D / 2; pz += 4) R.add(M(G.cyl, toon(T.wall[0]), [-W / 2, 0.75, pz], [0.2, 1.5, 0.2], [0, 0, 0], 0.04));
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
        font: `800 44px "${FONT}", sans-serif`,
      });
      rl.position.set(0, 4.3, -D / 2);
      R.add(rl);
      // lounge along the front
      const lz = D / 2 - LOUNGE / 2;
      R.add(M(G.disc, toon(0xffffff, { map: rugMap }), [0, 0.012, lz], [1.5, 1.5, 1], [-Math.PI / 2, 0, 0]));
      const sofa = new THREE.Group();
      sofa.position.set(0, 0, lz + 1.0);
      R.add(sofa);
      sofa.add(M(G.box, toon(new THREE.Color(T.rug[0]).getHex()), [0, 0.22, 0], [2.0, 0.3, 0.6], [0, 0, 0], 0.03));
      sofa.add(M(G.box, toon(new THREE.Color(T.rug[0]).getHex()), [0, 0.5, 0.25], [2.0, 0.5, 0.15], [0, 0, 0], 0.03));
      R.add(M(G.cyl, toon(T.wood[0]), [0, 0.25, lz], [0.4, 0.05, 0.4], [0, 0, 0], 0.06));
      R.add(M(G.cyl, toon(T.wood[1]), [0, 0.12, lz], [0.06, 0.25, 0.06]));
      const lp = lamp(T, flames);
      lp.position.set(1.6, 0, lz + 1.0);
      R.add(lp);
      const d1 = decor(T, T.decor, flames);
      d1.position.set(-W / 2 + 0.8, 0, lz);
      R.add(d1);
      for (const px of [-2.4, 2.6, W / 2 - 0.7]) {
        const p = plant(T);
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
        const wb = whiteboard(look);
        wb.position.set(W / 4, 1.9, -D / 2 + 0.16);
        R.add(wb);
        const clock = new THREE.Group();
        clock.position.set(-W / 4, 2.7, -D / 2 + 0.14);
        R.add(clock);
        clock.add(
          M(G.cyl, toon(0xffffff), [0, 0, 0], [0.32, 0.05, 0.32], [Math.PI / 2, 0, 0], 0.08),
          M(G.box, toon(0x222222), [0, 0.09, 0.03], [0.03, 0.2, 0.01]),
          M(G.box, toon(0x222222), [0.06, 0, 0.03], [0.14, 0.03, 0.01]),
        );
        // along the back wall: bookshelves and a printer; by the side wall: a water cooler and a tall plant
        for (const bx of [-W / 2 + 1.4, W / 2 - 1.4]) {
          const bs = bookshelf(T);
          bs.position.set(bx, 0, -D / 2 + 0.4);
          R.add(bs);
        }
        const pr = kitProp(T, "corner");
        pr.position.set(W / 2 - 3.2, 0, -D / 2 + 0.5);
        R.add(pr);
        const wc = kitProp(T, "tall");
        wc.position.set(-W / 2 + 0.6, 0, lz - 1.6);
        R.add(wc);
        const tall = plant(T);
        tall.scale.setScalar(1.8);
        tall.position.set(W / 2 - 0.6, 0, -D / 2 + 0.7);
        R.add(tall);
      }
      const at = (x, z) => R.position.clone().add(new THREE.Vector3(x, 0, z));
      spots.set(proj.name, { coffee: at(W / 2 - 2.4, lz + 0.3), cat: at(-0.9, lz - 0.05), catObj: cat, sofa: [at(-0.7, lz + 0.4), at(0.7, lz + 0.4)] });
      for (const c of plan.corners) {
        c.wt.agents.forEach((a) => (a.room = proj.name));
        buildCorner(T, R, c, look++);
        look += 3;
      }
    }
    LAY.rooms?.(); // a map with rooms of its own kind draws them here, instead of the loop above
    buildStation(T, LAY.stationX, { ...st, SD: LAY.stationD ?? st.SD });
    // yard for detached sessions along the front of all rooms
    const Y = new THREE.Group();
    Y.position.set(LAY.yardX ?? 0, 0, LAY.yardZ);
    world.add(Y);
    roomCenters.push({ name: LAY.yardName ?? "sân sau", pos: Y.position.clone().add(new THREE.Vector3(0, 0.6, 0)), zoom: 1.4 });
    WK.zones.push({
      name: LAY.yardName ?? "sân sau",
      x0: Y.position.x - LAY.yardW / 2,
      z0: Y.position.z - (LAY.yardD ?? YD) / 2,
      x1: Y.position.x + LAY.yardW / 2,
      z1: Y.position.z + (LAY.yardD ?? YD) / 2,
    });

    // In an open map the shell has the walls and the floor: the lobby, the rooms and the Monitor room draw none of their own.
    (LAY.yard ?? buildYard)(T, Y, LAY.yardW, LAY.yardD ?? YD);
    applyStatus();
    renderRoomChips();
    if (sized && refit) fit();
    WK.lay.done?.();
    WK.dirty = true; // the floor plan is read again from the new world
    WK.people ??= !/[?#&]chibi\b/.test(location.href); // people are the Office now (user, 2026-11-18); ?chibi shows the old look for the mechanics checks
    PPL.list = [];
    const wait = WK.people && !PPL.loaded; // the avatars and the scenery are still being read: build again when they are in
    if (wait) peopleLoad().then(() => WK.people && build(T_CUR, false), peopleFail);
    if (WK.people && !wait) {
      peopleDesks(); // before the merge pass: it reads the desks as they will stay
      peopleReal();
    } else realOff();
    if (!location.hash.includes("nobatch")) officeBatch();
    if (WK.people && !wait) peopleApply();
    if (WK.people && !wait) applyAmbience();
    if (WK.respawn) {
      // another map: the player starts again in its PM room
      WK.respawn = false;
      WK.placed = false;
      WK.fly = false;
      if (WK.on) walkPlace();
    }
    walkMapChips?.();
    roomShow(); // the room chips are new after a build: mark the chosen ones again
  }
  /** One worktree's corner of a project room: a tinted zone, its name, its agents and their helpers, its ports. */
  function buildCorner(T, R, { wt, x, z, w }, lookIdx) {
    const C2 = new THREE.Group();
    C2.position.set(x, 0, z);
    R.add(C2);
    C2.userData.wt = wt.name;
    anchors.set(wt.name, C2);
    const tint = new THREE.Color(T.rug[0]);
    C2.add(M(G.plane, glow(tint, { transparent: true, opacity: 0.16, depthWrite: false }), [0, 0.015, 0], [w - 0.2, CD_ - 0.2, 1], [-Math.PI / 2, 0, 0]));
    for (const [px, pz, sx, sz] of [
      [0, -CD_ / 2 + 0.1, w - 0.2, 0.06],
      [0, CD_ / 2 - 0.1, w - 0.2, 0.06],
      [-w / 2 + 0.1, 0, 0.06, CD_ - 0.2],
      [w / 2 - 0.1, 0, 0.06, CD_ - 0.2],
    ])
      C2.add(M(G.box, glow(tint, { transparent: true, opacity: 0.7 }), [px, 0.02, pz], [sx, 0.02, sz]));
    const sign = label(`${wt.name}  ·  ${wt.branch}`, {
      kind: "sign",
      size: 0.36,
      color: T.ui["--text"],
      plate: T.ui["--card"] + "ee",
      edge: T.ui["--gold"] + "aa",
    });
    sign.center.set(0, 0.5);
    sign.position.set(-w / 2 + 0.3, 0.3, CD_ / 2 - 0.35);
    C2.add(sign); // front edge, where no chibi covers it
    const n = wt.agents.length;
    wt.agents.forEach((a) => (a.branch = wt.branch));
    wt.agents.forEach((a, i) => addAgent(T, a, C2, (i - (n - 1) / 2) * 4.4, -1.9, false, lookIdx + i * 5));
    if (wt.ports.length) {
      const lp = new THREE.Group();
      lp.position.set(w / 2 - 0.5, 0, CD_ / 2 - 0.6);
      C2.add(lp);
      lp.add(M(G.cyl, toon(0x15101a), [0, 1.1, 0], [0.05, 2.2, 0.05], [0, 0, 0], 0.2));
      lp.add(M(G.box, toon(0x15101a), [-0.3, 2.15, 0], [0.7, 0.05, 0.05]));
      wt.ports.forEach(([port, cmd], pi) => {
        const y = 1.85 - pi * 0.55;
        lp.add(M(G.box, toon(0x15101a), [-0.55, y + 0.2, 0], [0.02, 0.3 + pi * 0.55, 0.02]));
        lp.add(M(G.box, glow(0x3ecf8e, { transparent: true, opacity: 0.9 }), [-0.55, y, 0], [0.18, 0.24, 0.18], [0, 0, 0], 0.15));
        lp.add(M(G.cone, toon(0x15101a), [-0.55, y + 0.16, 0], [0.15, 0.1, 0.15]));
        const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
        l.position.set(-0.55, y - 0.3, 0.25);
        lp.add(l);
      });
    }
  }
  const CD_ = 7.4;
  function buildYard(T, R, W, D) {
    const grass = M(G.box, toon(0xffffff, { map: floorTex([T.ground[0], T.ground[1], "grass"], [W / 3, D / 3]) }), [0, -0.12, 0], [W, 0.16, D]);
    grass.userData = { amb: "grass", noBatch: true }; // the season and the weather recolour it
    R.add(grass);
    // the yard is open sky: where rain and snow fall
    (world.userData.outdoor ??= []).push({ x0: R.position.x - W / 2, z0: R.position.z - D / 2, x1: R.position.x + W / 2, z1: R.position.z + D / 2 });
    R.add(M(G.box, toon(0x8a8478), [0, -0.02, 0], [W, 0.04, 1.6]));
    // fountain
    R.add(M(G.cyl, toon(0x8a8478), [0, 0.2, 0], [1.3, 0.4, 1.3], [0, 0, 0], 0.03));
    R.add(M(G.cyl, glow(0x5ab0d8, { transparent: true, opacity: 0.75 }), [0, 0.38, 0], [1.15, 0.04, 1.15]));
    R.add(M(G.cyl, toon(0x8a8478), [0, 0.8, 0], [0.12, 1.0, 0.12]));
    R.add(M(G.cyl, toon(0x8a8478), [0, 1.3, 0], [0.5, 0.08, 0.5], [0, 0, 0], 0.05));
    for (let x = -W / 2 + 0.2; x <= W / 2; x += 0.45) {
      R.add(M(G.cyl, toon(0x0f0b12), [x, 0.4, D / 2 - 0.1], [0.025, 0.8, 0.025]));
      R.add(M(G.cone, toon(0x0f0b12), [x, 0.85, D / 2 - 0.1], [0.05, 0.1, 0.05]));
    }
    R.add(M(G.box, toon(0x0f0b12), [0, 0.7, D / 2 - 0.1], [W, 0.03, 0.03]));
    for (const [tx, tz] of [
      [-W / 2 + 1.2, -D / 2 + 1.2],
      [W / 2 - 1.2, -D / 2 + 1.5],
      [-W / 2 + 4, D / 2 - 1.6],
      [W / 2 - 4, D / 2 - 1.4],
      [-9, -1],
      [9, 1],
    ]) {
      const tr2 = tree(T, T.kit ?? "modern");
      tr2.position.set(tx, 0, tz);
      R.add(tr2);
    }
    for (const lx of [-1.6, 1.6]) {
      R.add(M(G.cyl, toon(0x15101a), [lx, 0.9, 2.5], [0.04, 1.8, 0.04]));
      R.add(M(G.box, glow(T.light), [lx, 1.85, 2.5], [0.2, 0.25, 0.2], [0, 0, 0], 0.15));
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
        M(G.box, toon(T.wood[0]), [0, 0.35, 0], [1.6, 0.08, 0.45], [0, 0, 0], 0.04),
        M(G.box, toon(T.wood[0]), [0, 0.6, -0.2], [1.6, 0.4, 0.06], [0, 0, 0], 0.04),
      );
      for (const lx of [-0.65, 0.65]) b.add(M(G.box, toon(0x2a2a2a), [lx, 0.17, 0], [0.06, 0.34, 0.4]));
    }
    for (const [fx, fz] of [
      [-3.2, 1.9],
      [3.2, 1.9],
      [-12, -1.8],
      [12, -1.8],
    ]) {
      R.add(M(G.box, toon(0x7a5034), [fx, 0.12, fz], [1.5, 0.24, 0.6], [0, 0, 0], 0.04));
      for (let k = 0; k < 6; k++) R.add(M(G.sph, toon([0xff6a8a, 0xffd34f, 0xb48aff][k % 3]), [fx - 0.6 + k * 0.24, 0.32, fz + (k % 2 ? 0.1 : -0.1)], 0.09));
    }
    const vm = kitProp(T, "stand");
    vm.position.set(W / 2 - 1.8, 0, -D / 2 + 0.9);
    R.add(vm);
    const pp = new THREE.Group();
    pp.position.set(-W / 2 + 7, 0, 1.2);
    R.add(pp);
    pp.add(M(G.box, toon(0x2f7a52), [0, 0.55, 0], [1.8, 0.05, 1.0], [0, 0, 0], 0.03), M(G.box, toon(0xffffff), [0, 0.64, 0], [0.02, 0.14, 1.0]));
    for (const lx of [-0.75, 0.75]) pp.add(M(G.box, toon(0x2a2a2a), [lx, 0.27, 0], [0.06, 0.55, 0.8]));
    // three theme props (a picnic table, a swing and a hoop in the modern kit) and parked vehicles
    for (const [slot, x, z] of [
      ["yardA", -W / 2 + 12, -0.6],
      ["yardB", W / 2 - 8, 1.6],
      ["yardC", W / 2 - 4.5, 2.2],
    ]) {
      const o = kitProp(T, slot);
      o.position.set(x, 0, z);
      R.add(o);
    }
    for (let k = 0; k < 3; k++) {
      const sc = vehicle(T);
      sc.position.x = -W / 2 + 3 + k * 0.45;
      sc.position.z = -D / 2 + 1.2;
      sc.position.y += 0.08;
      sc.rotation.y = 0.2;
      R.add(sc);
    }
    const ya = (x, z) => R.position.clone().add(new THREE.Vector3(x, 0, z));
    spots.set("yard", {
      pingpong: [ya(-W / 2 + 5.8, 1.2), ya(-W / 2 + 8.2, 1.2)],
      pingY: 0.75,
      box: [ya(-W / 2 + 2, -D / 2 + 1.5), ya(W / 2 - 3, D / 2 - 1.5)],
      vending: ya(W / 2 - 1.8, -D / 2 + 1.9),
    });
    yard.forEach((a) => (a.room = "yard"));
    yard.forEach((a, i) => addAgent(T, a, R, -5 + i * 10, 0.4, true, 40 + i));
  }

  // ---------- lobby: logo wall, reception, waiting sofa, a glass meeting room; the orange-cap courier waits here ----------
  function buildLobby(T, x0, W, D) {
    const R = new THREE.Group();
    R.position.set(x0 + W / 2, 0, -D / 2);
    world.add(R);
    roomCenters.push({ name: "Sảnh", pos: R.position.clone().add(new THREE.Vector3(0, 0.6, 0)), zoom: Math.min(1.5, 30 / Math.max(W, D)) });
    WK.zones.push({ name: "Sảnh", x0: R.position.x - W / 2, z0: R.position.z - D / 2, x1: R.position.x + W / 2, z1: R.position.z + D / 2 });
    const acc = new THREE.Color(T.ui["--acc"]).getHex();
    if (!WK.lay.open) R.add(M(G.box, toon(0xffffff, { map: floorTex(T.floor, [W / 2, D / 2]) }), [0, -0.1, 0], [W, 0.2, D]));
    if (!WK.lay.open) R.add(M(G.box, toon(T.wall[0]), [0, 1.8, -D / 2], [W, 3.8, 0.25]));
    if (!WK.lay.open) R.add(M(G.box, toon(T.wall[0]), [-W / 2, 0.45, 0], [0.25, 0.9, D]));
    if (!WK.lay.open) R.add(M(G.box, toon(T.trim), [0, 3.75, -D / 2 + 0.05], [W, 0.12, 0.35]));
    const logo = tex(512, 160, (g, w, h) => {
      g.fillStyle = T.ui["--card"];
      g.fillRect(0, 0, w, h);
      g.fillStyle = T.ui["--acc"];
      g.fillRect(28, 44, 72, 72);
      g.fillStyle = "#fff";
      g.font = `800 52px "${FONT}", sans-serif`;
      g.fillText("›_", 36, 100);
      g.fillStyle = T.ui["--text"];
      g.font = `800 64px "${FONT}", sans-serif`;
      g.fillText("ikeTerm", 124, 104);
      g.fillStyle = T.ui["--mut"] ?? "#999";
      g.font = `500 22px "${FONT}", sans-serif`;
      g.fillText("agents at work", 128, 140);
    });
    R.add(M(G.box, new THREE.MeshBasicMaterial({ map: logo, toneMapped: false }), [-2.0, 2.2, -D / 2 + 0.15], [4.6, 1.44, 0.04]));
    const desk = new THREE.Group();
    desk.position.set(-2.4, 0, -D / 2 + 3.0);
    R.add(desk);
    desk.add(
      M(G.box, toon(0xf3f1ec), [0, 0.55, 0], [3.2, 1.1, 0.7], [0, 0, 0], 0.03),
      M(G.box, toon(0xf3f1ec), [1.85, 0.55, -0.55], [0.7, 1.1, 1.8], [0, 0, 0], 0.03),
      M(G.box, glow(acc), [0, 0.75, 0.36], [3.2, 0.08, 0.01]),
      M(G.box, toon(T.wood[0]), [0.3, 1.13, 0], [3.8, 0.06, 0.85], [0, 0, 0], 0.03),
      M(G.box, toon(0x1d1f27), [-0.6, 1.35, -0.1], [0.5, 0.34, 0.04], [0, 0.3, 0], 0.06),
    );
    const sofa = new THREE.Group();
    sofa.position.set(-W / 2 + 1.6, 0, D / 2 - 1.6);
    sofa.rotation.y = Math.PI / 2;
    R.add(sofa);
    const rug = new THREE.Color(T.rug[0]).getHex();
    sofa.add(M(G.box, toon(rug), [0, 0.22, 0], [2.2, 0.3, 0.65], [0, 0, 0], 0.03), M(G.box, toon(rug), [0, 0.5, -0.27], [2.2, 0.5, 0.15], [0, 0, 0], 0.03));
    R.add(M(G.cyl, toon(T.wood[0]), [-W / 2 + 2.7, 0.22, D / 2 - 1.6], [0.45, 0.05, 0.45], [0, 0, 0], 0.06));
    for (const [px, pz] of [
      [-W / 2 + 0.6, -D / 2 + 0.7],
      [W / 2 - 3.6, -D / 2 + 0.7],
      [-W / 2 + 0.6, D / 2 - 0.5],
    ]) {
      const pt = plant(T);
      pt.scale.setScalar(1.4);
      pt.position.set(px, 0, pz);
      R.add(pt);
    }
    const mr = new THREE.Group();
    mr.position.set(W / 2 - 1.7, 0, -D / 2 + 2.0);
    R.add(mr);
    const glass = new THREE.MeshBasicMaterial({ color: 0xbfe6ff, transparent: true, opacity: 0.16, depthWrite: false, side: THREE.DoubleSide });
    for (const [x, z, sx, sz] of [
      [-1.5, 0, 0.05, 3.6],
      [-0.95, 1.8, 1.1, 0.05],
      [1.05, 1.8, 0.9, 0.05], // walk view: the gap between the two panes is the door of the PM room
    ]) {
      mr.add(M(G.box, glass, [x, 1.2, z], [sx, 2.4, sz]));
      mr.add(M(G.box, toon(0x2a2d36), [x, 2.42, z], [Math.max(sx, 0.06), 0.06, Math.max(sz, 0.06)]));
    }
    mr.add(M(G.box, toon(T.wood[0]), [0, 0.42, 0], [1.6, 0.06, 1.0], [0, 0, 0], 0.04), M(G.cyl, toon(T.wood[1]), [0, 0.2, 0], [0.08, 0.4, 0.08]));
    for (const [x, z] of [
      [-0.55, -0.8],
      [0.55, -0.8],
      [-0.55, 0.8],
      [0.55, 0.8],
    ])
      mr.add(M(G.box, toon(0x3a3d48), [x, 0.3, z], [0.4, 0.06, 0.4], [0, 0, 0], 0.08));
    mr.add(M(G.box, toon(0xffffff), [0, 1.5, -1.7], [1.8, 1.0, 0.04]));
    const ml = label("Phòng PM", { kind: "sign", size: 0.26, color: T.ui["--text"], plate: T.ui["--card"] + "ee", edge: T.ui["--gold"] + "88" });
    ml.position.set(0, 2.7, 1.8);
    mr.add(ml);
    WK.pmRoom = mr;
    const rl = label(tr("Sảnh · lễ tân"), {
      kind: "room",
      color: T.ui["--gold"],
      size: 0.7,
      plate: T.ui["--card"] + "dd",
      edge: T.ui["--gold"] + "88",
      font: `800 44px "${FONT}", sans-serif`,
    });
    rl.position.set(0, 4.5, -D / 2);
    R.add(rl);
    const pl = new THREE.PointLight(T.light, 12, Math.max(W, D), 1.4);
    pl.position.set(0, 3, 0);
    R.add(pl);
    lights.push(pl);
    courier = makeCourier(T, R, 0.4, -D / 2 + 4.6);
  }
  /** A whiteboard with sticky notes for a project room's back wall. */
  function whiteboard(n) {
    const g = new THREE.Group();
    g.add(M(G.box, toon(0xf7f7f4), [0, 0, 0], [2.4, 1.3, 0.05], [0, 0, 0], 0.03), M(G.box, toon(0x9aa0aa), [0, -0.7, 0.06], [2.4, 0.06, 0.1]));
    for (let k = 0; k < 9; k++)
      g.add(
        M(
          G.box,
          toon([0xffd34f, 0xff9ab0, 0x9be7c4, 0x9cc8ff][(k + n) % 4]),
          [-0.85 + (k % 3) * 0.85 + ((k * 7 + n) % 3) * 0.06, 0.32 - Math.floor(k / 3) * 0.36, 0.035],
          [0.26, 0.26, 0.01],
        ),
      );
    return g;
  }

  // ---------- Monitor room: one watcher per monitor, a video wall of recent events, a courier of its own ----------
  const TOOL_C = { Jira: 0x2684ff, GitLab: 0xfc6d26, GitHub: 0xc9d1d9, Sentry: 0xa78bfa, Lịch: 0xb48aff, Shell: 0x3ecf8e, ikeTerm: 0x5ad1e6 };
  const MON_C = { ok: 0x3ecf8e, firing: 0xf5a524, error: 0xff4d6d, paused: 0x8a7a95 };
  const MON_LABEL = { ok: "đang chạy", firing: "có sự kiện", error: "lỗi", paused: "tạm dừng" };
  const toolHex = (tool) => "#" + (TOOL_C[tool] ?? 0xffffff).toString(16).padStart(6, "0");
  let wallCanvas = null,
    wallTexture = null;
  function stationSize() {
    const per = 3,
      rows = Math.max(1, Math.ceil(monitors.length / per));
    return { per, SW: per * 4.6 + 1.6, SD: rows * 4.4 + 5.4 };
  }
  function buildStation(T, x0, { per, SW, SD }) {
    watchers = [];
    const R = new THREE.Group();
    R.position.set(x0 + SW / 2, WK.lay.stationY ?? 0, WK.lay.stationZ ?? -SD / 2);
    world.add(R);
    roomCenters.push({ name: "Phòng Monitor", pos: R.position.clone().add(new THREE.Vector3(0, 0.6, 0)), zoom: Math.min(1.5, 30 / Math.max(SW, SD)) });
    WK.zones.push({ name: "Phòng Monitor", x0: R.position.x - SW / 2, z0: R.position.z - SD / 2, x1: R.position.x + SW / 2, z1: R.position.z + SD / 2 });
    const acc = new THREE.Color(T.ui["--acc"]).getHex();
    R.add(M(G.box, WK.people ? realMat("floor", SW, SD) : toon(new THREE.Color(T.ui["--card"]).getHex()), [0, -0.1, 0], [SW, 0.2, SD]));
    if (!WK.people)
      for (let gx = -SW / 2 + 1; gx < SW / 2; gx += 1.2) R.add(M(G.box, glow(acc, { transparent: true, opacity: 0.14 }), [gx, 0.005, 0], [0.025, 0.01, SD]));
    if (!WK.people)
      for (let gz = -SD / 2 + 1; gz < SD / 2; gz += 1.2) R.add(M(G.box, glow(acc, { transparent: true, opacity: 0.14 }), [0, 0.005, gz], [SW, 0.01, 0.025]));
    if (!WK.lay.open) R.add(M(G.box, toon(T.wall[0]), [0, 1.8, -SD / 2], [SW, 3.8, 0.25]));
    if (!WK.lay.open) R.add(M(G.box, toon(T.wall[0]), [SW / 2, 0.45, 0], [0.25, 0.9, SD]));
    if (!WK.lay.open) R.add(M(G.box, toon(T.trim), [0, 3.75, -SD / 2 + 0.05], [SW, 0.12, 0.35]));
    // video wall: recent events from every monitor
    wallCanvas = document.createElement("canvas");
    wallCanvas.width = 1024;
    wallCanvas.height = 400;
    wallTexture = new THREE.CanvasTexture(wallCanvas);
    wallTexture.colorSpace = THREE.SRGBColorSpace;
    const ww = Math.min(SW - 2.4, 7.4),
      wh = (ww * 400) / 1024; // stays inside the 3.8 high wall
    R.add(M(G.box, toon(0x15151c), [0, 2.15, -SD / 2 + 0.16], [ww + 0.25, wh + 0.25, 0.08], [0, 0, 0], 0.03));
    const scr = new THREE.Mesh(G.plane, new THREE.MeshBasicMaterial({ map: wallTexture, toneMapped: false }));
    scr.scale.set(ww, wh, 1);
    scr.position.set(0, 2.15, -SD / 2 + 0.21);
    R.add(scr);
    const pl = new THREE.PointLight(acc, 10, Math.max(SW, SD), 1.4);
    pl.position.set(0, 3, 0);
    R.add(pl);
    lights.push(pl);
    const rl = label(tr("Phòng Monitor"), {
      kind: "room",
      color: T.ui["--gold"],
      size: 0.7,
      plate: T.ui["--card"] + "dd",
      edge: T.ui["--gold"] + "88",
      font: `800 44px "${FONT}", sans-serif`,
    });
    rl.position.set(0, 4.5, -SD / 2);
    R.add(rl);
    // server racks by the side wall
    for (const rz of WK.lay.rackZ?.(SD) ?? [-SD / 2 + 1.2, -SD / 2 + 2.2]) {
      const rk = new THREE.Group();
      rk.position.set(SW / 2 - 0.6, 0, rz);
      R.add(rk);
      rk.add(M(G.box, toon(0x1b1d24), [0, 1.0, 0], [0.7, 2.0, 0.8], [0, 0, 0], 0.03));
      for (let k = 0; k < 8; k++)
        rk.add(M(G.box, glow([0x3ecf8e, 0x4fc3f7, 0xf5a524][k % 3]), [-0.36, 0.3 + k * 0.22, -0.2 + (k % 3) * 0.12], [0.01, 0.05, 0.08]));
    }
    monitors.forEach((m, i) => addWatcher(T, m, R, ((i % per) - (per - 1) / 2) * 4.6, -SD / 2 + 3.4 + Math.floor(i / per) * 4.4));
    for (const px of [-SW / 2 + 0.7, SW / 2 - 0.7]) {
      const pt = plant(T);
      pt.position.set(px, 0, SD / 2 - 0.7);
      R.add(pt);
    }
    mcourier = makeCourier(T, R, -SW / 2 + 1.4, SD / 2 - 1.0, { cap: 0x4fc3f7, plate: "rgba(79,195,247,.95)", hash: 0.2 });
    drawWall();
  }
  function addWatcher(T, m, R, x, z) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    R.add(g);
    const it = { data: { name: m.name, helper: false, monitor: true, mon: m }, group: g, hud: new THREE.Group(), k: 1 };
    g.add(it.hud);
    const tc = TOOL_C[m.tool] ?? 0xffffff,
      desk = new THREE.Group();
    desk.position.set(0, 0, 0.8);
    g.add(desk);
    desk.add(M(G.box, toon(T.wood[0]), [0, 0.4, 0], [1.9, 0.08, 0.62], [0, 0, 0], 0.04));
    for (const sx of [-0.85, 0.85]) desk.add(M(G.box, toon(T.wood[1]), [sx, 0.19, 0], [0.08, 0.38, 0.5]));
    desk.add(M(G.box, toon(T.wood[1]), [0, 0.25, 0.27], [1.7, 0.3, 0.04]), M(G.box, glow(tc), [0, 0.3, 0.295], [1.7, 0.06, 0.01]));
    // three low screens facing the watcher, so the face stays visible over them
    for (const sx of [-0.55, 0, 0.55]) {
      desk.add(M(G.box, toon(0x1d1f27), [sx, 0.6, 0.12], [0.48, 0.32, 0.03], [0, sx * -0.6, 0], 0.08));
      desk.add(M(G.box, glow(tc, { transparent: true, opacity: 0.85 }), [sx, 0.6, 0.1], [0.42, 0.26, 0.005], [0, sx * -0.6, 0]));
    }
    g.add(M(G.box, toon(T.wood[1]), [0, 0.62, -0.42], [0.62, 0.7, 0.08], [0, 0, 0], 0.05));
    g.add(M(G.cyl, toon(0x15101a), [1.15, 0.6, 0.8], [0.04, 1.2, 0.04]));
    it.lamp = new THREE.Mesh(G.sph, new THREE.MeshBasicMaterial({ color: MON_C[m.state] ?? MON_C.ok }));
    it.lamp.position.set(1.15, 1.25, 0.8);
    it.lamp.scale.setScalar(0.14);
    g.add(it.lamp);
    it.ch = CH.makeChibi(+ctype.value || 0, CH.outfitFor("mon " + m.id), CH.hashOf("mon " + m.id));
    it.ch.g.scale.setScalar(1.15);
    g.add(it.ch.g);
    it.ch.body.add(heldProp("monitor"));
    const nl = label(`${m.tool} · ${m.name}`, { kind: "staff", size: 0.3, color: T.ui["--text"], plate: T.ui["--card"] + "e6", edge: toolHex(m.tool) });
    nl.position.set(0, 2.1, 0);
    it.hud.add(nl);
    it.sub = label(`${m.project} → ${m.targetName}`, {
      kind: "helper",
      size: 0.22,
      color: T.ui["--text"],
      plate: T.ui["--card"] + "cc",
      edge: toolHex(m.tool) + "88",
    });
    it.sub.position.set(0, 0.25, 1.45);
    it.hud.add(it.sub);
    nl.element.onclick = () => showMon(it);
    nl.element.title = tr("Mở monitor");
    it.ch.g.traverse((o) => {
      if (o.isMesh) {
        o.userData.monitor = it;
        pickable.push(o);
      }
    });
    it.lamp.userData.monitor = it;
    pickable.push(it.lamp);
    watchers.push(it);
  }
  function setLamp(w) {
    w.lamp.material.color.setHex(MON_C[w.firingUntil > now() ? "firing" : w.data.mon.state] ?? MON_C.ok);
    invalidate();
  }
  function drawWall() {
    if (!wallCanvas) return;
    const g = wallCanvas.getContext("2d"),
      W = 1024,
      H = 400;
    g.fillStyle = "#0b0f1a";
    g.fillRect(0, 0, W, H);
    g.font = `700 30px "${FONT}", sans-serif`;
    if (!monitors.length) {
      g.fillStyle = "#8d9ab8";
      g.fillText(tr("Chưa có monitor"), 28, 48);
    } else {
      const on = monitors.filter((m) => m.state !== "paused").length,
        err = monitors.filter((m) => m.state === "error").length;
      g.fillStyle = "#7cf0b9";
      g.fillText(tr("● {n} monitor đang chạy", { n: on }), 28, 48);
      if (err) {
        g.fillStyle = "#ff6b86";
        g.fillText(tr("▲ {n} lỗi", { n: err }), 520, 48);
      }
    }
    g.fillStyle = "#2a3350";
    g.fillRect(28, 66, W - 56, 2);
    monFeed.slice(0, 6).forEach((e, i) => {
      const y = 112 + i * 48;
      g.fillStyle = toolHex(e.tool);
      g.fillRect(28, y - 28, 8, 36);
      g.fillStyle = "#8d9ab8";
      g.font = "500 22px ui-monospace, Menlo, monospace";
      g.fillText(e.time, 50, y);
      g.fillStyle = i === 0 ? "#ffffff" : "#c9d3ea";
      g.font = `${i === 0 ? 700 : 500} 26px "${FONT}", sans-serif`;
      const txt = `${e.tool} · ${e.text}`;
      g.fillText(txt.length > 56 ? txt.slice(0, 55) + "…" : txt, 140, y);
    });
    if (wallTexture) wallTexture.needsUpdate = true;
    invalidate();
  }
  const hhmm = () => new Date().toTimeString().slice(0, 5);
  /** One event: the watcher calls it out, the wall and the card log show it; on auto-send the Monitor-room Culi carries it to the target. `quiet` (history at mount) skips the call-out and the trip. */
  function monitorEvent(e, quiet = false) {
    const w = watchers.find((x) => x.data.mon.id === e.monitorId),
      m = monitors.find((x) => x.id === e.monitorId);
    if (!m) return;
    const time = e.time ?? hhmm();
    monFeed.unshift({ time, tool: m.tool, text: e.text });
    if (monFeed.length > 8) monFeed.length = 8;
    m.log = [{ time, text: e.text }, ...(m.log ?? [])].slice(0, 5);
    drawWall();
    if (w && monOpen === w) showMon(w);
    if (quiet || !w) return;
    w.firingUntil = now() + 5;
    setLamp(w);
    later(() => setLamp(w), 5100);
    talk(w, "🔔 " + (e.text.length > 40 ? e.text.slice(0, 39) + "…" : e.text), 2600);
    sfx("pop");
    const target = e.targetId && agents3d.find((x) => x.data.id === e.targetId && !x.data.helper);
    if (target && m.deliver === "auto") courierJob(w, target, "📨 " + (e.text.length > 28 ? e.text.slice(0, 27) + "…" : e.text), tr("Đã nhận"), mcourier);
  }
  let monOpen = null;
  function showMon(w) {
    const el = $("monCard");
    monOpen = w;
    if (!w) {
      el.classList.remove("open");
      return;
    }
    showCard(null);
    const m = w.data.mon,
      col = "#" + (MON_C[m.state] ?? MON_C.ok).toString(16).padStart(6, "0");
    el.innerHTML = `<h3>${esc(m.name)} <span class="pill" style="color:${col}">${tr(MON_LABEL[m.state] ?? m.state)}</span><button type="button" class="x" aria-label="${tr("Đóng")}">✕</button></h3>
      <div class="mut">${esc(m.project)} · ${esc(m.kind)} · ${esc(m.tool)}</div>
      ${m.error ? `<p class="err">${esc(m.error)}</p>` : ""}
      <dl><dt>${tr("Params")}</dt><dd><code>${esc(m.params)}</code></dd><dt>${tr("Chu kỳ")}</dt><dd>${esc(m.every)}</dd>
        <dt>${tr("Gửi tới")}</dt><dd>${esc(m.targetName)} · ${tr(m.deliver === "inbox" ? "hộp thư" : "tự gửi")}</dd><dt>${tr("Lần chạy cuối")}</dt><dd>${esc(m.last ?? "—")}</dd></dl>
      <div class="mut">${tr("Sự kiện gần đây")}</div>
      <ul>${(m.log ?? []).map((x) => `<li><span class="mut">${esc(x.time)}</span> ${esc(x.text)}</li>`).join("") || `<li class="mut">${tr("Chưa có sự kiện.")}</li>`}</ul>
      <div class="row"><button type="button" class="primary" data-a="run">${tr("Chạy ngay")}</button><button type="button" data-a="toggle">${tr(m.state === "paused" ? "Tiếp tục" : "Tạm dừng")}</button><button type="button" data-a="edit">${tr("Sửa…")}</button></div>`;
    el.classList.add("open");
    el.querySelector(".x").onclick = () => showMon(null);
    el.querySelectorAll("[data-a]").forEach((b) => (b.onclick = () => callbacks.monitor(m.id, b.dataset.a)));
  }

  /** What a helper chibi holds: a clipboard for a subagent, a laptop for a bash command, a magnifier for Monitor, books for a workflow. */
  function heldProp(kind) {
    const g = new THREE.Group();
    g.position.set(0, 0.42, 0.24);
    if (kind === "bash") {
      g.add(M(G.box, toon(0x2a2f3a), [0, 0, 0], [0.3, 0.02, 0.2], [0, 0, 0], 0.1));
      g.add(M(G.box, glow(0x3ecf8e), [0, 0.1, -0.09], [0.28, 0.18, 0.01], [-0.3, 0, 0]));
    } else if (kind === "monitor") {
      g.add(M(G.tor, toon(0xd9b26a), [0.05, 0.12, 0], [0.09, 0.09, 0.4]));
      g.add(M(G.disc, glow(0xbfe6ff, { transparent: true, opacity: 0.6 }), [0.05, 0.12, 0], [0.08, 0.08, 1]));
      g.add(M(G.cyl, toon(0x5a3a20), [0.12, 0.0, 0], [0.02, 0.14, 0.02], [0, 0, 0.6]));
    } else if (kind === "workflow")
      [0xc2185b, 0x4f8cff, 0x26a69a].forEach((c, k) => g.add(M(G.box, toon(c), [0, k * 0.06, 0], [0.24 - k * 0.02, 0.05, 0.17], [0, k * 0.25, 0], 0.1)));
    else {
      g.add(M(G.box, toon(0x8a5a3a), [0, 0.04, 0], [0.2, 0.26, 0.02], [-0.5, 0, 0], 0.1));
      g.add(M(G.box, toon(0xffffff), [0, 0.04, 0.012], [0.16, 0.2, 0.01], [-0.5, 0, 0]));
    }
    return g;
  }
  /** One agent at its desk, or (helper) one subagent or background task as a smaller chibi in front of its parent's desk. */
  function addAgent(T, a, parent, x, z, inYard, lookIdx, helper = false) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    parent.add(g);
    const look = T.looks[lookIdx % T.looks.length],
      k = helper ? 0.62 : 1;
    const it = { data: a, group: g, inYard, room: a.room, hud: new THREE.Group(), k };
    // Everything that marks the chibi (status ring, history column, labels) lives in `hud`, which follows it when it walks.
    g.add(it.hud);
    if (!inYard && !helper) {
      const desk = new THREE.Group();
      desk.position.set(0, 0, 0.78);
      g.add(desk);
      const W1 = toon(T.wood[0]),
        W2 = toon(T.wood[1]);
      desk.add(M(G.box, W1, [0, 0.4, 0], [1.5, 0.08, 0.6], [0, 0, 0], 0.04));
      for (const sx of [-0.65, 0.65]) desk.add(M(G.box, W2, [sx, 0.19, 0], [0.08, 0.38, 0.5]));
      desk.add(M(G.box, W2, [0, 0.25, 0.27], [1.3, 0.3, 0.04]));
      for (const s of [-1, 1]) desk.add(M(G.box, toon(0xf1e6cf), [s * 0.13, 0.46, -0.02], [0.25, 0.02, 0.3], [0, 0, s * -0.12], 0.08));
      desk.add(M(G.box, toon(new THREE.Color(T.rug[0]).getHex()), [0, 0.445, -0.02], [0.56, 0.015, 0.34]));
      it.glow = new THREE.Mesh(
        G.plane,
        new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }),
      );
      it.glow.scale.set(0.6, 0.6, 1);
      it.glow.rotation.x = -Math.PI / 2;
      it.glow.position.set(0, 0.5, -0.02);
      desk.add(it.glow);
      it.rune = M(
        G.ring,
        glow(0xffffff, { transparent: true, opacity: 0.8, side: THREE.DoubleSide }),
        [0, 0.75, -0.02],
        [0.32, 0.32, 0.32],
        [-Math.PI / 2, 0, 0],
      );
      desk.add(it.rune);
      desk.add(candle(T, [0.58, 0.44, -0.15], flames));
      g.add(M(G.box, W2, [0, 0.62, -0.42], [0.62, 0.7, 0.08], [0, 0, 0], 0.05)); // chair
    }
    it.ring = M(G.ring, glow(0xffffff, { transparent: true, opacity: 0.9, side: THREE.DoubleSide }), [0, 0.02, 0], [1.1 * k, 1.1 * k, 1], [-Math.PI / 2, 0, 0]);
    it.ring2 = M(
      G.hex,
      glow(0xffffff, { transparent: true, opacity: 0.6, side: THREE.DoubleSide }),
      [0, 0.021, 0],
      [1.1 * k, 1.1 * k, 1],
      [-Math.PI / 2, 0, 0],
    );
    it.ringK = 1.1 * k;
    it.hud.add(it.ring, it.ring2);
    it.aura = M(G.sph, glow(0xff2244, { transparent: true, opacity: 0.18, depthWrite: false }), [0, 0.85 * k, 0], [0.85 * k, 1.05 * k, 0.85 * k]);
    it.hud.add(it.aura);
    // Style from the dropdown; outfit picked from the agent's name, so it is random-looking but stable.
    // Skin colours come from the name too: every agent looks different, and the same on every visit.
    it.ch = CH.makeChibi(+ctype.value || 0, CH.outfitFor(a.name), CH.hashOf(a.name + (a.parent ?? "")));
    it.ch.g.scale.setScalar(1.15 * k);
    g.add(it.ch.g);
    if (helper) it.ch.body.add(heldProp(a.kind));
    if (helper && !inYard) {
      // a small desk and stool of its own, so a subagent works like its parent does
      const W1 = toon(T.wood[0]),
        W2 = toon(T.wood[1]),
        d = new THREE.Group();
      d.position.set(0, 0, 0.42);
      g.add(d);
      d.add(M(G.box, W1, [0, 0.3, 0], [0.62, 0.05, 0.34], [0, 0, 0], 0.05));
      for (const lx of [-0.27, 0.27]) d.add(M(G.box, W2, [lx, 0.14, 0], [0.04, 0.28, 0.28]));
      d.add(
        M(G.box, toon(0x2a2f3a), [0, 0.42, -0.08], [0.3, 0.2, 0.02], [-0.15, 0, 0], 0.08),
        M(G.box, glow(C[a.done ? "idle" : "busy"]), [0, 0.42, -0.068], [0.26, 0.16, 0.005], [-0.15, 0, 0]),
      );
      g.add(M(G.cyl, W2, [0, 0.12, -0.22], [0.13, 0.24, 0.13], [0, 0, 0], 0.08));
    }
    it.bang = bubble("!", "#e08a00");
    it.bang.position.set(0.5 * k, 2.35 * k, 0);
    it.hud.add(it.bang);
    it.zz = spriteLabel("Zz", { color: "#b9a6e0", plate: null, size: 0.4 * k, font: `italic 700 40px "${FONT}", sans-serif` });
    it.zz.position.set(0.5 * k, 2.0 * k, 0);
    it.zzY = 2.0 * k;
    it.hud.add(it.zz);
    const nl = label(a.name, {
      kind: helper ? "helper" : "agent",
      size: helper ? 0.22 : 0.32,
      color: T.ui["--text"],
      plate: T.ui["--card"] + "e6",
      edge: T.ui["--gold"] + "88",
    });
    nl.position.set(0, helper ? 1.45 : 2.1, 0);
    it.hud.add(nl);
    it.ch.g.traverse((o) => {
      if (o.isMesh) {
        o.userData.agent = it;
        pickable.push(o);
      }
    });
    for (const o of [it.bang, it.zz]) {
      o.userData.agent = it;
      pickable.push(o);
    }
    nl.element.onclick = () => showCard(it);
    nl.element.title = tr("Mở chat");
    agents3d.push(it);
    if (helper) return;
    // helpers in rows of three in front of the desk, each with its own status
    const helpers = [
      ...(a.subs || []).map(([type, desc, done, id]) => ({
        id: "sub:" + id,
        kind: "agent",
        name: type.replace(/^.*:/, "") || "agent",
        type,
        topic: desc,
        done,
      })),
      ...(a.tasks || []).map(([kind, desc, run, id]) => ({
        id: "task:" + id,
        kind,
        name: kind === "bash" ? desc.split(" ")[0] || "bash" : kind,
        type: kind,
        topic: desc,
        done: !run,
      })),
    ];
    helpers.forEach((h, i) => {
      Object.assign(h, { helper: true, parent: a.name, parentId: a.id, room: a.room, status: h.done ? "idle" : "busy" });
      h.history = record(h.id, h.status);
      addAgent(T, h, g, ((i % 4) - 1.5) * 1.05, 1.85 + Math.floor(i / 4) * 1.25, false, lookIdx + 2 + i, true);
    });
  }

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
    invalidate();
  };
  motionQ.addEventListener("change", onMotion);
  cleanups.push(() => motionQ.removeEventListener("change", onMotion));
  function applyStatus() {
    let wait = 0,
      busy = 0;
    for (const it of agents3d) {
      const st = mode === "4d" ? statusAt(it.data, t) : it.data.status;
      if (!it.data.helper && t >= 0 && it.data.heard && it.data.heard !== st) {
        if (st === "waiting") sfx("ask");
        else if (st === "idle" && it.data.heard === "busy") sfx("done");
      }
      if (t >= 0) it.data.heard = st;
      it.status = st;
      if (!it.data.helper) {
        if (st === "waiting") wait++;
        if (st === "busy" || st === "shell") busy++;
      }
      const col = C[st] ?? C.idle;
      it.ring.material.color.setHex(col);
      it.ring2.material.color.setHex(col);
      if (it.glow) {
        it.glow.material.color.setHex(st === "idle" ? 0x2a1f31 : col);
        it.rune.material.color.setHex(col);
        it.rune.visible = st !== "idle";
      }
      it.bang.visible = st === "waiting";
      it.zz.visible = st === "idle";
      it.aura.visible = st === "stuck";
      it.ch.blink(st === "idle");
      it.ch.head.rotation.set(st === "idle" ? 0.3 : 0, 0, it.ch.tilt + (st === "waiting" ? 0.15 : 0));
      it.ch.arms.forEach((a) => (a.rotation.x = st === "busy" ? -1.0 : 0));
      it.ch.g.rotation.z = 0;
      it.ch.body.rotation.z = 0;
    }
    syncPins();
    invalidate();
  }

  // ---------- question pins: answer a waiting agent right in the office, without opening its terminal ----------
  const asksEl = $("asks"),
    pins = new Map();
  function syncPins() {
    const want = new Set(agents3d.filter((it) => it.status === "waiting" && it.data.ask && t >= 0));
    for (const [it, el] of pins)
      if (!want.has(it)) {
        el.remove();
        pins.delete(it);
      }
    for (const it of want) {
      if (pins.has(it)) continue;
      const el = document.createElement("div");
      el.className = "askpin";
      el.setAttribute("role", "group");
      el.setAttribute("aria-label", tr("{n} hỏi", { n: it.data.name }));
      el.setAttribute("aria-label", tr("{n} hỏi", { n: it.data.name }));
      el.innerHTML = `<div class="top"><button class="q" title="${tr("Mở chat")}"><b>${esc(it.data.name)}:</b> ${esc(tr(it.data.ask.q))}</button><button class="open" aria-label="${tr("Mở chat")}" title="${tr("Mở chat")}"><svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 3h6v6"/><path d="M10 14 21 3"/><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/></svg></button></div><div class="btns">${askButtons(it.data)}<button data-chat>${tr("Chat…")}</button></div>`;
      el.querySelectorAll("[data-ans]").forEach((b) => (b.onclick = () => answer(it, b.dataset.ans)));
      el.querySelector("[data-chat]").onclick = el.querySelector(".q").onclick = el.querySelector(".open").onclick = () => showCard(it);
      asksEl.append(el);
      pins.set(it, el);
    }
  }
  const v3 = new THREE.Vector3();
  function placePins() {
    const r = viewSize; // cached by resize(): reading layout here would force a layout every frame, after the label writes
    for (const [it, el] of pins) {
      it.bang.getWorldPosition(v3);
      v3.y += 0.35;
      v3.project(WK.on ? WK.cam : camera);
      const off = v3.z > 1 || Math.abs(v3.x) > 1.05 || Math.abs(v3.y) > 1.05 || selected === it;
      el.style.display = off ? "none" : "";
      el.style.left = ((v3.x + 1) / 2) * r.width + "px";
      el.style.top = ((1 - v3.y) / 2) * r.height + "px";
    }
  }

  // ---------- links: who talks to whom ----------
  // Kinds and colours: main hands work to a subagent, a subagent returns its result, two sessions message each other,
  // one worktree merges into another. An event draws an arc with a packet flying along it, then fades out.
  // Cost: an arc exists only for a few seconds after an event, at most MAX_LINKS at once; with none, nothing animates.
  const LINK = { dispatch: 0x7c7cf5, result: 0x3ecf8e, message: 0xf5a524, merge: 0xc084fc };
  const MAX_LINKS = 12,
    FLY = 1.3,
    FADE = 2.5,
    PACKET = new THREE.SphereGeometry(0.16, 16, 12);
  let links = [];
  const anchors = new Map(); // worktree name -> corner group, set in buildCorner
  function endPoint(o) {
    const v = new THREE.Vector3();
    o.getWorldPosition(v);
    v.y += o.isGroup && anchors.has(o.userData.wt) ? 0.4 : 1.7;
    return v;
  }
  function linkEvent(from, to, kind) {
    if (!from || !to || from === to) return;
    const a = endPoint(from),
      b = endPoint(to),
      mid = a.clone().add(b).multiplyScalar(0.5);
    mid.y += 1 + a.distanceTo(b) * 0.25;
    const curve = new THREE.QuadraticBezierCurve3(a, mid, b);
    // A thin tube, since WebGL lines are always 1 px wide; a handful at once is cheap.
    const line = new THREE.Mesh(
      new THREE.TubeGeometry(curve, 32, 0.045, 6),
      new THREE.MeshBasicMaterial({ color: LINK[kind], transparent: true, opacity: 0.9, depthTest: false }),
    );
    const dot = new THREE.Mesh(PACKET, new THREE.MeshBasicMaterial({ color: LINK[kind], depthTest: false }));
    line.renderOrder = dot.renderOrder = 5;
    scene.add(line, dot);
    links.push({ line, dot, curve, born: performance.now() / 1000 });
    while (links.length > MAX_LINKS) dropLink(links[0]);
    invalidate();
  }
  function dropLink(l) {
    scene.remove(l.line, l.dot);
    l.line.geometry.dispose();
    l.line.material.dispose();
    l.dot.material.dispose();
    links = links.filter((x) => x !== l);
  }
  function stepLinks(s) {
    for (const l of [...links]) {
      const age = s - l.born;
      if (age > FLY + FADE) {
        dropLink(l);
        continue;
      }
      if (age <= FLY) l.curve.getPoint(reduced ? 1 : age / FLY, l.dot.position);
      l.dot.visible = age <= FLY + 0.3;
      l.line.material.opacity = age <= FLY ? 0.9 : 0.9 * (1 - (age - FLY) / FADE);
    }
  }
  const byName = (n) => agents3d.find((x) => x.data.name === n && !x.data.helper)?.group;
  // ponytail: cross-session messages and worktree merges need a transcript or git source; only dispatch/result are live.

  // ---------- sound: notification chimes, synthesised with Web Audio (no files); music comes from the YouTube player ----------
  // Starts on the first click (browsers block audio before a gesture), stops while the tab is hidden, one mute switch.
  let AC = null,
    master = null,
    amb = null,
    soundOn = true;
  try {
    soundOn = localStorage.getItem("office.sound") !== "off";
  } catch {}
  function audio() {
    if (!AC) {
      AC = new AudioContext();
      master = AC.createGain();
      master.gain.value = soundOn ? 1 : 0;
      master.connect(AC.destination);
    }
    return AC;
  }
  onDoc(
    "pointerdown",
    () => {
      audio().resume();
    },
    { capture: true },
  );
  onDoc("visibilitychange", () => {
    if (AC) document.hidden ? AC.suspend() : AC.resume();
  });
  function tone(freqs, { gap = 0.12, dur = 0.25, vol = 0.12, type = "sine" } = {}) {
    if (!AC || !soundOn || AC.state !== "running") return;
    freqs.forEach((f, i) => {
      const o = AC.createOscillator(),
        g = AC.createGain(),
        t0 = AC.currentTime + i * gap;
      o.type = type;
      o.frequency.value = f;
      g.gain.setValueAtTime(0, t0);
      g.gain.linearRampToValueAtTime(vol, t0 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.connect(g).connect(master);
      o.start(t0);
      o.stop(t0 + dur + 0.05);
    });
  }
  // Notification sounds: an agent asks (two rising notes), an agent finishes (three soft notes), a message lands (pop).
  const sfx = (k) =>
    active &&
    {
      ask: () => tone([880, 1175], { gap: 0.15, vol: 0.14 }),
      done: () => tone([660, 880, 1320], { gap: 0.09, vol: 0.09 }),
      pop: () => tone([520], { type: "triangle", dur: 0.09, vol: 0.08 }),
      deliver: () => tone([784, 1047], { gap: 0.07, type: "triangle", dur: 0.12, vol: 0.08 }),
    }[k]?.();

  // ---------- life: walking over, meeting up, idle moments ----------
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
    invalidate();
  }
  function faceTo(it, pt, sec = 3.5) {
    it.face = pt.clone();
    it.faceUntil = now() + sec;
    invalidate();
  }
  /** Walks `it` through world points; at the end `arrive()` returns how long to stay; then it walks home unless `stay`. */
  function walk(it, pts, arrive, { stay = false, via, ride = false } = {}) {
    if (onTrip(it)) return;
    trips.push({ it, pts: [...pts], arrive, stay, via, ride, phase: "go", until: 0 });
    invalidate();
  }
  /** A kick scooter for trips to another room or the yard: three times faster than walking. */
  function scooter(color) {
    const v = new THREE.Group(),
      body = toon(color),
      dark = toon(0x222228);
    v.add(M(G.box, body, [0, 0.06, 0.05], [0.2, 0.04, 0.78], [0, 0, 0], 0.08));
    for (const z of [-0.32, 0.4]) v.add(M(G.cyl, dark, [0, 0.07, z], [0.07, 0.05, 0.07], [0, 0, Math.PI / 2], 0.12));
    v.add(M(G.cyl, body, [0, 0.5, 0.42], [0.025, 0.9, 0.025], [-0.12, 0, 0], 0.15));
    v.add(M(G.cyl, dark, [0, 0.93, 0.47], [0.02, 0.42, 0.02], [0, 0, Math.PI / 2]));
    v.position.y = -0.08;
    return v;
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
      if (tp.ride && !it.vehicle) {
        it.vehicle = vehicle(T_CUR);
        ch.add(it.vehicle);
      }
      if (it.vehicle && !it.data.courier) ch.position.y = it.vehicle.userData.lift ?? 0.09;
      let step = reduced ? 1e9 : (tp.ride ? SPEED * 4 : SPEED) * (WK.people && !tp.ride ? 0.36 : 1) * dt;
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
      if (WK.on) walkYield(it, ch);

      // Rooms: several can be chosen at once, and the overview frames them together.
      ch.position.y = it.vehicle ? (it.vehicle.userData.lift ?? 0.09) : tp.pts.length && !reduced ? Math.abs(Math.sin(t2 * 12)) * 0.06 : 0;
      it.hud.position.set(ch.position.x, 0, ch.position.z);
      if (tp.pts.length) continue;
      if (tp.phase === "go") {
        tp.phase = "stay";
        tp.until = t2 + (tp.arrive?.() ?? 0);
        tp.back = [...(tp.via ?? []).slice().reverse(), home(it)];
      } else {
        ch.rotation.y = 0;
        ch.position.y = 0;
        if (it.vehicle) {
          ch.remove(it.vehicle);
          it.vehicle = null;
        }
        trips.splice(trips.indexOf(tp), 1);
      }
    }
    for (const it of [...agents3d, ...extras()]) {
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
      if (it.stretchUntil) {
        const on = t2 < it.stretchUntil;
        it.ch.arms.forEach((a, k) => {
          a.rotation.x = on ? -2.6 : 0;
        });
        if (!on) it.stretchUntil = 0;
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
  const lifeBusy = () => trips.length > 0 || balls.length > 0 || [...agents3d, ...extras()].some((it) => it.talkS || it.face || it.stretchUntil);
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
      if (a.data.helper) a = agents3d.find((x) => x.data.name === a.data.parent && !x.data.helper); // only main agents walk
      if (!a || onTrip(a) || onTrip(b)) return;
      walk(a, [home(b).add(new THREE.Vector3(1.15, 0, 0.35))], exchange);
      return;
    }
    courierJob(a, b, L(lineA), L(lineB));
  }
  // ---------- the courier: one character that runs messages between rooms; it is not an agent ----------
  let courier = null,
    mcourier = null,
    watchers = [];
  const extras = () => [courier, mcourier, ...watchers].filter(Boolean);
  /** A runner: orange cap in the lobby, blue cap in the Monitor room. Both are named Culi; their tags (like the watchers') are "staff", not "agent". */
  function makeCourier(T, R, x, z, o = {}) {
    const CAP = o.cap ?? 0xf5a524;
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    R.add(g);
    const it = { data: { name: tr("Culi"), helper: false, courier: true }, group: g, hud: new THREE.Group(), k: 0.9, status: "idle", jobs: [] };
    g.add(it.hud);
    it.ch = CH.makeChibi(6, "none", o.hash ?? 0.55);
    it.ch.g.scale.setScalar(1.0);
    g.add(it.ch.g); // the hoodie avatar style
    const cap = new THREE.Group();
    cap.position.y = it.ch.top - 0.18;
    it.ch.head.parent.add(cap);
    cap.add(
      M(G.hairCap, toon(CAP), [0, 0, 0], [0.4, 0.3, 0.4], [-0.1, 0, 0], 0.04),
      M(G.cyl, toon(CAP), [0, -0.02, 0.32], [0.2, 0.02, 0.16], [0.2, 0, 0], 0.1),
    );
    it.ch.body.add(
      M(G.box, toon(0x7a4a2a), [0.2, 0.32, -0.08], [0.12, 0.2, 0.26], [0, 0, 0.15], 0.08),
      M(G.box, toon(CAP), [0.27, 0.36, -0.08], [0.01, 0.06, 0.18]),
    );
    const nl = label(tr("Culi"), { kind: "staff", size: 0.26, color: "#1a1020", plate: o.plate ?? "rgba(245,165,36,.95)", edge: "rgba(0,0,0,.3)" });
    nl.position.set(0, 1.9, 0);
    it.hud.add(nl);
    it.vehicle = vehicle(T);
    it.ch.g.add(it.vehicle);
    it.ch.g.position.y = it.vehicle.userData.lift ?? 0.09;
    it.home = g.localToWorld(new THREE.Vector3());
    return it;
  }
  /** Queues a delivery: ride to `from`, take the message, ride to `to`, hand it over, bring the answer back, ride home. */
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
        { stay: true, ride: true },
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
                  { stay: true, ride: true },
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
  function idleMoment() {
    if (document.hidden || t < 0) return;
    // Yard sessions stroll in the yard only (below): the yard has no coffee bar, cat or sofa to walk to.
    const free = agents3d.filter((it) => !it.data.helper && !it.inYard && it.status === "idle" && !onTrip(it) && selected !== it && !it.data.exited);
    const yardFree = agents3d.filter((it) => it.inYard && !onTrip(it) && selected !== it);
    const ys = spots.get("yard");
    if (walkOn && ys && yardFree.length && Math.random() < 0.5) {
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
    if (!walkOn || !sp) {
      it.stretchUntil = now() + 1.6;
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
          invalidate();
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
      walk(it, pathA, go, { via: pathA.slice(0, 2), ride: true });
      walk(m, pathB, go, { via: pathB.slice(0, 2), ride: true });
    } else {
      it.stretchUntil = now() + 1.6;
      talk(it, L("Duỗi người~"), 1800);
    }
  }
  every(idleMoment, 3500);

  // ---------- render loop: on demand, 30 fps cap only while something animates ----------
  let frames = 0,
    viewSize = { width: 0, height: 0 },
    needs = true,
    last = 0,
    rafId = 0;
  const animating = () =>
    active &&
    !document.hidden &&
    document.hasFocus() &&
    (WK.live() || fly || links.length > 0 || lifeBusy() || (!reduced && (playing || !!AMB.fx || agents3d.some((a) => a.status !== "idle"))));
  // Old materials are disposed only after the new world has drawn once. Disposing first releases their shader programs,
  // so three.js compiled every shader again on each rebuild (seconds of blocked main thread with many agents).
  function disposeStale() {
    for (const x of stale.splice(0)) {
      x.map?.dispose();
      x.dispose();
    }
  }
  cleanups.push(disposeStale);
  function invalidate() {
    needs = true;
    if (active && !rafId) rafId = requestAnimationFrame(loop);
  }
  function loop(now) {
    const wkT0 = performance.now();
    rafId = 0;
    const anim = animating();
    if (anim && now - last < (WK.live() && WK.q.level < 2 ? 0 : 33)) {
      // walking draws every frame; everything else stays at 30
      rafId = requestAnimationFrame(loop);
      return;
    }
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (playing) {
      t = Math.min(0, t + dt * 60);
      slider.value = t;
      tLabel();
      if (t >= 0) stopPlay();
      applyStatus();
    }
    // Labels hang off desks and walkers, not the bobbing bodies: redraw them only when the camera or a walker moves.
    // Read before stepping, so the step that ends a walk or a camera flight still places the labels.
    const life = lifeBusy(),
      moved = fly || life;
    if (fly) stepFly(dt);
    if (anim && !reduced) tick(now / 1000);
    if (links.length) stepLinks(now / 1000);
    if (life) stepLife(dt);
    if (WK.people) stepPeople(dt, now);
    if (WK.on) stepWalk(dt, now);
    if (AMB.fx && !reduced) stepWeather(dt);
    if (needs || anim) {
      renderer.render(scene, WK.on ? WK.cam : camera);
      if (stale.length) disposeStale();
      if (moved || needs) labelR.render(scene, WK.on ? WK.cam : camera); // needs: a step above may have changed a label
      labelsEl.dataset.zoom = WK.on ? "near" : camera.zoom < 0.9 ? "far" : camera.zoom < 1.6 ? "mid" : "near";
      frames++;
      needs = false;
      placePins();
    }
    // invalidate() may have queued a frame during this one; a second request would start a second loop that never ends,
    // and the loops pile up over a long session (each one re-runs every frame).
    if (WK.on) walkQuality(now, performance.now() - wkT0);
    if (animating() && !rafId) rafId = requestAnimationFrame(loop);
  }
  function tick(s) {
    for (const f of flames) f.scale.y = 0.07 * (0.85 + Math.sin(s * 11 + f.userData.k) * 0.15);
    lights.forEach((l, i) => (l.intensity = ((l.userData.base ?? 12) + Math.sin(s * 7 + i * 2) * 0.8) * AMB.lamp));
    for (const it of agents3d) {
      const st = it.status,
        ch = it.ch;
      ch.g.position.y = st === "busy" ? Math.abs(Math.sin(s * 9)) * 0.03 : 0;
      if (st === "busy") ch.arms.forEach((a, k) => (a.rotation.x = -1.0 + Math.sin(s * 22 + k * Math.PI) * 0.18));
      if (st === "shell") ch.head.rotation.y = 0.6 + Math.sin(s * 1.5) * 0.25;
      if (st === "waiting") {
        it.bang.position.y = 2.35 + Math.sin(s * 4) * 0.08;
        ch.body.rotation.z = Math.sin(s * 3) * 0.05;
      }
      if (st === "stuck") {
        it.aura.material.opacity = 0.12 + Math.abs(Math.sin(s * 3)) * 0.18;
        ch.g.rotation.z = Math.sin(s * 2) * 0.06;
      }
      if (st === "idle") it.zz.position.y = it.zzY + ((s * 0.3) % 0.3);
      it.ring2.rotation.z = s * 0.6;
      if (it.rune) it.rune.rotation.z = -s * 1.2;
    }
  }
  // ponytail: frame counter only with ?debug, to measure cost; no on-screen setting for it.
  if (false)
    every(() => {
      console.log(`render: ${frames} fps · ${tr(animating() ? "đang animate (≤30)" : "đứng yên")}`);
      frames = 0;
    }, 1000);
  onDoc("visibilitychange", invalidate);
  controls.addEventListener("change", invalidate);

  // ---------- camera: fit, fly to a room ----------
  function resize() {
    const r = canvas.parentElement.getBoundingClientRect();
    if (!r.width || !r.height) return;
    viewSize = r;
    const asp = r.width / r.height;
    camera.left = -VIEW * asp;
    camera.right = VIEW * asp;
    camera.top = VIEW;
    camera.bottom = -VIEW;
    camera.updateProjectionMatrix();
    renderer.setSize(r.width, r.height, false);
    if (WK.cam) {
      WK.cam.aspect = asp;
      WK.cam.updateProjectionMatrix();
    }
    labelR.setSize(r.width, r.height);
    invalidate();
    if (!sized && world) {
      sized = true;
      const r0 = roomCenters[0];
      flyTo(r0.pos, r0.zoom);
      setRoomPressed(0);
    }
  }
  const ro = new ResizeObserver(resize);
  ro.observe(canvas.parentElement);
  cleanups.push(() => ro.disconnect());
  function flyTo(target, zoom) {
    fly = { from: controls.target.clone(), to: target.clone(), z0: camera.zoom, z1: zoom, k: 0 };
    invalidate();
  }
  function stepFly(dt) {
    fly.k = Math.min(1, fly.k + dt * (reduced ? 10 : 2.2));
    const e = 1 - Math.pow(1 - fly.k, 3);
    controls.target.lerpVectors(fly.from, fly.to, e);
    camera.zoom = fly.z0 + (fly.z1 - fly.z0) * e;
    camera.updateProjectionMatrix();
    camera.position.copy(controls.target).addScaledVector(DIR, 60);
    camera.lookAt(controls.target);
    controls.update();
    needs = true;
    if (fly.k >= 1) fly = null;
  }
  // Zoom that fits the whole world in the view, from its bounding box corners in camera space.
  function fit() {
    const box = new THREE.Box3().setFromObject(world),
      c = box.getCenter(new THREE.Vector3());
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
    roomCenters.forEach((r, i) => {
      const b = document.createElement("button");
      b.className = "chip";
      b.textContent = tr(r.name);
      b.onclick = () => {
        roomToggle(i);
        // roomToggle marks the chips itself
      };
      box.append(b);
    });
  }
  function setRoomPressed(i) {
    roomPressed(i);
  }
  $("fit").onclick = fit;
  camera.position.copy(DIR).multiplyScalar(60);
  controls.target.set(0, 0.5, 0.8);
  camera.zoom = 0.72;
  camera.updateProjectionMatrix();

  // ---------- maps (sandbox patch, spec 5.2) ----------
  /**
   * A map is a name and a `layout`. The layout gets the sizes of what has to be placed (one plan per project room,
   * the lobby, the Monitor room, the yard) and the theme; it adds its own shell to `world` and returns where things go:
   *   lobbyX, stationX   left edge of the lobby and of the Monitor room (both sit with their front on z = 0)
   *   room(plan)         centre { x, z } of a project room
   *   yardZ, yardW       centre line and width of the yard; optional yardX, yardD, yardName
   *   yard(T, R, W, D)   optional: the map draws the yard itself (and seats the background sessions in it)
   *   rooms(), lobby()   optional: the map draws the project rooms and the lobby itself. It then seats the agents
   *                      (addAgent), names the rooms (roomCenters, WK.zones), sets the PM room (WK.pmRoom, WK.pmSpawn)
   *                      and the lobby courier
   *   stationY, stationZ optional: height and centre line of the Monitor room (a mezzanine)
   *   done()             optional: runs once everything is built
   *   deck, stairs       optional: a second floor { x0, z0, x1, z1, y } and the ramp up to it { x0, z0, x1, z1, y0, y1 }
   *                      (y0 at x0, y1 at x1). Meshes one walks on carry userData.walk, so they are not obstacles.
   *   lobbyD, stationD   optional: depth of the lobby and of the Monitor room, to line them up with a wall
   *   open               true when the shell has the walls and the floor: rooms, lobby and Monitor room draw none
   *   ceiling            height the walking camera stays under, or nothing outdoors
   * The floor plan, the fly bounds and the checkpoints are read from what was built, and the zones from the rooms; a
   * layout may add zones of its own to WK.zones. The aisle agents walk along is the strip 0 < z < GAP on every map.
   */
  const MAPS = {
    // Today's Office: lobby, project rooms and Monitor room in one row, a corridor in front, the yard beyond it.
    strip: {
      name: "Dãy phòng",
      layout({ plans, LW, GAP, YD, rowW }) {
        const at = new Map();
        let cx = -rowW / 2 + LW + GAP;
        for (const p of plans) {
          at.set(p, { x: cx + p.W / 2, z: -p.D / 2 });
          cx += p.W + GAP;
        }
        WK.zones.push({ name: "Hành lang", x0: -rowW / 2, z0: 0, x1: rowW / 2, z1: GAP });
        return { lobbyX: -rowW / 2, stationX: cx, room: (p) => at.get(p), yardZ: GAP + YD / 2, yardW: rowW };
      },
    },
    // Draft C (docs/ui-sandbox/2026-11-17-office-layouts.html, "Loft gạch mở"), with live data: one brick hall at the end
    // of the afternoon. A project is a cluster of desks on its own rug, a worktree is a row in the cluster (a row facing
    // the room, and the second worktree as a column along the left edge), an agent is a desk under a pendant lamp. The
    // Monitor room is a mezzanine in the back left corner, background sessions sit in the sofa corner in front of it, the
    // lobby is by the door on the left wall, the bar kitchen is at the back right, and the glass room at the front right
    // is the PM room. The draft was drawn for smaller characters, so its measures are scaled up here.
    loft: {
      name: "Loft gạch",
      layout({ T, plans, st, GAP }) {
        const P = WK.people, // people are smaller than chibis and sit closer: the same plan, at a person's scale
          STEP = P ? 2.0 : 3.7, // desk to desk
          SUB = 1.3, // people only: a subagent's desk, beside its parent's
          COL = P ? 3.2 : 4.6, // the room a column takes left of the row
          ROWD = P ? 3.4 : 5.0, // the depth a row takes with its chairs
          LEAD = P ? 1.0 : 1.4,
          GAPH = P ? 2.6 : 3.6, // between two clusters
          H = 9.2,
          TOP = 3.8, // mezzanine deck
          HUE = [0x7c7cf5, 0x2bb7a3, 0xf59e42, 0xe5669a, 0x4f8cff, 0xb8c24a];
        /** Where each agent of a worktree sits along its row, and the row's length as the last entry. */
        const slots = (wt) => {
          let x = 0;
          const at = wt.agents.map((a) => {
            const here = x;
            x += STEP + (P ? (a.subs?.length ?? 0) * SUB : 0);
            return here;
          });
          return [...at, Math.max(STEP, x)];
        };
        // size of each cluster, from its worktrees: pairs of (row, column)
        const hoods = plans.map((p, i) => {
          const rows = [],
            wts = p.proj.worktrees;
          let z = 0,
            w = 0;
          for (let j = 0; j < wts.length; j += 2) {
            const h = wts[j],
              nx = wts[j + 1],
              hs = slots(h),
              vs = nx ? slots(nx) : null,
              v = nx && nx.agents.length <= 3 ? nx : null,
              off = v ? COL : 0; // the column stands left of the row, and in front of it
            rows.push({ wt: h, x: off + STEP / 2, z: z + LEAD, col: false, at: hs });
            w = Math.max(w, off + hs.at(-1));
            let depth = ROWD;
            if (v) {
              rows.push({ wt: v, x: P ? 0.8 : 1.0, z: z + ROWD, col: true, at: vs });
              depth = Math.max(depth, ROWD + vs.at(-1) - (P ? 0.6 : 1.4));
            } else if (nx) {
              rows.push({ wt: nx, x: STEP / 2, z: z + ROWD + LEAD, col: false, at: vs });
              w = Math.max(w, vs.at(-1));
              depth = 2 * ROWD;
            }
            z += depth;
          }
          return { p, hue: HUE[i % HUE.length], rows, w, d: z };
        });
        const back = hoods.filter((_, i) => i % 2 === 0),
          front = hoods.filter((_, i) => i % 2 === 1),
          rowW = (l) => l.reduce((a, h) => a + h.w + GAPH, 0),
          LBW = Math.max(st.SW + 1.4, 14), // left band: mezzanine, sofa corner, lobby
          RBW = P ? 11 : 13, // right band: kitchen, PM room
          CW = Math.max(rowW(back), rowW(front), P ? 10 : 16) + 2,
          W = LBW + CW + RBW,
          dBack = Math.max(st.SD + 0.6, 8.5, ...back.map((h) => h.d + 3)),
          dFront = Math.max(17.5, ...front.map((h) => h.d + 3)), // sofa corner, then the lobby by the door
          x0 = -W / 2,
          x1 = W / 2,
          zB = -dBack,
          zF = GAP + dFront,
          D = zF - zB,
          zc = (zB + zF) / 2;
        let cx = x0 + LBW + (CW - rowW(back)) / 2 + GAPH / 2;
        for (const h of back) {
          h.x = cx;
          h.z = zB + Math.max(2.2, (dBack - h.d) / 2);
          cx += h.w + GAPH;
        }
        cx = x0 + LBW + (CW - rowW(front)) / 2 + GAPH / 2;
        for (const h of front) {
          h.x = cx;
          h.z = GAP + 2.0;
          cx += h.w + GAPH;
        }
        // ── helpers, in the draft's own terms ──
        const add = (...m) => world.add(...m);
        const mt = (c) => (typeof c === "number" ? toon(c) : c);
        /** A box with its bottom at y. */
        const B = (w, h, d, x, y, z, c, ink = 0) => M(G.box, mt(c), [x, y + h / 2, z], [w, h, d], [0, 0, 0], ink);
        const steel = toon(0x24201f),
          wood = toon(0x8f6238);
        /** A rug with round corners. */
        const rug = (w, d, x, z, c, y) => {
          const r = Math.min(1, w / 2, d / 2),
            sh = new THREE.Shape();
          sh.moveTo(-w / 2 + r, -d / 2);
          sh.lineTo(w / 2 - r, -d / 2);
          sh.quadraticCurveTo(w / 2, -d / 2, w / 2, -d / 2 + r);
          sh.lineTo(w / 2, d / 2 - r);
          sh.quadraticCurveTo(w / 2, d / 2, w / 2 - r, d / 2);
          sh.lineTo(-w / 2 + r, d / 2);
          sh.quadraticCurveTo(-w / 2, d / 2, -w / 2, d / 2 - r);
          sh.lineTo(-w / 2, -d / 2 + r);
          sh.quadraticCurveTo(-w / 2, -d / 2, -w / 2 + r, -d / 2);
          const m = new THREE.Mesh(new THREE.ShapeGeometry(sh, 6), toon(c));
          m.rotation.x = -Math.PI / 2;
          m.position.set(x, y, z);
          return m;
        };
        const pendant = (x, z, y = TOP + 0.2, c = 0x24201f) => {
          const real = WK.people && envModel("hanging_industrial_lamp", { h: 0.5 });
          if (!real) return pendantDraft(x, z, y, c);
          real.position.set(x, y - 0.35, z);
          add(real, B(0.02, H - y - 0.15, 0.02, x, y + 0.15, z, steel));
        };
        const pendantDraft = (x, z, y, c) =>
          add(B(0.025, H - y, 0.025, x, y, z, steel), M(G.cone, toon(c), [x, y - 0.1, z], [0.48, 0.36, 0.48]), M(G.sph, glow(0xffe2b0), [x, y - 0.32, z], 0.1));
        const sign = (text, x, y, z, color) => {
          const l = label(text, {
            kind: "sign",
            size: 0.3,
            color: color ?? T.ui["--text"],
            plate: T.ui["--card"] + "ee",
            edge: (color ?? T.ui["--gold"]) + "88",
          });
          l.position.set(x, y, z);
          add(l);
        };
        const palm = (x, z, k = 1.8) => {
          const pl = plant(T);
          pl.scale.setScalar(WK.people ? 0.75 + k * 0.2 : k); // the demo's plant is already a person's size
          pl.position.set(x, 0, z);
          add(pl);
        };
        const sofa = (x, z, ry, len, c = 0x556b5d) => {
          const g = new THREE.Group();
          g.position.set(x, 0, z);
          g.rotation.y = ry;
          const real = WK.people && envModel("sofa_03", { w: len });
          if (real) {
            g.add(real);
            add(g);
            return;
          }
          g.add(B(len, 0.34, 0.9, 0, 0.12, 0, c, 0.03), B(len, 0.55, 0.2, 0, 0.4, -0.38, c, 0.03));
          for (const sd of [-1, 1]) g.add(B(0.22, 0.5, 0.9, sd * (len / 2 - 0.11), 0.2, 0, c, 0.03));
          add(g);
        };
        // ── the mood and the shell ──
        scene.background = new THREE.Color(0x1c1411);
        scene.fog = new THREE.Fog(0x1c1411, 70, 130);
        hemi.color.setHex(0xffe6cc);
        hemi.groundColor.setHex(0x6a5040);
        const brick = (len) =>
          WK.people
            ? realMat("brick", len, H)
            : toon(0xffffff, {
                map: tex(
                  256,
                  256,
                  (g, w, h) => {
                    let sd = 7;
                    const r = () => (sd = (sd * 1664525 + 1013904223) >>> 0) / 4294967296;
                    g.fillStyle = "#927f6c";
                    g.fillRect(0, 0, w, h);
                    for (let row = 0; row < 8; row++)
                      for (let c = -1; c < 4; c++) {
                        const k = r();
                        g.fillStyle = `hsl(${12 + r() * 10},${k > 0.93 ? 16 : 40 + r() * 16}%,${k < 0.12 ? 26 : 34 + r() * 11}%)`;
                        g.fillRect(c * 64 + (row % 2 ? 32 : 0) + 2, row * 32 + 2, 60, 28);
                      }
                  },
                  [len / 2.4, H / 2.4],
                ),
              });
        add(
          B(W + 1.2, 0.9, D + 1.2, 0, -1.02, zc, 0x2a211c),
          M(
            G.box,
            WK.people ? realMat("floor", W, D) : toon(0xffffff, { map: floorTex(["#a9743f", "#9c6936", "planks"], [W / 3, D / 3]) }),
            [0, -0.05, zc],
            [W, 0.1, D],
          ),
        );
        add(
          B(W + 1.2, H, 0.6, 0, 0, zB - 0.3, brick(W)),
          B(0.6, H, D + 0.6, x0 - 0.3, 0, zc, brick(D)),
          B(W + 1.2, 0.3, 0.8, 0, H, zB - 0.3, steel),
          B(0.8, 0.3, D + 0.6, x0 - 0.3, H, zc, steel),
        );
        // the two walls and the ceiling the draft leaves out are planes that face inwards: the overview and free fly see
        // through them from outside, walk view is inside a closed hall
        add(
          M(G.plane, brick(D), [x1, H / 2, zc], [D, H, 1], [0, -Math.PI / 2, 0]),
          M(G.plane, brick(W), [0, H / 2, zF], [W, H, 1], [0, Math.PI, 0]),
          M(G.plane, toon(0x241a15), [0, H, zc], [W, D, 1], [Math.PI / 2, 0, 0]),
        );
        // tall steel windows with late sun, and the light they throw on the floor
        // kept and tagged: the time of day and the weather tint the sky behind the glass
        const winM = keep(
          "loftWin" + !!WK.people,
          () =>
            new THREE.MeshBasicMaterial({
              userData: { amb: "window" },
              map: tex(64, 128, (g) => {
                const gr = g.createLinearGradient(0, 0, 0, 128);
                gr.addColorStop(0, "#ffd9a0");
                gr.addColorStop(0.55, "#ffb777");
                gr.addColorStop(1, "#ff9a6b");
                g.fillStyle = gr;
                g.fillRect(0, 0, 64, 128);
                if (!WK.people) return;
                // people mode: the city in front of the low sun
                let sd = 5;
                const r = () => (sd = (sd * 1664525 + 1013904223) >>> 0) / 4294967296;
                for (let x = 0; x < 64;) {
                  const bw = 4 + r() * 8,
                    bh = 14 + r() * 40;
                  g.fillStyle = `hsl(${18 + r() * 14},${16 + r() * 10}%,${14 + r() * 10}%)`;
                  g.fillRect(x, 128 - bh, bw, bh);
                  g.fillStyle = "rgba(255,214,150,0.8)";
                  for (let y = 128 - bh + 3; y < 126; y += 4) if (r() < 0.35) g.fillRect(x + 1 + Math.floor(r() * (bw - 2)), y, 1, 2);
                  x += bw;
                }
              }),
            }),
        );
        const patchM = keep("loftPatch", () =>
          glow(0xffb060, { transparent: true, opacity: 0.2, blending: THREE.AdditiveBlending, depthWrite: false, userData: { amb: "sunpatch" } }),
        );
        const halfDisc = new THREE.CircleGeometry(1, 32, 0, Math.PI),
          archM = WK.people ? keep("loftArch", () => glow(0xffd9a0, { userData: { amb: "window" } })) : winM; // above the skyline there is only sky
        const win = (x, z, side, w = 4.6, y0 = 3.6, h = 3.4) => {
          const g = new THREE.Group();
          g.position.set(x, 0, z);
          g.rotation.y = side ? Math.PI / 2 : 0;
          // the arch is a half disc that starts where the pane ends: a whole disc lay in the pane's own plane and flickered
          g.add(B(w, h, 0.06, 0, y0, 0, winM), M(halfDisc, archM, [0, y0 + h, 0.03], [w / 2, w / 2, 1]));
          for (let k = 0; k <= 4; k++) g.add(B(0.08, h + (k === 2 ? w / 2 : k % 4 ? w * 0.43 : 0), 0.1, -w / 2 + (k * w) / 4, y0, 0.05, steel));
          for (let k = 0; k <= 3; k++) g.add(B(w, 0.08, 0.1, 0, y0 + (k * h) / 3, 0.05, steel));
          g.add(B(w + 0.5, 0.16, 0.4, 0, y0 - 0.16, 0.1, 0x3a2f28));
          add(g);
          if (side) return;
          const a = y0 / 34,
            b = (y0 + h + w / 2) / 34,
            q = new THREE.BufferGeometry();
          q.setAttribute(
            "position",
            new THREE.Float32BufferAttribute(
              [
                x - w / 2 + 12 * a,
                0.02,
                z + 20 * a,
                x + w / 2 + 12 * a,
                0.02,
                z + 20 * a,
                x + w / 2 + 12 * b,
                0.02,
                z + 20 * b,
                x - w / 2 + 12 * b,
                0.02,
                z + 20 * b,
              ],
              3,
            ),
          );
          q.setIndex([0, 2, 1, 0, 3, 2]);
          add(new THREE.Mesh(q, patchM));
        };
        const mzX = x0 + 0.4 + st.SW / 2, // mezzanine centre
          mzZ = zB + st.SD / 2;
        for (let x = x0 + st.SW + 5; x < x1 - 3; x += 7.5) win(x, zB + 0.02, 0);
        win(x0 + 0.02, zB + st.SD + 3.5, 1, 4.4);
        for (const k of [0.3, 0.68]) {
          const z = zB + D * k;
          add(B(W, 0.3, 0.22, 0, H - 0.5, z, steel), B(W, 0.1, 0.16, 0, H - 1.0, z, steel));
          for (let x = x0 + 1.5; x < x1; x += 3.1) add(B(0.08, 0.5, 0.08, x, H - 1.0, z, steel));
        }
        {
          const neon = new THREE.Mesh(
            G.plane,
            new THREE.MeshBasicMaterial({
              transparent: true,
              map: tex(512, 128, (g) => {
                g.font = "700 84px system-ui, sans-serif";
                g.textAlign = "center";
                g.textBaseline = "middle";
                g.shadowColor = "#ff7ab8";
                g.shadowBlur = 18;
                g.fillStyle = "#ff7ab8";
                g.fillText("ship it ✦", 256, 66);
              }),
            }),
          );
          neon.scale.set(3.4, 0.85, 1);
          neon.position.set(x1 - RBW - 3.5, 5.6, zB + 0.03);
          add(neon);
        }
        // ── mezzanine: the Monitor room on top (the shared Monitor room, lifted), a library below ──
        add(B(st.SW, 0.3, st.SD, mzX, TOP - 0.42, mzZ, 0x3a2f28));
        for (const x of [mzX + st.SW / 2 - 0.2, mzX]) add(B(0.22, TOP - 0.4, 0.22, x, 0, zB + st.SD - 0.15, steel));
        for (let k = 0; k <= Math.round(st.SW / 1.2); k++)
          add(B(0.06, 1.0, 0.06, mzX - st.SW / 2 + 0.1 + (k * (st.SW - 0.2)) / Math.round(st.SW / 1.2), TOP, zB + st.SD - 0.05, steel));
        add(
          B(st.SW, 0.07, 0.09, mzX, TOP + 1.0, zB + st.SD - 0.05, steel),
          B(st.SW - 0.2, 0.8, 0.03, mzX, TOP + 0.1, zB + st.SD - 0.05, glow(0xffe8cf, { transparent: true, opacity: 0.14, depthWrite: false })),
        );
        for (let k = 0; k <= 5; k++) add(B(0.06, 1.0, 0.06, mzX + st.SW / 2 - 0.05, TOP, zB + st.SD - 0.05 - k * ((st.SD - 2.2) / 5), steel));
        add(B(0.09, 0.07, st.SD - 2.2, mzX + st.SW / 2 - 0.05, TOP + 1.0, zB + st.SD / 2 + 1.1, steel));
        for (let k = 0; k < 10; k++) {
          const step = B(0.7, 0.1, 1.6, mzX + st.SW / 2 + 0.35 + k * 0.7, TOP - 0.38 - k * 0.38, zB + 1.0, wood); // stairs along the back wall
          step.userData.walk = true; // walked on, not walked into
          add(step);
        }
        add(
          B(7.0, 0.06, 0.06, mzX + st.SW / 2 + 3.5, TOP / 2 + 0.95, zB + 1.84, steel).rotateZ(-Math.atan2(TOP, 7.0)),
          B(0.06, 1.0, 0.06, mzX + st.SW / 2 + 6.9, 0, zB + 1.84, steel),
        ); // handrail
        for (let k = 0; k < 3; k++) {
          const bs = bookshelf(T);
          bs.position.set(mzX - st.SW / 2 + 2.2 + k * 3.4, 0, zB + 0.45);
          add(bs);
        }
        {
          const bb = kitProp(T, "seat");
          bb.position.set(mzX + 2.5, 0, zB + 3.6);
          add(bb);
        }
        // ── kitchen along the back wall on the right, with its bar ──
        const kX = x1 - RBW / 2 - 0.3,
          kL = RBW - 2;
        add(
          B(kL, 1.05, 1, kX, 0, zB + 0.6, 0x2f4a43, 0.02),
          B(kL + 0.2, 0.09, 1.1, kX, 1.05, zB + 0.6, 0xc79a66),
          B(1.4, 2.7, 1.2, x1 - 1.1, 0, zB + 0.7, 0xdfe3e6, 0.02),
          B(0.06, 1.1, 0.05, x1 - 1.65, 1.1, zB + 1.32, 0x9aa3ad),
        );
        add(
          B(0.8, 0.75, 0.6, kX - kL / 2 + 0.9, 1.14, zB + 0.6, 0x23232b),
          B(0.3, 0.08, 0.02, kX - kL / 2 + 0.9, 1.6, zB + 0.92, glow(0x3ecf8e)),
          B(kL - 2, 0.08, 0.5, kX - 0.6, 3.0, zB + 0.3, wood),
        );
        for (let k = 0; k < 8; k++)
          add(M(G.cyl, toon([0xf5f3ee, 0xd9534f, 0x4f8cff, 0xf2c14e, 0x3ecf8e][k % 5]), [kX - kL / 2 + 0.8 + k * 1.05, 3.18, zB + 0.3], [0.1, 0.2, 0.1]));
        const iZ = zB + 4.0;
        add(B(kL - 3.6, 1.05, 1.2, kX - 0.4, 0, iZ, 0xf1ece4, 0.02), B(kL - 3.3, 0.1, 1.4, kX - 0.4, 1.05, iZ, wood));
        for (let k = 0; k < 4; k++) {
          const stool = WK.people && envModel("metal_stool_01", { h: 0.74 });
          if (stool) {
            stool.position.set(kX - 2.8 + k * 1.6, 0, iZ + 1.25);
            add(stool);
          } else
            add(
              M(G.cyl, toon(0xc79a66), [kX - 2.8 + k * 1.6, 0.76, iZ + 1.25], [0.27, 0.08, 0.27], [0, 0, 0], 0.04),
              M(G.cyl, steel, [kX - 2.8 + k * 1.6, 0.37, iZ + 1.25], [0.04, 0.74, 0.04]),
            );
        }
        add(
          M(G.sph, toon(0xf5a524), [kX + 0.5, 1.3, iZ], 0.16),
          M(G.sph, toon(0xd9534f), [kX + 0.8, 1.3, iZ + 0.2], 0.16),
          M(G.cyl, toon(0xf5f3ee), [kX + 0.6, 1.18, iZ + 0.1], [0.3, 0.06, 0.3]),
        );
        for (const dx of [-2.4, -0.4, 1.6]) pendant(kX + dx, iZ, 3.4, 0x2f4a43);
        sign("Bếp · quầy bar", kX - 0.4, 3.9, iZ);
        WK.zones.push({ name: "Bếp", x0: x1 - RBW, z0: zB, x1, z1: Math.min(-0.3, iZ + 3) });
        // ── the glass room at the front right: the PM room ──
        {
          const gx0 = x1 - RBW + 1.6,
            gx1 = x1 - 0.5,
            gz0 = zF - 8.6,
            gz1 = zF - 0.6,
            GH = 3.5,
            mx = (gx0 + gx1) / 2,
            mz = (gz0 + gz1) / 2,
            gl = glow(0xd6ecff, { transparent: true, opacity: 0.2, depthWrite: false, side: THREE.DoubleSide }),
            door = [gx0 + 2.2, gx0 + 3.6]; // the gap in the pane that faces the hall
          add(
            B(gx1 - gx0, 0.03, gz1 - gz0, mx, 0.0, mz, 0x3f4d5a),
            B(0.06, GH, gz1 - gz0, gx0, 0, mz, gl),
            B(door[0] - gx0, GH, 0.06, (gx0 + door[0]) / 2, 0, gz0, gl),
            B(gx1 - door[1], GH, 0.06, (door[1] + gx1) / 2, 0, gz0, gl),
          );
          for (const [x, z] of [
            [gx0, gz0],
            [gx1, gz0],
            [gx0, gz1],
            [gx1, gz1],
            [gx0, mz],
            [door[0], gz0],
            [door[1], gz0],
          ])
            add(B(0.14, GH, 0.14, x, 0, z, steel));
          add(
            B(gx1 - gx0, 0.14, 0.14, mx, GH, gz0, steel),
            B(0.14, 0.14, gz1 - gz0, gx0, GH, mz, steel),
            B(0.14, 0.14, gz1 - gz0, gx1, GH, mz, steel),
            B(gx1 - gx0, 0.14, 0.14, mx, GH, gz1, steel),
          );
          add(B(4.2, 0.1, 1.7, mx + 0.6, 0.72, mz + 0.9, 0xd9a05b, 0.03), B(3.4, 0.72, 0.12, mx + 0.6, 0, mz + 0.9, wood));
          for (const dx of [-1.4, 0, 1.4])
            for (const sd of [-1, 1])
              add(
                B(0.5, 0.08, 0.5, mx + 0.6 + dx, 0.42, mz + 0.9 + sd * 1.35, 0x8f6238, 0.06),
                B(0.07, 0.42, 0.07, mx + 0.6 + dx, 0, mz + 0.9 + sd * 1.35, steel),
              );
          add(B(3.2, 1.5, 0.05, mx + 0.6, 1.0, gz1 - 0.1, 0xf4f1ea, 0.02));
          pendant(mx + 0.6, mz + 0.9, 2.9, 0xf2c14e);
          sign("Phòng PM", mx, GH + 0.7, gz0);
          const g = new THREE.Group();
          g.position.set(mx, 0, mz);
          add(g);
          WK.pmRoom = g;
          WK.pmSpawn = new THREE.Vector3((door[0] + door[1]) / 2 - mx, 0, gz0 + 1.3 - mz); // just inside the door
          WK.zones.push({ name: "Phòng PM", x0: gx0, z0: gz0, x1: gx1, z1: gz1 });
        }
        return {
          lobbyX: x0,
          stationX: mzX - st.SW / 2,
          stationY: TOP,
          stationZ: mzZ,
          room: () => null,
          yardX: x0 + LBW / 2 - 0.4,
          yardZ: GAP + 3.9,
          yardW: 12,
          yardD: 7.4,
          yardName: "Góc sofa",
          open: true,
          ceiling: H,
          pmFace: Math.PI,
          // the mezzanine can be walked: its deck, and the stairs along the back wall as a ramp down to the floor
          deck: { x0: mzX - st.SW / 2, z0: zB, x1: mzX + st.SW / 2, z1: zB + st.SD, y: TOP },
          stairs: { x0: mzX + st.SW / 2, z0: zB + 0.2, x1: mzX + st.SW / 2 + 7.0, z1: zB + 1.8, y0: TOP, y1: 0 },
          rackZ: (SD) => [-SD / 2 + 3.4, -SD / 2 + 4.4],
          // the clusters: a rug in two tones, rows of desks under pendant lamps, a hanging name
          rooms() {
            let look = 0;
            const cat = kitProp(T, "pet");
            cat.position.set(x0 + LBW + 1.2, 0, GAP / 2 + 3.2);
            add(cat);
            for (const h of hoods) {
              const rw = h.w + (P ? 1.4 : 2.2),
                rd = h.d + (P ? 0.8 : 1.6),
                rx = h.x + h.w / 2 - (P ? 0 : 0.3),
                rz = h.z + h.d / 2,
                hx = "#" + new THREE.Color(h.hue).lerp(new THREE.Color(0xffffff), 0.35).getHexString();
              // people mode: woven rugs in muted tones, as in the walk demo; chibis: the draft's bright felt
              const [outer, inner] = WK.people
                ? [
                    [0x2c2623, 0.8],
                    [0x3a322d, 0.86],
                  ]
                : [
                    [0x3a2a22, 0.35],
                    [0xf1e6d6, 0.55],
                  ];
              add(
                rug(rw, rd, rx, rz, new THREE.Color(h.hue).lerp(new THREE.Color(outer[0]), outer[1]).getHex(), 0.004),
                rug(rw - 0.7, rd - 0.7, rx, rz, new THREE.Color(h.hue).lerp(new THREE.Color(inner[0]), inner[1]).getHex(), 0.008),
              );
              roomCenters.push({ name: h.p.proj.name, pos: new THREE.Vector3(rx, 0.6, rz), zoom: Math.min(1.5, 30 / Math.max(rw, rd)) });
              WK.zones.push({ name: h.p.proj.name, x0: rx - rw / 2, z0: rz - rd / 2, x1: rx + rw / 2, z1: rz + rd / 2 });
              const rl = label(h.p.proj.name, {
                kind: "room",
                color: hx,
                size: 0.7,
                plate: T.ui["--card"] + "dd",
                edge: hx + "88",
                font: `800 44px "${FONT}", sans-serif`,
              });
              rl.position.set(rx, P ? 3.4 : 4.9, rz - rd / 2 + 0.5);
              add(rl);
              for (const r of h.rows) {
                const C2 = new THREE.Group(),
                  n = r.wt.agents.length;
                C2.position.set(h.x + r.x, 0, h.z + r.z);
                C2.rotation.y = r.col ? Math.PI / 2 : 0; // a column faces the room
                add(C2);
                C2.userData.wt = r.wt.name;
                anchors.set(r.wt.name, C2);
                r.wt.agents.forEach((a) => ((a.branch = r.wt.branch), (a.room = h.p.proj.name)));
                r.wt.agents.forEach((a, k) => {
                  const at = r.at[k],
                    dir = r.col ? -1 : 1; // a column runs towards the front: that is -x in its own turned frame
                  addAgent(T, a, C2, dir * at, 0, false, look + k * 5);
                  // people: the subagents sit in the same line, right beside their parent, not in a huddle before its desk
                  if (P)
                    agents3d.filter((x) => x.data.helper && x.data.parentId === a.id).forEach((hp, j) => hp.group.position.set(dir * (1.65 + j * SUB), 0, 0));
                  const dk = P ? 0.52 : 0.8, // the desk is this far in front of the sitter
                    wx = h.x + r.x + (r.col ? dk : at),
                    wz = h.z + r.z + (r.col ? at : dk);
                  pendant(wx, wz, P ? 2.9 : TOP + 0.2);
                });
                look += 4;
                const span = r.at.at(-1) - STEP;
                sign(`${r.wt.name}  ·  ${r.wt.branch}`, h.x + r.x + (r.col ? -0.2 : span / 2), P ? 2.5 : 3.5, h.z + r.z + (r.col ? span / 2 : -0.5));
                r.wt.ports.forEach(([port, cmd], pi) => {
                  const l = label(`:${port} ${cmd}`, { kind: "port", color: "#7cf0b9", size: 0.3 });
                  l.position.set(h.x + r.x + (r.col ? -0.9 : -1.3), 1.6 - pi * 0.5, h.z + r.z + (r.col ? -1.2 : -0.6));
                  add(l);
                });
              }
              palm(rx + rw / 2 + 0.7, rz + rd / 2 - 0.6, 1.7);
              // idle agents walk to the bar for coffee, to the cat, and to the sofas
              spots.set(h.p.proj.name, {
                coffee: new THREE.Vector3(kX - 0.4, 0, iZ + 2.1),
                cat: cat.position.clone().add(new THREE.Vector3(0, 0, 0.6)),
                catObj: cat,
                sofa: [new THREE.Vector3(x0 + LBW / 2 - 1.2, 0, GAP + 2.9), new THREE.Vector3(x0 + LBW / 2 + 0.6, 0, GAP + 2.9)],
              });
            }
            const bs = bookshelf(T);
            bs.position.set(x0 + LBW + 0.6, 0, GAP + 6.5);
            bs.rotation.y = Math.PI / 2;
            add(bs);
            palm(x0 + LBW + 0.9, -1.2, 2);
            palm(x1 - RBW - 0.6, GAP + 1.2, 1.9);
            palm(x1 - 1.2, -1.4, 2);
            WK.zones.push({ name: "Lối đi", x0, z0: 0, x1, z1: GAP });
          },
          // the sofa corner in front of the mezzanine: background sessions sit here
          yard(T2, R, LWd, LDp) {
            const at = (x, z) => [R.position.x + x, R.position.z + z];
            add(rug(LWd - 0.6, LDp - 1.0, ...at(0, 0), 0x7a3b3b, 0.004));
            sofa(...at(0, -LDp / 2 + 1.1), 0, 4.2);
            sofa(...at(-LWd / 2 + 1.0, 0.6), Math.PI / 2, 3.0);
            const table = WK.people && envModel("modern_coffee_table_01", { w: 1.3 });
            if (table) {
              table.position.set(R.position.x + 0.2, 0, R.position.z + 0.6);
              add(table);
            } else
              add(
                M(G.cyl, wood, [R.position.x + 0.2, 0.3, R.position.z + 0.6], [0.8, 0.06, 0.8], [0, 0, 0], 0.04),
                M(G.cyl, toon(0x6a4526), [R.position.x + 0.2, 0.14, R.position.z + 0.6], [0.08, 0.28, 0.08]),
              );
            add(
              B(0.06, 2.6, 0.06, ...[R.position.x - LWd / 2 + 0.7, 0, R.position.z - LDp / 2 + 0.9], steel),
              M(G.cone, toon(0xf2c14e), [R.position.x - LWd / 2 + 0.7, 2.75, R.position.z - LDp / 2 + 0.9], [0.42, 0.42, 0.42]),
            );
            palm(R.position.x + LWd / 2 + 0.2, R.position.z - LDp / 2 + 0.6, 2);
            const l = label("Góc sofa · chạy nền", {
              kind: "sign",
              size: 0.3,
              color: T2.ui["--text"],
              plate: T2.ui["--card"] + "ee",
              edge: T2.ui["--gold"] + "88",
            });
            l.position.set(0, 3.0, 0);
            R.add(l);
            yard.forEach((a) => (a.room = "yard"));
            yard.forEach((a, i) => addAgent(T2, a, R, i % 2 ? -1.0 : 3.0, i % 2 ? 2.4 : 0.6 + Math.floor(i / 2) * 1.6, true, 40 + i));
          },
          // the lobby by the door on the left wall: logo, reception, the courier waiting
          lobby(T2) {
            const dz = zF - 3.2, // door
              lz = zF - 6.2;
            add(
              B(0.12, 3.5, 2.2, x0 + 0.06, 0, dz, 0x2f4a43),
              B(0.14, 0.9, 2.2, x0 + 0.07, 3.5, dz, winM),
              B(0.2, 4.5, 0.16, x0 + 0.1, 0, dz - 1.2, steel),
              B(0.2, 4.5, 0.16, x0 + 0.1, 0, dz + 1.2, steel),
              M(G.sph, toon(0xd9b26a), [x0 + 0.2, 1.7, dz - 0.8], 0.08),
              B(2.4, 0.03, 1.6, x0 + 1.4, 0.0, dz, 0x4a4038),
            );
            const logo = new THREE.Mesh(
              G.plane,
              new THREE.MeshBasicMaterial({
                map: tex(512, 160, (g, w, h) => {
                  g.fillStyle = T2.ui["--card"];
                  g.fillRect(0, 0, w, h);
                  g.fillStyle = T2.ui["--acc"];
                  g.fillRect(28, 44, 72, 72);
                  g.fillStyle = "#fff";
                  g.font = `800 30px ui-monospace, monospace`;
                  g.fillText(">_", 42, 92);
                  g.font = `800 52px "${FONT}", sans-serif`;
                  g.fillText("ikeTerm", 124, 84);
                  g.fillStyle = "#ffffffaa";
                  g.font = `500 22px "${FONT}", sans-serif`;
                  g.fillText("agents at work", 126, 120);
                }),
              }),
            );
            logo.scale.set(5.2, 1.6, 1);
            logo.position.set(x0 + 0.04, 4.4, lz);
            logo.rotation.y = Math.PI / 2;
            add(logo, B(0.1, 1.8, 5.5, x0 + 0.02, 3.5, lz, 0x14131a));
            add(
              B(0.9, 1.05, 3.2, x0 + 3.4, 0, lz, wood, 0.02),
              B(1.05, 0.08, 3.4, x0 + 3.4, 1.05, lz, 0x2f4a43),
              B(0.04, 0.5, 3.2, x0 + 3.87, 0.4, lz, 0xf5a524),
            );
            add(B(0.06, 2.0, 0.06, x0 + 0.9, 0, zF - 1.0, steel)); // coat rack
            {
              const bk = new THREE.Group(); // a bicycle against the front wall
              bk.position.set(x0 + 7.2, 0, zF - 0.7);
              bk.rotation.y = 0.2;
              for (const sd of [-1, 1]) bk.add(M(G.tor, toon(0x1c1c22), [sd * 0.62, 0.48, 0], [0.46, 0.46, 0.46]));
              bk.add(
                M(G.box, toon(0xd9534f), [0, 0.82, 0], [1.1, 0.06, 0.06], [0, 0, 0.12]),
                M(G.box, toon(0xd9534f), [-0.25, 0.62, 0], [0.75, 0.06, 0.06], [0, 0, -0.75]),
                M(G.box, toon(0xd9534f), [0.25, 0.62, 0], [0.75, 0.06, 0.06], [0, 0, 0.85]),
                M(G.box, toon(0x23232b), [-0.3, 0.98, 0], [0.3, 0.07, 0.14]),
                M(G.box, toon(0x23232b), [0.52, 1.02, 0], [0.06, 0.06, 0.5]),
              );
              add(bk);
            }
            palm(x0 + 1.0, zF - 8.4, 1.9);
            const rl = label("Sảnh · lễ tân", {
              kind: "room",
              color: T2.ui["--gold"],
              size: 0.7,
              plate: T2.ui["--card"] + "dd",
              edge: T2.ui["--gold"] + "88",
              font: `800 44px "${FONT}", sans-serif`,
            });
            rl.position.set(x0 + 3.6, 3.6, lz + 1.4);
            add(rl);
            roomCenters.push({ name: "Sảnh", pos: new THREE.Vector3(x0 + 5.5, 0.6, zF - 4.4), zoom: 1.5 });
            WK.zones.push({ name: "Sảnh", x0, z0: zF - 8.8, x1: x0 + LBW - 0.5, z1: zF });
            const hub = new THREE.Group();
            add(hub);
            courier = makeCourier(T2, hub, x0 + 6.4, zF - 3.4);
          },
          // the Monitor room's courier waits at the foot of the stairs, not on the mezzanine
          done() {
            if (!mcourier) return;
            world.updateMatrixWorld(true);
            const hub = new THREE.Group();
            add(hub);
            hub.attach(mcourier.group);
            mcourier.group.position.set(mzX + st.SW / 2 + 3.2, 0, zB + 3.4);
            mcourier.group.rotation.set(0, 0, 0);
            mcourier.home = mcourier.group.localToWorld(new THREE.Vector3());
          },
        };
      },
    },
  };
  let walkMapChips = null;

  // ---------- draw calls: merge what never changes (sandbox patch, spec section 7) ----------
  // The world is built from about 2,300 small meshes, each with its own material object, so each is one draw call.
  // After a build, everything that never changes is merged: meshes whose materials differ only in colour become one
  // mesh, with the colour moved into the vertices. A wall, a fence post and a desk leg end up in the same draw call.
  // The originals stay in the graph (the floor plan, picking and disposal still read them) but move to a layer the
  // cameras do not draw. Characters are merged per moving part (body, head, each arm), so they still bob, nod and type.
  // The work is cut into slices of a few milliseconds, so a build never adds one long block to the main thread.
  const matKey = (m) =>
    [
      m.type,
      m.roughness,
      m.metalness,
      m.bumpMap?.uuid,
      m.normalMap?.uuid,
      m.roughnessMap?.uuid,
      m.metalnessMap?.uuid,
      m.aoMap?.uuid,
      m.map?.uuid,
      m.gradientMap?.uuid,
      m.side,
      m.transparent && m.opacity,
      m.depthWrite,
      m.depthTest,
      m.blending,
      m.alphaTest,
      m.emissive?.getHex(),
      m.toneMapped,
      m.fog,
      m.flatShading,
    ].join("|");
  const batchM4 = new THREE.Matrix4(),
    batchM4b = new THREE.Matrix4(),
    batchN3 = new THREE.Matrix3(),
    batchBox = new THREE.Box3();
  /**
   * Merges `list` (meshes whose materials differ only in colour) into one mesh in the space of `parent`.
   * It writes straight into the final arrays: no clone per mesh, so a build leaves no pile of garbage to collect later.
   */
  function batchInto(parent, list) {
    if (list.length < 2) return 0;
    let nv = 0,
      ni = 0,
      noNormal = false;
    for (const o of list) {
      const g = o.geometry;
      nv += g.attributes.position.count;
      ni += g.index ? g.index.count : g.attributes.position.count;
    }
    const pos = new Float32Array(nv * 3),
      nor = new Float32Array(nv * 3),
      uv = new Float32Array(nv * 2),
      col = new Float32Array(nv * 3),
      idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
    const inv = batchM4.copy(parent.matrixWorld).invert(),
      m = batchM4b,
      e = m.elements,
      f = batchN3.elements;
    let v0 = 0,
      i0 = 0;
    for (const o of list) {
      const g = o.geometry,
        P = g.attributes.position,
        N = g.attributes.normal,
        U = g.attributes.uv,
        I = g.index,
        n = P.count,
        c = o.material.color;
      m.multiplyMatrices(inv, o.matrixWorld);
      batchN3.getNormalMatrix(m);
      if (!N) noNormal = true;
      for (let i = 0; i < n; i++) {
        const k = (v0 + i) * 3,
          x = P.getX(i),
          y = P.getY(i),
          z = P.getZ(i);
        pos[k] = e[0] * x + e[4] * y + e[8] * z + e[12];
        pos[k + 1] = e[1] * x + e[5] * y + e[9] * z + e[13];
        pos[k + 2] = e[2] * x + e[6] * y + e[10] * z + e[14];
        if (N) {
          const a = N.getX(i),
            b = N.getY(i),
            d = N.getZ(i),
            nx = f[0] * a + f[3] * b + f[6] * d,
            ny = f[1] * a + f[4] * b + f[7] * d,
            nz = f[2] * a + f[5] * b + f[8] * d,
            l = Math.hypot(nx, ny, nz) || 1;
          nor[k] = nx / l;
          nor[k + 1] = ny / l;
          nor[k + 2] = nz / l;
        }
        if (U) {
          uv[(v0 + i) * 2] = U.getX(i);
          uv[(v0 + i) * 2 + 1] = U.getY(i);
        }
        col[k] = c ? c.r : 1;
        col[k + 1] = c ? c.g : 1;
        col[k + 2] = c ? c.b : 1;
      }
      const count = I ? I.count : n,
        flip = m.determinant() < 0; // a mirrored part: its triangles are written the other way round
      for (let t = 0; t < count; t += 3) {
        const a = I ? I.getX(t) : t,
          b = I ? I.getX(t + 1) : t + 1,
          d = I ? I.getX(t + 2) : t + 2;
        idx[i0 + t] = v0 + a;
        idx[i0 + t + 1] = v0 + (flip ? d : b);
        idx[i0 + t + 2] = v0 + (flip ? b : d);
      }
      v0 += n;
      i0 += count;
    }
    const merged = new THREE.BufferGeometry();
    merged.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    merged.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
    merged.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    merged.setAttribute("color", new THREE.BufferAttribute(col, 3));
    merged.setIndex(new THREE.BufferAttribute(idx, 1));
    if (noNormal) merged.computeVertexNormals();
    // one material kept for the page's life (a piece of furniture): its copies merge under it as it is
    const one = SHARED.has(list[0].material) && list.every((o) => o.material === list[0].material),
      mat = one ? list[0].material : list[0].material.clone();
    if (!one) {
      mat.color?.set(0xffffff);
      mat.vertexColors = true;
    }
    const mesh = new THREE.Mesh(merged, mat);
    mesh.userData.batch = true;
    mesh.castShadow = mesh.receiveShadow = renderer.shadowMap.enabled && !mat.transparent;
    parent.add(mesh);
    for (const o of list) o.layers.set(1);
    return list.length - 1;
  }
  /** Opaque meshes always; see-through ones only when they lie flat on the floor (zone tints and lines), where draw order cannot show. */
  const batchable = (o) => {
    if (
      !o.isMesh ||
      o.isSkinnedMesh ||
      o.userData.batch ||
      o.userData.noBatch ||
      o.layers.mask !== 1 ||
      Array.isArray(o.material) ||
      !o.geometry.attributes.position
    )
      return false;
    if (!o.material.transparent) return true;
    batchBox.setFromObject(o);
    return batchBox.max.y - batchBox.min.y < 0.12;
  };
  /** A character's groups to merge: per joint (the groups the scene rotates) and per kind of material. */
  function batchChibiGroups(rig, out) {
    const joints = new Set([rig.g, rig.body, rig.head, ...rig.arms]),
      groups = new Map();
    (function walk(o, joint) {
      if (!o.visible) return;
      if (joints.has(o)) joint = o;
      // a face is a painted texture that blink() swaps: it stays its own mesh
      if (batchable(o) && !o.material.map) {
        const k = joint.uuid + matKey(o.material);
        (groups.get(k) ?? groups.set(k, { parent: joint, list: [] }).get(k)).list.push(o);
      }
      for (const c of o.children) walk(c, joint);
    })(rig.g, rig.g);
    out.push(...groups.values());
  }
  let batchRun = 0;
  function officeBatch() {
    const run = ++batchRun,
      t0 = performance.now(),
      queue = [];
    world.updateMatrixWorld(true);
    const skip = new Set(pickable);
    for (const it of [...agents3d, ...extras()]) {
      for (const o of [it.hud, it.ch?.g, it.glow, it.rune, it.lamp, it.aura]) if (o) skip.add(o);
      if (it.ch?.g && !WK.people) batchChibiGroups(it.ch, queue); // in people mode the chibis are hidden: nothing to merge
    }
    for (const f of flames) skip.add(f);
    for (const sp of spots.values()) if (sp.catObj) skip.add(sp.catObj);
    const groups = new Map();
    (function walk(o) {
      if (skip.has(o) || !o.visible) return;
      if (batchable(o)) {
        const k = matKey(o.material);
        (groups.get(k) ?? groups.set(k, { parent: world, list: [] }).get(k)).list.push(o);
      }
      for (const c of o.children) walk(c);
    })(world);
    queue.push(...groups.values());
    WK.batch = { saved: 0, ms: performance.now() - t0, longest: performance.now() - t0, slices: 1, done: false };
    // big groups are cut so that no single merge takes long
    const jobs = [];
    for (const g of queue) for (let i = 0; i < g.list.length; i += 250) jobs.push({ parent: g.parent, list: g.list.slice(i, i + 250) });
    const step = () => {
      if (run !== batchRun) return; // the world was rebuilt meanwhile: this queue is stale
      const t = performance.now();
      while (jobs.length && performance.now() - t < 6) {
        const j = jobs.pop();
        WK.batch.saved += batchInto(j.parent, j.list);
      }
      const d = performance.now() - t;
      WK.batch.ms += d;
      WK.batch.longest = Math.max(WK.batch.longest, d);
      invalidate();
      if (jobs.length) {
        WK.batch.slices++;
        later(step, 0);
      } else WK.batch.done = true;
    };
    later(step, 0);
  }

  // ---------- people: realistic avatars instead of chibis ----------
  // The avatars are Microsoft Rocketbox (MIT), in public/office/people/ (rebuilt by docs/ui-sandbox/2026-11-18-office-walk-pack.mjs). The
  // scene keeps every chibi rig, because its code moves and poses them; in people mode the rig is hidden and a person
  // rides on it, so walks, bobbing, status marks and cards all still work. Desks are raised to a person's height.
  const PEOPLE = OFFICE_PEOPLE;
  let gone = false; // set by destroy()
  const PPL = { ready: null, loaded: false, AV: {}, CLIP: {}, TEX: {}, list: [], run: 0 };
  /** What a seated person does, by the agent's state: at ease when idle, typing when busy (see personType). */
  const sitClip = (st, turn) =>
    st === "busy"
      ? "sit_table_breathe_01"
      : st === "waiting"
        ? "sit_table_idle_waiting_01"
        : st === "stuck"
          ? ["sit_table_idle_scratch_head", "sit_table_gestic_thoughtful"][turn % 2]
          : st === "shell"
            ? "sit_table_idle_look_around"
            : ["sit_table_idle_relaxed_01", "sit_table_idle_roll_head", "sit_table_idle_relaxed_01", "sit_table_idle_yawn"][turn % 4];
  /** Never settles once the scene is destroyed: a scene that went away while its files were read must not build or draw again. */
  const whileAlive = (p) => {
    const stop = () => new Promise(() => {});
    return p.then(
      (v) => (gone ? stop() : v),
      (e) => (gone ? stop() : Promise.reject(e)),
    );
  };
  const peopleLoad = () => whileAlive(peopleFiles());
  function peopleFiles() {
    return (PPL.ready ??= (async () => {
      await officePeople(ASSETS);
      const [fbx, su] = await Promise.all([import("three/addons/loaders/FBXLoader.js"), import("three/addons/utils/SkeletonUtils.js")]);
      PPL.FBXLoader = fbx.FBXLoader;
      PPL.clone = su.clone;
      PPL.texL = new THREE.TextureLoader();
      // scenery: real textures and furniture from Poly Haven, when its file is beside the page (people mode works without)
      await officeEnv(ASSETS);
      PPL.env = {};
      if (window.WALKENV) {
        const { GLTFLoader } = await import("three/addons/loaders/GLTFLoader.js"),
          loader = new GLTFLoader();
        await Promise.all(
          Object.entries(window.WALKENV.models).map(
            ([id, text]) =>
              new Promise((ok) =>
                loader.parse(
                  text,
                  "",
                  (g) => {
                    const box = new THREE.Box3().setFromObject(g.scene);
                    PPL.env[id] = { scene: g.scene, min: box.min, size: box.getSize(new THREE.Vector3()), mid: box.getCenter(new THREE.Vector3()) };
                    // kept for the life of the page: a rebuild must not dispose what every copy shares
                    g.scene.traverse((o) => {
                      if (!o.isMesh) return;
                      SHARED.add(o.geometry).add(o.material);
                      for (const k of ["map", "normalMap", "roughnessMap", "metalnessMap", "aoMap"]) if (o.material[k]) warm(o.material[k]);
                    });
                    ok();
                  },
                  () => ok(),
                ),
              ),
          ),
        );
      }
      PPL.loaded = true;
    })());
  }
  /** The same geometry with its triangles sorted by material, so that each material is drawn once instead of once per group. */
  function byMaterial(geo) {
    if (geo.index || geo.groups.length < 2) return geo;
    const groups = [...geo.groups].sort((a, b) => a.materialIndex - b.materialIndex),
      out = new THREE.BufferGeometry();
    for (const [name, at] of Object.entries(geo.attributes)) {
      const arr = new at.array.constructor(at.array.length);
      let w = 0;
      for (const g of groups) {
        arr.set(at.array.subarray(g.start * at.itemSize, (g.start + g.count) * at.itemSize), w);
        w += g.count * at.itemSize;
      }
      out.setAttribute(name, new THREE.BufferAttribute(arr, at.itemSize, at.normalized));
    }
    let start = 0;
    for (const g of groups) {
      const last = out.groups.at(-1);
      if (last && last.materialIndex === g.materialIndex) last.count += g.count;
      else out.addGroup(start, g.count, g.materialIndex);
      start += g.count;
    }
    return out;
  }
  // A texture goes to the graphics card as soon as it is read, not the first time its owner comes into view: that
  // upload, in the middle of a walk, was a frame of 37 ms.
  const warm = (t) => renderer.initTexture(t);
  const personTex = (k) =>
    (PPL.TEX[k] ??= window.WALK.tex[k] ? Object.assign(PPL.texL.load(window.WALK.tex[k], warm), { colorSpace: THREE.SRGBColorSpace }) : null);
  /** A fresh copy of avatar `id`, 1.75 units tall times `k`, with its mixer. */
  function person(id, k = 1) {
    if (!PPL.AV[id]) {
      const warn = console.warn;
      console.warn = () => {}; // the FBX names TGA files that are not shipped; the maps are set just below
      const root = new PPL.FBXLoader(new THREE.LoadingManager()).parse(Uint8Array.from(atob(window.WALK.fbx[id]), (c) => c.charCodeAt(0)).buffer, "");
      console.warn = warn;
      for (const c of [...root.children]) if (c.isLight) root.remove(c);
      root.traverse((n) => {
        if (!n.isSkinnedMesh) return;
        n.frustumCulled = false;
        n.castShadow = true;
        n.geometry = byMaterial(n.geometry);
        n.material = [].concat(n.material).map((m) => {
          const map = personTex(m.name);
          return new THREE.MeshLambertMaterial(
            !map ? { color: 0x8a8a8a } : m.name.endsWith("opacity") ? { map, alphaTest: 0.4, side: THREE.DoubleSide } : { map },
          );
        });
      });
      root.userData.restY = root.getObjectByName("Bip01").position.y;
      PPL.AV[id] = root;
    }
    const root = PPL.clone(PPL.AV[id]);
    root.scale.setScalar(0.01 * k);
    return { id, root, k, mixer: new THREE.AnimationMixer(root), act: {}, cur: "", restY: root.userData.restY };
  }
  /** Rocketbox clips also move a helper node that the avatars do not have. */
  const boneTrack = (t) => !t.n.startsWith("MotionExtractionHelper");
  function personClip(name, restY) {
    const c = window.WALK.clips[name],
      k = restY / window.WALK.clips.walk_neutral.rest; // the standing skeleton: a sitting clip's own rest pose is already seated
    return (PPL.CLIP[name + k.toFixed(3)] ??= new THREE.AnimationClip(
      name,
      c.d,
      c.tracks.filter(boneTrack).map((t) =>
        t.n.endsWith(".position")
          ? new THREE.VectorKeyframeTrack(
              t.n,
              t.t,
              t.v.map((v, i) => (i % 3 === 1 ? v * k : v)),
            )
          : new THREE.QuaternionKeyframeTrack(t.n, t.t, t.v),
      ),
    ));
  }
  /** Cross-fades a person to clip `name`. */
  function personPlay(p, name, fade = 0.25) {
    if (p.cur === name) return p.act[name];
    const a = (p.act[name] ??= p.mixer.clipAction(personClip(name, p.restY)));
    a.reset().play();
    if (p.cur) p.act[p.cur].crossFadeTo(a, fade, false);
    p.cur = name;
    return a;
  }
  /** Chibi desks are low: in people mode every seated character gets a desk of a person's height and a chair. */
  /** People sit at real desks: the chibi desk of each seated agent is hidden and a desk of the walk demo takes its place. */
  function peopleDesks() {
    const all = [...agents3d, ...extras()],
      groups = new Set(all.map((it) => it.group));
    for (const it of all) {
      if (it.inYard || it.data.courier) continue;
      for (const c of it.group.children) {
        if (c === it.hud || c === it.ch.g || groups.has(c)) continue;
        c.visible = false; // the chibi desk, its stool, a keeper's lamp post (the lamp stays clickable)
      }
      realDesk(it);
    }
  }

  // ---------- realism: in people mode the scene is drawn like 2026-11-18-office-walk.html ----------
  // Same map, same data. Physical materials instead of toon shading, no ink outlines, one sun that casts shadows, a room
  // environment for reflections, brick and planks painted at 1024 px with relief, and real desks: steel legs, two
  // screens that show the agent's state, a keyboard, a mug, an office chair.
  const REAL = {};
  const realCanvas = (w, h, draw) => {
    const c = document.createElement("canvas");
    c.width = w;
    c.height = h;
    draw(c.getContext("2d"), w, h);
    return c;
  };
  let rs = 11;
  const rr = () => (rs = (rs * 1664525 + 1013904223) >>> 0) / 4294967296;
  const brickDraw = (bump) => (g, w, h) => {
    rs = 11;
    g.fillStyle = bump ? "#3a3a3a" : "#8f8477";
    g.fillRect(0, 0, w, h);
    const rows = 16,
      cols = 5,
      bh = h / rows,
      bw = w / cols;
    for (let r = 0; r < rows; r++)
      for (let c = -1; c <= cols; c++) {
        const x = c * bw + (r % 2 ? bw / 2 : 0),
          k = rr(),
          l = k < 0.12 ? 20 : k > 0.95 ? 46 : 27 + rr() * 11;
        g.fillStyle = bump ? `hsl(0,0%,${62 + rr() * 22}%)` : `hsl(${10 + rr() * 12},${k > 0.95 ? 14 : 28 + rr() * 16}%,${l}%)`;
        g.fillRect(x + 3, r * bh + 3, bw - 6, bh - 6);
        if (!bump) {
          g.fillStyle = `rgba(${rr() < 0.5 ? "255,240,220" : "30,10,5"},${0.05 + rr() * 0.1})`;
          g.fillRect(x + 3 + rr() * bw * 0.5, r * bh + 3, bw * (0.2 + rr() * 0.3), bh - 6);
        }
      }
    for (let i = 0; i < 14000; i++) {
      g.fillStyle = `rgba(${rr() < 0.5 ? 0 : 255},${rr() < 0.5 ? 0 : 255},${rr() < 0.5 ? 0 : 255},0.045)`;
      g.fillRect(rr() * w, rr() * h, 2, 2);
    }
  };
  const planksDraw = (base, vary) => (g, w, h) => {
    rs = 23;
    const n = 8,
      bw = w / n;
    for (let i = 0; i < n; i++) {
      let y = -rr() * 500;
      while (y < h) {
        const len = 380 + rr() * 420;
        g.fillStyle = `hsl(${base[0] + rr() * 4},${base[1] + rr() * 5}%,${base[2] + rr() * vary}%)`;
        g.fillRect(i * bw, y, bw, len);
        g.strokeStyle = "rgba(20,10,4,0.55)";
        g.lineWidth = 2;
        g.strokeRect(i * bw + 1, y + 1, bw - 2, len - 2);
        for (let k = 0; k < 9; k++) {
          g.strokeStyle = `rgba(30,14,4,${0.05 + rr() * 0.09})`;
          g.lineWidth = 1;
          const gx = i * bw + rr() * bw;
          g.beginPath();
          g.moveTo(gx, y);
          g.bezierCurveTo(gx + 6, y + len * 0.3, gx - 6, y + len * 0.7, gx + 2, y + len);
          g.stroke();
        }
        y += len;
      }
    }
  };
  /** Canvas `key` as a texture repeated (rx, ry). The canvases are painted once per page. */
  function realTex(key, rx, ry, srgb = true) {
    const DRAW = { brick: brickDraw(false), brickB: brickDraw(true), floor: planksDraw([26, 40, 30], 6), desk: planksDraw([30, 46, 46], 7) };
    REAL.c ??= {};
    const t = new THREE.CanvasTexture((REAL.c[key] ??= realCanvas(1024, 1024, DRAW[key])));
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(rx, ry);
    t.anisotropy = 8;
    return t;
  }
  /** A physical material kept for the life of the page (in SHARED, so rebuilds do not dispose it). */
  const keep = (key, make) => {
    if (!REAL[key]) SHARED.add((REAL[key] = make()));
    return REAL[key];
  };
  /** Brick (with relief) or planks, repeated to fit a surface of w × h units. */
  const realMat = (kind, w, h) =>
    keep(
      kind + Math.round(w) + "x" + Math.round(h),
      () =>
        envTex(kind, w, h) ??
        (kind === "brick"
          ? new THREE.MeshStandardMaterial({
              map: realTex("brick", w / 1.15, h / 1.2),
              bumpMap: realTex("brickB", w / 1.15, h / 1.2, false),
              bumpScale: 2.2,
              roughness: 0.93,
            })
          : new THREE.MeshStandardMaterial({ map: realTex(kind, w / 1.6, h / 1.6), roughness: kind === "floor" ? 0.58 : 0.6 })),
    );
  /** Brick or floor from the scenery file (colour, relief and roughness photographs), repeated to its real size; null without the file. */
  function envTex(kind, w, h) {
    const e = window.WALKENV?.tex[kind];
    if (!e) return null;
    const load = (url, srgb) => {
      const t = PPL.texL.load(url, warm);
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(w / e.size, h / e.size);
      t.anisotropy = 8;
      return t;
    };
    return new THREE.MeshStandardMaterial({ map: load(e.map, true), normalMap: load(e.nor), roughnessMap: load(e.rough), roughness: 1 });
  }
  const stdMat = (c, r = 0.8, m = 0) => keep(`m${c}|${r}|${m}`, () => new THREE.MeshStandardMaterial({ color: c, roughness: r, metalness: m }));
  const stHex = (st) => "#" + (C[st] ?? C.idle).toString(16).padStart(6, "0");
  /** A screen of code with a bar in the state's colour; kind 1 is a terminal. */
  const realScreen = (st, kind) =>
    keep(`s${stHex(st)}${kind}`, () => {
      rs = kind * 7 + 3;
      const t = new THREE.CanvasTexture(
        realCanvas(512, 320, (g, w, h) => {
          g.fillStyle = "#12141c";
          g.fillRect(0, 0, w, h);
          g.fillStyle = stHex(st);
          g.fillRect(0, 0, w, 22);
          g.fillStyle = "#1b1e29";
          g.fillRect(0, 22, kind ? w : 96, h);
          const cols = ["#7aa2f7", "#9ece6a", "#e0af68", "#bb9af7", "#c0caf5", "#565f89"];
          for (let y = 36; y < h - 8; y += 13) {
            if (kind) {
              g.fillStyle = y % 39 < 13 ? "#9ece6a" : "#c0caf5";
              g.fillRect(12, y, 6, 6);
              g.fillStyle = "#a9b1d6";
              g.fillRect(26, y, 60 + rr() * 380, 6);
              continue;
            }
            let x = 108 + ((rr() * 4) | 0) * 14;
            for (let k = 0; k < 2 + rr() * 4 && x < w - 40; k++) {
              const len = 18 + rr() * 80;
              g.fillStyle = cols[(rr() * cols.length) | 0];
              g.fillRect(x, y, len, 6);
              x += len + 8;
            }
            g.fillStyle = "#3b4261";
            g.fillRect(12, y, 40 + rr() * 40, 5);
          }
        }),
      );
      t.colorSpace = THREE.SRGBColorSpace;
      return new THREE.MeshBasicMaterial({ map: t, toneMapped: false });
    });
  const realLamp = (st) => keep(`l${stHex(st)}`, () => new THREE.MeshBasicMaterial({ color: C[st] ?? C.idle, toneMapped: false }));
  /** The walk demo's desk and chair in front of a seated agent; a subagent gets a small desk with a laptop. */
  function realDesk(it) {
    const helper = !!it.data.helper,
      w = helper ? 1.1 : 1.6,
      g = new THREE.Group(),
      steel = stdMat(0x1b1c1f, 0.55, 0.7),
      chrome = stdMat(0xb9bec4, 0.3, 0.9),
      dark = stdMat(0x1c1d21, 0.6),
      wood = realMat("desk", 1.6, 0.8);
    const bx = (p, sx, sy, sz, x, y, z, m) => {
      const o = new THREE.Mesh(G.box, m);
      o.scale.set(sx, sy, sz);
      o.position.set(x, y + sy / 2, z);
      p.add(o);
      return o;
    };
    // The sitter is at the group's origin facing +z; the demo's desk has its sitter on its own +z side. Measured on the
    // sitting clips: the wrists are 0.21 in front of the origin and 0.765 up, the hips 0.1 behind it and 0.575 up. So
    // the desk's near edge is at 0.12, the keys under the fingers at 0.3, the seat under the thighs. The top is at
    // 0.715: the clips that rest the forearms on the table have the elbow's underside there, and a higher top (it was
    // 0.75) had wrists, elbows and fingertips 2 to 4 cm inside the wood.
    const top = 0.715;
    g.position.set(0, 0, 0.52);
    g.rotation.y = Math.PI;
    bx(g, w, 0.035, 0.8, 0, top - 0.035, 0, wood);
    for (const sd of [-1, 1]) {
      bx(g, 0.05, top - 0.035, 0.05, sd * (w / 2 - 0.07), 0, -0.33, steel);
      bx(g, 0.05, top - 0.035, 0.05, sd * (w / 2 - 0.07), 0, 0.33, steel);
      bx(g, 0.05, 0.04, 0.7, sd * (w / 2 - 0.07), top - 0.075, 0, steel);
    }
    bx(g, w - 0.14, 0.04, 0.04, 0, top - 0.075, -0.33, steel);
    it.realScreens = [];
    const screen = (p, sx, sy, x, y, z, kind) => {
      const o = new THREE.Mesh(G.plane, realScreen(it.status, kind));
      o.scale.set(sx, sy, 1);
      o.position.set(x, y, z);
      o.userData.noBatch = true; // its picture follows the agent's state
      p.add(o);
      it.realScreens.push([o, kind]);
      return o;
    };
    if (helper) {
      // further from the sitter than the keys of the big desk: a hand stretched out on the table stops short of the lid
      bx(g, 0.34, 0.012, 0.24, 0, top, 0.04, stdMat(0x9aa0a8, 0.4, 0.6));
      const lid = new THREE.Group();
      lid.position.set(0, top + 0.012, -0.08);
      lid.rotation.x = -0.45; // open wide: a hand stretched out on the table stops short of it
      g.add(lid);
      bx(lid, 0.34, 0.22, 0.012, 0, 0, 0, stdMat(0x9aa0a8, 0.4, 0.6));
      screen(lid, 0.31, 0.19, 0, 0.11, 0.008, 1);
    } else
      for (const sd of [-1, 1]) {
        const m = new THREE.Group();
        m.position.set(sd * 0.31, top, -0.2);
        m.rotation.y = -sd * 0.2;
        g.add(m);
        bx(m, 0.2, 0.012, 0.16, 0, 0, 0, steel);
        bx(m, 0.04, 0.16, 0.03, 0, 0, -0.02, steel);
        bx(m, 0.6, 0.36, 0.025, 0, 0.12, 0, stdMat(0x101114, 0.5));
        screen(m, 0.57, 0.33, 0, 0.3, 0.014, sd > 0 ? 1 : 0);
        if (sd > 0) {
          const l = new THREE.Mesh(G.cyl, realLamp(it.status));
          l.scale.set(0.032, 0.08, 0.032);
          l.position.set(0.22, 0.56, 0);
          l.userData.noBatch = true;
          m.add(l);
          it.realLamp = l;
        }
      }
    if (!helper) {
      bx(g, 0.42, 0.012, 0.14, 0, top, 0.2, dark); // keyboard, under the fingers; thin, because resting forearms lie across it
      bx(g, 0.06, 0.025, 0.1, -0.34, top, 0.2, dark); // mouse, by the right hand
    }
    const mug = new THREE.Mesh(G.cyl, stdMat([0xe8e2d6, 0xc94f3d, 0x2f4a43, 0xf2c14e][(CH.hashOf(it.data.name ?? "") * 4) | 0], 0.5));
    mug.scale.set(0.04, 0.09, 0.04);
    mug.position.set(w / 2 - 0.2, top + 0.045, 0.05);
    g.add(mug);
    // office chair under the sitter
    const c = new THREE.Group(),
      cm = stdMat(0x26282c, 0.9);
    c.position.set(0, 0, 0.5);
    g.add(c);
    bx(c, 0.48, 0.07, 0.46, 0, 0.385, 0, cm); // the seat's top is under the knees' underside
    // the back stands behind the seat and leans away: a sitter who leans back (yawn, at ease) had the chest 12 cm inside it
    bx(c, 0.44, 0.52, 0.06, 0, 0.54, 0.33, cm).rotation.x = 0.2;
    const pole = new THREE.Mesh(G.cyl, chrome);
    pole.scale.set(0.028, 0.33, 0.028);
    pole.position.set(0, 0.245, 0);
    c.add(pole);
    // five feet, turned so that one points straight ahead between the sitter's shoes and none lies under them
    for (let i = 0; i < 5; i++) {
      const a = (i + 0.5) * 1.2566;
      bx(c, 0.05, 0.035, 0.3, Math.sin(a) * 0.15, 0.05, Math.cos(a) * 0.15, steel).rotation.y = a;
    }
    for (const sd of [-1, 1]) bx(c, 0.04, 0.03, 0.26, sd * 0.25, 0.6, 0.05, steel);
    it.realSt = it.status;
    it.group.add(g);
  }
  /** Physical materials, no outlines, shadows from one sun, a room environment. Runs after each build in people mode. */
  function peopleReal() {
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    REAL.env ??= new THREE.PMREMGenerator(renderer).fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = REAL.env;
    scene.environmentIntensity = 0.42;
    renderer.toneMappingExposure = 1.12;
    hemi.intensity = 0.95;
    world.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(world),
      c = box.getCenter(new THREE.Vector3()),
      r = Math.max(box.max.x - box.min.x, box.max.z - box.min.z) / 2 + 2;
    REAL.center = c; // ambience moves the sun around it
    moon.intensity = 2.8;
    moon.color.setHex(0xffd3a0);
    moon.position.copy(c).add(new THREE.Vector3(-18, 34, 22));
    moon.target.position.copy(c);
    scene.add(moon.target);
    moon.castShadow = (WK.q.level ?? 0) < 1;
    Object.assign(moon.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 1, far: 140 });
    moon.shadow.camera.updateProjectionMatrix();
    moon.shadow.mapSize.set(2048, 2048);
    moon.shadow.bias = -0.0006;
    moon.shadow.normalBias = 0.04;
    const conv = new Map(),
      ink = [],
      b = new THREE.Box3();
    world.traverse((o) => {
      if (!o.isMesh || o.isSkinnedMesh) return;
      if (o.material === INK) return void ink.push(o); // the outline is a cartoon device
      const m = o.material;
      if (m?.isMeshToonMaterial) {
        let n = conv.get(m);
        if (!n) {
          const l = 0.3 * m.color.r + 0.59 * m.color.g + 0.11 * m.color.b,
            metal = l < 0.06; // the near-black parts are steel
          n = new THREE.MeshStandardMaterial({
            color: m.color,
            map: m.map,
            roughness: metal ? 0.5 : 0.82,
            metalness: metal ? 0.55 : 0,
            transparent: m.transparent,
            opacity: m.opacity,
            side: m.side,
            depthWrite: m.depthWrite,
          });
          conv.set(m, n);
          m.dispose(); // not its map: the new material keeps it
        }
        o.material = n;
      }
      b.setFromObject(o);
      o.receiveShadow = true;
      o.castShadow = !o.material.transparent && b.max.y - b.min.y > 0.15 && !o.material.isMeshBasicMaterial;
    });
    for (const o of ink) o.removeFromParent();
  }
  /** The walk demo's plant: a pale pot and many thin leaves. Replaces the chibi plant in people mode. */
  function realPlant() {
    const real = envModel("potted_plant_04", { h: 1.45 });
    if (real) return real;
    const g = new THREE.Group(),
      pot = new THREE.Mesh(G.cyl, stdMat(0xcfc6ba, 0.7));
    pot.scale.set(0.24, 0.42, 0.24);
    pot.position.y = 0.21;
    g.add(pot);
    const stem = new THREE.Mesh(G.cyl, stdMat(0x4a3524, 0.9));
    stem.scale.set(0.025, 0.8, 0.025);
    stem.position.y = 0.8;
    g.add(stem);
    const leaves = [0x35592f, 0x436b3a, 0x2a4a2c, 0x4d7440].map((c) => stdMat(c, 0.75));
    rs = 31;
    for (let i = 0; i < 22; i++) {
      const a = rr() * 7,
        r = 0.08 + rr() * 0.34,
        l = new THREE.Mesh(G.sph, leaves[i % 4]);
      l.scale.set(0.09 + rr() * 0.05, 0.17 + rr() * 0.08, 0.02);
      l.position.set(Math.cos(a) * r, 0.7 + rr() * 0.85, Math.sin(a) * r);
      l.rotation.set((rr() - 0.5) * 1.6, a, (rr() - 0.5) * 1.6);
      g.add(l);
    }
    return g;
  }
  // Real-looking versions of the props every map shares. Each stands on the floor at its group's origin, like the
  // chibi prop it replaces, and is built from the shared boxes, cylinders and spheres with physical materials.
  const rBox = (p, sx, sy, sz, x, y, z, m) => {
    const o = new THREE.Mesh(G.box, m);
    o.scale.set(sx, sy, sz);
    o.position.set(x, y + sy / 2, z);
    p.add(o);
    return o;
  };
  const rCyl = (p, r, h, x, y, z, m) => {
    const o = new THREE.Mesh(G.cyl, m);
    o.scale.set(r, h, r);
    o.position.set(x, y + h / 2, z);
    p.add(o);
    return o;
  };
  const rSph = (p, sx, sy, sz, x, y, z, m) => {
    const o = new THREE.Mesh(G.sph, m);
    o.scale.set(sx, sy, sz);
    o.position.set(x, y, z);
    p.add(o);
    return o;
  };
  /**
   * A copy of furniture `id` from the scenery file, standing on the floor at its group's origin, or null without the
   * file. `fit.h` or `fit.w` scales it to a height or a width; otherwise it keeps its real size.
   */
  function envModel(id, fit = {}) {
    const e = PPL.env?.[id];
    if (!e) return null;
    const g = new THREE.Group(),
      m = e.scene.clone(true),
      k = fit.h ? fit.h / e.size.y : fit.w ? fit.w / e.size.x : 1;
    m.scale.multiplyScalar(k);
    m.position.set(-e.mid.x * k, -e.min.y * k, -e.mid.z * k);
    g.add(m);
    return g;
  }
  /** A floor lamp: steel foot and pole, a linen shade that glows. */
  function realFloorLamp() {
    const g = new THREE.Group(),
      steel = stdMat(0x1b1c1f, 0.5, 0.7);
    rCyl(g, 0.17, 0.025, 0, 0, 0, steel);
    rCyl(g, 0.013, 1.5, 0, 0.02, 0, steel);
    rCyl(
      g,
      0.21,
      0.3,
      0,
      1.42,
      0,
      keep("shade", () => new THREE.MeshStandardMaterial({ color: 0xf1e3c8, emissive: 0xffc98a, emissiveIntensity: 0.55, roughness: 0.9 })),
    );
    return g;
  }
  /** A steel and wood shelf unit full of books. */
  function realShelf() {
    const real = envModel("steel_frame_shelves_03", { h: 2.0 });
    if (real) return real;
    const g = new THREE.Group(),
      steel = stdMat(0x1b1c1f, 0.55, 0.7),
      wood = realMat("desk", 1.6, 0.8),
      BOOK = [0x8c3b2e, 0x2f4a43, 0xd9b26a, 0x34495e, 0xe8e2d6, 0x6b4a7a, 0xc96b3b, 0x4a6b8a];
    rBox(g, 1.44, 2.0, 0.02, 0, 0, -0.17, steel);
    for (const sd of [-1, 1]) rBox(g, 0.035, 2.0, 0.36, sd * 0.72, 0, 0, steel);
    rs = 41;
    for (let r = 0; r < 5; r++) {
      const y = 0.06 + r * 0.39;
      rBox(g, 1.44, 0.03, 0.36, 0, y, 0, wood);
      for (let x = -0.66; x < 0.62;) {
        const bw = 0.03 + rr() * 0.05,
          bh = 0.2 + rr() * 0.13;
        if (rr() < 0.82) rBox(g, bw, bh, 0.22, x + bw / 2, y + 0.03, 0, stdMat(BOOK[(rr() * BOOK.length) | 0], 0.85));
        x += bw + 0.006 + (rr() < 0.12 ? 0.22 : 0);
      }
    }
    return g;
  }
  /** A tree for the yard: a trunk and a crown of leaves in several greens. */
  function realTree() {
    const g = new THREE.Group(),
      leaves = [leafMat(0), leafMat(1)]; // kept and tagged: the season recolours them
    rCyl(g, 0.11, 1.7, 0, 0, 0, stdMat(0x4a3524, 0.95));
    rs = 53;
    for (let i = 0; i < 11; i++) {
      const a = rr() * 6.28,
        r = rr() * 0.55,
        k = 0.42 + rr() * 0.3;
      rSph(g, k, k * 0.85, k, Math.cos(a) * r, 1.9 + rr() * 0.95, Math.sin(a) * r, leaves[i % 2]);
    }
    return g;
  }
  /** A window with a white frame and the afternoon sky behind the glass. Its middle is 1 above the group's origin. */
  function realWindow() {
    const g = new THREE.Group(),
      frame = stdMat(0xe9e6df, 0.6),
      sky = keep("sky", () => {
        const t = new THREE.CanvasTexture(
          realCanvas(64, 128, (c) => {
            const gr = c.createLinearGradient(0, 0, 0, 128);
            gr.addColorStop(0, "#8fb6e0");
            gr.addColorStop(0.6, "#f2d6a8");
            gr.addColorStop(1, "#f0b47c");
            c.fillStyle = gr;
            c.fillRect(0, 0, 64, 128);
          }),
        );
        t.colorSpace = THREE.SRGBColorSpace;
        return new THREE.MeshBasicMaterial({ map: t, userData: { amb: "window" } });
      });
    const pane = new THREE.Mesh(G.plane, sky);
    pane.scale.set(1.4, 1.6, 1);
    pane.position.set(0, 1.0, 0.01);
    g.add(pane);
    for (const x of [-0.72, 0, 0.72]) rBox(g, 0.06, 1.7, 0.08, x, 0.15, 0.03, frame);
    for (const y of [0.15, 0.97, 1.79]) rBox(g, 1.5, 0.06, 0.08, 0, y, 0.03, frame);
    rBox(g, 1.7, 0.05, 0.22, 0, 0.1, 0.08, frame);
    return g;
  }
  /** The kit slots: coffee bar, cat, armchair, printer, water cooler, vending machine. Other slots keep their own shape. */
  function realProp(slot) {
    const g = new THREE.Group(),
      steel = stdMat(0x1b1c1f, 0.55, 0.7),
      chrome = stdMat(0xb9bec4, 0.3, 0.9);
    if (slot === "bar") {
      const real = envModel("CoffeeCart_01");
      if (real) return real;
      rBox(g, 1.6, 0.9, 0.6, 0, 0, 0, stdMat(0x27433c, 0.7));
      rBox(g, 1.7, 0.04, 0.68, 0, 0.9, 0, realMat("desk", 1.6, 0.8));
      rBox(g, 0.38, 0.36, 0.32, -0.45, 0.94, -0.05, chrome);
      rBox(g, 0.3, 0.14, 0.02, -0.45, 1.1, 0.12, stdMat(0x101114, 0.4));
      rCyl(g, 0.012, 0.1, -0.45, 0.98, 0.18, steel);
      for (const [x, c] of [
        [0.05, 0xe8e2d6],
        [0.22, 0xc94f3d],
        [0.39, 0xe8e2d6],
        [0.56, 0xf2c14e],
      ])
        rCyl(g, 0.038, 0.085, x, 0.94, 0.08, stdMat(c, 0.5));
      rCyl(g, 0.06, 0.2, 0.62, 0.94, -0.14, stdMat(0x6a4526, 0.6));
      return g;
    }
    if (slot === "pet") {
      // a tabby, lying with its head up; it faces +x like the chibi cat
      const fur = stdMat(0x8a7560, 0.95),
        dark = stdMat(0x5e4e40, 0.95);
      rSph(g, 0.25, 0.115, 0.13, 0, 0.12, 0, fur);
      rSph(g, 0.09, 0.085, 0.085, 0.25, 0.2, 0, fur);
      for (const sd of [-1, 1]) {
        const ear = new THREE.Mesh(G.cone, dark);
        ear.scale.set(0.028, 0.06, 0.02);
        ear.position.set(0.25, 0.3, sd * 0.05);
        g.add(ear);
        rSph(g, 0.07, 0.03, 0.035, 0.2, 0.035, sd * 0.07, fur);
        rSph(g, 0.012, 0.014, 0.008, 0.325, 0.215, sd * 0.035, stdMat(0x1a1a14, 0.3));
      }
      rSph(g, 0.012, 0.01, 0.014, 0.335, 0.185, 0, stdMat(0x3a2a2a, 0.6));
      const tail = new THREE.Mesh(G.cyl, dark);
      tail.scale.set(0.02, 0.3, 0.02);
      tail.position.set(-0.3, 0.07, 0.08);
      tail.rotation.set(Math.PI / 2, 0, 0.9);
      g.add(tail);
      for (const x of [-0.1, 0.02, 0.13]) rBox(g, 0.03, 0.012, 0.2, x, 0.222, 0, dark);
      return g;
    }
    if (slot === "seat") {
      const real = envModel("modern_arm_chair_01");
      if (real) return real;
      const fab = stdMat(0x6b5a4a, 0.95);
      rBox(g, 0.72, 0.2, 0.7, 0, 0.18, 0, fab);
      rBox(g, 0.72, 0.5, 0.16, 0, 0.3, -0.3, fab);
      for (const sd of [-1, 1]) rBox(g, 0.14, 0.34, 0.7, sd * 0.36, 0.2, 0, fab);
      rBox(g, 0.5, 0.1, 0.5, 0, 0.36, 0.05, stdMat(0x7a6857, 1));
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) rBox(g, 0.045, 0.18, 0.045, sx * 0.34, 0, sz * 0.3, steel);
      return g;
    }
    if (slot === "corner") {
      const body = stdMat(0xe4e2dc, 0.6);
      rBox(g, 0.72, 0.6, 0.52, 0, 0, 0, stdMat(0xb9bec4, 0.6, 0.2));
      rBox(g, 0.56, 0.3, 0.44, 0, 0.6, 0, body);
      rBox(g, 0.5, 0.012, 0.4, 0, 0.9, 0, stdMat(0x2a2c30, 0.4));
      rBox(g, 0.14, 0.05, 0.012, 0.16, 0.78, 0.222, stdMat(0x101114, 0.3));
      rBox(g, 0.34, 0.012, 0.2, 0, 0.66, 0.3, stdMat(0xf7f7f4, 0.8));
      rBox(g, 0.32, 0.03, 0.22, 0, 0.9, -0.02, stdMat(0xf7f7f4, 0.8));
      return g;
    }
    if (slot === "tall") {
      rBox(g, 0.32, 1.0, 0.32, 0, 0, 0, stdMat(0xeeeeea, 0.5));
      rBox(g, 0.2, 0.16, 0.02, 0, 0.62, 0.165, stdMat(0x2a2c30, 0.4));
      for (const [x, c] of [
        [-0.05, 0x3f7fd0],
        [0.05, 0xd0503f],
      ])
        rBox(g, 0.03, 0.04, 0.03, x, 0.68, 0.18, stdMat(c, 0.4));
      rCyl(
        g,
        0.13,
        0.34,
        0,
        1.0,
        0,
        keep("water", () => new THREE.MeshStandardMaterial({ color: 0x8fc8ee, transparent: true, opacity: 0.55, roughness: 0.1 })),
      );
      rCyl(g, 0.05, 0.05, 0, 1.34, 0, stdMat(0x8fc8ee, 0.2));
      return g;
    }
    if (slot === "stand") {
      rBox(g, 0.95, 1.9, 0.78, 0, 0, 0, stdMat(0x1d2026, 0.5, 0.3));
      const front = new THREE.Mesh(
        G.plane,
        keep("vend", () => {
          const t = new THREE.CanvasTexture(
            realCanvas(256, 512, (c, w, h) => {
              c.fillStyle = "#0f1217";
              c.fillRect(0, 0, w, h);
              rs = 61;
              const cols = ["#d94f3d", "#f2c14e", "#3f9d6a", "#4f8cff", "#e8e2d6", "#b46ad9"];
              for (let r = 0; r < 6; r++) {
                c.fillStyle = "#e9eef5";
                c.fillRect(10, 22 + r * 78, w - 20, 66);
                for (let k = 0; k < 6; k++) {
                  c.fillStyle = cols[(rr() * cols.length) | 0];
                  c.fillRect(18 + k * 37, 30 + r * 78, 26, 50);
                }
              }
            }),
          );
          t.colorSpace = THREE.SRGBColorSpace;
          return new THREE.MeshBasicMaterial({ map: t });
        }),
      );
      front.scale.set(0.62, 1.5, 1);
      front.position.set(-0.12, 1.02, 0.392);
      g.add(front);
      rBox(g, 0.18, 0.5, 0.02, 0.33, 0.95, 0.392, stdMat(0x2c3038, 0.4, 0.5));
      rBox(g, 0.6, 0.14, 0.03, -0.12, 0.1, 0.392, stdMat(0x0c0d10, 0.4));
      return g;
    }
    return null;
  }
  /** Back to the chibi look. */
  function realOff() {
    renderer.shadowMap.enabled = false;
    scene.environment = null;
    hemi.intensity = 2.1;
    moon.intensity = 1.6;
    moon.color.setHex(0xffffff);
    moon.position.set(10, 18, 14);
    moon.target.position.set(0, 0, 0);
    moon.castShadow = false;
  }

  // ---------- ambience: season, weather, time of day, festival (spec section 8) ----------
  // Changing it never rebuilds the map: it sets lights, sky and fog, recolours the materials tagged `userData.amb`
  // (kept ones, so the merge pass leaves them as they are), swaps one weather group and one decoration group.
  const AMB = { pick: { season: "auto", weather: "auto", time: "auto", festival: "auto" }, now: null, lamp: 1, fx: null, deco: null };
  const AMB_NAME = {
    auto: "Tự động",
    spring: "Xuân",
    summer: "Hạ",
    autumn: "Thu",
    winter: "Đông",
    clear: "Quang",
    cloudy: "Nhiều mây",
    rain: "Mưa",
    snow: "Tuyết",
    fog: "Sương mù",
    morning: "Sáng",
    noon: "Trưa",
    afternoon: "Chiều",
    night: "Tối",
    none: "Không",
    tet: "Tết",
    midautumn: "Trung thu",
    halloween: "Halloween",
    christmas: "Giáng sinh",
  };
  // sun: colour, strength and where it stands from the middle of the map; hemi: sky, ground, strength; win: what the windows show
  const AMB_TIME = {
    morning: { sun: [0xffe2bf, 2.4], dir: [22, 16, 12], hemi: [0xd6e6ff, 0x8a7a66, 1.0], sky: 0x9fc3e6, exp: 1.08, lamp: 0.35, win: 0xcfe0ff, patch: 0.12 },
    noon: { sun: [0xfff8ee, 3.0], dir: [-4, 40, 10], hemi: [0xeaf2ff, 0x8c8070, 1.1], sky: 0x8dbbe8, exp: 1.05, lamp: 0.25, win: 0xeef4ff, patch: 0.08 },
    afternoon: { sun: [0xffd3a0, 2.8], dir: [-18, 34, 22], hemi: [0xffe6cc, 0x6a5040, 0.95], sky: 0xd9a27c, exp: 1.12, lamp: 0.7, win: 0xffffff, patch: 0.2 },
    night: { sun: [0x8ea6ff, 0.5], dir: [-12, 30, -16], hemi: [0x2b3552, 0x15110e, 0.5], sky: 0x0c1222, exp: 1.2, lamp: 1.2, win: 0x2a3454, patch: 0 },
  };
  // grey: how far the sky and the windows go to overcast grey; fog: the map's fog distances times this
  const AMB_WEATHER = {
    clear: { sun: 1, hemi: 1, grey: 0, fog: 1 },
    cloudy: { sun: 0.4, hemi: 1.25, grey: 0.55, fog: 1 },
    rain: { sun: 0.25, hemi: 1.1, grey: 0.75, fog: 0.75, fx: "rain" },
    snow: { sun: 0.35, hemi: 1.3, grey: 0.5, fog: 0.8, fx: "snow" },
    fog: { sun: 0.3, hemi: 1.2, grey: 0.7, fog: 0.3 },
  };
  const AMB_LEAVES = { spring: [0x7fb24f, 0xf0a8c4], summer: [0x3f6534, 0x2f5230], autumn: [0xc8662a, 0xd9a03a], winter: null }; // winter: bare
  const AMB_GRASS = { spring: 0xffffff, summer: 0xe9f2dc, autumn: 0xe0c98f, winter: 0xc9c2a6 };
  const AMB_GREY = new THREE.Color(0x8e959c),
    ambV = new THREE.Vector3();
  /** Kept, tagged materials of the things ambience recolours: the two leaf colours of every yard tree. */
  const leafMat = (i) =>
    keep("leaf" + i, () => Object.assign(new THREE.MeshStandardMaterial({ color: AMB_LEAVES.summer[i], roughness: 0.85 }), { userData: { amb: "leaf", i } }));

  /** Draws the current ambience on the current world. Runs after each people-mode build and on every change. */
  function applyAmbience() {
    if (!WK.people || !world) return;
    const A = (AMB.now = resolveAmbience(AMB.pick)),
      Tm = AMB_TIME[A.time],
      Wt = AMB_WEATHER[A.weather],
      night = A.time === "night",
      grey = AMB_GREY.clone().multiplyScalar(night ? 0.22 : 1);
    // the map's own fog distances, read once per build
    if (world.userData.fog === undefined) world.userData.fog = scene.fog ? [scene.fog.near, scene.fog.far] : [60, 110];
    const sky = new THREE.Color(Tm.sky).lerp(grey, Wt.grey);
    scene.background = sky;
    scene.fog = new THREE.Fog(sky);
    ambFog();
    const c = REAL.center ?? new THREE.Vector3();
    moon.color.setHex(Tm.sun[0]);
    moon.intensity = Tm.sun[1] * Wt.sun;
    moon.position.copy(c).add(ambV.set(...Tm.dir));
    moon.target.position.copy(c);
    hemi.color.setHex(Tm.hemi[0]).lerp(grey, Wt.grey * 0.5);
    hemi.groundColor.setHex(Tm.hemi[1]);
    hemi.intensity = Tm.hemi[2] * Wt.hemi;
    renderer.toneMappingExposure = Tm.exp;
    scene.environmentIntensity = 0.42 * (night ? 0.35 : 1);
    AMB.lamp = Tm.lamp * (Wt.grey > 0.5 && !night ? 1.6 : 1); // a dark day turns the lamps up
    for (const l of lights) l.intensity = (l.userData.base ??= l.intensity) * AMB.lamp;
    if (REAL.shade) REAL.shade.emissiveIntensity = 0.55 * Math.min(1.2, AMB.lamp + 0.2);
    // tagged materials: windows, the sun on the floor, leaves, grass
    const seen = new Set();
    world.traverse((o) => {
      const m = o.material;
      if (!m || Array.isArray(m) || seen.has(m)) return;
      const tag = m.userData.amb ?? o.userData.amb;
      if (!tag) return;
      seen.add(m);
      if (tag === "window") m.color.setHex(Tm.win).lerp(grey, Wt.grey * 0.6);
      else if (tag === "sunpatch") m.visible = (m.opacity = Tm.patch * Wt.sun) > 0.01;
      else if (tag === "leaf") {
        const p = AMB_LEAVES[A.season];
        m.visible = !!p;
        if (p) m.color.setHex(p[m.userData.i]).lerp(new THREE.Color(0xffffff), A.weather === "snow" ? 0.45 : 0);
      } else if (tag === "grass") {
        const snow = A.weather === "snow",
          map0 = (o.userData.map0 ??= m.map);
        if ((m.map === null) !== snow) {
          m.map = snow ? null : map0;
          m.needsUpdate = true;
        }
        m.color.setHex(snow ? 0xeef2f6 : AMB_GRASS[A.season]);
        if (A.weather === "rain") m.color.multiplyScalar(0.72); // wet ground is darker and shines
        m.roughness = A.weather === "rain" ? 0.35 : 0.82;
      }
    });
    ambWeather(Wt.fx);
    ambDeco(A.festival);
    invalidate();
  }

  /** Fog distances for the view in use: a foggy day is thick at eye level, a haze from the overview's 60 units away. */
  function ambFog() {
    if (!AMB.now || !scene.fog || world?.userData.fog === undefined) return;
    const [near, far] = world.userData.fog,
      k = AMB_WEATHER[AMB.now.weather].fog;
    // a closed hall (no outdoor area) keeps clear air inside: there a foggy day shows only in the windows
    if (AMB.now.weather === "fog") [scene.fog.near, scene.fog.far] = world.userData.outdoor?.length ? (WK.on ? [1, 22] : [30, 110]) : [near, far];
    else [scene.fog.near, scene.fog.far] = [near * k, k < 1 ? far * (k + 0.25) : far];
  }
  // Rain or snow, over the map's outdoor areas only (the yard of the row of rooms; the loft has none), in one draw call.
  function ambWeather(kind) {
    if (AMB.fx && (AMB.fx.parent !== world || AMB.fx.userData.kind !== kind)) {
      AMB.fx.removeFromParent();
      AMB.fx.geometry.dispose();
      AMB.fx.material.dispose();
      AMB.fx = null;
    }
    const areas = world.userData.outdoor ?? [];
    if (!kind || AMB.fx || !areas.length) return;
    // both are short line segments: a point's size is in pixels under the overview's orthographic camera
    const rain = kind === "rain",
      N = rain ? 1400 : 1100,
      H = 7,
      seed = new Float32Array(N * 4);
    let s = 97;
    const r = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
    for (let i = 0; i < N; i++) {
      const a = areas[(r() * areas.length) | 0];
      seed.set([a.x0 + r() * (a.x1 - a.x0), r() * H, a.z0 + r() * (a.z1 - a.z0), r() * 6.28], i * 4);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(N * 6), 3).setUsage(THREE.DynamicDrawUsage));
    const fx = new THREE.LineSegments(
      geo,
      new THREE.LineBasicMaterial({ color: rain ? 0xb6c4d4 : 0xffffff, transparent: true, opacity: rain ? 0.5 : 0.95, depthWrite: false }),
    );
    fx.frustumCulled = false;
    fx.userData = { kind, seed, H, t: 0 };
    world.add(fx);
    AMB.fx = fx;
    stepWeather(0);
  }
  /** Moves the rain or snow on. Called by the render loop while it falls. */
  function stepWeather(dt) {
    const fx = AMB.fx,
      { kind, seed, H } = fx.userData,
      p = fx.geometry.attributes.position.array,
      rain = kind === "rain",
      t = (fx.userData.t += dt),
      len = rain ? 0.38 : 0.05;
    for (let i = 0, n = seed.length / 4; i < n; i++) {
      const k = seed[i * 4 + 3],
        y = (((seed[i * 4 + 1] - t * (rain ? 13 : 0.9 + (k % 1) * 0.5)) % H) + H) % H,
        x = seed[i * 4] + (rain ? 0 : Math.sin(t * 0.8 + k) * 0.25),
        z = seed[i * 4 + 2] + (rain ? 0 : Math.cos(t * 0.6 + k) * 0.2),
        j = i * 6;
      p[j] = x;
      p[j + 1] = y;
      p[j + 2] = z;
      p[j + 3] = x + (rain ? 0.03 : 0.02);
      p[j + 4] = y + len;
      p[j + 5] = z + 0.02;
    }
    fx.geometry.attributes.position.needsUpdate = true;
  }

  // One group of decorations for the festival, in free floor near the lobby. Built from shared shapes, then merged.
  function ambDeco(festival) {
    if (AMB.deco && AMB.deco.parent === world && AMB.deco.userData.festival === festival) return;
    if (AMB.deco) {
      AMB.deco.removeFromParent();
      AMB.deco.traverse((o) => {
        if (!o.userData.batch) return;
        o.geometry.dispose();
        if (!SHARED.has(o.material)) o.material.dispose(); // a merge's own copy of a material
      });
      WK.dirty = true; // the floor plan loses the old decorations
    }
    AMB.deco = null;
    if (festival === "none") return;
    const lobby = WK.zones.find((z) => z.name === "Sảnh");
    if (!lobby) return;
    const spots = ambSpots(lobby, 2);
    if (!spots.length) return;
    const deco = new THREE.Group();
    deco.userData.festival = festival;
    const make = { tet: decoTet, midautumn: decoMidAutumn, halloween: decoHalloween, christmas: decoChristmas }[festival];
    spots.forEach((p, i) => {
      const g = make(i);
      g.position.set(p.x, 0, p.z);
      g.rotation.y = Math.atan2(lobby.x0 + lobby.x1 - 2 * p.x, lobby.z0 + lobby.z1 - 2 * p.z); // facing into the lobby
      deco.add(g);
    });
    world.add(deco);
    deco.updateMatrixWorld(true);
    const groups = new Map();
    deco.traverse((o) => {
      if (!batchable(o)) return;
      const k = matKey(o.material);
      (groups.get(k) ?? groups.set(k, []).get(k)).push(o);
    });
    for (const list of groups.values()) batchInto(deco, list);
    AMB.deco = deco;
    WK.dirty = true; // the decorations are solid
  }
  /** Up to `n` points of free floor in `zone`: 1.4 inside its edges, 1.3 from furniture (a decoration is about 1.6 wide), 2.5 apart. */
  function ambSpots(zone, n) {
    if (WK.dirty) walkSolids();
    const out = [],
      clear = (x, z) =>
        x > zone.x0 + 1.4 &&
        x < zone.x1 - 1.4 &&
        z > zone.z0 + 1.4 &&
        z < zone.z1 - 1.4 &&
        !WK.solids.some((s) => x > s.x0 - 1.3 && x < s.x1 + 1.3 && z > s.z0 - 1.3 && z < s.z1 + 1.3) &&
        out.every((p) => Math.hypot(p.x - x, p.z - z) > 2.5);
    // nearest the front edge (the corridor or the door side) first, from both ends
    for (const end of [0, 1]) {
      let best = null;
      for (let z = zone.z1; z > zone.z0; z -= 0.25)
        for (let k = 0; k <= (zone.x1 - zone.x0) / 0.25; k++) {
          const x = end ? zone.x1 - k * 0.25 : zone.x0 + k * 0.25;
          if (!best && clear(x, z)) best = { x, z };
        }
      if (best) out.push(best);
      if (out.length >= n) break;
    }
    return out;
  }
  const glowMat = (key, color, emissive, k = 1) => keep(key, () => new THREE.MeshStandardMaterial({ color, emissive, emissiveIntensity: k, roughness: 0.6 }));
  /** A tree in a pot with blossom: pink peach for one spot, yellow apricot for the other. */
  function decoTet(i) {
    const g = new THREE.Group(),
      flower = glowMat(i ? "mai" : "dao", i ? 0xf5c518 : 0xf4a3c0, i ? 0x6a5000 : 0x5a2034, 0.35);
    rCyl(g, 0.3, 0.42, 0, 0, 0, stdMat(0x8a4a2e, 0.7));
    rCyl(g, 0.045, 1.2, 0, 0.42, 0, stdMat(0x3b2a20, 0.95));
    let s = 7 + i;
    const r = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
    for (let k = 0; k < 12; k++) {
      const a = r() * 6.28,
        d = 0.15 + r() * 0.45;
      rSph(g, 0.13, 0.13, 0.13, Math.cos(a) * d, 1.35 + r() * 0.6, Math.sin(a) * d, flower);
    }
    // a red lantern on a stand beside the pot, and a red envelope's worth of gold
    rCyl(g, 0.02, 1.9, 0.75, 0, 0, stdMat(0x1b1c1f, 0.5, 0.6));
    rBox(g, 0.4, 0.03, 0.03, 0.6, 1.88, 0, stdMat(0x1b1c1f, 0.5, 0.6));
    rSph(g, 0.2, 0.24, 0.2, 0.45, 1.55, 0, glowMat("lanternRed", 0xc8202a, 0xff3a2a, 0.7));
    for (const y of [1.29, 1.81]) rCyl(g, 0.09, 0.04, 0.45, y, 0, stdMat(0xd9a72e, 0.4, 0.6));
    rCyl(g, 0.012, 0.22, 0.45, 1.07, 0, stdMat(0xd9a72e, 0.4, 0.6));
    return g;
  }
  /** A star lantern on a pole and a string of round lanterns. */
  function decoMidAutumn(i) {
    const g = new THREE.Group(),
      pole = stdMat(0x5a4632, 0.9);
    if (!i) {
      rCyl(g, 0.02, 1.7, 0, 0, 0, pole);
      const star = new THREE.Shape();
      for (let k = 0; k < 10; k++) {
        const a = (k / 10) * Math.PI * 2 + Math.PI / 2,
          d = k % 2 ? 0.14 : 0.34;
        star[k ? "lineTo" : "moveTo"](Math.cos(a) * d, Math.sin(a) * d);
      }
      const geo = keep("starGeo", () => new THREE.ExtrudeGeometry(star, { depth: 0.12, bevelEnabled: false }).translate(0, 0, -0.06));
      const m = new THREE.Mesh(geo, glowMat("lanternStar", 0xd8262a, 0xff4a2a, 0.8));
      m.position.set(0, 1.95, 0);
      g.add(m);
      return g;
    }
    for (const x of [-0.9, 0.9]) rCyl(g, 0.025, 2.2, x, 0, 0, pole);
    rBox(g, 1.8, 0.015, 0.015, 0, 2.1, 0, stdMat(0x1b1c1f, 0.6));
    [0xff7a1a, 0xd8262a, 0xf5c518, 0xff7a1a, 0xd8262a].forEach((col, k) => {
      const x = -0.64 + k * 0.32;
      rCyl(g, 0.006, 0.18, x, 1.92, 0, stdMat(0x1b1c1f, 0.6));
      rSph(g, 0.1, 0.13, 0.1, x, 1.8, 0, glowMat("lanternRound" + col, col, col, 0.55));
    });
    return g;
  }
  /** Pumpkins that glow from inside, smallest in front. */
  function decoHalloween(i) {
    const g = new THREE.Group(),
      skin = glowMat("pumpkin", 0xe2701c, 0x5a1e00, 0.5),
      face = glowMat("pumpkinFace", 0x2a1200, 0xffb040, 1.4),
      stem = stdMat(0x3f5a2a, 0.8);
    for (const [x, z, k] of i
      ? [[0, 0, 0.9]]
      : [
          [0, 0, 1],
          [0.55, 0.25, 0.7],
          [-0.45, 0.35, 0.6],
        ]) {
      rSph(g, 0.32 * k, 0.24 * k, 0.32 * k, x, 0.24 * k, z, skin);
      rCyl(g, 0.03 * k, 0.12 * k, x, 0.46 * k, z, stem);
      // two eyes and a mouth, on the side that faces the room
      for (const sd of [-1, 1]) rBox(g, 0.07 * k, 0.07 * k, 0.04 * k, x + sd * 0.1 * k, 0.28 * k, z + 0.3 * k, face);
      rBox(g, 0.2 * k, 0.05 * k, 0.04 * k, x, 0.15 * k, z + 0.3 * k, face);
    }
    return g;
  }
  /** A decorated fir with a star for one spot, presents for the other. */
  function decoChristmas(i) {
    const g = new THREE.Group();
    if (i) {
      [
        [0, 0, 0.45, 0xb3202a],
        [0.5, 0.15, 0.32, 0x2f6b3a],
        [-0.35, 0.3, 0.28, 0xd9a72e],
      ].forEach(([x, z, k, col]) => {
        rBox(g, k, k * 0.8, k, x, 0, z, stdMat(col, 0.6));
        rBox(g, k + 0.01, 0.05, k * 0.2, x, k * 0.8 - 0.02, z, stdMat(0xf2efe8, 0.5));
      });
      return g;
    }
    rCyl(g, 0.08, 0.4, 0, 0, 0, stdMat(0x3b2a20, 0.95));
    const fir = stdMat(0x1f5a32, 0.85);
    for (const [y, rad, h] of [
      [0.35, 0.75, 0.9],
      [0.9, 0.58, 0.8],
      [1.4, 0.4, 0.7],
    ]) {
      const c = new THREE.Mesh(G.cone, fir);
      c.scale.set(rad, h, rad);
      c.position.set(0, y + h / 2, 0);
      g.add(c);
    }
    rSph(g, 0.1, 0.1, 0.1, 0, 2.15, 0, glowMat("xmasStar", 0xf5c518, 0xffd24a, 1.2));
    let s = 3;
    const r = () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296;
    for (let k = 0; k < 16; k++) {
      const y = 0.45 + r() * 1.45,
        rad = 0.75 * (1 - (y - 0.35) / 1.9) + 0.02,
        a = r() * 6.28,
        col = [0xff3030, 0xffd24a, 0x4aa8ff][k % 3];
      rSph(g, 0.045, 0.045, 0.045, Math.cos(a) * rad, y, Math.sin(a) * rad, glowMat("bulb" + col, col, col, 1.2));
    }
    return g;
  }

  // the clock and the calendar move "Auto" on: look once a minute
  {
    const iv = setInterval(() => {
      if (!AMB.now) return;
      const next = resolveAmbience(AMB.pick);
      if (JSON.stringify(next) === JSON.stringify(AMB.now)) return;
      applyAmbience();
      ambMenus?.();
    }, 60_000);
    cleanups.push(() => clearInterval(iv));
  }
  let ambMenus = null;

  /**
   * Hides every chibi and puts a person on its rig. Runs after each build, once the avatars are loaded.
   * Nobody looks like anybody else: each character gets an avatar of its own (26 of them: skin, hair, clothes and build
   * all differ), never the PM's, and its own height and width. Only when there are more characters than avatars does
   * one come back, and then with another build and a tint. An avatar is read the first time it is needed, one per
   * timer turn, so a rebuild never blocks on reading many at once.
   */
  function peopleApply() {
    const run = ++PPL.run,
      its = [...agents3d, ...extras()];
    PPL.total = its.length;
    peopleLoad().then(async () => {
      const pool = Object.keys(PEOPLE).filter((id) => id !== WK.pm && window.WALK.fbx[id]),
        taken = new Map(),
        names = new Map();
      for (const it of its) {
        if (run !== PPL.run || !WK.people) return; // rebuilt or switched off meanwhile
        const name = (it.data.name ?? "") + (it.data.parent ?? "") + (it.data.monitor ? "m" : ""),
          seen = names.get(name) ?? 0,
          key = name + (seen || ""), // two couriers share a name: the second is "Culi1"
          hash = (salt) => CH.hashOf(key + salt);
        names.set(name, seen + 1);
        let i = Math.floor(hash("") * pool.length) % pool.length,
          n = 0;
        while (taken.has(pool[i]) && n++ < pool.length) i = (i + 1) % pool.length;
        const id = pool[i],
          again = taken.get(id) ?? 0; // only when the characters outnumber the avatars
        taken.set(id, again + 1);
        // reading an avatar takes a while, and so does copying a few: one new avatar, or four copies, per timer turn
        if (!PPL.AV[id] || PPL.list.length % 4 === 3) await new Promise((r) => setTimeout(r));
        if (run !== PPL.run || !WK.people) return;
        const g = it.ch.g;
        for (const c of g.children) if (c !== it.vehicle) c.visible = false;
        const k = it.data.helper ? 0.94 : 1,
          p = person(id, k),
          tall = 0.95 + hash("h") * 0.1,
          wide = 0.93 + hash("w") * 0.16;
        p.sit = !it.inYard && !it.data.courier;
        p.seatY = (1 - k * tall) * 0.765; // a shorter or taller sitter is raised or lowered so the wrists stay on the desk
        for (const o of [it.ring, it.ring2]) if (o) o.visible = false; // the status ring on the floor is a chibi mark; a person's screens carry the state
        p.root.scale.set((0.01 * k * wide) / g.scale.x, (0.01 * k * tall) / g.scale.x, (0.01 * k * wide) / g.scale.x); // the rig is scaled; the person is not
        if (again) {
          const tint = new THREE.Color().setHSL(hash("t"), 0.25, 0.72);
          p.root.traverse((o) => {
            if (o.isSkinnedMesh) o.material = o.material.map((m) => Object.assign(m.clone(), { color: tint }));
          });
        }
        p.build = [tall, wide];
        g.add(p.root);
        g.getWorldPosition(v3p);
        p.x = v3p.x;
        p.z = v3p.z;
        p.late = 0;
        it.person = p;
        PPL.list.push(it);
        invalidate();
      }
    }, peopleFail);
  }
  /** The avatar file is missing: say so and go back to chibis. */
  function peopleFail() {
    PPL.ready = null;
    WK.people = false;
    store("office.people", "");
    walkToast(tr("Thiếu bộ nhân vật (office/people/)"));
    walkMapChips?.();
    build(T_CUR, false);
  }
  const v3p = new THREE.Vector3();
  /** Once per drawn frame: each person sits, walks or stands by what its rig is doing. Far people move at a third of the rate. */
  function stepPeople(dt, now) {
    const cam = WK.on ? WK.cam : camera;
    let i = 0;
    for (const it of PPL.list) {
      const p = it.person;
      if (!p) continue;
      if (it.realScreens && it.realSt !== it.status) {
        it.realSt = it.status;
        for (const [o, kind] of it.realScreens) o.material = realScreen(it.status, kind);
        if (it.realLamp) it.realLamp.material = realLamp(it.status);
      }
      i++;
      p.late += dt;
      it.ch.g.getWorldPosition(v3p);
      // The scene makes a chibi hop while it works, sway while it waits, and bob as it walks. A person does none of
      // that, on every frame, also the ones its own animation skips.
      if (!it.vehicle) it.ch.g.position.y = 0;
      it.ch.g.rotation.z = 0;
      // nearby people move every frame, the middle distance every second frame, far ones every third
      const d2 = WK.on ? v3p.distanceToSquared(cam.position) : 1e9,
        every = d2 < 64 ? 1 : d2 < 900 ? 2 : 3;
      if ((frames + i) % every) continue;
      const moved = Math.hypot(v3p.x - p.x, v3p.z - p.z) / Math.max(p.late, 1e-3);
      p.x = v3p.x;
      p.z = v3p.z;
      const walking = moved > 0.4 && !it.vehicle, // on a scooter a person stands
        sit = p.sit && moved <= 0.4 && !onTrip(it),
        turn = Math.floor(now / 15000) + i; // a seated person changes what it does every quarter of a minute
      const a = personPlay(
        p,
        walking ? "walk_neutral" : sit ? sitClip(it.status, turn) : it.status === "busy" && !it.vehicle ? "work_table" : "idle_look_around_01",
        0.6,
      );
      a.timeScale = walking ? Math.min(1.8, Math.max(0.6, moved / (1.4 * p.k))) : 1;
      const g = it.ch.g;
      p.root.position.z = sit ? -0.1 / g.scale.x : 0;
      p.root.position.y = sit ? p.seatY / g.scale.x : 0;
      p.mixer.update(p.late);
      // typing: the hands go to the keys (in over a moment, out again when the work stops) and the fingers tap
      p.type = (p.type ?? 0) + ((sit && it.status === "busy" ? 1 : 0) - (p.type ?? 0)) * Math.min(1, p.late * 3);
      p.late = 0;
      if (p.type > 0.02) personType(it, p, now / 1000 + i * 1.7);
    }
  }
  /** Chibis or people: the same data and map, built again. */
  function setPeople(on) {
    if (on === !!WK.people) return;
    const go = () => {
      WK.people = on;
      store("office.people", on ? "1" : "");
      PPL.list = [];
      walkRig = null;
      walkHolder.clear();
      build(T_CUR, false);
      if (WK.on) walkPlayer();
    };
    if (!on) return go();
    walkToast(tr("Đang tải nhân vật người thật…"));
    peopleLoad().then(go, () => {
      PPL.ready = null;
      walkToast(tr("Thiếu bộ nhân vật (office/people/)"));
      walkMapChips?.();
    });
  }
  /** The PM's own character in people mode. */
  function setPm(id) {
    if (!PEOPLE[id] || id === WK.pm) return;
    WK.pm = id;
    store("office.pm", id);
    walkRig = null;
    walkHolder.clear();
    build(T_CUR, false); // nobody else may wear the PM's character
    if (WK.on) walkPlayer();
  }

  // ---------- walk view ----------
  const WALK_V = 3.2,
    RUN_V = 7.5,
    PR = 0.38, // player radius
    REACH = 2.6;
  Object.assign(WK, {
    pos: new THREE.Vector3(),
    vel: new THREE.Vector3(),
    yaw: 0, // where the body faces
    camYaw: Math.PI, // where the camera looks: 0 is -z
    pitch: 0.3,
    dist: 6.2,
    cur: 6.2,
    speed: 0,
    phase: 0,
    keys: {},
    until: 0, // keep drawing every frame until this time (mouse look, coasting to a stop)
    solids: [],
    bounds: null,
    near: null,
    placed: false,
    fly: false, // free fly: the camera leaves the body and passes through everything
    flyPos: new THREE.Vector3(),
    y: 0, // the height of the floor under the player: 0, a deck, or part of the way up the stairs
    pinned: 0, // seconds a movement key has been held without moving
    next: -1,
  });
  const walkMoving = () =>
    WK.keys.w ||
    WK.keys.a ||
    WK.keys.s ||
    WK.keys.d ||
    WK.keys.arrowup ||
    WK.keys.arrowdown ||
    WK.keys.arrowleft ||
    WK.keys.arrowright ||
    (WK.fly && (WK.keys[" "] || WK.keys.c));
  WK.live = () => WK.on && (walkMoving() || performance.now() < WK.until);
  const walkWake = (ms = 400) => {
    WK.until = performance.now() + ms;
    invalidate();
  };

  // Quality steps down by itself (spec 7.3). Level 1 draws at device pixel ratio 1; level 2 also draws walk view at 30
  // frames per second. Down after one second of long frames; up again after `wait` of short work, and the wait doubles
  // each time a step up is undone at once, so a slow machine settles instead of flickering between levels.
  Object.assign(WK.q, { ema: 16, work: 2, slow: 0, calm: 0, last: 0, wait: 20000, upAt: -1e9 });
  function walkSetQuality(level) {
    const q = WK.q;
    if (level < q.level) q.upAt = performance.now();
    else if (performance.now() - q.upAt < 10000) q.wait = Math.min(q.wait * 2, 300000); // the step up did not hold
    q.level = level;
    q.slow = q.calm = 0;
    q.ema = 16;
    q.work = Math.min(q.work, 6);
    renderer.setPixelRatio(level >= 1 ? 1 : Math.min(devicePixelRatio, 2));
    if (WK.people) moon.castShadow = level < 1;
    resize();
    walkUi.dataset.q = level || "";
  }
  /** Once per drawn frame in walk view: `work` is the time this frame's script took. */
  function walkQuality(now, work) {
    const q = WK.q,
      gap = now - q.last;
    q.last = now;
    if (!WK.live() || gap > 250) return; // not drawing continuously, or the tab was away
    q.ema += (gap - q.ema) * 0.1;
    q.work += (work - q.work) * 0.1; // averaged: one long frame (a collection, a label layout) is not a slow machine
    // long frames while uncapped, or script that alone eats most of a frame
    q.slow = (q.level < 2 && q.ema > 24) || q.work > 14 ? q.slow + gap : 0;
    q.calm = q.work < 6 && (q.level === 2 || q.ema < 19) ? q.calm + gap : 0;
    if (q.slow > 1000 && q.level < 2) walkSetQuality(q.level + 1);
    else if (q.calm > q.wait && q.level > 0) walkSetQuality(q.level - 1);
  }

  // The player: one fixed chibi, never an agent's look. ponytail: reuses the scene's chibi style; a reserved skin comes with the skin work.
  const walkHolder = new THREE.Group();
  let walkRig = null;
  function walkPlayer() {
    if (walkRig) return;
    const shadow = M(G.disc, glow(0x000000, { transparent: true, opacity: 0.28, depthWrite: false }), [0, 0.02, 0], [0.55, 0.55, 1], [-Math.PI / 2, 0, 0]);
    const tag = label("Bạn · PM", { kind: "staff", size: 0.3, color: "#14110f", plate: "#ffd9a8", edge: "#ffd9a8" });
    if (WK.people) {
      if (!PPL.loaded)
        return void peopleLoad().then(
          () => WK.on && WK.people && walkPlayer(),
          () => {},
        );
      WK.pm ??= PEOPLE[store("office.pm")] ? store("office.pm") : "Business_Male_07";
      const p = person(WK.pm);
      for (const n of ["idle_neutral_01", "walk_neutral", "run_neutral"]) {
        p.act[n] = p.mixer.clipAction(personClip(n, p.restY));
        p.act[n].play();
        p.act[n].setEffectiveWeight(n === "idle_neutral_01" ? 1 : 0);
      }
      p.cur = "idle_neutral_01";
      walkRig = { g: p.root, human: p };
      shadow.scale.set(0.4, 0.4, 1);
      tag.position.set(0, 2.05, 0);
      walkHolder.add(p.root, shadow, tag);
      return;
    }
    walkRig = CH.makeChibi(+ctype.value || 0, "school", 0.58);
    walkRig.g.scale.setScalar(1.15);
    walkRig.rest = walkRig.arms.map((a) => a.rotation.x);
    tag.position.set(0, 2.25, 0);
    walkHolder.add(walkRig.g, shadow, tag);
    walkHolder.updateMatrixWorld(true);
    if (!location.hash.includes("nobatch")) {
      const groups = [];
      batchChibiGroups(walkRig, groups);
      for (const g of groups) batchInto(g.parent, g.list);
    }
  }

  /** Floor plan from the world itself: every mesh that stands on the floor is a rectangle; high ones also stop the camera. */
  function walkSolids() {
    WK.dirty = false;
    world.updateMatrixWorld(true);
    const skip = new Set();
    for (const it of [...agents3d, ...extras()]) skip.add(it.hud).add(it.ch?.g); // characters move: they are circles, read each frame
    const out = [],
      outUp = [],
      up = WK.lay?.deck?.y ?? null,
      b = new THREE.Box3();
    (function walk(o) {
      if (skip.has(o) || !o.visible) return;
      if (o.isMesh) {
        b.setFromObject(o);
        const h = b.max.y - b.min.y,
          w = b.max.x - b.min.x,
          d = b.max.z - b.min.z,
          m = o.material;
        const faint = m && m.transparent && m.opacity < 0.3 && h < 1.5; // light cones and glows; glass walls are high and stay solid
        const floor = w > 6 && d > 3 && h < 0.6;
        if (!o.userData.batch && !o.userData.walk && h >= 0.25 && !faint && !floor) {
          if (b.min.y < 1.3 && b.max.y > 0.12) out.push({ x0: b.min.x, z0: b.min.z, x1: b.max.x, z1: b.max.z, tall: b.max.y > 2 });
          // the same test one floor up, for a map with a deck
          if (up !== null && b.min.y < up + 1.3 && b.max.y > up + 0.12)
            outUp.push({ x0: b.min.x, z0: b.min.z, x1: b.max.x, z1: b.max.z, tall: b.max.y > up + 2 });
        }
      }
      for (const c of o.children) walk(c);
    })(world);
    WK.solids = out;
    WK.solidsUp = outUp;
    b.setFromObject(world);
    WK.bounds = { x0: b.min.x + 0.5, z0: b.min.z + 0.5, x1: b.max.x - 0.5, z1: b.max.z - 0.5 };
    walkMapStatic();
  }
  /** The obstacles of the floor the player is on (or of the given one). */
  const walkFloor = (upstairs = WK.lay?.deck && WK.y > WK.lay.deck.y / 2) => (upstairs ? WK.solidsUp : WK.solids);
  /**
   * The height of the floor at (x, z) for someone now at height `cur`, or null where there is nothing to stand on within
   * a step up or down: the edge of a deck, the side of the stairs. Under the low end of the stairs there is no headroom.
   */
  function walkHeight(x, z, cur) {
    const L = WK.lay ?? {},
      inside = (r) => r && x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1,
      ramp = inside(L.stairs) ? L.stairs.y0 + ((L.stairs.y1 - L.stairs.y0) * (x - L.stairs.x0)) / (L.stairs.x1 - L.stairs.x0) : null;
    let best = null;
    for (const h of [0, inside(L.deck) ? L.deck.y : null, ramp]) if (h !== null && Math.abs(h - cur) <= 0.5 && (best === null || h > best)) best = h;
    if (best === 0 && ramp !== null && ramp > 0.5 && ramp < 2.0) return null;
    return best;
  }
  const walkHits = (p, s, r) => {
    const cx = Math.max(s.x0, Math.min(p.x, s.x1)),
      cz = Math.max(s.z0, Math.min(p.z, s.z1));
    return (p.x - cx) ** 2 + (p.z - cz) ** 2 < (r - 0.01) ** 2;
  };
  const walkPeople = []; // {x, z, r} of every other character, refreshed each step
  const v3w = new THREE.Vector3();
  function walkReadPeople() {
    walkPeople.length = 0;
    for (const it of [...agents3d, ...extras()]) {
      if (!it.ch?.g) continue;
      it.ch.g.getWorldPosition(v3w);
      walkPeople.push({ x: v3w.x, y: v3w.y, z: v3w.z, r: 0.32 * (it.ch.g.scale.x / 1.15) });
    }
  }
  /** Pushes the player's circle out of every solid and every character. A step that would end inside one is undone. */
  function walkCollide(p, from) {
    const solids = walkFloor();
    for (let k = 0; k < 4; k++) {
      for (const s of solids) {
        const cx = Math.max(s.x0, Math.min(p.x, s.x1)),
          cz = Math.max(s.z0, Math.min(p.z, s.z1));
        const dx = p.x - cx,
          dz = p.z - cz,
          d2 = dx * dx + dz * dz;
        if (d2 >= PR * PR) continue;
        if (d2 > 1e-8) {
          const d = Math.sqrt(d2);
          p.x = cx + (dx / d) * PR;
          p.z = cz + (dz / d) * PR;
        } else {
          const l = p.x - s.x0,
            r = s.x1 - p.x,
            t = p.z - s.z0,
            bt = s.z1 - p.z,
            m = Math.min(l, r, t, bt);
          if (m === l) p.x = s.x0 - PR;
          else if (m === r) p.x = s.x1 + PR;
          else if (m === t) p.z = s.z0 - PR;
          else p.z = s.z1 + PR;
        }
      }
      for (const c of walkPeople) {
        if (Math.abs(c.y - WK.y) > 1.2) continue; // on another floor
        const dx = p.x - c.x,
          dz = p.z - c.z,
          d = Math.hypot(dx, dz),
          min = PR + c.r;
        if (d >= min) continue;
        if (d > 1e-4) {
          p.x = c.x + (dx / d) * min;
          p.z = c.z + (dz / d) * min;
        } else p.x += min;
      }
    }
    const B = WK.bounds;
    p.x = Math.max(B.x0, Math.min(B.x1, p.x));
    p.z = Math.max(B.z0, Math.min(B.z1, p.z));
    if (from && solids.some((s) => walkHits(p, s, PR))) {
      p.x = from.x;
      p.z = from.z;
    }
  }
  /** How far along a→b (0..1) the camera can go before a high solid. */
  function walkSight(ax, az, bx, bz) {
    let best = 1;
    const dx = bx - ax,
      dz = bz - az,
      pad = 0.25;
    for (const s of walkFloor()) {
      if (!s.tall) continue;
      const x0 = s.x0 - pad,
        x1 = s.x1 + pad,
        z0 = s.z0 - pad,
        z1 = s.z1 + pad;
      if (ax > x0 && ax < x1 && az > z0 && az < z1) continue;
      let t0 = 0,
        t1 = 1;
      if (Math.abs(dx) < 1e-9) {
        if (ax < x0 || ax > x1) continue;
      } else {
        const a = (x0 - ax) / dx,
          c = (x1 - ax) / dx;
        t0 = Math.max(t0, Math.min(a, c));
        t1 = Math.min(t1, Math.max(a, c));
      }
      if (Math.abs(dz) < 1e-9) {
        if (az < z0 || az > z1) continue;
      } else {
        const a = (z0 - az) / dz,
          c = (z1 - az) / dz;
        t0 = Math.max(t0, Math.min(a, c));
        t1 = Math.min(t1, Math.max(a, c));
      }
      if (t0 <= t1 && t0 < best) best = t0;
    }
    return best;
  }

  /** The free spot nearest to (x, z) where the player's circle fits, or null when there is none within 6 units. */
  function walkFree(x, z, upstairs = false) {
    const B = WK.bounds,
      p = { x, z },
      solids = walkFloor(upstairs),
      y = upstairs ? WK.lay.deck.y : 0;
    const ok = () =>
      p.x >= B.x0 &&
      p.x <= B.x1 &&
      p.z >= B.z0 &&
      p.z <= B.z1 &&
      walkHeight(p.x, p.z, y) === y &&
      !solids.some((s) => walkHits(p, s, PR + 0.03)) &&
      !walkPeople.some((c) => Math.abs(c.y - y) < 1.2 && Math.hypot(p.x - c.x, p.z - c.z) < PR + c.r);
    if (ok()) return p;
    for (let r = 0.4; r <= 6; r += 0.4)
      for (let a = 0; a < 16; a++) {
        p.x = x + Math.cos(a * 0.3927) * r;
        p.z = z + Math.sin(a * 0.3927) * r;
        if (ok()) return p;
      }
    return null;
  }
  const v3y = new THREE.Vector3();
  /** A walking agent never ends a step inside the player: it is put back on the player's edge, so it slides round. */
  function walkYield(it, ch) {
    if (WK.fly || WK.y > 1.2) return;
    ch.getWorldPosition(v3y);
    const dx = v3y.x - WK.pos.x,
      dz = v3y.z - WK.pos.z,
      d = Math.hypot(dx, dz),
      min = (PR + 0.34) * (WK.pinned > 1 ? 1.8 : 1); // a player held in place for a second gets more room
    if (d >= min) return;
    const nx = d > 1e-3 ? dx / d : 1,
      nz = d > 1e-3 ? dz / d : 0;
    v3y.x = WK.pos.x + nx * min - nz * 0.02; // the small sideways part gets a head-on agent moving round
    v3y.z = WK.pos.z + nz * min + nx * 0.02;
    it.group.worldToLocal(v3y);
    ch.position.x = v3y.x;
    ch.position.z = v3y.z;
  }
  /** Free fly: the camera moves where it looks, through everything, inside the map's fly bounds. The body stays put. */
  function walkFlyStep(dt) {
    const K = WK.keys,
      cp = Math.cos(WK.pitch),
      sp = Math.sin(WK.pitch),
      B = WK.bounds;
    wFwd.set(-Math.sin(WK.camYaw) * cp, -sp, -Math.cos(WK.camYaw) * cp);
    wRight.set(Math.cos(WK.camYaw), 0, -Math.sin(WK.camYaw));
    const ix = (K.d || K.arrowright ? 1 : 0) - (K.a || K.arrowleft ? 1 : 0),
      iz = (K.w || K.arrowup ? 1 : 0) - (K.s || K.arrowdown ? 1 : 0),
      iy = (K[" "] ? 1 : 0) - (K.c ? 1 : 0);
    wWant.set(0, iy, 0).addScaledVector(wFwd, iz).addScaledVector(wRight, ix);
    if (wWant.lengthSq() > 0) wWant.normalize().multiplyScalar(K.shift ? 26 : 10);
    WK.vel.lerp(wWant, 1 - Math.exp(-dt * 8));
    WK.flyPos.addScaledVector(WK.vel, dt);
    WK.flyPos.x = Math.max(B.x0 - 8, Math.min(B.x1 + 8, WK.flyPos.x));
    WK.flyPos.z = Math.max(B.z0 - 8, Math.min(B.z1 + 8, WK.flyPos.z));
    WK.flyPos.y = Math.max(0.8, Math.min(32, WK.flyPos.y));
    if (WK.vel.lengthSq() > 0.01) WK.until = Math.max(WK.until, performance.now() + 250);
    WK.cam.position.copy(WK.flyPos);
    WK.cam.lookAt(WK.flyPos.x + wFwd.x, WK.flyPos.y + wFwd.y, WK.flyPos.z + wFwd.z);
    needs = true;
    walkNear();
    walkMap();
  }
  function walkFly(on) {
    if (on === WK.fly || !WK.on) return;
    WK.vel.set(0, 0, 0);
    if (on) {
      WK.fly = true;
      WK.flyPos.copy(WK.cam.position); // take off from where the camera is: no jump
      if (walkRig) walkRig.g.visible = true;
    } else {
      // land on the floor under the camera; where there is none, at the nearest checkpoint
      const D = WK.lay?.deck,
        upstairs = !!D && WK.flyPos.y > D.y && WK.flyPos.x >= D.x0 && WK.flyPos.x <= D.x1 && WK.flyPos.z >= D.z0 && WK.flyPos.z <= D.z1,
        to = walkFree(WK.flyPos.x, WK.flyPos.z, upstairs);
      if (to) walkGo(to.x, to.z, null, upstairs ? D.y : 0);
      else {
        const c = walkNearestCheckpoint(WK.flyPos.x, WK.flyPos.z);
        walkGo(c.x, c.z);
      }
    }
    walkUi.dataset.fly = WK.fly ? "on" : "";
    walkWake();
  }

  const wFwd = new THREE.Vector3(),
    wRight = new THREE.Vector3(),
    wWant = new THREE.Vector3(),
    wPivot = new THREE.Vector3(),
    wFrom = { x: 0, z: 0 };
  function stepWalk(dt, now) {
    const rebuilt = WK.dirty;
    if (rebuilt) walkSolids();
    walkReadPeople();
    if (rebuilt && (walkFloor().some((s) => walkHits(WK.pos, s, PR)) || walkHeight(WK.pos.x, WK.pos.z, WK.y) === null)) {
      // the world was rebuilt under the player (an agent came or went): step to the nearest free spot, on the ground
      const to = walkFree(WK.pos.x, WK.pos.z) ?? walkNearestCheckpoint(WK.pos.x, WK.pos.z);
      WK.pos.set(to.x, 0, to.z);
      WK.y = 0;
    }
    if (WK.fly) return walkFlyStep(dt);
    const K = WK.keys;
    wFwd.set(-Math.sin(WK.camYaw), 0, -Math.cos(WK.camYaw));
    wRight.set(Math.cos(WK.camYaw), 0, -Math.sin(WK.camYaw));
    const ix = (K.d || K.arrowright ? 1 : 0) - (K.a || K.arrowleft ? 1 : 0),
      iz = (K.w || K.arrowup ? 1 : 0) - (K.s || K.arrowdown ? 1 : 0);
    const moving = ix || iz,
      run = moving && K.shift;
    wWant.set(0, 0, 0);
    if (moving)
      wWant
        .addScaledVector(wFwd, iz)
        .addScaledVector(wRight, ix)
        .normalize()
        .multiplyScalar((run ? RUN_V : WALK_V) * (WK.people ? 0.58 : 1)); // a person's stride, not a chibi's
    WK.vel.lerp(wWant, 1 - Math.exp(-dt * (moving ? 9 : 13)));
    wFrom.x = WK.pos.x;
    wFrom.z = WK.pos.z;
    WK.pos.addScaledVector(WK.vel, dt);
    walkCollide(WK.pos, wFrom);
    const floorY = walkHeight(WK.pos.x, WK.pos.z, WK.y);
    if (floorY === null) {
      // nothing to stand on there (the edge of the deck, the side of the stairs): stay
      WK.pos.x = wFrom.x;
      WK.pos.z = wFrom.z;
    } else WK.y += (floorY - WK.y) * Math.min(1, dt * 16);
    WK.speed = Math.hypot(WK.pos.x - wFrom.x, WK.pos.z - wFrom.z) / Math.max(dt, 1e-4);
    WK.pinned = moving && WK.speed < 0.2 ? WK.pinned + dt : 0;
    if (moving) {
      let d = Math.atan2(wWant.x, wWant.z) - WK.yaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      WK.yaw += d * (1 - Math.exp(-dt * 12));
    }
    if (moving || WK.speed > 0.05) WK.until = Math.max(WK.until, performance.now() + 250); // coast to a stop, then rest
    walkHolder.position.set(WK.pos.x, WK.y, WK.pos.z);
    walkHolder.rotation.y = WK.yaw;
    const rig = walkRig;
    if (rig?.human) {
      // a person: idle, walk and run clips, cross-faded by speed, played at the speed the feet really move
      const p = rig.human,
        want = WK.speed < 0.25 ? "idle_neutral_01" : WK.speed > 3.1 ? "run_neutral" : "walk_neutral";
      if (want !== p.cur) {
        p.act[want].enabled = true;
        p.act[want].setEffectiveWeight(1);
        p.act[want].time = want === "idle_neutral_01" ? 0 : p.act[p.cur].time;
        p.act[p.cur].crossFadeTo(p.act[want], 0.22, false);
        p.cur = want;
      }
      p.act.walk_neutral.timeScale = Math.min(1.5, Math.max(0.55, WK.speed / window.WALK.clips.walk_neutral.speed));
      p.act.run_neutral.timeScale = Math.min(1.5, Math.max(0.7, WK.speed / window.WALK.clips.run_neutral.speed));
      p.mixer.update(dt);
    } else if (rig) {
      // chibis have no legs: a walk is a bob, a waddle, a lean and an arm swing
      const k = Math.min(1, WK.speed / RUN_V),
        go = WK.speed > 0.25 ? 1 : 0;
      WK.phase += dt * (7 + 9 * k) * go;
      const sw = go ? Math.sin(WK.phase) : 0;
      rig.g.position.y = go ? Math.abs(Math.sin(WK.phase)) * (0.05 + 0.08 * k) : Math.sin(now / 600) * 0.008;
      rig.g.rotation.z = sw * 0.05;
      rig.body.rotation.x += ((go ? 0.07 + 0.2 * k : 0) - rig.body.rotation.x) * Math.min(1, dt * 10);
      rig.head.rotation.z = -sw * 0.04;
      rig.arms.forEach((a, i) => (a.rotation.x = rig.rest[i] + (i ? -1 : 1) * sw * (0.55 + 0.5 * k)));
    }
    // camera: over the right shoulder, pulled in by high solids
    const sh = WK.people ? 0.45 : 0.8,
      side = sh * walkSight(WK.pos.x, WK.pos.z, WK.pos.x + wRight.x * sh, WK.pos.z + wRight.z * sh);
    wPivot.copy(WK.pos).addScaledVector(wRight, side);
    wPivot.y = WK.y + (WK.people ? 1.55 : 2.0);
    const cp = Math.cos(WK.pitch),
      sp = Math.sin(WK.pitch);
    const far = WK.dist * (WK.people ? 0.62 : 1); // a person is smaller on screen than a chibi: the camera sits closer
    let allow = far * walkSight(wPivot.x, wPivot.z, wPivot.x - wFwd.x * cp * far, wPivot.z - wFwd.z * cp * far) - 0.05;
    if (sp < 0) allow = Math.min(allow, (wPivot.y - WK.y - 0.3) / -sp);
    else if (sp > 0 && WK.lay?.ceiling) allow = Math.min(allow, (WK.lay.ceiling - 0.4 - wPivot.y) / sp);
    allow = Math.max(0.4, allow);
    WK.cur = WK.cur > allow ? allow : WK.cur + (allow - WK.cur) * (1 - Math.exp(-dt * 5));
    WK.cam.position.set(wPivot.x - wFwd.x * cp * WK.cur, wPivot.y + sp * WK.cur, wPivot.z - wFwd.z * cp * WK.cur);
    WK.cam.lookAt(wPivot.x + wFwd.x * 4, wPivot.y - sp * 4, wPivot.z + wFwd.z * 4);
    if (walkRig) walkRig.g.visible = WK.cur > (WK.people ? 0.8 : 1.4);
    needs = true; // labels and pins follow the camera
    walkNear();
    walkMap();
  }

  // Talking: the nearest agent or monitor within reach, opened with E through the cards the overview already has.
  function walkNear() {
    const me = WK.fly ? WK.flyPos : WK.pos;
    let best = WK.fly ? REACH * 2 : REACH, // from the air the reach is wider
      hit = null;
    for (const o of pickable) {
      const d = o.userData.agent ?? o.userData.monitor;
      if (!d) continue;
      o.getWorldPosition(v3w);
      if (!WK.fly && Math.abs(v3w.y - 1 - WK.y) > 1.8) continue; // someone on another floor: go up the stairs first
      const dist = Math.hypot(v3w.x - me.x, v3w.z - me.z);
      if (dist < best) {
        best = dist;
        hit = o;
      }
    }
    WK.near = hit;
    const open = selected || monOpen;
    walkPrompt.style.display = hit && !open ? "block" : "none";
    if (hit && !open) {
      const a = hit.userData.agent,
        name = a ? (a.data?.name ?? "") : (hit.userData.monitor.data?.name ?? hit.userData.monitor.name ?? "monitor");
      if (walkPrompt.dataset.for !== name) {
        walkPrompt.dataset.for = name;
        walkPrompt.innerHTML = `<kbd>E</kbd> ${tr(a ? "Nói chuyện với" : "Xem")} <b>${esc(name)}</b>`;
      }
    }
    if (selected?.ch?.g && !selected.inYard) {
      selected.ch.g.getWorldPosition(v3w);
      if (Math.hypot(v3w.x - me.x, v3w.z - me.z) > (WK.fly ? REACH * 2 : REACH) + 2.5) showCard(null); // walked away
    }
  }
  function walkTalk() {
    if (selected || monOpen) {
      showCard(null);
      showMon(null);
      return;
    }
    const o = WK.near;
    if (!o) return;
    if (document.pointerLockElement === canvas) document.exitPointerLock();
    if (o.userData.monitor) showMon(o.userData.monitor);
    else showCard(o.userData.agent);
  }

  /** The map's checkpoints: the PM room first, then every room the overview already lists. */
  function walkCheckpoints() {
    WK.pmRoom.updateMatrixWorld(true);
    const pm = WK.pmRoom.localToWorld((WK.pmSpawn ?? new THREE.Vector3(0.1, 0, 1.35)).clone());
    return [{ name: tr("Phòng PM"), x: pm.x, z: pm.z }, ...roomCenters.map((r) => ({ name: tr(r.name), x: r.pos.x, z: r.pos.z }))];
  }
  function walkNearestCheckpoint(x, z) {
    let best = null,
      bd = 1e9;
    for (const c of walkCheckpoints()) {
      const d = Math.hypot(c.x - x, c.z - z);
      if (d < bd) {
        bd = d;
        best = c;
      }
    }
    return walkFree(best.x, best.z) ?? best;
  }
  /** Teleports the player to (x, z), facing `look` when given. A short fade, or a cut with reduced motion. Ends free fly. */
  function walkGo(x, z, look, y = 0) {
    const land = () => {
      WK.fly = false;
      walkUi.dataset.fly = "";
      WK.pos.set(x, 0, z);
      WK.y = y;
      WK.vel.set(0, 0, 0);
      if (look) {
        WK.yaw = Math.atan2(look.x - x, look.z - z);
        WK.camYaw = Math.atan2(-(look.x - x), -(look.z - z));
      }
      WK.pitch = Math.max(-0.35, Math.min(1.2, WK.pitch)); // back inside the walking range after a flight
      WK.cur = WK.dist;
      walkFadeEl.style.opacity = 0;
      walkWake(600);
    };
    if (reduced) return land();
    walkFadeEl.style.opacity = 1;
    later(land, 130);
  }
  function walkToCheckpoint(i) {
    const c = walkCheckpoints()[i];
    if (!c) return;
    // a checkpoint on a deck (the loft's Monitor mezzanine) is reached upstairs
    const D = WK.lay?.deck,
      upstairs = !!D && c.x >= D.x0 && c.x <= D.x1 && c.z >= D.z0 && c.z <= D.z1,
      to = walkFree(c.x, c.z, upstairs) ?? (upstairs ? null : c);
    if (to) walkGo(to.x, to.z, null, upstairs ? D.y : 0);
    else {
      const g = walkFree(c.x, c.z) ?? c;
      walkGo(g.x, g.z);
    }
    walkList(false);
  }
  /** Next to an agent, facing it. */
  function walkToAgent(it) {
    it.ch.g.getWorldPosition(v3w);
    const a = { x: v3w.x, z: v3w.z },
      upstairs = !!WK.lay?.deck && v3w.y > WK.lay.deck.y - 0.5,
      to = walkFree(a.x + 1.5, a.z + 0.4, upstairs) ?? walkFree(a.x, a.z + 1.8, upstairs) ?? walkFree(a.x, a.z) ?? a;
    walkGo(to.x, to.z, a, upstairs && walkHeight(to.x, to.z, WK.lay.deck.y) === WK.lay.deck.y ? WK.lay.deck.y : 0);
  }
  /** The next agent that needs the user (waiting or stuck), in the order the scene lists them. */
  function walkNext() {
    const need = agents3d.filter((it) => !it.data.helper && (it.status === "waiting" || it.status === "stuck"));
    if (!need.length) return walkToast(tr("Không có agent nào đang chờ bạn"));
    WK.next = (WK.next + 1) % need.length;
    walkToAgent(need[WK.next]);
    walkToast(`${need[WK.next].data.name} · ${WK.next + 1}/${need.length}`);
  }
  function walkToast(text) {
    walkToastEl.textContent = text;
    walkToastEl.style.display = "block";
    clearTimeout(walkToastEl._t);
    walkToastEl._t = setTimeout(() => (walkToastEl.style.display = "none"), 1800);
  }
  function walkList(on = walkListEl.style.display === "none") {
    walkListEl.style.display = on ? "block" : "none";
    if (!on) return;
    if (document.pointerLockElement === canvas) document.exitPointerLock();
    walkListEl.innerHTML =
      "<b>Checkpoint</b>" +
      walkCheckpoints()
        .map((c, i) => `<button data-i="${i}"><kbd>${i + 1}</kbd> ${esc(c.name)}</button>`)
        .join("");
    walkListEl.querySelectorAll("button").forEach((b) => (b.onclick = () => walkToCheckpoint(+b.dataset.i)));
  }

  // HUD of walk view: prompt, hint, minimap. Built once, shown only in walk view.
  const walkUi = document.createElement("div");
  walkUi.id = "of-walkui";
  walkUi.innerHTML = `<style>
    /* the left rail gets a panel of its own: over a bright scene (walk view, a light map) bare chips cannot be read */
    .office-root #of-hud { box-sizing: content-box; top: 8px; left: 8px; bottom: auto; max-height: calc(100% - 38px); padding: 10px; z-index: 4;
      background: color-mix(in srgb, var(--card, #16131c) 95%, transparent); border: 1px solid color-mix(in srgb, var(--text, #fff) 12%, transparent);
      border-radius: 12px; backdrop-filter: none; -webkit-backdrop-filter: none; } /* a backdrop-filter (the app's rail has one) would turn the rail into the frame of its fixed menus and clip them */
    /* a menu of the rail flies out beside it (dropFly places it): inside the rail it was clipped, and in place it made
       the rail long. The rail must not shrink its own items, or a long rail squeezes its buttons flat. */
    .office-root #of-hud { overflow-x: hidden; }
    .office-root #of-hud > * { flex-shrink: 0; }
    .office-root #of-hud .dd-menu { position: fixed; min-width: 220px; }
    #of-walkui { position: absolute; inset: 0; pointer-events: none; display: none; font: 13px/1.4 system-ui, sans-serif; color: var(--text, #eee); z-index: 3; }
    #of-walkui .plate { position: absolute; background: color-mix(in srgb, var(--card, #16131c) 86%, transparent); border: 1px solid color-mix(in srgb, var(--text, #fff) 16%, transparent); border-radius: 10px; padding: 7px 12px; }
    #of-walkui kbd { display: inline-block; min-width: 16px; padding: 0 5px; margin: 0 1px; text-align: center; font: 600 11px/18px ui-monospace, Menlo, monospace; color: #1a1512; background: #e9dfd2; border-radius: 4px; }
    #of-walkprompt { left: 50%; bottom: 17%; transform: translateX(-50%); font-size: 14px; white-space: nowrap; display: none; }
    #of-walkhint { left: 50%; bottom: 12px; transform: translateX(-50%); white-space: nowrap; }
    #of-walkmapbox { right: 12px; top: 12px; padding: 6px; pointer-events: auto; cursor: pointer; }
    #of-walktoast { left: 50%; top: 14px; transform: translateX(-50%); display: none; white-space: nowrap; }
    #of-walklist { left: 50%; top: 22%; transform: translateX(-50%); pointer-events: auto; padding: 10px 12px; min-width: 190px; }
    #of-walklist b { display: block; margin-bottom: 6px; }
    #of-walklist button { display: block; width: 100%; text-align: left; margin: 2px 0; padding: 5px 6px; color: inherit; background: none; border: 0; border-radius: 6px; font: inherit; cursor: pointer; }
    #of-walklist button:hover, #of-walklist button:focus-visible { background: color-mix(in srgb, var(--acc, #88f) 25%, transparent); }
    #of-walkfade { position: absolute; inset: 0; background: #000; opacity: 0; transition: opacity 0.12s linear; }
    #of-walkui[data-fly="on"] #of-walkzone::after { content: " · ${tr("bay tự do")}"; color: var(--acc, #9af); }
    #of-walkui[data-q="1"] #of-walkzone::before { content: "${tr("nét giảm")} · "; opacity: 0.7; }
    #of-walkui[data-q="2"] #of-walkzone::before { content: "${tr("nét giảm, 30 fps")} · "; opacity: 0.7; }
    #of-walkmap { display: block; width: 440px; height: 106px; }
    #of-walkzone { margin-top: 3px; font-size: 12px; opacity: 0.85; }
  </style>
  <div class="plate" id="of-walkmapbox"><canvas id="of-walkmap" width="880" height="212"></canvas><div id="of-walkzone"></div></div>
  <div id="of-walkfade"></div>
  <div class="plate" id="of-walkprompt"></div>
  <div class="plate" id="of-walktoast" role="status"></div>
  <div class="plate" id="of-walklist" style="display:none"></div>
  <div class="plate" id="of-walkhint"><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd> ${tr("đi")} · <kbd>Shift</kbd> ${tr("chạy")} · <kbd>${tr("chuột")}</kbd> ${tr("nhìn (bấm vào cảnh)")} · <kbd>${tr("cuộn")}</kbd> ${tr("gần/xa")} · <kbd>E</kbd> ${tr("nói chuyện")} · <kbd>F</kbd> ${tr("bay")} (<kbd>Space</kbd>/<kbd>C</kbd> ${tr("lên xuống")}) · <kbd>T</kbd> <kbd>1</kbd>–<kbd>9</kbd> checkpoint · <kbd>N</kbd> ${tr("agent đang chờ")} · <kbd>M</kbd> ${tr("bản đồ")} · <kbd>Shift</kbd>+<kbd>Tab</kbd> ${tr("toàn cảnh")}</div>`;
  canvas.parentElement.append(walkUi);
  cleanups.push(() => walkUi.remove());
  const walkFadeEl = walkUi.querySelector("#of-walkfade"),
    walkToastEl = walkUi.querySelector("#of-walktoast"),
    walkListEl = walkUi.querySelector("#of-walklist"),
    walkPrompt = walkUi.querySelector("#of-walkprompt"),
    walkMapEl = walkUi.querySelector("#of-walkmap"),
    walkZone = walkUi.querySelector("#of-walkzone"),
    mapCtx = walkMapEl.getContext("2d"),
    mapBase = document.createElement("canvas");
  let mapK = 1,
    mapFrame = 0;
  /** The part of the minimap that only changes with the world: floor, solids, room names. */
  function walkMapStatic() {
    const B = WK.bounds,
      w = (mapBase.width = walkMapEl.width),
      h = (mapBase.height = walkMapEl.height),
      g = mapBase.getContext("2d");
    mapK = Math.min(w / (B.x1 - B.x0 + 1), h / (B.z1 - B.z0 + 1));
    g.fillStyle = "#1b1722";
    g.fillRect(0, 0, w, h);
    g.fillStyle = "#3a3346";
    for (const s of WK.solids)
      g.fillRect((s.x0 - B.x0 + 0.5) * mapK, (s.z0 - B.z0 + 0.5) * mapK, Math.max(1, (s.x1 - s.x0) * mapK), Math.max(1, (s.z1 - s.z0) * mapK));
    g.font = "600 17px system-ui, sans-serif";
    g.textAlign = "center";
    g.fillStyle = "#ffffffb0";
    for (const r of roomCenters) g.fillText(tr(r.name), (r.pos.x - B.x0 + 0.5) * mapK, (r.pos.z - B.z0 + 0.5) * mapK + 6);
    g.font = "700 13px system-ui, sans-serif";
    walkCheckpoints().forEach((c, i) => {
      const x = (c.x - B.x0 + 0.5) * mapK,
        y = (c.z - B.z0 + 0.5) * mapK - 16;
      g.fillStyle = "#ffd9a8";
      g.fillRect(x - 8, y - 8, 16, 16);
      g.fillStyle = "#14110f";
      g.fillText(String(i + 1), x, y + 5);
    });
  }
  walkUi.querySelector("#of-walkmapbox").addEventListener("click", (e) => {
    // A click on the minimap teleports next to the nearest agent or checkpoint, whichever is closer to the click.
    const r = walkMapEl.getBoundingClientRect(),
      B = WK.bounds,
      x = (((e.clientX - r.left) / r.width) * walkMapEl.width) / mapK + B.x0 - 0.5,
      z = (((e.clientY - r.top) / r.height) * walkMapEl.height) / mapK + B.z0 - 0.5;
    let best = 6,
      go = null;
    for (const it of agents3d) {
      it.ch.g.getWorldPosition(v3w);
      const d = Math.hypot(v3w.x - x, v3w.z - z);
      if (d < best) {
        best = d;
        go = () => walkToAgent(it);
      }
    }
    walkCheckpoints().forEach((c, i) => {
      const d = Math.hypot(c.x - x, c.z - z);
      if (d < best) {
        best = d;
        go = () => walkToCheckpoint(i);
      }
    });
    go?.();
  });
  function walkMap() {
    if (walkUi.dataset.map === "off" || mapFrame++ % 2) return;
    const B = WK.bounds,
      X = (x) => (x - B.x0 + 0.5) * mapK,
      Z = (z) => (z - B.z0 + 0.5) * mapK,
      g = mapCtx;
    g.drawImage(mapBase, 0, 0);
    for (const it of agents3d) {
      it.ch.g.getWorldPosition(v3w);
      g.fillStyle = "#" + (C[it.status] ?? C.idle).toString(16).padStart(6, "0");
      g.beginPath();
      g.arc(X(v3w.x), Z(v3w.z), it.ch.g.scale.x < 1 ? 4 : 6.5, 0, 7);
      g.fill();
    }
    const me = WK.fly ? WK.flyPos : WK.pos;
    g.save();
    g.translate(X(me.x), Z(me.z));
    g.rotate(-WK.camYaw);
    g.fillStyle = "#ffffff26";
    g.beginPath();
    g.moveTo(0, 0);
    g.arc(0, 0, 46, -Math.PI / 2 - 0.5, -Math.PI / 2 + 0.5);
    g.fill();
    g.restore();
    g.save();
    g.translate(X(me.x), Z(me.z));
    g.rotate(WK.fly ? -WK.camYaw : Math.PI - WK.yaw);
    g.fillStyle = "#fff";
    g.strokeStyle = "#000";
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(0, -11);
    g.lineTo(7, 8);
    g.lineTo(0, 4);
    g.lineTo(-7, 8);
    g.closePath();
    g.fill();
    g.stroke();
    g.restore();
    let zone = "Lối đi";
    for (const zn of WK.zones)
      if (me.x >= zn.x0 && me.x <= zn.x1 && me.z >= zn.z0 && me.z <= zn.z1) {
        zone = zn.name;
        break;
      }
    if (walkZone.textContent !== tr(zone)) walkZone.textContent = tr(zone);
  }

  /** Puts the player just inside the door of the map's PM room, facing out. */
  function walkPlace() {
    WK.pmRoom.updateMatrixWorld(true);
    WK.pos.copy(WK.pmRoom.localToWorld((WK.pmSpawn ?? new THREE.Vector3(0.1, 0, 1.35)).clone()));
    WK.pos.y = 0;
    WK.y = 0;
    WK.vel.set(0, 0, 0);
    WK.yaw = WK.lay.pmFace ?? 0; // the way out of the PM room
    WK.camYaw = WK.yaw + Math.PI;
    WK.pitch = 0.3;
    WK.cur = WK.dist;
    WK.placed = true;
    walkWake(600);
  }
  /** Another map: the same data and theme, built again by the other layout. */
  function setMap(id) {
    if (id === WK.map || !MAPS[id]) return;
    WK.map = id;
    WK.respawn = true;
    store("office.map", id);
    build(T_CUR);
  }
  /** Enters or leaves walk view. The world is not rebuilt: only the camera, the player and the controls change. */
  function setWalk(on) {
    if (on === WK.on || (on && !WK.pmRoom)) return;
    WK.on = on;
    controls.enabled = !on;
    walkUi.style.display = on ? "block" : "none";
    wvBtn.setAttribute("aria-pressed", on);
    wvBtn.textContent = tr(on ? "Đi bộ: bật" : "Đi bộ: tắt");
    if (on) {
      const r = canvas.parentElement.getBoundingClientRect();
      WK.cam ??= new THREE.PerspectiveCamera(52, r.width / r.height, 0.15, 112); // the scene fog ends at 110: nothing beyond it shows
      walkPlayer();
      if (WK.dirty) walkSolids();
      if (!WK.placed) walkPlace();
      scene.add(walkHolder);
      canvas.focus();
    } else {
      scene.remove(walkHolder);
      WK.fly = false;
      walkUi.dataset.fly = "";
      walkList(false);
      for (const k in WK.keys) WK.keys[k] = false;
      if (document.pointerLockElement === canvas) document.exitPointerLock();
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
      const r = roomCenters[k],
        zn = WK.zones.find((z) => z.name === r.name);
      if (zn) box.expandByPoint(new THREE.Vector3(zn.x0, 0, zn.z0)).expandByPoint(new THREE.Vector3(zn.x1, 3, zn.z1));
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
    if (!hud.contains(el)) return; // menus elsewhere (the assign dialog) keep opening under their button
    const h = hud.getBoundingClientRect(),
      b = el.getBoundingClientRect();
    menu.style.maxHeight = innerHeight - 16 + "px";
    menu.style.left = h.right + 6 + "px";
    menu.style.top = Math.max(8, Math.min(b.top, innerHeight - menu.offsetHeight - 8)) + "px";
  }
  // the map menu: a dropdown at the top of the "Giao diện" group, like the theme and the chibi style
  let mapSel = null,
    whoSel = null,
    pmSel = null;
  walkMapChips = () => {
    if (!mapSel) {
      const el = document.createElement("div");
      el.className = "dd";
      el.id = "of-map";
      $("theme").before(el);
      mapSel = dropdown(el, tr("Bản đồ"), [{ items: Object.entries(MAPS).map(([id, m]) => [id, tr(m.name)]) }]);
      mapSel.onchange = () => setMap(mapSel.value);
    }
    mapSel.value = WK.map;
    if (!pmSel) {
      // people only: no "Nhân vật" menu any more, and the chibi style menu shows only under ?chibi
      const el2 = document.createElement("div");
      el2.className = "dd";
      el2.id = "of-pm";
      $("ctype").after(el2);
      pmSel = dropdown(el2, "PM", [{ items: Object.entries(PEOPLE).map(([id, [vi]]) => [id, tr(vi)]) }]);
      pmSel.onchange = () => setPm(pmSel.value);
    }
    WK.pm ??= PEOPLE[store("office.pm")] ? store("office.pm") : "Business_Male_07";
    pmSel.value = WK.pm;
    $("ctype").style.display = WK.people ? "none" : "";
    $("pm").style.display = WK.people ? "" : "none";
  };

  const walkTyping = (e) =>
    e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement || e.target.isContentEditable;
  onDoc("keydown", (e) => {
    if (!active || walkTyping(e)) return;
    // Shift+Tab switches the view only from the scene itself; inside cards and menus it still moves focus backwards.
    if (e.key === "Tab" && e.shiftKey && (document.activeElement === canvas || document.activeElement === document.body || document.activeElement === wvBtn)) {
      e.preventDefault();
      setWalk(!WK.on);
      return;
    }
    if (!WK.on || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key.toLowerCase();
    WK.keys[k] = true;
    if (k === "e" && !e.repeat) walkTalk();
    if (k === "f" && !e.repeat) walkFly(!WK.fly);
    if (k === "t" && !e.repeat) walkList();
    if (k === "n" && !e.repeat) walkNext();
    if (k >= "1" && k <= "9" && !e.repeat) walkToCheckpoint(+k - 1);
    if (k === "escape") walkList(false);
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
  };
  window.addEventListener("blur", walkBlur);
  window.addEventListener("focus", invalidate); // animation stops while the window is not focused: start it again
  cleanups.push(() => (window.removeEventListener("blur", walkBlur), window.removeEventListener("focus", invalidate)));
  let walkDrag = false;
  canvas.addEventListener("pointerdown", () => (walkDrag = true));
  onDoc("pointerup", () => (walkDrag = false));
  onDoc("mousemove", (e) => {
    if (!WK.on || !(document.pointerLockElement === canvas || walkDrag)) return;
    WK.camYaw -= e.movementX * 0.0028;
    WK.pitch = Math.max(WK.fly ? -1.2 : -0.35, Math.min(WK.fly ? 1.5 : 1.2, WK.pitch + e.movementY * 0.0024));
    walkWake();
  });
  canvas.addEventListener("click", () => {
    // A click on a character opens its card (the handler below); a click on anything else captures the pointer.
    if (WK.on && !selected && !monOpen && document.pointerLockElement !== canvas) canvas.requestPointerLock?.()?.catch?.(() => {}); // refused (no user gesture, or not supported): dragging still turns the camera
  });
  canvas.addEventListener(
    "wheel",
    (e) => {
      if (!WK.on) return;
      WK.dist = Math.max(2.2, Math.min(11, WK.dist * Math.exp(e.deltaY * 0.0012)));
      walkWake();
    },
    { passive: true },
  );
  // Sandbox hooks: `#walk` starts in walk view; x, z, yaw, pitch, dist, keys place a fixed shot for checks.
  {
    const q = Object.fromEntries(new URLSearchParams(location.hash.slice(1)));
    const start = () => {
      if (!WK.pmRoom || !sized) return setTimeout(start, 100);
      setWalk(true);
      if (q.x) WK.pos.set(+q.x, 0, +q.z);
      for (const k of ["pitch", "dist"]) if (q[k]) WK[k] = +q[k];
      if (q.yaw) WK.camYaw = +q.yaw;
      for (const k of (q.keys ?? "").split(",").filter(Boolean)) WK.keys[k] = true;
      walkWake(1000);
    };
    if (options.debug && "walk" in q) start();
    if (options.debug)
      window.__walk = {
        WK,
        MAPS,
        personClip,
        personType,
        PPL,
        PEOPLE,
        AMB,
        applyAmbience,
        camera0: camera,
        setMap,
        setPeople,
        setPm,
        setWalk,
        get rig() {
          return walkRig;
        },
        walkCollide,
        walkSolids,
        walkFree,
        walkCheckpoints,
        walkPeople,
        walkYield,
        PR,
        THREE,
        renderer,
        controls,
        get world() {
          return world;
        },
        get agents3d() {
          return agents3d;
        },
        get pickable() {
          return pickable;
        },
        get selected() {
          return selected;
        },
        get monOpen() {
          return monOpen;
        },
        get frames() {
          return frames;
        },
      };
  }
  // ---------- picking + detail card ----------
  const ray = new THREE.Raycaster(),
    ptr = new THREE.Vector2();
  let downAt = null;
  canvas.addEventListener("pointerdown", (e) => (downAt = [e.clientX, e.clientY]));
  ray.layers.enable(1); // the merge pass moves a character's own meshes to layer 1: a click must still find them
  canvas.addEventListener("pointerup", (e) => {
    if (!downAt || Math.hypot(e.clientX - downAt[0], e.clientY - downAt[1]) > 4) return;
    const r = canvas.getBoundingClientRect();
    ptr.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    ray.setFromCamera(ptr, WK.on ? WK.cam : camera);
    const hit = ray.intersectObjects(pickable, false).find((h) => h.object.userData.agent || h.object.userData.monitor);
    if (hit?.object.userData.monitor) return showMon(hit.object.userData.monitor);
    showMon(null);
    showCard(hit?.object.userData.agent ?? null);
  });
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
  /**
   * Markdown of an agent reply, as HTML. The text is escaped first, so the only tags are the ones made here:
   * fenced code, inline code, bold, italic, headings and list items. Nothing else (no links, no raw HTML) is drawn.
   */
  const md = (text) => {
    const inline = (s) =>
      s
        .replace(/`([^`\n]+)`/g, "<code>$1</code>")
        .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
        .replace(/(^|[\s(])\*([^*\n]+)\*(?=[\s).,!?:]|$)/g, "$1<em>$2</em>");
    const parts = esc(text).split(/```[^\n]*\n?([\s\S]*?)```/);
    return parts
      .map((part, i) => {
        if (i % 2 === 1) return `<pre class="code"><code>${part.replace(/\n$/, "")}</code></pre>`;
        return part
          .split("\n")
          .map((line) => {
            const h = /^(#{1,6})\s+(.*)$/.exec(line);
            if (h) return `<div class="h">${inline(h[2])}</div>`;
            const li = /^(\s*)([-*]|\d+\.)\s+(.*)$/.exec(line);
            if (li) return `<div class="li">${inline(li[3])}</div>`;
            return inline(line);
          })
          .join("\n");
      })
      .join("");
  };
  const hex = (st) => "#" + (C[st] ?? C.idle).toString(16).padStart(6, "0");
  const fmtK = (n) => (n >= 1e6 ? (n / 1e6).toFixed(n % 1e6 ? 1 : 0) + "M" : Math.round(n / 1000) + "k");
  const ago = (ms) => (ms < 60000 ? tr("vừa xong") : tr("{m} phút", { m: Math.round(ms / 60000) }));
  /** Session facts and the last turns, read by the app from the transcript (callbacks.session), cached on the agent. */
  function refreshSession(it) {
    const a = it.data;
    if (a.helper || a.loadingSess) return;
    a.loadingSess = true;
    callbacks.session(a.id).then(
      (sess) => {
        a.loadingSess = false;
        a.sess = sess;
        if (selected === it) refreshCard(it);
      },
      () => {
        a.loadingSess = false;
      },
    );
  }
  every(() => {
    if (selected && !selected.data.helper) refreshSession(selected);
  }, 5000);
  const isBg = (a) => String(a.id).startsWith("bg:");
  function infoHtml(a) {
    const S = a.sess ?? {},
      used = S.contextUsed,
      limit = S.contextLimit;
    const pct = used != null && limit ? Math.min(100, Math.round((used / limit) * 100)) : null;
    const barColor = pct >= 80 ? "var(--error)" : pct >= 60 ? "var(--waiting)" : "var(--busy)";
    const now = Date.now();
    return `<dl class="info">
          <div><dt>${tr("Model")}</dt><dd>${esc(S.model ?? "—")}</dd></div>
          <div><dt>${tr("Effort")}</dt><dd>${esc(S.effort ?? "—")}</dd></div>
          <div><dt>${tr("CPU · RAM")}</dt><dd>${esc(a.cpu ?? "—")}</dd></div>
          <div><dt>${tr("Nhánh")}</dt><dd title="${esc(a.branch ?? "")}">${esc(a.branch || "—")}</dd></div>
          <div><dt>${tr("Thời gian chạy")}</dt><dd>${S.started ? ago(now - S.started) : "—"}</dd></div>
          <div><dt>${tr("Hoạt động cuối")}</dt><dd>${S.lastActivity ? ago(now - S.lastActivity) : "—"}</dd></div>
          <div class="ctx"><dt>${tr("Context")}</dt><dd>${used != null ? fmtK(used) : "—"}${limit ? " / " + fmtK(limit) : ""}${pct != null ? ` · ${pct}%` : ""}</dd>
            <div class="bar" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${pct ?? 0}" aria-label="${tr("Context")}"><i style="width:${pct ?? 0}%;background:${barColor}"></i></div></div>
        </dl>`;
  }
  function msgsHtml(a, busy) {
    const list = a.sess?.messages ?? [];
    const body =
      list.map((m) => `<div class="msg ${m.role}">${m.role === "tool" ? "⏺ " : ""}${m.role === "agent" ? md(m.text) : esc(m.text)}</div>`).join("") ||
      `<div class="typing">${tr(a.sess === undefined ? "Đang tải…" : "Chưa có hội thoại.")}</div>`;
    const ask =
      a.status === "waiting" && a.ask
        ? `<div class="msg ask"><b>${tr("Cần bạn:")}</b> ${esc(tr(a.ask.q))}<div class="actions">${askButtons(a)}</div></div>`
        : "";
    return body + ask + (busy ? `<div class="typing">${tr("{n} đang làm…", { n: esc(a.name) })}</div>` : "");
  }
  /** Updates what changes on its own (facts, turns) without touching the composer, so typing is never lost. */
  function refreshCard(it) {
    const el = $("card"),
      a = it.data;
    if (a.helper || !el.classList.contains("chat")) return;
    const info = el.querySelector(".info");
    if (info) info.outerHTML = infoHtml(a);
    const box = el.querySelector(".msgs");
    if (box) {
      const html = msgsHtml(a, a.status !== "idle" && a.status !== "waiting" && !a.exited);
      // Unchanged turns are left alone: redrawing them every poll lost the selection and stuttered on long chats.
      if (html === box._html) return;
      const atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 24;
      box.innerHTML = box._html = html;
      box.querySelectorAll("[data-ans]").forEach((b) => (b.onclick = () => answer(it, b.dataset.ans)));
      if (atEnd) box.scrollTop = box.scrollHeight;
    }
  }
  // A tab's chat is its own terminal, moved into the card while the chat shows and put back in its pane after.
  let lent = null;
  function returnTerm() {
    lent?.home.append(lent.el);
    lent = null;
  }
  function showCard(it) {
    const el = $("card");
    if (it && !it.data.helper) it.data.tab ??= "chat";
    const termEl = (active && it && !it.data.helper && it.data.tab === "chat" && callbacks.terminal?.(it.data.id)) || null;
    // Redrawing the card detaches the terminal for a moment, which drops its focus.
    const typing = lent?.el !== termEl || lent.el.contains(document.activeElement);
    if (lent?.el !== termEl) {
      returnTerm();
      if (termEl) lent = { el: termEl, home: termEl.parentNode };
    }
    if (selected) selected.ring.scale.set(selected.ringK, selected.ringK, 1);
    selected = it;
    el.classList.remove("chat");
    if (!it) {
      el.style.display = "none";
      invalidate();
      return;
    }
    it.ring.scale.set(it.ringK * 1.4, it.ringK * 1.4, 1);
    const a = it.data,
      st = it.status;
    if (a.helper) {
      const what = tr({ agent: "Subagent", bash: "Lệnh bash nền", monitor: "Monitor", workflow: "Workflow" }[a.kind] ?? a.kind);
      el.innerHTML = `<h3><span class="dot" style="background:${hex(st)}"></span>${esc(a.name)}</h3>
        <div class="sub">${esc(what)} · ${tr(a.done ? "xong" : "đang chạy")} · ${tr("của {p}", { p: esc(a.parent) })}</div>
        <div>${esc(a.topic)}</div><div class="sub" style="margin-top:6px"><code>${esc(a.type)}</code></div>
        <div class="actions"><button class="primary" data-open>${tr("Mở tab")}</button></div>`;
      el.querySelector("[data-open]").onclick = () => callbacks.act(a.parentId, "open");
      el.style.display = "block";
      invalidate();
      return;
    }
    // Main agent: session facts, session actions, then a chat with it (read from its transcript, written to its terminal).
    el.classList.add("chat");
    // A slash command only on an idle agent: on a prompt its Enter would pick the default answer.
    const busy = st !== "idle" && !a.exited,
      bg = isBg(a),
      idle = st === "idle" && !a.exited;
    const subs = a.subs || [],
      tasks = a.tasks || [];
    el.innerHTML = `<div class="head"><h3><span class="dot" style="background:${hex(st)}"></span>${esc(a.name)}</h3>
        <div class="sub" style="margin:0">${a.exited ? tr("Đã thoát") : esc(st)}${a.waitingFor ? " · " + esc(a.waitingFor) : ""}${a.topic ? " · " + esc(a.topic) : ""}</div>
        ${infoHtml(a)}
        ${
          bg
            ? `<p class="hint">${tr("Session chạy nền: mở bằng claude attach.")}</p>`
            : `<div class="acts">
          <button data-act="compact" title="/compact" ${idle ? "" : "disabled"}>${tr("Compact")}</button>
          <button data-act="handoff">${tr("Handoff")}</button>
          <button data-act="stop" title="Esc" ${busy ? "" : "disabled"}>${tr("Stop")}</button>
          <button data-act="clear" class="danger" title="/clear" ${idle ? "" : "disabled"}>${tr("Clear")}</button>
          <button data-act="exit" class="danger" title="/exit" ${idle ? "" : "disabled"}>${tr("Exit")}</button>
          <button data-act="open">${tr("Mở tab")}</button>
        </div>`
        }
        <div class="tabs" role="tablist"><button role="tab" data-tab="chat" aria-selected="${a.tab === "chat"}">${tr("Chat")}</button><button role="tab" data-tab="detail" aria-selected="${a.tab === "detail"}">${tr("Chi tiết")} · ${subs.length + tasks.length}</button></div>
      </div>
      ${
        a.tab === "detail"
          ? `<div class="detail" role="tabpanel">
        <div class="sec">${tr("Subagents ({n})", { n: subs.length })}</div>
        <ul>${subs.map(([ty, d, done]) => `<li>${done ? "✓" : "⟳"} <span>${esc(d)}</span> <code>${esc(ty)}</code></li>`).join("") || "<li>—</li>"}</ul>
        <div class="sec">${tr("Tác vụ nền ({n})", { n: tasks.length })}</div>
        <ul>${tasks.map(([k, d, run, id]) => `<li>${run ? "⟳" : "✓"} <code>${esc(k)}</code> <span>${esc(d)}</span>${run && id ? ` <button type="button" class="task-stop" data-task="${esc(id)}" title="${tr("Dừng lệnh nền này. Agent và các lệnh khác vẫn chạy.")}">${tr("Dừng")}</button>` : ""}</li>`).join("") || "<li>—</li>"}</ul></div>`
          : termEl
            ? `${a.queued ? `<div class="queued">${tr("1 prompt chờ:")} ${esc(a.queued.slice(0, 40))}${a.queued.length > 40 ? "…" : ""}</div>` : ""}<div class="term"></div>`
            : `<div class="msgs" role="log" aria-live="polite" aria-label="${tr("Hội thoại với {n}", { n: esc(a.name) })}">${msgsHtml(a, busy)}</div>`
      }`;
    el.style.display = "flex";
    invalidate();
    el.querySelectorAll("[data-tab]").forEach(
      (b) =>
        (b.onclick = () => {
          a.tab = b.dataset.tab;
          showCard(it);
        }),
    );
    el.querySelectorAll("[data-act]").forEach((b) => (b.onclick = () => act(it, b.dataset.act)));
    el.querySelectorAll("[data-task]").forEach((b) => (b.onclick = () => ((b.disabled = true), callbacks.stopTask?.(it.data.id, b.dataset.task))));
    el.querySelectorAll("[data-ans]").forEach((b) => (b.onclick = () => answer(it, b.dataset.ans)));
    const box = el.querySelector(".msgs");
    if (box) box.scrollTop = box.scrollHeight;
    if (a.sess === undefined) refreshSession(it);
    if (termEl) {
      el.querySelector(".term").append(termEl);
      if (typing) termEl.querySelector("textarea")?.focus({ preventScroll: true });
    }
  }
  /** Session actions: the app writes Esc, `/compact`, `/clear` or `/exit` to the tab's terminal. Handoff opens Giao việc prefilled. */
  async function act(it, what) {
    const a = it.data;
    if (what === "clear" && !(await callbacks.confirm(tr("Xoá toàn bộ hội thoại của {n}? Không hoàn tác được.", { n: a.name })))) return;
    if (what === "exit" && !(await callbacks.confirm(tr("Thoát session {n}? Tab vẫn mở, có thể resume sau.", { n: a.name })))) return;
    if (what === "handoff") {
      openAssign(a, tr("Tiếp tục việc của {n}: {t}", { n: a.name, t: a.topic }));
      return;
    }
    callbacks.act(a.id, what);
    if (what !== "open") later(() => refreshSession(it), 1500);
  }
  const askButtons = (a) => (a.ask?.options ?? []).map((o, i) => `<button ${i ? "" : 'class="primary"'} data-ans="${i}">${esc(tr(o))}</button>`).join("");
  /** Answers the agent's question in its terminal; the pin goes away until the next poll says otherwise. */
  function answer(it, ans) {
    const a = it.data;
    callbacks.answer(a.id, +ans);
    a.ask = null;
    syncPins();
    if (selected === it) refreshCard(it);
  }
  onDoc("keydown", (e) => {
    if (e.key === "Escape" && !(e.target instanceof HTMLTextAreaElement)) {
      showCard(null);
      showMon(null);
    }
  });

  // ---------- controls: theme, option, timeline ----------
  const slider = $("t");
  const tLabel = () => ($("tLabel").textContent = t >= 0 ? tr("bây giờ") : tr("{n} phút trước", { n: Math.round(-t / 60) }));
  function setMode(m) {
    mode = m;
    t = 0;
    slider.value = 0;
    tLabel();
    $("timeline").classList.toggle("on", m === "4d");
    requestAnimationFrame(resize);
    applyStatus();
  }
  function stopPlay() {
    playing = false;
    $("play").textContent = "▶";
  }
  // 4D (with the time slider) is the chosen default; 3D lives only in ikeTerm's Settings ("office.mode"), with ?mode=3d here.
  slider.oninput = () => {
    t = +slider.value;
    tLabel();
    applyStatus();
  };
  $("play").onclick = () => {
    if (playing) return stopPlay();
    if (t >= 0) t = -1800;
    playing = true;
    last = performance.now();
    $("play").textContent = "❚❚";
    invalidate();
  };
  const store = (k, v) => {
    try {
      if (v === undefined) return localStorage.getItem(k);
      localStorage.setItem(k, v);
    } catch {}
  };
  const walkBtn = $("walk");
  const showWalk = () => {
    walkBtn.setAttribute("aria-pressed", walkOn);
    walkBtn.textContent = tr(walkOn ? "Đi lại: bật" : "Đi lại: tắt");
  };
  walkOn = store("office.walk") !== "off";
  showWalk();
  const soundBtn = $("sound");
  const showSound = () => {
    soundBtn.setAttribute("aria-pressed", soundOn);
    soundBtn.textContent = tr(soundOn ? "Âm báo: bật" : "Âm báo: tắt");
  };
  showSound();
  soundBtn.onclick = () => {
    soundOn = !soundOn;
    store("office.sound", soundOn ? "on" : "off");
    showSound();
    audio();
    master.gain.value = soundOn ? 1 : 0;
  };
  walkBtn.onclick = () => {
    walkOn = !walkOn;
    store("office.walk", walkOn ? "on" : "off");
    showWalk();
  };
  // Music: the official YouTube embed (youtube-nocookie). Its policy needs the player to stay visible (200 px tall), so
  // minimising keeps a small floating player (picture in picture) instead of hiding it; ✕ stops the music.
  // The app's Tauri CSP must allow frame-src https://www.youtube-nocookie.com and connect-src https://www.youtube.com.
  const player = $("player"),
    musicBtn = $("music"),
    ytUrl = $("ytUrl"),
    ytFrame = $("ytFrame"),
    ytMsg = $("ytMsg"),
    ytNow = $("ytNow");
  function ytEmbed(link, { mix = false, origin = location.origin } = {}) {
    let u;
    try {
      u = new URL(link.trim());
    } catch {
      return null;
    }
    if (!/(^|\.)youtube\.com$|^youtu\.be$/.test(u.hostname)) return null;
    const list = u.searchParams.get("list"),
      id = u.hostname === "youtu.be" ? u.pathname.slice(1) : u.pathname.startsWith("/shorts/") ? u.pathname.split("/")[2] : u.searchParams.get("v");
    if ((id && !/^[\w-]{6,20}$/.test(id)) || (list && !/^[\w-]{6,64}$/.test(list)) || (!id && !list)) return null;
    // enablejsapi lets the page hear when a video ends; a lone saved video plays as a YouTube Mix (RD<id>), so YouTube
    // keeps going with its own suggestions after it.
    const mixList = !list && mix && id ? "RD" + id : null;
    const q = new URLSearchParams({
      autoplay: "1",
      rel: "0",
      enablejsapi: "1",
      ...(list || mixList ? { list: list ?? mixList } : {}),
      ...(/^https?:/.test(origin) ? { origin } : {}),
    });
    return `https://www.youtube-nocookie.com/embed/${id ?? "videoseries"}?${q}`;
  }
  // Saved songs, newest first, 30 at most: { link, title }. Titles come from YouTube's oEmbed endpoint (no API key).
  // ponytail: localStorage here; the app keeps them in ~/.iketerm config and fetches titles from Rust, without CORS.
  const loadList = () => {
    try {
      return JSON.parse(store("office.musicList") ?? "[]").map((x) => (typeof x === "string" ? { link: x, title: "" } : x));
    } catch {
      return [];
    }
  };
  const saveList = (l) => store("office.musicList", JSON.stringify(l.slice(0, 30)));
  const fallbackTitle = (link) => {
    try {
      const u = new URL(link);
      return u.searchParams.get("list") ? "Playlist " + u.searchParams.get("list").slice(0, 10) : (u.searchParams.get("v") ?? u.pathname.slice(1));
    } catch {
      return link;
    }
  };
  async function fetchTitle(link) {
    try {
      const r = await fetch(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(link)}`);
      if (r.ok) return (await r.json()).title || "";
    } catch {}
    return "";
  }
  let current = "";
  const tried = new Set();
  function renderList() {
    const items = loadList(),
      ul = $("ytList");
    ul.innerHTML = "";
    if (!items.length) ul.innerHTML = `<li class="empty">${tr("Chưa có bài nào")}</li>`;
    for (const x of items) {
      const li = document.createElement("li"),
        play = document.createElement("button"),
        del = document.createElement("button");
      li.setAttribute("aria-current", x.link === current);
      play.type = "button";
      play.className = "play";
      play.title = x.title || x.link;
      play.innerHTML = `<span class="t"></span><span class="s"></span>`;
      play.firstChild.textContent = x.title || fallbackTitle(x.link);
      play.lastChild.textContent = new URL(x.link).searchParams.get("list") ? "playlist" : "video";
      play.onclick = () => playMusic(x.link);
      del.type = "button";
      del.className = "del";
      del.textContent = "✕";
      del.setAttribute("aria-label", tr("Xoá khỏi danh sách") + ": " + (x.title || fallbackTitle(x.link)));
      del.onclick = () => {
        saveList(loadList().filter((y) => y.link !== x.link));
        renderList();
      };
      li.append(play, del);
      ul.append(li);
      if (!x.title && !tried.has(x.link)) {
        tried.add(x.link);
        fetchTitle(x.link).then((title) => {
          if (title) {
            saveList(loadList().map((y) => (y.link === x.link ? { ...y, title } : y)));
            renderList();
          }
        });
      }
    }
    const t = items.find((x) => x.link === current);
    ytNow.textContent = "♪ " + (current ? t?.title || fallbackTitle(current) : tr("Nhạc"));
    ytNow.title = ytNow.textContent;
  }
  const side = $("ytSide"),
    sideBtn = $("ytSideBtn");
  sideBtn.onclick = () => {
    side.hidden = !side.hidden;
    sideBtn.setAttribute("aria-expanded", !side.hidden);
    store("office.musicSide", side.hidden ? "off" : "on");
  };
  side.hidden = store("office.musicSide") === "off";
  sideBtn.setAttribute("aria-expanded", !side.hidden);
  /** What makes two links the same song: the video id and playlist id, whatever the URL form (youtu.be, shorts, watch). */
  const songKey = (link) => {
    try {
      const u = new URL(link.trim());
      const id = u.hostname === "youtu.be" ? u.pathname.slice(1) : u.pathname.startsWith("/shorts/") ? u.pathname.split("/")[2] : u.searchParams.get("v");
      return (id ?? "") + "|" + (u.searchParams.get("list") ?? "");
    } catch {
      return link;
    }
  };
  async function playMusic(link) {
    if (!ytEmbed(link)) {
      ytMsg.textContent = tr("Link YouTube không hợp lệ.");
      return;
    }
    ytMsg.textContent = "";
    // A link already saved plays that entry where it is in the list; a new link goes on top.
    const known = loadList().find((x) => songKey(x.link) === songKey(link));
    if (known) link = known.link;
    else saveList([{ link, title: "" }, ...loadList()]);
    current = link;
    store("office.music", link);
    ytUrl.value = "";
    showAdd(false);
    renderList();
    played.add(link);
    // The app page sends YouTube no Referer (Error 153), so the app hosts a page on http://127.0.0.1 that embeds the player.
    const host = await callbacks.playerOrigin?.().catch(() => null);
    const embed = ytEmbed(link, { mix: loadList().length === 1, origin: host ?? location.origin });
    const src = host ? `${host}/yt#${encodeURIComponent(embed)}` : embed;
    ytFrame.innerHTML = `<iframe id="of-ytIframe" src="${src}" title="YouTube" allow="autoplay; encrypted-media; picture-in-picture" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe>`;
    if (!known?.title) {
      const title = await fetchTitle(link);
      if (title) {
        saveList(loadList().map((x) => (x.link === link ? { ...x, title } : x)));
        renderList();
      }
    }
  }
  // ---- autoplay: when a video ends, the next saved song plays (or a random unplayed one when shuffle is on).
  // A YouTube playlist or Mix plays through on its own; only its end moves on. Uses the embed's postMessage events.
  const played = new Set();
  let shuffle = store("office.musicShuffle") === "on";
  const shBtn = $("ytShuffle");
  shBtn.setAttribute("aria-pressed", shuffle);
  shBtn.onclick = () => {
    shuffle = !shuffle;
    shBtn.setAttribute("aria-pressed", shuffle);
    store("office.musicShuffle", shuffle ? "on" : "off");
  };
  function nextSong() {
    const l = loadList();
    if (l.length < 2) return; // one song: its Mix carries on with YouTube's suggestions
    if (!shuffle) return step(-1);
    let pool = l.filter((x) => !played.has(x.link));
    if (!pool.length) {
      played.clear();
      played.add(current);
      pool = l.filter((x) => x.link !== current);
    }
    playMusic(pool[Math.floor(Math.random() * pool.length)].link);
  }
  onWin("message", (e) => {
    if (!/^https:\/\/www\.youtube(-nocookie)?\.com$|^http:\/\/127\.0\.0\.1:\d+$/.test(e.origin)) return;
    let d;
    try {
      d = typeof e.data === "string" ? JSON.parse(e.data) : e.data;
    } catch {
      return;
    }
    const state = d?.event === "onStateChange" ? d.info : d?.event === "infoDelivery" ? d.info?.playerState : undefined;
    if (state !== 0) return; // 0 = ended
    const f = $("ytIframe"),
      u = f && new URL(f.src.includes("#") ? decodeURIComponent(new URL(f.src).hash.slice(1)) : f.src);
    // inside a playlist the player itself moves on; only the last item ending means the whole list is done
    if (u?.searchParams.get("list") && d.info?.playlistIndex !== undefined && d.info.playlistIndex < (d.info.playlist?.length ?? 0) - 1) return;
    nextSong();
  });
  // ask the embed to send its events once it has loaded
  $("ytFrame").addEventListener(
    "load",
    (e) => e.target.contentWindow?.postMessage(JSON.stringify({ event: "listening", id: 1, channel: "widget" }), "*"),
    true,
  );
  function step(d) {
    const l = loadList();
    if (!l.length) return;
    const i = l.findIndex((x) => x.link === current);
    playMusic(l[(i + d + l.length) % l.length].link);
  }
  $("ytPrev").onclick = () => step(1); // the list is newest first, so "previous" goes down the list
  $("ytNext").onclick = () => step(-1);
  function setMini(on) {
    player.classList.toggle("mini", on);
    keepPlayerIn();
    $("ytMin").innerHTML = on ? ICON_MAX : ICON_MIN;
    $("ytMin").title = tr(on ? "Mở rộng" : "Thu nhỏ");
    $("ytMin").setAttribute("aria-label", tr(on ? "Mở rộng" : "Thu nhỏ"));
  }
  $("ytMin").onclick = () => setMini(!player.classList.contains("mini"));
  musicBtn.onclick = () => {
    if (player.hidden) {
      // Opening the player resumes the last song played, else the first saved one; with nothing saved it asks for a link.
      player.hidden = false;
      setMini(false);
      renderList();
      const l = loadList(),
        last = store("office.music");
      if (!l.length) showAdd(true);
      else if (!current) playMusic(l.find((x) => x.link === last)?.link ?? l[0].link);
    } else setMini(!player.classList.contains("mini"));
    musicBtn.setAttribute("aria-expanded", !player.hidden);
  };
  // Enter in the link box plays it; the magnifier opens the box in the bar, Esc closes it.
  const ICON_MIN =
      '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14"/></svg>',
    ICON_MAX =
      '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="2"/></svg>',
    ICON_X =
      '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
  const SEARCH_ICON =
    '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>';
  const addBtn = $("ytAdd"),
    ytForm = $("ytForm");
  function showAdd(on) {
    ytForm.hidden = !on;
    addBtn.setAttribute("aria-expanded", on);
    addBtn.innerHTML = on ? ICON_X : SEARCH_ICON;
    if (on) ytUrl.focus();
  }
  addBtn.onclick = () => showAdd(ytForm.hidden);
  ytUrl.onkeydown = (e) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      showAdd(false);
      addBtn.focus();
    }
  };
  ytForm.onsubmit = (e) => {
    e.preventDefault();
    if (ytUrl.value.trim()) playMusic(ytUrl.value);
  };
  // Resize from the top-left corner (the panel is anchored bottom right): width 280 to 900 px, video height follows 16:9.
  {
    const grip = $("ytGrip"),
      mainEl = player.querySelector(".main");
    const apply = (w) => {
      w = Math.max(280, Math.min(900, w));
      mainEl.style.width = w + "px";
      player.style.setProperty("--yt-h", Math.max(200, Math.round(((w - 20) * 9) / 16)) + "px");
      return w;
    };
    const saved = +store("office.musicW");
    if (saved) apply(saved);
    let d = null;
    grip.addEventListener("pointerdown", (e) => {
      d = [e.clientX, mainEl.offsetWidth];
      grip.setPointerCapture(e.pointerId);
      e.stopPropagation();
    });
    grip.addEventListener("pointermove", (e) => {
      if (d) store("office.musicW", apply(d[1] + d[0] - e.clientX));
    });
    grip.addEventListener("pointerup", () => (d = null));
  }
  $("ytStop").onclick = () => {
    ytFrame.innerHTML = "";
    current = "";
    player.hidden = true;
    player.style.left = player.style.top = player.style.bottom = player.style.right = "";
    musicBtn.setAttribute("aria-expanded", false);
  };
  // A dragged player keeps its top and left, so a size change (mini, a smaller view) could push it past the edge.
  function keepPlayerIn() {
    if (!player.style.top || player.style.top === "auto") return;
    const m = player.parentElement;
    player.style.left = Math.max(0, Math.min(m.clientWidth - player.offsetWidth, player.offsetLeft)) + "px";
    player.style.top = Math.max(0, Math.min(m.clientHeight - player.offsetHeight, player.offsetTop)) + "px";
  }
  {
    const pro = new ResizeObserver(keepPlayerIn);
    pro.observe(player);
    pro.observe(player.parentElement);
    cleanups.push(() => pro.disconnect());
  }
  // drag the player by its bar
  {
    let d = null;
    const bar = $("ytBar");
    bar.addEventListener("pointerdown", (e) => {
      if (e.target.closest("button")) return;
      const r = player.getBoundingClientRect(),
        m = player.parentElement.getBoundingClientRect();
      d = [e.clientX - r.left, e.clientY - r.top, m];
      bar.setPointerCapture(e.pointerId);
    });
    bar.addEventListener("pointermove", (e) => {
      if (!d) return;
      const [dx, dy, m] = d;
      player.style.left = Math.max(0, Math.min(m.width - player.offsetWidth, e.clientX - m.left - dx)) + "px";
      player.style.top = Math.max(0, Math.min(m.height - player.offsetHeight, e.clientY - m.top - dy)) + "px";
      player.style.bottom = player.style.right = "auto";
    });
    bar.addEventListener("pointerup", () => (d = null));
  }
  const help = $("help"),
    legend = $("legend"),
    note = $("note");
  help.onclick = () => {
    legend.hidden = note.hidden = !legend.hidden;
    help.setAttribute("aria-expanded", !legend.hidden);
  };
  // Theme ids: "app:<ikeTerm theme id>" or a themed set. In the app, "app" follows the current ikeTerm theme;
  // here a sub-list stands in for that setting.
  let appThemeId = options.appTheme;
  const themeOf = (id) => THEMES[id] ?? appTheme(APP[appThemeId] ? appThemeId : "midnight");
  // Listbox dropdown in the app's design system (stands in for DropdownMenu + RadioGroup in the React build).
  const CHECK =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
  const CHEVRON =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
  function dropdown(el, name, groups) {
    el.innerHTML = `<button type="button" class="dd-btn" aria-haspopup="listbox" aria-expanded="false"><span class="k">${name}</span><span class="v"></span>${CHEVRON}</button><div class="dd-menu" role="listbox" tabindex="-1" aria-label="${name}" hidden></div>`;
    const btn = el.firstChild,
      menu = el.lastChild,
      opts = [];
    groups.forEach((g, gi) => {
      if (gi) menu.append(Object.assign(document.createElement("div"), { className: "dd-sep", role: "separator" }));
      if (g.label) menu.append(Object.assign(document.createElement("div"), { className: "dd-label", textContent: g.label }));
      for (const [value, text, hint] of g.items) {
        const o = document.createElement("div");
        o.role = "option";
        o.id = `${el.id}-${uid}-${opts.length}`;
        o.dataset.value = value;
        o.dataset.text = text;
        o.innerHTML = `<span>${esc(text)}</span>${hint ? `<span class="hint">${esc(hint)}</span>` : ""}${CHECK}`; // branch and folder names are untrusted
        o.onpointerenter = () => activate(o);
        o.onclick = () => {
          choose(value);
          close(true);
        };
        menu.append(o);
        opts.push(o);
      }
    });
    let value = null;
    const api = {
      onchange: null,
      get value() {
        return value;
      },
      set value(v) {
        value = v;
        const cur = opts.find((o) => o.dataset.value === v);
        btn.querySelector(".v").textContent = cur?.dataset.text ?? "";
        opts.forEach((o) => o.setAttribute("aria-selected", o === cur));
      },
    };
    const choose = (v) => {
      if (v === value) return;
      api.value = v;
      api.onchange?.();
    };
    const activate = (o) => {
      opts.forEach((x) => delete x.dataset.active);
      if (o) {
        o.dataset.active = "";
        menu.setAttribute("aria-activedescendant", o.id);
        o.scrollIntoView({ block: "nearest" });
      }
    };
    const open = () => {
      menu.hidden = false;
      dropFly(el, menu);
      btn.setAttribute("aria-expanded", "true");
      activate(opts.find((o) => o.dataset.value === value));
      menu.focus();
    };
    function close(focus) {
      menu.hidden = true;
      btn.setAttribute("aria-expanded", "false");
      if (focus) btn.focus();
    }
    btn.onclick = () => (menu.hidden ? open() : close());
    btn.onkeydown = (e) => {
      if (["ArrowDown", "ArrowUp"].includes(e.key)) {
        e.preventDefault();
        open();
      }
    };
    menu.onkeydown = (e) => {
      const i = opts.findIndex((o) => "active" in o.dataset);
      const go = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: opts.length - 1 }[e.key];
      if (go !== undefined) {
        e.preventDefault();
        activate(opts[(go + opts.length) % opts.length]);
      } else if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        if (opts[i]) choose(opts[i].dataset.value);
        close(true);
      } else if (e.key === "Escape") {
        e.preventDefault();
        close(true);
      } else if (e.key === "Tab") close(false);
    };
    if (el._outside) offDoc("pointerdown", el._outside);
    el._outside = (e) => {
      if (!el.contains(e.target)) close(false);
    };
    document.addEventListener("pointerdown", el._outside);
    return api;
  }
  const sel = dropdown($("theme"), tr("Office"), [
    { items: [["app", tr("Theo ikeTerm"), ""]] },
    { label: tr("Chủ đề riêng"), items: ["gothic", "sweet", "vampire", "cyber", "miko"].map((id) => [id, THEMES[id].name]) },
  ]);
  const ctype = dropdown($("ctype"), tr("Chibi"), [{ items: CH.STYLES.map((st, i) => [String(i), st.name, String(i + 1).padStart(2, "0")]) }]);
  // Ambience replaces the theme menu (spec section 8): the world follows ikeTerm's theme, the mood is the four menus below.
  // ponytail: the five costume themes stay in THEMES unused until the Halloween festival takes its props from them.
  sel.value = "app";
  $("theme").style.display = "none";
  try {
    Object.assign(AMB.pick, JSON.parse(store("office.ambience") ?? "{}"));
  } catch {}
  ambMenus = () => {
    const A = AMB.now ?? resolveAmbience(AMB.pick),
      auto = resolveAmbience({}),
      menu = (id, key, label, values) => {
        if (!values.includes(AMB.pick[key])) AMB.pick[key] = "auto";
        const dd = dropdown($(id), tr(label), [
          { items: [["auto", tr("Tự động"), tr(AMB_NAME[auto[key]])]] },
          { items: values.map((v) => [v, tr(AMB_NAME[v])]) },
        ]);
        dd.value = AMB.pick[key];
        dd.onchange = () => {
          AMB.pick[key] = dd.value;
          store("office.ambience", JSON.stringify(AMB.pick));
          applyAmbience();
          ambMenus(); // the weather menu offers snow only in winter
        };
      };
    menu("aSeason", "season", "Mùa", AMBIENCE.season);
    menu("aWeather", "weather", "Thời tiết", weatherChoices(A.season));
    menu("aTime", "time", "Giờ", AMBIENCE.time);
    menu("aFest", "festival", "Lễ hội", AMBIENCE.festival);
  };
  ambMenus();
  const okStyle = (v) => (v !== null && CH.STYLES[+v] ? v : null);
  ctype.value = okStyle(store("office.chibi")) ?? "0";
  sel.onchange = () => {
    store("office.theme", sel.value);
    showCard(null);
    build(themeOf(sel.value), false);
  };
  ctype.onchange = () => {
    store("office.chibi", ctype.value);
    showCard(null);
    build(themeOf(sel.value), false);
  };

  build(themeOf(sel.value));

  const dlg = $("assignDlg");
  let aWt = null;
  // ikeTerm supports Claude Code only. Codex and Gemini stay off until the owner asks for them.
  const aAgent = dropdown($("aAgent"), "Agent", [{ items: [["claude", "Claude Code"]] }]);
  aAgent.value = "claude";
  $("assign").onclick = () => openAssign();
  function openAssign(from = null, prompt = "") {
    if (!projects.length) return;
    // Worktrees grouped by project; rebuilt on each open since the list changes.
    aWt = dropdown(
      $("aWt"),
      "Worktree",
      projects.map((p) => ({ label: p.name, items: p.worktrees.map((w, i) => [`${p.name}|${i}`, w.name, w.branch]) })),
    );
    aWt.value = `${projects[0].name}|0`;
    if (from) {
      const pj = projects.find((p) => p.worktrees.some((w) => w.agents.includes(from)));
      if (pj) aWt.value = `${pj.name}|${pj.worktrees.findIndex((w) => w.agents.includes(from))}`;
    }
    $("aPrompt").value = prompt;
    dlg.showModal();
  }
  dlg.addEventListener("close", () => {
    if (dlg.returnValue !== "ok") return;
    const prompt = $("aPrompt").value.trim();
    if (prompt && aWt?.value) callbacks.assign(aWt.value, aAgent.value, prompt);
  });

  setMode(options.mode === "3d" ? "3d" : "4d");

  // ---------- live data ----------
  const known = new Map(); // agent id -> the object the scene holds, so card state (tab, session) survives polls
  let shape = "",
    prevSubs = null,
    flewFirst = false;
  function toInternal(a, room) {
    const o = known.get(a.id) ?? { id: a.id };
    Object.assign(o, {
      name: a.name,
      status: a.status,
      waitingFor: a.waitingFor ?? null,
      topic: a.topic ?? "",
      branch: a.branch ?? "",
      cpu: a.cpu ?? null,
      ask: a.ask ?? null,
      queued: a.queued ?? null,
      exited: !!a.exited,
      room,
      subs: (a.subs ?? []).map((x) => [x.type, x.description, x.done, x.id]),
      tasks: (a.tasks ?? []).map((x) => ["bash", x.description, x.running, x.id]),
    });
    o.history = record(o.id, o.status);
    known.set(a.id, o);
    return o;
  }
  /** What forces a rebuild: rooms, corners, desks, helpers and ports. Status and text alone only repaint. */
  const shapeOf = (d) =>
    JSON.stringify([
      d.projects.map((p) => [
        p.name,
        p.worktrees.map((w) => [
          w.name,
          w.branch,
          w.ports.map((x) => x.port),
          w.agents.map((a) => [a.id, a.name, a.subs.map((x) => [x.id, x.done]), a.tasks.map((x) => [x.id, x.running])]),
        ]),
      ]),
      d.yard.map((a) => a.id),
      (d.monitors ?? []).map((m) => [m.id, m.name, m.tool, m.project, m.targetName]),
    ]);
  // While the view is hidden only the newest data is kept; it is applied when the view shows again. A rebuild behind
  // the terminal cost the terminal view its frames, and nobody sees the scene then.
  let hiddenData = null;
  function update(data) {
    if (!active) {
      hiddenData = data;
      return;
    }
    const ids = new Set();
    projects = data.projects.map((p) => ({
      name: p.name,
      worktrees: p.worktrees.map((w) => ({
        name: w.name,
        branch: w.branch,
        ports: w.ports.map((x) => [x.port, x.command]),
        agents: w.agents.map((a) => (ids.add(a.id), toInternal(a, p.name))),
      })),
    }));
    rooms = projects.flatMap((p) => p.worktrees);
    yard = data.yard.map((a) => (ids.add(a.id), toInternal(a, "yard")));
    // Keep each monitor's object (its card log lives on it); refresh its fields.
    monitors = (data.monitors ?? []).map((m) => Object.assign(monitors.find((x) => x.id === m.id) ?? {}, m));
    for (const id of known.keys()) if (!ids.has(id)) known.delete(id);
    // Subagents that started or finished since the last poll become dispatch and result events.
    const subs = new Map(),
      events = [];
    for (const p of data.projects)
      for (const w of p.worktrees)
        for (const a of w.agents)
          for (const x of a.subs) {
            subs.set(x.id, x.done);
            if (prevSubs && !prevSubs.has(x.id) && !x.done) events.push(["dispatch", a.id, x.id, x.description]);
            if (prevSubs && prevSubs.get(x.id) === false && x.done) events.push(["result", a.id, x.id, x.description]);
          }
    prevSubs = subs;
    const next = shapeOf(data);
    if (next !== shape) {
      shape = next;
      const keep = selected?.data.id;
      build(themeOf(sel.value), false);
      if (keep) {
        const it = agents3d.find((x) => x.data.id === keep);
        showCard(it ?? null);
      }
      if (monOpen) showMon(watchers.find((w) => w.data.mon.id === monOpen.data.mon.id) ?? null);
      if (!flewFirst && projects.length && sized) {
        flewFirst = true;
        flyTo(roomCenters[0].pos, roomCenters[0].zoom);
        setRoomPressed(0);
      }
    } else {
      applyStatus();
      if (selected) refreshCard(selected);
      for (const w of watchers) {
        w.data.mon = monitors.find((m) => m.id === w.data.mon.id) ?? w.data.mon;
        setLamp(w);
      }
      drawWall();
      if (monOpen) showMon(watchers.find((w) => w === monOpen) ?? null);
    }
    for (const [kind, agentId, subId, desc] of events) {
      const main = agents3d.find((x) => x.data.id === agentId && !x.data.helper),
        helper = agents3d.find((x) => x.data.id === "sub:" + subId);
      const line = desc.length > 40 ? desc.slice(0, 39) + "…" : desc;
      if (kind === "dispatch") meet(main, helper, line, "Ok!", "dispatch");
      else meet(helper, main, "✓ " + line, "👍", "result");
    }
  }

  function setOptions(o) {
    if (o.mode && o.mode !== mode) setMode(o.mode);
    if (o.appTheme && o.appTheme !== appThemeId) {
      appThemeId = o.appTheme;
      if (!THEMES[sel.value]) build(themeOf(sel.value), false);
    }
    // ponytail: a language change remounts the scene from React; the strings are set once here.
  }
  function setActive(on) {
    if (active === on) return;
    active = on;
    if (on) {
      if (hiddenData) {
        const d = hiddenData;
        hiddenData = null;
        prevSubs = null; // what changed while hidden is not replayed as a burst of dispatch and result walks
        update(d);
      }
      resize();
      invalidate();
      if (selected) showCard(selected);
    } else {
      returnTerm(); // the Terminal view shows it in its pane
      if (rafId) cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }
  function destroy() {
    active = false;
    gone = true;
    returnTerm();
    if (rafId) cancelAnimationFrame(rafId);
    for (const stop of timers) stop();
    for (const undo of cleanups) undo();
    for (const el of [$("theme"), $("ctype"), $("aWt"), $("aAgent"), $("aSeason"), $("aWeather"), $("aTime"), $("aFest")])
      if (el?._outside) document.removeEventListener("pointerdown", el._outside);
    controls.dispose();
    if (world)
      world.traverse((o) => {
        o.geometry?.dispose();
        for (const m of [o.material].flat().filter(Boolean)) {
          m.map?.dispose();
          m.dispose();
        }
      });
    for (const l of [...links]) dropLink(l);
    renderer.dispose();
    renderer.forceContextLoss(); // dispose() alone keeps the WebGL context; browsers cap live contexts
    AC?.close();
    root.innerHTML = "";
    root.classList.remove("office-root");
  }
  return { update, setOptions, setActive, destroy, monitorEvent };
}
