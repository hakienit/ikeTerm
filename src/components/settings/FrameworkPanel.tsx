import { Badge } from "@/components/ui/badge";
import { Alert } from "@/components/ui/alert";
import { Card } from "@/components/ui/card";
import { useCallback, useId, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { HostCopy } from "@/components/settings/HostCopy";
import { StageEditor } from "@/components/settings/StageEditor";
import { copyStages } from "@/lib/condition";
import { CANNOT_RETRY, needsGraph, noConditions, noRetries, tooBig } from "@/lib/workflowPut";
import { PickSelect } from "@/components/PickSelect";
import { WorkflowCanvas } from "@/components/settings/WorkflowCanvas";
import {
  clearName,
  copyName,
  moveStage,
  nameProblems,
  nameTaken,
  newId,
  stageFor,
  withChecks,
  workflowProblems,
  type Framework,
  type FrameworkWorkflow,
  type Role,
  type Stage,
} from "@/lib/framework";
import { tr } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useConfirmLeave, useDraft } from "@/components/settings/draftGuard";
import { confirmDialog } from "@/components/ConfirmHost";
import { SEED_ROLES, SEED_WORKFLOWS } from "@/lib/frameworkSeed";
import { AgentDefRows, AgentDefSection } from "@/components/settings/AgentDefSection";
import { SecretHint } from "@/components/settings/AgentDefForm";
import { roleSync } from "@/lib/agentDefs";
import { useAgentDefs, type AgentDefsApi } from "@/lib/useAgentDefs";
import { useCheckNames, useHostLook, useNodeCount } from "@/lib/useHostLook";
import { LOCAL_HOST } from "@/lib/workflows";

type Kind = "workflow" | "agent";
type Props = {
  fw: Framework;
  kind: Kind;
  query: string;
  /** MCP server names found in the library (the repos' and the global ones): offered as choices. */
  mcpNames: string[];
  /** Skills of ikeTerm's library and the global folder: what a role may carry. */
  /** Null until read: then no skill shows as gone. */
  skillChoices: { scope: "iketerm" | "global"; name: string }[] | null;
  save: (change: (fw: Framework) => Framework) => Promise<void>;
  /** Adds back the shipped items the user deleted; resolves with how many. */
  restore: () => Promise<number>;
  onError: (message: string) => void;
  /** Opens the run dialog on a saved workflow of ikeTerm. */
  onRun?: (workflowId: string) => void;
  /** The item to open on. */
  initialPicked?: string | null;
  /** How many open jobs run a workflow: told before it is deleted (they keep their own copy). */
  openJobs?: (workflowId: string) => number;
};

const field = "grid gap-1 text-xs text-muted-foreground";
/** A workflow's name and one-line description are cut off in lists, the run dialog and job cards past this. */
/** The way of editing a workflow last picked (form or diagram), for the next one opened. */
const VIEW_KEY = "iketerm.workflowView";
const NAME_MAX = 60;
const DESC_MAX = 160;

/** Characters used, shown near the limit (an older, longer text shows over it in red; the field stops new typing). */
function Count({ n, max }: { n: number; max: number }) {
  if (n < max * 0.8) return null;
  return <span className={cn("tabular-nums", n > max && "text-state-error")}>{`${n}/${max}`}</span>;
}
const pill = "rounded-full border px-2 py-0.5 text-(length:--text-caption)";

const blankRole = (): Role => ({
  id: newId(),
  name: "",
  summary: "",
  instruction: "",
  model: "sonnet",
  effort: "high",
  mcp: [],
  avoidMcp: [],
  inputs: "",
  outputs: "",
  done: "",
  keys: [],
});
const blankStage = (roles: Role[]): Stage => stageFor(roles[0]?.id ?? "");
/** The shipped version of a built-in item the user saved changes to; undefined when unchanged or not built in. */
function shipped<T extends { id: string }>(seed: T[], saved: T | undefined): T | undefined {
  const o = saved && seed.find((x) => x.id === saved.id);
  return o && JSON.stringify(o) !== JSON.stringify(saved) ? o : undefined;
}

const backToShipped = (name: string) =>
  confirmDialog(tr("Đưa {name} về bản mẫu gốc? Thay đổi bạn đã lưu trên mục này sẽ mất.", { name }), {
    title: tr("Framework"),
    kind: "warning",
    okLabel: tr("Về bản gốc"),
    cancelLabel: tr("Hủy"),
  }).catch(() => false);

/** What claude takes for --model and --effort. A value typed in an older version stays listed. */
const MODELS = ["opus", "sonnet", "haiku", "fable"];
const EFFORTS = ["low", "medium", "high", "xhigh", "max"];
const choices = (list: string[], cur?: string) => [
  ["", tr("— mặc định —")] as const,
  ...[...list, ...(cur && !list.includes(cur) ? [cur] : [])].map((v) => [v, v] as const),
];

const blankWorkflow = (roles: Role[]): FrameworkWorkflow => ({ id: newId(), name: "", description: "", stages: [blankStage(roles)] });

const list = (text: string) =>
  text
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

/**
 * ikeTerm's own roles and workflows, in the Library's "ikeTerm" scope. A workflow is stages; a stage is steps (a role
 * and its task) run one after another or at once, automatically as one Workflow script or on the user's click, with an
 * optional fix loop and an optional gate the user approves. A saved workflow runs from here through the same run dialog.
 */
export function FrameworkPanel({ fw, kind, query, mcpNames, skillChoices, save, restore, onError, onRun, initialPicked = null, openJobs }: Props) {
  const [picked, setPicked] = useState<string | null>(initialPicked);
  const [role, setRole] = useState<Role | null>(null);
  const [wf, setWf] = useState<FrameworkWorkflow | null>(null);
  const q = query.trim().toLowerCase();
  const all = useMemo(
    () =>
      kind === "agent"
        ? fw.roles.map((r) => ({ id: r.id, name: r.name, text: r.summary }))
        : fw.workflows.map((w) => ({ id: w.id, name: w.name, text: w.description })),
    [fw, kind],
  );
  const items = all.filter((i) => !q || `${i.name} ${i.text}`.toLowerCase().includes(q));
  // The filter only narrows the list: the editor keeps the item (and its draft) it shows.
  const current = all.find((i) => i.id === picked) ?? all[0];
  const hidden = current && !items.includes(current) && !role && !wf ? current : null;
  const run = (p: Promise<void>) => p.catch((e) => onError(String(e)));
  const [restored, setRestored] = useState<string | null>(null);
  // the host's definitions of this machine's host: read only while the Roles part is open, and nothing is sent by a mount (V2-6)
  const defs = useAgentDefs(kind === "agent");
  const defDirty = useRef(false);
  const onDefDirty = useCallback((d: boolean) => void (defDirty.current = d), []);
  const confirmLeave = useConfirmLeave();
  const guarded = (move: () => void) => void confirmLeave().then((ok) => ok && move());

  // The form shows the draft being edited, else the picked item.
  const shownRole = role ?? (kind === "agent" ? (fw.roles.find((r) => r.id === current?.id) ?? null) : null);
  const shownWf = wf ?? (kind === "workflow" ? (fw.workflows.find((w) => w.id === current?.id) ?? null) : null);

  const saveRole = (r: Role) => {
    void run(
      save((fw) => ({ ...fw, roles: fw.roles.some((x) => x.id === r.id) ? fw.roles.map((x) => (x.id === r.id ? r : x)) : [...fw.roles, r] })).then(
        () => (setRole(null), setPicked(r.id)),
      ),
    );
  };
  const deleteRole = async (id: string) => {
    const name = fw.roles.find((r) => r.id === id)?.name ?? "";
    const using = fw.workflows.filter((w) => w.stages.some((s) => s.steps.some((p) => p.role === id) || s.fixLoop?.fixer === id)).map((w) => w.name);
    const gone = fw.roles.find((r) => r.id === id);
    // the Desktop's file only (D85): the host keeps the Role and its definition, and an unsaved definition goes with the editor
    const onHost = !!gone && defs.phase === "ready" && defs.hostRoles !== null && roleSync(gone, defs.hostRoles) !== "absent";
    const extra = [
      onHost ? tr("Role và định nghĩa trên host vẫn giữ nguyên và vẫn chạy.") : "",
      defDirty.current ? tr("Thay đổi chưa lưu của định nghĩa sẽ mất.") : "",
    ].filter(Boolean);
    const ok = await confirmDialog(
      [
        using.length > 0
          ? tr("Xoá role {name}? Quy trình đang dùng nó: {list}. Các bước đó sẽ báo thiếu role cho tới khi bạn chọn role khác.", {
              name,
              list: using.join(", "),
            })
          : tr("Xoá role {name}?", { name }),
        ...extra,
      ].join("\n"),
      { title: tr("Framework"), kind: "warning", okLabel: tr("Xoá"), cancelLabel: tr("Hủy") },
    ).catch(() => false);
    if (ok)
      void run(
        save((fw) => ({ ...fw, roles: fw.roles.filter((r) => r.id !== id), bindings: fw.bindings.filter((b) => b.role !== id) })).then(
          () => (setRole(null), setPicked(null)),
        ),
      );
  };
  const saveWf = (w: FrameworkWorkflow) => {
    void run(
      save((fw) => ({
        ...fw,
        workflows: fw.workflows.some((x) => x.id === w.id) ? fw.workflows.map((x) => (x.id === w.id ? w : x)) : [...fw.workflows, w],
      })).then(() => (setWf(null), setPicked(w.id))),
    );
  };
  const deleteWf = async (id: string) => {
    const name = fw.workflows.find((w) => w.id === id)?.name ?? "";
    const n = openJobs?.(id) ?? 0;
    const ok = await confirmDialog(
      n > 0 ? tr("Xoá quy trình {name}? {n} job đang mở dùng nó vẫn chạy tiếp bằng bản đã chép vào job.", { name, n }) : tr("Xoá quy trình {name}?", { name }),
      { title: tr("Framework"), kind: "warning", okLabel: tr("Xoá"), cancelLabel: tr("Hủy") },
    ).catch(() => false);
    if (ok) void run(save((fw) => ({ ...fw, workflows: fw.workflows.filter((w) => w.id !== id) })).then(() => (setWf(null), setPicked(null))));
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          disabled={kind === "workflow" && fw.roles.length === 0}
          title={kind === "workflow" && fw.roles.length === 0 ? tr("Tạo ít nhất một role trước.") : undefined}
          onClick={() =>
            guarded(() => {
              if (kind === "agent") (setWf(null), setRole(blankRole()));
              else (setRole(null), setWf(blankWorkflow(fw.roles)));
            })
          }
        >
          {kind === "agent" ? tr("+ Role mới") : tr("+ Quy trình mới")}
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => void run(restore().then((n) => setRestored(n > 0 ? tr("Đã thêm lại {n} mục mẫu.", { n }) : tr("Không thiếu mục mẫu nào."))))}
          title={tr("Thêm lại role và quy trình mẫu đã xoá. Cái bạn đã sửa giữ nguyên.")}
        >
          {tr("Khôi phục mẫu")}
        </Button>
        <span role="status" className="text-xs text-muted-foreground">
          {restored}
        </span>
        {kind === "agent" && (
          <span className="text-xs text-muted-foreground">
            {tr("PM / Orchestrator là tab Claude của bạn: điều phối và hỏi bạn ở mỗi gate, không có chỉ dẫn riêng.")}
          </span>
        )}
      </div>
      <div className="grid grid-cols-[minmax(14rem,19rem)_1fr] items-start gap-3 max-md:grid-cols-1">
        <div className="flex min-w-0 flex-col gap-3">
          <Card as="ul" className="overflow-hidden" aria-label={tr("Danh sách")}>
            {hidden && (
              <li className="border-b bg-muted/70 px-3 py-2 text-xs text-muted-foreground shadow-[inset_2px_0_var(--color-ring)]">
                {tr("Đang sửa: {name} (ẩn bởi bộ lọc)", { name: hidden.name || tr("(chưa đặt tên)") })}
              </li>
            )}
            {items.length === 0 && <li className="px-3 py-3 text-xs text-muted-foreground">{q ? tr("Không mục nào khớp.") : tr("Không có mục nào.")}</li>}
            {items.map((i) => (
              <li key={i.id} className="border-b last:border-b-0">
                <Button
                  type="button"
                  variant="row"
                  size="row"
                  aria-current={i.id === current?.id}
                  onClick={() => i.id !== current?.id && guarded(() => (setRole(null), setWf(null), setPicked(i.id)))}
                  className={cn("flex flex-col items-stretch gap-0.5", i.id === current?.id && "bg-muted/70 shadow-[inset_2px_0_var(--color-ring)]")}
                >
                  <span className="truncate text-(length:--text-compact) font-semibold">{i.name || tr("(chưa đặt tên)")}</span>
                  <span className="truncate text-xs text-muted-foreground">{i.text}</span>
                </Button>
              </li>
            ))}
          </Card>
          {kind === "agent" && <AgentDefRows api={defs} roles={fw.roles} />}
        </div>
        {shownRole && (
          <RoleEditor
            key={shownRole.id}
            initial={shownRole}
            isNew={!fw.roles.some((r) => r.id === shownRole.id)}
            mcpNames={mcpNames}
            skillChoices={skillChoices}
            onSave={saveRole}
            onDelete={deleteRole}
            onCancel={() => setRole(null)}
            defs={defs}
            onDefDirty={onDefDirty}
            others={fw.roles}
            original={shipped(
              SEED_ROLES,
              fw.roles.find((x) => x.id === shownRole.id),
            )}
          />
        )}
        {shownWf && (
          <WorkflowEditor
            key={shownWf.id}
            initial={shownWf}
            roles={fw.roles}
            others={fw.workflows}
            copyOf={(x) => ({
              ...x,
              id: newId(),
              name: copyName(x.name, fw.workflows),
              builtin: false,
              stages: copyStages(x.stages, newId),
            })}
            isNew={!fw.workflows.some((w) => w.id === shownWf.id)}
            onSave={saveWf}
            onDelete={deleteWf}
            onCancel={() => setWf(null)}
            original={shipped(
              SEED_WORKFLOWS,
              fw.workflows.find((x) => x.id === shownWf.id),
            )}
            onRun={onRun}
          />
        )}
      </div>
    </div>
  );
}

function Chips({
  all,
  on,
  onChange,
  label = (n) => n,
  empty,
  markGone,
}: {
  /** Shows a picked item that is no longer offered in red, as gone. */
  markGone?: boolean;
  all: string[];
  on: string[];
  onChange: (next: string[]) => void;
  label?: (n: string) => string;
  empty?: string;
}) {
  const names = [...new Set([...all, ...on])];
  return (
    <div className="flex flex-wrap gap-1.5">
      {names.map((n) => (
        <Button
          key={n}
          type="button"
          variant="outline"
          size="xs"
          aria-pressed={on.includes(n)}
          onClick={() => onChange(on.includes(n) ? on.filter((x) => x !== n) : [...on, n])}
          className={cn(
            pill,
            "text-muted-foreground aria-pressed:border-ring aria-pressed:bg-ring/10 aria-pressed:text-foreground",
            markGone && !all.includes(n) && "border-state-error/50 text-state-error aria-pressed:border-state-error/50 aria-pressed:text-state-error",
          )}
          title={markGone && !all.includes(n) ? tr("Không còn trong thư viện. Bấm để bỏ.") : undefined}
        >
          {on.includes(n) ? "✓ " : ""}
          {label(n)}
          {markGone && !all.includes(n) ? ` ${tr("(không còn)")}` : ""}
        </Button>
      ))}
      {names.length === 0 && <span className="text-xs text-muted-foreground">{empty ?? tr("Chưa thấy MCP nào trong thư viện.")}</span>}
    </div>
  );
}

function RoleEditor({
  initial,
  isNew,
  mcpNames,
  skillChoices,
  onSave,
  onDelete,
  onCancel,
  original,
  others,
  defs,
  onDefDirty,
}: {
  initial: Role;
  /** Every saved role: a name one of them has is taken. */
  others: Role[];
  /** The shipped version, when this is a built-in role the user changed. */
  original?: Role;
  isNew: boolean;
  mcpNames: string[];
  /** Null until read: then no skill shows as gone. */
  skillChoices: { scope: "iketerm" | "global"; name: string }[] | null;
  onSave: (r: Role) => void;
  onDelete: (id: string) => void;
  onCancel: () => void;
  /** The host's definitions: with the cap, each text control says not to paste a secret and the definition sits under the buttons. */
  defs: AgentDefsApi;
  onDefDirty: (dirty: boolean) => void;
}) {
  const hid = useId();
  const confirmLeave = useConfirmLeave();
  const hinted = defs.phase === "ready";
  /** The hint under a text control, and the id its control points at (AC209). */
  const hint = (k: string) => (hinted ? <SecretHint id={`${hid}-${k}`} /> : null);
  const about = (k: string) => (hinted ? `${hid}-${k}` : undefined);
  const [r, setR] = useState(initial);
  const reset = original && (() => void backToShipped(r.name).then((ok) => ok && (setR(original), onSave(original))));
  const set = (p: Partial<Role>) => setR((x) => ({ ...x, ...p }));
  const taken = nameTaken(r, others);
  const unclear = !clearName(r.name);
  const valid = r.name.trim() !== "" && r.instruction.trim() !== "" && !taken && !unclear;
  const dirty = JSON.stringify(r) !== JSON.stringify(initial);
  useDraft(dirty || isNew, r.name || tr("Role mới"));
  return (
    <Card as="section" size="lg" aria-label={r.name || tr("Role mới")} className="flex min-w-0 flex-col gap-3">
      <h3 className="flex flex-wrap items-center gap-2 text-(length:--text-md) font-semibold">
        {r.name || tr("Role mới")}{" "}
        <Badge variant="shell" className="text-(length:--text-caption) font-normal">
          ikeTerm
        </Badge>
        {r.builtin && <span className={cn(pill, "font-normal text-muted-foreground")}>{original ? tr("mẫu đã sửa") : tr("mẫu")}</span>}
      </h3>
      <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
        <div className="grid content-start gap-1">
          <label className={field}>
            {tr("Tên")}
            <Input aria-describedby={about("name")} value={r.name} onChange={(e) => set({ name: e.target.value })} />
          </label>
          {hint("name")}
        </div>
        <div className="grid content-start gap-1">
          <label className={field}>
            {tr("Mô tả một dòng")}
            <Input aria-describedby={about("summary")} value={r.summary} onChange={(e) => set({ summary: e.target.value })} />
          </label>
          {hint("summary")}
        </div>
      </div>
      <div className="grid content-start gap-1">
        <label className={field}>
          {tr("Chỉ dẫn")}
          <Textarea aria-describedby={about("instruction")} rows={6} value={r.instruction} onChange={(e) => set({ instruction: e.target.value })} />
        </label>
        {hint("instruction")}
      </div>
      <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
        <div className="grid content-start gap-1">
          <label className={field}>
            {tr("Đầu vào")}
            <Input aria-describedby={about("inputs")} value={r.inputs} onChange={(e) => set({ inputs: e.target.value })} />
          </label>
          {hint("inputs")}
        </div>
        <div className="grid content-start gap-1">
          <label className={field}>
            {tr("Đầu ra")}
            <Input aria-describedby={about("outputs")} value={r.outputs} onChange={(e) => set({ outputs: e.target.value })} />
          </label>
          {hint("outputs")}
        </div>
      </div>
      <div className="grid content-start gap-1">
        <label className={field}>
          {tr("Tiêu chí xong")}
          <Input aria-describedby={about("done")} value={r.done} onChange={(e) => set({ done: e.target.value })} />
        </label>
        {hint("done")}
      </div>
      <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
        <label className={field}>
          {tr("Model (khi chưa ghép với agent của repo)")}
          <PickSelect
            label={tr("Model (khi chưa ghép với agent của repo)")}
            value={r.model ?? ""}
            onChange={(model) => set({ model })}
            options={choices(MODELS, r.model)}
          />
        </label>
        <label className={field}>
          {tr("Effort")}
          <PickSelect label={tr("Effort")} value={r.effort ?? ""} onChange={(effort) => set({ effort })} options={choices(EFFORTS, r.effort)} />
        </label>
      </div>
      <div className={field} role="group" aria-label={tr("MCP nên dùng")}>
        {tr("MCP nên dùng (chỉ dẫn trong prompt, không đổi cấu hình MCP của bạn)")}
        <Chips all={mcpNames} on={r.mcp} onChange={(mcp) => set({ mcp })} />
      </div>
      <div className={field} role="group" aria-label={tr("Skill của role")}>
        {tr("Skill của role (nội dung được nhúng vào prompt mỗi bước chạy role này)")}
        <Chips
          all={(skillChoices ?? []).map((k) => `${k.scope}:${k.name}`)}
          on={(r.skills ?? []).map((k) => `${k.scope}:${k.name}`)}
          label={(key) => `${key.slice(key.indexOf(":") + 1)} · ${key.startsWith("global:") ? "global" : "ikeTerm"}`}
          empty={tr("Chưa có skill nào trong thư viện ikeTerm hay global.")}
          markGone={skillChoices !== null}
          onChange={(keys) =>
            set({
              skills: keys.map((key) => ({
                scope: key.startsWith("global:") ? ("global" as const) : ("iketerm" as const),
                name: key.slice(key.indexOf(":") + 1),
              })),
            })
          }
        />
        <span className="text-(length:--text-caption) font-normal text-muted-foreground">{tr("Skill của repo gán ở Framework › Ghép repo.")}</span>
      </div>
      <div className={field} role="group" aria-label={tr("MCP không dùng")}>
        {tr("MCP không dùng (dặn trong prompt)")}
        <Chips all={mcpNames} on={r.avoidMcp} onChange={(avoidMcp) => set({ avoidMcp })} />
      </div>
      <div className="grid content-start gap-1">
        <label className={field}>
          {tr("Từ khoá tìm agent cùng vai trò trong repo (cách nhau bằng dấu phẩy)")}
          <Input aria-describedby={about("keys")} value={r.keys.join(", ")} onChange={(e) => set({ keys: list(e.target.value) })} placeholder="qa, quality" />
        </label>
        {hint("keys")}
      </div>
      {taken && (
        <Alert variant="error" role="alert" className="text-xs text-state-error">
          {tr("Đã có role tên này.")}
        </Alert>
      )}
      {unclear && (
        <Alert variant="error" role="alert" className="text-xs text-state-error">
          {tr("Tên role có ký tự ẩn: gõ lại bằng tay.")}
        </Alert>
      )}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={!valid || (!dirty && !isNew)} onClick={() => onSave({ ...r, name: r.name.trim() })}>
          {tr("Lưu role")}
        </Button>
        {(dirty || isNew) && (
          // a new role closes; a saved one goes back to what was saved
          <Button size="sm" variant="ghost" onClick={isNew ? onCancel : () => setR(initial)}>
            {tr("Hủy")}
          </Button>
        )}
        {!isNew && (
          <>
            <Button
              size="sm"
              variant="ghost"
              // the saved role is copied, never a draft
              disabled={dirty}
              title={dirty ? tr("Lưu hoặc hủy thay đổi trước khi nhân đôi.") : undefined}
              // the copy replaces this editor: an unsaved definition (its own draft) is asked about first
              onClick={() => void confirmLeave().then((ok) => ok && onSave({ ...initial, id: newId(), name: copyName(initial.name, others), builtin: false }))}
            >
              {tr("Nhân đôi")}
            </Button>
            {reset && (
              <Button size="sm" variant="ghost" onClick={reset}>
                {tr("Về bản gốc")}
              </Button>
            )}
            <Button size="sm" variant="ghost" aria-label={tr("Xoá role {name}", { name: r.name })} onClick={() => onDelete(r.id)}>
              {tr("Xoá")}
            </Button>
          </>
        )}
      </div>
      {defs.phase !== "off" && defs.phase !== "old" && <AgentDefSection role={initial} isNew={isNew} roleDirty={dirty} api={defs} onDefDirty={onDefDirty} />}
    </Card>
  );
}

function WorkflowEditor({
  initial,
  roles,
  others,
  isNew,
  onSave,
  onDelete,
  onCancel,
  onRun,
  copyOf,
  original,
}: {
  /** The shipped version, when this is a built-in workflow the user changed. */
  original?: FrameworkWorkflow;
  initial: FrameworkWorkflow;
  roles: Role[];
  /** Every saved workflow: a name one of them has is taken. */
  others: FrameworkWorkflow[];
  /** A saved copy of a workflow: new ids and a free name. */
  copyOf: (w: FrameworkWorkflow) => FrameworkWorkflow;
  isNew: boolean;
  onSave: (w: FrameworkWorkflow) => void;
  onDelete: (id: string) => void;
  onCancel: () => void;
  onRun?: (workflowId: string) => void;
}) {
  const [w, setW] = useState(initial);
  const reset = original && (() => void backToShipped(w.name).then((ok) => ok && (setW(original), setSelectedStage(null), onSave(original))));
  /** The form and the diagram edit the same workflow, so each shows what the other changed. */
  const [view, setView] = useState<"form" | "diagram">(() => {
    try {
      return localStorage.getItem(VIEW_KEY) === "diagram" ? "diagram" : "form";
    } catch {
      return "form";
    }
  });
  const [selectedStage, setSelectedStage] = useState<string | null>(null);
  const dirty = JSON.stringify(w) !== JSON.stringify(initial);
  useDraft(dirty || isNew, w.name || tr("Quy trình mới"));
  const problems = [...workflowProblems(w, roles, tr), ...nameProblems(w, roles, tr), ...(nameTaken(w, others) ? [tr("Đã có quy trình tên này.")] : [])];
  const setStage = (i: number, p: Partial<Stage>) =>
    setW((x) => ({ ...x, stages: x.stages.map((s, j) => (j === i ? withChecks({ ...s, ...p }, p.checks ?? s.checks ?? []) : s)) }));
  // required checks are offered only when this machine's host says it takes them (15.1)
  const local = useHostLook(LOCAL_HOST, initial.id);
  const offer = !!local.read && "look" in local.read && !!local.read.look.stageChecks;
  const conditionsOff = noConditions(local.read);
  const retriesOff = noRetries(local.read);
  const checks = { offer, names: useCheckNames(offer || !conditionsOff) };
  // only a graph has a limit: a workflow with a condition or a retry, or one the host already holds as a graph
  const graph = !!local.read && "look" in local.read && !!local.read.look.graph;
  const nodes = useNodeCount(w, graph || needsGraph(w));
  const big = tooBig(w, graph, nodes);
  const move = (i: number, d: -1 | 1) => setW((x) => ({ ...x, stages: moveStage(x.stages, i, d) }));
  /** Both ways of editing add a stage like this; the diagram opens it beside the canvas. */
  const addStage = (role: Role) => {
    const stage = stageFor(role.id);
    setW((x) => ({ ...x, stages: [...x.stages, stage] }));
    setSelectedStage(stage.id);
  };
  const roleName = (id: string) => roles.find((r) => r.id === id)?.name ?? "?";
  const addBar = (
    <div role="group" aria-label={tr("Thêm giai đoạn với role")} className="flex flex-wrap items-center gap-1.5 text-xs">
      <span className="text-muted-foreground">{tr("+ Thêm giai đoạn")}:</span>
      {roles.map((r) => (
        <Button key={r.id} size="xs" variant="outline" onClick={() => addStage(r)}>
          {r.name}
        </Button>
      ))}
    </div>
  );

  return (
    <Card as="section" size="lg" aria-label={w.name || tr("Quy trình mới")} className="flex min-w-0 flex-col gap-3">
      <h3 className="flex flex-wrap items-center gap-2 text-(length:--text-md) font-semibold">
        {w.name || tr("Quy trình mới")}{" "}
        <Badge variant="shell" className="text-(length:--text-caption) font-normal">
          ikeTerm
        </Badge>
        {w.builtin && <span className={cn(pill, "font-normal text-muted-foreground")}>{original ? tr("mẫu đã sửa") : tr("mẫu")}</span>}
      </h3>
      <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
        <label className={field}>
          <span className="flex justify-between gap-2">
            {tr("Tên")}
            <Count n={w.name.length} max={NAME_MAX} />
          </span>
          <Input aria-label={tr("Tên")} value={w.name} maxLength={NAME_MAX} onChange={(e) => setW({ ...w, name: e.target.value })} />
        </label>
        <label className={field}>
          <span className="flex justify-between gap-2">
            {tr("Mô tả một dòng")}
            <Count n={w.description.length} max={DESC_MAX} />
          </span>
          <Input aria-label={tr("Mô tả một dòng")} value={w.description} maxLength={DESC_MAX} onChange={(e) => setW({ ...w, description: e.target.value })} />
        </label>
      </div>
      <Segmented
        value={view}
        onChange={(v) => {
          setView(v);
          try {
            localStorage.setItem(VIEW_KEY, v);
          } catch {
            // a blocked storage only forgets the choice
          }
        }}
        label={tr("Cách sửa")}
        options={
          [
            ["form", tr("Biểu mẫu")],
            ["diagram", tr("Sơ đồ")],
          ] as const
        }
      />
      {/* why no step offers to be tried again: once for the workflow, not under each step (17.9) */}
      {retriesOff === CANNOT_RETRY && w.stages.some((s) => s.mode !== "manual" && s.steps.length > 0) && (
        <p data-testid="retries-off" className="text-(length:--text-caption) text-muted-foreground">
          {tr(retriesOff)}
        </p>
      )}
      {view === "diagram" && addBar}
      {view === "diagram" && (
        <WorkflowCanvas
          workflow={w}
          roles={roles}
          checks={checks}
          conditionsOff={conditionsOff}
          retriesOff={retriesOff}
          onChange={setW}
          selected={selectedStage}
          onSelect={setSelectedStage}
        />
      )}
      {view === "form" && (
        <div className="grid gap-0 text-xs">
          <Card className="bg-state-shell/8 px-3 py-2 text-center font-semibold">{tr("Yêu cầu của người dùng · ticket")}</Card>
          <div className="py-1 text-center text-muted-foreground">↓</div>
          <Card className="border-ring/40 bg-ring/8 px-3 py-2 text-center font-semibold">{tr("PM / Orchestrator · tab Claude của bạn")}</Card>
          {w.stages.map((s, i) => (
            <div key={s.id} className="grid gap-0">
              <div className="py-1 text-center text-muted-foreground">↓</div>
              <StageEditor
                stage={s}
                index={i}
                total={w.stages.length}
                roles={roles}
                checks={checks}
                conditions={{ off: conditionsOff, stages: w.stages }}
                retries={{ off: retriesOff }}
                onChange={(patch) => setStage(i, patch)}
                onMove={(d) => move(i, d)}
                onDelete={() => setW({ ...w, stages: w.stages.filter((_, j) => j !== i) })}
              />
              {(s.gate.trim() !== "" || s.push) && (
                <div className="flex flex-wrap justify-center gap-1.5 py-1.5">
                  {s.gate.trim() !== "" && (
                    <Badge variant="waiting" className="border border-state-waiting/40">
                      ⛨ {s.gate}
                    </Badge>
                  )}
                  {s.push && (
                    <Badge variant="waiting" className="border border-state-waiting/40">
                      ⛨ {tr("Push cần duyệt")}
                    </Badge>
                  )}
                </div>
              )}
            </div>
          ))}
          <div className="py-1 text-center text-muted-foreground">↓</div>
          <Card className="bg-state-busy/8 px-3 py-2 text-center font-semibold">{tr("Website chạy được + source code + báo cáo test · đóng ticket")}</Card>
        </div>
      )}
      {/* in the form the new stage lands at the end of the list, so the bar sits right under it */}
      {view === "form" && addBar}
      <p className="text-(length:--text-caption) text-muted-foreground">
        {tr("Việc của bước dùng biến {{task}} {{ticket}} {{prev}} (kết quả của giai đoạn hoặc bước trước).")}
      </p>
      {problems.length > 0 && (
        <Alert variant="error" role="alert" className="text-xs text-state-error">
          <ul className="list-disc pl-4">
            {problems.map((p, i) => (
              <li key={i}>{p}</li>
            ))}
          </ul>
        </Alert>
      )}
      {/* once saved, the line about the host's copy says it, beside the button it turns off */}
      {big && (dirty || isNew) && (
        <p role="status" className="text-xs text-state-waiting">
          {tr(big, { n: nodes! })}
        </p>
      )}
      <p className="text-(length:--text-caption) text-muted-foreground">
        {w.stages.map((s) => `${s.name || "?"} (${s.steps.map((st) => roleName(st.role)).join(s.arrangement === "parallel" ? " ‖ " : " → ")})`).join("  ›  ")}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={problems.length > 0 || (!dirty && !isNew)} onClick={() => onSave({ ...w, name: w.name.trim() })}>
          {tr("Lưu quy trình")}
        </Button>
        {onRun && (
          <Button
            size="sm"
            variant="outline"
            // a run uses the saved workflow: a draft or a workflow that cannot be saved does not run
            disabled={dirty || isNew || problems.length > 0}
            title={dirty || isNew ? tr("Lưu quy trình trước khi chạy.") : problems.length > 0 ? tr("Sửa lỗi của quy trình trước khi chạy.") : undefined}
            onClick={() => onRun(w.id)}
          >
            {tr("Chạy…")}
          </Button>
        )}
        {(dirty || isNew) && (
          // a new workflow closes; a saved one goes back to what was saved
          <Button size="sm" variant="ghost" onClick={isNew ? onCancel : () => (setW(initial), setSelectedStage(null))}>
            {tr("Hủy")}
          </Button>
        )}
        {!isNew && (
          <>
            <Button
              size="sm"
              variant="ghost"
              // the saved workflow is copied, never a draft
              disabled={dirty}
              title={dirty ? tr("Lưu hoặc hủy thay đổi trước khi nhân đôi.") : undefined}
              onClick={() => onSave(copyOf(initial))}
            >
              {tr("Nhân đôi")}
            </Button>
            {reset && (
              <Button size="sm" variant="ghost" onClick={reset}>
                {tr("Về bản gốc")}
              </Button>
            )}
            <Button size="sm" variant="ghost" aria-label={tr("Xoá quy trình {name}", { name: w.name })} onClick={() => onDelete(w.id)}>
              {tr("Xoá")}
            </Button>
          </>
        )}
      </div>
      {!isNew && <HostCopy workflow={initial} roles={roles} unsaved={dirty} local={local} />}
    </Card>
  );
}
