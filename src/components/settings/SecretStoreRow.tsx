import type { ReactNode } from "react";
import { LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { tr } from "@/lib/i18n";
import { cn } from "@/lib/utils";
import { needsCare, showRetry, viewKey, viewLines } from "@/lib/secretStore";
import type { SecretStore } from "@/lib/useSecretStore";
import { SettingRow } from "./ui";

/**
 * Where this host keeps its tokens (IKE-276): one line per panel, its `data-state` is `kind` or `kind:reason`. "Thử lại" asks the store
 * again after a lock, and moves what is left in the old file. While the host is silent the same button reads the state again.
 * `fenceHint` adds that a run without a fence reads the tokens; the Agent panel says it from the live fence instead.
 */
export function SecretStoreRow({ store, fenceHint = true, children }: { store: SecretStore; fenceHint?: boolean; children?: ReactNode }) {
  const { view, busy, actionError } = store;
  const lines = viewLines(view, tr, store.remote);
  const retry = view.phase === "ready" && showRetry(view.state);
  return (
    <SettingRow
      title={tr("Nơi lưu token")}
      keywords="token secret kho khóa key store keychain tệp file"
      description={
        <span className="flex flex-col gap-1">
          <span
            role="status"
            data-testid="secret-store"
            data-state={viewKey(view)}
            className={cn("flex flex-col gap-1", needsCare(view) && "text-state-waiting")}
          >
            {lines.map((l, i) => (
              <span key={i} className="flex items-start gap-1.5">
                {view.phase === "loading" && <LoaderCircle className="mt-0.5 size-3 shrink-0 animate-spin" aria-hidden />}
                <span>{l}</span>
              </span>
            ))}
          </span>
          {fenceHint && view.phase === "ready" && (
            <span data-testid="secret-store-hint">{tr("Khi lần chạy không có hàng rào, Bash của nó đọc được token của host (xem Cài đặt › Agent).")}</span>
          )}
          {actionError && (
            <span role="alert" data-testid="secret-store-error" className="text-state-error">
              {actionError}
            </span>
          )}
          {children}
        </span>
      }
    >
      {retry ? (
        <Button type="button" size="sm" variant="outline" data-testid="secret-store-retry" disabled={busy} onClick={() => void store.retry()}>
          {busy && <LoaderCircle className="animate-spin" />}
          {tr("Thử lại")}
        </Button>
      ) : view.phase === "error" ? (
        <Button type="button" size="sm" variant="outline" data-testid="secret-store-reload" onClick={store.reload}>
          {tr("Thử lại")}
        </Button>
      ) : null}
    </SettingRow>
  );
}
