// The columns of a repo's Tasks board, each with an optional handler: a workflow of ikeTerm (dropping a card opens the
// Give-to-agent dialog on it, or runs one stage of the card's job), an instruction typed into the card's tab, and a status
// to set on the tracker. Pure code: src/lib/boardColumns.check.ts runs it under node.
import type { WorkflowChoice } from "./assign.ts";
import type { Column } from "./taskBoard.ts";

export type ColumnHandler =
  | { kind: "none" }
  | { kind: "workflow"; choice: WorkflowChoice; /** A stage (0-based) to run on a card that already has a job; null: always give. */ stage: number | null }
  | { kind: "prompt"; text: string };

export type BoardColumn = {
  id: string;
  name: string;
  /** Which of ikeTerm's own states fills the column by itself; null: only a drag, or a tracker status, puts a card here. */
  role: Column | null;
  /** Tracker statuses that put a card in this column (Jira status names; `open` or `closed` for GitHub and GitLab). */
  statuses: string[];
  handler: ColumnHandler;
  /** The status to set on the tracker when a card is dropped here, after the user confirms; empty: none. */
  setStatus: string;
  /** When the tracker moves a ticket into one of `statuses`, run the handler by itself. Off unless the user turns it on. */
  auto: boolean;
  /** At most this many automatic runs at once. */
  max: number;
};

export const newColumn = (id: string, name: string, role: Column | null = null): BoardColumn => ({
  id,
  name,
  role,
  statuses: [],
  handler: { kind: "none" },
  setStatus: "",
  auto: false,
  max: 2,
});

/** The starter set: ikeTerm's four states, no handler. */
export const defaultColumns = (): BoardColumn[] => [
  newColumn("todo", "Chưa giao", "todo"),
  newColumn("doing", "Đang làm", "doing"),
  newColumn("review", "Chờ duyệt", "review"),
  newColumn("done", "Xong", "done"),
];

/** The columns of a repo: the ones the user declared, else the starter set. */
export const columnsFor = (boards: Record<string, BoardColumn[]> | undefined, repo: string): BoardColumn[] =>
  boards?.[repo]?.length ? boards[repo] : defaultColumns();

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * The column a card sits in: the one the user dropped it in; else the one whose tracker statuses name the ticket's own
 * status; else the one that takes ikeTerm's state of it; else the first.
 */
export function resolveColumn(columns: BoardColumn[], p: { derived: Column; ticketState: string; placed?: string }): BoardColumn {
  return (
    columns.find((c) => c.id === p.placed) ??
    (p.ticketState ? columns.find((c) => c.statuses.some((s) => same(s, p.ticketState))) : undefined) ??
    columns.find((c) => c.role === p.derived) ??
    columns[0]
  );
}

/** What dropping a card on a column does about its handler. */
export function dropAction(column: BoardColumn, card: { hasJob: boolean }): "give" | "stage" | "prompt" | "none" {
  const h = column.handler;
  if (h.kind === "workflow") return h.stage !== null && card.hasJob ? "stage" : "give";
  return h.kind === "prompt" ? "prompt" : "none";
}

/** The column a ticket moved into by itself on the tracker, with automatic runs on: the first one whose statuses name the new status. */
export function autoColumn(columns: BoardColumn[], before: string | undefined, now: string): BoardColumn | null {
  if (before === undefined || same(before, now)) return null;
  return columns.find((c) => c.auto && c.handler.kind !== "none" && c.statuses.some((s) => same(s, now))) ?? null;
}

/** What stops a set of columns from being saved, as sentences. */
export function columnProblems(columns: BoardColumn[], say: (k: string, p?: Record<string, string | number>) => string = (k) => k): string[] {
  const out: string[] = [];
  if (columns.length === 0) out.push(say("Cần ít nhất một cột."));
  const seen = new Set<string>();
  for (const c of columns) {
    if (c.name.trim() === "") out.push(say("Có cột chưa có tên."));
    else if (seen.has(c.name.trim().toLowerCase())) out.push(`${say("Hai cột trùng tên")}: ${c.name}`);
    seen.add(c.name.trim().toLowerCase());
    if (c.handler.kind === "prompt" && c.handler.text.trim() === "") out.push(`${say("Cột có chỉ dẫn nhưng chưa viết")}: ${c.name}`);
    if (c.auto && c.handler.kind === "none") out.push(`${say("Tự động cần một việc xử lý")}: ${c.name}`);
    if (c.auto && c.statuses.length === 0) out.push(`${say("Tự động cần trạng thái tracker khớp")}: ${c.name}`);
    if (!(c.max >= 1 && c.max <= 10)) out.push(`${say("Giới hạn việc cùng lúc phải từ 1 đến 10")}: ${c.name}`);
  }
  return out;
}
