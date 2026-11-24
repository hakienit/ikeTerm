// The Office's catalogue: its people, clips, scenery and maps, what lies outside each map, and the loaders of the
// asset files. Shared by the scene, Settings → Asset Office and the checks; scene.js re-exports it.
import mapCompany from "./maps/company.js";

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
  // the player's own (walk/pose.js, walk/ride.js)
  "sit_chair_idle_neutral_01",
  "wave_01",
  // from Quaternius' Universal Animation Library and KayKit Character Animations (both CC0), moved onto this
  // skeleton by docs/ui-sandbox/2026-11-24-office-clip-retarget.mjs
  "jump_loop",
  "sit_floor_down",
  "sit_floor_idle",
  "sit_floor_up",
  "lie_down",
  "lie_idle",
  "lie_up",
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
  tables: ["round_wooden_table_01", "modern_coffee_table_01", "modern_coffee_table_02", "coffee_table_round_01", "side_table_01", "chinese_tea_table"],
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
  outdoor: ["outdoor_table_chair_set_01", "planter_box_02", "modular_street_seating", "metal_trash_can", "fire_hydrant"],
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
/** The 2k photographs of the materials (env/materials-2k/), for machines with 16 GB or more (master plan A4.2). */
export const officeEnvSharp = (base) => Promise.allSettled(OFFICE_ENV.materials.map((n) => officeAsset(`${base}env/materials-2k/${n}.js`)));
let ktx2 = null,
  ktx2Small = false;
/**
 * The page's one reader of the scenery's textures, which are GPU-compressed (KTX2, master plan D5): transcoded in workers
 * to a format the graphics card of `renderer` reads directly, about a quarter of the memory of a decoded JPEG.
 */
export async function officeKTX2(renderer, base = "/office/", small = false) {
  ktx2Small ||= small;
  if (!ktx2) {
    const { KTX2Loader } = await import("three/addons/loaders/KTX2Loader.js");
    if (ktx2) return ktx2;
    ktx2 = new KTX2Loader().setTranscoderPath(`${base}basis/`).detectSupport(renderer);
    // Each worker keeps its own transcoder memory (about 28 MB of WebAssembly each, 111 MB for the four measured on an
    // 8 GB machine). The workers end 3 s after the last texture; the next one starts them again from the same source.
    const pool = ktx2.workerPool,
      post = pool.postMessage.bind(pool);
    let idle;
    pool.postMessage = (...a) => {
      clearTimeout(idle);
      return post(...a).finally(() => {
        clearTimeout(idle);
        idle = setTimeout(() => !pool.workerStatus && !pool.queue.length && pool.dispose(), 3000);
      });
    };
    // Smaller textures on an 8 GB machine (the budget's rule): a texture over 512 px starts one mip level down, half
    // the size and a quarter of the memory (floors 1k to 512, avatars 2k to 1k). A texture is made once per file, so it
    // is cut once.
    const create = ktx2._createTexture.bind(ktx2),
      cut = new WeakSet();
    ktx2._createTexture = async (...a) => {
      const t = await create(...a);
      if (ktx2Small && !cut.has(t) && t.mipmaps?.length > 1 && t.image.width > 512) {
        t.mipmaps.shift();
        t.image = { ...t.image, width: t.mipmaps[0].width, height: t.mipmaps[0].height };
      }
      cut.add(t);
      return t;
    };
  }
  return ktx2;
}
/**
 * Loads people from `base`people/: every clip, and the avatars `ids` (all of them by default), one file each, each adding
 * its part to window.WALK. A file already read is not read again.
 */
export const officePeople = (base, ids = Object.keys(OFFICE_PEOPLE)) =>
  Promise.all([...ids, ...OFFICE_CLIPS.map((c) => "clips/" + c)].map((f) => officeAsset(`${base}people/${f}.js`)));
