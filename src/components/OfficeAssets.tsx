import { useEffect, useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { en } from "@/lib/en";
import { tr } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { ENV_SHARED, OFFICE_MAP_ENV, OFFICE_MAPS, setActiveMaps } from "@/office/scene.js";

/** What each clip in people/clips/ is for (see sitClip and stepPeople in src/office/scene.js). */
const CLIPS: Record<string, string> = {
  sit_table_breathe_01: "Đang chạy: ngồi gõ phím, tay đặt lên bàn phím",
  sit_table_idle_waiting_01: "Chờ bạn: ngồi chờ",
  sit_table_idle_scratch_head: "Kẹt: gãi đầu",
  sit_table_gestic_thoughtful: "Kẹt: suy nghĩ",
  sit_table_idle_look_around: "Chờ lệnh nền: nhìn quanh",
  sit_table_idle_relaxed_01: "Rảnh: ngồi thoải mái",
  sit_table_idle_roll_head: "Rảnh: xoay cổ",
  sit_table_idle_yawn: "Rảnh: ngáp",
  work_table: "Đang chạy khi đứng",
  idle_look_around_01: "Đứng chờ, nhìn quanh",
  idle_neutral_01: "Nhân vật PM đứng yên",
  walk_neutral: "Đi bộ",
  run_neutral: "Chạy (giữ Shift)",
};
/** Where each Poly Haven asset in env/ stands in the Office. */
const USES: Record<string, string> = {
  brick: "Tường gạch",
  floor: "Sàn gỗ",
  plaster: "Sơn tường",
  asphalt: "Nhựa đường",
  pavement: "Vỉa hè",
  sofa_03: "Sofa góc nghỉ",
  modern_arm_chair_01: "Ghế bành",
  potted_plant_04: "Cây chậu",
  steel_frame_shelves_03: "Kệ thép",
  hanging_industrial_lamp: "Đèn thả trần",
  modern_coffee_table_01: "Bàn cà phê",
  metal_stool_01: "Ghế quầy bar",
  CoffeeCart_01: "Xe cà phê",
  mid_century_lounge_chair: "Ghế lounge da",
  Ottoman_01: "Ghế đôn da",
  chinese_stool: "Đôn gỗ kiểu Á Đông",
  coffee_table_round_01: "Bàn tròn thấp",
  side_table_01: "Bàn phụ gỗ",
  chinese_tea_table: "Bàn trà thấp",
  potted_plant_02: "Cây chậu đất nung",
  shrub_02: "Bụi cây",
  fern_02: "Dương xỉ",
  drawer_cabinet: "Tủ ngăn kéo",
  modern_wooden_cabinet: "Tủ gỗ thấp",
  steel_frame_shelves_01: "Kệ thép cao",
  steel_frame_shelves_02: "Kệ thép nhỏ",
  modern_ceiling_lamp_01: "Đèn trần cầu",
  mounted_fluorescent_lights: "Đèn huỳnh quang",
  desk_lamp_arm_01: "Đèn bàn tay gập",
  caged_hanging_light: "Đèn treo lồng",
  street_lamp_01: "Đèn đường",
  street_lamp_02: "Đèn đường đôi",
  security_light: "Đèn an ninh",
  flood_lights: "Đèn pha",
  Lantern_01: "Đèn lồng sắt",
  wooden_lantern_01: "Đèn lồng gỗ",
  projector_screen: "Màn chiếu",
  wall_clock: "Đồng hồ treo tường",
  standing_chalkboard_01: "Bảng đứng",
  classic_laptop: "Laptop đời cũ",
  television_02: "Tivi",
  security_camera_01: "Camera an ninh",
  vintage_spacecraft_instrument: "Bảng đồng hồ tàu vũ trụ",
  hanging_picture_frame_01: "Khung tranh",
  ceramic_pot: "Chậu gốm",
  chinese_screen_panels: "Bình phong",
  cannon_01: "Khẩu pháo cổ",
  modular_airduct_rectangular_01: "Ống gió",
  modular_industrial_pipes_01: "Đường ống công nghiệp",
  overhead_crane: "Cầu trục",
  hand_truck: "Xe đẩy tay",
  tool_cart: "Xe dụng cụ",
  power_box_01: "Tủ điện",
  utility_box_01: "Hộp kỹ thuật",
  propane_tank: "Bình gas",
  concrete_road_barrier: "Dải phân cách bê tông",
  fire_alarm: "Chuông báo cháy",
  korean_fire_extinguisher_01: "Bình chữa cháy",
  old_tyre: "Lốp xe cũ",
  cardboard_box_01: "Thùng các-tông",
  wooden_crate_01: "Thùng gỗ",
  wooden_crate_02: "Thùng gỗ nhỏ",
  wicker_basket_01: "Rổ mây",
  planter_box_01: "Bồn cây gỗ",
  Barrel_01: "Thùng tô nô",
  Barrel_02: "Thùng phuy",
  rusted_spade_01: "Xẻng",
  watering_can_metal_01: "Bình tưới",
  wooden_ladder: "Thang gỗ",
  wooden_bucket_01: "Xô gỗ",
  outdoor_table_chair_set_01: "Bộ bàn ghế ngoài trời",
  planter_box_02: "Bồn cây ngoài trời",
  modular_wooden_pier: "Cầu tàu gỗ",
  large_castle_door: "Cổng lâu đài",
  large_iron_gate: "Cổng sắt",
  rock_moss_set_01: "Đá phủ rêu",
  vintage_suitcase: "Va li cổ",
  bananas: "Nải chuối",
  painted_wooden_bench: "Ghế băng gỗ sơn",
  ArmChair_01: "Ghế bành nỉ",
  bar_chair_round_01: "Ghế bar tròn",
  round_wooden_table_01: "Bàn gỗ tròn",
  potted_plant_01: "Cây cảnh lá lớn",
  Shelf_01: "Kệ gỗ treo tường",
  binder_notebook: "Bìa hồ sơ",
  office_notepads: "Tập giấy ghi chú",
  clipboard: "Bìa kẹp giấy",
  book_encyclopedia_set_01: "Bộ sách bách khoa",
  WetFloorSign_01: "Biển sàn ướt",
  planter_box_03: "Bồn cây dài",
  planter_pot_clay: "Chậu đất nung",
  industrial_wall_lamp: "Đèn tường công nghiệp",
};

type Item = { id: string; name: string; src: string; key?: string; set?: string };
type Walk = {
  fbx: Record<string, string>;
  tex: Record<string, string>;
  clips: Record<string, { d: number; rest: number; tracks: { n: string; t: number[]; v: number[] }[] }>;
};
type Env = {
  tex: Record<string, { id: string; map: string }>;
  models: Record<string, string>;
  /** Models the Office already parsed (it drops their text): shared with the Office, never disposed here. */
  scenes?: Record<string, Obj>;
};
type Three = typeof import("three");
type Obj = import("three").Object3D;

/** three.js, its loaders and both asset files, read once for the life of the page. */
let kitRead: ReturnType<typeof readKit> | null = null;
const kit = () => (kitRead ??= readKit());
async function readKit() {
  const [{ OFFICE_PEOPLE, officeEnv, officePeople, personType }, THREE, { FBXLoader }, { GLTFLoader }] = await Promise.all([
    import("@/office/scene.js"),
    import("three"),
    import("three/addons/loaders/FBXLoader.js"),
    import("three/addons/loaders/GLTFLoader.js"),
  ]);
  // The people's names live with the people in scene.js; tr() reads their English from en.
  Object.assign(en, Object.fromEntries(Object.values(OFFICE_PEOPLE)));
  const w = window as unknown as { WALK?: Walk; WALKENV?: Env };
  await officePeople("/office/");
  await officeEnv("/office/");
  return { OFFICE_PEOPLE, personType, THREE, FBXLoader, GLTFLoader, walk: w.WALK!, env: w.WALKENV };
}
type Kit = Awaited<ReturnType<typeof kit>>;

/** A scene with the catalogue's light. */
function stage(THREE: Three) {
  const scene = new THREE.Scene(),
    sun = new THREE.DirectionalLight(0xffffff, 2.2);
  sun.position.set(1, 2, 3);
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8478, 2.4), sun);
  return scene;
}
/** A camera that frames `box` from `dir`, for a picture of the given aspect. */
function frame(THREE: Three, box: import("three").Box3, dir: [number, number, number], aspect: number) {
  const size = box.getSize(new THREE.Vector3()),
    mid = box.getCenter(new THREE.Vector3()),
    far = (Math.max(size.y, size.x / aspect, size.z / aspect) / 2 / Math.tan((12 * Math.PI) / 180)) * 1.25,
    // near and far hug the subject: with a wide range the depth buffer cannot tell a tie from the shirt under it, or
    // lashes from the eye, and they tear into each other
    cam = new THREE.PerspectiveCamera(24, aspect, far * 0.2, far * 3);
  cam.position.copy(mid).add(new THREE.Vector3(...dir).normalize().multiplyScalar(far));
  cam.lookAt(mid);
  return cam;
}
/** Frees what `o` holds on the graphics card. */
function scrap(o: Obj) {
  o.traverse((n) => {
    const m = n as import("three").Mesh;
    if (!m.isMesh) return;
    m.geometry.dispose();
    for (const mat of [m.material].flat() as import("three").MeshStandardMaterial[]) {
      mat.map?.dispose();
      mat.dispose();
    }
  });
}
/** Avatar `id` with its textures, in the file's own units (centimetres). `k` is its height against the reference avatar. */
async function person({ THREE, FBXLoader, walk }: Kit, id: string) {
  const warn = console.warn;
  console.warn = () => {}; // the FBX names TGA files that are not shipped; the maps are set just below
  const root = new FBXLoader(new THREE.LoadingManager()).parse(Uint8Array.from(atob(walk.fbx[id]), (c) => c.charCodeAt(0)).buffer, "");
  console.warn = warn;
  for (const c of root.children.slice()) if ((c as import("three").Light).isLight) root.remove(c);
  const meshes: import("three").SkinnedMesh[] = [];
  root.traverse((n) => (n as import("three").SkinnedMesh).isSkinnedMesh && meshes.push(n as import("three").SkinnedMesh));
  const texL = new THREE.TextureLoader();
  for (const m of meshes) {
    m.frustumCulled = false;
    m.material = await Promise.all(
      [m.material].flat().map(async (mat) => {
        const url = walk.tex[mat.name];
        if (!url) return new THREE.MeshLambertMaterial({ color: 0x8a8a8a });
        const map = await texL.loadAsync(url);
        map.colorSpace = THREE.SRGBColorSpace;
        map.anisotropy = 8; // cloth and faces stay sharp at a slant
        // lashes, brows and hair ends are cards with a soft edge. The Office cuts them hard (cheap, and far away); this
        // close, a hard cut shows as dark broken patches, so they are blended here.
        return new THREE.MeshLambertMaterial(
          mat.name.endsWith("opacity") ? { map, transparent: true, alphaTest: 0.02, depthWrite: false, side: THREE.DoubleSide } : { map },
        );
      }),
    );
  }
  const k = root.getObjectByName("Bip01")!.position.y / walk.clips.walk_neutral.rest;
  const box = new THREE.Box3().setFromCenterAndSize(new THREE.Vector3(0, 88 * k, 0), new THREE.Vector3(70, 182 * k, 40));
  return { root, k, box, mixer: new THREE.AnimationMixer(root) };
}
/** Clip `name` for an avatar of height `k` (same rule as personClip in src/office/scene.js). */
function clipOf({ THREE, walk }: Kit, name: string, k: number) {
  const c = walk.clips[name];
  return new THREE.AnimationClip(
    name,
    c.d,
    c.tracks
      .filter((t) => !t.n.startsWith("MotionExtractionHelper")) // a helper node the avatars do not have
      .map((t) =>
        t.n.endsWith(".position")
          ? new THREE.VectorKeyframeTrack(
              t.n,
              t.t,
              t.v.map((v, i) => (i % 3 === 1 ? v * k : v)),
            )
          : new THREE.QuaternionKeyframeTrack(t.n, t.t, t.v),
      ),
  );
}
/** The avatar that shows the clips: the default PM. A seated clip gets what it is played at in the Office: a seat, a desk, keys, a screen. */
async function actor(tools: Kit) {
  const { THREE, walk, personType } = tools,
    id = walk.fbx.Business_Male_07 ? "Business_Male_07" : Object.keys(walk.fbx)[0],
    p = await person(tools, id),
    group = new THREE.Group(),
    seat = new THREE.Group(),
    paint = (color: number) => new THREE.MeshLambertMaterial({ color }),
    grey = paint(0x6b6f7a),
    wood = paint(0xb08a5e),
    dark = paint(0x23252b);
  /** A box of w by h by d centimetres with its centre at x, y, z. */
  const box = (m: import("three").Material, w: number, h: number, d: number, x: number, y: number, z: number) => {
    const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m);
    b.position.set(x, y, z);
    return b;
  };
  // sizes from the Office's own desk: seated hips at 59 cm, desk top at 71.5, wrists at 76.5 and 25 forward, keys under the fingers
  seat.add(
    box(grey, 40, 5, 40, 0, 43.5, -6), // stool: seat and post
    box(grey, 7, 41, 7, 0, 20.5, -6),
    box(wood, 124, 3.5, 62, 0, 69.75, 48), // desk: top at 71.5 and four legs
    ...[-58, 58].flatMap((x) => [21, 75].map((z) => box(grey, 4, 68, 4, x, 34, z))),
    box(dark, 46, 1.2, 15, 0, 72.1, 34), // keys under the fingers, then the screen on its foot
    box(dark, 6, 14, 6, 0, 78.5, 66),
    box(dark, 54, 32, 3, 0, 99.5, 66),
  );
  group.add(p.root, seat);
  // personType works in the sitter's frame in metres; the avatar here is in centimetres
  const metres = new THREE.Group();
  metres.scale.setScalar(100);
  metres.updateMatrixWorld(true);
  const typist = { root: p.root, type: 1 };
  let typing = false;
  /** Starts clip `name` alone. */
  const play = (name: string) => {
    p.mixer.stopAllAction();
    p.mixer.clipAction(clipOf(tools, name, p.k)).play();
    seat.visible = name.startsWith("sit_");
    typing = name === "sit_table_breathe_01"; // the busy clip: the Office lays the hands on the keys, and so does this
  };
  /** After the mixer has moved: the typing hands, at time `t` seconds. */
  const hands = (t: number) => {
    if (!typing) return;
    group.updateMatrixWorld(true);
    personType({ data: {}, group: metres }, typist, t);
  };
  /** What to frame and from where: a seated clip from the side, so the desk does not hide the hands. */
  const view = (): { box: import("three").Box3; dir: [number, number, number] } =>
    seat.visible
      ? { box: new THREE.Box3().setFromCenterAndSize(new THREE.Vector3(0, 70, 24), new THREE.Vector3(120, 150, 120)), dir: [1, 0.3, 0.28] }
      : { box: p.box, dir: [0.55, 0.12, 1] };
  return { ...p, group, play, hands, view };
}

/** The pictures drawn so far, by kind, kept for the life of the page: drawing 40 people takes a few seconds. */
const drawn: Partial<Record<Kind, Item[]>> = {};
const finished = new Set<Kind>();
/** MB of the people's file and of the scenery's, once read. */
let sizes: Partial<Record<Kind, number>> = {};
/** One kind is drawn at a time, in the order asked: two at once would only slow both. */
let queue: Promise<unknown> = Promise.resolve();

/** Reads the asset files once and draws one picture of every item of `kind` (not maps: those are files), calling `on` after each. */
function draw(kind: Exclude<Kind, "maps">, on: () => void): Promise<void> {
  const run = queue
    .catch(() => {})
    .then(async () => {
      if (finished.has(kind)) return on();
      const tools = await kit(),
        { OFFICE_PEOPLE, THREE, GLTFLoader, walk, env } = tools;
      const chars = (o: Record<string, string>) => Object.values(o).reduce((n, s) => n + s.length, 0) / 1e6;
      sizes = {
        people: chars(walk.fbx) + chars(walk.tex) + JSON.stringify(walk.clips).length / 1e6,
        models: env ? chars(env.models) + JSON.stringify(env.tex).length / 1e6 : 0,
      };
      const items: Item[] = (drawn[kind] = []);
      const step = () => (on(), new Promise((r) => setTimeout(r)));
      if (kind === "textures") items.push(...Object.entries(env?.tex ?? {}).map(([k, t]) => ({ id: t.id, key: k, name: USES[k] ?? k, src: t.map })));
      else {
        const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true }),
          scene = stage(THREE);
        /** Draws `o` seen from `dir`, framed on `box`, into a picture of w by h pixels. */
        const shot = (o: Obj, wpx: number, hpx: number, box: import("three").Box3, dir: [number, number, number]) => {
          renderer.setSize(wpx, hpx, false);
          scene.add(o);
          renderer.render(scene, frame(THREE, box, dir, wpx / hpx));
          scene.remove(o);
          return renderer.domElement.toDataURL("image/webp", 0.92);
        };
        try {
          if (kind === "people")
            for (const [id, [name]] of Object.entries(OFFICE_PEOPLE)) {
              if (!walk.fbx[id]) continue;
              const p = await person(tools, id);
              // The rest pose is arms out: stand the person as the idle clip starts.
              p.mixer.clipAction(clipOf(tools, "idle_neutral_01", p.k)).play();
              p.mixer.setTime(0);
              items.push({ id, name, src: shot(p.root, 720, 1080, p.box, [0.25, 0.05, 1]) });
              scrap(p.root);
              await step();
            }
          if (kind === "clips") {
            // every clip, as one pose from its middle
            const a = await actor(tools);
            for (const id of Object.keys(walk.clips)) {
              a.play(id);
              a.mixer.setTime(walk.clips[id].d * 0.4);
              a.hands(1.3);
              const v = a.view();
              items.push({ id, name: CLIPS[id] ?? "Chưa dùng", src: shot(a.group, 720, 1080, v.box, v.dir) });
              await step();
            }
            scrap(a.group);
          }
          if (kind === "models")
            for (const id of new Set([...Object.keys(env?.models ?? {}), ...Object.keys(env?.scenes ?? {})])) {
              const text = env?.models[id],
                kept = env?.scenes?.[id],
                g = text
                  ? await new Promise<{ scene: Obj } | null>((ok) => new GLTFLoader().parse(text, "", ok, () => ok(null)))
                  : kept
                    ? { scene: kept }
                    : null;
              if (!g) continue;
              items.push({ id, name: USES[id] ?? id, src: shot(g.scene, 960, 720, new THREE.Box3().setFromObject(g.scene), [0.8, 0.45, 1]) });
              if (text) scrap(g.scene);
              await step();
            }
        } finally {
          renderer.dispose();
          renderer.forceContextLoss();
        }
      }
      finished.add(kind);
      on();
    });
  queue = run;
  return run;
}

/** Clip `clip` playing on the default PM, for as long as this is on screen. */
function ClipPlayer({ clip, label }: { clip: string; label: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let gone = false,
      stop = () => {};
    void (async () => {
      const tools = await kit(),
        { THREE } = tools,
        a = await actor(tools);
      if (gone || !canvas.current) return scrap(a.group);
      const renderer = new THREE.WebGLRenderer({ canvas: canvas.current, antialias: true, alpha: true }),
        scene = stage(THREE);
      // as many pixels as the canvas takes on this screen: a fixed size is stretched, and soft, on a dense display
      renderer.setPixelRatio(Math.min(devicePixelRatio, 3));
      renderer.setSize(canvas.current.clientWidth, canvas.current.clientHeight, false);
      scene.add(a.group);
      a.play(clip);
      const v = a.view(),
        cam = frame(THREE, v.box, v.dir, 2 / 3);
      let raf = 0,
        last = performance.now();
      const tick = (now: number) => {
        a.mixer.update(Math.min(0.1, (now - last) / 1000));
        a.hands(now / 1000);
        last = now;
        renderer.render(scene, cam);
        raf = requestAnimationFrame(tick);
      };
      raf = requestAnimationFrame(tick);
      canvas.current.dataset.playing = "";
      stop = () => {
        cancelAnimationFrame(raf);
        scrap(a.group);
        renderer.dispose();
        renderer.forceContextLoss(); // browsers cap live WebGL contexts
      };
    })();
    return () => {
      gone = true;
      stop();
    };
  }, [clip]);
  return <canvas ref={canvas} role="img" aria-label={label} className="mx-auto aspect-[2/3] w-full max-w-[46vh] rounded-lg bg-muted/40" />;
}

type Kind = "maps" | "people" | "clips" | "textures" | "models";
const KINDS: [Kind, string][] = [
  ["maps", "Bản đồ"],
  ["people", "Nhân vật"],
  ["clips", "Hoạt cảnh"],
  ["textures", "Vật liệu"],
  ["models", "Nội thất"],
];
/** Where each kind comes from, shown under the large picture. */
const SOURCE: Record<Kind, string> = {
  maps: "ikeTerm · vẽ bằng code",
  people: "Microsoft Rocketbox · MIT",
  clips: "Microsoft Rocketbox · MIT",
  textures: "Poly Haven · CC0",
  models: "Poly Haven · CC0",
};
/** Each map's overview without people, taken by e2e/office-people.spec.ts with MAP_SHOTS=1. */
const MAP_ITEMS: Item[] = OFFICE_MAPS.map(([id, code, name, set]) => ({ id: code || id, key: id, name, set, src: `/office/maps/${id}.webp` }));
/** The maps chosen for the Office menu, as saved (empty: the Office view uses the open floor). */
function chosenMaps(): string[] {
  try {
    return JSON.parse(localStorage.getItem("office.maps") ?? "[]");
  } catch {
    return [];
  }
}
/**
 * The sub-groups of a kind, or null for one flat list: maps by the draft set they come from (as in the drafts page),
 * scenery by where it is drawn: shared by several maps, one map's own, or no map yet.
 */
function groupsOf(kind: Kind, items: Item[], chosen: string[] = []): [string, Item[]][] | null {
  if (kind === "maps") {
    const rest = items.filter((it) => !chosen.includes(it.key!));
    return [
      [tr("Đang dùng"), items.filter((it) => chosen.includes(it.key!))] as [string, Item[]],
      ...[...new Set(rest.map((it) => it.set!))].map((set): [string, Item[]] => [tr(set), rest.filter((it) => it.set === set)]),
    ].filter(([, l]) => l.length);
  }
  if (kind !== "models" && kind !== "textures") return null;
  const users = (id: string) => Object.keys(OFFICE_MAP_ENV).filter((m) => OFFICE_MAP_ENV[m].includes(id)),
    shared = (id: string) => kind === "textures" || ENV_SHARED.includes(id) || users(id).length > 1, // every material is read for every map
    idOf = (it: Item) => it.key ?? it.id,
    out: [string, Item[]][] = [[tr("Dùng chung nhiều bản đồ"), items.filter((it) => shared(idOf(it)))]];
  for (const [id, code, name] of OFFICE_MAPS)
    out.push([(code ? code + " · " : "") + tr(name), items.filter((it) => !shared(idOf(it)) && users(idOf(it))[0] === id)]);
  out.push([tr("Chưa dùng ở bản đồ nào"), items.filter((it) => !shared(idOf(it)) && !users(idOf(it)).length)]);
  return out.filter(([, l]) => l.length);
}
const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d").toLowerCase();

function Grid({
  items,
  wide,
  onOpen,
  chosen,
  onChoose,
}: {
  items: Item[];
  wide?: boolean;
  onOpen: (it: Item) => void;
  chosen?: string[];
  onChoose?: (it: Item) => void;
}) {
  return (
    <ul className={cn("grid gap-2", wide ? "grid-cols-[repeat(auto-fill,minmax(10rem,1fr))]" : "grid-cols-[repeat(auto-fill,minmax(6.5rem,1fr))]")}>
      {items.map((it) => (
        <li key={it.id} className="relative">
          {onChoose && (
            <button
              type="button"
              onClick={() => onChoose(it)}
              aria-pressed={chosen!.includes(it.key!)}
              aria-label={tr("Dùng {name}", { name: tr(it.name) })}
              title={tr("Dùng trong Office")}
              className={cn(
                "absolute top-1.5 right-1.5 z-[1] grid size-6 place-items-center rounded-md border bg-background/80 outline-none focus-visible:ring-2 focus-visible:ring-ring",
                chosen!.includes(it.key!) && "border-primary bg-primary text-primary-foreground",
              )}
            >
              {chosen!.includes(it.key!) && <Check className="size-4" />}
            </button>
          )}
          <button
            type="button"
            onClick={() => onOpen(it)}
            aria-label={tr(it.name)}
            title={`${tr(it.name)} · ${it.id}`}
            className="flex w-full flex-col overflow-hidden rounded-lg border bg-muted/40 text-left outline-none hover:border-ring focus-visible:ring-2 focus-visible:ring-ring"
          >
            <img src={it.src} alt="" loading="lazy" className={cn("w-full object-cover", wide ? "aspect-[4/3]" : "aspect-[2/3]")} />
            <span className="flex flex-col gap-0.5 px-2 py-1.5">
              <span className="line-clamp-2 min-h-8 text-xs leading-4 font-medium">{tr(it.name)}</span>
              <code className="truncate text-[11px] text-muted-foreground">{it.id}</code>
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** How many of each kind one page shows: two rows of people at full width, two of the wider pictures. */
const PER: Record<Kind, number> = { maps: 12, people: 16, clips: 16, textures: 12, models: 12 };

/** One kind of asset: its heading with the count, one page of its items, and a pager when there is more than a page. */
function Paged({
  label,
  items,
  per,
  note,
  children,
}: {
  label: string;
  items: Item[];
  per: number;
  note: string;
  children: (page: Item[]) => React.ReactNode;
}) {
  const [at, setAt] = useState(0);
  const pages = Math.ceil(items.length / per),
    page = Math.min(at, pages - 1); // a filter can leave fewer pages than the one that was open
  return (
    <section aria-label={tr(label)} className="flex flex-col gap-2">
      <div className="flex min-h-7 items-center justify-between gap-3">
        <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
          {tr(label)} · {items.length}
          {note && ` · ${note}`}
        </h3>
        {pages > 1 && (
          <div className="flex items-center gap-1">
            <Button type="button" variant="ghost" size="icon-sm" aria-label={tr("Trang trước")} disabled={page === 0} onClick={() => setAt(page - 1)}>
              <ChevronLeft />
            </Button>
            <span aria-live="polite" className="min-w-10 text-center text-xs text-muted-foreground tabular-nums">
              {page + 1} / {pages}
            </span>
            <Button type="button" variant="ghost" size="icon-sm" aria-label={tr("Trang sau")} disabled={page === pages - 1} onClick={() => setAt(page + 1)}>
              <ChevronRight />
            </Button>
          </div>
        )}
      </div>
      {children(items.slice(page * per, (page + 1) * per))}
    </section>
  );
}

/**
 * Settings → Asset Office: every map, person, clip, material and piece of furniture the Office view draws, with a picture.
 * Maps are files and show at once; the other kinds are drawn when their chip is chosen, one kind at a time.
 */
export function OfficeAssets() {
  const [, redraw] = useState(0);
  const [error, setError] = useState(false);
  const [kind, setKind] = useState<Kind>("maps");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<(Item & { kind: Kind }) | null>(null);
  const [chosen, setChosen] = useState(chosenMaps);
  const choose = (it: Item) => {
    const next = chosen.includes(it.key!) ? chosen.filter((id) => id !== it.key) : [...chosen, it.key!];
    setChosen(next);
    setActiveMaps(next);
  };
  const pick = (k: Kind) => {
    setKind(k);
    setError(false);
    if (k !== "maps" && !finished.has(k)) draw(k, () => redraw((n) => n + 1)).catch(() => setError(true));
  };
  // every word of the query, without accents, in the name or the id
  const words = fold(query).split(/\s+/).filter(Boolean);
  const hit = (it: Item) => {
    const text = fold(`${tr(it.name)} ${it.id}`);
    return words.every((w) => text.includes(w));
  };
  const all = (k: Kind) => (k === "maps" ? MAP_ITEMS : drawn[k]);
  const items = (all(kind) ?? []).filter(hit);
  const done = kind === "maps" || finished.has(kind);
  const label = KINDS.find(([k]) => k === kind)![1];
  const note = sizes[kind] ? `${sizes[kind]!.toFixed(1)} MB` : "";
  const groups = groupsOf(kind, items, chosen);
  return (
    <div className="flex flex-col gap-5" aria-busy={!done}>
      <div className="sticky top-0 z-20 -mx-1 flex flex-wrap items-center gap-2 bg-card px-1 py-2">
        <Input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          // Settings is one form: Enter here must not save it
          onKeyDown={(e) => e.key === "Enter" && e.preventDefault()}
          aria-label={tr("Lọc asset")}
          placeholder={tr("Tìm theo tên hoặc mã…")}
          className="h-8 w-56"
        />
        <div role="group" aria-label={tr("Loại asset")} className="flex flex-wrap gap-1.5">
          {KINDS.map(([k, label]) => (
            <Button key={k} type="button" variant="outline" size="sm" aria-pressed={kind === k} onClick={() => pick(k)}>
              {tr(label)} {all(k) && <span className="text-muted-foreground tabular-nums">{all(k)!.filter(hit).length}</span>}
            </Button>
          ))}
        </div>
      </div>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {tr("Thiếu thư mục public/office/people/.")}
        </p>
      )}
      {!error && !items.length && <p className="text-sm text-muted-foreground">{done ? tr("Không có asset nào khớp.") : tr("Đang đọc…")}</p>}
      {items.length > 0 &&
        (groups ? (
          <section aria-label={tr(label)} className="flex flex-col gap-3">
            <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
              {tr(label)} · {items.length}
              {note && ` · ${note}`}
            </h3>
            {kind === "maps" && !chosen.length && (
              <p className="text-xs text-muted-foreground">{tr("Chưa chọn bản đồ nào: Office dùng Sàn mở. Chọn nhiều bản đồ để đổi qua lại trong Office.")}</p>
            )}
            {groups.map(([name, list]) => (
              <div key={name} role="group" aria-label={name} className="flex flex-col gap-1.5">
                <h4 className="text-xs font-medium">
                  {name} <span className="text-muted-foreground tabular-nums">{list.length}</span>
                </h4>
                <Grid items={list} wide onOpen={(it) => setOpen({ ...it, kind })} {...(kind === "maps" && { chosen, onChoose: choose })} />
              </div>
            ))}
          </section>
        ) : (
          <Paged key={kind} label={label} items={items} per={PER[kind]} note={note}>
            {(page) => <Grid items={page} wide={kind === "textures" || kind === "models"} onOpen={(it) => setOpen({ ...it, kind })} />}
          </Paged>
        ))}
      <Dialog open={!!open} onOpenChange={(on) => !on && setOpen(null)}>
        <DialogContent className="sm:max-w-md">
          {open && (
            <>
              <DialogHeader className="pr-8">
                <DialogTitle>{tr(open.name)}</DialogTitle>
                <DialogDescription>
                  <code>{open.id}</code> · {SOURCE[open.kind]}
                </DialogDescription>
              </DialogHeader>
              {open.kind === "clips" ? (
                <ClipPlayer clip={open.id} label={tr(open.name)} />
              ) : (
                <img src={open.src} alt={tr(open.name)} className="max-h-[70vh] w-full rounded-lg bg-muted/40 object-contain" />
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
