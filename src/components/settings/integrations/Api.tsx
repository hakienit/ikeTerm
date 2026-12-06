import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { CodeBlock } from "@/components/ui/code-block";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { confirmDialog } from "@/components/ConfirmHost";
import { tr } from "@/lib/i18n";
import type { ApiToken } from "@/lib/useApiRequests";
import { Card, SettingRow } from "../ui";

const SCOPES: [string, string][] = [
  ["read", "Đọc quy trình, lần chạy và task"],
  ["task", "Xin tạo task"],
  ["run", "Xin chạy quy trình"],
];
const when = (iso?: string | null) => (iso ? new Date(iso).toLocaleString() : tr("chưa dùng"));

/**
 * Settings › Integrations › API (Phase 7): the tokens of the local HTTP API of this machine's host. A token's secret is shown once, in the
 * dialog that made it, and kept nowhere on this side.
 */
export function Api() {
  const [tokens, setTokens] = useState<ApiToken[] | null>(null);
  const [port, setPort] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Why this host has no API (it is not the host of this machine, or an older one): the form is not offered. */
  const [unavailable, setUnavailable] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [scopes, setScopes] = useState<string[]>(["read"]);
  const [busy, setBusy] = useState(false);
  const [made, setMade] = useState<{ name: string; secret: string; port: number | null } | null>(null);
  async function load() {
    try {
      const l = await invoke<{ tokens: ApiToken[]; port?: number | null }>("api_token_list");
      setTokens(l.tokens);
      setPort(l.port ?? null);
      setUnavailable(null);
    } catch (e) {
      setTokens([]);
      setUnavailable(String(e));
    }
  }
  useEffect(() => void load(), []);
  async function create() {
    setBusy(true);
    setError(null);
    try {
      const ok = await invoke<{ token: ApiToken; secret: string }>("api_token_create", { name: name.trim(), scopes });
      const l = await invoke<{ tokens: ApiToken[]; port?: number | null }>("api_token_list");
      setMade({ name: ok.token.name, secret: ok.secret, port: l.port ?? null });
      setName("");
      setTokens(l.tokens);
      setPort(l.port ?? null);
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  async function revoke(t: ApiToken) {
    const ok = await confirmDialog(tr("Token {name} sẽ không dùng được nữa. Các yêu cầu đang chờ của nó bị từ chối.", { name: t.name }), {
      title: tr("Thu hồi token {name}?", { name: t.name }),
      okLabel: tr("Thu hồi"),
      kind: "warning",
    });
    if (!ok) return;
    try {
      await invoke("api_token_revoke", { id: t.id });
    } catch (e) {
      setError(String(e));
    }
    await load();
  }
  const toggle = (s: string, on: boolean) => setScopes((x) => (on ? [...x, s] : x.filter((y) => y !== s)));
  const off = unavailable !== null;
  return (
    <>
      <Card title={tr("API cục bộ")}>
        <SettingRow
          title={tr("Địa chỉ")}
          description={
            off
              ? unavailable
              : port
                ? tr("Script trên máy này gọi được http://127.0.0.1:{port}. Mọi việc nó xin đều chờ bạn duyệt ở Agents › Task.", { port })
                : tr("Chưa mở. API mở khi có token đầu tiên.")
          }
          keywords="api token http"
        >
          {null}
        </SettingRow>
        {tokens?.map((t) => (
          <SettingRow
            key={t.id}
            title={t.name}
            description={tr("{scopes} · dùng lần cuối: {last}", { scopes: t.scopes.join(", "), last: when(t.lastUsedAt) })}
            keywords="api token"
          >
            <Button type="button" size="sm" variant="outline" data-testid={`api-revoke-${t.id}`} onClick={() => void revoke(t)}>
              {tr("Thu hồi")}
            </Button>
          </SettingRow>
        ))}
        {!off && (
          <SettingRow title={tr("Token mới")} description={tr("Chọn những gì token được làm. Không đổi được sau khi tạo.")} keywords="api token" stacked>
            <div className="grid gap-2">
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={tr("Tên, ví dụ: bot CI")} aria-label={tr("Tên token")} />
              <div className="flex flex-wrap gap-4">
                {SCOPES.map(([s, label]) => (
                  <label key={s} className="flex items-center gap-2 text-sm">
                    <Checkbox checked={scopes.includes(s)} onCheckedChange={(v) => toggle(s, v === true)} aria-label={tr(label)} />
                    {tr(label)}
                  </label>
                ))}
              </div>
              {error && <span className="text-xs text-state-error">{error}</span>}
              <Button
                type="button"
                size="sm"
                className="justify-self-start"
                disabled={busy || !name.trim() || scopes.length === 0}
                onClick={() => void create()}
              >
                {tr("Tạo token")}
              </Button>
            </div>
          </SettingRow>
        )}
      </Card>
      {made && (
        <Dialog open onOpenChange={(o) => !o && setMade(null)}>
          <DialogContent className="max-w-xl">
            <DialogHeader>
              <DialogTitle>{tr("Token {name}", { name: made.name })}</DialogTitle>
              <DialogDescription>{tr("Chép token ngay: ikeTerm không giữ nó và không hiện lại.")}</DialogDescription>
            </DialogHeader>
            <CodeBlock data-testid="api-secret">{made.secret}</CodeBlock>
            {made.port && (
              <CodeBlock className="text-muted-foreground">{`curl -H "Authorization: Bearer ${made.secret}" http://127.0.0.1:${made.port}/v1/workflows`}</CodeBlock>
            )}
            <DialogFooter>
              <Button variant="outline" onClick={() => void navigator.clipboard.writeText(made.secret)}>
                {tr("Chép")}
              </Button>
              <Button onClick={() => setMade(null)}>{tr("Xong")}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
