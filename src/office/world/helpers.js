import * as THREE from "three";
import { CSS2DObject } from "three/addons/renderers/CSS2DRenderer.js";

/**
 * Shared geometry and helpers: the unit shapes, mesh and material makers, textures and labels.
 * A part of mountOffice (scene.js). `o` is the Office's context: the names this part shares with the rest of the
 * scene, as live accessors.
 */
export function setupHelpers(o) {
  Object.defineProperties(o, {
    G: { get: () => G, configurable: true },
    INK: { get: () => INK, configurable: true },
    M: { get: () => M, configurable: true },
    SHARED: { get: () => SHARED, configurable: true },
    bubble: { get: () => bubble, configurable: true },
    floorTex: { get: () => floorTex, configurable: true },
    glow: { get: () => glow, configurable: true },
    label: { get: () => label, configurable: true },
    spriteLabel: { get: () => spriteLabel, configurable: true },
    tex: { get: () => tex, configurable: true },
    toon: { get: () => toon, configurable: true },
    wallTex: { get: () => wallTex, configurable: true },
  });
  const { rnd, tr } = o;
  const grad = new THREE.DataTexture(new Uint8Array([80, 160, 255]), 3, 1, THREE.RedFormat);
  grad.minFilter = grad.magFilter = THREE.NearestFilter;
  grad.needsUpdate = true;
  const toon = (color, ob = {}) => new THREE.MeshToonMaterial({ color, gradientMap: grad, ...ob });
  const glow = (color, ob = {}) => new THREE.MeshBasicMaterial({ color, ...ob });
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
    const ob = new THREE.Mesh(geo, mat);
    ob.position.set(...p);
    ob.scale.set(...(typeof s === "number" ? [s, s, s] : s));
    ob.rotation.set(...r);
    if (ink) {
      const e = new THREE.Mesh(geo, INK);
      e.scale.setScalar(1 + ink);
      ob.add(e);
    } // inverted-hull outline
    return ob;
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
    { color = "#efe6f2", size = 0.34, font = `700 40px "${o.FONT}", sans-serif`, plate = "rgba(20,12,26,.85)", edge = "#d9b26a88" } = {},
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
        c.font = `900 56px "${o.FONT}", sans-serif`;
        c.textAlign = "center";
        c.textBaseline = "middle";
        c.fillText(txt, 60, 46);
      },
      0.62,
    );
}
