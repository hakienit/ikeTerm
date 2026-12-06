// Run: node --experimental-strip-types src/lib/extensions.check.ts
import { installArgs, isGitUrl, isWider, mcpLines, permissionLines, type ExtPermissions } from "./extensions.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};
const p = (level: ExtPermissions["level"], commands: string[] = [], network: string[] = [], env: string[] = []): ExtPermissions => ({
  level,
  commands,
  network,
  env,
});

// a first install: everything is shown as asked for; no network is said too
eq(
  permissionLines(p("run", ["Bash(npm test)"], [], ["API_TOKEN"])).map((l) => [l.text, l.params?.x ?? "", l.wider]),
  [
    ["Đọc, sửa tệp và chạy lệnh", "", true],
    ["Chạy lệnh {x}", "Bash(npm test)", true],
    ["Không dùng mạng", "", false],
    ["Đọc biến môi trường {x}", "API_TOKEN", true],
  ],
  "first install",
);
// an update: only what is more than before asks again
eq(isWider(p("edit"), p("edit")), false, "same");
eq(isWider(p("read"), p("edit")), false, "narrower level");
eq(isWider(p("run"), p("edit")), true, "higher level");
eq(isWider(p("run", ["Bash(a)"]), p("run", ["Bash(a)", "Bash(b)"])), false, "fewer commands");
eq(isWider(p("run", ["Bash(c)"]), p("run", ["Bash(a)"])), true, "a new command");
eq(isWider(p("read", [], ["x.com"]), p("read")), true, "a new domain");
eq(isWider(p("read", [], [], ["K"]), p("read", [], [], ["K"])), false, "same env");
eq(
  permissionLines(p("run", ["Bash(a)", "Bash(b)"]), p("run", ["Bash(a)"]))
    .filter((l) => l.wider)
    .map((l) => l.params?.x),
  ["Bash(b)"],
  "only the new command is marked",
);
eq(
  [isGitUrl(" https://github.com/a/b"), isGitUrl("git@github.com:a/b"), isGitUrl("/Users/me/ext"), isGitUrl("file:///x")],
  [true, true, false, false],
  "git url",
);
const pkg = { manifest: { schema: 1, id: "a.b", name: "A", version: "1", permissions: p("read") }, bundles: [] };
eq(installArgs(pkg, " /src/a ").install.source, "/src/a", "the source is trimmed");
// an MCP server is new when its name, its URL or its headers are
const t = { name: "t", type: "http" as const, url: "https://a.example.com" };
eq(
  mcpLines([t], [t]).map((l) => l.wider),
  [false],
  "same server",
);
eq(
  mcpLines([{ ...t, url: "https://b.example.com" }], [t]).map((l) => l.wider),
  [true],
  "another URL",
);
eq(
  mcpLines([{ ...t, headers: { Authorization: "Bearer ${A}" } }], [t]).map((l) => l.wider),
  [true],
  "a variable sent to an approved server",
);
eq(isWider(p("read"), p("read"), [t], []), true, "a new server asks again");
eq(isWider(p("read"), p("read"), [], [t]), false, "a server gone does not");
eq(isWider({ ...p("read"), actions: ["task", "run"] }, { ...p("read"), actions: ["task"] }), true, "running workflows asks again");
eq(installArgs({ ...pkg, module: "AGFzbQ==" }, "/a").install, { ...installArgs(pkg, "/a").install, module: "AGFzbQ==" }, "the module goes with it");
eq(isWider(p("read"), p("read"), [], [], ["wfrun.done"], []), true, "code that now runs on an event asks again");
eq(isWider(p("read"), p("read"), [], [], ["wfrun.done"], ["wfrun.done", "wfrun.step"]), false, "fewer events do not");
const panel = { id: "s", title: "S", places: ["tab" as const] };
eq(isWider(p("read"), p("read"), [], [], [], [], [panel], []), true, "a new panel asks again");
eq(isWider(p("read"), p("read"), [], [], [], [], [{ ...panel, places: ["tab", "run"] }], [panel]), true, "shown somewhere new");
eq(isWider(p("read"), p("read"), [], [], [], [], [panel], [{ ...panel, places: ["tab", "run"] }]), false, "shown in fewer places");
console.log("extensions.check: ok");
