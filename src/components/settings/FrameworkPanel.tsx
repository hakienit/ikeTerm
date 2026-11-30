import { Badge } from "@/components/ui/badge";
import { Alert } from "@/components/ui/alert";
import { Card } from "@/components/ui/card";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { StageEditor } from "@/components/settings/StageEditor";
import { WorkflowCanvas } from "@/components/settings/WorkflowCanvas";
import { nameTaken, newId, workflowProblems, type Framework, type FrameworkWorkflow, type Role, type Stage } from "@/lib/framework";
import { tr } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { useConfirmLeave, useDraft } from "@/components/settings/draftGuard";

type Kind = "workflow" | "agent";
type Props = {
  fw: Framework;
  kind: Kind;
  query: string;
  /** MCP server names found in the library (the repos' and the global ones): offered as choices. */
  mcpNames: string[];
  /** Skills of ikeTerm's library and the global folder: what a role may carry. */
  skillChoices: { scope: "iketerm" | "global"; name: string }[];
  save: (change: (fw: Framework) => Framework) => Promise<void>;
  restore: () => Promise<void>;
  onError: (message: string) => void;
  /** Opens the run dialog on a saved workflow of ikeTerm. */
  onRun?: (workflowId: string) => void;
  /** The item to open on. */
  initialPicked?: string | null;
};

const field = "grid gap-1 text-xs text-muted-foreground";
/** A workflow's name and one-line description are cut off in lists, the run dialog and job cards past this. */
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
const blankStage = (roles: Role[]): Stage => ({
  id: newId(),
  name: "",
  arrangement: "sequence",
  mode: "auto",
  steps: [{ id: newId(), role: roles[0]?.id ?? "", task: "" }],
  fixLoop: null,
  gate: "",
});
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
export function FrameworkPanel({ fw, kind, query, mcpNames, skillChoices, save, restore, onError, onRun, initialPicked = null }: Props) {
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
  const confirmLeave = useConfirmLeave();
  const guarded = (move: () => void) => void confirmLeave().then((ok) => ok && move());

  // The form shows the draft being edited, else the picked item.
  const shownRole = role ?? (kind === "agent" ? (fw.roles.find((r) => r.id === current?.id) ?? null) : null);
  const shownWf = wf ?? (kind === "workflow" ? (fw.workflows.find((w) => w.id === current?.id) ?? null) : null);

  const saveRole = (r: Role) => {
    void run(save((fw) => ({ ...fw, roles: fw.roles.some((x) => x.id === r.id) ? fw.roles.map((x) => (x.id === r.id ? r : x)) : [...fw.roles, r] })).then(() => (setRole(null), setPicked(r.id))));
  };
  const deleteRole = (id: string) =>
    void run(
      save((fw) => ({ ...fw, roles: fw.roles.filter((r) => r.id !== id), bindings: fw.bindings.filter((b) => b.role !== id) })).then(
        () => (setRole(null), setPicked(null)),
      ),
    );
  const saveWf = (w: FrameworkWorkflow) => {
    void run(
      save((fw) => ({ ...fw, workflows: fw.workflows.some((x) => x.id === w.id) ? fw.workflows.map((x) => (x.id === w.id ? w : x)) : [...fw.workflows, w] })).then(() => (setWf(null), setPicked(w.id))),
    );
  };
  const deleteWf = (id: string) => void run(save((fw) => ({ ...fw, workflows: fw.workflows.filter((w) => w.id !== id) })).then(() => (setWf(null), setPicked(null))));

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
          {kind === "agent" ? tr("+ Role mới") : tr("+ Workflow mới")}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => void run(restore())} title={tr("Thêm lại role và workflow mẫu đã xoá. Cái bạn đã sửa giữ nguyên.")}>
          {tr("Khôi phục mẫu")}
        </Button>
        {kind === "agent" && (
          <span className="text-xs text-muted-foreground">
            {tr("PM / Orchestrator là tab Claude của bạn: điều phối và hỏi bạn ở mỗi gate, không có chỉ dẫn riêng.")}
          </span>
        )}
      </div>
      <div className="grid grid-cols-[minmax(14rem,19rem)_1fr] items-start gap-3 max-md:grid-cols-1">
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
          />
        )}
        {shownWf && (
          <WorkflowEditor
            key={shownWf.id}
            initial={shownWf}
            roles={fw.roles}
            others={fw.workflows}
            isNew={!fw.workflows.some((w) => w.id === shownWf.id)}
            onSave={saveWf}
            onDelete={deleteWf}
            onCancel={() => setWf(null)}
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
}: {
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
          className={cn(pill, "text-muted-foreground aria-pressed:border-ring aria-pressed:bg-ring/10 aria-pressed:text-foreground")}
        >
          {on.includes(n) ? "✓ " : ""}
          {label(n)}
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
}: {
  initial: Role;
  isNew: boolean;
  mcpNames: string[];
  skillChoices: { scope: "iketerm" | "global"; name: string }[];
  onSave: (r: Role) => void;
  onDelete: (id: string) => void;
  onCancel: () => void;
}) {
  const [r, setR] = useState(initial);
  const set = (p: Partial<Role>) => setR((x) => ({ ...x, ...p }));
  const valid = r.name.trim() !== "" && r.instruction.trim() !== "";
  const dirty = JSON.stringify(r) !== JSON.stringify(initial);
  useDraft(dirty || isNew, r.name || tr("Role mới"));
  return (
    <Card as="section" size="lg" aria-label={r.name || tr("Role mới")} className="flex min-w-0 flex-col gap-3">
      <h3 className="flex flex-wrap items-center gap-2 text-(length:--text-md) font-semibold">
        {r.name || tr("Role mới")}{" "}
        <Badge variant="shell" className="text-(length:--text-caption) font-normal">
          ikeTerm
        </Badge>
        {r.builtin && <span className={cn(pill, "font-normal text-muted-foreground")}>{tr("mẫu")}</span>}
      </h3>
      <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
        <label className={field}>
          {tr("Tên")}
          <Input value={r.name} onChange={(e) => set({ name: e.target.value })} />
        </label>
        <label className={field}>
          {tr("Mô tả một dòng")}
          <Input value={r.summary} onChange={(e) => set({ summary: e.target.value })} />
        </label>
      </div>
      <label className={field}>
        {tr("Chỉ dẫn")}
        <Textarea rows={6} value={r.instruction} onChange={(e) => set({ instruction: e.target.value })} />
      </label>
      <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
        <label className={field}>
          {tr("Đầu vào")}
          <Input value={r.inputs} onChange={(e) => set({ inputs: e.target.value })} />
        </label>
        <label className={field}>
          {tr("Đầu ra")}
          <Input value={r.outputs} onChange={(e) => set({ outputs: e.target.value })} />
        </label>
      </div>
      <label className={field}>
        {tr("Tiêu chí xong")}
        <Input value={r.done} onChange={(e) => set({ done: e.target.value })} />
      </label>
      <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
        <label className={field}>
          {tr("Model (khi chưa ghép với agent của repo)")}
          <Input value={r.model ?? ""} onChange={(e) => set({ model: e.target.value })} placeholder="sonnet" />
        </label>
        <label className={field}>
          {tr("Effort")}
          <Input value={r.effort ?? ""} onChange={(e) => set({ effort: e.target.value })} placeholder="high" />
        </label>
      </div>
      <div className={field}>
        {tr("MCP nên dùng (chỉ dẫn trong prompt, không đổi cấu hình MCP của bạn)")}
        <Chips all={mcpNames} on={r.mcp} onChange={(mcp) => set({ mcp })} />
      </div>
      <div className={field} role="group" aria-label={tr("Skill của role")}>
        {tr("Skill của role (nội dung được nhúng vào prompt mỗi bước chạy role này)")}
        <Chips
          all={skillChoices.map((k) => `${k.scope}:${k.name}`)}
          on={(r.skills ?? []).map((k) => `${k.scope}:${k.name}`)}
          label={(key) => `${key.slice(key.indexOf(":") + 1)} · ${key.startsWith("global:") ? "global" : "ikeTerm"}`}
          empty={tr("Chưa có skill nào trong thư viện ikeTerm hay global.")}
          onChange={(keys) =>
            set({
              skills: keys.map((key) => ({
                scope: key.startsWith("global:") ? ("global" as const) : ("iketerm" as const),
                name: key.slice(key.indexOf(":") + 1),
              })),
            })
          }
        />
        <span className="text-(length:--text-caption) font-normal text-muted-foreground">
          {tr("Skill của repo gán ở bảng ghép role của từng repo (Repo › Agents).")}
        </span>
      </div>
      <label className={field}>
        {tr("MCP không dùng (cách nhau bằng dấu phẩy)")}
        <Input value={r.avoidMcp.join(", ")} onChange={(e) => set({ avoidMcp: list(e.target.value) })} />
      </label>
      <label className={field}>
        {tr("Từ khoá tìm agent cùng vai trò trong repo (cách nhau bằng dấu phẩy)")}
        <Input value={r.keys.join(", ")} onChange={(e) => set({ keys: list(e.target.value) })} placeholder="qa, quality" />
      </label>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={!valid || (!dirty && !isNew)} onClick={() => onSave({ ...r, name: r.name.trim() })}>
          {tr("Lưu role")}
        </Button>
        {(dirty || isNew) && (
          <Button size="sm" variant="ghost" onClick={onCancel}>
            {tr("Hủy")}
          </Button>
        )}
        {!isNew && (
          <>
            <Button size="sm" variant="ghost" onClick={() => onSave({ ...r, id: newId(), name: `${r.name} (2)`, builtin: false })}>
              {tr("Nhân đôi")}
            </Button>
            <Button size="sm" variant="ghost" aria-label={tr("Xoá role {name}", { name: r.name })} onClick={() => onDelete(r.id)}>
              {tr("Xoá")}
            </Button>
          </>
        )}
      </div>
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
}: {
  initial: FrameworkWorkflow;
  roles: Role[];
  /** Every saved workflow: a name one of them has is taken. */
  others: FrameworkWorkflow[];
  isNew: boolean;
  onSave: (w: FrameworkWorkflow) => void;
  onDelete: (id: string) => void;
  onCancel: () => void;
  onRun?: (workflowId: string) => void;
}) {
  const [w, setW] = useState(initial);
  /** The form and the diagram edit the same workflow, so each shows what the other changed. */
  const [view, setView] = useState<"form" | "diagram">("form");
  const [selectedStage, setSelectedStage] = useState<string | null>(null);
  const dirty = JSON.stringify(w) !== JSON.stringify(initial);
  useDraft(dirty || isNew, w.name || tr("Workflow mới"));
  const problems = [...workflowProblems(w, roles, tr), ...(nameTaken(w, others) ? [tr("Đã có workflow tên này.")] : [])];
  const setStage = (i: number, p: Partial<Stage>) => setW((x) => ({ ...x, stages: x.stages.map((s, j) => (j === i ? { ...s, ...p } : s)) }));
  const move = (i: number, d: -1 | 1) =>
    setW((x) => {
      const to = i + d;
      if (to < 0 || to >= x.stages.length) return x;
      const stages = [...x.stages];
      [stages[i], stages[to]] = [stages[to], stages[i]];
      return { ...x, stages };
    });
  const roleName = (id: string) => roles.find((r) => r.id === id)?.name ?? "?";

  return (
    <Card as="section" size="lg" aria-label={w.name || tr("Workflow mới")} className="flex min-w-0 flex-col gap-3">
      <h3 className="flex flex-wrap items-center gap-2 text-(length:--text-md) font-semibold">
        {w.name || tr("Workflow mới")}{" "}
        <Badge variant="shell" className="text-(length:--text-caption) font-normal">
          ikeTerm
        </Badge>
        {w.builtin && <span className={cn(pill, "font-normal text-muted-foreground")}>{tr("mẫu")}</span>}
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
        onChange={setView}
        label={tr("Cách sửa")}
        options={
          [
            ["form", tr("Biểu mẫu")],
            ["diagram", tr("Sơ đồ")],
          ] as const
        }
      />
      {view === "diagram" && <WorkflowCanvas workflow={w} roles={roles} onChange={setW} selected={selectedStage} onSelect={setSelectedStage} />}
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
                onChange={(patch) => setStage(i, patch)}
                onMove={(d) => move(i, d)}
                onDelete={() => setW({ ...w, stages: w.stages.filter((_, j) => j !== i) })}
              />
              {s.gate.trim() !== "" && (
                <div className="py-1.5 text-center">
                  <Badge variant="waiting" className="border border-state-waiting/40">
                    ⛨ {s.gate}
                  </Badge>
                </div>
              )}
            </div>
          ))}
          <div className="py-1 text-center text-muted-foreground">↓</div>
          <Card className="bg-state-busy/8 px-3 py-2 text-center font-semibold">{tr("Website chạy được + source code + báo cáo test · đóng ticket")}</Card>
        </div>
      )}
      {view === "form" && (
        <div>
          <Button size="xs" variant="outline" onClick={() => setW({ ...w, stages: [...w.stages, blankStage(roles)] })}>
            {tr("+ Thêm chặng")}
          </Button>
        </div>
      )}
      <p className="text-(length:--text-caption) text-muted-foreground">
        {tr("Việc của bước dùng biến {{task}} {{ticket}} {{prev}} (kết quả của chặng hoặc bước trước).")}
      </p>
      {problems.length > 0 && (
        <Alert variant="error" role="alert" className="text-xs text-state-error">
          <ul className="list-disc pl-4">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </Alert>
      )}
      <p className="text-(length:--text-caption) text-muted-foreground">
        {w.stages.map((s) => `${s.name || "?"} (${s.steps.map((st) => roleName(st.role)).join(s.arrangement === "parallel" ? " ‖ " : " → ")})`).join("  ›  ")}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={problems.length > 0 || (!dirty && !isNew)} onClick={() => onSave({ ...w, name: w.name.trim() })}>
          {tr("Lưu workflow")}
        </Button>
        {onRun && (
          <Button
            size="sm"
            variant="outline"
            // a run uses the saved workflow: a draft or a workflow that cannot be saved does not run
            disabled={dirty || isNew || problems.length > 0}
            title={dirty || isNew ? tr("Lưu workflow trước khi chạy.") : problems.length > 0 ? tr("Sửa lỗi của workflow trước khi chạy.") : undefined}
            onClick={() => onRun(w.id)}
          >
            {tr("Chạy…")}
          </Button>
        )}
        {(dirty || isNew) && (
          <Button size="sm" variant="ghost" onClick={onCancel}>
            {tr("Hủy")}
          </Button>
        )}
        {!isNew && (
          <>
            <Button
              size="sm"
              variant="ghost"
              onClick={() =>
                onSave({
                  ...w,
                  id: newId(),
                  name: `${w.name} (2)`,
                  builtin: false,
                  stages: w.stages.map((s) => ({ ...s, id: newId(), steps: s.steps.map((p) => ({ ...p, id: newId() })) })),
                })
              }
            >
              {tr("Nhân đôi")}
            </Button>
            <Button size="sm" variant="ghost" aria-label={tr("Xoá workflow {name}", { name: w.name })} onClick={() => onDelete(w.id)}>
              {tr("Xoá")}
            </Button>
          </>
        )}
      </div>
    </Card>
  );
}
