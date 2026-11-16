// Run: node --experimental-strip-types src/lib/stackTrace.check.ts
import { findStackTrace } from "./stackTrace.ts";

const node = ["$ node a.js", "TypeError: x is not a function", "    at f (/a.js:3:5)", "    at Object.<anonymous> (/a.js:9:1)", "$ "];
const py = [
  "$ python a.py",
  "Traceback (most recent call last):",
  '  File "a.py", line 2, in <module>',
  "    1/0",
  "ZeroDivisionError: division by zero",
  "$ ",
];
const old = ["    at old (/o.js:1:1)", "", "", "", "", "", "ok", "$ ls"];

const cases: [string[], string | null][] = [
  [node, "TypeError: x is not a function\n    at f (/a.js:3:5)\n    at Object.<anonymous> (/a.js:9:1)\n$"],
  [py, 'Traceback (most recent call last):\n  File "a.py", line 2, in <module>\n    1/0\nZeroDivisionError: division by zero'],
  [["$ ls", "a b c"], null],
  [[...old, ...node], "TypeError: x is not a function\n    at f (/a.js:3:5)\n    at Object.<anonymous> (/a.js:9:1)\n$"],
];
for (const [lines, want] of cases) {
  const got = findStackTrace(lines);
  if (got !== want) throw new Error(`findStackTrace = ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);
}
console.log("stackTrace ok");
