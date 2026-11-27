// Run: node --experimental-strip-types src/lib/chatMessages.check.ts
import { chatItems, mergeTail, safeImage, splitCall } from "./chatMessages.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};
eq(
  chatItems([
    { role: "user", text: "Fix it" },
    { role: "tool", text: "Read(a.ts)" },
    { role: "tool", text: "Edit(a.ts)" },
    { role: "agent", text: "Done." },
    { role: "tool", text: "Bash(npm test)" },
    { role: "user", text: "", images: ["data:image/png;base64,AA"] },
    { role: "agent", text: "  " },
  ]),
  [
    { kind: "user", text: "Fix it", images: [] },
    { kind: "tools", calls: ["Read(a.ts)", "Edit(a.ts)"] },
    { kind: "agent", text: "Done.", images: [] },
    { kind: "tools", calls: ["Bash(npm test)"] },
    { kind: "user", text: "", images: ["data:image/png;base64,AA"] },
  ],
  "tool calls fold into one item; a picture alone stays; an empty message goes",
);
eq(
  [splitCall("Bash(npm test)"), splitCall("mcp__x__y(a, b)"), splitCall("Edit(a(b).ts)"), splitCall("Plain text"), splitCall("Task()")],
  [
    { name: "Bash", args: "npm test" },
    { name: "mcp__x__y", args: "a, b" },
    { name: "Edit", args: "a(b).ts" },
    { name: "Plain text", args: "" },
    { name: "Task", args: "" },
  ],
  "a call as name and arguments",
);
eq(
  [
    safeImage("data:image/png;base64,iVBOR"),
    safeImage("data:image/svg+xml;base64,PHN2Zz4="),
    safeImage("https://x/y.png"),
    safeImage("javascript:alert(1)"),
    safeImage('data:image/png;base64,AA" onerror="x'),
  ],
  [true, false, false, false, false],
  "only data URLs of the kept formats are shown",
);
// the older messages loaded on request, then the live tail: new messages append, overlap is dropped, nothing is lost
const m = (text: string, at = "t") => ({ role: "user", text, at });
const loaded = [m("a"), m("b"), m("c"), m("d")];
eq(
  mergeTail(loaded, [m("c"), m("d")]).map((x) => x.text),
  ["a", "b", "c", "d"],
  "nothing new",
);
eq(
  mergeTail(loaded, [m("d"), m("e"), m("f")]).map((x) => x.text),
  ["a", "b", "c", "d", "e", "f"],
  "the tail moved on",
);
eq(
  mergeTail(loaded, [m("x"), m("y")]).map((x) => x.text),
  ["a", "b", "c", "d", "x", "y"],
  "the tail moved past all of it",
);
eq(
  mergeTail([], [m("x")]).map((x) => x.text),
  ["x"],
  "nothing loaded yet",
);
// the same text twice is told apart by its time
eq(
  mergeTail([m("ok", "1"), m("ok", "2")], [m("ok", "2"), m("ok", "3")]).map((x) => x.at),
  ["1", "2", "3"],
  "repeated text",
);
console.log("chatMessages ok");
