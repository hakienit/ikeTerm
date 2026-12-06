import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PickSelect } from "@/components/PickSelect";
import { confirmDialog } from "@/components/ConfirmHost";
import { tr } from "@/lib/i18n";
import { installArgs, isGitUrl, isWider, permissionLines, type ExtPackage, type ExtPermissions, type Extension } from "@/lib/extensions";
import { LOCAL_HOST } from "@/lib/workflows";
import { cn } from "@/lib/utils";
import { Card, SettingRow } from "../ui";

type RemoteHost = { id: string; name: string };
/** What the review dialog shows: a package read from `source`, and the extension it updates, if any. */
type Review = { pkg: ExtPackage; source: string; old: Extension | null };

const call = <T,>(hostId: string, command: string, args: Record<string, unknown> = {}) =>
  invoke<T>(command, hostId === LOCAL_HOST ? args : { ...args, hostId });

/** The permission lines of an extension; on an update, what is more than was approved is marked. */
function Permissions({ p, old = null }: { p: ExtPermissions; old?: ExtPermissions | null }) {
  return (
    <ul className="grid gap-0.5 text-xs" data-testid="ext-permissions">
      {permissionLines(p, old).map((l, i) => (
        <li key={i} className={cn(old && l.wider && "font-semibold text-state-waiting")} data-wider={old && l.wider ? "" : undefined}>
          {tr(l.text, l.params)}
          {old && l.wider && ` · ${tr("mới")}`}
        </li>
      ))}
    </ul>
  );
}

/**
 * Settings › Integrations › Extensions (Phase 6, G1): the extensions a host has, and adding one from a folder or a git URL. Nothing is
 * installed before the user has seen what it may do; an update that asks for more is shown again.
 */
export function Extensions() {
  const [hosts, setHosts] = useState<RemoteHost[]>([]);
  const [hostId, setHostId] = useState(LOCAL_HOST);
  const [list, setList] = useState<Extension[] | null>(null);
  const [source, setSource] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [review, setReview] = useState<Review | null>(null);

  useEffect(() => void invoke<RemoteHost[]>("remote_hosts").then(setHosts, () => setHosts([])), []);
  async function load(on = hostId) {
    setList(null);
    setError(null);
    try {
      if (on !== LOCAL_HOST) await invoke("host_connect", { hostId: on });
      setList(await call<Extension[]>(on, "extension_list"));
    } catch (e) {
      setList([]);
      setError(String(e));
    }
  }
  useEffect(() => void load(hostId), [hostId]);

  /** Reads an extension from a folder of this machine, or clones a git URL first, and opens the review. */
  async function read(from: string, key: string) {
    const s = from.trim();
    if (!s || busy) return;
    setBusy(key);
    setError(null);
    try {
      const dir = isGitUrl(s) ? await invoke<string>("extension_clone", { url: s }) : s;
      const pkg = await invoke<ExtPackage>("extension_read", { path: dir });
      setReview({ pkg, source: s, old: list?.find((e) => e.id === pkg.manifest.id) ?? null });
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(null);
    }
  }

  async function install(r: Review) {
    setBusy("install");
    try {
      await call(hostId, "extension_install", installArgs(r.pkg, r.source));
      setReview(null);
      setSource("");
      await load();
    } catch (e) {
      setError(String(e));
      setReview(null);
    } finally {
      setBusy(null);
    }
  }

  async function remove(e: Extension) {
    const ok = await confirmDialog(tr("Các quy trình và role của {name} sẽ bị gỡ khỏi host. Những lần chạy đã có vẫn giữ.", { name: e.name }), {
      title: tr("Gỡ phần mở rộng {name}?", { name: e.name }),
      okLabel: tr("Gỡ"),
      kind: "warning",
    });
    if (!ok) return;
    setBusy(`rm:${e.id}`);
    try {
      await call(hostId, "extension_remove", { id: e.id });
    } catch (x) {
      setError(String(x));
    } finally {
      setBusy(null);
      await load();
    }
  }

  const spin = (key: string) => busy === key && <LoaderCircle className="animate-spin" />;
  const wider = review?.old ? isWider(review.pkg.manifest.permissions, review.old.permissions) : true;
  return (
    <>
      <Card title={tr("Phần mở rộng")}>
        {hosts.length > 0 && (
          <SettingRow title={tr("Host")} description={tr("Phần mở rộng được cài cho một host, như quy trình.")} keywords="extension host">
            <PickSelect
              value={hostId}
              onChange={setHostId}
              label={tr("Host")}
              options={[[LOCAL_HOST, tr("Máy này")], ...hosts.map((h) => [h.id, h.name] as const)]}
            />
          </SettingRow>
        )}
        {list === null && (
          <SettingRow title={tr("Đang đọc…")} keywords="extension">
            <LoaderCircle className="animate-spin text-muted-foreground" />
          </SettingRow>
        )}
        {list?.length === 0 && (
          <SettingRow title={tr("Chưa có phần mở rộng nào.")} description={error ?? undefined} keywords="extension">
            {null}
          </SettingRow>
        )}
        {list?.map((e) => (
          <SettingRow
            key={e.id}
            title={`${e.name} ${e.version}`}
            description={
              <span className="grid gap-1" data-testid={`ext-${e.id}`}>
                <span>
                  {e.id} · {e.source} · {tr("{count} quy trình", { count: e.workflows.length })}
                </span>
                <Permissions p={e.permissions} />
              </span>
            }
            keywords="extension"
          >
            <div className="flex gap-2">
              <Button type="button" size="sm" variant="outline" disabled={!!busy} onClick={() => void read(e.source, `up:${e.id}`)}>
                {spin(`up:${e.id}`)}
                {tr("Cập nhật")}
              </Button>
              <Button type="button" size="sm" variant="outline" disabled={!!busy} onClick={() => void remove(e)}>
                {spin(`rm:${e.id}`)}
                {tr("Gỡ")}
              </Button>
            </div>
          </SettingRow>
        ))}
        {!!list?.length && error && (
          <SettingRow title={tr("Lỗi")} description={error} keywords="extension">
            {null}
          </SettingRow>
        )}
      </Card>
      <Card title={tr("Cài phần mở rộng")}>
        <SettingRow
          htmlFor="set-ext-source"
          title={tr("Nguồn")}
          description={tr("Thư mục trên máy này hoặc URL git có tệp iketerm-extension.json. Bạn xem quyền trước khi cài.")}
          keywords="extension install git"
        >
          <div className="flex gap-2">
            <Input
              id="set-ext-source"
              aria-label={tr("Nguồn phần mở rộng")}
              className="w-72"
              value={source}
              placeholder={tr("Đường dẫn hoặc URL git")}
              onChange={(e) => setSource(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                void read(source, "read");
              }}
            />
            <Button type="button" size="sm" disabled={!!busy || !source.trim()} onClick={() => void read(source, "read")}>
              {spin("read")}
              {tr("Đọc")}
            </Button>
          </div>
        </SettingRow>
      </Card>
      {review && (
        <Dialog open onOpenChange={(o) => !o && busy !== "install" && setReview(null)}>
          <DialogContent className="max-w-lg">
            <DialogHeader>
              <DialogTitle>
                {review.old
                  ? tr("Cập nhật {name} lên {version}?", { name: review.pkg.manifest.name, version: review.pkg.manifest.version })
                  : tr("Cài {name} {version}?", { name: review.pkg.manifest.name, version: review.pkg.manifest.version })}
              </DialogTitle>
              <DialogDescription>{review.pkg.manifest.description || review.pkg.manifest.id}</DialogDescription>
            </DialogHeader>
            <div className="grid gap-3 text-sm" data-testid="ext-review">
              <p className="text-xs text-muted-foreground">
                {review.pkg.manifest.id} · {review.source}
              </p>
              <div className="grid gap-1">
                <span className="font-semibold">{review.old && !wider ? tr("Quyền không đổi hoặc ít hơn bản đã duyệt") : tr("Phần mở rộng này được làm")}</span>
                <Permissions p={review.pkg.manifest.permissions} old={review.old?.permissions ?? null} />
              </div>
              <div className="grid gap-1">
                <span className="font-semibold">{tr("Quy trình sẽ thêm")}</span>
                <ul className="text-xs">
                  {review.pkg.bundles.map((b, i) => (
                    <li key={i}>
                      {b.workflow.name} · {tr("{count} role", { count: b.roles.length })}
                    </li>
                  ))}
                </ul>
              </div>
              {review.old && (
                <p className="text-xs text-muted-foreground">
                  {tr("Quy trình của bản {version} được thay bằng quy trình của bản mới.", { version: review.old.version })}
                </p>
              )}
            </div>
            <DialogFooter>
              <Button variant="ghost" disabled={busy === "install"} onClick={() => setReview(null)}>
                {tr("Hủy")}
              </Button>
              <Button disabled={busy === "install"} onClick={() => void install(review)}>
                {spin("install")}
                {review.old ? (wider ? tr("Duyệt quyền và cập nhật") : tr("Cập nhật")) : tr("Duyệt quyền và cài")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
