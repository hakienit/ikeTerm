/** A Task's changes as its pull request would hold them, read on the host that ran it, then the pull request the user confirms (IKE-199). */
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ExternalLink, GitPullRequest } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { PickSelect } from "@/components/PickSelect";
import { FileIcon, diffBody } from "@/components/changes/common";
import { tr } from "@/lib/i18n";
import { openLink } from "@/lib/useViec";
import { safeUrl } from "@/lib/trace";
import { cn } from "@/lib/utils";
import { basename } from "@/lib/worktrees";
import { LOCAL_HOST } from "@/lib/workflows";

type ReviewFile = { path: string; status: string; added: number | null; removed: number | null; committed: boolean; uncommitted: boolean };
export type Review = {
  cwd: string;
  branch: string | null;
  base: string | null;
  bases: string[];
  onBase: boolean;
  blocked: string | null;
  ahead: number;
  files: ReviewFile[];
  forge: "github" | "gitlab" | null;
  stamp: string;
  /** The full sha of HEAD the host read (H2b): sent back so the host pushes what was shown. An older host sends none. */
  head?: string;
  /** The push address of origin, redacted by the host (H2b); an older host sends none. Sent back as shown, so the host can refuse a changed address. */
  remote?: string;
};

/** A branch name from the title: lower case, words joined by dashes, under `ikt/`. */
export const branchFor = (title: string) =>
  `ikt/${
    title
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/đ/gi, "d")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "task"
  }`;

/** The args naming the host: a remote one by its id, this machine's by none. */
const where = (hostId: string) => (hostId === LOCAL_HOST ? {} : { hostId });

export function TaskReviewDialog({
  hostId,
  hostName,
  task,
  onClose,
}: {
  hostId: string;
  hostName: string;
  task: { id: string; title: string; prompt: string };
  onClose: () => void;
}) {
  const at = where(hostId);
  const [base, setBase] = useState<string | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [file, setFile] = useState<string | null>(null);
  const [diff, setDiff] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [branch, setBranch] = useState(branchFor(task.title));
  const [title, setTitle] = useState(task.title);
  const [body, setBody] = useState(task.prompt);
  const [making, setMaking] = useState(false);
  const [made, setMade] = useState<{ url: string; branch: string } | null>(null);
  const [epoch, setEpoch] = useState(0);

  useEffect(() => {
    let live = true;
    setReview(null);
    invoke<Review>("host_review_read", { ...where(hostId), task: task.id, base }).then(
      (r) => live && setReview(r),
      (e) => live && setError(String(e)),
    );
    return () => void (live = false);
  }, [hostId, task.id, base, epoch]);

  useEffect(() => {
    if (!file || !review?.base) return setDiff(null);
    let live = true;
    setDiff(null);
    invoke<string>("host_review_diff", { ...where(hostId), task: task.id, base: review.base, file }).then(
      (t) => live && setDiff(t),
      (e) => live && setDiff(String(e)),
    );
    return () => void (live = false);
  }, [hostId, task.id, file, review?.base, review?.stamp]);

  const r = review;
  const toCommit = r?.files.filter((f) => f.uncommitted) ?? [];
  const empty = !!r && r.ahead === 0 && r.files.length === 0;
  const why = !r
    ? null
    : r.blocked
      ? r.blocked
      : !r.forge
        ? tr("Origin không phải GitHub hay GitLab, nên chỉ xem được diff.")
        : empty
          ? tr("Không có thay đổi nào để tạo PR.")
          : null;

  async function create() {
    if (!r?.base) return;
    setMaking(true);
    setError(null);
    try {
      const args = {
        ...at,
        task: task.id,
        stamp: r.stamp,
        ...(r.head ? { head: r.head } : {}),
        ...(r.remote ? { remote: r.remote } : {}),
        base: r.base,
        branch: r.onBase ? branch.trim() : null,
        title: title.trim(),
        body,
      };
      setMade(await invoke<{ url: string; branch: string }>("host_review_pr_create", args));
      setAsking(false);
      // the files are committed now: the list says so
      setEpoch((n) => n + 1);
    } catch (e) {
      // what failed may have changed the folder (a branch made, a commit): read it again before asking again
      setError(String(e));
      setAsking(false);
      setEpoch((n) => n + 1);
    } finally {
      setMaking(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !making && onClose()}>
      <DialogContent className="sm:max-w-3xl" data-testid="task-review">
        <DialogHeader>
          <DialogTitle>{asking ? tr("Tạo PR") : tr("Thay đổi của {title}", { title: task.title })}</DialogTitle>
          <DialogDescription>
            {!r
              ? error
                ? tr("Không đọc được thư mục trên {host}.", { host: hostName })
                : tr("Đang đọc thư mục trên {host}…", { host: hostName })
              : !r.base
                ? tr("Origin không chỉ nhánh mặc định. Chọn nhánh gốc để so sánh.")
                : tr("{branch} so với {base} trong {folder}, trên {host}: {ahead} commit, {count} file.", {
                    branch: r.branch ?? "HEAD",
                    base: r.base,
                    folder: basename(r.cwd),
                    host: hostName,
                    ahead: r.ahead,
                    count: r.files.length,
                  })}
          </DialogDescription>
        </DialogHeader>
        {r?.remote && (
          <p className="break-all text-xs text-muted-foreground" data-testid="review-remote">
            {tr("Địa chỉ push")}: <span className="font-mono text-foreground">{r.remote}</span>
          </p>
        )}
        {error && (
          <Alert variant="destructive">
            <AlertDescription className="break-words">{error}</AlertDescription>
          </Alert>
        )}
        {made && (
          <Alert>
            <GitPullRequest />
            <AlertDescription className="flex flex-wrap items-center gap-2">
              {tr("Đã tạo PR từ nhánh {branch}.", { branch: made.branch })}
              {safeUrl(made.url) && (
                <Button size="xs" variant="outline" onClick={() => void Promise.resolve(openLink(made.url)).catch((e) => setError(String(e)))}>
                  <ExternalLink />
                  {made.url}
                </Button>
              )}
            </AlertDescription>
          </Alert>
        )}
        {r && (r.bases.length > 1 || !r.base) && !asking && (
          <PickSelect value={r.base ?? ""} onChange={setBase} label={tr("Nhánh gốc")} placeholder={tr("Chọn nhánh gốc")} options={r.bases.map((b) => [b, b])} />
        )}
        {r && !asking && r.base && (
          <>
            {r.files.length === 0 ? (
              <p className="text-sm text-muted-foreground">{tr("Không có file nào khác nhánh gốc.")}</p>
            ) : (
              <ul aria-label={tr("File của PR")} className="flex max-h-56 flex-col overflow-y-auto rounded-md border p-1 text-xs">
                {r.files.map((f) => (
                  <li key={f.path}>
                    <Button
                      type="button"
                      variant="ghost"
                      aria-label={f.path}
                      aria-pressed={file === f.path}
                      className="flex h-auto w-full items-center justify-start gap-2 p-1 text-left text-xs font-normal"
                      onClick={() => setFile((x) => (x === f.path ? null : f.path))}
                    >
                      <FileIcon name={basename(f.path)} />
                      <span className="min-w-0 flex-1 truncate">{f.path}</span>
                      {f.uncommitted && <Badge variant="waiting">{f.status === "?" ? tr("file mới, chưa commit") : tr("chưa commit")}</Badge>}
                      {f.added === null ? (
                        <span className="shrink-0 text-muted-foreground">{tr("nhị phân")}</span>
                      ) : (
                        <>
                          <span className="shrink-0 text-state-busy tabular-nums">+{f.added}</span>
                          <span className="shrink-0 text-state-error tabular-nums">−{f.removed}</span>
                        </>
                      )}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
            {file && (
              <pre
                aria-label={`Diff ${file}`}
                className="max-h-80 overflow-auto rounded-md bg-terminal p-3 font-mono text-(length:--text-caption) leading-normal"
              >
                {diff === null
                  ? tr("Đang tải…")
                  : diffBody(diff).map((l, i) => (
                      <div
                        key={i}
                        className={cn(
                          "whitespace-pre-wrap break-all",
                          l.kind === "add" && "bg-state-busy/15 text-state-busy",
                          l.kind === "del" && "bg-state-error/15 text-state-error",
                          l.text.startsWith("@@") && "text-state-shell",
                        )}
                      >
                        {l.text || " "}
                      </div>
                    ))}
              </pre>
            )}
            {why && !made && <p className="text-xs text-muted-foreground">{why}</p>}
          </>
        )}
        {r && asking && r.base && (
          <div className="grid gap-3">
            {r.onBase && (
              <label className="grid gap-1.5 text-sm">
                {tr("Nhánh mới")}
                <Input value={branch} onChange={(e) => setBranch(e.target.value)} />
              </label>
            )}
            <label className="grid gap-1.5 text-sm">
              {tr("Tiêu đề")}
              <Input value={title} onChange={(e) => setTitle(e.target.value)} />
            </label>
            <label className="grid gap-1.5 text-sm">
              {tr("Mô tả")}
              <Textarea rows={5} value={body} onChange={(e) => setBody(e.target.value)} />
            </label>
            <Alert variant="warning">
              <AlertDescription className="grid gap-1 text-xs">
                <span>{tr("PR gồm cả nhánh so với {base}, không chỉ phần việc của task này.", { base: r.base })}</span>
                <span>
                  {r.onBase
                    ? tr("Host tạo nhánh {branch}; thư mục ở lại nhánh đó sau khi tạo.", { branch: branch.trim() })
                    : tr("Commit đẩy thẳng lên origin/{branch}.", { branch: r.branch ?? "" })}
                </span>
                <span>
                  {toCommit.length
                    ? tr("Commit {count} file chưa commit: {files}", {
                        count: toCommit.length,
                        files: toCommit
                          .slice(0, 6)
                          .map((f) => f.path)
                          .join(", ")
                          .concat(toCommit.length > 6 ? "…" : ""),
                      })
                    : tr("Không có gì cần commit thêm.")}
                </span>
                <span>{tr("Muốn bỏ một file: Hủy, thêm file vào .gitignore hoặc xoá nó, rồi xem lại.")}</span>
                <span>{tr("PR tạo bằng đăng nhập {tool} của host {host}.", { tool: r.forge === "gitlab" ? "glab" : "gh", host: hostName })}</span>
              </AlertDescription>
            </Alert>
          </div>
        )}
        <DialogFooter>
          {asking ? (
            <>
              <Button variant="outline" disabled={making} onClick={() => setAsking(false)}>
                {tr("Quay lại")}
              </Button>
              <Button disabled={making || !title.trim() || (r?.onBase && !branch.trim())} onClick={() => void create()}>
                <GitPullRequest />
                {making ? tr("Đang tạo…") : tr("Tạo PR")}
              </Button>
            </>
          ) : (
            <>
              <Button variant="outline" onClick={onClose}>
                {tr("Đóng")}
              </Button>
              <Button disabled={!r?.base || !!why || !!made} onClick={() => (setError(null), setAsking(true))}>
                <GitPullRequest />
                {tr("Tạo PR…")}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
