import { Card } from "@/components/ui/card";
import { PickSelect } from "@/components/PickSelect";
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Check, ChevronDown, FolderGit2, FolderPlus, GitBranch, GitBranchPlus } from "lucide-react";
import { basename, primaryOf } from "@/lib/worktrees";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { tr } from "@/lib/i18n";
import { isClaudeCommand } from "@/lib/session";
import { autoName, workspaceName } from "@/lib/workspaceName";
import { workflowPrompt } from "@/lib/workflowPrompt";
import { cn } from "@/lib/utils";
import type { Library, Preset, Worktree } from "@/types";

export type NewWorkspace = {
  repo: string;
  name: string;
  branch: string;
  base: string | null;
  preset: Preset;
  prompt: string;
  setup: boolean;
  /** ikeTerm picked the name: the branch may be renamed once the agent's session has a title. */
  auto: boolean;
};

type Props = {
  /** Repo the dialog starts on. Null closes the dialog. */
  repo: string | null;
  repos: string[];
  worktrees: Record<string, Worktree[]>;
  presets: Preset[];
  onClose: () => void;
  /** Creates the worktree in the background; the dialog closes at once, as in Orca. */
  onCreate: (w: NewWorkspace) => void;
  onOpenRepo: () => void;
};

const AGENT_KEY = "iketerm.newWorkspaceAgent";

/** "New workspace" (⌘N): project, name (or a pasted Jira, GitLab or GitHub link), branch name, start-from branch, agent, first prompt; setup under Advanced. */
export function NewTaskDialog({ repo: initialRepo, repos, worktrees, presets, onClose, onCreate, onOpenRepo }: Props) {
  const [repo, setRepo] = useState(initialRepo ?? "");
  const [name, setName] = useState("");
  const [branch, setBranch] = useState("");
  const [branches, setBranches] = useState<string[]>([]);
  const savedAgent = (() => {
    try {
      return localStorage.getItem(AGENT_KEY);
    } catch {
      return null;
    }
  })();
  const firstAgent = presets.findIndex((p) => p.name === savedAgent);
  const [agent, setAgent] = useState(
    firstAgent >= 0
      ? firstAgent
      : Math.max(
          0,
          presets.findIndex((p) => isClaudeCommand(p.command)),
        ),
  );
  const [makeDefault, setMakeDefault] = useState(false);
  const [prompt, setPrompt] = useState("");
  /** A workflow of the repo to start with the prompt as its task; "" starts none. Not offered where the repo's lead picks it. */
  const [workflow, setWorkflow] = useState("");
  const [library, setLibrary] = useState<Library | null>(null);
  const [advanced, setAdvanced] = useState(false);
  /** Used when the name is left empty, as Orca does; picked once per open so the preview does not change. */
  const [fallback, setFallback] = useState("");
  const [setup, setSetup] = useState(true);
  // Each open starts fresh: presets load after the app starts, so the default agent is picked here, not at mount.
  useEffect(() => {
    if (initialRepo === null) return;
    setRepo(initialRepo);
    setName("");
    setFallback(autoName((worktrees[initialRepo] ?? []).map((w) => basename(w.path))));
    setBranch("");
    setPrompt("");
    setMakeDefault(false);
    const saved = presets.findIndex((p) => p.name === savedAgent);
    setAgent(
      saved >= 0
        ? saved
        : Math.max(
            0,
            presets.findIndex((p) => isClaudeCommand(p.command)),
          ),
    );
  }, [initialRepo]);

  const primary = primaryOf(repo, worktrees[repo] ?? [])?.branch ?? null;
  // "Start from" offers origin's branches, typed to search. The list shows at once from the last fetch, then again
  // after a fresh fetch. A repo with no origin offers its local branches.
  const [query, setQuery] = useState<string | null>(null);
  useEffect(() => {
    if (!repo) return;
    setQuery(null);
    const load = () =>
      invoke<string[]>("git_remote_branches", { path: repo })
        .then(async (r) => setBranches(r.length > 0 ? r : (await invoke<{ local: string[] }>("git_branches", { path: repo })).local))
        .catch(() => setBranches([]));
    void load().then(() => invoke("git_fetch", { path: repo }).then(load, () => {}));
  }, [repo]);
  const fallbackBase = [`origin/${primary}`, primary].find((b) => b && branches.includes(b)) ?? branches[0] ?? null;
  const startFrom = query === null ? fallbackBase : query.trim() || null;
  const baseKnown = !startFrom || branches.includes(startFrom);
  // The list under "Start from": every branch until something is typed, then the ones that contain it.
  const [open, setOpen] = useState(false);
  const [hover, setHover] = useState(0);
  const needle = (query ?? "").trim().toLowerCase();
  const matches = (needle ? branches.filter((b) => b.toLowerCase().includes(needle)) : branches).slice(0, 50);
  const listOpen = open && matches.length > 0;
  const pick = (b: string | undefined) => {
    if (b) setQuery(b);
    setOpen(false);
  };

  useEffect(() => {
    setWorkflow("");
    setLibrary(null);
    if (!repo) return;
    let live = true;
    invoke<Library>("library_list", { scope: "repo", repo }).then(
      (next) => live && setLibrary(next),
      () => {},
    );
    return () => {
      live = false;
    };
  }, [repo]);
  const workflows = library && !library.orchestration ? library.items.filter((i) => i.kind === "workflow") : [];
  const chosenWorkflow = workflows.find((w) => w.name === workflow);

  const typed = workspaceName(name);
  const slug = typed.name ? typed : { name: fallback, branch: fallback };
  const chosen = presets[agent];
  const claude = chosen ? isClaudeCommand(chosen.command) : false;
  const ready = !!repo && slug.name !== "" && !!chosen && baseKnown && (!chosenWorkflow || prompt.trim() !== "");
  function submit() {
    if (!ready) return;
    if (makeDefault) localStorage.setItem(AGENT_KEY, chosen.name);
    onCreate({
      repo,
      name: slug.name,
      branch: branch.trim() || slug.branch,
      base: startFrom,
      preset: chosen,
      prompt: !claude ? "" : chosenWorkflow ? workflowPrompt(tr, { name: chosenWorkflow.name, whenToUse: chosenWorkflow.whenToUse }, prompt) : prompt.trim(),
      setup,
      auto: !typed.name && !branch.trim(),
    });
    onClose();
  }

  return (
    <Dialog open={initialRepo !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg" onEscapeKeyDown={(e) => listOpen && (e.preventDefault(), setOpen(false))}>
        <DialogHeader>
          <DialogTitle>{tr("Workspace mới")}</DialogTitle>
          <DialogDescription>{tr("Một worktree và nhánh mới, rồi mở agent trong đó.")}</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
          onKeyDown={(e) => e.key === "Enter" && (e.metaKey || e.ctrlKey) && submit()}
        >
          <div className="grid gap-1.5">
            <span className="text-(length:--text-compact) font-medium">{tr("Project")}</span>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="outline" className="w-full justify-between font-normal">
                  <span className="flex min-w-0 items-center gap-2">
                    <FolderGit2 className="text-muted-foreground" />
                    <span className="truncate">{repo ? basename(repo) : tr("Chọn project…")}</span>
                  </span>
                  <ChevronDown className="text-muted-foreground" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="min-w-(--radix-dropdown-menu-trigger-width)">
                <DropdownMenuRadioGroup value={repo} onValueChange={setRepo}>
                  {repos.map((r) => (
                    <DropdownMenuRadioItem key={r} value={r}>
                      {basename(r)}
                      <span className="ml-auto truncate pl-4 text-xs text-muted-foreground">{r}</span>
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
                <DropdownMenuSeparator />
                <DropdownMenuItem onSelect={onOpenRepo}>
                  <FolderPlus />
                  {tr("Thêm project…")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <label className="grid gap-1.5">
            <span className="text-(length:--text-compact) font-medium">
              {tr("Tên")} <span className="font-normal text-muted-foreground">{tr("(tuỳ chọn)")}</span>
            </span>
            <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder={tr("fix login, hoặc dán link Jira / GitLab / GitHub")} />
            <span className="text-xs text-muted-foreground">
              {tr("Thư mục {name} · nhánh {branch}", { name: slug.name, branch: branch.trim() || slug.branch })}
              {!typed.name && ` · ${tr("để trống thì tự đặt tên")}`}
            </span>
          </label>
          <label className="grid gap-1.5">
            <span className="text-(length:--text-compact) font-medium">
              {tr("Tên nhánh")} <span className="font-normal text-muted-foreground">{tr("(tuỳ chọn)")}</span>
            </span>
            <Input value={branch} onChange={(e) => setBranch(e.target.value)} placeholder={slug.branch || "feature/my-branch"} />
          </label>
          <label className="grid gap-1.5">
            <span className="text-(length:--text-compact) font-medium">{tr("Bắt đầu từ")}</span>
            <span className="-mt-1 text-xs text-muted-foreground">{tr("Lấy bản mới nhất trên origin nếu có. Nhánh local được fast-forward theo.")}</span>
            <span className="relative">
              <GitBranch className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                role="combobox"
                aria-expanded={listOpen}
                aria-controls="start-from-branches"
                aria-activedescendant={listOpen && matches[hover] ? `start-from-${hover}` : undefined}
                className="pl-8"
                value={query ?? fallbackBase ?? ""}
                placeholder={tr("Gõ để tìm nhánh, ví dụ origin/develop")}
                aria-invalid={!baseKnown}
                onFocus={(e) => {
                  e.target.select();
                  setOpen(true);
                }}
                onBlur={() => setOpen(false)}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setOpen(true);
                  setHover(0);
                }}
                onKeyDown={(e) => {
                  if (!listOpen || e.nativeEvent.isComposing) return;
                  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                    e.preventDefault();
                    setHover((h) => (h + (e.key === "ArrowDown" ? 1 : matches.length - 1)) % matches.length);
                  } else if (e.key === "Enter" && !e.metaKey && !e.ctrlKey) {
                    e.preventDefault();
                    pick(matches[hover]);
                  }
                }}
              />
              {primary && startFrom?.replace(/^origin\//, "") === primary && (
                <span className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-xs text-muted-foreground">primary</span>
              )}
              {listOpen && (
                <div
                  id="start-from-branches"
                  role="listbox"
                  className="absolute top-full right-0 left-0 z-50 mt-1 max-h-56 overflow-y-auto rounded-lg bg-popover p-1 text-popover-foreground shadow-md ring-1 ring-foreground/10"
                >
                  {matches.map((b, i) => (
                    <div
                      key={b}
                      id={`start-from-${i}`}
                      role="option"
                      tabIndex={-1}
                      aria-selected={b === startFrom}
                      // mousedown, not click: the input's blur would close the list first.
                      onMouseDown={(e) => {
                        e.preventDefault();
                        pick(b);
                      }}
                      onMouseMove={() => setHover(i)}
                      className={cn(
                        "flex cursor-pointer items-center gap-1.5 rounded-md px-1.5 py-1 text-sm select-none",
                        i === hover && "bg-accent text-accent-foreground",
                      )}
                    >
                      <span className="truncate">{b}</span>
                      {b === startFrom && <Check className="ml-auto size-4 shrink-0" />}
                    </div>
                  ))}
                </div>
              )}
            </span>
            {!baseKnown && <span className="text-xs text-destructive">{tr("Không có nhánh {branch}", { branch: startFrom ?? "" })}</span>}
          </label>
          <fieldset className="grid gap-1.5">
            <legend className="mb-1.5 text-(length:--text-compact) font-medium">Agent</legend>
            <div role="radiogroup" aria-label="Agent" className="flex flex-wrap gap-1.5">
              {presets.map((p, i) => (
                <Button
                  key={p.name}
                  type="button"
                  variant="outline"
                  size="default"
                  role="radio"
                  aria-checked={agent === i}
                  onClick={() => setAgent(i)}
                  className={cn("text-(length:--text-compact) transition-colors", agent === i && "border-primary bg-primary/10 ring-1 ring-primary")}
                >
                  {p.command.length === 0 ? tr("Terminal trống") : p.name}
                </Button>
              ))}
            </div>
            <label className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
              <Checkbox checked={makeDefault} onCheckedChange={(v) => setMakeDefault(v === true)} />
              {tr("Đặt làm mặc định")}
            </label>
          </fieldset>
          {claude && (
            <label className="grid gap-1.5">
              <span className="text-(length:--text-compact) font-medium">{tr("Prompt đầu (tuỳ chọn)")}</span>
              <Textarea rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder={tr("Việc agent làm đầu tiên trong workspace này")} />
            </label>
          )}
          {claude && workflows.length > 0 && (
            <label className="grid gap-1.5">
              <span className="text-(length:--text-compact) font-medium">
                {tr("Workflow")} <span className="font-normal text-muted-foreground">{tr("(tuỳ chọn)")}</span>
              </span>
              <PickSelect
                label={tr("Workflow")}
                size="default"
                value={workflow}
                onChange={setWorkflow}
                options={[["", tr("Không dùng workflow")], ...workflows.map((w) => [w.name, w.name] as const)]}
              />
              <span className="text-xs text-muted-foreground">
                {chosenWorkflow ? tr("Prompt đầu thành việc cần làm của workflow này.") : tr("Chọn để prompt đầu chạy workflow của repo.")}
              </span>
            </label>
          )}
          <div>
            <Button
              type="button"
              variant="ghost"
              size="default"
              aria-expanded={advanced}
              onClick={() => setAdvanced((v) => !v)}
              className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground h-auto p-0"
            >
              <ChevronDown className={cn("size-3.5 transition-transform", !advanced && "-rotate-90")} />
              {tr("Nâng cao")}
            </Button>
            {advanced && (
              <Card className="mt-2 grid gap-3 p-3">
                <label className="flex items-center gap-2 text-(length:--text-compact)">
                  <Checkbox checked={setup} onCheckedChange={(v) => setSetup(v === true)} />
                  {tr("Chạy lệnh cài đặt của repo sau khi tạo")}
                </label>
              </Card>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={onClose}>
              {tr("Hủy")}
            </Button>
            <Button type="submit" disabled={!ready}>
              <GitBranchPlus data-icon="inline-start" />
              {tr("Tạo workspace")}
              <span className="ml-1 text-xs opacity-70">⌘↵</span>
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
