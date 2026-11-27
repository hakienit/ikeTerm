import { FolderGit2, Inbox, Plus, Search, type LucideIcon } from "lucide-react";
import { AgentDot } from "@/components/AgentStatus";
import { Button } from "@/components/ui/button";
import { tr } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { needsYou, type AgentInfo, type Tab } from "@/types";

const isMac = navigator.platform.startsWith("Mac");

const RANK_BADGE: Record<string, number> = { waiting: 0, busy: 1 };

type RailProps = {
  groups: { path: string | null; label: string; icon: LucideIcon }[];
  repo: string | null;
  tabs: Tab[];
  agents: Record<string, AgentInfo>;
  waitingCount: number;
  onSelectRepo: (path: string | null) => void;
  onJump: () => void;
  onOpenRepo: () => void;
  onLaunch: () => void;
};

/** Two letters for a repo button: the first of each word of the name, else the first two characters. */
export function initials(name: string): string {
  const words = name.split(/[\s._-]+/).filter(Boolean);
  const letters =
    words.length > 1
      ? words
          .slice(0, 2)
          .map((w) => w[0])
          .join("")
      : name.slice(0, 2);
  return letters.toUpperCase();
}

/** The sidebar folded to icons: one button per repo with its most urgent agent on a corner, search, and the two footer actions. */
export function Rail({ groups, repo, tabs, agents, waitingCount, onSelectRepo, onJump, onOpenRepo, onLaunch }: RailProps) {
  return (
    <aside className="relative flex min-h-0 w-[80px] shrink-0 flex-col items-center border-r bg-sidebar text-sidebar-foreground">
      {/* The top 48px is left empty and drags the window: macOS puts the window buttons there, about 70px wide. The unfold button lives in the top bar, on the same row. */}
      <div data-tauri-drag-region className="h-[48px] w-full shrink-0 border-b" />
      <Button
        variant="ghost"
        size="icon"
        className="mt-3 text-muted-foreground"
        aria-label={tr("Nhảy tới tab, phiên")}
        title={`${tr("Nhảy tới tab, phiên")} (${isMac ? "⌘J" : "Ctrl⇧J"})`}
        onClick={onJump}
      >
        <Search />
      </Button>
      <nav aria-label="Repo" className="flex min-h-0 w-full flex-1 flex-col items-center gap-3 overflow-y-auto py-4">
        {groups.map((g) => {
          const mine = tabs.filter((t) => t.repo === g.path);
          const urgent = mine
            .map((t) => agents[t.id])
            .filter(Boolean)
            .sort((a, b) => (RANK_BADGE[a.status] ?? 2) - (RANK_BADGE[b.status] ?? 2))[0];
          const badge = urgent && (needsYou(urgent) || urgent.status === "busy") ? urgent : undefined;
          return (
            <Button
              variant="row"
              size="row"
              key={g.path ?? "none"}
              type="button"
              aria-label={`${g.label}, ${tr("{count} tab", { count: mine.length })}`}
              aria-current={g.path === repo ? "true" : undefined}
              title={g.path ?? g.label}
              onClick={() => onSelectRepo(g.path)}
              className={cn(
                "p-0 relative flex size-10 shrink-0 items-center justify-center rounded-xl bg-sidebar-accent text-xs font-semibold text-muted-foreground transition-colors hover:text-foreground",
                g.path === repo && "text-foreground outline-2 outline-offset-2 outline-primary",
              )}
            >
              {g.path === null ? <Inbox className="size-4" /> : initials(g.label)}
              {badge && (
                <span className="absolute -top-1 -right-1 flex size-4 items-center justify-center rounded-full bg-sidebar">
                  <AgentDot agent={badge} />
                </span>
              )}
            </Button>
          );
        })}
      </nav>
      {waitingCount > 0 && (
        <span className="mb-2 text-(length:--text-2xs) font-semibold text-state-waiting tabular-nums" title={tr("Agent cần bạn")}>
          {waitingCount}
        </span>
      )}
      <div className="flex w-full shrink-0 flex-col items-center gap-2 border-t py-3">
        <Button variant="outline" size="icon" aria-label={tr("Mở repo")} title={tr("Mở repo")} onClick={onOpenRepo}>
          <FolderGit2 />
        </Button>
        <Button size="icon" aria-label={tr("Mở tab nhanh")} title={`${tr("Mở tab nhanh")} (${isMac ? "⌘T" : "Ctrl+Shift+T"})`} onClick={onLaunch}>
          <Plus />
        </Button>
      </div>
    </aside>
  );
}
