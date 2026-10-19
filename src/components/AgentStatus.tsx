import { useEffect, useState } from "react";
import { BellRing, LoaderCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import { needsYou, type AgentInfo } from "@/types";

/** Claude Code's own status words in Vietnamese. Any other value shows as it is. */
export const STATUS_LABEL: Record<string, string> = { busy: "đang chạy", idle: "rảnh", waiting: "cần bạn", shell: "lệnh nền đang chạy" };

/** Re-renders every 30 s so the time a tab has spent in its status keeps moving. */
export function useNow() {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** `5 phút`, `2 giờ`. Empty under one minute. */
export function elapsed(since: number | undefined, now: number): string {
  const minutes = since ? Math.floor((now - since) / 60_000) : 0;
  if (minutes < 1) return "";
  return minutes < 60 ? `${minutes} phút` : `${Math.floor(minutes / 60)} giờ`;
}

/**
 * The one place that maps a status to a look. Color never carries a status alone: waiting is a pulsing bell, busy a spinner,
 * the rest are a dot with a label. Pulse and spin stop under `prefers-reduced-motion`. Any status Claude Code adds later
 * shows as a hollow ring with its raw name.
 */
export function AgentDot({ agent }: { agent: AgentInfo | undefined }) {
  if (!agent) return null;
  if (needsYou(agent)) return <BellRing role="img" aria-label="Cần bạn" className="size-3.5 shrink-0 animate-pulse text-state-waiting motion-reduce:animate-none"><title>{agent.waitingFor ?? "Cần bạn"}</title></BellRing>;
  if (agent.status === "busy") return <LoaderCircle aria-label="Đang chạy" className="size-3.5 shrink-0 animate-spin text-state-busy motion-reduce:animate-none" />;
  const look = agent.status === "idle" ? "bg-muted-foreground" : agent.status === "shell" ? "bg-state-shell" : "border-[1.5px] border-muted-foreground";
  const label = STATUS_LABEL[agent.status] ?? agent.status;
  return <span role="img" aria-label={label} title={label} className={cn("size-2 shrink-0 rounded-full", look)} />;
}

const PILL: Record<string, string> = {
  waiting: "bg-state-waiting/15 text-state-waiting",
  busy: "bg-state-busy/15 text-state-busy",
  shell: "bg-state-shell/15 text-state-shell",
};

/** The status as a word, for places where a dot alone is too quiet. Same labels as `AgentDot`. */
export function StatusPill({ agent, className }: { agent: AgentInfo; className?: string }) {
  const label = STATUS_LABEL[agent.status] ?? agent.status;
  return (
    <span title={agent.waitingFor ?? undefined} className={cn("shrink-0 rounded-full px-2 py-0.5 first-letter:uppercase", PILL[agent.status] ?? "bg-muted text-muted-foreground", className)}>
      {label}
    </span>
  );
}
