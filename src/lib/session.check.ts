// Run: node --experimental-strip-types src/lib/session.check.ts
import { memoryLevel } from "./memory.ts";
import { autoName, workspaceName } from "./workspaceName.ts";
import { contextWindow, freshCommand, modelName, readSession, resumeCommand, snapshot, tokensText } from "./session.ts";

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
const unstarted = snapshot([{ ...tab("a", true), pid: null, failed: true, sessionId: "sa" }, tab("b")], "a", {});
eq(
  unstarted.tabs.map((t) => [t.title, t.sessionId]),
  [
    ["a", "sa"],
    ["b", null],
  ],
  "a tab whose process never started is kept, with the session it was to resume",
);
eq([unstarted.active, "failed" in unstarted.tabs[0]], [0, false], "it can be the active one, and comes back as a normal tab");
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
const G = 1024 ** 3;
same(
  [memoryLevel(4 * G, 16 * G, 60), memoryLevel(9 * G, 16 * G, 40), memoryLevel(2 * G, 16 * G, 15), memoryLevel(2 * G, 16 * G, 8)],
  ["ok", "warn", "warn", "danger"],
  "memory levels",
);
{
  const t = (id: string, exited = false) => ({ id, title: id, command: [], repo: null, cwd: null, pid: 1, exited, run: 0 }) as any;
  same(
    snapshot([t("a"), t("x", true), t("b"), t("c")], "b", {}, { grid: true, paneIds: ["c", "x", "a"] }).panes,
    [2, 0],
    "pane order as live indexes, exited tabs dropped",
  );
}
same(
  [
    "Sửa lỗi đăng nhập",
    "https://demo.atlassian.net/browse/DEMO-412",
    "https://gitlab.example.com/demo/demo-fe/-/merge_requests/214",
    "https://github.com/hakienit/ikeTerm/pull/12",
    "https://github.com/hakienit/ikeTerm/issues/88",
    "--evil name",
    "https://example.com/x",
  ].map(workspaceName),
  [
    { name: "sua-loi-dang-nhap", branch: "sua-loi-dang-nhap" },
    { name: "DEMO-412", branch: "fix/DEMO-412" },
    { name: "mr-214", branch: "mr-214" },
    { name: "pr-12", branch: "pr-12" },
    { name: "issue-88", branch: "issue-88" },
    { name: "evil-name", branch: "evil-name" },
    { name: "", branch: "" },
  ],
  "workspace names",
);
{
  // A fixed sequence: the first word it makes is taken, so it makes another.
  const seq = [0, 0.5, 0, 0, 0, 0, 0, 0.5, 0.9, 0.2, 0.2, 0.2, 0.2];
  let i = 0;
  const pick = () => seq[i++ % seq.length];
  const first = autoName([], pick);
  i = 0;
  same(autoName([first], pick) !== first, true, "auto name skips a taken word");
}
for (let i = 0; i < 200; i++) {
  const n = autoName([], Math.random);
  if (n.length < 4 || n.length > 8 || !/^[a-z]+$/.test(n) || /[aeiou]{2}|[^aeiou]{2}/.test(n)) throw new Error(`auto name out of range: ${n}`);
}
{
  const all: string[] = [];
  for (let i = 0; i < 60; i++) all.push(autoName(all, Math.random));
  if (all.some((n) => n.length < 4 || n.length > 8) || new Set(all).size !== all.length) throw new Error(`fallback names: ${all.join(",")}`);
}

// a saved session the restore can trust: tabs it cannot open are left out, fields of the wrong type become empty
const good = { title: "t", command: ["claude"], repo: "/r", cwd: "/w", sessionId: "s1" };
eq(readSession(JSON.stringify({ tabs: [good], active: 0 }))?.tabs, [good], "a good session is kept");
eq(readSession(JSON.stringify({ tabs: [{ ...good, repo: null }], active: 0 }))?.tabs, [{ ...good, repo: null }], "a tab outside any repo (repo null) is kept");
eq(readSession("{not json"), null, "not json");
eq(readSession("[]"), null, "not an object");
eq(readSession(JSON.stringify({ tabs: "x" })), null, "tabs not a list");
eq(
  readSession(
    JSON.stringify({
      tabs: [null, 5, "s", { title: 5 }, { title: "x", command: "ls", repo: "/r" }, { title: "x", command: ["a"], repo: 7 }, good],
      active: 0,
    }),
  )?.tabs,
  [good],
  "tabs it cannot open are dropped",
);
eq(
  readSession(JSON.stringify({ tabs: [{ ...good, cwd: 5, sessionId: {} }], active: 0 }))?.tabs,
  [{ ...good, cwd: null, sessionId: null }],
  "cwd and sessionId of the wrong type become null",
);
eq(readSession(JSON.stringify({ tabs: [good], active: "0" }))?.active, 0, "active not a number: the first tab");
eq(readSession(JSON.stringify({ tabs: [good], active: 99 }))?.active, 99, "active out of range is the restore's to clamp");
// the id of a tab is saved and read back, and a missing or wrong one is no id
eq(
  snapshot([tab("a"), tab("b")], "a", {}).tabs.map((t) => t.id),
  ["a", "b"],
  "a saved tab carries its id",
);
eq(readSession(JSON.stringify({ tabs: [{ ...good, id: "tab-1" }], active: 0 }))?.tabs[0].id, "tab-1", "the id is read back");
eq(readSession(JSON.stringify({ tabs: [good], active: 0 }))?.tabs[0].id, undefined, "an old file has no id");
eq(
  readSession(
    JSON.stringify({
      tabs: [
        { ...good, id: 7 },
        { ...good, id: "" },
      ],
      active: 0,
    }),
  )?.tabs.map((t) => t.id),
  [undefined, undefined],
  "a wrong or empty id is no id",
);
console.log("session ok");
