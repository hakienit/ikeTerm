// The small pieces the Đội, department and use parts share (docs/v2-agent-definitions-spec.md 24.3, IKE-347): the secret hint under a text box, a text box with its hint
// and error, the state of an agent as the host answered it, the loading / error / forbidden line of a part, and a list of agents to pick from. Every value renders as text.
import { RefreshCw } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioCard, RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { knownState, stateWord } from "@/lib/agentDefs";
import { tr } from "@/lib/i18n";
import { teamWords, type AgentChoice } from "@/lib/teams";
import type { Phase } from "@/lib/useOrg";

export const sub = "text-(length:--text-caption) text-muted-foreground";

/** The notice under every text control (AC252): a hint, never part of the label, tied to its control by `aria-describedby`. */
export function SecretHint({ id }: { id: string }) {
  return (
    <p id={id} className={sub}>
      {tr("Đừng dán khóa API, mật khẩu hay token vào đây.")}
    </p>
  );
}

/** One text control: its label, the secret hint and an error, all outside the `<label>`. */
export function TextBox({
  id,
  label,
  value,
  onChange,
  disabled,
  rows,
  error,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  disabled?: boolean;
  rows?: number;
  error?: string;
}) {
  const described = `${id}-hint${error ? ` ${id}-err` : ""}`;
  return (
    <div className="grid content-start gap-1 text-xs text-muted-foreground">
      <label htmlFor={id}>{label}</label>
      {rows ? (
        <Textarea id={id} rows={rows} value={value} disabled={disabled} aria-describedby={described} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <Input
          id={id}
          value={value}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={described}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
      <SecretHint id={`${id}-hint`} />
      {error && (
        <p id={`${id}-err`} className="text-(length:--text-caption) text-state-error">
          {error}
        </p>
      )}
    </div>
  );
}

/** The state of an agent as the host answered it (a word the Desktop does not know reads "không đọc được"). */
export function StateBadge({ state }: { state: string }) {
  const v = state === "available" ? "busy" : state === "paused" ? "waiting" : state === "terminated" || !knownState(state) ? "error" : "shell";
  return <Badge variant={v}>{stateWord(state, tr)}</Badge>;
}

/**
 * The line a part shows while it is not a list: reading, `forbidden` with its pointer, any other error with Thử lại (`role="alert"`). `old` and `off` show nothing: a part with
 * no cap has no tab. Children when `ready`.
 */
export function PartGate({
  phase,
  error,
  what,
  onRetry,
  children,
}: {
  phase: Phase;
  error: { message: string } | null;
  what: string;
  onRetry: () => void;
  children: React.ReactNode;
}) {
  if (phase === "loading")
    return (
      <p role="status" className={sub}>
        {tr("Đang đọc {what}…", { what })}
      </p>
    );
  if (phase === "forbidden" || phase === "error")
    return (
      <Alert variant="error" role="alert" className="grid gap-2 text-xs">
        <span className="text-state-error">
          {phase === "forbidden"
            ? `${error?.message ?? ""} ${tr("Hãy vào Cài đặt › Agent › {name} để nhận Desktop này.", { name: tr("Desktop được nhận") })}`
            : tr("Không đọc được {what}", { what })}
        </span>
        <span>
          <Button type="button" size="xs" variant="outline" onClick={onRetry}>
            <RefreshCw />
            {tr("Thử lại")}
          </Button>
        </span>
      </Alert>
    );
  if (phase !== "ready") return null;
  return <>{children}</>;
}

/** What an agent row says: its name and the host's state word; a disabled one says why as text (never only by dimming). */
function AgentLine({ c, held }: { c: AgentChoice; held: boolean }) {
  const w = teamWords(tr);
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      <span className="break-all">{c.name}</span>
      <StateBadge state={c.state} />
      {!c.enabled && <span className={sub}>{w.notReady}</span>}
      {c.enabled && held && c.state !== "available" && <span className={sub}>{w.held}</span>}
    </span>
  );
}

/** A group of agents to tick (members). */
export function AgentChecks({
  legend,
  choices,
  selected,
  held,
  disabled,
  onToggle,
  error,
}: {
  legend: string;
  choices: AgentChoice[];
  selected: string[];
  held: string[];
  disabled: boolean;
  onToggle: (id: string, on: boolean) => void;
  error?: string;
}) {
  return (
    <fieldset className="grid content-start gap-1.5 text-xs text-muted-foreground" disabled={disabled}>
      <legend className="mb-1">{legend}</legend>
      {choices.map((c) => (
        <Label key={c.id} className="text-xs leading-normal font-normal text-foreground">
          <Checkbox
            checked={selected.includes(c.id)}
            disabled={disabled || (!c.enabled && !selected.includes(c.id))}
            onCheckedChange={(on) => onToggle(c.id, on === true)}
          />
          <AgentLine c={c} held={held.includes(c.id)} />
        </Label>
      ))}
      {error && <p className="text-(length:--text-caption) text-state-error">{error}</p>}
    </fieldset>
  );
}

/** One agent to pick (the lead): a member that is not available is disabled with its reason, unless it is the one the record already has. */
export function AgentRadios({
  legend,
  choices,
  value,
  held,
  disabled,
  onChange,
  error,
}: {
  legend: string;
  choices: AgentChoice[];
  value: string;
  held: string[];
  disabled: boolean;
  onChange: (id: string) => void;
  error?: string;
}) {
  return (
    <fieldset className="grid content-start gap-1.5 text-xs text-muted-foreground" disabled={disabled}>
      <legend className="mb-1">{legend}</legend>
      <RadioGroup value={value} onValueChange={onChange} aria-label={legend} disabled={disabled}>
        {choices.map((c) => (
          <RadioCard key={c.id} className="items-center py-1.5 text-foreground">
            <RadioGroupItem value={c.id} disabled={disabled || !c.enabled} />
            <AgentLine c={c} held={held.includes(c.id)} />
          </RadioCard>
        ))}
      </RadioGroup>
      {choices.length === 0 && <p className={sub}>{tr("Chọn thành viên trước.")}</p>}
      {error && <p className="text-(length:--text-caption) text-state-error">{error}</p>}
    </fieldset>
  );
}
