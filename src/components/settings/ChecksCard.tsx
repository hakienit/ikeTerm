import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ArrowDown, ArrowUp, CircleDashed, Plus, ShieldCheck, ShieldOff, Trash2, TriangleAlert } from "lucide-react";
import { PickSelect } from "@/components/PickSelect";
import { useConfirmLeave, useDraft } from "@/components/settings/draftGuard";
import { Card, SettingRow } from "@/components/settings/ui";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import {
  networkLine,
  runsNone,
  fenceHelp,
  noRunWords,
  arrived,
  fillChecks,
  formOf,
  formOk,
  isEmpty,
  MAX_CHECKS,
  PREPARE_MINUTES,
  newRow,
  prepareProblem,
  rowProblem,
  sameForm,
  suggestion,
  toSave,
  visibleCommand,
  voidWhy,
  type CheckForm,
  type CheckRow,
  noFenceWords,
} from "@/lib/checks";
import { moveStage } from "@/lib/framework";
import { hostArgs } from "@/lib/hostMonitors";
import { tr } from "@/lib/i18n";
import type { RemoteHost } from "@/lib/remoteHosts";
import { visible } from "@/lib/transcript";
import { asHostError } from "@/lib/viec";
import { LOCAL_HOST } from "@/lib/workflows";
import { basename } from "@/lib/worktrees";
import { heldFocus, useAskWhenClear } from "@/lib/useAskWhenClear";
import type { CheckList, CheckSave, CheckSaved, HostStatus, RepoScripts } from "@/types";

const KEYWORDS = "check typecheck lint test build duyệt approve kiểm tra";
/** Settings is one form: Enter in a field of this card must not save the page's settings. */
const noSubmit = (e: React.KeyboardEvent) => e.key === "Enter" && e.preventDefault();

/**
 * "Kiểm tra" under Settings, Worktree (V4-1, AC1 to AC3, AC10): the check list of one repo on one host, and its approval. It has its own save,
 * apart from the page's. Saving and approving are one act: the question shows every command as it will run.
 */
export function ChecksCard({ repo, repos }: { repo: string | null; repos: string[] }) {
  const [hosts, setHosts] = useState<RemoteHost[]>([]);
  /** Every list of the remote host shown, for its picker. */
  const [lists, setLists] = useState<CheckList[]>([]);
  const [hostId, setHostId] = useState(LOCAL_HOST);
  const [local, setLocal] = useState(repo ?? repos[0] ?? "");
  const [remote, setRemote] = useState("");
  const confirmLeave = useConfirmLeave();
  useEffect(() => {
    invoke<RemoteHost[]>("remote_hosts").then(
      (all) => setHosts(Array.isArray(all) ? all : []),
      () => {},
    );
  }, []);
  const path = hostId === LOCAL_HOST ? local : remote;
  /** Another host or repo drops what was typed, so it asks first. */
  const to = (move: () => void) => confirmLeave().then((ok) => (ok && move(), ok));
  const folders = [...new Set([...(repo ? [repo] : []), ...repos])];
  return (
    <div data-testid="checks-card">
      <Card title={tr("Kiểm tra")}>
        {(hosts.length > 0 || folders.length > 0) && (
          <SettingRow title={tr("Repo cần kiểm tra")} keywords={KEYWORDS} stacked>
            <div className="flex flex-wrap items-center gap-2">
              {hosts.length > 0 && (
                <div className="w-48 max-w-full">
                  <PickSelect
                    value={hostId}
                    onChange={(id) => to(() => (setHostId(id), setRemote(""), setLists([])))}
                    label={tr("Máy")}
                    options={[[LOCAL_HOST, tr("Máy này")] as [string, string], ...hosts.map((h) => [h.id, h.name] as [string, string])]}
                  />
                </div>
              )}
              {hostId === LOCAL_HOST ? (
                folders.length > 0 && (
                  <div className="w-64 max-w-full">
                    <PickSelect
                      value={local}
                      onChange={(next) => to(() => setLocal(next))}
                      label={tr("Repo")}
                      options={folders.map((f) => [f, basename(f)] as [string, string])}
                    />
                  </div>
                )
              ) : (
                <RemoteRepo
                  key={hostId}
                  value={remote}
                  lists={lists}
                  onPick={(next) => (next === remote ? Promise.resolve(true) : to(() => setRemote(next)))}
                />
              )}
            </div>
          </SettingRow>
        )}
        <Editor key={`${hostId}\n${path}`} hostId={hostId} repo={path} onLists={setLists} />
      </Card>
    </div>
  );
}

/** A repo of a remote host: its path typed (Enter or leaving the field takes it), or one that has a list there. */
function RemoteRepo({ value, lists, onPick }: { value: string; lists: CheckList[]; onPick: (path: string) => Promise<boolean> }) {
  const [text, setText] = useState(value);
  /** The leave question takes the focus, and the field's blur must not ask it a second time. */
  const asking = useRef(false);
  function pick(path: string) {
    if (asking.current) return;
    asking.current = true;
    void onPick(path).then((ok) => {
      asking.current = false;
      if (!ok) setText(value);
    });
  }
  return (
    <>
      <Input
        aria-label={tr("Đường dẫn repo trên host")}
        placeholder={tr("Đường dẫn repo trên host")}
        className="w-64 max-w-full font-mono"
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => pick(text.trim())}
        onKeyDown={(e) => {
          if (e.key !== "Enter") return;
          e.preventDefault(); // the page is one form: Enter here must not save the page's settings
          pick(text.trim());
        }}
      />
      {lists.length > 0 && (
        <div className="w-64 max-w-full">
          <PickSelect
            value={lists.some((l) => l.repo === value) ? value : ""}
            onChange={(path) => (setText(path), pick(path))}
            label={tr("Repo đã có danh sách")}
            placeholder={tr("Repo đã có danh sách")}
            options={lists.map((l) => [l.repo, visible(l.repo)] as [string, string])}
          />
        </div>
      )}
    </>
  );
}

type Read =
  | { phase: "reading" }
  | { phase: "old" }
  | { phase: "down" }
  | { phase: "failed"; error: string }
  | { phase: "ready"; canFence: boolean; canRun: boolean; os: string | null; main: string | null };

const oldHost = () => tr(noRunWords(null));

/** The list of one host and repo. Mounted again for another one, so nothing of the last one is left. */
function Editor({ hostId, repo, onLists }: { hostId: string; repo: string; onLists: (lists: CheckList[]) => void }) {
  const [read, setRead] = useState<Read>({ phase: "reading" });
  const [stored, setStored] = useState<CheckList | null>(null);
  const [form, setForm] = useState<CheckForm>(() => formOf(null));
  /** What the form showed when it was read or saved: leaving a form that differs from it asks. */
  const [first, setFirst] = useState<CheckForm>(() => formOf(null));
  const [asking, setAsking] = useState<CheckSave | null>(null);
  const [saving, setSaving] = useState(false);
  const [checking, setChecking] = useState(false);
  const edits = useRef(0);
  const [refusal, setRefusal] = useState<string | null>(null);
  const [turn, setTurn] = useState(0);
  const state = useRef<HTMLDivElement>(null);

  const fetchList = (path: string) => invoke("host_check_list", { ...hostArgs(hostId), args: path ? { repo: path } : {} }).then(fillChecks);
  const show = (next: CheckForm) => (setForm(next), setFirst(next));

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        // this machine's host says by itself that it is not up: the card waits, and does not call it old
        if (hostId === LOCAL_HOST) {
          const host = await invoke<HostStatus>("host_status").catch(() => null);
          if (host?.checks === null) return live ? setRead({ phase: "down" }) : undefined;
        }
        const own = repo ? await fetchList(repo) : null;
        // a remote host's picker offers every list it has; with no path typed this is also what says whether the host can do it
        const all = hostId !== LOCAL_HOST || !repo ? await fetchList("") : null;
        const list = own?.lists[0] ?? null;
        // AC2: only for a repo of this machine that has no list, and only what the app itself guesses
        const guess = !list && repo && hostId === LOCAL_HOST ? await invoke<RepoScripts>("repo_scripts", { path: repo }).catch(() => null) : null;
        if (!live) return;
        setStored(list);
        show(list ? formOf(list) : suggestion(guess));
        if (all && hostId !== LOCAL_HOST) onLists(all.lists);
        setRead({ phase: "ready", canFence: (own ?? all)!.canFence, canRun: (own ?? all)!.canRun, os: (own ?? all)!.os, main: own?.repo ?? null });
      } catch (e) {
        if (!live) return;
        const { code, message } = asHostError(e);
        setRead(code === "host_too_old" ? { phase: "old" } : code === "no_host" ? { phase: "down" } : { phase: "failed", error: message });
      }
    })();
    return () => void (live = false);
  }, [turn]); // eslint-disable-line react-hooks/exhaustive-deps -- the host and the repo are this mount's

  /** The host names no repo for the folder, and holds no list for it: it would refuse any save, so there is no form. */
  const outside = read.phase === "ready" && !!repo && read.main === null;
  const ready = read.phase === "ready" && !!repo && !outside;
  /** The path the question names and the save sends. */
  const target = (read.phase === "ready" && read.main) || stored?.repo || repo;
  /** Differs from what the host holds: suggested rows too. */
  const unsaved = !sameForm(form, formOf(stored));
  useDraft(ready && !sameForm(form, first), tr("danh sách kiểm tra"));
  const approved = stored?.state === "approved";
  const voided = stored?.state === "void";
  const removing = isEmpty(form);
  const canSave = ready && !saving && (unsaved || voided) && !(removing && !stored) && formOk(tr, form);

  const set = (patch: Partial<CheckForm>) => (edits.current++, setAsking(null), setForm((f) => ({ ...f, ...patch })), setRefusal(null));
  const setRow = (id: number, patch: Partial<CheckRow>) => set({ checks: form.checks.map((c) => (c.id === id ? { ...c, ...patch } : c)) });
  function move(i: number, by: -1 | 1) {
    const { id } = form.checks[i];
    set({ checks: moveStage(form.checks, i, by) });
    // focus stays with the row that moved; at an end its button is off, so the other one takes it
    requestAnimationFrame(() => {
      const [same, other] = (by < 0 ? ["up", "down"] : ["down", "up"]).map((d) => document.getElementById(`check-${id}-${d}`));
      ((same as HTMLButtonElement | null)?.disabled ? other : same)?.focus();
    });
  }

  /** A folder can come to be another repo: the next question names what the host says it leads to now. */
  const follow = (now: ReturnType<typeof fillChecks>) =>
    setRead((r) => (r.phase === "ready" ? { ...r, main: now.repo, canFence: now.canFence, canRun: now.canRun, os: now.os } : r));

  function saved(list: CheckList | null) {
    setStored(list);
    show(formOf(list));
    setRefusal(null);
    setAsking(null);
    // a remote host's picker names the repos that have a list
    if (hostId !== LOCAL_HOST)
      void fetchList("").then(
        (all) => onLists(all.lists),
        () => {},
      );
  }

  /** Whether the host fences, runs checks and reaches the network can change while the card is open: the question says what a fresh read says.
   * The folder it names stays the card's, and the host refuses it if it has moved. */
  async function askToSave() {
    if (checking) return;
    setRefusal(null);
    setChecking(true);
    const at = edits.current;
    try {
      const { canFence, canRun, os } = await fetchList(repo);
      setRead((r) => (r.phase === "ready" ? { ...r, canFence, canRun, os } : r));
      // edited while the host answered: what was pressed for is not what stands now
      if (edits.current === at) setAsking(toSave(target, form, canFence));
    } catch (e) {
      const { code, message } = asHostError(e);
      if (code === "host_too_old") setRead({ phase: "old" });
      else setRefusal(message);
    } finally {
      setChecking(false);
    }
  }

  async function save(sent: CheckSave) {
    setSaving(true);
    setRefusal(null);
    try {
      const { list } = await invoke<CheckSaved>("host_check_save", { ...hostArgs(hostId), args: sent });
      if (sent.checks.length) return saved(list);
      // removed: the folder may be another repo now, with a list of its own
      const now = await fetchList(sent.repo).catch(() => null);
      if (now) follow(now);
      saved(now?.lists[0] ?? null);
    } catch (e) {
      const { code, message } = asHostError(e);
      if (code === "host_too_old") {
        setAsking(null);
        setRead({ phase: "old" });
        return;
      }
      // no word of a failure before the list was read again: a save whose answer was lost may have arrived
      const now = await fetchList(sent.repo).catch(() => null);
      const held = now?.lists[0] ?? null;
      if (now) follow(now);
      if (now && arrived(sent, held)) return saved(held);
      // what the state line says is of the list as the host holds it now
      if (now) setStored(held);
      setAsking(null);
      setRefusal(message);
      // the host fences otherwise than the question said: ask again with what it says now
      if (now && now.canFence !== sent.canFence) setAsking({ ...sent, canFence: now.canFence });
    } finally {
      setSaving(false);
    }
  }

  // the read before the question takes a moment, and leaving can be asked about meanwhile: one question at a time
  const { now: asksNow, held } = useAskWhenClear(!!asking);
  const had = useRef<Element | null>(null);
  const removal = !!asking && !asking.checks.length;
  const network = asking && read.phase === "ready" ? networkLine(asking.canFence, read.canRun, read.os) : null;
  return (
    <SettingRow
      title={tr("Lệnh kiểm tra của repo")}
      description={tr("Danh sách lệnh như typecheck, lint, test, build mà bạn duyệt cho repo này, theo thứ tự chạy.")}
      keywords={KEYWORDS}
      stacked
    >
      <div className="flex flex-col gap-3">
        {repo && <p className="font-mono text-xs break-all text-muted-foreground">{visible(target)}</p>}

        {read.phase === "reading" && <p className="text-xs text-muted-foreground">{tr("Đang đọc…")}</p>}
        {read.phase === "old" && (
          <Alert variant="warning">
            <TriangleAlert />
            <AlertDescription className="text-xs">{oldHost()}</AlertDescription>
          </Alert>
        )}
        {(read.phase === "down" || read.phase === "failed") && (
          <Alert variant={read.phase === "down" ? "warning" : "error"} role="alert">
            <AlertDescription className="flex flex-wrap items-center gap-2 text-xs break-words">
              <span>{read.phase === "down" ? tr("Host chưa sẵn sàng.") : read.error}</span>
              <Button type="button" size="xs" variant="outline" onClick={() => (setRead({ phase: "reading" }), setTurn((t) => t + 1))}>
                {tr("Thử lại")}
              </Button>
            </AlertDescription>
          </Alert>
        )}
        {read.phase === "ready" && !repo && (
          <p className="text-xs text-muted-foreground">
            {hostId === LOCAL_HOST
              ? tr("Chưa có repo nào. Mở một repo ở sidebar trước.")
              : tr("Nhập đường dẫn repo trên host này, hoặc chọn repo đã có danh sách.")}
          </p>
        )}

        {outside && (
          <div ref={state} tabIndex={-1} className="rounded-md text-xs text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
            {tr("Thư mục này không nằm trong repo git, nên chưa đặt được kiểm tra.")}
          </div>
        )}

        {read.phase === "ready" && repo && !outside && (
          <>
            {!read.canFence && <FenceWarning hostId={hostId} canRun={read.canRun} os={read.os} />}
            <div
              ref={state}
              tabIndex={-1}
              data-testid="checks-state"
              className="flex flex-wrap items-center gap-2 rounded-md text-xs outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              {unsaved ? (
                <>
                  <Badge variant="outline">
                    <CircleDashed />
                    {tr("Chưa lưu")}
                  </Badge>
                  {approved && <span className="text-muted-foreground">{tr("Bản đã duyệt vẫn còn hiệu lực cho tới khi bạn lưu.")}</span>}
                </>
              ) : approved ? (
                <>
                  <ShieldCheck className="size-3.5 shrink-0 text-state-busy" />
                  <span className="text-muted-foreground">
                    {tr("Đã duyệt")}.{!read.canRun && ` ${tr(noRunWords(read.os))}`}
                  </span>
                </>
              ) : null}
              {voided && (
                <>
                  <Badge variant="waiting">
                    <TriangleAlert />
                    {tr("Cần duyệt lại")}
                  </Badge>
                  {voidWhy(stored?.void) && <span className="text-state-waiting">{tr(voidWhy(stored?.void)!)}</span>}
                </>
              )}
            </div>

            {!form.checks.length && !voided && <p className="text-xs text-muted-foreground">{tr("Repo này chưa có lệnh kiểm tra.")}</p>}
            <label className="flex flex-col gap-1 text-xs text-muted-foreground">
              {tr("Lệnh chuẩn bị (có thể để trống)")}
              <Input
                onKeyDown={noSubmit}
                data-testid="checks-prepare"
                className="font-mono text-foreground"
                value={form.prepare}
                aria-invalid={!!prepareProblem(tr, form)}
                onChange={(e) => set({ prepare: e.target.value })}
              />
              {prepareProblem(tr, form) && <span className="text-state-error">{prepareProblem(tr, form)}</span>}
            </label>

            {form.checks.map((c, i) => {
              const n = i + 1;
              const problem = rowProblem(tr, form.checks, i);
              return (
                <div key={c.id} data-testid={`checks-row-${n}`} className="@container flex flex-col gap-2 rounded-lg border p-2.5">
                  <div className="grid gap-2 @md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)_6rem]">
                    <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                      {tr("Tên")}
                      <Input onKeyDown={noSubmit} className="text-foreground" value={c.name} onChange={(e) => setRow(c.id, { name: e.target.value })} />
                    </label>
                    <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                      {tr("Lệnh")}
                      <Input
                        onKeyDown={noSubmit}
                        className="font-mono text-foreground"
                        value={c.command}
                        onChange={(e) => setRow(c.id, { command: e.target.value })}
                      />
                    </label>
                    <label className="flex flex-col gap-1 text-xs text-muted-foreground">
                      {tr("Tối đa (phút)")}
                      <Input
                        onKeyDown={noSubmit}
                        className="text-foreground"
                        inputMode="numeric"
                        value={c.minutes}
                        onChange={(e) => setRow(c.id, { minutes: e.target.value })}
                      />
                    </label>
                  </div>
                  {read.canRun && (
                    <div className="flex flex-col gap-1 text-xs text-muted-foreground">
                      <label className="flex flex-col gap-1">
                        {hostId === LOCAL_HOST ? tr("Mở cổng trên máy này") : tr("Mở cổng trên host này")}
                        <Input
                          onKeyDown={noSubmit}
                          aria-describedby={`check-${c.id}-ports`}
                          className="font-mono text-foreground"
                          value={c.ports}
                          onChange={(e) => setRow(c.id, { ports: e.target.value })}
                        />
                      </label>
                      <p id={`check-${c.id}-ports`}>
                        {tr("Chỉ cần khi host là macOS và kiểm tra tự mở máy chủ ở cổng cố định. Trên Linux, kiểm tra luôn có mạng riêng.")}
                      </p>
                    </div>
                  )}
                  {problem && <p className="text-xs text-state-error">{problem}</p>}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="flex items-center gap-2 text-xs">
                      <Switch checked={c.required} onCheckedChange={(required) => setRow(c.id, { required })} />
                      {tr("Bắt buộc")}
                    </label>
                    <span className="flex gap-0.5">
                      <Button
                        id={`check-${c.id}-up`}
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={tr("Đưa kiểm tra {n} lên", { n })}
                        disabled={i === 0}
                        onClick={() => move(i, -1)}
                      >
                        <ArrowUp />
                      </Button>
                      <Button
                        id={`check-${c.id}-down`}
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={tr("Đưa kiểm tra {n} xuống", { n })}
                        disabled={i === form.checks.length - 1}
                        onClick={() => move(i, 1)}
                      >
                        <ArrowDown />
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        aria-label={tr("Xóa kiểm tra {n}", { n })}
                        onClick={() => (state.current?.focus(), set({ checks: form.checks.filter((x) => x.id !== c.id) }))}
                      >
                        <Trash2 />
                      </Button>
                    </span>
                  </div>
                </div>
              );
            })}

            {refusal && (
              <Alert variant="error" role="alert">
                <AlertDescription className="text-xs break-words text-state-error">{refusal}</AlertDescription>
              </Alert>
            )}
            {held && (
              <p role="status" className="text-xs text-muted-foreground">
                {tr("Chưa lưu gì, đang chờ hỏi bạn")}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-testid="checks-add"
                disabled={form.checks.length >= MAX_CHECKS}
                onClick={() => {
                  if (form.checks.length + 1 >= MAX_CHECKS) state.current?.focus();
                  set({ checks: [...form.checks, newRow()] });
                }}
              >
                <Plus data-icon="inline-start" />
                {tr("Thêm kiểm tra")}
              </Button>
              {form.checks.length >= MAX_CHECKS && (
                <span className="text-xs text-muted-foreground">{tr("Tối đa {count} kiểm tra.", { count: MAX_CHECKS })}</span>
              )}
              <span className="flex-1" />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                data-testid="checks-discard"
                disabled={!unsaved || saving || checking}
                onClick={() => (setAsking(null), show(formOf(stored)), setRefusal(null))}
              >
                {tr("Bỏ thay đổi")}
              </Button>
              <Button type="button" size="sm" data-testid="checks-save" disabled={!canSave} onClick={() => void askToSave()}>
                {checking ? tr("Đang đọc…") : removing && stored ? tr("Bỏ danh sách") : tr("Lưu và duyệt")}
              </Button>
            </div>
          </>
        )}

        <Dialog open={asksNow} onOpenChange={(open) => !open && !saving && setAsking(null)}>
          {asking && (
            <DialogContent
              showCloseButton={false}
              data-testid="checks-ask"
              className="sm:max-w-lg"
              onOpenAutoFocus={() => (had.current = document.activeElement)}
              // back to where the keys were; after a save the button is off: the state line takes the focus
              onCloseAutoFocus={(e) => {
                e.preventDefault();
                // nothing had the focus: the state line takes it, no key acts on it, while the next Space on the save button would press it
                (heldFocus(had.current) ?? state.current)?.focus();
              }}
            >
              <DialogHeader>
                <DialogTitle className="break-words">
                  {removal
                    ? tr("Bỏ danh sách kiểm tra của {repo}?", { repo: visible(basename(asking.repo)) })
                    : tr("Duyệt lệnh kiểm tra của {repo}?", { repo: visible(basename(asking.repo)) })}
                </DialogTitle>
                <DialogDescription>
                  {removal
                    ? tr("Host bỏ danh sách đã duyệt của thư mục này.")
                    : tr("Đúng {count} lệnh này, không qua shell, cho thư mục sau và các worktree của nó.", {
                        count: asking.checks.length + (asking.prepare ? 1 : 0),
                      })}
                </DialogDescription>
              </DialogHeader>
              <p className="rounded-md bg-muted px-2 py-1.5 font-mono text-xs [overflow-wrap:anywhere]">{visible(asking.repo)}</p>
              {refusal && (
                <Alert variant="error">
                  <AlertDescription className="text-xs break-words text-state-error">{refusal}</AlertDescription>
                </Alert>
              )}
              {!removal && (
                <>
                  {!asking.canFence && (
                    <FenceWarning hostId={hostId} canRun={read.phase === "ready" && read.canRun} os={read.phase === "ready" ? read.os : null} />
                  )}
                  <ul className="flex flex-col gap-2">
                    {asking.prepare && (
                      <Command what={`${tr("Chuẩn bị")} · ${tr("tối đa {count} phút", { count: PREPARE_MINUTES })}`} command={asking.prepare} />
                    )}
                    {asking.checks.map((c) => (
                      <Command
                        key={c.name}
                        what={[
                          visible(c.name),
                          c.required ? tr("bắt buộc") : tr("không bắt buộc"),
                          tr("tối đa {count} phút", { count: c.minutes }),
                          c.localPorts && tr("mở cổng {ports}", { count: c.localPorts.length, ports: c.localPorts.join(", ") }),
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                        command={c.command}
                      />
                    ))}
                  </ul>
                  {network && <p className="text-xs text-muted-foreground">{tr(network)}</p>}
                </>
              )}
              <DialogFooter>
                <Button type="button" variant="outline" disabled={saving} onClick={() => setAsking(null)}>
                  {tr("Hủy")}
                </Button>
                <Button
                  type="button"
                  variant={removal ? "destructive" : "default"}
                  data-testid="checks-ask-yes"
                  disabled={saving}
                  onClick={() => void save(asking)}
                >
                  {saving ? tr("Đang lưu…") : removal ? tr("Bỏ danh sách") : tr("Lưu và duyệt")}
                </Button>
              </DialogFooter>
            </DialogContent>
          )}
        </Dialog>
      </div>
    </SettingRow>
  );
}

function FenceWarning({ hostId, canRun, os }: { hostId: string; canRun: boolean; os: string | null }) {
  /** The switch of the host's sandbox; null until the host answers, so no other cause is named first. */
  const [off, setOff] = useState<boolean | null>(null);
  useEffect(() => {
    invoke<{ off?: boolean } | null>("sandbox_get", hostArgs(hostId)).then(
      (s) => setOff(!!s?.off),
      () => setOff(false),
    );
  }, [hostId]);
  const help = off === null ? null : fenceHelp(os, off);
  if (runsNone(canRun, os)) return null;
  return (
    <Alert variant="warning">
      <ShieldOff />
      <AlertDescription className="text-xs">
        {tr(noFenceWords(hostId))}
        {help && ` ${tr(help)}`}
      </AlertDescription>
    </Alert>
  );
}

/** One command of the question, exactly as written: spaces kept, a hidden character shown. */
function Command({ what, command }: { what: string; command: string }) {
  return (
    <li className="flex flex-col gap-0.5">
      <span className="text-xs break-words text-muted-foreground">{what}</span>
      <code className="rounded-md bg-muted px-2 py-1.5 font-mono text-xs whitespace-pre-wrap">
        {/* each word is its own box: the line breaks between words, and inside one only when it is longer than the line */}
        {visibleCommand(command)
          .split(/( +)/)
          .map((part, i) =>
            i % 2 ? (
              part
            ) : (
              <span key={i} className="inline-block max-w-full [overflow-wrap:anywhere]">
                {part}
              </span>
            ),
          )}
      </code>
    </li>
  );
}
