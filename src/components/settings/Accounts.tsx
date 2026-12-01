import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { confirmDialog } from "@/components/ConfirmHost";
import { LoaderCircle, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { tr } from "@/lib/i18n";
import { IS_DEV_APP } from "@/lib/dev";
import { cn } from "@/lib/utils";
import { type ClaudeAccount, type LoadedConfig } from "@/types";
import { SettingRow, Card } from "./ui";

type DeviceProfile = { id: string; email: string | null; imported: boolean };

type Props = {
  config: LoadedConfig;
  /** Opens a tab that signs a new account in, with that account's config dir. */
  onSignIn: (configDir: string) => void;
  /** Makes claude tabs run with this account (null: the system one) and restarts the open ones. */
  onSwitchAccount: (configDir: string | null, name: string) => void;
  /** Shown in the page's save bar. */
  onError: (message: string) => void;
};

/** Claude accounts: multiple accounts, adding one, the ones found, and importing a profile from another app on this device. */
export function AccountsSection({ config, onSignIn, onSwitchAccount, onError }: Props) {
  const [accounts, setAccounts] = useState<ClaudeAccount[] | null>(null);
  const [adding, setAdding] = useState(false);
  async function addAccount() {
    setAdding(true);
    try {
      onSignIn(await invoke<string>("account_add"));
    } catch (e) {
      onError(String(e));
    } finally {
      setAdding(false);
    }
  }
  const [device, setDevice] = useState<DeviceProfile[]>([]);
  useEffect(() => {
    invoke<ClaudeAccount[]>("claude_accounts").then(setAccounts, () => setAccounts([]));
    invoke<DeviceProfile[]>("device_profiles").then(setDevice, () => setDevice([]));
  }, []);
  const [importing, setImporting] = useState<string | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  /** Copies a profile found on this device and its token into ikeTerm once; the original stays as it is. */
  async function importFromDevice(p: DeviceProfile) {
    const ok = await confirmDialog(
      tr(
        "Chép tài khoản {name} vào ikeTerm, kèm token trong Keychain?\nApp đang dùng tài khoản này phải đã thoát hẳn. Sau khi chép, đừng dùng tài khoản này ở app đó nữa: hai bên làm mới cùng một token sẽ làm một bên bị đăng xuất.",
        { name: p.email ?? p.id },
      ),
      { title: tr("Nhập vào ikeTerm"), kind: "warning", okLabel: tr("Nhập"), cancelLabel: tr("Hủy") },
    ).catch(() => false);
    if (!ok) return;
    setImporting(p.id);
    setImportError(null);
    try {
      await invoke<string>("device_import", { id: p.id });
      setDevice((list) => list.map((x) => (x.id === p.id ? { ...x, imported: true } : x)));
      setAccounts(await invoke<ClaudeAccount[]>("claude_accounts"));
    } catch (e) {
      setImportError(String(e));
    } finally {
      setImporting(null);
    }
  }
  if (IS_DEV_APP)
    return (
      <Card>
        <SettingRow
          title={tr("Tài khoản Claude")}
          description={tr("Bản Dev chỉ dùng tài khoản hệ thống (~/.claude). Không thêm hay chọn tài khoản khác.")}
          keywords="account accounts login"
        >
          <span className="text-xs text-muted-foreground">{tr("Hệ thống")}</span>
        </SettingRow>
      </Card>
    );
  return (
    <>
      <Card>
        <SettingRow
          htmlFor="set-accounts"
          title={tr("Nhiều tài khoản Claude")}
          description={tr("Chọn tài khoản cho từng tab claude. Chưa mở: hiện ikeTerm dùng tài khoản hệ thống (~/.claude).")}
          keywords="account accounts profile login"
        >
          <Switch id="set-accounts" checked={config.claudeAccounts} disabled />
        </SettingRow>
      </Card>
      <Card>
        <SettingRow
          title={tr("Thêm tài khoản")}
          description={tr(
            "Tạo một profile trống trong ~/.iketerm/claude-profiles và mở tab đăng nhập (claude auth login). Token mới nằm riêng, không đụng tài khoản đang có.",
          )}
          keywords="add account login sign in"
        >
          <Button type="button" variant="outline" size="sm" disabled={adding} onClick={() => void addAccount()}>
            {adding ? <LoaderCircle data-icon="inline-start" className="animate-spin" /> : <Plus data-icon="inline-start" />}
            {tr("Thêm tài khoản")}
          </Button>
        </SettingRow>
      </Card>
      <Card title={tr("Tài khoản tìm thấy")}>
        <SettingRow
          title={tr("Tài khoản")}
          description={tr("ikeTerm chỉ đọc danh sách này. Không đọc token và không sửa file trong ~/.claude.")}
          keywords="account email system"
          stacked
        >
          {accounts === null ? (
            <span className="text-sm text-muted-foreground">…</span>
          ) : (
            <ul className="flex flex-col divide-y">
              {accounts.map((a) => {
                // The account claude tabs run with: the chosen one while multiple accounts are on, else the system one.
                const inUse = config.claudeAccounts && config.claudeAccount ? a.configDir === config.claudeAccount : a.source === "system";
                const name = a.email ?? a.configDir;
                return (
                  <li key={a.id} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="flex items-center gap-2 text-sm font-medium">
                        {a.email ?? tr("chưa đăng nhập")}
                        <Badge variant="outline" className="font-normal text-muted-foreground">
                          {a.source === "system" ? "System default" : "ikeTerm"}
                        </Badge>
                      </span>
                      <code className="truncate text-xs text-muted-foreground" title={a.configDir}>
                        {a.configDir}
                      </code>
                    </span>
                    <span className={cn("shrink-0 text-xs", inUse ? "text-primary" : "text-muted-foreground")}>
                      {inUse ? tr("Đang dùng") : tr("Đã lưu trong ikeTerm")}
                    </span>
                    {/* Picking is off until multiple accounts are turned on. */}
                    {config.claudeAccounts && !inUse && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        aria-label={`${tr("Dùng")} ${name}`}
                        onClick={() => onSwitchAccount(a.source === "system" ? null : a.configDir, name)}
                      >
                        {tr("Dùng")}
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </SettingRow>
      </Card>
      {device.some((p) => !p.imported) && (
        <Card title={tr("Nhập từ thiết bị")}>
          {device
            .filter((p) => !p.imported)
            .map((p) => (
              <SettingRow
                key={p.id}
                title={p.email ?? tr("chưa đăng nhập")}
                description={
                  importError && importing === null
                    ? importError
                    : tr(
                        "Tài khoản Claude đã đăng nhập trong app khác trên máy này. Chép profile và token một lần, không phải đăng nhập lại; bản gốc giữ nguyên.",
                      )
                }
                keywords="import device nhap thiet bi profile"
              >
                <Button type="button" variant="outline" size="sm" disabled={importing !== null} onClick={() => void importFromDevice(p)}>
                  {importing === p.id && <LoaderCircle data-icon="inline-start" className="animate-spin" />}
                  {tr("Nhập vào ikeTerm")}
                </Button>
              </SettingRow>
            ))}
        </Card>
      )}
    </>
  );
}
