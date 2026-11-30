// Run: node --experimental-strip-types src/lib/promptChoices.check.ts
import { promptChoices } from "./promptChoices.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};

// Claude Code 2.1.332's Bash prompt, as read from a real run (haiku, --permission-mode default)
const bash = [
  "Bash command",
  'Tip: auto mode handles these prompts for you — choose "switch to auto mode" below',
  "Create directory zz-probe-two in current working directory",
  "╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌",
  "rtk mkdir zz-probe-two",
  "╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌╌",
  "This command requires approval",
  "",
  "Do you want to proceed?",
  " ❯ 1. Yes",
  "   2. Yes, and don’t ask again for: rtk mkdir *",
  "   3. Yes, and switch to auto mode · auto mode handles these prompts for you",
  "   4. No",
  "",
  "Esc to cancel · Tab to amend",
];
const p = promptChoices(bash)!;
eq(p.question, "Do you want to proceed?", "the question is the line above the options");
eq(
  p.options.map((o) => [o.key, o.label]),
  [
    ["1", "Yes"],
    ["2", "Yes, and don’t ask again for: rtk mkdir *"],
    ["3", "Yes, and switch to auto mode · auto mode handles these prompts for you"],
    ["4", "No"],
  ],
  "options",
);
eq([p.allow, p.always, p.deny], ["1", "2", "4"], "allow, always and deny are found by their words, not their place");
eq(
  p.context,
  ["Bash command", "Create directory zz-probe-two in current working directory", "rtk mkdir zz-probe-two", "This command requires approval"],
  "what is asked, without tips, rules and blank lines",
);

// a prompt with only yes and no: "always" is not there, and 2 is No
const yn = promptChoices(["Do you want to make this edit to a.ts?", "❯ 1. Yes", "  2. No"])!;
eq([yn.allow, yn.always, yn.deny], ["1", null, "2"], "no always option when the prompt has none");

// an edit prompt that allows all edits for the session
const edit = promptChoices([
  "Do you want to make this edit?",
  "❯ 1. Yes",
  "  2. Yes, allow all edits during this session (shift+tab)",
  "  3. No, and tell Claude what to do differently (esc)",
])!;
eq([edit.always, edit.deny], ["2", "3"], "allow all edits counts as always");

// a question with options of its own (AskUserQuestion): no allow/deny words
const q = promptChoices(["Which database should we use?", "❯ 1. Postgres", "  2. SQLite", "  3. Type something."])!;
eq([q.question, q.options.length, q.allow, q.deny], ["Which database should we use?", 3, null, null], "a question's own options");

// nothing numbered at the bottom: no prompt
eq(promptChoices(["⏺ Done.", "", "> "]), null, "no options, no prompt");
// numbered lines higher up that the screen moved past are not the prompt
eq(promptChoices(["1. step one", "2. step two", "", "⏺ Working on it", "some output", "more output"]), null, "an old list is not a prompt");
console.log("promptChoices ok");
