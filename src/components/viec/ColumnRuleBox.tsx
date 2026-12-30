// "Quy tắc của cột": the box of one status of the picked repo (docs/v1-8-column-rules-spec.md 3.9, 12.10 F2). The owner writes the rule, approves it and reads its
// state and its latest refusal here. The host holds the rule; this box saves and approves it. The approval first turns off the old tracker timer of the repo
// (`retire`, a save of the Desktop's file) and only then sends the approval with the hash the box showed: a save that fails sends nothing (AC19).
import { useRef, useState } from "react";
import { TriangleAlert } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { PickSelect } from "@/components/PickSelect";
import { RunSettingsFields } from "@/components/RunSettingsFields";
import { focusBack } from "@/components/viec/ViecDialogs";
import {
  PROMPT_MAX,
  approveWhy,
  budgetOf,
  customPermsNote,
  formDirty,
  formOf,
  formProblems,
  problemText,
  promptBytes,
  refusalLine,
  ruleOf,
  savePayload,
  stateWord,
  voidSentence,
  type RuleForm,
  type RuleStatus,
} from "@/lib/columnRules";
import type { ColumnRulesApi } from "@/lib/useColumnRules";
import { tr } from "@/lib/i18n";
import { RetryCostLine } from "@/components/RetryCostLine";
import { asHostError } from "@/lib/viec";
import { LOCAL_HOST, settingsErrors } from "@/lib/workflows";
import { basename } from "@/lib/worktrees";
import { flowOptions, readable, unreadable } from "@/lib/framework";

type Step = "approve" | "delete" | null;

/** The lines every approval says (3.4, R1, D4 of the parent): what a run does, what the approval does not bind, and the older Desktop. */
export function ApproveLines({ repo, retiring, budget }: { repo: string; retiring: boolean; budget?: number }) {
  return (
    <>
      <span>
        {tr(
          "Mỗi lần bạn chuyển một Việc của repo {repo} vào cột của một quy tắc đã duyệt trên Desktop, host bắt đầu một lần chạy thật: sửa tệp và tốn tiền khi không ai xem.",
          {
            repo: basename(repo),
          },
        )}
      </span>
      <span>{tr("Giới hạn thời gian và chi phí áp dụng cho từng bước, không phải cả lần chạy: quy trình nhiều bước nhân giới hạn lên.")}</span>
      {budget !== undefined && <span>{tr("Quy tắc này có giới hạn chi phí {usd} USD mỗi bước.", { usd: budget })}</span>}
      <span>{tr("Nút dừng việc tự chạy làm lần chạy nối với Việc dừng ở ranh giới giai đoạn thay vì kết thúc nó.")}</span>
      <span>
        {tr("Tệp agent của repo mà role nhắc tới (.claude/agents) không nằm trong phần được duyệt. Lần chạy làm việc ngay trong thư mục chính của repo.")}
      </span>
      <span>{tr("Tệp skill của repo và của máy này (.claude/skills) cũng không nằm trong phần được duyệt: lần chạy đọc chúng như lúc nó chạy.")}</span>
      <span>{tr("Chỉ việc bạn tự chuyển trên Desktop mới bắt đầu quy tắc: đóng Việc từ điện thoại hay đổi trạng thái trên tracker thì không.")}</span>
      <span>{tr("Một Desktop bản cũ nối với host này vẫn có thể gõ sẵn chỉ dẫn vào tab bằng bộ đếm cũ của nó; host không thấy được máy đó.")}</span>
      {retiring && <span>{tr("ikeTerm tắt tự chạy của các cột ticket cũ của repo này trước, rồi mới gửi lệnh duyệt.")}</span>}
    </>
  );
}

type Props = {
  repo: string;
  status: RuleStatus;
  /** The column's name on this board. */
  name: string;
  api: ColumnRulesApi;
  /** The host is not ready: nothing is written. */
  off: boolean;
  /** Saves the Desktop's file with `auto` off on every old column of the repo; absent when none is on. Rejects with the save's error. */
  retire?: () => Promise<void>;
  onClose: () => void;
  returnTo?: HTMLElement | null;
};

export function ColumnRuleBox({ repo, status, name, api, off, retire, onClose, returnTo }: Props) {
  const rule = api.rules ? ruleOf(api.rules, status) : null;
  const [edits, setEdits] = useState<RuleForm | null>(null);
  const [step, setStep] = useState<Step>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // the hash the owner had in front of them when the confirm opened: the window's focus reloads the rules, and a hash that came after is one nobody looked at
  const [seenHash, setSeenHash] = useState<string | null>(null);
  const latestHash = useRef<string | null>(null);
  // assigned during render, so a continuation that resumes after an await (the save of the old columns) reads the hash of the latest render
  // eslint-disable-next-line react-hooks/refs
  latestHash.current = rule?.approvalHash ?? null;
  // the old auto columns of this repo were turned off by an approval that then did not go through
  const [retired, setRetired] = useState(false);
  const changed = step === "approve" && seenHash !== null && rule !== null && rule.approvalHash !== seenHash;
  const form = edits ?? formOf(rule);
  const change = (p: Partial<RuleForm>) => setEdits({ ...form, ...p });
  const dirty = formDirty(form, rule);
  const problems = formProblems(form, rule?.rule.limits?.maxBudgetUsd !== undefined);
  // until every old folder is mapped to its repo the box cannot know whether an old timer is on: the approval waits (AC19)
  const why = approveWhy(rule, dirty, tr) ?? (api.keysReady ? null : tr("Đang đọc cấu hình cột cũ…"));
  const ready = api.rules !== null;
  const flows = api.flows;
  // a saved rule may name a workflow this version cannot read: it stays in sight, off, and is neither saved nor approved
  const cannot = !!flows?.some((w) => w.id === form.workflow && unreadable(w));
  const stateLine = rule?.state === "void" ? voidSentence(rule.void, tr) : null;

  async function act(f: () => Promise<unknown>, after?: () => void) {
    setBusy(true);
    setError(null);
    try {
      await f();
      after?.();
    } catch (e) {
      setError(asHostError(e).message);
    } finally {
      setBusy(false);
      setStep(null);
    }
  }
  const save = () =>
    act(
      () => api.save(savePayload(form, repo, status, rule)),
      () => setEdits(null),
    );
  async function approve() {
    if (!rule || !api.keysReady || seenHash === null) return;
    const { id } = rule;
    const stale = () => {
      // the rule changed after the owner opened the confirm: nothing is sent; Duyệt again shows the rule as it is now
      setError(tr("Quy tắc đã đổi từ lúc bạn xem (có thể từ nơi khác). Chưa duyệt; hãy xem lại rồi duyệt."));
      setBusy(false);
      setStep(null);
    };
    if (rule.approvalHash !== seenHash) return stale();
    setBusy(true);
    setError(null);
    try {
      if (retire) {
        await retire();
        setRetired(true);
      }
    } catch (e) {
      // no approval is sent: the rule stays as it was and the next Duyệt repeats both
      setError(tr("Chưa duyệt được vì không lưu được cấu hình cột cũ: {error}", { error: e instanceof Error ? e.message : String(e) }));
      setBusy(false);
      setStep(null);
      return;
    }
    if (latestHash.current !== seenHash) return stale();
    await act(() => api.approve(id, seenHash));
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-xl" data-testid="viec-rule-box" {...focusBack(returnTo)}>
        <DialogHeader>
          <DialogTitle>{tr("Quy tắc của cột {name}", { name })}</DialogTitle>
          <DialogDescription>
            {tr(
              "Khi bạn chuyển một Việc của repo {repo} vào cột này trên Desktop, host bắt đầu quy trình dưới đây với chỉ dẫn của bạn và khóa của Việc. Host chỉ nhận khóa, không nhận chữ nào khác của Việc.",
              { repo: basename(repo) },
            )}
            {status === "doing" && " " + tr("Việc bạn vừa giao tay rồi chuyển vào Đang làm không chạy quy tắc: thẻ ghi lý do.")}
          </DialogDescription>
        </DialogHeader>

        {off && (
          <Alert variant="warning" data-testid="viec-rule-not-ready">
            <TriangleAlert />
            <AlertDescription>{tr("Host chưa sẵn sàng. Chưa ghi được gì cho tới khi host trả lời.")}</AlertDescription>
          </Alert>
        )}
        {api.error && (
          <p role="alert" data-testid="viec-rule-read-error" className="text-xs break-words text-state-error">
            {tr("Chưa đọc được quy tắc của cột: {error}", { error: api.error })}
          </p>
        )}
        {!ready && !api.error && <p className="text-xs text-muted-foreground">{tr("Đang đọc…")}</p>}

        {ready && (
          <div className="grid gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <Badge
                data-testid="viec-rule-state"
                variant={rule?.state === "armed" ? "busy" : rule?.state === "void" ? "error" : rule?.state === "stopped" ? "waiting" : "outline"}
              >
                {stateWord(rule, tr)}
              </Badge>
              {stateLine && <span className="text-state-error">{stateLine}</span>}
              {rule?.state === "stopped" && (
                <span className="text-muted-foreground">{tr("Host đang dừng việc tự chạy: quy tắc không bắt đầu gì cho tới khi bật lại.")}</span>
              )}
            </div>
            {rule?.refused && (
              <span data-testid="viec-rule-refused" className="text-state-waiting">
                {refusalLine(rule.refused.reason, tr)}
              </span>
            )}

            <div className="grid gap-1.5">
              <span className="font-semibold">{tr("Quy trình")}</span>
              <PickSelect
                label={tr("Quy trình")}
                value={form.workflow}
                onChange={(workflow) => change({ workflow })}
                disabled={busy}
                placeholder={flows === null ? tr("Đang đọc…") : tr("Chọn quy trình")}
                options={[
                  ...flowOptions(flows ?? [], form.workflow, tr("Chưa đọc được")),
                  ...(flows?.some((w) => w.id === form.workflow) || !form.workflow ? [] : [[form.workflow, form.workflow] as const]),
                ]}
              />
              {cannot && <span className="text-state-waiting">{tr("Phiên bản này chưa đọc được quy trình này: chọn một quy trình khác.")}</span>}
              {!cannot && !!flows?.length && readable(flows).length === 0 && (
                <span className="text-state-waiting">{tr("Phiên bản này chưa đọc được quy trình nào của host này.")}</span>
              )}
              {flows !== null && flows.length === 0 && <span className="text-state-waiting">{tr("Host này chưa có quy trình nào.")}</span>}
              {api.flowsError && <span className="text-state-error">{tr("Chưa đọc được danh sách quy trình của host.")}</span>}
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="rule-prompt">{tr("Chỉ dẫn của bạn")}</Label>
              <Textarea
                id="rule-prompt"
                size="sm"
                value={form.prompt}
                disabled={busy}
                aria-invalid={problems.includes("prompt_empty") || problems.includes("prompt_long")}
                onChange={(e) => change({ prompt: e.target.value })}
              />
              <span className="text-muted-foreground">
                {tr("Chỉ dẫn được gửi nguyên văn, kèm khóa của Việc. {used}/{max} byte", { used: promptBytes(form.prompt), max: PROMPT_MAX })}
              </span>
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="rule-per-hour">{tr("Số lần chạy tối đa mỗi giờ")}</Label>
              <Input
                id="rule-per-hour"
                data-testid="rule-per-hour"
                inputMode="numeric"
                className="w-24"
                value={form.perHour}
                disabled={busy}
                aria-invalid={problems.includes("per_hour")}
                onChange={(e) => change({ perHour: e.target.value })}
              />
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="rule-seconds">{tr("Giới hạn thời gian (giây, mỗi bước)")}</Label>
              <Input
                id="rule-seconds"
                data-testid="rule-seconds"
                inputMode="numeric"
                className="w-24"
                value={form.set.seconds}
                disabled={busy}
                aria-invalid={problems.includes("seconds") || problems.includes("settings")}
                onChange={(e) => change({ set: { ...form.set, seconds: e.target.value } })}
              />
            </div>

            {budgetOf(rule) !== undefined && (
              <span data-testid="rule-budget" className="text-muted-foreground">
                {tr("Giới hạn chi phí đã lưu: {usd} USD mỗi bước (chỉ đọc; host giữ nguyên khi bạn lưu).", { usd: budgetOf(rule)! })}
              </span>
            )}
            <RunSettingsFields
              set={form.set}
              change={(p) => change({ set: { ...form.set, ...p }, ...(p.level ? { keepPerms: false } : {}) })}
              errors={settingsErrors({ ...form.set, level: form.set.level || "read" })}
            />
            {customPermsNote(form, tr) && (
              <span data-testid="rule-custom-perms" className="text-state-waiting">
                {customPermsNote(form, tr)}
              </span>
            )}

            {problems.length > 0 && edits !== null && (
              <ul role="alert" data-testid="viec-rule-problems" className="grid gap-0.5 text-state-error">
                {problems.map((p) => (
                  <li key={p}>{problemText(p, tr)}</li>
                ))}
              </ul>
            )}
            {step === "approve" && (
              <Alert variant="warning" data-testid="viec-rule-confirm-note">
                <AlertDescription className="grid gap-1">
                  <b>{tr("Duyệt quy tắc của cột {name}?", { name })}</b>
                  <ApproveLines repo={repo} retiring={!!retire} budget={budgetOf(rule)} />
                  <RetryCostLine key={rule?.approvalHash} hostId={LOCAL_HOST} workflow={rule?.workflow ?? ""} seen={rule} />
                </AlertDescription>
              </Alert>
            )}
            {step === "delete" && (
              <Alert variant="warning" data-testid="viec-rule-delete-note">
                <AlertDescription className="grid gap-1">
                  <b>{tr("Xóa quy tắc của cột {name}?", { name })}</b>
                  <span>{tr("Quy tắc và việc duyệt của nó mất. Lần chạy đang chạy không bị dừng.")}</span>
                </AlertDescription>
              </Alert>
            )}
            {changed && (
              <span role="alert" data-testid="viec-rule-changed" className="text-state-error">
                {tr("Quy tắc đã đổi từ lúc bạn xem (có thể từ nơi khác). Chưa duyệt; hãy xem lại rồi duyệt.")}
              </span>
            )}
            {step === null && rule && why && <span className="text-muted-foreground">{why}</span>}
          </div>
        )}
        {retired && rule?.state !== "armed" && (
          <p data-testid="viec-rule-retired-note" className="text-xs text-state-waiting">
            {tr("Các cột ticket cũ của repo này đã được tắt tự chạy. Chưa có gì chạy cho repo này cho tới khi quy tắc được duyệt.")}
          </p>
        )}
        {error && (
          <p role="alert" data-testid="viec-rule-error" className="text-xs break-words text-state-error">
            {error}
          </p>
        )}

        <DialogFooter>
          {step === null ? (
            <>
              <Button variant="ghost" onClick={onClose} disabled={busy}>
                {tr("Đóng")}
              </Button>
              {ready && (
                <>
                  <Button
                    variant="ghost"
                    disabled={busy || off || !rule}
                    title={rule ? undefined : tr("Chưa có quy tắc để xóa.")}
                    data-testid="viec-rule-delete"
                    onClick={() => setStep("delete")}
                  >
                    {tr("Xóa")}
                  </Button>
                  <Button
                    variant="outline"
                    disabled={busy || off || !rule || rule.state === "waiting"}
                    title={rule?.state === "waiting" ? tr("Quy tắc chưa được duyệt.") : tr("Rút lại việc duyệt; bật lại là một lần duyệt mới.")}
                    data-testid="viec-rule-disable"
                    onClick={() => void act(() => api.disable(rule!.id))}
                  >
                    {tr("Tắt")}
                  </Button>
                  <Button
                    variant="outline"
                    disabled={busy || off || problems.length > 0 || !dirty || cannot}
                    data-testid="viec-rule-save"
                    onClick={() => void save()}
                  >
                    {tr("Lưu")}
                  </Button>
                  <Button
                    disabled={busy || off || why !== null || cannot}
                    title={why ?? undefined}
                    data-testid="viec-rule-approve"
                    onClick={() => (setSeenHash(rule?.approvalHash ?? null), setStep("approve"))}
                  >
                    {tr("Duyệt")}
                  </Button>
                </>
              )}
            </>
          ) : (
            <>
              <Button variant="ghost" disabled={busy} onClick={() => setStep(null)}>
                {tr("Quay lại")}
              </Button>
              {step === "approve" ? (
                <Button autoFocus disabled={busy || changed} data-testid="viec-rule-approve-confirm" onClick={() => void approve()}>
                  {tr("Xác nhận duyệt")}
                </Button>
              ) : (
                <Button
                  autoFocus
                  variant="destructive"
                  disabled={busy}
                  data-testid="viec-rule-delete-confirm"
                  onClick={() => void act(() => api.remove(rule!.id), onClose)}
                >
                  {tr("Xác nhận xóa")}
                </Button>
              )}
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
