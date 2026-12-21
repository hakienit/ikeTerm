// The repo control of an Đội, a department and a repo use (docs/v2-agent-definitions-spec.md 24.1 decision 10, AC235): a repo is picked from the repos the Desktop has an id for (the
// Việc's and the folders of the uses already read), never typed or computed. The Việc are read page by page only when the owner opens the control for the first time in this form,
// and the read says it is not complete. A label the record holds that no source names shows by its id, stays on every save and can be removed.
import { useState } from "react";
import { ChevronDown, X } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { RadioCard, RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { sub } from "@/components/settings/OrgBits";
import { tr } from "@/lib/i18n";
import { pickInOrder, readWords, repoChoices, repoName, repoOptions, teamWords, type RepoChoice } from "@/lib/teams";
import { useItemRead } from "@/lib/useOrg";
import type { WorkflowUse } from "@/lib/workflowUses";

export function RepoPick({
  legend,
  value,
  held,
  uses,
  multiple,
  disabled,
  onChange,
}: {
  legend: string;
  /** The ids picked, in the order shown. */
  value: string[];
  /** Every label the record held, so one the owner took off can be put back. */
  held: string[];
  /** The uses already read: their folders name repos. */
  uses: WorkflowUse[];
  multiple: boolean;
  disabled: boolean;
  /** `options` are the repos on offer now, so a caller can find the path of the one picked. */
  onChange: (ids: string[], options: RepoChoice[]) => void;
}) {
  const [open, setOpen] = useState(false);
  const { state, read } = useItemRead();
  const choices = repoChoices(state.items, uses);
  const options = repoOptions(choices, [...value, ...held]);
  const w = teamWords(tr);
  const r = readWords(tr, state.items.length);
  const toggle = (id: string, on: boolean) =>
    onChange(
      multiple
        ? pickInOrder(
            options.map((o) => o.id),
            value,
            id,
            on,
          )
        : on
          ? [id]
          : [],
      options,
    );
  const opening = () => {
    setOpen(!open);
    // the first opening in this form reads the Việc: never at mount
    if (!open && state.phase === "idle") read(false);
  };
  return (
    <fieldset className="grid content-start gap-1.5 text-xs text-muted-foreground" disabled={disabled}>
      <legend className="mb-1">{legend}</legend>
      <div className="flex flex-wrap items-center gap-1.5">
        {value.map((id) => (
          <Badge key={id} variant="outline" className="h-auto gap-1 whitespace-normal">
            <span className="break-all">{repoName(id, choices)}</span>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              disabled={disabled}
              aria-label={tr("Bỏ repo {name}", { name: repoName(id, choices) })}
              onClick={() => toggle(id, false)}
            >
              <X />
            </Button>
          </Badge>
        ))}
        {value.length === 0 && <span className={sub}>{tr("Chưa chọn repo.")}</span>}
        <Button type="button" size="xs" variant="outline" disabled={disabled} aria-expanded={open} onClick={opening}>
          <ChevronDown />
          {tr("Chọn repo")}
        </Button>
      </div>
      {open && (
        <div className="grid gap-1.5 rounded-lg border p-2">
          {state.phase === "loading" && (
            <p role="status" className={sub}>
              {tr("Đang đọc các Việc để tìm repo…")}
            </p>
          )}
          {multiple ? (
            options.map((o) => (
              <Label key={o.id} className="text-xs leading-normal font-normal text-foreground">
                <Checkbox checked={value.includes(o.id)} onCheckedChange={(on) => toggle(o.id, on === true)} />
                <Line o={o} />
              </Label>
            ))
          ) : (
            // one repo: a radio group, so a screen reader does not announce a multi-select
            <RadioGroup value={value[0] ?? ""} onValueChange={(id) => toggle(id, true)} aria-label={legend} disabled={disabled}>
              {options.map((o) => (
                <RadioCard key={o.id} className="items-center py-1.5 text-foreground">
                  <RadioGroupItem value={o.id} />
                  <Line o={o} />
                </RadioCard>
              ))}
            </RadioGroup>
          )}
          {options.length === 0 && state.phase !== "loading" && <p className={sub}>{w.noRepo}</p>}
          {state.phase === "done" && (
            <p className={sub}>
              {r.at}
              {state.stopped ? ` · ${r.partial}` : ""}
            </p>
          )}
          {state.error && (
            <Alert variant="error" role="alert" className="grid gap-1.5 text-xs text-state-error">
              <span>{state.error}</span>
              <span>
                <Button type="button" size="xs" variant="outline" onClick={() => read(false)}>
                  {tr("Thử lại")}
                </Button>
              </span>
            </Alert>
          )}
          {state.stopped && (
            <div>
              <Button type="button" size="xs" variant="outline" disabled={state.phase === "loading"} onClick={() => read(true)}>
                {r.more}
              </Button>
            </div>
          )}
        </div>
      )}
    </fieldset>
  );
}

function Line({ o }: { o: RepoChoice }) {
  return (
    <>
      <span className="break-all">{o.name}</span>
      {o.path !== "" && <span className={`${sub} break-all`}>{o.path}</span>}
    </>
  );
}
