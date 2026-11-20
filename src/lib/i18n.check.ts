// Run: node --experimental-strip-types src/lib/i18n.check.ts
// @ts-expect-error The project has no @types/node. Node runs this file.
import { readdirSync, readFileSync } from "node:fs";
import { en } from "./en.ts";
import { initialLang, translate } from "./translate.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};

eq(initialLang(null, "vi-VN"), "vi", "system vi");
eq(initialLang(null, "en-US"), "en", "system en");
eq(initialLang(null, "fr-FR"), "en", "other system language");
eq(initialLang("vi", "en-US"), "vi", "saved wins");
eq(initialLang("xx", "vi"), "vi", "bad saved value");

eq(translate("vi", "{count} tab", { count: 2 }), "2 tab", "vi params");
eq(translate("en", "{count} tab", { count: 1 }), "1 tab", "en singular");
eq(translate("en", "{count} tab", { count: 3 }), "3 tabs", "en plural");
eq(translate("en", "Lưu"), "Save", "en plain");
eq(translate("en", "Gỡ khỏi sidebar (còn {count} tab)", { count: 1 }), "Remove from sidebar (1 tab open)", "plural keeps the closing paren");
eq(translate("en", "không có trong từ điển"), "không có trong từ điển", "missing entry falls back");

// Source files: every literal tr("...") key has an English entry, and every entry is used.
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e: { isDirectory(): boolean; name: string }) =>
    e.isDirectory() ? files(`${dir}/${e.name}`) : [`${dir}/${e.name}`],
  );
const sources = files("src").filter((f) => /\.tsx?$/.test(f) && !/(\.check|\/en|\/i18n|\/translate)\.ts$/.test(f));
const text = sources.map((f) => readFileSync(f, "utf8")).join("\n");
const literal = (q: string) => new RegExp(`\\btr\\(\\s*${q}((?:[^${q}\\\\]|\\\\.)*)${q}`, "g");
const used = new Set<string>();
for (const q of ['"', "'"])
  for (const m of text.matchAll(literal(q))) used.add(JSON.parse(`"${m[1].replaceAll('\\"', '"').replaceAll("\\'", "'").replaceAll('"', '\\"')}"`));
const missing = [...used].filter((k) => !(k in en));
eq(missing, [], "keys used in source without an English entry");
// Keys the code reaches by a variable (a status word, a theme tagline) only need to appear as a literal. The Office's
// plain JS (scene.js) counts here: the app translates the map names and sets it exports (OFFICE_MAPS).
const office = files("src/office")
  .filter((f) => f.endsWith(".js"))
  .map((f) => readFileSync(f, "utf8"))
  .join("\n");
const unused = Object.keys(en).filter((k) => !used.has(k) && !(text + office).includes(JSON.stringify(k).slice(1, -1)));
eq(unused, [], "English entries no source file uses");

// A key and each form of its English text carry the same `{name}` placeholders.
const names = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
for (const [key, value] of Object.entries(en)) {
  for (const form of value.split("|")) eq(names(form), names(key), `placeholders of "${key}"`);
}
console.log("i18n ok");
