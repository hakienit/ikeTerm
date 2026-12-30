// "Chuyển bộ cột cũ": the one conversion per repo of its old ticket columns (docs/v1-8-column-rules-spec.md 3.6, 3.10, AC23). It opens only on the owner's action,
// lists each old column with what happens to it, and asks the template, the permissions, the limits and the hourly count of each candidate rule: none is guessed.
// Confirming saves each candidate rule, then writes the converted set and `auto` off in ONE save of the Desktop's file, then approves the rules. A refused
// rule save stops before the file; a file save that fails sends no approval. Closing writes nothing.
import { useRef, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";
import { PickSelect } from "@/components/PickSelect";
import { RunSettingsFields } from "@/components/RunSettingsFields";
import { ApproveLines } from "@/components/viec/ColumnRuleBox";
import { focusBack } from "@/components/viec/ViecDialogs";
import {
  PROMPT_MAX,
  RULE_STATUSES,
  budgetOf,
  candidateForm,
  candidateProblems,
  candidateReady,
  convertRules,
  droppedText,
  problemText,
  promptBytes,
  retireBoards,
  ruleLineText,
  statusClash,
  ruleOf,
  savePayload,
  type CandidateForm,
  type RuleStatus,
} from "@/lib/columnRules";
import type { ColumnRulesApi } from "@/lib/useColumnRules";
import type { Framework } from "@/lib/framework";
import { tr } from "@/lib/i18n";
import { STATUS_WORD, asHostError } from "@/lib/viec";
import { convLineText, convertColumns, withSet } from "@/lib/viecColumns";
import { LOCAL_HOST, settingsErrors } from "@/lib/workflows";
import { RetryCostLine } from "@/components/RetryCostLine";
import { basename } from "@/lib/worktrees";
import { readable, unreadable } from "@/lib/framework";

type Props = {
  repo: string;
  api: ColumnRulesApi;
  off: boolean;
  saveFramework: (change: (fw: Framework) => Framework) => Promise<void>;
  onClose: () => void;
  returnTo?: HTMLElement | null;
};

export function ColumnRulesConvert(props: Props) {
  const { repo, api, onClose, returnTo } = props;
  // the old columns are read once, when the dialog opens: the file save of a half-done confirm turns `auto` off, and a retry must still list the candidates
  return api.flows === null || !api.keysReady ? (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-xl" {...focusBack(returnTo)}>
        <DialogHeader>
          <DialogTitle>{tr("Chuyển bộ cột cũ của repo {name}", { name: basename(repo) })}</DialogTitle>
          <DialogDescription>{api.flowsError ? tr("Chưa đọc được danh sách quy trình của host. Đóng rồi thử lại.") : tr("Đang đọc…")}</DialogDescription>
        </DialogHeader>
      </DialogContent>
    </Dialog>
  ) : (
    <Inner {...props} />
  );
}

function Inner({ repo, api, off, saveFramework, onClose, returnTo }: Props) {
  const [snap] = useState(() => {
    const cols = convertColumns(api.old);
    const flows = api.flows ?? [];
    const rules = convertRules(
      api.old,
      readable(flows).map((w) => w.id),
      flows.filter(unreadable).map((w) => w.id),
    );
    return { old: api.old, keys: api.keys, set: cols.set, colLines: cols.lines, ...rules };
  });
  const [cs, setCs] = useState<CandidateForm[]>(() => snap.candidates.map(candidateForm));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const made = useRef<Record<string, string>>({}); // the rule each status got on an earlier try of this confirm: a retry updates it, never makes a second
  const ready = candidateReady(cs);
  const clash = statusClash(cs);
  const change = (i: number, f: (c: CandidateForm) => CandidateForm) => setCs((all) => all.map((c, j) => (j === i ? f(c) : c)));
  const status = (s: string) => tr(STATUS_WORD[s as keyof typeof STATUS_WORD]);

  async function confirm() {
    setBusy(true);
    setError(null);
    const approvals: { id: string; hash: string }[] = [];
    try {
      // 1. each candidate rule is saved (the host refuses a second rule of one status, so an existing one is updated by its id)
      for (const c of cs) {
        if (c.status === "") continue;
        const st: RuleStatus = c.status;
        const existing = ruleOf(api.rules ?? [], st);
        const id = made.current[st] ?? existing?.id ?? "";
        const saved = await api.save(savePayload(c.form, repo, st, id ? { id, rule: existing?.rule } : null));
        made.current[st] = saved.id;
        approvals.push({ id: saved.id, hash: saved.approvalHash });
      }
    } catch (e) {
      setError(asHostError(e).message);
      setBusy(false);
      return;
    }
    try {
      // 2. the converted set and `auto` off in one save of the file
      await saveFramework((fw) => ({
        ...fw,
        viecColumns: withSet(fw.viecColumns, repo, snap.set),
        boards: Object.fromEntries(Object.entries(fw.boards ?? {}).map(([k, cols]) => [k, snap.keys.includes(k) ? retireBoards(cols) : cols])),
      }));
    } catch (e) {
      setError(tr("Chưa duyệt được vì không lưu được cấu hình cột: {error}", { error: e instanceof Error ? e.message : String(e) }));
      setBusy(false);
      return;
    }
    try {
      // 3. the approvals, each with the hash its save answered
      for (const a of approvals) await api.approve(a.id, a.hash);
      onClose();
    } catch (e) {
      setError(asHostError(e).message);
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent showCloseButton={false} className="max-h-[92vh] overflow-y-auto sm:max-w-2xl" data-testid="viec-convert-dialog" {...focusBack(returnTo)}>
        <DialogHeader>
          <DialogTitle>{tr("Chuyển bộ cột cũ của repo {name}", { name: basename(repo) })}</DialogTitle>
          <DialogDescription>
            {tr("Mỗi cột cũ được xử lý một lần, bạn xem từng cột trước khi xác nhận. Tracker không còn tự khởi chạy việc nào.")}
          </DialogDescription>
        </DialogHeader>
        {off && (
          <Alert variant="warning">
            <AlertDescription>{tr("Host chưa sẵn sàng. Chưa ghi được gì cho tới khi host trả lời.")}</AlertDescription>
          </Alert>
        )}
        <div className="grid gap-3 text-xs">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>{tr("Cột cũ")}</TableHead>
                <TableHead>{tr("Điều xảy ra")}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {snap.colLines.map((l, i) => (
                <TableRow key={`${l.code}-${i}`}>
                  <TableCell className="align-top font-medium break-words whitespace-normal">{l.name}</TableCell>
                  <TableCell className="text-muted-foreground break-words whitespace-normal">{convLineText(l, tr)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>

          {snap.lines.length > 0 && (
            <div className="grid gap-2">
              <span className="font-semibold">{tr("Tự chạy theo tracker")}</span>
              {snap.lines.map((l) => {
                const ci = snap.candidates.findIndex((c) => c.index === l.index);
                const c = ci >= 0 ? cs[ci] : null;
                const probs = c ? candidateProblems(c) : [];
                return (
                  <Card key={l.index} size="default" as="section" aria-label={tr("Quy tắc từ cột {name}", { name: l.name })} className="grid gap-2">
                    <span className="break-words">
                      <b>{l.name}</b> · <span className="text-muted-foreground">{ruleLineText(l, tr)}</span>
                    </span>
                    <ul className="list-disc pl-4 text-muted-foreground">
                      {l.dropped.map((d) => (
                        <li key={d}>{droppedText(d, tr)}</li>
                      ))}
                    </ul>
                    {c && (
                      <div className="grid gap-2.5">
                        {snap.candidates[ci].status === null && (
                          <div className="grid gap-1">
                            <span className="font-semibold">{tr("Trạng thái của quy tắc")}</span>
                            <PickSelect
                              label={tr("Trạng thái của quy tắc từ cột {name}", { name: l.name })}
                              value={c.status}
                              onChange={(v) => change(ci, (x) => ({ ...x, status: v as RuleStatus | "" }))}
                              options={[["", tr("Bỏ qua cột này")] as const, ...RULE_STATUSES.map((s) => [s, status(s)] as const)]}
                            />
                          </div>
                        )}
                        {c.status !== "" && (
                          <>
                            <div className="grid gap-1.5">
                              <Label htmlFor={`conv-prompt-${l.index}`}>{tr("Chỉ dẫn của bạn")}</Label>
                              <Textarea
                                id={`conv-prompt-${l.index}`}
                                size="sm"
                                value={c.form.prompt}
                                disabled={busy}
                                onChange={(e) => change(ci, (x) => ({ ...x, form: { ...x.form, prompt: e.target.value } }))}
                              />
                              <span className="text-muted-foreground">
                                {tr("Chỉ dẫn được gửi nguyên văn, kèm khóa của Việc. {used}/{max} byte", { used: promptBytes(c.form.prompt), max: PROMPT_MAX })}
                              </span>
                            </div>
                            <div className="grid gap-1.5">
                              <Label htmlFor={`conv-per-hour-${l.index}`}>{tr("Số lần chạy tối đa mỗi giờ")}</Label>
                              <Input
                                id={`conv-per-hour-${l.index}`}
                                data-testid={`conv-per-hour-${l.index}`}
                                inputMode="numeric"
                                className="w-24"
                                value={c.form.perHour}
                                disabled={busy}
                                onChange={(e) => change(ci, (x) => ({ ...x, form: { ...x.form, perHour: e.target.value } }))}
                              />
                            </div>
                            <div className="grid gap-1.5">
                              <Label htmlFor={`conv-seconds-${l.index}`}>{tr("Giới hạn thời gian (giây, mỗi bước)")}</Label>
                              <Input
                                id={`conv-seconds-${l.index}`}
                                data-testid={`conv-seconds-${l.index}`}
                                inputMode="numeric"
                                className="w-24"
                                value={c.form.set.seconds}
                                disabled={busy}
                                onChange={(e) => change(ci, (x) => ({ ...x, form: { ...x.form, set: { ...x.form.set, seconds: e.target.value } } }))}
                              />
                            </div>
                            <RunSettingsFields
                              set={c.form.set}
                              change={(p) => change(ci, (x) => ({ ...x, form: { ...x.form, set: { ...x.form.set, ...p } } }))}
                              errors={settingsErrors({ ...c.form.set, level: c.form.set.level || "read" })}
                            />
                            {clash[ci] && (
                              <p className="text-state-error">
                                {tr("Một cột khác trong lần chuyển này đã có trạng thái này. Chọn trạng thái khác hoặc bỏ qua cột này.")}
                              </p>
                            )}
                            {probs.length > 0 && (
                              <ul className="grid gap-0.5 text-state-error">
                                {probs.map((p) => (
                                  <li key={p}>{problemText(p, tr)}</li>
                                ))}
                              </ul>
                            )}
                            <RetryCostLine hostId={LOCAL_HOST} workflow={c.form.workflow} seen={api.rules} className="text-state-waiting" />
                          </>
                        )}
                      </div>
                    )}
                  </Card>
                );
              })}
            </div>
          )}

          <Alert variant="warning" data-testid="viec-convert-note">
            <AlertDescription className="grid gap-1">
              <ApproveLines
                repo={repo}
                retiring
                budget={cs.flatMap((c) => (c.status === "" ? [] : [budgetOf(ruleOf(api.rules ?? [], c.status))])).find((b) => b !== undefined)}
              />
            </AlertDescription>
          </Alert>
        </div>
        {error && (
          <p role="alert" data-testid="viec-convert-error" className="text-xs break-words text-state-error">
            {error}
          </p>
        )}
        <DialogFooter>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            {tr("Đóng")}
          </Button>
          <Button disabled={busy || off || !ready} data-testid="viec-convert-confirm" onClick={() => void confirm()}>
            {tr("Xác nhận chuyển")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
