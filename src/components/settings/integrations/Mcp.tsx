import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { LoaderCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Segmented } from "@/components/ui/segmented";
import { Textarea } from "@/components/ui/textarea";
import { confirmDialog } from "@/components/ConfirmHost";
import { tr } from "@/lib/i18n";
import { maskedCommand, mcpAddArgs, mcpNameProblem, parseMcpList, type McpForm, type McpServer } from "@/lib/integrationsAdmin";
import { Card, SettingRow } from "../ui";
import { admin, failure } from "./admin";

const EMPTY: McpForm = { kind: "http", name: "", url: "", headers: "", command: "", env: "", json: "" };

const STATUS: Record<McpServer["status"], [string, "busy" | "waiting" | "destructive" | "secondary"]> = {
  ok: ["Đã kết nối", "busy"],
  auth: ["Cần đăng nhập", "waiting"],
  failed: ["Không kết nối được", "destructive"],
  pending: ["Chờ bạn duyệt", "secondary"],
  unknown: ["Không rõ", "secondary"],
};
const SOURCE: Record<McpServer["source"], string> = {
  user: "Của bạn",
  "claude.ai": "Kết nối claude.ai",
  plugin: "Từ plugin",
  other: "Của repo hoặc thư mục",
};

/** Settings › Integrations › MCP: the active account's MCP servers through `claude mcp`. Only the user's own (user scope)
 * can be removed here; claude.ai connectors, plugin servers and a repo's `.mcp.json` are shown, not edited. A server's
 * URL, command, headers and env are never shown: they may carry a token. */
export function Mcp() {
  const [list, setList] = useState<McpServer[] | null>(null);
  const [form, setForm] = useState<McpForm>(EMPTY);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function load() {
    try {
      const [out, mine] = await Promise.all([admin(["mcp", "list"]), invoke<string[]>("claude_mcp_user_names")]);
      if (out.code !== 0) throw new Error(failure(out));
      setList(parseMcpList(out.stdout, mine));
    } catch (e) {
      setList([]);
      setError(String(e));
    }
  }
  useEffect(() => void load(), []);

  /** Shows the command (secrets hidden), runs it once the user agrees, then reads the list again. */
  async function run(key: string, args: string[], title: string, okLabel: string, note: string, warning = false) {
    if (!(await confirmDialog(`${maskedCommand(args)}\n\n${note}`, { title, okLabel, kind: warning ? "warning" : "info" }))) return false;
    setBusy(key);
    setError(null);
    try {
      const out = await admin(args);
      if (out.code !== 0) {
        setError(failure(out));
        return false;
      }
      return true;
    } catch (e) {
      setError(String(e));
      return false;
    } finally {
      setBusy(null);
      await load();
    }
  }

  const set = (patch: Partial<McpForm>) => setForm((f) => ({ ...f, ...patch }));
  const nameProblem = mcpNameProblem(form.name);
  const ready =
    !nameProblem &&
    (form.kind === "json" ? form.json.trim() !== "" : form.kind === "stdio" ? form.command.trim() !== "" : /^https?:\/\//.test(form.url.trim()));
  async function add() {
    if (!ready || busy) return;
    const note = tr("Thêm cho tài khoản Claude đang dùng, phạm vi user. Giá trị header, biến môi trường và nội dung JSON được ẩn ở đây.");
    if (await run("add", mcpAddArgs(form), tr("Thêm MCP server {name}?", { name: form.name.trim() }), tr("Thêm"), note)) setForm(EMPTY);
  }
  const spin = (key: string) => busy === key && <LoaderCircle className="animate-spin" />;
  const field = (id: string, label: string, value: string, key: keyof McpForm, placeholder: string, area = false) => (
    <SettingRow htmlFor={id} title={label} keywords="mcp">
      {area ? (
        <Textarea
          id={id}
          aria-label={label}
          className="w-80 font-mono text-xs"
          rows={3}
          value={value}
          placeholder={placeholder}
          onChange={(e) => set({ [key]: e.target.value })}
        />
      ) : (
        <Input
          id={id}
          aria-label={label}
          className="w-80"
          value={value}
          placeholder={placeholder}
          onChange={(e) => set({ [key]: e.target.value })}
          // Settings is one big form: Enter here adds the server instead of saving settings.
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            void add();
          }}
        />
      )}
    </SettingRow>
  );

  return (
    <>
      <Card title={tr("MCP server")}>
        {list === null && (
          <SettingRow title={tr("Đang đọc…")} description={tr("claude kiểm tra kết nối của từng server, có thể mất vài giây.")} keywords="mcp">
            <LoaderCircle className="animate-spin text-muted-foreground" />
          </SettingRow>
        )}
        {list?.length === 0 && !error && (
          <SettingRow title={tr("Chưa có MCP server nào.")} keywords="mcp">
            {null}
          </SettingRow>
        )}
        {list?.map((m) => {
          const [label, tone] = STATUS[m.status];
          const own = m.source === "user";
          const canLogin = m.kind === "http" && m.status === "auth" && (own || m.source === "claude.ai");
          return (
            <SettingRow
              key={m.name}
              title={m.name}
              description={
                <span className="flex flex-wrap items-center gap-1.5">
                  <Badge variant={tone} size="sm">
                    {tr(label)}
                  </Badge>
                  <span>{m.kind === "http" ? "HTTP" : "stdio"}</span>
                  <span>·</span>
                  <span>{tr(SOURCE[m.source])}</span>
                </span>
              }
              keywords="mcp server"
            >
              <div className="flex gap-2">
                {canLogin && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!!busy}
                    onClick={() =>
                      void run(
                        `in:${m.name}`,
                        ["mcp", "login", m.name],
                        tr("Đăng nhập {name}?", { name: m.name }),
                        tr("Đăng nhập"),
                        tr("Trình duyệt mở trang đăng nhập của server. Token do claude giữ."),
                      )
                    }
                  >
                    {spin(`in:${m.name}`)}
                    {tr("Đăng nhập")}
                  </Button>
                )}
                {own && m.kind === "http" && m.status === "ok" && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!!busy}
                    onClick={() =>
                      void run(
                        `out:${m.name}`,
                        ["mcp", "logout", m.name],
                        tr("Đăng xuất {name}?", { name: m.name }),
                        tr("Đăng xuất"),
                        tr("Xoá token OAuth claude đang giữ cho server này."),
                      )
                    }
                  >
                    {spin(`out:${m.name}`)}
                    {tr("Đăng xuất")}
                  </Button>
                )}
                {own ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={!!busy}
                    onClick={() =>
                      void run(
                        `rm:${m.name}`,
                        ["mcp", "remove", "--scope", "user", m.name],
                        tr("Xoá MCP server {name}?", { name: m.name }),
                        tr("Xóa"),
                        tr("Phiên Claude mới sẽ không dùng server này nữa."),
                        true,
                      )
                    }
                  >
                    {spin(`rm:${m.name}`)}
                    {tr("Xóa")}
                  </Button>
                ) : (
                  !canLogin && <span className="text-xs text-muted-foreground">{tr("Chỉ xem")}</span>
                )}
              </div>
            </SettingRow>
          );
        })}
        {error && (
          <SettingRow title={tr("Lỗi")} description={error} keywords="mcp">
            {null}
          </SettingRow>
        )}
      </Card>
      <Card title={tr("Thêm MCP server")}>
        <SettingRow
          title={tr("Kiểu")}
          description={tr("HTTP và SSE cho server ở xa; stdio chạy một lệnh trên máy này; JSON dán cấu hình có sẵn.")}
          keywords="mcp add"
        >
          <Segmented
            label={tr("Kiểu MCP server")}
            size="sm"
            value={form.kind}
            onChange={(kind) => set({ kind })}
            options={[
              ["http", "HTTP"],
              ["sse", "SSE"],
              ["stdio", "stdio"],
              ["json", "JSON"],
            ]}
          />
        </SettingRow>
        {field("mcp-name", tr("Tên"), form.name, "name", "sentry")}
        {form.name.trim() && nameProblem === "bad" && (
          <p className="px-4 pb-2 text-xs text-destructive">{tr("Tên chỉ gồm chữ, số, dấu chấm, gạch ngang, gạch dưới.")}</p>
        )}
        {(form.kind === "http" || form.kind === "sse") && (
          <>
            {field("mcp-url", "URL", form.url, "url", "https://…/mcp")}
            {field("mcp-headers", tr("Header (mỗi dòng một cái)"), form.headers, "headers", "Authorization: Bearer …", true)}
          </>
        )}
        {form.kind === "stdio" && (
          <>
            {field("mcp-command", tr("Lệnh"), form.command, "command", "npx -y @scope/server")}
            {field("mcp-env", tr("Biến môi trường (KEY=value, mỗi dòng một cái)"), form.env, "env", "API_KEY=…", true)}
          </>
        )}
        {form.kind === "json" && field("mcp-json", "JSON", form.json, "json", '{"type":"http","url":"https://…"}', true)}
        <SettingRow title={tr("Phạm vi")} description={tr("Tài khoản Claude đang dùng, mọi project (user). Không ghi vào file của repo.")} keywords="mcp add">
          <Button type="button" size="sm" disabled={!ready || !!busy} onClick={() => void add()}>
            {spin("add")}
            {tr("Thêm")}
          </Button>
        </SettingRow>
      </Card>
    </>
  );
}
