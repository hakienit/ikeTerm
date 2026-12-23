// The forms and pickers of the Việc screens: create and edit, block, link a Lượt giao, and the import of tracker tickets (docs/v1-4-desktop-board-spec.md
// 13.3). Every text from the host or a tracker is a JSX text child, never markup. A refusal shows the host's `message` and leaves the dialog open.
import { useEffect, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { PickSelect } from "@/components/PickSelect";
import { AssigneePick } from "@/components/viec/AssigneePick";
import { TYPE_WORD } from "@/components/viec/words";
import type { Card } from "@/lib/taskBoard";
import type { Task } from "@/lib/tasks";
import type { Ticket } from "@/lib/tickets";
import { tr } from "@/lib/i18n";
import { requestOf } from "@/lib/places";
import { assigneeFields, boxText, pickerErrors, pickerState, type PickValue } from "@/lib/assignee";
import { useOrg } from "@/lib/useOrg";
import { itemCreate, itemEdit, itemGet, itemBlock, itemLink, itemList, readLoadedCards, taskRoots, taskWaits, useTypedOff } from "@/lib/useViec";
import {
  ITEM_TYPES,
  STATUS_WORD,
  TITLE_MAX,
  asHostError,
  blockArgs,
  canLinkTo,
  blockProblem,
  createArgs,
  editArgs,
  labelsFrom,
  titleProblem,
  type ItemCard,
  type ItemType,
  type LineProblem,
  type WorkItem,
} from "@/lib/viec";
import { importArgs, importOffer, importTitle, importedAs } from "@/lib/viecImport";
import { basename } from "@/lib/worktrees";

/** Where focus goes when the dialog closes: the button that opened it (a menu item is gone by then). */
type Back = { returnTo?: HTMLElement | null };
export const focusBack = (el?: HTMLElement | null) => ({
  onCloseAutoFocus: (e: Event) => {
    if (el?.isConnected) {
      e.preventDefault();
      el.focus();
    }
  },
});

const problemText = (p: LineProblem, max: number) =>
  p === "empty" ? tr("Nhập nội dung.") : p === "long" ? tr("Tối đa {max} ký tự.", { max }) : tr("Chỉ một dòng, không có ký tự điều khiển.");

// ---- create and edit ----

/** One form for a new Việc and for an edit. An edit reads the Việc first (a board card holds no description). */
export function ViecForm({
  editId,
  repos,
  parents,
  off,
  onClose,
  onDone,
  returnTo,
}: Back & { editId: string | null; repos: string[]; parents: ItemCard[]; off: boolean; onClose: () => void; onDone: (wrote: boolean) => void }) {
  const [before, setBefore] = useState<WorkItem | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [type, setType] = useState<ItemType>("task");
  const [status, setStatus] = useState<"backlog" | "todo">("backlog");
  const [description, setDescription] = useState("");
  const [criteria, setCriteria] = useState("");
  const [parent, setParent] = useState("");
  const [priority, setPriority] = useState("");
  const [labels, setLabels] = useState("");
  const [assignee, setAssignee] = useState("");
  // the picker of typed assignees: its lists are read when the dialog opens, and it shows only when the host has answered the agent, Đội and use lists and has not refused a typed write
  const typedOff = useTypedOff();
  // an old host (typed assignee off) never shows the picker, so its lists are not read at all
  const org = useOrg(!off && !typedOff, "picker");
  const [pick, setPick] = useState<PickValue | null>(null);
  const [repo, setRepo] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = editId;
  const editing = id !== null;

  useEffect(() => {
    if (!id) return;
    let live = true;
    itemGet({ id }).then(
      ({ item }) => {
        if (!live) return;
        setBefore(item);
        setTitle(item.title);
        setType(item.type);
        setDescription(item.description);
        setCriteria(item.criteria);
        setParent(item.parent ?? "");
        setPriority(String(item.priority));
        setLabels(item.labels.join(", "));
        setAssignee(item.assignee ?? "");
        setRepo(item.repo ?? "");
      },
      (e) => live && setLoadError(asHostError(e).message),
    );
    return () => {
      live = false;
    };
  }, [id]);

  // Today's box until the picker can show; if the owner typed in it by then, the picker arrives on Người with that text, otherwise on the stored value
  const value: PickValue | null = org.picker && !typedOff ? (pick ?? pickerState(before, assignee)) : null;
  const box = boxText(pick, assignee);
  const pickBlocked = value !== null && Object.keys(pickerErrors(value, before, tr)).length > 0;
  const form = () => ({
    title,
    type,
    status: editing || status === "backlog" ? undefined : status,
    description,
    criteria,
    parent,
    priority: priority.trim() === "" ? null : Number(priority),
    labels: labelsFrom(labels, before?.labels ?? []),
    ...assigneeFields(value, box),
    repo,
  });
  const problem = titleProblem(title);
  const prio = priority.trim() === "" || /^[0-4]$/.test(priority.trim());
  const ready = !off && !busy && !problem && prio && !pickBlocked && (!editing || before !== null);
  const parentOptions = [
    ["", tr("Không có")] as const,
    ...(before?.parent && !parents.some((c) => c.item.id === before.parent) ? [[before.parent, before.parent] as const] : []),
    ...parents
      .filter((c) => c.item.id !== id)
      .slice(0, 200)
      .map((c) => [c.item.id, `${c.item.key} · ${c.item.title}`] as const),
  ];
  const repoOptions = [
    ["", tr("Không có repo")] as const,
    ...(repo && !repos.includes(repo) ? [[repo, basename(repo)] as const] : []),
    ...repos.map((r) => [r, basename(r)] as const),
  ];

  async function save() {
    setBusy(true);
    setError(null);
    let typed = false;
    try {
      // `wrote`: a call was made. An edit with nothing changed sends nothing and closes, so no on-demand card is dropped for it.
      let wrote = true;
      if (editing && before) {
        const args = editArgs(before, form());
        wrote = args !== null;
        typed = args?.assigneeTarget != null;
        if (args) await itemEdit(args);
      } else {
        const args = createArgs(form());
        if (!args) return;
        typed = args.assigneeTarget != null;
        await itemCreate(args);
      }
      onDone(wrote);
    } catch (e) {
      const h = asHostError(e);
      setError(h.message);
      if (typed && h.code === "host_too_old") {
        // the host has no typed assignee: back to the one text box, holding what `boxText` carries over; a picker that returns later starts fresh
        setAssignee(box);
        setPick(null);
      } else if (typed) void org.again(); // the host's refusal stays; the lists are read again, nothing is sent again by itself
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-xl" data-testid="viec-form" {...focusBack(returnTo)}>
        <DialogHeader>
          <DialogTitle>{editing ? tr("Sửa Việc") : tr("Việc mới")}</DialogTitle>
          <DialogDescription>
            {editing ? tr("Chỉ những trường bạn đổi được gửi cho host.") : tr("Chỉ những trường bạn điền được gửi cho host.")}
          </DialogDescription>
        </DialogHeader>
        {off && (
          <Alert variant="warning">
            <AlertDescription>{tr("Host chưa sẵn sàng, nên chưa gửi được. Đợi host nối lại.")}</AlertDescription>
          </Alert>
        )}
        {loadError && (
          <Alert variant="error">
            <AlertDescription className="break-words text-state-error">{loadError}</AlertDescription>
          </Alert>
        )}
        {error && (
          <Alert variant="error" role="alert">
            <AlertDescription className="break-words text-state-error">{error}</AlertDescription>
          </Alert>
        )}
        {editing && !before && !loadError ? (
          <p className="text-sm text-muted-foreground">{tr("Đang đọc…")}</p>
        ) : (
          <div className="grid gap-3 text-sm">
            <label className="grid gap-1.5">
              {tr("Tiêu đề")}
              <Input value={title} onChange={(e) => setTitle(e.target.value)} aria-invalid={!!problem && title !== ""} />
              {problem && title !== "" && <span className="text-xs text-state-error">{problemText(problem, TITLE_MAX)}</span>}
            </label>
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-1.5">
                <span>{tr("Loại")}</span>
                <PickSelect
                  value={type}
                  onChange={(v) => setType(v as ItemType)}
                  label={tr("Loại")}
                  options={ITEM_TYPES.map((t) => [t, tr(TYPE_WORD[t])] as const)}
                />
              </div>
              {!editing && (
                <div className="grid gap-1.5">
                  <span>{tr("Trạng thái")}</span>
                  <PickSelect
                    value={status}
                    onChange={(v) => setStatus(v as "backlog" | "todo")}
                    label={tr("Trạng thái")}
                    options={[
                      ["backlog", tr(STATUS_WORD.backlog)],
                      ["todo", tr(STATUS_WORD.todo)],
                    ]}
                  />
                </div>
              )}
            </div>
            <label className="grid gap-1.5">
              {tr("Mô tả")}
              <Textarea rows={3} value={description} onChange={(e) => setDescription(e.target.value)} />
            </label>
            <label className="grid gap-1.5">
              {tr("Tiêu chí")}
              <Textarea rows={2} value={criteria} onChange={(e) => setCriteria(e.target.value)} />
            </label>
            <div className="grid grid-cols-2 gap-3">
              <div className="grid gap-1.5">
                <span>{tr("Việc cha")}</span>
                <PickSelect value={parent} onChange={setParent} label={tr("Việc cha")} options={parentOptions} />
              </div>
              <div className="grid gap-1.5">
                <span>{tr("Repo")}</span>
                <PickSelect value={repo} onChange={setRepo} label={tr("Repo")} options={repoOptions} />
              </div>
              <label className="grid gap-1.5">
                {tr("Ưu tiên (0 đến 4)")}
                <Input type="number" min={0} max={4} value={priority} onChange={(e) => setPriority(e.target.value)} aria-invalid={!prio} />
              </label>
              {value ? (
                <AssigneePick value={value} onChange={setPick} before={before} org={org} disabled={busy} />
              ) : (
                <label className="grid gap-1.5">
                  {tr("Người làm")}
                  <Input
                    value={box}
                    onChange={(e) => {
                      setPick(null);
                      setAssignee(e.target.value);
                    }}
                  />
                </label>
              )}
            </div>
            <label className="grid gap-1.5">
              {tr("Nhãn (cách nhau bằng dấu phẩy)")}
              <Input value={labels} onChange={(e) => setLabels(e.target.value)} />
            </label>
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {tr("Hủy")}
          </Button>
          <Button disabled={!ready} onClick={() => void save()}>
            {busy ? tr("Đang lưu…") : tr("Lưu")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---- block ----

export function BlockDialog({ item, off, onClose, onDone, returnTo }: Back & { item: WorkItem; off: boolean; onClose: () => void; onDone: () => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const problem = blockProblem(reason);
  async function go() {
    const args = blockArgs(item.id, true, reason);
    if (!args) return;
    setBusy(true);
    setError(null);
    try {
      await itemBlock(args);
      onDone();
    } catch (e) {
      setError(asHostError(e).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-md" {...focusBack(returnTo)}>
        <DialogHeader>
          <DialogTitle>{tr("Chặn {key}", { key: item.key })}</DialogTitle>
          <DialogDescription>{tr("Việc vẫn ở cột hiện tại. Lý do hiện trên thẻ cho tới khi bạn bỏ chặn.")}</DialogDescription>
        </DialogHeader>
        {error && (
          <Alert variant="error" role="alert">
            <AlertDescription className="break-words text-state-error">{error}</AlertDescription>
          </Alert>
        )}
        <label className="grid gap-1.5 text-sm">
          {tr("Lý do chặn")}
          <Input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            aria-invalid={!!problem && reason !== ""}
            onKeyDown={(e) => e.key === "Enter" && !busy && !e.nativeEvent.isComposing && !problem && !off && void go()}
          />
          {problem && reason !== "" && <span className="text-xs text-state-error">{problemText(problem, 200)}</span>}
        </label>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {tr("Hủy")}
          </Button>
          <Button disabled={busy || off || !!problem} onClick={() => void go()}>
            {tr("Chặn")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---- link a Lượt giao ----

type LinkMode = { kind: "item"; item: WorkItem } | { kind: "task"; task: { id: string; title: string } };

/** From a Việc: pick one of this machine's root Lượt giao. From a Lượt giao: pick a Việc that can take a link (Chưa giao, Đang làm or Chờ duyệt, with a repo). */
export function LinkDialog({ link, off, onClose, onDone, returnTo }: Back & { link: LinkMode; off: boolean; onClose: () => void; onDone: () => void }) {
  const [options, setOptions] = useState<(readonly [string, string])[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pick, setPick] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fromItem = link.kind === "item";
  const own = link.kind === "task" ? link.task.id : null;
  /** The Lượt giao whose start waits for a place (V3-5): linking one makes the host drop that start. */
  const [waiting, setWaiting] = useState<ReadonlySet<string>>(new Set());
  const [listError, setListError] = useState<string | null>(null);
  const held = waiting.has(own ?? pick);

  useEffect(() => {
    let live = true;
    const load = async () => {
      // the list before the Tasks: a start between the two reads then shows as waiting
      // the dialog stays usable when the list cannot be read, as before the list
      const places = await taskWaits().catch((e) => (live && setListError(String(e)), null));
      if (own === null) {
        const ts: Task[] = await taskRoots();
        if (live) setWaiting(new Set(ts.filter((t) => requestOf(places, t.id, t)).map((t) => t.id)));
        return ts.map((t) => [t.id, t.title] as const);
      }
      if (live && requestOf(places, own)) setWaiting(new Set([own]));
      const { items } = await itemList({ limit: 200 });
      return items.filter(canLinkTo).map((i) => [i.id, `${i.key} · ${i.title}`] as const);
    };
    load().then(
      (o) => live && setOptions(o),
      (e) => live && setLoadError(asHostError(e).message),
    );
    return () => {
      live = false;
    };
  }, [own]);

  async function go() {
    setBusy(true);
    setError(null);
    try {
      // once more before the link: a start may have begun to wait since the dialog opened
      const task = own ?? pick;
      if (requestOf(await taskWaits().catch(() => null), task)) return setWaiting((w) => new Set(w).add(task));
      await itemLink(link.kind === "item" ? { item: link.item.id, task: pick } : { item: pick, task: link.task.id });
      onDone();
    } catch (e) {
      setError(asHostError(e).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-md" {...focusBack(returnTo)}>
        <DialogHeader>
          <DialogTitle>{link.kind === "item" ? tr("Nối Lượt giao vào {key}", { key: link.item.key }) : tr("Nối Lượt giao vào một Việc")}</DialogTitle>
          <DialogDescription>
            {link.kind === "item" ? tr("Chọn một Lượt giao gốc của máy này.") : tr("Chọn một Việc ở Chưa giao, Đang làm hoặc Chờ duyệt, đã có repo.")}
          </DialogDescription>
        </DialogHeader>
        {link.kind === "task" && <p className="text-xs break-words text-muted-foreground">{link.task.title}</p>}
        {(loadError || error || listError) && (
          <Alert variant="error" role="alert">
            <AlertDescription className="break-words text-state-error">{loadError ?? error ?? listError}</AlertDescription>
          </Alert>
        )}
        {options === null && !loadError ? (
          <p className="text-sm text-muted-foreground">{tr("Đang đọc…")}</p>
        ) : options && options.length === 0 ? (
          <p className="text-sm text-muted-foreground">{fromItem ? tr("Máy này chưa có Lượt giao nào để nối.") : tr("Chưa có Việc nào nối được.")}</p>
        ) : options ? (
          <PickSelect
            value={pick}
            onChange={setPick}
            label={fromItem ? tr("Lượt giao") : tr("Việc")}
            placeholder={fromItem ? tr("Chọn Lượt giao…") : tr("Chọn Việc…")}
            options={fromItem ? options.map(([id, label]) => [id, label, waiting.has(id) ? tr("Chờ chỗ chạy") : undefined] as const) : options}
          />
        ) : null}
        {held && (
          <Badge variant="outline" className="justify-self-start">
            {tr("Chờ chỗ chạy")}
          </Badge>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {tr("Hủy")}
          </Button>
          <Button disabled={busy || off || !pick || held} onClick={() => void go()}>
            {tr("Nối")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---- import of tracker tickets ----

export type ImportRow = { id: string; ticket: Ticket; card: Card | null };
type Row = { type: ItemType; status: "backlog" | "todo"; repo: string; link: boolean };
type Result = { ok: boolean; text: string };

/**
 * The tracker tickets picked in the list become Việc: each sends the host only its key, title and link. A ticket already imported (a loaded Việc has its
 * tracker and key) is not created again; a given old card whose Lượt giao is found can be linked.
 */
export function ImportDialog({ rows, repos, off, onClose, returnTo }: Back & { rows: ImportRow[]; repos: string[]; off: boolean; onClose: () => void }) {
  const [cards, setCards] = useState<ItemCard[] | null>(null);
  const [roots, setRoots] = useState<Task[] | null>(null);
  const [loadErrors, setLoadErrors] = useState<string[]>([]);
  const [reads, setReads] = useState(0);
  const [state, setState] = useState<Record<string, Row>>({});
  const [results, setResults] = useState<Record<string, Result>>({});
  // a Việc made by this dialog: a retry after a refused link only links it, never makes a second one
  const [created, setCreated] = useState<Record<string, { id: string; key: string }>>({});
  const [busy, setBusy] = useState(false);
  /** The Lượt giao whose start waits for a place (V3-5): linking one makes the host drop that start, so it is not linked. */
  const [waiting, setWaiting] = useState<ReadonlySet<string>>(new Set());

  // the loaded Việc and the Lượt giao of this machine are read when the dialog opens, wherever it opens from. Both must be read: without the loaded
  // Việc the duplicate check cannot run, and without the Lượt giao a given card cannot be linked.
  useEffect(() => {
    let live = true;
    setCards(null);
    setRoots(null);
    setLoadErrors([]);
    const fail = (e: unknown) => live && setLoadErrors((x) => [...x, asHostError(e).message]);
    readLoadedCards().then((c) => live && setCards(c), fail);
    // the list before the Lượt giao: a start between the two reads then shows as waiting. A list that cannot be read changes nothing
    void taskWaits()
      .catch(() => null)
      .then((p) =>
        taskRoots().then((t) => {
          if (!live) return;
          setWaiting(new Set(t.filter((x) => requestOf(p, x.id, x)).map((x) => x.id)));
          setRoots(t);
        }, fail),
      );
    return () => {
      live = false;
    };
  }, [reads]);

  const ready = cards !== null && roots !== null;
  const info = (r: ImportRow) => {
    const imported = cards ? importedAs(r.ticket, cards) : null;
    // a Việc imported before takes a link only in Chưa giao, Đang làm or Chờ duyệt, and only with a repo (the host refuses the rest)
    const task = ready && r.card && (!imported || canLinkTo(imported.item)) ? importOffer(r.card, roots).link : null;
    const made = created[r.id];
    return { imported, task, held: !!task && waiting.has(task), madeKey: made?.key ?? imported?.item.key ?? null };
  };
  const rowState = (r: ImportRow): Row => {
    const known = state[r.id];
    if (known) return known;
    // a Lượt giao that waits: the Việc is made with the repo and in Chưa giao, so it can be linked later
    const { task, held } = info(r);
    return { type: "task", status: held ? "todo" : "backlog", repo: task ? (r.card?.repo ?? "") : "", link: !!task && !held };
  };
  const set = (id: string, patch: Partial<Row>, r: ImportRow) => setState((s) => ({ ...s, [id]: { ...rowState(r), ...patch } }));

  const todo = rows.filter((r) => !results[r.id]?.ok);
  /** A row that has a Việc already (imported before, or made here) only links; any other row needs a title and, to link, a repo. */
  const blocked = (r: ImportRow) => {
    const { madeKey, task, held } = info(r);
    const st = rowState(r);
    if (madeKey) return !(task && st.link && !held);
    return importTitle(r.ticket.title) === null || (task !== null && !held && st.link && !st.repo);
  };
  const canGo = ready && !off && !busy && todo.some((r) => !blocked(r));

  async function go() {
    setBusy(true);
    // the matches were made when the dialog opened: the list once more before the links
    let waits = waiting;
    if (todo.some((r) => info(r).task && rowState(r).link)) {
      const now = await taskWaits().catch(() => null);
      waits = new Set([...waiting, ...(now?.waiting.flatMap((w) => (w.request ? [w.task] : [])) ?? [])]);
      setWaiting(waits);
    }
    for (const r of todo) {
      if (blocked(r)) continue;
      const { imported, task } = info(r);
      const st = rowState(r);
      const link = !!task && st.link && !waits.has(task);
      let made = created[r.id] ?? (imported ? { id: imported.item.id, key: imported.item.key } : null);
      // a row that only links has nothing left to do
      if (made && !link) continue;
      try {
        if (!made) {
          const status = (task && st.link) || st.status === "todo" ? "todo" : undefined;
          const args = importArgs(r.ticket, { type: st.type, status, repo: st.repo || undefined });
          if (!args) continue;
          const { item } = await itemCreate(args);
          made = { id: item.id, key: item.key };
          const kept = made;
          setCreated((c) => ({ ...c, [r.id]: kept }));
        }
        if (link && task) {
          try {
            await itemLink({ item: made.id, task });
          } catch (e) {
            setResults((x) => ({
              ...x,
              [r.id]: { ok: false, text: tr("Đã tạo thành {key}, nối Lượt giao bị từ chối: {message}", { key: made!.key, message: asHostError(e).message }) },
            }));
            continue;
          }
        }
        const key = made.key;
        setResults((x) => ({
          ...x,
          [r.id]: { ok: true, text: link ? tr("Đã nhập thành {key} và nối Lượt giao.", { key }) : tr("Đã nhập thành {key}.", { key }) },
        }));
      } catch (e) {
        setResults((x) => ({ ...x, [r.id]: { ok: false, text: `${r.ticket.key}: ${asHostError(e).message}` } }));
      }
    }
    setBusy(false);
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && onClose()}>
      <DialogContent className="sm:max-w-2xl" data-testid="viec-import" {...focusBack(returnTo)}>
        <DialogHeader>
          <DialogTitle>{tr("Nhập ticket thành Việc")}</DialogTitle>
          <DialogDescription>{tr("Host chỉ nhận khóa, tiêu đề và link của ticket: không có nội dung, nhãn hay token.")}</DialogDescription>
        </DialogHeader>
        {off && (
          <Alert variant="warning">
            <AlertDescription>{tr("Host chưa sẵn sàng, nên chưa gửi được. Đợi host nối lại.")}</AlertDescription>
          </Alert>
        )}
        {loadErrors.length > 0 && (
          <Alert variant="error" role="alert">
            <AlertDescription className="grid gap-1.5 text-state-error">
              {loadErrors.map((m, i) => (
                <span key={i} className="break-words">
                  {m}
                </span>
              ))}
              <span className="text-xs">{tr("Chưa nhập được cho tới khi đọc xong Việc và Lượt giao của máy này.")}</span>
              <Button size="xs" variant="outline" className="w-fit" onClick={() => setReads((n) => n + 1)}>
                {tr("Đọc lại")}
              </Button>
            </AlertDescription>
          </Alert>
        )}
        {!ready && loadErrors.length === 0 && <p className="text-sm text-muted-foreground">{tr("Đang đọc…")}</p>}
        <ul className="grid gap-2" aria-label={tr("Ticket sẽ nhập")}>
          {rows.map((r) => {
            const { imported, madeKey, task, held } = info(r);
            const st = rowState(r);
            const res = results[r.id];
            const title = importTitle(r.ticket.title);
            return (
              <li key={r.id} className="grid gap-2 rounded-lg border p-2.5 text-xs">
                <span className="flex min-w-0 items-baseline gap-2">
                  <span className="font-mono text-muted-foreground">{r.ticket.key}</span>
                  <span className="min-w-0 flex-1 text-sm font-medium break-words">{r.ticket.title}</span>
                </span>
                {title === null && <span className="text-state-error">{tr("Ticket không có tiêu đề: chưa nhập được.")}</span>}
                {imported ? (
                  <span className="text-muted-foreground">{tr("Đã nhập thành {key}", { key: imported.item.key })}</span>
                ) : (
                  ready &&
                  !madeKey &&
                  title !== null && (
                    <span className="grid grid-cols-3 gap-2">
                      <PickSelect
                        value={st.type}
                        onChange={(v) => set(r.id, { type: v as ItemType }, r)}
                        label={tr("Loại")}
                        options={ITEM_TYPES.map((t) => [t, tr(TYPE_WORD[t])] as const)}
                      />
                      <PickSelect
                        value={task && st.link && !held ? "todo" : st.status}
                        onChange={(v) => set(r.id, { status: v as "backlog" | "todo" }, r)}
                        label={tr("Trạng thái")}
                        disabled={!!task && st.link && !held}
                        options={[
                          ["backlog", tr(STATUS_WORD.backlog)],
                          ["todo", tr(STATUS_WORD.todo)],
                        ]}
                      />
                      <PickSelect
                        value={st.repo}
                        onChange={(v) => set(r.id, { repo: v }, r)}
                        label={tr("Repo")}
                        options={[
                          ["", tr("Không có repo")] as const,
                          ...(st.repo && !repos.includes(st.repo) ? [[st.repo, basename(st.repo)] as const] : []),
                          ...repos.map((p) => [p, basename(p)] as const),
                        ]}
                      />
                    </span>
                  )
                )}
                {task && (
                  <label className="flex items-center gap-2">
                    <Checkbox
                      checked={st.link && !held}
                      disabled={held}
                      onCheckedChange={(v) => set(r.id, { link: v === true, ...(v === true && !st.repo ? { repo: r.card?.repo ?? "" } : {}) }, r)}
                      aria-label={tr("Nối Lượt giao")}
                    />
                    <span>{tr("Nối Lượt giao")}</span>
                    {held && <Badge variant="outline">{tr("Chờ chỗ chạy")}</Badge>}
                    {st.link && !held && !st.repo && !madeKey && <span className="text-state-waiting">{tr("Chọn repo để nối.")}</span>}
                  </label>
                )}
                {res && <span className={res.ok ? "text-state-busy" : "text-state-error"}>{res.text}</span>}
              </li>
            );
          })}
        </ul>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={onClose}>
            {tr("Đóng")}
          </Button>
          <Button disabled={!canGo} onClick={() => void go()}>
            {busy ? tr("Đang nhập…") : tr("Nhập")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
