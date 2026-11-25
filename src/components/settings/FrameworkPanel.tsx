import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { MAX_FIX_ROUNDS, newId, workflowProblems, type Framework, type FrameworkWorkflow, type Role, type Stage, type Step } from "@/lib/framework";
import { tr } from "@/lib/i18n";
import { cn } from "@/lib/utils";

type Kind = "workflow" | "agent";
type Props = {
  fw: Framework;
  kind: Kind;
  query: string;
  /** MCP server names found in the library (the repos' and the global ones): offered as choices. */
  mcpNames: string[];
  save: (next: Framework) => Promise<void>;
  restore: () => Promise<void>;
  onError: (message: string) => void;
};

const field = "grid gap-1 text-xs text-muted-foreground";
const pill = "rounded-full border px-2 py-0.5 text-[11px]";
const select = "h-8 rounded-lg border bg-background px-2 text-xs";

const blankRole = (): Role => ({ id: newId(), name: "", summary: "", instruction: "", model: "sonnet", effort: "high", mcp: [], avoidMcp: [], inputs: "", outputs: "", done: "", keys: [] });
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

const list = (text: string) => text.split(",").map((s) => s.trim()).filter(Boolean);

/**
 * ikeTerm's own roles and workflows, in the Library's "ikeTerm" scope. A workflow is stages; a stage is steps (a role
 * and its task) run one after another or at once, automatically as one Workflow script or on the user's click, with an
 * optional fix loop and an optional gate the user approves. Only editing and saving here: running comes later.
 */
export function FrameworkPanel({ fw, kind, query, mcpNames, save, restore, onError }: Props) {
  const [picked, setPicked] = useState<string | null>(null);
  const [role, setRole] = useState<Role | null>(null);
  const [wf, setWf] = useState<FrameworkWorkflow | null>(null);
  const q = query.trim().toLowerCase();
  const items = useMemo(() => {
    const src = kind === "agent" ? fw.roles.map((r) => ({ id: r.id, name: r.name, text: r.summary })) : fw.workflows.map((w) => ({ id: w.id, name: w.name, text: w.description }));
    return src.filter((i) => !q || `${i.name} ${i.text}`.toLowerCase().includes(q));
  }, [fw, kind, q]);
  const current = items.find((i) => i.id === picked) ?? items[0];
  const run = (p: Promise<void>) => p.catch((e) => onError(String(e)));

  // The form shows the draft being edited, else the picked item.
  const shownRole = role ?? (kind === "agent" ? (fw.roles.find((r) => r.id === current?.id) ?? null) : null);
  const shownWf = wf ?? (kind === "workflow" ? (fw.workflows.find((w) => w.id === current?.id) ?? null) : null);

  const saveRole = (r: Role) => {
    const exists = fw.roles.some((x) => x.id === r.id);
    void run(save({ ...fw, roles: exists ? fw.roles.map((x) => (x.id === r.id ? r : x)) : [...fw.roles, r] }).then(() => (setRole(null), setPicked(r.id))));
  };
  const deleteRole = (id: string) => void run(save({ ...fw, roles: fw.roles.filter((r) => r.id !== id), bindings: fw.bindings.filter((b) => b.role !== id) }).then(() => (setRole(null), setPicked(null))));
  const saveWf = (w: FrameworkWorkflow) => {
    const exists = fw.workflows.some((x) => x.id === w.id);
    void run(save({ ...fw, workflows: exists ? fw.workflows.map((x) => (x.id === w.id ? w : x)) : [...fw.workflows, w] }).then(() => (setWf(null), setPicked(w.id))));
  };
  const deleteWf = (id: string) => void run(save({ ...fw, workflows: fw.workflows.filter((w) => w.id !== id) }).then(() => (setWf(null), setPicked(null))));

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          size="sm"
          onClick={() => {
            if (kind === "agent") (setWf(null), setRole(blankRole()));
            else (setRole(null), setWf(blankWorkflow(fw.roles)));
          }}
        >
          {kind === "agent" ? tr("+ Role mới") : tr("+ Workflow mới")}
        </Button>
        <Button size="sm" variant="ghost" onClick={() => void run(restore())} title={tr("Thêm lại role và workflow mẫu đã xoá. Cái bạn đã sửa giữ nguyên.")}>
          {tr("Khôi phục mẫu")}
        </Button>
        {kind === "agent" && <span className="text-xs text-muted-foreground">{tr("PM / Orchestrator là tab Claude của bạn: điều phối và hỏi bạn ở mỗi gate, không có chỉ dẫn riêng.")}</span>}
      </div>
      <div className="grid grid-cols-[minmax(14rem,19rem)_1fr] items-start gap-3 max-md:grid-cols-1">
        <ul className="overflow-hidden rounded-xl border bg-card" aria-label={tr("Danh sách")}>
          {items.length === 0 && <li className="px-3 py-3 text-xs text-muted-foreground">{q ? tr("Không mục nào khớp.") : tr("Không có mục nào.")}</li>}
          {items.map((i) => (
            <li key={i.id} className="border-b last:border-b-0">
              <button
                type="button"
                aria-current={i.id === current?.id}
                onClick={() => (setRole(null), setWf(null), setPicked(i.id))}
                className={cn("flex w-full cursor-pointer flex-col gap-0.5 px-3 py-2 text-left hover:bg-muted/50", i.id === current?.id && "bg-muted/70 shadow-[inset_2px_0_var(--color-ring)]")}
              >
                <span className="truncate text-[13px] font-semibold">{i.name || tr("(chưa đặt tên)")}</span>
                <span className="truncate text-xs text-muted-foreground">{i.text}</span>
              </button>
            </li>
          ))}
        </ul>
        {shownRole && (
          <RoleEditor key={shownRole.id} initial={shownRole} isNew={!fw.roles.some((r) => r.id === shownRole.id)} mcpNames={mcpNames} onSave={saveRole} onDelete={deleteRole} onCancel={() => setRole(null)} />
        )}
        {shownWf && (
          <WorkflowEditor key={shownWf.id} initial={shownWf} roles={fw.roles} isNew={!fw.workflows.some((w) => w.id === shownWf.id)} onSave={saveWf} onDelete={deleteWf} onCancel={() => setWf(null)} />
        )}
      </div>
    </div>
  );
}

function Chips({ all, on, onChange }: { all: string[]; on: string[]; onChange: (next: string[]) => void }) {
  const names = [...new Set([...all, ...on])];
  return (
    <div className="flex flex-wrap gap-1.5">
      {names.map((n) => (
        <button key={n} type="button" aria-pressed={on.includes(n)} onClick={() => onChange(on.includes(n) ? on.filter((x) => x !== n) : [...on, n])} className={cn(pill, "cursor-pointer text-muted-foreground aria-pressed:border-ring aria-pressed:bg-ring/10 aria-pressed:text-foreground")}>
          {on.includes(n) ? "✓ " : ""}
          {n}
        </button>
      ))}
      {names.length === 0 && <span className="text-xs text-muted-foreground">{tr("Chưa thấy MCP nào trong thư viện.")}</span>}
    </div>
  );
}

function RoleEditor({ initial, isNew, mcpNames, onSave, onDelete, onCancel }: { initial: Role; isNew: boolean; mcpNames: string[]; onSave: (r: Role) => void; onDelete: (id: string) => void; onCancel: () => void }) {
  const [r, setR] = useState(initial);
  const set = (p: Partial<Role>) => setR((x) => ({ ...x, ...p }));
  const valid = r.name.trim() !== "" && r.instruction.trim() !== "";
  const dirty = JSON.stringify(r) !== JSON.stringify(initial);
  return (
    <section aria-label={r.name || tr("Role mới")} className="flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4">
      <h3 className="flex flex-wrap items-center gap-2 text-[15px] font-semibold">
        {r.name || tr("Role mới")} <span className="rounded-full bg-state-shell/15 px-2 py-0.5 text-[11px] font-normal text-state-shell">ikeTerm</span>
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
    </section>
  );
}

function WorkflowEditor({ initial, roles, isNew, onSave, onDelete, onCancel }: { initial: FrameworkWorkflow; roles: Role[]; isNew: boolean; onSave: (w: FrameworkWorkflow) => void; onDelete: (id: string) => void; onCancel: () => void }) {
  const [w, setW] = useState(initial);
  const dirty = JSON.stringify(w) !== JSON.stringify(initial);
  const problems = workflowProblems(w, roles, tr);
  const setStage = (i: number, p: Partial<Stage>) => setW((x) => ({ ...x, stages: x.stages.map((s, j) => (j === i ? { ...s, ...p } : s)) }));
  const setStep = (i: number, k: number, p: Partial<Step>) => setStage(i, { steps: w.stages[i].steps.map((s, j) => (j === k ? { ...s, ...p } : s)) });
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
    <section aria-label={w.name || tr("Workflow mới")} className="flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4">
      <h3 className="flex flex-wrap items-center gap-2 text-[15px] font-semibold">
        {w.name || tr("Workflow mới")} <span className="rounded-full bg-state-shell/15 px-2 py-0.5 text-[11px] font-normal text-state-shell">ikeTerm</span>
        {w.builtin && <span className={cn(pill, "font-normal text-muted-foreground")}>{tr("mẫu")}</span>}
      </h3>
      <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
        <label className={field}>
          {tr("Tên")}
          <Input value={w.name} onChange={(e) => setW({ ...w, name: e.target.value })} />
        </label>
        <label className={field}>
          {tr("Mô tả một dòng")}
          <Input value={w.description} onChange={(e) => setW({ ...w, description: e.target.value })} />
        </label>
      </div>
      <div className="grid gap-0 text-xs">
        <div className="rounded-xl border bg-state-shell/8 px-3 py-2 text-center font-semibold">{tr("Yêu cầu của người dùng · ticket")}</div>
        <div className="py-1 text-center text-muted-foreground">↓</div>
        <div className="rounded-xl border border-ring/40 bg-ring/8 px-3 py-2 text-center font-semibold">{tr("PM / Orchestrator · tab Claude của bạn")}</div>
        {w.stages.map((s, i) => (
          <div key={s.id} className="grid gap-0">
            <div className="py-1 text-center text-muted-foreground">↓</div>
            <div role="group" aria-label={`${tr("Chặng")} ${i + 1}`} className="grid gap-2.5 rounded-xl border bg-background p-3">
              <div className="flex flex-wrap items-center gap-2">
                <span className="grid size-5 place-items-center rounded-full border bg-card text-[11px] text-muted-foreground">{i + 1}</span>
                <Input className="h-8 max-w-56 flex-1" aria-label={tr("Tên chặng {n}", { n: i + 1 })} value={s.name} onChange={(e) => setStage(i, { name: e.target.value })} placeholder={tr("Tên chặng")} />
                <select aria-label={tr("Cách chạy các bước")} className={select} value={s.arrangement} onChange={(e) => setStage(i, { arrangement: e.target.value as Stage["arrangement"] })}>
                  <option value="sequence">{tr("Tuần tự")}</option>
                  <option value="parallel">{tr("Song song")}</option>
                </select>
                <div role="group" aria-label={tr("Khi chạy")} className="inline-flex rounded-lg border p-0.5">
                  {(["auto", "manual"] as const).map((m) => (
                    <button key={m} type="button" aria-pressed={s.mode === m} onClick={() => setStage(i, { mode: m })} className="rounded-md px-2.5 py-0.5 text-[11px] text-muted-foreground aria-pressed:bg-muted aria-pressed:text-foreground">
                      {m === "auto" ? tr("Tự động") : tr("Chờ tôi bấm chạy")}
                    </button>
                  ))}
                </div>
                <span className="flex-1" />
                <Button size="xs" variant="ghost" aria-label={tr("Lên")} disabled={i === 0} onClick={() => move(i, -1)}>
                  ↑
                </Button>
                <Button size="xs" variant="ghost" aria-label={tr("Xuống")} disabled={i === w.stages.length - 1} onClick={() => move(i, 1)}>
                  ↓
                </Button>
                <Button size="xs" variant="ghost" aria-label={tr("Xoá chặng {n}", { n: i + 1 })} onClick={() => setW({ ...w, stages: w.stages.filter((_, j) => j !== i) })}>
                  {tr("Xoá")}
                </Button>
              </div>
              <div className={cn("grid gap-2", s.arrangement === "parallel" && "grid-cols-[repeat(auto-fit,minmax(15rem,1fr))]")}>
                {s.steps.map((st, k) => (
                  <div key={st.id} className="grid gap-1.5 rounded-lg border bg-card p-2">
                    <div className="flex items-center gap-2">
                      <select aria-label={tr("Role của bước {n}", { n: k + 1 })} className={select} value={st.role} onChange={(e) => setStep(i, k, { role: e.target.value })}>
                        {!roles.some((r) => r.id === st.role) && <option value={st.role}>?</option>}
                        {roles.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name}
                          </option>
                        ))}
                      </select>
                      <span className="flex-1" />
                      <Button size="xs" variant="ghost" aria-label={tr("Bỏ bước {n}", { n: k + 1 })} onClick={() => setStage(i, { steps: s.steps.filter((_, j) => j !== k) })}>
                        {tr("Bỏ")}
                      </Button>
                    </div>
                    <Textarea rows={2} aria-label={tr("Việc của bước {n}", { n: k + 1 })} value={st.task} onChange={(e) => setStep(i, k, { task: e.target.value })} />
                  </div>
                ))}
                <div>
                  <Button size="xs" variant="outline" onClick={() => setStage(i, { steps: [...s.steps, { id: newId(), role: roles[0]?.id ?? "", task: "" }] })}>
                    {tr("+ Thêm bước")}
                  </Button>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <label className="flex items-center gap-1.5">
                  <input type="checkbox" checked={s.fixLoop !== null} onChange={(e) => setStage(i, { fixLoop: e.target.checked ? { fixer: s.steps[0]?.role ?? roles[0]?.id ?? "", max: 2 } : null })} />
                  {tr("Vòng sửa")}
                </label>
                {s.fixLoop && (
                  <>
                    <select aria-label={tr("Người sửa")} className={select} value={s.fixLoop.fixer} onChange={(e) => setStage(i, { fixLoop: { ...s.fixLoop!, fixer: e.target.value } })}>
                      {roles.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name}
                        </option>
                      ))}
                    </select>
                    <label className="flex items-center gap-1.5">
                      {tr("tối đa")}
                      <Input type="number" min={1} max={MAX_FIX_ROUNDS} className="h-8 w-16" aria-label={tr("Số vòng sửa")} value={s.fixLoop.max} onChange={(e) => setStage(i, { fixLoop: { ...s.fixLoop!, max: Number(e.target.value) } })} />
                      {tr("vòng")}
                    </label>
                  </>
                )}
              </div>
              <label className="flex flex-wrap items-center gap-2">
                <span className="text-muted-foreground">{tr("Gate sau chặng (để trống nếu không dừng)")}</span>
                <Input className="h-8 min-w-48 flex-1" aria-label={tr("Gate của chặng {n}", { n: i + 1 })} value={s.gate} onChange={(e) => setStage(i, { gate: e.target.value })} placeholder={tr("Duyệt kết quả")} />
              </label>
            </div>
            {s.gate.trim() !== "" && (
              <div className="py-1.5 text-center">
                <span className="rounded-full border border-state-waiting/40 bg-state-waiting/14 px-2.5 py-0.5 text-state-waiting">⛨ {s.gate}</span>
              </div>
            )}
          </div>
        ))}
        <div className="py-1 text-center text-muted-foreground">↓</div>
        <div className="rounded-xl border bg-state-busy/8 px-3 py-2 text-center font-semibold">{tr("Website chạy được + source code + báo cáo test · đóng ticket")}</div>
      </div>
      <div>
        <Button size="xs" variant="outline" onClick={() => setW({ ...w, stages: [...w.stages, blankStage(roles)] })}>
          {tr("+ Thêm chặng")}
        </Button>
      </div>
      <p className="text-[11px] text-muted-foreground">{tr("Việc của bước dùng biến {{task}} {{ticket}} {{prev}} (kết quả của chặng hoặc bước trước).")}</p>
      {problems.length > 0 && (
        <ul role="alert" className="list-disc rounded-lg border border-state-error/40 bg-state-error/8 py-2 pr-3 pl-7 text-xs text-state-error">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
      <p className="text-[11px] text-muted-foreground">{w.stages.map((s) => `${s.name || "?"} (${s.steps.map((st) => roleName(st.role)).join(s.arrangement === "parallel" ? " ‖ " : " → ")})`).join("  ›  ")}</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={problems.length > 0 || (!dirty && !isNew)} onClick={() => onSave({ ...w, name: w.name.trim() })}>
          {tr("Lưu workflow")}
        </Button>
        {(dirty || isNew) && (
          <Button size="sm" variant="ghost" onClick={onCancel}>
            {tr("Hủy")}
          </Button>
        )}
        {!isNew && (
          <>
            <Button size="sm" variant="ghost" onClick={() => onSave({ ...w, id: newId(), name: `${w.name} (2)`, builtin: false, stages: w.stages.map((s) => ({ ...s, id: newId(), steps: s.steps.map((p) => ({ ...p, id: newId() })) })) })}>
              {tr("Nhân đôi")}
            </Button>
            <Button size="sm" variant="ghost" aria-label={tr("Xoá workflow {name}", { name: w.name })} onClick={() => onDelete(w.id)}>
              {tr("Xoá")}
            </Button>
          </>
        )}
      </div>
    </section>
  );
}
