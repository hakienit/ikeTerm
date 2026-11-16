// Run: node --experimental-strip-types src/lib/session.check.ts
import { contextWindow, freshCommand, modelName, resumeCommand, snapshot, tokensText } from "./session.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: ${JSON.stringify(a)} != ${JSON.stringify(b)}`);
};
const base = { title: "t", repo: "/r", cwd: null };

eq(resumeCommand({ ...base, command: ["claude", "--model", "m"], sessionId: "s1" }), ["claude", "--model", "m", "--resume", "s1"], "claude resumes");
eq(resumeCommand({ ...base, command: ["/usr/bin/claude.cmd"], sessionId: "s1" }), ["/usr/bin/claude.cmd", "--resume", "s1"], "path and .cmd");
eq(resumeCommand({ ...base, command: ["claude"], sessionId: null }), ["claude"], "no session id");
eq(resumeCommand({ ...base, command: ["claude", "--resume", "old"], sessionId: "s1" }), ["claude", "--resume", "s1"], "one --resume only");
eq(resumeCommand({ ...base, command: [], sessionId: "s1" }), [], "shell stays a shell");
eq(resumeCommand({ ...base, command: ["vim"], sessionId: "s1" }), ["vim"], "other program");

const tab = (id: string, exited = false) => ({ id, title: id, command: ["claude"], repo: "/r", cwd: null, pid: 1, exited, run: 0 });
eq(freshCommand(["claude", "--model", "m", "--resume", "s1"]), ["claude", "--model", "m"], "resume dropped");
eq(freshCommand(["claude"]), ["claude"], "nothing to drop");

const snap = snapshot([tab("a"), tab("b", true), tab("c")], "c", { c: { status: "idle", sessionId: "sc", name: null } });
eq(
  snap.tabs.map((t) => [t.title, t.sessionId]),
  [
    ["a", null],
    ["c", "sc"],
  ],
  "exited dropped, id kept",
);
eq(snap.active, 1, "active index counts live tabs only");
eq(
  snapshot([{ ...tab("a"), name: "Mine" }, tab("b")], "a", {}).tabs.map((t) => t.name),
  ["Mine", null],
  "manual name is saved",
);
eq(
  snapshot([{ ...tab("a"), muted: true }, tab("b")], "a", {}).tabs.map((t) => t.muted),
  [true, false],
  "muted flag is saved",
);
const same = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};
same(
  ["claude-opus-5-5", "claude-sonnet-5-5[1m]", "claude-haiku-4-5-20251001", "claude-fable-5-2", "gpt-x"].map(modelName),
  ["Opus 5.5", "Sonnet 5.5 1M", "Haiku 4.5", "Fable 5.2", "gpt-x"],
  "model names",
);
same(contextWindow(84_000), { used: 84_000, limit: 200_000, percent: 42 }, "200k window");
same(contextWindow(300_000).limit, 1_000_000, "past 200k means 1M");
same([tokensText(84_400), tokensText(1_000_000), tokensText(1_250_000)], ["84k", "1M", "1.3M"], "token text");
console.log("session ok");
