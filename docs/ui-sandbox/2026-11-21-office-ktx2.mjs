// Rewrites the scenery files in public/office/env/ (made by 2026-11-18-office-env-pack.mjs) and the avatars with GPU-compressed textures
// (KTX2, Basis Universal; master plan D5). Each texture is transcoded on the device to a format its graphics card reads
// directly (ASTC, ETC2 or BC), so it takes about a quarter of the memory a JPEG takes once decoded, and the files get
// smaller too. Colour and roughness use ETC1S, normal maps UASTC (ETC1S blocks show on relief).
// - models: every image drawn down to 512 px (what the Office drew them at already), stored as KHR_texture_basisu.
// - materials (brick, floor...): kept at 1k, flipped as TextureLoader flips, with a small JPEG `thumb` for Settings.
// - avatars (public/office/people/): kept at their size, flipped likewise; the face at the top ETC1S quality.
// A texture already in KTX2 is left as it is, so this can run again after the env pack adds files.
// Run from the repo root, with the two tools installed outside the repo:
//   npm i --prefix /tmp/ktx2 ktx2-encoder@0.6.0 sharp && KTX2_DEPS=/tmp/ktx2 node docs/ui-sandbox/2026-11-21-office-ktx2.mjs [file ...]
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

const deps = path.resolve(process.env.KTX2_DEPS ?? ".", "node_modules");
const sharp = createRequire(deps + "/")("sharp");
const { encodeToKTX2 } = await import(pathToFileURL(path.join(deps, "ktx2-encoder/dist/node/index.js"))); // import-only package

const KTX2 = "data:image/ktx2;base64,";
const decoder = (size) => async (buf) => {
  let im = sharp(buf);
  if (size) im = im.resize(size, size, { fit: "fill", withoutEnlargement: true });
  const { data, info } = await im.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return { data: new Uint8Array(data), width: info.width, height: info.height };
};
const fromUri = (uri) => Buffer.from(uri.slice(uri.indexOf(",") + 1), "base64");
/** One image as KTX2: role "color" (sRGB), "face" (sRGB, finer), "data" (linear) or "normal". */
async function encode(buf, role, { size, flip = false }) {
  const opts =
    role === "normal"
      ? { isUASTC: true, needSupercompression: true, enableRDO: true, isNormalMap: true, isPerceptual: false }
      : role === "face"
        ? { isUASTC: false, qualityLevel: 255, isPerceptual: true, isSetKTX2SRGBTransferFunc: true }
      : { isUASTC: false, qualityLevel: 160, isPerceptual: role === "color", isSetKTX2SRGBTransferFunc: role === "color" };
  const out = await encodeToKTX2(buf, { ...opts, generateMipmap: true, isYFlip: flip, imageDecoder: decoder(size) });
  return KTX2 + Buffer.from(out).toString("base64");
}

const files = process.argv.slice(2).length
  ? process.argv.slice(2)
  : ["env", "people"].flatMap((d) =>
      fs
        .readdirSync(`public/office/${d}`, { recursive: true })
        .filter((f) => f.endsWith(".js") && !f.startsWith("clips"))
        .map((f) => path.join(`public/office/${d}`, f)),
    );
const log = console.log;
console.log = () => {}; // the encoder prints every slice
for (const file of files) {
  if (file.includes("/people/")) {
    // an avatar (2026-11-18-office-walk-pack.mjs): its textures are the object given to Object.assign(W.tex, ...)
    const src = fs.readFileSync(file, "utf8"),
      at = src.lastIndexOf("Object.assign(W.tex, ") + 21,
      tex = JSON.parse(src.slice(at, src.lastIndexOf("); }")));
    if (Object.values(tex).every((u) => u.startsWith(KTX2))) continue;
    for (const [k, u] of Object.entries(tex))
      if (!u.startsWith(KTX2))
        // the face is seen up close (top quality); body and the cut-out cards (lashes, hair ends: alpha) at the usual one
        tex[k] = k.endsWith("head")
          ? await encode(fromUri(u), "face", { flip: true })
          : await encode(fromUri(u), "color", { flip: true });
    fs.writeFileSync(file, src.slice(0, at) + JSON.stringify(tex) + "); }\n");
    log(file, (src.length / 1e6).toFixed(2), "->", (fs.statSync(file).size / 1e6).toFixed(2), "MB");
    continue;
  }
  const src = fs.readFileSync(file, "utf8"),
    at = src.lastIndexOf("] = "),
    head = src.slice(0, at + 4),
    value = JSON.parse(src.slice(at + 4, src.lastIndexOf(";")));
  const before = src.length;
  if (/\.tex(2k)?\b/.test(head)) {
    // a material: { id, size, map, nor, rough }; the 2k ones (materials-2k/) are not listed in Settings
    if (value.map.startsWith(KTX2)) continue;
    if (!head.includes("tex2k")) value.thumb = "data:image/jpeg;base64," + (await sharp(fromUri(value.map)).resize(160, 160).jpeg({ quality: 80 }).toBuffer()).toString("base64");
    value.map = await encode(fromUri(value.map), "color", { flip: true });
    value.nor = await encode(fromUri(value.nor), "normal", { flip: true });
    value.rough = await encode(fromUri(value.rough), "data", { flip: true });
    fs.writeFileSync(file, head + JSON.stringify(value) + ";\n");
  } else {
    const doc = JSON.parse(value);
    if (!doc.images?.length || doc.extensionsUsed?.includes("KHR_texture_basisu")) continue;
    // what each image is used as, from the materials that sample it
    const role = {};
    const texImage = (ref) => ref && doc.textures[ref.index].source;
    for (const m of doc.materials ?? []) {
      for (const k of ["baseColorTexture"]) role[texImage(m.pbrMetallicRoughness?.[k])] ??= "color";
      role[texImage(m.emissiveTexture)] ??= "color";
      if (m.normalTexture) role[texImage(m.normalTexture)] = "normal";
    }
    for (const [i, im] of doc.images.entries()) {
      im.uri = await encode(fromUri(im.uri), role[i] ?? "data", { size: 512 });
      im.mimeType = "image/ktx2";
    }
    for (const t of doc.textures) {
      t.extensions = { ...t.extensions, KHR_texture_basisu: { source: t.source } };
      delete t.source;
    }
    doc.extensionsUsed = [...(doc.extensionsUsed ?? []), "KHR_texture_basisu"];
    doc.extensionsRequired = [...(doc.extensionsRequired ?? []), "KHR_texture_basisu"];
    fs.writeFileSync(file, head + JSON.stringify(JSON.stringify(doc)) + ";\n");
  }
  log(file, (before / 1e6).toFixed(2), "->", (fs.statSync(file).size / 1e6).toFixed(2), "MB");
}
