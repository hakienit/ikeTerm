// The one question on leaving Chờ xếp (docs/v2-agent-definitions-spec.md 25 and 26, IKE-350, Q39 a): when it is asked, what the Desktop's own read of the column rules says about
// the Chưa giao column, which targets can take "Chuyển và giao…", and every sentence of the question. Pure code (no Tauri import, no React): src/lib/leaveBacklog.check.ts runs it
// under node. The question writes nothing: it answers `cancel`, `move` or `moveGive` and the card menu does the move. It never says that nothing can start (a column rule fires on
// its own thread after a move), and it never says that a lead may do anything. Text goes through `say`.
import { stateWord, type Say } from "./agentDefs.ts";
import { targetWords } from "./assignee.ts";
import type { AssigneeNow, ItemStatus, WorkItem } from "./viec.ts";

/** What a column rule is for this question: the plain shape of the rules the Desktop read (a rule row of the host, its repo, its column and its word). */
export type RuleRow = { repo: string; status: string; state: string };
/** `armed`: a rule for the Chưa giao column of the repo is approved and on. `row`: a rule for it exists in another state. `none`: the rules are read, fresh, and hold none. `unknown`: not known. `noCap`: the host holds no column rules at all (not known to hold none, so the give stays off). */
export type RuleState = "armed" | "row" | "none" | "unknown" | "noCap";

/** A typed target is present when the host names a kind, or answers the pair `unreadable` alone. */
const typed = (now: AssigneeNow | undefined): now is AssigneeNow =>
  now !== undefined && (now.kind === "agent" || now.kind === "team" || now.kind === "use" || now.unreadable === true);

/** Whether the question is asked: the move from Chờ xếp to Chưa giao of a Việc with a typed assignee (an agent, an Đội, a use, or a pair answered `unreadable` alone); no other move, no other Việc. */
export const leaveAsks = (item: Pick<WorkItem, "assigneeTarget">, from: ItemStatus, to: ItemStatus): boolean =>
  from === "backlog" && to === "todo" && typed(item.assigneeTarget);

/**
 * What the Desktop's read of the rules says about the Chưa giao column of a Việc's repo. The host takes the row for the repo and the column whatever its state and decides the state
 * only when it fires, so only "no row" is `none`, and only when the read is fresh: `rules` is `null` while loading, failed, not read, or a reload is in flight (the caller passes it
 * only while it is settled). A Việc with no repo fires nothing; a host that answered it holds no column rules is `noCap` (the give from the question stays off, with its own reason).
 */
export function ruleState(rules: RuleRow[] | null, o: { repo: string | null; noCap: boolean }): RuleState {
  if (o.noCap) return "noCap"; // a host without column rules is not a host known to hold none: "Chuyển và giao…" stays off (PLAN.md, narrowing of Q39 a)
  if (!o.repo) return "none";
  if (rules === null) return "unknown";
  const rows = rules.filter((r) => r.repo === o.repo && r.status === "todo");
  if (rows.length === 0) return "none";
  return rows.some((r) => r.state === "armed") ? "armed" : "row";
}

/** Whether a target can take "Chuyển và giao…": an agent only when `available`, an Đội that is neither gone nor unreadable, a use that is neither gone, unreadable nor without its workflow. */
export function giveTargetOk(now: AssigneeNow | undefined): boolean {
  if (!typed(now) || now.unreadable === true || now.missing === true) return false;
  if (now.kind === "agent") return now.state === "available";
  if (now.kind === "team") return true;
  return now.kind === "use" && now.workflowMissing !== true;
}

/** Every sentence of the question, for one Việc, through `say`; `giveOff` is why "Chuyển và giao…" is off (visible text), or `null` when it is on. */
export function leaveWords(item: Pick<WorkItem, "key" | "assignee" | "assigneeTarget">, rule: RuleState, say: Say) {
  const now = item.assigneeTarget;
  const w = targetWords(now, say);
  const name = (item.assignee ?? "").trim() || (now?.id ?? "");
  const target = [w?.kind ?? say("Người nhận"), name, w?.note ?? ""].filter((x) => x !== "").join(" · ");
  const off = !giveTargetOk(now)
    ? now?.kind === "agent" && now.missing !== true && now.unreadable !== true
      ? say("Agent này chưa Sẵn sàng: {state}.", { state: stateWord(now.state ?? "", say) })
      : say("Người nhận không còn trên host, không đọc được hoặc đã mất quy trình.")
    : rule === "armed" || rule === "row"
      ? say("Cột Chưa giao có quy tắc: chuyển trước, rồi giao từ thẻ khi thẻ cho thấy quy tắc đã làm gì.")
      : rule === "noCap"
        ? say("Host này chưa có quy tắc cột: chuyển trước, rồi giao từ thẻ.")
        : rule === "unknown"
          ? say("Chưa đọc được các quy tắc cột: chuyển trước, rồi giao từ thẻ.")
          : null;
  return {
    title: say("Chuyển {key} ra khỏi Chờ xếp?", { key: item.key }),
    target,
    notGiven: say("Chuyển sang Chưa giao không tự giao Việc cho agent. Chỉ một quy tắc cột bạn đã duyệt mới có thể bắt đầu một lần chạy."),
    ruleLine:
      rule === "armed"
        ? say("Cột Chưa giao có quy tắc đã duyệt: chuyển có thể bắt đầu một lần chạy.")
        : rule === "row"
          ? say("Cột Chưa giao có quy tắc (chưa bật lúc này): chuyển có thể bắt đầu một lần chạy khi quy tắc bật.")
          : null,
    cancel: say("Hủy"),
    move: say("Chuyển"),
    moveGive: say("Chuyển và giao…"),
    giveOff: off,
  };
}
