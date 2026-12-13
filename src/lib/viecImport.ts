// Bringing a tracker ticket or a given old card in as a Việc (docs/v1-4-desktop-board-spec.md 3.6, 13.2): the args are built from a literal of
// the ticket's key, title and link only, so no body, label, state, assignee or token can reach the host. Pure code (no Tauri, no React):
// src/lib/viecImport.check.ts runs it under node. Ticket text is written by other people: it is data, cleaned here, shown as text elsewhere.
import type { Card } from "./taskBoard.ts";
import type { Task } from "./tasks.ts";
import { assignKey, type Ticket } from "./tickets.ts";
import { safeUrl } from "./trace.ts";
import { TITLE_MAX, type ItemCard, type ItemCreate, type ItemType } from "./viec.ts";

/** The longest link the host keeps (`LINK_MAX`). */
const LINK_MAX = 512;

/** The title the host takes: control characters become spaces, trimmed, the first 200 code points. Null when nothing is left. */
export function importTitle(raw: string): string | null {
  const t = raw.replace(/\p{Cc}/gu, " ").trim();
  return t === "" ? null : [...t].slice(0, TITLE_MAX).join("");
}

/**
 * The link the host takes, or null. Refused whole, as the host does (`clean_url`), when the text between `://` and its last `@` holds `/`, `?`, `#`
 * or `\` (that `@` is in the path or the query). Otherwise `safeUrl` (http or https only) with its userinfo, query and fragment emptied, so a token
 * in a tracker link never reaches the host.
 */
export function importLink(raw: string): string | null {
  const t = raw.trim();
  const i = t.indexOf("://");
  if (i >= 0) {
    const rest = t.slice(i + 3);
    const at = rest.lastIndexOf("@");
    if (at >= 0 && /[/?#\\]/.test(rest.slice(0, at))) return null;
  }
  const s = safeUrl(t);
  if (!s) return null;
  const u = new URL(s);
  u.username = "";
  u.password = "";
  u.search = "";
  u.hash = "";
  // what the host's `clean_url` refuses after cleaning (`store/items.rs`): a link over 512 characters, a host that is not plain, a path with a
  // character outside plain URL text (a bar, bracket, brace, caret, quote, angle bracket, backtick, backslash). The create would fail whole.
  const plainHost = /^(?:[A-Za-z0-9._-]+|\[[0-9A-Fa-f:.]+\])(?::\d{1,5})?$/.test(u.host);
  const plainPath = /^[A-Za-z0-9\-._~!$&'()*+,;=%:/]*$/.test(u.pathname);
  return u.href.length <= LINK_MAX && plainHost && plainPath ? u.href : null;
}

/**
 * `item.create` args for a ticket: exactly `title`, `type`, `source { tracker, key, url? }`, then `status` and `repo` when chosen. Null for a ticket with
 * no title (nothing is sent). A link that does not pass is left out and the rest stays.
 */
export function importArgs(
  ticket: Pick<Ticket, "title" | "key" | "source" | "url">,
  o: { type?: ItemType; status?: "backlog" | "todo"; repo?: string } = {},
): ItemCreate | null {
  const title = importTitle(ticket.title);
  if (title === null) return null;
  const url = importLink(ticket.url);
  const args: ItemCreate = { title, type: o.type ?? "task", source: { tracker: ticket.source, key: ticket.key, ...(url ? { url } : {}) } };
  if (o.status) args.status = o.status;
  const repo = o.repo?.trim();
  if (repo) args.repo = repo;
  return args;
}

/**
 * The loaded Việc a ticket was already imported as: the same `source.tracker` and `source.key`, and, when both the ticket's cleaned link and the Việc's
 * source link are present, the same link (a GitHub key `#12` is not unique across repos). When either link is absent, tracker and key decide. Null when none.
 */
export function importedAs(ticket: Pick<Ticket, "key" | "source" | "url">, cards: ItemCard[]): ItemCard | null {
  const url = importLink(ticket.url);
  return (
    cards.find((c) => {
      const s = c.item.source;
      return !!s && s.tracker === ticket.source && s.key === ticket.key && (!url || !s.url || s.url === url);
    }) ?? null
  );
}

/** The root Lượt giao (no `run`, no `plan`) a given old card stands for: found by its `job` id, else by its `card` id `<repo>|<key>`. Null for a card never given. */
export function legacyTask(card: Pick<Card, "given" | "repo" | "ticket">, tasks: Task[]): Task | null {
  if (!card.given) return null;
  const roots = tasks.filter((t) => !t.run && !t.plan);
  const jobId = card.given.jobId;
  const byJob = jobId ? roots.find((t) => t.legacy?.kind === "job" && t.legacy.id === jobId) : undefined;
  if (byJob) return byJob;
  const id = assignKey(card.repo, card.ticket.key);
  return roots.find((t) => t.legacy?.kind === "card" && t.legacy.id === id) ?? null;
}

/**
 * What linking offers for an old card: its root Lượt giao, or null. Null too for a card whose work ended (its derived `column` is `done`: the job
 * closed): the host refuses a link to a Xong Việc, so it is imported with no link.
 */
export const importOffer = (card: Pick<Card, "given" | "repo" | "ticket" | "column">, tasks: Task[]): { link: string | null } => ({
  link: card.column === "done" ? null : (legacyTask(card, tasks)?.id ?? null),
});
