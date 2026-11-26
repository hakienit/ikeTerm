import { PickSelect } from "@/components/PickSelect";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { MAX_FIX_ROUNDS, newId, type Role, type Stage, type Step } from "@/lib/framework";
import { tr } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/**
 * One stage of a workflow: its name, how its steps run, the steps, a fix loop and a gate. The form lists these one under
 * the other; the diagram opens one beside the canvas. Both edit the same stage, so a change shows in both.
 */
export function StageEditor({
  stage: s,
  index,
  total,
  roles,
  onChange,
  onMove,
  onDelete,
}: {
  stage: Stage;
  index: number;
  total: number;
  roles: Role[];
  onChange: (patch: Partial<Stage>) => void;
  onMove: (d: -1 | 1) => void;
  onDelete: () => void;
}) {
  const setStep = (k: number, p: Partial<Step>) => onChange({ steps: s.steps.map((x, j) => (j === k ? { ...x, ...p } : x)) });
  return (
    <div role="group" aria-label={`${tr("Chặng")} ${index + 1}`} className="grid gap-2.5 rounded-xl border bg-background p-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="grid size-5 place-items-center rounded-full border bg-card text-(length:--text-caption) text-muted-foreground">{index + 1}</span>
        <Input
          className="h-8 max-w-56 flex-1"
          aria-label={tr("Tên chặng {n}", { n: index + 1 })}
          value={s.name}
          onChange={(e) => onChange({ name: e.target.value })}
          placeholder={tr("Tên chặng")}
        />
        <PickSelect
          label={tr("Cách chạy các bước")}
          className="w-40"
          value={s.arrangement}
          onChange={(v) => onChange({ arrangement: v as Stage["arrangement"] })}
          options={[
            ["sequence", tr("Tuần tự")],
            ["parallel", tr("Song song")],
          ]}
        />
        <div role="group" aria-label={tr("Khi chạy")} className="inline-flex rounded-lg border p-0.5">
          {(["auto", "manual"] as const).map((m) => (
            <Button
              variant="segment"
              size="xs"
              key={m}
              type="button"
              aria-pressed={s.mode === m}
              onClick={() => onChange({ mode: m })}
              className="rounded-md px-2.5 py-0.5 text-(length:--text-caption) text-muted-foreground aria-pressed:bg-muted aria-pressed:text-foreground"
            >
              {m === "auto" ? tr("Tự động") : tr("Chờ tôi bấm chạy")}
            </Button>
          ))}
        </div>
        <span className="flex-1" />
        <Button size="xs" variant="ghost" aria-label={tr("Lên")} disabled={index === 0} onClick={() => onMove(-1)}>
          ↑
        </Button>
        <Button size="xs" variant="ghost" aria-label={tr("Xuống")} disabled={index === total - 1} onClick={() => onMove(1)}>
          ↓
        </Button>
        <Button size="xs" variant="ghost" aria-label={tr("Xoá chặng {n}", { n: index + 1 })} onClick={onDelete}>
          {tr("Xoá")}
        </Button>
      </div>
      <div className={cn("grid gap-2", s.arrangement === "parallel" && "grid-cols-[repeat(auto-fit,minmax(15rem,1fr))]")}>
        {s.steps.map((st, k) => (
          <div key={st.id} className="grid gap-1.5 rounded-lg border bg-card p-2">
            <div className="flex items-center gap-2">
              <PickSelect
                label={tr("Role của bước {n}", { n: k + 1 })}
                className="w-48"
                value={st.role}
                onChange={(v) => setStep(k, { role: v })}
                options={[...(roles.some((r) => r.id === st.role) ? [] : [[st.role, "?"] as const]), ...roles.map((r) => [r.id, r.name] as const)]}
              />
              <span className="flex-1" />
              <Button
                size="xs"
                variant="ghost"
                aria-label={tr("Bỏ bước {n}", { n: k + 1 })}
                onClick={() => onChange({ steps: s.steps.filter((_, j) => j !== k) })}
              >
                {tr("Bỏ")}
              </Button>
            </div>
            <Textarea rows={2} aria-label={tr("Việc của bước {n}", { n: k + 1 })} value={st.task} onChange={(e) => setStep(k, { task: e.target.value })} />
          </div>
        ))}
        <div>
          <Button size="xs" variant="outline" onClick={() => onChange({ steps: [...s.steps, { id: newId(), role: roles[0]?.id ?? "", task: "" }] })}>
            {tr("+ Thêm bước")}
          </Button>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex items-center gap-1.5">
          <Checkbox
            checked={s.fixLoop !== null}
            onCheckedChange={(v) => onChange({ fixLoop: v === true ? { fixer: s.steps[0]?.role ?? roles[0]?.id ?? "", max: 2 } : null })}
          />
          {tr("Vòng sửa")}
        </label>
        {s.fixLoop && (
          <>
            <PickSelect
              label={tr("Người sửa")}
              className="w-48"
              value={s.fixLoop.fixer}
              onChange={(v) => onChange({ fixLoop: { ...s.fixLoop!, fixer: v } })}
              options={roles.map((r) => [r.id, r.name] as const)}
            />
            <label className="flex items-center gap-1.5">
              {tr("tối đa")}
              <Input
                type="number"
                min={1}
                max={MAX_FIX_ROUNDS}
                className="h-8 w-16"
                aria-label={tr("Số vòng sửa")}
                value={s.fixLoop.max}
                onChange={(e) => onChange({ fixLoop: { ...s.fixLoop!, max: Number(e.target.value) } })}
              />
              {tr("vòng")}
            </label>
          </>
        )}
      </div>
      <label className="flex flex-wrap items-center gap-2">
        <span className="text-muted-foreground">{tr("Gate sau chặng (để trống nếu không dừng)")}</span>
        <Input
          className="h-8 min-w-48 flex-1"
          aria-label={tr("Gate của chặng {n}", { n: index + 1 })}
          value={s.gate}
          onChange={(e) => onChange({ gate: e.target.value })}
          placeholder={tr("Duyệt kết quả")}
        />
      </label>
    </div>
  );
}
