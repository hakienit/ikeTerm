import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { fillTemplate, pathGet, ruleMatches, type GateAction, type GateRule } from "@/lib/gates";
import { tr } from "@/lib/i18n";
import { useDraft } from "@/components/settings/draftGuard";
import { confirmDialog } from "@/components/ConfirmHost";
import { Alert } from "@/components/ui/alert";

const MAX_ACTIONS = 3;
const newId = () => Math.random().toString(36).slice(2, 10);

type Draft = Omit<GateRule, "repo"> & { everyRepo: boolean };

const blank = (workflow: string): Draft => ({
  id: newId(),
  everyRepo: false,
  workflow,
  label: "",
  field: "status",
  equals: "",
  show: "",
  actions: [{ label: tr("Duyệt"), prompt: "" }],
});

/**
 * The gate rules of one workflow: which field of the run's result means a gate, its label, the line to quote, and up to
 * three buttons that prefill a prompt. A repo names its own fields, so ikeTerm guesses none. Saved in ikeTerm, never
 * in the repo.
 */
export function GateRules({
  repo,
  workflow,
  workflows,
  rules,
  onSave,
  onError,
}: {
  repo: string;
  workflow: string;
  /** The repo's workflows now: a rule of this repo naming another one lost its workflow (renamed or deleted). */
  workflows: string[];
  rules: GateRule[];
  onSave: (next: GateRule[]) => Promise<void>;
  onError: (m: string) => void;
}) {
  const mine = rules.filter((r) => r.workflow === workflow && (r.repo === repo || r.repo === null));
  const [draft, setDraft] = useState<Draft | null>(null);
  const [sample, setSample] = useState("");
  useDraft(draft !== null, draft?.label.trim() || tr("luật gate mới"));
  const patch = (p: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...p } : d));
  const setAction = (i: number, p: Partial<GateAction>) => draft && patch({ actions: draft.actions.map((a, j) => (j === i ? { ...a, ...p } : a)) });

  const parsed = useMemo(() => {
    if (!sample.trim()) return { value: undefined as unknown, error: null as string | null };
    try {
      return { value: JSON.parse(sample) as unknown, error: null };
    } catch {
      return { value: undefined, error: tr("Không phải JSON.") };
    }
  }, [sample]);
  const test = draft && parsed.value !== undefined ? ruleMatches({ ...draft, repo: null }, null, draft.workflow, parsed.value) : null;

  const orphans = rules.filter((r) => r.repo === repo && !workflows.includes(r.workflow));
  const unnamed = draft
    ? draft.actions.flatMap((a, i) => (a.label.trim() === "" && a.prompt.trim() !== "" ? [tr("Nút {n} chưa có tên.", { n: i + 1 })] : []))
    : [];
  const valid = !!draft && draft.label.trim() !== "" && draft.field.trim() !== "" && draft.equals.trim() !== "" && unnamed.length === 0;
  /** Was every repo's rule when it was saved: unticking it then drops the rule from the other repos. */
  const savedEvery = !!draft && rules.some((r) => r.id === draft.id && r.repo === null);
  const setEvery = async (on: boolean) => {
    if (!on && savedEvery) {
      const ok = await confirmDialog(
        tr("Luật này sẽ chỉ còn cho repo {repo}; các repo khác không còn luật này. Tiếp tục?", { repo: repo.split("/").pop() ?? repo }),
        {
          title: tr("Luật gate của repo"),
          kind: "warning",
        },
      ).catch(() => false);
      if (!ok) return;
    }
    patch({ everyRepo: on });
  };
  async function save() {
    if (!draft || !valid) return;
    const { everyRepo, ...rest } = draft;
    const rule: GateRule = {
      ...rest,
      repo: everyRepo ? null : repo,
      label: rest.label.trim(),
      field: rest.field.trim(),
      equals: rest.equals.trim(),
      show: rest.show.trim(),
      actions: rest.actions.filter((a) => a.label.trim() !== "").slice(0, MAX_ACTIONS),
    };
    try {
      await onSave(rules.some((r) => r.id === rule.id) ? rules.map((r) => (r.id === rule.id ? rule : r)) : [...rules, rule]);
      setDraft(null);
      setSample("");
    } catch (e) {
      onError(String(e));
    }
  }
  const remove = async (r: GateRule) => {
    const ok = await confirmDialog(
      r.repo === null
        ? tr("Xoá luật {name}? Luật này áp dụng cho mọi repo: xoá ở đây là xoá ở mọi repo.", { name: r.label })
        : tr("Xoá luật {name}?", { name: r.label }),
      { title: tr("Luật gate của repo"), kind: "warning", okLabel: tr("Xoá"), cancelLabel: tr("Hủy") },
    ).catch(() => false);
    if (ok) void onSave(rules.filter((x) => x.id !== r.id)).catch((e) => onError(String(e)));
  };
  const attach = (r: GateRule) => void onSave(rules.map((x) => (x.id === r.id ? { ...x, workflow } : x))).catch((e) => onError(String(e)));

  return (
    <section aria-label={tr("Luật gate của repo")} className="flex flex-col gap-2.5 border-t pt-3">
      <h4 className="text-(length:--text-compact) font-semibold">
        {tr("Luật gate của repo")} <span className="font-normal text-muted-foreground">· {tr("lưu trong ikeTerm, không ghi vào repo")}</span>
      </h4>
      {mine.length === 0 && !draft && (
        <p className="text-xs text-muted-foreground">{tr("Chưa có luật: run xong chỉ hiện Xong. Tên trường do repo tự đặt, ikeTerm không đoán.")}</p>
      )}
      {mine.map((r) => (
        <Card tone="inset" key={r.id} className="rounded-lg px-3 py-2 text-xs">
          <div className="flex items-center gap-2">
            <b className="text-(length:--text-compact)">{r.label}</b>
            {r.repo === null && (
              <Badge variant="secondary" className="bg-muted px-2 py-0.5 text-(length:--text-caption) text-muted-foreground">
                {tr("mọi repo")}
              </Badge>
            )}
            <span className="flex-1" />
            <Button
              size="xs"
              variant="ghost"
              onClick={() => {
                const { repo: scope, ...rest } = r;
                setDraft({ ...rest, everyRepo: scope === null });
              }}
            >
              {tr("Sửa")}
            </Button>
            <Button size="xs" variant="ghost" aria-label={tr("Xoá luật {name}", { name: r.label })} onClick={() => void remove(r)}>
              {tr("Xoá")}
            </Button>
          </div>
          <div className="text-muted-foreground">
            {tr("Khi")} <code className="font-mono">{r.field}</code> = <code className="font-mono">{r.equals}</code>
            {r.show && (
              <>
                {" "}
                · {tr("hiện")} <code className="font-mono">{r.show}</code>
              </>
            )}
            {r.actions.length > 0 && <> · {r.actions.map((a) => a.label).join(", ")}</>}
          </div>
        </Card>
      ))}
      {orphans.length > 0 && (
        <div role="group" aria-label={tr("Luật của quy trình không còn")} className="grid gap-1.5 rounded-lg border border-state-waiting/40 p-2 text-xs">
          <span className="text-state-waiting">{tr("Luật của quy trình không còn trong repo (đã đổi tên hoặc xoá):")}</span>
          {orphans.map((r) => (
            <div key={r.id} className="flex flex-wrap items-center gap-2">
              <b>{r.label}</b>
              <code className="font-mono text-muted-foreground">{r.workflow}</code>
              <span className="flex-1" />
              <Button size="xs" variant="outline" onClick={() => attach(r)}>
                {tr("Gắn vào {workflow}", { workflow })}
              </Button>
              <Button size="xs" variant="ghost" aria-label={tr("Xoá luật {name}", { name: r.label })} onClick={() => void remove(r)}>
                {tr("Xoá")}
              </Button>
            </div>
          ))}
        </div>
      )}
      {!draft && (
        <div>
          <Button size="sm" variant="outline" onClick={() => setDraft(blank(workflow))}>
            {tr("+ Thêm luật")}
          </Button>
        </div>
      )}
      {draft && (
        <Card tone="inset" className="grid gap-3 rounded-lg p-3">
          <div className="grid grid-cols-2 gap-3 max-sm:grid-cols-1">
            <label className="grid gap-1 text-xs text-muted-foreground">
              {tr("Nhãn hiện trên thẻ")}
              <Input value={draft.label} onChange={(e) => patch({ label: e.target.value })} placeholder={tr("Chờ duyệt kế hoạch")} />
            </label>
            <label className="grid gap-1 text-xs text-muted-foreground">
              {tr("Hiện dòng này của kết quả (tuỳ chọn)")}
              <Input className="font-mono" value={draft.show} onChange={(e) => patch({ show: e.target.value })} placeholder="plan.summary" />
            </label>
            <label className="grid gap-1 text-xs text-muted-foreground">
              {tr("Khi trường của kết quả")}
              <Input className="font-mono" value={draft.field} onChange={(e) => patch({ field: e.target.value })} />
            </label>
            <label className="grid gap-1 text-xs text-muted-foreground">
              {tr("bằng")}
              <Input className="font-mono" value={draft.equals} onChange={(e) => patch({ equals: e.target.value })} placeholder="GATE1" />
            </label>
          </div>
          <div className="grid gap-2">
            <span className="text-xs text-muted-foreground">
              {tr("Nút chạy tiếp (tối đa {max}). Prompt điền vào ô nhập, bạn sửa rồi Enter. Biến: {vars}", {
                max: MAX_ACTIONS,
                vars: `{{workflow}} {{runId}} {{result.${tr("đường.dẫn")}}}`,
              })}
            </span>
            {draft.actions.map((a, i) => (
              <Card key={i} className="grid gap-1.5 rounded-lg p-2">
                <div className="flex items-center gap-2">
                  <Input
                    className="w-40"
                    aria-label={tr("Tên nút {n}", { n: i + 1 })}
                    value={a.label}
                    onChange={(e) => setAction(i, { label: e.target.value })}
                  />
                  <Button type="button" size="xs" variant="ghost" onClick={() => patch({ actions: draft.actions.filter((_, j) => j !== i) })}>
                    {tr("Bỏ nút")}
                  </Button>
                </div>
                <Textarea
                  rows={2}
                  aria-label={tr("Prompt của nút {n}", { n: i + 1 })}
                  value={a.prompt}
                  onChange={(e) => setAction(i, { prompt: e.target.value })}
                />
              </Card>
            ))}
            {draft.actions.length < MAX_ACTIONS && (
              <div>
                <Button type="button" size="xs" variant="outline" onClick={() => patch({ actions: [...draft.actions, { label: "", prompt: "" }] })}>
                  {tr("+ Thêm nút")}
                </Button>
              </div>
            )}
          </div>
          <label className="flex items-center gap-2 text-xs">
            <Checkbox checked={draft.everyRepo} onCheckedChange={(v) => void setEvery(v === true)} />
            {tr("Áp dụng cho mọi repo có quy trình cùng tên")}
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">
            {tr("Thử với kết quả mẫu: dán .result (JSON) của một run đã xong")}
            <Textarea rows={3} className="font-mono" aria-label={tr("Kết quả mẫu")} value={sample} onChange={(e) => setSample(e.target.value)} />
          </label>
          {parsed.error && <p className="text-xs text-state-error">{parsed.error}</p>}
          {test !== null && (
            <Card tone="dashed" role="status" className="rounded-lg px-2.5 py-2 text-xs">
              {test ? (
                <>
                  <b className="text-state-busy">✓ {tr("Khớp")}</b>
                  {draft.show && (
                    <>
                      {" "}
                      · {tr("hiện")}: “{String(fillTemplate(`{{result.${draft.show}}}`, { runId: "", workflow: draft.workflow, result: parsed.value }))}”
                    </>
                  )}
                  {draft.actions[0]?.prompt && (
                    <div className="mt-1 text-muted-foreground">
                      {tr("Prompt của nút đầu")}: {fillTemplate(draft.actions[0].prompt, { runId: "wf_mẫu", workflow: draft.workflow, result: parsed.value })}
                    </div>
                  )}
                </>
              ) : (
                <>
                  <b className="text-state-error">✕ {tr("Không khớp")}</b> · <code className="font-mono">{draft.field}</code> ={" "}
                  {JSON.stringify(pathGet(parsed.value, draft.field) ?? null)}
                </>
              )}
            </Card>
          )}
          {unnamed.length > 0 && (
            <Alert variant="error" role="alert" className="text-xs text-state-error">
              {unnamed.join(" ")}
            </Alert>
          )}
          <div className="flex gap-2">
            <Button type="button" size="sm" disabled={!valid} onClick={() => void save()}>
              {tr("Lưu luật")}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => (setDraft(null), setSample(""))}>
              {tr("Hủy")}
            </Button>
          </div>
        </Card>
      )}
    </section>
  );
}
