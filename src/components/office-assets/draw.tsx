/** Drawing the previews with three.js: one shared stage, people with a clip, scenery, one kind at a time. */
import { useEffect, useRef } from "react";
import { en } from "@/lib/en";
import { CLIPS, USES } from "@/components/office-assets/notes";
import type { Kind } from "@/components/office-assets/OfficeAssets";

export type Item = { id: string; name: string; src: string; key?: string; set?: string };

type Walk = {
  fbx: Record<string, string>;
  tex: Record<string, string>;
  clips: Record<string, { d: number; rest: number; tracks: { n: string; t: number[]; v: number[] }[] }>;
};

type Env = {
  tex: Record<string, { id: string; map: string; thumb?: string }>;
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
  const [{ OFFICE_PEOPLE, officeEnv, officeKTX2, officePeople, personType }, THREE, { FBXLoader }, { GLTFLoader }] = await Promise.all([
    import("@/office/scene.js"),
    import("three"),
    import("three/addons/loaders/FBXLoader.js"),
    import("three/addons/loaders/GLTFLoader.js"),
  ]);
  // The people's names live with the people in src/office/catalog.js; tr() reads their English from en.
  Object.assign(en, Object.fromEntries(Object.values(OFFICE_PEOPLE)));
  const w = window as unknown as { WALK?: Walk; WALKENV?: Env };
  await officePeople("/office/");
  await officeEnv("/office/");
  // the textures are KTX2 (master plan D5): their reader is set up once for this device's graphics card
  const probe = new THREE.WebGLRenderer(),
    ktx2 = await officeKTX2(probe);
  probe.dispose();
  probe.forceContextLoss();
  return { OFFICE_PEOPLE, personType, THREE, FBXLoader, GLTFLoader, ktx2, walk: w.WALK!, env: w.WALKENV };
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
export async function person({ THREE, FBXLoader, ktx2, walk }: Kit, id: string) {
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
        const map = await (url.startsWith("data:image/ktx2") ? ktx2 : texL).loadAsync(url);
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

/** Clip `name` for an avatar of height `k` (same rule as personClip in src/office/world/people.js). */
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
export const drawn: Partial<Record<Kind, Item[]>> = {};

export const finished = new Set<Kind>();

/** MB of the people's file and of the scenery's, once read. */
export let sizes: Partial<Record<Kind, number>> = {};

/** One kind is drawn at a time, in the order asked: two at once would only slow both. */
let queue: Promise<unknown> = Promise.resolve();

/** Reads the asset files once and draws one picture of every item of `kind` (not maps: those are files), calling `on` after each. */
export function draw(kind: Exclude<Kind, "maps">, on: () => void): Promise<void> {
  const run = queue
    .catch(() => {})
    .then(async () => {
      if (finished.has(kind)) return on();
      const tools = await kit(),
        { OFFICE_PEOPLE, THREE, GLTFLoader, ktx2, walk, env } = tools;
      const chars = (o: Record<string, string>) => Object.values(o).reduce((n, s) => n + s.length, 0) / 1e6;
      sizes = {
        people: chars(walk.fbx) + chars(walk.tex) + JSON.stringify(walk.clips).length / 1e6,
        models: env ? chars(env.models) + JSON.stringify(env.tex).length / 1e6 : 0,
      };
      const items: Item[] = (drawn[kind] = []);
      const step = () => (on(), new Promise((r) => setTimeout(r)));
      if (kind === "textures") items.push(...Object.entries(env?.tex ?? {}).map(([k, t]) => ({ id: t.id, key: k, name: USES[k] ?? k, src: t.thumb ?? t.map })));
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
                  ? await new Promise<{ scene: Obj } | null>((ok) => new GLTFLoader().setKTX2Loader(ktx2).parse(text, "", ok, () => ok(null)))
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
export function ClipPlayer({ clip, label }: { clip: string; label: string }) {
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
