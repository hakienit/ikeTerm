import { tr } from "@/lib/i18n";

/** Where this Desktop stands with a host (IKE-203), as `desktop_status` says it. */
export type DesktopStatus = {
  state: "accepted" | "waiting" | "failed" | "nokey" | "trusted";
  message?: string | null;
  keys: { publicKey: string; label: string; accepted: boolean; addedAt: string }[];
  me?: string | null;
  /** The host enforces roles. Absent: a Rust side from before H5 never sends it, so nothing new shows. */
  roles?: boolean;
  hostPid?: number | null;
  resetFiles?: string[];
};

/** Why this Desktop may not approve on a host, or null when it may. */
export function unaccepted(d: DesktopStatus | null): string | null {
  switch (d?.state) {
    case "waiting":
      return tr("Host này đã nhận một Desktop khác. Mở Cài đặt › Agent ở Desktop đó và bấm Nhận cho khóa {key} của Desktop này.", { key: short(d.me) });
    case "failed":
      return tr("Desktop này không chứng minh được với host: {why}", { why: d.message ?? "" });
    case "nokey":
      return tr("Desktop này chưa có khóa. Mở lại ikeTerm để tạo khóa.");
    default:
      return null;
  }
}

/** The start of a public key, to compare one Desktop's key with what another lists. */
export const short = (key?: string | null) => (key ?? "").slice(0, 8);
