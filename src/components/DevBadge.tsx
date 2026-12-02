import { IS_DEV_APP } from "@/lib/dev";
import { tr } from "@/lib/i18n";

/** Beside the app name in "ikeTerm Dev", so the Dev window is never taken for the release one. Nothing in the release app. */
export function DevBadge() {
  if (!IS_DEV_APP) return null;
  return (
    <span
      data-testid="dev-badge"
      title={tr("Bản Dev để thử thay đổi. Không tự cập nhật, chỉ dùng tài khoản hệ thống.")}
      className="ml-1.5 shrink-0 rounded bg-state-waiting/20 px-1.5 py-px text-(length:--text-2xs) font-semibold tracking-wide text-state-waiting uppercase"
    >
      Dev
    </span>
  );
}
