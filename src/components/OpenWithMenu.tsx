import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { tr } from "@/lib/i18n";
import { toast } from "@/lib/toast";

export type OpenTarget = { text: string; base: string | null; x: number; y: number };

type OpenApp = { id: string; name: string };
/** The editors installed here, asked once: installing one needs an app restart to show. */
let apps: Promise<OpenApp[]> | null = null;
const installed = () => (apps ??= invoke<OpenApp[]>("open_apps").catch(() => []));
const isMac = navigator.platform.startsWith("Mac");

/** "Open with" at the place a file path was Cmd/Ctrl+clicked: the editors installed, the default app, the file manager. */
export function OpenWithMenu({ target, onClose }: { target: OpenTarget | null; onClose: () => void }) {
  const [list, setList] = useState<OpenApp[]>([]);
  useEffect(() => {
    if (target) void installed().then(setList);
  }, [target]);
  if (!target) return null;
  const open = (w: string) =>
    invoke("open_with", { text: target.text, base: target.base, with: w }).catch((e) => toast.error(tr("Không mở được: {error}", { error: String(e) })));
  return (
    <DropdownMenu open onOpenChange={(o) => !o && onClose()}>
      <DropdownMenuTrigger asChild>
        <span aria-hidden className="pointer-events-none fixed size-px" style={{ left: target.x, top: target.y }} />
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-auto max-w-80">
        <DropdownMenuLabel className="truncate font-mono text-xs" title={target.text}>
          {target.text}
        </DropdownMenuLabel>
        {list.map((a) => (
          <DropdownMenuItem key={a.id} onSelect={() => void open(a.id)}>
            {tr("Mở bằng {app}", { app: a.name })}
          </DropdownMenuItem>
        ))}
        <DropdownMenuItem onSelect={() => void open("default")}>{tr("Mở bằng ứng dụng mặc định")}</DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void open("reveal")}>{isMac ? tr("Hiện trong Finder") : tr("Hiện trong thư mục")}</DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={() => void navigator.clipboard.writeText(target.text).catch((e) => toast.error(tr("Không chép được: {error}", { error: String(e) })))}
        >
          {tr("Chép đường dẫn")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
