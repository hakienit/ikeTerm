import { useState } from "react";
import { ChevronDown, ChevronUp, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { tr } from "@/lib/i18n";
import { searches, terminals } from "@/lib/terminals";

/** Find in the scrollback of one tab. Enter finds next, Shift+Enter previous, Esc closes. */
export function SearchBar({ tabId, onClose }: { tabId: string; onClose: () => void }) {
  const [query, setQuery] = useState("");
  const [missing, setMissing] = useState(false);

  function find(forward: boolean, text = query) {
    const search = searches.get(tabId);
    if (!search || !text) return setMissing(false);
    setMissing(!(forward ? search.findNext(text) : search.findPrevious(text)));
  }

  function close() {
    searches.get(tabId)?.clearDecorations();
    onClose();
    terminals.get(tabId)?.focus();
  }

  return (
    <div className="flex shrink-0 items-center gap-2 border-b bg-sidebar px-4 py-2.5">
      <Input
        autoFocus
        value={query}
        aria-label={tr("Tìm trong scrollback")}
        aria-invalid={missing}
        placeholder={tr("Tìm trong scrollback")}
        className="h-7 max-w-xs"
        onChange={(e) => {
          setQuery(e.target.value);
          find(true, e.target.value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") find(!e.shiftKey);
          else if (e.key === "Escape") close();
        }}
      />
      <Button variant="ghost" size="icon-xs" aria-label={tr("Kết quả trước")} onClick={() => find(false)}>
        <ChevronUp />
      </Button>
      <Button variant="ghost" size="icon-xs" aria-label={tr("Kết quả sau")} onClick={() => find(true)}>
        <ChevronDown />
      </Button>
      {missing && <span className="text-xs text-muted-foreground">{tr("Không thấy")}</span>}
      <Button variant="ghost" size="icon-xs" aria-label={tr("Đóng tìm kiếm")} className="ml-auto" onClick={close}>
        <X />
      </Button>
    </div>
  );
}
