// Run: node --experimental-strip-types src/lib/botPress.check.ts
import { cardSize, cardState, cardText, keyIn, outcomes, settled, SETTLE_MS, tail, theirMarks, type Decided, type Saved } from "./botPress.ts";
import type { BotTurn } from "./bot.ts";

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
eq(outcomes(d), { "1:1": "dismissed by the user", "1:0": "made", "1:2": "the result is unknown" }, "what the bot is told");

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
const disk: Saved<{ key: string; id: string }> = { turns: [offer, more, offer], done: { "0:1": "made" }, watch: [], pressing: ["2:0"], declined: ["2:1"] };
const mine = [ask, offer, more, offer];
const none = { done: {}, declined: [], watch: [] };
const nobody = new Set<string>();
const from = (turns: BotTurn[], there: typeof disk, mineNow: object = {}, sent = nobody, closed = nobody) =>
  theirMarks(turns, { ...none, ...mineNow }, there, sent, closed);
eq(from(mine, disk), { done: { "1:1": "made" }, theirs: ["3:0"], declined: ["3:1"], watch: [] }, "the marks, under my keys");
eq(from(mine, disk, { declined: ["3:1"] }, new Set(["3:0"])), { done: { "1:1": "made" }, theirs: [], declined: [], watch: [] }, "nothing twice");
eq(from([ask, offer], { ...disk, turns: [] }), { done: {}, theirs: [], declined: [], watch: [] }, "a copy that started again");
// words and what is watched: the last words of a card stay, and the other copy's watch is carried
const card = [ask, offer];
const over = { turns: card, done: { "1:0": "ended" }, watch: [], pressing: [], declined: [] };
const running = { ...over, done: { "1:0": "made" }, watch: [{ key: "1:0", id: "tk-1" }] };
eq(from(card, over, { done: { "1:0": "made" } }).done, { "1:0": "ended" }, "their last words replace mine");
eq(from(card, running, { done: { "1:0": "ended" } }).done, {}, "words from before the end do not");
eq(from(card, { ...running, watch: [] }, { done: { "1:0": "ended" } }, nobody, new Set(["1:0"])).done, {}, "nor on a card I closed");
eq(from(card, running).watch, [{ key: "1:0", id: "tk-1" }], "their watch is kept");
eq([from(card, running, {}, nobody, new Set(["1:0"])).watch, from(card, running, { watch: running.watch }).watch], [[], []], "not mine twice");
// the same answer to a later message has its own id: a mark of the earlier one is not taken for it
const [one, two] = [
  { ...offer, id: "bot-1" },
  { ...offer, id: "bot-2" },
];
const earlier = { turns: [ask, one, ask], done: {}, watch: [], pressing: ["1:0"], declined: ["1:1"] };
eq(from([ask, one, ask, two], earlier), { done: {}, theirs: ["1:0"], declined: ["1:1"], watch: [] }, "of two equal answers");
// sent by one copy and dismissed in another: unknown, for the page and for the bot
const both = { done: {}, declined: ["1:0"], pressing: ["1:0"], lost: ["1:0"] };
eq([cardState("1:0", both), outcomes(both)["1:0"]], ["unknown", "the result is unknown"], "never dismissed");
// another copy gave the Việc while this one read it: its mark is there before this one can call the card out of date
const given = { turns: card, done: {}, watch: [], pressing: ["1:0"], declined: [] };
const join = (there: Saved<{ key: string }>) => {
  const m = theirMarks(card, none, there, nobody, nobody);
  return { done: m.done, declined: m.declined, pressing: m.theirs, lost: m.theirs };
};
eq(cardState("1:0", join(given)), "unknown", "sent there: a press here is refused");
const ended = join({ ...given, pressing: [], done: { "1:0": "given" } });
eq([cardState("1:0", ended), ended.done["1:0"]], ["done", "given"], "given there: its words stay");
console.log("botPress.check: ok");
