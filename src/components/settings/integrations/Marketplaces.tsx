import { useEffect, useState } from "react";
import { LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { confirmDialog } from "@/components/ConfirmHost";
import { tr } from "@/lib/i18n";
import { adminCommand, marketplaceArgs, parseMarketplaces, parsePluginList, type InstalledPlugin, type Marketplace } from "@/lib/integrationsAdmin";
import { Card, SettingRow } from "../ui";
import { admin, failure } from "./admin";

/** Settings › Integrations › Marketplace: the plugin sources of the active account, through `claude plugin marketplace`. */
export function Marketplaces() {
  const [list, setList] = useState<Marketplace[] | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [installed, setInstalled] = useState<InstalledPlugin[]>([]);
  const [source, setSource] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    try {
      const [markets, plugins] = await Promise.all([admin(["plugin", "marketplace", "list", "--json"]), admin(["plugin", "list", "--json", "--available"])]);
      if (markets.code !== 0) throw new Error(failure(markets));
      setList(parseMarketplaces(markets.stdout));
      const p = parsePluginList(plugins.stdout);
      setCounts(p.available.reduce<Record<string, number>>((n, x) => ((n[x.marketplace] = (n[x.marketplace] ?? 0) + 1), n), {}));
      setInstalled(p.installed);
    } catch (e) {
      setList([]);
      setError(String(e));
    }
  }
  useEffect(() => void load(), []);

  /** Shows the exact command, runs it once the user agrees, then reads the list again. */
  async function run(key: string, args: string[], title: string, okLabel: string, note: string, warning = false) {
    if (!(await confirmDialog(`${adminCommand(args)}\n\n${note}`, { title, okLabel, kind: warning ? "warning" : "info" }))) return;
    setBusy(key);
    setError(null);
    try {
      const out = await admin(args);
      if (out.code !== 0) setError(failure(out));
      else if (key === "add") setSource("");
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(null);
      await load();
    }
  }

  const shared = tr("File marketplace dùng chung cho mọi tài khoản trên máy này.");
  const remove = (m: Marketplace) => {
    const from = installed.filter((p) => p.marketplace === m.name).map((p) => p.id);
    const note = from.length ? tr("Plugin đã cài từ nguồn này: {list}.", { list: from.join(", ") }) + "\n" + shared : shared;
    return run(`rm:${m.name}`, marketplaceArgs("remove", m.name), tr("Xóa marketplace {name}?", { name: m.name }), tr("Xóa"), note, true);
  };
  const add = () => {
    const s = source.trim();
    if (s && !busy) void run("add", marketplaceArgs("add", s), tr("Thêm marketplace?"), tr("Thêm"), shared);
  };
  const spin = (key: string) => busy === key && <LoaderCircle className="animate-spin" />;

  return (
    <>
      <Card title={tr("Nguồn plugin")}>
        {list === null && (
          <SettingRow title={tr("Đang đọc…")} keywords="marketplace">
            <LoaderCircle className="animate-spin text-muted-foreground" />
          </SettingRow>
        )}
        {list?.length === 0 && !error && (
          <SettingRow title={tr("Chưa có marketplace nào.")} keywords="marketplace">
            {null}
          </SettingRow>
        )}
        {list?.map((m) => (
          <SettingRow key={m.name} title={m.name} description={`${m.source} · ${tr("{count} plugin", { count: counts[m.name] ?? 0 })}`} keywords="marketplace">
            <div className="flex gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!!busy}
                onClick={() =>
                  run(`up:${m.name}`, marketplaceArgs("update", m.name), tr("Cập nhật marketplace {name}?", { name: m.name }), tr("Cập nhật"), shared)
                }
              >
                {spin(`up:${m.name}`)}
                {tr("Cập nhật")}
              </Button>
              <Button type="button" size="sm" variant="outline" disabled={!!busy} onClick={() => remove(m)}>
                {spin(`rm:${m.name}`)}
                {tr("Xóa")}
              </Button>
            </div>
          </SettingRow>
        ))}
        {!!list?.length && (
          <SettingRow title={tr("Cập nhật tất cả")} description={error ?? tr("Tải lại danh mục plugin của mọi nguồn.")} keywords="marketplace update">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!!busy}
              onClick={() => run("up:*", marketplaceArgs("update"), tr("Cập nhật mọi marketplace?"), tr("Cập nhật"), shared)}
            >
              {spin("up:*")}
              {tr("Cập nhật tất cả")}
            </Button>
          </SettingRow>
        )}
        {!list?.length && error && (
          <SettingRow title={tr("Không đọc được")} description={error} keywords="marketplace">
            {null}
          </SettingRow>
        )}
      </Card>
      <Card title={tr("Thêm nguồn")}>
        <SettingRow
          htmlFor="set-market-source"
          title={tr("Nguồn")}
          description={tr("Marketplace là danh mục plugin do bên thứ ba viết. Thêm nguồn chưa cài gì; cài plugin ở thẻ Plugin.")}
          keywords="marketplace add github"
        >
          {/* Settings is one big form: Enter here adds the source instead of saving settings. */}
          <div className="flex gap-2">
            <Input
              id="set-market-source"
              aria-label={tr("Nguồn marketplace")}
              className="w-72"
              value={source}
              placeholder={tr("owner/repo, URL git hoặc đường dẫn")}
              onChange={(e) => setSource(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter") return;
                e.preventDefault();
                add();
              }}
            />
            <Button type="button" size="sm" disabled={!!busy || !source.trim()} onClick={add}>
              {spin("add")}
              {tr("Thêm")}
            </Button>
          </div>
        </SettingRow>
      </Card>
    </>
  );
}
