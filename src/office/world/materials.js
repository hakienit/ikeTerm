import * as THREE from "three";
import { OFFICE_ENV } from "../catalog.js";

/** The scenery photographs read so far, by file text: for the life of the page, as the files are (envTex). */
const ENV_IMAGES = {};

/**
 * Materials of people mode: drawn canvases (carpet, ceiling, concrete, planks, brick) and photographed surfaces.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupMaterials(o) {
  Object.defineProperties(o, {
    REAL: { get: () => REAL, configurable: true },
    keep: { get: () => keep, configurable: true },
    realCanvas: { get: () => realCanvas, configurable: true },
    realMat: { get: () => realMat, configurable: true },
    rr: { get: () => rr, configurable: true },
    rs: {
      get: () => rs,
      set: (v) => {
        rs = v;
      },
      configurable: true,
    },
    stHex: { get: () => stHex, configurable: true },
    stdMat: { get: () => stdMat, configurable: true },
    surfDetail: { get: () => surfDetail, configurable: true },
  });
  const { C, PPL, SHARED, warm } = o;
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
  // ---------- materials: drawn and photographed surfaces ----------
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
  // A surface built while its photographs are still being read gets the stand-in under a key of its own, so the build
  // once they are in gets the photographs (the first build kept the stand-in for good).
  const realMat = (kind, w, h) =>
    keep(
      kind + Math.round(w) + "x" + Math.round(h) + (OFFICE_ENV.materials.includes(kind) && !PPL.ktx2 ? "~" : ""),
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
    // 2k on machines with 16 GB or more (master plan A4.2), when its file is in
    const e = (o.options.ramGB > 8.5 && window.WALKENV?.tex2k?.[kind]) || window.WALKENV?.tex[kind];
    // the files may be in from an earlier mount (a language change, a scene given back) before this one's loader is
    if (!e || !PPL.ktx2) return null;
    const m = new THREE.MeshStandardMaterial({
      roughness: 1,
      color: kind === "asphalt" ? 0x6e6e6e : 0xffffff, // the photograph is a worn mid grey: under daylight a street read as pavement
    });
    // the photographs are KTX2 (master plan D5) and arrive a moment later; every size of surface shares one copy on the
    // graphics card, its repeat set per clone
    for (const [slot, url] of [
      ["map", e.map],
      ["normalMap", e.nor],
      ["roughnessMap", e.rough],
    ])
      envImage(url).then(
        (base) => {
          const t = base.clone();
          if (slot === "map") t.colorSpace = THREE.SRGBColorSpace;
          t.wrapS = t.wrapT = THREE.RepeatWrapping;
          t.repeat.set(w / e.size, h / e.size);
          t.anisotropy = 8;
          warm(t);
          m[slot] = t;
          m.needsUpdate = true;
        },
        () => {},
      );
    return m;
  }
  /** A scenery photograph, read once per page whatever the number of surfaces it covers. */
  const envImage = (url) => (ENV_IMAGES[url] ??= url.startsWith("data:image/ktx2") ? PPL.ktx2.loadAsync(url) : PPL.texL.loadAsync(url));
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
}
