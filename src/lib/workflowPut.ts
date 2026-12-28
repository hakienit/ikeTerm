// "Lưu lên host" (docs/v4-quality-gates-spec.md 13.6): whether the host's copy of a workflow is this one, what a put would change there, and
// what the editor says about it. It compares; it does not send. Pure code: src/lib/workflowPut.check.ts runs it under node.
import type { Tr } from "./automaticStop.ts";
import { gateOfError } from "./checks.ts";
import { nameProblems, workflowProblems, type FrameworkWorkflow, type Role } from "./framework.ts";
import { visible } from "./transcript.ts";
import { hostImport, rolesOf, type HostWorkflow } from "./workflows.ts";

/** A workflow as it would be sent, so a field one side leaves out or adds is no difference. `builtin` changes nothing a run does. */
function sendable(w: FrameworkWorkflow): FrameworkWorkflow {
  // an empty text may come back with no key at all; filled before `hostImport`, so both sides hold their keys in one order. The host trims
  // a workflow's name
  const whole = { ...w, name: w.name.trim(), description: w.description ?? "", stages: w.stages.map((s) => ({ ...s, gate: s.gate ?? "" })) };
  const sent = hostImport({ roles: [], workflows: [whole] }).workflows[0] as unknown as FrameworkWorkflow;
  delete sent.builtin;
  return sent;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export const sameWorkflow = (mine: FrameworkWorkflow, theirs: FrameworkWorkflow): boolean => same(sendable(mine), sendable(theirs));

/** The fewest ids to move so that `ids`, in our order, comes from `before`: all but a longest part already in that order. */
function moved(before: string[], ids: string[]): string[] {
  const runs: string[][] = [];
  ids.forEach((id, i) => {
    const under = runs.slice(0, i).filter((run) => before.indexOf(run[run.length - 1]) < before.indexOf(id));
    runs.push([...under.reduce<string[]>((best, run) => (run.length > best.length ? run : best), []), id]);
  });
  const kept = runs.reduce<string[]>((best, run) => (run.length > best.length ? run : best), []);
  return ids.filter((id) => !kept.includes(id));
}

/** What the question lists. Stages are told by their id and named by their name. */
export type WorkflowChanges = {
  name: boolean;
  description: boolean;
  added: string[];
  removed: string[];
  moved: string[];
  changed: string[];
  /** A required check that goes away, from a stage that stays or goes: each has a line of its own. */
  unchecked: { stage: string; check: string }[];
};

/** `theirs` absent: the host has no copy, so every stage is new. */
export function putChanges(mine: FrameworkWorkflow, theirs?: FrameworkWorkflow): WorkflowChanges {
  const now = sendable(mine);
  const was = theirs && sendable(theirs);
  const old = new Map((was?.stages ?? []).map((s) => [s.id, s]));
  const both = now.stages.filter((s) => old.has(s.id));
  const reordered = moved(
    [...old.keys()],
    both.map((s) => s.id),
  );
  return {
    name: !!was && was.name !== now.name,
    description: !!was && was.description !== now.description,
    added: now.stages.filter((s) => !old.has(s.id)).map((s) => s.name),
    removed: (was?.stages ?? []).filter((s) => !now.stages.some((n) => n.id === s.id)).map((s) => s.name),
    moved: both.filter((s) => reordered.includes(s.id)).map((s) => s.name),
    changed: both.filter((s) => !same(s, old.get(s.id))).map((s) => s.name),
    unchecked: (was?.stages ?? []).flatMap((s) => {
      const stays = now.stages.find((n) => n.id === s.id);
      // exactly, as the host compares: a name written in another case is another name
      return (s.checks ?? []).filter((c) => !stays?.checks?.includes(c)).map((check) => ({ stage: (stays ?? s).name, check }));
    }),
  };
}

/** Of the roles the workflow uses: those a put adds, and those the host keeps as it has them, also when they differ. */
export function putRoles(mine: FrameworkWorkflow, host: Pick<HostWorkflow, "roles">): { added: string[]; kept: string[] } {
  const has = new Set(host.roles.map((r) => r.id));
  const used = rolesOf(mine);
  return { added: used.filter((id) => !has.has(id)), kept: used.filter((id) => has.has(id)) };
}

/** The answer of `host_workflow_look`; a shape that is not one reads as a copy that cannot be read, never as none. */
export function fillLook(answer: unknown): HostWorkflow {
  const a = (answer && typeof answer === "object" ? answer : {}) as Partial<HostWorkflow>;
  const roles = Array.isArray(a.roles) ? a.roles : [];
  const stageChecks = a.stageChecks === true;
  if (a.state === "absent") return { state: "absent", roles, stageChecks };
  if (a.state !== "there" || !a.workflow || !Array.isArray(a.workflow.stages)) return { state: "unreadable", roles, stageChecks };
  return { state: "there", workflow: a.workflow, roles, stageChecks, ...(typeof a.extension === "string" && { extension: a.extension }) };
}

/** What `host_workflow_put` takes: the workflow, the roles it uses, and the copy the owner was shown, as the host sent it. */
export function putArgs(mine: FrameworkWorkflow, roles: Role[], seen: FrameworkWorkflow | undefined) {
  const used = new Set(rolesOf(mine));
  const sent = hostImport({ roles: roles.filter((r) => used.has(r.id)), workflows: [mine] });
  return { workflow: sent.workflows[0], roles: sent.roles, seen: seen ?? null };
}

export type PutLine = { text: string; warn?: true };

/** What the question lists (13.6), the roles by name. A check that goes away has a line of its own, and stands out. */
export function putLines(tr: Tr, changes: WorkflowChanges, roles: { added: string[]; kept: string[] }, name: string): PutLine[] {
  const list = (key: string, names: string[]): PutLine[] => (names.length ? [{ text: tr(key, { names: names.map(visible).join(", ") }) }] : []);
  return [
    ...(changes.name ? [{ text: tr("Đổi tên thành {name}.", { name: visible(name) }) }] : []),
    ...(changes.description ? [{ text: tr("Đổi mô tả.") }] : []),
    ...list("Thêm giai đoạn: {names}.", changes.added),
    ...list("Bỏ giai đoạn: {names}.", changes.removed),
    ...list("Đổi thứ tự giai đoạn: {names}.", changes.moved),
    ...list("Sửa giai đoạn: {names}.", changes.changed),
    ...changes.unchecked.map((u) => ({
      text: tr("Giai đoạn {stage} không còn cần kiểm tra {name}.", { stage: visible(u.stage), name: visible(u.check) }),
      warn: true as const,
    })),
    ...list("Thêm role: {names}.", roles.added),
    ...list("Giữ role như trên host: {names}.", roles.kept),
  ];
}

/** What `host_workflow_look` gave: the copy, or the refusal. Null: not read yet. */
export type HostLook = { look: HostWorkflow } | { code: string; message: string } | null;

/**
 * The line under the editor's buttons. `key` goes through `tr` with `params` and the host's name as `host`; a failed read gives the host's
 * words in `error` instead. `put`: "Lưu lên host" is there; `blocked`: it is off, and this says why. `retry`: the read can be asked again.
 */
export type HostLine = { key?: string; params?: Record<string, string>; error?: string; put: boolean; blocked?: string; retry?: true };

export function hostLine(read: HostLook, mine: FrameworkWorkflow, unsaved: boolean, roles: Pick<Role, "id" | "name">[]): HostLine {
  const why = unsaved
    ? "Lưu quy trình trước khi lưu lên host."
    : nameProblems(mine, roles).length
      ? "Sửa tên có ký tự ẩn trước khi lưu lên host."
      : workflowProblems(mine, roles).length
        ? "Sửa lỗi của quy trình trước khi lưu lên host."
        : undefined;
  const say = (key: string, params?: Record<string, string>): HostLine => ({ key, ...(params && { params }), put: false });
  const down: HostLine = { ...say("Host chưa sẵn sàng."), retry: true };
  const old = say("Host này chưa nhận quy trình từ trình sửa. Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới.");
  if (!read) return say("Đang đọc…");
  if (!("look" in read)) {
    const gate = gateOfError(read.code);
    if (gate === "old") return old;
    return gate === "down" ? down : { error: read.message, put: false, retry: true };
  }
  const { state, workflow, extension, stageChecks } = read.look;
  // a host that takes no stage checks would refuse the put: to this workflow it is an older host
  const takes = !!stageChecks || !mine.stages.some((s) => s.checks?.length);
  const offer = (key: string): HostLine => (takes ? { ...say(key), put: true, ...(why && { blocked: why }) } : old);
  if (extension) return say("Bản trên {host} đi cùng extension {name}, chỉ đổi được bằng extension đó.", { name: visible(extension) });
  if (state === "absent") return offer("{host} chưa có quy trình này.");
  if (state !== "there" || !workflow) return say("ikeTerm này không đọc được bản trên {host}. Cập nhật ikeTerm rồi thử lại.");
  return sameWorkflow(mine, workflow) ? say("Bản trên {host} giống bản này.") : offer("Bản trên {host} khác bản này.");
}
