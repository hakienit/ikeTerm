import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Check, LoaderCircle, Play, RefreshCw, Trophy } from "lucide-react";
import { basename } from "@/components/Sidebar";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { CheckResult, DiffStat, RepoScripts } from "@/types";
import { tr } from "@/lib/i18n";

type Props = {
  batch: { repo: string; paths: string[] } | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** `compareCommand` from config.json. Empty uses the test command guessed from the repo; none hides the check column. */
  command: string;
};

/** The worktrees of one batch side by side: size of the change and the result of one check command. The user picks the winner. */
export function CompareDialog({ batch, open, onOpenChange, command: set }: Props) {
  const [guessed, setGuessed] = useState<string | null>(null);
  const repo = batch?.repo;
  useEffect(() => {
    if (open && repo && !set)
      void invoke<RepoScripts>("repo_scripts", { path: repo }).then(
        (s) => setGuessed(s.test),
        () => setGuessed(null),
      );
  }, [open, repo, set]);
  const command = set || guessed;
  const [stats, setStats] = useState<Record<string, DiffStat>>({});
  // `running` while the command runs. A failed launch is kept as the message.
  const [checks, setChecks] = useState<Record<string, CheckResult | "running" | string>>({});
  const [winner, setWinner] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);

  const paths = batch?.paths ?? [];
  const refresh = () => {
    if (!batch) return;
    invoke<Record<string, DiffStat>>("worktree_diffstat", { repo: batch.repo, paths })
      .then((s) => setStats(s))
      .catch((e) => setError(String(e)));
  };
  useEffect(() => {
    if (open) refresh();
  }, [open]);

  async function runChecks() {
    setRunning(true);
    // One at a time: a test run can use every core.
    for (const path of paths) {
      setChecks((c) => ({ ...c, [path]: "running" }));
      const result = await invoke<CheckResult>("worktree_run_check", { path }).catch((e) => String(e));
      setChecks((c) => ({ ...c, [path]: result }));
    }
    setRunning(false);
    refresh();
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{tr("So sánh worktree")}</DialogTitle>
          <DialogDescription>
            {tr("Thay đổi so với HEAD của {repo}, gồm commit, file chưa commit và file chưa theo dõi.", { repo: batch ? basename(batch.repo) : "repo" })}
            {command ? (
              <>
                {" "}
                {tr("Kiểm tra chạy:")} <code>{command}</code>
                {!set && ` ${tr("(tự nhận theo repo)")}`}
              </>
            ) : (
              ` ${tr("Đặt lệnh kiểm tra trong Cài đặt > Worktree để chạy ở từng worktree.")}`
            )}
          </DialogDescription>
        </DialogHeader>
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr>
              <th className="py-1.5 font-normal">Worktree</th>
              <th className="py-1.5 font-normal">File</th>
              <th className="py-1.5 font-normal">{tr("Dòng")}</th>
              {command && <th className="py-1.5 font-normal">{tr("Kiểm tra")}</th>}
              <th />
            </tr>
          </thead>
          <tbody>
            {paths.map((path) => {
              const stat = stats[path];
              const check = checks[path];
              return (
                <tr key={path} className="border-t align-top">
                  <td className="py-2.5 pr-4 font-medium">{basename(path)}</td>
                  <td className="py-2.5 pr-4 tabular-nums">{stat ? stat.files : "…"}</td>
                  <td className="py-2.5 pr-4 tabular-nums">
                    {stat ? (
                      <>
                        <span className="text-emerald-400">+{stat.added}</span> <span className="text-red-400">−{stat.removed}</span>
                      </>
                    ) : (
                      "…"
                    )}
                  </td>
                  {command && (
                    <td className="py-2.5 pr-4">
                      <CheckCell check={check} />
                    </td>
                  )}
                  <td className="py-2.5 text-right">
                    <Button
                      size="sm"
                      variant={winner === path ? "default" : "outline"}
                      aria-pressed={winner === path}
                      onClick={() => setWinner(winner === path ? null : path)}
                    >
                      {winner === path ? <Trophy data-icon="inline-start" /> : <Check data-icon="inline-start" />}
                      {winner === path ? tr("Bản thắng") : tr("Chọn")}
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="flex justify-end gap-3">
          <Button variant="outline" disabled={running} onClick={refresh}>
            <RefreshCw data-icon="inline-start" />
            {tr("Làm mới")}
          </Button>
          {command && (
            <Button disabled={running} onClick={() => void runChecks()}>
              {running ? <LoaderCircle data-icon="inline-start" className="animate-spin" /> : <Play data-icon="inline-start" />}
              {tr("Chạy kiểm tra")}
            </Button>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function CheckCell({ check }: { check: CheckResult | "running" | string | undefined }) {
  if (check === undefined) return <span className="text-muted-foreground">{tr("chưa chạy")}</span>;
  if (check === "running") return <LoaderCircle className="size-4 animate-spin" aria-label={tr("Đang chạy")} />;
  if (typeof check === "string") return <span className="text-red-400">{check}</span>;
  return (
    <details>
      <summary className="cursor-pointer list-none">
        <Badge variant={check.ok ? "secondary" : "destructive"}>{check.ok ? tr("Qua") : check.timedOut ? tr("Quá giờ") : tr("Lỗi")}</Badge>
      </summary>
      <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap text-xs text-muted-foreground">{check.tail || tr("(không có output)")}</pre>
    </details>
  );
}
