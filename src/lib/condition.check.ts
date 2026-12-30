// Run: node --experimental-strip-types src/lib/condition.check.ts
import {
  alwaysZero,
  askable,
  cleanCondition,
  conditionProblem,
  conditionText,
  copyStages,
  isCondition,
  namesOf,
  newCondition,
  resultText,
  shownNote,
  takesCondition,
  type Condition,
} from "./condition.ts";
import { translate } from "./translate.ts";
import type { Stage } from "./framework.ts";

const eq = (got: unknown, want: unknown, why = "check") => {
  const [a, b] = [JSON.stringify(got), JSON.stringify(want)];
  if (a !== b) throw new Error(`${why}: got ${a}, want ${b}`);
};

const stage = (id: string, more: Partial<Stage> = {}): Stage => ({
  id,
  name: id.toUpperCase(),
  arrangement: "sequence",
  mode: "auto",
  steps: [{ id: "one", role: "dev", task: "t" }],
  fixLoop: null,
  gate: "",
  ...more,
});

// AC35: the four kinds take none
eq(takesCondition(stage("a")), true);
eq(takesCondition(stage("a", { gate: " " })), false, "the host takes a gate of spaces for a gate, so the page does too");
for (const more of [{ gate: "ok?" }, { push: true }, { mode: "manual" as const }, { checks: ["test"] }]) {
  eq(takesCondition(stage("a", more)), false, JSON.stringify(more));
}

const findings = (more: Partial<Extract<Condition, { fact: "findings" }>> = {}): Condition => ({
  fact: "findings",
  stage: "plan",
  severity: "low",
  is: "at_least",
  n: 1,
  ...more,
});
const flow = (condition: Condition, more: Partial<Stage> = {}) => [
  stage("plan"),
  stage("hand", { mode: "manual" }),
  stage("build", { condition, ...more }),
  stage("last"),
];
const problem = (condition: Condition, more: Partial<Stage> = {}) => conditionProblem(flow(condition, more), 2);
eq(conditionProblem([stage("a")], 0), null, "no condition, no problem");
for (const ok of [
  findings(),
  findings({ step: "one", n: 99 }),
  { fact: "stage", stage: "hand", is: "passed_over" },
  { fact: "check", check: "lint", is: "not_passed" },
] as Condition[]) {
  eq(problem(ok), null, JSON.stringify(ok));
}
eq(problem(findings(), { gate: "g" }), "Giai đoạn có duyệt, đẩy, chờ người hoặc kiểm tra bắt buộc thì không đặt được điều kiện");
eq(problem(findings({ stage: "gone" })), "Giai đoạn có điều kiện gọi tới giai đoạn đã xoá");
eq(problem(findings({ stage: "last" })), "Giai đoạn có điều kiện gọi tới giai đoạn không còn đứng trước");
eq(problem(findings({ stage: "build" })), "Giai đoạn có điều kiện gọi tới giai đoạn không còn đứng trước", "not itself");
eq(problem(findings({ stage: "hand" })), "Giai đoạn có điều kiện đếm lỗi của giai đoạn chờ người, nơi không ai báo lỗi");
eq(problem(findings({ step: "two" })), "Giai đoạn có điều kiện gọi tới bước đã bỏ");
for (const n of [0, 100, 1.5, Number.NaN]) eq(problem(findings({ n })), "Giai đoạn có điều kiện đếm lỗi cần số từ 1 đến 99", String(n));
for (const check of ["", " lint", "a​b", "x".repeat(41)]) {
  eq(problem({ fact: "check", check, is: "passed" }), "Giai đoạn có điều kiện kiểm tra chưa có tên hợp lệ", JSON.stringify(check));
}
// a file with something else in the place of a condition is a problem, never a throw
for (const bad of [null, 1, {}, { fact: "command", command: "rm" }, { fact: "findings", stage: "plan" }]) {
  eq(isCondition(bad), false, JSON.stringify(bad));
  eq(problem(bad as unknown as Condition), "Giai đoạn có điều kiện không đọc được", JSON.stringify(bad));
}

eq(
  askable(flow(findings()), 2, "stage").map((s) => s.id),
  ["plan", "hand"],
);
eq(
  askable(flow(findings()), 2, "findings").map((s) => s.id),
  ["plan"],
);
eq(newCondition(flow(findings()), 2), { fact: "stage", stage: "hand", is: "ran" }, "the stage before it");
eq(newCondition(flow(findings()), 2, "findings"), findings());
eq(newCondition(flow(findings()), 0), { fact: "check", check: "", is: "passed" }, "the first stage has no earlier one to name");

eq(
  cleanCondition({ n: 2, is: "less_than", severity: "high", step: "", stage: "plan", fact: "findings" }),
  findings({ severity: "high", is: "less_than", n: 2 }),
);
eq(Object.keys(cleanCondition({ is: "ran", stage: "plan", fact: "stage" })), ["fact", "stage", "is"]);

const loop = [stage("plan", { fixLoop: { fixer: "dev", max: 2 } }), stage("b")];
eq(alwaysZero(loop, findings({ severity: "high" })), true);
eq(alwaysZero(loop, findings({ severity: "medium" })), false);
eq(alwaysZero([stage("plan")], findings({ severity: "blocker" })), false);

// a copy names its own stages and steps
let next = 0;
const copied = copyStages(
  [
    stage("plan"),
    stage("build", { condition: findings({ step: "one" }) }),
    stage("c", { condition: { fact: "stage", stage: "build", is: "ran" } }),
    stage("d", { condition: findings({ stage: "gone" }) }),
  ],
  () => `n${++next}`,
);
eq(
  copied.map((s) => [s.id, s.steps[0].id]),
  [
    ["n1", "n2"],
    ["n3", "n4"],
    ["n5", "n6"],
    ["n7", "n8"],
  ],
);
eq(copied[1].condition, findings({ stage: "n1", step: "n2" }));
eq(copied[2].condition, { fact: "stage", stage: "n3", is: "ran" });
eq(copied[3].condition, findings({ stage: "gone" }), "an id nobody has stays");

const say = (key: string, params?: Record<string, unknown>) => key.replace(/\{(\w+)\}/g, (_, k) => String(params?.[k]));
const names = { stage: (id: string) => `S-${id}`, step: (_: string, step: string) => `R-${step}` };
eq(conditionText(say, findings({ severity: "high" }), names), "Chỉ chạy khi S-plan có ít nhất 1 lỗi do agent báo (cao trở lên).");
eq(conditionText(say, findings({ step: "one", is: "less_than" }), names), "Chỉ chạy khi S-plan › R-one có ít hơn 1 lỗi do agent báo (mọi mức).");
eq(conditionText(say, { fact: "stage", stage: "plan", is: "passed_over" }, names), "Chỉ chạy khi giai đoạn S-plan đã bị bỏ qua.");
eq(conditionText(say, { fact: "check", check: "lint", is: "not_passed" }, names), "Chỉ chạy khi kiểm tra lint chưa đạt.");

eq(resultText(say, undefined), { verdict: "Chưa xét" });
eq(resultText(say, { holds: false, count: 0 }), { verdict: "Không đúng", read: "Đã đọc: 0 lỗi, agent tự báo" });
eq(resultText(say, { holds: true, word: "content" }), { verdict: "Đúng", read: "Đã đọc: mã đã đổi từ lần kiểm tra trước" });
eq(resultText(say, { holds: true, word: "a_new_word" }), { verdict: "Đúng", read: "Đã đọc: a_new_word" });
eq(resultText(say, { holds: true, missing: true, word: "no_answer" }), {
  verdict: "Không có số liệu để xét (có bước không trả lời), nên giai đoạn vẫn chạy.",
});
// the names of a sentence: a step goes by its Role, with its place when the stage has that Role twice
{
  const names = namesOf(
    [
      {
        id: "s",
        name: "Build",
        steps: [
          { id: "a", role: "dev" },
          { id: "b", role: "qa" },
          { id: "c", role: "dev" },
        ],
      },
    ],
    (id) => ({ dev: "Dev", qa: "QA" })[id],
  );
  eq([names.stage("s"), names.stage("gone")].join(), "Build,?", "a stage");
  eq([names.step("s", "b"), names.step("s", "c"), names.step("s", "gone")].join(), "QA,Dev (3),?", "a step");
}

// the English plural is chosen by `count`
{
  const en = (key: string, params?: Record<string, string | number>) => translate("en", key, params);
  eq(resultText(en, { holds: true, count: 1 }).read, "Read: 1 finding, as the agents report", "one");
  eq(resultText(en, { holds: true, count: 2 }).read, "Read: 2 findings, as the agents report", "two");
}

// the host's note on a passed-over stage is said by the page already; any other note is shown as it came
eq(
  [shownNote("the condition is not true"), shownNote("done by hand"), shownNote("the condition is not true."), shownNote(undefined)],
  [null, "done by hand", "the condition is not true.", null],
  "note",
);

console.log("condition: ok");
