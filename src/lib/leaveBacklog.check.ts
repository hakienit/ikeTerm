// Run: node --experimental-strip-types src/lib/leaveBacklog.check.ts
import { plain } from "./agentDefs.ts";
import { en } from "./en.ts";
import { giveTargetOk, leaveAsks, leaveWords, ruleState, type RuleRow, type RuleState } from "./leaveBacklog.ts";
import { ITEM_STATUSES, actionFor, type AssigneeNow } from "./viec.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};
const yes = (v: boolean, what: string) => eq(v, true, what);

const A: AssigneeNow = { kind: "agent", id: "dev", state: "available" };
const target = (assigneeTarget?: AssigneeNow) => ({ assigneeTarget });

// ---- AC282: the question follows the target kind and the move ----
{
  const kinds: [string, AssigneeNow | undefined, boolean][] = [
    ["an agent", A, true],
    ["an agent that is paused", { kind: "agent", id: "dev", state: "paused" }, true],
    ["an agent that is gone", { kind: "agent", id: "dev", missing: true }, true],
    ["an Đội", { kind: "team", id: "tm-1" }, true],
    ["a use", { kind: "use", id: "wu-1" }, true],
    ["a use with its workflow gone", { kind: "use", id: "wu-1", workflowMissing: true }, true],
    ["a pair answered unreadable alone", { unreadable: true }, true],
    ["a kind and id answered unreadable", { kind: "team", id: "tm-1", unreadable: true }, true],
    ["a person's text (no typed value)", undefined, false],
    ["an empty answer", {}, false],
    ["an answer with an id and no kind", { id: "x" }, false],
  ];
  for (const [what, now, want] of kinds) eq(leaveAsks(target(now), "backlog", "todo"), want, `Chờ xếp to Chưa giao with ${what}`);
  // the 14 pairs of actionFor, and every other pair: only the one move asks
  let moves = 0;
  for (const from of ITEM_STATUSES)
    for (const to of ITEM_STATUSES) {
      const asks = leaveAsks(target(A), from, to);
      eq(asks, from === "backlog" && to === "todo", `the move ${from} to ${to} of a Việc with an agent`);
      if (actionFor(from, to) !== null) moves++;
      if (asks) eq(actionFor(from, to), { kind: "move", to: "todo" }, "the move that asks is an allowed move");
    }
  eq(moves, 14, "the pairs of actionFor");
  eq(leaveAsks(target(), "backlog", "cancelled"), false, "Hủy of a Việc in Chờ xếp never asks");
  eq(leaveAsks(target(A), "backlog", "cancelled"), false, "Hủy with an agent never asks");
}

// ---- decision 9: the rule line ----
{
  const row = (state: string, over: Partial<RuleRow> = {}): RuleRow => ({ repo: "/work/app", status: "todo", state, ...over });
  const at = (rules: RuleRow[] | null, over: Partial<{ repo: string | null; noCap: boolean }> = {}): RuleState =>
    ruleState(rules, { repo: "/work/app", noCap: false, ...over });
  eq(at([row("armed")]), "armed", "a rule armed for the column");
  for (const s of ["waiting", "void", "stopped", "off", "weird"]) eq(at([row(s)]), "row", `a ${s} rule is a row and never none`);
  eq(at([row("waiting"), row("armed")]), "armed", "an armed one among others");
  eq(at([row("armed", { status: "doing" })]), "none", "another column");
  eq(at([row("armed", { repo: "/work/other" })]), "none", "another repo");
  eq(at([]), "none", "read, fresh, no row");
  eq(at(null), "unknown", "rules not read (loading, failed, not settled)");
  eq(at(null, { noCap: true }), "noCap", "a host that holds no column rules is not known to hold none: the give stays off");
  eq(at([row("armed")], { noCap: true }), "noCap", "no cap wins over a stale list");
  eq(at([], { noCap: true, repo: null }), "noCap", "no cap, even with no repo");
  eq(at(null, { repo: null }), "none", "a Việc with no repo fires nothing, even with the rules unknown");
  eq(at([row("armed")], { repo: null }), "none", "no repo, with a rule for another repo");
  eq(at([row("armed")], { repo: "" }), "none", "an empty repo");
}

// ---- giveTargetOk per kind ----
{
  yes(giveTargetOk(A), "an available agent");
  for (const s of ["draft", "configured", "paused", "terminated", "weird"]) yes(!giveTargetOk({ kind: "agent", id: "a", state: s }), `an agent ${s}`);
  yes(!giveTargetOk({ kind: "agent", id: "a" }), "an agent with no state");
  yes(!giveTargetOk({ kind: "agent", id: "a", state: "available", missing: true }), "an agent that is gone");
  yes(!giveTargetOk({ kind: "agent", id: "a", state: "available", unreadable: true }), "an agent answered unreadable");
  yes(giveTargetOk({ kind: "team", id: "t" }), "an Đội");
  yes(!giveTargetOk({ kind: "team", id: "t", missing: true }), "an Đội that is gone");
  yes(!giveTargetOk({ kind: "team", id: "t", unreadable: true }), "an Đội answered unreadable");
  yes(giveTargetOk({ kind: "use", id: "u" }), "a use");
  yes(!giveTargetOk({ kind: "use", id: "u", missing: true }), "a use that is gone");
  yes(!giveTargetOk({ kind: "use", id: "u", unreadable: true }), "a use answered unreadable");
  yes(!giveTargetOk({ kind: "use", id: "u", workflowMissing: true }), "a use without its workflow");
  yes(!giveTargetOk({ unreadable: true }), "unreadable alone");
  yes(!giveTargetOk(undefined), "no typed target");
  yes(!giveTargetOk({}), "an empty answer");
}

// ---- the words ----
{
  const item = (assigneeTarget: AssigneeNow, assignee: string | null = "Dev của host") => ({ key: "VIEC-7", assignee, assigneeTarget });
  const w = leaveWords(item(A), "none", plain);
  eq(w.title, "Chuyển VIEC-7 ra khỏi Chờ xếp?", "the title");
  eq(w.target, "Agent · Dev của host · Sẵn sàng", "the target, its kind and its state now");
  eq([w.cancel, w.move, w.moveGive], ["Hủy", "Chuyển", "Chuyển và giao…"], "the three buttons");
  yes(
    /không tự giao Việc cho agent/.test(w.notGiven) && /quy tắc cột bạn đã duyệt/.test(w.notGiven),
    "D108: the move does not give, only a rule the owner approved may start",
  );
  eq(w.ruleLine, null, "no rule: no line");
  eq(w.giveOff, null, "an available agent, no rule: Chuyển và giao… is on");
  yes(!/không có gì|không thể bắt đầu|không bao giờ/i.test(w.notGiven), "the sentence never says nothing can start");
  eq(leaveWords(item(A), "armed", plain).ruleLine, "Cột Chưa giao có quy tắc đã duyệt: chuyển có thể bắt đầu một lần chạy.", "an armed rule");
  eq(
    leaveWords(item(A), "row", plain).ruleLine,
    "Cột Chưa giao có quy tắc (chưa bật lúc này): chuyển có thể bắt đầu một lần chạy khi quy tắc bật.",
    "a rule in another state",
  );
  eq(
    leaveWords(item(A), "noCap", plain).giveOff,
    "Host này chưa có quy tắc cột: chuyển trước, rồi giao từ thẻ.",
    "a host with no column rules: its own reason",
  );
  eq(leaveWords(item(A), "noCap", plain).ruleLine, null, "and no rule line");
  eq(leaveWords(item(A), "unknown", plain).ruleLine, null, "unknown rules: no line, and the D108 sentence still stands");
  for (const r of ["armed", "row", "unknown", "noCap"] as const)
    yes(leaveWords(item(A), r, plain).giveOff !== null, `Chuyển và giao… is off for a ${r} rule, with its reason as text`);
  eq(leaveWords(item(A), "none", plain).giveOff, null, "only none leaves it on");
  yes(
    /chưa Sẵn sàng: Đang tạm dừng/.test(leaveWords(item({ kind: "agent", id: "dev", state: "paused" }), "none", plain).giveOff ?? ""),
    "a paused agent: off, with the host's word",
  );
  yes((leaveWords(item({ kind: "team", id: "t", missing: true }), "none", plain).giveOff ?? "") !== "", "an Đội that is gone: off");
  yes((leaveWords(item({ kind: "use", id: "u", workflowMissing: true }), "none", plain).giveOff ?? "") !== "", "a use without its workflow: off");
  eq(leaveWords(item({ unreadable: true }, null), "none", plain).target, "Người nhận · không đọc được", "unreadable alone: the plain word and the host's");
  yes(leaveWords(item({ unreadable: true }, null), "none", plain).giveOff !== null, "unreadable alone: off");
  eq(leaveWords(item({ kind: "team", id: "tm-1" }, null), "none", plain).target, "Đội · tm-1", "no name at assignment: the id");
}

// ---- AC269: no string names a power of a lead; every sentence has an English line ----
const sentences = new Set<string>();
const grab = (k: string, p?: Record<string, string | number>) => (sentences.add(k), plain(k, p));
{
  const states: AssigneeNow[] = [
    A,
    { kind: "agent", id: "dev", state: "paused" },
    { kind: "agent", id: "dev", missing: true },
    { kind: "agent", id: "dev" },
    { kind: "team", id: "t", missing: true },
    { kind: "team", id: "t" },
    { kind: "use", id: "u", workflowMissing: true },
    { kind: "use", id: "u" },
    { unreadable: true },
  ];
  for (const s of states)
    for (const r of ["armed", "row", "none", "unknown", "noCap"] as const) leaveWords({ key: "K-1", assignee: null, assigneeTarget: s }, r, grab);
  const lead = /trưởng nhóm|người đứng đầu|\blead\b|\bhead\b/i;
  const power = /duyệt|bắt đầu|khởi chạy|chạy|giao|đề xuất|quyết định|điều phối|approve|start|run|assign|propos|decid|dispatch/i;
  for (const s of sentences) {
    const e = s in en ? en[s as keyof typeof en] : "";
    for (const x of [s, e]) if (lead.test(x)) yes(!power.test(x), `a sentence that names a lead names no power: ${x}`);
    yes(!/đề xuất|quyết định|propos|decid/i.test(s) && !/propos|decid/i.test(e), `no string says anything proposes or decides: ${s}`);
  }
}
eq(
  [...sentences].filter((s) => !(s in en)),
  [],
  "sentences with no line in en.ts",
);

console.log("leaveBacklog.check: ok");
