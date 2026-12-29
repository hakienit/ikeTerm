import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { ChevronRight, Copy, LoaderCircle, Plus } from "lucide-react";
import { confirmDialog } from "@/components/ConfirmHost";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { CodeBlock } from "@/components/ui/code-block";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { tr } from "@/lib/i18n";
import { toast } from "@/lib/toast";
import { HOSTS_CHANGED, type HostDraft, type Probe, type RemoteHost, draftErrors, draftOf, hostOf, sshCheckCommand } from "@/lib/remoteHosts";
import { Card, SettingRow } from "./ui";

type Props = {
  /** Shown in the page's save bar. */
  onError: (message: string) => void;
};

/** What to tell the user for a failed test, by what the failure means. `proto` and `network` say it in their own message. */
function why(p: Probe): string {
  switch (p.kind) {
    case "hostkey":
      return tr(
        "ikeTerm chưa biết khóa SSH của host này, hoặc khóa đã đổi. Chạy lệnh dưới đây trong một terminal, xác nhận khóa, rồi bấm Thử kết nối lại. ikeTerm không bao giờ tắt việc kiểm tra khóa.",
      );
    case "auth":
      return tr("Host này từ chối khóa SSH. ikeTerm không hỏi mật khẩu: dùng ssh-agent, hoặc điền tệp khóa trong mục Nâng cao.");
    case "missing":
      return tr("Host này chưa có iketerm-host, hoặc đường dẫn sai. Cài iketerm-host lên máy đó, hoặc điền đường dẫn trong mục Nâng cao.");
    default:
      return p.message;
  }
}

/** The remote hosts: add, test the connection, edit, delete. Nothing here holds a password or a key: only the path of a key file. */
export function RemoteHostsSection({ onError }: Props) {
  const [hosts, setHosts] = useState<RemoteHost[] | null>(null);
  const [tests, setTests] = useState<Record<string, Probe | "testing">>({});
  const [editing, setEditing] = useState<HostDraft | null>(null);
  useEffect(() => {
    invoke<RemoteHost[]>("remote_hosts").then(setHosts, (e) => (setHosts([]), onError(String(e))));
    // onError is the page's setter: stable
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function test(h: RemoteHost) {
    setTests((t) => ({ ...t, [h.id]: "testing" }));
    try {
      const p = await invoke<Probe>("remote_host_probe", { host: h });
      setTests((t) => ({ ...t, [h.id]: p }));
    } catch (e) {
      setTests((t) => ({ ...t, [h.id]: { ok: false, kind: "network", message: String(e), runtimes: [], caps: [] } }));
    }
  }
  async function remove(h: RemoteHost) {
    const ok = await confirmDialog(tr("Xóa host {name} khỏi danh sách? Máy đó và những gì đang chạy trên nó không bị đụng tới.", { name: h.name }), {
      title: tr("Xóa host"),
      kind: "warning",
      okLabel: tr("Xóa"),
      cancelLabel: tr("Hủy"),
    }).catch(() => false);
    if (!ok) return;
    try {
      setHosts(await invoke<RemoteHost[]>("remote_host_delete", { id: h.id }));
      window.dispatchEvent(new Event(HOSTS_CHANGED));
    } catch (e) {
      onError(String(e));
    }
  }

  return (
    <>
      <Card>
        <SettingRow
          title={tr("Thêm host từ xa")}
          description={tr(
            "Một máy khác chạy iketerm-host (server, máy build). ikeTerm nối qua SSH: không mở cổng mạng, không lưu mật khẩu hay khóa riêng. Bạn tự cài iketerm-host trên máy đó.",
          )}
          keywords="host remote ssh server may chu tu xa"
        >
          <Button type="button" variant="outline" size="sm" onClick={() => setEditing(draftOf())}>
            <Plus data-icon="inline-start" />
            {tr("Thêm host")}
          </Button>
        </SettingRow>
      </Card>
      <Card title={tr("Host đã thêm")}>
        <SettingRow
          title={tr("Danh sách host")}
          description={tr("Chạy agent và quy trình trên các máy này. Không có terminal tương tác từ xa.")}
          keywords="host remote ssh list danh sach"
          stacked
        >
          {hosts === null ? (
            <span className="text-sm text-muted-foreground">…</span>
          ) : hosts.length === 0 ? (
            <span className="text-sm text-muted-foreground" data-testid="no-hosts">
              {tr("Chưa có host nào. Mọi thứ chạy trên máy này.")}
            </span>
          ) : (
            <ul className="flex flex-col divide-y" data-testid="host-list">
              {hosts.map((h) => {
                const t = tests[h.id];
                return (
                  <li key={h.id} className="flex flex-col gap-2 py-2.5 first:pt-0 last:pb-0" data-testid="host-row">
                    <div className="flex items-center gap-3">
                      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                        <span className="flex items-center gap-2 text-sm font-medium">
                          {h.name}
                          <Badge variant="outline" className="font-normal text-muted-foreground">
                            SSH
                          </Badge>
                        </span>
                        <code className="truncate text-xs text-muted-foreground" title={h.destination}>
                          {h.destination}
                          {h.port ? `:${h.port}` : ""}
                        </code>
                      </span>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={t === "testing"}
                        aria-label={`${tr("Thử kết nối")} ${h.name}`}
                        onClick={() => void test(h)}
                      >
                        {t === "testing" && <LoaderCircle data-icon="inline-start" className="animate-spin" />}
                        {tr("Thử kết nối")}
                      </Button>
                      <Button type="button" variant="ghost" size="sm" aria-label={`${tr("Sửa")} ${h.name}`} onClick={() => setEditing(draftOf(h))}>
                        {tr("Sửa")}
                      </Button>
                      <Button type="button" variant="ghost" size="sm" aria-label={`${tr("Xóa")} ${h.name}`} onClick={() => void remove(h)}>
                        {tr("Xóa")}
                      </Button>
                    </div>
                    {t && t !== "testing" && (
                      <Alert variant={t.ok ? "success" : "error"} data-testid="host-test">
                        <AlertTitle>{t.ok ? tr("Nối được") : tr("Chưa nối được")}</AlertTitle>
                        <AlertDescription className="flex flex-col gap-2 text-xs">
                          {t.ok ? (
                            <span>
                              {tr("iketerm-host {version}, giao thức {proto}", { version: t.hostVersion ?? "?", proto: t.proto ?? "?" })}
                              {t.runtimes.length > 0 && ` · ${tr("runtime")}: ${t.runtimes.join(", ")}`}
                            </span>
                          ) : (
                            <>
                              <span>{why(t)}</span>
                              {t.kind === "hostkey" && (
                                <span className="flex items-start gap-2">
                                  <CodeBlock className="flex-1" data-testid="host-ssh-line">
                                    {sshCheckCommand(h)}
                                  </CodeBlock>
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    aria-label={tr("Sao chép lệnh")}
                                    onClick={() => void navigator.clipboard.writeText(sshCheckCommand(h)).then(() => toast.success(tr("Đã sao chép lệnh.")))}
                                  >
                                    <Copy data-icon="inline-start" />
                                    {tr("Sao chép")}
                                  </Button>
                                </span>
                              )}
                              {t.kind !== "network" && t.kind !== "proto" && t.message && <span className="font-mono text-muted-foreground">{t.message}</span>}
                            </>
                          )}
                        </AlertDescription>
                      </Alert>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </SettingRow>
      </Card>
      <HostDialog
        draft={editing}
        onClose={() => setEditing(null)}
        onSaved={(list) => {
          setHosts(list);
          window.dispatchEvent(new Event(HOSTS_CHANGED));
          // an edited host is no longer what was tested
          setTests({});
          setEditing(null);
        }}
      />
    </>
  );
}

function HostDialog({ draft, onClose, onSaved }: { draft: HostDraft | null; onClose: () => void; onSaved: (list: RemoteHost[]) => void }) {
  return (
    <Dialog open={draft !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>{draft && <HostForm key={draft.id || "new"} start={draft} onClose={onClose} onSaved={onSaved} />}</DialogContent>
    </Dialog>
  );
}

function HostForm({ start, onClose, onSaved }: { start: HostDraft; onClose: () => void; onSaved: (list: RemoteHost[]) => void }) {
  const [d, setD] = useState(start);
  const [shown, setShown] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const errors = draftErrors(d);
  const set = (patch: Partial<HostDraft>) => setD((x) => ({ ...x, ...patch }));
  async function submit() {
    setShown(true);
    if (Object.keys(errors).length) return;
    setBusy(true);
    setError(null);
    try {
      onSaved(await invoke<RemoteHost[]>("remote_host_save", { host: hostOf(d) }));
    } catch (e) {
      setError(String(e));
      setBusy(false);
    }
  }
  const bad = (k: keyof typeof errors) => shown && !!errors[k];
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <DialogHeader>
        <DialogTitle>{start.id ? tr("Sửa host") : tr("Thêm host")}</DialogTitle>
        <DialogDescription>{tr("Máy từ xa chạy iketerm-host. ikeTerm nối bằng lệnh ssh của máy này, với khóa bạn đã có.")}</DialogDescription>
      </DialogHeader>
      <div className="my-4 flex flex-col gap-4">
        <Field data-invalid={bad("name")}>
          <FieldLabel htmlFor="host-name">{tr("Tên")}</FieldLabel>
          <Input
            id="host-name"
            autoFocus
            value={d.name}
            aria-invalid={bad("name")}
            placeholder={tr("Máy build")}
            onChange={(e) => set({ name: e.target.value })}
          />
          {bad("name") && <FieldError>{tr("Tên có từ 1 đến 60 ký tự.")}</FieldError>}
        </Field>
        <Field data-invalid={bad("destination")}>
          <FieldLabel htmlFor="host-destination">{tr("Máy (user@máy)")}</FieldLabel>
          <Input
            id="host-destination"
            value={d.destination}
            aria-invalid={bad("destination")}
            placeholder="me@build.example"
            onChange={(e) => set({ destination: e.target.value })}
          />
          {bad("destination") ? (
            <FieldError>{tr("Dạng user@máy hoặc tên trong ~/.ssh/config, không có khoảng trắng.")}</FieldError>
          ) : (
            <FieldDescription>{tr("Tên trong ~/.ssh/config cũng dùng được.")}</FieldDescription>
          )}
        </Field>
        <Collapsible open={shown && (!!errors.port || !!errors.identity || !!errors.hostPath) ? true : undefined}>
          <CollapsibleTrigger className="group flex cursor-pointer items-center gap-1.5 rounded-md text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
            <ChevronRight className="size-3.5 text-muted-foreground transition-transform group-data-[state=open]:rotate-90" />
            {tr("Nâng cao")}
          </CollapsibleTrigger>
          <CollapsibleContent>
            <div className="mt-3 flex flex-col gap-4">
              <Field data-invalid={bad("port")}>
                <FieldLabel htmlFor="host-port">{tr("Cổng SSH")}</FieldLabel>
                <Input
                  id="host-port"
                  inputMode="numeric"
                  value={d.port}
                  aria-invalid={bad("port")}
                  placeholder="22"
                  onChange={(e) => set({ port: e.target.value })}
                />
                {bad("port") && <FieldError>{tr("Từ 1 đến 65535.")}</FieldError>}
              </Field>
              <Field data-invalid={bad("identity")}>
                <FieldLabel htmlFor="host-identity">{tr("Tệp khóa")}</FieldLabel>
                <Input
                  id="host-identity"
                  value={d.identity}
                  aria-invalid={bad("identity")}
                  placeholder="~/.ssh/id_ed25519"
                  onChange={(e) => set({ identity: e.target.value })}
                />
                <FieldDescription>{tr("Đường dẫn tệp khóa, không phải nội dung khóa. Để trống: dùng ssh-agent và cấu hình của ssh.")}</FieldDescription>
              </Field>
              <Field data-invalid={bad("hostPath")}>
                <FieldLabel htmlFor="host-path">{tr("Đường dẫn iketerm-host trên máy đó")}</FieldLabel>
                <Input
                  id="host-path"
                  value={d.hostPath}
                  aria-invalid={bad("hostPath")}
                  placeholder="iketerm-host"
                  onChange={(e) => set({ hostPath: e.target.value })}
                />
                {bad("hostPath") ? (
                  <FieldError>{tr("Chỉ chữ, số và _ . / ~ -, không có khoảng trắng.")}</FieldError>
                ) : (
                  <FieldDescription>{tr("Để trống: tìm iketerm-host trong PATH của máy đó.")}</FieldDescription>
                )}
              </Field>
            </div>
          </CollapsibleContent>
        </Collapsible>
        {error && (
          <Alert variant="error">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
      </div>
      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onClose}>
          {tr("Hủy")}
        </Button>
        <Button type="submit" disabled={busy}>
          {tr("Lưu")}
        </Button>
      </DialogFooter>
    </form>
  );
}
