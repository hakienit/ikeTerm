// Every Tauri command the page calls by name is registered in the app. The e2e mock answers any name, so a missing one shows nowhere else.
// Usage: node scripts/commands.check.mjs
import { readdirSync, readFileSync } from "node:fs";

const lib = readFileSync("src-tauri/src/lib.rs", "utf8");
const list = lib
  .slice(lib.indexOf("generate_handler!["))
  .split("]")[0]
  .replace(/\/\/.*/g, "");
const registered = new Set([...list.slice(list.indexOf("[") + 1).matchAll(/(\w+)\s*(?:,|$)/g)].map((m) => m[1]));

const missing = [];
let called = 0;
for (const file of readdirSync("src", { recursive: true }).filter((f) => /\.tsx?$/.test(f) && !f.endsWith(".check.ts"))) {
  // the name may stand on the next line; a type argument may hold brackets of its own
  for (const [, name] of readFileSync(`src/${file}`, "utf8").matchAll(/\binvoke(?:<[^;"'`]*?>)?\(\s*["'`](\w+)["'`]/g)) {
    called++;
    if (!registered.has(name)) missing.push(`src/${file}: ${name}`);
  }
}
if (registered.size < 100 || called < 100) throw new Error(`commands.check reads too little: ${registered.size} registered, ${called} calls`);
if (missing.length) {
  console.error(`commands the page calls and lib.rs does not register:\n${missing.join("\n")}`);
  process.exit(1);
}
console.log(`commands.check: ok (${called} calls, ${registered.size} commands)`);
