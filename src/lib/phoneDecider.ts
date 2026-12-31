/**
 * A decision made on the phone page records `phone:<device id>`; a row from before holds `phone:<name>`. An audit row of a phone holds the actor
 * `phone` and the id beside it. The page says the paired phone's name, from the list of this machine's phone page, and never an id.
 * Pure: src/lib/phoneDecider.check.ts runs it under node.
 */
import type { Tr } from "./automaticStop.ts";

/** What was looked up: an id's name, or null for a phone that is no longer paired. No entry: not known. */
export type Phones = ReadonlyMap<string, string | null>;
export const NO_PHONES: Phones = new Map();

/** A paired phone's id as the host makes it. Anything else after `phone:` is a name. */
export const isDeviceId = (s: string): boolean => /^dev-[0-9a-f]{12}$/.test(s);

const deviceId = (s: unknown): string | undefined => (typeof s === "string" && isDeviceId(s) ? s : undefined);
/** The phone a decider's text names by id. */
export const deviceOf = (by: unknown): string | undefined => (typeof by === "string" && by.startsWith("phone:") ? deviceId(by.slice(6)) : undefined);
export const auditDevice = (row: { actor: string; deciderId?: string | null }): string | undefined =>
  row.actor === "phone" ? deviceId(row.deciderId) : undefined;

type Line = { type?: string; data?: Record<string, unknown> | null };
/** The lines a person made on the phone; the others only name one. */
const BY_YOU = ["phone.web_decided", "automatic.stopped"];
/** Such a line and any `phone.*` line name the phone by `device`; `name`, when the line holds one, is what the phone was called then. */
const named = (e: Line) => (typeof e.data?.name === "string" && e.data.name ? e.data.name : undefined);
const onLine = (e: Line) => ((e.type?.startsWith("phone.") || BY_YOU.includes(e.type ?? "")) && typeof e.data?.device === "string" ? e.data.device : undefined);
export const eventDevices = (e: Line): (string | undefined)[] => [
  deviceOf(e.data?.decidedBy),
  deviceOf(e.data?.by),
  named(e) ? undefined : deviceId(onLine(e)),
];

/** The ids still to look up, as one text. `local`: the rows are of this machine's host; another host's phones are not read by this app. */
export const toAsk = (local: boolean, ids: readonly (string | undefined)[], held: Phones): string =>
  local ? [...new Set(ids.filter((id): id is string => !!id && !held.has(id)))].sort().join(" ") : "";

/** What a list read after those ids were seen says of them. */
export const lookedUp = (asked: readonly string[], devices: readonly { id: string; name: string }[]): Phones =>
  new Map(asked.map((id) => [id, devices.find((d) => d.id === id)?.name ?? null]));

/** "You, on the phone …" for what stands after `phone:`, or an audit row's decider id. */
export function phoneWords(tr: Tr, who: string, phones: Phones): string {
  const name = isDeviceId(who) ? phones.get(who) : who || undefined;
  if (name === null) return tr("bạn, trên điện thoại đã gỡ");
  return name === undefined ? tr("bạn, trên điện thoại") : tr("bạn, trên điện thoại {name}", { name });
}

/**
 * The phone a line names, in words and never by its id; undefined: the line names none. Only a decision or a stop says "bạn": on any other line
 * (a wrong PIN, a removal) who held the phone is not known.
 */
export function lineWords(tr: Tr, e: Line, phones: Phones): string | undefined {
  const device = onLine(e);
  if (device === undefined) return;
  const name = named(e) ?? phones.get(device);
  const mine = BY_YOU.includes(e.type ?? "");
  if (name === null) return mine ? tr("bạn, trên điện thoại đã gỡ") : tr("điện thoại đã gỡ");
  if (name === undefined) return mine ? tr("bạn, trên điện thoại") : tr("một điện thoại");
  return mine ? tr("bạn, trên điện thoại {name}", { name }) : tr("điện thoại {name}", { name });
}
