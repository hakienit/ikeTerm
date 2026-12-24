/** The branch bar: switch, make, rename, delete and merge local branches, the Sync button, and the note while a merge is open. */
import { branchNameProblem } from "@/lib/branchName";
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { toast } from "@/lib/toast";
import {
  ArrowDown,
  ArrowUp,
  ChevronDown,
  CloudUpload,
  GitBranch,
  GitBranchPlus,
  Cloud,
  GitCompareArrows,
  GitPullRequestArrow,
  GitMerge,
  PencilLine,
  RefreshCw,
  Trash2,
  TriangleAlert,
  CloudOff,
} from "lucide-react";
import { CompareDialog } from "@/components/changes/CompareDialog";
import { RebaseDialog } from "@/components/changes/RebaseDialog";
import { confirmDialog } from "@/components/ConfirmHost";
import { PickSelect } from "@/components/PickSelect";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { tr } from "@/lib/i18n";
import { cn } from "@/lib/utils";

import type { ChangesState } from "@/components/changes/ChangesPanel";

/** How the user pulls once local and upstream have split, kept per repo. */
type PullHow = "rebase" | "merge";
const pullKey = (repo: string | null) => `iketerm.pullHow.${repo ?? ""}`;
function keptPull(repo: string | null): PullHow | null {
  try {
    const v = localStorage.getItem(pullKey(repo));
    return v === "rebase" || v === "merge" ? v : null;
  } catch {
    return null;
  }
}
/** The counts go stale as others push: a quiet fetch when the panel opens and every 5 minutes while it stays open. */
const FETCH_EVERY = 5 * 60_000;

export function BranchBar({ c, noFetch }: { c: ChangesState; noFetch?: string }) {
  const { abortMerge, act, branches, path, repo, running } = c;
  const [splitAsk, setSplitAsk] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [remotes, setRemotes] = useState<string[]>([]);
  /** The branch the current one is compared with, while the compare dialog is open. */
  const [comparing, setComparing] = useState<string | null>(null);
  /** The branch the current one is rebased onto, while the rebase dialog is open. */
  const [rebaseOnto, setRebaseOnto] = useState<string | null>(null);

  /** Why the last background fetch failed (offline, no access): the counts on Sync are then old. */
  const [fetchError, setFetchError] = useState<string | null>(null);
  /** Why the remote branches could not be listed. */
  const [remotesError, setRemotesError] = useState<string | null>(null);
  const skipped = !!noFetch;
  useEffect(() => {
    if (!path) return;
    setFetchError(null);
    const fetch = () =>
      invoke("git_fetch", { path, auto: true }).then(
        () => (setFetchError(null), c.setReload((n) => n + 1)),
        (e) => setFetchError(String(e)),
      );
    void fetch();
    const id = setInterval(fetch, FETCH_EVERY);
    return () => clearInterval(id);
    // again when the repo starts or stops being skipped: what the last fetch said is then old
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, skipped]);

  if (!path) return null;
  const ask = (text: string, okLabel: string) =>
    confirmDialog(text, { title: tr("Rebase"), kind: "warning", okLabel, cancelLabel: tr("Hủy") }).catch(() => false);
  const switched = (b: string) => () => toast.success(tr("Đã đổi sang {branch}.", { branch: b }));
  /** Switches; when git refuses because uncommitted changes would be overwritten, offers to stash them first. */
  const switchTo = (b: string) =>
    act("switch", "git_switch", { branch: b }, switched(b), async (e) => {
      if (!/would be overwritten|commit your changes or stash/i.test(e)) return void toast.error(e);
      const ok = await confirmDialog(tr("Thay đổi chưa commit sẽ bị ghi đè khi đổi sang {branch}. Stash chúng rồi đổi?", { branch: b }), {
        title: tr("Đổi branch"),
        kind: "warning",
        okLabel: tr("Stash rồi đổi"),
        cancelLabel: tr("Hủy"),
      }).catch(() => false);
      if (ok && (await act("stash", "git_stash_push", { message: tr("Trước khi đổi sang {branch}", { branch: b }), untracked: true, stagedOnly: false })))
        await act("switch", "git_switch", { branch: b }, switched(b));
    });
  const pull = (how: PullHow | null) => act("pull", "git_pull", { how }, () => toast.success(tr("Đã pull.")));
  const push = () => act("push", "git_push", {}, () => toast.success(tr("Đã push.")));
  const loadRemotes = (open: boolean) => {
    if (open)
      void invoke<string[]>("git_remote_branches", { path }).then(
        (r) => (setRemotesError(null), setRemotes(r)),
        (e) => (setRemotesError(String(e)), setRemotes([])),
      );
  };
  async function pushForce() {
    const ok = await confirmDialog(
      tr(
        "Đẩy đè {upstream} bằng lịch sử ở máy này? Chỉ chạy khi remote vẫn đúng như lần fetch cuối (--force-with-lease); commit người khác vừa đẩy sẽ không bị mất.",
        {
          upstream: branches?.upstream ?? "origin",
        },
      ),
      { title: "Push --force-with-lease", kind: "warning", okLabel: tr("Đẩy đè"), cancelLabel: tr("Hủy") },
    );
    if (ok) await act("push", "git_push_force", {}, () => toast.success(tr("Đã push.")));
  }
  async function deleteRemote(r: string) {
    const ok = await confirmDialog(tr("Xoá branch {branch} trên remote? Người khác sẽ không thấy nó nữa.", { branch: r }), {
      title: tr("Xoá branch remote"),
      kind: "warning",
      okLabel: tr("Xoá trên remote"),
      cancelLabel: tr("Hủy"),
    });
    if (ok) await act("delete-remote", "git_delete_remote_branch", { remote: r }, () => toast.success(tr("Đã xoá {branch} trên remote.", { branch: r })));
  }
  /** Pull what is behind, then push what is ahead. Split branches need a rebase or a merge: the kept answer, else ask. */
  async function sync() {
    if (!branches) return;
    const { ahead, behind } = branches;
    if (!ahead && !behind) return act("fetch", "git_fetch", { auto: false }, () => toast.success(tr("Đã đồng bộ.")));
    if (ahead && behind && !keptPull(repo)) return setSplitAsk(true);
    // A failed pull leaves the push alone: it would be refused anyway.
    if (behind && !(await pull(ahead ? keptPull(repo) : null))) return;
    if (ahead) await push();
  }
  async function pullSplit(how: PullHow, keep: boolean) {
    setSplitAsk(false);
    if (keep)
      try {
        localStorage.setItem(pullKey(repo), how);
      } catch {}
    if (await pull(how)) await push();
  }
  async function deleteBranch(b: string) {
    let lost = 0;
    try {
      lost = await invoke<number>("git_branch_unmerged", { path, branch: b });
    } catch (e) {
      return toast.error(String(e));
    }
    const text =
      lost > 0
        ? tr("Xoá branch {branch}? {count} commit chưa có ở branch hiện tại sẽ mất.", { branch: b, count: lost })
        : tr("Xoá branch {branch}? Mọi commit của nó đã có ở branch hiện tại.", { branch: b });
    if (!(await confirmDialog(text, { title: tr("Xoá branch"), kind: "warning", okLabel: tr("Xoá branch"), cancelLabel: tr("Hủy") }))) return;
    await act("delete", "git_branch_delete", { branch: b, force: lost > 0 }, () => toast.success(tr("Đã xoá branch {branch}.", { branch: b })));
  }

  const others = branches?.local.filter((b) => b !== branches.current) ?? [];
  return (
    <>
      {branches && (
        <div className="flex shrink-0 items-center gap-1 border-b px-3 py-2">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="xs"
                className="min-w-0 shrink"
                aria-label={tr("Branch hiện tại: {branch}", { branch: branches.current ?? "detached" })}
                title={tr("Đổi, tạo, đổi tên hay xoá branch")}
                disabled={running !== null}
              >
                <GitBranch data-icon="inline-start" />
                <span className="truncate">{branches.current ?? "(detached)"}</span>
                <ChevronDown data-icon="inline-end" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="max-h-96 overflow-y-auto">
              {others.length > 0 && <DropdownMenuLabel>{tr("Đổi sang branch")}</DropdownMenuLabel>}
              {others.map((b) => (
                <DropdownMenuItem key={b} onSelect={() => void switchTo(b)}>
                  {b}
                </DropdownMenuItem>
              ))}
              {others.length > 0 && <DropdownMenuSeparator />}
              <DropdownMenuItem onSelect={() => c.setCreateFrom("")}>
                <GitBranchPlus />
                {tr("Tạo branch…")}
              </DropdownMenuItem>
              {branches.current && (
                <DropdownMenuItem onSelect={() => setRenaming(true)}>
                  <PencilLine />
                  {tr("Đổi tên branch…")}
                </DropdownMenuItem>
              )}
              {branches.current && (
                <DropdownMenuSub onOpenChange={loadRemotes}>
                  <DropdownMenuSubTrigger>
                    <GitCompareArrows />
                    {tr("So sánh với…")}
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className="max-h-80 overflow-y-auto">
                    {[...others, ...remotes].map((b) => (
                      <DropdownMenuItem key={b} onSelect={() => setComparing(b)}>
                        {b}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              )}
              {branches.current && (
                <DropdownMenuSub onOpenChange={loadRemotes}>
                  <DropdownMenuSubTrigger>
                    <GitPullRequestArrow />
                    {tr("Rebase lên…")}
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className="max-h-80 overflow-y-auto">
                    {[...others, ...remotes].map((b) => (
                      <DropdownMenuItem key={b} onSelect={() => setRebaseOnto(b)}>
                        {b}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              )}
              <DropdownMenuSub onOpenChange={loadRemotes}>
                <DropdownMenuSubTrigger>
                  <Cloud />
                  {tr("Branch remote")}
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="max-h-80 overflow-y-auto">
                  {remotes.length === 0 && (
                    <DropdownMenuItem disabled>
                      {remotesError ? tr("Không tải được branch remote: {error}", { error: remotesError }) : tr("Chưa có branch remote")}
                    </DropdownMenuItem>
                  )}
                  {remotes.length > 0 && <DropdownMenuLabel>{tr("Checkout thành branch local")}</DropdownMenuLabel>}
                  {remotes.map((r) => (
                    <DropdownMenuItem
                      key={r}
                      disabled={branches.local.includes(r.slice(r.indexOf("/") + 1))}
                      onSelect={() =>
                        void act("checkout", "git_checkout_remote", { remote: r }, () => toast.success(tr("Đã checkout {branch}.", { branch: r })))
                      }
                    >
                      {r}
                    </DropdownMenuItem>
                  ))}
                  {remotes.length > 0 && <DropdownMenuSeparator />}
                  {remotes.length > 0 && <DropdownMenuLabel>{tr("Xoá trên remote")}</DropdownMenuLabel>}
                  {remotes.map((r) => (
                    <DropdownMenuItem key={`rm:${r}`} className="text-destructive focus:text-destructive" onSelect={() => void deleteRemote(r)}>
                      <Trash2 />
                      {r}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
              {others.length > 0 && (
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>
                    <Trash2 />
                    {tr("Xoá branch")}
                  </DropdownMenuSubTrigger>
                  <DropdownMenuSubContent className="max-h-80 overflow-y-auto">
                    {others.map((b) => (
                      <DropdownMenuItem key={b} onSelect={() => void deleteBranch(b)}>
                        {b}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
          {branches.current && others.length > 0 && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="xs"
                  className="shrink-0"
                  aria-label={tr("Merge vào {branch}", { branch: branches.current })}
                  title={tr("Merge một branch vào branch hiện tại")}
                  disabled={running !== null || branches.merging}
                >
                  <GitMerge data-icon="inline-start" />
                  Merge
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="max-h-80 overflow-y-auto">
                <DropdownMenuLabel>{tr("Merge vào {branch}", { branch: branches.current })}</DropdownMenuLabel>
                {others.map((b) => (
                  <DropdownMenuItem
                    key={b}
                    onSelect={() => void act("merge", "git_merge", { branch: b }, () => toast.success(tr("Đã merge {branch}.", { branch: b })))}
                  >
                    {b}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <div className="ml-auto flex shrink-0 items-center">
            {noFetch ? (
              // a skip on purpose, not a failure: the sentence alone
              <span role="img" aria-label={noFetch} title={noFetch} className="mr-1.5 text-state-waiting">
                <CloudOff className="size-3.5" />
              </span>
            ) : (
              fetchError && (
                <span
                  role="img"
                  aria-label={tr("Fetch lỗi: {error}", { error: fetchError })}
                  title={tr("Fetch nền lỗi, số cần kéo về / đẩy lên có thể đã cũ: {error}", { error: fetchError })}
                  className="mr-1.5 text-state-error"
                >
                  <TriangleAlert className="size-3.5" />
                </span>
              )
            )}
            {branches.upstream ? (
              <Button
                variant="outline"
                size="xs"
                className="rounded-r-none tabular-nums"
                aria-label={tr("Sync: {behind} cần kéo về, {ahead} cần đẩy lên", { behind: branches.behind ?? 0, ahead: branches.ahead ?? 0 })}
                title={tr("Kéo commit mới về rồi đẩy commit của bạn lên {upstream}", { upstream: branches.upstream })}
                disabled={running !== null || branches.merging || branches.rebasing}
                onClick={() => void sync()}
              >
                <span className={cn("flex items-center gap-0.5", !branches.behind && "text-muted-foreground")}>
                  <ArrowDown className="size-3" />
                  {branches.behind ?? 0}
                </span>
                <span className={cn("flex items-center gap-0.5", !branches.ahead && "text-muted-foreground")}>
                  <ArrowUp className="size-3" />
                  {branches.ahead ?? 0}
                </span>
                {running === "pull" || running === "push" || running === "fetch" ? <RefreshCw className="size-3 animate-spin" /> : null}
                Sync
              </Button>
            ) : (
              <Button
                variant="outline"
                size="xs"
                className="rounded-r-none"
                aria-label={tr("Publish branch")}
                title={tr("Đẩy branch lên origin lần đầu và theo dõi nó")}
                disabled={running !== null || !branches.current}
                onClick={() => void push()}
              >
                <CloudUpload data-icon="inline-start" />
                Publish
              </Button>
            )}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="outline" size="icon-xs" className="-ml-px rounded-l-none" aria-label={tr("Thao tác đồng bộ khác")} disabled={running !== null}>
                  <ChevronDown />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => void act("fetch", "git_fetch", { auto: false }, () => toast.success(tr("Đã fetch.")))}>
                  <RefreshCw />
                  Fetch
                </DropdownMenuItem>
                <DropdownMenuItem disabled={!branches.upstream} onSelect={() => void (branches.ahead && branches.behind ? setSplitAsk(true) : pull(null))}>
                  <ArrowDown />
                  Pull
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => void push()}>
                  <ArrowUp />
                  Push
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem disabled={!branches.upstream} onSelect={() => void pushForce()}>
                  <ArrowUp />
                  Push --force-with-lease…
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      )}
      {branches?.rebasing && (
        <div
          role="status"
          aria-label={tr("Đang rebase")}
          className="flex shrink-0 items-center gap-2 border-b bg-state-waiting/10 px-4 py-2 text-xs text-state-waiting"
        >
          <span className="min-w-0 flex-1">
            {c.conflicted.length > 0 ? tr("Đang rebase, còn {count} file conflict.", { count: c.conflicted.length }) : tr("Đang rebase. Gỡ xong thì Tiếp tục.")}
          </span>
          <Button
            variant="outline"
            size="xs"
            disabled={running !== null}
            onClick={() =>
              void ask(tr("Huỷ rebase và trả branch về trước khi rebase? Phần đã gỡ trong lúc rebase sẽ mất."), tr("Huỷ rebase")).then(
                (ok) => ok && act("abort", "git_rebase_abort", {}, () => toast.success(tr("Đã huỷ rebase."))),
              )
            }
          >
            {tr("Huỷ rebase")}
          </Button>
          <Button
            variant="outline"
            size="xs"
            disabled={running !== null}
            title={tr("Bỏ commit đang kẹt, đi tiếp")}
            onClick={() =>
              void ask(tr("Bỏ qua commit đang kẹt? Thay đổi của commit đó sẽ không có trong branch sau rebase."), tr("Bỏ qua commit")).then(
                (ok) => ok && act("skip", "git_rebase_skip", {}),
              )
            }
          >
            {tr("Bỏ qua commit")}
          </Button>
          <Button
            size="xs"
            disabled={running !== null || c.conflicted.length > 0}
            onClick={() => void act("continue", "git_rebase_continue", {}, () => toast.success(tr("Đã tiếp tục rebase.")))}
          >
            {tr("Tiếp tục")}
          </Button>
        </div>
      )}
      {branches?.merging && (
        <div
          role="status"
          aria-label={tr("Đang merge")}
          className="flex shrink-0 items-center gap-2 border-b bg-state-waiting/10 px-4 py-2 text-xs text-state-waiting"
        >
          <span className="min-w-0 flex-1">
            {c.conflicted.length > 0
              ? tr("Đang merge, còn {count} file conflict.", { count: c.conflicted.length })
              : tr("Đang merge. Hết conflict, có thể hoàn tất.")}
          </span>
          <Button variant="outline" size="xs" disabled={running !== null} onClick={() => void abortMerge()}>
            {tr("Hủy merge")}
          </Button>
          <Button
            size="xs"
            disabled={running !== null || c.conflicted.length > 0}
            title={c.conflicted.length > 0 ? tr("Còn file conflict") : tr("Commit merge với lời nhắn mặc định của git")}
            onClick={() => void act("continue", "git_merge_continue", {}, () => toast.success(tr("Đã hoàn tất merge.")))}
          >
            {tr("Hoàn tất merge")}
          </Button>
        </div>
      )}
      {splitAsk && branches && <SplitDialog ahead={branches.ahead ?? 0} behind={branches.behind ?? 0} onPick={pullSplit} onClose={() => setSplitAsk(false)} />}
      {c.createFrom !== null && branches && (
        <CreateDialog
          local={branches.local}
          current={branches.current}
          from={c.createFrom}
          onClose={() => c.setCreateFrom(null)}
          onCreate={(name, base, switchTo) => {
            c.setCreateFrom(null);
            void act("create", "git_branch_create", { name, base, switch: switchTo }, () => toast.success(tr("Đã tạo branch {branch}.", { branch: name })));
          }}
        />
      )}
      {rebaseOnto && branches?.current && path && (
        <RebaseDialog
          path={path}
          current={branches.current}
          onto={rebaseOnto}
          onClose={() => setRebaseOnto(null)}
          onRun={(plan) => {
            const onto = rebaseOnto;
            setRebaseOnto(null);
            void act("rebase", "git_rebase", { onto, plan }, () => toast.success(tr("Đã rebase lên {branch}.", { branch: onto })));
          }}
        />
      )}
      {comparing && branches?.current && path && <CompareDialog path={path} current={branches.current} other={comparing} onClose={() => setComparing(null)} />}
      {renaming && branches?.current && (
        <RenameDialog
          from={branches.current}
          onClose={() => setRenaming(false)}
          onRename={(to) => {
            setRenaming(false);
            void act("rename", "branch_rename", { from: branches.current, to, auto: false }, (name) =>
              toast.success(tr("Đã đổi tên thành {branch}.", { branch: String(name) })),
            );
          }}
        />
      )}
    </>
  );
}

/** Local and upstream both have commits the other lacks: rebase mine onto theirs, or merge them. */
function SplitDialog({
  ahead,
  behind,
  onPick,
  onClose,
}: {
  ahead: number;
  behind: number;
  onPick: (how: PullHow, keep: boolean) => void;
  onClose: () => void;
}) {
  const [keep, setKeep] = useState(false);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{tr("Branch đã rẽ nhánh")}</DialogTitle>
          <DialogDescription>
            {tr("Bạn có {ahead} commit chưa đẩy, remote có {behind} commit mới. Rebase đặt commit của bạn sau commit của remote; Merge tạo một merge commit.", {
              ahead,
              behind,
            })}
          </DialogDescription>
        </DialogHeader>
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={keep} onCheckedChange={(v) => setKeep(v === true)} />
          {tr("Nhớ cho repo này")}
        </label>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {tr("Hủy")}
          </Button>
          <Button variant="outline" onClick={() => onPick("merge", keep)}>
            Merge
          </Button>
          <Button onClick={() => onPick("rebase", keep)}>Rebase</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function CreateDialog({
  local,
  current,
  from,
  onCreate,
  onClose,
}: {
  local: string[];
  current: string | null;
  /** A commit hash picked in History, or "" for the current branch. */
  from: string;
  onCreate: (name: string, base: string, switchTo: boolean) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState("");
  const [base, setBase] = useState(from || current || local[0] || "");
  // A commit from History is offered first, by its short hash.
  const bases = from ? [[from, `commit ${from.slice(0, 8)}`] as const, ...local.map((b) => [b, b] as const)] : local.map((b) => [b, b] as const);
  const [switchTo, setSwitchTo] = useState(true);
  const taken = local.includes(name.trim());
  const problem = branchNameProblem(name);
  const ok = name.trim() !== "" && !taken && !problem && base !== "";
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{tr("Tạo branch")}</DialogTitle>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (ok) onCreate(name.trim(), base, switchTo);
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor="branch-name">{tr("Tên branch")}</Label>
            <Input
              id="branch-name"
              autoFocus
              placeholder="feat/…"
              value={name}
              aria-invalid={taken || !!problem || undefined}
              onChange={(e) => setName(e.target.value)}
            />
            {taken && <p className="text-xs text-destructive">{tr("Đã có branch {branch}", { branch: name.trim() })}</p>}
            {problem && <p className="text-xs text-destructive">{tr(problem)}</p>}
          </div>
          <div className="grid gap-1.5">
            <Label>{tr("Từ branch")}</Label>
            <PickSelect label={tr("Từ branch")} size="default" value={base} onChange={setBase} options={bases} />
          </div>
          <label className="flex items-center gap-2 text-sm">
            <Checkbox checked={switchTo} onCheckedChange={(v) => setSwitchTo(v === true)} />
            {tr("Chuyển sang branch mới")}
          </label>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {tr("Hủy")}
            </Button>
            <Button type="submit" disabled={!ok}>
              {tr("Tạo branch")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function RenameDialog({ from, onRename, onClose }: { from: string; onRename: (to: string) => void; onClose: () => void }) {
  const [to, setTo] = useState(from);
  const problem = branchNameProblem(to);
  const ok = to.trim() !== "" && to.trim() !== from && !problem;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{tr("Đổi tên branch")}</DialogTitle>
          <DialogDescription>{tr("Chỉ đổi được branch chưa push.")}</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (ok) onRename(to.trim());
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor="branch-rename">{tr("Tên mới")}</Label>
            <Input id="branch-rename" autoFocus value={to} aria-invalid={!!problem || undefined} onChange={(e) => setTo(e.target.value)} />
            {problem && <p className="text-xs text-destructive">{tr(problem)}</p>}
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {tr("Hủy")}
            </Button>
            <Button type="submit" disabled={!ok}>
              {tr("Đổi tên")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
