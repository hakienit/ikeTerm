import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
/**
 * What stands before a Vietnamese shophouse (user, 2026-11-24: the street at eye level as real as it can be made): for
 * each of the sixteen trades of city.js's shopfront strip a kit of solid things, one merged geometry a bay, all on one
 * drawn atlas: the party wall's pilaster, the doorstep, a striped awning on rods, the light-box sign that sticks out
 * over the pavement, and the trade's goods (drinks fridges, an ice-cream freezer, snack racks, crates, low tables and
 * stools, a bánh mì cart, tyres, pot plants, a menu board, the flag). Also the street's own: a no-parking sign on its
 * banded post, an electrical cabinet, a kerb stone; and the riverside walk's: a stone bench, a planter of flowers, a
 * coconut palm.
 * ponytail: everything here is drawn in code, not scanned; nothing glows by night; the player walks through the goods.
 * The kit's frame: the origin on the wall's line at the bay's middle, +x along the wall, +z out over the pavement.
 */
const AW = 2048,
  AH = 1024;
/** Where each picture lies on the atlas: [x, y, w, h] in pixels. */
const CELL = {
  sign: (i) => [i * 128, 0, 128, 256],
  fridgeA: [0, 256, 192, 512],
  fridgeB: [192, 256, 192, 512],
  freezer: [384, 256, 384, 192],
  freezerTop: [384, 448, 384, 128],
  cart: [384, 576, 384, 256],
  rack: [768, 256, 192, 448],
  cabinet: [960, 256, 192, 256],
  board: [1152, 256, 128, 192],
  noPark: [1280, 256, 128, 128],
  flag: [1408, 256, 192, 128],
  crate: (i) => [1280 + i * 128, 384, 128, 128], // blue, red, yellow, cardboard
  bush: [1152, 512, 256, 256],
  bands: [1408, 512, 64, 256],
  awning: (i) => [1472 + i * 96, 512, 96, 128], // brown, red, blue, yellow, green
  frond: [1152, 768, 256, 128],
  flowers: [1408, 768, 256, 128],
  sw: (i) => [i * 40 + 4, 980, 32, 32],
};
const SW = { white: 0, steel: 1, plaster: 2, dark: 3, red: 4, blue: 5, wood: 6, concrete: 7, pot: 8, granite: 9, tyre: 10, chrome: 11 };
const SW_COL = ["#f2f1ec", "#aeb3b7", "#d6cfc3", "#1d1e21", "#c7302b", "#2f5fa8", "#8a6a45", "#a9a59c", "#a5583c", "#b7b4ac", "#0f0f10", "#dfe3e6"];
const AWN_COL = ["#7a4a2a", "#c1201a", "#3a5f8a", "#e2b21c", "#1f7a45", "#f7f6f1"]; // (the last: the white tents of the walking street)
/** The sixteen trades' light boxes, in the order of city.js's shopGround: [lines, ground, ink]. */
const SIGNS = [
  [["CÀ", "PHÊ"], "#5b3a22", "#f3e3c2"],
  [["TẠP", "HÓA"], "#e8e2d2", "#b3261e"],
  [["ĐIỆN", "THOẠI"], "#0d57b3", "#ffffff"],
  [["NHÀ", "THUỐC"], "#ffffff", "#0f8a4b"],
  [["PHỞ", "BÒ"], "#c1201a", "#ffe14a"],
  [["THỜI", "TRANG"], "#1c1c1c", "#f0d9b0"],
  [["SỬA", "XE"], "#f2c21a", "#1d1d1d"],
  [["SIÊU", "THỊ"], "#12813f", "#ffffff"],
  [["BÁNH", "MÌ"], "#f2c21a", "#b3261e"],
  [["TRÀ", "SỮA"], "#e86a9a", "#ffffff"],
  [["BÚN", "RIÊU"], "#c1201a", "#ffffff"],
  [["CẮT", "TÓC"], "#1f3f78", "#ffffff"],
  [["TẠP", "HÓA"], "#1f7a45", "#fff3c2"],
  [["VÀNG", "BẠC"], "#b3261e", "#ffd84a"],
  [["PHOTO", "IN ẤN"], "#1c56b0", "#ffe14a"],
  [["CƠM", "TẤM"], "#e2731c", "#ffffff"],
];

function drawAtlas(g) {
  let seed = 11;
  const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  const grime = (x, y, w, h, k = 1) => {
    for (let i = 0; i < (w * h) / 60; i++) {
      g.fillStyle = rnd() < 0.6 ? `rgba(40,34,26,${0.05 * k})` : `rgba(255,255,255,${0.05 * k})`;
      g.fillRect(x + rnd() * w, y + rnd() * h, 1 + rnd() * 3, 1 + rnd() * 3);
    }
    const foot = g.createLinearGradient(0, y + h * 0.75, 0, y + h);
    foot.addColorStop(0, "rgba(50,42,32,0)");
    foot.addColorStop(1, `rgba(50,42,32,${0.28 * k})`);
    g.fillStyle = foot;
    g.fillRect(x, y + h * 0.75, w, h * 0.25);
  };
  g.clearRect(0, 0, AW, AH);
  // the light boxes: a frame, two lines of letters, a phone number, the day's dirt
  SIGNS.forEach(([lines, bg, ink], i) => {
    const [x, y, w, h] = CELL.sign(i);
    g.fillStyle = "#2a2b2e";
    g.fillRect(x, y, w, h);
    g.fillStyle = bg;
    g.fillRect(x + 5, y + 5, w - 10, h - 10);
    const sh = g.createLinearGradient(x, y, x + w, y + h);
    sh.addColorStop(0, "rgba(255,255,255,0.16)");
    sh.addColorStop(1, "rgba(0,0,0,0.12)");
    g.fillStyle = sh;
    g.fillRect(x + 5, y + 5, w - 10, h - 10);
    g.fillStyle = ink;
    g.textAlign = "center";
    lines.forEach((t, k) => {
      g.font = `900 ${t.length > 4 ? 30 : 42}px sans-serif`;
      g.fillText(t, x + w / 2, y + 86 + k * 62);
    });
    g.font = "bold 13px sans-serif";
    g.fillText(`ĐT: 09${10 + i}.${300 + i * 37}.${100 + i * 53}`, x + w / 2, y + 196);
    g.fillRect(x + 18, y + 208, w - 36, 3);
    g.font = "12px sans-serif";
    g.fillText(`Số ${12 + i * 7} · Đà Nẵng`, x + w / 2, y + 230);
    if (i === 3) {
      g.fillRect(x + w / 2 - 6, y + 14, 12, 36);
      g.fillRect(x + w / 2 - 18, y + 26, 36, 12);
    }
    grime(x, y, w, h, 0.9);
  });
  // an upright drinks fridge: the lit header, a glass door, five shelves of bottles and cans
  for (const [key, cols, head] of [
    ["fridgeA", ["#c8102e", "#1f5fb0", "#2e8f3e", "#f2a01c", "#f6f6f2"], "#c8102e"],
    ["fridgeB", ["#2e8f3e", "#f2c21a", "#f6f6f2", "#7a3f1c", "#1f5fb0"], "#1f5fb0"],
  ]) {
    const [x, y, w, h] = CELL[key];
    g.fillStyle = "#e9e9e4";
    g.fillRect(x, y, w, h);
    g.fillStyle = head;
    g.fillRect(x + 6, y + 6, w - 12, 62);
    g.fillStyle = "#ffffff";
    g.font = "900 22px sans-serif";
    g.textAlign = "center";
    g.fillText("NƯỚC MÁT", x + w / 2, y + 34);
    g.font = "bold 13px sans-serif";
    g.fillText("Giải khát · Đá lạnh", x + w / 2, y + 54);
    const gx = x + 14,
      gy = y + 78,
      gw = w - 28,
      gh = h - 130;
    const gl = g.createLinearGradient(0, gy, 0, gy + gh);
    gl.addColorStop(0, "#dfeaf0");
    gl.addColorStop(1, "#9fb0ba");
    g.fillStyle = gl;
    g.fillRect(gx, gy, gw, gh);
    for (let r = 0; r < 5; r++) {
      const sy = gy + 8 + r * (gh / 5),
        bh = gh / 5 - 16;
      for (let k = 0; k < 7; k++) {
        const bx = gx + 5 + k * ((gw - 10) / 7),
          c = cols[(k + r * 2) % cols.length];
        g.fillStyle = c;
        g.fillRect(bx + 2, sy + bh * 0.25, 17, bh * 0.75);
        g.fillRect(bx + 7, sy, 7, bh * 0.3); // the neck
        g.fillStyle = "rgba(255,255,255,0.75)";
        g.fillRect(bx + 3, sy + bh * 0.5, 15, bh * 0.2); // the label
        g.fillStyle = "rgba(255,255,255,0.35)";
        g.fillRect(bx + 4, sy + bh * 0.25, 3, bh * 0.75);
      }
      g.fillStyle = "#7f868b";
      g.fillRect(gx, sy + bh + 2, gw, 4);
    }
    g.strokeStyle = "#5c6368";
    g.lineWidth = 5;
    g.strokeRect(gx, gy, gw, gh);
    g.fillStyle = "#30343a";
    g.fillRect(gx + gw - 12, gy + gh * 0.3, 6, gh * 0.4); // the handle
    g.fillStyle = "rgba(255,255,255,0.16)";
    g.beginPath();
    g.moveTo(gx, gy + 30);
    g.lineTo(gx + gw, gy);
    g.lineTo(gx + gw, gy + 90);
    g.lineTo(gx, gy + 170);
    g.fill();
    g.fillStyle = "#3a3d42";
    g.fillRect(x + 6, y + h - 44, w - 12, 38); // the compressor's grille
    g.fillStyle = "#16171a";
    for (let k = 0; k < 6; k++) g.fillRect(x + 14, y + h - 40 + k * 6, w - 28, 2);
    grime(x, y, w, h, 0.7);
  }
  // the ice-cream freezer: a red chest with cones painted on, sliding glass on top
  {
    const [x, y, w, h] = CELL.freezer;
    g.fillStyle = "#d21f26";
    g.fillRect(x, y, w, h);
    g.fillStyle = "#ffffff";
    g.fillRect(x, y, w, 26);
    g.fillRect(x, y + h - 22, w, 22);
    g.font = "900 54px sans-serif";
    g.textAlign = "left";
    g.fillText("KEM", x + 22, y + 104);
    g.font = "bold 20px sans-serif";
    g.fillText("mát lạnh · 10k", x + 24, y + 136);
    for (const [cx, c] of [
      [230, "#f6d7a0"],
      [286, "#f3a6bd"],
      [342, "#7a4a2a"],
    ]) {
      g.fillStyle = "#e0a85a";
      g.beginPath();
      g.moveTo(x + cx - 20, y + 92);
      g.lineTo(x + cx + 20, y + 92);
      g.lineTo(x + cx, y + 160);
      g.fill();
      g.fillStyle = c;
      g.beginPath();
      g.arc(x + cx, y + 78, 24, 0, 7);
      g.fill();
      g.fillStyle = "rgba(255,255,255,0.4)";
      g.beginPath();
      g.arc(x + cx - 8, y + 70, 7, 0, 7);
      g.fill();
    }
    grime(x, y, w, h, 1);
    const [tx, ty, tw, th] = CELL.freezerTop;
    g.fillStyle = "#e9e9e4";
    g.fillRect(tx, ty, tw, th);
    const gl = g.createLinearGradient(tx, ty, tx + tw, ty + th);
    gl.addColorStop(0, "#cfe3ec");
    gl.addColorStop(1, "#8fa9b6");
    g.fillStyle = gl;
    g.fillRect(tx + 10, ty + 10, tw - 20, th - 20);
    for (let k = 0; k < 26; k++) {
      g.fillStyle = ["#f3a6bd", "#f6d7a0", "#7a4a2a", "#ffffff", "#8fd0e8", "#f2c21a"][k % 6];
      g.fillRect(tx + 16 + (k % 13) * 27, ty + 18 + Math.floor(k / 13) * 44, 22, 36);
    }
    g.fillStyle = "rgba(255,255,255,0.3)";
    g.fillRect(tx + 10, ty + 10, tw - 20, 18);
    g.fillStyle = "#9aa1a6";
    g.fillRect(tx + tw / 2 - 3, ty + 10, 6, th - 20);
  }
  // a bánh mì cart: a glass case of loaves over a painted cabinet
  {
    const [x, y, w, h] = CELL.cart;
    g.fillStyle = "#f2c21a";
    g.fillRect(x, y, w, h);
    g.fillStyle = "#b3261e";
    g.fillRect(x, y, w, 58);
    g.fillStyle = "#fff3c2";
    g.font = "900 38px sans-serif";
    g.textAlign = "center";
    g.fillText("BÁNH MÌ", x + w / 2, y + 43);
    g.fillStyle = "#dceaf0";
    g.fillRect(x + 10, y + 66, w - 20, 84);
    for (let k = 0; k < 14; k++) {
      g.fillStyle = k % 3 ? "#d9a05a" : "#c98a45";
      g.beginPath();
      g.ellipse(x + 34 + (k % 7) * 52, y + 94 + Math.floor(k / 7) * 36, 23, 11, 0.2, 0, 7);
      g.fill();
      g.strokeStyle = "rgba(120,70,30,0.6)";
      g.lineWidth = 2;
      g.stroke();
    }
    g.strokeStyle = "#8d9499";
    g.lineWidth = 5;
    g.strokeRect(x + 10, y + 66, w - 20, 84);
    g.fillStyle = "#b3261e";
    g.font = "bold 22px sans-serif";
    g.fillText("PATÊ · XÚC XÍCH · TRỨNG", x + w / 2, y + 188);
    g.font = "900 30px sans-serif";
    g.fillText("15K", x + w / 2, y + 228);
    grime(x, y, w, h, 1.1);
  }
  // a wire rack hung with bags of snacks (clear between the bags)
  {
    const [x, y, w, h] = CELL.rack;
    g.fillStyle = "#3a3d42";
    for (const px of [10, w - 14]) g.fillRect(x + px, y, 4, h);
    for (let r = 0; r < 6; r++) {
      g.fillRect(x + 10, y + 12 + r * 72, w - 20, 3);
      for (let k = 0; k < 4; k++) {
        const bx = x + 16 + k * 42,
          by = y + 18 + r * 72;
        g.fillStyle = ["#e2281c", "#f2c21a", "#1f7a45", "#f26a1c", "#2f5fa8", "#8a2fa8"][(k * 2 + r * 3) % 6];
        g.fillRect(bx, by, 36, 54);
        g.fillStyle = "rgba(255,255,255,0.85)";
        g.beginPath();
        g.ellipse(bx + 18, by + 28, 12, 9, 0, 0, 7);
        g.fill();
        g.fillStyle = "rgba(255,255,255,0.25)";
        g.fillRect(bx + 3, by, 5, 54);
      }
    }
  }
  // an electrical cabinet: grey steel, the warning sign, stickers and old paste
  {
    const [x, y, w, h] = CELL.cabinet;
    g.fillStyle = "#9aa09f";
    g.fillRect(x, y, w, h);
    g.strokeStyle = "#6f7574";
    g.lineWidth = 3;
    g.strokeRect(x + 8, y + 8, w - 16, h - 16);
    g.beginPath();
    g.moveTo(x + w / 2, y + 8);
    g.lineTo(x + w / 2, y + h - 8);
    g.stroke();
    g.fillStyle = "#f2c21a";
    g.beginPath();
    g.moveTo(x + 48, y + 30);
    g.lineTo(x + 76, y + 78);
    g.lineTo(x + 20, y + 78);
    g.fill();
    g.fillStyle = "#1d1d1d";
    g.font = "900 30px sans-serif";
    g.textAlign = "center";
    g.fillText("⚡", x + 48, y + 74);
    for (let k = 0; k < 7; k++) {
      g.fillStyle = ["#f6f1e0", "#e8d9a8", "#cfe0ea", "#f0c9c0"][k % 4];
      g.save();
      g.translate(x + 106 + (k % 2) * 40, y + 40 + k * 28);
      g.rotate((rnd() - 0.5) * 0.3);
      g.fillRect(-18, -10, 40, 22);
      g.fillStyle = "#3a3a3a";
      g.fillRect(-14, -5, 30, 2);
      g.fillRect(-14, 1, 22, 2);
      g.restore();
    }
    grime(x, y, w, h, 1.6);
  }
  // a menu board on the pavement
  {
    const [x, y, w, h] = CELL.board;
    g.fillStyle = "#23262b";
    g.fillRect(x, y, w, h);
    g.strokeStyle = "#8a6a45";
    g.lineWidth = 8;
    g.strokeRect(x + 4, y + 4, w - 8, h - 8);
    g.fillStyle = "#f6f1e0";
    g.font = "900 20px sans-serif";
    g.textAlign = "center";
    g.fillText("MENU", x + w / 2, y + 40);
    g.font = "13px sans-serif";
    ["Cà phê sữa  20k", "Bạc xỉu  25k", "Trà đào  30k", "Nước dừa  20k", "Sinh tố  35k"].forEach((t, k) => g.fillText(t, x + w / 2, y + 68 + k * 24));
  }
  // the no-parking disc
  {
    const [x, y, w] = CELL.noPark,
      c = w / 2;
    g.fillStyle = "#c8102e";
    g.beginPath();
    g.arc(x + c, y + c, c - 3, 0, 7);
    g.fill();
    g.fillStyle = "#1f4fb0";
    g.beginPath();
    g.arc(x + c, y + c, c - 17, 0, 7);
    g.fill();
    g.strokeStyle = "#c8102e";
    g.lineWidth = 14;
    g.beginPath();
    g.moveTo(x + 26, y + 26);
    g.lineTo(x + w - 26, y + w - 26);
    g.stroke();
  }
  // the flag
  {
    const [x, y, w, h] = CELL.flag;
    g.fillStyle = "#da251d";
    g.fillRect(x, y, w, h);
    g.fillStyle = "#ffe14a";
    g.beginPath();
    for (let k = 0; k < 10; k++) {
      const a = -Math.PI / 2 + (k * Math.PI) / 5,
        r = k % 2 ? 15 : 38;
      g.lineTo(x + w / 2 + Math.cos(a) * r, y + h / 2 + Math.sin(a) * r);
    }
    g.fill();
    const fold = g.createLinearGradient(x, 0, x + w, 0);
    for (let k = 0; k <= 6; k++) fold.addColorStop(k / 6, k % 2 ? "rgba(0,0,0,0.14)" : "rgba(255,255,255,0.06)");
    g.fillStyle = fold;
    g.fillRect(x, y, w, h);
  }
  // crates of bottles in three colours, and a cardboard box
  ["#2f5fa8", "#c7302b", "#e2b21c"].forEach((c, i) => {
    const [x, y, w, h] = CELL.crate(i);
    g.fillStyle = c;
    g.fillRect(x, y, w, h);
    g.fillStyle = "rgba(0,0,0,0.45)";
    for (let r = 0; r < 2; r++) for (let k = 0; k < 4; k++) g.fillRect(x + 10 + k * 29, y + 14 + r * 56, 21, 40);
    g.fillStyle = "rgba(255,255,255,0.2)";
    g.fillRect(x, y, w, 6);
    grime(x, y, w, h, 1.2);
  });
  {
    const [x, y, w, h] = CELL.crate(3);
    g.fillStyle = "#b98f5e";
    g.fillRect(x, y, w, h);
    g.fillStyle = "#d9c9a8";
    g.fillRect(x, y + h / 2 - 9, w, 18); // the tape
    g.fillStyle = "rgba(60,40,20,0.5)";
    g.font = "bold 16px sans-serif";
    g.textAlign = "center";
    g.fillText("HÀNG DỄ VỠ", x + w / 2, y + 34);
    g.fillText("↑↑", x + w / 2, y + 108);
    grime(x, y, w, h, 1.4);
  }
  // a bush of leaves for a pot plant (clear between the leaves)
  {
    const [x, y, w, h] = CELL.bush;
    for (let k = 0; k < 150; k++) {
      const a = rnd() * 6.283,
        r = Math.sqrt(rnd()) * 105;
      g.fillStyle = ["#2f6a2c", "#3f7a34", "#4f8f3d", "#6aa24a", "#285a28"][Math.floor(rnd() * 5)];
      g.beginPath();
      g.ellipse(x + w / 2 + Math.cos(a) * r, y + h / 2 + 8 + Math.sin(a) * r * 0.95, 20, 8, rnd() * 3.14, 0, 7);
      g.fill();
    }
  }
  // the bands of a sign's post
  {
    const [x, y, w, h] = CELL.bands;
    for (let k = 0; k < 8; k++) {
      g.fillStyle = k % 2 ? "#f2f1ec" : "#d21f26";
      g.fillRect(x, y + (k * h) / 8, w, h / 8);
    }
    grime(x, y, w, h, 1.2);
  }
  // awning cloth: stripes of white and the shop's colour, faded where the sun reaches
  AWN_COL.forEach((c, i) => {
    const [x, y, w, h] = CELL.awning(i);
    for (let k = 0; k < 12; k++) {
      g.fillStyle = k % 2 ? "#efe9dc" : c;
      g.fillRect(x + (k * w) / 12, y, w / 12, h);
    }
    const fade = g.createLinearGradient(0, y, 0, y + h);
    fade.addColorStop(0, "rgba(255,255,255,0)");
    fade.addColorStop(1, "rgba(255,255,255,0.22)");
    g.fillStyle = fade;
    g.fillRect(x, y, w, h);
    grime(x, y, w, h, 1);
  });
  // a palm's frond: the rib and its leaflets, hanging a little (clear between them)
  {
    const [x, y, w, h] = CELL.frond;
    g.strokeStyle = "#5c7a2c";
    g.lineWidth = 4;
    g.beginPath();
    g.moveTo(x, y + h / 2);
    g.lineTo(x + w, y + h / 2 + 6);
    g.stroke();
    for (let k = 0; k < 44; k++) {
      const t = k / 44,
        px = x + 6 + t * (w - 12),
        len = (0.35 + 0.65 * Math.sin(Math.PI * Math.min(1, t * 1.25))) * (h / 2 - 4);
      for (const s of [-1, 1]) {
        g.strokeStyle = ["#2f6a2c", "#3f7a34", "#4f8f3d", "#3a7230"][(k + (s > 0 ? 1 : 0)) % 4];
        g.lineWidth = 3.4;
        g.beginPath();
        g.moveTo(px, y + h / 2 + t * 6);
        g.lineTo(px + 10, y + h / 2 + t * 6 + s * len);
        g.stroke();
      }
    }
  }
  // a bed of flowers seen from the side (clear above the blooms)
  {
    const [x, y, w, h] = CELL.flowers;
    for (let k = 0; k < 260; k++) {
      const px = x + rnd() * w,
        top = y + h * (0.25 + rnd() * 0.3);
      g.strokeStyle = ["#3f7a34", "#2f6a2c", "#4f8f3d"][k % 3];
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(px, y + h);
      g.lineTo(px + (rnd() - 0.5) * 8, top);
      g.stroke();
      g.fillStyle = ["#e23a5a", "#f2c21a", "#f26a9a", "#ffffff", "#e2731c", "#b03ad0"][k % 6];
      g.beginPath();
      g.arc(px, top, 4 + rnd() * 3, 0, 7);
      g.fill();
    }
  }
  SW_COL.forEach((c, i) => {
    g.fillStyle = c;
    g.fillRect(i * 40, 976, 40, 40);
  });
}

/** The atlas rectangle of a cell as [u0, v0, u1, v1] (the canvas's top is v = 1). */
const uvOf = ([x, y, w, h], inset = 1.5) => [(x + inset) / AW, 1 - (y + h - inset) / AH, (x + w - inset) / AW, 1 - (y + inset) / AH];
const swatch = (name) => uvOf(CELL.sw(SW[name]), 6);
const remap = (geo, pick) => {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) {
    const r = pick(i);
    uv.setXY(i, r[0] + (r[2] - r[0]) * uv.getX(i), r[1] + (r[3] - r[1]) * uv.getY(i));
  }
  return geo;
};
/** A box whose faces show atlas cells: `all` everywhere, or one for a face by name (px, nx, py, ny, pz, nz). */
function tbox(w, h, d, x, y, z, all, faces = {}) {
  const F = ["px", "nx", "py", "ny", "pz", "nz"];
  return remap(new THREE.BoxGeometry(w, h, d), (i) => faces[F[(i / 4) | 0]] ?? all).translate(x, y, z);
}
const tcyl = (r0, r1, h, x, y, z, cell, seg = 8) => remap(new THREE.CylinderGeometry(r0, r1, h, seg), () => cell).translate(x, y, z);
/** An upright card showing `cell`, `ry` turned about the vertical. */
const card = (w, h, x, y, z, cell, ry = 0) => remap(new THREE.PlaneGeometry(w, h), () => cell).rotateY(ry).translate(x, y, z);

/** The kits and the material they share. `tex(w, h, draw)` makes a canvas texture (city.js's canvasTex). */
export function streetKit(tex) {
  const map = tex(AW, AH, drawAtlas);
  map.wrapS = map.wrapT = THREE.ClampToEdgeWrapping;
  const mat = new THREE.MeshStandardMaterial({ map, alphaTest: 0.5, side: THREE.DoubleSide, roughness: 0.75, metalness: 0.05 });
  const S = Object.fromEntries(Object.keys(SW).map((k) => [k, swatch(k)]));
  const C = (k, i) => uvOf(typeof CELL[k] === "function" ? CELL[k](i) : CELL[k]);
  // ---- the parts ----
  const pilaster = () => [tbox(0.3, 4, 0.24, -2, 2, 0.12, S.plaster), tbox(0.36, 0.5, 0.3, -2, 0.25, 0.15, S.concrete)];
  const step = () => [tbox(3.4, 0.14, 0.5, 0, 0.07, 0.25, S.concrete)];
  const sign = (i, x = 1.72) => [
    tbox(0.12, 1.1, 0.55, x, 3.3, 0.6, S.dark, { px: C("sign", i), nx: C("sign", i) }),
    tbox(0.04, 0.04, 0.36, x, 3.7, 0.18, S.dark),
    tbox(0.04, 0.04, 0.36, x, 2.9, 0.18, S.dark),
  ];
  const awning = (i) => {
    const cloth = remap(new THREE.BoxGeometry(3.7, 0.03, 1.5), () => C("awning", i)).rotateX(0.32).translate(0, 2.86, 0.74);
    return [cloth, tbox(3.7, 0.2, 0.02, 0, 2.52, 1.45, C("awning", i)), ...[-1.8, 1.8].map((x) => tbox(0.03, 0.03, 1.46, x, 2.62, 0.73, S.steel))];
  };
  const fridge = (x, z = 0.42, k = "fridgeA") => [tbox(0.68, 1.95, 0.62, x, 0.975, z, S.white, { pz: C(k) })];
  const freezer = (x, z = 0.5) => [tbox(1.25, 0.86, 0.66, x, 0.43, z, S.red, { pz: C("freezer"), py: C("freezerTop") })];
  const rack = (x, z = 0.3, ry = 0) => [card(0.62, 1.5, x, 0.8, z, C("rack"), ry), tbox(0.6, 0.04, 0.3, x, 0.04, z, S.dark)];
  const crates = (x, z, n = 3, i = 0) => Array.from({ length: n }, (_, k) => tbox(0.46, 0.3, 0.34, x + (k % 2) * 0.03, 0.15 + k * 0.3, z, C("crate", (i + k) % 3)));
  const boxes = (x, z, n = 2) => Array.from({ length: n }, (_, k) => tbox(0.5 - k * 0.06, 0.38, 0.42 - k * 0.04, x, 0.19 + k * 0.38, z, C("crate", 3)));
  const stool = (x, z, c = S.red) => [tcyl(0.15, 0.13, 0.4, x, 0.2, z, c, 7)];
  const table = (x, z) => [tbox(0.62, 0.03, 0.62, x, 0.5, z, S.chrome), ...[-0.25, 0.25].flatMap((dx) => [-0.25, 0.25].map((dz) => tbox(0.03, 0.5, 0.03, x + dx, 0.25, z + dz, S.steel)))];
  const seating = (x, z) => [...table(x, z), ...stool(x - 0.5, z), ...stool(x + 0.5, z, S.blue), ...stool(x, z + 0.5)];
  const plant = (x, z, h = 1) => [tcyl(0.2, 0.15, 0.36, x, 0.18, z, S.pot, 8), card(0.9 * h, 0.9 * h, x, 0.36 + 0.42 * h, z, C("bush"), 0.5), card(0.9 * h, 0.9 * h, x, 0.36 + 0.42 * h, z, C("bush"), 2.1)];
  const board = (x, z) => [card(0.5, 0.78, x, 0.42, z + 0.1, C("board")), tbox(0.5, 0.78, 0.02, x, 0.42, z - 0.08, S.wood)];
  const flag = (x) => [tcyl(0.014, 0.014, 1.5, 0, 0, 0, S.steel, 5).rotateX(-0.9).translate(x, 3.5, 0.55), card(0.9, 0.6, 0, 0, 0, C("flag"), Math.PI / 2).translate(x, 3.62, 1.12)];
  const cart = (x, z) => [tbox(1.25, 1.55, 0.6, x, 0.95, z, S.steel, { pz: C("cart"), nz: C("cart") }), ...[-0.5, 0.5].map((dx) => tcyl(0.17, 0.17, 0.05, 0, 0, 0, S.tyre, 10).rotateZ(Math.PI / 2).translate(x + dx, 0.17, z + 0.3))];
  const tyres = (x, z) => Array.from({ length: 4 }, (_, k) => tcyl(0.3, 0.3, 0.16, x + (k % 2) * 0.04, 0.08 + k * 0.16, z, S.tyre, 12));
  const grill = (x, z) => [tbox(0.9, 0.75, 0.45, x, 0.5, z, S.steel), tbox(0.84, 0.03, 0.4, x, 0.89, z, S.dark), ...[-0.4, 0.4].map((dx) => tbox(0.03, 0.14, 0.4, x + dx, 0.07, z, S.dark))];
  const base = (i) => [...pilaster(), ...step(), ...sign(i)];
  /** What each of the sixteen trades puts out (the order of city.js's shopGround). */
  const TRADE = [
    (i) => [...base(i), ...awning(0), ...seating(-0.9, 1.15), ...board(1.3, 1.5), ...plant(1.55, 0.45)], // café
    (i) => [...base(i), ...crates(-1.4, 0.4, 2, 1), ...boxes(-0.8, 0.42)], // a shuttered grocer
    (i) => [...base(i), ...board(-1.3, 1.2), ...flag(-1.6), ...plant(1.5, 0.4, 0.8)], // phones
    (i) => [...base(i), ...plant(-1.6, 0.4), ...plant(1.5, 0.4, 0.8), ...boxes(1.0, 0.4, 1)], // pharmacy
    (i) => [...base(i), ...awning(1), ...seating(-0.2, 1.3), ...seating(1.15, 1.05), ...fridge(1.4, 0.42, "fridgeB")], // phở
    (i) => [...base(i), ...plant(-1.6, 0.4, 1.2), ...board(1.3, 1.1), ...flag(1.4)], // clothes
    (i) => [...base(i), ...awning(2), ...tyres(-1.4, 0.75), ...tyres(-0.75, 0.6), ...crates(1.3, 0.5, 2, 1), tbox(0.5, 0.7, 0.36, 0.7, 0.35, 0.5, S.red)], // motorbike repair
    (i) => [...base(i), ...fridge(1.35), ...fridge(0.62, 0.42, "fridgeB"), ...freezer(-1.0), ...rack(-1.85, 0.5, 1.2), ...crates(-0.1, 0.42, 3)], // minimart
    (i) => [...base(i), ...awning(3), ...cart(0.7, 1.25), ...stool(-0.6, 1.2), ...stool(-1.1, 0.9, S.blue), ...crates(-1.5, 0.4, 2, 2)], // bánh mì
    (i) => [...base(i), ...board(-1.2, 1.2), ...plant(1.5, 0.45), ...seating(0.2, 1.2)], // milk tea
    (i) => [...base(i), ...awning(1), ...seating(-0.9, 1.2), ...seating(0.6, 1.0), ...fridge(1.4), ...grill(-1.5, 0.45)], // bún riêu
    (i) => [...base(i), ...plant(-1.6, 0.4), ...board(1.2, 1.1), ...stool(0.2, 0.7, S.blue)], // barber
    (i) => [...base(i), ...awning(4), ...fridge(1.4), ...freezer(-0.9, 0.55), ...rack(0.35, 0.4), ...rack(-1.8, 0.45, 1.2), ...crates(0.9, 0.95, 3, 1), ...boxes(-0.1, 0.95)], // an open grocer
    (i) => [...base(i), ...flag(-1.5), ...flag(1.2), ...plant(-1.6, 0.4, 0.9), ...plant(1.6, 0.4, 0.9)], // gold
    (i) => [...base(i), ...board(-1.3, 1.1), ...boxes(1.2, 0.4, 3), ...boxes(0.6, 0.42, 1)], // photocopy
    (i) => [...base(i), ...awning(3), ...grill(-1.3, 1.3), ...seating(0.2, 1.15), ...fridge(1.4, 0.42, "fridgeB"), ...stool(-0.6, 0.6)], // cơm tấm
  ];
  const merge = (parts) => {
    const g = mergeGeometries(parts);
    for (const p of parts) p.dispose();
    return g;
  };
  return {
    mat,
    trades: TRADE.map((f, i) => merge(f(i))),
    /** A no-parking sign on its banded post, facing +z. */
    noPark: merge([tcyl(0.035, 0.035, 2.6, 0, 1.3, 0, C("bands"), 6), card(0.6, 0.6, 0, 2.5, 0.04, C("noPark"))]),
    /** An electrical cabinet on its plinth, its doors to +z. */
    cabinet: merge([tbox(0.8, 1.25, 0.4, 0, 0.83, 0, S.steel, { pz: C("cabinet") }), tbox(0.9, 0.2, 0.5, 0, 0.1, 0, S.concrete)]),
    /** Night-market stalls of the walking street, three kinds: a counter under a white tent on four poles (pictures), its front to +z. */
    stalls: [
      [5, C("cart"), () => [...crates(1.6, 0.2, 2, 1), ...stool(-1.7, 0.6), ...stool(-1.9, -0.2, S.blue)]], // bánh mì
      [5, C("freezer"), () => [...fridge(1.75, 0, "fridgeB"), ...seating(-1.9, 1.3)]], // ice cream and drinks
      [5, C("crate", 3), () => [...rack(-1.6, 0.1, 1.2), ...rack(1.6, 0.1, -1.2), ...boxes(0, -0.8, 2), ...plant(1.9, 1.0, 0.8)]], // snacks and souvenirs
    ].map(([aw, front, extra]) =>
      merge([
        tbox(2.4, 0.9, 0.9, 0, 0.45, 0, S.steel, { pz: front, nz: C("crate", 3) }),
        // goods laid out on the counter, a price card standing behind them
        ...[-0.85, -0.3, 0.25, 0.8].map((x, k) => tbox(0.42, 0.16, 0.5, x, 0.98, 0.1, C("crate", k % 3))),
        card(0.5, 0.34, 0.9, 1.25, -0.3, C("board")),
        ...[-1.25, 1.25].flatMap((x) => [-0.7, 0.9].map((z) => tbox(0.05, 2.5, 0.05, x, 1.25, z, S.steel))),
        remap(new THREE.BoxGeometry(2.9, 0.04, 2.1), () => C("awning", aw)).rotateX(0.18).translate(0, 2.55, 0.1),
        tbox(2.9, 0.26, 0.03, 0, 2.3, 1.14, C("awning", aw)),
        ...extra(),
      ]),
    ),
    /** A round flower bed 5 m across: a granite rim, flowers in rings, a shrub in the middle. */
    flowerBed: merge([
      tcyl(5.2, 5.2, 0.35, 0, 0.175, 0, S.granite, 28),
      ...Array.from({ length: 14 }, (_, k) => card(2.2, 0.6, Math.cos((k / 14) * 6.283) * 4.2, 0.62, Math.sin((k / 14) * 6.283) * 4.2, C("flowers"), -(k / 14) * 6.283 + Math.PI / 2)),
      ...Array.from({ length: 8 }, (_, k) => card(2.0, 0.6, Math.cos((k / 8) * 6.283) * 2.4, 0.68, Math.sin((k / 8) * 6.283) * 2.4, C("flowers"), -(k / 8) * 6.283 + Math.PI / 2)),
      card(2.4, 2.2, 0, 1.4, 0, C("bush"), 0.4),
      card(2.4, 2.2, 0, 1.4, 0, C("bush"), 2.0),
    ]),
    /** A litter bin of the riverside walk: two green drums on a steel stand. */
    bin: merge([tcyl(0.2, 0.17, 0.62, -0.24, 0.5, 0, C("awning", 4), 10), tcyl(0.2, 0.17, 0.62, 0.24, 0.5, 0, C("awning", 3), 10), tbox(0.06, 0.9, 0.06, 0, 0.45, 0, S.steel), tbox(0.8, 0.04, 0.3, 0, 0.16, 0, S.steel)]),
    /** A stone bollard at the walk's edge to the street. */
    bollard: merge([tcyl(0.13, 0.16, 0.7, 0, 0.35, 0, S.granite, 10), tcyl(0.17, 0.13, 0.1, 0, 0.75, 0, S.granite, 10)]),
    /** A stone bench of the riverside walk: a slab on two blocks, the sitter facing +z. */
    bench: merge([tbox(1.8, 0.1, 0.5, 0, 0.45, 0, S.granite), ...[-0.7, 0.7].map((x) => tbox(0.14, 0.4, 0.42, x, 0.2, 0, S.concrete))]),
    /** A granite planter full of flowers and a shrub. */
    planter: merge([tbox(1.7, 0.5, 0.8, 0, 0.25, 0, S.granite), card(1.6, 0.55, 0, 0.75, 0.15, C("flowers")), card(1.6, 0.55, 0, 0.75, -0.15, C("flowers")), card(0.9, 0.9, 0, 0.92, 0, C("bush"), 0.3), card(0.9, 0.9, 0, 0.92, 0, C("bush"), 1.9)]),
    /** A coconut palm: a ringed trunk and two rounds of fronds. */
    palm: merge([
      tcyl(0.13, 0.2, 7, 0, 3.5, 0, S.wood, 7),
      ...Array.from({ length: 9 }, (_, k) => remap(new THREE.PlaneGeometry(3.3, 1.2), () => C("frond")).translate(1.65, 0, 0).rotateZ(-0.42).rotateY((k / 9) * Math.PI * 2).translate(0, 7, 0)),
      ...Array.from({ length: 6 }, (_, k) => remap(new THREE.PlaneGeometry(2.8, 1.0), () => C("frond")).translate(1.4, 0, 0).rotateZ(0.3).rotateY((k / 6) * Math.PI * 2 + 0.5).translate(0, 7.1, 0)),
    ]),
    /** A kerb stone a metre long along x (scaled to its run), its foot at the road's edge. */
    kerb: merge([tbox(1, 0.15, 0.2, 0, 0.075, 0, S.granite)]),
  };
}
