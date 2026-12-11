/** Setting up the webhook that wakes a host monitor (IKE-200): its secret, the Funnel command, the URL, and what the host says of it. */
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { Copy } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { CodeBlock } from "@/components/ui/code-block";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { confirmDialog } from "@/components/ConfirmHost";
import type { Tailscale } from "@/components/settings/integrations/PhoneWeb";
import { hostArgs, WEBHOOK_PORT, WEBHOOK_PUBLIC, type HostMonitors } from "@/lib/hostMonitors";
import { tr } from "@/lib/i18n";
import { savedText } from "@/lib/secretStore";
import { toast } from "@/lib/toast";
import { LOCAL_HOST } from "@/lib/workflows";

const SOURCE = { github: "GitHub", linear: "Linear" } as const;

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-2">
      <h3 className="text-sm font-semibold">
        {n}. {title}
      </h3>
      {children}
    </section>
  );
}

const copy = (text: string) => void navigator.clipboard.writeText(text).catch((e) => toast.error(String(e)));

export function WebhookDialog({ hm }: { hm: HostMonitors }) {
  const at = hm.webhookOf!;
  const row = hm.rows.find((r) => r.hostId === at.hostId && r.monitor.id === at.id);
  const local = at.hostId === LOCAL_HOST;
  const [made, setMade] = useState<string | null>(null);
  const [pasted, setPasted] = useState("");
  const [busy, setBusy] = useState(false);
  const [ts, setTs] = useState<Tailscale | null>(null);
  const [looked, setLooked] = useState(0);

  useEffect(() => {
    if (!local) return;
    let live = true;
    invoke<Tailscale>("tailscale_status", { port: WEBHOOK_PORT }).then(
      (t) => live && setTs(t),
      () => live && setTs(null),
    );
    return () => void (live = false);
  }, [local, looked]);

  const m = row?.monitor;
  const close = () => hm.setWebhookOf(null);
  if (!m?.webhook) return null;
  const source = SOURCE[m.webhook];
  const port = m.webhookPort ?? WEBHOOK_PORT;
  const command = `tailscale funnel --bg --https=${WEBHOOK_PUBLIC} http://127.0.0.1:${port}`;
  const url = `https://${(local && ts?.name) || tr("<tên máy của host>.ts.net")}:${WEBHOOK_PUBLIC}/webhook/${m.id}`;

  /** The secret kept on the host: one it makes (GitHub), shown here once, or the one the source made (Linear). */
  async function keep(value: string | null) {
    setBusy(true);
    try {
      const back = await invoke<string | null>("host_monitor_webhook_secret", { ...hostArgs(at.hostId), id: m!.id, value });
      setMade(back);
      setPasted("");
      await hm.again(at.hostId);
    } catch (e) {
      toast.error(String(e));
    } finally {
      setBusy(false);
    }
  }

  /** A new secret breaks the webhook that works until it is pasted on GitHub: asked first. */
  async function remake() {
    const ok =
      !m!.webhookSecret ||
      (await confirmDialog(tr("Tạo secret mới? Webhook trên GitHub bị từ chối cho tới khi bạn dán secret mới vào đó."), {
        title: tr("Tạo secret mới"),
        kind: "warning",
        okLabel: tr("Tạo secret mới"),
        cancelLabel: tr("Hủy"),
      }));
    if (ok) await keep(null);
  }

  return (
    <Dialog open onOpenChange={(o) => !o && !busy && close()}>
      <DialogContent className="sm:max-w-2xl" data-testid="webhook-setup">
        <DialogHeader>
          <DialogTitle>{tr("Webhook {source} cho {name}", { source, name: m.name })}</DialogTitle>
          <DialogDescription>
            {tr("Mỗi webhook có chữ ký đúng làm monitor chạy ở nhịp kế tiếp, cách nhau ít nhất 30 giây. Host không đọc nội dung webhook.")}
          </DialogDescription>
        </DialogHeader>
        <ul aria-label={tr("Tình trạng webhook")} className="grid gap-1 rounded-md border p-2 text-xs">
          <li className={m.webhookError ? "text-state-error" : undefined}>
            {m.webhookError
              ? tr("Host {host} không nghe được webhook: {error}", { host: row!.hostName, error: m.webhookError })
              : m.webhookPort
                ? tr("Host {host} đang nghe ở cổng {port} trên 127.0.0.1.", { host: row!.hostName, port: m.webhookPort })
                : tr("Host {host} chưa nghe webhook.", { host: row!.hostName })}
          </li>
          <li className={m.webhookSecret ? undefined : "text-state-waiting"}>
            {savedText(m.webhookSecret, m.webhookError, tr("Đã có secret."), tr("Chưa có secret: mọi webhook đều bị từ chối."))}
          </li>
          <li>{m.webhookAt ? tr("Lần nhận cuối: {time}.", { time: new Date(m.webhookAt).toLocaleString() }) : tr("Chưa nhận webhook nào.")}</li>
          {!!m.webhookRefused && <li>{tr("Đã từ chối {count} lần từ khi host chạy (chữ ký sai hoặc chưa có secret).", { count: m.webhookRefused })}</li>}
        </ul>
        <div className="grid max-h-[55vh] gap-4 overflow-y-auto pr-1">
          <Step n={1} title={tr("Secret")}>
            {m.webhook === "github" ? (
              <>
                {!made && (
                  <p className="text-xs text-muted-foreground">
                    {m.webhookSecret
                      ? tr("Tạo secret mới thì secret cũ thôi dùng được: dán secret mới vào webhook trên GitHub.")
                      : tr("Host tạo một secret ngẫu nhiên và giữ trong máy của nó. ikeTerm chỉ hiện secret này một lần.")}
                  </p>
                )}
                {made ? (
                  <div className="grid gap-1.5">
                    <div className="flex items-start gap-2">
                      <CodeBlock data-testid="webhook-secret" className="min-w-0 flex-1 break-all whitespace-pre-wrap">
                        {made}
                      </CodeBlock>
                      <Button size="icon-sm" variant="outline" aria-label={tr("Chép secret")} onClick={() => copy(made)}>
                        <Copy />
                      </Button>
                    </div>
                    <p className="text-xs text-state-waiting">{tr("Chép ngay: đóng hộp này thì không xem lại được.")}</p>
                  </div>
                ) : (
                  <Button
                    className="justify-self-start"
                    size="sm"
                    variant={m.webhookSecret ? "outline" : "default"}
                    disabled={busy}
                    onClick={() => void remake()}
                  >
                    {m.webhookSecret ? tr("Tạo secret mới") : tr("Tạo secret")}
                  </Button>
                )}
              </>
            ) : (
              <>
                <p className="text-xs text-muted-foreground">
                  {local
                    ? tr("Linear tạo signing secret cho mỗi webhook. Tạo webhook ở bước 4, rồi dán secret đó vào đây.")
                    : tr(
                        "Linear tạo signing secret cho mỗi webhook. Tạo webhook ở bước 4, rồi dán secret đó vào đây: secret được gửi tới host {host} và chỉ giữ ở đó.",
                        {
                          host: row!.hostName,
                        },
                      )}
                </p>
                <div className="flex gap-2">
                  <Input
                    type="password"
                    autoComplete="off"
                    aria-label={tr("Signing secret của Linear")}
                    placeholder={m.webhookSecret ? tr("Dán secret mới để thay") : tr("Signing secret của Linear")}
                    value={pasted}
                    onChange={(e) => setPasted(e.target.value)}
                  />
                  <Button size="sm" disabled={busy || pasted.trim().length < 8} onClick={() => void keep(pasted.trim())}>
                    {tr("Lưu secret")}
                  </Button>
                </div>
              </>
            )}
          </Step>
          <Step n={2} title={tr("Mở cổng bằng Tailscale Funnel")}>
            <p className="text-xs text-muted-foreground">
              {local
                ? tr("Chạy lệnh này trên máy này. Funnel chỉ mở cổng {public} tới host; trang điện thoại vẫn chỉ trong tailnet.", { public: WEBHOOK_PUBLIC })
                : tr("Chạy lệnh này trên máy của host {host}. Funnel chỉ mở cổng {public} tới host.", { host: row!.hostName, public: WEBHOOK_PUBLIC })}
            </p>
            <div className="flex items-start gap-2">
              <CodeBlock data-testid="webhook-funnel" className="min-w-0 flex-1">
                {command}
              </CodeBlock>
              <Button size="icon-sm" variant="outline" aria-label={tr("Chép lệnh")} onClick={() => copy(command)}>
                <Copy />
              </Button>
            </div>
            {local && (
              <div className="flex items-center gap-2 text-xs" data-testid="webhook-funnel-state">
                <span className="min-w-0 flex-1">
                  {!ts
                    ? tr("Đang xem Tailscale…")
                    : !ts.installed
                      ? tr("Chưa thấy Tailscale trên máy này.")
                      : ts.running === false
                        ? tr("Tailscale chưa chạy hoặc chưa đăng nhập.")
                        : ts.funnelTo === WEBHOOK_PUBLIC
                          ? tr("Funnel đang mở cổng {public} tới host.", { public: WEBHOOK_PUBLIC })
                          : ts.funnelTo != null
                            ? tr("Funnel mở host ở cổng {port}, không phải {public}: URL dưới đây không tới.", { port: ts.funnelTo, public: WEBHOOK_PUBLIC })
                            : tr("Chưa thấy Funnel mở cổng {public} tới host.", { public: WEBHOOK_PUBLIC })}
                </span>
                <Button size="xs" variant="outline" disabled={!ts} onClick={() => (setTs(null), setLooked((n) => n + 1))}>
                  {tr("Kiểm tra lại")}
                </Button>
              </div>
            )}
            <p className="text-xs text-muted-foreground">{tr("Tắt: tailscale funnel --bg --https={public} off", { public: WEBHOOK_PUBLIC })}</p>
          </Step>
          <Step n={3} title={tr("URL của webhook")}>
            <div className="flex items-start gap-2">
              <CodeBlock data-testid="webhook-url" className="min-w-0 flex-1 break-all whitespace-pre-wrap">
                {url}
              </CodeBlock>
              <Button size="icon-sm" variant="outline" aria-label={tr("Chép URL")} onClick={() => copy(url)}>
                <Copy />
              </Button>
            </div>
            {(!local || !ts?.name) && <p className="text-xs text-muted-foreground">{tr("Thay phần tên máy bằng tên trong tailnet của máy chạy host.")}</p>}
          </Step>
          <Step n={4} title={tr("Tạo webhook trên {source}", { source })}>
            <p className="text-xs text-muted-foreground">
              {m.webhook === "github"
                ? tr(
                    "Repo › Settings › Webhooks › Add webhook. Payload URL: URL ở bước 3. Content type: application/json. Secret: secret ở bước 1. Chỉ chọn các sự kiện monitor này đọc, như Issues hay Pull requests.",
                  )
                : tr("Settings › API › Webhooks › New webhook. URL: URL ở bước 3. Chỉ chọn các loại dữ liệu monitor này đọc, như Issues hay Comments.")}
            </p>
          </Step>
          <Alert>
            <AlertDescription className="grid gap-1 text-xs">
              <span>{tr("Body trên 1 MB bị từ chối, nên chỉ chọn những sự kiện cần.")}</span>
              <span>{tr("Mất webhook chỉ làm chậm: monitor vẫn chạy theo lịch của nó.")}</span>
              <span>{tr("Chuyển monitor sang host khác thì nó có id mới: cần URL mới và secret mới.")}</span>
            </AlertDescription>
          </Alert>
        </div>
        <DialogFooter>
          <Button variant="outline" disabled={busy} onClick={close}>
            {tr("Xong")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
