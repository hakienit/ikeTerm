/**
 * When an agent's current status began, as the board shows it ("idle 16 min"). The app only learns a status at each poll, so a turn that
 * starts and ends between two polls changes nothing it can see. For an idle agent the transcript's last change is the better clock:
 * a later change than the remembered start means it worked since, and idle began when that work ended.
 */
export function statusSince(prev: { status: string; since?: number } | undefined, info: { status: string; lastActivity?: number | null }, now: number): number {
  if (prev?.status !== info.status || prev.since === undefined) return now;
  const worked = info.status === "idle" && typeof info.lastActivity === "number" && info.lastActivity > prev.since;
  return worked ? Math.min(info.lastActivity!, now) : prev.since;
}
