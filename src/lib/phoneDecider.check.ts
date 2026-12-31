// Run: node --experimental-strip-types src/lib/phoneDecider.check.ts
// @ts-expect-error The project has no @types/node. Node runs this file.
import { readFileSync } from "node:fs";
import { auditDevice, deviceOf, eventDevices, lineWords, lookedUp, NO_PHONES, phoneWords, toAsk } from "./phoneDecider.ts";
import { translate } from "./translate.ts";

const eq = (got: unknown, want: unknown, why: string) => {
  const [a, b] = [JSON.stringify(got), JSON.stringify(want)];
  if (a !== b) throw new Error(`${why}: got ${a}, want ${b}`);
};
const vi = (key: string, p?: Record<string, string | number>) => translate("vi", key, p);
const en = (key: string, p?: Record<string, string | number>) => translate("en", key, p);

const named = "dev-0123456789ab";
const gone = "dev-ffffffffffff";
const phones = lookedUp([named, gone], [{ id: named, name: "Pixel" }]);

eq(
  [named, gone, "dev-aaaaaaaaaaaa", "Ike's iPhone"].map((who) => phoneWords(vi, who, phones)),
  ["bạn, trên điện thoại Pixel", "bạn, trên điện thoại đã gỡ", "bạn, trên điện thoại", "bạn, trên điện thoại Ike's iPhone"],
  "named, removed, not read, an old name",
);
eq([phoneWords(vi, named, NO_PHONES), phoneWords(vi, "", phones)], ["bạn, trên điện thoại", "bạn, trên điện thoại"], "nothing to say by");
eq([phoneWords(en, gone, phones), phoneWords(en, named, NO_PHONES)], ["you, on a removed phone", "you, on the phone"], "English");

// only an id of the host's own form is one: a name that looks near stays a name
eq(
  [`phone:${named}`, "phone:dev-0123", "phone:dev-0123456789AB", "phone:Pixel", "desktop", 7].map(deviceOf),
  [named, undefined, undefined, undefined, undefined, undefined],
  "ids",
);
eq(
  [
    { actor: "phone", deciderId: named },
    { actor: "phone", deciderId: null },
    { actor: "desktop:ana", deciderId: named },
  ].map(auditDevice),
  [named, undefined, undefined],
  "audit",
);
eq(eventDevices({ data: { decidedBy: `phone:${named}`, by: `phone:${gone}` } }), [named, gone, undefined], "event");

// a line of the phone page: its own name when it holds one, else the phone is looked up by `device`
const line = (data: Record<string, unknown>, type = "phone.web_decided") => ({ type, data });
eq(
  [line({ device: named }), line({ device: gone, name: "Máy cũ" })].map((e) => eventDevices(e).at(-1)),
  [named, undefined],
  "a line with a name is not looked up",
);
eq(
  [line({ device: named }), line({ device: gone }), line({ device: gone, name: "Máy cũ" }), line({ device: "ph-1" })].map((e) => lineWords(vi, e, phones)),
  ["bạn, trên điện thoại Pixel", "bạn, trên điện thoại đã gỡ", "bạn, trên điện thoại Máy cũ", "bạn, trên điện thoại"],
  "lines",
);
const wrong = (data: Record<string, unknown>) => line(data, "phone.pin_wrong");
eq(
  [wrong({ device: named }), wrong({ device: gone }), wrong({ device: gone, name: "Máy cũ" }), wrong({ device: "ph-1" })].map((e) => lineWords(vi, e, phones)),
  ["điện thoại Pixel", "điện thoại đã gỡ", "điện thoại Máy cũ", "một điện thoại"],
  "no decision, no bạn",
);
eq(lineWords(vi, wrong({ device: named }), NO_PHONES), "một điện thoại", "list not read, or another host");
const stop = line({ channel: "phone", device: named }, "automatic.stopped");
eq([lineWords(vi, stop, phones), eventDevices(stop)[2]], [phoneWords(vi, named, phones), named], "a stop pressed on the phone");
eq(lineWords(vi, line({ channel: "desktop" }, "automatic.stopped"), phones), undefined, "a stop pressed on the Desktop");
eq([lineWords(vi, line({ kind: "stop" }), phones), lineWords(vi, line({ device: named }, "host.other"), phones)], [undefined, undefined], "no phone");

eq(toAsk(true, [gone, undefined, named, gone], NO_PHONES), `${named} ${gone}`, "once each");
eq(toAsk(true, [named, gone], phones), "", "looked up already");
eq(toAsk(true, ["dev-aaaaaaaaaaaa", named], phones), "dev-aaaaaaaaaaaa", "a new one");
eq(toAsk(false, [named], NO_PHONES), "", "another host's ids are never looked up in this machine's list");

// the form of an id is the host's: held to where it makes one
const store = readFileSync(new URL("../../src-tauri/src/host/store.rs", import.meta.url), "utf8");
for (const part of ['PhoneDevice { id: new_id("dev")?', "let mut b = [0u8; 6];", 'format!("{prefix}-{}", b.iter().map(|x| format!("{x:02x}"))'])
  if (!store.includes(part)) throw new Error(`store.rs no longer writes "${part}": see the form of a device id`);

console.log("phoneDecider: ok");
