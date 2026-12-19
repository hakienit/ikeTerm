import { Table, TableBody, TableCell, TableHead, TableRow } from "@/components/ui/table";
import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { Bell, Check, LoaderCircle, Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/ui/kbd";
import { Switch } from "@/components/ui/switch";
import { tr } from "@/lib/i18n";
import { checkNow, install, simulate, useUpdater } from "@/app/updater";
import { UpdateProgress } from "@/components/UpdateCard";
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
      ["Mở ảnh mới nhất trong terminal", mod("O", true)],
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

/** Looks for a newer release now and, when one is found, updates from here as from the card in the corner. The app also looks when it
 * starts and every 6 hours. */
function UpdateRow() {
  const { state, look, lookError } = useUpdater();
  const text =
    IS_DEV_APP && state.phase === "none"
      ? tr("Bản Dev không tự cập nhật.")
      : look === "failed" && (state.phase === "found" || state.phase === "none")
        ? tr("Không kiểm tra được: {error}", { error: lookError ?? "" })
        : state.phase === "found"
          ? tr("Có bản {version}, đang dùng {current}.", { version: state.version, current: state.current })
          : state.phase === "downloading"
            ? tr("Đang tải bản {version}. Giữ app mở tới khi tải xong.", { version: state.version })
            : state.phase === "installing"
              ? tr("Đang cài đặt. ikeTerm sẽ tự khởi động lại.")
              : state.phase === "error"
                ? tr("Cập nhật lỗi: {error}", { error: state.error })
                : look === "checking"
                  ? tr("Đang kiểm tra…")
                  : look === "current"
                    ? tr("Bạn đang dùng bản mới nhất.")
                    : tr("Kiểm tra khi mở app và mỗi 6 giờ.");
  const working = state.phase === "downloading" || state.phase === "installing";
  return (
    <>
      <SettingRow title={tr("Cập nhật")} description={text} keywords="update upgrade check version release">
        {state.phase === "downloading" && <UpdateProgress state={state} className="w-56" />}
        {state.phase === "installing" && <LoaderCircle aria-label={tr("Đang cài đặt")} className="size-4 animate-spin text-muted-foreground" />}
        {!working && (
          <Button type="button" variant="outline" size="sm" disabled={IS_DEV_APP || look === "checking"} onClick={() => void checkNow()}>
            {tr("Kiểm tra cập nhật")}
          </Button>
        )}
        {(state.phase === "found" || state.phase === "error") && (
          <Button type="button" size="sm" onClick={() => void install()}>
            {state.phase === "error" ? tr("Thử lại") : tr("Cập nhật")}
          </Button>
        )}
      </SettingRow>
      {IS_DEV_APP && (
        <SettingRow
          title={tr("Giả lập cập nhật")}
          description={tr("Chỉ ở bản Dev: hiện từng trạng thái của thẻ cập nhật và của hàng này, không tải gì.")}
          keywords="update simulate dev"
        >
          {(["found", "downloading", "installing", "error", "none"] as const).map((k) => (
            <Button key={k} type="button" variant="outline" size="sm" onClick={() => simulate(k)}>
              {{ found: tr("Có bản mới"), downloading: tr("Tải xuống"), installing: tr("Đang cài"), error: tr("Lỗi"), none: tr("Ẩn") }[k]}
            </Button>
          ))}
        </SettingRow>
      )}
    </>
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
