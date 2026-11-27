// The conversation drawer's messages, shaped for reading: consecutive tool calls fold into one group, a tool call splits into
// its name and arguments. Pure code: src/lib/chatMessages.check.ts runs it under node.

export type ChatMessage = { role: string; text: string; images?: string[]; at?: string | null };
export type ChatItem = { kind: "user" | "agent"; text: string; images: string[]; at?: string } | { kind: "tools"; calls: string[] };

/** Messages as chat items: a run of tool calls is one item. Empty text with no picture is dropped. */
export function chatItems(messages: ChatMessage[]): ChatItem[] {
  const out: ChatItem[] = [];
  for (const m of messages) {
    if (m.role === "tool") {
      const last = out.at(-1);
      if (last?.kind === "tools") last.calls.push(m.text);
      else out.push({ kind: "tools", calls: [m.text] });
    } else if (m.text.trim() !== "" || (m.images ?? []).length > 0)
      out.push({ kind: m.role === "user" ? "user" : "agent", text: m.text, images: m.images ?? [], ...(m.at ? { at: m.at } : {}) });
  }
  return out;
}

/** `Bash(npm test)` as its name and arguments; a line that is not a call is all name. */
export function splitCall(line: string): { name: string; args: string } {
  const m = /^([\w:.-]+)\(([\s\S]*)\)$/.exec(line.trim());
  return m ? { name: m[1], args: m[2] } : { name: line.trim(), args: "" };
}

/** Only these picture sources are shown: data URLs of the formats the digest keeps. */
export const safeImage = (src: string): boolean => /^data:image\/(png|jpeg|gif|webp);base64,[A-Za-z0-9+/=]+$/.test(src);

/** A message's time as the hour and minute, or nothing when it has none. */
export const clockOf = (at: string | undefined): string => {
  const t = at ? Date.parse(at) : NaN;
  return Number.isNaN(t) ? "" : new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
};

/** The messages loaded from the whole transcript, followed by what the live tail has after them. The tail is the last
 * few dozen messages and moves on as the session goes; its overlap with `loaded` is dropped. */
export function mergeTail(loaded: ChatMessage[], tail: ChatMessage[]): ChatMessage[] {
  const last = loaded.at(-1);
  if (!last) return tail;
  const same = (a: ChatMessage, b: ChatMessage) => a.role === b.role && a.text === b.text && (a.at ?? null) === (b.at ?? null);
  let i = tail.length - 1;
  while (i >= 0 && !same(tail[i], last)) i--;
  return [...loaded, ...tail.slice(i + 1)];
}
