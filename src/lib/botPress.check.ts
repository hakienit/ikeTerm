// Run: node --experimental-strip-types src/lib/botPress.check.ts
import { cardSize, cardState, cardText, elsewhere, keyIn, outcomes, settled, SETTLE_MS, tail, type Decided } from "./botPress.ts";

function eq(a: unknown, b: unknown, what: string) {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
}

eq([settled(100, 100 + SETTLE_MS - 1), settled(100, 100 + SETTLE_MS)], [false, true], "a second");

const d: Decided = { done: { "1:0": "made" }, declined: ["1:1"], pressing: ["1:0", "1:2", "3:0"], lost: ["1:0", "1:2"] };
eq(
  ["1:0", "1:1", "1:2", "3:0", "3:1"].map((k) => cardState(k, d)),
  ["done", "declined", "unknown", "sending", "waiting"],
  "states",
);
eq(outcomes(d), { "1:0": "made", "1:2": "the result is unknown", "1:1": "dismissed by the user" }, "what the bot is told");

const turns = Array.from({ length: 4 }, (_, i) => ({ from: "bot" as const, text: `${i}` }));
eq(
  tail({ turns, done: { "1:0": "a", "3:1": "b" }, watch: [{ key: "1:0" }, { key: "2:0" }], pressing: ["1:2", "2:1"], declined: ["0:0", "3:0"] }, 2),
  { turns: turns.slice(2), done: { "1:1": "b" }, watch: [{ key: "0:0" }], pressing: ["0:1"], declined: ["1:0"] },
  "keys move with the cut",
);
eq(tail({ turns, done: {}, watch: [], pressing: ["1:0"], declined: [] }, 40).pressing, ["1:0"], "no cut");

eq(cardText("a\u200cb\u200dc\ufe0fd\u200be\nf"), "a⟨U+200C⟩b⟨U+200D⟩c⟨U+FE0F⟩d⟨U+200B⟩e\nf", "no hidden character is left");

eq([cardSize("é"), cardSize("x".repeat(1024)), cardSize("x".repeat(128 * 1024))], ["2 B", "1.0 KiB", "128.0 KiB"], "bytes, in KiB");

// another copy of the app writes the same place: its keys count its own turns
const [ask, offer, more] = [
  { from: "user" as const, text: "a" },
  { from: "bot" as const, text: "b" },
  { from: "user" as const, text: "c" },
];
eq([keyIn("1:0", [ask, offer], [ask, offer]), keyIn("1:0", [ask, offer, more], [offer]), keyIn("1:0", [ask, offer], [ask])], ["1:0", "0:0", null], "moved");
eq(keyIn("0:1", [offer, offer], [ask, offer, offer]), "1:1", "of two equal turns, the same one");
const disk = { turns: [offer, more, offer], done: { "0:1": "made" }, watch: [], pressing: ["2:0"], declined: ["2:1"] };
const mine = [ask, offer, more, offer];
eq(elsewhere("3:0", mine, disk), { taken: true, sent: ["3:0", "1:1"] }, "sent there");
eq([elsewhere("3:1", mine, disk).taken, elsewhere("1:1", mine, disk).taken, elsewhere("1:0", mine, disk).taken], [true, true, false], "decided there");
eq(elsewhere("1:0", [ask, offer], { ...disk, turns: [] }), { taken: false, sent: [] }, "a copy that started again");

console.log("botPress.check: ok");
