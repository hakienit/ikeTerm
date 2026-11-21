// Office view: agents as people in a 3D office. Started from the approved previews in docs/ui-sandbox;
// src/components/OfficeView.tsx feeds it data.
// Plain JS like the preview; its types live in scene.d.ts.
import * as THREE from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { CSS2DRenderer, CSS2DObject } from "three/addons/renderers/CSS2DRenderer.js";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { RGBELoader } from "three/addons/loaders/RGBELoader.js";
import { LightProbeGenerator } from "three/addons/lights/LightProbeGenerator.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { GTAOPass } from "three/addons/postprocessing/GTAOPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { SMAAPass } from "three/addons/postprocessing/SMAAPass.js";
import { AMBIENCE, resolveAmbience, weatherChoices } from "./ambience.js";
import mapCompany from "./maps/company.js";
import "./office.css";

const MARKUP = `<div id="of-app">
  <main>
    <canvas id="of-c" tabindex="0" aria-label="Văn phòng của các agent. Bấm vào một nhân vật để xem chi tiết."></canvas>
    <div id="of-loading" role="status" hidden>Đang tải văn phòng…</div>
    <nav id="of-hud" aria-label="Office">
      <div class="grp" role="group" aria-labelledby="of-hLook"><span class="h" id="of-hLook">Giao diện</span>
        <div class="dd" id="of-aSeason"></div><div class="dd" id="of-aWeather"></div><div class="dd" id="of-aTime"></div><div class="dd" id="of-aFest"></div></div>
      <button class="chip" id="of-assign" style="color:var(--acc);border-color:var(--acc)">+ Giao việc</button>
      <span class="chip" id="of-money" role="status" hidden></span>
      <button class="chip" id="of-incidents" aria-expanded="false" aria-controls="of-incList" hidden></button>
      <button class="chip" id="of-org" aria-expanded="false" aria-controls="of-orgBox">Tổ chức</button>
      <button class="chip" id="of-missions" aria-expanded="false" aria-controls="of-missionBox"></button>
      <button class="chip" id="of-shop" aria-expanded="false" aria-controls="of-shopBox">Shop</button>
      <span class="chip" id="of-clock" role="timer"></span>
      <div class="grp" role="group" aria-labelledby="of-hRooms"><span class="h" id="of-hRooms">Phòng</span>
        <button class="chip" id="of-fit">Toàn cảnh</button>
        <span id="of-roomChips" style="display:contents"></span></div>
      <div class="grp" role="group" aria-labelledby="of-hSet"><span class="h" id="of-hSet">Cài đặt</span>
        <button class="chip" id="of-walk" aria-pressed="true">Đi lại: bật</button>
        <button class="chip" id="of-sound" aria-pressed="true">Âm báo: bật</button>
        <button class="chip" id="of-music" aria-expanded="false" aria-controls="of-player">♪ Nhạc</button>
        <button class="chip" id="of-help" aria-expanded="false" aria-controls="of-legend">? Chú thích</button></div>
    </nav>
    <aside id="of-incList" class="inc" hidden aria-label="Sự cố"></aside>
    <aside id="of-orgBox" class="inc" hidden aria-label="Sơ đồ tổ chức"></aside>
    <aside id="of-missionBox" class="inc" hidden aria-label="Nhiệm vụ"></aside>
    <aside id="of-shopBox" class="inc" hidden aria-label="Shop"></aside>
    <aside id="of-legend" hidden aria-labelledby="of-keysH">
      <h4 id="of-keysH">Phím tắt</h4>
      <dl class="keys">
        <dt><kbd>⌘/Ctrl</kbd>+<kbd>K</kbd></dt><dd>Bảng này</dd>
        <dt><kbd>⌘/Ctrl</kbd>+<kbd>B</kbd></dt><dd>Menu bên trái</dd>
        <dt><kbd>⌘/Ctrl</kbd>+<kbd>N</kbd></dt><dd>Workspace mới</dd>
        <dt><kbd>Shift</kbd>+<kbd>Tab</kbd></dt><dd>Đi lại / toàn cảnh</dd>
        <dt><kbd>W</kbd><kbd>A</kbd><kbd>S</kbd><kbd>D</kbd></dt><dd>Đi, <kbd>Shift</kbd> chạy,<kbd>Space</kbd> nhảy</dd>
        <dt>Chuột</dt><dd>Nhìn quanh; Esc hiện con trỏ, bấm cảnh để nhìn tiếp</dd>
        <dt>Cuộn</dt><dd>Gần / xa</dd>
        <dt><kbd>E</kbd></dt><dd>Nói chuyện, giao việc ở bàn trống</dd>
        <dt><kbd>F</kbd></dt><dd>Bay, <kbd>Space</kbd>/<kbd>C</kbd> lên xuống</dd>
        <dt><kbd>T</kbd>, <kbd>1</kbd>–<kbd>9</kbd></dt><dd>Checkpoint</dd>
        <dt><kbd>N</kbd></dt><dd>Agent đang chờ</dd>
        <dt><kbd>M</kbd></dt><dd>Bật / tắt bản đồ nhỏ</dd>
        <dt><kbd>P</kbd></dt><dd>Chế độ chụp ảnh: ẩn mọi lớp phủ</dd>
        <dt><kbd>V</kbd></dt><dd>Góc nhìn thứ nhất / thứ ba</dd>
      </dl>
      <h4>Chú thích</h4>
      <span class="chip"><span class="dot" style="background:var(--busy)"></span>busy: gõ phím</span>
      <span class="chip"><span class="dot" style="background:var(--waiting)"></span>waiting: bóng thoại !</span>
      <span class="chip"><span class="dot" style="background:var(--shell)"></span>shell: nhìn quanh, chờ lệnh nền</span>
      <span class="chip"><span class="dot" style="background:var(--error)"></span>stuck: hào quang đỏ, gãi đầu</span>
      <span class="chip"><span class="dot" style="background:var(--idle)"></span>idle: ngồi thoải mái, Zz</span>
      <span class="chip">bàn nhỏ cạnh bàn agent = subagent / tác vụ nền của agent đó (mỗi cái một người)</span>
      <span class="chip">đèn lồng = port dev server</span>
      <span class="chip">cùng worktree: nói tại chỗ · cùng room: main đi bộ sang · khác room: culi chạy việc</span>
      <span class="chip"><span class="dot" style="background:#7c7cf5"></span>giao việc cho subagent</span>
      <span class="chip"><span class="dot" style="background:#3ecf8e"></span>subagent trả kết quả</span>
      <span class="chip"><span class="dot" style="background:#f5a524"></span>session nhắn session</span>
      <span class="chip"><span class="dot" style="background:#c084fc"></span>worktree merge</span>
      <span class="chip">1 phòng = 1 project · 1 góc = 1 worktree · sân sau = session --bg</span>
      <span class="chip">Một tầng văn phòng: sảnh · phòng các project · phòng Monitor, nối bằng một hành lang; sân sau chạy dọc phía trước</span>
      <span class="chip">Phòng Monitor: mỗi monitor 1 người canh, đèn = trạng thái (xanh chạy, vàng có sự kiện, đỏ lỗi, xám tạm dừng)</span>
      <span class="chip">Culi (ở sảnh) chạy tin giữa các phòng · Nô lệ (ở phòng Monitor) mang sự kiện tới session đích</span>
      <p id="of-note">Kéo trái để xoay, kéo phải hoặc 2 ngón để di chuyển, cuộn để zoom. Bấm tên phòng để bay tới. Toàn bộ hình vẽ bằng code, không có asset. Chỉ vẽ khi có thay đổi, tối đa 30 fps.</p>
    </aside>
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
        <label>Việc cần làm<textarea id="of-aPrompt" rows="4" placeholder="Ví dụ: viết e2e test cho Office view"></textarea></label>
        <label class="check"><input type="checkbox" id="of-aPlan" checked> Lập kế hoạch trước, chờ tôi duyệt</label>
        <p class="hint">Mở tab agent mới trong worktree đó, dán prompt khi agent sẵn sàng. Một bàn mới xuất hiện trong góc worktree.</p>
        <p class="hint">Để trống: chỉ mở Claude ở đó.</p>
        <div class="actions"><button value="cancel" formnovalidate>Huỷ</button><button value="ok" class="primary">Giao việc</button></div>
      </form>
    </dialog>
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
  // build plan B1 (2026-11-18): everyday office and casual wear
  Business_Male_01: ["Nam · vest đen, cà vạt đỏ", "Man · black suit, red tie"],
  Business_Male_03: ["Nam · vest đen, cà vạt xanh ngọc", "Man · black suit, teal tie"],
  Business_Male_05: ["Nam · vest kẻ ô, sơ mi tím", "Man · check suit, purple shirt"],
  Male_Adult_07: ["Nam · blazer xám, sơ mi nâu", "Man · grey blazer, brown shirt"],
  Male_Adult_13: ["Nam · áo len trám", "Man · argyle sweater"],
  Male_Adult_14: ["Nam · sơ mi xám, quần kaki", "Man · grey shirt, chinos"],
  Male_Adult_17: ["Nam · áo khoác xanh trắng, mũ lưỡi trai", "Man · blue and white jacket, cap"],
  Male_Adult_20: ["Nam · hoodie nâu", "Man · brown hoodie"],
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
  Business_Female_04: ["Nữ · vest sọc tối", "Woman · dark pinstripe suit"],
  Female_Adult_12: ["Nữ · hoodie đen, quần short", "Woman · black hoodie, shorts"],
  Female_Adult_13: ["Nữ · gi-lê xám, quần jean", "Woman · grey waistcoat, jeans"],
  Female_Adult_14: ["Nữ · cardigan be, quần jean", "Woman · beige cardigan, jeans"],
  Female_Adult_15: ["Nữ · sơ mi tím, chân váy đen", "Woman · purple shirt, black skirt"],
  Female_Adult_17: ["Nữ · áo thun xanh lá, quần jean", "Woman · green T-shirt, jeans"],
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
// Collected for the 20 maps of group 1 (spec 5.1) on 2026-11-18; a map lists in its `env` the ones it draws.
export const OFFICE_ENV = {
  materials: ["brick", "floor", "plaster", "asphalt", "pavement"], // read for every map: the street round each one uses the last three
  seating: [
    "painted_wooden_bench",
    "ArmChair_01",
    "bar_chair_round_01",
    "sofa_03",
    "modern_arm_chair_01",
    "metal_stool_01",
    "mid_century_lounge_chair",
    "Ottoman_01",
    "chinese_stool",
  ],
  tables: ["round_wooden_table_01", "modern_coffee_table_01", "coffee_table_round_01", "side_table_01", "chinese_tea_table"],
  plants: ["potted_plant_01", "potted_plant_04", "potted_plant_02", "shrub_02", "fern_02"],
  storage: ["Shelf_01", "steel_frame_shelves_03", "drawer_cabinet", "modern_wooden_cabinet", "steel_frame_shelves_01", "steel_frame_shelves_02"],
  lighting: [
    "industrial_wall_lamp",
    "hanging_industrial_lamp",
    "modern_ceiling_lamp_01",
    "mounted_fluorescent_lights",
    "desk_lamp_arm_01",
    "caged_hanging_light",
    "street_lamp_01",
    "street_lamp_02",
    "security_light",
    "flood_lights",
    "Lantern_01",
    "wooden_lantern_01",
  ],
  kitchen: ["CoffeeCart_01"],
  office: [
    "binder_notebook",
    "office_notepads",
    "clipboard",
    "book_encyclopedia_set_01",
    "WetFloorSign_01",
    "projector_screen",
    "wall_clock",
    "standing_chalkboard_01",
    "classic_laptop",
  ],
  electronics: ["television_02", "security_camera_01", "vintage_spacecraft_instrument"],
  decor: ["hanging_picture_frame_01", "ceramic_pot", "chinese_screen_panels", "cannon_01"],
  industrial: [
    "modular_airduct_rectangular_01",
    "modular_industrial_pipes_01",
    "overhead_crane",
    "hand_truck",
    "tool_cart",
    "power_box_01",
    "utility_box_01",
    "propane_tank",
    "concrete_road_barrier",
    "fire_alarm",
    "korean_fire_extinguisher_01",
    "old_tyre",
  ],
  containers: [
    "planter_box_03",
    "planter_pot_clay",
    "cardboard_box_01",
    "wooden_crate_01",
    "wooden_crate_02",
    "wicker_basket_01",
    "planter_box_01",
    "Barrel_01",
    "Barrel_02",
  ],
  tools: ["rusted_spade_01", "watering_can_metal_01", "wooden_ladder", "wooden_bucket_01"],
  outdoor: ["outdoor_table_chair_set_01", "planter_box_02"],
  structures: ["modular_wooden_pier", "large_castle_door", "large_iron_gate"],
  nature: ["rock_moss_set_01"],
  props: ["vintage_suitcase"],
  food: ["bananas"],
};
/** The scenery the shared code draws on every map (the kit's real props); a map's own pieces are in its `env` list. */
/** Every map in menu order, grouped by the draft set it comes from: its id, its id in docs/office-maps.html and the
 * layout drafts (docs/ui-sandbox/2026-11-17-office-layouts.html), its name and its set. */
export const OFFICE_MAPS = [["company", "G1", "Công ty", "Công ty"]];
/** The maps chosen in Settings → Asset Office (localStorage "office.maps"), in menu order; the open floor when none is. */
export function activeMaps() {
  let on = [];
  try {
    on = JSON.parse(localStorage.getItem("office.maps") ?? "[]");
  } catch {}
  const ids = OFFICE_MAPS.map((m) => m[0]).filter((id) => on.includes(id));
  return ids.length ? ids : ["company"];
}
/** Saves the chosen maps and tells a mounted Office view, which builds its menu (and map, if dropped) again. */
export function setActiveMaps(ids) {
  try {
    localStorage.setItem("office.maps", JSON.stringify(ids));
  } catch {}
  dispatchEvent(new Event("office-maps"));
}
/**
 * What lies outside each map, so that no two look alike (the user: "phải khác biệt mỗi map"). The ground, the street,
 * the lamps, what stands on the pavement, and the buildings across the street and behind.
 */
export const OUTSIDE = {
  // the row of rooms: a high street of small shops, grass verges
  strip: {
    ground: "grass",
    road: 8,
    lamp: "street_lamp_01",
    props: ["planter_box_02", "shrub_02"],
    build: "shops",
    h: [4, 7],
    streetTrees: true,
    trees: 10,
    seed: 3,
  },
  // the brick loft: an old warehouse district, wider lots, barrels and crates by the walls
  loft: {
    ground: "pavement",
    road: 10,
    lamp: "street_lamp_02",
    props: ["Barrel_02", "wooden_crate_01", "old_tyre"],
    build: "warehouse",
    h: [6, 10],
    seed: 5,
  },
  // the open floor: the business district, glass-banded office blocks
  pods: {
    ground: "pavement",
    road: 11,
    lamp: "street_lamp_01",
    props: ["shrub_02", "planter_box_02"],
    build: "offices",
    h: [8, 16],
    streetTrees: true,
    seed: 7,
  },
  // the department floor: the same business district as the open floor, another block of it
  dept: {
    ground: "pavement",
    road: 11,
    lamp: "street_lamp_01",
    props: ["shrub_02", "planter_box_02"],
    build: "offices",
    h: [8, 16],
    streetTrees: true,
    seed: 109,
  },
  // the garage: a quiet residential street, houses with pitched roofs and gardens
  garage: {
    ground: "grass",
    road: 6,
    lamp: "street_lamp_02",
    props: ["shrub_02", "fern_02", "wooden_crate_02"],
    build: "houses",
    h: [3, 5],
    streetTrees: true,
    trees: 12,
    seed: 11,
  },
  // the glass corridor: a business park, lawns, low glass pavilions
  corridor: {
    ground: "grass",
    road: 0, // a business park among lawns and trees, by a lake: no street past it
    trees: 34,
    lake: true,
    lamp: "street_lamp_01",
    props: ["planter_box_02", "outdoor_table_chair_set_01", "shrub_02"],
    build: "pavilions",
    h: [3.5, 7],
    seed: 13,
  },
  // the 1990s cubicles: an office park with its car park, beige concrete blocks, barriers and power boxes
  cubicles: {
    ground: "pavement",
    road: 14,
    parking: true,
    lamp: "street_lamp_01",
    props: ["concrete_road_barrier", "power_box_01"],
    build: "concrete",
    h: [7, 11],
    seed: 17,
  }, // the Scrum room: a creative district, painted brick lofts with big steel windows
  noc: { ground: "pavement", road: 10, lamp: "street_lamp_01", props: ["utility_box_01", "power_box_01"], build: "glass", h: [12, 22], seed: 29 },
  // the data centre: an industrial estate, corrugated metal sheds, barriers and utility boxes
  datacenter: {
    ground: "pavement",
    road: 12,
    lamp: "street_lamp_01",
    props: ["concrete_road_barrier", "utility_box_01"],
    build: "sheds",
    h: [5, 8],
    fence: true,
    seed: 37,
  },
  // the RGB studio: a night street of shops with neon over their windows
  rgb: { ground: "pavement", road: 8, lamp: "street_lamp_02", props: ["Barrel_02", "planter_box_01"], build: "neon", h: [4, 9], seed: 41 },
  // the campus: a quiet suburban road beyond its hedge, low houses across the fields
  campus: { ground: "grass", road: 0, props: [], build: null, trees: 60, hills: true, lake: true, seed: 43 }, // open country: meadows, woods, hills, a lake
  // the Japanese house: a hillside garden, woods round it, hills beyond
  zen: { ground: "grass", road: 0, props: [], build: null, trees: 50, hills: true, seed: 47 },
  // the farm: a patchwork of neighbours' fields, hedgerow trees, hills
  farm: { ground: "grass", road: 0, props: [], build: null, trees: 30, hills: true, fields: true, seed: 59 },
  // the castle: meadows and woods round its moat, hills beyond
  castle: { ground: "grass", road: 0, props: [], build: null, trees: 45, hills: true, seed: 61 },
  // the floating market: the river, houses on stilts along it, palms on the far bank
  market: { ground: "grass", road: 0, props: [], build: "stilts", h: [3.5, 5], river: true, seed: 67 },
  // the pipeline factory: an industrial park, sheds, a car park
  factory: {
    ground: "pavement",
    road: 14,
    parking: true,
    lamp: "street_lamp_01",
    props: ["concrete_road_barrier", "propane_tank"],
    build: "sheds",
    h: [6, 10],
    seed: 73,
  },
  // the snow train: snowfields, pines, mountains; the ground lies at the foot of the platform
  train: { ground: "snow", groundY: -1.4, road: 0, props: [], build: null, trees: 60, hills: true, pines: true, seed: 79 },
  // the airport: the apron round the terminal, a runway behind, grass and hills beyond
  airport: { ground: "pavement", groundY: -3.0, road: 0, props: [], build: null, runway: true, hills: true, seed: 83 },
  // the spaceport: sand and scrub by the sea
  launch: { ground: "sand", road: 0, props: [], build: null, sea: true, trees: 14, seed: 89 },
  // the tech HQ: a campus of glass office blocks along a tree-lined street
  hq: { ground: "pavement", road: 11, lamp: "street_lamp_01", props: ["planter_box_02", "shrub_02"], build: "glass", h: [10, 18], streetTrees: true, seed: 97 },
  // the cutaway tower: downtown at sunset, towers of glass and concrete across a wide avenue
  cutaway: {
    ground: "pavement",
    road: 14,
    lamp: "street_lamp_01",
    props: ["planter_box_02", "power_box_01"],
    build: "glass",
    h: [18, 34],
    streetTrees: true,
    seed: 101,
  },
  // the tube-house street: a busy town street, more tube houses across it, trees along the kerb
  street: {
    ground: "pavement",
    road: 9,
    lamp: "street_lamp_02",
    props: ["planter_box_01", "Barrel_02"],
    build: "shops",
    h: [8, 15],
    streetTrees: true,
    seed: 103,
  },
  // the sailing ship: open water round the pier, a far shore of palms, hills beyond
  ship: { ground: "grass", road: 0, props: [], build: null, river: true, hills: true, seed: 107 },
  // the dam: a mountain gorge, pine woods and hills round it
  dam: { ground: "grass", groundY: -2.2, road: 0, props: [], build: null, trees: 50, hills: true, pines: true, seed: 109 },
  // the treehouse village: deep forest all round, hills beyond
  treehouse: { ground: "grass", road: 0, props: [], build: null, trees: 80, hills: true, seed: 113 },
  // the step pyramid: open desert, sand to the horizon
  pyramid: { ground: "sand", road: 0, props: [], build: null, seed: 127 },
  scrum: { ground: "pavement", road: 9, lamp: "street_lamp_02", props: ["planter_box_01", "shrub_02"], build: "lofts", h: [6, 12], seed: 23 },
};
// the company office (master plan phase D): a business street, office blocks across it
OUTSIDE.company = { ...OUTSIDE.pods, road: 0 }; // its own street in front is part of the map (walkable), drawn by the map
OUTSIDE.default = OUTSIDE.pods;
/** The scenery the outside of map `id` draws. */
export const outsideEnv = (id) => {
  const o = OUTSIDE[id] ?? OUTSIDE.default;
  return [o.lamp, ...o.props].filter(Boolean);
};
/** The scenery each map draws of its own (its `env` list), by map id: Settings groups the assets by it. */
export const OFFICE_MAP_ENV = Object.fromEntries(
  Object.entries({ company: mapCompany }).map(
    ([id, map]) => [id, [...map({}).env, ...outsideEnv(id)]], // its rooms' scenery and its outside's
  ),
);
export const ENV_SHARED = ["CoffeeCart_01", "modern_arm_chair_01", "potted_plant_04", "steel_frame_shelves_03"];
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
/** Loads the scenery from `base`env/: the materials and the models `ids` (all by default). Optional: a missing file only leaves its piece out. */
export const officeEnv = (base, ids) =>
  Promise.allSettled(
    Object.entries(OFFICE_ENV).flatMap(([kind, names]) =>
      names.filter((n) => !ids || kind === "materials" || ids.includes(n)).map((n) => officeAsset(`${base}env/${kind}/${n}.js`)),
    ),
  );
/**
 * Loads people from `base`people/: every clip, and the avatars `ids` (all of them by default), one file each, each adding
 * its part to window.WALK. A file already read is not read again.
 */
export const officePeople = (base, ids = Object.keys(OFFICE_PEOPLE)) =>
  Promise.all([...ids, ...OFFICE_CLIPS.map((c) => "clips/" + c)].map((f) => officeAsset(`${base}people/${f}.js`)));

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
  const EN = {
    "Một tầng văn phòng: sảnh · phòng các project · phòng Monitor, nối bằng một hành lang; sân sau chạy dọc phía trước":
      "One office floor: lobby · project rooms · Monitor room, joined by a corridor; the yard runs along the front",
    "Phòng Monitor: mỗi monitor 1 người canh, đèn = trạng thái (xanh chạy, vàng có sự kiện, đỏ lỗi, xám tạm dừng)":
      "Monitor room: one watcher per monitor, lamp = state (green running, amber event, red error, grey paused)",
    "Culi (ở sảnh) chạy tin giữa các phòng · Nô lệ (ở phòng Monitor) mang sự kiện tới session đích":
      "The porter (lobby) carries messages between rooms · the slave (Monitor room) takes events to the target session",
    Sảnh: "Lobby",
    "Sảnh · lễ tân": "Lobby · reception",
    "Phòng họp": "Meeting room",
    "Phòng Monitor": "Monitor room",
    "Chưa có monitor": "No monitors yet",
    "Lượt chạy": "Runs",
    "khách hàng hài lòng {n}%": "client satisfaction {n}%",
    "Hôm qua xong phần API.": "Finished the API yesterday.",
    "Hôm nay làm test.": "Tests today.",
    "Không bị chặn gì.": "Nothing blocking.",
    "Cần review PR.": "Need a PR review.",
    "Đang dọn nợ kỹ thuật.": "Paying down tech debt.",
    "Tuyệt vời!": "Brilliant!",
    "Xong rồi!": "Done!",
    "Chúc mừng cả đội!": "Well done, team!",
    "Làm tốt lắm!": "Great work!",
    "Nhiệm vụ": "Missions",
    "Nhiệm vụ {d}/{n} · Cấp {l}": "Missions {d}/{n} · Level {l}",
    "Khởi đầu": "The beginning",
    "Mở agent đầu tiên": "Open the first agent",
    "Bàn giao đầu tiên": "First delivery",
    "Duyệt một bàn giao từ thẻ agent": "Approve a delivery from an agent's card",
    "Merge đầu tiên": "First merge",
    "Một PR/MR của agent được merge": "An agent's PR/MR is merged",
    "Công ty cấp {l}": "Company level {l}",
    "Cấp sau mở {m} khi doanh thu ảo đạt {v}.": "The next level opens {m} at {v} of virtual revenue.",
    "Đã mở mọi phòng.": "Every room is open.",
    "Shop nội thất": "Decor shop",
    "Chưa có dữ liệu doanh thu: ví mở khi doanh thu ảo đọc xong.": "No revenue data yet: the wallet opens once the virtual revenue is read.",
    "Ví {w}: lãi ảo trừ những gì đã mua. Không phải tiền thật.": "Wallet {w}: virtual profit less what was bought. Not real money.",
    Ví: "Wallet",
    Mua: "Buy",
    "Đã có": "Owned",
    "Cây lớn hai bên cửa": "Big plants by the door",
    "Thảm sảnh": "Lobby rug",
    "Cây cuối lối đi": "Plants at the aisle's ends",
    "Tranh tường": "Wall painting",
    "Biển neon": "Neon sign",
    "Kệ sách phòng CEO": "CEO's bookshelf",
    "Máy pha cà phê xịn": "Espresso machine",
    "Quả địa cầu cổ": "Antique globe",
    "Máy arcade": "Arcade cabinet",
    "Bể cá": "Aquarium",
    "Máy tính CEO: nhiệm vụ và cấp công ty": "CEO computer: missions and company level",
    "Bảng dự án: sơ đồ tổ chức": "Project board: org chart",
    "Họp ngay": "Start a meeting",
    "Cửa hàng nội thất": "Furniture store",
    "Tòa khách hàng": "Clients' building",
    "Khu phố": "Street",
    "Công ty": "Company",
    "Phòng CEO": "CEO office",
    "Căng tin": "Cafeteria",
    "Máy chủ · AI Ops": "Servers · AI Ops",
    "Tầng 2": "Second floor",
    "Sân thượng": "Roof terrace",
    "{m} mở khoá khi doanh thu ảo đạt {v}.": "{m} opens at {v} of virtual revenue.",
    khoá: "locked",
    "Tổ chức": "Organisation",
    "Sơ đồ tổ chức": "Org chart",
    "{n} nhân viên": "{n} employees",
    "phòng ban": "department",
    nhóm: "team",
    "trưởng nhóm": "lead",
    "{s} trợ lý": "{s} helpers",
    "chưa có ai": "nobody yet",
    rảnh: "idle",
    "chờ bạn": "waiting for you",
    "chạy lệnh nền": "running a command",
    "Bàn giao": "Delivery",
    "Duyệt bàn giao": "Approve delivery",
    "Đã duyệt bàn giao {c}": "Delivery approved at {c}",
    "Xem thay đổi": "Review changes",
    "Không đọc được commit": "Cannot read the commit",
    "Sự cố {n}": "Incidents {n}",
    "Sự cố": "Incidents",
    "Sự cố đang mở": "Open incidents",
    "tab đóng khi đang làm": "tab closed mid-work",
    "nghiêm trọng": "critical",
    cao: "high",
    "Giao người khác": "Reassign",
    "Không có sự cố.": "No incidents.",
    "Không có agent nào rảnh để giao lại.": "No idle agent to reassign to.",
    "Lập kế hoạch trước, chờ tôi duyệt": "Plan first, wait for my approval",
    "Lập kế hoạch trước: phân tích yêu cầu, chia việc, nêu rủi ro, rồi dừng lại chờ tôi duyệt. Chưa sửa file nào.":
      "Plan first: analyse the request, break it into tasks, state the risks, then stop and wait for my approval. Do not change any file yet.",
    "Kế hoạch chờ duyệt": "Plan awaiting approval",
    "Duyệt kế hoạch": "Approve plan",
    "Lập lại": "Plan again",
    "Duyệt kế hoạch. Bắt đầu làm theo kế hoạch.": "Plan approved. Start the work as planned.",
    "Chưa duyệt kế hoạch. Lập lại: gọn hơn, nêu rõ rủi ro và cách kiểm tra.": "Plan not approved. Plan again: shorter, with the risks and how to check stated.",
    kẹt: "stuck",
    "token ra": "tokens out",
    lệnh: "tools",
    "Chạy lại": "Run again",
    "Đã gửi": "Sent",
    "Doanh thu ảo": "Virtual revenue",
    Lãi: "Profit",
    "Chi phí AI {cost}: quy ước của game theo token thật đã dùng ({out} token ra). Lãi = doanh thu − chi phí.":
      "AI cost {cost}: a game rule on the real tokens used ({out} tokens out). Profit = revenue − cost.",
    "Doanh thu ảo (không phải tiền thật), từ việc agent làm thật: {commits} commit × {c} · {prs} PR/MR mở × {p} · {merged} đã merge × {m}":
      "Virtual revenue (not real money), from the agents' real work: {commits} commits × {c} · {prs} PRs/MRs opened × {p} · {merged} merged × {m}",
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
    "Văn phòng của các agent. Bấm vào một nhân vật để xem chi tiết.": "Your agents' office. Click a character for details.",
    "Đang tải văn phòng…": "Loading the office…",
    "+ Giao việc": "+ Assign task",
    "Toàn cảnh": "Overview",
    "giảm chuyển động": "reduce motion",
    "sân sau": "Yard",
    "busy: gõ phím": "busy: typing",
    "waiting: bóng thoại !": "waiting: speech bubble !",
    "shell: nhìn quanh, chờ lệnh nền": "shell: looking around, waiting on a background command",
    "stuck: hào quang đỏ, gãi đầu": "stuck: red aura, scratching the head",
    "idle: ngồi thoải mái, Zz": "idle: at ease, Zz",
    "bàn nhỏ cạnh bàn agent = subagent / tác vụ nền của agent đó (mỗi cái một người)":
      "small desk beside an agent's = that agent's subagents and background tasks (one person each)",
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
    "Phím tắt": "Shortcuts",
    "Chú thích": "Legend",
    "Bảng này": "This panel",
    "Menu bên trái": "Left menu",
    "Workspace mới": "New workspace",
    "Đi lại / toàn cảnh": "Walk / overview",
    "Đi,": "Walk,",
    chạy: "run",
    "chạy,": "run,",
    nhảy: "jump",
    Chuột: "Mouse",
    "Nhìn quanh; Esc hiện con trỏ, bấm cảnh để nhìn tiếp": "Look around; Esc shows the cursor, click the scene to look again",
    Cuộn: "Scroll",
    "Gần / xa": "Zoom",
    "Nói chuyện, giao việc ở bàn trống": "Talk; assign a task at a free desk",
    "Bay,": "Fly,",
    "Agent đang chờ": "Waiting agent",
    "Bật / tắt bản đồ nhỏ": "Show / hide the minimap",
    "Chế độ chụp ảnh: ẩn mọi lớp phủ": "Photo mode: hide every overlay",
    "Góc nhìn thứ nhất / thứ ba": "First / third person",
    "Giao diện": "Appearance",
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
    Culi: "Porter",
    "Nô lệ": "Slave",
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
    "Để trống: chỉ mở Claude ở đó.": "Leave it empty to only open Claude there.",
    "Bàn trống": "Free desk",
    "Giao việc ở": "Assign a task at",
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
    "app đang dùng": "current",
    Office: "Office",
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
    "Cửa gara": "Garage door",
    "Kệ server": "Server shelf",
    "Sofa · chạy nền": "Sofa · background",
    "Bản đồ": "Map",
    Gốc: "Original",
    "Văn phòng IT": "IT offices",
    "Bộ 1 · A–J": "Set 1 · A–J",
    "Bộ 2 · K–T": "Set 2 · K–T",
    "Dãy phòng": "Row of rooms",
    "Loft gạch": "Brick loft",
    "Sàn mở": "Open floor",
    "Hành lang phòng kính": "Glass corridor",
    "Mê cung cubicle": "Cubicle farm",
    "Tầng cao ốc": "Tower floor",
    "Gara khởi nghiệp": "Garage start-up",
    "Phòng Scrum": "Scrum room",
    "Trung tâm NOC": "NOC centre",
    "Phòng máy chủ": "Server hall",
    "Studio RGB": "RGB studio",
    "Khuôn viên": "Campus",
    "Nhà vườn Nhật": "Japanese garden house",
    "Nông trại": "Farm",
    "Lâu đài": "Castle",
    "Chợ nổi": "Floating market",
    "Đại xưởng pipeline": "Pipeline factory",
    "Đoàn tàu tuyết": "Snow train",
    "Sân bay": "Airport",
    "Bãi phóng": "Launch site",
    "Trụ sở hai tầng": "Two-storey HQ",
    "Nhà kính bậc thang": "Terraced greenhouse",
    "Cao ốc cắt lớp": "Cutaway tower",
    "Phố nhà ống": "Tube-house street",
    "Thuyền buồm": "Sailing ship",
    "Đập thủy điện": "Hydro dam",
    "Làng nhà cây": "Treehouse village",
    "Kim tự tháp bậc": "Step pyramid",
    "Trạm quỹ đạo": "Orbital station",
    "Siêu tháp trên mây": "Tower above the clouds",
    "Hẻm phố neon": "Neon canyon",
    "Thành phố dưới biển": "Undersea city",
    "Thành phố bo mạch": "Circuit-board city",
    "Cây Git khổng lồ": "Giant Git tree",
    "Thành trì trên mây": "Citadel in the clouds",
    "Hành tinh tí hon": "Tiny planet",
    "Mạng neon": "Neon graph",
    "Tổ kiến dưới đất": "Underground nest",
    "Văn phòng tí hon": "Tiny office",
    "Bản đồ metro": "Metro map",
    "Team làm từ xa": "Remote team",
    "Tầng phòng ban": "Department floor",
    "Thư viện": "Library",
    "Thư viện · chạy nền": "Library · background",
    "Góc nghỉ": "Break-out lounge",
    "Quán cà phê · ban công": "Café · balcony",
    "Cà phê · ban công · chạy nền": "Café · balcony · background",
    "Ô lễ tân · sảnh": "Reception tile · lobby",
    "Tủ server ở nhà · Monitor": "Home server rack · Monitor",
    "Depot · chạy nền": "Depot · background",
    "Ga đầu tuyến · sảnh": "Terminus · lobby",
    "Ga trung chuyển · Monitor": "Interchange · Monitor",
    "Phòng PM · văn phòng ga": "PM room · station office",
    "Xấp giấy nhớ": "Sticky notes",
    "Giấy nhớ · chạy nền": "Sticky notes · background",
    "Tấm lót chuột · sảnh": "Mouse pad · lobby",
    "Laptop · Monitor": "Laptop · Monitor",
    "Phòng PM · điện thoại": "PM room · phone",
    "Hầm nấm": "Mushroom store",
    "Hầm nấm · chạy nền": "Mushroom store · background",
    "Cửa hang · sảnh": "Burrow mouth · lobby",
    "Cửa hang": "Burrow mouth",
    "Hang đầu · Monitor": "First cave · Monitor",
    "Giếng thang": "Stair shaft",
    "Ô rìa": "Edge tiles",
    "Ô rìa · chạy nền": "Edge tiles · background",
    "Cổng dịch chuyển · sảnh": "Teleport gate · lobby",
    "Lõi · Monitor": "Core · Monitor",
    "Bãi biển": "Beach",
    "Bãi biển · chạy nền": "Beach · background",
    "Sân bay vũ trụ · sảnh": "Spaceport · lobby",
    "Cực bắc · Monitor": "North pole · Monitor",
    "Boong khinh khí cầu": "Balloon deck",
    "Đảo bến · sảnh": "Dock island · lobby",
    "Đảo cao nhất · Monitor": "Highest island · Monitor",
    "Lá rụng (stash)": "Fallen leaves (stash)",
    "Lá rụng · stash · chạy nền": "Fallen leaves · stash · background",
    "Gốc cây · sảnh": "Root · lobby",
    "Tán đỉnh · Monitor": "Crown · Monitor",
    "Phòng PM · commit": "PM room · commit",
    "Quạt tản nhiệt": "Cooling fan",
    "Quạt tản nhiệt · chạy nền": "Cooling fan · background",
    "Cổng I/O · sảnh": "I/O ports · lobby",
    "CPU · Monitor": "CPU · Monitor",
    "Phòng PM · BIOS": "PM room · BIOS",
    "Vòm quan sát": "Observation dome",
    "Vòm quan sát · chạy nền": "Observation dome · background",
    "Âu tàu ngầm · sảnh": "Submarine pen · lobby",
    "Vòm trung tâm · Monitor": "Central dome · Monitor",
    "Quán mì đêm": "Night noodle stall",
    "Quán mì · chạy nền": "Noodle stall · background",
    "Cổng neon · sảnh": "Neon gate · lobby",
    "Cầu cao nhất · Monitor": "Top bridge · Monitor",
    "Khinh khí cầu": "Hot-air balloon",
    "Khinh khí cầu · chạy nền": "Hot-air balloon · background",
    "Sàn đáp · sảnh": "Landing deck · lobby",
    "Vương miện · Monitor": "Crown · Monitor",
    "Vườn thủy canh": "Hydroponic garden",
    "Vườn thủy canh · chạy nền": "Hydroponic garden · background",
    "Bến tàu con thoi · sảnh": "Shuttle dock · lobby",
    "Đài chỉ huy · Monitor": "Command hub · Monitor",
    "Ốc đảo": "Oasis",
    "Ốc đảo · chạy nền": "Oasis · background",
    "Quảng trường · sảnh": "Plaza · lobby",
    "Đền · Monitor": "Temple · Monitor",
    "Phòng PM · lều": "PM room · pavilion",
    "Lửa trại": "Campfire",
    "Lửa trại · chạy nền": "Campfire · background",
    "Trại · sảnh": "Camp · lobby",
    "Chòi quan sát · Monitor": "Lookout · Monitor",
    "Phòng PM · nhà gỗ": "PM room · log cabin",
    "Bến thuyền hồ chứa": "Reservoir dock",
    "Bến thuyền · chạy nền": "Boat dock · background",
    "Cầu · sảnh": "Bridge · lobby",
    "Hành lang điều khiển · Monitor": "Control gallery · Monitor",
    "Phòng PM · trạm gác": "PM room · guard post",
    "Câu cá": "Fishing",
    "Câu cá · chạy nền": "Fishing · background",
    "Mũi tàu": "Bow",
    "Cầu cảng · sảnh": "Pier · lobby",
    "Buồng lái · Monitor": "Helm · Monitor",
    "Phòng PM · trạm cảng": "PM room · harbour office",
    "Quán trà đá": "Iced-tea stall",
    "Trà đá · chạy nền": "Iced tea · background",
    "Cà phê · sảnh": "Café · lobby",
    "Trạm Monitor": "Monitor station",
    "Vườn sân thượng": "Roof garden",
    "Vườn sân thượng · chạy nền": "Roof garden · background",
    "Cầu thang": "Stairs",
    "Vĩ mô": "Macro",
    "Pantry · chạy nền": "Pantry · background",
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
    "Độ nhạy chuột": "Mouse sensitivity",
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
  // The world follows ikeTerm's own theme (src/lib/themes.ts palettes), in a plain modern studio; ambience sets the mood.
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
      font: "Nunito",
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
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 400);
  // Post-processing at quality level 0: ambient occlusion darkens corners, the floor under furniture and where people
  // touch the ground; a faint bloom lets lamps and screens glow. The output pass applies the renderer's tone mapping.
  // Lower levels draw the plain scene. ponytail: one sample count for all.
  const post = new EffectComposer(renderer, new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType }));
  const postScene = new RenderPass(scene, camera);
  const ao = new GTAOPass(scene, camera, 1, 1);
  ao.updateGtaoMaterial({ radius: 1, distanceExponent: 1.5, thickness: 1.5, scale: 2, samples: 12 });
  ao.updatePdMaterial({ lumaPhi: 10, depthPhi: 2, normalPhi: 3, radius: 6, rings: 2, samples: 12 });
  // GPU memory (master plan A7c): the occlusion and its denoise run at half resolution with no depth buffer (they are
  // full-screen passes; shadow in corners is soft anyway), and the normals fit 8 bits. Depth stays full size: the
  // reflections and the lens read it.
  ao.normalRenderTarget.texture.type = THREE.UnsignedByteType;
  for (const rt of [ao.gtaoRenderTarget, ao.pdRenderTarget]) rt.depthBuffer = false;
  const aoSize = ao.setSize.bind(ao);
  ao.setSize = (w, h) => {
    aoSize(w, h);
    const hw = Math.max(1, w >> 1),
      hh = Math.max(1, h >> 1);
    ao.gtaoRenderTarget.setSize(hw, hh);
    ao.pdRenderTarget.setSize(hw, hh);
    ao.gtaoMaterial.uniforms.resolution.value.set(hw, hh);
    ao.pdMaterial.uniforms.resolution.value.set(hw, hh);
  };
  // glass and other see-through surfaces cast no occlusion on what is behind them
  const aoHide = ao.overrideVisibility.bind(ao);
  ao.overrideVisibility = () => {
    aoHide();
    scene.traverse((o) => o.isMesh && o.material?.transparent && (o.visible = false));
  };
  // The lens of the walk view, on the linear picture before the bloom, from the depth the AO pass already drew:
  // camera motion blur (each pixel's world point projected with last frame's camera gives its streak) and depth of
  // field (sharp at the player, a disc blur growing with the distance from it). ponytail: camera motion only, people
  // walking past are not streaked; a per-object velocity buffer would add that.
  const lens = new ShaderPass({
    uniforms: {
      tDiffuse: { value: null },
      tDepth: { value: null },
      near: { value: 0.1 },
      far: { value: 100 },
      focus: { value: 4 },
      aperture: { value: 0 },
      shutter: { value: 0 },
      px: { value: new THREE.Vector2(1, 1) },
      invVP: { value: new THREE.Matrix4() },
      prevVP: { value: new THREE.Matrix4() },
    },
    vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: /* glsl */ `
      uniform sampler2D tDiffuse, tDepth;
      uniform float near, far, focus, aperture, shutter;
      uniform vec2 px;
      uniform mat4 invVP, prevVP;
      varying vec2 vUv;
      float viewZ(float d) { return 2.0 * near * far / (far + near - (d * 2.0 - 1.0) * (far - near)); }
      float coc(vec2 uv) {
        float d = texture2D(tDepth, uv).x;
        if (d >= 1.0) return 1.0;
        float z = viewZ(d);
        return clamp(abs(z - focus) / z * aperture, 0.0, 1.0);
      }
      void main() {
        vec2 uv = vUv;
        float d = texture2D(tDepth, uv).x;
        vec3 c = texture2D(tDiffuse, uv).rgb;
        // motion blur: where this pixel's world point was on screen last frame
        if (shutter > 0.0 && d < 1.0) {
          vec4 w = invVP * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
          vec4 prev = prevVP * vec4(w.xyz / w.w, 1.0);
          vec2 v = (uv - (prev.xy / prev.w * 0.5 + 0.5)) * shutter;
          float l = length(v);
          if (l > 0.035) v *= 0.035 / l;
          if (l * 600.0 > 1.0) {
            vec3 sum = c;
            for (int i = 1; i < 8; i++) sum += texture2D(tDiffuse, uv - v * (float(i) / 7.0 - 0.5)).rgb;
            c = sum / 8.0;
          }
        }
        // depth of field: a golden-angle disc, each sample weighted by its own blur so a sharp near edge does not smear
        float r = coc(uv);
        if (aperture > 0.0 && r > 0.04) {
          vec3 sum = c;
          float wsum = 1.0;
          for (int i = 1; i < 20; i++) {
            float a = float(i) * 2.39996, rr = sqrt(float(i) / 20.0) * r * 14.0;
            vec2 o = uv + vec2(cos(a), sin(a)) * rr * px;
            float w = smoothstep(0.0, 0.25, coc(o));
            sum += texture2D(tDiffuse, o).rgb * w;
            wsum += w;
          }
          c = sum / wsum;
        }
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  lens.uniforms.tDepth.value = ao.depthTexture; // after: ShaderPass clones its uniforms
  const lensVP = new THREE.Matrix4(),
    lensPrev = new THREE.Matrix4(),
    lensHead = new THREE.Vector3();
  let lensCam = null;
  // See-through obstruction, walk view only: whatever stands between the camera and the player's head is drawn with
  // three pixels of four left out (a dither), so walls, glass frames and plants never hide the player. One shared
  // uniform, patched into every lit material of the world once per build.
  const WALK_FADE = { value: new THREE.Vector4() },
    fadeSeen = new WeakSet();
  let fadeKey = "";
  function fadePatch(m) {
    if (fadeSeen.has(m) || !(m.isMeshStandardMaterial || m.isMeshLambertMaterial)) return;
    fadeSeen.add(m);
    const before = m.onBeforeCompile,
      key = m.customProgramCacheKey;
    m.onBeforeCompile = (sh, r) => {
      before?.call(m, sh, r);
      sh.uniforms.uWalkFade = WALK_FADE;
      sh.fragmentShader =
        "uniform vec4 uWalkFade;\n" +
        sh.fragmentShader.replace(
          "#include <clipping_planes_fragment>",
          `#include <clipping_planes_fragment>
          if (uWalkFade.w > 0.0) {
            vec3 f = -vViewPosition, h = uWalkFade.xyz;
            float L = length(h), t = dot(f, h / L);
            if (t > 0.25 && t < L - 0.6 && length(f - h / L * t) < 0.75 && mod(floor(gl_FragCoord.x) + 2.0 * floor(gl_FragCoord.y), 4.0) > 0.5) discard;
          }`,
        );
    };
    m.customProgramCacheKey = () => (key ? key.call(m) : "") + "|fade";
    m.needsUpdate = true;
  }
  function fadeApply(cam) {
    WALK_FADE.value.w = 0;
    if (!cam.isPerspectiveCamera || !world || WK.y > 1.2 || WK.fly) return;
    const k = world.uuid + (WK.batch?.done ? "b" : "") + PPL.list.length;
    if (k !== fadeKey) {
      fadeKey = k;
      scene.traverse((o) => o.isMesh && [o.material].flat().forEach((m) => m && fadePatch(m))); // people too: one may stand in the way
    }
    v3y.set(WK.pos.x, WK.y + 1.6, WK.pos.z).applyMatrix4(cam.matrixWorldInverse);
    WALK_FADE.value.set(v3y.x, v3y.y, v3y.z, 1);
  }
  /** The lens's numbers for this frame: on in walk view only, with last frame's camera for the motion blur. */
  function lensApply(cam) {
    const u = lens.uniforms;
    lens.enabled = lens.allowed !== false && ao.enabled && cam.isPerspectiveCamera; // allowed: the previews switch it off
    if (!lens.enabled) return void (lensCam = null);
    cam.updateMatrixWorld();
    lensVP.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    if (lensCam !== cam) lensPrev.copy(lensVP); // the first frame of a walk has nothing to streak from
    lensCam = cam;
    u.prevVP.value.copy(lensPrev);
    u.invVP.value.copy(lensVP).invert();
    lensPrev.copy(lensVP);
    u.near.value = cam.near;
    u.far.value = cam.far;
    u.focus.value = cam.position.distanceTo(lensHead.copy(WK.pos).setY(WK.pos.y + 1.2));
    u.aperture.value = 0.35;
    u.shutter.value = 0.5;
    const c = renderer.domElement;
    u.px.value.set(1 / c.width, 1 / c.height).multiplyScalar(renderer.getPixelRatio());
  }
  // Screen-space reflections on floors, walk view only: from the depth and normals the AO pass already drew (no extra
  // scene render), each floor pixel marches its mirrored view ray through the depth buffer and, where it meets a
  // surface, adds that pixel's colour weighted by Fresnel, so a polished floor shows people, desks and windows. Only
  // what is on screen can reflect. ponytail: 24 steps, one strength for every floor; per-material gloss if carpets
  // look too shiny.
  const ssr = new ShaderPass({
    uniforms: {
      tDiffuse: { value: null },
      tDepth: { value: null },
      tNormal: { value: null },
      proj: { value: new THREE.Matrix4() },
      invProj: { value: new THREE.Matrix4() },
      viewToWorld: { value: new THREE.Matrix3() },
      strength: { value: 0 },
    },
    vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: /* glsl */ `
      uniform sampler2D tDiffuse, tDepth, tNormal;
      uniform mat4 proj, invProj;
      uniform mat3 viewToWorld;
      uniform float strength;
      varying vec2 vUv;
      vec3 viewPos(vec2 uv) {
        vec4 p = invProj * vec4(uv * 2.0 - 1.0, texture2D(tDepth, uv).x * 2.0 - 1.0, 1.0);
        return p.xyz / p.w;
      }
      void main() {
        vec4 src = texture2D(tDiffuse, vUv);
        gl_FragColor = src;
        float d = texture2D(tDepth, vUv).x;
        if (strength <= 0.0 || d >= 1.0) return;
        vec3 n = normalize(texture2D(tNormal, vUv).xyz * 2.0 - 1.0);
        if ((viewToWorld * n).y < 0.9) return; // floors only
        vec3 P = viewPos(vUv), V = normalize(P), R = reflect(V, n);
        float t = 0.15;
        for (int i = 0; i < 24; i++) {
          vec3 Q = P + R * t;
          vec4 s = proj * vec4(Q, 1.0);
          vec2 uv = s.xy / s.w * 0.5 + 0.5;
          if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0 || s.w <= 0.0) break;
          float z = viewPos(uv).z;
          if (Q.z < z && z - Q.z < 0.35 + t * 0.05) {
            vec2 e = smoothstep(0.0, 0.12, uv) * smoothstep(1.0, 0.88, uv);
            float fres = 0.04 + 0.96 * pow(1.0 - max(dot(-V, n), 0.0), 5.0);
            gl_FragColor.rgb += texture2D(tDiffuse, uv).rgb * strength * fres * e.x * e.y * (1.0 - float(i) / 24.0);
            break;
          }
          t += 0.12 + t * 0.18;
        }
      }`,
  });
  ssr.uniforms.tDepth.value = ao.depthTexture; // after: ShaderPass clones its uniforms
  ssr.uniforms.tNormal.value = ao.normalRenderTarget.texture;
  function ssrApply(cam) {
    const u = ssr.uniforms;
    ssr.enabled = ssr.allowed !== false && ao.enabled && cam.isPerspectiveCamera;
    if (!ssr.enabled) return;
    u.proj.value.copy(cam.projectionMatrix);
    u.invProj.value.copy(cam.projectionMatrixInverse);
    u.viewToWorld.value.setFromMatrix4(cam.matrixWorld);
    u.strength.value = 0.5; // carpets read as wet floors above this
  }
  // Volumetric sunlight, walk view only: each pixel's ray from the camera to what it shows is marched through the sun's
  // shadow map, and the lit steps scatter sunlight towards the eye (Henyey-Greenstein, forward), so the air shows the
  // shafts that walls, columns and furniture cut out of the sun. Ceilings are too thin to cast a shadow, so today the
  // air of a whole floor is lit: a sunny haze more than shafts. ponytail: 20 steps with a per-pixel jitter, full
  // resolution; march at half resolution if it costs too much on the minimum device.
  const volume = new ShaderPass({
    uniforms: {
      tDiffuse: { value: null },
      tDepth: { value: null },
      tShadow: { value: null },
      shadowM: { value: new THREE.Matrix4() },
      invVP: { value: new THREE.Matrix4() },
      sunDir: { value: new THREE.Vector3(0, 1, 0) },
      sunColor: { value: new THREE.Color() },
      density: { value: 0 },
      seed: { value: 0 },
    },
    vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: /* glsl */ `
      #include <packing>
      uniform sampler2D tDiffuse, tDepth, tShadow;
      uniform mat4 shadowM, invVP;
      uniform vec3 sunDir, sunColor;
      uniform float density, seed;
      varying vec2 vUv;
      vec3 unproject(vec2 uv, float d) {
        vec4 w = invVP * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
        return w.xyz / w.w;
      }
      void main() {
        vec4 src = texture2D(tDiffuse, vUv);
        if (density <= 0.0) { gl_FragColor = src; return; }
        vec3 a = unproject(vUv, 0.0), b = unproject(vUv, min(texture2D(tDepth, vUv).x, 0.9999));
        vec3 ray = b - a;
        float len = min(length(ray), 18.0);
        vec3 dir = normalize(ray);
        float jitter = fract(sin(dot(vUv * 913.0 + seed, vec2(12.9898, 78.233))) * 43758.5453), lit = 0.0;
        for (int i = 0; i < 20; i++) {
          vec4 sp = shadowM * vec4(a + dir * len * (float(i) + jitter) / 20.0, 1.0);
          vec3 s = sp.xyz / sp.w;
          bool inside = all(greaterThan(s, vec3(0.0))) && all(lessThan(s, vec3(1.0)));
          lit += inside && s.z <= unpackRGBAToDepth(texture2D(tShadow, s.xy)) + 0.002 ? 1.0 : 0.0;
        }
        float g = 0.55, mu = dot(dir, sunDir), phase = (1.0 - g * g) / (4.0 * 3.14159 * pow(1.0 + g * g - 2.0 * g * mu, 1.5));
        gl_FragColor = vec4(src.rgb + sunColor * (lit / 20.0) * len * density * phase, src.a);
      }`,
  });
  volume.uniforms.tDepth.value = ao.depthTexture; // after: ShaderPass clones its uniforms
  /** The volume's numbers for this frame: the sun's shadow map and direction, thinner on a grey day, none at night. */
  function volumeApply(cam) {
    const u = volume.uniforms,
      on = volume.allowed !== false && ao.enabled && cam.isPerspectiveCamera && moon.castShadow && moon.shadow.map && AMB.now;
    u.density.value = on ? 0.1 * AMB_WEATHER[AMB.now.weather].sun * (AMB.now.time === "night" ? 0 : 1) : 0;
    volume.enabled = u.density.value > 0;
    if (!volume.enabled) return;
    u.tShadow.value = moon.shadow.map.texture;
    u.shadowM.value.copy(moon.shadow.matrix);
    u.invVP.value.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse).invert();
    u.sunDir.value.subVectors(moon.position, moon.target.position).normalize(); // towards the sun: the glow peaks looking at it
    u.sunColor.value.copy(moon.color).multiplyScalar(moon.intensity);
    u.seed.value = (u.seed.value + 3.7) % 100;
  }
  // Lamp shadows, walk view only: the hanging lamp nearest the player becomes a soft spot light with its own shadow map,
  // so people and furniture under it get the short, soft shadow an overhead light gives. ponytail: one lamp at a time
  // (it switches as the player walks), soft PCF rather than true PCSS; light more lamps if the switch shows.
  const lamp = new THREE.SpotLight(0xffe2bd, 0, 12, 1.15, 0.85, 1.2);
  lamp.castShadow = true;
  lamp.shadow.mapSize.set(1024, 1024);
  lamp.shadow.bias = -0.0008;
  lamp.shadow.normalBias = 0.03;
  lamp.shadow.radius = 6;
  lamp.visible = false;
  scene.add(lamp, lamp.target);
  const lampAt = new THREE.Vector3(),
    lampGrid = new THREE.Vector3();
  function lampApply(cam) {
    const on = lamp.allowed !== false && ao.enabled && cam.isPerspectiveCamera && WK.lamps?.length;
    lamp.visible = !!on;
    if (!on) return;
    let best = null,
      bd = Infinity;
    for (const l of WK.lamps) {
      const d = l.distanceToSquared(WK.pos);
      if (d < bd) ((bd = d), (best = l));
    }
    // no hanging lamp near: the ceiling's light panels, on a 4 m grid under the ceiling
    if (bd > 36) {
      const h = WK.lay?.ceilingAt?.(WK.y) ?? WK.lay?.ceiling;
      if (!h) return void (lamp.visible = false);
      best = lampGrid.set(Math.round(WK.pos.x / 4) * 4, (WK.y || 0) + h - 0.05, Math.round(WK.pos.z / 4) * 4);
    }
    if (!lampAt.equals(best)) {
      lampAt.copy(best);
      lamp.position.copy(best);
      lamp.target.position.copy(best).setY(0);
      lamp.target.updateMatrixWorld();
    }
    lamp.intensity = 22 * (AMB.lamp ?? 1);
  }
  const bloom = new UnrealBloomPass(new THREE.Vector2(1, 1), 0.16, 0.45, 0.95);
  post.addPass(postScene);
  post.addPass(ao);
  post.addPass(ssr);
  post.addPass(volume);
  post.addPass(lens);
  post.addPass(bloom);
  post.addPass(new OutputPass());
  // Anti-aliasing: SMAA on the tone-mapped picture. MSAA on the post buffers cost about 250 MB more in WebKit
  // (measured 2026-11-21), so the buffers have none and the passes run at one pixel per screen point.
  const smaa = new SMAAPass(1, 1);
  // its edges and blend weights fit 8 bits (master plan A7c)
  for (const rt of [smaa.edgesRT, smaa.weightsRT]) rt.texture.type = THREE.UnsignedByteType;
  post.addPass(smaa);
  // The finish, on the tone-mapped picture: a lens flare from the brightest spots the bloom found (ghosts mirrored
  // through the centre, with a little colour fringe; walk view only), the map's colour grade, a vignette and
  // film grain. ponytail: a parametric grade (tint, lift, saturation, contrast), not a LUT; add LUT files per map if a
  // look needs curves the four numbers cannot give.
  const finish = new ShaderPass({
    uniforms: {
      tDiffuse: { value: null },
      tFlare: { value: null },
      flare: { value: 0 },
      tint: { value: new THREE.Vector3(1, 1, 1) },
      lift: { value: new THREE.Vector3(0, 0, 0) },
      sat: { value: 1 },
      contrast: { value: 1 },
      vignette: { value: 0 },
      grain: { value: 0 },
      seed: { value: 0 },
      aspect: { value: new THREE.Vector2(1, 1) },
    },
    vertexShader: "varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: /* glsl */ `
      uniform sampler2D tDiffuse, tFlare;
      uniform float flare, sat, contrast, vignette, grain, seed;
      uniform vec3 tint, lift;
      uniform vec2 aspect;
      varying vec2 vUv;
      float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      vec3 fringe(vec2 uv, vec2 dir) {
        // only what is far brighter than the room flares: a white wall or floor gives none
        return max(vec3(texture2D(tFlare, uv + dir).r, texture2D(tFlare, uv).g, texture2D(tFlare, uv - dir).b) - 2.0, 0.0);
      }
      vec3 lensFlare(vec2 uv) {
        vec2 t = vec2(1.0) - uv, step = (vec2(0.5) - t) * 0.38, dir = normalize(vec2(0.5) - t + 1e-5) * 0.003;
        vec3 c = vec3(0.0);
        for (int i = 0; i < 5; i++) {
          vec2 o = fract(t + step * float(i));
          c += fringe(o, dir) * pow(1.0 - length(vec2(0.5) - o) / 0.7071, 2.0);
        }
        return c;
      }
      void main() {
        vec4 src = texture2D(tDiffuse, vUv);
        vec3 c = src.rgb;
        if (flare > 0.0) c += lensFlare(vUv) * flare * vec3(1.0, 0.9, 0.8);
        c = c * tint + lift;
        c = mix(vec3(dot(c, vec3(0.2126, 0.7152, 0.0722))), c, sat);
        c = (c - 0.5) * contrast + 0.5;
        c *= 1.0 - vignette * smoothstep(0.3, 0.95, length((vUv - 0.5) * aspect));
        c += (hash(vUv * 1931.0 + seed) - 0.5) * grain;
        gl_FragColor = vec4(clamp(c, 0.0, 1.0), src.a);
      }`,
  });
  finish.uniforms.tFlare.value = bloom.renderTargetsVertical[1].texture; // after: ShaderPass clones its uniforms
  post.addPass(finish);
  /** The finish's numbers for this map, this time of day and this view. */
  function finishApply(cam) {
    const g = { tint: [1, 1, 1], lift: [0, 0, 0], sat: 1, contrast: 1, ...MAPS[WK.map]?.grade },
      night = AMB.now?.time === "night",
      walk = cam.isPerspectiveCamera,
      u = finish.uniforms;
    u.tint.value.fromArray(g.tint);
    u.lift.value.fromArray(g.lift);
    u.sat.value = g.sat * (night ? 0.9 : 1);
    u.contrast.value = g.contrast;
    u.vignette.value = walk ? 0.28 : 0.14;
    u.grain.value = walk ? 0.03 : 0.018;
    u.flare.value = walk ? 0.5 : 0;
    u.seed.value = (u.seed.value + 7.31) % 1000;
    const c = renderer.domElement;
    u.aspect.value.set(c.width / c.height, 1);
  }
  /** Draws a frame with `cam`: through the post-processing at quality level 0, plainly below it. */
  function draw(cam) {
    fadeApply(cam);
    if (WK.q.level > 0) return renderer.render(scene, cam);
    if (ao.camera !== cam) {
      ao.camera = postScene.camera = cam;
      ao.gtaoMaterial.defines.PERSPECTIVE_CAMERA = cam.isPerspectiveCamera ? 1 : 0;
      ao.gtaoMaterial.needsUpdate = true;
    }
    lensApply(cam);
    lampApply(cam);
    ssrApply(cam);
    volumeApply(cam);
    finishApply(cam);
    post.render();
  }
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

  // ---------- theme kits: each theme furnishes its rooms and yard with its own props ----------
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
  function kitProp(T, slot) {
    const real = realProp(slot);
    if (real) return real;
    const g = new THREE.Group(),
      W1 = toon(T.wood[0]),
      W2 = toon(T.wood[1]);
    const add = (...o) => o.forEach((x) => g.add(x));
    // bar: where idle agents get a drink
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
    }
    if (slot === "pet") return pet(T, { fur: 0xf0a050 });
    if (slot === "seat") add(M(G.sph, toon(new THREE.Color(T.ui["--acc"]).getHex()), [0, 0.22, 0], [0.42, 0.26, 0.42], [0, 0, 0], 0.04));
    if (slot === "corner")
      add(
        M(G.box, W2, [0, 0.35, 0], [0.8, 0.7, 0.5], [0, 0, 0], 0.03),
        M(G.box, toon(0xe8e8ee), [0, 0.86, 0], [0.62, 0.3, 0.42], [0, 0, 0], 0.04),
        M(G.box, toon(0xffffff), [0, 0.99, 0.12], [0.36, 0.01, 0.22]),
      );
    if (slot === "tall")
      add(
        M(G.box, toon(0xeeeeee), [0, 0.5, 0], [0.4, 1.0, 0.4], [0, 0, 0], 0.04),
        M(G.cyl, glow(0x8fd3ff, { transparent: true, opacity: 0.75 }), [0, 1.25, 0], [0.17, 0.5, 0.17]),
      );
    if (slot === "stand")
      add(
        M(G.box, toon(0xd63a4a), [0, 0.9, 0], [0.9, 1.8, 0.6], [0, 0, 0], 0.03),
        M(G.box, glow(0xbfe6ff, { transparent: true, opacity: 0.8 }), [-0.1, 1.05, 0.31], [0.55, 1.0, 0.01]),
      );
    if (slot === "yardA") {
      add(M(G.box, W1, [0, 0.5, 0], [1.4, 0.06, 0.8], [0, 0, 0], 0.04));
      for (const z of [-0.65, 0.65]) add(M(G.box, W1, [0, 0.28, z], [1.4, 0.05, 0.25], [0, 0, 0], 0.04));
      add(M(G.cyl, toon(0xdddddd), [0, 1.1, 0], [0.025, 1.3, 0.025]), M(G.cone, toon(0xff7a6a), [0, 1.85, 0], [1.1, 0.4, 1.1], [0, 0, 0], 0.03));
    }
    if (slot === "yardB") {
      const c = 0x3a6aa8;
      for (const x of [-0.7, 0.7]) add(M(G.box, toon(c), [x, 0.9, 0], [0.08, 1.8, 0.08], [0, 0, 0], 0.08));
      add(M(G.box, toon(c), [0, 1.8, 0], [1.5, 0.08, 0.08], [0, 0, 0], 0.08));
      for (const x of [-0.2, 0.2]) add(M(G.cyl, toon(0x888888), [x, 1.2, 0], [0.01, 1.2, 0.01]));
      add(M(G.box, toon(0xffd34f), [0, 0.6, 0], [0.5, 0.05, 0.25], [0, 0, 0], 0.08));
    }
    if (slot === "yardC")
      add(
        M(G.cyl, toon(0x444444), [0, 1.3, 0], [0.05, 2.6, 0.05]),
        M(G.box, toon(0xffffff), [0, 2.6, 0.12], [0.9, 0.6, 0.04], [0, 0, 0], 0.05),
        M(G.tor, toon(0xff6a2a), [0, 2.35, 0.35], [0.2, 0.2, 0.3], [Math.PI / 2, 0, 0]),
      );
    return g;
  }

  // ---------- props ----------
  /** The sky behind a window pane. */
  function glassTex() {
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

  // ---------- world (rebuilt on theme change) ----------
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
      disposeStale();
      // the people are kept for the next build (peopleApply): take them off before the old world is freed
      for (const p of PPL.kept.values()) p.root.removeFromParent();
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
    freeDesks = [];
    pickable = [];
    lights = [];
    roomCenters = [];
    seed = 11;
    scene.background = new THREE.Color(T.sky);
    scene.fog = new THREE.Fog(T.sky, 60, 110);
    renderer.toneMappingExposure = T.exposure;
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
    root.style.setProperty("--font-brand", `"${T.font}", system-ui, sans-serif`);
    for (const [k, v] of Object.entries({ "--busy": C.busy, "--waiting": C.waiting, "--shell": C.shell, "--error": C.stuck, "--idle": C.idle }))
      root.style.setProperty(k, "#" + v.toString(16).padStart(6, "0"));
    const glassMap = glassTex(),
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
    const asked = new URLSearchParams(location.hash.slice(1)).get("map"), // the preview and the map shots name any map
      on = activeMaps();
    WK.map ??= asked || store("office.map");
    if (!MAPS[WK.map] || (WK.map !== asked && !on.includes(WK.map))) ((WK.map = on[0]), (WK.respawn = true));
    WK.zones = [];
    WK.pmSpawn = null;
    const LAY = (WK.lay = MAPS[WK.map].layout({ T, plans, LW, LD, st, GAP, YD, maxD, rowW, glassMap }));
    DIR.set(...(LAY.dir ?? [1, 0.95, 1.1])).normalize(); // a tall map looks from lower down, into its floors
    // a map over a wide ground seen low (a sea of cloud) draws what lies nearer than the camera too: below zero, an
    // orthographic view keeps it, where the default near plane cut the ground off at the bottom of the overview
    camera.near = LAY.near ?? 0.1;
    camera.updateProjectionMatrix();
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
          const w = realWindow();
          w.position.set(wx, 0.9, -D / 2 + 0.14);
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
      const lp = realFloorLamp();
      lp.position.set(1.6, 0, lz + 1.0);
      R.add(lp);
      const d1 = realPlant();
      d1.position.set(-W / 2 + 0.8, 0, lz);
      R.add(d1);
      for (const px of [-2.4, 2.6, W / 2 - 0.7]) {
        const p = realPlant();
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
          const bs = realShelf();
          bs.position.set(bx, 0, -D / 2 + 0.4);
          R.add(bs);
        }
        const pr = kitProp(T, "corner");
        pr.position.set(W / 2 - 3.2, 0, -D / 2 + 0.5);
        R.add(pr);
        const wc = kitProp(T, "tall");
        wc.position.set(-W / 2 + 0.6, 0, lz - 1.6);
        R.add(wc);
        const tall = realPlant();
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
    renderRoomChips();
    if (!world.userData.backdrop && LAY.street !== false) surroundings();
    if (sized && refit) fit();
    WK.lay.done?.();
    applyLocks();
    decorPlace();
    WK.dirty = true; // the floor plan is read again from the new world
    PPL.list = [];
    // the clips, or this map's scenery, are still being read: build again when they are in
    const wait = !PPL.loaded || envNeeded().some((id) => !PPL.envDone.has(id));
    // while the files are read the scene stays hidden
    canvas.style.visibility = labelsEl.style.visibility = wait ? "hidden" : "";
    $("loading").hidden = !wait;
    $("loading").textContent = tr("Đang tải văn phòng…");
    if (wait)
      peopleLoad()
        .then(() => whileAlive(envLoad(envNeeded())))
        .then(() => build(T_CUR, false), peopleFail);
    if (!wait) {
      peopleDesks(); // before the merge pass: it reads the desks as they will stay
      peopleReal();
    }
    if (!location.hash.includes("nobatch")) officeBatch();
    if (!wait) {
      peopleApply();
      applyAmbience();
    }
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
    C2.add(sign); // front edge, where nobody covers it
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
      const tr2 = realTree();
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
    // three theme props (a picnic table, a swing and a hoop in the modern kit)
    for (const [slot, x, z] of [
      ["yardA", -W / 2 + 12, -0.6],
      ["yardB", W / 2 - 8, 1.6],
      ["yardC", W / 2 - 4.5, 2.2],
    ]) {
      const o = kitProp(T, slot);
      o.position.set(x, 0, z);
      R.add(o);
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
      const pt = realPlant();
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
    WK.zones.push({
      name: "Phòng Monitor",
      x0: R.position.x - SW / 2,
      z0: R.position.z - SD / 2,
      x1: R.position.x + SW / 2,
      z1: R.position.z + SD / 2,
      y: WK.lay.stationY,
    });
    const acc = new THREE.Color(T.ui["--acc"]).getHex();
    R.add(M(G.box, WK.lay.stationFloor?.(SW, SD) ?? realMat("floor", SW, SD), [0, -0.09, 0], [SW, 0.2, SD])); // its top 1 cm over the floor it stands on: level tops flickered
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
      const pt = realPlant();
      pt.position.set(px, 0, SD / 2 - 0.7);
      R.add(pt);
    }
    mcourier = makeCourier(T, R, -SW / 2 + 1.4, SD / 2 - 1.0, { name: "Nô lệ", plate: "rgba(79,195,247,.95)" });
    drawWall();
  }
  function addWatcher(T, m, R, x, z) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    R.add(g);
    const it = { data: { name: m.name, helper: false, monitor: true, mon: m }, group: g, hud: new THREE.Group(), k: 1 };
    g.add(it.hud);
    it.lamp = new THREE.Mesh(G.sph, new THREE.MeshBasicMaterial({ color: MON_C[m.state] ?? MON_C.ok }));
    it.lamp.position.set(1.15, 1.25, 0.8);
    it.lamp.scale.setScalar(0.14);
    g.add(it.lamp);
    it.ch = carrier(1.15);
    g.add(it.ch.g);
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
  /** One event: the watcher calls it out, the wall and the card log show it; on auto-send the Monitor room's courier (Nô lệ) carries it to the target. `quiet` (history at mount) skips the call-out and the trip. */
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

  const HIT = new THREE.MeshBasicMaterial();
  /** What a character's person rides on: a group the scene moves, turns and scales, with an unseen box that takes clicks. */
  function carrier(scale) {
    const g = new THREE.Group(),
      hit = M(G.box, HIT, [0, 0.75, 0], [0.6, 1.5, 0.5]);
    hit.visible = false;
    g.add(hit);
    g.scale.setScalar(scale);
    return { g };
  }
  /** One agent at its desk, or (helper) one subagent or background task as a smaller person in front of its parent's desk. */
  function addAgent(T, a, parent, x, z, inYard, lookIdx, helper = false) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    parent.add(g);
    if (a.free) {
      // a free desk: no person, only the desk (peopleDesks) and a sign that opens "Giao việc" for this worktree
      const it = { data: a, group: g, status: "idle" };
      const l = label("+ " + tr("Giao việc"), {
        kind: "free",
        size: 0.3,
        color: T.ui["--acc"] ?? "#9af",
        plate: T.ui["--card"] + "e6",
        edge: (T.ui["--acc"] ?? "#9af") + "88",
      });
      l.position.set(0, 1.5, 0);
      l.element.onclick = () => openAssign(null, "", a.free);
      l.element.title = tr("Giao việc ở") + " " + a.free.split("|")[0];
      g.add(l);
      freeDesks.push(it);
      return;
    }
    const k = helper ? 0.62 : 1;
    const it = { data: a, group: g, inYard, room: a.room, hud: new THREE.Group(), k };
    // Everything that marks the character (labels, marks) lives in `hud`, which follows it when it walks.
    g.add(it.hud);
    it.aura = M(G.sph, glow(0xff2244, { transparent: true, opacity: 0.18, depthWrite: false }), [0, 0.85 * k, 0], [0.85 * k, 1.05 * k, 0.85 * k]);
    it.hud.add(it.aura);
    it.ch = carrier(1.15 * k);
    g.add(it.ch.g);
    it.bang = bubble("!", "#e08a00");
    it.bang.position.set(0.5 * k, 2.35 * k, 0);
    it.bang.userData.y0 = 2.35 * k; // its height at rest: the question pin stays there while the mark bobs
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
    it.lookIdx = lookIdx;
    it.helperAt = a.helperAt; // set by the map's layout for this build only
    a.helperAt = undefined;
    helpersOf(a).forEach((h, i) => addHelper(T, it, h, i));
  }
  /** The subagents and background tasks of agent `a`, as helper data, each with its own status. */
  function helpersOf(a) {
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
    for (const h of helpers) {
      Object.assign(h, { helper: true, parent: a.name, parentId: a.id, room: a.room, status: h.done ? "idle" : "busy" });
      h.history = record(h.id, h.status);
    }
    return helpers;
  }
  /** Seats helper `h` in slot `i` of agent `p`: rows of four in front of the desk, unless the map seats them itself. */
  function addHelper(T, p, h, i) {
    const [x, z] = p.helperAt?.(i) ?? [((i % 4) - 1.5) * 1.05, 1.85 + Math.floor(i / 4) * 1.25];
    addAgent(T, h, p.group, x, z, false, p.lookIdx + 2 + i, true);
    const it = agents3d.at(-1);
    it.slot = i;
    return it;
  }
  /**
   * A subagent or background task that starts or ends adds or removes only its own helper, its desk and its person;
   * the world is not built again. A finished one only changes its state. No map sizes a room or a row by its helpers.
   */
  function syncHelpers() {
    let changed = false;
    for (const p of agents3d.filter((x) => !x.data.helper)) {
      const want = helpersOf(p.data),
        have = agents3d.filter((x) => x.data.helper && x.data.parentId === p.data.id);
      for (const it of have) {
        const h = want.find((w) => w.id === it.data.id);
        if (h) Object.assign(it.data, { done: h.done, status: h.status, history: h.history, topic: h.topic });
        else {
          dropHelper(it);
          changed = true;
        }
      }
      for (const h of want) {
        if (have.some((it) => it.data.id === h.id)) continue;
        const used = new Set(agents3d.filter((x) => x.data.parentId === p.data.id).map((x) => x.slot));
        let i = 0;
        while (used.has(i)) i++;
        const it = addHelper(T_CUR, p, h, i);
        realDesk(it);
        personFor(it, atDoor(it));
        changed = true;
      }
    }
    if (changed) {
      WK.dirty = true; // the floor plan has a desk more or less
      invalidate();
    }
  }
  function dropHelper(it) {
    if (selected === it) showCard(null);
    if (it.person) {
      it.person.root.removeFromParent(); // its materials are the avatar's own: never freed
      for (const [k, p] of PPL.kept) if (p === it.person) PPL.kept.delete(k);
    }
    it.group.removeFromParent();
    it.group.traverse((o) => {
      if (o.isCSS2DObject) o.element.remove();
      if (o.geometry && !SHARED.has(o.geometry)) stale.push(o.geometry);
      for (const m of [o.material].flat().filter(Boolean)) if (!SHARED.has(m)) stale.push(m);
    });
    agents3d.splice(agents3d.indexOf(it), 1);
    pickable = pickable.filter((o) => o.userData.agent !== it);
    if (PPL.list.includes(it)) PPL.list.splice(PPL.list.indexOf(it), 1);
    PPL.total--;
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
      it.bang.visible = st === "waiting";
      it.zz.visible = st === "idle";
      it.aura.visible = st === "stuck";
    }
    syncPins();
    WK.lay?.status?.(agents3d); // a map that shows state of its own (a sprint board, a build light)
    if (t >= 0) incidentsSync(); // the present only, not a replayed past
    invalidate();
  }

  // ---------- incidents (master plan C4, GDD v0.3 §13) ----------
  // A stuck agent opens an incident; a tab that exits while it worked opens a critical one. Each keeps its history
  // (opened, the actions taken, resolved) in localStorage, the last 50. An agent that moves on resolves its incident
  // on its own; the HUD chip lists the open ones with Run again, Reassign, Open tab and Close.
  // `var`: applyStatus may run during the first build, before this line; incidentsSync waits for it
  var INC = null;
  try {
    INC = JSON.parse(localStorage.getItem("office.incidents") ?? "[]");
  } catch {
    INC = [];
  }
  const incSave = () => {
    try {
      localStorage.setItem("office.incidents", JSON.stringify(INC.slice(-50)));
    } catch {}
  };
  const incOpen = () => INC.filter((x) => !x.closed);
  function incidentsSync() {
    if (!INC) return;
    let changed = false;
    for (const it of agents3d) {
      const a = it.data;
      if (a.helper) continue;
      const bad = it.status === "stuck" ? "high" : a.exited && a.heardWork ? "critical" : null;
      if (it.status === "busy") a.heardWork = true;
      else if (it.status === "idle") a.heardWork = false;
      const open = INC.find((x) => x.agent === a.id && !x.closed);
      if (bad && !open) {
        INC.push({
          id: `${a.id}:${Date.now()}`,
          agent: a.id,
          name: a.name,
          room: a.room,
          severity: bad,
          kind: bad === "high" ? "stuck" : "exited",
          opened: Date.now(),
          log: [],
        });
        changed = true;
        if (soundOn) sfx("ask");
      } else if (!bad && open) {
        open.closed = Date.now();
        open.log.push([Date.now(), "resolved"]);
        changed = true;
      }
    }
    if (changed) (incSave(), incShow());
  }
  function incShow() {
    const el = $("incidents"),
      list = incOpen();
    el.hidden = !list.length;
    el.textContent = tr("Sự cố {n}", { n: list.length });
    el.dataset.sev = list.some((x) => x.severity === "critical") ? "critical" : "high";
    const box = $("incList");
    if (box.hidden) return;
    box.innerHTML =
      `<h4>${tr("Sự cố đang mở")}</h4>${box.dataset.note ? `<p class="hint">${esc(box.dataset.note)}</p>` : ""}<ol>` +
      list
        .map(
          (
            x,
          ) => `<li data-inc="${esc(x.id)}"><b>${esc(x.name ?? x.agent)}</b> · ${tr(x.kind === "stuck" ? "kẹt" : "tab đóng khi đang làm")} · ${tr(x.severity === "critical" ? "nghiêm trọng" : "cao")} · ${ago(Date.now() - x.opened)}
          <span class="acts"><button type="button" class="chip" data-act="retry">${tr("Chạy lại")}</button><button type="button" class="chip" data-act="reassign">${tr("Giao người khác")}</button><button type="button" class="chip" data-act="open">${tr("Mở tab")}</button><button type="button" class="chip" data-act="close">${tr("Đóng")}</button></span></li>`,
        )
        .join("") +
      (list.length ? "" : `<li>${tr("Không có sự cố.")}</li>`) +
      "</ol>";
    delete box.dataset.note;
  }
  incShow(); // incidents still open from an earlier visit show at once
  $("incidents").onclick = () => {
    const box = $("incList");
    box.hidden = !box.hidden;
    $("incidents").setAttribute("aria-expanded", String(!box.hidden));
    incShow();
  };
  $("incList").addEventListener("click", (e) => {
    const b = e.target.closest("[data-act]"),
      li = b?.closest("[data-inc]"),
      x = li && INC.find((i) => i.id === li.dataset.inc);
    if (x) incAct(x, b.dataset.act);
  });
  async function incAct(x, act) {
    x.log.push([Date.now(), act]);
    const it = agents3d.find((i) => i.data.id === x.agent);
    const lastPrompt = async () => (await callbacks.session(x.agent).catch(() => null))?.runs?.at(-1)?.prompt;
    if (act === "open") callbacks.act(x.agent, "open");
    else if (act === "retry" && it) {
      // a new attempt: interrupt the stuck turn, then the prompt again (queued until the agent is idle)
      const p = await lastPrompt();
      if (it.status === "stuck" || it.status === "busy") callbacks.act(x.agent, "stop");
      if (p) callbacks.send?.(x.agent, p);
    } else if (act === "reassign") {
      // the newest prompt goes to an idle agent of the same project, else of any project
      const p = await lastPrompt(),
        mine = (i) => i.data.room === it?.data.room,
        to = agents3d.filter((i) => !i.data.helper && i.data.id !== x.agent && i.status === "idle").sort((a, b) => mine(b) - mine(a))[0];
      if (p && to) {
        callbacks.send?.(to.data.id, p);
        x.log.push([Date.now(), `to ${to.data.name}`]);
      } else $("incList").dataset.note = tr("Không có agent nào rảnh để giao lại.");
    }
    if (act === "close" || act === "reassign") x.closed = Date.now();
    incSave();
    incShow();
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
      v3.y += 0.35 - (it.bang.position.y - it.bang.userData.y0); // a button that bobs is hard to click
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
  // ---------- walk view soundscape (master plan B1): Web Audio only, no files, behind the sound switch ----------
  // A room tone through a reverb sized to the map, rain on the glass on a rainy day, the player's footsteps by floor
  // type, and keyboards clicking at the desks of busy agents nearby, each placed in 3D (HRTF) at its desk.
  const FLOOR = { garage: "concrete", pods: "carpet", dept: "carpet", hq: "wood", tower: "tile" };
  const SND = { live: null, phase: 0, next: 0 };
  function noise(sec, brown) {
    const b = AC.createBuffer(1, AC.sampleRate * sec, AC.sampleRate),
      d = b.getChannelData(0);
    let last = 0;
    for (let i = 0; i < d.length; i++) {
      const w = Math.random() * 2 - 1;
      d[i] = brown ? (last = (last + 0.02 * w) / 1.02) * 3.5 : w;
    }
    return b;
  }
  function sndOn() {
    if (SND.live) return;
    const loop = (buf) => Object.assign(AC.createBufferSource(), { buffer: buf, loop: true }),
      out = AC.createGain(),
      rev = AC.createConvolver(),
      wet = AC.createGain(),
      big = WK.map === "tower" || WK.map === "hq";
    // the reverb: decaying noise, longer in the big halls
    const ir = AC.createBuffer(2, AC.sampleRate * (big ? 1.6 : 0.9), AC.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = ir.getChannelData(c);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / d.length, big ? 3 : 4);
    }
    rev.buffer = ir;
    wet.gain.value = 0.25;
    out.connect(master);
    out.connect(rev).connect(wet).connect(master);
    const tone = loop(noise(4, true)),
      toneF = Object.assign(AC.createBiquadFilter(), { type: "lowpass" }),
      toneG = AC.createGain();
    toneF.frequency.value = 380;
    toneG.gain.value = 0.05;
    tone.connect(toneF).connect(toneG).connect(out);
    const rain = loop(noise(3, false)),
      rainF = Object.assign(AC.createBiquadFilter(), { type: "bandpass" }),
      rainG = AC.createGain();
    rainF.frequency.value = 2600;
    rainF.Q.value = 0.6;
    rainG.gain.value = 0;
    rain.connect(rainF).connect(rainG).connect(out);
    tone.start();
    rain.start();
    SND.live = { out, tone, rain, rainG, step: noise(0.08, false), click: noise(0.02, false) };
  }
  function sndOff() {
    if (!SND.live) return;
    const L = SND.live;
    SND.live = null;
    L.out.gain.setTargetAtTime(0, AC.currentTime, 0.1);
    setTimeout(() => (L.tone.stop(), L.rain.stop(), L.out.disconnect()), 400);
  }
  /** A short burst of `buf` through a filter, at `pos` in the room (or at the listener when null). */
  function sndHit(buf, type, freq, vol, pos) {
    const L = SND.live,
      src = Object.assign(AC.createBufferSource(), { buffer: buf }),
      f = Object.assign(AC.createBiquadFilter(), { type }),
      g = AC.createGain();
    f.frequency.value = freq;
    g.gain.value = vol;
    src.playbackRate.value = 0.85 + Math.random() * 0.3;
    let tail = src.connect(f).connect(g);
    if (pos) {
      const pn = new PannerNode(AC, {
        panningModel: "HRTF",
        distanceModel: "inverse",
        refDistance: 1,
        rolloffFactor: 1.4,
        positionX: pos.x,
        positionY: pos.y,
        positionZ: pos.z,
      });
      tail = tail.connect(pn);
    }
    tail.connect(L.out);
    src.start();
  }
  function stepSound(dt) {
    const run = WK.on && AC && soundOn && AC.state === "running" && !document.hidden;
    if (!run) return void sndOff();
    sndOn();
    const L = SND.live,
      c = WK.cam,
      lis = AC.listener,
      t = AC.currentTime;
    if (c) {
      c.getWorldDirection(v3y);
      if (lis.positionX) {
        lis.positionX.setValueAtTime(c.position.x, t);
        lis.positionY.setValueAtTime(c.position.y, t);
        lis.positionZ.setValueAtTime(c.position.z, t);
        lis.forwardX.setValueAtTime(v3y.x, t);
        lis.forwardY.setValueAtTime(v3y.y, t);
        lis.forwardZ.setValueAtTime(v3y.z, t);
      }
    }
    L.rainG.gain.setTargetAtTime(AMB.now?.weather === "rain" ? 0.05 : 0, t, 0.5);
    // footsteps: two a stride, the floor's own sound
    if (WK.speed > 0.3 && !WK.fly) {
      const before = SND.phase;
      SND.phase += dt * WK.speed * 1.9;
      if (Math.floor(before / Math.PI) !== Math.floor(SND.phase / Math.PI)) {
        const kind = FLOOR[WK.map] ?? "carpet",
          [type, freq, vol] = {
            carpet: ["lowpass", 500, 0.25],
            wood: ["bandpass", 1100, 0.35],
            tile: ["bandpass", 1800, 0.3],
            concrete: ["highpass", 1200, 0.3],
          }[kind];
        sndHit(L.step, type, freq, vol * (WK.speed > 3.2 ? 1.4 : 1), null);
      }
    }
    // keyboards: busy agents within 9 m type in bursts
    if (performance.now() > SND.next) {
      SND.next = performance.now() + 70 + Math.random() * 120;
      for (const it of PPL.list)
        if (it.status === "busy" && it.group && Math.random() < 0.35) {
          it.group.getWorldPosition(v3y);
          if (v3y.distanceToSquared(WK.pos) < 81) sndHit(L.click, "highpass", 2500, 0.18, v3y.setY(0.8));
        }
    }
  }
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
  /**
   * Walks `it` through world points; at the end `arrive()` returns how long to stay; then it walks home unless `stay`.
   * `hurry` jogs at twice the pace (the courier on an errand). Nobody rides anything: these maps are indoors, with no
   * street or lane for a vehicle (user, 2026-11-19).
   */
  function walk(it, pts, arrive, { stay = false, via, hurry = false } = {}) {
    if (onTrip(it)) return;
    trips.push({ it, pts: [...pts], arrive, stay, via, hurry, phase: "go", until: 0 });
    invalidate();
  }
  /**
   * A newcomer (a new agent, subagent or task) starts at the lobby door, where the courier waits, and walks to its seat
   * along the corridor instead of appearing there. `go` starts the walk; until then it waits at the door.
   */
  function atDoor(it) {
    const door = courier?.home;
    if (!door || !walkOn || reduced) return null;
    it.ch.g.position.copy(it.group.worldToLocal(door.clone())).setY(0);
    it.hud.position.set(it.ch.g.position.x, 0, it.ch.g.position.z);
    invalidate();
    return () => walk(it, corridorPath(door, home(it)), () => ((it.ch.g.rotation.y = 0), 0), { stay: true });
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
      let step = reduced ? 1e9 : SPEED * 0.36 * (tp.hurry ? 2 : 1) * dt; // 1.8 units a second walking, 3.6 jogging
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

      it.hud.position.set(ch.position.x, 0, ch.position.z);
      if (tp.pts.length) continue;
      if (tp.phase === "go") {
        tp.phase = "stay";
        tp.until = t2 + (tp.arrive?.() ?? 0);
        tp.back = [...(tp.via ?? []).slice().reverse(), home(it)];
      } else {
        ch.rotation.y = 0;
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
  const lifeBusy = () => trips.length > 0 || balls.length > 0 || [...agents3d, ...extras()].some((it) => it.talkS || it.face);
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
  // ---------- company events (master plan C10, GDD v0.3 §11): simulated, they never touch the runtime ----------
  // A standup at 10:00 (once a day) and a cheer when a mission completes: in each project room the idle agents meet
  // in a ring at the room's middle, say a line each, and go back to their desks. Working agents keep working: an
  // event only moves people whose agents have nothing to do.
  const EVENT_LINES = {
    standup: ["Hôm qua xong phần API.", "Hôm nay làm test.", "Không bị chặn gì.", "Cần review PR.", "Đang dọn nợ kỹ thuật."],
    cheer: ["Tuyệt vời!", "Xong rồi!", "Chúc mừng cả đội!", "Làm tốt lắm!"],
  };
  function officeEvent(kind) {
    let n = 0;
    // a map with a meeting room (roomCenters entry with `meet`: rx × rz, the ring round its table, and `via`: the way in
    // through its door) gathers everyone there; otherwise each project room meets at its own middle
    const meet = roomCenters.find((r) => r.meet);
    for (const rc of meet ? [meet] : roomCenters) {
      const crew = agents3d.filter((i) => !i.data.helper && i.status === "idle" && (meet || i.data.room === rc.name) && !onTrip(i)),
        [rx, rz] = rc.meet ?? [1.1, 1.1];
      crew.forEach((it, k) => {
        const a = (k / Math.max(1, crew.length)) * Math.PI * 2,
          at = rc.pos
            .clone()
            .setY(0)
            .add(new THREE.Vector3(Math.cos(a) * rx, 0, Math.sin(a) * rz));
        walk(it, [...(rc.via ?? []), at], () => {
          faceTo(it, rc.pos.clone().setY(0), 6);
          later(() => talk(it, tr(EVENT_LINES[kind][(k + n) % EVENT_LINES[kind].length])), 600 + k * 1300);
          return kind === "standup" ? 8 + crew.length * 1.4 : 5;
        });
        n++;
      });
    }
    return n;
  }
  /** Runs today's 10:00 standup once, when the Office is open at or after 10:00 and before noon. */
  function eventsTick() {
    const d = new Date(),
      day = d.toDateString();
    if (d.getHours() >= 10 && d.getHours() < 12 && store("office.ev.standup") !== day && agents3d.length) {
      store("office.ev.standup", day);
      officeEvent("standup");
    }
  }
  every(eventsTick, 30_000);
  // ---------- the courier: one character that runs messages between rooms; it is not an agent ----------
  let courier = null,
    mcourier = null,
    watchers = [];
  const extras = () => [courier, mcourier, ...watchers].filter(Boolean);
  /** A runner: orange cap in the lobby, blue cap in the Monitor room. Both are named Culi; their tags (like the watchers') are "staff", not "agent". */
  function makeCourier(T, R, x, z, o = {}) {
    const g = new THREE.Group();
    g.position.set(x, 0, z);
    R.add(g);
    const it = { data: { name: tr(o.name ?? "Culi"), helper: false, courier: true }, group: g, hud: new THREE.Group(), k: 0.9, status: "idle", jobs: [] };
    g.add(it.hud);
    it.ch = carrier(1);
    g.add(it.ch.g);
    const nl = label(tr(o.name ?? "Culi"), { kind: "staff", size: 0.26, color: "#1a1020", plate: o.plate ?? "rgba(245,165,36,.95)", edge: "rgba(0,0,0,.3)" });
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
    if (document.hidden || t < 0 || performance.now() - WK.input > 60_000) return;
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
      walk(it, pathA, go, { via: pathA.slice(0, 2) });
      walk(m, pathB, go, { via: pathB.slice(0, 2) });
    } else {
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
    // walking draws every frame; everything else stays at 30, and at 10 a minute after the last input (busy agents
    // still type, at a third of the cost: 30 fps was a quarter of a core in the built app)
    if (anim && now - last < (WK.live() && WK.q.level < 2 ? 0 : performance.now() - WK.input > 60_000 ? 100 : 33)) {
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
    stepPeople(dt, now);
    if (WK.on) stepWalk(dt);
    if (AMB.fx && !reduced) stepWeather(dt);
    if (WK.on && !reduced) stepParts(dt);
    stepSound(dt);
    // After a rebuild the people go back on their carriers over a few timer turns: until they are all on, the canvas
    // keeps the last frame instead of showing the office without them (a flash); the labels still follow. peopleApply
    // asks for the frame.
    const settling = PPL.list.length < PPL.total && performance.now() - PPL.at < 2000;
    if (needs || anim) {
      if (!settling) {
        draw(WK.on ? WK.cam : camera);
        if (stale.length) disposeStale();
        frames++;
      }
      if (moved || needs) labelR.render(scene, WK.on ? WK.cam : camera); // needs: a step above may have changed a label
      labelsEl.dataset.zoom = WK.on ? "near" : camera.zoom < 0.9 ? "far" : camera.zoom < 1.6 ? "mid" : "near";
      if (!settling) needs = false;
      placePins();
    }
    // invalidate() may have queued a frame during this one; a second request would start a second loop that never ends,
    // and the loops pile up over a long session (each one re-runs every frame).
    if (WK.on) walkQuality(now, performance.now() - wkT0);
    if (animating() && !rafId) rafId = requestAnimationFrame(loop);
  }
  function tick(s) {
    lights.forEach((l, i) => (l.intensity = ((l.userData.base ?? 12) + Math.sin(s * 7 + i * 2) * 0.8) * AMB.lamp));
    for (const it of agents3d) {
      const st = it.status;
      if (st === "waiting") it.bang.position.y = 2.35 + Math.sin(s * 4) * 0.08;
      if (st === "stuck") it.aura.material.opacity = 0.12 + Math.abs(Math.sin(s * 3)) * 0.18;
      if (st === "idle") it.zz.position.y = it.zzY + ((s * 0.3) % 0.3);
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
    post.setPixelRatio(1); // the passes work at one buffer pixel per screen point: at 2× that saves about 150 MB of GPU memory
    // their buffers exist only at quality level 0, the one level that draws them (about 110 MB, master plan D5)
    if (WK.q.level) post.setSize(1, 1);
    else post.setSize(r.width, r.height);
    if (WK.cam) {
      WK.cam.aspect = asp;
      WK.cam.updateProjectionMatrix();
    }
    labelR.setSize(r.width, r.height);
    invalidate();
    if (!sized && world) {
      sized = true;
      fit(); // the Office opens on the overview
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
    // a map's backdrop (a city below a tower floor) is scenery, not the office: the overview frames the office
    const backdrop = world.userData.backdrop;
    backdrop?.removeFromParent();
    const f = WK.lay?.frame, // a map whose walkable street lies outside its building frames the building
      box = f ? new THREE.Box3(new THREE.Vector3(f.x0, 0, f.z0), new THREE.Vector3(f.x1, f.y1 ?? 3, f.z1)) : new THREE.Box3().setFromObject(world),
      c = box.getCenter(new THREE.Vector3());
    if (backdrop) world.add(backdrop);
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
   * A map is a name, an `env` list (the Poly Haven models it draws), an optional `hdri` (the Poly Haven photo of a real
   * room in public/office/hdri/ that lights it), an optional `grade` ({ tint, lift, sat, contrast }: its colour grade, see
   * the finish pass) and a `layout`. The layout gets the sizes of what has to be placed (one plan per project room,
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
   *   status(list)       optional: runs whenever an agent's state may have changed, with every seated person ({ data,
   *                      status, room }); for what a map shows of the state itself, such as a sprint board
   *   stationFloor(w, d) optional: the material of the Monitor room's floor (wood planks otherwise)
   *   blocked()          optional: rectangles { x0, z0, x1, z1 } nobody walks on, drawn or not (water between boats)
   *   holes()            optional: rectangles where the ground is not there to stand on (a shaft going down)
   *   desk               optional: the kind of desk realDesk draws ("trestle", "crt", "rgb"), the office desk otherwise
   *   deskHue(room)      optional, with desk "rgb": the colour of a project's desk lights
   *   deck, stairs       optional: a second floor { x0, z0, x1, z1, y } and the ramp up to it { x0, z0, x1, z1, y0, y1 }
   *                      (y0 at x0, y1 at x1; y0 at z0, y1 at z1 with alongZ). Meshes one walks on carry userData.walk,
   *                      so they are not obstacles. A taller map gives `decks`, a list of floors (several rectangles may
   *                      share a height), and `stairs` as a list; a zone on a floor carries its height `y`.
   *   lobbyD, stationD   optional: depth of the lobby and of the Monitor room, to line them up with a wall
   *   open               true when the shell has the walls and the floor: rooms, lobby and Monitor room draw none
   *   ceiling            height the walking camera stays under, or nothing outdoors; ceilingAt(y) on a map of many floors
   *   dir                optional: the overview's direction [x, y, z], [1, 0.95, 1.1] otherwise
   *   near               optional: the overview camera's near plane, below zero to keep a wide ground in front
   *   yardY              optional: the height of the yard (a roof garden)
   *   frame              optional: { x0, z0, x1, z1, y1 } the overview frames, when the map reaches past it (a street)
   * The floor plan, the fly bounds and the checkpoints are read from what was built, and the zones from the rooms; a
   * layout may add zones of its own to WK.zones. The aisle agents walk along is the strip 0 < z < GAP on every map.
   */
  // What a map file (src/office/maps/) may use. The names the scene sets again on every build are getters, read while
  // the layout runs; keep and realMat are declared further down, so they are passed as calls.
  const kit = {
    WK,
    G,
    M,
    toon,
    glow,
    tex,
    floorTex,
    label,
    kitProp,
    plant: realPlant,
    bookshelf: realShelf,
    makeCourier,
    addAgent,
    envModel,
    scene,
    hemi,
    spots,
    anchors,
    keep: (key, make) => keep(key, make),
    /** Makes `o` a place the player uses with E in walk view (master plan D2): `act` is "ceo", "war", "meet", "shop" or "client". */
    spot(o, name, act) {
      o.userData.spot = { name, act };
      pickable.push(o);
    },
    realMat: (kind, w, h) => realMat(kind, w, h),
    get world() {
      return world;
    },
    get agents3d() {
      return agents3d;
    },
    get yard() {
      return yard;
    },
    get roomCenters() {
      return roomCenters;
    },
    get FONT() {
      return FONT;
    },
    get mcourier() {
      return mcourier;
    },
    get courier() {
      return courier;
    },
    set courier(v) {
      courier = v;
    },
  };
  const MAPS = {
    company: mapCompany(kit),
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
  let batchRun = 0;
  function officeBatch() {
    const run = ++batchRun,
      t0 = performance.now(),
      queue = [];
    world.updateMatrixWorld(true);
    const skip = new Set(pickable);
    for (const it of [...agents3d, ...extras()]) {
      for (const o of [it.hud, it.ch?.g, it.lamp, it.aura]) if (o) skip.add(o);
    }
    for (const sp of spots.values()) if (sp.catObj) skip.add(sp.catObj);
    const groups = new Map();
    // a map's backdrop merges into itself, so the overview can still leave it out of its frame (fit)
    const backdrop = world.userData.backdrop;
    (function walk(o, parent) {
      if (skip.has(o) || !o.visible) return;
      if (o === backdrop) parent = o;
      if (batchable(o)) {
        const k = (parent === world ? "" : "backdrop ") + matKey(o.material);
        (groups.get(k) ?? groups.set(k, { parent, list: [] }).get(k)).list.push(o);
      }
      for (const c of o.children) walk(c, parent);
    })(world, world);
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

  // ---------- people: realistic avatars ----------
  // The avatars are Microsoft Rocketbox (MIT), in public/office/people/ (rebuilt by docs/ui-sandbox/2026-11-18-office-walk-pack.mjs).
  // Each person rides on its character's carrier, so walks, status marks and cards all work on the carrier.
  const PEOPLE = OFFICE_PEOPLE;
  /** The plainest clothes of the pool (hoodies, T-shirts, shorts): only the couriers wear them. */
  const POOR = ["Male_Adult_04", "Male_Adult_09", "Male_Adult_11", "Male_Adult_20", "Female_Adult_12", "Female_Adult_17"];
  let gone = false; // set by destroy()
  const PPL = {
    ready: null,
    loaded: false,
    AV: {},
    CLIP: {},
    TEX: {},
    list: [],
    run: 0,
    env: {},
    envAsked: new Set(),
    kept: new Map(), // the people of the last build, by character and avatar, put back on by the next one
    envDone: new Set(),
    envChain: Promise.resolve(),
  };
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
      await officePeople(ASSETS, []); // the clips; each avatar is read when somebody wears it (peopleApply, walkPlayer)
      const [fbx, su] = await Promise.all([import("three/addons/loaders/FBXLoader.js"), import("three/addons/utils/SkeletonUtils.js")]);
      PPL.FBXLoader = fbx.FBXLoader;
      PPL.clone = su.clone;
      PPL.texL = new THREE.TextureLoader();
      PPL.loaded = true;
    })());
  }
  /**
   * Reads and parses the scenery `ids` not asked for yet, with the materials the first time: only what the map on screen
   * draws. Reads queue behind each other, so whoever waits on one also waits on the reads before it.
   */
  function envLoad(ids) {
    const todo = ids.filter((id) => !PPL.envAsked.has(id));
    for (const id of todo) PPL.envAsked.add(id); // a missing file is not asked for again
    return (PPL.envChain = PPL.envChain.then(async () => {
      if (!todo.length && PPL.envDone.has("materials")) return;
      await officeEnv(ASSETS, todo);
      const { GLTFLoader } = await import("three/addons/loaders/GLTFLoader.js"),
        loader = new GLTFLoader();
      await Promise.all(
        todo
          .filter((id) => window.WALKENV?.models[id])
          .map(
            (id) =>
              new Promise((ok) =>
                loader.parse(
                  window.WALKENV.models[id],
                  "",
                  (g) => {
                    const box = new THREE.Box3().setFromObject(g.scene);
                    PPL.env[id] = { scene: g.scene, min: box.min, size: box.getSize(new THREE.Vector3()), mid: box.getCenter(new THREE.Vector3()) };
                    // kept for the life of the page: a rebuild must not dispose what every copy shares
                    g.scene.traverse((o) => {
                      if (!o.isMesh) return;
                      // glass that bends light (transmission: a clock's cover, a lantern's panes) makes three.js draw every
                      // opaque thing a second time into a texture, on every frame: one clock doubled IT1's draw calls. It
                      // is drawn as plain see-through glass instead.
                      for (const m of [o.material].flat())
                        if (m.transmission > 0) Object.assign(m, { transmission: 0, transparent: true, opacity: Math.min(m.opacity, 0.3), depthWrite: false });
                      SHARED.add(o.geometry).add(o.material);
                      for (const k of ["map", "normalMap", "roughnessMap", "metalnessMap", "aoMap"]) if (o.material[k]) warm(shrink(o.material[k]));
                    });
                    // kept parsed for the page (Settings › Asset Office draws from it too); the base64 text can go
                    (window.WALKENV.scenes ??= {})[id] = g.scene;
                    delete window.WALKENV.models[id];
                    ok();
                  },
                  () => ok(),
                ),
              ),
          ),
      );
      for (const id of [...todo, "materials"]) PPL.envDone.add(id);
    }));
  }
  /** The scenery the map on screen needs: the materials, the shared pieces and its own. */
  const envNeeded = () => ["materials", ...ENV_SHARED, ...(MAPS[WK.map]?.env ?? []), ...(WK.map === "tower" ? [] : outsideEnv(WK.map))];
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
  /**
   * Texture `t` drawn down to `size` px a side. WebKit's GPU process holds about 25 MB per 1024 px texture (measured
   * 2026-11-19): at 512 the four shared props alone took 212 MB less, and the Office must stay under 400 MB.
   */
  function shrink(t, size = 512) {
    const im = t.image;
    if (!im || Math.max(im.width, im.height) <= size) return t;
    const c = document.createElement("canvas");
    c.width = c.height = size;
    c.getContext("2d").drawImage(im, 0, 0, size, size);
    im.close?.();
    t.image = c;
    t.needsUpdate = true;
    return t;
  }
  /**
   * Skin: a physical material with a soft sheen, and light that wraps past the shadow line reddened, as it does
   * through ears, the nose and fingers (subsurface scattering, faked by wrapped diffuse from each directional light).
   */
  const skinMat = (map) => {
    const m = new THREE.MeshPhysicalMaterial({ map, roughness: 0.5, sheen: 0.25, sheenRoughness: 0.6, sheenColor: new THREE.Color(0xffd6c4) });
    m.onBeforeCompile = (sh) => {
      sh.fragmentShader = sh.fragmentShader.replace(
        "#include <lights_fragment_end>",
        `#include <lights_fragment_end>
        #if NUM_DIR_LIGHTS > 0
          for (int i = 0; i < NUM_DIR_LIGHTS; i++) {
            float nl = dot(normal, directionalLights[i].direction);
            reflectedLight.directDiffuse += directionalLights[i].color * (max(0.0, (nl + 0.6) / 1.6) - max(0.0, nl)) * diffuseColor.rgb * vec3(1.0, 0.5, 0.4) * 0.3;
          }
        #endif`,
      );
    };
    m.customProgramCacheKey = () => "skin";
    return m;
  };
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
          if (!map) return new THREE.MeshStandardMaterial({ color: 0x8a8a8a, roughness: 0.8 });
          if (m.name.endsWith("opacity")) return new THREE.MeshStandardMaterial({ map, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.7 });
          // the head map is the face, the neck and the hair: skin lets light through; the body map is mostly cloth
          return m.name.endsWith("head") ? skinMat(map) : new THREE.MeshStandardMaterial({ map, roughness: 0.78 });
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
  /** Every seated character gets a real desk of a person's height and a chair. */
  function peopleDesks() {
    const all = [...agents3d, ...extras()],
      groups = new Set(all.map((it) => it.group));
    for (const it of all) {
      if (it.inYard || it.data.courier) continue;
      for (const c of it.group.children) {
        if (c === it.hud || c === it.ch.g || groups.has(c)) continue;
        c.visible = false; // a keeper's lamp (it stays clickable)
      }
      realDesk(it);
    }
    // one unseen box takes the clicks of a free desk, so the desk itself still merges with the room (a pickable mesh is
    // never merged: every part of every free desk was its own draw call)
    const hitMat = new THREE.MeshBasicMaterial({ visible: false });
    for (const it of freeDesks) {
      realDesk(it);
      const hit = new THREE.Mesh(G.box, hitMat);
      hit.scale.set(1.7, 1.2, 1.9);
      hit.position.set(0, 0.6, 0.6);
      hit.userData.free = it;
      it.group.add(hit);
      pickable.push(hit);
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
  /** Grain over the whole canvas: each pixel lighter or darker by up to amp / 2. */
  const grain = (g, w, h, amp, seed) => {
    rs = seed;
    const im = g.getImageData(0, 0, w, h),
      d = im.data;
    for (let i = 0; i < d.length; i += 4) {
      const n = (rr() - 0.5) * amp;
      d[i] += n;
      d[i + 1] += n;
      d[i + 2] += n;
    }
    g.putImageData(im, 0, 0);
  };
  // Drawn where Poly Haven has nothing that fits (the user: draw a texture when none is found).
  /** Office carpet tiles of 50 cm, laid quarter-turned, 4 × 4 to a canvas; with `bump`, their relief. */
  const carpetDraw = (bump) => (g, w, h) => {
    rs = 31;
    const n = 4,
      t = w / n;
    for (let y = 0; y < n; y++)
      for (let x = 0; x < n; x++) {
        g.fillStyle = bump ? "#808080" : `hsl(218,7%,${37 + rr() * 3}%)`;
        g.fillRect(x * t, y * t, t, t);
        // the rows of the pile, across or along by turns
        g.fillStyle = bump ? "rgba(0,0,0,0.3)" : "rgba(0,0,0,0.07)";
        for (let k = 2; k < t; k += 4)
          if ((x + y) % 2) g.fillRect(x * t + k, y * t, 1.5, t);
          else g.fillRect(x * t, y * t + k, t, 1.5);
        g.fillStyle = bump ? "rgba(0,0,0,0.6)" : "rgba(0,0,0,0.14)"; // the seams
        g.fillRect(x * t, y * t, t, 1);
        g.fillRect(x * t, y * t, 1, t);
      }
    grain(g, w, h, bump ? 90 : 24, 37);
  };
  /** Acoustic ceiling tiles of 60 cm in a light grid, 3 × 3 to a canvas. */
  const ceilingDraw = (g, w, h) => {
    rs = 41;
    g.fillStyle = "#eeede9";
    g.fillRect(0, 0, w, h);
    g.fillStyle = "rgba(90,90,85,0.35)";
    for (let i = 0; i < 9000; i++) g.fillRect(rr() * w, rr() * h, 1.4, 1.4);
    g.fillStyle = "#cfd0cc";
    for (let k = 0; k <= 3; k++) {
      g.fillRect((k * w) / 3 - 3, 0, 6, h);
      g.fillRect(0, (k * h) / 3 - 3, w, 6);
    }
  };
  /** A poured concrete floor: grey, mottled, a few oil stains and a saw-cut joint every 3 m (one canvas). */
  const concreteDraw = (g, w, h) => {
    rs = 71;
    g.fillStyle = "#9a9894";
    g.fillRect(0, 0, w, h);
    for (let i = 0; i < 500; i++) {
      g.fillStyle = `rgba(${rr() < 0.5 ? "255,255,250" : "60,55,50"},0.05)`;
      g.beginPath();
      g.arc(rr() * w, rr() * h, 8 + rr() * 40, 0, 7);
      g.fill();
    }
    for (let i = 0; i < 3; i++) {
      g.fillStyle = "rgba(40,36,32,0.18)";
      g.beginPath();
      g.ellipse(rr() * w, rr() * h, 20 + rr() * 40, 12 + rr() * 25, rr() * 3, 0, 7);
      g.fill();
    }
    g.fillStyle = "rgba(50,48,45,0.6)";
    g.fillRect(0, 0, w, 2);
    g.fillRect(0, 0, 2, h);
    grain(g, w, h, 18, 73);
  };
  /** A data centre's raised floor: 60 cm tiles, every third perforated for the cold air (one canvas, 4 × 4 tiles). */
  const raisedDraw = (g, w, h) => {
    rs = 81;
    const t = w / 4;
    for (let y = 0; y < 4; y++)
      for (let x = 0; x < 4; x++) {
        g.fillStyle = `hsl(210,8%,${88 + rr() * 4}%)`;
        g.fillRect(x * t, y * t, t, t);
        if ((x + y * 4) % 3 === 0) {
          g.fillStyle = "rgba(60,70,85,0.45)";
          for (let i = 10; i < t - 6; i += 9) for (let j = 10; j < t - 6; j += 9) g.fillRect(x * t + i, y * t + j, 3, 3);
        }
        g.fillStyle = "rgba(40,48,60,0.55)";
        g.fillRect(x * t, y * t, t, 2);
        g.fillRect(x * t, y * t, 2, t);
      }
    grain(g, w, h, 8, 83);
  };
  /** Drawn textures, the size of one canvas in metres, and their roughness. */
  const DRAWN = { carpet: [2, 0.95], ceiling: [1.8, 0.9], concrete: [3, 0.8], raised: [2.4, 0.55] };
  /** Photographed surfaces (Poly Haven) and the plain colour that stands in until their file is read. */
  const PLAIN = { plaster: 0xe6e3dc, asphalt: 0x3b3d40, pavement: 0xa8a49c };
  /** Canvas `key` as a texture repeated (rx, ry). The canvases are painted once per page. */
  function realTex(key, rx, ry, srgb = true) {
    const DRAW = {
      brick: brickDraw(false),
      brickB: brickDraw(true),
      floor: planksDraw([26, 40, 30], 6),
      desk: planksDraw([30, 46, 46], 7),
      carpet: carpetDraw(false),
      carpetB: carpetDraw(true),
      ceiling: ceilingDraw,
      concrete: concreteDraw,
      raised: raisedDraw,
    };
    REAL.c ??= {};
    const px = key in DRAW && !/^(brick|floor|desk)/.test(key) ? 512 : 1024; // the drawn surfaces are plain enough for 512
    const t = new THREE.CanvasTexture((REAL.c[key] ??= realCanvas(px, px, DRAW[key])));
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
        (PLAIN[kind]
          ? new THREE.MeshStandardMaterial({ color: PLAIN[kind], roughness: 0.9 }) // the photographs are not loaded
          : DRAWN[kind]
            ? new THREE.MeshStandardMaterial({
                map: realTex(kind, w / DRAWN[kind][0], h / DRAWN[kind][0]),
                ...(kind === "carpet" && { bumpMap: realTex("carpetB", w / 2, h / 2, false), bumpScale: 1.2 }),
                roughness: DRAWN[kind][1],
              })
            : kind === "brick"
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
    // the files may be in from an earlier mount (a language change, a scene given back) before this one's loader is
    if (!e || !PPL.texL) return null;
    const load = (url, srgb) => {
      const t = PPL.texL.load(url, warm);
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      t.wrapS = t.wrapT = THREE.RepeatWrapping;
      t.repeat.set(w / e.size, h / e.size);
      t.anisotropy = 8;
      return t;
    };
    return new THREE.MeshStandardMaterial({
      map: load(e.map, true),
      normalMap: load(e.nor),
      roughnessMap: load(e.rough),
      roughness: 1,
      color: kind === "asphalt" ? 0x6e6e6e : 0xffffff, // the photograph is a worn mid grey: under daylight a street read as pavement
    });
  }
  /**
   * Surface detail for what is drawn in code (master plan A4.1): one tiling micro-normal and roughness map, made once
   * from value noise, so painted boxes catch light like real paint, laminate and powder-coated steel instead of plastic.
   */
  const surfDetail = () =>
    keep("surfDetail", () => {
      const S = 256,
        h = new Float32Array(S * S);
      let sd = 7;
      const rnd = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
      const grid = (n) => Array.from({ length: n * n }, rnd);
      for (const [n, a] of [
        [8, 0.5],
        [32, 0.3],
        [128, 0.2],
      ]) {
        const g = grid(n);
        for (let y = 0; y < S; y++)
          for (let x = 0; x < S; x++) {
            const fx = (x / S) * n,
              fy = (y / S) * n,
              x0 = fx | 0,
              y0 = fy | 0,
              tx = fx - x0,
              ty = fy - y0,
              at = (i, j) => g[((j % n) * n + (i % n)) | 0];
            h[y * S + x] += a * ((at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx) * (1 - ty) + (at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx) * ty);
          }
      }
      const nor = new Uint8Array(S * S * 4),
        rough = new Uint8Array(S * S * 4);
      for (let y = 0; y < S; y++)
        for (let x = 0; x < S; x++) {
          const i = y * S + x,
            dx = (h[y * S + ((x + 1) % S)] - h[y * S + ((x + S - 1) % S)]) * 4,
            dy = (h[((y + 1) % S) * S + x] - h[((y + S - 1) % S) * S + x]) * 4,
            l = Math.hypot(dx, dy, 1);
          nor.set([((-dx / l) * 0.5 + 0.5) * 255, ((-dy / l) * 0.5 + 0.5) * 255, (1 / l) * 0.5 * 255 + 127, 255], i * 4);
          const r = 200 + h[i] * 55;
          rough.set([r, r, r, 255], i * 4);
        }
      const tex = (data) => {
        const t = new THREE.DataTexture(data, S, S);
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.repeat.set(2, 2);
        t.generateMipmaps = true;
        t.minFilter = THREE.LinearMipmapLinearFilter;
        t.needsUpdate = true;
        return t;
      };
      return { nor: tex(nor), rough: tex(rough) };
    });
  const stdMat = (c, r = 0.8, m = 0) =>
    keep(`m${c}|${r}|${m}`, () => {
      const d = surfDetail();
      return new THREE.MeshStandardMaterial({
        color: c,
        roughness: r,
        metalness: m,
        normalMap: d.nor,
        normalScale: new THREE.Vector2(0.12, 0.12),
        roughnessMap: d.rough,
      });
    });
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
    // a map may set its own kind of desk (layout `desk`): "trestle" is a board on two wooden A-frames, as in a garage
    const trestle = WK.lay?.desk === "trestle";
    if (trestle) {
      const pine = stdMat(0xb08a5e, 0.85);
      for (const sd of [-1, 1]) {
        for (const t of [-1, 1]) bx(g, 0.05, top - 0.01, 0.05, sd * (w / 2 - 0.18), 0, t * 0.16, pine).rotation.x = t * 0.32;
        bx(g, 0.05, 0.05, 0.55, sd * (w / 2 - 0.18), top - 0.09, 0, pine);
      }
    } else {
      for (const sd of [-1, 1]) {
        bx(g, 0.05, top - 0.035, 0.05, sd * (w / 2 - 0.07), 0, -0.33, steel);
        bx(g, 0.05, top - 0.035, 0.05, sd * (w / 2 - 0.07), 0, 0.33, steel);
        bx(g, 0.05, 0.04, 0.7, sd * (w / 2 - 0.07), top - 0.075, 0, steel);
      }
      bx(g, w - 0.14, 0.04, 0.04, 0, top - 0.075, -0.33, steel);
    }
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
    } else if (WK.lay?.desk === "crt") {
      // the 1990s: one deep beige CRT on the desk, its screen a little sunk in the bezel, the status lamp on its foot
      const beige = stdMat(0xd8d0bc, 0.7),
        m = new THREE.Group();
      m.position.set(0, top, -0.16);
      g.add(m);
      bx(m, 0.3, 0.04, 0.26, 0, 0, -0.02, beige); // the swivel foot
      bx(m, 0.46, 0.4, 0.42, 0, 0.04, -0.06, beige); // the tube's case
      bx(m, 0.32, 0.26, 0.2, 0, 0.1, -0.33, beige); // the back of the tube
      screen(m, 0.36, 0.27, 0, 0.245, 0.152, 0);
      const l = new THREE.Mesh(G.cyl, realLamp(it.status));
      l.scale.set(0.02, 0.012, 0.02);
      l.rotation.x = Math.PI / 2;
      l.position.set(0.18, 0.08, 0.152);
      l.userData.noBatch = true;
      m.add(l);
      it.realLamp = l;
    } else
      // two screens; three in a gaming studio ("rgb"), the outer ones turned in
      for (const sd of WK.lay?.desk === "rgb" ? [-1, 0, 1] : [-1, 1]) {
        const m = new THREE.Group(),
          three = WK.lay?.desk === "rgb";
        m.position.set(sd * (three ? 0.6 : 0.31), top, -0.2 + (three ? Math.abs(sd) * 0.1 : 0));
        m.rotation.y = -sd * (three ? 0.4 : 0.2);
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
      bx(g, 0.42, 0.012, 0.14, 0, top, 0.2, WK.lay?.desk === "crt" ? stdMat(0xd8d0bc, 0.7) : dark); // keyboard, under the fingers; thin, because resting forearms lie across it
      bx(g, 0.06, 0.025, 0.1, -0.34, top, 0.2, dark); // mouse, by the right hand
    }
    const mug = new THREE.Mesh(G.cyl, stdMat([0xe8e2d6, 0xc94f3d, 0x2f4a43, 0xf2c14e][(hashOf(it.data.name ?? "") * 4) | 0], 0.5));
    mug.userData.steam = true; // a hot drink: walk view shows its steam
    mug.scale.set(0.04, 0.09, 0.04);
    mug.position.set(w / 2 - 0.2, top + 0.045, 0.05);
    g.add(mug);
    // environmental storytelling (master plan B7): a small gold cup on the desk for each approved delivery, up to 3
    let won = 0;
    try {
      won = JSON.parse(localStorage.getItem("office.deliveries") ?? "[]").filter((d) => d.agent === it.data.id).length;
    } catch {}
    for (let k = 0; k < Math.min(3, won); k++) {
      const cup = new THREE.Mesh(G.cyl, stdMat(0xd4a62a, 0.3, 0.9));
      cup.scale.set(0.035, 0.07, 0.035);
      cup.position.set(-w / 2 + 0.15 + k * 0.1, top + 0.035, -0.18);
      g.add(cup);
    }
    // office chair under the sitter
    const c = new THREE.Group(),
      // the chairs of a garage start-up were bought one at a time: each its own colour
      cm = stdMat(trestle ? [0x26282c, 0x6b2f2f, 0x2f4a6b, 0x4a5a3a, 0x7a6a4a][(hashOf((it.data.name ?? "") + "chair") * 5) | 0] : 0x26282c, 0.9);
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
    for (const sd of [-1, 1]) {
      bx(c, 0.04, 0.03, 0.26, sd * 0.25, 0.6, 0.05, steel);
      bx(c, 0.03, 0.2, 0.03, sd * 0.25, 0.42, 0.1, steel); // the armrest's post
    }
    // a castor at the end of each foot, the gas lift's shroud, and the back's mesh in a frame
    for (let i = 0; i < 5; i++) {
      const a = (i + 0.5) * 1.2566,
        w = new THREE.Mesh(G.sph, cm);
      w.scale.setScalar(0.035);
      w.position.set(Math.sin(a) * 0.29, 0.035, Math.cos(a) * 0.29);
      c.add(w);
    }
    const shroud = new THREE.Mesh(G.cyl, cm);
    shroud.scale.set(0.045, 0.12, 0.045);
    shroud.position.set(0, 0.14, 0);
    c.add(shroud);
    const back = bx(c, 0.36, 0.42, 0.012, 0, 0.6, 0.37, stdMat(0x3a3d44, 0.95));
    // a gaming studio's desk: a strip of light under its front edge and stripes up the chair, in the team's colour
    const hue = WK.lay?.desk === "rgb" && WK.lay.deskHue?.(it.data.room);
    if (hue) {
      bx(g, w - 0.1, 0.02, 0.02, 0, top - 0.06, 0.39, glow(hue));
      bx(c, 0.46, 0.5, 0.05, 0, 0.62, 0.35, stdMat(0x1c1c22, 0.6)).rotation.x = 0.2; // the tall gaming back
      for (const sx of [-0.14, 0.14]) bx(c, 0.05, 0.5, 0.055, sx, 0.62, 0.35, glow(hue)).rotation.x = 0.2;
    }
    back.rotation.x = 0.2;
    // what lies on a desk: a notebook and a pen, a sticky note on the screen, the cables down the back; a phone or
    // headphones on some
    const h = hashOf((it.data.name ?? "") + "desk");
    if (!helper) {
      const book = bx(g, 0.18, 0.015, 0.24, 0.42, top, 0.14, stdMat([0x2f4a43, 0x8a2f2f, 0x23364f, 0x4a4a4a][(h * 4) | 0], 0.7));
      book.rotation.y = (h - 0.5) * 0.5;
      bx(g, 0.01, 0.01, 0.13, 0.28, top, -0.06, stdMat(0x1f3f8f, 0.4)).rotation.y = 0.3;
      bx(g, 0.07, 0.07, 0.005, 0.12, top + 0.4, -0.16, stdMat(0xf5e27a, 0.8)); // the sticky note on the screen's bezel
      bx(g, 0.04, 0.01, 0.4, 0.05, top - 0.4, -0.38, dark); // the cable tray under the top
      bx(g, 0.02, top - 0.05, 0.02, 0.02, 0, -0.37, dark); // the cables down to the floor
      if (h > 0.66) {
        bx(g, 0.18, 0.04, 0.2, -0.55, top, -0.05, dark); // a desk phone
        bx(g, 0.05, 0.03, 0.18, -0.6, top + 0.04, -0.05, dark);
      } else if (h > 0.33) {
        const band = new THREE.Mesh(G.tor, dark); // headphones lying flat
        band.scale.setScalar(0.08);
        band.rotation.x = Math.PI / 2;
        band.position.set(-0.55, top + 0.02, -0.05);
        g.add(band);
      }
    }
    it.realSt = it.status;
    it.group.add(g);
  }
  /**
   * The lighting a map's `hdri` (a Poly Haven photo of a real room in public/office/hdri/) gives, once loaded:
   * { tex, scale }, where scale brings its mean brightness to HDRI_MEAN, since a photo's windows are far brighter than
   * the generic room. Undefined until loaded. Each is read once and kept.
   * ponytail: plain mean over the equirect pixels, no cos-latitude weight; weight it if a sky-heavy photo looks off.
   */
  const HDRI_MEAN = 0.4;
  function hdri(id) {
    if (!id) return;
    REAL.hdri ??= {};
    if (!(id in REAL.hdri)) {
      REAL.hdri[id] = null;
      new RGBELoader().setDataType(THREE.FloatType).load(`${ASSETS}hdri/${id}.hdr`, (t) => {
        const d = t.image.data;
        let sum = 0;
        for (let i = 0; i < d.length; i += 4) sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
        const pm = new THREE.PMREMGenerator(renderer);
        REAL.hdri[id] = { tex: pm.fromEquirectangular(t).texture, scale: HDRI_MEAN / (sum / (d.length / 4)) };
        t.dispose();
        pm.dispose();
        envApply();
        invalidate();
      });
    }
    return REAL.hdri[id] ?? undefined;
  }
  /**
   * Bounce light: once a map is built and after each change of light, the scene is photographed in six directions from
   * the middle of the floor and turned into a light probe, so walls, floor and furniture tint what stands among them
   * (coloured light from a brick wall, warm light off a wooden floor). ponytail: one probe for the whole map; a grid
   * of probes would let each room keep its own colour.
   */
  const giRT = new THREE.WebGLCubeRenderTarget(32, { type: THREE.HalfFloatType }),
    giCam = new THREE.CubeCamera(0.1, 120, giRT),
    gi = new THREE.LightProbe();
  gi.intensity = 0;
  scene.add(gi);
  let giTimer = 0;
  function giUpdate() {
    clearTimeout(giTimer);
    giTimer = setTimeout(async () => {
      if (!world || !REAL.center || gone) return;
      giCam.position.copy(REAL.center).setY(1.4);
      gi.intensity = 0; // the probe does not light its own photograph
      giCam.update(renderer, scene);
      const p = await LightProbeGenerator.fromCubeRenderTarget(renderer, giRT);
      if (gone) return;
      gi.sh.copy(p.sh);
      gi.intensity = 0.8;
      invalidate();
    }, 400);
  }
  /** Lights the scene with the map's HDRI by day once it is loaded; with the generic room otherwise, dimmed at night. */
  function envApply() {
    if (!REAL.env) return;
    const night = AMB.now?.time === "night",
      h = !night && hdri(MAPS[WK.map]?.hdri);
    scene.environment = h ? h.tex : REAL.env;
    scene.environmentIntensity = 0.42 * (night ? 0.35 : 1) * (h ? h.scale : 1);
    giUpdate();
  }
  /** Physical materials, no outlines, shadows from one sun, a room environment. Runs after each build in people mode. */
  function peopleReal() {
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    if (!REAL.env) {
      const pm = new THREE.PMREMGenerator(renderer);
      REAL.env = pm.fromScene(new RoomEnvironment(), 0.04).texture;
      pm.dispose(); // its blur buffer stayed allocated
    }
    envApply();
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
    moon.castShadow = (WK.q.level ?? 0) <= (WK.q.floor ?? 0); // the sun's shadow stays at the RAM floor (D5)
    Object.assign(moon.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 1, far: 140 });
    moon.shadow.camera.updateProjectionMatrix();
    moon.shadow.mapSize.set(2048, 2048);
    moon.shadow.bias = -0.0006;
    moon.shadow.normalBias = 0.04;
    const conv = new Map(),
      ink = [],
      b = new THREE.Box3();
    REAL.ceils = [];
    world.traverse((o) => {
      if (!o.isMesh || o.isSkinnedMesh) return;
      if (o.material === INK) return void ink.push(o); // the outline is a cartoon device
      const m = o.material;
      // a glass wall: a faint flat tint read as frosted glass; real glass is clear face on and mirrors at a grazing angle
      if (m?.isMeshBasicMaterial && m.transparent && !m.map && m.opacity <= 0.4 && b.setFromObject(o).max.y - b.min.y > 1.5) {
        if (!conv.has(m)) conv.set(m, glassMat(m.side));
        o.material = conv.get(m);
        return;
      }
      if (m?.isMeshToonMaterial) {
        let n = conv.get(m);
        if (!n) {
          const l = 0.3 * m.color.r + 0.59 * m.color.g + 0.11 * m.color.b,
            metal = l < 0.06; // the near-black parts are steel
          n = new THREE.MeshStandardMaterial({
            color: m.color,
            map: m.map,
            normalMap: surfDetail().nor,
            normalScale: new THREE.Vector2(0.12, 0.12),
            roughnessMap: surfDetail().rough,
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
      // a ceiling: a wide plane overhead. It shades the floor in walk view, so the sun comes in only through windows
      // and glass walls (and the sunlit air shows its shafts); the overview, which looks through it, keeps the sun.
      if (!o.castShadow && !o.material.transparent && b.min.y > 2 && (b.max.x - b.min.x) * (b.max.z - b.min.z) > 20) REAL.ceils.push(o);
    });
    for (const o of REAL.ceils) o.castShadow = WK.on;
    WK.lamps = [];
    world.traverse((o) => o.userData.lamp && WK.lamps.push(o.getWorldPosition(new THREE.Vector3()).add(new THREE.Vector3(0, -0.15, 0))));
    for (const o of ink) o.removeFromParent();
  }
  /**
   * Glass: a dark, smooth physical surface whose see-through-ness follows the angle (Schlick's Fresnel): about 6% face
   * on, nearly a mirror of the environment at a grazing angle. Shared by every glass wall of the map.
   */
  function glassMat(side) {
    return keep(`glass${side}`, () => {
      const m = new THREE.MeshStandardMaterial({ color: 0x0b0f12, roughness: 0.04, metalness: 0, transparent: true, depthWrite: false, side });
      m.onBeforeCompile = (sh) => {
        sh.fragmentShader = sh.fragmentShader.replace(
          "#include <opaque_fragment>",
          `float fres = 0.06 + 0.94 * pow(1.0 - abs(dot(normalize(vViewPosition), normal)), 5.0);
          diffuseColor.a = clamp(fres * 1.6, 0.0, 0.85);
          #include <opaque_fragment>`,
        );
      };
      m.customProgramCacheKey = () => "glass";
      return m;
    });
  }
  /** The walk demo's plant: a pale pot and many thin leaves. */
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
  // Real-looking props every map shares. Each stands on the floor at its group's origin and is built from the shared
  // boxes, cylinders and spheres with physical materials.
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
    if (/ceiling_lamp|hanging_light/.test(id)) g.userData.lamp = true; // the walk view's lamp shadow looks for these
    if (/plant|shrub|tree|fern|palm/i.test(id)) g.userData.sway = true; // leaves move a little in walk view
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
      // a tabby, lying with its head up; it faces +x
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

  /** Draws the current ambience on the current world. Runs after each build and on every change. */
  function applyAmbience() {
    if (!world) return;
    const A = (AMB.now = resolveAmbience(AMB.pick)),
      Tm = AMB_TIME[A.time],
      Wt = AMB_WEATHER[A.weather],
      night = A.time === "night",
      grey = AMB_GREY.clone().multiplyScalar(night ? 0.22 : 1);
    PART.rain.value = A.weather === "rain" ? 1 : 0; // rain runs down the windows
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
    envApply(); // the rooms of the HDRIs are photographed by day: a night falls back to the generic room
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
      if (tag === "window") {
        m.color.setHex(Tm.win).lerp(grey, Wt.grey * 0.6);
        rainPatch(m);
      } else if (tag === "sunpatch") m.visible = (m.opacity = Tm.patch * Wt.sun) > 0.01;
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
  // ---------- small particles of walk view (master plan A3) ----------
  // Dust motes float round the player and show only where the sun reaches them (each one tests the sun's shadow map);
  // steam rises from the mugs nearby; rain runs down the windows' glass on a rainy day. All in walk view only, drawn
  // only while walk view is drawing anyway.
  const PART = { time: { value: 0 }, rain: { value: 0 } };
  const dust = (() => {
    const N = 360,
      geo = new THREE.BufferGeometry(),
      pos = new Float32Array(N * 3),
      seed = new Float32Array(N);
    for (let i = 0; i < N; i++) seed[i] = Math.random();
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute("seed", new THREE.BufferAttribute(seed, 1));
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: { tShadow: { value: null }, shadowM: { value: new THREE.Matrix4() }, color: { value: new THREE.Color() }, time: PART.time },
      vertexShader: /* glsl */ `
        #include <packing>
        uniform sampler2D tShadow;
        uniform mat4 shadowM;
        uniform float time;
        attribute float seed;
        varying float vLit;
        void main() {
          vec4 sp = shadowM * modelMatrix * vec4(position, 1.0);
          vec3 s = sp.xyz / sp.w;
          bool inside = all(greaterThan(s, vec3(0.0))) && all(lessThan(s, vec3(1.0)));
          vLit = inside && s.z <= unpackRGBAToDepth(texture2D(tShadow, s.xy)) + 0.002 ? 0.5 + 0.5 * sin(time * 1.7 + seed * 40.0) : 0.0;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = (1.5 + seed * 2.0) * 60.0 / -mv.z;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 color;
        varying float vLit;
        void main() {
          float r = length(gl_PointCoord - 0.5);
          if (vLit <= 0.0 || r > 0.5) discard;
          gl_FragColor = vec4(color * vLit * (1.0 - r * 2.0) * 0.5, 1.0);
        }`,
    });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    return { N, pos, seed, pts, mat };
  })();
  const steam = (() => {
    const N = 6 * 14,
      geo = new THREE.BufferGeometry(),
      pos = new Float32Array(N * 3),
      age = new Float32Array(N);
    for (let i = 0; i < N; i++) age[i] = (i % 14) / 14;
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    geo.setAttribute("age", new THREE.BufferAttribute(age, 1).setUsage(THREE.DynamicDrawUsage));
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        attribute float age;
        varying float vA;
        void main() {
          vA = age;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = (4.0 + age * 14.0) * 40.0 / -mv.z;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying float vA;
        void main() {
          float r = length(gl_PointCoord - 0.5);
          if (r > 0.5) discard;
          gl_FragColor = vec4(vec3(0.95), (1.0 - r * 2.0) * (1.0 - vA) * vA * 0.5);
        }`,
    });
    const pts = new THREE.Points(geo, mat);
    pts.frustumCulled = false;
    return { N, pos, age, pts, mugs: [], key: "" };
  })();
  const pv = new THREE.Vector3();
  function stepParts(dt) {
    PART.time.value += dt;
    // dust: a box round the player, wrapped as the player walks, drifting slowly; daytime and sun only
    const day = AMB.now && AMB.now.time !== "night" && moon.castShadow && moon.shadow.map && WK.q.level === 0;
    if (day && !dust.pts.parent) scene.add(dust.pts);
    else if (!day && dust.pts.parent) dust.pts.removeFromParent();
    if (day) {
      const { N, pos, seed } = dust,
        R = 6,
        t = PART.time.value;
      for (let i = 0; i < N; i++) {
        const k = seed[i] * 1000;
        let x = (k * 7.13) % (2 * R),
          z = (k * 3.71) % (2 * R);
        x = ((x + t * 0.05 * Math.sin(k) - WK.pos.x + 1000 * R) % (2 * R)) - R + WK.pos.x;
        z = ((z + t * 0.04 * Math.cos(k) - WK.pos.z + 1000 * R) % (2 * R)) - R + WK.pos.z;
        pos.set([x, WK.y + 0.3 + ((k * 1.37 + t * 0.03) % 2.6), z], i * 3);
      }
      dust.pts.geometry.attributes.position.needsUpdate = true;
      dust.mat.uniforms.tShadow.value = moon.shadow.map.texture;
      dust.mat.uniforms.shadowM.value.copy(moon.shadow.matrix);
      dust.mat.uniforms.color.value.copy(moon.color).multiplyScalar(Math.min(1.5, moon.intensity / 2));
    }
    // steam: the six mugs nearest the player
    const key = world?.uuid + PPL.list.length;
    if (steam.key !== key) {
      steam.key = key;
      steam.all = [];
      world?.traverse((o) => {
        if (o.userData.steam) steam.all.push(o);
        if (o.userData.sway) o.traverse((c) => c.isMesh && [c.material].flat().forEach((m) => m && !reduced && swayPatch(m)));
      });
    }
    steam.mugs = (steam.all ?? [])
      .map((o) => [o.getWorldPosition(new THREE.Vector3()), o])
      .filter(([p]) => p.distanceToSquared(WK.pos) < 100)
      .sort((a, b) => a[0].distanceToSquared(WK.pos) - b[0].distanceToSquared(WK.pos))
      .slice(0, 6);
    if (steam.mugs.length && !steam.pts.parent) scene.add(steam.pts);
    else if (!steam.mugs.length && steam.pts.parent) steam.pts.removeFromParent();
    const { N, pos, age } = steam;
    for (let i = 0; i < N; i++) {
      const m = steam.mugs[(i / 14) | 0];
      age[i] = (age[i] + dt * 0.35) % 1;
      if (!m) pos.set([0, -99, 0], i * 3);
      else {
        const a = age[i],
          w = Math.sin(PART.time.value * 2 + i) * 0.015 * a;
        pv.copy(m[0]);
        pos.set([pv.x + w, pv.y + 0.06 + a * 0.28, pv.z + Math.cos(i * 1.3) * 0.01 * a], i * 3);
      }
    }
    steam.pts.geometry.attributes.position.needsUpdate = true;
    steam.pts.geometry.attributes.age.needsUpdate = true;
  }
  /** Leaves sway (master plan A6): a vertex offset that grows with the height in the model, patched once per material. */
  function swayPatch(m) {
    if (m.userData.sway) return;
    m.userData.sway = true;
    const before = m.onBeforeCompile,
      key = m.customProgramCacheKey;
    m.onBeforeCompile = (sh, r) => {
      before?.call(m, sh, r);
      sh.uniforms.uSwayT = PART.time;
      sh.vertexShader =
        "uniform float uSwayT;\n" +
        sh.vertexShader.replace(
          "#include <begin_vertex>",
          `#include <begin_vertex>
          float sw = max(0.0, position.y);
          transformed.x += sin(uSwayT * 1.3 + position.y * 3.0 + position.z * 2.0) * 0.012 * sw;
          transformed.z += cos(uSwayT * 1.1 + position.x * 2.5) * 0.010 * sw;`,
        );
    };
    m.customProgramCacheKey = () => (key ? key.call(m) : "") + "|sway";
    m.needsUpdate = true;
  }
  /** Rain running down a window's glass, patched once into each window material; PART.rain turns it on. */
  function rainPatch(m) {
    if (m.userData.rainy) return;
    m.userData.rainy = true;
    const before = m.onBeforeCompile;
    m.onBeforeCompile = (sh, r) => {
      before?.call(m, sh, r);
      sh.uniforms.uRain = PART.rain;
      sh.uniforms.uTime = PART.time;
      sh.vertexShader = "varying vec2 vRainUv;\n" + sh.vertexShader.replace("#include <uv_vertex>", "#include <uv_vertex>\nvRainUv = uv;");
      sh.fragmentShader =
        "uniform float uRain, uTime;\nvarying vec2 vRainUv;\n" +
        sh.fragmentShader.replace(
          "#include <dithering_fragment>",
          `#include <dithering_fragment>
          if (uRain > 0.0) {
            vec2 g = vec2(vRainUv.x * 60.0, vRainUv.y * 6.0 + uTime * (0.6 + fract(floor(vRainUv.x * 60.0) * 0.37) * 0.8));
            float col = fract(sin(floor(g.x) * 12.9898) * 43758.5453);
            float streak = smoothstep(0.45, 0.5, fract(g.x)) * smoothstep(0.55, 0.5, fract(g.x)) * smoothstep(0.0, 0.7, fract(g.y)) * step(0.55, col);
            gl_FragColor.rgb = mix(gl_FragColor.rgb * (1.0 - 0.18 * uRain), vec3(0.85, 0.9, 1.0), streak * 0.5 * uRain);
          }`,
        );
    };
    m.customProgramCacheKey = () => "rainglass";
    m.needsUpdate = true;
  }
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
   * Puts a person on every character. Runs after each build, once the avatars are loaded.
   * Nobody looks like anybody else: each character gets an avatar of its own (26 of them: skin, hair, clothes and build
   * all differ), never the PM's, and its own height and width. Only when there are more characters than avatars does
   * one come back, and then with another build and a tint. An avatar is read the first time it is needed, one per
   * timer turn, so a rebuild never blocks on reading many at once.
   */
  function peopleApply() {
    const run = ++PPL.run,
      its = [...agents3d, ...extras()];
    PPL.total = its.length;
    PPL.at = performance.now();
    setTimeout(invalidate, 2100); // the frame the hold above gives up on, if a person never arrives
    const old = PPL.kept,
      before = old.size > 0; // a first build seats everyone; later ones walk the newcomers in
    PPL.kept = new Map();
    peopleLoad().then(async () => {
      const pool = Object.keys(PEOPLE).filter((id) => id !== WK.pm && !POOR.includes(id)),
        taken = new Map(),
        names = new Map(),
        cast = its.map((it) => {
          const name = (it.data.name ?? "") + (it.data.parent ?? "") + (it.data.monitor ? "m" : ""),
            seen = names.get(name) ?? 0,
            key = name + (seen || ""), // two couriers share a name: the second is "Culi1"
            hash = (salt) => hashOf(key + salt);
          names.set(name, seen + 1);
          const from = it.data.courier ? POOR : pool; // the couriers wear only the worn, plain clothes
          let i = Math.floor(hash("") * from.length) % from.length,
            n = 0;
          while (taken.has(from[i]) && n++ < from.length) i = (i + 1) % from.length;
          const id = from[i],
            again = taken.get(id) ?? 0; // only when the characters outnumber the avatars
          taken.set(id, again + 1);
          return { it, id, again, hash, key: [key, id, again, it.data.helper ? 1 : 0].join("|") };
        });
      // only the avatars somebody wears are read, all at once
      await whileAlive(officePeople(ASSETS, [...taken.keys()]));
      let made = 0;
      for (const { it, id, again, hash, key } of cast) {
        if (run !== PPL.run) return; // rebuilt meanwhile
        // The same character in the same avatar: the person drawn before goes back on, at once, with no copy and no
        // new shaders. A rebuild then shows nobody missing, even for a frame.
        if (!old.has(key)) {
          // reading an avatar takes a while, and so does copying a few: one new avatar, or four copies, per timer turn
          if (!PPL.AV[id] || made++ % 4 === 3) await new Promise((r) => setTimeout(r));
          if (run !== PPL.run) return;
        }
        const fresh = !old.has(key);
        wear(it, id, again, hash, key, old);
        if (fresh && before && !it.data.courier && !it.data.monitor) atDoor(it)?.();
      }
    }, peopleFail);
  }
  /** Puts avatar `id` on character `it`: the person kept from the last build under `key`, or a new copy. */
  function wear(it, id, again, hash, key, old) {
    const g = it.ch.g;
    let p = old.get(key);
    old.delete(key);
    if (!p) {
      const k = it.data.helper ? 0.94 : 1,
        tall = 0.95 + hash("h") * 0.1,
        wide = 0.93 + hash("w") * 0.16;
      p = person(id, k);
      p.seatY = (1 - k * tall) * 0.765; // a shorter or taller sitter is raised or lowered so the wrists stay on the desk
      p.root.scale.set((0.01 * k * wide) / g.scale.x, (0.01 * k * tall) / g.scale.x, (0.01 * k * wide) / g.scale.x); // the rig is scaled; the person is not
      if (again || it.data.courier) {
        // a courier's clothes are faded and grimy; a second wearer of an avatar gets a tint of its own
        const tint = it.data.courier ? new THREE.Color(0x9c8f7a) : new THREE.Color().setHSL(hash("t"), 0.25, 0.72);
        p.root.traverse((o) => {
          if (o.isSkinnedMesh) o.material = o.material.map((m) => Object.assign(m.clone(), { color: tint }));
        });
      }
      p.build = [tall, wide];
    }
    p.sit = !it.inYard && !it.data.courier; // the same agent may have moved to the yard
    PPL.kept.set(key, p);
    g.add(p.root);
    g.getWorldPosition(v3p);
    p.x = v3p.x;
    p.z = v3p.z;
    p.late = 0;
    it.person = p;
    PPL.list.push(it);
    invalidate();
  }
  /** A person for a helper that joined without a rebuild: the same draw as peopleApply, against who is on the map now. */
  function personFor(it, then) {
    PPL.total++;
    const key = (it.data.name ?? "") + (it.data.parent ?? ""),
      hash = (salt) => hashOf(key + salt),
      taken = new Set(PPL.list.map((x) => x.person.id)),
      pool = Object.keys(PEOPLE).filter((id) => id !== WK.pm && !POOR.includes(id)),
      run = PPL.run;
    let i = Math.floor(hash("") * pool.length) % pool.length,
      n = 0;
    while (taken.has(pool[i]) && n++ < pool.length) i = (i + 1) % pool.length;
    const id = pool[i],
      again = taken.has(id) ? 1 : 0;
    whileAlive(officePeople(ASSETS, [id])).then(() => {
      if (run !== PPL.run || !agents3d.includes(it)) return;
      wear(it, id, again, hash, [key, id, again, 1].join("|"), new Map());
      then?.();
    }, peopleFail);
  }
  /** The avatar file is missing: the scene stays hidden and says what is missing. */
  function peopleFail() {
    PPL.ready = null;
    $("loading").textContent = tr("Thiếu bộ nhân vật (office/people/)");
    $("loading").hidden = false;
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
      // nearby people move every frame, the middle distance every second frame, far ones every third
      const d2 = WK.on ? v3p.distanceToSquared(cam.position) : 1e9,
        every = d2 < 64 ? 1 : d2 < 900 ? 2 : 3;
      if ((frames + i) % every) continue;
      const moved = Math.hypot(v3p.x - p.x, v3p.z - p.z) / Math.max(p.late, 1e-3);
      p.x = v3p.x;
      p.z = v3p.z;
      const walking = moved > 0.4,
        jog = moved > 2.6, // the courier on an errand
        sit = p.sit && moved <= 0.4 && !onTrip(it),
        turn = Math.floor(now / 15000) + i; // a seated person changes what it does every quarter of a minute
      const a = personPlay(
        p,
        jog ? "run_neutral" : walking ? "walk_neutral" : sit ? sitClip(it.status, turn) : it.status === "busy" ? "work_table" : "idle_look_around_01",
        0.6,
      );
      a.timeScale = walking ? Math.min(1.8, Math.max(0.6, moved / ((jog ? 3.4 : 1.4) * p.k))) : 1;
      const g = it.ch.g;
      p.root.position.z = sit ? -0.1 / g.scale.x : 0;
      p.root.position.y = sit ? p.seatY / g.scale.x : 0;
      p.mixer.update(p.late);
      // typing: the hands go to the keys (in over a moment, out again when the work stops) and the fingers tap
      p.type = (p.type ?? 0) + ((sit && it.status === "busy" ? 1 : 0) - (p.type ?? 0)) * Math.min(1, p.late * 3);
      p.late = 0;
      if (p.type > 0.02) personType(it, p, now / 1000 + i * 1.7);
      personFace(it, p, now / 1000);
    }
  }
  /**
   * The face after the clip (master plan A5): the eyelids blink every few seconds, the head turns towards the player
   * standing near in walk view (yaw only, at most 50°), and the mouth and brows follow the agent's state: a small smile
   * when idle after work, raised inner brows when waiting, drawn-down brows and mouth corners when stuck. Offsets are
   * in world directions scaled by the eye distance, so they hold whatever units and bone axes the avatar uses.
   */
  const fv = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()],
    fq = [new THREE.Quaternion(), new THREE.Quaternion()],
    UP = new THREE.Vector3(0, 1, 0);
  function personFace(it, p, t) {
    if (!p.face) {
      const b = (n) => p.root.getObjectByName(`Bip01_${n}`);
      p.face = {
        head: b("Head"),
        lids: [
          [b("LEyeBlinkTop"), b("LEyeBlinkBottom")],
          [b("REyeBlinkTop"), b("REyeBlinkBottom")],
        ].filter(([a, c]) => a && c),
        mouth: [b("LMouthCorner"), b("RMouthCorner")].filter(Boolean),
        brows: [b("LInnerEyebrow"), b("RInnerEyebrow")].filter(Boolean),
        eyes: [b("LEye"), b("REye")],
        next: t + 1 + hashOf(it.data.id ?? "") * 4,
        rest: new Map(),
      };
      for (const o of [...p.face.lids.flat(), ...p.face.mouth, ...p.face.brows]) p.face.rest.set(o, o.position.clone());
    }
    const F = p.face;
    if (!F.head || !F.eyes[0] || !F.eyes[1]) return;
    for (const [o, r] of F.rest) o.position.copy(r);
    p.root.updateMatrixWorld(true);
    const unit = F.eyes[0].getWorldPosition(fv[0]).distanceTo(F.eyes[1].getWorldPosition(fv[1])); // about 6.5 cm
    // a world-space nudge of bone `o` by `dir` × `k` eye distances
    const nudge = (o, dir, k) => {
      o.parent.updateWorldMatrix(true, false);
      const a = o.getWorldPosition(fv[2]),
        b = fv[3].copy(a).addScaledVector(dir, unit * k);
      o.position.add(o.parent.worldToLocal(b).sub(o.parent.worldToLocal(a)));
    };
    // blink: about 130 ms, every 2.5 to 6 s
    if (t > F.next + 0.13) F.next = t + 2.5 + Math.random() * 3.5;
    const shut = t > F.next ? Math.sin(((t - F.next) / 0.13) * Math.PI) : 0;
    if (shut > 0)
      for (const [top, bot] of F.lids) {
        top.getWorldPosition(fv[0]);
        bot.getWorldPosition(fv[1]);
        nudge(top, fv[1].sub(fv[0]).normalize(), shut * 0.16);
      }
    // expression by state
    const st = it.status,
      smile = st === "idle" ? 0.05 : 0,
      down = st === "stuck" || st === "error" ? 0.06 : 0,
      raise = st === "waiting" ? 0.05 : 0;
    for (const o of F.mouth) nudge(o, UP, smile - down);
    for (const o of F.brows) nudge(o, UP, raise - down);
    // the head turns to the player close by
    if (WK.on && !reduced) {
      F.head.getWorldPosition(fv[0]);
      const dx = WK.pos.x - fv[0].x,
        dz = WK.pos.z - fv[0].z,
        d = Math.hypot(dx, dz);
      F.look = (F.look ?? 0) + ((d < 3.5 && d > 0.4 ? 1 : 0) - (F.look ?? 0)) * Math.min(1, p.late + 0.05);
      if (F.look > 0.01) {
        const face = Math.atan2(fv[1].set(0, 0, 1).applyQuaternion(p.root.getWorldQuaternion(fq[0])).x, fv[1].z);
        let yaw = Math.atan2(dx, dz) - face;
        yaw = Math.atan2(Math.sin(yaw), Math.cos(yaw));
        yaw = Math.max(-0.87, Math.min(0.87, yaw)) * F.look;
        F.head.getWorldQuaternion(fq[1]);
        fq[1].premultiply(fq[0].setFromAxisAngle(UP, yaw));
        F.head.parent.getWorldQuaternion(fq[0]).invert();
        F.head.quaternion.copy(fq[0].multiply(fq[1]));
      }
    }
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
  WK.live = () => WK.on && (walkMoving() || !!WK.intro || performance.now() < WK.until);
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
    moon.castShadow = level <= (q.floor ?? 0); // off only when a slow machine steps below its floor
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
    else if (q.calm > q.wait && q.level > (q.floor ?? 0)) walkSetQuality(q.level - 1);
  }

  // The player: the PM's own person, never an agent's look.
  const walkHolder = new THREE.Group();
  let walkRig = null;
  function walkPlayer() {
    if (walkRig) return;
    const shadow = M(
      G.disc,
      glow(0x000000, { transparent: true, opacity: 0.28, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }),
      [0, 0.03, 0],
      [0.55, 0.55, 1],
      [-Math.PI / 2, 0, 0],
    );
    const tag = label("Bạn · PM", { kind: "staff", size: 0.3, color: "#14110f", plate: "#ffd9a8", edge: "#ffd9a8" });
    WK.pm ??= PEOPLE[store("office.pm")] ? store("office.pm") : "Business_Male_07";
    if (!PPL.loaded || !window.WALK?.fbx[WK.pm])
      return void peopleLoad()
        .then(() => whileAlive(officePeople(ASSETS, [WK.pm])))
        .then(
          () => WK.on && walkPlayer(),
          () => {},
        );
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
  }

  /** Floor plan from the world itself: every mesh that stands on the floor is a rectangle; high ones also stop the camera. */
  // A pitched roof: a prism along x with its ridge up, its triangle in the y-z plane (apex at y = 1, eaves at y = -0.5,
  // z = ±0.866). It was a three-sided cylinder only laid on its side, so its ridge pointed sideways and roofs leaned.
  let prism = null;
  /** A pitched roof over a building w × d with walls `top` high, its ridge `rise` above them. */
  const roof = (out, m, x, top, z, w, d, rise) => out.add(M(prism, m, [x, top + rise / 3, z], [w, rise / 1.5, d / 1.732]));
  /**
   * The outside round a building, for every map (the user: realism is a rule of all maps, not one map's fix), in the
   * map's own style (OUTSIDE): the ground under and round the building, a street in front and on the right with kerbs
   * and markings, lamps and things on the pavement, and buildings across the streets and behind, where the overview
   * looks past them. It is the world's backdrop: the overview frames the office without it, and nobody walks there. A
   * map with an outside of its own (a tower floor over a city) sets world.userData.backdrop itself.
   */
  function surroundings() {
    const o = OUTSIDE[WK.map] ?? OUTSIDE.default;
    world.updateMatrixWorld(true);
    const bb = new THREE.Box3().setFromObject(world),
      out = new THREE.Group();
    world.userData.backdrop = out;
    world.add(out);
    const x0 = bb.min.x,
      x1 = bb.max.x,
      zB = bb.min.z,
      zF = bb.max.z,
      xc = (x0 + x1) / 2,
      zc = (zB + zF) / 2,
      PW = 4,
      RW = o.road,
      far = 90 + Math.max(x1 - x0, zF - zB) / 2,
      G0 = o.groundY ?? -0.15; // the ground, one step below the office floor (lower round a station platform)
    let sd = o.seed;
    const r = () => (sd = (sd * 1664525 + 1013904223) >>> 0) / 4294967296,
      span = (a) => a[0] + r() * (a[1] - a[0]);
    const box = (m, w, h, d, x, y, z) => out.add(M(G.box, m, [x, y + h / 2, z], [w, h, d]));
    const flat = (m, w, d, x, z, y) => box(m, w, 0.1, d, x, y - 0.1, z);
    const grass =
      o.ground === "snow"
        ? stdMat(0xf2f6fa, 0.9)
        : o.ground === "sand"
          ? stdMat(0xe0c493, 0.95) // warm sand: the paler tone read as grey in the evening light
          : toon(0xffffff, { map: floorTex(["#5f8a4a", "#557e42", "grass"], [far / 2, far / 2]) });
    const bark = stdMat(0x6b4f36, 0.9),
      leaf = [stdMat(0x4c8f4f, 0.85), stdMat(0x5fa05a, 0.85), stdMat(0x3f7a48, 0.85)];
    if (o.river) {
      // a wide river round the map: the water, the far bank behind with palms
      flat(stdMat(0x5fae9d, 0.3, 0.05), far * 2, far * 2, xc, zc, G0 - 0.3);
      flat(grass, far * 2, far, xc, zB - 24 - far / 2, G0 + 0.1);
      for (let x = xc - far; x < xc + far; x += 5 + r() * 4) {
        const k = 1 + r() * 0.5,
          tx = x,
          tz = zB - 25 - r() * 6;
        out.add(M(G.cyl, bark, [tx, G0 + 2.5 * k, tz], [0.18 * k, 5 * k, 0.18 * k], [0, 0, 0.15]));
        for (let f = 0; f < 6; f++)
          out.add(M(G.sph, leaf[f % 3], [tx + Math.cos(f) * 1.1 * k, G0 + 5 * k, tz + Math.sin(f) * 1.1 * k], [1.3 * k, 0.25 * k, 0.5 * k], [0, -f, 0.3]));
      }
    } else {
      flat(
        o.ground === "grass" || o.ground === "snow" || o.ground === "sand" ? grass : realMat("pavement", far * 2, far * 2),
        far * 2,
        far * 2,
        xc,
        zc,
        G0 - 0.02,
      );
      // the pavement round the building, where there is a street or a paved site; none in a forest, a field or the snow
      if (RW || o.ground === "pavement") flat(realMat("pavement", x1 - x0 + 2 * PW, zF - zB + 2 * PW), x1 - x0 + 2 * PW, zF - zB + 2 * PW, xc, zc, G0 - 0.01);
    }
    const sx0 = x1 + PW,
      sz0 = zF + PW;
    const at = (id, fit, x, z, ry) => {
      const m = envModel(id, fit);
      if (!m) return false;
      m.position.set(x, G0 - 0.1, z);
      m.rotation.y = ry;
      out.add(m);
      return true;
    };
    // a tree: a trunk and a crown or two (Poly Haven's trees are too heavy); `k` its size
    const tree = (x, z, k) => {
      if (o.pines) {
        out.add(M(G.cyl, bark, [x, G0 + 0.6 * k, z], [0.18 * k, 1.2 * k, 0.18 * k]));
        for (let t = 0; t < 3; t++) out.add(M(G.cone, leaf[2], [x, G0 + (1.6 + t * 1.1) * k, z], [(1.5 - t * 0.4) * k, 1.6 * k, (1.5 - t * 0.4) * k]));
        out.add(M(G.cone, stdMat(0xf4f8fb, 0.9), [x, G0 + 4.1 * k, z], [0.45 * k, 0.5 * k, 0.45 * k]));
        return;
      }
      out.add(M(G.cyl, bark, [x, G0 + 1.2 * k, z], [0.2 * k, 2.4 * k, 0.2 * k]));
      out.add(M(G.sph, leaf[(r() * 3) | 0], [x, G0 + 3.1 * k, z], [1.6 * k, 1.4 * k, 1.6 * k]));
      if (r() < 0.6) out.add(M(G.sph, leaf[(r() * 3) | 0], [x + 0.6 * k, G0 + 3.8 * k, z - 0.4 * k], [1.0 * k, 0.9 * k, 1.0 * k]));
    };
    /** True where something drawn outside would hide the office from the overview (in front and on the right, near). */
    const hides = (x, z) => x > x1 - 2 && z > zB && x < x1 + 14 && z < zF + 14;
    if (RW) {
      flat(realMat("asphalt", far * 2, RW), far * 2, RW, xc, sz0 + RW / 2, G0 + 0.01); // the street in front
      flat(realMat("asphalt", RW, far * 2), RW, far * 2, sx0 + RW / 2, zc, G0 + 0.011); // and on the right
      const kerb = stdMat(0xc9c6bf, 0.9),
        paint = glow(0xf2f0e6);
      box(kerb, far * 2, 0.15, 0.25, xc, G0 - 0.1, sz0);
      box(kerb, 0.25, 0.15, far * 2, sx0, G0 - 0.1, zc);
      if (o.parking)
        // a car park in front: white bays across its whole width, no line down the middle
        for (let x = xc - far; x < xc + far; x += 2.6) box(paint, 0.18, 0.02, RW / 2 - 1, x, G0 + 0.012, sz0 + RW / 4);
      else {
        for (let x = xc - far; x < xc + far; x += 6) box(paint, 3, 0.02, 0.22, x, G0 + 0.012, sz0 + RW / 2);
        for (let z = zc - far; z < zc + far; z += 6) box(paint, 0.22, 0.02, 3, sx0 + RW / 2, G0 + 0.012, z);
      }
      const lampH = 5.5;
      for (let x = x0 + 4; x < x1; x += 12)
        if (!at(o.lamp, { h: lampH }, x, sz0 - 0.6, Math.PI)) box(stdMat(0x2b2e33, 0.5, 0.6), 0.12, lampH, 0.12, x, G0, sz0 - 0.6);
      for (let z = zB + 4; z < zF; z += 12) at(o.lamp, { h: lampH }, sx0 - 0.6, z, -Math.PI / 2);
      // what stands on the pavement, by turns, between the lamps
      o.props.forEach((id, k) => {
        for (let x = x0 + 8 + k * 3; x < x1 - 2; x += 12 + k * 4)
          at(id, id.includes("shrub") || id.includes("fern") ? { h: 1.2 } : { h: 0.9 }, x, zF + PW / 2, r() * 6);
      });
      if (o.streetTrees) for (let x = x0 + 10; x < x1 - 4; x += 12) tree(x, sz0 - 1.4, 0.8 + r() * 0.2); // trees along the kerb
    }
    // the land round the building, as the setting has it: woods, hills on the horizon, a lake, a fence
    if (o.hills)
      for (let k = 0; k < 9; k++) {
        const a = Math.PI * (0.55 + (k / 8) * 1.1),
          rad = far * (0.65 + r() * 0.25);
        out.add(
          M(
            G.sph,
            stdMat([0x5f8f52, 0x6a9a5a, 0x557e48][k % 3], 0.95),
            [xc + Math.cos(a) * rad, G0 - 6, zc + Math.sin(a) * rad],
            [26 + r() * 18, 14 + r() * 10, 22 + r() * 14],
          ),
        );
      }
    if (o.fields)
      // the neighbours' fields: a patchwork of crops round the farm, never in front of it
      for (let k = 0; k < 26; k++) {
        const a = r() * Math.PI * 2,
          rad = Math.max(x1 - x0, zF - zB) / 2 + 10 + r() * 45,
          x = xc + Math.cos(a) * rad,
          z = zc + Math.sin(a) * rad;
        if (!hides(x, z)) box(stdMat([0xd9b85a, 0x8fbf5a, 0x9a7048, 0xc9d46a, 0x6fa84f][k % 5], 0.95), 14 + r() * 12, 0.05, 10 + r() * 10, x, G0 - 0.05, z);
      }
    if (o.sea) {
      // the sea behind the coast: water to the horizon, a strip of beach
      flat(stdMat(0x3f7fb8, 0.25, 0.05), far * 2, far, xc, zB - 30 - far / 2, G0 + 0.02);
      flat(stdMat(0xe6d9b8, 0.95), far * 2, 8, xc, zB - 26, G0 + 0.015);
    }
    if (o.runway) {
      // the runway behind the apron: asphalt, its centre line, edge lights; grass on both sides
      const rz = zB - 26;
      flat(realMat("asphalt", far * 2, 22), far * 2, 22, xc, rz, G0 + 0.01);
      for (let x = xc - far; x < xc + far; x += 10) box(glow(0xf2f0e6), 5, 0.02, 0.4, x, G0 + 0.012, rz);
      for (let x = xc - far; x < xc + far; x += 5) for (const s of [-1, 1]) box(glow(s > 0 ? 0xffd86b : 0x7fd3ff), 0.25, 0.2, 0.25, x, G0, rz + s * 10.5);
      flat(grass, far * 2, 16, xc, rz + 19, G0 + 0.005);
    }
    if (o.lake) {
      const lx = x0 - 24,
        lz = zB - 16;
      out.add(M(G.cyl, stdMat(0xcfc6b4, 0.9), [lx, G0 - 0.06, lz], [22, 0.1, 13]), M(G.cyl, glow(0x67b8e0), [lx, G0 - 0.02, lz], [21, 0.06, 12]));
    }
    for (let k = 0; k < (o.trees ?? 0); k++) {
      const a = r() * Math.PI * 2,
        rad = Math.max(x1 - x0, zF - zB) / 2 + 4 + r() * 26,
        x = xc + Math.cos(a) * rad,
        z = zc + Math.sin(a) * rad;
      if (!hides(x, z) && !(RW && (Math.abs(z - (sz0 + RW / 2)) < RW / 2 + 1 || Math.abs(x - (sx0 + RW / 2)) < RW / 2 + 1))) tree(x, z, 0.8 + r() * 0.6);
    }
    if (o.fence) {
      // a security fence of wire mesh on posts, round the building on the pavement's edge
      const fm = stdMat(0x8d95a6, 0.5, 0.6),
        mesh = glow(0x9aa3ad, { transparent: true, opacity: 0.25, depthWrite: false, side: THREE.DoubleSide }),
        fx0 = x0 - PW + 0.4,
        fx1 = x1 + PW - 0.4,
        fz0 = zB - PW + 0.4,
        fz1 = zF + PW - 0.4;
      for (const [ax, az, bx2, bz2] of [
        [fx0, fz0, fx1, fz0],
        [fx0, fz0, fx0, fz1],
      ]) {
        const alongX = az === bz2,
          len = alongX ? bx2 - ax : bz2 - az;
        box(mesh, alongX ? len : 0.02, 2.2, alongX ? 0.02 : len, (ax + bx2) / 2, G0, (az + bz2) / 2);
        for (let t = 0; t <= len; t += 3) box(fm, 0.08, 2.3, 0.08, alongX ? ax + t : ax, G0, alongX ? az : az + t);
      }
    }
    if (!o.build) return;
    // the buildings behind and on the left, where the overview looks past them
    const glassBand = stdMat(0x4f6d8a, 0.15, 0.4),
      darkBand = stdMat(0x2c3138, 0.4),
      roofM = stdMat(0x4a3b36, 0.8),
      pastel = [0xe9dcc9, 0xd8e2e6, 0xe8d0c0, 0xdfe6d2, 0xf0e6c8];
    prism ??= keep("prism2", () => new THREE.CylinderGeometry(1, 1, 1, 3).rotateY(Math.PI / 2).rotateZ(Math.PI / 2));
    const building = (x, z, w, d, h) => {
      switch (o.build) {
        case "offices": // plaster with a glass band to every floor
          box(realMat("plaster", w, h), w, h, d, x, G0 - 0.1, z);
          for (let f = 1.1; f < h - 1; f += 3.4) box(glassBand, w + 0.05, 2.0, d + 0.05, x, G0 + f, z);
          break;
        case "warehouse": // brick sheds with a sawtooth roof and a chimney here and there
          box(realMat("brick", w, h), w, h, d, x, G0 - 0.1, z);
          // the sawtooth: each 3 m bay a roof sloping up to a glazed north light, standing on the shed's flat top
          for (let k = 0; k < Math.floor(w / 3); k++) {
            const bx = x - w / 2 + k * 3,
              top = G0 - 0.1 + h,
              t = M(G.box, roofM, [bx + 1.5, top + 0.6, z], [3.23, 0.12, d]);
            t.rotation.z = 0.38;
            out.add(t);
            box(glassBand, 0.06, 1.2, d - 0.2, bx + 3, top, z);
          }
          if (r() < 0.4) out.add(M(G.cyl, realMat("brick", 2, 8), [x + w / 3, G0 + h + 3, z], [0.5, 6, 0.5]));
          for (let k = 0; k < Math.floor(w / 4); k++) box(darkBand, 1.6, 2.2, d + 0.05, x - w / 2 + 2 + k * 4, G0 + h - 3.2, z);
          break;
        case "houses": // a pastel house with a pitched roof and two windows
          box(toon(pastel[(r() * pastel.length) | 0]), w, h, d, x, G0 - 0.1, z);
          roof(out, roofM, x, G0 - 0.1 + h, z, w + 0.5, d + 0.6, d * 0.45); // a gable, its ridge along the street
          for (const s of [-1, 1]) box(darkBand, 1.0, 1.2, d + 0.05, x + (s * w) / 4, G0 + h / 2, z);
          break;
        case "pavilions": // one or two floors of glass between white slabs
          for (let f = 0; f < h; f += 3.5) {
            box(stdMat(0xf2f2ef, 0.6), w, 0.35, d, x, G0 + f - 0.1, z);
            box(glassBand, w - 0.3, 3.1, d - 0.3, x, G0 + f + 0.25, z);
          }
          box(stdMat(0xf2f2ef, 0.6), w + 0.6, 0.4, d + 0.6, x, G0 + Math.ceil(h / 3.5) * 3.5 - 0.1, z);
          break;
        case "glass": // dark glass towers, a thin mullion band to every floor
          box(stdMat(0x1f2a3d, 0.15, 0.6), w, h, d, x, G0 - 0.1, z);
          for (let f = 3.4; f < h; f += 3.4) box(stdMat(0x5a6a80, 0.4, 0.5), w + 0.05, 0.12, d + 0.05, x, G0 + f, z);
          break;
        case "sheds": // corrugated metal sheds: ribs down the walls, a low pitched roof, a roller door
          box(stdMat(0xb9c0c8, 0.5, 0.5), w, h, d, x, G0 - 0.1, z);
          for (let k = 0; k < Math.floor(w / 0.8); k++) box(stdMat(0x9aa2ab, 0.5, 0.5), 0.08, h - 0.2, d + 0.06, x - w / 2 + 0.4 + k * 0.8, G0 - 0.1, z);
          roof(out, stdMat(0x8a939d, 0.6, 0.4), x, G0 - 0.1 + h, z, w + 0.3, d + 0.3, d * 0.16); // a low pitch
          box(stdMat(0x5a626b, 0.6, 0.4), Math.min(4, w / 2), 3.2, d + 0.08, x, G0 - 0.1, z);
          break;
        case "neon": // dark shopfronts with a glowing sign over the window
          box(stdMat(0x2a2633, 0.8), w, h, d, x, G0 - 0.1, z);
          box(darkBand, w - 1, 2.2, d + 0.05, x, G0 + 0.3, z);
          box(glow([0xff5ad1, 0x5ad1ff, 0xf2e24e, 0x9b7fe0][(r() * 4) | 0]), w * 0.6, 0.35, d + 0.1, x, G0 + 2.8, z);
          for (let f = 3.6; f < h - 1; f += 3) box(stdMat(0x4a4560, 0.3, 0.3), w - 1.2, 1.2, d + 0.05, x, G0 + f, z);
          break;
        case "stilts": // a wooden house on stilts over the water, a thatched roof
          for (const sx of [-1, 1])
            for (const sz of [-1, 1]) box(stdMat(0x5e4028, 0.9), 0.2, 1.6, 0.2, x + sx * (w / 2 - 0.3), G0 - 0.4, z + sz * (d / 2 - 0.3));
          box(stdMat(0x8a5a34, 0.85), w, h - 1.2, d, x, G0 + 1.2, z);
          box(darkBand, 1.2, 1.0, d + 0.05, x - w / 4, G0 + 2.0, z);
          roof(out, stdMat(0xc9a45c, 0.95), x, G0 + h, z, w + 0.8, d + 0.8, d * 0.45);
          break;
        case "lofts": // painted brick, a tall steel window to every bay of every floor
          box(realMat("brick", w, h), w, h, d, x, G0 - 0.1, z);
          box(toon([0xb5473a, 0x2f4a6b, 0x3a5a4a][(r() * 3) | 0]), w + 0.05, 0.5, d + 0.05, x, G0 + h - 0.6, z); // a painted cornice
          for (let f = 0.8; f < h - 1.6; f += 3.2)
            for (let k = 0; k < Math.floor(w / 2.4); k++) box(glassBand, 1.4, 2.0, d + 0.05, x - w / 2 + 1.2 + k * 2.4, G0 + f, z);
          break;
        case "concrete": // beige precast concrete with thin dark strip windows
          box(toon(0xcdbfa6), w, h, d, x, G0 - 0.1, z);
          for (let f = 1.4; f < h - 1; f += 3.0) box(darkBand, w + 0.05, 0.9, d + 0.05, x, G0 + f, z);
          break;
        default: // shops: a coloured front, a dark shop window, an awning
          box(toon(pastel[(r() * pastel.length) | 0]), w, h, d, x, G0 - 0.1, z);
          box(darkBand, w - 1, 2.2, d + 0.05, x, G0 + 0.3, z);
          box(toon([0xb5473a, 0x2f6f5a, 0x3a5a9a][(r() * 3) | 0]), w - 0.6, 0.15, 1.4, x, G0 + 2.7, z + d / 2 + 0.6);
      }
    };
    const W0 = o.build === "houses" ? [7, 9] : o.build === "warehouse" ? [16, 22] : o.build === "shops" ? [6, 9] : [10, 14];
    for (let x = x0 - 8; x < x1 + 24;) {
      const w = span(W0);
      building(x + w / 2, zB - 8 - r() * 3, w, o.build === "houses" ? 7 : 9, span(o.h));
      x += w + (o.build === "houses" ? 4 : o.build === "pavilions" ? 7 : 2);
    }
    for (let z = zc - 12; z < zF + 6;) {
      const w = span(W0);
      building(x0 - 9 - r() * 3, z + w / 2, 9, w, span(o.h));
      z += w + 3;
    }
    // nothing across the front street: the overview looks from there, and a row of buildings hid the office
  }
  function walkSolids() {
    WK.dirty = false;
    world.updateMatrixWorld(true);
    const skip = new Set();
    for (const it of [...agents3d, ...extras()]) skip.add(it.hud).add(it.ch?.g); // characters move: they are circles, read each frame
    const levels = walkLevels(),
      per = levels.map(() => []),
      b = new THREE.Box3();
    const backdrop = world.userData.backdrop; // scenery outside, beyond the walls: never walked, not part of the bounds
    (function walk(o) {
      if (skip.has(o) || !o.visible || o === backdrop) return;
      if (o.isMesh) {
        b.setFromObject(o);
        const h = b.max.y - b.min.y,
          w = b.max.x - b.min.x,
          d = b.max.z - b.min.z,
          m = o.material;
        const faint = m && m.transparent && m.opacity < 0.3 && h < 1.5; // light cones and glows; glass walls are high and stay solid
        const floor = w > 6 && d > 3 && h < 0.6;
        if (!o.userData.batch && !o.userData.walk && h >= 0.25 && !faint && !floor) {
          // the same test on every floor of a map with decks
          levels.forEach((y, i) => {
            if (b.min.y < y + 1.3 && b.max.y > y + 0.12) per[i].push({ x0: b.min.x, z0: b.min.z, x1: b.max.x, z1: b.max.z, tall: b.max.y > y + 2 });
          });
        }
      }
      for (const c of o.children) walk(c);
    })(world);
    // what a map marks as not walkable without drawing it: water between the boats of a floating market
    for (const r of WK.lay?.blocked?.() ?? []) per[0].push({ ...r, tall: false });
    WK.solidsAt = per;
    WK.solids = per[0];
    backdrop?.removeFromParent();
    b.setFromObject(world);
    if (backdrop) world.add(backdrop);
    WK.bounds = { x0: b.min.x + 0.5, z0: b.min.z + 0.5, x1: b.max.x - 0.5, z1: b.max.z - 0.5, y1: b.max.y };
    walkMapStatic();
  }
  /** The floors above the ground (a layout's `decks`, or its one `deck`) and the ramps between them. */
  const walkDecks = () => WK.lay?.decks ?? (WK.lay?.deck ? [WK.lay.deck] : []);
  const walkRamps = () => [].concat(WK.lay?.stairs ?? []);
  /** The heights one stands at: the ground, then every deck. */
  const walkLevels = () => [...new Set([0, ...walkDecks().map((d) => d.y)])].sort((a, b) => a - b);
  /** The level nearest to height y. */
  const walkLevel = (y) => walkLevels().reduce((a, b) => (Math.abs(b - y) < Math.abs(a - y) ? b : a), 0);
  /** The highest floor under (x, z) no higher than `top`: a deck, or the ground. */
  const walkLevelUnder = (x, z, top) => {
    // the ground counts only when it is not above `top`: a cave below it (a burrow) is reached down there
    const y = walkDecks().reduce(
      (a, d) => (d.y <= top + 0.1 && d.y > a && x >= d.x0 && x <= d.x1 && z >= d.z0 && z <= d.z1 ? d.y : a),
      top >= -0.1 ? 0 : -Infinity,
    );
    return y === -Infinity ? 0 : y;
  };
  /** The obstacles of the floor the player is on (or of the one nearest to height y). */
  const walkFloor = (y = WK.y) => WK.solidsAt?.[walkLevels().indexOf(walkLevel(y))] ?? WK.solids;
  /**
   * The height of the floor at (x, z) for someone now at height `cur`, or null where there is nothing to stand on within
   * a step up or down: the edge of a deck, the side of the stairs. Under the low end of the stairs there is no headroom.
   */
  function walkHeight(x, z, cur) {
    const inside = (r) => x >= r.x0 && x <= r.x1 && z >= r.z0 && z <= r.z1,
      // a ramp rises along x (y0 at x0, y1 at x1), or along z with `alongZ`
      ramps = walkRamps()
        .filter(inside)
        .map((s) => (s.alongZ ? s.y0 + ((s.y1 - s.y0) * (z - s.z0)) / (s.z1 - s.z0) : s.y0 + ((s.y1 - s.y0) * (x - s.x0)) / (s.x1 - s.x0)));
    let best = null;
    // the ground, except where a layout cuts a hole in it (a shaft going down from the surface)
    const ground = (WK.lay?.holes?.() ?? []).some(inside) ? [] : [0];
    for (const h of [
      ...ground,
      ...walkDecks()
        .filter(inside)
        .map((d) => d.y),
      ...ramps,
    ])
      if (Math.abs(h - cur) <= 0.5 && (best === null || h > best)) best = h;
    if (best !== null && ramps.some((r) => r - best > 0.5 && r - best < 2.0)) return null; // no headroom under the low end of a ramp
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
  function walkFree(x, z, y = 0) {
    const B = WK.bounds,
      p = { x, z, y },
      solids = walkFloor(y);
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
  const v3y = new THREE.Vector3(),
    INTRO_MS = 1500;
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
    WK.flyPos.y = Math.max(0.8, Math.min(Math.max(32, B.y1 + 4), WK.flyPos.y));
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
      const y = walkLevelUnder(WK.flyPos.x, WK.flyPos.z, WK.flyPos.y),
        to = walkFree(WK.flyPos.x, WK.flyPos.z, y);
      if (to) walkGo(to.x, to.z, null, y);
      else {
        const c = walkNearestCheckpoint(WK.flyPos.x, WK.flyPos.z);
        walkGo(c.x, c.z, null, c.y ?? 0);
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
  function stepWalk(dt) {
    if (WK.edge) {
      WK.camYaw -= WK.edge * dt * 1.6 * WK.sens; // the pointer rests at an edge of the scene: keep turning that way
      walkWake();
    }
    if (WK.lookX || WK.lookY) {
      // most of the gathered mouse move this frame, the rest over the next few: smooth, and still quick
      const k = 1 - Math.exp(-dt * 30),
        dx = WK.lookX * k,
        dy = WK.lookY * k;
      WK.lookX = Math.abs(WK.lookX - dx) < 0.05 ? 0 : WK.lookX - dx;
      WK.lookY = Math.abs(WK.lookY - dy) < 0.05 ? 0 : WK.lookY - dy;
      WK.camYaw -= dx * 0.0028 * WK.sens;
      WK.pitch = Math.max(WK.fly ? -1.2 : -0.35, Math.min(WK.fly ? 1.5 : 1.2, WK.pitch + dy * 0.0024 * WK.sens));
      walkWake();
    }
    const rebuilt = WK.dirty;
    if (rebuilt) walkSolids();
    walkReadPeople();
    if (rebuilt && (walkFloor().some((s) => walkHits(WK.pos, s, PR)) || walkHeight(WK.pos.x, WK.pos.z, WK.y) === null)) {
      // the world was rebuilt under the player (an agent came or went): step to the nearest free spot, on the ground
      const up = walkFree(WK.pos.x, WK.pos.z, walkLevel(WK.y)),
        to = up ?? walkFree(WK.pos.x, WK.pos.z) ?? walkNearestCheckpoint(WK.pos.x, WK.pos.z);
      WK.pos.set(to.x, 0, to.z);
      WK.y = up ? walkLevel(WK.y) : (to.y ?? 0);
    }
    if (WK.fly) return walkFlyStep(dt);
    // talking: the camera turns to face the agent whose card is open, then the player can look away again
    if (selected?.group && WK.lockOn !== selected) {
      selected.group.getWorldPosition(v3y);
      let d = Math.atan2(-(v3y.x - WK.pos.x), -(v3y.z - WK.pos.z)) - WK.camYaw;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      WK.camYaw += d * Math.min(1, dt * 6);
      if (Math.abs(d) < 0.02) WK.lockOn = selected;
      WK.until = Math.max(WK.until, performance.now() + 100);
    } else if (!selected) WK.lockOn = null;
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
        .multiplyScalar((WALK_V + (RUN_V - WALK_V) * WK.runK) * 0.58); // a person's stride
    // momentum (master plan B2): a run builds up over about a second, through a jog, and a runner slides to a stop
    // (by the clock, not the frame step, so a slow frame rate does not slow the build-up)
    const nowMs = performance.now(),
      step = Math.min(0.25, (nowMs - (WK.runAt ?? nowMs)) / 1000);
    WK.runAt = nowMs;
    WK.runK = run ? Math.min(1, (WK.runK ?? 0) + step) : Math.max(0, (WK.runK ?? 0) - step * 3);
    const fast = WK.vel.length() > WALK_V * 0.7;
    WK.vel.lerp(wWant, 1 - Math.exp(-dt * (moving ? (run ? 4 : 9) : fast ? 5 : 13)));
    // a jump: Space on the ground, a hop of about 40 cm; only the body and the camera rise, the floor rules stay
    if (WK.keys[" "] && !WK.hop && !WK.jumpV) WK.jumpV = 2.8;
    if (WK.jumpV || WK.hop) {
      WK.hop = Math.max(0, (WK.hop ?? 0) + WK.jumpV * dt);
      WK.jumpV -= 9.8 * dt;
      if (!WK.hop && WK.jumpV < 0) WK.jumpV = 0;
      WK.until = Math.max(WK.until, performance.now() + 100);
    }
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
    if (WK.speed > 0.05) WK.moved = true;
    else if (WK.moved) ((WK.moved = false), walkSave()); // came to rest: the next open starts here
    if (moving || WK.speed > 0.05) WK.until = Math.max(WK.until, performance.now() + 250); // coast to a stop, then rest
    walkHolder.position.set(WK.pos.x, WK.y + (WK.hop ?? 0), WK.pos.z);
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
    }
    // camera: over the right shoulder, pulled in by high solids
    // first person (V): the eye at the head, no shoulder offset, the body hidden (master plan B5)
    const sh = WK.fp ? 0 : 0.45,
      side = sh && sh * walkSight(WK.pos.x, WK.pos.z, WK.pos.x + wRight.x * sh, WK.pos.z + wRight.z * sh);
    wPivot.copy(WK.pos).addScaledVector(wRight, side);
    wPivot.y = WK.y + 1.55 + (WK.hop ?? 0) * 0.6;
    const cp = Math.cos(WK.pitch),
      sp = Math.sin(WK.pitch);
    const far = WK.fp ? 0.05 : WK.dist * 0.62; // a person is small on screen: the camera sits closer
    let allow = far * walkSight(wPivot.x, wPivot.z, wPivot.x - wFwd.x * cp * far, wPivot.z - wFwd.z * cp * far) - 0.05;
    if (sp < 0) allow = Math.min(allow, (wPivot.y - WK.y - 0.3) / -sp);
    else if (sp > 0 && WK.lay?.ceiling) allow = Math.min(allow, ((WK.lay.ceilingAt?.(WK.y) ?? WK.lay.ceiling) - 0.4 - wPivot.y) / sp);
    allow = Math.max(WK.fp ? 0.05 : 0.4, allow);
    WK.cur = WK.cur > allow ? allow : WK.cur + (allow - WK.cur) * (1 - Math.exp(-dt * 5));
    WK.cam.position.set(wPivot.x - wFwd.x * cp * WK.cur, wPivot.y + sp * WK.cur, wPivot.z - wFwd.z * cp * WK.cur);
    // a light bob while running (none with reduced motion)
    const runK = Math.min(1, Math.max(0, (WK.speed - 3.2) / 3));
    WK.bobT = (WK.bobT ?? 0) + dt * WK.speed * 1.9;
    if (!reduced) WK.cam.position.y += Math.sin(WK.bobT * 2) * 0.025 * runK;
    WK.cam.lookAt(wPivot.x + wFwd.x * 4, wPivot.y - sp * 4, wPivot.z + wFwd.z * 4);
    // the field of view opens a little at a run
    const fov = 52 + 7 * runK;
    if (Math.abs(WK.cam.fov - fov) > 0.05) ((WK.cam.fov += (fov - WK.cam.fov) * Math.min(1, dt * 4)), WK.cam.updateProjectionMatrix());
    // entering walk view: the camera flies down from where the overview camera was (cut with reduced motion)
    if (WK.intro) {
      const left = reduced ? 0 : Math.max(0, 1 - (performance.now() - WK.intro) / INTRO_MS),
        k = left * left * (3 - 2 * left);
      WK.cam.position.lerp(camera.position, k);
      WK.cam.lookAt(v3y.copy(wPivot).lerp(controls.target, k));
      if (!left) WK.intro = 0;
    }
    if (walkRig) walkRig.g.visible = WK.cur > 0.8;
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
      const d = o.userData.agent ?? o.userData.monitor ?? o.userData.free ?? o.userData.spot;
      if (!d || (o.userData.spot && !o.visible)) continue;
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
        f = hit.userData.free,
        sp = hit.userData.spot,
        name = sp ? sp.name : f ? f.data.free : a ? (a.data?.name ?? "") : (hit.userData.monitor.data?.name ?? hit.userData.monitor.name ?? "monitor");
      if (sp) {
        if (walkPrompt.dataset.for !== name) ((walkPrompt.dataset.for = name), (walkPrompt.innerHTML = `<kbd>E</kbd> ${esc(tr(name))}`));
      } else if (walkPrompt.dataset.for !== name) {
        walkPrompt.dataset.for = name;
        const wtName = f && projects.find((p) => p.name === name.split("|")[0])?.worktrees[+name.split("|")[1]]?.name;
        walkPrompt.innerHTML = `<kbd>E</kbd> ${tr(f ? "Giao việc ở" : a ? "Nói chuyện với" : "Xem")} <b>${esc(f ? (wtName ?? "") : name)}</b>`;
      }
    }
    if (selected?.ch?.g && !selected.inYard) {
      selected.ch.g.getWorldPosition(v3w);
      if (Math.hypot(v3w.x - me.x, v3w.z - me.z) > (WK.fly ? REACH * 2 : REACH) + 2.5) showCard(null); // walked away
    }
  }
  /** What a map's spot does (kit.spot): the CEO's computer opens the missions and the company level, the war room's
   * board and the clients' building the org chart (every department's state and its client), the meeting table starts a
   * meeting now, the furniture store the shop. */
  function spotAct(act) {
    if (act === "ceo") $("missions").click();
    else if (act === "war" || act === "client")
      $("org").click(); // the clients' building: each department's client and satisfaction
    else if (act === "shop") $("shop").click();
    else if (act === "meet") officeEvent("standup");
  }
  function walkTalk() {
    if (selected || monOpen) {
      showCard(null);
      showMon(null);
      return;
    }
    const o = WK.near;
    if (!o) return;
    lockPointer(false);
    if (o.userData.spot) spotAct(o.userData.spot.act);
    else if (o.userData.free) openAssign(null, "", o.userData.free.data.free);
    else if (o.userData.monitor) showMon(o.userData.monitor);
    else showCard(o.userData.agent);
  }

  /** The map's checkpoints: the PM room first, then every room the overview already lists. */
  function walkCheckpoints() {
    WK.pmRoom.updateMatrixWorld(true);
    const pm = WK.pmRoom.localToWorld((WK.pmSpawn ?? new THREE.Vector3(0.1, 0, 1.35)).clone());
    // each on the floor under its room's centre (a room on a deck is reached upstairs)
    return [
      { name: tr("Phòng CEO"), x: pm.x, z: pm.z, y: walkLevelUnder(pm.x, pm.z, pm.y) }, // the player's own room
      ...roomCenters
        .filter((r) => !r.lock || !mapNeed(r.lock)) // a room the company has not opened is no checkpoint
        .map((r) => ({ name: tr(r.name), x: r.pos.x, z: r.pos.z, y: walkLevelUnder(r.pos.x, r.pos.z, r.pos.y - 0.6) })),
    ];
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
    return walkFree(best.x, best.z, best.y) ?? best;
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
    // a checkpoint on a deck (the loft's Monitor mezzanine, a floor of a tower) is reached upstairs
    const to = walkFree(c.x, c.z, c.y) ?? (c.y ? null : c);
    if (to) walkGo(to.x, to.z, null, c.y);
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
      y = walkLevelUnder(a.x, a.z, v3w.y + 0.5),
      to = walkFree(a.x + 1.5, a.z + 0.4, y) ?? walkFree(a.x, a.z + 1.8, y) ?? walkFree(a.x, a.z) ?? { ...a, y: 0 };
    walkGo(to.x, to.z, a, to.y);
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
    lockPointer(false);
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
    .office-root .dd-menu.dd-fly { position: fixed; min-width: 220px; z-index: 30; }
    .office-root #of-mappv { position: fixed; z-index: 31; width: 240px; height: 150px; object-fit: cover; border-radius: 8px; border: 1px solid var(--line, #0003); box-shadow: 0 8px 24px #0005; background: #0002; pointer-events: none; }
    #of-walkui { position: absolute; inset: 0; pointer-events: none; display: none; font: 13px/1.4 system-ui, sans-serif; color: var(--text, #eee); z-index: 3; }
    #of-walkui .plate { position: absolute; background: color-mix(in srgb, var(--card, #16131c) 86%, transparent); border: 1px solid color-mix(in srgb, var(--text, #fff) 16%, transparent); border-radius: 10px; padding: 7px 12px; }
    #of-walkui kbd { display: inline-block; min-width: 16px; padding: 0 5px; margin: 0 1px; text-align: center; font: 600 11px/18px ui-monospace, Menlo, monospace; color: #1a1512; background: #e9dfd2; border-radius: 4px; }
    #of-walkprompt { left: 50%; bottom: 17%; transform: translateX(-50%); font-size: 14px; white-space: nowrap; display: none; }
    #of-walkmapbox { right: 12px; top: 12px; padding: 6px; pointer-events: auto; cursor: pointer; }
    #of-walksens { display: flex; align-items: center; gap: 8px; margin-top: 4px; font-size: 12px; cursor: default; }
    #of-walksens input { flex: 1; min-width: 0; accent-color: var(--acc, #88f); }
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
  <div class="plate" id="of-walkmapbox"><canvas id="of-walkmap" width="880" height="212"></canvas><div id="of-walkzone"></div>
    <label id="of-walksens">${tr("Độ nhạy chuột")} <input type="range" min="0.3" max="3" step="0.1" value="1" aria-label="${tr("Độ nhạy chuột")}"></label></div>
  <div id="of-walkfade"></div>
  <div class="plate" id="of-walkprompt"></div>
  <div class="plate" id="of-walktoast" role="status"></div>
  <div class="plate" id="of-walklist" style="display:none"></div>`;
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
    if (e.target.closest("#of-walksens")) return; // the sensitivity slider under the map is not a teleport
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
      if (me.x >= zn.x0 && me.x <= zn.x1 && me.z >= zn.z0 && me.z <= zn.z1 && (zn.y === undefined || Math.abs((WK.fly ? me.y : WK.y) - zn.y) < 2)) {
        zone = zn.name;
        break;
      }
    if (walkZone.textContent !== tr(zone)) walkZone.textContent = tr(zone);
  }

  /** Puts the player just inside the door of the map's PM room, facing out. */
  function walkPlace() {
    WK.pmRoom.updateMatrixWorld(true);
    WK.pos.copy(WK.pmRoom.localToWorld((WK.pmSpawn ?? new THREE.Vector3(0.1, 0, 1.35)).clone()));
    WK.y = walkLevelUnder(WK.pos.x, WK.pos.z, WK.pos.y); // a PM room upstairs starts upstairs
    WK.pos.y = 0;
    WK.vel.set(0, 0, 0);
    WK.yaw = WK.lay.pmFace ?? 0; // the way out of the PM room
    WK.camYaw = WK.yaw + Math.PI;
    WK.pitch = 0.3;
    // where the player stood last time on this map, when that spot is still free floor
    let s = null;
    try {
      s = JSON.parse(store(`office.pose.${WK.map}`) ?? "null");
    } catch {}
    if (WK.dirty) walkSolids();
    const f = s && walkFree(s.x, s.z, s.y ?? 0);
    if (f) {
      WK.pos.set(f.x, 0, f.z);
      WK.y = f.y;
      WK.yaw = s.yaw;
      WK.camYaw = s.camYaw;
      WK.pitch = s.pitch;
    }
    WK.cur = WK.dist;
    WK.placed = true;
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
    const need = !force && mapNeed(id);
    if (need) {
      // locked: the company has not grown enough yet; the menu goes back to the map on screen
      if (mapSel) mapSel.value = WK.map;
      return void showMissions(tr("{m} mở khoá khi doanh thu ảo đạt {v}.", { m: tr(MAPS[id].name), v: "$" + need.toLocaleString("en-US") }));
    }
    WK.map = id;
    WK.respawn = true;
    store("office.map", id);
    build(T_CUR);
  }
  /** Enters or leaves walk view. The world is not rebuilt: only the camera, the player and the controls change. */
  function setWalk(on) {
    if (on === WK.on || (on && !WK.pmRoom)) return;
    WK.on = on;
    for (const o of REAL.ceils ?? []) o.castShadow = on;
    giUpdate(); // the shaded floor changes the bounce light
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
      WK.intro = performance.now(); // the camera flies down from the overview (stepWalk) for INTRO_MS
      canvas.focus();
      // the pointer is taken at once: the mouse looks, no cursor shows, Esc gives it back
      WK.free = false;
      lockPointer(true);
    } else {
      walkSave();
      scene.remove(walkHolder);
      WK.fly = false;
      walkUi.dataset.fly = "";
      walkList(false);
      for (const k in WK.keys) WK.keys[k] = false;
      lockPointer(false);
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
    const r = root.getBoundingClientRect(),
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
  onWin("office-maps", () => T_CUR && build(T_CUR));
  walkMapChips = () => {
    const on = activeMaps(),
      key = on.join() + "|" + on.map(mapNeed).join(); // the locks are part of the menu
    if (!mapSel || mapKey !== key) {
      mapKey = key;
      $("mappv")?.remove();
      const el = document.createElement("div"),
        was = $("map"); // built again for other chosen maps: in the same place, above the PM menu
      el.className = "dd";
      if (was) was.replaceWith(el);
      else $("aSeason").before(el);
      el.id = "of-map";
      const sets = [...new Set(OFFICE_MAPS.filter((m) => on.includes(m[0])).map((m) => m[3]))];
      mapSel = dropdown(
        el,
        tr("Bản đồ"),
        sets.map((set) => ({
          label: tr(set),
          items: OFFICE_MAPS.filter((m) => m[3] === set && MAPS[m[0]] && on.includes(m[0])).map(([id, code]) => [
            id,
            (code ? code + " · " : "") + tr(MAPS[id].name) + (mapNeed(id) ? " · " + tr("khoá") : ""),
          ]),
        })),
      );
      mapSel.onchange = () => setMap(mapSel.value);
      // hovering an option shows that map's overview beside the menu (pictures from Settings → Asset Office → Bản đồ)
      const menu = $("map-menu"),
        pv = Object.assign(document.createElement("img"), { id: "of-mappv", alt: "", hidden: true });
      pv.onerror = () => (pv.hidden = true);
      root.append(pv);
      new MutationObserver(() => menu.hidden && (pv.hidden = true)).observe(menu, { attributes: true, attributeFilter: ["hidden"] });
      menu.addEventListener("pointerleave", () => (pv.hidden = true));
      for (const o of menu.querySelectorAll("[role=option]"))
        o.addEventListener("pointerenter", () => {
          pv.src = `${ASSETS}maps/${o.dataset.value}.webp`;
          pv.hidden = false;
          const m = menu.getBoundingClientRect(),
            r = o.getBoundingClientRect(),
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
      $("map").after(el2);
      pmSel = dropdown(el2, "PM", [{ items: Object.entries(PEOPLE).map(([id, [vi]]) => [id, tr(vi)]) }]);
      pmSel.onchange = () => setPm(pmSel.value);
    }
    WK.pm ??= PEOPLE[store("office.pm")] ? store("office.pm") : "Business_Male_07";
    pmSel.value = WK.pm;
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
    if (k === "escape") (walkList(false), root.classList.remove("photo"));
    // photo mode: every overlay hides, the scene alone stays
    if (k === "p" && !e.repeat) root.classList.toggle("photo");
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
    lockPointer(false); // another app is in front: it gets its cursor back
  };
  window.addEventListener("blur", walkBlur);
  window.addEventListener("focus", invalidate); // animation stops while the window is not focused: start it again
  cleanups.push(() => (window.removeEventListener("blur", walkBlur), window.removeEventListener("focus", invalidate)));
  let walkDrag = false;
  canvas.addEventListener("pointerdown", () => (walkDrag = true));
  onDoc("pointerup", () => (walkDrag = false));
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
    if (callbacks.pointer) return void callbacks.pointer(on).catch(() => on && refused());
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
    if (WK.on && over && !WK.locked && viewSize.width) {
      const f = (e.clientX - (viewSize.left ?? 0)) / viewSize.width;
      WK.edge = f < 0.05 ? -1 : f > 0.95 ? 1 : 0;
      if (WK.edge) walkWake();
    } else WK.edge = 0;
    if (!WK.on || !(WK.locked || walkDrag || over)) return;
    WK.lookX = (WK.lookX ?? 0) + e.movementX;
    WK.lookY = (WK.lookY ?? 0) + e.movementY;
    walkWake();
  });
  canvas.addEventListener("mouseleave", () => (WK.edge = 0));
  canvas.addEventListener("click", () => {
    // A click on a character opens its card (the handler below); a click on anything else captures the pointer.
    if (WK.on && !selected && !monOpen && !WK.locked) lockPointer(true);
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
    else if (store("office.view") === "walk") start(); // the view the Office was left in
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
        officeEvent,
        camera0: camera,
        setMap: (id) => setMap(id, true), // checks and map shots visit every map, locked or not
        REAL,
        scene,
        /** The post-processing passes, for the before/after previews of docs/office-graphics-plan.html (e2e/office-look.spec.ts). */
        post: {
          ao,
          ssr,
          parts: { dust, steam, PART },
          sound: SND,
          volume,
          lens,
          bloom,
          finish,
          draw,
          gi,
          lamp,
          /** The ceilings' shadow in walk view. */
          ceil: {
            set visible(v) {
              for (const o of REAL.ceils ?? []) o.castShadow = v && WK.on;
            },
          },
        },
        feed(d) {
          fed = d;
          update(d);
        },
        setPm,
        setWalk,
        /** The rooms and furniture alone: every person and their tags hidden (the map pictures in Settings). */
        noPeople() {
          for (const it of PPL.list) {
            if (it.person) it.person.root.visible = false;
            if (it.hud) it.hud.visible = false;
          }
          invalidate();
        },
        /** The overview of this map without people, 1600 px wide (Settings, the map menu, docs/office-maps.html), as a WebP data URL (e2e MAP_SHOTS). */
        shot() {
          this.noPeople();
          fit();
          while (fly) stepFly(1);
          draw(camera);
          const c = Object.assign(document.createElement("canvas"), { width: 1600, height: Math.round((1600 * canvas.height) / canvas.width) });
          c.getContext("2d").drawImage(canvas, 0, 0, c.width, c.height);
          return c.toDataURL("image/webp", 0.85);
        },
        get rig() {
          return walkRig;
        },
        walkCollide,
        walkSolids,
        walkFree,
        walkFloor,
        walkHeight,
        walkLevels,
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
    const hit = ray.intersectObjects(pickable, false).find((h) => h.object.userData.agent || h.object.userData.monitor || h.object.userData.free);
    if (hit?.object.userData.free) return openAssign(null, "", hit.object.userData.free.data.free);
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
        </dl>${planHtml(a)}${deliverHtml(a)}${runsHtml(a)}`;
  }
  /**
   * The executions of the agent (master plan C0, GDD v0.3 §5.1, §8.4): one per prompt, read from the transcript, the
   * newest first. The newest is "running" while the agent works; "Run again" sends its prompt as a new run (a new
   * attempt, the old one stays in the history).
   */
  /** The first line of a prompt that asks for a plan first; the card knows a plan waits for approval by it. */
  const PLAN_ASK = "Lập kế hoạch trước: phân tích yêu cầu, chia việc, nêu rủi ro, rồi dừng lại chờ tôi duyệt. Chưa sửa file nào.";
  /** Approve / Reject under a plan that waits: the newest run asked for a plan and the agent has stopped. */
  function planHtml(a) {
    const last = a.sess?.runs?.at(-1);
    if (![PLAN_ASK, EN[PLAN_ASK]].some((p) => last?.prompt.startsWith(p.slice(0, 40))) || a.status !== "idle" || !callbacks.send) return "";
    return `<div class="plan" role="group" aria-label="${tr("Kế hoạch chờ duyệt")}"><b>${tr("Kế hoạch chờ duyệt")}</b>
      <button type="button" class="chip" data-plan="ok">${tr("Duyệt kế hoạch")}</button>
      <button type="button" class="chip" data-plan="no">${tr("Lập lại")}</button></div>`;
  }
  onDoc("click", (e) => {
    const b = e.target.closest?.("[data-plan]");
    if (!b || !root.contains(b) || !selected) return;
    callbacks.send?.(
      selected.data.id,
      b.dataset.plan === "ok" ? tr("Duyệt kế hoạch. Bắt đầu làm theo kế hoạch.") : tr("Chưa duyệt kế hoạch. Lập lại: gọn hơn, nêu rõ rủi ro và cách kiểm tra."),
    );
    b.parentElement.remove();
  });
  // ---------- deliveries (master plan C5, GDD v0.3 §7.6) ----------
  // An agent that has worked and stopped can be reviewed (its worktree's Changes panel) and its work approved as a
  // delivery: the branch and commit, the reviewer (you), when, a note. Kept in localStorage (the last 100); missions
  // and progression count them.
  let DELIV = [];
  try {
    DELIV = JSON.parse(localStorage.getItem("office.deliveries") ?? "[]");
  } catch {}
  function deliverHtml(a) {
    if (isBg(a) || !a.sess?.runs?.length || a.status === "busy" || a.status === "waiting" || !callbacks.head) return "";
    const done = DELIV.find((d) => d.agent === a.id && d.run === a.sess.runs.at(-1).id);
    return `<div class="deliver" role="group" aria-label="${tr("Bàn giao")}">${
      done
        ? `<span>${tr("Đã duyệt bàn giao {c}", { c: esc(done.commit) })}</span>`
        : `<button type="button" class="chip" data-deliver="ok">${tr("Duyệt bàn giao")}</button>`
    }<button type="button" class="chip" data-deliver="changes">${tr("Xem thay đổi")}</button></div>`;
  }
  onDoc("click", async (e) => {
    const b = e.target.closest?.("[data-deliver]");
    if (!b || !root.contains(b) || !selected) return;
    const a = selected.data;
    if (b.dataset.deliver === "changes") return void callbacks.act(a.id, "changes");
    b.disabled = true;
    const head = await callbacks.head(a.id).catch(() => null);
    if (!head) return void (b.textContent = tr("Không đọc được commit"));
    DELIV.push({
      agent: a.id,
      room: a.room,
      name: a.name,
      run: a.sess.runs.at(-1).id,
      prompt: a.sess.runs.at(-1).prompt,
      ...head,
      at: Date.now(),
      reviewer: "PM",
    });
    try {
      localStorage.setItem("office.deliveries", JSON.stringify(DELIV.slice(-100)));
    } catch {}
    b.textContent = tr("Đã duyệt bàn giao {c}", { c: head.commit });
    dispatchEvent(new Event("office-delivery")); // missions and progression read again
    if (T_CUR) build(T_CUR); // the agent's desk gets its cup
  });
  // ---------- organisation (master plan C6, GDD v0.3 §3): departments are the projects, teams their worktrees, ----------
  // employees the agents; each employee's helpers are its subagents and background tasks. A view of what is live.
  var ORG = { data: null };
  const ST_WORD = { busy: "đang làm", idle: "rảnh", waiting: "chờ bạn", stuck: "kẹt", shell: "chạy lệnh nền" };
  /**
   * Each project's client (master plan C11, GDD v0.3 §10): the repo itself. Satisfaction starts at 70%, gains 5 for
   * each approved delivery and loses 10 for each incident (15 when critical) of the last 30 days, between 0 and 100%.
   */
  function satisfaction(room) {
    const since = Date.now() - 30 * 864e5,
      del = DELIV.filter((d) => d.room === room && d.at > since).length,
      inc = (INC ?? []).filter((x) => x.room === room && x.opened > since);
    return Math.max(0, Math.min(100, 70 + del * 5 - inc.reduce((k, x) => k + (x.severity === "critical" ? 15 : 10), 0)));
  }
  function orgShow() {
    const d = ORG.data,
      box = $("orgBox");
    if (!d) return void (box.innerHTML = `<p>${tr("Đang tải…")}</p>`);
    const n = d.projects.reduce((k, p) => k + p.worktrees.reduce((j, w) => j + w.agents.length, 0), 0);
    box.innerHTML =
      `<h4>${tr("Sơ đồ tổ chức")} · ${tr("{n} nhân viên", { n })}</h4><ol class="org">` +
      d.projects
        .map(
          (p) =>
            `<li><b>${esc(p.name)}</b> <span class="sub">${tr("phòng ban")} · ${tr("khách hàng hài lòng {n}%", { n: satisfaction(p.name) })}</span><ol>${p.worktrees
              .map(
                (w) =>
                  `<li>${esc(w.branch || w.name)} <span class="sub">${tr("nhóm")}</span><ol>${
                    w.agents
                      .map(
                        (a, i) =>
                          `<li>${esc(a.name)}${i === 0 ? ` <span class="sub">${tr("trưởng nhóm")}</span>` : ""} · ${tr(ST_WORD[a.status] ?? a.status)}${
                            a.subs?.length || a.tasks?.length ? ` · ${tr("{s} trợ lý", { s: (a.subs?.length ?? 0) + (a.tasks?.length ?? 0) })}` : ""
                          }</li>`,
                      )
                      .join("") || `<li class="sub">${tr("chưa có ai")}</li>`
                  }</ol></li>`,
              )
              .join("")}</ol></li>`,
        )
        .join("") +
      "</ol>";
  }
  $("org").onclick = () => {
    const box = $("orgBox");
    box.hidden = !box.hidden;
    $("org").setAttribute("aria-expanded", String(!box.hidden));
    if (!box.hidden) orgShow();
  };
  function runsHtml(a) {
    const runs = (a.sess?.runs ?? []).slice().reverse().slice(0, 6);
    if (!runs.length || isBg(a)) return "";
    const now = Date.now(),
      working = a.status === "busy" || a.status === "waiting";
    const row = (r, i) => {
      const st = i === 0 && working ? tr("đang chạy") : i === 0 && a.status === "stuck" ? tr("kẹt") : tr("xong");
      return `<li><span class="rp" title="${esc(r.prompt)}">${esc(r.prompt)}</span>
        <span class="rm">${st} · ${ago(now - Date.parse(r.started))} · ${fmtK(r.outputTokens)} ${tr("token ra")} · ${r.tools} ${tr("lệnh")}</span>${
          i === 0 && !working && callbacks.send ? ` <button type="button" class="chip" data-rerun="${esc(r.id)}">${tr("Chạy lại")}</button>` : ""
        }</li>`;
    };
    return `<details class="runs" open><summary>${tr("Lượt chạy")} · ${(a.sess?.runs ?? []).length}</summary><ol>${runs.map(row).join("")}</ol></details>`;
  }
  // "Run again" on the newest run: its prompt goes to the agent's tab as a new run
  onDoc("click", (e) => {
    const b = e.target.closest?.("[data-rerun]");
    if (!b || !root.contains(b) || !selected) return;
    const run = selected.data.sess?.runs?.find((r) => r.id === b.dataset.rerun);
    if (run) {
      callbacks.send?.(selected.data.id, run.prompt);
      b.disabled = true;
      b.textContent = tr("Đã gửi");
    }
  });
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
    el.querySelector(".runs")?.remove(); // infoHtml draws the plan and the runs again after the facts
    el.querySelector(".plan")?.remove();
    el.querySelector(".deliver")?.remove();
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
    selected = it;
    el.classList.remove("chat");
    if (!it) {
      el.style.display = "none";
      invalidate();
      return;
    }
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
    if (e.key === "Escape" && WK.locked) return void lockPointer(false); // first Esc: the cursor back
    if (e.key === "Escape" && !(e.target instanceof HTMLTextAreaElement)) {
      showCard(null);
      showMon(null);
    }
  });

  // ---------- controls: theme, option, timeline ----------
  const slider = $("t");
  const tLabel = () => {
    $("tLabel").textContent = t >= 0 ? tr("bây giờ") : tr("{n} phút trước", { n: Math.round(-t / 60) });
    $("timeline").toggleAttribute("data-live", t < 0 || playing); // folded to its play button while it shows now
  };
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
  function store(k, v) {
    try {
      if (v === undefined) return localStorage.getItem(k);
      localStorage.setItem(k, v);
    } catch {}
  }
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
    legend = $("legend");
  const showLegend = (on) => {
    legend.hidden = !on;
    help.setAttribute("aria-expanded", on);
  };
  help.onclick = () => showLegend(legend.hidden);
  const rail = $("hud");
  // ⌘K (Ctrl+K) shows the keys and the legend on the right; ⌘B (Ctrl+B) hides the menu on the left. The app leaves ⌘B
  // to the Office while it is open.
  onDoc("keydown", (e) => {
    if (!active || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k !== "k" && k !== "b") return;
    e.preventDefault();
    if (k === "k") showLegend(legend.hidden);
    else rail.hidden = !rail.hidden;
  });
  // Theme ids: "app:<ikeTerm theme id>" or a themed set. In the app, "app" follows the current ikeTerm theme;
  // here a sub-list stands in for that setting.
  let appThemeId = options.appTheme;
  const curTheme = () => appTheme(APP[appThemeId] ? appThemeId : "midnight");
  // Listbox dropdown in the app's design system (stands in for DropdownMenu + RadioGroup in the React build).
  const CHECK =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>';
  const CHEVRON =
    '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
  function dropdown(el, name, groups) {
    root.querySelector(`#${el.id}-menu.dd-fly`)?.remove(); // built again while its menu was open outside it
    el.innerHTML = `<button type="button" class="dd-btn" aria-haspopup="listbox" aria-expanded="false"><span class="k">${esc(name)}</span><span class="v"></span>${CHEVRON}</button><div class="dd-menu" role="listbox" tabindex="-1" aria-label="${esc(name)}" hidden></div>`;
    const btn = el.firstChild,
      menu = el.lastChild,
      opts = [];
    menu.id = el.id + "-menu";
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
      // A menu of the rail leaves the rail while it is open: WebKit clips a fixed child to the rail's scroll box once
      // the rail scrolls (a low window), so the menu opened and nobody saw it.
      if ($("hud").contains(el)) {
        menu.classList.add("dd-fly");
        root.querySelector("main").append(menu);
      }
      menu.hidden = false;
      dropFly(el, menu);
      btn.setAttribute("aria-expanded", "true");
      activate(opts.find((o) => o.dataset.value === value));
      menu.focus();
    };
    function close(focus) {
      menu.hidden = true;
      // back into its dropdown; a dropdown built again meanwhile (the ambience menus) has a new menu, so this one goes
      if (menu.parentNode !== el) {
        if (el.querySelector(".dd-menu")) menu.remove();
        else el.append(menu);
      }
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
      if (!el.contains(e.target) && !menu.contains(e.target)) close(false);
    };
    document.addEventListener("pointerdown", el._outside);
    return api;
  }
  // Ambience replaced the theme menu (spec section 8): the world follows ikeTerm's theme, the mood is the four menus below.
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

  build(curTheme());

  const dlg = $("assignDlg");
  let aWt = null;
  // ikeTerm supports Claude Code only. Codex and Gemini stay off until the owner asks for them.
  const aAgent = dropdown($("aAgent"), "Agent", [{ items: [["claude", "Claude Code"]] }]);
  aAgent.value = "claude";
  $("assign").onclick = () => openAssign();
  /** `at`: the worktree ("<project>|<index>") to pick, as a free desk passes it. */
  function openAssign(from = null, prompt = "", at = null) {
    if (!projects.length) return;
    // Worktrees grouped by project; rebuilt on each open since the list changes.
    aWt = dropdown(
      $("aWt"),
      "Worktree",
      // from a free desk: only the worktrees of the room it stands in
      projects
        .filter((p) => !at || at.startsWith(p.name + "|"))
        .map((p) => ({ label: p.name, items: p.worktrees.map((w, i) => [`${p.name}|${i}`, w.name, w.branch]) })),
    );
    aWt.value = at ?? `${projects[0].name}|0`;
    if (from) {
      const pj = projects.find((p) => p.worktrees.some((w) => w.agents.includes(from)));
      if (pj) aWt.value = `${pj.name}|${pj.worktrees.findIndex((w) => w.agents.includes(from))}`;
    }
    $("aPrompt").value = prompt;
    dlg.showModal();
  }
  dlg.addEventListener("close", () => {
    if (dlg.returnValue !== "ok") return;
    let prompt = $("aPrompt").value.trim();
    // the GDD's delegated planning (v0.2 §5.1): the agent plans first and waits; the card then offers Approve / Reject
    if (prompt && $("aPlan").checked) prompt = `${tr(PLAN_ASK)}\n\n${prompt}`;
    if (aWt?.value) callbacks.assign(aWt.value, aAgent.value, prompt); // empty: only opens the agent there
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
          // helpers come and go without a rebuild (syncHelpers): no map sizes anything by them
          w.agents.map((a) => [a.id, a.name]),
        ]),
      ]),
      d.yard.map((a) => a.id),
      (d.monitors ?? []).map((m) => [m.id, m.name, m.tool, m.project, m.targetName]),
    ]);
  // While the view is hidden only the newest data is kept; it is applied when the view shows again. A rebuild behind
  // the terminal cost the terminal view its frames, and nobody sees the scene then.
  let hiddenData = null;
  // checks only (options.debug): a team fed by hand stands in for the app's data, which polls would replace
  let fed = null;
  function update(data) {
    if (fed && data !== fed) return;
    ORG.data = data;
    if (!$("orgBox").hidden) orgShow();
    if (!active) {
      hiddenData = data;
      return;
    }
    const ids = new Set();
    projects = data.projects.map((p) => ({
      name: p.name,
      worktrees: p.worktrees.map((w, wi) => ({
        name: w.name,
        branch: w.branch,
        ports: w.ports.map((x) => [x.port, x.command]),
        // a worktree nobody works in yet gets one free desk, seated by the map like an agent; walk up to it (or click
        // it) to assign a task there
        agents: w.agents.length
          ? w.agents.map((a) => (ids.add(a.id), toInternal(a, p.name)))
          : [{ id: `free:${p.name}|${wi}`, free: `${p.name}|${wi}`, name: tr("Bàn trống"), status: "idle", room: p.name, subs: [], tasks: [] }],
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
      build(curTheme(), false);
      if (keep) {
        const it = agents3d.find((x) => x.data.id === keep);
        showCard(it ?? null);
      }
      if (monOpen) showMon(watchers.find((w) => w.data.mon.id === monOpen.data.mon.id) ?? null);
      if (!flewFirst && projects.length && sized) {
        flewFirst = true;
        fit();
      }
    } else {
      syncHelpers();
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
      build(curTheme(), false);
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
    for (const el of [$("map"), $("pm"), $("aWt"), $("aAgent"), $("aSeason"), $("aWeather"), $("aTime"), $("aFest")])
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
    for (const pass of post.passes) pass.dispose();
    post.dispose();
    for (const h of Object.values(REAL.hdri ?? {})) h?.tex.dispose();
    clearTimeout(giTimer);
    giRT.dispose();
    renderer.dispose();
    renderer.forceContextLoss(); // dispose() alone keeps the WebGL context; browsers cap live contexts
    AC?.close();
    root.innerHTML = "";
    root.classList.remove("office-root");
  }
  // ---------- missions, company level, clock (master plan C7–C9, GDD v0.1 §23, v0.2 §9, v0.3 §14, §16) ----------
  // Missions complete on real actions only. The company's level follows the virtual revenue; each level opens more of
  // the company's building (master plan D2: rooms, not other maps). Without revenue data nothing is locked.
  // `var` and a function declaration: the map menu and the build ask mapNeed before these lines run
  var EARN = null;
  var LEVELS = [
    ["company", 0, "Công ty"],
    ["war", 50_000, "War Room"],
    ["floor2", 200_000, "Tầng 2"],
    ["roof", 1_000_000, "Sân thượng"],
  ];
  /** Shows the closed doors of the rooms the company has not opened yet (a map marks them with userData.lock). */
  function applyLocks() {
    let n = 0;
    world?.traverse((o) => {
      if (o.userData.lock === undefined) return;
      const shut = !!mapNeed(o.userData.lock);
      if (o.visible !== shut) ((o.visible = shut), n++);
      o.traverse((c) => c.isCSS2DObject && (c.visible = shut)); // the label renderer does not look at the parents
    });
    if (n) ((WK.dirty = true), invalidate()); // the doors are solid
  }
  /** Revenue a map or a room (`id` in LEVELS) still needs, or 0 when open. */
  function mapNeed(id) {
    const lv = LEVELS?.find(([m]) => m === id);
    return EARN && lv && EARN.total < lv[1] ? lv[1] : 0;
  }
  const MISSIONS = [
    ["Khởi đầu", "Mở agent đầu tiên", () => agents3d.some((i) => !i.data.helper)],
    ["Bàn giao đầu tiên", "Duyệt một bàn giao từ thẻ agent", () => DELIV.length > 0],
    ["Merge đầu tiên", "Một PR/MR của agent được merge", () => (EARN?.merged ?? 0) > 0],
  ];
  function showMissions(note) {
    const box = $("missionBox"),
      done = MISSIONS.filter((m) => m[2]()).length,
      cheer = (showMissions.done ?? done) < done;
    showMissions.done = done;
    if (cheer) officeEvent("cheer"); // a mission completed: the rooms celebrate
    const level = EARN ? LEVELS.filter(([, v]) => EARN.total >= v).length : 1,
      next = EARN && LEVELS.find(([, v]) => EARN.total < v);
    $("missions").textContent = tr("Nhiệm vụ {d}/{n} · Cấp {l}", { d: done, n: MISSIONS.length, l: level });
    if (note) box.hidden = false;
    if (box.hidden) return;
    box.innerHTML =
      `<h4>${tr("Nhiệm vụ")}</h4>${note ? `<p class="hint">${esc(note)}</p>` : ""}<ol>` +
      MISSIONS.map(([n, g, ok]) => `<li>${ok() ? "✓" : "○"} <b>${tr(n)}</b> · ${tr(g)}</li>`).join("") +
      `</ol><h4>${tr("Công ty cấp {l}", { l: level })}</h4><p>${
        next ? tr("Cấp sau mở {m} khi doanh thu ảo đạt {v}.", { m: tr(next[2]), v: "$" + next[1].toLocaleString("en-US") }) : tr("Đã mở mọi phòng.")
      }</p>`;
  }
  // ---------- the shop (master plan D4): decorations bought with the game's virtual money ----------
  // The wallet is the virtual profit (revenue − AI cost, C1–C2) less what the shop has taken. Each item has fixed spots
  // in the map (its layout's `decor`), appears there once bought, and is kept in localStorage "office.shop".
  // ponytail: no selling back; add it if a player asks to rearrange.
  var SHOP = [
    ["plants", "Cây lớn hai bên cửa", 2_000, ["plantDoorL", "plantDoorR"]],
    ["rug", "Thảm sảnh", 3_000, ["lobbyRug"]],
    ["deskPlants", "Cây cuối lối đi", 4_000, ["plantDepL", "plantDepR"]],
    ["art", "Tranh tường", 5_000, ["art"]],
    ["neon", "Biển neon", 6_000, ["neon"]],
    ["shelf", "Kệ sách phòng CEO", 7_000, ["shelf"]],
    ["coffee", "Máy pha cà phê xịn", 8_000, ["coffee"]],
    ["globe", "Quả địa cầu cổ", 10_000, ["globe"]],
    ["arcade", "Máy arcade", 12_000, ["arcade"]],
    ["aquarium", "Bể cá", 15_000, ["aquarium"]],
  ];
  // function declarations and `var`: the first build runs before these lines (decorPlace waits for SHOP)
  function shopOwned() {
    try {
      return JSON.parse(store("office.shop") ?? "[]");
    } catch {
      return [];
    }
  }
  /** The wallet: virtual profit less what was spent; null without revenue data. */
  function wallet() {
    return EARN ? EARN.profit - SHOP.filter(([id]) => shopOwned().includes(id)).reduce((a, it) => a + it[2], 0) : null;
  }
  function usd(n) {
    return (n < 0 ? "−" : "") + "$" + Math.abs(n).toLocaleString("en-US");
  }
  /** One decoration, built in code; stands on the floor at the origin facing +z. */
  function decorMake(id) {
    const g = new THREE.Group(),
      add = (...o) => g.add(...o);
    if (id === "plants" || id === "deskPlants") {
      const p = realPlant();
      p.scale.setScalar(1.9);
      add(p);
    } else if (id === "rug") {
      const m = toon(0xffffff, {
        map: tex(256, 160, (c, w, h) => {
          c.fillStyle = "#7a2f3a";
          c.fillRect(0, 0, w, h);
          c.strokeStyle = "#e3c58a";
          c.lineWidth = 6;
          c.strokeRect(12, 12, w - 24, h - 24);
          c.fillStyle = "#2f4a6a";
          c.fillRect(40, 40, w - 80, h - 80);
          c.strokeRect(56, 56, w - 112, h - 112);
        }),
      });
      add(M(G.plane, m, [0, 0.014, 0], [4.2, 2.6, 1], [-Math.PI / 2, 0, 0]));
    } else if (id === "art") {
      const m = new THREE.MeshBasicMaterial({
        map: tex(240, 160, (c, w, h) => {
          const gr = c.createLinearGradient(0, 0, w, h);
          gr.addColorStop(0, "#f2b880");
          gr.addColorStop(1, "#5a7db8");
          c.fillStyle = gr;
          c.fillRect(0, 0, w, h);
          for (const [x, y, r, col] of [
            [70, 70, 40, "#e5669a"],
            [150, 95, 55, "#2bb7a3"],
            [190, 40, 22, "#f5d76e"],
          ]) {
            c.fillStyle = col;
            c.beginPath();
            c.arc(x, y, r, 0, 7);
            c.fill();
          }
        }),
      });
      add(M(G.box, toon(0x2b2018), [0, 1.8, 0.03], [2.4, 1.65, 0.06]), M(G.plane, m, [0, 1.8, 0.07], [2.2, 1.45, 1]));
    } else if (id === "neon") {
      const m = new THREE.MeshBasicMaterial({
        transparent: true,
        map: tex(256, 96, (c, w, h) => {
          c.font = `800 64px "${FONT}", sans-serif`;
          c.textAlign = "center";
          c.shadowColor = "#ff4fd8";
          c.shadowBlur = 16;
          c.fillStyle = "#ffd6f6";
          c.fillText("ship it", w / 2, h / 2 + 22);
        }),
      });
      add(M(G.plane, m, [0, 2.3, 0.05], [2.6, 0.98, 1]));
    } else if (id === "shelf") add(realShelf());
    else if (id === "coffee")
      add(
        M(G.box, toon(0x2b2b33), [0, 0.45, 0], [0.9, 0.9, 0.6], [0, 0, 0], 0.03),
        M(G.box, toon(0xb9bcc4), [0, 1.2, 0], [0.7, 0.6, 0.5], [0, 0, 0], 0.03),
        M(G.box, glow(0xff8a3a), [0.15, 1.35, 0.26], [0.12, 0.06, 0.01]),
        M(G.cyl, toon(0xf4f1ea), [-0.15, 0.98, 0.12], [0.06, 0.12, 0.06]),
      );
    else if (id === "globe")
      add(
        M(G.cyl, toon(0x6b4a33), [0, 0.45, 0], [0.08, 0.9, 0.08]),
        M(G.cyl, toon(0x6b4a33), [0, 0.03, 0], [0.35, 0.06, 0.35]),
        M(
          G.sph,
          toon(0xffffff, {
            map: tex(
              128,
              64,
              (c) => (
                (c.fillStyle = "#2f6fa8"),
                c.fillRect(0, 0, 128, 64),
                (c.fillStyle = "#c9b27a"),
                [
                  [20, 18, 22, 14],
                  [60, 22, 30, 18],
                  [92, 34, 18, 12],
                  [40, 40, 14, 10],
                ].forEach(([x, y, w, h]) => c.fillRect(x, y, w, h))
              ),
            ),
          }),
          [0, 1.15, 0],
          [0.32, 0.32, 0.32],
        ),
      );
    else if (id === "arcade")
      add(
        M(G.box, toon(0x1d1a3a), [0, 0.9, 0], [0.8, 1.8, 0.75], [0, 0, 0], 0.03),
        M(G.box, glow(0x5ad1ff), [0, 1.25, 0.38], [0.6, 0.45, 0.01]),
        M(G.box, glow(0xff4fd8), [0, 1.72, 0.38], [0.7, 0.14, 0.01]),
        M(G.box, toon(0x2b2b33), [0, 0.9, 0.42], [0.7, 0.08, 0.2]),
      );
    else if (id === "aquarium") {
      add(M(G.box, toon(0x2b2018), [0, 0.4, 0], [1.8, 0.8, 0.6], [0, 0, 0], 0.03));
      add(M(G.box, glow(0x4fb3d9, { transparent: true, opacity: 0.45, depthWrite: false }), [0, 1.2, 0], [1.7, 0.8, 0.5]));
      [0xf5a524, 0xe5669a, 0xf5d76e].forEach((c, k) => add(M(G.sph, glow(c), [-0.5 + k * 0.5, 1.1 + (k % 2) * 0.2, 0], [0.09, 0.05, 0.04])));
    }
    g.userData.decor = id;
    return g;
  }
  /** Puts every owned decoration at its spots on the map being shown. */
  function decorPlace() {
    const spotsAt = WK.lay?.decor;
    if (!world || !spotsAt || !SHOP) return;
    world.children.filter((o) => o.userData.decor).forEach((o) => world.remove(o));
    for (const [id, , , at] of SHOP)
      if (shopOwned().includes(id))
        for (const k of at) {
          const p = spotsAt[k];
          if (!p) continue;
          const o = decorMake(id);
          o.position.set(p[0], 0, p[1]);
          o.rotation.y = p[2];
          world.add(o);
        }
    WK.dirty = true; // what was bought is solid
    invalidate();
  }
  function showShop() {
    const box = $("shopBox"),
      w = wallet(),
      own = shopOwned();
    if (box.hidden) return;
    box.innerHTML =
      `<h4>${tr("Shop nội thất")}</h4><p class="hint">${
        w === null
          ? tr("Chưa có dữ liệu doanh thu: ví mở khi doanh thu ảo đọc xong.")
          : tr("Ví {w}: lãi ảo trừ những gì đã mua. Không phải tiền thật.", { w: usd(w) })
      }</p><ol>` +
      SHOP.map(([id, name, price]) => {
        const has = own.includes(id),
          can = w !== null && w >= price;
        return `<li><b>${esc(tr(name))}</b> · ${usd(price)} <button class="chip" data-buy="${id}" ${has || !can ? "disabled" : ""}>${tr(has ? "Đã có" : "Mua")}</button></li>`;
      }).join("") +
      "</ol>";
    for (const b of box.querySelectorAll("[data-buy]"))
      b.onclick = () => {
        const it = SHOP.find(([id]) => id === b.dataset.buy);
        if (!it || shopOwned().includes(it[0]) || (wallet() ?? -1) < it[2]) return;
        store("office.shop", JSON.stringify([...shopOwned(), it[0]]));
        decorPlace();
        setEarnings(EARN);
        showShop();
      };
  }
  $("shop").onclick = () => {
    const box = $("shopBox");
    box.hidden = !box.hidden;
    $("shop").setAttribute("aria-expanded", String(!box.hidden));
    showShop();
  };
  decorPlace(); // the first build ran before the shop was set up
  $("missions").onclick = () => {
    const box = $("missionBox");
    box.hidden = !box.hidden;
    $("missions").setAttribute("aria-expanded", String(!box.hidden));
    showMissions();
  };
  addEventListener("office-delivery", () => showMissions());
  cleanups.push(() => removeEventListener("office-delivery", showMissions));
  // the date and time on the HUD: the GDD's game calendar is the real one (deadlines, contracts and runs share it)
  const clock = () =>
    ($("clock").textContent = new Date().toLocaleString(LANG === "en" ? "en-GB" : "vi-VN", {
      weekday: "short",
      day: "numeric",
      month: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }));
  clock();
  every(clock, 30_000);
  every(() => showMissions(), 10_000);
  /** The HUD's revenue chip (src/lib/ledger.ts): null hides it. */
  function setEarnings(e) {
    EARN = e;
    applyLocks();
    showMissions();
    walkMapChips?.(); // the map menu shows which offices are open
    const el = $("money");
    el.hidden = !e;
    if (!e) return;
    const fmt = (n) => "$" + n.toLocaleString("en-US"),
      r = e.rates;
    el.textContent = `${tr("Doanh thu ảo")} ${fmt(e.total)} · ${tr("Lãi")} ${e.profit < 0 ? "−" : ""}${fmt(Math.abs(e.profit))} · ${tr("Ví")} ${usd(wallet())}`;
    showShop();
    el.title =
      tr("Doanh thu ảo (không phải tiền thật), từ việc agent làm thật: {commits} commit × {c} · {prs} PR/MR mở × {p} · {merged} đã merge × {m}", {
        commits: e.commits,
        c: fmt(r.commit),
        prs: e.prs,
        p: fmt(r.pr),
        merged: e.merged,
        m: fmt(r.merged),
      }) +
      "\n" +
      tr("Chi phí AI {cost}: quy ước của game theo token thật đã dùng ({out} token ra). Lãi = doanh thu − chi phí.", {
        cost: fmt(e.cost),
        out: e.tokens.output.toLocaleString("en-US"),
      });
  }
  return { update, setOptions, setActive, destroy, monitorEvent, setEarnings, music: () => !!$("ytIframe") };
}
