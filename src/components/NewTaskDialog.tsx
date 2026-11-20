import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ChevronDown, FolderGit2, FolderPlus, GitBranch, GitBranchPlus } from "lucide-react";
import { basename, primaryOf } from "@/components/Sidebar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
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
import { cn } from "@/lib/utils";
import type { Preset, Worktree } from "@/types";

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

/** "New workspace" (⌘N): project, name (or a pasted Jira, GitLab or GitHub link), start-from branch, agent, first prompt; branch and setup under Advanced. */
export function NewTaskDialog({ repo: initialRepo, repos, worktrees, presets, onClose, onCreate, onOpenRepo }: Props) {
  const [repo, setRepo] = useState(initialRepo ?? "");
  const [name, setName] = useState("");
  const [branch, setBranch] = useState("");
  const [base, setBase] = useState<string | null>(null);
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
  // Branches of the repo for "start from"; the primary worktree's branch comes first and is the default.
  useEffect(() => {
    if (!repo) return;
    setBase(null);
    invoke<{ current: string | null; local: string[] }>("git_branches", { path: repo })
      .then((b) => setBranches(b.local))
      .catch(() => setBranches([]));
  }, [repo]);
  const startFrom = base ?? primary ?? branches[0] ?? null;

  const typed = workspaceName(name);
  const slug = typed.name ? typed : { name: fallback, branch: fallback };
  const chosen = presets[agent];
  const claude = chosen ? isClaudeCommand(chosen.command) : false;
  const ready = !!repo && slug.name !== "" && !!chosen;
  function submit() {
    if (!ready) return;
    if (makeDefault) localStorage.setItem(AGENT_KEY, chosen.name);
    onCreate({
      repo,
      name: slug.name,
      branch: branch.trim() || slug.branch,
      base: startFrom,
      preset: chosen,
      prompt: claude ? prompt.trim() : "",
      setup,
      auto: !typed.name && !branch.trim(),
    });
    onClose();
  }

  return (
    <Dialog open={initialRepo !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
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
            <span className="text-[12.5px] font-medium">{tr("Project")}</span>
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
            <span className="text-[12.5px] font-medium">
              {tr("Tên")} <span className="font-normal text-muted-foreground">{tr("(tuỳ chọn)")}</span>
            </span>
            <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder={tr("fix login, hoặc dán link Jira / GitLab / GitHub")} />
            <span className="text-xs text-muted-foreground">
              {tr("Thư mục {name} · nhánh {branch}", { name: slug.name, branch: branch.trim() || slug.branch })}
              {!typed.name && ` · ${tr("để trống thì tự đặt tên")}`}
            </span>
          </label>
          <div className="grid gap-1.5">
            <span className="text-[12.5px] font-medium">{tr("Bắt đầu từ")}</span>
            <span className="-mt-1 text-xs text-muted-foreground">{tr("Lấy bản mới nhất trên origin nếu có. Nhánh local được fast-forward theo.")}</span>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="outline" className="w-full justify-between font-normal">
                  <span className="flex min-w-0 items-center gap-2">
                    <GitBranch className="text-muted-foreground" />
                    <span className="truncate">{startFrom ?? "HEAD"}</span>
                    {startFrom === primary && primary && <span className="text-xs text-muted-foreground">primary</span>}
                  </span>
                  <ChevronDown className="text-muted-foreground" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="max-h-72 min-w-(--radix-dropdown-menu-trigger-width) overflow-y-auto">
                <DropdownMenuLabel>{tr("Nhánh trong {repo}", { repo: repo ? basename(repo) : "repo" })}</DropdownMenuLabel>
                <DropdownMenuRadioGroup value={startFrom ?? ""} onValueChange={setBase}>
                  {[...new Set([...(primary ? [primary] : []), ...branches])].map((b) => (
                    <DropdownMenuRadioItem key={b} value={b}>
                      {b}
                      {b === primary && <span className="ml-auto pl-4 text-xs text-muted-foreground">primary</span>}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
          <fieldset className="grid gap-1.5">
            <legend className="mb-1.5 text-[12.5px] font-medium">Agent</legend>
            <div role="radiogroup" aria-label="Agent" className="flex flex-wrap gap-1.5">
              {presets.map((p, i) => (
                <button
                  key={p.name}
                  type="button"
                  role="radio"
                  aria-checked={agent === i}
                  onClick={() => setAgent(i)}
                  className={cn(
                    "rounded-lg border px-3 py-1.5 text-[13px] transition-colors hover:border-foreground/25",
                    agent === i && "border-primary bg-primary/10 ring-1 ring-primary",
                  )}
                >
                  {p.command.length === 0 ? tr("Terminal trống") : p.name}
                </button>
              ))}
            </div>
            <label className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
              <input type="checkbox" className="size-3.5 accent-primary" checked={makeDefault} onChange={(e) => setMakeDefault(e.target.checked)} />
              {tr("Đặt làm mặc định")}
            </label>
          </fieldset>
          {claude && (
            <label className="grid gap-1.5">
              <span className="text-[12.5px] font-medium">{tr("Prompt đầu (tuỳ chọn)")}</span>
              <Textarea rows={3} value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder={tr("Việc agent làm đầu tiên trong workspace này")} />
            </label>
          )}
          <div>
            <button
              type="button"
              aria-expanded={advanced}
              onClick={() => setAdvanced((v) => !v)}
              className="flex items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground"
            >
              <ChevronDown className={cn("size-3.5 transition-transform", !advanced && "-rotate-90")} />
              {tr("Nâng cao")}
            </button>
            {advanced && (
              <div className="mt-2 grid gap-3 rounded-xl border bg-card p-3">
                <label className="grid gap-1.5">
                  <span className="text-[12.5px] font-medium">{tr("Tên nhánh")}</span>
                  <Input value={branch} onChange={(e) => setBranch(e.target.value)} placeholder={slug.branch || "feature/my-branch"} />
                </label>
                <label className="flex items-center gap-2 text-[13px]">
                  <input type="checkbox" className="size-4 accent-primary" checked={setup} onChange={(e) => setSetup(e.target.checked)} />
                  {tr("Chạy lệnh cài đặt của repo sau khi tạo")}
                </label>
              </div>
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
