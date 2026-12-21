// The rule-free helpers of the Gate C scans (docs/v2-agent-definitions-spec.md 26.1 decision 12, IKE-350): the source without its comments, the calls of a word,
// and the buttons with no `type="button"`. They hold no rule and no list: the scans of src/lib/workflowUses.check.ts (V2-7) and src/lib/agentBoard.check.ts (V2-8)
// each keep their own. Pure code (no Tauri, no React, no fs). Moved unchanged from workflowUses.check.ts; only `export` is added.

/** The source without its comments (a word in a comment is no call). */
export const code = (src: string): string => src.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|\s)\/\/.*$/gm, "$1");

/** Each use of the word `name` in `src`: the text of its first argument when it is called (a nested generic `<A<B>>` is skipped), or null when it is only mentioned. */
export function uses(src: string, name: string): (string | null)[] {
  const out: (string | null)[] = [];
  for (const m of src.matchAll(new RegExp(`(?<![\\w.$])${name}\\b`, "g"))) {
    if (/\bconst\s+$/.test(src.slice(0, m.index))) continue; // the declaration of a wrapper is no use of it
    let i = (m.index ?? 0) + name.length;
    const skip = () => {
      while (/\s/.test(src[i] ?? "")) i++;
    };
    skip();
    if (src[i] === "<") {
      let depth = 0;
      for (; i < src.length; i++) {
        if (src[i] === "<") depth++;
        else if (src[i] === ">" && src[i - 1] !== "=" && --depth === 0) {
          i++;
          break;
        }
      }
      skip();
    }
    if (src[i] !== "(") {
      out.push(null);
      continue;
    }
    i++;
    let depth = 0;
    let arg = "";
    for (; i < src.length; i++) {
      const c = src[i];
      if ("([{".includes(c)) depth++;
      else if (")]}".includes(c)) {
        if (depth === 0) break;
        depth--;
      } else if (c === "," && depth === 0) break;
      arg += c;
    }
    out.push(arg.trim());
  }
  return out;
}

/** The opening tags of `<Button` and `<button` that have no `type="button"`. */
export function untypedButtons(src: string): { found: number; bad: string[] } {
  const bad: string[] = [];
  let found = 0;
  for (const tag of ["<Button", "<button"]) {
    let from = src.indexOf(tag);
    while (from >= 0) {
      if (!/[A-Za-z]/.test(src[from + tag.length] ?? "")) {
        // the opening tag ends at the first `>` outside braces (an arrow `=>` inside a prop is no end)
        let depth = 0;
        let i = from;
        for (; i < src.length; i++) {
          const c = src[i];
          if (c === "{") depth++;
          else if (c === "}") depth--;
          else if (c === ">" && depth === 0 && src[i - 1] !== "=") break;
        }
        found++;
        if (!/\btype="button"/.test(src.slice(from, i))) bad.push(src.slice(from, from + 60));
      }
      from = src.indexOf(tag, from + 1);
    }
  }
  return { found, bad };
}
