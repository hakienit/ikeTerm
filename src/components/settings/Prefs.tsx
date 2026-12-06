import { Table, TableBody, TableCell, TableHead, TableRow } from "@/components/ui/table";
import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { Bell, Check, Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Switch } from "@/components/ui/switch";
import { tr } from "@/lib/i18n";
import { CHECK_UPDATE_EVENT, UPDATE_RESULT_EVENT, type UpdateResult } from "@/components/UpdateBanner";
import { IS_DEV_APP } from "@/lib/dev";
import { notifyDone, notifyOn, setNotifyOn, type NotifyKind } from "@/lib/notify";
import { DEFAULT_FONT_SIZE, TERMINAL_FONTS, fontSize, setTerminalFont, terminalFontId, zoomFont } from "@/lib/terminals";
import { toast } from "@/lib/toast";
import { SettingRow, Card } from "./ui";

const isMac = navigator.platform.startsWith("Mac");
/** `key` with the app modifier: ⌘ on macOS, Ctrl+Shift on Windows (see src/app/useAppKeys.ts). */
const mod = (key: string, shift = false) => (isMac ? `⌘${shift ? "⇧" : ""}${key}` : `Ctrl⇧${key}`);

// ponytail: a copy of the key handler in src/app/useAppKeys.ts, so a new shortcut must be added in both. Derive both from one table if they drift.
const SHORTCUTS: { group: string; items: [string, string][] }[] = [
  {
    group: "Tab",
    items: [
      ["Mở tab mới (Quick Launch)", mod("T")],
      ["Đóng tab", mod("W")],
      ["Tới tab thứ 1–9", mod("1…9")],
      ["Workspace mới (worktree)", mod("N")],
      ["Chia pane với một shell", mod("D")],
      ["Pane mới: chọn repo, worktree, loại tab", mod("D", true)],
      ["Tìm trong terminal", mod("F")],
    ],
  },
  {
    group: "Điều hướng",
    items: [
      ["Chuyển nhanh", mod("J")],
      ["Tab đang chờ bạn kế tiếp", mod("N", true)],
      ["Tab vừa nhận prompt từ fan-out", mod("B", true)],
      ["Thu hoặc mở sidebar", mod("B")],
    ],
  },
  {
    group: "Công cụ",
    items: [
      ["Panel Thay đổi", mod("G", true)],
      ["ikePreview", mod("V", true)],
      ["Prompt đã lưu", mod("P", true)],
      ["Hỏi Claude", mod("A", true)],
      ["Bot", mod("K", true)],
      ["Usage", mod("U", true)],
      ["Cài đặt", mod(",")],
      ["Tải lại giao diện", mod("R")],
    ],
  },
  {
    group: "Cỡ chữ",
    items: [
      ["Tăng cỡ chữ", isMac ? "⌘+" : "Ctrl+"],
      ["Giảm cỡ chữ", isMac ? "⌘−" : "Ctrl−"],
      ["Cỡ mặc định", isMac ? "⌘0" : "Ctrl0"],
    ],
  },
];

/** Font size and font of every terminal. */
export function TerminalSection() {
  const [size, setSize] = useState(fontSize);
  const zoom = (delta: number) => {
    zoomFont(delta);
    setSize(fontSize());
  };
  const [termFont, setTermFont] = useState(terminalFontId);
  return (
    <Card>
      <SettingRow title={tr("Cỡ chữ")} description={tr("Cỡ chữ của mọi terminal. Cũng đổi được bằng phím tắt.")} keywords="font size zoom co chu">
        <div className="flex items-center gap-1">
          <Button type="button" variant="outline" size="icon-sm" aria-label={tr("Giảm cỡ chữ")} onClick={() => zoom(-1)}>
            <Minus />
          </Button>
          <span aria-label={tr("Cỡ chữ")} aria-live="polite" className="w-10 text-center text-sm tabular-nums">
            {size}
          </span>
          <Button type="button" variant="outline" size="icon-sm" aria-label={tr("Tăng cỡ chữ")} onClick={() => zoom(1)}>
            <Plus />
          </Button>
          <Button type="button" variant="ghost" size="sm" disabled={size === DEFAULT_FONT_SIZE} onClick={() => zoom(0)}>
            {tr("Cỡ mặc định")}
          </Button>
        </div>
      </SettingRow>
      <SettingRow title={tr("Font")} description={tr("Font của mọi terminal. Font chưa cài thì dùng font kế tiếp.")} keywords="font family phong chu" stacked>
        <div role="radiogroup" aria-label={tr("Font")} className="flex flex-wrap gap-2">
          {TERMINAL_FONTS.map((f) => (
            <Button
              key={f.id}
              type="button"
              role="radio"
              aria-checked={f.id === termFont}
              variant="outline"
              size="sm"
              style={{ fontFamily: `${f.family}, monospace` }}
              onClick={() => {
                setTerminalFont(f.id);
                setTermFont(f.id);
              }}
            >
              {f.label} · Việt
            </Button>
          ))}
        </div>
      </SettingRow>
    </Card>
  );
}

/** Which system notices to show, and a test one. */
export function NotificationsSection() {
  const [notify, setNotify] = useState(() => ({ done: notifyOn("done"), waiting: notifyOn("waiting") }));
  const toggleNotify = (kind: NotifyKind, on: boolean) => {
    setNotifyOn(kind, on);
    setNotify((n) => ({ ...n, [kind]: on }));
  };
  const [testSent, setTestSent] = useState(false);
  return (
    <>
      <Card title={tr("Báo khi")}>
        <SettingRow
          htmlFor="set-notify-done"
          title={tr("Khi agent xong")}
          description={tr("Agent đang chạy chuyển sang rảnh.")}
          keywords="notification done idle"
        >
          <Switch id="set-notify-done" checked={notify.done} onCheckedChange={(on) => toggleNotify("done", on)} />
        </SettingRow>
        <SettingRow
          htmlFor="set-notify-waiting"
          title={tr("Khi agent cần bạn")}
          description={tr("Agent hỏi quyền hoặc hỏi lại bạn.")}
          keywords="notification waiting permission"
        >
          <Switch id="set-notify-waiting" checked={notify.waiting} onCheckedChange={(on) => toggleNotify("waiting", on)} />
        </SettingRow>
      </Card>
      <Card>
        <SettingRow
          title={tr("Thử thông báo")}
          description={tr("Không thấy thông báo? Bật thông báo cho ikeTerm trong Cài đặt hệ thống. Tắt cho một tab: chuột phải vào pane của tab đó.")}
          keywords="notification test"
        >
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setTestSent(true);
              void notifyDone(tr("Thông báo thử từ ikeTerm.")).catch((e) => toast.error(tr("Không gửi được thông báo: {error}", { error: String(e) })));
            }}
          >
            {testSent ? <Check data-icon="inline-start" /> : <Bell data-icon="inline-start" />}
            {tr("Gửi thông báo thử")}
          </Button>
        </SettingRow>
      </Card>
    </>
  );
}

/** The app's shortcuts, as a table. */
export function ShortcutsSection() {
  return (
    <Card>
      <SettingRow title={tr("Phím tắt")} description={tr("Phím tắt chỉ chạy khi trang Cài đặt đóng.")} keywords="keyboard shortcut phim tat hotkey" stacked>
        <Table className="w-full text-sm">
          {SHORTCUTS.map((g) => (
            <TableBody key={g.group}>
              <TableRow>
                <TableHead colSpan={2} className="pt-3 pb-1 text-left text-xs font-medium text-muted-foreground">
                  {tr(g.group)}
                </TableHead>
              </TableRow>
              {g.items.map(([what, keys]) => (
                <TableRow key={what} className="border-t first:border-t-0">
                  <TableCell className="py-1.5">{tr(what)}</TableCell>
                  <TableCell className="py-1.5 text-right">
                    <Kbd>{keys}</Kbd>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          ))}
        </Table>
      </SettingRow>
    </Card>
  );
}

/** Looks for a newer release now. The app also looks when it starts and every 6 hours; a newer one shows as a bar at the top of the window. */
function UpdateRow() {
  const [state, setState] = useState<"idle" | "checking" | UpdateResult>("idle");
  useEffect(() => {
    const on = (e: Event) => setState((e as CustomEvent<UpdateResult>).detail);
    window.addEventListener(UPDATE_RESULT_EVENT, on);
    return () => window.removeEventListener(UPDATE_RESULT_EVENT, on);
  }, []);
  const text = IS_DEV_APP
    ? tr("Bản Dev không tự cập nhật.")
    : state === "checking"
      ? tr("Đang kiểm tra…")
      : state === "idle"
        ? tr("Kiểm tra khi mở app và mỗi 6 giờ.")
        : state.state === "found"
          ? tr("Có bản {version}. Bấm Cập nhật ở thanh trên cùng.", { version: state.version })
          : state.state === "current"
            ? tr("Bạn đang dùng bản mới nhất.")
            : tr("Không kiểm tra được: {error}", { error: state.error });
  return (
    <SettingRow title={tr("Cập nhật")} description={text} keywords="update upgrade check version release">
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={IS_DEV_APP || state === "checking"}
        onClick={() => {
          setState("checking");
          window.dispatchEvent(new Event(CHECK_UPDATE_EVENT));
        }}
      >
        {tr("Kiểm tra cập nhật")}
      </Button>
    </SettingRow>
  );
}

/** The running version and where the config lives. */
export function AboutSection() {
  const [version, setVersion] = useState<string | null>(null);
  useEffect(() => {
    getVersion().then(setVersion, () => setVersion(null));
  }, []);
  return (
    <Card>
      <SettingRow title="ikeTerm" description={tr("Phiên bản đang chạy.")} keywords="version about">
        <span className="font-mono text-sm">{version ?? "—"}</span>
      </SettingRow>
      <UpdateRow />
      <SettingRow title={tr("Cấu hình")} description={tr("Các mục Agent, Worktree, Preset và Prompt đã lưu ghi vào file này.")} keywords="config json path">
        <code className="text-xs">~/.iketerm/config.json</code>
      </SettingRow>
    </Card>
  );
}
