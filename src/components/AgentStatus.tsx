import { useEffect, useState } from "react";
import { BellRing, LoaderCircle } from "lucide-react";
import { tr } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { needsYou, type AgentInfo } from "@/types";

/** Claude Code's own status words, in the app language. Any other value shows as it is. */
export function statusLabel(status: string): string {
  const label = { busy: "đang chạy", idle: "rảnh", waiting: "cần bạn", shell: "lệnh nền đang chạy" }[status];
  return label ? tr(label) : status;
}

/** Why a queued prompt has not gone out yet. Only `idle` sends it, so every other status waits, and the note says which. */
export function queueNote(status: string): string {
  if (status === "shell") return tr("xếp hàng 1 prompt, chờ lệnh nền xong");
  if (status === "busy" || status === "idle") return tr("xếp hàng 1 prompt");
  if (status === "waiting") return tr("xếp hàng 1 prompt, chờ bạn trả lời");
  return tr("xếp hàng 1 prompt, trạng thái {status} chưa hỗ trợ", { status });
}

/** Re-renders every 30 s so the time a tab has spent in its status keeps moving. */
export function useNow() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** `5 phút`, `2 giờ` (`5 min`, `2 h` in English). Empty under one minute. */
/** A busy agent whose transcript has not changed for this long gets a "may be stuck" note. A long build or test run looks the same. */
const STUCK_MS = 10 * 60_000;

/** "may be stuck, 12 min without progress", or "" while the agent moves. */
export function stuckNote(agent: AgentInfo, now: number): string {
  const last = agent.lastActivity;
  if (agent.status !== "busy" || !last || now - last < STUCK_MS) return "";
  return tr("có thể kẹt, {time} không tiến triển", { time: elapsed(last, now) });
}

export function elapsed(since: number | undefined, now: number): string {
  const minutes = since ? Math.floor((now - since) / 60_000) : 0;
  if (minutes < 1) return "";
  if (minutes < 60) return tr("{n} phút", { n: minutes });
  const hours = Math.floor(minutes / 60);
  return hours < 48 ? tr("{n} giờ", { n: hours }) : tr("{n} ngày", { n: Math.floor(hours / 24) });
}

/**
 * The one place that maps a status to a look. Color never carries a status alone: waiting is a pulsing bell, busy a spinner,
 * the rest are a dot with a label. Pulse and spin stop under `prefers-reduced-motion`. Any status Claude Code adds later
 * shows as a hollow ring with its raw name.
 */
export function AgentDot({ agent }: { agent: AgentInfo | undefined }) {
  if (!agent) return null;
  if (needsYou(agent))
    return (
      <BellRing role="img" aria-label={tr("Cần bạn")} className="size-3.5 shrink-0 animate-pulse text-state-waiting motion-reduce:animate-none">
        <title>{agent.waitingFor ?? tr("Cần bạn")}</title>
      </BellRing>
    );
  if (agent.status === "busy")
    return <LoaderCircle aria-label={tr("Đang chạy")} className="size-3.5 shrink-0 animate-spin text-state-busy motion-reduce:animate-none" />;
  const look = agent.status === "idle" ? "bg-muted-foreground" : agent.status === "shell" ? "bg-state-shell" : "border-[1.5px] border-muted-foreground";
  const label = statusLabel(agent.status);
  return <span role="img" aria-label={label} title={label} className={cn("size-2 shrink-0 rounded-full", look)} />;
}

const PILL: Record<string, string> = {
  waiting: "bg-state-waiting/15 text-state-waiting",
  busy: "bg-state-busy/15 text-state-busy",
  shell: "bg-state-shell/15 text-state-shell",
};

/** The status as a word, for places where a dot alone is too quiet. Same labels as `AgentDot`. */
export function StatusPill({ agent, className }: { agent: AgentInfo; className?: string }) {
  const label = statusLabel(agent.status);
  return (
    <span
      title={agent.waitingFor ?? undefined}
      className={cn("shrink-0 rounded-full px-2 py-0.5 first-letter:uppercase", PILL[agent.status] ?? "bg-muted text-muted-foreground", className)}
    >
      {label}
    </span>
  );
}
