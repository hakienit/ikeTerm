import { useRef } from "react";
import { PickSelect } from "@/components/PickSelect";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { checkSuggestions, visibleCommand } from "@/lib/checks";
import {
  alwaysZero,
  askable,
  conditionText,
  isCondition,
  levelWord,
  MAX_COUNT,
  namesOf,
  newCondition,
  SEVERITIES,
  takesCondition,
  type Condition,
  type Fact,
} from "@/lib/condition";
import type { Role, Stage } from "@/lib/framework";
import { tr } from "@/lib/i18n";

const note = "text-(length:--text-caption) text-muted-foreground";

/**
 * "Điều kiện chạy" of `stages[at]` (16.8). `off`: why this machine's host takes none now; then a stage that has one can only lose it.
 */
export function StageCondition({
  stages,
  at,
  off,
  roles,
  checkNames,
  onChange,
}: {
  stages: Stage[];
  at: number;
  off?: string;
  roles: Role[];
  /** The names the check lists of this machine hold. */
  checkNames: string[];
  onChange: (condition: Condition | undefined) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const checkName = useRef<HTMLInputElement>(null);
  const s = stages[at];
  const c = s.condition;
  const offer = off === undefined;
  if (!offer && c === undefined) return null;

  const names = namesOf(stages, (id) => roles.find((r) => r.id === id)?.name);
  const fixed = !takesCondition(s);
  const always = tr("Giai đoạn có duyệt, đẩy, chờ người hoặc kiểm tra bắt buộc thì luôn chạy.");
  /** A condition that cannot be edited here, only taken away. */
  const held = c !== undefined && (
    <div className="flex flex-wrap items-center gap-2">
      <span className="min-w-0 flex-1 basis-40 break-words">{conditionText(tr, c, names)}</span>
      <Button
        type="button"
        size="xs"
        variant="outline"
        onClick={() => {
          // the button goes, and on an older host the whole group with it: the focus stays in the stage
          (offer ? box.current : box.current?.parentElement?.querySelector<HTMLElement>("input"))?.focus();
          onChange(undefined);
        }}
      >
        {tr("Bỏ điều kiện")}
      </Button>
    </div>
  );

  return (
    <div
      ref={box}
      tabIndex={-1}
      role="group"
      aria-label={tr("Điều kiện chạy")}
      className="grid gap-1.5 rounded-md outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      {fixed || !offer || (c !== undefined && !isCondition(c)) ? (
        <>
          {fixed && <p className={note}>{always}</p>}
          {held}
          {off !== undefined && <p className={note}>{tr(off)}</p>}
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-muted-foreground">{tr("Điều kiện chạy")}</span>
            <Segmented
              label={tr("Điều kiện chạy")}
              value={c ? "when" : "always"}
              onChange={(v) => onChange(v === "when" ? newCondition(stages, at) : undefined)}
              options={[
                ["always", tr("Luôn chạy")],
                ["when", tr("Chỉ chạy khi…")],
              ]}
            />
          </div>
          {c && fields(c)}
        </>
      )}
    </div>
  );

  // called, not mounted: a component declared in here would be new at every render, and a field in it would lose the focus at each key
  function fields(c: Condition) {
    const earlier = askable(stages, at, "stage");
    const reporting = askable(stages, at, "findings");
    const facts: [Fact, string, string?][] = [
      ["stage", tr("Giai đoạn trước"), earlier.length ? undefined : tr("chưa có")],
      ["findings", tr("Số lỗi agent báo"), reporting.length ? undefined : tr("chưa có")],
      ["check", tr("Kiểm tra")],
    ];
    /** A stage the condition names and may not stays in the list as "?": the problem below says why. */
    const stageOptions = (list: Stage[], id: string) => [
      ...(list.some((x) => x.id === id) ? [] : [[id, "?"] as const]),
      ...list.map((x) => [x.id, x.name || "?"] as const),
    ];
    return (
      <>
        <div className="flex flex-wrap items-center gap-2">
          <PickSelect
            label={tr("Xét theo")}
            className="w-44"
            value={c.fact}
            onChange={(v) => onChange(newCondition(stages, at, v as Fact))}
            options={facts.filter(([fact]) => at > 0 || fact === "check" || fact === c.fact)}
          />
          {c.fact === "stage" && (
            <>
              <PickSelect
                label={tr("Giai đoạn được hỏi")}
                className="w-48"
                value={c.stage}
                onChange={(stage) => onChange({ ...c, stage })}
                options={stageOptions(earlier, c.stage)}
              />
              <PickSelect
                label={tr("Đã chạy hay bỏ qua")}
                className="w-36"
                value={c.is}
                onChange={(v) => onChange({ ...c, is: v as typeof c.is })}
                options={[
                  ["ran", tr("đã chạy")],
                  ["passed_over", tr("đã bị bỏ qua")],
                ]}
              />
            </>
          )}
          {c.fact === "findings" && findings(c, reporting)}
          {c.fact === "check" && (
            <>
              <Input
                ref={checkName}
                className="h-8 w-48 font-mono"
                aria-label={tr("Tên kiểm tra được hỏi")}
                placeholder={tr("Tên kiểm tra được hỏi")}
                value={c.check}
                onChange={(e) => onChange({ ...c, check: e.target.value })}
              />
              <PickSelect
                label={tr("Đạt hay chưa")}
                className="w-32"
                value={c.is}
                onChange={(v) => onChange({ ...c, is: v as typeof c.is })}
                options={[
                  ["passed", tr("đang đạt")],
                  ["not_passed", tr("chưa đạt")],
                ]}
              />
            </>
          )}
        </div>
        {c.fact === "check" && (
          <div className="flex flex-wrap gap-1.5">
            {checkSuggestions(checkNames, [c.check], c.check).map((name) => (
              <Button
                key={name}
                type="button"
                size="xs"
                variant="ghost"
                className="font-mono"
                onClick={() => {
                  // the button goes with its own name: the focus stays at the field
                  checkName.current?.focus();
                  onChange({ ...c, check: name });
                }}
              >
                {visibleCommand(name)}
              </Button>
            ))}
          </div>
        )}
        {c.fact === "findings" && <p className={note}>{tr("Số lỗi và mức là do agent tự báo.")}</p>}
        {alwaysZero(stages, c) && <p className={note}>{tr("Vòng sửa chỉ xong khi hết lỗi chặn và cao, nên con số này luôn là 0.")}</p>}
        {at === 0 && <p className={note}>{tr("Chưa có giai đoạn nào đứng trước để xét.")}</p>}
      </>
    );
  }

  function findings(c: Extract<Condition, { fact: "findings" }>, list: Stage[]) {
    // a whole stage, or one step of a stage that has several
    const places = list.flatMap((x) => [
      { stage: x.id, step: undefined as string | undefined, label: x.name || "?" },
      ...(x.steps.length > 1 ? x.steps : x.steps.filter((p) => x.id === c.stage && p.id === c.step)).map((p) => ({
        stage: x.id,
        step: p.id,
        label: `${x.name || "?"} › ${names.step(x.id, p.id)}`,
      })),
    ]);
    const key = (stage: string, step?: string) => JSON.stringify([stage, step ?? null]);
    const here = key(c.stage, c.step);
    return (
      <>
        <PickSelect
          label={tr("Đếm lỗi ở")}
          className="w-48"
          value={here}
          onChange={(v) => {
            const [stage, step] = JSON.parse(v) as [string, string | null];
            onChange({ fact: "findings", stage, ...(step !== null && { step }), severity: c.severity, is: c.is, n: c.n });
          }}
          options={[
            ...(places.some((p) => key(p.stage, p.step) === here) ? [] : [[here, "?"] as const]),
            ...places.map((p) => [key(p.stage, p.step), p.label] as const),
          ]}
        />
        <PickSelect
          label={tr("Mức lỗi")}
          className="w-32"
          value={c.severity}
          onChange={(v) => onChange({ ...c, severity: v as typeof c.severity })}
          options={SEVERITIES.map((v) => [v, levelWord(tr, v)] as const)}
        />
        <PickSelect
          label={tr("So với")}
          className="w-32"
          value={c.is}
          onChange={(v) => onChange({ ...c, is: v as typeof c.is })}
          options={[
            ["at_least", tr("có ít nhất")],
            ["less_than", tr("ít hơn")],
          ]}
        />
        <Input
          type="number"
          min={1}
          max={MAX_COUNT}
          className="h-8 w-16"
          aria-label={tr("Số lỗi")}
          // emptied stays empty: a 0 standing there would be typed after
          value={c.n || ""}
          onChange={(e) => onChange({ ...c, n: Number(e.target.value) })}
        />
      </>
    );
  }
}
