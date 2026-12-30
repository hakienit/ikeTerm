// The "Cách dùng quy trình" part of Cài đặt › Framework (docs/v2-agent-definitions-spec.md 23 and 24, IKE-347): the uses of a workflow by a department as the host holds them, the form
// of the two kinds (an ikeTerm workflow with folders, a repo's own workflow as a label), and a delete that asks once. A use is a label and a narrowing: nothing here starts a run, and
// no sentence says a folder fences or keeps a run in. Every value is the host's last answer shown as text; every refusal is the host's own words, once.
import { useId, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { Plus, X } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Segmented } from "@/components/ui/segmented";
import { PickSelect } from "@/components/PickSelect";
import { confirmDialog } from "@/components/ConfirmHost";
import { useConfirmLeave, useDraft } from "@/components/settings/draftGuard";
import { PartGate, TextBox, sub } from "@/components/settings/OrgBits";
import { RepoPick } from "@/components/settings/RepoPick";
import { TargetItems } from "@/components/settings/TargetItems";
import { tr } from "@/lib/i18n";
import { deleteArgs } from "@/lib/teams";
import { useKeptRow, useRecordDraft, useRepoNames, useRepoWorkflowNames, type OrgApi } from "@/lib/useOrg";
import {
  FOLDERS_MAX,
  deleteUseArgs,
  folderLine,
  sameUseForm,
  sameUseRecord,
  teamsOfDepartment,
  useChanged,
  useErrors,
  useForm,
  useLabel,
  useSaveArgs,
  useWords,
  withDepartment,
  withKind,
  type UseForm,
  type WorkflowUse,
} from "@/lib/workflowUses";
import { flowOptions, unreadable } from "@/lib/framework";

export function UsesPart({ org, query }: { org: OrgApi; query: string }) {
  const confirmLeave = useConfirmLeave();
  const [edit, setEdit] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const words = useWords(tr);
  const q = query.trim().toLowerCase();
  const repos = useRepoNames(
    org,
    org.uses.map((u) => u.repoId),
  );
  const lists = { workflows: org.workflows, departments: org.departments, teams: org.teams, repos };
  const label = (u: WorkflowUse) => useLabel(u, lists, tr);
  const hasDepartment = org.departments.length > 0;

  const go = (id: string | null) =>
    void confirmLeave().then((ok) => {
      if (!ok) return;
      setProblem(null);
      setEdit(id);
    });
  const remove = async (rec: { id: string; version: number }, name: string) => {
    if (org.busy) return;
    const ok = await confirmDialog(`${tr("Xoá cách dùng {name}?", { name })}\n${words.deleteGone}`, {
      title: tr("Xoá cách dùng quy trình"),
      kind: "warning",
      okLabel: tr("Xoá"),
      cancelLabel: tr("Hủy"),
    }).catch(() => false);
    if (!ok) return;
    setProblem(null);
    const r = await org.deleteUse(deleteUseArgs(rec));
    if (r.error) setProblem(r.error);
    else if (edit === rec.id) setEdit(null);
  };
  const editing = edit !== null && edit !== "new" ? edit : null;
  // the row under edit stays whatever the filter says, and stays when a re-read drops it (the form keeps its typing; the host refuses a stale save in its own words)
  const row = useKeptRow(editing, org.uses.find((u) => u.id === editing) ?? null);
  const listed = row && !org.uses.some((u) => u.id === row.id) ? [...org.uses, row] : org.uses;
  const from = org.usePart.from;
  const what = from === "teams" ? tr("Đội") : from === "departments" ? tr("Phòng ban") : tr("cách dùng quy trình");

  return (
    <PartGate phase={org.usePart.phase} error={org.usePart.error} what={what} onRetry={() => org.retry("use")}>
      <div className="grid gap-3">
        <p className={sub}>{words.noStart}</p>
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
        {org.workflowsError && <p className={sub}>{org.workflowsError}</p>}
        <Card as="section" aria-label={tr("Cách dùng quy trình")} className="grid gap-2" size="sm">
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="text-(length:--text-md) font-semibold">{tr("Cách dùng quy trình")}</h4>
            <span className="flex-1" />
            <Button type="button" size="sm" disabled={!hasDepartment || org.busy} onClick={() => go("new")}>
              {tr("Cách dùng mới")}
            </Button>
          </div>
          {!hasDepartment && <p className={sub}>{tr("Chưa có phòng ban nào: tạo phòng ban ở phần Đội và phòng ban trước.")}</p>}
          {edit === "new" && <UseEditor key="new" org={org} row={null} name={tr("Cách dùng mới")} onClose={() => setEdit(null)} />}
          {org.uses.length === 0 && org.usesUnreadable.length === 0 && edit !== "new" && <p className={sub}>{tr("Chưa có cách dùng quy trình nào.")}</p>}
          <div className="grid gap-2">
            {listed
              .filter((u) => u.id === editing || q === "" || label(u).toLowerCase().includes(q))
              .map((u) =>
                editing === u.id ? (
                  <UseEditor key={u.id} org={org} row={u} name={label(u)} onClose={() => setEdit(null)} />
                ) : (
                  <Card as="article" key={u.id} size="sm" tone="inset" aria-label={label(u)} className="grid gap-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <h5 className="text-xs font-semibold break-words">{label(u)}</h5>
                      <span className={sub}>{tr("Phiên bản {n}", { n: u.version })}</span>
                      <span className="flex-1" />
                      <Button type="button" size="xs" variant="outline" disabled={org.busy} onClick={() => go(u.id)}>
                        {tr("Sửa")}
                      </Button>
                      <Button type="button" size="xs" variant="outline" disabled={org.busy} onClick={() => void remove(u, label(u))}>
                        {tr("Xoá")}
                      </Button>
                    </div>
                    {u.folders.length > 0 && (
                      <p className="text-xs break-all">
                        <span className="text-muted-foreground">{tr("Thư mục")}: </span>
                        {folderLine(u)}
                      </p>
                    )}
                    <TargetItems kind="use" id={u.id} />
                  </Card>
                ),
              )}
            {org.usesUnreadable.map((u) => (
              <Card as="article" key={u.id} size="sm" tone="inset" aria-label={u.id} className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-mono break-all">{u.id}</span>
                <span className={sub}>{tr("Phiên bản {n}", { n: u.version })}</span>
                <span className={sub}>{tr("không đọc được")}</span>
                <span className="flex-1" />
                <Button type="button" size="xs" variant="outline" disabled={org.busy} onClick={() => void remove(deleteArgs(u), u.id)}>
                  {tr("Xoá")}
                </Button>
              </Card>
            ))}
          </div>
        </Card>
      </div>
    </PartGate>
  );
}

function UseEditor({
  org,
  row,
  name,
  onClose,
}: {
  org: OrgApi;
  row: WorkflowUse | null;
  /** What the leave question calls this form: the record's own label, or "Cách dùng mới". */ name: string;
  onClose: () => void;
}) {
  const uid = useId();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // the path of the repo picked, to list that repo's own workflow names (a repo label with no known path offers the typed name only)
  const [paths, setPaths] = useState<Record<string, string>>({});
  const d = useRecordDraft<WorkflowUse, UseForm>(row, { toForm: useForm, same: sameUseRecord, eq: sameUseForm, busy });
  const { form, base, pending } = d;
  const words = useWords(tr);
  useDraft(d.dirty, name);
  // a use saved before may name a workflow this version cannot read: it stays in sight, off, and is not saved again
  const cannot = form.kind === "ikeTerm" && !!org.workflows?.some((x) => x.id === form.workflow && unreadable(x));
  const errors = { ...useErrors(form, tr), ...(cannot && { workflow: tr("Phiên bản này chưa đọc được quy trình này: chọn một quy trình khác.") }) };
  const lock = busy || org.busy;
  const showErrors = d.dirty;
  const repos = useRepoNames(org, [form.repoId]);
  const path = form.repoId === "" ? null : paths[form.repoId] || repos.find((c) => c.id === form.repoId)?.path || null;
  const repoNames = useRepoWorkflowNames(path);
  const departments = [
    ["", tr("Chọn phòng ban")] as const,
    ...(form.department !== "" && !org.departments.some((x) => x.id === form.department) ? [[form.department, form.department] as const] : []),
    ...org.departments.map((x) => [x.id, x.name] as const),
  ];
  const teamsHere = teamsOfDepartment(org.teams, form.department);
  const teamOptions = [
    ["", tr("Cả phòng ban")] as const,
    ...(form.team !== "" && !teamsHere.some((t) => t.id === form.team) ? [[form.team, form.team] as const] : []),
    ...teamsHere.map((t) => [t.id, t.name] as const),
  ];
  const workflows = org.workflows ?? [];
  const workflowOptions = [
    ["", tr("Chọn quy trình")] as const,
    ...(form.workflow !== "" && !workflows.some((x) => x.id === form.workflow) ? [[form.workflow, form.workflow] as const] : []),
    ...flowOptions(workflows, form.workflow, tr("Chưa đọc được")),
  ];
  const setFolder = (i: number, p: string) => d.set({ folders: form.folders.map((x, j) => (j === i ? p : x)) });
  const pick = async (i: number) => {
    const got = await open({ directory: true, multiple: false }).catch(() => null);
    if (typeof got === "string") setFolder(i, got);
  };
  const save = async () => {
    if (lock || pending || Object.keys(errors).length > 0) return;
    setBusy(true);
    setProblem(null);
    const r = await org.saveUse(useSaveArgs(base, form));
    setBusy(false);
    if (r.record) onClose();
    else if (r.error) setProblem(r.error);
  };
  const err = (m?: string) => (showErrors && m ? <p className="text-(length:--text-caption) text-state-error">{m}</p> : null);

  return (
    <Card as="section" aria-label={row ? tr("Sửa cách dùng quy trình") : tr("Cách dùng mới")} size="sm" className="grid gap-3">
      <h5 className="text-xs font-semibold text-muted-foreground">{row ? tr("Sửa cách dùng quy trình") : tr("Cách dùng mới")}</h5>
      {pending && base && (
        <Alert variant="warning" role="status" className="grid gap-2 text-xs">
          <span>{`${tr("Đã đổi ở nơi khác:")} ${useChanged(base, pending, tr).join(", ")}`}</span>
          <span className="flex flex-wrap gap-2">
            <Button type="button" size="xs" variant="outline" onClick={() => d.adopt(pending)}>
              {tr("Dùng bản trên host")}
            </Button>
            <Button type="button" size="xs" variant="outline" onClick={d.keepMine}>
              {tr("Giữ bản của tôi")}
            </Button>
          </span>
        </Alert>
      )}
      <Segmented
        value={form.kind}
        label={tr("Loại cách dùng")}
        onChange={(k) => !lock && d.set(withKind(form, k))}
        options={[
          ["ikeTerm", tr("Quy trình của ikeTerm")],
          ["repo", tr("Quy trình riêng của repo")],
        ]}
      />
      <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
        <div className="grid content-start gap-1 text-xs text-muted-foreground">
          <span>{tr("Phòng ban")}</span>
          <PickSelect
            label={tr("Phòng ban")}
            value={form.department}
            disabled={lock}
            options={departments}
            onChange={(v) => d.set(withDepartment(form, v, org.teams))}
          />
          {err(errors.department)}
        </div>
        <div className="grid content-start gap-1 text-xs text-muted-foreground">
          <span>{tr("Đội")}</span>
          <PickSelect label={tr("Đội")} value={form.team} disabled={lock} options={teamOptions} onChange={(team) => d.set({ team })} />
        </div>
      </div>
      {form.kind === "ikeTerm" ? (
        <>
          <div className="grid content-start gap-1 text-xs text-muted-foreground">
            <span>{tr("Quy trình")}</span>
            <PickSelect label={tr("Quy trình")} value={form.workflow} disabled={lock} options={workflowOptions} onChange={(workflow) => d.set({ workflow })} />
            {cannot ? <p className="text-(length:--text-caption) text-state-error">{errors.workflow}</p> : err(errors.workflow)}
          </div>
          <fieldset className="grid content-start gap-2 text-xs text-muted-foreground" disabled={lock}>
            <legend className="mb-1">{tr("Thư mục")}</legend>
            {form.folders.map((f, i) => (
              <div key={i} className="grid gap-1">
                <TextBox id={`${uid}-f${i}`} label={tr("Thư mục {n}", { n: i + 1 })} value={f} disabled={lock} onChange={(p) => setFolder(i, p)} />
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="xs" variant="outline" disabled={lock} onClick={() => void pick(i)}>
                    {tr("Chọn thư mục")}
                  </Button>
                  <Button
                    type="button"
                    size="icon-xs"
                    variant="ghost"
                    disabled={lock || form.folders.length <= 1}
                    aria-label={tr("Bỏ thư mục {n}", { n: i + 1 })}
                    onClick={() => d.set({ folders: form.folders.filter((_, j) => j !== i) })}
                  >
                    <X />
                  </Button>
                </div>
              </div>
            ))}
            <div>
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={lock || form.folders.length >= FOLDERS_MAX}
                onClick={() => d.set({ folders: [...form.folders, ""] })}
              >
                <Plus />
                {tr("Thêm thư mục")}
              </Button>
            </div>
            {err(errors.folders)}
          </fieldset>
          <p className={sub}>
            {words.folders} {words.noRights} {words.noStart}
          </p>
        </>
      ) : (
        <>
          <RepoPick
            legend={tr("Repo")}
            value={form.repoId === "" ? [] : [form.repoId]}
            held={base?.repoId ? [base.repoId] : []}
            org={org}
            multiple={false}
            disabled={lock}
            onChange={(ids, options) => {
              const id = ids[0] ?? "";
              setPaths((p) => ({ ...p, ...Object.fromEntries(options.filter((o) => o.path !== "").map((o) => [o.id, o.path])) }));
              d.set({ repoId: id });
            }}
          />
          {err(errors.repo)}
          {repoNames && repoNames.names.length > 0 && (
            <div className="grid content-start gap-1 text-xs text-muted-foreground">
              <span>{tr("Quy trình của repo")}</span>
              <PickSelect
                label={tr("Quy trình của repo")}
                value={repoNames.names.includes(form.fileName) ? form.fileName : ""}
                disabled={lock}
                options={[["", tr("Chọn tên")] as const, ...repoNames.names.map((n) => [n, n] as const)]}
                onChange={(fileName) => fileName !== "" && d.set({ fileName })}
              />
            </div>
          )}
          {repoNames?.error && <p className={sub}>{tr("Không đọc được danh sách quy trình của repo; gõ tên file.")}</p>}
          <TextBox
            id={`${uid}-file`}
            label={tr("Tên file quy trình")}
            value={form.fileName}
            disabled={lock}
            onChange={(fileName) => d.set({ fileName })}
            error={showErrors ? errors.fileName : undefined}
          />
          <p className={sub}>{words.repoLabel}</p>
        </>
      )}
      {problem && (
        <Alert variant="error" role="alert" className="text-xs text-state-error">
          {problem}
        </Alert>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          size="sm"
          disabled={lock || !!pending || Object.keys(errors).length > 0 || (!d.dirty && base !== null)}
          onClick={() => void save()}
        >
          {tr("Lưu")}
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={lock} onClick={() => (d.dirty || pending ? (setProblem(null), d.adopt(base)) : onClose())}>
          {tr("Hủy sửa")}
        </Button>
        {lock && <span className={sub}>{tr("Đang gửi…")}</span>}
        {Object.keys(errors).length > 0 && !lock && <span className={sub}>{tr("Có ô nhập chưa hợp lệ.")}</span>}
        {pending && <span className={sub}>{tr("Chọn một trong hai nút ở trên trước.")}</span>}
        {!d.dirty && base !== null && !pending && !lock && <span className={sub}>{tr("Chưa có thay đổi để lưu.")}</span>}
      </div>
    </Card>
  );
}
