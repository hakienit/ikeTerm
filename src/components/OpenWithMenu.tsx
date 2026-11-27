import { FileIcon } from "@/components/changes/common";
import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { tr } from "@/lib/i18n";
import { toast } from "@/lib/toast";
import { openUrl } from "@tauri-apps/plugin-opener";
import { browse } from "@/components/BrowserPanel";
import { preview } from "@/components/preview/common";
import { splitLine } from "@/lib/preview";

/** A file path (`text`, resolved under `base`) or a web link (`url`) clicked at (x, y). */
export type OpenTarget = { text: string; base: string | null; x: number; y: number; url?: boolean };

type OpenApp = { id: string; name: string };
/** The editors installed here, asked once: installing one needs an app restart to show. */
let apps: Promise<OpenApp[]> | null = null;
const installed = () => (apps ??= invoke<OpenApp[]>("open_apps").catch(() => []));
const isMac = navigator.platform.startsWith("Mac");

/**
 * "Open with" at the place a link was Cmd/Ctrl+clicked. A file: the editors installed, the default app, the file
 * manager. A web link: ikeTerm's own browser panel or the system's browser.
 */
export function OpenWithMenu({ target, onClose }: { target: OpenTarget | null; onClose: () => void }) {
  const [list, setList] = useState<OpenApp[]>([]);
  // the first item has the focus, so Enter takes it: "Xem trong ikePreview" for a file
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!target) return;
    const f = requestAnimationFrame(() => content.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus());
    return () => cancelAnimationFrame(f);
  }, [target, list]);
  useEffect(() => {
    if (target && !target.url) void installed().then(setList);
  }, [target]);
  if (!target) return null;
  const open = (w: string) =>
    invoke("open_with", { text: target.text, base: target.base, with: w }).catch((e) => toast.error(tr("Không mở được: {error}", { error: String(e) })));
  return (
    <DropdownMenu open onOpenChange={(o) => !o && onClose()}>
      <DropdownMenuTrigger asChild>
        <span aria-hidden className="pointer-events-none fixed size-px" style={{ left: target.x, top: target.y }} />
      </DropdownMenuTrigger>
      <DropdownMenuContent ref={content} className="w-auto max-w-80">
        <DropdownMenuLabel className="flex items-center gap-2 font-mono text-xs" title={target.text}>
          {!target.url && (
            <FileIcon
              name={
                target.text
                  .replace(/[:#].*$/, "")
                  .split("/")
                  .pop() ?? ""
              }
            />
          )}
          <span className="min-w-0 truncate">{target.text}</span>
        </DropdownMenuLabel>
        {target.url ? (
          <>
            <DropdownMenuItem onSelect={() => browse(target.text)}>{tr("Mở trong trình duyệt ikeTerm")}</DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void openUrl(target.text).catch((e) => toast.error(tr("Không mở được: {error}", { error: String(e) })))}>
              {tr("Mở bằng trình duyệt mặc định")}
            </DropdownMenuItem>
          </>
        ) : (
          <>
            <DropdownMenuItem
              onSelect={() => {
                const [, line] = splitLine(target.text);
                void invoke<string>("resolve_path", { text: target.text, base: target.base }).then(
                  (p) => preview(p, line),
                  (e) => toast.error(tr("Không mở được: {error}", { error: String(e) })),
                );
              }}
            >
              {tr("Xem trong ikePreview")}
              <DropdownMenuShortcut>↵</DropdownMenuShortcut>
            </DropdownMenuItem>
            {list.map((a) => (
              <DropdownMenuItem key={a.id} onSelect={() => void open(a.id)}>
                {tr("Mở bằng {app}", { app: a.name })}
              </DropdownMenuItem>
            ))}
            <DropdownMenuItem onSelect={() => void open("default")}>{tr("Mở bằng ứng dụng mặc định")}</DropdownMenuItem>
            <DropdownMenuItem
              onSelect={() =>
                void invoke<string>("resolve_path", { text: target.text, base: target.base }).then(browse, (e) =>
                  toast.error(tr("Không mở được: {error}", { error: String(e) })),
                )
              }
            >
              {tr("Mở trong trình duyệt ikeTerm")}
            </DropdownMenuItem>
            <DropdownMenuItem onSelect={() => void open("reveal")}>{isMac ? tr("Hiện trong Finder") : tr("Hiện trong thư mục")}</DropdownMenuItem>
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={() => void navigator.clipboard.writeText(target.text).catch((e) => toast.error(tr("Không chép được: {error}", { error: String(e) })))}
        >
          {target.url ? tr("Chép link") : tr("Chép đường dẫn")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
