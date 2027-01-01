// The Việc screen: the board, the list and the backlog of this machine's host (docs/v1-4-desktop-board-spec.md 3.2, 3.3, 13.3). It takes the place of
// the ticket board on a host that has Việc. Nothing is dragged: every move is by the card's menu and the keyboard. A card moves only when a read
// of the host answers. Every text from the host is a JSX text child, never markup or a link.
import { useRef, useState, type ReactNode } from "react";
import { ExternalLink, MoreHorizontal, Plus, RefreshCw, ScrollText, TriangleAlert } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card as Surface } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Segmented } from "@/components/ui/segmented";
import { Switch } from "@/components/ui/switch";
import { PickSelect } from "@/components/PickSelect";
import { usd } from "@/components/HostTimelineView";
import { ColumnRuleBox } from "@/components/viec/ColumnRuleBox";
import { ColumnRulesConvert } from "@/components/viec/ColumnRulesConvert";
import { ViecDetail } from "@/components/viec/ViecDetail";
import { CloseUnmet } from "@/components/viec/CloseUnmet";
import { BlockDialog, ViecForm } from "@/components/viec/ViecDialogs";
import { ViecGive } from "@/components/viec/ViecGive";
import { LeaveBacklogDialog, type LeaveAnswer } from "@/components/agents/LeaveBacklogDialog";
import { NEED_WORD, STATE_WORD, TYPE_WORD, word } from "@/components/viec/words";
import { tr } from "@/lib/i18n";
import { safeUrl } from "@/lib/trace";
import { visible, failureWords } from "@/lib/transcript";
import { toast } from "@/lib/toast";
import { useAskWhenClear } from "@/lib/useAskWhenClear";
import { itemBlock, itemClose, itemMove, itemUnmet, openLink, useViecBoard, useViecCaps, type ViecPrefs } from "@/lib/useViec";
import {
  ITEM_STATUSES,
  STATUS_WORD,
  actionFor,
  asHostError,
  blockArgs,
  cancelButton,
  type CheckUnmet,
  closeArgs,
  filterCards,
  moveArgs,
  type ItemCard,
  type ItemStatus,
  type ItemTarget,
  type WorkItem,
} from "@/lib/viec";
import { boardSet, columnName, hiddenWith, shownStatuses } from "@/lib/viecColumns";
import {
  armedCount,
  hiddenRules,
  isRuleStatus,
  noticeShown,
  offerShown,
  refusalLine,
  retireBoards,
  ruleOf,
  stateWord,
  type ColumnRule,
  type RuleStatus,
} from "@/lib/columnRules";
import type { ColumnRulesApi } from "@/lib/useColumnRules";
import type { Framework } from "@/lib/framework";
import { canGive } from "@/lib/viecGive";
import { cardMark, giveBlockWords } from "@/lib/agentBoard";
import { leaveAsks, ruleState } from "@/lib/leaveBacklog";
import { cn } from "@/lib/utils";
import { basename } from "@/lib/worktrees";

const OPEN: ItemStatus[] = ["todo", "doing", "review"];
const MOVES: ItemStatus[] = ["todo", "doing", "review", "done", "cancelled"];

type Act =
  { kind: "give" } | { kind: "detail" } | { kind: "edit" } | { kind: "block" } | { kind: "unblock" } | { kind: "close" } | { kind: "move"; to: ItemTarget };

/** One card: what the host says of a Việc, its newest Lượt giao, the "cần bạn" mark, its cost and its pull request. Reading only; the menu writes. */
function ViecCard({
  c,
  off,
  showStatus,
  act,
  onOpenPr,
  closing,
  waits,
  held,
}: {
  c: ItemCard;
  off: boolean;
  showStatus: boolean;
  act: (a: Act, c: ItemCard, from: HTMLElement | null) => void;
  onOpenPr: (url: string) => void;
  /** The Việc whose "Xong" is going: the host measures the folder first, which can take a while. */
  closing: string | null;
  /** The Việc whose question about unmet checks is not on screen yet. */
  waits: string | null;
  held: boolean;
}) {
  const it = c.item;
  const [trigger, setTrigger] = useState<HTMLButtonElement | null>(null);
  const targets = MOVES.flatMap((to) => {
    const a = actionFor(it.status, to);
    return a ? [{ to, a }] : [];
  });
  const n = c.newest;
  // offered for a Việc that can be given; off while the host is not ready; hidden for the other reasons
  const give = canGive(c, !off);
  const mark = cardMark(it, tr);
  return (
    <Surface
      as="article"
      data-testid="viec-card"
      data-id={it.id}
      aria-label={`${it.key} ${it.title}`}
      // not a Tab stop: the focus comes here when the question over unmet checks closes and nothing had it as it opened
      tabIndex={-1}
      className={cn(
        "mb-1.5 grid min-w-0 gap-1.5 rounded-lg px-2.5 py-2 text-xs outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
        c.needsYou && "border-state-waiting/60 bg-state-waiting/6",
      )}
    >
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="font-mono text-(length:--text-caption) text-muted-foreground">{it.key}</span>
        <span className="text-(length:--text-caption) text-muted-foreground">{word(TYPE_WORD, it.type)}</span>
        {showStatus && (
          <Badge variant="outline" className="text-(length:--text-2xs)">
            {tr(STATUS_WORD[it.status])}
          </Badge>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              ref={setTrigger}
              type="button"
              size="icon-xs"
              variant="ghost"
              className="ml-auto shrink-0"
              aria-label={tr("Thao tác của {key}", { key: it.key })}
            >
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            {(give.ok || give.why === "not_ready") && (
              <>
                <DropdownMenuItem data-testid="viec-give" disabled={!give.ok} onSelect={() => act({ kind: "give" }, c, trigger)}>
                  {tr("Giao…")}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
              </>
            )}
            {targets.map(({ to, a }) => (
              <DropdownMenuItem
                key={to}
                disabled={off || (a.kind === "close" && (closing !== null || waits !== null))}
                onSelect={() => act(a.kind === "close" ? { kind: "close" } : { kind: "move", to: a.to }, c, trigger)}
              >
                {a.kind === "close"
                  ? tr("Xong")
                  : to === "cancelled"
                    ? tr("Hủy")
                    : it.status === "done" || it.status === "cancelled"
                      ? tr("Mở lại")
                      : tr("Chuyển sang {status}", { status: tr(STATUS_WORD[to]) })}
              </DropdownMenuItem>
            ))}
            {targets.length > 0 && <DropdownMenuSeparator />}
            {it.blocked ? (
              <DropdownMenuItem disabled={off} onSelect={() => act({ kind: "unblock" }, c, trigger)}>
                {tr("Bỏ chặn")}
              </DropdownMenuItem>
            ) : (
              <DropdownMenuItem disabled={off} onSelect={() => act({ kind: "block" }, c, trigger)}>
                {tr("Chặn…")}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem disabled={off} onSelect={() => act({ kind: "edit" }, c, trigger)}>
              {tr("Sửa…")}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => act({ kind: "detail" }, c, trigger)}>{tr("Mở chi tiết")}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </span>
      {mark && (
        // the host says the typed assignee is not available, gone or unreadable (AC275): one text line from the card's own answer, no read
        <span data-testid="viec-card-mark" className="break-words text-(length:--text-caption) text-state-waiting">
          {mark}
        </span>
      )}
      <span className="line-clamp-2 text-(length:--text-compact) font-semibold break-words">{it.title}</span>
      <span className="truncate text-(length:--text-caption) text-muted-foreground">{it.repo ? basename(it.repo) : tr("chưa có repo")}</span>
      {it.blocked && (
        <span data-testid="viec-blocked" className="flex min-w-0 items-baseline gap-1.5 text-state-waiting">
          <Badge variant="waiting">{tr("Bị chặn")}</Badge>
          <span className="min-w-0 break-words">{it.blockedReason}</span>
        </span>
      )}
      {closing === it.id && (
        <span role="status" className="text-(length:--text-caption) text-muted-foreground">
          {tr("Đang đóng…")}
        </span>
      )}
      {held && waits === it.id && (
        <span role="status" className="text-(length:--text-caption) text-muted-foreground">
          {tr("Chưa đóng, đang chờ hỏi bạn")}
        </span>
      )}
      <span data-testid="viec-newest" className="text-(length:--text-caption) break-words text-muted-foreground">
        {n === null ? (
          tr("Chưa có Lượt giao")
        ) : (
          <>
            {word(STATE_WORD, n.state)}
            {n.execution && ` · ${tr("Lần {n}", { n: n.execution.attempt })} ${word(STATE_WORD, n.execution.observed)}`}
            {n.execution?.failure && <span className="line-clamp-2 text-state-error"> {failureWords(tr, n.execution.failure)}</span>}
          </>
        )}
      </span>
      {c.ruleRefused && (
        // the latest refused trigger of a column rule for this Việc, a fixed word of ikeTerm's, never a text of the host (Q31 = a)
        <span data-testid="viec-rule-refused-line" className="text-(length:--text-caption) break-words text-state-waiting">
          {refusalLine(c.ruleRefused, tr)}
        </span>
      )}
      {c.needsYou && (
        <span data-testid="viec-need" className="flex flex-wrap items-center gap-1">
          <Badge variant="waiting">{tr("Cần bạn")}</Badge>
          {c.why.map((w) => (
            <Badge key={w} variant="outline" data-testid={`viec-why-${w}`} className="text-(length:--text-2xs)">
              {word(NEED_WORD, w)}
            </Badge>
          ))}
        </span>
      )}
      <span data-testid="viec-cost" className="text-(length:--text-caption) text-muted-foreground">
        {usd(c.cost.usd)} · {tr("{count} lần chạy", { count: c.cost.runs })}
        {c.cost.pruned > 0 && ` · ${tr("{count} lần chạy đã bị dọn", { count: c.cost.pruned })}`} · {tr("ước tính")}
      </span>
      {c.pr !== null && safeUrl(c.pr) && (
        <Button type="button" size="xs" variant="outline" className="w-fit" onClick={() => onOpenPr(c.pr!)}>
          <ExternalLink data-icon="inline-start" />
          {tr("Mở PR")}
        </Button>
      )}
    </Surface>
  );
}

/** The card the board holds now for the dialog's Việc (a write is followed by a read), else the one the dialog was opened with. */
const liveCard = (cards: ItemCard[], seed: ItemCard): ItemCard => cards.find((c) => c.item.id === seed.item.id) ?? seed;

function Toggle({ on, onChange, name }: { on: boolean; onChange: (v: boolean) => void; name: string }) {
  return (
    <label className="flex items-center gap-1.5 text-xs">
      <Switch size="sm" checked={on} onCheckedChange={onChange} aria-label={name} />
      <span aria-hidden>{name}</span>
    </label>
  );
}

/** "Hủy" is immediate, and this says so, with the button of `cancelButton`: "Mở lại" on the Việc as the cancel left it, so one that moved on since is
 * refused by the host. Outside the screen, which may be gone by the press: the host's sentence is a toast, not the board's line. */
const cancelNotices = new Map<string, number>(); // by Việc: the toast to take away once it has moved again
function cancelNotice(item: WorkItem, button: ReturnType<typeof cancelButton>, after: (id?: string) => void) {
  const said = tr("Đã hủy {key}", { key: item.key });
  if (!button) return void cancelNotices.set(item.id, toast.info(said));
  const id = toast.info(said, {
    // long enough to reach it by keyboard; it also stays while the focus or the pointer is on it (toast.ts)
    life: 30_000,
    action: {
      label: button === "undo" ? tr("Hoàn tác") : tr("Mở lại"),
      run: () =>
        void itemMove(moveArgs(item, "todo")).then(
          () => after(item.id),
          (e) => {
            toast.error(visible(asHostError(e).message));
            after();
          },
        ),
    },
  });
  cancelNotices.set(item.id, id);
}

type Dlg =
  { kind: "give"; card: ItemCard } | { kind: "create" } | { kind: "edit"; id: string } | { kind: "block"; item: WorkItem } | { kind: "detail"; card: ItemCard };

export function ViecView({
  loose,
  repos,
  prefs,
  setPrefs,
  framework,
  saveFramework,
  columnCap,
  rulesApi,
  onEditColumns,
  openCard,
}: {
  /** A Việc whose detail is open from the start (from Home). */
  openCard?: ItemCard;
  loose: ReactNode;
  repos: string[];
  /** The one `useViecPrefs` of the ticket view: the board and "Cột ticket…" read the same picked repo. */
  prefs: ViecPrefs;
  setPrefs: (patch: Partial<ViecPrefs>) => void;
  /** Holds the columns of each repo (`viecColumns`); the board only reads it. */
  framework: Framework;
  /** Saves the Desktop's file (the old columns' `auto` off, the converted set). */
  saveFramework: (change: (fw: Framework) => Framework) => Promise<void>;
  /** The column rules of the picked repo, read once by the ticket view (it also names them in the column editor). */
  rulesApi: ColumnRulesApi;
  /** The host lists the cap `column_rules` (last known true kept): only then the board uses the repo's own columns, else today's. */
  columnCap: boolean;
  /** Opens the column editor of the picked repo. Absent on a host without the cap: the button is not drawn. */
  onEditColumns?: (from: HTMLElement | null) => void;
}) {
  const caps = useViecCaps();
  const off = caps !== "ready";
  const board = useViecBoard({ mode: prefs.mode, backlogOn: prefs.backlogOn, cancelledOn: prefs.cancelledOn, listStatus: prefs.listStatus });
  // opened from outside the board (the bot's card): the button that asked, when it is still there, gets the focus back
  const [dlg, setDlg] = useState<{ d: Dlg; back: HTMLElement | null } | null>(() =>
    openCard
      ? { d: { kind: "detail", card: openCard }, back: document.activeElement === document.body ? null : (document.activeElement as HTMLElement | null) }
      : null,
  );
  const [refusal, setRefusal] = useState<string | null>(null);
  const [ruleDlg, setRuleDlg] = useState<{ status: RuleStatus; back: HTMLElement | null } | null>(null);
  const [converting, setConverting] = useState<{ back: HTMLElement | null } | null>(null);
  const [closing, setClosing] = useState<string | null>(null);
  const [unmet, setUnmet] = useState<{ card: ItemCard; checks: CheckUnmet[]; back: HTMLElement | null; n: number; again: boolean } | null>(null);
  const asked = useRef(0);
  const [leave, setLeave] = useState<{ card: ItemCard; back: HTMLElement | null; busy: boolean } | null>(null);

  const mine = filterCards(board.cards, { repo: prefs.repo || undefined });
  const needing = filterCards(board.cards, { repo: prefs.repo || undefined, need: true }).length;
  const shown = prefs.need ? filterCards(mine, { need: true }) : mine;
  const repoOptions = [
    ["", tr("Mọi repo")] as const,
    ...[...new Set([...(prefs.repo ? [prefs.repo] : []), ...board.cards.flatMap((c) => (c.item.repo ? [c.item.repo] : []))])].map(
      (r) => [r, basename(r)] as const,
    ),
  ];
  const hideError = off && board.error && (board.error.code === "no_host" || board.error.code === "host_stopping");

  /** A write: after it, refused or not, the Việc leaves the on-demand pages and one cycle reads at once. A refusal shows the host's message. */
  async function run<T>(id: string, f: () => Promise<T>): Promise<T | null> {
    setRefusal(null);
    try {
      const answer = await f();
      board.afterWrite(id);
      rulesApi.reload(); // a move may have been refused by a rule: its box reads the latest refusal
      return answer;
    } catch (e) {
      const h = asHostError(e);
      setRefusal(h.message);
      if (h.code !== "not_ready") board.afterWrite();
      return null;
    }
  }
  function act(a: Act, c: ItemCard, from: HTMLElement | null) {
    const it = c.item;
    if (a.kind === "give") setDlg({ d: { kind: "give", card: c }, back: from });
    else if (a.kind === "detail") setDlg({ d: { kind: "detail", card: c }, back: from });
    else if (a.kind === "edit") setDlg({ d: { kind: "edit", id: it.id }, back: from });
    else if (a.kind === "block") setDlg({ d: { kind: "block", item: it }, back: from });
    else if (a.kind === "unblock") void run(it.id, () => itemBlock(blockArgs(it.id, false, "")!));
    else if (a.kind === "close") void close(c, from);
    else if (leaveAsks(it, it.status, a.to)) {
      // the one question on leaving Chờ xếp (Q39 a): the rules are read again as it opens
      rulesApi.reload();
      setLeave({ card: c, back: from, busy: false });
    } else
      void run(it.id, () => itemMove(moveArgs(it, a.to))).then((done) => {
        if (!done) return;
        toast.dismiss(cancelNotices.get(it.id) ?? 0); // it has moved again: what was said of a cancel is old
        if (a.to !== "cancelled") return;
        // by a fresh read of the rules, taken when "Hủy" was pressed: rules not read, or failed, may hold one that would start work
        const rule = ruleState(rulesApi.settled ? rulesApi.rules : null, { repo: it.repo, noCap: rulesApi.noCap });
        const mayStart = rule === "armed" || (columnCap && rule === "unknown");
        cancelNotice(done.item, cancelButton(it.status, mayStart), (id) => {
          board.afterWrite(id);
          rulesApi.reload();
        });
      });
  }
  /** "Xong" (V4 14.2). Refused for a required check: the host is asked which, and the owner whether to close all the same. */
  async function close(card: ItemCard, back: HTMLElement | null, agreed?: CheckUnmet[]) {
    // the card as it was when "Xong" was pressed: a Việc changed while the question stood is refused by the host, not closed unseen
    const it = card.item;
    let code = "";
    setClosing(it.id);
    const closed = await run(it.id, () =>
      itemClose(closeArgs(it, agreed)).catch((e) => {
        code = asHostError(e).code;
        throw e;
      }),
    );
    const now = closed === null && code === "gate_required" ? await itemUnmet({ item: it.id }).catch(() => null) : null;
    setClosing(null);
    // nothing to ask about: the host's sentence, if it gave one, stands on the board
    if (!now?.unmet.length) return setUnmet(null);
    setRefusal(null);
    setUnmet({ card, checks: now.unmet, back, n: ++asked.current, again: !!agreed });
  }
  /** The answer of the question. A refused move opens nothing and makes no give call; "Chuyển và giao…" opens the give dialog only after the move answered and only when `canGive` says so. */
  async function answerLeave(a: LeaveAnswer) {
    if (!leave) return;
    const { card: c, back } = leave;
    if (a === "cancel") {
      setLeave(null);
      return;
    }
    setLeave({ ...leave, busy: true });
    const moved = await run(c.item.id, () => itemMove(moveArgs(c.item, "todo")));
    setLeave(null);
    if (a !== "moveGive" || moved === null) return;
    const next = { ...c, item: moved.item };
    const g = canGive(next, !off);
    if (g.ok) setDlg({ d: { kind: "give", card: next }, back });
    else
      // the move was written; the give is not offered, and the reason is said once as text
      setRefusal(giveBlockWords(g.why, tr));
  }
  const openPr = (url: string) => void Promise.resolve(openLink(url)).catch((e) => setRefusal(String(e)));
  /** A dialog wrote: it closes, the Việc it wrote leaves the on-demand pages (AC42) and one cycle reads at once. */
  const done = (id?: string) => {
    setDlg(null);
    board.afterWrite(id);
    rulesApi.reload();
  };

  // the picked repo's columns; no repo (all repos), a repo with none, or a bad value in the file: the sample set (today's columns)
  const colSet = boardSet(columnCap, framework.viecColumns, prefs.repo);
  const columns = shownStatuses(colSet, { backlog: prefs.backlogOn, cancelled: prefs.cancelledOn });
  const noColumn = Object.entries(hiddenWith(shown, columns)) as [ItemStatus, number][];
  const listed: ItemStatus[] = prefs.mode === "backlog" ? ["backlog"] : prefs.listStatus === "open" ? OPEN : [prefs.listStatus];
  const inBoard = prefs.mode === "board";

  // the column rules (V1-8): only on a host that lists the cap, and written only with one repo picked; under "Mọi repo" the headers are read-only
  const ruleUi = columnCap && !rulesApi.noCap;
  const writable = ruleUi && prefs.repo !== "";
  // "Xong" can take long to be answered: its question waits for whatever was opened meanwhile, here or around the board; Settings makes the shell inert
  const { now: asksNow, held } = useAskWhenClear(!!unmet, "[data-app-shell][inert]");
  // one still waiting is dropped once its Việc was closed, changed or taken off the board elsewhere: it is no longer what "Xong" was pressed on
  const live = unmet && board.cards.find((c) => c.item.id === unmet.card.item.id)?.item;
  if (!asksNow && unmet && (live ? live.rev !== unmet.card.item.rev || live.status !== unmet.card.item.status : board.current)) setUnmet(null);
  const waits = unmet && !asksNow ? unmet.card.item.id : null;
  const rules: ColumnRule[] = rulesApi.rules ?? [];
  const stripRules = writable ? hiddenRules(rules, columns) : [];
  const retire = rulesApi.old.some((c) => c.auto)
    ? () =>
        saveFramework((fw) => ({
          ...fw,
          boards: Object.fromEntries(Object.entries(fw.boards ?? {}).map(([k, cols]) => [k, rulesApi.keys.includes(k) ? retireBoards(cols) : cols])),
        }))
    : undefined;
  const offer = writable && rulesApi.keysReady && offerShown(rulesApi.old, framework.viecColumns, prefs.repo, true);
  const notice = writable && rulesApi.keysReady && rulesApi.rules !== null && noticeShown(rulesApi.old, prefs.repo, rules, true);
  const openRule = (status: RuleStatus, back: HTMLElement | null) => {
    rulesApi.reload();
    setRuleDlg({ status, back });
  };
  /** The header's part of a rule: its state mark and the button that opens its box. Only the three statuses a rule may sit on. */
  const ruleHead = (s: ItemStatus, name: string) => {
    if (!writable || !isRuleStatus(s)) return null;
    const r = ruleOf(rules, s);
    return (
      <>
        {r && r.state !== "waiting" && (
          <Badge data-testid={`viec-rule-mark-${s}`} size="sm" variant={r.state === "armed" ? "busy" : r.state === "void" ? "error" : "waiting"}>
            {stateWord(r, tr)}
          </Badge>
        )}
        <Button
          size="icon-xs"
          variant="ghost"
          data-testid={`viec-rule-open-${s}`}
          aria-label={tr("Quy tắc của cột {name}", { name })}
          title={tr("Quy tắc của cột {name}", { name })}
          onClick={(e) => openRule(s, e.currentTarget)}
        >
          <ScrollText />
        </Button>
      </>
    );
  };

  const capped = (s: ItemStatus) =>
    board.more[s] ? (
      <div
        key={s}
        data-testid={`viec-capped-${s}`}
        className="mb-1.5 grid gap-1 rounded-lg border border-dashed px-2 py-1.5 text-(length:--text-caption) text-muted-foreground"
      >
        <span>{tr("Còn Việc chưa tải")}</span>
        <Button
          size="xs"
          variant="outline"
          className="w-fit"
          disabled={board.olderBusy !== null}
          onClick={() => (inBoard && s !== "done" && s !== "cancelled" ? setPrefs({ mode: "list", listStatus: s }) : void board.loadOlder(s))}
        >
          {tr("Cũ hơn")}
        </Button>
      </div>
    ) : null;
  const card = (c: ItemCard, showStatus: boolean) => (
    <ViecCard key={c.item.id} c={c} off={off} showStatus={showStatus} act={act} onOpenPr={openPr} closing={closing} waits={waits} held={held} />
  );

  return (
    <section aria-label={tr("Màn hình Việc")} data-testid="viec-view" className="grid min-w-0 gap-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <Segmented
          value={prefs.mode}
          onChange={(mode) => setPrefs({ mode })}
          label={tr("Kiểu bảng Việc")}
          options={
            [
              ["board", tr("Bảng")],
              ["list", tr("Danh sách")],
              ["backlog", tr(STATUS_WORD.backlog)],
            ] as const
          }
        />
        <div className="w-44">
          <PickSelect label={tr("Repo của Việc")} value={prefs.repo} onChange={(repo) => setPrefs({ repo })} options={repoOptions} />
        </div>
        {inBoard && onEditColumns && (
          <Button
            size="xs"
            variant="outline"
            data-testid="viec-columns-edit"
            disabled={!prefs.repo}
            title={prefs.repo ? undefined : tr("Chọn một repo của Việc để sửa cột.")}
            onClick={(e) => onEditColumns(e.currentTarget)}
          >
            {tr("Cột của repo…")}
          </Button>
        )}
        {prefs.mode === "list" && (
          <div className="w-40">
            <PickSelect
              label={tr("Trạng thái")}
              value={prefs.listStatus}
              onChange={(v) => setPrefs({ listStatus: v as ItemStatus | "open" })}
              options={[["open", tr("Đang mở")] as const, ...ITEM_STATUSES.map((s) => [s, tr(STATUS_WORD[s])] as const)]}
            />
          </div>
        )}
        <Button size="xs" variant="outline" aria-pressed={prefs.need} onClick={() => setPrefs({ need: !prefs.need })}>
          {tr("Cần bạn")} · {needing}
        </Button>
        {inBoard && (
          <>
            <Toggle on={prefs.backlogOn} onChange={(backlogOn) => setPrefs({ backlogOn })} name={tr("Cột Chờ xếp")} />
            <Toggle on={prefs.cancelledOn} onChange={(cancelledOn) => setPrefs({ cancelledOn })} name={tr("Đã hủy")} />
          </>
        )}
        <span className="flex-1" />
        <Button size="xs" variant="outline" onClick={board.reload}>
          <RefreshCw data-icon="inline-start" />
          {tr("Tải lại bảng Việc")}
        </Button>
        <Button size="xs" disabled={off} onClick={(e) => setDlg({ d: { kind: "create" }, back: e.currentTarget })}>
          <Plus data-icon="inline-start" />
          {tr("Việc mới…")}
        </Button>
      </div>

      {off && (
        <Alert variant="warning" data-testid="viec-not-ready">
          <TriangleAlert />
          <AlertDescription>{tr("Host chưa sẵn sàng. Các thẻ là lần đọc cuối; chưa ghi được gì cho tới khi host trả lời.")}</AlertDescription>
        </Alert>
      )}
      {board.error && !hideError && (
        <Alert variant="error" data-testid="viec-error">
          <AlertDescription className="break-words text-state-error">{board.error.message}</AlertDescription>
        </Alert>
      )}
      {refusal && (
        <Alert variant="error" role="alert" data-testid="viec-refusal">
          <AlertDescription className="flex items-start gap-2 text-state-error">
            <span className="min-w-0 flex-1 break-words">{visible(refusal)}</span>
            <Button size="xs" variant="ghost" onClick={() => setRefusal(null)}>
              {tr("Đóng")}
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {!board.loaded && !off && !board.error && <p className="text-xs text-muted-foreground">{tr("Đang đọc…")}</p>}
      {inBoard && ruleUi && !prefs.repo && rulesApi.rules !== null && armedCount(rules) > 0 && (
        <p data-testid="viec-rules-all" className="text-xs text-muted-foreground">
          {tr("{count} quy tắc cột đang bật ở các repo. Chọn một repo của Việc để viết hoặc sửa quy tắc.", { count: armedCount(rules) })}
        </p>
      )}
      {inBoard && offer && (
        <Alert data-testid="viec-convert-offer">
          <AlertDescription className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>
              {tr("Repo này còn bộ cột cũ của bảng ticket. Bảng Việc đang dùng bộ mẫu.")}
              {notice && " " + tr("Tự chạy theo tracker của cột cũ không còn chạy: hãy viết quy tắc ở tiêu đề cột.")}
            </span>
            <Button size="xs" variant="outline" onClick={(e) => setConverting({ back: e.currentTarget })}>
              {tr("Chuyển bộ cột cũ…")}
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {inBoard && !offer && notice && (
        <Alert data-testid="viec-auto-notice">
          <AlertDescription>{tr("Tự chạy theo tracker của cột cũ không còn chạy: hãy viết quy tắc ở tiêu đề cột.")}</AlertDescription>
        </Alert>
      )}
      {inBoard && stripRules.length > 0 && (
        <Surface as="section" aria-label={tr("Quy tắc của cột đã ẩn")} data-testid="viec-rules-hidden" className="grid gap-1.5 rounded-lg px-2.5 py-2 text-xs">
          <b>{tr("Quy tắc của cột đã ẩn")}</b>
          <span className="text-muted-foreground">{tr("Cột đang ẩn nhưng quy tắc của nó vẫn chạy khi bạn chuyển một Việc vào cột đó.")}</span>
          {stripRules.map((r) => {
            const name = columnName(colSet, r.status, tr);
            return (
              <span key={r.id} className="flex flex-wrap items-center gap-2">
                <b>{name}</b>
                <Badge variant={r.state === "armed" ? "busy" : r.state === "void" ? "error" : r.state === "stopped" ? "waiting" : "outline"}>
                  {stateWord(r, tr)}
                </Badge>
                <Button
                  size="xs"
                  variant="outline"
                  data-testid={`viec-rule-open-${r.status}`}
                  aria-label={tr("Quy tắc của cột {name}", { name })}
                  onClick={(e) => openRule(r.status, e.currentTarget)}
                >
                  {tr("Quy tắc của cột…")}
                </Button>
              </span>
            );
          })}
        </Surface>
      )}
      {inBoard && board.loaded && noColumn.length > 0 && (
        // a Việc whose status has no column is not on the board: the list keeps it in reach (D19)
        <Alert data-testid="viec-hidden-line">
          <AlertDescription className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span>{tr("{count} Việc ở trạng thái không có cột", { count: noColumn.reduce((n, [, k]) => n + k, 0) })}</span>
            {noColumn.map(([s, k]) => (
              <Button
                key={s}
                size="xs"
                variant="outline"
                data-testid={`viec-hidden-${s}`}
                aria-label={tr("Xem danh sách {status}", { status: tr(STATUS_WORD[s]) })}
                onClick={() => setPrefs({ mode: "list", listStatus: s })}
              >
                {tr(STATUS_WORD[s])} · {k}
              </Button>
            ))}
          </AlertDescription>
        </Alert>
      )}
      {inBoard ? (
        <div className="flex min-w-0 flex-col gap-2.5 @7xl:flex-row @7xl:items-start">
          {/* the loose sessions need no host: they stay reachable while the host is down at launch */}
          <div className="min-w-0 @7xl:w-56 @7xl:shrink-0">{loose}</div>
          {/* the loose sessions sit above the columns until the view is wide (80rem), and the columns wrap onto the next row when the width cannot hold them all at their least width: none is ever out of reach (IKE-334) */}
          <div className="grid min-w-0 grid-cols-1 items-start gap-2.5 @3xl:grid-cols-[repeat(auto-fit,minmax(11rem,1fr))] @7xl:flex-1">
            {(board.loaded ? columns : []).map((s) => {
              const list = filterCards(shown, { status: s });
              return (
                <div key={s} role="region" aria-label={columnName(colSet, s, tr)} data-status={s} className="rounded-xl bg-card/60 p-1.5">
                  <h3 className="sticky top-[3.25rem] z-10 flex items-center gap-2 rounded-lg bg-card px-2 py-1.5 text-(length:--text-compact) font-semibold">
                    <span className="min-w-0 truncate">{columnName(colSet, s, tr)}</span>
                    {ruleHead(s, columnName(colSet, s, tr))}
                    <span className="ml-auto font-normal text-muted-foreground">{list.length}</span>
                  </h3>
                  {list.length === 0 && (
                    <Surface tone="dashed" className="mb-1.5 rounded-lg px-2 py-3 text-center text-(length:--text-caption) text-muted-foreground">
                      {tr("Chưa có.")}
                    </Surface>
                  )}
                  {list.map((c) => card(c, false))}
                  {capped(s)}
                </div>
              );
            })}
          </div>
        </div>
      ) : board.loaded ? (
        <div className="grid min-w-0 gap-1">
          {filterCards(shown, {}).filter((c) => listed.includes(c.item.status)).length === 0 && (
            <Surface tone="dashed" className="rounded-lg px-2 py-3 text-center text-xs text-muted-foreground">
              {tr("Chưa có.")}
            </Surface>
          )}
          {shown.filter((c) => listed.includes(c.item.status)).map((c) => card(c, true))}
          {listed.map((s) => capped(s))}
        </div>
      ) : null}

      {dlg?.d.kind === "create" && (
        <ViecForm editId={null} repos={repos} parents={board.cards} off={off} onClose={() => setDlg(null)} onDone={() => done()} returnTo={dlg.back} />
      )}
      {dlg?.d.kind === "edit" && (
        <ViecForm
          editId={dlg.d.id}
          repos={repos}
          parents={board.cards}
          off={off}
          onClose={() => setDlg(null)}
          onDone={(wrote) => done(wrote && dlg.d.kind === "edit" ? dlg.d.id : undefined)}
          returnTo={dlg.back}
        />
      )}
      {dlg?.d.kind === "block" && (
        <BlockDialog
          item={dlg.d.item}
          off={off}
          onClose={() => setDlg(null)}
          onDone={() => done(dlg.d.kind === "block" ? dlg.d.item.id : undefined)}
          returnTo={dlg.back}
        />
      )}
      {dlg?.d.kind === "give" && (
        <ViecGive card={liveCard(board.cards, dlg.d.card)} off={off} onClose={() => setDlg(null)} after={(id) => board.afterWrite(id)} returnTo={dlg.back} />
      )}
      {leave && (
        <LeaveBacklogDialog
          item={leave.card.item}
          // only a read of the rules that is fresh counts: while it is out, failed or the host has no cap the state is unknown, never "none"
          rule={ruleState(rulesApi.settled && rulesApi.rules !== null ? rulesApi.rules : null, {
            repo: leave.card.item.repo,
            noCap: rulesApi.noCap,
          })}
          busy={leave.busy}
          onAnswer={(a) => void answerLeave(a)}
          returnTo={leave.back}
        />
      )}
      {unmet && asksNow && (
        <CloseUnmet
          key={unmet.n}
          card={liveCard(board.cards, unmet.card)}
          checks={unmet.checks}
          again={unmet.again}
          off={off}
          busy={closing !== null}
          onCancel={() => setUnmet(null)}
          onConfirm={() => void close(unmet.card, unmet.back, unmet.checks)}
          onRan={() => {
            // the checks are followed where their rows are
            setDlg((open) => open ?? { d: { kind: "detail", card: unmet.card }, back: unmet.back });
            setUnmet(null);
          }}
          returnTo={unmet.back}
        />
      )}
      {dlg?.d.kind === "detail" && (
        <ViecDetail
          seed={dlg.d.card}
          off={off}
          onClose={() => setDlg(null)}
          // a link or an unlink changes the cost and the pull request of the Việc but not its `updated_at`: no id, so a card read on demand stays. A give that moved the Việc to Đang làm passes its id (the move changes `updated_at`); a give that moved nothing, a link and an unlink pass none. The cycle does not read it again; "Tải lại bảng Việc" does.
          onChanged={(id) => board.afterWrite(id)}
          returnTo={dlg.back}
        />
      )}
      {writable && ruleDlg && (
        <ColumnRuleBox
          repo={prefs.repo}
          status={ruleDlg.status}
          name={columnName(colSet, ruleDlg.status, tr)}
          api={rulesApi}
          off={off}
          retire={retire}
          onClose={() => setRuleDlg(null)}
          returnTo={ruleDlg.back}
        />
      )}
      {writable && converting && (
        <ColumnRulesConvert
          repo={prefs.repo}
          api={rulesApi}
          off={off}
          saveFramework={saveFramework}
          onClose={() => setConverting(null)}
          returnTo={converting.back}
        />
      )}
    </section>
  );
}
