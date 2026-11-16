// Chibi characters for the Office view: twelve styles approved in docs/ui-sandbox/2026-11-13-chibi-gallery.html.
// Every model is built in code (spheres, capsules, canvas-painted faces), no asset files.
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";

/** The chibi toolkit: styles, outfits and builders. One per Office scene, so each scene owns its geometry. */
export function chibiLib() {
  /** Low quality uses toon shading; high uses physical materials (needs an environment map in the scene). */
  let HIGH = false;
  const setHigh = (h) => {
    HIGH = h;
  };
  const grad = new THREE.DataTexture(new Uint8Array([90, 170, 255]), 3, 1, THREE.RedFormat);
  grad.minFilter = grad.magFilter = THREE.NearestFilter;
  grad.needsUpdate = true;

  // Finishes: what a material looks like in High quality. Low quality maps all of them to toon.
  const FIN = {
    clay: { roughness: 0.9, sheen: 0.4, sheenRoughness: 0.8, sheenColor: 0xffffff },
    vinyl: { roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.12 },
    plush: { roughness: 1, sheen: 1, sheenRoughness: 0.45, sheenColor: 0xffffff },
    skin: { roughness: 0.55, clearcoat: 0.25, clearcoatRoughness: 0.5 },
    glossy: { roughness: 0.18, clearcoat: 1, clearcoatRoughness: 0.05 },
    metal: { roughness: 0.28, metalness: 0.7 },
    matte: { roughness: 0.75 },
  };
  function mat(color, fin = "matte", o = {}) {
    return HIGH
      ? new THREE.MeshPhysicalMaterial({ color, envMapIntensity: 0.9, ...FIN[fin], ...o })
      : new THREE.MeshToonMaterial({ color, gradientMap: grad, ...o });
  }
  const INK = new THREE.MeshBasicMaterial({ color: 0x15101a, side: THREE.BackSide });
  const G = {
    sph: new THREE.SphereGeometry(1, 40, 28),
    cyl: new THREE.CylinderGeometry(1, 1, 1, 28),
    cone: new THREE.ConeGeometry(1, 1, 28),
    cap: new THREE.CapsuleGeometry(1, 1, 8, 20),
    tor: new THREE.TorusGeometry(1, 0.2, 12, 40),
    box: new THREE.BoxGeometry(1, 1, 1),
    rbox: new RoundedBoxGeometry(1, 1, 1, 5, 0.22),
    hair: new THREE.SphereGeometry(1, 40, 28, 0, Math.PI * 2, 0, Math.PI * 0.6),
  };
  function M(geo, m, p = [0, 0, 0], s = [1, 1, 1], r = [0, 0, 0], ink = 0) {
    const o = new THREE.Mesh(geo, m);
    o.position.set(...p);
    o.scale.set(...(typeof s === "number" ? [s, s, s] : s));
    o.rotation.set(...r);
    o.castShadow = true;
    if (ink) {
      const e = new THREE.Mesh(geo, INK);
      e.scale.setScalar(1 + ink);
      o.add(e);
    }
    return o;
  }
  /** A strand: a tapered tube along a curve, for ahoge, lashes of hair and tails. */
  function strand(points, r, m) {
    const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
    const geo = new THREE.TubeGeometry(curve, 24, r, 10, false);
    const pos = geo.attributes.position,
      n = 25,
      ring = 11;
    for (let i = 0; i < n; i++) {
      const k = 1 - (i / (n - 1)) * 0.85,
        c = curve.getPoint(i / (n - 1));
      for (let j = 0; j < ring; j++) {
        const v = i * ring + j;
        pos.setXYZ(v, c.x + (pos.getX(v) - c.x) * k, c.y + (pos.getY(v) - c.y) * k, c.z + (pos.getZ(v) - c.z) * k);
      }
    }
    geo.computeVertexNormals();
    const o = new THREE.Mesh(geo, m);
    o.castShadow = true;
    return o;
  }
  /** Hand-made clay look: a sphere with low-frequency bumps baked into its vertices. */
  function lumpy(seed, amount = 0.04) {
    const g = new THREE.SphereGeometry(1, 48, 32),
      p = g.attributes.position;
    for (let i = 0; i < p.count; i++) {
      const x = p.getX(i),
        y = p.getY(i),
        z = p.getZ(i);
      const d = 1 + amount * (Math.sin(x * 5 + seed) * Math.sin(y * 4.3 + seed * 2) + 0.5 * Math.sin(z * 7 + seed * 3));
      p.setXYZ(i, x * d, y * d, z * d);
    }
    g.computeVertexNormals();
    return g;
  }

  // ---------- faces: painted on a canvas, wrapped on a cap over the front of the head ----------
  const faceCache = new Map();
  function faceTex(f, closed = false) {
    const key = JSON.stringify(f) + closed;
    if (!faceCache.has(key)) faceCache.set(key, paintFace(f, closed));
    return faceCache.get(key);
  }
  function paintFace(f, closed) {
    const W = 512,
      H = 384,
      cv = document.createElement("canvas");
    cv.width = W;
    cv.height = H;
    const c = cv.getContext("2d");
    const ey = (f.eyeY ?? 0.52) * H,
      gap = (f.gap ?? 0.17) * W,
      es = (f.size ?? 1) * 46;
    if (f.blush !== false)
      for (const s of [-1, 1]) {
        const bx = W / 2 + s * (gap + es * 0.9),
          by = ey + es * 1.25,
          g = c.createRadialGradient(bx, by, 2, bx, by, es * 0.9);
        g.addColorStop(0, f.blushColor ?? "rgba(255,120,150,.75)");
        g.addColorStop(1, "rgba(255,120,150,0)");
        c.fillStyle = g;
        c.fillRect(bx - es, by - es, es * 2, es * 2);
        if (f.blushLines) {
          c.strokeStyle = "rgba(230,90,120,.8)";
          c.lineWidth = 3;
          for (let k = -1; k <= 1; k++) {
            c.beginPath();
            c.moveTo(bx + k * 12 - 4, by + 6);
            c.lineTo(bx + k * 12 + 4, by - 6);
            c.stroke();
          }
        }
      }
    for (const s of [-1, 1]) {
      const x = W / 2 + s * gap;
      if (closed) {
        c.strokeStyle = "#2a1620";
        c.lineWidth = 7;
        c.lineCap = "round";
        c.beginPath();
        c.arc(x, ey - es * 0.1, es * 0.75, 0.15 * Math.PI, 0.85 * Math.PI);
        c.stroke();
        continue;
      }
      if (f.eye === "bean") {
        c.fillStyle = "#fff";
        c.beginPath();
        c.ellipse(x, ey, es * 0.95, es * 0.95, 0, 0, 7);
        c.fill();
        c.fillStyle = "#111";
        c.beginPath();
        c.arc(x + s * 4, ey + 4, es * 0.32, 0, 7);
        c.fill();
        continue;
      }
      if (f.eye === "dot" || f.eye === "button") {
        const rx = es * (f.eye === "button" ? 0.55 : 0.42),
          ry = es * (f.eye === "button" ? 0.6 : 0.62);
        c.fillStyle = "#1a1016";
        c.beginPath();
        c.ellipse(x, ey, rx, ry, 0, 0, 7);
        c.fill();
        c.fillStyle = "#fff";
        c.beginPath();
        c.ellipse(x - rx * 0.35, ey - ry * 0.4, rx * 0.32, ry * 0.28, 0, 0, 7);
        c.fill();
        if (f.eye === "button") {
          c.beginPath();
          c.arc(x + rx * 0.35, ey + ry * 0.35, rx * 0.14, 0, 7);
          c.fill();
        }
        continue;
      }
      // anime / star: dark rim, iris gradient (dark top, light bottom), pupil, layered highlights, lid and lashes
      const rx = es * 0.78,
        ry = es * 1.05;
      c.fillStyle = "#1b1020";
      c.beginPath();
      c.ellipse(x, ey, rx, ry, 0, 0, 7);
      c.fill();
      const g = c.createLinearGradient(0, ey - ry, 0, ey + ry);
      g.addColorStop(0, f.iris2 ?? "#2a1a5a");
      g.addColorStop(0.55, f.iris ?? "#7c5cff");
      g.addColorStop(1, f.iris3 ?? "#d8c8ff");
      c.fillStyle = g;
      c.beginPath();
      c.ellipse(x, ey + 3, rx * 0.84, ry * 0.88, 0, 0, 7);
      c.fill();
      c.fillStyle = "rgba(20,8,30,.85)";
      c.beginPath();
      c.ellipse(x, ey + 2, rx * 0.36, ry * 0.42, 0, 0, 7);
      c.fill();
      c.fillStyle = "#fff";
      c.beginPath();
      c.ellipse(x - rx * 0.32, ey - ry * 0.38, rx * 0.34, ry * 0.26, -0.4, 0, 7);
      c.fill();
      c.beginPath();
      c.arc(x + rx * 0.36, ey + ry * 0.42, rx * 0.13, 0, 7);
      c.fill();
      c.fillStyle = "rgba(255,255,255,.55)";
      c.beginPath();
      c.arc(x + rx * 0.05, ey - ry * 0.05, rx * 0.08, 0, 7);
      c.fill();
      if (f.eye === "star") {
        c.fillStyle = "#fff";
        c.beginPath();
        const sx = x - rx * 0.3,
          sy = ey - ry * 0.35,
          R = rx * 0.38,
          r2 = R * 0.3;
        for (let k = 0; k < 8; k++) {
          const a = (k * Math.PI) / 4 - Math.PI / 2,
            rr = k % 2 ? r2 : R;
          c.lineTo(sx + Math.cos(a) * rr, sy + Math.sin(a) * rr);
        }
        c.fill();
      }
      if (f.lashes) {
        c.strokeStyle = "#1b1020";
        c.lineCap = "round";
        c.lineWidth = 9;
        c.beginPath();
        c.ellipse(x, ey + 4, rx * 1.05, ry * 1.02, 0, 1.12 * Math.PI, 1.88 * Math.PI);
        c.stroke();
        c.lineWidth = 5;
        for (let k = 0; k < f.lashes; k++) {
          const a = (s > 0 ? 1.8 : 1.2) * Math.PI + s * k * 0.13;
          const bx = x + Math.cos(a) * rx * 1.05,
            by = ey + 4 + Math.sin(a) * ry;
          c.beginPath();
          c.moveTo(bx, by);
          c.lineTo(bx + s * 14, by - 10 - k * 2);
          c.stroke();
        }
      }
    }
    if (f.brows) {
      c.strokeStyle = "#3a2420";
      c.lineWidth = 6;
      c.lineCap = "round";
      for (const s of [-1, 1]) {
        c.beginPath();
        c.moveTo(W / 2 + s * (gap - es * 0.5), ey - es * 1.55);
        c.lineTo(W / 2 + s * (gap + es * 0.4), ey - es * 1.7);
        c.stroke();
      }
    }
    // mouth
    const my = ey + es * 1.35;
    c.strokeStyle = "#3a1a24";
    c.fillStyle = "#c2405a";
    c.lineWidth = 5;
    c.lineCap = "round";
    c.lineJoin = "round";
    switch (f.mouth) {
      case "w":
        c.beginPath();
        c.moveTo(W / 2 - 18, my - 4);
        c.quadraticCurveTo(W / 2 - 9, my + 8, W / 2, my - 2);
        c.quadraticCurveTo(W / 2 + 9, my + 8, W / 2 + 18, my - 4);
        c.stroke();
        break;
      case "open":
        c.beginPath();
        c.moveTo(W / 2 - 16, my - 6);
        c.quadraticCurveTo(W / 2, my + 22, W / 2 + 16, my - 6);
        c.closePath();
        c.fill();
        c.stroke();
        c.fillStyle = "#ff8fa8";
        c.beginPath();
        c.ellipse(W / 2, my + 6, 7, 4, 0, 0, 7);
        c.fill();
        break;
      case "teeth":
        c.fillStyle = "#2a1018";
        c.beginPath();
        c.moveTo(W / 2 - 34, my - 8);
        c.quadraticCurveTo(W / 2, my + 26, W / 2 + 34, my - 8);
        c.closePath();
        c.fill();
        c.fillStyle = "#fff";
        for (let k = -3; k <= 3; k++) {
          c.beginPath();
          c.moveTo(W / 2 + k * 9 - 4, my - 6 + Math.abs(k) * 1.5);
          c.lineTo(W / 2 + k * 9 + 4, my - 6 + Math.abs(k) * 1.5);
          c.lineTo(W / 2 + k * 9, my + 3 + Math.abs(k));
          c.fill();
        }
        break;
      case "o":
        c.beginPath();
        c.ellipse(W / 2, my, 7, 9, 0, 0, 7);
        c.fill();
        c.stroke();
        break;
      case "cat":
        c.beginPath();
        c.moveTo(W / 2 - 16, my);
        c.quadraticCurveTo(W / 2 - 8, my + 9, W / 2, my);
        c.quadraticCurveTo(W / 2 + 8, my + 9, W / 2 + 16, my);
        c.stroke();
        c.fillStyle = "#3a1a24";
        c.beginPath();
        c.moveTo(W / 2 - 6, my - 12);
        c.lineTo(W / 2 + 6, my - 12);
        c.lineTo(W / 2, my - 5);
        c.fill();
        break;
      case "none":
        break;
      default:
        c.beginPath();
        c.arc(W / 2, my - 8, 12, 0.2 * Math.PI, 0.8 * Math.PI);
        c.stroke();
    }
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  }
  /** Adds a face cap to `head` (a unit sphere scaled by `r`) and returns a blink toggle. */
  function face(head, r, f) {
    const open = faceTex(f),
      shut = faceTex(f, true);
    const geo = new THREE.SphereGeometry(1.004, 48, 32, Math.PI / 2 - 0.95, 1.9, 0.82, 1.45);
    const m = new THREE.MeshBasicMaterial({ map: open, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    const cap = new THREE.Mesh(geo, m);
    cap.scale.set(...(Array.isArray(r) ? r : [r, r, r]));
    cap.renderOrder = 2;
    head.add(cap);
    return (closed) => {
      m.map = closed ? shut : open;
    };
  }

  // ---------- body parts ----------
  const SKIN = 0xffe3d6;
  function arms(body, m, y, x, len = 0.13, hand = null) {
    return [-1, 1].map((s) => {
      const a = new THREE.Group();
      a.position.set(s * x, y, 0);
      a.add(M(G.cap, m, [0, -len, 0], [0.065, len, 0.065]));
      a.add(M(G.sph, hand ?? m, [0, -len * 2 - 0.04, 0], 0.07));
      a.rotation.z = s * 0.35;
      body.add(a);
      return a;
    });
  }
  function bubble() {
    const cv = document.createElement("canvas");
    cv.width = 120;
    cv.height = 110;
    const c = cv.getContext("2d");
    c.fillStyle = "#fff";
    c.strokeStyle = "#1a1020";
    c.lineWidth = 6;
    c.beginPath();
    c.roundRect(8, 6, 104, 74, 26);
    c.moveTo(42, 78);
    c.lineTo(54, 102);
    c.lineTo(66, 78);
    c.fill();
    c.stroke();
    c.fillRect(44, 72, 20, 10);
    c.fillStyle = "#e08a00";
    c.font = "900 56px Geist, sans-serif";
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.fillText("!", 60, 46);
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthWrite: false }));
    s.scale.set(0.42, 0.38, 1);
    return s;
  }
  function zz() {
    const cv = document.createElement("canvas");
    cv.width = 128;
    cv.height = 64;
    const c = cv.getContext("2d");
    c.fillStyle = "#b9a6ff";
    c.font = "italic 800 44px Geist, sans-serif";
    c.fillText("Zz", 10, 48);
    const t = new THREE.CanvasTexture(cv);
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthWrite: false }));
    s.scale.set(0.4, 0.2, 1);
    return s;
  }

  // ---------- outfits (vmake.ai role types) and emotion marks ----------
  // Oversized, few pieces, one or two signature props, as the article advises. Each is added on top of any style.
  const OUTFITS = {
    none: "Không",
    school: "Học sinh",
    magical: "Phép thuật",
    princess: "Công chúa",
    warrior: "Chiến binh",
    ninja: "Ninja",
    mage: "Pháp sư",
    strawberry: "Dâu tây",
    dragon: "Rồng con",
  };
  function sparkle(color) {
    const o = new THREE.Mesh(new THREE.OctahedronGeometry(0.035), new THREE.MeshBasicMaterial({ color }));
    o.userData.sparkle = true;
    return o;
  }
  function dress(rig, kind) {
    const g = rig.g,
      head = rig.head,
      hr = Math.max(0.3, rig.top - rig.headY - 0.08),
      hand = new THREE.Group();
    hand.position.set(0, -0.3, 0.02);
    rig.arms[1]?.add(hand);
    const add = (parent, ...o) => o.forEach((x) => parent.add(x));
    const gold = mat(0xf5c542, "metal"),
      steel = mat(0xc9d2e0, "metal");
    switch (kind) {
      case "school": {
        add(g, M(G.cone, mat(0x24345e, "matte"), [0, 0.5, 0.06], [0.2, 0.08, 0.16], [Math.PI, 0, 0]));
        for (const s2 of [-1, 1]) add(g, M(G.cone, mat(0xe53956, "glossy"), [s2 * 0.06, 0.46, 0.2], [0.05, 0.1, 0.03], [0, 0, (s2 * Math.PI) / 2]));
        add(g, M(G.rbox, mat(0xe8a23a, "vinyl"), [0, 0.38, -0.24], [0.3, 0.32, 0.14]), M(G.rbox, mat(0xd08a2a, "vinyl"), [0, 0.46, -0.31], [0.26, 0.14, 0.03]));
        break;
      }
      case "magical": {
        for (const s2 of [-1, 1]) add(head, M(G.cone, mat(0xff5aa8, "glossy"), [s2 * 0.15, hr * 0.85, -0.05], [0.12, 0.22, 0.07], [0, 0, (s2 * -Math.PI) / 2]));
        add(head, M(G.sph, mat(0xffd34f, "glossy"), [0, hr * 0.85, -0.05], 0.07));
        add(
          hand,
          M(G.cyl, mat(0xffffff, "glossy"), [0, 0.12, 0], [0.015, 0.3, 0.015]),
          M(new THREE.OctahedronGeometry(0.08), mat(0xffd34f, "glossy", { emissive: 0xffa000, emissiveIntensity: 0.6 }), [0, 0.3, 0]),
        );
        for (let k = 0; k < 6; k++) {
          const sp = sparkle([0xffd34f, 0xff9ad5, 0x9ad8ff][k % 3]);
          sp.position.set(Math.cos(k) * 0.55, 0.4 + (k % 3) * 0.35, Math.sin(k) * 0.3);
          g.add(sp);
        }
        break;
      }
      case "princess": {
        for (let k = -2; k <= 2; k++) add(head, M(G.cone, gold, [k * 0.08, hr * 0.92 + 0.06 - Math.abs(k) * 0.02, 0.05], [0.04, 0.16, 0.04]));
        add(head, M(G.cyl, gold, [0, hr * 0.88, 0.05], [0.22, 0.05, 0.22]), M(G.sph, mat(0xff4f7a, "glossy"), [0, hr * 0.9 + 0.02, 0.27], 0.035));
        add(g, M(G.cone, mat(0xffd6ec, "vinyl"), [0, 0.2, 0], [0.34, 0.4, 0.34]));
        add(hand, M(G.cyl, gold, [0, 0.12, 0], [0.015, 0.28, 0.015]), M(G.sph, mat(0xb0e0ff, "glossy"), [0, 0.28, 0], 0.05));
        break;
      }
      case "warrior": {
        add(g, M(G.cone, mat(0xc0392b, "matte", { side: THREE.DoubleSide }), [0, 0.32, -0.12], [0.32, 0.5, 0.2], [0.18, 0, 0]));
        for (const s2 of [-1, 1]) add(g, M(G.sph, steel, [s2 * 0.2, 0.5, 0], [0.1, 0.07, 0.1]));
        add(g, M(G.cyl, steel, [0, 0.36, 0], [0.22, 0.18, 0.2]));
        add(
          hand,
          M(G.box, steel, [0, 0.2, 0], [0.04, 0.36, 0.015]),
          M(G.box, gold, [0, 0.03, 0], [0.14, 0.03, 0.03]),
          M(G.cyl, mat(0x5a3a20, "matte"), [0, -0.03, 0], [0.018, 0.08, 0.018]),
        );
        break;
      }
      case "ninja": {
        add(head, M(G.tor, mat(0x2b2b3a, "matte"), [0, hr * 0.45, 0], [hr * 0.98, hr * 0.98, 0.25], [Math.PI / 2 - 0.15, 0, 0]));
        add(head, M(G.box, steel, [0, hr * 0.52, hr * 0.9], [0.14, 0.07, 0.01], [-0.3, 0, 0]));
        for (const s2 of [-1, 1])
          add(
            head,
            strand(
              [
                [0, hr * 0.45, -hr * 0.95],
                [s2 * 0.12, hr * 0.3, -hr * 1.3],
                [s2 * 0.2, hr * 0.15, -hr * 1.5],
              ],
              0.03,
              mat(0x2b2b3a, "matte"),
            ),
          );
        add(
          g,
          M(G.tor, mat(0xd63a3a, "matte"), [0, 0.54, 0], [0.16, 0.16, 0.6], [Math.PI / 2, 0, 0]),
          strand(
            [
              [0.1, 0.54, -0.1],
              [0.3, 0.5, -0.3],
              [0.5, 0.6, -0.4],
            ],
            0.05,
            mat(0xd63a3a, "matte"),
          ),
        );
        break;
      }
      case "mage": {
        add(head, M(G.cyl, mat(0x3b2a7a, "matte"), [0, hr * 0.78, 0], [0.55, 0.03, 0.55], [-0.12, 0, 0]));
        add(head, M(G.cone, mat(0x3b2a7a, "matte"), [0.02, hr * 0.78 + 0.32, -0.05], [0.26, 0.62, 0.26], [-0.3, 0, 0.18]));
        add(head, M(G.cyl, gold, [0, hr * 0.8 + 0.04, 0], [0.27, 0.05, 0.27], [-0.12, 0, 0]));
        add(g, M(G.cone, mat(0x3b2a7a, "matte"), [0, 0.22, 0], [0.32, 0.46, 0.32]));
        add(
          hand,
          M(G.cyl, mat(0x7a4a2a, "matte"), [0, 0.15, 0], [0.02, 0.62, 0.02]),
          M(G.sph, mat(0x7ad8ff, "glossy", { emissive: 0x2a8ac0, emissiveIntensity: 0.8 }), [0, 0.5, 0], 0.07),
        );
        break;
      }
      case "strawberry": {
        const hat = new THREE.Group();
        hat.position.set(0, hr * 0.7, 0);
        head.add(hat);
        hat.add(M(G.sph, mat(0xe8304a, "glossy"), [0, 0.04, 0], [hr * 1.05, hr * 0.55, hr * 1.02]));
        for (let k = 0; k < 14; k++) {
          const a = k * 2.4,
            y = 0.04 + Math.sin(k * 1.7) * hr * 0.3;
          hat.add(M(G.sph, mat(0xfff1a8, "glossy"), [Math.cos(a) * hr * 0.98, y, Math.sin(a) * hr * 0.98], 0.018));
        }
        for (let k = 0; k < 5; k++)
          hat.add(
            M(
              G.cone,
              mat(0x3fae4a, "matte"),
              [Math.cos(k * 1.26) * 0.06, hr * 0.5, Math.sin(k * 1.26) * 0.06],
              [0.05, 0.12, 0.02],
              [Math.sin(k * 1.26) * 1.2, 0, -Math.cos(k * 1.26) * 1.2],
            ),
          );
        add(g, M(G.cone, mat(0xffc2d0, "vinyl"), [0, 0.2, 0], [0.3, 0.36, 0.3]));
        break;
      }
      case "dragon": {
        for (const s2 of [-1, 1]) add(head, M(G.cone, mat(0xffe08a, "glossy"), [s2 * hr * 0.42, hr * 0.85, -0.04], [0.05, 0.15, 0.05], [-0.3, 0, s2 * -0.35]));
        const wing = new THREE.Shape();
        wing.moveTo(0, 0);
        wing.quadraticCurveTo(0.2, 0.32, 0.42, 0.26);
        wing.lineTo(0.34, 0.14);
        wing.lineTo(0.38, 0.04);
        wing.lineTo(0.26, 0.02);
        wing.lineTo(0.24, -0.08);
        wing.quadraticCurveTo(0.1, -0.04, 0, 0);
        for (const s2 of [-1, 1]) {
          const w = new THREE.Mesh(new THREE.ShapeGeometry(wing, 12), mat(0x4fc08a, "vinyl", { side: THREE.DoubleSide }));
          w.scale.set(s2, 1, 1);
          w.position.set(s2 * 0.08, 0.48, -0.18);
          w.rotation.y = s2 * -0.6;
          w.castShadow = true;
          g.add(w);
        }
        add(
          g,
          strand(
            [
              [0, 0.18, -0.2],
              [0, 0.08, -0.42],
              [0.15, 0.12, -0.58],
              [0.26, 0.26, -0.55],
            ],
            0.07,
            mat(0x4fc08a, "vinyl"),
          ),
        );
        break;
      }
    }
  }
  function markSprite(draw, w = 0.22) {
    const cv = document.createElement("canvas");
    cv.width = cv.height = 96;
    draw(cv.getContext("2d"));
    const t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: t, depthWrite: false }));
    sp.scale.set(w, w, 1);
    return sp;
  }
  // Manga marks: a sweat drop while busy, an anger mark and tears when stuck.
  const sweat = () =>
    markSprite((c) => {
      c.fillStyle = "#8fd3ff";
      c.strokeStyle = "#2a6a9a";
      c.lineWidth = 5;
      c.beginPath();
      c.moveTo(48, 10);
      c.bezierCurveTo(80, 50, 76, 86, 48, 86);
      c.bezierCurveTo(20, 86, 16, 50, 48, 10);
      c.fill();
      c.stroke();
      c.fillStyle = "#fff";
      c.beginPath();
      c.ellipse(38, 58, 6, 10, 0.3, 0, 7);
      c.fill();
    });
  const anger = () =>
    markSprite((c) => {
      c.strokeStyle = "#ff3a4a";
      c.lineWidth = 10;
      c.lineCap = "round";
      for (const [dx, dy] of [
        [-1, -1],
        [1, -1],
        [1, 1],
        [-1, 1],
      ]) {
        const m = Math.atan2(-dy, -dx);
        c.beginPath();
        c.arc(48 + dx * 30, 48 + dy * 30, 22, m - 0.75, m + 0.75);
        c.stroke();
      }
    });
  const tears = () =>
    markSprite((c) => {
      c.fillStyle = "#8fd3ff";
      for (const x of [22, 74]) {
        c.beginPath();
        c.moveTo(x, 20);
        c.bezierCurveTo(x + 14, 50, x + 12, 80, x, 84);
        c.bezierCurveTo(x - 12, 80, x - 14, 50, x, 20);
        c.fill();
      }
    }, 0.34);

  // ---------- the twelve styles ----------
  // Each build returns { head, body, arms, blink, top } where `top` is the head's top in y, for the bubble.
  const STYLES = [
    {
      name: "Pastel clay",
      ratio: "1.1 : 1",
      fin: "clay",
      tags: ["clay mờ", "tay mitten", "pastel"],
      desc: "Đầu tròn to, thân trụ ngắn, tay hình găng. Bề mặt đất sét mịn, màu phấn. Kiểu phổ biến nhất trên Dribbble và Pixabay.",
      bg: 0xf6d6e4,
      build(g) {
        const body = new THREE.Group();
        g.add(body);
        body.add(M(G.cap, mat(0x9ad0ff, "clay"), [0, 0.32, 0], [0.24, 0.12, 0.22]));
        body.add(M(G.sph, mat(0xffffff, "clay"), [0, 0.5, 0.05], [0.18, 0.06, 0.16]));
        for (const s of [-1, 1]) body.add(M(G.sph, mat(0xffc6d9, "clay"), [s * 0.1, 0.05, 0.03], [0.09, 0.06, 0.12]));
        const a = arms(body, mat(0x9ad0ff, "clay"), 0.46, 0.24, 0.08, mat(SKIN, "clay"));
        const head = new THREE.Group();
        head.position.y = 0.92;
        g.add(head);
        head.add(M(G.sph, mat(SKIN, "clay"), [0, 0, 0], [0.42, 0.39, 0.4]));
        head.add(M(G.hair, mat(0xffb3c7, "clay"), [0, 0.03, -0.02], [0.45, 0.45, 0.44], [-0.4, 0, 0]));
        head.add(M(G.sph, mat(0xffb3c7, "clay"), [0, -0.05, -0.12], [0.43, 0.38, 0.34]));
        for (const s of [-1, 1]) head.add(M(G.sph, mat(0xffb3c7, "clay"), [s * 0.3, 0.32, -0.05], 0.13));
        head.add(M(G.cyl, mat(0xfff2a8, "clay"), [0.18, 0.42, 0.08], [0.06, 0.03, 0.06], [0.3, 0, -0.4]));
        return {
          head,
          body,
          arms: a,
          blink: face(head, [0.42, 0.39, 0.4], { eye: "anime", iris: "#5ab0ff", iris2: "#1a3a7a", iris3: "#c8ecff", size: 1.15, mouth: "w" }),
          top: 1.4,
        };
      },
    },
    {
      name: "Vinyl blind-box",
      ratio: "1.2 : 1",
      fin: "vinyl",
      tags: ["vinyl bóng", "tai dài", "cười răng"],
      desc: "Phong cách đồ chơi designer dạng hộp mù: tai dài, nụ cười lộ răng tinh nghịch, bề mặt vinyl bóng có lớp clearcoat.",
      bg: 0xd9e4f2,
      build(g) {
        const body = new THREE.Group();
        g.add(body);
        const fur = mat(0xc8b29a, "vinyl"),
          suit = mat(0xf2efe8, "vinyl");
        body.add(M(G.cap, suit, [0, 0.3, 0], [0.2, 0.12, 0.18]));
        for (const s of [-1, 1]) body.add(M(G.cap, fur, [s * 0.09, 0.06, 0], [0.07, 0.04, 0.07]));
        const a = arms(body, fur, 0.44, 0.21, 0.08);
        const head = new THREE.Group();
        head.position.y = 0.88;
        g.add(head);
        head.add(M(G.sph, fur, [0, 0, 0], [0.42, 0.4, 0.38]));
        head.add(M(G.sph, mat(0xf6e8dc, "vinyl"), [0, -0.05, 0.06], [0.33, 0.3, 0.33]));
        for (const s of [-1, 1]) {
          const e = M(G.cap, fur, [s * 0.16, 0.48, -0.02], [0.08, 0.2, 0.06], [0, 0, s * -0.18]);
          head.add(e);
          e.add(M(G.cap, mat(0xffb6c1, "vinyl"), [0, 0, 0.5], [0.55, 0.8, 0.3]));
        }
        const plate = new THREE.Group();
        plate.position.set(0, -0.05, 0.06);
        head.add(plate); // the face sits on the cream face plate
        return { head, body, arms: a, blink: face(plate, [0.335, 0.305, 0.335], { eye: "dot", size: 0.95, gap: 0.2, mouth: "teeth", blush: false }), top: 1.6 };
      },
    },
    {
      name: "Nendoroid",
      ratio: "1.3 : 1",
      fin: "skin",
      tags: ["đầu cực to", "mắt sao", "tóc khối"],
      desc: "Đầu gần gấp rưỡi thân, mắt anime lớn có highlight hình sao, tóc chia khối rõ, ahoge dựng trên đỉnh, viền đen nhẹ.",
      bg: 0xdfe7ff,
      build(g) {
        const body = new THREE.Group();
        g.add(body);
        const hair = mat(0x2a2f4a, "skin"),
          uni = mat(0x2d3a6e, "skin");
        body.add(M(G.cone, uni, [0, 0.24, 0], [0.22, 0.36, 0.22], [0, 0, 0], 0.05));
        body.add(M(G.cone, mat(0xffffff, "skin"), [0, 0.36, 0.07], [0.08, 0.12, 0.04], [Math.PI, 0, 0]));
        body.add(M(G.box, mat(0xd6304a, "skin"), [0, 0.38, 0.13], [0.07, 0.04, 0.02]));
        const a = arms(body, uni, 0.38, 0.17, 0.07, mat(SKIN, "skin"));
        const head = new THREE.Group();
        head.position.y = 0.84;
        g.add(head);
        head.add(M(G.sph, mat(SKIN, "skin"), [0, 0, 0], [0.46, 0.42, 0.42], [0, 0, 0], 0.025));
        head.add(M(G.hair, hair, [0, 0.03, -0.02], [0.5, 0.5, 0.48], [-0.42, 0, 0], 0.025));
        head.add(M(G.sph, hair, [0, -0.08, -0.14], [0.48, 0.42, 0.36], [0, 0, 0], 0.025));
        for (let k = -2; k <= 2; k++) head.add(M(G.cone, hair, [k * 0.1, 0.18, 0.33], [0.08, 0.2, 0.06], [-2.6, 0, k * 0.15], 0.06));
        for (const s of [-1, 1]) head.add(M(G.cap, hair, [s * 0.42, -0.2, 0.02], [0.08, 0.18, 0.07], [0, 0, s * 0.15], 0.06));
        head.add(
          strand(
            [
              [0, 0.42, 0],
              [0.03, 0.58, 0.04],
              [0.12, 0.66, 0.02],
              [0.18, 0.6, -0.02],
            ],
            0.035,
            hair,
          ),
        );
        return {
          head,
          body,
          arms: a,
          blink: face(head, [0.46, 0.42, 0.42], {
            eye: "star",
            iris: "#ff5a7a",
            iris2: "#5a0a2a",
            iris3: "#ffd0dc",
            lashes: 2,
            size: 1.2,
            gap: 0.18,
            mouth: "open",
            blushLines: true,
          }),
          top: 1.5,
        };
      },
    },
    {
      name: "Anime fantasy",
      ratio: "1.2 : 1",
      fin: "skin",
      tags: ["twin tail", "mắt nhiều lớp", "áo choàng"],
      desc: "Chibi anime cổ điển: mắt gradient nhiều lớp highlight và mi cong, tóc hai bím dài, áo choàng và nơ, viền mảnh.",
      bg: 0xeadcff,
      build(g) {
        const body = new THREE.Group();
        g.add(body);
        const hair = mat(0x9fe3ff, "skin"),
          dress = mat(0x2a2050, "skin");
        body.add(M(G.cone, dress, [0, 0.27, 0], [0.26, 0.42, 0.26], [0, 0, 0], 0.04));
        body.add(M(G.tor, mat(0xffffff, "skin"), [0, 0.08, 0], [0.26, 0.26, 0.4], [Math.PI / 2, 0, 0]));
        body.add(M(G.cone, mat(0x6a3cff, "skin", { side: THREE.DoubleSide }), [0, 0.3, -0.07], [0.3, 0.46, 0.24], [0.15, 0, 0]));
        for (const s of [-1, 1]) body.add(M(G.cone, mat(0xff5a9a, "skin"), [s * 0.07, 0.45, 0.13], [0.05, 0.1, 0.03], [0, 0, (s * Math.PI) / 2]));
        const a = arms(body, dress, 0.42, 0.19, 0.08, mat(SKIN, "skin"));
        const head = new THREE.Group();
        head.position.y = 0.88;
        head.rotation.z = 0.08;
        g.add(head);
        head.add(M(G.sph, mat(SKIN, "skin"), [0, 0, 0], [0.42, 0.39, 0.39], [0, 0, 0], 0.025));
        head.add(M(G.hair, hair, [0, 0.03, -0.02], [0.46, 0.46, 0.45], [-0.38, 0, 0], 0.025));
        head.add(M(G.sph, hair, [0, -0.06, -0.13], [0.44, 0.38, 0.34], [0, 0, 0], 0.025));
        for (let k = -3; k <= 3; k++) head.add(M(G.cone, hair, [k * 0.075, 0.16, 0.31], [0.06, 0.2, 0.05], [-2.55, 0, k * 0.12], 0.06));
        for (const s of [-1, 1]) {
          head.add(M(G.sph, mat(0xff5a9a, "skin"), [s * 0.36, 0.22, -0.08], 0.07));
          head.add(
            strand(
              [
                [s * 0.4, 0.2, -0.1],
                [s * 0.62, 0.0, -0.15],
                [s * 0.6, -0.4, -0.1],
                [s * 0.5, -0.7, -0.05],
              ],
              0.1,
              hair,
            ),
          );
        }
        return {
          head,
          body,
          arms: a,
          blink: face(head, [0.42, 0.39, 0.39], { eye: "anime", iris: "#3fd0c0", iris2: "#0a3a4a", iris3: "#c8fff4", lashes: 3, size: 1.12, mouth: "smile" }),
          top: 1.45,
        };
      },
    },
    {
      name: "Jelly bean",
      ratio: "1 : 0.8",
      fin: "matte",
      tags: ["thân hạt đậu", "mắt tròn trắng", "màu đặc"],
      desc: "Một khối hạt đậu liền, mắt trắng tròn đồng tử nhỏ không highlight, tay chân ngắn. Đọc rõ ở kích thước nhỏ, hợp làm subagent.",
      bg: 0xfff0b8,
      build(g) {
        const body = new THREE.Group();
        g.add(body);
        const m = mat(0xff6a8a, "glossy");
        body.add(M(G.cap, m, [0, 0.5, 0], [0.3, 0.26, 0.27]));
        for (const s of [-1, 1]) body.add(M(G.cap, m, [s * 0.12, 0.08, 0], [0.08, 0.06, 0.08]));
        const a = arms(body, m, 0.5, 0.3, 0.06);
        const head = new THREE.Group();
        head.position.y = 0.66;
        g.add(head);
        head.add(M(G.cyl, mat(0x2a2a2a, "matte"), [0, 0.24, 0], [0.12, 0.03, 0.12]));
        head.add(M(G.cyl, mat(0x2a2a2a, "matte"), [0, 0.31, 0], [0.08, 0.12, 0.08]));
        return {
          head,
          body,
          arms: a,
          blink: face(head, [0.305, 0.3, 0.29], { eye: "bean", size: 0.85, gap: 0.14, eyeY: 0.42, mouth: "smile", blush: false }),
          top: 1.2,
        };
      },
    },
    {
      name: "Plush animal",
      ratio: "1.4 : 1",
      fin: "plush",
      tags: ["vải nhung", "mắt nút", "nơ"],
      desc: "Thú bông kiểu nhân vật dễ thương Nhật: đầu bầu dục rất to, mắt nút đen hai chấm sáng, mũi nhỏ, nơ trên tai, chất vải có sheen.",
      bg: 0xffe2ec,
      build(g) {
        const body = new THREE.Group();
        g.add(body);
        const fur = mat(0xffffff, "plush");
        body.add(M(G.sph, fur, [0, 0.27, 0], [0.24, 0.26, 0.22]));
        for (const s of [-1, 1]) body.add(M(G.sph, fur, [s * 0.1, 0.04, 0.06], [0.08, 0.05, 0.1]));
        body.add(M(G.sph, mat(0xff9ab8, "plush"), [0, 0.3, 0.18], [0.1, 0.1, 0.05]));
        const a = arms(body, fur, 0.38, 0.2, 0.06);
        const head = new THREE.Group();
        head.position.y = 0.8;
        g.add(head);
        head.add(M(G.sph, fur, [0, 0, 0], [0.5, 0.4, 0.42]));
        for (const s of [-1, 1]) head.add(M(G.sph, fur, [s * 0.3, 0.32, 0], [0.13, 0.14, 0.09]));
        for (const s of [-1, 1]) head.add(M(G.cone, mat(0xff4f7a, "plush"), [0.28 + s * 0.09, 0.42, 0.06], [0.08, 0.14, 0.05], [0, 0, (s * Math.PI) / 2]));
        head.add(M(G.sph, mat(0xffd34f, "plush"), [0, -0.08, 0.41], [0.05, 0.035, 0.03]));
        return { head, body, arms: a, blink: face(head, [0.5, 0.4, 0.42], { eye: "button", size: 0.75, gap: 0.2, mouth: "none" }), top: 1.3 };
      },
    },
    {
      name: "Avatar 3D",
      ratio: "1 : 1.1",
      fin: "skin",
      tags: ["kiểu emoji avatar", "hoodie", "da bóng nhẹ"],
      desc: "Avatar 3D kiểu emoji: đầu cầu tỉ lệ cân, tóc phủ đầy, mắt đơn giản, áo hoodie. Gần người thật nhất, dễ đọc với người dùng phổ thông.",
      bg: 0xd6f0e4,
      build(g) {
        const body = new THREE.Group();
        g.add(body);
        const hood = mat(0x3fb27f, "matte");
        body.add(M(G.cap, hood, [0, 0.36, 0], [0.24, 0.16, 0.2]));
        body.add(M(G.tor, hood, [0, 0.58, -0.04], [0.18, 0.18, 0.5], [1.3, 0, 0]));
        for (const s of [-1, 1]) {
          body.add(M(G.cyl, mat(0x2a3448, "matte"), [s * 0.1, 0.1, 0], [0.08, 0.2, 0.08]));
          body.add(
            strand(
              [
                [s * 0.06, 0.56, 0.17],
                [s * 0.065, 0.46, 0.2],
                [s * 0.07, 0.38, 0.2],
              ],
              0.012,
              mat(0xffffff, "matte"),
            ),
          );
        }
        const a = arms(body, hood, 0.5, 0.25, 0.1, mat(SKIN, "skin"));
        const head = new THREE.Group();
        head.position.y = 0.98;
        g.add(head);
        head.add(M(G.sph, mat(0xf2c4a4, "skin"), [0, 0, 0], [0.36, 0.38, 0.35]));
        for (const s of [-1, 1]) head.add(M(G.sph, mat(0xf2c4a4, "skin"), [s * 0.35, -0.02, 0], [0.06, 0.08, 0.05]));
        head.add(M(G.hair, mat(0x3a2418, "skin"), [0, 0.06, -0.02], [0.39, 0.4, 0.38], [-0.25, 0, 0]));
        head.add(M(G.sph, mat(0xf2c4a4, "skin"), [0, -0.05, 0.35], [0.05, 0.04, 0.04]));
        return {
          head,
          body,
          arms: a,
          blink: face(head, [0.36, 0.38, 0.35], { eye: "dot", size: 0.8, gap: 0.15, brows: true, mouth: "smile", blush: false }),
          top: 1.45,
        };
      },
    },
    {
      name: "Handmade clay",
      ratio: "1.2 : 1",
      fin: "clay",
      tags: ["nặn tay", "bề mặt gồ", "màu đất"],
      desc: "Như nặn bằng đất sét thật: khối hơi méo, bề mặt gồ ghề, màu đất ấm, mắt chấm đơn giản, mũi bầu.",
      bg: 0xf0e2cc,
      build(g) {
        const body = new THREE.Group();
        g.add(body);
        const clay = mat(0xd9824a, "clay");
        body.add(M(lumpy(1, 0.05), clay, [0, 0.3, 0], [0.24, 0.27, 0.22]));
        for (const s of [-1, 1]) body.add(M(lumpy(2 + s, 0.06), mat(0x7a5a3a, "clay"), [s * 0.1, 0.05, 0.03], [0.08, 0.06, 0.1]));
        const a = arms(body, clay, 0.42, 0.22, 0.07);
        const head = new THREE.Group();
        head.position.y = 0.86;
        head.rotation.z = -0.07;
        g.add(head);
        head.add(M(lumpy(4, 0.035), mat(0xf0c8a0, "clay"), [0, 0, 0], [0.4, 0.37, 0.37]));
        head.add(M(lumpy(5, 0.08), mat(0x5a3a2a, "clay"), [0, 0.15, -0.04], [0.42, 0.3, 0.4]));
        head.add(M(G.sph, mat(0xe8a080, "clay"), [0, -0.06, 0.37], [0.07, 0.055, 0.05]));
        return { head, body, arms: a, blink: face(head, [0.405, 0.375, 0.375], { eye: "dot", size: 0.7, gap: 0.16, eyeY: 0.5, mouth: "smile" }), top: 1.4 };
      },
    },
    {
      name: "Spooky cute",
      ratio: "1.2 : 1",
      fin: "matte",
      tags: ["Halloween", "mũ trùm", "tím đen"],
      desc: "Dễ thương kiểu ma quái: áo choàng trùm đầu dài, sừng nhỏ, đuôi nhọn, đôi cánh dơi tí hon. Tông đen tím kem.",
      bg: 0x2a2140,
      build(g) {
        const body = new THREE.Group();
        g.add(body);
        const cloak = mat(0x2a2236, "matte");
        body.add(M(G.cone, cloak, [0, 0.3, 0], [0.3, 0.6, 0.28]));
        const wing = new THREE.Shape();
        wing.moveTo(0, 0);
        wing.lineTo(0.3, 0.14);
        wing.lineTo(0.28, -0.02);
        wing.lineTo(0.2, 0.03);
        wing.lineTo(0.14, -0.05);
        wing.lineTo(0.07, 0);
        wing.lineTo(0, -0.08);
        for (const s of [-1, 1]) {
          const w = new THREE.Mesh(new THREE.ShapeGeometry(wing), mat(0x5a3a8a, "matte", { side: THREE.DoubleSide }));
          w.scale.set(s, 1, 1);
          w.position.set(s * 0.08, 0.5, -0.2);
          w.rotation.y = s * -0.5;
          body.add(w);
        }
        body.add(
          strand(
            [
              [0, 0.15, -0.22],
              [0, 0.1, -0.4],
              [0.1, 0.2, -0.5],
              [0.14, 0.3, -0.45],
            ],
            0.03,
            cloak,
          ),
        );
        const a = arms(body, cloak, 0.42, 0.24, 0.08, mat(0xfff2e4, "matte"));
        const head = new THREE.Group();
        head.position.y = 0.86;
        g.add(head);
        head.add(M(G.sph, mat(0xfff2e4, "matte"), [0, 0, 0], [0.4, 0.37, 0.37]));
        const hood = M(G.sph, cloak, [0, 0.03, -0.05], [0.47, 0.45, 0.44]);
        head.add(hood);
        hood.material.side = THREE.DoubleSide;
        hood.geometry = new THREE.SphereGeometry(1, 40, 28, Math.PI * 0.85, Math.PI * 1.3);
        for (const s of [-1, 1]) head.add(M(G.cone, mat(0xffe08a, "matte"), [s * 0.17, 0.43, 0.08], [0.05, 0.14, 0.05], [0, 0, s * -0.3]));
        return {
          head,
          body,
          arms: a,
          blink: face(head, [0.4, 0.37, 0.37], { eye: "anime", iris: "#ffb03a", iris2: "#6a2a0a", iris3: "#fff0c0", size: 1.05, mouth: "cat" }),
          top: 1.4,
        };
      },
    },
    {
      name: "Mochi blob",
      ratio: "1 : 0",
      fin: "clay",
      tags: ["một khối", "mặt nhỏ", "hình đồ ăn"],
      desc: "Nhân vật một khối đáy phẳng kiểu bánh mochi hay nắm cơm: không cổ, tay là hai chấm, mặt nhỏ ở giữa. Rất dễ thương khi xếp đông.",
      bg: 0xe4f6dc,
      build(g) {
        const body = new THREE.Group();
        g.add(body);
        const dough = mat(0xfffaf0, "clay");
        const head = new THREE.Group();
        head.position.y = 0.36;
        g.add(head);
        head.add(M(G.sph, dough, [0, 0, 0], [0.5, 0.38, 0.45]));
        head.add(M(G.sph, mat(0xff8fb1, "clay"), [0, -0.18, 0.4], [0.04, 0.04, 0.02]));
        const a = [-1, 1].map((s) => {
          const o = new THREE.Group();
          o.position.set(s * 0.46, 0.22, 0.12);
          o.add(M(G.sph, dough, [0, 0, 0], [0.07, 0.06, 0.07]));
          body.add(o);
          return o;
        });
        return { head, body, arms: a, blink: face(head, [0.5, 0.38, 0.45], { eye: "dot", size: 0.65, gap: 0.12, eyeY: 0.45, mouth: "w" }), top: 0.85 };
      },
    },
    {
      name: "Kemono plush",
      ratio: "1.3 : 1",
      fin: "plush",
      tags: ["tai cáo", "đuôi bông", "nhung"],
      desc: "Người tai thú: tai cáo trong hồng, đuôi to bông xù, má hồng có vạch. Chất nhung mềm, màu cam kem.",
      bg: 0xffe8d0,
      build(g) {
        const body = new THREE.Group();
        g.add(body);
        const fur = mat(0xff9a4a, "plush"),
          cream = mat(0xfff4e4, "plush");
        body.add(M(G.cap, cream, [0, 0.3, 0], [0.2, 0.12, 0.18]));
        body.add(M(G.tor, mat(0xd6304a, "plush"), [0, 0.47, 0], [0.13, 0.13, 0.5], [Math.PI / 2, 0, 0]));
        for (const s of [-1, 1]) body.add(M(G.sph, fur, [s * 0.09, 0.05, 0.03], [0.08, 0.06, 0.1]));
        const tail = M(G.sph, fur, [0.18, 0.28, -0.3], [0.14, 0.28, 0.14], [-0.6, 0, -0.5]);
        tail.add(M(G.sph, cream, [0, 0.75, 0], [0.7, 0.4, 0.7]));
        body.add(tail);
        const a = arms(body, cream, 0.44, 0.2, 0.08, fur);
        const head = new THREE.Group();
        head.position.y = 0.86;
        head.rotation.z = 0.06;
        g.add(head);
        head.add(M(G.sph, mat(SKIN, "plush"), [0, 0, 0], [0.42, 0.39, 0.39]));
        head.add(M(G.hair, fur, [0, 0.03, -0.02], [0.46, 0.46, 0.45], [-0.38, 0, 0]));
        head.add(M(G.sph, fur, [0, -0.08, -0.12], [0.44, 0.36, 0.33]));
        for (const s of [-1, 1]) {
          head.add(M(G.cone, fur, [s * 0.24, 0.42, -0.02], [0.13, 0.26, 0.09], [0, 0, s * -0.3]));
          head.add(M(G.cone, mat(0xffc0cc, "plush"), [s * 0.235, 0.4, 0.04], [0.07, 0.16, 0.03], [0, 0, s * -0.3]));
        }
        return {
          head,
          body,
          arms: a,
          blink: face(head, [0.42, 0.39, 0.39], {
            eye: "anime",
            iris: "#ffcc33",
            iris2: "#7a3a00",
            iris3: "#fff4c0",
            size: 1.05,
            mouth: "cat",
            blushLines: true,
          }),
          top: 1.5,
        };
      },
    },
    {
      name: "Mini robot",
      ratio: "1.1 : 1",
      fin: "glossy",
      tags: ["nhựa bóng", "mắt màn hình", "ăng-ten"],
      desc: "Robot mini nhựa bóng bo góc, mặt là màn hình đen với mắt phát sáng, ăng-ten có bóng đèn. Hợp làm task nền hoặc workflow.",
      bg: 0xdce8f6,
      build(g) {
        const body = new THREE.Group();
        g.add(body);
        const shell = mat(0xf4f6fa, "glossy"),
          acc = mat(0xff7a4a, "glossy");
        body.add(M(G.rbox, shell, [0, 0.32, 0], [0.4, 0.36, 0.3]));
        body.add(M(G.cyl, mat(0x64d2ff, "glossy", { emissive: 0x2a8ac0, emissiveIntensity: 0.6 }), [0, 0.36, 0.155], [0.06, 0.02, 0.06], [Math.PI / 2, 0, 0]));
        for (const s of [-1, 1]) body.add(M(G.rbox, acc, [s * 0.1, 0.07, 0], [0.13, 0.14, 0.18]));
        const a = arms(body, acc, 0.44, 0.26, 0.07, shell);
        const head = new THREE.Group();
        head.position.y = 0.86;
        g.add(head);
        head.add(M(G.rbox, shell, [0, 0, 0], [0.7, 0.56, 0.56]));
        head.add(M(G.rbox, mat(0x101420, "glossy"), [0, -0.01, 0.2], [0.56, 0.38, 0.2]));
        const eyesM = new THREE.MeshBasicMaterial({ color: 0x64d2ff }),
          eyes = new THREE.Group();
        head.add(eyes);
        for (const s of [-1, 1]) eyes.add(M(G.cap, eyesM, [s * 0.12, 0.0, 0.305], [0.04, 0.035, 0.01]));
        const shut = new THREE.Group();
        head.add(shut);
        for (const s of [-1, 1]) shut.add(M(G.box, eyesM, [s * 0.12, -0.01, 0.305], [0.1, 0.02, 0.01]));
        shut.visible = false;
        for (const s of [-1, 1]) head.add(M(G.cyl, acc, [s * 0.36, 0, 0], [0.1, 0.05, 0.1], [0, 0, Math.PI / 2]));
        head.add(M(G.cyl, mat(0x444444, "metal"), [0, 0.36, 0], [0.012, 0.16, 0.012]));
        head.add(M(G.sph, mat(0xff7a4a, "glossy", { emissive: 0xff5a2a, emissiveIntensity: 0.8 }), [0, 0.46, 0], 0.05));
        return {
          head,
          body,
          arms: a,
          blink: (c) => {
            eyes.visible = !c;
            shut.visible = c;
          },
          top: 1.5,
        };
      },
    },
  ];

  /** Outfit for a stable key (an agent name): random-looking but the same every time. */
  function outfitFor(key) {
    const ids = Object.keys(OUTFITS);
    let h = 0;
    for (const ch of key) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    return ids[h % ids.length];
  }
  /** One chibi of style `i` wearing `outfit`, as a rig: { g, head, body, arms, blink(closed), top, headY, tilt }. */
  /** Skin tones and near-whites stay as they are when a chibi is recoloured. */
  const KEEP = new Set([0xffe3d6, 0xf2c4a4, 0xf0c8a0, 0xfff2e4, 0xfff4e4, 0xfffaf0, 0xffffff, 0xf6e8dc, 0xf6e4e9, 0xffe8d0]);
  /** Shifts the hue of every coloured part (hair, clothes, outfit) by `hue` turns, so each agent gets its own colours. */
  function reskin(g, hue) {
    const hsl = {};
    g.traverse((o) => {
      const m = o.isMesh && o.material;
      if (!m || m === INK || m.map || !m.color || KEEP.has(m.color.getHex())) return;
      m.color.getHSL(hsl);
      if (hsl.s < 0.18) return;
      m.color.setHSL((hsl.h + hue) % 1, hsl.s, hsl.l);
    });
  }
  /** One chibi of style `i` wearing `outfit`, recoloured by `hue` (0 to 1, 0 keeps the style's own colours), as a rig:
   * { g, head, body, arms, blink(closed), top, headY, tilt }. */
  function makeChibi(i, outfit = "none", hue = 0) {
    const g = new THREE.Group(),
      rig = STYLES[i].build(g);
    Object.assign(rig, { g, headY: rig.head.position.y, tilt: rig.head.rotation.z });
    dress(rig, outfit);
    if (hue) reskin(g, hue);
    return rig;
  }
  /** A stable 0..1 number from a key, for picking skins. */
  function hashOf(key) {
    let h = 2166136261;
    for (const ch of key) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0;
    return h / 4294967296;
  }
  return { setHigh, G, INK, STYLES, OUTFITS, dress, sweat, anger, tears, bubble, zz, outfitFor, makeChibi, hashOf };
}
