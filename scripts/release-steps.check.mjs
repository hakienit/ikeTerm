// A release may not hold store step 29 (the audit record, V1-2) without step 30 (the cost of a Việc, V1-3):
// the PM decided on 2026-12-12 that step 30 raises the store floor so a host of V1-2 never shows a short cost.
// `node scripts/release-steps.check.mjs` checks src-tauri/src/host/store.rs; `--self` checks the rule on fixtures.
import { readFileSync } from "node:fs";

export const missing = (src) => {
  const has = (n) => new RegExp(`INSERT INTO store_floor VALUES \\(${n},`).test(src);
  return has(29) && !has(30) ? "store step 29 (V1-2) is in the store but step 30 (V1-3) is not: do not release (docs/v1-3-read-model-spec.md 3.13)" : "";
};

if (process.argv.includes("--self")) {
  const a = "INSERT INTO store_floor VALUES (28, 28);";
  const b = "INSERT INTO store_floor VALUES (29, 29);";
  const c = "INSERT INTO store_floor VALUES (30, 30);";
  const ok = !missing(a) && !missing(a + b + c) && !!missing(a + b) && !missing("");
  if (!ok) {
    console.error("release-steps self-check failed");
    process.exit(1);
  }
  console.log("release-steps self ok");
} else {
  const m = missing(readFileSync(new URL("../src-tauri/src/host/store.rs", import.meta.url), "utf8"));
  if (m) {
    console.error(m);
    process.exit(1);
  }
  console.log("release-steps ok");
}
