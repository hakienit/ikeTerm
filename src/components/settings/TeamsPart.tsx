// The Đội and department part of Cài đặt › Framework (docs/v2-agent-definitions-spec.md 23 and 24, IKE-347): the lists the host holds, the forms that create and edit them, and a
// delete that asks once. Every value is the host's last answer shown as text; every refusal is the host's own words, once, near the control; nothing is sent twice by itself and
// nothing is sent by Enter (every button has `type="button"`). A lead is shown with its state and no power: nothing here says a lead approves, starts, assigns or decides.
import { useId, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { PickSelect } from "@/components/PickSelect";
import { confirmDialog } from "@/components/ConfirmHost";
import { useConfirmLeave, useDraft } from "@/components/settings/draftGuard";
import { AgentChecks, AgentRadios, PartGate, StateBadge, TextBox, sub } from "@/components/settings/OrgBits";
import { RepoPick } from "@/components/settings/RepoPick";
import { TargetItems } from "@/components/settings/TargetItems";
import { tr } from "@/lib/i18n";
import {
  agentName,
  anyReady,
  deleteArgs,
  departmentChanged,
  departmentErrors,
  departmentForm,
  departmentSaveArgs,
  headChoices,
  leadChoices,
  memberChoices,
  pickInOrder,
  repoChoices,
  repoName,
  sameForm,
  teamChanged,
  teamErrors,
  teamForm,
  teamSaveArgs,
  teamWords,
  type Department,
  type DepartmentForm,
  type RecordRef,
  type Team,
  type TeamForm,
} from "@/lib/teams";
import { useKeptRow, useRecordDraft, type OrgApi } from "@/lib/useOrg";
import { usesNaming } from "@/lib/workflowUses";

type Edit = { kind: "team" | "dept"; id: string };

/** One line of a record: a label and what the host says. */
const Fact = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <>
    <dt className="text-muted-foreground">{label}</dt>
    <dd className="flex flex-wrap items-center gap-1.5 break-words">{children}</dd>
  </>
);

/** Agents named by a record, each by the host's Role name with the host's state. */
function Agents({ ids, states, org }: { ids: string[]; states: Record<string, string>; org: OrgApi }) {
  if (ids.length === 0) return <>—</>;
  return (
    <>
      {ids.map((id) => (
        <span key={id} className="inline-flex items-center gap-1">
          <span className="break-all">{agentName(id, org.hostRoles)}</span>
          <StateBadge state={states[id] ?? "unreadable"} />
        </span>
      ))}
    </>
  );
}

function Repos({ ids, org }: { ids: string[]; org: OrgApi }) {
  const names = repoChoices([], org.uses);
  return <>{ids.length === 0 ? "—" : ids.map((id) => repoName(id, names)).join(", ")}</>;
}

export function TeamsPart({ org, query }: { org: OrgApi; query: string }) {
  const confirmLeave = useConfirmLeave();
  const [edit, setEdit] = useState<Edit | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const w = teamWords(tr);
  const q = query.trim().toLowerCase();
  const shown = (name: string) => q === "" || name.toLowerCase().includes(q);
  const agentsOk = org.agents.phase === "ready";
  const ready = anyReady(org.agents.defs);
  const canCreate = agentsOk && ready && !org.busy;

  /** Another form opens only after a dirty one is let go (the draft guard). */
  const go = (e: Edit | null) =>
    void confirmLeave().then((ok) => {
      if (!ok) return;
      setProblem(null);
      setEdit(e);
    });

  const remove = async (kind: "team" | "dept", rec: RecordRef, name: string) => {
    if (org.busy) return;
    const team = kind === "team";
    const ok = await confirmDialog(`${team ? tr("Xoá Đội {name}?", { name }) : tr("Xoá phòng ban {name}?", { name })}\n${w.deleteGone}`, {
      title: team ? tr("Xoá Đội") : tr("Xoá phòng ban"),
      kind: "warning",
      okLabel: tr("Xoá"),
      cancelLabel: tr("Hủy"),
    }).catch(() => false);
    if (!ok) return;
    setProblem(null);
    const r = await (team ? org.deleteTeam(deleteArgs(rec)) : org.deleteDepartment(deleteArgs(rec)));
    if (r.error) setProblem(r.error);
    else if (edit?.id === rec.id) setEdit(null);
  };

  // the row under edit stays whatever the filter says, and stays when a re-read drops it (the form keeps its typing; the host refuses a stale save in its own words)
  const teamId = edit?.kind === "team" && edit.id !== "new" ? edit.id : null;
  const deptId = edit?.kind === "dept" && edit.id !== "new" ? edit.id : null;
  const teamRow = useKeptRow(teamId, org.teams.find((t) => t.id === teamId) ?? null);
  const deptRow = useKeptRow(deptId, org.departments.find((d) => d.id === deptId) ?? null);
  const teamsAll = teamRow && !org.teams.some((t) => t.id === teamRow.id) ? [...org.teams, teamRow] : org.teams;
  const deptsAll = deptRow && !org.departments.some((d) => d.id === deptRow.id) ? [...org.departments, deptRow] : org.departments;
  const teamsShown = teamsAll.filter((t) => t.id === teamId || shown(t.name));
  const deptsShown = deptsAll.filter((d) => d.id === deptId || shown(d.name));

  return (
    <PartGate phase={org.teamPart.phase} error={org.teamPart.error} what={tr("Đội và phòng ban")} onRetry={() => org.retry("team")}>
      <div className="grid gap-3">
        {org.agents.phase === "loading" && (
          <p role="status" className={sub}>
            {tr("Đang đọc danh sách agent…")}
          </p>
        )}
        {(org.agents.phase === "error" || org.agents.phase === "forbidden") && (
          <PartGate phase={org.agents.phase} error={org.agents.error} what={tr("danh sách agent")} onRetry={() => org.retry("agents")}>
            {null}
          </PartGate>
        )}
        {org.agents.phase === "old" && <p className={sub}>{tr("Host này chưa có định nghĩa agent, nên chưa chọn được agent.")}</p>}
        {agentsOk && !ready && <p className={sub}>{w.noReady}</p>}
        {org.readError && (
          <Alert variant="error" role="alert" className="text-xs text-state-error">
            {tr("Không đọc lại được: {why}", { why: org.readError })}
          </Alert>
        )}
        {problem && (
          <Alert variant="error" role="alert" className="text-xs text-state-error">
            {problem}
          </Alert>
        )}

        <Card as="section" aria-label={tr("Đội")} className="grid gap-2" size="sm">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="text-(length:--text-md) font-semibold">{tr("Đội")}</h4>
            <span className="flex-1" />
            <Button type="button" size="sm" disabled={!canCreate} onClick={() => go({ kind: "team", id: "new" })}>
              {tr("Đội mới")}
            </Button>
          </div>
          {edit?.kind === "team" && edit.id === "new" && <TeamEditor key="new" org={org} row={null} onClose={() => setEdit(null)} />}
          {org.teams.length === 0 && org.teamsUnreadable.length === 0 && !(edit?.kind === "team" && edit.id === "new") && (
            <p className={sub}>{tr("Chưa có Đội nào.")}</p>
          )}
          <div className="grid gap-2">
            {teamsShown.map((t) =>
              teamId === t.id ? (
                <TeamEditor key={t.id} org={org} row={t} onClose={() => setEdit(null)} />
              ) : (
                <Card as="article" key={t.id} size="sm" tone="inset" aria-label={t.name} className="grid gap-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h5 className="text-xs font-semibold break-words">{t.name}</h5>
                    <span className={sub}>{tr("Phiên bản {n}", { n: t.version })}</span>
                    <span className="flex-1" />
                    <Button type="button" size="xs" variant="outline" disabled={org.busy} onClick={() => go({ kind: "team", id: t.id })}>
                      {tr("Sửa")}
                    </Button>
                    <Button type="button" size="xs" variant="outline" disabled={org.busy} onClick={() => void remove("team", t, t.name)}>
                      {tr("Xoá")}
                    </Button>
                  </div>
                  {t.description && <p className="text-xs break-words">{t.description}</p>}
                  <dl className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
                    <Fact label={tr("Trưởng nhóm")}>
                      <Agents ids={[t.lead]} states={t.states} org={org} />
                    </Fact>
                    <Fact label={tr("Thành viên")}>
                      <Agents ids={t.members} states={t.states} org={org} />
                    </Fact>
                    <Fact label={tr("Repo")}>
                      <Repos ids={t.repos} org={org} />
                    </Fact>
                    <Fact label={tr("Phòng ban")}>{org.departments.find((d) => d.id === t.department)?.name ?? t.department ?? "—"}</Fact>
                  </dl>
                  {(t.states[t.lead] ?? "unreadable") !== "available" && <p className={sub}>{w.leadNotReady}</p>}
                  {usesNaming(org.uses, "team", t.id).length > 0 && <p className={sub}>{w.usesName}</p>}
                  <TargetItems kind="team" id={t.id} />
                </Card>
              ),
            )}
            {org.teamsUnreadable.map((u) => (
              <Unreadable key={u.id} u={u} disabled={org.busy} onDelete={() => void remove("team", u, u.id)} />
            ))}
          </div>
        </Card>

        <Card as="section" aria-label={tr("Phòng ban")} className="grid gap-2" size="sm">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="text-(length:--text-md) font-semibold">{tr("Phòng ban")}</h4>
            <span className="flex-1" />
            <Button type="button" size="sm" disabled={!canCreate} onClick={() => go({ kind: "dept", id: "new" })}>
              {tr("Phòng ban mới")}
            </Button>
          </div>
          {edit?.kind === "dept" && edit.id === "new" && <DepartmentEditor key="new" org={org} row={null} onClose={() => setEdit(null)} />}
          {org.departments.length === 0 && org.departmentsUnreadable.length === 0 && !(edit?.kind === "dept" && edit.id === "new") && (
            <p className={sub}>{tr("Chưa có phòng ban nào.")}</p>
          )}
          <div className="grid gap-2">
            {deptsShown.map((d) =>
              deptId === d.id ? (
                <DepartmentEditor key={d.id} org={org} row={d} onClose={() => setEdit(null)} />
              ) : (
                <Card as="article" key={d.id} size="sm" tone="inset" aria-label={d.name} className="grid gap-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <h5 className="text-xs font-semibold break-words">{d.name}</h5>
                    <span className={sub}>{tr("Phiên bản {n}", { n: d.version })}</span>
                    <span className="flex-1" />
                    <Button type="button" size="xs" variant="outline" disabled={org.busy} onClick={() => go({ kind: "dept", id: d.id })}>
                      {tr("Sửa")}
                    </Button>
                    <Button type="button" size="xs" variant="outline" disabled={org.busy} onClick={() => void remove("dept", d, d.name)}>
                      {tr("Xoá")}
                    </Button>
                  </div>
                  {d.description && <p className="text-xs break-words">{d.description}</p>}
                  <dl className="grid grid-cols-[7rem_minmax(0,1fr)] gap-x-3 gap-y-1 text-xs">
                    <Fact label={tr("Người đứng đầu")}>
                      <Agents ids={[d.lead]} states={d.states} org={org} />
                    </Fact>
                    <Fact label={tr("Repo")}>
                      <Repos ids={d.repos} org={org} />
                    </Fact>
                    <Fact label={tr("Đội")}>
                      {org.teams.filter((t) => t.department === d.id).length === 0
                        ? "—"
                        : org.teams
                            .filter((t) => t.department === d.id)
                            .map((t) => t.name)
                            .join(", ")}
                    </Fact>
                  </dl>
                  {(d.states[d.lead] ?? "unreadable") !== "available" && <p className={sub}>{w.headNotReady}</p>}
                  {usesNaming(org.uses, "department", d.id).length > 0 && <p className={sub}>{w.usesName}</p>}
                </Card>
              ),
            )}
            {org.departmentsUnreadable.map((u) => (
              <Unreadable key={u.id} u={u} disabled={org.busy} onDelete={() => void remove("dept", u, u.id)} />
            ))}
          </div>
        </Card>
      </div>
    </PartGate>
  );
}

/** A record the host could not read: its id and version, and the one thing the host lets the owner do with it (AC227). */
function Unreadable({ u, disabled, onDelete }: { u: RecordRef; disabled: boolean; onDelete: () => void }) {
  return (
    <Card as="article" size="sm" tone="inset" aria-label={u.id} className="flex flex-wrap items-center gap-2 text-xs">
      <span className="font-mono break-all">{u.id}</span>
      <span className={sub}>{tr("Phiên bản {n}", { n: u.version })}</span>
      <span className={sub}>{tr("không đọc được")}</span>
      <span className="flex-1" />
      <Button type="button" size="xs" variant="outline" disabled={disabled} onClick={onDelete}>
        {tr("Xoá")}
      </Button>
    </Card>
  );
}

/** The buttons under a form, and the "changed elsewhere" choice above it. */
function FormFoot({
  problem,
  pending,
  changed,
  disabled,
  clean,
  errors,
  onSave,
  onCancel,
  onUse,
  onKeep,
}: {
  problem: string | null;
  pending: boolean;
  changed: string[];
  disabled: boolean;
  clean: boolean;
  errors: boolean;
  onSave: () => void;
  onCancel: () => void;
  onUse: () => void;
  onKeep: () => void;
}) {
  return (
    <>
      {pending && (
        <Alert variant="warning" role="status" className="grid gap-2 text-xs">
          <span>{`${tr("Đã đổi ở nơi khác:")} ${changed.join(", ")}`}</span>
          <span className="flex flex-wrap gap-2">
            <Button type="button" size="xs" variant="outline" onClick={onUse}>
              {tr("Dùng bản trên host")}
            </Button>
            <Button type="button" size="xs" variant="outline" onClick={onKeep}>
              {tr("Giữ bản của tôi")}
            </Button>
          </span>
        </Alert>
      )}
      {problem && (
        <Alert variant="error" role="alert" className="text-xs text-state-error">
          {problem}
        </Alert>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" disabled={disabled || pending || errors || clean} onClick={onSave}>
          {tr("Lưu")}
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={onCancel}>
          {tr("Hủy sửa")}
        </Button>
        {disabled && <span className={sub}>{tr("Đang gửi…")}</span>}
        {errors && !disabled && <span className={sub}>{tr("Có ô nhập chưa hợp lệ.")}</span>}
        {pending && <span className={sub}>{tr("Chọn một trong hai nút ở trên trước.")}</span>}
        {clean && !pending && !errors && !disabled && <span className={sub}>{tr("Chưa có thay đổi để lưu.")}</span>}
      </div>
    </>
  );
}

function TeamEditor({ org, row, onClose }: { org: OrgApi; row: Team | null; onClose: () => void }) {
  const uid = useId();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const d = useRecordDraft<Team, TeamForm>(row, {
    toForm: teamForm,
    same: (a, b) => teamChanged(a, b, (k) => k).length === 0,
    eq: sameForm,
    busy,
  });
  const { form, base, pending } = d;
  useDraft(d.dirty, form.name.trim() || tr("Đội mới"));
  const w = teamWords(tr);
  const held = base?.members ?? [];
  const members = memberChoices(org.agents.defs, base, org.hostRoles);
  const leads = leadChoices(form.members, org.agents.defs, base, org.hostRoles);
  const errors = teamErrors(form, tr);
  const lock = busy || org.busy;
  const departments = [
    ["", tr("Không có")] as const,
    ...(form.department !== "" && !org.departments.some((x) => x.id === form.department) ? [[form.department, form.department] as const] : []),
    ...org.departments.map((x) => [x.id, x.name] as const),
  ];
  const named = base ? usesNaming(org.uses, "team", base.id).length > 0 : false;
  const save = async () => {
    if (lock || pending || Object.keys(errors).length > 0) return;
    setBusy(true);
    setProblem(null);
    const r = await org.saveTeam(teamSaveArgs(base, form));
    setBusy(false);
    if (r.record) onClose();
    else if (r.error) setProblem(r.error);
  };
  return (
    <Card as="section" aria-label={row ? tr("Sửa Đội") : tr("Đội mới")} size="sm" className="grid gap-3">
      <h5 className="text-xs font-semibold text-muted-foreground">{row ? tr("Sửa Đội") : tr("Đội mới")}</h5>
      <TextBox
        id={`${uid}-name`}
        label={tr("Tên")}
        value={form.name}
        disabled={lock}
        error={errors.name && form.name !== "" ? errors.name : undefined}
        onChange={(name) => d.set({ name })}
      />
      <TextBox id={`${uid}-desc`} label={tr("Mô tả")} rows={2} value={form.description} disabled={lock} onChange={(description) => d.set({ description })} />
      <AgentChecks
        legend={tr("Thành viên")}
        choices={members}
        selected={form.members}
        held={held}
        disabled={lock}
        error={errors.members}
        onToggle={(id, on) => {
          const next = pickInOrder(
            members.map((m) => m.id),
            form.members,
            id,
            on,
          );
          d.set({ members: next, lead: next.includes(form.lead) ? form.lead : "" });
        }}
      />
      <AgentRadios
        legend={tr("Trưởng nhóm")}
        choices={leads}
        value={form.lead}
        held={base ? [base.lead] : []}
        disabled={lock}
        error={form.members.length > 0 ? errors.lead : undefined}
        onChange={(lead) => d.set({ lead })}
      />
      <div className="grid gap-1 text-xs text-muted-foreground">
        <span>{tr("Phòng ban")}</span>
        <PickSelect label={tr("Phòng ban")} value={form.department} disabled={lock} options={departments} onChange={(department) => d.set({ department })} />
        {named && <p className={sub}>{w.usesName}</p>}
      </div>
      <RepoPick
        legend={tr("Repo")}
        value={form.repos}
        held={base?.repos ?? []}
        uses={org.uses}
        multiple
        disabled={lock}
        onChange={(repos) => d.set({ repos })}
      />
      <FormFoot
        problem={problem}
        pending={pending !== null}
        changed={base && pending ? teamChanged(base, pending, tr) : []}
        disabled={lock}
        clean={!d.dirty && base !== null}
        errors={Object.keys(errors).length > 0}
        onSave={() => void save()}
        onCancel={() => (d.dirty || pending ? (setProblem(null), d.adopt(base)) : onClose())}
        onUse={() => d.adopt(pending)}
        onKeep={d.keepMine}
      />
    </Card>
  );
}

function DepartmentEditor({ org, row, onClose }: { org: OrgApi; row: Department | null; onClose: () => void }) {
  const uid = useId();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const d = useRecordDraft<Department, DepartmentForm>(row, {
    toForm: departmentForm,
    same: (a, b) => departmentChanged(a, b, (k) => k).length === 0,
    eq: sameForm,
    busy,
  });
  const { form, base, pending } = d;
  useDraft(d.dirty, form.name.trim() || tr("Phòng ban mới"));
  const heads = headChoices(org.agents.defs, base, org.hostRoles);
  const errors = departmentErrors(form, tr);
  const lock = busy || org.busy;
  const save = async () => {
    if (lock || pending || Object.keys(errors).length > 0) return;
    setBusy(true);
    setProblem(null);
    const r = await org.saveDepartment(departmentSaveArgs(base, form));
    setBusy(false);
    if (r.record) onClose();
    else if (r.error) setProblem(r.error);
  };
  return (
    <Card as="section" aria-label={row ? tr("Sửa phòng ban") : tr("Phòng ban mới")} size="sm" className="grid gap-3">
      <h5 className="text-xs font-semibold text-muted-foreground">{row ? tr("Sửa phòng ban") : tr("Phòng ban mới")}</h5>
      <TextBox
        id={`${uid}-name`}
        label={tr("Tên")}
        value={form.name}
        disabled={lock}
        error={errors.name && form.name !== "" ? errors.name : undefined}
        onChange={(name) => d.set({ name })}
      />
      <TextBox id={`${uid}-desc`} label={tr("Mô tả")} rows={2} value={form.description} disabled={lock} onChange={(description) => d.set({ description })} />
      <AgentRadios
        legend={tr("Người đứng đầu")}
        choices={heads}
        value={form.lead}
        held={base ? [base.lead] : []}
        disabled={lock}
        error={errors.lead}
        onChange={(lead) => d.set({ lead })}
      />
      <RepoPick
        legend={tr("Repo")}
        value={form.repos}
        held={base?.repos ?? []}
        uses={org.uses}
        multiple
        disabled={lock}
        onChange={(repos) => d.set({ repos })}
      />
      <FormFoot
        problem={problem}
        pending={pending !== null}
        changed={base && pending ? departmentChanged(base, pending, tr) : []}
        disabled={lock}
        clean={!d.dirty && base !== null}
        errors={Object.keys(errors).length > 0}
        onSave={() => void save()}
        onCancel={() => (d.dirty || pending ? (setProblem(null), d.adopt(base)) : onClose())}
        onUse={() => d.adopt(pending)}
        onKeep={d.keepMine}
      />
    </Card>
  );
}
