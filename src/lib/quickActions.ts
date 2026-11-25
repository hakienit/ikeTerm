// Quick actions: saved prompts (config.json `snippets`) shown in a side panel for the active tab. Pure code:
// quickActions.check.ts runs it under node.
import type { Snippet } from "@/types";

/** An old snippet has no mode: it types, as the snippet picker always did. */
export const modeOf = (s: Snippet): "send" | "type" => s.mode ?? "type";

/** The actions for a tab of `repo`: every-repo ones first, then that repo's own, in the saved order. ⌘⇧1–9 follow this order. */
export function actionsFor(snippets: Snippet[], repo: string | null): { daily: Snippet[]; repo: Snippet[]; all: Snippet[] } {
  const daily = snippets.filter((s) => !s.scope);
  const own = repo ? snippets.filter((s) => s.scope === repo) : [];
  return { daily, repo: own, all: [...daily, ...own] };
}

export type QuickVars = { branch: string | null; repo: string | null; tab: string };
export const VARS = ["{{branch}}", "{{repo}}", "{{tab}}"] as const;

/** The prompt with `{{branch}}`, `{{repo}}` (its folder name) and `{{tab}}` filled in. An unknown value leaves the name. */
export function fill(text: string, v: QuickVars): string {
  const repo = v.repo ? v.repo.split(/[\\/]/).filter(Boolean).at(-1)! : "";
  return text
    .replaceAll("{{branch}}", v.branch ?? "{{branch}}")
    .replaceAll("{{repo}}", repo || "{{repo}}")
    .replaceAll("{{tab}}", v.tab);
}

/** Moves the snippet at `from` to where `to` is, for drag to reorder. */
export function move<T>(list: T[], from: number, to: number): T[] {
  if (from === to || from < 0 || to < 0 || from >= list.length || to >= list.length) return list;
  const next = [...list];
  const [x] = next.splice(from, 1);
  next.splice(to, 0, x);
  return next;
}

/** A starter set the panel offers when there is none yet: everyday prompts that send right away. */
export const STARTER: Snippet[] = [
  { name: "Tiếp tục", text: "tiếp tục", mode: "send", icon: "▶" },
  { name: "Đang làm gì?", text: "Tóm tắt ngắn: đang làm gì, đã xong gì, còn gì.", mode: "send", icon: "❓" },
  { name: "Chạy lại test", text: "Chạy lại test liên quan tới thay đổi trên {{branch}}, sửa nếu fail.", mode: "send", icon: "🧪" },
  { name: "Review diff", text: "Review diff hiện tại: lỗi, thiếu test, đặt tên.", mode: "send", icon: "🔍" },
  { name: "Commit", text: "Commit thay đổi trên {{branch}} với message rõ ràng.", mode: "type", icon: "✅" },
];

export const ICONS = ["⚡", "▶", "❓", "🧪", "🔍", "✅", "📝", "🧹", "📄", "📦", "🚀", "🐛", "🔁", "💬"];
