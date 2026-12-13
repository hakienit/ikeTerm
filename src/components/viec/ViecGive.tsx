// The give dialog of a Việc (docs/v1-5-board-actions-spec.md 3.2, 12.3): it reads the whole Việc when it opens (the board card holds no description or
// criteria), shows everything that will be sent, and gives it as one Lượt giao: task_create, item_link, execution_run, then the move to Đang làm. Opened from the
// card menu and from the detail page. Every text from the host or from the Việc is a JSX text child, never markup or a link.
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
import { focusBack } from "@/components/viec/ViecDialogs";
import { tr } from "@/lib/i18n";
import type { Task } from "@/lib/tasks";
import { itemGet, itemLink, itemMove } from "@/lib/useViec";
import { asHostError, canLinkTo, type ItemCard, type WorkItem } from "@/lib/viec";
import type { MadeWorktree } from "@/lib/viecGive";
import {
  KEY_RE,
  ROUTE_A_MAX,
  cleanText,
  giveLevel,
  giveText,
  giveWorktreeName,
  reusableWorktree,
  routeAArgs,
  setGiveTranslator,
  settingsToKeep,
} from "@/lib/viecGive";
import { LOCAL_HOST, RUN_SETTINGS_KEY, parseRunSettings, settingsErrors, type RunSettings } from "@/lib/workflows";
import { basename } from "@/lib/worktrees";
import type { Branches, Worktree } from "@/types";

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

  const text = useMemo(() => (item ? giveText(item, note, ROUTE_A_MAX, nonce, "none") : ""), [item, note, nonce]);
  const problems = set ? settingsErrors(set) : {};
  const stale = item !== null && !canLinkTo(item);
  const shown = item ?? card.item;
  const can = !off && !busy && !gave && item !== null && set !== null && !stale && Object.keys(problems).length === 0;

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
      let cwd = repo;
      const again = reusableWorktree(madeRef.current, repo);
      if (folder === "worktree" && again) cwd = again;
      else if (folder === "worktree") {
        try {
          const [trees, branches] = await Promise.all([invoke<Worktree[]>("worktree_list", { repo }), invoke<Branches>("git_branches", { path: repo })]);
          const name = giveWorktreeName(item.key, new Date(), [...trees.map((w) => basename(w.path)), ...branches.local]);
          if (!name) return refuse(tr("Không đặt được tên worktree cho Việc này."));
          const made1 = await invoke<Worktree>("worktree_add", { repo, name, branch: name, base: null });
          madeRef.current = { repo, path: made1.path };
          cwd = made1.path;
        } catch (e) {
          return refuse(asHostError(e).message);
        }
      }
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
        try {
          await invoke("task_cancel", { id });
        } catch (e) {
          words.push(asHostError(e).message);
        }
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
        await invoke("execution_run", a.run(id));
      } catch (e) {
        return await undo(e);
      }
      let moved = false;
      let warn: string | null = null;
      if (item.status !== "doing") {
        try {
          await itemMove({ id: item.id, to: "doing", shownStatus: item.status, shownRev: item.rev });
          moved = true;
        } catch (e) {
          warn = tr("Đã tạo và chạy Lượt giao, nhưng chưa chuyển được Việc sang Đang làm: {message}", { message: asHostError(e).message });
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
      after(moved ? item.id : undefined);
      if (warn) {
        setGave(true);
        setErrors([warn]);
      } else onClose();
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
          <DialogDescription>{tr("Việc chạy thành một Lượt giao trên host, nên vẫn chạy khi bạn đóng ikeTerm.")}</DialogDescription>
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
        {stale && (
          <Alert variant="warning" data-testid="viec-give-stale">
            <AlertDescription>{tr("Việc này không còn giao được: trạng thái hoặc repo đã đổi.")}</AlertDescription>
          </Alert>
        )}
        {errors.length > 0 && (
          <Alert variant="error" role="alert" data-testid="viec-give-error">
            <AlertDescription className="grid gap-1 text-state-error">
              {errors.map((m, i) => (
                <span key={i} className="break-words">
                  {m}
                </span>
              ))}
            </AlertDescription>
          </Alert>
        )}
        <SandboxWarning hostId={LOCAL_HOST} />

        <p className="text-xs" data-testid="viec-give-route-fixed">
          {tr("Cách chạy: Không dùng quy trình (một Lượt giao)")}
        </p>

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
            <RunSettingsFields set={set} change={(p) => setSet((x) => (x ? { ...x, ...p } : x))} errors={problems} task />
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
