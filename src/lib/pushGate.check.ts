// Run: node --experimental-strip-types src/lib/pushGate.check.ts
import {
  approveProblem,
  branchHint,
  decideArgs,
  edited,
  heldGates,
  mergeGates,
  pushOpen,
  pushStatus,
  runPushes,
  textProblem,
  upsertGate,
  BODY_MAX,
} from "./pushGate.ts";
import type { Gate, PushGate } from "./tasks.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};

const push = (over: Partial<PushGate> = {}): PushGate => ({
  remote: "https://github.com/acme/app.git",
  branch: "ikt/x",
  newBranch: false,
  base: "origin/main",
  head: "a1b2c3d4e5f6",
  stamp: "st-1",
  textHash: "th-1",
  rev: 0,
  commits: [{ hash: "a1b2c3d", subject: "s", author: "a" }],
  total: 1,
  paths: [],
  pathsTotal: 0,
  added: 1,
  removed: 0,
  ci: false,
  title: "T",
  body: "B",
  ...over,
});
const gate = (state: Gate["state"], p: Partial<PushGate> | null = {}, over: Partial<Gate> = {}): Gate => ({
  id: "gt-1",
  taskId: "tk-1",
  kind: "stage",
  state,
  execution: null,
  createdAt: "t",
  decidedAt: null,
  decidedBy: null,
  run: "wr-1",
  stage: "s1",
  ...(p ? { push: push(p) } : {}),
  ...over,
});

// status
eq(pushStatus(gate("pending", null)), null, "a stage gate is no push gate");
eq(pushStatus(gate("pending")), "pending", "pending");
eq(pushStatus(gate("pending", { blocked: "core.worktree" })), "blocked", "blocked");
eq(pushStatus(gate("approved")), "pushing", "approved with no link and no error: pushing");
eq(pushStatus(gate("approved", { pushing: true, error: "old" })), "pushing", "pushing wins over an old error");
eq(pushStatus(gate("approved", { error: "the host could not push: x" })), "failed", "failed");
eq(pushStatus(gate("approved", { pushed: "a1b2c3d", url: "https://x/pull/1" })), "done", "done");
eq(pushStatus(gate("approved", { pushed: "a1b2c3d" })), "done", "done with no address");
eq(pushStatus(gate("approved", { pushed: "a1b2c3d", url: "" })), "done", "done with an empty address");
eq(pushStatus(gate("approved", { url: "https://x/pull/1" })), "pushing", "an address alone is not done");
eq(pushStatus(gate("approved", { pushed: "a1b2c3d", pushing: true })), "pushing", "pushed but still pushing");
eq(pushStatus(gate("approved", { pushed: "a1b2c3d", error: "e" })), "failed", "pushed with an error and not pushing");
eq(pushStatus(gate("rejected")), "rejected", "rejected");
eq(["pending", "blocked", "approved", "rejected"].length, 4, "sanity");
eq(
  [
    gate("pending"),
    gate("pending", { blocked: "x" }),
    gate("approved"),
    gate("approved", { error: "e" }),
    gate("approved", { pushed: "p", url: "u" }),
    gate("approved", { pushed: "p" }),
    gate("approved", { url: "u" }),
    gate("rejected"),
    gate("pending", null),
  ].map(pushOpen),
  [true, true, true, true, false, false, true, false, false],
  "which gates still wait",
);

// what a decision sends
eq(decideArgs(gate("pending"), true), { id: "gt-1", approve: true, head: "a1b2c3d4e5f6", stamp: "st-1", textHash: "th-1" }, "approve carries what was shown");
eq(decideArgs(gate("pending"), false), { id: "gt-1", approve: false }, "reject carries none");
eq(decideArgs(gate("pending", null), true), { id: "gt-1", approve: true }, "a plain stage gate: id and approve only");
eq(Object.keys(decideArgs(gate("pending", null), true)), ["id", "approve"], "no undefined keys on a plain gate");

// branch and text
eq(branchHint("ikt/fix-button", "origin/main"), null, "a good name");
eq(branchHint("  ", "origin/main"), "Nhập tên nhánh.", "empty");
eq(branchHint("-x", "origin/main") !== null, true, "starts with a dash");
eq(branchHint("a b", "origin/main") !== null, true, "space");
eq(branchHint("a..b", "origin/main") !== null, true, "double dot");
eq(branchHint("a.lock", "origin/main") !== null, true, ".lock");
eq(branchHint("main", "origin/main") !== null, true, "the base's short name");
eq(branchHint("origin/main", "origin/main") !== null, true, "the base");
eq(textProblem("T", "b"), null, "fine");
eq(textProblem(" ", "b") !== null, true, "empty title");
eq(textProblem("a\nb", "") !== null, true, "two-line title");
eq(textProblem("đ".repeat(101), "") !== null, true, "title over 200 bytes counts bytes");
eq(textProblem("đ".repeat(100), "") === null, true, "title of 200 bytes");
eq(textProblem("T", "x".repeat(BODY_MAX)), null, "body of 16 KiB");
eq(textProblem("T", "x".repeat(BODY_MAX + 1)) !== null, true, "body over 16 KiB");

// edits and approval
const e = { title: "T", body: "B", branch: "ikt/x" };
eq(edited(gate("pending"), e), false, "no edit");
eq(edited(gate("pending"), { ...e, title: "T2" }), true, "title edited");
eq(edited(gate("pending"), { ...e, branch: "other" }), false, "the branch is the host's unless it is new");
eq(edited(gate("pending", { newBranch: true }), { ...e, branch: "other" }), true, "a new branch can be renamed");
eq(approveProblem(gate("pending"), e, true, false), null, "can approve");
eq(approveProblem(gate("pending"), e, false, false), "Host chưa sẵn sàng.", "host not ready");
eq(approveProblem(gate("pending"), e, true, true), "Đang xử lý…", "busy");
eq(approveProblem(gate("pending", { blocked: "why" }), e, true, false), "why", "blocked gives its reason");
eq(approveProblem(gate("approved"), e, true, false) !== null, true, "an approved gate is not approved again");
eq(approveProblem(gate("pending", { newBranch: true }), { ...e, branch: "main" }, true, false) !== null, true, "new branch equal to base");
eq(
  approveProblem(
    gate("pending", { commits: [], total: 0, paths: [{ path: "a", committed: false, uncommitted: true, ci: false }], pathsTotal: 1 }),
    e,
    true,
    false,
  ),
  null,
  "only work not committed can be approved",
);

// lists
const a = gate("pending", {}, { id: "a" });
const done = gate("approved", { pushed: "p", url: "u" }, { id: "d" });
eq(
  upsertGate([a], { ...a, state: "rejected" }).map((g) => g.state),
  ["rejected"],
  "replaced in place",
);
eq(
  upsertGate([a], done).map((g) => g.id),
  ["d", "a"],
  "a new gate goes first",
);
eq(
  heldGates(
    [a],
    [
      gate("approved", { error: "x" }, { id: "f" }),
      gate("approved", { pushed: "p", url: "u" }, { id: "d" }),
      gate("approved", { pushed: "p" }, { id: "e" }),
      gate("approved", { url: "u" }, { id: "u" }),
      gate("approved", null, { id: "n" }),
      { ...a },
    ],
  ).map((g) => g.id),
  ["a", "f", "u"],
  "pending plus approved push gates not done (an address alone is not done), once each",
);
eq(
  mergeGates([done, a], [a]).map((g) => g.id),
  ["a", "d"],
  "a settled push gate stays after the host stops listing it",
);
eq(
  mergeGates([a], []).map((g) => g.id),
  [],
  "an open one the host no longer lists is gone",
);
eq(
  mergeGates([done], [{ ...done, push: push({ pushed: "p", url: "u2" }) }]).map((g) => g.push?.url),
  ["u2"],
  "the host's fresh copy wins",
);

eq(
  mergeGates([done], [{ ...done, state: "pending", push: push() }]).map((g) => g.state),
  ["approved"],
  "an older read does not bring a done gate back to pending",
);
eq(
  mergeGates([a], [{ ...a, push: push({ rev: 1 }) }]).map((g) => g.push?.rev),
  [1],
  "a newer revision from the host wins",
);
eq(
  mergeGates([{ ...a, push: push({ rev: 2 }) }], [a]).map((g) => g.push?.rev),
  [2],
  "an older revision does not replace a newer one",
);

// ---- IKE-373: the push a running run waits at is found however many gates were approved after it ----
{
  const of = (task: string, over: Partial<PushGate>) =>
    ({ id: `gt-${task}`, taskId: task, kind: "stage", state: "approved", run: task, stage: "s", createdAt: "t", push: push(over) }) as Gate;
  const host: Record<string, Gate> = { a: of("a", { error: "rejected" }), b: of("b", { pushed: "abc" }), c: { ...of("c", {}), push: undefined } };
  const asked: string[] = [];
  let out = 0;
  const read = async (task: string) => {
    eq(++out, 1, "one read at a time");
    asked.push(task);
    await Promise.resolve();
    out--;
    // a host that ignored the Task would answer with its newest gate, whosever it is
    return [host[task] ?? host.a];
  };
  const runs = ["a", "b", "c", "d"].map((taskId) => ({ taskId }));
  const found = await runPushes(runs, read);
  eq(asked, ["a", "b", "c", "d"], "one read for each run, in order");
  eq(
    found.map((g) => g.id),
    ["gt-a", "gt-b", "gt-c"],
    "a gate of another Task is not kept",
  );
  eq(
    heldGates([], found).map((g) => g.id),
    ["gt-a"],
    "a finished push and a plain gate are not waiting",
  );
  let left = 2;
  asked.length = 0;
  eq(
    (await runPushes(runs, read, () => left-- > 0)).map((g) => g.id),
    ["gt-a", "gt-b"],
    "what was read before the screen left",
  );
  eq(asked, ["a", "b"], "nothing is read once not live");
  asked.length = 0;
  const why = await runPushes(runs, async (task) => (asked.push(task), Promise.reject("locked"))).catch((e) => e);
  eq([why, asked], ["locked", ["a"]], "the first refusal ends it");
}

console.log("pushGate.check: ok");
