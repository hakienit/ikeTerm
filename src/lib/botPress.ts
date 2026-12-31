// The press rules of a proposal card of the bot (docs/v6-bot-tools-spec.md, AC28 to AC30). A card's key is "turn:proposal". Pure, so
// botPress.check.ts runs it.
import type { BotTurn } from "./bot.ts";
import { visible } from "./transcript.ts";

/** A card's text as the owner reads it: every hidden character as its code. The joiners and the emoji mark too, which `visible` keeps. */
export const cardText = (text: string) => visible(text).replace(/\u200c|\u200d|\ufe0f/g, (c) => `⟨U+${c.charCodeAt(0).toString(16).toUpperCase()}⟩`);

/** The size of a card's text, in the unit of the limits. */
export const cardSize = (text: string) => {
  const n = new TextEncoder().encode(text).length;
  return n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KiB`;
};

/** How long a card's buttons are off after the card showed or moved. */
export const SETTLE_MS = 1000;
export const settled = (mark: number, now: number) => now - mark >= SETTLE_MS;

export type CardState = "waiting" | "sending" | "unknown" | "declined" | "done";
/**
 * What was decided of the cards. `pressing`: sent, no result yet. `lost`: those of `pressing` whose result will not come: the command failed, or
 * an earlier launch or another copy of the app sent it.
 */
export type Decided = { done: Record<string, string>; declined: string[]; pressing: string[]; lost: string[] };

export function cardState(key: string, d: Decided): CardState {
  if (key in d.done) return "done";
  if (d.declined.includes(key)) return "declined";
  if (d.lost.includes(key)) return "unknown";
  return d.pressing.includes(key) ? "sending" : "waiting";
}

/** What the bot is told became of its proposals, by key. */
export const outcomes = (d: Decided): Record<string, string> => ({
  ...Object.fromEntries(d.lost.map((k) => [k, "the result is unknown"])),
  ...Object.fromEntries(d.declined.map((k) => [k, "dismissed by the user"])),
  ...d.done,
});

export type Saved<M extends { key: string }> = { turns: BotTurn[]; done: Record<string, string>; watch: M[]; pressing: string[]; declined: string[] };

/** What is kept on disk: the newest `max` turns. Keys count turns, so the whole head is cut and they move with it. */
export function tail<M extends { key: string }>(s: Saved<M>, max: number): Saved<M> {
  const cut = Math.max(0, s.turns.length - max);
  const keep = (k: string) => +k.split(":")[0] >= cut;
  const shift = (k: string) => `${+k.split(":")[0] - cut}:${k.split(":")[1]}`;
  const keys = (list: string[]) => list.filter(keep).map(shift);
  return {
    turns: s.turns.slice(cut),
    done: Object.fromEntries(
      Object.entries(s.done)
        .filter(([k]) => keep(k))
        .map(([k, v]) => [shift(k), v]),
    ),
    watch: s.watch.filter((m) => keep(m.key)).map((m) => ({ ...m, key: shift(m.key) })),
    pressing: keys(s.pressing),
    declined: keys(s.declined),
  };
}

/** The key a card of the turns `from` has in `to`, another copy of the conversation: the equal turn, counted from the last one. */
export function keyIn(key: string, from: BotTurn[], to: BotTurn[]): string | null {
  const [i, j] = key.split(":").map(Number);
  const same = JSON.stringify(from[i]);
  let later = from.slice(i + 1).filter((t) => JSON.stringify(t) === same).length;
  for (let k = to.length - 1; k >= 0; k--) if (JSON.stringify(to[k]) === same && later-- === 0) return `${k}:${j}`;
  return null;
}

/**
 * A press held against what is on disk, which a second copy of the app may have written since this one read it. `taken`: the card was sent or
 * decided there. `sent`: the cards sent there, as keys of this copy, so that they stay on disk when this copy writes.
 */
export function elsewhere<M extends { key: string }>(key: string, turns: BotTurn[], disk: Saved<M>): { taken: boolean; sent: string[] } {
  const there = keyIn(key, turns, disk.turns);
  const out = [...disk.pressing, ...Object.keys(disk.done)];
  return {
    taken: there !== null && (out.includes(there) || disk.declined.includes(there)),
    sent: out.flatMap((k) => keyIn(k, disk.turns, turns) ?? []),
  };
}
