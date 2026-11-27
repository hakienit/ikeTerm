// The choices of a prompt Claude Code shows at the bottom of a tab's terminal: a permission prompt ("Do you want to
// proceed?" with numbered options) or a question with options of its own. Read from the screen text, so the app can offer
// the same options outside the terminal and send the number of the one picked. Pure code: promptChoices.check.ts.

export type PromptOption = { key: string; label: string };
export type PromptChoices = {
  question: string;
  options: PromptOption[];
  /** Lines above the question that say what is asked (the command, the file), without tips and rules. */
  context: string[];
  /** The option numbers for a permission prompt, found by their words; null when the prompt has no such option. */
  allow: string | null;
  always: string | null;
  deny: string | null;
};

const OPTION = /^\s*(?:❯|>)?\s*(\d{1,2})\.\s+(.*\S)\s*$/;
const FOOTER = /^\s*$|esc to|enter to|tab to|to cancel|to confirm|to select|to navigate/i;
const RULE = /^[\s─━╌┄═-]+$/;
const ALWAYS = /don['’]t ask again|allow all|always/i;

/** The prompt at the bottom of these screen lines, or null when the bottom is not a list of numbered options. */
export function promptChoices(lines: string[]): PromptChoices | null {
  let end = lines.length - 1;
  while (end >= 0 && FOOTER.test(lines[end]) && !OPTION.test(lines[end])) end--;
  if (end < 0 || !OPTION.test(lines[end])) return null;
  let start = end;
  while (start > 0 && OPTION.test(lines[start - 1])) start--;
  const options = lines.slice(start, end + 1).map((l) => {
    const m = OPTION.exec(l)!;
    return { key: m[1], label: m[2].trim() };
  });
  if (options[0].key !== "1") return null;
  let q = start - 1;
  while (q >= 0 && !lines[q].trim()) q--;
  const question = q >= 0 ? lines[q].trim() : "";
  const context: string[] = [];
  for (let i = q - 1; i >= 0 && context.length < 8; i--) {
    const l = lines[i].trim();
    if (l.startsWith("⏺") || /^─{3,}/.test(l)) break;
    if (!l || RULE.test(l) || /^tip:/i.test(l)) continue;
    context.unshift(l);
  }
  const find = (test: (label: string) => boolean) => options.find((o) => test(o.label))?.key ?? null;
  return {
    question,
    options,
    context,
    allow: find((l) => /^yes\b/i.test(l) && !ALWAYS.test(l) && !/auto mode/i.test(l)),
    always: find((l) => /^yes\b/i.test(l) && ALWAYS.test(l)),
    deny: find((l) => /^no\b/i.test(l)),
  };
}
