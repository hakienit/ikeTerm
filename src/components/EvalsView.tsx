import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Segmented } from "@/components/ui/segmented";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PickSelect } from "@/components/PickSelect";
import { usd } from "@/components/HostTimelineView";
import { tr } from "@/lib/i18n";
import { HOSTS_CHANGED, type RemoteHost } from "@/lib/remoteHosts";
import { LOCAL_HOST } from "@/lib/workflows";

/** The figures of one group, as the host's `eval.stats` gives them (IKE-241): totals and counts, the averages are made here. */
export type EvalGroup = {
  key: string;
  name: string;
  runs: number;
  succeeded: number;
  failed: number;
  cancelled: number;
  limited: number;
  lost: number;
  costUsd: number;
  costed: number;
  turns: number;
  turned: number;
  seconds: number;
  timed: number;
  fixRuns: number;
  reruns: number;
  findings: { blocker: number; high: number; medium: number; low: number };
  denied: { name: string; count: number }[];
  workflowRuns: number;
  workflowDone: number;
};
export type EvalStats = { groups: EvalGroup[]; since: string; oldest?: string | null };
type By = "workflow" | "role" | "model";

/** Ended runs: what the share of finished ones is over. A run still going is not ended. */
const ended = (g: EvalGroup) => g.succeeded + g.failed + g.cancelled + g.limited + g.lost;
const share = (n: number, of: number) => (of === 0 ? "-" : `${Math.round((n / of) * 100)}%`);
const avg = (sum: number, n: number) => (n === 0 ? null : sum / n);
function duration(s: number | null): string {
  if (s === null) return "-";
  if (s < 60) return tr("{n} giây", { n: Math.round(s) });
  return tr("{n} phút", { n: Math.round(s / 6) / 10 });
}

function groupName(g: EvalGroup, by: By): string {
  if (!g.key) return tr("Task thường");
  if (by === "model" && g.key === "default") return tr("Mặc định");
  if (by === "model" && g.key === "unknown") return tr("Không rõ (lần chạy cũ)");
  return g.name || g.key;
}

/**
 * Agents › Đánh giá (IKE-241): figures of the headless runs one host keeps, for the last 7, 30 or 90 days, grouped by workflow, role or the
 * model asked. Read from what the host already keeps: no run is made for it.
 */
export function EvalsView({ epoch }: { epoch: number }) {
  const [hosts, setHosts] = useState<RemoteHost[]>([]);
  const [hostId, setHostId] = useState(LOCAL_HOST);
  const [days, setDays] = useState<"7" | "30" | "90">("30");
  const [by, setBy] = useState<By>("workflow");
  const [stats, setStats] = useState<EvalStats | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [again, setAgain] = useState(0);
  useEffect(() => {
    const read = () => void invoke<RemoteHost[]>("remote_hosts").then(setHosts, () => setHosts([]));
    read();
    window.addEventListener(HOSTS_CHANGED, read);
    return () => window.removeEventListener(HOSTS_CHANGED, read);
  }, []);
  useEffect(() => {
    let live = true;
    setError(null);
    const connect = hostId === LOCAL_HOST ? Promise.resolve() : invoke("host_connect", { hostId });
    void connect
      .then(() => invoke<EvalStats | null>("eval_stats", { ...(hostId === LOCAL_HOST ? {} : { hostId }), days: Number(days), by }))
      .then(
        (s) => live && setStats(s),
        (e) => live && (setStats(undefined), setError(String(e))),
      );
    return () => {
      live = false;
    };
  }, [hostId, days, by, epoch, again]);

  const name = (id: string) => (id === LOCAL_HOST ? tr("Máy này") : (hosts.find((h) => h.id === id)?.name ?? id));
  const oldest = stats?.oldest ? new Date(stats.oldest) : null;
  return (
    <div className="grid gap-3" data-testid="evals-view">
      <div className="flex flex-wrap items-center gap-2">
        {hosts.length > 0 && (
          <PickSelect value={hostId} onChange={setHostId} label={tr("Host")} options={[LOCAL_HOST, ...hosts.map((h) => h.id)].map((id) => [id, name(id)])} />
        )}
        <Segmented
          label={tr("Khoảng thời gian")}
          size="sm"
          value={days}
          onChange={setDays}
          options={[
            ["7", tr("7 ngày")],
            ["30", tr("30 ngày")],
            ["90", tr("90 ngày")],
          ]}
        />
        <Segmented
          label={tr("Nhóm theo")}
          size="sm"
          value={by}
          onChange={setBy}
          options={[
            ["workflow", tr("Quy trình")],
            ["role", tr("Vai")],
            ["model", tr("Model")],
          ]}
        />
        <Button size="sm" variant="ghost" onClick={() => setAgain((n) => n + 1)}>
          {tr("Tải lại")}
        </Button>
      </div>
      {error && <Alert variant="destructive">{error}</Alert>}
      {stats === null ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>{tr("Host này chưa có số liệu đánh giá")}</EmptyTitle>
            <EmptyDescription>{tr("Dừng các terminal của nó rồi mở lại ikeTerm để dùng host mới.")}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : stats && stats.groups.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>{tr("Chưa có lần chạy nào trong khoảng này")}</EmptyTitle>
            <EmptyDescription>{tr("Số liệu lấy từ các lần chạy headless mà host còn giữ.")}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        stats && (
          <>
            <p className="text-xs text-muted-foreground">
              {tr("Từ các lần chạy headless host còn giữ. Tỷ lệ xong = thành công / đã kết thúc (kể cả hỏng, hủy, hết hạn mức, mất).")}
              {by === "model" && ` ${tr("Model là model đã chọn khi chạy; agent của repo có thể dùng model khác.")}`}
              {oldest && ` ${tr("Lần chạy cũ nhất được tính: {date}.", { date: oldest.toLocaleDateString() })}`}
              {` ${tr("Host chỉ giữ 200 lần chạy quy trình mới nhất.")}`}
            </p>
            <Table data-testid="evals-table">
              <TableHeader>
                <TableRow>
                  <TableHead>{by === "workflow" ? tr("Quy trình") : by === "role" ? tr("Vai") : tr("Model")}</TableHead>
                  <TableHead className="text-right">{tr("Lần chạy")}</TableHead>
                  <TableHead className="text-right">{tr("Tỷ lệ xong")}</TableHead>
                  <TableHead className="text-right">{tr("Chi phí")}</TableHead>
                  <TableHead className="text-right">{tr("TB mỗi lần")}</TableHead>
                  <TableHead className="text-right">{tr("Lượt TB")}</TableHead>
                  <TableHead className="text-right">{tr("Thời gian TB")}</TableHead>
                  <TableHead className="text-right">{tr("Lần fixer")}</TableHead>
                  <TableHead className="text-right">{tr("Chạy lại task")}</TableHead>
                  <TableHead>{tr("Findings (mọi vòng)")}</TableHead>
                  <TableHead>{tr("Công cụ bị từ chối")}</TableHead>
                  {by === "workflow" && <TableHead className="text-right">{tr("Lần chạy quy trình xong")}</TableHead>}
                </TableRow>
              </TableHeader>
              <TableBody>
                {stats.groups.map((g) => {
                  const cost = avg(g.costUsd, g.costed);
                  const turns = avg(g.turns, g.turned);
                  const f = g.findings;
                  return (
                    <TableRow key={g.key} data-testid={`eval-${g.key || "plain"}`}>
                      <TableCell className="font-medium">{groupName(g, by)}</TableCell>
                      <TableCell className="text-right tabular-nums">{g.runs}</TableCell>
                      <TableCell className="text-right tabular-nums">{share(g.succeeded, ended(g))}</TableCell>
                      <TableCell className="text-right tabular-nums">{g.costed ? usd(g.costUsd) : "-"}</TableCell>
                      <TableCell className="text-right tabular-nums">{cost === null ? "-" : usd(cost)}</TableCell>
                      <TableCell className="text-right tabular-nums">{turns === null ? "-" : turns.toFixed(1)}</TableCell>
                      <TableCell className="text-right tabular-nums">{duration(avg(g.seconds, g.timed))}</TableCell>
                      <TableCell className="text-right tabular-nums">{g.fixRuns}</TableCell>
                      <TableCell className="text-right tabular-nums">{g.reruns}</TableCell>
                      <TableCell className="text-xs tabular-nums">
                        {f.blocker + f.high + f.medium + f.low === 0
                          ? "-"
                          : tr("{b} blocker · {h} high · {m} medium · {l} low", { b: f.blocker, h: f.high, m: f.medium, l: f.low })}
                      </TableCell>
                      <TableCell className="text-xs">{g.denied.length ? g.denied.map((d) => `${d.name} ×${d.count}`).join(", ") : "-"}</TableCell>
                      {by === "workflow" && <TableCell className="text-right tabular-nums">{g.key ? `${g.workflowDone}/${g.workflowRuns}` : "-"}</TableCell>}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </>
        )
      )}
    </div>
  );
}
