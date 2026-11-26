import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Card } from "@/components/ui/card";
import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { basename } from "@/lib/worktrees";
import { Button } from "@/components/ui/button";
import { tr } from "@/lib/i18n";
import { usePoll } from "@/lib/tracking";
import type { UsageRow } from "@/types";

const REFRESH_MS = 10_000;
const MAX_ROWS = 15;

type Range = "today" | "week";

/** Hour key (`2026-10-14T08`, UTC) of local midnight `daysBack` days ago, the format Rust buckets use. */
function sinceHour(daysBack: number) {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - daysBack).toISOString().slice(0, 13);
}

const fmt = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const sum = (rows: UsageRow[], key: "turns" | "input" | "output" | "cacheCreate" | "cacheRead") => rows.reduce((n, r) => n + r[key], 0);

/** Groups rows by `key`, biggest total (input + output + cache) first. */
function group(rows: UsageRow[], key: (r: UsageRow) => string) {
  const map = new Map<string, UsageRow[]>();
  for (const r of rows) map.set(key(r), [...(map.get(key(r)) ?? []), r]);
  const total = (rs: UsageRow[]) => sum(rs, "input") + sum(rs, "output") + sum(rs, "cacheCreate") + sum(rs, "cacheRead");
  return [...map.entries()].sort((a, b) => total(b[1]) - total(a[1]));
}

/** Token use by hour, day, session, worktree and model. Shown in Settings > Usage; reads transcripts only while it is on screen. */
export function UsagePanel() {
  const [range, setRange] = useState<Range>("today");
  const [rows, setRows] = useState<UsageRow[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Refreshes only while the panel is mounted (its Settings section is open), so the app reads no transcripts the rest of the time.
  usePoll(
    () => invoke<UsageRow[]>("usage_query", { since: sinceHour(range === "today" ? 0 : 6) }),
    (next) => {
      setRows(next);
      setError(null);
    },
    [range],
    REFRESH_MS,
  );

  const shown = rows ?? [];
  const byWorktree = group(shown, (r) => r.cwd);
  const byModel = group(shown, (r) => r.model);
  const bySession = group(shown, (r) => r.sessionId);

  return (
    <div className="flex flex-col gap-4">
      <div className="flex gap-2">
        <Button size="sm" variant="ghost" aria-pressed={range === "today"} onClick={() => setRange("today")}>
          {tr("Hôm nay")}
        </Button>
        <Button size="sm" variant="ghost" aria-pressed={range === "week"} onClick={() => setRange("week")}>
          {tr("7 ngày")}
        </Button>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {rows === null && <p className="text-sm text-muted-foreground">{tr("Đang đọc transcript…")}</p>}
      {rows !== null && shown.length === 0 && <p className="text-sm text-muted-foreground">{tr("Chưa có dữ liệu trong khoảng này.")}</p>}
      {shown.length > 0 && (
        <>
          <div className="grid grid-cols-5 gap-3">
            {(
              [
                ["Lượt", sum(shown, "turns")],
                ["Input", sum(shown, "input")],
                ["Output", sum(shown, "output")],
                ["Cache tạo", sum(shown, "cacheCreate")],
                ["Cache đọc", sum(shown, "cacheRead")],
              ] as const
            ).map(([name, n]) => (
              <Card key={name} className="rounded-lg bg-muted/40 px-4 py-3">
                <p className="text-xs text-muted-foreground">{tr(name)}</p>
                <p className="text-lg font-semibold tabular-nums">{name === "Lượt" ? n : fmt.format(n)}</p>
              </Card>
            ))}
          </div>
          <UsageTable
            title={tr("Theo worktree")}
            head="Worktree"
            groups={byWorktree.slice(0, MAX_ROWS)}
            label={(rs) => `${basename(rs[0].cwd)}${rs[0].branch ? ` · ${rs[0].branch}` : ""}`}
            hint={(rs) => rs[0].cwd}
          />
          <UsageTable
            title={tr("Theo session")}
            head="Session"
            groups={bySession.slice(0, MAX_ROWS)}
            label={(rs) => `${basename(rs[0].cwd)}${rs[0].branch ? ` · ${rs[0].branch}` : ""} · ${rs[0].sessionId.slice(0, 8)}`}
            hint={(rs) => rs[0].sessionId}
          />
          <UsageTable title={tr("Theo model")} head="Model" groups={byModel} label={(rs) => rs[0].model} />
        </>
      )}
    </div>
  );
}

type TableProps = {
  title: string;
  head: string;
  groups: [string, UsageRow[]][];
  label: (rows: UsageRow[]) => string;
  hint?: (rows: UsageRow[]) => string;
};

function UsageTable({ title, head, groups, label, hint }: TableProps) {
  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="text-sm font-medium">{title}</h3>
      <Table className="w-full text-xs tabular-nums">
        <TableHeader className="text-left text-muted-foreground">
          <TableRow>
            <TableHead className="py-1.5 font-normal">{head}</TableHead>
            <TableHead className="text-right font-normal">{tr("Lượt")}</TableHead>
            <TableHead className="text-right font-normal">Input</TableHead>
            <TableHead className="text-right font-normal">Output</TableHead>
            <TableHead className="text-right font-normal">{tr("Cache tạo")}</TableHead>
            <TableHead className="text-right font-normal">{tr("Cache đọc")}</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {groups.map(([key, rs]) => (
            <TableRow key={key} className="border-t hover:bg-muted/40">
              <TableCell className="max-w-64 truncate py-2" title={hint?.(rs)}>
                {label(rs)}
              </TableCell>
              <TableCell className="text-right">{sum(rs, "turns")}</TableCell>
              <TableCell className="text-right">{fmt.format(sum(rs, "input"))}</TableCell>
              <TableCell className="text-right">{fmt.format(sum(rs, "output"))}</TableCell>
              <TableCell className="text-right">{fmt.format(sum(rs, "cacheCreate"))}</TableCell>
              <TableCell className="text-right">{fmt.format(sum(rs, "cacheRead"))}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </section>
  );
}
