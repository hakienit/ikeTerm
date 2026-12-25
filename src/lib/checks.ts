// The check list of a repo and its approval (docs/v4-quality-gates-spec.md section 11, V4-1): the form, what makes it unsaved, the limits and
// what is sent. Pure code (no Tauri): src/lib/checks.check.ts runs it under node. The host owns the list and splits each command into arguments;
// nothing here does.
// V4-2 (F2): the card's "chưa chạy kiểm tra" sentences are fixed text, since `HostStatus` says nothing of `checks.run` yet.
import type { CheckList, CheckSave, ChecksOk, RepoScripts } from "@/types";
import type { Tr } from "./automaticStop.ts";
import { visible } from "./transcript.ts";

/** `visible`, and marking the three it lets through for text a person writes: in a command they only hide. */
export const visibleCommand = (command: string): string =>
  visible(command).replace(/\u200c|\u200d|\ufe0f/g, (c) => `⟨U+${c.codePointAt(0)!.toString(16).toUpperCase()}⟩`);

export const MAX_CHECKS = 10;
const MAX_NAME = 40;
const MAX_COMMAND = 1000;
const MAX_MINUTES = 60;
/** The preparing command has no time field: the host stops it after this. */
export const PREPARE_MINUTES = 10;

/** `id` keys the row on the screen; it is not sent. `minutes` stays the typed text. */
export type CheckRow = { id: number; name: string; command: string; minutes: string; required: boolean };
export type CheckForm = { checks: CheckRow[]; prepare: string };

let rows = 0;
export const newRow = (name = "", command = "", minutes = 10, required = true): CheckRow => ({
  id: ++rows,
  name,
  command,
  minutes: String(minutes),
  required,
});

export const formOf = (list: CheckList | null): CheckForm => ({
  checks: (list?.checks ?? []).map((c) => newRow(c.name, c.command, c.minutes, c.required)),
  prepare: list?.prepare ?? "",
});

/** What the app guesses for a repo of this machine that has no list (AC2): rows that are not saved. */
export const suggestion = (scripts: RepoScripts | null): CheckForm => ({
  checks: scripts?.test ? [newRow("test", scripts.test)] : [],
  prepare: scripts?.install ?? "",
});

export const toSave = (repo: string, form: CheckForm, canFence: boolean): CheckSave => ({
  repo,
  checks: form.checks.map((c) => ({ name: c.name.trim(), command: c.command.trim(), minutes: Number(c.minutes.trim()), required: c.required })),
  prepare: form.prepare.trim() || null,
  canFence,
});

/** Whether two forms would save the same list. */
export const sameForm = (a: CheckForm, b: CheckForm): boolean => JSON.stringify(toSave("", a, false)) === JSON.stringify(toSave("", b, false));

/** A form with nothing in it: saving it removes the list. */
export const isEmpty = (form: CheckForm): boolean => !form.checks.length && !form.prepare.trim();

const bytes = (text: string) => new TextEncoder().encode(text).length;

/** Why a row cannot be sent, one sentence, or null. The signs a command may not have are the host's to refuse. */
export function rowProblem(tr: Tr, checks: CheckRow[], i: number): string | null {
  const { name, command, minutes } = checks[i];
  const n = name.trim();
  if (!n) return tr("Đặt tên cho kiểm tra.");
  if ([...n].length > MAX_NAME) return tr("Tên dài tối đa {count} ký tự.", { count: MAX_NAME });
  if (checks.some((c, j) => j < i && c.name.trim().toLowerCase() === n.toLowerCase())) return tr("Hai kiểm tra trùng tên.");
  if (!command.trim()) return tr("Nhập lệnh cho kiểm tra.");
  if (bytes(command.trim()) > MAX_COMMAND) return tr("Lệnh dài tối đa {count} byte.", { count: MAX_COMMAND });
  const m = minutes.trim();
  if (!/^\d+$/.test(m) || Number(m) < 1 || Number(m) > MAX_MINUTES) return tr("Thời gian tối đa từ 1 đến {count} phút.", { count: MAX_MINUTES });
  return null;
}

/** Why the preparing command cannot be sent, or null. */
export function prepareProblem(tr: Tr, form: CheckForm): string | null {
  const p = form.prepare.trim();
  if (!p) return null;
  if (!form.checks.length) return tr("Lệnh chuẩn bị cần ít nhất một kiểm tra.");
  return bytes(p) > MAX_COMMAND ? tr("Lệnh dài tối đa {count} byte.", { count: MAX_COMMAND }) : null;
}

export const formOk = (tr: Tr, form: CheckForm): boolean =>
  form.checks.length <= MAX_CHECKS && !prepareProblem(tr, form) && form.checks.every((_, i) => !rowProblem(tr, form.checks, i));

/** Whether the list the host holds is the one that was sent, approved: a save whose answer was lost did arrive (11.3). */
export const arrived = (sent: CheckSave, held: CheckList | null): boolean =>
  held ? held.state === "approved" && sameForm(formOf(held), formOf({ ...held, ...sent })) : !sent.checks.length;

/** The answer of host_check_list; a shape that is not one reads as a host with no list and no fence. */
export function fillChecks(answer: unknown): ChecksOk {
  const a = (answer && typeof answer === "object" ? answer : {}) as Partial<ChecksOk>;
  return { canFence: a.canFence === true, repo: typeof a.repo === "string" ? a.repo : null, lists: Array.isArray(a.lists) ? a.lists : [] };
}
