// The picker of who holds a Việc (docs/v2-agent-definitions-spec.md 23 and 24, IKE-347): "Không giao", Người (the text box as it was, same label), Agent, Đội, and a use of a workflow. It
// replaces the "Người làm" box only while the host has answered the agent, Đội and use lists. Each kind lists what the host holds and says what it cannot take, as text. The assignee is a
// label: choosing one starts nothing. The form that mounts this decides what is sent (`assigneeFields`), so an untouched picker sends no assignee key at all.
import { useId } from "react";
import { Input } from "@/components/ui/input";
import { RadioCard, RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Segmented } from "@/components/ui/segmented";
import { kindWord, pickerErrors, pickerOptions, targetWords, type PickKind, type PickValue } from "@/lib/assignee";
import { tr } from "@/lib/i18n";
import { useRepoNames, type OrgApi } from "@/lib/useOrg";
import type { WorkItem } from "@/lib/viec";

const KINDS: PickKind[] = ["none", "person", "agent", "team", "use"];
const sub = "text-(length:--text-caption) text-muted-foreground";

export function AssigneePick({
  value,
  onChange,
  before,
  org,
  disabled,
}: {
  value: PickValue;
  onChange: (v: PickValue) => void;
  /** The Việc as the host last answered it (`null` for a new one). */
  before: WorkItem | null;
  org: OrgApi;
  disabled: boolean;
}) {
  const uid = useId();
  // only the list of uses shows a repo's name
  const repos = useRepoNames(org, value.kind === "use" ? org.uses.map((u) => u.repoId) : []);
  const lists = { workflows: org.workflows, departments: org.departments, teams: org.teams, repos };
  const all = pickerOptions({ defs: org.agents.defs, hostRoles: org.hostRoles, teams: org.teams, uses: org.uses, lists }, tr);
  const errors = pickerErrors(value, before, tr);
  const kind = value.kind;
  const list = kind === "agent" ? all.agent : kind === "team" ? all.team : kind === "use" ? all.use : [];
  const stored = targetWords(before?.assigneeTarget, tr);
  const stale = (kind === "agent" || kind === "team" || kind === "use") && value.id !== "" && !list.some((o) => o.id === value.id);
  const typed = before?.assigneeTarget?.kind && before.assigneeTarget.id ? before.assigneeTarget : null;
  const choose = (k: PickKind) => !disabled && onChange({ kind: k, id: typed && typed.kind === k ? (typed.id ?? "") : "", text: value.text, touched: true });
  return (
    <div className="col-span-2 grid gap-2 text-sm">
      <div className="grid gap-1.5">
        <span>{tr("Người nhận")}</span>
        <Segmented value={kind} label={tr("Người nhận")} onChange={choose} options={KINDS.map((k) => [k, kindWord(k, tr)] as const)} />
      </div>
      {kind === "person" && (
        <div className="grid gap-1.5">
          <label className="grid gap-1.5">
            {tr("Người làm")}
            <Input
              value={value.text}
              disabled={disabled}
              aria-invalid={errors.text || errors.same ? true : undefined}
              aria-describedby={errors.text || errors.same ? `${uid}-err` : undefined}
              onChange={(e) => onChange({ kind: "person", id: "", text: e.target.value, touched: true })}
            />
          </label>
          {(errors.text || errors.same) && (
            <span id={`${uid}-err`} className="text-xs text-state-error">
              {errors.text ?? errors.same}
            </span>
          )}
        </div>
      )}
      {(kind === "agent" || kind === "team" || kind === "use") && (
        <div className="grid gap-1.5">
          <RadioGroup
            value={value.id}
            onValueChange={(id) => onChange({ ...value, id, touched: true })}
            aria-label={kindWord(kind, tr)}
            disabled={disabled}
            className="max-h-56 overflow-y-auto"
          >
            {list.map((o) => (
              <RadioCard key={o.id} className="items-center py-1.5">
                <RadioGroupItem value={o.id} disabled={disabled || !o.enabled} />
                <span className="grid gap-0.5 text-xs">
                  <span className="break-all">{o.label}</span>
                  {o.sub && <span className={sub}>{o.sub}</span>}
                </span>
              </RadioCard>
            ))}
          </RadioGroup>
          {list.length === 0 && <p className={sub}>{tr("Chưa có mục nào để chọn.")}</p>}
          {stale && stored && <p className={sub}>{`${stored.kind ?? ""} ${stored.note ?? ""}`.trim()}</p>}
          {errors.target && <span className="text-xs text-state-error">{errors.target}</span>}
        </div>
      )}
      {kind === "none" && stored && !value.touched && <p className={sub}>{[stored.kind, stored.note].filter(Boolean).join(" · ")}</p>}
    </div>
  );
}
