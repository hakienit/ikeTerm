/** The push gate of a workflow stage: what the host will push and where, to read and approve (H2b, IKE-273; docs/h2b-gated-push-spec.md 8.3). */
import { useEffect, useRef, useState } from "react";
import { ExternalLink, GitPullRequest, RefreshCw, ShieldAlert, TriangleAlert } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { approveProblem, branchHint, edited, pushStatus, shortHash, textProblem, type PushStatus } from "@/lib/pushGate";
import type { Gate } from "@/lib/tasks";
import { tr } from "@/lib/i18n";
import { CheckFixNote, PassedOverNote } from "@/components/StageChecks";
import { openLink } from "@/lib/useViec";
import { safeUrl } from "@/lib/trace";

type Call = { gate: Gate | null; error: string | null };
export type PushGateActions = {
  /** An error text, or null when the host took the decision. */
  decide: (gate: Gate, approve: boolean) => Promise<string | null>;
  edit: (id: string, title: string, body: string, branch?: string) => Promise<Call>;
  retry: (id: string) => Promise<Call>;
};

const STATUS_TEXT: Record<PushStatus, string> = {
  pending: "Chờ bạn duyệt. Chưa có gì được đẩy lên.",
  blocked: "Push đang bị chặn. Chưa có gì được đẩy lên.",
  pushing: "Host đang push…",
  failed: "Push chưa xong. Nhánh vẫn ở máy này.",
  done: "Đã push và mở pull request.",
  rejected: "Đã từ chối. Nhánh vẫn ở máy này, chưa có gì được đẩy lên.",
};

/** The same for a gate of a remote host: the branch stays there, not on this machine. */
const REMOTE_TEXT: Partial<Record<PushStatus, string>> = {
  failed: "Push chưa xong. Nhánh vẫn ở host này.",
  rejected: "Đã từ chối. Nhánh vẫn ở host này, chưa có gì được đẩy lên.",
};

const Row = ({ label, children, testid }: { label: string; children: React.ReactNode; testid?: string }) => (
  <>
    <dt className="text-muted-foreground">{label}</dt>
    <dd className="min-w-0 break-all font-mono" data-testid={testid}>
      {children}
    </dd>
  </>
);

/** `gate` null: the gate is being read. `ready` false: the host is not connected, so nothing can be sent. */
export function PushGateDialog({
  gate,
  hostName,
  remote,
  ready,
  actions,
  onClose,
}: {
  gate: Gate | null;
  hostName: string;
  /** The gate is on another machine than this one. */
  remote: boolean;
  ready: boolean;
  actions: PushGateActions;
  onClose: () => void;
}) {
  const p = gate?.push;
  const status = gate ? pushStatus(gate) : null;
  const [title, setTitle] = useState(p?.title ?? "");
  const [body, setBody] = useState(p?.body ?? "");
  const [branch, setBranch] = useState(p?.branch ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** The revision this dialog's own call is about to make: a revision it did not ask for means the push changed under the reader. */
  const mine = useRef(false);
  const rev = useRef<number | undefined>(p?.rev);
  /** The gate was there and the list dropped it (the run ended or was cancelled). */
  const seen = useRef(false);
  if (p) seen.current = true;
  const gone = !gate && seen.current;

  // the host's content (made, refreshed or edited) replaces the fields; one the dialog did not ask for is said
  useEffect(() => {
    if (!p) return;
    setTitle(p.title);
    setBody(p.body);
    setBranch(p.branch);
    // text the user typed stays until the host's revision or text hash changes it (an event that changes neither never gets here); then it is said
    if (rev.current !== undefined && rev.current !== p.rev && !mine.current) setNotice(tr("Nội dung đã đổi trên host. Xem lại trước khi duyệt."));
    rev.current = p.rev;
    mine.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p?.rev, p?.textHash]);

  const fields = { title, body, branch };
  const problem = gate ? approveProblem(gate, fields, ready, busy) : null;
  const titleProblem = textProblem(title, body);
  const branchProblem = p?.newBranch ? branchHint(branch, p.base) : null;
  const message = error ?? (status === "failed" ? p?.error : undefined) ?? null;

  async function run<T>(f: () => Promise<T>): Promise<T> {
    setBusy(true);
    setError(null);
    setNotice(null);
    mine.current = true;
    try {
      return await f();
    } finally {
      setBusy(false);
    }
  }

  const approve = () =>
    gate &&
    !problem &&
    void run(async () => {
      let g = gate;
      if (edited(gate, fields)) {
        const saved = await actions.edit(gate.id, title.trim(), body, p?.newBranch ? branch.trim() : undefined);
        if (!saved.gate) return setError(saved.error);
        g = saved.gate;
      }
      const err = await actions.decide(g, true);
      if (err) setError(err);
    });
  const reject = () =>
    gate &&
    void run(async () => {
      const err = await actions.decide(gate, false);
      if (err) setError(err);
    });
  const again = () =>
    gate &&
    void run(async () => {
      const r = await actions.retry(gate.id);
      if (r.error) setError(r.error);
    });
  const link = safeUrl(p?.url);
  const open = (url: string) => void Promise.resolve(openLink(url)).catch((e) => setError(String(e)));
  const waiting = status === "pending" || status === "blocked";

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl" data-testid="push-gate-dialog">
        <DialogHeader>
          <DialogTitle>{tr("Duyệt push")}</DialogTitle>
          <DialogDescription>
            {status ? tr((remote && REMOTE_TEXT[status]) || STATUS_TEXT[status]) : gone ? tr("Gate không còn.") : tr("Đang đọc gate push…")}
          </DialogDescription>
        </DialogHeader>
        {!ready && (
          <Alert variant="warning" data-testid="push-gate-offline">
            <TriangleAlert />
            <AlertDescription>{tr("Host {host} chưa sẵn sàng, nên chưa gửi được lệnh nào. Đợi host nối lại.", { host: hostName })}</AlertDescription>
          </Alert>
        )}
        {notice && (
          <Alert variant="warning" data-testid="push-gate-notice">
            <AlertDescription>{notice}</AlertDescription>
          </Alert>
        )}
        {message && (
          <Alert variant="error" data-testid="push-gate-error">
            <AlertDescription className="break-words text-state-error">{message}</AlertDescription>
          </Alert>
        )}
        {status === "blocked" && p?.blocked && (
          <Alert variant="warning" data-testid="push-gate-blocked">
            <TriangleAlert />
            <AlertDescription className="break-words">{p.blocked}</AlertDescription>
          </Alert>
        )}
        {waiting && !!gate?.passedOver?.length && (
          <div className="text-xs" data-testid="push-gate-passed-over">
            <PassedOverNote stages={gate.passedOver} />
          </div>
        )}
        {waiting && gate?.checkFix && (
          <Alert variant="warning" data-testid="push-gate-check-fix">
            <TriangleAlert />
            <AlertDescription>
              <CheckFixNote fix={gate.checkFix} />
            </AlertDescription>
          </Alert>
        )}
        {p?.ci && (
          <Alert variant="warning" data-testid="push-gate-ci-note">
            <ShieldAlert />
            <AlertDescription>{tr("Push này đổi file mà hệ thống CI chạy. Chỉ duyệt được ở Desktop; điện thoại chỉ xem và từ chối được.")}</AlertDescription>
          </Alert>
        )}
        {status === "done" && p && (
          <Alert variant="success" data-testid="push-gate-done">
            <GitPullRequest />
            <AlertDescription className="flex flex-wrap items-center gap-2">
              {tr("Đã tạo PR từ nhánh {branch}.", { branch: p.branch })}
              {link && (
                <Button size="xs" variant="outline" data-testid="push-gate-link" onClick={() => open(link)}>
                  <ExternalLink />
                  {p.url}
                </Button>
              )}
            </AlertDescription>
          </Alert>
        )}
        {!gate || !p ? (
          <p className="py-6 text-center text-sm text-muted-foreground" data-testid={gone ? "push-gate-gone" : "push-gate-loading"}>
            {gone ? tr("Gate không còn.") : tr("Đang tải…")}
          </p>
        ) : (
          <>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
              <Row label={tr("Địa chỉ push")} testid="push-gate-remote">
                {p.remote}
              </Row>
              <Row label={tr("Nhánh")}>
                {p.newBranch && status === "pending" ? (
                  <Input
                    data-testid="push-gate-branch"
                    className="h-7 font-mono text-xs"
                    aria-label={tr("Tên nhánh mới")}
                    aria-invalid={!!branchProblem}
                    value={branch}
                    onChange={(e) => setBranch(e.target.value)}
                  />
                ) : (
                  p.branch
                )}{" "}
                {p.newBranch && <Badge variant="outline">{tr("nhánh mới")}</Badge>}
              </Row>
              {branchProblem && status === "pending" && <p className="col-span-2 text-(length:--text-caption) text-state-waiting">{tr(branchProblem)}</p>}
              <Row label={tr("Nhánh gốc")}>{p.base}</Row>
              <Row label={tr("Commit đầu")}>{shortHash(p.head)}</Row>
            </dl>
            <section className="grid gap-1" aria-label={tr("Commit sẽ push")}>
              <h3 className="text-xs text-muted-foreground">{tr("Commit: {shown} trên {total}", { shown: p.commits.length, total: p.total })}</h3>
              {p.commits.length === 0 ? (
                <p className="rounded-md border p-2 text-xs text-muted-foreground" data-testid="push-gate-commits">
                  {tr("Chưa có commit nào. Chỉ có việc chưa commit: host sẽ commit nó khi bạn duyệt.")}
                </p>
              ) : (
                <ul className="flex max-h-40 flex-col overflow-y-auto rounded-md border p-1 text-xs" data-testid="push-gate-commits">
                  {p.commits.map((c) => (
                    <li key={c.hash} className="flex items-baseline gap-2 px-1 py-0.5">
                      <span className="shrink-0 font-mono text-muted-foreground">{c.hash}</span>
                      <span className="min-w-0 flex-1 truncate" title={c.subject}>
                        {c.subject}
                      </span>
                      <span className="shrink-0 text-muted-foreground">{c.author}</span>
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section className="grid gap-1" aria-label={tr("File đổi")}>
              <h3 className="text-xs text-muted-foreground">
                {tr("File đổi: {shown} trên {total}", { shown: p.paths.length, total: p.pathsTotal })} ·{" "}
                <span className="text-state-busy tabular-nums">+{p.added}</span> <span className="text-state-error tabular-nums">−{p.removed}</span>
              </h3>
              <ul className="flex max-h-40 flex-col overflow-y-auto rounded-md border p-1 text-xs" data-testid="push-gate-paths">
                {p.paths.map((f) => (
                  <li key={f.path} className="flex items-center gap-2 px-1 py-0.5">
                    <span className="min-w-0 flex-1 truncate font-mono" title={f.path}>
                      {f.path}
                    </span>
                    {f.ci && (
                      <Badge variant="waiting" data-testid="push-gate-ci-flag">
                        {tr("CI")}
                      </Badge>
                    )}
                    {f.uncommitted && <Badge variant="outline">{tr("chưa commit")}</Badge>}
                  </li>
                ))}
              </ul>
            </section>
            <label className="grid gap-1.5 text-sm">
              {tr("Tiêu đề")}
              <Input
                data-testid="push-gate-title"
                value={title}
                disabled={status !== "pending"}
                aria-invalid={!!titleProblem}
                onChange={(e) => setTitle(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && (e.preventDefault(), approve())}
              />
            </label>
            <label className="grid gap-1.5 text-sm">
              {tr("Mô tả")}
              <Textarea data-testid="push-gate-body" rows={5} value={body} disabled={status !== "pending"} onChange={(e) => setBody(e.target.value)} />
            </label>
            {titleProblem && status === "pending" && <p className="text-xs text-state-waiting">{tr(titleProblem)}</p>}
          </>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {tr("Đóng")}
          </Button>
          {status === "failed" && (
            <Button disabled={!ready || busy} onClick={again}>
              <RefreshCw />
              {tr("Thử lại")}
            </Button>
          )}
          {status === "blocked" && (
            <Button variant="outline" disabled={!ready || busy} onClick={again}>
              <RefreshCw />
              {tr("Kiểm tra lại")}
            </Button>
          )}
          {waiting && (
            <Button variant="outline" disabled={!ready || busy} onClick={reject}>
              {tr("Từ chối")}
            </Button>
          )}
          {status === "pending" && (
            <Button disabled={!!problem} title={problem ? tr(problem) : undefined} onClick={approve}>
              <GitPullRequest />
              {busy ? tr("Đang gửi…") : tr("Duyệt push")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
