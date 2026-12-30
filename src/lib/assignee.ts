// The typed assignee of a Việc on the Desktop (docs/v2-agent-definitions-spec.md 23 and 24, IKE-347): where the picker opens, what it offers and what it cannot
// take, what the form hands to `createArgs` and `editArgs`, and how the host's answer "what it is now" reads. Pure code (no Tauri import, no React):
// src/lib/assignee.check.ts runs it under node. A typed assignee is a label: choosing, saving or clearing one starts nothing.
import { stateWord, type AgentDef, type Say } from "./agentDefs.ts";
import { unreadable } from "./framework.ts";
import { agentName, stateOf, type Team } from "./teams.ts";
import { useLabel, type UseLists, type WorkflowUse } from "./workflowUses.ts";
import type { AssigneeKind, AssigneeNow, AssigneeRef, WorkItem } from "./viec.ts";

/** What the picker holds: "none" (Không giao, explicit), "person" (the text box) or a typed kind with the id picked. `touched`: the owner chose; an untouched picker sends no assignee key. */
export type PickKind = "none" | "person" | AssigneeKind;
export type PickValue = { kind: PickKind; id: string; text: string; touched: boolean };

/**
 * Where the picker opens (decision 9). `box` is the text of today's "Người làm" box, which the owner may have typed in before the picker could show: it arrives on Người with
 * that text kept. Otherwise it opens on the stored value, untouched: the stored target, the stored person, or "Không giao". A stored typed value whose pair could not be read
 * (the host answers `unreadable` alone) opens on "Không giao", untouched; choosing "Không giao" clears it.
 */
export function pickerState(stored: WorkItem | null, box: string): PickValue {
  const text = stored?.assignee ?? "";
  const target = stored?.assigneeTarget;
  if (box !== text) return { kind: "person", id: "", text: box, touched: true };
  if (target?.kind && target.id) return { kind: target.kind, id: target.id, text: "", touched: false };
  if (stored?.assignee != null && !target) return { kind: "person", id: "", text, touched: false };
  return { kind: "none", id: "", text: "", touched: false };
}

/**
 * The text of the "Người làm" box. `pick` is what the owner last chose in the picker (`null`: nothing, or the box was typed in since). When the picker goes (a late
 * `host_status`, a refused typed write) its typed name goes over, so it is not lost. A kind with no name typed leaves the box; "Không giao" empties it.
 */
export const boxText = (pick: PickValue | null, box: string): string =>
  pick === null ? box : pick.kind === "person" ? pick.text : pick.kind === "none" ? "" : pick.text || box;

/** What the form hands to `createArgs` and `editArgs`. Picker off (`null`): today's box, as before. Picker untouched: neither key. */
export function assigneeFields(v: PickValue | null, box: string): { assignee?: string; assigneeTarget?: AssigneeRef | null } {
  if (v === null) return { assignee: box };
  if (!v.touched) return {};
  if (v.kind === "none") return { assignee: "", assigneeTarget: null };
  if (v.kind === "person") return { assignee: v.text, assigneeTarget: null };
  return { assigneeTarget: { kind: v.kind, id: v.id } };
}

/**
 * A person's text equal (after trim, exactly) to the stored name of a typed Việc: the host keeps the typed value when the text is the stored one, so nothing would change and it
 * would look like a success (D102).
 */
export const sameNameBlock = (text: string, before: WorkItem | null): boolean =>
  !!before && before.assigneeTarget != null && before.assignee !== null && text.trim() === before.assignee;

export type PickErrors = { text?: string; target?: string; same?: string };
/** What stops Save: an empty Người box is an error (never "Không giao"), a kind with nothing picked, and a name equal to the stored one of a typed Việc. */
export function pickerErrors(v: PickValue, before: WorkItem | null, say: Say): PickErrors {
  const e: PickErrors = {};
  if (v.kind === "person") {
    if (v.text.trim() === "") e.text = say("Nhập tên người, hoặc chọn Không giao.");
    else if (v.touched && sameNameBlock(v.text, before)) e.same = say("Tên này trùng tên của mục đang giao; nhập tên khác để đổi sang người.");
  } else if (v.kind !== "none" && v.id === "") e.target = say("Chọn một mục trong danh sách.");
  return e;
}

// ---- what the picker offers ----

export type PickOption = { id: string; label: string; sub: string | null; enabled: boolean };
/**
 * Agent: every definition with its state word, only `available` enabled and the others marked "chưa Sẵn sàng"; a host Role with no definition is listed disabled as "chưa có định
 * nghĩa". Đội: any, with its lead's name and state under it (a lead that is not available is shown, never a reason to refuse). Use: a repo use, and an ikeTerm use whose workflow
 * exists; one whose workflow is gone or cannot be read is disabled. An unreadable use is not in the list at all.
 */
export function pickerOptions(
  o: { defs: AgentDef[]; hostRoles: unknown[] | null; teams: Team[]; uses: WorkflowUse[]; lists: UseLists },
  say: Say,
): { agent: PickOption[]; team: PickOption[]; use: PickOption[] } {
  const agent: PickOption[] = o.defs.map((d) => {
    const enabled = d.state === "available";
    return {
      id: d.role,
      label: agentName(d.role, o.hostRoles),
      sub: enabled ? stateWord(d.state, say) : `${stateWord(d.state, say)} · ${say("chưa Sẵn sàng")}`,
      enabled,
    };
  });
  for (const r of o.hostRoles ?? []) {
    const id = typeof (r as { id?: unknown })?.id === "string" ? (r as { id: string }).id : "";
    if (id !== "" && !o.defs.some((d) => d.role === id)) agent.push({ id, label: agentName(id, o.hostRoles), sub: say("chưa có định nghĩa"), enabled: false });
  }
  const team: PickOption[] = o.teams.map((t) => ({
    id: t.id,
    label: t.name,
    sub: say("Trưởng nhóm: {name} ({state})", { name: agentName(t.lead, o.hostRoles), state: stateWord(stateOf(t.lead, o.defs, t.states), say) }),
    enabled: true,
  }));
  const use: PickOption[] = o.uses.map((u) => {
    // the row of a workflow that cannot be read is still there, so the host does not call it gone
    const unread = !!o.lists.workflows?.some((w) => w.id === u.workflow && unreadable(w));
    const why = u.workflowGone ? say("quy trình đã mất") : unread ? say("chưa đọc được quy trình") : null;
    return { id: u.id, label: useLabel(u, o.lists, say), sub: why, enabled: !why };
  });
  return { agent, team, use };
}

// ---- how a typed assignee shows (Q34) ----

export const kindWord = (kind: PickKind, say: Say): string =>
  kind === "agent"
    ? say("Agent")
    : kind === "team"
      ? say("Đội")
      : kind === "use"
        ? say("Cách dùng quy trình")
        : kind === "person"
          ? say("Người")
          : say("Không giao");

/**
 * The kind word and what the host says it is now, for a Việc's detail. `null`: no typed value (the text shows as it did). An unreadable pair comes in two shapes, `unreadable` alone and
 * `kind` and `id` with `unreadable`: both give "không đọc được", the first with no kind word. An agent that is not available is shown as not available.
 */
export function targetWords(now: AssigneeNow | undefined, say: Say): { kind: string | null; note: string | null } | null {
  if (!now) return null;
  const kind = now.kind === "agent" || now.kind === "team" || now.kind === "use" ? kindWord(now.kind, say) : null;
  if (kind === null && now.unreadable !== true) return null;
  if (now.unreadable === true) return { kind, note: say("không đọc được") };
  if (now.missing === true) return { kind, note: say("không còn trên host") };
  if (now.workflowMissing === true) return { kind, note: say("quy trình đã mất") };
  if (now.kind === "agent") {
    if (!now.state) return { kind, note: say("không đọc được") };
    return { kind, note: now.state === "available" ? stateWord(now.state, say) : say("chưa Sẵn sàng: {state}", { state: stateWord(now.state, say) }) };
  }
  return { kind, note: null };
}

/** The Việc, among those read, whose typed assignee names this Đội or use. */
export const naming = (items: WorkItem[], kind: "team" | "use", id: string): WorkItem[] =>
  items.filter((i) => i.assigneeTarget?.kind === kind && i.assigneeTarget?.id === id);
