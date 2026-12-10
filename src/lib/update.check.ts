// Run: node --experimental-strip-types src/lib/update.check.ts
import { onDownload, percent, sizeText, type UpdateState } from "./update.ts";

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const assert = {
  equal(a: unknown, b: unknown) {
    if (a !== b) throw new Error(`${String(a)} !== ${String(b)}`);
  },
  deepEqual(a: unknown, b: unknown) {
    if (!same(a, b)) throw new Error(`${JSON.stringify(a)} !== ${JSON.stringify(b)}`);
  },
};

const MB = 1024 * 1024;
assert.equal(percent(41 * MB, 66 * MB), 62);
assert.equal(percent(5, 0), null);
assert.equal(percent(5, null), null);
assert.equal(percent(120, 100), 100);

assert.equal(sizeText(41 * MB, 66 * MB), "41 / 66 MB");
assert.equal(sizeText(2.5 * MB, 66 * MB), "2.5 / 66 MB");
assert.equal(sizeText(0, 66 * MB), "0 / 66 MB");
assert.equal(sizeText(12 * MB, null), "12 MB");
assert.equal(sizeText(400, 1000), "0 / 1 KB");
assert.equal(sizeText(300 * 1024, 900 * 1024), "300 / 900 KB");

let s: UpdateState = { phase: "downloading", version: "0.0.2", current: "0.0.1", done: 0, total: null };
s = onDownload(s, { event: "Started", data: { contentLength: 1000 } });
assert.deepEqual(s, { phase: "downloading", version: "0.0.2", current: "0.0.1", done: 0, total: 1000 });
s = onDownload(s, { event: "Progress", data: { chunkLength: 400 } });
s = onDownload(s, { event: "Progress", data: { chunkLength: 100 } });
assert.equal(s.phase === "downloading" && s.done, 500);
// an unknown size stays unknown
const u = onDownload({ phase: "downloading", version: "x", current: "y", done: 0, total: 9 }, { event: "Started", data: {} });
assert.equal(u.phase === "downloading" && u.total, null);
s = onDownload(s, { event: "Finished" });
assert.deepEqual(s, { phase: "installing", version: "0.0.2", current: "0.0.1" });
// events outside a download change nothing
const found: UpdateState = { phase: "found", version: "1", current: "0" };
assert.equal(onDownload(found, { event: "Progress", data: { chunkLength: 1 } }), found);
console.log("update.check ok");
