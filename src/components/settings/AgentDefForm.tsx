import { useEffect, useId, useState } from "react";
import { ChevronDown, Plus, X } from "lucide-react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { PickSelect } from "@/components/PickSelect";
import { confirmDialog } from "@/components/ConfirmHost";
import { useDraft } from "@/components/settings/draftGuard";
import {
  RUN_MODES,
  changedPaths,
  draftDirty,
  draftErrors,
  draftOf,
  fieldLabel,
  formOf,
  groups,
  noticeText,
  notice,
  readEffect,
  saveArgs,
  type AgentDef,
  type AgentField,
  type Draft,
  type NumberPath,
} from "@/lib/agentDefs";
import { tr } from "@/lib/i18n";
import type { AgentDefsApi } from "@/lib/useAgentDefs";

/** The notice under every text control of the editor (AC209): a hint, never the label, so the label text stays as a test finds it. */
export function SecretHint({ id }: { id: string }) {
  return (
    <p id={id} className="text-(length:--text-caption) text-muted-foreground">
      {tr("Đừng dán khóa API, mật khẩu hay token vào đây.")}
    </p>
  );
}

const sub = "text-(length:--text-caption) text-muted-foreground";

/** One text control: its label, the secret hint, an optional second hint and an error, all outside the `<label>` and tied by `aria-describedby`. */
function Box({
  id,
  label,
  value,
  onChange,
  disabled,
  rows,
  inputMode,
  extra,
  error,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  disabled: boolean;
  rows?: number;
  inputMode?: "numeric" | "decimal";
  extra?: string;
  error?: string;
}) {
  const described = [`${id}-hint`, extra ? `${id}-more` : "", error ? `${id}-err` : ""].filter(Boolean).join(" ");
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
          inputMode={inputMode}
          aria-invalid={error ? true : undefined}
          aria-describedby={described}
          onChange={(e) => onChange(e.target.value)}
        />
      )}
      <SecretHint id={`${id}-hint`} />
      {extra && (
        <p id={`${id}-more`} className={sub}>
          {extra}
        </p>
      )}
      {error && (
        <p id={`${id}-err`} className="text-(length:--text-caption) text-state-error">
          {error}
        </p>
      )}
    </div>
  );
}

type St = { draft: Draft; base: AgentDef | null; pending: AgentDef | null; gen: number };

/**
 * The form of one definition (22.4). It shows what the owner typed, never a copy of the host's limits: a save or a Hủy makes it the host's answer, and a
 * read while it holds unsaved changes either keeps the typed values or, when the content changed elsewhere, names the fields and waits for the owner's pick.
 */
export function AgentDefForm({
  roleId,
  roleName,
  def,
  fields,
  disabled,
  api,
  onDirty,
  onCancelNew,
}: {
  roleId: string;
  roleName: string;
  /** The last answer for this Role; `null` is a new definition (Q27 a: the runtime filled in, the rest empty). */
  def: AgentDef | null;
  fields: AgentField[];
  /** An ended record, or a state this Desktop does not know: every control is disabled and there is no Save. */
  disabled: boolean;
  api: AgentDefsApi;
  onDirty: (dirty: boolean) => void;
  /** Hủy on a form that was never saved: back to the "Tạo định nghĩa" offer. */
  onCancelNew: () => void;
}) {
  const uid = useId();
  const [st, setSt] = useState<St>(() => ({ draft: draftOf(def), base: def, pending: null, gen: 0 }));
  const [seen, setSeen] = useState(def);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // a read landed (the answer is a new object each time): decide what it does to the form (decision 8, AC221). Not while this form's own save is going:
  // the re-read lands before the save's answer does, and the answer is what the form must become.
  if (def !== seen && !busy) {
    setSeen(def);
    const eff = readEffect(draftDirty(st.draft, st.base), st.base, def);
    setSt(
      eff === "adopt"
        ? { draft: draftOf(def), base: def, pending: null, gen: st.gen + 1 }
        : eff === "keep"
          ? { ...st, base: def, pending: null }
          : { ...st, pending: def },
    );
  }
  const { draft, base, pending, gen } = st;
  const form = formOf(draft);
  const errors = draftErrors(draft, tr);
  const dirty = draftDirty(draft, base);
  const lock = disabled || busy || api.busy;
  // saved and untouched: Save and Hủy wait, and the line beside them says why
  const clean = !dirty && base !== null;
  const n = disabled ? null : notice(base, form);
  /** The form becomes a record. An answer applied (a read, a save) also collapses "Chưa dùng" (AC191); Hủy and "Dùng bản trên host" leave it as the owner has it. */
  const adopt = (a: AgentDef | null, answered = true) => {
    setSt((s) => ({ draft: draftOf(a), base: a, pending: null, gen: s.gen + (answered ? 1 : 0) }));
    setProblem(null);
  };
  useDraft(dirty && !disabled, tr("định nghĩa của {name}", { name: roleName || roleId }));
  useEffect(() => {
    onDirty(dirty && !disabled);
    return () => onDirty(false);
  }, [dirty, disabled, onDirty]);

  const set = (p: Partial<Draft>) => setSt((s) => ({ ...s, draft: { ...s.draft, ...p } }));
  const setNotes = (p: Partial<Draft["notes"]>) => setSt((s) => ({ ...s, draft: { ...s.draft, notes: { ...s.draft.notes, ...p } } }));
  const id = (p: string) => `${uid}-${p}`;
  const label = (p: string) => fieldLabel(p, tr) ?? p;
  const err = (p: NumberPath) => errors[p];

  const save = async () => {
    if (lock || pending || Object.keys(errors).length > 0) return;
    const at = base;
    const n0 = notice(at, form);
    setBusy(true);
    try {
      if (n0) {
        const ok = await confirmDialog(noticeText(n0, tr), {
          title: tr("Định nghĩa agent"),
          kind: "warning",
          okLabel: tr("Lưu định nghĩa"),
          cancelLabel: tr("Hủy"),
        }).catch(() => false);
        if (!ok) return;
      }
      setProblem(null);
      const r = await api.save(saveArgs(roleId, at, form));
      if (r.agent) adopt(r.agent);
      else if (r.error) setProblem(r.error);
    } finally {
      setBusy(false);
    }
  };

  const control = (path: string) => {
    switch (path) {
      case "runtime":
        return <Box key={path} id={id(path)} label={label(path)} value={draft.runtime} disabled={lock} onChange={(runtime) => set({ runtime })} />;
      case "ceiling.modes":
        return (
          <fieldset key={path} className="grid content-start gap-1 text-xs text-muted-foreground" disabled={lock}>
            <legend className="mb-1">{label(path)}</legend>
            <div className="flex flex-wrap gap-3">
              {RUN_MODES.map((m) => (
                <label key={m} className="flex items-center gap-1.5 text-foreground">
                  <Checkbox
                    checked={draft.modes.includes(m)}
                    disabled={lock}
                    onCheckedChange={(on) => set({ modes: on === true ? [...draft.modes, m] : draft.modes.filter((x) => x !== m) })}
                  />
                  {m}
                </label>
              ))}
            </div>
          </fieldset>
        );
      case "ceiling.model":
        return <Box key={path} id={id(path)} label={label(path)} value={draft.model} disabled={lock} onChange={(model) => set({ model })} />;
      case "ceiling.permissionModes":
      case "ceiling.allow":
      case "ceiling.deny": {
        const k = path === "ceiling.allow" ? "allow" : path === "ceiling.deny" ? "deny" : "permissionModes";
        return (
          <Box
            key={path}
            id={id(path)}
            label={label(path)}
            rows={3}
            value={draft[k]}
            disabled={lock}
            extra={tr("Mỗi dòng một từ.")}
            onChange={(v) => set({ [k]: v })}
          />
        );
      }
      case "budget.maxTurns":
      case "budget.maxBudgetUsd":
      case "budget.maxSeconds": {
        const k = path === "budget.maxTurns" ? "maxTurns" : path === "budget.maxSeconds" ? "maxSeconds" : "maxBudgetUsd";
        return (
          <Box
            key={path}
            id={id(path)}
            label={label(path)}
            value={draft[k]}
            disabled={lock}
            inputMode={path === "budget.maxBudgetUsd" ? "decimal" : "numeric"}
            extra={tr("Để trống là không đặt trần. Tính cho mỗi lần chạy.")}
            error={err(path)}
            onChange={(v) => set({ [k]: v })}
          />
        );
      }
      case "notes.systemPrompt":
      case "notes.memory":
      case "notes.delegation":
      case "notes.outputContract":
      case "notes.evaluation": {
        const k = path.slice("notes.".length) as "systemPrompt" | "memory" | "delegation" | "outputContract" | "evaluation";
        return <Box key={path} id={id(path)} label={label(path)} rows={3} value={draft.notes[k]} disabled={lock} onChange={(v) => setNotes({ [k]: v })} />;
      }
      case "notes.rules":
        return (
          <fieldset key={path} className="grid content-start gap-1.5 text-xs text-muted-foreground" disabled={lock}>
            <legend className="mb-1">{label(path)}</legend>
            {draft.notes.rules.map((r, i) => (
              <div key={i} className="grid grid-cols-[8rem_1fr_auto] items-start gap-2">
                <PickSelect
                  label={tr("Phạm vi mục {n}", { n: i + 1 })}
                  value={r.scope}
                  disabled={lock}
                  options={[
                    ["iketerm", "ikeTerm"],
                    ["global", "global"],
                  ]}
                  onChange={(scope) => setNotes({ rules: draft.notes.rules.map((x, j) => (j === i ? { ...x, scope } : x)) })}
                />
                <div className="grid gap-1">
                  <Input
                    aria-label={tr("Mục quy tắc {n}", { n: i + 1 })}
                    aria-describedby={id(`rule${i}-hint`)}
                    value={r.name}
                    disabled={lock}
                    onChange={(e) => setNotes({ rules: draft.notes.rules.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)) })}
                  />
                  <SecretHint id={id(`rule${i}-hint`)} />
                </div>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  disabled={lock}
                  aria-label={tr("Bỏ mục quy tắc {n}", { n: i + 1 })}
                  onClick={() => setNotes({ rules: draft.notes.rules.filter((_, j) => j !== i) })}
                >
                  <X />
                </Button>
              </div>
            ))}
            <div>
              <Button
                type="button"
                size="xs"
                variant="outline"
                disabled={lock}
                onClick={() => setNotes({ rules: [...draft.notes.rules, { scope: "iketerm", name: "" }] })}
              >
                <Plus />
                {tr("Thêm mục quy tắc")}
              </Button>
            </div>
          </fieldset>
        );
      default:
        // a path the host lists and this Desktop has no label for: shown by its path, read-only, in the group of its flag (D82)
        return (
          <p key={path} className="font-mono text-xs text-muted-foreground">
            {path}
          </p>
        );
    }
  };

  const g = groups(fields, tr);
  return (
    <div className="grid gap-3">
      {pending && (
        <Alert variant="warning" role="status" className="grid gap-2 text-xs">
          <span>{`${tr("Định nghĩa đã đổi ở nơi khác:")} ${changedPaths(base, pending).map(label).join(", ")}`}</span>
          <span className="flex flex-wrap gap-2">
            <Button type="button" size="xs" variant="outline" onClick={() => adopt(pending, false)}>
              {tr("Dùng bản trên host")}
            </Button>
            <Button type="button" size="xs" variant="outline" onClick={() => setSt((s) => ({ ...s, base: s.pending, pending: null }))}>
              {tr("Giữ bản của tôi")}
            </Button>
          </span>
        </Alert>
      )}
      <div className="grid gap-3">
        <h5 className="text-xs font-semibold text-muted-foreground">{tr("Trần quyền và ngân sách")}</h5>
        {n && (
          <Alert variant="warning" role="status" className="text-xs">
            {noticeText(n, tr)}
          </Alert>
        )}
        <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">{g.bound.map((f) => control(f.path))}</div>
      </div>
      <Collapsible key={gen} className="grid gap-1.5">
        <CollapsibleTrigger asChild>
          <Button type="button" size="xs" variant="ghost" className="w-fit">
            <ChevronDown />
            {tr("Chưa dùng")}
          </Button>
        </CollapsibleTrigger>
        <CollapsibleContent>
          <p className={sub}>{tr("Lưu sẵn cho bước sau. Host chưa đọc, chưa giới hạn gì.")}</p>
          <div className="grid gap-3 pt-1.5">{g.unused.map((f) => control(f.path))}</div>
        </CollapsibleContent>
      </Collapsible>
      {!disabled && (
        <div className="grid gap-2">
          {problem && (
            <Alert variant="error" role="alert" className="text-xs text-state-error">
              {problem}
            </Alert>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" disabled={lock || !!pending || Object.keys(errors).length > 0 || clean} onClick={() => void save()}>
              {tr("Lưu định nghĩa")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={busy || (clean && !pending)}
              onClick={() => (base === null ? onCancelNew() : adopt(pending ?? base, false))}
            >
              {tr("Hủy sửa định nghĩa")}
            </Button>
            {Object.keys(errors).length > 0 && <span className={sub}>{tr("Có ô nhập chưa hợp lệ.")}</span>}
            {pending && <span className={sub}>{tr("Chọn một trong hai nút ở trên trước.")}</span>}
            {clean && !pending && Object.keys(errors).length === 0 && <span className={sub}>{tr("Chưa có thay đổi để lưu.")}</span>}
          </div>
        </div>
      )}
    </div>
  );
}
