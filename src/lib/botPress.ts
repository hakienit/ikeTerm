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
  // a card sent by one copy of the app and dismissed in another was sent: it never reads as dismissed
  if (d.lost.includes(key)) return "unknown";
  if (d.declined.includes(key)) return "declined";
  return d.pressing.includes(key) ? "sending" : "waiting";
}

/** What the bot is told became of its proposals, by key. */
export const outcomes = (d: Decided): Record<string, string> => ({
  ...Object.fromEntries(d.declined.map((k) => [k, "dismissed by the user"])),
  ...Object.fromEntries(d.lost.map((k) => [k, "the result is unknown"])),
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
 * What storage holds of the cards of `turns` that this page (`mine`) lacks, under its own keys: a second copy of the app writes there too.
 * `theirs`: sent there, with no result. `sent`: the cards this page sent or knows as sent. `closed`: the cards it stopped watching.
 */
export function theirMarks<M extends { key: string }>(
  turns: BotTurn[],
  mine: Pick<Saved<M>, "done" | "declined" | "watch">,
  disk: Saved<M>,
  sent: ReadonlySet<string>,
  closed: ReadonlySet<string>,
) {
  const here = (k: string) => keyIn(k, disk.turns, turns) ?? [];
  const watched = disk.watch.flatMap((m) => {
    const key = keyIn(m.key, disk.turns, turns);
    return key ? [{ ...m, key }] : [];
  });
  const done: Record<string, string> = {};
  for (const [k, words] of Object.entries(disk.done)) {
    const key = keyIn(k, disk.turns, turns);
    if (!key || mine.done[key] === words) continue;
    // words of a card watched no more are its last ones: they replace those this page has from before
    if (!(key in mine.done) || (!closed.has(key) && !watched.some((m) => m.key === key))) done[key] = words;
  }
  const free = (k: string) => !sent.has(k) && !(k in mine.done) && !(k in done);
  return {
    done,
    theirs: disk.pressing.flatMap(here).filter(free),
    declined: disk.declined.flatMap(here).filter((k) => free(k) && !mine.declined.includes(k)),
    watch: watched.filter((m) => !closed.has(m.key) && !mine.watch.some((w) => w.key === m.key)),
  };
}
