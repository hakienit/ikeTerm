// "Lưu lên host" (docs/v4-quality-gates-spec.md 13.6): whether the host's copy of a workflow is this one, what a put would change there, and
// what the editor says about it. It compares; it does not send. Pure code: src/lib/workflowPut.check.ts runs it under node.
import type { Tr } from "./automaticStop.ts";
import { gateOfError } from "./checks.ts";
import { MAX_GRAPH_NODES } from "./condition.ts";
import { nameProblems, workflowProblems, type FrameworkWorkflow, type Role } from "./framework.ts";
import { hasRetry } from "./retry.ts";
import { visible } from "./transcript.ts";
import { hostImport, rolesOf, type HostWorkflow } from "./workflows.ts";

export const hasCondition = (w: Pick<FrameworkWorkflow, "stages">): boolean => w.stages.some((s) => s.condition);
/** Whether this workflow can only be a graph on a host: it has a condition or a retry policy (16.8, 17.1). */
export const needsGraph = (w: Pick<FrameworkWorkflow, "stages">): boolean => hasCondition(w) || hasRetry(w);

/** What the host's graph does not keep of a manual stage, and the engine never used (12.4). */
const flat = (s: FrameworkWorkflow["stages"][number]) => (s.mode === "manual" ? { ...s, arrangement: "sequence" as const, fixLoop: null } : s);

/**
 * A workflow as it would be sent, so a field one side leaves out or adds is no difference. `builtin` changes nothing a run does. `graph`: the
 * host's copy is one, so what the way back from it loses is no difference either.
 */
function sendable(w: FrameworkWorkflow, graph = false): FrameworkWorkflow {
  // an empty text may come back with no key at all; filled before `hostImport`, so both sides hold their keys in one order. The host trims
  // a workflow's name
  const stages = w.stages.map((s) => ({ ...s, gate: s.gate ?? "" })).map((s) => (graph ? flat({ ...s, gate: s.gate.trim() }) : s));
  const whole = { ...w, name: w.name.trim(), description: w.description ?? "", stages };
  const sent = hostImport({ roles: [], workflows: [whole] }).workflows[0] as unknown as FrameworkWorkflow;
  delete sent.builtin;
  return sent;
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

export const sameWorkflow = (mine: FrameworkWorkflow, theirs: FrameworkWorkflow, graph = false): boolean =>
  same(sendable(mine, graph), sendable(theirs, graph));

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
  /** The put turns the host's copy into a graph: an older ikeTerm no longer lists it (AC29). */
  becomesGraph?: true;
  /** A manual stage has an arrangement or a fix loop that a graph does not keep. */
  flattened?: true;
};

/** `theirs` absent: the host has no copy, so every stage is new. */
export function putChanges(mine: FrameworkWorkflow, theirs?: FrameworkWorkflow, graph = false): WorkflowChanges {
  const now = sendable(mine, graph);
  const was = theirs && sendable(theirs, graph);
  const writesGraph = graph || needsGraph(mine);
  const flattened = writesGraph && mine.stages.some((s) => s.mode === "manual" && (s.arrangement === "parallel" || s.fixLoop));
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
    ...(!graph && writesGraph && { becomesGraph: true as const }),
    ...(flattened && { flattened: true as const }),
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
  const caps = {
    stageChecks,
    ...(a.conditions === true && { conditions: true }),
    ...(a.retries === true && { retries: true }),
    ...(a.graph === true && { graph: true }),
  };
  if (a.state === "absent") return { state: "absent", roles, ...caps };
  if (a.state !== "there" || !a.workflow || !Array.isArray(a.workflow.stages)) return { state: "unreadable", roles, ...caps };
  return { state: "there", workflow: a.workflow, roles, ...caps, ...(typeof a.extension === "string" && { extension: a.extension }) };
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
    ...(changes.becomesGraph
      ? [{ text: tr("Quy trình này sẽ không hiện trên bản ikeTerm cũ, và quy tắc đã duyệt cho nó phải duyệt lại."), warn: true as const }]
      : []),
    ...(changes.flattened ? [{ text: tr("Giai đoạn chờ người không giữ cách sắp xếp và vòng sửa: host không dùng tới."), warn: true as const }] : []),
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

/** The sentence for a graph the host would not take: at most 200 nodes, and a workflow that is a graph there stays one. */
export function tooBig(mine: Pick<FrameworkWorkflow, "stages">, graph: boolean | undefined, nodes: number | undefined): string | undefined {
  if (nodes === undefined || nodes <= MAX_GRAPH_NODES || (!graph && !needsGraph(mine))) return undefined;
  if (hasCondition(mine)) return "Quy trình có {n} nút. Điều kiện chỉ dùng được khi có tối đa 200 nút.";
  return hasRetry(mine)
    ? "Quy trình có {n} nút. Tự thử lại chỉ dùng được khi có tối đa 200 nút."
    : "Quy trình có {n} nút. Trên host quy trình này là sơ đồ, chỉ lưu được tối đa 200 nút.";
}

export const CANNOT_RETRY = "Host này không tự thử lại được: cần ikeTerm mới hơn, hoặc máy đó không xác nhận được chương trình cũ đã dừng.";

/** Why this machine's host does not offer what the cap stands for; undefined: it does. */
function offBecause(read: HostLook, cap: "conditions" | "retries", old: string): string | undefined {
  if (!read) return "Đang đọc…";
  if ("look" in read) return read.look[cap] ? undefined : old;
  const gate = gateOfError(read.code);
  if (gate === "old") return old;
  return gate === "down" ? "Host chưa sẵn sàng." : "Chưa đọc được host trên máy này.";
}

/** Why a condition cannot be edited with this machine's host, as the sentence under a stage; undefined: the host takes conditions. */
export const noConditions = (read: HostLook): string | undefined => offBecause(read, "conditions", "Host trên máy này chưa xét được điều kiện của giai đoạn.");
/** The same for a retry policy (17.9). */
export const noRetries = (read: HostLook): string | undefined => offBecause(read, "retries", CANNOT_RETRY);

/** `nodes`: how many the graph of `mine` would have (`workflow_nodes`); absent: not known. */
export function hostLine(read: HostLook, mine: FrameworkWorkflow, unsaved: boolean, roles: Pick<Role, "id" | "name">[], nodes?: number): HostLine {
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
  const { state, workflow, extension, stageChecks, conditions, retries, graph } = read.look;
  // a host that takes no stage checks or no conditions would refuse the put: to this workflow it is an older host
  const takes = (!!stageChecks || !mine.stages.some((s) => s.checks?.length)) && (!!conditions || !hasCondition(mine));
  const big = tooBig(mine, graph, nodes);
  const offer = (key: string): HostLine => {
    if (!takes) return old;
    // not always an older host: one that cannot confirm that the old programs ended offers no retry either (17.5)
    if (!retries && hasRetry(mine)) return say(CANNOT_RETRY);
    const blocked = why ?? big;
    return { ...say(key, blocked && blocked === big ? { n: String(nodes) } : undefined), put: true, ...(blocked && { blocked }) };
  };
  if (extension) return say("Bản trên {host} đi cùng extension {name}, chỉ đổi được bằng extension đó.", { name: visible(extension) });
  if (state === "absent") return offer("{host} chưa có quy trình này.");
  if (state !== "there" || !workflow) return say("ikeTerm này không đọc được bản trên {host}. Cập nhật ikeTerm rồi thử lại.");
  return sameWorkflow(mine, workflow, graph) ? say("Bản trên {host} giống bản này.") : offer("Bản trên {host} khác bản này.");
}
