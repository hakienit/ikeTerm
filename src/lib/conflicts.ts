// A conflicted file's text split at git's conflict markers, and the text once every conflict is settled.
// Pure code: src/lib/conflicts.check.ts runs it under node.

export type Segment =
  { kind: "same"; text: string } | { kind: "conflict"; ours: string; theirs: string; base: string | null; oursLabel: string; theirsLabel: string };

/** How one conflict is settled: one side, both (mine then theirs), or text typed by hand. Null: not yet. */
export type Pick = "ours" | "theirs" | "both" | { text: string } | null;

/** Lines with their own line end kept, so a CRLF file stays CRLF and a missing final newline stays missing. */
const linesOf = (text: string) => text.match(/[^\n]*\n|[^\n]+$/g) ?? [];
const marker = (line: string, m: string) => line.startsWith(m) && (line.length === m.length || /[\s]/.test(line[m.length]));
const label = (line: string, m: string) => line.slice(m.length).trim();

/** Splits at `<<<<<<<`, `|||||||` (diff3's common ancestor), `=======` and `>>>>>>>`. A block that never closes is text. */
export function parseConflicts(text: string): Segment[] {
  const out: Segment[] = [];
  let same = "";
  const lines = linesOf(text);
  for (let i = 0; i < lines.length; i++) {
    if (!marker(lines[i], "<<<<<<<")) {
      same += lines[i];
      continue;
    }
    // Find the whole block first; a broken one stays plain text.
    let j = i + 1;
    let ours = "";
    let base: string | null = null;
    let theirs = "";
    let part: "ours" | "base" | "theirs" = "ours";
    let closed = -1;
    for (; j < lines.length; j++) {
      const l = lines[j];
      if (part === "ours" && marker(l, "|||||||")) {
        part = "base";
        base = "";
      } else if (part !== "theirs" && marker(l, "=======")) part = "theirs";
      else if (part === "theirs" && marker(l, ">>>>>>>")) {
        closed = j;
        break;
      } else if (part === "ours") ours += l;
      else if (part === "base") base += l;
      else theirs += l;
    }
    if (closed < 0) {
      same += lines[i];
      continue;
    }
    if (same) out.push({ kind: "same", text: same });
    same = "";
    out.push({ kind: "conflict", ours, theirs, base, oursLabel: label(lines[i], "<<<<<<<"), theirsLabel: label(lines[closed], ">>>>>>>") });
    i = closed;
  }
  if (same) out.push({ kind: "same", text: same });
  return out;
}

export const conflictCount = (segs: Segment[]) => segs.filter((s) => s.kind === "conflict").length;

/** The settled text, or null while a conflict is not picked. `picks` runs along `segs`. */
export function resolvedText(segs: Segment[], picks: Pick[]): string | null {
  let out = "";
  for (const [i, s] of segs.entries()) {
    if (s.kind === "same") {
      out += s.text;
      continue;
    }
    const p = picks[i];
    if (p === null || p === undefined) return null;
    out += p === "ours" ? s.ours : p === "theirs" ? s.theirs : p === "both" ? s.ours + s.theirs : p.text;
  }
  return out;
}
