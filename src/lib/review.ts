export type DiffLine = {
  text: string;
  kind: "add" | "del" | "ctx" | "meta";
  /** Line number in the new file (old file for deletions). Null on meta lines. */ no: number | null;
};

/** Numbers each line of a `git diff` from its hunk headers, so a comment can say `file:line`. */
export function parseDiff(diff: string): DiffLine[] {
  let oldNo = 0;
  let newNo = 0;
  let inHunk = false;
  // A diff that ends in a newline (an untracked file) would give a last empty line, which is not part of the file.
  return diff
    .replace(/\n$/, "")
    .split("\n")
    .map((text) => {
      const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(text);
      if (hunk) {
        oldNo = Number(hunk[1]);
        newNo = Number(hunk[2]);
        inHunk = true;
        return { text, kind: "meta", no: null };
      }
      if (!inHunk) return { text, kind: "meta", no: null };
      if (text.startsWith("+")) return { text, kind: "add", no: newNo++ };
      if (text.startsWith("-")) return { text, kind: "del", no: oldNo++ };
      if (text.startsWith("\\")) return { text, kind: "meta", no: null };
      oldNo++;
      return { text, kind: "ctx", no: newNo++ };
    });
}

export type SideRow = { left: DiffLine | null; right: DiffLine | null };

/** Unified diff lines as two columns, old left and new right. Deletions pair with the additions that follow them, line by line.
 * A context line sits on both sides. A meta line (`@@`) is `left` only and spans both columns. */
export function sideBySide(lines: DiffLine[]): SideRow[] {
  const rows: SideRow[] = [];
  let dels: DiffLine[] = [];
  let adds: DiffLine[] = [];
  const flush = () => {
    for (let i = 0; i < Math.max(dels.length, adds.length); i++) rows.push({ left: dels[i] ?? null, right: adds[i] ?? null });
    dels = [];
    adds = [];
  };
  for (const l of lines) {
    if (l.kind === "del") {
      if (adds.length > 0) flush();
      dels.push(l);
    } else if (l.kind === "add") adds.push(l);
    else {
      flush();
      rows.push({ left: l, right: l.kind === "ctx" ? l : null });
    }
  }
  flush();
  return rows;
}

export type ReviewComment = { file: string; line: DiffLine; text: string };

/** One prompt for Claude with every comment. A deleted line says so, since its number is from the old file. */
export function reviewPrompt(comments: ReviewComment[]): string {
  const rows = comments.map(({ file, line, text }) => {
    const where = line.kind === "del" ? `${file} (old line ${line.no}, deleted)` : `${file}:${line.no}`;
    return `- ${where}, \`${line.text.slice(1).trim()}\`: ${text}`;
  });
  return `Review comments on my changes. Fix each one:\n${rows.join("\n")}`;
}

/** The prompt that asks Claude to resolve a merge's conflicts: which branch comes in, and which files still conflict. */
export function conflictPrompt(files: string[], into: string | null, from: string | null): string {
  const what = from && into ? `Merging ${from} into ${into} stopped on conflicts.` : "A merge stopped on conflicts.";
  return `${what} Resolve each conflicted file below: keep the intent of both sides, remove the conflict markers, then stage it with git add. Do not commit; I will finish the merge.\n${files.map((f) => `- ${f}`).join("\n")}`;
}
