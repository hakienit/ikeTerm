import { useRef, useState } from "react";
import { Plus, X } from "lucide-react";
import { PickSelect } from "@/components/PickSelect";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Segmented } from "@/components/ui/segmented";
import { Checkbox } from "@/components/ui/checkbox";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { MAX_FIX_ROUNDS, newId, unknownVars, type Role, type Stage, type Step } from "@/lib/framework";
import { addCheckProblem, checkSuggestions, MAX_CHECKS, visibleCommand } from "@/lib/checks";
import { StageCondition } from "@/components/settings/StageCondition";
import { StepRetry } from "@/components/settings/StepRetry";
import { tr } from "@/lib/i18n";
import { cn } from "@/lib/utils";

/** Whether this machine's host takes required checks, and the names its lists hold. */
export type CheckField = { offer: boolean; names: string[] };

/** "Cần kiểm tra đạt" of a stage (13.7). Not offered by an older host: then what the stage has can only be removed. */
function StageChecks({ names, field, onChange }: { names: string[]; field: CheckField; onChange: (names: string[]) => void }) {
  const [typed, setTyped] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const group = useRef<HTMLDivElement>(null);
  if (!field.offer && !names.length) return null;
  const problem = typed.trim() ? addCheckProblem(tr, names, typed) : null;
  const full = names.length >= MAX_CHECKS;
  function add(name: string) {
    if (!name.trim() || addCheckProblem(tr, names, name)) return;
    onChange([...names, name.trim()]);
    setTyped("");
    // at the limit the field goes: the group keeps the focus
    (names.length + 1 >= MAX_CHECKS ? group : input).current?.focus();
  }
  return (
    <div
      ref={group}
      role="group"
      tabIndex={-1}
      aria-label={tr("Cần kiểm tra đạt")}
      className="grid gap-1.5 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-muted-foreground">{tr("Cần kiểm tra đạt")}</span>
        {names.map((name, i) => (
          <Button
            key={`${i}-${name}`}
            type="button"
            size="xs"
            variant="outline"
            className="max-w-full font-mono"
            aria-label={tr("Bỏ kiểm tra {name}", { name: visibleCommand(name) })}
            onClick={() => {
              // the last one of an older host takes the whole group with it: the stage's name, its first field, takes the focus
              const stays = field.offer || names.length > 1;
              (stays ? (input.current ?? group.current) : group.current?.parentElement?.querySelector("input"))?.focus();
              onChange(names.filter((_, j) => j !== i));
            }}
          >
            <span className="truncate">{visibleCommand(name)}</span>
            <X data-icon="inline-end" />
          </Button>
        ))}
      </div>
      {field.offer && (
        <>
          {full ? (
            <span className="text-muted-foreground">{tr("Tối đa {count} kiểm tra.", { count: MAX_CHECKS })}</span>
          ) : (
            <div className="flex flex-wrap items-center gap-1.5">
              <Input
                ref={input}
                className="h-8 w-48 font-mono"
                aria-label={tr("Tên kiểm tra cần đạt")}
                placeholder={tr("Tên kiểm tra cần đạt")}
                aria-invalid={!!problem}
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                onKeyDown={(e) => {
                  // Enter that ends an input method's composing is not the owner's
                  if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                  e.preventDefault();
                  add(typed);
                }}
              />
              <Button type="button" size="xs" variant="outline" disabled={!typed.trim() || !!problem} onClick={() => add(typed)}>
                {tr("Thêm kiểm tra")}
              </Button>
              {checkSuggestions(field.names, names, typed).map((name) => (
                <Button
                  key={name}
                  type="button"
                  size="xs"
                  variant="ghost"
                  className="font-mono"
                  aria-label={tr("Thêm kiểm tra {name}", { name: visibleCommand(name) })}
                  onClick={() => add(name)}
                >
                  <Plus data-icon="inline-start" />
                  {visibleCommand(name)}
                </Button>
              ))}
            </div>
          )}
          {problem && !full && <p className="text-state-error">{problem}</p>}
          <p className="text-(length:--text-caption) text-muted-foreground">
            {tr("Repo của lần chạy phải có kiểm tra cùng tên đã duyệt, nếu không giai đoạn thất bại.")}
          </p>
        </>
      )}
    </div>
  );
}

/**
 * One stage of a workflow: its name, how its steps run, the steps, a fix loop, a gate and a push. The form lists these one under
 * the other; the diagram opens one beside the canvas. Both edit the same stage, so a change shows in both.
 */
export function StageEditor({
  stage: s,
  index,
  total,
  roles,
  checks,
  conditions,
  retries,
  onChange,
  onMove,
  onDelete,
}: {
  stage: Stage;
  index: number;
  total: number;
  roles: Role[];
  checks: CheckField;
  /** All the stages, for a condition names an earlier one; `off`: why this machine's host takes none now. */
  conditions: { off?: string; stages: Stage[] };
  /** Why this machine's host takes no retry policy now. */
  retries: { off?: string };
  onChange: (patch: Partial<Stage>) => void;
  onMove: (d: -1 | 1) => void;
  onDelete: () => void;
}) {
  const setStep = (k: number, p: Partial<Step>) => onChange({ steps: s.steps.map((x, j) => (j === k ? { ...x, ...p } : x)) });
  return (
    <Card tone="inset" size="default" role="group" aria-label={`${tr("Giai đoạn")} ${index + 1}`} className="grid gap-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="grid size-5 place-items-center rounded-full border bg-card text-(length:--text-caption) text-muted-foreground">{index + 1}</span>
        <Input
          className="h-8 min-w-32 max-w-56 flex-1"
          aria-label={tr("Tên giai đoạn {n}", { n: index + 1 })}
          value={s.name}
          onChange={(e) => onChange({ name: e.target.value })}
          placeholder={tr("Tên giai đoạn")}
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
        <Segmented
          label={tr("Khi chạy")}
          value={s.mode}
          onChange={(mode) => onChange({ mode })}
          options={[
            ["auto", tr("Tự động")],
            ["manual", tr("Chờ tôi bấm chạy")],
          ]}
        />
        <span className="flex-1" />
        <Button size="xs" variant="ghost" aria-label={tr("Lên")} disabled={index === 0} onClick={() => onMove(-1)}>
          ↑
        </Button>
        <Button size="xs" variant="ghost" aria-label={tr("Xuống")} disabled={index === total - 1} onClick={() => onMove(1)}>
          ↓
        </Button>
        <Button size="xs" variant="ghost" aria-label={tr("Xoá giai đoạn {n}", { n: index + 1 })} onClick={onDelete}>
          {tr("Xoá")}
        </Button>
      </div>
      <div className={cn("grid gap-2", s.arrangement === "parallel" && "grid-cols-[repeat(auto-fit,minmax(15rem,1fr))]")}>
        {s.steps.map((st, k) => (
          <Card key={st.id} className="grid gap-1.5 rounded-lg p-2">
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
            {unknownVars(st.task).length > 0 && (
              <p className="text-(length:--text-caption) text-state-waiting">
                {tr("Biến lạ: {vars}. Chỉ có {known}.", { vars: unknownVars(st.task).join(" "), known: "{{task}} {{ticket}} {{prev}}" })}
              </p>
            )}
            <StepRetry n={k + 1} retry={st.retry} manual={s.mode === "manual"} off={retries.off !== undefined} onChange={(retry) => setStep(k, { retry })} />
          </Card>
        ))}
        <div>
          <Button size="xs" variant="outline" onClick={() => onChange({ steps: [...s.steps, { id: newId(), role: roles[0]?.id ?? "", task: "" }] })}>
            {tr("+ Thêm bước")}
          </Button>
        </div>
      </div>
      {s.mode === "manual" && retries.off === undefined && (
        <p className="text-(length:--text-caption) text-muted-foreground">{tr("Giai đoạn chờ người không tự thử lại.")}</p>
      )}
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
              options={[
                ...(roles.some((r) => r.id === s.fixLoop!.fixer) ? [] : [[s.fixLoop.fixer, "?"] as const]),
                ...roles.map((r) => [r.id, r.name] as const),
              ]}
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
      <StageChecks names={s.checks ?? []} field={checks} onChange={(names) => onChange({ checks: names })} />
      <label className="flex flex-wrap items-center gap-2">
        <span className="text-muted-foreground">{tr("Dừng duyệt sau giai đoạn (để trống nếu không dừng)")}</span>
        <Input
          className="h-8 min-w-48 flex-1"
          aria-label={tr("Gate của giai đoạn {n}", { n: index + 1 })}
          value={s.gate}
          onChange={(e) => onChange({ gate: e.target.value })}
          placeholder={tr("Duyệt kết quả")}
        />
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <label className="flex items-center gap-2">
          <Switch size="sm" checked={s.push === true} onCheckedChange={(v) => onChange({ push: v })} />
          {tr("Kết thúc bằng push (cần duyệt)")}
        </label>
        <span className="text-(length:--text-caption) text-muted-foreground">{tr("Host đẩy nhánh và mở PR sau khi bạn duyệt.")}</span>
      </div>
      <StageCondition
        stages={conditions.stages}
        at={index}
        off={conditions.off}
        roles={roles}
        checkNames={checks.names}
        onChange={(condition) => onChange({ condition })}
      />
    </Card>
  );
}
