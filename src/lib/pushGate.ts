// The push gate of a workflow stage (H2b, IKE-273; docs/h2b-gated-push-spec.md 8.3): what state a gate is in, what the Desktop sends to decide it,
// and the checks that run before the host's own. Pure code (no Tauri): src/lib/pushGate.check.ts runs it under node. Texts are Vietnamese; the
// component passes them through `tr(...)`.
import type { Gate } from "./tasks.ts";

export type PushStatus = "pending" | "blocked" | "pushing" | "failed" | "done" | "rejected";

/** Sizes of the host (spec 8.2): a title is one line of 1 to 200 bytes, a body at most 16 KiB. */
export const TITLE_MAX = 200;
export const BODY_MAX = 16 * 1024;

/**
 * Where a push gate is; null for a gate that is no push gate. Approved is "done" when `pushed` is set, nothing is pushing and there is no error
 * (the address plays no part: a finished push may have none); else "pushing" while the host works or says nothing, "failed" with an error.
 */
export function pushStatus(g: Gate): PushStatus | null {
  const p = g.push;
  if (!p) return null;
  if (g.state === "rejected") return "rejected";
  if (g.state === "approved") return p.pushing ? "pushing" : p.error ? "failed" : p.pushed ? "done" : "pushing";
  return p.blocked ? "blocked" : "pending";
}

/** What the footer of a push gate says. */
export const PUSH_FOOT: Record<PushStatus, string> = {
  pending: "Chờ bạn duyệt push",
  blocked: "Push đang bị chặn",
  pushing: "Host đang push…",
  failed: "Push chưa xong",
  done: "Đã push",
  rejected: "Đã từ chối push",
};

/** A push gate that still needs the user or the host: pending, blocked, pushing or failed. A done or rejected one waits for nothing. */
export const pushOpen = (g: Gate) => {
  const s = pushStatus(g);
  return s !== null && s !== "done" && s !== "rejected";
};

/** What `gate_decide` takes. A push approval carries the head, stamp and text hash of the gate the person saw (the host refuses it when they differ). */
export function decideArgs(g: Pick<Gate, "id" | "push">, approve: boolean): { id: string; approve: boolean; head?: string; stamp?: string; textHash?: string } {
  const p = g.push;
  return p && approve ? { id: g.id, approve, head: p.head, stamp: p.stamp, textHash: p.textHash } : { id: g.id, approve };
}

const bytes = (s: string) => new TextEncoder().encode(s).length;

/** What is wrong with a new branch name, or null. The host checks it again: this only saves a trip for the plain mistakes. */
export function branchHint(name: string, base: string): string | null {
  const n = name.trim();
  if (n === "") return "Nhập tên nhánh.";
  if (n.startsWith("-")) return "Tên nhánh không bắt đầu bằng dấu gạch.";
  if (/[\s~^:?*[\\]/.test(n) || [...n].some((c) => c < " " || c === "\x7f")) return "Tên nhánh không có dấu cách hay ký tự lạ.";
  if (n.includes("..") || n.includes("@{") || n.startsWith("/") || n.endsWith("/") || n.endsWith(".") || n.endsWith(".lock") || n.includes("//"))
    return "Tên nhánh không hợp lệ.";
  const short = base.replace(/^origin\//, "");
  if (n === short || n === base) return "Không đẩy lên nhánh gốc: đặt tên nhánh mới.";
  return null;
}

/** What is wrong with the title or body, or null. */
export function textProblem(title: string, body: string): string | null {
  const t = title.trim();
  if (t === "") return "Nhập tiêu đề.";
  if (/[\r\n]/.test(t)) return "Tiêu đề chỉ một dòng.";
  if (bytes(t) > TITLE_MAX) return "Tiêu đề quá dài (tối đa 200 byte).";
  if (bytes(body) > BODY_MAX) return "Mô tả quá dài (tối đa 16 KiB).";
  return null;
}

/** What the dialog has edited, to compare with the gate. */
export type PushEdit = { title: string; body: string; branch: string };

/** Whether the fields differ from the gate's: then approving saves them first (`gate_push_edit`). */
export const edited = (g: Gate, e: PushEdit) =>
  !!g.push && (e.title.trim() !== g.push.title || e.body !== g.push.body || (g.push.newBranch && e.branch.trim() !== g.push.branch));

/** Why Approve is off, or null. `ready`: the host is connected; `busy`: a call of the dialog is going. */
export function approveProblem(g: Gate, e: PushEdit, ready: boolean, busy: boolean): string | null {
  const p = g.push;
  if (!p) return "Không phải gate push.";
  if (!ready) return "Host chưa sẵn sàng.";
  if (busy) return "Đang xử lý…";
  const s = pushStatus(g);
  if (s === "blocked") return p.blocked ?? "Push đang bị chặn.";
  if (s !== "pending") return "Gate này đã được xử lý.";
  if (p.total === 0 && p.pathsTotal === 0) return "Không có gì để push.";
  return textProblem(e.title, e.body) ?? (p.newBranch ? branchHint(e.branch, p.base) : null);
}

/** The commit's short hash as the page shows it. */
export const shortHash = (sha: string) => sha.slice(0, 7);

/** Settled push gates kept in memory (a done gate leaves the host's list, but the dialog and the stage still show it). */
const KEEP = 20;

/** `gate` put in the list in place of the gate with its id, or first when new. */
export const upsertGate = (list: Gate[], g: Gate): Gate[] => (list.some((x) => x.id === g.id) ? list.map((x) => (x.id === g.id ? g : x)) : [g, ...list]);

/** The gates a host says need a look: pending ones, and push gates approved and not done yet (pushing or failed), each once. */
export function heldGates(pending: Gate[], approved: Gate[]): Gate[] {
  const out = [...pending];
  for (const g of approved) if (g.push && pushStatus(g) !== "done" && !out.some((x) => x.id === g.id)) out.push(g);
  return out;
}

/**
 * The newest approved gate of each run's root Task, asked one after another: where a running run waits at a push, it is that push (IKE-373). Only a
 * gate of the Task asked is kept. Rejects with the first refusal. `live` is asked before each read; false ends it with what was read, which the caller
 * drops.
 */
export async function runPushes(runs: { taskId: string }[], read: (task: string) => Promise<Gate[]>, live: () => boolean = () => true): Promise<Gate[]> {
  const out: Gate[] = [];
  for (const { taskId } of runs) {
    if (!live()) break;
    out.push(...(await read(taskId)).filter((g) => g.taskId === taskId));
  }
  return out;
}

/** The list after a read of the host: `fresh`, plus the settled push gates (done, rejected) held before, which the host no longer lists. */
export function mergeGates(old: Gate[], fresh: Gate[]): Gate[] {
  const kept = old.filter((g) => g.push && !fresh.some((x) => x.id === g.id) && !pushOpen(g)).slice(0, KEEP);
  // a read that began before an event may be older than what the event said: a settled push gate never goes back, and a higher revision wins
  const newer = (f: Gate) => {
    const o = old.find((x) => x.id === f.id);
    return o?.push && f.push && ((!pushOpen(o) && pushOpen(f)) || o.push.rev > f.push.rev) ? o : f;
  };
  return [...fresh.map(newer), ...kept];
}
