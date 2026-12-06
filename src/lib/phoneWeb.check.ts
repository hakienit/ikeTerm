// Run: node --experimental-strip-types src/lib/phoneWeb.check.ts
// The phone page (src-tauri/phone-web) cannot use the React components: it copies the app's dark tokens into its own CSS. This keeps the
// copy the same as src/index.css.
// @ts-expect-error The project has no @types/node. Node runs this file.
import { readFileSync } from "node:fs";

const vars = (css: string, block: string) => {
  const start = css.indexOf(block + " {");
  if (start < 0) throw new Error(`no ${block} block`);
  const body = css.slice(start, css.indexOf("}", start));
  return new Map([...body.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
};

const app = vars(readFileSync("src/index.css", "utf8"), ".dark");
const page = vars(readFileSync("src-tauri/phone-web/app.css", "utf8"), ":root");
const appRoot = vars(readFileSync("src/index.css", "utf8"), ":root");
if (page.size === 0) throw new Error("the phone page declares no tokens");
for (const [k, v] of page) {
  const want = app.get(k) ?? appRoot.get(k);
  if (want === undefined) throw new Error(`phone page token ${k} is not one of the app's`);
  if (want !== v) throw new Error(`phone page token ${k}: ${v}, the app has ${want}`);
}
console.log("phoneWeb.check: ok");
