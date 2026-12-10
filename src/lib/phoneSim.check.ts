// Run: node --experimental-strip-types src/lib/phoneSim.check.ts
import { DEVICES, fitZoom } from "./phoneSim.ts";

function eq(what: string, a: unknown, b: unknown) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
}

eq("a big window keeps the real size", fitZoom(DEVICES.ios, 1600, 1200), 1);
eq("a short window shrinks to fit the height", fitZoom(DEVICES.ios, 1600, 426), 0.5);
eq("a narrow window shrinks to fit the width", fitZoom(DEVICES.android, 206, 2000), 0.5);
eq("never below the host's limit", fitZoom(DEVICES.ios, 10, 10), 0.25);
eq("nonsense is the real size", fitZoom(DEVICES.ios, NaN, 800), 1);
eq("two devices", Object.keys(DEVICES), ["ios", "android"]);
console.log("phoneSim.check: ok");
