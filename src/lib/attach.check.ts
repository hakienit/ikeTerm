// Run: node --experimental-strip-types src/lib/attach.check.ts
import { agentPid, attachCommand, attachTabFor, attachTitle, attachable, repoOfCwd, tabCwd } from "./attach.ts";
import type { Tab } from "../types.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};
// only a short hex id can be typed into a shell
eq(
  [
    attachable({ id: "52209a0f" }),
    attachable({ id: null }),
    attachable({ id: undefined }),
    attachable({ id: "x; echo hi" }),
    attachable({ id: "52209a0f; ls" }),
    attachable({ id: "" }),
  ],
  [true, false, false, false, false, false],
  "which ids may be attached",
);
eq(attachCommand("52209a0f"), "claude attach 52209a0f", "the command");

const tab = (over: Partial<Tab>): Tab => ({ id: "t", title: "x", command: [], repo: null, cwd: null, pid: 7, exited: false, run: 0, ...over });
eq(
  [agentPid(tab({})), agentPid(tab({ attach: { id: "a1", pid: 49014, sessionId: "s" } })), agentPid(tab({ attach: { id: "a1", pid: null, sessionId: "s" } }))],
  [7, 49014, null],
  "a tab's status comes from the background session's pid; with none, from nothing",
);

// a second click finds the tab already attached
const tabs = [tab({ id: "a" }), tab({ id: "b", attach: { id: "52209a0f", pid: 1, sessionId: "52209a0f-aaa" } })];
eq(attachTabFor(tabs, { id: "52209a0f", sessionId: "other" })?.id, "b", "by id");
eq(attachTabFor(tabs, { id: undefined as unknown as string, sessionId: "52209a0f-aaa" })?.id, "b", "by session id");
eq(attachTabFor(tabs, { id: "ffffffff", sessionId: "nope" }), undefined, "none");

// the repo of a session's folder
const wts = { "/r/app": [{ path: "/r/app" }, { path: "/w/app-feat" }], "/r/app/pkg": [{ path: "/r/app/pkg" }] };
eq(repoOfCwd("/w/app-feat", ["/r/app"], wts), "/r/app", "a worktree");
eq(repoOfCwd("/r/app/src/deep", ["/r/app", "/r/other"], {}), "/r/app", "inside a repo");
eq(repoOfCwd("/r/app/pkg/x", ["/r/app", "/r/app/pkg"], {}), "/r/app/pkg", "the deepest repo wins");
eq(repoOfCwd("/r/application", ["/r/app"], {}), null, "a folder that only starts with the name is not inside");
eq(
  [tabCwd("/r/app", "/r/app"), tabCwd("/w/app-feat", "/r/app"), tabCwd("/tmp/x", null)],
  [null, "/w/app-feat", "/tmp/x"],
  "the repo root is the tab's default folder",
);
eq(
  [
    attachTitle({ name: "reply single word ok", id: "52209a0f", sessionId: "s" }),
    attachTitle({ name: null, id: "52209a0f", sessionId: "s" }),
    attachTitle({ name: "  ", id: undefined as unknown as string, sessionId: "abcdef1234" }),
  ],
  ["↗ reply single word ok", "↗ 52209a0f", "↗ abcdef12"],
  "the tab's name",
);
console.log("attach ok");
