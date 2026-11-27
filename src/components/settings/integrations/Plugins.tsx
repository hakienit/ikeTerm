import { Fragment, useEffect, useState } from "react";
import { LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { Switch } from "@/components/ui/switch";
import { confirmDialog } from "@/components/ConfirmHost";
import { PickSelect } from "@/components/PickSelect";
import { tr } from "@/lib/i18n";
import {
  adminCommand,
  detailsSummary,
  filterAvailable,
  parseDetails,
  parsePluginList,
  parseResult,
  pluginArgs,
  type AvailablePlugin,
  type InstalledPlugin,
} from "@/lib/integrationsAdmin";
import { Card, SettingRow } from "../ui";
import { admin, failure } from "./admin";

const PAGE = 50;
type Ask = { title: string; okLabel: string; warning?: boolean };

/** Settings › Integrations › Plugin: installed plugins with their details, and the catalog of every marketplace. */
export function Plugins() {
  const [view, setView] = useState<"installed" | "available">("installed");
  const [installed, setInstalled] = useState<InstalledPlugin[] | null>(null);
  const [available, setAvailable] = useState<AvailablePlugin[]>([]);
  /** `claude plugin details` output, by plugin id. */
  const [details, setDetails] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<string | null>(null);
  const [keepData, setKeepData] = useState(true);
  const [query, setQuery] = useState("");
  const [market, setMarket] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    try {
      const out = await admin(["plugin", "list", "--json", "--available"]);
      if (out.code !== 0) throw new Error(failure(out));
      const list = parsePluginList(out.stdout);
      setInstalled(list.installed);
      setAvailable(list.available);
      const texts = await Promise.all(
        list.installed.map((p) =>
          admin(["plugin", "details", p.id]).then(
            (o) => [p.id, o.stdout] as const,
            () => [p.id, ""] as const,
          ),
        ),
      );
      setDetails(Object.fromEntries(texts));
    } catch (e) {
      setInstalled([]);
      setError(String(e));
    }
  }
  useEffect(() => void load(), []);

  /**
   * Runs a write, after showing its exact command when `ask` is set. When the marketplace declares a command the install
   * or update would run, that command is shown next and accepted by its sha256 only if the user agrees.
   */
  async function write(key: string, args: string[], ask?: Ask, note = "") {
    if (
      ask &&
      !(await confirmDialog(`${adminCommand(args)}${note && `\n\n${note}`}`, {
        title: ask.title,
        okLabel: ask.okLabel,
        kind: ask.warning ? "warning" : "info",
      }))
    )
      return;
    setBusy(key);
    setError(null);
    try {
      let out = await admin(args);
      const shown = parseResult(out.stdout)?.shownCommand;
      if (shown) {
        const accepted = [...args, "--accept-command", shown.sha256];
        const what = [shown.command, shown.archiveUrl].filter(Boolean).join("\n");
        const text = `${tr("Marketplace khai báo lệnh này, sẽ chạy trên máy khi cài:")}\n${what}\n\n${adminCommand(accepted)}`;
        if (!(await confirmDialog(text, { title: tr("Chấp nhận lệnh của marketplace?"), okLabel: tr("Chấp nhận và cài"), kind: "warning" }))) return;
        out = await admin(accepted);
      }
      if (out.code !== 0) setError(parseResult(out.stdout)?.message || failure(out));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(null);
      await load();
    }
  }

  const shared = tr("File plugin dùng chung cho mọi tài khoản trên máy này; bật, tắt chỉ áp dụng cho tài khoản đang dùng.");
  const spin = (key: string) => busy === key && <LoaderCircle className="animate-spin" />;
  const have = new Set(installed?.map((p) => p.id));
  const markets = [...new Set(available.map((p) => p.marketplace))].sort();
  const shown = filterAvailable(available, query, market, limit);
  const matching = filterAvailable(available, query, market, Infinity).length;

  return (
    <>
      <Segmented
        label={tr("Plugin")}
        size="sm"
        value={view}
        onChange={setView}
        options={[
          ["installed", tr("Đã cài ({count})", { count: installed?.length ?? 0 })],
          ["available", tr("Có sẵn ({count})", { count: available.length })],
        ]}
      />
      {error && (
        <Card>
          <SettingRow title={tr("Không chạy được")} description={error} keywords="plugin">
            {null}
          </SettingRow>
        </Card>
      )}
      {view === "installed" ? (
        <Card title={tr("Đã cài")}>
          {installed === null && (
            <SettingRow title={tr("Đang đọc…")} keywords="plugin">
              <LoaderCircle className="animate-spin text-muted-foreground" />
            </SettingRow>
          )}
          {installed?.length === 0 && !error && (
            <SettingRow title={tr("Chưa cài plugin nào.")} keywords="plugin">
              {null}
            </SettingRow>
          )}
          {installed?.map((p) => {
            const d = parseDetails(details[p.id] ?? "");
            const builtin = p.marketplace === "builtin";
            const managed = p.scope === "managed";
            const line = [
              p.id,
              ...(p.version && p.version !== "unknown" ? [p.version] : []),
              ...(d ? detailsSummary(d) : []),
              ...(builtin ? [tr("đi kèm claude")] : []),
              ...(managed ? [tr("do chính sách quản lý")] : []),
              ...(p.enabled ? [] : [tr("tắt ở tài khoản này")]),
            ].join(" · ");
            return (
              <Fragment key={p.id}>
                <SettingRow title={p.name} description={line} keywords="plugin">
                  <div className="flex items-center gap-2">
                    <Switch
                      aria-label={tr("Bật {name}", { name: p.name })}
                      checked={p.enabled}
                      disabled={!!busy || managed}
                      onCheckedChange={(on) => write(`sw:${p.id}`, pluginArgs(on ? "enable" : "disable", p.id))}
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-expanded={open === p.id}
                      disabled={!details[p.id]}
                      onClick={() => setOpen(open === p.id ? null : p.id)}
                    >
                      {tr("Chi tiết")}
                    </Button>
                    {/* A built-in plugin ships with claude, and a managed one is set by policy: neither is updated or uninstalled here. */}
                    {!builtin && !managed && (
                      <>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={!!busy}
                          onClick={() =>
                            write(
                              `up:${p.id}`,
                              pluginArgs("update", p.id),
                              { title: tr("Cập nhật {name}?", { name: p.name }), okLabel: tr("Cập nhật") },
                              shared,
                            )
                          }
                        >
                          {spin(`up:${p.id}`)}
                          {tr("Cập nhật")}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          variant="outline"
                          disabled={!!busy}
                          onClick={() =>
                            write(
                              `rm:${p.id}`,
                              pluginArgs("uninstall", p.id, keepData ? ["--keep-data"] : []),
                              { title: tr("Gỡ {name}?", { name: p.name }), okLabel: tr("Gỡ"), warning: true },
                              shared,
                            )
                          }
                        >
                          {spin(`rm:${p.id}`)}
                          {tr("Gỡ")}
                        </Button>
                      </>
                    )}
                  </div>
                </SettingRow>
                {open === p.id && (
                  <pre className="px-4 py-3 font-mono text-xs leading-relaxed break-words whitespace-pre-wrap text-muted-foreground">
                    {details[p.id].trim()}
                  </pre>
                )}
              </Fragment>
            );
          })}
          <SettingRow
            htmlFor="set-plugin-keep"
            title={tr("Giữ dữ liệu khi gỡ")}
            description={tr("Thêm --keep-data: giữ thư mục dữ liệu riêng của plugin.")}
            keywords="plugin uninstall keep data"
          >
            <Checkbox id="set-plugin-keep" checked={keepData} onCheckedChange={(v) => setKeepData(v === true)} />
          </SettingRow>
        </Card>
      ) : (
        <Card title={tr("Có sẵn")}>
          <SettingRow title={tr("Tìm")} description={tr("Hiện {count} trên {total}.", { count: shown.length, total: matching })} keywords="plugin search">
            <div className="flex gap-2">
              <Input
                aria-label={tr("Tìm plugin")}
                className="w-56"
                value={query}
                placeholder={tr("Tên hoặc mô tả")}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setLimit(PAGE);
                }}
              />
              <PickSelect
                label={tr("Marketplace")}
                className="w-48"
                value={market}
                onChange={(v) => {
                  setMarket(v);
                  setLimit(PAGE);
                }}
                options={[["", tr("Mọi marketplace")], ...markets.map((m) => [m, m] as const)]}
              />
            </div>
          </SettingRow>
          {shown.map((p) => (
            <SettingRow
              key={p.id}
              title={p.name}
              description={[
                [p.marketplace, ...(p.installs === null ? [] : [tr("{n} lượt cài", { count: p.installs, n: p.installs.toLocaleString() })])].join(" · "),
                p.description,
              ]
                .filter(Boolean)
                .join(" — ")}
              keywords="plugin"
            >
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!!busy || have.has(p.id)}
                onClick={() => write(`in:${p.id}`, pluginArgs("install", p.id), { title: tr("Cài {name}?", { name: p.name }), okLabel: tr("Cài") }, shared)}
              >
                {spin(`in:${p.id}`)}
                {have.has(p.id) ? tr("Đã cài") : tr("Cài")}
              </Button>
            </SettingRow>
          ))}
          {matching > shown.length && (
            <SettingRow title={tr("Xem thêm")} keywords="plugin">
              <Button type="button" size="sm" variant="outline" onClick={() => setLimit(limit + PAGE)}>
                {tr("Xem thêm")}
              </Button>
            </SettingRow>
          )}
        </Card>
      )}
    </>
  );
}
