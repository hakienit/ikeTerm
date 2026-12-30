/**
 * The condition of a workflow's stage (docs/v5-run-canvas-spec.md, section 16): when the stage runs. The host is the one that judges it; this is
 * the page's mirror of its shape, what the editor says is wrong with one, and the words for one and for what a run read of it.
 */
import type { Tr } from "./automaticStop.ts";
import { stageChecksOk } from "./checks.ts";
import type { Stage } from "./framework.ts";

export const SEVERITIES = ["blocker", "high", "medium", "low"] as const;
export type Severity = (typeof SEVERITIES)[number];
export type Condition =
  | { fact: "stage"; stage: string; is: "ran" | "passed_over" }
  | { fact: "findings"; stage: string; step?: string; severity: Severity; is: "at_least" | "less_than"; n: number }
  | { fact: "check"; check: string; is: "passed" | "not_passed" };
export type Fact = Condition["fact"];

/** The host's own note on a stage passed over by its condition, and on its steps, as `wfstage_condition` writes it. */
const PASSED_OVER_NOTE = "the condition is not true";
/** A note of a run's stage, step or node, to show: not the one the page already says beside it, in its own words. */
export const shownNote = (note: string | null | undefined): string | undefined => (note && note !== PASSED_OVER_NOTE ? note : undefined);

/** What one run read for a condition (16.4). `word`: of the tables of 16.6; `missing`: there was nothing to judge, and the stage ran. */
export type ConditionResult = { holds: boolean; count?: number; word?: string; missing?: true };
/** A stage of a run that has a condition; no `result`: not judged yet. */
export type RunCondition = { stage: string; condition: Condition; result?: ConditionResult };

/** The most findings a condition asks about. */
export const MAX_COUNT = 99;
/** The most nodes a graph may have (16.8). */
export const MAX_GRAPH_NODES = 200;

/** A stage whose end a person or a check decides always runs (AC35): no gate, no push, not manual, no required checks. */
// a gate of spaces is sent as it stands, and the host counts it as one
export const takesCondition = (s: Stage): boolean => !s.gate && !s.push && s.mode !== "manual" && !s.checks?.length;

const isText = (v: unknown): v is string => typeof v === "string";

/** Whether a value read from a file has the shape of a condition. */
export function isCondition(v: unknown): v is Condition {
  const c = v as Record<string, unknown> | null;
  if (!c || typeof c !== "object") return false;
  if (c.fact === "stage") return isText(c.stage) && (c.is === "ran" || c.is === "passed_over");
  if (c.fact === "check") return isText(c.check) && (c.is === "passed" || c.is === "not_passed");
  if (c.fact !== "findings") return false;
  return (
    isText(c.stage) &&
    (c.step === undefined || isText(c.step)) &&
    (SEVERITIES as readonly unknown[]).includes(c.severity) &&
    (c.is === "at_least" || c.is === "less_than") &&
    typeof c.n === "number"
  );
}

/** The condition with its keys in one order and no empty `step`, so two copies of one compare as the same. Anything else stays as it is. */
export function cleanCondition(c: Condition): Condition {
  if (!isCondition(c)) return c;
  if (c.fact === "stage") return { fact: c.fact, stage: c.stage, is: c.is };
  if (c.fact === "check") return { fact: c.fact, check: c.check, is: c.is };
  return { fact: c.fact, stage: c.stage, ...(c.step ? { step: c.step } : {}), severity: c.severity, is: c.is, n: c.n };
}

/** The earlier stages a condition on `stages[at]` can name for `fact`. Nobody reports findings in a manual stage. */
export const askable = (stages: readonly Stage[], at: number, fact: "stage" | "findings"): Stage[] =>
  stages.slice(0, at).filter((s) => fact === "stage" || s.mode !== "manual");

/** What a host would refuse in the condition of `stages[at]` (16.2), as a sentence the stage's name goes after; null: nothing. */
export function conditionProblem(stages: readonly Stage[], at: number): string | null {
  const s = stages[at];
  const c = s.condition;
  if (c === undefined) return null;
  if (!isCondition(c)) return "Giai đoạn có điều kiện không đọc được";
  if (!takesCondition(s)) return "Giai đoạn có duyệt, đẩy, chờ người hoặc kiểm tra bắt buộc thì không đặt được điều kiện";
  if (c.fact === "check") return stageChecksOk([c.check]) ? null : "Giai đoạn có điều kiện kiểm tra chưa có tên hợp lệ";
  const named = stages.findIndex((x) => x.id === c.stage);
  if (named < 0) return "Giai đoạn có điều kiện gọi tới giai đoạn đã xoá";
  if (named >= at) return "Giai đoạn có điều kiện gọi tới giai đoạn không còn đứng trước";
  if (c.fact !== "findings") return null;
  if (stages[named].mode === "manual") return "Giai đoạn có điều kiện đếm lỗi của giai đoạn chờ người, nơi không ai báo lỗi";
  if (c.step !== undefined && !stages[named].steps.some((p) => p.id === c.step)) return "Giai đoạn có điều kiện gọi tới bước đã bỏ";
  return Number.isInteger(c.n) && c.n >= 1 && c.n <= MAX_COUNT ? null : "Giai đoạn có điều kiện đếm lỗi cần số từ 1 đến 99";
}

/** The condition a stage starts with when it is given one, and after its fact is changed. */
export function newCondition(stages: readonly Stage[], at: number, fact: Fact = "stage"): Condition {
  const named = fact === "check" ? undefined : askable(stages, at, fact).at(-1);
  if (!named) return { fact: "check", check: "", is: "passed" };
  return fact === "findings" ? { fact, stage: named.id, severity: "low", is: "at_least", n: 1 } : { fact: "stage", stage: named.id, is: "ran" };
}

/** The question is always 0 (16.8): a fix loop ends only when no blocker and no high finding is left. */
export const alwaysZero = (stages: readonly Stage[], c: Condition): boolean =>
  c.fact === "findings" && (c.severity === "blocker" || c.severity === "high") && !!stages.find((s) => s.id === c.stage)?.fixLoop;

/** The stages of a copy: every stage and step under a new id, and the conditions put over to them (16.8). */
export function copyStages(stages: readonly Stage[], newId: () => string): Stage[] {
  const ids = new Map<string, string>();
  const copied = stages.map((s) => {
    const id = newId();
    ids.set(s.id, id);
    const steps = s.steps.map((p) => {
      const step = newId();
      ids.set(`${s.id}:${p.id}`, step);
      return { ...p, id: step };
    });
    return { ...s, id, steps };
  });
  return copied.map((s) => {
    const c = s.condition;
    if (!isCondition(c) || c.fact === "check") return s;
    const step = c.fact === "findings" && c.step !== undefined ? { step: ids.get(`${c.stage}:${c.step}`) ?? c.step } : {};
    return { ...s, condition: { ...c, stage: ids.get(c.stage) ?? c.stage, ...step } };
  });
}

/** What a sentence calls a stage, and a step of one. */
export type Names = { stage: (id: string) => string; step: (stage: string, step: string) => string };

/** The names a condition's sentence uses, of a workflow's stages or a run's. A step goes by its Role, with its place when the stage has that Role twice. */
export function namesOf(
  stages: readonly { id: string; name: string; steps: readonly { id: string; role: string }[] }[],
  roleName: (id: string) => string | undefined,
): Names {
  return {
    stage: (id) => stages.find((s) => s.id === id)?.name || "?",
    step: (stage, step) => {
      const steps = stages.find((s) => s.id === stage)?.steps ?? [];
      const i = steps.findIndex((p) => p.id === step);
      if (i < 0) return "?";
      const role = roleName(steps[i].role) ?? "?";
      return steps.filter((p) => p.role === steps[i].role).length > 1 ? `${role} (${i + 1})` : role;
    },
  };
}

const LEVELS: Record<Severity, string> = { blocker: "chặn", high: "cao trở lên", medium: "vừa trở lên", low: "mọi mức" };
export const levelWord = (tr: Tr, severity: Severity): string => tr(LEVELS[severity]);

/** The condition as one sentence, for the editor and for a run's panel. */
export function conditionText(tr: Tr, c: Condition, names: Names): string {
  if (!isCondition(c)) return tr("Điều kiện không đọc được.");
  if (c.fact === "check") return tr(c.is === "passed" ? "Chỉ chạy khi kiểm tra {name} đang đạt." : "Chỉ chạy khi kiểm tra {name} chưa đạt.", { name: c.check });
  if (c.fact === "stage")
    return tr(c.is === "ran" ? "Chỉ chạy khi giai đoạn {stage} đã chạy." : "Chỉ chạy khi giai đoạn {stage} đã bị bỏ qua.", {
      stage: names.stage(c.stage),
    });
  const where = c.step === undefined ? names.stage(c.stage) : `${names.stage(c.stage)} › ${names.step(c.stage, c.step)}`;
  return tr(
    c.is === "at_least"
      ? "Chỉ chạy khi {where} có ít nhất {count} lỗi do agent báo ({level})."
      : "Chỉ chạy khi {where} có ít hơn {count} lỗi do agent báo ({level}).",
    { where, count: c.n, level: levelWord(tr, c.severity) },
  );
}

/** What was read, by the word of 16.6, when it decided. */
const READ: Record<string, string> = {
  ran: "giai đoạn được hỏi đã chạy",
  passed_over: "giai đoạn được hỏi đã bị bỏ qua",
  passed: "kiểm tra đang đạt",
  failed: "kiểm tra không đạt",
  timeout: "kiểm tra quá giờ",
  content: "mã đã đổi từ lần kiểm tra trước",
};
/** Why there was nothing to judge (16.6). */
const MISSING: Record<string, string> = {
  never: "kiểm tra chưa chạy lần nào, hoặc không có trong danh sách",
  approval: "danh sách kiểm tra chưa được duyệt hoặc duyệt không còn hiệu lực",
  unreadable: "không đọc được danh sách kiểm tra",
  command: "lệnh kiểm tra đã đổi từ lần chạy trước",
  unmeasured: "không đo được nội dung thư mục",
  refused: "host không chạy được kiểm tra",
  stopped: "kiểm tra đã bị dừng",
  lost: "kiểm tra bị mất liên lạc",
  waiting: "kiểm tra chưa xong",
  running: "kiểm tra chưa xong",
  passed_over: "giai đoạn được hỏi đã bị bỏ qua",
  no_answer: "có bước không trả lời",
  unfit: "có câu trả lời không đúng dạng",
};

const known = (tr: Tr, table: Record<string, string>, word: string) => (Object.hasOwn(table, word) ? tr(table[word]) : word);

/** What a run's panel says under the condition (16.9). A word this page does not know is shown as it came. */
export function resultText(tr: Tr, result: ConditionResult | undefined): { verdict: string; read?: string } {
  if (!result) return { verdict: tr("Chưa xét") };
  if (result.missing) return { verdict: tr("Không có số liệu để xét ({why}), nên giai đoạn vẫn chạy.", { why: known(tr, MISSING, result.word ?? "") }) };
  const read = result.count !== undefined ? tr("{count} lỗi, agent tự báo", { count: result.count }) : result.word && known(tr, READ, result.word);
  return { verdict: tr(result.holds ? "Đúng" : "Không đúng"), ...(read && { read: tr("Đã đọc: {what}", { what: read }) }) };
}
