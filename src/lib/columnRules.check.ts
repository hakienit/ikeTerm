// Run: node --experimental-strip-types src/lib/columnRules.check.ts
import { newColumn, type BoardColumn } from "./boardColumns.ts";
import { en } from "./en.ts";
import {
  PROMPT_MAX,
  REASONS,
  approveWhy,
  budgetOf,
  sawCapAfter,
  timerAllowed,
  armedCount,
  asReason,
  candidateForm,
  candidateProblems,
  candidateReady,
  convertRules,
  customPermsNote,
  droppedText,
  emptyForm,
  formDirty,
  formOf,
  formProblems,
  hiddenRules,
  limitsOk,
  matchBoards,
  noticeShown,
  offerShown,
  problemText,
  reasonWord,
  refusalLine,
  retireBoards,
  ruleFrom,
  ruleLineText,
  statusClash,
  ruleOf,
  savePayload,
  stateWord,
  voidSentence,
  type ColumnRule,
  type RuleReason,
} from "./columnRules.ts";
import { convertColumns } from "./viecColumns.ts";

const eq = (a: unknown, b: unknown, what: string) => {
  if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${what}: got ${JSON.stringify(a)}, want ${JSON.stringify(b)}`);
};
const REPO = "/r/main-app";
const rule = (status: ColumnRule["status"], over: Partial<ColumnRule> = {}): ColumnRule => ({
  id: `cr-${status}`,
  repo: REPO,
  status,
  workflow: "fix",
  prompt: "Sửa lỗi theo khóa của Việc",
  rule: { perHour: 3, permissions: { mode: "acceptEdits", deny: ["Bash"] }, limits: { maxSeconds: 600 } },
  state: "waiting",
  approvalHash: "h1",
  createdAt: "2026-12-14T09:00:00Z",
  ...over,
});
const col = (id: string, name: string, over: Partial<BoardColumn> = {}): BoardColumn => ({ ...newColumn(id, name), ...over });
const flow = (id: string): BoardColumn["handler"] => ({ kind: "workflow", choice: { source: "iketerm", id }, stage: null });

// ---- states, void, refusals ----
eq(stateWord(rule("todo", { state: "armed" })), "Đang bật", "armed word");
eq(stateWord(rule("todo", { state: "waiting" })), "Chưa duyệt", "waiting word");
eq(stateWord(rule("todo", { state: "void" })), "Mất hiệu lực", "void word");
eq(stateWord(rule("todo", { state: "stopped" })), "Host đang dừng", "stopped word");
eq(stateWord(null), "Chưa có quy tắc", "no rule word");
eq(voidSentence("fence"), "Quy tắc mất hiệu lực: host đã được rào, duyệt lại", "the fence sentence is V1-7's");
if (voidSentence("rule") === voidSentence("workflow") || voidSentence("rule") === voidSentence("fence")) throw new Error("each void has its own sentence");
eq(refusalLine("hour_cap"), "Quy tắc không chạy: hết lượt trong giờ", "refusal line");
eq(asReason("something the host invented"), "failed", "an unknown reason is `failed`");
eq(asReason(undefined), "failed", "no reason is `failed`");
eq(reasonWord("unknown" as RuleReason), reasonWord("failed"), "an unknown word never reaches the screen");
eq(reasonWord("agent_off"), "agent chưa Sẵn sàng", "agent_off word");
eq(reasonWord("agent_ceiling"), "vượt trần của agent", "agent_ceiling word");
eq(refusalLine("agent_off"), "Quy tắc không chạy: agent chưa Sẵn sàng", "agent_off line");
eq(refusalLine("agent_ceiling"), "Quy tắc không chạy: vượt trần của agent", "agent_ceiling line");
eq(asReason("agent_off"), "agent_off", "agent_off is a known reason");
eq(new Set(REASONS.map((r) => reasonWord(r))).size, REASONS.length, "each reason has its own word");

// ---- the rules of a repo ----
const rules = [rule("todo", { state: "armed" }), rule("doing"), rule("review", { state: "void", void: "fence" })];
eq(ruleOf(rules, "doing")?.id, "cr-doing", "rule of a status");
eq(ruleOf(rules, "done"), null, "no rule of done");
eq(armedCount(rules), 1, "armed count");
eq(
  hiddenRules(rules, ["todo", "review"]).map((r) => r.status),
  ["doing"],
  "a rule whose status has no column",
);
eq(hiddenRules(rules, ["todo", "doing", "review", "done"]), [], "no hidden rule");

// ---- the form ----
const f0 = emptyForm();
eq(
  [f0.set.level, f0.perHour, f0.set.seconds, f0.prompt, f0.workflow, f0.keepPerms],
  ["", "", "", "", "", false],
  "a new form starts empty: nothing is guessed",
);
eq(formProblems(f0), ["workflow", "prompt_empty", "per_hour", "seconds"], "an empty form lacks a workflow, a template, a count and a time limit");
const ok0 = { ...f0, workflow: "fix", prompt: "x", perHour: "1", set: { ...f0.set, seconds: "600" } };
eq(formProblems(ok0), [], "a filled form is valid (the level is asked at the approval, not at the save)");
eq(formProblems({ ...ok0, prompt: "x".repeat(PROMPT_MAX + 1) }), ["prompt_long"], "template over the limit");
eq(formProblems({ ...ok0, prompt: "é".repeat(PROMPT_MAX / 2 + 1) }), ["prompt_long"], "the limit counts bytes");
eq(formProblems({ ...ok0, prompt: "x".repeat(PROMPT_MAX) }), [], "template at the limit");
for (const bad of ["0", "21", "", "x", "1.5", "-1"]) eq(formProblems({ ...ok0, perHour: bad }), ["per_hour"], `perHour ${bad}`);
for (const ok of ["1", "20", " 5 "]) eq(formProblems({ ...ok0, perHour: ok }), [], `perHour ${ok}`);
eq(formProblems({ ...ok0, set: { ...ok0.set, turns: "300" } }), ["settings"], "turns out of range");
for (const bad of ["", "  "]) eq(formProblems({ ...ok0, set: { ...ok0.set, seconds: bad } }), ["seconds"], `time limit "${bad}" is not typed`);
for (const bad of ["9", "7201", "x", "1.5"])
  eq(formProblems({ ...ok0, set: { ...ok0.set, seconds: bad } }), ["settings"], `time limit ${bad} out of 10 to 7200`);
eq(formProblems({ ...ok0, set: { ...ok0.set, seconds: "" } }, true), [], "a cost limit the host holds stands for the time limit");

// no level: the rule has no permissions, so the host saves it and refuses the approval; the time limit is always there
const noLevel = ruleFrom(ok0);
eq(noLevel.permissions, undefined, "no level, no permissions");
eq(noLevel.limits?.maxSeconds, 600, "the typed time limit is the rule's");
eq(limitsOk(noLevel), false, "no permissions: not approvable");
const edit = ruleFrom({ ...ok0, perHour: "4", set: { ...f0.set, level: "edit", seconds: "900", model: "sonnet" } });
eq(
  edit,
  { perHour: 4, permissions: { mode: "acceptEdits", deny: ["Bash"] }, limits: { maxTurns: 25, maxSeconds: 900 }, model: "sonnet" },
  "rule from an edit form",
);
eq(limitsOk(edit), true, "permissions and a time: approvable");
eq(limitsOk({ perHour: 1, permissions: { allow: ["Read"] }, limits: { maxTurns: 10 } }), false, "turns alone is refused (3.1)");
eq(limitsOk({ perHour: 1, permissions: { allow: ["Read"] }, limits: { maxBudgetUsd: 2 } }), true, "a cost limit is enough");
for (const [sec, want] of [
  [0, false],
  [9, false],
  [10, true],
  [7200, true],
  [7201, false],
] as const)
  eq(limitsOk({ perHour: 1, permissions: { allow: ["Read"] }, limits: { maxSeconds: sec } }), want, `time limit ${sec}`);
eq(
  limitsOk({ perHour: 1, permissions: { allow: ["Read"] }, limits: { maxSeconds: 7201, maxBudgetUsd: 2 } }),
  false,
  "a time limit out of bounds is refused even with a cost limit",
);
eq(limitsOk({ perHour: 1, permissions: { allow: ["Read"] }, limits: { maxBudgetUsd: 0 } }), false, "a zero cost limit is none");
eq(limitsOk({ perHour: 1, limits: { maxSeconds: 60 } }), false, "no permissions");
eq(ruleFrom({ ...ok0, set: { ...ok0.set, level: "read" } }, { perHour: 1, limits: { maxBudgetUsd: 3 } }).limits?.maxBudgetUsd, 3, "a held budget is kept");

// a saved rule reads back as the form it came from; unchanged is not dirty, any change is
const saved = rule("doing", { rule: edit, prompt: "Sửa lỗi" });
const form = formOf(saved);
eq(form.set.level, "edit", "level read back");
eq(form.set.seconds, "900", "seconds read back");
eq(formDirty(form, saved), false, "unchanged is not dirty");
eq(formDirty({ ...form, prompt: "Khác" }, saved), true, "a changed template is dirty");
eq(formDirty({ ...form, perHour: "5" }, saved), true, "a changed count is dirty");
eq(formDirty(form, null), true, "no rule yet: dirty");
eq(formOf(rule("todo", { rule: { perHour: 2, limits: { maxSeconds: 60 } } })).set.level, "", "a rule with no permissions reads as no level");
// permissions that fit none of the three levels are not shown as read only: they are kept, and said
const custom = rule("review", { rule: { perHour: 2, permissions: { mode: "plan", allow: ["Read"] }, limits: { maxSeconds: 90 } } });
const cform = formOf(custom);
eq([cform.set.level, cform.keepPerms], ["", true], "custom permissions: no level shown, kept");
eq(
  customPermsNote(cform),
  "Quyền hiện tại: Tùy chỉnh. Duyệt sẽ duyệt đúng quyền host đang giữ; chọn một mức bên dưới để thay.",
  "the note says what Duyệt approves",
);
eq(customPermsNote(form), null, "a stored level has no note");
eq(customPermsNote(emptyForm()), null, "a new form has no note");
eq(formOf(rule("review", { rule: { perHour: 2, permissions: {}, limits: { maxSeconds: 90 } } })).keepPerms, true, "Claude's own default is kept too");
eq(formDirty(cform, custom), false, "custom permissions unchanged are not dirty");
eq(savePayload(cform, REPO, "review", custom).rule.permissions, { mode: "plan", allow: ["Read"] }, "saving keeps the permissions the host holds");
eq(
  savePayload({ ...cform, set: { ...cform.set, level: "read" }, keepPerms: false }, REPO, "review", custom).rule.permissions?.deny?.includes("Bash"),
  true,
  "picking a level replaces them",
);
eq(approveWhy(custom, false), null, "custom permissions with a time limit can be approved");
// a new rule sends an empty id, an existing one its id
eq(savePayload({ ...form }, REPO, "doing", null).id, "", "new rule: empty id");
eq(savePayload({ ...form }, REPO, "doing", saved).id, "cr-doing", "existing rule: its id (an upsert, never a second rule)");
eq(Object.keys(savePayload(form, REPO, "doing", saved)), ["id", "repo", "status", "workflow", "prompt", "rule"], "payload has no field the host sets itself");

// the approval is offered only when it can work
eq(approveWhy(null, true), "Lưu quy tắc trước khi duyệt.", "no rule yet");
eq(approveWhy(saved, true), "Lưu thay đổi trước khi duyệt.", "unsaved change");
eq(approveWhy(saved, false), null, "approvable");
eq(approveWhy(rule("todo", { rule: { perHour: 1, limits: { maxSeconds: 60 } } }), false), "Chọn quyền của lần chạy trước khi duyệt.", "no permissions");
eq(
  approveWhy(rule("todo", { rule: { perHour: 1, permissions: {}, limits: { maxTurns: 5 } } }), false),
  "Cần giới hạn thời gian hoặc chi phí trước khi duyệt.",
  "turns only",
);

// ---- keys, notice and offer ----
eq(matchBoards(["/r/app", "/r/other", "/r/app2"], [REPO, "/r/x", REPO], REPO), ["/r/app", "/r/app2"], "keys whose main worktree is the repo");
eq(matchBoards(["/r/app"], [null], REPO), [], "a folder outside a repo maps to nothing");
eq(matchBoards(["/r/app"], [REPO], ""), [], "no repo, no key");
const auto = col("a", "Auto", { auto: true });
const plainCol = col("p", "Plain");
eq(noticeShown([auto], REPO, [], true), true, "old auto column, nothing armed: notice");
eq(noticeShown([auto], REPO, [rule("doing", { state: "armed" })], true), false, "an armed rule of the repo: no notice");
eq(noticeShown([auto], REPO, [rule("doing", { state: "armed", repo: "/r/other" })], true), true, "a rule of another repo does not count");
eq(noticeShown([auto], REPO, [rule("doing", { state: "waiting" })], true), true, "a waiting rule does not count");
eq(noticeShown([plainCol], REPO, [], true), false, "no auto column: no notice");
eq(noticeShown([auto], REPO, [], false), false, "a host without the cap: no notice");
eq(offerShown([plainCol], {}, REPO, true), true, "an old set (any column), no set of its own: offer");
eq(offerShown([plainCol], { [REPO]: [] }, REPO, true), false, "converted: no offer");
eq(offerShown([], {}, REPO, true), false, "no old column: nothing to offer");
eq(offerShown([plainCol], {}, REPO, false), false, "a host without the cap: no offer");
eq(offerShown([plainCol], undefined, REPO, true), true, "no file key at all");
eq(offerShown([plainCol], { ["__proto__"]: 1 } as object, REPO, true), true, "only own keys count");

// ---- the conversion table of 3.6, row by row ----
const HOST = ["fix", "review-flow"];
const old: BoardColumn[] = [
  col("c1", "Làm", { role: "doing", auto: true, max: 3, statuses: ["open"], handler: flow("fix") }), // candidate, status doing; max and statuses dropped
  col("c2", "Duyệt", { role: "review", auto: true, handler: { kind: "workflow", choice: { source: "iketerm", id: "review-flow" }, stage: 1 } }), // candidate; stage dropped
  col("c3", "Xong", { role: "done", auto: true, handler: flow("fix") }), // candidate with no status
  col("c4", "Không vai", { role: null, auto: true, handler: flow("fix") }), // candidate with no status
  col("c5", "Lạ", { role: "todo", auto: true, handler: flow("gone") }), // not listed
  col("c6", "Của repo", { role: "todo", auto: true, handler: { kind: "workflow", choice: { source: "repo", id: "fix" }, stage: null } }), // not listed (source repo)
  col("c7", "Chủ trì", { role: "doing", auto: true, handler: { kind: "workflow", choice: { source: "lead" }, stage: null } }), // lead
  col("c8", "Gõ", { role: "doing", auto: true, handler: { kind: "prompt", text: "gõ" } }), // prompt
  col("c9", "Tay", { role: "doing", auto: false, handler: flow("fix") }), // not auto: untouched
  col("c10", "Không xử lý", { role: "doing", auto: true }), // auto with no handler: nothing to convert
];
const conv = convertRules(old, HOST);
eq(
  conv.candidates.map((c) => [c.column, c.workflow, c.status]),
  [
    ["Làm", "fix", "doing"],
    ["Duyệt", "review-flow", "review"],
    ["Xong", "fix", null],
    ["Không vai", "fix", null],
  ],
  "candidates",
);
eq(
  conv.lines.map((l) => [l.name, l.code]),
  [
    ["Làm", "candidate"],
    ["Duyệt", "candidate"],
    ["Xong", "candidate_no_status"],
    ["Không vai", "candidate_no_status"],
    ["Lạ", "not_listed"],
    ["Của repo", "not_listed"],
    ["Chủ trì", "lead"],
    ["Gõ", "prompt"],
  ],
  "lines: a non-auto column and an auto column with no handler have none",
);
eq(conv.lines[0].dropped, ["max", "statuses"], "max and the tracker statuses are dropped");
eq(conv.lines[1].dropped, ["stage", "max"], "the stage is dropped");
eq(
  conv.lines.every((l) => l.dropped.includes("max")),
  true,
  "max is dropped on every auto column",
);
eq(convertRules(old, []).candidates, [], "a host that lists no workflow converts none");
eq(convertRules([plainCol], HOST), { candidates: [], lines: [] }, "no auto column offers nothing");
eq(convertRules([], HOST), { candidates: [], lines: [] }, "no old column offers nothing");
eq(convertRules(null as unknown as BoardColumn[], HOST), { candidates: [], lines: [] }, "a bad file value offers nothing");
eq(convertRules([null, 3, { auto: true }] as unknown as BoardColumn[], HOST), { candidates: [], lines: [] }, "garbage entries are skipped");
eq(JSON.stringify(convertRules(old, HOST)), JSON.stringify(conv), "converting twice gives the same result");

// every column of the repo goes to `auto` false, converted or not; every other field is unchanged
const retired = retireBoards(old);
eq(
  retired.every((c) => c.auto === false),
  true,
  "auto off on every column",
);
eq(
  retired.map((c) => ({ ...c, auto: true })),
  old.map((c) => ({ ...c, auto: true })),
  "every other field unchanged",
);
eq(old[0].auto, true, "the input is not mutated");
eq(retireBoards(retired), retired, "retiring twice gives the same columns");
eq(retireBoards(undefined as unknown as BoardColumn[]), [], "a bad file value");
// the column part and the rule part read the same old columns
eq(convertColumns(old).set.length, 6, "the column set of the same old columns is complete");

// ---- candidates: nothing is guessed ----
const cf = conv.candidates.map(candidateForm);
eq(cf[0].status, "doing", "status from the role");
eq(cf[2].status, "", "no role: the owner picks one or skips");
eq(
  [cf[0].form.prompt, cf[0].form.set.level, cf[0].form.perHour, cf[0].form.set.seconds],
  ["", "", "", ""],
  "template, level, count and time limit all start empty",
);
eq(candidateProblems(cf[0]), ["prompt_empty", "per_hour", "seconds", "level"], "the confirm names each thing the owner still has to give");
eq(candidateProblems(cf[2]), [], "a candidate with no status is skipped, not a problem");
eq(candidateReady(cf), false, "the owner has not filled the first one in");
const filled = (c: (typeof cf)[number]) => ({
  ...c,
  form: { ...c.form, prompt: "Chỉ dẫn", perHour: "2", set: { ...c.form.set, level: "edit" as const, seconds: "300" } },
});
eq(candidateReady([filled(cf[0]), cf[2], cf[3]]), true, "filled ones are ready, the ones with no status are skipped");
const without = (c: (typeof cf)[number], over: Partial<(typeof cf)[number]["form"]> & { level?: string; seconds?: string }) => ({
  ...c,
  form: {
    ...c.form,
    ...over,
    set: {
      ...c.form.set,
      ...(over.level !== undefined ? { level: over.level as never } : {}),
      ...(over.seconds !== undefined ? { seconds: over.seconds } : {}),
    },
  },
});
eq(candidateReady([without(filled(cf[0]), { perHour: "" })]), false, "no count: not ready");
eq(candidateReady([without(filled(cf[0]), { perHour: "21" })]), false, "a count over the host's bound: not ready");
eq(candidateReady([without(filled(cf[0]), { seconds: "" })]), false, "no time limit: not ready");
eq(candidateReady([without(filled(cf[0]), { seconds: "7201" })]), false, "a time limit over the bound: not ready");
eq(candidateReady([without(filled(cf[0]), { level: "" })]), false, "no level: not ready");
eq(candidateReady([without(filled(cf[0]), { prompt: "  " })]), false, "no template: not ready");
eq(candidateReady([{ ...filled(cf[2]), status: "review" }]), true, "a candidate with no status that gets one is held to the same form");
eq(candidateReady([{ ...cf[2], status: "review" }]), false, "and is not ready while empty");

// ---- two candidates for one (repo, status): none converted, each line names the others ----
const twin: BoardColumn[] = [
  col("t1", "Duyệt A", { role: "review", auto: true, handler: flow("fix") }),
  col("t2", "Duyệt B", { role: "review", auto: true, handler: { kind: "workflow", choice: { source: "iketerm", id: "review-flow" }, stage: 1 } }),
  col("t3", "Làm", { role: "doing", auto: true, handler: flow("fix") }),
  col("t4", "Duyệt C", { role: "review", auto: true, handler: flow("fix") }),
  col("t5", "Không vai", { role: null, auto: true, handler: flow("fix") }),
];
const tw = convertRules(twin, HOST);
eq(
  tw.candidates.map((c) => c.column),
  ["Làm", "Không vai"],
  "columns that collide on a status are not candidates; the others stay",
);
eq(
  tw.lines.map((l) => [l.name, l.code, l.with ?? null]),
  [
    ["Duyệt A", "collision", ["Duyệt B", "Duyệt C"]],
    ["Duyệt B", "collision", ["Duyệt A", "Duyệt C"]],
    ["Làm", "candidate", null],
    ["Duyệt C", "collision", ["Duyệt A", "Duyệt B"]],
    ["Không vai", "candidate_no_status", null],
  ],
  "each colliding column is listed with the columns it collides with",
);
eq(
  ruleLineText(tw.lines[0]),
  "Không chuyển: cột Duyệt B, Duyệt C cũng thành quy tắc cho cùng một trạng thái, mà mỗi trạng thái chỉ có một quy tắc. Bạn tự làm một quy tắc cho trạng thái đó.",
  "the line names the other columns",
);
eq(en[ruleLineText(tw.lines[0], (k) => k)] !== undefined, true, "the collision line has its English text");
eq(convertRules([twin[0], twin[2]], HOST).candidates.length, 2, "one column per status still converts both");
// a status the owner picks for a no-status candidate can collide too
const pick = tw.candidates.map(candidateForm);
eq(statusClash(pick), [false, false], "no clash while the no-status one is unpicked");
eq(statusClash([pick[0], { ...pick[1], status: "doing" }]), [true, true], "the owner picks a status another candidate has: both marked");
eq(candidateReady([filled(pick[0]), { ...filled(pick[1]), status: "doing" }]), false, "and the conversion is not ready");
eq(candidateReady([filled(pick[0]), { ...filled(pick[1]), status: "review" }]), true, "a free status is ready");

// ---- the stored cost limit shows ----
eq(budgetOf(rule("todo", { rule: { perHour: 1, permissions: {}, limits: { maxBudgetUsd: 2.5 } } })), 2.5, "a cost-only rule shows its limit");
eq(budgetOf(saved), undefined, "no budget, nothing to show");
eq(budgetOf(null), undefined, "no rule, nothing to show");

// ---- the old timer's gate (12.1 decision 7, AC20) ----
const up = (cap: boolean | null) => ({ up: cap !== null, cap });
eq(timerAllowed(null, false), false, "before the first read: off");
eq(timerAllowed(up(false), false), true, "host up without the cap: as today");
eq(timerAllowed(up(true), true), false, "host with the cap: off");
eq(timerAllowed(up(null), false), false, "host down: off");
eq(timerAllowed({ up: false, cap: false }, false), false, "host not up: off");
eq(timerAllowed(up(false), true), false, "the cap was seen this session: off even when a later read says false");
// a host that was down at launch and an old one that connects later: the gate opens at the next read
let sawCap = false;
for (const [read, want] of [
  [up(null), false],
  [up(false), true],
] as const) {
  sawCap = sawCapAfter(sawCap, read);
  eq(timerAllowed(read, sawCap), want, `read ${JSON.stringify(read)}`);
}
eq(sawCapAfter(false, up(true)), true, "seeing the cap sets it");
eq(sawCapAfter(true, up(false)), true, "and it stays set");
eq(sawCapAfter(true, up(null)), true, "also while the host is down");
eq(sawCapAfter(false, up(null)), false, "a down host sets nothing");

// ---- every sentence has an English line ----
const sentences = new Set<string>();
const grab = (k: string, p?: Record<string, string | number>) => (sentences.add(k), k.replace(/\{(\w+)\}/g, (_, n: string) => String(p?.[n])));
for (const s of ["waiting", "armed", "void", "stopped"] as const) stateWord(rule("todo", { state: s }), grab);
stateWord(null, grab);
for (const v of ["fence", "rule", "workflow", undefined] as const) voidSentence(v, grab);
for (const r of REASONS) refusalLine(r, grab);
for (const p of ["workflow", "prompt_empty", "prompt_long", "per_hour", "seconds", "settings", "level"] as const) problemText(p, grab);
customPermsNote(cform, grab);
approveWhy(null, true, grab);
approveWhy(saved, true, grab);
approveWhy(rule("todo", { rule: { perHour: 1 } }), false, grab);
approveWhy(rule("todo", { rule: { perHour: 1, permissions: {} } }), false, grab);
for (const l of conv.lines) {
  ruleLineText(l, grab);
  for (const d of l.dropped) droppedText(d, grab);
}
for (const s of sentences) if (!(s in en)) throw new Error(`en.ts has no line for "${s}"`);

console.log("columnRules ok");

// a column whose workflow the host lists but cannot read is not converted, and is not said to be missing
{
  const [line] = convertRules(
    [{ id: "c", name: "Mới", role: "todo", auto: true, handler: { kind: "workflow", choice: { source: "iketerm", id: "later" } } } as never],
    [],
    ["later"],
  ).lines;
  if (line.code !== "unreadable" || !ruleLineText(line).includes("chưa đọc được")) throw new Error(`unreadable column: ${line.code}`);
}
