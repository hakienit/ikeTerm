// The give dialog of a Việc (docs/v1-5-board-actions-spec.md 3.2, 12.3): it reads the whole Việc when it opens (the board card holds no description or
// criteria), shows everything that will be sent, and gives it as one Lượt giao (task_create, item_link, execution_run) or as a workflow run of the host
// (one wfrun_start that carries the Việc's id), then the move to Đang làm. Opened from the card menu and from the detail page. Every text from the host or from the Việc is a JSX text child, never markup or a link.
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { CodeBlock } from "@/components/ui/code-block";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { RadioCard, RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { RunSettingsFields } from "@/components/RunSettingsFields";
import { SandboxWarning } from "@/components/SandboxGuard";
import { GiveRoles, NoRoleLine } from "@/components/agents/GiveRoles";
import { focusBack } from "@/components/viec/ViecDialogs";
import { tr } from "@/lib/i18n";
import { fenceNote, fillPlaces, noPlaces, waitingOf, waitsMessage, type Fenced } from "@/lib/places";
import type { Task } from "@/lib/tasks";
import { toast } from "@/lib/toast";
import { itemDetail, itemGet, itemLink, itemMove, replaceOnDemand } from "@/lib/useViec";
import { asHostError, canLinkTo, type ItemCard, type WorkItem } from "@/lib/viec";
import type { MadeWorktree } from "@/lib/viecGive";
import {
  KEY_RE,
  ROUTE_A_MAX,
  ROUTE_B_MAX,
  canStartWorkflow,
  cleanText,
  giveLevel,
  giveFlows,
  giveRoute,
  giveGoing,
  newestKey,
  type FreshNewest,
  giveText,
  giveWorktreeName,
  parseGivePrefs,
  rememberGive,
  reusableWorktree,
  routeAArgs,
  routeBArgs,
  setGiveTranslator,
  settingsToKeep,
} from "@/lib/viecGive";
import { LOCAL_HOST, RUN_SETTINGS_KEY, parseRunSettings, settingsErrors, type RunSettings, type WorkflowSummary } from "@/lib/workflows";
import { basename } from "@/lib/worktrees";
import type { Branches, HostStatus, Worktree } from "@/types";

setGiveTranslator(tr);

/** A nonce for one open of the dialog: the text shown and the text sent hold the same marks. */
const makeNonce = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, "0")).join("");

const saved = (): string | null => {
  try {
    return localStorage.getItem(RUN_SETTINGS_KEY);
  } catch {
    return null;
  }
};

/** Where the workflow last given to is kept, per repo. */
const GIVE_KEY = "iketerm.viecGive";
const savedGive = (): string | null => {
  try {
    return localStorage.getItem(GIVE_KEY);
  } catch {
    return null;
  }
};

type Folder = "worktree" | "repo";

/**
 * `card` is the Việc as the board shows it, `off` the host not ready. `after` is called once a call that wrote on the host has settled, refused or not: with the
 * Việc's id only when its move was written (that changes `updated_at`), else with none (a link or a run does not).
 */
export function ViecGive({
  card,
  off,
  onClose,
  after,
  returnTo,
}: {
  card: ItemCard;
  off: boolean;
  onClose: () => void;
  after: (id?: string) => void;
  returnTo?: HTMLElement | null;
}) {
  const [item, setItem] = useState<WorkItem | null>(null);
  const [set, setSet] = useState<RunSettings | null>(null);
  const [note, setNote] = useState("");
  const [folder, setFolder] = useState<Folder>("worktree");
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [gave, setGave] = useState(false);
  const [nonce] = useState(makeNonce);
  /** The host's status (the cap `itemStart`): undefined until it answers, null when it could not be read. */
  const [hs, setHs] = useState<HostStatus | null | undefined>(undefined);
  /** The workflows of this machine's host that can be given to (none of an extension); null until read, empty when it could not be read. */
  const [flows, setFlows] = useState<WorkflowSummary[] | null>(null);
  const [flowsError, setFlowsError] = useState(false);
  /** The Việc's newest Lượt giao as this dialog read it itself (the board's copy of a card on a "Cũ hơn" page is never read again); null until a read answered. */
  const [fresh, setFresh] = useState<FreshNewest | null>(null);
  /** A read of the Việc failed (when the dialog opened, or after a start that may have made a run): Giao stays off until a read answers. */
  const [unread, setUnread] = useState(false);
  /** The number of the latest read: an older answer is dropped. */
  const readSeq = useRef(0);
  const [reading, setReading] = useState(false);
  /** A Lượt giao of this Việc waits for a place (V3-5): it is not given a second time. */
  const [waits, setWaits] = useState(false);
  /** The host's words when the list of waits could not be read. */
  const [listError, setListError] = useState<string | null>(null);
  /** Whether the host keeps a list of waits; null until it answered. A host with none is not asked again. */
  const hasList = useRef<boolean | null>(null);
  const newestNow = useRef(card.newest);
  newestNow.current = card.newest;
  /** What the owner picked as the route; null while nothing was picked (the default of the repo then holds). */
  const [pick, setPick] = useState<string | null>(null);
  const [prefs] = useState(() => parseGivePrefs(savedGive()));
  const flight = useRef(false);
  /** The settings as the owner saved them, before the cap of the level. */
  const savedSet = useRef<RunSettings | null>(null);
  /** The settings the dialog opened with (capped). */
  const openedSet = useRef<RunSettings | null>(null);
  /** The worktree made by this open of the dialog: a retry after a refusal works in it (when the Việc's repo is still the one it is of), and does not make another. */
  const madeRef = useRef<MadeWorktree | null>(null);

  // the Việc as the host holds it: the text, the repo, the key, the source and the status and revision of the move all come from this answer
  useEffect(() => {
    let live = true;
    itemGet({ id: card.item.id }).then(
      ({ item: it }) => {
        if (!live) return;
        const was = parseRunSettings(saved());
        const s = giveLevel(was, it);
        savedSet.current = was;
        openedSet.current = s;
        setItem(it);
        setSet(s);
      },
      (e) => live && setErrors([asHostError(e).message]),
    );
    return () => {
      live = false;
    };
  }, [card.item.id]);

  useEffect(() => {
    let live = true;
    invoke<HostStatus>("host_status").then(
      (s) => live && setHs(s),
      () => live && setHs(null),
    );
    invoke<WorkflowSummary[]>("workflow_list").then(
      (w) => live && setFlows(giveFlows(w)),
      () => live && (setFlows([]), setFlowsError(true)),
    );
    void readFresh().then((ok) => !ok && setUnread(true));
    return () => {
      live = false;
    };
  }, []);

  /**
   * One read of this Việc's card of its own (not the board's shared one): its newest Lượt giao is kept with the key of the board's copy at send time, and the
   * board's copy on a "Cũ hơn" page is replaced. The list of waits is read first. Only the latest read counts; an older one answers "older" and changes
   * nothing (the latest decides `unread`). null: a read failed.
   */
  async function readFresh(): Promise<(FreshNewest & { waits: boolean }) | "older" | null> {
    const seq = ++readSeq.current;
    const base = newestKey(newestNow.current);
    setReading(true);
    let listed = false;
    try {
      // the list before the Việc, never beside it: a start between the two reads then shows as waiting
      const places = hasList.current === false ? null : await invoke<unknown>("host_place_list").then(fillPlaces, noPlaces);
      listed = true;
      if (seq !== readSeq.current) return "older";
      hasList.current = places !== null;
      setListError(null);
      const d = await itemDetail({ id: card.item.id });
      if (seq !== readSeq.current) return "older";
      if (!d) return null;
      const read = { newest: d.card.newest, base, waits: !!places?.waiting.some((w) => w.request && d.tasks.some((t) => t.id === w.task)) };
      setFresh({ newest: read.newest, base });
      setWaits(read.waits);
      replaceOnDemand(d.card);
      setUnread(false);
      return read;
    } catch (e) {
      if (seq !== readSeq.current) return "older";
      // the list's refusal is the host's words as text (`noPlaces`)
      if (!listed) setListError(String(e));
      return null;
    } finally {
      if (seq === readSeq.current) setReading(false);
    }
  }

  const cap = canStartWorkflow(hs ?? null);
  const route = giveRoute(pick, prefs, item?.repo ?? null, flows, cap);
  const byWorkflow = route !== "none";
  const text = useMemo(
    () => (item ? giveText(item, note, byWorkflow ? ROUTE_B_MAX : ROUTE_A_MAX, nonce, byWorkflow ? "workflow" : "none") : ""),
    [item, note, nonce, byWorkflow],
  );
  const problems = set ? settingsErrors(set) : {};
  const stale = item !== null && !canLinkTo(item);
  const shown = item ?? card.item;
  // a Việc whose newest run is going is not given a second time (D6), a workflow run linked to it included. The board's copy follows the polls (not for a card
  // on a "Cũ hơn" page), so the dialog also reads the Việc itself; this also holds after a start whose answer was lost
  const going = giveGoing(card.newest, fresh);
  // the route is known (both reads settled) before Giao is on
  const can =
    !off &&
    !busy &&
    !gave &&
    !going &&
    !waits &&
    !unread &&
    fresh !== null &&
    hs !== undefined &&
    flows !== null &&
    item !== null &&
    set !== null &&
    !stale &&
    Object.keys(problems).length === 0;

  // one refusal of both reads is shown once
  const said = errors.filter((m) => !(unread && m === listError));

  async function give() {
    if (flight.current || !can || !item || !set) return;
    flight.current = true;
    setBusy(true);
    setErrors([]);
    /** What is shown for a refusal: the words, then where the worktree made stays (the app never deletes it). */
    const refuse = (...words: string[]) =>
      setErrors([...words, ...(madeRef.current ? [tr("Worktree đã tạo vẫn còn ở {path}.", { path: madeRef.current.path })] : [])]);
    try {
      const repo = item.repo;
      if (!KEY_RE.test(item.key) || !repo) return refuse(tr("Mã Việc không hợp lệ hoặc Việc chưa có repo: không giao được."));
      // a host with a limit of runs: both reads once more before anything is sent, for a wait made since the dialog opened
      if (hasList.current) {
        const now = await readFresh();
        if (!now) return setUnread(true);
        if (now === "older" || now.waits || giveGoing(newestNow.current, now)) return;
      }
      let cwd = repo;
      const again = reusableWorktree(madeRef.current, repo);
      if (folder === "worktree" && again) cwd = again;
      else if (folder === "worktree") {
        try {
          const [trees, branches] = await Promise.all([invoke<Worktree[]>("worktree_list", { repo }), invoke<Branches>("git_branches", { path: repo })]);
          const name = giveWorktreeName(item.key, new Date(), [...trees.map((w) => basename(w.path)), ...branches.local]);
          if (!name) return refuse(tr("Không đặt được tên worktree cho Việc này."));
          const made1 = await invoke<Worktree>("worktree_add", { repo, name, branch: name, base: null, auto: false });
          madeRef.current = { repo, path: made1.path };
          cwd = made1.path;
        } catch (e) {
          return refuse(asHostError(e).message);
        }
      }
      /** The host kept the start until there is a place. */
      let waiting = false;
      if (byWorkflow) {
        // one call: the host checks the Việc, makes the run and links its root in that command; a refusal made nothing, so nothing is undone
        try {
          await invoke("wfrun_start", routeBArgs(item, route, text, cwd, set));
        } catch (e) {
          // the host made nothing, or its answer was lost and it made and linked the run: read the Việc before Giao can be pressed again (a read that fails keeps it off)
          if (!(await readFresh())) setUnread(true);
          after();
          return refuse(asHostError(e).message);
        }
      } else {
        const a = routeAArgs(item, text, cwd, set);
        let id: string;
        try {
          id = (await invoke<Task>("task_create", a.create)).id;
        } catch (e) {
          return refuse(asHostError(e).message);
        }
        // which call failed decides what is undone; the words of the host decide nothing
        const undo = async (why: unknown) => {
          const words = [asHostError(why).message];
          let cancelFailed = false;
          try {
            await invoke("task_cancel", { id });
          } catch (e) {
            cancelFailed = true;
            words.push(asHostError(e).message);
          }
          // a Lượt giao that could not be cancelled may still go: read the Việc before Giao can be pressed again
          if (cancelFailed && !(await readFresh())) setUnread(true);
          refuse(...words);
          after();
        };
        try {
          await itemLink({ item: item.id, task: id });
        } catch (e) {
          // the Việc may have changed since the dialog read it: read it again, so that Giao turns off when it can no longer be given
          await itemGet({ id: item.id }).then(
            ({ item: now }) => setItem(now),
            () => undefined,
          );
          return await undo(e);
        }
        try {
          // a start that waits is not a refusal: the Task stays, and the Việc moves as after a run
          waiting = !!waitingOf(await invoke("execution_run", a.run(id)));
        } catch (e) {
          return await undo(e);
        }
      }
      // what worked is remembered for this repo: the workflow given to, or "no workflow" when the owner picked it; a route that fell back to none is not a choice
      if (byWorkflow || pick === "none") {
        try {
          localStorage.setItem(GIVE_KEY, JSON.stringify(rememberGive(parseGivePrefs(savedGive()), repo, byWorkflow ? route : null)));
        } catch {
          // only a convenience
        }
      }
      let moved = false;
      let warn: string | null = null;
      if (item.status !== "doing") {
        try {
          await itemMove({ id: item.id, to: "doing", shownStatus: item.status, shownRev: item.rev });
          moved = true;
        } catch (e) {
          const message = asHostError(e).message;
          warn = byWorkflow
            ? tr("Đã bắt đầu quy trình, nhưng chưa chuyển được Việc sang Đang làm: {message}", { message })
            : waiting
              ? tr("Lượt giao đang chờ chỗ chạy, nhưng chưa chuyển được Việc sang Đang làm: {message}", { message })
              : tr("Đã tạo và chạy Lượt giao, nhưng chưa chuyển được Việc sang Đang làm: {message}", { message });
        }
      }
      // what the owner changed in this dialog is kept for the next one; a give at the capped level writes nothing
      const keep = openedSet.current && savedSet.current ? settingsToKeep(set, openedSet.current, savedSet.current) : null;
      if (keep) {
        try {
          localStorage.setItem(RUN_SETTINGS_KEY, JSON.stringify(keep));
        } catch {
          // only a convenience
        }
      }
      // a give that moved nothing leaves the board's copy as it was: read the Việc so that the card says the run is going. When that read fails the board's copy
      // is stale, so the Việc's id is passed and its copy on a "Cũ hơn" page is dropped (the first pages follow their own poll)
      const unseen = !moved && !(await readFresh());
      after(moved || unseen ? item.id : undefined);
      // the fence, for the words about a start that waits: read after the move, which must not wait for it
      const sandbox = waiting ? await invoke<Fenced>("sandbox_get").catch(() => null) : null;
      if (warn) {
        setGave(true);
        const note = waiting ? fenceNote(tr, sandbox) : "";
        setErrors(note ? [warn, note] : [warn]);
      } else {
        if (waiting) toast.info(waitsMessage(tr, { host: tr("Máy này"), key: item.key, sandbox }), { life: 10_000 });
        onClose();
      }
    } finally {
      flight.current = false;
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl" data-testid="viec-give-dialog" {...focusBack(returnTo)}>
        <DialogHeader>
          <DialogTitle>{tr("Giao Việc cho agent")}</DialogTitle>
          <DialogDescription>
            {byWorkflow
              ? tr("Việc chạy thành một lần chạy quy trình trên host, nên vẫn chạy khi bạn đóng ikeTerm.")
              : tr("Việc chạy thành một Lượt giao trên host, nên vẫn chạy khi bạn đóng ikeTerm.")}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-0.5 text-xs">
          <span className="min-w-0 break-words">
            <span className="font-mono" data-testid="viec-give-key">
              {shown.key}
            </span>{" "}
            · <span data-testid="viec-give-title">{cleanText(shown.title)}</span>
          </span>
          <span className="break-all text-muted-foreground" data-testid="viec-give-repo">
            {shown.repo ?? tr("chưa có repo")}
          </span>
        </div>

        {off && (
          <Alert variant="warning">
            <AlertDescription>{tr("Host chưa sẵn sàng. Chưa giao được cho tới khi host trả lời.")}</AlertDescription>
          </Alert>
        )}
        {going && (
          <Alert variant="warning" data-testid="viec-give-going">
            <AlertDescription>{tr("Việc này đang có lần chạy đang diễn ra: chưa giao thêm được cho tới khi nó xong.")}</AlertDescription>
          </Alert>
        )}
        {waits && !going && (
          <Alert variant="warning" data-testid="viec-give-waiting">
            <AlertDescription>{tr("Việc này đang có Lượt giao chờ chỗ chạy. Muốn giao lại thì hủy lệnh chờ ở Trang chủ.")}</AlertDescription>
          </Alert>
        )}
        {unread && (
          <Alert variant="warning" data-testid="viec-give-unread">
            <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
              <span className="grid min-w-0 gap-1 break-words">
                <span>{tr("Không đọc được trạng thái Việc: bấm Đọc lại trước khi giao lại")}</span>
                {listError && <span>{listError}</span>}
              </span>
              <Button size="xs" variant="outline" disabled={busy || reading} onClick={() => void readFresh().then((ok) => !ok && setUnread(true))}>
                {tr("Đọc lại")}
              </Button>
            </AlertDescription>
          </Alert>
        )}
        {stale && (
          <Alert variant="warning" data-testid="viec-give-stale">
            <AlertDescription>{tr("Việc này không còn giao được: trạng thái hoặc repo đã đổi.")}</AlertDescription>
          </Alert>
        )}
        {said.length > 0 && (
          <Alert variant="error" role="alert" data-testid="viec-give-error">
            <AlertDescription className="grid gap-1 text-state-error">
              {said.map((m, i) => (
                <span key={i} className="break-words">
                  {m}
                </span>
              ))}
            </AlertDescription>
          </Alert>
        )}
        <SandboxWarning hostId={LOCAL_HOST} />
        <GiveRoles item={item ?? card.item} flows={flows} />

        <div className="grid gap-1.5 text-sm">
          <span className="font-semibold">{tr("Cách chạy")}</span>
          <RadioGroup value={route} onValueChange={setPick} aria-label={tr("Cách chạy")} className="gap-1.5" data-testid="viec-give-route">
            <RadioCard>
              <RadioGroupItem value="none" className="mt-1" data-testid="viec-give-route-none" disabled={busy || gave} />
              <span>
                <span className="font-semibold">{tr("Không dùng quy trình")}</span>
                <br />
                <span className="text-xs text-muted-foreground">{tr("Một Lượt giao chạy ngay trong thư mục đã chọn.")}</span>
                {/* mandatory (Q36 a): shown for every Việc with a typed assignee, plain text, never collapsed */}
                <NoRoleLine item={item ?? card.item} />
              </span>
            </RadioCard>
            {(flows ?? []).map((w) => (
              <RadioCard key={w.id}>
                <RadioGroupItem value={w.id} className="mt-1" data-testid={`viec-give-route-${w.id}`} disabled={busy || gave || !cap} />
                <span className="min-w-0 break-words">
                  <span className="font-semibold">{w.name}</span>
                  <br />
                  <span className="text-xs text-muted-foreground">{tr("{stages} giai đoạn, {steps} bước", { stages: w.stages, steps: w.steps })}</span>
                </span>
              </RadioCard>
            ))}
          </RadioGroup>
          {flows === null && <p className="text-xs text-muted-foreground">{tr("Đang đọc danh sách quy trình…")}</p>}
          {flowsError && (
            <p className="text-xs text-muted-foreground" data-testid="viec-give-flows-error">
              {tr("Không đọc được danh sách quy trình")}
            </p>
          )}
          {!off && hs === null && (
            <p className="text-xs text-muted-foreground" data-testid="viec-give-status-error">
              {tr("Không đọc được trạng thái host")}
            </p>
          )}
          {!off && hs?.mode === "host" && !cap && flows !== null && flows.length > 0 && (
            <p className="text-xs text-state-waiting" data-testid="viec-give-no-cap">
              {tr(
                "Host đang chạy là bản cũ, chưa giao được Việc cho quy trình. Thoát ikeTerm và đợi host cũ tự dừng (khoảng 10 phút khi không còn terminal, lần chạy hay kết nối nào), rồi mở lại.",
              )}
            </p>
          )}
        </div>

        <div className="grid gap-1.5 text-sm">
          <span className="font-semibold">{tr("Thư mục chạy")}</span>
          <RadioGroup
            value={folder}
            onValueChange={(v) => setFolder(v as Folder)}
            aria-label={tr("Thư mục chạy")}
            className="gap-1.5"
            data-testid="viec-give-folder"
          >
            <RadioCard>
              <RadioGroupItem value="worktree" className="mt-1" data-testid="viec-give-folder-worktree" disabled={busy || gave} />
              <span>
                <span className="font-semibold">{tr("Worktree mới của repo")}</span>
                <br />
                <span className="text-xs text-muted-foreground">{tr("Tên theo mã Việc và giờ giao; thư mục của repo không bị đụng tới.")}</span>
              </span>
            </RadioCard>
            <RadioCard>
              <RadioGroupItem value="repo" className="mt-1" data-testid="viec-give-folder-repo" disabled={busy || gave} />
              <span>
                <span className="font-semibold">{tr("Thư mục của repo")}</span>
                <br />
                <span className="break-all text-xs text-muted-foreground">{shown.repo ?? ""}</span>
              </span>
            </RadioCard>
          </RadioGroup>
          {folder === "worktree" && (
            <p className="text-xs text-muted-foreground" data-testid="viec-give-no-setup">
              {tr("Worktree mới không chạy lệnh sau khi tạo của repo (ví dụ cài đặt). Lần chạy được sửa tệp có thể thiếu thư viện.")}
            </p>
          )}
        </div>

        {set === null ? (
          !errors.length && <p className="text-xs text-muted-foreground">{tr("Đang đọc…")}</p>
        ) : (
          <>
            <RunSettingsFields set={set} change={(p) => setSet((x) => (x ? { ...x, ...p } : x))} errors={problems} task={!byWorkflow} />
            <label className="grid gap-1.5 text-sm">
              <span className="font-semibold">{tr("Lời nhắn của bạn (tùy chọn)")}</span>
              <Textarea rows={2} value={note} data-testid="viec-give-note" disabled={busy || gave} onChange={(e) => setNote(e.target.value)} />
              <span className="text-xs text-muted-foreground">{tr("Nằm ngoài khung dữ liệu của Việc và không được lưu lại.")}</span>
            </label>
            <div className="grid gap-1.5 text-sm">
              <span className="font-semibold">{tr("Văn bản sẽ gửi cho agent")}</span>
              <CodeBlock className="max-h-60" data-testid="viec-give-text">
                {text}
              </CodeBlock>
            </div>
          </>
        )}

        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {gave ? tr("Đóng") : tr("Hủy")}
          </Button>
          <Button data-testid="viec-give-confirm" disabled={!can} onClick={() => void give()}>
            {busy ? tr("Đang giao…") : tr("Giao")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
