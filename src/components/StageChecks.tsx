// The checks a stage requires, in the view of a run (V4-5, AC43), and the note of a gate whose content a check fixer changed. The word of a
// check is the stage's (`StageCheck.state`); its output is asked only when it is opened.
import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ChevronRight, ShieldOff, TriangleAlert } from "lucide-react";
import { LOOK, Output } from "@/components/ChecksPart";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { duration, gateOfError, keptOutput, notes, STATE_WORD, visibleCommand } from "@/lib/checks";
import { hostArgs } from "@/lib/hostMonitors";
import { tr } from "@/lib/i18n";
import type { Gate } from "@/lib/tasks";
import { visible } from "@/lib/transcript";
import { asHostError } from "@/lib/viec";
import type { StageCheck } from "@/lib/workflows";
import type { CheckResults, CheckRun } from "@/types";

const muted = "text-xs break-words text-muted-foreground";

/** The stages whose condition was not true, said where a person approves what comes after them (AC69). */
export function PassedOverNote({ stages }: { stages: Gate["passedOver"] }) {
  return stages?.map(({ name, reported }, i) => (
    <span key={i} className="block break-words text-muted-foreground" data-testid="gate-passed-over">
      {tr(reported ? "Đã bỏ qua: {stage} (điều kiện không đúng, theo số lỗi agent tự báo)" : "Đã bỏ qua: {stage} (điều kiện không đúng)", {
        stage: visible(name),
      })}
    </span>
  ));
}

export function CheckFixNote({ fix }: { fix: Gate["checkFix"] }) {
  if (!fix) return null;
  return (
    <span className="block text-state-waiting" data-testid="gate-check-fix">
      {tr("Người sửa đã đổi tệp sau khi các bước chạy xong.")}
      {fix.deciding && ` ${tr("Trong các tệp đã đổi có tệp quyết định kiểm tra chạy gì.")}`}
    </span>
  );
}

/** `off`: the host is not ready, and nothing is sent to it. A stage without checks draws nothing. */
/** `full`: the panel of the check node of a run shows each row open, with the times of its run (AC60). */
export function StageChecks({ hostId, checks, off, full = false }: { hostId: string; checks?: StageCheck[]; off: boolean; full?: boolean }) {
  if (!checks?.length) return null;
  return (
    <div className="grid min-w-0 gap-1.5 border-t px-2.5 py-1.5">
      <p className={muted}>{tr("Kiểm tra")}</p>
      <ul aria-label={tr("Kiểm tra")} className="grid min-w-0 gap-2">
        {checks.map((c) => (
          <Row key={c.name} hostId={hostId} check={c} off={off} full={full} />
        ))}
      </ul>
    </div>
  );
}

function Row({ hostId, check: c, off, full }: { hostId: string; check: StageCheck; off: boolean; full: boolean }) {
  const [open, setOpen] = useState(full);
  // a state this page does not know reads as on a result (`rowState`)
  const state = Object.hasOwn(STATE_WORD, c.state) ? c.state : "refused";
  const look = LOOK[state];
  return (
    <li data-testid={`stage-check-${c.name}`} className="grid min-w-0 gap-1">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Badge variant={look.tone}>
          <look.icon aria-hidden="true" className={state === "running" ? "animate-spin" : undefined} />
          {tr(STATE_WORD[state])}
        </Badge>
        <b className="min-w-0 text-xs break-all">{visibleCommand(c.name)}</b>
        {c.exitCode !== undefined && (
          <span className={muted}>
            {tr("Mã thoát")} {c.exitCode}
          </span>
        )}
        {c.fenced === false && (
          <Badge variant="waiting">
            <ShieldOff aria-hidden="true" />
            {tr("Không rào")}
          </Badge>
        )}
      </div>
      {c.flagged?.map((file) => (
        <p key={file} className="flex min-w-0 gap-1.5 text-xs text-state-waiting">
          <TriangleAlert aria-hidden="true" className="mt-0.5 size-3 shrink-0" />
          <span className="min-w-0 break-words">{tr("Tác tử đã sửa {file}: nó quyết định kiểm tra chạy gì.", { file: visible(file) })}</span>
        </p>
      ))}
      {c.id && (
        <details open={full} className="group min-w-0" onToggle={(e) => setOpen(e.currentTarget.open)}>
          <summary className="flex w-fit cursor-pointer list-none items-center gap-1 rounded-md text-xs text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50 [&::-webkit-details-marker]:hidden">
            <ChevronRight aria-hidden="true" className="size-3 group-open:rotate-90" />
            {tr("Lệnh và đầu ra")}
          </summary>
          {/* asked again when the run of the check or its word changes */}
          {open && <Kept key={`${c.id}/${c.state}`} hostId={hostId} id={c.id} off={off} times={full} />}
        </details>
      )}
    </li>
  );
}

type Got = { run: CheckRun | null } | { error: string } | { down: true };

function Kept({ hostId, id, off, times }: { hostId: string; id: string; off: boolean; times: boolean }) {
  const [got, setGot] = useState<Got | null>(null);
  const [tries, setTries] = useState(0);
  // the end of a run is what says why
  const toEnd = useCallback((el: HTMLDivElement | null) => {
    if (el) el.scrollTop = el.scrollHeight;
  }, []);
  useEffect(() => {
    if (off) return;
    let live = true;
    invoke<{ run: CheckRun | null }>("host_check_get", { ...hostArgs(hostId), args: { id } }).then(
      (a) => live && setGot(a),
      (e) => {
        const { code, message } = asHostError(e);
        if (live) setGot(gateOfError(code) === "down" ? { down: true } : { error: message });
      },
    );
    return () => {
      live = false;
    };
  }, [hostId, id, off, tries]);

  const body = () => {
    if (!got)
      return (
        <p role="status" className={muted}>
          {off ? tr("Host chưa sẵn sàng.") : tr("Đang đọc…")}
        </p>
      );
    // the button goes with what it says: the focus goes to the line that opened this
    const retry = (
      <Button
        size="xs"
        variant="outline"
        className="ml-2"
        onClick={(e) => {
          e.currentTarget.closest("details")?.querySelector("summary")?.focus();
          setGot(null);
          setTries(tries + 1);
        }}
      >
        {tr("Thử lại")}
      </Button>
    );
    if ("down" in got)
      return (
        <p role="status" className={muted}>
          {tr("Host chưa sẵn sàng.")}
          {retry}
        </p>
      );
    if ("error" in got)
      return (
        <p role="alert" className="text-xs break-words text-state-error">
          {tr("Không đọc được kết quả kiểm tra: {why}", { why: visible(got.error) })}
          {retry}
        </p>
      );
    const { run } = got;
    if (!run) return <p className={muted}>{tr("Đầu ra không còn được giữ.")}</p>;
    const { note, text } = keptOutput(tr, run);
    return (
      <>
        <code className="font-mono text-xs break-all">{visibleCommand(run.command)}</code>
        {times && run.startedAt && (
          <p className={muted}>
            {tr("Bắt đầu")}: {new Date(run.startedAt).toLocaleString()}
            {run.endedAt && ` · ${tr("Thời lượng")}: ${duration(tr, Date.parse(run.endedAt) - Date.parse(run.startedAt))}`}
          </p>
        )}
        {/* the changed files stand on the row already, and a row asked by id is never "Cũ", the one note that needs the results */}
        {notes(tr, { ...run, flagged: undefined }, {} as CheckResults).map((n) => (
          <p key={n.text} className={muted}>
            {n.text}
          </p>
        ))}
        {note && <p className={muted}>{note}</p>}
        {text !== null && <Output ref={toEnd} text={text} />}
      </>
    );
  };
  return <div className="mt-1 grid min-w-0 gap-1.5">{body()}</div>;
}
